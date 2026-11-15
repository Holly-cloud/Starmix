// 参考图形象描述的文本规整：模型爱加前缀、包引号、写超。
// 用法：node scripts/test/test-asset-brief-core.mjs

import { BRIEF_MAX_CHARS, tidyBrief } from '../../src/features/asset/main/asset-brief-core.mjs';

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
const assert = (value, message) => {
  if (!value) throw new Error(message);
};

check('去掉模型爱加的前缀', () => {
  eq(tidyBrief('形象描述：一名穿深色长风衣的少年，短发。'), '一名穿深色长风衣的少年，短发。', '前缀应被削掉');
  eq(tidyBrief('视觉描述: 锈蚀铁门，铁栏挂着雨水'), '锈蚀铁门，铁栏挂着雨水', '半角冒号同样处理');
});

check('去掉整体包裹的引号', () => {
  eq(tidyBrief('「深色长风衣，立领」'), '深色长风衣，立领', '中文引号');
  eq(tidyBrief('"深色长风衣"'), '深色长风衣', '英文引号');
});

check('空白折叠成单空格并去首尾', () => {
  eq(tidyBrief('  深色   长风衣\n立领  '), '深色 长风衣 立领', '换行与多空格合成一个');
});

check('超过上限按字截断（不是按码元）', () => {
  const long = '衣'.repeat(BRIEF_MAX_CHARS + 20);
  eq(Array.from(tidyBrief(long)).length, BRIEF_MAX_CHARS, '应截到上限');
  const emoji = '🎏'.repeat(BRIEF_MAX_CHARS + 5);
  eq(Array.from(tidyBrief(emoji)).length, BRIEF_MAX_CHARS, '表情也算一个字，不能截出半个');
});

check('空值与非字符串不抛错', () => {
  eq(tidyBrief(''), '', '空串');
  eq(tidyBrief(null), '', 'null');
  eq(tidyBrief(undefined), '', 'undefined');
});

check('保留正文里的标点，不动句子结构', () => {
  assert(tidyBrief('少年，约十二岁；短打束袖。').includes('；'), '分号要留着');
});

const total = pass + failures.length;
console.log(`\n${pass} 项通过，${failures.length} 项失败（共 ${total} 项）`);
if (failures.length) process.exitCode = 1;
