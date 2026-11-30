// 把「用途」翻译成「一次真实请求需要的全部参数」，并提供连通性测试。
// 只有这里知道 bindings 怎么解析；业务代码只传 task。

import type { LlmTask, ProviderTestResult, SplitLlmSelection } from '../contract';
import { TASK_META, defaultProviderId, loadConfig } from '../config/config';
import { loadSecrets } from '../config/secrets';
import { sanitize } from '../core/sanitize';

export { sanitize };
import { videoBackendOf } from '../video/videobackend-registry';

export interface ResolvedLlm {
  providerId: string;
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  maxTokens: number | null;
  timeoutMs: number;
}

export function resolveLlm(task: LlmTask, selection?: SplitLlmSelection | null): ResolvedLlm {
  const config = loadConfig();
  if (!TASK_META.some((meta) => meta.task === task)) throw new Error('未知的模型用途');

  const binding = config.bindings[task];
  const boundId = binding.providerId ?? defaultProviderId(config);
  if (selection && (typeof selection.providerId !== 'string' || !selection.providerId.trim() || typeof selection.model !== 'string' || !selection.model.trim() || selection.model.trim().length > 120)) {
    throw new Error('请选择有效的模型服务，模型名称须为 1–120 字');
  }
  const effectiveId = selection ? selection.providerId : boundId;
  if (!effectiveId) {
    throw new Error('还没有配置模型服务。打开「设置 → 模型服务」添加一个，再回来试');
  }

  const provider = config.providers.find((item) => item.id === effectiveId);
  if (!provider) {
    throw new Error('这个用途指向的服务已被删除，去「设置 → 模型服务 → 用途绑定」重新选一个');
  }
  if (provider.kind !== 'llm') throw new Error(`「${provider.name}」不是 LLM 服务`);

  const apiKey = loadSecrets()[provider.id] ?? '';
  if (!apiKey) {
    throw new Error(`「${provider.name}」还没有填 API Key，去「设置 → 模型服务」补上`);
  }

  return {
    providerId: provider.id,
    providerName: provider.name,
    baseUrl: provider.baseUrl,
    apiKey,
    model: selection?.model.trim() ?? binding.model ?? provider.model,
    temperature: (effectiveId === boundId ? binding.temperature : null) ?? provider.params.temperature ?? 0.2,
    maxTokens: provider.params.maxTokens,
    timeoutMs: provider.params.timeoutMs ?? 180_000,
  };
}

/** 请求参数来自当次快照；仅凭证按原服务 ID 读取，不随用途绑定变化。 */
export function resolveFrozenLlm(snapshot: Omit<ResolvedLlm, 'apiKey'>): ResolvedLlm {
  const apiKey = loadSecrets()[snapshot.providerId] ?? '';
  if (!apiKey) throw new Error(`本次规划使用的「${snapshot.providerName}」凭证已移除，请重新配置或重新规划`);
  return { ...snapshot, apiKey };
}

const TEST_TIMEOUT = 15_000;

export async function testProvider(providerId: string): Promise<ProviderTestResult> {
  const config = loadConfig();
  const provider = config.providers.find((item) => item.id === providerId);
  if (!provider) throw new Error('这个服务不存在');

  // 视频后端各不相同：ComfyUI 走 SSH 不需要 Key，线上 API / New API 都要 Key
  if (provider.kind === 'video') {
    const backendId = provider.params.videoBackend ?? 'api';
    const needsKey = backendId !== 'comfy';
    const apiKey = needsKey ? loadSecrets()[provider.id] ?? '' : '';
    if (needsKey && !apiKey) {
      return { ok: false, latencyMs: null, message: '还没有填 API Key', detail: null };
    }
    const result = await videoBackendOf(backendId).test({
      providerId: provider.id,
      providerName: provider.name,
      baseUrl: provider.baseUrl,
      apiKey,
      model: provider.model,
      params: provider.params,
      signal: new AbortController().signal,
    });
    return { ok: result.ok, latencyMs: result.latencyMs, message: result.message, detail: result.detail };
  }

  const apiKey = loadSecrets()[provider.id] ?? '';
  if (!apiKey) {
    return { ok: false, latencyMs: null, message: '还没有填 API Key', detail: null };
  }

  if (provider.kind === 'image') return testMediaProvider(provider, apiKey, '未实际出图');

  const endpoint = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const started = Date.now();
  let response: Response;
  let text: string;

  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: provider.model,
        temperature: provider.params.temperature ?? 0.2,
        ...(provider.params.maxTokens ? { max_tokens: provider.params.maxTokens } : {}),
        stream: false,
        messages: [{ role: 'user', content: '只回复 pong' }],
      }),
      signal: AbortSignal.timeout(TEST_TIMEOUT),
    });
    text = await response.text();
  } catch (error) {
    const timeout = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
    return {
      ok: false,
      latencyMs: null,
      message: timeout ? `超过 ${TEST_TIMEOUT / 1000} 秒没有响应，检查网络或代理` : '连不上这个地址，检查网络或代理',
      detail: sanitize(error instanceof Error ? error.message : String(error), apiKey),
    };
  }

  const latencyMs = Date.now() - started;
  if (!response.ok) {
    const hint =
      response.status === 400
        ? '请求被拒绝，常见原因是模型名不对，或该模型不支持对话接口'
        : response.status === 401
          ? '密钥无效'
          : response.status === 403
            ? '密钥没有该模型的权限'
            : response.status === 404
              ? '接口地址或模型名不对'
              : response.status === 429
                ? '被限流，或额度已用尽'
                : response.status >= 500
                  ? '服务端出错，稍后再试'
                  : '请求失败';
    return {
      ok: false,
      latencyMs,
      message: `${hint}（HTTP ${response.status}）`,
      detail: sanitize(text, apiKey),
    };
  }

  let payload: { model?: string; choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }> };
  try {
    payload = JSON.parse(text) as typeof payload;
  } catch {
    return { ok: false, latencyMs, message: '接口能连通，但返回的不是 JSON', detail: sanitize(text, apiKey) };
  }

  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    return {
      ok: false,
      latencyMs,
      message: '接口能连通，但未返回有效正文，不能判为测试通过',
      detail: sanitize(text, apiKey),
    };
  }

  if (['length', 'max_tokens', 'max_output_tokens'].includes(payload.choices?.[0]?.finish_reason ?? '')) {
    return { ok: false, latencyMs, message: '测试回复被输出上限截断，请检查最大输出配置', detail: null };
  }
  return {
    ok: true,
    latencyMs,
    message: `连接通过 · ${latencyMs} ms · ${payload.model ?? provider.model}（仅验证短回复）`,
    detail: null,
  };
}

/**
 * 图像 / 视频服务只做「鉴权 + 可达」探测：查一个不存在的任务 id，不花钱也不出片。
 * 目前只认 Grsai 的 /v1/api/result，别的厂商会在 404 这一支被明确告知。
 */
async function testMediaProvider(
  provider: { baseUrl: string; model: string },
  apiKey: string,
  suffix: string,
): Promise<ProviderTestResult> {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(`${base}/v1/api/result?id=ping`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(TEST_TIMEOUT),
    });
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    return {
      ok: false,
      latencyMs: null,
      message: timeout ? `超过 ${TEST_TIMEOUT / 1000} 秒没有响应，检查网络或代理` : '连不上这个地址，检查网络或代理',
      detail: null,
    };
  }

  const latencyMs = Date.now() - started;
  if (response.status === 401 || response.status === 403) {
    return { ok: false, latencyMs, message: '密钥无效（HTTP 401 / 403）', detail: null };
  }
  if (response.status === 404) {
    return {
      ok: false,
      latencyMs,
      message: '这个地址没有 /v1/api/result，目前只支持 Grsai 兼容的服务',
      detail: null,
    };
  }
  return {
    ok: true,
    latencyMs,
    message: `接口可达 · ${latencyMs} ms · ${provider.model}（${suffix}）`,
    detail: null,
  };
}
