import type { SplitFactPlan, SplitStoryBeat, SplitSourceSpan, SplitBlock, SplitGrouping } from './contract';
export const STORY_GROUPING_VERSION: string;
export const BEAT_KINDS: string[];
export function buildStorySources(source: string): SplitSourceSpan[];
export function normalizeStoryBeats(raw: unknown): SplitStoryBeat[];
export function validateStoryBeats(plan: SplitFactPlan, spans: SplitSourceSpan[]): string[];
export function validateStoryGrouping(plan: SplitFactPlan, blocks: SplitBlock[], spans: SplitSourceSpan[]): string[];
export function regroupStory(source: string, spans: SplitSourceSpan[], plan: SplitFactPlan, options: { durationTarget: number; requestedCount?: number | null }): { blocks: SplitBlock[]; facts: SplitFactPlan; grouping: SplitGrouping };
