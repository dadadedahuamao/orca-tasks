# Orca Tasks

面向 Orca 桌面客户端的跨项目任务看板。打开任务中心，就能看到哪些 Agent 正在工作、哪些任务需要人来决定，以及每项工作属于哪个项目。

**当前阶段为设计原型。** 仓库还没有可安装的 Orca 插件。原型使用演示数据，不会启动 Agent、修改项目文件或保存操作结果。

![浅色紧凑版任务看板，左下角为单行任务中心入口](docs/prototype/screens/00.png)

## 体验原型

克隆仓库后，用浏览器打开 [交互原型](docs/prototype/Orca-Tasks.html) 或 [28 张效果图](docs/prototype/index.html)。无需安装依赖。离线分享时请保留整个 `docs/prototype` 目录。在 GitHub 上可直接阅读[设计说明与逐图索引](docs/design.md)。

建议先点「新建任务」查看项目、工作区和 Agent 的选择方式。按 Esc 返回，点「优化智能体日志查询」查看执行动态，再点「确认数据迁移方案」体验人工确认。

| 创建任务 | 查看执行动态 |
| --- | --- |
| ![创建任务](docs/prototype/screens/01.png) | ![执行动态](docs/prototype/screens/04.png) |

原型使用 lucide-static 1.91.0 的图标，见[第三方许可](docs/prototype/LICENSE-lucide.txt)。
