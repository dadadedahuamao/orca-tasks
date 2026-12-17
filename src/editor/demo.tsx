// 演示模式：使用原型的演示数据渲染插件界面，供逐屏比对和交互验证。不进入插件产物
import { render } from 'preact'
import type { FeedItem, Run, Task, TaskView } from '../shared/types.ts'
import { App, type Stage } from './app.tsx'
import { type Api, env } from './env.ts'

const D = (window as any).DEMO
const params = new URLSearchParams(location.search)
const scene = params.get('s') ?? ''
const opened = Date.now()
env.frozen = params.has('freeze')
env.now = () => (env.frozen ? D.now : D.now + Date.now() - opened)
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark')
if (env.frozen) document.documentElement.classList.add('freeze')

const minute = Math.floor(D.now / 6e4)
const tasks: Task[] = ['29', '31', '34'].includes(scene)
  ? []
  : D.tasks.map((t: any) => {
      const w = D.workspaces.find((x: any) => x.id === t.workspaceId)
      const { spark, ...run } = t.run ?? {}
      return {
        ...t,
        projectName: D.projects.find((p: any) => p.id === t.projectId).name,
        branch: w.branch,
        path: w.path,
        worktree: false,
        run: t.run && { chat: 'demo', calls: (spark as number[]).map((n, i) => [minute - 11 + i, n]), ...run }
      }
    })
const need = (id: string) => tasks.find((t) => t.id === id)!
const view = ({ run: r, ...t }: Task): TaskView => ({
  ...t,
  run: r && {
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    now: r.now,
    calls: r.calls,
    ask: r.ask,
    interactive: r.interactive,
    chat: !!r.chat,
    hasSession: !!r.chat,
    hasTerminal: !!r.terminalId,
    ...(r.chat ? { sessionKeys: [`chat:local:${r.chat}`] } : {})
  }
})
const feed = (t: Task, e: Omit<FeedItem, 'at'>) => t.run!.feed.unshift({ at: env.now(), ...e })
const handlers = new Map<string, (v: any) => void>()
const push = (t: Task) => {
  handlers.get('task')?.(view(t))
  return view(t)
}
const name = (t: Task) => D.agents.find((a: any) => a.id === t.agent).name
const begin = (t: Task) => {
  const run = { chat: 'demo', messages: [], startedAt: env.now(), now: '正在启动 ' + name(t), calls: [], feed: [], files: [], term: '' } as unknown as Run
  Object.assign(t, { status: 'running', reason: undefined, updatedAt: env.now(), run })
  feed(t, { kind: 'start', text: '启动 ' + name(t), detail: t.branch })
  return push(t)
}
const uploads: Record<string, string[]> = {}
const undos: Task[] = []
const undoable = (t: Task, p: Partial<Task>) => {
  undos.push(structuredClone(t))
  Object.assign(t, { updatedAt: env.now(), ...p })
  return { task: push(t), undo: String(undos.length - 1) }
}
let no = 35
const calls: Record<string, (v: any) => unknown> = {
  snapshot: () => {
    if (scene === '34') throw { code: 'unavailable' }
    const empty = scene === '31'
    return {
      tasks: tasks.map(view),
      projects: empty ? [] : D.projects.map((p: any) => ({ ...p, git: true, local: true })),
      workspaces: empty ? [] : D.workspaces.map((w: any) => ({ ...w, local: true })),
      agents: D.agents,
      settings: { archiveChatWithTask: true, ...D.settings },
      prefer: { workspaceId: 'w1', agent: 'codex' },
      ui: null
    }
  },
  detail: (v) => {
    const r = need(v.id).run
    return { id: v.id, feed: [...(r?.feed ?? [])], files: r?.files ?? [], term: '', messages: r?.messages, result: r?.result }
  },
  tail: (v) => need(v.id).run?.term ?? '',
  'task.save': ({ run, ...v }) => {
    const old = v.id && need(v.id)
    if (old) return { task: push(Object.assign(old, v, { updatedAt: env.now() })) }
    const w = D.workspaces.find((x: any) => x.id === v.workspaceId)
    const t = { ...v, id: 't' + no, no: no++, status: 'todo', branch: w.branch, path: w.path, projectName: '', createdAt: env.now(), updatedAt: env.now() } as Task
    tasks.push(t)
    return { task: run ? begin(t) : push(t) }
  },
  'task.patch': (v) => push(Object.assign(need(v.id), v)),
  'task.run': (v) => begin(need(v.id)),
  'task.stop': (v) => {
    const t = need(v.id)
    Object.assign(t, { status: 'pending', reason: 'stopped', updatedAt: env.now() })
    Object.assign(t.run!, { endedAt: env.now(), ask: '执行已中断。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。' })
    feed(t, { kind: 'stop', text: '你停止了执行' })
    return push(t)
  },
  'task.reply': (v) => {
    const t = need(v.id)
    const live = t.status === 'running'
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, updatedAt: env.now() })
    Object.assign(t.run!, { endedAt: undefined, now: live ? t.run!.now : '正在处理你的回复', messages: [...(t.run!.messages ?? []), { role: 'user', text: v.text }] })
    feed(t, { kind: 'reply', text: live ? '你补充了要求' : '你回复了 Agent', detail: v.text })
    return push(t)
  },
  'task.focus': () => null,
  'task.accept': (v) => undoable(need(v.id), { status: 'done', reason: undefined, doneAt: env.now() }),
  'task.reopen': (v) => undoable(need(v.id), { status: 'todo', reason: undefined, doneAt: undefined, run: undefined }),
  'task.archive': (v) => undoable(need(v.id), { archivedAt: env.now() }),
  'task.restore': (v) => ({ task: push(Object.assign(need(v.id), { archivedAt: undefined })) }),
  'task.delete': (v) => calls['task.deleteMany']!({ ids: [v.id] }),
  'task.deleteMany': (v: { ids: string[] }) => {
    const targets = v.ids.map((id) => tasks.find((o) => o.id === id)).filter((t): t is Task => !!t && t.status !== 'running')
    const delSet = new Set(targets.map((t) => t.id))
    const remainingChats = new Set(tasks.filter((t) => !delSet.has(t.id) && t.run?.chat).map((t) => t.run!.chat!))
    const exclusive = new Set<string>()
    const retained = new Set<string>()
    for (const t of targets) {
      if (!t.run?.chat) continue
      if (remainingChats.has(t.run.chat)) retained.add(t.run.chat)
      else exclusive.add(t.run.chat)
    }
    for (const t of targets) {
      const idx = tasks.indexOf(t)
      if (idx >= 0) tasks.splice(idx, 1)
    }
    return { deletedIds: targets.map((t) => t.id), skipped: [], deletedSessions: exclusive.size, retainedSessions: retained.size, sessionFailures: [] }
  },
  'task.undo': (v) => {
    const t = undos[v.token]!
    tasks[tasks.findIndex((o) => o.id === t.id)] = t
    return { task: push(t) }
  },
  'settings.save': (v) => Object.assign(D.settings, { archiveChatWithTask: true, ...D.settings, ...v }),
  'image.put': (v) => {
    const parts = (uploads[v.key] ??= [])
    parts.push(v.data)
    if (parts.length < v.n) return null
    D.images[v.key] = `data:${v.type};base64,${parts.join('').split('\n')[1]}`
    return v.key
  },
  'image.thumb': (v) => D.images[v.id],
  'image.read': (v) => {
    const [head, body] = D.images[v.id].split(/,(.*)/s)
    return { n: 1, type: head.slice(5).split(';')[0], data: head.endsWith(';base64') ? body : btoa(decodeURIComponent(body)) }
  },
  'ui.save': () => null,
  'update.status': () => ({ phase: 'idle', currentVersion: '1.1.0', available: false }),
  'update.check': () => ({ phase: 'latest', currentVersion: '1.1.0', available: false, lastCheckedAt: env.now() }),
  'update.install': () => ({ phase: 'done', currentVersion: '1.1.0', installedVersion: '1.1.0', available: false })
}
const api: Api = {
  request: async (key, v) => JSON.parse(JSON.stringify((await calls[key]!(v && JSON.parse(JSON.stringify(v)))) ?? null)),
  on: (event, fn) => {
    handlers.set(event, fn)
    return () => handlers.delete(event)
  }
}

/** 与原型 playScene 一一对应 */
function play(c: Stage) {
  const at = (q: string) => c.root.querySelector(q)!.getBoundingClientRect()
  const more = (id: string) => at(`[data-id="${id}"] .card-t .ib`)
  const draft = { title: '补充智能体日志导出功能', desc: '支持按时间范围和智能体筛选运行日志，并将筛选结果导出为 CSV 文件。', projectId: 'ops', workspaceId: 'w3' }
  const both = (id: 'archive' | null, modal: Parameters<Stage['setModal']>[0]) => {
    c.setDrawer(id)
    c.setModal(modal)
  }
  const mark = (id: string, p: Partial<Task>, r: Partial<Run>, e: FeedItem) => {
    const t = need(id)
    Object.assign(t, p)
    Object.assign(t.run!, r)
    t.run!.feed.unshift(e)
    push(t)
  }
  const go: Record<string, () => void> = {
    '01': () => c.setModal({ type: 'new', init: { ...draft, images: ['log-list.png', 'export-dialog.png'], accept: [{ text: '导出行数与筛选结果一致', done: false, images: ['csv-result.png'] }, { text: '中文内容无乱码', done: false }] } }),
    '02': () => c.setModal({ type: 'new' }),
    '03': () => c.setModal({ type: 'run', id: 't31' }),
    '04': () => {},
    '05': () => {},
    '06': () => {},
    '07': () => c.setDrawer('archive'),
    '36': () => c.setModal({ type: 'about' }),
    '37': () => choose(),
    '38': () => choose('星海'),
    '08': () => both('archive', { type: 'policy' }),
    '09': () => c.setPop({ type: 'project', anchor: at('[data-k=project]') }),
    '10': () => c.setPop({ type: 'agent', anchor: at('[data-k=agent]') }),
    '11': () => c.setF({ q: '日志' }),
    '12': () => {
      c.setF({ status: ['running', 'pending'] })
      setTimeout(() => c.setPop({ type: 'filter', anchor: at('[data-k=filter]') }), 60)
    },
    '13': () => c.setPop({ type: 'menu', id: 't28', anchor: more('t28') }),
    '14': () => c.setPop({ type: 'priority', id: 't28', anchor: more('t28') }),
    '15': () => c.setModal({ type: 'edit', id: 't31' }),
    '16': () => c.setView('list'),
    '17': () => c.setView('timeline'),
    '18': () => c.setModal({ type: 'edit', id: 't31' }),
    '19': () => c.setModal({ type: 'edit', id: 't28' }),
    '20': () => {},
    '21': () => c.setModal({ type: 'stop', id: 't28' }),
    '22': () => c.setModal({ type: 'reject', id: 't30', text: '请补充回滚方案，并标注影响范围。' }),
    '23': () => c.setModal({ type: 'move', id: 't27' }),
    '24': () => both('archive', { type: 'restore', id: 't23' }),
    '25': () => c.setModal({ type: 'delete', ids: ['t34'] }),
    '26': () => {},
    '27': () => c.setModal({ type: 'new', schedule: true, init: { ...draft, start: '2026-01-15', due: '2026-01-18' } }),
    '28': () =>
      mark(
        't33',
        { status: 'pending', reason: 'failed', updatedAt: D.now - 12e4 },
        {
          sessionId: 'demo',
          endedAt: D.now - 12e4,
          ask: '测试没有通过：缓存过期后仍返回旧值。会话仍然保留，可以继续处理。',
          messages: [
            { role: 'agent', text: '缓存读写已经合并到同一个入口，正在运行测试。' },
            { role: 'tool', kind: 'run', text: '运行 1 条命令' },
            { role: 'error', text: '8 项通过，1 项失败：过期后应返回空值，实际仍返回旧值。' }
          ]
        },
        { at: D.now - 12e4, kind: 'fail', text: '执行失败', detail: 'pnpm test cache' }
      ),
    '30': () =>
      mark(
        't29',
        { status: 'pending', reason: 'permission', updatedAt: D.now - 6e4 },
        { ask: 'Claude Code 在等你确认一项请求，请到会话里处理。' },
        { at: D.now - 6e4, kind: 'ask', text: '请求授权' }
      ),
    '32': () => {
      D.agents.find((a: any) => a.id === 'codex').installed = false
      handlers.get('meta')?.({ agents: D.agents })
      c.setModal({ type: 'run', id: 't31' })
    },
    '35': () => {},
    '33': () => c.x.accept(view(need('t30')))
  }
  const choose = (q?: string) => {
    c.setModal({ type: 'new', init: draft })
    setTimeout(() => c.root.querySelector<HTMLElement>('.modal [aria-label=项目]')!.click(), 60)
    if (q)
      setTimeout(() => {
        const el = c.root.querySelector<HTMLInputElement>('.psearch input')!
        el.value = q
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, 120)
  }
  go[scene]?.()
}
render(<App api={api} stage={play} />, document.getElementById('app')!)
