// 在 Orca 标签页中挂载任务看板
/// <reference path="../../types/orca-frame.d.ts" />
import { render } from 'preact'
import { App } from './app.tsx'
import type { Api } from './env.ts'

const bridge = window.orca.plugin as unknown as {
  request(name: string, input?: unknown, options?: { timeoutMs?: number }): Promise<unknown>
  on(event: string, handler: (payload: unknown) => void): { dispose(): void }
}
const api: Api = {
  request: (name, input = null, timeoutMs) => bridge.request(name, JSON.parse(JSON.stringify(input)), timeoutMs ? { timeoutMs } : undefined),
  on: (event, handler) => {
    const d = bridge.on(event, handler)
    return () => d.dispose()
  }
}
render(<App api={api} />, document.getElementById('app')!)
// 占位文件没有需要展示的内容，读取一次只是告诉 Orca 编辑器已就绪
void window.orca.document?.get().catch(() => {})
