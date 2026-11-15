import assert from 'node:assert/strict';
import { assetEvidenceExcerpts, normalizeAssetPromptResult, compileAssetPromptDraft, ASSET_PROMPT_DIMENSIONS } from '../../src/features/asset/main/asset-prompt.mjs';
import { assetPromptContent } from '../../src/features/asset/main/asset-style-core.mjs';
import { buildAssetImagePrompt } from '../../src/features/asset/main/asset-image.mjs';

const source = '第一章\n林深穿着深色长风衣，领口竖起，站在旧仓库门前。\n' + '无关情节。'.repeat(300) + '\n林深抬起开裂表盘的怀表，表链连到左侧衣袋。';
const evidence = [{ id: 'description', kind: 'description', label: '当前描述', text: '深色长风衣，竖领，开裂表盘怀表。' }, ...assetEvidenceExcerpts(source, '林深')];
assert.equal(evidence.length, 3);
for (const item of evidence.filter(e => e.kind === 'excerpt')) assert.equal(source.slice(item.start, item.end), item.text);
assert.equal(assetEvidenceExcerpts(source, '不存在的人').length, 0);
assert.ok(assetEvidenceExcerpts('林深林深林深', '林深').length === 1, '重叠片段合并');
assert.ok(!assetEvidenceExcerpts(source, '怀表')[0].text.includes('第一章'), '后段资产不拿小说开篇代替上下文');

for (const [type, dimensions] of Object.entries(ASSET_PROMPT_DIMENSIONS)) {
  const keys = Object.keys(dimensions);
  const raw = { details: [{ dimension: keys[0], description: '有依据的轮廓与结构信息，保留可辨识的方向关系。', evidenceIds: ['description'] }], designs: [], unresolved: ['缺少对应材质资料'] };
  const result = normalizeAssetPromptResult(raw, type, evidence);
  assert.equal(result.details[0].label, dimensions[keys[0]]);
  assert.equal(result.warnings.length, 1);
  const proposed = { dimension: keys[1], description: '针对本资产的克制表面处理方案', reason: '在未锁定的表面维度中区分同类，保留所有已有事实' };
  assert.throws(() => normalizeAssetPromptResult({ ...raw, designs: [proposed] }, type, evidence), /未允许/);
  const allowed = normalizeAssetPromptResult({ ...raw, designs: [proposed] }, type, evidence, true);
  const strictPrompt = compileAssetPromptDraft(allowed.details);
  assert.ok(!strictPrompt.includes(proposed.description), '未选择的美术建议不进入实际提示词');
  const acceptedPrompt = compileAssetPromptDraft(allowed.details, allowed.designs);
  assert.ok(acceptedPrompt.includes('非原文事实') && acceptedPrompt.includes(proposed.description));
  assert.equal(assetPromptContent(acceptedPrompt).text.split('\n').length, acceptedPrompt.split('\n').length, '保留中文段落而非压成关键词');
  const imagePrompt = buildAssetImagePrompt(type, '测试资产', evidence[0].text, acceptedPrompt, 'sheet', { medium: 'anime', world: '', visual: '', avoid: '' });
  assert.ok(imagePrompt.includes(proposed.description) && imagePrompt.includes('非原文事实'));
  assert.throws(() => normalizeAssetPromptResult({ ...raw, details: [{ ...raw.details[0], evidenceIds: ['peer_1'] }] }, type, evidence), /不存在的依据/);
  assert.throws(() => normalizeAssetPromptResult({ ...raw, details: [{ ...raw.details[0], dimension: 'unknown' }] }, type, evidence), /不适用/);
  assert.throws(() => normalizeAssetPromptResult({ ...raw, details: [{ ...raw.details[0], description: '细节丰富' }] }, type, evidence), /空泛/);
  assert.throws(() => normalizeAssetPromptResult({ ...raw, details: [] }, type, evidence), /没有保留/);
}
console.log('asset prompt: scoped evidence, type dimensions, proposal opt-in, Chinese layout and invalid-output gates passed');
