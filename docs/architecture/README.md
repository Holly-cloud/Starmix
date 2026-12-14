# 代码结构（现状）

这份文件回答一个问题：**某个目录属于哪一环、管什么**。
只记现状，不写理想结构；出现结构债时在这里记一条，清掉就删。

## 四环 → 目录

| 环 | 产出 | 主进程 | 界面 |
|---|---|---|---|
| 文 | 原文 / 剧本稿 | `src/features/writing/project/` `src/features/writing/screenplay/` | `ProjectsView` `ImportView` `ScriptView` |
| 图 | 资产 | `src/features/assets/extract/` `src/features/assets/generate/` | `AssetWorkspace` |
| 镜 | 分镜 | `src/features/storyboard/` | `ShotsView` `SplitDialog` |
| 画 | 成片 | `src/features/film/` `src/platform/render/` `src/platform/video/` `src/platform/comfy/` | `CanvasView` |
| 傍支 | AI Canvas 独立窗口 | `src/features/canvas/` | 画布宿主界面 |

## 目录清单

`npm test` 的 `test:structure` 会拿这张表和磁盘互相比对；新增或删除目录时同步这里。

<!-- structure:begin -->

| 目录 | 环 | 管什么 |
|---|---|---|
| `src/features/` | — | 环容器：四环 + 画布傍支，每个环自带 main / renderer，skills / test / qa 按需存在 |
| `src/features/writing/` | 文 | 文的环根：项目/集与剧本稿两个子域 |
| `src/features/writing/project/` | 文 | 项目、集、导入与查询 |
| `src/features/writing/screenplay/` | 文 | 小说 → 剧本稿转换与解析 |
| `src/features/writing/qa/` | 支撑 | 「文」环界面自检：小说导入、剧本编辑与转剧本、项目列表 |
| `src/features/assets/` | 图 | 资产域组合根：contract 与门面 index |
| `src/features/assets/extract/` | 图 | 资产档案、别名与提取 |
| `src/features/assets/generate/` | 图 | 项目全局风格、提示词、出图 |
| `src/features/assets/renderer/` | 图 | 资产工作区：AssetWorkspace 父组件与展示块（工具条 / 左栏列表 / 版本图墙 / 详情 / 提示词面板）、生成态、Lightbox |
| `src/features/assets/qa/` | 支撑 | 「图」环界面自检：抽取、定妆图、形象描述、提示词重写 |
| `src/features/storyboard/` | 镜 | 拆镜多引擎（剧本 / 小说）+ 段落/镜头 CRUD、分镜板、资产绑定、审阅 |
| `src/features/storyboard/main/` | 镜 | 取稿、规划、逐段生成、校验、段落与镜头读写 |
| `src/features/storyboard/renderer/` | 镜 | 分镜板、拆镜对话框、资产绑定 |
| `src/features/storyboard/renderer/dialog/` | 镜 | 自动拆分对话框：SplitDialog 父组件与展示块（计划表单 / 错误提示 / 复核提示与列表 / 运行胶囊 / 底栏） |
| `src/features/storyboard/qa/` | 支撑 | 「镜」环界面自检：分镜编辑、资产绑定、导出、自动拆分与多套分镜 |
| `src/features/film/` | 画 | 视频提示词拼装、参考图、成片界面与画布种子（门面 `index.ts`） |
| `src/features/film/main/` | 画 | 提示词、生成、成片存取、画布种子 |
| `src/features/film/main/seed/` | 画 | 画布种子节点布局：铺入分镜时的坐标与排布 |
| `src/features/film/main/prompt/` | 画 | 视频提示词与参考图拼装（纯文本，可离线测） |
| `src/features/film/renderer/` | 画 | 成片界面：镜头列表、预览与生成控制 |
| `src/features/film/renderer/canvas/` | 画 | 成片界面：CanvasView 父组件与展示块（页头、段列表、参考图、播放器与版本、生成面板、确认/工作流弹窗） |
| `src/features/film/test/` | 支撑 | 成片域回归（画布种子布局等） |
| `src/features/film/qa/` | 支撑 | 「画」环界面自检：成片生成/取消/空态、播放与抓帧诊断 |
| `src/features/canvas/` | 傍支 | 创作画布独立窗口：AI Canvas 宿主、生成桥、分镜画布绑定清单 |
| `src/features/canvas/renderer/` | 傍支 | 画布宿主界面（独立构建）：`host/` 宿主桥、`canvas/` 绑定索引与铺节点、`ui/` 首页与面板 |
| `src/features/canvas/qa/` | 支撑 | 画布傍支自检：AI Canvas 宿主各模式与分镜铺入集级画布 |
| `src/main/` | 支撑 | Electron 主进程入口与组合根：窗口、IPC 注册、自检调度 |
| `src/qa/` | 支撑 | 进程内界面自检流程（由 `STARMIX_QA` 触发）：流程表、公共原语；外部驱动在 `scripts/qa/qa-<流程>.mjs` |
| `src/qa/flows/` | 支撑 | 不随环走的自检流程：`shell.ts` 外壳与设置、`platform.ts` 配置/更新/重置/ComfyUI |
| `src/platform/` | — | 平台容器：跨域复用能力，不承载业务规则 |
| `src/platform/core/` | 平台 | 数据根与布局迁移、数据库、原子写、备份、输入清洗、重置清单 |
| `src/platform/config/` | 平台 | 配置与密钥（userData/config.json、secrets.json） |
| `src/platform/comfy/` | 平台 | ComfyUI 适配层：连接、协议实现与内置工作流 |
| `src/platform/video/` | 平台 | 视频后端接口、注册表与模型能力档位 |
| `src/platform/render/` | 平台 | LLM、图像/视频任务队列、技能装载 |
| `src/platform/updater/` | 平台 | 更新检查、局域网发布、地址归一、版本号与 latest.yml |
| `src/preload/` | 支撑 | contextBridge 暴露的 IPC 面 |
| `src/renderer/` | 支撑 | 界面入口：index.html（主窗口） |
| `skills/` | 支撑 | 跨域全局技能（novel-to-screenplay、novel-chapter-detect）；域内技能随 features 存放 |
| `agent-rules/` | 支撑 | 面向 agent 的规则文件，与根 `AGENTS.md` 同级；指引写在 `AGENTS.md` |
| `db/` | 支撑 | migrations（SQL）+ lib（哈希与 queries）+ migrate / seed / verify |
| `scripts/` | 支撑 | test（回归）/ qa（界面自检）/ tools（打包发布）/ support（诊断）/ fixtures（测试素材） |
| `resources/` | 支撑 | ComfyUI 内置工作流；`canvas/` 是 AI Canvas 前端构建产物（随包发布） |
| `vendor/ai-canvas/` | 支撑 | 固定提交的 AI Canvas 前端源码；只经 `scripts/tools/build-canvas.mjs` 构建，产物进 `resources/canvas/`，许可证见其 `LICENSE` |
| `design/` | 支撑 | 设计稿与图标；wuxi-src/、comfy/ 与 novel-split-reference/ 是原始资料，应用不读 |
| `build/` | 支撑 | 安装器脚本 installer.nsh |
| `.githooks/` | 支撑 | pre-commit 钩子：只跑 `test:structure` 结构回归 |
| `docs/` | 支撑 | 设计记录：decisions / plans / releases / architecture / proposals / archive |

<!-- structure:end -->

个人数据根默认在 `%APPDATA%\starmix\data`（开发 `%APPDATA%\starmix-dev\data`），不在仓库里；仓库里的 `data/` 是旧位置，首次启动迁移后不再写入。构建产物 `out/`、`release*/` 不入库，也不在上面这张表里。

## 已知债务

1. `canvas/renderer/` 由 `vendor/ai-canvas` 的独立 `tsc -b` 负责类型检查，根 `npm run typecheck` 明确排除它（两套 React Flow / Tailwind 版本不能合并编译）。画布迁回主构建前，这条检查不会出现在根类型检查里。
2. `db/migrations/0032_storyboard_format_v2.sql` 是已应用的破坏性迁移（清空旧分镜与 `media/outputs`），不能回改；`migration-policy.mjs` 已把这类迁移登记为启动前需用户确认，后续迁移按「只增不删」执行。
3. 文与镜合并成 `writing/` 后，`writing/project → storyboard` 与 `storyboard → writing/screenplay` 同时存在：环是阅读单位，依赖仍按子域检查，结构回归的成环检查不能升到环粒度。
