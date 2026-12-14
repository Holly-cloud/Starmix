import { app, BrowserWindow, dialog, nativeTheme } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { closeDatabase, openDatabase, pendingDestructiveMigrationsForPath } from '../platform/core/db';
import { isPackagedRuntime } from '../platform/core/app-paths';
import { migrateDataLayout } from '../platform/core/data-startup';
import { pendingResetDelay } from '../platform/core/reset';
import { stopTunnel } from '../platform/comfy/comfy-tunnel';
import { applyThemeSource, applyWindowBackgrounds } from '../platform/core/theme';
import { loadConfig } from '../platform/config/config';
import { THEME_MODES } from '../platform/contract';
import type { ThemeMode } from '../platform/contract';
import { shutdownUpdater } from '../platform/updater/updater';
import { registerTaskCanceller } from '../platform/render/tasks';
import { cancelSplitJob } from '../features/storyboard';
import { cancelSegmentVideo } from '../features/film';
import { registerIpcHandlers } from './ipc';
import { installMediaProtocol, registerMediaScheme } from './media-protocol';
import { createWindow } from './window';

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

registerMediaScheme();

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

    installMediaProtocol();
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
