import { ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { LlmStreamEvent, StarmixApi, UpdateState } from '../../platform/contract';
import { IPC } from '../../platform/contract';

type SystemApi = Pick<
  StarmixApi,
  | 'getAppInfo'
  | 'listTasks'
  | 'listLlmStreams'
  | 'onLlmStreamEvent'
  | 'cancelTask'
  | 'updateState'
  | 'updateCheck'
  | 'updateDownload'
  | 'updateInstall'
  | 'updateSaveSettings'
  | 'updatePickDir'
  | 'updateMakeLatest'
  | 'updateTestSource'
  | 'updateCache'
  | 'updateCacheClear'
  | 'resetAppData'
  | 'exportBackup'
  | 'pickBackup'
  | 'importBackup'
  | 'onUpdateState'
  | 'getConfig'
  | 'addProviderPreset'
  | 'updateProvider'
  | 'deleteProvider'
  | 'testProvider'
  | 'setBinding'
  | 'setVideoProvider'
  | 'saveComfySettings'
  | 'saveAppearance'
  | 'revealPath'
>;

export const systemApi: SystemApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.appInfo),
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
  revealPath: (target) => ipcRenderer.invoke(IPC.configReveal, target),
};
