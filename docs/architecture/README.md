# 代码结构（现状）

这份文件回答一个问题：**某个目录属于哪一环、管什么**。
只记现状，不写理想结构；出现结构债时在这里记一条，清掉就删。

## 四环 → 目录

| 环 | 产出 | 主进程 | 界面 |
|---|---|---|---|
| 文 | 原文 / 剧本稿 | `src/features/project/` `src/features/script/` `src/features/split/` | `ProjectsView` `ImportView` `ScriptView` |
| 图 | 资产 | `src/features/asset/extract/` `src/features/asset/generate/` | `AssetWorkspace` |
| 镜 | 分镜 | `src/features/split/` | `ShotsView` `SplitDialog` |
| 画 | 成片 | `src/features/compose/` `src/features/creation-canvas/` `src/platform/render/` `src/platform/video/` `src/platform/comfy/` | `CanvasView` |

## 目录清单

`npm test` 的 `test:structure` 会拿这张表和磁盘互相比对；新增或删除目录时同步这里。

<!-- structure:begin -->

| 目录 | 环 | 管什么 |
|---|---|---|
| `src/features/` | — | 环容器：业务域，每个域自带 main / renderer，skills / test / contract / index 按需存在 |
| `src/features/asset/` | 图 | 资产域组合根：contract 与门面 index |
| `src/features/asset/extract/` | 图 | 资产档案、别名与提取 |
| `src/features/asset/generate/` | 图 | 项目全局风格、提示词、出图 |
| `src/features/compose/` | 画 | 视频提示词拼装、参考图与成片界面（门面 `index.ts`；与 `creation-canvas` 独立窗口区分） |
| `src/features/creation-canvas/` | 画 | 创作画布独立窗口：AI Canvas 宿主、生成桥、画布目标清单（首页用）、旧画布迁移 |
| `src/features/creation-canvas/renderer/` | 画 | 画布宿主界面（独立构建）：`host/` 宿主桥、`canvas/` 铺节点与迁移、`ui/` 首页与面板 |
| `src/features/project/` | 文 | 项目、集、导入与查询 |
| `src/features/script/` | 文 | 小说 → 剧本稿转换与解析 |
| `src/features/split/` | 镜 | 拆镜多引擎（剧本 / 小说）+ 段落/镜头 CRUD、分镜板、资产绑定、审阅 |
| `src/main/` | 支撑 | Electron 主进程入口与组合根：窗口、IPC 注册、自检调度 |
| `src/qa/` | 支撑 | 进程内界面自检流程（`qa.ts` 的 `run*Qa`，由 `STARMIX_QA` 触发）；外部驱动在 `scripts/qa/qa-<流程>.mjs` |
| `src/platform/` | — | 平台容器：跨域复用能力，不承载业务规则 |
| `src/platform/core/` | 平台 | 路径、数据库、原子写、备份、输入清洗、重置清单 |
| `src/platform/canvas/` | 平台 | 画布连线结构规则：素材位、类型兼容、存盘校验（界面与主进程共用） |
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

运行期的 `data/`（starmix.db 与 media/）与构建产物 `out/`、`release*/` 不入库，也不在上面这张表里。

## 已知债务

1. 旧画布渲染层、保存 / 运行 / H3 转化 / 素材下载等 IPC 与 `runCanvasH3Qa` 已删除；`creation-canvas` 主进程只保留新画布需要的只读迁移（`getCreationCanvas`）、资产列表与生成服务解析。下一步可在旧项目迁移完成后移除迁移读取。
2. `creation-canvas/renderer/` 由 `vendor/ai-canvas` 的独立 `tsc -b` 负责类型检查，根 `npm run typecheck` 明确排除它（两套 React Flow / Tailwind 版本不能合并编译）。画布迁回主构建前，这条检查不会出现在根类型检查里。
