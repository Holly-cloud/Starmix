// 重置本机数据：把业务数据清到「刚装完」的状态。
//
// 这里只做「Electron 相关的那部分」：收集路径、收起正在用文件的服务、清渲染层存储、重启。
// 删哪些、怎么删、删不掉怎么回报，都放在 shared/reset.mjs —— 那部分能用临时目录单测。
//
// 为什么不整目录删 userData：那里混着 Chromium 的缓存与运行时文件，整目录删在 Windows 上
// 常因占用失败；删一半比不删更糟，用户会以为干净了，其实库还在。

import { BrowserWindow, app, session } from 'electron';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { closeDatabase, resolveDatabasePath } from './db';
import { userDataRoot } from './app-paths';
import { mediaRoot } from '../asset/assets';
import { updaterCacheDir, shutdownUpdater } from '../updater/updater';
import { stopTunnel } from '../backend/comfy-tunnel';
import { applyPlan, planReset } from '../../shared/reset.mjs';
import type { ResetReport, ResetTarget } from '../../shared/reset.mjs';

export { RESET_WORD } from '../../shared/reset.mjs';
export type { ResetReport, ResetTarget };

export function resetTargets(): ResetTarget[] {
  return planReset({
    userData: userDataRoot(),
    dbFile: resolveDatabasePath(),
    mediaDir: mediaRoot(),
    updaterCache: updaterCacheDir(),
  });
}

/** 允许删除的根：任何目标都必须落在这几个目录之内，写错路径也不会伤到别处 */
export function resetRoots(): string[] {
  return [userDataRoot(), path.dirname(resolveDatabasePath()), mediaRoot(), updaterCacheDir()];
}

/** 同步删除（不关库、不重启）；单独拆出来是为了能在测试里直接调用 */
export function applyReset(): ResetReport {
  return applyPlan(resetTargets(), {
    roots: resetRoots(),
    recreate: [path.dirname(resolveDatabasePath()), mediaRoot()],
  });
}

/**
 * 完整重置：先收起正在使用文件的东西，再删。
 * 数据库连接不关，Windows 会拒绝删除（句柄被占）。
 */
export async function resetAppData(): Promise<ResetReport> {
  closeDatabase();
  stopTunnel();
  shutdownUpdater();

  try {
    // 渲染层的 localStorage / IndexedDB 也属于「状态」，交给 Electron 清。
    // 不碰 clearCache：磁盘缓存不是数据，删它只会让下一次启动重建 Cache 目录，
    // 而重建期间新旧实例容易抢同一把锁（白屏就是这么来的）。
    await session.defaultSession.clearStorageData();
  } catch {
    // 存储清理失败不影响业务数据；缓存下次重启会自己重建
  }

  return applyReset();
}

/** 重置后重启的标记：新实例看到它就先等旧实例收尾 */
export const RESET_MARKER = '.reset-pending';

/**
 * 删完重启：让主进程重新建库、生成默认配置。
 *
 * 这里踩过一个坑：早先写的是 relaunch + app.exit(0)。exit 会立刻杀掉主进程，
 * 但 GPU / 渲染子进程不会同步退出，它们还占着 userData 里 Chromium 存储的锁；
 * 新实例随即启动，渲染层抢不到锁，窗口一片空白（Session Storage 还会留下
 * 一个 __tmp_for_rebuild 的中间目录）。改成就绪后先写标记、销毁窗口、正常 quit，
 * 新实例再按标记等一会儿——两边不重叠，问题消失。
 */
export function relaunchAfterReset(): void {
  try {
    writeFileSync(path.join(userDataRoot(), RESET_MARKER), String(Date.now()));
  } catch {
    // 标记写不进去也不影响删除结果，只是新实例少等一会儿
  }
  app.relaunch();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.destroy();
  }
  app.quit();
}

/**
 * 上一次是「重置后的重启」时要等多久（毫秒）。
 * 读一次就删掉标记，避免下次正常启动也跟着等。
 */
export function pendingResetDelay(): number {
  const file = path.join(userDataRoot(), RESET_MARKER);
  if (!existsSync(file)) return 0;
  try {
    rmSync(file, { force: true });
  } catch {
    // 删不掉就只让这一次多等，不影响功能
  }
  return 1200;
}
