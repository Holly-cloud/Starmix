import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type {
  CanvasProgress,
  CreationCanvasProgress,
  LlmStreamEvent,
  ScreenplayProgress,
  SplitAnalysisProgress,
  SplitEngineId,
  StarmixApi,
  UpdateState,
} from '../platform/contract';
import { IPC } from '../platform/contract';

// 只暴露具体方法，不暴露 ipcRenderer 本身：
// 渲染进程拿不到任意通道，也就无法调用未注册的能力。
const api: StarmixApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo),
  listProjects: () => ipcRenderer.invoke(IPC.projectsList),
  createProject: (input) => ipcRenderer.invoke(IPC.projectsCreate, input),
  renameProject: (projectId: string, name: string) =>
    ipcRenderer.invoke(IPC.projectsRename, projectId, name),
  deleteProject: (projectId: string) => ipcRenderer.invoke(IPC.projectsDelete, projectId),
  listEpisodes: (projectId: string) => ipcRenderer.invoke(IPC.episodesList, projectId),
  pickTextFile: () => ipcRenderer.invoke(IPC.pickTextFile),
  parseNovel: (input) => ipcRenderer.invoke(IPC.importParse, input),
  planImport: (input) => ipcRenderer.invoke(IPC.importPlan, input),
  applyImport: (input) => ipcRenderer.invoke(IPC.importApply, input),
  getEpisodeDetail: (episodeId: string) => ipcRenderer.invoke(IPC.episodeDetail, episodeId),
  saveEpisodeScript: (episodeId: string, text: string) =>
    ipcRenderer.invoke(IPC.episodeSaveScript, episodeId, text),
  setEpisodeAspect: (episodeId: string, aspectRatio: string) =>
    ipcRenderer.invoke(IPC.episodeSetAspect, episodeId, aspectRatio),
  getProjectAssetStyle: (projectId) => ipcRenderer.invoke(IPC.projectAssetStyle, projectId),
  updateProjectAssetStyle: (projectId, profile, hash) => ipcRenderer.invoke(IPC.projectAssetStyleUpdate, projectId, profile, hash),
  confirmAssetImageStyle: (imageId, hash) => ipcRenderer.invoke(IPC.assetImageStyleConfirm, imageId, hash),
  previewAssetImage: (versionId, mode) => ipcRenderer.invoke(IPC.assetImagePreview, versionId, mode),
  listAssets: (projectId: string) => ipcRenderer.invoke(IPC.assetsList, projectId),
  listMissingAssets: (episodeId: string) => ipcRenderer.invoke(IPC.assetsMissing, episodeId),
  getAssetDetail: (assetId: string) => ipcRenderer.invoke(IPC.assetDetail, assetId),
  createAsset: (input) => ipcRenderer.invoke(IPC.assetCreate, input),
  renameAsset: (assetId: string, name: string) => ipcRenderer.invoke(IPC.assetRename, assetId, name),
  addAssetAlias: (assetId: string, alias: string) => ipcRenderer.invoke(IPC.assetAliasAdd, assetId, alias),
  removeAssetAlias: (assetId: string, alias: string) =>
    ipcRenderer.invoke(IPC.assetAliasRemove, assetId, alias),
  deleteAsset: (assetId: string) => ipcRenderer.invoke(IPC.assetDelete, assetId),
  createAssetVersion: (assetId: string, label: string) =>
    ipcRenderer.invoke(IPC.assetVersionCreate, assetId, label),
  updateAssetVersion: (versionId: string, input) =>
    ipcRenderer.invoke(IPC.assetVersionUpdate, versionId, input),
  deleteAssetVersion: (versionId: string) => ipcRenderer.invoke(IPC.assetVersionDelete, versionId),
  setActiveAssetVersion: (assetId: string, versionId: string) =>
    ipcRenderer.invoke(IPC.assetSetActiveVersion, assetId, versionId),
  addAssetImage: (versionId: string) => ipcRenderer.invoke(IPC.assetImageAdd, versionId),
  generateAssetImage: (versionId, mode, fingerprint) =>
    ipcRenderer.invoke(IPC.assetImageGenerate, versionId, mode, fingerprint),
  prepareAssetPromptDraft: (versionId, allowDesignDetails) => ipcRenderer.invoke(IPC.assetPromptPrepare, versionId, allowDesignDetails),
  regenerateAssetPrompt: (versionId: string) => ipcRenderer.invoke(IPC.assetPromptRegenerate, versionId),
  saveAssetSettingNote: (assetId: string, text: string) => ipcRenderer.invoke(IPC.assetSettingNote, assetId, text),
  generateAssetBrief: (imageId: string) => ipcRenderer.invoke(IPC.assetBriefGenerate, imageId),
  saveAssetBrief: (imageId: string, text: string) => ipcRenderer.invoke(IPC.assetBriefSave, imageId, text),
  removeAssetImage: (imageId: string) => ipcRenderer.invoke(IPC.assetImageRemove, imageId),
  setPrimaryAssetImage: (imageId: string) => ipcRenderer.invoke(IPC.assetImagePrimary, imageId),
  extractAssets: (episodeId: string, targets?: string[], engine?: SplitEngineId) =>
    ipcRenderer.invoke(IPC.assetExtract, episodeId, targets, engine),
  previewAssetExtraction: (episodeId: string, engine?: SplitEngineId) =>
    ipcRenderer.invoke(IPC.assetExtractionPreview, episodeId, engine),
  getAssetSourceState: (episodeId: string, engine: SplitEngineId) =>
    ipcRenderer.invoke(IPC.assetSourceState, episodeId, engine),
  applyAssetExtraction: (token: string, keepAssetIds: string[]) =>
    ipcRenderer.invoke(IPC.assetExtractionApply, token, keepAssetIds),
  listAssetVersions: (projectId: string) => ipcRenderer.invoke(IPC.assetVersions, projectId),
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
  getSplitPreparation: (episodeId: string, durationTarget: number, engine?: SplitEngineId) =>
    ipcRenderer.invoke(IPC.splitPreparation, episodeId, durationTarget, engine),
  getSplitSourceState: (episodeId: string, engine: SplitEngineId) =>
    ipcRenderer.invoke(IPC.splitSourceState, episodeId, engine),
  getSplitSettings: () => ipcRenderer.invoke(IPC.splitSettingsGet),
  setSplitEngine: (engine: SplitEngineId) => ipcRenderer.invoke(IPC.splitSettingsSet, engine),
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
  listTasks: () => ipcRenderer.invoke(IPC.tasksList),
  listLlmStreams: () => ipcRenderer.invoke(IPC.llmStreams),
  onLlmStreamEvent: (handler) => {
    const listener = (_event: IpcRendererEvent, payload: LlmStreamEvent): void => handler(payload);
    ipcRenderer.on(IPC.llmStreamEvent, listener);
    return () => {
      ipcRenderer.removeListener(IPC.llmStreamEvent, listener);
    };
  },
  cancelTask: (jobId: string) => ipcRenderer.invoke(IPC.taskCancel, jobId),
  recoverVideoJob: (jobId: string) => ipcRenderer.invoke(IPC.taskVideoRecover, jobId),
  startSplitJob: (input) => ipcRenderer.invoke(IPC.splitJobStart, input),
  getSplitJob: (jobId: string) => ipcRenderer.invoke(IPC.splitJobGet, jobId),
  getSplitJobRun: (jobId: string) => ipcRenderer.invoke(IPC.splitJobRun, jobId),
  markSplitJobApplied: (jobId: string) => ipcRenderer.invoke(IPC.splitJobApplied, jobId),
  getScreenplay: (episodeId: string) => ipcRenderer.invoke(IPC.screenplayGet, episodeId),
  saveScreenplay: (episodeId: string, text: string) =>
    ipcRenderer.invoke(IPC.screenplaySave, episodeId, text),
  convertScreenplay: (episodeId: string, overwrite: boolean) =>
    ipcRenderer.invoke(IPC.screenplayConvert, episodeId, overwrite),
  cancelScreenplay: (episodeId: string) => ipcRenderer.invoke(IPC.screenplayCancel, episodeId),
  onScreenplayProgress: (handler) => {
    const listener = (_event: IpcRendererEvent, payload: ScreenplayProgress): void => handler(payload);
    ipcRenderer.on(IPC.screenplayProgress, listener);
    return () => {
      ipcRenderer.removeListener(IPC.screenplayProgress, listener);
    };
  },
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
  getCreationCanvas: (projectId) => ipcRenderer.invoke(IPC.creationCanvasGet, projectId),
  listCreationCanvasAssets: (projectId) => ipcRenderer.invoke(IPC.creationCanvasAssets, projectId),
  listCreationCanvasSegments: (projectId) => ipcRenderer.invoke(IPC.creationCanvasSegments, projectId),
  saveCreationCanvas: (document) => ipcRenderer.invoke(IPC.creationCanvasSave, document),
  addCreationCanvasImages: (projectId, canvasId) => ipcRenderer.invoke(IPC.creationCanvasAddImages, projectId, canvasId),
  runCreationCanvasNode: (projectId, canvasId, nodeId, acknowledge) =>
    ipcRenderer.invoke(IPC.creationCanvasRun, projectId, canvasId, nodeId, acknowledge),
  transformCreationCanvasPrompt: (projectId, canvasId, nodeId) =>
    ipcRenderer.invoke(IPC.creationCanvasTransformPrompt, projectId, canvasId, nodeId),
  cancelCreationCanvasRun: (jobId) => ipcRenderer.invoke(IPC.creationCanvasRunCancel, jobId),
  saveCreationCanvasImage: (projectId, canvasId, nodeId, runId, versionId) =>
    ipcRenderer.invoke(IPC.creationCanvasSaveImage, projectId, canvasId, nodeId, runId, versionId),
  saveCreationCanvasVideo: (projectId, canvasId, nodeId, runId, segmentId) =>
    ipcRenderer.invoke(IPC.creationCanvasSaveVideo, projectId, canvasId, nodeId, runId, segmentId),
  downloadCreationCanvasNode: (projectId, canvasId, nodeId) =>
    ipcRenderer.invoke(IPC.creationCanvasDownload, projectId, canvasId, nodeId),
  openCreationCanvasWindow: (projectId) => ipcRenderer.invoke(IPC.creationCanvasWindowOpen, projectId),
  onCreationCanvasWindowProject: (handler) => {
    const listener = (_event: IpcRendererEvent, projectId: string): void => handler(projectId);
    ipcRenderer.on(IPC.creationCanvasWindowProject, listener);
    return () => { ipcRenderer.removeListener(IPC.creationCanvasWindowProject, listener); };
  },
  onCreationCanvasProgress: (handler) => {
    const listener = (_event: IpcRendererEvent, progress: CreationCanvasProgress): void => handler(progress);
    ipcRenderer.on(IPC.creationCanvasRunProgress, listener);
    return () => { ipcRenderer.removeListener(IPC.creationCanvasRunProgress, listener); };
  },
  updateState: () => ipcRenderer.invoke(IPC.updateState),
  updateCheck: () => ipcRenderer.invoke(IPC.updateCheck),
  updateDownload: () => ipcRenderer.invoke(IPC.updateDownload),
  updateInstall: () => ipcRenderer.invoke(IPC.updateInstall) as Promise<void>,
  updateSaveSettings: (input) => ipcRenderer.invoke(IPC.updateSaveSettings, input),
  updatePickDir: () => ipcRenderer.invoke(IPC.updatePickDir),
  updateMakeLatest: () => ipcRenderer.invoke(IPC.updateMakeLatest),
  updateTestSource: (url: string) => ipcRenderer.invoke(IPC.updateTestSource, url),
  updateCache: () => ipcRenderer.invoke(IPC.updateCache),
  updateCacheClear: () => ipcRenderer.invoke(IPC.updateCacheClear),
  resetAppData: (confirm: string) => ipcRenderer.invoke(IPC.appReset, confirm),
  exportBackup: () => ipcRenderer.invoke(IPC.backupExport),
  pickBackup: () => ipcRenderer.invoke(IPC.backupPick),
  importBackup: (filePath: string, confirm: string) =>
    ipcRenderer.invoke(IPC.backupImport, filePath, confirm),
  onUpdateState: (handler: (state: UpdateState) => void) => {
    const listener = (_event: IpcRendererEvent, state: UpdateState): void => handler(state);
    ipcRenderer.on(IPC.updateState, listener);
    return () => ipcRenderer.removeListener(IPC.updateState, listener);
  },
  getConfig: () => ipcRenderer.invoke(IPC.configGet),
  addProviderPreset: (input) => ipcRenderer.invoke(IPC.configAddProviderPreset, input),
  updateProvider: (input) => ipcRenderer.invoke(IPC.configUpdateProvider, input),
  deleteProvider: (providerId: string) => ipcRenderer.invoke(IPC.configDeleteProvider, providerId),
  testProvider: (providerId: string) => ipcRenderer.invoke(IPC.configTestProvider, providerId),
  setBinding: (input) => ipcRenderer.invoke(IPC.configSetBinding, input),
  setVideoProvider: (providerId: string | null) => ipcRenderer.invoke(IPC.configSetVideoProvider, providerId),
  saveComfySettings: (input) => ipcRenderer.invoke(IPC.configSaveComfy, input),
  saveAppearance: (input) => ipcRenderer.invoke(IPC.configSaveAppearance, input),
  listSkills: () => ipcRenderer.invoke(IPC.skillsList),
  readSkill: (id: string) => ipcRenderer.invoke(IPC.skillsRead, id),
  saveSkillFile: (id: string, file: string, text: string) => ipcRenderer.invoke(IPC.skillsSave, id, file, text),
  resetSkillFile: (id: string, file: string) => ipcRenderer.invoke(IPC.skillsReset, id, file),
  activateSkill: (task: string, id: string) => ipcRenderer.invoke(IPC.skillsActivate, task, id),
  revealPath: (target) => ipcRenderer.invoke(IPC.configReveal, target),
};

contextBridge.exposeInMainWorld('starmix', api);
