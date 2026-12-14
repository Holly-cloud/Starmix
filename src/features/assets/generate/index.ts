// 资产生成域门面：全局风格、视觉细节、出图提示词、图片生成与看图描述。
// 域外不 import 域内实现；写资产结果一律经 AssetCatalogPort。

export { getProjectAssetStyle, updateProjectAssetStyle, confirmAssetImageStyle, assetStyleHash } from './main/style';
export { prepareAssetPromptDraft, regenerateAssetPrompt } from './main/prompt';
export { assetPromptContext, assertAssetPromptContext } from './main/prompt-context';
export { previewAssetImage, generateAssetImage } from './main/image-gen';
export { generateImageBrief, imageDataUrl } from './main/brief';
export type { GeneratedBrief } from './main/brief';
export { ASSET_PROMPT_DIMENSIONS } from './main/prompt-core.mjs';
export {
  assetImageAspectRatio,
  assetImageRole,
  buildAssetImagePrompt,
} from './main/image-prompt.mjs';
export { ASSET_STYLE_PRESETS } from './main/style-core.mjs';

import type { AssetCatalogPort } from '../contract';
import { assertAssetPromptContext } from './main/prompt-context';

/** 写视觉提示词前必须校验展开时的资产、原文、同类资产与风格指纹。 */
export function saveAssetVisualPrompt(
  catalog: AssetCatalogPort,
  versionId: string,
  text: string | null,
  fingerprint: string,
): void {
  assertAssetPromptContext(catalog, versionId, fingerprint);
  catalog.saveVersionVisualPrompt(versionId, text);
}
