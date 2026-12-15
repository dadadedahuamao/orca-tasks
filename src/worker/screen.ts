// 终端文本整理：去掉启动命令、边框和输入框，提取最后一段回复
const FRAME = /^[\s─━│┃╭╮╰╯┌┐└┘├┤═║╔╗╚╝▔▁>❯›]*$/
const MARK = /^\s*[●⏺•◆]\s+/
const TOOL = /^\s*[●⏺•◆]\s+(?:[A-Z][\w.]*(?:\s[\w.]+)?\(|(?:Ran|Read|Explored|Edited|Added|Updated|Deleted|Searched|Called)\b)/
const LAUNCH = /(?:>|\$|%|#)\s*(?:&\s*)?['"]?(?:\S*[\\/])?(?:claude|codex|gemini|opencode|cursor-agent|copilot|qwen)(?:\.\w+)?['"]?\s+-/

export function cleanScreen(lines: string[], max = 40): string {
  let l = lines.map((x) => x.replace(/\s+$/, ''))
  const at = l.findLastIndex((x) => LAUNCH.test(x))
  if (at >= 0) {
    const width = l[at]!.length
    let end = at
    while (end < l.length - 1 && l[end]!.length >= width - 1) end++
    l = l.slice(end + 1)
  }
  const out: string[] = []
  for (const x of l) {
    const blank = FRAME.test(x)
    if (blank && (!out.length || !out.at(-1))) continue
    out.push(blank ? '' : x)
  }
  while (out.length && !out.at(-1)) out.pop()
  return out.slice(-max).join('\n').slice(-8000)
}

/** Agent 本轮最后一段话。找不到时返回空串，由调用方给出通用说明 */
export function lastMessage(lines: string[], max = 600): string {
  const text = lines.map((x) => x.replace(/\s+$/, ''))
  const start = text.findLastIndex((x) => MARK.test(x) && !TOOL.test(x))
  if (start < 0) return ''
  // 后面还有工具调用，说明这段话不是结论
  if (text.slice(start + 1).some((x) => TOOL.test(x))) return ''
  const out = [text[start]!.replace(MARK, '')]
  for (const x of text.slice(start + 1)) {
    if (/^\s*[>❯›]/.test(x) || /^[─━╭╰│]/.test(x.trim()) || /^\s*[✻✢✳✶·*]\s/.test(x)) break
    out.push(x.trim())
  }
  const s = out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return s.length > max ? '…' + s.slice(-max) : s
}
export const asksQuestion = (s: string) => {
  // 提问之后常跟一句补充说明，所以看整个末段；代码和链接里的问号不算
  const last = s.replace(/```[\s\S]*?(```|$)/g, '').trim().split(/\n\s*\n/).at(-1)!
  return /[?？]/.test(last.replace(/`[^`]*`|\]\([^)]*\)|https?:\S+/g, ''))
}
/** 各类命令解释器报告「命令不存在」的文字 */
export const commandMissing = (s: string) =>
  /CommandNotFoundException|command not found|is not recognized as|不是内部或外部命令|无法将[“"'].+?[”"']项识别为|Unknown command:/.test(s.replace(/\n/g, ''))
/** Codex 用「■」标出的错误。之后又有新的回复时不算 */
export function errorLine(lines: string[]) {
  const text = lines.map((x) => x.replace(/\s+$/, ''))
  const at = text.findLastIndex((x) => /^\s*■\s/.test(x))
  if (at < 0 || text.slice(at + 1).some((x) => MARK.test(x))) return ''
  const out = [text[at]!.replace(/^\s*■\s+/, '')]
  for (const x of text.slice(at + 1)) {
    if (!x.trim() || /^\s*[>❯›]/.test(x)) break
    out.push(x.trim())
  }
  return out.join(' ').slice(0, 400)
}
export const badModel = (s: string) => /model\b.*(?:not supported|not found|does not exist|no access|not have access)/i.test(s)
