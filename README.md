<div align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="Orca Tasks Logo" />
  <h1>Orca Tasks</h1>
  <p><strong>面向 Orca 桌面端的跨项目任务看板插件</strong></p>
  <p>四列看板 / 列表 / 时间线、Codex 与 Claude Code 聊天会话执行、Git Worktree 隔离、图片附件、已配对远程运行环境、文件变更统计与自动归档</p>
  <p>
    <a href="https://github.com/dadadedahuamao/orca-tasks"><img src="https://img.shields.io/badge/Version-v1.6.5-2563eb" height="20" alt="Version v1.6.5" /></a>
    <img src="https://img.shields.io/badge/Orca-%3E%3D1.4.310-0f172a" height="20" alt="Orca >= 1.4.310" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933" height="20" alt="Node.js >= 20" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-475569" height="20" alt="Platform" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-All%20Rights%20Reserved-d97706" height="20" alt="License All Rights Reserved" /></a>
  </p>
  <p>
    <a href="#界面预览">界面预览</a> |
    <a href="#主要功能">主要功能</a> |
    <a href="#状态机与待处理机制">状态机与待处理机制</a> |
    <a href="#远程运行环境">远程运行环境</a> |
    <a href="#安装升级与卸载">安装与卸载</a> |
    <a href="#配置快捷键与数据说明">配置与数据</a> |
    <a href="#开发与测试">开发与测试</a> |
    <a href="#更新日志">更新日志</a>
  </p>
</div>

<p align="center">
  <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/00.webp" alt="Orca Tasks 任务看板主界面" width="100%" />
</p>

> 作为 Orca 原生插件运行在桌面端内部：写下目标与验收标准，一键交给 Codex、Claude Code 等 Agent 在本机或已配对远程环境中执行；所有进度、提问、授权、文件改动和验收结果都集中到一块看板里处理，所有任务数据仅保存在本机。

---

## 界面预览

### 提示词建单

选择项目，填写需求或粘贴截图，点击「创建会话执行」。会话核对需求后逐项建单。「执行中」默认立即启动任务，「待执行」默认仅保存到看板。本机项目通过文件路径传递截图，远程项目支持纯文字。发送后自动定位到本机项目的新会话。

<p align="center">
  <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/41.webp" alt="在所选项目创建会话执行建单" width="85%" />
</p>

<table>
  <tr>
    <th width="50%">深色主题任务看板</th>
    <th width="50%">新建任务、验收标准与粘贴图片</th>
  </tr>
  <tr>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/00-dark.webp" alt="深色主题任务看板" width="100%" />
      <p>自动跟随 Orca 宿主浅色与深色主题及系统配色变量；左下角常驻「任务中心」入口，实时显示进行中旋转动效与待处理计数。</p>
    </td>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/01.webp" alt="新建任务表单" width="100%" />
      <p>填写任务名称、描述、工作区、Agent/模型、优先级、排期与多条验收标准，支持 <code>Ctrl+V</code> 直接粘贴图片（描述最多 9 张，每条验收标准最多 4 张），并支持勾选独立 Git Worktree 执行。</p>
    </td>
  </tr>
  <tr>
    <th>执行动态、实时节奏与详情抽屉</th>
    <th>待处理：等你确认与退回修改</th>
  </tr>
  <tr>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/04-dark.webp" alt="执行动态详情抽屉" width="100%" />
      <p>右侧详情抽屉实时展示耗时、最近 12 分钟工具调用节奏柱图、合并后的工具操作动态流以及会话预览，支持随时停止执行或展开完整对话。</p>
    </td>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/05.webp" alt="待处理详情抽屉" width="100%" />
      <p>Agent 停下时自动识别原因并归入「待处理」，卡片与详情页清晰标注「等你确认 / 等你授权 / 交付待验收 / 未报告完成」等状态，支持一键确认方案或退回修改。</p>
    </td>
  </tr>
  <tr>
    <th>看板内嵌会话窗口</th>
    <th>Git 文件变更与增量行统计</th>
  </tr>
  <tr>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/20.webp" alt="看板内嵌会话窗口" width="100%" />
      <p>无需切离看板即可在弹窗中阅读完整 Markdown 对话与合并后的工具步骤，执行中随时插话补充要求，也可一键跳转至 Orca 原生工作区查看。</p>
    </td>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/26.webp" alt="文件变更统计" width="100%" />
      <p>基于启动前记录的 Git 基线增量计算本次任务修改的文件路径与 <code>+新增 / -删除</code> 行数，自动排除启动前已有的工作区未提交改动。</p>
    </td>
  </tr>
  <tr>
    <th>列表分组视图</th>
    <th>周时间线排期视图</th>
  </tr>
  <tr>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/16.webp" alt="列表分组视图" width="100%" />
      <p>按「待处理 → 进行中 → 未开始 → 已完成」分组表格呈现编号、标题、项目（含远程环境微标）、Agent、优先级与快捷操作按钮，适合密集排查。</p>
    </td>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/17.webp" alt="周时间线排期视图" width="100%" />
      <p>在新建或编辑任务时通过区间月历设置起止排期，在周时间线视图中直观查看跨项目任务排期色条与当前时刻参考线，支持按周前后翻页。</p>
    </td>
  </tr>
  <tr>
    <th>多项目实时搜索与最近置顶</th>
    <th>归档列表与自动归档策略</th>
  </tr>
  <tr>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/38.webp" alt="多项目搜索选择器" width="100%" />
      <p>支持按项目名称、文件夹名与在线远程环境名实时搜索与键盘导航，项目超过 6 个时自动置顶最近使用的 3 个项目，存在远程节点时按主机手风琴分组。</p>
    </td>
    <td>
      <img src="https://raw.githubusercontent.com/dadadedahuamao/orca-tasks/docs-archive/docs/prototype/screens/07.webp" alt="归档列表抽屉" width="100%" />
      <p>已完成任务默认 7 天后自动归档（可设为 3/7/30 天或关闭），归档抽屉按完成日期分组检索并随时恢复；验收、重开与归档均支持 30 秒内一键撤销。</p>
    </td>
  </tr>
</table>

---

## 主要功能

- **三种视图与拖拽流转**：提供 **看板**（四列拖拽流转：未开始 / 进行中 / 待处理 / 已完成）、**列表**（按紧急与待处理优先分组）与 **时间线**（按周甘特排期条与当前时刻线）三种视图；同时适配宽屏与窄窗口响应式布局（`< 1000px` / `< 780px` / `< 540px` 自动收紧）。
- **多 Agent 发现与聊天会话执行**：自动通过 Orca CLI 探测本机与在线远程节点已安装的 Agent（内置识别 Codex、Claude Code、Gemini、OpenCode、Cursor、Copilot、Qwen Code、Kimi、Droid 及 Orca 报告的其他 Agent）与 Codex / Claude 模型列表；优先以 Orca 聊天会话运行并自动以 `ORC-001 任务标题` 命名标签页，不支持聊天方式时自动降级为终端执行。
- **Git 独立工作树与冲突预警**：Git 仓库支持在新建或启动确认时一键勾选「在独立工作树中执行」，自动以任务编号（如 `orc-031`）创建隔离 Worktree 分支；若同一主机与目录已有其他任务正在运行，执行确认弹窗会主动发出并发修改冲突预警。
- **图片附件与全屏灯箱**：任务描述（最多 9 张）与每条验收标准（最多 4 张）均支持 `Ctrl+V` 粘贴或点击选择 PNG / JPEG / WebP / GIF 图片；前端自动压缩至最长边 ≤ 2000px、体积 ≤ 1MB 并生成缩略图，执行时一并传给本机 Agent 查阅，支持点击打开大图灯箱（`← / →` 翻页）与孤儿图片定时清理。
- **实时执行监控与文件变更基线**：监听 `agent.tool.before` / `agent.tool.after` 钩子将读写、搜索、修改、命令等操作按分钟聚合为中文动态流（保留最近 60 条）与 12 分钟工具调用节奏柱图；通过只读 Git 基线比对精确呈现本次任务的增量文件增删行数（最多 200 个文件）。
- **左下角常驻状态栏与无感切页恢复**：在 Orca 左下角常驻「任务中心」入口、进行中旋转计数与待处理铃铛计数，支持 `Ctrl+Alt+T`（macOS 为 `Cmd+Option+T`）一键唤起；切换标签页时后台自动暂存视图、筛选、抽屉与表单未提交草稿，切回后无缝还原。
- **验收、归档与 30 秒撤销**：验收标准支持在详情抽屉逐条勾选进度；验收通过、重新打开与移入归档操作均在底部提供 30 秒内「撤销」按钮；支持自定义完成 3 / 7 / 30 天自动归档或关闭。
- **内置关于与 GitHub Issue 反馈**：点击标题「任务看板」右侧下拉箭头可打开「关于任务看板」「问题与建议」与「GitHub 仓库」；内置「报告问题 / 功能建议 / 使用咨询」三类反馈模板与 Markdown 预览，支持预填跳转 GitHub Issues（超长内容自动切换为一键复制引导）。

---

## 状态机与待处理机制

每个任务按 `未开始 → 进行中 → 待处理 → 已完成 → 归档` 流转。为避免 Agent 中途停顿或报错被误判为“已完工”，插件在指令中约定明确完成标记，并将所有需要人工介入的情况细分为 **8 种待处理原因**：

| 待处理原因 | 触发场景 | 看板内可直接执行的操作 |
| --- | --- | --- |
| **等你确认** | Agent 末段在提问、等待方案确认或触发交互式提问工具 | 确认方案、退回修改、打开会话（终端交互选择题时引导去终端回答） |
| **等你授权** | Agent 等待宿主权限审批 | 点击「去 Orca 处理」或「去终端授权」完成审批 |
| **交付待验收** | Agent 完成全部要求并输出完成标记，等待检查交付物 | 验收通过、退回修改、打开会话 |
| **未报告完成** | Agent 本轮停下，但既未提问也未输出完成标记 | 继续执行、标记完成、打开会话 |
| **执行失败** | 执行报错、命令不存在、所选模型不可用或进程意外退出 | 继续会话、重新执行 |
| **已停止** | 用户手动停止执行，或关联会话/终端被手动关闭 | 保留已写改动，可继续会话、重新执行或标记完成 |
| **启动未响应** | 启动或回复后超时未收到信号（默认 45 秒；新建工作树安装依赖时放宽至 10 分钟） | 提示检查 Agent 登录状态或目录授权，收到后续信号自动恢复 |
| **会话已断开** | 重启 Orca 后 20 秒内未找回原会话 | 保留改动与历史记录，点击「继续会话」即可接续上下文 |

> **权限说明**：聊天会话的审批策略沿用 Orca 自身设置。处于「完全访问」时 Agent 可直接修改文件；如需逐项确认，请在 Orca 会话输入框左下角盾牌按钮中切换为「请求批准」。

---

## 远程运行环境

Orca Tasks 区分并适配以下两种远程场景：

1. **已配对远程运行环境（Paired Orca Server）**：
   - 自动发现已配对的远程 Orca 节点，后台执行异步短超时探活（离线节点静默过滤并冷却退避），存在远程配置时顶栏显示在线节点数与「刷新环境」按钮。
   - 项目选择器按「本机 / 各在线远程节点」手风琴分组，切换项目时自动对齐该节点已安装的 Agent 与可用模型。
   - 支持在远程环境直接创建任务、新建远程独立 Worktree、以聊天会话运行并在看板内实时追问或停止；会话窗口提供「定位会话」卡片，展示 `节点 › 项目 › 工作区` 与一键复制会话标签名。
   - **已知边界**：远程工作区无法直接读取本机图片文件（表单会提前提示），且暂不支持统计文件变更行数。
2. **本机 Orca 下的 SSH / WSL 远程工作区**：
   - 自动降级为终端方式执行任务；因 Orca 暂不向插件推送此类主机的工具事件且路径不在本机，不展示执行动态、文件变更统计，且 Agent 无法读取本机图片。

---

## 安装、升级与卸载

> **环境要求**：需安装 **Orca 1.4.310 或更高版本**，并已安装、登录至少一个 Agent CLI（如 `codex` 或 `claude`）。默认采用**官方 Release 发行包独立安装**，无需克隆源码仓库或执行 `npm install`，安装后可直接在插件内一键自动更新；如需 Git 独立工作树与增量文件统计，需本机可用 `git`。

### 方式一：发给 Agent 自动安装（推荐）

将下面这段提示发给 Orca 中的 Agent 或其他可执行本地命令的编码助手：

> 请帮我以独立发行包方式安装 Orca Tasks 插件：https://github.com/dadadedahuamao/orca-tasks 。先阅读 README，从 `https://github.com/dadadedahuamao/orca-tasks/releases/latest/download/update.json` 获取最新版本、ZIP 下载地址与 SHA-256，下载官方 `orca-tasks-v<版本>.zip` 并校验 SHA-256，解压到 `~/.orca/task-center-updates/current` 后执行 `orca plugin install "<解压目录>"`。不要跳过权限确认步骤——请把 Orca 输出的权限清单和带 `--approve` 的确认命令完整展示给我，由我确认后再完成最终安装。

### 方式二：下载发行包手动安装（独立安装）

1. 前往 [GitHub Releases](https://github.com/dadadedahuamao/orca-tasks/releases/latest) 下载最新的 `orca-tasks-v<版本>.zip`（可对照同页 `SHA256SUMS` 校验完整性）。
2. 将压缩包解压到固定目录（例如 `~/.orca/task-center-updates/current`），并在终端执行：

```powershell
orca plugin install "$HOME\.orca\task-center-updates\current"
```

执行后 Orca 会列出插件申请的 8 项权限并给出带 `--approve` 的确认命令，核对无误后执行该命令即可生效。

- Windows 若终端提示找不到 `orca`，可使用完整路径：`%LOCALAPPDATA%\Programs\orca\resources\bin\orca.cmd`。
- 安装后插件会自动添加一个默认隐藏的「任务中心」文件夹项目（`~/.orca/任务中心`）用于承载看板标签页，只计入侧栏底部「已隐藏的项目」。请保留该项目；若移除，再次点击左下角入口会自动重新添加。

### 升级与卸载

- **插件内一键更新（推荐）**：无论通过 Git 仓库（`dadadedahuamao.task-center`）、插件市场还是独立发行包（`local.task-center`）安装，插件均会定期自动检测新版；也可在顶栏「任务看板 ⌄ -> 关于任务看板」点击「检查更新 / 立即更新」。只要新版本未新增权限，会自动调用 `orca plugin update` 原地免审批静默升级，任务数据与设置完整保留。
- **手动覆盖更新**：Git 安装可直接执行 `orca plugin update dadadedahuamao.task-center`；独立发行包安装可将新版 ZIP 解压覆盖到原安装目录（如 `~/.orca/task-center-updates/current`）后执行 `orca plugin update local.task-center`。
- **卸载**：
  ```powershell
  orca plugin uninstall local.task-center
  ```

<details>
<summary><strong>从源码安装（开发者可选）</strong></summary>

如需基于本地源码调试，可克隆仓库并在仓库根目录执行（仓库已提交预构建产物，无需先执行 `npm install`）：

```powershell
git clone https://github.com/dadadedahuamao/orca-tasks.git
cd orca-tasks
orca plugin install .
```

也可直接安装精简发行目录：`orca plugin install ./release/task-center`。后续如需切换为独立发行包并启用插件内自动更新，直接在「关于任务看板」点击更新或按上方独立安装方式覆盖安装即可。

</details>

---

## 配置、快捷键与数据说明

<details>
<summary><strong>展开查看设置项、快捷键、权限清单、环境变量与本机存储路径</strong></summary>

### 内置设置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| 自动归档周期 (`autoArchiveDays`) | `完成 7 天后` | 在归档抽屉「设置」中切换：完成 `3 天` / `7 天` / `30 天` 后自动归档，或 `从不自动归档`（`0`） |
| 同步归档会话 (`archiveChatWithTask`) | `开启` | 归档或恢复任务时同步处理对应会话：终端会话随之关闭或重新打开；本机 Codex 会话通过 `codex archive` / `codex unarchive` 归档或取消归档，会话仍在 Orca 中打开时由后台自动重试，关闭聊天标签页或空闲约半小时后完成。Claude Code 等其他 Agent 的聊天会话及远程环境的会话暂不支持 |

### 快捷键一览

| 快捷键 | 作用域 | 说明 |
| --- | --- | --- |
| `Ctrl+Alt+T`（macOS：`Cmd+Option+T`） | Orca 全局 | 打开或切回任务看板标签页 |
| `/` | 看板内 | 聚焦顶部任务搜索框 |
| `N` | 看板内 | 快速打开「新建任务」弹窗 |
| `Esc` | 看板内 | 清空并失焦搜索框，或逐层关闭最上层浮层 / 抽屉 / 弹窗 / 灯箱 |
| `Ctrl+V`（macOS：`Cmd+V`） | 新建/编辑弹窗 | 在任务描述或验收标准中粘贴图片附件 |
| `Enter` / `Shift+Enter` | 看板内会话弹窗 | 发送回复 / 换行 |
| `←` / `→` | 图片大图灯箱 | 切换上一张 / 下一张图片 |
| `↑` / `↓` / `Enter` | 项目选择器与菜单 | 键盘上下移动并确认选择 |

### 权限声明（`orca-plugin.json`）

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 读取项目、工作区列表与当前聚焦上下文 |
| `workspace:write` | 维护隐藏的「任务中心」承载项目、打开工作区与看板标签页 |
| `workspace:create` | 为任务创建独立的 Git Worktree 工作区 |
| `agent:read` | 查询正在运行的 Agent 会话列表与状态 |
| `agent:launch` | 启动或恢复 Agent 终端会话 |
| `terminal:read` | 读取终端列表与输出快照，用于状态对账与错误检出 |
| `terminal:send` | 向终端会话发送回复内容或停止终端 |
| `storage:own` | 在 Orca 插件私有存储中保存任务、归档分块与设置 |

*(注：插件刻意不申请系统通知权限，避免与 Orca 原生 Agent 完成提醒重复打扰。)*

### 环境变量与本机文件路径

| 名称 / 路径 | 说明 |
| --- | --- |
| `CODEX_HOME`（可选） | 定位本机 Codex 配置文件 `$CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`），用于检查默认模型是否在可用列表内；同步归档会话时也在该目录及 Orca 各账号的 Codex 主目录中查找会话 |
| Orca 插件存储 (`storage:own`) | 仅存本机，按 `meta`、`task:<id>` 与 150KB 归档分块 `arc:<n>` 组织；检测到更高版本数据时自动进入只读保护模式 |
| `~/.orca/任务中心/任务看板` | 承载看板自定义编辑器标签页的默认隐藏文件夹与占位文件 |
| `~/.orca/task-images/<scope>/` | 任务描述与验收标准图片原图及 240px WebP 缩略图存储目录（按存储 scope 隔离，支持自动清理） |

</details>

---

## 开发与测试

开发环境需要 **Node.js 20+**（运行内置 TypeScript 测试建议使用 Node.js 22+）：

```powershell
npm install
npm run check
```

| 命令 | 作用 |
| --- | --- |
| `npm run check` | TypeScript 类型检查、运行全部 8 组 79 项单元测试，并打包精简发行目录 `release/task-center/` |
| `npm run build` | 使用 esbuild 打包前端与后台到 `dist/`（复用 `docs/prototype/assets/` 中的唯一样式与字体源） |
| `npm run pack` | 构建并生成只含运行产物的 `release/task-center/` 安装包 |
| `npm run demo` | 生成 `.demo/index.html` 演示版界面，使用模拟数据直接在浏览器预览与交互 |
| `npm run typecheck` | 运行 `tsc --noEmit` 全量类型检查 |
| `npm test` | 运行单元与后台集成测试（`node --test --experimental-strip-types "test/*.test.ts"`） |
| `orca plugin dev load .` | 以开发模式加载当前仓库，`dist/` 变更后自动重载 |

### 文档与设计资源

- [开发方案](docs/development-plan.md)：宿主能力实测结论、状态机、后台接口与验收记录
- [设计说明](docs/design.md)：布局决策、视觉规范与全部界面逐图索引
- [交互原型](https://github.com/dadadedahuamao/orca-tasks/blob/docs-archive/docs/prototype/Orca-Tasks.html) | [47 屏效果图总览](https://github.com/dadadedahuamao/orca-tasks/tree/docs-archive/docs/prototype)
- 第三方开源组件：Preact（MIT）、htm（Apache-2.0，仅原型使用）、Lucide（ISC）、Geist（OFL-1.1），完整许可文本随构建产物附带于 `dist/editor/LICENSES.txt`。

---

## 更新日志

### v1.6.5
- 修复插件市场（`marketplace`）与本地目录（`folder` / `local`）安装来源的在线更新逻辑，统一走 `orca plugin update` 同源免审批原地升级
- 更新推送浮卡顶部固定展示插件名称（`Orca Tasks · 任务看板`），全状态下快速辨识待更新插件
- 修复后台已更新但前端页面停留在旧缓存时版本显示错位的问题，自动提示后台新版本并支持一键重新加载
- 同步三端统一版本号至 v1.6.5

### v1.6.4
- 移除顶栏「更多操作（`...`）」菜单中重复的「新建默认设置」按钮，仅保留在「+ 新建任务」下拉菜单中
- 同步三端统一版本号至 v1.6.4

### v1.6.3
- 修复插件在线更新反复弹出权限审批的问题：按安装来源自动分流，Git / 市场来源与本地独立发行包来源统一改用 `orca plugin update` 同源免审批原地升级，保护本地源码目录并准确区分安装确认与权限变更提示
- 清理「新建默认设置」未使用的摘要代码，同步三端统一版本号至 v1.6.3

### v1.6.2
- 在 `orca-plugin.json` 补齐 SPDX 许可证标识 `LicenseRef-All-Rights-Reserved`，满足 Orca 官方社区插件目录自动收录校验
- 精简任务看板顶栏为极简单行布局并整合筛选与操作菜单
- 移出 `main` 分支冗余原型 HTML 与截图，插件市场拉取体积缩减 87% 至 1.86 MB，同步三端版本号至 v1.6.2

### v1.6.1
- 新增 Orca 任务看板插件正式封面（`assets/cover.jpg`）与图标配置，适配 Orca 官方社区插件目录自动收录展示
- 同步三端统一版本号至 v1.6.1

### v1.6.0
- 新增右下角更新推送浮卡，支持一键更新、「忽略此版本」持久化记录与源码模式检查加固
- 同步三端统一版本至 v1.6.0，并更新综合展示页中的三端最新交互原型

### v1.5.0
- 加速本机 Codex 会话归档占用重试与反向操作抵消，归档与恢复时实时透出占用等待状态提示
- 修复列表视图操作列与更新时间重叠问题，将「执行任务」按钮统一为白色次按钮
- 同步更新综合展示页中的三端最新交互原型

### v1.4.0
- 归档与恢复任务时同步归档或恢复本机 Codex 会话，遇会话占用自动入队并由后台重试，弹窗按实际会话支持情况显示提示
- 恢复「打开会话」优先使用独立新窗口，并保留当前窗口降级切换兜底
- 修复系统代理下 HTTPS 请求绕过隧道直连导致检查更新超时的问题

### v1.3.0
- 「提示词建单」支持在所选项目直接创建会话，按需求、截图和默认状态建单。本机项目通过文件路径传递截图，远程项目支持纯文字。发送后自动定位到本机项目的新会话。
- 编辑与预览共用「创建会话执行」入口，提交期间防止重复点击，发送失败保留草稿。

### v1.2.0
- 新增按已有 Orca 会话（`orcaSessionId` / `orcaTabId`）无打扰绑定建单与后台对账保活能力
- 「打开会话」改为在当前主窗口切换工作区，不再弹出独立新窗口
- 同步更新交互原型 HTML、界面预览截图与综合展示页

### v1.1.1

**问题修复**
- 自动更新请求支持自动识别 Windows / macOS 系统代理与 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量，并支持代理失败时自动直连回退，修复开启系统代理时检查更新提示无法连接 GitHub 的问题。
- 优化跨域重定向处理与异常日志细节，连接结束后立即释放底层套接字。

### v1.1.0

**新增功能**
- 支持每 2 小时后台静默自动检查更新（首次打开延迟 10 秒检测，失败 10 分钟后自动重试），采用条件请求与本地缓存减少流量。
- 支持顶栏下拉按钮蓝点、下拉菜单「有新版本」提示与关于页详情三级轻量提醒。
- 支持一键下载官方发行包、校验 SHA-256 完整性并自动更新插件，兼容原有源码安装用户且完整保留任务数据与配置；支持 Orca 权限变更拦截提示与本地源码未提交改动保护。
- 新增三端统一版本一致性校验脚本、发行包打包流程与 GitHub Releases 自动发布流水线。

**界面优化**
- 重新设计「关于任务看板」弹窗，采用浅色/深色自适应山湖插画、简洁布局与独立更新操作按钮。
- 移除版本号复制按钮，保留「问题与建议」本地编辑、预览、复制与 GitHub Issue 预填流程。

### v1.0.0

**核心发布**
- **完整任务流与三视图**：交付四列拖拽看板、列表分组视图、周时间线视图、任务详情抽屉、归档/自动归档、30 秒撤销、浅色/深色主题与窄窗口响应式适配。
- **聊天会话与常驻入口**：任务默认通过 Orca 聊天会话执行并自动命名标签页（不支持时降级终端），左下角常驻状态栏实时显示进行中动效与待处理计数。
- **精细化待处理与图片附件**：支持任务描述与验收标准粘贴/上传图片和大图灯箱；引入完成标记严格区分「等你确认」「未报告完成」「交付待验收」。
- **已配对远程运行环境**：新增远程 Orca Server 节点发现、异步探活、手风琴项目分组、远程 Worktree 执行与看板内定位会话，并修复启用远程环境时任务中心无法打开的问题。
- **多项目检索与反馈闭环**：项目选择器支持按名称/目录/环境名实时搜索及最近 3 项置顶；标题下拉菜单集成「关于任务看板」「问题与建议（GitHub Issue 预填与超长复制）」与仓库入口。
- **测试覆盖**：完成 8 个测试套件共 79 项单元与后台集成测试。

---

## 同系列插件

- **[Orca Tasks](https://github.com/dadadedahuamao/orca-tasks)**：面向 Orca 桌面端的跨项目任务看板（当前项目）
- **[Codex Tasks](https://github.com/dadadedahuamao/codex-tasks)**：面向 OpenAI Codex 桌面端的 MCP App 与本地 Web 任务看板
- **[Agy Tasks](https://github.com/dadadedahuamao/agy-tasks)**：面向 Antigravity 客户端与 `agy` 命令行的双端任务看板
- **[Orca Bot Groups](https://github.com/dadadedahuamao/orca-bot-groups)**：面向 Windows 版 Orca 的侧边栏 Bot 分组插件

---

## 许可协议与链接

- **许可协议**：本项目采用 **All Rights Reserved（保留所有权利 / 源码可见）** 协议，非开源软件，详见 [LICENSE](LICENSE)。
  - **允许**：个人非商业目的查看源码，以及按原样下载、安装和使用官方未修改版本。
  - **禁止**：未经作者事先书面授权，禁止任何形式的修改、二次开发、衍生作品制作、再分发及商业使用。
- **问题反馈**：[GitHub Issues](https://github.com/dadadedahuamao/orca-tasks/issues)（也可在插件顶栏「任务看板 ⌄ -> 问题与建议」直接预填提交）
