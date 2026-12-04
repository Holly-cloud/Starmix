import { BrowserWindow, app, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { CreationCanvasOpenOptions } from '../../../platform/contract';
import { IPC } from '../../../platform/contract';
import { resourceRoots } from '../../../platform/core/app-paths';
import { themeBackground } from '../../../platform/core/theme';

let aiCanvasWindow: BrowserWindow | null = null;
/** 上一次加载的查询串；同一份画布再打开时只聚焦，不重载打断用户 */
let loadedQueryKey: string | null = null;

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

function focusCanvas(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.maximize();
  window.show();
  window.focus();
}

/**
 * AI Canvas 宿主窗口。
 *
 * 与旧画布窗口一样只保留一个实例；切换项目时重新加载入口，
 * 由入口按 projectId 找到或创建对应的画布文档。
 * 带 episodeId 时打开的是「本集画布」，入口会再按分镜清单补节点。
 * 带 home 时打开的是「画布首页」，先列全部落点再挑一份进去。
 */
export function openAiCanvasWindow(projectId: string, options: CreationCanvasOpenOptions = {}): void {
  const entry = canvasEntry();
  if (!entry) throw new Error('画布产物不存在，请先运行 npm run canvas:build');

  const episodeId = options.episodeId ?? null;
  const query: Record<string, string> = { projectId };
  if (options.home) {
    // 首页模式下不带落点参数：画布窗口据此渲染首页，而不是直接落到某一份画布。
    query['home'] = '1';
  } else if (episodeId) {
    query['episodeId'] = episodeId;
    if (options.setId) query['setId'] = options.setId;
    if (options.durationTarget != null) query['durationTarget'] = String(options.durationTarget);
    query['seed'] = '1';
    if (options.name) query['name'] = options.name;
  }
  if (process.env['STARMIX_QA']) query['qa'] = '1';
  // 迁移 / 弹层 / 分镜铺入的自检要每次都从空画布开始，不能复用上次建好的映射。
  if (process.env['STARMIX_AI_CANVAS_MIGRATE'] === '1' || process.env['STARMIX_AI_CANVAS_DIALOG'] === '1'
    || process.env['STARMIX_SHOTS_CANVAS'] === '1') {
    query['fresh'] = '1';
  }

  const queryKey = JSON.stringify(query);
  if (aiCanvasWindow && !aiCanvasWindow.isDestroyed()) {
    focusCanvas(aiCanvasWindow);
    if (loadedQueryKey === queryKey) {
      // 同一份画布又点了一次「送入画布」：不重载，让画布自己再对一遍清单，
      // 补上后来新增的段，用户手动挪过的节点不受影响。
      if (episodeId) aiCanvasWindow.webContents.send(IPC.creationCanvasSeedRefresh);
      return;
    }
    loadedQueryKey = queryKey;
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
  loadedQueryKey = queryKey;
  window.once('ready-to-show', () => {
    window.maximize();
    window.show();
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.on('closed', () => {
    if (aiCanvasWindow === window) {
      aiCanvasWindow = null;
      loadedQueryKey = null;
    }
  });

  void window.loadFile(entry, { query });
}
