/** 一句话的外形描述上限（按字计） */
export const BRIEF_MAX_CHARS: number;

/** 去掉前缀、引号与多余空白，按字截断 */
export function tidyBrief(raw: unknown): string;
