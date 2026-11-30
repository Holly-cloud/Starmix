import type { CreationCanvasNode } from '../../../../platform/contract';
import { videoModelOf } from '../../../../platform/video/models.mjs';
import { useCreationCanvas } from '../CreationCanvasContext';
import { nodeData } from '../model/types';

/**
 * 这个节点实际会用哪个视频服务、哪个模型、哪套能力。
 *
 * 与主进程 runVideo 的取法一致：节点选的模型优先，否则跟随服务；
 * ComfyUI 是工作流，没有模型能力表。
 */
export function useEffectiveVideoModel(node: CreationCanvasNode) {
  const actions = useCreationCanvas();
  const data = nodeData(node);
  const providers = actions.providers.filter((provider) => provider.kind === 'video');
  const providerId = typeof data.providerId === 'string' ? data.providerId : null;
  const provider =
    providers.find((item) => item.id === providerId) ??
    providers.find((item) => item.id === actions.videoProviderId) ??
    null;
  const nodeModel = typeof data.model === 'string' && data.model.trim() ? data.model : null;
  const modelName = nodeModel ?? provider?.model ?? '';
  const backend = provider?.params.videoBackend ?? 'api';
  const settings = backend === 'api' ? videoModelOf(modelName) : null;
  return { provider, providerId, nodeModel, modelName, backend, settings, isComfy: backend === 'comfy' };
}
