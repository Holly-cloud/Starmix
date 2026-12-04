// 视频模型的单次能力档位：时长上限、分辨率叫法、画幅映射。
// 拆镜、成片、创作画布三处都要用，与提示词拼装无关，故归平台。
// 不依赖 Electron 与数据库，node scripts/test/test-video.mjs 可以直接测。

import { videoModelOf } from './models.mjs';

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

/**
 * @param {string} model
 * @param {number | null | undefined} override 服务设置里的单次最长秒数
 */
export function capsOf(model, override) {
  const limit = Number(override);
  const known = videoModelOf(model);
  if (known) {
    return {
      maxSeconds: Number.isFinite(limit) && limit > 0 ? Math.round(limit) : known.maxSeconds,
      resolution: known.defaultResolution,
      ratioMode: known.ratioMode,
    };
  }
  const base = CAPS.find((item) => item.match.test(String(model ?? ''))) ?? DEFAULT_CAPS;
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
