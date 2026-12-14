import { ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { SplitAnalysisProgress, StarmixApi } from '../../platform/contract';
import { IPC } from '../../platform/contract';

type StoryboardApi = Pick<
  StarmixApi,
  | 'getShotsBoard'
  | 'getSegmentDetail'
  | 'createSegment'
  | 'saveSegment'
  | 'deleteSegment'
  | 'setShotAssets'
  | 'exportShotsMarkdown'
  | 'getSplitPreparation'
  | 'getSplitSourceState'
  | 'getSplitSettings'
  | 'setSplitEngine'
  | 'prepareSplitSnapshot'
  | 'cancelSplitSnapshot'
  | 'onSplitSnapshotProgress'
  | 'retrySplitJob'
  | 'splitSegment'
  | 'applySplit'
  | 'regenerateSetSegment'
  | 'activateSegmentSet'
  | 'deleteSegmentSet'
  | 'startSplitJob'
  | 'getSplitJob'
  | 'getSplitJobRun'
  | 'markSplitJobApplied'
>;

export const storyboardApi: StoryboardApi = {
  getShotsBoard: (episodeId: string, durationTarget: number | null) =>
    ipcRenderer.invoke(IPC.shotsBoard, episodeId, durationTarget),
  getSegmentDetail: (segmentId: string) => ipcRenderer.invoke(IPC.segmentDetail, segmentId),
  createSegment: (episodeId: string, durationTarget: number) =>
    ipcRenderer.invoke(IPC.segmentCreate, episodeId, durationTarget),
  saveSegment: (segmentId: string, input) => ipcRenderer.invoke(IPC.segmentSave, segmentId, input),
  deleteSegment: (segmentId: string) => ipcRenderer.invoke(IPC.segmentDelete, segmentId),
  setShotAssets: (shotId: string, assets) => ipcRenderer.invoke(IPC.shotAssetsSet, shotId, assets),
  exportShotsMarkdown: (episodeId: string, durationTarget: number) =>
    ipcRenderer.invoke(IPC.shotsExport, episodeId, durationTarget),
  getSplitPreparation: (episodeId: string, durationTarget: number, engine?) =>
    ipcRenderer.invoke(IPC.splitPreparation, episodeId, durationTarget, engine),
  getSplitSourceState: (episodeId: string, engine) =>
    ipcRenderer.invoke(IPC.splitSourceState, episodeId, engine),
  getSplitSettings: () => ipcRenderer.invoke(IPC.splitSettingsGet),
  setSplitEngine: (engine) => ipcRenderer.invoke(IPC.splitSettingsSet, engine),
  prepareSplitSnapshot: (input) => ipcRenderer.invoke(IPC.splitSnapshotPrepare, input),
  cancelSplitSnapshot: (requestId: string) => ipcRenderer.invoke(IPC.splitSnapshotCancel, requestId),
  onSplitSnapshotProgress: (handler) => {
    const listener = (_event: IpcRendererEvent, progress: SplitAnalysisProgress): void => handler(progress);
    ipcRenderer.on(IPC.splitSnapshotProgress, listener);
    return () => { ipcRenderer.removeListener(IPC.splitSnapshotProgress, listener); };
  },
  retrySplitJob: (jobId: string, seq: number) => ipcRenderer.invoke(IPC.splitJobRetry, jobId, seq),
  splitSegment: (input) => ipcRenderer.invoke(IPC.splitSegment, input),
  applySplit: (input) => ipcRenderer.invoke(IPC.splitApply, input),
  regenerateSetSegment: (setId: string, sourceIndex: number) => ipcRenderer.invoke(IPC.splitRegenerateSet, setId, sourceIndex),
  activateSegmentSet: (setId: string) => ipcRenderer.invoke(IPC.segmentSetActivate, setId),
  deleteSegmentSet: (setId: string) => ipcRenderer.invoke(IPC.segmentSetDelete, setId),
  startSplitJob: (input) => ipcRenderer.invoke(IPC.splitJobStart, input),
  getSplitJob: (jobId: string) => ipcRenderer.invoke(IPC.splitJobGet, jobId),
  getSplitJobRun: (jobId: string) => ipcRenderer.invoke(IPC.splitJobRun, jobId),
  markSplitJobApplied: (jobId: string) => ipcRenderer.invoke(IPC.splitJobApplied, jobId),
};
