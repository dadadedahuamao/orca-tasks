// 插件后台入口：注册命令、请求、事件与钩子
import type { OrcaWorkerApi } from 'orca/worker'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { TaskInput } from '../shared/types.ts'
import { detectAgents } from './agents.ts'
import { Bridge } from './bridge.ts'
import { BOARD, Center, placeBoard } from './center.ts'
import { chatApi } from './chat.ts'
import { orcaCli } from './cli.ts'
import { codexApi } from './codex.ts'
import type { ImagePart } from './images.ts'
import { withModels } from './models.ts'
import { RemoteDiscovery } from './remote.ts'
import { Service, UserError, type StatusEvent, type ToolEvent } from './service.ts'
import { Store, type KV } from './store.ts'
import { Updater } from './updater.ts'
import { UPDATE_INITIAL_DELAY_MS, UPDATE_POLL_TICK_MS } from '../shared/update.ts'

declare const APP_VERSION: string

const UPDATE_REPO = 'dadadedahuamao/orca-tasks'

let service: Service | undefined
let bridge: Bridge | undefined
let timers: NodeJS.Timeout[] = []
let initTimer: NodeJS.Timeout | undefined
let store: Store | undefined

export default async function activate(orca: OrcaWorkerApi) {
  const host = { call: (method: string, params: unknown = {}) => (orca.host.call as (m: string, p: unknown) => Promise<never>)(method, params) }
  const kv: KV = {
    get: async (key) => ((await host.call('storage.get', { key })) as { value: unknown }).value,
    // 去掉 undefined，宿主只接受标准 JSON
    set: (key, value) => host.call('storage.set', { key, value: JSON.parse(JSON.stringify(value)) }),
    delete: (key) => host.call('storage.delete', { key }),
    keys: async () => ((await host.call('storage.keys')) as { keys: string[] }).keys
  }
  const log = (m: string) => orca.log(m)
  const post = (event: string, payload: unknown) => {
    try {
      orca.panels.post(event, JSON.parse(JSON.stringify(payload)))
    } catch (e) {
      log(`推送失败：${(e as Error).message}`)
    }
  }
  store = new Store(kv, (m) => {
    log(m)
    post('notice', m)
  })
  const center = new Center({ host, kv, log, cli: orcaCli })
  const remote = new RemoteDiscovery(orcaCli, { log })
  const s = (service = new Service({
    host,
    store,
    log,
    post,
    chat: chatApi(orcaCli),
    codex: codexApi(),
    remote,
    detect: async () => withModels(await detectAgents(() => orcaCli(['agent', 'installed'])), (id) => orcaCli(['agent', 'models', '--agent', id])),
    hides: center.owns
  }))

  const updater = new Updater({
    currentVersion: typeof APP_VERSION === 'string' ? APP_VERSION : '1.1.0',
    repo: UPDATE_REPO,
    kv,
    cli: orcaCli,
    runningCount: () => [...store!.tasks.values()].filter((t) => !t.archivedAt && t.status === 'running').length,
    post,
    log
  })

  // 先注册再读取数据，启动期间到达的请求等待初始化完成
  const ready = center
    .init()
    .catch((e) => log('添加任务中心失败：' + (e as Error).message))
    .then(() => s.init())
    .then(() => {
      s.retryCodexArchive(true)
      return updater.init()
    })
  ready.catch((e) => log('启动失败：' + (e as Error).message))
  const on = (name: string, fn: (input: never) => unknown) =>
    orca.panels.handle(name, async (input) => {
      await ready
      try {
        return JSON.parse(JSON.stringify((await fn(input as never)) ?? null))
      } catch (e) {
        if (!(e instanceof UserError)) log(`${name} 失败：${(e as Error)?.stack ?? e}`)
        throw e
      }
    })
  type Id = { id: string }
  on('snapshot', () => s.snapshot())
  on('meta.refresh', async () => {
    await s.refresh({ waitRemote: true, forceRemote: true })
    return s.meta()
  })
  on('detail', (v: Id) => s.detail(v.id))
  on('tail', (v: Id) => s.tail(v.id))
  on('prompt.start', (v: Parameters<Service['startPrompt']>[0]) => s.startPrompt(v))
  on('task.save', (v: TaskInput) => s.save(v))
  on('task.patch', (v: Id & Parameters<Service['patch']>[1]) => s.patch(v.id, v))
  on('task.run', (v: Id & { mode: 'here' | 'new'; focus: boolean }) => s.run(v.id, v.mode === 'new' ? 'new' : 'here', !!v.focus))
  on('task.stop', (v: Id) => s.stop(v.id))
  on('task.reply', (v: Id & { text: string }) => s.reply(v.id, v.text))
  on('task.focus', (v: Id) => s.focus(v.id))
  on('task.accept', (v: Id) => s.accept(v.id))
  on('task.reopen', (v: Id) => s.reopen(v.id))
  on('task.archive', async (v: Id) => {
    const res = s.archive(v.id)
    return { ...res, task: await s.waitArchiveSync(v.id) }
  })
  on('task.restore', async (v: Id) => {
    s.restore(v.id)
    return { task: await s.waitArchiveSync(v.id) }
  })
  on('task.delete', (v: Id) => s.delete(v.id))
  on('task.deleteMany', (v: { ids: string[] }) => s.deleteMany(v.ids))
  on('task.undo', async (v: { token: string }) => {
    const res = s.undo(v.token)
    return { task: await s.waitArchiveSync(res.task.id) }
  })
  on('settings.save', (v: { autoArchiveDays?: number; archiveChatWithTask?: boolean; taskDefaults?: import('../shared/types.ts').TaskDefaults | null }) => s.saveSettings(v))
  on('image.put', (v: ImagePart) => s.images.put(v))
  on('image.thumb', (v: Id) => s.images.thumb(v.id))
  on('image.read', (v: Id & { i: number }) => s.images.read(v.id, v.i))
  on('ui.save', (v: unknown) => {
    s.ui = v
  })
  on('update.status', () => updater.status())
  on('update.check', (v: { force?: boolean; silent?: boolean } | null) => updater.check({ force: !!v?.force, silent: !!v?.silent }))
  on('update.install', (v: { forceStandalone?: boolean } | null) => updater.install({ forceStandalone: !!v?.forceStandalone }))
  on('update.dismiss', (v: { version?: string } | null) => updater.dismiss(v?.version))

  orca.events.on('agent.status.changed', (e) => void ready.then(() => s.onStatus(e as StatusEvent)).catch((err) => log('处理状态失败：' + (err as Error).message)))
  const changed = () => void ready.then(() => s.refresh()).catch(() => {})
  orca.events.on('workspace.created', changed)
  orca.events.on('workspace.removed', changed)
  orca.events.on('workspace.changed', ({ context }) =>
    void ready
      .then(() => {
        s.onFocus(context?.workspaceId)
        return center.onFocus(context)
      })
      .catch((e) => log('打开看板失败：' + (e as Error).message))
  )
  // 钩子只记录并立即放行，不影响 Agent 速度
  orca.hooks.on('agent.tool.before', (e, next) => {
    void ready.then(() => s.onTool('before', e as ToolEvent)).catch(() => {})
    return next(e)
  })
  orca.hooks.on('agent.tool.after', (e, next) => {
    void ready.then(() => s.onTool('after', e as ToolEvent)).catch(() => {})
    return next(e)
  })
  orca.hooks.on('agent.launch.before', (e, next) => {
    const command = s.launchCommand(e)
    return next(command ? { ...e, command } : e)
  })
  orca.commands.register('open', () => openBoard())

  async function openBoard() {
    try {
      await center.open()
      void s.updateBar(true)
      return undefined
    } catch (e) {
      log('任务中心打开失败，改为在当前工作区打开：' + (e as Error).message)
      return openHere()
    }
  }
  /** 备用方式：在当前工作区写入占位文件。远程工作区不能写，改用第一个本机工作区 */
  async function openHere() {
    const ctx = await orca.host.call('workspace.readContext', {}).catch(() => null)
    const { workspaces } = await orca.host.call('workspace.list', {})
    const local = workspaces.filter((w) => !w.hostId || w.hostId === 'local')
    const cur = local.find((w) => w.id === ctx?.workspaceId)
    const order = [...(cur ? [cur] : []), ...local.filter((w) => w !== cur)]
    if (!order.length) return '请先在 Orca 中添加一个本机项目，再打开任务看板'
    let error = ''
    for (const w of order.slice(0, 5)) {
      try {
        const dir = path.join(w.path, '.orca', 'tasks')
        await mkdir(dir, { recursive: true })
        await keep(path.join(dir, '.gitignore'), '*\n')
        await placeBoard(dir)
        if (w !== cur) await orca.host.call('workspace.open', { workspaceId: w.id })
        await orca.host.call('editor.open', { workspaceId: w.id, path: `.orca/tasks/${BOARD}` })
        return undefined
      } catch (e) {
        error = (e as Error).message
      }
    }
    return '任务看板打开失败：' + error
  }

  await ready
  bridge = new Bridge({ service: s, openBoard, log })
  void bridge.start().catch((e) => log('启动本机建单桥接失败：' + (e as Error).message))
  timers = [
    setInterval(() => void s.tick(), 5e3),
    setInterval(() => {
      s.sweep()
      void s.cleanImages()
    }, 36e5),
    setInterval(() => void updater.maybeAutoCheck().catch((e) => log('定时检测更新异常：' + (e as Error).message)), UPDATE_POLL_TICK_MS)
  ]
  initTimer = setTimeout(() => void updater.maybeAutoCheck().catch((e) => log('首次检测更新异常：' + (e as Error).message)), UPDATE_INITIAL_DELAY_MS)
  initTimer.unref?.()
}
async function keep(file: string, text: string) {
  const old = await readFile(file, 'utf8').catch(() => null)
  if (old !== text) await writeFile(file, text)
}
export async function deactivate() {
  clearTimeout(initTimer)
  initTimer = undefined
  timers.forEach(clearInterval)
  await bridge?.close().catch(() => {})
  bridge = undefined
  service?.dispose()
  await store?.flush()
}
