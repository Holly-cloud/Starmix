// 「看图写形象描述」的纯文本规整：模型常把句子包在引号里、先写一个前缀、
// 或顺手写超。这里只做能单测的纯逻辑，读图与调用模型留在主进程。

/** 一句话的上限：再长就变成剧本复述，模型反而抓不住重点 */
export const BRIEF_MAX_CHARS = 120;

/**
 * 去掉前缀、引号与多余空白，按字（不是码元）截断。
 * 截断不加省略号：它要直接拼进英文提示词的 `Visual details to preserve: …`。
 */
export function tidyBrief(raw) {
  const text = String(raw ?? '')
    .replace(/^\s*(?:视觉描述|形象描述|描述|外形描述)\s*[:：]\s*/u, '')
    .replace(/^\s*[「“"']\s*/u, '')
    .replace(/\s*[」”"']\s*$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(text);
  return chars.length > BRIEF_MAX_CHARS ? chars.slice(0, BRIEF_MAX_CHARS).join('') : text;
}
