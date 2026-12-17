// Orca Tasks 自动检测更新、完整性校验与升级兼容测试
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { UpdateState } from '../src/shared/types.ts'
import {
  compareVersions,
  formatBytes,
  isNewerVersion,
  isTrustedReleaseUrl,
  parseSha256Sums,
  UPDATE_INTERVAL_MS,
  UPDATE_RETRY_MS
} from '../src/shared/update.ts'
import type { KV } from '../src/worker/store.ts'
import { createProxyAwareFetch, parseProxyUrl, readEnvProxy, shouldBypassProxy } from '../src/worker/http.ts'
import { Updater } from '../src/worker/updater.ts'
import { createZip, extractZip } from '../src/worker/zip.ts'

/** 构造内存键值存储，用于离线模拟插件持久化存储 */
function makeMemoryKV(): KV {
  const map = new Map<string, unknown>()
  return {
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null
    },
    async set(key, value) {
      map.set(key, structuredClone(value))
    },
    async delete(key) {
      map.delete(key)
    },
    async keys() {
      return [...map.keys()]
    }
  }
}

/** 构造有效的 Orca Tasks 发行包 ZIP 与 SHA-256 */
function buildOrcaReleaseZip(version: string) {
  const zip = createZip([
    { name: 'orca-plugin.json', data: Buffer.from(JSON.stringify({ id: 'task-center', version }), 'utf8') },
    { name: 'dist/worker.mjs', data: Buffer.from(`export const ver = "${version}"\n`, 'utf8') },
    { name: 'dist/editor/index.html', data: Buffer.from('<!doctype html><title>board</title>\n', 'utf8') }
  ])
  const sha256 = createHash('sha256').update(zip).digest('hex')
  return { zip, sha256 }
}

test('语义化版本号逐段按数值比较，第三位不设上限且校验可信地址', () => {
  assert.equal(compareVersions('v1.1.10', 'v1.1.9'), 1)
  assert.equal(compareVersions('1.2.0', '1.1.99'), 1)
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1)
  assert.equal(compareVersions('1.1.0', 'v1.1.0'), 0)
  assert.equal(isNewerVersion('1.1.10', '1.1.9'), true)
  assert.equal(isNewerVersion('1.1.0', '1.1.0'), false)
  assert.equal(formatBytes(156 * 1024), '156 KB')
  assert.equal(isTrustedReleaseUrl('https://github.com/dadadedahuamao/orca-tasks/releases/download/v1.1.0/orca-tasks-v1.1.0.zip', 'dadadedahuamao/orca-tasks'), true)
  assert.equal(isTrustedReleaseUrl('https://evil.example.com/orca-tasks-v1.1.0.zip', 'dadadedahuamao/orca-tasks'), false)
  assert.equal(isTrustedReleaseUrl('http://github.com/dadadedahuamao/orca-tasks/releases/download/v1.1.0/a.zip', 'dadadedahuamao/orca-tasks'), false)
  assert.equal(parseSha256Sums(`${'a'.repeat(64)}  orca-tasks-v1.1.0.zip\n`, 'orca-tasks-v1.1.0.zip'), 'a'.repeat(64))
})

test('代理地址解析支持 Windows 多协议格式、环境变量与 NO_PROXY 绕过规则', () => {
  const single = parseProxyUrl('127.0.0.1:7890')
  assert.equal(single?.host, '127.0.0.1')
  assert.equal(single?.port, 7890)
  const multi = parseProxyUrl('http=127.0.0.1:7890;https=127.0.0.1:7891')
  assert.equal(multi?.port, 7891)
  const envCfg = readEnvProxy({ HTTPS_PROXY: 'http://127.0.0.1:8080', NO_PROXY: 'localhost,*.internal.local' })
  assert.equal(envCfg?.port, 8080)
  assert.equal(shouldBypassProxy('api.internal.local', envCfg?.bypass ?? []), true)
  assert.equal(shouldBypassProxy('github.com', envCfg?.bypass ?? []), false)
})

test('HTTPS 代理请求必须复用隧道套接字且不绕过代理直连目标域名', async () => {
  let receivedHost = ''
  let receivedPath = ''
  const upstream = http.createServer((req, res) => {
    receivedHost = req.headers.host ?? ''
    receivedPath = req.url ?? ''
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const port = (upstream.address() as net.AddressInfo).port
  let tunnelCalled = 0
  try {
    const fetchProxy = createProxyAwareFetch({
      detectProxy: async () => ({
        url: 'http://127.0.0.1:7890',
        host: '127.0.0.1',
        port: 7890,
        bypass: [],
        source: 'test-proxy'
      }),
      openTunnel: async () => {
        tunnelCalled++
        return await new Promise<net.Socket>((resolve, reject) => {
          const sock = net.connect(port, '127.0.0.1', () => resolve(sock))
          sock.once('error', reject)
        })
      }
    })
    const res = await fetchProxy('https://proxy-only.invalid/releases/latest/download/update.json', {
      headers: { Accept: 'application/json' }
    })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
    assert.equal(tunnelCalled, 1)
    assert.equal(receivedHost, 'proxy-only.invalid')
    assert.equal(receivedPath, '/releases/latest/download/update.json')
  } finally {
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  }
})

test('ZIP 解压支持校验完整性并拦截路径穿越攻击', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orca-zip-test-'))
  try {
    const valid = createZip([{ name: 'nested/hello.txt', data: Buffer.from('你好世界', 'utf8') }])
    const files = await extractZip(valid, dir)
    assert.deepEqual(files, ['nested/hello.txt'])
    assert.equal(await readFile(path.join(dir, 'nested/hello.txt'), 'utf8'), '你好世界')

    const malicious = createZip([{ name: '../escape.txt', data: Buffer.from('bad', 'utf8') }])
    await assert.rejects(() => extractZip(malicious, dir), /越界路径/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('每 2 小时自动检测、304 ETag 缓存复用、失败 10 分钟静默重试与手动报错', async () => {
  let clock = 1_700_000_000_000
  const kv = makeMemoryKV()
  const events: UpdateState[] = []
  let reqCount = 0
  let mode: 'new' | '304' | 'fail' = 'new'
  const { sha256, zip } = buildOrcaReleaseZip('1.1.0')

  const fetchImpl: typeof fetch = async (_url, init) => {
    reqCount++
    if (mode === 'fail') throw new Error('network error')
    const headers = new Headers(init?.headers)
    if (mode === '304' && headers.get('if-none-match') === '"etag-110"') {
      return new Response(null, { status: 304, headers: { etag: '"etag-110"' } })
    }
    return new Response(
      JSON.stringify({
        version: '1.1.0',
        assetName: 'orca-tasks-v1.1.0.zip',
        downloadUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases/download/v1.1.0/orca-tasks-v1.1.0.zip',
        sha256,
        size: zip.length,
        releaseUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases/tag/v1.1.0',
        notes: '支持自动更新'
      }),
      { status: 200, headers: { 'content-type': 'application/json', etag: '"etag-110"' } }
    )
  }

  const updater = new Updater({
    currentVersion: '1.0.0',
    repo: 'dadadedahuamao/orca-tasks',
    kv,
    cli: async () => ({ plugins: [] }) as never,
    runningCount: () => 0,
    post: (_ev, p) => events.push(p as UpdateState),
    log: () => {},
    now: () => clock,
    fetchImpl
  })

  // 首次静默检查命中新版
  const first = await updater.maybeAutoCheck()
  assert.equal(first.phase, 'available')
  assert.equal(first.available, true)
  assert.equal(first.latest?.version, '1.1.0')
  assert.equal(reqCount, 1)

  // 未满 2 小时不再重复请求
  clock += UPDATE_INTERVAL_MS - 1000
  await updater.maybeAutoCheck()
  assert.equal(reqCount, 1)

  // 满 2 小时后带 ETag 发起条件请求，304 复用缓存
  clock += 2000
  mode = '304'
  const second = await updater.maybeAutoCheck()
  assert.equal(reqCount, 2)
  assert.equal(second.phase, 'available')
  assert.equal(second.latest?.version, '1.1.0')

  // 2 小时后后台静默失败，保持已有提醒状态不弹窗报错，10 分钟后再重试
  clock += UPDATE_INTERVAL_MS + 1000
  mode = 'fail'
  const silentFail = await updater.maybeAutoCheck()
  assert.equal(reqCount, 3)
  assert.equal(silentFail.phase, 'available')

  clock += UPDATE_RETRY_MS - 1000
  await updater.maybeAutoCheck()
  assert.equal(reqCount, 3)

  clock += 2000
  await updater.maybeAutoCheck()
  assert.equal(reqCount, 4)

  // 手动强制检查失败时切入 error 状态展示明确提示
  const manualFail = await updater.check({ force: true, silent: false })
  assert.equal(manualFail.phase, 'error')
  assert.ok(manualFail.errorTitle)
})

test('Orca 一键安装：支持 SHA-256 校验、权限审批拦截、本地脏源码保护与完整安装', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'orca-updater-test-'))
  try {
    const kv = makeMemoryKV()
    const { zip, sha256 } = buildOrcaReleaseZip('1.1.0')
    let corruptZip = false
    let cliMode: 'ok' | 'approval' = 'ok'
    let isDev = true
    let dirtyRepo = true
    const cliCalls: string[][] = []

    const fetchImpl: typeof fetch = async (url) => {
      const target = String(url)
      if (target.endsWith('update.json')) {
        return new Response(
          JSON.stringify({
            version: '1.1.0',
            assetName: 'orca-tasks-v1.1.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases/download/v1.1.0/orca-tasks-v1.1.0.zip',
            sha256,
            size: zip.length,
            releaseUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases/tag/v1.1.0',
            notes: '升级至 v1.1.0'
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(new Uint8Array(corruptZip ? Buffer.from('corrupted-archive') : zip), { status: 200 })
    }

    const updater = new Updater({
      currentVersion: '1.0.0',
      repo: 'dadadedahuamao/orca-tasks',
      kv,
      updatesDir: tmpDir,
      runningCount: () => 1,
      post: () => {},
      log: () => {},
      fetchImpl,
      checkDirtyRepo: async () => dirtyRepo,
      cli: async (args) => {
        cliCalls.push(args)
        if (args[0] === 'plugin' && args[1] === 'list') {
          return { plugins: [{ pluginKey: 'local.task-center', isDev, source: { reference: 'E:\\dev\\orca-tasks' } }] } as never
        }
        if (args[0] === 'plugin' && args[1] === 'install') {
          if (cliMode === 'approval') {
            throw Object.assign(new Error('需要确认新增权限'), {
              code: 'approval_required',
              data: { approveCommand: `orca plugin install "${args[2]}" --approve ap1-demo123` }
            })
          }
          return { installed: true } as never
        }
        return {} as never
      }
    })

    await updater.check({ force: true, silent: false })

    // 1. 开发模式存在未提交改动时返回 dirty，保护本地源码不执行安装
    const dirtyState = await updater.install({ forceStandalone: false })
    assert.equal(dirtyState.phase, 'dirty')
    assert.equal(cliCalls.some((c) => c[1] === 'install'), false)

    // 2. SHA-256 校验失败时拦截安装
    corruptZip = true
    const badHash = await updater.install({ forceStandalone: true })
    assert.equal(badHash.phase, 'error')
    assert.match(badHash.errorMessage ?? '', /SHA-256/)
    assert.equal(cliCalls.some((c) => c[1] === 'install'), false)

    // 3. Orca 新增权限需确认时切入 approval 并返回确认命令
    corruptZip = false
    cliMode = 'approval'
    const approvalState = await updater.install({ forceStandalone: true })
    assert.equal(approvalState.phase, 'approval')
    assert.match(approvalState.approvalCommand ?? '', /--approve ap1-demo123/)

    // 4. 正常安装完成并标记运行中任务延后生效，且保留原数据目录
    cliMode = 'ok'
    isDev = false
    dirtyRepo = false
    const done = await updater.install({ forceStandalone: false })
    assert.equal(done.phase, 'done')
    assert.equal(done.installedVersion, '1.1.0')
    assert.equal(done.available, false)
    assert.equal(done.deferred, true)
    const installedManifest = JSON.parse(await readFile(path.join(tmpDir, 'releases', 'v1.1.0', 'orca-plugin.json'), 'utf8'))
    assert.equal(installedManifest.version, '1.1.0')
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('忽略指定版本会持久化 dismissedVersion 并在重启后恢复', async () => {
  const kv = makeMemoryKV()
  const manifest = {
    version: '1.6.0',
    assetName: 'orca-tasks-v1.6.0.zip',
    downloadUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases/download/v1.6.0/orca-tasks-v1.6.0.zip',
    sha256: 'a'.repeat(64),
    size: 1234,
    releaseUrl: 'https://github.com/dadadedahuamao/orca-tasks/releases/tag/v1.6.0',
    notes: '- 新增右下角浮卡'
  }
  const updater = new Updater({
    currentVersion: '1.5.0',
    repo: 'dadadedahuamao/orca-tasks',
    kv,
    cli: async () => ({}) as never,
    runningCount: () => 0,
    post: () => {},
    log: () => {},
    fetchImpl: async () => new Response(JSON.stringify(manifest), { status: 200 })
  })

  await updater.check({ force: true, silent: false })
  const dismissed = await updater.dismiss('v1.6.0')
  assert.equal(dismissed.dismissedVersion, '1.6.0')
  assert.equal(dismissed.available, true)

  const reloaded = new Updater({
    currentVersion: '1.5.0',
    repo: 'dadadedahuamao/orca-tasks',
    kv,
    cli: async () => ({}) as never,
    runningCount: () => 0,
    post: () => {},
    log: () => {}
  })
  const restored = await reloaded.init()
  assert.equal(restored.phase, 'available')
  assert.equal(restored.dismissedVersion, '1.6.0')
})
