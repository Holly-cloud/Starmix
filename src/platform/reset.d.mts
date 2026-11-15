/** 重置确认词 */
export const RESET_WORD: string;

export interface ResetTarget {
  label: string;
  path: string;
  kind: 'file' | 'dir';
}

export interface ResetReport {
  removed: string[];
  failed: Array<{ label: string; path: string; reason: string }>;
  skipped: number;
}

export function insideRoot(target: string, root: string): boolean;

export function planReset(input: {
  userData: string;
  dbFile: string;
  mediaDir: string;
  updaterCache: string;
}): ResetTarget[];

export function applyPlan(
  targets: ResetTarget[],
  options: { roots: string[]; recreate?: string[] },
): ResetReport;
