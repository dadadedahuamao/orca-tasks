import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { detectAgents } from '../src/worker/agents.ts'
import { Center } from '../src/worker/center.ts'
import { memory } from './helpers.ts'

async function make(rows: any[] = [], fail = false, blockOpen = false) {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'center-')), '任务中心')
  const calls: [string, any][] = []
  const kv = memory()
  let terminals: { id: string }[] = []
  let focused: string | undefined
  const c = new Center({
    dir,
    kv,
    pace: 0.005,
    log: () => {},
    cli: async (args) => {
      calls.push(['cli', args])
      if (args[0] === 'repo' && args[1] === 'add') rows.push({ id: 'c1', name: '任务中心', path: dir, hostId: 'local', projectId: 'p1' })
      if (args[0] === 'plugin' && args[1] === 'list') return { plugins: [{ pluginKey: 'local.task-center', status: 'running', customEditors: [{ id: 'board' }] }] } as never
      return {} as never
    },
    host: {
      async call(m: string, p: any) {
        calls.push([m, p])
        if (m === 'workspace.list') return { workspaces: rows }
        if (m === 'workspace.open' && !blockOpen) focused = p.workspaceId
        if (m === 'workspace.readContext') return focused ? { workspaceId: focused } : null
        if (m === 'project.setHidden' && fail) throw new Error('不支持')
        if (m === 'workspace.rename') rows.find((r) => r.id === p.workspaceId).name = p.name
        if (m === 'terminal.list') return { terminals }
        return {}
      }
    }
  })
  return { c, kv, rows, calls, dir, names: () => calls.map((x) => x[0]), set: (t: { id: string }[]) => (terminals = t) }
}

test('首次启动加入任务中心并预先放好看板', async () => {
  const x = await make()
  await x.c.init()
  assert.equal(x.c.id, 'c1')
  assert.match(await readFile(path.join(x.dir, '任务看板'), 'utf8'), /任务看板/)
  assert.ok(x.names().includes('editor.open'))
  assert.ok(!x.names().includes('workspace.open'), '启动时不切换界面')
  assert.deepEqual(x.calls.filter((c) => c[0] === 'project.setHidden').map((c) => c[1]), [{ projectId: 'p1', hidden: true }], '侧栏里不显示')
  assert.equal(x.rows[0].name, '任务看板')
})
test('用户移除后不自动加回，主动打开时恢复', async () => {
  const x = await make()
  await x.c.init()
  x.rows.length = 0
  await x.c.init()
  assert.equal(x.c.id, undefined)
  await x.c.open()
  assert.equal(x.c.id, 'c1')
  assert.equal(x.names().filter((n) => n === 'cli').length, 2)
  assert.equal(x.names().filter((n) => n === 'project.setHidden').length, 2, '重新加回后仍然隐藏')
})
test('从早期版本升级时隐藏项目并清掉名称里的数量', async () => {
  const x = await make()
  x.rows.push({ id: 'c1', name: '任务看板 · 2 待处理', path: x.dir, hostId: 'local', projectId: 'p1' })
  await x.kv.set('center', { added: true })
  await x.c.init()
  assert.ok(x.names().includes('project.setHidden'))
  assert.equal(x.rows[0].name, '任务看板')
  assert.ok(!x.names().includes('cli'))
})
test('占位文件始终是二进制内容，旧版留下的文字会被替换', async () => {
  const x = await make()
  x.rows.push({ id: 'c1', name: '任务看板', path: x.dir, hostId: 'local', projectId: 'p1' })
  const file = path.join(x.dir, '任务看板')
  await mkdir(x.dir, { recursive: true })
  await writeFile(file, '这个文件用于在 Orca 中打开任务看板，任务数据不保存在这里。\n')
  await x.c.init()
  assert.equal((await readFile(file))[0], 0)
  await writeFile(file, '')
  await x.c.open()
  assert.equal((await readFile(file))[0], 0)
})
test('用户自己改的名字和显示状态不被覆盖', async () => {
  const x = await make()
  x.rows.push({ id: 'c1', name: '我的看板', path: x.dir, hostId: 'local', projectId: 'p1' })
  await x.c.init()
  assert.equal(x.rows[0].name, '我的看板')
  x.calls.length = 0
  await x.c.init()
  await x.c.open()
  assert.ok(!x.names().includes('project.setHidden'), '只隐藏一次')
})
test('隐藏失败时看板仍可打开，下次再试', async () => {
  const x = await make([], true)
  await x.c.open()
  assert.ok(x.names().includes('workspace.open'))
  assert.deepEqual(await x.kv.get('center'), { added: true })
})
test('workspace.open 未切换焦点时自动通过命令行打开看板', async () => {
  const x = await make([], false, true)
  await x.c.init()
  x.calls.length = 0
  await x.c.open()
  const cliCalls = x.calls.filter((c) => c[0] === 'cli').map((c) => c[1])
  assert.deepEqual(cliCalls, [
    ['plugin', 'list'],
    ['plugin', 'open', 'local.task-center', '--editor', path.join(x.dir, '任务看板')]
  ])
  // 第二次复用已解析的 pluginKey，不再重复查询 plugin list
  x.calls.length = 0
  await x.c.open()
  const nextCli = x.calls.filter((c) => c[0] === 'cli').map((c) => c[1])
  assert.deepEqual(nextCli, [['plugin', 'open', 'local.task-center', '--editor', path.join(x.dir, '任务看板')]])
})
test('点击入口显示看板，只收掉自动新开的终端', async () => {
  const x = await make()
  x.set([{ id: 'mine' }])
  await x.c.init()
  x.calls.length = 0
  x.set([{ id: 'mine' }, { id: 'auto' }])
  await x.c.onFocus({ workspaceId: 'c1', terminals: [{ id: 'mine' }, { id: 'auto' }] })
  assert.ok(x.names().includes('editor.open'))
  assert.deepEqual(x.calls.filter((c) => c[0] === 'terminal.close').map((c) => c[1].terminalId), ['auto'])
  // 停留在任务中心时用户自己新开的终端不受影响
  x.calls.length = 0
  await x.c.onFocus({ workspaceId: 'c1', terminals: [{ id: 'mine' }, { id: 'new' }] })
  assert.deepEqual(x.names(), [])
  await x.c.onFocus({ workspaceId: 'w1', terminals: [] })
  x.set([{ id: 'mine' }, { id: 'new' }])
  await x.c.onFocus({ workspaceId: 'c1', terminals: [] })
  assert.ok(!x.names().includes('terminal.close'))
})
test('Agent 检测', async () => {
  const list = await detectAgents(async () => ({ agents: [{ id: 'codex', name: 'Codex' }, { id: 'pi', name: 'Pi' }] }))
  assert.deepEqual(list.map((a) => [a.id, a.installed]), [['codex', true], ['pi', true], ['claude', false]])
})
