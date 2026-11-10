const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const dir = path.join(__dirname, 'sizes')
const files = ['starmix-16.png', 'starmix-24.png', 'starmix-32.png', 'starmix-48.png']
const rows = files
  .map((f) => {
    const b64 = fs.readFileSync(path.join(dir, f)).toString('base64')
    const px = Number(f.match(/(\d+)/)[1])
    return `<div class="row"><div class="label">${f} (${px}px)</div><img src="data:image/png;base64,${b64}" style="width:${px * 8}px;height:${px * 8}px"></div>`
  })
  .join('')

const html = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:#5a5a5a;font:12px system-ui;color:#fff}
  .row{display:flex;align-items:center;gap:20px;padding:8px}
  .label{width:120px}
  img{image-rendering:pixelated}
</style>${rows}`

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 560, height: 420, show: false, frame: false, webPreferences: {} })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 200))
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(__dirname, 'sizes-zoom.png'), img.toPNG())
  app.quit()
})
