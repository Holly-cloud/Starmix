// 拆镜域对外公共契约：常量、模式、校验类型、业务实体类型与通道名。
// 域外 renderer / preload / platform 只经这里取用，不 import 域内实现。

import type { ScriptSource } from '../writing/contract';
import type { AssetType } from '../assets/contract';
import type { TaskStatus } from '../../platform/contract';
import type { DialogueMode, PerformanceMode } from './main/plan/modes.mjs';

export {
  CAMERA_MAX,
  DIALOGUE_CHARS_PER_SECOND,
  MAX_CAST_PER_SHOT,
  MAX_MISSING_PER_SEGMENT,
  SHOT_LIGHTING_MAX,
  SHOT_MOOD_MAX,
  SHOT_LINE_BUDGET,
  TARGETS,
  expectedShots,
  fitDurations,
  isDraftWritable,
} from './main/generate/split.mjs';
export {
  DIALOGUE_MODES,
  PERFORMANCE_MODES,
  PERFORMANCE_LABEL,
  isDefaultModes,
  isDialogueMode,
  isPerformanceMode,
  modeSummary,
  parseModeSections,
  pickModeSections,
} from './main/plan/modes.mjs';
export type { DialogueMode, PerformanceMode } from './main/plan/modes.mjs';
export { KNOWN_CHECKS, runChecks } from './main/check/validate.mjs';
export type { CheckRule } from './main/check/validate.mjs';

export const STORYBOARD_IPC = {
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
  splitJobStart: 'tasks:split-start',
  splitJobGet: 'tasks:split-get',
  splitJobRun: 'tasks:split-run',
  splitJobApplied: 'tasks:split-applied',
  splitSettingsGet: 'split:settings-get',
  splitSettingsSet: 'split:settings-set',
  splitSourceState: 'split:source-state',
} as const;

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
