// 资产域公共契约：两个子域（提取 / 生成）与域外只经这里取类型和接口。
// 实体类型集中在这里，避免 platform/contract 反向依赖某个子域实现。

import type { ScriptSource } from '../writing/contract';

export const ASSETS_IPC = {
  projectAssetStyle: 'projects:asset-style',
  projectAssetStyleUpdate: 'projects:asset-style-update',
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
} as const;

export type AssetType = 'character' | 'prop' | 'scene';

export type AssetStyleMedium = 'unset' | 'live-action' | 'anime' | '3d' | 'ink' | 'custom';

export interface AssetStyleProfile {
  medium: AssetStyleMedium;
  world: string;
  visual: string;
  avoid: string;
}

export type AssetImageMode = 'sheet' | 'portrait' | 'group' | 'four-view';

/** 四视图切图的视角键；顺序即提示词里的左上、右上、左下、右下。 */
export type SceneViewLabel = 'front' | 'top' | 'back' | 'back-top';

export interface ProjectAssetStyle {
  profile: AssetStyleProfile;
  hash: string;
  configured: boolean;
  prompt: string;
}

export interface AssetImagePreview {
  filteredStyleHints: string[];
  versionId: string;
  mode: AssetImageMode;
  prompt: string;
  aspectRatio: string;
  imageRole: string;
  style: ProjectAssetStyle;
  fingerprint: string;
}

export interface AssetListItem {
  id: string;
  type: AssetType;
  name: string;
  /** 同一事物的其他叫法；拆镜按名字绑定时一并匹配 */
  aliases: string[];
  description: string;
  /** 角色是否为群像（多人/群体资产）；非角色恒为 false */
  isGroup: boolean;
  versionCount: number;
  imageCount: number;
  isLocked: boolean;
  stale: boolean;
  originEpisodeId: string | null;
  /** 列表封面：优先当前造型的主图，其次最近的一张参考图 */
  coverUrl: string | null;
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
  /** 包含描述变化和全局风格复核状态。 */
  stale: boolean;
  /** 模型看过这张图后写的一句外形概括；空串表示还没生成 */
  brief: string;
  styleStatus: 'unconfigured' | 'unverified' | 'changed' | 'current';
  id: string;
  versionId: string;
  versionLabel: string;
  role: string;
  /** 四视图切图的视角键；普通图为空 */
  viewLabel: string;
  url: string;
  filePath: string;
  isPrimary: boolean;
  createdAt: number;
}

export interface AssetDetail extends AssetListItem {
  sourceQuote: string | null;
  /** 用户补充设定：人告诉模型这个资产到底是什么（资产级，不随造型变） */
  settingNote: string;
  promptVersion: string | null;
  activeVersionId: string | null;
  updatedAt: number;
  versions: AssetVersionView[];
  images: AssetImageView[];
  /** 生成已完成但有需要人知道的情况（如四视图未切分，整图已保留） */
  warning?: string;
}

export interface AssetPromptEvidence {
  id: string;
  kind: 'description' | 'quote' | 'excerpt';
  label: string;
  text: string;
  start?: number;
  end?: number;
}

export interface AssetPromptDetail {
  id: string;
  dimension: string;
  label: string;
  description: string;
  evidenceIds: string[];
}

export interface AssetPromptDesign {
  id: string;
  dimension: string;
  label: string;
  description: string;
  reason: string;
}

export interface AssetPromptDraft {
  versionId: string;
  assetName: string;
  assetType: AssetType;
  sourceFingerprint: string;
  promptVersion: string;
  episodeTitle: string | null;
  evidence: AssetPromptEvidence[];
  peers: Array<{ id: string; name: string; label: string; description: string; genPrompt: string | null }>;
  details: AssetPromptDetail[];
  designs: AssetPromptDesign[];
  unresolved: string[];
  warnings: string[];
  prompt: string;
}

export interface ExtractionResult {
  created: number;
  skipped: Array<{ name: string; reason: string }>;
  promptVersion: string;
  /** 定向抽取时，名单里没有落库的项：原文依据不足、已存在或被模型漏掉 */
  unmatched: string[];
}

/** 覆盖式提取里，模型给出的一条待写入资产。 */
export interface AssetExtractionCandidate {
  name: string;
  type: AssetType;
  isGroup: boolean;
  description: string;
  genPrompt: string | null;
  sourceQuote: string | null;
}

/** 覆盖前用于对比的一条现有资产。 */
export interface AssetExtractionExisting {
  assetId: string;
  name: string;
  type: AssetType;
  isGroup: boolean;
  versionCount: number;
  imageCount: number;
  originEpisodeId: string | null;
  /** 已被分镜引用：未保留时会解除镜头绑定并删除 */
  referenced: boolean;
  /** 本次提取里有同类型同名资产，默认会被覆盖 */
  sameName: boolean;
}

export interface AssetExtractionPreview {
  token: string;
  promptVersion: string;
  candidates: AssetExtractionCandidate[];
  existing: AssetExtractionExisting[];
  /** 模型输出里未通过校验的条目 */
  skipped: Array<{ name: string; reason: string }>;
}

export interface AssetExtractionApplyResult {
  created: number;
  removed: number;
  kept: number;
  skipped: Array<{ name: string; reason: string }>;
}

/** 资产提取的取稿状态：当前引擎首选哪份稿、是否可提取 */
export interface AssetSourceState {
  sourceKind: ScriptSource | null;
  ready: boolean;
  reason: string | null;
  label: string | null;
}

/** 绑定资产时可选的一条造型 */
export interface AssetVersionOption {
  assetId: string;
  assetName: string;
  assetType: AssetType;
  versionId: string;
  versionLabel: string;
  isLocked: boolean;
}

/** 生成域读取一条造型事实的最小集合。 */
export interface AssetVersionFacts {
  id: string;
  assetId: string;
  projectId: string;
  name: string;
  type: AssetType;
  label: string;
  description: string;
  genPrompt: string | null;
  contentHash: string;
  originEpisodeId: string | null;
  sourceQuote: string | null;
  promptVersion: string | null;
  episodeTitle: string | null;
  scriptText: string;
  peers: Array<{ id: string; name: string; label: string; description: string; genPrompt: string | null }>;
}

/** 生成形象描述需要的资产与图片事实。 */
export interface BriefSubject {
  imageId: string;
  assetId: string;
  assetName: string;
  assetType: AssetType;
  /** 资产主描述（抽取时的原始依据） */
  assetDescription: string;
  /** 当前造型的描述 */
  versionDescription: string;
  settingNote: string;
  /** 图片文件的绝对路径 */
  file: string;
}

/**
 * 生成域写资产结果的唯一接口。
 * 实现由资产提取域的 catalog 提供，生成域不直接访问资产表。
 */
export interface AssetCatalogPort {
  getVersionFacts(versionId: string): AssetVersionFacts | null;
  getAssetDetail(assetId: string, projectStyleHash: string): AssetDetail | null;
  saveVersionVisualPrompt(versionId: string, text: string | null): void;
  /** 四视图文本是派生缓存：没有就展开，设定一改由提取域清空。 */
  getFourViewPrompt(versionId: string): string | null;
  saveFourViewPrompt(versionId: string, text: string | null): void;
  addGeneratedAssetImage(input: {
    versionId: string;
    role: string;
    filePath: string;
    contentHash: string;
    styleHash: string;
    jobId: string;
  }): void;
  /** 四视图只登记 2×2 整图，并直接设为主图。 */
  addGeneratedSceneView(input: {
    versionId: string;
    contentHash: string;
    styleHash: string;
    jobId: string;
    viewLabel: string;
    role: string;
    filePath: string;
  }): void;
  /** 把创作画布的选定结果复制进资产媒体目录，避免后续删除画布丢图。 */
  addCanvasImageToVersion(input: {
    versionId: string;
    sourcePath: string;
    jobId: string;
    contentHash: string;
    styleHash: string;
  }): void;
  saveImageBrief(imageId: string, text: string, modelLabel?: string): void;
  getImageBriefSubject(imageId: string): BriefSubject;
}

/**
 * 资产提取域与分镜域的接口。
 * 分镜绑定关系不归资产域所有，提取覆盖时通过它解绑、只读引用情况。
 */
export interface AssetUsagePort {
  referencedAssetIds(projectId: string): Set<string>;
  unbindAsset(assetId: string): void;
}
