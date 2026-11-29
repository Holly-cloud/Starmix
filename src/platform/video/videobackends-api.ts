// 视频后端：线上视频模型 API。
//
// 协议（Grsai 的异步任务，图像与视频共用）：
//   POST {base}/v1/api/generate   → { id, status }
//   GET  {base}/v1/api/result?id= → { status, results:[{url}], progress?, error? }
//
// minimax-h3 的字段与老视频模型不同（参考音频、首尾帧、promptSkill），
// 差异集中在本文件与 h3-request.mjs；其余模型仍走老 body，一字不改。

import { extOf, submitTask, waitForTask } from '../render/grsai';
import type { GrsaiTarget } from '../render/grsai';
import { readFile } from 'node:fs/promises';
import { audioDataUrl, imageDataUrl } from '../core/data-url.mjs';
import { imageUploadDataUrl } from '../core/image-upload';
import { buildMinimaxH3Body, isMinimaxH3 } from './h3-request.mjs';
import { normalizeVideoSettings, videoInputProblems, videoModelOf } from './models.mjs';
import { sanitize } from '../core/sanitize';
import type {
  VideoBackend,
  VideoBackendContext,
  VideoProgress,
  VideoRequest,
  VideoResult,
  VideoTestResult,
  VideoGenerateOptions,
} from './videobackends';

const POLL_INTERVAL = 3000;
const MAX_WAIT_MS = 20 * 60_000;
/** 官方：单条生成 1~15 分钟，任务 2 小时超时；给 30 分钟足够，不让人干等两小时 */
const H3_MAX_WAIT_MS = 30 * 60_000;
const SUBMIT_TIMEOUT = 30_000;
/** 9 张图 + 3 段音频要上传，30 秒不够 */
const H3_SUBMIT_TIMEOUT = 120_000;
const DOWNLOAD_TIMEOUT = 300_000;

function targetOf(ctx: VideoBackendContext): GrsaiTarget {
  return {
    providerId: ctx.providerId,
    providerName: ctx.providerName,
    baseUrl: ctx.baseUrl.replace(/\/+$/, ''),
    apiKey: ctx.apiKey,
    model: ctx.model,
  };
}

function modelNameOf(ctx: VideoBackendContext, request: VideoRequest): string {
  return String(request.model ?? '').trim() || ctx.model || '';
}

async function readDataUrl(
  filePath: string,
  toUrl: (path: string, bytes: Buffer) => Promise<string> | string,
  signal: AbortSignal,
): Promise<string> {
  return toUrl(filePath, await readFile(filePath, { signal }));
}

/** minimax-h3：参考图/音频与首尾帧互斥，两条路径各自组包 */
async function minimaxH3Body(ctx: VideoBackendContext, request: VideoRequest): Promise<Record<string, unknown>> {
  const hasFrames = Boolean(request.firstFrame || request.lastFrame);
  const frame = async (filePath: string | null | undefined): Promise<string | null> =>
    filePath ? readDataUrl(filePath, imageUploadDataUrl, ctx.signal) : null;

  return buildMinimaxH3Body({
    prompt: request.prompt,
    aspectRatio: request.aspectRatio,
    resolution: request.resolution,
    durationSeconds: request.durationSeconds,
    images: hasFrames
      ? []
      : await Promise.all(request.referenceImages.map((filePath) => readDataUrl(filePath, imageUploadDataUrl, ctx.signal))),
    audios: hasFrames
      ? []
      : await Promise.all((request.referenceAudios ?? []).map((filePath) => readDataUrl(filePath, audioDataUrl, ctx.signal))),
    firstFrame: await frame(request.firstFrame),
    lastFrame: await frame(request.lastFrame),
    seed: request.seed ?? null,
  });
}

/** 老视频模型：只有 images，字段与历史一致 */
async function legacyBody(ctx: VideoBackendContext, request: VideoRequest): Promise<Record<string, unknown>> {
  const images = await Promise.all(
    request.referenceImages.map((filePath) => readDataUrl(filePath, imageDataUrl, ctx.signal)),
  );
  return {
    model: ctx.model,
    prompt: request.prompt,
    images,
    duration: request.durationSeconds,
    resolution: request.resolution,
    aspectRatio: request.aspectRatio,
    replyType: 'async',
  };
}

export const apiVideoBackend: VideoBackend = {
  id: 'api',

  check(request: VideoRequest): string | null {
    if (request.durationSeconds <= 0) return '这一段的时长不对';
    const model = videoModelOf(request.model);
    if (!model) return null;
    const settings = normalizeVideoSettings(model, request);
    if (settings.problems.length > 0) return settings.problems[0];
    const inputProblems = videoInputProblems(model, {
      images: request.referenceImages.length,
      audios: (request.referenceAudios ?? []).length,
      firstFrame: Boolean(request.firstFrame),
      lastFrame: Boolean(request.lastFrame),
    });
    return inputProblems[0] ?? null;
  },

  async generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
    options: VideoGenerateOptions = {},
  ): Promise<VideoResult> {
    const target = targetOf(ctx);
    const h3 = isMinimaxH3(modelNameOf(ctx, request));
    let taskId = options.existingTaskId?.trim() || '';
    if (!taskId) {
      onProgress({ percent: 6, note: h3 ? '正在上传素材' : null });
      const body = h3 ? await minimaxH3Body(ctx, request) : await legacyBody(ctx, request);
      taskId = await submitTask(target, body, h3 ? H3_SUBMIT_TIMEOUT : SUBMIT_TIMEOUT);
      options.onAccepted?.(taskId);
    } else {
      onProgress({ percent: 10, note: `继续查询远端任务 ${taskId}` });
    }

    onProgress({ percent: 10, note: null });
    const timeoutMs = h3 ? H3_MAX_WAIT_MS : MAX_WAIT_MS;
    const remoteUrl = await waitForTask(target, taskId, {
      noun: '视频',
      intervalMs: POLL_INTERVAL,
      timeoutMs,
      signal: ctx.signal,
      onPoll: (poll, elapsedMs) => {
        // 服务给了进度就用它的；没给就按时间爬，最多爬到 90%，不要假装快完了
        const ratio = poll.percent ?? Math.min((elapsedMs / timeoutMs) * 100, 88);
        onProgress({ percent: 10 + ratio * 0.8, note: poll.status });
      },
    });

    if (ctx.signal.aborted) throw new Error('已取消生成，没有写入任何文件');

    onProgress({ percent: 92, note: null });
    const response = await fetch(remoteUrl, {
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT)]),
    });
    if (!response.ok) throw new Error(`视频下载失败（HTTP ${response.status}）`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) throw new Error('视频下载回来是空的');

    return {
      buffer,
      ext: extOf(response.headers.get('content-type'), '.mp4'),
      taskId,
      remoteUrl: sanitize(remoteUrl, ctx.apiKey),
      width: null,
      height: null,
      durationMs: request.durationSeconds * 1000,
    };
  },

  async test(ctx: VideoBackendContext): Promise<VideoTestResult> {
    const endpoint = `${ctx.baseUrl.replace(/\/+$/, '')}/v1/api/result?id=probe`;
    const started = Date.now();
    try {
      const response = await fetch(endpoint, {
        headers: { authorization: `Bearer ${ctx.apiKey}` },
        signal: AbortSignal.timeout(15_000),
      });
      const latencyMs = Date.now() - started;
      // 探活只验证「地址通、Key 被接受」，不要求真的能出片
      if (response.status === 401 || response.status === 403) {
        return { ok: false, latencyMs, message: 'API Key 不被接受', detail: null };
      }
      return {
        ok: true,
        latencyMs,
        message: `连上了（${latencyMs} 毫秒），未实际出片`,
        detail: null,
      };
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      return {
        ok: false,
        latencyMs: null,
        message: `连不上「${ctx.providerName}」：${ctx.baseUrl}`,
        detail: sanitize(detail, ctx.apiKey),
      };
    }
  },
};
