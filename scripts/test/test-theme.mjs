// 双主题回归：token 合同 + 硬编码色扫描。
//
// 两件事必须在 npm test 里守住：
// 1. 浅色与深色定义同一套主题色 token；新增界面只引用 token 就能拿到两套主题。
// 2. 组件样式里不再出现绕过 token 的十六进制 / rgba 色值。
//
// 画布 JS 调色板与窗口底色是两处必要的例外，在 allowlist 里写明原因。

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let checks = 0;
const ok = (name, fn) => {
  fn();
  checks += 1;
  console.log('  ok   ' + name);
};

const themePath = path.join(root, 'src/renderer/src/theme.css');
const themeCss = readFileSync(themePath, 'utf8');

/** 只随主题变化的 token；浅色与深色必须一一对应 */
const SHARED_TOKENS = new Set([
  '--dur-instant',
  '--dur-quick',
  '--dur-base',
  '--dur-morph',
  '--dur-morph-out',
  '--ease-standard',
  '--ease-fluid',
  '--ease-exit',
  '--font-sans',
  '--font-mono',
  '--radius',
  '--accent-soft',
  '--ok-soft',
  '--warn-soft',
  '--danger-soft',
  '--paper',
  '--surface',
  '--surface-2',
  '--accent-ink',
  '--glass-border',
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--surface-hover-foreground',
  '--destructive',
  '--destructive-foreground',
  '--border',
  '--input',
  '--ring',
  '--chart-1',
  '--chart-2',
  '--chart-3',
  '--chart-4',
  '--chart-5',
  '--sidebar',
  '--sidebar-foreground',
  '--sidebar-primary',
  '--sidebar-primary-foreground',
  '--sidebar-surface-hover',
  '--sidebar-surface-hover-foreground',
  '--sidebar-border',
  '--sidebar-ring',
]);

/** 两套主题都必须存在的核心 token（防止两边一起被删掉） */
const CORE_TOKENS = [
  '--bg-sunken',
  '--bg-base',
  '--bg-raised',
  '--bg-overlay',
  '--bg-elevated',
  '--scrim',
  '--ink',
  '--ink-2',
  '--ink-3',
  '--line',
  '--line-strong',
  '--accent',
  '--accent-strong',
  '--on-accent',
  '--ok',
  '--warn',
  '--danger',
  '--shadow-1',
  '--shadow-2',
  '--shadow-3',
  '--shadow-4',
  '--sheen',
  '--media-scrim',
  '--kind-image',
  '--kind-video',
  '--kind-asset-image',
  '--kind-local-image',
  '--surface-hover',
];

function blockOf(source, start) {
  const open = source.indexOf('{', start);
  if (open < 0) throw new Error('找不到 token 块的起始花括号');
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error('token 块没有闭合');
}

function namesOf(block) {
  return new Set([...block.matchAll(/--[a-z0-9-]+(?=\s*:)/g)].map((hit) => hit[0]));
}

const lightStart = themeCss.indexOf(':root');
const darkAt = themeCss.search(/@media \(prefers-color-scheme: dark\)/);
if (darkAt < 0) throw new Error('theme.css 里没有深色媒体查询');

const lightBlock = blockOf(themeCss, lightStart);
const darkBlock = blockOf(themeCss, darkAt);
const lightTokens = namesOf(lightBlock);
const darkTokens = namesOf(darkBlock);
const themeTokens = new Set([...lightTokens].filter((name) => !SHARED_TOKENS.has(name)));

ok('浅色与深色定义同一套主题 token', () => {
  assert.deepEqual([...darkTokens].sort(), [...themeTokens].sort(), '主题 token 只写在了一套里');
});

ok('两套主题都包含核心 token', () => {
  const missingLight = CORE_TOKENS.filter((name) => !lightTokens.has(name));
  const missingDark = CORE_TOKENS.filter((name) => !darkTokens.has(name));
  assert.deepEqual(missingLight, [], '浅色缺少核心 token');
  assert.deepEqual(missingDark, [], '深色缺少核心 token');
});

ok('共享 token 都已定义', () => {
  const missing = [...SHARED_TOKENS].filter((name) => !lightTokens.has(name));
  assert.deepEqual(missing, [], '浅色块缺少共享 token');
});

ok('color-scheme 跟随主题块', () => {
  assert.match(lightBlock, /color-scheme:\s*light/, '浅色块必须是 color-scheme: light');
  assert.match(darkBlock, /color-scheme:\s*dark/, '深色块必须是 color-scheme: dark');
});

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(path.join(root, 'src'));
const colorPattern = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;

ok('CSS 里没有绕过 token 的色值（theme.css 与遮罩除外）', () => {
  const hits = [];
  for (const file of files) {
    if (!file.endsWith('.css') || file === themePath) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      // mask 里的 #000 是遮罩亮度，不参与主题
      if (/mask/i.test(line)) return;
      if (colorPattern.test(line)) hits.push(`${path.relative(root, file)}:${index + 1}  ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], '这些样式应改为引用 theme.css 的 token');
});

ok('TS/TSX 里没有绕过调色板的十六进制色值', () => {
  const allowed = new Set([
    path.join(root, 'src/platform/core/theme.ts'),
    path.join(root, 'src/features/creation-canvas/renderer/theme-colors.ts'),
  ]);
  const hits = [];
  for (const file of files) {
    if (!/\.(ts|tsx)$/.test(file) || allowed.has(file)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      // 只认引号里的颜色字面量，避免把 HTML 实体（&#160;）当成色值
      if (/['"`]#[0-9a-fA-F]{3,8}\b/.test(line)) hits.push(`${path.relative(root, file)}:${index + 1}  ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], '画布颜色放 theme-colors.ts，其余界面只引用 token');
});

console.log(`主题回归：${checks} 项通过`);
