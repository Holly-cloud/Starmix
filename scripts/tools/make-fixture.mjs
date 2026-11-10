// 生成自检用的占位人像（不依赖任何图形库：手写 PNG）。
// 用法：node scripts/tools/make-fixture.mjs
// 产物：scripts/fixtures/mock-portrait.png（768×1024，渐变背景 + 剪影）

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const W = 768;
const H = 1024;

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const inside = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y += 1) {
  const row = y * (W * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < W; x += 1) {
    // 背景：从冷灰到暖褐的对角渐变
    const t = (x / W + y / H) / 2;
    let r = Math.round(46 + (112 - 46) * t);
    let g = Math.round(52 + (96 - 52) * t);
    let b = Math.round(58 + (82 - 58) * t);

    // 背后的光晕
    if (inside(x, y, W / 2, 330, 300, 300)) {
      r = Math.min(255, r + 22);
      g = Math.min(255, g + 20);
      b = Math.min(255, b + 16);
    }

    // 头与肩的剪影
    const head = inside(x, y, W / 2, 366, 98, 118);
    const shoulder = inside(x, y, W / 2, 800, 216, 250);
    if (head || shoulder) {
      r = 24;
      g = 26;
      b = 30;
    }

    const offset = row + 1 + x * 3;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const dir = path.join(process.cwd(), 'scripts', 'fixtures');
mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'mock-portrait.png');
writeFileSync(file, png);
console.log(`[fixture] ${file} · ${png.length} bytes`);
