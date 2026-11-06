// ComfyUI 的零件说人话。
//
// 为什么要有这一层：
//   ComfyUI 的节点名、字段名是给写工作流的人看的（`MiniMaxH3ImageToVideo`、
//   `aspect_ratio`、`unet_name`），照搬到 Starmix 界面上，读者根本不知道
//   这些是什么、能干什么。同一个词在两边含义还不一样：界面上「时长」是
//   Starmix 的秒数，工作流里那个字段可能是帧数。
//
// 所以这里只做**翻译**，不做判断：
//   节点类型 → 这台机器干哪件事（中文名 + 一句话作用）
//   字段名   → 这个参数管什么（中文名）
//
// 翻译不了的就原样显示，不硬编——瞎猜比看不懂更麻烦。

/** 一个节点类型的中文说法 */
export interface NodeGlossary {
  /** 中文名 */
  label: string;
  /** 这个节点负责什么 */
  purpose: string;
}

/** 常见节点类型的中文说法 */
const NODE_GLOSSARY: Record<string, NodeGlossary> = {
  // ── 产出 ──
  SaveVideo: { label: '保存视频', purpose: '把生成的结果存成视频文件' },
  SaveImage: { label: '保存图片', purpose: '把生成的结果存成图片文件' },
  PreviewImage: { label: '预览图片', purpose: '在 ComfyUI 里预览结果，不落盘' },
  CreateVideo: { label: '合成视频', purpose: '把一帧帧画面按帧率拼成视频' },
  VideoCombine: { label: '合成视频', purpose: '把一帧帧画面按帧率拼成视频' },

  // ── 读入 ──
  LoadImage: { label: '载入图片', purpose: '读一张图片进来当参考图或底图' },
  LoadAudio: { label: '载入音频', purpose: '读一段音频进来' },
  LoadVideo: { label: '载入视频', purpose: '读一段视频进来' },

  // ── 模型 ──
  UNETLoader: { label: '加载主模型', purpose: '加载真正干活的生成模型' },
  UnetLoaderGGUF: { label: '加载主模型', purpose: '加载真正干活的生成模型' },
  CheckpointLoaderSimple: { label: '加载整套模型', purpose: '一次加载模型、文本编码器和解码器' },
  CLIPLoader: { label: '加载文本模型', purpose: '加载把提示词读懂的那个模型' },
  CLIPLoaderGGUF: { label: '加载文本模型', purpose: '加载把提示词读懂的那个模型' },
  VAELoader: { label: '加载解码模型', purpose: '加载把潜空间还原成画面的解码器' },
  LoraLoader: { label: '加载 LoRA', purpose: '给主模型叠一层附加风格或能力' },
  LoraLoaderModelOnly: { label: '加载 LoRA', purpose: '给主模型叠一层附加风格或能力' },

  // ── 提示词 ──
  CLIPTextEncode: { label: '读懂提示词', purpose: '把提示词文字变成模型能用的条件' },
  TextEncodeQwenImageEditPlus: { label: '读懂提示词', purpose: '把提示词文字变成模型能用的条件' },
  TextEncodeQwenImageEditPlusAdvanced: {
    label: '读懂提示词',
    purpose: '把提示词文字变成模型能用的条件',
  },
  ConditioningConcat: { label: '拼条件', purpose: '把多段条件接在一起' },

  // ── 采样 ──
  KSampler: { label: '采样出图', purpose: '按提示词一步步画出画面' },
  SamplerCustomAdvanced: { label: '采样出图', purpose: '按提示词一步步画出画面' },
  KSamplerSelect: { label: '选采样器', purpose: '决定用哪种算法一步步画' },
  BasicScheduler: { label: '采样排程', purpose: '决定每一步怎么走' },
  BasicGuider: { label: '采样引导', purpose: '把条件交给采样器' },
  RandomNoise: { label: '随机噪声', purpose: '起点噪声，同一个种子出同一张画面' },
  ModelSamplingAuraFlow: { label: '采样设置', purpose: '调整采样的偏移与方式' },
  CFGNorm: { label: '强度归一', purpose: '把提示词影响力的强度统一一下' },
  EmptyLatentImage: { label: '空白画布', purpose: '先造一张空白画布当起点' },

  // ── 编解码 ──
  VAEEncode: { label: '编码画面', purpose: '把图片压成模型能处理的形式' },
  VAEDecode: { label: '解码画面', purpose: '把模型结果还原成能看的画面' },
  VAEDecodeAudio: { label: '解码音频', purpose: '把模型结果还原成能听的音频' },

  // ── 尺寸 ──
  ResolutionSelector: { label: '选分辨率', purpose: '决定画面的宽高比与总像素' },
  ResizeImageMaskNode: { label: '调整尺寸', purpose: '改变图片的尺寸或像素量' },
  ImageScale: { label: '缩放图片', purpose: '改变图片的尺寸' },

  // ── 分支与数值 ──
  ComfySwitchNode: { label: '二选一', purpose: '按开关在两条路里挑一条走' },
  ComfyMathExpression: { label: '算式', purpose: '按公式算出一个数' },
  PrimitiveFloat: { label: '数字', purpose: '一个可以手填的数' },
  PrimitiveInt: { label: '整数', purpose: '一个可以手填的整数' },
  PrimitiveBoolean: { label: '开关', purpose: '一个可以打开关掉的选项' },
  PrimitiveString: { label: '文本框', purpose: '一个可以手填的文字' },
};

/** 常见字段名管什么 */
const FIELD_LABEL: Record<string, string> = {
  prompt: '提示词',
  negative: '负提示词',
  negative_prompt: '负提示词',
  text: '文字',
  value: '数值',
  seed: '随机种子',
  noise_seed: '随机种子',
  steps: '采样步数',
  cfg: '提示词强度',
  guidance: '引导强度',
  denoise: '重绘幅度',
  denoise_strength: '重绘幅度',
  sampler_name: '采样器',
  scheduler: '采样排程',
  aspect_ratio: '画幅',
  width: '宽',
  height: '高',
  megapixels: '像素量',
  fps: '帧率',
  frame_rate: '帧率',
  duration: '时长',
  seconds: '时长',
  length: '时长',
  filename_prefix: '文件名前缀',
  format: '格式',
  codec: '编码',
  bit_depth: '位深',
  color_space: '色彩空间',
  expression: '表达式',
  strength: '强度',
  strength_model: '强度',
  shift: '偏移',
  sampling: '采样方式',
  type: '类型',
  image: '图片',
  upload: '上传方式',
  device: '运行设备',
  weight_dtype: '权重精度',
  resize_type: '缩放方式',
  scale_method: '缩放算法',
  pre_cfg: '前置归一',
  unet_name: '主模型文件',
  clip_name: '文本模型文件',
  vae_name: '解码模型文件',
  lora_name: 'LoRA 文件',
  // 连线接口名：这些是节点之间的输出端口
  model: '模型',
  vae: '解码器',
  clip: '文本模型',
  latent: '潜空间',
  latent_image: '潜空间画面',
  pixels: '像素',
  samples: '采样结果',
  conditioning: '条件',
  positive: '正向条件',
  sigmas: '步长表',
  noise: '初始噪声',
  guider: '引导',
  sampler: '采样器',
  switch: '开关',
  on_true: '开时走这路',
  on_false: '关时走这路',
};

/**
 * 节点的中文名。
 *
 * 优先级：
 *   1. 标题里带中文的（工作流作者自己写的标题，最有信息量）
 *   2. 词典里的中文名
 *   3. 工作流给的标题（可能是英文的，如 `Boolean (Enable Lightning LoRA)`）
 *   4. 原始类型名
 *
 * 第 3 条排在词典后面，是因为 `Boolean (Enable Lightning LoRA)` 这种标题
 * 一眼能看出这个开关是干嘛的，比笼统的「开关」强；但英文标题又不如中文直观，
 * 所以带中文的标题一律优先。
 */
export function nodeLabel(classType: string, title?: string): string {
  const text = (title ?? '').trim();
  if (text && /[一-鿿]/.test(text)) return text;

  // 「数字」「开关」这类泛称，遇到有实义的标题就用标题
  if (isGenericLabel(classType) && text && text !== classType) {
    return translateTitle(text);
  }

  const hit = NODE_GLOSSARY[classType];
  if (hit) return hit.label;

  if (text) return translateTitle(text);
  return classType;
}

/** 这些节点类型的词典名太泛（「数字」「开关」），具体信息得从标题里找 */
function isGenericLabel(classType: string): boolean {
  return /^Primitive(Float|Int|Boolean|String)$/.test(classType);
}

/**
 * 工作流作者常写在节点标题里的几个词，整词对不上就翻不了。
 * 只收这几个高频的，不做通用翻译。
 */
const TITLE_WORDS: Record<string, string> = {
  steps: '步数',
  step: '步数',
  cfg: '提示词强度',
  guidance: '引导强度',
  duration: '时长',
  seconds: '时长',
  seed: '种子',
  fps: '帧率',
  strength: '强度',
  denoise: '重绘幅度',
};

/**
 * 把标题里常见的英文说法翻成中文。
 *
 * 只翻固定的几样，不做通用翻译：
 *   `Boolean (Enable Lightning LoRA)` → `启用 Lightning LoRA（开关）`
 *   `Int (Steps)` → `步数（整数）`
 *   `Enable Lightning LoRA?` → `启用 Lightning LoRA`
 *
 * 翻不动的原样保留——模型名、LoRA 名这些专有词本来就该照原样显示。
 */
export function translateTitle(title: string): string {
  const text = title.trim();

  // 括号里包着的：取里面的内容，外面补上类型说明
  const inner = text.match(/^[^(（]*[(（](.+)[)）]$/);
  if (inner) {
    const body = translateTitle(inner[1]);
    const kind = text.match(/^(Boolean|Float|Int|String)/i)?.[1];
    const suffix = kind === 'Boolean' ? '（开关）' : kind === 'Float' ? '（数值）' : kind === 'Int' ? '（整数）' : kind === 'String' ? '（文本）' : '';
    return suffix ? `${body}${suffix}` : body;
  }

  // 开头的 Enable / Disable / Use 之类
  const verb = text.match(/^(Enable|Disable|Use)\s+(.+?)[\s?]*$/i);
  if (verb) {
    const cn = verb[1].toLowerCase() === 'enable' ? '启用' : verb[1].toLowerCase() === 'disable' ? '禁用' : '使用';
    return `${cn} ${verb[2]}`;
  }

  // 整词就是常见参数名
  const mapped = TITLE_WORDS[text.toLowerCase()];
  if (mapped) return mapped;

  return text;
}

/**
 * 这个节点负责什么。
 *
 * 词典里有就翻；没有就按类型名的常见后缀猜个大概——猜不出就返回空串，
 * 让界面上留白，也不要编一段听起来像真的解释。
 */
export function nodePurpose(classType: string): string {
  const hit = NODE_GLOSSARY[classType];
  if (hit) return hit.purpose;

  if (/Loader/i.test(classType)) return '加载一样东西进来';
  if (/Save|Output/i.test(classType)) return '把结果输出出去';
  if (/Text|Prompt|Condition/i.test(classType)) return '处理提示词';
  if (/Sampler|Scheduler|Guider/i.test(classType)) return '参与采样';
  if (/VAE/i.test(classType)) return '处理画面的编解码';
  if (/Primitive/i.test(classType)) return '一个可以手填的值';
  if (/Switch|Math/i.test(classType)) return '计算与分支';
  return '';
}

/**
 * 字段的中文名。
 *
 * 词典里有就翻；没有就原样返回字段名——让用户至少认得出这是英文原字段。
 */
export function fieldLabel(field: string): string {
  return FIELD_LABEL[field] ?? field;
}

/** 常见采样器的算法名 → 说人话 */
const SAMPLER_LABEL: Record<string, string> = {
  euler: '欧拉',
  euler_ancestral: '欧拉·祖先采样',
  euler_cfg_pp: '欧拉·引导后期',
  dpmpp_2m: '二阶多步',
  dpmpp_2m_sde: '二阶多步·随机',
  dpmpp_3m_sde: '三阶多步·随机',
  dpmpp_sde: '多步·随机',
  dpm_2m: '二阶单步',
  dpm_2m_sde: '二阶单步·随机',
  dpm_2m_ancestral: '二阶单步·祖先采样',
  dpm_3m_sde: '三阶单步·随机',
  heun: '海恩',
  lms: '线性多步',
  lms_karras: '线性多步·Karras',
  ddim: '去噪扩散隐式模型',
  uni_pc: '预测校正',
  res_multistep: '多步重排序',
  normal: '普通',
  simple: '简单',
  karras: 'Karras',
  exponential: '指数',
  sg_uniform: '近似均匀',
  beta: 'Beta 分布',
};

/**
 * 采样器名的中文说法。
 *
 * ComfyUI 里的采样器名是英文算法名，用户看到 `res_multistep` 不明所以。
 * 词典里有就翻；没有就原样保留——算法名照原样写，方便对照官方文档。
 */
export function samplerLabel(name: string): string {
  const key = String(name ?? '').trim();
  const hit = SAMPLER_LABEL[key.toLowerCase()];
  return hit ? `${hit}（${key}）` : key;
}

/**
 * 值得让用户亲手调的旋钮：出片质量与画面规格相关的那些。
 *
 * 为什么只挑这几个：
 *   工作流里的字段有几十个，但绝大多数是 ComfyUI 的内部实现细节
 *   （权重精度、运行设备、上传方式……），摆出来只会让人更懵。
 *   真正影响成片的就是下面这些：画多少步、提示词多听话、用什么算法、
 *   出多宽多高、几帧每秒。
 *
 * 键是字段名，值是这个旋钮的中文名。
 */
export const TUNABLE_FIELDS: Record<string, string> = {
  steps: '采样步数',
  cfg: '提示词强度',
  guidance: '引导强度',
  denoise: '重绘幅度',
  denoise_strength: '重绘幅度',
  sampler_name: '采样器',
  scheduler: '采样排程',
  seed: '随机种子',
  noise_seed: '随机种子',
  fps: '帧率',
  shift: '偏移',
  megapixels: '像素量',
  width: '宽',
  height: '高',
};

/** 这个字段是不是用户该能调的旋钮 */
export function isTunable(field: string): boolean {
  return Object.prototype.hasOwnProperty.call(TUNABLE_FIELDS, field);
}

/** 旋钮的中文名 */
export function tunableLabel(field: string): string {
  return TUNABLE_FIELDS[field] ?? fieldLabel(field);
}
