import assert from 'node:assert/strict';
import {
  SCENE_VIEWS,
  compileSceneFourViewText,
  normalizeSceneFourView,
} from '../main/four-view-core.mjs';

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
for (const view of SCENE_VIEWS) {
  assert.ok(text.includes(`【${view.label}】`), `四视图文本缺少 ${view.key}`);
}
for (const phrase of ['【空间结构】', '【材质】', '【光影】']) {
  assert.ok(text.includes(phrase), `四视图文本缺少 ${phrase}`);
}
assert.ok(text.indexOf('【左上角｜平视全景】') < text.indexOf('【右下角｜反向俯视】'));

assert.throws(() => normalizeSceneFourView({ ...payload, views: { ...payload.views, top: '太短' } }), /过短/);
assert.throws(() => normalizeSceneFourView({ ...payload, views: { ...payload.views, front: '电影感镜头，从大门向内平视，左侧是长柜台，右侧是木楼梯，正对后门。' } }), /媒介/);
assert.throws(() => normalizeSceneFourView({ ...payload, views: { ...payload.views, back: '' } }), /缺少/);

console.log('scene four-view text and order tests passed');
