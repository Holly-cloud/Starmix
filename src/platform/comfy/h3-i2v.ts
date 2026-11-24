// 内置工作流：MiniMax H3 图生视频。
//
// 只有这一套。文件在 resources/comfy-workflows/minimax_h3_i2v.json（API 格式），
// 由 `npm run workflow:build` 从 design/comfy/ 里的桌面版文件转出来，
// 转换与剪枝规则见 scripts/tools/build-h3-workflow.mjs。
//
// 规矩：**文件里的值就是默认值**，Starmix 只写六个位置。
// 这六个位置按「节点类型 + 标题 + 连线语义」找，不写死节点 id——
// 工作流重新生成之后 id 会变，标题和接线不会。
//
//   时长      PrimitiveFloat（标题含 duration）的 value
//             ↓ ComfyMathExpression 把秒换成帧数（向下游传，别直接改）
//   提示词    MiniMaxH3ImageToVideo 的 prompt
//   首帧图    LoadImage 的 image（经 MiniMaxH3ImageToVideo.first_frame 回溯）
//   画幅      ResolutionSelector 的 aspect_ratio
//   加速模式  PrimitiveBoolean（标题含 Lightning/turbo）的 value
//   加速步数  加速开关驱动的 If/Else Switch (Steps) 的 on_true 分支（PrimitiveInt.value）
//
// 另外两件事不能碰：MiniMaxH3ImageToVideo 的 width/height/length 是连线，
// 想改只能改上游；关掉加速时走的是 switch 的 on_false（另一路步数）。

import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ApiWorkflow, ObjectInfo } from './comfy-ui-to-api';

export const H3_WORKFLOW_ID = 'minimax_h3_i2v';
export const H3_WORKFLOW_NAME = 'MiniMax H3 图生视频';

/** 这套是图生视频，没有首帧图就无从生成。措辞只有一份，界面与后端共用 */
export const H3_NEEDS_FIRST_FRAME =
  '这一段的镜头还没有首帧图。当前视频工作流是图生视频（MiniMax H3），必须先有一张参考图才能生成。';

/** 一个可写的位置 */
export interface H3Target {
  nodeId: string;
  field: string;
}

export interface H3Targets {
  duration: H3Target;
  prompt: H3Target;
  image: H3Target;
  aspect: H3Target;
  turboMode: H3Target;
  /** 加速开启时用的步数 */
  turboSteps: H3Target;
  /** 加速关闭时实际走的另一路（只用于说明，不写） */
  turboStepsOff: { nodeId: string; value: number } | null;
}

export interface H3Values {
  prompt: string;
  durationSeconds: number;
  aspectRatio: string;
  /** ComfyUI 那边的文件名（已经上传好） */
  image: string;
  turboMode: boolean;
  turboSteps: number;
}

/** 写完之后实际改了哪儿，生成进度里照着说 */
export interface H3Filled {
  label: string;
  nodeId: string;
  field: string;
  value: unknown;
}

/** 连线值：[节点id, 输出口] */
function isLink(value: unknown): value is [string, number] {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
}

function titleOf(node: { _meta?: { title?: string } }): string {
  return node._meta?.title ?? '';
}

/** 结构不对时说同一句话：这不是用户能修的问题，得重新生成文件 */
function broken(what: string, hint: string): Error {
  return new Error(
    `内置视频工作流结构变了：找不到「${what}」节点（${hint}）。用 npm run workflow:build 重新生成 resources/comfy-workflows/${H3_WORKFLOW_ID}.json`,
  );
}

/**
 * 内置工作流文件路径。
 * 打包后是 process.resourcesPath/comfy-workflows，开发态在仓库 resources/ 下。
 */
export function builtinWorkflowPath(): string {
  const packaged = app?.isPackaged ?? false;
  const appPath = app?.getAppPath?.() ?? process.cwd();
  const dirs = packaged
    ? [path.join(process.resourcesPath, 'comfy-workflows')]
    : [
        path.join(appPath, 'resources', 'comfy-workflows'),
        path.join(process.cwd(), 'resources', 'comfy-workflows'),
      ];
  const file = dirs.map((dir) => path.join(dir, `${H3_WORKFLOW_ID}.json`)).find((item) => existsSync(item));
  if (!file) {
    throw new Error(`找不到内置视频工作流（${H3_WORKFLOW_ID}.json），安装包可能不完整`);
  }
  return file;
}

/** 读一份全新的工作流：调用方可以直接改，不会影响下一次生成 */
export function loadH3Workflow(): ApiWorkflow {
  const api = JSON.parse(readFileSync(builtinWorkflowPath(), 'utf8')) as ApiWorkflow;
  if (!api || typeof api !== 'object' || !Object.keys(api).length) {
    throw new Error('内置视频工作流是空的，安装包可能不完整');
  }
  return api;
}

/**
 * 找出六个可写位置。
 *
 * 找不到就抛错，不猜：猜错的后果是把提示词写进模型名那种字段，
 * 跑起来的报错离现场太远。
 */
export function resolveH3Targets(api: ApiWorkflow): H3Targets {
  const entries = Object.entries(api);

  // 提示词 + 首帧图的入口：MiniMax H3 那个节点
  const i2v = entries.find(([, node]) => node.class_type === 'MiniMaxH3ImageToVideo');
  if (!i2v) throw broken('MiniMax H3 图生视频', 'class_type = MiniMaxH3ImageToVideo');
  const [i2vId, i2vNode] = i2v;
  if (typeof i2vNode.inputs.prompt !== 'string') {
    throw broken('提示词', 'MiniMaxH3ImageToVideo.prompt 不是文本');
  }

  // 首帧图：从 first_frame 回溯到 LoadImage；没接线就取唯一的 LoadImage
  const loadImages = entries.filter(([, node]) => node.class_type === 'LoadImage');
  let imageId: string | null = null;
  const firstFrame = i2vNode.inputs.first_frame;
  if (isLink(firstFrame)) {
    const source = api[firstFrame[0]];
    if (source?.class_type === 'LoadImage') imageId = firstFrame[0];
  }
  if (!imageId && loadImages.length === 1 && !isLink(firstFrame)) imageId = loadImages[0][0];
  if (!imageId) throw broken('首帧图', 'LoadImage.image，且接到 MiniMaxH3ImageToVideo.first_frame');

  // 时长：PrimitiveFloat + 标题
  const duration = entries.find(
    ([, node]) =>
      node.class_type === 'PrimitiveFloat' &&
      /duration|时长/i.test(titleOf(node)) &&
      typeof node.inputs.value === 'number',
  );
  if (!duration) throw broken('时长', 'PrimitiveFloat，标题含 duration');

  // 画幅：ResolutionSelector 的下拉
  const aspect = entries.find(
    ([, node]) => node.class_type === 'ResolutionSelector' && typeof node.inputs.aspect_ratio === 'string',
  );
  if (!aspect) throw broken('画幅', 'ResolutionSelector.aspect_ratio');

  // 加速开关：PrimitiveBoolean + 标题
  const turbo = entries.find(
    ([, node]) =>
      node.class_type === 'PrimitiveBoolean' &&
      /lightning|turbo|加速|lora/i.test(titleOf(node)) &&
      typeof node.inputs.value === 'boolean',
  );
  if (!turbo) throw broken('加速开关', 'PrimitiveBoolean，标题含 Lightning / turbo');
  const [turboId] = turbo;

  // 加速步数：同一个开关还驱动着「模型」那道 switch，
  // 所以不能只凭「switch 接到这个布尔」就认定——要看 on_true 那边是不是数字。
  const stepsSwitch = entries.find(([, node]) => {
    if (node.class_type !== 'ComfySwitchNode') return false;
    if (!isLink(node.inputs.switch) || node.inputs.switch[0] !== turboId) return false;
    const onTrue = node.inputs.on_true;
    if (!isLink(onTrue)) return false;
    const source = api[onTrue[0]];
    return typeof source?.inputs.value === 'number';
  });
  if (!stepsSwitch) throw broken('加速步数', '由加速开关驱动的 If/Else Switch (Steps)');
  const [, switchNode] = stepsSwitch;
  const onTrue = switchNode.inputs.on_true as [string, number];
  const stepsNode = api[onTrue[0]];
  if (!stepsNode || typeof stepsNode.inputs.value !== 'number') {
    throw broken('加速步数', 'on_true 指向的 PrimitiveInt.value');
  }

  // 另一路步数只读出来说明用；读不到不算错
  const onFalse = switchNode.inputs.on_false;
  const offNode = isLink(onFalse) ? api[onFalse[0]] : undefined;
  const turboStepsOff =
    isLink(onFalse) && offNode && typeof offNode.inputs.value === 'number'
      ? { nodeId: onFalse[0], value: offNode.inputs.value }
      : null;

  return {
    duration: { nodeId: duration[0], field: 'value' },
    prompt: { nodeId: i2vId, field: 'prompt' },
    image: { nodeId: imageId, field: 'image' },
    aspect: { nodeId: aspect[0], field: 'aspect_ratio' },
    turboMode: { nodeId: turboId, field: 'value' },
    turboSteps: { nodeId: onTrue[0], field: 'value' },
    turboStepsOff: turboStepsOff ? { nodeId: turboStepsOff.nodeId, value: turboStepsOff.value } : null,
  };
}

/** 名字对不上就直说，别把提示词写进模型名字段 */
function assertLiteral(api: ApiWorkflow, target: H3Target, what: string): void {
  const node = api[target.nodeId];
  if (!node) throw broken(what, `节点 ${target.nodeId} 不存在`);
  if (isLink(node.inputs[target.field])) {
    throw broken(what, `${target.nodeId}.${target.field} 被连线接管了`);
  }
}

/**
 * 往工作流里写这六个值，返回实际改了哪儿。
 *
 * 关掉加速时走的是另一路步数（switch 的 on_false），这个事实放进 notes，
 * 由生成进度如实说出来——否则用户会以为自己设的步数生效了。
 */
export function applyH3Values(api: ApiWorkflow, values: H3Values): { filled: H3Filled[]; notes: string[] } {
  const targets = resolveH3Targets(api);
  const filled: H3Filled[] = [];
  const notes: string[] = [];

  const write = (label: string, target: H3Target, value: unknown): void => {
    assertLiteral(api, target, label);
    api[target.nodeId].inputs[target.field] = value;
    filled.push({ label, nodeId: target.nodeId, field: target.field, value });
  };

  write('首帧图', targets.image, values.image);
  write('提示词', targets.prompt, values.prompt);
  write('时长', targets.duration, values.durationSeconds);
  write('画幅', targets.aspect, values.aspectRatio);

  // 步数无论开关都写：关掉只是走上另一路，值还在，来回切不会丢
  const steps = Math.min(80, Math.max(1, Math.round(values.turboSteps)));
  write('加速模式', targets.turboMode, values.turboMode);
  write('加速步数', targets.turboSteps, steps);

  if (!values.turboMode && targets.turboStepsOff) {
    notes.push(`加速关闭，实际用 ${targets.turboStepsOff.value} 步；设的 ${steps} 步只在开启后生效`);
  }

  return { filled, notes };
}

/**
 * 从 object_info 里读画幅的完整选项串。
 *
 * ComfyUI 的 COMBO 是 `[['1:1 (Square)', …], {}]`，选项在第一个位置，
 * 不是 `.options`（早期代码就栽在这里，导致一直没匹配上）。
 */
export function resolutionAspectOptions(objectInfo: ObjectInfo | null | undefined): string[] {
  const spec =
    objectInfo?.ResolutionSelector?.input?.required?.aspect_ratio ??
    objectInfo?.ResolutionSelector?.input?.optional?.aspect_ratio;
  const list = Array.isArray(spec) ? spec[0] : null;
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * 把「16:9」这种比例对上工作流里的完整串（`16:9 (Widescreen)`）。
 * 对不上就返回 null，由调用方如实报错，不静默退回别的画幅。
 */
export function matchAspectOption(options: readonly string[], ratio: string): string | null {
  const wanted = String(ratio ?? '').replace(/\s/g, '');
  if (!wanted) return null;
  for (const option of options) {
    const text = option.replace(/\s/g, '');
    if (text === wanted || text.startsWith(`${wanted}(`)) return option;
  }
  return null;
}
