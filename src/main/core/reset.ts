// 重置本机数据：把业务数据清到「刚装完」的状态。
//
// 这里只做「Electron 相关的那部分」：收集路径、收起正在用文件的服务、清渲染层存储、重启。
// 删哪些、怎么删、删不掉怎么回报，都放在 shared/reset.mjs —— 那部分能用临时目录单测。
//
// 为什么不整目录删 userData：那里混着 Chromium 的缓存与运行时文件，整目录删在 Windows 上
// 常因占用失败；删一半比不删更糟，用户会以为干净了，其实库还在。

import { app, session } from 'electron';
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
    // localStorage / IndexedDB / Session Storage 也属于「状态」，删目录会因占用失败，交给 Electron 清
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
  } catch {
    // 存储清理失败不影响业务数据；缓存下次重启会自己重建
  }

  return applyReset();
}

/**
 * 删完重启：让主进程重新建库、生成默认配置。
 * 用 relaunch + exit 而不是 app.quit()，后者会走 before-quit 的清理，而那时库已经关过了。
 */
export function relaunchAfterReset(): void {
  app.relaunch();
  app.exit(0);
}
