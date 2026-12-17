// 应用根组件：载入数据、接收推送、执行操作、保存界面状态
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Meta, Settings, Snapshot, Status, Task, TaskInput, TaskView } from '../shared/types.ts'
import { addDays, code, dayKey, monday, range, recentProjects } from '../shared/util.ts'
import { type Anchor, Icon, rectOf, surfaceOpen } from './base.tsx'
import { Archive, Drawer, type Tab, useDetail } from './drawer.tsx'
import { agentOf, type Api, db, env, hasRemoteEnvs, onlineEnvs } from './env.ts'
import { bindImages } from './images.tsx'
import { Help } from './help.tsx'
import { Confirm, CONFIRM, type ConfirmType, type Draft, Policy, Reject, RunModal, TaskForm, TermModal } from './forms.tsx'
import { AgentPop, FilterPop, PrioPop, ProjectPop, TaskMenu } from './menus.tsx'
import { Board, EMPTY, type Filter, List, matches, Timeline } from './views.tsx'

export type ModalState =
  | { type: 'new'; init?: Partial<Draft>; schedule?: boolean }
  | { type: 'edit'; id: string; init?: Partial<Draft> }
  | { type: 'reject'; id: string; text?: string }
  | { type: 'run' | 'terminal' | ConfirmType; id: string }
  | { type: 'policy' | 'about' | 'feedback' }
export interface PopState {
  type: 'project' | 'agent' | 'filter' | 'menu' | 'priority' | 'help'
  anchor: Anchor
  id?: string
  inDrawer?: boolean
}
interface Toast {
  text: string
  undo?: string
  bad?: boolean
  k: number
}
export interface Actions {
  busy: boolean
  filtered: boolean
  open(id: string): void
  close(): void
  modal(m: ModalState): void
  closeModal(): void
  pop(p: PopState): void
  closePop(): void
  menu(id: string, anchor: Anchor, inDrawer?: boolean): void
  drag(t: TaskView | null): void
  canDrop(t: TaskView, s: Status): boolean
  drop(t: TaskView, s: Status): void
  draft(v: unknown): void
  /** 提示一条问题，不影响当前操作 */
  warn(text: string): void
  /** 弹出轻提示 */
  say(text: string): void
  patch(t: TaskView, p: Partial<Pick<Task, 'priority' | 'accept'>>): void
  save(v: TaskInput): void
  run(t: TaskView, mode: 'here' | 'new', focus: boolean): void
  accept(t: TaskView): void
  reopen(t: TaskView): void
  confirm(t: TaskView): void
  resume(t: TaskView): void
  reply(t: TaskView, text: string, msg?: string): void
  /** 在独立新窗口打开会话或切换到终端 */
  terminal(t: TaskView): void
  sure(type: ConfirmType, t: TaskView): void
  /** 保存归档设置，支持部分字段增量更新 */
  policy(settings: Partial<Settings>, opts?: { close?: boolean; toast?: string }): void
  /** 刷新 Agent 与模型元数据 */
  refreshModels(): Promise<void>
}
type View = 'board' | 'list' | 'timeline'
/** 交给后台暂存的界面状态，重新打开标签页时还原 */
interface UiState {
  view: View
  f: Filter
  drawer: string | null
  tab: Tab
  modal: ModalState | null
}
/** 演示模式用来直接定位到某个界面 */
export interface Stage {
  x: Actions
  root: HTMLElement
  setView(v: View): void
  setF(p: Partial<Filter>): void
  setTab(t: Tab): void
  setDrawer(id: string | null): void
  setModal(m: ModalState | null): void
  setPop(p: PopState | null): void
}
const SLOW = 120e3
const VIEWS: [View, string, string][] = [['board', 'columns-3', '看板'], ['list', 'list', '列表'], ['timeline', 'gantt-chart', '时间线']]

const Illustration = () => (
  <svg width="176" height="108" viewBox="0 0 176 108" fill="none" aria-hidden="true">
    <rect x="10" y="22" width="60" height="72" rx="11" fill="var(--idle-soft)" />
    <rect x="106" y="22" width="60" height="72" rx="11" fill="var(--idle-soft)" />
    <rect x="18" y="32" width="44" height="22" rx="6" fill="var(--surface)" stroke="var(--line-2)" />
    <rect x="25" y="40" width="24" height="5" rx="2.5" fill="var(--ink-4)" />
    <rect x="114" y="32" width="44" height="22" rx="6" fill="var(--surface)" stroke="var(--line-2)" />
    <circle cx="123" cy="43" r="4" fill="var(--done-dot)" />
    <rect x="131" y="40.5" width="20" height="5" rx="2.5" fill="var(--ink-4)" />
    <g transform="rotate(-5 88 46)">
      <rect x="56" y="30" width="64" height="34" rx="9" fill="var(--raised)" stroke="var(--line-2)" />
      <rect x="66" y="39" width="34" height="5.5" rx="2.75" fill="var(--ink)" />
      <circle cx="69" cy="53" r="3" fill="var(--run)" />
      <rect x="76" y="50.5" width="26" height="5" rx="2.5" fill="var(--run-line)" />
    </g>
  </svg>
)
const messageOf = (e: unknown) => {
  const { code: c, message } = (e ?? {}) as { code?: string; message?: string }
  if (c === 'timeout') return '操作超时，请稍后查看任务状态'
  if (c === 'unavailable') return '任务看板的后台没有响应'
  return message || '操作没有成功'
}

export function App({ api, stage }: { api: Api; stage?: (s: Stage) => void }) {
  bindImages(api)
  const [phase, setPhase] = useState<'loading' | 'slow' | 'ready' | 'broken'>('loading')
  const [tasks, setTasks] = useState<TaskView[]>([])
  const [, repaint] = useState(0)
  const [readOnly, setReadOnly] = useState(false)
  const [view, setView] = useState<View>('board')
  const [f, setF0] = useState<Filter>(EMPTY)
  const [week, setWeek] = useState(() => monday(dayKey(env.now())))
  const [drawer, setDrawer] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('activity')
  const [modal, setModal] = useState<ModalState | null>(null)
  const [pop, setPop] = useState<PopState | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [dragging, setDrag] = useState<TaskView | null>(null)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const draft = useRef<unknown>(null)
  const working = useRef(false)

  const setF = (p: Partial<Filter>) => setF0((o) => ({ ...o, ...p }))
  const say = (text: string, undo?: string) => setToast({ text, undo, k: Math.random() })
  const fail = (e: unknown) => setToast({ text: messageOf(e), bad: true, k: Math.random() })
  const put = (t: TaskView) => setTasks((l) => (l.some((o) => o.id === t.id) ? l.map((o) => (o.id === t.id ? t : o)) : [...l, t]))
  /** 合并并刷新后台元数据，兼容旧版本缺失 archiveChatWithTask 字段 */
  const applyMeta = (m: Partial<Meta>) => {
    const nextSettings: Settings = m.settings
      ? {
          autoArchiveDays: typeof m.settings.autoArchiveDays === 'number' ? m.settings.autoArchiveDays : db.settings.autoArchiveDays,
          archiveChatWithTask: typeof m.settings.archiveChatWithTask === 'boolean' ? m.settings.archiveChatWithTask : true
        }
      : db.settings
    Object.assign(db, m, { settings: nextSettings })
    repaint((n) => n + 1)
  }

  /* ---------- 载入与推送 ---------- */
  const restored = useRef(false)
  const load = async (quiet = false) => {
    if (!quiet) setPhase('loading')
    const slow = quiet ? 0 : window.setTimeout(() => setPhase((p) => (p === 'loading' ? 'slow' : p)), 300)
    // 后台可能还在启动，先重试几次再报错
    for (let i = 0; ; i++) {
      try {
        const s: Snapshot = await api.request('snapshot')
        const { tasks: list, ui, readOnly: ro, ...meta } = s
        applyMeta(meta)
        setTasks(list)
        setReadOnly(!!ro)
        if (!restored.current && ui) restoreUi(ui as UiState, list)
        restored.current = true
        setPhase('ready')
        break
      } catch {
        if (quiet) break
        if (i >= 3) {
          setPhase('broken')
          break
        }
        await new Promise((r) => setTimeout(r, 700))
      }
    }
    clearTimeout(slow)
  }
  const restoreUi = (u: UiState, list: TaskView[]) => {
    const exists = (id: string) => list.some((t) => t.id === id)
    setView(u.view)
    setF0({ ...EMPTY, ...u.f })
    setTab(u.tab)
    if (u.drawer === 'archive' || (u.drawer && exists(u.drawer))) setDrawer(u.drawer)
    if (u.modal && (!('id' in u.modal) || exists(u.modal.id))) setModal(u.modal)
  }
  useEffect(() => {
    const off = [
      api.on('task', put),
      api.on('removed', ({ id }: { id: string }) => setTasks((l) => l.filter((t) => t.id !== id))),
      api.on('meta', applyMeta),
      api.on('notice', (text: string) => fail({ message: text }))
    ]
    void load()
    return () => off.forEach((fn) => fn())
  }, [])

  // 看板打开期间可能在 Orca 里添加了项目，新建时重新读取
  const creating = modal?.type === 'new'
  useEffect(() => {
    if (creating && restored.current) void load(true)
  }, [creating])
  // 时间文案每 30 秒刷新一次；标签页重新可见时补齐期间的变化
  useEffect(() => {
    if (env.frozen) return
    const i = setInterval(() => repaint((n) => n + 1), 3e4)
    const back = () => document.visibilityState === 'visible' && restored.current && void load(true)
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(i)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  const noProject = phase === 'ready' && !db.projects.length && !tasks.length
  useEffect(() => {
    if (!noProject || env.frozen) return
    const i = setInterval(() => void load(true), 4000)
    return () => clearInterval(i)
  }, [noProject])

  /* ---------- 界面状态暂存 ---------- */
  const ui = useRef<UiState | null>(null)
  const saving = useRef(0)
  const saveUi = () => {
    if (!restored.current || env.frozen) return
    clearTimeout(saving.current)
    saving.current = window.setTimeout(() => {
      const u = ui.current!
      let m = u.modal
      // 只还原含有输入内容的弹窗
      if (m?.type === 'new' || m?.type === 'edit') m = { ...m, init: (draft.current as Draft) ?? m.init }
      else if (m?.type === 'reject') m = { ...m, text: (draft.current as string) ?? m.text }
      else m = null
      void api.request('ui.save', { ...u, modal: m }).catch(() => {})
    }, 300)
  }
  ui.current = { view, f, drawer, tab, modal }
  useEffect(saveUi, [view, f, drawer, tab, modal, phase])

  useEffect(() => {
    if (!toast || env.frozen) return
    const i = setTimeout(() => setToast(null), toast.bad ? 8000 : toast.undo ? 6000 : 4200)
    return () => clearTimeout(i)
  }, [toast])

  /* ---------- 操作 ---------- */
  /** 同一时间只执行一个操作，避免重复提交。失败时界面保持原样并说明原因 */
  const act = async (fn: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  const openModal = (m: ModalState | null) => {
    draft.current = null
    setModal(m)
  }
  const change = (name: string, t: TaskView, text: string) =>
    act(async () => {
      const r: { task: TaskView; undo?: string } = await api.request(name, { id: t.id })
      put(r.task)
      setPop(null)
      openModal(null)
      say(text, r.undo)
    })
  const x: Actions = {
    busy,
    filtered: JSON.stringify(f) !== JSON.stringify(EMPTY),
    open: (id) => {
      setPop(null)
      openModal(null)
      setTab('activity')
      setDrawer(id)
    },
    close: () => setDrawer(null),
    modal: (m) => {
      setPop(null)
      openModal(m)
    },
    closeModal: () => openModal(null),
    pop: setPop,
    closePop: () => setPop(null),
    menu: (id, anchor, inDrawer) => setPop({ type: 'menu', id, anchor, inDrawer }),
    drag: setDrag,
    canDrop: (t, s) => s !== t.status && ((s === 'running' && t.status !== 'done') || (s === 'done' && t.status !== 'running') || (s === 'todo' && t.status !== 'running')),
    drop: (t, s) => {
      setDrag(null)
      if (s === 'running') openModal({ type: 'run', id: t.id })
      else if (s === 'done') x.accept(t)
      else x.reopen(t)
    },
    draft: (v) => {
      draft.current = v
      saveUi()
    },
    warn: (text) => fail({ message: text }),
    say: (text) => say(text),
    patch: (t, p) => {
      put({ ...t, ...p })
      api.request('task.patch', { id: t.id, ...p }).then(put, (e) => {
        put(t)
        fail(e)
      })
    },
    save: (v) =>
      void act(async () => {
        const r: { task: TaskView; error?: string } = await api.request('task.save', v, SLOW)
        put(r.task)
        db.prefer.workspaceId = v.workspaceId
        db.prefer.agent = v.agent
        db.prefer.model = v.model
        setPop(null)
        openModal(null)
        if (r.error) return fail({ message: `${code(r.task)} 已创建，但没有启动：${r.error}` })
        say(v.id ? '修改已保存' : v.run ? `${code(r.task)} 已开始执行` : `已创建 ${code(r.task)}`)
      }),
    run: (t, mode, focus) =>
      void act(async () => {
        put(await api.request('task.run', { id: t.id, mode, focus }, SLOW))
        openModal(null)
        say(`${agentOf(t.agent, t.envId).name} 已开始执行`)
      }),
    accept: (t) => void change('task.accept', t, '任务已完成'),
    reopen: (t) => void change('task.reopen', t, '已移回「未开始」'),
    confirm: (t) => x.reply(t, '确认，按当前方案继续。', '已确认，Agent 继续执行'),
    resume: (t) => x.reply(t, '继续完成上面的任务。', '会话已恢复，Agent 继续执行'),
    reply: (t, text, msg = '意见已发送，Agent 继续处理') =>
      void act(async () => {
        put(await api.request('task.reply', { id: t.id, text }, SLOW))
        openModal(null)
        say(msg)
      }),
    terminal: (t) =>
      void act(async () => {
        const res = await api.request('task.focus', { id: t.id }, SLOW)
        if (res?.remote) {
          void navigator.clipboard?.writeText(res.title).catch(() => {})
          say(`请在左侧栏「${res.envName} › ${res.projectName}」查看会话「${res.title}」（已复制会话名）`)
        } else if (res?.fallback) {
          say(`请在左侧栏「${res.projectName}${res.branch ? ` › ${res.branch}` : ''}」查看会话「${res.title}」`)
        }
      }),
    sure: (type, t) => {
      if (type === 'move')
        return void change('task.archive', t, '已移入归档').then(() => setDrawer((d) => (d === t.id ? null : d)))
      if (type === 'restore') return void change('task.restore', t, '已恢复到看板')
      void act(async () => {
        if (type === 'stop') put(await api.request('task.stop', { id: t.id }))
        else {
          await api.request('task.delete', { id: t.id })
          setDrawer((d) => (d === t.id ? null : d))
          setTasks((l) => l.filter((o) => o.id !== t.id))
        }
        openModal(null)
        say(type === 'stop' ? '任务已停止' : '任务已删除')
      })
    },
    policy: (settings, opts) =>
      void act(async () => {
        applyMeta({ settings: await api.request('settings.save', settings) })
        if (opts?.close !== false) openModal(null)
        say(opts?.toast ?? '归档设置已保存')
      }),
    refreshModels: async () => {
      const m: Meta = await api.request('meta.refresh', {}, SLOW)
      applyMeta(m)
    }
  }
  const undo = (token: string) => {
    setToast(null)
    void act(async () => put((await api.request('task.undo', { token })).task))
  }

  /* ---------- 布局与快捷键 ---------- */
  useLayoutEffect(() => {
    const el = root.current!
    const fit = () => {
      el.classList.toggle('w-m', el.clientWidth < 1000)
      el.classList.toggle('w-s', el.clientWidth < 780)
      el.classList.toggle('w-xs', el.clientWidth < 540)
    }
    fit()
    const o = new ResizeObserver(fit)
    o.observe(el)
    return () => o.disconnect()
  }, [])
  const broken = phase === 'broken'
  const locked = noProject || phase !== 'ready' || readOnly || !db.projects.length
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (surfaceOpen() || /INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? '') || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      if (e.key === '/' && search.current) {
        e.preventDefault()
        search.current.focus()
      }
      if (e.key.toLowerCase() === 'n' && !locked) {
        e.preventDefault()
        openModal({ type: 'new' })
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [locked])
  useEffect(() => {
    if (phase === 'ready' && stage) stage({ x, root: root.current!, setView, setF, setTab, setDrawer, setModal, setPop })
  }, [phase])

  /* ---------- 渲染 ---------- */
  const byId = (id?: string | null) => (id ? tasks.find((t) => t.id === id) : undefined)
  db.recent = useMemo(() => recentProjects(tasks), [tasks])
  const live = useMemo(() => tasks.filter((t) => !t.archivedAt), [tasks])
  const list = live.filter((t) => matches(t, f))
  const nRun = live.filter((t) => t.status === 'running').length
  const waits = live.filter((t) => t.status === 'pending')
  const t = modal && 'id' in modal ? byId(modal.id) : undefined
  const pt = byId(pop?.id)
  const dt = byId(drawer)
  const detail = useDetail(api, (modal?.type === 'terminal' ? t : dt) ?? null)
  const extra = f.status.length + f.priority.length + (f.updated ? 1 : 0)
  const pickedProj = f.project.length ? db.projects.find((p) => p.id === f.project[0]) : undefined
  const pName = f.project.length
    ? pickedProj
      ? pickedProj.envName
        ? `${pickedProj.name} · ${pickedProj.envName}`
        : pickedProj.name
      : '项目已移除'
    : '全部项目'
  const aName = f.agent.length ? agentOf(f.agent[0]!).name : '全部 Agent'
  const remotes = onlineEnvs()
  const showRefreshEnvs = hasRemoteEnvs()
  const refreshEnvs = () =>
    void act(async () => {
      const m: Meta = await api.request('meta.refresh', {}, SLOW)
      applyMeta(m)
      const online = (m.envs ?? []).filter((e) => e.online)
      say(online.length ? `已刷新远程环境：${online.map((e) => e.name).join('、')} 在线` : '已刷新远程环境，当前没有在线的远程分区')
    })
  const summary =
    phase === 'loading' ? '' : phase === 'slow' ? '正在读取任务' : broken ? '后台未连接' : readOnly ? '数据来自更新版本的插件，当前只能查看' : !live.length ? '' : nRun ? `${nRun} 项正在执行` : '当前没有任务在执行'
  const drop = (type: 'project' | 'agent' | 'filter', icon: string, name: string, on: boolean) => (
    <button class={'btn ghost' + (on ? ' on' : '')} data-k={type} aria-haspopup="menu" title={name} onClick={(e) => setPop({ type, anchor: rectOf(e) })}>
      <Icon n={icon} s />
      <span class="tx trunc" style={{ maxWidth: '130px' }}>
        {name}
      </span>
      {type === 'filter' ? extra ? <span class="num">{extra}</span> : '' : <Icon n="chevron-down" s />}
    </button>
  )
  const bar = () => (
    <div class="bar">
      <div class="seg" role="tablist" aria-label="视图">
        {VIEWS.map(([k, i, n]) => (
          <button role="tab" aria-selected={view === k} aria-label={n} title={n} onClick={() => setView(k)}>
            <Icon n={i} s />
            <span>{n}</span>
          </button>
        ))}
      </div>
      <span class="grow" />
      {view === 'timeline' ? (
        <>
          <button class="btn ghost" onClick={() => setWeek(monday(dayKey(env.now())))}>
            本周
          </button>
          <button class="ib" aria-label="上一周" onClick={() => setWeek(addDays(week, -7))}>
            <Icon n="chevron-left" />
          </button>
          <span class="num">{range(week, addDays(week, 6))}</span>
          <button class="ib" aria-label="下一周" onClick={() => setWeek(addDays(week, 7))}>
            <Icon n="chevron-right" />
          </button>
        </>
      ) : (
        <>
          {drop('project', 'folder', pName, f.project.length > 0)}
          {drop('agent', 'bot', aName, f.agent.length > 0)}
          {drop('filter', 'list-filter', '筛选', extra > 0)}
          <div class="search">
            <Icon n="search" />
            <input
              ref={search}
              placeholder="搜索任务"
              aria-label="搜索任务"
              value={f.q}
              onInput={(e) => setF({ q: e.currentTarget.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || e.isComposing) return
                setF({ q: '' })
                e.currentTarget.blur()
              }}
            />
            {f.q && (
              <button class="ib sm" aria-label="清空搜索" onClick={() => setF({ q: '' })}>
                <Icon n="x" s />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
  const body = () => {
    if (broken)
      return (
        <div class="welcome">
          <h2>无法读取任务数据</h2>
          <p>任务看板的后台没有响应。已保存的任务不会丢失。</p>
          <button class="btn" onClick={() => void load()}>
            <Icon n="rotate-ccw" s />
            重试
          </button>
        </div>
      )
    if (phase !== 'ready') return null
    if (live.length)
      return (
        <>
          {bar()}
          {view === 'board' && <Board list={list} f={f} sel={drawer} x={x} dragging={dragging} />}
          {view === 'list' && <List list={list} f={f} x={x} />}
          {view === 'timeline' && <Timeline list={list} week={week} x={x} />}
        </>
      )
    if (!db.projects.length)
      return (
        <div class="welcome">
          <Illustration />
          <h2>先在 Orca 中添加一个项目</h2>
          <p>任务会在项目的工作区里执行。点击左侧「项目」旁的加号添加，完成后这里会自动刷新。</p>
        </div>
      )
    return (
      <div class="welcome">
        <Illustration />
        <h2>把第一件事交给 Agent</h2>
        <p>写下要完成什么、做到什么算完成，再选择项目和 Agent。进度和需要你决定的事都会回到这里。</p>
        <button class="btn primary" disabled={locked} onClick={() => openModal({ type: 'new' })}>
          <Icon n="plus" s />
          新建任务
        </button>
      </div>
    )
  }
  const confirmType = modal && modal.type in CONFIRM ? (modal.type as ConfirmType) : null
  return (
    <div class="ot" ref={root}>
      <div class="main">
        <header class="top">
          <div class="grow">
            <div class="ttl">
              <h1>任务看板</h1>
              <button class="help-trigger" aria-label="更多选项" aria-haspopup="menu" aria-expanded={pop?.type === 'help'}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    e.currentTarget.click()
                  }
                }}
                onClick={(e) => setPop({ type: 'help', anchor: e.currentTarget.closest('.grow')!.getBoundingClientRect() })}>
                <Icon n="chevron-down" />
              </button>
            </div>
            {(summary || waits.length > 0 || remotes.length > 0) && (
              <div class="sum">
                {summary && <span>{summary}</span>}
                {waits.length > 0 && (
                  <>
                    {summary && <span>·</span>}
                    <button onClick={() => (waits.length === 1 ? x.open(waits[0]!.id) : setF({ status: ['pending'] }))}>{waits.length} 项等你处理</button>
                  </>
                )}
                {remotes.length > 0 && (
                  <>
                    {(summary || waits.length > 0) && <span>·</span>}
                    <span class="env-stat" title={remotes.map((e) => e.name).join('、')}>
                      <Icon n="server" s />
                      {remotes.length} 台远程在线
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
          {showRefreshEnvs && (
            <button class="btn ghost" disabled={busy} title="重新探测所有已配对远程分区" onClick={refreshEnvs}>
              <Icon n="refresh-cw" s />
              <span>刷新环境</span>
            </button>
          )}
          <button class="btn ghost" onClick={() => setDrawer('archive')}>
            <Icon n="archive" s />
            <span>归档</span>
          </button>
          <button class="btn primary" disabled={locked && phase !== 'loading'} onClick={() => !locked && openModal({ type: 'new' })}>
            <Icon n="plus" s />
            新建任务
          </button>
        </header>
        {body()}
      </div>
      {drawer === 'archive' && <Archive list={tasks.filter((o) => o.archivedAt)} x={x} />}
      {dt && <Drawer key={dt.id} t={dt} d={detail?.id === dt.id ? detail : null} tab={tab} setTab={setTab} x={x} />}
      {modal?.type === 'new' && <TaskForm key="new" init={modal.init} schedule={modal.schedule} x={x} />}
      {t && modal?.type === 'edit' && <TaskForm key={t.id} t={t} init={modal.init} x={x} />}
      {t && modal?.type === 'run' && <RunModal t={t} all={live} x={x} />}
      {t && confirmType && <Confirm type={confirmType} t={t} x={x} />}
      {t && modal?.type === 'reject' && <Reject t={t} text={modal.text} x={x} />}
      {t && modal?.type === 'terminal' && !t.run?.chat && <TermModal t={t} d={detail} x={x} />}
      <Help x={x} modal={modal} pop={pop} say={say} />
      {modal?.type === 'policy' && <Policy x={x} />}
      {pop?.type === 'project' && <ProjectPop f={f} setF={setF} p={pop} all={live} x={x} />}
      {pop?.type === 'agent' && <AgentPop f={f} setF={setF} p={pop} x={x} />}
      {pop?.type === 'filter' && <FilterPop f={f} setF={setF} p={pop} x={x} />}
      {pt && pop?.type === 'menu' && <TaskMenu t={pt} p={pop} x={x} />}
      {pt && pop?.type === 'priority' && <PrioPop key="prio" t={pt} p={pop} x={x} />}
      {toast && (
        <div class={'toast' + (toast.bad ? ' bad' : '')} role={toast.bad ? 'alert' : 'status'} key={toast.k}>
          <Icon n={toast.bad ? 'circle-alert' : 'circle-check'} />
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => undo(toast.undo!)}>撤销</button>}
        </div>
      )}
    </div>
  )
}
