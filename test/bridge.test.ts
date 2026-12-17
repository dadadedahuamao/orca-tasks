import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Bridge } from '../src/worker/bridge.ts'
import { setup } from './helpers.ts'

/** 向本机桥接发起 HTTP POST 请求并返回状态码与响应体 */
function postRpc(port: number, token: string, body: unknown): Promise<{ status: number; data: any }> {
  const payload = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/rpc',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          authorization: `Bearer ${token}`
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
      }
    )
    req.on('error', reject)
    req.write(payload)
    req.end()
  })
}

test('本机建单桥接支持鉴权、路径匹配建单、当前项目回退与查单', async () => {
  const env = await setup()
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'orca-bridge-'))
  let opened = 0
  const bridge = new Bridge({
    service: env.s,
    openBoard: async () => {
      opened++
      return undefined
    },
    dir: tmp,
    version: '1.0.0'
  })

  try {
    const info = await bridge.start()
    const saved = JSON.parse(await readFile(path.join(tmp, 'bridge.json'), 'utf8'))
    assert.equal(saved.port, info.port)
    assert.equal(saved.token, info.token)

    // 拒绝错误令牌
    const denied = await postRpc(info.port, 'bad-token', { method: 'tool.list', params: {} })
    assert.equal(denied.status, 401)

    // 通过子目录路径匹配项目并建单
    const createdByPath = await postRpc(info.port, info.token, {
      method: 'tool.create',
      params: {
        title: 'MES_CWGX_C_001 参数差异分析',
        description: '核对生产环境参数差异，给出处理方案，不修改生产配置。',
        project: 'D:\\work\\app\\src\\modules',
        run: false
      }
    })
    assert.equal(createdByPath.status, 200)
    assert.equal(createdByPath.data.result.project, '平台')
    assert.equal(createdByPath.data.result.status, '未开始')
    assert.equal(createdByPath.data.result.title, 'MES_CWGX_C_001 参数差异分析')

    // 传入「当前会话项目」占位时自动回退到可用工作区
    const createdCurrent = await postRpc(info.port, info.token, {
      method: 'tool.create',
      params: {
        title: '补充接口文档',
        description: '整理接口变更说明。',
        project: '当前会话项目',
        run: false
      }
    })
    assert.equal(createdCurrent.status, 200)
    assert.equal(createdCurrent.data.result.project, '平台')

    // 查单接口返回刚创建的两个任务
    const listed = await postRpc(info.port, info.token, { method: 'tool.list', params: {} })
    assert.equal(listed.status, 200)
    assert.equal(listed.data.result.total, 2)

    // 打开看板接口生效
    const board = await postRpc(info.port, info.token, { method: 'board.open', params: {} })
    assert.equal(board.status, 200)
    assert.equal(board.data.result.opened, true)
    assert.equal(opened, 1)
  } finally {
    await bridge.close()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('Orca MCP Server 通过本机桥接完成初始化、列工具与真实建单', async () => {
  const env = await setup()
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'orca-mcp-'))
  const bridge = new Bridge({
    service: env.s,
    openBoard: async () => undefined,
    dir: tmp,
    version: '1.0.0'
  })

  try {
    await bridge.start()
    const child = spawn(process.execPath, ['--experimental-strip-types', 'src/mcp/server.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, ORCA_TASKS_BRIDGE_DIR: tmp },
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const responses: any[] = []
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      for (;;) {
        const idx = buffer.indexOf('\n')
        if (idx < 0) break
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line) responses.push(JSON.parse(line))
      }
    })

    /** 发送单条 JSON-RPC 消息并等待对应 id 响应 */
    const call = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      for (let i = 0; i < 100; i++) {
        const hit = responses.find((r) => r.id === id)
        if (hit) return hit
        await new Promise((r) => setTimeout(r, 20))
      }
      throw new Error(`等待 MCP 响应超时: ${method}`)
    }

    try {
      const init = await call(1, 'initialize', { protocolVersion: '2025-06-18' })
      assert.equal(init.result.serverInfo.name, 'orca-tasks')

      const tools = await call(2, 'tools/list')
      assert.deepEqual(
        tools.result.tools.map((t: any) => t.name),
        ['open_board', 'create_task', 'list_tasks']
      )

      const created = await call(3, 'tools/call', {
        name: 'create_task',
        arguments: {
          title: 'IF-001 参数差异分析',
          description: '核对生产环境参数差异，给出处理方案。',
          project: '平台',
          run: false
        }
      })
      assert.equal(created.result.isError, undefined)
      assert.equal(created.result.structuredContent.project, '平台')
      assert.equal(created.result.structuredContent.title, 'IF-001 参数差异分析')

      const listed = await call(4, 'tools/call', { name: 'list_tasks', arguments: {} })
      assert.equal(listed.result.structuredContent.total, 1)
    } finally {
      child.stdin.end()
      await new Promise((resolve) => child.once('exit', resolve))
    }
  } finally {
    await bridge.close()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('本机建单桥接对未指定选项应用默认设置，且显式传参优先覆盖', async () => {
  const env = await setup()
  env.s.agents = [
    { id: 'codex', name: 'Codex', installed: true, models: [{ id: 'gpt-6', name: 'GPT-6', efforts: [{ value: 'low', label: '低' }, { value: 'high', label: '高' }], defaultEffort: 'low' }] },
    { id: 'claude', name: 'Claude Code', installed: true, models: [{ id: 'claude-opus', name: 'Claude Opus', efforts: [{ value: 'medium', label: '中' }, { value: 'high', label: '高' }], defaultEffort: 'medium' }] }
  ]
  env.s.saveSettings({
    taskDefaults: { agent: 'claude', model: 'claude-opus', effort: 'high', priority: 'urgent' }
  })
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'orca-bridge-defaults-'))
  const bridge = new Bridge({ service: env.s, openBoard: async () => undefined, dir: tmp, version: '1.0.0' })

  try {
    const info = await bridge.start()

    // 未指定 agent/model/effort/priority 时自动应用默认设置
    const r1 = await postRpc(info.port, info.token, {
      method: 'tool.create',
      params: { title: '使用默认配置建单', project: '平台', run: false }
    })
    assert.equal(r1.status, 200)
    const t1 = [...env.store.tasks.values()].find((t) => t.title === '使用默认配置建单')!
    assert.equal(t1.agent, 'claude')
    assert.equal(t1.model, 'claude-opus')
    assert.equal(t1.effort, 'high')
    assert.equal(t1.priority, 'urgent')

    // 显式指定选项仅影响当前任务，不改写默认设置
    const r2 = await postRpc(info.port, info.token, {
      method: 'tool.create',
      params: { title: '显式覆盖参数建单', project: '平台', agent: 'codex', model: 'gpt-6', effort: 'low', priority: 'low', run: false }
    })
    assert.equal(r2.status, 200)
    const t2 = [...env.store.tasks.values()].find((t) => t.title === '显式覆盖参数建单')!
    assert.equal(t2.agent, 'codex')
    assert.equal(t2.model, 'gpt-6')
    assert.equal(t2.effort, 'low')
    assert.equal(t2.priority, 'low')

    // 再次不传参建单，仍沿用默认设置而非上一次手动覆盖的值
    const r3 = await postRpc(info.port, info.token, {
      method: 'tool.create',
      params: { title: '再次使用默认配置', project: '平台', run: false }
    })
    assert.equal(r3.status, 200)
    const t3 = [...env.store.tasks.values()].find((t) => t.title === '再次使用默认配置')!
    assert.equal(t3.agent, 'claude')
    assert.equal(t3.model, 'claude-opus')
    assert.equal(t3.effort, 'high')
    assert.equal(t3.priority, 'urgent')
  } finally {
    await bridge.close()
    await rm(tmp, { recursive: true, force: true })
  }
})

test('本机建单桥接支持按已有 orcaSessionId 自动定位工作区并无打扰绑定', async () => {
  const touched: string[] = []
  const env = await setup({
    chat: {
      start: async () => {
        touched.push('start')
        return { chat: 'bad' }
      },
      create: async () => {
        touched.push('create')
        return { chat: 'bad' }
      },
      read: async () => [{ kind: 'message', role: 'assistant', text: '正在构建并截图同步文档' }],
      send: async () => {
        touched.push('send')
      },
      rename: async () => {
        touched.push('rename')
      },
      closeTerminal: async () => {},
      showAgent: async (id) =>
        id === 'b2f46352-88b8-4464-92af-c129e9309dcf'
          ? {
              orcaSessionId: id,
              agent: 'antigravity',
              state: 'working',
              worktreeId: 'w1',
              paneKey: `structured-agent-session-${id}:tab`
            }
          : null
    }
  })
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'orca-bridge-attach-'))
  const bridge = new Bridge({ service: env.s, openBoard: async () => undefined, dir: tmp, version: '1.0.0' })

  try {
    const info = await bridge.start()
    const created = await postRpc(info.port, info.token, {
      method: 'tool.create',
      params: {
        title: '插件样式更新同步更新html和README',
        orcaSessionId: 'b2f46352-88b8-4464-92af-c129e9309dcf'
      }
    })
    assert.equal(created.status, 200)
    assert.equal(created.data.result.status, '进行中')
    assert.equal(created.data.result.orcaSessionId, 'b2f46352-88b8-4464-92af-c129e9309dcf')
    const task = [...env.store.tasks.values()][0]!
    assert.equal(task.run?.chat, 'b2f46352-88b8-4464-92af-c129e9309dcf')
    assert.equal(task.agent, 'antigravity')
    assert.deepEqual(touched, [], '绑定建单不得触发任何启动、发送或改名操作')
  } finally {
    await bridge.close()
    await rm(tmp, { recursive: true, force: true })
  }
})
