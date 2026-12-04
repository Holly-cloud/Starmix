// buliangrenai 网关的视频后端：提交任务 → 轮询 /v1/videos/{id} → 取 /v1/videos/{id}/content。
//
// 与 videobackends-newapi.ts 的区别有两处，都在请求体这一层：
//   1. 时长字段叫 duration（New API 网关叫 seconds）；
//   2. 参考素材要先 POST /v1/video/references 上传字节换回 url，再把 url 填进
//      images / audios 数组（New API 网关直接收 data URL）。
// 流程三步一样，轮询与错误解析复用 newapi 的纯函数。

import { readFile } from 'node:fs/promises';
import { audioMimeType, imageMimeType } from '../core/data-url.mjs';
import { sanitize } from '../core/sanitize';
import { extOf } from '../render/grsai';
import { buildBuliangVideoBody, buliangTaskId } from './buliang-request.mjs';
import { newApiErrorMessage, newApiPollState } from './newapi-request.mjs';
import { normalizeVideoSettings, videoInputProblems, videoModelOf } from './models.mjs';
import type {
  VideoBackend,
  VideoBackendContext,
  VideoGenerateOptions,
  VideoProgress,
  VideoRequest,
  VideoResult,
  VideoTestResult,
} from './videobackends';

const SUBMIT_TIMEOUT_MS = 120_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const POLL_TIMEOUT_MS = 30_000;
/** 网关建议 10 秒查一次，取快一点的 10 秒，出片后尽快回界面 */
const POLL_INTERVAL_MS = 10_000;
const MAX_WAIT_MS = 30 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 300_000;

const SUCCESS_STATUS = new Set(['completed', 'succeeded', 'success', 'done']);
const FAILED_STATUS = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled']);

function baseOf(ctx: VideoBackendContext): string {
  return ctx.baseUrl.replace(/\/+$/, '');
}

function keyOf(ctx: VideoBackendContext): string {
  if (!ctx.apiKey) throw new Error(`「${ctx.providerName}」还没有填 API Key`);
  return ctx.apiKey;
}

function modelOf(ctx: VideoBackendContext, request: VideoRequest): string {
  const model = String(request.model ?? '').trim() || ctx.model;
  if (!model) throw new Error(`「${ctx.providerName}」还没有填模型名称`);
  return model;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('已取消'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error('已取消'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 上传一份参考素材，换回网关能收的地址。
 *
 * 网关只认它自己托管的 url，不收 data URL，所以必须先传字节。
 * @param {VideoBackendContext} ctx
 * @param {'image' | 'audio'} kind
 * @param {string} filePath
 * @param {string} model
 * @param {AbortSignal} signal
 */
async function uploadReference(
  ctx: VideoBackendContext,
  kind: 'image' | 'audio',
  filePath: string,
  model: string,
  signal: AbortSignal,
): Promise<string> {
  const key = keyOf(ctx);
  const bytes = await readFile(filePath, { signal });
  const mime = kind === 'image' ? imageMimeType(filePath) : audioMimeType(filePath);

  const response = await fetch(
    `${baseOf(ctx)}/v1/video/references?model=${encodeURIComponent(model)}&kind=${kind}`,
    {
      method: 'POST',
      headers: { 'content-type': mime, authorization: `Bearer ${key}` },
      body: bytes,
      signal: AbortSignal.any([signal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
    },
  );
  const text = await response.text();
  if (!response.ok) {
    const message = sanitize(newApiErrorMessage(text) ?? '', key) || '没有说明';
    throw new Error(`「${ctx.providerName}」上传参考素材失败（HTTP ${response.status}）：${message}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`「${ctx.providerName}」上传参考素材返回的不是 JSON`);
  }
  const url = readReferenceUrl(payload);
  if (!url) throw new Error(`「${ctx.providerName}」上传参考素材没有返回地址`);
  return url;
}

/**
 * 上传响应里的素材地址：顶层 url，或包一层 data。
 * @param {unknown} payload
 * @returns {string | null}
 */
function readReferenceUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as Record<string, unknown>;
  const nested = (data.data && typeof data.data === 'object' ? data.data : {}) as Record<string, unknown>;
  const value = data.url ?? nested.url;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function submit(ctx: VideoBackendContext, body: object, signal: AbortSignal): Promise<string> {
  const key = keyOf(ctx);
  const response = await fetch(`${baseOf(ctx)}/v1/videos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(SUBMIT_TIMEOUT_MS)]),
  });
  const text = await response.text();
  if (!response.ok) {
    const message = sanitize(newApiErrorMessage(text) ?? '', key) || '没有说明';
    throw new Error(`「${ctx.providerName}」返回 ${response.status}：${message}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error(`「${ctx.providerName}」返回的不是 JSON`);
  }
  const taskId = buliangTaskId(payload);
  if (!taskId) throw new Error(`「${ctx.providerName}」没有返回任务号`);
  return taskId;
}

interface PollState {
  status: string;
  progress: number | null;
  message: string | null;
}

async function poll(ctx: VideoBackendContext, taskId: string, signal: AbortSignal): Promise<PollState> {
  const key = keyOf(ctx);
  const response = await fetch(`${baseOf(ctx)}/v1/videos/${encodeURIComponent(taskId)}`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]),
  });
  const text = await response.text();
  if (!response.ok) {
    const message = sanitize(newApiErrorMessage(text) ?? '', key) || '没有说明';
    throw new Error(`「${ctx.providerName}」查询失败（HTTP ${response.status}）：${message}`);
  }
  try {
    return newApiPollState(JSON.parse(text));
  } catch {
    throw new Error(`「${ctx.providerName}」查询返回的不是 JSON`);
  }
}

async function waitForCompletion(
  ctx: VideoBackendContext,
  taskId: string,
  onProgress: (p: VideoProgress) => void,
  signal: AbortSignal,
): Promise<void> {
  const started = Date.now();
  for (;;) {
    if (signal.aborted) throw new Error('已取消');
    const state = await poll(ctx, taskId, signal);
    const elapsed = Date.now() - started;

    if (SUCCESS_STATUS.has(state.status)) return;
    if (FAILED_STATUS.has(state.status)) {
      throw new Error(`生成失败${state.message ? `：${state.message}` : ''}`);
    }
    if (elapsed > MAX_WAIT_MS) throw new Error('等待视频生成超时（30 分钟）');

    // 服务给了进度就用它的；没给就按时间爬，最多爬到 90%
    const ratio = state.progress ?? Math.min((elapsed / MAX_WAIT_MS) * 100, 88);
    onProgress({
      percent: 10 + Math.min(85, ratio * 0.85),
      note: state.status === 'queued' ? '排队中' : state.status ? `生成中：${state.status}` : '生成中',
    });
    await sleep(POLL_INTERVAL_MS, signal);
  }
}

export const buliangVideoBackend: VideoBackend = {
  id: 'buliang',

  check(request: VideoRequest): string | null {
    if (!Number.isFinite(request.durationSeconds) || request.durationSeconds <= 0) {
      return '这一段的时长不对';
    }
    const model = videoModelOf(request.model);
    if (model) {
      const settings = normalizeVideoSettings(model, request);
      if (settings.problems.length > 0) return settings.problems[0];
      const inputProblems = videoInputProblems(model, {
        images: request.referenceImages.length,
        audios: (request.referenceAudios ?? []).length,
        firstFrame: Boolean(request.firstFrame),
        lastFrame: Boolean(request.lastFrame),
      });
      if (inputProblems.length > 0) return inputProblems[0];
    }

    const images = request.referenceImages.length;
    const audios = (request.referenceAudios ?? []).length;
    if (audios > 0 && images === 0) return '参考音频必须和参考图搭配使用';
    return null;
  },

  async generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
    options: VideoGenerateOptions = {},
  ): Promise<VideoResult> {
    const key = keyOf(ctx);
    const model = modelOf(ctx, request);

    let taskId = options.existingTaskId?.trim() || '';
    if (!taskId) {
      const images = request.referenceImages;
      const audios = request.referenceAudios ?? [];
      onProgress({
        percent: 5,
        note: images.length || audios.length ? '正在上传参考素材' : '正在提交视频任务',
      });

      const imageUrls: string[] = [];
      for (const filePath of images) {
        imageUrls.push(await uploadReference(ctx, 'image', filePath, model, ctx.signal));
      }
      const audioUrls: string[] = [];
      for (const filePath of audios) {
        audioUrls.push(await uploadReference(ctx, 'audio', filePath, model, ctx.signal));
      }

      const body = buildBuliangVideoBody({
        model,
        prompt: request.prompt,
        aspectRatio: request.aspectRatio,
        resolution: request.resolution,
        durationSeconds: request.durationSeconds,
        images: imageUrls,
        audios: audioUrls,
      });
      taskId = await submit(ctx, body, ctx.signal);
      options.onAccepted?.(taskId);
    } else {
      onProgress({ percent: 10, note: `继续查询远端任务 ${taskId}` });
    }

    onProgress({ percent: 10, note: '生成中' });
    await waitForCompletion(ctx, taskId, onProgress, ctx.signal);

    if (ctx.signal.aborted) throw new Error('已取消生成，没有写入任何文件');

    onProgress({ percent: 96, note: '正在下载视频' });
    const contentUrl = `${baseOf(ctx)}/v1/videos/${encodeURIComponent(taskId)}/content`;
    const response = await fetch(contentUrl, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
    });
    if (!response.ok) throw new Error(`视频下载失败（HTTP ${response.status}）`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error('视频下载回来是空的');

    return {
      buffer,
      ext: extOf(response.headers.get('content-type'), '.mp4'),
      taskId,
      remoteUrl: sanitize(contentUrl, key),
      width: null,
      height: null,
      durationMs: Math.round(request.durationSeconds * 1000),
    };
  },

  async test(ctx: VideoBackendContext): Promise<VideoTestResult> {
    if (!ctx.apiKey) {
      return { ok: false, latencyMs: null, message: '还没有填 API Key', detail: null };
    }

    const started = Date.now();
    try {
      const response = await fetch(`${baseOf(ctx)}/v1/models`, {
        headers: { authorization: `Bearer ${ctx.apiKey}` },
        signal: AbortSignal.timeout(15_000),
      });
      const latencyMs = Date.now() - started;

      if (response.status === 401 || response.status === 403) {
        return { ok: false, latencyMs, message: '密钥无效（HTTP 401 / 403）', detail: null };
      }
      if (response.status === 404) {
        return {
          ok: false,
          latencyMs,
          message: '这个地址没有 /v1/models，检查服务地址是否只填域名',
          detail: null,
        };
      }
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        return {
          ok: false,
          latencyMs,
          message: `接口返回 HTTP ${response.status}`,
          detail: sanitize(newApiErrorMessage(text) ?? '', ctx.apiKey) || null,
        };
      }
      return { ok: true, latencyMs, message: `网关可达 · ${latencyMs} ms · 未实际出片`, detail: null };
    } catch (cause) {
      const timeout = cause instanceof Error && cause.name === 'TimeoutError';
      return {
        ok: false,
        latencyMs: null,
        message: timeout ? '超过 15 秒没有响应，检查网络或代理' : '连不上这个地址，检查网络或代理',
        detail: null,
      };
    }
  },
};
