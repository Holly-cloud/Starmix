import assert from 'node:assert/strict';
import { assetImageAspectRatio, assetImageRole, buildAssetImagePrompt } from '../src/shared/asset-image.mjs';

assert.equal(assetImageAspectRatio('character'), '16:9');
assert.equal(assetImageAspectRatio('character', 'portrait'), '3:4');
assert.equal(assetImageAspectRatio('prop'), '16:9');
assert.equal(assetImageAspectRatio('scene'), '16:9');
assert.equal(assetImageRole('character'), 'sheet');
assert.equal(assetImageRole('character', 'portrait'), 'front');
assert.equal(assetImageRole('prop'), 'prop');
assert.equal(assetImageRole('scene'), 'scene');

const sheet = buildAssetImagePrompt('character', '林深', '青年，黑发，青灰长衫', null);
assert.match(sheet, /左侧为无头全身微侧正面视图/);
assert.match(sheet, /中央为正面头肩肖像/);
assert.match(sheet, /右侧为完整背面全身视图/);
assert.match(sheet, /同一角色、同一基础出场身份、同一套服装/);
assert.match(sheet, /非人角色/);
assert.match(buildAssetImagePrompt('character', '林深', '外观', null, 'portrait'), /正面半身像/);

const prop = buildAssetImagePrompt('prop', '铜钥匙', '旧铜钥匙，边缘磨损', null);
for (const phrase of ['完整物件居中展示', '白色或浅灰色隔离背景', '材质', '磨损', '封口与边角', '不添加描述未支持']) {
  assert.ok(prop.includes(phrase), `道具提示词缺少 ${phrase}`);
}

const scene = buildAssetImagePrompt('scene', '旧戏院', '入口在南侧，舞台位于北侧', null);
for (const phrase of ['无人物、无动物', '入口与出口', '主要表演区域', '空间纵深', '遮挡关系', '时代和世界观']) {
  assert.ok(scene.includes(phrase), `场景提示词缺少 ${phrase}`);
}
assert.match(buildAssetImagePrompt('scene', '旧戏院', '空间描述', 'old theater'), /old theater/);

console.log('asset image prompt, ratio, and role tests passed');
