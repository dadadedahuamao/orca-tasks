import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPromptProjects,
  filterPromptProjects,
  formatProjectLabel
} from '../src/editor/prompt.ts'
import { buildPromptText, FIXED_RULE } from '../src/shared/prompt.ts'

test('提示词拼接遵循精简模板并按需附带图片数量', () => {
  const plain = buildPromptText({
    projectName: '当前会话项目',
    projectPath: '',
    status: '执行中',
    request: '图中 34 个接口各建一单，分析生产环境参数差异并给出处理方案。',
    imageCount: 0
  })
  assert.equal(
    plain,
    `${FIXED_RULE}\n项目：当前会话项目 · 默认状态：执行中（立即执行，run=true）\n\n需求：图中 34 个接口各建一单，分析生产环境参数差异并给出处理方案。`
  )

  const withPhotos = buildPromptText({
    projectName: 'Orca Tasks',
    projectPath: 'E:\\Project\\github\\orca-tasks\\',
    status: '待执行',
    request: '  修复分页问题  ',
    imageCount: 2
  })
  assert.equal(
    withPhotos,
    `${FIXED_RULE}\n项目：E:/Project/github/orca-tasks · 默认状态：待执行（仅保存，run=false） · 请先读取全部 2 张图片\n\n需求：修复分页问题`
  )
})

test('项目列表支持重名目录消歧、最近使用与关键词搜索', () => {
  const { options, recentIds } = buildPromptProjects(
    [
      { id: 'p1', name: 'Orca Tasks' },
      { id: 'p2', name: 'Orca Tasks' },
      { id: 'p3', name: '订单中心' },
      { id: 'p4', name: '数据看板' }
    ],
    [
      { projectId: 'p1', path: 'E:\\Project\\github\\orca-tasks' },
      { projectId: 'p2', path: 'D:/Archive/orca-tasks' },
      { projectId: 'p3', path: 'E:/Project/shop/orders' },
      { projectId: 'p4', path: 'E:/Project/analytics/dashboard' }
    ],
    ['p2']
  )
  assert.deepEqual(options.map((p) => p.id), ['p1', 'p2', 'p3', 'p4'])
  assert.deepEqual(recentIds, ['p2', 'p1', 'p3'])
  assert.equal(formatProjectLabel(options[0]!, options), 'Orca Tasks · github')
  assert.equal(formatProjectLabel(options[1]!, options), 'Orca Tasks · Archive')
  assert.equal(formatProjectLabel(options[2]!, options), '订单中心')

  const initial = filterPromptProjects(options, recentIds, '', false)
  assert.deepEqual(
    initial.map((x) => x.id),
    ['p2', 'p1', 'p3']
  )

  const all = filterPromptProjects(options, recentIds, '', true)
  assert.deepEqual(
    all.map((x) => x.id),
    ['p1', 'p2', 'p3', 'p4']
  )

  const matched = filterPromptProjects(options, recentIds, 'archive\\orca', false)
  assert.deepEqual(
    matched.map((x) => x.id),
    ['p2']
  )
})

test('项目有多个工作区时展示当前工作区路径', () => {
  const { options } = buildPromptProjects(
    [{ id: 'p1', name: '项目' }],
    [{ id: 'a', projectId: 'p1', path: '/main' }, { id: 'b', projectId: 'p1', path: '/feature' }],
    [], 'b'
  )
  assert.equal(options[0]?.path, '/feature')
})
