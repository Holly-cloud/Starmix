# AI Canvas 整窗嵌入 Starmix · 方案

> 日期：2026-12-04
> 状态：Phase 8 完成（输出历史、资产回存、启动恢复、@ 提及、参数裁剪、旧画布 IPC 清理均已收口）
> 关联：`plans/canvas-selection.md`（2026-11-01 选型结论被本次取代）、`decisions/adr.md`（批准后追加）
> 外部项目：`https://github.com/Tenney95/AI-Canvas-tauri`，固定提交见 `vendor/ai-canvas/PINNED.md`

---

## 一、结论

用外部项目的**前端**替换 Starmix 现有创作画布，作为独立窗口运行；不引入它的 Tauri/Rust 层。

- 画布、节点、连线、分组、多选、小地图、右键菜单沿用 AI Canvas。
- 只保留四类节点：图片生成、视频生成、文本、资产图片。
- 生成全部走 Starmix：图片/视频预设（`PROVIDER_PRESETS`）、任务队列、项目风格、媒体落盘。
- 保留原画布的：资产库与资产绑定、H3 提示词转化、项目风格、视频素材位、运行历史与下载。
- 分发性质：**仅内部 / 自用**。保留外部项目 `LICENSE`、版权与来源说明；若将来对外分发，先取得作者书面授权，本方案作废。

这条路线与 `plans/canvas-selection.md` 的两个前提相反（当时按"对外分发的商业产品"评估，且结论是"不选带生成引擎的完整应用"）。本次由用户明确选择整窗嵌入、仅内部使用，故以本文件为准。

---

## 二、已核实的事实

| 项 | 外部 AI Canvas | Starmix |
|---|---|---|
| 桌面壳 | Tauri 2 + Rust | Electron |
| 画布 | React Flow **12** | React Flow **13** |
| 样式 | Tailwind **3** | Tailwind **4** |
| 状态 | Zustand 5（slice 化） | React 本地状态 |
| 持久化 | IndexedDB + Tauri FS | SQLite + 项目媒体目录 |
| 规模 | 3,161 文件；components ≈11.9 万行、services ≈15.7 万行 | 画布域约 3 千行 |
| Tauri 耦合 | 180 个前端文件直接 import `@tauri-apps/api` | — |
| 许可证 | 源码可用；允许内部使用与作为组件集成；禁止商业再分发 | — |

关键替换缝：

1. **生成**：节点最终落到 `services/ai/generateImage.ts` 的 `generateImage(params, signal, beforeSubmit)` 与 `generateVideo.ts` 的 `generateVideo(...)`。两个函数签名固定，可整体改写为 IPC 调用，节点层不用动。
2. **资产**：外部资产图的节点类型是 `source-image`，节点 `data.src` 承载图片地址；资产库是 `store/dramaAssets`。可新增 Starmix 资产分组，写入同一节点类型。
3. **入口**：`App.tsx` 把 Header / Sidebar / 设置 / 项目库 / Agent / 视频剪辑全部装配在一起。整窗嵌入时**不直接用 `App.tsx`**，另写一个只渲染 `Canvas` 的宿主入口，减少 Tauri 兼容面。

---

## 三、目标形态

### 3.1 窗口与项目

- 替换 `creation-canvas` 的窗口打开逻辑：仍由 Starmix 主进程创建独立 BrowserWindow，加载构建后的 AI Canvas 前端。
- 一个 Starmix 项目对应一份画布文档；画布文档存外部 IndexedDB，键加前缀 `starmix:<projectId>`，首次打开自动创建。
- 外部项目库、剧集、会话标签全部隐藏；项目上下文由宿主注入，不在画布内切换。
- 不保留"剧集 / 段落绑定"（本次未选）。

### 3.2 节点

| 保留 | 外部类型 | 说明 |
|---|---|---|
| 图片生成 | `ai-image` | 参数面板接 Starmix 图片预设 |
| 视频生成 | `ai-video` | 参数面板接 Starmix 视频预设与能力表 |
| 文本 | `ai-text` / `source-text` | 可连到生成节点作为提示词输入 |
| 资产图片 | `source-image` | 新增 Starmix 资产来源，保留 `assetId / versionId / imageId` |

不注册：音频、帧动画、Markdown、分镜、镜头表、全景、3D 导演台、插件节点、AI 应用、Agent、MCP、内置视频剪辑、剧本工作台、云同步。

### 3.3 生成桥

外部两个生成函数改为调用宿主：

```ts
// vendor/ai-canvas/src/services/ai/generateImage.ts（改写后）
export async function generateImage(params, signal, beforeSubmit) {
  beforeSubmit?.()
  return window.starmixCanvas.generateImage(toHostInput(params, signal))
}
```

宿主侧新增中立接口，从现有 `creation-canvas/main/canvas.ts` 抽出可复用的提交流程：

- `generateCanvasImage(input)`：预设 id、提示词、比例、尺寸、参考图、张数 → 复用 `platform/render` 与图片后端 → 返回本地文件路径与可显示 URL。
- `generateCanvasVideo(input)`：预设 id、提示词、比例、时长、首帧/尾帧/参考图/参考音频 → 复用 `platform/video` 能力表与任务轮询。
- 取消：沿用现有任务取消通道。
- 进度：新增 `canvas:progress` 推送，或复用 `onCreationCanvasProgress`。

参数映射：

| 画布侧 | Starmix 侧 |
|---|---|
| 节点所选模型 | `providerId`（只能来自图片/视频预设新增的服务） |
| `aspectRatio` | `aspectRatio`，视频再经 `ratioOf(..., caps.ratioMode)` |
| `resolution` / `imageSize` | `imageSize`，按预设能力表校验 |
| `duration` | `durationSeconds`，按 `caps.maxSeconds` 截断并提示 |
| 连入的图片节点 | 参考图文件列表；视频按素材位分首帧/尾帧/参考图 |
| `signal` | 主进程 AbortController，窗口关闭时统一取消 |

项目风格与 H3 技能都在 Starmix 主进程完成，画布只传 `projectId` 与用户提示词，避免把风格逻辑复制一份。

### 3.4 资产库与绑定

- 画布内新增"Starmix 资产"面板，数据来自 `listCreationCanvasAssets(projectId)` 与 `listAssetVersions(projectId)`。
- 拖入画布生成 `source-image` 节点，节点 `data` 写入 `{ starmix: { assetId, versionId, imageId }, src }`。
- 生成时识别带 `starmix` 标记的引用，直接传文件路径，不经过外部的文件服务。
- 打开画布时校验资产版本是否仍存在；缺失按现有"缺失素材"样式标记，不阻断生成。

### 3.5 提示词与运行历史

- H3 提示词转化：工具栏按钮调用 Starmix 技能，返回改写后的提示词；外部自带的润色入口隐藏，避免两套模型配置。
- 运行历史：沿用外部节点历史（缩略图、参数、重新生成），产物写入 Starmix 项目媒体目录；下载走 Starmix 的保存对话框。
- 视频素材位：连线菜单增加"首帧 / 尾帧 / 参考图 / 参考音频"，写进边 `data.slot`；生成前按能力表校验数量，超出时在节点上报错。

---

## 四、目录与构建落点

外部前端与 Starmix 的 React Flow、Tailwind 大版本不兼容，**不并入 Starmix 的单次 Vite 构建**，改为独立构建：

| 落点 | 内容 | 说明 |
|---|---|---|
| `vendor/ai-canvas/` | 固定提交的前端源码 + LICENSE + PINNED.md | 新增顶层目录，属于对"默认不新增顶层目录"的有意偏离，需登记 |
| `vendor/ai-canvas/starmix/` | 宿主入口、Tauri 兼容层、生成桥、资产桥 | 只在这里改，尽量不动上游文件 |
| `resources/canvas/` | 独立构建产物（`index.html` + assets） | 运行时由主进程加载；不进 asar，走 `extraResources` |
| `scripts/tools/build-canvas.mjs` | 独立构建脚本 | 接入 `npm run dist` 与发版流程 |
| `src/features/creation-canvas/main/` | 窗口、IPC、生成编排 | 旧渲染层在功能对齐后删除 |

构建脚本要点：

- 使用外部项目自己的 Vite + Tailwind 3 配置，`base: './'`。
- 入口换成 `starmix/main.tsx`：只挂 `Canvas`、资产面板、预设选择器，不加载 `App.tsx`。
- 产物输出到 `resources/canvas`；开发态与打包态用同一路径解析，沿用现有"文件存在性判断"而非 `app.isPackaged`。
- 若 `file://` 下模块或媒体加载受限，由主进程注册只读自定义协议（如 `starmix-canvas://`），不改构建产物结构。

---

## 五、宿主桥契约（草案）

preload 暴露最小面，不把任意文件系统能力交给画布：

```ts
interface StarmixCanvasApi {
  getContext(): Promise<{ projectId: string; projectName: string; canvasId: string }>
  listMediaPresets(): Promise<{ image: MediaPreset[]; video: MediaPreset[] }>
  generateImage(input: CanvasImageInput): Promise<CanvasMediaResult>
  generateVideo(input: CanvasVideoInput): Promise<CanvasMediaResult>
  cancel(jobId: string): Promise<void>
  onProgress(listener: (event: CanvasProgressEvent) => void): () => void
  listAssets(): Promise<CanvasAsset[]>
  transformPrompt(input: { prompt: string; kind: 'image' | 'video' }): Promise<string>
  saveOutput(input: { filePath: string; suggestedName: string }): Promise<string | null>
}
```

Tauri 兼容层只实现画布真正调用到的命令，白名单化；未实现的命令统一抛错并把命令名打到窗口日志，作为 Phase 2 的补线清单。不实现 shell、updater、global-shortcut、本地模型、插件运行时。

---

## 六、阶段计划

### Phase 0 · 可行性探针（先做，不写正式代码）

目的：验证"外部前端能在 Electron 里独立跑起来，并且生成能走 Starmix"。

1. 用外部项目现有 web 入口构建一次，确认 `npm run build` 不依赖 Rust。
2. 在临时 Electron 窗口加载产物，打开图片、视频、文本、资产四类节点，记录缺失的 Tauri 命令。
3. 用 Starmix 现有预设跑一次真实图片生成，确认密钥、网关、落盘与回显。

通过标准：四类节点能渲染与编辑；至少一条图片生成从画布到落盘闭环；缺失命令清单可枚举。
不通过：若生成链路因网关或凭据不可用，先停在这里，把卡点写回本文件，不进入 Phase 1。

#### Phase 0 实测结果（2026-12-04）

| 项 | 结果 |
|---|---|
| 依赖安装 | `npm ci` 成功，411 个包 |
| 独立构建 | `npm run build`（`tsc -b && vite build`）exit 0，18.4s |
| 产物 | `dist` 34.4 MB（含 screenshot、字体、插件宿主等） |
| Electron 加载 | 成功；`__TAURI_INTERNALS__` 为 false，走浏览器降级路径 |
| 画布挂载 | `.react-flow` 与 `.react-flow__pane` 均出现 |
| 节点渲染 | 文本、图像、视频三种节点创建成功；文本节点选中后操作浮层挂在节点下方 |
| 持久化 | IndexedDB 正常写入，重开项目后节点保留 |
| 渲染层报错 | 仅一条非致命：`[窗口尺寸] 监听失败: Cannot read properties of undefined (reading 'metadata')`，来自 Tauri 窗口 API |
| 弹窗 | 首次启动有「AI Canvas 完全免费」声明；写入 localStorage 标记后不再出现 |

Tauri 兼容面统计（前端文件）：

| 模块 | 引用文件数 |
|---|---|
| `@tauri-apps/api/core`（invoke） | 115 |
| `@tauri-apps/plugin-fs` | 49 |
| `@tauri-apps/plugin-dialog` | 20 |
| `@tauri-apps/api/window` | 7 |
| `@tauri-apps/api/event` | 5 |
| `@tauri-apps/api/path` | 4 |
| `@tauri-apps/api/app` | 2 |
| `@tauri-apps/api/webview` | 1 |

生成入口：图片和视频节点最终都走 `services/generationService.ts` 的 `executeGeneration(nodeId, ...)`；更底层是 `generateImage` / `generateVideo`。桥接应优先替换 `executeGeneration` 内的模型解析与提交，而不是逐个改节点。

未完成：真实图片生成尚未跑。它需要先实现 Starmix IPC 桥，且会产生一次模型费用；留到 Phase 4 与生成桥一起验收。

### Phase 1 · 固定上游与独立构建

- 复制前端源码到 `vendor/ai-canvas`，删 `src-tauri`、移动端图标、与画布无关的资源。
- 写 `PINNED.md`（提交号、同步步骤、删除了什么）与 `NOTICE`。
- 写 `build-canvas.mjs`，产出 `resources/canvas`；登记到 `docs/architecture/README.md` 与打包配置。
- 完成标准：`npm run canvas:build` 可重复产出；`npm test` 结构回归通过。

已完成（2026-12-04）：

- 上游固定提交 `70a153bdd6b51e0a9479d10863d318bfd018cce6`，前端源码 1,664 个文件、36.7 MB。
- `npm run canvas:build` 成功，产物 `resources/canvas` 34.4 MB。
- `file://` 直接加载产物通过；IndexedDB、资源与工作流播种正常。
- 结构回归 10 项通过。
- 本地修改：移除 `postinstall`、新增 `build:starmix`、恢复 `comfyui-portable.json` 与 `插件开发规范.md` 两个构建引用。

### Phase 2 · 宿主窗口与兼容层

- 新入口只渲染 `Canvas` + 资产面板 + 预设选择器。
- preload 桥、窗口创建、项目上下文注入。
- 按 Phase 0 清单补齐命令；其余抛错。
- 完成标准：窗口可打开、拖拽/缩放/连线/分组/持久化正常；关闭重开节点位置不丢。

### Phase 2 实测结果（2026-12-04）

- 新增宿主入口 `vendor/ai-canvas/starmix/main.tsx`：初始化 store、按 `projectId` 创建/切换画布项目、只渲染 `Canvas`，并挂载自动保存。
- 新增窗口 `src/features/creation-canvas/main/ai-canvas-window.ts`，按 `canvas/index.html`（打包）或 `resources/canvas/index.html`（开发）加载。
- 过渡开关：`STARMIX_AI_CANVAS=1` 时旧窗口改走新画布；默认仍走旧画布，Phase 6 对齐后删除。
- 自检入口：`STARMIX_QA=ai-canvas` 打开新窗口、建一个文本节点、关闭重开。
- 实测：画布挂载 = true；建节点 = true；重开后节点保留 = true；截图在 `.tmp/qa/qa-ai-canvas*.png`。

### Phase 3 · 裁剪节点与外壳

- 只注册四类节点；移除其余节点注册、菜单项、依赖与懒加载入口。
- 隐藏外部 Header、Sidebar、项目库、设置、Agent、聊天、视频剪辑、云同步入口。
- 完成标准：构建产物中不再包含被裁节点的入口；四类节点从右键菜单可创建。

### Phase 3 实测结果（2026-12-04）

- `Canvas` 的 `nodeTypes` 只保留：生成/源文本、生成/源图像、生成/源视频、分组、画布笔记；音频、动画、全景、Markdown、分镜、镜头表、3D 导演台、插件、AI 应用不再注册。
- 右键菜单只保留生成文本 / 图像 / 视频与源文本 / 图像 / 视频；插件节点与宫格分镜入口隐藏。
- 自检 `STARMIX_QA=ai-canvas` 仍通过：挂载、建节点、关闭重开保留均为 true。
- 说明：部分已移除节点的懒加载 chunk 仍被其他模块静态引用，构建产物里可能残留文件，但界面与菜单不再有入口。

### Phase 4 · 生成桥与预设

- 抽出 `generateCanvasImage` / `generateCanvasVideo`，供新旧画布共用。
- 改写外部两个生成函数为 IPC；模型选择器只列 Starmix 已添加的图片/视频服务。
- 进度、取消、错误回显、产物落盘。
- 完成标准：图片与视频各跑通一次；切换预设后请求参数正确；取消后节点状态可恢复。

### Phase 4 实测结果（2026-12-04）

- 新增 preload `window.starmixCanvas`：`generateImage` / `generateVideo` / `cancelGeneration` / `listMediaPresets` / `onProgress`。
- 新增主进程 `ai-canvas-generation.ts`：复用 Starmix 的图片 / 视频服务解析、项目风格、`submitTask` / `waitForTask` / 视频后端与媒体落盘；输出保存到 `mediaRoot()/ai-canvas/<canvasId>/outputs/`。
- 外部 `generationService.executeGeneration` 在入口处识别 Starmix 宿主，图片 / 视频节点直接走桥，跳过外部模型目录与原生素材规范化。
- 图片闭环已验证：本地模拟图像服务 → IPC → 预设解析 → 落盘 → 节点 `imageUrl` → 画布显示，`success: true`，截图在 `.tmp/qa/qa-ai-canvas-image.png`。
- 图片结果原以 data URL 回显，Phase 5 已改为 `starmix-media://`：协议补 `corsEnabled` / `supportFetchAPI` 与 CORS 响应头，上游预览缓存白名单加入该协议后，图片预览与缩略图正常，磁盘文件不再重复进 IndexedDB。
- 真实图片预设未执行：访问真实配置与密钥需要用户显式批准；本次用仓库自带的本地模拟图像服务验证完整链路，不消耗真实配额。

#### Phase 4b 视频验收（2026-12-04）

- 自检新增 `STARMIX_AI_CANVAS_VIDEO=1`：建视频节点 → 写提示词 → 用 `mockVideoServer` 生成 → 校验节点状态与播放。
- 实测：`success: true`，落盘 `mediaRoot()/ai-canvas/<canvasId>/outputs/*.mp4`，点开播放器后 `<video>` 元数据为 640×360 / 10 秒，无错误，截图在 `.tmp/qa/qa-ai-canvas-video.png`。
- 修复媒体协议：`starmix-media` 之前只注册了 `standard/secure/stream`。画布的 `<video crossOrigin="anonymous">` 按 CORS 取流，请求到不了 `protocol.handle`，播放器报 error 4。补 `corsEnabled` 与响应头 `Access-Control-Allow-Origin` 后正常；`STARMIX_MEDIA_LOG=1` 可见 206 Range 请求。

### Phase 5 · 保留能力

- 资产面板与 `source-image` 绑定、缺失检测。
- H3 提示词转化、项目风格（主进程注入）。
- 视频素材位与能力校验。
- 运行历史、下载、重新生成。
- 完成标准：原画布这四项能力逐条对照通过。

#### Phase 5 进展（2026-12-04）

- 媒体读取：`starmix-media` 补 `corsEnabled` / `supportFetchAPI` 与 CORS 响应头，上游图片预览白名单加入该协议。图片与视频都用协议地址显示，不再把图转 data URL 存进 IndexedDB。
- 连线参考：生成桥用 `collectConnectedReferenceMedia` 收集连入的图片；视频优先读节点上手动选的 `videoReferences`（首帧 / 尾帧 / 参考图），没有手选时退回连线顺序。
- 宿主契约新增 `referenceUrls`、`firstFrameUrl`、`lastFrameUrl`；图片引用在主进程转 data URL 提交，视频引用直接以文件路径交给视频后端，Comfy 后端把首尾帧并入参考图。
- 自检复跑：图片 `success: true` 且节点渲染成功；视频 `success: true`，播放器 640×360 / 10 秒无错误。结构回归 10 项通过。
- 资产库面板已接：画布顶部「资产」按钮打开右侧抽屉，列出当前项目资产缩略图；点选后在视口中央创建 `source-image`，节点数据写入 `{ assetId, versionId, imageId }` 与 `starmix-media` 地址，生成时作为连线参考。
- 资产面板自检：`STARMIX_AI_CANVAS_ASSETS=1` 打开真实项目（只读资产），校验面板、缩略图与节点插入后自动删除测试节点；截图 `.tmp/qa/qa-ai-canvas-assets-panel.png`。
- 下载/另存为已接：上游右键「保存为」在 Electron 里改走宿主系统保存对话框，由主进程按 `filePath` / `starmix-media` 地址复制到目标；`STARMIX_AI_CANVAS_SAVE_DIR` 仅供自检跳过对话框，已验证图片落盘（25,589 B）。
- H3 提示词转化已接：视频节点提示词操作行新增「H3」按钮，主进程复用 `h3-prompt` 技能与用途绑定；自检只验证桥就绪（空提示词在调模型前被拒），真实转化需用户显式批准消耗模型配额。
- 输出历史已接：生成成功后写入上游输出历史，画布「输出历史」可回看；自检确认记录条数增加。
- 未完成：H3 真实模型转化尚未跑；旧画布渲染层与 `creation.html` 入口仍保留，删除前需用户确认。

### Phase 6 · 迁移与替换

- 旧 SQLite 画布文档一次性转换到新画布文档（四类节点一一对应）。
- 删除旧渲染层与不再使用的 IPC；保留生成编排。
- 更新 `docs/architecture/README.md`、ADR、`docs/README.md`。
- 完成标准：旧项目打开后节点、连线、坐标、历史完整；结构回归与类型检查通过。

#### Phase 6 实测结果（2026-12-04）

- 旧画布迁移：首次为新项目创建画布文档时读取旧 SQLite 画布，图片 → `ai-image`、视频 → `ai-video`、资产图 / 本地图 → `source-image`，坐标与连线保留，视频连线按 `slot` 改写成 `videoReferences`。
- 自检 `STARMIX_AI_CANVAS_MIGRATE=1`：旧画布 2 个节点迁入后类型与位置正确，截图 `.tmp/qa/qa-ai-canvas-migrate.png`。
- 窗口切换：`openCreationCanvasWindow` 统一委托给 AI Canvas 宿主，`STARMIX_AI_CANVAS` 过渡开关已移除；自检改为走统一入口并复跑通过。
- 宿主补齐：`starmix/main.tsx` 在 Canvas 外补挂 `AINodeDialog` 与 `Toast`（上游由 `App.tsx` 装配）。缺这两块时点生成节点只会选中、没有提示词与生成浮层；自检已确认点击空节点会弹出 `.ai-dialog-float`。
- 预设与入口收口：节点底部改用 Starmix 图片/视频服务下拉（写入 `providerId`），隐藏 `/` 预设与 AI 润色；右键菜单隐藏 Photoshop / 剪映 / Premiere / 文件夹 / 复制媒体等 Tauri 入口。自检走「点节点 → 选服务 → 点发送」，`success: true` 且 `providerId` 已写入节点。
- 待处理：`src/features/creation-canvas/renderer/`、`src/renderer/creation.html` 与 `creation` 构建入口已按用户确认删除；`creation-canvas` 主进程里只服务旧画布、现在仅自检 `runCanvasH3Qa` 在用的保存/运行/旧 H3/素材下载函数与 IPC 尚未清理，已登记到 `docs/architecture/README.md` 的「已知债务」。

### Phase 7 · 验收

- `npm run typecheck`、`npm run build`、`npm test`。
- 手工矩阵：四类节点 × 新建/编辑/生成/取消/重启恢复；图片与视频预设各两条；资产缺失；H3 转化。
- 安装包内验证：`resources/canvas` 存在、协议可加载、媒体可写。

#### Phase 7 自动验收（2026-12-04）

- `npm run typecheck`、`npm run build`、`npm run canvas:build`、`npm test` 全部通过（`test-asset-workflow` 的 Electron stub 补了 `nativeImage`，因为资产测试会经项目门面拖入画布生成模块）。
- 自检：图片生成、视频生成与播放、资产面板、旧画布迁移、统一窗口入口均通过；截图在 `.tmp/qa/`。
- 手工矩阵与安装包内验证在 Phase 8 补齐；真实 H3 转化与真实图片 / 视频预设仍未跑。

### Phase 8 · 接班收口（2026-12-04）

- 输出历史：宿主挂上 `OutputHistoryPanel`，画布顶部新增「输出历史」入口；生成成功后记录仍写入同一份历史。
- 资产：资产面板支持点击插入与拖拽入画布，落点即节点位置；图片节点工具栏新增「存为资产版本」，选择资产后把当前图复制进资产媒体目录并登记为版本图。
- 启动失败：画布启动错误页提供「重试」与「新建空白画布」，不再只有一行错误文本。
- @ 提及：提示词里的节点引用在提交前改写成 `{image N}`，对应图片按顺序进入参考图列表；编辑器里仍显示带缩略图的引用芯片。
- 裁剪：宿主内隐藏相机参数、参考角色、批量张数、宫格/超分/主体识别/扩图/反推提示词等未接线入口；工具栏只保留能跑通的项。
- 进度：移除 `ai-canvas:generation-progress` 推送与订阅，生成按钮只表达运行/取消。
- H3：视频提示词操作行按钮改为「H3 转化」，空提示词不发模型。
- 旧画布清理：删除保存画布、运行节点、旧 H3 转化、旧素材保存/下载等 IPC 与主进程函数，以及 `runCanvasH3Qa`；只保留只读迁移、资产列表与生成服务解析。
- 迁移维持现状：不迁移历史 runs，也不扩展多项目迁移；旧项目按首次打开时一次性读取。

#### Phase 8 验收（2026-12-04）

- `npm run typecheck`、`npm run build`、`npm run canvas:build`、`npm test`（含结构回归）、`npm run test:structure` 全部通过。
- 自检：图片生成 + 输出历史入口 + @ 提及改写 + 资产保存桥、视频生成与播放、资产面板、节点弹层、旧画布迁移均通过。
- 安装包：`npm run pack:trial` 成功，`win-unpacked/resources/canvas/index.html` 存在（250 个文件，约 23.9 MB）；在打包后的 exe 里复跑图片生成自检，协议读取、媒体落盘与另存为均通过。
- 仍待人工确认：真实图片 / 视频预设各生成一次，以及真实 H3 模型转化（需要用户批准消耗配额）。

### Phase 9 · 视频参数接服务能力（2026-12-04）

- 问题：参数面板拿不到 Starmix 服务的能力，整段落到上游通用分支——时长是上游的 2–15 秒、参考帧无条件给「首帧 / 中间帧 / 尾帧」、分辨率与宽高比不显示；「H3 转化」对任何视频节点都出现，点了必报「只有 minimax-h3 支持」。另有一处口径不一致：面板选宽高比写 `seedanceRatio`，提交读 `aspectRatio`，选了不生效。
- 改法：
  - 新增 `src/platform/video/canvas-capability.mjs`：把「一条视频服务 → 画布能显示的参数」收成一处，判据复用 `models.mjs` / `caps.mjs` / `comfyCapsOf` / `isH3PromptModel`，不建第二张能力表。
  - `ai-canvas:media-presets` 每条视频服务多返回 `video` 能力（时长区间、分辨率与 `resolutionMaxSeconds`、画幅、`frameRoles`、参考图上限、`promptSkill`），并补 `defaultVideoId`；节点没选服务时按同一条兜底。
  - 画布侧新增 `vendor/ai-canvas/starmix/video-capability.ts`，把能力映射成上游 `VideoModelCapability` 形状，`VideoParamSelector` 在宿主里优先用它；未登记服务走 Starmix 的 `capsOf`，不再用上游的 2–15 秒。
  - 时长滑杆按服务区间与当前分辨率收窄，越界值在面板里收敛写回节点；换服务时 `preset-select` 同步收敛时长 / 分辨率 / 宽高比，并把服务不认识的首尾帧角色退回参考图。
  - 「H3 转化」只在 `promptSkill` 为真的服务出现；提交改为 `aspectRatio: seedanceRatio ?? aspectRatio`。
  - 参考帧：服务只给普通参考图时（Seedance 2.5、本地 ComfyUI、未登记模型）不摆首/尾帧按钮，新加的图默认是参考图；H3 保留首尾帧并提示要成对。
- 自检：`STARMIX_QA=ai-canvas STARMIX_AI_CANVAS_VIDEO=1 STARMIX_AI_CANVAS_GENERATE=1` 增加「视频参数面板」读数（滑杆上下限、参考帧标签、分辨率档位、H3 入口），截图 `qa-ai-canvas-video-params.png`。
- 单测：`scripts/test/test-video.mjs` 第 [13] 段覆盖 Seedance 2.5 / H3 / ComfyUI / 未登记模型四类能力。

### Phase 10 · 画布首页（2026-12-04）

- 问题：侧栏「创作画布」直接落进当前项目（或当前集）的那份画布，想看别的画布只能先知道它挂在哪儿，没有总览。
- 改法：
  - 侧栏入口改为打开**画布首页**（`home=1`）；分镜页「送入画布」与任务页的具体任务入口仍直达对应画布。
  - 首页分两组：**全局画布**（每个 Starmix 项目一份）与**集绑定画布**（每集的每套分镜一份）。已建过的显示缩略图与最近改动，未建过的显示占位、点进去现建。
  - 两边数据靠两样东西会合，宿主与画布侧各自只知道自己那半：
    - 宿主新增 `creation-canvas:targets`（`listCreationCanvasTargets`），列出所有落点：项目、集、套。没有分镜套的集不占位置。
    - 画布侧用 localStorage 的映射键（`starmix.canvasProject.<projectId>` / `starmix.canvasEpisode.<episodeId>.<setId>`）把落点对上自己的画布文档；键规则收在 `starmix/canvas-catalog.ts` 一处，入口与首页共用。
  - 首页点卡片不重载窗口：走同一套 `bootstrap(target)`，有映射就切画布，没映射就新建；集绑定画布照常按分镜清单铺节点。
  - 画布侧新增 `starmix/canvas-home.tsx`（首页）、`starmix/canvas-catalog.ts`（映射键与合并）、`starmix/canvas-summaries.ts`（文档摘要与缩略图）。
  - 视口适配：从首页进来时节点铺在视口外，不适配就看不见。适配要等「画布已挂载 + 节点已被测量 + React Flow 已登记节点」三者齐备，早一步适配会停在默认位置（上游 `fitView` 只认已测量的节点）。宿主按节点是否进入视野中央来重试，直到适配真的生效。
- 自检：`STARMIX_QA=ai-canvas STARMIX_AI_CANVAS_HOME=1`（外部驱动 `scripts/qa/qa-canvas-home-electron.mjs`）验证首页渲染出两组、点卡片进画布；截图 `qa-ai-canvas-home.png`。
- 已知边界：宿主不知道画布文档存在哪，画布侧不知道宿主有哪些项目与集，所以清单要两边各取一半再合；这是有意为之，不是漏接线。

### Phase 11 · 画布成为原生模块（2026-12-05）

- 问题：画布项目模型已衔接，但宿主壳与契约仍住在 `vendor/ai-canvas/starmix/`，素材归属、类型与 IPC 面各自为政；上游对「项目文件夹」的假设在 Electron 里直接引发自动保存失败（见 [ai-canvas-external-asset-autosave.md](ai-canvas-external-asset-autosave.md)）。
- 改法：
  - 自动保存回归：宿主模式序列化 context 增加 `hostOwnedMedia`，所有 native 判定改走 `usesNativeProjectMedia`，不再尝试复制到不存在的作品根；`runAiCanvasHomeEpisodeQa` 补「自动保存无失败」断言。
  - 宿主壳搬入 `src/features/creation-canvas/renderer/`：`entry.tsx` 入口、`host/` 桥、`canvas/` 铺节点与迁移、`ui/` 首页与面板。`vendor/ai-canvas/starmix/` 只保留 `entry.ts`（转接到新入口）与 `vite.config.ts`。
  - 契约收敛到 `src/features/creation-canvas/contract.ts`，`src/platform/contract.ts` 只转发；preload 按 `StarmixCanvasApi` 绑定 `window.starmixCanvas`。画布侧统一经 `host/access.ts` 取宿主能力。
  - 构建别名：`@canvas/*` → 上游 `src/*`，`@starmix-host/*` → `src/features/creation-canvas/renderer/*`；React / React DOM / `@xyflow/react` 固定到 vendor 依赖并 dedupe。
  - 视口适配不再反复复位：适配循环改为「有任一节点进入视野即停」，用户 `pointerdown` / `wheel` 后放弃自动适配，项目切换时取消上一轮。此前要求所有节点都落在窗口中央三分之一，节点多或铺得比窗口宽时永远不满足，循环约每 0.95 秒重新 fit 一次，进入画布前几秒内拖动会被拉回。
- 边界：不迁画布 IndexedDB 到 SQLite、不重写渲染层、保持独立最大化窗口；根 `typecheck` 排除画布 renderer，由 `canvas:build` 的 `tsc -b` 负责。
- 验证：`npm run typecheck`、`npm run canvas:build`、`npm test`；自检 `STARMIX_QA=ai-canvas` 的 `HOME_EPISODE` / `INLINE` / `HOME` 三条。

### Phase 12 · 画布的删除、新建与返回首页（2026-12-05）

- 问题：首页只能打开画布，没有删除入口；已有画布还占着落点时无法重新开始。画布内也没有回首页的入口，查看别份画布只能退出窗口再进。首页标题把类型、集、秒数、套名堆在一行，长且重复。
- 改法：
  - 首页卡片分组改为**项目画布 / 分镜画布**；命名收到 `canvas-catalog.ts` 一处：项目画布用项目名，分镜画布用「第 3 集 · 30 秒 · 第 1 套」，集标题放副行。
  - 未创建的落点卡片显示「点击新建画布」，点击即现建；已有画布的卡片右上角提供删除按钮。
  - 删除只删画布文档与映射键，不动 Starmix 的项目、集与分镜套；删除前确认，删完后卡片回到未创建状态。
  - 画布内顶部居中添加宿主浮条：当前画布短名 + 「返回首页」；返回前先保存，保存失败留在画布。
  - 首页初始化时释放上次自动打开的画布，保证删除画布时没有活跃画布占用。
  - `buildEpisodeCanvasSeed` 的文档名同步为同一格式，直接「送入画布」与首页新建不再出现两套叫法。

### Phase 12 补记 · 分镜画布不再占空位（2026-12-05）

- 用户确认：删除画布后卡片应当直接消失，而不是回到「新建空白画布」。
- 改法：首页「分镜画布」只列已建过画布的套，没建过的套不占首页卡片，新建改从分镜页「送入画布」进入。
- 保留：「项目画布」仍列未建占位卡——项目画布目前只有首页这一个新建入口，删掉占位就没有入口了。
- 自检：`STARMIX_AI_CANVAS_HOME_EPISODE=1` 先按「送入画布」同一条路建一份，再回首页点卡片，仍覆盖首页进入与铺节点。

### Phase 13 · 两类画布与存储重构（2026-12-05）

- 问题：项目画布与分镜画布混在“落点清单 + 映射键”模型里，删除画布后落点仍在，卡片只能回到占位；项目画布又依赖首页占位做唯一新建入口。
- 改法（取代 Phase 12 的「项目画布」部分）：
  - 只保留「画布」与「分镜画布」：画布是独立文档、不绑 Starmix 项目，首页可新建多份并按「画布 1」「画布 2」自动编号；分镜画布仍从分镜页「送入画布」注入，绑定集+套。
  - 首页以画布文档列表为全集；localStorage 只记分镜绑定（`starmix.canvasBindings.v2`），不再有“落点 → 画布”映射键。
  - 打开画布新增 `canvasId` 参数；分镜画布按集套绑定复用，重复送入不会新建。
  - 删除画布 = 删文档 + 删绑定，两类卡片都直接消失。
  - 一次性清空：检测 `starmix.canvasStorageVersion` 缺失时删除本机全部旧画布文档、旧映射键与画布媒体根，再启用新模型。
  - 移除旧画布迁移（`legacy-migration.ts`、`getCreationCanvas` IPC、`STARMIX_AI_CANVAS_MIGRATE` 自检）与任务页旧画布入口。
- 自检：`HOME=1` 覆盖空态新建 → 进画布 → 回首页 → 删除；`HOME_EPISODE=1` 覆盖分镜送入 → 首页卡片 → 铺节点 → 重复送入复用同一画布。

---

## 七、风险与待确认

| 风险 | 处理 |
|---|---|
| 许可证只允许内部使用 | 不对外分发；若分发计划变化，先取得作者授权并重评 |
| Tauri 兼容面比预估大 | Phase 0 先枚举；只实现画布路径，其余显式报错 |
| 双套项目/资产模型 | 以 Starmix 为宿主，外部只保留画布文档；不复制它的项目库与资产库 |
| React Flow / Tailwind 版本冲突 | 独立构建、独立产物，不并入主构建 |
| 产物体积与启动速度 | 裁节点、懒加载重资源；构建后记录产物体积 |
| 上游更新分叉 | 固定提交；同步步骤写进 PINNED.md，不自动跟随 |
| 旧画布回退 | 迁移完成且验收通过后一次删除，不用长期开关保留两套 |
| 内联媒体落盘 | 浏览器降级模式下 `data:` / `blob:` 图片会让自动保存失败；链路与待批方案见 [ai-canvas-inline-media-autosave.md](ai-canvas-inline-media-autosave.md) |

---

## 八、明确不做

- 剧集 / 分镜段落绑定（本次未选）。
- 音频、帧动画、Markdown、分镜、镜头表、全景、3D 导演台、插件、AI 应用、Agent、MCP、视频剪辑、剧本工作台、项目云同步。
- 外部模型设置页与 API Key 管理；一律使用 Starmix 预设。
- 外部用户插件与本地 ONNX / ComfyUI 模型下载。
