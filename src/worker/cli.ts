// 调用 Orca 自带的命令行，用于后台接口没有覆盖的能力
import { execFile } from 'node:child_process'
import path from 'node:path'

/** 安装包内的命令行。未打包运行或找不到时返回空 */
function find() {
  const res = (process as { resourcesPath?: string }).resourcesPath
  return res ? path.join(res, 'bin', process.platform === 'win32' ? 'orca.exe' : 'orca') : undefined
}

const failure = (message: string, code?: string, data?: unknown) => Object.assign(new Error(message), { code, data })

export type Cli = <T>(args: string[], opt?: { timeout?: number; cwd?: string }) => Promise<T>
/** 为远程运行环境附加 CLI 参数 */
export const envArgs = (envId?: string) => (envId ? ['--environment', envId] : [])

/** 执行 Orca 命令行并解析标准 JSON 结果 */
export async function orcaCli<T>(args: string[], { timeout = 15e3, cwd }: { timeout?: number; cwd?: string } = {}): Promise<T> {
  const bin = find()
  if (!bin) throw failure('找不到 Orca 命令行', 'no_cli')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const out = await new Promise<string>((ok, fail) =>
    execFile(bin, [...args, '--json'], { env, cwd, timeout, windowsHide: true, maxBuffer: 4 << 20 }, (e, stdout, stderr) => {
      // 失败时原因写在标准输出的 JSON 里
      if (e && !stdout.trim()) fail(failure(stderr.trim() || e.message, e.code === 'ENOENT' ? 'no_cli' : undefined))
      else ok(stdout)
    })
  )
  const r = JSON.parse(out) as { ok: boolean; result: T; error?: { message?: string; code?: string; data?: unknown } }
  if (!r.ok) throw failure(r.error?.message ?? '命令执行失败', r.error?.code, r.error?.data)
  return r.result
}
