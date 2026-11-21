export const DIALOGUE_CHARS_PER_SECOND: number;
export { SHOT_LINE_BUDGET } from '../../script/main/screenplay-parse.mjs';
export const TARGETS: number[];
/** 单镜「机位 / 运动」的字数上限，拆镜与保存共用 */
export const CAMERA_MAX: number;
export const SHOT_LIGHTING_MAX: number;
export const SHOT_MOOD_MAX: number;

export function expectedShots(target: number): number;
export { spokenChars, parseDialogueLine } from '../../script/main/screenplay-parse.mjs';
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
