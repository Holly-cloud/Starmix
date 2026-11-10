/**
 * 渲染 _build 下的对比表：
 * env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe render-sheet.cjs sheet2.html sketch-b.png
 * 参数缺省时渲染 sheet.html -> sketch-256.png
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { writeFileSync } = require('node:fs');

const html = process.argv[2] || 'sheet.html';
const png = process.argv[3] || 'sketch-256.png';

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 900, height: 700, show: false, frame: false, useContentSize: true });
  await win.loadFile(path.join(__dirname, html));
  await new Promise((resolve) => setTimeout(resolve, 700));

  const page = await win.webContents.executeJavaScript(
    `({ w: document.body.offsetWidth, h: document.body.offsetHeight })`,
  );
  win.setContentSize(page.w, page.h);
  await new Promise((resolve) => setTimeout(resolve, 500));

  const shot = await win.webContents.capturePage();
  writeFileSync(path.join(__dirname, png), shot.toPNG());
  console.log(`[sheet] ${html} -> ${png} (${shot.getSize().width}x${shot.getSize().height})`);
  app.quit();
});
