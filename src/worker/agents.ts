// 判断 Agent 是否已安装。优先采用 Orca 的检测结果，它还认得桌面应用自带的命令行
import { access, constants } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Agent } from '../shared/types.ts'

const KNOWN: [id: string, name: string, bins: string[]][] = [
  ['codex', 'Codex', ['codex']],
  ['claude', 'Claude Code', ['claude']],
  ['gemini', 'Gemini', ['gemini']],
  ['opencode', 'OpenCode', ['opencode']],
  ['cursor', 'Cursor', ['cursor-agent']],
  ['copilot', 'Copilot', ['copilot']],
  ['qwen-code', 'Qwen Code', ['qwen']],
  ['kimi', 'Kimi', ['kimi']],
  ['droid', 'Droid', ['droid']]
]
/** 未安装时也展示，方便用户知道支持哪些 */
const ALWAYS = new Set(['codex', 'claude'])
/** agent.resume 支持的标识 */
export const RESUMABLE = new Set(KNOWN.map(([id]) => id))
export const agentName = (id: string) => KNOWN.find((k) => k[0] === id)?.[1] ?? id

function searchDirs(env: NodeJS.ProcessEnv) {
  const home = os.homedir()
  const raw = env.PATH ?? env.Path ?? ''
  const extra =
    process.platform === 'win32'
      ? [path.join(env.APPDATA ?? '', 'npm'), path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin')]
      : [path.join(home, '.local', 'bin'), path.join(home, '.bun', 'bin'), path.join(home, '.npm-global', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
  return [...new Set([...raw.split(path.delimiter).map((d) => d.replace(/^"|"$/g, '')), ...extra].filter((d) => path.isAbsolute(d)))]
}

type Ask = () => Promise<{ agents: { id: string; name: string }[] }>
export async function detectAgents(ask?: Ask, env: NodeJS.ProcessEnv = process.env): Promise<Agent[]> {
  const known = await ask?.().catch(() => null)
  if (known) {
    const has = new Set(known.agents.map((a) => a.id))
    const rest = known.agents.filter((a) => !KNOWN.some(([id]) => id === a.id))
    return order([...KNOWN.map(([id, name]) => ({ id, name, installed: has.has(id) })), ...rest.map((a) => ({ id: a.id, name: a.name, installed: true }))])
  }
  const dirs = searchDirs(env)
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1'] : ['']
  const found = async (bins: string[]) => {
    for (const d of dirs)
      for (const b of bins)
        for (const e of exts)
          try {
            await access(path.join(d, b + e), process.platform === 'win32' ? constants.F_OK : constants.X_OK)
            return true
          } catch {}
    return false
  }
  const all = await Promise.all(KNOWN.map(async ([id, name, bins]) => ({ id, name, installed: await found(bins) })))
  return order(all)
}
const order = (all: Agent[]) => all.filter((a) => a.installed || ALWAYS.has(a.id)).sort((a, b) => Number(b.installed) - Number(a.installed))
