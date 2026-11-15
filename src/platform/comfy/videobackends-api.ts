// 视频后端：线上视频模型 API。
//
// 协议（Grsai 的异步任务，图像与视频共用）：
//   POST {base}/v1/api/generate   → { id, status }
//   GET  {base}/v1/api/result?id= → { status, results:[{url}], progress?, failure_reason? }
//
// 未来接别的线上厂商：多数也是「提交 → 轮询 → 下载」，
// 差别在提交体字段和结果字段名，那些差异集中在本文件里，不外泄。

import { extOf, submitTask, waitForTask } from '../render/grsai';
import type { GrsaiTarget } from '../render/grsai';
import { readFile } from 'node:fs/promises';
import { imageDataUrl } from '../../features/canvas/main/video-references.mjs';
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

export const apiVideoBackend: VideoBackend = {
  id: 'api',

  check(request: VideoRequest): string | null {
    if (request.durationSeconds <= 0) return '这一段的时长不对';
    return null;
  },

  async generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
    options: VideoGenerateOptions = {},
  ): Promise<VideoResult> {
    const target = targetOf(ctx);
    let taskId = options.existingTaskId?.trim() || '';
    if (!taskId) {
      const images = await Promise.all(
        request.referenceImages.map(async (filePath) => imageDataUrl(filePath, await readFile(filePath, { signal: ctx.signal }))),
      );
      onProgress({ percent: 6, note: null });
      taskId = await submitTask(target, {
        model: ctx.model,
        prompt: request.prompt,
        images,
        duration: request.durationSeconds,
        resolution: request.resolution,
        aspectRatio: request.aspectRatio,
        replyType: 'async',
      });
      options.onAccepted?.(taskId);
    } else {
      onProgress({ percent: 10, note: `继续查询远端任务 ${taskId}` });
    }

    onProgress({ percent: 10, note: null });
    const remoteUrl = await waitForTask(target, taskId, {
      noun: '视频',
      intervalMs: POLL_INTERVAL,
      timeoutMs: MAX_WAIT_MS,
      signal: ctx.signal,
      onPoll: (poll, elapsedMs) => {
        // 服务给了进度就用它的；没给就按时间爬，最多爬到 90%，不要假装快完了
        const byTime = (elapsedMs / MAX_WAIT_MS) * 100;
        const ratio = poll.percent ?? Math.min(byTime, 88);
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
