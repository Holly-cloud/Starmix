// 主进程与渲染进程之间的唯一契约。
// 两侧都从这里取类型与通道名，避免字符串各写一份。

import type {
  AssetDetail,
  AssetExtractionApplyResult,
  AssetExtractionPreview,
  AssetImagePreview,
  AssetListItem,
  AssetPromptDraft,
  AssetStyleProfile,
  AssetType,
  AssetVersionOption,
  AssetImageMode,
  ExtractionResult,
  ProjectAssetStyle,
} from '../features/asset/contract';
import type { DialogueMode, PerformanceMode } from '../features/split/contract';
import type { ChapterFormat } from '../features/script/contract';

// 资产域的类型归 features/asset/contract；这里只做全局接口层的转发。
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
} from '../features/asset/contract';

export type { ChapterFormat } from '../features/script/contract';

export const IPC = {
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
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsRename: 'projects:rename',
  projectsDelete: 'projects:delete',
  projectAssetStyle: 'projects:asset-style',
  projectAssetStyleUpdate: 'projects:asset-style-update',
  episodesList: 'episodes:list',
  pickTextFile: 'dialog:pick-text',
  importParse: 'import:parse',
  importPlan: 'import:plan',
  importApply: 'import:apply',
  episodeDetail: 'episode:detail',
  episodeSaveScript: 'episode:save-script',
  episodeSetAspect: 'episode:set-aspect',
  assetsList: 'assets:list',
  assetsMissing: 'assets:missing',
  assetDetail: 'assets:detail',
  assetCreate: 'assets:create',
  assetRename: 'assets:rename',
  assetAliasAdd: 'assets:alias-add',
  assetAliasRemove: 'assets:alias-remove',
  assetDelete: 'assets:delete',
  assetVersionCreate: 'assets:version-create',
  assetVersionUpdate: 'assets:version-update',
  assetVersionDelete: 'assets:version-delete',
  assetSetActiveVersion: 'assets:set-active-version',
  assetImageAdd: 'assets:image-add',
  assetImageGenerate: 'assets:image-generate',
  assetImagePreview: 'assets:image-preview',
  assetImageStyleConfirm: 'assets:image-style-confirm',
  assetImageRemove: 'assets:image-remove',
  assetImagePrimary: 'assets:image-primary',
  assetPromptRegenerate: 'assets:prompt-regenerate',
  assetSettingNote: 'assets:setting-note',
  assetBriefGenerate: 'assets:brief-generate',
  assetBriefSave: 'assets:brief-save',
  assetPromptPrepare: 'assets:prompt-prepare',
  assetExtract: 'assets:extract',
  assetExtractionPreview: 'assets:extraction-preview',
  assetExtractionApply: 'assets:extraction-apply',
  assetSourceState: 'assets:source-state',
  assetVersions: 'assets:versions',
  shotsBoard: 'shots:board',
  segmentDetail: 'shots:segment-detail',
  segmentCreate: 'shots:segment-create',
  segmentSave: 'shots:segment-save',
  segmentDelete: 'shots:segment-delete',
  shotAssetsSet: 'shots:set-assets',
  shotsExport: 'shots:export',
  splitPreparation: 'shots:split-preparation',
  splitSnapshotPrepare: 'shots:split-snapshot-prepare',
  splitSnapshotCancel: 'shots:split-snapshot-cancel',
  splitSnapshotProgress: 'shots:split-snapshot-progress',
  splitJobRetry: 'tasks:split-retry',
  splitSegment: 'shots:split-segment',
  splitApply: 'shots:split-apply',
  splitRegenerateSet: 'shots:split-regenerate',
  segmentSetActivate: 'shots:set-activate',
  segmentSetDelete: 'shots:set-delete',
  tasksList: 'tasks:list',
  taskCancel: 'tasks:cancel',
  taskVideoRecover: 'tasks:video-recover',
  llmStreams: 'llm:streams',
  llmStreamEvent: 'llm:stream-event',
  splitJobStart: 'tasks:split-start',
  splitJobGet: 'tasks:split-get',
  splitJobRun: 'tasks:split-run',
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
  canvasReferences: 'canvas:references',
  canvasReferencesSave: 'canvas:references-save',
  canvasReferenceSkip: 'canvas:reference-skip',
  canvasSelectOutput: 'canvas:select-output',
  canvasDeleteOutput: 'canvas:delete-output',
  canvasOutputWorkflow: 'canvas:output-workflow',
  creationCanvasGet: 'creation-canvas:get',
  creationCanvasAssets: 'creation-canvas:assets',
  creationCanvasTargets: 'creation-canvas:targets',
  creationCanvasWindowOpen: 'creation-canvas:window-open',
  creationCanvasSeed: 'creation-canvas:seed',
  creationCanvasSeedOpen: 'creation-canvas:seed-open',
  creationCanvasSeedRefresh: 'creation-canvas:seed-refresh',
  aiCanvasGenerateImage: 'ai-canvas:generate-image',
  aiCanvasGenerateVideo: 'ai-canvas:generate-video',
  aiCanvasCancelGeneration: 'ai-canvas:cancel-generation',
  aiCanvasMediaPresets: 'ai-canvas:media-presets',
  aiCanvasSaveOutput: 'ai-canvas:save-output',
  aiCanvasSaveAsset: 'ai-canvas:save-asset',
  aiCanvasSaveInlineMedia: 'ai-canvas:save-inline-media',
  aiCanvasTransformPrompt: 'ai-canvas:transform-prompt',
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
  splitSettingsGet: 'split:settings-get',
  splitSettingsSet: 'split:settings-set',
  splitSourceState: 'split:source-state',
} as const;

export type EpisodeStage = 'empty' | 'scripted' | 'storyboarded' | 'rendered';

export interface ProjectSummary {
  id: string;
  name: string;
  /** 这个项目下有几集，给项目列表显示 */
  episodeCount: number;
  /** 资产是项目级的，删项目前要让人知道会带走多少个 */
  assetCount: number;
  createdAt: number;
  /** 最近一次改动（改名、导入新集）；项目列表按它倒序 */
  updatedAt: number;
}

export interface ProjectCreateInput {
  name: string;
}

export interface ProjectDeleteResult {
  episodes: number;
  assets: number;
  /** 实际删掉的媒体文件数（定妆图、视频） */
  files: number;
  /** 删不掉的目录数：文件被别的程序占着时会出现 */
  stuck: number;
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
    /** 有原文（小说导入或手写），仅作为改编来源 */
    script: boolean;
    /** 有剧本稿：图 / 镜 / 画的生产前提，原文不能直接进入后续环节 */
    screenplay: boolean;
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
  /** 这次切章用的格式：模型判断出的标题模板与首章行号 */
  detection: ChapterFormat;
}

export interface ImportSummary {
  added: number;
  replaced: number;
  deleted: number;
  manualEditsLost: number;
  segmentsAffected: number;
  videosAffected: number;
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

/** 拆镜引擎：classic = 剧本稿；novel = 小说原文直拆 */
export type SplitEngineId = 'classic' | 'novel';

export interface SplitEngineState {
  engine: SplitEngineId;
  label: string;
  ready: boolean;
  reason: string | null;
  sourceKind: ScriptSource;
  targets: number[];
}

/** 资产提取的取稿状态：当前引擎首选哪份稿、是否可提取 */
export interface AssetSourceState {
  sourceKind: ScriptSource | null;
  ready: boolean;
  reason: string | null;
  label: string | null;
}

export interface SplitExtensionOption {
  id: string;
  label: string;
  kind: 'genre' | 'module';
  group: string;
  hint: string;
  parentId: string | null;
}

export interface SplitExtensionSelection {
  genre: string | null;
  modules: string[];
}

/** 准备页的来源统计：剧本给场数，小说给章节数 */
export interface SplitSourceStats {
  source: ScriptSource;
  chars: number;
  dialogueChars: number;
  narrationChars: number;
  dialogueRatio: number;
  longLines: number;
  scenes?: number;
  chapters?: number;
  actionChars?: number;
}

export interface SplitSettings {
  engine: SplitEngineId;
}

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
// 资产实体、提取预览、风格与提示词草稿的类型已迁到 features/asset/contract.ts，
// 本文件只负责把它们转发给 preload / renderer。

// ---------------- 「镜」：段落与镜头 ----------------

export type ShotAssetRole = 'subject' | 'prop' | 'scene';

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

/** 每镜的来源依据：ID 给追溯，名字/地点/事件给界面与导出直接读 */
export interface ShotProvenanceView {
  sceneId: string | null;
  /** 场景地点；原文没确定地点时为 null */
  scene: string | null;
  entityIds: string[];
  entities: string[];
  sourceSpanIds: string[];
  /** 来源片段拼回的原文；快照缺失时为 null */
  sourceText: string | null;
  beatIds: string[];
  beats: Array<{ id: string; event: string }>;
}

export interface ShotView {
  id: string;
  seq: number;
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  /** 本镜可见的光源、方向、色温与明暗关系 */
  lighting: string | null;
  /** 本镜表演与画面要传达的情绪基调 */
  mood: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  /** 手工新增的镜头没有来源记录 */
  provenance: ShotProvenanceView | null;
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
  provenance?: {
    snapshotId: string;
    sourceIndex: number;
    sourceText: string;
    locations: string[];
    entities: string[];
    sourceIssue: string | null;
    priorContext?: SplitPriorContext;
  } | null;
  episodeId: string;
  carryIn: string | null;
  carryOut: string | null;
  /**
   * 段级武戏设定：能量锁定、技能表、群体结构、全局朝向句（COCO-39）。
   * 它管整段的规矩，不属于任何一镜；文戏段落为空。
   */
  combatBible: string | null;
  /**
   * 整段音景（MiniMax H3 用）：环境音、拟音、非语言人声。
   * 它铺在整段下面，不属于任何一镜；其他分镜技能不产出，为空。
   */
  soundscape: string | null;
  /** 画外配乐（MiniMax H3 用）：角色听不到、只有观众听到的那一层 */
  music: string | null;
  promptVersion: string | null;
  updatedAt: number;
  shots: ShotView[];
}

export interface ShotsBoard {
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  /** 当前打开的是哪一档（8 / 10 / 12 / 15 / 20 / 30） */
  durationTarget: number;
  /** 各时长档的存量：切档时靠它显示「有几段、几条片子」 */
  durationSets: DurationSetView[];
  /** 当前这一档里的所有套，界面按它给切换条 */
  segmentSets: SegmentSetView[];
  /** 当前打开的是哪一套；这一档还没有任何套时为 null */
  activeSetId: string | null;
  /** 这一集的默认段长（新建段落、没选过档时用） */
  defaultDuration: number;
  segments: SegmentSummary[];
  /** 当前这套里还没写进来的段落（后台拆镜时失败或不合格），可在分镜页逐段重新生成 */
  pending: PendingSegmentView[];
}

export interface PendingSegmentView {
  /** 在本次剧情规划里的段号，也是重新生成时要传的 seq */
  sourceIndex: number;
  /** 开头几十字，用来在列表里辨认是哪一段 */
  preview: string;
  /** 上次失败或不合格的原因；查不到记录时为 null */
  reason: string | null;
}

/** 同一集、同一个段长的一份分镜。三档各存各的，互不覆盖（2026-11-02 用户要求）。 */
export interface DurationSetView {
  durationTarget: number;
  /** 当前在用那一套的段数（一档可以有多套，这里只报默认打开的那套） */
  segmentCount: number;
  /** 这一档所有套加起来的片子数 */
  videoCount: number;
  /** 这一档存了几套 */
  setCount: number;
}

export interface ShotInput {
  /** 没有 id 表示新增 */
  id?: string;
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  lighting?: string | null;
  mood?: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  /** 这一镜画面里的资产名（自动拆分时由模型给出，手动保存时原样带回） */
  cast?: string[];
  /** 模型点名但资产库当时没有的名字；检查层命中别名后补绑定 */
  wanted?: string[];
}

export interface SegmentSaveInput {
  title: string;
  durationTarget: number;
  carryIn: string | null;
  carryOut: string | null;
  combatBible?: string | null;
  /** H3 的两条音轨；不填表示这一段没有（其他分镜技能不产出） */
  soundscape?: string | null;
  music?: string | null;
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
export interface SplitSourceSpan {
  id: string;
  start: number;
  end: number;
  text: string;
  kind: 'body' | 'heading';
}

export interface SplitPriorFact {
  id: string; kind: 'location' | 'time'; value: string;
  episodeId: string; episodeSeq: number; episodeTitle: string; source: ScriptSource; spans: SplitSourceSpan[];
}
export interface SplitPriorContext {
  enabled: boolean; note: string; facts: SplitPriorFact[];
  dependency?: {
    episodeId: string; episodeSeq: number; episodeTitle: string; setId: string; setLabel: string; snapshotId: string;
    segments: Array<{ id: string; sourceIndex: number; hash: string }>;
  };
}

export interface SplitStoryEntity {
  priorFactIds?: string[];
  id: string;
  name: string;
  aliases: string[];
  type: 'character' | 'scene' | 'prop';
  sourceSpanIds: string[];
  assetId: string | null;
  userEdited?: boolean;
}

export interface SplitStoryScene {
  inheritedFrom?: { location?: string; time?: string };
  id: string;
  entityId?: string;
  location: string | null;
  time: string | null;
  sourceSpanIds: string[];
  /** 无证据的地点保持待确定；用户改写单独记录。 */
  status: 'source' | 'inherited' | 'unknown' | 'user';
}

export interface SplitBlockFacts {
  beatIds?: string[];
  index: number;
  sceneIds: string[];
  entityIds: string[];
  events: string[];
  openingState: string | null;
  closingState: string | null;
  userEdited?: boolean;
}

export interface SplitStoryBeat {
  id: string; sceneId: string; kind: 'action' | 'dialogue' | 'inner' | 'memory' | 'background';
  sourceSpanIds: string[]; entityIds: string[]; event: string; openingState: string | null; closingState: string | null;
}
export interface SplitGrouping {
  version: string; requestedCount: number | null; recommendedCount: number; actualCount: number;
  sceneCount: number; eventCount: number; warnings: string[];
}
export interface SplitFactPlan {
  beats?: SplitStoryBeat[];
  scenes: SplitStoryScene[];
  entities: SplitStoryEntity[];
  blocks: SplitBlockFacts[];
}

export interface SplitSnapshotAsset {
  id: string;
  name: string;
  type: 'character' | 'scene' | 'prop';
  description: string;
  /** 规划时已有的别名；旧快照没有这个字段，按空数组处理 */
  aliases?: string[];
  versionId: string | null;
  versionHash: string | null;
}

/** 本次拆镜使用的服务及模型，不修改全局用途绑定。 */
export interface SplitAnalysisProgress {
  requestId: string;
  stage: 'requesting' | 'receiving' | 'checking';
  receivedChars: number;
}

export interface SplitLlmSelection {
  providerId: string;
  model: string;
}

export interface SplitSnapshotView {
  llm?: SplitLlmSelection;
  priorContext?: SplitPriorContext;
  grouping?: SplitGrouping;
  id: string;
  episodeId: string;
  engine: SplitEngineId;
  engineLabel: string;
  extensions: SplitExtensionSelection;
  source: ScriptSource;
  sourceHash: string;
  sourceText: string;
  spans: SplitSourceSpan[];
  blocks: SplitBlock[];
  facts: SplitFactPlan;
  assets: SplitSnapshotAsset[];
  modelLabel: string;
  skillLabel: string;
  sealed: boolean;
  warnings: string[];
}

export interface SplitBlock {
  beatIds?: string[];
  dialogueChars?: number;
  index: number;
  sourceSpanIds?: string[];
  chars: number;
  estimateMs: number;
  /** 开头几十字，用来在预览里辨认边界 */
  preview: string;
  text: string;
}

export interface SplitPreparation {
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  durationTarget: number;
  aspectRatio: string;
  engine: SplitEngineId;
  source: ScriptSource;
  sourceStats: SplitSourceStats;
  skillLabel: string;
  provides: string[];
  extensions: SplitExtensionOption[];
  /** 这一档（同一集、同段长）现在默认打开那一套的段落数：覆盖会删的就是这些 */
  existingSegments: number;
  /** 这一档已有的视频条数：覆盖会把它们一起删掉，界面上要先说清 */
  existingVideos: number;
  /** 这一档已经存了几套分镜 */
  existingSets: number;
  /** 默认打开的那一套；这一档还没有套时为 null（写入时只能另存一套） */
  activeSetId: string | null;
  activeSetLabel: string | null;
}

export interface SplitSegmentInput {
  snapshotId?: string;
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
  beatIds?: string[];
  sceneId?: string;
  entityIds?: string[];
  sourceSpanIds?: string[];
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  /** 可选；旧技能或旧分镜可以为空 */
  lighting?: string | null;
  /** 可选；旧技能或旧分镜可以为空 */
  mood?: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  /** 这一镜画面里的资产名，已按资产库过滤，只可能是库里存在的名字 */
  cast: string[];
  /**
   * 模型在这一镜点名的原始名字（含资产库没有的）。
   * 检查层用它把「别名命中」的资产精确绑回这一镜；旧草稿没有这个字段。
   */
  wanted?: string[];
}

/**
 * 检查器给出的一条问题。
 * must = 必须在写入前改掉（例如镜数不对）；warn = 可以写入，但值得看一眼（例如写了代词）。
 */
export interface SplitIssue {
  rule: string;
  level: 'must' | 'warn';
  message: string;
  /** 出在第几镜；段级问题为空 */
  shotSeq: number | null;
}

export interface SplitSegmentDraft {
  snapshotId?: string;
  sourceIndex?: number;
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
  /** 格式或来源问题；有问题就不能写入 */
  problem: string | null;
  promptVersion: string;
  /** 这一段要用、但资产库里没有的名字；提示补建，不写进任何镜头 */
  missing: string[];
  /** 段级武戏设定；文戏段落为 null */
  combatBible: string | null;
  /** 整段音景（H3 版产出）；其他技能为 null */
  soundscape: string | null;
  /** 画外配乐（H3 版产出）；其他技能为 null */
  music: string | null;
  /** 检查器结果；must 问题阻断写入 */
  issues: SplitIssue[];
  shots: SplitShotDraft[];
}

export interface SplitItemInput {
  snapshotId?: string;
  sourceIndex?: number;
  title: string;
  durationTarget: number;
  carryIn: string | null;
  carryOut: string | null;
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  promptVersion: string | null;
  missing?: string[];
  combatBible?: string | null;
  /** H3 的两条音轨；不传表示这一段没有 */
  soundscape?: string | null;
  music?: string | null;
  shots: SplitShotDraft[];
}

export interface SplitApplyInput {
  snapshotId?: string;
  episodeId: string;
  /** 写到哪一档：只影响这个段长的分镜，其他档不动 */
  durationTarget: number;
  /**
   * new：另存一套（旧套原样留着，可切回去比）
   * replace：覆盖指定那一套（不传 setId 时覆盖当前在用的那套）
   * 不传按 new 处理——默认不该毁掉用户已有的分镜。
   */
  mode?: 'new' | 'replace';
  /** replace 时要覆盖哪一套；省略表示当前在用的那套 */
  setId?: string | null;
  /** new 时可给这一套起个名字，不传按「第 N 套」自动编号 */
  label?: string | null;
  /** 明确允许只保存已成功生成的来源段；部分草稿不能覆盖已有套。 */
  allowPartial?: boolean;
  items: SplitItemInput[];
  /** 检查层判定出的「名字 → 资产」别名；只能由主进程内部传入，渲染层不填 */
  aliasAssignments?: Array<{ assetId: string; alias: string }>;
  /** 检查层结果摘要；由 applySplitChecked 传入，applySplit 原样带回 */
  check?: SplitCheckResult;
}

/** 落库前「检查层」的结果：只影响资产绑定，不影响分镜是否写入 */
export interface SplitCheckResult {
  /** ok=判定完成；skipped=没有待判名字；failed=模型失败，已降级 */
  status: 'ok' | 'skipped' | 'failed';
  matched: Array<{ name: string; assetId: string; assetName: string }>;
  /** 仍然没有对应资产的名字，原样保留在缺失提醒里 */
  unresolved: string[];
  /** 模型失败或别名冲突时的一句话说明 */
  warning: string | null;
}

export interface SplitApplyResult {
  durationTarget: number;
  created: number;
  /** 这一批写进了哪一套（new 时是新套，replace 时是被覆盖的那套） */
  setId: string;
  setLabel: string;
  setSeq: number;
  /** 被覆盖掉的旧段落数 */
  deleted: number;
  /** 随旧段落一起删掉的视频条数（文件也删了） */
  deletedVideos: number;
  /** 检查层的别名判定结果；没有待判名字时 status=skipped */
  check: SplitCheckResult;
}

/**
 * 同一集、同一段长下的一套分镜。
 * 以前一档只有一套，重拆即覆盖；现在每次重拆默认另存一套，靠它切换查看（2026-11-06）。
 */
export interface SegmentSetView {
  id: string;
  /** 这一档里的第几套，从 1 开始 */
  seq: number;
  label: string;
  durationTarget: number;
  segmentCount: number;
  videoCount: number;
  /** 这一档现在默认打开的是不是它 */
  isActive: boolean;
  promptVersion: string | null;
  createdAt: number;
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
  creationProjectId: string | null;
  creationCanvasId: string | null;
  creationNodeId: string | null;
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

export interface StartSplitJobInput {
  llm?: SplitLlmSelection | null;
  inheritPrevious?: boolean;
  snapshotId?: string;
  facts?: SplitFactPlan;
  /** true = 连剧情规划一起在后台跑：调用方立即拿到 jobId，不必等规划 */
  analyze?: boolean;
  episodeId: string;
  engine?: SplitEngineId;
  extensions?: SplitExtensionSelection;
  durationTarget: number;
  count: number | null;
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  extraPrompt: string | null;
}

/** 后台拆镜的完整结果：断点重试要原文，写入要段落与段长 */
/** 拆镜运行阶段：planning 为后台任务里的剧情规划步 */
export type SplitRunStage = 'planning' | 'generating' | 'checking' | 'done';

/** 一段的运行留痕；跑完仍可回看慢在哪 */
export interface SplitSegmentRun {
  seq: number;
  /** 段预览；面板在规划期拿不到 blocks，靠它渲染格子 */
  preview: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  /** 模型吐出的正文字数 */
  contentChars: number;
  /** 模型吐出的思考字数；这段时间界面以前完全看不见 */
  reasoningChars: number;
  /** 含重试的累计请求次数 */
  attempts: number;
  /** 校验不通过的原因；null 表示这一段可落库 */
  problem: string | null;
}

/** 轻量运行态：面板轮询用，不带快照与草稿全文 */
export interface SplitJobRun {
  jobId: string;
  /** 剧情规划密封后的快照 id；规划阶段为 null，实时输出按它对齐 */
  snapshotId: string | null;
  status: TaskStatus;
  stage: SplitRunStage;
  progress: number;
  total: number;
  done: number;
  /** 本次实际并发段数 */
  concurrency: number;
  startedAt: number;
  finishedAt: number | null;
  runs: SplitSegmentRun[];
  /** 规划步的实时进度；仅 stage=planning 时有意义 */
  planning: { stage: 'requesting' | 'receiving' | 'checking'; receivedChars: number; startedAt: number } | null;
}

export interface SplitJobDetail {
  snapshot: SplitSnapshotView | null;
  sourceIssue: string | null;
  id: string;
  status: TaskStatus;
  progress: number;
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  engine: SplitEngineId;
  extensions: SplitExtensionSelection;
  durationTarget: number;
  blocks: SplitBlock[];
  drafts: SplitSegmentDraft[];
  errors: Array<{ seq: number; message: string }>;
  /** 每段运行留痕；旧任务没有这一项，按空数组处理 */
  runs: SplitSegmentRun[];
  performanceMode: PerformanceMode;
  dialogueMode: DialogueMode;
  combat: boolean;
  extraPrompt: string | null;
  applied: boolean;
  /** 生成完成后自动写进了哪一套；null 表示这次没有落库 */
  applyResult: SplitApplyResult | null;
  /** 自动落库失败的原因；草稿仍在，可在确认页手动写入 */
  applyError: string | null;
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
  /** 生成它时用的工作流；线上 API 没有这一项 */
  workflow: { id: string | null; name: string | null; hasSnapshot: boolean } | null;
  /** 生成这条片子时实际确认并带入的资产候选图。 */
  references: CanvasOutputReferenceView[];
}

export interface CanvasOutputReferenceView {
  id: string;
  assetVersionId: string;
  assetName: string;
  versionLabel: string;
  assetType: AssetType;
  role: string;
  url: string | null;
  filePath: string;
  available: boolean;
  stale: boolean;
}

/**
 * 一条片子的工作流快照。
 *
 * 存的是「当时真正提交出去的那份」，不是现在的工作流——
 * 工作流会被重新导入、参数会被改，事后要看的是他生成时的那一版。
 */
export interface CanvasWorkflowSnapshot {
  generatedAt: string;
  provider: string;
  workflowId: string;
  workflowName: string;
  prompt: string;
  durationSeconds: number;
  aspectRatio: string;
  resolution: string;
  /** 传进去的参考图（ComfyUI 是它那边的文件名） */
  referenceImages: string[];
  /** 生成前确认的本地资产候选图 id；老快照没有此字段。 */
  referenceImageIds?: string[];
  /** 在工作流面板里改过的参数：`节点id.字段名` → 值 */
  overrides: Record<string, unknown>;
  /** 提交出去的完整工作流（API 格式） */
  workflow: Record<string, unknown>;
  /** 这条片子依据的是哪一套分镜（一档可以有多套）；线上 API 的老快照没有这两项 */
  setLabel?: string | null;
  setSeq?: number | null;
}

export interface CanvasReferenceImageView {
  stale: boolean;
  /** 这张图的形象描述（可能为空）；视频提示词只带这一句 */
  brief: string;
  staleReason: string | null;
  id: string;
  assetVersionId: string;
  assetName: string;
  versionLabel: string;
  role: ShotAssetRole;
  url: string | null;
  filePath: string;
  available: boolean;
  isPrimary: boolean;
  createdAt: number;
  selected: boolean;
}

export interface CanvasReferenceGroupView {
  assetVersionId: string;
  assetName: string;
  versionLabel: string;
  role: ShotAssetRole;
  firstShot: number;
  selectedImageId: string | null;
  images: CanvasReferenceImageView[];
}

/** 已绑定到本段、但该资产版本一张图都还没有 */
export interface CanvasMissingAssetVersionView {
  assetVersionId: string;
  assetName: string;
  versionLabel: string;
  role: ShotAssetRole;
  firstShot: number;
}

export interface CanvasReferencePreview {
  segmentId: string;
  groups: CanvasReferenceGroupView[];
  defaultImageIds: string[];
  selectedImageIds: string[];
  /** true = 当前段落已有用户确认的候选图选择；false = 使用主图默认值 */
  selectionConfirmed: boolean;
  /** 已绑定但还没生成图、且还没被设为暂不绑定的资产版本 */
  missingVersions: CanvasMissingAssetVersionView[];
  /** 用户点过「暂不绑定」的缺失资产版本；补齐图后会自动不再提醒 */
  skippedVersions: CanvasMissingAssetVersionView[];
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
  /** 当前打开的是哪一档（8 / 10 / 12 / 15 / 20 / 30） */
  durationTarget: number;
  /** 各时长档的段落与片子数 */
  durationSets: DurationSetView[];
  /** 当前这一档里的所有套 */
  segmentSets: SegmentSetView[];
  /** 当前打开的是哪一套；这一档还没有任何套时为 null */
  activeSetId: string | null;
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

export type CreationCanvasNodeKind = 'image' | 'video' | 'asset_image' | 'local_image';

export interface CreationCanvasNode {
  id: string;
  kind: CreationCanvasNodeKind;
  x: number;
  y: number;
  data: Record<string, unknown>;
  title: string;
  previewUrl: string | null;
  selectedRunId: string | null;
  runs: Array<{
    id: string;
    status: TaskStatus;
    prompt: string;
    createdAt: number;
    fileUrl: string | null;
  }>;
}

export interface CreationCanvasAssetOption {
  id: string;
  assetId: string;
  versionId: string;
  imageId: string;
  name: string;
  assetType: AssetType;
  versionLabel: string;
  imageUrl: string;
  filePath: string;
}

/**
 * 画布首页的「目标」：宿主侧存在的、可以被打开的画布落点。
 *
 * 全局画布按项目一个，集绑定画布按「集 + 套」一个。
 * 画布侧据此把自己的文档目录对上号：目标与画布文档的对应关系由画布侧自己记，
 * 宿主不知道画布窗口的 IndexedDB 里存了什么。
 */
export interface CreationCanvasTarget {
  /** 全局画布绑定项目；集绑定画布绑定集 */
  kind: 'project' | 'episode';
  projectId: string;
  projectName: string;
  episodeId: string | null;
  episodeSeq: number | null;
  episodeTitle: string | null;
  /** 集绑定画布落在哪一套分镜上；全局画布为 null */
  setId: string | null;
  setLabel: string | null;
  durationTarget: number | null;
}

/** 画布首页要列的全部目标 */
export interface CreationCanvasTargetList {
  targets: CreationCanvasTarget[];
}

/** 分镜铺入画布：一张资产图一个节点，多段共用 */
export interface CanvasSeedAsset {
  /** 去重键 = 图片 id，画布端据此生成稳定节点 id */
  key: string;
  name: string;
  imageUrl: string;
  filePath: string;
  assetId: string;
  versionId: string;
  x: number;
  y: number;
}

/** 分镜铺入画布：一段一个视频节点 */
export interface CanvasSeedSegment {
  segmentId: string;
  seq: number;
  title: string;
  durationSeconds: number;
  prompt: string;
  /** 顺序 = 提示词里 @图片N / <Picture N> 的编号顺序，画布按这个顺序连线 */
  assetKeys: string[];
  x: number;
  y: number;
}

export interface CanvasSeed {
  episodeId: string;
  setId: string | null;
  /** 画布项目名，形如「第 3 集 · 30 秒版 · 分镜」 */
  name: string;
  aspectRatio: string;
  segments: CanvasSeedSegment[];
  assets: CanvasSeedAsset[];
  /** 被分镜绑定、但一张图都没有的资产；只用于提示，不进画布 */
  missingAssetNames: string[];
}

export interface CanvasSeedStats {
  segments: number;
  assets: number;
  missing: number;
}

/** 分镜页「送入画布」的入参 */
export interface CanvasSeedOpenInput {
  projectId: string;
  episodeId: string;
  durationTarget: number;
  setId: string | null;
}

export interface CreationCanvasOpenOptions {
  /** 有值时打开「本集画布」，否则仍是项目级画布 */
  episodeId?: string | null;
  setId?: string | null;
  durationTarget?: number | null;
  /** 画布项目名；只在新画布首次创建时用 */
  name?: string | null;
  /** 打开画布首页：先看所有落点，再挑一份进去 */
  home?: boolean;
}

export interface CreationCanvasEdge {
  id: string;
  source: string;
  target: string;
  /** 素材位：首帧 / 尾帧 / 参考图 / 参考音频；老数据为 null，按来源类型兜底 */
  slot: CreationCanvasEdgeSlot | null;
}

/** 视频节点上的素材位；模型能收多少在生成前按能力表另判 */
export type CreationCanvasEdgeSlot = 'first' | 'last' | 'image' | 'audio';

export interface CreationCanvasDocument {
  nodes: CreationCanvasNode[];
  edges: CreationCanvasEdge[];
}

export interface AiCanvasImageInput {
  projectId: string;
  requestId: string;
  prompt: string;
  providerId?: string | null;
  aspectRatio?: string;
  imageSize?: string;
  /** 连入的图像节点地址，按连线顺序作为参考图 */
  referenceUrls?: string[];
}

export interface AiCanvasVideoInput {
  projectId: string;
  requestId: string;
  prompt: string;
  providerId?: string | null;
  aspectRatio?: string;
  resolution?: string;
  durationSeconds?: number;
  /** 通用参考图；没有手选首尾帧时按连线顺序传 */
  referenceUrls?: string[];
  firstFrameUrl?: string | null;
  lastFrameUrl?: string | null;
  /** 分镜铺进画布的段节点：提示词已含项目画风，主进程不要再叠一次 */
  skipStyle?: boolean;
}

export interface AiCanvasMediaResult {
  filePath: string;
  fileUrl: string;
  providerName: string;
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface AiCanvasSaveOutputInput {
  suggestedName: string;
  /** 媒体相对 media 根目录的路径，或绝对路径 */
  filePath?: string;
  /** starmix-media:// 或 file:// 地址；filePath 不可用时兜底 */
  fileUrl?: string;
  /** 文本节点的内容；没有媒体文件时写文本 */
  textOutput?: string;
}

export interface AiCanvasSaveAssetInput {
  projectId: string;
  versionId: string;
  filePath?: string;
  fileUrl?: string;
}

/** 画布里还没落盘的粘贴 / 拖入媒体，交给主进程写成媒体文件。 */
export interface AiCanvasInlineMediaInput {
  /** 画布文档 id；只作目录名，不能带路径分隔符 */
  projectId: string;
  /** 内容摘要（sha256 hex）；主进程会重算校验 */
  digest: string;
  /** 媒体类型，如 image/png */
  mimeType: string;
  bytes: Uint8Array;
}

export interface AiCanvasInlineMediaResult {
  /** 媒体相对 media 根目录的路径 */
  filePath: string;
  /** starmix-media:// 地址 */
  fileUrl: string;
}

export interface AiCanvasPromptReference {
  /** starmix-media:// 或本地文件地址 */
  url: string;
  role: 'reference' | 'first_frame' | 'last_frame';
  /** 资产图有值时用于查历史描述 */
  imageId?: string;
}

export interface AiCanvasPromptInput {
  providerId?: string | null;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  durationSeconds?: number;
  references?: AiCanvasPromptReference[];
}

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
