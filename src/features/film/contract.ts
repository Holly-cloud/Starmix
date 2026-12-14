// 「画」（成片）域公共契约：段落视频看板、参考图与工作流快照的类型与通道名。
// 域外 renderer / preload / platform 只经这里取用，不 import 域内实现。

import type { AssetType } from '../assets/contract';
import type { DurationSetView, PerformanceMode, SegmentSetView, ShotAssetRole } from '../storyboard/contract';

export const FILM_IPC = {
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
} as const;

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
