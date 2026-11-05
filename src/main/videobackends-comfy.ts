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
// 工作流来源：userData/comfy-workflows/<id>.json，存 API 格式。
// 槽位（提示词、时长、画幅）按字段语义找节点，不硬编码节点 ID。

import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ApiWorkflow, ObjectInfo } from '../shared/comfyui-workflow';
import { userDataRoot } from './app-paths';
import { COMFY_REMOTE_PORT, ensureTunnel, parseSshTarget } from './comfy-tunnel';
import { sanitize } from './sanitize';
import type {
  VideoBackend,
  VideoBackendContext,
  VideoProgress,
  VideoRequest,
  VideoResult,
  VideoTestResult,
} from './videobackends';

/** 单次生成的等待上限：实测 RTX 4070 出图约 290 秒，视频更慢 */
const MAX_WAIT_MS = 30 * 60_000;
const SUBMIT_TIMEOUT = 60_000;
const DOWNLOAD_TIMEOUT = 10 * 60_000;

/** 工作流模板放在用户数据目录，可自行编辑 */
export function comfyWorkflowsDir(): string {
  return path.join(userDataRoot(), 'comfy-workflows');
}

/**
 * 内置模板目录（打包后是 process.resourcesPath/comfy-workflows）。
 * 和技能一样：内置的当底，用户目录里的优先。
 */
function builtinWorkflowsDir(): string | null {
  // Electron 不可用时（自检脚本）退回当前目录
  const packaged = app?.isPackaged ?? false;
  const appPath = app?.getAppPath?.() ?? process.cwd();
  const candidates = packaged
    ? [path.join(process.resourcesPath, 'comfy-workflows')]
    : [path.join(appPath, 'resources', 'comfy-workflows'), path.join(process.cwd(), 'resources', 'comfy-workflows')];
  return candidates.find((dir) => existsSync(dir)) ?? null;
}

/** 工作流模板清单 */
export interface ComfyWorkflowInfo {
  id: string;
  name: string;
  /** 这个模板是不是视频工作流（决定能不能用于「画」） */
  kind: 'image' | 'video' | 'unknown';
  /** 内置的还是用户自己的 */
  builtin: boolean;
}

export function listComfyWorkflows(): ComfyWorkflowInfo[] {
  const seen = new Set<string>();
  const out: ComfyWorkflowInfo[] = [];

  // 用户目录优先（能覆盖内置的同名模板）
  for (const [dir, builtin] of [
    [comfyWorkflowsDir(), false],
    [builtinWorkflowsDir(), true],
  ] as const) {
    if (!dir || !existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.replace(/\.json$/, '');
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const raw = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Record<string, unknown>;
        out.push({ id, name: id, kind: classifyWorkflow(raw), builtin });
      } catch {
        out.push({ id, name: id, kind: 'unknown', builtin });
      }
    }
  }
  return out;
}

/** 从工作流里看出是图还是视频：看有没有视频输出节点 */
function classifyWorkflow(api: Record<string, unknown>): 'image' | 'video' | 'unknown' {
  const types = Object.values(api)
    .map((node) => (node as { class_type?: string } | null)?.class_type ?? '')
    .join(' ');
  if (/VHS_VideoCombine|VideoCombine|SaveVideo|VideoHelper/i.test(types)) return 'video';
  if (/SaveImage|SaveAnimated/i.test(types)) return 'image';
  return 'unknown';
}

function loadWorkflow(id: string): ApiWorkflow {
  // 用户目录优先，内置的当底
  const candidates = [
    path.join(comfyWorkflowsDir(), `${id}.json`),
    ...(builtinWorkflowsDir() ? [path.join(builtinWorkflowsDir()!, `${id}.json`)] : []),
  ];
  const file = candidates.find((item) => existsSync(item));
  if (!file) {
    throw new Error(`找不到 ComfyUI 工作流「${id}」，在 ${comfyWorkflowsDir()} 里放一个 ${id}.json`);
  }
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  // 存的时候可以直接是 API 格式，也可以是 { prompt: {...} } 包一层
  const api =
    raw && typeof raw === 'object' && 'prompt' in (raw as Record<string, unknown>)
      ? ((raw as { prompt: ApiWorkflow }).prompt ?? {})
      : (raw as ApiWorkflow);
  if (!api || typeof api !== 'object' || !Object.keys(api).length) {
    throw new Error(`工作流「${id}」是空的`);
  }
  return api;
}

/**
 * 按字段语义找节点并填值。
 * 不硬编码节点 ID：不同工作流的节点号不一样，但字段名是稳定的。
 */
function fillSlots(api: ApiWorkflow, request: VideoRequest, objectInfo: ObjectInfo | null): string[] {
  const warnings: string[] = [];
  const entries = Object.entries(api);

  // ── 提示词 ──
  // 找 prompt/text/positive 且不是 negative 的字符串字段
  const promptTargets = entries.filter(([, node]) =>
    Object.entries(node.inputs ?? {}).some(
      ([key, value]) =>
        typeof value === 'string' &&
        !/negative/i.test(key) &&
        /prompt|text|positive|caption/i.test(key),
    ),
  );
  if (!promptTargets.length) {
    warnings.push('工作流里没有找到提示词字段，生成出来的画面不会跟着提示词走');
  }
  for (const [, node] of promptTargets) {
    const key = Object.keys(node.inputs).find(
      (k) =>
        typeof node.inputs[k] === 'string' &&
        !/negative/i.test(k) &&
        /prompt|text|positive|caption/i.test(k),
    );
    if (key) node.inputs[key] = request.prompt;
  }

  // ── 时长 ──
  // 两种写法：直接叫 duration/length/seconds 的字段，
  // 或者一个只装着「秒数」的 PrimitiveFloat / PrimitiveInt 节点。
  let durationFilled = false;
  for (const [, node] of entries) {
    for (const key of Object.keys(node.inputs)) {
      const value = node.inputs[key];
      if (typeof value !== 'number') continue;
      if (/duration|seconds|dur\b|length/i.test(key)) {
        node.inputs[key] = request.durationSeconds;
        durationFilled = true;
      }
    }
  }
  if (!durationFilled) {
    for (const [, node] of entries) {
      if (!/^Primitive(Float|Int|String)$/.test(node.class_type)) continue;
      const value = node.inputs.value;
      if (typeof value !== 'number') continue;
      // 这个节点的标签里带时长/秒，才动它
      const title = node._meta?.title ?? '';
      if (/时长|秒|duration|length/i.test(title)) {
        node.inputs.value = request.durationSeconds;
        durationFilled = true;
        break;
      }
    }
  }

  // ── 画幅 ──
  // 优先填 aspect_ratio 这类字符串槽（工作流自带的换算最准），
  // 没有才退到直接改 width/height。
  let ratioFilled = false;
  for (const [, node] of entries) {
    const def = objectInfo?.[node.class_type];
    for (const key of Object.keys(node.inputs)) {
      const value = node.inputs[key];
      if (typeof value !== 'string') continue;
      if (!/aspect|ratio/i.test(key)) continue;
      // 候选列表在 object_info 里，没有就按前缀换
      const options = (def?.input?.required?.[key] as { options?: string[] } | undefined)?.options ?? null;
      const next = matchRatioOption(value, request.aspectRatio, options);
      if (next !== value && options && !options.includes(next)) {
        warnings.push(`画幅 ${request.aspectRatio} 不在这个工作流支持的范围内，仍用 ${value}`);
      }
      node.inputs[key] = next;
      ratioFilled = true;
    }
  }
  if (!ratioFilled) {
    const ratio = parseRatio(request.aspectRatio);
    for (const [, node] of entries) {
      for (const key of Object.keys(node.inputs)) {
        const value = node.inputs[key];
        if (typeof value !== 'number') continue;
        if (key === 'width') node.inputs[key] = ratio.width;
        if (key === 'height') node.inputs[key] = ratio.height;
      }
    }
  }

  return warnings;
}

/**
 * 工作流的 aspect_ratio 是下拉选项（如 '16:9 (Widescreen)'），
 * 要在候选里找最接近用户要的比例，而不是硬塞 '16:9'（那样节点不认）。
 *
 * @param current 工作流里原来的值（形如 '16:9 (Widescreen)'）
 * @param wanted 用户要的画幅（如 '16:9'）
 * @param options 候选列表，来自 object_info；没有就用当前值
 */
function matchRatioOption(current: string, wanted: string, options: string[] | null): string {
  const target = String(wanted || '').replace(/\s/g, '');
  const list = options?.length ? options : null;

  if (list) {
    // 先找比例完全一致的
    const exact = list.find((option) => option.replace(/\s/g, '').startsWith(`${target} (`));
    if (exact) return exact;
    const loose = list.find((option) => option.replace(/\s/g, '').startsWith(target));
    if (loose) return loose;
    // 找不到就用当前值，但把话说清楚（由调用方加提示）
    return current;
  }

  // 没有候选信息：只能按前缀换
  const hit = current.match(/^(\d+:\d+)/);
  if (!hit) return current;
  return current.startsWith(`${target} `) ? current : `${target} ${current.slice(hit[0].length + 1)}`;
}

/** 画幅比例 → 像素宽高（按 1024 基准边） */
function parseRatio(aspect: string): { width: number; height: number } {
  const text = String(aspect || '16:9');
  const match = text.match(/(\d+)\s*[:x×/]\s*(\d+)/);
  if (!match) return { width: 1024, height: 576 };
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { width: 1024, height: 576 };
  const base = 1024;
  const long = Math.max(w, h);
  const scale = base / long;
  const round = (n: number): number => Math.max(64, Math.round((n * scale) / 8) * 8);
  return { width: round(w), height: round(h) };
}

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

/** 找视频工作流：优先用户指定，否则自动挑一个能出视频的 */
function resolveWorkflowId(ctx: VideoBackendContext): string {
  const wanted = ctx.params.comfyWorkflowId;
  if (wanted) return wanted;
  const video = listComfyWorkflows().find((item) => item.kind === 'video');
  if (!video) {
    throw new Error(
      `还没有视频工作流。在 ${comfyWorkflowsDir()} 放一个 API 格式的 .json，并在服务里指定用哪个`,
    );
  }
  return video.id;
}

export const comfyVideoBackend: VideoBackend = {
  id: 'comfy',

  check(request: VideoRequest): string | null {
    if (request.durationSeconds <= 0) return '这一段的时长不对';
    return null;
  },

  async generate(
    ctx: VideoBackendContext,
    request: VideoRequest,
    onProgress: (p: VideoProgress) => void,
  ): Promise<VideoResult> {
    const sshTarget = ctx.params.comfySshHost;
    if (!sshTarget) {
      throw new Error('这个 ComfyUI 服务没填 SSH 地址，不知道怎么连到它');
    }
    const parsed = parseSshTarget(sshTarget);
    if (!parsed) {
      throw new Error(`SSH 地址不合法：${sshTarget}（要写成 user@host 或 user@host:端口）`);
    }

    onProgress({ percent: 2, note: '连 ComfyUI' });
    const base = await ensureTunnel(sshTarget, COMFY_REMOTE_PORT);

    const workflowId = resolveWorkflowId(ctx);
    const api = loadWorkflow(workflowId);
    // object_info 用来查候选值（画幅选项）和校验节点类型
    const objectInfo = await fetchObjectInfo(base);
    const warnings = fillSlots(api, request, objectInfo);
    for (const warning of warnings) onProgress({ percent: 5, note: warning });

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
    };
  },

  async test(ctx: VideoBackendContext): Promise<VideoTestResult> {
    const sshTarget = ctx.params.comfySshHost;
    if (!sshTarget) return { ok: false, latencyMs: null, message: '没填 SSH 地址', detail: null };
    const parsed = parseSshTarget(sshTarget);
    if (!parsed) {
      return { ok: false, latencyMs: null, message: `SSH 地址不合法：${sshTarget}`, detail: null };
    }

    const started = Date.now();
    try {
      const base = await ensureTunnel(sshTarget, COMFY_REMOTE_PORT);
      const stats = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(15_000) }).then(
        (r) => r.json() as Promise<{ system?: { comfyui_version?: string; os?: string } }>,
      );
      const version = stats.system?.comfyui_version ?? '未知';
      const latencyMs = Date.now() - started;
      const workflows = listComfyWorkflows();
      const videoCount = workflows.filter((w) => w.kind === 'video').length;
      return {
        ok: true,
        latencyMs,
        message: `连上了，ComfyUI ${version}（${latencyMs} 毫秒）`,
        detail: videoCount > 0 ? `本机有 ${videoCount} 个视频工作流` : '本机还没有视频工作流',
      };
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      return { ok: false, latencyMs: null, message: '连不上 ComfyUI', detail: sanitize(detail, '') };
    }
  },
};

/** 拉一次节点定义；拿不到就返回 null（不阻断生成） */
async function fetchObjectInfo(base: string): Promise<ObjectInfo | null> {
  try {
    const response = await fetch(`${base}/object_info`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    return (await response.json()) as ObjectInfo;
  } catch {
    return null;
  }
}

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
