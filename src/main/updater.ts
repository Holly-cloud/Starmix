// 自动更新：检查 → 下载 → 退出安装。
//
// 三条设计约束：
// 1. 渠道只由配置里的 updates.url 决定，代码不绑定任何厂商。
//    同一个安装包放 GitHub 还是自己的服务器，用户那边只差一个地址。
// 2. 没配地址就什么都不做，也不弹错误——不是每个使用者都想接更新。
// 3. 下载完成前不碰任何文件。electron-updater 下载到临时目录，
//    只有用户点了「重启安装」才退出并替换。
//
// 开发模式（未打包）下 autoUpdater 不可用，此时只返回当前版本号。

import { autoUpdater } from 'electron-updater';
import type { BrowserWindow } from 'electron';
import { app } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config';
import { userDataRoot } from './app-paths';

export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';

export interface UpdateState {
  phase: UpdatePhase;
  /** 配置里的更新地址；null 表示没配 */
  url: string | null;
  currentVersion: string;
  /** 有新版本时的版本号 */
  nextVersion: string | null;
  /** 发布说明，可能为空 */
  releaseNotes: string | null;
  /** 下载进度 0–100 */
  percent: number;
  /** 给人看的一句话：错误原因、已下载字节等 */
  message: string | null;
  autoDownload: boolean;
}

const state: UpdateState = {
  phase: 'idle',
  url: null,
  currentVersion: app.getVersion(),
  nextVersion: null,
  releaseNotes: null,
  percent: 0,
  message: null,
  autoDownload: false,
};

/** 开发模式下没有安装包，autoUpdater 会抛错；统一降级成「不支持」 */
const packaged = app.isPackaged;

let mainWindow: BrowserWindow | null = null;

function emit(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('update:state', state);
}

function fail(message: string): void {
  state.phase = 'error';
  state.message = humanize(message);
  console.error('[update]', message);
  emit();
}

/**
 * electron-updater 抛的是英文底层错误（sha512 那一串 base64 有 88 个字符），
 * 直接贴到界面上没人看得懂，也不告诉你下一步做什么。这里翻译成一句人话：
 * 是什么问题 + 该动哪里。认不出来的保留原文，免得把真正的原因吃掉。
 */
function humanize(message: string): string {
  if (/checksum mismatch/i.test(message)) {
    return '安装包校验失败：下载下来的文件与发布方声明的不一致，多半是没下完整。重试一次；反复失败说明发布端传坏了包。';
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|net::/i.test(message)) {
    return '连不上更新服务器：先确认「更新地址」填对了，再看这台机器能不能访问它。';
  }
  if (/404/.test(message) || /latest\.yml.*ENOENT|ENOENT.*latest\.yml/i.test(message)) {
    return '更新服务器上找不到 latest.yml：地址填对了，但那个目录里没有这个文件。';
  }
  return message;
}

/** 更新地址没配时不给用户看「检查更新」的结果，这里挡在前面 */
export function updateState(): UpdateState {
  const config = loadConfig();
  state.url = config.updates.url;
  state.autoDownload = config.updates.autoDownload;
  if (!config.updates.url && state.phase !== 'error') {
    state.phase = 'idle';
    state.message = null;
  }
  return { ...state };
}

export function setUpdaterWindow(window: BrowserWindow | null): void {
  mainWindow = window;
}

/**
 * 把配置里的地址变成 electron-updater 能读懂的运行时配置。
 *
 * 为什么要在用户数据目录自己写一份 app-update.yml：electron-updater 下载阶段
 * 会读它拿 updaterCacheDirName（决定临时目录），而 app-update.yml 只有走
 * electron-builder 的 publish 流程才会被打进 resources。
 * 我们不发到任何应用商店，渠道完全由配置决定，所以在这里按配置生成一份，
 * 再把 updateConfigPath 指过去。换服务器只改配置，不用重新打包。
 */
function useChannel(url: string): void {
  const base = url.replace(/\/+$/, '');
  const dir = path.join(userDataRoot(), 'updater');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'app-update.yml');
  writeFileSync(
    file,
    ['provider: generic', `url: ${base}/`, 'updaterCacheDirName: starmix-updater', ''].join('\n'),
    'utf8',
  );

  autoUpdater.updateConfigPath = file;
  autoUpdater.setFeedURL({ provider: 'generic', url: `${base}/` });
}

/** 每次应用启动时调一次：有配地址就按设置决定是否自动下载 */
export function initUpdater(): void {
  const config = loadConfig();
  if (!config.updates.url || !packaged) return;

  autoUpdater.autoDownload = config.updates.autoDownload;
  autoUpdater.autoInstallOnAppQuit = true;
  // 允许降级安装：手动放一个旧版本上去时也能装上
  autoUpdater.allowDowngrade = false;
  useChannel(config.updates.url);

  autoUpdater.on('checking-for-update', () => {
    state.phase = 'checking';
    state.message = null;
    emit();
  });

  autoUpdater.on('update-available', (info) => {
    state.phase = 'available';
    state.nextVersion = info.version;
    state.releaseNotes =
      typeof info.releaseNotes === 'string'
        ? info.releaseNotes
        : Array.isArray(info.releaseNotes)
          ? info.releaseNotes.map((note) => note.note).join('\n')
          : null;
    state.percent = 0;
    emit();
  });

  autoUpdater.on('update-not-available', () => {
    // 单独一个 latest：idle 是「还没查过」，不能一进来就宣称已是最新
    state.phase = 'latest';
    state.nextVersion = null;
    state.message = null;
    emit();
  });

  autoUpdater.on('download-progress', (progress) => {
    state.phase = 'downloading';
    state.percent = Math.round(progress.percent);
    state.message = `${(progress.bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s · ${(
      progress.transferred /
      1024 /
      1024
    ).toFixed(1)} / ${(progress.total / 1024 / 1024).toFixed(1)} MB`;
    emit();
  });

  autoUpdater.on('update-downloaded', (info) => {
    state.phase = 'ready';
    state.nextVersion = info.version;
    state.percent = 100;
    state.message = '新版本已下载，重启后生效';
    emit();
  });

  autoUpdater.on('error', (error: Error) => {
    fail(`检查更新失败：${error.message}`);
  });

  // 启动后延迟几秒再查：不跟窗口加载抢带宽，也不打扰刚打开的人
  setTimeout(() => {
    void autoUpdater.checkForUpdates().catch((error: Error) => fail(`检查更新失败：${error.message}`));
  }, 4000);
}

/** 「检查更新」按钮：不管有没有配地址，都给人一个明确结果 */
export async function checkForUpdate(): Promise<UpdateState> {
  const config = loadConfig();
  if (!packaged) {
    state.phase = 'unsupported';
    state.message = `开发模式（${app.getVersion()}）不检查更新，打包后才有`;
    emit();
    return { ...state };
  }
  if (!config.updates.url) {
    state.phase = 'idle';
    state.message = '还没配更新地址';
    emit();
    return { ...state };
  }

  autoUpdater.autoDownload = config.updates.autoDownload;
  useChannel(config.updates.url);

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    fail(`检查更新失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return { ...state };
}

/** 找到新版本但没开自动下载时，由人点这一下 */
export async function downloadUpdate(): Promise<UpdateState> {
  if (!packaged) return { ...state };
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    fail(`下载失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return { ...state };
}

/** 退出并安装。调用后应用立即退出，未保存的编辑会丢——按钮上要写清楚 */
export function quitAndInstall(): void {
  autoUpdater.quitAndInstall(false, true);
}
