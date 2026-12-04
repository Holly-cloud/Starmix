import { BrowserWindow, app, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { resourceRoots } from '../../../platform/core/app-paths';
import { themeBackground } from '../../../platform/core/theme';

let aiCanvasWindow: BrowserWindow | null = null;

function canvasEntry(): string | null {
  for (const root of resourceRoots()) {
    // 打包后 extraResources 把 canvas/ 放到资源根；开发态产物留在仓库的 resources/canvas。
    for (const entry of [
      path.join(root, 'canvas', 'index.html'),
      path.join(root, 'resources', 'canvas', 'index.html'),
    ]) {
      if (existsSync(entry)) return entry;
    }
  }
  return null;
}

/**
 * AI Canvas 宿主窗口。
 *
 * 与旧画布窗口一样只保留一个实例；切换项目时重新加载入口，
 * 由入口按 projectId 找到或创建对应的画布文档。
 */
export function openAiCanvasWindow(projectId: string): void {
  const entry = canvasEntry();
  if (!entry) throw new Error('画布产物不存在，请先运行 npm run canvas:build');

  const query: Record<string, string> = { projectId };
  if (process.env['STARMIX_QA']) query['qa'] = '1';
  // 迁移 / 弹层生成自检要每次都从空画布开始，不能复用上次已经建好的映射。
  if (process.env['STARMIX_AI_CANVAS_MIGRATE'] === '1' || process.env['STARMIX_AI_CANVAS_DIALOG'] === '1') {
    query['fresh'] = '1';
  }

  if (aiCanvasWindow && !aiCanvasWindow.isDestroyed()) {
    if (aiCanvasWindow.isMinimized()) aiCanvasWindow.restore();
    aiCanvasWindow.maximize();
    aiCanvasWindow.show();
    aiCanvasWindow.focus();
    void aiCanvasWindow.loadFile(entry, { query });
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

  aiCanvasWindow = window;
  window.once('ready-to-show', () => {
    window.maximize();
    window.show();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.on('closed', () => {
    if (aiCanvasWindow === window) aiCanvasWindow = null;
  });

  void window.loadFile(entry, { query });
}
