export type AssetStyleMedium = 'unset' | 'live-action' | 'anime' | '3d' | 'ink' | 'custom';
export interface AssetStyleProfile { medium: AssetStyleMedium; world: string; visual: string; avoid: string; }
export const ASSET_STYLE_PRESETS: Array<{ id: AssetStyleMedium; label: string; direction: string }>;
export function normalizeAssetStyle(value?: unknown): AssetStyleProfile;
export function isAssetStyleConfigured(value: unknown): boolean;
export function composeAssetStyle(value: unknown): string;
export function assetPromptContent(value: string | null): { text: string; removed: string[] };
