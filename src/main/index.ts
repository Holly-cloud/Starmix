import { app, BrowserWindow, dialog, nativeTheme, net, protocol, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeDatabase, openDatabase, pendingDestructiveMigrationsForPath } from '../platform/core/db';
import { isPackagedRuntime } from '../platform/core/app-paths';
import { migrateDataLayout } from '../platform/core/data-startup';
import { pendingResetDelay } from '../platform/core/reset';
import { stopTunnel } from '../platform/comfy/comfy-tunnel';
import { registerIpcHandlers } from './ipc';
import { applyThemeSource, applyWindowBackgrounds, themeBackground } from '../platform/core/theme';
import { loadConfig } from '../platform/config/config';
import { THEME_MODES } from '../platform/contract';
import type { ThemeMode } from '../platform/contract';
import { initUpdater, setUpdaterWindow, shutdownUpdater } from '../platform/updater/updater';
import { runComfyQa, runComfyRealQa, runH3SkillQa, runConfigQa, runExtractQa, runUpdateQa, runImportQa, runScriptQa, runWuxiQa, runProjectQa, runRailAnimQa, runLlmMonitorQa, runSettingsAddQa, runSettingsTabQa, runResetQa, runResetCheckQa, runResetLiveQa, runShotsBindQa, runShotsExportQa, runSplitSetsQa, runSplitWriteQa, runVideoPlayQa, runVideoDiagQa, runVideoFramesQa, runVideoStallQa, dropQaProviders, runCanvasEmptyQa, runCanvasBriefQa, runCanvasQa, runAiCanvasQa, runShotsCanvasQa, runImageGenQa, runAssetBriefQa, runPromptRegenQa, runScreenplayQa, runShotsQa, runSplitEmptyQa, runSplitModesQa, runSplitQa, runTasksQa } from '../qa/qa';
import { mediaRoot } from '../platform/core/media-paths';
import { runThemeQa } from '../qa/qa';
import { registerTaskCanceller } from '../platform/render/tasks';
import { cancelSplitJob } from '../features/split';
import { cancelSegmentVideo } from '../features/compose';

// 开发态用独立 userData，避免 npm run dev 改写正式配置、缓存与会话。
// 自检已经由启动脚本指定 userData，这里不再覆盖。
const isolatedRun = Boolean(
  process.env['STARMIX_QA'] || process.env['STARMIX_SHOT'] || process.env['STARMIX_DATA_DIR'],
);
if (!isPackagedRuntime() && !isolatedRun) {
  const devUserData = path.join(app.getPath('appData'), 'starmix-dev');
  mkdirSync(devUserData, { recursive: true });
  app.setPath('userData', devUserData);
}

// 组合根：业务域把自己的取消函数注册给平台任务队列，平台层不反向 import 域。
registerTaskCanceller('shot_split', cancelSplitJob);
registerTaskCanceller('segment_video', cancelSegmentVideo);

function createWindow(): BrowserWindow {
  const iconPath = path.join(app.getAppPath(), 'design', 'icon', 'starmix-icon-512.png');
  const window = new BrowserWindow({
    // 初始窗口大小
    // width: 1280,
    // height: 840,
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
  const initialView = process.env['STARMIX_VIEW'] ?? (qaFlow === 'tasks-running' ? 'tasks' : qaFlow === 'import' || qaFlow === 'import-apply' ? 'import' : qaFlow === 'script-save' ? 'script' : qaFlow === 'extract-apply' || qaFlow === 'asset-gen' || qaFlow === 'asset-brief' ? 'assets' : qaFlow === 'config-test' || qaFlow === 'prompt-edit' || qaFlow === 'settings-tab' || qaFlow === 'settings-add' || qaFlow === 'update-check' || qaFlow === 'app-reset' || qaFlow === 'app-reset-check' || qaFlow === 'reset-live' ? 'settings' : qaFlow?.startsWith('screenplay') ? 'script' : qaFlow === 'shots-save' || qaFlow === 'shots-sets' || qaFlow === 'shots-write' || qaFlow === 'shots-bind' || qaFlow === 'shots-export' || qaFlow === 'shots-split' || qaFlow === 'shots-split-apply' || qaFlow === 'shots-split-empty' || qaFlow === 'shots-split-screenplay' || qaFlow === 'shots-split-modes' || qaFlow === 'shots-split-modes-ui' || qaFlow === 'shots-split-badjson' || qaFlow === 'shots-split-custom' ? 'shots' : qaFlow === 'canvas' || qaFlow === 'canvas-cancel' || qaFlow === 'canvas-brief' || qaFlow === 'canvas-empty' || qaFlow === 'video-play' || qaFlow === 'video-diag' || qaFlow === 'video-frames' || qaFlow === 'video-stall' ? 'canvas' : undefined);
  const query = initialView ? `?view=${encodeURIComponent(initialView)}` : '';

  // 视觉自检：设置 STARMIX_SHOT=<png 路径> 时截图后自动退出（开发用）
  const shotPath = process.env['STARMIX_SHOT'];
  if (shotPath) {
    window.webContents.once('did-finish-load', () => {
      void (async () => {
        try {
          if (qaFlow === 'import' || qaFlow === 'import-apply') {
            await runImportQa(window, qaFlow === 'import-apply');
          } else if (qaFlow === 'script-save') {
            await runScriptQa(window);
          } else if (qaFlow === 'extract-apply') {
            await runExtractQa(window);
          } else if (qaFlow === 'asset-gen') {
            await runImageGenQa(window);
          } else if (qaFlow === 'asset-brief') {
            await runAssetBriefQa(window);
          } else if (qaFlow === 'canvas') {
            await runCanvasQa(window);
          } else if (qaFlow === 'canvas-cancel') {
            await runCanvasQa(window, 'cancel');
          } else if (qaFlow === 'canvas-brief') {
            await runCanvasBriefQa(window);
          } else if (qaFlow === 'canvas-empty') {
            await runCanvasEmptyQa(window);
          } else if (qaFlow === 'ai-canvas') {
            await runAiCanvasQa();
          } else if (qaFlow === 'shots-canvas') {
            await runShotsCanvasQa();
          } else if (qaFlow === 'video-play') {
            await runVideoPlayQa(window);
          } else if (qaFlow === 'video-diag') {
            await runVideoDiagQa(window);
          } else if (qaFlow === 'video-frames') {
            await runVideoFramesQa(window);
          } else if (qaFlow === 'video-stall') {
            await runVideoStallQa(window);
          } else if (qaFlow === 'config-test') {
            await runConfigQa(window);
          } else if (qaFlow === 'wuxi') {
            await runWuxiQa();
          } else if (qaFlow === 'comfy') {
            await runComfyQa();
          } else if (qaFlow === 'comfy-real') {
            await runComfyRealQa(window);
          } else if (qaFlow === 'h3-skill') {
            await runH3SkillQa(window);
                    } else if (qaFlow === 'project') {
            await runProjectQa(window);
          } else if (qaFlow === 'settings-tab') {
            await runSettingsTabQa(window, process.env['STARMIX_SETTINGS_TAB'] ?? '模型服务');
          } else if (qaFlow === 'reset-live') {
            await runResetLiveQa(window);
          } else if (qaFlow === 'app-reset') {
            await runResetQa(window);
          } else if (qaFlow === 'app-reset-check') {
            await runResetCheckQa(window);
          } else if (qaFlow === 'settings-add') {
            await runSettingsAddQa(window);
          } else if (qaFlow === 'shots-save') {
            await runShotsQa(window);
          } else if (qaFlow === 'shots-sets') {
            await runSplitSetsQa(window);
          } else if (qaFlow === 'shots-write') {
            await runSplitWriteQa(window);
          } else if (qaFlow === 'shots-bind') {
            await runShotsBindQa(window);
          } else if (qaFlow === 'shots-export') {
            await runShotsExportQa();
          } else if (qaFlow === 'screenplay') {
            await runScreenplayQa(window);
          } else if (qaFlow === 'screenplay-progress') {
            await runScreenplayQa(window, 'progress');
          } else if (qaFlow === 'screenplay-fallback') {
            await runScreenplayQa(window, 'fallback');
          } else if (qaFlow === 'screenplay-timeout') {
            await runScreenplayQa(window, 'timeout');
          } else if (qaFlow === 'shots-split-empty') {
            await runSplitEmptyQa(window);
          } else if (qaFlow === 'shots-split-screenplay') {
            await runSplitQa(window, false, true);
          } else if (qaFlow === 'shots-split-modes') {
            await runSplitModesQa();
          } else if (qaFlow === 'shots-split-modes-ui') {
            await runSplitQa(window, false, false, true);
          } else if (qaFlow === 'shots-split-badjson') {
            await runSplitQa(window, false, false, false, true);
          } else if (qaFlow === 'shots-split-custom') {
            await runSplitQa(window, false, false, false, false, '所有镜头都用固定机位，不要推拉');
          } else if (qaFlow === 'prompt-regen') {
            await runPromptRegenQa(window);
          } else if (qaFlow === 'rail-anim') {
            await runRailAnimQa(window);
          } else if (qaFlow === 'theme') {
            await runThemeQa(window);
          } else if (qaFlow === 'llm-monitor') {
            await runLlmMonitorQa(window);
          } else if (qaFlow === 'update-check') {
            await runUpdateQa(window);
          } else if (qaFlow === 'shots-split' || qaFlow === 'shots-split-apply') {
            await runSplitQa(window, qaFlow === 'shots-split-apply');
          } else if (qaFlow === 'tasks-running') {
            await runTasksQa(window);
          }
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

/**
 * 本地媒体响应：必须自己处理 Range。
 *
 * 为什么不能直接 `net.fetch(file://…)`：播放器是 `preload="metadata"`，边下边播，
 * 播到缓冲区尽头会带 `Range: bytes=<offset>-` 再要一段。回复整份文件（200、没有
 * `Accept-Ranges`）时，Chromium 会把它当成不可续的流，卡在缓冲区边界不动——
 * 用户看到的就是「每播到第 3 秒就停下」。同时补上 Content-Type，别让解码器靠猜。
 */
const MEDIA_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function mediaResponse(file: string, range: string | null): Response {
  const size = statSync(file).size;
  const type = MEDIA_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  // STARMIX_MEDIA_LOG=1 时把每次取流打出来，排查「播到某秒就不动」用
  const log = (status: number, detail: string): void => {
    if (process.env.STARMIX_MEDIA_LOG === '1') {
      console.log(`[media] ${status} ${detail} file=${path.basename(file)} size=${size} range=${range ?? '-'}`);
    }
  };

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const [, rawStart, rawEnd] = match;
      let start = rawStart ? Number(rawStart) : 0;
      let end = rawEnd ? Number(rawEnd) : size - 1;
      // `bytes=-1024` 表示「最后 1024 字节」，不是从 0 开始
      if (!rawStart && rawEnd) {
        start = Math.max(0, size - Number(rawEnd));
        end = size - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        log(416, 'bad range');
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      end = Math.min(end, size - 1);
      log(206, `bytes ${start}-${end}/${size}`);
      const stream = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream;
      return new Response(stream, {
        status: 206,
        headers: {
          'Content-Type': type,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          // AI 画布用 file:// 页面，<video crossOrigin="anonymous"> 会按 CORS 取自定义协议；没有这个头会直接报 error 4。
          'Access-Control-Allow-Origin': '*',
        },
      });
    }
  }

  log(200, 'whole file');
  const stream = Readable.toWeb(createReadStream(file)) as unknown as ReadableStream;
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

// 参考图走自定义协议：既不用把二进制塞进 IPC，也不用关掉 CSP 放行 file://
// corsEnabled 是给 AI 画布准备的：它的 <video crossOrigin="anonymous"> 按 CORS 取流，
// 不开这个开关请求根本到不了 handler，播放器只会报 error 4。
// supportFetchAPI 让画布能 fetch 图片做预览缩放，否则只能退回 data URL。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'starmix-media',
    privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true },
  },
]);

// 自检要能测「有声播放」：脚本里的 play() 不算用户手势，默认会被 autoplay 策略拦下。
// 只在自检进程里放开，正式运行不碰这个开关。
if (process.env['STARMIX_QA']) {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
}

app.whenReady().then(async () => {
  // 上一次是重置后的重启：等旧实例的子进程退出，别抢同一份 Chromium 存储
  const settle = pendingResetDelay();
  if (settle > 0) {
    console.log(`[reset] 重置后重启，等待 ${settle}ms 让旧进程收尾`);
    await new Promise((resolve) => setTimeout(resolve, settle));
  }
  try {
    const migration = migrateDataLayout();
    if (migration && migration.status !== 'ready' && migration.status !== 'empty') {
      console.log(`[data] ${migration.status}：${migration.copied.join('、') || '无新增文件'}`);
      if (migration.legacyFound.length) {
        console.log(`[data] 旧位置仍保留：${migration.legacyFound.join('、')}`);
      }
    }
    const destructive = pendingDestructiveMigrationsForPath();
    let allowDestructive = false;
    if (destructive.length > 0) {
      const choice = dialog.showMessageBoxSync({
        type: 'warning',
        title: '数据格式升级',
        message: `本次升级会清空旧数据：${destructive.join('、')}`,
        detail: '建议先在「设置 → 通用」导出备份。继续后这些数据会被永久删除。',
        buttons: ['退出', '我已备份，继续'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (choice !== 1) {
        app.quit();
        return;
      }
      allowDestructive = true;
    }
    const handle = openDatabase({ allowDestructive });
    for (const file of handle.migrated) console.log(`[db] 已应用迁移 ${file}`);
    console.log(`[db] ${handle.path}`);
    registerIpcHandlers();
    // 先定主题再建窗口：渲染进程首帧就是正确配色。
    // 自检截图可用 STARMIX_THEME 覆盖，正式运行只读配置。
    const qaTheme =
      process.env['STARMIX_QA'] || process.env['STARMIX_SHOT'] ? process.env['STARMIX_THEME'] : undefined;
    applyThemeSource(
      qaTheme && THEME_MODES.includes(qaTheme as ThemeMode)
        ? (qaTheme as ThemeMode)
        : loadConfig().appearance.theme,
    );
    nativeTheme.on('updated', applyWindowBackgrounds);

    const root = path.resolve(mediaRoot());
    const mediaLog = process.env['STARMIX_MEDIA_LOG'] === '1';
    protocol.handle('starmix-media', (request) => {
      if (mediaLog) {
        console.log('[media] request', request.method, request.url, 'origin=', request.headers.get('Origin'));
      }
      const url = new URL(request.url);
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const absolute = path.resolve(root, relative);
      // 防目录穿越：任何解析后跑出 media 根目录的请求一律拒绝
      if (absolute !== root && !absolute.startsWith(root + path.sep)) {
        return new Response('forbidden', { status: 403 });
      }
      if (!existsSync(absolute)) return new Response('not found', { status: 404 });
      // 对照实验用：STARMIX_MEDIA_LEGACY=1 时回到修复前的 net.fetch(file://) 写法，
      // 用来验证「播到 3 秒自动暂停」确实是缺 Range 造成的。正式运行不会走这里。
      if (process.env['STARMIX_MEDIA_LEGACY'] === '1') {
        return net.fetch(pathToFileURL(absolute).toString());
      }
      return mediaResponse(absolute, request.headers.get('Range'));
    });
  } catch (error) {
    dialog.showErrorBox('数据库启动失败', error instanceof Error ? error.message : String(error));
    app.quit();
    return;
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  // 局域网更新服务不关会拖住进程，退出前先收掉
  shutdownUpdater();
  // SSH 隧道同理：留着会挡住 18188 端口
  stopTunnel();
  closeDatabase();
});
