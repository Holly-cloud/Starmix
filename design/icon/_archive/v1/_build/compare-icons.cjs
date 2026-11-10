const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// 用法：electron compare-icons.cjs <旧exe> <新exe> [small|normal|large] [输出文件名]
const [oldExe, newExe, sizeArg, outName] = process.argv.slice(2)
const ICON = sizeArg || 'small'
const PX = ICON === 'large' ? 48 : ICON === 'normal' ? 32 : 16
const OUT = outName || `icon-${PX}-compare.png`

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const pick = async (exe) => {
    const img = await app.getFileIcon(exe, { size: ICON })
    return img.toPNG().toString('base64')
  }
  const oldB64 = await pick(oldExe)
  const newB64 = await pick(newExe)

  const cell = (b64, scale, bg) =>
    `<div class="cell" style="background:${bg}"><img src="data:image/png;base64,${b64}" style="width:${PX * scale}px;height:${PX * scale}px"></div>`

  const row = (label, b64) => `
    <div class="row">
      <div class="label">${label}</div>
      ${cell(b64, 1, '#f3efe4')}
      ${cell(b64, 2, '#f3efe4')}
      ${cell(b64, 4, '#ffffff')}
      ${cell(b64, 6, '#ffffff')}
      ${cell(b64, 6, '#1f2226')}
    </div>`

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:18px;background:#f6f6f6;font:13px "Microsoft YaHei",system-ui;color:#222}
    .row{display:flex;align-items:flex-end;gap:12px;margin-bottom:14px}
    .label{width:150px;font-weight:600}
    .cell{display:flex;align-items:center;justify-content:center;padding:4px}
    img{image-rendering:pixelated;display:block}
  </style>
  <div style="font-size:15px;font-weight:700;margin-bottom:12px">安装包图标 ${PX}px · 旧包 / 新包</div>
  ${row('旧包（01:24 打的）', oldB64)}
  ${row('新包（11:46 打的）', newB64)}`

  const win = new BrowserWindow({ width: 940, height: 500, show: false, frame: false, useContentSize: true })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 250))
  const shot = await win.webContents.capturePage()
  fs.writeFileSync(path.join(__dirname, OUT), shot.toPNG())
  console.log('written', OUT, JSON.stringify(shot.getSize()))
  app.quit()
})
