import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type ChatApi, chatApi, type Entry, NoChat, normalizeOrcaSessionId, toMessages, turnOf } from '../src/worker/chat.ts'
import { setup, wait } from './helpers.ts'

const user = (text: string): Entry => ({ kind: 'message', role: 'user', text })
const agent = (text: string): Entry => ({ kind: 'message', role: 'assistant', text })
const shell: Entry = { kind: 'tool', name: 'shell', state: 'completed' }
const error = (text: string): Entry => ({ kind: 'error', text })

async function make() {
  const log: any[][] = []
  const box = { entries: [user('任务说明')] as Entry[], down: undefined as Error | undefined, sending: undefined as (() => void) | undefined }
  const chat: ChatApi = {
    async start(o) {
      log.push(['start', o])
      if (box.down) throw box.down
      return { chat: 'c1' }
    },
    async create(o) {
      log.push(['create', o])
      x.world.workspaces.push({ id: 'wt9', projectId: 'p1', name: o.name, branch: o.name, path: 'D:\\wt\\orc-001', hostId: 'local' })
      return { chat: 'c1', path: 'd:/wt/orc-001' }
    },
    read: async () => box.entries,
    send: async (...a) => {
      log.push(['send', ...a])
      box.sending?.()
    },
    rename: async (...a) => void log.push(['rename', ...a]),
    closeTerminal: async (...a) => void log.push(['closeTerminal', ...a])
  }
  const x = await setup({ chat })
  const on = (state: 'working' | 'done' | 'blocked', outcome?: string) =>
    x.s.onStatus({ paneKey: 'structured-agent-session-c1:leaf', sessionId: 'sess', workspaceListId: 'w1', state, mainAgent: { outcome } })
  const run = async (v = {}) => {
    const { task } = await x.s.save(x.input({ ...v, run: true }))
    return task.id
  }
  return { ...x, log, box, on, run, names: () => log.map((l) => l[0]) }
}

test('提示词建单在指定项目启动一个新聊天，沿用默认配置，不额外创建任务', async () => {
  const x = await make()
  x.s.agents[0]!.models = [{ id: 'm1', name: 'M1', efforts: [{ value: 'high', label: '高' }] }]
  x.store.settings.taskDefaults = { agent: 'claude', model: 'm1', effort: 'high' }
  const result = await x.s.startPrompt({ projectId: 'p2', workspaceId: 'w2', request: '任务一\n任务二', status: '待执行', images: [] })
  assert.equal(result.chat, 'c1')
  assert.deepEqual(x.names(), ['start'])
  const options = x.log[0]![1]
  assert.equal(options.workspaceId, 'w2')
  assert.equal(options.show, true)
  assert.equal(options.agent, 'claude')
  assert.equal(options.model, 'm1')
  assert.equal(options.effort, 'high')
  assert.match(options.prompt, /create_task/)
  assert.match(options.prompt, /项目：D:\/work\/docs .*待执行.*run=false/)
  assert.match(options.prompt, /任务一\n任务二/)
  assert.equal(x.store.tasks.size, 0)
})

test('空需求、项目错配、图片无效或远程不可读时均不启动，聊天失败不重发', async () => {
  const x = await make()
  const v = { projectId: 'p1', workspaceId: 'w1', request: '按图建单', status: '执行中' as const, images: [] }
  await assert.rejects(x.s.startPrompt({ ...v, request: '  ' }), /需求/)
  await assert.rejects(x.s.startPrompt({ ...v, projectId: 'p2' }), /工作区/)
  await assert.rejects(x.s.startPrompt({ ...v, images: ['../a.png'] }), /图片/)
  await assert.rejects(x.s.startPrompt({ ...v, images: ['missing-1.png'] }), /图片/)
  x.world.workspaces[0].hostId = 'ssh'
  await assert.rejects(x.s.startPrompt({ ...v, images: ['missing-1.png'] }), /本机图片/)
  assert.deepEqual(x.names(), [])
  x.world.workspaces[0].hostId = 'local'
  x.box.down = new NoChat('当前不支持聊天')
  await assert.rejects(x.s.startPrompt(v), /当前不支持聊天/)
  assert.deepEqual(x.names(), ['start'])
  assert.equal(x.world.terminals.length, 0)
})

test('即使返回了新会话编号，首条消息未送达也不报告成功或重复发送', async () => {
  let launches = 0
  const chat = chatApi(async () => {
    launches++
    return { outcome: { kind: 'structured', sessionId: 's1' }, prompt: { outcome: 'failed' } } as never
  })
  const { s, store } = await setup({ chat })
  await assert.rejects(
    s.startPrompt({ projectId: 'p1', workspaceId: 'w1', request: '修复分页', status: '执行中', images: [] }),
    /未确认建单消息已送达/
  )
  assert.equal(launches, 1)
  assert.equal(store.tasks.size, 0)
})

test('任务在聊天会话里执行，说明保留换行', async () => {
  const x = await make()
  const id = await x.run({ model: 'm1' })
  const [, o] = x.log[0]!
  assert.equal(o.workspaceId, 'w1')
  assert.equal(o.model, 'm1')
  assert.match(o.prompt, /修复分页[\s\S]*\n[\s\S]*翻页不重复/)
  assert.deepEqual(x.log[1], ['rename', 'c1', 'ORC-001 修复分页'])
  assert.ok(!x.calls.some(([m]) => m === 'agent.launch'), '不再启动终端')
  assert.equal(x.s.view(x.task(id)).run!.chat, true)
})
test('执行、完成、验收', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  x.box.entries.push(agent('先看代码'), shell, shell)
  await wait(40)
  const r = x.task(id).run!
  assert.equal(r.now, '正在运行命令')
  assert.deepEqual(r.messages!.map((m) => m.text), ['先看代码', '运行 2 条命令'])
  assert.equal(r.calls.at(-1)![1], 2)
  x.box.entries.push(agent('已经修好，测试通过。\n\n任务已完成'))
  x.on('done', 'success')
  await wait(40)
  assert.equal(x.task(id).status, 'pending')
  assert.equal(x.task(id).reason, 'review')
  assert.equal(r.ask, '已经修好，测试通过。')
  await x.s.accept(id)
  assert.equal(x.task(id).status, 'done')
})
test('Agent 提问后可以多行回复并继续', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  x.box.entries.push(agent('两种写法都可以，要不要保留旧接口？'))
  x.on('done', 'success')
  await wait(40)
  assert.equal(x.task(id).reason, 'question')
  await x.s.reply(id, '保留。\n另外补充测试')
  assert.deepEqual(x.log.at(-1), ['send', 'c1', '保留。\n另外补充测试', false])
  assert.equal(x.task(id).status, 'running')
  x.box.entries.push(user('保留。\n另外补充测试'), agent('已补充。'))
  x.on('working')
  x.on('done', 'success')
  await wait(40)
  assert.equal(x.task(id).run!.ask, '已补充。')
})
test('先确认原型再继续开发，做完之前不提示验收', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  x.box.entries.push(agent('已重构原型。\n\n请打开最新原型确认效果，拍板后我立刻开始开发正式的插件并做实机验证。'))
  x.on('done', 'success')
  await wait(40)
  assert.equal(x.task(id).reason, 'question')
  // 用户直接在会话里回复
  x.box.entries.push(user('可以，继续'))
  x.on('working')
  assert.equal(x.task(id).status, 'running')
  x.box.entries.push(agent('已完成基础框架。'))
  x.on('done', 'success')
  await wait(40)
  assert.equal(x.task(id).reason, 'paused')
  x.on('working')
  x.box.entries.push(user('继续'), agent('插件已开发并验证。\n\n任务已完成'))
  x.on('done', 'success')
  await wait(40)
  assert.deepEqual([x.task(id).reason, x.task(id).run!.ask], ['review', '插件已开发并验证。'])
  // 验收后又在会话里继续，任务回到进行中；之后的补充对话不再要求标记
  await x.s.accept(id)
  x.on('working')
  assert.deepEqual([x.task(id).status, x.task(id).doneAt], ['running', undefined])
  x.box.entries.push(user('再改个标题'), agent('标题已改。'))
  x.on('done', 'success')
  await wait(40)
  assert.equal(x.task(id).reason, 'review')
})
test('很长的回复保留末尾的完成标记', () => {
  const m = toMessages([user('说明'), agent('开头' + '字'.repeat(6000) + '\n\n任务已完成')])
  assert.ok(m[0]!.text.endsWith('任务已完成') && m[0]!.text.length <= 4000)
})
test('发送返回之前就开始工作，仍记为看板里的回复', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  x.box.entries.push(agent('完成\n\n任务已完成'))
  x.on('done', 'success')
  await wait(40)
  x.box.sending = () => x.on('working')
  await x.s.reply(id, '再改一处')
  const t = x.task(id)
  assert.deepEqual([t.status, t.run!.seenWorking, t.run!.confirmBy], ['running', true, undefined])
  assert.deepEqual([t.run!.feed[0]!.text, t.run!.feed[1]!.text], ['你回复了 Agent', '本轮执行结束'])
})
test('发送失败时恢复原状', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  x.box.entries.push(agent('要不要继续？'))
  x.on('done', 'success')
  await wait(40)
  const before = structuredClone(x.task(id))
  x.box.sending = () => {
    throw new Error('会话已关闭')
  }
  await assert.rejects(x.s.reply(id, '继续'), /发送失败：会话已关闭/)
  const { updatedAt: _a, ...now } = x.task(id)
  const { updatedAt: _b, ...old } = before
  assert.deepEqual(now, old)
})
test('执行中可以补充要求，完成后可以继续对话', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  await x.s.reply(id, '顺便更新说明')
  assert.deepEqual(x.log.at(-1), ['send', 'c1', '顺便更新说明', true])
  assert.equal(x.task(id).status, 'running')
  assert.equal(x.task(id).run!.messages!.at(-1)!.text, '顺便更新说明')
  x.box.entries.push(agent('完成'))
  x.on('done', 'success')
  await wait(40)
  await x.s.accept(id)
  await x.s.reply(id, '再补一个测试')
  assert.equal(x.task(id).status, 'running')
  assert.equal(x.task(id).doneAt, undefined)
})
test('重启后仍能关闭以前的终端', async () => {
  const x = await make()
  x.box.down = new NoChat('unavailable')
  const id = await x.run()
  x.world.terminals.length = 0
  await x.s.stop(id)
  x.box.down = undefined
  x.task(id).run!.terminalId = 'old'
  await x.s.run(id, 'here', false)
  assert.ok(x.log.some((l) => l[0] === 'closeTerminal' && l[1] === 'old'))
})
test('模型不可用时说明原因，不等待超时', async () => {
  const x = await make()
  const id = await x.run({ model: 'bad' })
  x.box.entries.push(error("Codex couldn't use the selected model. Pick another model and send again."))
  x.on('done')
  await wait(40)
  assert.equal(x.task(id).reason, 'failed')
  assert.match(x.task(id).run!.ask!, /换一个模型/)
})
test('停止后收尾信号不会让任务重新开始', async () => {
  const x = await make()
  const id = await x.run()
  x.on('working')
  await x.s.stop(id)
  assert.equal(x.log.at(-1)![0], 'send')
  assert.equal(x.log.at(-1)![3], true)
  x.on('working')
  await wait(20)
  assert.equal(x.task(id).reason, 'stopped')
  x.on('done')
  await wait(20)
  assert.equal(x.task(id).reason, 'stopped')
  await x.s.reply(id, '继续完成上面的任务。')
  x.on('working')
  assert.equal(x.task(id).status, 'running')
})
test('不支持聊天的 Agent 改用终端，其他错误不重复启动', async () => {
  const x = await make()
  x.box.down = new NoChat('unavailable')
  const id = await x.run()
  assert.ok(x.task(id).run!.terminalId)
  assert.equal(x.s.view(x.task(id)).run!.chat, false)
  const y = await make()
  y.box.down = new Error('timeout')
  await y.run().catch(() => {})
  assert.ok(!y.calls.some(([m]) => m === 'agent.launch'))
})
test('独立工作树按路径找到，之后的执行信号对应到任务', async () => {
  const x = await make()
  const id = await x.run({ worktree: true })
  assert.equal(x.log[0]![0], 'create')
  assert.equal(x.task(id).run!.workspaceId, 'wt9')
  x.s.onFocus('wt9')
  assert.equal((await x.s.snapshot()).prefer.workspaceId, 'w1', '新任务回到来源的工作区')
  x.on('working')
  assert.equal(x.task(id).run!.seenWorking, true)
})
test('命令行参数与错误识别', async () => {
  const seen: string[][] = []
  const api = chatApi(async (args) => {
    seen.push(args)
    if (args.includes('gemini')) throw Object.assign(new Error('x'), { code: 'agent_launch_surface_unavailable' })
    if (args[0] === 'open') return { ok: true, windowKey: 'win-1' } as never
    return { outcome: { kind: 'structured', sessionId: 's' } } as never
  })
  assert.deepEqual(await api.start({ agent: 'codex', model: 'm', effort: 'high', prompt: 'a\nb', show: true, workspaceId: 'w' }), { chat: 's' })
  assert.deepEqual(seen[0], ['agent', 'launch', '--worktree', 'w', '--agent', 'codex', '--surface', 'chat', '--model', 'm', '--effort', 'high', '--prompt', 'a\nb', '--focus'])
  await api.start({ agent: 'codex', effort: 'high', prompt: 'x', show: false, workspaceId: 'w' })
  assert.deepEqual(seen[1], ['agent', 'launch', '--worktree', 'w', '--agent', 'codex', '--surface', 'chat', '--prompt', 'x'])
  await api.activate!('id:w')
  assert.deepEqual(seen[2], ['worktree', 'activate', '--worktree', 'id:w'])
  await api.openWindow!('identity:wt2:local:1')
  assert.deepEqual(seen[3], ['open', '--new-window', '--worktree', 'identity:wt2:local:1'])
  assert.deepEqual(seen[4], ['window', 'focus', 'win-1'])
  await assert.rejects(api.start({ agent: 'gemini', prompt: 'a', show: false, workspaceId: 'w' }), NoChat)
})
test('整理会话内容', () => {
  const m = toMessages([user('说明'), shell, shell, agent('好'), shell, error('断开'), agent('恢复')])
  assert.deepEqual(m.map((x) => x.text), ['运行 2 条命令', '好', '运行 1 条命令', '断开', '恢复'])
  assert.deepEqual(turnOf(m), { said: '恢复', error: '' })
  assert.equal(turnOf(toMessages([user('说明'), agent('好'), error('断开')])).error, '断开')
})
test('打开本机聊天会话优先直接打开独立新窗口，不切走主窗口', async () => {
  const opened: string[] = []
  const activated: string[] = []
  const chat: ChatApi = {
    start: async () => ({ chat: 'c-win' }),
    create: async () => ({ chat: 'c-win' }),
    read: async () => [user('任务说明')],
    send: async () => ({}),
    rename: async () => ({}),
    closeTerminal: async () => ({}),
    openWindow: async (selector) => {
      opened.push(selector)
      return { windowKey: 'win-2' }
    },
    activate: async (selector) => {
      activated.push(selector)
      x.s.onFocus('w1')
      return {}
    }
  }
  const x = await setup({ chat })
  const { task } = await x.s.save(x.input({ run: true }))
  x.calls.length = 0
  const res = await x.s.focus(task.id)
  assert.equal(res, null)
  assert.deepEqual(opened, ['id:w1'])
  assert.deepEqual(activated, [])
  assert.ok(!x.calls.some(([m]) => m === 'workspace.open'), '成功打开独立新窗口后不再切走主窗口')
})
test('独立新窗口打开失败时降级在当前窗口切换，切入看板后不被旧 lastFocus 误判', async () => {
  const opened: string[] = []
  const activated: string[] = []
  const chat: ChatApi = {
    start: async () => ({ chat: 'c-deg' }),
    create: async () => ({ chat: 'c-deg' }),
    read: async () => [user('任务说明')],
    send: async () => ({}),
    rename: async () => ({}),
    closeTerminal: async () => ({}),
    openWindow: async (selector) => {
      opened.push(selector)
      throw new Error('open failed')
    },
    activate: async (selector) => {
      activated.push(selector)
      x.s.onFocus('w1')
      return {}
    }
  }
  const x = await setup({ chat })
  const { task } = await x.s.save(x.input({ run: true }))
  // 先停留在业务工作区 w1，再切入隐藏的任务中心工作区，模拟从任务看板降级切换
  x.s.onFocus('w1')
  x.s.onFocus('center-hidden')
  x.calls.length = 0
  const res = await x.s.focus(task.id)
  assert.equal(res, null)
  assert.deepEqual(opened, ['id:w1', 'path:D:/work/app'])
  assert.ok(x.calls.some(([m]) => m === 'workspace.open'), '降级时应在当前窗口调用 workspace.open')
  assert.deepEqual(activated, ['id:w1'], '切入看板后不应因 lastFocus 残留而跳过 activate 兜底')
})
test('独立新窗口与当前窗口切换全部失败时返回定位提示', async () => {
  const opened: string[] = []
  const activated: string[] = []
  const chat: ChatApi = {
    start: async () => ({ chat: 'c-fb' }),
    create: async () => ({ chat: 'c-fb' }),
    read: async () => [user('任务说明')],
    send: async () => ({}),
    rename: async () => ({}),
    closeTerminal: async () => ({}),
    openWindow: async (selector) => {
      opened.push(selector)
      throw new Error('open failed')
    },
    activate: async (selector) => {
      activated.push(selector)
      throw new Error('activate failed')
    }
  }
  const x = await setup({ chat })
  const { task } = await x.s.save(x.input({ run: true }))
  const fallback = await x.s.focus(task.id)
  assert.deepEqual(opened, ['id:w1', 'path:D:/work/app'])
  assert.deepEqual(activated, ['id:w1', 'path:D:/work/app'])
  assert.deepEqual(fallback, { fallback: true, projectName: '平台', branch: 'main', title: 'ORC-001 修复分页' })
})

test('同步归档会话开关开启时聊天会话跟随归档与取消归档，关闭时互不影响', async () => {
  const ops: [string, string][] = []
  const chat: ChatApi = {
    start: async () => ({ chat: 'c-sync' }),
    create: async () => ({ chat: 'c-sync' }),
    read: async () => [user('任务说明')],
    send: async () => ({}),
    rename: async () => ({}),
    closeTerminal: async () => ({}),
    archive: async (id) => void ops.push(['archive', id]),
    unarchive: async (id) => void ops.push(['unarchive', id])
  }
  const x = await setup({ chat })
  const { task } = await x.s.save(x.input({ run: true }))
  x.s.onStatus({ paneKey: 'structured-agent-session-c-sync:leaf', sessionId: 's1', workspaceListId: 'w1', state: 'working' })
  x.s.onStatus({ paneKey: 'structured-agent-session-c-sync:leaf', sessionId: 's1', workspaceListId: 'w1', state: 'done', mainAgent: { outcome: 'success' } })
  await wait(40)
  x.s.accept(task.id)

  const { undo } = x.s.archive(task.id)
  await wait()
  assert.deepEqual(ops, [['archive', 'c-sync']])

  x.s.undo(undo)
  await wait()
  assert.deepEqual(ops, [['archive', 'c-sync'], ['unarchive', 'c-sync']])

  x.s.archive(task.id)
  await wait()
  x.s.restore(task.id)
  await wait()
  assert.deepEqual(ops, [
    ['archive', 'c-sync'],
    ['unarchive', 'c-sync'],
    ['archive', 'c-sync'],
    ['unarchive', 'c-sync']
  ])

  ops.length = 0
  x.s.saveSettings({ archiveChatWithTask: false })
  x.s.archive(task.id)
  await wait()
  x.s.restore(task.id)
  await wait()
  assert.deepEqual(ops, [])
})

test('删除任务同步删除独占聊天会话，共享会话保留，删除失败或未开放接口时明确提示', async () => {
  const deleted: [string, string | undefined][] = []
  let failId = ''
  let n = 0
  const chat: ChatApi = {
    start: async () => ({ chat: 'c-' + ++n }),
    create: async () => ({ chat: 'c-' + ++n }),
    read: async () => [user('任务说明')],
    send: async () => ({}),
    rename: async () => ({}),
    closeTerminal: async () => ({}),
    delete: async (id, envId) => {
      if (id === failId) throw new Error('session locked')
      deleted.push([id, envId])
    }
  }
  const x = await setup({ chat })
  const t1 = (await x.s.save(x.input({ title: '任务 1', run: true }))).task.id
  const t2 = (await x.s.save(x.input({ title: '任务 2', run: true }))).task.id
  const t3 = (await x.s.save(x.input({ title: '任务 3', run: true }))).task.id
  const t4 = (await x.s.save(x.input({ title: '任务 4', run: true }))).task.id
  for (const id of [t1, t2, t3, t4]) await x.s.stop(id)

  // 让 t2 和 t3 共享 c-2，且 t3 归档；删除 t2 时应保留共享会话 c-2
  x.task(t3).run!.chat = x.task(t2).run!.chat
  x.s.accept(t3)
  x.s.archive(t3)
  assert.equal(deleted.length, 0, '归档任务不得删除关联会话')

  const r1 = await x.s.deleteMany([t1, t2])
  assert.deepEqual(r1.deletedIds, [t1, t2])
  assert.equal(r1.deletedSessions, 1)
  assert.equal(r1.retainedSessions, 1)
  assert.deepEqual(r1.sessionFailures, [])
  assert.deepEqual(deleted, [['c-1', undefined]])

  // 删除失败时任务仍删除且在 sessionFailures 中明确报错
  failId = x.task(t4).run!.chat!
  const r2 = await x.s.deleteMany([t3, t4])
  assert.deepEqual(r2.deletedIds, [t3, t4])
  assert.equal(r2.deletedSessions, 1, 't3 删除后 c-2 变为独占并成功删除')
  assert.equal(r2.sessionFailures.length, 1)
  assert.equal(r2.sessionFailures[0]!.sessionId, failId)
  assert.match(r2.sessionFailures[0]!.message, /session locked/)

  // 宿主未开放 chat.delete 接口时明确提示而非静默成功
  const noDel = await make()
  const tid = await noDel.run()
  await noDel.s.stop(tid)
  const r3 = await noDel.s.delete(tid)
  assert.deepEqual(r3.deletedIds, [tid])
  assert.equal(r3.deletedSessions, 0)
  assert.equal(r3.sessionFailures.length, 1)
  assert.match(r3.sessionFailures[0]!.message, /暂未开放/)
})

test('normalizeOrcaSessionId 与 showAgent 兼容 places 结构', async () => {
  assert.equal(normalizeOrcaSessionId('b2f46352-88b8-4464-92af-c129e9309dcf'), 'b2f46352-88b8-4464-92af-c129e9309dcf')
  assert.equal(normalizeOrcaSessionId('orca_session_id:b2f46352-88b8-4464-92af-c129e9309dcf'), 'b2f46352-88b8-4464-92af-c129e9309dcf')
  assert.equal(normalizeOrcaSessionId('structured-agent-session-b2f46352-88b8-4464-92af-c129e9309dcf'), 'b2f46352-88b8-4464-92af-c129e9309dcf')
  assert.equal(normalizeOrcaSessionId('structured-agent-session-b2f46352-88b8-4464-92af-c129e9309dcf:61c68c2a'), 'b2f46352-88b8-4464-92af-c129e9309dcf')

  const api = chatApi(async (args) => {
    assert.deepEqual(args, ['agent', 'show', 'orca_session_id:s-place'])
    return {
      orcaSessionId: 's-place',
      kind: 'chat',
      places: [
        {
          orcaSessionId: 's-place',
          kind: 'chat',
          agent: 'antigravity',
          state: 'working',
          worktreeId: 'w1',
          paneKey: 'structured-agent-session-s-place:tab1'
        }
      ]
    } as never
  })
  const shown = await api.showAgent!('s-place')
  assert.equal(shown?.orcaSessionId, 's-place')
  assert.equal(shown?.agent, 'antigravity')
  assert.equal(shown?.state, 'working')
  assert.equal(shown?.worktreeId, 'w1')
})

test('绑定已有 Orca 会话建单：不发送新消息、不打断执行且持续追踪对账', async () => {
  const calls: string[] = []
  let currentState: 'working' | 'done' = 'working'
  const entries: Entry[] = [user('原始提示'), agent('正在处理文档与截图'), shell]
  const chat: ChatApi = {
    start: async () => {
      calls.push('start')
      return { chat: 'unexpected' }
    },
    create: async () => {
      calls.push('create')
      return { chat: 'unexpected' }
    },
    read: async (id) => {
      calls.push(`read:${id}`)
      return entries
    },
    send: async () => {
      calls.push('send')
    },
    rename: async () => {
      calls.push('rename')
    },
    closeTerminal: async () => {
      calls.push('closeTerminal')
    },
    showAgent: async (id) => {
      if (id !== 'sess-existing') return null
      return {
        orcaSessionId: 'sess-existing',
        agent: 'antigravity',
        state: currentState,
        worktreeId: 'w1',
        paneKey: 'structured-agent-session-sess-existing:leaf'
      }
    }
  }
  const x = await setup({ chat })

  const { task } = await x.s.save(
    x.input({
      title: '插件样式更新同步更新html和README',
      agent: '',
      run: true,
      orcaSessionId: 'structured-agent-session-sess-existing:leaf'
    })
  )
  assert.equal(task.status, 'running')
  assert.equal(task.agent, 'antigravity')
  assert.equal(x.task(task.id).run?.chat, 'sess-existing')
  assert.equal(x.task(task.id).run?.marks, false)
  assert.equal(x.task(task.id).run?.seenWorking, true)
  assert.deepEqual(calls, ['read:sess-existing'], '绑定已有会话时不得触发 start/create/send/rename')

  // 重复绑定同一活跃会话应直接拒绝且不残留新任务
  await assert.rejects(
    () => x.s.save(x.input({ title: '重复绑定', orcaSessionId: 'sess-existing' })),
    /已关联到任务/
  )
  assert.equal(x.store.tasks.size, 1)

  // 宿主 agents.list 为空时，对账通过 showAgent 核实会话存活，不误标关闭
  await x.s.tick()
  await x.s.tick()
  assert.equal(x.task(task.id).status, 'running')

  // 原会话完成后自动进入待验收（不强求「任务已完成」标记）
  entries.push(agent('已同步更新 html 和 README。'))
  currentState = 'done'
  await x.s.tick()
  await x.s.tick()
  await wait(40)
  assert.equal(x.task(task.id).status, 'pending')
  assert.equal(x.task(task.id).reason, 'review')
  assert.equal(x.task(task.id).run?.ask, '已同步更新 html 和 README。')
})

test('本机绑定会话在 showAgent 返回空 places 时按只读会话内容保活与收口，不误报中断', async () => {
  const entries: Entry[] = [user('后台任务'), shell]
  const chat: ChatApi = {
    start: async () => ({ chat: 'unused' }),
    create: async () => ({ chat: 'unused' }),
    read: async () => entries,
    send: async () => {},
    rename: async () => {},
    closeTerminal: async () => {},
    showAgent: async () => null
  }
  const x = await setup({ chat })
  const { task } = await x.s.save(x.input({ title: '后台执行中会话', orcaSessionId: 'bg-sess' }))
  assert.equal(task.status, 'running')

  // showAgent 返回 null 且末尾仍在执行工具时，保持进行中而非误标已关闭
  await x.s.tick()
  await x.s.tick()
  assert.equal(x.task(task.id).status, 'running')

  // 末尾出现助手最终答复后，对账平滑进入待验收
  entries.push(agent('全部同步已完成。'))
  await x.s.tick()
  await x.s.tick()
  await wait(40)
  assert.equal(x.task(task.id).status, 'pending')
  assert.equal(x.task(task.id).reason, 'review')
  assert.equal(x.task(task.id).run?.ask, '全部同步已完成。')
})
