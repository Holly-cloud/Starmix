import type { SplitItemInput, SplitSemanticReport, SplitSemanticReview, SplitSourceSpan } from './contract';
export const SEMANTIC_REVIEW_VERSION: string;
export const SEMANTIC_REVIEW_SYSTEM: string;
export const SEMANTIC_CATEGORIES: string[];
export function splitReviewContent(input: Pick<SplitItemInput, 'title' | 'durationTarget' | 'performanceMode' | 'dialogueMode' | 'combat' | 'carryIn' | 'carryOut' | 'combatBible' | 'soundscape' | 'music' | 'shots'>): {
  title: string; durationTarget: number; performanceMode: SplitItemInput['performanceMode']; dialogueMode: SplitItemInput['dialogueMode']; combat: boolean;
  carryIn: string | null; carryOut: string | null; combatBible: string | null; soundscape: string | null; music: string | null;
  shots: Array<Omit<SplitItemInput['shots'][number], 'sceneId'> & { seq: number; sceneId: string | null; prompt: string | null }>;
};
export function normalizeSemanticReport(raw: unknown, content: ReturnType<typeof splitReviewContent>, source: SplitSourceSpan[]): SplitSemanticReport;
export function semanticReviewAllowsSave(review: SplitSemanticReview | null | undefined): boolean;
export function semanticReviewBlocker(review: SplitSemanticReview | null | undefined): string | null;
