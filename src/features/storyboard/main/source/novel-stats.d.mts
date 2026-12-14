export interface NovelStats {
  source: 'novel';
  chars: number;
  dialogueChars: number;
  narrationChars: number;
  dialogueRatio: number;
  longLines: number;
  chapters: number;
}

export function novelStats(text: string): NovelStats;
