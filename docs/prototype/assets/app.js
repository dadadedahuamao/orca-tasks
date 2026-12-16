// Orca Tasks 交互原型。组件与插件实现一一对应，数据只存在于当前页面。
;(() => {
const { html, render, useState, useEffect, useLayoutEffect, useRef } = htmPreact
const D = window.DEMO
const {
  params, FROZEN, now, DAY, STATUS, STATUS_IDS, PRIORITY, REASON, FEED_ICON, pad, code, dayKey, keyDay, addDays, monday, md, range, hm, span, ago,
  Icon, Status, Chip, Prio, AgentMark, Spark, Elapsed, Check, Hit, useSurface, Modal, Pop, MI, Portal, Picker, ProjectPicker, rectOf, PIC_MAX, pasted, upload, Pics, PicButton
} = window.OT

/* ---------- 业务查询 ---------- */
const projectOf = (t) => D.projects.find((p) => p.id === t.projectId) || { name: '项目已移除' }
const wsOf = (t) => D.workspaces.find((w) => w.id === t.workspaceId)
const wsIn = (projectId) => D.workspaces.find((w) => w.projectId === projectId).id
const agentOf = (t) => D.agents.find((a) => a.id === t.agent) || { id: t.agent, name: t.agent }
const wsLabel = (w) => `${w.name} · ${w.branch}`
const agentOpts = () => D.agents.map((a) => ({ id: a.id, name: a.name, sub: a.installed ? '' : '未安装', mark: html`<${AgentMark} id=${a.id} name=${a.name} />` }))
/** 表单里连同模型一起选择 */
const agentChoices = () =>
  agentOpts().flatMap((o) => {
    const { models } = D.agents.find((a) => a.id === o.id)
    return models ? [{ ...o, sub: o.sub || '默认模型' }, ...models.map((m) => ({ ...o, sub: '', id: `${o.id}@${m.id}`, name: `${o.name} · ${m.name}` }))] : [o]
  })
const choiceOf = (v) => (v.model ? `${v.agent}@${v.model}` : v.agent)
const choose = (id) => ({ agent: id.split('@')[0], model: id.split('@')[1] })
const agentLabel = (t) => {
  const a = agentOf(t)
  return t.model ? `${a.name} · ${a.models.find((m) => m.id === t.model).name}` : a.name
}
const EMPTY = { q: '', project: [], agent: [], status: [], priority: [], updated: 0 }
const has = (t, q) => (code(t) + t.title + projectOf(t).name).toLowerCase().includes(q.trim().toLowerCase())
const matches = (t, f) =>
  has(t, f.q) &&
  (!f.project.length || f.project.includes(t.projectId)) &&
  (!f.agent.length || f.agent.includes(t.agent)) &&
  (!f.status.length || f.status.includes(t.status)) &&
  (!f.priority.length || f.priority.includes(t.priority)) &&
  (!f.updated || t.updatedAt >= keyDay(dayKey(now())) - (f.updated - 1) * DAY)
const RANK = { urgent: 0, high: 1, normal: 2, low: 3 }
const ORDER = {
  todo: (a, b) => RANK[a.priority] - RANK[b.priority] || a.no - b.no,
  running: (a, b) => RANK[a.priority] - RANK[b.priority] || a.no - b.no,
  pending: (a, b) => b.updatedAt - a.updatedAt,
  done: (a, b) => b.doneAt - a.doneAt
}
const BAD = { failed: ' bad' }
const stop = (fn) => (e) => {
  e.stopPropagation()
  fn(e)
}

/* ---------- 看板 ---------- */
function Card({ t, q, sel, x }) {
  const r = t.run
  const a = agentOf(t)
  const key = (e) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    x.open(t.id)
  }
  const ctx = (e) => {
    e.preventDefault()
    x.menu(t.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
  }
  const dragStart = (e) => {
    const el = e.currentTarget
    e.dataTransfer.setData('text/plain', t.id)
    e.dataTransfer.effectAllowed = 'move'
    requestAnimationFrame(() => {
      el.classList.add('drag')
      x.drag(t)
    })
  }
  const dragEnd = (e) => {
    e.currentTarget.classList.remove('drag')
    x.drag(null)
  }
  return html`<article class=${'card' + (sel ? ' sel' : '')} tabindex="0" role="button" aria-label=${`${code(t)} ${t.title}，${STATUS[t.status]}`} draggable="true" data-id=${t.id}
    onClick=${() => x.open(t.id)} onKeyDown=${key} onContextMenu=${ctx} onDragStart=${dragStart} onDragEnd=${dragEnd}>
    <div class="card-t"><${Prio} p=${t.priority} /><span class="num"><${Hit} text=${code(t)} q=${q} /></span><span class="grow"></span>
      <button class="ib sm" aria-label="更多操作" aria-haspopup="menu" onClick=${stop((e) => x.menu(t.id, rectOf(e)))}><${Icon} n="ellipsis" /></button></div>
    <h3><${Hit} text=${t.title} q=${q} /></h3>
    <div class="where trunc"><${Hit} text=${projectOf(t).name} q=${q} /></div>
    ${t.status === 'running' && html`<div class="live"><span class="pulse"></span><span class="trunc">${r.now}</span></div>`}
    ${t.status === 'pending' && html`<div class=${'ask' + (BAD[t.reason] || '')}><b>${REASON[t.reason]}</b><span>${r.ask}</span></div>`}
    <div class="card-f"><${AgentMark} id=${a.id} name=${a.name} /><span class="trunc">${a.name}</span><span class="grow"></span>
      ${t.status === 'todo' && html`<button class="btn sm" onClick=${stop(() => x.modal({ type: 'run', id: t.id }))}><${Icon} n="play" />执行</button>`}
      ${t.status === 'running' && html`<${Spark} v=${r.spark} /><span class="time"><${Elapsed} from=${r.startedAt} /></span>`}
      ${t.status === 'pending' && html`<span class="time num">${ago(t.updatedAt)}</span>`}
      ${t.status === 'done' && html`<span class="time ok num"><${Icon} n="check" s />${ago(t.doneAt)}</span>`}
    </div></article>`
}
const EMPTY_TEXT = { todo: '还没有待启动的任务', running: '没有正在执行的任务', pending: '没有需要你处理的事', done: '完成的任务会出现在这里' }
function Board({ list, f, sel, x, dragging }) {
  const [over, setOver] = useState(null)
  return html`<div class="board">${STATUS_IDS.map((s) => {
    const items = list.filter((t) => t.status === s).sort(ORDER[s])
    const can = dragging && x.canDrop(dragging, s)
    const cls = 'col' + (can && over === s ? ' over' : '') + (dragging && !can && dragging.status !== s ? ' no' : '')
    return html`<section class=${cls} aria-label=${STATUS[s]} key=${s}
      onDragOver=${(e) => {
        if (!can) return
        e.preventDefault()
        if (over !== s) setOver(s)
      }}
      onDragLeave=${(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
      onDrop=${(e) => {
        e.preventDefault()
        setOver(null)
        if (can) x.drop(dragging, s)
      }}>
      <header class="col-h"><${Status} s=${s} idle=${!items.length} /><h2>${STATUS[s]}</h2><span class="num">${items.length}</span><span class="grow"></span>
        ${s === 'todo' && html`<button class="ib sm" aria-label="快速新建" title="快速新建" onClick=${(e) => x.pop({ type: 'quick', anchor: rectOf(e) })}><${Icon} n="plus" /></button>`}</header>
      <div class="col-b">${items.map((t) => html`<${Card} key=${t.id} t=${t} q=${f.q.trim()} sel=${sel === t.id} x=${x} />`)}
        ${!items.length && html`<div class="empty">${x.filtered ? '没有符合条件的任务' : EMPTY_TEXT[s]}</div>`}</div></section>`
  })}</div>`
}

/* ---------- 列表 ---------- */
function List({ list, f, x }) {
  const q = f.q.trim()
  const row = (t) => {
    const a = agentOf(t)
    return html`<div class="tr" role="row" tabindex="0" key=${t.id} onClick=${() => x.open(t.id)} onKeyDown=${(e) => e.target === e.currentTarget && e.key === 'Enter' && x.open(t.id)}>
      <div><span class="id num"><${Hit} text=${code(t)} q=${q} /></span><span class="ttl trunc"><${Hit} text=${t.title} q=${q} /></span></div>
      <div class="dim"><span class="trunc"><${Hit} text=${projectOf(t).name} q=${q} /></span></div>
      <div><${AgentMark} id=${a.id} name=${a.name} /><span class="trunc">${a.name}</span></div>
      <div><${Prio} p=${t.priority} />${PRIORITY[t.priority]}</div>
      <div class="dim num">${ago(t.updatedAt)}</div>
      <div class="end">
        ${t.status === 'running' && html`<span class="num" style="color:var(--run)"><${Elapsed} from=${t.run.startedAt} /></span>`}
        ${t.status === 'todo' && html`<button class="btn sm" onClick=${stop(() => x.modal({ type: 'run', id: t.id }))}><${Icon} n="play" />执行</button>`}
        ${t.status === 'pending' && html`<button class="btn sm" onClick=${stop(() => x.open(t.id))}>处理</button>`}
        <button class="ib sm" aria-label="更多操作" onClick=${stop((e) => x.menu(t.id, rectOf(e)))}><${Icon} n="ellipsis" /></button></div></div>`
  }
  return html`<div class="scroll"><div class="tbl" role="table">
    <div class="tr th" role="row"><div>任务</div><div>项目</div><div>Agent</div><div>优先级</div><div>更新时间</div><div></div></div>
    ${['pending', 'running', 'todo', 'done'].map((s) => {
      const items = list.filter((t) => t.status === s).sort(ORDER[s])
      return items.length ? html`<div class="gh"><${Status} s=${s} />${STATUS[s]}<span class="num">${items.length}</span></div>${items.map(row)}` : null
    })}
    ${!list.length && html`<div class="empty" style="margin-top:20px">没有符合条件的任务</div>`}</div></div>`
}

/* ---------- 时间线 ---------- */
const rangeOf = (t) => {
  const a = t.start || dayKey(t.run ? t.run.startedAt : t.createdAt)
  const b = t.due || dayKey(t.doneAt || now())
  return a <= b ? [a, b] : [b, a]
}
function Timeline({ list, week, x }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  const today = dayKey(now())
  const ti = days.indexOf(today)
  const pos = (now() - keyDay(today)) / DAY
  const rows = list
    .filter((t) => rangeOf(t)[1] >= days[0] && rangeOf(t)[0] <= days[6])
    .sort((p, q) => rangeOf(p)[0].localeCompare(rangeOf(q)[0]) || p.no - q.no)
  return html`<div class="scroll"><div class="tl"><div class="hd l">任务<span class="num">${rows.length} 项</span></div>
    ${days.map((d, i) => html`<div class=${'hd' + (d === today ? ' today' : '')}><span>周${'一二三四五六日'[i]}</span><b class="num">${+d.slice(8)}</b></div>`)}
    ${rows.map((t) => {
      const [a, b] = rangeOf(t)
      const i = a < days[0] ? 0 : days.indexOf(a)
      const j = b > days[6] ? 6 : days.indexOf(b)
      const ag = agentOf(t)
      const text = t.status === 'pending' ? REASON[t.reason] : t.status === 'running' ? t.run.now : STATUS[t.status]
      return html`<div class="row" key=${t.id} onClick=${() => x.open(t.id)}><div class="nm"><${Status} s=${t.status} /><span class="trunc" style="font-weight:500">${t.title}</span></div>
        <div class="track">${ti >= 0 && html`<span class="nowline" style=${{ left: `${((ti + pos) / 7) * 100}%` }}></span>`}
          <button class=${`brick ${t.status}${a < days[0] ? ' cutl' : ''}${b > days[6] ? ' cutr' : ''}`} title=${`${t.title}：${range(a, b)}`}
            style=${{ left: `calc(${(i / 7) * 100}% + 4px)`, width: `calc(${((j - i + 1) / 7) * 100}% - 8px)` }}><${AgentMark} id=${ag.id} name=${ag.name} /><span class="trunc">${text}</span></button></div></div>`
    })}</div>
    ${!rows.length && html`<div class="empty" style="margin-top:20px">这一周没有任务</div>`}</div>`
}

/* ---------- 详情 ---------- */
const Feed = ({ items, live }) => html`<ul class="feed">${items.map((e, i) => html`<li class=${live && i === 0 ? 'cur' : ''}>
  <span class="ic"><${Icon} n=${FEED_ICON[e.kind] || 'wrench'} /></span><div class="tx">${e.text}${e.detail && html`<span class="mono">${e.detail}</span>`}</div><time class="num">${hm(e.at)}</time></li>`)}</ul>`
/** 会话内容里的常用 Markdown：代码、加粗、标题和列表 */
const inline = (s) =>
  s.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]*\))/).map((p) => {
    if (/^`.+`$/.test(p)) return html`<code>${p.slice(1, -1)}</code>`
    if (/^\*\*.+\*\*$/.test(p)) return html`<strong>${p.slice(2, -2)}</strong>`
    const link = /^\[([^\]]+)\]\(/.exec(p)
    return link ? link[1] : p
  })
const Rich = ({ text }) =>
  text.split(/```[\w-]*\n([\s\S]*?)(?:\n```|$)/).map((p, i) => {
    if (i % 2) return html`<pre>${p}</pre>`
    return p.trim() && p.trim().split('\n').map((l, k) => {
      const h = /^#+\s+(.*)/.exec(l)
      return html`${k ? '\n' : ''}${h ? html`<strong>${inline(h[1])}</strong>` : inline(l.replace(/^(\s*)[-*]\s+/, '$1• '))}`
    })
  })
const Talk = ({ items, live }) => html`<div class="talk rich" tabindex="0" aria-label="会话内容">${items.map((m) =>
  m.role === 'tool'
    ? html`<div class="tool"><${Icon} n=${FEED_ICON[m.kind] || 'wrench'} />${m.text}</div>`
    : html`<div class=${m.role === 'user' ? 'me' : m.role === 'error' ? 'bad' : ''}><${Rich} text=${m.text} /></div>`)}${live && html`<div class="tool"><span class="pulse"></span>正在处理</div>`}</div>`
/** 上方已经展示的结论不再重复 */
const talkOf = (t, said) => {
  const l = t.run.messages || []
  return l.length && l[l.length - 1].text === said ? l.slice(0, -1) : l
}
const Files = ({ files }) =>
  files.length
    ? html`<ul class="files">${files.map((f) => html`<li><${Icon} n="file-code" /><span class="trunc grow" title=${f.path}>${f.path}</span><span class="mono add">+${f.add}</span><span class="mono del">−${f.del}</span></li>`)}</ul>`
    : html`<p class="dim">还没有文件变更。</p>`

function Activity({ t, x }) {
  const r = t.run
  const st = t.status
  const talk = talkOf(t, st === 'pending' ? r.ask : r.result)
  return html`
    ${st === 'running' && html`<div class="nowbox"><div class="r"><span class="pulse"></span><span class="trunc grow">${r.now}</span></div>
      <div class="r" style="margin-top:8px;align-items:flex-end"><span class="clock"><${Elapsed} from=${r.startedAt} /></span><span class="grow"></span><${Spark} v=${r.spark} /></div></div>`}
    ${st === 'pending' && html`<div class=${'askbox' + (BAD[t.reason] || '')}><b><${Icon} n=${t.reason === 'failed' ? 'triangle-alert' : t.reason === 'stopped' ? 'square' : 'message-square'} s />${REASON[t.reason]}</b><p class="rich"><${Rich} text=${r.ask} /></p></div>`}
    ${st === 'done' && html`<div class="okbox"><b><${Icon} n="circle-check" s />${ago(t.doneAt)} 完成，用时 ${span(r.endedAt - r.startedAt)}</b>${r.result && html`<p class="rich"><${Rich} text=${r.result} /></p>`}</div>`}
    ${talk.length > 0 && html`<div class="sec"><div class="sec-h"><span class="grow">会话</span>
      <button class="btn ghost sm" onClick=${() => x.modal({ type: 'terminal', id: t.id })}>展开</button></div><${Talk} items=${talk} live=${st === 'running'} /></div>`}
    <div class="sec"><div class="sec-h">动态</div><${Feed} items=${r.feed} live=${st === 'running'} /></div>`
}
function Description({ t, x }) {
  const flip = (i) => x.update(t.id, { accept: t.accept.map((v, k) => (k === i ? { ...v, done: !v.done } : v)) })
  return html`<div class="sec"><div class="sec-h">任务描述</div>${(t.desc || !t.images?.length) && html`<p class="prose">${t.desc || '没有填写描述。'}</p>`}<${Pics} list=${t.images} /></div>
    <div class="sec"><div class="sec-h">验收标准${t.accept.length ? html`<span class="num dim">${t.accept.filter((c) => c.done).length} / ${t.accept.length}</span>` : ''}</div>
      ${t.accept.length ? html`<ul class="checks">${t.accept.map((c, i) => html`<li><${Check} on=${c.done} label=${c.text} onClick=${() => flip(i)} /><div class="grow">${c.text}<${Pics} list=${c.images} cls="sm" /></div></li>`)}</ul>` : html`<p class="dim">没有填写验收标准。</p>`}</div>`
}
function DrawerFoot({ t, x }) {
  const term = (cls, text, out) => html`<button class=${'btn ' + cls} onClick=${() => (out ? x.terminal(t) : x.modal({ type: 'terminal', id: t.id }))}><${Icon} n="message-square" s />${text}</button>`
  const run = (icon, text) => html`<button class="btn primary" onClick=${() => x.modal({ type: 'run', id: t.id })}><${Icon} n=${icon} s />${text}</button>`
  const halt = html`<button class="btn danger" onClick=${() => x.modal({ type: 'stop', id: t.id })}><${Icon} n="square" s />停止执行</button>`
  const ghostDone = html`<button class="btn ghost" onClick=${() => x.accept(t)}>标记完成</button>`
  const back = html`<button class="btn" onClick=${() => x.modal({ type: 'reject', id: t.id })}>退回修改</button>`
  if (t.status === 'todo') return run('play', '执行任务')
  if (t.status === 'running') return html`${halt}${term('primary', '打开会话')}`
  if (t.status === 'done')
    return t.archivedAt
      ? html`<button class="btn primary" onClick=${() => x.modal({ type: 'restore', id: t.id })}><${Icon} n="archive-restore" s />恢复到看板</button>`
      : html`${term('', '打开会话')}<button class="btn primary" onClick=${() => x.modal({ type: 'move', id: t.id })}><${Icon} n="archive" s />移入归档</button>`
  if (t.reason === 'question' && t.run.interactive) return html`${halt}${term('primary', '打开会话')}`
  if (t.reason === 'question') return html`${term('ghost', '打开会话')}${back}<button class="btn primary" onClick=${() => x.confirm(t)}><${Icon} n="check" s />确认方案</button>`
  if (t.reason === 'review') return html`${term('ghost', '打开会话')}${back}<button class="btn primary" onClick=${() => x.accept(t)}><${Icon} n="check" s />验收通过</button>`
  if (t.reason === 'paused') return html`${term('ghost', '打开会话')}<button class="btn" onClick=${() => x.accept(t)}>标记完成</button><button class="btn primary" onClick=${() => x.resume(t)}><${Icon} n="play" s />继续执行</button>`
  if (t.reason === 'permission') return html`${halt}${term('primary', '去 Orca 处理', true)}`
  if (t.reason === 'start') return html`${halt}${term('primary', '打开会话')}`
  if (t.run.sessionId) return html`${ghostDone}<button class="btn" onClick=${() => x.modal({ type: 'run', id: t.id })}>重新执行</button><button class="btn primary" onClick=${() => x.resume(t)}><${Icon} n="play" s />继续会话</button>`
  return html`<button class="btn" onClick=${() => x.accept(t)}>标记完成</button>${run('rotate-ccw', '重新执行')}`
}
function Drawer({ t, tab, setTab, x }) {
  const ref = useRef()
  useSurface(ref, x.close)
  const a = agentOf(t)
  const w = wsOf(t)
  const cur = t.run ? tab : 'desc'
  const tabs = [['activity', '执行动态'], ['desc', '任务说明'], ['files', '文件变更']]
  return html`<div class="layer"><div class="scrim clear" onClick=${x.close}></div>
    <aside class="drawer" ref=${ref} tabindex="-1" role="dialog" aria-label=${`${code(t)} ${t.title}`}>
      <div class="d-h"><${Chip} s=${t.status} /><span class="id num">${code(t)}</span><span class="grow"></span>
        <button class="ib" aria-label="编辑" title="编辑" onClick=${() => x.modal({ type: 'edit', id: t.id })}><${Icon} n="pencil" /></button>
        <button class="ib" aria-label="更多操作" onClick=${(e) => x.menu(t.id, rectOf(e), true)}><${Icon} n="ellipsis" /></button>
        <button class="ib" aria-label="关闭" onClick=${x.close}><${Icon} n="x" /></button></div>
      <div class="d-b"><h2>${t.title}</h2>
        <div class="meta">
          <div><span>项目</span><div><${Icon} n="folder" s /><span class="trunc">${projectOf(t).name}</span></div></div>
          <div><span>工作区</span><div><${Icon} n="git-branch" s /><span class="trunc" title=${w && w.path}>${w ? w.branch : '工作区已移除'}</span></div></div>
          <div><span>Agent</span><div><${AgentMark} id=${a.id} name=${a.name} /><span class="trunc">${agentLabel(t)}</span></div></div>
          <div><span>优先级与排期</span><div><${Prio} p=${t.priority} /><span class="trunc">${PRIORITY[t.priority]}${t.start ? `，${range(t.start, t.due || t.start)}` : ''}</span></div></div></div>
        ${t.run && html`<div class="tabs" role="tablist">${tabs.map(([k, n]) => html`<button role="tab" aria-selected=${cur === k} onClick=${() => setTab(k)}>${n}${k === 'files' && t.run.files.length ? html`${' '}<span class="num dim">${t.run.files.length}</span>` : ''}</button>`)}</div>`}
        ${cur === 'activity' && html`<${Activity} t=${t} x=${x} />`}
        ${cur === 'desc' && html`<${Description} t=${t} x=${x} />`}
        ${cur === 'files' && html`<div class="sec"><${Files} files=${t.run.files} /></div>`}
      </div>
      <div class="d-f"><span class="grow"></span><${DrawerFoot} t=${t} x=${x} /></div></aside></div>`
}

/* ---------- 日历 ---------- */
function Calendar({ start, due, onChange, onClear }) {
  const [m, setM] = useState((start || dayKey(now())).slice(0, 7))
  const [half, setHalf] = useState(null)
  const first = monday(m + '-01')
  const a = half || start
  const z = half || due || start
  const shift = (n) => {
    const [y, k] = m.split('-').map(Number)
    const d = new Date(y, k - 1 + n, 1)
    setM(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`)
  }
  const pick = (d) => {
    if (!half) return setHalf(d)
    setHalf(null)
    onChange(half <= d ? half : d, half <= d ? d : half)
  }
  const cls = (d) => [d.slice(0, 7) !== m && 'out', a && d > a && d < z && 'in', d === a && 'a', d === z && 'z'].filter(Boolean).join(' ')
  return html`<div class="cal"><div class="cal-h"><span class="grow num">${+m.slice(0, 4)} 年 ${+m.slice(5)} 月</span>
      <button type="button" class="ib sm" aria-label="上个月" onClick=${() => shift(-1)}><${Icon} n="chevron-left" /></button>
      <button type="button" class="ib sm" aria-label="下个月" onClick=${() => shift(1)}><${Icon} n="chevron-right" /></button></div>
    <div class="cal-g">${[...'一二三四五六日'].map((c) => html`<span>${c}</span>`)}
      ${Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((d) => html`<button type="button" class=${cls(d)} aria-label=${md(d)} onClick=${() => pick(d)}>${+d.slice(8)}</button>`)}</div>
    <div class="cal-f"><span class="grow">${half ? '再选截止日期' : start ? range(start, due || start) : '先选开始日期'}</span><button type="button" class="btn ghost sm" onClick=${onClear}>清除</button></div></div>`
}

/* ---------- 表单与对话框 ---------- */
const grow = (el) => {
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}
let lastKey = 0
const newLine = () => ({ k: ++lastKey, text: '', done: false })
/** 一条验收标准，文字可以直接修改，图片跟在文字下面。最后一行用来添加 */
function AcceptRow({ c, busy, last, onText, onFiles, onPics, onEnter, onRemove }) {
  return html`<li onPaste=${(e) => {
    const files = pasted(e)
    if (files.length) onFiles(files)
  }}><${Icon} n=${last ? 'plus' : 'circle-check'} s />
    <div class="grow"><textarea class="bare" rows="1" maxlength="300" placeholder=${last ? '添加一条，按回车确认' : '验收内容'} aria-label=${last ? '添加验收标准' : '验收标准'} value=${c.text}
        onInput=${(e) => onText(e.target.value.replace(/\n/g, ' '))} onKeyDown=${(e) => {
        if (e.key !== 'Enter' || e.isComposing) return
        e.preventDefault()
        onEnter(e)
      }}></textarea>
      <${Pics} list=${c.images} cls="sm" busy=${busy} onRemove=${(id) => onPics((l) => l.filter((o) => o !== id))} /></div>
    <${PicButton} cls="ib sm" label="添加图片" onFiles=${onFiles} />
    ${!last && html`<button type="button" class="ib sm" aria-label=${'删除：' + c.text} title="删除" onClick=${onRemove}><${Icon} n="x" /></button>`}</li>`
}
function TaskForm({ t, init, scene, x }) {
  const edit = !!t
  const [v, set] = useState(() => (t ? { ...t } : { title: '', desc: '', accept: [], projectId: 'platform', workspaceId: 'w1', agent: 'codex', priority: 'normal', worktree: false, ...init }))
  const [busy, setBusy] = useState({})
  const [bad, setBad] = useState(false)
  const [cal, setCal] = useState(null)
  const title = useRef()
  const desc = useRef()
  const calBtn = useRef()
  const up = (p) => set((o) => ({ ...o, ...p }))
  useState(() => {
    v.accept = v.accept.map((c) => ({ ...c, k: ++lastKey }))
    v.line = newLine()
  })
  /** 修改一条验收标准。图片处理期间这一条可能已经从输入行移进列表，所以按编号找 */
  const row = (k, fn) => set((o) => ({ ...o, line: o.line.k === k ? fn(o.line) : o.line, accept: o.accept.map((c) => (c.k === k ? fn(c) : c)) }))
  const pics = (k, fn) => (k === 'desc' ? set((o) => ({ ...o, images: fn(o.images || []) })) : row(k, (c) => ({ ...c, images: fn(c.images || []) })))
  const attach = async (k, files, list = []) => {
    const max = k === 'desc' ? PIC_MAX.desc : PIC_MAX.check
    const room = max - list.length - (busy[k] || 0)
    if (files.length > room) x.warn(k === 'desc' ? `任务描述最多放 ${max} 张图片` : `每条验收标准最多放 ${max} 张图片`)
    const todo = files.slice(0, Math.max(0, room))
    const count = (n) => setBusy((o) => ({ ...o, [k]: (o[k] || 0) + n }))
    count(todo.length)
    for (const f of todo) {
      const id = await upload(f).catch(() => x.warn('这张图片无法读取，请换一张'))
      if (id) pics(k, (l) => [...l, id])
      count(-1)
    }
  }
  useLayoutEffect(() => grow(desc.current), [])
  useEffect(() => {
    if (scene === 'schedule') setCal(calBtn.current.getBoundingClientRect())
  }, [])
  const locked = edit && t.status !== 'todo'
  const waiting = Object.values(busy).some(Boolean)
  const withLine = () => (v.line.text.trim() || v.line.images?.length ? [...v.accept, v.line] : v.accept)
  const submit = (run) => {
    if (!v.title.trim()) {
      setBad(true)
      title.current.focus()
      return
    }
    const { line: _, ...rest } = v
    const accept = withLine().filter((c) => c.text.trim() || c.images?.length).map(({ k: _, ...c }) => ({ ...c, text: c.text.trim() || '与图片一致' }))
    x.save({ ...rest, title: v.title.trim(), accept }, edit, run)
  }
  const foot = edit
    ? html`<span class="grow"></span><button class="btn" onClick=${x.closeModal}>取消</button><button class="btn primary" disabled=${waiting} onClick=${() => submit(false)}>保存修改</button>`
    : html`<${Check} on=${v.worktree} onClick=${() => up({ worktree: !v.worktree })}>在独立工作树中执行<//><span class="grow"></span>
        <button class="btn" disabled=${waiting} onClick=${() => submit(false)}>仅创建</button><button class="btn primary" disabled=${waiting} onClick=${() => submit(true)}><${Icon} n="play" s />创建并执行</button>`
  const wsOpts = D.workspaces.filter((w) => w.projectId === v.projectId).map((w) => ({ id: w.id, name: wsLabel(w), icon: 'git-branch' }))
  return html`<${Modal} title=${edit ? '编辑任务' : '新建任务'} width=${600} onClose=${x.closeModal} foot=${foot} onPaste=${(e) => {
    const files = e.defaultPrevented ? [] : pasted(e)
    if (files.length) attach('desc', files, v.images)
  }}>
    <label class="fld"><span class="lb">任务名称</span><input class=${'inp' + (bad ? ' bad' : '')} ref=${title} placeholder="用一句话写清要完成什么" maxlength="120" value=${v.title} onInput=${(e) => {
      setBad(false)
      up({ title: e.target.value })
    }} /></label>
    ${bad && html`<p class="err" role="alert">请填写任务名称</p>`}
    <div class="fld"><label class="lb" for="ot-desc">任务描述</label><div class="inp box"><textarea id="ot-desc" class="bare" ref=${desc} rows="3" placeholder="补充背景、范围和限制，这些内容会一起发给 Agent" value=${v.desc} onInput=${(e) => {
      grow(e.target)
      up({ desc: e.target.value })
    }}></textarea>
      <${Pics} list=${v.images} busy=${busy.desc} onRemove=${(id) => pics('desc', (l) => l.filter((o) => o !== id))}>
        ${v.images?.length || busy.desc
          ? (v.images?.length || 0) + (busy.desc || 0) < PIC_MAX.desc && html`<${PicButton} cls="pic add" label="添加图片" onFiles=${(l) => attach('desc', l, v.images)} />`
          : html`<${PicButton} cls="btn ghost sm" label="添加图片" onFiles=${(l) => attach('desc', l, v.images)}>添加图片<//>`}<//></div></div>
    <div class="g2">
      <div class="fld"><span class="lb">项目</span><${ProjectPicker} disabled=${locked} value=${v.projectId} onChange=${(id) => up({ projectId: id, workspaceId: wsIn(id) })} /></div>
      <div class="fld"><span class="lb">工作区</span><${Picker} label="工作区" disabled=${locked} value=${v.workspaceId} onChange=${(id) => up({ workspaceId: id })} options=${wsOpts} /></div>
      <div class="fld"><span class="lb">Agent</span><${Picker} label="Agent" disabled=${locked} value=${choiceOf(v)} onChange=${(id) => up(choose(id))} options=${agentChoices()} /></div>
      <div class="fld"><span class="lb">优先级</span><${Picker} label="优先级" value=${v.priority} onChange=${(id) => up({ priority: id })} options=${Object.entries(PRIORITY).map(([id, name]) => ({ id, name, mark: html`<${Prio} p=${id} />` }))} /></div>
    </div>
    <div class="acc"><div class="sec-h"><span class="grow">验收标准</span>
        <button type="button" class="btn ghost sm" ref=${calBtn} onClick=${(e) => setCal(rectOf(e))}><${Icon} n="calendar" />${v.start ? range(v.start, v.due || v.start) : '设置排期'}</button></div>
      <ul class="inp">${[...v.accept, v.line].map((c) => {
        const last = c === v.line
        return html`<${AcceptRow} key=${last ? 'line' : c.k} c=${c} last=${last} busy=${busy[c.k]} onText=${(text) => row(c.k, (o) => ({ ...o, text }))}
          onFiles=${(l) => attach(c.k, l, c.images)} onPics=${(fn) => pics(c.k, fn)} onRemove=${() => up({ accept: v.accept.filter((o) => o !== c) })}
          onEnter=${(e) => {
            const list = withLine()
            if (!last) e.target.closest('ul').lastElementChild.querySelector('textarea').focus()
            else if (list !== v.accept) up({ accept: list, line: newLine() })
          }} />`
      })}</ul></div>
    ${cal && html`<${Portal}><${Pop} anchor=${cal} align="end" label="设置排期" onClose=${() => setCal(null)}>
      <${Calendar} start=${v.start} due=${v.due} onChange=${(start, due) => up({ start, due })} onClear=${() => {
        up({ start: null, due: null })
        setCal(null)
      }} /><//><//>`}<//>`
}
function RunModal({ t, all, x }) {
  const [mode, setMode] = useState(t.worktree ? 'new' : 'here')
  const [focus, setFocus] = useState(false)
  const a = agentOf(t)
  const w = wsOf(t)
  const here = mode === 'here'
  const busy = here ? all.filter((o) => o.id !== t.id && o.status === 'running' && o.workspaceId === t.workspaceId).length : 0
  const warn = !a.installed ? `没有在这台电脑上找到 ${a.name}。如果还没有安装，请先安装并登录。` : busy ? `这个工作区已有 ${busy} 个任务在执行，同时修改容易互相覆盖，建议新建工作树。` : ''
  const foot = html`<${Check} on=${focus} onClick=${() => setFocus(!focus)}>启动后打开会话<//><span class="grow"></span><button class="btn" onClick=${x.closeModal}>取消</button>
    <button class="btn primary" onClick=${() => x.run(t, mode, focus)}><${Icon} n="play" s />开始执行</button>`
  return html`<${Modal} title="执行任务" width=${480} onClose=${x.closeModal} foot=${foot}>
    <p style="color:var(--ink);font-weight:600">${t.title}</p>
    <div class="target"><div class="kv"><span>项目</span><div><${Icon} n="folder" s /><span class="trunc">${projectOf(t).name}</span></div></div>
      <div class="kv"><span>${here ? '分支' : '基于分支'}</span><div><${Icon} n="git-branch" s /><span class="trunc">${w.branch}</span></div></div>
      <div class="kv"><span>目录</span><div><span class="mono trunc">${here ? w.path : '由 Orca 创建新的工作树目录'}</span></div></div>
      <div class="kv"><span>Agent</span><div><${AgentMark} id=${a.id} name=${a.name} />${agentLabel(t)}</div></div></div>
    <div class="radio" role="radiogroup" aria-label="执行位置">
      <button role="radio" aria-checked=${here} onClick=${() => setMode('here')}><b>当前工作区</b><span>直接在这份代码上修改</span></button>
      <button role="radio" aria-checked=${!here} onClick=${() => setMode('new')}><b>新建工作树</b><span>使用单独的分支，互不影响</span></button></div>
    ${warn && html`<div class="warn" role="status"><${Icon} n="circle-alert" s /><span>${warn}</span></div>`}<//>`
}
const CONFIRM = {
  stop: ['停止执行', '会让 Agent 停下当前工作，会话仍然保留。已经写入的文件改动不会撤回，任务移到「待处理」等你检查。', '停止执行', 'danger-fill', '任务已停止'],
  move: ['移入归档', '任务会从看板隐藏，执行记录和会话关联都会保留，随时可以恢复。', '移入归档', 'primary', '已移入归档'],
  restore: ['恢复任务', '任务会重新显示在「已完成」列，保留原来的执行记录。', '恢复到看板', 'primary', '已恢复到看板'],
  delete: ['删除任务', '任务和它的执行记录会被永久删除，无法恢复。项目文件、工作树和原有会话不受影响。', '删除任务', 'danger-fill', '任务已删除']
}
function Confirm({ type, t, x }) {
  const [title, text, ok, cls] = CONFIRM[type]
  const foot = html`<span class="grow"></span><button class="btn" onClick=${x.closeModal}>取消</button><button class=${'btn ' + cls} onClick=${() => x.sure(type, t)}>${ok}</button>`
  return html`<${Modal} title=${title} width=${420} onClose=${x.closeModal} foot=${foot}><p style="color:var(--ink);font-weight:600;margin-bottom:4px">${t.title}</p><p>${type === 'delete' && t.status === 'running' ? '正在执行的 Agent 不会停止，需要时请先停止执行。' : ''}${text}</p><//>`
}
function Reject({ t, text, x }) {
  const [v, set] = useState(text || '')
  const [bad, setBad] = useState(false)
  const ref = useRef()
  const go = () => {
    if (v.trim()) return x.reply(t, v.trim())
    setBad(true)
    ref.current.focus()
  }
  const foot = html`<span class="grow"></span><button class="btn" onClick=${x.closeModal}>取消</button><button class="btn primary" onClick=${go}><${Icon} n="send" s />发送给 ${agentOf(t).name}</button>`
  return html`<${Modal} title="退回修改" width=${480} onClose=${x.closeModal} foot=${foot}>
    <p style="margin-bottom:12px">意见会发送到原来的会话，Agent 收到后继续处理。</p>
    <textarea ref=${ref} class=${'inp' + (bad ? ' bad' : '')} rows="5" aria-label="修改意见" placeholder="说明哪里需要调整" value=${v} onInput=${(e) => {
      setBad(false)
      set(e.target.value)
    }}></textarea>${bad && html`<p class="err" role="alert">请填写修改意见</p>`}<//>`
}
/** 与 Agent 的完整对话，直接在看板里阅读和回复 */
function ChatModal({ t, x }) {
  const [v, set] = useState('')
  const ref = useRef()
  const { name } = agentOf(t)
  const live = t.status === 'running'
  const held = t.reason === 'permission'
  const send = () => {
    if (!v.trim()) return
    x.send(t, v.trim())
    set('')
    ref.current.style.height = 'auto'
  }
  const go = (cls, text) => html`<button class=${'btn ' + cls} onClick=${() => x.terminal(t)}><${Icon} n="arrow-up-right" s />${text}</button>`
  const foot = held
    ? html`<span class="grow dim">${name} 在等你确认一项请求，需要在 Orca 的会话里处理。</span>${go('primary', '去 Orca 处理')}`
    : html`<div class="composer"><textarea ref=${ref} class="bare" rows="1" aria-label=${`发送给 ${name}`} placeholder=${live ? '补充要求，Agent 会立即看到' : t.status === 'done' ? '继续对话，任务会回到「进行中」' : `回复 ${name}，按 Shift + Enter 换行`} value=${v} onInput=${(e) => {
        grow(e.target)
        set(e.target.value)
      }} onKeyDown=${(e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
        e.preventDefault()
        send()
      }}></textarea><button class="btn primary" aria-label="发送" title="发送" disabled=${!v.trim()} onClick=${send}><${Icon} n="send" s /></button></div>`
  return html`<${Modal} cls="chat" title=${`${name} 的会话`} sub=${`${code(t)} ${t.title}`} tools=${!held && go('ghost sm', '在 Orca 中查看')} width=${760} onClose=${x.closeModal} foot=${foot}>
    <${Talk} items=${t.run.messages || []} live=${live} /><//>`
}
const DAYS = [{ id: 3, name: '完成 3 天后' }, { id: 7, name: '完成 7 天后' }, { id: 30, name: '完成 30 天后' }, { id: 0, name: '从不自动归档' }]
function Policy({ days, x }) {
  const [v, set] = useState(days)
  const foot = html`<span class="grow"></span><button class="btn" onClick=${x.closeModal}>取消</button><button class="btn primary" onClick=${() => x.policy(v)}>保存设置</button>`
  return html`<${Modal} title="归档设置" width=${420} onClose=${x.closeModal} foot=${foot}>
    <div class="fld"><span class="lb">自动归档已完成的任务</span><${Picker} label="自动归档" value=${v} onChange=${set} options=${DAYS} /></div>
    <p style="margin-top:12px">归档后从看板隐藏，任务详情和会话关联都会保留，随时可以恢复。</p><//>`
}
function Archive({ list, days, x }) {
  const ref = useRef()
  useSurface(ref, x.close)
  const [q, setQ] = useState('')
  const items = list.filter((t) => has(t, q)).sort((a, b) => b.archivedAt - a.archivedAt || b.doneAt - a.doneAt)
  const groups = [...new Set(items.map((t) => dayKey(t.doneAt)))]
  const row = (t) => html`<div class="arow" key=${t.id}><button class="grow" onClick=${() => x.open(t.id)}><b class="trunc">${t.title}</b><span class="dim num">${code(t)}，${projectOf(t).name}</span></button>
    <button class="btn sm" onClick=${() => x.modal({ type: 'restore', id: t.id })}><${Icon} n="archive-restore" />恢复</button></div>`
  return html`<div class="layer"><div class="scrim clear" onClick=${x.close}></div><aside class="drawer" ref=${ref} tabindex="-1" role="dialog" aria-label="任务归档">
    <div class="d-h"><h2 class="grow" style="font-size:15px;font-weight:600">任务归档</h2><button class="ib" aria-label="关闭" onClick=${x.close}><${Icon} n="x" /></button></div>
    <div class="d-b"><div class="search" style="width:100%"><${Icon} n="search" /><input placeholder="搜索归档任务" aria-label="搜索归档任务" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
      <div class="note"><div class="grow">自动归档<span>${days ? `完成 ${days} 天后移入归档` : '已关闭'}</span></div><button class="btn sm" onClick=${() => x.modal({ type: 'policy' })}>设置</button></div>
      ${groups.map((g) => html`<div class="sec"><div class="sec-h">${md(g)}完成</div>${items.filter((t) => dayKey(t.doneAt) === g).map(row)}</div>`)}
      ${!items.length && html`<div class="empty" style="margin-top:16px">${q ? '没有匹配的归档任务' : '还没有归档任务'}</div>`}</div></aside></div>`
}

/* ---------- 菜单 ---------- */
function ProjectPop({ f, setF, p, all, x }) {
  const [q, setQ] = useState('')
  const set = (project) => {
    setF({ project })
    x.closePop()
  }
  const items = D.projects.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()))
  return html`<${Pop} anchor=${p.anchor} width=${248} label="项目筛选" onClose=${x.closePop}>
    <div class="msearch"><${Icon} n="search" s /><input placeholder="搜索项目" aria-label="搜索项目" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
    ${!q && html`<${MI} icon="layers" on=${!f.project.length} onClick=${() => set([])}>全部项目<//>`}
    ${items.map((o) => html`<${MI} icon="folder" sub=${f.project.includes(o.id) ? 0 : all.filter((t) => t.projectId === o.id).length} on=${f.project.includes(o.id)} onClick=${() => set([o.id])}>${o.name}<//>`)}
    ${!items.length && html`<div class="mh">没有匹配的项目</div>`}<//>`
}
function AgentPop({ f, setF, p, x }) {
  const set = (agent) => {
    setF({ agent })
    x.closePop()
  }
  return html`<${Pop} anchor=${p.anchor} width=${200} label="Agent 筛选" onClose=${x.closePop}><${MI} icon="bot" on=${!f.agent.length} onClick=${() => set([])}>全部 Agent<//>
    ${agentOpts().map((a) => html`<${MI} mark=${a.mark} on=${f.agent.includes(a.id)} onClick=${() => set([a.id])}>${a.name}<//>`)}<//>`
}
function FilterPop({ f, setF, p, x }) {
  const tog = (k, v) => setF({ [k]: f[k].includes(v) ? f[k].filter((o) => o !== v) : [...f[k], v] })
  const group = (name, k, opts) => html`<div class="fgroup"><p>${name}</p><div class="opts">${opts.map(([id, n]) => html`<button class="opt" aria-pressed=${f[k].includes(id)} onClick=${() => tog(k, id)}>${n}</button>`)}</div></div>`
  return html`<${Pop} anchor=${p.anchor} align="end" width=${332} label="更多筛选" onClose=${x.closePop}>
    ${group('状态', 'status', Object.entries(STATUS))}${group('优先级', 'priority', Object.entries(PRIORITY))}
    <div class="fgroup"><p>更新时间</p><div class="opts">${[[0, '不限'], [1, '今天'], [7, '最近 7 天'], [30, '最近 30 天']].map(([n, l]) => html`<button class="opt" aria-pressed=${f.updated === n} onClick=${() => setF({ updated: n })}>${l}</button>`)}</div></div>
    <div class="sep"></div><div style="display:flex;padding:3px 4px"><button class="btn ghost sm" onClick=${() => setF({ status: [], priority: [], updated: 0 })}>清除筛选</button><span class="grow"></span><button class="btn sm" onClick=${x.closePop}>完成</button></div><//>`
}
function QuickPop({ p, x }) {
  const [v, set] = useState({ title: '', projectId: 'platform', agent: 'codex' })
  const [bad, setBad] = useState(false)
  const ref = useRef()
  const full = () => ({ ...v, title: v.title.trim(), workspaceId: wsIn(v.projectId) })
  const go = () => {
    if (v.title.trim()) return x.save({ ...full(), desc: '', accept: [], priority: 'normal' }, false, false)
    setBad(true)
    ref.current.focus()
  }
  return html`<${Pop} anchor=${p.anchor} width=${308} align="end" label="快速新建" onClose=${x.closePop}><div style="padding:9px 9px 6px">
    <input ref=${ref} class=${'inp' + (bad ? ' bad' : '')} placeholder="任务名称" aria-label="任务名称" value=${v.title} onInput=${(e) => {
      setBad(false)
      set({ ...v, title: e.target.value })
    }} onKeyDown=${(e) => e.key === 'Enter' && !e.isComposing && go()} />
    <div style="display:grid;gap:8px;margin:8px 0 12px">
      <${ProjectPicker} value=${v.projectId} onChange=${(projectId) => set({ ...v, projectId })} />
      <${Picker} label="Agent" value=${choiceOf(v)} onChange=${(id) => set({ ...v, ...choose(id) })} options=${agentChoices()} /></div>
    <div style="display:flex;gap:8px"><button class="btn ghost" style="padding:0 8px" onClick=${() => x.modal({ type: 'new', init: full() })}>完整表单</button><span class="grow"></span><button class="btn primary" onClick=${go}>创建任务</button></div></div><//>`
}
const PrioPop = ({ t, p, x }) => html`<${Pop} anchor=${p.anchor} width=${168} align="end" label="设置优先级" onClose=${x.closePop}><div class="mh">设置优先级</div>
  ${Object.entries(PRIORITY).map(([id, n]) => html`<${MI} mark=${html`<${Prio} p=${id} />`} on=${t.priority === id} onClick=${() => {
    x.update(t.id, { priority: id })
    x.closePop()
  }}>${n}<//>`)}<//>`
function TaskMenu({ t, p, x }) {
  const { status: s } = t
  const ask = (type) => () => x.modal({ type, id: t.id })
  const copy = () => x.modal({ type: 'new', init: { title: t.title, desc: t.desc, accept: t.accept.map((c) => ({ ...c, done: false })), projectId: t.projectId, workspaceId: t.workspaceId, agent: t.agent, priority: t.priority } })
  return html`<${Pop} anchor=${p.anchor} width=${196} align="end" label="任务操作" onClose=${x.closePop}>
    ${!p.inDrawer && html`<${MI} icon="panel-right" onClick=${() => x.open(t.id)}>查看详情<//>`}
    <${MI} icon="pencil" onClick=${ask('edit')}>编辑任务<//><${MI} icon="copy" onClick=${copy}>复制任务<//>
    <${MI} icon="sliders-horizontal" onClick=${() => x.pop({ type: 'priority', id: t.id, anchor: p.anchor })}>设置优先级<//><div class="sep"></div>
    ${s === 'todo' && html`<${MI} icon="play" onClick=${ask('run')}>执行任务<//>`}
    ${s === 'running' && html`<${MI} icon="square" onClick=${ask('stop')}>停止执行<//>`}
    ${s === 'pending' && html`<${MI} icon="check" onClick=${() => x.accept(t)}>标记完成<//>`}
    ${s === 'done' && html`<${MI} icon="rotate-ccw" onClick=${() => x.reopen(t)}>重新打开<//><${MI} icon="archive" onClick=${ask('move')}>移入归档<//>`}
    <div class="sep"></div><${MI} icon="trash-2" danger onClick=${ask('delete')}>删除任务<//><//>`
}

const Illustration = () => html`<svg width="176" height="108" viewBox="0 0 176 108" fill="none" aria-hidden="true">
  <rect x="10" y="22" width="60" height="72" rx="11" fill="var(--idle-soft)" /><rect x="106" y="22" width="60" height="72" rx="11" fill="var(--idle-soft)" />
  <rect x="18" y="32" width="44" height="22" rx="6" fill="var(--surface)" stroke="var(--line-2)" /><rect x="25" y="40" width="24" height="5" rx="2.5" fill="var(--ink-4)" />
  <rect x="114" y="32" width="44" height="22" rx="6" fill="var(--surface)" stroke="var(--line-2)" /><circle cx="123" cy="43" r="4" fill="var(--done-dot)" /><rect x="131" y="40.5" width="20" height="5" rx="2.5" fill="var(--ink-4)" />
  <g transform="rotate(-5 88 46)"><rect x="56" y="30" width="64" height="34" rx="9" fill="var(--raised)" stroke="var(--line-2)" /><rect x="66" y="39" width="34" height="5.5" rx="2.75" fill="var(--ink)" /><circle cx="69" cy="53" r="3" fill="var(--run)" /><rect x="76" y="50.5" width="26" height="5" rx="2.5" fill="var(--run-line)" /></g></svg>`

/* ---------- 应用 ---------- */
let uid = 35
const VERSION = '1.0.0'
const ABOUT = [['开发者', '程小虎'], ['运行环境', 'Orca 1.4.310 及以上'], ['任务数据', '保存在本机']]
function About({ x }) {
  return html`<${Modal} title="关于任务看板" cls="about" width=${480} onClose=${x.closeModal}>
    <div class="cover"><div class="bars" aria-hidden="true"><i></i><i></i><i><${Icon} n="check" /></i></div>
      <div class="name"><b>任务看板</b><span>v${VERSION}</span></div></div>
    <div class="about-b"><p>把多个项目的任务交给 Agent 执行，<br />在一块看板上查看进度、处理提问并验收结果。</p>
      <dl class="facts">${ABOUT.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      <div class="copy"><span>版权所有 © 2026 程小虎</span><span>保留所有权利</span></div></div><//>`
}
function App({ scene }) {
  const [tasks, setTasks] = useState(['29', '31', '34'].includes(scene) ? [] : D.tasks)
  const [view, setView] = useState('board')
  const [f, setF0] = useState(EMPTY)
  const [week, setWeek] = useState(monday(dayKey(D.now)))
  const [drawer, setDrawer] = useState(null)
  const [tab, setTab] = useState('activity')
  const [modal, setModal] = useState(null)
  const [pop, setPop] = useState(null)
  const [toast, setToast] = useState(null)
  const [dragging, setDrag] = useState(null)
  const [days, setDays] = useState(D.settings.autoArchiveDays)
  const root = useRef()
  const search = useRef()
  const setF = (p) => setF0((o) => ({ ...o, ...p }))
  const say = (text, undo) => setToast({ text, undo, k: Math.random() })
  useEffect(() => {
    if (!toast || FROZEN) return
    const i = setTimeout(() => setToast(null), 4200)
    return () => clearTimeout(i)
  }, [toast])
  const map = (id, fn) => setTasks((l) => l.map((t) => (t.id === id ? fn(t) : t)))
  const byId = (id) => tasks.find((t) => t.id === id)
  const feed = (t, e) => [{ at: now(), ...e }, ...((t.run && t.run.feed) || [])]
  const begin = (t) => ({
    ...t, status: 'running', reason: null, updatedAt: now(),
    run: { startedAt: now(), now: '正在启动 ' + agentOf(t).name, spark: Array(12).fill(0), feed: [{ at: now(), kind: 'start', text: '启动 ' + agentOf(t).name, detail: wsOf(t).branch }], files: [], messages: [] }
  })
  const x = {
    filtered: JSON.stringify(f) !== JSON.stringify(EMPTY),
    open: (id) => {
      setPop(null)
      setModal(null)
      setTab('activity')
      setDrawer(id)
    },
    close: () => setDrawer(null),
    modal: (m) => {
      setPop(null)
      setModal(m)
    },
    closeModal: () => setModal(null),
    pop: setPop,
    closePop: () => setPop(null),
    menu: (id, anchor, inDrawer) => setPop({ type: 'menu', id, anchor, inDrawer }),
    drag: setDrag,
    update: (id, p) => map(id, (t) => ({ ...t, ...p })),
    canDrop: (t, s) => s !== t.status && ((s === 'running' && t.status !== 'done') || s === 'done' || (s === 'todo' && t.status !== 'running')),
    drop: (t, s) => {
      setDrag(null)
      if (s === 'running') setModal({ type: 'run', id: t.id })
      else if (s === 'done') x.accept(t)
      else x.reopen(t)
    },
    warn: say,
    save: (v, edit, run) => {
      setModal(null)
      setPop(null)
      if (edit) {
        map(v.id, () => ({ ...v, updatedAt: now() }))
        return say('修改已保存')
      }
      const t = { ...v, id: 't' + uid, no: uid++, status: 'todo', createdAt: now(), updatedAt: now() }
      setTasks((l) => [...l, run ? begin(t) : t])
      say(run ? `${code(t)} 已开始执行` : `已创建 ${code(t)}`)
    },
    run: (t) => {
      setModal(null)
      map(t.id, begin)
      say(`${agentOf(t).name} 已开始执行`)
    },
    accept: (t) => {
      setPop(null)
      const e = { kind: 'done', text: t.run ? '验收通过' : '手动标记完成' }
      const run = { startedAt: now(), spark: [], files: [], ...t.run, feed: feed(t, e) }
      map(t.id, (o) => ({ ...o, status: 'done', reason: null, doneAt: now(), updatedAt: now(), run: { ...run, endedAt: run.endedAt || now() } }))
      say('任务已完成', () => map(t.id, () => t))
    },
    reopen: (t) => {
      setPop(null)
      map(t.id, (o) => ({ ...o, status: 'todo', reason: null, doneAt: null, run: null, updatedAt: now() }))
      say('已移回「未开始」', () => map(t.id, () => t))
    },
    resume: (t) => x.reply(t, '继续完成上面的任务。', '会话已恢复，Agent 继续执行'),
    confirm: (t) => x.reply(t, '确认，按当前方案继续。', '已确认，Agent 继续执行'),
    reply: (t, text, msg = '意见已发送，Agent 继续处理') => {
      setModal(null)
      map(t.id, (o) => ({ ...o, status: 'running', reason: null, updatedAt: now(), run: { ...o.run, endedAt: null, now: '正在处理你的回复', messages: [...(o.run.messages || []), { role: 'user', text }], feed: feed(o, { kind: 'reply', text: '你回复了 Agent', detail: text }) } }))
      say(msg)
    },
    send: (t, text) => {
      const live = t.status === 'running'
      map(t.id, (o) => ({ ...o, status: 'running', reason: null, doneAt: null, updatedAt: now(), run: { ...o.run, endedAt: null, now: live ? o.run.now : '正在处理你的回复', messages: [...(o.run.messages || []), { role: 'user', text }], feed: feed(o, { kind: 'reply', text: live ? '你补充了要求' : '你回复了 Agent', detail: text }) } }))
    },
    terminal: () => say('原型演示：插件会打开对应的 Orca 会话'),
    sure: (type, t) => {
      setModal(null)
      if (type === 'delete') {
        setDrawer(null)
        setTasks((l) => l.filter((o) => o.id !== t.id))
      }
      if (type === 'stop') {
        const ask = '执行已中断。请检查已经写入的改动，再决定重新执行或标记完成。'
        map(t.id, (o) => ({ ...o, status: 'pending', reason: 'stopped', updatedAt: now(), run: { ...o.run, endedAt: now(), ask, feed: feed(o, { kind: 'stop', text: '你停止了执行' }) } }))
      }
      if (type === 'move') {
        setDrawer(null)
        map(t.id, (o) => ({ ...o, archivedAt: now() }))
      }
      if (type === 'restore') map(t.id, (o) => ({ ...o, archivedAt: null }))
      say(CONFIRM[type][4], type === 'move' ? () => map(t.id, () => t) : null)
    },
    policy: (v) => {
      setDays(v)
      setModal(null)
      say('归档设置已保存')
    }
  }
  useLayoutEffect(() => {
    const el = root.current
    const fit = () => {
      el.classList.toggle('w-m', el.clientWidth < 1000)
      el.classList.toggle('w-s', el.clientWidth < 780)
      el.classList.toggle('w-xs', el.clientWidth < 540)
    }
    fit()
    const o = new ResizeObserver(fit)
    o.observe(el)
    return () => o.disconnect()
  }, [])
  useEffect(() => {
    const key = (e) => {
      if (modal || pop || drawer || /INPUT|TEXTAREA/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/' && search.current) {
        e.preventDefault()
        search.current.focus()
      }
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault()
        setModal({ type: 'new' })
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [modal, pop, drawer])
  useEffect(() => {
    if (scene) playScene(scene, { x, map, setView, setF, setTab, setDrawer, setModal, setPop, root: root.current })
  }, [])

  const noProject = scene === '31'
  const broken = scene === '34'
  const live = tasks.filter((t) => !t.archivedAt)
  const list = live.filter((t) => matches(t, f))
  const nRun = live.filter((t) => t.status === 'running').length
  const waits = live.filter((t) => t.status === 'pending')
  useEffect(() => {
    if (window.onCounts) window.onCounts(nRun, waits.length)
  }, [nRun, waits.length])
  const t = modal && modal.id ? byId(modal.id) : null
  const pt = pop && pop.id ? byId(pop.id) : null
  const dt = drawer && drawer !== 'archive' ? byId(drawer) : null
  const extra = f.status.length + f.priority.length + (f.updated ? 1 : 0)
  const pName = f.project.length ? projectOf({ projectId: f.project[0] }).name : '全部项目'
  const aName = f.agent.length ? agentOf({ agent: f.agent[0] }).name : '全部 Agent'
  const views = [['board', 'columns-3', '看板'], ['list', 'list', '列表'], ['timeline', 'gantt-chart', '时间线']]
  const drop = (type, icon, name, on) => html`<button class=${'btn ghost' + (on ? ' on' : '')} data-k=${type} aria-haspopup="menu" title=${name} onClick=${(e) => setPop({ type, anchor: rectOf(e) })}>
    <${Icon} n=${icon} s /><span class="tx trunc" style="max-width:130px">${name}</span>${type === 'filter' ? (extra ? html`<span class="num">${extra}</span>` : '') : html`<${Icon} n="chevron-down" s />`}</button>`
  return html`<div class="ot" ref=${root}><div class="main">
    <header class="top"><div class="grow"><div class="ttl"><h1>任务看板</h1><button class="ver" aria-label="关于任务看板" title="关于任务看板" onClick=${() => setModal({ type: 'about' })}>v${VERSION}</button></div><div class="sum">
        <span>${broken ? '后台未连接' : !live.length ? '还没有任务' : nRun ? `${nRun} 项正在执行` : '当前没有任务在执行'}</span>
        ${waits.length ? html`<span>·</span><button onClick=${() => (waits.length === 1 ? x.open(waits[0].id) : setF({ status: ['pending'] }))}>${waits.length} 项等你处理</button>` : ''}</div></div>
      <button class="btn ghost" onClick=${() => setDrawer('archive')}><${Icon} n="archive" s /><span>归档</span></button>
      <button class="btn primary" disabled=${noProject || broken} onClick=${() => setModal({ type: 'new' })}><${Icon} n="plus" s />新建任务</button></header>
    ${broken
      ? html`<div class="welcome"><h2>无法读取任务数据</h2><p>任务看板的后台没有响应。已保存的任务不会丢失。</p><button class="btn" onClick=${() => location.reload()}><${Icon} n="rotate-ccw" s />重试</button></div>`
      : live.length
      ? html`<div class="bar"><div class="seg" role="tablist" aria-label="视图">${views.map(([k, i, n]) => html`<button role="tab" aria-selected=${view === k} aria-label=${n} title=${n} onClick=${() => setView(k)}><${Icon} n=${i} s /><span>${n}</span></button>`)}</div><span class="grow"></span>
          ${view === 'timeline'
            ? html`<button class="btn ghost" onClick=${() => setWeek(monday(dayKey(now())))}>本周</button><button class="ib" aria-label="上一周" onClick=${() => setWeek(addDays(week, -7))}><${Icon} n="chevron-left" /></button>
                <span class="num">${range(week, addDays(week, 6))}</span><button class="ib" aria-label="下一周" onClick=${() => setWeek(addDays(week, 7))}><${Icon} n="chevron-right" /></button>`
            : html`${drop('project', 'folder', pName, f.project.length)}${drop('agent', 'bot', aName, f.agent.length)}${drop('filter', 'list-filter', '筛选', extra)}
                <div class="search"><${Icon} n="search" /><input ref=${search} placeholder="搜索任务" aria-label="搜索任务" value=${f.q} onInput=${(e) => setF({ q: e.target.value })} onKeyDown=${(e) => {
                  if (e.key !== 'Escape') return
                  setF({ q: '' })
                  e.currentTarget.blur()
                }} />${f.q && html`<button class="ib sm" aria-label="清空搜索" onClick=${() => setF({ q: '' })}><${Icon} n="x" s /></button>`}</div>`}</div>
        ${view === 'board' && html`<${Board} list=${list} f=${f} sel=${drawer} x=${x} dragging=${dragging} />`}
        ${view === 'list' && html`<${List} list=${list} f=${f} x=${x} />`}
        ${view === 'timeline' && html`<${Timeline} list=${list} week=${week} x=${x} />`}`
      : noProject
      ? html`<div class="welcome"><${Illustration} /><h2>先在 Orca 中添加一个项目</h2><p>任务会在项目的工作区里执行。点击左侧「项目」旁的加号添加，完成后这里会自动刷新。</p></div>`
      : html`<div class="welcome"><${Illustration} /><h2>把第一件事交给 Agent</h2><p>写下要完成什么、做到什么算完成，再选择项目和 Agent。进度和需要你决定的事都会回到这里。</p>
          <button class="btn primary" onClick=${() => setModal({ type: 'new' })}><${Icon} n="plus" s />新建任务</button></div>`}
    </div>
    ${drawer === 'archive' && html`<${Archive} list=${tasks.filter((o) => o.archivedAt)} days=${days} x=${x} />`}
    ${dt && html`<${Drawer} key=${dt.id} t=${dt} tab=${tab} setTab=${setTab} x=${x} />`}
    ${modal && modal.type === 'new' && html`<${TaskForm} key="new" init=${modal.init} scene=${modal.scene} x=${x} />`}
    ${t && modal.type === 'edit' && html`<${TaskForm} key=${t.id} t=${t} x=${x} />`}
    ${t && modal.type === 'run' && html`<${RunModal} t=${t} all=${live} x=${x} />`}
    ${t && CONFIRM[modal.type] && html`<${Confirm} type=${modal.type} t=${t} x=${x} />`}
    ${t && modal.type === 'reject' && html`<${Reject} t=${t} text=${modal.text} x=${x} />`}
    ${t && modal.type === 'terminal' && html`<${ChatModal} t=${t} x=${x} />`}
    ${modal && modal.type === 'about' && html`<${About} x=${x} />`}
    ${modal && modal.type === 'policy' && html`<${Policy} days=${days} x=${x} />`}
    ${pop && pop.type === 'project' && html`<${ProjectPop} f=${f} setF=${setF} p=${pop} all=${live} x=${x} />`}
    ${pop && pop.type === 'agent' && html`<${AgentPop} f=${f} setF=${setF} p=${pop} x=${x} />`}
    ${pop && pop.type === 'filter' && html`<${FilterPop} f=${f} setF=${setF} p=${pop} x=${x} />`}
    ${pop && pop.type === 'quick' && html`<${QuickPop} p=${pop} x=${x} />`}
    ${pt && pop.type === 'menu' && html`<${TaskMenu} t=${pt} p=${pop} x=${x} />`}
    ${pt && pop.type === 'priority' && html`<${PrioPop} key="prio" t=${pt} p=${pop} x=${x} />`}
    ${toast && html`<div class="toast" role="status" key=${toast.k}><${Icon} n="circle-check" /><span>${toast.text}</span>${toast.undo && html`<button onClick=${() => {
      toast.undo()
      setToast(null)
    }}>撤销</button>`}</div>`}
  </div>`
}

/* ---------- 场景：图集与逐屏比对用它直接定位到某个界面 ---------- */
function playScene(s, c) {
  const at = (q) => c.root.querySelector(q).getBoundingClientRect()
  const more = (id) => at(`[data-id="${id}"] .card-t .ib`)
  const draft = { title: '补充智能体日志导出功能', desc: '支持按时间范围和智能体筛选运行日志，并将筛选结果导出为 CSV 文件。', projectId: 'ops', workspaceId: 'w3' }
  const fail = { status: 'pending', reason: 'failed' }
  const go = {
    '01': () => c.setModal({ type: 'new', init: { ...draft, images: ['log-list.png', 'export-dialog.png'], accept: [{ text: '导出行数与筛选结果一致', images: ['csv-result.png'] }, { text: '中文内容无乱码' }] } }),
    '02': () => c.setPop({ type: 'quick', anchor: at('.col-h .ib') }),
    '03': () => c.setModal({ type: 'run', id: 't31' }),
    '04': () => c.setDrawer('t28'),
    '05': () => c.setDrawer('t30'),
    '06': () => c.setDrawer('t27'),
    '07': () => c.setDrawer('archive'),
    '08': () => {
      c.setDrawer('archive')
      c.setModal({ type: 'policy' })
    },
    '09': () => c.setPop({ type: 'project', anchor: at('[data-k=project]') }),
    '10': () => c.setPop({ type: 'agent', anchor: at('[data-k=agent]') }),
    '11': () => c.setF({ q: '日志' }),
    '12': () => {
      c.setF({ status: ['running', 'pending'] })
      setTimeout(() => c.setPop({ type: 'filter', anchor: at('[data-k=filter]') }), 60)
    },
    '13': () => c.setPop({ type: 'menu', id: 't28', anchor: more('t28') }),
    '14': () => c.setPop({ type: 'priority', id: 't28', anchor: more('t28') }),
    '15': () => c.setModal({ type: 'edit', id: 't31' }),
    '16': () => c.setView('list'),
    '17': () => c.setView('timeline'),
    '18': () => c.setDrawer('t31'),
    '19': () => {
      c.setDrawer('t28')
      c.setTab('desc')
    },
    '20': () => {
      c.setDrawer('t28')
      c.setModal({ type: 'terminal', id: 't28' })
    },
    '21': () => {
      c.setDrawer('t28')
      c.setModal({ type: 'stop', id: 't28' })
    },
    '22': () => {
      c.setDrawer('t30')
      c.setModal({ type: 'reject', id: 't30', text: '请补充回滚方案，并标注影响范围。' })
    },
    '23': () => {
      c.setDrawer('t27')
      c.setModal({ type: 'move', id: 't27' })
    },
    '24': () => {
      c.setDrawer('archive')
      c.setModal({ type: 'restore', id: 't23' })
    },
    '25': () => c.setModal({ type: 'delete', id: 't34' }),
    '26': () => {
      c.setDrawer('t28')
      c.setTab('files')
    },
    '28': () => {
      const ask = '测试没有通过：缓存过期后仍返回旧值。会话仍然保留，可以继续处理。'
      const messages = [{ role: 'agent', text: '缓存读写已经合并到同一个入口，正在运行测试。' }, { role: 'tool', kind: 'run', text: '运行 1 条命令' }, { role: 'error', text: '8 项通过，1 项失败：过期后应返回空值，实际仍返回旧值。' }]
      c.map('t33', (t) => ({ ...t, ...fail, updatedAt: now() - 12e4, run: { ...t.run, sessionId: 'demo', endedAt: now() - 12e4, ask, messages, feed: [{ at: now() - 12e4, kind: 'fail', text: '执行失败', detail: 'pnpm test cache' }, ...t.run.feed] } }))
      c.setDrawer('t33')
    },
    '30': () => {
      const ask = 'Claude Code 在等你确认一项请求，请到会话里处理。'
      c.map('t29', (t) => ({ ...t, status: 'pending', reason: 'permission', updatedAt: now() - 6e4, run: { ...t.run, ask, feed: [{ at: now() - 6e4, kind: 'ask', text: '请求授权' }, ...t.run.feed] } }))
      c.setDrawer('t29')
    },
    '32': () => {
      D.agents.find((a) => a.id === 'codex').installed = false
      c.setModal({ type: 'run', id: 't31' })
    },
    '35': () => {
      c.setDrawer('t28')
      c.setTab('desc')
      setTimeout(() => c.root.querySelector('.drawer .pic button').click(), 60)
    },
    '36': () => c.setModal({ type: 'about' }),
    '37': () => choose(),
    '38': () => choose('mbm'),
    '33': () => c.x.accept(D.tasks.find((t) => t.id === 't30')),
    '27': () => c.setModal({ type: 'new', scene: 'schedule', init: { ...draft, start: '2026-01-15', due: '2026-01-18' } })
  }
  const choose = (q) => {
    c.setModal({ type: 'new', init: draft })
    setTimeout(() => c.root.querySelector('.modal [aria-label=项目]').click(), 60)
    if (q)
      setTimeout(() => {
        const el = c.root.querySelector('.psearch input')
        el.value = q
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, 120)
  }
  if (go[s]) go[s]()
}
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark')
if (FROZEN) document.documentElement.classList.add('freeze')
window.mountTasks = (el) => render(html`<${App} scene=${params.get('s')} />`, el)
})()
