// 拆镜共用的镜头约束与输出归一化；正式分段见 story-grouping。
export { SHOT_LINE_BUDGET, parseDialogueLine, spokenChars } from '../../../writing/screenplay/main/screenplay-parse.mjs';

/** 台词语速：说话本身的字数/秒。 */
export const DIALOGUE_CHARS_PER_SECOND = 4.5;

export const TARGETS = [8, 10, 12, 15, 20, 30];

/**
 * 单镜「机位 / 运动」的字数上限。
 *
 * 拆镜（split）与保存（shots）必须用同一个值。原来两处各写一个数（120 / 60），
 * 拆的时候收下、保存的时候拦下，用户只会看到一句「机位 / 运动太长了」。
 * 160 是给 H3 留的：它要求把运镜写成「运动类型 + 幅度 + 速度」的整句英文，
 * 一句常在 80–110 字符，60 根本装不下。
 */
export const CAMERA_MAX = 160;
/** 单镜光线与情绪字段上限；两者是提示词约束，不承载长篇动作描述。 */
export const SHOT_LIGHTING_MAX = 300;
export const SHOT_MOOD_MAX = 200;

export function expectedShots(target) {
  const seconds = TARGETS.includes(target) ? target : 30;
  return Math.max(
    Math.ceil(seconds / 4),
    Math.min(Math.floor(seconds / 2), Math.round(seconds / 3)),
  );
}

/**
 * 把模型给的镜头时长修正成「总和 = 段长，且每个都在 2–4 秒、以 0.5 秒为步进」。
 * 修正策略：逐个把偏离均值最远的镜头往均值方向挪 0.5 秒。
 * 修不出来（镜数与段长不匹配）时返回 null，由调用方标成问题段。
 */
export function fitDurations(values, targetSeconds) {
  const target = targetSeconds * 1000;
  if (!Array.isArray(values) || values.length === 0) return null;

  const shots = values.map((value) => {
    const ms = Math.round(Number(value) / 500) * 500;
    return Math.min(4000, Math.max(2000, Number.isFinite(ms) && ms > 0 ? ms : 3000));
  });

  if (shots.length * 2000 > target || shots.length * 4000 < target) return null;

  let sum = shots.reduce((total, ms) => total + ms, 0);
  let guard = 0;
  while (sum !== target && guard < 400) {
    guard += 1;
    const dir = target > sum ? 500 : -500;
    const mean = target / shots.length;

    let best = -1;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < shots.length; i += 1) {
      const next = shots[i] + dir;
      if (next < 2000 || next > 4000) continue;
      const score = dir > 0 ? mean - shots[i] : shots[i] - mean;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) return null;

    shots[best] += dir;
    sum += dir;
  }

  return sum === target ? shots : null;
}

/** 模型可能写 3000、"3s"、"3000ms"；统一成毫秒，认不出来返回 null */
export function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value <= 10 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value !== 'string') return null;
  const match = value.match(/(\d+(?:\.\d+)?)\s*(ms|毫秒|s|秒)?/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  const unit = (match[2] ?? '').toLowerCase();
  if (unit === 'ms' || unit === '毫秒') return Math.round(amount);
  if (unit === 's' || unit === '秒') return Math.round(amount * 1000);
  return amount <= 10 ? Math.round(amount * 1000) : Math.round(amount);
}

/**
 * 用户在准备页写的「系统提示词」：拼在基础系统提示之前。
 *
 * 只做拼接，不改写用户的话——改一句，用户的原意就可能变。
 * 标记里写明优先级，是因为后面的 shot-split.md 和模式规则会给出具体写法，
 * 用户临时加的约束（比如「全部固定机位」）必须压得住它们。
 *
 * @param {string} base
 * @param {string | null | undefined} extra
 * @returns {string}
 */
export function composeSplitSystem(base, extra) {
  const text = String(extra ?? '').trim();
  if (!text) return base;
  return ['【用户追加的要求｜最高优先级：与后面所有分镜规则冲突时，按这里执行】', text, '', base].join('\n');
}

/** 单镜最多关联几个资产：再多就不是短剧一个镜头能交代的 */
export const MAX_CAST_PER_SHOT = 6;
/** 一段最多提示几个缺失资产：全列出来会盖住分镜表本身 */
export const MAX_MISSING_PER_SEGMENT = 12;
/** 资产名长度上限，与 assets.name 的合理长度对齐 */
const MAX_NAME_CHARS = 30;

/**
 * 把模型给的「这一镜有谁」收敛成两份名单。
 *
 * cast      —— 库里确实存在的资产名，原样保留，落库时按这个名字精确绑定
 * unknown   —— 模型想用但库里没有的名字，只提示补建，不进 cast
 *
 * 为什么必须逐字匹配：绑定是按 assets.name 精确查找的。模型写「男主」「林深老师」，
 * 差一个字就查不到行，那一镜就绑不上造型，画面里的人没有长相依据。
 * 与其事后让人去猜它指谁，不如在这里就分开——能绑的绑，不能绑的说清楚缺谁。
 *
 * @param {unknown} raw
 * @param {Iterable<string> | null | undefined} allowed
 * @returns {{ cast: string[], unknown: string[] }}
 */
export function normalizeCast(raw, allowed) {
  const allowedSet = allowed instanceof Set ? allowed : new Set(Array.isArray(allowed) ? allowed : []);
  const cast = [];
  const unknown = [];
  const seen = new Set();

  for (const item of Array.isArray(raw) ? raw : []) {
    const name = typeof item === 'string' ? item.trim() : '';
    if (!name || name.length > MAX_NAME_CHARS) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    if (allowedSet.has(name)) {
      if (cast.length < MAX_CAST_PER_SHOT) cast.push(name);
    } else if (unknown.length < MAX_MISSING_PER_SEGMENT) {
      unknown.push(name);
    }
  }

  return { cast, unknown };
}

/**
 * 一段草稿能不能落库：生成没报错、格式没坏、检查没有 must 级问题。
 * 后台自动写入与确认页的「可保存段数」必须用同一把尺子。
 *
 * @param {{ problem?: string | null, issues?: Array<{ level: string }> }} draft
 * @returns {boolean}
 */
export function isDraftWritable(draft) {
  if (!draft || draft.problem) return false;
  return !(draft.issues ?? []).some((issue) => issue && issue.level === 'must');
}

/**
 * 段级缺失名单：模型自己声明的 missing，加上白名单拦下来的名字，合并去重。
 * 前者是「剧本要用、库里没有」，后者是「模型写错了名字」，对人都是一件事：去补建。
 *
 * @param {unknown} explicit
 * @param {unknown} unknown
 * @returns {string[]}
 */
export function mergeMissing(explicit, unknown) {
  const out = [];
  const seen = new Set();

  for (const item of [
    ...(Array.isArray(explicit) ? explicit : []),
    ...(Array.isArray(unknown) ? unknown : []),
  ]) {
    const name = typeof item === 'string' ? item.trim() : '';
    if (!name || name.length > MAX_NAME_CHARS) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    if (out.length < MAX_MISSING_PER_SEGMENT) out.push(name);
  }

  return out;
}
