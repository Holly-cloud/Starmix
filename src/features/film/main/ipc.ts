import { ipcMain } from 'electron';
import { IPC } from '../../../platform/contract';
import {
  cancelSegmentVideo,
  generateSegmentVideo,
  previewSegmentPrompt,
  recoverVideoJob,
} from './generate/video';
import { getCanvasBoard } from './store/board';
import {
  deleteCanvasOutput,
  readOutputWorkflow,
  selectCanvasOutput,
} from './store/outputs';
import {
  previewSegmentReferences,
  saveSegmentReferenceSelection,
  setSegmentReferenceSkip,
} from './store/references';

const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`);
  return value;
};

const asNumber = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${field} 必须是数字`);
  return value;
};

const asStringList = (value: unknown, field: string): string[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error(`${field} 必须是数组`);
  return value.map((item, index) => asString(item, `${field}[${index}]`));
};

export function registerFilmIpc(): void {
  ipcMain.handle(IPC.canvasBoard, (_event, episodeId: unknown, durationTarget: unknown, setId: unknown) => {
    return getCanvasBoard(
      asString(episodeId, 'episodeId'),
      durationTarget === null || durationTarget === undefined ? null : asNumber(durationTarget, 'durationTarget'),
      setId === null || setId === undefined || setId === '' ? null : asString(setId, 'setId'),
    );
  });

  ipcMain.handle(IPC.canvasGenerate, async (event, segmentId: unknown, selectedImageIds: unknown) => {
    const id = asString(segmentId, 'segmentId');
    const selected = selectedImageIds === undefined || selectedImageIds === null
      ? undefined
      : asStringList(selectedImageIds, 'selectedImageIds');
    const sender = event.sender;
    return generateSegmentVideo(id, {
      selectedImageIds: selected,
      onProgress: (progress) => {
        if (!sender.isDestroyed()) sender.send(IPC.canvasProgress, progress);
      },
    });
  });

  ipcMain.handle(IPC.canvasPrompt, (_event, segmentId: unknown, selectedImageIds: unknown) => {
    const selected = selectedImageIds === undefined || selectedImageIds === null
      ? undefined
      : asStringList(selectedImageIds, 'selectedImageIds');
    return previewSegmentPrompt(asString(segmentId, 'segmentId'), selected);
  });

  ipcMain.handle(IPC.canvasReferences, (_event, segmentId: unknown) => {
    return previewSegmentReferences(asString(segmentId, 'segmentId'));
  });

  ipcMain.handle(IPC.canvasReferencesSave, (_event, segmentId: unknown, selectedImageIds: unknown) => {
    if (!Array.isArray(selectedImageIds) || selectedImageIds.some((id) => typeof id !== 'string')) {
      throw new Error('参考图选择不合法');
    }
    return saveSegmentReferenceSelection(asString(segmentId, 'segmentId'), selectedImageIds);
  });

  ipcMain.handle(
    IPC.canvasReferenceSkip,
    (_event, segmentId: unknown, assetVersionId: unknown, skipped: unknown) => {
      if (typeof skipped !== 'boolean') throw new Error('skipped 必须是布尔值');
      return setSegmentReferenceSkip(
        asString(segmentId, 'segmentId'),
        asString(assetVersionId, 'assetVersionId'),
        skipped,
      );
    },
  );

  ipcMain.handle(IPC.canvasCancel, (_event, segmentId: unknown) => {
    cancelSegmentVideo(asString(segmentId, 'segmentId'));
  });

  ipcMain.handle(IPC.canvasSelectOutput, (_event, outputId: unknown) => {
    return selectCanvasOutput(asString(outputId, 'outputId'));
  });

  ipcMain.handle(IPC.canvasOutputWorkflow, (_event, outputId: unknown) => {
    return readOutputWorkflow(asString(outputId, 'outputId'));
  });

  ipcMain.handle(IPC.canvasDeleteOutput, (_event, outputId: unknown) => {
    return deleteCanvasOutput(asString(outputId, 'outputId'));
  });

  ipcMain.handle(IPC.taskVideoRecover, (_event, jobId: unknown) => {
    return recoverVideoJob(asString(jobId, 'jobId'));
  });
}
