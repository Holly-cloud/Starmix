# 交接：画布「无法将外部素材复制到新项目」导致自动保存失败（2026-12-05）

## 状态

已修（2026-12-05，方向 A）。宿主模式的序列化 context 增加 `hostOwnedMedia` 标志，素材归属判定改走 `usesNativeProjectMedia(projectId, context)`；宿主分支不再尝试复制到不存在的作品根，直接保留宿主给的 `filePath` 与 `starmix-media://` 地址。

- 代码：`vendor/ai-canvas/src/services/storageService.ts` 的 `MediaSerializationContext.hostOwnedMedia` 与 `usesNativeProjectMedia`；宿主 context 置为 `true`。
- 回归：`src/qa/qa.ts` 的 `runAiCanvasHomeEpisodeQa` 在铺完分镜后断言 `autoSaveFailure === null`，重开画布再断言一次。
- 验证：`npm run typecheck`、`npm run canvas:build`、`npm test`；`STARMIX_QA=ai-canvas STARMIX_AI_CANVAS_HOME_EPISODE=1`。
- 本文正文提到的 `vendor/ai-canvas/starmix/*` 是修复前的现场；宿主壳已于同日搬到 `src/features/creation-canvas/renderer/`，对应关系见文末「相关位置」。

## 现场

用户在创作画布里看到红色提示：

> 自动保存失败：无法将外部素材复制到新项目。可按 Ctrl+S 重试保存

截图形态：画布里已铺入分镜（左上角一排资产图 + 右侧一列视频节点），保存立刻弹红条。

影响：

- 自动保存没有写入成功，画布上的改动只留在当前窗口内存里。
- **Ctrl+S 手动保存救不了**：手动保存走同一条 `serializeProjectRecord` 链路，会撞同一个错（`vendor/ai-canvas/starmix/main.tsx:202-212` 的快捷键只是调 `saveCurrentProject`，不是另一条路）。
- 连续失败 3 次后自动保存暂停（`vendor/ai-canvas/src/hooks/useAutoSave.ts:83-88`、`:154-159`），此后再改也不会自动落库，直到手动保存成功一次。
- 生成任务本身不受影响，图片和视频照常出。

## 通俗版

画布每 2 秒静默保存一次。保存前它会逐个检查节点上的媒体：这个文件是不是在「这个项目自己的文件夹」里？

- 在 → 直接记下它的身份（相当于登记"这张图属于本项目"），保存。
- 不在 → 上游认为它是「从外面拿进来的素材」，得先复制一份进项目文件夹，再登记身份。

Starmix 的画布跑在 Electron 里，**没有「项目文件夹」这个概念**——所有媒体统一放在 Starmix 的媒体目录，用 `starmix-media://` 地址访问。于是每一个节点上的文件路径都会被判成「外面的素材」，进而去复制。

而「复制进项目文件夹」这件事只有 Tauri 桌面端会做，Electron 里那个函数第一行就返回空。复制不回来，保存只能整次作废，弹红条。

一句话：**不是保存逻辑坏了，是宿主环境的素材归属模型和上游画布的假设对不上。** 上游以为「项目文件夹」是世界的中心，Starmix 以为「媒体目录」才是。

## 代码版链路

### 1. 抛错点

`vendor/ai-canvas/src/services/storageService.ts:336-341`（`serializeAssetReference`）：

```js
if (!projectRelativePath) {
  if (!getNativeProjectOwner(projectId)) return data;
  // 外部选中的文件先复制入作品根，不能把原路径写进新模型或改变原资产索引。
  const copied = await (await import('./fileService')).copyFileToProjectData(filePath, projectId, { throwOnError: true, redactErrors: true });
  if (!copied) throw new Error('无法将外部素材复制到新项目');
```

### 2. 为什么 `projectRelativePath` 一定算不出来

宿主模式的 `projectDir` 不是真实目录，是 `b0407e6` 引入的哨兵字符串：

- `vendor/ai-canvas/src/services/storageService.ts:1086-1106`：宿主模式（没有项目目录 / 非 Tauri）走 `writeMedia` 分支，`projectDir: 'host-inline-media'`。
- 注释写得很清楚：「这里的哨兵目录只用于让路径比较全部落空」。

`getRelativeAssetPath(真实路径, 'host-inline-media')` 必然返回 undefined，于是每个节点都落进「外部素材」分支。

### 3. 为什么复制必然失败

`vendor/ai-canvas/src/services/fileService.ts:440-445`：

```js
export async function copyFileToProjectData(sourcePath, projectId, options) {
  if (!isTauriEnv()) return null;
```

`isTauriEnv()` 只看 `window.__TAURI_INTERNALS__`（`vendor/ai-canvas/src/services/fs/core.ts:25-27`）。Starmix 是 Electron，没有这个标记 → 返回 null → 上面的 `if (!copied) throw` 触发。

### 4. 为什么「非项目素材」的判定会成立

判定条件是 `getNativeProjectOwner(projectId)` 为真：

- 画布项目 id 是上游 `createProject` 造的 `p2-<uuid>` / `c2-<uuid>`（`vendor/ai-canvas/src/store/projects/projectNavigationActions.ts:117`），并在 `:124` 调 `registerNativeProjectFolders` 登记归属。
- `getNativeProjectOwner` 读的就是这张表（`vendor/ai-canvas/src/services/fs/core.ts:503-505`），与是否 Tauri 无关。
- 但 `getProjectDataDir` 在非 Tauri 下对 native owner 直接返回 null（`vendor/ai-canvas/src/services/fs/core.ts:559-562`）。

**于是形成一个矛盾组合**：身份被登记成「原生项目」（要按作品根管理），可作品根在 Electron 里不存在（复制无门）。上游只检查了前者。

### 5. 谁给节点带了 `filePath`

| 来源 | 位置 | 值的形态 |
|---|---|---|
| 分镜铺入画布的资产图 | `vendor/ai-canvas/starmix/seed-canvas.ts:94` | 相对媒体根，如 `assets/xxx.png` |
| 画布里生成的结果 | `vendor/ai-canvas/starmix/generation-bridge.ts:146`、`:157` | 相对媒体根，如 `ai-canvas/<画布 id>/outputs/<uuid>.png` |
| 从 Starmix 资产面板拖入 / 复制的图 | `vendor/ai-canvas/starmix/asset-drag.ts:42`、`starmix/asset-panel.tsx:72` | 同上 |
| 旧画布迁移进来的节点 | `vendor/ai-canvas/starmix/legacy-migration.ts:94` | 同上 |

节点只有 `imageUrl` / `videoUrl` 而没有 `filePath` 时，`assetUrlToPath` 对 `starmix-media://` 返回 undefined，`serializeAssetReference` 在 `:328` 提前返回，不触发。**所以触发条件精确到：节点上带着 `filePath`。**

### 6. 文案怎么拼出来的

`vendor/ai-canvas/src/store/store.projects.ts:974-982` 的 `noteSaveError` 把异常交给 `describeStorageError`（`vendor/ai-canvas/src/services/storageQuota.ts:73-87`）；它不是配额类也不是磁盘满，原样取 `error.message` 截断 120 字。

再由 `noteSaveFailure` 拼成整句（`vendor/ai-canvas/src/store/store.projects.ts:933-959`）：

```js
const prefix = count > 1 ? t('自动保存已连续失败 {count} 次', { count }) : t('自动保存失败');
get().showToast(t('{prefix}：{reason}。可按 Ctrl+S 重试保存', { prefix, reason: params.reason }), 'error');
```

`reason` 就是 `无法将外部素材复制到新项目`。静默保存路径在 `:1468-1472` 调 `noteSaveError(..., notify = true)`，所以自动保存失败会弹这条；手动保存失败走 `:1434`，文案是 `保存失败：{reason}`。

## 已确认的边界

- **这是 `b0407e6`（内联媒体先落盘再保存）带进来的回归。** 那次给宿主模式加了 `writeMedia` 分支，宿主保存开始走完整的 `serializeProjectNodes` → `serializeAssetReference`。在那之前宿主模式因为 `projectDir` 为 null，保存时原样返回记录，压根不会碰这段归属判定。参见 [ai-canvas-inline-media-autosave.md](ai-canvas-inline-media-autosave.md)。
- **不是生成链路坏了。** 生成桥把宿主返回的 `fileUrl` 写进节点，地址由 `toMediaUrl()` 生成 `starmix-media://`（`src/platform/core/media-paths.ts:16-18`），不属于内联媒体。
- **与内联媒体那条问题是两回事。** 内联媒体（`data:` / `blob:`）已在 `b0407e6` 修好并有自检；本次是「已落盘的素材在归属判定上被误判」，两者报错文案不同，别混为一谈。
- **现有自检没能挡住。**
  - `runAiCanvasInlineQa`（`src/qa/qa.ts:4536-4602`）确实断言了保存成功（`:4574`），但它注入的节点只有 `imageUrl`、没有 `filePath`，走不到这段判定。
  - `runAiCanvasHomeEpisodeQa`（`src/qa/qa.ts:3830-3924`）铺了带 `filePath` 的分镜节点，却只断言节点数、连线数、提示词长度，**没有断言保存结果**。所以它在保存持续失败的情况下照样通过。
- **别拿 `npm test` 兜底。** `test:canvas` 只跑 `test-canvas-edges.mjs` 与 `test-seed-layout.mjs`（纯布局与连线，不碰运行时保存）；保存链路只有 Electron 自检能覆盖。

## 现场定位（只读）

复现路径：在创作画布里「送入画布」铺一段分镜（节点带 `filePath`），或画布里生成一张图，然后等 2 秒看是否弹红条。

在画布开发者工具的 Console 里可以直接看到失败原因：

```js
window.__starmixCanvasQa?.state().autoSaveFailure
```

`kind` 是 `unknown`、`reason` 是 `无法将外部素材复制到新项目` 即为本文描述的问题。

想确认是哪个节点带 `filePath`：

```js
(() => {
  const state = window.__starmixCanvasQa.state();
  return state.nodes.filter((n) => typeof n.data?.filePath === 'string').map((n) => ({ id: n.id, type: n.type, filePath: n.data.filePath }));
})()
```

## 待批方案

| 方向 | 做法 | 代价 / 风险 |
|---|---|---|
| **A. 标明素材归属（推荐）** | 给宿主模式的序列化 context 加一个「素材归宿主所有」的标志；在该标志下 `serializeAssetReference` 不尝试复制，直接保留宿主给的相对 `filePath` 与 `starmix-media://` 地址 | 改上游 `storageService.ts` 一处；语义最准，承认「宿主模式没有作品根」这个事实 |
| B. 宿主模式不写 `filePath` | 节点只留 `starmix-media://` 地址 | 改动小，但 `filePath` 还担着「存为资产版本」的取材责任（`vendor/ai-canvas/starmix/save-asset-dialog.tsx:58`）。宿主侧 `src/features/creation-canvas/main/ai-canvas-output.ts:11-16` 有 `fileUrl` 兜底，理论上能活，但要把这条链路一起验 |

**倾向 A。** B 看着省事，但它是在用「砍字段」绕开归属判定，而不是把归属判定改成适配宿主；`filePath` 在存资产、拖拽等地方还担角色，砍掉容易引出别的问题。

A 的落点大致是：

1. `vendor/ai-canvas/src/services/storageService.ts` 的 `MediaSerializationContext` 增加标志位（现有 `writeMedia` 字段旁边），宿主模式分支把它填上。
2. `serializeAssetReference` 在「算不出 `projectRelativePath`」这一支里，先看标志：有标志就直接返回 `data`（保留宿主路径与地址），无标志才走复制。

注意：`serializeAssetReference` 后面还有一段依赖 `projectRelativePath` 的身份登记逻辑（`vendor/ai-canvas/src/services/storageService.ts:358-389` 之后的 `identifyAsset` 等），跳过复制后要走哪条分支需要一并确认，别只改前半段。

## 验收

- [ ] 铺一段分镜进画布 → 等自动保存 → 不再弹红条，`autoSaveFailure` 为 null。
- [ ] 画布里生成一张图 → 自动保存成功；关窗重开，节点还在、图能显示、地址仍是 `starmix-media://`。
- [ ] 从 Starmix 资产面板拖一张图进画布 → 自动保存成功。
- [ ] 「存为资产版本」仍然能用（这是 A 与 B 的分水岭，必须单独验）。
- [ ] 手动 Ctrl+S 仍能保存，且手动保存成功能解除自动保存暂停（`useAutoSave.ts:116-127`）。
- [ ] `STARMIX_QA=ai-canvas` + `STARMIX_AI_CANVAS_GENERATE=1` 通过；`STARMIX_QA=ai-canvas` + `STARMIX_AI_CANVAS_INLINE=1` 仍通过（别把上一条修好的回归了）。
- [ ] 建议补一条回归断言：`runAiCanvasHomeEpisodeQa` 里加「自动保存无失败」断言，堵住「铺了分镜却不验保存」这个口子。
- [ ] `npm run typecheck`、vendor 侧 `tsc -b`、`npm run canvas:build`、`npm test`（含结构回归）全过；收尾跑 `npm run clean`。

## 相关位置

| 主题 | 位置 |
|---|---|
| 抛错与判定 | `../../vendor/ai-canvas/src/services/storageService.ts` |
| 复制能力只在 Tauri | `../../vendor/ai-canvas/src/services/fileService.ts` |
| 环境判定与项目目录 | `../../vendor/ai-canvas/src/services/fs/core.ts` |
| 失败文案与去重 | `../../vendor/ai-canvas/src/store/store.projects.ts` |
| 自动保存与暂停 | `../../vendor/ai-canvas/src/hooks/useAutoSave.ts` |
| 宿主侧写 `filePath` 的三处 | `../../src/features/creation-canvas/renderer/canvas/seed-canvas.ts`、`renderer/host/generation-bridge.ts`、`renderer/canvas/asset-drag.ts` |
| 宿主模式分支的由来 | [ai-canvas-inline-media-autosave.md](ai-canvas-inline-media-autosave.md) |
| 画布整体嵌入方案 | [ai-canvas-embed.md](ai-canvas-embed.md) |
| 分镜铺入画布 | [shots-to-canvas.md](shots-to-canvas.md) |
