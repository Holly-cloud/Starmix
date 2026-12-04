// New API 视频任务接口的纯函数部分：组请求体、拆任务号、读轮询状态。
// 公开契约：POST {base}/v1/videos；GET {base}/v1/videos/{id}；GET {base}/v1/videos/{id}/content。
// 字段以 shenmeai 的 Seedance 2.5 文档为准：seconds / resolution / ratio / images / audios。

/**
 * @typedef {{
 *   model: string;
 *   prompt: string;
 *   aspectRatio: string;
 *   resolution: string;
 *   durationSeconds: number;
 *   images?: string[];
 *   audios?: string[];
 * }} NewApiVideoBodyInput
 */

/**
 * @typedef {{
 *   model: string;
 *   prompt: string;
 *   seconds: number;
 *   resolution: string;
 *   ratio: string;
 *   images?: string[];
 *   audios?: string[];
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
    seconds,
    resolution: String(input.resolution ?? '720p'),
    ratio: String(input.aspectRatio ?? '16:9'),
  };

  if (input.images?.length) body.images = input.images;
  if (input.audios?.length) body.audios = input.audios;
  return body;
}

/**
 * 创建任务返回任务 id：文档写 `id`，部分网关回 `task_id` 或包一层 `data`。
 * @param {unknown} payload
 * @returns {string | null}
 */
export function newApiTaskId(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const data = /** @type {Record<string, any>} */ (payload);
  const nested = data.data && typeof data.data === 'object' ? data.data : {};
  const value = data.id ?? data.task_id ?? nested.id ?? nested.task_id;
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
 * @typedef {{ status: string; progress: number | null; message: string | null }} NewApiPollState
 */

/**
 * 轮询状态：文档给 queued / in_progress / completed / failed，
 * 兼容部分网关直接回 succeeded / error。进度若给 0–1 也换算成百分数。
 * @param {unknown} payload
 * @returns {NewApiPollState}
 */
export function newApiPollState(payload) {
  const root = payload && typeof payload === 'object' ? /** @type {Record<string, any>} */ (payload) : {};
  // 任务号允许 data 包装，状态也允许：两种响应风格要能对上
  const data = root.data && typeof root.data === 'object' ? root.data : root;
  const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
  const rawProgress = Number(data.progress);
  let progress = null;
  if (Number.isFinite(rawProgress)) {
    progress = rawProgress <= 1 ? Math.round(rawProgress * 100) : Math.round(rawProgress);
    progress = Math.max(0, Math.min(100, progress));
  }
  return { status, progress, message: newApiErrorMessage(data) };
}
