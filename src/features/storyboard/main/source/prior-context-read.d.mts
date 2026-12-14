import type { SplitPriorContext, SplitFactPlan, SplitBlockFacts, SplitSourceSpan } from '../../../../platform/contract.ts';
export function usedPriorFactIds(plan: SplitFactPlan, block?: SplitBlockFacts | null): string[];
export function selectedPriorContext(context: SplitPriorContext | undefined, plan: SplitFactPlan, block?: SplitBlockFacts | null): SplitPriorContext | undefined;
export function priorEvidence(context?: SplitPriorContext): SplitSourceSpan[];
export function validatePriorReferences(plan: SplitFactPlan, context?: SplitPriorContext): string[];
export function exactFactEvidence(spans: SplitSourceSpan[], value: string, sourceText?: string): SplitSourceSpan[];
