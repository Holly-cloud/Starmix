// 拆镜域的纯文本逻辑：切块、时长修正。剧本解析见 script 域 screenplay-parse。
import { ACTION_WEIGHT, parseScreenplay, parseDialogueLine, spokenChars, SHOT_LINE_BUDGET } from '../../script/main/screenplay-parse.mjs';
export { SHOT_LINE_BUDGET, parseDialogueLine, spokenChars };
//
// 不依赖 electron 与数据库，可以直接在 node 里跑（src/features/split/test/test-split.mjs）。
//
// 两种素材走两条路：
// - 小说原文：按句子切、按 4 字/秒 估时、段数默认由估时定（可指定）。
//   4 字/秒 是朗读速度，对改编来说是偏保守的上界，所以界面写「约」。
// - 剧本稿：按场景切，段数按「台词字数 ÷ 每段台词容量」推荐（COCO-20/21，已批准）。
//   容量按段长缩放，是拍片时一段能装下的说话量，比按总字数估准。

/** 中文短剧的中值语速：对白偏快、动作描写偏慢，取 4 字/秒 */
export const CHARS_PER_SECOND = 4;

/** 台词语速：说话本身的字数/秒（COCO-21） */
export const DIALOGUE_CHARS_PER_SECOND = 4.5;

/** 每段能装的台词字数（COCO-20） */
export const DIALOGUE_CAPACITY = { 8: 29, 10: 37, 12: 44, 15: 55, 20: 73, 30: 110 };

/** 一镜台词上限：4 秒 × 4 字/秒（含呼吸），超过就要改写 */

/** 一个「句子单元」最多这么长；超过就在逗号处再切 */
const MAX_UNIT_CHARS = 80;

/** 段数上限，避免异常长文本一次生成上百段 */
const MAX_BLOCKS = 60;

/** 块内素材的最低占比：低于它就并段，免得模型无中生有 */
const MIN_FILL = 0.75;

/** 动作相对台词的折算权重：只用于配平，不参与时长 */

const HEADING = /^第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷部篇]/;
const SEPARATOR = /^(?:[-—–_*=]\s*){3,}$/;
const SENTENCE = /[^。！？!?…；;\n]+[。！？!?…；;]*/g;
const SOFT_BREAK = /[，、：,:]/;


/** 这些前缀是字段名，不是说话人 */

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

export function capacityOf(target) {
  return DIALOGUE_CAPACITY[target] ?? Math.max(1, Math.round(DIALOGUE_CAPACITY[30] * Number(target || 30) / 30));
}

/** 按台词字数推荐段数：一段装不下就再来一段（COCO-20） */
export function recommendSegments(dialogueChars, targetSeconds) {
  return Math.max(1, Math.ceil(dialogueChars / capacityOf(targetSeconds)));
}

/** 只数文字与数字：标点、空格不占说话时间 */

function previewOf(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 56 ? `${flat.slice(0, 56)}…` : flat;
}

// ------------------------------------------------------------
// 台词行识别（COCO-19 / COCO-24）
// ------------------------------------------------------------


/** 拆「角色：台词」。不是台词行返回 null */

// ------------------------------------------------------------
// 剧本稿解析
// ------------------------------------------------------------

/**
 * 解析剧本稿：场景 → 行 → 台词/动作。
 * 统计口径与可可一致：台词只数文字与数字，括号里的表演提示不算。
 */

// ------------------------------------------------------------
// 切块
// ------------------------------------------------------------

function prefixSums(units, pick) {
  const prefix = [0];
  for (const unit of units) prefix.push(prefix[prefix.length - 1] + pick(unit));
  return prefix;
}

/** 按累计权重找最接近等分的边界，保证每块至少一个单元 */
function boundariesOf(prefix, count) {
  const total = prefix[prefix.length - 1];
  const units = prefix.length - 1;
  if (count <= 1 || total <= 0) return [];
  // 一段一个单元：直接每个边界都切，避免权重相近时两个切点撞在同一个位置
  if (count >= units) return Array.from({ length: units - 1 }, (_, index) => index + 1);
  const cuts = [];
  for (let i = 1; i < count; i += 1) {
    const wanted = (total * i) / count;
    // 切点必须严格递增，并且给后面每一段留够单元。
    // 只按「离等分点最近」找会撞车：头一场特别重时，前两个目标都落在同一个
    // 场界上，后一个被跳过，最后块数比要的少（推荐 6 段、实际只切出 5 段）。
    const min = (cuts[cuts.length - 1] ?? 0) + 1;
    const max = units - (count - i);
    let best = min;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let j = min; j <= max; j += 1) {
      const diff = Math.abs(prefix[j] - wanted);
      if (diff < bestDiff - 0.001) {
        bestDiff = diff;
        best = j;
      }
    }
    cuts.push(best);
  }
  return cuts;
}

function makeBlocks(units, cuts) {
  const blocks = [];
  let start = 0;
  for (const end of [...cuts, units.length]) {
    if (end <= start) continue;
    const slice = units.slice(start, end);
    const text = slice.map((unit) => unit.text).join('\n');
    blocks.push({
      index: blocks.length + 1,
      chars: slice.reduce((sum, unit) => sum + unit.chars, 0),
      dialogueChars: slice.reduce((sum, unit) => sum + (unit.dialogueChars ?? 0), 0),
      estimateMs: slice.reduce((sum, unit) => sum + unit.ms, 0),
      preview: previewOf(text),
      text,
    });
    start = end;
  }
  return blocks;
}

// ------------------------------------------------------------
// 小说原文 → 句子单元
// ------------------------------------------------------------

function splitLong(text, out) {
  let rest = text.trim();
  while (spokenChars(rest) > MAX_UNIT_CHARS) {
    const window = rest.slice(0, MAX_UNIT_CHARS + 1);
    let cut = -1;
    for (let i = window.length - 1; i >= 20; i -= 1) {
      if (SOFT_BREAK.test(window[i])) {
        cut = i;
        break;
      }
    }
    if (cut < 0) cut = MAX_UNIT_CHARS - 1;
    out.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) out.push(rest);
}

/** 章节标题不单独成块，挂到它引出的第一句上 */
function novelUnits(script) {
  const units = [];
  let pendingHeading = '';

  const push = (text) => {
    const body = text.replace(/[ \t\u3000]+/g, ' ').trim();
    if (!body) return;
    const chars = spokenChars(body);
    if (chars === 0) return;
    units.push({
      text: body,
      chars,
      dialogueChars: 0,
      ms: Math.max(1000, Math.round((chars / CHARS_PER_SECOND) * 1000)),
    });
  };

  for (const rawLine of script.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/[ \t\u3000]+/g, ' ').trim();
    if (!line || SEPARATOR.test(line)) continue;

    if (HEADING.test(line) && line.length <= 40) {
      pendingHeading = pendingHeading ? `${pendingHeading}\n${line}` : line;
      continue;
    }

    const sentences = line.match(SENTENCE) ?? [line];
    const pieces = [];
    for (const sentence of sentences) splitLong(sentence, pieces);

    for (const piece of pieces) {
      push(pendingHeading ? `${pendingHeading}\n${piece}` : piece);
      pendingHeading = '';
    }
  }

  if (pendingHeading) {
    if (units.length) units[units.length - 1].text += `\n${pendingHeading}`;
    else push(pendingHeading);
  }

  return units;
}

/**
 * 切块（小说原文）。
 * @param {string} script
 * @param {number} targetSeconds 段长 8 / 10 / 12 / 15 / 20 / 30
 * @param {number} [segmentCount] 指定段数；不传就按估时自动定
 */
export function splitScript(script, targetSeconds = 30, segmentCount) {
  const units = novelUnits(String(script ?? ''));
  if (units.length === 0) return { blocks: [], totalMs: 0, chars: 0 };

  const totalMs = units.reduce((sum, unit) => sum + unit.ms, 0);
  const totalChars = units.reduce((sum, unit) => sum + unit.chars, 0);
  const targetMs = (TARGETS.includes(targetSeconds) ? targetSeconds : 30) * 1000;

  let count;
  if (Number.isInteger(segmentCount) && segmentCount >= 1) {
    count = Math.min(segmentCount, MAX_BLOCKS, units.length);
  } else {
    count = Math.max(1, Math.round(totalMs / targetMs));
    while (count > 1 && totalMs / count < targetMs * MIN_FILL) count -= 1;
    count = Math.min(count, MAX_BLOCKS, units.length);
  }

  const prefix = prefixSums(units, (unit) => unit.ms);
  return { blocks: makeBlocks(units, boundariesOf(prefix, count)), totalMs, chars: totalChars };
}

/**
 * 切块（剧本稿）：优先整场保留；场次不够就拆大场，多于段数就按立场配平。
 */
export function splitScreenplay(text, targetSeconds = 30, segmentCount) {
  const parsed = parseScreenplay(text);
  if (parsed.scenes.length === 0) {
    return { blocks: [], totalMs: 0, chars: 0, stats: parsed.stats };
  }

  const unitOf = (body) => {
    const inner = parseScreenplay(body);
    return {
      text: body,
      chars: inner.stats.dialogueChars + inner.stats.actionChars,
      dialogueChars: inner.stats.dialogueChars,
      ms: Math.round((inner.stats.dialogueChars / DIALOGUE_CHARS_PER_SECOND) * 1000),
      load: inner.stats.dialogueChars + inner.stats.actionChars * ACTION_WEIGHT,
    };
  };

  const withHeader = (scene) => `【场景${scene.index}】${scene.title}\n${scene.lines.join('\n')}`;
  let units = parsed.scenes.map((scene) => unitOf(withHeader(scene)));

  let count =
    Number.isInteger(segmentCount) && segmentCount >= 1
      ? Math.min(segmentCount, MAX_BLOCKS)
      : recommendSegments(parsed.stats.dialogueChars, targetSeconds);

  // 场次不够：把行数最多的场对半拆开，直到够数或没有可拆的
  let guard = 0;
  while (units.length < count && guard < 200) {
    guard += 1;
    let target = -1;
    let most = 1;
    units.forEach((unit, index) => {
      const lines = unit.text.split('\n').length;
      if (lines > most) {
        most = lines;
        target = index;
      }
    });
    if (target < 0) break;
    const lines = units[target].text.split('\n');
    const head = lines[0] && lines[0].startsWith('【场景') ? lines[0] : '';
    const body = head ? lines.slice(1) : lines;
    if (body.length < 2) break;
    const half = Math.ceil(body.length / 2);
    const tail = body.slice(half);
    units = [
      ...units.slice(0, target),
      unitOf([head, ...body.slice(0, half)].filter(Boolean).join('\n')),
      unitOf([head ? head.replace('】', '】（续）') : '', ...tail].filter(Boolean).join('\n')),
      ...units.slice(target + 1),
    ];
  }

  count = Math.min(count, units.length);
  const prefix = prefixSums(units, (unit) => unit.load || 1);
  const blocks = makeBlocks(units, boundariesOf(prefix, count));

  return {
    blocks,
    totalMs: Math.round((parsed.stats.dialogueChars / DIALOGUE_CHARS_PER_SECOND) * 1000),
    chars: parsed.stats.dialogueChars + parsed.stats.actionChars,
    stats: parsed.stats,
  };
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
