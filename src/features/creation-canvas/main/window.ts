import { BrowserWindow, app, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { IPC } from '../../../platform/contract';
import { themeBackground } from '../../../platform/core/theme';

let canvasWindow: BrowserWindow | null = null;

function loadCanvasWindow(window: BrowserWindow, projectId: string): void {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl) {
    const base = devServerUrl.replace(/\/+$/, '');
    void window.loadURL(`${base}/creation.html?projectId=${encodeURIComponent(projectId)}`);
    return;
  }
  void window.loadFile(path.join(__dirname, '../renderer/creation.html'), { query: { projectId } });
}

function sendProject(window: BrowserWindow, projectId: string): void {
  const send = (): void => {
    if (!window.isDestroyed()) window.webContents.send(IPC.creationCanvasWindowProject, projectId);
  };
  if (window.webContents.isLoadingMainFrame()) window.webContents.once('did-finish-load', send);
  else send();
}

/**
 * 创作画布独立窗口。
 *
 * 只保留一个窗口：再次打开同一项目就聚焦；打开另一项目就把项目标识发给渲染进程，
 * 由渲染进程整窗重挂载（旧画布 unmount 时保存）。
 * 窗口尺寸/位置不落盘，每次打开都从最大化开始。
 */
export function openCreationCanvasWindow(projectId: string): void {
  if (canvasWindow && !canvasWindow.isDestroyed()) {
    if (canvasWindow.isMinimized()) canvasWindow.restore();
    canvasWindow.maximize();
    canvasWindow.show();
    canvasWindow.focus();
    sendProject(canvasWindow, projectId);
    return;
  }

  const iconPath = path.join(app.getAppPath(), 'design', 'icon', 'starmix-icon-512.png');
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: themeBackground(),
    autoHideMenuBar: true,
    title: '创作画布 · 织星 Starmix',
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  canvasWindow = window;
  window.once('ready-to-show', () => {
    window.maximize();
    window.show();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.on('closed', () => {
    if (canvasWindow === window) canvasWindow = null;
  });

  loadCanvasWindow(window, projectId);
}
