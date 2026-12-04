// 创作画布视频节点需要的服务能力：画布只认「这条服务声明了什么」。
//
// 判据与提交层共用一套：已登记模型读 models.mjs，未登记读 caps.mjs 的兜底，
// ComfyUI 读本地工作流规则。画布拿这份数据渲染时长、分辨率、宽高比与参考帧角色，
// 提交时同一批判据再校验一次，避免界面允许的取值被接口拒掉。

import { capsOf, comfyCapsOf } from './caps.mjs';
import { videoModelOf } from './models.mjs';
import { isH3PromptModel } from './h3-prompt-state.mjs';

/**
 * @typedef {{
 *   minSeconds: number;
 *   maxSeconds: number;
 *   resolutions: string[];
 *   defaultResolution: string;
 *   ratios: string[];
 *   defaultRatio: string;
 *   resolutionMaxSeconds: Record<string, number>;
 *   frameRoles: ('first_frame' | 'last_frame')[];
 *   maxImageReferences: number;
 *   promptSkill: boolean;
 * }} CanvasVideoCapability
 */

/**
 * @param {{ model?: string | null; params?: { videoBackend?: string | null; videoMaxSeconds?: number | null } }} provider
 * @returns {CanvasVideoCapability}
 */
export function canvasVideoCapability(provider) {
  const backendId = provider?.params?.videoBackend ?? 'api';
  const modelName = String(provider?.model ?? '');

  if (backendId === 'comfy') {
    // ComfyUI 跑的是工作流：只吃一张图当首帧，没有独立首尾帧参数，
    // 因此不给首/尾帧角色——多给一个槽位，用户就会填一个用不上的素材。
    const caps = comfyCapsOf(provider?.params?.videoMaxSeconds);
    return {
      minSeconds: 1,
      maxSeconds: caps.maxSeconds,
      resolutions: [caps.resolution],
      defaultResolution: caps.resolution,
      ratios: ['16:9', '9:16'],
      defaultRatio: '16:9',
      resolutionMaxSeconds: {},
      frameRoles: [],
      maxImageReferences: 1,
      promptSkill: false,
    };
  }

  const known = videoModelOf(modelName);
  if (known) {
    return {
      minSeconds: known.minSeconds,
      maxSeconds: known.maxSeconds,
      resolutions: [...known.resolutions],
      defaultResolution: known.defaultResolution,
      ratios: [...known.ratios],
      defaultRatio: known.ratios[0] ?? '16:9',
      resolutionMaxSeconds: { ...known.resolutionMaxSeconds },
      frameRoles: known.inputs.firstLastFrame ? ['first_frame', 'last_frame'] : [],
      maxImageReferences: known.inputs.images,
      promptSkill: backendId === 'api' && isH3PromptModel(modelName),
    };
  }

  const caps = capsOf(modelName, provider?.params?.videoMaxSeconds);
  return {
    minSeconds: 1,
    maxSeconds: caps.maxSeconds,
    resolutions: [caps.resolution],
    defaultResolution: caps.resolution,
    // word 模式下 1:1 会被换算成横屏，干脆不列，免得选了不生效。
    ratios: caps.ratioMode === 'word' ? ['16:9', '9:16'] : ['16:9', '9:16', '1:1'],
    defaultRatio: '16:9',
    resolutionMaxSeconds: {},
    // 未登记模型不猜首尾帧：猜错要在提交后才报错，用户已经等了几分钟。
    frameRoles: [],
    maxImageReferences: 9,
    promptSkill: false,
  };
}
