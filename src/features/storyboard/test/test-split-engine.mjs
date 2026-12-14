// 拆镜引擎与小说统计的纯逻辑回归；不启动 Electron、不访问数据库。
import assert from 'node:assert/strict';
import { engineAllowsCombat, getSplitEngine, resolveEngineSkillTask, SPLIT_ENGINES, splitEngines } from '../main/plan/engines.mjs';
import { ANALYSIS_SYSTEM, NOVEL_ANALYSIS_SYSTEM, planningSystemFor } from '../main/plan/engine-prompts.mjs';
import { novelStats } from '../main/source/novel-stats.mjs';
import { expectedShots } from '../main/generate/split.mjs';

let checks = 0;
const ok = (name, fn) => { fn(); checks += 1; console.log('  ok   ' + name); };

ok('只注册剧本与小说两个引擎', () => {
  assert.deepEqual(SPLIT_ENGINES.map((engine) => engine.id), ['classic', 'novel']);
  assert.equal(getSplitEngine('classic').sourceField, 'screenplay_text');
  assert.equal(getSplitEngine('novel').sourceField, 'script_text');
  assert.ok(!('extensions' in splitEngines()[0]), '注册表不能把整包资料带进引擎定义');
});

ok('小说引擎只开放 15 / 20 / 30 秒且不含武戏', () => {
  assert.deepEqual(getSplitEngine('novel').targets, [15, 20, 30]);
  assert.equal(getSplitEngine('novel').allowsCombat, false);
  assert.equal(engineAllowsCombat('novel'), false);
  assert.throws(() => assertTarget('novel', 12), /只支持/);
});

ok('剧本引擎保留全部段长与武戏能力', () => {
  assert.deepEqual(getSplitEngine('classic').targets, [8, 10, 12, 15, 20, 30]);
  assert.equal(engineAllowsCombat('classic'), true);
});

ok('技能槽位按引擎切换', () => {
  assert.equal(resolveEngineSkillTask('classic'), 'shot-split');
  assert.equal(resolveEngineSkillTask('novel'), 'shot-split-novel');
});

ok('15 / 20 / 30 秒的镜数与现有交付约束一致', () => {
  assert.equal(expectedShots(15), 5);
  assert.equal(expectedShots(20), 7);
  assert.equal(expectedShots(30), 10);
});

ok('小说统计只数引号对白与章节标题', () => {
  const stats = novelStats('第1章 重逢\n雨夜里，林深站在门口。\n“你回来了。”她说。\n林深没有回答。');
  assert.equal(stats.source, 'novel');
  assert.equal(stats.chapters, 1);
  assert.equal(stats.dialogueChars, 5);
  assert.ok(stats.narrationChars > 0);
  assert.equal(stats.longLines, 0);
});

ok('小说规划提示词不沿用剧本口径，经典提示词保持原样', () => {
  assert.ok(ANALYSIS_SYSTEM.includes('剧本事实规划员'));
  assert.ok(NOVEL_ANALYSIS_SYSTEM.includes('小说事实规划员'));
  assert.ok(!NOVEL_ANALYSIS_SYSTEM.includes('剧本稿'));
  assert.equal(planningSystemFor('classic'), ANALYSIS_SYSTEM);
  assert.equal(planningSystemFor('novel'), NOVEL_ANALYSIS_SYSTEM);
});

function assertTarget(engine, target) {
  const def = getSplitEngine(engine);
  if (!def.targets.includes(target)) throw new Error(`${def.label}只支持 ${def.targets.join(' / ')} 秒段长`);
  return def;
}

console.log(`拆镜引擎纯逻辑验证：${checks} 项通过。`);
