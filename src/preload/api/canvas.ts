import { ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type {
  AiCanvasImageInput,
  AiCanvasInlineMediaInput,
  AiCanvasInlineMediaResult,
  AiCanvasPromptInput,
  AiCanvasSaveAssetInput,
  AiCanvasSaveOutputInput,
  AiCanvasVideoInput,
  CreationCanvasAssetOption,
  CreationCanvasTargetList,
  StarmixApi,
  StarmixCanvasApi,
} from '../../platform/contract';
import { IPC } from '../../platform/contract';

type CanvasWindowApi = Pick<StarmixApi, 'openCreationCanvasWindow' | 'seedEpisodeCanvas'>;

/** 主窗口里打开 / 铺入画布的入口。 */
export const canvasWindowApi: CanvasWindowApi = {
  openCreationCanvasWindow: (projectId, options) =>
    ipcRenderer.invoke(IPC.creationCanvasWindowOpen, projectId, options ?? null),
  seedEpisodeCanvas: (input) => ipcRenderer.invoke(IPC.creationCanvasSeedOpen, input),
};

/** 独立画布窗口的 contextBridge 面（starmixCanvas）。 */
export const canvasApi: StarmixCanvasApi = {
  generateImage: (input: AiCanvasImageInput) => ipcRenderer.invoke(IPC.aiCanvasGenerateImage, input),
  generateVideo: (input: AiCanvasVideoInput) => ipcRenderer.invoke(IPC.aiCanvasGenerateVideo, input),
  cancelGeneration: (requestId: string) => ipcRenderer.invoke(IPC.aiCanvasCancelGeneration, requestId),
  generationStatus: (requestId: string) => ipcRenderer.invoke(IPC.aiCanvasGenerationStatus, requestId),
  awaitGeneration: (requestId: string) => ipcRenderer.invoke(IPC.aiCanvasAwaitGeneration, requestId),
  readGenerationLog: (requestId: string) => ipcRenderer.invoke(IPC.aiCanvasGenerationLog, requestId),
  listMediaPresets: () => ipcRenderer.invoke(IPC.aiCanvasMediaPresets),
  listAssets: (projectId: string): Promise<CreationCanvasAssetOption[]> =>
    ipcRenderer.invoke(IPC.creationCanvasAssets, projectId),
  listAssetImages: (assetId: string): Promise<CreationCanvasAssetOption[]> =>
    ipcRenderer.invoke(IPC.creationCanvasAssetImages, assetId),
  onAssetImagesChanged: (handler: (assetId: string) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, assetId: string): void => handler(assetId);
    ipcRenderer.on(IPC.creationCanvasAssetImagesChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.creationCanvasAssetImagesChanged, listener);
    };
  },
  listTargets: (): Promise<CreationCanvasTargetList> =>
    ipcRenderer.invoke(IPC.creationCanvasTargets),
  clearCanvasMedia: (): Promise<void> => ipcRenderer.invoke(IPC.creationCanvasClearMedia),
  getCanvasSeed: (input: { episodeId: string; durationTarget: number; setId: string | null }) =>
    ipcRenderer.invoke(IPC.creationCanvasSeed, input),
  onCanvasSeedRefresh: (handler: () => void): (() => void) => {
    const listener = (): void => handler();
    ipcRenderer.on(IPC.creationCanvasSeedRefresh, listener);
    return () => {
      ipcRenderer.removeListener(IPC.creationCanvasSeedRefresh, listener);
    };
  },
  saveOutput: (input: AiCanvasSaveOutputInput): Promise<string | null> =>
    ipcRenderer.invoke(IPC.aiCanvasSaveOutput, input),
  saveImageToAssetVersion: (input: AiCanvasSaveAssetInput): Promise<void> =>
    ipcRenderer.invoke(IPC.aiCanvasSaveAsset, input),
  saveInlineMedia: (input: AiCanvasInlineMediaInput): Promise<AiCanvasInlineMediaResult> =>
    ipcRenderer.invoke(IPC.aiCanvasSaveInlineMedia, input),
  transformPrompt: (input: AiCanvasPromptInput): Promise<string> =>
    ipcRenderer.invoke(IPC.aiCanvasTransformPrompt, input),
};
