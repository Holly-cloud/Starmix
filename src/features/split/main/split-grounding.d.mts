export const SPLIT_GROUNDING_RULES: string;
export function selectSplitAssets<T extends { name: string }>(rows: T[], source: string, limit?: number): T[];
export function splitStoryContext(source: string, segmentText: string): string;
export function unsupportedSplitAssets(payload: unknown, excludedNames: string[]): string[];
