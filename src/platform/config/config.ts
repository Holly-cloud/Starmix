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
  ComfySettings,
  ConfigView,
  LlmTask,
  ProviderKind,
  ProviderParams,
  ProviderView,
  SplitEngineId,
  SplitSettings,
  ThemeMode,
  UpdateLanRole,
  UpdateMode,
  UpdateSettingsInput,
  VideoBackend,
} from '../contract';
import { DEFAULT_LAN_PORT, THEME_MODES } from '../contract';
import { userDataRoot } from '../core/app-paths';
import { configFile, configDir } from '../core/data-paths';
import { writeFileAtomic } from '../core/atomic';
import { skillsOverrideDir } from '../render/skills';
import { hintKey, loadSecrets, saveSecrets, secretsPath } from './secrets';
import { normalizeLanUrl } from '../updater/update-url';
import { publishableFiles } from '../updater/upserver';
import { normalizeComfyConnection } from '../comfy/comfy-connection';
import { presetById } from './provider-presets.mjs';
import { configVersionProblem } from './config-version.mjs';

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
   * 更新线路：off 不检查 / lan 局域网（服务器或客户端）/ github 走仓库 Releases。
   * 只存「线路 + 参数」，不存拼好的地址——地址由 resolveSourceUrl 推导，
   * 换端口或换仓库不用改代码。
   */
  mode: UpdateMode;
  /** 找到新版本后是否直接下载：false 时只提示，由人点「下载」 */
  autoDownload: boolean;
  lan: {
    /**
     * 这台机器在局域网里的角色。
     * server = 建立更新服务器，把发布目录发出去；client = 填别人服务器的地址。
     * 角色是显式选的，不再根据「地址填了没有」猜。
     */
    role: UpdateLanRole;
    server: {
      /** 监听端口，别的设备按 http://<本机IP>:端口/ 访问 */
      port: number;
      /** 发布目录：latest.yml 与安装包放在这里；null = 还没选 */
      dir: string | null;
      /** 是否要求服务常驻（保存后自启，开机启动时也会拉起） */
      on: boolean;
    };
    client: {
      /** 服务器地址，已归一成 http://host:port/ 的形式；空 = 还没填 */
      url: string;
    };
  };
  github: { owner: string; repo: string };
}

export const UPDATE_MODES: UpdateMode[] = ['off', 'lan', 'github'];

export interface AppConfig {
  version: 2;
  providers: Provider[];
  bindings: Record<LlmTask, Binding>;
  /**
   * 当前生效的视频服务。
   * 可以同时存在多个 kind='video' 的服务（本地 ComfyUI + 线上 API），
   * 这个字段记用哪一个；null = 用第一个（老配置迁移过来的就是这个）。
   */
  videoProviderId: string | null;
  general: { concurrency: number };
  /**
   * 内置视频工作流怎么跑：加速开关与加速步数。
   * 工作流本身只有一套（MiniMax H3 图生视频），这两个是唯一能调的东西，
   * 所以放在应用级配置里，不挂在某个 ComfyUI 服务下面。
   */
  comfy: ComfySettings;
  updates: UpdateSettings;
  /**
   * 技能槽位：task -> 生效的技能 id。
   * 同一个槽位可以装多个技能（例如两套分镜规则），这里只记「现在用哪个」；
   * 没记就用同名技能，所以升级不会因为多一个字段而丢配置。
   */
  skills: { active: Record<string, string> };
  /** 外观主题；老配置没有这个字段时按「跟随系统」处理 */
  appearance: { theme: ThemeMode };
  /** 拆镜引擎：全局设置，顶栏常驻切换 */
  split: { engine: SplitEngineId };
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
  { task: 'chapter-detect', label: '章节识别', implemented: true },
  { task: 'asset-prompt', label: '生图提示词', implemented: true },
  { task: 'scene-four-view', label: '场景四视图展开', implemented: true },
  { task: 'asset-brief', label: '参考图形象描述', implemented: true },
  { task: 'h3-prompt', label: 'H3 提示词转化', implemented: true },
];

const KINDS: ProviderKind[] = ['llm', 'image', 'video'];

let warnings: string[] = [];
/** 配置版本高于当前应用时，禁止任何写入，避免降级运行时丢掉新版字段 */
let writeBlocked: string | null = null;

export function configPath(): string {
  return configFile();
}

function emptyBinding(): Binding {
  return { providerId: null, model: null, temperature: null };
}

/** 拆镜并发段数：串行拆 18 段要一小时，默认 3 段并行；上限防止把模型服务打到限流 */
const DEFAULT_CONCURRENCY = 3;
const MAX_CONCURRENCY = 6;

/** 加速步数：与工作流文件里的 8 步对齐；上限只防手滑 */
const DEFAULT_TURBO_STEPS = 8;
const MAX_TURBO_STEPS = 80;

function emptyConfig(): AppConfig {
  return {
    version: 2,
    providers: [],
    bindings: {
      'asset-extract': emptyBinding(),
      'script-adapt': emptyBinding(),
      'shot-split': emptyBinding(),
      'script-check': emptyBinding(),
      'chapter-detect': emptyBinding(),
      'asset-prompt': emptyBinding(),
      'scene-four-view': emptyBinding(),
      'asset-brief': emptyBinding(),
      'h3-prompt': emptyBinding(),
    },
    videoProviderId: null,
    general: { concurrency: DEFAULT_CONCURRENCY },
    comfy: { turboMode: false, turboSteps: DEFAULT_TURBO_STEPS },
    updates: {
      mode: 'off',
      autoDownload: false,
      lan: {
        role: 'client',
        server: { port: DEFAULT_LAN_PORT, dir: null, on: false },
        client: { url: '' },
      },
      github: { owner: '', repo: '' },
    },
    skills: { active: {} },
    appearance: { theme: 'system' },
    split: { engine: 'classic' },
  };
}

function newProviderId(): string {
  return `prv_${randomBytes(4).toString('hex')}`;
}

/** 旧配置里的「服务器地址」：只留主机名，迁移老配置时用 */
function legacyHost(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .slice(0, 100);
}

function cleanLanPort(value: unknown): number {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_LAN_PORT;
}

function cleanLanDir(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? path.resolve(value.trim()) : null;
}

/** GitHub 的 owner / repo：去掉两端斜杠，限制长度；合法性在保存时校验 */
function githubSlug(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^\/+|\/+$/g, '').slice(0, 100);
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

/**
 * 接口地址，允许留空。
 *
 * 本地 ComfyUI 走 SSH 或直连地址（`params.comfySshHost`），压根没有
 * 「接口地址」这回事——不能让这条规则把它挡在保存之外。
 */
function optionalBaseUrl(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
  if (!text) return '';
  if (!/^https?:\/\/[^\s/]+/i.test(text)) throw new Error('接口地址必须以 http:// 或 https:// 开头');
  return text;
}

/** 这个服务是不是本地 ComfyUI（它不需要接口地址，也不需要真实的模型名） */
function isComfyService(kind: ProviderKind, params: ProviderParams): boolean {
  return kind === 'video' && params.videoBackend === 'comfy';
}

/**
 * ComfyUI 服务的「模型名称」。
 *
 * 它跑的是工作流，没有线上模型名这回事。留空就记个占位，
 * 别逼用户去编一个——但配置里这个字段不能空着（老代码到处按有值处理）。
 */
function cleanComfyModel(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, 120) : 'comfyui';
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
    ...(base ?? {
      temperature: null,
      maxTokens: null,
      timeoutMs: null,
      videoMaxSeconds: null,
      videoBackend: null,
      comfySshHost: null,
    }),
    ...(input ?? {}),
  };
  return {
    temperature: cleanNumber(source.temperature, '温度', 0, 2),
    maxTokens: cleanNumber(source.maxTokens, '最大输出', 1, 200_000),
    timeoutMs: cleanNumber(source.timeoutMs, '超时', 1_000, 600_000),
    videoMaxSeconds: cleanNumber(source.videoMaxSeconds, '单次最长秒数', 1, 120),
    videoBackend: cleanVideoBackend(source.videoBackend),
    comfySshHost: cleanOptionalText(source.comfySshHost, 'ComfyUI 地址', 500),
  };
}

/** 视频后端类型；null 视为 'api'（老配置没这个字段） */
function cleanVideoBackend(value: unknown): VideoBackend | null {
  if (value === null || value === undefined || value === '') return null;
  if (value === 'api' || value === 'comfy' || value === 'newapi' || value === 'buliang') return value;
  throw new Error('视频后端只能是「线上 API」「New API」「不良人网关」或「本地 ComfyUI」');
}

/** 可选文本：空串当 null，长度超限报错 */
function cleanOptionalText(value: unknown, field: string, max: number): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') throw new Error(`${field}必须是文本`);
  const text = value.trim();
  if (!text) return null;
  if (text.length > max) throw new Error(`${field}太长了（最多 ${max} 字）`);
  return text;
}

function cleanKind(value: unknown): ProviderKind {
  if (typeof value === 'string' && (KINDS as string[]).includes(value)) return value as ProviderKind;
  throw new Error('服务类型不合法');
}

// ------------------------------------------------------------ 迁移

/** 旧的单模型配置 → 一条服务 + 三个用途绑定。原文件改名保留，不删除。 */
function migrateLegacy(): AppConfig | null {
  const legacy = [
    path.join(configDir(), 'llm.json'),
    path.join(userDataRoot(), 'llm.json'),
  ].find((file) => existsSync(file));
  if (!legacy) return null;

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
      params: {
        temperature: 0.2,
        maxTokens: null,
        timeoutMs: 180_000,
        videoMaxSeconds: null,
        videoBackend: null,
        comfySshHost: null,
      },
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
    const kind = cleanKind(item.kind);
    const params = cleanParams(item.params);
    const comfy = isComfyService(kind, params);
    return {
      id: typeof item.id === 'string' && item.id ? item.id : newProviderId(),
      kind,
      name: cleanText(item.name, '服务名称', 40),
      // 本地 ComfyUI 的连接地址在 params.comfySshHost 里，接口地址可以空着
      baseUrl: comfy ? optionalBaseUrl(item.baseUrl) : cleanBaseUrl(item.baseUrl),
      model: comfy ? cleanComfyModel(item.model) : cleanText(item.model, '模型名称', 120),
      params,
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
    const raw = item.updates as Partial<UpdateSettings> & { url?: unknown };
    const lan = (raw.lan ?? {}) as {
      role?: unknown;
      server?: { port?: unknown; dir?: unknown; on?: unknown };
      client?: { url?: unknown };
      // 0.1.0 之前的形状：host + port + dir，host 非空表示「只当客户端」
      host?: unknown;
      port?: unknown;
      dir?: unknown;
    };
    const github = (raw.github ?? {}) as { owner?: unknown; repo?: unknown };
    const mode = UPDATE_MODES.includes(raw.mode as UpdateMode) ? (raw.mode as UpdateMode) : 'off';

    let role: UpdateLanRole;
    let server: UpdateSettings['lan']['server'];
    let clientUrl: string;

    if (lan.role === 'server' || lan.role === 'client') {
      role = lan.role;
      server = {
        port: cleanLanPort(lan.server?.port),
        dir: cleanLanDir(lan.server?.dir),
        on: lan.server?.on === true,
      };
      clientUrl = typeof lan.client?.url === 'string' ? lan.client.url : '';
    } else {
      // 迁移旧配置：填了别人的地址 = 客户端；否则是服务器，原来在跑就继续跑
      const host = legacyHost(lan.host);
      role = host ? 'client' : 'server';
      server = {
        port: cleanLanPort(lan.port),
        dir: cleanLanDir(lan.dir),
        on: !host && mode === 'lan' && Boolean(cleanLanDir(lan.dir)),
      };
      clientUrl = host ? `http://${host}:${cleanLanPort(lan.port)}/` : '';
    }

    config.updates = {
      // 旧版只有 url 一个字段；现在线路由 mode 决定，旧 url 不再迁移，
      // 升级后默认停在 off——静默接着用一个可能已经失效的地址更糟。
      mode,
      autoDownload: raw.autoDownload === true,
      lan: { role, server, client: { url: clientUrl } },
      github: { owner: githubSlug(github.owner), repo: githubSlug(github.repo) },
    };
  }

  // 这个字段以前从没被读过，磁盘上可能留着任意脏值；夹到安全区间，不让一条坏值废掉整份配置
  const rawConcurrency = Number((item.general as { concurrency?: unknown } | undefined)?.concurrency);
  config.general.concurrency = Number.isFinite(rawConcurrency)
    ? Math.min(MAX_CONCURRENCY, Math.max(1, Math.round(rawConcurrency)))
    : DEFAULT_CONCURRENCY;

  // 加速设置：老配置没有这一段，直接落到默认值（关 / 8 步）
  const rawComfy = (item as { comfy?: { turboMode?: unknown; turboSteps?: unknown } }).comfy;
  const rawSteps = Number(rawComfy?.turboSteps);
  config.comfy = {
    turboMode: rawComfy?.turboMode === true,
    turboSteps: Number.isFinite(rawSteps)
      ? Math.min(MAX_TURBO_STEPS, Math.max(1, Math.round(rawSteps)))
      : DEFAULT_TURBO_STEPS,
  };

  if (item.skills && typeof item.skills === 'object') {
    const active = (item.skills as { active?: unknown }).active;
    if (active && typeof active === 'object') {
      for (const [task, id] of Object.entries(active as Record<string, unknown>)) {
        // 只接受形如 shot-split 的槽位与技能名；脏数据不让它进配置
        if (/^[a-z0-9][a-z0-9-]*$/.test(task) && typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id)) {
          config.skills.active[task] = id;
        }
      }
    }
  }

  // 外观：老配置没有这一段，默认跟随系统；脏值也落回默认
  const rawTheme = (item as { appearance?: { theme?: unknown } }).appearance?.theme;
  if (THEME_MODES.includes(rawTheme as ThemeMode)) config.appearance.theme = rawTheme as ThemeMode;

  // 拆镜引擎：老配置没有这一项就按剧本引擎；只认两个已知 id
  const rawEngine = (item as { split?: { engine?: unknown } }).split?.engine;
  if (rawEngine === 'classic' || rawEngine === 'novel') config.split.engine = rawEngine;

  // 视频服务：老的配置没有这个字段，就用第一个视频服务顶上；
  // 指向的服务被删了或不是视频服务，就退回第一个。
  const videoProviders = config.providers.filter((p) => p.kind === 'video');
  const rawVideoId = (item as { videoProviderId?: unknown }).videoProviderId;
  config.videoProviderId =
    typeof rawVideoId === 'string' && videoProviders.some((p) => p.id === rawVideoId)
      ? rawVideoId
      : (videoProviders[0]?.id ?? null);

  config.providers.sort((a, b) => a.createdAt - b.createdAt);
  return config;
}

export function loadConfig(): AppConfig {
  warnings = [];
  const file = configPath();

  if (existsSync(file)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // 损坏时不静默覆盖：备份后重新开始，界面上会有提示
      writeBlocked = null;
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

    const problem = configVersionProblem(parsed);
    if (problem.tooNew) {
      writeBlocked = problem.message;
      warnings.push(problem.message);
      return emptyConfig();
    }
    writeBlocked = null;
    return normalize(parsed);
  }

  writeBlocked = null;
  const migrated = migrateLegacy();
  const config = migrated ?? emptyConfig();
  writeConfig(config);
  return config;
}

export function writeConfig(config: AppConfig): void {
  if (writeBlocked) throw new Error(writeBlocked);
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
    videoProviderId: config.videoProviderId,
    videoProviderName:
      config.providers.find((item) => item.id === config.videoProviderId)?.name ?? null,
    comfy: config.comfy,
    appearance: config.appearance,
    split: config.split,
    general: config.general,
    configPath: configPath(),
    secretsPath: secretsPath(),
    skillsPath: skillsOverrideDir(),
    keyStorage: 'plain',
    defaultProviderId: fallback,
    warnings: configWarnings(),
  };
}

// ------------------------------------------------------------ 变更

/**
 * 内部写入入口：界面不再直接拼这些字段，只有预设与更新流程会调它。
 * 测试与自检也用它造模拟服务。
 */
interface SaveProviderInput {
  /** 有 id 是更新，没有是新建 */
  id?: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  model: string;
  params?: Partial<ProviderParams>;
  /** undefined = 不改；空字符串 = 清除 */
  apiKey?: string;
}

interface AddProviderPresetInput {
  presetId: string;
  name?: string;
  apiKey?: string;
}

interface UpdateProviderInput {
  id: string;
  name?: string;
  apiKey?: string;
  comfyTarget?: string;
}

export function saveProvider(input: SaveProviderInput): ConfigView {
  const config = loadConfig();
  const existing = input.id ? config.providers.find((item) => item.id === input.id) : undefined;
  if (input.id && !existing) throw new Error('这个服务不存在，可能已被删除');

  const now = Date.now();
  const kind = cleanKind(input.kind);
  const params = cleanParams(input.params, existing?.params);
  const comfy = isComfyService(kind, params);

  if (comfy) params.comfySshHost = normalizeComfyConnection(params.comfySshHost);

  const provider: Provider = {
    id: existing?.id ?? newProviderId(),
    kind,
    name: cleanText(input.name, '服务名称', 40),
    baseUrl: comfy ? optionalBaseUrl(input.baseUrl) : cleanBaseUrl(input.baseUrl),
    model: comfy ? cleanComfyModel(input.model) : cleanText(input.model, '模型名称', 120),
    params,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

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

/** 从预设新增：地址、模型与参数都由预设决定，界面只给名称与密钥 */
export function addProviderFromPreset(input: AddProviderPresetInput): ConfigView {
  const preset = presetById(input.presetId);
  if (!preset) throw new Error('预设不存在，请刷新后重试');
  const name = typeof input.name === 'string' && input.name.trim() ? input.name : preset.name;
  return saveProvider({
    kind: preset.kind,
    name,
    baseUrl: preset.baseUrl,
    model: preset.model,
    params: preset.params,
    apiKey: typeof input.apiKey === 'string' ? input.apiKey : undefined,
  });
}

/** 编辑已有服务：名称、密钥，以及本地 ComfyUI 的连接地址；其余字段保持原样 */
export function updateProvider(input: UpdateProviderInput): ConfigView {
  const config = loadConfig();
  const existing = config.providers.find((item) => item.id === input.id);
  if (!existing) throw new Error('这个服务不存在，可能已被删除');

  let params = existing.params;
  if (input.comfyTarget !== undefined) {
    if (!isComfyService(existing.kind, existing.params)) {
      throw new Error('只有本地 ComfyUI 服务可以修改连接地址');
    }
    params = { ...params, comfySshHost: normalizeComfyConnection(input.comfyTarget) };
  }

  const provider: Provider = {
    ...existing,
    name: input.name === undefined ? existing.name : cleanText(input.name, '服务名称', 40),
    params,
    updatedAt: Date.now(),
  };

  if (input.apiKey !== undefined) {
    const items = loadSecrets();
    const key = input.apiKey.trim();
    if (key) items[provider.id] = key;
    else delete items[provider.id];
    saveSecrets(items);
  }

  config.providers = config.providers.map((item) => (item.id === provider.id ? provider : item));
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
  // 删掉的正好是当前选中的视频服务：落到剩下的第一个，没有就空着。
  // 不清的话配置里会留一个指向不存在服务的 id。
  if (config.videoProviderId === providerId) {
    config.videoProviderId = config.providers.find((item) => item.kind === 'video')?.id ?? null;
  }
  writeConfig(config);

  const items = loadSecrets();
  if (providerId in items) {
    delete items[providerId];
    saveSecrets(items);
  }

  return getConfigView();
}

/**
 * 保存更新设置。
 *
 * 三件事必须在这里挡住，否则错误会拖到「检查更新」时才以底层报错的形式冒出来：
 * - 线路只能是三种之一；
 * - 局域网端口在 1024–65535（1024 以下是特权端口，选目录也不该占）；
 * - 局域网选了目录就必须真的存在，否则起服务器时会 ENOENT。
 */
/**
 * 保存更新设置。
 *
 * 这里要挡住的是「保存成功但根本跑不起来」：
 * - 线路只能是三种之一，端口在 1024–65535；
 * - 服务器启用时，目录必须存在、必须有 latest.yml 与安装包——
 *   否则服务起来了也是发 404，客户端只会看到「检查失败」；
 * - 客户端必须有地址，格式在 normalizeLanUrl 里统一校验。
 */
export function saveUpdateSettings(input: UpdateSettingsInput): ConfigView {
  const config = loadConfig();

  const mode = input.mode;
  if (!UPDATE_MODES.includes(mode)) throw new Error('更新线路只能是关闭 / 局域网 / GitHub');

  const role: UpdateLanRole = input.lanRole === 'client' ? 'client' : 'server';
  const port = cleanLanPort(input.lanPort);
  const dir = cleanLanDir(input.lanDir);
  const on = role === 'server' && input.lanOn === true;

  if (role === 'server') {
    if (dir && !existsSync(dir)) throw new Error(`发布目录不存在：${dir}`);
    if (on && mode === 'lan') {
      if (!dir) throw new Error('启动更新服务器前要先选发布目录');
      const files = publishableFiles(dir);
      if (!files.includes('latest.yml')) {
        throw new Error('发布目录里没有 latest.yml，其他设备拿不到版本信息');
      }
      if (!files.some((name) => name.endsWith('.exe'))) {
        throw new Error('发布目录里没有安装包（.exe），检查得到新版也下不下来');
      }
    }
  }

  // 切到服务器角色时保留原来填的客户端地址，切回去不用重填；
  // 只有真的当客户端才校验它。
  let clientUrl = config.updates.lan.client.url;
  if (role === 'client') {
    clientUrl = normalizeLanUrl(input.lanUrl);
    if (!clientUrl) {
      throw new Error(
        mode === 'lan' ? '客户端要填服务器地址，例如 192.168.1.20:8730' : '先把服务器地址填上',
      );
    }
  }

  const owner = githubSlug(input.githubOwner);
  const repo = githubSlug(input.githubRepo);
  for (const [label, value] of [
    ['仓库作者', owner],
    ['仓库名', repo],
  ] as const) {
    if (value && !/^[\w.-]+$/.test(value)) {
      throw new Error(`${label}只能包含字母、数字、点、下划线、连字符`);
    }
  }
  if (mode === 'github' && (!owner || !repo)) {
    throw new Error('GitHub 线路要填仓库作者和仓库名，例如 owner/starmix');
  }

  config.updates = {
    mode,
    autoDownload: input.autoDownload === true,
    lan: { role, server: { port, dir, on }, client: { url: clientUrl } },
    github: { owner, repo },
  };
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

/**
 * 选当前生效的视频服务。
 *
 * 可以同时存在多个视频服务（本地 ComfyUI、线上 API 各一个），
 * 这里只记用哪一个；指向的服务被删了，下次读配置时会自动退回第一个。
 */
export function setVideoProvider(providerId: string | null): ConfigView {
  const config = loadConfig();

  if (providerId) {
    const provider = config.providers.find((item) => item.id === providerId);
    if (!provider) throw new Error('选择的服务不存在');
    if (provider.kind !== 'video') throw new Error('这个服务不是视频服务');
  }

  config.videoProviderId = providerId;
  writeConfig(config);
  return getConfigView();
}

/** 保存外观主题；主题真正生效由主进程设置 nativeTheme 完成 */
export function saveAppearance(input: { theme: ThemeMode }): ConfigView {
  if (!THEME_MODES.includes(input.theme)) throw new Error('主题只能是跟随系统、浅色或深色');

  const config = loadConfig();
  config.appearance = { theme: input.theme };
  writeConfig(config);
  return getConfigView();
}

export function getSplitSettings(): SplitSettings {
  return { engine: loadConfig().split.engine };
}

/** 顶栏切换拆镜引擎；只影响之后新建的拆镜任务 */
export function saveSplitEngine(engine: SplitEngineId): SplitSettings {
  if (engine !== 'classic' && engine !== 'novel') throw new Error('未知的拆镜引擎');
  const config = loadConfig();
  config.split = { engine };
  writeConfig(config);
  return { engine };
}

/**
 * 保存内置工作流的加速设置。
 *
 * 只这两项，所以不做「部分更新」：界面每次都把两项一起交上来，
 * 免得出现「只改了步数，开关被默认值悄悄改回去」这种事故。
 */
export function saveComfySettings(input: { turboMode: boolean; turboSteps: number }): ConfigView {
  const config = loadConfig();
  const steps = Number(input.turboSteps);
  if (!Number.isFinite(steps)) throw new Error('加速步数必须是数字');

  config.comfy = {
    turboMode: input.turboMode === true,
    // 与 normalize() 用同一套夹取规则，保存与加载看到的值一致
    turboSteps: Math.min(MAX_TURBO_STEPS, Math.max(1, Math.round(steps))),
  };
  writeConfig(config);
  return getConfigView();
}
