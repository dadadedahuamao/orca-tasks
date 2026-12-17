// 通过 Codex 自带的命令行归档本机会话。Orca 没有开放会话归档接口
import { execFile } from 'node:child_process'
import { access, readdir, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { searchDirs } from './agents.ts'

/** changed 表示已切换，already 表示本来就是目标状态，missing 表示本机没有这个会话 */
export type ArchiveResult = 'changed' | 'already' | 'missing'
export interface CodexApi {
  setArchived(threadId: string, archived: boolean): Promise<ArchiveResult>
}
/** 本机没有可用的 Codex 命令行，重试也不会成功 */
export class NoCodex extends Error {}

const THREAD = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
type Exec = (home: string, args: string[]) => Promise<void>

/** Orca 的数据目录，其中可能有各 Codex 账号独立的主目录 */
function orcaDir(env: NodeJS.ProcessEnv, user: string) {
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH
  if (process.platform === 'win32') return path.join(env.APPDATA || path.join(user, 'AppData', 'Roaming'), 'orca')
  if (process.platform === 'darwin') return path.join(user, 'Library', 'Application Support', 'orca')
  return path.join(env.XDG_CONFIG_HOME || path.join(user, '.config'), 'orca')
}

/** 列出本机存在的 Codex 主目录：环境变量指定的、默认的，以及 Orca 为各账号准备的，指向同一位置的只保留一个 */
export async function codexHomes(env: NodeJS.ProcessEnv = process.env, user = os.homedir()) {
  const orca = orcaDir(env, user)
  const accounts = await readdir(path.join(orca, 'codex-accounts')).catch(() => [] as string[])
  const all = [
    env.CODEX_HOME,
    path.join(user, '.codex'),
    path.join(orca, 'codex-runtime-home', 'home'),
    ...accounts.map((id) => path.join(orca, 'codex-accounts', id, 'home'))
  ]
  const real = await Promise.all(all.map((dir) => (dir ? realpath(dir).catch(() => '') : '')))
  return [...new Set(real.filter(Boolean))]
}

/** 判断目录及其子目录里是否有指定会话的记录文件，压缩过的也算，目录不存在时视为没有 */
async function holds(dir: string, threadId: string) {
  const files = await readdir(dir, { recursive: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [] as string[]
    throw e
  })
  const id = threadId.toLowerCase()
  return files.some((f) => /\.jsonl(?:\.zst)?$/i.test(f) && f.toLowerCase().replace(/\.jsonl(?:\.zst)?$/, '').endsWith('-' + id))
}

/** 在搜索目录中查找 Codex 命令行，Windows 上优先使用可直接执行的 exe */
async function findCodex(env: NodeJS.ProcessEnv) {
  const names = process.platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex']
  for (const dir of searchDirs(env))
    for (const name of names) {
      const file = path.join(dir, name)
      if (await access(file).then(() => true, () => false)) return file
    }
  throw new NoCodex('找不到 Codex 命令行')
}

/** 在指定主目录下执行 Codex 命令，失败时抛出其最后一行说明 */
async function runCodex(home: string, args: string[]) {
  const bin = await findCodex(process.env)
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: home }
  delete env.ELECTRON_RUN_AS_NODE
  // cmd 脚本必须经由 cmd.exe 执行。参数只有固定的子命令和校验过的会话编号
  const script = /\.cmd$/i.test(bin)
  const file = script ? process.env.ComSpec || 'cmd.exe' : bin
  const argv = script ? ['/d', '/s', '/c', `""${bin}" ${args.join(' ')}"`] : args
  await new Promise<void>((ok, fail) =>
    execFile(file, argv, { env, timeout: 3e4, windowsHide: true, windowsVerbatimArguments: script }, (e, _out, stderr) => {
      if (!e) return ok()
      const reason = String(stderr).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('WARNING')).at(-1)
      fail(new Error(reason || e.message))
    })
  )
}

/** 创建 Codex 会话归档接口。会话被打开中的聊天占用时命令会失败，由调用方稍后重试 */
export function codexApi(exec: Exec = runCodex, homes: () => Promise<string[]> = codexHomes): CodexApi {
  return {
    /** 在保存了该会话的每个主目录里切换归档状态 */
    async setArchived(threadId, archived) {
      if (!THREAD.test(threadId)) return 'missing'
      let result: ArchiveResult = 'missing'
      for (const home of await homes()) {
        const active = await holds(path.join(home, 'sessions'), threadId)
        const stored = await holds(path.join(home, 'archived_sessions'), threadId)
        if (archived ? active : stored) {
          await exec(home, [archived ? 'archive' : 'unarchive', threadId])
          result = 'changed'
        } else if ((active || stored) && result === 'missing') result = 'already'
      }
      return result
    }
  }
}
