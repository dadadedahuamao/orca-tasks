// 基础组件，结构与 docs/prototype/assets/base.js 一一对应
import type { ComponentChildren, JSX, RefObject } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import ICONS from 'virtual:icons'
import type { Agent, Effort, FeedKind, Priority, Project, Reason, Status as S } from '../shared/types.ts'
import { clock, findProjects } from '../shared/util.ts'
import { agentLabel, agentOf, agentsOf, allAgents, db, effortLabel, env, onlineEnvs } from './env.ts'

export const STATUS: Record<S, string> = { todo: '未开始', running: '进行中', pending: '待处理', done: '已完成' }
export const STATUS_IDS = Object.keys(STATUS) as S[]
export const PRIORITY: Record<Priority, string> = { urgent: '紧急', high: '高', normal: '普通', low: '低' }
export const PRIORITIES = Object.entries(PRIORITY) as [Priority, string][]
export const REASON: Record<Reason, string> = {
  question: '等你确认', permission: '等你授权', review: '交付待验收', paused: '未报告完成', failed: '执行失败', stopped: '已停止', start: '启动未响应', lost: '会话已断开'
}
export const FEED_ICON: Record<FeedKind, string> = {
  start: 'play', read: 'eye', edit: 'pencil', run: 'square-terminal', search: 'search', web: 'globe', ask: 'message-square',
  done: 'check', stop: 'square', fail: 'triangle-alert', reply: 'send', other: 'wrench'
}
type Kids = { children?: ComponentChildren }

export const useTick = (on: boolean, ms = 1000) => {
  const [, set] = useState(0)
  useEffect(() => {
    if (!on || env.frozen) return
    const i = setInterval(() => set((n) => n + 1), ms)
    return () => clearInterval(i)
  }, [on, ms])
}

export const Icon = ({ n, s }: { n: string; s?: boolean }) => (
  <svg class={'i' + (s ? ' s' : '')} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[n] ?? '' }} />
)
/** idle 用于没有任务的分组标题，避免看起来仍在执行 */
export const Status = ({ s, idle }: { s: S; idle?: boolean }) => (
  <svg class={'st ' + s} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    {s === 'todo' && <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.1 2.6" />}
    {s === 'running' && (
      <>
        <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.7" opacity=".25" />
        <path class={idle ? '' : 'spin'} d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      </>
    )}
    {s === 'pending' && (
      <>
        <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6" />
        <path d="M8 4.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" />
      </>
    )}
    {s === 'done' && (
      <>
        <circle cx="8" cy="8" r="6.8" fill="currentColor" />
        <path d="m5.2 8.2 1.9 1.9 3.7-4" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </>
    )}
  </svg>
)
export const Chip = ({ s }: { s: S }) => (
  <span class={'chip ' + s}>
    <Status s={s} />
    {STATUS[s]}
  </span>
)
const BARS: Record<Priority, number> = { urgent: 3, high: 3, normal: 2, low: 1 }
export const Prio = ({ p }: { p: Priority }) => (
  <span class={'prio ' + p} role="img" aria-label={'优先级' + PRIORITY[p]} title={'优先级：' + PRIORITY[p]}>
    {[0, 1, 2].map((i) => (
      <i class={i < BARS[p] ? 'f' : ''} />
    ))}
  </span>
)
const GLYPH: Record<string, JSX.Element> = {
  claude: (
    <svg viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.25" stroke-linecap="round">
      <path d="M6 1.2v9.6M1.2 6h9.6M2.6 2.6l6.8 6.8M9.4 2.6 2.6 9.4" />
    </svg>
  ),
  codex: <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: ICONS['agent-codex']! }} />,
  antigravity: <svg viewBox="0 0 24 24" dangerouslySetInnerHTML={{ __html: ICONS['agent-antigravity']! }} />
}
export const AgentMark = ({ id, name }: { id: string; name: string }) => (
  <span class={'ag ' + id} aria-hidden="true">
    {GLYPH[id] ? { ...GLYPH[id] } : (name || id).charAt(0).toUpperCase()}
  </span>
)
export const Spark = ({ v }: { v: number[] }) => {
  const m = Math.max(...v, 1)
  return (
    <span class="spark" role="img" aria-label="最近 12 分钟的工具调用频率" title="最近 12 分钟的工具调用频率">
      {v.map((x) => (
        <i class={x ? '' : 'z'} style={{ height: x ? `${Math.round((x / m) * 100)}%` : '2px' }} />
      ))}
    </span>
  )
}
export const Elapsed = ({ from, to }: { from: number; to?: number }) => {
  useTick(!to)
  return <span class="num">{clock((to ?? env.now()) - from)}</span>
}
export const Check = ({ on, onClick, label, children }: { on: boolean; onClick: () => void; label?: string } & Kids) => (
  <button type="button" class="ck" role="checkbox" aria-checked={on} aria-label={label} onClick={onClick}>
    <span class={'cb' + (on ? ' on' : '')}>
      <Icon n="check" />
    </span>
    {children}
  </button>
)
/** 批量选择专用三态复选框，支持未选、半选与全选及禁用态 */
export const TriCheck = ({
  state,
  onClick,
  label,
  title,
  disabled,
  cls = '',
  children
}: {
  state: 'none' | 'some' | 'all'
  onClick: (e: MouseEvent) => void
  label?: string
  title?: string
  disabled?: boolean
  cls?: string
} & Kids) => (
  <button
    type="button"
    class={'ck bck' + (disabled ? ' off' : '') + (cls ? ' ' + cls : '')}
    role="checkbox"
    aria-checked={state === 'some' ? 'mixed' : state === 'all'}
    aria-disabled={disabled ? 'true' : undefined}
    aria-label={label}
    title={title}
    onClick={onClick}
  >
    <span class={'cb bcb' + (state !== 'none' ? ' on' : '') + (state === 'some' ? ' mix' : '') + (disabled ? ' off' : '')}>
      {state === 'some' ? <Icon n="minus" /> : <Icon n="check" />}
    </span>
    {children}
  </button>
)
export const Hit = ({ text, q }: { text: string; q: string }) => {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1
  return i < 0 ? (
    <>{text}</>
  ) : (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}

/* 浮层打开后焦点落在容器上，Esc 和 Tab 始终作用于最上层；仅当触发前为键盘可见焦点时关闭后归还给触发处，避免鼠标点击后按 Esc 残留焦点框 */
const surfaces: { el: HTMLElement; close: { current: () => void } }[] = []
document.addEventListener('keydown', (e) => {
  const top = surfaces.at(-1)
  if (!top || e.isComposing || (e.key !== 'Escape' && e.key !== 'Tab')) return
  if (e.key === 'Escape') return top.close.current()
  const f = [...top.el.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,[tabindex="0"]')].filter((x) => x.offsetParent)
  const i = f.indexOf(document.activeElement as HTMLElement)
  if (f.length && i >= 0 && i !== (e.shiftKey ? 0 : f.length - 1)) return
  e.preventDefault()
  f.at(e.shiftKey ? -1 : 0)?.focus()
})
export const surfaceOpen = () => surfaces.length > 0
/** 注册浮层焦点栈并在关闭时按触发方式决定是否归还焦点 */
export function useSurface(ref: RefObject<HTMLElement>, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null
    const restoreBack = !!back && back !== document.body && typeof back.matches === 'function' && back.matches(':focus-visible')
    const me = { el: ref.current!, close }
    surfaces.push(me)
    me.el.focus({ preventScroll: true })
    return () => {
      surfaces.splice(surfaces.indexOf(me), 1)
      const next = restoreBack && back.isConnected ? back : surfaces.at(-1)?.el
      next?.focus({ preventScroll: true })
    }
  }, [])
}

export const Modal = ({ title, sub, tools, cls = '', width = 460, onClose, onPaste, foot, children }: { title: string; sub?: string; tools?: ComponentChildren; cls?: string; width?: number; onClose: () => void; onPaste?: (e: ClipboardEvent) => void; foot?: ComponentChildren } & Kids) => {
  const ref = useRef<HTMLDivElement>(null)
  useSurface(ref, onClose)
  // 正在操作的按钮被移除后焦点会丢失，收回到弹窗，键盘和粘贴才能继续使用
  useLayoutEffect(() => {
    if (document.activeElement === document.body && surfaces.at(-1)?.el === ref.current) ref.current!.focus({ preventScroll: true })
  })
  return (
    <div class="layer">
      <div class="scrim" />
      <div class="modal-wrap">
        <div class={'modal' + (cls && ' ' + cls)} ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: width + 'px' }} onPaste={onPaste}>
          <div class="m-h">
            <h2>
              {title}
              {sub && <small class="trunc">{sub}</small>}
            </h2>
            {tools}
            <button class="ib" aria-label="关闭" onClick={onClose}>
              <Icon n="x" />
            </button>
          </div>
          <div class="m-b">{children}</div>
          {foot && <div class="m-f">{foot}</div>}
        </div>
      </div>
    </div>
  )
}

export interface Anchor { left: number; right: number; top: number; bottom: number; width?: number }
export const Pop = ({ anchor, width, align = 'start', onClose, children, label }: { anchor: Anchor; width?: number; align?: 'start' | 'end'; onClose: () => void; label: string } & Kids) => {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<JSX.CSSProperties>({ left: 0, top: 0, opacity: 0 })
  useLayoutEffect(() => {
    const p = ref.current!
    const r = p.closest('.ot')!.getBoundingClientRect()
    const w = p.offsetWidth
    const h = p.offsetHeight
    const x = align === 'end' ? anchor.right - r.left - w : anchor.left - r.left
    let y = anchor.bottom - r.top + 6
    if (y + h > r.height - 8) {
      const up = anchor.top - r.top - h - 6
      y = up >= 8 ? up : Math.max(8, r.height - h - 8)
    }
    setPos({ left: Math.min(Math.max(8, x), r.width - w - 8) + 'px', top: y + 'px', opacity: 1 })
  }, [anchor])
  useSurface(ref, onClose)
  const move = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const f = [...ref.current!.querySelectorAll<HTMLElement>('.mi:not(:disabled)')]
    if (!f.length) return
    e.preventDefault()
    const i = f.indexOf(document.activeElement as HTMLElement)
    const step = e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1
    f[(i + step + f.length) % f.length]!.focus()
  }
  const dismiss = (e: Event) => {
    e.preventDefault()
    onClose()
  }
  return (
    <div class="layer" style={{ zIndex: 30 }}>
      <div class="scrim clear" onClick={onClose} onContextMenu={dismiss} />
      <div class="pop" ref={ref} tabIndex={-1} role="menu" aria-label={label} style={{ width: width ? width + 'px' : 'auto', ...pos }} onKeyDown={move}>
        {children}
      </div>
    </div>
  )
}
/** 挂到应用根节点，避免被滚动容器裁切 */
export const Portal = ({ children }: Kids) => createPortal(<>{children}</>, document.querySelector('.ot')!)

interface ItemProps extends Kids {
  icon?: string
  mark?: ComponentChildren
  sub?: ComponentChildren
  on?: boolean
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}
export const MI = ({ icon, mark, children, sub, on, danger, disabled, onClick }: ItemProps) => (
  <button type="button" class={'mi' + (danger ? ' danger' : '')} role="menuitem" disabled={disabled} onClick={onClick}>
    {mark}
    {icon && <Icon n={icon} />}
    <span class="trunc">{children}</span>
    {sub ? <span class="sub num">{sub}</span> : ''}
    {on && (
      <span class="tick">
        <Icon n="check" s />
      </span>
    )}
  </button>
)
export const rectOf = (e: { currentTarget: EventTarget | null }): Anchor => (e.currentTarget as HTMLElement).getBoundingClientRect()

export interface Option<T> { id: T; name: string; icon?: string; mark?: ComponentChildren; sub?: string; disabled?: boolean }
/** 表单内的下拉选择 */
export function Picker<T extends string | number>({ value, options, onChange, label, disabled }: { value: T; options: Option<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  const [a, setA] = useState<Anchor | null>(null)
  const cur = options.find((o) => o.id === value)
  return (
    <>
      <button type="button" class="pick" disabled={disabled} aria-haspopup="menu" aria-expanded={!!a} aria-label={label} onClick={(e) => setA(rectOf(e))}>
        {cur ? (
          <>
            {cur.mark}
            {cur.icon && <Icon n={cur.icon} s />}
            <span class="trunc">{cur.name}</span>
          </>
        ) : (
          <span class="dim">请选择</span>
        )}
        <Icon n="chevron-down" s />
      </button>
      {a && (
        <Portal>
          <Pop anchor={a} width={Math.round(a.width ?? 0)} label={label} onClose={() => setA(null)}>
            {options.map((o) => (
              <MI
                key={o.id}
                icon={o.icon}
                mark={o.mark}
                sub={o.sub}
                on={o.id === value}
                disabled={o.disabled}
                onClick={() => {
                  setA(null)
                  onChange(o.id)
                }}
              >
                {o.name}
              </MI>
            ))}
          </Pop>
        </Portal>
      )}
    </>
  )
}
/** 项目超过这个数量时，把最近用过的单独列在前面 */
const LIMIT = 6
const Found = ({ s, k }: { s: string; k: string }) => {
  const i = k ? s.toLowerCase().indexOf(k) : -1
  return i < 0 ? (
    <>{s}</>
  ) : (
    <>
      {s.slice(0, i)}
      <mark>{s.slice(i, i + k.length)}</mark>
      {s.slice(i + k.length)}
    </>
  )
}
/** 远程环境微标，仅远程任务/项目展示，本机不渲染 */
export const EnvTag = ({ name, q = '' }: { name?: string; q?: string }) =>
  name ? (
    <span class="env-tag" title={'远程环境：' + name}>
      <Icon n="server" s />
      <span class="trunc">{q ? <Hit text={name} q={q} /> : name}</span>
    </span>
  ) : null

function ProjectList({ anchor, value, list, onPick, onClose }: { anchor: Anchor; value: string; list: Project[]; onPick: (id: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(-1)
  const [more, setMore] = useState(false)
  const [pos, setPos] = useState<JSX.CSSProperties>({ opacity: 0 })
  const k = q.trim().toLowerCase()
  const remotes = onlineEnvs()
  const hasRemote = remotes.length > 0 && list.some((p) => !!p.envId)
  const recent = list.length > LIMIT && !k ? db.recent.flatMap((id) => list.find((p) => p.id === id) ?? []).slice(0, 3) : []
  const recentSet = new Set(recent.map((p) => p.id))

  // 分组构建：有在线远程分区时采用手风琴单展分组（默认展开本机，下方远程分区折叠且首屏可见）；纯本机保持简洁
  type Group = { key: string; title?: string; icon?: string; remote?: boolean; count?: number; items: Project[]; showEnv?: boolean; accordion?: boolean }
  const groups: Group[] = []
  const accGroups: Group[] = []
  if (k) {
    groups.push({ key: 'search', items: findProjects(list, k), showEnv: hasRemote })
  } else if (!hasRemote) {
    if (recent.length) groups.push({ key: 'recent', title: '最近使用', icon: 'clock', items: recent })
    groups.push({ key: 'all', title: recent.length ? '全部项目' : undefined, items: list.filter((p) => !recentSet.has(p.id)) })
  } else {
    const localItems = list.filter((p) => !p.envId)
    if (localItems.length) accGroups.push({ key: 'local', title: '本机', icon: 'monitor', count: localItems.length, items: localItems, accordion: true })
    const listedEnvs = new Set<string>()
    for (const e of remotes) {
      const ep = list.filter((p) => p.envId === e.id)
      if (!ep.length) continue
      listedEnvs.add(e.id)
      accGroups.push({ key: 'env-' + e.id, title: e.name, icon: 'server', remote: true, count: ep.length, items: ep, accordion: true })
    }
    // 兜底保留已选中但当前不在在线列表中的远程项目（例如编辑历史任务）
    const extra = list.filter((p) => p.envId && !listedEnvs.has(p.envId))
    if (extra.length) accGroups.push({ key: 'env-extra', title: extra[0]!.envName ?? '其他环境', icon: 'server', remote: true, count: extra.length, items: extra, accordion: true })
  }
  const [openKey, setOpenKey] = useState<string>(() => (hasRemote ? (accGroups[0]?.key ?? 'local') : ''))
  // 当前可见可键盘导航的项目列表
  const rows =
    hasRemote && !k
      ? [...recent, ...accGroups.filter((g) => g.key === openKey).flatMap((g) => g.items)]
      : groups.flatMap((g) => g.items)

  useSurface(ref, onClose)
  // 始终贴着选择框展开，不遮住它。朝上展开时高度固定，输入时搜索框才不会移动
  useLayoutEffect(() => {
    const r = ref.current!.closest('.ot')!.getBoundingClientRect()
    const w = Math.min(Math.max(anchor.width ?? 0, 384), r.width - 16)
    const maxH = hasRemote ? 432 : 384
    const h = Math.min(ref.current!.offsetHeight, maxH)
    const below = r.bottom - anchor.bottom - 14
    const above = anchor.top - r.top - 14
    const down = below >= Math.min(h, 280) || below >= above
    setPos({
      left: Math.min(Math.max(8, anchor.left - r.left), r.width - w - 8) + 'px',
      width: w + 'px',
      opacity: 1,
      ...(down ? { top: anchor.bottom - r.top + 6 + 'px', maxHeight: Math.min(maxH, below) + 'px' } : { bottom: r.bottom - anchor.top + 6 + 'px', height: Math.min(h, above) + 'px' })
    })
  }, [])
  const measure = () => {
    const b = box.current!
    setMore(b.scrollTop + b.clientHeight < b.scrollHeight - 4)
  }
  useLayoutEffect(measure, [q, pos, openKey])
  const search = (s: string) => {
    setQ(s)
    setAt(s.trim() ? 0 : -1)
    box.current!.scrollTop = 0
  }
  const toggleGroup = (key: string) => {
    setOpenKey((cur) => (cur === key ? '' : key))
    setAt(-1)
  }
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || (e.target as HTMLElement).tagName === 'BUTTON') return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) {
      e.preventDefault()
      if (!rows.length) return
      const i = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length
      setAt(i)
      box.current!.querySelectorAll('.mi')[i]!.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (rows[at]) onPick(rows[at].id)
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) input.current!.focus()
  }
  let idx = 0
  const row = (p: Project, showEnv?: boolean) => {
    const i = idx++
    const sel = p.id === value
    const rightText = showEnv ? (p.envName ?? '本机') : p.dir && p.dir !== p.name ? p.dir : ''
    return (
      <button
        key={`${showEnv ? 'r-' : ''}${p.id}`}
        id={'proj-' + i}
        type="button"
        class={'mi' + (sel ? ' sel' : '') + (i === at ? ' on' : '')}
        role="option"
        aria-selected={sel}
        tabIndex={-1}
        onMouseMove={() => i !== at && setAt(i)}
        onClick={() => onPick(p.id)}
      >
        <span class="nm">
          <Found s={p.name} k={k} />
        </span>
        <span class="dir trunc">{rightText && <Found s={rightText} k={p.name.toLowerCase().includes(k) ? '' : k} />}</span>
        <span class="tick">{sel && <Icon n="check" s />}</span>
      </button>
    )
  }
  const active = at < 0 ? undefined : 'proj-' + at
  return (
    <div class="layer" style={{ zIndex: 30 }}>
      <div class="scrim clear" onClick={onClose} />
      <div class="pop proj" ref={ref} tabIndex={-1} role="dialog" aria-label="选择项目" aria-activedescendant={active} style={pos} onKeyDown={key}>
        <div class="psearch">
          <Icon n="search" />
          <input ref={input} placeholder={hasRemote ? '搜索项目、目录或在线环境名' : '搜索项目或文件夹名'} aria-label="搜索项目" aria-activedescendant={active} value={q} onInput={(e) => search(e.currentTarget.value)} />
          {q && (
            <>
              <span class="num">{rows.length} 个</span>
              <button
                type="button"
                class="ib sm"
                aria-label="清空"
                onClick={() => {
                  search('')
                  input.current!.focus()
                }}
              >
                <Icon n="x" s />
              </button>
            </>
          )}
        </div>
        <div class={'plist' + (more && !hasRemote ? ' more' : '')} ref={box} role="listbox" aria-label="项目" onScroll={measure}>
          {hasRemote && !k ? (
            <>
              {recent.length > 0 && (
                <>
                  <div class="recent-hd">
                    <Icon n="clock" s />
                    最近使用
                  </div>
                  {recent.map((p) => row(p, true))}
                  <div class="recent-sep" />
                </>
              )}
              {accGroups.map((g) => {
                const open = openKey === g.key
                const containsSel = !open && g.items.some((p) => p.id === value)
                return (
                  <div class={'acc-sec' + (open ? ' open' : '')} key={g.key}>
                    <button type="button" class={'acc-hd' + (g.remote ? ' remote' : '')} aria-expanded={open} onClick={() => toggleGroup(g.key)}>
                      <span class="arr">
                        <Icon n="chevron-right" s />
                      </span>
                      {g.icon && (
                        <span class="env-ic">
                          <Icon n={g.icon} s />
                        </span>
                      )}
                      <span class="trunc">{g.title}</span>
                      {containsSel && <span class="has-sel">当前已选</span>}
                      <span class="cnt num">{g.count}</span>
                    </button>
                    {open && <div class="acc-body">{g.items.map((p) => row(p, false))}</div>}
                  </div>
                )
              })}
            </>
          ) : (
            groups.map((g) => (
              <>
                {g.title && (
                  <div class={'mh' + (g.remote ? ' env-hd' : '')} key={'h-' + g.key}>
                    {g.icon && <Icon n={g.icon} s />}
                    <span class="trunc">{g.title}</span>
                    {g.count !== undefined && <span class="mh-cnt num">{g.count}</span>}
                  </div>
                )}
                {g.items.map((p) => row(p, g.showEnv))}
              </>
            ))
          )}
          {!rows.length && k && (
            <div class="pnone">
              没有找到「{q.trim()}」<span>可以换个关键词，或先在 Orca 中添加这个项目</span>
            </div>
          )}
        </div>
        <div class="pfoot">
          <span class="keys">
            <span><kbd>↑↓</kbd>切换</span>
            <span><kbd>Enter</kbd>选择</span>
          </span>
          <span>{hasRemote ? `${accGroups.length} 个分区 · 共 ${list.length} 个项目` : `共 ${list.length} 个项目`}</span>
        </div>
      </div>
    </div>
  )
}
/** 选择项目，可按名称、文件夹名或在线环境名搜索 */
export function ProjectPicker({ value, onChange, list = db.projects, disabled }: { value: string; onChange: (id: string) => void; list?: Project[]; disabled?: boolean }) {
  const [a, setA] = useState<Anchor | null>(null)
  const cur = list.find((p) => p.id === value)
  return (
    <>
      <button type="button" class="pick" disabled={disabled} aria-haspopup="dialog" aria-expanded={!!a} aria-label="项目" onClick={(e) => setA(rectOf(e))}>
        {cur ? (
          <>
            <span class="trunc">{cur.name}</span>
            <EnvTag name={cur.envName} />
          </>
        ) : (
          <span class="dim">请选择</span>
        )}
        <Icon n="chevron-down" s />
      </button>
      {a && (
        <Portal>
          <ProjectList
            anchor={a}
            value={value}
            list={list}
            onClose={() => setA(null)}
            onPick={(id) => {
              setA(null)
              onChange(id)
            }}
          />
        </Portal>
      )}
    </>
  )
}

export const agentOptions = (all = false): Option<string>[] =>
  (all ? allAgents() : db.agents).map((a) => ({ id: a.id, name: a.name, sub: a.installed ? '' : '未安装', mark: <AgentMark id={a.id} name={a.name} /> }))
/** 表单里连同模型一起选择。only 用于已开始的任务，只能换模型；envId 指定目标运行环境 */
export const agentChoices = (only?: string, envId?: string): Option<string>[] =>
  agentsOf(envId)
    .filter((a) => !only || a.id === only)
    .flatMap((a) => {
      const mark = <AgentMark id={a.id} name={a.name} />
      const own = { id: a.id, name: a.name, mark, sub: !a.installed ? '未安装' : a.badDefault ? '默认模型不可用' : a.models ? '默认模型' : '' }
      const models = (a.models ?? []).map((m) => ({ id: `${a.id}@${m.id}`, name: `${a.name} · ${m.name}`, mark }))
      return a.badDefault ? [...models, own] : [own, ...models]
    })
export const choiceOf = (v: { agent: string; model?: string }) => (v.model ? `${v.agent}@${v.model}` : v.agent)
export const choose = (id: string) => {
  const [agent, model] = id.split('@') as [string, string?]
  return { agent, model }
}

/** 构造单个供应商右侧可选的模型列表 */
function vendorModels(a: Agent, curAgent: string, curModel?: string) {
  type Row = { agent: Agent; model?: string; name: string; sub?: string; efforts?: Effort[]; defaultEffort?: string }
  const own: Row = { agent: a, model: undefined, name: '默认模型', sub: !a.installed ? '未安装' : a.badDefault ? '默认模型不可用' : undefined }
  const list: Row[] = (a.models ?? []).map((m) => ({ agent: a, model: m.id, name: m.name, efforts: m.efforts, defaultEffort: m.defaultEffort }))
  const rows = list.length ? (a.badDefault ? [...list, own] : [own, ...list]) : [own]
  if (a.id === curAgent && curModel && !rows.some((r) => r.model === curModel)) rows.unshift({ agent: a, model: curModel, name: curModel })
  return rows
}

/** 底部推理等级分段滑块，支持点击、拖拽与左右方向键切换档位 */
function EffortSlider({ efforts, value, onChange }: { efforts: Effort[]; value: string; onChange: (v: string) => void }) {
  const track = useRef<HTMLDivElement>(null)
  const idx = Math.max(0, efforts.findIndex((e) => e.value === value))
  const cur = efforts[idx] ?? efforts[0]!
  const n = efforts.length
  const pct = n > 1 ? (idx / (n - 1)) * 100 : 100

  /** 根据指针横坐标吸附到最近档位 */
  const pickAt = (clientX: number) => {
    const rect = track.current!.getBoundingClientRect()
    const pad = 11
    const span = Math.max(1, rect.width - pad * 2)
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left - pad) / span))
    const next = n > 1 ? Math.round(ratio * (n - 1)) : 0
    const target = efforts[next]
    if (target && target.value !== cur.value) onChange(target.value)
  }

  const onDown = (e: PointerEvent) => {
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pickAt(e.clientX)
  }
  const onMove = (e: PointerEvent) => {
    if (e.buttons === 0) return
    pickAt(e.clientX)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = Math.min(n - 1, Math.max(0, idx + (e.key === 'ArrowRight' ? 1 : -1)))
    if (next !== idx) onChange(efforts[next]!.value)
  }

  return (
    <div class="amp-foot">
      <span class="amp-eff-lb" title={`推理等级：${cur.label}`}>
        {effortLabel(cur.value, cur.label)}
      </span>
      <div
        ref={track}
        class="amp-slider"
        role="slider"
        tabIndex={0}
        aria-label="推理等级"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, n - 1)}
        aria-valuenow={idx}
        aria-valuetext={cur.label}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onKeyDown={onKey}
      >
        <div class="amp-track">
          <div class="amp-fill" style={{ width: `calc(${pct}% + ${Math.round(((100 - pct) / 100) * 11)}px)` }} />
          <div class="amp-dots">
            {efforts.map((e, i) => (
              <span key={e.value} class={'amp-dot' + (i <= idx ? ' on' : '')} title={e.label} />
            ))}
          </div>
          <div class="amp-thumb" style={{ left: `calc(${pct}% - ${Math.round((pct / 100) * 22)}px)` }} />
        </div>
      </div>
    </div>
  )
}

/** 供应商与模型双栏级联弹出面板，支持搜索、左侧切供应商、右侧选模型及底部调节推理等级 */
function AgentModelPop({
  anchor,
  agents,
  agent,
  model,
  effort,
  onSelect,
  onRefresh,
  onClose
}: {
  anchor: Anchor
  agents: Agent[]
  agent: string
  model?: string
  effort?: string
  onSelect: (next: { agent: string; model?: string; effort?: string }, close: boolean) => void
  onRefresh?: () => Promise<void> | void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [activeId, setActiveId] = useState(() => (agents.some((a) => a.id === agent) ? agent : agents[0]?.id ?? agent))
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [pos, setPos] = useState<JSX.CSSProperties>({ left: 0, top: 0, opacity: 0 })
  const active = agents.find((a) => a.id === activeId) ?? agents[0]
  const k = q.trim().toLowerCase()
  const rows = k
    ? agents.flatMap((a) =>
        vendorModels(a, agent, model).filter(
          (r) =>
            r.name.toLowerCase().includes(k) ||
            (r.model?.toLowerCase().includes(k) ?? false) ||
            a.name.toLowerCase().includes(k) ||
            a.id.toLowerCase().includes(k)
        )
      )
    : active
      ? vendorModels(active, agent, model)
      : []

  const curAgentObj = agents.find((a) => a.id === agent)
  const curModelObj = model ? curAgentObj?.models?.find((m) => m.id === model) : undefined
  const efforts = curModelObj?.efforts?.length ? curModelObj.efforts : undefined
  const activeEffort = efforts ? (effort && efforts.some((e) => e.value === effort) ? effort : curModelObj?.defaultEffort ?? efforts[0]!.value) : undefined

  useLayoutEffect(() => {
    const p = ref.current!
    const r = p.closest('.ot')!.getBoundingClientRect()
    const w = p.offsetWidth
    const x = anchor.left - r.left
    const gap = 6
    const pad = 8
    const targetH = 336
    const below = Math.max(180, Math.floor(r.height - (anchor.bottom - r.top + gap) - pad))
    const above = Math.max(180, Math.floor(anchor.top - r.top - gap - pad))
    const openUp = below < targetH && above > below
    const h = Math.min(targetH, openUp ? above : below)
    const y = openUp ? Math.max(pad, anchor.top - r.top - h - gap) : anchor.bottom - r.top + gap
    setPos({
      left: Math.min(Math.max(pad, x), Math.max(pad, r.width - w - pad)) + 'px',
      top: y + 'px',
      height: h + 'px',
      opacity: 1
    })
  }, [anchor])
  useSurface(ref, onClose)

  const move = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const f = [...ref.current!.querySelectorAll<HTMLElement>('.amp-items .mi:not(:disabled)')]
    if (!f.length) return
    e.preventDefault()
    const i = f.indexOf(document.activeElement as HTMLElement)
    const step = e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1
    f[(i + step + f.length) % f.length]!.focus()
  }
  const dismiss = (e: Event) => {
    e.preventDefault()
    onClose()
  }
  const reload = async () => {
    if (!onRefresh || busy) return
    setBusy(true)
    try {
      await onRefresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="layer" style={{ zIndex: 30 }}>
      <div class="scrim clear" onClick={onClose} onContextMenu={dismiss} />
      <div class="pop ampop" ref={ref} tabIndex={-1} role="dialog" aria-label="选择 Agent 与模型" style={pos} onKeyDown={move}>
        <div class="amp-top">
          <Icon n="search" s />
          <input
            type="text"
            class="amp-q"
            placeholder="搜索所有模型和智能体..."
            value={q}
            onInput={(e) => setQ(e.currentTarget.value)}
          />
          {onRefresh && (
            <button type="button" class={'amp-ref' + (busy ? ' spin' : '')} title="刷新模型列表" aria-label="刷新模型列表" onClick={() => void reload()}>
              <Icon n="refresh-cw" s />
            </button>
          )}
        </div>
        <div class="amp-body">
          <div class="amp-rail" role="tablist" aria-label="供应商" aria-orientation="vertical">
            {agents.map((a) => {
              const on = !k && a.id === active?.id
              return (
                <button
                  key={a.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  class={'amp-vendor' + (on ? ' on' : '') + (a.installed ? '' : ' dim')}
                  title={a.installed ? a.name : `${a.name}（未安装）`}
                  onClick={() => {
                    setQ('')
                    setActiveId(a.id)
                  }}
                >
                  <AgentMark id={a.id} name={a.name} />
                </button>
              )
            })}
          </div>
          <div class="amp-list" role="menu" aria-label={active?.name ?? '模型列表'}>
            <div class="amp-items">
              {rows.map((r) => {
                const sel = r.agent.id === agent && (r.model ?? '') === (model ?? '')
                return (
                  <button
                    key={`${r.agent.id}@${r.model ?? '__default__'}`}
                    type="button"
                    role="menuitemradio"
                    aria-checked={sel}
                    class={'mi' + (sel ? ' sel' : '')}
                    onClick={() => {
                      if (sel) {
                        onClose()
                        return
                      }
                      const hasEfforts = !!r.efforts?.length
                      const nextEffort = hasEfforts
                        ? effort && r.efforts!.some((e) => e.value === effort)
                          ? effort
                          : r.defaultEffort ?? r.efforts![0]!.value
                        : undefined
                      setActiveId(r.agent.id)
                      onSelect({ agent: r.agent.id, model: r.model, effort: nextEffort }, !hasEfforts)
                    }}
                  >
                    {k && <AgentMark id={r.agent.id} name={r.agent.name} />}
                    <span class="trunc">{r.name}</span>
                    {r.sub && <span class="sub">{r.sub}</span>}
                    {sel && (
                      <span class="tick">
                        <Icon n="check" s />
                      </span>
                    )}
                  </button>
                )
              })}
              {!rows.length && <div class="amp-empty">没有找到匹配的模型</div>}
            </div>
          </div>
        </div>
        {efforts && activeEffort && (
          <EffortSlider
            efforts={efforts}
            value={activeEffort}
            onChange={(nextEffort) => onSelect({ agent, model, effort: nextEffort }, false)}
          />
        )}
      </div>
    </div>
  )
}

/** 表单内的 Agent 与模型双栏选择器，支持搜索、选供应商、选模型与调节推理等级 */
export function AgentModelPicker({
  agent,
  model,
  effort,
  envId,
  only,
  disabled,
  onChange,
  onRefresh
}: {
  agent: string
  model?: string
  effort?: string
  envId?: string
  only?: string
  disabled?: boolean
  onChange: (next: { agent: string; model?: string; effort?: string }) => void
  onRefresh?: () => Promise<void> | void
}) {
  const [a, setA] = useState<Anchor | null>(null)
  const list = agentsOf(envId).filter((x) => !only || x.id === only)
  const cur = agentOf(agent, envId)
  const vendors = list.some((x) => x.id === cur.id) ? list : [cur, ...list]
  return (
    <>
      <button type="button" class="pick" disabled={disabled} aria-haspopup="dialog" aria-expanded={!!a} aria-label="Agent" onClick={(e) => setA(rectOf(e))}>
        <AgentMark id={cur.id} name={cur.name} />
        <span class="trunc">{agentLabel({ agent, model, effort }, envId)}</span>
        <Icon n="chevron-down" s />
      </button>
      {a && (
        <Portal>
          <AgentModelPop
            anchor={a}
            agents={vendors}
            agent={agent}
            model={model}
            effort={effort}
            onRefresh={onRefresh}
            onClose={() => setA(null)}
            onSelect={(next, close) => {
              onChange(next)
              if (close) setA(null)
            }}
          />
        </Portal>
      )}
    </>
  )
}
