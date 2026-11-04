/**
 * 导出图标：1024 / 512 PNG、全套小尺寸、多尺寸 .ico。
 * env -u ELECTRON_RUN_AS_NODE ../../../node_modules/electron/dist/electron.exe build-assets.cjs
 *
 * 为什么每个尺寸都单独渲染、而不是拿 1024 缩：
 * 缩放在 16/24 这种尺寸会把 1 像素的线糊成半透明灰边，看不出真实效果。
 * 这里按目标尺寸重新矢量化，小尺寸长什么样就是什么样。
 */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..');
const SIZES_DIR = path.join(__dirname, 'sizes');

// 定稿配色：纸墨金
const BG = '#F3EFE4';
const INK = '#1B1A18';
const ACCENT = '#B08542';

// 定稿几何：整组上移 12px；两颗大星严格点对称（绕 512,500 转 180° 重合）
const LINE = 500;
const BIG = 166;
const SMALL = 104;
const A = { x: 310, y: 352 };
const B = { x: 714, y: 648 };

function sparkle(cx, cy, rx, ry = rx, k = 0.2) {
  const ax = rx * k;
  const ay = ry * k;
  return `M ${cx} ${cy - ry}
    C ${cx + ax} ${cy - ry * 0.4} ${cx + rx * 0.4} ${cy - ay} ${cx + rx} ${cy}
    C ${cx + rx * 0.4} ${cy + ay} ${cx + ax} ${cy + ry * 0.4} ${cx} ${cy + ry}
    C ${cx - ax} ${cy + ry * 0.4} ${cx - rx * 0.4} ${cy + ay} ${cx - rx} ${cy}
    C ${cx - rx * 0.4} ${cy - ay} ${cx - ax} ${cy - ry * 0.4} ${cx} ${cy - ry} Z`;
}

function svgFor(size, { bg = BG, ink = INK, accent = ACCENT, mono = false, forceNormal = false } = {}) {
  const acc = mono ? ink : accent;
  // 32px 及以下用「光学尺寸」版：线加粗到 56、星放大到 178，
  // 中间那颗星换成圆点——四角星在 16px 只剩一个十字毛刺，圆点反而立得住。
  if (size <= 32 && !forceNormal) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
      <rect width="1024" height="1024" fill="${bg}"/>
      <path d="M -60 ${LINE} L 1084 ${LINE}" stroke="${ink}" stroke-width="56"/>
      <path fill="${ink}" d="${sparkle(A.x, A.y, 178)}"/>
      <path fill="${ink}" d="${sparkle(B.x, B.y, 178)}"/>
      <circle cx="512" cy="${LINE}" r="124" fill="${acc}"/>
    </svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <rect width="1024" height="1024" fill="${bg}"/>
    <path d="M -60 ${LINE} L 1084 ${LINE}" stroke="${ink}" stroke-width="40"/>
    <path fill="${ink}" d="${sparkle(A.x, A.y, BIG)}"/>
    <path fill="${ink}" d="${sparkle(B.x, B.y, BIG)}"/>
    <path fill="${acc}" d="${sparkle(512, LINE, SMALL)}"/>
  </svg>`;
}

function pageFor(svg) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;padding:0;overflow:hidden;background:#000}</style>${svg}`,
  )}`;
}

/** 渲染单个尺寸：窗口开大一点，图标贴在左上角，按矩形裁出精确像素 */
async function render(win, size, options) {
  win.setContentSize(Math.max(size, 160), Math.max(size, 160));
  await win.loadURL(pageFor(svgFor(size, options)));
  await new Promise((r) => setTimeout(r, 120));
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  let image = shot;
  if (shot.getSize().width !== size) {
    image = shot.resize({ width: size, height: size, quality: 'best' });
  }
  return image.toPNG();
}

/**
 * 一张图 -> ICO 里的一条 DIB（BMP + AND 掩码）。
 * 不能用「PNG 塞进 ICO」的写法：Windows 显示没问题，但 rcedit
 * （electron-builder 写 exe 图标用的就是它）只认 DIB，遇到 PNG 会静默跳过，
 * 结果是版本信息写进去了、图标却没变，很难查。
 */
function dibEntry(pngBuffer, size) {
  const image = nativeImage.createFromBuffer(pngBuffer);
  const { width, height } = image.getSize();
  if (width !== size || height !== size) throw new Error(`尺寸不符：期望 ${size}，实际 ${width}x${height}`);
  const bgra = image.toBitmap();

  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4, 20);

  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    bgra.copy(pixels, y * size * 4, (size - 1 - y) * size * 4, (size - y) * size * 4);
  }

  const maskRow = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskRow * size);

  return { size, data: Buffer.concat([header, pixels, mask]) };
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dir = Buffer.alloc(entries.length * 16);
  entries.forEach((entry, index) => {
    const at = index * 16;
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at);
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at + 1);
    dir.writeUInt8(0, at + 2);
    dir.writeUInt8(0, at + 3);
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(entry.data.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += entry.data.length;
  });

  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  fs.mkdirSync(SIZES_DIR, { recursive: true });
  const win = new BrowserWindow({ width: 1200, height: 1200, show: false, frame: false, useContentSize: true });

  const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
  const pngs = {};
  for (const size of sizes) {
    pngs[size] = await render(win, size);
    if (size <= 256) fs.writeFileSync(path.join(SIZES_DIR, `starmix-${size}.png`), pngs[size]);
    console.log(`[icon] ${size}px ${pngs[size].length} bytes`);
  }

  // 交付用两档
  fs.writeFileSync(path.join(OUT, 'starmix-icon-1024.png'), await render(win, 1024));
  fs.writeFileSync(path.join(OUT, 'starmix-icon-512.png'), pngs[512]);

  // 多尺寸 ico：16/24/32/48/64/128/256
  const ico = buildIco([16, 24, 32, 48, 64, 128, 256].map((size) => dibEntry(pngs[size], size)));
  fs.writeFileSync(path.join(OUT, 'starmix.ico'), ico);
  console.log(`[icon] ico ${ico.length} bytes -> ${path.join(OUT, 'starmix.ico')}`);

  // 备选配色（夜墨银）同样出 1024 与 512，供以后一行切换
  const night = { bg: '#15191E', ink: '#E8E3D6', accent: '#C0A46A' };
  fs.writeFileSync(path.join(OUT, 'starmix-icon-1024-night.png'), await render(win, 1024, night));
  fs.writeFileSync(path.join(OUT, 'starmix-icon-512-night.png'), await render(win, 512, night));

  app.quit();
});
