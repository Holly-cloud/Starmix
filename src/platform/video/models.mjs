// 线上视频模型的能力表：不同模型能收的参数不一样，与具体走哪套接口无关。
//
// 只登记「已经对过官方文档」的模型。没登记的模型一律按旧规则走，
// 不猜——猜错的代价是提交后才报错，用户已经等了十几分钟。
//
// 这里不依赖 Electron、数据库与网络，scripts/test/test-video.mjs 直接测。

/**
 * @typedef {{
 *   id: string;
 *   label: string;
 *   match: RegExp;
 *   ratios: string[];
 *   resolutions: string[];
 *   defaultResolution: string;
 *   minSeconds: number;
 *   maxSeconds: number;
 *   resolutionMaxSeconds: Record<string, number>;
 *   inputs: { images: number; audios: number; firstLastFrame: boolean };
 *   promptSkill: boolean;
 *   ratioMode: 'word' | 'ratio';
 *   backends: ('api' | 'newapi' | 'buliang')[];
 * }} VideoModel
 */

/** @type {VideoModel[]} */
export const VIDEO_MODELS = [
  {
    id: 'minimax-h3',
    label: 'MiniMax H3',
    // 服务里填的名字常带后缀（minimax-h3-xxx），按前缀族匹配
    match: /minimax[-_. ]?h3/i,
    // 画布的词表是 16:9 / 9:16，提交时才翻成 landscape / portrait
    ratios: ['16:9', '9:16'],
    resolutions: ['480p', '768p', '1080p'],
    defaultResolution: '768p',
    minSeconds: 1,
    maxSeconds: 15,
    // 官方：1~15 秒，1080p 最多 10 秒
    resolutionMaxSeconds: { '1080p': 10 },
    // images ≤ 9、audios ≤ 3、首尾帧与图/音互斥；没有视频入参
    inputs: { images: 9, audios: 3, firstLastFrame: true },
    promptSkill: false,
    ratioMode: 'word',
    // Grsai 协议下的模型；New API 网关没有这条渠道
    backends: ['api'],
  },
  {
    // shenmeai 网关上的 Seedance 2.5 720p。官方只出 720p，4~30 秒整数，
    // 参考图最多 30 张、参考音频最多 10 段；参考音频必须与参考图搭配。
    // id 必须与接口里的 model 字段一字不差——画布选模型后直接把这个值发出去。
    id: '【满血】SD-2.5-720p',
    label: 'Seedance 2.5 · 720p',
    match: /sd[-_. ]?2\.5[-_. ]?720p/i,
    ratios: ['16:9', '9:16', '1:1'],
    resolutions: ['720p'],
    defaultResolution: '720p',
    minSeconds: 4,
    maxSeconds: 30,
    resolutionMaxSeconds: {},
    inputs: { images: 30, audios: 10, firstLastFrame: false },
    promptSkill: false,
    ratioMode: 'ratio',
    // 只在 New API 视频网关上提供；Grsai 没有这个模型
    backends: ['newapi'],
  },
  {
    // buliangrenai 网关上的 Seedance 2.5 首条线路。模型名带 -line-N 后缀，
    // 是网关自己的渠道编号，原样发出去不能改。
    // 分辨率按网关模型广场的计价档：这条线路只标了 480p 与 720p 两档。
    id: 'seedance-2.5-line-1',
    label: 'Seedance 2.5 · 不良人 line-1',
    match: /seedance[-_. ]?2\.5[-_. ]?line[-_. ]?1/i,
    ratios: ['16:9', '9:16', '1:1'],
    resolutions: ['480p', '720p'],
    defaultResolution: '720p',
    minSeconds: 4,
    maxSeconds: 30,
    resolutionMaxSeconds: {},
    inputs: { images: 30, audios: 10, firstLastFrame: false },
    promptSkill: false,
    ratioMode: 'ratio',
    // 只在不良人网关上提供
    backends: ['buliang'],
  },
];

/** 按模型名找能力表；找不到返回 null，由调用方回落到旧规则 */
export function videoModelOf(name) {
  const text = String(name ?? '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  return VIDEO_MODELS.find((model) => model.id.toLowerCase() === lower)
    ?? VIDEO_MODELS.find((model) => model.match.test(text))
    ?? null;
}

/**
 * 界面上可选的模型：只列已核实的。
 *
 * 传后端时只列该后端能用的模型，避免在 Grsai 服务下误选 New API 的模型。
 * 不传则列全部（给需要总表的调用方）。
 *
 * @param {string} [backend]
 */
export function knownVideoModels(backend) {
  const wanted = String(backend ?? '').trim();
  return VIDEO_MODELS
    .filter((model) => !wanted || model.backends.includes(/** @type {'api' | 'newapi' | 'buliang'} */ (wanted)))
    .map((model) => ({ id: model.id, label: model.label }));
}

/**
 * 已登记模型只在自己的后端可用；未登记的模型不拦，旧服务照常跑。
 *
 * @param {string | null | undefined} name
 * @param {string} backend
 */
export function modelSupportsBackend(name, backend) {
  const model = videoModelOf(name);
  if (!model) return true;
  return model.backends.includes(/** @type {'api' | 'newapi' | 'buliang'} */ (backend));
}

/** 画布词表的画幅 → 接口要的写法 */
export function ratioValueOf(aspectRatio, model) {
  if (!model) return String(aspectRatio ?? '16:9');
  return String(aspectRatio) === '9:16' ? 'portrait' : 'landscape';
}

/**
 * 把节点的当前值收敛成模型能接受的值，返回修正结果与原因。
 *
 * 只修「旧数据/换模型」留下的不合法值（720p、1:1），不替用户改时长——
 * 时长越界是明确错误，必须让人看见，不能悄悄缩到 10 秒。
 *
 * @param {VideoModel | null} model
 * @param {{ durationSeconds?: unknown; resolution?: unknown; aspectRatio?: unknown }} values
 */
export function normalizeVideoSettings(model, values) {
  const duration = Number(values.durationSeconds ?? 5);
  const ratio = String(values.aspectRatio ?? '16:9');
  const rawResolution = String(values.resolution ?? '');
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];

  if (!model) {
    return { durationSeconds: duration, resolution: rawResolution || '720p', aspectRatio: ratio, problems, notes };
  }

  let aspectRatio = ratio;
  if (!model.ratios.includes(aspectRatio)) {
    aspectRatio = model.ratios[0];
    notes.push(`「${model.label}」只出 ${model.ratios.join(' / ')}，按 ${aspectRatio} 生成`);
  }

  let resolution = rawResolution;
  if (!resolution || resolution === 'default') resolution = model.defaultResolution;
  if (!model.resolutions.includes(resolution)) {
    notes.push(`「${model.label}」没有 ${resolution}，按 ${model.defaultResolution} 生成`);
    resolution = model.defaultResolution;
  }

  const cap = model.resolutionMaxSeconds[resolution] ?? model.maxSeconds;
  const floor = model.minSeconds ?? 1;
  if (!Number.isFinite(duration) || duration < floor) {
    problems.push(
      floor > 1 ? `「${model.label}」最短 ${floor} 秒，当前 ${duration} 秒` : '视频时长需在 1 秒以上',
    );
  } else if (duration > cap) {
    problems.push(
      cap < model.maxSeconds
        ? `${resolution} 最多 ${cap} 秒，当前 ${duration} 秒`
        : `「${model.label}」单次最多 ${model.maxSeconds} 秒，当前 ${duration} 秒`,
    );
  }

  return { durationSeconds: duration, resolution, aspectRatio, problems, notes };
}

/**
 * 素材数量与模式的拦截。放在生成前，报错带具体数字。
 *
 * @param {VideoModel | null} model
 * @param {{ images: number; audios: number; firstFrame: boolean; lastFrame: boolean }} counts
 */
export function videoInputProblems(model, counts) {
  if (!model) return [];
  const problems = [];
  const hasFrames = counts.firstFrame || counts.lastFrame;
  if (hasFrames) {
    if (!counts.firstFrame || !counts.lastFrame) problems.push('首尾帧必须成对：补上缺失的那一帧，或都移除');
    if (model.inputs.firstLastFrame === false) problems.push(`「${model.label}」不支持首尾帧`);
    if (counts.images > 0 || counts.audios > 0) {
      problems.push('首尾帧与参考图、参考音频不能同时使用，先移除其中一组');
    }
  }
  if (counts.images > model.inputs.images) {
    problems.push(`「${model.label}」最多 ${model.inputs.images} 张参考图，当前 ${counts.images} 张`);
  }
  if (counts.audios > model.inputs.audios) {
    problems.push(`「${model.label}」最多 ${model.inputs.audios} 段参考音频，当前 ${counts.audios} 段`);
  }
  return problems;
}
