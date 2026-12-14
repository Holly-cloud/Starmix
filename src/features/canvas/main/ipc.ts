import { BrowserWindow, ipcMain } from 'electron';
import type { CanvasSeed, CanvasSeedOpenInput } from '../contract';
import { IPC } from '../../../platform/contract';
import {
  cancelAiCanvasGeneration,
  generateAiCanvasImage,
  generateAiCanvasVideo,
  listAiCanvasMediaPresets,
} from './ai-canvas-generation';
import { awaitAiCanvasGeneration, getAiCanvasGenerationStatus, readAiCanvasGenerationLog } from './ai-canvas-jobs';
import { clearAiCanvasMedia, saveAiCanvasInlineMedia } from './ai-canvas-media';
import { saveAiCanvasImageToAssetVersion, saveAiCanvasOutput } from './ai-canvas-output';
import { transformAiCanvasPrompt } from './ai-canvas-prompt';
import { openAiCanvasWindow } from './ai-canvas-window';
import { listCreationCanvasAssetImages, listCreationCanvasAssets } from './canvas';
import { listStoryboardCanvasTargets } from './canvas-targets';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const canvasSeedQueryOf = (input: unknown): { episodeId: string; durationTarget: number; setId: string | null } => {
  const payload = (input ?? {}) as Record<string, unknown>;
  const durationTarget = Number(payload['durationTarget']);
  if (!Number.isFinite(durationTarget) || durationTarget <= 0) throw new Error('durationTarget 必须是正数');
  return {
    episodeId: asString(payload['episodeId'], 'episodeId'),
    durationTarget: Math.round(durationTarget),
    setId: typeof payload['setId'] === 'string' && payload['setId'] ? payload['setId'] : null,
  };
};

/** 铺画布的种子由成片域生成；由组合根注入，画布域不反向 import 成片域。 */
export interface CanvasIpcDeps {
  buildEpisodeSeed: (query: { episodeId: string; durationTarget: number; setId: string | null }) => CanvasSeed;
}

export function registerCanvasIpc(deps: CanvasIpcDeps): void {
  ipcMain.handle(IPC.creationCanvasAssets, (_event, projectId: unknown) => listCreationCanvasAssets(asString(projectId, 'projectId')));
  ipcMain.handle(IPC.creationCanvasAssetImages, (_event, assetId: unknown) => listCreationCanvasAssetImages(asString(assetId, 'assetId')));
  ipcMain.handle(IPC.creationCanvasTargets, () => listStoryboardCanvasTargets());
  ipcMain.handle(IPC.creationCanvasClearMedia, () => clearAiCanvasMedia());
  ipcMain.handle(IPC.creationCanvasWindowOpen, (_event, projectId: unknown, options: unknown) => {
    const payload = (options ?? {}) as Record<string, unknown>;
    const episodeId = typeof payload['episodeId'] === 'string' && payload['episodeId'] ? payload['episodeId'] : null;
    const durationTarget = Number(payload['durationTarget']);
    openAiCanvasWindow(asString(projectId, 'projectId'), {
      episodeId,
      setId: typeof payload['setId'] === 'string' && payload['setId'] ? payload['setId'] : null,
      durationTarget: Number.isFinite(durationTarget) && durationTarget > 0 ? Math.round(durationTarget) : null,
      name: typeof payload['name'] === 'string' && payload['name'] ? payload['name'] : null,
      home: payload['home'] === true,
    });
  });

  ipcMain.handle(IPC.creationCanvasSeed, (_event, input: unknown) => deps.buildEpisodeSeed(canvasSeedQueryOf(input)));

  ipcMain.handle(IPC.creationCanvasSeedOpen, (_event, input: unknown) => {
    const query = canvasSeedQueryOf(input);
    const projectId = asString((input as CanvasSeedOpenInput).projectId, 'projectId');
    const seed = deps.buildEpisodeSeed(query);
    if (seed.segments.length === 0) throw new Error('这套分镜还没有段');
    openAiCanvasWindow(projectId, {
      episodeId: query.episodeId,
      setId: seed.setId,
      durationTarget: query.durationTarget,
      name: seed.name,
    });
    return { segments: seed.segments.length, assets: seed.assets.length, missing: seed.missingAssetNames.length };
  });

  ipcMain.handle(IPC.aiCanvasGenerateImage, (_event, input: unknown) =>
    generateAiCanvasImage(input as Parameters<typeof generateAiCanvasImage>[0]));
  ipcMain.handle(IPC.aiCanvasGenerateVideo, (_event, input: unknown) =>
    generateAiCanvasVideo(input as Parameters<typeof generateAiCanvasVideo>[0]));
  ipcMain.handle(IPC.aiCanvasCancelGeneration, (_event, requestId: unknown) =>
    cancelAiCanvasGeneration(asString(requestId, 'requestId')));
  ipcMain.handle(IPC.aiCanvasGenerationStatus, (_event, requestId: unknown) =>
    getAiCanvasGenerationStatus(asString(requestId, 'requestId')));
  ipcMain.handle(IPC.aiCanvasAwaitGeneration, (_event, requestId: unknown) =>
    awaitAiCanvasGeneration(asString(requestId, 'requestId')));
  ipcMain.handle(IPC.aiCanvasGenerationLog, (_event, requestId: unknown) =>
    readAiCanvasGenerationLog(asString(requestId, 'requestId')));
  ipcMain.handle(IPC.aiCanvasMediaPresets, () => listAiCanvasMediaPresets());
  ipcMain.handle(IPC.aiCanvasSaveOutput, (event, input: unknown) =>
    saveAiCanvasOutput(
      input as Parameters<typeof saveAiCanvasOutput>[0],
      BrowserWindow.fromWebContents(event.sender),
    ));
  ipcMain.handle(IPC.aiCanvasSaveAsset, (_event, input: unknown) =>
    saveAiCanvasImageToAssetVersion(input as Parameters<typeof saveAiCanvasImageToAssetVersion>[0]));
  ipcMain.handle(IPC.aiCanvasSaveInlineMedia, (_event, input: unknown) =>
    saveAiCanvasInlineMedia(input as Parameters<typeof saveAiCanvasInlineMedia>[0]));
  ipcMain.handle(IPC.aiCanvasTransformPrompt, (_event, input: unknown) =>
    transformAiCanvasPrompt(input as Parameters<typeof transformAiCanvasPrompt>[0]));
}
