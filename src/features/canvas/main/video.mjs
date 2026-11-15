// 「画」的纯文本部分：模型档位判断、画幅映射、整段提示词拼装。
// 不依赖 Electron 与数据库，node scripts/test/test-video.mjs 可以直接测。

import { performanceTail } from '../../split/main/modes.mjs';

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
    // 优先用「看图写的形象描述」：它只说长什么样，不会被截成半句剧情。
    // 没生成过就退回剧本描述（旧数据），保持可用。
    const desc = String(item.brief ?? '').trim() || String(item.description ?? '')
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

function referencePictureLabel(ref, h3 = false) {
  return String(ref?.pictureLabel ?? (h3 ? `<Picture ${ref?.index ?? ''}>` : `@图片${ref?.index ?? ''}`)).trim();
}

function referenceSubjectLabel(ref) {
  return String(ref?.subjectLabel ?? `<Subject ${ref?.index ?? ''}>`).trim();
}

function referenceRoleLabel(role) {
  return { subject: '角色', scene: '场景', prop: '道具' }[role] ?? '视觉资产';
}

function h3ReferenceRoleLabel(role) {
  return { subject: 'character', scene: 'setting', prop: 'prop' }[role] ?? 'visual asset';
}

function referenceCue(refs, h3 = false) {
  return (refs ?? [])
    .filter((ref) => ref && ref.name)
    .map((ref) => {
      const subject = referenceSubjectLabel(ref);
      const picture = referencePictureLabel(ref, h3);
      const name = String(ref.name).trim();
      return h3 ? `${subject} (${name}, from ${picture})` : `${picture}（${name}）`;
    })
    .join(h3 ? ' and ' : '、');
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceReferenceNames(text, refs) {
  let value = String(text ?? '');
  const ordered = [...(refs ?? [])]
    .filter((ref) => ref?.name && ref?.subjectLabel)
    .sort((left, right) => String(right.name).length - String(left.name).length);
  for (const ref of ordered) {
    value = value.replace(new RegExp(escapeRegExp(ref.name), 'g'), referenceSubjectLabel(ref));
  }
  return value;
}

function referencePromptLines(references) {
  const refs = Array.isArray(references) ? references.filter((ref) => ref?.name) : [];
  if (!refs.length) return [];
  const lines = ['【参考图分工】'];
  for (const ref of refs) {
    const picture = referencePictureLabel(ref);
    const role = referenceRoleLabel(ref.role);
    lines.push(`${picture}（${ref.name}，${role}）：作为本段${role}的外观与空间参考；本段涉及它的镜头都保持同一造型、材质、色彩和位置关系。`);
  }
  return lines;
}

/**
 * 把一段的分镜表拼成视频模型的提示词。
 * 关键：写出**每镜的起止秒**，模型才知道 30 秒里要演几件事；
 * 只写「一场戏」会退化成一个人物站着不动的空镜。
 */
export function buildSegmentPrompt(input) {
  const shots = Array.isArray(input.shots) ? input.shots : [];
  const references = Array.isArray(input.references) ? input.references.filter((ref) => ref?.name) : [];
  const lines = [];

  lines.push('【项目统一画风】');
  lines.push(String(input.stylePrompt ?? '').trim() || '项目尚未确定全局画风。只遵循剧本事实和资产参考，不擅自指定写实、电影、动画等视觉媒介。');
  lines.push('不要出现字幕、文字、水印、logo、边框、分屏、界面元素；不要多出镜头里没有的人。');
  lines.push('');
  lines.push(`【本段】第 ${input.seq} 段《${input.title}》，目标 ${input.durationTarget} 秒，${input.aspectRatio} 画幅。`);

  if (input.carryIn) lines.push(`【承接上一段】${String(input.carryIn).trim()}`);

  if (references.length) {
    lines.push(...referencePromptLines(references));
  } else if (Number(input.referenceCount) > 0) {
    lines.push(`【参考图】本段已带入 ${Number(input.referenceCount)} 张资产参考图；角色、场景和道具的外观以参考图为准，并保持跨镜一致。`);
  }

  // 武戏设定：能量锁定、技能表、群体结构、朝向句。它管整段的规矩，
  // 不属于任何一镜，所以排在镜头序列之前（COCO-39）
  const bible = String(input.combatBible ?? '').trim();
  if (bible) {
    lines.push('【武戏设定】');
    for (const line of bible.split('\n')) {
      const value = line.trim();
      if (value) lines.push(value);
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
      const lighting = String(shot.lighting ?? '').trim();
      if (lighting) lines.push(`   光线：${lighting}`);
      const mood = String(shot.mood ?? '').trim();
      if (mood) lines.push(`   情绪：${mood}`);
      const shotReferences = Array.isArray(shot.references) ? shot.references.filter((ref) => ref?.name) : [];
      if (shotReferences.length) {
        lines.push(`   参考图：${referenceCue(shotReferences)}；本镜按这些参考保持角色、场景和道具连续。`);
      }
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
function h3ReferenceSections(references, shots) {
  const refs = Array.isArray(references) ? references.filter((ref) => ref?.name) : [];
  if (!refs.length) return [];

  const subjectDefinitions = refs.map((ref) => {
    const subject = referenceSubjectLabel(ref);
    const picture = referencePictureLabel(ref, true);
    const role = h3ReferenceRoleLabel(ref.role);
    const name = String(ref.name).trim();
    // 这一句是「这张图里长什么样」，由模型看过图之后写下（asset-brief）。
    // 剧本里的长描述不进来：它含动作与情节，会和画面打架，而且本来就属于生图提示词。
    const brief = String(ref.brief ?? '').trim().replace(/[.。．]+$/u, '');
    const details = brief ? ` Visual details to preserve: ${brief}.` : '';
    return `${subject} is the ${role} named ${name}, with its appearance and visual identity defined by ${picture}.${details} Preserve the identity, material cues, color palette, and spatial role of this reference.`;
  });

  const summary = `[reference generation] The target video is a continuous scene using ${refs.map((ref) => referenceSubjectLabel(ref)).join(', ')}. Keep each referenced subject aligned with its corresponding picture across all shots.`;
  const retention = refs.map((ref) => {
    const subject = referenceSubjectLabel(ref);
    const picture = referencePictureLabel(ref, true);
    const shotNumbers = shots
      .map((shot, index) => (Array.isArray(shot.references) && shot.references.some((item) => referenceSubjectLabel(item) === subject) ? `[Shot ${index + 1}]` : null))
      .filter(Boolean);
    const appears = shotNumbers.length ? shotNumbers.join(', ') : 'the full sequence';
    return `${subject} (appears in ${appears}): fully_preserved - follow the visual identity from ${picture} without changing the face, costume, material, color, or spatial role.`;
  });

  return [
    'subject_definitions:',
    ...subjectDefinitions,
    '',
    'summary:',
    summary,
    '',
    'retention_analysis:',
    ...retention,
    '',
  ];
}

/**
 * 按 MiniMax H3 的提示词规范拼一段。
 *
 * 没有参考图时保留基础 H3 三段结构；有参考图时切到 full-reference 六段结构，
 * 用 <Subject N> / <Picture N> 建立资产与图片的一一对应，并在每个相关镜头再次引用。
 */
export function buildH3Prompt(input) {
  const shots = Array.isArray(input.shots) ? input.shots : [];
  const references = Array.isArray(input.references) ? input.references.filter((ref) => ref?.name) : [];
  const blocks = [];
  let cursor = 0;

  const medium = String(input.styleMedium ?? 'unset');
  const styleLead = {
    'live-action': 'Live-action visual direction.',
    anime: '2D animated visual direction with consistent linework and cel-shaded color blocks.',
    '3d': '3D animated visual direction with consistent modeling, materials, and rendering.',
    ink: 'Chinese ink-painting visual direction with consistent brushwork, ink layers, and negative space.',
    custom: 'Follow the project visual direction consistently.',
    unset: 'Do not assume live-action, animation, or another visual medium; follow the script facts and supplied references.',
  }[medium] ?? 'Follow the project visual direction consistently.';
  const projectStyle = String(input.stylePrompt ?? '').trim();

  shots.forEach((shot, index) => {
    const start = cursor;
    cursor += Number(shot.durationMs) || 0;

    const parts = [];
    const size = h3ShotSize(shot.shotSize);
    const shotReferences = Array.isArray(shot.references) ? shot.references.filter((ref) => ref?.name) : [];

    if (index === 0) {
      // 风格只在开场声明一次，后面每镜重复会让模型以为要换风格
      parts.push(`${styleLead} The opening frame is ${/^[aeiou]/i.test(size) ? 'an' : 'a'} ${size}.`);
    } else {
      // 第一个镜头不带时间戳，后续每个镜头都写明切在第几秒
      parts.push(`At ${h3Time(start)}, the camera cuts to ${/^[aeiou]/i.test(size) ? 'an' : 'a'} ${size}.`);
    }

    if (shotReferences.length) {
      parts.push(`Use ${referenceCue(shotReferences, true)} as the visual reference for this shot.`);
    }

    // 机位只认 H3 的英文运动词。老分镜（其他技能拆的）写的是「跟拍」「缓推」，
    // 原样拼进去会变成 `a wide shot. 跟拍.`——模型读不懂，还挤占描述的位置
    const rawCamera = String(shot.camera ?? '').trim();
    if (rawCamera && H3_MOTION.test(rawCamera)) parts.push(sentence(rawCamera));

    const lighting = sentence(shot.lighting);
    if (lighting) parts.push(`Lighting: ${lighting}`);
    const mood = sentence(shot.mood);
    if (mood) parts.push(`Emotional tone: ${mood}`);

    const action = sentence(replaceReferenceNames(shot.action, shotReferences));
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
  if (references.length) {
    lines.push(...h3ReferenceSections(references, shots));
    lines.push('detailed_description:');
    lines.push(`${styleLead} Keep lighting, spatial continuity, and subject identity stable across the complete video.`);
    if (projectStyle) lines.push(`Project visual direction: ${projectStyle}`);
    if (blocks.length > 0) lines.push(blocks.join(' '));
    lines.push('');
  } else {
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
    if (projectStyle) {
      lines.push(`project_visual_direction: ${projectStyle}`);
      lines.push('');
    }
  }

  lines.push(`overall_soundscape: ${h3Soundscape(input, shots)}`);
  lines.push('');
  lines.push(`non_diegetic_music: ${String(input.music ?? '').trim() || 'N/A'}`);

  return trimPrompt(lines.join('\n'));
}

/** 视频提示词必须完整提交；超限时拒绝，不能丢掉后半段镜头后继续付费生成。 */
export function trimPrompt(text) {
  if (text.length <= PROMPT_LIMIT) return text;
  throw new Error(`视频提示词共 ${text.length} 字，超过 ${PROMPT_LIMIT} 字上限；请精简镜头动作、资产描述或音景后再生成`);
}
