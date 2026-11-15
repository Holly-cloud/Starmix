export type PerformanceMode = 'normal' | 'chibi' | 'rubberhose';
export type DialogueMode = 'locked' | 'adapt';

export const PERFORMANCE_MODES: PerformanceMode[];
export const DIALOGUE_MODES: DialogueMode[];
export const PERFORMANCE_LABEL: Record<PerformanceMode, string>;
export const PERFORMANCE_CAPTION: Record<PerformanceMode, string>;
export const DIALOGUE_LABEL: Record<DialogueMode, string>;

export function isPerformanceMode(value: unknown): value is PerformanceMode;
export function isDialogueMode(value: unknown): value is DialogueMode;
export function parseModeSections(text: string): Record<string, string>;
export function pickModeSections(text: string, keys: string[]): Record<string, string>;
export function performanceTail(mode: string): string;
export function modeSummary(input: {
  performanceMode?: string;
  dialogueMode?: string;
  combat?: boolean | number;
}): string;
export function isDefaultModes(input: {
  performanceMode?: string;
  dialogueMode?: string;
  combat?: boolean | number;
}): boolean;
