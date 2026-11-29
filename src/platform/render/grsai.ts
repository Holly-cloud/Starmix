// Grsai 的异步任务协议（图像与视频共用同一套）：
//   POST {base}/v1/api/generate   → { id, status }
//   GET  {base}/v1/api/result?id= → { status, results:[{url}], progress?, failure_reason? }
// 状态：running / succeeded / failed / violation（后三个是终态）。
//
// 换厂商时只改这个文件；调用方（imagegen / videogen）不关心协议细节。

import { sanitize } from './providers';

export interface GrsaiTarget {
  providerId: string;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface GrsaiPoll {
  status: string;
  url: string | null;
  message: string | null;
  /** 服务没给就是 null，调用方按时间自己估 */
  percent: number | null;
}

const SUBMIT_TIMEOUT = 30_000;
const POLL_TIMEOUT = 30_000;

export async function submitTask(
  target: GrsaiTarget,
  body: Record<string, unknown>,
  timeoutMs = SUBMIT_TIMEOUT,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${target.baseUrl}/v1/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${target.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`连不上「${target.providerName}」：${target.baseUrl}（${sanitize(detail, target.apiKey)}）`);
  }

  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(`「${target.providerName}」返回 ${response.status}：${sanitize(text, target.apiKey)}`);
  }
  let payload: { id?: unknown; data?: { id?: unknown } };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    throw new Error(`「${target.providerName}」返回的不是 JSON：${sanitize(text, target.apiKey)}`);
  }
  const id = payload.id ?? payload.data?.id;
  if (typeof id !== 'string' || !id) {
    throw new Error(`「${target.providerName}」没有返回任务 id：${sanitize(text, target.apiKey)}`);
  }
  return id;
}

export async function pollTask(target: GrsaiTarget, taskId: string): Promise<GrsaiPoll> {
  const url = `${target.baseUrl}/v1/api/result?id=${encodeURIComponent(taskId)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { authorization: `Bearer ${target.apiKey}` },
      signal: AbortSignal.timeout(POLL_TIMEOUT),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`查询任务状态失败：${sanitize(detail, target.apiKey)}`);
  }

  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(`「${target.providerName}」查询失败 ${response.status}：${sanitize(text, target.apiKey)}`);
  }
  let payload: {
    status?: unknown;
    progress?: unknown;
    results?: Array<{ url?: unknown }>;
    failure_reason?: unknown;
    error?: unknown;
  };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    throw new Error(`「${target.providerName}」返回的不是 JSON：${sanitize(text, target.apiKey)}`);
  }

  const status = typeof payload.status === 'string' ? payload.status : 'unknown';
  const first = payload.results?.[0]?.url;
  const rawPercent = Number(payload.progress);
  const message =
    typeof payload.failure_reason === 'string'
      ? payload.failure_reason
      : typeof payload.error === 'string'
        ? payload.error
        : null;
  return {
    status,
    url: typeof first === 'string' ? first : null,
    message,
    percent: Number.isFinite(rawPercent) ? Math.max(0, Math.min(100, Math.round(rawPercent))) : null,
  };
}

/** 轮询到终态，返回文件地址（results[0].url） */
export async function waitForTask(
  target: GrsaiTarget,
  taskId: string,
  options: {
    noun: string;
    intervalMs: number;
    timeoutMs: number;
    signal?: AbortSignal;
    onPoll?: (poll: GrsaiPoll, elapsedMs: number) => void;
  },
): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < options.timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, options.intervalMs));
    if (options.signal?.aborted) throw new Error('已取消');
    const poll = await pollTask(target, taskId);
    options.onPoll?.(poll, Date.now() - started);

    if (poll.status === 'succeeded') {
      if (!poll.url) throw new Error(`任务已成功，但没有返回${options.noun}地址`);
      return poll.url;
    }
    if (poll.status === 'failed' || poll.status === 'violation') {
      throw new Error(
        poll.status === 'violation'
          ? `服务判定内容违规，没有生成${options.noun}。改一改描述再试`
          : `生成失败：${poll.message ?? '服务没有给出原因'}`,
      );
    }
  }
  throw new Error(
    `超过 ${Math.round(options.timeoutMs / 60_000)} 分钟还没出${options.noun}，任务可能卡住了（服务端可能仍在跑，稍后可在服务后台确认）`,
  );
}

/** 下载产物：按 content-type 推扩展名，别把 mp4 写成 .bin */
export function extOf(contentType: string | null, fallback: string): string {
  const type = (contentType ?? '').toLowerCase();
  if (type.includes('mp4')) return '.mp4';
  if (type.includes('webm')) return '.webm';
  if (type.includes('quicktime')) return '.mov';
  if (type.includes('jpeg') || type.includes('jpg')) return '.jpg';
  if (type.includes('webp')) return '.webp';
  if (type.includes('png')) return '.png';
  return fallback;
}
