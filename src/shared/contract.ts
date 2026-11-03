// 主进程与渲染进程之间的唯一契约。
// 两侧都从这里取类型与通道名，避免字符串各写一份。

import type { DialogueMode, PerformanceMode } from './modes.mjs';

export const IPC = {
  appInfo: 'app:info',
  updateState: 'update:state',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  updateSaveSettings: 'update:save-settings',
  updateCache: 'update:cache',
  updateCacheClear: 'update:cache-clear',
  updatePickDir: 'update:pick-dir',
  projectsList: 'projects:list',
  episodesList: 'episodes:list',
  pickTextFile: 'dialog:pick-text',
  importParse: 'import:parse',
  importPlan: 'import:plan',
  importApply: 'import:apply',
  episodeDetail: 'episode:detail',
  episodeSaveScript: 'episode:save-script',
  assetsList: 'assets:list',
  assetDetail: 'assets:detail',
  assetCreate: 'assets:create',
  assetRename: 'assets:rename',
  assetDelete: 'assets:delete',
  assetVersionCreate: 'assets:version-create',
  assetVersionUpdate: 'assets:version-update',
  assetVersionDelete: 'assets:version-delete',
  assetSetActiveVersion: 'assets:set-active-version',
  assetImageAdd: 'assets:image-add',
  assetImageGenerate: 'assets:image-generate',
  assetImageRemove: 'assets:image-remove',
  assetImagePrimary: 'assets:image-primary',
  assetExtract: 'assets:extract',
  assetVersions: 'assets:versions',
  shotsBoard: 'shots:board',
  segmentDetail: 'shots:segment-detail',
  segmentCreate: 'shots:segment-create',
  segmentSave: 'shots:segment-save',
  segmentDelete: 'shots:segment-delete',
  shotAssetsSet: 'shots:set-assets',
  shotsExport: 'shots:export',
  splitPrepare: 'shots:split-prepare',
  splitSegment: 'shots:split-segment',
  splitApply: 'shots:split-apply',
  tasksList: 'tasks:list',
  taskCancel: 'tasks:cancel',
  splitJobStart: 'tasks:split-start',
  splitJobGet: 'tasks:split-get',
  splitJobApplied: 'tasks:split-applied',
  screenplayGet: 'screenplay:get',
  screenplaySave: 'screenplay:save',
  screenplayConvert: 'screenplay:convert',
  screenplayCancel: 'screenplay:cancel',
  screenplayProgress: 'screenplay:progress',
  canvasBoard: 'canvas:board',
  canvasGenerate: 'canvas:generate',
  canvasCancel: 'canvas:cancel',
  canvasProgress: 'canvas:progress',
  canvasPrompt: 'canvas:prompt',
  canvasSelectOutput: 'canvas:select-output',
  canvasDeleteOutput: 'canvas:delete-output',
  configGet: 'config:get',
  configSaveProvider: 'config:save-provider',
  configDeleteProvider: 'config:delete-provider',
  configTestProvider: 'config:test-provider',
  configSetBinding: 'config:set-binding',
  configReveal: 'config:reveal',
  promptsList: 'prompts:list',
  promptsRead: 'prompts:read',
  promptsSave: 'prompts:save',
  promptsReset: 'prompts:reset',
} as const;

export type EpisodeStage = 'empty' | 'scripted' | 'storyboarded' | 'rendered';

export interface ProjectSummary {
  id: string;
  name: string;
}

export interface EpisodeSummary {
  id: string;
  projectId: string;
  seq: number;
  title: string;
  durationTarget: number;
  aspectRatio: string;
  resolution: string;
  /** 由数据推导，不存状态机（ADR #1） */
  stage: EpisodeStage;
  has: {
    script: boolean;
    assets: boolean;
    segments: boolean;
    video: boolean;
  };
  counts: {
    segments: number;
    shots: number;
    assets: number;
    videos: number;
  };
  /** 标黄计数（ADR #2）：上游变过、下游尚未重做 */
  stale: {
    assets: number;
    images: number;
    segments: number;
    shots: number;
    outputs: number;
  };
}

export interface AppInfo {
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  dbPath: string;
  tables: number;
  views: number;
}

// ---------------- 「文」：导入与剧本 ----------------

export type ImportMode = 'append' | 'overwrite';

export interface ParsedNovelInfo {
  /** 主进程里的草稿句柄：正文不来回传，避免几 MB 文本走 IPC */
  token: string;
  fileName: string;
  charCount: number;
  chapterCount: number;
  chapters: Array<{ seq: number; title: string; charCount: number; preview: string }>;
}

export interface ImportPlanItem {
  seq: number;
  title: string;
  chapterFrom: number;
  chapterTo: number;
  action: 'add' | 'replace';
  manualEdits: boolean;
  segmentCount: number;
  videoCount: number;
}

export interface ImportDeletedItem {
  seq: number;
  title: string;
  manualEdits: boolean;
  segmentCount: number;
  videoCount: number;
}

export interface ImportSummary {
  added: number;
  replaced: number;
  deleted: number;
  manualEditsLost: number;
  segmentsAffected: number;
  videosAffected: number;
}

export interface ImportPlan {
  mode: ImportMode;
  perEpisode: number;
  chapterCount: number;
  episodeCount: number;
  items: ImportPlanItem[];
  deleted: ImportDeletedItem[];
  summary: ImportSummary;
}

export interface ImportResult {
  batchId: string;
  summary: ImportSummary;
}

export interface EpisodeDetail {
  id: string;
  seq: number;
  title: string;
  scriptText: string;
  charCount: number;
  updatedAt: number;
  durationTarget: number;
  aspectRatio: string;
  resolution: string;
  chapterFrom: number;
  chapterTo: number;
  chapters: Array<{ seq: number; title: string; charCount: number }>;
  counts: { segments: number; shots: number; assets: number; videos: number };
  stale: { assets: number; images: number; segments: number; outputs: number };
  /** 剧本与「原文按章拼装」不一致 = 手工改过，覆盖导入会冲掉 */
  manualEdits: boolean;
}

export interface SaveScriptResult {
  hash: string;
  charCount: number;
  changed: boolean;
}

// ---------------- 「文」：剧本稿（小说 → 剧本） ----------------
//
// 剧本稿是派生物：原文永远保留，剧本稿只负责两件事——
// 1. 让台词以「角色：台词」的形式存在，段数才有得算（台词容量 55/73/110）。
// 2. 让分镜拿到场景与动作，而不是一段散文。
//
// 台词来源标记（COCO-23，已批准）：保留 / 改写 / 新增。
// 保留不标记；改写与新增在行尾写 ※改写 / ※新增，便于逐条核对。
// ※切分 已停用（2026-11-02 用户裁定：长台词改为改写），旧稿里出现的按改写计。

export type ScriptSource = 'novel' | 'screenplay';

export type LineMark = 'kept' | 'rewritten' | 'added';

export interface ScreenplayStats {
  scenes: number;
  dialogueLines: number;
  dialogueChars: number;
  actionChars: number;
  /** 台词占全部可见字的比例，0–1 */
  dialogueRatio: number;
  avgLineChars: number;
  longestLineChars: number;
  /** 超过一镜预算（16 字，4 秒）的台词句数 */
  longLines: number;
  marks: Record<LineMark, number>;
}

export interface ScreenplayView {
  episodeId: string;
  text: string;
  hash: string | null;
  promptVersion: string | null;
  updatedAt: number | null;
  /** 剧本稿基于旧原文：原文改过但没重转 */
  outdated: boolean;
  stats: ScreenplayStats;
}

export interface ScreenplaySaveResult {
  hash: string;
  changed: boolean;
  stats: ScreenplayStats;
}

export interface ScreenplayConvertResult {
  text: string;
  hash: string;
  promptVersion: string;
  elapsedMs: number;
  stats: ScreenplayStats;
}

/** 转换过程中的心跳：只报「已经生成多少字」，正文等结束后一次给全 */
export interface ScreenplayProgress {
  episodeId: string;
  chars: number;
  elapsedMs: number;
}

// ---------------- 「图」：资产 ----------------

export type AssetType = 'character' | 'prop' | 'scene';

export interface AssetListItem {
  id: string;
  type: AssetType;
  name: string;
  description: string;
  versionCount: number;
  imageCount: number;
  isLocked: boolean;
  stale: boolean;
  originEpisodeId: string | null;
}

export interface AssetVersionView {
  id: string;
  label: string;
  seq: number;
  description: string;
  genPrompt: string | null;
  contentHash: string;
  isLocked: boolean;
  promptVersion: string | null;
  imageCount: number;
  staleImages: number;
}

export interface AssetImageView {
  id: string;
  versionId: string;
  role: string;
  url: string;
  filePath: string;
  isPrimary: boolean;
  createdAt: number;
}

export interface AssetDetail extends AssetListItem {
  sourceQuote: string | null;
  promptVersion: string | null;
  activeVersionId: string | null;
  updatedAt: number;
  versions: AssetVersionView[];
  images: AssetImageView[];
}

export interface ExtractionResult {
  created: number;
  skipped: Array<{ name: string; reason: string }>;
  promptVersion: string;
}

// ---------------- 「镜」：段落与镜头 ----------------

export type ShotAssetRole = 'subject' | 'prop' | 'scene';

/** 绑定资产时可选的一条造型 */
export interface AssetVersionOption {
  assetId: string;
  assetName: string;
  assetType: AssetType;
  versionId: string;
  versionLabel: string;
  isLocked: boolean;
}

export interface ShotAssetView {
  assetId: string;
  assetName: string;
  assetType: AssetType;
  versionId: string;
  versionLabel: string;
  role: ShotAssetRole;
  /** 绑定时快照与当前资产版本不一致 */
  stale: boolean;
}

export interface ShotView {
  id: string;
  seq: number;
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  prompt: string | null;
  updatedAt: number;
  assets: ShotAssetView[];
  stale: boolean;
}

export interface SegmentSummary {
  id: string;
  seq: number;
  title: string;
  durationTarget: number;
  /** 拆镜时选的表演模式（COCO-30），决定镜头里表情写到什么程度 */
  performanceMode: PerformanceMode;
  /** 拆镜时选的台词模式（COCO-32） */
  dialogueMode: DialogueMode;
  /** 武戏增强（COCO-31）：只影响打斗段的写法 */
  combat: boolean;
  expectedShots: number;
  shotCount: number;
  totalMs: number;
  isValid: boolean;
  violation: 'shot_count' | 'duration_sum' | null;
  stale: boolean;
  assetCount: number;
  /** 拆镜时要用、但资产库里没有的名字（提示补建） */
  missingAssets: string[];
}

export interface SegmentDetail extends SegmentSummary {
  episodeId: string;
  carryIn: string | null;
  carryOut: string | null;
  promptVersion: string | null;
  updatedAt: number;
  shots: ShotView[];
}

export interface ShotsBoard {
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  /** 当前打开的是哪一档（15 / 20 / 30） */
  durationTarget: number;
  /** 三档各自的存量：切档时靠它显示「有几段、几条片子」 */
  durationSets: DurationSetView[];
  /** 这一集的默认段长（新建段落、没选过档时用） */
  defaultDuration: number;
  segments: SegmentSummary[];
}

/** 同一集、同一个段长的一份分镜。三档各存各的，互不覆盖（2026-11-02 用户要求）。 */
export interface DurationSetView {
  durationTarget: number;
  segmentCount: number;
  videoCount: number;
}

export interface ShotInput {
  /** 没有 id 表示新增 */
  id?: string;
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  prompt: string | null;
  /** 这一镜画面里的资产名（自动拆分时由模型给出，手动保存时原样带回） */
  cast?: string[];
}

export interface SegmentSaveInput {
  title: string;
  durationTarget: number;
  carryIn: string | null;
  carryOut: string | null;
  shots: ShotInput[];
}

export interface ShotAssetInput {
  versionId: string;
  role: ShotAssetRole;
}

export interface ShotsExportResult {
  filePath: string | null;
  segmentCount: number;
  charCount: number;
}

// ---------------- 「镜」：自动拆分 ----------------
//
// 三步：切块（本地）→ 逐块调模型（一次一段）→ 预览确认后写入。
// 切成几段由段长决定，不让人手填段数——段长是硬约束，段数是它的结果。
//
// 写入一律是「整档替换」：同一集、同一个段长的旧分镜连同它的视频全部删掉，
// 换成本次的结果。不同段长各存一份，互不影响（2026-11-02 用户要求）。

/** 切好的一块剧本，还没花 token */
export interface SplitBlock {
  index: number;
  chars: number;
  estimateMs: number;
  /** 开头几十字，用来在预览里辨认边界 */
  preview: string;
  text: string;
}

export interface SplitPlan {
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  durationTarget: number;
  expectedShots: number;
  /** 本次切的是哪一份：有剧本稿就切剧本稿 */
  source: ScriptSource;
  /** 剧本稿的统计；来源是原文时为 null */
  screenplay: ScreenplayStats | null;
  scriptChars: number;
  /** 按 4 字/秒估算的全片时长（原文口径） */
  estimateMs: number;
  /** 按台词容量给的建议段数（COCO-20） */
  recommendedSegments: number;
  /** 本次实际切几段：人选的，默认取建议值 */
  segmentCount: number;
  blocks: SplitBlock[];
  /** 这一档（同一集、同段长）已有的段落数 */
  existingSegments: number;
  /** 这一档已有的视频条数：覆盖会把它们一起删掉，界面上要先说清 */
  existingVideos: number;
}

export interface SplitSegmentInput {
  episodeId: string;
  seq: number;
  text: string;
  durationTarget: number;
  carryIn: string | null;
  /** 三个模式维度（COCO-30 / 31 / 32）：决定这次拼哪几段规则进提示词 */
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  /** 准备页手写的系统提示词：放在所有规则之前，优先级最高 */
  extraPrompt: string | null;
}

export interface SplitShotDraft {
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  /** 这一镜画面里的资产名，已按资产库过滤，只可能是库里存在的名字 */
  cast: string[];
}

export interface SplitSegmentDraft {
  seq: number;
  title: string;
  carryIn: string | null;
  carryOut: string | null;
  durationTarget: number;
  /** 生成这一段时用的模式，原样带回，写入时不用再猜 */
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  expectedShots: number;
  totalMs: number;
  /** 模型给的时长被修正过（加起来不等于段长） */
  repaired: boolean;
  /** 空表示可以写入；有值就说明这段要先重试或剔除 */
  problem: string | null;
  promptVersion: string;
  /** 这一段要用、但资产库里没有的名字；提示补建，不写进任何镜头 */
  missing: string[];
  shots: SplitShotDraft[];
}

export interface SplitItemInput {
  title: string;
  durationTarget: number;
  carryIn: string | null;
  carryOut: string | null;
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  promptVersion: string | null;
  missing?: string[];
  shots: SplitShotDraft[];
}

export interface SplitApplyInput {
  episodeId: string;
  /** 覆盖哪一档：只删这个段长的旧分镜与视频，其他档不动 */
  durationTarget: number;
  items: SplitItemInput[];
}

export interface SplitApplyResult {
  durationTarget: number;
  created: number;
  /** 被覆盖掉的旧段落数 */
  deleted: number;
  /** 随旧段落一起删掉的视频条数（文件也删了） */
  deletedVideos: number;
}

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
}

export interface TaskBoard {
  tasks: TaskView[];
  running: number;
}

export interface StartSplitJobInput {
  episodeId: string;
  durationTarget: number;
  count: number | null;
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  extraPrompt: string | null;
}

/** 后台拆镜的完整结果：断点重试要原文，写入要段落与段长 */
export interface SplitJobDetail {
  id: string;
  status: TaskStatus;
  progress: number;
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  durationTarget: number;
  blocks: SplitBlock[];
  drafts: SplitSegmentDraft[];
  errors: Array<{ seq: number; message: string }>;
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  extraPrompt: string | null;
  applied: boolean;
}

/** 更新状态机：界面只认这几种相，不关心底层是哪个 updater */
export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';

/**
 * 更新线路。
 * off   = 不检查更新
 * lan   = 本机开端口当更新服务器，同网段的设备从这台机器更新
 * github= 从指定 GitHub 仓库的 Releases 更新
 */
export type UpdateMode = 'off' | 'lan' | 'github';

export interface UpdateLanState {
  /** 空 = 本机当服务器；非空 = 只当客户端，连这台机器 */
  host: string;
  port: number;
  /** 发布目录：放 latest.yml 与安装包的地方 */
  dir: string | null;
  running: boolean;
  /** 别的设备填这些地址之一就能更新 */
  urls: string[];
  /** 目录里认得的发布文件（只认 latest.yml / *.exe / *.exe.blockmap） */
  files: string[];
  /** 缺 latest.yml、端口被占、没网卡之类，一句话说清 */
  problem: string | null;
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
  github: { owner: string; repo: string };
}

export interface UpdateSettingsInput {
  mode: UpdateMode;
  autoDownload: boolean;
  /** 空 = 本机当服务器 */
  lanHost: string;
  lanPort: number;
  /** null = 还没选发布目录 */
  lanDir: string | null;
  githubOwner: string;
  githubRepo: string;
}

// ---------------- 配置中心：服务、用途绑定、提示词 ----------------

export type ProviderKind = 'llm' | 'image' | 'video';

/** 会用到大模型的三个用途。任务名是稳定标识，不进界面。 */
export type LlmTask = 'asset-extract' | 'shot-split' | 'script-check' | 'script-adapt';

export interface ProviderParams {
  temperature: number | null;
  maxTokens: number | null;
  timeoutMs: number | null;
  /** 视频服务单次最长秒数；null = 按模型档位自动判断 */
  videoMaxSeconds: number | null;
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

export interface ConfigView {
  providers: ProviderView[];
  bindings: BindingView[];
  configPath: string;
  secretsPath: string;
  /** 用户覆盖提示词的目录；没有覆盖文件时也显示这个路径 */
  promptsPath: string;
  /** 明文是当前选择；字段保留以便将来切加密而不改契约 */
  keyStorage: 'plain' | 'encrypted';
  defaultProviderId: string | null;
  /** 配置损坏、旧配置迁移失败等需要让人看见的情况 */
  warnings: string[];
}

export interface ProviderInput {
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

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number | null;
  message: string;
  detail: string | null;
}

export interface PromptListItem {
  id: string;
  title: string;
  version: string;
  source: 'builtin' | 'override';
  chars: number;
  updatedAt: number;
}

export interface PromptDetail extends PromptListItem {
  text: string;
  builtinVersion: string;
  builtinText: string;
}

export interface PromptSaveResult {
  version: string;
  previousVersion: string;
  source: 'builtin' | 'override';
}

export type RevealTarget = 'prompts' | 'config' | 'data' | 'media' | 'app' | 'cache';

/** 更新缓存：electron-updater 下载安装包时用的临时目录，装完/清空后就该是空的 */
export interface UpdateCacheInfo {
  dir: string;
  bytes: number;
}

/** preload 暴露给渲染进程的白名单接口 */

// ---------------- 「画」：段落视频 ----------------

export interface CanvasOutputView {
  id: string;
  /** starmix-media:// 地址；文件缺失时为空字符串 */
  url: string;
  /** 媒体库相对路径 */
  filePath: string | null;
  /** 文件被手工删掉时为 true，界面显示「文件缺失」而不是坏播放器 */
  missing: boolean;
  /** 目标是段长；实际时长以文件为准，这里不假装知道 */
  durationMs: number | null;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  provider: string | null;
  isSelected: boolean;
  /** 段落内容变了（或上游标黄），这条片子已作废 */
  stale: boolean;
  createdAt: number;
}

export interface CanvasSegmentView {
  id: string;
  seq: number;
  title: string;
  durationTarget: number;
  /** 表演模式：视频提示词末尾会带同款风格尾（COCO-30） */
  performanceMode: PerformanceMode;
  shotCount: number;
  valid: boolean;
  violation: 'shot_count' | 'duration_sum' | null;
  /** 段落自身标黄（剧本或资产变了） */
  stale: boolean;
  outputs: CanvasOutputView[];
  selected: CanvasOutputView | null;
  /** 不能生成的原因；null = 可以点 */
  blocked: string | null;
}

export interface CanvasVideoService {
  providerId: string;
  providerName: string;
  model: string;
  /** 单次能出的最长秒数，由模型档位或服务设置决定 */
  maxSeconds: number;
  resolution: string;
  /** 模型只认 landscape / portrait 时，界面要提示「1:1 会按 16:9 出」 */
  ratioNote: string | null;
}

export interface CanvasBoard {
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  aspectRatio: string;
  /** 当前打开的是哪一档（15 / 20 / 30） */
  durationTarget: number;
  /** 三档各自的段落与片子数 */
  durationSets: DurationSetView[];
  service: CanvasVideoService | null;
  segments: CanvasSegmentView[];
  runningSegmentId: string | null;
}

export interface CanvasProgress {
  segmentId: string;
  phase: 'submit' | 'render' | 'download';
  percent: number;
  elapsedMs: number;
  note: string | null;
}

export interface StarmixApi {
  getAppInfo(): Promise<AppInfo>;
  listProjects(): Promise<ProjectSummary[]>;
  listEpisodes(projectId: string): Promise<EpisodeSummary[]>;
  pickTextFile(): Promise<{ fileName: string; text: string } | null>;
  parseNovel(input: { text: string; fileName: string }): Promise<ParsedNovelInfo>;
  planImport(input: { projectId: string; token: string; mode: ImportMode; perEpisode: number }): Promise<ImportPlan>;
  applyImport(input: { projectId: string; token: string; mode: ImportMode; perEpisode: number }): Promise<ImportResult>;
  getEpisodeDetail(episodeId: string): Promise<EpisodeDetail | null>;
  saveEpisodeScript(episodeId: string, text: string): Promise<SaveScriptResult>;
  listAssets(projectId: string): Promise<AssetListItem[]>;
  getAssetDetail(assetId: string): Promise<AssetDetail | null>;
  createAsset(input: {
    projectId: string;
    episodeId: string;
    type: AssetType;
    name: string;
    description: string;
  }): Promise<string>;
  renameAsset(assetId: string, name: string): Promise<void>;
  deleteAsset(assetId: string): Promise<void>;
  createAssetVersion(assetId: string, label: string): Promise<string>;
  updateAssetVersion(
    versionId: string,
    input: { label?: string; description?: string; genPrompt?: string | null; isLocked?: boolean },
  ): Promise<void>;
  deleteAssetVersion(versionId: string): Promise<void>;
  setActiveAssetVersion(assetId: string, versionId: string): Promise<void>;
  addAssetImage(versionId: string): Promise<number>;
  /** 用图像服务给这个造型生成一张定妆图，完成后返回最新资产详情 */
  generateAssetImage(versionId: string): Promise<AssetDetail>;
  removeAssetImage(imageId: string): Promise<void>;
  setPrimaryAssetImage(imageId: string): Promise<void>;
  extractAssets(episodeId: string): Promise<ExtractionResult>;
  listAssetVersions(projectId: string): Promise<AssetVersionOption[]>;
  getShotsBoard(episodeId: string, durationTarget: number | null): Promise<ShotsBoard>;
  getSegmentDetail(segmentId: string): Promise<SegmentDetail | null>;
  createSegment(episodeId: string, durationTarget: number): Promise<SegmentDetail>;
  saveSegment(segmentId: string, input: SegmentSaveInput): Promise<SegmentDetail>;
  deleteSegment(segmentId: string): Promise<void>;
  setShotAssets(shotId: string, assets: ShotAssetInput[]): Promise<SegmentDetail>;
  exportShotsMarkdown(episodeId: string, durationTarget: number): Promise<ShotsExportResult>;
  prepareSplit(
    episodeId: string,
    durationTarget: number,
    segmentCount: number | null,
  ): Promise<SplitPlan>;
  splitSegment(input: SplitSegmentInput): Promise<SplitSegmentDraft>;
  applySplit(input: SplitApplyInput): Promise<SplitApplyResult>;
  /** 后台任务：拆镜 / 图片 / 视频都在这里看 */
  listTasks(): Promise<TaskBoard>;
  cancelTask(jobId: string): Promise<void>;
  /** 把一次拆镜放进后台；立即返回，进度看 listTasks */
  startSplitJob(input: StartSplitJobInput): Promise<{ jobId: string }>;
  getSplitJob(jobId: string): Promise<SplitJobDetail>;
  markSplitJobApplied(jobId: string): Promise<void>;
  getScreenplay(episodeId: string): Promise<ScreenplayView>;
  saveScreenplay(episodeId: string, text: string): Promise<ScreenplaySaveResult>;
  convertScreenplay(episodeId: string, overwrite: boolean): Promise<ScreenplayConvertResult>;
  /** 中断正在进行的转换；已生成的半截不会写库 */
  cancelScreenplay(episodeId: string): Promise<void>;
  /** 订阅转换进度，返回取消订阅的函数 */
  onScreenplayProgress(handler: (progress: ScreenplayProgress) => void): () => void;
  getCanvasBoard(episodeId: string, durationTarget: number | null): Promise<CanvasBoard>;
  /** 这一段会发给模型的提示词（只读，不调模型） */
  previewSegmentPrompt(segmentId: string): Promise<string>;
  /** 生成一段视频；完成后返回最新看板 */
  generateSegmentVideo(segmentId: string): Promise<CanvasBoard>;
  /** 中断正在跑的生成；已经下载的文件不会入账 */
  cancelSegmentVideo(segmentId: string): Promise<void>;
  selectCanvasOutput(outputId: string): Promise<CanvasBoard>;
  deleteCanvasOutput(outputId: string): Promise<CanvasBoard>;
  onCanvasProgress(handler: (progress: CanvasProgress) => void): () => void;
  /** 当前更新状态；「检查更新」等主动操作都返回最新状态 */
  updateState(): Promise<UpdateState>;
  updateCheck(): Promise<UpdateState>;
  updateDownload(): Promise<UpdateState>;
  /** 退出并安装：未保存的编辑会丢，按钮上要写清楚 */
  updateInstall(): void;
  updateSaveSettings(input: UpdateSettingsInput): Promise<UpdateState>;
  /** 选发布目录（局域网线路用），取消返回 null */
  updatePickDir(): Promise<string | null>;
  /** 更新缓存占了多少地方（下载下来的安装包会留在这里） */
  updateCache(): Promise<UpdateCacheInfo>;
  updateCacheClear(): Promise<UpdateCacheInfo>;
  /** 主进程推送的状态变化（检查中 / 有新版 / 下载进度 / 可安装） */
  onUpdateState(handler: (state: UpdateState) => void): () => void;
  getConfig(): Promise<ConfigView>;
  saveProvider(input: ProviderInput): Promise<ConfigView>;
  deleteProvider(providerId: string): Promise<ConfigView>;
  testProvider(providerId: string): Promise<ProviderTestResult>;
  setBinding(input: {
    task: LlmTask;
    providerId: string | null;
    model: string | null;
    temperature: number | null;
  }): Promise<ConfigView>;
  listPrompts(): Promise<PromptListItem[]>;
  readPrompt(id: string): Promise<PromptDetail>;
  savePrompt(id: string, text: string): Promise<PromptSaveResult>;
  resetPrompt(id: string): Promise<PromptSaveResult>;
  revealPath(target: RevealTarget): Promise<void>;
}
