import { nativeImage } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../../../platform/config/config';
import { describeFetchFailure } from '../../../platform/core/fetch-error.mjs';
import { fileFromMediaUrl, mediaRoot, toMediaUrl } from '../../../platform/core/media-paths';
import { sanitize } from '../../../platform/core/sanitize';
import { extOf, submitTask, waitForTask } from '../../../platform/render/grsai';
import { capsOf, comfyCapsOf, ratioOf } from '../../../platform/video/caps.mjs';
import { canvasVideoCapability } from '../../../platform/video/canvas-capability.mjs';
import { normalizeVideoSettings, videoModelOf } from '../../../platform/video/models.mjs';
import { videoBackendOf } from '../../../platform/video/videobackend-registry';
import type { VideoRequest } from '../../../platform/video/videobackends';
import type { AiCanvasImageInput, AiCanvasMediaResult, AiCanvasVideoInput } from '../../../platform/contract';
import type { AiCanvasMediaPresetList } from '../contract';
import { getProjectAssetStyle } from '../../assets';
import { imageDataUrl } from '../../assets/generate';
import { imageProvider, videoProvider } from './canvas';
import { beginAiCanvasJob, finishAiCanvasJob, trackAiCanvasJobPromise } from './ai-canvas-jobs';

const POLL_INTERVAL_MS = 2500;
const IMAGE_WAIT_MS = 5 * 60_000;

const controllers = new Map<string, AbortController>();

export function cancelAiCanvasGeneration(requestId: string): void {
  controllers.get(requestId)?.abort();
}

export function listAiCanvasMediaPresets(): AiCanvasMediaPresetList {
  const config = loadConfig();
  const videos = config.providers.filter((provider) => provider.kind === 'video');
  return {
    image: config.providers
      .filter((provider) => provider.kind === 'image')
      .map((provider) => ({ id: provider.id, name: provider.name, model: provider.model })),
    video: videos.map((provider) => ({
      id: provider.id,
      name: provider.name,
      model: provider.model,
      video: canvasVideoCapability(provider),
    })),
    // 与 videoProvider() 的兜底顺序一致：绑定 → 第一条视频服务
    defaultVideoId: config.videoProviderId ?? videos[0]?.id ?? null,
  };
}

async function saveOutput(projectId: string, buffer: Buffer, ext: string): Promise<{ filePath: string; fileUrl: string }> {
  const relative = path.posix.join('ai-canvas', projectId, 'outputs', `${randomUUID()}${ext}`);
  const absolute = path.join(mediaRoot(), relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, buffer);
  return { filePath: relative, fileUrl: toMediaUrl(relative) };
}

/** 画布传来的媒体地址转本地文件；starmix-media 与 file:// 都能还原，其他来源不接管。 */
function resolveReferenceFiles(urls: string[] | undefined): string[] {
  if (!urls?.length) return [];
  return urls.map((url) => {
    const file = fileFromMediaUrl(url);
    if (!file) throw new Error(`参考素材不可用：${url}`);
    return file;
  });
}

export async function generateAiCanvasImage(input: AiCanvasImageInput): Promise<AiCanvasMediaResult> {
  const prompt = input.prompt.trim();
  if (!prompt) throw new Error('请先填写图片提示词');

  const { provider, apiKey } = imageProvider(input.providerId ?? null);
  const style = getProjectAssetStyle(input.projectId);
  const fullPrompt = [prompt, style.prompt].filter(Boolean).join('\n\n');
  const aspectRatio = input.aspectRatio || '16:9';
  const imageSize = input.imageSize || '1K';
  const images = await Promise.all(resolveReferenceFiles(input.referenceUrls).map((file) => imageDataUrl(file)));
  const baseUrl = provider.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  controllers.set(input.requestId, controller);

  const job = beginAiCanvasJob({
    requestId: input.requestId,
    kind: 'image',
    projectId: input.projectId,
    nodeId: input.nodeId,
    providerName: provider.name,
    model: provider.model,
    baseUrl: provider.baseUrl,
  });
  job.log(`参数：${aspectRatio} · ${imageSize} · 参考图 ${images.length} 张`);

  const operation = (async (): Promise<AiCanvasMediaResult> => {
    try {
      job.log('提交图片任务');
      const taskId = await submitTask(
        { providerId: provider.id, providerName: provider.name, baseUrl, apiKey, model: provider.model },
        { model: provider.model, prompt: fullPrompt, images, aspectRatio, imageSize, replyType: 'async' },
      );
      job.log(`任务已提交：${taskId}`);
      let lastPoll = '';
      const remote = await waitForTask(
        { providerId: provider.id, providerName: provider.name, baseUrl, apiKey, model: provider.model },
        taskId,
        {
          noun: '图片',
          intervalMs: POLL_INTERVAL_MS,
          timeoutMs: IMAGE_WAIT_MS,
          signal: controller.signal,
          onPoll: (poll, elapsedMs) => {
            const line = `查询：${poll.status}${poll.percent === null ? '' : ` ${poll.percent}%`}`
              + `${poll.message ? ` · ${sanitize(poll.message, apiKey)}` : ''} · ${Math.round(elapsedMs / 1000)}s`;
            if (line === lastPoll) return;
            lastPoll = line;
            job.log(line);
          },
        },
      );
      job.log('出图完成，开始下载');
      const response = await fetch(remote, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]),
      });
      if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) throw new Error('图片下载回来是空的');

      const mime = response.headers.get('content-type') || 'image/png';
      const saved = await saveOutput(input.projectId, buffer, extOf(mime, '.png'));
      const size = nativeImage.createFromBuffer(buffer).getSize();
      job.log(`已保存：${saved.filePath}`);
      return {
        ...saved,
        providerName: provider.name,
        width: size.width || undefined,
        height: size.height || undefined,
      };
    } finally {
      controllers.delete(input.requestId);
    }
  })();

  const settled = operation.then(
    (result) => {
      finishAiCanvasJob(input.requestId, { state: 'done', result });
      return result;
    },
    (error) => {
      const described = describeFetchFailure(error);
      const message = described ? `「${provider.name}」${described}` : (error instanceof Error ? error.message : String(error));
      if (controller.signal.aborted) finishAiCanvasJob(input.requestId, { state: 'cancelled' });
      else {
        job.log(`失败：${sanitize(message, apiKey)}`);
        finishAiCanvasJob(input.requestId, { state: 'error', error: message });
      }
      throw described ? new Error(message) : error;
    },
  );
  trackAiCanvasJobPromise(input.requestId, settled);
  return settled;
}

export async function generateAiCanvasVideo(input: AiCanvasVideoInput): Promise<AiCanvasMediaResult> {
  const prompt = input.prompt.trim();
  if (!prompt) throw new Error('请先填写视频提示词');

  const { provider, apiKey } = videoProvider(input.providerId ?? null);
  const backendId = provider.params.videoBackend ?? 'api';
  const modelName = provider.model || '';
  const knownModel = backendId === 'comfy' ? null : videoModelOf(modelName);

  let durationSeconds: number;
  let ratio: string;
  let resolution: string;
  if (knownModel) {
    const normalized = normalizeVideoSettings(knownModel, {
      durationSeconds: input.durationSeconds ?? 5,
      resolution: input.resolution,
      aspectRatio: input.aspectRatio,
    });
    if (normalized.problems.length > 0) throw new Error(normalized.problems[0]);
    durationSeconds = normalized.durationSeconds;
    ratio = normalized.aspectRatio;
    resolution = normalized.resolution;
  } else {
    const caps = backendId === 'comfy' ? comfyCapsOf(provider.params.videoMaxSeconds) : capsOf(modelName, provider.params.videoMaxSeconds);
    const raw = ratioOf(input.aspectRatio ?? '16:9', caps.ratioMode);
    ratio = raw.value;
    resolution = input.resolution ?? caps.resolution;
    durationSeconds = Number(input.durationSeconds ?? 5);
    if (!Number.isFinite(durationSeconds) || durationSeconds > caps.maxSeconds) {
      throw new Error(`当前服务单次最多支持 ${caps.maxSeconds} 秒`);
    }
  }

  const style = input.skipStyle ? { prompt: '' } : getProjectAssetStyle(input.projectId);
  const fullPrompt = [prompt, style.prompt].filter(Boolean).join('\n\n');
  const referenceFiles = resolveReferenceFiles(input.referenceUrls);
  const firstFrame = input.firstFrameUrl ? fileFromMediaUrl(input.firstFrameUrl) : null;
  const lastFrame = input.lastFrameUrl ? fileFromMediaUrl(input.lastFrameUrl) : null;
  // Comfy 后端不吃独立首尾帧参数，把它们并进参考图，避免素材被静默丢掉。
  const referenceImages = backendId === 'comfy'
    ? [...referenceFiles, ...(firstFrame ? [firstFrame] : []), ...(lastFrame ? [lastFrame] : [])]
    : referenceFiles;
  const request: VideoRequest = {
    prompt: fullPrompt,
    durationSeconds,
    aspectRatio: ratio,
    resolution,
    model: modelName,
    referenceImages,
    referenceAudios: [],
    firstFrame: backendId !== 'comfy' ? firstFrame : null,
    lastFrame: backendId !== 'comfy' ? lastFrame : null,
  };
  const backend = videoBackendOf(backendId);
  const blocked = backend.check(request);
  if (blocked) throw new Error(blocked);

  const controller = new AbortController();
  controllers.set(input.requestId, controller);

  const job = beginAiCanvasJob({
    requestId: input.requestId,
    kind: 'video',
    projectId: input.projectId,
    nodeId: input.nodeId,
    providerName: provider.name,
    model: provider.model,
    baseUrl: provider.baseUrl,
  });
  job.log(`参数：${backendId} · ${durationSeconds}s · ${resolution} · ${ratio} · 参考图 ${referenceImages.length} 张`);

  let lastProgress = '';
  const operation = (async (): Promise<AiCanvasMediaResult> => {
    try {
      const result = await backend.generate(
        {
          providerId: provider.id,
          providerName: provider.name,
          baseUrl: provider.baseUrl.replace(/\/+$/, ''),
          apiKey,
          model: provider.model,
          params: provider.params,
          signal: controller.signal,
        },
        request,
        (progress) => {
          const line = `${progress.percent > 0 ? `${Math.round(progress.percent)}% ` : ''}${progress.note ?? ''}`.trim();
          if (!line || line === lastProgress) return;
          lastProgress = line;
          job.log(line);
        },
        { onAccepted: (taskId) => job.log(`任务已提交：${taskId}`) },
      );
      const saved = await saveOutput(input.projectId, result.buffer, result.ext);
      job.log(`已保存：${saved.filePath}`);
      return {
        ...saved,
        providerName: provider.name,
        width: result.width ?? undefined,
        height: result.height ?? undefined,
        durationMs: result.durationMs ?? undefined,
      };
    } finally {
      controllers.delete(input.requestId);
    }
  })();

  const settled = operation.then(
    (result) => {
      finishAiCanvasJob(input.requestId, { state: 'done', result });
      return result;
    },
    (error) => {
      const described = describeFetchFailure(error);
      const message = described ? `「${provider.name}」${described}` : (error instanceof Error ? error.message : String(error));
      if (controller.signal.aborted) finishAiCanvasJob(input.requestId, { state: 'cancelled' });
      else {
        job.log(`失败：${sanitize(message, apiKey)}`);
        finishAiCanvasJob(input.requestId, { state: 'error', error: message });
      }
      throw described ? new Error(message) : error;
    },
  );
  trackAiCanvasJobPromise(input.requestId, settled);
  return settled;
}
