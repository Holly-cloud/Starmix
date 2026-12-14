// 资产域门面：提取子域 + 生成子域 + 组合入口，域外只 import 这里。
// 两个子域互不 import，跨域只经 contract.ts 的类型与 AssetCatalogPort。
export * from './contract';
export * from './main/facade';
export { registerAssetsIpc } from './main/ipc';
export type { AssetsIpcDeps } from './main/ipc';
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
export { imageDataUrl } from './generate';
