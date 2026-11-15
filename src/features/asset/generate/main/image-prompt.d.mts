import type { AssetStyleProfile, CharacterImageMode } from '../../contract';

export type { CharacterImageMode } from '../../contract';

export function assetImageAspectRatio(type: string, mode?: CharacterImageMode): string;
export function assetImageRole(type: string, mode?: CharacterImageMode): string;
export function buildAssetImagePrompt(
  type: string,
  name: string,
  description: string,
  genPrompt: string | null,
  mode?: CharacterImageMode,
  projectStyle?: AssetStyleProfile,
): string;
