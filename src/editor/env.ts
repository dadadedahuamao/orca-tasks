// 界面运行环境：时间、数据通道，以及按任务查询项目、工作区和 Agent
import type { Meta, Snapshot, TaskView, Workspace } from '../shared/types.ts'

export interface Api {
  request(name: string, input?: unknown, timeoutMs?: number): Promise<any>
  on(event: string, handler: (payload: any) => void): () => void
}
/** 演示模式会替换时间并冻结刷新，用于逐屏比对 */
export const env = { now: () => Date.now(), frozen: false }

export const db: Meta & Pick<Snapshot, 'prefer'> = { projects: [], workspaces: [], agents: [], settings: { autoArchiveDays: 7 }, prefer: {} }

export const projectName = (t: TaskView) => db.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName
export const wsOf = (t: TaskView) => db.workspaces.find((w) => w.id === t.workspaceId)
export const agentOf = (id: string) => db.agents.find((a) => a.id === id) ?? { id, name: id, installed: false }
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
export const defaultAgent = () =>
  (db.agents.find((a) => a.id === db.prefer.agent && a.installed) ?? db.agents.find((a) => a.installed) ?? db.agents[0])?.id ?? 'codex'
