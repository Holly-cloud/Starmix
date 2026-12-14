// 拆镜多模式的单元测试：段规则解析、风格尾、模式摘要，以及内置提示词文件是否齐段。
// 不依赖 Electron 与数据库。用法：node scripts/test-modes.mjs

import { readFileSync } from 'node:fs';
import {
  DIALOGUE_LABEL,
  DIALOGUE_MODES,
  PERFORMANCE_CAPTION,
  PERFORMANCE_LABEL,
  PERFORMANCE_MODES,
  isDefaultModes,
  isDialogueMode,
  isPerformanceMode,
  modeSummary,
  parseModeSections,
  performanceTail,
  pickModeSections,
} from '../../../../src/features/storyboard/main/plan/modes.mjs';

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}\n         ${error.message}`);
  }
};
const eq = (actual, expected, message) => {
  if (actual !== expected) throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const throws = (fn, pattern, message) => {
  try {
    fn();
  } catch (error) {
    if (!String(error.message).includes(pattern)) throw new Error(`${message}：抛错信息不符，实际「${error.message}」`);
    return;
  }
  throw new Error(`${message}：本应抛错但没有`);
};

const MODES_FILE = readFileSync(new URL('../../../../src/features/storyboard/skills/shot-split/modes.md', import.meta.url), 'utf8');
const SPLIT_FILE = readFileSync(new URL('../../../../src/features/storyboard/skills/shot-split/prompt.md', import.meta.url), 'utf8');

const SAMPLE = `# 说明

这段不属于任何模式。

## performance-chibi

第一行。
第二行。

## dialogue-adapt

改成可删并。

## combat-on

按交锋写。`;

check('取值清单', () => {
  eq(PERFORMANCE_MODES.join(','), 'normal,chibi,rubberhose', '表演模式');
  eq(DIALOGUE_MODES.join(','), 'locked,adapt', '台词模式');
});

check('三套标签齐全', () => {
  for (const mode of PERFORMANCE_MODES) {
    assert(PERFORMANCE_LABEL[mode], `缺 ${mode} 的标签`);
    assert(PERFORMANCE_CAPTION[mode], `缺 ${mode} 的元信息`);
  }
  for (const mode of DIALOGUE_MODES) assert(DIALOGUE_LABEL[mode], `缺 ${mode} 的标签`);
});

check('取值校验只认清单里的值', () => {
  assert(isPerformanceMode('chibi'), 'chibi 应合法');
  assert(!isPerformanceMode('qban'), 'qban 不应合法');
  assert(!isPerformanceMode(undefined), 'undefined 不应合法');
  assert(isDialogueMode('adapt'), 'adapt 应合法');
  assert(!isDialogueMode('free'), 'free 不应合法');
});

check('解析按 ## 键名切段，一级标题被忽略', () => {
  const sections = parseModeSections(SAMPLE);
  eq(sections['performance-chibi'], '第一行。\n第二行。', '段落内容');
  eq(sections['dialogue-adapt'], '改成可删并。', '单行段落');
  assert(!('# 说明' in sections), '一级标题不应成为段');
  assert(!('说明' in sections), '说明文字不应成为段');
});

check('同名段落取第一次出现', () => {
  const sections = parseModeSections('## combat-on\nA\n\n## combat-on\nB\n');
  eq(sections['combat-on'], 'A', '第一次出现');
});

check('取缺失的段直接报错，不返回空规则', () => {
  throws(() => pickModeSections(SAMPLE, ['combat-on', 'performance-rubberhose']), 'performance-rubberhose', '缺段报错');
});

check('取到的段就是这三段，不多不少', () => {
  const picked = pickModeSections(SAMPLE, ['performance-chibi', 'dialogue-adapt']);
  eq(Object.keys(picked).sort().join(','), 'dialogue-adapt,performance-chibi', '段的键');
});

check('风格尾：正常版不加，Q版与橡皮管各有一段', () => {
  eq(performanceTail('normal'), '', '正常版');
  assert(performanceTail('chibi').includes('Q 版头面'), 'Q 版风格尾');
  assert(performanceTail('chibi').includes('身体比例、服装与材质继续遵循项目统一画风'), 'Q 版不应擅自改写项目画风');
  assert(performanceTail('rubberhose').includes('橡皮管'), '橡皮管风格尾');
  assert(performanceTail('rubberhose').includes('夸张形变'), '橡皮管要写形变');
  eq(performanceTail('不认识的模式'), '', '未知模式按正常处理');
});

check('模式摘要与默认判断', () => {
  eq(modeSummary({}), '正常 · 原词锁定', '全默认');
  eq(modeSummary({ performanceMode: 'chibi', dialogueMode: 'adapt', combat: true }), 'Q版头面 · 可删并 · 武戏', '全开');
  eq(modeSummary({ combat: 1 }), '正常 · 原词锁定 · 武戏', '只有武戏');
  assert(isDefaultModes({ performanceMode: 'normal', dialogueMode: 'locked', combat: 0 }), '默认值应判为默认');
  assert(!isDefaultModes({ performanceMode: 'rubberhose' }), '改了表演就不是默认');
});

// ---- 内置提示词文件本身 ----
check('内置模式文件包含全部六个键', () => {
  const sections = parseModeSections(MODES_FILE);
  const expected = [
    'performance-normal',
    'performance-chibi',
    'performance-rubberhose',
    'dialogue-locked',
    'dialogue-adapt',
    'combat-on',
  ];
  const missing = expected.filter((key) => !sections[key]);
  eq(missing.join(','), '', `缺少段落 ${missing.join('、')}`);
});

check('Q 版的硬时间边界仍在（4 秒 / 三段）', () => {
  const body = parseModeSections(MODES_FILE)['performance-chibi'];
  assert(body.includes('最长 4 秒'), 'Q 版应写明单次最长 4 秒');
  assert(body.includes('起势') && body.includes('爆发') && body.includes('收束'), 'Q 版应写三段');
  assert(body.includes('震惊') && body.includes('无语'), '八条常用情绪应齐全');
});

check('橡皮管的硬时间边界仍在（固定 2 秒 / 三节点）', () => {
  const body = parseModeSections(MODES_FILE)['performance-rubberhose'];
  assert(body.includes('0–0.5 秒平静'), '橡皮管应写 0–0.5 秒平静');
  assert(body.includes('1.5–2 秒定格'), '橡皮管应写 1.5–2 秒定格');
});

check('武戏五段与不补造冲突都在', () => {
  const body = parseModeSections(MODES_FILE)['combat-on'];
  for (const part of ['起态', '出手', '对手应对', '受力与命中', '下一状态']) {
    assert(body.includes(part), `武戏应写「${part}」`);
  }
  assert(body.includes('不要为了用规则硬加冲突'), '武戏应写明没有打斗不补造');
});

check('原词锁定允许整句小幅超限并按容量切到相邻多镜', () => {
  for (const id of ['shot-split', 'shot-split-h3', 'shot-split-wuxi']) {
    const file = readFileSync(new URL(`../../../../src/features/storyboard/skills/${id}/modes.md`, import.meta.url), 'utf8');
    const body = parseModeSections(file)['dialogue-locked'];
    assert(body, `${id} 缺少 dialogue-locked`);
    assert(body.includes('2 秒约 8 字') && body.includes('4 秒最多约 16 字'), `${id} 应写明每镜台词容量`);
    assert(body.includes('超出预算两三字'), `${id} 应允许整句小幅超限保留`);
    assert(body.includes('相邻的多镜'), `${id} 应允许切到相邻多镜`);
    assert(body.includes('逐字等于原台词'), `${id} 应要求连读逐字还原`);
    assert(!body.includes('两镜连读'), `${id} 不应再限定两镜`);
  }
});

check('分镜提示词留有模式占位符', () => {
  for (const key of ['{{dialogueRule}}', '{{performanceRule}}', '{{combatRule}}']) {
    assert(SPLIT_FILE.includes(key), `缺少 ${key}`);
  }
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length) {
  console.log(`失败：${failures.join('、')}`);
  process.exit(1);
}
