// New API 视频网关后端：提交任务 → 轮询 /v1/video/generations/{id} → 下载。
//
// 它和 videobackends-api.ts 的区别：
//   Grsai 走 /v1/api/generate + /v1/api/result；
//   New API 走 /v1/video/generations + /v1/video/generations/{task_id}。
// 两边都是异步任务，所以上层拿到的仍是同一份 VideoResult。

import { readFile } from 'node:fs/promises';
import { imageDataUrl } from '../core/data-url.mjs';
import { sanitize } from '../core/sanitize';
import { extOf } from '../render/grsai';
import { buildNewApiVideoBody, newApiErrorMessage, newApiPollState, newApiTaskId } from './newapi-request.mjs';
import { videoInputProblems, videoModelOf } from './models.mjs';
import type {
  VideoBackend,
  VideoBackendContext,
  VideoGenerateOptions,
  VideoProgress,
  VideoRequest,
  VideoResult,
  VideoTestResult,
} from './videobackends';

const SUBMIT_TIMEOUT_MS = 60_000;
const POLL_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 5_000;
const MAX_WAIT_MS = 30 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 300_000;

const SUCCESS_STATUS = new Set(['succeeded', 'success', 'completed', 'done']);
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

async function submit(ctx: VideoBackendContext, body: object, signal: AbortSignal): Promise<string> {
  const key = keyOf(ctx);
  const response = await fetch(`${baseOf(ctx)}/v1/video/generations`, {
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
  const taskId = newApiTaskId(payload);
  if (!taskId) throw new Error(`「${ctx.providerName}」没有返回任务号`);
  return taskId;
}

interface PollState {
  status: string;
  url: string | null;
  message: string | null;
}

async function poll(ctx: VideoBackendContext, taskId: string, signal: AbortSignal): Promise<PollState> {
  const key = keyOf(ctx);
  const response = await fetch(
    `${baseOf(ctx)}/v1/video/generations/${encodeURIComponent(taskId)}`,
    {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]),
    },
  );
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

async function waitFor(
  ctx: VideoBackendContext,
  taskId: string,
  onProgress: (p: VideoProgress) => void,
  signal: AbortSignal,
): Promise<string> {
  const started = Date.now();
  for (;;) {
    if (signal.aborted) throw new Error('已取消');
    const state = await poll(ctx, taskId, signal);
    const elapsed = Date.now() - started;

    if (SUCCESS_STATUS.has(state.status)) {
      if (!state.url) throw new Error('任务完成了，但没有返回视频地址');
      return state.url;
    }
    // 少数网关不给 status，只给 url；有地址就按完成处理
    if (!state.status && state.url) return state.url;
    if (FAILED_STATUS.has(state.status)) {
      throw new Error(`生成失败${state.message ? `：${state.message}` : ''}`);
    }
    if (elapsed > MAX_WAIT_MS) throw new Error('等待视频生成超时（30 分钟）');

    onProgress({
      percent: 10 + Math.min(85, (elapsed / MAX_WAIT_MS) * 85),
      note: state.status ? `网关状态：${state.status}` : '网关处理中',
    });
    await sleep(POLL_INTERVAL_MS, signal);
  }
}

export const newApiVideoBackend: VideoBackend = {
  id: 'newapi',

  check(request: VideoRequest): string | null {
    if (!Number.isFinite(request.durationSeconds) || request.durationSeconds <= 0) {
      return '这一段的时长不对';
    }
    const model = videoModelOf(request.model);
    if (!model) return null;
    return (
      videoInputProblems(model, {
        images: request.referenceImages.length,
        audios: request.referenceAudios?.length ?? 0,
        firstFrame: Boolean(request.firstFrame),
        lastFrame: Boolean(request.lastFrame),
      })[0] ?? null
    );
  },

  async generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
    options?: VideoGenerateOptions,
  ): Promise<VideoResult> {
    const key = keyOf(ctx);
    const model = modelOf(ctx, request);

    if (request.referenceAudios?.length) throw new Error('这条模型暂不支持参考音频');
    if (request.firstFrame || request.lastFrame) throw new Error('这条模型暂不支持首尾帧');
    if (request.referenceImages.length > 1) throw new Error('这条模型目前只支持 1 张参考图');

    let taskId = options?.existingTaskId ?? null;
    if (!taskId) {
      const imagePath = request.referenceImages[0];
      const image = imagePath ? imageDataUrl(imagePath, await readFile(imagePath)) : null;
      onProgress({ percent: 5, note: image ? '正在准备参考图' : '正在提交视频任务' });

      const body = buildNewApiVideoBody({
        model,
        prompt: request.prompt,
        aspectRatio: request.aspectRatio,
        resolution: request.resolution,
        durationSeconds: request.durationSeconds,
        image,
        seed: request.seed ?? null,
      });
      taskId = await submit(ctx, body, ctx.signal);
      options?.onAccepted?.(taskId);
    }

    onProgress({ percent: 10, note: '网关处理中' });
    const remote = await waitFor(ctx, taskId, onProgress, ctx.signal);

    onProgress({ percent: 96, note: '正在下载视频' });
    const response = await fetch(remote, {
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
    });
    if (!response.ok) throw new Error(`视频下载失败（HTTP ${response.status}）`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error('视频下载回来是空的');

    return {
      buffer,
      ext: extOf(response.headers.get('content-type'), '.mp4'),
      taskId,
      remoteUrl: sanitize(remote, key),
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
