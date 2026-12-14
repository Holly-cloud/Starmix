import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { releaseVersion } from '../platform/updater/version.mjs';
import type {
  AppInfo,
  BackupExportResult,
  BackupPickResult,
  LlmTask,
  RevealTarget,
  UpdateMode,
} from '../platform/contract';
import { BACKUP_RESTORE_WORD, IPC } from '../platform/contract';
import { exportBackup, inspectBackup, restoreBackup } from '../platform/core/backup';
import { resolveDatabasePath } from '../platform/core/db';
import { isPackagedRuntime } from '../platform/core/app-paths';
import { configDir, dataRoot } from '../platform/core/data-paths';
import { mediaRoot } from '../platform/core/media-paths';
import { RESET_WORD, relaunchApp, resetAppData } from '../platform/core/reset';
import { applyThemeSource, applyWindowBackgrounds } from '../platform/core/theme';
import {
  addProviderFromPreset,
  deleteProvider,
  getConfigView,
  saveAppearance,
  saveComfySettings,
  saveUpdateSettings,
  setBinding,
  setVideoProvider,
  TASK_META,
  updateProvider,
} from '../platform/config/config';
import {
  checkForUpdate,
  clearUpdaterCache,
  downloadUpdate,
  makeLatestYml,
  quitAndInstall,
  reloadUpdater,
  testUpdateSource,
  updateState,
  updaterCache,
} from '../platform/updater/updater';
import { testProvider } from '../platform/render/providers';
import { skillsOverrideDir } from '../platform/render/skills';
import { cancelTask, listTasks } from '../platform/render/tasks';
import { listLlmStreams, onLlmStreamEvent } from '../platform/render/llm-streams';
import { registerWritingIpc } from '../features/writing';
import { registerAssetsIpc } from '../features/assets';
import { registerStoryboardIpc, flaggedMissingNames } from '../features/storyboard';
import { createAssetUsagePort } from '../features/storyboard/main/store/shot-assets';
import { registerFilmIpc, buildEpisodeCanvasSeed } from '../features/film';
import { registerCanvasIpc } from '../features/canvas';
import { schemaStats } from '../features/writing/project';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const asNumber = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} 必须是数字`);
  return value;
};

const asTask = (value: unknown): LlmTask => {
  const hit = TASK_META.find((meta) => meta.task === value);
  if (!hit) throw new Error('用途不合法');
  return hit.task;
};

const asRevealTarget = (value: unknown): RevealTarget => {
  if (value === 'skills' || value === 'config' || value === 'data' || value === 'media') return value;
  throw new Error('打开目录的目标不合法');
};

/** 平台与组合根自己的通道：应用信息、后台任务、配置、更新、重置、备份。 */
function registerSystemIpc(): void {
  ipcMain.handle(IPC.appInfo, (): AppInfo => {
    const stats = schemaStats();
    return {
      appVersion: releaseVersion(app.getVersion()),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      dbPath: resolveDatabasePath(),
      tables: stats.tables,
      views: stats.views,
    };
  });

  ipcMain.handle(IPC.tasksList, () => listTasks());

  ipcMain.handle(IPC.llmStreams, () => listLlmStreams());

  ipcMain.handle(IPC.taskCancel, (_event, jobId: unknown) => {
    cancelTask(asString(jobId, 'jobId'));
  });

  ipcMain.handle(IPC.configGet, () => getConfigView());

  // 更新：主动操作都返回最新状态，主进程也会在状态变化时推送
  ipcMain.handle(IPC.updateState, () => updateState());
  ipcMain.handle(IPC.updateCheck, () => checkForUpdate());
  ipcMain.handle(IPC.updateDownload, () => downloadUpdate());
  ipcMain.handle(IPC.updateInstall, () => quitAndInstall());
  ipcMain.handle(IPC.updateSaveSettings, async (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    saveUpdateSettings({
      mode: (payload.mode === 'lan' || payload.mode === 'github' ? payload.mode : 'off') as UpdateMode,
      autoDownload: payload.autoDownload === true,
      lanRole: payload.lanRole === 'client' ? 'client' : 'server',
      lanPort: Number(payload.lanPort),
      lanDir: typeof payload.lanDir === 'string' && payload.lanDir ? payload.lanDir : null,
      lanOn: payload.lanOn === true,
      lanUrl: typeof payload.lanUrl === 'string' ? payload.lanUrl : '',
      githubOwner: typeof payload.githubOwner === 'string' ? payload.githubOwner : '',
      githubRepo: typeof payload.githubRepo === 'string' ? payload.githubRepo : '',
    });
    // 存完立刻生效：切线路要起停服务，界面拿返回值直接 setState，
    // 所以这里必须是「更新状态」而不是配置对象。
    return reloadUpdater();
  });

  ipcMain.handle(IPC.updateTestSource, (_event, url: unknown) => {
    return testUpdateSource(asString(url, 'url'));
  });

  ipcMain.handle(IPC.updateMakeLatest, () => makeLatestYml());

  ipcMain.handle(IPC.updateCache, () => updaterCache());

  ipcMain.handle(IPC.updateCacheClear, () => {
    const current = updateState();
    if (current.phase === 'downloading') throw new Error('正在下载，等它下完再清');
    return clearUpdaterCache();
  });

  // 重置本机数据：确认词必须原样对上，删完再重启。
  ipcMain.handle(IPC.appReset, async (_event, confirm: unknown): Promise<{ removed: number }> => {
    if (asString(confirm, 'confirm').trim() !== RESET_WORD) {
      throw new Error('确认词不正确，没有删除任何数据');
    }
    const report = await resetAppData();
    if (report.failed.length) {
      const labels = [...new Set(report.failed.map((item) => item.label))].join('、');
      throw new Error(`有 ${report.failed.length} 项没能删除：${labels}。关闭占用这些文件的程序后重试`);
    }
    // 删完立刻重启：库已经关了，界面再拉数据只会刷出一片「数据库尚未打开」。
    // 成功时不需要把结果回给界面——窗口马上就没了。
    relaunchApp();
    return { removed: report.removed.length };
  });

  ipcMain.handle(IPC.backupExport, async (): Promise<BackupExportResult | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const now = new Date();
    const pad = (value: number): string => String(value).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const picked = await dialog.showSaveDialog(parent, {
      title: '导出软件数据',
      defaultPath: path.join(app.getPath('documents'), `starmix-backup-${stamp}.starmix`),
      filters: [{ name: 'Starmix 备份', extensions: ['starmix'] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const filePath = picked.filePath.toLowerCase().endsWith('.starmix')
      ? picked.filePath
      : `${picked.filePath}.starmix`;
    const summary = await exportBackup(filePath);
    return { filePath, summary };
  });

  ipcMain.handle(IPC.backupPick, async (): Promise<BackupPickResult | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const picked = await dialog.showOpenDialog(parent, {
      title: '选择 Starmix 备份',
      filters: [{ name: 'Starmix 备份', extensions: ['starmix'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const filePath = picked.filePaths[0];
    return { filePath, summary: inspectBackup(filePath) };
  });

  // 导入覆盖本机全部数据：先校验确认词，再恢复并重启。
  ipcMain.handle(
    IPC.backupImport,
    async (_event, filePath: unknown, confirm: unknown): Promise<{ restored: true }> => {
      if (asString(confirm, 'confirm').trim() !== BACKUP_RESTORE_WORD) {
        throw new Error('确认词不正确，没有导入任何数据');
      }
      const file = asString(filePath, 'filePath');
      if (!path.isAbsolute(file)) throw new Error('备份路径不合法');
      await restoreBackup(file);
      return { restored: true };
    },
  );

  ipcMain.handle(IPC.updatePickDir, async (): Promise<string | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(parent, {
      title: '选择发布目录（放 latest.yml 与安装包）',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(IPC.configAddProviderPreset, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return addProviderFromPreset({
      presetId: asString(payload.presetId, 'presetId'),
      name: payload.name === undefined ? undefined : asString(payload.name, 'name'),
      apiKey: payload.apiKey === undefined ? undefined : asString(payload.apiKey, 'apiKey'),
    });
  });

  ipcMain.handle(IPC.configUpdateProvider, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return updateProvider({
      id: asString(payload.id, 'id'),
      name: payload.name === undefined ? undefined : asString(payload.name, 'name'),
      apiKey: payload.apiKey === undefined ? undefined : asString(payload.apiKey, 'apiKey'),
      comfyTarget:
        payload.comfyTarget === undefined ? undefined : asString(payload.comfyTarget, 'comfyTarget'),
    });
  });

  ipcMain.handle(IPC.configDeleteProvider, (_event, providerId: unknown) => {
    return deleteProvider(asString(providerId, 'providerId'));
  });

  ipcMain.handle(IPC.configTestProvider, (_event, providerId: unknown) => {
    return testProvider(asString(providerId, 'providerId'));
  });

  ipcMain.handle(IPC.configSetBinding, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return setBinding({
      task: asTask(payload.task),
      providerId:
        payload.providerId === null || payload.providerId === undefined
          ? null
          : asString(payload.providerId, 'providerId'),
      model: payload.model === null || payload.model === undefined ? null : asString(payload.model, 'model'),
      temperature:
        payload.temperature === null || payload.temperature === undefined
          ? null
          : asNumber(payload.temperature, 'temperature'),
    });
  });

  ipcMain.handle(IPC.configSetVideoProvider, (_event, providerId: unknown) => {
    return setVideoProvider(
      providerId === null || providerId === undefined ? null : asString(providerId, 'providerId'),
    );
  });

  ipcMain.handle(IPC.configSaveComfy, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    return saveComfySettings({
      turboMode: payload.turboMode === true,
      turboSteps: asNumber(payload.turboSteps, '加速步数'),
    });
  });

  ipcMain.handle(IPC.configSaveAppearance, (_event, input: unknown) => {
    const payload = (input ?? {}) as Record<string, unknown>;
    const theme = payload.theme;
    if (theme !== 'system' && theme !== 'light' && theme !== 'dark') throw new Error('主题不合法');
    const view = saveAppearance({ theme });
    applyThemeSource(view.appearance.theme);
    applyWindowBackgrounds();
    return view;
  });

  ipcMain.handle(IPC.configReveal, (_event, target: unknown): void => {
    const resolved = asRevealTarget(target);
    const paths: Record<RevealTarget, string> = {
      skills: skillsOverrideDir(),
      config: configDir(),
      data: dataRoot(),
      media: mediaRoot(),
      // 程序目录：安装版是安装目录，开发态是项目根（__dirname 指到 out/main）
      app: isPackagedRuntime() ? path.dirname(app.getPath('exe')) : app.getAppPath(),
      cache: updaterCache().dir,
    };
    const targetPath = paths[resolved];
    void shell.openPath(existsSync(targetPath) ? targetPath : dataRoot());
  });

  // 流式模型输出：不管任务从哪一页发起，都广播给所有窗口的监控按钮。
  onLlmStreamEvent((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC.llmStreamEvent, event);
    }
  });
}

export function registerIpcHandlers(): void {
  registerWritingIpc();
  registerAssetsIpc({ usage: createAssetUsagePort(), missingNames: flaggedMissingNames });
  registerStoryboardIpc();
  registerFilmIpc();
  registerCanvasIpc({ buildEpisodeSeed: buildEpisodeCanvasSeed });
  registerSystemIpc();
}
