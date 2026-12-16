// 任务表单与对话框
import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Check as Criterion, TaskDetail, TaskInput, TaskView } from '../shared/types.ts'
import { addDays, code, dayKey, md, monday, pad, range } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { AgentMark, AgentModelPicker, type Anchor, Check, EnvTag, Icon, Modal, Picker, Pop, Portal, Prio, PRIORITIES, ProjectPicker, rectOf } from './base.tsx'
import { Talk, Term } from './drawer.tsx'
import { PIC_MAX, PicButton, Pics, pasted, upload } from './images.tsx'
import { agentLabel, agentOf, agentsOf, alignAgent, db, defaultAgent, defaultEffort, defaultModel, defaultProject, env, envNameOf, envOfProject, placeOf, projectName, wsIn, wsLabel, wsOf } from './env.ts'

/** 表单内容，line 是还没有按回车确认的验收标准 */
export type Draft = TaskInput & { line?: Criterion }
/** 编辑中的验收标准，k 只用来区分各行 */
type Line = Criterion & { k: number }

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
  const envId = envOfProject(projectId)
  const agent = defaultAgent(envId)
  const model = defaultModel(agent, envId)
  return { title: '', desc: '', accept: [], projectId, workspaceId: wsIn(projectId), agent, model, effort: defaultEffort(agent, model, envId), priority: 'normal', worktree: false }
}
export const inputOf = (t: TaskView): Draft => ({
  id: t.id, title: t.title, desc: t.desc, images: t.images, accept: t.accept, projectId: t.projectId, workspaceId: t.workspaceId, agent: t.agent, model: t.model, effort: t.effort, priority: t.priority, worktree: t.worktree, start: t.start, due: t.due
})

let lastKey = 0
const line = (c: Criterion = { text: '', done: false }): Line => ({ ...c, k: ++lastKey })
interface RowProps {
  c: Line
  busy?: number
  last: boolean
  onText: (v: string) => void
  onFiles: (l: File[]) => void
  onDrop: (id: string) => void
  onEnter: (e: { currentTarget: HTMLElement }) => void
  onRemove: () => void
}
/** 一条验收标准，文字可以直接修改，图片跟在文字下面。最后一行用来添加 */
const AcceptRow = ({ c, busy, last, onText, onFiles, onDrop, onEnter, onRemove }: RowProps) => (
  <li
    onPaste={(e) => {
      const files = pasted(e)
      if (files.length) onFiles(files)
    }}
  >
    <Icon n={last ? 'plus' : 'circle-check'} s />
    <div class="grow">
      <textarea
        class="bare"
        rows={1}
        maxLength={300}
        placeholder={last ? '添加一条，按回车确认' : '验收内容'}
        aria-label={last ? '添加验收标准' : '验收标准'}
        value={c.text}
        onInput={(e) => onText(e.currentTarget.value.replace(/\n/g, ' '))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.isComposing) return
          e.preventDefault()
          onEnter(e)
        }}
      />
      <Pics list={c.images} cls="sm" busy={busy} onRemove={onDrop} />
    </div>
    <PicButton cls="ib sm" label="添加图片" onFiles={onFiles} />
    {!last && (
      <button type="button" class="ib sm" aria-label={'删除：' + c.text} title="删除" onClick={onRemove}>
        <Icon n="x" />
      </button>
    )}
  </li>
)

export function TaskForm({ t, init, schedule, x }: { t?: TaskView; init?: Partial<Draft>; schedule?: boolean; x: Actions }) {
  const edit = !!t
  const [v, set] = useState(() => {
    const d: Draft = { ...(t ? inputOf(t) : blank()), ...init }
    return { ...d, accept: d.accept.map(line), line: line(d.line) }
  })
  /** 各处正在处理的图片张数 */
  const [busy, setBusy] = useState<Record<string, number>>({})
  const [bad, setBad] = useState(false)
  const [cal, setCal] = useState<Anchor | null>(null)
  const title = useRef<HTMLInputElement>(null)
  const desc = useRef<HTMLTextAreaElement>(null)
  const calBtn = useRef<HTMLButtonElement>(null)
  const up = (p: Partial<typeof v>) => set((o) => ({ ...o, ...p }))
  /** 修改一条验收标准。图片处理期间这一条可能已经从输入行移进列表，所以按编号找 */
  const row = (k: number, fn: (c: Line) => Partial<Line>) => {
    const edit = (c: Line) => (c.k === k ? { ...c, ...fn(c) } : c)
    set((o) => ({ ...o, line: edit(o.line), accept: o.accept.map(edit) }))
  }
  const pics = (k: number | 'desc', fn: (l: string[]) => string[]) =>
    k === 'desc' ? set((o) => ({ ...o, images: fn(o.images ?? []) })) : row(k, (c) => ({ images: fn(c.images ?? []) }))
  const attach = async (k: number | 'desc', files: File[], list: string[] = []) => {
    const max = k === 'desc' ? PIC_MAX.desc : PIC_MAX.check
    const room = Math.max(0, max - list.length - (busy[k] ?? 0))
    if (files.length > room) x.warn(k === 'desc' ? `任务描述最多放 ${max} 张图片` : `每条验收标准最多放 ${max} 张图片`)
    const count = (n: number) => setBusy((o) => ({ ...o, [k]: (o[k] ?? 0) + n }))
    count(Math.min(files.length, room))
    for (const f of files.slice(0, room)) {
      try {
        const id = await upload(f)
        pics(k, (l) => [...l, id])
      } catch {
        x.warn('这张图片没有添加成功，请重试或换一张')
      }
      count(-1)
    }
  }
  useLayoutEffect(() => grow(desc.current!), [])
  useEffect(() => {
    if (schedule) setCal(calBtn.current!.getBoundingClientRect())
  }, [])
  // 切到其他标签页时页面会被销毁，表单内容随时交给后台暂存
  useEffect(() => x.draft(v), [v])
  const locked = edit && t.status !== 'todo'
  const git = db.projects.find((p) => p.id === v.projectId)?.git ?? true
  const waiting = x.busy || Object.values(busy).some(Boolean)
  const withLine = () => (v.line.text.trim() || v.line.images?.length ? [...v.accept, v.line] : v.accept)
  const descPics = (v.images?.length ?? 0) + (busy.desc ?? 0)
  const hasPics = descPics > 0 || withLine().some((c) => c.images?.length)
  const remote = db.workspaces.find((w) => w.id === v.workspaceId)?.local === false
  const submit = (run: boolean) => {
    if (!v.title.trim()) {
      setBad(true)
      title.current!.focus()
      return
    }
    const { line: _, ...rest } = v
    x.save({ ...rest, title: v.title.trim(), accept: withLine().map(({ k: _, ...c }) => c), worktree: v.worktree && git, run })
  }
  const foot = edit ? (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={waiting} onClick={() => submit(false)}>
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
      <button class="btn" disabled={waiting} onClick={() => submit(false)}>
        仅创建
      </button>
      <button class="btn primary" disabled={waiting} onClick={() => submit(true)}>
        <Icon n="play" s />
        {x.busy ? '正在启动' : '创建并执行'}
      </button>
    </>
  )
  const spaces = db.workspaces.filter((w) => w.projectId === v.projectId).map((w) => ({ id: w.id, name: wsLabel(w), icon: 'git-branch' }))
  // 已开始的任务不能改执行位置，原工作区被移除后仍要能看到名称
  const keep = <T extends { id: string }>(list: T[], id: string, extra: T) => (t && !list.some((o) => o.id === id) && id === extra.id ? [...list, extra] : list)
  const projects = t ? keep(db.projects, v.projectId, { id: t.projectId, name: t.projectName, envId: t.envId, envName: t.envName, git: false, local: !t.envId }) : db.projects
  const workspaces = t ? keep(spaces, v.workspaceId, { id: t.workspaceId, name: placeOf(t), icon: 'git-branch' }) : spaces
  const curProj = projects.find((p) => p.id === v.projectId)
  const curEnvId = curProj?.envId ?? (t && v.projectId === t.projectId ? t.envId : undefined)
  const curEnvName = curProj?.envName ?? (t && v.projectId === t.projectId ? t.envName : undefined)
  const installedCount = agentsOf(curEnvId).filter((a) => a.installed).length
  const pickProject = (id: string) => {
    const nextEnv = projects.find((p) => p.id === id)?.envId
    const nextPatch: Partial<typeof v> = { projectId: id, workspaceId: wsIn(id) }
    if (!locked && nextEnv !== curEnvId) {
      const aligned = alignAgent(v.agent, v.model, nextEnv, v.effort)
      nextPatch.agent = aligned.agent
      nextPatch.model = aligned.model
      nextPatch.effort = aligned.effort
    }
    up(nextPatch)
  }
  return (
    <Modal
      title={edit ? '编辑任务' : '新建任务'}
      width={600}
      onClose={x.closeModal}
      foot={foot}
      onPaste={(e) => {
        // 不在验收标准里粘贴的图片都归到描述
        const files = e.defaultPrevented ? [] : pasted(e)
        if (files.length) void attach('desc', files, v.images)
      }}
    >
      <label class="fld">
        <span class="lb">任务名称</span>
        <input
          class={'inp' + (bad ? ' bad' : '')}
          ref={title}
          placeholder="用一句话写清要完成什么"
          maxLength={120}
          value={v.title}
          onInput={(e) => {
            setBad(false)
            up({ title: e.currentTarget.value })
          }}
        />
      </label>
      {bad && (
        <p class="err" role="alert">
          请填写任务名称
        </p>
      )}
      <div class="fld">
        <label class="lb" for="ot-desc">
          任务描述
        </label>
        <div class="inp box">
          <textarea
            id="ot-desc"
            class="bare"
            ref={desc}
            rows={3}
            placeholder="补充背景、范围和限制，这些内容会一起发给 Agent"
            value={v.desc}
            onInput={(e) => {
              grow(e.currentTarget)
              up({ desc: e.currentTarget.value })
            }}
          />
          <Pics list={v.images} busy={busy.desc} onRemove={(id) => pics('desc', (l) => l.filter((o) => o !== id))}>
            {descPics ? (
              descPics < PIC_MAX.desc && <PicButton cls="pic add" label="添加图片" onFiles={(l) => void attach('desc', l, v.images)} />
            ) : (
              <PicButton cls="btn ghost sm" label="添加图片" onFiles={(l) => void attach('desc', l, v.images)}>
                添加图片
              </PicButton>
            )}
          </Pics>
        </div>
        {remote && hasPics && <p class="hint">这个工作区不在本机，Agent 看不到图片，请把关键信息写成文字。</p>}
      </div>
      <div class="g2">
        <div class="fld">
          <span class="lb">项目</span>
          <ProjectPicker disabled={locked} value={v.projectId} onChange={pickProject} list={projects} />
        </div>
        <div class="fld">
          <span class="lb">工作区</span>
          <Picker label="工作区" disabled={locked} value={v.workspaceId} onChange={(id) => up({ workspaceId: id })} options={workspaces} />
        </div>
        <div class="fld">
          <span class="lb">
            Agent
            {curEnvName && <em>{curEnvName} 可用 {installedCount} 项</em>}
          </span>
          <AgentModelPicker
            agent={v.agent}
            model={v.model}
            effort={v.effort}
            envId={curEnvId}
            only={locked ? v.agent : undefined}
            disabled={locked && !agentOf(v.agent, curEnvId).models}
            onChange={(next) => up(next)}
            onRefresh={x.refreshModels}
          />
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
        <ul class="inp">
          {[...v.accept, v.line].map((c) => {
            const last = c === v.line
            return (
              <AcceptRow
                key={last ? 'line' : c.k}
                c={c}
                last={last}
                busy={busy[c.k]}
                onText={(text) => row(c.k, () => ({ text }))}
                onFiles={(l) => void attach(c.k, l, c.images)}
                onDrop={(id) => pics(c.k, (l) => l.filter((o) => o !== id))}
                onRemove={() => up({ accept: v.accept.filter((o) => o !== c) })}
                onEnter={(e) => {
                  const list = withLine()
                  if (!last) e.currentTarget.closest('ul')!.lastElementChild!.querySelector('textarea')!.focus()
                  else if (list !== v.accept) up({ accept: list, line: line() })
                }}
              />
            )
          })}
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
const normPath = (p: string) => {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(s) ? s.toLowerCase() : s
}
export function RunModal({ t, all, x }: { t: TaskView; all: TaskView[]; x: Actions }) {
  const w = wsOf(t)
  const envId = w?.envId ?? t.envId
  const envName = w?.envName ?? envNameOf(t)
  const isRemote = !!envId
  const git = db.projects.find((p) => p.id === t.projectId)?.git ?? false
  const [mode, setMode] = useState<'here' | 'new'>(t.worktree && git ? 'new' : 'here')
  const [focus, setFocus] = useState(false)
  const a = agentOf(t.agent, envId)
  const here = mode === 'here'
  // 同目录并发冲突检测按 (envId, path) 联合判定，避免本机与远程同名路径误报
  const busy =
    here && w
      ? all.filter((o) => o.id !== t.id && o.status === 'running' && (o.envId ?? '') === (envId ?? '') && normPath(o.path) === normPath(w.path)).length
      : 0
  const warn = !w
    ? isRemote
      ? `远程环境「${envName ?? envId}」当前离线或原工作区已不存在。请确认节点在线后刷新，或编辑任务重新选择。`
      : '原来的工作区已经不存在。请把任务放在「未开始」，再编辑任务选择新的工作区。'
    : !a.installed
      ? `没有在${isRemote ? `「${envName ?? envId}」` : '这台电脑'}上找到 ${a.name}。如果还没有安装，请先安装并登录。`
      : busy
        ? `这个工作区已有 ${busy} 个任务在执行，同时修改容易互相覆盖，建议新建工作树。`
        : t.status === 'pending' && t.run?.chat
          ? '重新执行会从头开始一次新的会话，原来的会话仍然保留。'
          : t.status === 'pending' && t.run?.hasTerminal
            ? '重新执行会关闭原来的终端，并从头开始一次新的会话。'
            : ''
  const foot = (
    <>
      {isRemote ? (
        <span class="remote-note">
          <Icon n="message-square" s />
          执行后可直接在看板内查看进度与对话
        </span>
      ) : (
        <Check on={focus} onClick={() => setFocus(!focus)}>
          启动后打开会话
        </Check>
      )}
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy || !w || !a.installed} onClick={() => x.run(t, mode, isRemote ? false : focus)}>
        <Icon n="play" s />
        {x.busy ? '正在启动' : '开始执行'}
      </button>
    </>
  )
  return (
    <Modal title="执行任务" width={488} onClose={x.closeModal} foot={foot}>
      <p style={{ color: 'var(--ink)', fontWeight: 600 }}>{t.title}</p>
      <div class="target">
        {isRemote && (
          <KV name="运行环境">
            <EnvTag name={envName ?? envId} />
          </KV>
        )}
        <KV name="项目">
          <span class="trunc">{projectName(t)}</span>
        </KV>
        <KV name={here ? '分支' : '基于分支'}>
          <Icon n="git-branch" s />
          <span class="trunc">{w ? w.branch || '不是 Git 仓库' : '工作区已移除'}</span>
        </KV>
        <KV name="目录">
          <span class="mono trunc">{here ? (w?.path ?? t.path) : isRemote ? '由远程 Orca 创建新的工作树目录' : '由 Orca 创建新的工作树目录'}</span>
        </KV>
        <KV name="Agent">
          <AgentMark id={a.id} name={a.name} />
          <span class="trunc">{agentLabel(t, envId)}</span>
        </KV>
      </div>
      <div class="radio" role="radiogroup" aria-label="执行位置">
        <button role="radio" aria-checked={here} onClick={() => setMode('here')}>
          <b>
            当前工作区
            <i class="rdot" />
          </b>
          <span>直接在这份代码上修改</span>
        </button>
        <button role="radio" aria-checked={!here} disabled={!git} onClick={() => setMode('new')}>
          <b>
            新建工作树
            <i class="rdot" />
          </b>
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
  const [locate, setLocate] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const envName = envNameOf(t)
  const isRemote = !!t.envId
  const name = agentOf(t.agent, t.envId).name
  const live = t.status === 'running'
  const sessionTitle = `${code(t)} ${t.title}`
  // Orca 没有提供处理授权请求的接口
  const held = t.reason === 'permission'
  const send = async () => {
    const text = v.trim()
    if (!text || x.busy || !(await x.send(t, text))) return
    set('')
    if (ref.current) ref.current.style.height = 'auto'
  }
  const copyTitle = () => {
    void navigator.clipboard?.writeText(sessionTitle).catch(() => {})
    setLocate(false)
    x.say(`已复制会话名「${sessionTitle}」`)
  }
  const foot = held ? (
    <>
      <span class="grow dim">
        {name} 在等你确认一项请求，需要在{isRemote ? `「${envName ?? t.envId}」的` : ' Orca 的'}会话里处理。
      </span>
      <button class="btn primary" disabled={x.busy} onClick={() => (isRemote ? setLocate(true) : x.terminal(t))}>
        <Icon n={isRemote ? 'map-pin' : 'arrow-up-right'} s />
        {isRemote ? '查看会话位置' : '去 Orca 处理'}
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
  const tools = isRemote ? (
    <button type="button" class="btn ghost sm" aria-expanded={locate} onClick={() => setLocate((o) => !o)}>
      <Icon n="map-pin" s />
      定位会话
    </button>
  ) : (
    <button class="btn ghost sm" disabled={x.busy} title={`会话标签名为「${sessionTitle}」`} onClick={() => x.terminal(t)}>
      <Icon n="arrow-up-right" s />在 Orca 中查看
    </button>
  )
  return (
    <Modal cls="chat" title={`${name} 的会话`} sub={envName ? `${sessionTitle} · ${envName}` : sessionTitle} tools={held && !isRemote ? undefined : tools} width={760} onClose={x.closeModal} foot={foot}>
      {locate && isRemote && (
        <div class="locate-card" role="dialog" aria-label="远程会话位置">
          <h4>
            <Icon n="map-pin" s />
            远程会话位置
          </h4>
          <p>配对桌面端暂不支持跨机自动切窗，日常追问与验收可直接在当前窗口完成。如需在 Orca 侧栏查看，请前往：</p>
          <div class="locate-path">
            <div>
              <span>分区与工作区</span>
              <div>
                {envName ?? t.envId} › {projectName(t)} › {placeOf(t)}
              </div>
            </div>
            <div>
              <span>会话标签名</span>
              <div>{sessionTitle}</div>
            </div>
          </div>
          <div class="locate-foot">
            <button type="button" class="btn ghost sm" onClick={() => setLocate(false)}>
              知道了
            </button>
            <button type="button" class="btn primary sm" onClick={copyTitle}>
              <Icon n="copy" s />
              复制会话名
            </button>
          </div>
        </div>
      )}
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
