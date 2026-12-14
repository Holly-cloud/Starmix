# 文档索引

代码优先，文档只记「为什么这么做」和「当时实测到什么」。目录按问题类型分，不按时间分。

| 目录 | 放什么 | 什么时候读 |
|---|---|---|
| `decisions/` | 架构决策记录（ADR），每条决策含依据与被否方案 | 要改架构、换技术、推翻既有约定前 |
| `plans/` | 单项功能的方案与执行记录（画布选型、配置中心、ComfyUI 接入、拆镜机制、资产风格与提示词、武戏技能、借鉴台账） | 要动该功能前 |
| `releases/` | 每个版本的更新与修复内容 | 发版、追回归范围 |
| `architecture/` | 代码结构现状（目录职责与已知债务）与目标架构图 | 放新文件、讲清整体结构时 |
| `proposals/` | 待批的交互提案（HTML，浏览器打开） | 评审界面方案 |
| `archive/` | 已不参与代码、留作追溯的脚本与清单 | 追溯旧改动时 |

## 各篇

| 文件 | 内容 | 状态 |
|---|---|---|
| [decisions/adr.md](decisions/adr.md) | 全部架构决策，按编号排列 | 生效中，改动需追加新条目 |
| [architecture/README.md](architecture/README.md) | 目录属于哪一环、管什么，以及已知债务 | 生效中，目录变动需同步 |
| [plans/data-separation.md](plans/data-separation.md) | 数据分离结构：程序 / 运行时 / 个人数据三根分离，开发与正式隔离，迁移与恢复的结构安全约束 | 已实施（2026-12-05） |
| [plans/borrowed-ideas.md](plans/borrowed-ideas.md) | 借鉴可可写作的审批台账，逐条批准才落地 | 生效中 |
| [plans/canvas-selection.md](plans/canvas-selection.md) | 画布选型：React Flow + 自建注入层 | 已决策，整窗嵌入方案批准后由下条取代 |
| [plans/ai-canvas-embed.md](plans/ai-canvas-embed.md) | AI Canvas 整窗嵌入：四类节点、Starmix 预设生成桥、保留能力与阶段计划 | 执行中，Phase 0 已通过 |
| [plans/ai-canvas-inline-media-autosave.md](plans/ai-canvas-inline-media-autosave.md) | 画布内联媒体导致自动保存失败：链路、边界、修复方案与验收 | 已修（2026-12-04），回归见下条 |
| [plans/ai-canvas-external-asset-autosave.md](plans/ai-canvas-external-asset-autosave.md) | 画布「无法将外部素材复制到新项目」导致自动保存失败：归属判定链路、回归来源、待批方案 | 待修，未改代码 |
| [plans/shots-to-canvas.md](plans/shots-to-canvas.md) | 分镜铺入集级画布：一段一视频节点、资产去重、预连线与幂等补齐 | 已实现，自检 `shots-canvas` |
| [plans/config-center.md](plans/config-center.md) | 配置中心 v1（服务、模型、密钥） | 已实现 |
| [plans/comfyui-integration.md](plans/comfyui-integration.md) | ComfyUI 接入规格与实测报告 | 通道已打通 |
| [plans/shot-splitting-mechanism.md](plans/shot-splitting-mechanism.md) | 拆镜机制改造计划：来源快照、事实规划、分组建段（语义审阅已于 2026-11-10 移除） | 执行中 |
| [plans/wuxi-skill.md](plans/wuxi-skill.md) | 武戏技能落地规划（原始资料在 `design/wuxi-src/`） | 已落地，见 `src/features/storyboard/skills/shot-split-wuxi/` |
| [plans/asset-global-style.md](plans/asset-global-style.md) | 项目全局资产风格 | 已实现，0.1.3 |
| [plans/asset-prompt-detail.md](plans/asset-prompt-detail.md) | 资产视觉细节与差异化、美术补全草稿 | 已实现，0.1.3 |
| [plans/ui-redesign.md](plans/ui-redesign.md) | 界面全面重制：逐屏盘点、胶囊形变与光晕落点、分阶段计划 | 待批 |
| [plans/theme-modes.md](plans/theme-modes.md) | 浅色 / 深色双主题：token 单源、切换机制、浅色色板与回归守卫 | 已实现，0.1.4 |
| [plans/file-structure.md](plans/file-structure.md) | 文件结构重整：四环五区、环内骨架、契约/自检/装配归位与三期迁移步骤 | 已落地五区改名、契约下沉与装配/自检归位；三期大文件拆件待续 |
| [plans/novel-split-engine.md](plans/novel-split-engine.md) | 拆镜引擎切换与小说直拆：输入、快照、专项资料与顶栏入口 | 已实现 |
| [plans/cloud-integration.md](plans/cloud-integration.md) | 云接入规划：生成记录上报字段白名单、统一主键、outbox 上报链路与接口草案、更新分发与密钥托管、30 天保留期、分阶段验收 | 部分已决（保留期、上报不可关），P1 暂缓；未改代码 |
| [releases/](releases/) | 0.1.3 / 0.1.3.1 / 0.1.3.2 / 0.1.3.4 / 0.1.3.5 | 历史记录 |
| [proposals/asset-refs.html](proposals/asset-refs.html) | 分镜里的 @资产：四条待批建议 | 待批 |
| [archive/](archive/README.md) | 已归档的一次性脚本与旧清单，逐条注明原位置与原因 | 历史留存 |

## 新增文档的规矩

- 决策进 `decisions/`，功能方案进 `plans/`，不要再放项目根。
- 面向 agent 的规则文件不放这里：放根 `agent-rules/`，与 `AGENTS.md` 同级，由 `AGENTS.md` 留指引（如 `agent-rules/ui-design-spec.md`）。
- 文件名用小写连字符，不加 `starmix-` 前缀（目录已经表明归属）。
- 文档之间的引用写相对路径。
