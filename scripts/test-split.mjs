// 自动拆分算法的单元测试。纯文本逻辑，不依赖 Electron 与数据库。
// 用法：node scripts/test-split.mjs

import {
  splitScript,
  splitScreenplay,
  parseScreenplay,
  parseDialogueLine,
  recommendSegments,
  capacityOf,
  fitDurations,
  toMillis,
  expectedShots,
  composeSplitSystem,
  normalizeCast,
  mergeMissing,
  MAX_CAST_PER_SHOT,
  MAX_MISSING_PER_SEGMENT,
} from '../src/shared/split.mjs';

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

const SAMPLE = `第一章 雨夜来客

雨下了一整夜。林深把风衣领子立起来，站在旧仓库的铁门前。
他抬手看表，指针停在二十三点四十七分。

---

第二章 货架之间

仓库里堆着废弃的木箱，传送带锈成了暗褐色。
林深推门进去，手电的光扫过一排排货架。

---

第三章 照片

地面积水里浮着一张照片。林深弯腰把它拾起来。
照片上的人是他自己，穿的是同一件风衣。
`;

/** 去掉空白后的字符数：用来检查「切块不丢字」 */
const chars = (text) => text.replace(/\s+/g, '').length;

console.log('\n[1] 切块');
const plan = splitScript(SAMPLE, 15);
check('短剧本切成多块', () => assert(plan.blocks.length >= 2, `只切出 ${plan.blocks.length} 块`));
check('块序号从 1 连续', () => {
  eq(plan.blocks.map((b) => b.index).join(','), plan.blocks.map((_, i) => i + 1).join(','), '序号');
});
check('不丢字（分隔线除外）', () => {
  const source = SAMPLE.replace(/^-{3,}$/gm, '');
  const joined = plan.blocks.map((b) => b.text).join('');
  eq(chars(joined), chars(source), '切块前后字数');
});
check('每块都以句末标点或换行收尾', () => {
  for (const block of plan.blocks.slice(0, -1)) {
    assert(/[。！？!?…；;”」』]$/.test(block.text.trim()) || block.text.includes('\n'), `块 ${block.index} 结尾是「${block.text.slice(-6)}」`);
  }
});
check('章标题跟着正文，不单独成块', () => {
  for (const block of plan.blocks) {
    const lines = block.text.split('\n').filter(Boolean);
    assert(lines.length > 1 || !/^第.+章/.test(lines[0] ?? ''), `块 ${block.index} 只有标题`);
  }
});

console.log('\n[2] 段数由段长决定');
const long = Array.from({ length: 40 }, (_, i) => `第${i}句：雨落在铁皮上，声音一下比一下重。`).join('\n');
const p15 = splitScript(long, 15);
const p30 = splitScript(long, 30);
check('段长越长，块数越少', () => assert(p30.blocks.length < p15.blocks.length, `15 秒 ${p15.blocks.length} 块，30 秒 ${p30.blocks.length} 块`));
check('块长接近段长', () => {
  const target = 30_000;
  for (const block of p30.blocks) {
    assert(block.estimateMs >= target * 0.6 && block.estimateMs <= target * 1.6, `块 ${block.index} 估算 ${block.estimateMs}ms`);
  }
});

console.log('\n[3] 边界情况');
check('空文本切出 0 块', () => eq(splitScript('   \n\n---\n', 30).blocks.length, 0, '块数'));
check('单句不炸', () => eq(splitScript('只有一句话。', 30).blocks.length, 1, '块数'));
check('超长句会被逗号切开', () => {
  const one = `${'风从窗缝里挤进来，'.repeat(30)}他终于抬起头。`;
  const blocks = splitScript(one, 15).blocks;
  assert(blocks.length >= 2, `只切出 ${blocks.length} 块`);
  for (const block of blocks) {
    assert(chars(block.text) <= 90, `块 ${block.index} 有 ${chars(block.text)} 字`);
  }
});
check('标题结尾不丢', () => {
  const blocks = splitScript('正文一句话。\n\n第二章 尾部标题', 30).blocks;
  assert(blocks[0].text.includes('第二章 尾部标题'), '标题没进任何块');
});

console.log('\n[4] 时长修正');
check('镜数匹配时总能修到整段长', () => {
  for (const target of [15, 20, 30]) {
    const shots = expectedShots(target);
    for (let round = 0; round < 200; round += 1) {
      const values = Array.from({ length: shots }, () => 1000 + Math.floor(Math.random() * 5000));
      const fitted = fitDurations(values, target);
      assert(fitted, `${target} 秒 ${shots} 镜修正失败：${values.join(',')}`);
      eq(fitted.reduce((a, b) => a + b, 0), target * 1000, `${target} 秒总和`);
      for (const ms of fitted) assert(ms >= 2000 && ms <= 4000 && ms % 500 === 0, `非法时长 ${ms}`);
    }
  }
});
check('镜数不匹配时返回 null', () => {
  eq(fitDurations([3000, 3000, 3000], 30), null, '3 镜塞 30 秒');
  eq(fitDurations([], 30), null, '空数组');
});
check('步进对齐到 0.5 秒', () => {
  const fitted = fitDurations([2870, 3120, 2960, 3050, 3000], 15);
  assert(fitted, '修正失败');
  for (const ms of fitted) eq(ms % 500, 0, `未对齐 ${ms}`);
});

console.log('\n[5] 时长解析');
check('数字按毫秒，小于等于 10 按秒', () => {
  eq(toMillis(3000), 3000, '3000');
  eq(toMillis(3), 3000, '3');
});
check('字符串带单位', () => {
  eq(toMillis('2.5s'), 2500, '2.5s');
  eq(toMillis('3000ms'), 3000, '3000ms');
  eq(toMillis('4 秒'), 4000, '4 秒');
  eq(toMillis('中景'), null, '非数字');
});

console.log('\n[6] 剧本稿');

const SCREENPLAY = `【场景1】云端 · 剑上 · 日 · 外｜对应原文第 2–4 段

△ 一柄飞剑破云而行，云层被撕成两道白浪。
△ 陆景行立在剑首，衣摆被风扯得笔直。

陆景行：这就是御剑？我竟然真的站在一把剑上，脚下什么都没有。

【场景2】上塘村 · 老猎户家 · 夜 · 内｜对应原文第 5–9 段

△ 少年躺在土炕上睁眼，盯着漏风的房梁。
陆景行OS：上一世，我把仇人一家送进了地狱。
陆景行：大牛，我得去剑宗。※改写
沈寒舟：我看错你了，连句告别都没有。※改写

【场景3】山道 · 日 · 外

△ 两人一前一后走着，谁也不说话。
旁白：故事从这里开始。
`;

// 第一场特别重、后面七场各一句：按「离等分点最近」找切点时，
// 前几个目标都会落在同一个场界上，旧实现会少切（推荐 6 段只切出 2 段）。
const UNEVEN_SCREENPLAY = Array.from({ length: 8 }, (_, index) => {
  const n = index + 1;
  const lines = [`【场景${n}】地点${n} · 日 · 内｜对应原文第 ${n} 段`, `△ 第 ${n} 场动作。`];
  const talk = n === 1 ? 45 : 1;
  for (let k = 1; k <= talk; k += 1) lines.push(`角色${n}：这是第 ${n} 场的第 ${k} 句台词。`);
  return lines.join('\n');
}).join('\n\n');

check('场景头按【场景N】切分', () => {
  eq(parseScreenplay(SCREENPLAY).stats.scenes, 3, '场数');
});
check('台词行识别：角色 / OS / 多人', () => {
  eq(parseDialogueLine('陆景行：走吧。').chars, 2, '普通台词');
  eq(parseDialogueLine('陆景行OS：我不走。').chars, 3, 'OS');
  eq(parseDialogueLine('甲、乙（齐声）：什么忙？').chars, 3, '多人同句');
});
check('字段名与动作行不算台词', () => {
  eq(parseDialogueLine('人物：陆景行'), null, '人物字段');
  eq(parseDialogueLine('△ 陆景行：转身就走。'), null, '动作行');
  eq(parseDialogueLine('【场景1】云端 · 日 · 外'), null, '场景头');
});
check('※ 标记不占字数', () => {
  const line = parseDialogueLine('陆景行：大牛，我得去剑宗。※改写');
  eq(line.mark, 'rewritten', '标记');
  eq(line.text, '大牛，我得去剑宗。', '去掉标记');
  eq(line.chars, 7, '字数');
});
check('台词来源统计（只有保留 / 改写 / 新增）', () => {
  const stats = parseScreenplay(SCREENPLAY).stats;
  eq(stats.marks.kept, 2, '保留（原话一句 + OS 一句）');
  eq(stats.marks.rewritten, 2, '改写');
  eq(stats.marks.added, 0, '新增');
  assert(!('split' in stats.marks), '统计里不应再有 split 一栏');
});
check('超 16 字的句子被计数', () => {
  const stats = parseScreenplay(SCREENPLAY).stats;
  eq(stats.longLines, 1, '超长句数（只有 23 字那句超 16）');
  eq(stats.longestLineChars, 23, '最长一句');
});
check('段数按台词容量推荐', () => {
  eq(capacityOf(30), 110, '30 秒容量');
  eq(recommendSegments(0, 30), 1, '无台词至少 1 段');
  eq(recommendSegments(110, 30), 1, '刚好装下');
  eq(recommendSegments(111, 30), 2, '超一字就两段');
  eq(recommendSegments(550, 30), 5, '550 字 → 5 段');
  eq(recommendSegments(550, 15), 10, '同样台词，15 秒要 10 段');
});
check('按场景切块，不切开整场', () => {
  const plan = splitScreenplay(SCREENPLAY, 30, 3);
  eq(plan.blocks.length, 3, '块数');
  assert(plan.blocks[0].text.startsWith('【场景1】'), `第一块应以场景1开头，实际是「${plan.blocks[0].text.slice(0, 12)}」`);
});
check('场次少于段数时拆大场', () => {
  const plan = splitScreenplay(SCREENPLAY, 30, 5);
  eq(plan.blocks.length, 5, '块数');
});
check('指定段数优先于推荐值', () => {
  const plan = splitScreenplay(SCREENPLAY, 30, 2);
  eq(plan.blocks.length, 2, '块数');
});
check('推荐几段就切几段（头场再重也不少吃）', () => {
  const rec = recommendSegments(parseScreenplay(UNEVEN_SCREENPLAY).stats.dialogueChars, 30);
  eq(rec, 6, '样本推荐段数');
  eq(splitScreenplay(UNEVEN_SCREENPLAY, 30, rec).blocks.length, 6, '按推荐值切');
  eq(splitScreenplay(UNEVEN_SCREENPLAY, 30).blocks.length, 6, '不传段数也按推荐值');
});
check('旧稿里的 ※切分 按改写计（兼容，不读错历史稿）', () => {
  const line = parseDialogueLine('沈寒舟：我知道你舍不得走。※切分');
  eq(line.mark, 'rewritten', '标记归到改写');
  eq(line.text, '我知道你舍不得走。', '去掉标记');
});
check('改写样本每句都在 16 字以内', () => {
  const lines = [
    '陆景行：大牛，是我错怪你了。',
    '陆景行：原来你也是正人君子。',
    '沈寒舟：那是剑宗和妖族默认的磨刀石。',
    '沈寒舟：对手是被污染的妖兽，不是妖族。',
    '沈寒舟：主战场在西北荒原。',
  ];
  for (const line of lines) {
    const parsed = parseDialogueLine(line);
    assert(parsed !== null && parsed.chars <= 16, `${line} 超过 16 字或没识别成台词`);
  }
});

check('手写系统提示词：没写时原样返回', () => {
  const base = '你是短剧分镜师。只输出 JSON 对象，不要解释。';
  eq(composeSplitSystem(base, ''), base, '空字符串');
  eq(composeSplitSystem(base, null), base, 'null');
  eq(composeSplitSystem(base, '   \n  '), base, '只有空白');
});

check('手写系统提示词：写了自己排在身份与所有规则之前', () => {
  const base = '你是短剧分镜师。只输出 JSON 对象，不要解释。';
  const extra = '所有镜头都用固定机位，不要推拉。\n每段最后留一个空镜。';
  const system = composeSplitSystem(base, extra);
  assert(system.startsWith('【用户追加的要求'), '第一行应是优先级标记');
  assert(system.includes(extra), '用户的换行与用词要原样保留');
  assert(system.indexOf(extra) < system.indexOf(base), '手写内容必须排在身份之前');
  assert(system.indexOf('最高优先级') < system.indexOf(extra), '优先级说明要在手写内容之前');
});

console.log('\n[9] 镜头资产名单（COCO-34）');

check('cast 只保留资产库里真实存在的名字', () => {
  const allowed = ['林深', '旧仓库', '手电'];
  const { cast, unknown } = normalizeCast(['林深', '旧仓库', '手电'], allowed);
  eq(cast.length, 3, '三个都能对上');
  eq(unknown.length, 0, '没有对不上的');
  eq(cast.join(','), '林深,旧仓库,手电', '顺序照模型给的');
});

check('写错名字进不了 cast，改记到 unknown', () => {
  const { cast, unknown } = normalizeCast(['林深', '男主', '林深老师'], ['林深']);
  eq(cast.join(','), '林深', '只有原名能进');
  eq(unknown.join(','), '男主,林深老师', '错名单独记，不静默丢掉');
});

check('去重、去空白、丢掉非字符串', () => {
  const { cast } = normalizeCast(['林深', ' 林深 ', 42, null, '旧仓库'], ['林深', '旧仓库']);
  eq(cast.join(','), '林深,旧仓库', '同一个名字只留一个');
});

check('单镜资产有上限，不把整份资产清单塞进一镜', () => {
  const many = Array.from({ length: 20 }, (_, index) => `资产${index}`);
  const { cast } = normalizeCast(many, many);
  eq(cast.length, MAX_CAST_PER_SHOT, '按上限截断');
});

check('没有资产库时 cast 一律为空，不会凭空放行', () => {
  const { cast, unknown } = normalizeCast(['林深'], []);
  eq(cast.length, 0, '白名单为空 → 一个都不放');
  eq(unknown.length, 1, '全记成缺失');
});

check('缺失名单合并去重，模型说的与拦下来的算同一件事', () => {
  const missing = mergeMissing(['老周'], ['男主', '老周']);
  eq(missing.join(','), '老周,男主', '先去重再按顺序合并');
});

check('缺失名单有上限', () => {
  const many = Array.from({ length: 30 }, (_, index) => `缺${index}`);
  eq(mergeMissing([], many).length, MAX_MISSING_PER_SEGMENT, '按上限截断');
});

check('缺失名单忽略非字符串与空白', () => {
  const missing = mergeMissing(['老周', '   ', 7, null], []);
  eq(missing.join(','), '老周', '只留干净的名字');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length) {
  console.log(`失败：${failures.join('、')}`);
  process.exit(1);
}
