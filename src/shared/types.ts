// 前后台共用的数据类型

export type Status = 'todo' | 'running' | 'pending' | 'done'
export type Priority = 'urgent' | 'high' | 'normal' | 'low'
/** 待处理的原因 */
export type Reason = 'question' | 'permission' | 'start' | 'review' | 'failed' | 'stopped' | 'lost'
export type FeedKind = 'start' | 'read' | 'search' | 'edit' | 'run' | 'web' | 'ask' | 'reply' | 'done' | 'stop' | 'fail' | 'other'

export interface Check { text: string; done: boolean }
export interface FeedItem { at: number; kind: FeedKind; text: string; detail?: string; names?: string[] }
/** 非 Git 目录没有行数，add、del 为 -1 */
export interface FileChange { path: string; add: number; del: number }

export interface Run {
  workspaceId: string
  branch: string
  path: string
  local: boolean
  terminalId?: string
  sessionId?: string
  startedAt: number
  endedAt?: number
  /** 本次执行是否出现过工作状态。启动时的空闲信号不能算完成 */
  seenWorking: boolean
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
  result?: string
  term?: string
}

export interface Task {
  id: string
  no: number
  title: string
  desc: string
  accept: Check[]
  projectId: string
  projectName: string
  workspaceId: string
  branch: string
  path: string
  agent: string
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
    hasSession: boolean
    hasTerminal: boolean
  }
}
export interface TaskDetail {
  id: string
  feed: FeedItem[]
  files: FileChange[]
  filesNote?: string
  term: string
  result?: string
}

export interface Project { id: string; name: string; git: boolean; local: boolean }
export interface Workspace { id: string; projectId: string; name: string; branch: string; path: string; local: boolean }
export interface Agent { id: string; name: string; installed: boolean }
export interface Settings { autoArchiveDays: number }

export interface Snapshot {
  tasks: TaskView[]
  projects: Project[]
  workspaces: Workspace[]
  agents: Agent[]
  settings: Settings
  /** 新建任务的默认值：当前工作区和最近一次使用的 Agent */
  prefer: { workspaceId?: string; agent?: string }
  ui: unknown
  readOnly?: boolean
}
export type Meta = Pick<Snapshot, 'projects' | 'workspaces' | 'agents' | 'settings'>

export interface TaskInput {
  id?: string
  title: string
  desc: string
  accept: Check[]
  projectId: string
  workspaceId: string
  agent: string
  priority: Priority
  worktree: boolean
  start?: string | null
  due?: string | null
  run?: boolean
}
