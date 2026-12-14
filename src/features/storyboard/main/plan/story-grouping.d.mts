import type { SplitFactPlan, SplitStoryBeat, SplitSourceSpan, SplitBlock, SplitGrouping } from '../../../../platform/contract.ts';
export const STORY_GROUPING_VERSION: string;
export const BEAT_KINDS: string[];
export function buildStorySources(source: string): SplitSourceSpan[];
export function normalizeStoryBeats(raw: unknown): SplitStoryBeat[];
export function regroupStory(source: string, spans: SplitSourceSpan[], plan: SplitFactPlan, options: { durationTarget: number; requestedCount?: number | null }): { blocks: SplitBlock[]; facts: SplitFactPlan; grouping: SplitGrouping };
