// Agent 可选的模型，以及启动时怎样带上它
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Agent, Effort, Model } from '../shared/types.ts'

/** 支持获取模型列表并在启动时指定 --model 参数的 Agent */
const SUPPORTED = new Set(['codex', 'claude', 'antigravity'])
const ID = /^[\w.:/\-[\]]+$/
const MAX = 16

/** Codex 配置文件里的默认模型，只看第一个小节之前的顶层设置 */
export function codexDefault(toml: string) {
  const top = toml.split(/^\s*\[/m)[0]!
  return /^\s*model\s*=\s*["']([^"']+)["']/m.exec(top)?.[1]
}

type RawEffort = { value: string; label?: string }
type RawModel = { id: string; label?: string; name?: string; efforts?: RawEffort[]; defaultEffort?: string }
type Ask = (agent: string) => Promise<{ models: RawModel[] }>
export async function withModels(
  agents: Agent[],
  ask: Ask,
  home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
  checkLocalConfig = true
): Promise<Agent[]> {
  return Promise.all(
    agents.map(async (a) => {
      if (!a.installed || !SUPPORTED.has(a.id)) return a
      const got = await ask(a.id).catch(() => null)
      const models: Model[] = (got?.models ?? [])
        .filter((m) => ID.test(m.id))
        .map((m) => {
          const efforts: Effort[] = (m.efforts ?? []).filter((e) => ID.test(e.value)).map((e) => ({ value: e.value, label: e.label ?? e.value }))
          const defaultEffort = m.defaultEffort && efforts.some((e) => e.value === m.defaultEffort) ? m.defaultEffort : undefined
          return {
            id: m.id,
            name: m.label ?? m.name ?? m.id,
            ...(efforts.length ? { efforts } : {}),
            ...(defaultEffort ? { defaultEffort } : {})
          }
        })
      if (!models.length) return a
      const own =
        checkLocalConfig && a.id === 'codex'
          ? codexDefault(await readFile(path.join(home, 'config.toml'), 'utf8').catch(() => ''))
          : undefined
      // 配置里的模型不在账号可用列表中，直接启动会立刻报错
      return { ...a, models: models.slice(0, MAX), ...(own && !models.some((m) => m.id === own) ? { badDefault: own } : {}) }
    })
  )
}
export const withModelArg = (command: string, model: string) =>
  ID.test(model) && !/\s(?:--model|-m)[\s=]/.test(command) ? `${command} --model ${/[[\]]/.test(model) ? `"${model}"` : model}` : command
