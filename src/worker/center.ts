// 承载看板标签页的「任务中心」。它是一个只含占位文件的普通文件夹项目，不在侧栏显示，入口在左下角状态栏
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { KV } from './store.ts'
import type { Host } from './service.ts'

const NAME = '任务中心'
export const BOARD = '任务看板'
export const CENTER_DIR = path.join(os.homedir(), '.orca', NAME)
/** 早期版本把数量写在名称里，升级后改回「任务看板」。用户自己改的名字不动 */
const OURS = /^(任务中心|任务看板|(任务看板 · )?(\d+ 进行中|\d+ 待处理|\d+ 进行中 · \d+ 待处理))$/
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 开头的空字节让 Orca 把占位文件当作二进制，标签上就不会出现对看板没有意义的「更改」按钮 */
const TEXT = '\0这个文件用于在 Orca 中打开任务看板，任务数据不保存在这里。\n'
/** 内容不对时 Orca 会按文本打开，看不到看板，所以每次打开前都核对 */
export async function placeBoard(dir: string) {
  const file = path.join(dir, BOARD)
  if ((await readFile(file, 'utf8').catch(() => null)) === TEXT) return
  await mkdir(dir, { recursive: true })
  await writeFile(file, TEXT)
}

/** 判断两个本机路径是否等价，兼容 Windows 盘符大小写与斜杠差异 */
export function samePath(a: string, b: string) {
  const n = (p: string) => {
    if (/^[a-z]:[\\/]/i.test(p)) return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    const s = path.resolve(p)
    return process.platform === 'win32' ? s.toLowerCase() : s
  }
  return n(a) === n(b)
}

/** 跨平台路径等价比较（不调用本机 path.resolve，避免 Windows 宿主破坏远程 Linux/macOS 路径） */
export function sameRemotePath(a: string, b: string) {
  const norm = (p: string) => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return /^[a-z]:/i.test(s) ? s.toLowerCase() : s
  }
  return norm(a) === norm(b)
}

type Row = { id: string; name: string; path: string; hostId: string | null; projectId?: string | null }
export interface CenterDeps {
  host: Host
  kv: KV
  cli: <T>(args: string[]) => Promise<T>
  log: (m: string) => void
  dir?: string
  pace?: number
}

export class Center {
  id: string | undefined
  private d: CenterDeps
  private dir: string
  private focused: string | undefined
  private pluginKey: string | undefined
  /** 最近一次看到的终端，用来识别 Orca 自动新开的终端 */
  private terms = new Set<string>()
  private adding: Promise<string | undefined> | undefined
  constructor(d: CenterDeps) {
    this.d = d
    this.dir = d.dir ?? CENTER_DIR
  }
  owns = (p: string) => samePath(p, this.dir)

  /** force 为用户主动打开时的行为：入口被移除后重新加回 */
  ensure(force = false) {
    return (this.adding ??= this.find(force).finally(() => (this.adding = undefined)))
  }
  private async row() {
    const { workspaces } = (await this.d.host.call('workspace.list')) as { workspaces: Row[] }
    return workspaces.find((w) => (!w.hostId || w.hostId === 'local') && this.owns(w.path))
  }
  private async find(force: boolean) {
    let row = await this.row()
    if (!row) {
      this.id = undefined
      // 用户移除过，不擅自加回
      if (!force && (await this.d.kv.get('center'))) return undefined
      await placeBoard(this.dir)
      await this.d.cli(['repo', 'add', '--path', this.dir, '--kind', 'folder'])
      await this.d.kv.set('center', { added: true })
      for (let i = 0; i < 10 && !(row = await this.row()); i++) await wait(300 * (this.d.pace ?? 1))
      if (!row) throw new Error('任务中心没有出现在项目列表中')
      this.id = row.id
      // 先放好看板标签，首次点击时 Orca 就不会为空工作区新建终端
      await this.show().catch((e) => this.d.log('预先打开看板失败：' + (e as Error).message))
    }
    this.id = row.id
    await this.tidy(row)
    return row.id
  }
  /** 每次新加入时从侧栏隐藏一次。用户之后自己让它显示出来，不再改回 */
  private async tidy(row: Row) {
    const saved = (await this.d.kv.get('center')) as { hidden?: boolean } | null
    if (saved?.hidden || !row.projectId) return
    try {
      await this.d.host.call('project.setHidden', { projectId: row.projectId, hidden: true })
      if (row.name !== BOARD && OURS.test(row.name)) await this.d.host.call('workspace.rename', { workspaceId: row.id, name: BOARD })
      await this.d.kv.set('center', { added: true, hidden: true })
    } catch (e) {
      this.d.log('隐藏任务中心失败：' + (e as Error).message)
    }
  }
  private async show() {
    await placeBoard(this.dir)
    return this.d.host.call('editor.open', { workspaceId: this.id, path: BOARD })
  }
  async open() {
    const id = await this.ensure(true)
    if (!id) throw new Error('任务中心不可用')
    await this.d.host.call('workspace.open', { workspaceId: id })
    await this.show()
    // 规避 Orca 在启用远程运行环境时静默忽略本机 workspace.open 的问题（stablyai/orca#70898）
    if (!(await this.waitFocused(id))) await this.openByCli()
  }
  private async waitFocused(id: string) {
    if (this.focused === id) return true
    for (let i = 0; i < 6; i++) {
      if (i > 0) await wait(60 * (this.d.pace ?? 1))
      if (this.focused === id) return true
      const ctx = (await this.d.host.call('workspace.readContext').catch(() => null)) as { workspaceId?: string } | null
      if (ctx?.workspaceId === id) {
        this.focused = id
        return true
      }
    }
    return false
  }
  private async resolvePluginKey() {
    if (this.pluginKey) return this.pluginKey
    try {
      const { plugins } = await this.d.cli<{ plugins?: { pluginKey?: string; status?: string; customEditors?: { id?: string }[] }[] }>(['plugin', 'list'])
      const list = plugins ?? []
      const hit =
        list.find((p) => p.pluginKey?.endsWith('.task-center') && p.status === 'running') ??
        list.find((p) => p.pluginKey?.endsWith('.task-center')) ??
        list.find((p) => p.customEditors?.some((e) => e.id === 'board') && p.status === 'running')
      if (hit?.pluginKey) return (this.pluginKey = hit.pluginKey)
    } catch {}
    return (this.pluginKey = 'local.task-center')
  }
  private async openByCli() {
    try {
      const key = await this.resolvePluginKey()
      await this.d.cli(['plugin', 'open', key, '--editor', path.join(this.dir, BOARD)])
    } catch (e) {
      this.pluginKey = undefined
      this.d.log('通过命令行打开看板失败：' + (e as Error).message)
    }
  }

  /** 通过历史记录或快速切换回到任务中心时也显示看板 */
  async onFocus(ctx: { workspaceId?: string; terminals?: { id: string }[] } | null) {
    const entered = !!this.id && ctx?.workspaceId === this.id && this.focused !== this.id
    this.focused = ctx?.workspaceId
    if (ctx?.workspaceId !== this.id || !this.id) return
    if (!entered) {
      this.terms = new Set(ctx?.terminals?.map((t) => t.id))
      return
    }
    const before = this.terms
    await this.show()
    // 看板标签被关掉后再进来，Orca 会先补一个空终端，这里把它收掉
    await wait(1200 * (this.d.pace ?? 1))
    const { terminals } = (await this.d.host.call('terminal.list', { workspaceId: this.id })) as { terminals: { id: string }[] }
    this.terms = new Set()
    for (const t of terminals) {
      if (before.has(t.id) || this.focused !== this.id) this.terms.add(t.id)
      else await this.d.host.call('terminal.close', { terminalId: t.id }).catch(() => this.terms.add(t.id))
    }
  }
  async init() {
    await this.ensure()
    if (!this.id) return
    await placeBoard(this.dir)
    const { terminals } = (await this.d.host.call('terminal.list', { workspaceId: this.id })) as { terminals: { id: string }[] }
    this.terms = new Set(terminals.map((t) => t.id))
  }
}
