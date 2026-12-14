// 主进程与渲染进程之间的唯一契约。
// 两侧都从这里取类型与通道名，避免字符串各写一份。

import type {
  AssetDetail,
  AssetExtractionApplyResult,
  AssetExtractionPreview,
  AssetImageMode,
  AssetImagePreview,
  AssetListItem,
  AssetPromptDraft,
  AssetSourceState,
  AssetStyleProfile,
  AssetType,
  AssetVersionOption,
  ExtractionResult,
  ProjectAssetStyle,
} from '../features/assets/contract';
import type {
  SegmentDetail,
  SegmentSaveInput,
  ShotsBoard,
  ShotsExportResult,
  ShotAssetInput,
  SplitAnalysisProgress,
  SplitApplyInput,
  SplitApplyResult,
  SplitEngineId,
  SplitEngineState,
  SplitJobDetail,
  SplitJobRun,
  SplitPreparation,
  SplitSegmentDraft,
  SplitSegmentInput,
  SplitSettings,
  SplitSnapshotView,
  StartSplitJobInput,
} from '../features/storyboard/contract';
import type {
  EpisodeDetail,
  EpisodeSummary,
  ImportMode,
  ImportResult,
  ImportSummary,
  ParsedNovelInfo,
  ProjectCreateInput,
  ProjectDeleteResult,
  ProjectSummary,
  SaveScriptResult,
  ScreenplayConvertResult,
  ScreenplayProgress,
  ScreenplaySaveResult,
  ScreenplayView,
} from '../features/writing/contract';
import type {
  CanvasBoard,
  CanvasProgress,
  CanvasReferencePreview,
  CanvasWorkflowSnapshot,
} from '../features/film/contract';
import type { CanvasSeedOpenInput, CanvasSeedStats, CreationCanvasOpenOptions } from '../features/canvas/contract';
import { WRITING_IPC } from '../features/writing/contract';
import { ASSETS_IPC } from '../features/assets/contract';
import { STORYBOARD_IPC } from '../features/storyboard/contract';
import { FILM_IPC } from '../features/film/contract';
import { CANVAS_IPC } from '../features/canvas/contract';

// 资产域的类型归 features/assets/contract；这里只做全局接口层的转发。
export type {
  AssetType,
  AssetStyleMedium,
  AssetStyleProfile,
  AssetImageMode,
  ProjectAssetStyle,
  AssetImagePreview,
  AssetListItem,
  AssetVersionView,
  AssetImageView,
  AssetDetail,
  AssetPromptEvidence,
  AssetPromptDetail,
  AssetPromptDesign,
  AssetPromptDraft,
  ExtractionResult,
  AssetExtractionCandidate,
  AssetExtractionExisting,
  AssetExtractionPreview,
  AssetExtractionApplyResult,
  AssetVersionOption,
  AssetVersionFacts,
  BriefSubject,
  AssetSourceState,
} from '../features/assets/contract';

// 「文」域的类型归 features/writing/contract（含剧本稿子域）；这里只做全局接口层的转发。
export type {
  ChapterFormat,
  LineMark,
  ScreenplayStats,
  ScreenplayView,
  ScreenplaySaveResult,
  ScreenplayConvertResult,
  ScreenplayProgress,
  EpisodeStage,
  ProjectSummary,
  ProjectCreateInput,
  ProjectDeleteResult,
  EpisodeSummary,
  ImportMode,
  ParsedNovelInfo,
  ImportSummary,
  ImportResult,
  EpisodeDetail,
  SaveScriptResult,
  ScriptSource,
} from '../features/writing/contract';

// 拆镜域的类型归 features/storyboard/contract；这里只做全局接口层的转发。
export type {
  SplitEngineId,
  SplitEngineState,
  SplitExtensionOption,
  SplitExtensionSelection,
  SplitSourceStats,
  SplitSettings,
  ShotAssetRole,
  ShotAssetView,
  ShotProvenanceView,
  ShotView,
  SegmentSummary,
  SegmentDetail,
  ShotsBoard,
  PendingSegmentView,
  DurationSetView,
  ShotInput,
  SegmentSaveInput,
  ShotAssetInput,
  ShotsExportResult,
  SplitSourceSpan,
  SplitPriorFact,
  SplitPriorContext,
  SplitStoryEntity,
  SplitStoryScene,
  SplitBlockFacts,
  SplitStoryBeat,
  SplitGrouping,
  SplitFactPlan,
  SplitSnapshotAsset,
  SplitAnalysisProgress,
  SplitLlmSelection,
  SplitSnapshotView,
  SplitBlock,
  SplitPreparation,
  SplitSegmentInput,
  SplitShotDraft,
  SplitIssue,
  SplitSegmentDraft,
  SplitItemInput,
  SplitApplyInput,
  SplitCheckResult,
  SplitApplyResult,
  SegmentSetView,
  StartSplitJobInput,
  SplitRunStage,
  SplitSegmentRun,
  SplitJobRun,
  SplitJobDetail,
} from '../features/storyboard/contract';

// 成片域的类型归 features/film/contract；这里只做全局接口层的转发。
export type {
  CanvasOutputView,
  CanvasOutputReferenceView,
  CanvasWorkflowSnapshot,
  CanvasReferenceImageView,
  CanvasReferenceGroupView,
  CanvasMissingAssetVersionView,
  CanvasReferencePreview,
  CanvasSegmentView,
  CanvasVideoService,
  CanvasBoard,
  CanvasProgress,
} from '../features/film/contract';

// 画布域的类型归 features/canvas/contract；这里只做全局接口层的转发。
export type {
  AiCanvasImageInput,
  AiCanvasInlineMediaInput,
  AiCanvasInlineMediaResult,
  AiCanvasMediaPreset,
  AiCanvasMediaPresetList,
  AiCanvasMediaResult,
  AiCanvasPromptInput,
  AiCanvasPromptReference,
  AiCanvasSaveAssetInput,
  AiCanvasSaveOutputInput,
  AiCanvasVideoInput,
  CanvasSeed,
  CanvasSeedAsset,
  CanvasSeedOpenInput,
  CanvasSeedSegment,
  CanvasSeedStats,
  CreationCanvasAssetOption,
  CreationCanvasOpenOptions,
  CreationCanvasTarget,
  CreationCanvasTargetList,
  StarmixCanvasApi,
} from '../features/canvas/contract';

// 平台自己的通道：应用信息、备份与重置、更新、后台任务账本、模型流、配置中心。
export const SYSTEM_IPC = {
  appInfo: 'app:info',
  appReset: 'app:reset',
  backupExport: 'backup:export',
  backupPick: 'backup:pick',
  backupImport: 'backup:import',
  updateState: 'update:state',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  updateSaveSettings: 'update:save-settings',
  updateCache: 'update:cache',
  updateCacheClear: 'update:cache-clear',
  updatePickDir: 'update:pick-dir',
  updateMakeLatest: 'update:make-latest',
  updateTestSource: 'update:test-source',
  tasksList: 'tasks:list',
  taskCancel: 'tasks:cancel',
  taskVideoRecover: 'tasks:video-recover',
  llmStreams: 'llm:streams',
  llmStreamEvent: 'llm:stream-event',
  configGet: 'config:get',
  configAddProviderPreset: 'config:add-provider-preset',
  configUpdateProvider: 'config:update-provider',
  configDeleteProvider: 'config:delete-provider',
  configTestProvider: 'config:test-provider',
  configSetBinding: 'config:set-binding',
  configSetVideoProvider: 'config:set-video-provider',
  configSaveComfy: 'config:save-comfy',
  configSaveAppearance: 'config:save-appearance',
  configReveal: 'config:reveal',
} as const;

export const IPC = {
  ...WRITING_IPC,
  ...ASSETS_IPC,
  ...STORYBOARD_IPC,
  ...FILM_IPC,
  ...CANVAS_IPC,
  ...SYSTEM_IPC,
} as const;

export interface AppInfo {
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  dbPath: string;
  tables: number;
  views: number;
}

// ---------------- 「图」：资产 ----------------
// 资产实体、提取预览、风格与提示词草稿的类型已迁到 features/assets/contract.ts，
// 本文件只负责把它们转发给 preload / renderer。

// ---------------- 任务：放到后台的生成 ----------------
//
// 任务真相在 jobs 表。这里只做「人话字段」的映射，渲染进程不需要认识
// target_type / request_key 这些内部字段。

export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type TaskKind = 'script_split' | 'asset_extract' | 'shot_split' | 'image_gen' | 'video_gen' | 'export';

export interface TaskView {
  id: string;
  kind: TaskKind;
  status: TaskStatus;
  progress: number;
  /** 「第 1 集 · 30 秒档拆镜」这种一句话题目 */
  title: string;
  /** 运行中给「3 / 6 段」，结束时给结果，失败给原因 */
  detail: string | null;
  episodeId: string | null;
  episodeSeq: number | null;
  episodeTitle: string | null;
  /** 视频任务对应的段落，任务页「去画页」用 */
  segmentId: string | null;
  /** 视频/拆镜任务对应的段长档位，跳到画页时直接落在这档 */
  durationTarget: number | null;
  /** 图片任务对应的资产版本 */
  assetVersionId: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  canCancel: boolean;
  canOpen: boolean;
  /** 拆镜任务：本次结果是否已自动存入分镜库 */
  applied: boolean;
  /** 线上任务已拿到远端 id，可继续轮询而不重新提交。 */
  canRecover: boolean;
}

export interface TaskBoard {
  tasks: TaskView[];
  running: number;
}

/** 更新状态机：界面只认这几种相，不关心底层是哪个 updater */
export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';

/**
 * 更新线路。
 * off   = 不检查更新
 * lan   = 局域网：一台机器当更新服务器，其他设备填它的地址更新
 * github= 从指定 GitHub 仓库的 Releases 更新
 */
export type UpdateMode = 'off' | 'lan' | 'github';

/** 局域网更新服务的默认端口。服务器与客户端填地址时都从这里取默认值 */
export const DEFAULT_LAN_PORT = 8730;

/**
 * 局域网里这台机器是什么角色。
 * server = 建立更新服务器，把发布目录通过 HTTP 发出去
 * client = 从别人建好的服务器更新，只需要一个地址
 */
export type UpdateLanRole = 'server' | 'client';

export interface UpdateLanState {
  role: UpdateLanRole;
  /** 服务器：监听端口；客户端：恒为 0 */
  port: number;
  /** 服务器：发布目录；客户端：null */
  dir: string | null;
  /** 服务器：是否要求常驻（保存后自启）；客户端恒为 false */
  on: boolean;
  /** 服务器：此刻是否在监听 */
  running: boolean;
  /** 服务器：其他设备填这些地址之一；客户端为空 */
  urls: string[];
  /** 服务器：目录里认得的发布文件（只认 latest.yml / *.exe / *.exe.blockmap） */
  files: string[];
  /** 缺 latest.yml、端口被占、没网卡之类，一句话说清 */
  problem: string | null;
  /** 客户端：已保存的服务器地址；服务器为空 */
  url: string;
}

export interface UpdateState {
  phase: UpdatePhase;
  mode: UpdateMode;
  /** 本机检查更新用的地址；null = 当前线路还没配好 */
  sourceUrl: string | null;
  currentVersion: string;
  nextVersion: string | null;
  releaseNotes: string | null;
  /** 下载进度 0–100 */
  percent: number;
  message: string | null;
  autoDownload: boolean;
  lan: UpdateLanState;
  /**
   * 配置里记着的发布端设置，与当前角色无关。
   * 界面在两种视图之间来回切时靠它保住发布目录——`lan` 只描述当前角色，
   * 切到客户端后 dir 会变成 null，没有这一份就会把发布配置清空。
   */
  savedServer: { port: number; dir: string | null; on: boolean };
  github: { owner: string; repo: string };
}

export interface UpdateSettingsInput {
  mode: UpdateMode;
  autoDownload: boolean;
  lanRole: UpdateLanRole;
  /** 服务器监听端口 */
  lanPort: number;
  /** 服务器发布目录；null = 还没选 */
  lanDir: string | null;
  /** 服务器是否启用 */
  lanOn: boolean;
  /** 客户端填的服务器地址，可省略 http:// 与端口 */
  lanUrl: string;
  githubOwner: string;
  githubRepo: string;
}

/** 「测试连接」的结果：界面据此说清楚是通了还是哪里不对 */
export interface UpdateSourceTest {
  ok: boolean;
  /** 归一后的地址；地址本身写得不对时为空 */
  url: string;
  /** 对端 latest.yml 里的版本号 */
  version: string | null;
  latencyMs: number | null;
  message: string | null;
}

// ---------------- 配置中心：服务、用途绑定、提示词 ----------------

export type ProviderKind = 'llm' | 'image' | 'video';

/**
 * 视频服务的后端类型：同样是「生成视频」，走的协议完全不同。
 *
 * - `api`    线上视频模型 API（默认）。Grsai 的提交任务 → 轮询 → 下载。
 * - `comfy`  本地 ComfyUI。提交工作流 → WebSocket 监听 → 取产物。
 * - `newapi` New API 网管的视频任务接口（/v1/videos）。
 * - `buliang` 不良人网关的视频任务接口（/v1/videos）。字段名与 newapi 不同，
 *   参考素材还要先上传换地址，所以单列一个后端而不是复用 newapi。
 *
 * 加新的线上厂商不用改这里——那是 `api` 的一种参数差异；
 * 只有协议本身换了（比如要跑本地工作流）才新增一个值。
 */
export type VideoBackend = 'api' | 'comfy' | 'newapi' | 'buliang';

/** 会用到大模型的三个用途。任务名是稳定标识，不进界面。 */
export type LlmTask = 'asset-extract' | 'shot-split' | 'script-check' | 'script-adapt' | 'chapter-detect' | 'asset-prompt' | 'scene-four-view' | 'asset-brief' | 'h3-prompt';

export type LlmStreamStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';

/** 一条正在流式输出的模型请求。 */
export interface LlmStreamSession {
  id: string;
  task: LlmTask;
  /** 界面上的任务名，例如「分镜生成」 */
  label: string;
  /** 补充上下文，例如「第 1 集 · 第 3 段」 */
  detail: string | null;
  /** 调用方给的业务标识，例如 split:<快照>:<段号>；面板据此把流对到具体一段 */
  key: string | null;
  providerName: string;
  status: LlmStreamStatus;
  /** 已收到的正文总字数（不受保留文本长度上限影响） */
  chars: number;
  /** 已收到的思考总字数；思考模型会先吐很久 reasoning_content 再吐正文 */
  reasoningChars: number;
  startedAt: number;
  updatedAt: number;
  error: string | null;
}

export interface LlmStreamView extends LlmStreamSession {
  /** 当前保留的输出全文；超长只留尾部 */
  text: string;
  /** 当前保留的思考全文；超长只留尾部 */
  reasoning: string;
  /** 列表用的一行摘要 */
  preview: string;
}

export interface LlmStreamEvent {
  type: 'start' | 'update' | 'end';
  session: LlmStreamSession;
  /** 这一笔增量属于哪个通道；两个通道各自计字数，不能混算 */
  channel: 'content' | 'reasoning';
  /** 本次新增片段对应总字数的起点；界面据此跳过列表快照里已有的部分 */
  fromChars: number;
  /** start 为已有全文，update / end 为本次新增片段 */
  append: string;
}

export interface ProviderParams {
  temperature: number | null;
  maxTokens: number | null;
  timeoutMs: number | null;
  /** 视频服务单次最长秒数；null = 按模型档位自动判断 */
  videoMaxSeconds: number | null;
  /** 视频服务走哪套协议；只有 kind='video' 时有意义，null 按 'api' 处理 */
  videoBackend: VideoBackend | null;
  /**
   * ComfyUI 连接地址：http(s)://host:port 直连，或 user@host[:端口] SSH 隧道。
   * 字段名沿用旧版以兼容已有配置；HTTP 直连不需要 SSH 或 API Key。
   * 隧道端口固定用本地 18188，避免和 ComfyUI 默认的 8188 撞车。
   */
  comfySshHost: string | null;
}


export interface ProviderView {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  model: string;
  params: ProviderParams;
  hasKey: boolean;
  /** 只回尾巴四位，用于辨认是哪把 Key */
  keyHint: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface BindingView {
  task: LlmTask;
  label: string;
  /** 该用途在应用里是否已经有调用点 */
  implemented: boolean;
  providerId: string | null;
  providerName: string | null;
  /** 生效模型：绑定覆盖 > 服务默认 */
  model: string | null;
  temperature: number | null;
  /** 只属于这条绑定的覆盖值，空表示跟随服务 */
  overrideModel: string | null;
  overrideTemperature: number | null;
}

/** 内置视频工作流的可调项：加速开关与加速步数 */
export interface ComfySettings {
  turboMode: boolean;
  turboSteps: number;
}

/** 外观主题：跟随系统 / 浅色 / 深色 */
export type ThemeMode = 'system' | 'light' | 'dark';

export const THEME_MODES: ThemeMode[] = ['system', 'light', 'dark'];

export interface AppearanceSettings {
  theme: ThemeMode;
}

export interface ConfigView {
  providers: ProviderView[];
  bindings: BindingView[];
  /** 当前生效的视频服务 id；null = 还没选 */
  videoProviderId: string | null;
  /** 当前生效的视频服务名 */
  videoProviderName: string | null;
  /** 内置视频工作流的加速设置 */
  comfy: ComfySettings;
  /** 外观主题；界面顶栏据此显示当前档位 */
  appearance: AppearanceSettings;
  /** 拆镜引擎：全局设置，顶栏常驻切换 */
  split: SplitSettings;
  /** 通用设置：生成并发段数，拆镜与资产出图共用 */
  general: { concurrency: number };
  configPath: string;
  secretsPath: string;
  /** 用户覆盖提示词的目录；没有覆盖文件时也显示这个路径 */
  skillsPath: string;
  /** 明文是当前选择；字段保留以便将来切加密而不改契约 */
  keyStorage: 'plain' | 'encrypted';
  defaultProviderId: string | null;
  /** 配置损坏、旧配置迁移失败等需要让人看见的情况 */
  warnings: string[];
}

/** 新增服务只认预设：其余字段由主进程按预设组装，界面不传 */
export interface ProviderPresetInput {
  presetId: string;
  /** 留空沿用预设里的默认名称 */
  name?: string;
  apiKey?: string;
}

/** 编辑已有服务：只能改名称、密钥与本地 ComfyUI 连接地址 */
export interface ProviderUpdateInput {
  id: string;
  name?: string;
  /** undefined = 不改；空字符串 = 清除 */
  apiKey?: string;
  /** 仅本地 ComfyUI 服务：新的连接地址（HTTP 直连或 SSH 目标）；undefined = 不改 */
  comfyTarget?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number | null;
  message: string;
  detail: string | null;
}

export interface SkillFileDetail {
  name: string;
  text: string;
  overridden: boolean;
}

/** 一个技能 = 一个文件夹：提示词、系统指令、输出契约、检查器都在里面 */
export interface SkillSummary {
  id: string;
  label: string;
  /** 能力槽位：同一槽位可以有多个技能，同一时间只有一个生效 */
  task: string;
  version: string;
  kind: 'json' | 'text';
  active: boolean;
  issues: string[];
  files: SkillFileDetail[];
  vars: string[];
  requires: string[];
  provides: string[];
}

export type RevealTarget = 'skills' | 'config' | 'data' | 'media' | 'app' | 'cache';

/** 更新缓存：electron-updater 下载安装包时用的临时目录，装完/清空后就该是空的 */
export interface UpdateCacheInfo {
  dir: string;
  bytes: number;
}

/** 备份里包含哪几类数据；导入时会整体覆盖本机同类数据 */
export interface BackupContents {
  database: boolean;
  media: boolean;
  providers: boolean;
  secrets: boolean;
  skills: boolean;
}

export interface BackupStats {
  projects: number;
  episodes: number;
  segments: number;
  assets: number;
  outputs: number;
  providers: number;
  mediaFiles: number;
  mediaBytes: number;
  skills: number;
}

export interface BackupSummary {
  appVersion: string;
  createdAt: number;
  /** 备份库已应用到哪一版迁移；比本机新时不允许导入 */
  schemaVersion: string;
  contents: BackupContents;
  stats: BackupStats;
  fileSize: number;
}

export interface BackupExportResult {
  filePath: string;
  summary: BackupSummary;
}

export interface BackupPickResult {
  filePath: string;
  summary: BackupSummary;
}

/** 导入会覆盖本机全部数据，和重置一样要求手输确认词 */
export const BACKUP_RESTORE_WORD = '导入';

/** preload 暴露给渲染进程的白名单接口 */
export interface StarmixApi {
  getAppInfo(): Promise<AppInfo>;
  listProjects(): Promise<ProjectSummary[]>;
  createProject(input: ProjectCreateInput): Promise<ProjectSummary>;
  renameProject(projectId: string, name: string): Promise<ProjectSummary>;
  /** 连同这个项目的剧本、资产、分镜、成片与媒体文件一起删除，不可撤销 */
  deleteProject(projectId: string): Promise<ProjectDeleteResult>;
  listEpisodes(projectId: string): Promise<EpisodeSummary[]>;
  pickTextFile(): Promise<{ fileName: string; text: string } | null>;
  parseNovel(input: { text: string; fileName: string }): Promise<ParsedNovelInfo>;
  planImport(input: { projectId: string; token: string; mode: ImportMode; perEpisode: number }): Promise<ImportSummary>;
  applyImport(input: { projectId: string; token: string; mode: ImportMode; perEpisode: number }): Promise<ImportResult>;
  getEpisodeDetail(episodeId: string): Promise<EpisodeDetail | null>;
  saveEpisodeScript(episodeId: string, text: string): Promise<SaveScriptResult>;
  setEpisodeAspect(episodeId: string, aspectRatio: string): Promise<void>;
  getProjectAssetStyle(projectId: string): Promise<ProjectAssetStyle>;
  updateProjectAssetStyle(projectId: string, profile: AssetStyleProfile, expectedHash: string): Promise<ProjectAssetStyle>;
  confirmAssetImageStyle(imageId: string, expectedHash: string): Promise<void>;
  previewAssetImage(versionId: string, mode: AssetImageMode): Promise<AssetImagePreview>;
  listAssets(projectId: string): Promise<AssetListItem[]>;
  getAssetDetail(assetId: string): Promise<AssetDetail | null>;
  createAsset(input: {
    projectId: string;
    episodeId: string;
    type: AssetType;
    name: string;
    description: string;
    /** 角色是否为群像；其他类型忽略 */
    isGroup?: boolean;
  }): Promise<string>;
  renameAsset(assetId: string, name: string): Promise<void>;
  /** 给资产加一个别名；与其他资产在本项目同类型下重名时报错 */
  addAssetAlias(assetId: string, alias: string): Promise<void>;
  removeAssetAlias(assetId: string, alias: string): Promise<void>;
  deleteAsset(assetId: string): Promise<void>;
  createAssetVersion(assetId: string, label: string): Promise<string>;
  updateAssetVersion(
    versionId: string,
    input: { label?: string; description?: string; genPrompt?: string | null; isLocked?: boolean; promptSourceFingerprint?: string },
  ): Promise<void>;
  deleteAssetVersion(versionId: string): Promise<void>;
  setActiveAssetVersion(assetId: string, versionId: string): Promise<void>;
  addAssetImage(versionId: string): Promise<number>;
  /** 用图像服务给这个造型生成一张定妆图，完成后返回最新资产详情 */
  generateAssetImage(versionId: string, mode: AssetImageMode, previewFingerprint: string): Promise<AssetDetail>;
  /**
   * 让模型按这个造型的描述重写一版生图提示词。
   * 只返回文本，不落库、不出图——填进输入框由人过目，改完再保存。
   */
  regenerateAssetPrompt(versionId: string): Promise<string>;
  /** 保存资产的「用户补充设定」 */
  saveAssetSettingNote(assetId: string, text: string): Promise<void>;
  /** 让模型看这张参考图，写一句形象描述并长期绑定在图上 */
  generateAssetBrief(imageId: string): Promise<string>;
  /** 手动改写或清空某张图的形象描述 */
  saveAssetBrief(imageId: string, text: string): Promise<void>;
  prepareAssetPromptDraft(versionId: string, allowDesignDetails: boolean): Promise<AssetPromptDraft>;
  removeAssetImage(imageId: string): Promise<void>;
  setPrimaryAssetImage(imageId: string): Promise<void>;
  extractAssets(episodeId: string, targets?: string[], engine?: SplitEngineId): Promise<ExtractionResult>;
  /** 覆盖式提取：先对比现有资产，确认保留名单后再写入 */
  previewAssetExtraction(episodeId: string, engine?: SplitEngineId): Promise<AssetExtractionPreview>;
  applyAssetExtraction(token: string, keepAssetIds: string[]): Promise<AssetExtractionApplyResult>;
  /** 这一集按当前引擎能从哪份稿提取资产 */
  getAssetSourceState(episodeId: string, engine: SplitEngineId): Promise<AssetSourceState>;
  /** 这一集分镜点名、且资产库里还没有的资产 */
  listMissingAssets(episodeId: string): Promise<string[]>;
  listAssetVersions(projectId: string): Promise<AssetVersionOption[]>;
  getShotsBoard(
    episodeId: string,
    durationTarget: number | null,
    setId?: string | null,
  ): Promise<ShotsBoard>;
  getSegmentDetail(segmentId: string): Promise<SegmentDetail | null>;
  createSegment(episodeId: string, durationTarget: number): Promise<SegmentDetail>;
  saveSegment(segmentId: string, input: SegmentSaveInput): Promise<SegmentDetail>;
  deleteSegment(segmentId: string): Promise<void>;
  setShotAssets(shotId: string, assets: ShotAssetInput[]): Promise<SegmentDetail>;
  exportShotsMarkdown(episodeId: string, durationTarget: number): Promise<ShotsExportResult>;
  getSplitPreparation(episodeId: string, durationTarget: number, engine?: SplitEngineId): Promise<SplitPreparation>;
  /** 当前拆镜引擎与来源是否可用（顶栏切换后分镜页用它更新门槛） */
  getSplitSourceState(episodeId: string, engine: SplitEngineId): Promise<SplitEngineState>;
  getSplitSettings(): Promise<SplitSettings>;
  setSplitEngine(engine: SplitEngineId): Promise<SplitSettings>;
  prepareSplitSnapshot(input: StartSplitJobInput & { requestId: string }): Promise<SplitSnapshotView>;
  cancelSplitSnapshot(requestId: string): Promise<void>;
  onSplitSnapshotProgress(handler: (progress: SplitAnalysisProgress) => void): () => void;
  retrySplitJob(jobId: string, seq: number): Promise<SplitJobDetail>;
  splitSegment(input: SplitSegmentInput): Promise<SplitSegmentDraft>;
  applySplit(input: SplitApplyInput): Promise<SplitApplyResult>;
  /** 重新生成当前分镜套里缺的那一段，成功后直接写入这一套 */
  regenerateSetSegment(setId: string, sourceIndex: number): Promise<string>;
  /** 把这一套设为这一档默认打开的 */
  activateSegmentSet(setId: string): Promise<void>;
  /** 删掉一套分镜：段、镜头、视频记录与文件一起清 */
  deleteSegmentSet(setId: string): Promise<void>;
  /** 后台任务：拆镜 / 图片 / 视频都在这里看 */
  listTasks(): Promise<TaskBoard>;
  /** 当前可监控的流式模型请求 */
  listLlmStreams(): Promise<LlmStreamView[]>;
  /** 模型流式增量的推送；返回取消订阅函数 */
  onLlmStreamEvent(handler: (event: LlmStreamEvent) => void): () => void;
  cancelTask(jobId: string): Promise<void>;
  recoverVideoJob(jobId: string): Promise<CanvasBoard>;
  /** 把一次拆镜放进后台；立即返回，进度看 listTasks */
  startSplitJob(input: StartSplitJobInput): Promise<{ jobId: string }>;
  getSplitJob(jobId: string): Promise<SplitJobDetail>;
  /** 拆镜运行态（阶段、每段耗时与思考量）；轻量，供运行面板轮询 */
  getSplitJobRun(jobId: string): Promise<SplitJobRun>;
  markSplitJobApplied(jobId: string): Promise<void>;
  getScreenplay(episodeId: string): Promise<ScreenplayView>;
  saveScreenplay(episodeId: string, text: string): Promise<ScreenplaySaveResult>;
  convertScreenplay(episodeId: string, overwrite: boolean): Promise<ScreenplayConvertResult>;
  /** 中断正在进行的转换；已生成的半截不会写库 */
  cancelScreenplay(episodeId: string): Promise<void>;
  /** 订阅转换进度，返回取消订阅的函数 */
  onScreenplayProgress(handler: (progress: ScreenplayProgress) => void): () => void;
  getCanvasBoard(
    episodeId: string,
    durationTarget: number | null,
    setId?: string | null,
  ): Promise<CanvasBoard>;
  /** 在独立的强制最大化窗口里打开项目创作画布；带 episodeId 时打开本集画布 */
  openCreationCanvasWindow(projectId: string, options?: CreationCanvasOpenOptions): Promise<void>;
  /** 把当前这一集、这一档、这一套分镜铺进本集画布；返回将要落地的规模 */
  seedEpisodeCanvas(input: CanvasSeedOpenInput): Promise<CanvasSeedStats>;
  /** 这一段会发给模型的提示词（只读，不调模型） */
  previewSegmentPrompt(segmentId: string, selectedImageIds?: string[]): Promise<string>;
  /** 预览这一段将带入的全部资产参考图，生成前可编辑选择 */
  previewSegmentReferences(segmentId: string): Promise<CanvasReferencePreview>;
  /** 保存本段生成前确认的候选图；每个资产版本最多一张。 */
  saveSegmentReferenceSelection(segmentId: string, selectedImageIds: string[]): Promise<CanvasReferencePreview>;
  /** 把「已绑定但没生成图」的资产版本设为暂不绑定（true）或恢复提醒（false） */
  setSegmentReferenceSkip(
    segmentId: string,
    assetVersionId: string,
    skipped: boolean,
  ): Promise<CanvasReferencePreview>;
  /** 生成一段视频；完成后返回最新看板 */
  generateSegmentVideo(segmentId: string, selectedImageIds?: string[]): Promise<CanvasBoard>;
  /** 中断正在跑的生成；已经下载的文件不会入账 */
  cancelSegmentVideo(segmentId: string): Promise<void>;
  selectCanvasOutput(outputId: string): Promise<CanvasBoard>;
  deleteCanvasOutput(outputId: string): Promise<CanvasBoard>;
  /** 读一条片子的工作流快照；线上 API 生成的没有，返回 null */
  readOutputWorkflow(outputId: string): Promise<CanvasWorkflowSnapshot | null>;
  onCanvasProgress(handler: (progress: CanvasProgress) => void): () => void;
  /** 当前更新状态；「检查更新」等主动操作都返回最新状态 */
  updateState(): Promise<UpdateState>;
  updateCheck(): Promise<UpdateState>;
  updateDownload(): Promise<UpdateState>;
  /** 退出并安装：未保存的编辑会丢，按钮上要写清楚 */
  updateInstall(): Promise<void>;
  updateSaveSettings(input: UpdateSettingsInput): Promise<UpdateState>;
  /** 选发布目录（服务器角色用），取消返回 null */
  updatePickDir(): Promise<string | null>;
  /** 给发布目录补一份 latest.yml：目录里只有安装包时用 */
  updateMakeLatest(): Promise<UpdateState>;
  /** 试连一个局域网更新地址：拉 latest.yml，回版本号或具体原因 */
  updateTestSource(url: string): Promise<UpdateSourceTest>;
  /** 更新缓存占了多少地方（下载下来的安装包会留在这里） */
  updateCache(): Promise<UpdateCacheInfo>;
  updateCacheClear(): Promise<UpdateCacheInfo>;
  /** 清空本机全部数据并重启；confirm 必须与界面提示的确认词一致 */
  resetAppData(confirm: string): Promise<{ removed: number }>;
  /** 把项目、素材、模型服务与密钥、技能和工作流导出成一个 .starmix 备份文件 */
  exportBackup(): Promise<BackupExportResult | null>;
  /** 选择备份文件并读出清单；不修改任何数据 */
  pickBackup(): Promise<BackupPickResult | null>;
  /** 用备份覆盖本机全部数据并重启；confirm 必须等于 BACKUP_RESTORE_WORD */
  importBackup(filePath: string, confirm: string): Promise<{ restored: true }>;
  /** 主进程推送的状态变化（检查中 / 有新版 / 下载进度 / 可安装） */
  onUpdateState(handler: (state: UpdateState) => void): () => void;
  getConfig(): Promise<ConfigView>;
  addProviderPreset(input: ProviderPresetInput): Promise<ConfigView>;
  updateProvider(input: ProviderUpdateInput): Promise<ConfigView>;
  deleteProvider(providerId: string): Promise<ConfigView>;
  testProvider(providerId: string): Promise<ProviderTestResult>;
  setBinding(input: {
    task: LlmTask;
    providerId: string | null;
    model: string | null;
    temperature: number | null;
  }): Promise<ConfigView>;
  /** 选当前生效的视频服务；null = 取消选择 */
  setVideoProvider(providerId: string | null): Promise<ConfigView>;
  /** 保存内置视频工作流的加速设置 */
  saveComfySettings(input: { turboMode: boolean; turboSteps: number }): Promise<ConfigView>;
  /** 保存外观主题；主进程同时切换 nativeTheme，两个窗口立即跟随 */
  saveAppearance(input: { theme: ThemeMode }): Promise<ConfigView>;
  revealPath(target: RevealTarget): Promise<void>;
}
