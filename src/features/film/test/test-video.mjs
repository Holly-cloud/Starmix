// 「画」的纯文本逻辑测试：模型档位、画幅映射、整段提示词。
// 用法：node scripts/test-video.mjs

import { capsOf, comfyCapsOf, ratioOf } from '../../../../src/platform/video/caps.mjs';
import { canvasVideoCapability } from '../../../../src/platform/video/canvas-capability.mjs';
import { knownVideoModels, modelSupportsBackend, normalizeVideoSettings, videoInputProblems, videoModelOf } from '../../../../src/platform/video/models.mjs';
import { buildNewApiVideoBody, newApiPollState, newApiTaskId } from '../../../../src/platform/video/newapi-request.mjs';
import { buildBuliangVideoBody, buliangTaskId } from '../../../../src/platform/video/buliang-request.mjs';
import { buildMinimaxH3Body, isMinimaxH3 } from '../../../../src/platform/video/h3-request.mjs';
import {
  cleanH3Prompt,
  h3ModeOf,
  h3SourceKey,
  isH3PromptModel,
  parseH3TransformOutput,
} from '../../../../src/platform/video/h3-prompt-state.mjs';
import { buildSegmentPrompt, buildH3Prompt, trimPrompt, PROMPT_LIMIT } from '../../../../src/features/film/main/prompt/video.mjs';
import { chooseReferenceImages } from '../../../../src/features/film/main/prompt/video-references.mjs';
import { imageDataUrl, imageMimeType } from '../../../../src/platform/core/data-url.mjs';
import { describeFetchFailure } from '../../../../src/platform/core/fetch-error.mjs';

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

console.log('\n[7] minimax-h3 能力表');
check('能力表登记了 h3 的画幅、分辨率、时长与素材上限', () => {
  const model = videoModelOf('minimax-h3');
  assert(model, '应能找到 minimax-h3');
  eq(model.id, 'minimax-h3', 'id');
  eq(model.ratios.join(','), '16:9,9:16', '没有 1:1');
  eq(model.resolutions.join(','), '480p,768p,1080p', '三档分辨率');
  eq(model.defaultResolution, '768p', '默认 768p');
  eq(model.maxSeconds, 15, '单次上限');
  eq(model.resolutionMaxSeconds['1080p'], 10, '1080p 收紧到 10 秒');
  eq(model.inputs.images, 9, '参考图上限');
  eq(model.inputs.audios, 3, '参考音频上限');
  eq(model.promptSkill, false, '提示词不二次优化');
});
check('带后缀的模型名也能认出来，未登记的不乱猜', () => {
  eq(videoModelOf('minimax-h3-2.0').id, 'minimax-h3', '按前缀族匹配');
  eq(videoModelOf('wan-3.0'), null, '未登记');
  eq(videoModelOf(''), null, '空名');
  assert(knownVideoModels().some((item) => item.id === 'minimax-h3'), '界面可选清单里应包含 h3');
});

console.log('\n[8] 参数收敛');
check('720p 不是 h3 的档位，按 768p 生成并说明', () => {
  const result = normalizeVideoSettings(videoModelOf('minimax-h3'), { durationSeconds: 8, resolution: '720p', aspectRatio: '16:9' });
  eq(result.resolution, '768p', '落到 768p');
  eq(result.problems.length, 0, '不算错误');
  assert(result.notes.some((note) => note.includes('768p')), '要说明改了分辨率');
});
check('1:1 落到横屏并说明', () => {
  const result = normalizeVideoSettings(videoModelOf('minimax-h3'), { durationSeconds: 5, resolution: '768p', aspectRatio: '1:1' });
  eq(result.aspectRatio, '16:9', '按横屏');
  assert(result.notes.some((note) => note.includes('16:9')), '要说明画幅被改');
});
check('1080p 最多 10 秒，15 秒要拦住', () => {
  const result = normalizeVideoSettings(videoModelOf('minimax-h3'), { durationSeconds: 15, resolution: '1080p', aspectRatio: '16:9' });
  eq(result.problems.length, 1, '应有一条问题');
  assert(result.problems[0].includes('1080p 最多 10 秒'), '要写清是哪一档');
});
check('768p 下 15 秒合法，超过 15 秒拦住', () => {
  eq(normalizeVideoSettings(videoModelOf('minimax-h3'), { durationSeconds: 15, resolution: '768p', aspectRatio: '16:9' }).problems.length, 0, '15 秒合法');
  const over = normalizeVideoSettings(videoModelOf('minimax-h3'), { durationSeconds: 20, resolution: '768p', aspectRatio: '16:9' });
  assert(over.problems[0].includes('15 秒'), '上限 15 秒');
});
check('未登记模型不套用 h3 的规则', () => {
  const result = normalizeVideoSettings(null, { durationSeconds: 20, resolution: '', aspectRatio: '1:1' });
  eq(result.problems.length, 0, '不拦');
  eq(result.resolution, '720p', '空分辨率按旧默认');
  eq(result.aspectRatio, '1:1', '画幅原样');
});

console.log('\n[9] 素材拦截');
const h3 = videoModelOf('minimax-h3');
check('图片超过 9 张、音频超过 3 段都拦住', () => {
  eq(videoInputProblems(h3, { images: 10, audios: 0, firstFrame: false, lastFrame: false })[0].includes('9 张'), true, '图上限');
  eq(videoInputProblems(h3, { images: 0, audios: 4, firstFrame: false, lastFrame: false })[0].includes('3 段'), true, '音频上限');
  eq(videoInputProblems(h3, { images: 9, audios: 3, firstFrame: false, lastFrame: false }).length, 0, '刚好上限可通过');
});
check('首尾帧必须成对，且与参考图/音频互斥', () => {
  assert(videoInputProblems(h3, { images: 0, audios: 0, firstFrame: true, lastFrame: false })[0].includes('成对'), '只给首帧要拦');
  const mixed = videoInputProblems(h3, { images: 1, audios: 0, firstFrame: true, lastFrame: true });
  assert(mixed.some((item) => item.includes('不能同时使用')), '首尾帧与图互斥');
  eq(videoInputProblems(h3, { images: 0, audios: 0, firstFrame: true, lastFrame: true }).length, 0, '成对可用');
});

console.log('\n[10] minimax-h3 请求体');
const H3_BASE = {
  prompt: '夜巡，巷口，灯笼暖光。',
  aspectRatio: '9:16',
  resolution: '768p',
  durationSeconds: 10,
};
check('必填字段与画幅写法正确，promptSkill 关掉', () => {
  const body = buildMinimaxH3Body({ ...H3_BASE, images: ['data:image/jpeg;base64,AA'] });
  eq(body.model, 'minimax-h3', '模型');
  eq(body.aspectRatio, 'portrait', '竖屏写 portrait');
  eq(body.replyType, 'async', '异步');
  eq(body.promptSkill, false, '不二次改写提示词');
  eq(body.duration, 10, '时长取整');
  eq(body.images.length, 1, '带一张参考图');
  assert(!('audios' in body), '没有音频就不出现该字段');
});
check('首尾帧模式不带图音；给一半直接报错', () => {
  const body = buildMinimaxH3Body({ ...H3_BASE, firstFrame: 'data:f', lastFrame: 'data:l' });
  eq(body.firstFrame, 'data:f', '首帧');
  assert(!('images' in body), '首尾帧模式不带参考图');
  let failed = false;
  try {
    buildMinimaxH3Body({ ...H3_BASE, firstFrame: 'data:f' });
  } catch {
    failed = true;
  }
  assert(failed, '只给首帧应抛错');
});
check('首尾帧与参考图同传要抛错', () => {
  let failed = false;
  try {
    buildMinimaxH3Body({ ...H3_BASE, images: ['data:i'], firstFrame: 'data:f', lastFrame: 'data:l' });
  } catch {
    failed = true;
  }
  assert(failed, '两种模式互斥');
});
check('seed 只在给了数字时才出现在请求体里', () => {
  eq(buildMinimaxH3Body({ ...H3_BASE }).seed, undefined, '没给就不带');
  eq(buildMinimaxH3Body({ ...H3_BASE, seed: 42 }).seed, 42, '给了就带');
});
check('isMinimaxH3 只认 h3 族', () => {
  eq(isMinimaxH3('minimax-h3'), true, 'h3');
  eq(isMinimaxH3('wan-3.0'), false, '别的模型');
});

console.log('\n[11] H3 提示词转化');
check('按素材判断改写模式', () => {
  eq(h3ModeOf({ images: 0, firstFrame: false, lastFrame: false }), 'T2VA', '纯文本');
  eq(h3ModeOf({ images: 2, firstFrame: false, lastFrame: false }), 'Ref2VA', '参考图');
  eq(h3ModeOf({ images: 0, firstFrame: true, lastFrame: true }), 'FL2VA', '首尾帧');
  eq(h3ModeOf({ images: 3, firstFrame: true, lastFrame: true }), 'FL2VA', '首尾帧优先');
});
check('来源指纹随原文、时长、素材变化', () => {
  const base = { prompt: '雨夜巷口', durationSeconds: 10, resolution: '768p', aspectRatio: '16:9', images: 2, audios: 0, firstFrame: false, lastFrame: false };
  const key = h3SourceKey(base);
  eq(h3SourceKey({ ...base }), key, '同输入同指纹');
  assert(h3SourceKey({ ...base, prompt: '雨夜巷口 ' }) !== key, '原文变了');
  assert(h3SourceKey({ ...base, durationSeconds: 8 }) !== key, '时长变了');
  assert(h3SourceKey({ ...base, images: 3 }) !== key, '素材数变了');
});
check('输出清洗：去围栏、认结构、拒空', () => {
  const body = 'integrated_multimodal_description: [Shot 1] ...\n\noverall_soundscape: rain\n\nnon_diegetic_music: N/A';
  eq(cleanH3Prompt('```text\n' + body + '\n```'), body, '去掉代码围栏');
  eq(cleanH3Prompt('提示词：' + body), body, '去掉行首标签');
  eq(cleanH3Prompt('这就是一段普通说明'), null, '不像 H3 提示词就拒绝');
  eq(cleanH3Prompt('   '), null, '空输出拒绝');
  const ref = 'subject_definitions: ...\ndetailed_description: ...';
  eq(cleanH3Prompt(ref), ref, '全参考六段也接受');
});
check('模型漏写首个字段名时，把标签补回去', () => {
  const body = '[Shot 1] A girl in the rain.\n\noverall_soundscape: rain\n\nnon_diegetic_music: N/A';
  const fixed = cleanH3Prompt(body);
  assert(fixed !== null, '补标签后应通过校验');
  assert(fixed.startsWith('integrated_multimodal_description: '), '补上首个字段名');
  assert(fixed.includes('overall_soundscape: rain'), '原来的字段原样保留');
  assert(fixed.includes('[Shot 1] A girl in the rain.'), '正文没有被改写');
  eq(cleanH3Prompt('overall_soundscape: rain\n\nnon_diegetic_music: N/A'), null, '没有镜头正文就不硬补');
  eq(cleanH3Prompt('just a plain sentence'), null, '不像提示词仍然拒绝');
});
check('转化输出按 JSON 契约解析，坏 JSON 退回纯文本', () => {
  const body = 'integrated_multimodal_description: [Shot 1] ...\n\noverall_soundscape: rain\n\nnon_diegetic_music: N/A';
  const wrapped = '```json\n' + JSON.stringify({ prompt: body, references: [{ label: '<Picture 1>', description: 'a woman in a blue cardigan' }] }) + '\n```';
  const parsed = parseH3TransformOutput(wrapped);
  eq(parsed.prompt, body, '取 prompt 字段');
  eq(parsed.references.length, 1, '带一条逐图描述');
  eq(parsed.references[0].label, 'Picture 1', '标签去掉尖括号');
  eq(parseH3TransformOutput(body).prompt, body, '模型没给 JSON 时按纯文本收下');
  eq(parseH3TransformOutput(body).references.length, 0, '纯文本没有逐图描述');
  eq(parseH3TransformOutput('这不是提示词'), null, '两边都不像就拒绝');
  eq(parseH3TransformOutput(JSON.stringify({ prompt: '随便一段' })), null, 'prompt 字段不是 H3 结构也拒绝');
});

check('只有 h3 族需要转化', () => {
  eq(isH3PromptModel('minimax-h3'), true, 'h3');
  eq(isH3PromptModel('minimax-hailuo'), false, '别家 minimax 不算');
  eq(isH3PromptModel(''), false, '空名');
});

console.log('\n[12] Seedance 2.5 720p（shenmeai）');
check('能力表按 shenmeai 文档登记：720p、4–30 秒、30 图 10 音', () => {
  const model = videoModelOf('【满血】SD-2.5-720p');
  assert(model, '应能找到【满血】SD-2.5-720p');
  eq(model.id, '【满血】SD-2.5-720p', 'id 必须与接口的 model 一字不差');
  eq(model.ratios.join(','), '16:9,9:16,1:1', '三种画幅');
  eq(model.resolutions.join(','), '720p', '只出 720p');
  eq(model.minSeconds, 4, '最短 4 秒');
  eq(model.maxSeconds, 30, '最长 30 秒');
  eq(model.inputs.images, 30, '参考图上限');
  eq(model.inputs.audios, 10, '参考音频上限');
  eq(model.inputs.firstLastFrame, false, '不支持首尾帧');
  eq(model.ratioMode, 'ratio', '比例串');
});
check('模型只在 New API 后端可选，清单按后端过滤', () => {
  eq(modelSupportsBackend('【满血】SD-2.5-720p', 'newapi'), true, 'New API 可用');
  eq(modelSupportsBackend('【满血】SD-2.5-720p', 'api'), false, 'Grsai 不可用');
  eq(modelSupportsBackend('minimax-h3', 'newapi'), false, 'h3 不在 New API');
  eq(modelSupportsBackend('wan-3.0', 'api'), true, '未登记模型不拦');
  eq(knownVideoModels('api').map((item) => item.id).join(','), 'minimax-h3', 'Grsai 只列 h3');
  eq(knownVideoModels('newapi').map((item) => item.id).join(','), '【满血】SD-2.5-720p', 'New API 只列 sd2.5');
  eq(knownVideoModels('buliang').map((item) => item.id).join(','), 'seedance-2.5-line-1', '不良人只列 line-1');
  eq(knownVideoModels().length, 3, '不传后端时列全部');
});
check('时长按 4–30 秒收敛', () => {
  const model = videoModelOf('【满血】SD-2.5-720p');
  const tooShort = normalizeVideoSettings(model, { durationSeconds: 3, resolution: '720p', aspectRatio: '16:9' });
  assert(tooShort.problems[0].includes('最短 4 秒'), '少于 4 秒要拦住');
  const tooLong = normalizeVideoSettings(model, { durationSeconds: 31, resolution: '720p', aspectRatio: '16:9' });
  assert(tooLong.problems[0].includes('30 秒'), '超过 30 秒要拦住');
  eq(normalizeVideoSettings(model, { durationSeconds: 4, resolution: '720p', aspectRatio: '1:1' }).problems.length, 0, '4 秒合法');
  eq(normalizeVideoSettings(model, { durationSeconds: 30, resolution: '', aspectRatio: '9:16' }).problems.length, 0, '30 秒合法');
});
check('请求体用 seconds / resolution / ratio，素材按数组带', () => {
  const body = buildNewApiVideoBody({
    model: '【满血】SD-2.5-720p',
    prompt: '雨夜巷口',
    aspectRatio: '9:16',
    resolution: '720p',
    durationSeconds: 5.4,
  });
  eq(body.model, '【满血】SD-2.5-720p', '模型');
  eq(body.seconds, 5, '时长取整');
  eq(body.resolution, '720p', '分辨率');
  eq(body.ratio, '9:16', '画幅');
  assert(!('images' in body) && !('audios' in body), '没有素材就不出现字段');
  const withAssets = buildNewApiVideoBody({
    model: 'm',
    prompt: 'p',
    aspectRatio: '16:9',
    resolution: '720p',
    durationSeconds: 8,
    images: ['data:image/jpeg;base64,AA'],
    audios: ['data:audio/mpeg;base64,BB'],
  });
  eq(withAssets.images.length, 1, '带一张参考图');
  eq(withAssets.audios.length, 1, '带一段参考音频');
});
check('任务号与轮询状态兼容 data 包装', () => {
  eq(newApiTaskId({ id: 'task-1' }), 'task-1', '顶层 id');
  eq(newApiTaskId({ data: { task_id: 'task-2' } }), 'task-2', 'data 里的 task_id');
  eq(newApiTaskId({}), null, '没有任务号');
  eq(newApiPollState({ status: 'in_progress', progress: 0.5 }).progress, 50, '0–1 进度换算成百分数');
  eq(newApiPollState({ data: { status: 'completed' } }).status, 'completed', 'data 包装的状态');
  eq(newApiPollState({ status: 'failed', error: { message: 'bad' } }).message, 'bad', '错误信息');
});

console.log('\n[12b] Seedance 2.5 line-1（buliangrenai 网关）');
check('能力表按网关登记：480p/720p、4–30 秒、30 图 10 音', () => {
  const model = videoModelOf('seedance-2.5-line-1');
  assert(model, '应能找到 seedance-2.5-line-1');
  eq(model.id, 'seedance-2.5-line-1', 'id 必须与接口的 model 一字不差');
  eq(model.resolutions.join(','), '480p,720p', '两档分辨率');
  eq(model.defaultResolution, '720p', '默认 720p');
  eq(model.minSeconds, 4, '最短 4 秒');
  eq(model.maxSeconds, 30, '最长 30 秒');
  eq(model.inputs.images, 30, '参考图上限');
  eq(model.inputs.audios, 10, '参考音频上限');
  eq(model.inputs.firstLastFrame, false, '不支持首尾帧');
  eq(model.ratioMode, 'ratio', '比例串');
});
check('只挂在不良人后端，与另两家的同名模型互不串用', () => {
  eq(modelSupportsBackend('seedance-2.5-line-1', 'buliang'), true, '不良人可用');
  eq(modelSupportsBackend('seedance-2.5-line-1', 'newapi'), false, '不在 New API');
  eq(modelSupportsBackend('seedance-2.5-line-1', 'api'), false, '不在 Grsai');
});
check('请求体用 duration / resolution / ratio，参考素材是对象数组', () => {
  const body = buildBuliangVideoBody({
    model: 'seedance-2.5-line-1',
    prompt: '雨夜巷口',
    aspectRatio: '9:16',
    resolution: '720p',
    durationSeconds: 5.4,
  });
  eq(body.model, 'seedance-2.5-line-1', '模型');
  eq(body.duration, 5, '时长取整');
  eq(body.resolution, '720p', '分辨率');
  eq(body.ratio, '9:16', '画幅');
  assert(!('seconds' in body), '网关不认 seconds');
  assert(!('images' in body) && !('audios' in body), '没有素材就不出现字段');
  const withAssets = buildBuliangVideoBody({
    model: 'm',
    prompt: 'p',
    aspectRatio: '16:9',
    resolution: '720p',
    durationSeconds: 8,
    images: ['https://cdn.example.com/a.png'],
    audios: ['https://cdn.example.com/a.mp3'],
  });
  eq(withAssets.images.length, 1, '带一张参考图');
  eq(withAssets.images[0].url, 'https://cdn.example.com/a.png', '参考图给的是上传换来的地址');
  eq(withAssets.audios.length, 1, '带一段参考音频');
});
check('模型名或时长不对时直接报错，不发空请求', () => {
  let noModel = false;
  try { buildBuliangVideoBody({ model: '', prompt: 'p', aspectRatio: '16:9', resolution: '720p', durationSeconds: 5 }); } catch { noModel = true; }
  assert(noModel, '缺模型应抛错');
  let noDuration = false;
  try { buildBuliangVideoBody({ model: 'm', prompt: 'p', aspectRatio: '16:9', resolution: '720p', durationSeconds: 0 }); } catch { noDuration = true; }
  assert(noDuration, '时长为 0 应抛错');
});
check('任务号兼容顶层 id 与 data 包装', () => {
  eq(buliangTaskId({ id: 'vg_0123456789abcdef0123456789abcdef' }), 'vg_0123456789abcdef0123456789abcdef', '顶层 id');
  eq(buliangTaskId({ data: { id: 'vg_x' } }), 'vg_x', 'data 里的 id');
  eq(buliangTaskId({}), null, '没有任务号');
});

console.log('\n[13] 画布服务能力');
check('Seedance 2.5：4–30 秒、只有 720p、不接首尾帧、没有 H3', () => {
  const capability = canvasVideoCapability({ model: '【满血】SD-2.5-720p', params: { videoBackend: 'newapi' } });
  eq(capability.minSeconds, 4, '最短 4 秒');
  eq(capability.maxSeconds, 30, '最长 30 秒');
  eq(capability.resolutions.join(','), '720p', '只出 720p');
  eq(capability.ratios.join(','), '16:9,9:16,1:1', '三种画幅');
  eq(capability.frameRoles.length, 0, '不给首尾帧槽位');
  eq(capability.maxImageReferences, 30, '参考图上限');
  eq(capability.promptSkill, false, '不支持 H3 转化');
});
check('MiniMax H3：1080p 单独限 10 秒，首尾帧成对，能用 H3', () => {
  const capability = canvasVideoCapability({ model: 'minimax-h3-2025', params: { videoBackend: 'api' } });
  eq(capability.minSeconds, 1, '最短 1 秒');
  eq(capability.maxSeconds, 15, '最长 15 秒');
  eq(capability.resolutionMaxSeconds['1080p'], 10, '1080p 只到 10 秒');
  eq(capability.frameRoles.join(','), 'first_frame,last_frame', '首尾帧角色');
  eq(capability.promptSkill, true, '支持 H3 转化');
});
check('H3 走非 api 后端时不给转化入口', () => {
  eq(canvasVideoCapability({ model: 'minimax-h3', params: { videoBackend: 'newapi' } }).promptSkill, false, 'newapi 不给');
});
check('不良人网关：两档分辨率、4–30 秒、不接首尾帧', () => {
  const capability = canvasVideoCapability({ model: 'seedance-2.5-line-1', params: { videoBackend: 'buliang' } });
  eq(capability.minSeconds, 4, '最短 4 秒');
  eq(capability.maxSeconds, 30, '最长 30 秒');
  eq(capability.resolutions.join(','), '480p,720p', '两档分辨率');
  eq(capability.frameRoles.length, 0, '不给首尾帧槽位');
  eq(capability.maxImageReferences, 30, '参考图上限');
  eq(capability.promptSkill, false, '不支持 H3 转化');
});
check('本地 ComfyUI：只吃一张图当首帧，时长认服务设置', () => {
  const capability = canvasVideoCapability({ model: '', params: { videoBackend: 'comfy', videoMaxSeconds: 12 } });
  eq(capability.maxSeconds, 12, '服务设置优先');
  eq(capability.maxImageReferences, 1, '工作流只用第一张');
  eq(capability.frameRoles.length, 0, '没有独立首尾帧参数');
  eq(capability.resolutions.join(','), '720p', '单一分辨率');
  eq(capability.promptSkill, false, '不支持 H3');
});
check('未登记模型按兜底给，不猜首尾帧', () => {
  const capability = canvasVideoCapability({ model: 'wan-3.0', params: {} });
  eq(capability.maxSeconds, 30, 'wan-3 上限 30 秒');
  eq(capability.frameRoles.length, 0, '不猜首尾帧');
  eq(capability.ratios.includes('1:1'), true, '比例串模式可给 1:1');
  const unknown = canvasVideoCapability({ model: '某家新模型', params: {} });
  eq(unknown.maxSeconds, 10, '未知模型按 10 秒');
  eq(unknown.ratios.join(','), '16:9,9:16,1:1', '未知模型画幅');
});

console.log('\n[14] 网络错误翻译');
check('fetch failed 取 cause 里的真实原因', () => {
  const error = new TypeError('fetch failed');
  error.cause = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' });
  const text = describeFetchFailure(error) ?? '';
  assert(text.includes('连接被中断'), `应译成连接被中断，实际 ${text}`);
});
check('域名解析失败提示检查网络或代理', () => {
  const error = new TypeError('fetch failed');
  error.cause = Object.assign(new Error('getaddrinfo ENOTFOUND buliangrenai.com'), { code: 'ENOTFOUND' });
  const text = describeFetchFailure(error) ?? '';
  assert(text.includes('域名解析失败'), `应提示域名解析失败，实际 ${text}`);
});
check('超时也翻成中文', () => {
  const error = new Error('The operation was aborted due to timeout');
  error.name = 'TimeoutError';
  const text = describeFetchFailure(error) ?? '';
  assert(text.includes('超时'), `应提示超时，实际 ${text}`);
});
check('非网络错误不接管', () => {
  eq(describeFetchFailure(new Error('视频下载失败（HTTP 500）')), null, '普通错误返回 null');
});

console.log(`\n${pass} 项通过，${failures.length} 项失败`);
if (failures.length > 0) process.exit(1);
