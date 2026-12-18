// 插件自动检测更新、完整性校验与一键安装管理器
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, cp, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { UpdateRelease, UpdateStage, UpdateState } from '../shared/types.ts'
import {
  compareVersions,
  isNewerVersion,
  isTrustedReleaseUrl,
  isValidSha256,
  normalizeVersion,
  parseSha256Sums,
  summarizeReleaseNotes,
  UPDATE_INTERVAL_MS,
  UPDATE_RETRY_MS
} from '../shared/update.ts'
import type { Cli } from './cli.ts'
import { createProxyAwareFetch } from './http.ts'
import type { KV } from './store.ts'
import { extractZip } from './zip.ts'

/** 持久化在本地存储中的更新检查缓存 */
interface PersistedUpdateCache {
  lastCheckedAt?: number
  lastAttemptAt?: number
  etag?: string
  latest?: UpdateRelease
  dismissedVersion?: string
}

/** Orca 插件列表单项精简结构 */
interface OrcaPluginEntry {
  pluginKey?: string
  id?: string
  version?: string
  status?: string
  isDev?: boolean
  source?: { kind?: string; reference?: string; url?: string; path?: string }
}

/** Orca 插件更新命令返回结果精简结构 */
interface OrcaPluginUpdateResult {
  status?: string
  pluginKey?: string
  version?: string
  previousVersion?: string
  approval?: string
  reason?: string
}

/** 自动更新引擎构造依赖 */
export interface UpdaterDeps {
  currentVersion: string
  repo: string
  kv: KV
  cli: Cli
  runningCount: () => number
  post: (event: string, payload: unknown) => void
  log: (message: string) => void
  now?: () => number
  fetchImpl?: typeof fetch
  updatesDir?: string
  checkDirtyRepo?: (dir: string) => Promise<boolean>
}

const STORAGE_KEY = 'update-state'
const REQUEST_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 90_000
const REQUIRED_FILES = ['orca-plugin.json', 'dist/worker.mjs', 'dist/editor/index.html']

/** 检查指定目录本身是否为包含未提交改动的 Git 仓库 */
async function defaultCheckDirtyRepo(dir: string): Promise<boolean> {
  if (!dir || !existsSync(path.join(dir, '.git'))) return false
  return new Promise<boolean>((resolve) => {
    execFile(
      'git',
      ['--no-optional-locks', 'status', '--porcelain'],
      { cwd: dir, windowsHide: true, timeout: 5_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout) => {
        if (err) return resolve(false)
        resolve(stdout.trim().length > 0)
      }
    )
  })
}

/** 判断文件或目录是否存在 */
async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

/** 提取底层异常详情（含 cause 与错误码）供日志排查 */
function describeErrorDetail(err: unknown): string {
  const e = err as Error & { code?: string; cause?: { code?: string; message?: string } }
  const parts = [e?.code, e?.message, e?.cause?.code, e?.cause?.message].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return [...new Set(parts)].join(' | ') || String(err)
}

/** 从错误对象中提取可读错误文案并归类提示标题 */
function classifyError(err: unknown, fallbackTitle: string): { title: string; message: string } {
  const e = err as Error & { name?: string; code?: string; cause?: { code?: string } }
  const msg = describeErrorDetail(err)
  if (e?.code === 'git_auth_failed' || /git_auth_failed/i.test(msg)) {
    return { title: 'Git 访问仓库失败', message: '无法读取 Git 仓库，请检查本机 Git 登录凭据或网络代理后重试。' }
  }
  if (e?.name === 'AbortError' || /timeout|timed out|ETIMEDOUT/i.test(msg)) {
    return { title: '连接 GitHub 超时', message: '请检查网络或代理设置后重试。' }
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EAI_AGAIN|fetch failed|network|socket hang up/i.test(msg)) {
    return { title: '无法连接 GitHub', message: '当前网络无法访问 GitHub Releases，请检查网络或代理后重试。' }
  }
  return { title: fallbackTitle, message: String(e?.message ?? err ?? '').trim() || '请稍后重试。' }
}

/** 判断异常是否属于 Orca 插件安装或权限审批拦截 */
function isApprovalError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code ?? '')
  return code === 'approval_required' || code === 'approval_stale' || /approval_required|approval_stale|--approve/i.test(String((err as Error)?.message ?? ''))
}

/** 根据 Orca 返回动作与调用模式区分审批原因 */
function resolveApprovalReason(err: unknown, mode: 'update' | 'install'): 'permissions' | 'install' {
  const action = String((err as { data?: Record<string, unknown> })?.data?.action ?? '').toLowerCase()
  if (action === 'install') return 'install'
  if (action === 'update') return 'permissions'
  return mode === 'install' ? 'install' : 'permissions'
}

/** 从 Orca 权限审批错误中提取可执行的确认命令 */
function extractApprovalCommand(err: unknown, installTarget: string, pluginKey: string): string {
  const e = err as { message?: string; data?: Record<string, unknown> }
  const data = e?.data ?? {}
  if (typeof data.approveCommand === 'string' && data.approveCommand.trim()) return data.approveCommand.trim()
  if (typeof data.command === 'string' && data.command.trim()) return data.command.trim()
  const fp =
    typeof data.approvalFingerprint === 'string'
      ? data.approvalFingerprint.trim()
      : typeof data.fingerprint === 'string'
        ? data.fingerprint.trim()
        : typeof data.consentFingerprint === 'string'
          ? data.consentFingerprint.trim()
          : ''
  const msg = String(e?.message ?? '')
  const matchedCmd = /(orca\s+plugin\s+(?:install|update)\s+[^\r\n]+--approve\s+\S+)/i.exec(msg)
  if (matchedCmd?.[1]) return matchedCmd[1].trim()
  const matchedFp = /--approve\s+([^\s"'`]+)/i.exec(msg)
  const token = fp || matchedFp?.[1] || '<确认码>'
  if (installTarget) {
    const quoted = /\s/.test(installTarget) || installTarget.includes('\\') || installTarget.includes('/') ? `"${installTarget}"` : installTarget
    return `orca plugin install ${quoted} --approve ${token}`
  }
  return `orca plugin update ${pluginKey || 'local.task-center'} --approve ${token}`
}

/** 判断插件安装来源是否属于支持原生 update 的远程来源（Git / 插件目录 / 插件市场） */
function isRemotePluginSource(kind?: string): boolean {
  const normalized = String(kind ?? '').trim().toLowerCase()
  return normalized === 'git' || normalized === 'catalog' || normalized === 'marketplace'
}

/** 判断插件安装来源是否属于可原地同步的本地目录来源 */
function isLocalDirectorySource(kind?: string): boolean {
  const normalized = String(kind ?? '').trim().toLowerCase()
  return normalized === 'local-path' || normalized === 'local' || normalized === 'folder'
}

/** 将 Orca 插件来源标识转为可读中文标签 */
function formatSourceKindLabel(kind?: string): string {
  const normalized = String(kind ?? '').trim().toLowerCase()
  if (normalized === 'marketplace') return '插件市场'
  if (normalized === 'catalog') return '插件目录'
  if (normalized === 'git') return 'Git 仓库'
  return kind || '未知来源'
}

/** 判断目标路径是否位于指定父目录之内 */
function isSubPath(parentDir: string, targetPath: string): boolean {
  const parent = path.resolve(parentDir)
  const target = path.resolve(targetPath)
  const normParent = process.platform === 'win32' ? parent.toLowerCase() : parent
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target
  const rel = path.relative(normParent, normTarget)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** 从 Git 地址或仓库标识中规范化提取 GitHub 的 owner/repo */
function extractGitHubRepo(urlOrRef?: string): string {
  if (!urlOrRef) return ''
  const text = urlOrRef.trim().replace(/\.git$/i, '').replace(/\/+$/, '')
  const httpsMatch = /^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(text)
  if (httpsMatch?.[1]) return httpsMatch[1].toLowerCase()
  const sshMatch = /^git@github\.com:([^/\s]+\/[^/\s]+)$/i.exec(text)
  if (sshMatch?.[1]) return sshMatch[1].toLowerCase()
  const shortMatch = /^([^/\s:]+\/[^/\s:@]+)(?:@.+)?$/.exec(text)
  if (shortMatch?.[1]) return shortMatch[1].toLowerCase()
  return ''
}

/** 判断本地目录是否为开发源码仓库或源码子目录，避免自动更新误改开发文件 */
async function isLikelySourceWorkspace(dir: string, updatesDir: string): Promise<boolean> {
  if (!dir) return false
  if (isSubPath(updatesDir, dir)) return false
  const markers = ['.git', 'src', 'package.json', 'node_modules']
  for (const name of markers) {
    if (await exists(path.join(dir, name))) return true
  }
  // 向上最多检查 3 层父目录，防止覆盖仓库内 release/task-center 等构建输出目录
  let cur = path.resolve(dir)
  for (let i = 0; i < 3; i++) {
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
    if (await exists(path.join(cur, '.git'))) return true
  }
  return false
}

/** 递归收集目录下全部文件的相对路径 */
async function listRelativeFiles(rootDir: string, base = ''): Promise<string[]> {
  const full = base ? path.join(rootDir, base) : rootDir
  if (!(await exists(full))) return []
  const items = await readdir(full, { withFileTypes: true })
  const out: string[] = []
  for (const item of items) {
    const rel = base ? path.posix.join(base, item.name) : item.name
    if (item.isDirectory()) out.push(...(await listRelativeFiles(rootDir, rel)))
    else if (item.isFile()) out.push(rel)
  }
  return out
}

/** 递归清理同步后残留的空子目录 */
async function removeEmptyDirs(rootDir: string, isRoot = true): Promise<void> {
  if (!(await exists(rootDir))) return
  const items = await readdir(rootDir, { withFileTypes: true })
  for (const item of items) {
    if (item.isDirectory()) {
      await removeEmptyDirs(path.join(rootDir, item.name), false)
    }
  }
  if (!isRoot) {
    const remain = await readdir(rootDir)
    if (remain.length === 0) await rm(rootDir, { recursive: true, force: true })
  }
}

/** 原地同步插件目录内容，保留目标目录本身以兼容 Windows 文件句柄 */
async function syncDirectory(sourceDir: string, targetDir: string): Promise<void> {
  await mkdir(targetDir, { recursive: true })
  const nextFiles = await listRelativeFiles(sourceDir)
  const keepSet = new Set(nextFiles)
  const existingFiles = await listRelativeFiles(targetDir)
  for (const rel of existingFiles) {
    if (!keepSet.has(rel)) {
      await rm(path.join(targetDir, rel), { force: true })
    }
  }
  for (const rel of nextFiles) {
    const src = path.join(sourceDir, rel)
    const dest = path.join(targetDir, rel)
    await mkdir(path.dirname(dest), { recursive: true })
    await cp(src, dest, { force: true })
  }
  await removeEmptyDirs(targetDir)
}

/** Orca Tasks 自动检测与一键更新管理器 */
export class Updater {
  private deps: UpdaterDeps
  private now: () => number
  private fetchImpl: typeof fetch
  private updatesDir: string
  private checkDirtyRepo: (dir: string) => Promise<boolean>
  private cache: PersistedUpdateCache = {}
  private state: UpdateState
  private checkingTask?: Promise<UpdateState>
  private installingTask?: Promise<UpdateState>
  private loaded = false

  /** 初始化更新管理器默认状态 */
  constructor(deps: UpdaterDeps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
    this.fetchImpl = deps.fetchImpl ?? createProxyAwareFetch(deps.log)
    this.updatesDir = deps.updatesDir ?? path.join(os.homedir(), '.orca', 'task-center-updates')
    this.checkDirtyRepo = deps.checkDirtyRepo ?? defaultCheckDirtyRepo
    this.state = {
      phase: 'idle',
      currentVersion: normalizeVersion(deps.currentVersion) || deps.currentVersion,
      available: false
    }
  }

  /** 读取持久化更新缓存并在发现未安装新版时立即恢复提醒状态 */
  async init(): Promise<UpdateState> {
    if (this.loaded) return this.status()
    this.loaded = true
    try {
      const saved = (await this.deps.kv.get(STORAGE_KEY)) as PersistedUpdateCache | null
      if (saved && typeof saved === 'object') {
        this.cache = {
          lastCheckedAt: typeof saved.lastCheckedAt === 'number' ? saved.lastCheckedAt : undefined,
          lastAttemptAt: typeof saved.lastAttemptAt === 'number' ? saved.lastAttemptAt : undefined,
          etag: typeof saved.etag === 'string' ? saved.etag : undefined,
          latest: this.sanitizeRelease(saved.latest),
          dismissedVersion: typeof saved.dismissedVersion === 'string' ? normalizeVersion(saved.dismissedVersion) || undefined : undefined
        }
      }
      if (this.cache.latest && isNewerVersion(this.cache.latest.version, this.state.currentVersion)) {
        this.setState({
          phase: 'available',
          available: true,
          latest: this.cache.latest,
          lastCheckedAt: this.cache.lastCheckedAt,
          dismissedVersion: this.cache.dismissedVersion
        })
        this.deps.log(`已从本地缓存恢复新版提醒：v${this.cache.latest.version}`)
      } else {
        this.state.lastCheckedAt = this.cache.lastCheckedAt
        this.state.dismissedVersion = this.cache.dismissedVersion
      }
    } catch (err) {
      this.deps.log(`读取更新缓存失败：${(err as Error).message}`)
    }
    return this.status()
  }

  /** 获取当前更新状态快照并附带实时运行任务数 */
  status(): UpdateState {
    return {
      ...this.state,
      runningCount: Math.max(0, this.deps.runningCount())
    }
  }

  /** 记录用户忽略的更新版本号，使右下角浮卡不再主动弹出同一版本 */
  async dismiss(version?: string): Promise<UpdateState> {
    await this.init()
    const target = normalizeVersion(version ?? this.state.latest?.version ?? this.cache.latest?.version ?? '')
    if (!target) return this.status()
    this.cache.dismissedVersion = target
    await this.persistCache()
    this.deps.log(`用户已忽略版本更新浮卡提醒：v${target}`)
    this.setState({ dismissedVersion: target })
    return this.status()
  }

  /** 判断当前是否到达下一次后台自动检测时间 */
  shouldAutoCheck(): boolean {
    if (this.state.phase === 'updating' || this.state.phase === 'checking') return false
    const now = this.now()
    const lastSuccess = this.cache.lastCheckedAt ?? 0
    const lastAttempt = this.cache.lastAttemptAt ?? 0
    // 上次尝试失败且未成功刷新：10 分钟后重试
    if (lastAttempt > lastSuccess) {
      return now - lastAttempt >= UPDATE_RETRY_MS
    }
    if (!lastSuccess) return true
    return now - lastSuccess >= UPDATE_INTERVAL_MS
  }

  /** 按周期触发后台静默检测，未到间隔时直接返回缓存状态 */
  async maybeAutoCheck(): Promise<UpdateState> {
    await this.init()
    if (!this.shouldAutoCheck()) return this.status()
    return this.check({ force: false, silent: true })
  }

  /** 执行版本更新检测，支持手动强制检测与后台静默检测 */
  async check(opts: { force?: boolean; silent?: boolean } = {}): Promise<UpdateState> {
    await this.init()
    const force = !!opts.force
    const silent = !!opts.silent
    if (this.state.phase === 'updating') return this.status()
    if (!force && !this.shouldAutoCheck()) return this.status()
    if (this.checkingTask) return this.checkingTask

    const task = this.runCheck(silent).finally(() => {
      if (this.checkingTask === task) this.checkingTask = undefined
    })
    this.checkingTask = task
    return task
  }

  /** 内部执行远端清单拉取、条件缓存判断与版本比较 */
  private async runCheck(silent: boolean): Promise<UpdateState> {
    const prevPhase = this.state.phase
    const prevAvailable = this.state.available
    const prevLatest = this.state.latest
    this.deps.log(`开始检查插件更新（模式：${silent ? '后台静默' : '手动触发'}，当前版本：v${this.state.currentVersion}）`)
    if (!silent) {
      this.setState({
        phase: 'checking',
        errorTitle: undefined,
        errorMessage: undefined,
        approvalCommand: undefined,
        approvalReason: undefined
      })
    }

    const attemptAt = this.now()
    this.cache.lastAttemptAt = attemptAt

    try {
      const fetched = await this.fetchLatestRelease()
      const checkedAt = this.now()
      this.cache.lastCheckedAt = checkedAt
      this.cache.lastAttemptAt = checkedAt
      if (fetched.etag) this.cache.etag = fetched.etag
      if (fetched.release) this.cache.latest = fetched.release
      await this.persistCache()

      const release = fetched.release ?? this.cache.latest
      const baseVersion = this.state.installedVersion ?? this.state.currentVersion
      if (release && isNewerVersion(release.version, baseVersion)) {
        this.deps.log(`检测到可用新版本：v${release.version}（当前 v${baseVersion}）`)
        this.setState({
          phase: 'available',
          available: true,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: undefined,
          errorMessage: undefined,
          approvalCommand: undefined,
          approvalReason: undefined
        })
      } else {
        this.deps.log(`当前已是最新版本：v${baseVersion}`)
        this.setState({
          phase: silent && prevPhase === 'idle' ? 'idle' : 'latest',
          available: false,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: undefined,
          errorMessage: undefined,
          approvalCommand: undefined,
          approvalReason: undefined
        })
      }
    } catch (err) {
      await this.persistCache()
      const classified = classifyError(err, '检查更新失败')
      this.deps.log(`检查插件更新失败（${silent ? '静默跳过' : '展示错误'}）：${classified.title} - ${describeErrorDetail(err)}`)
      if (silent) {
        this.setState({
          phase: prevAvailable && prevLatest ? 'available' : prevPhase === 'checking' ? 'idle' : prevPhase,
          available: prevAvailable,
          latest: prevLatest
        })
      } else {
        this.setState({
          phase: 'error',
          available: prevAvailable,
          latest: prevLatest,
          errorTitle: classified.title,
          errorMessage: classified.message
        })
      }
    }
    return this.status()
  }

  /** 下载、校验并安装最新版本发行包，保留全部任务数据与配置 */
  async install(opts: { forceStandalone?: boolean } = {}): Promise<UpdateState> {
    await this.init()
    if (this.installingTask) return this.installingTask
    const task = this.runInstall(!!opts.forceStandalone).finally(() => {
      if (this.installingTask === task) this.installingTask = undefined
    })
    this.installingTask = task
    return task
  }

  /** 内部按插件安装来源分流执行同源免审批更新或独立发行包安装流程 */
  private async runInstall(forceStandalone: boolean): Promise<UpdateState> {
    let release = this.state.latest ?? this.cache.latest
    if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
      await this.check({ force: true, silent: false })
      release = this.state.latest
      if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
        return this.status()
      }
    }

    if (!isTrustedReleaseUrl(release.downloadUrl, this.deps.repo)) {
      this.deps.log(`拒绝不受信任的安装包下载地址：${release.downloadUrl}`)
      this.setState({
        phase: 'error',
        errorTitle: '安装包地址不受信任',
        errorMessage: '仅允许从官方 GitHub Releases 下载更新。'
      })
      return this.status()
    }

    const pluginInfo = await this.inspectCurrentPlugin()
    const sourceKind = pluginInfo?.source?.kind
    const sourceRef = pluginInfo?.source?.reference || pluginInfo?.source?.path || ''
    const pluginKey = pluginInfo?.pluginKey || 'local.task-center'
    this.deps.log(
      `准备更新插件至 v${release.version}（当前插件：${pluginInfo?.pluginKey ?? '未识别'}，来源：${sourceKind ?? '未知'}，开发模式：${pluginInfo?.isDev ? '是' : '否'}，强制独立安装：${forceStandalone ? '是' : '否'}）`
    )

    // 路径一：Git、插件目录或插件市场安装时直接走 orca plugin update，权限未扩张即可免审批原地升级
    if (!forceStandalone && pluginInfo && !pluginInfo.isDev && pluginInfo.pluginKey && isRemotePluginSource(sourceKind)) {
      return this.updateFromRemoteSource(pluginInfo, release)
    }

    if (!isValidSha256(release.sha256)) {
      this.deps.log(`发行清单缺少有效的 SHA-256 校验值：v${release.version}`)
      this.setState({
        phase: 'error',
        errorTitle: '缺少完整性校验信息',
        errorMessage: '该版本的发布清单缺少 SHA-256 校验值，已取消安装。'
      })
      return this.status()
    }

    const isSourceWorkspace = sourceRef ? await isLikelySourceWorkspace(sourceRef, this.updatesDir) : false
    if (!forceStandalone && sourceRef && (pluginInfo?.isDev || isSourceWorkspace)) {
      const dirty = await this.checkDirtyRepo(sourceRef)
      if (dirty) {
        this.deps.log(`检测到本地开发源码存在未提交改动，已跳过自动更新：${sourceRef}`)
        this.setState({
          phase: 'dirty',
          available: true,
          latest: release,
          errorTitle: undefined,
          errorMessage: undefined
        })
        return this.status()
      }
    }

    const workDir = path.join(this.updatesDir, `tmp-${release.version}-${this.now()}`)
    const currentDir = path.join(this.updatesDir, 'current')
    const canInPlaceLocalUpdate =
      !forceStandalone &&
      !!pluginInfo &&
      !pluginInfo.isDev &&
      !!pluginInfo.pluginKey &&
      isLocalDirectorySource(sourceKind) &&
      !!sourceRef &&
      !isSourceWorkspace &&
      (isSubPath(this.updatesDir, sourceRef) || (await exists(sourceRef)))

    let backupDir: string | undefined
    this.deps.log(`开始下载并安装插件更新：v${release.version}`)
    this.reportProgress('downloading', 5, release)

    try {
      const archive = await this.downloadArchive(release, (pct) => this.reportProgress('downloading', pct, release!))
      this.reportProgress('verifying', 70, release)
      const actualSha = createHash('sha256').update(archive).digest('hex')
      if (actualSha.toLowerCase() !== release.sha256.toLowerCase()) {
        throw new Error(`安装包 SHA-256 校验失败（预期 ${release.sha256.slice(0, 12)}，实际 ${actualSha.slice(0, 12)}）`)
      }
      this.reportProgress('verifying', 80, release)

      this.reportProgress('installing', 85, release)
      await rm(workDir, { recursive: true, force: true })
      await extractZip(archive, workDir)
      await this.validateExtractedPlugin(workDir, release.version)

      if (canInPlaceLocalUpdate) {
        // 路径二 A：本地独立发行包安装时，原地同步原来源目录再调 orca plugin update，保留原授权免审批升级
        if (await exists(sourceRef)) {
          backupDir = path.join(this.updatesDir, `backup-${release.version}-${this.now()}`)
          await syncDirectory(sourceRef, backupDir)
        }
        await syncDirectory(workDir, sourceRef)
        await rm(workDir, { recursive: true, force: true })

        this.reportProgress('installing', 92, release)
        this.deps.log(`已将 v${release.version} 同步至原安装目录 ${sourceRef}，调用 orca plugin update ${pluginKey}`)
        try {
          const res = await this.deps.cli<OrcaPluginUpdateResult>(['plugin', 'update', pluginKey], { timeout: 60_000 })
          const installedVer = normalizeVersion(res?.version ?? '') || release.version
          if (backupDir) await rm(backupDir, { recursive: true, force: true }).catch(() => {})
          this.deps.log(`本地来源原地更新成功：${pluginKey} -> v${installedVer}（approval=${res?.approval ?? 'kept'}）`)
          return this.markDone(release, installedVer)
        } catch (err) {
          if (isApprovalError(err)) {
            // 权限变更等待终端审批时保留 sourceRef 中的新版文件，避免审批指纹失效
            if (backupDir) await rm(backupDir, { recursive: true, force: true }).catch(() => {})
            return this.markApproval(err, release, '', pluginKey, 'update')
          }
          if (backupDir && (await exists(backupDir))) {
            await syncDirectory(backupDir, sourceRef).catch(() => {})
            await rm(backupDir, { recursive: true, force: true }).catch(() => {})
          }
          throw err
        }
      }

      // 路径二 B：首次独立安装或从开发源码切换至独立发行包时，写入固定目录 current 以便后续免审批更新
      await syncDirectory(workDir, currentDir)
      await rm(workDir, { recursive: true, force: true })

      this.reportProgress('installing', 92, release)
      this.deps.log(`已将 v${release.version} 写入固定独立目录 ${currentDir}，调用 orca plugin install`)
      try {
        await this.deps.cli(['plugin', 'install', currentDir], { timeout: 60_000 })
      } catch (err) {
        if (isApprovalError(err)) {
          return this.markApproval(err, release, currentDir, pluginKey, 'install')
        }
        throw err
      }

      return this.markDone(release, release.version)
    } catch (err) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {})
      if (backupDir) await rm(backupDir, { recursive: true, force: true }).catch(() => {})
      const classified = classifyError(err, '更新安装失败')
      this.deps.log(`安装更新 v${release.version} 失败（已保留原版本）：${classified.message}`)
      this.setState({
        phase: 'error',
        available: true,
        latest: release,
        stage: undefined,
        progress: undefined,
        errorTitle: classified.title,
        errorMessage: `${classified.message} 原版本已保留，可重试安装。`
      })
      return this.status()
    }
  }

  /** 通过 Orca 原生 plugin update 命令对 Git、插件目录或插件市场来源执行同源免审批升级 */
  private async updateFromRemoteSource(pluginInfo: OrcaPluginEntry, release: UpdateRelease): Promise<UpdateState> {
    const pluginKey = pluginInfo.pluginKey!
    const sourceKind = pluginInfo.source?.kind ?? 'git'
    this.deps.log(`使用 Orca 原生同源更新：orca plugin update ${pluginKey}（来源：${sourceKind}）`)
    this.reportProgress('installing', 25, release)

    try {
      const res = await this.deps.cli<OrcaPluginUpdateResult>(['plugin', 'update', pluginKey], { timeout: 120_000 })
      const reportedVer = normalizeVersion(res?.version ?? '')
      if (res?.status === 'updated' || (reportedVer && compareVersions(reportedVer, release.version) >= 0)) {
        const finalVer = reportedVer || release.version
        this.deps.log(`同源更新完成：${pluginKey} -> v${finalVer}（status=${res?.status ?? 'updated'}，approval=${res?.approval ?? 'kept'}）`)
        return this.markDone(release, finalVer)
      }

      // 若 Git 安装锁定了旧提交导致 up-to-date 停在旧版本，按官方标签同源安装同一插件键
      const sourceRepo = extractGitHubRepo(pluginInfo.source?.url || pluginInfo.source?.reference)
      if (sourceKind === 'git' && sourceRepo && sourceRepo === this.deps.repo.toLowerCase()) {
        const tagSpec = `${this.deps.repo}@v${release.version}`
        this.deps.log(`orca plugin update 停留在旧版本（v${reportedVer || this.state.currentVersion}），尝试按官方标签更新：${tagSpec}`)
        this.reportProgress('installing', 65, release)
        try {
          await this.deps.cli(['plugin', 'install', tagSpec], { timeout: 120_000 })
          return this.markDone(release, release.version)
        } catch (err) {
          if (isApprovalError(err)) {
            return this.markApproval(err, release, tagSpec, pluginKey, 'install')
          }
          throw err
        }
      }

      const sourceLabel = formatSourceKindLabel(sourceKind)
      throw new Error(`当前插件来源（${sourceLabel}）尚未同步 v${release.version}（当前 ${reportedVer ? `v${reportedVer}` : '版本未变更'}），请稍后重试。`)
    } catch (err) {
      if (isApprovalError(err)) {
        return this.markApproval(err, release, '', pluginKey, 'update')
      }
      const classified = classifyError(err, '更新安装失败')
      this.deps.log(`同源更新 ${pluginKey} 至 v${release.version} 失败（已保留原版本）：${describeErrorDetail(err)}`)
      this.setState({
        phase: 'error',
        available: true,
        latest: release,
        stage: undefined,
        progress: undefined,
        errorTitle: classified.title,
        errorMessage: `${classified.message} 原版本已保留，可重试安装。`
      })
      return this.status()
    }
  }

  /** 将更新状态切入已完成并记录运行任务延后生效标记 */
  private markDone(release: UpdateRelease, installedVersion: string): UpdateState {
    const running = this.deps.runningCount()
    this.deps.log(`插件已成功更新至 v${installedVersion}（当前运行任务数：${running}）`)
    this.setState({
      phase: 'done',
      available: false,
      installedVersion,
      latest: release,
      deferred: running > 0,
      stage: undefined,
      progress: 100,
      approvalCommand: undefined,
      approvalReason: undefined,
      errorTitle: undefined,
      errorMessage: undefined
    })
    return this.status()
  }

  /** 将更新状态切入等待终端确认并记录可执行命令与原因 */
  private markApproval(
    err: unknown,
    release: UpdateRelease,
    installTarget: string,
    pluginKey: string,
    mode: 'update' | 'install'
  ): UpdateState {
    const cmd = extractApprovalCommand(err, installTarget, pluginKey)
    const reason = resolveApprovalReason(err, mode)
    this.deps.log(`更新 v${release.version} 需要终端确认（原因：${reason}）：${cmd}`)
    this.setState({
      phase: 'approval',
      available: true,
      latest: release,
      approvalCommand: cmd,
      approvalReason: reason,
      stage: undefined,
      progress: undefined,
      errorTitle: undefined,
      errorMessage: undefined
    })
    return this.status()
  }

  /** 推送安装子阶段与进度百分比 */
  private reportProgress(stage: UpdateStage, progress: number, latest: UpdateRelease) {
    this.setState({
      phase: 'updating',
      available: true,
      latest,
      stage,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      errorTitle: undefined,
      errorMessage: undefined,
      approvalCommand: undefined,
      approvalReason: undefined
    })
  }

  /** 查询 Orca 宿主中当前正在运行的任务看板插件安装信息 */
  private async inspectCurrentPlugin(): Promise<OrcaPluginEntry | undefined> {
    try {
      const res = await this.deps.cli<{ plugins?: OrcaPluginEntry[] }>(['plugin', 'list'], { timeout: 10_000 })
      const list = Array.isArray(res?.plugins) ? res.plugins : []
      const matches = list.filter((p) => p.pluginKey?.endsWith('.task-center') || p.id === 'task-center')
      if (matches.length <= 1) return matches[0]
      const currentVer = this.state.currentVersion
      return (
        matches.find((p) => p.status === 'running' && normalizeVersion(p.version ?? '') === currentVer) ??
        matches.find((p) => p.status === 'running') ??
        matches.find((p) => normalizeVersion(p.version ?? '') === currentVer) ??
        matches[0]
      )
    } catch (err) {
      this.deps.log(`查询 Orca 插件安装形态失败：${(err as Error).message}`)
      return undefined
    }
  }

  /** 验证解压后的插件目录包含必需运行文件且版本号与目标版本一致 */
  private async validateExtractedPlugin(dir: string, expectedVersion: string) {
    for (const rel of REQUIRED_FILES) {
      if (!(await exists(path.join(dir, rel)))) {
        throw new Error(`安装包内容不完整，缺少 ${rel}`)
      }
    }
    const manifest = JSON.parse(await readFile(path.join(dir, 'orca-plugin.json'), 'utf8')) as { id?: string; version?: string }
    if (manifest.id !== 'task-center') throw new Error('安装包插件标识不匹配')
    if (normalizeVersion(manifest.version ?? '') !== normalizeVersion(expectedVersion)) {
      throw new Error(`安装包内版本号（${manifest.version ?? '未知'}）与目标版本（${expectedVersion}）不一致`)
    }
  }

  /** 优先通过 GitHub Latest Download 获取 update.json，不存在时降级解析 Releases API */
  private async fetchLatestRelease(): Promise<{ release?: UpdateRelease; etag?: string }> {
    const manifestUrl = `https://github.com/${this.deps.repo}/releases/latest/download/update.json`
    const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': `orca-tasks/${this.state.currentVersion}` }
    if (this.cache.etag) headers['If-None-Match'] = this.cache.etag

    const res = await this.fetchWithTimeout(manifestUrl, { headers, redirect: 'follow' }, REQUEST_TIMEOUT_MS)
    if (res.status === 304) {
      this.deps.log('更新清单未变化（HTTP 304），复用本地缓存')
      return { etag: res.headers.get('etag') ?? this.cache.etag }
    }
    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>
      const release = this.sanitizeRelease(json)
      if (!release) throw new Error('更新清单格式无效，缺少版本号或校验值')
      return { release, etag: res.headers.get('etag') ?? undefined }
    }
    if (res.status !== 404) {
      throw new Error(`获取更新清单失败（HTTP ${res.status}）`)
    }

    // 兜底：尚未附带 update.json 时降级读取最新 GitHub Release API
    return this.fetchFromReleasesApi()
  }

  /** 降级从 GitHub Releases API 解析最新版本与 SHA256SUMS 附件 */
  private async fetchFromReleasesApi(): Promise<{ release?: UpdateRelease; etag?: string }> {
    const apiUrl = `https://api.github.com/repos/${this.deps.repo}/releases/latest`
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `orca-tasks/${this.state.currentVersion}`
    }
    const res = await this.fetchWithTimeout(apiUrl, { headers, redirect: 'follow' }, REQUEST_TIMEOUT_MS)
    if (res.status === 404) {
      return { release: undefined }
    }
    if (!res.ok) throw new Error(`请求 GitHub Releases 失败（HTTP ${res.status}）`)
    const data = (await res.json()) as {
      tag_name?: string
      html_url?: string
      published_at?: string
      body?: string
      assets?: { name: string; browser_download_url: string; size: number }[]
    }
    const version = normalizeVersion(data.tag_name ?? '')
    if (!version) return { release: undefined }
    const assets = Array.isArray(data.assets) ? data.assets : []
    const zipAsset = assets.find((a) => a.name.toLowerCase().endsWith('.zip'))
    if (!zipAsset) return { release: undefined }
    const sumAsset = assets.find((a) => a.name === 'SHA256SUMS')
    let sha256 = ''
    if (sumAsset && isTrustedReleaseUrl(sumAsset.browser_download_url, this.deps.repo)) {
      const sumRes = await this.fetchWithTimeout(sumAsset.browser_download_url, { redirect: 'follow' }, REQUEST_TIMEOUT_MS)
      if (sumRes.ok) sha256 = parseSha256Sums(await sumRes.text(), zipAsset.name)
    }
    const release = this.sanitizeRelease({
      version,
      assetName: zipAsset.name,
      downloadUrl: zipAsset.browser_download_url,
      sha256,
      size: zipAsset.size,
      releaseUrl: data.html_url || `https://github.com/${this.deps.repo}/releases/tag/v${version}`,
      notes: data.body ?? '',
      publishedAt: data.published_at
    })
    return { release, etag: res.headers.get('etag') ?? undefined }
  }

  /** 流式下载安装包并按进度回报百分比（5% 到 65%） */
  private async downloadArchive(release: UpdateRelease, onProgress: (pct: number) => void): Promise<Buffer> {
    const res = await this.fetchWithTimeout(
      release.downloadUrl,
      { headers: { 'User-Agent': `orca-tasks/${this.state.currentVersion}` }, redirect: 'follow' },
      DOWNLOAD_TIMEOUT_MS
    )
    if (!res.ok) throw new Error(`下载安装包失败（HTTP ${res.status}）`)
    if (res.url && !isTrustedReleaseUrl(res.url, this.deps.repo)) {
      throw new Error('下载跳转到了不受信任的域名')
    }
    const total = Number(res.headers.get('content-length')) || release.size || 0
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer())
      onProgress(65)
      return buf
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let received = 0
    let lastPct = 5
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      chunks.push(value)
      received += value.byteLength
      if (total > 0) {
        const pct = Math.min(64, 5 + Math.floor((received / total) * 60))
        if (pct >= lastPct + 3) {
          lastPct = pct
          onProgress(pct)
        }
      }
    }
    onProgress(65)
    return Buffer.concat(chunks)
  }

  /** 带超时控制的 HTTP 请求封装 */
  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  /** 校验并归一化远端版本清单字段 */
  private sanitizeRelease(raw: unknown): UpdateRelease | undefined {
    if (!raw || typeof raw !== 'object') return undefined
    const r = raw as Record<string, unknown>
    const version = normalizeVersion(String(r.version ?? ''))
    const downloadUrl = String(r.downloadUrl ?? '').trim()
    if (!version || !downloadUrl || !isTrustedReleaseUrl(downloadUrl, this.deps.repo)) return undefined
    const assetName = String(r.assetName ?? '').trim() || `orca-tasks-v${version}.zip`
    const sha256 = String(r.sha256 ?? '').trim().toLowerCase()
    const size = Number(r.size) || 0
    const releaseUrl = String(r.releaseUrl ?? '').trim() || `https://github.com/${this.deps.repo}/releases/tag/v${version}`
    const notes = summarizeReleaseNotes(String(r.notes ?? ''))
    return {
      version,
      assetName,
      downloadUrl,
      sha256,
      size,
      releaseUrl,
      notes,
      ...(typeof r.publishedAt === 'string' ? { publishedAt: r.publishedAt } : {}),
      ...(typeof r.minHostVersion === 'string' ? { minHostVersion: r.minHostVersion } : {})
    }
  }

  /** 将更新状态缓存写入持久化存储 */
  private async persistCache() {
    try {
      await this.deps.kv.set(STORAGE_KEY, this.cache)
    } catch (err) {
      this.deps.log(`保存更新缓存失败：${(err as Error).message}`)
    }
  }

  /** 合并状态字段并实时向前端广播最新状态 */
  private setState(patch: Partial<UpdateState>) {
    this.state = { ...this.state, ...patch }
    this.deps.post('update', this.status())
  }
}
