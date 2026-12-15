// 基础组件，结构与 docs/prototype/assets/base.js 一一对应
import type { ComponentChildren, JSX, RefObject } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import ICONS from 'virtual:icons'
import type { FeedKind, Priority, Reason, Status as S } from '../shared/types.ts'
import { clock } from '../shared/util.ts'
import { db, env } from './env.ts'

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

/* 浮层打开后焦点只落在容器上。Esc 和 Tab 始终作用于最上层，关闭后焦点回到触发处；
   触发处已消失时落到下一层浮层，保证键盘操作不中断。 */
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
export function useSurface(ref: RefObject<HTMLElement>, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null
    const me = { el: ref.current!, close }
    surfaces.push(me)
    me.el.focus({ preventScroll: true })
    return () => {
      surfaces.splice(surfaces.indexOf(me), 1)
      const next = back?.isConnected && back !== document.body ? back : surfaces.at(-1)?.el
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
      <div class="scrim" onClick={onClose} />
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
export const agentOptions = (): Option<string>[] =>
  db.agents.map((a) => ({ id: a.id, name: a.name, sub: a.installed ? '' : '未安装', mark: <AgentMark id={a.id} name={a.name} /> }))
/** 表单里连同模型一起选择。only 用于已开始的任务，只能换模型 */
export const agentChoices = (only?: string): Option<string>[] =>
  db.agents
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
export const projectOptions = (): Option<string>[] => db.projects.map((p) => ({ id: p.id, name: p.name, icon: 'folder' }))
