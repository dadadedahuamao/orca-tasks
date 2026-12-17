// 演示模式：使用原型的演示数据渲染插件界面，供逐屏比对和交互验证。不进入插件产物
declare const APP_VERSION: string
import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { FeedItem, Run, Task, TaskView } from '../shared/types.ts'
import { App, type Stage } from './app.tsx'
import { Icon } from './base.tsx'
import { type Api, env } from './env.ts'

const D = (window as unknown as { DEMO: any }).DEMO
const params = new URLSearchParams((window as unknown as { SCENE?: string }).SCENE ?? location.search)
const scene = params.get('s') ?? '00'
const dark = params.get('theme') === 'dark'
const bare = params.has('bare')
const opened = Date.now()
env.frozen = params.has('freeze')
env.now = () => (env.frozen ? D.now : D.now + Date.now() - opened)
if (dark) document.documentElement.classList.add('dark')
if (env.frozen) document.documentElement.classList.add('freeze')

const SCENES: [string, string][] = [
  ['00', '任务看板'], ['16', '列表'], ['17', '时间线'], ['01', '新建任务'], ['02', '快速新建'], ['37', '选择项目'], ['38', '搜索项目'],
  ['27', '设置排期'], ['15', '编辑任务'], ['03', '执行确认'], ['32', 'Agent 未安装'], ['21', '停止执行'], ['22', '退回修改'],
  ['30', '等你授权'], ['28', '执行失败'], ['33', '完成后可撤销'], ['23', '移入归档'], ['07', '归档与同步会话'], ['08', '归档设置'], ['24', '恢复任务'],
  ['09', '项目筛选'], ['10', 'Agent 筛选'], ['11', '搜索任务'], ['12', '更多筛选'], ['13', '任务菜单'], ['14', '修改优先级'], ['25', '删除任务'],
  ['29', '首次使用'], ['31', '还没有项目'], ['34', '后台未连接'], ['36', '关于与自动更新'], ['39', '问题与建议'], ['40', '远程环境'],
  ['41', '提示词建单'], ['42', '新建任务默认设置'], ['43', '批量选择任务'], ['44', '批量删除确认'], ['45', '检测到新版本']
]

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
    follow: r.chat ? (t.agent === 'codex' ? 'archive' : 'none') : r.terminalId ? 'close' : undefined,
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
    const remote = scene === '40'
    const baseProjects = empty ? [] : D.projects.map((p: any) => ({ ...p, git: true, local: true }))
    const baseWorkspaces = empty ? [] : D.workspaces.map((w: any) => ({ ...w, local: true }))
    const envs = remote ? [{ id: 'east', name: '云端开发机', online: true, agents: D.agents }] : []
    if (remote) {
      baseProjects.push({ id: 'east:cloud-api', rawId: 'cloud-api', envId: 'east', envName: '云端开发机', name: '云端接口网关', dir: 'cloud-api', git: true, local: false })
      baseWorkspaces.push({ id: 'east:w-cloud-api', rawId: 'w-cloud-api', envId: 'east', envName: '云端开发机', projectId: 'east:cloud-api', name: '主工作树', branch: 'main', path: '/srv/work/cloud-api', local: false })
    }
    return {
      tasks: tasks.map(view),
      projects: baseProjects,
      workspaces: baseWorkspaces,
      agents: D.agents,
      envs,
      settings: { archiveChatWithTask: true, ...D.settings },
      prefer: { workspaceId: 'w1', agent: 'codex' },
      ui: null
    }
  },
  refresh: () => ({ envs: scene === '40' ? [{ id: 'east', name: '云端开发机', online: true, agents: D.agents }] : [] }),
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
    const targets = v.ids.map((id) => tasks.find((o) => o.id === id)).filter((t): t is Task => !!t)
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
  /** 离线演示不连接 Orca，也不创建真实任务 */
  'prompt.start': () => { throw new Error('演示模式不会创建真实会话，请在 Orca 任务看板中执行') },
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
  'update.status': () =>
    scene === '45'
      ? {
          phase: 'available',
          currentVersion: APP_VERSION,
          available: true,
          lastCheckedAt: env.now(),
          latest: {
            version: '1.2.0',
            assetName: 'orca-tasks-v1.2.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases',
            sha256: 'demo',
            size: 310000,
            releaseUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases',
            notes: '示例更新：支持卡片前置操作、批量删除、提示词建单与自动更新。'
          }
        }
      : { phase: 'idle', currentVersion: APP_VERSION, available: false },
  'update.check': () =>
    scene === '45'
      ? {
          phase: 'available',
          currentVersion: APP_VERSION,
          available: true,
          lastCheckedAt: env.now(),
          latest: {
            version: '1.2.0',
            assetName: 'orca-tasks-v1.2.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases',
            sha256: 'demo',
            size: 310000,
            releaseUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases',
            notes: '示例更新：支持卡片前置操作、批量删除、提示词建单与自动更新。'
          }
        }
      : { phase: 'latest', currentVersion: APP_VERSION, available: false, lastCheckedAt: env.now() },
  'update.install': () => ({ phase: 'done', currentVersion: APP_VERSION, installedVersion: APP_VERSION, available: false }),
  'update.dismiss': (v: { version?: string } | null) => ({
    phase: scene === '45' ? 'available' : 'idle',
    currentVersion: APP_VERSION,
    available: scene === '45',
    dismissedVersion: v?.version || '1.2.0',
    ...(scene === '45'
      ? {
          latest: {
            version: '1.2.0',
            assetName: 'orca-tasks-v1.2.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases',
            sha256: 'demo',
            size: 310000,
            releaseUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases',
            notes: '示例更新：支持卡片前置操作、批量删除、提示词建单与自动更新。'
          }
        }
      : {})
  })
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
    '33': () => c.x.accept(view(need('t30'))),
    '39': () => c.setModal({ type: 'feedback' }),
    '40': () => {
      c.setModal({ type: 'new', init: draft })
      setTimeout(() => c.root.querySelector<HTMLElement>('.modal [aria-label=项目]')?.click(), 80)
    },
    '41': () => c.setModal({ type: 'prompt' }),
    '42': () => c.setModal({ type: 'defaults' }),
    '43': () => {
      c.root.querySelector<HTMLElement>('[data-k=batch]')?.click()
      setTimeout(() => {
        c.root.querySelector<HTMLElement>('[data-id="t31"] .ck')?.click()
        c.root.querySelector<HTMLElement>('[data-id="t34"] .ck')?.click()
      }, 80)
    },
    '44': () => c.setModal({ type: 'delete', ids: ['t31', 't34'] }),
    '45': () => c.setModal({ type: 'about' })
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

/** 顶部原型场景切换条 */
function ProtoBar() {
  const go = (p: Record<string, string | null>) => {
    const q = new URLSearchParams(location.search)
    for (const [k, v] of Object.entries(p)) v ? q.set(k, v) : q.delete(k)
    location.search = q.toString()
  }
  const idx = Math.max(0, SCENES.findIndex(([id]) => id === scene))
  const step = (n: number) => go({ s: SCENES[(idx + SCENES.length + n) % SCENES.length]![0] })
  return (
    <div class="pt-bar">
      <b>任务看板 for Orca</b>
      <span>v{APP_VERSION} 交互原型，界面操作均可直接体验</span>
      <i />
      <button aria-label="上一个场景" onClick={() => step(-1)}>
        <Icon n="chevron-left" />
      </button>
      <select aria-label="场景" value={SCENES[idx]![0]} onChange={(e) => go({ s: e.currentTarget.value })}>
        {SCENES.map(([id, label]) => (
          <option value={id}>{`${id} ${label}`}</option>
        ))}
      </select>
      <button aria-label="下一个场景" onClick={() => step(1)}>
        <Icon n="chevron-right" />
      </button>
      <button onClick={() => go({ theme: dark ? null : 'dark' })}>{dark ? '浅色' : '深色'}</button>
    </div>
  )
}

/** 模拟 Orca 桌面端窗口外壳与状态栏 */
function OrcaPrototype() {
  const [spin, setSpin] = useState(0)
  const runningCount = tasks.filter((t) => !t.archivedAt && t.status === 'running').length
  const pendingCount = tasks.filter((t) => !t.archivedAt && t.status === 'pending').length
  useEffect(() => {
    if (env.frozen) return
    const timer = setInterval(() => setSpin((s) => (s + 1) % 8), 160)
    return () => clearInterval(timer)
  }, [])
  if (bare) return <App api={api} stage={play} />
  const wsList: [string, string, string, string, [string, string][]][] = [
    ['XH', '星海商城', '#e5ddf6', '#5b3ba8', [['main', '现在'], ['refactor/cache', '2 小时']]],
    ['DD', '订单服务', '#fbe2d0', '#9a4a12', [['main', '昨天'], ['fix/order-page', '3 小时']]],
    ['YY', '运营中心', '#d5ecdf', '#1d6b46', [['feat/agent-log', '12 分钟'], ['main', '昨天']]],
    ['BZ', '帮助中心', '#d8e6fa', '#244f9c', [['main', '5 分钟']]]
  ]
  return (
    <div class="pt">
      <ProtoBar />
      <div class="pt-win">
        <div class="orca">
          <nav class="rail" aria-hidden="true">
            {['menu', 'layers', 'bell', 'list', 'calendar-clock', 'ellipsis'].map((n) => (
              <span class={n === 'layers' ? 'on' : ''}>
                <Icon n={n} />
              </span>
            ))}
            <i style="flex:1" />
            <Icon n="crosshair" />
            <Icon n="settings" />
          </nav>
          <aside class="side" aria-hidden="true">
            <div class="w">
              <Icon n="panel-left" />
              <i style="flex:1" />
              <Icon n="arrow-left" />
              <Icon n="arrow-right" />
            </div>
            <div class="find">
              <Icon n="search" />
              搜索
            </div>
            <div class="sh">
              项目
              <Icon n="plus" />
            </div>
            {wsList.map(([k, label, bg, fg, branches]) => (
              <>
                <div class="pj">
                  <i style={`background:${bg};color:${fg}`}>{k}</i>
                  <span class="trunc">{label}</span>
                </div>
                {branches.map(([b, t]) => (
                  <div class="ws">
                    <Icon n="git-branch" />
                    <span class="trunc">{b}</span>
                    <small>{t}</small>
                  </div>
                ))}
              </>
            ))}
            <div class="hid">
              已隐藏的项目（1）
              <Icon n="chevron-right" />
            </div>
          </aside>
          <main class="center">
            <div class="tabsx" aria-hidden="true">
              <span class="on">
                <Icon n="columns-3" />
                任务看板
                <Icon n="x" />
              </span>
              <span>
                <Icon n="plus" />
              </span>
            </div>
            <div class="path" aria-hidden="true">
              <b>C:/Users/me/.orca/任务中心/任务看板</b>
              <Icon n="refresh-cw" />
              <Icon n="pen-tool" />
              <Icon n="code" />
              <Icon n="ellipsis" />
            </div>
            <div class="orca-app">
              <App api={api} stage={play} />
            </div>
          </main>
          <footer class="foot">
            <button type="button">
              <Icon n="chart-column" />
              任务中心
            </button>
            {runningCount > 0 && (
              <button type="button" class="r">
                <b>{'⣾⣽⣻⢿⡿⣟⣯⣷'[spin]}</b>
                <span>{runningCount} 进行中</span>
              </button>
            )}
            {pendingCount > 0 && (
              <button type="button" class="w">
                <Icon n="bell" />
                <span>{pendingCount} 待处理</span>
              </button>
            )}
            <i style="flex:1" />
            <button type="button" title="切换浅色与深色" onClick={() => document.documentElement.classList.toggle('dark')}>
              <Icon n="moon" />
              切换主题
            </button>
            <Icon n="coffee" />
            <Icon n="keyboard" />
          </footer>
        </div>
      </div>
    </div>
  )
}

render(<OrcaPrototype />, document.getElementById('app')!)
