// 最小的大模型客户端：只认 OpenAI Chat Completions 协议。
// 换厂商不换代码——DeepSeek、Moonshot、通义兼容模式、智谱、OpenAI 都是这个形状。
// 用哪个服务由 task 决定，见 providers.ts。

import type { LlmTask } from '../contract';
import { resolveFrozenLlm, resolveLlm, sanitize } from './providers';
import type { ResolvedLlm } from './providers';
import { startLlmStream } from './llm-streams';

export interface ChatRequest {
  task: LlmTask;
  system: string;
  user: string;
  /** 随问题一起发的图片，data URL；只有看图的任务才会用到 */
  images?: readonly string[];
  temperature?: number;
  /** 特殊任务的显式上限；会覆盖服务配置。 */
  maxTokens?: number;
  /** 服务未设置最大输出时使用；资产任务应优先尊重服务配置。 */
  defaultMaxTokens?: number;
  timeoutMs?: number;
}

/** 一次请求的实际开销；拆镜按段留痕，用来回答「慢在思考还是慢在正文」 */
export interface LlmUsage {
  durationMs: number;
  contentChars: number;
  reasoningChars: number;
}

export interface ChatOptions {
  target?: Omit<ResolvedLlm, 'apiKey'>;
  /** 外部取消：用户点了「取消」 */
  signal?: AbortSignal;
  /** 传了就走流式：每收到一段正文回调一次「已收到的字数」 */
  onProgress?: (chars: number) => void;
  /** 收到响应头或流式字节；推理阶段没有正文时也能报告线路活动。 */
  onActivity?: () => void;
  /** 顶栏「LLM 输出」里显示的任务名与上下文；只在流式请求时生效。 */
  monitor?: { label: string; detail?: string | null; key?: string | null };
  /** 成功返回前报一次用量；失败与取消不报 */
  onUsage?: (usage: LlmUsage) => void;
}

const TASK_LABEL: Record<LlmTask, string> = {
  'asset-extract': '资产抽取',
  'shot-split': '分镜生成',
  'script-check': '剧本校验',
  'script-adapt': '剧本转换',
  'chapter-detect': '章节识别',
  'asset-prompt': '视觉细节展开',
  'scene-four-view': '场景四视图展开',
  'asset-brief': '参考图形象描述',
  'h3-prompt': 'H3 提示词转化',
};

const DEFAULT_TIMEOUT = 180_000;

/** 用户主动取消，与「超时」区分开：它不该显示成红色报错 */
export class LlmCancelledError extends Error {
  constructor(message = '已取消转换，原文没有改动') {
    super(message);
    this.name = 'LlmCancelledError';
  }
}

/** 结果未完成时停止交付，不修补括号或自动重发付费请求。 */
export class LlmOutputTruncatedError extends Error {
  readonly confirmed: boolean;
  constructor(meta: { providerName?: string; maxTokens?: number | null; task?: LlmTask; confirmed?: boolean } = {}) {
    const operation = meta.task === 'asset-prompt' ? '资产视觉细节展开' : meta.task === 'asset-extract' ? '资产抽取' : '模型请求';
    const limit = meta.maxTokens ? `本次请求上限 ${meta.maxTokens} tokens` : '本次使用服务默认输出上限';
    const prefix = meta.providerName ? `「${meta.providerName}」的` : '';
    super(`${prefix}${operation}${meta.confirmed ? '输出被长度上限截断' : '返回的 JSON 没写完，可能触及输出长度上限'}（${limit}）。请在「设置 → 模型服务」调整该服务的「最大输出」后重试`);
    this.name = 'LlmOutputTruncatedError';
    this.confirmed = meta.confirmed ?? false;
  }
}

/**
 * 带图时把 user 内容换成 OpenAI 兼容的多段结构（text + image_url）。
 * 不带图仍发纯字符串：有的兼容服务对数组形式挑剔，没必要让纯文本任务陪跑。
 */
function userContent(text: string, images?: readonly string[]): unknown {
  const list = (images ?? []).filter((url) => typeof url === 'string' && url.startsWith('data:'));
  if (!list.length) return text;
  return [
    { type: 'text', text },
    ...list.map((url) => ({ type: 'image_url', image_url: { url } })),
  ];
}

function isLengthStop(reason: unknown): boolean {
  return reason === 'length' || reason === 'max_tokens' || reason === 'max_output_tokens';
}

function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : '';
}

function responseText(body: string, apiKey: string): string {
  const text = sanitize(body, apiKey).trim();
  if (!/(?:<!doctype\s+html|<html\b|<body\b|<title\b)/i.test(text)) return text;
  // 网关错误常返回整页 HTML；只保留可读文本，避免把页面源码塞进错误卡片。
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] ?? '';
  const plain = text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  const readable = title.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return readable || plain;
}

function httpError(providerName: string, status: number, body: string, apiKey: string): Error {
  if (status === 408 || status === 504) {
    return new Error(
      `「${providerName}」返回 HTTP ${status}（网关超时）：上游服务没有在网关规定时间内返回。原文和已有剧本稿未改动，请稍后重试；也可以在「设置 → 模型服务」提高超时或更换服务`,
    );
  }
  if (status === 502 || status === 503) {
    return new Error(
      `「${providerName}」暂时不可用（HTTP ${status}）：上游服务没有正常响应。原文和已有剧本稿未改动，请稍后重试或更换服务`,
    );
  }
  const hint =
    status === 401
      ? '（API Key 无效）'
      : status === 404
        ? '（接口地址或模型名不对）'
        : status === 429
          ? '（被限流或额度不足）'
          : '';
  const detail = responseText(body, apiKey);
  return new Error(`「${providerName}」返回 ${status}${hint}${detail ? `：${detail}` : ''}`);
}

function isAbort(error: unknown): boolean {
  const name = nameOf(error);
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const cause = (error as { cause?: unknown } | null)?.cause;
  return nameOf(cause) === 'AbortError' || nameOf(cause) === 'TimeoutError';
}

/** 从一段 SSE 数据里取出增量：正文与思考分两个通道，兼容 delta / message / text 三种写法 */
function pieceOf(payload: string): { content: string; reasoning: string } {
  const empty = { content: '', reasoning: '' };
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    return empty;
  }
  const choice = (data as { choices?: Array<Record<string, unknown>> })?.choices?.[0];
  if (!choice) return empty;
  const delta = choice['delta'] as { content?: unknown; reasoning_content?: unknown } | undefined;
  const message = choice['message'] as { content?: unknown; reasoning_content?: unknown } | undefined;
  const content =
    typeof delta?.content === 'string'
      ? delta.content
      : typeof message?.content === 'string'
        ? message.content
        : typeof choice['text'] === 'string'
          ? (choice['text'] as string)
          : '';
  const reasoning = [delta?.reasoning_content, message?.reasoning_content].find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  return { content, reasoning: reasoning ?? '' };
}

interface StreamResult {
  text: string;
  /** 原始响应体：有些服务不理 stream，直接把整段 JSON 吐回来 */
  raw: string;
  truncated: boolean;
  reasoningChars: number;
}

async function readStream(
  response: Response,
  hooks: {
    onActivity: () => void;
    onChars: (chars: number) => void;
    onPiece: (piece: string) => void;
    onReasoning: (piece: string) => void;
  },
): Promise<StreamResult> {
  const body = response.body;
  if (!body) throw new Error('这个服务没有返回内容');

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let raw = '';
  let text = '';
  let truncated = false;
  let chars = 0;
  let reasoningChars = 0;

  const onLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    const piece = pieceOf(payload);
    // 思考先于正文到达，可能持续几分钟；不接出来的话界面一直是 0 字，看着像卡死
    if (piece.reasoning) {
      reasoningChars += Array.from(piece.reasoning).length;
      hooks.onReasoning(piece.reasoning);
    }
    if (piece.content) {
      text += piece.content;
      chars += Array.from(piece.content).length;
      hooks.onPiece(piece.content);
      hooks.onChars(chars);
    }
    try {
      const parsed = JSON.parse(payload) as { choices?: Array<{ finish_reason?: string }> };
      if (isLengthStop(parsed.choices?.[0]?.finish_reason)) truncated = true;
    } catch {
      // 增量本身不是 JSON 也无所谓，上面已经尽力取过文本
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // 收到任何字节都算「有进展」，用来重置空闲计时
    hooks.onActivity();
    const chunk = decoder.decode(value, { stream: true });
    raw += chunk;
    buffer += chunk;
    for (;;) {
      const index = buffer.indexOf('\n');
      if (index < 0) break;
      onLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) onLine(buffer);

  return { text, raw, truncated, reasoningChars };
}

interface CompletionResult {
  content: string;
  providerName: string;
  maxTokens: number | null | undefined;
}

/** 发一次对话请求，保留本次实际请求额度，供错误提示核对。 */
async function complete(request: ChatRequest, options: ChatOptions = {}): Promise<CompletionResult> {
  const target = options.target ? resolveFrozenLlm(options.target) : resolveLlm(request.task);
  const endpoint = `${target.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const timeoutMs = request.timeoutMs ?? target.timeoutMs ?? DEFAULT_TIMEOUT;
  const maxTokens = request.maxTokens ?? target.maxTokens ?? request.defaultMaxTokens;
  const resultOf = (content: string): CompletionResult => ({ content, providerName: target.providerName, maxTokens });
  const truncatedError = (): LlmOutputTruncatedError => new LlmOutputTruncatedError({ providerName: target.providerName, maxTokens, task: request.task, confirmed: true });
  const streaming = typeof options.onProgress === 'function';
  const startedAt = Date.now();
  const reportUsage = (contentChars: number, reasoningChars: number): void => {
    options.onUsage?.({ durationMs: Date.now() - startedAt, contentChars, reasoningChars });
  };

  if (options.signal?.aborted) throw new LlmCancelledError();
  // 只有流式请求才有连续正文可看；非流式请求不出现在监控窗口里。
  const monitor = streaming
    ? startLlmStream({
        task: request.task,
        label: options.monitor?.label ?? TASK_LABEL[request.task],
        detail: options.monitor?.detail ?? null,
        key: options.monitor?.key ?? null,
        providerName: target.providerName,
      })
    : null;
  let monitorDone = false;
  const finishMonitor = (status: 'succeeded' | 'failed' | 'cancelled', error?: unknown): void => {
    if (!monitor || monitorDone) return;
    monitorDone = true;
    monitor.finish(status, error);
  };

  // 超时用「多久没动静」衡量：流式请求只要还在吐字就一直续命，
  // 否则一段长文正常生成五分钟，会被一个固定总时长误杀。
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  };
  const onCancel = (): void => {
    cancelled = true;
    controller.abort();
  };

  options.signal?.addEventListener('abort', onCancel, { once: true });
  arm();

  const abortError = (): Error => {
    if (cancelled) return new LlmCancelledError();
    if (timedOut) {
      const seconds = Math.round(timeoutMs / 1000);
      return new Error(
        streaming
          ? `「${target.providerName}」已经 ${seconds} 秒没有返回新内容，连接可能断了。可以在「设置 → 模型服务 → 超时」里调大，或换一个更快的模型`
          : `「${target.providerName}」超过 ${seconds} 秒没有返回。可以在「设置 → 模型服务 → 超时」里调大，或换一个更快的模型`,
      );
    }
    return new LlmCancelledError('请求被中断');
  };

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${target.apiKey}`,
      },
      body: JSON.stringify({
        model: target.model,
        temperature: request.temperature ?? target.temperature,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
        ...(streaming ? { stream: true } : {}),
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: userContent(request.user, request.images) },
        ],
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCancel);
    if (isAbort(error)) {
      const mapped = abortError();
      finishMonitor(cancelled ? 'cancelled' : 'failed', mapped.message);
      throw mapped;
    }
    const detail = error instanceof Error ? error.message : String(error);
    const mapped = new Error(`连不上「${target.providerName}」：${endpoint}（${sanitize(detail, target.apiKey)}）`);
    finishMonitor('failed', mapped.message);
    throw mapped;
  }

  try {
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw httpError(target.providerName, response.status, body, target.apiKey);
    }

    options.onActivity?.();
    if (!streaming) {
      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown; reasoning_content?: unknown }; finish_reason?: string }> };
      if (isLengthStop(data.choices?.[0]?.finish_reason)) throw truncatedError();
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('模型返回为空，请检查模型名是否正确');
      }
      const reasoning = data.choices?.[0]?.message?.reasoning_content;
      reportUsage(Array.from(content).length, typeof reasoning === 'string' ? Array.from(reasoning).length : 0);
      return resultOf(content);
    }

    const result = await readStream(response, {
      onActivity: () => { arm(); options.onActivity?.(); },
      onChars: (chars) => options.onProgress?.(chars),
      onPiece: (piece) => monitor?.push(piece),
      onReasoning: (piece) => monitor?.pushReasoning(piece),
    });
    if (result.truncated) throw truncatedError();
    if (result.text.trim()) {
      options.onProgress?.(Array.from(result.text).length);
      finishMonitor('succeeded');
      reportUsage(Array.from(result.text).length, result.reasoningChars);
      return resultOf(result.text);
    }

    // 少数兼容服务不理 stream 参数，直接回整段 JSON —— 用它兜底，不让用户白等一次
    let fallback: { choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }> } | undefined;
    try { fallback = JSON.parse(result.raw); } catch { /* 走下面的统一报错 */ }
    if (isLengthStop(fallback?.choices?.[0]?.finish_reason)) throw truncatedError();
    const content = fallback?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) {
      monitor?.push(content);
      options.onProgress?.(Array.from(content).length);
      finishMonitor('succeeded');
      reportUsage(Array.from(content).length, result.reasoningChars);
      return resultOf(content);
    }
    throw new Error(
      `「${target.providerName}」返回的内容看不懂：${sanitize(result.raw.slice(0, 160), target.apiKey)}`,
    );
  } catch (error) {
    if (isAbort(error)) {
      const mapped = abortError();
      finishMonitor(cancelled ? 'cancelled' : 'failed', mapped.message);
      throw mapped;
    }
    finishMonitor('failed', error);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCancel);
    if (!monitorDone) finishMonitor(cancelled ? 'cancelled' : 'failed');
  }
}

export async function chatJson(request: ChatRequest, options: ChatOptions = {}): Promise<unknown> {
  const result = await complete(request, options);
  try { return parseJsonLoose(result.content); }
  catch (error) {
    if (error instanceof LlmOutputTruncatedError) throw new LlmOutputTruncatedError({ ...result, task: request.task });
    throw error;
  }
}

/** 要整段文本的任务（小说转剧本）用这个：不解析 JSON，只剥掉代码块围栏 */
export async function chatText(request: ChatRequest, options: ChatOptions = {}): Promise<string> {
  const { content } = await complete(request, options);
  return content
    .replace(/\r\n?/g, '\n')
    .replace(/^```[a-zA-Z]*\n?/, '')
    .replace(/\n?```\s*$/, '')
    .trim();
}

/** 报错里只带一小段原文：整段模型输出塞进界面会把卡片撑破，也没人读得完 */
function excerpt(text: string, limit = 60): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : flat;
}

/** 接受围栏与前后说明，但不从未闭合的根对象中捞取局部对象。 */
export function parseJsonLoose(text: string): unknown {
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(body); } catch { /* 检查带说明或未完成的对象 */ }
  const invalid = (): Error => new Error(`模型返回的不是 JSON：${excerpt(text)}`);
  const start = body.indexOf('{');
  if (start < 0) throw invalid();
  const stack: string[] = [];
  let quoted = false, escaped = false;
  for (let index = start; index < body.length; index++) {
    const char = body[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === '{' || char === '[') stack.push(char);
    else if (char === '}' || char === ']') {
      const expected = char === '}' ? '{' : '[';
      if (stack.pop() !== expected) throw invalid();
      if (!stack.length) {
        try { return JSON.parse(body.slice(start, index + 1)); } catch { throw invalid(); }
      }
    }
  }
  throw new LlmOutputTruncatedError();
}
