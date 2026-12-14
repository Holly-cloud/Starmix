// 资产域边界检查：提取子域与生成子域不得互相 import；
// 域外不得 import 资产域的 main/ 深路径，只能经 asset/index.ts、contract.ts
// 或公开的 renderer 组件。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSET = path.join(ROOT, 'src', 'features', 'assets');
const EXTRACT = path.join(ASSET, 'extract');
const GENERATE = path.join(ASSET, 'generate');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) return walk(full);
    return /\.(ts|tsx|mjs|d\.mts)$/.test(name) ? [full] : [];
  });
}

function relative(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

const failures = [];

function assertNoImport(files, forbidden, label) {
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of forbidden) {
      if (pattern.test(text)) {
        failures.push(`${relative(file)} 违反边界：${label}（${pattern}）`);
      }
    }
  }
}

assertNoImport(walk(EXTRACT), [/['"][^'"]*\/generate(?:\/|['"])/, /features\/asset\/generate/], '提取子域不得依赖生成子域');
assertNoImport(walk(GENERATE), [/['"][^'"]*\/extract(?:\/|['"])/, /features\/asset\/extract/], '生成子域不得依赖提取子域');

const outside = [
  path.join(ROOT, 'src', 'platform'),
  path.join(ROOT, 'src', 'features', 'storyboard'),
  path.join(ROOT, 'src', 'features', 'film'),
  path.join(ROOT, 'src', 'features', 'writing', 'project'),
  path.join(ROOT, 'src', 'features', 'writing', 'screenplay'),
].flatMap(walk);

const deepAsset = /features\/assets\/(?:extract|generate|main)\//;
const allowedPublicAsset = /features\/assets\/(?:contract|renderer\/AssetBindDialog)(?:['"]|$)/;
for (const file of outside) {
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(/from\s+['"]([^'"]*features\/asset[^'"]*)['"]/g)) {
    const spec = match[1];
    if (deepAsset.test(spec) && !allowedPublicAsset.test(spec)) {
      failures.push(`${relative(file)} 违反边界：域外只能经 asset 门面或公开契约（${spec}）`);
    }
  }
}

if (failures.length) {
  console.error(`资产域边界检查失败：\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('资产域边界检查通过：两个子域互不依赖，域外只经门面/契约。');
