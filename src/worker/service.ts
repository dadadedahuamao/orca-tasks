// 任务与 Agent 会话的核心逻辑。所有宿主调用都从这里发出
import type { Agent, Check, DeleteResult, DeleteSessionFailure, DeleteSkipped, FileChange, Meta, Project, Reason, RemoteEnv, Run, Settings, Snapshot, Task, TaskDefaults, TaskDetail, TaskInput, TaskView, Workspace } from '../shared/types.ts'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { buildPromptText, type PromptInput } from '../shared/prompt.ts'
import { code, DAY } from '../shared/util.ts'
import { addActivity, describe, editedFiles, kindOf, permissionText, pushFeed, questionText } from './activity.ts'
import { agentName, detectAgents, pickAgentForWorkspace, RESUMABLE } from './agents.ts'
import { chatActivity, type ChatApi, NoChat, normalizeOrcaSessionId, type RemoteAgentState, type Started, toMessages, turnOf } from './chat.ts'
import { samePath, sameRemotePath } from './center.ts'
import { type CodexApi, NoCodex } from './codex.ts'
import * as gitApi from './git.ts'
import { Images } from './images.ts'
import { withModelArg } from './models.ts'
import { type RemoteDiscovery, remoteId } from './remote.ts'
import { asksQuestion, badModel, cleanScreen, commandMissing, DONE_MARK, errorLine, lastMessage, splitMark } from './screen.ts'
import { normalizeTaskDefaults, type Store } from './store.ts'

// 宿主返回值由 Orca 校验，这里按字段名直接读取
type Any = any
export interface Host {
  call(method: string, params?: unknown): Promise<Any>
}
export interface Deps {
  host: Host
  store: Store
  post: (event: string, payload: unknown) => void
  log?: (m: string) => void
  now?: () => number
  git?: typeof gitApi
  detect?: () => Promise<Agent[]>
  /** 聊天会话。没有时全部在终端里执行 */
  chat?: ChatApi
  /** 本机 Codex 会话归档。没有时 Codex 会话不随任务归档 */
  codex?: CodexApi
  /** 远程运行环境发现与缓存。没有时仅管理本机项目 */
  remote?: RemoteDiscovery
  /** 看板自己占用的工作区，不作为任务目标 */
  hides?: (path: string) => boolean
  /** 图片存放位置，默认在用户目录下 */
  imageRoot?: string
  /** 等待时间的倍率，测试时缩短 */
  pace?: number
}
export interface StatusEvent {
  terminalId?: string | null
  sessionId?: string | null
  workspaceListId?: string
  paneKey?: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  mainAgent?: { outcome?: string }
}
export interface ToolEvent {
  terminalId?: string
  tool: string
  input?: unknown
  callId?: string
}

const SPIN = '⣾⣽⣻⢿⡿⣟⣯⣷'
const SPIN_MS = 140

export class UserError extends Error {
  code: string
  constructor(message: string, code = 'action_failed') {
    super(message)
    this.code = code
  }
}
const START_WAIT = 45e3
const SETUP_WAIT = 10 * 60e3
const BOOT_WAIT = 20e3
const UNDO_FOR = 30e3
const ORPHAN_FOR = 10e3
/** 发出停止要求后，Agent 收尾的时间 */
const HALT_WAIT = 90e3
/** 会话占用期间第一小时内每 5 秒快速重试归档以抢占释放窗口，之后放慢，七天后放弃 */
const ARCHIVE_RETRY = 5e3
const ARCHIVE_RETRY_SLOW = 30 * 60e3
const ARCHIVE_GIVE_UP = 7 * DAY
/** 归档或恢复操作返回界面前等待首次会话同步结果的最长毫秒数 */
const ARCHIVE_SYNC_WAIT = 1500
const isLocal = (hostId: unknown) => !hostId || hostId === 'local'
const textOf = (e: unknown) => String((e as Error)?.message ?? e)
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export class Service {
  projects: Project[] = []
  workspaces: Workspace[] = []
  agents: Agent[] = []
  envs: RemoteEnv[] = []
  images!: Images
  /** 视图、筛选和未提交的表单。标签页切走后页面会销毁，由后台暂存 */
  ui: unknown = null
  private localProjects: Project[] = []
  private localWorkspaces: Workspace[] = []
  private d: Deps
  private now: () => number
  private git: typeof gitApi
  private pace: number
  private spinning: ReturnType<typeof setInterval> | undefined
  private bootAt = 0
  private agentsAt = 0
  private busy = new Set<string>()
  private missing = new Map<string, number>()
  /** 刚发出指令，等 Agent 反应期间不根据旧状态下结论 */
  private grace = new Map<string, number>()
  private worked = new Map<string, number>()
  /** 每个终端尚未结束的工具调用 */
  private open = new Map<string, ToolEvent[]>()
  private orphans: { at: number; apply: () => boolean }[] = []
  private waiters = new Map<string, () => void>()
  private posting = new Map<string, NodeJS.Timeout>()
  private filing = new Map<string, NodeJS.Timeout>()
  private readAt = new Map<string, number>()
  private reading = new Map<string, NodeJS.Timeout>()
  private edits = new WeakMap<Run, Set<string>>()
  private undos = new Map<string, { at: number; before: Task }>()
  /** Codex 会话归档依次执行，避免归档和撤销交错 */
  private codexJobs: Promise<void> = Promise.resolve()
  /** 下次重试 Codex 会话归档的时间，排队或执行中为无穷大 */
  private codexRetryAt = new Map<string, number>()
  private bar = ''
  private ticking = false
  private metaJson = ''
  private lastFocus: string | undefined
  /** 当前主窗口实际聚焦的工作区（包含隐藏的任务中心），用于切换结果校验 */
  private activeWorkspaceId: string | undefined
  /** 正在由看板启动、需要指定模型的会话。新建工作树时还不知道工作区 */
  private launching: { at: number; agent: string; model: string; workspaceId?: string }[] = []

  constructor(d: Deps) {
    this.d = d
    this.now = d.now ?? Date.now
    this.git = d.git ?? gitApi
    this.pace = d.pace ?? 1
  }
  private get store() {
    return this.d.store
  }
  private call(method: string, params: unknown = {}) {
    return this.d.host.call(method, params)
  }
  private log(m: string) {
    this.d.log?.(m)
  }
  private sleep(ms: number) {
    return new Promise((r) => setTimeout(r, ms * this.pace))
  }

  async init() {
    this.bootAt = this.now()
    await this.store.load()
    this.images = new Images(this.store.scope, this.d.imageRoot)
    await this.refresh().catch((e) => this.log('读取项目失败：' + textOf(e)))
    this.sweep()
    await this.updateBar(true)
  }

  /* ---------- 项目、工作区与 Agent ---------- */
  async refresh(opts: { waitRemote?: boolean; forceRemote?: boolean } = {}) {
    const [p, w] = await Promise.all([this.call('project.list'), this.call('workspace.list')])
    const hidden = new Set(p.projects.filter((x: Any) => x.hidden).map((x: Any) => x.id))
    this.localWorkspaces = w.workspaces
      .filter((x: Any) => x.projectId && !hidden.has(x.projectId) && !(isLocal(x.hostId) && this.d.hides?.(x.path)))
      .map((x: Any) => ({ id: x.id, projectId: x.projectId, name: x.name, branch: x.branch ?? '', path: x.path, local: isLocal(x.hostId) }))
    const used = new Set(this.localWorkspaces.map((x) => x.projectId))
    const seen = new Set<string>()
    this.localProjects = p.projects
      .filter((x: Any) => used.has(x.id) && !seen.has(x.id) && seen.add(x.id))
      .map((x: Any) => ({ id: x.id, name: x.name, git: x.kind === 'git', local: isLocal(x.hostId), dir: x.path?.split(/[\\/]/).filter(Boolean).at(-1) }))
    if (!this.agentsAt || this.now() - this.agentsAt > (this.agents.some((a) => a.installed) ? 5 * 6e4 : 15e3)) {
      this.agentsAt = this.now()
      this.agents = await (this.d.detect ?? detectAgents)()
    }
    this.mergeMeta()
    if (this.d.remote) {
      if (opts.waitRemote) {
        await this.d.remote.refresh(!!opts.forceRemote).catch((e) => this.log('刷新远程环境失败：' + textOf(e)))
        this.mergeMeta()
      } else if (opts.forceRemote || this.d.remote.stale()) {
        // 异步刷新远程分区，完成后静默推送给界面，绝不阻塞本机看板首屏
        void this.d.remote
          .refresh(!!opts.forceRemote)
          .then(() => this.mergeMeta(), (e) => this.log('刷新远程环境失败：' + textOf(e)))
      }
    }
  }
  private mergeMeta() {
    const remote = this.d.remote?.cached()
    this.envs = remote?.envs ?? []
    this.projects = [...this.localProjects, ...(remote?.projects ?? [])]
    this.workspaces = [...this.localWorkspaces, ...(remote?.workspaces ?? [])]
    const json = JSON.stringify([this.projects, this.workspaces, this.agents, this.envs])
    if (json === this.metaJson) return
    this.metaJson = json
    this.d.post('meta', this.meta())
  }
  /** 记录当前焦点工作区，并记住看板之外最近使用的业务工作区供新建任务默认选中 */
  onFocus(workspaceId?: string) {
    this.activeWorkspaceId = workspaceId
    if (workspaceId && this.workspaces.some((w) => w.id === workspaceId)) this.lastFocus = workspaceId
  }
  /** 任务新建的工作树换成它来源的工作区，新任务不应接着在别的任务里做 */
  private origin(id?: string) {
    const t = id && [...this.store.tasks.values()].find((t) => t.run?.workspaceId === id && t.workspaceId !== id)
    return t && this.workspaces.some((w) => w.id === t.workspaceId) ? t.workspaceId : id
  }
  meta(): Meta {
    return { projects: this.projects, workspaces: this.workspaces, agents: this.agents, envs: this.envs, settings: this.store.settings }
  }
  async snapshot(): Promise<Snapshot> {
    await this.refresh()
    const ctx = await this.call('workspace.readContext').catch(() => null)
    const tasks = [...this.store.tasks.values()]
    const last = tasks.reduce<Task | undefined>((a, b) => (a && a.no > b.no ? a : b), undefined)
    return {
      ...this.meta(),
      tasks: tasks.map((t) => this.view(t)),
      prefer: { workspaceId: [ctx?.workspaceId, this.lastFocus, last?.workspaceId].map((id) => this.origin(id)).find((id) => this.workspaces.some((w) => w.id === id)), agent: last?.agent, model: last?.model, effort: last?.effort },
      ui: this.ui,
      readOnly: this.store.readOnly
    }
  }
  /** 生成前端列表与看板使用的任务摘要 */
  view(t: Task): TaskView {
    const { run: r, ...rest } = t
    if (!r) return rest
    const sessionKeys = this.sessionRefsOf(t).map((s) => s.key)
    const follow = this.followOf(t)
    return {
      ...rest,
      branch: r.branch,
      path: r.path,
      run: {
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        now: r.now,
        calls: r.calls,
        ask: r.ask,
        interactive: r.interactive,
        chat: !!r.chat,
        hasSession: !!r.chat || !!r.sessionId && RESUMABLE.has(t.agent),
        hasTerminal: !!r.terminalId,
        ...(follow ? { follow } : {}),
        ...(sessionKeys.length ? { sessionKeys } : {}),
        ...(r.archiving ? { archiving: r.archiving } : {})
      }
    }
  }
  detail(id: string): TaskDetail {
    const r = this.need(id).run
    return {
      id,
      feed: (r?.feed ?? []).map(({ names: _, ...f }) => f),
      files: r?.files ?? [],
      filesNote: r && !r.local ? '远程工作区暂不支持统计文件变更。' : undefined,
      term: r?.term ?? '',
      messages: r?.messages,
      result: r?.result
    }
  }
  private need(id: string) {
    const t = this.store.tasks.get(id)
    if (!t) throw new UserError('任务已经不存在', 'invalid_params')
    return t
  }
  private writable() {
    if (this.store.readOnly) throw new UserError('任务数据由更新版本的插件创建，请先升级插件', 'conflict')
  }

  /* ---------- 保存与推送 ---------- */
  private add(t: Task) {
    this.store.tasks.set(t.id, t)
    return this.touch(t)
  }
  private touch(t: Task, lazy = false) {
    // 任务已删除或已被撤销操作替换，迟到的异步结果直接丢弃
    if (this.store.tasks.get(t.id) !== t) return t
    if (!lazy) t.updatedAt = this.now()
    this.store.put(t, lazy)
    if (!this.posting.has(t.id))
      this.posting.set(
        t.id,
        setTimeout(() => {
          this.posting.delete(t.id)
          const cur = this.store.tasks.get(t.id)
          if (cur) this.d.post('task', this.view(cur))
        }, 250 * this.pace)
      )
    if (!lazy) void this.updateBar()
    return t
  }
  async updateBar(force = false) {
    const live = [...this.store.tasks.values()].filter((t) => !t.archivedAt)
    const run = live.filter((t) => t.status === 'running').length
    const wait = live.filter((t) => t.status === 'pending').length
    const key = `${run}/${wait}`
    if (!force && key === this.bar) return
    this.bar = key
    try {
      // 「任务中心」始终显示，数量为零时只收起对应的数量
      this.spin(run)
      await this.call('statusBar.update', { id: 'running', text: `${SPIN[0]} ${run} 进行中`, tooltip: `${run} 项任务正在执行，点击打开任务看板`, visible: run > 0 })
      await this.call('statusBar.update', { id: 'attention', text: `${wait} 待处理`, tooltip: `${wait} 项任务等你处理，点击打开任务看板`, visible: wait > 0 })
    } catch (e) {
      this.log('状态栏更新失败：' + textOf(e))
    }
  }

  /** Orca 的状态栏没有动画选项，逐帧更换文字开头的图形，做出转动效果 */
  private spin(run: number) {
    clearInterval(this.spinning)
    this.spinning = undefined
    if (!run) return
    let i = 0
    let sending = false
    this.spinning = setInterval(() => {
      if (sending) return
      sending = true
      this.call('statusBar.update', { id: 'running', text: `${SPIN[++i % SPIN.length]} ${run} 进行中` }).then(() => (sending = false), () => this.spin(0))
    }, SPIN_MS)
    this.spinning.unref()
  }
  dispose() {
    this.spin(0)
  }

  /* ---------- 编辑 ---------- */
  /** 整理界面传来的内容，只保留有效的图片编号 */
  private pics(list: unknown, max: number) {
    const ids = Array.isArray(list) ? [...new Set(list.filter(Images.valid))].slice(0, max) : []
    return ids.length ? ids : undefined
  }
  private checks(list: Check[] | undefined): Check[] {
    return (list ?? [])
      .map((a) => ({ text: String(a?.text ?? '').trim().slice(0, 300), done: !!a?.done, images: this.pics(a?.images, 4) }))
      .filter((a) => a.text || a.images)
      .slice(0, 30)
      .map((a) => ({ ...a, text: a.text || '与图片一致' }))
  }
  /** 只读查询指定 Orca 聊天会话的当前状态，不发送消息也不打断会话执行 */
  async inspectSession(rawSessionId: string, envId?: string): Promise<{ sessionId: string; info: RemoteAgentState | null }> {
    const sessionId = normalizeOrcaSessionId(rawSessionId)
    if (!sessionId) throw new UserError('请提供有效的 Orca 会话编号', 'invalid_params')
    let info: RemoteAgentState | null = null
    if (this.d.chat?.showAgent) {
      info = await this.d.chat.showAgent(sessionId, envId).catch(() => null)
    }
    if (!info && this.d.chat?.listAgents) {
      const list = await this.d.chat.listAgents(envId).catch(() => [])
      info = list.find((x) => x.orcaSessionId === sessionId || x.paneKey?.includes(sessionId)) ?? null
    }
    return { sessionId, info }
  }
  /** 校验已有 Orca 聊天会话可被绑定，返回归一化编号与只读探查结果 */
  private async prepareAttachSession(rawSessionId: string, w: Workspace): Promise<{ sessionId: string; info: RemoteAgentState | null }> {
    const { sessionId, info } = await this.inspectSession(rawSessionId, w.envId)
    const conflict = this.tracked().find((x) => x.run?.chat === sessionId)
    if (conflict) throw new UserError(`该会话已关联到任务 ${code(conflict)}`, 'conflict')
    if (!info) {
      const readable = this.d.chat ? await this.d.chat.read(sessionId, w.envId).then(() => true, () => false) : false
      if (!readable) throw new UserError('未找到指定的 Orca 会话，请确认会话编号和环境是否正确', 'invalid_params')
    }
    return { sessionId, info }
  }
  /** 将新建任务直接绑定到已有 Orca 聊天会话，仅同步状态与消息，不发送新指令 */
  private async attachExistingSession(t: Task, w: Workspace, sessionId: string, info: RemoteAgentState | null): Promise<TaskView> {
    const now = this.now()
    const name = agentName(t.agent)
    const run: Run = {
      workspaceId: w.id,
      rawWorkspaceId: w.rawId,
      envId: w.envId,
      envName: w.envName,
      branch: w.branch,
      path: w.path,
      local: w.local,
      chat: sessionId,
      sessionId: info?.sessionId,
      terminalId: info?.terminalId,
      startedAt: now,
      seenWorking: true,
      marks: false,
      now: info?.state === 'working' ? '正在执行' : '已关联已有会话',
      calls: [],
      feed: [],
      files: []
    }
    if (w.local) {
      run.base = await this.git.head(w.path)
    }
    pushFeed(run, {
      at: now,
      kind: 'start',
      text: `关联已有 ${name} 会话`,
      detail: run.envName ? `${run.envName} · ${run.branch || run.path}` : run.branch || run.path
    })
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, envId: w.envId, envName: w.envName, run })
    if (this.d.chat) {
      await this.readChat(t, info?.state === 'done')
    }
    if (info?.state === 'waiting' || info?.state === 'blocked') {
      this.pend(t, 'permission', `${name} 在等你确认一项请求，请到会话里处理。`, { kind: 'ask', text: '等待确认' })
    } else if (info?.state === 'done') {
      const { said, error } = turnOf(run.messages ?? [])
      const mark = splitMark(said)
      const msg = mark.text
      run.result = msg || run.result
      if (error) this.pend(t, 'failed', error, { kind: 'fail', text: '执行失败' })
      else if (!mark.done && asksQuestion(msg)) this.pend(t, 'question', msg, { kind: 'ask', text: '等你确认' })
      else this.pend(t, 'review', msg || '本轮执行已结束，请检查结果。', { kind: 'done', text: '本轮执行结束' })
      if (mark.done && !error) run.reported = true
    } else {
      this.touch(t)
    }
    this.missing.delete(t.id)
    this.worked.delete(t.id)
    this.replay()
    void this.collectFiles(t)
    this.log(`已将任务 ${code(t)} 绑定到已有 Orca 会话：${sessionId}（状态：${t.status}${t.reason ? `/${t.reason}` : ''}）`)
    return this.view(t)
  }
  /** 在选定工作区启动独立建单会话，由会话核对需求后逐项建单，不为提示词本身创建任务 */
  async startPrompt(v: PromptInput): Promise<Started> {
    this.writable()
    if (!this.d.chat) throw new UserError('当前环境不支持创建聊天会话')
    if (!Array.isArray(v.images) || !v.images.every(Images.valid)) throw new UserError('图片编号无效，请重新添加图片')
    if (typeof v.request !== 'string' || (!v.request.trim() && !v.images.length)) throw new UserError('请填写需求或添加图片')
    if (v.status !== '执行中' && v.status !== '待执行') throw new UserError('请选择建单状态')
    await this.refresh()
    const w = this.workspaces.find((item) => item.id === v.workspaceId && item.projectId === v.projectId)
    if (!w) throw new UserError('项目或工作区已不可用，请重新选择项目')
    if (!w.local && v.images.length) throw new UserError('远程会话无法读取本机图片，请选择本机项目或移除图片')
    const files = v.images.map((id) => this.images.file(id))
    for (const file of files) {
      const info = await stat(file).catch(() => null)
      if (!info?.isFile() || !info.size) throw new UserError('图片已失效，请重新添加')
    }
    const text = buildPromptText({ projectName: w.name, projectPath: w.path, status: v.status, request: v.request, imageCount: files.length })
    const parts = [text]
    if (files.length) parts.push(files.map((file, i) => `图片 ${i + 1}：${file}`).join('\n'))
    // 未预装看板工具的本机会话也可直接连接随插件交付的 MCP 服务
    if (w.local && import.meta.url?.startsWith('file:')) {
      const mcp = fileURLToPath(new URL('./mcp.mjs', import.meta.url))
      if (await stat(mcp).then((info) => info.isFile(), () => false)) {
        parts.push(`若尚未加载 create_task，可用 Node.js 启动随插件提供的 stdio MCP 服务（${mcp}），通过 tools/call 调用 create_task。请根据工具返回的任务编号汇报建单结果。`)
      }
    }
    const prompt = parts.join('\n\n')
    const chosen = pickAgentForWorkspace(this, w, this.store.settings.taskDefaults)
    this.log(`正在创建建单会话：项目 ${w.projectId}，Agent ${chosen.agent}，${v.status}，图片 ${files.length} 张`)
    try {
      const result = await this.d.chat.start({ ...chosen, workspaceId: w.rawId ?? w.id, envId: w.envId, show: !w.envId, prompt })
      const expected = result.chat ? 'journaled' : 'handed-to-terminal'
      if ((!result.chat && !result.terminalId) || (result.promptOutcome && result.promptOutcome !== expected)) {
        throw new UserError('未确认建单消息已送达，请先检查项目中的新会话，避免重复建单')
      }
      this.log(`建单会话已启动：${result.chat ?? result.terminalId}`)
      return result
    } catch (e) {
      this.log(`建单会话启动异常：${(e as { code?: string })?.code ?? (e as Error)?.name}`)
      if (e instanceof UserError) throw e
      if (e instanceof NoChat) throw new UserError(e.message)
      // 命令行失败消息可能包含整段需求，避免写入日志或直接显示给用户
      throw new UserError('无法确认会话启动结果，请先检查所选项目的会话和默认 Agent，避免重复建单')
    }
  }

  /** 创建或更新任务；创建时传入 orcaSessionId 可直接绑定已有会话而不启动新会话 */
  async save(v: TaskInput): Promise<{ task: TaskView; error?: string }> {
    this.writable()
    const title = String(v.title ?? '').trim().slice(0, 120)
    if (!title) throw new UserError('请填写任务名称', 'invalid_params')
    const old = v.id ? this.need(v.id) : undefined
    const common = { title, desc: String(v.desc ?? '').trim().slice(0, 2e4), images: this.pics(v.images, 9), accept: this.checks(v.accept), priority: v.priority, model: v.model || undefined, effort: v.model && v.effort ? v.effort : undefined, start: v.start || undefined, due: v.due || undefined }
    if (old && old.status !== 'todo') return { task: this.view(this.touch(Object.assign(old, common))) }

    if (!this.workspaces.some((w) => w.id === v.workspaceId)) {
      await this.refresh({ waitRemote: v.workspaceId.startsWith('env:') }).catch(() => {})
    }
    const w = this.workspaces.find((x) => x.id === v.workspaceId)
    if (!w && old?.workspaceId !== v.workspaceId) throw new UserError('请选择一个可用的工作区', 'invalid_params')
    const place = w
      ? {
          projectId: w.projectId,
          projectName: this.projects.find((p) => p.id === w.projectId)?.name ?? w.name,
          workspaceId: w.id,
          envId: w.envId,
          envName: w.envName,
          branch: w.branch,
          path: w.path
        }
      : {}
    const extra = { ...common, ...place, agent: v.agent || 'codex', worktree: !!v.worktree }
    if (old) return { task: this.view(this.touch(Object.assign(old, extra))) }

    const rawSessionId = typeof v.orcaSessionId === 'string' ? v.orcaSessionId.trim() : ''
    const attached = rawSessionId ? await this.prepareAttachSession(rawSessionId, w!) : undefined
    const effectiveAgent = v.agent || attached?.info?.agent || 'codex'

    const now = this.now()
    const no = this.store.takeNo()
    const t = { id: `t${no}-${now.toString(36)}`, no, status: 'todo', createdAt: now, updatedAt: now, ...extra, agent: effectiveAgent } as Task
    this.add(t)
    if (attached) {
      return { task: await this.attachExistingSession(t, w!, attached.sessionId, attached.info) }
    }
    if (!v.run) return { task: this.view(t) }
    try {
      return { task: await this.run(t.id, t.worktree ? 'new' : 'here', false) }
    } catch (e) {
      // 任务已经创建，只是没能启动，留在未开始并告知原因
      return { task: this.view(t), error: textOf(e) }
    }
  }
  patch(id: string, p: Partial<Pick<Task, 'priority' | 'accept'>>) {
    this.writable()
    const t = this.need(id)
    const at = t.updatedAt
    if (p.priority) t.priority = p.priority
    if (p.accept) t.accept = this.checks(p.accept)
    this.touch(t)
    t.updatedAt = at
    return this.view(t)
  }

  /* ---------- 执行 ---------- */
  private async exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    this.writable()
    if (this.busy.has(id)) throw new UserError('上一步操作还没有完成，请稍候', 'conflict')
    this.busy.add(id)
    try {
      return await fn()
    } finally {
      this.busy.delete(id)
    }
  }
  /** 交给 Agent 的任务说明。图片写成文件路径，由 Agent 自己打开；远程工作区读不到本机文件，只说明数量 */
  brief(t: Task, local = true) {
    const file = (id: string) => this.images.file(id)
    const total = (t.images?.length ?? 0) + t.accept.reduce((n, a) => n + (a.images?.length ?? 0), 0)
    const pics = !!total && local
    const parts = [t.title]
    if (t.desc) parts.push(t.desc)
    if (pics && t.images?.length) parts.push('任务图片：\n' + t.images.map((id) => '- ' + file(id)).join('\n'))
    if (t.accept.length) parts.push('验收标准：\n' + t.accept.map((a, i) => `${i + 1}. ${a.text}` + (pics ? (a.images ?? []).map((id) => '\n   - 图片：' + file(id)).join('') : '')).join('\n'))
    if (pics) parts.push('上面列出的图片是需求的一部分，动手前请先逐张打开查看。')
    else if (total) parts.push(`任务里还有 ${total} 张图片，但你所在的工作区无法读取。如果文字说明不够清楚，请先提问。`)
    parts.push('完成后请用几句话说明改了什么、怎么验证的。如果需要我做决定，请直接提问并等待我的回复。')
    parts.push(`只有全部要求都做完并验证过，才在回复的最后单独写一行「${DONE_MARK}」。只完成了其中一步，或者还要等我确认才能继续时，不要写这一行。`)
    return parts.join('\n\n')
  }
  /** 部分 Agent 的终端每遇换行就提交一次，合成一行才能保证是同一条消息 */
  prompt(t: Task, local = true) {
    return this.brief(t, local).split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(' ⏎ ')
  }
  /** 启动前由钩子调用，为看板启动的会话加上选定的模型 */
  launchCommand(e: { agent: string; workspaceId: string | null; command: string }) {
    this.launching = this.launching.filter((x) => this.now() - x.at < SETUP_WAIT)
    const i = this.launching.findIndex((x) => x.agent === e.agent && (x.workspaceId ? x.workspaceId === e.workspaceId : !this.workspaces.some((w) => w.id === e.workspaceId)))
    return i < 0 ? undefined : withModelArg(e.command, this.launching.splice(i, 1)[0]!.model)
  }
  run(id: string, mode: 'here' | 'new', focus: boolean) {
    return this.exclusive(id, async () => {
      const t = this.need(id)
      if (t.status === 'running') throw new UserError('任务正在执行', 'conflict')
      await this.refresh({ waitRemote: !!t.envId && !this.workspaces.some((x) => x.id === t.workspaceId) })
      const w = this.workspaces.find((x) => x.id === t.workspaceId)
      if (!w) throw new UserError(t.status === 'todo' ? '工作区已经不存在，请编辑任务重新选择' : '工作区已经不存在，可以移回「未开始」后重新选择')
      if (mode === 'new' && !this.projects.find((p) => p.id === w.projectId)?.git) throw new UserError('这个项目不是 Git 仓库，不能新建工作树')
      // 同一任务的旧会话先关掉，避免两个 Agent 同时修改
      if (t.run?.terminalId) await this.closeTerminal(t.run.terminalId, t.run.envId).catch(() => {})

      const name = agentName(t.agent)
      const run: Run = {
        workspaceId: w.id,
        rawWorkspaceId: w.rawId,
        envId: w.envId,
        envName: w.envName,
        branch: w.branch,
        path: w.path,
        local: w.local,
        startedAt: this.now(),
        seenWorking: false,
        turnBase: 0,
        marks: true,
        confirmBy: this.now() + START_WAIT,
        now: `正在启动 ${name}`,
        calls: [],
        feed: [],
        files: []
      }
      let launch: (typeof this.launching)[number] | undefined
      try {
        if (mode === 'here') {
          if (w.local) {
            run.base = await this.git.head(w.path)
            run.baseline = this.git.baselineOf((await this.git.changes(w.path, run.base)) ?? [])
          }
        }
        const chat = await this.openChat(t, w, mode, focus)
        if (!chat && w.envId) {
          throw new Error(`远程环境「${w.envName ?? w.envId}」暂不支持聊天会话方式执行 ${name}`)
        }
        if (!chat && t.model) this.launching.push((launch = { at: this.now(), agent: t.agent, model: t.model, workspaceId: mode === 'here' ? w.id : undefined }))
        if (chat) {
          run.chat = chat.chat
          run.terminalId = chat.terminalId
          if (mode === 'new' && (chat.workspaceId || chat.path)) {
            if (w.envId) {
              const targetId = chat.workspaceId ? remoteId(w.envId, chat.workspaceId) : undefined
              await this.place(run, (x) => (targetId ? x.id === targetId : x.envId === w.envId && !!chat.path && sameRemotePath(x.path, chat.path)))
            } else if (chat.path) {
              await this.place(run, (x) => !x.envId && samePath(x.path, chat.path!))
            }
          }
        } else if (mode === 'here') {
          run.terminalId = (await this.call('agent.launch', { workspaceId: w.id, agent: t.agent, prompt: this.prompt(t, w.local) })).terminalId
        } else {
          const made = await this.call('workspace.create', {
            projectId: w.projectId,
            name: code(t).toLowerCase(),
            agent: t.agent,
            prompt: this.prompt(t, w.local),
            ...(w.branch ? { baseBranch: w.branch } : {})
          })
          run.workspaceId = made.workspaceId
          run.terminalId = made.terminalId
          // 没有终端 ID 说明 Orca 还在执行安装脚本，Agent 会稍后启动
          if (!made.terminalId) run.confirmBy = this.now() + SETUP_WAIT
          await this.place(run, (x) => x.id === made.workspaceId)
        }
      } catch (e) {
        this.launching = this.launching.filter((x) => x !== launch)
        throw new UserError(`${name} 启动失败：${textOf(e)}`)
      }
      run.startedAt = this.now()
      pushFeed(run, { at: run.startedAt, kind: 'start', text: `启动 ${name}`, detail: run.envName ? `${run.envName} · ${run.branch || run.path}` : run.branch || run.path })
      Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, envId: w.envId, envName: w.envName, run })
      this.missing.delete(id)
      this.worked.delete(id)
      this.touch(t)
      this.replay()
      if (run.chat) {
        const title = `${code(t)} ${t.title}`.slice(0, 80)
        void (run.envId ? this.d.chat!.rename(run.chat, title, run.envId) : this.d.chat!.rename(run.chat, title)).catch((e) => this.log('会话改名失败：' + textOf(e)))
      }
      else if (focus && run.terminalId && !run.envId) await this.call('terminal.focus', { terminalId: run.terminalId }).catch(() => {})
      return this.view(t)
    })
  }
  /** 优先用聊天会话执行。本机远程 SSH 工作区（无 envId）和不支持聊天的 Agent 返回空，改用终端；远程 Orca Server（有 envId）强制走远程 CLI chat */
  private async openChat(t: Task, w: Workspace, mode: 'here' | 'new', show: boolean): Promise<Started | undefined> {
    if (!this.d.chat || (!w.local && !w.envId)) return undefined
    const o = { agent: t.agent, model: t.model, effort: t.model ? t.effort : undefined, prompt: this.brief(t, w.local), show: w.envId ? false : show, envId: w.envId }
    const proj = this.projects.find((p) => p.id === w.projectId)
    try {
      return mode === 'here'
        ? await this.d.chat.start({ ...o, workspaceId: w.rawId ?? w.id })
        : await this.d.chat.create({
            ...o,
            ...(w.envId ? { repoId: proj?.rawId ?? proj?.id } : { cwd: w.path }),
            name: code(t).toLowerCase(),
            base: w.branch || undefined
          })
    } catch (e) {
      if (!(e instanceof NoChat)) throw e
      this.log('改用终端执行：' + e.message)
      return undefined
    }
  }
  /** 新建工作树后记录它的位置 */
  private async place(run: Run, is: (w: Workspace) => boolean) {
    if (run.envId && this.d.remote) {
      await this.d.remote.refreshEnv(run.envId).catch(() => {})
      this.mergeMeta()
    } else {
      await this.refresh().catch(() => {})
    }
    const w = this.workspaces.find(is)
    if (!w) return
    Object.assign(run, { workspaceId: w.id, rawWorkspaceId: w.rawId, envId: w.envId, envName: w.envName, branch: w.branch, path: w.path, local: w.local })
    if (w.local) run.base = await this.git.head(w.path)
  }
  stop(id: string) {
    return this.exclusive(id, async () => {
      const t = this.need(id)
      const r = t.run
      if (!r || (t.status !== 'running' && t.status !== 'pending')) throw new UserError('任务没有在执行', 'conflict')
      if (r.chat) {
        const live = t.status === 'running'
        if (live)
          await (r.envId
            ? this.d.chat!.send(r.chat, '立即停止，不要再执行任何操作，也不要继续这个任务。', true, r.envId)
            : this.d.chat!.send(r.chat, '立即停止，不要再执行任何操作，也不要继续这个任务。', true)
          ).catch((e) => {
            throw new UserError('停止失败：' + textOf(e))
          })
        if (live) r.halt = this.now() + HALT_WAIT
        this.pend(t, 'stopped', '已让 Agent 停下，会话仍然保留。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。', { kind: 'stop', text: '你停止了执行' })
        void this.collectFiles(t)
        return this.view(t)
      }
      await this.tail(id)
      if (r.terminalId) {
        await this.closeTerminal(r.terminalId, r.envId).catch((e) => {
          if (!/no live terminal|no terminal/i.test(textOf(e))) throw new UserError('停止失败：' + textOf(e))
        })
        this.open.delete(r.terminalId)
        r.terminalId = undefined
      }
      this.pend(t, 'stopped', '执行已中断。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。', { kind: 'stop', text: '你停止了执行' })
      void this.collectFiles(t)
      return this.view(t)
    })
  }
  private async closeTerminal(terminalId: string, envId?: string) {
    if (envId) {
      if (!this.d.chat) return
      await this.d.chat.closeTerminal(terminalId, envId)
      return
    }
    // 插件重启后不再拥有以前打开的终端，改用命令行关闭
    await this.call('terminal.close', { terminalId }).catch((e) => {
      if (!this.d.chat) throw e
      return this.d.chat.closeTerminal(terminalId)
    })
  }
  async reply(id: string, text: string) {
    const msg = String(text ?? '').trim().slice(0, 1e4)
    if (!msg) throw new UserError('请填写内容', 'invalid_params')
    return this.exclusive(id, async () => {
      const t = this.need(id)
      const r = t.run
      // 聊天会话随时可以补充要求，已完成的任务会重新开始
      const open = t.status === 'pending' || (!!r?.chat && t.status !== 'todo' && !t.archivedAt)
      if (!r || !open) throw new UserError('任务当前不能回复', 'conflict')
      if (r.interactive || t.reason === 'permission') throw new UserError(`这一步需要在${r.chat ? '会话' : '终端'}里选择`)
      if (!r.chat && !(await this.isLive(r))) await this.revive(t)
      const live = t.status === 'running'
      if (r.chat && r.envId && !live && !r.messages) await this.readChat(t).catch(() => {})
      const prevUsers = (r.messages ?? []).filter((m) => m.role === 'user').length
      const now = this.now()
      // 先更新再发送：Agent 可能在发送返回之前就开始工作
      const old = { status: t.status, reason: t.reason, doneAt: t.doneAt, run: structuredClone(r) }
      r.halt = undefined
      if (r.chat) r.messages = [...(r.messages ?? []), { role: 'user', text: cut(msg, 4000) }]
      pushFeed(r, { at: now, kind: 'reply', text: live ? '你补充了要求' : '你回复了 Agent', detail: cut(msg, 160) })
      if (!live) {
        Object.assign(r, { endedAt: undefined, seenWorking: false, turnBase: prevUsers, confirmBy: now + START_WAIT, now: '正在处理你的回复', ask: undefined })
        Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined })
        this.grace.set(id, now + 8e3)
      }
      this.touch(t)
      try {
        await (r.chat
          ? r.envId
            ? this.d.chat!.send(r.chat, msg, live, r.envId)
            : this.d.chat!.send(r.chat, msg, live)
          : this.call('terminal.sendText', { terminalId: r.terminalId, text: msg, enter: true }))
      } catch (e) {
        if (t.run === r) {
          const { run, ...rest } = old
          for (const k of Object.keys(r)) delete (r as unknown as Record<string, unknown>)[k]
          Object.assign(r, run)
          Object.assign(t, rest)
          this.touch(t)
        }
        throw new UserError('发送失败：' + textOf(e))
      }
      if (live) this.queueChat(t)
      return this.view(t)
    })
  }
  private async isLive(r: Run) {
    if (!r.terminalId) return false
    const { agents } = await this.call('agents.list', { workspaceId: r.workspaceId })
    return agents.some((a: Any) => a.terminalId === r.terminalId)
  }
  /** 在新终端里恢复原来的会话，等到 Agent 可以接收输入 */
  private async revive(t: Task) {
    const r = t.run!
    const sid = r.sessionId
    if (!sid || !RESUMABLE.has(t.agent)) throw new UserError('原来的会话已经不在，请重新执行')
    const ready = new Promise<boolean>((ok) => {
      const timer = setTimeout(() => ok(false), 25e3 * this.pace)
      this.waiters.set(sid, () => {
        clearTimeout(timer)
        ok(true)
      })
    })
    try {
      const res = await this.call('agent.resume', { workspaceId: r.workspaceId, agent: t.agent, sessionId: sid })
      r.terminalId = res.terminalId
      this.store.put(t)
      if (res.started === false) return
    } catch (e) {
      this.waiters.get(sid)?.()
      this.waiters.delete(sid)
      throw new UserError('恢复会话失败：' + textOf(e))
    }
    const ok = await ready
    this.waiters.delete(sid)
    if (!ok) throw new UserError(`${agentName(t.agent)} 恢复后没有响应，请打开终端查看`)
    await this.sleep(600)
  }
  /** 轮询确认当前主窗口是否已切到目标工作区 */
  private async waitWorkspaceFocused(workspaceId: string) {
    if (!workspaceId) return false
    if (this.activeWorkspaceId === workspaceId) return true
    for (let i = 0; i < 4; i++) {
      if (i > 0) await this.sleep(50)
      if (this.activeWorkspaceId === workspaceId) return true
      const ctx = await this.call('workspace.readContext').catch(() => null)
      if (ctx?.workspaceId) this.activeWorkspaceId = ctx.workspaceId
      if (ctx?.workspaceId === workspaceId) {
        if (this.workspaces.some((w) => w.id === workspaceId)) this.lastFocus = workspaceId
        return true
      }
    }
    return false
  }
  /** 打开任务关联的独立会话新窗口或聚焦对应终端 */
  async focus(id: string) {
    const t = this.need(id)
    const r = t.run
    if (!r) throw new UserError('任务还没有执行过')
    if (r.envId) {
      this.log(`远程任务 ${code(t)} 返回会话定位信息（环境：${r.envName ?? r.envId}）`)
      return {
        remote: true,
        envName: r.envName ?? t.envName ?? r.envId,
        projectName: this.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName,
        branch: r.branch || t.branch,
        title: `${code(t)} ${t.title}`
      }
    }
    if (r.chat) {
      const hasPrefix = /^(?:identity|id|folder|path|name|branch):/
      const selectors = [
        ...new Set(
          [
            r.workspaceId ? (hasPrefix.test(r.workspaceId) ? r.workspaceId : `id:${r.workspaceId}`) : '',
            r.path ? `path:${r.path}` : ''
          ].filter(Boolean)
        )
      ]
      // 优先以独立新窗口打开目标工作区会话，保持主窗口任务看板不动（已有独立窗口时由 Orca 复用并前置聚焦）
      if (this.d.chat?.openWindow) {
        for (const sel of selectors) {
          try {
            await this.d.chat.openWindow(sel)
            this.log(`已通过独立新窗口打开任务 ${code(t)} 会话（选择器：${sel}）`)
            return null
          } catch (e) {
            this.log(`通过独立新窗口打开任务 ${code(t)} 失败（${sel}）：${textOf(e)}`)
          }
        }
      }
      // 独立新窗口不可用时降级为在原窗口切换到目标工作区
      await this.call('workspace.open', { workspaceId: r.workspaceId }).catch((e) => {
        this.log(`通过 workspace.open 切换工作区失败（${r.workspaceId}）：${textOf(e)}`)
      })
      let focused = await this.waitWorkspaceFocused(r.workspaceId)
      if (focused) {
        this.log(`已在当前窗口切换到任务 ${code(t)} 会话所在工作区（${r.workspaceId}）`)
        return null
      }
      if (this.d.chat?.activate) {
        for (const sel of selectors) {
          try {
            await this.d.chat.activate(sel)
            focused = await this.waitWorkspaceFocused(r.workspaceId)
            if (focused) {
              this.log(`已通过命令行激活任务 ${code(t)} 工作区（选择器：${sel}）`)
              break
            }
          } catch (e) {
            this.log(`通过命令行激活工作区失败（${sel}）：${textOf(e)}`)
          }
        }
      }
      if (!focused) {
        this.log(`任务 ${code(t)} 未能自动打开独立窗口或切换工作区，返回手动定位提示`)
        return {
          fallback: true,
          projectName: this.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName,
          branch: r.branch || t.branch,
          title: `${code(t)} ${t.title}`
        }
      }
      return null
    }
    const show = () => this.call('terminal.focus', { terminalId: r.terminalId })
    if (r.terminalId)
      try {
        await show()
        return null
      } catch {
        // 终端已经关闭，改为恢复会话
      }
    return this.exclusive(id, async () => {
      if (!r.sessionId || !RESUMABLE.has(t.agent)) throw new UserError('终端已经关闭')
      // 会话已随任务归档时要先取消归档才能打开
      if (t.archivedAt && this.usesCodex(t)) {
        r.archiving = undefined
        await this.d.codex!.setArchived(r.sessionId, false).catch((e) => this.log(`打开任务 ${code(t)} 前取消归档 Codex 会话失败：${textOf(e)}`))
      }
      const res = await this.call('agent.resume', { workspaceId: r.workspaceId, agent: t.agent, sessionId: r.sessionId }).catch((e) => {
        throw new UserError('恢复会话失败：' + textOf(e))
      })
      r.terminalId = res.terminalId
      this.store.put(t)
      await show().catch(() => {})
      return null
    })
  }
  /** 读取最新终端输出。终端已关闭时返回最后一次快照 */
  async tail(id: string) {
    const r = this.need(id).run
    if (r?.chat) return (await this.readChat(this.need(id))).messages ?? []
    if (!r?.terminalId) return r?.term ?? ''
    try {
      const { lines } = await this.call('terminal.read', { terminalId: r.terminalId, maxLines: 200 })
      r.term = cleanScreen(lines) || r.term
    } catch {
      // 保留上一次快照
    }
    return r.term ?? ''
  }

  /* ---------- 完成、归档与撤销 ---------- */
  private undoable(id: string, patch: (t: Task) => void) {
    this.writable()
    const t = this.need(id)
    const before = structuredClone(t)
    patch(t)
    this.touch(t)
    for (const [k, u] of this.undos) if (this.now() - u.at > UNDO_FOR) this.undos.delete(k)
    const token = `${id}:${this.now()}:${this.undos.size}`
    this.undos.set(token, { at: this.now(), before })
    return { task: this.view(t), undo: token }
  }
  /** 撤销最近一次可撤销的任务状态变更，若撤销的是归档则按配置抵消待办或同步恢复会话 */
  undo(token: string) {
    const u = this.undos.get(token)
    this.undos.delete(token)
    if (!u || this.now() - u.at > UNDO_FOR) throw new UserError('已经超过可撤销的时间')
    const cur = this.store.tasks.get(u.before.id)
    const pendingArchive = cur?.run?.archiving
    const unarchiving = !!cur?.archivedAt && !u.before.archivedAt
    if (unarchiving && this.store.settings.archiveChatWithTask && u.before.run && !u.before.run.chat && cur?.run && !cur.run.terminalId) {
      u.before.run.terminalId = undefined
    }
    if (unarchiving && u.before.run && pendingArchive?.to === true && this.codexRetryAt.get(u.before.id) !== Infinity) {
      u.before.run.archiving = pendingArchive
    }
    const restored = this.add(u.before)
    if (unarchiving) {
      this.log(`撤销任务归档：${code(restored)}`)
      void this.syncSessionArchive(restored, false)
    }
    return { task: this.view(restored) }
  }
  accept(id: string) {
    if (this.need(id).status === 'running') throw new UserError('任务正在执行，请先停止或等待结束', 'conflict')
    return this.undoable(id, (t) => {
      const now = this.now()
      t.run ??= { workspaceId: t.workspaceId, branch: t.branch, path: t.path, local: true, startedAt: now, seenWorking: false, now: '', calls: [], feed: [], files: [] }
      t.run.endedAt ??= now
      pushFeed(t.run, { at: now, kind: 'done', text: t.run.chat || t.run.sessionId || t.run.terminalId ? '验收通过' : '手动标记完成' })
      Object.assign(t, { status: 'done', reason: undefined, doneAt: now })
    })
  }
  reopen(id: string) {
    if (this.need(id).status === 'running') throw new UserError('任务正在执行，请先停止', 'conflict')
    return this.undoable(id, (t) => {
      Object.assign(t, { status: 'todo', reason: undefined, doneAt: undefined, run: undefined })
    })
  }
  /** 归档已完成任务，并在开启同步归档会话时联动处理对应会话 */
  archive(id: string) {
    if (this.need(id).status !== 'done') throw new UserError('只有已完成的任务可以归档', 'conflict')
    const res = this.undoable(id, (t) => this.slim(t))
    const t = this.store.tasks.get(id)
    if (t) {
      this.log(`手动归档任务：${code(t)}`)
      void this.syncSessionArchive(t, true)
    }
    return res
  }
  /** 归档时精简记录，控制存储占用 */
  private slim(t: Task) {
    t.archivedAt = this.now()
    if (!t.run) return
    t.run.term = undefined
    t.run.messages = t.run.messages?.slice(-6).map((m) => ({ ...m, text: cut(m.text, 800) }))
    t.run.baseline = undefined
    t.run.feed = t.run.feed.slice(0, 12).map(({ names: _, ...f }) => f)
    t.run.files = t.run.files.slice(0, 50)
  }
  /** 恢复已归档任务到看板，并在开启同步归档会话时联动取消归档对应会话 */
  restore(id: string) {
    this.writable()
    const t = this.need(id)
    const days = this.store.settings.autoArchiveDays
    t.archivedAt = undefined
    // 超过期限的任务从恢复时重新计时，否则会立刻被再次归档
    if (days && t.doneAt && this.now() - t.doneAt > days * DAY) t.doneAt = this.now()
    this.log(`恢复归档任务：${code(t)}`)
    const view = this.view(this.touch(t))
    void this.syncSessionArchive(t, false)
    return { task: view }
  }
  /** 按同步归档会话开关联动归档或恢复任务关联会话，异常仅记录日志不阻断任务状态流转 */
  private async syncSessionArchive(t: Task, archived: boolean) {
    if (!this.store.settings.archiveChatWithTask) return
    const r = t.run
    if (!r) return
    if (r.chat) {
      const fn = archived ? this.d.chat?.archive : this.d.chat?.unarchive
      if (!fn && this.usesCodex(t)) return this.syncCodexArchive(t, archived)
      if (!fn) {
        this.log(`${archived ? '归档' : '恢复'}任务 ${code(t)} 时跳过同步${archived ? '归档' : '取消归档'}聊天会话：Orca 宿主暂未开放对应接口`)
        return
      }
      try {
        await (r.envId ? fn(r.chat, r.envId) : fn(r.chat))
        this.log(`已随任务 ${code(t)} 同步${archived ? '归档' : '取消归档'}聊天会话：${r.chat}`)
      } catch (e) {
        this.log(`随任务 ${code(t)} 同步${archived ? '归档' : '取消归档'}聊天会话失败：${textOf(e)}`)
      }
      return
    }
    if (archived) {
      if (!r.terminalId) return this.usesCodex(t) ? this.syncCodexArchive(t, true) : undefined
      const tid = r.terminalId
      this.open.delete(tid)
      r.terminalId = undefined
      this.store.put(t)
      try {
        await this.closeTerminal(tid, r.envId)
        this.log(`已随任务 ${code(t)} 归档关闭对应终端会话：${tid}`)
      } catch (e) {
        this.log(`随任务 ${code(t)} 归档关闭终端失败：${textOf(e)}`)
      }
      // 终端关闭后 Codex 才会释放会话。等待期间任务可能已被恢复，此时不再归档
      if (this.usesCodex(t) && t.archivedAt && this.store.tasks.get(t.id) === t) await this.syncCodexArchive(t, true)
      return
    }
    // 已归档的 Codex 会话不能恢复，需要先取消归档
    if (this.usesCodex(t)) {
      await this.syncCodexArchive(t, false)
      if (t.archivedAt || t.run !== r || this.store.tasks.get(t.id) !== t) return
    }
    if (!r.sessionId || r.terminalId || r.envId || !RESUMABLE.has(t.agent)) return
    try {
      const res = await this.call('agent.resume', { workspaceId: r.workspaceId, agent: t.agent, sessionId: r.sessionId })
      if (!t.archivedAt && t.run === r && res?.terminalId) {
        r.terminalId = res.terminalId
        this.touch(t)
      }
      this.log(`已随任务 ${code(t)} 恢复重新打开会话：${r.sessionId}`)
    } catch (e) {
      this.log(`随任务 ${code(t)} 恢复重新打开会话失败：${textOf(e)}`)
    }
  }
  /** 判断归档任务时会话能否跟随，供界面如实提示，规则与 syncSessionArchive 保持一致 */
  private followOf(t: Task): NonNullable<TaskView['run']>['follow'] {
    const r = t.run
    if (!r) return undefined
    const codex = this.usesCodex(t) && !!r.sessionId
    if (r.chat) return this.d.chat?.archive || codex ? 'archive' : 'none'
    if (codex) return 'archive'
    return r.terminalId || (r.sessionId && !r.envId && RESUMABLE.has(t.agent)) ? 'close' : undefined
  }
  /** 判断任务的会话是否由本机 Codex 保存，远程环境的会话无法在本机归档 */
  private usesCodex(t: Task) {
    return !!this.d.codex && t.agent === 'codex' && !!t.run && !t.run.envId
  }
  /** 记下要归档或取消归档的 Codex 会话并立即尝试一次，反向待办未执行时直接抵消 */
  private async syncCodexArchive(t: Task, archived: boolean) {
    const r = t.run!
    if (!r.sessionId) {
      this.log(`${archived ? '归档' : '恢复'}任务 ${code(t)} 时跳过同步 Codex 会话：没有记录到 Codex 会话编号`)
      return
    }
    if (r.archiving && r.archiving.to !== archived && this.codexRetryAt.get(t.id) !== Infinity) {
      r.archiving = undefined
      this.codexRetryAt.delete(t.id)
      this.store.put(t)
      this.d.post('task', this.view(t))
      this.log(`已抵消任务 ${code(t)} 尚未执行的 Codex 会话${archived ? '取消归档' : '归档'}待办`)
      return
    }
    r.archiving = { to: archived, since: this.now() }
    this.store.put(t)
    this.d.post('task', this.view(t))
    await this.queueCodexArchive(t.id, true)
  }
  /** 等待当前首次 Codex 会话归档同步尝试完成或到达短超时，返回任务最新摘要视图 */
  async waitArchiveSync(id: string, timeoutMs = ARCHIVE_SYNC_WAIT): Promise<TaskView> {
    await Promise.race([
      this.codexJobs.catch(() => {}),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.max(10, timeoutMs * this.pace))
        timer.unref?.()
      })
    ])
    return this.view(this.need(id))
  }
  /** 将任务的 Codex 会话归档待办排入队列，first 表示首次尝试，失败时记录原因 */
  private queueCodexArchive(id: string, first = false) {
    this.codexRetryAt.set(id, Infinity)
    this.codexJobs = this.codexJobs.then(() => this.applyCodexArchive(id, first)).catch((e) => this.log('同步 Codex 会话归档异常：' + textOf(e)))
    return this.codexJobs
  }
  /** 执行任务当前的 Codex 会话归档待办，失败时保留待办等待重试，完成或放弃后清除并推送最新状态 */
  private async applyCodexArchive(id: string, first: boolean) {
    const t = this.store.tasks.get(id)
    const r = t?.run
    const want = r?.archiving
    if (!t || !r?.sessionId || !want) return void this.codexRetryAt.delete(id)
    const what = `任务 ${code(t)} 的 Codex 会话 ${r.sessionId}`
    const verb = want.to ? '归档' : '取消归档'
    let note: string
    if (!this.store.settings.archiveChatWithTask) note = `「同步归档会话」已关闭，不再${verb}${what}`
    else if (want.to && [...this.store.tasks.values()].some((o) => o.id !== id && !o.archivedAt && o.run?.sessionId === r.sessionId))
      note = `${what}仍被其他未归档任务使用，暂不归档`
    else
      try {
        const result = await this.d.codex!.setArchived(r.sessionId, want.to)
        note = result === 'missing' ? `本机没有找到${what}，跳过${verb}` : result === 'already' ? `${what}已经是${want.to ? '归档' : '未归档'}状态` : `已同步${verb}${what}`
      } catch (e) {
        const waited = this.now() - want.since
        if (!(e instanceof NoCodex) && waited < ARCHIVE_GIVE_UP) {
          if (first) this.log(`${what}暂时无法${verb}，可能仍在 Orca 中打开，稍后自动重试：${textOf(e)}`)
          this.codexRetryAt.set(id, this.now() + (waited < 36e5 ? ARCHIVE_RETRY : ARCHIVE_RETRY_SLOW))
          return
        }
        note = `${verb}${what}失败：${textOf(e)}`
      }
    this.log(note)
    // 执行期间可能已经撤销或再次归档，只清除本次处理的待办
    const cur = this.store.tasks.get(id)
    if (cur?.run?.archiving !== want) return
    cur.run.archiving = undefined
    this.codexRetryAt.delete(id)
    this.store.put(cur)
    this.d.post('task', this.view(cur))
  }
  /** 重试到期的 Codex 会话归档待办，force 为真时忽略冷却时间立即抢占重试 */
  retryCodexArchive(force = false) {
    if (!this.d.codex || this.store.readOnly) return
    const now = this.now()
    for (const t of this.store.tasks.values()) {
      if (!t.run?.archiving) continue
      const retryAt = this.codexRetryAt.get(t.id) ?? 0
      if (retryAt === Infinity) continue
      if (force || retryAt <= now) void this.queueCodexArchive(t.id)
    }
  }
  /** 提取单个任务关联的本地与远程会话引用列表 */
  private sessionRefsOf(t: Task): { kind: 'chat' | 'terminal'; id: string; envId?: string; key: string; taskCode: string }[] {
    const r = t.run
    if (!r) return []
    const scope = r.envId || 'local'
    const taskCode = code(t)
    const refs: { kind: 'chat' | 'terminal'; id: string; envId?: string; key: string; taskCode: string }[] = []
    if (r.chat) refs.push({ kind: 'chat', id: r.chat, envId: r.envId, key: `chat:${scope}:${r.chat}`, taskCode })
    if (r.terminalId) refs.push({ kind: 'terminal', id: r.terminalId, envId: r.envId, key: `term:${scope}:${r.terminalId}`, taskCode })
    return refs
  }
  /** 清理单个被删任务关联的挂起定时器与临时运行态缓存 */
  private clearTaskState(id: string) {
    clearTimeout(this.posting.get(id))
    this.posting.delete(id)
    clearTimeout(this.filing.get(id))
    this.filing.delete(id)
    clearTimeout(this.reading.get(id))
    this.reading.delete(id)
    this.missing.delete(id)
    this.grace.delete(id)
    this.codexRetryAt.delete(id)
    this.worked.delete(id)
    this.readAt.delete(id)
    for (const [token, entry] of this.undos) {
      if (entry.before.id === id) this.undos.delete(token)
    }
  }
  /** 同步清理单条独占关联会话（支持本地与远程聊天会话及终端会话） */
  private async cleanupSessionRef(ref: { kind: 'chat' | 'terminal'; id: string; envId?: string; taskCode: string }): Promise<{ deleted: boolean; failure?: DeleteSessionFailure }> {
    const remote = !!ref.envId
    if (ref.kind === 'chat') {
      const del = this.d.chat?.delete
      if (!del) {
        const message = 'Orca 宿主暂未开放聊天会话删除接口，请在 Orca 侧栏手动删除'
        this.log(`删除任务 ${ref.taskCode} 关联${remote ? '远程' : '本地'}聊天会话 ${ref.id} 跳过：${message}`)
        return { deleted: false, failure: { sessionId: ref.id, taskCode: ref.taskCode, remote, message } }
      }
      try {
        await (ref.envId ? del(ref.id, ref.envId) : del(ref.id))
        this.log(`已随任务 ${ref.taskCode} 同步删除${remote ? '远程' : '本地'}聊天会话：${ref.id}`)
        return { deleted: true }
      } catch (e) {
        const msg = textOf(e)
        if (/not[_\s-]*found|no such|does not exist/i.test(msg)) {
          this.log(`任务 ${ref.taskCode} 关联聊天会话 ${ref.id} 已不存在，按已清理处理`)
          return { deleted: true }
        }
        this.log(`随任务 ${ref.taskCode} 删除${remote ? '远程' : '本地'}聊天会话 ${ref.id} 失败：${msg}`)
        return { deleted: false, failure: { sessionId: ref.id, taskCode: ref.taskCode, remote, message: msg } }
      }
    }
    this.open.delete(ref.id)
    try {
      await this.closeTerminal(ref.id, ref.envId)
      this.log(`已随任务 ${ref.taskCode} 同步关闭${remote ? '远程' : '本地'}终端会话：${ref.id}`)
      return { deleted: true }
    } catch (e) {
      const msg = textOf(e)
      if (/no live terminal|no terminal|not[_\s-]*found/i.test(msg)) {
        this.log(`任务 ${ref.taskCode} 关联终端 ${ref.id} 已关闭，按已清理处理`)
        return { deleted: true }
      }
      this.log(`随任务 ${ref.taskCode} 关闭${remote ? '远程' : '本地'}终端会话 ${ref.id} 失败：${msg}`)
      return { deleted: false, failure: { sessionId: ref.id, taskCode: ref.taskCode, remote, message: msg } }
    }
  }
  /** 永久删除单个任务并按独占/共享规则同步清理关联会话，支持任意状态 */
  async delete(id: string): Promise<DeleteResult> {
    this.writable()
    this.need(id)
    return this.deleteMany([id])
  }
  /** 批量永久删除多个任务，支持所有状态并按独占/共享规则清理关联会话 */
  async deleteMany(ids: string[]): Promise<DeleteResult> {
    this.writable()
    const uniqueIds = [...new Set((ids ?? []).map((x) => String(x ?? '').trim()).filter(Boolean))]
    if (!uniqueIds.length) throw new UserError('请选择要删除的任务', 'invalid_params')

    const targets: Task[] = []
    const skipped: DeleteSkipped[] = []
    for (const id of uniqueIds) {
      const t = this.store.tasks.get(id)
      if (!t) continue
      targets.push(t)
    }

    if (!targets.length) {
      throw new UserError('任务已经不存在', 'invalid_params')
    }

    const deletingSet = new Set(targets.map((t) => t.id))
    const remainingKeys = new Set<string>()
    for (const task of this.store.tasks.values()) {
      if (deletingSet.has(task.id)) continue
      for (const ref of this.sessionRefsOf(task)) remainingKeys.add(ref.key)
    }

    const exclusiveRefs = new Map<string, { kind: 'chat' | 'terminal'; id: string; envId?: string; taskCode: string }>()
    const retainedKeys = new Set<string>()
    for (const t of targets) {
      for (const ref of this.sessionRefsOf(t)) {
        if (remainingKeys.has(ref.key)) {
          if (!retainedKeys.has(ref.key)) {
            retainedKeys.add(ref.key)
            this.log(`保留共享会话 ${ref.id}（仍被其他任务关联），仅解除任务 ${ref.taskCode} 的关联`)
          }
        } else if (!exclusiveRefs.has(ref.key)) {
          exclusiveRefs.set(ref.key, { kind: ref.kind, id: ref.id, envId: ref.envId, taskCode: ref.taskCode })
        }
      }
    }

    this.log(`开始删除 ${targets.length} 个任务：${targets.map((t) => code(t)).join('、')}（独占会话 ${exclusiveRefs.size} 个，共享保留 ${retainedKeys.size} 个）`)
    const allImages: string[] = []
    const deletedIds: string[] = []
    for (const t of targets) {
      this.clearTaskState(t.id)
      this.store.remove(t.id)
      allImages.push(...this.imagesOf(t))
      deletedIds.push(t.id)
      this.d.post('removed', { id: t.id })
    }
    if (allImages.length) void this.cleanImages(allImages)
    void this.updateBar()

    let deletedSessions = 0
    const sessionFailures: DeleteSessionFailure[] = []
    for (const ref of exclusiveRefs.values()) {
      const outcome = await this.cleanupSessionRef(ref)
      if (outcome.deleted) deletedSessions++
      else if (outcome.failure) sessionFailures.push(outcome.failure)
    }

    this.log(`删除任务完成：已删任务 ${deletedIds.length} 个，跳过 ${skipped.length} 个，已清理会话 ${deletedSessions} 个，保留共享会话 ${retainedKeys.size} 个，会话清理异常 ${sessionFailures.length} 个`)
    return {
      deletedIds,
      skipped,
      deletedSessions,
      retainedSessions: retainedKeys.size,
      sessionFailures
    }
  }
  private imagesOf(t: Pick<Task, 'images' | 'accept'>) {
    return [...(t.images ?? []), ...(t.accept ?? []).flatMap((a) => a?.images ?? [])]
  }
  /** 清理没有任务使用的图片。复制出来的任务、可撤销的旧内容和未提交的表单也算在用 */
  async cleanImages(only?: string[]) {
    if (this.store.readOnly || only?.length === 0) return
    const used = new Set([...this.store.tasks.values(), ...[...this.undos.values()].map((u) => u.before)].flatMap((t) => this.imagesOf(t)))
    const draft = (this.ui as { modal?: { init?: Partial<TaskInput> & { line?: Check } } } | null)?.modal?.init
    if (draft) for (const id of this.imagesOf({ images: draft.images, accept: [...(draft.accept ?? []), ...(draft.line ? [draft.line] : [])] })) used.add(id)
    await this.images.clean(used, only).catch((e) => this.log('清理图片失败：' + textOf(e)))
  }
  /** 保存看板设置，支持兼容单传自动归档天数或按字段增量更新归档与新建任务默认配置 */
  saveSettings(input: number | (Partial<Omit<Settings, 'taskDefaults'>> & { taskDefaults?: TaskDefaults | null })): Settings {
    this.writable()
    const patch: Partial<Omit<Settings, 'taskDefaults'>> & { taskDefaults?: TaskDefaults | null } =
      typeof input === 'number' ? { autoArchiveDays: input } : input ?? {}
    const days = patch.autoArchiveDays ?? this.store.settings.autoArchiveDays
    if (![0, 3, 7, 30].includes(days)) throw new UserError('不支持的天数', 'invalid_params')
    const archiveChatWithTask =
      typeof patch.archiveChatWithTask === 'boolean' ? patch.archiveChatWithTask : this.store.settings.archiveChatWithTask
    const hasTaskDefaults = Object.hasOwn(patch, 'taskDefaults')
    const taskDefaults = hasTaskDefaults
      ? patch.taskDefaults === null
        ? undefined
        : normalizeTaskDefaults(patch.taskDefaults)
      : this.store.settings.taskDefaults
    this.store.settings = {
      autoArchiveDays: days,
      archiveChatWithTask,
      ...(taskDefaults ? { taskDefaults } : {})
    }
    this.store.saveMeta()
    this.log(
      `更新看板设置：autoArchiveDays=${days}，archiveChatWithTask=${archiveChatWithTask}，taskDefaults=${JSON.stringify(taskDefaults ?? null)}`
    )
    this.sweep()
    this.d.post('meta', this.meta())
    return this.store.settings
  }
  /** 自动归档已到期的已完成任务，并按配置同步归档会话 */
  sweep() {
    const days = this.store.settings.autoArchiveDays
    if (!days || this.store.readOnly) return
    for (const t of this.store.tasks.values()) {
      if (t.status !== 'done' || t.archivedAt || !t.doneAt || this.now() - t.doneAt <= days * DAY) continue
      this.slim(t)
      this.touch(t)
      this.log(`到期自动归档任务：${code(t)}`)
      void this.syncSessionArchive(t, true)
    }
  }

  /* ---------- 会话信号 ---------- */
  private tracked() {
    return [...this.store.tasks.values()].filter((t) => t.run && !t.archivedAt && (t.status === 'running' || t.status === 'pending'))
  }
  private match(e: StatusEvent) {
    const list = this.tracked()
    const t =
      list.find((x) => x.run!.chat && e.paneKey?.includes(x.run!.chat)) ??
      list.find((x) => e.sessionId && x.run!.sessionId === e.sessionId) ??
      list.find((x) => e.terminalId && x.run!.terminalId === e.terminalId) ??
      list.find((x) => e.workspaceListId && !x.run!.terminalId && !x.run!.chat && x.run!.confirmBy && x.run!.workspaceId === e.workspaceListId && x.run!.workspaceId !== x.workspaceId)
    if (!t) return e.state === 'working' ? this.resumed(e) : undefined
    const r = t.run!
    if (e.terminalId) r.terminalId = e.terminalId
    if (e.sessionId && r.sessionId !== e.sessionId) {
      r.sessionId = e.sessionId
      this.touch(t, true)
    }
    return t
  }
  /** 验收以后又在原来的会话里继续：任务重新开始。终端可能已经挪作他用，所以只看聊天会话 */
  private resumed(e: StatusEvent) {
    return [...this.store.tasks.values()].find((x) => x.status === 'done' && !x.archivedAt && x.run?.chat && e.paneKey?.includes(x.run.chat))
  }
  /** 启动请求返回前就可能收到信号，先暂存再补放 */
  private park(apply: () => boolean) {
    const at = this.now()
    this.orphans = this.orphans.filter((o) => at - o.at < ORPHAN_FOR).slice(-100)
    this.orphans.push({ at, apply })
  }
  private replay() {
    const at = this.now()
    const list = this.orphans.filter((o) => at - o.at < ORPHAN_FOR)
    this.orphans = list.filter((o) => !o.apply())
  }
  onStatus(e: StatusEvent) {
    if (e.sessionId) this.waiters.get(e.sessionId)?.()
    const apply = () => {
      const t = this.match(e)
      if (t) this.apply(t, e.state, e.mainAgent?.outcome)
      return !!t
    }
    if (!apply()) this.park(apply)
  }
  private apply(t: Task, state: StatusEvent['state'], outcome?: string) {
    const r = t.run!
    this.missing.delete(t.id)
    if (state === 'working') {
      if (r.halt && this.now() < r.halt) return
      if (r.chat) this.queueChat(t)
      return this.onWorking(t, r)
    }
    if (state !== 'done') return this.onWaiting(t, r)
    r.halt = undefined

    if (r.terminalId) this.open.delete(r.terminalId)
    if (!r.seenWorking) {
      // 聊天会话启动失败时不会经过工作状态
      if (r.chat && t.status === 'running') return void this.finish(t)
      // 启动后的空闲信号：命令行已就绪，任务内容还没有提交，不能当作完成
      if (t.status === 'pending' && t.reason === 'start') {
        Object.assign(t, { status: 'running', reason: undefined })
        Object.assign(r, { ask: undefined, endedAt: undefined, confirmBy: this.now() + START_WAIT, now: 'Agent 已就绪，正在读取任务' })
        this.touch(t)
      } else if (t.status === 'running' && r.now.startsWith('正在启动')) {
        r.now = 'Agent 已就绪，正在读取任务'
        this.touch(t, true)
      }
      return
    }
    if (t.status === 'pending' && !r.interactive && t.reason !== 'permission') {
      if (r.chat) this.queueChat(t)
      return
    }
    void this.finish(t, outcome === 'failure' ? 'failed' : outcome === 'interruption' || outcome === 'cancellation' ? 'stopped' : undefined)
  }
  private onWorking(t: Task, r: Run) {
    const waited = !!r.confirmBy
    this.worked.set(t.id, this.now())
    r.confirmBy = undefined
    r.seenWorking = true
    if (t.status === 'pending' || t.status === 'done') {
      const at = r.chat ? '会话' : '终端'
      const how: Partial<Record<Reason, string>> = { permission: `你在${at}里处理了请求`, start: 'Agent 已启动' }
      pushFeed(r, {
        at: this.now(),
        kind: t.reason === 'start' ? 'start' : 'reply',
        text: r.interactive ? `你在${at}里回答了问题` : (how[t.reason!] ?? `你在${at}里继续了工作`)
      })
      Object.assign(r, { endedAt: undefined, ask: undefined, interactive: undefined, now: '正在思考' })
      Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined })
      this.touch(t)
    } else if (waited) {
      if (/^(正在启动|正在处理|Agent 已就绪)/.test(r.now)) r.now = '正在思考'
      this.touch(t, true)
    }
  }
  /** waiting 与 blocked 都表示需要人处理，出现哪一个取决于 Agent */
  private onWaiting(t: Task, r: Run) {
    const calls = (r.terminalId && this.open.get(r.terminalId)) || []
    const call = calls.findLast((c) => kindOf(c.tool) === 'ask') ?? calls.at(-1)
    // 一轮已经结束，没有未完成工具的等待只是空闲提示
    if (t.status === 'pending' && t.reason !== 'start' && !call) return
    r.confirmBy = undefined
    r.seenWorking = true
    const asking = !!call && kindOf(call.tool) === 'ask'
    const text = asking ? questionText(call.tool, call.input) : r.chat ? `${agentName(t.agent)} 在等你确认一项请求，请到会话里处理。` : permissionText(call?.tool, call?.input, r.path)
    if (t.status === 'pending' && r.ask === text) return
    r.interactive = asking || undefined
    this.pend(t, asking ? 'question' : 'permission', text, {
      kind: 'ask',
      text: asking ? '提出问题' : '请求授权',
      detail: call && !asking ? describe(call.tool, call.input, r.path).target || undefined : undefined
    })
    void this.tail(t.id).then(() => this.touch(t, true), () => {})
  }
  private pend(t: Task, reason: Reason, ask: string, feed: Pick<Run['feed'][number], 'kind' | 'text' | 'detail'>) {
    const r = t.run!
    const now = this.now()
    if (reason !== 'question') r.interactive = undefined
    Object.assign(r, { ask, endedAt: now, confirmBy: undefined })
    pushFeed(r, { at: now, ...feed })
    Object.assign(t, { status: 'pending', reason })
    this.touch(t)
  }
  /** 一轮结束：读取最后的回复，决定是等确认还是等验收 */
  private async finish(t: Task, forced?: 'failed' | 'stopped') {
    const r = t.run!
    const at = this.now()
    this.grace.set(t.id, at + 5e3)
    await this.sleep(800)
    let msg = ''
    let error = ''
    if (r.chat) {
      const m = await this.readChat(t, true)
      ;({ said: msg, error } = turnOf(m.messages ?? []))
      // 启动途中的空闲信号，内容还没有出现
      if (!r.seenWorking && !error) return
    } else if (r.terminalId)
      try {
        const { lines } = await this.call('terminal.read', { terminalId: r.terminalId, maxLines: 400 })
        r.term = cleanScreen(lines) || r.term
        msg = lastMessage(lines)
        error = errorLine(lines)
      } catch {
        // 读不到终端时使用通用说明
      }
    // 等待期间用户可能已经停止、重新执行或继续对话
    const waiting = t.status === 'pending' && (r.interactive || t.reason === 'permission')
    if (t.run !== r || (t.status !== 'running' && !waiting) || (this.worked.get(t.id) ?? 0) > at) return
    const mark = splitMark(msg)
    msg = mark.text
    r.result = msg || r.result
    r.interactive = undefined
    if (error) {
      const how = badModel(error) || /selected model/i.test(error) ? `${t.model ?? '默认模型'} 不可用，请编辑任务换一个模型，再重新执行。` : ''
      this.pend(t, 'failed', [how, error].filter(Boolean).join('\n'), { kind: 'fail', text: '执行失败' })
    } else if (forced === 'failed') this.pend(t, 'failed', msg || `Agent 报告执行失败，请查看${r.chat ? '会话' : '终端输出'}。`, { kind: 'fail', text: '执行失败' })
    else if (forced === 'stopped') this.pend(t, 'stopped', '执行被中断，会话仍然保留，可以继续。', { kind: 'stop', text: '执行被中断' })
    else if (!mark.done && asksQuestion(msg)) this.pend(t, 'question', msg, { kind: 'ask', text: '等你确认' })
    // 停下来却没有报告完成，多半只做完了其中一步，不能提示验收
    else if (!mark.done && msg && r.marks && !r.reported) this.pend(t, 'paused', msg, { kind: 'ask', text: 'Agent 停下了，没有报告任务完成' })
    else this.pend(t, 'review', msg || '本轮执行已结束，请检查结果。', { kind: 'done', text: '本轮执行结束' })
    if (mark.done && !error && !forced) r.reported = true
    void this.collectFiles(t)
  }

  /* ---------- 聊天内容 ---------- */
  /** 执行期间的状态事件很密，间隔读取即可 */
  private queueChat(t: Task) {
    if (this.reading.has(t.id)) return
    this.reading.set(
      t.id,
      setTimeout(() => {
        this.reading.delete(t.id)
        void this.readChat(t)
      }, 2500 * this.pace)
    )
  }
  private async readChat(t: Task, done = false) {
    const r = t.run!
    this.readAt.set(t.id, this.now())
    const entries = await (r.envId ? this.d.chat!.read(r.chat!, r.envId) : this.d.chat!.read(r.chat!)).catch(() => undefined)
    if (!entries || t.run !== r) return r
    const before = JSON.stringify([r.messages, r.now])
    const now = r.now
    const n = chatActivity(r, entries, this.now())
    if (done || t.status !== 'running') r.now = now
    r.messages = toMessages(entries)
    if (n) this.queueFiles(t)
    if (JSON.stringify([r.messages, r.now]) !== before) this.touch(t, true)
    return r
  }
  /** 远程 5 秒轮询下，若 Agent 在两次轮询间隙完成并回到 done，通过读取会话校验本轮确有新产出以打破快完成死锁 */
  private async confirmRemoteFastDone(t: Task, r: Run) {
    const beforeTools = r.calls.reduce((sum, [, c]) => sum + c, 0)
    await this.readChat(t, true)
    if (t.run !== r || t.status !== 'running') return false
    const msgs = r.messages ?? []
    const { said, error } = turnOf(msgs)
    const afterTools = r.calls.reduce((sum, [, c]) => sum + c, 0)
    const freshTools = afterTools - beforeTools
    const replied = (r.turnBase ?? 0) > 0 || r.feed[0]?.kind === 'reply'
    if (replied) {
      const users = msgs.filter((m) => m.role === 'user').length
      return users > (r.turnBase ?? 0) && !!(said || error)
    }
    return !!(said || error || freshTools > 0)
  }

  onTool(phase: 'before' | 'after', e: ToolEvent) {
    const id = e.terminalId
    if (!id) return
    const apply = () => {
      const t = this.tracked().find((x) => x.run!.terminalId === id)
      if (!t) return false
      const r = t.run!
      const list = this.open.get(id) ?? []
      const kind = kindOf(e.tool)
      if (phase === 'before') {
        this.worked.set(t.id, this.now())
        this.open.set(id, [...list, e].slice(-20))
        addActivity(r, describe(e.tool, e.input, r.path), this.now())
        this.touch(t, true)
        return true
      }
      const i = list.findIndex((c) => (e.callId && c.callId ? c.callId === e.callId : c.tool === e.tool))
      if (i >= 0) this.open.set(id, list.toSpliced(i, 1))
      if (kind === 'edit') {
        const set = this.edits.get(r) ?? new Set()
        for (const f of editedFiles(e.tool, e.input, r.path)) set.add(f)
        this.edits.set(r, set)
      }
      if (kind === 'edit' || kind === 'run') this.queueFiles(t)
      return true
    }
    if (!apply()) this.park(apply)
  }

  /* ---------- 文件变更 ---------- */
  private queueFiles(t: Task) {
    if (this.filing.has(t.id)) return
    const timer = setTimeout(() => {
      this.filing.delete(t.id)
      void this.collectFiles(t)
    }, 4e3 * this.pace)
    this.filing.set(t.id, timer)
  }
  private async collectFiles(t: Task) {
    const r = t.run
    if (!r?.local) return
    const all = await this.git.changes(r.path, r.base)
    const files: FileChange[] = all
      ? this.git.sinceBaseline(all, r.baseline)
      : [...(this.edits.get(r) ?? [])].map((path) => ({ path, add: -1, del: -1 }))
    if (t.run !== r || t.archivedAt || JSON.stringify(files) === JSON.stringify(r.files)) return
    r.files = files
    this.touch(t, true)
  }

  /* ---------- 对账 ---------- */
  /** 每 5 秒一次。崩溃和关闭终端没有事件，只能主动核对 */
  async tick() {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.checkStart()
      await this.reconcile()
      // 状态没有变化时也要看到新的回复
      for (const t of this.tracked())
        if (t.run!.chat && t.status === 'running' && this.now() - (this.readAt.get(t.id) ?? 0) > 1e4) await this.readChat(t)
      this.store.retry()
      this.retryCodexArchive()
    } catch (e) {
      this.log('对账失败：' + textOf(e))
    } finally {
      this.ticking = false
    }
  }
  private async checkStart() {
    for (const t of this.tracked()) {
      const r = t.run!
      if (t.status !== 'running' || !r.confirmBy) continue
      const late = this.now() >= r.confirmBy
      // 命令不存在时终端会立刻报错，不必等到超时
      if (!late && (this.busy.has(t.id) || this.now() - r.startedAt < 3e3 || !r.now.startsWith('正在启动'))) continue
      await this.tail(t.id)
      if (!r.confirmBy || t.status !== 'running') continue
      if (r.chat && turnOf(r.messages ?? []).error) {
        void this.finish(t)
        continue
      }
      if (commandMissing(r.term ?? '')) {
        this.pend(t, 'failed', `这台电脑上没有 ${agentName(t.agent)} 的命令。请先安装并登录，再重新执行。`, { kind: 'fail', text: '没有找到命令' })
        continue
      }
      if (!late) continue
      const replied = r.feed[0]?.kind === 'reply'
      const text = `${replied ? '回复发出后' : '启动后'}没有收到 ${agentName(t.agent)} 的响应。可能还没有安装或登录，也可能需要在${r.chat ? '会话' : '终端'}里确认目录授权。`
      this.pend(t, 'start', text, { kind: 'fail', text: '没有收到响应' })
    }
  }
  private async reconcile() {
    const settled: (Reason | undefined)[] = ['stopped', 'lost', 'failed', 'start']
    const localGroups = new Map<string, Task[]>()
    const remoteGroups = new Map<string, Task[]>()
    for (const t of this.tracked()) {
      if (this.busy.has(t.id) || (t.status === 'pending' && ((!t.run!.terminalId && !t.run!.chat) || settled.includes(t.reason)))) continue
      const r = t.run!
      if (r.envId) {
        remoteGroups.set(r.envId, [...(remoteGroups.get(r.envId) ?? []), t])
      } else {
        localGroups.set(r.workspaceId, [...(localGroups.get(r.workspaceId) ?? []), t])
      }
    }
    // 已完成的远程聊天任务若在远端被用户继续对话，也纳入同批对账拉回「进行中」
    for (const t of this.store.tasks.values()) {
      if (t.status !== 'done' || t.archivedAt || !t.run?.chat || !t.run.envId || this.busy.has(t.id)) continue
      remoteGroups.set(t.run.envId, [...(remoteGroups.get(t.run.envId) ?? []), t])
    }
    for (const [workspaceId, list] of localGroups) {
      let agents: Any[] = []
      try {
        agents = (await this.call('agents.list', { workspaceId })).agents
      } catch (e) {
        if (['rate_limited', 'unavailable', 'timeout'].includes((e as { code?: string }).code ?? '')) continue
      }
      for (const t of list) {
        if (this.busy.has(t.id)) continue
        const r = t.run!
        const a =
          agents.find((x) => r.chat && (x.orcaSessionId === r.chat || x.paneKey?.includes(r.chat))) ??
          agents.find((x) => r.sessionId && x.sessionId === r.sessionId) ??
          agents.find((x) => r.terminalId && x.terminalId === r.terminalId)
        if (a) this.sync(t, r, a)
        else await this.gone(t, r, workspaceId)
      }
    }
    for (const [envId, list] of remoteGroups) {
      if (!this.d.chat?.listAgents) continue
      let agents: RemoteAgentState[]
      try {
        agents = await this.d.chat.listAgents(envId)
      } catch {
        // 远程网络短暂抖动或离线，跳过本轮绝不误标断开
        continue
      }
      for (const t of list) {
        if (this.busy.has(t.id)) continue
        const r = t.run!
        const a = agents.find((x) => (r.chat && (x.orcaSessionId === r.chat || x.paneKey?.includes(r.chat))) || (r.sessionId && x.sessionId === r.sessionId))
        if (t.status === 'done') {
          if (a?.state === 'working') this.apply(t, 'working')
          continue
        }
        if (a) {
          if (t.status === 'running' && a.state === 'done' && !r.seenWorking) {
            this.missing.delete(t.id)
            if (await this.confirmRemoteFastDone(t, r)) {
              r.seenWorking = true
              r.confirmBy = undefined
              void this.finish(t)
            }
          } else {
            this.sync(t, r, a)
          }
        } else {
          await this.goneRemote(t, r)
        }
      }
    }
  }
  /** 远程会话暂未出现在 agent list 时，通过 showAgent / read 二次核实，不触碰本机 terminal.list */
  private async goneRemote(t: Task, r: Run) {
    if (r.confirmBy && t.status === 'running') return
    const old = r.startedAt < this.bootAt
    if (old && this.now() - this.bootAt < BOOT_WAIT) return
    const n = (this.missing.get(t.id) ?? 0) + 1
    this.missing.set(t.id, n)
    if (n < 2) return
    this.missing.delete(t.id)
    if (r.chat && r.envId) {
      const shown = await this.d.chat?.showAgent?.(r.chat, r.envId).catch(() => null)
      if (shown) {
        this.sync(t, r, shown)
        return
      }
      const readable = await this.d.chat?.read(r.chat, r.envId).then((e) => e.length > 0, () => false)
      if (readable) {
        if (t.status === 'pending' && !r.interactive && t.reason !== 'permission') return
        if (t.status === 'running' && (r.seenWorking || (await this.confirmRemoteFastDone(t, r)))) {
          r.seenWorking = true
          r.confirmBy = undefined
          void this.finish(t)
          return
        }
      }
    }
    if (t.status === 'pending' && !r.interactive && t.reason !== 'permission') return
    if (old) this.pend(t, 'lost', 'Orca 重启后没有找到原来的远程会话，已经写入的改动还在。可以继续会话，或者重新执行。', { kind: 'stop', text: '会话已断开' })
    else this.pend(t, 'stopped', '远程会话已经关闭，执行随之中断。已经写入的改动还在。', { kind: 'stop', text: '会话已关闭' })
  }
  /** 会话还在：补上漏掉的状态变化 */
  private sync(t: Task, r: Run, a: Any) {
    this.missing.delete(t.id)
    if (a.terminalId) r.terminalId = a.terminalId
    if (a.sessionId) r.sessionId = a.sessionId
    if ((this.grace.get(t.id) ?? 0) > this.now()) return
    const off = t.status === 'running' ? (a.state === 'working' ? !!r.confirmBy : a.state !== 'done' || r.seenWorking) : a.state === 'working'
    if (off) this.apply(t, a.state)
  }
  private async gone(t: Task, r: Run, workspaceId: string) {
    // 还在启动，由启动检查负责
    if (r.confirmBy && t.status === 'running') return
    const old = r.startedAt < this.bootAt
    if (old && this.now() - this.bootAt < BOOT_WAIT) return
    const n = (this.missing.get(t.id) ?? 0) + 1
    this.missing.set(t.id, n)
    if (n < 2) return
    this.missing.delete(t.id)
    // 本机聊天会话未出现在宿主 agents.list 时，优先通过 showAgent 与只读 read 核实真实状态
    if (r.chat && this.d.chat) {
      const shown = await this.d.chat.showAgent?.(r.chat).catch(() => null)
      if (shown) {
        this.sync(t, r, shown)
        return
      }
      const entries = await this.d.chat.read(r.chat).catch(() => undefined)
      if (entries && entries.length > 0) {
        if (t.status === 'pending' && !r.interactive && t.reason !== 'permission') return
        const before = r.calls.reduce((sum, [, c]) => sum + c, 0)
        await this.readChat(t)
        const after = r.calls.reduce((sum, [, c]) => sum + c, 0)
        const tail = entries.at(-1)
        // 仍有新增工具调用或末尾为工具执行时，说明会话在后台继续工作，保持进行中
        if (after > before || tail?.kind === 'tool') return
        if (t.status === 'running' && r.seenWorking) {
          void this.finish(t)
          return
        }
      }
    }
    const terminals: Any[] = await this.call('terminal.list', { workspaceId }).then((x) => x.terminals, () => [])
    const exists = !!r.terminalId && terminals.some((x) => x.id === r.terminalId)
    if (t.status === 'pending' && !r.interactive && t.reason !== 'permission') {
      // 等验收的任务不受影响，回复时会自动恢复会话
      if (exists || r.chat) return
      r.terminalId = undefined
      this.touch(t, true)
      return
    }
    if (exists) {
      await this.tail(t.id)
      this.pend(t, 'failed', `${agentName(t.agent)} 已经退出，任务没有正常结束。请查看终端输出。`, { kind: 'fail', text: 'Agent 意外退出' })
    } else {
      r.terminalId = undefined
      if (old) this.pend(t, 'lost', 'Orca 重启后没有找到原来的会话，已经写入的改动还在。可以继续会话，或者重新执行。', { kind: 'stop', text: '会话已断开' })
      else {
        const what = r.chat ? '会话' : '终端'
        this.pend(t, 'stopped', `${what}已经关闭，执行随之中断。已经写入的改动还在。`, { kind: 'stop', text: `${what}已关闭` })
      }
    }
    void this.collectFiles(t)
  }
}
