// 界面运行环境：时间、数据通道，以及按任务和环境查询项目、工作区和 Agent
import type { Agent, Meta, RemoteEnv, Snapshot, TaskView, Workspace } from '../shared/types.ts'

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
export const defaultAgent = (envId?: string) => {
  const list = agentsOf(envId)
  return (list.find((a) => a.id === db.prefer.agent && a.installed) ?? list.find((a) => a.installed) ?? list[0])?.id ?? 'codex'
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
/** 沿用上次的模型；默认模型不可用时选第一个能用的 */
export const defaultModel = (agent: string, envId?: string) => {
  const a = agentOf(agent, envId)
  const last = db.prefer.agent === agent ? db.prefer.model : undefined
  return a.models?.some((m) => m.id === last) ? last : a.badDefault ? a.models?.[0]?.id : undefined
}
/** 沿用上次同模型的推理等级，否则返回模型自带的默认等级 */
export const defaultEffort = (agent: string, model?: string, envId?: string) => {
  const m = modelOf(agent, model, envId)
  if (!m?.efforts?.length) return undefined
  const last = db.prefer.agent === agent && db.prefer.model === model ? db.prefer.effort : undefined
  return last && m.efforts.some((e) => e.value === last) ? last : m.defaultEffort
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
