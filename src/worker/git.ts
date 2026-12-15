// 只读 Git 查询。直接执行 git，不经过命令解释器，也不弹出窗口
import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { FileChange } from '../shared/types.ts'

const git = (cwd: string, ...args: string[]) =>
  new Promise<string>((ok, no) =>
    execFile('git', ['-c', 'core.quotepath=off', '--no-optional-locks', ...args], { cwd, windowsHide: true, timeout: 1e4, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, out) => (e ? no(e) : ok(out)))
  )
const MAX = 200
const isOurs = (p: string) => p.startsWith('.orca/tasks/')

async function lineCount(file: string) {
  try {
    const s = await stat(file)
    if (!s.isFile() || s.size > 1 << 20) return 0
    const t = await readFile(file)
    if (t.includes(0)) return 0
    let n = 0
    for (const b of t) if (b === 10) n++
    return t.length && t.at(-1) !== 10 ? n + 1 : n
  } catch {
    return 0
  }
}

/** 相对 base 的全部改动，含未跟踪文件。不是 Git 目录时返回 null */
export async function changes(root: string, base?: string): Promise<FileChange[] | null> {
  try {
    // 统一从仓库根目录统计，子目录工作区也能得到完整路径
    const top = (await git(root, 'rev-parse', '--show-toplevel')).trim()
    const [num, extra] = await Promise.all([
      base ? git(top, 'diff', '--numstat', '-z', '--no-renames', base, '--') : Promise.resolve(''),
      git(top, 'ls-files', '--others', '--exclude-standard', '-z')
    ])
    const out: FileChange[] = []
    for (const rec of num.split('\0').filter(Boolean)) {
      const [add, del, ...rest] = rec.split('\t')
      const p = rest.join('\t')
      if (p && !isOurs(p)) out.push({ path: p, add: Number(add) || 0, del: Number(del) || 0 })
    }
    for (const p of extra.split('\0').filter((x) => x && !isOurs(x)).slice(0, MAX)) out.push({ path: p, add: await lineCount(path.join(top, p)), del: 0 })
    return out
  } catch {
    return null
  }
}
export async function head(root: string) {
  try {
    return (await git(root, 'rev-parse', '--verify', 'HEAD')).trim()
  } catch {
    return undefined
  }
}
const sig = (f: FileChange) => `${f.add}/${f.del}`
export const baselineOf = (list: FileChange[]) => Object.fromEntries(list.slice(0, MAX).map((f) => [f.path, sig(f)]))
/** 去掉启动前就存在且没有继续变化的改动 */
export const sinceBaseline = (list: FileChange[], baseline: Record<string, string> = {}) => list.filter((f) => baseline[f.path] !== sig(f)).slice(0, MAX)
