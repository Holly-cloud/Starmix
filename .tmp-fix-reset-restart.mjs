import fs from 'node:fs';

const file = 'src/main/core/reset.ts';
const raw = fs.readFileSync(file, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
let t = raw.replace(/\r\n/g, '\n');
const need = (s) => {
  if (!t.includes(s)) throw new Error('未命中: ' + JSON.stringify(s.slice(0, 70)));
};

// 1) import：要 BrowserWindow 与文件写入
need("import { app, session } from 'electron';");
t = t.replace("import { app, session } from 'electron';", "import { BrowserWindow, app, session } from 'electron';");

need("import { existsSync, mkdirSync, rmSync } from 'node:fs';");
t = t.replace(
  "import { existsSync, mkdirSync, rmSync } from 'node:fs';",
  "import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';",
);

// 2) 去掉 clearCache：缓存不是「数据」，而删 Cache 目录会让新旧两个实例抢同一把锁
need(`  try {
    // localStorage / IndexedDB / Session Storage 也属于「状态」，删目录会因占用失败，交给 Electron 清
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
  } catch {`);
t = t.replace(
  `  try {
    // localStorage / IndexedDB / Session Storage 也属于「状态」，删目录会因占用失败，交给 Electron 清
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
  } catch {`,
  `  try {
    // 渲染层的 localStorage / IndexedDB 也属于「状态」，交给 Electron 清。
    // 不碰 clearCache：磁盘缓存不是数据，删它只会让下一次启动重建 Cache 目录，
    // 而重建期间新旧实例容易抢同一把锁（白屏就是这么来的）。
    await session.defaultSession.clearStorageData();
  } catch {`,
);

// 3) 重启方式：标记 + 优雅退出
need(`/**
 * 删完重启：让主进程重新建库、生成默认配置。
 * 用 relaunch + exit 而不是 app.quit()，后者会走 before-quit 的清理，而那时库已经关过了。
 */
export function relaunchAfterReset(): void {
  app.relaunch();
  app.exit(0);
}`);
t = t.replace(
  `/**
 * 删完重启：让主进程重新建库、生成默认配置。
 * 用 relaunch + exit 而不是 app.quit()，后者会走 before-quit 的清理，而那时库已经关过了。
 */
export function relaunchAfterReset(): void {
  app.relaunch();
  app.exit(0);
}`,
  `/** 重置后重启的标记：新实例看到它就先等旧实例收尾 */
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
}`,
);

fs.writeFileSync(file, t.split('\n').join(eol));
console.log('reset.ts 已改：去 clearCache + 优雅退出 + 重启标记');
