// 界面运行环境：时间、数据通道，以及按任务和环境查询项目、工作区和 Agent
import type { Agent, Meta, Priority, RemoteEnv, Snapshot, TaskDefaults, TaskView, Workspace } from '../shared/types.ts'

export interface Api {
  request(name: string, input?: unknown, timeoutMs?: number): Promise<any>
  on(event: string, handler: (payload: any) => void): () => void
}
/** 演示模式会替换时间并冻结刷新，用于逐屏比对 */
export const env = { now: () => Date.now(), frozen: false }

/** recent 是最近用过的项目编号 */
export const db: Meta & Pick<Snapshot, 'prefer'> & { recent: string[]; envs: RemoteEnv[] } = {
  projects: [],
  workspaces: [],
  agents: [],
  envs: [],
  settings: { autoArchiveDays: 7, archiveChatWithTask: true },
  prefer: {},
  recent: []
}

/** 仅返回当前在线的远程运行环境（离线节点默认静默过滤） */
export const onlineEnvs = () => (db.envs ?? []).filter((e) => e.online)
export const hasRemoteEnvs = () => (db.envs ?? []).length > 0
export const envOfProject = (projectId: string) => db.projects.find((p) => p.id === projectId)?.envId
export const envNameOf = (t: Pick<TaskView, 'projectId' | 'envName'>) => db.projects.find((p) => p.id === t.projectId)?.envName ?? t.envName
export const projectName = (t: TaskView) => db.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName
export const wsOf = (t: TaskView) => db.workspaces.find((w) => w.id === t.workspaceId)

/** 获取指定运行环境的 Agent 列表；不传 envId 时返回本机列表 */
export const agentsOf = (envId?: string): Agent[] => {
  if (!envId) return db.agents
  const found = (db.envs ?? []).find((e) => e.id === envId)
  return found?.agents.length ? found.agents : db.agents
}
/** 汇总本机与所有在线远程环境的 Agent（按 id 去重，供顶部筛选用） */
export const allAgents = (): Agent[] => {
  const map = new Map<string, Agent>()
  for (const a of db.agents) map.set(a.id, a)
  for (const e of onlineEnvs()) {
    for (const a of e.agents) {
      const old = map.get(a.id)
      if (!old || (!old.installed && a.installed)) map.set(a.id, a)
    }
  }
  return [...map.values()]
}
export const agentOf = (id: string, envId?: string) => {
  const list = agentsOf(envId)
  return list.find((a) => a.id === id) ?? db.agents.find((a) => a.id === id) ?? ({ id, name: id, installed: false } as Agent)
}
const base = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
/** 工作区显示分支名，没有分支的普通目录显示目录名 */
export const placeOf = (t: TaskView) => t.branch || wsOf(t)?.name || base(t.path)
export const wsLabel = (w: Workspace) => (!w.branch || w.name === w.branch ? w.name : `${w.name} · ${w.branch}`)
/** 项目的默认工作区：优先用户当前所在的工作区 */
export const wsIn = (projectId: string) => {
  const list = db.workspaces.filter((w) => w.projectId === projectId)
  return (list.find((w) => w.id === db.prefer.workspaceId) ?? list[0])?.id ?? ''
}
export const defaultProject = () => db.workspaces.find((w) => w.id === db.prefer.workspaceId)?.projectId ?? db.projects[0]?.id ?? ''
/** 优先级中文标签映射，供默认设置摘要使用 */
const PRIORITY_LABEL: Record<Priority, string> = { urgent: '紧急', high: '高', normal: '普通', low: '低' }
/** 获取插件初始默认 Agent：优先已安装的 codex，否则选首个已安装 Agent */
export const initialAgent = (envId?: string) => {
  const list = agentsOf(envId)
  return (list.find((a) => a.id === 'codex' && a.installed) ?? list.find((a) => a.installed) ?? list[0])?.id ?? 'codex'
}
/** 生成插件初始的新建任务默认配置 */
export const initialTaskDefaults = (envId?: string): Required<Pick<TaskDefaults, 'agent' | 'priority'>> & Pick<TaskDefaults, 'model' | 'effort'> => ({
  agent: initialAgent(envId),
  model: undefined,
  effort: undefined,
  priority: 'normal'
})
/** 解析当前生效的默认 Agent：优先用户已保存的默认设置 */
export const defaultAgent = (envId?: string) => {
  const list = agentsOf(envId)
  const saved = db.settings.taskDefaults?.agent
  return (list.find((a) => a.id === saved && a.installed) ?? list.find((a) => a.id === 'codex' && a.installed) ?? list.find((a) => a.installed) ?? list[0])?.id ?? 'codex'
}
/** 推理等级中文简称映射 */
const EFFORT_CN: Record<string, string> = {
  off: '关',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
  ultra: '超强',
  persistent: '持久'
}
/** 将推理等级标识转为界面展示的简短标签 */
export const effortLabel = (value?: string, fallback?: string) => (value ? EFFORT_CN[value.toLowerCase()] ?? fallback ?? value : '')
/** 查询指定 Agent 下的具体模型定义 */
export const modelOf = (agent: string, model?: string, envId?: string) => (model ? agentOf(agent, envId).models?.find((m) => m.id === model) : undefined)
/** 解析指定 Agent 的默认模型：优先用户已保存的默认设置，默认模型不可用时选首个可用模型 */
export const defaultModel = (agent: string, envId?: string) => {
  const a = agentOf(agent, envId)
  const cfg = db.settings.taskDefaults
  const savedAgent = cfg?.agent ?? initialAgent(envId)
  const saved = savedAgent === agent ? cfg?.model : undefined
  return a.models?.some((m) => m.id === saved) ? saved : a.badDefault ? a.models?.[0]?.id : undefined
}
/** 解析指定 Agent 与模型的默认推理强度：优先用户已保存的默认设置，否则跟随模型默认 */
export const defaultEffort = (agent: string, model?: string, envId?: string) => {
  const m = modelOf(agent, model, envId)
  if (!m?.efforts?.length) return undefined
  const cfg = db.settings.taskDefaults
  const savedAgent = cfg?.agent ?? initialAgent(envId)
  const saved = savedAgent === agent && cfg?.model === model ? cfg?.effort : undefined
  return saved && m.efforts.some((e) => e.value === saved) ? saved : undefined
}
/** 解析当前生效的默认优先级 */
export const defaultPriority = (): Priority => db.settings.taskDefaults?.priority ?? 'normal'
/** 生成顶栏默认设置按钮悬停展示的当前配置摘要 */
export const defaultsSummary = (): string => {
  const agent = defaultAgent()
  const a = agentOf(agent)
  const model = defaultModel(agent)
  const m = modelOf(agent, model)
  const effort = defaultEffort(agent, model)
  const effObj = effort ? m?.efforts?.find((e) => e.value === effort) : undefined
  const parts = [
    a.name,
    m?.name ?? (model || '默认模型'),
    effort ? effortLabel(effort, effObj?.label) : '跟随模型默认',
    PRIORITY_LABEL[defaultPriority()]
  ]
  return parts.join(' · ')
}
/** 跨环境切换项目时，自动对齐目标环境可用的 Agent、模型与推理等级 */
export const alignAgent = (curAgent: string, curModel: string | undefined, envId?: string, curEffort?: string) => {
  const list = agentsOf(envId)
  const keep = list.find((a) => a.id === curAgent && a.installed)
  const agent = keep ? curAgent : defaultAgent(envId)
  const a = agentOf(agent, envId)
  const model = curModel && a.models?.some((m) => m.id === curModel) ? curModel : defaultModel(agent, envId)
  const m = modelOf(agent, model, envId)
  const effort = m?.efforts?.length ? (curEffort && m.efforts.some((e) => e.value === curEffort) ? curEffort : defaultEffort(agent, model, envId)) : undefined
  return { agent, model, effort }
}
export const agentLabel = (t: { agent: string; model?: string; effort?: string; envId?: string }, envId = t.envId) => {
  const a = agentOf(t.agent, envId)
  if (!t.model) return a.name
  const m = a.models?.find((x) => x.id === t.model)
  const base = `${a.name} · ${m?.name ?? t.model}`
  if (!t.effort) return base
  const eff = m?.efforts?.find((e) => e.value === t.effort)
  return `${base} · ${effortLabel(t.effort, eff?.label)}`
}
