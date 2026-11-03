// 最小的大模型客户端：只认 OpenAI Chat Completions 协议。
// 换厂商不换代码——DeepSeek、Moonshot、通义兼容模式、智谱、OpenAI 都是这个形状。
// 用哪个服务由 task 决定，见 providers.ts。

import type { LlmTask } from '../shared/contract';
import { resolveLlm, sanitize } from './providers';

export interface ChatRequest {
  task: LlmTask;
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface ChatOptions {
  /** 外部取消：用户点了「取消」 */
  signal?: AbortSignal;
  /** 传了就走流式：每收到一段正文回调一次「已收到的字数」 */
  onProgress?: (chars: number) => void;
}

const DEFAULT_TIMEOUT = 180_000;

/** 用户主动取消，与「超时」区分开：它不该显示成红色报错 */
export class LlmCancelledError extends Error {
  constructor(message = '已取消转换，原文没有改动') {
    super(message);
    this.name = 'LlmCancelledError';
  }
}

function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : '';
}

function isAbort(error: unknown): boolean {
  const name = nameOf(error);
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const cause = (error as { cause?: unknown } | null)?.cause;
  return nameOf(cause) === 'AbortError' || nameOf(cause) === 'TimeoutError';
}

/** 从一段 SSE 数据里取出增量文本，兼容 delta / message / text 三种写法 */
function pieceOf(payload: string): string {
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    return '';
  }
  const choice = (data as { choices?: Array<Record<string, unknown>> })?.choices?.[0];
  if (!choice) return '';
  const delta = choice['delta'] as { content?: unknown } | undefined;
  if (typeof delta?.content === 'string') return delta.content;
  const message = choice['message'] as { content?: unknown } | undefined;
  if (typeof message?.content === 'string') return message.content;
  return typeof choice['text'] === 'string' ? (choice['text'] as string) : '';
}

interface StreamResult {
  text: string;
  /** 原始响应体：有些服务不理 stream，直接把整段 JSON 吐回来 */
  raw: string;
  truncated: boolean;
}

async function readStream(
  response: Response,
  hooks: { onActivity: () => void; onChars: (chars: number) => void },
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

  const onLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    const piece = pieceOf(payload);
    if (piece) {
      text += piece;
      chars += Array.from(piece).length;
      hooks.onChars(chars);
    }
    try {
      const parsed = JSON.parse(payload) as { choices?: Array<{ finish_reason?: string }> };
      if (parsed.choices?.[0]?.finish_reason === 'length') truncated = true;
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

  return { text, raw, truncated };
}

/** 发一次对话请求，返回模型给出的正文（不解析） */
async function complete(request: ChatRequest, options: ChatOptions = {}): Promise<string> {
  const target = resolveLlm(request.task);
  const endpoint = `${target.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const timeoutMs = request.timeoutMs ?? target.timeoutMs ?? DEFAULT_TIMEOUT;
  const maxTokens = request.maxTokens ?? target.maxTokens;
  const streaming = typeof options.onProgress === 'function';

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

  if (options.signal?.aborted) throw new LlmCancelledError();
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
          { role: 'user', content: request.user },
        ],
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (isAbort(error)) throw abortError();
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`连不上「${target.providerName}」：${endpoint}（${sanitize(detail, target.apiKey)}）`);
  }

  try {
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const hint =
        response.status === 401
          ? '（API Key 无效）'
          : response.status === 404
            ? '（接口地址或模型名不对）'
            : response.status === 429
              ? '（被限流或额度不足）'
              : '';
      throw new Error(
        `「${target.providerName}」返回 ${response.status}${hint}：${sanitize(body, target.apiKey)}`,
      );
    }

    if (!streaming) {
      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('模型返回为空，请检查模型名是否正确');
      }
      return content;
    }

    const result = await readStream(response, {
      onActivity: arm,
      onChars: (chars) => options.onProgress?.(chars),
    });
    if (result.truncated) {
      throw new Error(
        '模型输出到一半被长度上限截断了，剧本不完整。去「设置 → 模型服务」把「最大输出」调大，或把这一集拆短一点再转',
      );
    }
    if (result.text.trim()) {
      options.onProgress?.(Array.from(result.text).length);
      return result.text;
    }

    // 少数兼容服务不理 stream 参数，直接回整段 JSON —— 用它兜底，不让用户白等一次
    try {
      const data = JSON.parse(result.raw) as { choices?: Array<{ message?: { content?: unknown } }> };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content === 'string' && content.trim()) {
        options.onProgress?.(Array.from(content).length);
        return content;
      }
    } catch {
      // 走下面的统一报错
    }
    throw new Error(
      `「${target.providerName}」返回的内容看不懂：${sanitize(result.raw.slice(0, 160), target.apiKey)}`,
    );
  } catch (error) {
    if (isAbort(error)) throw abortError();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener('abort', onCancel);
  }
}

export async function chatJson(request: ChatRequest, options: ChatOptions = {}): Promise<unknown> {
  return parseJsonLoose(await complete(request, options));
}

/** 要整段文本的任务（小说转剧本）用这个：不解析 JSON，只剥掉代码块围栏 */
export async function chatText(request: ChatRequest, options: ChatOptions = {}): Promise<string> {
  const content = await complete(request, options);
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

/** 模型常把 JSON 包在 ```json 里，或在前后加一句话，这里容错取出对象 */
export function parseJsonLoose(text: string): unknown {
  let body = text.trim();
  body = body.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start >= 0 && end > start) body = body.slice(start, end + 1);
  try {
    return JSON.parse(body);
  } catch {
    // 结尾不是右括号，多半是写到一半被长度上限切了。这种情况贴原文没意义，
    // 反而把界面塞满引号和大括号，只说要重试。
    if (!/[}\]]\s*$/.test(text)) {
      throw new Error(
        '模型返回的内容没写完，可能撞到输出长度上限；可在「设置 → 模型服务」调大「最大输出」，或重试一次',
      );
    }
    throw new Error(`模型返回的不是 JSON：${excerpt(text)}`);
  }
}
