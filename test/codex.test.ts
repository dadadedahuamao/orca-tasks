import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { ChatApi } from '../src/worker/chat.ts'
import { type ArchiveResult, type CodexApi, codexApi, codexHomes, NoCodex } from '../src/worker/codex.ts'
import { followText } from '../src/shared/util.ts'
import { memory, setup, wait } from './helpers.ts'

const A = '01a27c7f-cfa9-7932-a7a1-f7f8d3b0dfc1'
const B = '01a1862a-fecb-78f1-b0b4-1fa8bd9f17b1'

/** 创建只提供启动能力的聊天接口 */
const chatOf = (): ChatApi => ({
  start: async () => ({ chat: 'c1' }),
  create: async () => ({ chat: 'c1' }),
  read: async () => [],
  send: async () => ({}),
  rename: async () => ({}),
  closeTerminal: async () => ({})
})
/** 创建可模拟会话被占用的归档接口 */
function fake() {
  const box = { ops: [] as [string, boolean][], error: undefined as Error | undefined, result: 'changed' as ArchiveResult, gate: undefined as Promise<void> | undefined }
  const codex: CodexApi = {
    async setArchived(id, archived) {
      box.ops.push([id, archived])
      await box.gate
      if (box.error) throw box.error
      return box.result
    }
  }
  return { box, codex }
}
/** 创建一个已验收的 Codex 聊天任务 */
async function finished(x: Awaited<ReturnType<typeof setup>>, sessionId = A) {
  const { task } = await x.s.save(x.input({ agent: 'codex', run: true }))
  const r = x.task(task.id).run!
  Object.assign(r, { sessionId })
  Object.assign(x.task(task.id), { status: 'pending' })
  x.s.accept(task.id)
  return task.id
}

test('按会话文件所在主目录执行归档与取消归档，支持压缩文件并忽略重复操作', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'codex-home-'))
  try {
    const [h1, h2] = [path.join(root, 'h1'), path.join(root, 'h2')]
    const day = path.join(h2, 'sessions', '2026', '12', '16')
    await mkdir(h1, { recursive: true })
    await mkdir(day, { recursive: true })
    await mkdir(path.join(h2, 'archived_sessions'))
    const name = `rollout-2026-12-16T09-38-00-${A}.jsonl.zst`
    await writeFile(path.join(day, name), '')
    await writeFile(path.join(day, `rollout-2026-12-16T09-38-00-${B}.jsonl`), '')
    const runs: [string, string[]][] = []
    const api = codexApi(async (home, args) => {
      runs.push([home, args])
      const [from, to] = args[0] === 'archive' ? [day, path.join(h2, 'archived_sessions')] : [path.join(h2, 'archived_sessions'), day]
      await rename(path.join(from, name), path.join(to, name))
    }, async () => [h1, h2])

    assert.equal(await api.setArchived(A, true), 'changed')
    assert.equal(await api.setArchived(A, true), 'already')
    assert.equal(await api.setArchived(A, false), 'changed')
    assert.equal(await api.setArchived(A, false), 'already')
    assert.equal(await api.setArchived('01a27c7f-cfa9-7932-a7a1-f7f8d3b0dfff', true), 'missing')
    assert.equal(await api.setArchived('x" & calc', true), 'missing', '编号格式不对时不得执行命令')
    assert.deepEqual(runs, [[h2, ['archive', A]], [h2, ['unarchive', A]]])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('查找 Codex 主目录时包含默认目录与 Orca 各账号目录，并去除重复', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'codex-homes-'))
  try {
    const own = path.join(root, '.codex')
    const account = path.join(root, 'orca', 'codex-accounts', 'a1', 'home')
    await mkdir(own)
    await mkdir(account, { recursive: true })
    const homes = await codexHomes({ CODEX_HOME: own, ORCA_USER_DATA_PATH: path.join(root, 'orca') }, root)
    assert.deepEqual(homes.map((h) => path.relative(root, h).split(path.sep).join('/')).map((h) => h.slice(h.indexOf('.codex') >= 0 ? h.indexOf('.codex') : h.indexOf('orca/'))), ['.codex', 'orca/codex-accounts/a1/home'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('归档、撤销、恢复和到期自动归档 Codex 任务时同步对应会话', async () => {
  const { box, codex } = fake()
  const x = await setup({ chat: chatOf(), codex })
  const id = await finished(x)
  const { undo } = x.s.archive(id)
  await wait()
  x.s.undo(undo)
  await wait()
  assert.deepEqual(box.ops, [[A, true], [A, false]])
  x.s.archive(id)
  await wait()
  x.s.restore(id)
  await wait()
  assert.deepEqual(box.ops.slice(2), [[A, true], [A, false]])
  assert.equal(x.task(id).run!.archiving, undefined)

  x.clock.t += 8 * 864e5
  x.s.sweep()
  await wait()
  assert.ok(x.task(id).archivedAt)
  assert.deepEqual(box.ops.slice(4), [[A, true]])
})

test('会话被占用时保留待办，重启后继续重试直到成功', async () => {
  const { box, codex } = fake()
  box.error = new Error('failed to archive session')
  const kv = memory()
  const x = await setup({ kv, chat: chatOf(), codex })
  const id = await finished(x)
  x.s.archive(id)
  await wait()
  assert.equal(x.task(id).run!.archiving?.to, true)
  await x.s.tick()
  await wait()
  assert.equal(box.ops.length, 1, '未到重试时间不重复执行')
  x.clock.t += 61e3
  await x.s.tick()
  await wait()
  assert.equal(box.ops.length, 2)
  await x.store.flush()

  box.error = undefined
  const y = await setup({ kv, now: x.clock.t, chat: chatOf(), codex })
  assert.equal(y.task(id).run!.archiving?.to, true, '待办随任务保存')
  await y.s.tick()
  await wait()
  assert.equal(box.ops.length, 3)
  assert.equal(y.task(id).run!.archiving, undefined)
  y.clock.t += 36e5
  await y.s.tick()
  await wait()
  assert.equal(box.ops.length, 3, '成功后不再执行')
})

test('归档尚未完成就撤销时，最终以取消归档为准', async () => {
  const { box, codex } = fake()
  let open = () => {}
  box.gate = new Promise((ok) => (open = ok))
  const x = await setup({ chat: chatOf(), codex })
  const id = await finished(x)
  const { undo } = x.s.archive(id)
  await wait()
  x.s.undo(undo)
  open()
  await wait()
  assert.deepEqual(box.ops, [[A, true], [A, false]])
  assert.equal(x.task(id).run!.archiving, undefined)
})

test('没有 Codex 命令行或超过期限时放弃，关闭开关或会话仍被使用时不归档', async () => {
  const { box, codex } = fake()
  const x = await setup({ chat: chatOf(), codex })
  const a = await finished(x)
  box.error = new NoCodex('找不到 Codex 命令行')
  x.s.archive(a)
  await wait()
  assert.equal(x.task(a).run!.archiving, undefined)

  const b = await finished(x, B)
  box.error = new Error('failed to archive session')
  x.s.archive(b)
  await wait()
  x.clock.t += 8 * 864e5
  await x.s.tick()
  await wait()
  assert.equal(x.task(b).run!.archiving, undefined, '超过七天后放弃')

  // 两个任务共用一个会话时，等最后一个归档才处理
  box.error = undefined
  box.ops.length = 0
  const shared = '01a27c7f-cfa9-7932-a7a1-000000000001'
  const [c, d] = [await finished(x, shared), await finished(x, shared)]
  x.s.archive(c)
  await wait()
  assert.deepEqual(box.ops, [])
  x.s.archive(d)
  await wait()
  assert.deepEqual(box.ops, [[shared, true]])

  box.ops.length = 0
  x.s.saveSettings({ archiveChatWithTask: false })
  const e = await finished(x)
  x.s.archive(e)
  await wait()
  x.s.restore(e)
  await wait()
  assert.deepEqual(box.ops, [])
})

test('终端里的 Codex 任务先关闭终端再归档，恢复和打开时先取消归档', async () => {
  const { box, codex } = fake()
  const x = await setup({ codex })
  const { id, term } = await x.working({ agent: 'codex' })
  x.status(term, 'done', A)
  await wait()
  x.s.accept(id)
  let closed = false
  const set = codex.setArchived
  codex.setArchived = (...v) => {
    closed = !x.world.terminals.includes(term)
    return set(...v)
  }
  x.s.archive(id)
  await wait()
  assert.ok(closed, '归档前终端应已关闭')
  assert.deepEqual(box.ops, [[A, true]])

  x.calls.length = 0
  await x.s.focus(id)
  assert.deepEqual(box.ops.at(-1), [A, false])
  assert.ok(x.calls.some((c) => c[0] === 'agent.resume'))

  x.s.restore(id)
  await wait()
  x.s.archive(id)
  await wait()
  box.ops.length = 0
  x.calls.length = 0
  x.s.restore(id)
  await wait()
  assert.deepEqual(box.ops, [[A, false]])
  assert.ok(x.calls.some((c) => c[0] === 'agent.resume'))
})

test('归档提示按会话实际支持情况显示', async () => {
  const { codex } = fake()
  const x = await setup({ chat: chatOf(), codex })
  const viewOf = (id: string) => x.s.view(x.task(id))
  const text = (id: string, sync = true) => followText('move', viewOf(id), sync)
  const id = await finished(x)
  assert.equal(viewOf(id).run!.follow, 'archive')
  assert.match(text(id), /同步归档对应会话/)
  assert.match(text(id, false), /对应会话保持原状/)
  assert.match(followText('restore', viewOf(id), true), /同步取消归档对应会话/)

  // 没有会话编号、远程环境或其他 Agent 的聊天不能归档
  x.task(id).run!.sessionId = undefined
  assert.equal(viewOf(id).run!.follow, 'none')
  Object.assign(x.task(id).run!, { sessionId: A, envId: 'east' })
  assert.equal(viewOf(id).run!.follow, 'none')
  x.task(id).run!.envId = undefined
  x.task(id).agent = 'claude'
  assert.equal(viewOf(id).run!.follow, 'none')
  assert.match(text(id), /暂不支持同步归档/)

  // 终端任务关闭终端，没有会话的任务不提会话
  Object.assign(x.task(id).run!, { chat: undefined, terminalId: 'term1' })
  assert.match(text(id), /关闭对应终端/)
  const { task } = await x.s.save(x.input())
  assert.ok(!/会话|终端/.test(text(task.id)))
})

test('会话被占用时归档实时透出待归档视图，恢复直接抵消未执行待办，释放后支持强制抢占', async () => {
  const { box, codex } = fake()
  box.error = new Error('thread already has an active writer')
  const x = await setup({ chat: chatOf(), codex })
  const id = await finished(x)

  x.s.archive(id)
  const archivedView = await x.s.waitArchiveSync(id)
  assert.equal(archivedView.run?.archiving?.to, true)
  assert.equal(box.ops.length, 1)

  // 会话尚未归档成功时点恢复，应直接抵消待办而不发起取消归档
  x.s.restore(id)
  const restoredView = await x.s.waitArchiveSync(id)
  assert.equal(restoredView.run?.archiving, undefined)
  assert.equal(box.ops.length, 1)

  // 再次归档并在锁释放后强制立即抢占重试
  x.s.archive(id)
  await x.s.waitArchiveSync(id)
  assert.equal(x.task(id).run?.archiving?.to, true)
  box.error = undefined
  x.s.retryCodexArchive(true)
  await wait()
  assert.equal(x.task(id).run?.archiving, undefined)
  assert.deepEqual(box.ops, [[A, true], [A, true], [A, true]])
})
