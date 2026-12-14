// 拆镜引擎注册表。
//
// 一个引擎 = 一种「从哪种原文出发、按哪套规划提示词、用哪个技能槽位、允许哪些段长」的组合。
// 首版只有两条：剧本引擎（现有链路）与小说引擎（直接读小说原文，复用 JSON 产线）。
// 引擎只描述差异，真正的规划与生成实现仍留在 split-plan / generate。

export const DEFAULT_SPLIT_ENGINE = 'classic';

export const SPLIT_ENGINES = [
  {
    id: 'classic',
    label: '剧本引擎',
    sourceKind: 'screenplay',
    sourceField: 'screenplay_text',
    targets: [8, 10, 12, 15, 20, 30],
    skillTask: 'shot-split',
    allowsCombat: true,
    shotPacing: 'classic',
  },
  {
    id: 'novel',
    label: '小说引擎',
    sourceKind: 'novel',
    sourceField: 'script_text',
    targets: [15, 20, 30],
    skillTask: 'shot-split-novel',
    allowsCombat: false,
    shotPacing: 'classic',
  },
];

/** 给界面列引擎用；返回副本，避免调用方改到注册表 */
export function splitEngines() {
  return SPLIT_ENGINES.map((engine) => ({ ...engine, targets: [...engine.targets] }));
}

export function getSplitEngine(id) {
  const engine = SPLIT_ENGINES.find((item) => item.id === id);
  if (!engine) throw new Error('未知的拆镜引擎');
  return engine;
}

/** 段长必须在该引擎的白名单里；不做「自动换档」，由界面先纠正 */
export function assertSplitTarget(id, target) {
  const engine = getSplitEngine(id);
  if (!engine.targets.includes(Number(target))) {
    throw new Error(`${engine.label}只支持 ${engine.targets.join(' / ')} 秒段长`);
  }
  return engine;
}

export function resolveEngineSkillTask(id) {
  return getSplitEngine(id).skillTask;
}

export function engineAllowsCombat(id) {
  return getSplitEngine(id).allowsCombat;
}
