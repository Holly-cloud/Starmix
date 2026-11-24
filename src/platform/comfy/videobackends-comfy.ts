// 视频后端：本地 ComfyUI。
//
// 协议：
//   POST /prompt  { prompt: <API格式工作流>, client_id }  → { prompt_id, node_errors }
//   WS   /ws?clientId=<同一个 client_id>                → executing 事件，node=null 表示跑完
//   GET  /history/{prompt_id}                           → outputs 里列产物
//   GET  /view?filename=&subfolder=&type=               → 取产物字节
//
// 两个必须记住的坑：
//   1. client_id 在 /prompt 和 /ws 两处要同一个，否则收不到自己的进度；
//   2. 完成判定是 executing 且 data.node === null，不是 status 事件。
//
// 工作流来源：resources/comfy-workflows/minimax_h3_i2v.json（API 格式，内置唯一一套）。
// 文件里的值就是默认值，只有六个位置由 Starmix 写：提示词、时长、首帧图、
// 画幅、加速模式、加速步数。规则本体在 h3-i2v.ts。

import { randomUUID } from 'node:crypto';
import { fetchObjectInfo, uploadComfyImage } from './comfy-client';
import { resolveComfyBase } from './comfy-base';
import { loadConfig } from '../config/config';
import {
  H3_NEEDS_FIRST_FRAME,
  H3_WORKFLOW_ID,
  H3_WORKFLOW_NAME,
  applyH3Values,
  loadH3Workflow,
  matchAspectOption,
  resolutionAspectOptions,
} from './h3-i2v';

import { sanitize } from '../core/sanitize';
import type {
  VideoBackend,
  VideoBackendContext,
  VideoProgress,
  VideoRequest,
  VideoResult,
  VideoTestResult,
} from '../video/videobackends';

/** 单次生成的等待上限：实测 RTX 4070 出图约 290 秒，视频更慢 */
const MAX_WAIT_MS = 30 * 60_000;
const SUBMIT_TIMEOUT = 60_000;
const DOWNLOAD_TIMEOUT = 10 * 60_000;

/** 产物条目 */
interface ComfyProduct {
  filename: string;
  subfolder: string;
  type: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

/**
 * 从 outputs 里找出视频产物。
 *
 * 注意：入参是 outputs 本身（history 里 outputs 那一层），不是 history 条目。
 *
 * 关键：ComfyUI 的 SaveVideo 节点把视频放在 **images** 数组里，
 * 不是 videos。所以判别要看 metadata.kind，不能看数组名也不能只看后缀。
 */
function pickVideo(outputs: Record<string, unknown>): ComfyProduct | null {
  const nodes = outputs as Record<
    string,
    { images?: unknown[]; gifs?: unknown[]; videos?: unknown[]; audio?: unknown[] }
  >;

  const candidates: ComfyProduct[] = [];
  for (const nodeOut of Object.values(nodes)) {
    for (const list of [nodeOut.videos, nodeOut.gifs, nodeOut.images]) {
      const items = (list ?? []) as Array<{
        filename?: string;
        subfolder?: string;
        type?: string;
        format?: string;
        metadata?: { kind?: string; width?: number; height?: number; duration?: number };
      }>;
      for (const item of items) {
        if (!item?.filename) continue;
        const meta = item.metadata;
        const isVideo =
          meta?.kind === 'video' ||
          item.format?.startsWith('video/') ||
          /\.(mp4|webm|mov|m4v)$/i.test(item.filename);
        if (!isVideo) continue;
        candidates.push({
          filename: item.filename,
          subfolder: item.subfolder ?? '',
          type: item.type ?? 'output',
          width: typeof meta?.width === 'number' ? meta.width : null,
          height: typeof meta?.height === 'number' ? meta.height : null,
          durationMs: typeof meta?.duration === 'number' ? Math.round(meta.duration * 1000) : null,
        });
      }
    }
  }
  return candidates[0] ?? null;
}

/** outputs 里到底出了什么（用来把「没找到视频」说清楚） */
function describeOutputs(outputs: Record<string, unknown>): string {
  const nodes = outputs as Record<
    string,
    { images?: unknown[]; gifs?: unknown[]; videos?: unknown[]; audio?: unknown[] }
  >;
  const kinds: string[] = [];
  for (const nodeOut of Object.values(nodes)) {
    for (const [kind, list] of Object.entries({
      图片: nodeOut.images,
      动图: nodeOut.gifs,
      视频: nodeOut.videos,
      音频: nodeOut.audio,
    })) {
      if (!Array.isArray(list) || !list.length) continue;
      // 视频其实也放在 images 里，靠 metadata 才知道是视频
      const real = list.filter((item) => {
        const meta = (item as { metadata?: { kind?: string } }).metadata;
        return meta?.kind !== 'video';
      });
      if (real.length) kinds.push(`${kind}${real.length} 个`);
    }
  }
  return kinds.length ? kinds.join('、') : '什么都没有';
}

/** 这套工作流只吃一张首帧图；多给的在进度里说清楚用了哪张 */
const EXTRA_REFERENCE_NOTE = '这套工作流只吃一张首帧图，多的没用上，已用第一张';

export const comfyVideoBackend: VideoBackend = {
  id: 'comfy',

  check(request: VideoRequest): string | null {
    if (request.durationSeconds <= 0) return '这一段的时长不对';
    if (!request.referenceImages.length) return H3_NEEDS_FIRST_FRAME;
    return null;
  },

  async generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
    _options = {},
  ): Promise<VideoResult> {
    onProgress({ percent: 2, note: '连 ComfyUI' });
    const base = await resolveComfyBase(ctx.params.comfySshHost);

    // 防御：直接调 generate 的调用方（不经 check）也要被拦住
    if (!request.referenceImages.length) throw new Error(H3_NEEDS_FIRST_FRAME);

    onProgress({ percent: 4, note: '上传首帧图' });
    const image = await uploadComfyImage(base, request.referenceImages[0]);
    if (request.referenceImages.length > 1) onProgress({ percent: 4, note: EXTRA_REFERENCE_NOTE });

    // 画幅要写完整串（`16:9 (Widescreen)`），选项从 ComfyUI 那边读，不靠猜
    const objectInfo = await fetchObjectInfo(base);
    const options = resolutionAspectOptions(objectInfo);
    const aspect = matchAspectOption(options, request.aspectRatio);
    if (!aspect) {
      throw new Error(
        options.length
          ? `这个 ComfyUI 的画幅里没有 ${request.aspectRatio}，可选：${options.join('、')}`
          : `读不到 ComfyUI 的画幅选项，确认 ResolutionSelector 节点可用`,
      );
    }

    const settings = loadConfig().comfy;
    const api = loadH3Workflow();
    const applied = applyH3Values(api, {
      prompt: request.prompt,
      durationSeconds: request.durationSeconds,
      aspectRatio: aspect,
      image,
      turboMode: settings.turboMode,
      turboSteps: settings.turboSteps,
    });
    onProgress({ percent: 5, note: '参数已写入工作流' });
    for (const item of applied.filled) {
      const title = api[item.nodeId]?._meta?.title || item.nodeId;
      onProgress({ percent: 5, note: `${item.label}：${title}.${item.field}` });
    }
    for (const note of applied.notes) onProgress({ percent: 5, note });

    const clientId = randomUUID();

    // 提交
    onProgress({ percent: 6, note: '提交工作流' });
    const submit = await fetch(`${base}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: api, client_id: clientId }),
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(SUBMIT_TIMEOUT)]),
    });
    const submitText = await submit.text();
    if (!submit.ok) {
      throw new Error(`ComfyUI 拒绝了工作流（HTTP ${submit.status}）：${submitText.slice(0, 300)}`);
    }
    let submitted: { prompt_id?: string; node_errors?: Record<string, unknown> };
    try {
      submitted = JSON.parse(submitText) as typeof submitted;
    } catch {
      throw new Error(`ComfyUI 返回的不是 JSON：${submitText.slice(0, 200)}`);
    }
    const promptId = submitted.prompt_id;
    if (!promptId) throw new Error('ComfyUI 没有返回 prompt_id');
    const nodeErrors = submitted.node_errors ?? {};
    if (Object.keys(nodeErrors).length) {
      const first = Object.values(nodeErrors)[0] as { errors?: Array<{ message?: string }> } | undefined;
      const detail = first?.errors?.[0]?.message ?? JSON.stringify(nodeErrors).slice(0, 200);
      throw new Error(`工作流里有节点不合法：${detail}`);
    }

    // 监听
    onProgress({ percent: 10, note: '渲染中' });
    await waitForExecution(base, clientId, promptId, ctx.signal, (percent, note) => {
      onProgress({ percent, note });
    });

    // 取产物
    onProgress({ percent: 92, note: '取回产物' });
    // 注意两个坑：
    // 1. ComfyUI 0.43 的 /history/{prompt_id} 会返回空响应，
    //    只能走 /history 全量查询再按 prompt_id 自己挑。
    // 2. WS 报完成时，history 里**还没写入**这条记录（实测要等几十秒），
    //    所以要轮询等它出现，不能查一次就放弃。
    const outputs = await waitForHistoryOutputs(base, promptId, ctx.signal);
    const product = pickVideo(outputs);
    if (!product) {
      throw new Error(
        `工作流跑完了，但没有视频产物（出了${describeOutputs(outputs)}）。这个工作流可能不是出视频的。`,
      );
    }

    const url = `${base}/view?filename=${encodeURIComponent(product.filename)}&subfolder=${encodeURIComponent(product.subfolder)}&type=${encodeURIComponent(product.type)}`;
    const response = await fetch(url, {
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT)]),
    });
    if (!response.ok) throw new Error(`取产物失败（HTTP ${response.status}）`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) throw new Error('产物是空的');

    const ext = /\.webm$/i.test(product.filename) ? '.webm' : '.mp4';
    return {
      buffer,
      ext,
      taskId: promptId,
      remoteUrl: null,
      width: product.width,
      height: product.height,
      durationMs: product.durationMs ?? request.durationSeconds * 1000,
      workflow: {
        id: H3_WORKFLOW_ID,
        name: H3_WORKFLOW_NAME,
        // 这是填好参数之后、真正提交出去的那份
        api: api as unknown as Record<string, unknown>,
        // 现在没有「用户改过的参数」这回事，字段留着给画布快照读
        overrides: {},
        referenceImages: [image],
      },
    };
  },

  async test(ctx: VideoBackendContext): Promise<VideoTestResult> {
    const sshTarget = ctx.params.comfySshHost;
    if (!sshTarget) {
      return { ok: false, latencyMs: null, message: '没填 ComfyUI 地址', detail: null };
    }

    const started = Date.now();
    try {
      const base = await resolveComfyBase(sshTarget);
      const response = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`ComfyUI 返回 HTTP ${response.status}，请确认填写的是运行中的 ComfyUI 服务地址`);
      const stats = await response.json() as { system?: { comfyui_version?: string; os?: string }; devices?: unknown[] };
      if (!stats?.system || !Array.isArray(stats.devices)) throw new Error('该地址返回的不是 ComfyUI 系统信息，请检查服务地址');
      const version = stats.system?.comfyui_version ?? '未知';
      const latencyMs = Date.now() - started;
      return {
        ok: true,
        latencyMs,
        message: `连上了，ComfyUI ${version}（${latencyMs} 毫秒）`,
        detail: '视频走内置工作流（MiniMax H3 图生视频）',
      };
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      return { ok: false, latencyMs: null, message: '连不上 ComfyUI：确认它已启动，且地址与浏览器访问地址一致', detail: sanitize(detail, '') };
    }
  },
};

/**
 * 等这条任务出现在 history 里。
 *
 * WS 报「跑完了」和 history 里出现记录之间有一段延迟（实测几十秒），
 * 所以这里轮询等，而不是查一次就放弃。
 */
async function waitForHistoryOutputs(
  base: string,
  promptId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 180_000;
  let sawEntry = false;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new Error('已取消生成，没有写入任何文件');
    try {
      // max_items 限制条数，免得历史攒多了响应体太大
      const raw = await fetch(`${base}/history?max_items=50`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      }).then((r) => r.json() as Promise<Record<string, unknown>>);
      const entry = raw[promptId] as
        | { outputs?: Record<string, unknown>; status?: { status_str?: string; completed?: boolean } }
        | undefined;
      if (entry) {
        sawEntry = true;
        // ComfyUI 会先写一条 outputs 为空的记录，产物是之后才填进去的。
        // 空对象也是 truthy，所以必须看有没有键，不能只看 entry.outputs 存不存在。
        const outputs = entry.outputs ?? {};
        if (Object.keys(outputs).length > 0) return outputs;
        // 记录在但没产物：任务多半是失败或被中断，说清楚
        if (entry.status?.status_str === 'error') {
          throw new Error('ComfyUI 执行失败，没有产出文件');
        }
      }
    } catch (cause) {
      if (signal.aborted) throw new Error('已取消生成，没有写入任何文件');
      if (cause instanceof Error && cause.message.includes('ComfyUI 执行失败')) throw cause;
      // 网络抖一下不算失败，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(
    sawEntry
      ? '工作流跑完了，但产物一直没出现（ComfyUI 记录是空的）'
      : '工作流跑完了，但等不到产物记录（ComfyUI 没有把它写进 history）',
  );
}

/**
 * 等一次执行跑完。
 * 完成判定：executing 事件且 data.node === null。
 */
async function waitForExecution(
  base: string,
  clientId: string,
  promptId: string,
  signal: AbortSignal,
  onProgress: (percent: number, note: string | null) => void,
): Promise<void> {
  const url = `${base.replace(/^http/, 'ws')}/ws?clientId=${clientId}`;
  const socket = new WebSocket(url);
  const deadline = Date.now() + MAX_WAIT_MS;

  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      try {
        socket.close();
      } catch {
        /* 已经关了 */
      }
      // close() 是礼貌地握手关闭：对方不回 close 帧就永远挂着。
      // 给一个兜底，超时后直接断开，别让它拖住后面的流程。
      const killer = setTimeout(() => {
        try {
          socket.close(1001, 'cleanup');
        } catch {
          /* 已经关了 */
        }
      }, 2000);
      killer.unref?.();
    };

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('ComfyUI 执行超时'));
    }, Math.max(1000, deadline - Date.now()));

    const onAbort = (): void => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('已取消生成，没有写入任何文件'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    socket.addEventListener('message', (event: MessageEvent) => {
      let msg: { type?: string; data?: { node?: number | null; prompt_id?: string; exception_message?: string; node_type?: string } };
      try {
        msg = JSON.parse(String(event.data)) as typeof msg;
      } catch {
        return;
      }
      const data = msg.data ?? {};

      if (msg.type === 'executing' && data.prompt_id === promptId) {
        if (data.node === null) {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          cleanup();
          resolve();
        } else {
          // 按时间爬进度，不假装知道真实百分比
          const spent = (Date.now() - (deadline - MAX_WAIT_MS)) / MAX_WAIT_MS;
          onProgress(Math.min(88, Math.round(10 + spent * 78)), null);
        }
      } else if (msg.type === 'execution_error' && data.prompt_id === promptId) {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        cleanup();
        reject(
          new Error(
            `ComfyUI 执行出错${data.node_type ? `（${data.node_type}）` : ''}：${data.exception_message ?? '未知错误'}`,
          ),
        );
      }
    });

    socket.addEventListener('error', () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      cleanup();
      reject(new Error('连不上 ComfyUI 的进度通道'));
    });
  });
}
