// Orca 任务看板 MCP 入口：通过本机桥接把建单、查单与打开看板能力暴露给任意会话
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

declare const APP_VERSION: string

interface BridgeConfig {
  port: number
  token: string
  pid: number
  version?: string
}

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const SERVER_VERSION = typeof APP_VERSION === 'string' ? APP_VERSION : '1.0.0'

const TOOLS = [
  {
    name: 'open_board',
    title: '打开任务看板',
    description: '在 Orca 中打开任务看板并返回当前任务概况',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'create_task',
    title: '新建任务',
    description:
      '在 Orca 任务看板中新建一项任务。支持按条目批量逐项建单；建单时不查库、不搜代码、不预设结论，标题写对象和目标，描述用一句话写清交付物和必要约束；仅当用户明确要求立即执行时将 run 设为 true',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', description: '简短任务标题，写明对象和要做的事，不预设结论' },
        description: { type: 'string', description: '一句话写清范围、交付物和必要约束，不提前写分析或方案' },
        project: { type: 'string', description: '项目名称或完整目录路径；未指定时传当前工作目录路径' },
        acceptance: { type: 'array', items: { type: 'string' }, description: '用户明确给出的验收标准，未提及则不填' },
        priority: { type: 'string', enum: ['urgent', 'high', 'normal', 'low'], description: '任务优先级，不填则使用默认设置' },
        start: { type: 'string', description: '开始日期，格式 2026-01-31' },
        due: { type: 'string', description: '截止日期，格式 2026-01-31' },
        worktree: { type: 'boolean', description: '是否在独立 Git 工作树中执行' },
        agent: { type: 'string', description: '指定执行 Agent 编号，不填则使用默认设置' },
        model: { type: 'string', description: '指定模型标识，不填则使用默认设置' },
        effort: { type: 'string', description: '指定推理强度，不填则使用默认设置' },
        run: { type: 'boolean', description: '创建后是否立即启动执行' },
        orcaSessionId: { type: 'string', description: '已有 Orca 聊天会话编号（支持纯 ID 或 structured-agent-session-*）；传入后直接绑定追踪该会话，不发送新消息、不打断原会话执行' }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'list_tasks',
    title: '查看任务',
    description: '列出 Orca 任务看板中的未归档任务及当前状态',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['todo', 'running', 'pending', 'done'], description: '按状态过滤：未开始、进行中、待处理、已完成' }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
]

/** 解析本机桥接描述文件路径 */
function bridgeFile(): string {
  const dir = process.env.ORCA_TASKS_BRIDGE_DIR || path.join(os.homedir(), '.orca-tasks')
  return path.join(dir, 'bridge.json')
}

/** 读取运行中 Orca 插件写出的本机桥接配置 */
async function readBridgeConfig(): Promise<BridgeConfig> {
  try {
    const raw = await readFile(bridgeFile(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<BridgeConfig>
    if (typeof parsed.port !== 'number' || typeof parsed.token !== 'string' || !parsed.token) {
      throw new Error('桥接配置无效')
    }
    return parsed as BridgeConfig
  } catch {
    throw new Error('未连接到 Orca 任务看板，请先打开 Orca 并启用任务看板插件')
  }
}

/** 通过本机环回 HTTP 桥接向 Orca 任务看板插件发起 RPC 调用 */
async function callBridge(method: string, params: Record<string, unknown>): Promise<unknown> {
  const cfg = await readBridgeConfig()
  const payload = JSON.stringify({ method, params })
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: cfg.port,
        path: '/rpc',
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(payload),
          authorization: `Bearer ${cfg.token}`
        },
        timeout: 30_000
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let data: { result?: unknown; error?: { message?: string } } = {}
          try {
            data = JSON.parse(text)
          } catch {
            reject(new Error('Orca 任务看板返回了无法解析的响应'))
            return
          }
          if (data.error) reject(new Error(data.error.message || 'Orca 任务看板操作失败'))
          else resolve(data.result)
        })
      }
    )
    req.on('timeout', () => {
      req.destroy()
      reject(new Error('连接 Orca 任务看板超时'))
    })
    req.on('error', () => {
      reject(new Error('无法连接到 Orca 任务看板，请确认 Orca 正在运行且插件已启用'))
    })
    req.write(payload)
    req.end()
  })
}

/** 构造 MCP 文本内容块 */
function textContent(text: string) {
  return [{ type: 'text', text }]
}

/** 执行单个 MCP 工具调用并格式化返回结果 */
async function runTool(name: string, args: Record<string, unknown>) {
  const methodMap: Record<string, string> = {
    open_board: 'board.open',
    create_task: 'tool.create',
    list_tasks: 'tool.list'
  }
  const method = methodMap[name]
  if (!method) throw Object.assign(new Error(`没有这个工具 ${name}`), { rpc: -32602 })
  try {
    const result = await callBridge(method, args)
    return { content: textContent(JSON.stringify(result)), structuredContent: result }
  } catch (error) {
    return { isError: true, content: textContent((error as Error).message) }
  }
}

/** 按行读取标准输入中的 JSON-RPC 消息 */
function readLines(onMessage: (msg: Record<string, any>) => Promise<void>): void {
  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk: string) => {
    buffer += chunk
    for (;;) {
      const idx = buffer.indexOf('\n')
      if (idx < 0) break
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue
      try {
        void onMessage(JSON.parse(line))
      } catch {
        // 忽略损坏的单行输入，保持服务存活
      }
    }
  })
}

/** 输出单行 JSON-RPC 响应到标准输出 */
function send(payload: unknown): void {
  process.stdout.write(JSON.stringify(payload) + '\n')
}

const handlers: Record<string, (params: any) => unknown> = {
  initialize: (params) => ({
    protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
    capabilities: { tools: {}, resources: {} },
    serverInfo: { name: 'orca-tasks', title: 'Orca 任务看板', version: SERVER_VERSION }
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools: TOOLS }),
  'tools/call': (params) => runTool(String(params?.name ?? ''), (params?.arguments ?? {}) as Record<string, unknown>),
  'resources/list': () => ({ resources: [] }),
  'resources/templates/list': () => ({ resourceTemplates: [] })
}

readLines(async (msg) => {
  if (msg.id === undefined || !msg.method) return
  const handler = Object.hasOwn(handlers, msg.method) ? handlers[msg.method] : undefined
  if (!handler) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } })
    return
  }
  try {
    send({ jsonrpc: '2.0', id: msg.id, result: await handler(msg.params) })
  } catch (error) {
    const rpcCode = (error as { rpc?: number }).rpc ?? -32603
    send({ jsonrpc: '2.0', id: msg.id, error: { code: rpcCode, message: (error as Error).message } })
  }
})

process.stdin.on('end', () => process.exit(0))
process.stdout.on('error', () => process.exit(0))
