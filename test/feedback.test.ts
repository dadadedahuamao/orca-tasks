import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categories, issueDraft } from '../src/editor/feedback.ts'

test('三类反馈都预填同一仓库，仅传递带前缀的标题与正文', () => {
  for (const [i, name] of ['报告问题', '功能建议', '使用咨询'].entries()) {
    const draft = issueDraft(categories[i], '  中文 + & #  ', ' 多行\n?x=1&y=2 🚀 ', '1.2.3')
    const url = new URL(draft.url!)
    assert.equal(url.origin + url.pathname, 'https://github.com/dadadedahuamao/orca-tasks/issues/new')
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      title: '[' + name + '] 中文 + & #',
      body: '多行\n?x=1&y=2 🚀\n\n---\n任务看板 v1.2.3'
    })
  }
})

test('关闭版本开关时不附加版本，长文仍保留完整可复制内容', () => {
  const body = '测试'.repeat(500)
  const draft = issueDraft(categories[2], '如何使用', body)
  assert.equal(draft.url, null)
  assert.equal(draft.markdown, '# [使用咨询] 如何使用\n\n' + body)
})
