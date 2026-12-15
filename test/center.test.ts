import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { detectAgents } from '../src/worker/agents.ts'
import { Center, labelOf } from '../src/worker/center.ts'
import { memory } from './helpers.ts'

async function make(rows: any[] = []) {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'center-')), '任务中心')
  const calls: [string, any][] = []
  const kv = memory()
  let terminals: { id: string }[] = []
  const c = new Center({
    dir,
    kv,
    pace: 0.005,
    log: () => {},
    cli: async (args) => {
      calls.push(['cli', args])
      rows.push({ id: 'c1', name: '任务中心', path: dir, hostId: 'local' })
      return {} as never
    },
    host: {
      async call(m: string, p: any) {
        calls.push([m, p])
        if (m === 'workspace.list') return { workspaces: rows }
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
  await x.c.status(1, 2)
  assert.equal(x.rows[0].name, '任务看板 · 2 待处理')
  await x.c.status(0, 0)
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
})
test('用户自己改的名字不被覆盖', async () => {
  const x = await make()
  await x.c.init()
  x.rows[0].name = '我的看板'
  await x.c.status(3, 0)
  assert.equal(x.rows[0].name, '我的看板')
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
test('入口名称与 Agent 检测', async () => {
  assert.equal(labelOf(0, 3), '任务看板 · 3 待处理')
  assert.equal(labelOf(2, 0), '任务看板 · 2 进行中')
  const list = await detectAgents(async () => ({ agents: [{ id: 'codex', name: 'Codex' }, { id: 'pi', name: 'Pi' }] }))
  assert.deepEqual(list.map((a) => [a.id, a.installed]), [['codex', true], ['pi', true], ['claude', false]])
})
