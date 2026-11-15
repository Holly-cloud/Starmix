export type CharacterImageMode = 'sheet' | 'portrait' | 'group';
export function assetImageAspectRatio(type: string, mode?: CharacterImageMode): string;
export function assetImageRole(type: string, mode?: CharacterImageMode): string;
export function buildAssetImagePrompt(
  type: string,
  name: string,
  description: string,
  genPrompt: string | null,
  mode?: CharacterImageMode,
  projectStyle?: import('./asset-style-core.mjs').AssetStyleProfile,
): string;
