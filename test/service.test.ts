import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY } from '../src/shared/util.ts'
import { memory, setup, wait } from './helpers.ts'

test('启动时的空闲信号不算完成，工作后结束进入待验收', async () => {
  const x = await setup()
  const { task: t } = await x.s.save(x.input({ run: true }))
  assert.equal(t.status, 'running')
  x.status('term1', 'done')
  await wait()
  assert.equal(x.task(t.id).status, 'running')
  x.status('term1', 'working')
  x.tool('term1', 'Edit', { file_path: 'D:\\work\\app\\src\\a.ts' })
  assert.equal(x.task(t.id).run!.now, '修改 src/a.ts')
  x.status('term1', 'done')
  await wait(30)
  const d = x.task(t.id)
  assert.deepEqual([d.status, d.reason, d.run!.ask], ['pending', 'review', '已完成：改好了。'])
  assert.equal(d.run!.files[0]!.path, 'src/a.ts')
})

test('提示词包含说明和验收标准', async () => {
  const x = await setup()
  await x.s.save(x.input({ run: true }))
  const p = x.calls.find((c) => c[0] === 'agent.launch')![1].prompt
  for (const s of ['修复分页', '第二页重复', '1. 翻页不重复']) assert.ok(p.includes(s))
})

test('启动请求返回前到达的信号会补放', async () => {
  const x = await setup()
  x.world.onLaunch = (id) => x.status(id, 'working')
  const { task: t } = await x.s.save(x.input({ run: true }))
  assert.equal(x.task(t.id).run!.seenWorking, true)
  assert.equal(x.task(t.id).run!.sessionId, 'sess')
})

test('以问号结尾的回复需要确认，回复后继续执行', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  x.world.screen = ['● 要保留旧接口吗？']
  x.status(term, 'done')
  await wait()
  assert.equal(x.task(id).reason, 'question')
  await x.s.reply(id, '保留')
  assert.equal(x.task(id).status, 'running')
  assert.equal(x.calls.find((c) => c[0] === 'terminal.sendText')![1].text, '保留')
  x.clock.t += 1000
  x.status(term, 'working')
  x.clock.t += 1000
  x.world.screen = ['● 已保留。', '  任务已完成']
  x.status(term, 'done')
  await wait()
  assert.equal(x.task(id).reason, 'review')
})

test('停下但没有报告完成时不提示验收', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  x.world.screen = ['● 第一步已经做好，接下来写接口。']
  x.status(term, 'done')
  await wait()
  assert.equal(x.task(id).reason, 'paused')
  await x.s.reply(id, '继续')
  x.clock.t += 1000
  x.status(term, 'working')
  x.clock.t += 1000
  x.world.screen = ['● 全部做好。', '  任务已完成']
  x.status(term, 'done')
  await wait()
  assert.deepEqual([x.task(id).reason, x.task(id).run!.ask], ['review', '全部做好。'])
})
test('旧版本启动的执行没有要求标记，结束后仍提示验收', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  x.task(id).run!.marks = undefined
  x.world.screen = ['● 改好了。']
  x.status(term, 'done')
  await wait()
  assert.equal(x.task(id).reason, 'review')
})
test('状态栏的进行中会转动，没有任务时停下', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  const texts = () => x.calls.filter((c) => c[0] === 'statusBar.update' && c[1].id === 'running' && c[1].text).map((c) => c[1].text as string)
  await wait(400)
  const seen = new Set(texts().filter((t) => t.endsWith(' 1 进行中')))
  assert.ok(seen.size >= 2, [...seen].join())
  x.status(term, 'done')
  await wait(30)
  assert.equal(x.task(id).status, 'pending')
  const n = texts().length
  await wait(400)
  assert.equal(texts().length, n)
})

test('终端选择题只能到终端回答', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  x.tool(term, 'AskUserQuestion', { questions: [{ question: '用哪种方案？', options: [{ label: 'A' }, { label: 'B' }] }] })
  x.status(term, 'waiting')
  const t = x.task(id)
  assert.deepEqual([t.reason, t.run!.interactive, t.run!.ask], ['question', true, '用哪种方案？\n可选：A、B'])
  await assert.rejects(x.s.reply(id, 'A'), /终端/)
  x.status(term, 'working')
  assert.equal(x.task(id).status, 'running')
})

test('请求授权时说明要执行的命令', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  x.tool(term, 'Bash', { command: 'git push' })
  x.status(term, 'waiting')
  assert.equal(x.task(id).reason, 'permission')
  assert.match(x.task(id).run!.ask!, /运行 git push/)
})

test('失败与中断结果', async () => {
  for (const [outcome, reason] of [['failure', 'failed'], ['interruption', 'stopped']] as const) {
    const x = await setup()
    const { id, term } = await x.working()
    x.status(term, 'done', 'sess', outcome)
    await wait()
    assert.equal(x.task(id).reason, reason)
  }
})

test('Agent 崩溃与终端关闭由对账发现', async () => {
  for (const [close, reason] of [[false, 'failed'], [true, 'stopped']] as const) {
    const x = await setup()
    const { id } = await x.working()
    x.world.agents = []
    if (close) x.world.terminals = []
    await x.s.tick()
    assert.equal(x.task(id).status, 'running', '一次未找到不下结论')
    await x.s.tick()
    assert.equal(x.task(id).reason, reason)
  }
})

test('启动后一直没有信号时提示，之后响应则恢复执行', async () => {
  const x = await setup()
  const { task: t } = await x.s.save(x.input({ run: true }))
  x.clock.t += 46e3
  await x.s.tick()
  assert.equal(x.task(t.id).reason, 'start')
  x.status('term1', 'done')
  assert.equal(x.task(t.id).status, 'running')
})

test('重启后会话断开，可以恢复会话继续', async () => {
  const x = await setup()
  const { id } = await x.working()
  await x.store.flush()
  const y = await setup({ kv: x.kv, now: x.clock.t + 6e4 })
  await y.s.tick()
  await y.s.tick()
  assert.equal(y.task(id).status, 'running', '启动初期先等待')
  y.clock.t += 21e3
  await y.s.tick()
  await y.s.tick()
  assert.equal(y.task(id).reason, 'lost')
  await y.s.reply(id, '继续')
  assert.equal(y.task(id).status, 'running')
  assert.ok(y.calls.some((c) => c[0] === 'agent.resume'))
  assert.equal(y.calls.find((c) => c[0] === 'terminal.sendText')![1].terminalId, y.task(id).run!.terminalId)
})

test('新建工作树，终端稍后才出现时按工作区归属', async () => {
  const x = await setup()
  x.world.instant = false
  const { task: t } = await x.s.save(x.input({ worktree: true, run: true }))
  const r = x.task(t.id).run!
  assert.deepEqual([r.branch, r.terminalId], ['orc-001', undefined])
  x.s.onStatus({ terminalId: 'late', sessionId: 's9', workspaceListId: 'wn', state: 'working' })
  assert.deepEqual([r.terminalId, r.sessionId, r.seenWorking], ['late', 's9', true])
  assert.equal(x.task(t.id).branch, 'main', '任务自身的工作区不变')
})

test('同工作区里用户自己的会话不影响任务', async () => {
  const x = await setup()
  const { id } = await x.working()
  x.s.onStatus({ terminalId: 'mine', sessionId: 'mine', workspaceListId: 'w1', state: 'waiting' })
  assert.equal(x.task(id).status, 'running')
})

test('已完成的任务不会被旧终端拉回进行中', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  x.status(term, 'done')
  await wait()
  x.s.accept(id)
  x.status(term, 'working')
  assert.equal(x.task(id).status, 'done')
})

test('启动失败时任务保留在未开始并返回原因', async () => {
  const x = await setup()
  x.world.fail['agent.launch'] = 'no such agent'
  const r = await x.s.save(x.input({ run: true }))
  assert.equal(r.task.status, 'todo')
  assert.match(r.error!, /启动失败/)
})

test('非 Git 项目不能新建工作树', async () => {
  const x = await setup()
  const { task: t } = await x.s.save(x.input({ projectId: 'p2', workspaceId: 'w2' }))
  await assert.rejects(x.s.run(t.id, 'new', false), /不是 Git/)
})

test('停止、验收、归档、撤销与自动归档', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  assert.throws(() => x.s.accept(id), /正在执行/)
  await x.s.stop(id)
  assert.ok(!x.world.terminals.includes(term))
  assert.equal(x.task(id).reason, 'stopped')
  const { undo } = x.s.accept(id)
  assert.equal(x.task(id).status, 'done')
  x.s.undo(undo)
  assert.equal(x.task(id).reason, 'stopped')
  x.s.accept(id)
  x.s.archive(id)
  assert.ok(x.task(id).archivedAt)
  x.s.restore(id)
  x.clock.t += 8 * DAY
  x.s.sweep()
  assert.ok(x.task(id).archivedAt)
  x.s.restore(id)
  x.s.sweep()
  assert.equal(x.task(id).archivedAt, undefined, '恢复后不会立刻再归档')
})

test('进行中任务可直接删除，同步关闭独占终端且不会因迟到结果写回', async () => {
  const x = await setup()
  const { id, term } = await x.working()
  const res = await x.s.delete(id)
  assert.deepEqual(res.deletedIds, [id])
  assert.equal(res.deletedSessions, 1)
  assert.ok(!x.world.terminals.includes(term), '删除进行中任务应同步关闭独占终端')
  x.status(term, 'done')
  await wait(30)
  await x.store.flush()
  assert.equal(x.store.tasks.size, 0)
  assert.ok(!x.kv.data.has('task:' + id))
})

test('写入失败后重试，编号不重复', async () => {
  const kv = memory()
  const x = await setup({ kv })
  kv.fail = true
  const a = await x.s.save(x.input())
  await x.store.flush()
  assert.ok(x.store.lastError)
  kv.fail = false
  await x.s.tick()
  await x.store.flush()
  assert.ok(kv.data.has('task:' + a.task.id))
  const y = await setup({ kv })
  assert.equal((await y.s.save(y.input())).task.no, 2)
})

test('归档分块在重新载入后完整', async () => {
  const x = await setup()
  const ids: string[] = []
  for (let i = 0; i < 30; i++) {
    const { task: t } = await x.s.save(x.input({ desc: '长'.repeat(6000) }))
    x.s.accept(t.id)
    x.s.archive(t.id)
    ids.push(t.id)
  }
  x.s.restore(ids[3]!)
  await x.s.delete(ids[4]!)
  await x.store.flush()
  for (const [k, v] of x.kv.data) assert.ok(Buffer.byteLength(JSON.stringify(v)) < 256 * 1024, k)
  const y = await setup({ kv: x.kv })
  assert.equal(y.store.tasks.size, 29)
  assert.equal(y.task(ids[3]!).archivedAt, undefined)
})

test('更新版本的数据只读', async () => {
  const kv = memory(new Map([['meta', { version: 9, nextNo: 5 }]]))
  const x = await setup({ kv })
  await assert.rejects(x.s.save(x.input()), /升级/)
})

test('命令不存在时很快说明原因', async () => {
  const x = await setup()
  const { task: t } = await x.s.save(x.input({ run: true }))
  x.world.screen = ['claude : 无法将“claude”项识别为 cmdlet、函数、脚本文件或可运行程序的名称。', 'PS D:\\work>']
  x.clock.t += 5e3
  await x.s.tick()
  assert.equal(x.task(t.id).reason, 'failed')
  assert.match(x.task(t.id).run!.ask!, /没有 Claude Code 的命令/)
})
test('默认选中最近一次任务的工作区', async () => {
  const x = await setup()
  await x.s.save(x.input({ projectId: 'p2', workspaceId: 'w2' }))
  assert.equal((await x.s.snapshot()).prefer.workspaceId, 'w2')
  x.s.onFocus('w1')
  assert.equal((await x.s.snapshot()).prefer.workspaceId, 'w1')
})

test('项目带上所在文件夹的名称', async () => {
  const x = await setup()
  assert.deepEqual(x.s.projects.map((p) => p.dir), ['app', 'docs'])
})

test('同步归档会话默认开启，兼容旧配置，且联动终端归档与恢复', async () => {
  const kv = memory(new Map([['meta', { version: 1, nextNo: 2, settings: { autoArchiveDays: 3 } }]]))
  const x = await setup({ kv })
  assert.deepEqual(x.store.settings, { autoArchiveDays: 3, archiveChatWithTask: true })

  // 开关开启时：手动归档关闭终端，恢复时同步重新打开会话
  const { id, term } = await x.working()
  x.status(term, 'done')
  await wait()
  x.s.accept(id)
  const { undo } = x.s.archive(id)
  await wait()
  assert.ok(!x.world.terminals.includes(term), '归档任务时应同步关闭终端')
  assert.equal(x.task(id).run!.terminalId, undefined)

  // 撤销归档时同步恢复会话
  x.s.undo(undo)
  await wait()
  assert.ok(x.calls.some((c) => c[0] === 'agent.resume'), '撤销归档时应同步恢复会话')
  const resumedTerm = x.task(id).run!.terminalId
  assert.ok(resumedTerm)

  // 再次归档后通过 restore 恢复，同样同步关闭与恢复
  x.calls.length = 0
  x.s.archive(id)
  await wait()
  assert.ok(!x.world.terminals.includes(resumedTerm!))
  x.s.restore(id)
  await wait()
  assert.ok(x.calls.some((c) => c[0] === 'agent.resume'), '恢复任务时应同步恢复会话')

  // 关闭同步归档会话开关后：归档与恢复都不触碰终端会话
  const saved = x.s.saveSettings({ archiveChatWithTask: false })
  assert.deepEqual(saved, { autoArchiveDays: 3, archiveChatWithTask: false })
  const liveTerm = x.task(id).run!.terminalId!
  x.calls.length = 0
  x.s.archive(id)
  await wait()
  assert.ok(x.world.terminals.includes(liveTerm), '关闭开关后归档任务不应关闭终端')
  x.s.restore(id)
  await wait()
  assert.ok(!x.calls.some((c) => c[0] === 'agent.resume'), '关闭开关后恢复任务不应触发 resume')
})

test('批量删除支持所有状态（含进行中），同步清理独占终端并保留共享终端', async () => {
  const x = await setup()
  const a = await x.s.save(x.input({ title: '未开始任务 A' }))
  const cRes = await x.s.save(x.input({ title: '待验收任务 C', run: true }))
  const cTerm = x.task(cRes.task.id).run!.terminalId!
  x.status(cTerm, 'working', 'sess-c')
  x.status(cTerm, 'done', 'sess-c')
  await wait(30)

  const dRes = await x.s.save(x.input({ title: '共享终端任务 D', run: true }))
  const dTerm = x.task(dRes.task.id).run!.terminalId!
  x.status(dTerm, 'working', 'sess-d')
  x.status(dTerm, 'done', 'sess-d')
  await wait(30)

  const bRes = await x.s.save(x.input({ title: '进行中任务 B', run: true }))
  const bTerm = x.task(bRes.task.id).run!.terminalId!
  x.status(bTerm, 'working', 'sess-b')

  const c = { id: cRes.task.id, term: cTerm }
  const d = { id: dRes.task.id, term: dTerm }
  const b = { id: bRes.task.id, term: bTerm }
  const sharedTerm = x.task(c.id).run!.terminalId!
  x.task(d.id).run!.terminalId = sharedTerm

  // 混合批量删除：未开始 A、进行中 B、待处理 C 全部直接删除，B 独占终端同步关闭，C 共享终端因 D 仍存在而保留
  const r1 = await x.s.deleteMany([a.task.id, b.id, c.id])
  assert.deepEqual(r1.deletedIds, [a.task.id, b.id, c.id])
  assert.equal(r1.skipped.length, 0)
  assert.equal(r1.deletedSessions, 1)
  assert.equal(r1.retainedSessions, 1)
  assert.ok(!x.world.terminals.includes(bTerm), '进行中任务 B 的独占终端应同步关闭')
  assert.ok(x.world.terminals.includes(sharedTerm), '仍被任务 D 关联的共享终端不应关闭')
  assert.ok(!x.store.tasks.has(b.id), '进行中任务 B 应被直接删除')

  // 单个进行中任务也支持直接删除，不卡控状态
  const eRes = await x.s.save(x.input({ title: '进行中任务 E', run: true }))
  const eTerm = x.task(eRes.task.id).run!.terminalId!
  x.status(eTerm, 'working', 'sess-e')
  const rSingle = await x.s.delete(eRes.task.id)
  assert.deepEqual(rSingle.deletedIds, [eRes.task.id])
  assert.equal(rSingle.deletedSessions, 1)
  assert.ok(!x.store.tasks.has(eRes.task.id), '单个进行中任务应被直接删除')
  assert.ok(!x.world.terminals.includes(eTerm), '单个进行中任务的独占终端应同步关闭')

  // 再删除 D 时该终端变为独占，同步关闭
  const r2 = await x.s.delete(d.id)
  assert.deepEqual(r2.deletedIds, [d.id])
  assert.equal(r2.deletedSessions, 1)
  assert.equal(r2.retainedSessions, 0)
  assert.ok(!x.world.terminals.includes(sharedTerm), '独占终端应随最后一个关联任务同步关闭')
})

test('新建任务默认设置持久化、增量更新、恢复初始值与旧数据兼容', async () => {
  const x = await setup()
  assert.equal(x.store.settings.taskDefaults, undefined)

  // 保存默认设置并保留已有归档配置
  const saved = x.s.saveSettings({
    taskDefaults: { agent: 'claude', model: 'claude-sonnet', effort: 'high', priority: 'high' }
  })
  assert.equal(saved.autoArchiveDays, 7)
  assert.equal(saved.archiveChatWithTask, true)
  assert.deepEqual(saved.taskDefaults, { agent: 'claude', model: 'claude-sonnet', effort: 'high', priority: 'high' })

  // 仅修改归档设置时保留已保存的默认配置
  const afterArchive = x.s.saveSettings({ autoArchiveDays: 30 })
  assert.equal(afterArchive.autoArchiveDays, 30)
  assert.deepEqual(afterArchive.taskDefaults, { agent: 'claude', model: 'claude-sonnet', effort: 'high', priority: 'high' })

  // 模拟重启重新加载 Store，默认设置仍然保留
  await x.store.flush()
  const { Store } = await import('../src/worker/store.ts')
  const reopened = new Store(x.kv)
  await reopened.load()
  assert.deepEqual(reopened.settings.taskDefaults, { agent: 'claude', model: 'claude-sonnet', effort: 'high', priority: 'high' })

  // 恢复初始值后，未指定模型时自动清除推理强度
  const reset = x.s.saveSettings({ taskDefaults: { agent: 'codex', priority: 'normal', effort: 'high' } })
  assert.deepEqual(reset.taskDefaults, { agent: 'codex', priority: 'normal' })
})
