// 资产提取域唯一门面：资产档案、别名、提取与覆盖式写入。
// 域外只 import 这里；生成域只经 AssetCatalogPort 使用资产结果。

import type { AssetCatalogPort } from '../contract';
import * as catalog from './main/catalog';

export {
  insertAsset,
  listAssets,
  getAssetDetail,
  getVersionFacts,
  getEpisodeProjectId,
  getAssetProjectId,
  filterMissingAssets,
  createAsset,
  renameAsset,
  saveAssetSettingNote,
  saveImageBrief,
  saveImageH3Brief,
  h3BriefsOf,
  deleteAsset,
  createAssetVersion,
  updateAssetVersionFacts,
  saveVersionVisualPrompt,
  getFourViewPrompt,
  saveFourViewPrompt,
  addGeneratedSceneViews,
  deleteAssetVersion,
  setActiveAssetVersion,
  addAssetImages,
  addGeneratedAssetImage,
  addCanvasImageToVersion,
  removeAssetImage,
  setPrimaryAssetImage,
  briefSubjectOf,
} from './main/catalog';
export {
  addAssetAlias,
  removeAssetAlias,
  parseAliases,
  normalizeAlias,
  isGenericName,
  listAliasAssets,
  buildAliasIndex,
  resolveAlias,
  hasAliasHit,
  findAliasConflict,
  appendAliasInTransaction,
} from './main/alias';
export { applyExtraction } from './main/apply';
export { normalizeExtractionItems, normalizeExtractionTargets } from './main/normalize';
export { previewAssetExtraction, applyAssetExtraction, extractAssets } from './main/extract';
export { getAssetSourceState } from './main/source';

/** 生成域写资产结果的唯一接口。 */
export const assetCatalogPort: AssetCatalogPort = {
  getVersionFacts: catalog.getVersionFacts,
  getAssetDetail: catalog.getAssetDetail,
  saveVersionVisualPrompt: catalog.saveVersionVisualPrompt,
  getFourViewPrompt: catalog.getFourViewPrompt,
  saveFourViewPrompt: catalog.saveFourViewPrompt,
  addGeneratedAssetImage: catalog.addGeneratedAssetImage,
  addGeneratedSceneViews: catalog.addGeneratedSceneViews,
  addCanvasImageToVersion: catalog.addCanvasImageToVersion,
  saveImageBrief: catalog.saveImageBrief,
  getImageBriefSubject: catalog.briefSubjectOf,
};
