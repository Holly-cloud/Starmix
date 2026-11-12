export const CHARS_PER_SECOND: number;
export const DIALOGUE_CHARS_PER_SECOND: number;
export const DIALOGUE_CAPACITY: Record<number, number>;
export const SHOT_LINE_BUDGET: number;
export const TARGETS: number[];
export const DURATION_STEPS: number[];
/** 单镜「机位 / 运动」的字数上限，拆镜与保存共用 */
export const CAMERA_MAX: number;
export const SHOT_LIGHTING_MAX: number;
export const SHOT_MOOD_MAX: number;

export interface ScriptBlock {
  index: number;
  chars: number;
  /** 这一块里的台词字数（剧本稿才有，原文切块为 0） */
  dialogueChars: number;
  estimateMs: number;
  preview: string;
  text: string;
}

export interface DialogueLine {
  speaker: string;
  text: string;
  mark: 'kept' | 'rewritten' | 'added';
  chars: number;
}

export interface ScreenplayStatsRaw {
  scenes: number;
  dialogueLines: number;
  dialogueChars: number;
  actionChars: number;
  dialogueRatio: number;
  avgLineChars: number;
  longestLineChars: number;
  longLines: number;
  marks: Record<'kept' | 'rewritten' | 'added', number>;
}

export interface ScreenplayScene {
  index: number;
  title: string;
  lines: string[];
  dialogueChars: number;
  actionChars: number;
  load: number;
}

export function expectedShots(target: number): number;
export function capacityOf(target: number): number;
export function recommendSegments(dialogueChars: number, targetSeconds: number): number;
export function spokenChars(text: string): number;
export function isSpeaker(prefix: string): boolean;
export function parseDialogueLine(line: string): DialogueLine | null;
export function parseScreenplay(text: string): { scenes: ScreenplayScene[]; stats: ScreenplayStatsRaw };
export function splitScript(
  script: string,
  targetSeconds?: number,
  segmentCount?: number,
): { blocks: ScriptBlock[]; totalMs: number; chars: number };
export function splitScreenplay(
  text: string,
  targetSeconds?: number,
  segmentCount?: number,
): { blocks: ScriptBlock[]; totalMs: number; chars: number; stats: ScreenplayStatsRaw };
export function fitDurations(values: number[], targetSeconds: number): number[] | null;
export function toMillis(value: unknown): number | null;
export function composeSplitSystem(base: string, extra: string | null | undefined): string;
export const MAX_CAST_PER_SHOT: number;
export const MAX_MISSING_PER_SEGMENT: number;
export function normalizeCast(
  raw: unknown,
  allowed: Iterable<string> | null | undefined,
): { cast: string[]; unknown: string[] };
export function mergeMissing(explicit: unknown, unknown: unknown): string[];
/** 一段草稿能不能落库：没有 problem、没有 must 级检查问题 */
export function isDraftWritable(draft: { problem?: string | null; issues?: Array<{ level: string }> }): boolean;
