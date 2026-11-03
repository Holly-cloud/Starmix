// 小说解析：把整篇文本切成章节，再按「每集章节数」分组成集。
// 这里只做纯文本处理，不碰数据库——所以它能被 Node 脚本单独测试（scripts/test-novel.mjs）。

import { hashText } from '../../db/lib/hash.mjs';

const NUM = '0-9０-９零〇一二三四五六七八九十百千万两';

const HEAD_PATTERNS = [
  new RegExp(`^第\\s*[${NUM}]+\\s*[章回节卷]`),
  /^(序章|楔子|引子|序言|前言|尾声|终章|后记)(\s|　|$)/,
  /^番外/,
  /^(chapter|CHAPTER|Chapter)\s*\d+/,
];

function isHeading(line) {
  // 超过 40 字的一律不当标题：正文里偶尔也会出现「第三章」开头的长句
  if (line.length > 40) return false;
  return HEAD_PATTERNS.some((re) => re.test(line));
}

/**
 * 解析整篇文本。
 * 找不到任何章节标题时，整篇视作一章（不猜、不丢内容）。
 * @param {string} raw
 */
export function parseNovel(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) {
    return { chapters: [], charCount: 0, hash: hashText(''), title: '' };
  }

  const lines = text.split('\n');
  const heads = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line && isHeading(line)) heads.push(i);
  }

  if (heads.length === 0) {
    const chapter = { seq: 1, title: '全文', content: text, contentHash: hashText(text) };
    return { chapters: [chapter], charCount: text.length, hash: hashText(text), title: '全文' };
  }

  const chapters = [];
  for (let k = 0; k < heads.length; k += 1) {
    const start = heads[k];
    const end = k + 1 < heads.length ? heads[k + 1] : lines.length;
    const title = lines[start].trim().replace(/[ \t]+/g, ' ');
    const content = lines.slice(start + 1, end).join('\n').trim();
    if (!content) continue; // 只有标题没正文的，视为无效章节
    chapters.push({ title, content, contentHash: hashText(`${title}\n${content}`) });
  }

  // 第一个标题之前若有成段文字，单独作为「前言」，不并进第一章
  const preface = lines.slice(0, heads[0]).join('\n').trim();
  if (preface.length > 20) chapters.unshift({ title: '前言', content: preface, contentHash: hashText(preface) });

  chapters.forEach((chapter, index) => {
    chapter.seq = index + 1;
  });

  return {
    chapters,
    charCount: text.length,
    hash: hashText(text),
    title: chapters[0]?.title ?? '',
  };
}

/**
 * 剧本拼装格式：每章「标题 + 空行 + 正文」，章与章之间用 --- 分隔。
 * 导入、比对手工改动、重新切集都必须用同一个函数，否则指纹永远对不上。
 * @param {Array<{ title: string, content: string }>} chapters
 */
export function assembleScript(chapters) {
  return chapters.map((c) => `${c.title}\n\n${c.content}`).join('\n\n---\n\n');
}

/** 去掉「第一章」「Chapter 3」这类前缀，用来生成集标题 */
export function cleanChapterTitle(title) {
  return String(title ?? '')
    .replace(new RegExp(`^第\\s*[${NUM}]+\\s*[章回节卷]\\s*`), '')
    .replace(/^(chapter|CHAPTER|Chapter)\s*\d+\s*[:：.、]?\s*/, '')
    .replace(/^[-–—:：.、\s]+/, '')
    .trim();
}

/**
 * 按每集章节数分组。标题取组内第一章清理后的名字，为空则退回「第 N 集」。
 * @param {Array<{ seq: number, title: string, content: string }>} chapters
 * @param {number} perEpisode
 */
export function groupIntoEpisodes(chapters, perEpisode = 1) {
  const size = Math.max(1, Math.floor(Number(perEpisode) || 1));
  const groups = [];
  for (let i = 0; i < chapters.length; i += size) {
    const slice = chapters.slice(i, i + size);
    const seq = groups.length + 1;
    groups.push({
      seq,
      title: cleanChapterTitle(slice[0].title) || `第 ${seq} 集`,
      chapterFrom: slice[0].seq,
      chapterTo: slice[slice.length - 1].seq,
      chapters: slice,
    });
  }
  return groups;
}
