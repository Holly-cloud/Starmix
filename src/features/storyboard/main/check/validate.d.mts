export { KNOWN_CHECKS, runChecks } from '../../../../platform/render/skill-checks.mjs';
export type { CheckRule, CheckShot, CheckSubject, CheckContext, CheckIssue } from '../../../../platform/render/skill-checks.mjs';

import type { SplitFactPlan, SplitBlock, SplitSourceSpan, SplitSnapshotAsset, SplitPriorContext, SplitItemInput, SplitBlockFacts, SplitSegmentDraft } from '../../../../platform/contract.ts';
export function validateFactPlan(plan: SplitFactPlan, blocks: SplitBlock[], spans: SplitSourceSpan[], assets?: SplitSnapshotAsset[], priorContext?: SplitPriorContext): string[];
export function validateSplitCoverage(items: SplitItemInput[], blocks: SplitBlock[], snapshotId: string, options?: { allowPartial?: boolean }): void;
export function validatePlannedDraft(draft: Pick<SplitSegmentDraft, 'shots'>, facts: SplitBlockFacts, block: SplitBlock & { sourceSpanIds: string[] }, plan: SplitFactPlan, assets: SplitSnapshotAsset[]): string[];
export function validateStoryBeats(plan: SplitFactPlan, spans: SplitSourceSpan[]): string[];
export function validateStoryGrouping(plan: SplitFactPlan, blocks: SplitBlock[], spans: SplitSourceSpan[]): string[];
