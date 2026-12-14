export type { AssetStyleMedium, AssetStyleProfile } from '../../contract.ts';
export const ASSET_STYLE_PRESETS: Array<{ id: import('../../contract').AssetStyleMedium; label: string; direction: string }>;
export function normalizeAssetStyle(value?: unknown): import('../../contract').AssetStyleProfile;
export function isAssetStyleConfigured(value: unknown): boolean;
export function composeAssetStyle(value: unknown): string;
export function assetPromptContent(value: string | null): { text: string; removed: string[] };
