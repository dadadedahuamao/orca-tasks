// 任务归档抽屉
import { useRef, useState } from 'preact/hooks'
import type { TaskView } from '../shared/types.ts'
import { code, dayKey, md } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Icon, useSurface } from './base.tsx'
import { db, projectName } from './env.ts'
import { has } from './views.tsx'

/** 展示任务归档抽屉，支持搜索、切换同步归档会话开关、打开会话或恢复到看板 */
export function Archive({ list, x }: { list: TaskView[]; x: Actions }) {
  const ref = useRef<HTMLElement>(null)
  useSurface(ref, x.close)
  const [q, setQ] = useState('')
  const days = db.settings.autoArchiveDays
  const syncChat = db.settings.archiveChatWithTask !== false
  const doneAt = (t: TaskView) => t.doneAt ?? t.updatedAt
  const items = list.filter((t) => has(t, q)).sort((a, b) => dayKey(doneAt(b)).localeCompare(dayKey(doneAt(a))) || doneAt(b) - doneAt(a))
  const groups = [...new Set(items.map((t) => dayKey(doneAt(t))))]
  /** 切换同步归档会话开关并即时保存 */
  const toggleSyncChat = () => {
    const next = !syncChat
    x.policy({ archiveChatWithTask: next }, { close: false, toast: next ? '已开启「同步归档会话」' : '已关闭「同步归档会话」' })
  }
  return (
    <div class="layer">
      <div class="scrim clear" onClick={x.close} />
      <aside class="drawer" ref={ref} tabIndex={-1} role="dialog" aria-label="任务归档">
        <div class="d-h">
          <h2 class="grow" style={{ fontSize: '15px', fontWeight: 600 }}>
            任务归档
          </h2>
          <button class="ib" aria-label="关闭" onClick={x.close}>
            <Icon n="x" />
          </button>
        </div>
        <div class="d-b">
          <div class="search" style={{ width: '100%' }}>
            <Icon n="search" />
            <input placeholder="搜索归档任务" aria-label="搜索归档任务" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          </div>
          <div class="note-card">
            <div class="note-row">
              <div class="grow">
                <div class="note-title">自动归档</div>
                <span class="note-sub">{days ? `完成 ${days} 天后移入归档` : '已关闭'}</span>
              </div>
              <button class="btn sm" onClick={() => x.modal({ type: 'policy' })}>
                设置
              </button>
            </div>
            <div class="note-row">
              <div class="grow">
                <div class="note-title">同步归档会话</div>
                <span class="note-sub">{syncChat ? '本机 Codex 会话和终端随任务归档或恢复，其他聊天暂不支持' : '仅归档或恢复任务，对应会话保持原状'}</span>
              </div>
              <button
                type="button"
                class="sw"
                role="switch"
                aria-checked={syncChat}
                aria-label="同步归档会话"
                disabled={x.busy}
                onClick={toggleSyncChat}
              >
                <span class="sw-knob" />
              </button>
            </div>
          </div>
          {groups.map((g) => (
            <div class="sec" key={g}>
              <div class="sec-h">{md(g)}完成</div>
              {items
                .filter((t) => dayKey(doneAt(t)) === g)
                .map((t) => (
                  <div class="arow" key={t.id}>
                    <button class="grow" onClick={() => (t.run?.hasSession || t.run?.hasTerminal ? x.terminal(t) : x.modal({ type: 'edit', id: t.id }))}>
                      <b class="trunc">{t.title}</b>
                      <span class="dim num">
                        {code(t)}，{projectName(t)}
                        {t.run?.archiving?.to ? ' · 会话待自动归档' : ''}
                      </span>
                    </button>
                    <button class="btn sm" onClick={() => x.modal({ type: 'restore', id: t.id })}>
                      <Icon n="archive-restore" />
                      恢复
                    </button>
                  </div>
                ))}
            </div>
          ))}
          {!items.length && (
            <div class="empty" style={{ marginTop: '16px' }}>
              {q ? '没有匹配的归档任务' : '还没有归档任务'}
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
