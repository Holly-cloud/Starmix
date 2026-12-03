// 资产域组合根：构造提取域的资产仓库，注入生成域；域外只 import 这里。
// 两个子域互不 import，跨域只经 contract.ts 的类型与 AssetCatalogPort。

import type { AssetUsagePort, CharacterImageMode } from './contract';
import type { SplitEngineId } from '../../platform/contract';
import { assetCatalogPort } from './extract';
import * as extract from './extract';
import * as generate from './generate';

export * from './contract';
export { assetCatalogPort } from './extract';
export {
  listAssets,
  createAsset,
  renameAsset,
  saveAssetSettingNote,
  saveImageBrief,
  saveImageH3Brief,
  h3BriefsOf,
  deleteAsset,
  createAssetVersion,
  deleteAssetVersion,
  setActiveAssetVersion,
  addAssetImages,
  removeAssetImage,
  setPrimaryAssetImage,
  addCanvasImageToVersion,
  updateAssetVersionFacts,
  listAliasAssets,
  addAssetAlias,
  removeAssetAlias,
  parseAliases,
  normalizeAlias,
  isGenericName,
  buildAliasIndex,
  resolveAlias,
  hasAliasHit,
  findAliasConflict,
  appendAliasInTransaction,
  applyExtraction,
  normalizeExtractionItems,
  normalizeExtractionTargets,
  extractAssets as extractAssetsRaw,
  previewAssetExtraction as previewAssetExtractionRaw,
  applyAssetExtraction,
  getAssetSourceState,
} from './extract';
export {
  getProjectAssetStyle,
  updateProjectAssetStyle,
  confirmAssetImageStyle,
  assetStyleHash,
  ASSET_STYLE_PRESETS,
  ASSET_PROMPT_DIMENSIONS,
  assetImageAspectRatio,
  assetImageRole,
  buildAssetImagePrompt,
} from './generate';

/** UI / IPC 用：资产详情需要生成域的项目风格哈希来计算图片复核状态。 */
export function getAssetDetail(assetId: string) {
  const projectId = extract.getAssetProjectId(assetId);
  const styleHash = projectId ? generate.getProjectAssetStyle(projectId).hash : '';
  return extract.getAssetDetail(assetId, styleHash);
}

/** 提取时注入全局风格；风格归生成域，提取域只接收文本。 */
export function previewAssetExtraction(
  episodeId: string,
  usage: AssetUsagePort,
  engine: SplitEngineId = 'classic',
) {
  const projectId = extract.getEpisodeProjectId(episodeId);
  const stylePrompt = projectId ? generate.getProjectAssetStyle(projectId).prompt : '';
  return extract.previewAssetExtraction(episodeId, { stylePrompt, usage }, engine);
}

export function extractAssets(
  episodeId: string,
  requestedTargets: string[] = [],
  engine: SplitEngineId = 'classic',
) {
  const projectId = extract.getEpisodeProjectId(episodeId);
  const stylePrompt = projectId ? generate.getProjectAssetStyle(projectId).prompt : '';
  return extract.extractAssets(episodeId, requestedTargets, stylePrompt, engine);
}

/** 分镜点名但资产库没有的名字；分镜侧提供名单，资产域负责过滤。 */
export function filterMissingAssets(episodeId: string, names: string[]): string[] {
  const projectId = extract.getEpisodeProjectId(episodeId);
  if (!projectId) throw new Error('这一集不存在');
  return extract.filterMissingAssets(projectId, names);
}

export function prepareAssetPromptDraft(versionId: string, allowDesignDetails = false) {
  return generate.prepareAssetPromptDraft(assetCatalogPort, versionId, allowDesignDetails);
}

export function regenerateAssetPrompt(versionId: string): Promise<string> {
  return generate.regenerateAssetPrompt(assetCatalogPort, versionId);
}

/**
 * 保持 IPC 的 updateAssetVersion 入口不变：
 * 事实字段走提取域，genPrompt 走生成域，指纹在生成域校验。
 */
export function updateAssetVersion(
  versionId: string,
  input: { label?: string; description?: string; genPrompt?: string | null; isLocked?: boolean; promptSourceFingerprint?: string },
): void {
  if (input.promptSourceFingerprint !== undefined) {
    generate.assertAssetPromptContext(assetCatalogPort, versionId, input.promptSourceFingerprint);
  }
  if (input.genPrompt !== undefined) {
    extract.saveVersionVisualPrompt(versionId, input.genPrompt);
  }
  if (input.label !== undefined || input.description !== undefined || input.isLocked !== undefined) {
    extract.updateAssetVersionFacts(versionId, {
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.isLocked !== undefined ? { isLocked: input.isLocked } : {}),
    });
  }
}

export function previewAssetImage(versionId: string, mode: CharacterImageMode = 'sheet') {
  return generate.previewAssetImage(assetCatalogPort, versionId, mode);
}

export function generateAssetImage(
  versionId: string,
  mode: CharacterImageMode,
  previewFingerprint: string,
) {
  return generate.generateAssetImage(assetCatalogPort, versionId, mode, previewFingerprint);
}

export function generateImageBrief(imageId: string, signal?: AbortSignal) {
  return generate.generateImageBrief(assetCatalogPort, imageId, signal);
}

export { imageDataUrl } from './generate';
