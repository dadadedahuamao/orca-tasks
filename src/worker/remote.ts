// 远程运行环境发现、探活与元数据缓存。通过 orca CLI --environment 聚合各远程分区
import type { Agent, Project, RemoteEnv, Workspace } from '../shared/types.ts'
import { detectAgents } from './agents.ts'
import { type Cli, envArgs } from './cli.ts'
import { withModels } from './models.ts'

export interface RemoteSnapshot {
  envs: RemoteEnv[]
  projects: Project[]
  workspaces: Workspace[]
}

interface EnvRow {
  id: string
  name: string
}
interface RepoRow {
  id: string
  path?: string
  displayName?: string
  name?: string
  kind?: string
  hiddenAt?: number | null
  hidden?: boolean
}
interface WorktreeRow {
  id: string
  repoId?: string
  hostId?: string | null
  path?: string
  branch?: string | null
  displayName?: string
  name?: string
  isArchived?: boolean
}

const PROBE_TIMEOUT = 4e3
const FETCH_TIMEOUT = 6e3
const REFRESH_TTL = 30e3
const AGENTS_TTL = 5 * 6e4
const OFFLINE_COOLDOWN = 60e3

/** 生成带远程环境命名空间前缀的隔离 ID */
export const remoteId = (envId: string, rawId: string) => `env:${envId}/${rawId}`
/** 剥离远程分支的 refs/heads/ 前缀 */
export const stripRef = (branch?: string | null) => (branch ?? '').replace(/^refs\/heads\//, '')

const dirOf = (p?: string) => p?.split(/[\\/]/).filter(Boolean).at(-1)
const isRemoteCenter = (p?: string) => !!p && /[\\/]\.orca[\\/]任务中心(?:[\\/]|$)/.test(p)
const isLocalHost = (hostId?: string | null) => !hostId || hostId === 'local'

interface NodeCache {
  id: string
  name: string
  online: boolean
  projects: Project[]
  workspaces: Workspace[]
  agents: Agent[]
  agentsAt: number
  failedAt: number
}

export class RemoteDiscovery {
  private cli: Cli
  private now: () => number
  private log?: (m: string) => void
  private nodes = new Map<string, NodeCache>()
  private envOrder: string[] = []
  private lastRefresh = 0
  private inflight: Promise<RemoteSnapshot> | undefined

  constructor(cli: Cli, opts: { now?: () => number; log?: (m: string) => void } = {}) {
    this.cli = cli
    this.now = opts.now ?? Date.now
    this.log = opts.log
  }

  /** 读取当前内存中的远程快照（同步无阻塞，供看板首次打开立即可用） */
  cached(): RemoteSnapshot {
    const envs: RemoteEnv[] = []
    const projects: Project[] = []
    const workspaces: Workspace[] = []
    for (const id of this.envOrder) {
      const node = this.nodes.get(id)
      if (!node) continue
      envs.push({ id: node.id, name: node.name, online: node.online, agents: node.agents })
      if (node.online) {
        projects.push(...node.projects)
        workspaces.push(...node.workspaces)
      }
    }
    return { envs, projects, workspaces }
  }

  /** 判断常规刷新缓存是否已过期 */
  stale() {
    return !this.lastRefresh || this.now() - this.lastRefresh >= REFRESH_TTL
  }

  /**
   * 发现并刷新所有已配对远程环境。
   * 单飞合并并发请求；离线节点进入 60s 冷却退避（force=true 时绕过冷却重新探测）。
   */
  refresh(force = false): Promise<RemoteSnapshot> {
    if (!force && !this.stale()) return Promise.resolve(this.cached())
    if (this.inflight) return this.inflight
    this.inflight = this.runRefresh(force).finally(() => {
      this.inflight = undefined
    })
    return this.inflight
  }

  /** 刷新单个远程环境的仓库与工作区（用于远程新建独立工作树后快速回填） */
  async refreshEnv(envId: string): Promise<RemoteSnapshot> {
    const node = this.nodes.get(envId)
    if (!node) return this.refresh(true)
    await this.probeNode({ id: node.id, name: node.name }, true)
    return this.cached()
  }

  private async runRefresh(force: boolean): Promise<RemoteSnapshot> {
    let list: EnvRow[] = []
    try {
      const res = await this.cli<{ environments?: EnvRow[] }>(['environment', 'list'], { timeout: PROBE_TIMEOUT })
      list = (res?.environments ?? []).filter((e) => e?.id && e?.name)
    } catch (e) {
      this.log?.('读取远程运行环境失败：' + String((e as Error)?.message ?? e))
      this.lastRefresh = this.now()
      return this.cached()
    }

    this.envOrder = list.map((e) => e.id)
    const activeIds = new Set(this.envOrder)
    for (const oldId of this.nodes.keys()) if (!activeIds.has(oldId)) this.nodes.delete(oldId)

    await Promise.allSettled(list.map((env) => this.probeNode(env, force)))
    this.lastRefresh = this.now()
    return this.cached()
  }

  private async probeNode(env: EnvRow, force: boolean) {
    const now = this.now()
    const prev = this.nodes.get(env.id)
    // 离线节点在冷却期内直接跳过，避免反复拉起卡顿的远程探活子进程
    if (!force && prev && !prev.online && now - prev.failedAt < OFFLINE_COOLDOWN) {
      prev.name = env.name
      return
    }

    const args = envArgs(env.id)
    // 第一步：单路短超时探活（repo list），离线时 4s 内快速止损
    let repos: RepoRow[]
    try {
      const r = await this.cli<{ repos?: RepoRow[] }>(['repo', 'list', ...args], { timeout: PROBE_TIMEOUT })
      repos = (r?.repos ?? []).filter((x) => x?.id && !x.hiddenAt && !x.hidden && !isRemoteCenter(x.path))
    } catch {
      this.nodes.set(env.id, {
        id: env.id,
        name: env.name,
        online: false,
        projects: [],
        workspaces: [],
        agents: prev?.agents ?? [],
        agentsAt: prev?.agentsAt ?? 0,
        failedAt: now
      })
      return
    }

    // 第二步：确认在线后，并行拉取 worktree 与 Agent/模型
    const needAgents = force || !prev?.agentsAt || now - prev.agentsAt >= AGENTS_TTL || !prev.agents.length
    const [wtRes, agentRes] = await Promise.allSettled([
      this.cli<{ worktrees?: WorktreeRow[] }>(['worktree', 'list', ...args], { timeout: FETCH_TIMEOUT }),
      needAgents ? this.fetchAgents(env.id) : Promise.resolve(prev!.agents)
    ])

    const repoMap = new Map(repos.map((r) => [r.id, r]))
    const rawWts = wtRes.status === 'fulfilled' ? (wtRes.value?.worktrees ?? []) : []
    const workspaces: Workspace[] = rawWts
      .filter((w) => w?.id && w.repoId && repoMap.has(w.repoId) && !w.isArchived && isLocalHost(w.hostId) && !isRemoteCenter(w.path))
      .map((w) => {
        const branch = stripRef(w.branch)
        return {
          id: remoteId(env.id, w.id),
          rawId: w.id,
          envId: env.id,
          envName: env.name,
          projectId: remoteId(env.id, w.repoId!),
          name: w.displayName || w.name || branch || dirOf(w.path) || w.id,
          branch,
          path: w.path ?? '',
          local: false
        }
      })

    const usedProjects = new Set(workspaces.map((w) => w.projectId))
    const projects: Project[] = repos
      .filter((r) => usedProjects.has(remoteId(env.id, r.id)))
      .map((r) => ({
        id: remoteId(env.id, r.id),
        rawId: r.id,
        envId: env.id,
        envName: env.name,
        name: r.displayName || r.name || dirOf(r.path) || r.id,
        git: r.kind === 'git',
        local: false,
        dir: dirOf(r.path)
      }))

    const agents = agentRes.status === 'fulfilled' ? agentRes.value : (prev?.agents ?? [])
    this.nodes.set(env.id, {
      id: env.id,
      name: env.name,
      online: true,
      projects,
      workspaces,
      agents,
      agentsAt: agentRes.status === 'fulfilled' ? now : (prev?.agentsAt ?? 0),
      failedAt: 0
    })
  }

  private async fetchAgents(envId: string): Promise<Agent[]> {
    const args = envArgs(envId)
    const detected = await detectAgents(() => this.cli(['agent', 'installed', ...args], { timeout: FETCH_TIMEOUT }))
    // 远程探测禁止读取本机 ~/.codex/config.toml 误判 badDefault
    return withModels(detected, (id) => this.cli(['agent', 'models', '--agent', id, ...args], { timeout: FETCH_TIMEOUT }), undefined, false)
  }
}
