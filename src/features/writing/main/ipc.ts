import { BrowserWindow, dialog, ipcMain } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  EpisodeDetail,
  EpisodeSummary,
  ImportMode,
  ImportResult,
  ImportSummary,
  ParsedNovelInfo,
  SaveScriptResult,
} from '../../../platform/contract';
import { IPC } from '../../../platform/contract';
import {
  applyImport,
  createProject,
  deleteProject,
  getEpisodeDetail,
  listEpisodes,
  listProjects,
  parseDraft,
  planImport,
  renameProject,
  saveEpisodeScript,
  setEpisodeAspect,
} from '../project';
import { convertScreenplay, getScreenplay, saveScreenplay } from '../screenplay';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const asNumber = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} 必须是数字`);
  return value;
};

const asMode = (value: unknown): ImportMode => {
  if (value !== 'append' && value !== 'overwrite') throw new Error('导入模式不合法');
  return value;
};

export function registerWritingIpc(): void {
  // ---------------- 「文」：项目与集 ----------------

  ipcMain.handle(IPC.projectsList, (): ReturnType<typeof listProjects> => listProjects());

  ipcMain.handle(IPC.projectsCreate, (_event, input: unknown) => {
    const payload = input as { name?: unknown };
    return createProject({ name: asString(payload?.name, 'name') });
  });

  ipcMain.handle(IPC.projectsRename, (_event, id: unknown, name: unknown) => {
    return renameProject(asString(id, 'id'), asString(name, 'name'));
  });

  ipcMain.handle(IPC.projectsDelete, (_event, id: unknown) => deleteProject(asString(id, 'id')));

  ipcMain.handle(IPC.episodesList, (_event, projectId: unknown): EpisodeSummary[] => {
    if (typeof projectId !== 'string' || projectId.length === 0) return [];
    return listEpisodes(projectId);
  });

  ipcMain.handle(IPC.pickTextFile, async (): Promise<{ fileName: string; text: string } | null> => {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(parent, {
      title: '选择小说文件',
      filters: [{ name: '文本文件', extensions: ['txt', 'md', 'markdown'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;

    const filePath = result.filePaths[0];
    const text = await readFile(filePath, 'utf8');
    return { fileName: path.basename(filePath), text };
  });

  ipcMain.handle(IPC.importParse, async (_event, input: unknown): Promise<ParsedNovelInfo> => {
    const payload = input as { text?: unknown; fileName?: unknown };
    return parseDraft(asString(payload?.text, 'text'), asString(payload?.fileName ?? '未命名.txt', 'fileName'));
  });

  ipcMain.handle(IPC.importPlan, (_event, input: unknown): ImportSummary => {
    const payload = input as { projectId?: unknown; token?: unknown; mode?: unknown; perEpisode?: unknown };
    return planImport(
      asString(payload?.projectId, 'projectId'),
      asString(payload?.token, 'token'),
      asMode(payload?.mode),
      asNumber(payload?.perEpisode, 'perEpisode'),
    );
  });

  ipcMain.handle(IPC.importApply, (_event, input: unknown): ImportResult => {
    const payload = input as { projectId?: unknown; token?: unknown; mode?: unknown; perEpisode?: unknown };
    return applyImport(
      asString(payload?.projectId, 'projectId'),
      asString(payload?.token, 'token'),
      asMode(payload?.mode),
      asNumber(payload?.perEpisode, 'perEpisode'),
    );
  });

  ipcMain.handle(IPC.episodeDetail, (_event, episodeId: unknown): EpisodeDetail | null => {
    if (typeof episodeId !== 'string' || episodeId.length === 0) return null;
    return getEpisodeDetail(episodeId);
  });

  ipcMain.handle(IPC.episodeSaveScript, (_event, episodeId: unknown, text: unknown): SaveScriptResult => {
    return saveEpisodeScript(asString(episodeId, 'episodeId'), asString(text, 'text'));
  });

  ipcMain.handle(IPC.episodeSetAspect, (_event, episodeId: unknown, aspectRatio: unknown): void => {
    setEpisodeAspect(asString(episodeId, 'episodeId'), asString(aspectRatio, 'aspectRatio'));
  });

  // ---------------- 「文」：剧本稿 ----------------

  ipcMain.handle(IPC.screenplayGet, (_event, episodeId: unknown) => {
    return getScreenplay(asString(episodeId, 'episodeId'));
  });

  ipcMain.handle(IPC.screenplaySave, (_event, episodeId: unknown, text: unknown) => {
    return saveScreenplay(asString(episodeId, 'episodeId'), asString(text, 'text'));
  });

  // 一集同时只允许一次转换：重复点「转成剧本」不会并行烧两份 token
  const screenplayJobs = new Map<string, AbortController>();

  ipcMain.handle(IPC.screenplayConvert, async (event, episodeId: unknown, overwrite: unknown) => {
    if (typeof overwrite !== 'boolean') throw new Error('覆盖参数不合法');
    const id = asString(episodeId, 'episodeId');
    if (screenplayJobs.has(id)) throw new Error('这一集正在转换中，等它结束或先取消');

    const controller = new AbortController();
    screenplayJobs.set(id, controller);
    const sender = event.sender;
    try {
      return await convertScreenplay(id, overwrite, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (!sender.isDestroyed()) {
            sender.send(IPC.screenplayProgress, { episodeId: id, ...progress });
          }
        },
      });
    } finally {
      screenplayJobs.delete(id);
    }
  });

  ipcMain.handle(IPC.screenplayCancel, (_event, episodeId: unknown) => {
    screenplayJobs.get(asString(episodeId, 'episodeId'))?.abort();
  });
}
