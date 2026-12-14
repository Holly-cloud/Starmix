import { ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { ScreenplayProgress, StarmixApi } from '../../platform/contract';
import { IPC } from '../../platform/contract';

type WritingApi = Pick<
  StarmixApi,
  | 'listProjects'
  | 'createProject'
  | 'renameProject'
  | 'deleteProject'
  | 'listEpisodes'
  | 'pickTextFile'
  | 'parseNovel'
  | 'planImport'
  | 'applyImport'
  | 'getEpisodeDetail'
  | 'saveEpisodeScript'
  | 'setEpisodeAspect'
  | 'getScreenplay'
  | 'saveScreenplay'
  | 'convertScreenplay'
  | 'cancelScreenplay'
  | 'onScreenplayProgress'
>;

export const writingApi: WritingApi = {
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
};
