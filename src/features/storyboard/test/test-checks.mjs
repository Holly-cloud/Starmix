#!/usr/bin/env node
// 检查器与武戏技能的自检（COCO-38 / 40）。
//
// 用真实技能文件跑，不用假规则：技能改坏了，这里会先红。
// 三类：
//   1. 字段类检查器（镜数 / 时长和 / cast 白名单 / 景别）
//   2. 文本类检查器（代词 / 方位 / 禁用说法 / 字数 / 音效）
//   3. 技能文件本身（JSON 合法、变量声明与提示词一致、必需段落齐）

import { readFileSync, existsSync } from 'node:fs';
import { runChecks, KNOWN_CHECKS } from '../../../../src/features/storyboard/main/check/validate.mjs';

const ROOT = new URL('../../../../', import.meta.url);
const SKILL = new URL('src/features/storyboard/skills/shot-split-wuxi/', ROOT);

let pass = 0;
const failures = [];

function ok(name, condition, detail) {
  if (condition) {
    pass += 1;
  } else {
    failures.push(detail ? `${name} —— ${detail}` : name);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// ---------------------------------------------------------------- 1. 字段类

const rules = readJson(new URL('checks.json', SKILL)).checks;
const context = {
  expectedShots: 3,
  targetMs: 9000,
  assetNames: ['林深', '旧仓库'],
  shotSizes: ['远景', '全景', '中景', '近景', '特写', '大特写', '超远景'],
};

function shot(over) {
  return {
    seq: over.seq ?? 1,
    durationMs: 3000,
    shotSize: '中景',
    camera: '林深侧后方，狱警甲扑上来的冲量把镜头撞得向侧后一退，停在能同时看清两人脚步的位置',
    action:
      '「铁门震响」狱警甲从正面扑上来，双手抓向林深的衣领；林深侧身让开半步，右肘顺势顶上狱警甲的肋下；狱警甲闷哼一声弯下腰，撞得铁门震响，门缝里的锈屑簌簌落下。',
    dialogue: null,
    sfx: '铁门被撞的闷响 → 衣料摩擦的撕响',
    cast: ['林深'],
    ...over,
  };
}

const clean = { title: '铁门前的两个人', shots: [shot({ seq: 1 }), shot({ seq: 2 }), shot({ seq: 3 })] };
ok('干净稿没有 must 问题', runChecks(rules, clean, context).every((item) => item.level !== 'must'));

const wrongCount = { title: '少一镜', shots: [shot({ seq: 1 }), shot({ seq: 2 })] };
ok(
  '少一镜被拦',
  runChecks(rules, wrongCount, context).some((item) => item.rule === 'arrayLengthEq' && item.level === 'must'),
);

const wrongSum = { title: '时长不够', shots: [shot({ seq: 1 }), shot({ seq: 2 }), shot({ seq: 3, durationMs: 2000 })] };
ok(
  '时长和对不上被拦',
  runChecks(rules, wrongSum, context).some((item) => item.rule === 'sumEq' && item.level === 'must'),
);

const badCast = { ...clean, shots: [shot({ seq: 1, cast: ['林深', '男主'] }), shot({ seq: 2 }), shot({ seq: 3 })] };
const castHit = runChecks(rules, badCast, context);
ok('写错资产名被拦', castHit.some((item) => item.rule === 'subsetOf' && item.level === 'must'));
ok('问题落在第 1 镜', castHit.some((item) => item.shotSeq === 1 && item.rule === 'subsetOf'));

const badSize = { ...clean, shots: [shot({ seq: 1, shotSize: '大远景' }), shot({ seq: 2 }), shot({ seq: 3 })] };
ok(
  '景别越界只提醒不拦',
  runChecks(rules, badSize, context).some((item) => item.rule === 'eachIn' && item.level === 'warn'),
);

// ---------------------------------------------------------------- 2. 文本类

const withPronoun = { ...clean, shots: [shot({ seq: 1, action: '林深侧身让开半步，他右肘顶上去，撞得铁门震响，锈屑簌簌落下，对面那人弯下腰。' }), shot({ seq: 2 }), shot({ seq: 3 })] };
const pronounHit = runChecks(rules, withPronoun, context).filter((item) => item.rule === 'noPronoun');
ok('抓到叙述里的代词', pronounHit.length === 1);
ok('代词问题指向第 1 镜', pronounHit[0]?.shotSeq === 1);

const quoted = { ...clean, shots: [shot({ seq: 1, action: '林深低声说：“他们都是冲我来的。”说完侧身让开半步，撞得铁门震响，锈屑簌簌落下。' }), shot({ seq: 2 }), shot({ seq: 3 })] };
ok(
  '引号里的「他们」不算代词',
  runChecks(rules, quoted, context).every((item) => item.rule !== 'noPronoun'),
);

const noSide = { ...clean, shots: [shot({ seq: 1, camera: '缓推' }), shot({ seq: 2 }), shot({ seq: 3 })] };
const sideHit = runChecks(rules, noSide, context);
ok('机位没写方位会提醒', sideHit.some((item) => item.rule === 'cameraSide' && item.shotSeq === 1));
ok('机位提醒不是 must', sideHit.filter((item) => item.rule === 'cameraSide').every((item) => item.level === 'warn'));

const banned = { ...clean, shots: [shot({ seq: 1, action: '林深一刀斩出，一道刃线扫出去，把对面的人逼退，铁门被撞得震响，锈屑簌簌落下。' }), shot({ seq: 2 }), shot({ seq: 3 })] };
ok(
  '抓到线式写法「刃线」',
  runChecks(rules, banned, context).some((item) => item.rule === 'noPhrases'),
);

const negated = { ...clean, shots: [shot({ seq: 1, action: '林深一刀斩出，不是一道刃线，是一蓬炸开的火星，把对面的人逼退，铁门被撞得震响。' }), shot({ seq: 2 }), shot({ seq: 3 })] };
ok(
  '否定句里的禁用词被放过',
  runChecks(rules, negated, context).every((item) => item.rule !== 'noPhrases'),
);

const shortAction = { ...clean, shots: [shot({ seq: 1, action: '林深出手。' }), shot({ seq: 2 }), shot({ seq: 3 })] };
ok(
  '动作太短会提醒',
  runChecks(rules, shortAction, context).some((item) => item.rule === 'charRange'),
);

const noSfx = { ...clean, shots: [shot({ seq: 1, sfx: null }), shot({ seq: 2, sfx: null }), shot({ seq: 3, sfx: null })] };
const sfxHit = runChecks(rules, noSfx, context).filter((item) => item.rule === 'sfxShape');
ok('整段没音效只报一条', sfxHit.length === 1);
ok('整段没音效是段级问题', sfxHit[0]?.shotSeq === null);

// ---------------------------------------------------------------- 3. 技能文件

const skillFiles = ['skill.json', 'system.md', 'prompt.md', 'modes.md', 'contract.json', 'checks.json'];
for (const name of skillFiles) {
  ok(`武戏技能有 ${name}`, existsSync(new URL(name, SKILL)));
}

const manifest = readJson(new URL('skill.json', SKILL));
ok('武戏技能挂在 shot-split 槽位', manifest.task === 'shot-split');
ok('武戏技能声明 provides: combat', manifest.provides.includes('combat'));
ok('武戏技能可切换（id 与目录一致）', manifest.id === 'shot-split-wuxi');

const prompt = readFileSync(new URL('prompt.md', SKILL), 'utf8');
const used = new Set([...prompt.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]));
const declared = new Set(manifest.vars);
const undeclared = [...used].filter((key) => !declared.has(key));
const unused = [...declared].filter((key) => !used.has(key));
ok('提示词用的变量都声明了', undeclared.length === 0, `未声明：${undeclared.join('、')}`);
ok('声明的变量都用上了', unused.length === 0, `没用到：${unused.join('、')}`);

const modes = readFileSync(new URL('modes.md', SKILL), 'utf8');
const keys = new Set([...modes.matchAll(/^## (\S+)$/gm)].map((m) => m[1]));
const missingSections = manifest.requiredSections.filter((key) => !keys.has(key));
ok('段落库段落齐', missingSections.length === 0, `缺：${missingSections.join('、')}`);

const contract = readJson(new URL('contract.json', SKILL));
ok('契约要求 shots', contract.required?.includes('shots'));
ok('契约允许 combatBible', Boolean(contract.properties?.combatBible));
ok(
  '契约放宽了 action 长度',
  contract.properties.shots.items.properties.action.maxLength >= 600,
);

for (const rule of rules) {
  ok(`检查器 ${rule.type} 在可用清单里`, KNOWN_CHECKS.has(rule.type));
}
ok('武戏技能带文本检查器', rules.some((rule) => rule.type === 'noPronoun' && rule.type));
ok('武戏技能禁用了「一线」', rules.some((rule) => (rule.phrases ?? []).includes('一线')));

// ---------------------------------------------------------------- 结果

if (failures.length) {
  console.error(`检查器自检 ${pass} 项通过，${failures.length} 项失败：`);
  for (const item of failures) console.error(`  ✗ ${item}`);
  process.exit(1);
}
console.log(`检查器自检 ${pass} 项全部通过。`);
