# 交接：画布内联媒体导致自动保存失败（2026-12-04）

## 状态

已修（2026-12-04）。落点见下方「已实施」；本文保留现场与链路，方便回看为什么这么改。

> 后续（2026-12-05）：那次修复给宿主模式加了 `writeMedia` 分支，宿主保存开始走完整的
> `serializeProjectNodes`，顺带激活了上游「外部素材要复制进作品根」这条路径。宿主是 Electron
> 不是 Tauri，复制无门，于是铺了分镜或生成过图的画布会报「无法将外部素材复制到新项目」。
> 那是另一个问题，见 [ai-canvas-external-asset-autosave.md](ai-canvas-external-asset-autosave.md)。

## 现场

用户在创作画布里看到红色提示：

> 自动保存失败：当前环境没有项目目录，无法将内嵌媒体写入 IndexedDB。请手动保存 (Ctrl+S) 或导出项目备份。

影响：自动保存没有写入成功。连续失败 3 次后自动保存会暂停，未保存的节点改动只留在当前窗口；生成任务本身不受影响。

## 通俗版

画布每 2 秒静默保存一次。保存前会检查节点里有没有 `data:` / `blob:` 这种「把图片内容直接塞进文本」的媒体。

- 由 Starmix 生成桥或「资产」面板放进来的图，地址是 `starmix-media://`，指向磁盘文件，安全。
- 粘贴、拖入或上传后没落盘的图，地址是 `data:image/...` / `blob:...`。这类内容不能直接写进 IndexedDB，必须先落到项目目录。

嵌入的画布跑在浏览器降级模式（没有 Tauri 环境），拿不到它自己的项目目录，于是保存时主动拒绝写入并弹红条。

## 代码版链路

1. 内联媒体识别：`isTransientMediaValue()` 匹配 `data:image|video|audio/`、`blob:`（`../../vendor/ai-canvas/src/services/storageService.ts:161-163`）；`projectRecordContainsInlineMedia()` 扫描节点、设置、素材库（同文件 `:600-604`）。
2. 环境判定：`isTauriEnv()` 只看 `__TAURI_INTERNALS__`（`../../vendor/ai-canvas/src/services/fs/core.ts:25-27`）。整窗嵌入时该值为 false，这一降级事实已记在 [ai-canvas-embed.md](ai-canvas-embed.md) 的 Phase 0 实测（第 175 行）。
3. 目录解析：`getProjectDataDir()` 在非 Tauri 且无自定义根目录时返回 null（`../../vendor/ai-canvas/src/services/fs/core.ts:559-580`）。
4. 抛错：`serializeProjectRecord()` 在无目录且记录含内联媒体时直接 `throw new Error('当前环境没有项目目录，无法将内嵌媒体写入 IndexedDB')`（`../../vendor/ai-canvas/src/services/storageService.ts:1067-1072`）。
5. 弹条：`noteSaveFailure()` 拼出截图里的完整文案（`../../vendor/ai-canvas/src/store/store.projects.ts:933-957`）；`useAutoSave` 在第 3 次失败后暂停（`../../vendor/ai-canvas/src/hooks/useAutoSave.ts:82-89`、`:154-159`）。

## 已确认的边界

- **不是生成链路坏了。** 生成桥把宿主返回的 `fileUrl` 写进节点（`../../vendor/ai-canvas/starmix/generation-bridge.ts:136-160`），该地址由 `toMediaUrl()` 生成 `starmix-media://`（`../../src/platform/core/media-paths.ts:16-18`），不属于内联媒体。
- **旧画布迁移也不是典型来源。** 迁移读到的 `previewUrl` / `fileUrl` 同样来自 `toMediaUrl()`（`../../vendor/ai-canvas/starmix/legacy-migration.ts:45-47`、`:63-86`）。最可能的来源是粘贴/上传的源图节点，或历史 IndexedDB 里残留的 `data:` / `blob:` 记录。
- **Ctrl+S 在这版宿主里不可用。** 全局快捷键只在上游 `App.tsx` 挂载（`../../vendor/ai-canvas/src/App.tsx:103`），Starmix 宿主入口只挂了 `useAutoSave`（`../../vendor/ai-canvas/starmix/main.tsx:69`、`:95-108`）。即使挂上，手动保存也走同一条 `saveCurrentProjectRecord` → `serializeProjectRecord` 路径（`../../vendor/ai-canvas/src/store/store.projects.ts:1393-1421`），同样会失败。
- **「导出项目备份」是空建议。** 这句文案只出现在 toast 里；宿主裁掉上游 Header / Sidebar 后，没有对应可见入口。

## 现场定位（只读）

在画布开发者工具的 Console 里跑下面这段，找出带内联媒体的项目记录：

```js
(async () => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('ai-canvas-db');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const rows = await new Promise((res, rej) => {
    const r = db.transaction('projects').objectStore('projects').getAll();
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  for (const row of rows) {
    const hits = [...JSON.stringify(row).matchAll(/(data:(?:image|video|audio)\/|blob:)[^"']{0,60}/g)];
    if (hits.length) console.log(row.id, hits.slice(0, 5).map((m) => m[0]));
  }
})();
```

库名与 store 名来自 `../../vendor/ai-canvas/src/services/indexedDb/schema.ts:8`、`:11`。

## 已实施（2026-12-04）

宿主把内联媒体接过来落盘，保存前把地址换成 `starmix-media://`；同时补上 Ctrl+S 与真实文案。

### 主进程侧

| 位置 | 做什么 |
|---|---|
| `src/features/creation-canvas/main/ai-canvas-media.ts` | 新增写入器：校验画布 id、按 sha256 命名写入 `mediaRoot()/ai-canvas/<id>/assets/<digest>.<ext>`，返回相对路径与 `starmix-media://` 地址 |
| `src/platform/contract.ts` | 新增 `IPC.aiCanvasSaveInlineMedia` 与 `AiCanvasInlineMediaInput/Result` |
| `src/main/ipc.ts`、`src/preload/index.ts` | 注册通道并暴露 `window.starmixCanvas.saveInlineMedia` |

传输的是**字节**而不是 dataUrl 字符串：`blob:` 地址本进程之外取不到，只能由画布先 `fetch` 成字节再送主进程。字节上限 64 MB，主进程重算 sha256 与画布给的摘要对账。

### 画布侧

| 位置 | 做什么 |
|---|---|
| `vendor/ai-canvas/starmix/media-bridge.ts` | 新增宿主桥：按 `画布 id + 摘要` 缓存，同一份内容只写一次 |
| `vendor/ai-canvas/src/services/storageService.ts` | `MediaSerializationContext` 增加 `writeMedia`；`persistTransientMedia()` 在拿到字节后分流给宿主；`serializeProjectRecord()` 在没有项目目录时走宿主写入器，而不是直接抛错 |
| `vendor/ai-canvas/starmix/main.tsx` | 挂 Ctrl+S 手动保存（手动保存成功才能解除自动保存暂停） |
| `vendor/ai-canvas/src/store/store.projects.ts` | 失败提示改成「可按 Ctrl+S 重试保存」——画布窗口没有「导出项目备份」入口 |

三点实现取舍：

1. **接管点在 `persistTransientMedia()`，不是「传 dataUrl 的接口」。** 上游的 `inlineMediaBytes()` 已经同时处理 `data:` 与 `blob:`，并带 32/64 MB 上限；从这里分流能白拿这些约束。
2. **宿主模式下节点不写 `filePath`。** 上游的路径归属判定属于 Tauri 作品模型，宿主只要 `starmix-media://` 地址；写了 `filePath` 反而会被判成「项目外的外部素材」而触发复制失败。
3. **画布保存走的是上游 native 项目通道**（`saveNativeCurrentProject` → `serializeProjectRecord`），落库目标不是画布自己的 IndexedDB `projects` store。自检因此改为端到端断言：保存成功、媒体文件落盘、重开画布后节点地址已是 `starmix-media://`。

### 自检

`STARMIX_QA=ai-canvas` + `STARMIX_AI_CANVAS_INLINE=1`（`src/qa/qa.ts` 的 `runAiCanvasInlineQa`）：注入一张 `data:image/png` 源图 → 手动保存 → 断言无失败、媒体文件落盘 → 关窗重开 → 断言节点仍在、地址已是 `starmix-media://`、画布里没有 `data:` 残留。

### 验收结果

- 注入 `data:image/png` 节点后保存：不再出现红条，媒体落到 `media/ai-canvas/<画布 id>/assets/`。
- 关窗重开：节点仍在，`imageUrl` 已是 `starmix-media://local/ai-canvas/<画布 id>/assets/<digest>.png`，画布内无 `data:` 残留。
- `npm run typecheck`、`vendor/ai-canvas` 的 `tsc -b`、`npm run canvas:build`、`npm test`（含结构回归）全部通过。

### 遗留

- 画布窗口关闭重开后，`node.data.imageUrl` 在**本次会话内存**里仍是 `data:`（落库的是收敛后的地址），所以同一会话里后续每次保存都会重新走一次收敛；命中缓存后不再重复过 IPC。
- 已经暂停自动保存的旧窗口需要重开才能恢复（暂停只能由成功的手动保存解除）。

## 相关位置

| 主题 | 位置 |
|---|---|
| 整体嵌入方案与阶段记录 | [ai-canvas-embed.md](ai-canvas-embed.md) |
| 宿主入口 | `../../vendor/ai-canvas/starmix/main.tsx` |
| 宿主桥 | `../../src/preload/index.ts`、`../../vendor/ai-canvas/starmix/generation-bridge.ts` |
| 保存与自动保存 | `../../vendor/ai-canvas/src/services/storageService.ts`、`../../vendor/ai-canvas/src/store/store.projects.ts`、`../../vendor/ai-canvas/src/hooks/useAutoSave.ts` |
