import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { memory, setup, wait } from './helpers.ts'
import { chatApi } from '../src/worker/chat.ts'

const roots: string[] = []
after(() => Promise.all(roots.map((r) => rm(r, { recursive: true, force: true }))))
const THUMB = 'data:image/webp;base64,AAAA'
const start = async (opt: Parameters<typeof setup>[0] = {}) => {
  const imageRoot = await mkdtemp(path.join(os.tmpdir(), 'task-images-'))
  roots.push(imageRoot)
  const w = await setup({ ...opt, imageRoot })
  const add = async (bytes = Buffer.from('image')) => {
    const id = await w.s.images.put({ key: Math.random().toString(36), i: 0, n: 1, data: THUMB + '\n' + bytes.toString('base64'), type: 'image/png' })
    return id!
  }
  const files = () => readdir(path.join(imageRoot, w.store.scope)).catch(() => [] as string[])
  return { ...w, imageRoot, add, files }
}

test('截图建单把所有上传文件按顺序交给同一个会话并明确立即执行', async () => {
  const calls: string[][] = []
  const chat = chatApi(async (args) => {
    calls.push(args)
    return { outcome: { kind: 'structured', sessionId: 's' }, prompt: { outcome: 'journaled' } } as never
  })
  const { s, add } = await start({ chat })
  const images = [await add(), await add()]
  await s.startPrompt({ projectId: 'p1', workspaceId: 'w1', request: '', status: '执行中', images })
  assert.equal(calls.length, 1)
  const args = calls[0]!
  const prompt = args[args.indexOf('--prompt') + 1]!
  assert.match(prompt, /2 张图片/)
  assert.match(prompt, /run=true/)
  const first = prompt.indexOf(s.images.file(images[0]!))
  assert.ok(first >= 0 && prompt.indexOf(s.images.file(images[1]!)) > first)
})

test('图片分段上传后能完整取回', async () => {
  const { s } = await start()
  const src = Buffer.from(Array.from({ length: 100_000 }, (_, i) => i % 251))
  const text = THUMB + '\n' + src.toString('base64')
  const n = Math.ceil(text.length / 44e3)
  let id: string | null = null
  for (let i = 0; i < n; i++) {
    assert.equal(id, null)
    id = await s.images.put({ key: 'a', i, n, data: text.slice(i * 44e3, (i + 1) * 44e3), type: 'image/png' })
  }
  assert.match(id!, /\.png$/)
  assert.equal(await s.images.thumb(id!), THUMB)
  let back = ''
  for (let i = 0, all = 1; i < all; i++) {
    const p = (await s.images.read(id!, i))!
    all = p.n
    back += p.data
  }
  assert.ok(Buffer.from(back, 'base64').equals(src))
})

test('拒绝不支持的格式、乱序的分段和不合法的编号', async () => {
  const { s } = await start()
  const part = { key: 'a', i: 0, n: 2, data: THUMB + '\nAAAA', type: 'image/png' }
  await assert.rejects(s.images.put({ ...part, type: 'image/svg+xml' }), { code: 'invalid_params' })
  await assert.rejects(s.images.put({ ...part, i: 1 }), { code: 'invalid_params' })
  await assert.rejects(s.images.put({ ...part, n: 999 }), { code: 'invalid_params' })
  await assert.rejects(s.images.put({ ...part, n: 1, data: 'javascript:1\nAAAA' }), { code: 'invalid_params' })
  for (const id of ['../a.png', 'a-b.png/../../x', 'C:\\a.png', '']) assert.throws(() => s.images.file(id), { code: 'invalid_params' })
  assert.equal(await s.images.thumb('aaa-bbb.png'), null)
  assert.equal(await s.images.read('aaa-bbb.png', 0), null)
})

test('任务说明附上图片路径，勾选验收标准后图片仍在', async () => {
  const { s, add, input, task } = await start()
  const [a, b, c] = [await add(), await add(), await add()]
  const { task: t } = await s.save(input({ images: [a, '../x.png', a], accept: [{ text: '和设计稿一致', done: false, images: [b] }, { text: ' ', done: false, images: [c] }, { text: '', done: false }] }))
  assert.deepEqual(t.images, [a])
  assert.deepEqual(t.accept.map((x) => [x.text, x.images]), [['和设计稿一致', [b]], ['与图片一致', [c]]])
  const brief = s.brief(task(t.id))
  for (const id of [a, b, c]) assert.ok(brief.includes(s.images.file(id)))
  assert.match(brief, /1\. 和设计稿一致\n {3}- 图片：/)
  assert.match(brief, /逐张打开查看/)
  s.patch(t.id, { accept: t.accept.map((x) => ({ ...x, done: true })) })
  assert.deepEqual(task(t.id).accept[0], { text: '和设计稿一致', done: true, images: [b] })
})

test('远程工作区只说明有图片，不给本机路径', async () => {
  const { s, add, input, world, calls } = await start()
  const a = await add()
  world.workspaces.push({ id: 'w9', projectId: 'p1', name: 'remote', branch: 'main', path: '/srv/app', hostId: 'ssh:1' })
  const { task: t } = await s.save(input({ workspaceId: 'w9', images: [a] }))
  await s.run(t.id, 'here', false)
  const { prompt } = calls.find(([m]) => m === 'agent.launch')![1]
  assert.ok(!prompt.includes(a))
  assert.match(prompt, /还有 1 张图片/)
})

test('删除任务时清掉图片，复制的任务和未提交的表单仍在使用的保留', async () => {
  const { s, add, input, files } = await start()
  const [own, shared, draft] = [await add(), await add(), await add()]
  const { task: t } = await s.save(input({ images: [own, shared, draft] }))
  await s.save(input({ accept: [{ text: '同一张图', done: false, images: [shared] }] }))
  s.ui = { modal: { type: 'new', init: { line: { text: '', done: false, images: [draft] } } } }
  s.delete(t.id)
  await wait(60)
  assert.deepEqual((await files()).sort(), [shared, shared + '.thumb', draft, draft + '.thumb'].sort())
})

test('定时清理只删除放置超过一天、没有使用的图片', async () => {
  const { s, add, input, files } = await start()
  const [used, old, fresh] = [await add(), await add(), await add()]
  await s.save(input({ images: [used] }))
  const past = new Date(Date.now() - 2 * 864e5)
  for (const id of [used, old]) await utimes(s.images.file(id), past, past)
  await s.cleanImages()
  assert.deepEqual((await files()).sort(), [used, used + '.thumb', fresh, fresh + '.thumb'].sort())
})

test('图片目录名随数据保存，重启后不变', async () => {
  const kv = memory()
  const a = await start({ kv })
  await a.store.flush()
  const b = await start({ kv })
  assert.equal(b.store.scope, a.store.scope)
  assert.match(b.store.scope, /^[a-z0-9]+$/)
})
