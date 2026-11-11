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
import { loadConfig } from '../config/config';
import { DEFAULT_LAN_PORT } from '../../shared/contract';
import type { UpdateSettings } from '../config/config';
import type { UpdateLanState, UpdateSourceTest, UpdateState } from '../../shared/contract';
import { userDataRoot } from '../core/app-paths';
import { serverState, shutdownUpdateServer, startUpdateServer, stopUpdateServer, updateServerState } from './upserver';
import { normalizeLanUrl } from './update-url';
import { writeLatestYml } from '../../shared/latest-yml.mjs';
import { releaseVersion } from '../../shared/version.mjs';

export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';

const state: UpdateState = {
  phase: 'idle',
  mode: 'off',
  sourceUrl: null,
  currentVersion: releaseVersion(app.getVersion()),
  nextVersion: null,
  releaseNotes: null,
  percent: 0,
  message: null,
  autoDownload: false,
  lan: serverState(DEFAULT_LAN_PORT, null, false),
  savedServer: { port: DEFAULT_LAN_PORT, dir: null, on: false },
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
    const lan = updates.lan;
    // 客户端：用填进来的地址，原样交给 electron-updater
    if (lan.role === 'client') return lan.client.url || null;
    // 服务器：自己也从这份发布更新，走回环，不让流量绕网卡一圈
    if (!lan.server.on || !lan.server.dir) return null;
    return `http://127.0.0.1:${lan.server.port}/`;
  }
  if (updates.mode === 'github' && updates.github.owner && updates.github.repo) {
    return `https://github.com/${updates.github.owner}/${updates.github.repo}/releases/latest/download/`;
  }
  return null;
}

/** 把配置里的局域网设置翻成界面要的状态；服务真的在跑时以运行时为准 */
function currentLan(updates: UpdateSettings): UpdateLanState {
  if (updates.mode === 'lan' && updates.lan.role === 'client') {
    return {
      role: 'client',
      port: 0,
      dir: null,
      on: false,
      running: false,
      urls: [],
      files: [],
      problem: null,
      url: updates.lan.client.url,
    };
  }
  return (
    updateServerState() ??
    serverState(updates.lan.server.port, updates.lan.server.dir, updates.lan.server.on)
  );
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
  state.savedServer = { ...updates.lan.server };

  // 只有「选了服务器角色 + 启用 + 有目录」才监听；其余一律收掉监听，
  // 免得切到客户端后本机还占着端口，让别人连到一台已经不管更新的机器上。
  const lan = updates.lan;
  const asServer =
    updates.mode === 'lan' && lan.role === 'server' && lan.server.on && Boolean(lan.server.dir);
  if (asServer) {
    try {
      state.lan = await startUpdateServer(lan.server.port, lan.server.dir as string);
    } catch (error) {
      // 起不来不是致命错误：状态里带一句原因，界面照常能用
      state.lan = {
        ...serverState(lan.server.port, lan.server.dir, true),
        problem: error instanceof Error ? error.message : String(error),
      };
    }
  } else {
    await stopUpdateServer();
    state.lan = currentLan(updates);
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

  // 关掉「退出时顺手装」：界面写的是「下载完仍要你点退出并安装」，
  // 如果关窗口就静默替换，那句提示就成了假话，也会丢掉未保存的编辑。
  autoUpdater.autoInstallOnAppQuit = false;
  // 允许降级安装：手动放一个旧版本上去时也能装上
  autoUpdater.allowDowngrade = false;

  autoUpdater.on('checking-for-update', () => {
    state.phase = 'checking';
    state.message = null;
    emit();
  });

  autoUpdater.on('update-available', (info) => {
    state.phase = 'available';
    state.nextVersion = releaseVersion(info.version);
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
    state.nextVersion = releaseVersion(info.version);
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
  state.savedServer = { ...config.updates.lan.server };
  state.sourceUrl = resolveSourceUrl(config.updates);
  state.lan = currentLan(config.updates);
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
    state.message = `当前跑的是源码（${releaseVersion(app.getVersion())}），打包成安装版后才检查更新`;
    emit();
    return updateState();
  }

  const config = loadConfig();
  if (config.updates.mode === 'off') {
    state.phase = 'idle';
    state.message = '还没配好更新方式：先点「本地更新」填上服务器地址';
    emit();
    return updateState();
  }
  if (config.updates.mode === 'lan') {
    if (config.updates.lan.role === 'server') {
      // 服务器自己也检查更新：服务没起就没有地址可查，先把原因说清楚
      if (!state.lan.running) {
        fail(state.lan.problem ?? '更新服务没启动：在下面点「启动服务」');
        return updateState();
      }
      if (state.lan.problem) {
        fail(state.lan.problem);
        return updateState();
      }
    } else if (!config.updates.lan.client.url) {
      fail('还没填服务器地址：填服务器那台机器「更新」页上显示的地址');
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

/**
 * 试连一个局域网地址：拉一次 latest.yml，回来版本号与耗时。
 * 这是客户端填完地址后唯一能「先确认再保存」的手段——地址、端口、防火墙
 * 三件事里任何一件不对，这里就会说清楚是哪一件。
 */
export async function testUpdateSource(raw: string): Promise<UpdateSourceTest> {
  let url: string;
  try {
    url = normalizeLanUrl(raw);
  } catch (error) {
    return { ok: false, url: '', version: null, latencyMs: null, message: messageOf(error) };
  }
  if (!url) {
    return { ok: false, url: '', version: null, latencyMs: null, message: '先填服务器地址' };
  }

  const started = Date.now();
  try {
    const response = await fetch(`${url}latest.yml`, {
      signal: AbortSignal.timeout(6000),
      headers: { 'cache-control': 'no-store' },
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        url,
        version: null,
        latencyMs,
        message: `对方返回 HTTP ${response.status}：确认地址与端口对得上，且发布目录里有 latest.yml`,
      };
    }
    const text = await response.text();
    const version = /^version:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? null;
    if (!version) {
      return { ok: false, url, version: null, latencyMs, message: '连上了，但 latest.yml 里读不出版本号' };
    }
    return { ok: true, url, version: releaseVersion(version), latencyMs, message: null };
  } catch (error) {
    return { ok: false, url, version: null, latencyMs: null, message: describeFetchError(error) };
  }
}

/**
 * 给当前发布目录补一份 latest.yml。
 *
 * 目录里只躺着安装包（直接 npm run pack 出来的、或者从别处拷来的）时，
 * 客户端能连上、能看到包，却永远报「已是最新」——因为版本号写在 latest.yml 里。
 * 这一步不需要人去算 sha512；写完立刻按新文件重算服务状态。
 */
export async function makeLatestYml(): Promise<UpdateState> {
  const config = loadConfig();
  const server = config.updates.lan.server;
  if (!server.dir) throw new Error('先选发布目录');

  await writeLatestYml(server.dir, app.getVersion());
  state.lan =
    updateServerState() ?? serverState(server.port, server.dir, server.on);
  emit();
  return updateState();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** fetch 抛的是底层错误，翻成「下一步该动哪里」 */
function describeFetchError(error: unknown): string {
  const text = collectErrorText(error);
  if (/TimeoutError|timed out|aborted|ETIMEDOUT/i.test(text)) {
    return '连接超时：确认两台机器在同一网段、服务器已启动、防火墙放行了这个端口';
  }
  if (/ECONNREFUSED/i.test(text)) return '对方拒绝连接：服务没启动，或端口填错了';
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return '找不到这个地址：IP 或主机名写错了';
  // undici 直接拒绝一批「被浏览器列入黑名单」的端口（1、7、9…），换一个就好
  if (/bad port/i.test(text)) return '这个端口不能用：换一个 1024–65535 之间的常见端口';
  // Node 的 fetch 只把「fetch failed」放在最外层，真正的原因在 cause 里，
  // 不往里挖一层，界面上就只能看到一句没用的英文。
  const inner = text.replace(/^Error:\s*/, '').replace(/^fetch failed\s*/, '').trim();
  return inner ? `连不上：${inner}` : '连不上：对方没有响应';
}

function collectErrorText(error: unknown): string {
  const parts: string[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (depth > 3 || !value) return;
    if (value instanceof Error) {
      parts.push(value.message);
      const code = (value as { code?: unknown }).code;
      if (typeof code === 'string') parts.push(code);
      walk((value as { cause?: unknown }).cause, depth + 1);
      const nested = (value as { errors?: unknown }).errors;
      if (Array.isArray(nested)) for (const item of nested) walk(item, depth + 1);
      return;
    }
    if (typeof value === 'object') {
      const code = (value as { code?: unknown }).code;
      if (typeof code === 'string') parts.push(code);
      walk((value as { cause?: unknown }).cause, depth + 1);
    }
  };
  walk(error, 0);
  return parts.join(' ');
}

/** 找到新版本但没开自动下载时，由人点这一下 *//** 找到新版本但没开自动下载时，由人点这一下 */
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
  // 自检要能把缓存指到临时目录，否则「重置」会删掉真实的下载缓存
  const override = process.env['STARMIX_UPDATER_CACHE_DIR'];
  if (override && override.trim()) return path.resolve(override.trim());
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
