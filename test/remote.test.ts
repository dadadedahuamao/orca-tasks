import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findProjects } from '../src/shared/util.ts'
import { sameRemotePath } from '../src/worker/center.ts'
import { type ChatApi, chatApi, type Entry, NoChat, type RemoteAgentState } from '../src/worker/chat.ts'
import type { Cli } from '../src/worker/cli.ts'
import { RemoteDiscovery, remoteId, stripRef } from '../src/worker/remote.ts'
import { Service } from '../src/worker/service.ts'
import { Store } from '../src/worker/store.ts'
import { memory, wait } from './helpers.ts'

const user = (text: string): Entry => ({ kind: 'message', role: 'user', text })
const agent = (text: string): Entry => ({ kind: 'message', role: 'assistant', text })

test('RemoteDiscovery：离线节点快速退避且不阻塞在线节点，过滤隐藏/归档并剥离 refs/heads/', async () => {
  let now = 1_000_000
  const calls: string[][] = []
  const cli: Cli = async (args) => {
    calls.push(args)
    const cmd = args.slice(0, 2).join(' ')
    const envIdx = args.indexOf('--environment')
    const envId = envIdx >= 0 ? args[envIdx + 1] : undefined
    if (cmd === 'environment list') {
      return {
        environments: [
          { id: 'cc2', name: 'CC2 办公室' },
          { id: 'cc3', name: 'CC3 加州洛杉矶' }
        ]
      } as never
    }
    if (envId === 'cc2') throw new Error('the host did not answer')
    if (cmd === 'repo list') {
      return {
        repos: [
          { id: 'r1', displayName: '徐工前后端', path: '/srv/work/xcmg-mom', kind: 'git', hiddenAt: null },
          { id: 'r-hidden', displayName: '隐藏仓库', path: '/srv/work/secret', kind: 'git', hiddenAt: 12345 },
          { id: 'r-center', displayName: '任务中心', path: '/home/u/.orca/任务中心', kind: 'folder', hiddenAt: null }
        ]
      } as never
    }
    if (cmd === 'worktree list') {
      return {
        worktrees: [
          { id: 'r1::/srv/work/xcmg-mom', repoId: 'r1', hostId: 'local', path: '/srv/work/xcmg-mom', branch: 'refs/heads/xcmg_uat', displayName: 'xcmg_uat', isArchived: false },
          { id: 'r1::/srv/work/archived', repoId: 'r1', hostId: 'local', path: '/srv/work/archived', branch: 'refs/heads/old', isArchived: true },
          { id: 'r1::/srv/work/ssh', repoId: 'r1', hostId: 'ssh-other', path: '/srv/work/ssh', branch: 'refs/heads/main', isArchived: false },
          { id: 'r-hidden::/srv/work/secret', repoId: 'r-hidden', hostId: 'local', path: '/srv/work/secret', branch: 'refs/heads/main', isArchived: false }
        ]
      } as never
    }
    if (cmd === 'agent installed') {
      return { agents: [{ id: 'codex', name: 'Codex' }, { id: 'antigravity', name: 'Antigravity' }] } as never
    }
    if (cmd === 'agent models') {
      return { models: [{ id: 'gpt-5.4', label: 'GPT-5.4' }] } as never
    }
    throw new Error('unexpected ' + args.join(' '))
  }

  const discovery = new RemoteDiscovery(cli, { now: () => now })
  const snap = await discovery.refresh(true)

  // 离线节点标记 online=false，不暴露项目；在线节点正常隔离 ID 并剥离 refs/heads/
  assert.equal(snap.envs.length, 2)
  assert.deepEqual(snap.envs.map((e) => [e.id, e.online]), [['cc2', false], ['cc3', true]])
  assert.equal(snap.projects.length, 1)
  assert.equal(snap.projects[0]!.id, remoteId('cc3', 'r1'))
  assert.equal(snap.projects[0]!.rawId, 'r1')
  assert.equal(snap.projects[0]!.envId, 'cc3')
  assert.equal(snap.projects[0]!.envName, 'CC3 加州洛杉矶')
  assert.equal(snap.projects[0]!.dir, 'xcmg-mom')
  assert.equal(snap.workspaces.length, 1)
  assert.equal(snap.workspaces[0]!.branch, 'xcmg_uat')
  assert.equal(snap.workspaces[0]!.local, false)
  // 远程 Codex 不应读取本机 ~/.codex/config.toml 误报 badDefault
  const codex = snap.envs[1]!.agents.find((a) => a.id === 'codex')!
  assert.equal(codex.badDefault, undefined)
  assert.equal(codex.models?.[0]?.id, 'gpt-5.4')
  // 离线节点 cc2 只探活了 repo list，不会再发 worktree/agent 子进程
  assert.equal(calls.filter((c) => c.includes('cc2')).length, 1)

  // 35 秒后常规刷新：超过 30s TTL，但仍在 cc2 60s 冷却期内，不会重复探测 cc2
  now += 35_000
  calls.length = 0
  await discovery.refresh(false)
  assert.equal(calls.filter((c) => c.includes('cc2')).length, 0)
  assert.ok(calls.some((c) => c.includes('cc3')))

  // 强刷 force=true 时绕过冷却重新探测 cc2
  calls.length = 0
  await discovery.refresh(true)
  assert.equal(calls.filter((c) => c.includes('cc2')).length, 1)
})

test('chatApi 远程参数构造：附 --environment、id: 前缀且不传 --focus/--activate/cwd', async () => {
  const seen: { args: string[]; opt: unknown }[] = []
  const api = chatApi(async (args, opt) => {
    seen.push({ args, opt })
    if (args[0] === 'worktree') {
      return { worktree: { id: 'r1::/srv/wt/orc-001', path: '/srv/wt/orc-001' }, launch: { outcome: { kind: 'structured', sessionId: 'rc2' } } } as never
    }
    if (args[0] === 'agent' && args[1] === 'list') {
      return { agents: [{ orcaSessionId: 'rc1', state: 'working' }] } as never
    }
    return { outcome: { kind: 'structured', sessionId: 'rc1' }, entries: [] } as never
  })

  const s1 = await api.start({ agent: 'codex', model: 'gpt-5.4', prompt: 'hi', show: true, workspaceId: 'r1::/srv/work', envId: 'cc3' })
  assert.deepEqual(s1, { chat: 'rc1' })
  assert.deepEqual(seen[0]!.args, [
    'agent', 'launch', '--worktree', 'id:r1::/srv/work', '--agent', 'codex', '--surface', 'chat', '--model', 'gpt-5.4', '--prompt', 'hi', '--environment', 'cc3'
  ])

  const s2 = await api.create({ agent: 'claude', prompt: 'hi', show: true, repoId: 'r1', name: 'orc-001', base: 'dev', envId: 'cc3' })
  assert.deepEqual(s2, { chat: 'rc2', path: '/srv/wt/orc-001', workspaceId: 'r1::/srv/wt/orc-001' })
  assert.deepEqual(seen[1]!.args, [
    'worktree', 'create', '--repo', 'id:r1', '--name', 'orc-001', '--no-parent', '--base-branch', 'dev', '--agent', 'claude', '--surface', 'chat', '--prompt', 'hi', '--environment', 'cc3'
  ])
  assert.equal((seen[1]!.opt as { cwd?: string }).cwd, undefined)

  const list = await api.listAgents!('cc3')
  assert.deepEqual(list, [{ orcaSessionId: 'rc1', state: 'working' }])
  assert.deepEqual(seen[2]!.args, ['agent', 'list', '--environment', 'cc3'])
})

async function setupRemote() {
  let now = new Date(2026, 11, 16, 16, 0).getTime()
  const hostCalls: [string, unknown][] = []
  const chatCalls: unknown[][] = []
  const remoteEntries: Entry[] = [user('任务说明')]
  let remoteAgents: RemoteAgentState[] = []
  let listFail = false
  let showResult: RemoteAgentState | null = null
  let noChat = false
  const remoteWts = [
    { id: 'r1::/srv/work/xcmg', repoId: 'r1', hostId: 'local', path: '/srv/work/xcmg', branch: 'refs/heads/dev', displayName: 'dev', isArchived: false }
  ]

  const cli: Cli = async (args) => {
    const cmd = args.slice(0, 2).join(' ')
    if (cmd === 'environment list') return { environments: [{ id: 'cc3', name: 'CC3 加州洛杉矶' }] } as never
    if (cmd === 'repo list') return { repos: [{ id: 'r1', displayName: '徐工前后端', path: '/srv/work/xcmg', kind: 'git' }] } as never
    if (cmd === 'worktree list') return { worktrees: remoteWts } as never
    if (cmd === 'agent installed') return { agents: [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude Code' }] } as never
    if (cmd === 'agent models') return { models: [{ id: 'gpt-5.4', label: 'GPT-5.4' }] } as never
    return {} as never
  }

  const chat: ChatApi = {
    async start(o) {
      chatCalls.push(['start', o])
      if (noChat) throw new NoChat('surface unavailable')
      return { chat: 'rc-1' }
    },
    async create(o) {
      chatCalls.push(['create', o])
      if (noChat) throw new NoChat('surface unavailable')
      remoteWts.push({ id: 'r1::/srv/wt/orc-001', repoId: 'r1', hostId: 'local', path: '/srv/wt/orc-001', branch: 'refs/heads/orc-001', displayName: 'orc-001', isArchived: false })
      return { chat: 'rc-wt', path: '/srv/wt/orc-001', workspaceId: 'r1::/srv/wt/orc-001' }
    },
    async read(id, envId) {
      chatCalls.push(['read', id, envId])
      return remoteEntries
    },
    async send(id, text, immediate, envId) {
      chatCalls.push(['send', id, text, immediate, envId])
    },
    async rename(id, name, envId) {
      chatCalls.push(['rename', id, name, envId])
    },
    async closeTerminal(id, envId) {
      chatCalls.push(['closeTerminal', id, envId])
    },
    async listAgents(envId) {
      chatCalls.push(['listAgents', envId])
      if (listFail) throw new Error('network timeout')
      return remoteAgents
    },
    async showAgent(id, envId) {
      chatCalls.push(['showAgent', id, envId])
      return showResult
    }
  }

  const host = {
    async call(m: string, p: unknown) {
      hostCalls.push([m, p])
      if (m === 'project.list') return { projects: [{ id: 'p-local', name: '本机项目', kind: 'git', hostId: 'local', path: 'E:/local' }] }
      if (m === 'workspace.list') return { workspaces: [{ id: 'w-local', projectId: 'p-local', name: 'main', branch: 'main', path: 'E:/local', hostId: 'local' }] }
      return {}
    }
  }

  const store = new Store(memory())
  const remote = new RemoteDiscovery(cli, { now: () => now })
  const s = new Service({
    host,
    store,
    chat,
    remote,
    pace: 0.005,
    now: () => now,
    post: () => {},
    detect: async () => [{ id: 'claude', name: 'Claude Code', installed: true }]
  })
  await s.init()
  await s.refresh({ waitRemote: true, forceRemote: true })
  return {
    s,
    store,
    hostCalls,
    chatCalls,
    remoteEntries,
    setAgents: (a: RemoteAgentState[]) => (remoteAgents = a),
    setListFail: (v: boolean) => (listFail = v),
    setShow: (v: RemoteAgentState | null) => (showResult = v),
    setNoChat: (v: boolean) => (noChat = v),
    tickTime: (ms: number) => (now += ms)
  }
}

test('远程任务启动不回退本机 Host API；新建工作树按 remoteId 精确回填；focus 返回远程定位信息', async () => {
  const x = await setupRemote()
  const pid = remoteId('cc3', 'r1')
  const wid = remoteId('cc3', 'r1::/srv/work/xcmg')

  // NoChat 时直接报错，绝不调用本机 agent.launch / workspace.create
  x.setNoChat(true)
  const rFail = await x.s.save({
    title: '远程测试', desc: '', accept: [], projectId: pid, workspaceId: wid, agent: 'codex', priority: 'normal', worktree: false, run: true
  })
  assert.match(rFail.error ?? '', /远程环境「CC3 加州洛杉矶」暂不支持聊天会话/)
  assert.ok(!x.hostCalls.some(([m]) => m === 'agent.launch' || m === 'workspace.create'))

  // 正常以独立工作树启动
  x.setNoChat(false)
  const { task } = await x.s.save({
    title: '优化远程派单队列', desc: '详情', accept: [], projectId: pid, workspaceId: wid, agent: 'codex', model: 'gpt-5.4', priority: 'high', worktree: true, run: true
  })
  assert.equal(task.status, 'running')
  assert.equal(task.envId, 'cc3')
  assert.equal(task.envName, 'CC3 加州洛杉矶')
  const saved = x.store.tasks.get(task.id)!
  assert.equal(saved.run!.workspaceId, remoteId('cc3', 'r1::/srv/wt/orc-001'))
  assert.equal(saved.run!.branch, 'orc-001')
  assert.equal(saved.run!.envId, 'cc3')
  assert.ok(x.chatCalls.some((c) => c[0] === 'rename' && c[1] === 'rc-wt' && c[3] === 'cc3'))

  // focus() 返回远程定位摘要，不调用本机 workspace.open
  const loc = await x.s.focus(task.id)
  assert.deepEqual(loc, { remote: true, envName: 'CC3 加州洛杉矶', projectName: '徐工前后端', branch: 'orc-001', title: 'ORC-002 优化远程派单队列' })
  assert.ok(!x.hostCalls.some(([m]) => m === 'workspace.open'))
})

test('远程 5 秒轮询：<5s 快完成与快回复不死锁，且未落盘时不误读上一轮旧回复', async () => {
  const x = await setupRemote()
  const pid = remoteId('cc3', 'r1')
  const wid = remoteId('cc3', 'r1::/srv/work/xcmg')

  const { task } = await x.s.save({
    title: '极速完成测试', desc: '', accept: [], projectId: pid, workspaceId: wid, agent: 'codex', priority: 'normal', worktree: false, run: true
  })
  const t = x.store.tasks.get(task.id)!
  assert.equal(t.run!.seenWorking, false)

  // 场景 A：刚启动 2 秒就完成并回到 done，轮询从未见过 working
  x.remoteEntries.push(agent('已经改好了。\n\n任务已完成'))
  x.setAgents([{ orcaSessionId: 'rc-1', state: 'done' }])
  await x.s.tick()
  await wait(30)
  assert.equal(t.status, 'pending')
  assert.equal(t.reason, 'review')
  assert.equal(t.run!.ask, '已经改好了。')

  // 场景 B：追问回复后，远端还没落盘新的用户消息时，轮询读到 state=done 绝不能误读上一轮旧回复
  await x.s.reply(task.id, '再补个日志')
  assert.equal(t.status, 'running')
  assert.equal(t.run!.turnBase, 0)
  x.tickTime(10_000)
  // 此时 remoteEntries 里仍没有用户新消息
  await x.s.tick()
  await wait(30)
  assert.equal(t.status, 'running', '远端未落盘新轮次前不得误判完成')

  // 远端落盘新用户消息与快回复（未经过 working 状态直接 done）
  x.remoteEntries.push(user('再补个日志'), agent('日志已补齐。\n\n任务已完成'))
  await x.s.tick()
  await wait(30)
  assert.equal(t.status, 'pending')
  assert.equal(t.reason, 'review')
  assert.equal(t.run!.ask, '日志已补齐。')

  // 验收完成后，用户在远端继续对话变为 working，轮询自动拉回「进行中」
  await x.s.accept(task.id)
  assert.equal(t.status, 'done')
  x.setAgents([{ orcaSessionId: 'rc-1', state: 'working' }])
  await x.s.tick()
  assert.equal(t.status, 'running')
})

test('远程网络抖动不误标会话断开；会话消失时走 showAgent 核实且不触碰本机 terminal.list', async () => {
  const x = await setupRemote()
  const pid = remoteId('cc3', 'r1')
  const wid = remoteId('cc3', 'r1::/srv/work/xcmg')
  const { task } = await x.s.save({
    title: '抖动测试', desc: '', accept: [], projectId: pid, workspaceId: wid, agent: 'codex', priority: 'normal', worktree: false, run: true
  })
  const t = x.store.tasks.get(task.id)!
  x.setAgents([{ orcaSessionId: 'rc-1', state: 'working' }])
  await x.s.tick()
  assert.equal(t.run!.seenWorking, true)

  // 连续 3 次网络异常，保持 running 不误判
  x.setListFail(true)
  await x.s.tick()
  await x.s.tick()
  await x.s.tick()
  assert.equal(t.status, 'running')

  // listAgents 恢复但未返回该会话，二次核实 showAgent 仍在线
  x.setListFail(false)
  x.setAgents([])
  x.setShow({ orcaSessionId: 'rc-1', state: 'working' })
  await x.s.tick()
  await x.s.tick()
  assert.equal(t.status, 'running')
  assert.ok(!x.hostCalls.some(([m]) => m === 'terminal.list'))
})

test('工具函数：sameRemotePath 与 findProjects 支持远程环境名匹配', () => {
  assert.equal(sameRemotePath('/srv/work/a/', '/srv/work/a'), true)
  assert.equal(sameRemotePath('E:\\Project\\App\\', 'e:/project/app'), true)
  assert.equal(sameRemotePath('/Srv/Work', '/srv/work'), false)
  assert.equal(stripRef('refs/heads/feat/x'), 'feat/x')

  const hit = findProjects(
    [
      { name: '徐工前后端', dir: 'mom-backend', envName: undefined },
      { name: 'aps-agent', dir: 'aps-agent', envName: 'CC3 加州洛杉矶' },
      { name: 'edge-collector', dir: 'collector', envName: 'CC1 台湾' }
    ],
    'cc3'
  )
  assert.deepEqual(hit.map((x) => x.name), ['aps-agent'])
})

test('删除远程任务同步清理远程关联会话，失败时标明远程会话错误', async () => {
  const x = await setupRemote()
  const pid = remoteId('cc3', 'r1')
  const wid = remoteId('cc3', 'r1::/srv/work/xcmg')
  const { task } = await x.s.save({
    title: '远程删除测试', desc: '', accept: [], projectId: pid, workspaceId: wid, agent: 'codex', priority: 'normal', worktree: false, run: true
  })
  await x.s.stop(task.id)
  const res = await x.s.delete(task.id)
  assert.deepEqual(res.deletedIds, [task.id])
  assert.equal(res.sessionFailures.length, 1)
  assert.equal(res.sessionFailures[0]!.remote, true)
  assert.equal(res.sessionFailures[0]!.sessionId, 'rc-1')
})
