// 筛选与任务操作菜单
import { useState } from 'preact/hooks'
import type { TaskView } from '../shared/types.ts'
import type { Actions, PopState } from './app.tsx'
import { agentOptions, Icon, MI, Pop, Prio, PRIORITIES, STATUS_IDS, STATUS } from './base.tsx'
import { db, onlineEnvs } from './env.ts'
import { blank, inputOf } from './forms.tsx'
import type { Filter } from './views.tsx'

interface FilterProps {
  f: Filter
  setF: (p: Partial<Filter>) => void
  p: PopState
  x: Actions
}
export function ProjectPop({ f, setF, p, all, x }: FilterProps & { all: TaskView[] }) {
  const [q, setQ] = useState('')
  const set = (project: string[]) => {
    setF({ project })
    x.closePop()
  }
  const k = q.trim().toLowerCase()
  const items = db.projects.filter((o) => (o.name + ' ' + (o.envName ?? '本机')).toLowerCase().includes(k))
  const remotes = onlineEnvs()
  const hasRemote = !k && remotes.length > 0 && items.some((o) => !!o.envId)
  const localItems = items.filter((o) => !o.envId)
  const accGroups: { key: string; title: string; icon: string; remote?: boolean; items: typeof items }[] = []
  if (hasRemote) {
    if (localItems.length) accGroups.push({ key: 'local', title: '本机', icon: 'monitor', items: localItems })
    for (const e of remotes) {
      const ep = items.filter((o) => o.envId === e.id)
      if (ep.length) accGroups.push({ key: 'env-' + e.id, title: e.name, icon: 'server', remote: true, items: ep })
    }
  }
  const [openKey, setOpenKey] = useState<string>(() => (hasRemote ? (accGroups[0]?.key ?? 'local') : ''))
  const row = (o: (typeof items)[number], showEnv = false) => {
    const cnt = all.filter((t) => t.projectId === o.id).length
    const on = f.project.includes(o.id)
    return (
      <MI key={o.id} sub={on ? 0 : showEnv ? (o.envName ?? '本机') : cnt} on={on} onClick={() => set([o.id])}>
        {o.name}
      </MI>
    )
  }
  return (
    <Pop anchor={p.anchor} width={300} label="项目筛选" onClose={x.closePop}>
      <div class="msearch">
        <Icon n="search" s />
        <input placeholder={hasRemote ? '搜索项目或在线环境' : '搜索项目'} aria-label="搜索项目" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      </div>
      {!k && (
        <MI icon="layers" on={!f.project.length} onClick={() => set([])}>
          全部项目
        </MI>
      )}
      {hasRemote ? (
        <>
          <div class="recent-sep" />
          {accGroups.map((g) => {
            const open = openKey === g.key
            const containsSel = !open && g.items.some((o) => f.project.includes(o.id))
            return (
              <div class={'acc-sec' + (open ? ' open' : '')} key={g.key}>
                <button type="button" class={'acc-hd' + (g.remote ? ' remote' : '')} aria-expanded={open} onClick={() => setOpenKey((cur) => (cur === g.key ? '' : g.key))}>
                  <span class="arr">
                    <Icon n="chevron-right" s />
                  </span>
                  <span class="env-ic">
                    <Icon n={g.icon} s />
                  </span>
                  <span class="trunc">{g.title}</span>
                  {containsSel && <span class="has-sel">当前已选</span>}
                  <span class="cnt num">{g.items.length}</span>
                </button>
                {open && <div class="acc-body">{g.items.map((o) => row(o))}</div>}
              </div>
            )
          })}
        </>
      ) : (
        items.map((o) => row(o, !!k && remotes.length > 0))
      )}
      {!items.length && <div class="mh">没有匹配的项目</div>}
    </Pop>
  )
}
export function AgentPop({ f, setF, p, x }: FilterProps) {
  const set = (agent: string[]) => {
    setF({ agent })
    x.closePop()
  }
  return (
    <Pop anchor={p.anchor} width={200} label="Agent 筛选" onClose={x.closePop}>
      <MI icon="bot" on={!f.agent.length} onClick={() => set([])}>
        全部 Agent
      </MI>
      {agentOptions(true).map((a) => (
        <MI key={a.id} mark={a.mark} on={f.agent.includes(a.id)} onClick={() => set([a.id])}>
          {a.name}
        </MI>
      ))}
    </Pop>
  )
}
function Group<T extends string>({ name, value, opts, onChange }: { name: string; value: T[]; opts: [T, string][]; onChange: (v: T[]) => void }) {
  return (
    <div class="fgroup">
      <p>{name}</p>
      <div class="opts">
        {opts.map(([id, n]) => (
          <button class="opt" aria-pressed={value.includes(id)} onClick={() => onChange(value.includes(id) ? value.filter((o) => o !== id) : [...value, id])}>
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}
const UPDATED: [number, string][] = [[0, '不限'], [1, '今天'], [7, '最近 7 天'], [30, '最近 30 天']]
/** 渲染统一筛选弹窗，整合项目、Agent、状态、优先级与更新时间筛选 */
export function FilterPop({ f, setF, p, all, x }: FilterProps & { all: TaskView[] }) {
  const [q, setQ] = useState('')
  const k = q.trim().toLowerCase()
  const items = db.projects.filter((o) => (o.name + ' ' + (o.envName ?? '本机')).toLowerCase().includes(k))
  const remotes = onlineEnvs()
  const toggleProject = (id: string) => setF({ project: f.project.includes(id) ? [] : [id] })
  const toggleAgent = (id: string) => setF({ agent: f.agent.includes(id) ? [] : [id] })
  return (
    <Pop anchor={p.anchor} align="end" width={332} label="筛选" onClose={x.closePop}>
      <div class="fgroup">
        <p>项目</p>
        {db.projects.length > 4 && (
          <div class="msearch fproj-search">
            <Icon n="search" s />
            <input placeholder={remotes.length ? '搜索项目或在线环境' : '搜索项目'} aria-label="搜索项目" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          </div>
        )}
        <div class="fproj-list">
          {!k && (
            <MI icon="layers" on={!f.project.length} onClick={() => setF({ project: [] })}>
              全部项目
            </MI>
          )}
          {items.map((o) => (
            <MI
              key={o.id}
              icon="folder"
              sub={f.project.includes(o.id) ? 0 : remotes.length > 0 ? (o.envName ?? '本机') : all.filter((t) => t.projectId === o.id).length}
              on={f.project.includes(o.id)}
              onClick={() => toggleProject(o.id)}
            >
              {o.name}
            </MI>
          ))}
          {!items.length && <div class="mh">没有匹配的项目</div>}
        </div>
      </div>
      <div class="sep" />
      <div class="fgroup">
        <p>Agent</p>
        <div class="opts">
          <button class="opt" aria-pressed={!f.agent.length} onClick={() => setF({ agent: [] })}>
            全部 Agent
          </button>
          {agentOptions(true).map((a) => (
            <button key={a.id} class="opt" aria-pressed={f.agent.includes(a.id)} onClick={() => toggleAgent(a.id)}>
              {a.name}
            </button>
          ))}
        </div>
      </div>
      <div class="sep" />
      <Group name="状态" value={f.status} opts={STATUS_IDS.map((s) => [s, STATUS[s]])} onChange={(status) => setF({ status })} />
      <Group name="优先级" value={f.priority} opts={PRIORITIES} onChange={(priority) => setF({ priority })} />
      <div class="fgroup">
        <p>更新时间</p>
        <div class="opts">
          {UPDATED.map(([n, l]) => (
            <button class="opt" aria-pressed={f.updated === n} onClick={() => setF({ updated: n })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div class="sep" />
      <div style={{ display: 'flex', padding: '3px 4px' }}>
        <button class="btn ghost sm" onClick={() => setF({ project: [], agent: [], status: [], priority: [], updated: 0 })}>
          清除筛选
        </button>
        <span class="grow" />
        <button class="btn sm" onClick={x.closePop}>
          完成
        </button>
      </div>
    </Pop>
  )
}
export const PrioPop = ({ t, p, x }: { t: TaskView; p: PopState; x: Actions }) => (
  <Pop anchor={p.anchor} width={168} align="end" label="设置优先级" onClose={x.closePop}>
    <div class="mh">设置优先级</div>
    {PRIORITIES.map(([id, n]) => (
      <MI
        key={id}
        mark={<Prio p={id} />}
        on={t.priority === id}
        onClick={() => {
          x.patch(t, { priority: id })
          x.closePop()
        }}
      >
        {n}
      </MI>
    ))}
  </Pop>
)
export function TaskMenu({ t, p, x }: { t: TaskView; p: PopState; x: Actions }) {
  const s = t.status
  const r = t.run
  const reachable = !!(r?.hasSession || r?.hasTerminal)
  const ask = (type: 'edit' | 'run' | 'reject' | 'stop' | 'move' | 'restore') => () => x.modal({ type, id: t.id })
  /** 打开当前任务的删除确认弹窗，不限制任务状态 */
  const askDelete = () => {
    x.modal({ type: 'delete', ids: [t.id] })
  }
  const copy = () => {
    const { id: _, start: _s, due: _d, ...rest } = inputOf(t)
    // 原工作区已经移除时改用默认位置
    const place = db.workspaces.some((w) => w.id === t.workspaceId) ? {} : { projectId: blank().projectId, workspaceId: blank().workspaceId }
    x.modal({ type: 'new', init: { ...rest, ...place, accept: t.accept.map((c) => ({ ...c, done: false })) } })
  }
  return (
    <Pop anchor={p.anchor} width={196} align="end" label="任务操作" onClose={x.closePop}>
      <MI icon="pencil" onClick={ask('edit')}>
        编辑任务
      </MI>
      <MI icon="copy" onClick={copy}>
        复制任务
      </MI>
      <MI icon="sliders-horizontal" onClick={() => x.pop({ type: 'priority', id: t.id, anchor: p.anchor })}>
        设置优先级
      </MI>
      <div class="sep" />
      {s === 'todo' && (
        <MI icon="play" onClick={ask('run')}>
          执行任务
        </MI>
      )}
      {s === 'running' && (
        <MI icon="square" onClick={ask('stop')}>
          停止执行
        </MI>
      )}
      {s === 'pending' && (t.reason === 'question' || t.reason === 'review') && reachable && (
        <MI icon="message-square" onClick={ask('reject')}>
          退回修改
        </MI>
      )}
      {s === 'pending' && (
        <>
          <MI icon="rotate-ccw" onClick={ask('run')}>
            重新执行
          </MI>
          <MI icon="check" onClick={() => x.accept(t)}>
            标记完成
          </MI>
        </>
      )}
      {s === 'done' && !t.archivedAt && (
        <>
          <MI icon="rotate-ccw" onClick={() => x.reopen(t)}>
            重新打开
          </MI>
          <MI icon="archive" onClick={ask('move')}>
            移入归档
          </MI>
        </>
      )}
      {reachable && (
        <MI icon="arrow-up-right" onClick={() => x.terminal(t)}>
          {r?.chat ? '打开会话' : '打开终端'}
        </MI>
      )}
      {t.archivedAt && (
        <MI icon="archive-restore" onClick={ask('restore')}>
          恢复到看板
        </MI>
      )}
      <div class="sep" />
      <MI icon="trash-2" danger onClick={askDelete}>
        删除任务
      </MI>
    </Pop>
  )
}
