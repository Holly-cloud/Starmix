/** 定稿验收：各尺寸贴到浅色/深色桌面上，一次看完 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const DIR = path.join(__dirname, 'sizes')
const OUT = path.join(__dirname, 'final-sheet.png')

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const img = (name) => fs.readFileSync(path.join(DIR, name)).toString('base64')
  const cell = (name, px, bg) =>
    `<div class="cell" style="background:${bg}"><img src="data:image/png;base64,${img(name)}" style="width:${px}px;height:${px}px"></div>`
  const zoom = (name, px, bg) =>
    `<div class="cell" style="background:${bg}"><img src="data:image/png;base64,${img(name)}" style="width:${px}px;height:${px}px;image-rendering:pixelated"></div>`

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:18px;background:#E9E6DE;font:12px "Microsoft YaHei",system-ui;color:#1B1A18}
    h1{font-size:15px;margin:0 0 4px}
    p{font-size:11px;color:#6B6558;margin:0 0 12px}
    .row{display:flex;gap:10px;align-items:center;margin-bottom:10px}
    .label{width:90px;color:#6B6558;flex:none}
    .cell{padding:8px;display:flex;align-items:center;justify-content:center}
  </style>
  <h1>图标 v2 · 星座 · 定稿验收</h1>
  <p>左：浅色桌面　右：深色桌面；每一档都是按该尺寸单独画的，不是缩放</p>
  <div class="row"><div class="label">256</div>${cell('starmix-256.png', 256, '#F5F3EE')}${cell('starmix-256.png', 256, '#23211C')}</div>
  <div class="row"><div class="label">128</div>${cell('starmix-128.png', 128, '#F5F3EE')}${cell('starmix-128.png', 128, '#23211C')}</div>
  <div class="row"><div class="label">64 / 48 / 32 / 16</div>
    ${cell('starmix-64.png', 64, '#F5F3EE')}${cell('starmix-48.png', 48, '#F5F3EE')}${cell('starmix-32.png', 32, '#F5F3EE')}${cell('starmix-16.png', 16, '#F5F3EE')}
    ${cell('starmix-64.png', 64, '#23211C')}${cell('starmix-48.png', 48, '#23211C')}${cell('starmix-32.png', 32, '#23211C')}${cell('starmix-16.png', 16, '#23211C')}
  </div>
  <div class="row"><div class="label">16px ×8　32px ×4</div>${zoom('starmix-16.png', 128, '#F5F3EE')}${zoom('starmix-32.png', 128, '#F5F3EE')}</div>`

  const win = new BrowserWindow({ width: 900, height: 760, show: false, frame: false, useContentSize: true })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 250))
  const shot = await win.webContents.capturePage()
  fs.writeFileSync(OUT, shot.toPNG())
  console.log('sheet', JSON.stringify(shot.getSize()))
  app.quit()
})
