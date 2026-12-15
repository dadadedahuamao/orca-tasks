# Orca Tasks 开发方案

[项目首页](../README.md) · [设计说明](design.md) · [交互原型](prototype/Orca-Tasks.html)

目标是把原型做成能在 Orca 桌面端安装、每天可用的插件：创建任务、启动真实 Agent、看到它在做什么、在需要时介入，并在重启后继续。

本方案中标注「已实测」的结论，都在独立配置目录启动的 Orca 1.4.310（Windows 11，Host API 1.10）里验证过。

## 1. 交付范围

| 包含 | 不包含 |
| --- | --- |
| 原型中的 35 个界面，浅色、深色、窄窗口 | 多人协作、云端同步 |
| 通过 Orca 启动、恢复、停止 Agent | 自动合并代码、自动推送 |
| 实时动态、会话内容与回复、文件变更统计 | SSH 与 WSL 工作区的文件变更统计（Orca 暂不提供这些主机的工具事件） |
| 本机持久化、自动归档、重启恢复 | 在看板里代答选择题和授权请求 |

## 2. 宿主能力与取舍

| 需求 | 采用的能力 | 实测结论与处理 |
| --- | --- | --- |
| 主入口 | 左下角状态栏 `statusBarItems`，`alignment: "left"`，依次为「任务中心」「N 进行中」「N 待处理」 | 已实测。侧栏卡片是 Orca 保留字段，插件不能使用；放进项目列表会随项目折叠，固定后又会多出「已固定」分组，因此放在状态栏。「任务中心」始终显示，数量为零时只收起数量 |
| 承载标签页的项目 | 用命令行 `repo add --kind folder` 添加 `~/.orca/任务中心`，再用 `project.setHidden` 隐藏 | 已实测。隐藏后仍能打开看板，之前固定过的也不再显示，侧栏底部会计入「已隐藏的项目」。只在加入时隐藏一次，用户让它重新显示后不再改回 |
| 中间标签页 | `customEditors`，`filenames: ["任务看板"]` | 已实测。打开一个名为「任务看板」的占位文件，标签名即文件名 |
| 占位文件 | `~/.orca/任务中心/任务看板` | 已实测。任务中心不可用时，改为写入 `<工作区>/.orca/tasks/`，并用 `.gitignore` 忽略 |
| 启动聊天会话 | Orca 命令行 `agent launch --surface chat`；独立工作树用 `worktree create --agent --surface chat` | 已实测。后台接口只能启动终端，所以调用安装包自带的命令行。只有确定没有启动时才改用终端，避免出现两个 Agent |
| 读取与回复会话 | `agent read`、`agent send`，停止用 `agent send --now` | 已实测。停止是让 Agent 停下当前工作，会话保留 |
| 选择模型 | `agent models` | 已实测。配置里的默认模型不可用时提前提示 |
| 切到指定聊天标签 | 没有公开能力 | 已实测。会话直接显示在看板里；「在 Orca 中查看」只能打开工作区，独立工作树可准确到达，共用工作区时停在上次使用的标签 |
| 启动终端（备用） | `agent.launch`；独立工作树用 `workspace.create({ agent, prompt })` | 已实测。命令行不存在时仍返回终端 ID，必须自己判断是否启动成功。工作树重名由 Orca 自动处理 |
| 会话状态 | 事件 `agent.status.changed` | 已实测。启动后首先收到一次 `done`，不能当作完成 |
| 执行动态 | 钩子 `agent.tool.before`、`agent.tool.after` | 已实测。带工具名和参数，提问类工具带完整问题与选项 |
| 崩溃、关闭终端 | 轮询 `agents.list` | 已实测。这两种情况没有任何事件，只能主动对账 |
| 重启恢复 | `agents.list` 的 `sessionId`，`agent.resume` | 已实测。重启后终端 ID 全部改变，只有会话 ID 稳定 |
| 回复终端（备用） | `terminal.sendText` | 已实测。多行文本完整送达，回车单独发送 |
| 标签页切走 | 页面立即销毁 | 已实测。视图、筛选、打开的详情和草稿必须交给后台保存 |

页面运行在隔离框架中，没有网络，也没有文件系统。所有副作用只在后台（worker）执行，页面只发请求和接收推送。

## 3. 目录与构建

```
orca-plugin.json          插件清单，仓库根目录即插件根目录
dist/                     构建产物，提交到仓库，用户安装时不需要构建
src/shared/               类型、日期与文案工具，前后台共用
src/worker/               后台：存储、任务、会话跟踪、Git、打开看板
src/editor/               界面：Preact 组件，类名与原型一致
docs/prototype/assets/    样式、字体、图标的唯一来源，构建时复制到 dist
scripts/build.mjs         esbuild 打包
test/                     node --test 单元测试
types/                    Orca 随应用提供的类型声明
```

- 运行时依赖只有 Preact，打包进产物。开发依赖为 esbuild、TypeScript。
- 后台产物为 ESM 单文件，目标 Node 20；界面产物为 IIFE 单文件。
- 样式不复制第二份。原型和插件引用同一个 `tasks.css`，视觉改动同时生效。
- 命令：`npm run build`、`npm test`、`npm run check`（类型检查、测试、生成安装包）。

### 清单要点

- `execution: "trusted-worker"`，`pluginApi: 1`，`engines.orca: ">=1.4.310"`（Host API 1.10，`agents.list` 按工作区查询从这个版本开始）。
- 权限：`workspace:read`、`workspace:write`、`workspace:create`、`agent:read`、`agent:launch`、`terminal:read`、`terminal:send`、`storage:own`。不申请通知权限，Orca 自带 Agent 完成通知，重复弹出只会打扰。
- 命令 `open`，快捷键 `Mod+Alt+T`，三个状态栏条目都指向它。

## 4. 数据

```ts
type Status = 'todo' | 'running' | 'pending' | 'done'
type Reason = 'question' | 'permission' | 'start' | 'review' | 'failed' | 'stopped' | 'lost'

interface Task {
  id: string; no: number; title: string; desc: string
  accept: { text: string; done: boolean }[]
  projectId: string; projectName: string          // 名称冗余保存，项目移除后仍可显示
  workspaceId: string; branch: string; path: string
  agent: string; model?: string; priority: 'urgent' | 'high' | 'normal' | 'low'
  worktree: boolean; start?: string; due?: string // YYYY-MM-DD
  status: Status; reason?: Reason
  createdAt: number; updatedAt: number; doneAt?: number; archivedAt?: number
  run?: Run
}
interface Run {
  workspaceId: string; branch: string; path: string; local: boolean
  chat?: string; terminalId?: string; sessionId?: string  // chat 为聊天会话编号，没有时表示终端
  startedAt: number; endedAt?: number; seenWorking: boolean; confirmBy?: number
  now: string; calls: [minute: number, count: number][]
  feed: { at: number; kind: FeedKind; text: string; detail?: string }[]  // 最多 60 条
  files: { path: string; add: number; del: number }[] | null             // 最多 200 个
  base?: string; baseline?: Record<string, string>
  ask?: string; result?: string; term?: string                           // 输出快照最多 40 行
}
```

存储限制来自宿主：单值 256 KB、1024 个键、合计 5 MB。

| 键 | 内容 |
| --- | --- |
| `meta` | 数据版本、下一个编号、自动归档天数 |
| `task:<id>` | 看板上的一个任务 |
| `arc:<n>` | 归档任务分块，每块不超过 150 KB。归档时去掉终端快照，动态只留最近 12 条 |

- 写入串行。状态变化立即写，动态等高频变化每个任务 2 秒最多写一次，因为宿主每次写入都会落盘。
- 归档先写分块再删任务键，恢复相反。两步之间崩溃会留下两份，加载时保留 `updatedAt` 较新的一份并清理另一份。
- 写入失败时保留内存数据，界面显示错误，后台在下一次变更时重试，不静默丢弃。
- `meta.version` 高于当前版本时只读打开，避免旧插件破坏新数据。

## 5. 状态机

```
未开始 ──执行──▶ 进行中 ──本轮结束/提问/授权/失败/停止/断开──▶ 待处理
  ▲               ▲                                      │
  │               └────退回修改/确认方案/继续会话/终端内回复──┘
  └──移回未开始── 待处理、已完成                              │
                                        已完成 ◀──验收通过/标记完成
                                          └──归档──▶ 归档 ──恢复──▶ 已完成
```

### 信号到状态

| 信号 | 条件 | 结果 |
| --- | --- | --- |
| `working` | 会话属于某任务 | 进行中，清除待处理原因。用户直接在终端里回复时也走这条 |
| `done` | 本次执行从未出现 `working` | 忽略，这是启动时的空闲信号 |
| `done` | 已出现过 `working`，结果为 `failure` | `failed` |
| `done` | 已出现过 `working`，结果为 `interruption` 或 `cancellation` | `stopped`，说明执行被中断，会话仍可继续 |
| `done` | 已出现过 `working`，其他结果 | 读取最后一段回复（终端先等 800 ms 刷新）。末段含有提问记为 `question`，否则记为 `review`；代码和链接里的问号不算 |
| `waiting`、`blocked` | 未结束的工具调用是提问或计划确认 | `question`，显示问题与选项，操作为「去终端回答」 |
| `waiting`、`blocked` | 其他工具未结束，或没有工具信息 | `permission`，聊天会话的操作为「去 Orca 处理」，终端为「去终端授权」 |
| 连续两次对账找不到会话 | 终端还在 | `failed`，Agent 已退出 |
| 连续两次对账找不到会话 | 终端也不在 | `stopped`，终端已关闭 |
| 启动后终端报告命令不存在 | | `failed`，几秒内提示先安装并登录 |
| 启动 45 秒没有任何信号 | | `start`，提示可能未登录或需要在终端确认目录授权。之后收到信号会自动回到正确状态 |
| 插件启动后 20 秒仍未找回会话 | 任务原来在进行中 | `lost`，可继续会话 |

会话结束不等于任务完成，只有用户验收才进入已完成。只有进行中和待处理的任务响应信号，已完成、已归档或已移回未开始的任务忽略所有信号，避免用户在旧终端里随手提问时任务跳回进行中。

### 会话归属

按以下顺序匹配，匹配后回填另外两个标识：

1. `sessionId` 相同。
2. `terminalId` 相同。
3. 仅限新建工作树：工作区相同，且尚未拿到终端 ID。用于安装脚本跑完才启动 Agent 的情况。

启动请求返回之前就可能收到信号。没有匹配到任务的信号保留 10 秒，写入终端 ID 后按顺序补放一次。

## 6. 后台接口

页面通过 `orca.plugin.request(name, input)` 调用。失败时抛出带 `code` 和中文 `message` 的错误，页面用轻提示展示。

| 请求 | 输入 | 返回 |
| --- | --- | --- |
| `snapshot` | | 任务摘要、归档摘要、项目、工作区、Agent、设置、界面状态 |
| `detail` | `id` | 含动态、文件、终端快照的完整任务 |
| `tail` | `id` | 最新终端输出，详情打开时每 2 秒一次 |
| `task.save` | 表单内容，`run?` | 任务摘要。有 `id` 为编辑，没有为新建 |
| `task.run` | `id`、`mode: here \| new`、`focus` | 任务摘要 |
| `task.stop` | `id` | 任务摘要 |
| `task.reply` | `id`、`text` | 任务摘要 |
| `task.focus` | `id` | 聊天会话打开所在工作区；终端则切到终端，已关闭时先恢复会话 |
| `task.accept`、`task.reopen`、`task.archive`、`task.restore`、`task.delete` | `id` | 任务摘要 |
| `task.undo` | `token` | 撤销最近一次完成、移回或归档，30 秒内有效 |
| `settings.save` | `autoArchiveDays` | 设置 |
| `ui.save` | 界面状态 | 只存内存，随后台进程结束清除 |

推送：`task`（单个摘要，250 ms 合并）、`removed`、`meta`（项目、工作区、Agent 或设置变化）。摘要不含动态、文件和终端文本，避免超过 256 KB 的推送上限。

### 启动

1. 用进行中的 ID 集合拦截重复点击。
2. 重新读取 `workspace.list`，工作区已不存在则拒绝，并提示编辑任务重新选择。
3. 记录 Git 基线（`HEAD` 与已有未提交改动），后续只统计这次执行产生的变化。
4. 先以聊天会话启动，不支持时改用终端。新建工作树以任务编号命名，例如 `orc-031`。非 Git 项目禁用该选项。
5. 保存会话或终端 ID，进入进行中，45 秒内等待信号。

发给 Agent 的内容依次为标题、描述、编号的验收标准，最后一句要求它结束时说明改动与验证方式、需要决定时直接提问。

### 对账

每 5 秒一次，只查询有进行中任务或仍有会话的待处理任务的工作区，按工作区合并请求。没有这类任务时不发请求。隐藏的项目不出现在选择列表中，但已有任务继续跟踪。

### 文件变更

`git` 通过 `execFile` 直接执行，不经过命令解释器，`windowsHide` 防止闪窗，超时 10 秒。只在修改类、命令类工具完成和本轮结束时触发，每个任务 4 秒最多一次。非 Git 目录用修改类工具的参数列出文件，不显示行数。

### 工具动态

工具名按小写归类，兼容 Claude Code 与 Codex：

| 类别 | 工具名 | 文案 |
| --- | --- | --- |
| 读取 | read、notebookread、view_image | 读取 src/a.ts |
| 搜索 | grep、glob、ls、search | 搜索 关键字 |
| 修改 | edit、multiedit、write、notebookedit、apply_patch | 修改 src/a.ts |
| 命令 | bash、powershell、shell、exec、exec_command、shell_command、local_shell | 运行 pnpm test |
| 网页 | webfetch、websearch | 查阅 网址 |
| 提问 | askuserquestion、exitplanmode、request_user_input | 等你确认 |
| 其他 | 其余 | 使用 工具名 |

一分钟内连续的读取、搜索、修改合并成一条，例如「读取 6 个文件」。钩子处理函数只记录数据并立即放行，不等待任何 I/O，不影响 Agent 速度。

## 7. 界面

- 组件按原型逐个移植：基础件、看板、列表、时间线、详情、表单、菜单、对话框。类名和结构保持一致。
- 状态集中在一个 reducer 风格的 store。推送先更新任务表，再渲染。
- 详情打开期间，该任务每次推送都重新请求 `detail`。
- 首次载入超过 300 ms 才显示占位，避免闪烁。后台不可用时显示「无法读取任务数据」和重试按钮。
- 待处理任务的底部操作：`question`、`review` 可直接回复；提问来自终端选择题时显示「去终端回答」；`failed`、`stopped`、`lost` 有会话 ID 时主操作是「继续会话」，没有时是「重新执行」。
- 删除进行中的任务时说明 Agent 不会停止。归档列表的条目可以打开详情。
- 操作期间按钮禁用，避免重复提交。失败不改变界面状态，直接显示原因。
- 弹窗打开时焦点只落在容器上，不进入任何输入框，不显示焦点外圈；校验失败时定位到出错字段。Esc 只关闭最上层。
- 界面状态与未提交的表单每次变化后 300 ms 交给后台保存，重新打开标签页时还原。
- 主题跟随 `<html>` 上的 `light`、`dark` 类。

## 8. 一致性验收

`npm run demo` 用演示数据和同一冻结时间渲染插件界面，与原型逐屏截图比对。

- 35 个场景分别比对浅色、深色（1120 × 800）和窄窗口（704 × 699），共 105 屏。
- 合格标准：每屏差异像素低于 0.1%。允许的差异需要在验收记录中写明原因。

## 9. 测试

| 层级 | 覆盖 |
| --- | --- |
| 单元测试 | 信号到状态的每一行规则、会话归属、工具归类、终端清洗、Git 基线差异、存储分块与崩溃恢复、自动归档 |
| 后台集成 | 用假的 `orca` 对象走完创建、启动、提问、回复、验收、归档、恢复 |
| 真实 Orca | 独立配置目录启动 Orca，模拟 Agent 按 Claude Code 的格式触发 Orca 自己安装的钩子，走完下方清单 |

真实 Orca 清单：

1. 安装、启用后状态栏出现入口，点击打开看板。
2. 新建并执行，任务进入进行中，动态和文件变更实时更新。
3. 本轮结束进入待处理，退回修改后同一会话继续。
4. 提问与授权显示原因，跳转终端处理后自动回到进行中。
5. 停止、Agent 崩溃、手动关闭终端、命令行不存在，都有明确结果。
6. 新建工作树执行，改动只落在新目录。
7. 切走再切回标签页，视图、筛选、详情和未提交的表单仍在。
8. 重启 Orca 后数据完整，中断的任务可以继续会话。
9. 浅色、深色和右侧栏打开时布局正常。

## 10. 实施顺序

| 步骤 | 产出 | 完成标准 |
| --- | --- | --- |
| 1. 工程骨架 | 清单、构建、类型、测试入口 | 校验通过，空看板可在 Orca 打开 |
| 2. 后台 | 存储、任务、会话跟踪、Git | 单元与集成测试通过 |
| 3. 界面 | 全部组件 | 演示模式可操作 |
| 4. 比对 | 差异报告 | 达到第 8 节标准 |
| 5. 实机 | 第 9 节清单 | 全部通过 |
| 6. 文档 | 安装、使用、设计说明 | 按文档可独立安装使用 |

## 11. 风险

| 风险 | 处理 |
| --- | --- |
| 检测不到已安装的 Agent（路径不在 PATH 中） | 只提示，不禁止执行，由 45 秒启动检查兜底 |
| 终端文本是界面截取，提取最后回复可能不准 | 提取失败时显示通用说明，终端输出始终可看，不影响流程 |
| 聊天会话默认可能是「完全访问」，不会触发授权 | 命令行没有指定权限的参数，沿用 Orca 的设置，在使用说明中写明如何收紧 |
| 多个任务在同一工作区修改 | 执行前提示并建议新建工作树 |
| Orca 插件接口仍是 Alpha | 锁定最低版本，调用前用 `orca.host.has` 检查，缺失时给出升级提示 |
| 聊天会话依赖 Orca 命令行的输出格式 | 出错时保留原因并提示，确定没有启动时改用终端 |

## 12. 复核记录

| 轮次 | 角度 | 发现 | 修订 |
| --- | --- | --- | --- |
| 1 | 前提是否成立，在真实 Orca 中逐项验证 | 启动后首个 `done` 会被误判为完成；崩溃和关闭终端没有事件；重启后终端 ID 全变；工作树重名由 Orca 处理 | 增加 `seenWorking`、对账和会话归属规则，删去重名重试 |
| 1 | 信号覆盖 | 失败、中断两种结果没有对应规则；启动返回前的信号会丢 | 补充规则，增加信号暂存与补放 |
| 2 | 使用者会不会卡住 | 检测不到 Agent 就禁止执行会误伤；失败后只能重跑会丢上下文；已完成任务可能被旧终端拉回进行中；缺少载入失败界面 | 改为提示加兜底检查，增加「继续会话」，明确忽略规则，原型同步补充这些状态 |
| 3 | 能否直接照着实现 | 每次工具调用都写存储会频繁落盘；对账和 Git 没有频率约束；非 Git 与远程工作区行为未定义 | 写明节流、合并和降级规则 |

## 13. 验收记录

2026-12-15，Windows 11，Orca 1.4.310。

| 项目 | 结果 |
| --- | --- |
| 单元与后台测试 | 50 项全部通过 |
| 原型与插件逐屏比对 | 105 屏，差异像素 0。反向验证：标题字距改动 0.2 像素即可检出 |
| 界面交互 | 原型与插件执行同一套操作，全部通过 |
| 真实 Orca 清单 1 至 9 | 全部通过，使用模拟 Agent 和终端方式，早于聊天会话改动 |
| 真实 Codex（GPT-6-Luna，聊天会话） | 7 个任务全部走完：只读分析与追问、独立工作树改代码并退回修改、提问后确认、中途停止再继续、启动后打开会话、授权请求处理后自动继续、归档与恢复 |
| 命令行不存在 | 约 5 秒给出原因 |

尚未验证：真实的 Claude Code（验收电脑没有安装）、macOS 与 Linux、SSH 与 WSL 工作区。模拟 Agent 按 Claude Code 的格式触发 Orca 自己安装的钩子，覆盖了插件能收到的信号，真实会话的结果以上表 Codex 一行为准。
