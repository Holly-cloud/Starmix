// 小说解析：按模型判断出的章节格式把整篇文本切成章节，再按「每集章节数」分组成集。
// 这里只做纯文本处理，不碰数据库、不调用模型——格式判断在 chapter-detect.ts。
// 不再内置任何章节识别规则：格式不对就报错，由模型重新判断，不猜。

import { hashText } from '../../../../../db/lib/hash.mjs';

const NUM = '0-9０-９零〇一二三四五六七八九十百千万两';

/** 标题行长度上限：正文里以「第三章」开头的长句不应被当成章节标题 */
const MAX_HEADING_LENGTH = 40;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 把模型给的标题模板（如 第{n}章）编译成行首正则。
 * 模板不合法返回 null——调用方据此报错，不退回旧规则。
 * @param {string | null | undefined} template
 */
export function headingRegexOf(template) {
  const text = String(template ?? '').trim();
  if (!text || !text.includes('{n}') || text.length > 60) return null;
  const parts = text.split('{n}').map(escapeRegex);
  // 模板以词收尾时，后面必须是行尾、空白或分隔符——否则「第一集的剧情…」也会被当成标题。
  // 模板本身已以标点/空白收尾（如「{n}.」）就不再追加限制，否则会误伤「1.初见」。
  const tail = /[\s:：.．、,，\-—–）)】\]」』”"']$/.test(text)
    ? ''
    : "(?=$|\\s|[:：.．、,，\\-—–（(【\\[「『“\"'])";
  try {
    return new RegExp(`^\\s*${parts.join(`\\s*[${NUM}]+\\s*`)}${tail}`, 'i');
  } catch {
    return null;
  }
}

/** 去掉 Markdown ATX 标记后再识别章/集；普通场次和任意小标题不作为章节。 */
function headingText(line) {
  const text = line.trim();
  const markdown = /^#{1,6}[ \t]+(.*)$/.exec(text);
  return (markdown ? markdown[1].replace(/[ \t]+#+[ \t]*$/, '') : text).trim();
}

/** 统一换行与首尾空白；模型看到的行号也按这个结果数，两边必须一致。 */
export function normalizeNovelText(raw) {
  return String(raw ?? '').replace(/\r\n?/g, '\n').trim();
}

/**
 * 一行是否章节标题：先去掉 Markdown 标记，再按模板或无编号标题词判断。
 * @param {string} line
 * @param {RegExp | null} heading
 * @param {string[]} extraHeadings
 */
export function isHeadingLine(line, heading, extraHeadings = []) {
  const text = headingText(line);
  if (!text || text.length > MAX_HEADING_LENGTH) return false;
  if (heading && heading.test(text)) return true;
  return extraHeadings.some((word) => word && text.startsWith(word));
}

/**
 * 解析整篇文本。
 * 没有章节格式、或格式声明「这本书不切章」时，整篇视作一章（不丢内容）。
 * @param {string} raw
 * @param {{ template: string | null, firstChapterLine: number, extraHeadings: string[] }} format
 */
export function parseNovel(raw, format) {
  const text = normalizeNovelText(raw);
  if (!text) {
    return { chapters: [], charCount: 0, hash: hashText(''), title: '' };
  }
  if (!format) throw new Error('缺少章节格式');

  const template = format?.template ? String(format.template).trim() : null;
  const extras = Array.isArray(format?.extraHeadings)
    ? format.extraHeadings.map((word) => String(word).trim()).filter(Boolean)
    : [];
  const heading = template ? headingRegexOf(template) : null;
  if (template && !heading) throw new Error(`章节格式不合法：${template}`);

  if (!heading && extras.length === 0) {
    const chapter = { seq: 1, title: '全文', content: text, contentHash: hashText(text) };
    return { chapters: [chapter], charCount: text.length, hash: hashText(text), title: '全文' };
  }

  const lines = text.split('\n');
  // 模型给的首章行号之前的行算引言/书名，不参与选标题，避免前言里的引用被误切
  const firstLine = Math.max(0, (Math.floor(Number(format?.firstChapterLine)) || 1) - 1);
  const heads = [];
  let fence = null;
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i].trim();
    // Markdown 示例代码里的「# 第一集」不是真正的分集标题。
    const marker = /^(`{3,}|~{3,})(.*)$/.exec(rawLine);
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) { fence = { char: marker[1][0], length: marker[1].length }; continue; }
    if (i < firstLine) continue;
    if (isHeadingLine(rawLine, heading, extras)) heads.push(i);
  }

  if (heads.length === 0) {
    const chapter = { seq: 1, title: '全文', content: text, contentHash: hashText(text) };
    return { chapters: [chapter], charCount: text.length, hash: hashText(text), title: '全文' };
  }

  const chapters = [];
  for (let k = 0; k < heads.length; k += 1) {
    const start = heads[k];
    const end = k + 1 < heads.length ? heads[k + 1] : lines.length;
    const title = headingText(lines[start]).replace(/[ \t]+/g, ' ');
    const content = lines.slice(start + 1, end).join('\n').trim();
    if (!content) continue; // 只有标题没正文的，视为无效章节
    chapters.push({ title, content, contentHash: hashText(`${title}\n${content}`) });
  }

  if (chapters.length === 0) {
    return { chapters: [], charCount: text.length, hash: hashText(text), title: '' };
  }

  // 第一个标题之前若有成段文字，单独作为「前言」，不并进第一章。
  // 首行若是独立的 Markdown 书名标题，它是文档元数据，不算前言内容。
  const leading = lines.slice(0, heads[0]);
  const firstContent = leading.findIndex((line) => line.trim());
  if (firstContent >= 0 && /^#{1,6}[ \t]+/.test(leading[firstContent].trim())) leading.splice(firstContent, 1);
  const preface = leading.join('\n').trim();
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

/** 去掉「第一章」「第一集」「Chapter 3」这类前缀，用来生成集标题 */
export function cleanChapterTitle(title) {
  return headingText(String(title ?? ''))
    .replace(new RegExp(`^第\\s*[${NUM}]+\\s*[章回节卷集]\\s*`), '')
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
