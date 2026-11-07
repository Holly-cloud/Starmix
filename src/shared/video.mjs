// 「画」的纯文本部分：模型档位判断、画幅映射、整段提示词拼装。
// 不依赖 Electron 与数据库，node scripts/test-video.mjs 可以直接测。

import { performanceTail } from './modes.mjs';

/**
 * 各家视频模型的单次时长上限与分辨率叫法不一样，这里只登记「确定知道的」。
 * 不知道的模型按 10 秒保守处理，用户可以在服务设置里用「单次最长秒数」覆盖。
 * ratioMode：minimax 只认 landscape / portrait，其余厂商认 16:9 这种比例串。
 */
const CAPS = [
  { match: /minimax/i, maxSeconds: 15, resolution: '768p', ratioMode: 'word' },
  { match: /wan[-_.]?3/i, maxSeconds: 30, resolution: '720p', ratioMode: 'ratio' },
  { match: /agnes/i, maxSeconds: 12, resolution: '720p', ratioMode: 'ratio' },
  { match: /veo/i, maxSeconds: 8, resolution: '720p', ratioMode: 'ratio' },
];

export const DEFAULT_CAPS = { maxSeconds: 10, resolution: '720p', ratioMode: 'ratio' };

/** 单次提示词上限：超了服务会直接 400，不如自己先截断 */
export const PROMPT_LIMIT = 8000;

/**
 * @param {string} model
 * @param {number | null | undefined} override 服务设置里的单次最长秒数
 */
export function capsOf(model, override) {
  const found = CAPS.find((item) => item.match.test(String(model ?? '')));
  const base = found ?? DEFAULT_CAPS;
  const limit = Number(override);
  return {
    maxSeconds: Number.isFinite(limit) && limit > 0 ? Math.round(limit) : base.maxSeconds,
    resolution: base.resolution,
    ratioMode: base.ratioMode,
  };
}

/**
 * 本地 ComfyUI 的时长上限。
 *
 * 它跑的是工作流，没有「模型档位」这回事——拿线上模型的表去套，
 * 结果就是被 DEFAULT_CAPS 的 10 秒挡住（MiniMax 能出 15 秒的段也报错）。
 * 所以这里只认用户在服务设置里填的秒数；没填给一个宽松的默认值，
 * 让工作流自己去撞限制，而不是让代码替它猜。
 */
export function comfyCapsOf(override) {
  const limit = Number(override);
  return {
    maxSeconds: Number.isFinite(limit) && limit > 0 ? Math.round(limit) : 30,
    resolution: '720p',
    ratioMode: 'ratio',
  };
}

/**
 * 画幅：minimax 只有横竖两种，1:1 只能按横屏出，得让界面说清楚。
 * @returns {{ value: string, note: string | null }}
 */
export function ratioOf(aspectRatio, ratioMode) {
  const ratio = String(aspectRatio ?? '16:9');
  if (ratioMode !== 'word') return { value: ratio, note: null };
  if (ratio === '9:16') return { value: 'portrait', note: null };
  if (ratio === '1:1') return { value: 'landscape', note: '这个模型只出横屏或竖屏，1:1 会按 16:9 生成' };
  return { value: 'landscape', note: null };
}

function sec(ms) {
  const value = Number(ms) / 1000;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * 资产区按「角色 / 场景 / 道具」分三行。
 *
 * 压成一句话的问题：模型分不清谁是画面主体、谁是背景、谁只在某一镜出现，
 * 于是每一镜都可能把所有人都画进去。分三类之后，至少「这是人、这是地方、这是东西」
 * 是明确的。不标镜号：镜头序列里已经写了谁做了什么，再标一遍只会互相矛盾。
 */
function assetLines(assets) {
  const groups = { subject: [], scene: [], prop: [] };
  for (const item of assets ?? []) {
    if (!item || !item.name) continue;
    const key = item.role in groups ? item.role : 'prop';
    // 描述本身常以分号结尾，不削掉的话 join 出来会是「；；」
    const desc = String(item.description ?? '')
      .trim()
      .replace(/[。；;，,、\s]+$/u, '');
    groups[key].push(desc ? `${item.name}：${desc.slice(0, 60)}` : String(item.name));
  }
  const lines = [];
  if (groups.subject.length) lines.push(`【角色】${groups.subject.join('；')}`);
  if (groups.scene.length) lines.push(`【场景】${groups.scene.join('；')}`);
  if (groups.prop.length) lines.push(`【道具】${groups.prop.join('；')}`);
  return lines;
}

/**
 * 把一段的分镜表拼成视频模型的提示词。
 * 关键：写出**每镜的起止秒**，模型才知道 30 秒里要演几件事；
 * 只写「一场戏」会退化成一个人物站着不动的空镜。
 */
export function buildSegmentPrompt(input) {
  const shots = Array.isArray(input.shots) ? input.shots : [];
  const lines = [];

  lines.push('写实电影短剧。自然光，浅景深，手持轻微晃动，色彩克制。');
  lines.push('不要出现字幕、文字、水印、logo、边框、分屏、界面元素；不要多出镜头里没有的人。');
  lines.push('');
  lines.push(`【本段】第 ${input.seq} 段《${input.title}》，目标 ${input.durationTarget} 秒，${input.aspectRatio} 画幅。`);

  if (input.carryIn) lines.push(`【承接上一段】${String(input.carryIn).trim()}`);

  if (Number(input.referenceCount) > 0) {
    lines.push(`【参考图】本段已带入 ${Number(input.referenceCount)} 张资产参考图；角色、场景和道具的外观以参考图为准，并保持跨镜一致。`);
  }

  // 武戏设定：能量锁定、技能表、群体结构、朝向句。它管整段的规矩，
  // 不属于任何一镜，所以排在镜头序列之前（COCO-39）
  const bible = String(input.combatBible ?? '').trim();
  if (bible) {
    lines.push('【武戏设定】');
    for (const line of bible.split('\n')) {
      const text = line.trim();
      if (text) lines.push(text);
    }
  }

  for (const line of assetLines(input.assets)) lines.push(line);

  if (shots.length > 0) {
    lines.push('【镜头序列】按时间顺序推进，每一镜都要真的发生画面动作，不要停在同一个姿势：');
    let cursor = 0;
    shots.forEach((shot, index) => {
      const start = cursor;
      cursor += Number(shot.durationMs) || 0;
      const spec = [shot.shotSize, shot.camera].filter(Boolean).join(' · ');
      const head = `${index + 1}. ${sec(start)}–${sec(cursor)} 秒`;
      lines.push(`${head}${spec ? `｜${spec}` : ''}｜${String(shot.action ?? '').trim()}`);
      const dialogue = String(shot.dialogue ?? '').trim();
      if (dialogue) lines.push(`   台词（口型要对）：${dialogue}`);
      const sfx = String(shot.sfx ?? '').trim();
      if (sfx) lines.push(`   音效：${sfx}`);
    });
  }

  if (input.carryOut) lines.push(`【本段收尾】${String(input.carryOut).trim()}`);
  lines.push('【一致性】同一角色的脸、服装、发型、年龄在整段里不变；光线方向不要突变；速度自然，不要快进。');

  // 表演模式改变的是「脸和身体能做到什么」，必须跟到视频提示词里，否则分镜写了 Q 版头面、生成出来还是写实脸
  const tail = performanceTail(input.performanceMode);
  if (tail) lines.push(tail);

  return trimPrompt(lines.join('\n'));
}

/**
 * 景别：界面里存的是中文白名单，H3 认的是英文词。
 *
 * 词表取自官方示例里出现的写法（medium wide shot / close-up）。中文值不在表里
 * （用户手填了英文）就原样用，不硬翻。
 */
const H3_SHOT_SIZE = {
  远景: 'wide shot',
  全景: 'full shot',
  中景: 'medium shot',
  近景: 'medium close-up',
  特写: 'close-up',
  大特写: 'extreme close-up',
  超远景: 'extreme wide shot',
};

/** `00:04.500`——H3 的切镜时间戳固定两位分、两位秒、三位毫秒 */
function h3Time(ms) {
  const total = Math.max(0, Math.round(Number(ms) || 0));
  const seconds = Math.floor(total / 1000);
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const mmm = String(total % 1000).padStart(3, '0');
  return `${mm}:${ss}.${mmm}`;
}

function h3ShotSize(size) {
  const text = String(size ?? '').trim();
  if (!text) return 'shot';
  return H3_SHOT_SIZE[text] ?? text.toLowerCase();
}

/** 英文句子收个尾——模型给的描述常不带句号，跟下一句粘在一起会读成一个动作 */
function sentence(text) {
  const value = String(text ?? '').trim();
  if (!value) return '';
  // 中文标点也算收过尾了，别在「流云。」后面再补一个英文句号
  return /[.!?。！？"'）)]$/.test(value) ? value : `${value}.`;
}

/** H3 认得的运镜词。「缓推」「跟拍」这种中文机位它不认识，掺进去只会干扰 */
const H3_MOTION = /\b(zoom|push|pull|pan|truck|tilt|pedestal|arc|tracking|static|shake|pov|roll)\b/i;

/**
 * 整段音景。没写就退回各镜 sfx 的汇总——H3 要求这个字段有内容，
 * 空着等于告诉模型「这一段没有声音」。一个 sfx 都没有才写 N/A。
 */
function h3Soundscape(input, shots) {
  const own = String(input.soundscape ?? '').trim();
  if (own) return own;
  const cues = [...new Set(shots.map((shot) => String(shot.sfx ?? '').trim()).filter(Boolean))];
  if (cues.length === 0) return 'N/A';
  return `Ambient sound runs underneath the whole scene: ${cues.join('; ')}`;
}

/**
 * 按 MiniMax H3 的提示词规范拼一段。
 *
 * 和 buildSegmentPrompt 的区别不是措辞，是结构：H3 读的是一条带时间轴的
 * 英文描述——切镜写成 `At 00:04.500, the camera cuts to ...`，运镜按
 * 「运动类型 + 幅度 + 速度」写，台词包进 `<d>[语种]</d>`，另外单列
 * `overall_soundscape` 与 `non_diegetic_music` 两条音轨。
 *
 * 中文只出现在两处：资产名（「林深」）和台词，这是官方规范明确保留的。
 */
export function buildH3Prompt(input) {
  const shots = Array.isArray(input.shots) ? input.shots : [];
  const blocks = [];
  let cursor = 0;

  shots.forEach((shot, index) => {
    const start = cursor;
    cursor += Number(shot.durationMs) || 0;

    const parts = [];
    const size = h3ShotSize(shot.shotSize);

    if (index === 0) {
      // 风格只在开场声明一次，后面每镜重复会让模型以为要换风格
      parts.push(`Live-action, cinematic, ${/^[aeiou]/i.test(size) ? 'an' : 'a'} ${size}.`);
    } else {
      // 第一个镜头不带时间戳，后续每个镜头都写明切在第几秒
      parts.push(`At ${h3Time(start)}, the camera cuts to ${/^[aeiou]/i.test(size) ? 'an' : 'a'} ${size}.`);
    }

    // 机位只认 H3 的英文运动词。老分镜（其他技能拆的）写的是「跟拍」「缓推」，
    // 原样拼进去会变成 `a wide shot. 跟拍.`——模型读不懂，还挤占了描述的位置
    const rawCamera = String(shot.camera ?? '').trim();
    if (rawCamera && H3_MOTION.test(rawCamera)) parts.push(sentence(rawCamera));

    const action = sentence(shot.action);
    if (action) parts.push(action);

    const dialogue = String(shot.dialogue ?? '').trim();
    if (dialogue) parts.push(`<d>[Chinese] ${dialogue}</d>`);

    const sfx = String(shot.sfx ?? '').trim();
    // 界面里用 `A → B` 表示声音怎么变，箭头进英文句子会像个特殊符号，
    // 换成 then 读起来才是话（技能里教模型这么写，这里负责翻）
    if (sfx) parts.push(`Synchronized sound: ${sentence(sfx.replace(/\s*→\s*/g, ', then '))}`);

    blocks.push(`[Shot ${index + 1}] ${parts.join(' ')}`);
  });

  const lines = [];

  // 参考图对齐指令必须在第一行，与正文之间留一个空行
  if (Number(input.referenceCount) > 0) {
    lines.push(
      'The reference images define the appearance of the subjects and the setting; keep each subject\'s face, hair, clothing, and the surrounding environment consistent with them.',
    );
    lines.push('');
  }

  if (blocks.length > 0) {
    lines.push(`integrated_multimodal_description: ${blocks.join(' ')}`);
    lines.push('');
  }

  lines.push(`overall_soundscape: ${h3Soundscape(input, shots)}`);
  lines.push('');
  lines.push(`non_diegetic_music: ${String(input.music ?? '').trim() || 'N/A'}`);

  return trimPrompt(lines.join('\n'));
}

/** 超长就按行截断，并明确标出来——不要悄悄丢掉后半段 */
export function trimPrompt(text) {
  if (text.length <= PROMPT_LIMIT) return text;
  const head = text.slice(0, PROMPT_LIMIT);
  const cut = head.lastIndexOf('\n');
  return `${cut > 0 ? head.slice(0, cut) : head}\n（分镜描述过长，后半段已省略）`;
}
