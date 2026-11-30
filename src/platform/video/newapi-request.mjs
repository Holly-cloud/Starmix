// New API 视频接口的纯函数部分：组请求体、拆任务号、读轮询状态。
// 公开契约：POST {base}/v1/video/generations；GET {base}/v1/video/generations/{task_id}。
// 供应商差异放在 metadata，这里只放已确认通用的 aspect_ratio 与 resolution。

/**
 * @typedef {{
 *   model: string;
 *   prompt: string;
 *   aspectRatio: string;
 *   resolution: string;
 *   durationSeconds: number;
 *   image?: string | null;
 *   seed?: number | null;
 * }} NewApiVideoBodyInput
 */

/**
 * @typedef {{
 *   model: string;
 *   prompt: string;
 *   duration: number;
 *   metadata: { aspect_ratio: string; resolution: string };
 *   image?: string;
 *   seed?: number;
 * }} NewApiVideoBody
 */

/**
 * @param {NewApiVideoBodyInput} input
 * @returns {NewApiVideoBody}
 */
export function buildNewApiVideoBody(input) {
  const model = String(input.model ?? '').trim();
  if (!model) throw new Error('缺少模型名称');

  const seconds = Math.round(Number(input.durationSeconds));
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('视频时长需大于 0 秒');

  /** @type {NewApiVideoBody} */
  const body = {
    model,
    prompt: String(input.prompt ?? ''),
    duration: seconds,
    metadata: {
      aspect_ratio: String(input.aspectRatio ?? '16:9'),
      resolution: String(input.resolution ?? '720p'),
    },
  };

  if (input.image) body.image = input.image;
  if (input.seed !== null && input.seed !== undefined && Number.isFinite(Number(input.seed))) {
    body.seed = Math.round(Number(input.seed));
  }
  return body;
}

/**
 * New API 公开返回 `task_id`；兼容部分网关回 `id` 或包一层 `data`。
 * @param {unknown} payload
 * @returns {string | null}
 */
export function newApiTaskId(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const data = /** @type {Record<string, any>} */ (payload);
  const nested = data.data && typeof data.data === 'object' ? data.data : {};
  const value = data.task_id ?? data.id ?? nested.task_id ?? nested.id;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * @param {unknown} payload
 * @returns {string | null}
 */
export function newApiErrorMessage(payload) {
  if (typeof payload === 'string') {
    try {
      return newApiErrorMessage(JSON.parse(payload));
    } catch {
      return payload;
    }
  }
  if (!payload || typeof payload !== 'object') return null;
  const data = /** @type {Record<string, any>} */ (payload);
  if (typeof data.error === 'string') return data.error;
  if (data.error && typeof data.error === 'object' && typeof data.error.message === 'string') {
    return data.error.message;
  }
  if (typeof data.message === 'string') return data.message;
  return null;
}

/**
 * @typedef {{ status: string; url: string | null; message: string | null }} NewApiPollState
 */

/**
 * @param {unknown} payload
 * @returns {NewApiPollState}
 */
export function newApiPollState(payload) {
  const root = payload && typeof payload === 'object' ? /** @type {Record<string, any>} */ (payload) : {};
  // 任务号允许 data 包装，状态也允许：两种响应风格要能对上
  const data = root.data && typeof root.data === 'object' ? root.data : root;
  const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
  const url = typeof data.url === 'string' && data.url.trim() ? data.url.trim() : null;
  return { status, url, message: newApiErrorMessage(data) };
}
