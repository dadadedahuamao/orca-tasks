// 看板、列表、时间线
import { useState } from 'preact/hooks'
import type { Priority, Status as S, TaskView } from '../shared/types.ts'
import { addDays, ago, code, DAY, dayKey, keyDay, plain, range, spark } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { AgentMark, Elapsed, EnvTag, Hit, Icon, Prio, PRIORITY, REASON, rectOf, Spark, Status, STATUS, STATUS_IDS, TriCheck } from './base.tsx'
import { agentOf, env, envNameOf, projectName } from './env.ts'

export interface Filter {
  q: string
  project: string[]
  agent: string[]
  status: S[]
  priority: Priority[]
  updated: number
}
export const EMPTY: Filter = { q: '', project: [], agent: [], status: [], priority: [], updated: 0 }
export const has = (t: TaskView, q: string) => (code(t) + t.title + projectName(t) + (envNameOf(t) ?? '')).toLowerCase().includes(q.trim().toLowerCase())
export const matches = (t: TaskView, f: Filter) =>
  has(t, f.q) &&
  (!f.project.length || f.project.includes(t.projectId)) &&
  (!f.agent.length || f.agent.includes(t.agent)) &&
  (!f.status.length || f.status.includes(t.status)) &&
  (!f.priority.length || f.priority.includes(t.priority)) &&
  (!f.updated || t.updatedAt >= keyDay(dayKey(env.now())) - (f.updated - 1) * DAY)

const RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
const byRank = (a: TaskView, b: TaskView) => RANK[a.priority] - RANK[b.priority] || a.no - b.no
const ORDER: Record<S, (a: TaskView, b: TaskView) => number> = {
  todo: byRank,
  running: byRank,
  pending: (a, b) => b.updatedAt - a.updatedAt,
  done: (a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)
}
const stop =
  <E extends Event>(fn: (e: E) => void) =>
  (e: E) => {
    e.stopPropagation()
    fn(e)
  }
const since = (ms = 0) => ago(ms, env.now())

/** 渲染任务卡片底部的核心操作按钮（每张卡片最多 2 个，进行中「打开会话/终端」使用白色次按钮） */
function CardActions({ t, x, compact = false }: { t: TaskView; x: Actions; compact?: boolean }) {
  const busy = x.busy
  const r = t.run
  const at = r?.chat ? '会话' : '终端'
  const reachable = !!(r?.hasSession || r?.hasTerminal)
  const clsOf = (kind = '') => (compact ? `btn sm ${kind}`.trim() : `cbtn ${kind}`.trim())
  /** 生成打开会话或终端按钮，点击直接在当前窗口切换到对应工作区或终端 */
  const openBtn = (kind: string, text: string) => (
    <button type="button" class={clsOf(kind)} disabled={busy} title={r?.chat ? '在当前窗口切换到会话所在工作区' : '切换到任务终端'} onClick={stop(() => x.terminal(t))}>
      <Icon n={r?.chat ? 'message-square' : 'square-terminal'} s />
      <span>{text}</span>
      <Icon n="arrow-up-right" s />
    </button>
  )
  /** 生成普通动作按钮 */
  const actBtn = (kind: string, icon: string, text: string, fn: () => void) => (
    <button type="button" class={clsOf(kind)} disabled={busy} onClick={stop(fn)}>
      <Icon n={icon} s />
      <span>{text}</span>
    </button>
  )

  if (t.status === 'todo') return actBtn('primary solo', 'play', '执行任务', () => x.modal({ type: 'run', id: t.id }))
  if (t.status === 'running') {
    return (
      <>
        {actBtn('danger', 'square', '停止', () => x.modal({ type: 'stop', id: t.id }))}
        {openBtn('', `打开${at}`)}
      </>
    )
  }
  if (t.status === 'done') {
    return (
      <>
        {reachable && openBtn('', `打开${at}`)}
        {actBtn('primary', 'archive', '移入归档', () => x.modal({ type: 'move', id: t.id }))}
      </>
    )
  }
  // 待处理各子场景：按等待原因精准提供核心 2 个按钮
  if (t.reason === 'question' && r?.interactive) {
    return (
      <>
        {actBtn('danger', 'square', '停止', () => x.modal({ type: 'stop', id: t.id }))}
        {openBtn('primary', '去终端回答')}
      </>
    )
  }
  if (t.reason === 'question' && reachable) {
    return (
      <>
        {openBtn('', `打开${at}`)}
        {actBtn('primary', 'check', '确认方案', () => x.confirm(t))}
      </>
    )
  }
  if (t.reason === 'review' && reachable) {
    return (
      <>
        {openBtn('', `打开${at}`)}
        {actBtn('primary', 'check', '验收通过', () => x.accept(t))}
      </>
    )
  }
  if (t.reason === 'paused' && reachable) {
    return (
      <>
        {openBtn('', `打开${at}`)}
        {actBtn('primary', 'play', '继续执行', () => x.resume(t))}
      </>
    )
  }
  if (t.reason === 'permission') {
    return (
      <>
        {actBtn('danger', 'square', '停止', () => x.modal({ type: 'stop', id: t.id }))}
        {openBtn('primary', r?.chat ? '去处理授权' : '去终端授权')}
      </>
    )
  }
  if (t.reason === 'start') {
    return (
      <>
        {actBtn('danger', 'square', '停止', () => x.modal({ type: 'stop', id: t.id }))}
        {openBtn('primary', `打开${at}`)}
      </>
    )
  }
  if (r?.hasSession) {
    return (
      <>
        {openBtn('', `打开${at}`)}
        {actBtn('primary', 'play', '继续会话', () => x.resume(t))}
      </>
    )
  }
  return (
    <>
      {actBtn('', 'check', '标记完成', () => x.accept(t))}
      {actBtn('primary', 'rotate-ccw', '重新执行', () => x.modal({ type: 'run', id: t.id }))}
    </>
  )
}

export interface BatchState {
  on: boolean
  selected: Set<string>
  toggle(t: TaskView): void
  toggleGroup(items: TaskView[]): void
}

/** 计算一组任务中可删除项的勾选三态 */
export function groupCheckState(items: TaskView[], selected: Set<string>): 'none' | 'some' | 'all' {
  const elig = items.filter((t) => t.status !== 'running')
  if (!elig.length) return 'none'
  const hit = elig.filter((t) => selected.has(t.id)).length
  if (!hit) return 'none'
  return hit === elig.length ? 'all' : 'some'
}

/* ---------- 看板 ---------- */
/** 渲染单个任务卡片，核心按钮前置到卡片底部，批量模式下右上角切换为复选框 */
function Card({ t, q, x, batch }: { t: TaskView; q: string; x: Actions; batch?: BatchState }) {
  const r = t.run
  const a = agentOf(t.agent, t.envId)
  const envName = envNameOf(t)
  const selecting = !!batch?.on
  const running = t.status === 'running'
  const picked = selecting && !running && batch!.selected.has(t.id)
  const ctx = (e: MouseEvent) => {
    if (selecting) return
    e.preventDefault()
    x.menu(t.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
  }
  const dragStart = (e: DragEvent) => {
    if (selecting) return e.preventDefault()
    const el = e.currentTarget as HTMLElement
    e.dataTransfer!.setData('text/plain', code(t))
    e.dataTransfer!.effectAllowed = 'move'
    requestAnimationFrame(() => {
      el.classList.add('drag')
      x.drag(t)
    })
  }
  const dragEnd = (e: DragEvent) => {
    ;(e.currentTarget as HTMLElement).classList.remove('drag')
    x.drag(null)
  }
  const cls = 'card' + (selecting ? ' batching' : '') + (picked ? ' picked' : '') + (selecting && running ? ' locked' : '')
  return (
    <article
      class={cls}
      aria-label={`${code(t)} ${t.title}，${STATUS[t.status]}`}
      draggable={!selecting}
      data-id={t.id}
      onClick={selecting ? () => batch!.toggle(t) : undefined}
      onContextMenu={ctx}
      onDragStart={dragStart}
      onDragEnd={dragEnd}
    >
      <div class="card-t">
        <Prio p={t.priority} />
        <span class="num">
          <Hit text={code(t)} q={q} />
        </span>
        <span class="grow" />
        {selecting ? (
          <TriCheck
            state={picked ? 'all' : 'none'}
            disabled={running}
            label={running ? `${code(t)} 正在进行中，无法删除` : `选择 ${code(t)}`}
            title={running ? '进行中的任务无法删除，请先停止' : undefined}
            onClick={stop(() => batch!.toggle(t))}
          />
        ) : (
          <button class="ib sm" aria-label="更多操作" aria-haspopup="menu" onClick={stop((e) => x.menu(t.id, rectOf(e)))}>
            <Icon n="ellipsis" />
          </button>
        )}
      </div>
      <h3>
        <Hit text={t.title} q={q} />
      </h3>
      <div class="where">
        <span class="trunc">
          <Hit text={projectName(t)} q={q} />
        </span>
        <EnvTag name={envName} q={q} />
      </div>
      {t.status === 'running' && (
        <div class="live">
          <span class="pulse" />
          <span class="trunc">{r?.now}</span>
        </div>
      )}
      {t.status === 'pending' && (
        <div class={'ask' + (t.reason === 'failed' ? ' bad' : '')}>
          <b>{REASON[t.reason ?? 'review']}</b>
          <span>{plain(r?.ask ?? '')}</span>
        </div>
      )}
      <div class="card-f">
        <AgentMark id={a.id} name={a.name} />
        <span class="trunc">{a.name}</span>
        <span class="grow" />
        {t.status === 'todo' && <span class="time num">{since(t.updatedAt)}</span>}
        {t.status === 'running' && r && (
          <>
            <Spark v={spark(r.calls, env.now())} />
            <span class="time">
              <Elapsed from={r.startedAt} />
            </span>
          </>
        )}
        {t.status === 'pending' && <span class="time num">{since(t.updatedAt)}</span>}
        {t.status === 'done' && (
          <span class="time ok num">
            <Icon n="check" s />
            {since(t.doneAt)}
          </span>
        )}
      </div>
      <div class={'card-acts' + (selecting ? ' muted' : '')} aria-hidden={selecting ? 'true' : undefined}>
        <CardActions t={t} x={x} />
      </div>
    </article>
  )
}
const EMPTY_TEXT: Record<S, string> = { todo: '还没有待启动的任务', running: '没有正在执行的任务', pending: '没有需要你处理的事', done: '完成的任务会出现在这里' }

/** 渲染四列看板视图，支持拖拽流转与批量选择全选本列 */
export function Board({ list, f, x, dragging, batch }: { list: TaskView[]; f: Filter; x: Actions; dragging: TaskView | null; batch?: BatchState }) {
  const [over, setOver] = useState<S | null>(null)
  const selecting = !!batch?.on
  return (
    <div class="board">
      {STATUS_IDS.map((s) => {
        const items = list.filter((t) => t.status === s).sort(ORDER[s])
        const can = !selecting && !!dragging && x.canDrop(dragging, s)
        const cls = 'col' + (can && over === s ? ' over' : '') + (!selecting && dragging && !can && dragging.status !== s ? ' no' : '')
        const canSelectCol = selecting && s !== 'running' && items.length > 0
        return (
          <section
            class={cls}
            aria-label={STATUS[s]}
            key={s}
            onDragOver={(e) => {
              if (!can) return
              e.preventDefault()
              if (over !== s) setOver(s)
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(null)
              if (can && dragging) x.drop(dragging, s)
            }}
          >
            <header class="col-h">
              <Status s={s} idle={!items.length} />
              <h2>{STATUS[s]}</h2>
              <span class="cnt num">{items.length}</span>
              <span class="grow" />
              {canSelectCol && (
                <TriCheck
                  state={groupCheckState(items, batch!.selected)}
                  cls="col-all"
                  label={`全选${STATUS[s]}列`}
                  onClick={() => batch!.toggleGroup(items)}
                >
                  <span>全选本列</span>
                </TriCheck>
              )}
              {s === 'todo' && (
                <button class="ib sm" aria-label="新建任务" title="新建任务" onClick={() => x.modal({ type: 'new' })}>
                  <Icon n="plus" />
                </button>
              )}
            </header>
            <div class="col-b">
              {items.map((t) => (
                <Card key={t.id} t={t} q={f.q.trim()} x={x} batch={batch} />
              ))}
              {!items.length && <div class="empty">{x.filtered ? '没有符合条件的任务' : EMPTY_TEXT[s]}</div>}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/* ---------- 列表 ---------- */
/** 渲染分组列表视图，支持正常操作与批量选择模式 */
export function List({ list, f, x, batch }: { list: TaskView[]; f: Filter; x: Actions; batch?: BatchState }) {
  const q = f.q.trim()
  const selecting = !!batch?.on
  const row = (t: TaskView) => {
    const a = agentOf(t.agent, t.envId)
    const envName = envNameOf(t)
    const running = t.status === 'running'
    const picked = selecting && !running && batch!.selected.has(t.id)
    const cls = 'tr' + (selecting ? ' batching' : '') + (picked ? ' picked' : '') + (selecting && running ? ' locked' : '')
    return (
      <div
        class={cls}
        role="row"
        key={t.id}
        onClick={selecting ? () => batch!.toggle(t) : undefined}
        onContextMenu={(e) => {
          if (selecting) return
          e.preventDefault()
          x.menu(t.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
        }}
      >
        <div>
          {selecting && (
            <TriCheck
              state={picked ? 'all' : 'none'}
              disabled={running}
              label={running ? `${code(t)} 正在进行中，无法删除` : `选择 ${code(t)}`}
              title={running ? '进行中的任务无法删除，请先停止' : undefined}
              onClick={stop(() => batch!.toggle(t))}
            />
          )}
          <span class="id num">
            <Hit text={code(t)} q={q} />
          </span>
          <span class="ttl trunc">
            <Hit text={t.title} q={q} />
          </span>
        </div>
        <div class="dim">
          <span class="trunc">
            <Hit text={projectName(t)} q={q} />
          </span>
          <EnvTag name={envName} q={q} />
        </div>
        <div>
          <AgentMark id={a.id} name={a.name} />
          <span class="trunc">{a.name}</span>
        </div>
        <div>
          <Prio p={t.priority} />
          {PRIORITY[t.priority]}
        </div>
        <div class="dim num">{since(t.updatedAt)}</div>
        <div class={'end' + (selecting ? ' muted' : '')} aria-hidden={selecting ? 'true' : undefined}>
          {t.status === 'running' && t.run && (
            <span class="num" style={{ color: 'var(--run)' }}>
              <Elapsed from={t.run.startedAt} />
            </span>
          )}
          <CardActions t={t} x={x} compact />
          <button class="ib sm" aria-label="更多操作" onClick={stop((e) => x.menu(t.id, rectOf(e)))}>
            <Icon n="ellipsis" />
          </button>
        </div>
      </div>
    )
  }
  return (
    <div class="scroll">
      <div class="tbl" role="table">
        <div class="tr th" role="row">
          <div>任务</div>
          <div>项目</div>
          <div>Agent</div>
          <div>优先级</div>
          <div>更新时间</div>
          <div />
        </div>
        {(['pending', 'running', 'todo', 'done'] as const).map((s) => {
          const items = list.filter((t) => t.status === s).sort(ORDER[s])
          return items.length ? (
            <>
              <div class="gh">
                <Status s={s} />
                {STATUS[s]}
                <span class="num">{items.length}</span>
                {selecting && (
                  <>
                    <span class="grow" />
                    {s === 'running' ? (
                      <span class="batch-note">进行中不可删除</span>
                    ) : (
                      <TriCheck
                        state={groupCheckState(items, batch!.selected)}
                        cls="col-all"
                        label={`全选${STATUS[s]}分组`}
                        onClick={() => batch!.toggleGroup(items)}
                      >
                        <span>全选本组</span>
                      </TriCheck>
                    )}
                  </>
                )}
              </div>
              {items.map(row)}
            </>
          ) : null
        })}
        {!list.length && (
          <div class="empty" style={{ marginTop: '20px' }}>
            没有符合条件的任务
          </div>
        )}
      </div>
    </div>
  )
}

/* ---------- 时间线 ---------- */
const rangeOf = (t: TaskView): [string, string] => {
  const a = t.start ?? dayKey(t.run ? t.run.startedAt : t.createdAt)
  const b = t.due ?? dayKey(t.doneAt ?? env.now())
  return a <= b ? [a, b] : [b, a]
}
export function Timeline({ list, week, x }: { list: TaskView[]; week: string; x: Actions }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  const [from, to] = [days[0]!, days[6]!]
  const today = dayKey(env.now())
  const ti = days.indexOf(today)
  const pos = (env.now() - keyDay(today)) / DAY
  const rows = list
    .map((t) => ({ t, r: rangeOf(t) }))
    .filter(({ r }) => r[1] >= from && r[0] <= to)
    .sort((p, q) => p.r[0].localeCompare(q.r[0]) || p.t.no - q.t.no)
  return (
    <div class="scroll">
      <div class="tl">
        <div class="hd l">
          任务<span class="num">{rows.length} 项</span>
        </div>
        {days.map((d, i) => (
          <div class={'hd' + (d === today ? ' today' : '')}>
            <span>周{'一二三四五六日'[i]}</span>
            <b class="num">{+d.slice(8)}</b>
          </div>
        ))}
        {rows.map(({ t, r: [a, b] }) => {
          const i = a < from ? 0 : days.indexOf(a)
          const j = b > to ? 6 : days.indexOf(b)
          const ag = agentOf(t.agent)
          const text = t.status === 'pending' ? REASON[t.reason ?? 'review'] : t.status === 'running' ? t.run?.now : STATUS[t.status]
          const openDirect = () => (t.run?.hasSession || t.run?.hasTerminal ? x.terminal(t) : x.modal({ type: 'edit', id: t.id }))
          return (
            <div class="row" key={t.id} onClick={openDirect}>
              <div class="nm">
                <Status s={t.status} />
                <span class="trunc" style={{ fontWeight: 500 }}>
                  {t.title}
                </span>
              </div>
              <div class="track">
                {ti >= 0 && <span class="nowline" style={{ left: `${((ti + pos) / 7) * 100}%` }} />}
                <button
                  class={`brick ${t.status}${a < from ? ' cutl' : ''}${b > to ? ' cutr' : ''}`}
                  title={`${t.title}：${range(a, b)}`}
                  style={{ left: `calc(${(i / 7) * 100}% + 4px)`, width: `calc(${((j - i + 1) / 7) * 100}% - 8px)` }}
                >
                  <AgentMark id={ag.id} name={ag.name} />
                  <span class="trunc">{text}</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {!rows.length && (
        <div class="empty" style={{ marginTop: '20px' }}>
          这一周没有任务
        </div>
      )}
    </div>
  )
}
