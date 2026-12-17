import os from 'node:os'
import path from 'node:path'
import type { ChatApi } from '../src/worker/chat.ts'
import type { CodexApi } from '../src/worker/codex.ts'
import { Service, type StatusEvent, type ToolEvent } from '../src/worker/service.ts'
import { Store, type KV } from '../src/worker/store.ts'
import type { TaskInput } from '../src/shared/types.ts'

export function memory(data = new Map<string, unknown>()): KV & { data: Map<string, unknown>; fail: boolean } {
  return {
    data,
    fail: false,
    async get(k) {
      return structuredClone(data.get(k) ?? null)
    },
    async set(k, v) {
      if (this.fail) throw new Error('disk full')
      data.set(k, JSON.parse(JSON.stringify(v)))
    },
    async delete(k) {
      data.delete(k)
    },
    async keys() {
      return [...data.keys()]
    }
  }
}
export const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms))

export async function setup(opt: { kv?: ReturnType<typeof memory>; now?: number; chat?: ChatApi; codex?: CodexApi; imageRoot?: string } = {}) {
  const kv = opt.kv ?? memory()
  const clock = { t: opt.now ?? new Date(2026, 0, 14, 10).getTime() }
  const calls: [string, any][] = []
  const posts: [string, any][] = []
  let n = 0
  const world = {
    projects: [
      { id: 'p1', name: '平台', kind: 'git', hostId: 'local', path: 'D:\\work\\app', hidden: false },
      { id: 'p2', name: '文档', kind: 'folder', hostId: 'local', path: 'D:/work/docs/', hidden: false }
    ],
    workspaces: [
      { id: 'w1', projectId: 'p1', name: 'main', branch: 'main', path: 'D:/work/app', hostId: 'local' },
      { id: 'w2', projectId: 'p2', name: 'docs', branch: null, path: 'D:/work/docs', hostId: 'local' }
    ] as any[],
    agents: [] as any[],
    terminals: [] as string[],
    screen: ['● 已完成：改好了。', '  任务已完成'],
    fail: {} as Record<string, string>,
    /** workspace.create 是否立即给出终端 */
    instant: true,
    onLaunch: (_id: string) => {}
  }
  const host = {
    async call(m: string, p: any) {
      calls.push([m, p])
      if (world.fail[m]) throw new Error(world.fail[m])
      const launch = () => {
        const id = 'term' + ++n
        world.terminals.push(id)
        world.onLaunch(id)
        return id
      }
      switch (m) {
        case 'project.list':
          return { projects: world.projects }
        case 'workspace.list':
          return { workspaces: world.workspaces }
        case 'agent.launch':
          return { terminalId: launch() }
        case 'agent.resume': {
          const id = launch()
          world.agents.push({ terminalId: id, sessionId: p.sessionId, state: 'done' })
          setTimeout(() => s.onStatus({ terminalId: id, sessionId: p.sessionId, state: 'done' }), 3)
          return { terminalId: id, started: true }
        }
        case 'workspace.create':
          world.workspaces.push({ id: 'wn', projectId: p.projectId, name: p.name, branch: p.name, path: 'D:/wt/' + p.name, hostId: 'local' })
          return { workspaceId: 'wn', ...(world.instant ? { terminalId: launch() } : {}) }
        case 'agents.list':
          return { agents: world.agents }
        case 'terminal.list':
          return { terminals: world.terminals.map((id) => ({ id })) }
        case 'terminal.read':
          if (!world.terminals.includes(p.terminalId)) throw new Error('no live terminal')
          return { lines: world.screen }
        case 'terminal.close':
        case 'terminal.focus':
          if (!world.terminals.includes(p.terminalId)) throw new Error('no live terminal')
          if (m === 'terminal.close') world.terminals = world.terminals.filter((x) => x !== p.terminalId)
          return {}
        default:
          return {}
      }
    }
  }
  const git = {
    head: async () => 'base',
    changes: async () => [{ path: 'src/a.ts', add: 3, del: 1 }],
    baselineOf: () => ({}),
    sinceBaseline: (l: any) => l
  } as any
  const store = new Store(kv)
  const s = new Service({
    host, store, git, pace: 0.005, now: () => clock.t,
    chat: opt.chat,
    codex: opt.codex,
    post: (e, p) => posts.push([e, p]),
    imageRoot: opt.imageRoot ?? path.join(os.tmpdir(), 'task-images-none'),
    detect: async () => [{ id: 'claude', name: 'Claude Code', installed: true }]
  })
  await s.init()
  const input = (v: Partial<TaskInput> = {}): TaskInput => ({
    title: '修复分页', desc: '第二页重复', accept: [{ text: '翻页不重复', done: false }], projectId: 'p1', workspaceId: 'w1', agent: 'claude', priority: 'normal', worktree: false, ...v
  })
  const task = (id: string) => store.tasks.get(id)!
  const status = (terminalId: string, state: StatusEvent['state'], sessionId = 'sess', outcome?: string) =>
    s.onStatus({ terminalId, sessionId, workspaceListId: 'w1', state, mainAgent: { outcome } })
  const tool = (terminalId: string, name: string, inp: unknown, phase: 'before' | 'after' = 'before') =>
    s.onTool(phase, { terminalId, tool: name, input: inp, callId: name } as ToolEvent)
  /** 创建并执行到工作中 */
  const working = async (v: Partial<TaskInput> = {}) => {
    const { task: t } = await s.save(input({ ...v, run: true }))
    const term = task(t.id).run!.terminalId!
    world.agents.push({ terminalId: term, sessionId: 'sess', state: 'working' })
    status(term, 'done')
    status(term, 'working')
    return { id: t.id, term }
  }
  return { s, store, kv, clock, calls, posts, world, input, task, status, tool, working }
}
