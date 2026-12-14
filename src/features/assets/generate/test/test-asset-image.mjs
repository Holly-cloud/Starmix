import assert from 'node:assert/strict';
import { assetImageAspectRatio, assetImageRole, buildAssetImagePrompt, buildSceneFourViewPrompt } from '../main/image-prompt.mjs';

assert.equal(assetImageAspectRatio('character'), '16:9');
assert.equal(assetImageAspectRatio('character', 'portrait'), '3:4');
assert.equal(assetImageAspectRatio('character', 'group'), '16:9');
assert.equal(assetImageAspectRatio('prop'), '16:9');
assert.equal(assetImageAspectRatio('scene'), '16:9');
assert.equal(assetImageRole('character'), 'sheet');
assert.equal(assetImageRole('character', 'portrait'), 'front');
assert.equal(assetImageRole('character', 'group'), 'group');
assert.equal(assetImageRole('prop'), 'prop');
assert.equal(assetImageRole('scene'), 'scene');
assert.equal(assetImageAspectRatio('scene', 'four-view'), '16:9');
assert.equal(assetImageRole('scene', 'four-view'), 'scene');

const sheet = buildAssetImagePrompt('character', '林深', '青年，黑发，青灰长衫', null);
assert.match(sheet, /左侧为无头全身微侧正面视图/);
assert.match(sheet, /中央为正面头肩肖像/);
assert.match(sheet, /右侧为完整背面全身视图/);
assert.match(sheet, /同一角色、同一基础出场身份、同一套服装/);
assert.match(sheet, /非人角色/);
assert.match(buildAssetImagePrompt('character', '林深', '外观', null, 'portrait'), /正面半身像/);
const group = buildAssetImagePrompt('character', '狱警', '深色制服，低檐帽，腰间挂着警棍', null, 'group');
for (const phrase of ['角色群像图', '群体定妆图', '多名角色', '同一群体', '不把所有人画成同一张脸']) {
  assert.ok(group.includes(phrase), `群像提示词缺少 ${phrase}`);
}

const prop = buildAssetImagePrompt('prop', '铜钥匙', '旧铜钥匙，边缘磨损', null);
for (const phrase of ['完整物件居中展示', '白色或浅灰色隔离背景', '材质', '磨损', '封口与边角', '不添加描述未支持']) {
  assert.ok(prop.includes(phrase), `道具提示词缺少 ${phrase}`);
}

const scene = buildAssetImagePrompt('scene', '旧戏院', '入口在南侧，舞台位于北侧。', null);
for (const phrase of ['无人空场', '不出现任何人物', '只用来判断空间用途', '无人物、无动物', '入口与出口', '主要表演区域', '空间纵深', '遮挡关系', '时代和世界观']) {
  assert.ok(scene.includes(phrase), `场景提示词缺少 ${phrase}`);
}
const sceneWithPeople = buildAssetImagePrompt('scene', '宴会厅', '林深站在厅中央，苏绾跪在他面前，两排保镖列队。', null);
assert.ok(sceneWithPeople.includes('不得画进画面'), '场景提示词要交代描述里的人不进入画面');
assert.match(buildAssetImagePrompt('scene', '旧戏院', '空间描述', 'old theater'), /old theater/);

const fourView = buildSceneFourViewPrompt({
  name: '旧戏院',
  description: '入口在南侧，舞台位于北侧。',
  fourViewText: '【空间结构】砖木戏院。\n【左上角｜平视全景】从入口向内平视，左侧是池座，右侧是廊柱。',
  style: { medium: 'anime', world: '民国', visual: '青灰与赭石', avoid: '霓虹灯' },
});
for (const phrase of ['场景四视图设定板', '无人空场', '不出现任何人物', '人物不入画面', '四格均为无人空场', '2 行 × 2 列四宫格', '2 条白色分隔线', '单张单幅', '纯净底图', '民国', '青灰与赭石']) {
  assert.ok(fourView.includes(phrase), `四视图提示词缺少 ${phrase}`);
}
assert.ok(!fourView.includes('1K') && !fourView.includes('画幅：'));

console.log('asset image prompt, ratio, and role tests passed');

// 不允许隐藏的写实默认值；画风必须来自项目，且不能吞掉中文事实。
const { normalizeAssetStyle, composeAssetStyle, isAssetStyleConfigured, ASSET_STYLE_PRESETS, assetPromptContent } = await import('../main/style-core.mjs');
assert.equal(isAssetStyleConfigured({}), false);
assert.equal(isAssetStyleConfigured({ medium: 'custom', visual: '  ' }), false);
assert.equal(isAssetStyleConfigured({ medium: 'custom', visual: '木刻版画' }), true);
assert.throws(() => normalizeAssetStyle({ medium: 'unknown' }), /有效/);
assert.throws(() => normalizeAssetStyle({ world: 123 }), /文字/);
assert.throws(() => normalizeAssetStyle({ visual: 'x'.repeat(2001) }), /限制/);
assert.equal(normalizeAssetStyle({ world: ' 汉代\r\n长安 ' }).world, '汉代\n长安');
assert.doesNotMatch(sheet, /写实电影美术概念图|电影级自然光/);
for (const preset of ASSET_STYLE_PRESETS.filter(item => item.id !== 'unset')) {
  const style = { medium: preset.id, world: '架空古代书院', visual: '木刻笔触，青灰与赭石', avoid: '现代玻璃幕墙，霓虹灯' };
  for (const type of ['character', 'prop', 'scene']) {
    const result = buildAssetImagePrompt(type, '测试资产', '青灰衣服，木门在南侧', 'old item, cinematic portrait', 'sheet', style);
    for (const phrase of [preset.label, style.world, style.visual, style.avoid, '青灰衣服，木门在南侧', '不得覆盖项目方向', '冲突处必须保留事实']) assert.ok(result.includes(phrase));
    assert.doesNotMatch(result, /cinematic portrait/, '旧通用画风词不进入实际请求');
  }
  assert.ok(composeAssetStyle(style).includes(preset.label));
}
console.log('global asset style normalization, factual bounds and all-type composition passed');

assert.deepEqual(assetPromptContent('black robe, cinematic portrait, anime illustration on a shirt, moody lighting'), { text: 'black robe, anime illustration on a shirt', removed: ['cinematic portrait', 'moody lighting'] });
