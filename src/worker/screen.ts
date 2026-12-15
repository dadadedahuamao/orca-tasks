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
export const asksQuestion = (msg: string) => {
  // 提问之后常跟一句补充说明，所以看整个末段；代码和链接里的问号不算
  const last = msg.replace(/```[\s\S]*?(```|$)/g, '').trim().split(/\n\s*\n/).at(-1)!
  const s = last.replace(/`[^`]*`|\]\([^)]*\)|https?:\S+/g, '')
  return /[?？]/.test(s) || WAITING.test(s)
}
/** 没有问号，但说明了要等用户表态才继续，例如「请确认效果，拍板后我开始开发」 */
const WAITING =
  /(请|等待?|麻烦|需要)(你|您|先)?[^。！!；;\n]{0,24}(确认|拍板|批准|答复|回复)|(确认|拍板|同意|批准|答复|回复)(无误|通过|我)?[^。！!；;，,\n]{0,6}(后|即可)[，,\s]*(我|再|就|会|将|立刻|立即|马上|即可|开始|继续)|please (confirm|approve)|let me know|once you (confirm|approve)|waiting for your/i

/** 写在任务说明里，让 Agent 在真正做完时单独写出这一行。会话停下不等于做完 */
export const DONE_MARK = '任务已完成'
const isMark = (s: string) => s.replace(/[\s*_`#>「」【】[\]。.!！✅]/g, '') === DONE_MARK
/** 标记要出现在回复末尾，中间提到不算 */
export function splitMark(s: string) {
  const lines = s.trimEnd().split('\n')
  const at = lines.findLastIndex(isMark)
  if (at < 0 || lines.slice(at + 1).filter((x) => x.trim()).length > 2) return { text: s, done: false }
  return { text: lines.filter((_, i) => i !== at).join('\n').trim(), done: true }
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
