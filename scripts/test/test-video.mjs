// 「画」的纯文本逻辑测试：模型档位、画幅映射、整段提示词。
// 用法：node scripts/test-video.mjs

import { capsOf, comfyCapsOf, ratioOf } from '../../src/platform/video/caps.mjs';
import { buildSegmentPrompt, buildH3Prompt, trimPrompt, PROMPT_LIMIT } from '../../src/features/compose/main/video.mjs';
import { chooseReferenceImages } from '../../src/features/compose/main/video-references.mjs';
import { imageDataUrl, imageMimeType } from '../../src/platform/core/data-url.mjs';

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
  { durationMs: 3500, shotSize: '中景', camera: '固定', lighting: '灯笼暖光从画面左侧照来', mood: '克制、警觉', action: '二虎半蹲在陆景行身侧，压着嗓子说话。', dialogue: null, sfx: null },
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
  stylePrompt: '画风：二维动画。统一线条与赛璐璐色块。',
  styleMedium: 'anime',
  shots: SHOTS,
  assets: [
    { name: '陆景行', role: 'subject', description: '青灰长衫，束发，二十出头' },
    { name: '二虎', role: 'subject' },
    { name: '祠堂', role: 'scene', description: '青石板，檐角挂灯' },
    { name: '灯笼', role: 'prop' },
  ],
};


const VIDEO_REFERENCES = [
  { index: 1, name: '陆景行', role: 'subject', description: '青灰长衫，束发，二十出头' },
  { index: 2, name: '二虎', role: 'subject', description: '短褐，眉骨有旧疤' },
  { index: 3, name: '祠堂', role: 'scene', description: '青石板，檐角挂灯' },
  { index: 4, name: '灯笼', role: 'prop', description: '旧纸灯笼，提绳磨损' },
];

const REFERENCE_INPUT = {
  ...INPUT,
  references: VIDEO_REFERENCES,
  shots: [
    { ...SHOTS[0], references: [VIDEO_REFERENCES[0], VIDEO_REFERENCES[2]] },
    { ...SHOTS[1], references: [VIDEO_REFERENCES[1], VIDEO_REFERENCES[3]] },
    { ...SHOTS[2], references: [VIDEO_REFERENCES[0], VIDEO_REFERENCES[2]] },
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
check('镜头光线与情绪进入普通视频提示词', () => {
  assert(prompt.includes('光线：灯笼暖光从画面左侧照来'), '应保留镜头光线');
  assert(prompt.includes('情绪：克制、警觉'), '应保留镜头情绪');
});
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
check('普通视频提示词说明已带入资产参考图', () => {
  const text = buildSegmentPrompt({ ...INPUT, referenceCount: 4 });
  assert(text.includes('【参考图】本段已带入 4 张资产参考图'), '应写明参考图数量');
  assert(text.includes('角色、场景和道具的外观以参考图为准'), '应要求按参考图保持一致');
});
check('显式参考图按资产编号分工，并在每镜再次引用', () => {
  const text = buildSegmentPrompt(REFERENCE_INPUT);
  assert(text.includes('【参考图分工】'), '应有参考图分工区');
  assert(text.includes('@图片1（陆景行，角色）'), '角色参考图编号');
  assert(text.includes('@图片3（祠堂，场景）'), '场景参考图编号');
  assert(text.includes('@图片4（灯笼，道具）'), '道具参考图编号');
  assert(text.includes('参考图：@图片1（陆景行）、@图片3（祠堂）'), '第一镜引用角色和场景');
  assert(text.includes('参考图：@图片2（二虎）、@图片4（灯笼）'), '第二镜引用角色和道具');
  assert(text.includes('本镜按这些参考保持角色、场景和道具连续'), '每镜应有一致性约束');
});

check('明确要求一致性、禁字幕', () => {
  assert(prompt.includes('【一致性】'), '一致性');
  assert(prompt.includes('不要出现字幕'), '禁字幕');
});
check('项目画风原样进入提示词，不再硬编码写实电影', () => {
  assert(prompt.includes('画风：二维动画'), '应带入项目画风');
  assert(!prompt.includes('写实电影短剧'), '不能覆盖项目画风');
  const neutral = buildSegmentPrompt({ ...INPUT, stylePrompt: null, styleMedium: 'unset' });
  assert(neutral.includes('不擅自指定写实、电影、动画'), '未配置画风时应保持中性');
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
  assert(chibi.includes('继续遵循项目统一画风'), '身体与材质仍跟随项目画风');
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
check('超长提示词拒绝提交，不截断后继续', () => {
  let error = null;
  try { trimPrompt(`${'x'.repeat(100)}\n`.repeat(100)); } catch (cause) { error = cause; }
  assert(error instanceof Error && error.message.includes(String(PROMPT_LIMIT)), '应明确报告长度上限');
});
check('镜头内容是剧本里的原文，不做转义替换', () => {
  const raw = buildSegmentPrompt({
    ...INPUT,
    shots: [{ durationMs: 2000, action: '他说：$& 是原样，$` 也是。', dialogue: null }],
  });
  assert(raw.includes('他说：$& 是原样，$` 也是。'), '不应被替换模式吃掉');
});

// ── H3：英文时间轴格式 ──
//
// 这一版的拼装规则和中文那条完全不同，逐条钉住，免得改一处把别的弄坏。
const H3_INPUT = {
  seq: 2,
  title: '铁门前',
  durationTarget: 8,
  aspectRatio: '16:9',
  referenceCount: 2,
  stylePrompt: '画风：二维动画。统一线条与赛璐璐色块。',
  styleMedium: 'anime',
  soundscape: 'Rain taps on wet concrete while a low wind moves through the alley.',
  music: 'A single sustained low string note at a slow tempo.',
  shots: [
    {
      durationMs: 3500,
      shotSize: '中景',
      camera: 'The camera pushes in with small amplitude at slow speed.',
      lighting: 'Warm side light from the doorway falls across the wet coat.',
      mood: 'Restrained and alert.',
      action: '林深 stands before the rusted gate, water sheeting off his coat.',
      dialogue: null,
      sfx: 'rain hiss → a rusted groan',
    },
    {
      durationMs: 4500,
      shotSize: '大特写',
      camera: 'The camera holds a static shot.',
      action: 'His eyes narrow as he studies the darkness beyond the gate.',
      dialogue: '有人在里面。',
      sfx: null,
    },
  ],
};

const H3_REFERENCE_INPUT = {
  ...H3_INPUT,
  references: [
    { index: 1, name: '林深', role: 'subject', description: 'dark wool coat with waxed seams and a high collar', brief: '深色长风衣，立领，短发', subjectLabel: '<Subject 1>', pictureLabel: '<Picture 1>' },
    { index: 2, name: '铁门', role: 'scene', description: 'rusted gate', brief: '锈蚀铁门，铁栏上挂着雨水', subjectLabel: '<Subject 2>', pictureLabel: '<Picture 2>' },
  ],
  shots: [
    { ...H3_INPUT.shots[0], references: [
      { index: 1, name: '林深', role: 'subject', subjectLabel: '<Subject 1>', pictureLabel: '<Picture 1>' },
      { index: 2, name: '铁门', role: 'scene', subjectLabel: '<Subject 2>', pictureLabel: '<Picture 2>' },
    ] },
    { ...H3_INPUT.shots[1], references: [
      { index: 1, name: '林深', role: 'subject', subjectLabel: '<Subject 1>', pictureLabel: '<Picture 1>' },
    ] },
  ],
};

check('H3 full-reference：建立 Subject / Picture 对应关系', () => {
  const text = buildH3Prompt(H3_REFERENCE_INPUT);
  assert(text.includes('subject_definitions:'), '应有主体定义字段');
  assert(text.includes('summary:\n[reference generation]'), 'summary 应声明 reference generation');
  assert(text.includes('retention_analysis:'), '应有保留分析字段');
  assert(text.includes('detailed_description:'), '应有详细描述字段');
  assert(text.includes('<Subject 1> is the character named 林深'), 'Subject 1 应映射到角色');
  assert(text.includes('defined by <Picture 1>'), 'Subject 1 应映射到 Picture 1');
  // 这一句来自『看图写的形象描述』：说的是这张图里长什么样，不是剧本描述
  assert(text.includes('Visual details to preserve: 深色长风衣，立领，短发.'), '形象描述应随参考图进入主体定义');
  assert(text.includes('Visual details to preserve: 锈蚀铁门，铁栏上挂着雨水.'), '场景图也要带自己的描述');
  assert(!text.includes('waxed seams'), '剧本长描述只进生图提示词');
  assert(text.includes('Preserve the identity, material cues, color palette, and spatial role of this reference.'), '只保留按图保持一致的指令');
  assert(text.includes('[Shot 1]'), '应保留第一镜');
  assert(text.includes('Use <Subject 1> (林深, from <Picture 1>) and <Subject 2> (铁门, from <Picture 2>)'), '第一镜应引用两张对应参考图');
  assert(text.includes('Use <Subject 1> (林深, from <Picture 1>) as the visual reference for this shot.'), '第二镜应引用角色参考图');
  assert(!text.includes('integrated_multimodal_description:'), 'full-reference 不应退回旧主体字段');
  assert(text.includes('overall_soundscape:'), '应保留整段音景');
  assert(text.includes('non_diegetic_music:'), '应保留画外配乐');
});

check('H3：还没生成形象描述时不带那一句', () => {
  const text = buildH3Prompt({
    ...H3_REFERENCE_INPUT,
    references: H3_REFERENCE_INPUT.references.map(({ brief, ...rest }) => rest),
  });
  assert(!text.includes('Visual details to preserve'), '没有描述时不能留个空壳句子');
  assert(text.includes('defined by <Picture 1>'), '指图关系仍然要在');
});

check('H3：参考图指令在第一行', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(text.startsWith('The reference images define'), '开头应为参考图指令');
  assert(text.split('\n')[1] === '', '指令与正文之间应留空行');
});

check('H3：镜头光线与情绪进入英文时间轴', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(text.includes('Lighting: Warm side light from the doorway falls across the wet coat.'), '应带镜头光线');
  assert(text.includes('Emotional tone: Restrained and alert.'), '应带镜头情绪');
});

check('参考图按资产版本去重且主图优先', () => {
  const files = chooseReferenceImages([
    { id: 'prop-old', assetVersionId: 'prop-1', role: 'prop', file: 'prop-old.png', isPrimary: 0, createdAt: 1, firstShot: 2 },
    { id: 'character', assetVersionId: 'character-1', role: 'subject', file: 'character.png', isPrimary: 1, createdAt: 4, firstShot: 3 },
    { id: 'prop-primary', assetVersionId: 'prop-1', role: 'prop', file: 'prop.png', isPrimary: 1, createdAt: 5, firstShot: 2 },
    { id: 'scene', assetVersionId: 'scene-1', role: 'scene', file: 'scene.png', isPrimary: 1, createdAt: 2, firstShot: 1 },
  ]);
  eq(files.join('|'), 'character.png|scene.png|prop.png', '应带入全部资产版本且每个版本一张主图');
});

check('线上 API 参考图转 data URL', () => {
  eq(imageMimeType('portrait.JPG'), 'image/jpeg', 'jpg 类型');
  eq(imageMimeType('asset.png'), 'image/png', 'png 类型');
  eq(imageDataUrl('asset.png', Buffer.from([0, 1, 2])), 'data:image/png;base64,AAEC', 'data URL');
});

check('H3：首镜无时间戳，后续镜写 At MM:SS.mmm', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(/\[Shot 1\] 2D animated visual direction/.test(text), '首镜应使用项目画风声明');
  assert(!text.includes('Live-action, cinematic'), '不能硬编码真人电影风格');
  assert(!/\[Shot 1\] At /.test(text), '首镜不该带时间戳');
  assert(text.includes('[Shot 2] At 00:03.500, the camera cuts to an extreme close-up.'),
    '第二镜应写成切镜加英文景别');
});

check('H3：景别译成英文，a/an 正确', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(text.includes('a medium shot'), '中景应译为 a medium shot');
  assert(text.includes('an extreme close-up'), '大特写应译为 an extreme close-up');
});

check('H3：台词包 d 标签并保留中文原句', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(text.includes('<d>[Chinese] 有人在里面。</d>'), '台词应原样包进标签');
});

check('H3：两条音轨都在，位置在主体之后', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(text.includes('integrated_multimodal_description:'), '应有主体字段');
  assert(text.includes('overall_soundscape: Rain taps'), '应带上整段音景');
  assert(text.includes('non_diegetic_music: A single sustained'), '应带上画外配乐');
  assert(text.indexOf('integrated_multimodal_description:') < text.indexOf('overall_soundscape:'),
    '音景应排在主体之后');
});

check('H3：音效箭头翻成 then', () => {
  const text = buildH3Prompt(H3_INPUT);
  assert(text.includes('rain hiss, then a rusted groan'), '箭头应读成一句人话');
  assert(!text.includes('→'), '不应把界面符号直接塞进英文');
});

check('H3：中文机位不掺进去', () => {
  const text = buildH3Prompt({
    ...H3_INPUT,
    shots: [{ ...H3_INPUT.shots[0], camera: '跟拍' }],
  });
  assert(!text.includes('跟拍'), 'H3 不认中文机位，应丢掉而不是原样拼入');
  assert(text.includes('a medium shot'), '景别仍要在');
});

check('H3：没写音景时先用各镜音效兜底', () => {
  const text = buildH3Prompt({ ...H3_INPUT, soundscape: null, shots: [H3_INPUT.shots[0]] });
  assert(text.includes('overall_soundscape: Ambient sound runs underneath'), '应从 sfx 拼出整段音景');
  assert(text.includes('rain hiss, then a rusted groan'), '兜底的音景要带上那一镜的音效');
});

check('H3：连音效都没有才写 N/A', () => {
  const text = buildH3Prompt({
    ...H3_INPUT,
    soundscape: null,
    music: null,
    referenceCount: 0,
    shots: [{ ...H3_INPUT.shots[0], sfx: null }],
  });
  assert(text.includes('overall_soundscape: N/A'), '一句声音都没有应明确写 N/A');
  assert(text.includes('non_diegetic_music: N/A'), '没写配乐应明确写 N/A');
  assert(!text.includes('reference images'), '没有参考图时不该出现引用指令');
});

check('H3：中文句号后不再补英文句号', () => {
  const text = buildH3Prompt({
    ...H3_INPUT,
    shots: [{ durationMs: 2000, shotSize: '近景', camera: '', action: '剑光划开流云。', dialogue: null, sfx: null }],
  });
  assert(!text.includes('流云。.'), '不应出现中文句号接英文句号');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
