// 把 Agent 的工具调用翻译成人能读懂的动态
import type { FeedItem, FeedKind, Run } from '../shared/types.ts'

const KINDS: [FeedKind, string[]][] = [
  ['read', ['read', 'notebookread', 'view_image', 'read_file']],
  ['search', ['grep', 'glob', 'ls', 'search', 'list_dir', 'grep_files']],
  ['edit', ['edit', 'multiedit', 'write', 'notebookedit', 'apply_patch', 'str_replace', 'write_file']],
  ['run', ['bash', 'powershell', 'shell', 'exec', 'exec_command', 'shell_command', 'local_shell']],
  ['web', ['webfetch', 'websearch', 'web_search']],
  ['ask', ['askuserquestion', 'exitplanmode', 'request_user_input']]
]
const KIND = new Map(KINDS.flatMap(([k, names]) => names.map((n) => [n, k] as const)))
const VERB: Partial<Record<FeedKind, string>> = { read: '读取', search: '搜索', edit: '修改', run: '运行', web: '查阅' }
const MERGED: Partial<Record<FeedKind, string>> = { read: '个文件', search: '处内容', edit: '个文件' }
const MAX_FEED = 60

const str = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' ') : '')
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** 工作区内的文件显示相对路径 */
export function relative(file: string, root: string) {
  const f = file.replace(/\\/g, '/')
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/'
  return f.toLowerCase().startsWith(r.toLowerCase()) ? f.slice(r.length) : f
}

/** 修改类工具涉及的文件，兼容 apply_patch 的补丁文本 */
export function editedFiles(tool: string, input: unknown, root: string): string[] {
  if (kindOf(tool) !== 'edit') return []
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const direct = str(o.file_path) || str(o.notebook_path) || str(o.path)
  if (direct) return [relative(direct, root)]
  const patch = typeof input === 'string' ? input : str(o.command) || str(o.patch) || str(o.input)
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => relative(m[1]!.trim(), root))
}

export const kindOf = (tool: string): FeedKind => KIND.get(tool.toLowerCase()) ?? 'other'

export interface Activity { kind: FeedKind; target: string; now: string; names: string[] }
export function describe(tool: string, input: unknown, root: string): Activity {
  const kind = kindOf(tool)
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  let names: string[] = []
  let target = ''
  if (kind === 'read') target = relative(str(o.file_path) || str(o.path) || str(o.notebook_path), root)
  else if (kind === 'search') target = str(o.pattern) || str(o.query) || relative(str(o.path), root)
  else if (kind === 'edit') {
    names = editedFiles(tool, input, root)
    target = names.length > 1 ? `${names[0]} 等 ${names.length} 个文件` : (names[0] ?? '')
  } else if (kind === 'run') target = str(o.command) || str(o.cmd)
  else if (kind === 'web') target = str(o.url) || str(o.query)
  target = cut(oneLine(target), 160)
  if (!names.length && target && MERGED[kind]) names = [target]
  const verb = VERB[kind]
  const now = kind === 'ask' ? '等你确认' : verb ? `${verb} ${target || '文件'}` : `使用 ${cut(tool.replace(/^mcp__/, '').replace(/__/g, ' '), 60)}`
  return { kind, target, now, names }
}

/** 一分钟内连续的读取、搜索、修改合并成一条 */
export function addActivity(run: Run, a: Activity, at: number) {
  run.now = a.now
  const minute = Math.floor(at / 6e4)
  const last = run.calls.at(-1)
  if (last && last[0] === minute) last[1]++
  else run.calls.push([minute, 1])
  run.calls = run.calls.filter(([m]) => m > minute - 12)
  if (a.kind === 'ask') return
  const top = run.feed[0]
  const unit = MERGED[a.kind]
  if (top && unit && top.kind === a.kind && at - top.at < 6e4) {
    top.names = [...new Set([...(top.names ?? []), ...a.names])].slice(-50)
    top.at = at
    if (top.names.length > 1) {
      top.text = `${VERB[a.kind]} ${top.names.length} ${unit}`
      const short = top.names.slice(-3).map((n) => n.split('/').at(-1))
      top.detail = cut(short.join('、'), 160)
    }
    return
  }
  const text = a.kind === 'run' ? '运行命令' : a.kind === 'web' ? '查阅网页' : a.kind === 'other' ? a.now : `${VERB[a.kind]}${a.kind === 'search' ? '内容' : '文件'}`
  pushFeed(run, { at, kind: a.kind, text, detail: a.target || undefined, names: a.names.length ? a.names : undefined })
}
export function pushFeed(run: Run, item: FeedItem) {
  run.feed.unshift(item)
  run.feed.length = Math.min(run.feed.length, MAX_FEED)
}

/** 提问、计划确认和授权时要展示的文字 */
export function questionText(tool: string, input: unknown): string {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (tool.toLowerCase() === 'exitplanmode') return cut(str(o.plan).trim(), 1200) || 'Agent 已写好计划，等你确认后开始执行。'
  const qs = (Array.isArray(o.questions) ? o.questions : []) as { question?: unknown; options?: { label?: unknown }[] }[]
  const text = qs
    .map((q) => {
      const opts = Array.isArray(q.options) ? q.options.map((x) => str(x?.label)).filter(Boolean) : []
      return str(q.question) + (opts.length ? `\n可选：${opts.join('、')}` : '')
    })
    .filter(Boolean)
    .join('\n\n')
  return cut(text, 1200) || 'Agent 提出了问题，需要你在终端里回答。'
}
export function permissionText(tool: string | undefined, input: unknown, root: string) {
  if (!tool) return 'Agent 需要你在终端里处理一个请求。'
  return `Agent 想${describe(tool, input, root).now}，需要你在终端里决定是否允许。`
}
