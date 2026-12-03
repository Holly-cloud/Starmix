// 「文」域的跨进程类型：章节格式由模型判断，主进程与界面共用同一份定义。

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
