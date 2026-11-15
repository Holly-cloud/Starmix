import type { SplitBlock, SplitSourceSpan, SplitFactPlan, SplitSnapshotAsset, SplitItemInput, SplitBlockFacts, SplitSegmentDraft, SplitPriorContext } from '../../../platform/contract';
export function mapSplitSources(source: string, blocks: SplitBlock[]): { spans: SplitSourceSpan[]; blocks: SplitBlock[] };
export function normalizeFactPlan(raw: unknown): SplitFactPlan;
export function repairFactEvidence(plan: SplitFactPlan, spans: SplitSourceSpan[]): SplitFactPlan;
export function markFactEdits(base: SplitFactPlan, edited: SplitFactPlan): SplitFactPlan;
export function assertSplitSourceFresh(snapshot: { source: string; sourceText: string; aspect: string }, episode: { screenplay_text: string; script_text: string; aspect_ratio: string }): void;
