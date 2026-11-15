export const SHOT_LINE_BUDGET: number;
export const ACTION_WEIGHT: number;
export interface DialogueLine { speaker: string; text: string; mark: 'kept' | 'rewritten' | 'added'; chars: number; }
export interface ScreenplayStatsRaw { scenes: number; dialogueLines: number; dialogueChars: number; actionChars: number; dialogueRatio: number; avgLineChars: number; longestLineChars: number; longLines: number; marks: Record<'kept' | 'rewritten' | 'added', number>; }
export interface ScreenplayScene { index: number; title: string; lines: string[]; dialogueChars: number; actionChars: number; load: number; }
export function spokenChars(text: string): number;
export function isSpeaker(prefix: string): boolean;
export function parseDialogueLine(line: string): DialogueLine | null;
export function parseScreenplay(text: string): { scenes: ScreenplayScene[]; stats: ScreenplayStatsRaw };
