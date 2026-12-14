import type { SplitSourceSpan, SplitFactPlan } from '../../../../platform/contract.ts';
export function normalizeFactPlan(raw: unknown): SplitFactPlan;
export function repairFactEvidence(plan: SplitFactPlan, spans: SplitSourceSpan[]): SplitFactPlan;
export function markFactEdits(base: SplitFactPlan, edited: SplitFactPlan): SplitFactPlan;
export function assertSplitSourceFresh(snapshot: { source: string; sourceText: string; aspect: string }, episode: { screenplay_text: string; aspect_ratio: string }): void;
