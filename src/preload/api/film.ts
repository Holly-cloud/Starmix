import { ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { CanvasProgress, StarmixApi } from '../../platform/contract';
import { IPC } from '../../platform/contract';

type FilmApi = Pick<
  StarmixApi,
  | 'getCanvasBoard'
  | 'previewSegmentPrompt'
  | 'previewSegmentReferences'
  | 'saveSegmentReferenceSelection'
  | 'setSegmentReferenceSkip'
  | 'generateSegmentVideo'
  | 'cancelSegmentVideo'
  | 'selectCanvasOutput'
  | 'deleteCanvasOutput'
  | 'readOutputWorkflow'
  | 'onCanvasProgress'
  | 'recoverVideoJob'
>;

export const filmApi: FilmApi = {
  getCanvasBoard: (episodeId: string, durationTarget: number | null, setId?: string | null) =>
    ipcRenderer.invoke(IPC.canvasBoard, episodeId, durationTarget, setId),
  previewSegmentPrompt: (segmentId: string, selectedImageIds?: string[]) =>
    ipcRenderer.invoke(IPC.canvasPrompt, segmentId, selectedImageIds),
  previewSegmentReferences: (segmentId: string) => ipcRenderer.invoke(IPC.canvasReferences, segmentId),
  saveSegmentReferenceSelection: (segmentId: string, selectedImageIds: string[]) =>
    ipcRenderer.invoke(IPC.canvasReferencesSave, segmentId, selectedImageIds),
  setSegmentReferenceSkip: (segmentId: string, assetVersionId: string, skipped: boolean) =>
    ipcRenderer.invoke(IPC.canvasReferenceSkip, segmentId, assetVersionId, skipped),
  generateSegmentVideo: (segmentId: string, selectedImageIds?: string[]) =>
    ipcRenderer.invoke(IPC.canvasGenerate, segmentId, selectedImageIds),
  cancelSegmentVideo: (segmentId: string) => ipcRenderer.invoke(IPC.canvasCancel, segmentId),
  selectCanvasOutput: (outputId: string) => ipcRenderer.invoke(IPC.canvasSelectOutput, outputId),
  deleteCanvasOutput: (outputId: string) => ipcRenderer.invoke(IPC.canvasDeleteOutput, outputId),
  readOutputWorkflow: (outputId: string) => ipcRenderer.invoke(IPC.canvasOutputWorkflow, outputId),
  onCanvasProgress: (handler) => {
    const listener = (_event: IpcRendererEvent, payload: CanvasProgress): void => handler(payload);
    ipcRenderer.on(IPC.canvasProgress, listener);
    return () => {
      ipcRenderer.removeListener(IPC.canvasProgress, listener);
    };
  },
  recoverVideoJob: (jobId: string) => ipcRenderer.invoke(IPC.taskVideoRecover, jobId),
};
