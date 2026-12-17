// Orca 任务看板本机 HTTP 桥接服务：供外部会话通过 MCP 安全调用建单、查单与打开看板
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { Agent, Priority, Status, Task, TaskDefaults, Workspace } from '../shared/types.ts'
import { code, findProjects } from '../shared/util.ts'
import { normalizeOrcaSessionId } from './chat.ts'
import { type Service, UserError } from './service.ts'

export interface BridgeInfo {
  port: number
  token: string
  pid: number
  version: string
}

export interface BridgeDeps {
  service: Service
  openBoard: () => Promise<string | undefined>
  log?: (message: string) => void
  dir?: string
  version?: string
}

const MAX_BODY = 1024 * 1024
const STATUS_LABEL: Record<Status, string> = { todo: '未开始', running: '进行中', pending: '待处理', done: '已完成' }
const PRIORITIES = new Set<Priority>(['urgent', 'high', 'normal', 'low'])

/** 返回默认本机桥接配置目录 */
export function defaultBridgeDir(): string {
  return process.env.ORCA_TASKS_BRIDGE_DIR || path.join(os.homedir(), '.orca-tasks')
}

/** 归一化文件路径便于跨平台前缀匹配 */
function normalizeMatchPath(raw: string): string {
  const cleaned = raw.replace(/[\\/]+/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' || /^[a-z]:/i.test(cleaned) ? cleaned.toLowerCase() : cleaned
}

/** 格式化单条任务为面向会话工具的精简摘要 */
function formatTaskSummary(task: Task) {
  return {
    code: code(task),
    title: task.title,
    project: task.projectName,
    status: STATUS_LABEL[task.status],
    priority: task.priority,
    due: task.due,
    waiting_for: task.status === 'pending' ? task.run?.ask?.slice(0, 300) : undefined
  }
}

/** 解析目标环境可用 Agent、模型与推理强度配置，未显式指定时应用新建任务默认设置 */
function pickAgentForWorkspace(
  service: Service,
  workspace: Workspace,
  defaults: TaskDefaults | undefined,
  requested: { agent?: string; model?: string; effort?: string }
): { agent: string; model?: string; effort?: string } {
  const envAgents: Agent[] = workspace.envId
    ? service.envs.find((e) => e.id === workspace.envId)?.agents ?? service.agents
    : service.agents
  const list = envAgents.length ? envAgents : service.agents
  const want = requested.agent?.trim().toLowerCase()
  const matched = want ? list.find((a) => a.id.toLowerCase() === want || a.name.toLowerCase() === want) : undefined
  const defaultAgentId = defaults?.agent
  const chosen =
    matched ??
    (defaultAgentId ? list.find((a) => a.id === defaultAgentId && a.installed) : undefined) ??
    list.find((a) => a.id === 'codex' && a.installed) ??
    list.find((a) => a.installed) ??
    list[0]
  const agent = chosen?.id ?? want ?? 'codex'
  const models = chosen?.models ?? []
  const sameAsDefaultAgent = !defaultAgentId || defaultAgentId === agent
  const reqModel = requested.model?.trim()
  const matchedReqModel = reqModel ? models.find((m) => m.id === reqModel || m.name.toLowerCase() === reqModel.toLowerCase())?.id : undefined
  const model =
    matchedReqModel ??
    (sameAsDefaultAgent && defaults?.model && models.some((m) => m.id === defaults.model)
      ? defaults.model
      : chosen?.badDefault
        ? models[0]?.id
        : undefined)
  const modelObj = model ? models.find((m) => m.id === model) : undefined
  const reqEffort = requested.effort?.trim()
  const validEffort = (val?: string) => !!val && (!modelObj?.efforts?.length || modelObj.efforts.some((e) => e.value === val))
  const effort = model
    ? validEffort(reqEffort)
      ? reqEffort
      : sameAsDefaultAgent && defaults?.model === model && validEffort(defaults?.effort)
        ? defaults.effort
        : undefined
    : undefined
  return { agent, model, effort }
}

/** 从已注册工作区与项目中解析建单目标工作区 */
function resolveWorkspace(service: Service, projectParam: string, preferWorkspaceId?: string): Workspace {
  const want = projectParam.trim()
  const isCurrentPlaceholder = !want || want === '当前会话项目' || want.toLowerCase() === 'current'
  if (isCurrentPlaceholder) {
    const preferred = preferWorkspaceId ? service.workspaces.find((w) => w.id === preferWorkspaceId) : undefined
    const fallback = preferred ?? service.workspaces[0]
    if (fallback) return fallback
    throw new UserError('还没有可用项目，请先在 Orca 中添加项目后再建单', 'invalid_params')
  }
  const normalizedWant = normalizeMatchPath(want)
  const byPath = service.workspaces
    .filter((w) => w.path && (normalizedWant + '/').startsWith(normalizeMatchPath(w.path) + '/'))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (byPath) return byPath

  const named = findProjects(service.projects, want)
  const exact = named.filter((p) => p.name.toLowerCase() === want.toLowerCase())
  const pickedProject = exact.length === 1 ? exact[0] : named.length === 1 ? named[0] : undefined
  if (pickedProject) {
    const ws = service.workspaces.find((w) => w.projectId === pickedProject.id)
    if (ws) return ws
  }
  const choices = (named.length ? named : service.projects).slice(0, 30).map((p) => p.name).join('、')
  throw new UserError(`请指定项目。可选：${choices || '还没有项目，请先在 Orca 里添加'}`, 'invalid_params')
}

/** 读取 HTTP 请求体并解析为 JSON 对象 */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY) throw new UserError('请求体过大', 'too_large')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new UserError('请求体不是有效的 JSON', 'invalid_params')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UserError('请求体必须是 JSON 对象', 'invalid_params')
  }
  return parsed as Record<string, unknown>
}

/** 输出标准 JSON 响应 */
function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

/** 本机环回 HTTP 桥接服务器，负责鉴权并将 MCP 工具请求委派给 Service */
export class Bridge {
  private deps: BridgeDeps
  private dir: string
  private file: string
  private token: string
  private server: Server | undefined
  private port = 0

  constructor(deps: BridgeDeps) {
    this.deps = deps
    this.dir = deps.dir ?? defaultBridgeDir()
    this.file = path.join(this.dir, 'bridge.json')
    this.token = randomBytes(24).toString('hex')
  }

  /** 启动本机环回监听并原子写入桥接信息文件 */
  async start(): Promise<BridgeInfo> {
    if (this.server) return { port: this.port, token: this.token, pid: process.pid, version: this.deps.version ?? '1.0.0' }
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res)
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const addr = server.address()
    if (!addr || typeof addr === 'string') {
      server.close()
      throw new Error('无法获取本机桥接监听端口')
    }
    this.server = server
    this.port = addr.port
    const info: BridgeInfo = {
      port: this.port,
      token: this.token,
      pid: process.pid,
      version: this.deps.version ?? '1.0.0'
    }
    await mkdir(this.dir, { recursive: true })
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmp, JSON.stringify(info, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    await rename(tmp, this.file)
    this.deps.log?.(`本机建单桥接已启动：127.0.0.1:${this.port}`)
    return info
  }

  /** 停止桥接服务并清理属于当前进程的桥接描述文件 */
  async close(): Promise<void> {
    const server = this.server
    this.server = undefined
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    try {
      const text = await readFile(this.file, 'utf8')
      const data = JSON.parse(text) as Partial<BridgeInfo>
      if (data.token === this.token && data.pid === process.pid) {
        await rm(this.file, { force: true })
      }
    } catch {
      // 文件已不存在或已被新实例替换时忽略清理错误
    }
    this.deps.log?.('本机建单桥接已停止')
  }

  /** 校验请求来源与鉴权令牌并分发至具体工具方法 */
  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST' || req.url !== '/rpc') {
      sendJson(res, 404, { error: { code: 'not_found', message: '未找到接口' } })
      return
    }
    const auth = req.headers.authorization
    if (auth !== `Bearer ${this.token}`) {
      this.deps.log?.('本机建单桥接拒绝了未授权请求')
      sendJson(res, 401, { error: { code: 'unauthorized', message: '未授权的桥接请求' } })
      return
    }
    try {
      const body = await readJsonBody(req)
      const method = typeof body.method === 'string' ? body.method : ''
      const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>
      const result = await this.dispatch(method, params)
      sendJson(res, 200, { result })
    } catch (error) {
      const codeName = error instanceof UserError ? error.code : 'action_failed'
      const message = (error as Error)?.message ?? String(error)
      if (!(error instanceof UserError)) this.deps.log?.(`本机建单桥接执行失败：${message}`)
      sendJson(res, error instanceof UserError ? 400 : 500, { error: { code: codeName, message } })
    }
  }

  /** 按方法名执行建单、查单或打开看板逻辑 */
  private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'tool.create') return this.createTask(params)
    if (method === 'tool.list') return this.listTasks(params)
    if (method === 'board.open') return this.openBoard()
    throw new UserError(`不支持的桥接方法 ${method}`, 'invalid_params')
  }

  /** 供外部会话调用：在 Orca 看板中创建任务，支持按需立即启动或绑定已有 Orca 会话 */
  private async createTask(params: Record<string, unknown>) {
    const service = this.deps.service
    const title = String(params.title ?? '').trim()
    if (!title) throw new UserError('请填写任务标题', 'invalid_params')
    const rawSessionInput =
      typeof params.orcaSessionId === 'string' && params.orcaSessionId.trim()
        ? params.orcaSessionId.trim()
        : typeof params.orcaTabId === 'string' && params.orcaTabId.trim()
          ? params.orcaTabId.trim()
          : ''
    const normalizedSessionId = rawSessionInput ? normalizeOrcaSessionId(rawSessionInput) : ''
    if (rawSessionInput && !normalizedSessionId) throw new UserError('请提供有效的 Orca 会话编号', 'invalid_params')

    const snap = await service.snapshot()
    const inspected = normalizedSessionId ? await service.inspectSession(normalizedSessionId) : undefined
    const projectInput = String(params.project ?? '').trim()
    const matchedBySession =
      !projectInput && inspected?.info?.worktreeId
        ? service.workspaces.find((w) => w.id === inspected.info!.worktreeId || w.rawId === inspected.info!.worktreeId)
        : undefined
    const workspace = matchedBySession ?? resolveWorkspace(service, projectInput, snap.prefer.workspaceId)
    const defaults = snap.settings.taskDefaults
    const explicitAgent = typeof params.agent === 'string' && params.agent.trim() ? params.agent.trim() : undefined
    const chosen = pickAgentForWorkspace(service, workspace, defaults, {
      agent: explicitAgent ?? inspected?.info?.agent,
      model: typeof params.model === 'string' ? params.model : undefined,
      effort: typeof params.effort === 'string' ? params.effort : undefined
    })
    // 绑定已有会话且未显式覆盖 agent 时，保留原会话真实 Agent 标识而不回退默认列表
    const boundAgent = normalizedSessionId && !explicitAgent && inspected?.info?.agent ? inspected.info.agent : chosen.agent
    const rawPriority = typeof params.priority === 'string' ? (params.priority as Priority) : undefined
    const priority: Priority = rawPriority && PRIORITIES.has(rawPriority) ? rawPriority : defaults?.priority ?? 'normal'
    const accept = (Array.isArray(params.acceptance) ? params.acceptance : [])
      .map((item) => ({ text: String(item ?? '').trim(), done: false }))
      .filter((item) => item.text)
    const saved = await service.save({
      title,
      desc: typeof params.description === 'string' ? params.description : '',
      accept,
      projectId: workspace.projectId,
      workspaceId: workspace.id,
      agent: boundAgent,
      model: boundAgent === chosen.agent ? chosen.model : undefined,
      effort: boundAgent === chosen.agent ? chosen.effort : undefined,
      priority,
      worktree: !!params.worktree,
      start: typeof params.start === 'string' ? params.start : undefined,
      due: typeof params.due === 'string' ? params.due : undefined,
      run: normalizedSessionId ? false : !!params.run,
      ...(normalizedSessionId ? { orcaSessionId: normalizedSessionId } : {})
    })
    const created = saved.task
    this.deps.log?.(
      `本机建单桥接已创建任务：${code(created)} ${created.title}（${created.projectName}，agent=${created.agent}，model=${created.model ?? 'default'}，effort=${created.effort ?? 'default'}，priority=${created.priority}，run=${!normalizedSessionId && !!params.run}${normalizedSessionId ? `，orcaSessionId=${normalizedSessionId}` : ''}）`
    )
    return {
      code: code(created),
      title: created.title,
      project: created.projectName,
      status: STATUS_LABEL[created.status],
      priority: created.priority,
      due: created.due,
      ...(normalizedSessionId ? { orcaSessionId: normalizedSessionId } : {}),
      error: saved.error
    }
  }

  /** 供外部会话调用：按状态查询未归档任务列表 */
  private async listTasks(params: Record<string, unknown>) {
    const service = this.deps.service
    const snap = await service.snapshot()
    const status = typeof params.status === 'string' ? params.status : ''
    const all = snap.tasks
      .filter((t) => !t.archivedAt && (!status || t.status === status))
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return {
      total: all.length,
      tasks: all.slice(0, 50).map((t) => formatTaskSummary(t as unknown as Task))
    }
  }

  /** 供外部会话调用：打开 Orca 任务看板并返回当前概况 */
  private async openBoard() {
    const err = await this.deps.openBoard()
    if (err) throw new UserError(err, 'action_failed')
    const data = await this.listTasks({})
    return { opened: true, ...data }
  }
}
