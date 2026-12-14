import { ipcRenderer } from 'electron';
import type { StarmixApi } from '../../platform/contract';
import { IPC } from '../../platform/contract';

type AssetsApi = Pick<
  StarmixApi,
  | 'getProjectAssetStyle'
  | 'updateProjectAssetStyle'
  | 'confirmAssetImageStyle'
  | 'previewAssetImage'
  | 'listAssets'
  | 'listMissingAssets'
  | 'getAssetDetail'
  | 'createAsset'
  | 'renameAsset'
  | 'addAssetAlias'
  | 'removeAssetAlias'
  | 'deleteAsset'
  | 'createAssetVersion'
  | 'updateAssetVersion'
  | 'deleteAssetVersion'
  | 'setActiveAssetVersion'
  | 'addAssetImage'
  | 'generateAssetImage'
  | 'prepareAssetPromptDraft'
  | 'regenerateAssetPrompt'
  | 'saveAssetSettingNote'
  | 'generateAssetBrief'
  | 'saveAssetBrief'
  | 'removeAssetImage'
  | 'setPrimaryAssetImage'
  | 'extractAssets'
  | 'previewAssetExtraction'
  | 'getAssetSourceState'
  | 'applyAssetExtraction'
  | 'listAssetVersions'
>;

export const assetsApi: AssetsApi = {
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
  extractAssets: (episodeId: string, targets?: string[], engine?) =>
    ipcRenderer.invoke(IPC.assetExtract, episodeId, targets, engine),
  previewAssetExtraction: (episodeId: string, engine?) =>
    ipcRenderer.invoke(IPC.assetExtractionPreview, episodeId, engine),
  getAssetSourceState: (episodeId: string, engine) =>
    ipcRenderer.invoke(IPC.assetSourceState, episodeId, engine),
  applyAssetExtraction: (token: string, keepAssetIds: string[]) =>
    ipcRenderer.invoke(IPC.assetExtractionApply, token, keepAssetIds),
  listAssetVersions: (projectId: string) => ipcRenderer.invoke(IPC.assetVersions, projectId),
};
