import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { codexDefault, withModelArg, withModels } from '../src/worker/models.ts'
import { badModel, errorLine } from '../src/worker/screen.ts'
import { setup, wait } from './helpers.ts'

test('默认模型不在可用列表时给出标记', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'codex-'))
  await writeFile(path.join(home, 'config.toml'), 'model = "gpt-x"\n[profiles.a]\nmodel = "gpt-y"\n')
  assert.equal(codexDefault('[a]\nmodel = "x"'), undefined)
  const ask = async (agent: string) =>
    agent === 'antigravity'
      ? {
          models: [
            {
              id: 'gemini-4-neon',
              label: 'Gemini 4 Neon',
              efforts: [
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'bad;rm', label: '注入' }
              ],
              defaultEffort: 'medium'
            },
            { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' }
          ]
        }
      : { models: [{ id: 'gpt-y', label: 'GPT-Y' }, { id: 'bad id; rm', label: '注入' }] }
  const [a, b, c] = await withModels(
    [
      { id: 'codex', name: 'Codex', installed: true },
      { id: 'gemini', name: 'Gemini', installed: true },
      { id: 'antigravity', name: 'Antigravity', installed: true }
    ],
    ask,
    home
  )
  assert.deepEqual(a!.models, [{ id: 'gpt-y', name: 'GPT-Y' }])
  assert.equal(a!.badDefault, 'gpt-x')
  assert.equal(b!.models, undefined)
  assert.deepEqual(c!.models, [
    {
      id: 'gemini-4-neon',
      name: 'Gemini 4 Neon',
      efforts: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' }
      ],
      defaultEffort: 'medium'
    },
    { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' }
  ])
})
test('模型参数只加一次，拒绝异常名称', () => {
  assert.equal(withModelArg('codex -x', 'gpt-y'), 'codex -x --model gpt-y')
  assert.equal(withModelArg('codex --model a', 'gpt-y'), 'codex --model a')
  assert.equal(withModelArg('codex', 'a; rm -rf'), 'codex')
})
test('只为看板启动的会话指定模型', async () => {
  const x = await setup()
  let cmd: string | undefined
  x.world.onLaunch = () => {
    cmd = x.s.launchCommand({ agent: 'claude', workspaceId: 'w1', command: 'claude' })
  }
  await x.s.save(x.input({ run: true, model: 'opus' }))
  assert.equal(cmd, 'claude --model opus')
  assert.equal(x.s.launchCommand({ agent: 'claude', workspaceId: 'w1', command: 'claude' }), undefined, '用户自己启动的会话不受影响')
  // 新建工作树时还不知道工作区
  x.world.onLaunch = () => {
    cmd = x.s.launchCommand({ agent: 'claude', workspaceId: 'new-one', command: 'claude' })
  }
  await x.s.save(x.input({ run: true, model: 'sonnet', worktree: true }))
  assert.equal(cmd, 'claude --model sonnet')
})
test('提示词合成一行', async () => {
  const x = await setup()
  await x.s.save(x.input({ run: true, desc: '第一段\n\n- 甲\r\n- 乙' }))
  const p = x.calls.find((c) => c[0] === 'agent.launch')![1].prompt as string
  assert.ok(!/[\r\n]/.test(p))
  assert.match(p, /第一段 ⏎ - 甲 ⏎ - 乙 ⏎ 验收标准/)
})
test('Codex 报错时显示原话和处理办法', async () => {
  const lines = ['› 任务', "■ The 'gpt-x' model is not supported when using Codex with", '  a ChatGPT account.', '', '› Ask Codex']
  assert.equal(errorLine(lines), "The 'gpt-x' model is not supported when using Codex with a ChatGPT account.")
  assert.ok(badModel(errorLine(lines)))
  assert.equal(errorLine([...lines, '• 好了']), '')
  const x = await setup()
  const { id, term } = await x.working()
  x.world.screen = lines
  x.status(term, 'done')
  await wait(30)
  assert.equal(x.task(id).reason, 'failed')
  assert.match(x.task(id).run!.ask!, /默认模型 不可用[^]*not supported/)
})
