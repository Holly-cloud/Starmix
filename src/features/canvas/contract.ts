import type { CanvasVideoCapability } from '../../platform/video/canvas-capability.mjs';
import type { AssetType } from '../assets/contract';

export const CANVAS_IPC = {
  creationCanvasAssets: 'creation-canvas:assets',
  creationCanvasAssetImages: 'creation-canvas:asset-images',
  creationCanvasAssetImagesChanged: 'creation-canvas:asset-images-changed',
  creationCanvasTargets: 'creation-canvas:targets',
  creationCanvasClearMedia: 'creation-canvas:clear-media',
  creationCanvasWindowOpen: 'creation-canvas:window-open',
  creationCanvasSeed: 'creation-canvas:seed',
  creationCanvasSeedOpen: 'creation-canvas:seed-open',
  creationCanvasSeedRefresh: 'creation-canvas:seed-refresh',
  aiCanvasGenerateImage: 'ai-canvas:generate-image',
  aiCanvasGenerateVideo: 'ai-canvas:generate-video',
  aiCanvasCancelGeneration: 'ai-canvas:cancel-generation',
  aiCanvasGenerationStatus: 'ai-canvas:generation-status',
  aiCanvasAwaitGeneration: 'ai-canvas:await-generation',
  aiCanvasGenerationLog: 'ai-canvas:generation-log',
  aiCanvasMediaPresets: 'ai-canvas:media-presets',
  aiCanvasSaveOutput: 'ai-canvas:save-output',
  aiCanvasSaveAsset: 'ai-canvas:save-asset',
  aiCanvasSaveInlineMedia: 'ai-canvas:save-inline-media',
  aiCanvasTransformPrompt: 'ai-canvas:transform-prompt',
} as const;

export type AiCanvasFrameRole = 'first_frame' | 'last_frame';

/** 画布参数面板要显示的服务能力；与提交时的校验共用 platform/video 的判据 */
export type AiCanvasVideoCapability = CanvasVideoCapability;

export interface AiCanvasMediaPreset {
  id: string;
  name: string;
  model: string;
  /** 只有视频服务有 */
  video?: AiCanvasVideoCapability;
}

export interface AiCanvasMediaPresetList {
  image: AiCanvasMediaPreset[];
  video: AiCanvasMediaPreset[];
  /** 节点没选服务时实际会用的那条 */
  defaultVideoId: string | null;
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
  /** 分镜画布落在哪一集哪一套上 */
  episodeId: string;
  episodeSeq: number | null;
  episodeTitle: string | null;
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
  /** 画布项目名，形如「第 3 集 · 30 秒 · 第 1 套」 */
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

export interface AiCanvasImageInput {
  projectId: string;
  /** 画布节点 id；主进程按它接回中断任务并关联日志 */
  nodeId: string;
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
  /** 画布节点 id；主进程按它接回中断任务并关联日志 */
  nodeId: string;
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

export type AiCanvasGenerationState = 'running' | 'done' | 'error' | 'cancelled' | 'unknown';

/** 主进程里一次画布生成的快照；重开画布时用来接回结果或判定中断。 */
export interface AiCanvasGenerationStatus {
  requestId: string;
  kind: 'image' | 'video' | null;
  state: AiCanvasGenerationState;
  startedAt: number | null;
  finishedAt: number | null;
  result?: AiCanvasMediaResult;
  error?: string;
}

export interface AiCanvasGenerationLog {
  text: string;
  updatedAt: number | null;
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

/** 画布作为 Starmix 原生模块时，宿主必须满足的媒体与窗口语义。 */
export interface AiCanvasHostPolicy {
  hasProjectRoot: false;
  mediaOwnership: 'host';
  mediaScheme: 'starmix-media';
  windowMode: 'maximized';
}

/** Starmix 项目 / 集 / 套与画布文档的对应关系。 */
export interface AiCanvasProjectIdentity {
  projectId: string;
  canvasProjectId: string;
  episodeId?: string;
  setId?: string;
}

export interface CreationCanvasOpenOptions {
  /** 有值时打开分镜画布，否则打开普通画布 */
  episodeId?: string | null;
  setId?: string | null;
  durationTarget?: number | null;
  /** 画布项目名；只在新画布首次创建时用 */
  name?: string | null;
  /** 打开画布首页：先看已有画布，再挑一份进去 */
  home?: boolean;
}

/** preload 暴露给画布窗口的宿主能力；画布侧只经这一个接口访问 Starmix。 */
export interface StarmixCanvasApi {
  generateImage(input: AiCanvasImageInput): Promise<AiCanvasMediaResult>;
  generateVideo(input: AiCanvasVideoInput): Promise<AiCanvasMediaResult>;
  cancelGeneration(requestId: string): Promise<void>;
  generationStatus(requestId: string): Promise<AiCanvasGenerationStatus>;
  /** 等主进程里的原任务结束；已结束或不存在时立即返回快照。 */
  awaitGeneration(requestId: string): Promise<AiCanvasGenerationStatus>;
  readGenerationLog(requestId: string): Promise<AiCanvasGenerationLog>;
  listMediaPresets(): Promise<AiCanvasMediaPresetList>;
  listAssets(projectId: string): Promise<CreationCanvasAssetOption[]>;
  /** 同一资产的全部图片；资产节点据此在当前造型之外实时换图。 */
  listAssetImages(assetId: string): Promise<CreationCanvasAssetOption[]>;
  /** 资产图片增删、排序或造型改名后触发；画布据此保持换图清单实时。 */
  onAssetImagesChanged(handler: (assetId: string) => void): () => void;
  listTargets(): Promise<CreationCanvasTargetList>;
  /** 一次性清空旧画布媒体根；只在画布存储版本升级时调用 */
  clearCanvasMedia(): Promise<void>;
  getCanvasSeed(input: { episodeId: string; durationTarget: number; setId: string | null }): Promise<CanvasSeed>;
  onCanvasSeedRefresh(handler: () => void): () => void;
  saveOutput(input: AiCanvasSaveOutputInput): Promise<string | null>;
  saveImageToAssetVersion(input: AiCanvasSaveAssetInput): Promise<void>;
  saveInlineMedia(input: AiCanvasInlineMediaInput): Promise<AiCanvasInlineMediaResult>;
  transformPrompt(input: AiCanvasPromptInput): Promise<string>;
}
