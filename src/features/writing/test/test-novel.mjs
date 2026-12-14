// 章节解析的单元测试。纯文本逻辑，不依赖 Electron、数据库与模型。
// 用法：node src/features/writing/test/test-novel.mjs
//
// 章节格式现在由模型判断（见 chapter-detect.ts），这里直接传入格式，
// 只验证「给定格式之后怎么切」这一层。

import {
  parseNovel,
  assembleScript,
  groupIntoEpisodes,
  cleanChapterTitle,
  headingRegexOf,
} from '../../../../src/features/writing/screenplay/main/novel.mjs';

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

const ZHANG = { template: '第{n}章', firstChapterLine: 1, extraHeadings: [] };
const JI = { template: '第{n}集', firstChapterLine: 1, extraHeadings: [] };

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
  const parsed = parseNovel(SAMPLE, ZHANG);
  eq(parsed.chapters.length, 3, '章节数');
  eq(parsed.chapters.map((c) => c.title).join('|'), '第一章 雨夜来客|第二章 货架之间|第三章 照片', '标题');
  eq(parsed.chapters.map((c) => c.seq).join(','), '1,2,3', '序号');
});

check('正文不串章（下一章标题不会混进上一章）', () => {
  const parsed = parseNovel(SAMPLE, ZHANG);
  assert(!parsed.chapters[0].content.includes('第二章'), '第一章不应包含第二章标题');
  assert(parsed.chapters[1].content.includes('传送带'), '第二章应包含自身正文');
  eq(parsed.chapters[2].content.split('\n').length, 2, '第三章应为两行');
});

check('每章都带内容指纹', () => {
  const parsed = parseNovel(SAMPLE, ZHANG);
  for (const chapter of parsed.chapters) {
    assert(/^sha256-[0-9a-f]{16}$/.test(chapter.contentHash), `指纹格式不对：${chapter.contentHash}`);
  }
});

check('CRLF 与 LF 解析结果一致', () => {
  const a = parseNovel(SAMPLE, ZHANG);
  const b = parseNovel(SAMPLE.replace(/\n/g, '\r\n'), ZHANG);
  eq(b.chapters.length, a.chapters.length, '章节数');
  eq(b.chapters[0].contentHash, a.chapters[0].contentHash, '首章指纹');
});

console.log('\n[2] 边界情况');
check('没有章节标题时整篇算一章，不丢内容', () => {
  const text = '这是一段没有标题的小说正文。\n它有两行。';
  const parsed = parseNovel(text, { template: null, firstChapterLine: 1, extraHeadings: [] });
  eq(parsed.chapters.length, 1, '章节数');
  eq(parsed.chapters[0].title, '全文', '标题');
  eq(parsed.chapters[0].content, text, '内容');
});

check('正文里以「第三章」开头的长句不被当成标题', () => {
  const longLine = '第三章的内容他早就忘干净了，只记得那天雨很大，铁门上的漆一片片往下掉，露出底下暗红的锈迹。';
  assert(longLine.length > 40, '测试样句应当超过 40 字');
  const parsed = parseNovel(`第一章 开始\n\n正文。\n${longLine}\n`, ZHANG);
  eq(parsed.chapters.length, 1, '不应被误切');
  assert(parsed.chapters[0].content.includes('露出底下暗红的锈迹'), '长句应留在正文里');
});

check('空文本返回零章', () => {
  eq(parseNovel('   ', ZHANG).chapters.length, 0, '章节数');
});

check('只有标题没有正文的章节被跳过', () => {
  const parsed = parseNovel('第一章 空章\n\n第二章 有内容\n\n正文在这里。', ZHANG);
  eq(parsed.chapters.length, 1, '章节数');
  eq(parsed.chapters[0].title, '第二章 有内容', '标题');
});

check('缺少章节格式直接报错，不退回旧规则', () => {
  let threw = false;
  try {
    parseNovel(SAMPLE);
  } catch {
    threw = true;
  }
  assert(threw, '未传格式时应报错');
});

console.log('\n[3] 拼装与分集');
check('拼装格式固定（标题 + 空行 + 正文，章间 ---）', () => {
  const parsed = parseNovel(SAMPLE, ZHANG);
  const script = assembleScript(parsed.chapters);
  assert(script.startsWith('第一章 雨夜来客\n\n雨下了一整夜'), '开头格式');
  assert(script.includes('\n\n---\n\n第二章 货架之间'), '章间分隔');
});

check('每集 1 章 → 3 集', () => {
  const groups = groupIntoEpisodes(parseNovel(SAMPLE, ZHANG).chapters, 1);
  eq(groups.length, 3, '集数');
  eq(groups[0].chapterFrom, 1, '首集起始章');
  eq(groups[2].chapterTo, 3, '末集结束章');
});

check('每集 2 章 → 2 集，范围为 1-2 / 3-3', () => {
  const groups = groupIntoEpisodes(parseNovel(SAMPLE, ZHANG).chapters, 2);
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

console.log('\n[4] 模板、行号与无编号标题');
check('模板支持中文、阿拉伯与全角序号', () => {
  const parsed = parseNovel('第一集\n\n开篇。\n\n第 2 集：夜访\n\n中段。\n\n第３集 归来\n\n收尾。', JI);
  eq(parsed.chapters.length, 3, '分集数');
  eq(parsed.chapters[1].title, '第 2 集：夜访', '保留原标题');
  eq(parsed.chapters[2].content, '收尾。', '末集正文');
});

check('模板只认标题开头，正文里的同款字眼不切章', () => {
  const regex = headingRegexOf('第{n}章');
  assert(regex.test('第十二章 归来'), '应命中中文章号');
  assert(regex.test('第 12 章：归来'), '应命中带空格的章号');
  assert(!regex.test('他说第十二章写得很乱'), '不应命中句子中间');
  assert(!headingRegexOf('没有占位符'), '缺 {n} 的模板应拒绝');
  assert(!headingRegexOf(''), '空模板应拒绝');
});

check('首章行号之前的同款标题不参与切分', () => {
  const raw = '第二章 预告\n\n第一章 正文\n\n内容。';
  const parsed = parseNovel(raw, { template: '第{n}章', firstChapterLine: 3, extraHeadings: [] });
  eq(parsed.chapters.length, 1, '只切首章那一行');
  eq(parsed.chapters[0].title, '第一章 正文', '标题');
});

check('无编号标题按 extraHeadings 切分', () => {
  const raw = '## 序章\n\n开始。\n\n## Chapter 1: Dawn\n\n正文。\n\n## 番外 归来\n\n结束。';
  const parsed = parseNovel(raw, { template: 'Chapter {n}', firstChapterLine: 1, extraHeadings: ['序章', '番外'] });
  eq(parsed.chapters.length, 3, '章节数');
  eq(parsed.chapters[1].title, 'Chapter 1: Dawn', '英文标题');
});

check('20 集 Markdown 剧本按集识别，书名与场次不增加集数', () => {
  const contents = Array.from({ length: 20 }, (_, i) => `${i + 1}\\-1 场：大厅 \\- 内 \\- 日\n\n人：主角\n\n△ 第${i + 1}集独立动作。\n\n主角：“本集台词。”\n\n## ${i + 1}-2 场：院落\n\n△ 第二场动作。`);
  const raw = '# 一部足够长的完整书名不应被识别为前言也不应额外切出一集\n\n' + contents.map((body, i) => `# 第${i + 1}集\n\n${body}`).join('\n\n');
  const parsed = parseNovel(raw, { template: '第{n}集', firstChapterLine: 3, extraHeadings: [] });
  eq(parsed.chapters.length, 20, '20 个分集标题');
  for (const [i, chapter] of parsed.chapters.entries()) {
    eq(chapter.seq, i + 1, '序号');
    eq(chapter.title, `第${i + 1}集`, '标题不含 Markdown 标记');
    eq(chapter.content, contents[i], '各集正文逐字保留且无串集');
  }
  eq(groupIntoEpisodes(parsed.chapters, 1).length, 20, '每集1章');
  const paired = groupIntoEpisodes(parsed.chapters, 2);
  eq(paired.length, 10, '每集2章');
  eq(`${paired[9].chapterFrom}-${paired[9].chapterTo}`, '19-20', '最后一组来源范围');
});

check('支持 1–6 级 Markdown 标题及可选闭合井号', () => {
  const raw = Array.from({ length: 6 }, (_, i) => `${'#'.repeat(i + 1)} 第${i + 1}章 标题${i + 1} ###\n\n正文${i + 1}。`).join('\n\n');
  const parsed = parseNovel(raw, ZHANG);
  eq(parsed.chapters.length, 6, '标题层级');
  eq(parsed.chapters[5].title, '第6章 标题6', '清理 ATX 标记');
});

check('普通 Markdown 小标题、场次和短句不误当分集标题', () => {
  const body = '## 1-1 场：卧室\n\n第一集的剧情他还记得。\n\n### 人物说明\n\n台词：“第二集才会发生。”';
  const parsed = parseNovel(`# 第一集\n\n${body}\n\n# 第二集\n\n结束。`, JI);
  eq(parsed.chapters.length, 2, '只按分集切分');
  eq(parsed.chapters[0].content, body, '场次、小标题和叙述完整保留');
});

check('反引号及波浪线代码块中的示例标题不参与切分', () => {
  const body = '正文。\n\n````markdown\n# 第99集\n```\n代码正文\n````\n\n~~~\n第二十章 示例\n~~~';
  const parsed = parseNovel(`# 第一集\n\n${body}\n\n# 第二集\n\n继续。`, JI);
  eq(parsed.chapters.length, 2, '忽略代码块里的标题');
  eq(parsed.chapters[0].content, body, '代码块内容仍保留');
});

check('Markdown 正规化后仍拒绝正文式长标题', () => {
  const body = '第三章的内容他早就忘干净了，只记得那天雨很大，铁门上的漆一片片往下掉，露出底下暗红的锈迹。';
  const parsed = parseNovel(`# 第一集\n\n正文。\n\n## ${body}`, JI);
  eq(parsed.chapters.length, 1, '不误切长句');
  assert(parsed.chapters[0].content.includes(body), '长句留在正文');
});

check('仅有书名且无分集标题时仍按全文保留', () => {
  const text = '# 书名\n\n正文中没有章节标题。\n\n## 地点\n\n继续叙述。';
  const parsed = parseNovel(text, { template: null, firstChapterLine: 1, extraHeadings: [] });
  eq(parsed.chapters.length, 1, '全文1章');
  eq(parsed.chapters[0].content, text, '不删除书名或正文');
});

check('书名之后的成段前言仍保留，书名本身不混入前言', () => {
  const preface = '这是一段真正的前言，介绍故事发生之前的往事，需要独立保留而不能被当作书名删除。';
  const parsed = parseNovel(`# 书名\n\n${preface}\n\n# 第一章\n\n正文。`, { template: '第{n}章', firstChapterLine: 5, extraHeadings: [] });
  eq(parsed.chapters.length, 2, '前言加正文');
  eq(parsed.chapters[0].title, '前言', '前言标题');
  eq(parsed.chapters[0].content, preface, '前言完整');
});

check('Markdown 剧本在 BOM、CRLF 与 LF 下的章节和指纹一致', () => {
  const text = '# 书名\n\n# 第一集\n\n正文。\n\n# 第二集\n\n后续。';
  const format = { template: '第{n}集', firstChapterLine: 3, extraHeadings: [] };
  const a = parseNovel(text, format);
  const b = parseNovel('\uFEFF' + text.replace(/\n/g, '\r\n'), format);
  eq(JSON.stringify(a.chapters), JSON.stringify(b.chapters), '章节和指纹一致');
});

check('分集标题清理与无副标题时的分组兜底正确', () => {
  eq(cleanChapterTitle('# 第十二集：归来 ###'), '归来', '中文分集标题');
  eq(cleanChapterTitle('## Chapter 3 - Dawn'), 'Dawn', 'Markdown 英文标题');
  const groups = groupIntoEpisodes(parseNovel('# 第一集\n\n正文。\n\n# 第二集\n\n继续。', JI).chapters, 1);
  eq(groups[0].title, '第 1 集', '第一集兜底');
  eq(groups[1].title, '第 2 集', '第二集兜底');
});

const total = pass + failures.length;
console.log(`\n${'='.repeat(40)}`);
console.log(`通过 ${pass}/${total}`);
if (failures.length) console.log('失败：' + failures.join('、'));
process.exit(failures.length ? 1 : 0);
