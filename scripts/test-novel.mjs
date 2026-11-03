// 章节解析的单元测试。纯文本逻辑，不依赖 Electron 与数据库。
// 用法：node scripts/test-novel.mjs

import { parseNovel, assembleScript, groupIntoEpisodes, cleanChapterTitle } from '../src/shared/novel.mjs';

let pass = 0;
const failures = [];
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}\n         ${error.message}`);
  }
};
const eq = (actual, expected, message) => {
  if (actual !== expected) throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const SAMPLE = `雨夜

第一章 雨夜来客

雨下了一整夜。林深把风衣领子立起来，站在旧仓库的铁门前。
他抬手看表，指针停在二十三点四十七分。

第二章 货架之间

仓库里堆着废弃的木箱，传送带锈成了暗褐色。
林深推门进去，手电的光扫过一排排货架。

第三章 照片

地面积水里浮着一张照片。林深弯腰把它拾起来。
照片上的人是他自己。
`;

console.log('\n[1] 章节切分');
check('识别三个章节标题', () => {
  const parsed = parseNovel(SAMPLE);
  eq(parsed.chapters.length, 3, '章节数');
  eq(parsed.chapters.map((c) => c.title).join('|'), '第一章 雨夜来客|第二章 货架之间|第三章 照片', '标题');
  eq(parsed.chapters.map((c) => c.seq).join(','), '1,2,3', '序号');
});

check('正文不串章（下一章标题不会混进上一章）', () => {
  const parsed = parseNovel(SAMPLE);
  assert(!parsed.chapters[0].content.includes('第二章'), '第一章不应包含第二章标题');
  assert(parsed.chapters[1].content.includes('传送带'), '第二章应包含自身正文');
  eq(parsed.chapters[2].content.split('\n').length, 2, '第三章应为两行');
});

check('每章都带内容指纹', () => {
  const parsed = parseNovel(SAMPLE);
  for (const chapter of parsed.chapters) {
    assert(/^sha256-[0-9a-f]{16}$/.test(chapter.contentHash), `指纹格式不对：${chapter.contentHash}`);
  }
});

check('CRLF 与 LF 解析结果一致', () => {
  const a = parseNovel(SAMPLE);
  const b = parseNovel(SAMPLE.replace(/\n/g, '\r\n'));
  eq(b.chapters.length, a.chapters.length, '章节数');
  eq(b.chapters[0].contentHash, a.chapters[0].contentHash, '首章指纹');
});

console.log('\n[2] 边界情况');
check('没有章节标题时整篇算一章，不丢内容', () => {
  const text = '这是一段没有标题的小说正文。\n它有两行。';
  const parsed = parseNovel(text);
  eq(parsed.chapters.length, 1, '章节数');
  eq(parsed.chapters[0].title, '全文', '标题');
  eq(parsed.chapters[0].content, text, '内容');
});

check('正文里以「第三章」开头的长句不被当成标题', () => {
  const longLine = '第三章的内容他早就忘干净了，只记得那天雨很大，铁门上的漆一片片往下掉，露出底下暗红的锈迹。';
  assert(longLine.length > 40, '测试样句应当超过 40 字');
  const parsed = parseNovel(`第一章 开始\n\n正文。\n${longLine}\n`);
  eq(parsed.chapters.length, 1, '不应被误切');
  assert(parsed.chapters[0].content.includes('露出底下暗红的锈迹'), '长句应留在正文里');
});

check('空文本返回零章', () => {
  eq(parseNovel('   ').chapters.length, 0, '章节数');
});

check('只有标题没有正文的章节被跳过', () => {
  const parsed = parseNovel('第一章 空章\n\n第二章 有内容\n\n正文在这里。');
  eq(parsed.chapters.length, 1, '章节数');
  eq(parsed.chapters[0].title, '第二章 有内容', '标题');
});

console.log('\n[3] 拼装与分集');
check('拼装格式固定（标题 + 空行 + 正文，章间 ---）', () => {
  const parsed = parseNovel(SAMPLE);
  const script = assembleScript(parsed.chapters);
  assert(script.startsWith('第一章 雨夜来客\n\n雨下了一整夜'), '开头格式');
  assert(script.includes('\n\n---\n\n第二章 货架之间'), '章间分隔');
});

check('每集 1 章 → 3 集', () => {
  const groups = groupIntoEpisodes(parseNovel(SAMPLE).chapters, 1);
  eq(groups.length, 3, '集数');
  eq(groups[0].chapterFrom, 1, '首集起始章');
  eq(groups[2].chapterTo, 3, '末集结束章');
});

check('每集 2 章 → 2 集，范围为 1-2 / 3-3', () => {
  const groups = groupIntoEpisodes(parseNovel(SAMPLE).chapters, 2);
  eq(groups.length, 2, '集数');
  eq(`${groups[0].chapterFrom}-${groups[0].chapterTo}`, '1-2', '第一集范围');
  eq(`${groups[1].chapterFrom}-${groups[1].chapterTo}`, '3-3', '第二集范围');
  eq(groups[1].chapters.length, 1, '第二集章数');
});

check('集标题去掉「第X章」前缀', () => {
  eq(cleanChapterTitle('第一章 雨夜来客'), '雨夜来客', '中文序号');
  eq(cleanChapterTitle('第12章：归来'), '归来', '阿拉伯数字与冒号');
  eq(cleanChapterTitle('Chapter 3 - Dawn'), 'Dawn', '英文序号');
});

check('集标题为空时退回「第 N 集」', () => {
  const groups = groupIntoEpisodes([{ seq: 1, title: '第一章', content: 'x' }], 1);
  eq(groups[0].title, '第 1 集', '兜底标题');
});

const total = pass + failures.length;
console.log(`\n${'='.repeat(40)}`);
console.log(`通过 ${pass}/${total}`);
if (failures.length) console.log('失败：' + failures.join('、'));
process.exit(failures.length ? 1 : 0);
