# Orca Tasks

面向 Orca 桌面端的跨项目任务看板。写下要完成什么，交给 Codex 或 Claude Code 执行，然后在一块看板上查看进度、回答问题、验收结果。

![任务看板](docs/prototype/screens/00.webp)

## 安装

需要 Orca 1.4.310 或更高版本，并且已经安装、登录至少一个 Agent 命令行，例如 `codex` 或 `claude`。

仓库已包含构建产物，克隆后在仓库目录执行：

```powershell
orca plugin install .
```

Orca 会列出插件需要的权限，并给出一条带 `--approve` 的命令，确认后执行它即可。如果提示找不到 `orca`，可以在 Windows 上使用完整路径 `%LOCALAPPDATA%\Programs\orca\resources\bin\orca.cmd`。

卸载使用 `orca plugin uninstall local.task-center`。

## 使用

1. 点击左下角状态栏的「任务看板」，或按 `Ctrl+Alt+T`（macOS 为 `Cmd+Option+T`）。
2. 点击「新建任务」，填写任务、工作区、Agent 和验收标准，选择「创建并执行」。
3. Agent 停下来时，任务进入「待处理」，卡片上写明原因。点开后可以确认、退回修改，或跳到终端回答。
4. 检查无误后点击「验收通过」。完成 7 天后自动归档，天数可以调整。

| 创建任务 | 查看执行动态 |
| --- | --- |
| ![创建任务](docs/prototype/screens/01.webp) | ![执行动态](docs/prototype/screens/04.webp) |

几点说明：

- 首次打开会在当前工作区写入 `.orca/tasks/任务看板`。它只用来打开标签页，已自动忽略，不会进入 Git。
- 任务数据保存在 Orca 的插件存储里，只在本机。
- 重启 Orca 后，执行到一半的任务会显示「会话已断开」，点击「继续会话」即可接着做。
- SSH 与 WSL 工作区可以执行任务，但没有执行动态和文件变更统计，因为 Orca 暂不提供这些主机的工具事件。

## 开发

```powershell
npm install
npm run check
```

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 类型检查、单元测试，并生成安装包 `release/task-center` |
| `npm run build` | 只更新 `dist` |
| `npm run demo` | 生成 `.demo/index.html`，用演示数据在浏览器里查看界面 |
| `orca plugin dev load .` | 以开发模式加载，`dist` 变化后自动重载 |

样式、图标和字体只在 `docs/prototype/assets` 维护，原型与插件共用。

- [开发方案](docs/development-plan.md)：能力取舍、状态机、接口和验收记录
- [设计说明](docs/design.md)：布局决定与逐图索引
- [交互原型](docs/prototype/Orca-Tasks.html)、[全部效果图](docs/prototype/index.html)

第三方组件：Preact（MIT）、htm（Apache-2.0）、Lucide（ISC）、Geist（OFL-1.1）。许可文本随文件附带。
