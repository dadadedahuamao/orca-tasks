// 前后台共用的数据类型

export type Status = 'todo' | 'running' | 'pending' | 'done'
export type Priority = 'urgent' | 'high' | 'normal' | 'low'
/** 待处理的原因 */
export type Reason = 'question' | 'permission' | 'start' | 'review' | 'paused' | 'failed' | 'stopped' | 'lost'
export type FeedKind = 'start' | 'read' | 'search' | 'edit' | 'run' | 'web' | 'ask' | 'reply' | 'done' | 'stop' | 'fail' | 'other'

/** images 是图片编号，文件由后台保存 */
export interface Check { text: string; done: boolean; images?: string[] }
export interface FeedItem { at: number; kind: FeedKind; text: string; detail?: string; names?: string[]; n?: number }
/** 会话里的一条内容。连续的同类操作合并成一条 tool */
export interface Msg { role: 'user' | 'agent' | 'tool' | 'error'; text: string; kind?: FeedKind }
/** 非 Git 目录没有行数，add、del 为 -1 */
export interface FileChange { path: string; add: number; del: number }

export interface Run {
  workspaceId: string
  /** 远程工作区在远端机器上的原始 ID */
  rawWorkspaceId?: string
  /** 远程运行环境编号，空表示本机 */
  envId?: string
  envName?: string
  branch: string
  path: string
  local: boolean
  /** 聊天会话的编号。没有时表示在终端里执行 */
  chat?: string
  terminalId?: string
  sessionId?: string
  startedAt: number
  endedAt?: number
  /** 本次执行是否出现过工作状态。启动时的空闲信号不能算完成 */
  seenWorking: boolean
  /** 发出本轮回复前的用户发言数，用于远程轮询识别快完成而不误读上一轮旧回复 */
  turnBase?: number
  /** 超过这个时间仍没有信号，提示启动未响应 */
  confirmBy?: number
  now: string
  /** [分钟序号, 工具调用次数]，只保留最近 12 分钟 */
  calls: [number, number][]
  feed: FeedItem[]
  files: FileChange[]
  base?: string
  baseline?: Record<string, string>
  /** 提问来自终端里的选择题，只能到终端回答 */
  interactive?: boolean
  ask?: string
  /** 任务说明里要求过完成标记。旧版本启动的执行没有 */
  marks?: boolean
  /** Agent 已经报告过完成，之后的补充对话不再要求标记 */
  reported?: boolean
  result?: string
  term?: string
  messages?: Msg[]
  /** 已经计入动态的会话条数 */
  seen?: number
  /** 已经要求停止，这个时间之前的工作信号不算重新开始 */
  halt?: number
  /** 尚未完成的 Codex 会话归档（true）或取消归档（false），会话被占用时由后台重试 */
  archiving?: { to: boolean; since: number }
}

export interface Task {
  id: string
  no: number
  title: string
  desc: string
  images?: string[]
  accept: Check[]
  projectId: string
  projectName: string
  workspaceId: string
  /** 远程运行环境编号，空表示本机 */
  envId?: string
  envName?: string
  branch: string
  path: string
  agent: string
  /** 不填时使用 Agent 自己的默认模型 */
  model?: string
  /** 不填时使用模型自己的默认推理等级 */
  effort?: string
  priority: Priority
  worktree: boolean
  start?: string
  due?: string
  status: Status
  reason?: Reason
  createdAt: number
  updatedAt: number
  doneAt?: number
  archivedAt?: number
  run?: Run
}

/** 推送与列表用的摘要，不含动态、文件和终端文本 */
export interface TaskView extends Omit<Task, 'run'> {
  run?: {
    startedAt: number
    endedAt?: number
    now: string
    calls: [number, number][]
    ask?: string
    interactive?: boolean
    /** 以聊天方式打开，否则是终端 */
    chat: boolean
    hasSession: boolean
    hasTerminal: boolean
    /** 归档任务时会话怎样跟随：archive 归档会话，close 关闭终端并在恢复时重新打开，none 暂不支持。没有会话时为空 */
    follow?: 'archive' | 'close' | 'none'
    /** 关联会话唯一标识列表，用于删除确认弹窗区分独占与共享会话 */
    sessionKeys?: string[]
    /** 尚未完成的本机 Codex 会话归档或取消归档状态，供界面如实提示 */
    archiving?: Run['archiving']
  }
}

/** 批量删除时被跳过的任务明细 */
export interface DeleteSkipped {
  id: string
  code: string
  title: string
  reason: string
}

/** 同步清理关联会话失败或宿主暂不支持时的明细 */
export interface DeleteSessionFailure {
  sessionId: string
  taskCode: string
  remote?: boolean
  message: string
}

/** 单个或批量删除任务的执行结果 */
export interface DeleteResult {
  deletedIds: string[]
  skipped: DeleteSkipped[]
  deletedSessions: number
  retainedSessions: number
  sessionFailures: DeleteSessionFailure[]
}
export interface TaskDetail {
  id: string
  feed: FeedItem[]
  files: FileChange[]
  filesNote?: string
  term: string
  messages?: Msg[]
  result?: string
}

/** 远程运行环境摘要 */
export interface RemoteEnv {
  id: string
  name: string
  online: boolean
  agents: Agent[]
}

/** dir 是项目所在文件夹的名称 */
export interface Project { id: string; rawId?: string; envId?: string; envName?: string; name: string; git: boolean; local: boolean; dir?: string }
export interface Workspace { id: string; rawId?: string; envId?: string; envName?: string; projectId: string; name: string; branch: string; path: string; local: boolean }
export interface Effort { value: string; label: string }
export interface Model { id: string; name: string; efforts?: Effort[]; defaultEffort?: string }
export interface Agent {
  id: string
  name: string
  installed: boolean
  models?: Model[]
  /** 配置里的默认模型当前账号用不了 */
  badDefault?: string
}
/** 新建任务的默认配置：Agent、模型、推理强度与优先级 */
export interface TaskDefaults {
  agent?: string
  model?: string
  effort?: string
  priority?: Priority
}
/** 看板全局设置，含归档策略与新建任务默认配置 */
export interface Settings {
  autoArchiveDays: number
  /** 归档任务时自动归档对应会话，恢复任务时同步取消归档 */
  archiveChatWithTask: boolean
  /** 新建任务、提示词建单与会话建单的默认配置 */
  taskDefaults?: TaskDefaults
}

export interface Snapshot {
  tasks: TaskView[]
  projects: Project[]
  workspaces: Workspace[]
  agents: Agent[]
  /** 已配对远程运行环境及其可用 Agent */
  envs?: RemoteEnv[]
  settings: Settings
  /** 新建任务的默认值：当前工作区和最近一次使用的 Agent */
  prefer: { workspaceId?: string; agent?: string; model?: string; effort?: string }
  ui: unknown
  readOnly?: boolean
}
export type Meta = Pick<Snapshot, 'projects' | 'workspaces' | 'agents' | 'envs' | 'settings'>

export interface TaskInput {
  id?: string
  title: string
  desc: string
  images?: string[]
  accept: Check[]
  projectId: string
  workspaceId: string
  agent: string
  model?: string
  effort?: string
  priority: Priority
  worktree: boolean
  start?: string | null
  due?: string | null
  run?: boolean
  /** 绑定已有 Orca 聊天会话编号，创建任务后直接追踪该会话而不发送新消息 */
  orcaSessionId?: string
}

/** 自动更新状态机阶段 */
export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'updating' | 'done' | 'approval' | 'dirty' | 'error'

/** 安装更新时的实时子阶段 */
export type UpdateStage = 'downloading' | 'verifying' | 'installing'

/** 远端发行版本元数据 */
export interface UpdateRelease {
  version: string
  assetName: string
  downloadUrl: string
  sha256: string
  size: number
  releaseUrl: string
  notes: string
  publishedAt?: string
  minHostVersion?: string
}

/** 推送给前端的自动更新完整状态 */
export interface UpdateState {
  phase: UpdatePhase
  currentVersion: string
  installedVersion?: string
  available: boolean
  latest?: UpdateRelease
  stage?: UpdateStage
  progress?: number
  lastCheckedAt?: number
  runningCount?: number
  approvalCommand?: string
  /** 审批原因：permissions 表示同源更新触发权限变更，install 表示首次或切换安装来源需终端确认 */
  approvalReason?: 'permissions' | 'install'
  errorTitle?: string
  errorMessage?: string
  deferred?: boolean
  dismissedVersion?: string
}
