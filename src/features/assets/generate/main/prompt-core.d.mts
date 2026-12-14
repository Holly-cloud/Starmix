export type { AssetPromptEvidence, AssetPromptDetail, AssetPromptDesign } from '../../contract.ts';
export const ASSET_PROMPT_DIMENSIONS: Record<string, Record<string, string>>;
export function assetEvidenceExcerpts(
  text: string,
  name: string,
  quote?: string,
  limit?: number,
): import('../../contract').AssetPromptEvidence[];
export function normalizeAssetPromptResult(
  payload: unknown,
  type: string,
  evidence: import('../../contract').AssetPromptEvidence[],
  allowDesign?: boolean,
): {
  details: import('../../contract').AssetPromptDetail[];
  designs: import('../../contract').AssetPromptDesign[];
  unresolved: string[];
  warnings: string[];
};
export function compileAssetPromptDraft(
  details: import('../../contract').AssetPromptDetail[],
  designs?: import('../../contract').AssetPromptDesign[],
): string;
