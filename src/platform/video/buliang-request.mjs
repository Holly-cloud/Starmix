// buliangrenai 网关（sub2api 系）的视频任务纯函数：组请求体、拆任务号、读轮询状态。
//
// 与 newapi-request.mjs 的差别在字段名，不在流程：
//   New API 网关  用 seconds / ratio，参考图直接给 data URL；
//   本网关        用 duration / ratio，参考图先 POST /v1/video/references 换 url 再填。
// 流程三步都一样：提交 → 轮询 → 取片，所以轮询与错误解析复用 newapi 的实现。

/**
 * @typedef {{
 *   model: string;
 *   prompt: string;
 *   aspectRatio: string;
 *   resolution: string;
 *   durationSeconds: number;
 *   images?: string[];
 *   audios?: string[];
 * }} BuliangVideoBodyInput
 */

/**
 * @typedef {{
 *   model: string;
 *   prompt: string;
 *   duration: number;
 *   resolution: string;
 *   ratio: string;
 *   images?: Array<{ url: string; role?: string }>;
 *   audios?: Array<{ url: string; role?: string }>;
 * }} BuliangVideoBody
 */

/**
 * 组提交体。duration 是网关原生字段（seconds 只在响应里回显），
 * 参考素材传对象数组，url 来自 /v1/video/references 的上传结果。
 *
 * @param {BuliangVideoBodyInput} input
 * @returns {BuliangVideoBody}
 */
export function buildBuliangVideoBody(input) {
  const model = String(input.model ?? '').trim();
  if (!model) throw new Error('缺少模型名称');

  const duration = Math.round(Number(input.durationSeconds));
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('视频时长需大于 0 秒');

  /** @type {BuliangVideoBody} */
  const body = {
    model,
    prompt: String(input.prompt ?? ''),
    duration,
    resolution: String(input.resolution ?? '720p'),
    ratio: String(input.aspectRatio ?? '16:9'),
  };

  if (input.images?.length) body.images = input.images.map((url) => ({ url }));
  if (input.audios?.length) body.audios = input.audios.map((url) => ({ url }));
  return body;
}

/**
 * 任务号：本网关固定是 vg_ 加 32 位十六进制，但别写死格式，
 * 按「非空字符串」收即可，将来网关改格式也不用动这里。
 * @param {unknown} payload
 * @returns {string | null}
 */
export function buliangTaskId(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const data = /** @type {Record<string, any>} */ (payload);
  const nested = data.data && typeof data.data === 'object' ? data.data : {};
  const value = data.id ?? data.task_id ?? nested.id ?? nested.task_id;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
