/** 小尺寸变体对比：线要不要留、星要不要放大 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const BASE = '#141310'
const PAPER = '#F2EDE1'
const S = 1024
const R = 224

function sparkle(cx, cy, r, k = 0.22) {
  const a = r * k
  return `M ${cx} ${cy - r}
    C ${cx + a} ${cy - r * 0.42} ${cx + r * 0.42} ${cy - a} ${cx + r} ${cy}
    C ${cx + r * 0.42} ${cy + a} ${cx + a} ${cy + r * 0.42} ${cx} ${cy + r}
    C ${cx - a} ${cy + r * 0.42} ${cx - r * 0.42} ${cy + a} ${cx - r} ${cy}
    C ${cx - r * 0.42} ${cy - a} ${cx - a} ${cy - r * 0.42} ${cx} ${cy - r} Z`
}

const VARIANTS = {
  '带线': (size) => {
    const big = { x: 393, y: 373, r: 214 }
    const sm = { x: 725, y: 749, r: 118 }
    return `<path d="M ${big.x} ${big.y} L ${sm.x} ${sm.y}" stroke="${PAPER}" stroke-width="64"/>
      <path fill="${PAPER}" d="${sparkle(big.x, big.y, big.r)}"/>
      <path fill="${PAPER}" d="${sparkle(sm.x, sm.y, sm.r)}"/>`
  },
  '无线': () => {
    const big = { x: 400, y: 384, r: 216 }
    const sm = { x: 742, y: 726, r: 132 }
    return `<path fill="${PAPER}" d="${sparkle(big.x, big.y, big.r)}"/>
      <path fill="${PAPER}" d="${sparkle(sm.x, sm.y, sm.r)}"/>`
  },
  '单星': () => `<path fill="${PAPER}" d="${sparkle(512, 512, 250)}"/>`,
}

function svgFor(kind, size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${BASE}"/>
    ${VARIANTS[kind](size)}
  </svg>`
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:${BASE};line-height:0}svg{display:block}</style>${svg}`,
  )}`
}

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 400, height: 400, show: false, frame: false, useContentSize: true })
  const cells = []
  for (const kind of Object.keys(VARIANTS)) {
    const shots = {}
    for (const size of [48, 32, 24, 16]) {
      win.setContentSize(400, 400)
      await win.loadURL(pageFor(svgFor(kind, size)))
      await new Promise((r) => setTimeout(r, 80))
      const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
      shots[size] = shot.toPNG().toString('base64')
    }
    const zoom = (size, px) =>
      `<div class="cell"><img src="data:image/png;base64,${shots[size]}" style="width:${px}px;height:${px}px;image-rendering:pixelated"><span>${size}px</span></div>`
    cells.push(`<div class="row"><div class="label">${kind}</div>
      ${zoom(48, 96)}${zoom(32, 128)}${zoom(24, 96)}${zoom(16, 128)}</div>`)
  }

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:16px;background:#E9E6DE;font:12px "Microsoft YaHei",system-ui}
    .row{display:flex;align-items:flex-end;gap:12px;margin-bottom:14px}
    .label{width:56px;font-weight:600}
    .cell{display:flex;flex-direction:column;align-items:center;gap:6px}
    .cell span{color:#6B6558;font-size:10px}
    img{display:block}
  </style>${cells.join('')}`

  win.setContentSize(600, 480)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 250))
  const shot = await win.webContents.capturePage()
  fs.writeFileSync(path.join(__dirname, 'small-variants.png'), shot.toPNG())
  console.log('ok', JSON.stringify(shot.getSize()))
  app.quit()
})
