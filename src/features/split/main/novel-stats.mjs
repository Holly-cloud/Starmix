// 小说原文的准备页统计。
//
// 只做确定性计数，不调用模型：字数、引号对白字数、叙述字数、章节标题数、
// 超过一镜预算（16 字）的引号句数。界面用它替代剧本稿的「场 / 台词 / 动作」口径。

const count = (text) => Array.from(text).length;

export function novelStats(text) {
  const source = String(text ?? '');
  const chars = count(source);
  const quotes = [...source.matchAll(/[“「『]([^”」』]+)[”」』]/gu)];
  const dialogueChars = quotes.reduce((sum, match) => sum + count(match[1]), 0);
  const chapters = (source.match(/^第\s*[0-9零一二三四五六七八九十百千两]+\s*[章节回卷部篇]/gm) ?? []).length;
  const longLines = quotes.filter((match) => count(match[1]) > 16).length;
  return {
    source: 'novel',
    chars,
    dialogueChars,
    narrationChars: Math.max(0, chars - dialogueChars),
    dialogueRatio: chars ? dialogueChars / chars : 0,
    longLines,
    chapters,
  };
}
