// 配置中心的数据层：services（服务）+ bindings（用途绑定）。
//
// 两条硬规矩：
// 1. 配置里不存密钥，密钥只在 secrets.json；config.json 可以随便看、随便备份。
// 2. 读写都要经过这里，不要在别处拼路径或直接读 JSON——迁移与校验只有一份。

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import type {
  BindingView,
  ConfigView,
  LlmTask,
  ProviderInput,
  ProviderKind,
  ProviderParams,
  ProviderView,
} from '../shared/contract';
import { userDataRoot } from './app-paths';
import { writeFileAtomic } from './atomic';
import { promptsOverrideDir } from './prompts';
import { hintKey, loadSecrets, saveSecrets, secretsPath } from './secrets';

export interface Provider {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  model: string;
  params: ProviderParams;
  createdAt: number;
  updatedAt: number;
}

export interface Binding {
  providerId: string | null;
  model: string | null;
  temperature: number | null;
}

export interface UpdateSettings {
  /**
   * 更新说明文件（latest.yml）所在目录的地址，例如
   * https://download.example.com/starmix/ 。
   * null = 没配，应用不检查更新，也不报错。
   */
  url: string | null;
  /** 找到新版本后是否直接下载：false 时只提示，由人点「下载」 */
  autoDownload: boolean;
}

export interface AppConfig {
  version: 2;
  providers: Provider[];
  bindings: Record<LlmTask, Binding>;
  general: { concurrency: number };
  updates: UpdateSettings;
}

interface TaskMeta {
  task: LlmTask;
  label: string;
  implemented: boolean;
}

/** 用途清单：加一个用途只改这里，绑定界面会自动多一行 */
export const TASK_META: TaskMeta[] = [
  { task: 'asset-extract', label: '资产抽取', implemented: true },
  { task: 'script-adapt', label: '剧本转换', implemented: true },
  { task: 'shot-split', label: '分镜拆分', implemented: true },
  { task: 'script-check', label: '切集校验', implemented: false },
];

const KINDS: ProviderKind[] = ['llm', 'image', 'video'];

let warnings: string[] = [];

export function configPath(): string {
  return path.join(userDataRoot(), 'config.json');
}

function emptyBinding(): Binding {
  return { providerId: null, model: null, temperature: null };
}

function emptyConfig(): AppConfig {
  return {
    version: 2,
    providers: [],
    bindings: {
      'asset-extract': emptyBinding(),
      'script-adapt': emptyBinding(),
      'shot-split': emptyBinding(),
      'script-check': emptyBinding(),
    },
    general: { concurrency: 1 },
    updates: { url: null, autoDownload: false },
  };
}

function newProviderId(): string {
  return `prv_${randomBytes(4).toString('hex')}`;
}

// ------------------------------------------------------------ 校验

function cleanText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new Error(`${field}必须是文本`);
  const text = value.trim();
  if (!text) throw new Error(`${field}不能为空`);
  if (text.length > max) throw new Error(`${field}太长了（最多 ${max} 字）`);
  return text;
}

function cleanBaseUrl(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
  if (!/^https?:\/\/[^\s/]+/i.test(text)) throw new Error('接口地址必须以 http:// 或 https:// 开头');
  return text;
}

function cleanNumber(value: unknown, field: string, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) throw new Error(`${field}必须是数字`);
  if (num < min || num > max) throw new Error(`${field}应在 ${min} 到 ${max} 之间`);
  return num;
}

function cleanParams(input: Partial<ProviderParams> | undefined, base?: ProviderParams): ProviderParams {
  const source = {
    ...(base ?? { temperature: null, maxTokens: null, timeoutMs: null, videoMaxSeconds: null }),
    ...(input ?? {}),
  };
  return {
    temperature: cleanNumber(source.temperature, '温度', 0, 2),
    maxTokens: cleanNumber(source.maxTokens, '最大输出', 1, 200_000),
    timeoutMs: cleanNumber(source.timeoutMs, '超时', 1_000, 600_000),
    videoMaxSeconds: cleanNumber(source.videoMaxSeconds, '单次最长秒数', 1, 120),
  };
}

function cleanKind(value: unknown): ProviderKind {
  if (typeof value === 'string' && (KINDS as string[]).includes(value)) return value as ProviderKind;
  throw new Error('服务类型不合法');
}

// ------------------------------------------------------------ 迁移

/** 旧的单模型配置 → 一条服务 + 三个用途绑定。原文件改名保留，不删除。 */
function migrateLegacy(): AppConfig | null {
  const legacy = path.join(userDataRoot(), 'llm.json');
  if (!existsSync(legacy)) return null;

  try {
    const raw = JSON.parse(readFileSync(legacy, 'utf8')) as {
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    };
    const now = Date.now();
    const provider: Provider = {
      id: newProviderId(),
      kind: 'llm',
      name: '默认模型（由旧配置迁移）',
      baseUrl: cleanBaseUrl(raw.baseUrl || 'https://api.deepseek.com/v1'),
      model: (raw.model || 'deepseek-chat').trim(),
      params: { temperature: 0.2, maxTokens: null, timeoutMs: 180_000, videoMaxSeconds: null },
      createdAt: now,
      updatedAt: now,
    };

    const config = emptyConfig();
    config.providers.push(provider);
    for (const meta of TASK_META) config.bindings[meta.task].providerId = provider.id;

    if (raw.apiKey?.trim()) {
      const items = loadSecrets();
      items[provider.id] = raw.apiKey.trim();
      saveSecrets(items);
    }

    renameSync(legacy, `${legacy}.bak`);
    warnings.push('已把旧的 llm.json 迁移成一条模型服务，原文件保留为 llm.json.bak。');
    return config;
  } catch {
    warnings.push('旧的 llm.json 迁移失败，已忽略；可以在「模型服务」里手动添加。');
    return null;
  }
}

// ------------------------------------------------------------ 读写

function normalizeProvider(raw: unknown): Provider | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<Provider>;
  try {
    return {
      id: typeof item.id === 'string' && item.id ? item.id : newProviderId(),
      kind: cleanKind(item.kind),
      name: cleanText(item.name, '服务名称', 40),
      baseUrl: cleanBaseUrl(item.baseUrl),
      model: cleanText(item.model, '模型名称', 120),
      params: cleanParams(item.params),
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
    };
  } catch {
    warnings.push('配置文件里有一条服务不合法，已跳过。');
    return null;
  }
}

function normalize(raw: unknown): AppConfig {
  const config = emptyConfig();
  if (!raw || typeof raw !== 'object') return config;
  const item = raw as Partial<AppConfig>;

  if (Array.isArray(item.providers)) {
    for (const entry of item.providers) {
      const provider = normalizeProvider(entry);
      if (provider && !config.providers.some((p) => p.id === provider.id)) config.providers.push(provider);
    }
  }

  if (item.bindings && typeof item.bindings === 'object') {
    for (const meta of TASK_META) {
      const binding = (item.bindings as Record<string, unknown>)[meta.task];
      if (!binding || typeof binding !== 'object') continue;
      const value = binding as Partial<Binding>;
      config.bindings[meta.task] = {
        providerId:
          typeof value.providerId === 'string' &&
          config.providers.some((p) => p.id === value.providerId && p.kind === 'llm')
            ? value.providerId
            : null,
        model: typeof value.model === 'string' && value.model.trim() ? value.model.trim() : null,
        temperature: cleanNumber(value.temperature, '温度', 0, 2),
      };
    }
  }

  if (item.updates && typeof item.updates === 'object') {
    const raw = item.updates as Partial<UpdateSettings>;
    const url = typeof raw.url === 'string' ? raw.url.trim().replace(/\/+$/, '') : '';
    config.updates = {
      // 只接受 http(s)：更新地址写错时应用要能报出来，而不是静默不检查
      url: /^https?:\/\/[^\s/]+/i.test(url) ? url : null,
      autoDownload: raw.autoDownload === true,
    };
  }

  config.providers.sort((a, b) => a.createdAt - b.createdAt);
  return config;
}

export function loadConfig(): AppConfig {
  warnings = [];
  const file = configPath();

  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      return normalize(parsed);
    } catch {
      // 损坏时不静默覆盖：备份后重新开始，界面上会有提示
      const backup = `${file}.broken-${Date.now()}`;
      try {
        renameSync(file, backup);
        warnings.push(`配置文件损坏，已备份为 ${path.basename(backup)}，当前是空配置。`);
      } catch {
        warnings.push('配置文件损坏且无法备份，当前按空配置运行。');
      }
      const config = emptyConfig();
      writeConfig(config);
      return config;
    }
  }

  const migrated = migrateLegacy();
  const config = migrated ?? emptyConfig();
  writeConfig(config);
  return config;
}

export function writeConfig(config: AppConfig): void {
  writeFileAtomic(configPath(), `${JSON.stringify(config, null, 2)}\n`, 0o600);
}

export function configWarnings(): string[] {
  return warnings;
}

// ------------------------------------------------------------ 视图

export function defaultProviderId(config: AppConfig): string | null {
  const llm = config.providers.filter((item) => item.kind === 'llm');
  return llm[0]?.id ?? null;
}

function toProviderView(provider: Provider, secrets: Record<string, string>): ProviderView {
  const key = secrets[provider.id];
  return {
    id: provider.id,
    kind: provider.kind,
    name: provider.name,
    baseUrl: provider.baseUrl,
    model: provider.model,
    params: provider.params,
    hasKey: Boolean(key),
    keyHint: hintKey(key),
    createdAt: provider.createdAt,
    updatedAt: provider.updatedAt,
  };
}

export function getConfigView(): ConfigView {
  const config = loadConfig();
  const secrets = loadSecrets();
  const fallback = defaultProviderId(config);

  const bindings: BindingView[] = TASK_META.map((meta) => {
    const binding = config.bindings[meta.task];
    const effectiveId = binding.providerId ?? fallback;
    const provider = config.providers.find((item) => item.id === effectiveId) ?? null;
    return {
      task: meta.task,
      label: meta.label,
      implemented: meta.implemented,
      providerId: binding.providerId,
      providerName: provider?.name ?? null,
      model: provider ? (binding.model ?? provider.model) : null,
      temperature: provider ? (binding.temperature ?? provider.params.temperature ?? null) : null,
      overrideModel: binding.model,
      overrideTemperature: binding.temperature,
    };
  });

  return {
    providers: config.providers.map((provider) => toProviderView(provider, secrets)),
    bindings,
    configPath: configPath(),
    secretsPath: secretsPath(),
    promptsPath: promptsOverrideDir(),
    keyStorage: 'plain',
    defaultProviderId: fallback,
    warnings: configWarnings(),
  };
}

// ------------------------------------------------------------ 变更

export function saveProvider(input: ProviderInput): ConfigView {
  const config = loadConfig();
  const existing = input.id ? config.providers.find((item) => item.id === input.id) : undefined;
  if (input.id && !existing) throw new Error('这个服务不存在，可能已被删除');

  const now = Date.now();
  const provider: Provider = {
    id: existing?.id ?? newProviderId(),
    kind: cleanKind(input.kind),
    name: cleanText(input.name, '服务名称', 40),
    baseUrl: cleanBaseUrl(input.baseUrl),
    model: cleanText(input.model, '模型名称', 120),
    params: cleanParams(input.params, existing?.params),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (existing && existing.kind !== provider.kind && provider.kind !== 'llm') {
    const usedBy = TASK_META.filter((meta) => config.bindings[meta.task].providerId === provider.id);
    if (usedBy.length > 0) {
      throw new Error(
        `「${provider.name}」正被「${usedBy.map((meta) => meta.label).join('、')}」使用，不能改成非 LLM 服务`,
      );
    }
  }

  if (input.apiKey !== undefined) {
    const items = loadSecrets();
    const key = input.apiKey.trim();
    if (key) items[provider.id] = key;
    else delete items[provider.id];
    saveSecrets(items);
  }

  if (existing) {
    config.providers = config.providers.map((item) => (item.id === provider.id ? provider : item));
  } else {
    config.providers.push(provider);
  }

  writeConfig(config);
  return getConfigView();
}

export function deleteProvider(providerId: string): ConfigView {
  const config = loadConfig();
  const provider = config.providers.find((item) => item.id === providerId);
  if (!provider) throw new Error('这个服务不存在');

  const usedBy = TASK_META.filter((meta) => config.bindings[meta.task].providerId === providerId).map(
    (meta) => meta.label,
  );
  if (usedBy.length > 0) {
    throw new Error(`「${provider.name}」正被「${usedBy.join('、')}」使用，先把这些用途切到别的服务`);
  }

  config.providers = config.providers.filter((item) => item.id !== providerId);
  writeConfig(config);

  const items = loadSecrets();
  if (providerId in items) {
    delete items[providerId];
    saveSecrets(items);
  }

  return getConfigView();
}

/**
 * 保存更新设置。空地址 = 关掉自动更新（不是删配置，是回到「没配」状态）。
 * 地址只接受 http(s)：写错时应用要能报出来，而不是每次静默跳过检查。
 */
export function saveUpdateSettings(input: {
  url: string;
  autoDownload: boolean;
}): ConfigView {
  const config = loadConfig();
  const raw = typeof input.url === 'string' ? input.url.trim().replace(/\/+$/, '') : '';
  if (raw && !/^https?:\/\/[^\s/]+/i.test(raw)) {
    throw new Error('更新地址必须以 http:// 或 https:// 开头');
  }
  config.updates = { url: raw || null, autoDownload: input.autoDownload === true };
  writeConfig(config);
  return getConfigView();
}

export function setBinding(input: {
  task: LlmTask;
  providerId: string | null;
  model: string | null;
  temperature: number | null;
}): ConfigView {
  const config = loadConfig();
  if (!TASK_META.some((meta) => meta.task === input.task)) throw new Error('用途不合法');

  if (input.providerId) {
    const provider = config.providers.find((item) => item.id === input.providerId);
    if (!provider) throw new Error('选择的服务不存在');
    if (provider.kind !== 'llm') throw new Error('这个用途只能用 LLM 服务');
  }

  const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : null;
  if (model && model.length > 120) throw new Error('模型名称太长了');

  config.bindings[input.task] = {
    providerId: input.providerId,
    model,
    temperature: cleanNumber(input.temperature, '温度', 0, 2),
  };

  writeConfig(config);
  return getConfigView();
}
