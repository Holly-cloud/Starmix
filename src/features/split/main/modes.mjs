// 拆镜的多模式取值与提示词拼装（COCO-30 / 31 / 32，已批准 2026-11-02）。
//
// 三件事放在这里，保证主进程、界面、测试读的是同一份：
// 1. 三个维度的合法取值；
// 2. 模式规则的段落解析（规则正文在 skills/shot-split/modes.md，可改）；
// 3. 表演风格尾（拼在视频提示词最后一行，画页要用）。
//
// 素材维度（自动 / 强制剧本稿 / 强制原文）没有做（COCO-33 否决），这里也就没有 sourceMode。

export const PERFORMANCE_MODES = ['normal', 'chibi', 'rubberhose'];
export const DIALOGUE_MODES = ['locked', 'adapt'];

export const PERFORMANCE_LABEL = {
  normal: '正常',
  chibi: 'Q版头面',
  rubberhose: '橡皮管',
};

/** 界面上的一行元信息：说清这种模式的硬时间边界，不是解释它是什么 */
export const PERFORMANCE_CAPTION = {
  normal: '自然表演',
  chibi: '头面三段 · 单次 ≤4 秒',
  rubberhose: '形变两段 · 固定 2 秒',
};

export const DIALOGUE_LABEL = {
  locked: '原词锁定',
  adapt: '可删并',
};

export function isPerformanceMode(value) {
  return PERFORMANCE_MODES.includes(value);
}

export function isDialogueMode(value) {
  return DIALOGUE_MODES.includes(value);
}

/**
 * 按 `## 键名` 切段。键名只认小写字母、数字与连字符，避免把正文里的标题误当键。
 * 同名段落取第一次出现的那个。
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseModeSections(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  const sections = {};
  let key = null;
  let body = [];

  const flush = () => {
    if (!key) return;
    const value = body.join('\n').trim();
    if (!(key in sections)) sections[key] = value;
    key = null;
    body = [];
  };

  for (const line of source.split('\n')) {
    const heading = line.match(/^##\s+([a-z][a-z0-9-]*)\s*$/);
    if (heading) {
      flush();
      key = heading[1];
      continue;
    }
    // 一级标题是文件说明，不属于任何模式段
    if (/^#\s+/.test(line)) {
      flush();
      continue;
    }
    if (key) body.push(line);
  }
  flush();
  return sections;
}

/**
 * 取指定几段规则。缺段直接报错，不要悄悄发一份没有规则的提示词——
 * 那种提示词模型照样会返回分镜，但风格与台词约束全丢了，事后无从发现。
 * @param {string} text
 * @param {string[]} keys
 * @returns {Record<string, string>}
 */
export function pickModeSections(text, keys) {
  const sections = parseModeSections(text);
  const missing = keys.filter((key) => !sections[key]);
  if (missing.length > 0) throw new Error(`缺少段落：${missing.join('、')}`);
  return keys.reduce((picked, key) => {
    picked[key] = sections[key];
    return picked;
  }, {});
}

/**
 * 视频提示词的风格尾。拼在最后一行：画页生成与提示词预览共用。
 * 正常版不加任何东西；视觉媒介由项目统一画风决定。
 * @param {string} mode
 * @returns {string}
 */
export function performanceTail(mode) {
  if (mode === 'chibi') {
    return '【表演风格】Q 版头面：情绪只走脸——眉毛、眼睛、嘴形、脸颊符号、汗滴；身体比例、服装与材质继续遵循项目统一画风，不切换成另一种视觉媒介。';
  }
  if (mode === 'rubberhose') {
    return '【表演风格】橡皮管：在项目统一画风基础上，四肢与五官允许夸张形变（拉长、压扁、弹回）；只在动作节点变形，平时回到该画风的正常比例。';
  }
  return '';
}

/**
 * 段落上的一句话模式摘要，给分镜页与导出用。
 * @param {{ performanceMode?: string, dialogueMode?: string, combat?: boolean | number }} input
 */
export function modeSummary(input) {
  const performance = PERFORMANCE_LABEL[input?.performanceMode] ?? PERFORMANCE_LABEL.normal;
  const dialogue = DIALOGUE_LABEL[input?.dialogueMode] ?? DIALOGUE_LABEL.locked;
  const parts = [performance, dialogue];
  if (Number(input?.combat) === 1 || input?.combat === true) parts.push('武戏');
  return parts.join(' · ');
}

/** 三个维度全是默认值：导出这类地方可以省略，不刷屏 */
export function isDefaultModes(input) {
  return (
    (input?.performanceMode ?? 'normal') === 'normal' &&
    (input?.dialogueMode ?? 'locked') === 'locked' &&
    !(Number(input?.combat) === 1 || input?.combat === true)
  );
}
