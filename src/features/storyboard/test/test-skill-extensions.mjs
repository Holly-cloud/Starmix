// 技能专项资料清单的解析、校验与按选择取正文。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseExtensionCatalog, pickExtensions, publicExtensions } from '../../../../src/platform/render/skill-extensions.mjs';

const catalogPath = 'src/features/storyboard/skills/shot-split-novel/extensions.json';
const catalog = parseExtensionCatalog(readFileSync(catalogPath, 'utf8'));

let checks = 0;
const ok = (name, fn) => { fn(); checks += 1; console.log('  ok   ' + name); };

ok('小说技能资料清单包含 18 题材 + 49 模块', () => {
  assert.equal(catalog.length, 67);
  assert.equal(catalog.filter((item) => item.kind === 'genre').length, 18);
  assert.equal(catalog.filter((item) => item.kind === 'module').length, 49);
  assert.equal(catalog.find((item) => item.id === 'model-beat').parentId, 'hero-moment');
});

ok('界面元数据不带正文', () => {
  const options = publicExtensions(catalog);
  assert.equal(options.length, 67);
  assert.ok(options.every((item) => !('body' in item)));
  assert.ok(options.some((item) => item.kind === 'genre' && item.group === '题材'));
});

ok('按选择取正文，并自动补父模块', () => {
  const picked = pickExtensions(catalog, { genre: 'modern-romance', modules: ['model-beat'] });
  assert.equal(picked.genre, 'modern-romance');
  assert.deepEqual(picked.modules, ['model-beat']);
  assert.deepEqual(new Set(picked.effectiveModules), new Set(['model-beat', 'hero-moment']));
  assert.ok(picked.text.includes('现代甜宠'));
  assert.ok(picked.text.includes('人物高光'));
  assert.ok(picked.text.includes('## 表现模块：'));
});

ok('不选就不加载', () => {
  const picked = pickExtensions(catalog, {});
  assert.equal(picked.text, '');
  assert.deepEqual(picked.modules, []);
  assert.equal(picked.genre, null);
});

ok('未知题材与模块在入口拒绝', () => {
  assert.throws(() => pickExtensions(catalog, { genre: 'missing' }), /未知的题材/);
  assert.throws(() => pickExtensions(catalog, { modules: ['missing'] }), /未知的表现模块/);
});

ok('坏清单在加载期被拦住', () => {
  assert.throws(() => parseExtensionCatalog('{'), /不是合法 JSON/);
  assert.throws(() => parseExtensionCatalog(JSON.stringify({ extensions: [{ id: 'a', label: 'A', kind: 'bad', body: 'x' }] })), /kind 不合法/);
  assert.throws(
    () => parseExtensionCatalog(JSON.stringify({ extensions: [
      { id: 'a', label: 'A', kind: 'genre', body: 'x' },
      { id: 'a', label: 'A2', kind: 'genre', body: 'y' },
    ] })),
    /重复/,
  );
  assert.throws(
    () => parseExtensionCatalog(JSON.stringify({ extensions: [
      { id: 'child', label: 'Child', kind: 'module', parentId: 'missing', body: 'x' },
    ] })),
    /parentId 不存在/,
  );
});

console.log(`技能专项资料验证：${checks} 项通过。`);
