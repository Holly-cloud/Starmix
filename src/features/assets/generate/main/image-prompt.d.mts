import type { AssetImageMode, AssetStyleProfile } from '../../contract.ts';

export type { AssetImageMode } from '../../contract.ts';

export const SCENE_CLEAN_PLATE_RULE: string;
export const SCENE_EMPTY_STAGE_RULE: string;
export const SCENE_FIGURE_DOWNGRADE_RULE: string;

export function assetImageAspectRatio(type: string, mode?: AssetImageMode): string;
export function assetImageRole(type: string, mode?: AssetImageMode): string;
export function buildAssetImagePrompt(
  type: string,
  name: string,
  description: string,
  genPrompt: string | null,
  mode?: AssetImageMode,
  projectStyle?: AssetStyleProfile,
): string;
export function buildSceneFourViewPrompt(input: {
  name: string;
  description: string;
  fourViewText: string;
  style?: AssetStyleProfile;
}): string;
