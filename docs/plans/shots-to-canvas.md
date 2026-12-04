# 分镜铺入画布（集级画布）· 方案

> 日期：2026-12-04
> 状态：已实现（P1 / P2 合并落地），自检 `STARMIX_QA=shots-canvas` 通过
> 关联：`plans/ai-canvas-embed.md`（画布宿主与生成桥）、`plans/canvas-selection.md` 第七节（`injectEpisode` 注入思路）、`plans/shot-splitting-mechanism.md`（段与镜的边界）

---

## 一、结论

在分镜管理页加一个按钮：**把「当前这一集、当前这一档、当前这一套」分镜，按「一段 = 一个视频节点」铺进一份属于本集的画布**，段提示词写进视频节点，段所需资产去重后作为图片节点一起导入，并预先连好「资产 → 视频节点」的线。

三件已定的事（用户 2026-12-04 拍板）：

| 问题 | 结论 |
|---|---|
| 同集同套第二次点 | 一份画布，重复点=打开它，并把新段补齐；已存在的节点原样保留 |
| 同一资产被多段需要 | 全片去重，一张图一个节点，多段拉线过去 |
| 与现有「项目级画布」的关系 | 并存，各进各的：分镜页进集画布，任务页仍进项目画布 |

---

## 二、事实核查（方案只在这些事实上成立）

| 事实 | 出处 | 对方案的影响 |
|---|---|---|
| 画布是 AI Canvas 前端，画布文档（节点/连线）在**渲染进程 IndexedDB**，主进程写不到 | `vendor/ai-canvas/starmix/main.tsx`、`src/store/*` | 主进程只能给小票，落地必须由画布窗口自己做 |
| 已有「一次性把文档灌进画布」的先例 | `vendor/ai-canvas/starmix/legacy-migration.ts` | 落地写法照抄：`addNodesWithEdges` + `updateNodeData` |
| 资产图节点类型是 `source-image`，带 `starmix{assetId,versionId,imageId}` | `vendor/ai-canvas/starmix/asset-panel.tsx` | 资产节点直接复用这个形状 |
| 生成时参考图来自「连线」+ 提示词 `@{id:label}` 提及 | `vendor/ai-canvas/starmix/generation-bridge.ts`、`src/services/ai/connectedReferenceMedia.ts` | **预连线即生效**，不需要另写 `videoReferences` |
| 连线时会往 target 的 prompt 末尾追加 `@{nodeId:label}` | `src/store/store.nodes.ts` 的 `appendConnectionMentions` | 连完必须覆盖一次 prompt，否则提示词被污染 |
| 一段所需资产、每段提示词都已有权威实现 | `compose/main/video-gen.ts`：`getCanvasBoard` / `referencePreviewOf` / `selectedReferenceRowsOf` / `segmentPromptOf` | **不新写清点逻辑**，只做导出与编排 |
| 提示词里的图号（`@图片N` / `<Picture N>`）按参考图顺序编号 | `segmentPromptOf` 的 `index: index + 1` | 连线的顺序必须与清单里资产顺序一致，否则图号错位 |
| 画布窗口只保留一个实例，打开即 `loadFile` 重载 | `creation-canvas/main/ai-canvas-window.ts` | 重复点会打断正在看的画布，要加「同一份画布只聚焦不重载」 |
| 节点插入不覆盖坐标，但会套画布项目默认参数 | `store/nodes/nodeLifecycle.ts`、`services/projectSettingsService.ts` | 有 prompt 与 `seedanceDuration` 时默认值不会盖掉我们的值 |

仓库外做法：这类「分镜铺成节点画布」在 AI 漫剧工具里通常是「段卡片 + 参考图入线」，没有可直接借的开源实现；`plans/canvas-selection.md` 第七节已定 `injectEpisode(episodeId, { segments, assets })` 的注入形状，本次沿用，未另做外部检索。

---

## 三、交互

入口只有一个：分镜页头部工具条，`导出 Markdown` 旁边加 `送入画布`（普通 `btn`，不抢「自动拆分」的主操作位）。

- 禁用条件与导出一致：`busy || dirty || !board || board.segments.length === 0`，`dirty` 时 title 写「先保存本段」。
- 点击 → 主进程算清单 → 开（或聚焦）画布窗口 → 画布落地后自己 toast，主窗口只 `notify` 一句统计。
- 失败分三种，各说一句：清单为空（「这套分镜还没有段」）、画布产物缺失（沿用现有报错）、有资产没图（「3 个资产还没出图，未导入」）。

不新增页面、不新增面板、不在画布上加工具栏按钮。

---

## 四、数据流

```
分镜页按钮
  └─ IPC creation-canvas:seed-open { projectId, episodeId, durationTarget, setId }
       ├─ [主进程] 算清单：CanvasSeed（语义，不含坐标）
       ├─ [主进程] openAiCanvasWindow({ projectId, episodeId, setId, seed: 1 })
       └─ [画布窗口] bootstrap：读 URL → 取/建本集画布项目 → getCanvasSeed() → applyCanvasSeed() → fitView
```

清单由主进程现算、不落表：每次打开都能拿到最新分镜，不需要「消费一次」标记，也不会留下过期交接单。代价是同一份清单会算两次（打开前算一次做校验与统计，画布窗口里再算一次落地），本地查询 + 提示词拼装，毫秒级。

窗口已经开着同一份画布时，主进程不再 `loadFile`，只发一条 `creation-canvas:seed-refresh`：画布端重跑一次清单，补齐新增的段，用户手动改过的节点不受影响。

画布归属靠 localStorage：`starmix.canvasEpisode.<episodeId>.<setId|default>` → `canvasId`。有映射就打开那份，没有就 `createProject('第 N 集 · 30 秒版 · 分镜')` 并写映射。项目级画布的键 `starmix.canvasProject.<projectId>` 保持不动。

---

## 五、清单契约（`platform/contract.ts`）

**只传语义，不传上游节点格式**：上游节点字段属于 `vendor/`，一旦进契约，上游升级就会改成主进程的活。

```ts
export interface CanvasSeedAsset {
  /** 去重键 = imageId，同时决定节点 id */
  key: string;
  name: string;          // 资产名 · 版本
  imageUrl: string;      // starmix-media://
  filePath: string;
  assetId: string;
  versionId: string;
}

export interface CanvasSeedSegment {
  segmentId: string;
  seq: number;
  durationSeconds: number;   // = duration_target，不截断
  prompt: string;            // 与「画」页生成同一份拼装
  /** 顺序 = 提示词里 @图片N / <Picture N> 的编号顺序 */
  assetKeys: string[];
}

export interface CanvasSeed {
  episodeId: string;
  setId: string | null;
  label: string;
  aspectRatio: string;
  segments: CanvasSeedSegment[];
  assets: CanvasSeedAsset[];
  missingAssetNames: string[];   // 被绑定但一张图都没有
}
```

IPC：`creation-canvas:seed`（画布端取清单）、`creation-canvas:seed-open`（分镜页触发）。preload 各加一个方法，通道名进 `IPC` 常量表。

---

## 六、落地规则（画布侧 `starmix/seed-canvas.ts`）

1. **稳定 id，幂等**：资产节点 `stmt-asset-<imageId>`、视频节点 `stmt-seg-<segmentId>`、边 `stmt-edge-<segmentId>-<imageId>`。已存在同 id 一律跳过——重复点只补齐，不改动用户在画布上改过的东西（含提示词）。
2. **带原文插入、插完再覆盖一次**：视频节点插入时就带提示词原文——留空会被画布项目默认值盖掉画幅与时长（`applyProjectDefaultsToNodeData` 的 `!hasPrompt` 分支）；连线又会把 `@{…}` 追加到末尾，所以 `addNodesWithEdges` 之后要对新建的段节点 `updateNodeData({ prompt })` 再写一遍。顺序不能反。
3. **边顺序 = 清单顺序**：`collectConnectedReferenceMedia` 按 edges 顺序收图，与提示词图号靠这个对齐。同段内严禁乱序插入。
4. **布局**：资产网格在左（3 列，列宽 300、行距 260，起点 `(0,0)`）；段列从 `x = 1020` 起，**每列 8 段**、列距 440、行距 420，`seq` 递增时先向下、满 8 段换右一列（17 段排成一列会让画布长到看不清）。坐标由主进程算好放进清单（`platform/canvas/seed-layout.mjs`，纯函数可测），画布端只管摆放。段节点 320×180、`seedanceRatio = 画幅`、`seedanceDuration = 段时长`、`starmix{episodeId,segmentId,source:'shots'}`。
5. **就绪后再 fitView**：清单落地发生在 `Canvas` 挂载之前，事件会被丢掉；`Host` 在 `phase === 'ready'` 之后连发两次 `canvas-fit-view`（`detail.source = 'user'`，600ms / 1800ms），第一次给 React Flow 渲染节点，第二次兜住视口初始化的时机。
6. **返回统计**交给 toast：`已铺 N 段 · M 张资产`，没有新增就静默打开；有缺图时再补一句。

清单为空时不建画布项目，直接报错回主窗口。

---

## 七、落点

| 文件 | 改什么 |
|---|---|
| `src/platform/contract.ts` | `CanvasSeed*` 类型、三个 IPC 名、`CreationCanvasOpenOptions`、`seedEpisodeCanvas` |
| `src/platform/canvas/seed-layout.mjs`（新） | 资产网格与段列坐标；纯函数，`test:canvas` 直跑 |
| `src/preload/index.ts` | `starmix.seedEpisodeCanvas`、`openCreationCanvasWindow(projectId, options)`、`starmixCanvas.getCanvasSeed` / `onCanvasSeedRefresh` |
| `src/features/compose/main/video-gen.ts` | 新增 `buildEpisodeCanvasSeed`：复用 `getCanvasBoard` + `selectedReferenceRowsOf` + `segmentPromptOf`，资产去重、填坐标、汇总缺图；`ReferenceRow` 补 `assetId` |
| `src/features/compose/index.ts` | 只转发上面这一个函数 |
| `db/lib/queries/shots.mjs` | `REFERENCE_ROWS_SQL` 增 `a.id AS asset_id`（画布节点要带资产身份） |
| `src/features/creation-canvas/main/ai-canvas-window.ts` | 入参扩 `{ episodeId, setId, durationTarget, name }`；窗口已开且 query 相同 → 只聚焦 + 发 `seed-refresh`，不 `loadFile` |
| `src/features/creation-canvas/index.ts` | 转发 `openCreationCanvasWindow` 的新签名 |
| `src/main/ipc.ts` | 注册 `creation-canvas:seed`、`creation-canvas:seed-open`；`window-open` 收 options |
| `src/features/split/renderer/ShotsView.tsx` | 工具条加「送入画布」+ 统计 toast |
| `src/qa/qa.ts` | `runShotsCanvasQa`：清单结构 → 落地 → 同窗口刷新 → 关窗重开 |
| `src/main/index.ts` | 自检调度加 `shots-canvas` |
| `vendor/ai-canvas/starmix/seed-canvas.ts`（新） | `applyCanvasSeed`：坐标、节点、连线、prompt 覆盖、幂等、统计 |
| `vendor/ai-canvas/starmix/main.tsx` | 按「集 + 套」取/建画布项目、落地清单、就绪后 toast + fit、订阅刷新 |
| `vendor/ai-canvas/PINNED.md` | 登记第 25、26 条本地修改 |
| `scripts/test/test-seed-layout.mjs`（新） | 坐标规则回归，挂在 `test:canvas` 下 |
| `vendor/ai-canvas/starmix/generation-bridge.ts` | 段节点（`starmix.source === 'shots'`）传 `skipStyle`，避免画风叠两遍 |
| `docs/architecture/README.md` | 不新增目录，无需登记；已知债务按需追加 |

生成桥另有一个既有缺陷：桥传给主进程的 `projectId` 是画布项目 id，`getProjectAssetStyle` 因此查不到 Starmix 项目的风格。本次不修这条链，但也不靠它——段节点显式带 `skipStyle`，风格会不会叠两遍与那个缺陷无关。该缺陷单独作为债留着。

---

## 八、坑

| # | 坑 | 处理 |
|---|---|---|
| 1 | 连线自动追加 `@{id:label}` 污染 H3 英文提示词 | 先连后覆盖 prompt（规则 2） |
| 2 | 图号错位：提示词写 `<Picture 3>`，实际第 3 张是别人 | 边顺序严格按清单顺序（规则 3） |
| 3 | 重复点把用户改过的提示词冲掉 | 幂等按 id 跳过，不更新已有节点 |
| 4 | 段时长 30 秒 > 服务上限，生成时报错 | 清单写原时长，不静默截断；画布生成沿用现有「当前服务单次最多 N 秒」提示 |
| 5 | 画风叠两遍：清单 prompt 已含画风，生成桥再叠一次 | 桥识别 `starmix.source === 'shots'` 传 `skipStyle`，主进程跳过项目风格 |
| 6 | 同一张图换了版本→新 imageId→新节点，旧节点留着 | 接受；画布上看得见，用户自己删。不自动清理，避免误删手工节点 |
| 7 | H3 本地（ComfyUI）后端要求首帧，分镜页没有首帧概念 | 已知限制：画布上用首帧图或先出首帧再连。方案不做自动首帧 |

---

## 九、阶段（已完成）

- **P1 + P2 合并落地**：契约、清单、窗口参数、落地、去重、分列布局、幂等补齐、`skipStyle`、同窗口刷新。两段拆开没有独立价值（P1 单独上线等于一个只有单段可用的半成品），所以并成一次提交。
- **P3 验收**：`test:canvas` 加布局回归（5 项）、自检 `STARMIX_QA=shots-canvas` 跑真实分镜（17 段 / 3 张资产 / 10 个缺图）。

---

## 十、验收

自动（已跑）：

- `npm run typecheck`、`npm run build`、`npm run canvas:build`、`npm test`（含结构回归与 `db:verify`）。
- `scripts/test/test-seed-layout.mjs` 挂在 `test:canvas` 下，5 项：资产网格换行、网格不压段列、段列满 8 段换列、非法输入不产生负坐标。
- 自检 `STARMIX_QA=shots-canvas STARMIX_SHOTS_CANVAS=1 STARMIX_SHOT=<png>`（`runShotsCanvasQa`）：挑库里段最多的一套分镜，只读；断言清单结构（无空提示词、无游离 assetKey、无重复资产）、画布落地（节点 20 / 边 33 / prompt 与清单逐字一致）、同窗口再点不重复、关窗重开不重复。截图 `.tmp/qa/qa-shots-canvas*.png`。
  说明：自检读真实库、写一份画布文档到画布 IndexedDB（与既有 `ai-canvas` 自检一致），不改分镜数据；`STARMIX_CONFIG_DIR` 在这里不适用——指到临时目录就没有分镜可读了。

手工矩阵：

| 场景 | 期望 |
|---|---|
| 分镜未保存时点按钮 | 按钮禁用，title 提示先保存 |
| 32 秒档换成 15 秒档再点 | 打开同一集另一套画布（setId 不同） |
| 加一段后重复点 | 只多一个新段节点，旧节点（含手改提示词）不动 |
| 有资产没出图 | 主窗口提示「N 个资产还没出图」，画布上无该资产节点 |
| 画布内点生成 | 参考图顺序与提示词图号一致，画风不重复 |
| 关窗重开 | 节点、连线、坐标都在（IndexedDB 持久化） |
| 任务页进画布 | 仍是项目级画布，不是本集画布 |

---

## 十一、明确不做

- 不做反向同步（画布上改的提示词不回写分镜），不做「画布产物回写 shots」。
- 不做段内镜头级节点（一段一节点，硬要求）。
- 不清理历史集画布，不做画布列表页。
- 不改任务页入口语义。
- 不为没有集的场景造集画布。
