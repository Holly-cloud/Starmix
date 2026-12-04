import assert from 'node:assert/strict';
import {
  SCENE_VIEW_KEYS,
  compileSceneFourViewText,
  fourViewCropRects,
  normalizeSceneFourView,
  validateFourViewBitmap,
} from '../main/four-view-core.mjs';

function gridBitmap(width, height, vertical, horizontal) {
  const bitmap = Buffer.alloc(width * height * 4, 90);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      bitmap[offset + 3] = 255;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = vertical[0]; x <= vertical[1]; x += 1) {
      const offset = (y * width + x) * 4;
      bitmap[offset] = 255; bitmap[offset + 1] = 255; bitmap[offset + 2] = 255;
    }
  }
  for (let x = 0; x < width; x += 1) {
    for (let y = horizontal[0]; y <= horizontal[1]; y += 1) {
      const offset = (y * width + x) * 4;
      bitmap[offset] = 255; bitmap[offset + 1] = 255; bitmap[offset + 2] = 255;
    }
  }
  return bitmap;
}

const width = 400;
const height = 225;
const bitmap = gridBitmap(width, height, [198, 201], [110, 113]);
const valid = validateFourViewBitmap({ bitmap, width, height });
assert.equal(valid.valid, true);
assert.ok(valid.vertical.index >= 198 && valid.vertical.index <= 201);
assert.ok(valid.horizontal.index >= 110 && valid.horizontal.index <= 113);
assert.ok(valid.vertical.ratio > 0.95);

const rects = fourViewCropRects(width, height, valid.vertical.index, valid.horizontal.index);
assert.deepEqual(rects.map((rect) => rect.key), SCENE_VIEW_KEYS);
assert.equal(rects.length, 4);
for (const rect of rects) {
  assert.ok(rect.width > 190 && rect.height > 100, `裁切块过小：${rect.key}`);
}
assert.ok(rects[1].x > rects[0].x && rects[2].y > rects[0].y);

const blank = Buffer.alloc(width * height * 4, 90);
assert.equal(validateFourViewBitmap({ bitmap: blank, width, height }).valid, false);
assert.match(validateFourViewBitmap({ bitmap: blank, width, height }).reason, /分隔线/);
assert.match(validateFourViewBitmap({ bitmap: Buffer.alloc(400 * 300 * 4), width: 400, height: 300 }).reason, /16:9|尺寸/);
assert.equal(validateFourViewBitmap({ bitmap: Buffer.alloc(4), width: 1, height: 1 }).valid, false);

const payload = {
  structure: '木构客栈大堂，进深约十二米，主入口在南侧。',
  materials: '青砖地面与木柱，灰墙与纸窗。',
  light: '傍晚西侧窗光斜入，东侧偏暗。',
  views: {
    front: '从南侧大门向内平视，左侧是沿墙长柜台，右侧是木楼梯，正对尽头后门，方桌沿两侧排开。',
    top: '从上方斜俯，柜台呈 L 形围住西南角，四组方桌居中排列，东侧楼梯贴墙，南北两门相对。',
    back: '从后门方向回望南侧大门，左侧变为木楼梯，右侧是柜台背面，门洞天光落在青砖地面上。',
    'back-top': '从后门上方反向斜俯，可同时看到南北两门、四组方桌与两侧通道，完整边界收在画面内。',
  },
};
const normalized = normalizeSceneFourView(payload);
const text = compileSceneFourViewText(normalized);
for (const phrase of ['【空间结构】', '【材质】', '【光影】', '【左上角｜平视全景】', '【右上角｜俯视视角】', '【左下角｜反向平视】', '【右下角｜反向俯视】']) {
  assert.ok(text.includes(phrase), `四视图文本缺少 ${phrase}`);
}
assert.ok(text.indexOf('【左上角｜平视全景】') < text.indexOf('【右下角｜反向俯视】'));

assert.throws(() => normalizeSceneFourView({ ...payload, views: { ...payload.views, top: '太短' } }), /过短/);
assert.throws(() => normalizeSceneFourView({ ...payload, views: { ...payload.views, front: '电影感镜头，从大门向内平视，左侧是长柜台，右侧是木楼梯，正对后门。' } }), /媒介/);
assert.throws(() => normalizeSceneFourView({ ...payload, views: { ...payload.views, back: '' } }), /缺少/);

console.log('scene four-view divider, crop and text tests passed');
