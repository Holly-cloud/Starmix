import type { ChapterFormat } from '../contract.ts';

export interface NovelChapter {
  seq: number;
  title: string;
  content: string;
  contentHash: string;
}

export interface ParsedNovel {
  chapters: NovelChapter[];
  charCount: number;
  hash: string;
  title: string;
}

export interface EpisodeGroup {
  seq: number;
  title: string;
  chapterFrom: number;
  chapterTo: number;
  chapters: NovelChapter[];
}

/** 把模型给的标题模板（如 第{n}章）编译成行首正则；不合法返回 null。 */
export function headingRegexOf(template: string | null | undefined): RegExp | null;
export function normalizeNovelText(raw: string): string;
export function isHeadingLine(line: string, heading: RegExp | null, extraHeadings?: string[]): boolean;
export function parseNovel(raw: string, format: ChapterFormat): ParsedNovel;
export function assembleScript(chapters: Array<{ title: string; content: string }>): string;
export function cleanChapterTitle(title: string): string;
export function groupIntoEpisodes(chapters: NovelChapter[], perEpisode?: number): EpisodeGroup[];
