// 服务预设：把「一家厂商 + 一个已核实模型」的固定项收成一条。
//
// 添加服务时选一条预设，接口地址、模型名、生成方式都替你填好，只剩 API Key。
// 这里不复制能力表（platform/video/models.mjs）里的参数——本文件只回答
// 「服务怎么连」，模型能收什么仍由能力表决定。
//
// 不依赖 Electron、数据库与网络，scripts/test/test-provider-presets.mjs 直接测。

/**
 * @typedef {{
 *   id: string;
 *   label: string;
 *   kind: import('../contract').ProviderKind;
 *   summary: string;
 *   name: string;
 *   baseUrl: string;
 *   model: string;
 *   params: import('../contract').ProviderParams;
 * }} ProviderPreset
 */

/** @type {ProviderPreset[]} */
export const PROVIDER_PRESETS = [
  {
    id: 'deepseek-flash',
    label: 'DeepSeek · Flash',
    kind: 'llm',
    summary: '官方 API · 1M 上下文 · 支持看图',
    name: 'DeepSeek Flash',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
    params: {
      // 参数全部留空：温度、输出上限、超时沿用任务默认值，不替用户锁定
      temperature: null,
      maxTokens: null,
      timeoutMs: null,
      videoMaxSeconds: null,
      videoBackend: null,
      comfySshHost: null,
    },
  },
  {
    id: 'grsai-minimax-h3',
    label: 'Grsai · MiniMax H3',
    kind: 'video',
    summary: '线上 API · 9 图 3 音 · 480p / 768p / 1080p',
    name: 'Grsai MiniMax H3',
    baseUrl: 'https://grsaiapi.com',
    model: 'minimax-h3',
    params: {
      temperature: null,
      maxTokens: null,
      timeoutMs: null,
      // 让能力表按分辨率算上限，不用手填秒数覆盖
      videoMaxSeconds: null,
      videoBackend: 'api',
      comfySshHost: null,
    },
  },
  {
    id: 'meinianda-sd25-720p',
    label: '美年达 · Seedance 2.5 720p',
    kind: 'video',
    summary: '第三方网关 · 720p · NSFW 版',
    name: 'Seedance 2.5 720p',
    // 网关的 API BASE URL 是 /v1，这里只存域名：后端自己拼 /v1/video/generations
    baseUrl: 'https://meinianda.top',
    model: 'sd2.5-720p-official-nsfw',
    params: {
      temperature: null,
      maxTokens: null,
      timeoutMs: null,
      // 能力表先按 10 秒保守，渠道确认后再放开
      videoMaxSeconds: null,
      videoBackend: 'newapi',
      comfySshHost: null,
    },
  },
  {
    id: 'meinianda-sd25-720p-standard',
    label: '美年达 · Seedance 2.5 720p（标准版）',
    kind: 'video',
    summary: '第三方网关 · 720p · 非 NSFW',
    name: 'Seedance 2.5 720p（标准版）',
    // 同一个网关、同一族模型，只是型号不带 nsfw；档位由能力表的共用参数决定
    baseUrl: 'https://meinianda.top',
    model: 'sd2.5-720p-official',
    params: {
      temperature: null,
      maxTokens: null,
      timeoutMs: null,
      videoMaxSeconds: null,
      videoBackend: 'newapi',
      comfySshHost: null,
    },
  },
];

/**
 * 某种类型可选的预设；语言模型暂时没有预设，返回空数组。
 * @param {import('../contract').ProviderKind} kind
 * @returns {ProviderPreset[]}
 */
export function presetsOf(kind) {
  return PROVIDER_PRESETS.filter((preset) => preset.kind === kind);
}

/**
 * @param {string | null | undefined} id
 * @returns {ProviderPreset | null}
 */
export function presetById(id) {
  const text = String(id ?? '').trim();
  if (!text) return null;
  return PROVIDER_PRESETS.find((preset) => preset.id === text) ?? null;
}

/**
 * 这条服务是不是由某条预设加的：是就返回预设，界面据此标出来源。
 * 手动配置与本地 ComfyUI 服务不会命中，返回 null。
 * @param {{ baseUrl: string; model: string }} provider
 * @returns {ProviderPreset | null}
 */
export function presetOfProvider(provider) {
  const baseUrl = String(provider.baseUrl ?? '').replace(/\/+$/, '');
  return (
    PROVIDER_PRESETS.find(
      (preset) =>
        preset.baseUrl.replace(/\/+$/, '') === baseUrl && preset.model === provider.model,
    ) ?? null
  );
}

/**
 * 现有服务里有没有同地址同模型的。只用于界面提示「已添加」，不拦保存——
 * 同一条 Key 想建两个不同名字的服务是合法的。
 * @param {ProviderPreset} preset
 * @param {Array<{ baseUrl: string; model: string }>} providers
 */
export function presetInUse(preset, providers) {
  const baseUrl = String(preset.baseUrl ?? '').replace(/\/+$/, '');
  return providers.some(
    (item) =>
      String(item.baseUrl ?? '').replace(/\/+$/, '') === baseUrl && item.model === preset.model,
  );
}
