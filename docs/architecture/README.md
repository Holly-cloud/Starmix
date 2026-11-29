# 代码结构（现状）

这份文件回答两个问题：**某个目录属于哪一环、管什么**，以及**哪些地方还是债**。
只记现状，不写理想结构；债务清掉一条就删一条。

## 四环 → 目录

| 环 | 产出 | 主进程 | 界面 |
|---|---|---|---|
| 文 | 剧本稿 | `src/features/project/` `src/features/script/` `src/features/split/` | `HomeView` `ImportView` `ScriptView` |
| 图 | 资产 | `src/features/asset/extract/` `src/features/asset/generate/` | `AssetWorkspace` |
| 镜 | 分镜 | `src/features/split/` `src/features/canvas/` | `ShotsView` `SplitDialog` |
| 画 | 成片 | `src/features/canvas/` `src/platform/render/` `src/platform/video/` `src/platform/comfy/` | `CanvasView` |

## 目录清单

`npm test` 的 `test:structure` 会拿这张表和磁盘互相比对；新增或删除目录时同步这里。

<!-- structure:begin -->

| 目录 | 归属 | 管什么 |
|---|---|---|
| `src/features/` | 环容器 | 业务域：每个域自带 main / renderer，skills / test / contract / index 按需存在 |
| `src/features/asset/` | 图 | 资产域组合根：contract 与门面 index |
| `src/features/asset/extract/` | 图 | 资产档案、别名与提取 |
| `src/features/asset/generate/` | 图 | 项目全局风格、提示词、出图 |
| `src/features/canvas/` | 镜 + 画 | 段落镜头、视频生成、成片画布（跨两环，见已知债务） |
| `src/features/creation-canvas/` | 画（傍支） | 创作画布独立窗口：节点、连线、编辑浮层、本地持久化 |
| `src/features/project/` | 文 | 项目、集、导入与查询 |
| `src/features/script/` | 文 | 小说 → 剧本稿转换与解析 |
| `src/features/split/` | 镜 | 拆镜：切块、规划、任务、上下文、审阅、来源快照 |
| `src/main/` | 支撑 | Electron 主进程入口 |
| `src/platform/` | 平台容器 | 跨域复用能力，不承载业务规则 |
| `src/platform/core/` | 平台 | IPC 注册、路径、数据库、原子写、备份、输入清洗 |
| `src/platform/config/` | 平台 | 配置与密钥（userData/config.json、secrets.json） |
| `src/platform/comfy/` | 平台 | ComfyUI 适配层：连接、协议实现与内置工作流 |
| `src/platform/video/` | 平台 | 视频后端接口与注册表 |
| `src/platform/render/` | 平台 | LLM、图像/视频任务队列、技能装载 |
| `src/platform/updater/` | 平台 | 更新检查、局域网发布、地址归一 |
| `src/platform/qa/` | 平台 | 界面自检流程（STARMIX_QA） |
| `src/preload/` | 支撑 | contextBridge 暴露的 IPC 面 |
| `src/renderer/` | 支撑 | 界面入口：index.html（主窗口）+ creation.html（创作画布独立窗口） |
| `skills/` | 支撑 | 跨域全局技能（novel-to-screenplay）；域内技能随 features 存放 |
| `db/` | 支撑 | migrations（SQL）+ lib（哈希）+ migrate / seed / verify |
| `scripts/` | 支撑 | test（回归）/ qa（界面自检）/ tools（打包发布）/ support（诊断）/ fixtures（测试素材） |
| `resources/` | 支撑 | ComfyUI 内置工作流（唯一一套，随包发布） |
| `design/` | 支撑 | 设计稿与图标；wuxi-src/ 与 comfy/ 是原始资料，应用不读 |
| `build/` | 支撑 | 安装器脚本 installer.nsh |
| `docs/` | 支撑 | 设计记录：decisions / plans / releases / architecture / proposals / archive |

<!-- structure:end -->

运行期的 `data/`（starmix.db 与 media/）与构建产物 `out/`、`release*/` 不入库，也不在上面这张表里。

## 已知债务

这些是已经存在、还没处理的结构问题。新代码不要顺着它们继续长；处理掉一条就删一条，并同步删 `scripts/test/test-structure.mjs` 里对应的例外。

- **D1 平台反向引用**：`platform/video/videobackends-api.ts` 引用画域的参考图编码；`platform/render/skills.ts` 引用镜域的段落解析与检查器；`platform/render/tasks.ts` 引用三个域的取消函数。
- **D2 组合根在平台层**：`platform/core/ipc.ts` 汇总所有域，应搬到 `src/main/ipc.ts`。
- **D3 自检编排在平台层**：`platform/qa/qa.ts` 应搬到 `src/qa/`，并消除与 `scripts/qa/` 的同名歧义。
- **D4 域间成环**：split 与 canvas 互相依赖（`split/main/preparation.ts`、`split/main/apply.ts`、`split/renderer/SplitDialog.tsx` 与 `canvas/main/shots.ts`、`canvas/renderer/ShotsView.tsx`）。
- **D5 跨环目录**：`src/features/canvas/` 同时装镜（`shots.ts` / `ShotsView`）与画（`videogen.ts` / `CanvasView`），且与 `creation-canvas` 名称混淆。
- **D6 缺门面**：`project`、`script`、`canvas` 没有 `index.ts`，外部直接 import 它们的 `main/`。
- **D7 共享查询位置**：`db/lib/canvas-queries.mjs` 未按领域归入 `queries/` 子目录。
- **D8 外壳组件杂物间**：`renderer/src/components/` 混入只服务单域的组件（`base-node`、`button-edge`、`node-status-indicator`、`zoom-slider`、`Lightbox`）。
- **D9 平台根部散模块**：`platform/reset.mjs`、`version.mjs`、`latest-yml.mjs` 不在能力子目录下。
- **D10 门面漏口**：`platform/core/ipc.ts` 绕过 `creation-canvas/index.ts` 直接 import `main/window`（随 D2 一起处理）。
- **D11 命名不一致**：`splitjob.ts`、`splitplan.ts`、`videogen.ts`、`imagegen.ts`、`nodeTypes.ts` 未用连字符，单独一轮处理。
