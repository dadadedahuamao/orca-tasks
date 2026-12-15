// 任务表单与对话框
import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TaskDetail, TaskInput, TaskView } from '../shared/types.ts'
import { addDays, code, dayKey, md, monday, pad, range } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { agentChoices, type Anchor, AgentMark, Check, choiceOf, choose, Icon, Modal, Picker, Pop, Portal, Prio, PRIORITIES, projectOptions, rectOf } from './base.tsx'
import { Talk, Term } from './drawer.tsx'
import { agentLabel, agentOf, db, defaultAgent, defaultModel, defaultProject, env, placeOf, projectName, wsIn, wsLabel, wsOf } from './env.ts'

/** 表单内容，line 是还没有按回车确认的验收标准 */
export type Draft = TaskInput & { line?: string }

/* ---------- 日历 ---------- */
function Calendar({ start, due, onChange, onClear }: { start?: string | null; due?: string | null; onChange: (a: string, b: string) => void; onClear: () => void }) {
  const [m, setM] = useState((start ?? dayKey(env.now())).slice(0, 7))
  const [half, setHalf] = useState<string | null>(null)
  const first = monday(m + '-01')
  const a = half ?? start
  const z = half ?? due ?? start
  const shift = (n: number) => {
    const [y, k] = m.split('-').map(Number) as [number, number]
    const d = new Date(y, k - 1 + n, 1)
    setM(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`)
  }
  const pick = (d: string) => {
    if (!half) return setHalf(d)
    setHalf(null)
    onChange(half <= d ? half : d, half <= d ? d : half)
  }
  const cls = (d: string) => [d.slice(0, 7) !== m && 'out', a && z && d > a && d < z && 'in', d === a && 'a', d === z && 'z'].filter(Boolean).join(' ')
  return (
    <div class="cal">
      <div class="cal-h">
        <span class="grow num">
          {+m.slice(0, 4)} 年 {+m.slice(5)} 月
        </span>
        <button type="button" class="ib sm" aria-label="上个月" onClick={() => shift(-1)}>
          <Icon n="chevron-left" />
        </button>
        <button type="button" class="ib sm" aria-label="下个月" onClick={() => shift(1)}>
          <Icon n="chevron-right" />
        </button>
      </div>
      <div class="cal-g">
        {[...'一二三四五六日'].map((c) => (
          <span>{c}</span>
        ))}
        {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((d) => (
          <button type="button" class={cls(d)} aria-label={md(d)} onClick={() => pick(d)}>
            {+d.slice(8)}
          </button>
        ))}
      </div>
      <div class="cal-f">
        <span class="grow">{half ? '再选截止日期' : start ? range(start, due ?? start) : '先选开始日期'}</span>
        <button type="button" class="btn ghost sm" onClick={onClear}>
          清除
        </button>
      </div>
    </div>
  )
}

/* ---------- 新建与编辑 ---------- */
const grow = (el: HTMLElement) => {
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}
export const blank = (): Draft => {
  const projectId = defaultProject()
  const agent = defaultAgent()
  return { title: '', desc: '', accept: [], projectId, workspaceId: wsIn(projectId), agent, model: defaultModel(agent), priority: 'normal', worktree: false }
}
export const inputOf = (t: TaskView): Draft => ({
  id: t.id, title: t.title, desc: t.desc, accept: t.accept, projectId: t.projectId, workspaceId: t.workspaceId, agent: t.agent, model: t.model, priority: t.priority, worktree: t.worktree, start: t.start, due: t.due
})

export function TaskForm({ t, init, schedule, x }: { t?: TaskView; init?: Partial<Draft>; schedule?: boolean; x: Actions }) {
  const edit = !!t
  const [v, set] = useState<Draft>(() => ({ ...(t ? inputOf(t) : blank()), ...init }))
  const [bad, setBad] = useState(false)
  const [cal, setCal] = useState<Anchor | null>(null)
  const title = useRef<HTMLInputElement>(null)
  const desc = useRef<HTMLTextAreaElement>(null)
  const calBtn = useRef<HTMLButtonElement>(null)
  const line = v.line ?? ''
  const up = (p: Partial<Draft>) => set((o) => ({ ...o, ...p }))
  useLayoutEffect(() => grow(desc.current!), [])
  useEffect(() => {
    if (schedule) setCal(calBtn.current!.getBoundingClientRect())
  }, [])
  // 切到其他标签页时页面会被销毁，表单内容随时交给后台暂存
  useEffect(() => x.draft(v), [v])
  const locked = edit && t.status !== 'todo'
  const git = db.projects.find((p) => p.id === v.projectId)?.git ?? true
  const withLine = () => (line.trim() ? [...v.accept, { text: line.trim(), done: false }] : v.accept)
  const submit = (run: boolean) => {
    if (!v.title.trim()) {
      setBad(true)
      title.current!.focus()
      return
    }
    const { line: _, ...rest } = v
    x.save({ ...rest, title: v.title.trim(), accept: withLine(), worktree: v.worktree && git, run })
  }
  const foot = edit ? (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy} onClick={() => submit(false)}>
        保存修改
      </button>
    </>
  ) : (
    <>
      {git && (
        <Check on={v.worktree} onClick={() => up({ worktree: !v.worktree })}>
          在独立工作树中执行
        </Check>
      )}
      <span class="grow" />
      <button class="btn" disabled={x.busy} onClick={() => submit(false)}>
        仅创建
      </button>
      <button class="btn primary" disabled={x.busy} onClick={() => submit(true)}>
        <Icon n="play" s />
        {x.busy ? '正在启动' : '创建并执行'}
      </button>
    </>
  )
  const spaces = db.workspaces.filter((w) => w.projectId === v.projectId).map((w) => ({ id: w.id, name: wsLabel(w), icon: 'git-branch' }))
  // 已开始的任务不能改执行位置，原工作区被移除后仍要能看到名称
  const keep = <T extends { id: string }>(list: T[], id: string, extra: T) => (t && !list.some((o) => o.id === id) && id === extra.id ? [...list, extra] : list)
  const projects = t ? keep(projectOptions(), v.projectId, { id: t.projectId, name: t.projectName, icon: 'folder' }) : projectOptions()
  const workspaces = t ? keep(spaces, v.workspaceId, { id: t.workspaceId, name: placeOf(t), icon: 'git-branch' }) : spaces
  return (
    <Modal title={edit ? '编辑任务' : '新建任务'} width={600} onClose={x.closeModal} foot={foot}>
      <input
        class="bare t"
        ref={title}
        placeholder="要完成什么？"
        aria-label="任务名称"
        maxLength={120}
        value={v.title}
        onInput={(e) => {
          setBad(false)
          up({ title: e.currentTarget.value })
        }}
      />
      {bad && (
        <p class="err" role="alert">
          请填写任务名称
        </p>
      )}
      <textarea
        class="bare d"
        ref={desc}
        rows={1}
        placeholder="补充背景、范围和限制，这些内容会一起发给 Agent"
        aria-label="任务描述"
        value={v.desc}
        onInput={(e) => {
          grow(e.currentTarget)
          up({ desc: e.currentTarget.value })
        }}
      />
      <div class="g2">
        <div class="fld">
          <span class="lb">项目</span>
          <Picker label="项目" disabled={locked} value={v.projectId} onChange={(id) => up({ projectId: id, workspaceId: wsIn(id) })} options={projects} />
        </div>
        <div class="fld">
          <span class="lb">工作区</span>
          <Picker label="工作区" disabled={locked} value={v.workspaceId} onChange={(id) => up({ workspaceId: id })} options={workspaces} />
        </div>
        <div class="fld">
          <span class="lb">Agent</span>
          <Picker label="Agent" disabled={locked && !agentOf(v.agent).models} value={choiceOf(v)} onChange={(id) => up(choose(id))} options={keep(agentChoices(locked ? v.agent : undefined), choiceOf(v), { id: choiceOf(v), name: agentLabel(v), mark: <AgentMark id={v.agent} name={v.agent} /> })} />
        </div>
        <div class="fld">
          <span class="lb">优先级</span>
          <Picker label="优先级" value={v.priority} onChange={(id) => up({ priority: id })} options={PRIORITIES.map(([id, name]) => ({ id, name, mark: <Prio p={id} /> }))} />
        </div>
      </div>
      <div class="acc">
        <div class="sec-h">
          <span class="grow">验收标准</span>
          <button type="button" class="btn ghost sm" ref={calBtn} onClick={(e) => setCal(rectOf(e))}>
            <Icon n="calendar" />
            {v.start ? range(v.start, v.due ?? v.start) : '设置排期'}
          </button>
        </div>
        <ul>
          {v.accept.map((c, i) => (
            <li>
              <Icon n="circle-check" s />
              <span class="grow">{c.text}</span>
              <button type="button" class="ib sm" aria-label={'删除：' + c.text} onClick={() => up({ accept: v.accept.filter((_, k) => k !== i) })}>
                <Icon n="x" />
              </button>
            </li>
          ))}
          <li>
            <Icon n="plus" s />
            <input
              class="bare"
              placeholder="添加一条，按回车确认"
              aria-label="添加验收标准"
              value={line}
              onInput={(e) => up({ line: e.currentTarget.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.isComposing) return
                e.preventDefault()
                up({ accept: withLine(), line: '' })
              }}
            />
          </li>
        </ul>
      </div>
      {cal && (
        <Portal>
          <Pop anchor={cal} align="end" label="设置排期" onClose={() => setCal(null)}>
            <Calendar
              start={v.start}
              due={v.due}
              onChange={(start, due) => up({ start, due })}
              onClear={() => {
                up({ start: null, due: null })
                setCal(null)
              }}
            />
          </Pop>
        </Portal>
      )}
    </Modal>
  )
}

/* ---------- 执行确认 ---------- */
const KV = ({ name, children }: { name: string; children: ComponentChildren }) => (
  <div class="kv">
    <span>{name}</span>
    <div>{children}</div>
  </div>
)
export function RunModal({ t, all, x }: { t: TaskView; all: TaskView[]; x: Actions }) {
  const w = wsOf(t)
  const git = db.projects.find((p) => p.id === t.projectId)?.git ?? false
  const [mode, setMode] = useState<'here' | 'new'>(t.worktree && git ? 'new' : 'here')
  const [focus, setFocus] = useState(false)
  const a = agentOf(t.agent)
  const here = mode === 'here'
  const busy = here && w ? all.filter((o) => o.id !== t.id && o.status === 'running' && o.path === w.path).length : 0
  const warn = !w
    ? '原来的工作区已经不存在。请把任务放在「未开始」，再编辑任务选择新的工作区。'
    : !a.installed
      ? `没有在这台电脑上找到 ${a.name}。如果还没有安装，请先安装并登录。`
      : busy
        ? `这个工作区已有 ${busy} 个任务在执行，同时修改容易互相覆盖，建议新建工作树。`
        : t.status === 'pending' && t.run?.chat
          ? '重新执行会从头开始一次新的会话，原来的会话仍然保留。'
          : t.status === 'pending' && t.run?.hasTerminal
            ? '重新执行会关闭原来的终端，并从头开始一次新的会话。'
            : ''
  const foot = (
    <>
      <Check on={focus} onClick={() => setFocus(!focus)}>
        启动后打开会话
      </Check>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy || !w} onClick={() => x.run(t, mode, focus)}>
        <Icon n="play" s />
        {x.busy ? '正在启动' : '开始执行'}
      </button>
    </>
  )
  return (
    <Modal title="执行任务" width={480} onClose={x.closeModal} foot={foot}>
      <p style={{ color: 'var(--ink)', fontWeight: 600 }}>{t.title}</p>
      <div class="target">
        <KV name="项目">
          <Icon n="folder" s />
          <span class="trunc">{projectName(t)}</span>
        </KV>
        <KV name={here ? '分支' : '基于分支'}>
          <Icon n="git-branch" s />
          <span class="trunc">{w ? w.branch || '不是 Git 仓库' : '工作区已移除'}</span>
        </KV>
        <KV name="目录">
          <span class="mono trunc">{here ? (w?.path ?? t.path) : '由 Orca 创建新的工作树目录'}</span>
        </KV>
        <KV name="Agent">
          <AgentMark id={a.id} name={a.name} />
          <span class="trunc">{agentLabel(t)}</span>
        </KV>
      </div>
      <div class="radio" role="radiogroup" aria-label="执行位置">
        <button role="radio" aria-checked={here} onClick={() => setMode('here')}>
          <b>当前工作区</b>
          <span>直接在这份代码上修改</span>
        </button>
        <button role="radio" aria-checked={!here} disabled={!git} onClick={() => setMode('new')}>
          <b>新建工作树</b>
          <span>{git ? '使用单独的分支，互不影响' : '这个项目不是 Git 仓库'}</span>
        </button>
      </div>
      {warn && (
        <div class="warn" role="status">
          <Icon n="circle-alert" s />
          <span>{warn}</span>
        </div>
      )}
    </Modal>
  )
}

/* ---------- 其他对话框 ---------- */
export type ConfirmType = 'stop' | 'move' | 'restore' | 'delete'
export const CONFIRM: Record<ConfirmType, { title: string; text: string; ok: string; cls: string }> = {
  stop: { title: '停止执行', text: '会关闭这个任务的终端并中断 Agent。已经写入的文件改动会保留，任务移到「待处理」等你检查。', ok: '停止执行', cls: 'danger-fill' },
  move: { title: '移入归档', text: '任务会从看板隐藏，执行记录和会话关联都会保留，随时可以恢复。', ok: '移入归档', cls: 'primary' },
  restore: { title: '恢复任务', text: '任务会重新显示在「已完成」列，保留原来的执行记录。', ok: '恢复到看板', cls: 'primary' },
  delete: { title: '删除任务', text: '任务和它的执行记录会被永久删除，无法恢复。项目文件、工作树和原有会话不受影响。', ok: '删除任务', cls: 'danger-fill' }
}
const STOP_CHAT = '会让 Agent 停下当前工作，会话仍然保留。已经写入的文件改动不会撤回，任务移到「待处理」等你检查。'
export function Confirm({ type, t, x }: { type: ConfirmType; t: TaskView; x: Actions }) {
  const c = CONFIRM[type]
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class={'btn ' + c.cls} disabled={x.busy} onClick={() => x.sure(type, t)}>
        {c.ok}
      </button>
    </>
  )
  return (
    <Modal title={c.title} width={420} onClose={x.closeModal} foot={foot}>
      <p style={{ color: 'var(--ink)', fontWeight: 600, marginBottom: '4px' }}>{t.title}</p>
      <p>
        {type === 'delete' && t.status === 'running' ? '正在执行的 Agent 不会停止，需要时请先停止执行。' : ''}
        {type === 'stop' && t.run?.chat ? STOP_CHAT : c.text}
      </p>
    </Modal>
  )
}
export function Reject({ t, text = '', x }: { t: TaskView; text?: string; x: Actions }) {
  const [v, set] = useState(text)
  const [bad, setBad] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => x.draft(v), [v])
  const go = () => {
    if (v.trim()) return x.reply(t, v.trim())
    setBad(true)
    ref.current!.focus()
  }
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy} onClick={go}>
        <Icon n="send" s />
        {x.busy ? '正在发送' : `发送给 ${agentOf(t.agent).name}`}
      </button>
    </>
  )
  return (
    <Modal title="退回修改" width={480} onClose={x.closeModal} foot={foot}>
      <p style={{ marginBottom: '12px' }}>意见会发送到原来的会话，Agent 收到后继续处理。</p>
      <textarea
        ref={ref}
        class={'inp' + (bad ? ' bad' : '')}
        rows={5}
        aria-label="修改意见"
        placeholder="说明哪里需要调整"
        value={v}
        onInput={(e) => {
          setBad(false)
          set(e.currentTarget.value)
        }}
      />
      {bad && (
        <p class="err" role="alert">
          请填写修改意见
        </p>
      )}
    </Modal>
  )
}
/** 与 Agent 的完整对话，直接在看板里阅读和回复 */
export function ChatModal({ t, d, x }: { t: TaskView; d: TaskDetail | null; x: Actions }) {
  const [v, set] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const name = agentOf(t.agent).name
  const live = t.status === 'running'
  // Orca 没有提供处理授权请求的接口
  const held = t.reason === 'permission'
  const send = async () => {
    const text = v.trim()
    if (!text || x.busy || !(await x.send(t, text))) return
    set('')
    if (ref.current) ref.current.style.height = 'auto'
  }
  const foot = held ? (
    <>
      <span class="grow dim">{name} 在等你确认一项请求，需要在 Orca 的会话里处理。</span>
      <button class="btn primary" disabled={x.busy} onClick={() => x.terminal(t)}>
        <Icon n="arrow-up-right" s />去 Orca 处理
      </button>
    </>
  ) : t.archivedAt ? undefined : (
    <div class="composer">
      <textarea
        ref={ref}
        class="bare"
        rows={1}
        aria-label={`发送给 ${name}`}
        placeholder={live ? '补充要求，Agent 会立即看到' : t.status === 'done' ? '继续对话，任务会回到「进行中」' : `回复 ${name}，按 Shift + Enter 换行`}
        value={v}
        onInput={(e) => {
          grow(e.currentTarget)
          set(e.currentTarget.value)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
          e.preventDefault()
          void send()
        }}
      />
      <button class="btn primary" aria-label="发送" title="发送" disabled={x.busy || !v.trim()} onClick={send}>
        <Icon n="send" s />
      </button>
    </div>
  )
  const tools = (
    <button class="btn ghost sm" disabled={x.busy} title={`会话标签名为「${code(t)} ${t.title}」`} onClick={() => x.terminal(t)}>
      <Icon n="arrow-up-right" s />在 Orca 中查看
    </button>
  )
  return (
    <Modal cls="chat" title={`${name} 的会话`} sub={`${code(t)} ${t.title}`} tools={held ? undefined : tools} width={760} onClose={x.closeModal} foot={foot}>
      <Talk items={d?.messages ?? []} live={live} />
    </Modal>
  )
}
export function TermModal({ t, d, x }: { t: TaskView; d: TaskDetail | null; x: Actions }) {
  const live = t.status === 'running'
  const foot = (
    <>
      <span class="grow dim">{live ? '每 2 秒更新一次' : '会话已暂停，等待输入'}</span>
      <button class="btn" onClick={x.closeModal}>
        关闭
      </button>
      <button class="btn primary" disabled={x.busy} onClick={() => x.terminal(t)}>
        <Icon n="arrow-up-right" s />
        切换到终端
      </button>
    </>
  )
  return (
    <Modal title={`${agentOf(t.agent).name} 的终端`} width={680} onClose={x.closeModal} foot={foot}>
      <p style={{ marginBottom: '12px' }}>
        {projectName(t)}，{placeOf(t)}
      </p>
      <Term text={d?.term || `${code(t)} 还没有终端输出`} live={live} />
    </Modal>
  )
}
const DAYS = [
  { id: 3, name: '完成 3 天后' },
  { id: 7, name: '完成 7 天后' },
  { id: 30, name: '完成 30 天后' },
  { id: 0, name: '从不自动归档' }
]
export function Policy({ x }: { x: Actions }) {
  const [v, set] = useState(db.settings.autoArchiveDays)
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy} onClick={() => x.policy(v)}>
        保存设置
      </button>
    </>
  )
  return (
    <Modal title="归档设置" width={420} onClose={x.closeModal} foot={foot}>
      <div class="fld">
        <span class="lb">自动归档已完成的任务</span>
        <Picker label="自动归档" value={v} onChange={set} options={DAYS} />
      </div>
      <p style={{ marginTop: '12px' }}>归档后从看板隐藏，任务详情和会话关联都会保留，随时可以恢复。</p>
    </Modal>
  )
}
