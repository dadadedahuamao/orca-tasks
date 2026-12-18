// 看板下拉菜单、新版关于页（含自动更新交互）与问题反馈弹窗
import { useEffect, useRef, useState } from 'preact/hooks'
import type { UpdateState } from '../shared/types.ts'
import { formatBytes, isPageVersionOutdated, normalizeVersion } from '../shared/update.ts'
import type { Actions, ModalState, PopState } from './app.tsx'
import { Icon, Modal, Pop } from './base.tsx'
import { categories, issueDraft, newIssue, repository } from './feedback.ts'

declare const APP_VERSION: string

const RELEASES_URL = repository + '/releases'

/** 关于弹窗顶部山湖帆船矢量插画 */
const Scene = () => (
  <svg viewBox="0 0 456 146" class="help-scene" aria-hidden="true">
    <defs>
      <linearGradient id="help-water" x2="0" y2="1">
        <stop stop-color="#d3edf9" />
        <stop offset="1" stop-color="#72b3e8" />
      </linearGradient>
      <linearGradient id="help-hill" x2=".9" y2=".4">
        <stop stop-color="#356fa5" />
        <stop offset="1" stop-color="#86bce2" />
      </linearGradient>
    </defs>
    <circle cx="323" cy="74" r="20" fill="#fff9df" />
    <path fill="#b4cfe6" d="M0 88L65 70 86 76 114 68 152 85 203 65 213 68 235 58 289 85 308 82 354 94 456 57V114H0Z" />
    <path fill="#f3f8ff" d="M199 67L203 65 213 68 235 58 265 73 239 65 234 69 228 65 216 72Z" />
    <path fill="#8fb6da" d="M0 63L85 88 143 79 206 97 262 89 298 95 350 86 386 71 406 79 456 58V114H0Z" />
    <path fill="url(#help-water)" d="M0 103H456V146H0Z" />
    <path fill="url(#help-hill)" d="M0 56Q41 66 80 84T178 98L231 104H0Z" />
    <path fill="#568fc1" d="M456 66Q422 70 389 91L332 104H456Z" />
    <path fill="#2c5c8e" d="M0 81L68 101 151 114H0ZM456 83L410 101 367 110H456Z" />
    <path stroke="white" opacity=".65" d="M180 107h66m51 0h41m-47 4h24m-160 9h42m88 4h53m-31 4h13m35 5h66m-211 3h29m-128-6h35" />
    <path fill="#fff" d="M288 119V89L270 119Z" />
    <path fill="#ff9850" d="M291 99V119H302Z" />
    <path fill="#224875" d="M269 121H304L299 125H275Z" />
    <path fill="none" stroke="#486b92" stroke-linecap="round" d="M135 57q5 -1 8 3q1 -5 7 -6m8 -7q4 0 6 3q1 -4 6 -5" />
  </svg>
)

/** GitHub 标志矢量图标 */
const GitHub = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path stroke="none" fill="currentColor" d="M12 .7a11.5 11.5 0 0 0-3.64 22.4c.58.1.79-.26.79-.56v-2.15c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.02 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.56-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.12-3.05 0 0 .97-.31 3.16 1.18a11 11 0 0 1 5.76 0c2.19-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.8 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.25 5.68.41.35.78 1.05.78 2.13v3.17c0 .3.21.66.79.55A11.5 11.5 0 0 0 12 .7Z" />
  </svg>
)

/** 反馈纸飞机矢量图标 */
const Plane = () => (
  <svg class="help-plane" viewBox="0 0 105 75" aria-hidden="true">
    <defs>
      <linearGradient id="fold" x2=".7" y2="1">
        <stop stop-color="#b5caff" />
        <stop offset="1" stop-color="#5269db" />
      </linearGradient>
    </defs>
    <path d="M1 54C12 70 43 66 34 53S11 72 55 45" fill="none" stroke="#92a2df" stroke-dasharray="3 3" />
    <path fill="url(#fold)" d="M31 27L93 7 72 61 60 43 46 51 47 36Z" />
    <path fill="#4356b3" d="M47 36L93 7 56 40 46 51Z" />
    <path fill="#c3cfff" d="M46 51L56 40 64 43Z" />
    <path fill="url(#fold)" d="M93 7L54 39 72 61Z" />
    <path fill="#fff" opacity=".64" d="M47 36L93 7 49 35Z" />
  </svg>
)

/** 返回更新安装子阶段的中文展示文案 */
function stageLabel(stage?: UpdateState['stage']): string {
  if (stage === 'verifying') return '校验 SHA-256'
  if (stage === 'installing') return '安装插件'
  return '下载安装包'
}

interface HelpProps {
  x: Actions
  modal: ModalState | null
  pop: PopState | null
  say: (message: string) => void
  update: UpdateState
  onCheckUpdate: () => void
  onInstallUpdate: (forceStandalone?: boolean) => void
  runningCount: number
}

/** 渲染标题下拉菜单以及关于与问题反馈双标签弹窗 */
export function Help({ x, modal, pop, say, update, onCheckUpdate, onInstallUpdate, runningCount }: HelpProps) {
  const [category, choose] = useState<typeof categories[number]>(categories[0])
  const [subject, setSubject] = useState('')
  const [detail, setDetail] = useState('')
  const [includeVersion, setVersion] = useState(true)
  const [preview, setPreview] = useState(false)
  const [copiedCmd, setCopiedCmd] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)
  const detailRef = useRef<HTMLTextAreaElement>(null)

  /** 切换关于弹窗与问题反馈标签页 */
  const show = (type: 'about' | 'feedback') => {
    setPreview(false)
    setCopiedCmd(false)
    x.modal({ type })
  }

  /** 通过宿主外壳或浏览器打开外部链接 */
  const open = async (url: string) => {
    try {
      if (!window.orca) {
        window.open(url, '_blank', 'noopener,noreferrer')
        return
      }
      const result = await window.orca.shell?.openExternal(url)
      if (result?.opened || result?.reason === 'cancelled') return
    } catch {
      // 旧客户端或宿主拒绝打开外链
    }
    say('无法打开 GitHub，请在浏览器访问 github.com/dadadedahuamao/orca-tasks')
  }

  /** 复制指定文本到剪贴板并给出轻提示 */
  const copy = async (text: string, doneText = '已复制') => {
    try {
      await navigator.clipboard.writeText(text)
      say(doneText)
      return true
    } catch {
      say('无法访问剪贴板，请选中文字手动复制')
      return false
    }
  }

  const hasUpdate = update.available && !!update.latest && update.phase !== 'done'
  const displayVersion = update.phase === 'done' && update.installedVersion ? update.installedVersion : APP_VERSION
  const serviceVersion = normalizeVersion(update.currentVersion || '')
  const pageOutdated = update.phase !== 'done' && isPageVersionOutdated(APP_VERSION, serviceVersion)
  const showStalePageDetail = pageOutdated && (update.phase === 'idle' || update.phase === 'latest')

  if (pop?.type === 'help') {
    return (
      <Pop anchor={pop.anchor} width={288} label="看板选项" onClose={x.closePop}>
        <div class="help-menu">
          <button role="menuitem" class="mi" onClick={() => show('about')}>
            <i><img src="icon.png" alt="" /></i>
            <span>
              关于任务看板
              <small>{hasUpdate ? `可更新至 v${update.latest!.version}` : pageOutdated ? `后台已更新至 v${serviceVersion}` : '查看版本与插件信息'}</small>
            </span>
            {hasUpdate && <b class="help-badge">有新版本</b>}
            <Icon n="chevron-right" />
          </button>
          <button role="menuitem" class="mi" onClick={() => show('feedback')}>
            <i><Plane /></i>
            <span>
              问题与建议
              <small>报告问题或提出功能建议</small>
            </span>
            <Icon n="chevron-right" />
          </button>
          <button role="menuitem" class="mi" onClick={() => { x.closePop(); void open(repository) }}>
            <i><GitHub /></i>
            <span>
              GitHub 仓库
              <small>dadadedahuamao/orca-tasks</small>
            </span>
            <Icon n="arrow-up-right" />
          </button>
        </div>
      </Pop>
    )
  }

  if (modal?.type !== 'about' && modal?.type !== 'feedback') return null
  const about = modal.type === 'about'
  const draft = issueDraft(category, subject, detail, includeVersion ? displayVersion : undefined)

  /** 校验表单并打开预填好的 GitHub Issue 页面 */
  const submit = () => {
    if (!subject.trim() || !detail.trim()) {
      setPreview(false)
      say('请填写标题和详细描述')
      requestAnimationFrame(() => (!subject.trim() ? titleRef : detailRef).current?.focus())
      return
    }
    if (!draft.url && !preview) {
      setPreview(true)
      return
    }
    void open(draft.url ?? newIssue)
  }

  const releaseUrl = update.latest?.releaseUrl || RELEASES_URL
  const busyCount = Math.max(runningCount, update.runningCount ?? 0)
  const showIntro = !showStalePageDetail && (update.phase === 'idle' || update.phase === 'checking' || update.phase === 'latest')
  const nextVer = update.latest?.version ?? displayVersion
  const sizeText = update.latest?.size ? formatBytes(update.latest.size) : ''

  /** 计算关于页主操作按钮的文案、样式与点击行为 */
  const renderAction = () => {
    if (update.phase === 'checking') {
      return <button type="button" class="help-action" disabled>正在检查…</button>
    }
    if (update.phase === 'updating') {
      return <button type="button" class="help-action" disabled>更新至 v{nextVer}</button>
    }
    if (update.phase === 'available') {
      return <button type="button" class="help-action primary" onClick={() => onInstallUpdate(false)}>立即更新</button>
    }
    if (update.phase === 'dirty') {
      return <button type="button" class="help-action primary" onClick={() => onInstallUpdate(true)}>独立安装</button>
    }
    if (update.phase === 'done' || showStalePageDetail) {
      return (
        <button type="button" class="help-action primary" onClick={() => location.reload()}>
          立即重新加载
        </button>
      )
    }
    if (update.phase === 'approval') {
      return (
        <button
          type="button"
          class="help-action"
          onClick={async () => {
            if (await copy(update.approvalCommand || `orca plugin update local.task-center --approve <确认码>`, '已复制确认命令')) {
              setCopiedCmd(true)
            }
          }}
        >
          {copiedCmd ? '已复制命令' : '复制确认命令'}
        </button>
      )
    }
    if (update.phase === 'latest' || update.phase === 'error') {
      return <button type="button" class="help-action" onClick={onCheckUpdate}>重新检查</button>
    }
    return <button type="button" class="help-action" onClick={onCheckUpdate}>检查更新</button>
  }

  /** 渲染更新详情区块内容 */
  const renderUpdateDetail = () => {
    if (update.phase === 'available' && update.latest) {
      return (
        <div class="help-detail" aria-live="polite">
          <div class="help-row">
            <strong>
              新版 v{update.latest.version}
              {sizeText && <small class="help-size">{sizeText}</small>}
            </strong>
            <button type="button" class="help-link" onClick={() => void open(releaseUrl)}>发布说明 ↗</button>
          </div>
          <p class="help-notes">{update.latest.notes}</p>
          {busyCount > 0 && <p class="help-warning">有 {busyCount} 项任务正在运行，更新将在任务结束后生效。</p>}
        </div>
      )
    }
    if (update.phase === 'updating') {
      const pct = Math.max(0, Math.min(100, update.progress ?? 0))
      return (
        <div class="help-detail" aria-live="polite">
          <div class="help-row">
            <strong>{stageLabel(update.stage)}</strong>
            <small>{pct}%</small>
          </div>
          <progress class="help-progress" max={100} value={pct} />
          <p>更新期间请保持客户端开启。</p>
        </div>
      )
    }
    if (update.phase === 'done') {
      return (
        <div class="help-detail" aria-live="polite">
          <strong>安装完成</strong>
          <p>
            {update.deferred
              ? `已安装 v${displayVersion}，待当前运行中的任务结束后重新加载即可生效。`
              : `已通过 Orca 更新到 v${displayVersion}，插件后台正在重载，数秒后自动切换为新版本。`}
          </p>
        </div>
      )
    }
    if (update.phase === 'approval') {
      const isInstall = update.approvalReason === 'install'
      return (
        <div class="help-detail" aria-live="polite">
          <strong>{isInstall ? '需要确认插件安装' : '需要确认新增权限'}</strong>
          <p>
            {isInstall
              ? '当前版本已保留。请在终端核对来源与权限并执行下方命令完成安装，完成后后续升级将自动免审批更新。'
              : '当前版本已保留。请先在终端核对并确认权限变更。'}
          </p>
          <div class="help-cmd">{update.approvalCommand || 'orca plugin update local.task-center --approve <确认码>'}</div>
          <button type="button" class="help-link" onClick={() => void open(releaseUrl)}>发布说明 ↗</button>
        </div>
      )
    }
    if (update.phase === 'dirty') {
      return (
        <div class="help-detail" aria-live="polite">
          <strong>本地源码有未提交的改动</strong>
          <p>已跳过更新。可独立安装官方发行包，保留当前源码目录不动。</p>
          <button type="button" class="help-link" onClick={() => void open(releaseUrl)}>发布说明 ↗</button>
        </div>
      )
    }
    if (update.phase === 'error') {
      return (
        <div class="help-detail" aria-live="polite">
          <strong>{update.errorTitle || '检查更新失败'}</strong>
          <p>{update.errorMessage || '请检查网络或代理设置后重试。'}</p>
          <button type="button" class="help-link" onClick={() => void open(releaseUrl)}>发布说明 ↗</button>
        </div>
      )
    }
    if (showStalePageDetail) {
      return (
        <div class="help-detail" aria-live="polite">
          <strong>后台已更新至 v{serviceVersion}</strong>
          <p>当前页面仍停留在 v{APP_VERSION} 缓存，点击右上角「立即重新加载」即可切换至最新版本。</p>
        </div>
      )
    }
    return null
  }

  const tabs = (
    <div class="help-tabs">
      <button type="button" aria-pressed={about} onClick={() => show('about')}>关于</button>
      <button type="button" aria-pressed={!about} onClick={() => show('feedback')}>问题与建议</button>
    </div>
  )

  return (
    <Modal title={about ? '关于任务看板' : '问题与建议'} cls={`help ${about ? 'help-about-mode' : 'help-write-mode'}`} width={456} tools={tabs} onClose={x.closeModal}>
      {about ? (
        <div class="help-about">
          <Scene />
          <div class="help-body">
            <div class="help-logo">
              <img src="icon.png" alt="" />
            </div>
            <div class="help-row help-title-row">
              <div>
                <h2>任务看板</h2>
                <span class="help-version">
                  v{displayVersion}
                  {pageOutdated ? ` · 后台已更新至 v${serviceVersion}` : update.phase === 'latest' ? ' · 已是最新版本' : ''}
                </span>
              </div>
              {renderAction()}
            </div>
            {showIntro && (
              <p class="help-summary">
                把多个项目的任务交给 Agent，
                <br />
                在一处跟进进度、回复提问、验收结果。
              </p>
            )}
            {renderUpdateDetail()}
            <dl>
              <div>
                <dt><Icon n="pen-tool" />开发者</dt>
                <dd>程小虎</dd>
              </div>
              <div>
                <dt><Icon n="monitor" />兼容版本</dt>
                <dd>Orca 1.4.310 及以上</dd>
              </div>
              <div>
                <dt><Icon n="folder" />任务数据</dt>
                <dd>保存在本机</dd>
              </div>
            </dl>
            <footer class="help-about-foot">
              <button type="button" class="help-repo-link" onClick={() => void open(repository)}>GitHub 仓库 ↗</button>
              <span>© 2026 程小虎</span>
            </footer>
          </div>
        </div>
      ) : (
        <div class="help-form">
          <div class="help-intro">
            <Plane />
            <h2>写下你的反馈</h2>
            <p>标题和描述会自动填入 GitHub Issue。</p>
          </div>
          {preview ? (
            <div class="help-preview">
              {!draft.url && <p>内容过长，无法自动预填。请先复制内容，再粘贴到 GitHub。</p>}
              <pre>{draft.markdown}</pre>
              <button type="button" class="btn ghost" onClick={() => void copy(draft.markdown)}><Icon n="copy" />复制内容</button>
            </div>
          ) : (
            <>
              <div class="help-categories">
                {categories.map((c) => (
                  <button type="button" key={c.name} aria-pressed={category === c} onClick={() => choose(c)}>
                    <Icon n={c.icon} />{c.name}
                  </button>
                ))}
              </div>
              <div class="help-sheet">
                <input ref={titleRef} aria-label="标题" placeholder={category.title} maxLength={100} value={subject} onInput={(e) => setSubject(e.currentTarget.value)} />
                <textarea ref={detailRef} aria-label="详细描述" placeholder={category.hint} value={detail} onInput={(e) => setDetail(e.currentTarget.value)} />
                <small><Icon n="file-text" />支持 Markdown<span>{[...detail].length} 字</span></small>
              </div>
              <label>
                附上插件版本 <span>v{displayVersion}</span>
                <input type="checkbox" role="switch" checked={includeVersion} onChange={(e) => setVersion(e.currentTarget.checked)} />
              </label>
            </>
          )}
          <footer>
            <button type="button" class="btn" onClick={() => setPreview(!preview)}><Icon n={preview ? 'pencil' : 'eye'} />{preview ? '返回编辑' : '预览内容'}</button>
            <button type="button" class="btn primary" onClick={submit}><GitHub />{!draft.url && !preview ? '查看长文提交方式' : '前往 GitHub 提交'}<Icon n="arrow-up-right" /></button>
          </footer>
          <small>在 GitHub 确认后才会公开，请勿填写敏感信息。</small>
        </div>
      )}
    </Modal>
  )
}

/** 格式化右下角浮卡的安装阶段进度文案 */
function toastStageText(stage: UpdateState['stage'], pct: number): string {
  if (stage === 'verifying') return `正在校验 SHA-256 文件完整性… ${pct}%`
  if (stage === 'installing') return `正在安装新版本插件… ${pct}%`
  return `正在下载更新包… ${pct}%`
}

/** 右下角悬浮更新推送卡片（支持新版本提醒、原地进度展示、忽略此版本与源码独立安装） */
export function UpdateToast({
  update,
  modalOpen,
  onInstallUpdate,
  onDismissUpdate,
  onOpenAbout,
  say,
  runningCount
}: {
  update: UpdateState
  modalOpen: boolean
  onInstallUpdate: (forceStandalone?: boolean) => void
  onDismissUpdate: (version: string) => void
  onOpenAbout: () => void
  say: (text: string) => void
  runningCount: number
}) {
  const [hiddenUpdating, setHiddenUpdating] = useState(false)
  const [ackDoneVer, setAckDoneVer] = useState('')
  const [dismissedErrKey, setDismissedErrKey] = useState('')
  const prevPhaseRef = useRef(update.phase)

  useEffect(() => {
    if (update.phase === 'updating' && prevPhaseRef.current !== 'updating') {
      setHiddenUpdating(false)
    }
    if (update.phase !== 'error' && dismissedErrKey) {
      setDismissedErrKey('')
    }
    prevPhaseRef.current = update.phase
  }, [update.phase, dismissedErrKey])

  if (modalOpen) return null

  const currentVer = update.currentVersion || APP_VERSION
  const targetVer = update.phase === 'done' ? update.installedVersion || update.latest?.version || '' : update.latest?.version || ''
  if (!targetVer) return null

  const isDismissed = !!update.dismissedVersion && update.dismissedVersion === targetVer
  const errKey = `${targetVer}|${update.errorTitle || ''}|${update.errorMessage || ''}`
  const busyCount = Math.max(runningCount, update.runningCount ?? 0)

  const shouldShow =
    (update.phase === 'available' && update.available && !isDismissed) ||
    (update.phase === 'updating' && !hiddenUpdating) ||
    (update.phase === 'done' && ackDoneVer !== targetVer) ||
    (update.phase === 'dirty' && !isDismissed) ||
    (update.phase === 'approval' && !isDismissed) ||
    (update.phase === 'error' && update.available && dismissedErrKey !== errKey)

  if (!shouldShow) return null

  /** 复制 Orca 权限确认命令到剪贴板并弹出轻提示 */
  const copyApproval = async () => {
    const cmd = update.approvalCommand || 'orca plugin update local.task-center --approve <确认码>'
    try {
      await navigator.clipboard.writeText(cmd)
      say('已复制确认命令')
    } catch {
      say('无法访问剪贴板，请点击更新说明手动复制')
    }
  }

  const pct = Math.max(0, Math.min(100, Math.round(update.progress ?? 0)))
  const dotCls =
    update.phase === 'done'
      ? 'success'
      : update.phase === 'error'
        ? 'error'
        : update.phase === 'dirty' || update.phase === 'approval'
          ? 'warning'
          : update.phase === 'updating'
            ? 'pulse'
            : 'neutral'

  const title =
    update.phase === 'done'
      ? '更新完成'
      : update.phase === 'updating'
        ? '正在更新'
        : update.phase === 'dirty'
          ? '本地源码有未提交的改动'
          : update.phase === 'approval'
            ? update.approvalReason === 'install'
              ? '需要确认插件安装'
              : '需要确认新增权限'
            : update.phase === 'error'
              ? update.errorTitle || '更新失败'
              : '发现新版本'

  const summary =
    update.phase === 'done'
      ? update.deferred || busyCount > 0
        ? `已安装 v${targetVer}，待当前运行中的任务结束后重新加载即可生效。`
        : `已安装 v${targetVer}，插件后台正在重载，数秒后自动切换为新版本。`
      : update.phase === 'dirty'
        ? '已跳过覆盖当前目录。可独立安装官方发行包，保留本地源码目录不动，后续可正常在线更新。'
        : update.phase === 'approval'
          ? update.approvalReason === 'install'
            ? '当前版本已保留。请复制并在终端执行确认命令以完成安装，完成后后续将自动静默升级。'
            : '当前版本已保留。请复制并在终端执行确认命令以完成更新。'
          : update.phase === 'error'
            ? update.errorMessage || '请检查网络或代理设置后重试。'
            : update.latest?.notes || '包含功能优化与问题修复，点击立即更新即可一键安装。'

  return (
    <div class="update-toast" role="status" aria-live="polite" data-phase={update.phase}>
      <div class="ut-head">
        <span class="ut-plugin-name" title="Orca Tasks · 任务看板">Orca Tasks · 任务看板</span>
        <div class="ut-head-right">
          <span class="ut-ver-pill">v{currentVer} → v{targetVer}</span>
          {update.phase === 'updating' && (
            <button type="button" class="ut-close" title="收起（后台继续安装）" aria-label="关闭" onClick={() => setHiddenUpdating(true)}>
              ×
            </button>
          )}
        </div>
      </div>

      <div class="ut-title-wrap">
        <span class={`ut-dot ${dotCls}`} />
        <span>{title}</span>
      </div>

      {update.phase === 'updating' ? (
        <div class="ut-progress-wrap">
          <div class="ut-msg">{toastStageText(update.stage, pct)}</div>
          <div class="ut-progress-track">
            <div class="ut-progress-bar" style={{ width: `${pct}%` }} />
          </div>
        </div>
      ) : (
        <div class="ut-msg">{summary}</div>
      )}

      {update.phase !== 'updating' && (
        <div class="ut-actions">
          {update.phase === 'done' ? (
            <>
              <button type="button" class="ut-btn secondary" onClick={() => setAckDoneVer(targetVer)}>
                知道了
              </button>
              <button type="button" class="ut-btn primary" onClick={() => location.reload()}>
                立即重新加载
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                class="ut-btn ghost"
                onClick={() => {
                  if (update.phase === 'error') {
                    setDismissedErrKey(errKey)
                  } else {
                    onDismissUpdate(targetVer)
                  }
                }}
              >
                忽略此版本
              </button>
              <button type="button" class="ut-btn secondary" onClick={onOpenAbout}>
                更新说明
              </button>
              {update.phase === 'dirty' ? (
                <button type="button" class="ut-btn primary" onClick={() => onInstallUpdate(true)}>
                  独立安装
                </button>
              ) : update.phase === 'approval' ? (
                <button type="button" class="ut-btn primary" onClick={() => void copyApproval()}>
                  复制确认命令
                </button>
              ) : (
                <button type="button" class="ut-btn primary" onClick={() => onInstallUpdate(false)}>
                  {update.phase === 'error' ? '重试更新' : '立即更新'}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
