// Orca 聊天会话：启动、读取、发送。后台接口只能启动终端，这里改用 Orca 自带的命令行
import type { Msg, Run } from '../shared/types.ts'
import { plain } from '../shared/util.ts'
import { describe, pushFeed } from './activity.ts'

import { type Cli, envArgs } from './cli.ts'

/** 这台电脑上的 Agent 不能以聊天方式打开，应改用终端 */
export class NoChat extends Error {}
export interface Entry { kind: string; role?: string; text?: string; name?: string; state?: string }
export interface Started { chat?: string; terminalId?: string; path?: string; workspaceId?: string; promptOutcome?: string }
export interface RemoteAgentState {
  orcaSessionId?: string
  sessionId?: string
  terminalId?: string
  agent?: string
  kind?: string
  title?: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  worktreeId?: string
  paneKey?: string
}
export interface OrcaWindowClaim {
  kind?: string
  hostId?: string
  workspaceKey?: string
  instanceId?: string
}
export interface OrcaWindowInfo {
  windowKey?: string
  kind?: string
  title?: string
  focused?: boolean
  live?: boolean
  claims?: OrcaWindowClaim[]
}
interface Open { agent: string; model?: string; effort?: string; prompt: string; show: boolean; envId?: string }
export interface ChatApi {
  start(o: Open & { workspaceId: string }): Promise<Started>
  create(o: Open & { cwd?: string; repoId?: string; name: string; base?: string }): Promise<Started>
  read(id: string, envId?: string): Promise<Entry[]>
  send(id: string, text: string, now?: boolean, envId?: string): Promise<unknown>
  rename(id: string, name: string, envId?: string): Promise<unknown>
  /** 归档指定聊天会话（待 Orca 宿主开放对应 CLI 后接入） */
  archive?(id: string, envId?: string): Promise<unknown>
  /** 取消归档指定聊天会话（待 Orca 宿主开放对应 CLI 后接入） */
  unarchive?(id: string, envId?: string): Promise<unknown>
  /** 删除指定聊天会话（待 Orca 宿主开放对应 CLI 后接入） */
  delete?(id: string, envId?: string): Promise<unknown>
  closeTerminal(id: string, envId?: string): Promise<unknown>
  /** 在当前窗口激活指定工作区 */
  activate?(selector: string, envId?: string): Promise<unknown>
  /** 查询当前已打开的 Orca 桌面窗口及工作区占用状态 */
  listWindows?(): Promise<OrcaWindowInfo[]>
  listAgents?(envId?: string): Promise<RemoteAgentState[]>
  showAgent?(id: string, envId?: string): Promise<RemoteAgentState | null>
}

const LIMIT = 100
interface Launch { outcome: { kind: string; sessionId?: string; handle?: string }; prompt?: { outcome?: string } }
const ref = (id: string) => `orca_session_id:${id}`

/** 从会话编号、引用前缀或结构化标签页标识中提取纯 Orca 会话编号 */
export function normalizeOrcaSessionId(raw: string): string {
  const text = raw.trim()
  if (!text) return ''
  const withoutRef = text.replace(/^orca_session_id:/i, '').trim()
  const structured = withoutRef.match(/^structured-agent-session-([^:\s]+)(?::.*)?$/i)
  if (structured?.[1]) return structured[1].trim()
  return withoutRef
}

export function chatApi(cli: Cli): ChatApi {
  const common = (o: Open) => [
    '--agent',
    o.agent,
    '--surface',
    'chat',
    ...(o.model ? ['--model', o.model, ...(o.effort ? ['--effort', o.effort] : [])] : []),
    '--prompt',
    o.prompt
  ]
  const open = async <T>(args: string[], opt: { timeout: number; cwd?: string }): Promise<T> => {
    try {
      return await cli<T>(args, opt)
    } catch (e) {
      // 只有确定没有启动时才能改用终端，否则会同时出现两个 Agent
      const code = (e as { code?: string }).code
      if (code === 'agent_launch_surface_unavailable' || code === 'no_cli') throw new NoChat((e as Error).message)
      throw e
    }
  }
  /** 保留宿主提供的首条消息回执，兼容没有回执字段的旧版本 */
  const result = ({ outcome: o, prompt }: Launch): Started => ({
    ...(o.kind === 'structured' ? { chat: o.sessionId } : { terminalId: o.handle }),
    ...(prompt?.outcome ? { promptOutcome: prompt.outcome } : {})
  })
  return {
    start: async (o) => {
      const target = o.envId ? `id:${o.workspaceId}` : o.workspaceId
      const args = ['agent', 'launch', '--worktree', target, ...common(o), ...(!o.envId && o.show ? ['--focus'] : []), ...envArgs(o.envId)]
      return result(await open<Launch>(args, { timeout: 6e4 }))
    },
    create: async (o) => {
      const repoArgs = o.repoId ? ['--repo', `id:${o.repoId}`] : []
      const args = [
        'worktree',
        'create',
        ...repoArgs,
        '--name',
        o.name,
        '--no-parent',
        ...(o.base ? ['--base-branch', o.base] : []),
        ...common(o),
        ...(!o.envId && o.show ? ['--activate'] : []),
        ...envArgs(o.envId)
      ]
      const r = await open<{ worktree: { id?: string; path: string }; launch: Launch }>(
        args,
        // 远程建工作树依赖 --repo id:<repoId>，不传本机 cwd
        { timeout: 6e5, ...(o.envId ? {} : { cwd: o.cwd }) }
      )
      return { ...result(r.launch), path: r.worktree.path, workspaceId: r.worktree.id }
    },
    read: async (id, envId) => (await cli<{ entries: Entry[] }>(['agent', 'read', ref(id), '--limit', String(LIMIT), ...envArgs(envId)])).entries,
    send: (id, text, now, envId) => cli(['agent', 'send', ref(id), text, ...(now ? ['--now'] : []), ...envArgs(envId)]),
    rename: (id, name, envId) => cli(['chat', 'rename', '--session', id, '--name', name, ...envArgs(envId)]),
    closeTerminal: (id, envId) => cli(['terminal', 'close', '--terminal', id, ...envArgs(envId)]),
    activate: (selector, envId) => cli(['worktree', 'activate', '--worktree', selector, ...envArgs(envId)], { timeout: 1e4 }),
    listWindows: async () => {
      const r = await cli<{ windows?: OrcaWindowInfo[] }>(['window', 'list'], { timeout: 5e3 })
      return r.windows ?? []
    },
    listAgents: async (envId) => {
      const r = await cli<{ agents?: RemoteAgentState[] }>(['agent', 'list', ...envArgs(envId)], { timeout: 5e3 })
      return r.agents ?? []
    },
    showAgent: async (id, envId) => {
      try {
        const r = await cli<{ agent?: RemoteAgentState; places?: RemoteAgentState[]; orcaSessionId?: string; kind?: string } & Partial<RemoteAgentState>>(
          ['agent', 'show', ref(id), ...envArgs(envId)],
          { timeout: 5e3 }
        )
        const place = Array.isArray(r.places) ? r.places.find((p) => p && typeof p === 'object') : undefined
        const picked = r.agent ?? place ?? (r.state ? (r as RemoteAgentState) : null)
        if (!picked) return null
        return {
          ...picked,
          orcaSessionId: picked.orcaSessionId ?? r.orcaSessionId ?? id,
          kind: picked.kind ?? r.kind
        }
      } catch {
        return null
      }
    }
  }
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
/** 提问和完成标记都在末尾，太长时省略中间 */
const ends = (s: string) => (s.length > 4000 ? s.slice(0, 2500) + '\n\n…\n\n' + s.slice(-1400) : s)
const UNIT: Record<string, [verb: string, unit: string]> = { read: ['读取', '个文件'], search: ['搜索', '次'], edit: ['修改', '次文件'], run: ['运行', '条命令'], web: ['查阅', '个网页'] }
const steps = (kind: string, n: number) => (UNIT[kind] ? `${UNIT[kind][0]} ${n} ${UNIT[kind][1]}` : `执行 ${n} 步操作`)

/** 整理成界面用的消息：去掉任务说明本身，连续的同类操作合并成一行 */
export function toMessages(entries: Entry[]): Msg[] {
  const out: Msg[] = []
  let n = 0
  for (const [i, e] of entries.entries()) {
    if (e.kind === 'tool') {
      const kind = describe(e.name ?? '', {}, '').kind
      const last = out.at(-1)
      if (last?.role === 'tool' && last.kind === kind) last.text = steps(kind, ++n)
      else out.push({ role: 'tool', kind, text: steps(kind, (n = 1)) })
    } else if (e.kind === 'error' && e.text) out.push({ role: 'error', text: cut(e.text.trim(), 1000) })
    else if (e.kind === 'message' && e.text?.trim()) {
      if (i === 0 && e.role === 'user' && entries.length < LIMIT) continue
      out.push({ role: e.role === 'user' ? 'user' : 'agent', text: e.role === 'user' ? cut(e.text.trim(), 4000) : ends(e.text.trim()) })
    }
  }
  let size = 0
  const from = out.findLastIndex((m) => (size += m.text.length) > 3e4)
  return out.slice(from + 1).slice(-40)
}

/** 最近一次用户发言之后的内容 */
export function turnOf(list: Msg[]) {
  const t = list.slice(list.findLastIndex((m) => m.role === 'user') + 1)
  const said = t.findLast((m) => m.role === 'agent')?.text ?? ''
  const at = t.findLastIndex((m) => m.role === 'error')
  // 报错之后又有回复，说明已经自行恢复
  const error = at >= 0 && !t.slice(at + 1).some((m) => m.role === 'agent') ? t[at]!.text : ''
  return { said, error }
}

/** 上次读到的内容。只能取回最近若干条，靠首尾重叠判断哪些是新的 */
const read = new WeakMap<Run, string[]>()
function freshOf(run: Run, entries: Entry[]) {
  const key = (e: Entry) => `${e.kind}|${e.role ?? e.name ?? ''}|${(e.text ?? '').slice(0, 24)}`
  const cur = entries.map(key)
  const old = read.get(run)
  read.set(run, cur)
  const seen = run.seen ?? 0
  run.seen = entries.length
  if (entries.length < LIMIT) return entries.slice(seen)
  if (!old) return []
  for (let s = 0; s < old.length; s++) if (old.slice(s).every((k, i) => k === cur[i])) return entries.slice(old.length - s)
  return entries
}

/** 根据新增内容更新「正在做什么」、节奏图和动态 */
export function chatActivity(run: Run, entries: Entry[], at: number) {
  const fresh = freshOf(run, entries).filter((e) => e.kind === 'tool')
  const last = entries.findLast((e) => e.kind === 'tool' || (e.kind === 'message' && e.role === 'assistant'))
  if (last) run.now = last.kind === 'tool' ? nowOf(last.name ?? '') : cut(plain(last.text ?? '').split('\n')[0]!, 120)
  if (!fresh.length) return 0
  const minute = Math.floor(at / 6e4)
  const slot = run.calls.at(-1)
  if (slot && slot[0] === minute) slot[1] += fresh.length
  else run.calls.push([minute, fresh.length])
  run.calls = run.calls.filter(([m]) => m > minute - 12)
  for (const e of fresh) {
    const kind = describe(e.name ?? '', {}, '').kind
    const top = run.feed[0]
    if (top && top.kind === kind && top.n && at - top.at < 3 * 6e4) Object.assign(top, { at, n: top.n + 1, text: steps(kind, top.n + 1) })
    else pushFeed(run, { at, kind, n: 1, text: steps(kind, 1) })
  }
  return fresh.length
}
const nowOf = (tool: string) => {
  const kind = describe(tool, {}, '').kind
  return { read: '正在读取文件', search: '正在搜索内容', edit: '正在修改文件', run: '正在运行命令', web: '正在查阅网页' }[kind as string] ?? '正在处理'
}
