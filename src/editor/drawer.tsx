// 任务归档抽屉
import { useRef, useState } from 'preact/hooks'
import type { TaskView } from '../shared/types.ts'
import { code, dayKey, md } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Icon, useSurface } from './base.tsx'
import { db, projectName } from './env.ts'
import { has } from './views.tsx'

/** 展示已归档任务列表并支持搜索、打开会话或恢复到看板 */
export function Archive({ list, x }: { list: TaskView[]; x: Actions }) {
  const ref = useRef<HTMLElement>(null)
  useSurface(ref, x.close)
  const [q, setQ] = useState('')
  const days = db.settings.autoArchiveDays
  const doneAt = (t: TaskView) => t.doneAt ?? t.updatedAt
  const items = list.filter((t) => has(t, q)).sort((a, b) => dayKey(doneAt(b)).localeCompare(dayKey(doneAt(a))) || doneAt(b) - doneAt(a))
  const groups = [...new Set(items.map((t) => dayKey(doneAt(t))))]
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
          <div class="note">
            <div class="grow">
              自动归档<span>{days ? `完成 ${days} 天后移入归档` : '已关闭'}</span>
            </div>
            <button class="btn sm" onClick={() => x.modal({ type: 'policy' })}>
              设置
            </button>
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
