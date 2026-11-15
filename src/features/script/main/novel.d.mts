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

export function parseNovel(raw: string): ParsedNovel;
export function assembleScript(chapters: Array<{ title: string; content: string }>): string;
export function cleanChapterTitle(title: string): string;
export function groupIntoEpisodes(chapters: NovelChapter[], perEpisode?: number): EpisodeGroup[];
