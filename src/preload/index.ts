import { contextBridge } from 'electron';
import type { StarmixApi } from '../platform/contract';
import { writingApi } from './api/writing';
import { assetsApi } from './api/assets';
import { storyboardApi } from './api/storyboard';
import { filmApi } from './api/film';
import { canvasApi, canvasWindowApi } from './api/canvas';
import { systemApi } from './api/system';

// 只暴露具体方法，不暴露 ipcRenderer 本身：
// 渲染进程拿不到任意通道，也就无法调用未注册的能力。
const api: StarmixApi = {
  ...writingApi,
  ...assetsApi,
  ...storyboardApi,
  ...filmApi,
  ...canvasWindowApi,
  ...systemApi,
};

contextBridge.exposeInMainWorld('starmix', api);
contextBridge.exposeInMainWorld('starmixCanvas', canvasApi);
