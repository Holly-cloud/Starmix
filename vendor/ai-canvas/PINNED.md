# AI Canvas 上游固定说明

- 来源：<https://github.com/Tenney95/AI-Canvas-tauri>
- 固定提交：`70a153bdd6b51e0a9479d10863d318bfd018cce6`
- 上游版本：`0.11.17`
- 拉取日期：2026-12-04
- 许可证：AI Canvas Tauri Source-Available License，见同目录 `LICENSE`；仅用于 Starmix 内部集成，不得对外商业分发。

## 保留范围

只保留前端构建所需内容：

- `src/`、`public/`、`scripts/`、`sdk/`
- `index.html`、`plugin-*.html`、`plugin-host.json`
- Vite / TS / Tailwind / ESLint 配置
- `package.json`、`package-lock.json`
- `LICENSE`、`NOTICE.md`、本文件

已删除：`src-tauri/`、`site/`、`tests/`、`.github/`、`.agents/`、`.codex/`、`output/`。
`doc/` 只保留界面 `?raw` 引用的 `插件开发规范.md`。

## 本地修改

1. `package.json` 移除 `postinstall`，避免在 Starmix 仓库内安装依赖时改写根仓库的 git hooks。
2. `package.json` 新增 `build:starmix`，输出到 `resources/canvas`。
3. 新增 `starmix/vite.config.ts`：继承上游配置，只覆盖 `base` 与 `build.outDir`。
4. `AGENTS.md` 更名为 `AGENTS.upstream.md`，保留上游约定供查阅，避免与 Starmix 根 `AGENTS.md` 叠加生效。
5. `src/services/comfyInstallService.ts` 的便携版清单改从 `resources/comfyui-portable.json` 读取；原路径在已删除的 `src-tauri/` 下。
6. `index.html` 改为加载 `starmix/entry.ts`；该文件只 `import '../../../src/features/creation-canvas/renderer/entry';`，上游 `src/main.tsx` 保留作对照。
7. `tailwind.config.js` 的内容扫描加入 `starmix/entry.ts` 与 `../../src/features/creation-canvas/renderer/**/*.{js,ts,jsx,tsx}`。
8. `tsconfig.app.json` 的 include 加入 `starmix/entry.ts` 与 `../../src/features/creation-canvas/renderer`，paths 配 `@canvas/*`、`@starmix-host/*`、`@xyflow/react`（TS6 下不设 `baseUrl`）。
9. `src/components/Canvas.tsx` 的 `nodeTypes` 收窄到四类节点（文本 / 图像 / 视频 / 资产图）加源节点、分组与画布笔记；移除音频、动画、全景、Markdown、分镜、镜头表、3D 导演台、插件与 AI 应用节点注册。
10. `src/components/canvas/CanvasContextMenu.tsx` 的节点菜单只保留生成 / 源文本、图像、视频；隐藏插件节点与宫格分镜入口。
11. `src/services/generationService.ts` 在 `executeGeneration` 最前面识别 Starmix 宿主，图片 / 视频节点直接转 `executeStarmixGeneration`，跳过外部模型、原生素材与工作流分支。
12. 新增 `src/features/creation-canvas/renderer/host/generation-bridge.ts`：把节点参数转成 `window.starmixCanvas` 调用，并把结果写回 `imageUrl` / `videoUrl`、状态与尺寸；成功后写入上游输出历史。
13. `src/features/creation-canvas/renderer/entry.tsx` 在 `?qa=1` 时暴露只读自检钩子（`state` / `nodeIds` / `setPrompt` / `generate`），仅自检窗口使用。
14. `src/components/nodes/shared/image/canvasImagePreviewCache.ts` 的预览来源白名单加入 `starmix-media:`，让画布能用 Starmix 媒体协议生成缩略图，而不是退回体积很大的 data URL。
15. 新增 `src/features/creation-canvas/renderer/ui/asset-panel.tsx`：画布顶部「资产」按钮 + 右侧抽屉，读取 Starmix 项目资产并在画布创建 `source-image` 节点；`src/components/Canvas.tsx` 挂载该面板。
16. 新增 `src/features/creation-canvas/renderer/host/file-bridge.ts`；`src/services/fileService.ts` 的「另存为」在非 Tauri 环境改走宿主保存对话框，不再直接返回 null。
17. 新增 `src/features/creation-canvas/renderer/host/prompt-bridge.ts`；`src/components/nodes/shared/PromptPanel.tsx` 在视频节点提示词操作行加入「H3」按钮，调用 Starmix 的 H3 技能改写当前提示词。
18. 新增 `src/features/creation-canvas/renderer/canvas/legacy-migration.ts`；`renderer/entry.tsx` 在首次创建画布项目时读取旧 SQLite 画布文档，把图片 / 视频 / 资产图 / 本地图与连线迁入新画布。
19. `src/features/creation-canvas/renderer/entry.tsx` 在 Canvas 之外补挂 `AINodeDialog` 与 `Toast`；上游这两块由 `App.tsx` 装配，宿主只渲染 Canvas 时会导致点节点没有生成对话框、提示也看不到。
20. 新增 `src/features/creation-canvas/renderer/host/host.ts` 与 `renderer/ui/preset-select.tsx`；`PromptPanel` 在宿主环境用 Starmix 图片/视频服务替换上游模型选择器，并隐藏 `/` 预设与 AI 润色；节点右键菜单隐藏 Photoshop / 剪映 / Premiere / 在文件夹中显示 / 复制媒体等 Tauri 专属入口；`AINodeDialog` 在宿主环境改用「连线即参考」的提示词占位文案。
21. i18n 只保留中文：`src/i18n/index.ts` 的 `LOCALES` / `DICTS` / `normalizeLocale` 收敛为 zh-CN，删除 `src/i18n/locales/{en-US,ja-JP,ko-KR}`。
22. 删除 `public/fonts/Xiaolai-Regular.woff2` 与 `public/licenses/Xiaolai-OFL.txt`，移除 `canvas-drawing.css` 的 `@font-face`；手写笔记回落系统字体。
23. 删除 `public/screenshot.png`、`public/ai-app-bootstrap.js`、`public/ai-app-host.html`；`vite.config.ts` 移除 `plugin-ui-host.html` 第二入口。
24. `Canvas.tsx` 不再挂载 `EpisodeWorkbench`；`ImageNode.tsx` 移除相机棚面板与相关入口（宿主原本就隐藏该按钮）。
25. 新增 `src/features/creation-canvas/renderer/canvas/seed-canvas.ts`：把主进程给的分镜清单铺成资产节点 + 视频节点 + 预连线。节点 id 按段 / 图片固定，重复打开只补新段；连线后覆盖一次提示词，清掉 `appendConnectionMentions` 追加的 `@{id:label}`。
26. `src/features/creation-canvas/renderer/entry.tsx` 支持 `episodeId` / `setId` / `durationTarget` / `seed` / `name` 查询参数：按「集 + 套」建立独立画布项目映射（`starmix.canvasEpisode.*`），并在进入画布后调用 `applyCanvasSeed`；集画布不执行旧画布迁移。
27. 新增 `src/features/creation-canvas/renderer/host/media-bridge.ts`（宿主内联媒体落盘）、`renderer/canvas/{video-capability,mention-references,asset-drag,canvas-catalog,canvas-summaries}.ts`、`renderer/ui/{canvas-home,save-asset-dialog}.tsx`：按宿主桥 / 画布数据 / 界面三层拆分的实现。
28. 新增 `src/features/creation-canvas/renderer/ui/asset-image-switcher.tsx`：`ImageNode` 内对带 `starmix.assetId` 的资产节点渲染换图浮层，经 `listAssetImages` 读取同资产全部图片；换图只改当前节点并保留资产身份，下游连线仍按实时节点数据取参考图。资产图片增删、主图或造型名变化由 `creation-canvas:asset-images-changed` 广播，浮层清单与数量实时跟随资产库。

## 宿主壳迁出（2026-12-05）

宿主壳不再放在 `vendor/ai-canvas/starmix/`：

- `starmix/main.tsx` → `src/features/creation-canvas/renderer/entry.tsx`
- `starmix/{host,generation-bridge,file-bridge,media-bridge,prompt-bridge}.ts` → `renderer/host/`
- `starmix/{seed-canvas,mention-references,video-capability,asset-drag,canvas-catalog,canvas-summaries}.ts` → `renderer/canvas/`
- `starmix/{canvas-home,asset-panel,preset-select,save-asset-dialog}.tsx` → `renderer/ui/`

上游 `src/` 内引用宿主实现的位置（17 处）改走 `@starmix-host/*` 别名，别名在 `starmix/vite.config.ts` 与 `tsconfig.app.json` 两处同时配置。`vendor/ai-canvas/starmix/` 只保留 `entry.ts`（转接入口）与 `vite.config.ts`（构建配置）；同步上游时不要把这层搬回去。

## 两类画布存储重构（2026-12-05）

- 删除 `renderer/canvas/legacy-migration.ts` 与 `getLegacyCanvas` / `creation-canvas:get` 读取链；旧画布不再迁移，升级时一次性清空。
- 画布入口只保留「画布」与「分镜画布」；`starmix.canvasProject.*` / `starmix.canvasEpisode.*` 映射键改为 `starmix.canvasBindings.v2` 分镜绑定，普通画布直接由画布文档列表列出。

## 同步步骤

1. 在临时目录克隆上游并切到目标提交。
2. 对照本目录，合并 `src/`、`public/`、`scripts/`、`sdk/` 与配置文件的差异。
3. 逐条重新应用「本地修改」中的改动。
4. 在 Starmix 根目录运行 `npm run canvas:build`。
5. 运行 `npm test`，确认结构回归通过。
