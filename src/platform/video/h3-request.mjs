// minimax-h3 的请求体组装（纯函数，便于单测）。
//
// 官方字段有三处容易错，集中在这里管：
//   1. 参考图/音频 与 首尾帧 互斥，不能同时出现；
//   2. 画幅只认 landscape / portrait，不认 16:9；
//   3. promptSkill 默认 true 会二次改写提示词——我们的分镜提示词是成品，必须关掉。

import { ratioValueOf, videoModelOf } from './models.mjs';

/**
 * @param {{
 *   prompt: string;
 *   aspectRatio: string;
 *   resolution: string;
 *   durationSeconds: number;
 *   images?: string[];
 *   audios?: string[];
 *   firstFrame?: string | null;
 *   lastFrame?: string | null;
 *   seed?: number | null;
 * }} input
 */
export function buildMinimaxH3Body(input) {
  const model = videoModelOf('minimax-h3');
  if (!model) throw new Error('能力表里没有 minimax-h3');

  const images = input.images ?? [];
  const audios = input.audios ?? [];
  const firstFrame = input.firstFrame ?? null;
  const lastFrame = input.lastFrame ?? null;
  const hasFrames = Boolean(firstFrame || lastFrame);

  if (hasFrames) {
    if (!firstFrame || !lastFrame) throw new Error('首尾帧必须同时给');
    if (images.length > 0 || audios.length > 0) {
      throw new Error('首尾帧与参考图、参考音频不能同时使用');
    }
  }

  /** @type {Record<string, unknown>} */
  const body = {
    model: model.id,
    prompt: input.prompt,
    aspectRatio: ratioValueOf(input.aspectRatio, model),
    resolution: input.resolution,
    duration: Math.round(input.durationSeconds),
    promptSkill: model.promptSkill,
    replyType: 'async',
  };

  if (hasFrames) {
    body.firstFrame = firstFrame;
    body.lastFrame = lastFrame;
  } else {
    if (images.length > 0) body.images = images;
    if (audios.length > 0) body.audios = audios;
  }
  if (Number.isFinite(Number(input.seed))) body.seed = Math.round(Number(input.seed));

  return body;
}

/** 这个模型是不是 minimax-h3（后端据此选组包方式） */
export function isMinimaxH3(modelName) {
  return videoModelOf(modelName)?.id === 'minimax-h3';
}
