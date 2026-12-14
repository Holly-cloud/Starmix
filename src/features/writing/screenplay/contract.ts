// 「文」·剧本稿的跨进程类型：章节格式由模型判断，统计与查看结果由主进程计算，
// 主进程与界面共用同一份定义。

/**
 * 一本书的章节格式。
 * 由模型看过开头后给出，`novel.mjs` 只按它切分，不再内置任何章节识别规则。
 */
export interface ChapterFormat {
  /** 编号标题模板，`{n}` 代表序号（如 第{n}章）；null = 这本书没有编号标题 */
  template: string | null;
  /** 第一个章节标题所在行号（1 起算，按规范化后的换行计数）；无章节时为 1 */
  firstChapterLine: number;
  /** 无编号但同样是章节标题的词（序章、楔子、番外等） */
  extraHeadings: string[];
  /** 模型给出的一句话依据，只用于界面提示 */
  note?: string | null;
}

export type LineMark = 'kept' | 'rewritten' | 'added';

export interface ScreenplayStats {
  scenes: number;
  dialogueLines: number;
  dialogueChars: number;
  actionChars: number;
  /** 台词占全部可见字的比例，0–1 */
  dialogueRatio: number;
  avgLineChars: number;
  longestLineChars: number;
  /** 超过一镜预算（16 字，4 秒）的台词句数 */
  longLines: number;
  marks: Record<LineMark, number>;
}

export interface ScreenplayView {
  episodeId: string;
  text: string;
  hash: string | null;
  promptVersion: string | null;
  updatedAt: number | null;
  /** 剧本稿基于旧原文：原文改过但没重转 */
  outdated: boolean;
  stats: ScreenplayStats;
}

export interface ScreenplaySaveResult {
  hash: string;
  changed: boolean;
  stats: ScreenplayStats;
}

export interface ScreenplayConvertResult {
  text: string;
  hash: string;
  promptVersion: string;
  elapsedMs: number;
  stats: ScreenplayStats;
}

/** 转换过程中的心跳：只报「已经生成多少字」，正文等结束后一次给全 */
export interface ScreenplayProgress {
  episodeId: string;
  chars: number;
  elapsedMs: number;
}
