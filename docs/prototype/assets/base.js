// 原型基础组件与工具函数
;(() => {
const { html, render, useState, useEffect, useLayoutEffect, useRef } = htmPreact
const D = window.DEMO
const params = new URLSearchParams(location.search)
const FROZEN = params.has('freeze')
const T0 = Date.now()
const now = () => (FROZEN ? D.now : D.now + Date.now() - T0)
const DAY = 864e5

/* ---------- 常量与工具 ---------- */
const STATUS = { todo: '未开始', running: '进行中', pending: '待处理', done: '已完成' }
const STATUS_IDS = Object.keys(STATUS)
const PRIORITY = { urgent: '紧急', high: '高', normal: '普通', low: '低' }
const REASON = { question: '等你确认', permission: '等你授权', review: '交付待验收', paused: '未报告完成', failed: '执行失败', stopped: '已停止', start: '启动未响应', lost: '会话已断开' }
const FEED_ICON = { start: 'play', read: 'eye', edit: 'pencil', run: 'square-terminal', search: 'search', web: 'globe', ask: 'message-square', done: 'check', stop: 'square', fail: 'triangle-alert', reply: 'send', other: 'wrench' }
const pad = (n) => String(n).padStart(2, '0')
const code = (t) => 'ORC-' + String(t.no).padStart(3, '0')
const dayKey = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const keyDay = (k) => {
  const [y, m, d] = k.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}
const addDays = (k, n) => {
  const d = new Date(keyDay(k))
  d.setDate(d.getDate() + n)
  return dayKey(d.getTime())
}
const monday = (k) => addDays(k, -((new Date(keyDay(k)).getDay() + 6) % 7))
const md = (k) => `${+k.slice(5, 7)} 月 ${+k.slice(8)} 日`
// 同月只写一次月份：1 月 13 日至 16 日
const range = (a, b = a) => (a === b ? md(a) : `${md(a)}至${a.slice(0, 7) === b.slice(0, 7) ? ` ${+b.slice(8)} 日` : ` ${md(b)}`}`)
const hm = (ms) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return (h ? h + ':' + pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + pad(s % 60)
}
const span = (ms) => {
  const m = Math.round(ms / 6e4)
  return m < 1 ? '不到 1 分钟' : m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`
}
const ago = (ms) => {
  const d = now() - ms
  if (d < 6e4) return '刚刚'
  if (d < 36e5) return `${Math.floor(d / 6e4)} 分钟前`
  const k = dayKey(ms)
  const t = dayKey(now())
  if (k === t) return `今天 ${hm(ms)}`
  if (k === addDays(t, -1)) return `昨天 ${hm(ms)}`
  return `${md(k)} ${hm(ms)}`
}
const useTick = (on) => {
  const [, set] = useState(0)
  useEffect(() => {
    if (!on || FROZEN) return
    const i = setInterval(() => set((n) => n + 1), 1000)
    return () => clearInterval(i)
  }, [on])
}

/* ---------- 基础组件 ---------- */
const Icon = ({ n, s }) => html`<svg class=${'i' + (s ? ' s' : '')} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[n] || '' }}></svg>`
const Status = ({ s, idle }) => html`<svg class=${'st ' + s} viewBox="0 0 16 16" fill="none" aria-hidden="true">
  ${s === 'todo' && html`<circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.1 2.6" />`}
  ${s === 'running' && html`<circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.7" opacity=".25" /><path class=${idle ? '' : 'spin'} d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />`}
  ${s === 'pending' && html`<circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6" /><path d="M8 4.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" />`}
  ${s === 'done' && html`<circle cx="8" cy="8" r="6.8" fill="currentColor" /><path d="m5.2 8.2 1.9 1.9 3.7-4" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />`}
</svg>`
const Chip = ({ s, children }) => html`<span class=${'chip ' + s}><${Status} s=${s} />${children || STATUS[s]}</span>`
const Prio = ({ p }) => html`<span class=${'prio ' + p} role="img" aria-label=${'优先级' + PRIORITY[p]} title=${'优先级：' + PRIORITY[p]}>
  ${[0, 1, 2].map((i) => html`<i class=${i < { urgent: 3, high: 3, normal: 2, low: 1 }[p] ? 'f' : ''}></i>`)}</span>`
const AGENT_GLYPH = {
  claude: html`<svg viewBox="0 0 12 12" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><path d="M6 1.2v9.6M1.2 6h9.6M2.6 2.6l6.8 6.8M9.4 2.6 2.6 9.4" /></svg>`,
  codex: html`<svg viewBox="0 0 24 24" dangerouslySetInnerHTML=${{ __html: ICONS['agent-codex'] }}></svg>`,
  antigravity: html`<svg viewBox="0 0 24 24" dangerouslySetInnerHTML=${{ __html: ICONS['agent-antigravity'] }}></svg>`
}
const AgentMark = ({ id, name }) => html`<span class=${'ag ' + id} aria-hidden="true">${AGENT_GLYPH[id] || (name || id)[0].toUpperCase()}</span>`
const Spark = ({ v }) => {
  const m = Math.max(...v, 1)
  return html`<span class="spark" role="img" aria-label="最近 12 分钟的工具调用频率" title="最近 12 分钟的工具调用频率">
    ${v.map((x) => html`<i class=${x ? '' : 'z'} style=${{ height: x ? `${Math.round((x / m) * 100)}%` : '2px' }}></i>`)}</span>`
}
const Elapsed = ({ from, to }) => {
  useTick(!to)
  return html`<span class="num">${clock((to || now()) - from)}</span>`
}
const Check = ({ on, onClick, label, children }) => html`<button type="button" class="ck" role="checkbox" aria-checked=${!!on} aria-label=${label} onClick=${onClick}>
  <span class=${'cb' + (on ? ' on' : '')}><${Icon} n="check" /></span>${children}</button>`
/* ---------- 图片 ---------- */
const PIC_MAX = { desc: 9, check: 4 }
/** 剪贴板里有文字时优先粘贴文字，例如从表格复制的内容会同时带一张截图 */
const pasted = (e) => {
  const d = e.clipboardData
  if (!d || d.getData('text/plain')) return []
  const files = [...d.files].filter((f) => f.type.startsWith('image/'))
  if (files.length) e.preventDefault()
  return files
}
const upload = (file) =>
  new Promise((ok, no) => {
    const r = new FileReader()
    r.onload = () => {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.png`
      D.images[id] = r.result
      ok(id)
    }
    r.onerror = no
    r.readAsDataURL(file)
  })
function Viewer({ list, at, onClose }) {
  const ref = useRef()
  useSurface(ref, onClose)
  const [i, set] = useState(at)
  const go = (n) => set((i + n + list.length) % list.length)
  const many = list.length > 1
  return html`<div class="layer viewer" ref=${ref} tabindex="-1" role="dialog" aria-modal="true" aria-label="查看图片" onClick=${(e) => {
    // 经 Portal 渲染，点击仍会沿组件树冒泡到外层的标签
    e.stopPropagation()
    e.preventDefault()
  }} onKeyDown=${(e) => {
    if (many && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) go(e.key === 'ArrowLeft' ? -1 : 1)
  }}>
    <div class="scrim" onClick=${onClose}></div>
    <img src=${D.images[list[i]]} alt=${`图片 ${i + 1}`} />
    <button type="button" class="ib v-x" aria-label="关闭" onClick=${onClose}><${Icon} n="x" /></button>
    ${many && html`<div class="v-nav"><button type="button" class="ib" aria-label="上一张" onClick=${() => go(-1)}><${Icon} n="chevron-left" /></button><span class="num">${i + 1} / ${list.length}</span><button type="button" class="ib" aria-label="下一张" onClick=${() => go(1)}><${Icon} n="chevron-right" /></button></div>`}</div>`
}
/** 缩略图。onRemove 不填时只读，busy 是正在处理的张数 */
function Pics({ list = [], cls = '', busy = 0, onRemove, children }) {
  const [at, setAt] = useState(-1)
  if (!list.length && !busy && !children) return null
  return html`<div class=${'pics' + (cls && ' ' + cls)}>
    ${list.map((id, i) => html`<span class="pic" key=${id}><button type="button" aria-label=${`查看图片 ${i + 1}`} onClick=${() => setAt(i)}><img src=${D.images[id]} alt="" draggable=${false} /></button>
      ${onRemove && html`<button type="button" class="pic-x" aria-label=${`移除图片 ${i + 1}`} onClick=${() => onRemove(id)}><${Icon} n="x" /></button>`}</span>`)}
    ${Array.from({ length: busy }, (_, i) => html`<span class="pic wait" key=${'w' + i}></span>`)}
    ${children}
    ${at >= 0 && html`<${Portal}><${Viewer} list=${list} at=${at} onClose=${() => setAt(-1)} /><//>`}</div>`
}
/** 选择图片文件。粘贴之外的另一种添加方式 */
const PicButton = ({ cls, label, onFiles, children }) => {
  const ref = useRef()
  return html`<button type="button" class=${cls} aria-label=${label} title=${label} onClick=${() => ref.current.click()}><${Icon} n="image-plus" />${children}</button>
    <input ref=${ref} type="file" accept="image/*" multiple hidden onChange=${(e) => {
      onFiles([...e.target.files])
      e.target.value = ''
    }} />`
}
const Hit = ({ text, q }) => {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1
  return i < 0 ? text : html`${text.slice(0, i)}<mark>${text.slice(i, i + q.length)}</mark>${text.slice(i + q.length)}`
}

/* 浮层打开后焦点只落在容器上。Esc 和 Tab 始终作用于最上层，关闭后焦点回到触发处；
   触发处已消失时落到下一层浮层，保证键盘操作不中断。 */
const surfaces = []
document.addEventListener('keydown', (e) => {
  const top = surfaces.at(-1)
  if (!top || e.isComposing || (e.key !== 'Escape' && e.key !== 'Tab')) return
  if (e.key === 'Escape') return top.close.current()
  const f = [...top.el.querySelectorAll('button:not(:disabled),input,textarea,[tabindex="0"]')].filter((x) => x.offsetParent)
  const i = f.indexOf(document.activeElement)
  if (!f.length || i < 0 || (e.shiftKey ? i === 0 : i === f.length - 1)) e.preventDefault()
  if (f.length && (i < 0 || (e.shiftKey ? i === 0 : i === f.length - 1))) f.at(e.shiftKey ? -1 : 0).focus()
})
/** 注册浮层焦点栈并在关闭时按触发方式决定是否归还焦点 */
function useSurface(ref, onClose) {
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const back = document.activeElement
    const restoreBack = !!back && back !== document.body && typeof back.matches === 'function' && back.matches(':focus-visible')
    const me = { el: ref.current, close }
    surfaces.push(me)
    me.el.focus({ preventScroll: true })
    return () => {
      surfaces.splice(surfaces.indexOf(me), 1)
      const next = restoreBack && back.isConnected ? back : surfaces.length ? surfaces.at(-1).el : null
      if (next) next.focus({ preventScroll: true })
    }
  }, [])
}

const Modal = ({ title, sub, tools, cls = '', width = 460, onClose, onPaste, foot, children }) => {
  const ref = useRef()
  useSurface(ref, onClose)
  // 正在操作的按钮被移除后焦点会丢失，收回到弹窗，键盘和粘贴才能继续使用
  useLayoutEffect(() => {
    if (document.activeElement === document.body && surfaces.at(-1).el === ref.current) ref.current.focus({ preventScroll: true })
  })
  return html`<div class="layer"><div class="scrim" onClick=${onClose}></div>
    <div class="modal-wrap"><div class=${'modal' + (cls && ' ' + cls)} ref=${ref} tabindex="-1" role="dialog" aria-modal="true" aria-label=${title} style=${{ maxWidth: width + 'px' }} onPaste=${onPaste}>
      <div class="m-h"><h2>${title}${sub && html`<small class="trunc">${sub}</small>`}</h2>${tools}<button class="ib" aria-label="关闭" onClick=${onClose}><${Icon} n="x" /></button></div>
      <div class="m-b">${children}</div>
      ${foot && html`<div class="m-f">${foot}</div>`}
    </div></div></div>`
}

const Pop = ({ anchor, width, align = 'start', onClose, children, label }) => {
  const ref = useRef()
  const [pos, setPos] = useState({ left: 0, top: 0, opacity: 0 })
  useLayoutEffect(() => {
    const p = ref.current
    const r = p.closest('.ot').getBoundingClientRect()
    const w = p.offsetWidth
    const h = p.offsetHeight
    const x = align === 'end' ? anchor.right - r.left - w : anchor.left - r.left
    let y = anchor.bottom - r.top + 6
    if (y + h > r.height - 8) {
      const up = anchor.top - r.top - h - 6
      y = up >= 8 ? up : Math.max(8, r.height - h - 8)
    }
    setPos({ left: Math.min(Math.max(8, x), r.width - w - 8) + 'px', top: y + 'px', opacity: 1 })
  }, [anchor])
  useSurface(ref, onClose)
  const move = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const f = [...ref.current.querySelectorAll('.mi:not(:disabled)')]
    if (!f.length) return
    e.preventDefault()
    const i = f.indexOf(document.activeElement)
    const step = e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1
    f[(i + step + f.length) % f.length].focus()
  }
  const dismiss = (e) => {
    e.preventDefault()
    onClose()
  }
  return html`<div class="layer" style="z-index:30"><div class="scrim clear" onClick=${onClose} onContextMenu=${dismiss}></div>
    <div class="pop" ref=${ref} tabindex="-1" role="menu" aria-label=${label} style=${{ width: width ? width + 'px' : 'auto', ...pos }} onKeyDown=${move}>${children}</div></div>`
}

const MI = ({ icon, mark, children, sub, on, danger, disabled, onClick }) => html`<button type="button" class=${'mi' + (danger ? ' danger' : '')} role="menuitem" disabled=${disabled} onClick=${onClick}>
  ${mark}${icon && html`<${Icon} n=${icon} />`}<span class="trunc">${children}</span>
  ${sub ? html`<span class="sub num">${sub}</span>` : ''}${on && html`<span class="tick"><${Icon} n="check" s /></span>`}</button>`

/* 浮层挂到应用根节点，避免被滚动容器裁切 */
const Pass = ({ children }) => children
function Portal({ children }) {
  const host = useRef(null)
  if (!host.current) host.current = document.createElement('div')
  useLayoutEffect(() => {
    document.querySelector('.ot').append(host.current)
    return () => {
      render(null, host.current)
      host.current.remove()
    }
  }, [])
  useLayoutEffect(() => {
    render(html`<${Pass}>${children}<//>`, host.current)
  })
  return null
}

const rectOf = (e) => e.currentTarget.getBoundingClientRect()

/* 表单内的下拉选择 */
const Picker = ({ value, options, onChange, label, disabled }) => {
  const [a, setA] = useState(null)
  const cur = options.find((o) => o.id === value)
  return html`<button type="button" class="pick" disabled=${disabled} aria-haspopup="menu" aria-expanded=${!!a} aria-label=${label} onClick=${(e) => setA(rectOf(e))}>
      ${cur ? html`${cur.mark}${cur.icon && html`<${Icon} n=${cur.icon} s />`}<span class="trunc">${cur.name}</span>` : html`<span class="dim">请选择</span>`}<${Icon} n="chevron-down" s /></button>
    ${a && html`<${Portal}><${Pop} anchor=${a} width=${Math.round(a.width)} label=${label} onClose=${() => setA(null)}>
      ${options.map((o) => html`<${MI} icon=${o.icon} mark=${o.mark} sub=${o.sub} on=${o.id === value} disabled=${o.disabled} onClick=${() => {
        setA(null)
        onChange(o.id)
      }}>${o.name}<//>`)}<//><//>`}`
}

/* ---------- 选择项目 ---------- */
const recentProjects = () => [...new Set([...D.tasks].sort((a, b) => b.createdAt - a.createdAt).map((t) => t.projectId))]
/* 依次为名称开头、名称包含、文件夹名包含 */
const findProjects = (list, k) => {
  const rank = (p) => {
    const i = p.name.toLowerCase().indexOf(k)
    return i === 0 ? 0 : i > 0 ? 1 : p.dir.toLowerCase().includes(k) ? 2 : 3
  }
  return [0, 1, 2].flatMap((n) => list.filter((p) => rank(p) === n))
}
/* 项目超过这个数量时，把最近用过的单独列在前面 */
const LIMIT = 6
const Found = ({ s, k }) => {
  const i = k ? s.toLowerCase().indexOf(k) : -1
  return i < 0 ? s : html`${s.slice(0, i)}<mark>${s.slice(i, i + k.length)}</mark>${s.slice(i + k.length)}`
}
function ProjectList({ anchor, value, list, onPick, onClose }) {
  const ref = useRef()
  const box = useRef()
  const input = useRef()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(-1)
  const [more, setMore] = useState(false)
  const [pos, setPos] = useState({ opacity: 0 })
  const k = q.trim().toLowerCase()
  const recent = list.length > LIMIT && !k ? recentProjects().flatMap((id) => list.find((p) => p.id === id) ?? []).slice(0, 3) : []
  const rows = [...recent, ...(k ? findProjects(list, k) : list).filter((p) => !recent.includes(p))]
  useSurface(ref, onClose)
  // 始终贴着选择框展开，不遮住它。朝上展开时高度固定，输入时搜索框才不会移动
  useLayoutEffect(() => {
    const r = ref.current.closest('.ot').getBoundingClientRect()
    const w = Math.min(Math.max(anchor.width ?? 0, 360), r.width - 16)
    const h = Math.min(ref.current.offsetHeight, 368)
    const below = r.bottom - anchor.bottom - 14
    const above = anchor.top - r.top - 14
    const down = below >= Math.min(h, 260) || below >= above
    setPos({
      left: Math.min(Math.max(8, anchor.left - r.left), r.width - w - 8) + 'px',
      width: w + 'px',
      opacity: 1,
      ...(down ? { top: anchor.bottom - r.top + 6 + 'px', maxHeight: Math.min(368, below) + 'px' } : { bottom: r.bottom - anchor.top + 6 + 'px', height: Math.min(h, above) + 'px' })
    })
  }, [])
  const measure = () => {
    const b = box.current
    setMore(b.scrollTop + b.clientHeight < b.scrollHeight - 4)
  }
  useLayoutEffect(measure, [q, pos])
  const search = (s) => {
    setQ(s)
    setAt(s.trim() ? 0 : -1)
    box.current.scrollTop = 0
  }
  const key = (e) => {
    if (e.isComposing || e.target.tagName === 'BUTTON') return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) {
      e.preventDefault()
      if (!rows.length) return
      const i = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length
      setAt(i)
      box.current.querySelectorAll('.mi')[i].scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (rows[at]) onPick(rows[at].id)
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) input.current.focus()
  }
  const row = (p, i) => html`<button key=${p.id} id=${'proj-' + i} type="button" class=${'mi' + (i === at ? ' on' : '')} role="option" aria-selected=${p.id === value} tabindex="-1" onMouseMove=${() => i !== at && setAt(i)} onClick=${() => onPick(p.id)}>
    <${Icon} n="folder" /><span class="nm"><${Found} s=${p.name} k=${k} /></span><span class="dir trunc">${p.dir && p.dir !== p.name && html`<${Found} s=${p.dir} k=${p.name.toLowerCase().includes(k) ? '' : k} />`}</span><span class="tick">${p.id === value && html`<${Icon} n="check" s />`}</span></button>`
  const active = at < 0 ? undefined : 'proj-' + at
  const clear = () => {
    search('')
    input.current.focus()
  }
  return html`<div class="layer" style="z-index:30"><div class="scrim clear" onClick=${onClose}></div>
    <div class="pop proj" ref=${ref} tabindex="-1" role="dialog" aria-label="选择项目" aria-activedescendant=${active} style=${pos} onKeyDown=${key}>
      <div class="psearch"><${Icon} n="search" /><input ref=${input} placeholder="搜索项目或文件夹名" aria-label="搜索项目" aria-activedescendant=${active} value=${q} onInput=${(e) => search(e.target.value)} />
        ${q && html`<span class="num">${rows.length} 个</span><button type="button" class="ib sm" aria-label="清空" onClick=${clear}><${Icon} n="x" s /></button>`}</div>
      <div class=${'plist' + (more ? ' more' : '')} ref=${box} role="listbox" aria-label="项目" onScroll=${measure}>
        ${recent.length > 0 && html`<div class="mh">最近使用</div>`}${recent.map(row)}${recent.length > 0 && html`<div class="mh">全部项目</div>`}
        ${rows.slice(recent.length).map((p, i) => row(p, i + recent.length))}
        ${!rows.length && html`<div class="pnone">没有找到「${q.trim()}」<span>可以换个关键词，或先在 Orca 中添加这个项目</span></div>`}
      </div></div></div>`
}
/** 选择项目，可按名称或文件夹名搜索 */
function ProjectPicker({ value, onChange, disabled }) {
  const [a, setA] = useState(null)
  const cur = D.projects.find((p) => p.id === value)
  return html`<button type="button" class="pick" disabled=${disabled} aria-haspopup="dialog" aria-expanded=${!!a} aria-label="项目" onClick=${(e) => setA(rectOf(e))}><${Icon} n="folder" s /><span class="trunc">${cur.name}</span><${Icon} n="chevron-down" s /></button>
    ${a && html`<${Portal}><${ProjectList} anchor=${a} value=${value} list=${D.projects} onClose=${() => setA(null)} onPick=${(id) => {
    setA(null)
    onChange(id)
  }} /><//>`}`
}

window.OT = {
  params, FROZEN, now, DAY, STATUS, STATUS_IDS, PRIORITY, REASON, FEED_ICON, pad, code, dayKey, keyDay, addDays, monday, md, range, hm, clock, span, ago,
  Icon, Status, Chip, Prio, AgentMark, Spark, Elapsed, Check, Hit, useSurface, Modal, Pop, MI, Portal, Picker, ProjectPicker, rectOf, PIC_MAX, pasted, upload, Pics, PicButton
}
})()
