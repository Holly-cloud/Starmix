// 章节格式识别：把小说开头交给模型，由它判断用什么标题模板、第一个章节标题在第几行。
//
// 三条边界：
// 1. 这里只判断格式，不切章；切章仍是 novel.mjs 的纯函数，测试不需要模型。
// 2. 模型失败、没配模型、返回的格式在原文里对不上，一律报错——不再退回内置正则。
// 3. 正文只发前 4000 字，且带行号；行号与 novel.mjs 规范化后的换行完全一致。

import type { ChapterFormat } from '../contract';
import { chatJson } from '../../../../platform/render/llm';
import { renderPrompt, skillForTask } from '../../../../platform/render/skills';
import { headingRegexOf, isHeadingLine, normalizeNovelText } from './novel.mjs';

/** 只看开头这么多字：够判断一本书的写法，也不用把整本小说发给模型 */
const EXCERPT_CHARS = 4000;

/** 模型给的行号可能与实际差一两行，在附近找一找再决定 */
const LINE_TOLERANCE = 3;

/** 把开头若干行拼成「行号|内容」，模型直接引用这些行号，不自己重数 */
function numberedExcerpt(text: string): { excerpt: string; lineCount: number } {
  const lines = text.split('\n');
  const picked: string[] = [];
  let used = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (picked.length > 0 && used + lines[i].length > EXCERPT_CHARS) break;
    picked.push(`${i + 1}|${lines[i]}`);
    used += lines[i].length + 1;
  }
  return { excerpt: picked.join('\n'), lineCount: picked.length };
}

function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
}

/** 首章行号以模型判断为起点，允许前后几行的偏差，但必须真的命中标题 */
function locateFirstHeading(
  lines: string[],
  claimed: number,
  heading: RegExp | null,
  extras: string[],
): number {
  for (let offset = 0; offset <= LINE_TOLERANCE; offset += 1) {
    const candidates = offset === 0 ? [claimed] : [claimed - offset, claimed + offset];
    for (const candidate of candidates) {
      const index = candidate - 1;
      if (index >= 0 && index < lines.length && isHeadingLine(lines[index], heading, extras)) return index;
    }
  }
  return -1;
}

function normalizeFormat(raw: unknown, lines: string[]): ChapterFormat {
  if (!raw || typeof raw !== 'object') throw new Error('模型返回的不是章节格式');
  const data = raw as Record<string, unknown>;
  const note = typeof data.reason === 'string' ? data.reason.trim().slice(0, 200) : null;

  if (data.hasChapters === false) {
    return { template: null, firstChapterLine: 1, extraHeadings: [], note };
  }

  const template = typeof data.headingTemplate === 'string' ? data.headingTemplate.trim() : '';
  const heading = headingRegexOf(template);
  const extras = stringsOf(data.extraHeadings);
  if (!heading && extras.length === 0) {
    throw new Error(`模型给出的章节格式不可用：${template || '(空)'}`);
  }

  const claimed = Math.floor(Number(data.firstChapterLine)) || 1;
  const index = locateFirstHeading(lines, claimed, heading, extras);
  if (index < 0) throw new Error('模型判断的章节标题在原文里找不到，请重试');

  return {
    template: heading ? template : null,
    firstChapterLine: index + 1,
    extraHeadings: extras,
    note,
  };
}

/**
 * 自检专用：显式指定格式时跳过模型请求。
 * 只有 QA 脚本会设置这个变量；正常运行时它不存在。
 */
function qaFormatOverride(): ChapterFormat | null {
  const raw = process.env['STARMIX_QA_CHAPTER_FORMAT'];
  if (!raw) return null;
  const parsed = JSON.parse(raw) as Partial<ChapterFormat>;
  return {
    template: parsed.template ?? null,
    firstChapterLine: Math.max(1, Math.floor(Number(parsed.firstChapterLine)) || 1),
    extraHeadings: stringsOf(parsed.extraHeadings),
    note: '自检指定格式',
  };
}

/**
 * 判断整篇文本的章节格式。
 * 模型不可用、返回不合法、或判断结果在原文里对不上时会抛错，由界面显示。
 */
export async function detectChapterFormat(raw: string): Promise<ChapterFormat> {
  const override = qaFormatOverride();
  if (override) return override;

  const text = normalizeNovelText(raw);
  if (!text) return { template: null, firstChapterLine: 1, extraHeadings: [], note: null };

  const skill = skillForTask('chapter-detect');
  const { excerpt, lineCount } = numberedExcerpt(text);
  const user = renderPrompt(skill.prompt, { excerpt, lineCount });
  const data = await chatJson({
    task: 'chapter-detect',
    system: skill.system,
    user,
    temperature: 0,
    defaultMaxTokens: 400,
  });

  return normalizeFormat(data, text.split('\n'));
}
