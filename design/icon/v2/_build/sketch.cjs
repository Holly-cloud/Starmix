/**
 * 图标 v2 · 概念草图（第二轮）
 * 256px 定形 + 48/32/16 存活检查，浅色/深色桌面各看一遍。
 * 运行：env -u ELECTRON_RUN_AS_NODE ../../../node_modules/.bin/electron sketch.cjs
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const BASE = '#141310'
const PAPER = '#F2EDE1'
const GOLD = '#B08542'
const LIGHT_BG = '#F5F3EE'
const DARK_BG = '#23211C'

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

const concepts = [
  {
    id: 'A',
    name: '缝线星',
    note: '一根线绕出一颗星，收笔与起笔相接；线本身有粗细呼吸，不是描边',
    body: `
      <path d="M 512 212 L 579.9 444.1 L 812 512 L 579.9 579.9 L 512 812 L 444.1 579.9 L 212 512 L 444.1 444.1 Z"
            fill="none" stroke="${PAPER}" stroke-width="46" stroke-linejoin="round"/>
    `,
  },
  {
    id: 'B',
    name: '星座',
    note: '两颗星一根线，像星图的一段；线在星尖停住，不穿透',
    body: `
      <path d="M 452 452 L 640 628" stroke="${PAPER}" stroke-width="22"/>
      <path fill="${PAPER}" d="${sparkle(388, 392, 196)}"/>
      <path fill="${PAPER}" d="${sparkle(676, 664, 104)}"/>
    `,
  },
  {
    id: 'C',
    name: '取景框',
    note: '16:9 细框，星落在画幅正中；短剧的语义最直白',
    body: `
      <rect x="172" y="352" width="680" height="320" rx="44" fill="none" stroke="${PAPER}" stroke-width="32"/>
      <path fill="${PAPER}" d="${sparkle(512, 512, 148)}"/>
    `,
  },
  {
    id: 'D',
    name: '单星',
    note: '只留一颗星，留白最多；克制的基准线',
    body: `<path fill="${PAPER}" d="${sparkle(512, 512, 286)}"/>`,
  },
  {
    id: 'E',
    name: '星心',
    note: '单星中央一点旧金；全场只有这一处金，像一颗钉',
    body: `
      <path fill="${PAPER}" d="${sparkle(512, 512, 286)}"/>
      <circle cx="512" cy="512" r="46" fill="${GOLD}"/>
    `,
  },
  {
    id: 'F',
    name: '宋体「星」',
    note: '文字标：宋体星字 + 一点金；最有书卷气，16px 认不出字',
    body: `
      <text x="500" y="524" text-anchor="middle" dominant-baseline="central"
            font-family="'Source Han Serif SC','Noto Serif CJK SC','SimSun',serif"
            font-size="540" font-weight="600" fill="${PAPER}">星</text>
      <circle cx="770" cy="748" r="30" fill="${GOLD}"/>
    `,
  },
]

function svgFor(concept, size, bg) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" fill="${bg}"/>
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${BASE}"/>
    ${concept.body}
  </svg>`
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;line-height:0}svg{display:block}</style>${svg}`,
  )}`
}

async function render(win, concept, size, bg) {
  win.setContentSize(Math.max(size, 240), Math.max(size, 240))
  await win.loadURL(pageFor(svgFor(concept, size, bg)))
  await new Promise((r) => setTimeout(r, 90))
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  let img = shot
  if (shot.getSize().width !== size) img = shot.resize({ width: size, height: size, quality: 'best' })
  return img.toPNG().toString('base64')
}

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 500, height: 500, show: false, frame: false, useContentSize: true })

  const cells = []
  for (const c of concepts) {
    const bigLight = await render(win, c, 256, LIGHT_BG)
    const bigDark = await render(win, c, 256, DARK_BG)
    const s48 = await render(win, c, 48, LIGHT_BG)
    const s32 = await render(win, c, 32, LIGHT_BG)
    const s16 = await render(win, c, 16, LIGHT_BG)
    cells.push(`
      <div class="cell">
        <div class="head"><b>${c.id}</b> ${c.name}</div>
        <div class="row">
          <img class="big" src="data:image/png;base64,${bigLight}">
          <img class="big" src="data:image/png;base64,${bigDark}">
        </div>
        <div class="row small">
          <img src="data:image/png;base64,${s48}" style="width:48px;height:48px">
          <img src="data:image/png;base64,${s32}" style="width:32px;height:32px">
          <img src="data:image/png;base64,${s16}" style="width:16px;height:16px">
        </div>
        <div class="note">${c.note}</div>
      </div>`)
  }

  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;padding:18px;background:#E9E6DE;font:13px "Microsoft YaHei",system-ui;color:#1B1A18}
    .title{font-size:16px;font-weight:700;margin-bottom:4px}
    .sub{font-size:11px;color:#6B6558;margin-bottom:12px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
    .cell{background:#FBFAF6;padding:10px}
    .head{margin-bottom:8px;font-size:13px}
    .head b{display:inline-block;width:18px;color:#B08542}
    .row{display:flex;gap:8px;align-items:center}
    .big{width:256px;height:256px;display:block}
    .small{margin-top:8px;height:52px}
    .note{margin-top:8px;font-size:11px;color:#6B6558;line-height:1.45;min-height:30px}
  </style>
  <div class="title">图标 v2 · 六个方向</div>
  <div class="sub">每个方向两张 256px：左为浅色桌面、右为深色桌面；下方是 48 / 32 / 16px 的实际大小</div>
  <div class="grid">${cells.join('')}</div>`

  win.setContentSize(1160, 1240)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 300))
  const sheet = await win.webContents.capturePage()
  fs.writeFileSync(path.join(__dirname, 'sheet-02.png'), sheet.toPNG())
  console.log('sheet', JSON.stringify(sheet.getSize()))
  app.quit()
})
