// 「画」的纯文本逻辑测试：模型档位、画幅映射、整段提示词。
// 用法：node scripts/test-video.mjs

import { capsOf, comfyCapsOf, ratioOf, buildSegmentPrompt, trimPrompt, PROMPT_LIMIT } from '../src/shared/video.mjs';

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

const SHOTS = [
  { durationMs: 3500, shotSize: '中景', camera: '固定', action: '二虎半蹲在陆景行身侧，压着嗓子说话。', dialogue: null, sfx: null },
  { durationMs: 2500, shotSize: '特写', camera: '固定', action: '二虎的眼睛占满画面，瞳孔里有光。', dialogue: '别出声。', sfx: '远处犬吠' },
  { durationMs: 3000, shotSize: '近景', camera: '缓推', action: '陆景行眉头皱起，目光移向前方。', dialogue: null, sfx: null },
];

const INPUT = {
  seq: 3,
  title: '夜巡',
  durationTarget: 9,
  aspectRatio: '16:9',
  carryIn: '上一段结束时灯笼刚刚熄灭。',
  carryOut: '两人贴着墙根往巷子深处走。',
  shots: SHOTS,
  assets: [
    { name: '陆景行', role: 'subject', description: '青灰长衫，束发，二十出头' },
    { name: '二虎', role: 'subject' },
    { name: '祠堂', role: 'scene', description: '青石板，檐角挂灯' },
    { name: '灯笼', role: 'prop' },
  ],
};

console.log('[1] 模型档位');
check('minimax 系列：15 秒 / 768p / 横竖两种画幅', () => {
  const caps = capsOf('minimax-h3');
  eq(caps.maxSeconds, 15, '最长秒数');
  eq(caps.resolution, '768p', '分辨率');
  eq(caps.ratioMode, 'word', '画幅写法');
});
check('wan-3.0：30 秒 / 720p / 比例串', () => {
  const caps = capsOf('wan-3.0');
  eq(caps.maxSeconds, 30, '最长秒数');
  eq(caps.ratioMode, 'ratio', '画幅写法');
});
check('veo 与 agnes 的秒数各自不同', () => {
  eq(capsOf('veo3.1-fast').maxSeconds, 8, 'veo');
  eq(capsOf('agnes-video-2.5').maxSeconds, 12, 'agnes');
});
check('不认识的模型按 10 秒保守处理', () => {
  const caps = capsOf('some-video-v9');
  eq(caps.maxSeconds, 10, '默认秒数');
  eq(caps.resolution, '720p', '默认分辨率');
});
check('服务设置里的秒数可以覆盖模型档位', () => {
  eq(capsOf('minimax-h3', 20).maxSeconds, 20, '覆盖值');
  eq(capsOf('minimax-h3', null).maxSeconds, 15, '空值不覆盖');
  eq(capsOf('minimax-h3', 0).maxSeconds, 15, '0 不算覆盖');
});
check('本地 ComfyUI 不套用线上模型档位', () => {
  // 它的 model 字段是占位名（comfyui），拿去找档位只会命中「不认识」的 10 秒
  eq(capsOf('comfyui').maxSeconds, 10, '按模型名照旧是保守值');
  eq(comfyCapsOf(null).maxSeconds, 30, 'ComfyUI 留空按 30 秒');
  eq(comfyCapsOf(15).maxSeconds, 15, '填了就按填的来');
  eq(comfyCapsOf(0).maxSeconds, 30, '0 不算填了');
  eq(comfyCapsOf(null).ratioMode, 'ratio', '画幅用比例串');
});

console.log('\n[2] 画幅');
check('minimax 只认 landscape / portrait', () => {
  eq(ratioOf('16:9', 'word').value, 'landscape', '16:9');
  eq(ratioOf('9:16', 'word').value, 'portrait', '9:16');
});
check('1:1 在 minimax 上要给出提示', () => {
  const result = ratioOf('1:1', 'word');
  eq(result.value, 'landscape', '按横屏');
  assert(result.note && result.note.includes('1:1'), '应提示 1:1 会变成横屏');
});
check('其他厂商原样传比例串', () => {
  eq(ratioOf('9:16', 'ratio').value, '9:16', '竖屏');
  eq(ratioOf('1:1', 'ratio').note, null, '不需要提示');
});

console.log('\n[3] 整段提示词');
const prompt = buildSegmentPrompt(INPUT);
check('每一镜都写出了起止秒', () => {
  assert(prompt.includes('1. 0–3.5 秒'), '第一镜起止');
  assert(prompt.includes('2. 3.5–6 秒'), '第二镜起止');
  assert(prompt.includes('3. 6–9 秒'), '第三镜起止');
});
check('景别与机位跟在时间后面', () => {
  assert(prompt.includes('0–3.5 秒｜中景 · 固定'), '第一镜规格');
  assert(prompt.includes('6–9 秒｜近景 · 缓推'), '第三镜规格');
});
check('台词与音效单独成行', () => {
  assert(prompt.includes('台词（口型要对）：别出声。'), '台词');
  assert(prompt.includes('音效：远处犬吠'), '音效');
  assert(!prompt.includes('台词（口型要对）：null'), '空台词不应出现');
});
check('带出出场角色与承上收尾', () => {
  assert(prompt.includes('【角色】陆景行：青灰长衫'), '角色与造型');
  assert(prompt.includes('【承接上一段】上一段结束时灯笼刚刚熄灭。'), '承上');
  assert(prompt.includes('【本段收尾】两人贴着墙根往巷子深处走。'), '收尾');
});
check('明确要求一致性、禁字幕', () => {
  assert(prompt.includes('【一致性】'), '一致性');
  assert(prompt.includes('不要出现字幕'), '禁字幕');
});

console.log('\n[3b] 表演风格尾（COCO-30）');
check('正常版不加风格尾', () => {
  assert(!prompt.includes('【表演风格】'), '正常版不应有风格行');
  const normal = buildSegmentPrompt({ ...INPUT, performanceMode: 'normal' });
  assert(!normal.includes('【表演风格】'), '显式写 normal 也不应加');
});
check('Q版头面：风格尾在最后一行，且不整体卡通化', () => {
  const chibi = buildSegmentPrompt({ ...INPUT, performanceMode: 'chibi' });
  assert(chibi.includes('【表演风格】Q 版头面'), '应有 Q 版风格尾');
  assert(chibi.includes('身体保持写实'), '身体仍写实');
  assert(chibi.trimEnd().split('\n').at(-1).includes('【表演风格】'), '风格尾应是最后一行');
});
check('橡皮管：写夸张形变', () => {
  const rubber = buildSegmentPrompt({ ...INPUT, performanceMode: 'rubberhose' });
  assert(rubber.includes('【表演风格】橡皮管'), '应有橡皮管风格尾');
  assert(rubber.includes('夸张形变'), '应写形变');
});
check('风格尾不挤掉分镜内容', () => {
  const chibi = buildSegmentPrompt({ ...INPUT, performanceMode: 'chibi' });
  assert(chibi.includes('1. 0–3.5 秒'), '镜头序列仍在');
  assert(chibi.length < PROMPT_LIMIT, '不应触发截断');
});

console.log('\n[4] 边界');
check('没有镜头也能拼出提示词', () => {
  const empty = buildSegmentPrompt({ ...INPUT, shots: [] });
  assert(empty.includes('【本段】'), '仍有本段说明');
  assert(!empty.includes('【镜头序列】'), '没有镜头就不写序列');
});
check('资产按角色 / 场景 / 道具分三行，不标镜号', () => {
  const prompt = buildSegmentPrompt(INPUT);
  assert(prompt.includes('【角色】陆景行：青灰长衫，束发，二十出头；二虎'), '角色行');
  assert(prompt.includes('【场景】祠堂：青石板，檐角挂灯'), '场景行');
  assert(prompt.includes('【道具】灯笼'), '道具行');
  assert(!prompt.includes('【出场角色与场景】'), '不再压成一句话');
  assert(!/第 \d 镜/.test(prompt.split('【镜头序列】')[0]), '资产区不标镜号');
});

check('没有资产也不留下空标题', () => {
  const noCast = buildSegmentPrompt({ ...INPUT, assets: [] });
  assert(!noCast.includes('【角色】'), '不应出现空角色行');
  assert(!noCast.includes('【场景】'), '不应出现空场景行');
  assert(!noCast.includes('【道具】'), '不应出现空道具行');
});
check('超长按行截断并写明', () => {
  const long = trimPrompt(`${'x'.repeat(100)}\n`.repeat(100));
  assert(long.length <= PROMPT_LIMIT + 40, '长度应收敛');
  assert(long.endsWith('（分镜描述过长，后半段已省略）'), '应标注截断');
});
check('镜头内容是剧本里的原文，不做转义替换', () => {
  const raw = buildSegmentPrompt({
    ...INPUT,
    shots: [{ durationMs: 2000, action: '他说：$& 是原样，$` 也是。', dialogue: null }],
  });
  assert(raw.includes('他说：$& 是原样，$` 也是。'), '不应被替换模式吃掉');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
