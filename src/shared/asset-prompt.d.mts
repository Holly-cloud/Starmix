export interface AssetPromptEvidence { id: string; kind: 'description' | 'quote' | 'excerpt'; label: string; text: string; start?: number; end?: number; }
export interface AssetPromptDetail { id: string; dimension: string; label: string; description: string; evidenceIds: string[]; }
export interface AssetPromptDesign { id: string; dimension: string; label: string; description: string; reason: string; }
export const ASSET_PROMPT_DIMENSIONS: Record<string, Record<string, string>>;
export function assetEvidenceExcerpts(text: string, name: string, quote?: string, limit?: number): AssetPromptEvidence[];
export function normalizeAssetPromptResult(payload: unknown, type: string, evidence: AssetPromptEvidence[], allowDesign?: boolean): { details: AssetPromptDetail[]; designs: AssetPromptDesign[]; unresolved: string[]; warnings: string[] };
export function compileAssetPromptDraft(details: AssetPromptDetail[], designs?: AssetPromptDesign[]): string;
