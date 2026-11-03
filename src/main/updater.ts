// 自动更新：检查 → 下载 → 退出安装。
//
// 两条线路，同一套代码：
// - 局域网：本机开一个只读 HTTP 服务（见 upserver.ts），同网段的设备把地址
//   填成 http://<本机IP>:<端口>/ 就能从这台机器更新。本机自己也用它自检。
// - 互联网：指向指定 GitHub 仓库的 Releases，地址由 owner/repo 推导。
//
// 三条设计约束：
// 1. 渠道只由配置里的线路决定，代码不绑定任何厂商，也不写死任何地址。
// 2. 线路是 off 就什么都不做，也不弹错误——不是每个使用者都想接更新。
// 3. 下载完成前不碰任何文件。electron-updater 下载到临时目录，
//    只有用户点了「重启安装」才退出并替换。
//
// 开发模式（未打包）下 autoUpdater 不可用，此时只返回当前版本号。

import { autoUpdater } from 'electron-updater';
import type { BrowserWindow } from 'electron';
import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_LAN_PORT, loadConfig } from './config';
import { isLocalHost } from './host-identity';
import type { UpdateSettings } from './config';
import type { UpdateLanState, UpdateState } from '../shared/contract';
import { userDataRoot } from './app-paths';
import { idleState, shutdownUpdateServer, startUpdateServer, stopUpdateServer, updateServerState } from './upserver';

export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';

const state: UpdateState = {
  phase: 'idle',
  mode: 'off',
  sourceUrl: null,
  currentVersion: app.getVersion(),
  nextVersion: null,
  releaseNotes: null,
  percent: 0,
  message: null,
  autoDownload: false,
  lan: idleState(DEFAULT_LAN_PORT, null, ''),
  github: { owner: '', repo: '' },
};

/** 开发模式下没有安装包，autoUpdater 会抛错；统一降级成「不支持」 */
const packaged = app.isPackaged;

let mainWindow: BrowserWindow | null = null;
let eventsBound = false;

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
    return '连不上更新服务器：局域网线路要确认服务已启动、这台机器和服务器在同一网段；GitHub 线路要确认能访问 github.com。';
  }
  if (/404/.test(message) || /latest\.yml.*ENOENT|ENOENT.*latest\.yml/i.test(message)) {
    return '更新服务器上找不到 latest.yml：看发布目录里是否放了这个文件。';
  }
  return message;
}

/**
 * 由线路推导出「本机检查更新」用的地址。
 * 局域网用回环地址：服务器就在本机，没必要绕一圈网卡。
 * GitHub 用 releases/latest/download：这个路径永远指向最新一次正式发布。
 */
export function resolveSourceUrl(updates: UpdateSettings): string | null {
  if (updates.mode === 'lan') {
    // 本机（含误填的本机名/IP）走回环；填了别的机器才发到那个地址
    const host = isLocalHost(updates.lan.host) ? '127.0.0.1' : updates.lan.host;
    return `http://${host}:${updates.lan.port}/`;
  }
  if (updates.mode === 'github' && updates.github.owner && updates.github.repo) {
    return `https://github.com/${updates.github.owner}/${updates.github.repo}/releases/latest/download/`;
  }
  return null;
}

function currentLan(): UpdateLanState {
  const running = updateServerState();
  if (running) return running;
  const config = loadConfig();
  return idleState(config.updates.lan.port, config.updates.lan.dir, config.updates.lan.host);
}

/**
 * 把配置落到运行时：该起服务就起，该停就停，然后算地址。
 * 保存设置、切换线路、应用启动都走这里，只有一处真相。
 */
async function applyMode(): Promise<void> {
  const config = loadConfig();
  const updates = config.updates;

  state.mode = updates.mode;
  state.autoDownload = updates.autoDownload;
  state.github = { ...updates.github };

  // 填了别人的地址 = 只当客户端，不在本机起服务（端口是别人的端口）。
  // 本机名/本机 IP 不算「别人」，仍按本机服务器处理。
  const remote = !isLocalHost(updates.lan.host);
  const asServer = updates.mode === 'lan' && !remote && Boolean(updates.lan.dir);
  if (asServer) {
    try {
      state.lan = await startUpdateServer(updates.lan.port, updates.lan.dir as string);
    } catch (error) {
      // 起不来不是致命错误：状态里带一句原因，界面照常能用
      state.lan = {
        ...idleState(updates.lan.port, updates.lan.dir, ''),
        problem: error instanceof Error ? error.message : String(error),
      };
    }
  } else {
    await stopUpdateServer();
    state.lan = idleState(updates.lan.port, updates.lan.dir, updates.lan.host);
  }

  state.sourceUrl = resolveSourceUrl(updates);
  if (state.mode === 'off') {
    state.phase = 'idle';
    state.nextVersion = null;
    state.message = null;
  }
  emit();
}

export function setUpdaterWindow(window: BrowserWindow | null): void {
  mainWindow = window;
}

/**
 * 把地址变成 electron-updater 能读懂的运行时配置。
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

function bindEvents(): void {
  if (eventsBound) return;
  eventsBound = true;

  autoUpdater.autoInstallOnAppQuit = true;
  // 允许降级安装：手动放一个旧版本上去时也能装上
  autoUpdater.allowDowngrade = false;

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
    fail(`更新出错：${error.message}`);
  });
}

/** 每次应用启动时调一次：按线路决定是否起服务、是否自动检查 */
export function initUpdater(): void {
  bindEvents();
  const config = loadConfig();
  if (config.updates.mode === 'off' || !packaged) {
    void applyMode();
    return;
  }

  void applyMode().then(() => {
    if (!state.sourceUrl) return;
    autoUpdater.autoDownload = config.updates.autoDownload;
    useChannel(state.sourceUrl);
    // 启动后延迟几秒再查：不跟窗口加载抢带宽，也不打扰刚打开的人
    setTimeout(() => {
      void autoUpdater.checkForUpdates().catch((error: Error) => fail(`检查更新失败：${error.message}`));
    }, 4000);
  });
}

export function updateState(): UpdateState {
  const config = loadConfig();
  state.mode = config.updates.mode;
  state.autoDownload = config.updates.autoDownload;
  state.github = { ...config.updates.github };
  state.sourceUrl = resolveSourceUrl(config.updates);
  state.lan = currentLan();
  return { ...state, lan: { ...state.lan } };
}

/** 保存后立刻生效：切线路、起停服务、地址重算都在这里 */
export async function reloadUpdater(): Promise<UpdateState> {
  await applyMode();
  return updateState();
}

/** 「检查更新」按钮：不管哪种线路，都给人一个明确结果 */
export async function checkForUpdate(): Promise<UpdateState> {
  await applyMode();

  if (!packaged) {
    state.phase = 'unsupported';
    // 别在文案里重复状态标签上的「开发模式」四个字
    state.message = `当前跑的是源码（${app.getVersion()}），打包成安装版后才检查更新`;
    emit();
    return updateState();
  }

  const config = loadConfig();
  if (config.updates.mode === 'off') {
    state.phase = 'idle';
    state.message = '当前线路是「关闭」，先在上面选一种';
    emit();
    return updateState();
  }
  if (config.updates.mode === 'lan' && isLocalHost(config.updates.lan.host)) {
    if (!state.lan.running) {
      fail(state.lan.problem ?? '局域网服务没起来，先看下面那一行的原因');
      return updateState();
    }
    if (state.lan.problem) {
      fail(state.lan.problem);
      return updateState();
    }
  }
  if (!state.sourceUrl) {
    fail('这条线路还没配全，先把缺失的项补上');
    return updateState();
  }

  autoUpdater.autoDownload = config.updates.autoDownload;
  useChannel(state.sourceUrl);

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    fail(`检查更新失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return updateState();
}

/** 找到新版本但没开自动下载时，由人点这一下 */
export async function downloadUpdate(): Promise<UpdateState> {
  if (!packaged) return updateState();
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    fail(`下载失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return updateState();
}

/** 退出并安装。调用后应用立即退出，未保存的编辑会丢——按钮上要写清楚 */
export function quitAndInstall(): void {
  autoUpdater.quitAndInstall(false, true);
}

/**
 * electron-updater 的下载缓存目录。
 * 规则来自它自己的 AppAdapter：Windows 是 %LOCALAPPDATA%，macOS 是 ~/Library/Caches，
 * 再拼上 app-update.yml 里的 updaterCacheDirName。
 * 这里手写一遍是为了在界面上能显示「它占了多少地方」——那是唯一会偷偷长到 100MB+ 的残留。
 */
export function updaterCacheDir(): string {
  const home = app.getPath('home');
  const base =
    process.platform === 'win32'
      ? process.env['LOCALAPPDATA'] || path.join(home, 'AppData', 'Local')
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Caches')
        : process.env['XDG_CACHE_HOME'] || path.join(home, '.cache');
  return path.join(base, 'starmix-updater');
}

function sizeOf(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    try {
      total += entry.isDirectory() ? sizeOf(full) : statSync(full).size;
    } catch {
      // 正被下载线程占用的文件读不到大小，跳过就行
    }
  }
  return total;
}

export function updaterCache(): { dir: string; bytes: number } {
  const dir = updaterCacheDir();
  return { dir, bytes: sizeOf(dir) };
}

/** 清空下载缓存。正在下载时不清——调用方要先挡掉。 */
export function clearUpdaterCache(): { dir: string; bytes: number } {
  const dir = updaterCacheDir();
  rmSync(dir, { recursive: true, force: true });
  return { dir, bytes: 0 };
}

/** 退出前收摊：服务不关会拖住进程 */
export function shutdownUpdater(): void {
  shutdownUpdateServer();
}
