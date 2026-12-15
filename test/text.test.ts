import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { ago, clock, range, spark } from '../src/shared/util.ts'
import type { Run } from '../src/shared/types.ts'
import { addActivity, describe, editedFiles } from '../src/worker/activity.ts'
import * as git from '../src/worker/git.ts'
import { asksQuestion, cleanScreen, lastMessage } from '../src/worker/screen.ts'

test('终端文本去掉启动命令和边框', () => {
  const w = 40
  const lines = [
    'PS C:\\work> claude --plugin-dir C:\\a\\b\\'.padEnd(w, 'x'),
    'continued'.padEnd(w, 'y'),
    "--dangerously-skip-permissions",
    '╭──────────────╮',
    '● Read(src/a.ts)',
    '● 已完成：两处修改。',
    '  测试通过。',
    '╭──────────────╮',
    '│ >            │',
    '╰──────────────╯'
  ]
  assert.equal(cleanScreen(lines).split('\n')[0], '● Read(src/a.ts)')
  assert.equal(lastMessage(lines), '已完成：两处修改。\n测试通过。')
  assert.equal(lastMessage(['● Bash(npm test)']), '')
  assert.ok(asksQuestion('继续吗？') && !asksQuestion('好了。'))
})

test('工具调用翻译与合并', () => {
  assert.equal(describe('Bash', { command: 'npm  test' }, '').now, '运行 npm test')
  assert.equal(describe('mcp__db__query', {}, '').now, '使用 db query')
  assert.deepEqual(editedFiles('apply_patch', { command: '*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: b.ts\n' }, ''), ['src/a.ts', 'b.ts'])
  const run = { calls: [], feed: [] } as unknown as Run
  for (const f of ['a', 'b', 'a']) addActivity(run, describe('Read', { file_path: `/w/${f}.ts` }, '/w'), 6e4)
  assert.equal(run.feed.length, 1)
  assert.equal(run.feed[0]!.text, '读取 2 个文件')
  assert.equal(run.calls[0]![1], 3)
})

test('日期与用时', () => {
  assert.equal(range('2026-01-13', '2026-01-16'), '1 月 13 日至 16 日')
  assert.equal(range('2026-01-30', '2026-02-02'), '1 月 30 日至 2 月 2 日')
  assert.equal(clock(3723e3), '1:02:03')
  const n = new Date(2026, 0, 14, 10).getTime()
  assert.equal(ago(n - 3e5, n), '5 分钟前')
  assert.match(ago(n - 864e5, n), /^昨天/)
  assert.equal(spark([[Math.floor(n / 6e4), 4]], n).at(-1), 4)
})

test('Git 变更排除启动前的改动', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tc-'))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir })
  g('init', '-q')
  writeFileSync(path.join(dir, '说明.md'), 'a\nb\n')
  writeFileSync(path.join(dir, 'old.txt'), '1\n')
  g('add', '.')
  g('commit', '-qm', 'x')
  writeFileSync(path.join(dir, 'old.txt'), '1\n2\n')
  const base = await git.head(dir)
  const before = git.baselineOf((await git.changes(dir, base))!)
  writeFileSync(path.join(dir, '说明.md'), 'a\nc\nd\n')
  writeFileSync(path.join(dir, 'new.ts'), 'x\ny')
  const files = git.sinceBaseline((await git.changes(dir, base))!, before)
  assert.deepEqual(files, [{ path: '说明.md', add: 2, del: 1 }, { path: 'new.ts', add: 2, del: 0 }])
  assert.equal(await git.changes(os.tmpdir()), null)
})
test('识别末段里的提问', () => {
  assert.ok(asksQuestion('有两种做法。\n\n你想选哪一种？我只读查看了代码，没有修改文件。'))
  assert.ok(asksQuestion('要不要继续？'))
  assert.ok(!asksQuestion('为什么慢？因为扫描过多。\n\n已经改好，测试通过。'))
  assert.ok(!asksQuestion('已修复 `a?.b` 的判断，见 [说明](http://x/?a=1)。'))
})
