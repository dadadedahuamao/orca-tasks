// 看板、列表、时间线
import { useState } from 'preact/hooks'
import type { Priority, Status as S, TaskView } from '../shared/types.ts'
import { addDays, ago, code, DAY, dayKey, keyDay, plain, range, spark } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { AgentMark, Elapsed, EnvTag, Hit, Icon, Prio, PRIORITY, REASON, rectOf, Spark, Status, STATUS, STATUS_IDS } from './base.tsx'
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

/* ---------- 看板 ---------- */
function Card({ t, q, sel, x }: { t: TaskView; q: string; sel: boolean; x: Actions }) {
  const r = t.run
  const a = agentOf(t.agent, t.envId)
  const envName = envNameOf(t)
  const key = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    x.open(t.id)
  }
  const ctx = (e: MouseEvent) => {
    e.preventDefault()
    x.menu(t.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
  }
  const dragStart = (e: DragEvent) => {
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
  return (
    <article
      class={'card' + (sel ? ' sel' : '')}
      tabIndex={0}
      role="button"
      aria-label={`${code(t)} ${t.title}，${STATUS[t.status]}`}
      draggable
      data-id={t.id}
      onClick={() => x.open(t.id)}
      onKeyDown={key}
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
        <button class="ib sm" aria-label="更多操作" aria-haspopup="menu" onClick={stop((e) => x.menu(t.id, rectOf(e)))}>
          <Icon n="ellipsis" />
        </button>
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
        {t.status === 'todo' && (
          <button class="btn sm" onClick={stop(() => x.modal({ type: 'run', id: t.id }))}>
            <Icon n="play" />
            执行
          </button>
        )}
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
    </article>
  )
}
const EMPTY_TEXT: Record<S, string> = { todo: '还没有待启动的任务', running: '没有正在执行的任务', pending: '没有需要你处理的事', done: '完成的任务会出现在这里' }

export function Board({ list, f, sel, x, dragging }: { list: TaskView[]; f: Filter; sel: string | null; x: Actions; dragging: TaskView | null }) {
  const [over, setOver] = useState<S | null>(null)
  return (
    <div class="board">
      {STATUS_IDS.map((s) => {
        const items = list.filter((t) => t.status === s).sort(ORDER[s])
        const can = !!dragging && x.canDrop(dragging, s)
        const cls = 'col' + (can && over === s ? ' over' : '') + (dragging && !can && dragging.status !== s ? ' no' : '')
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
              {s === 'todo' && (
                <button class="ib sm" aria-label="新建任务" title="新建任务" onClick={() => x.modal({ type: 'new' })}>
                  <Icon n="plus" />
                </button>
              )}
            </header>
            <div class="col-b">
              {items.map((t) => (
                <Card key={t.id} t={t} q={f.q.trim()} sel={sel === t.id} x={x} />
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
export function List({ list, f, x }: { list: TaskView[]; f: Filter; x: Actions }) {
  const q = f.q.trim()
  const row = (t: TaskView) => {
    const a = agentOf(t.agent, t.envId)
    const envName = envNameOf(t)
    return (
      <div class="tr" role="row" tabIndex={0} key={t.id} onClick={() => x.open(t.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && x.open(t.id)}>
        <div>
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
        <div class="end">
          {t.status === 'running' && t.run && (
            <span class="num" style={{ color: 'var(--run)' }}>
              <Elapsed from={t.run.startedAt} />
            </span>
          )}
          {t.status === 'todo' && (
            <button class="btn sm" onClick={stop(() => x.modal({ type: 'run', id: t.id }))}>
              <Icon n="play" />
              执行
            </button>
          )}
          {t.status === 'pending' && (
            <button class="btn sm" onClick={stop(() => x.open(t.id))}>
              处理
            </button>
          )}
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
          return (
            <div class="row" key={t.id} onClick={() => x.open(t.id)}>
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
