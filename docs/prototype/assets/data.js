// 演示数据。时间固定在 2026-01-16 16:18，截图与比对结果可复现。
;(() => {
  const at = (d, h, m, s = 0) => new Date(2026, 0, d, h, m, s).getTime()
  const day = (d) => `2026-01-${String(d).padStart(2, '0')}`
  const projects = [
    { id: 'platform', name: '星海商城', dir: 'star-platform' },
    { id: 'pipeline', name: '订单服务', dir: 'star-pipeline' },
    { id: 'ops', name: '运营中心', dir: 'star-ops' },
    { id: 'kb', name: '帮助中心', dir: 'star-kb' }
  ]
  const workspaces = [
    { id: 'w1', projectId: 'platform', name: '主工作树', branch: 'main', path: 'D:\\work\\star-platform' },
    { id: 'w2', projectId: 'pipeline', name: '主工作树', branch: 'main', path: 'D:\\work\\star-pipeline' },
    { id: 'w3', projectId: 'ops', name: '日志查询优化', branch: 'feat/agent-log', path: 'D:\\work\\star-ops-agent-log' },
    { id: 'w4', projectId: 'ops', name: '主工作树', branch: 'main', path: 'D:\\work\\star-ops' },
    { id: 'w5', projectId: 'pipeline', name: '分页修复', branch: 'fix/order-page', path: 'D:\\work\\star-pipeline-order-page' },
    { id: 'w6', projectId: 'platform', name: '缓存重构', branch: 'refactor/cache', path: 'D:\\work\\star-platform-cache' },
    { id: 'w7', projectId: 'kb', name: '主工作树', branch: 'main', path: 'D:\\work\\star-kb' }
  ]
  // 项目很多时的选择效果
  if (['37', '38'].includes(new URLSearchParams(window.SCENE ?? location.search).get('s')))
    [['星海工具集', 'star-tools'], ['星海监控台', 'star-monitor'], ['订单中心', 'order-center'], ['数据看板', 'data-board'], ['移动端', 'mobile-app'], ['公共组件', 'common-ui'], ['官网', 'website'], ['部署脚本', 'deploy'], ['图像处理', 'image-tools'], ['笔记服务', 'notes-api']].forEach(([name, dir]) => {
      projects.push({ id: dir, name, dir })
      workspaces.push({ id: 'w-' + dir, projectId: dir, name: '主工作树', branch: 'main', path: 'D:\\work\\' + dir })
    })
  const agents = [
    {
      id: 'codex',
      name: 'Codex',
      installed: true,
      models: [
        { id: 'gpt-5.4', name: 'GPT-5.4', defaultEffort: 'high', efforts: [{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' }, { value: 'xhigh', label: '超高' }] },
        { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', defaultEffort: 'medium', efforts: [{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' }] }
      ]
    },
    {
      id: 'claude',
      name: 'Claude Code',
      installed: true,
      models: [
        { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', defaultEffort: 'medium', efforts: [{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' }] },
        { id: 'claude-opus-4-6', name: 'Claude Opus 4.6', defaultEffort: 'high', efforts: [{ value: 'medium', label: '中' }, { value: 'high', label: '高' }] }
      ]
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      installed: true,
      models: [
        { id: 'gemini-4-neon', name: 'Gemini 4 Neon', defaultEffort: 'high', efforts: [{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' }] },
        { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', defaultEffort: 'medium', efforts: [{ value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' }] }
      ]
    }
  ]
  // 示例截图，用矢量图代替真实图片
  const shot = (body, w = 640, h = 400) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif">${body}</svg>`)
  const rows = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('')
  const images = {
    'log-list.png': shot(`<rect width="640" height="400" fill="#fff"/><rect width="640" height="52" fill="#f3f5fb"/><rect x="24" y="18" width="120" height="16" rx="4" fill="#3355d1"/><rect x="452" y="14" width="164" height="24" rx="6" fill="#fff" stroke="#cdd8f8"/>${rows(7, (i) => `<circle cx="36" cy="${84 + i * 44}" r="6" fill="${['#35a06f', '#35a06f', '#e0921b', '#35a06f', '#c0392f', '#35a06f', '#35a06f'][i]}"/><rect x="56" y="${78 + i * 44}" width="${[210, 260, 180, 240, 300, 200, 230][i]}" height="12" rx="4" fill="#c9ccd6"/><rect x="520" y="${78 + i * 44}" width="92" height="12" rx="4" fill="#e4e6ec"/><path d="M24 ${106 + i * 44}h592" stroke="#eef0f4"/>`)}`),
    'export-dialog.png': shot(`<rect width="640" height="400" fill="#dfe3ea"/><rect x="130" y="60" width="380" height="280" rx="16" fill="#fff"/><rect x="158" y="88" width="130" height="16" rx="4" fill="#33363d"/><rect x="158" y="128" width="324" height="36" rx="8" fill="#f5f6f8" stroke="#d9dce3"/><rect x="158" y="178" width="324" height="36" rx="8" fill="#f5f6f8" stroke="#d9dce3"/><rect x="172" y="140" width="140" height="11" rx="4" fill="#b9bdc8"/><rect x="172" y="190" width="100" height="11" rx="4" fill="#b9bdc8"/><rect x="390" y="280" width="92" height="34" rx="8" fill="#1d7a50"/>`),
    'csv-result.png': shot(`<rect width="640" height="400" fill="#fff"/><rect width="640" height="40" fill="#1d7a50"/><rect y="40" width="640" height="36" fill="#ebf6f0"/>${rows(9, (i) => `<path d="M0 ${76 + i * 36}h640" stroke="#d5e6dc"/><rect x="20" y="${52 + i * 36}" width="${90 + (i * 37) % 60}" height="11" rx="3" fill="#9fb5a9"/><rect x="236" y="${52 + i * 36}" width="${110 + (i * 53) % 70}" height="11" rx="3" fill="#c3d2ca"/><rect x="468" y="${52 + i * 36}" width="${70 + (i * 29) % 60}" height="11" rx="3" fill="#c3d2ca"/>`)}<path d="M216 40v360M448 40v360" stroke="#d5e6dc"/>`),
    'mobile.png': shot('<rect width="300" height="520" fill="#f3efe8"/><rect x="24" y="36" width="140" height="18" rx="5" fill="#4b4740"/><rect x="24" y="76" width="252" height="120" rx="14" fill="#e0921b" opacity=".75"/><rect x="24" y="212" width="252" height="76" rx="14" fill="#fff"/><rect x="24" y="302" width="252" height="76" rx="14" fill="#fff"/><rect x="24" y="392" width="252" height="76" rx="14" fill="#fff"/>', 300, 520)
  }
  const ac = (...a) => a.map((text) => ({ text, done: false }))
  const ok = (...a) => a.map((text) => ({ text, done: true }))
  const tasks = [
    {
      id: 't31', no: 31, title: '梳理本地启动步骤', status: 'todo', projectId: 'platform', workspaceId: 'w1', agent: 'codex', priority: 'normal',
      desc: '只读查看 README 和构建配置，整理本地启动步骤，不修改文件。',
      accept: ac('列出所需环境和配置文件路径', '标注需要人工确认的事项'),
      createdAt: at(16, 9, 12), updatedAt: at(16, 9, 12), start: day(16), due: day(17)
    },
    {
      id: 't34', no: 34, title: '补充接口文档', status: 'todo', projectId: 'pipeline', workspaceId: 'w2', agent: 'claude', priority: 'low',
      desc: '梳理最新接口参数和响应示例，补充缺失说明。',
      accept: ac('覆盖全部对外接口', '每个接口至少一个响应示例'),
      createdAt: at(16, 11, 40), updatedAt: at(16, 11, 40), start: day(15), due: day(18)
    },
    {
      id: 't28', no: 28, title: '优化智能体日志查询', status: 'running', projectId: 'ops', workspaceId: 'w3', agent: 'codex', priority: 'high',
      desc: '检查日志查询链路，优化分页性能并补充回归测试。', images: ['log-list.png', 'mobile.png'],
      accept: [{ text: '万级日志分页响应在 300 毫秒内', done: false, images: ['log-list.png'] }, { text: '补充按时间范围筛选的回归测试', done: false }],
      createdAt: at(13, 10, 5), updatedAt: at(16, 16, 17, 20), start: day(13), due: day(16),
      run: {
        startedAt: at(16, 16, 5, 23), now: '运行 pnpm test agent-log', spark: [1, 4, 6, 3, 5, 7, 4, 2, 6, 5, 3, 4],
        feed: [
          { at: at(16, 16, 17, 20), kind: 'run', text: '运行测试', detail: 'pnpm test agent-log' },
          { at: at(16, 16, 15, 2), kind: 'edit', text: '新增 1 个文件', detail: 'agent-log.test.ts' },
          { at: at(16, 16, 11, 24), kind: 'edit', text: '修改 2 个文件', detail: 'agent-log.ts、query.ts' },
          { at: at(16, 16, 6, 48), kind: 'read', text: '读取 8 个文件', detail: 'src/agent-log、src/query' },
          { at: at(16, 16, 5, 23), kind: 'start', text: '启动 Codex', detail: 'feat/agent-log' }
        ],
        files: [
          { path: 'src/agent-log/agent-log.ts', add: 54, del: 12 },
          { path: 'src/query/query.ts', add: 32, del: 4 },
          { path: 'src/agent-log/agent-log.test.ts', add: 17, del: 0 }
        ],
        messages: [
          { role: 'tool', kind: 'read', text: '读取 8 个文件' },
          { role: 'agent', text: '瓶颈在 `query.ts` 的深分页：越往后翻，扫描的记录越多。我改成按**时间和编号**定位，再补充按时间范围筛选的回归测试。' },
          { role: 'tool', kind: 'edit', text: '修改 3 次文件' },
          { role: 'tool', kind: 'run', text: '运行 1 条命令' },
          { role: 'agent', text: '12 个用例已经通过，剩下 2 个正在执行。' }
        ]
      }
    },
    {
      id: 't29', no: 29, title: '修复订单分页异常', status: 'running', projectId: 'pipeline', workspaceId: 'w5', agent: 'claude', priority: 'normal',
      desc: '修复翻页后仍显示第一页数据的问题。',
      accept: ac('翻页后数据与页码一致', '补充翻页回归用例'),
      createdAt: at(14, 15, 20), updatedAt: at(16, 16, 17, 2), start: day(14), due: day(16),
      run: {
        startedAt: at(16, 16, 12, 39), now: '修改 src/order/page.ts', spark: [0, 0, 0, 0, 0, 0, 0, 3, 5, 2, 6, 4],
        feed: [
          { at: at(16, 16, 17, 2), kind: 'edit', text: '修改 1 个文件', detail: 'src/order/page.ts' },
          { at: at(16, 16, 13, 30), kind: 'read', text: '读取 5 个文件', detail: 'src/order' },
          { at: at(16, 16, 12, 39), kind: 'start', text: '启动 Claude Code', detail: 'fix/order-page' }
        ],
        files: [{ path: 'src/order/page.ts', add: 9, del: 6 }],
        messages: [
          { role: 'tool', kind: 'read', text: '读取 5 个文件' },
          { role: 'agent', text: '切换筛选条件时没有重置页码，所以翻页后仍在请求第一页。正在修改 `page.ts`。' }
        ]
      }
    },
    {
      id: 't33', no: 33, title: '重构缓存模块', status: 'running', projectId: 'platform', workspaceId: 'w6', agent: 'codex', priority: 'normal',
      desc: '梳理缓存模块的读写逻辑，减少重复请求。',
      accept: ac('相同请求 5 秒内只发出一次', '保留现有对外接口'),
      createdAt: at(14, 9, 30), updatedAt: at(16, 16, 16, 41), start: day(14), due: day(17),
      run: {
        startedAt: at(16, 15, 59, 56), now: '读取 src/cache 等 6 个文件', spark: [3, 2, 5, 6, 1, 0, 2, 4, 3, 1, 5, 2],
        feed: [
          { at: at(16, 16, 16, 41), kind: 'read', text: '读取 6 个文件', detail: 'src/cache' },
          { at: at(16, 15, 59, 56), kind: 'start', text: '启动 Codex', detail: 'refactor/cache' }
        ],
        files: [],
        messages: [
          { role: 'agent', text: '先梳理缓存的读写入口，找出重复请求来自哪里。' },
          { role: 'tool', kind: 'read', text: '读取 6 个文件' }
        ]
      }
    },
    {
      id: 't30', no: 30, title: '确认数据迁移方案', status: 'pending', reason: 'question', projectId: 'ops', workspaceId: 'w4', agent: 'claude', priority: 'normal',
      desc: '对照迁移方案，核对影响范围及回滚步骤。',
      accept: ac('列出受影响的表和字段', '给出可执行的回滚步骤'),
      createdAt: at(15, 14, 0), updatedAt: at(16, 16, 2), start: day(15), due: day(16),
      run: {
        startedAt: at(16, 15, 41), endedAt: at(16, 16, 2), spark: [2, 4, 5, 3, 1, 0, 0, 0, 0, 0, 0, 0],
        ask: '是否先在测试环境验证迁移方案？确认后仅生成验证清单，不执行数据库变更。',
        feed: [
          { at: at(16, 16, 2), kind: 'ask', text: '等你确认', detail: '迁移方案验证范围' },
          { at: at(16, 15, 55), kind: 'edit', text: '新增 1 个文件', detail: 'docs/migration-plan.md' },
          { at: at(16, 15, 43), kind: 'read', text: '读取 11 个文件', detail: 'db/migrations、src/model' },
          { at: at(16, 15, 41), kind: 'start', text: '启动 Claude Code', detail: 'main' }
        ],
        files: [{ path: 'docs/migration-plan.md', add: 86, del: 0 }],
        messages: [
          { role: 'tool', kind: 'read', text: '读取 11 个文件' },
          { role: 'agent', text: '方案初稿写在 `docs/migration-plan.md`：\n- 先核对字段映射和历史数据量，再分批验证\n- 保留旧字段，核对通过后另行安排清理' },
          { role: 'tool', kind: 'edit', text: '修改 1 次文件' },
          { role: 'agent', text: '是否先在测试环境验证迁移方案？确认后仅生成验证清单，不执行数据库变更。' }
        ]
      }
    },
    {
      id: 't27', no: 27, title: '更新部署文档', status: 'done', projectId: 'platform', workspaceId: 'w1', agent: 'codex', priority: 'normal',
      desc: '更新部署文档中的环境要求和启动命令。',
      accept: ok('环境要求与实际一致', '启动命令可直接执行'),
      createdAt: at(12, 10, 0), updatedAt: at(16, 14, 27), doneAt: at(16, 14, 27), start: day(12), due: day(13),
      run: {
        startedAt: at(16, 14, 2), endedAt: at(16, 14, 21), spark: [2, 3, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0],
        result: '已补充环境依赖、配置示例和部署命令。',
        feed: [
          { at: at(16, 14, 27), kind: 'done', text: '验收通过' },
          { at: at(16, 14, 12), kind: 'edit', text: '修改 1 个文件', detail: 'docs/deploy.md' },
          { at: at(16, 14, 2), kind: 'start', text: '启动 Codex', detail: 'main' }
        ],
        files: [{ path: 'docs/deploy.md', add: 41, del: 18 }],
        messages: [
          { role: 'agent', text: '对照构建配置核对了一遍，文档里缺少 Node 版本和两个环境变量。' },
          { role: 'tool', kind: 'edit', text: '修改 1 次文件' },
          { role: 'agent', text: '已补充环境依赖、配置示例和部署命令。' }
        ]
      }
    },
    {
      id: 't32', no: 32, title: '完善参数校验', status: 'done', projectId: 'pipeline', workspaceId: 'w2', agent: 'claude', priority: 'normal',
      desc: '检查必填项与边界值，统一错误提示。',
      accept: ok('必填项缺失时给出字段名', '边界值有对应用例'),
      createdAt: at(12, 16, 0), updatedAt: at(16, 16, 3), doneAt: at(16, 16, 3), start: day(12), due: day(15),
      run: {
        startedAt: at(16, 15, 20), endedAt: at(16, 15, 58), spark: [1, 2, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0],
        result: '已补充必填字段校验并验证边界值。',
        feed: [
          { at: at(16, 16, 3), kind: 'done', text: '验收通过' },
          { at: at(16, 15, 47), kind: 'edit', text: '修改 2 个文件', detail: 'validation.ts、validation.test.ts' },
          { at: at(16, 15, 20), kind: 'start', text: '启动 Claude Code', detail: 'main' }
        ],
        files: [
          { path: 'src/validation.ts', add: 63, del: 21 },
          { path: 'src/validation.test.ts', add: 48, del: 0 }
        ],
        messages: [
          { role: 'agent', text: '错误提示分散在三处，我先合并到 `validation.ts`，再补充边界值用例。' },
          { role: 'tool', kind: 'edit', text: '修改 2 次文件' },
          { role: 'agent', text: '已补充必填字段校验并验证边界值。' }
        ]
      }
    }
  ]
  const old = (no, title, projectId, workspaceId, agent, d, h, m) => ({
    id: 't' + no, no, title, status: 'done', projectId, workspaceId, agent, priority: 'normal', desc: '', accept: [],
    createdAt: at(d - 2, 9, 0), updatedAt: at(d, h, m), doneAt: at(d, h, m), archivedAt: at(d + 7, 0, 0),
    run: { startedAt: at(d, h - 1, m), endedAt: at(d, h, m), spark: [], feed: [], files: [], messages: [], result: '' }
  })
  const archive = [
    old(23, '补充登录接口测试', 'platform', 'w1', 'claude', 9, 17, 20),
    old(22, '修复工作区路径识别', 'pipeline', 'w2', 'codex', 9, 11, 5),
    old(21, '梳理发布说明', 'ops', 'w4', 'claude', 8, 16, 48)
  ]
  window.DEMO = { now: at(16, 16, 18), projects, workspaces, agents, images, tasks: [...tasks, ...archive], settings: { autoArchiveDays: 7 } }
})()
