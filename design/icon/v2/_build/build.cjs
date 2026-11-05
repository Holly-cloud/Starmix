/**
 * 图标 v2「星座」定稿构建
 * 1024 主稿 + 七档 ico（16/24/32/48/64/128/256，DIB 条目）+ 1024/512 PNG。
 * 圆角画进图里（半径 22.4%），四角透明；Windows 不会替我们裁圆角。
 *
 * 透明不靠透明窗口（隐藏窗口在 Windows 上不绘制，capturePage 会一直等）：
 * 页面底色与图标底色同色，渲染完按圆角矩形解析算覆盖率，把四角 alpha 抹掉。
 *
 * 运行：env -u ELECTRON_RUN_AS_NODE ../../../node_modules/.bin/electron build.cjs
 */
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const OUT = path.join(__dirname, '..', '..') // design/icon
const SIZES_DIR = path.join(__dirname, 'sizes')

const BASE = '#141310'
const PAPER = '#F2EDE1'
const S = 1024
const R = 224 // 22.4% 圆角

const BIG = { x: 393, y: 373, r: 204 }
const SMALL = { x: 725, y: 749, r: 110 }
const THREAD = 26

function sparkle(cx, cy, r, k = 0.22) {
  const a = r * k
  return `M ${cx} ${cy - r}
    C ${cx + a} ${cy - r * 0.42} ${cx + r * 0.42} ${cy - a} ${cx + r} ${cy}
    C ${cx + r * 0.42} ${cy + a} ${cx + a} ${cy + r * 0.42} ${cx} ${cy + r}
    C ${cx - a} ${cy + r * 0.42} ${cx - r * 0.42} ${cy + a} ${cx - r} ${cy}
    C ${cx - r * 0.42} ${cy - a} ${cx - a} ${cy - r * 0.42} ${cx} ${cy - r} Z`
}

/**
 * 三档画法，每档都按目标尺寸重画，不是缩放：
 *   ≤32  去掉连线，两颗星拉开距离各放大一点——连线在 32px 只有 2 像素，
 *        会和星星粘成一根骨头，反而不成形。
 *   48   留线，但加粗到 36（约 1.7 像素），否则缩成一根发丝。
 *   ≥64  定稿比例。
 */
function bodyFor(size) {
  if (size <= 32) {
    return `
      <path fill="${PAPER}" d="${sparkle(400, 384, 216)}"/>
      <path fill="${PAPER}" d="${sparkle(742, 726, 132)}"/>
    `
  }
  const thread = size <= 48 ? 36 : THREAD
  return `
    <path d="M ${BIG.x} ${BIG.y} L ${SMALL.x} ${SMALL.y}" stroke="${PAPER}" stroke-width="${thread}"/>
    <path fill="${PAPER}" d="${sparkle(BIG.x, BIG.y, BIG.r)}"/>
    <path fill="${PAPER}" d="${sparkle(SMALL.x, SMALL.y, SMALL.r)}"/>
  `
}

function svgFor(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="${S}" height="${S}" rx="${R}" ry="${R}" fill="${BASE}"/>
    ${bodyFor(size)}
  </svg>`
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:${BASE};line-height:0}svg{display:block}</style>${svg}`,
  )}`
}

/** 圆角矩形覆盖率：每像素 4×4 子采样，边缘才有抗锯齿 */
function roundedCoverage(x, y, size, radius) {
  const r = Math.min(radius, size / 2)
  let inside = 0
  for (let sy = 0; sy < 4; sy += 1) {
    for (let sx = 0; sx < 4; sx += 1) {
      const px = x + (sx + 0.5) / 4
      const py = y + (sy + 0.5) / 4
      let cx = px
      let cy = py
      if (px < r) cx = r
      else if (px > size - r) cx = size - r
      if (py < r) cy = r
      else if (py > size - r) cy = size - r
      const dx = px - cx
      const dy = py - cy
      if (dx * dx + dy * dy <= r * r) inside += 1
    }
  }
  return inside / 16
}

/** 给渲染结果套上圆角 alpha */
function maskRounded(image, size) {
  const { width, height } = image.getSize()
  if (width !== size || height !== size) throw new Error(`尺寸不符：期望 ${size}，实际 ${width}x${height}`)
  const src = image.toBitmap()
  const out = Buffer.alloc(src.length)
  const radius = (R * size) / S
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4
      const cov = roundedCoverage(x, y, size, radius)
      out[i] = src[i]
      out[i + 1] = src[i + 1]
      out[i + 2] = src[i + 2]
      out[i + 3] = Math.round(src[i + 3] * cov)
    }
  }
  return nativeImage.createFromBitmap(out, { width: size, height: size })
}

/** 自检：四角透明、四边中线是墨色（图没偏、没缩） */
function assertIcon(image, size) {
  const buf = image.toBitmap()
  const at = (x, y) => {
    const i = (y * size + x) * 4
    return [buf[i + 2], buf[i + 1], buf[i], buf[i + 3]]
  }
  for (const [x, y] of [
    [0, 0],
    [size - 1, 0],
    [0, size - 1],
    [size - 1, size - 1],
  ]) {
    const [r, g, b, a] = at(x, y)
    if (a > 8) throw new Error(`${size}px 四角不透明：rgba(${r},${g},${b},${a})`)
  }
  for (const [x, y] of [
    [Math.floor(size / 2), 1],
    [1, Math.floor(size / 2)],
  ]) {
    const [r, g, b, a] = at(x, y)
    if (a < 240 || Math.abs(r - 0x14) > 8 || Math.abs(g - 0x13) > 8) {
      throw new Error(`${size}px 边缘不是墨色：rgba(${r},${g},${b},${a})`)
    }
  }
}

async function render(win, size) {
  win.setContentSize(Math.max(size, 240), Math.max(size, 240))
  await win.loadURL(pageFor(svgFor(size)))
  await new Promise((r) => setTimeout(r, 100))
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  const base = shot.getSize().width === size ? shot : shot.resize({ width: size, height: size, quality: 'best' })
  const image = maskRounded(base, size)
  assertIcon(image, size)
  return image
}

/** 一张图 -> ICO 里的一条 DIB（BMP + AND 掩码），rcedit 只认这个格式 */
function dibEntry(image, size) {
  const bgra = image.toBitmap()
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(size * size * 4, 20)

  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    bgra.copy(pixels, y * size * 4, (size - 1 - y) * size * 4, (size - y) * size * 4)
  }

  const maskRow = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRow * size)
  return { size, data: Buffer.concat([header, pixels, mask]) }
}

function buildIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  let offset = 6 + entries.length * 16
  const dir = Buffer.alloc(entries.length * 16)
  entries.forEach((entry, index) => {
    const at = index * 16
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at)
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at + 1)
    dir.writeUInt8(0, at + 2)
    dir.writeUInt8(0, at + 3)
    dir.writeUInt16LE(1, at + 4)
    dir.writeUInt16LE(32, at + 6)
    dir.writeUInt32LE(entry.data.length, at + 8)
    dir.writeUInt32LE(offset, at + 12)
    offset += entry.data.length
  })

  return Buffer.concat([header, dir, ...entries.map((e) => e.data)])
}

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(SIZES_DIR, { recursive: true })
    const win = new BrowserWindow({ width: 500, height: 500, show: false, frame: false, useContentSize: true })

    const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024]
    const images = {}
    for (const size of sizes) {
      images[size] = await render(win, size)
      if (size <= 256) fs.writeFileSync(path.join(SIZES_DIR, `starmix-${size}.png`), images[size].toPNG())
      console.log(`[icon] ${size}px ok`)
    }

    fs.writeFileSync(path.join(OUT, 'starmix-icon-1024.png'), images[1024].toPNG())
    fs.writeFileSync(path.join(OUT, 'starmix-icon-512.png'), images[512].toPNG())

    const ico = buildIco([16, 24, 32, 48, 64, 128, 256].map((size) => dibEntry(images[size], size)))
    fs.writeFileSync(path.join(OUT, 'starmix.ico'), ico)
    console.log(`[icon] ico ${ico.length} bytes -> ${path.join(OUT, 'starmix.ico')}`)
  } catch (error) {
    console.error('[icon] 失败：', error && error.stack ? error.stack : error)
    process.exitCode = 1
  } finally {
    app.quit()
  }
})
