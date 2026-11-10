import type { SplitBlock, SplitSourceSpan, SplitFactPlan, SplitSnapshotAsset, SplitItemInput, SplitBlockFacts, SplitSegmentDraft, SplitPriorContext } from './contract';
export function mapSplitSources(source: string, blocks: SplitBlock[]): { spans: SplitSourceSpan[]; blocks: SplitBlock[] };
export function normalizeFactPlan(raw: unknown): SplitFactPlan;
export function repairFactEvidence(plan: SplitFactPlan, spans: SplitSourceSpan[]): SplitFactPlan;
export function markFactEdits(base: SplitFactPlan, edited: SplitFactPlan): SplitFactPlan;
export function validateFactPlan(plan: SplitFactPlan, blocks: SplitBlock[], spans: SplitSourceSpan[], assets?: SplitSnapshotAsset[], priorContext?: SplitPriorContext): string[];
export function validateSplitCoverage(items: SplitItemInput[], blocks: SplitBlock[], snapshotId: string, options?: { allowPartial?: boolean }): void;
export function validatePlannedDraft(draft: Pick<SplitSegmentDraft, 'shots'>, facts: SplitBlockFacts, block: SplitBlock & { sourceSpanIds: string[] }, plan: SplitFactPlan, assets: SplitSnapshotAsset[]): string[];
export function assertSplitSourceFresh(snapshot: { source: string; sourceText: string; aspect: string }, episode: { screenplay_text: string; script_text: string; aspect_ratio: string }): void;
