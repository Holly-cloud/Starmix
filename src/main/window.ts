import { app, BrowserWindow, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { themeBackground } from '../platform/core/theme';
import { initUpdater, setUpdaterWindow } from '../platform/updater/updater';
import { dropQaProviders, initialViewForQa, runQaFlow } from '../qa';

export function createWindow(): BrowserWindow {
  const iconPath = path.join(app.getAppPath(), 'design', 'icon', 'starmix-icon-512.png');
  const window = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1040,
    minHeight: 700,
    show: false,
    backgroundColor: themeBackground(),
    autoHideMenuBar: true,
    title: '织星 Starmix',
    // 开发态从项目里取图标；打包后项目里没有 design/icon，
    // 图标由 exe 内嵌资源提供，传 asar 里的路径反而可能读不到。
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // better-sqlite3 只在主进程用，渲染进程依旧是隔离的
      sandbox: false,
    },
  });

  window.once('ready-to-show', () => window.show());

  // 外链一律交给系统浏览器，应用内不开新窗口
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  const qaFlow = process.env['STARMIX_QA'];
  const initialView = process.env['STARMIX_VIEW'] ?? initialViewForQa(qaFlow);
  const query = initialView ? `?view=${encodeURIComponent(initialView)}` : '';

  // 视觉自检：设置 STARMIX_SHOT=<png 路径> 时截图后自动退出（开发用）
  const shotPath = process.env['STARMIX_SHOT'];
  if (shotPath) {
    window.webContents.once('did-finish-load', () => {
      void (async () => {
        try {
          if (qaFlow) await runQaFlow(window, qaFlow);
          await new Promise((resolve) => setTimeout(resolve, 400));
          const image = await window.webContents.capturePage();
          await writeFile(shotPath, image.toPNG());
        } catch (error) {
          console.error('[qa] 自检失败：', error);
        } finally {
          // 自检建的服务指向随机端口，退出前必须删掉，否则会留在用户配置里
          dropQaProviders();
          app.quit();
        }
      })();
    });
  }

  // 更新状态要能推到界面：先把窗口交给 updater，再走启动检查
  setUpdaterWindow(window);
  initUpdater();

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devServerUrl) {
    void window.loadURL(`${devServerUrl}${query}`);
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'), query ? { query: { view: initialView! } } : undefined);
  }

  return window;
}
