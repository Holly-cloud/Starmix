# 交接：画布内联媒体导致自动保存失败（2026-12-04）

## 状态

待修。本文只记录现场、链路与待批方案，**没有改代码**。界面文案或入口若调整，先按 `AGENTS.md` 准则 2 报方案。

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

## 修复方案（待批，未实施）

### 方案 A · 宿主落盘内联媒体（推荐）

1. 给 `window.starmixCanvas` 增加 `saveInlineMedia({ projectId, dataUrl, fileName })`：preload 暴露 IPC（`../../src/preload/index.ts:192-206`），主进程把 base64 写入 `mediaRoot()/ai-canvas/<projectId>/assets/`，返回 `{ filePath, fileUrl }`，`fileUrl` 用 `toMediaUrl()` 生成。
2. 在保存序列化前把内联媒体换成 `starmix-media://`。优先改上游 `serializeProjectRecord()` 的无目录分支（`../../vendor/ai-canvas/src/services/storageService.ts:1067-1072`），让它在抛错前通过宿主 API 收敛媒体；不要在组合根里猜节点结构。具体接线点由实现者确认后写进本文。
3. 收敛成功后让本次保存继续走原流程；失败仍保留现有「阻止覆盖保存」语义，不能静默写死数据。

### 方案 B · 只修提示与快捷键（不替代 A）

在宿主挂载 Ctrl+S，并把 toast 文案改成与当前宿主一致的说法。这只能消除误导，保存仍然失败。

### 临时绕行

把源图用「资产」面板重新添加，或重新生成，让节点地址变成 `starmix-media://`。重开画布确认不再报错。

## 验收

- 造一个含 `data:image/png;base64,...` 的源图节点，等 2 秒：无红条。
- 关闭重开画布：节点与图片仍在；IndexedDB 对应记录不再含 `data:` / `blob:`。
- `npm run typecheck`、`npm run canvas:build`、`npm test`（含结构回归）通过。
- 若要加自检，按 `src/qa/qa.ts` 的 `run<流程>Qa` 模式接入，不新建脚本目录。

## 相关位置

| 主题 | 位置 |
|---|---|
| 整体嵌入方案与阶段记录 | [ai-canvas-embed.md](ai-canvas-embed.md) |
| 宿主入口 | `../../vendor/ai-canvas/starmix/main.tsx` |
| 宿主桥 | `../../src/preload/index.ts`、`../../vendor/ai-canvas/starmix/generation-bridge.ts` |
| 保存与自动保存 | `../../vendor/ai-canvas/src/services/storageService.ts`、`../../vendor/ai-canvas/src/store/store.projects.ts`、`../../vendor/ai-canvas/src/hooks/useAutoSave.ts` |
