// ComfyUI 工作流模板的对外操作：清单、导入、删除。
//
// 导入的麻烦在于：UI 格式要转成 API 格式，得靠 ComfyUI 的节点定义
// （widgets_values 的对齐顺序、control_after_generate 的双占位都靠它）。
// 所以导入这一步要能连上 ComfyUI——从配置里找那个 ComfyUI 视频服务来连。

import { loadConfig } from './config';
import type { Provider } from './config';
import { fetchObjectInfo } from './comfy-client';
import {
  deleteComfyWorkflow,
  importComfyWorkflow,
  listComfyWorkflows,
} from './comfy-workflows';
import type { ComfyWorkflowImportResult, ComfyWorkflowView } from '../shared/contract';
import { COMFY_REMOTE_PORT, ensureTunnel, parseSshTarget } from './comfy-tunnel';

/** 清单：统一成契约里的视图类型 */
export function comfyWorkflowViews(): ComfyWorkflowView[] {
  return listComfyWorkflows().map((item) => ({
    id: item.id,
    name: item.name,
    kind: item.kind,
    builtin: item.builtin,
    nodeCount: item.nodeCount,
  }));
}

/**
 * 找一个能用的 ComfyUI 连接地址。
 *
 * 优先用调用方给的（设置页里那个服务）；没给就从配置里找一个 ComfyUI 视频服务。
 * 返回值可能是 http(s):// 直连地址，也可能是 user@host 形式的 SSH 目标。
 */
function resolveConnection(sshHost: string | null): { target: string; direct: boolean } {
  const wanted = (sshHost ?? '').trim();
  if (wanted) return { target: wanted, direct: /^https?:\/\//i.test(wanted) };

  const config = loadConfig();
  const candidates = config.providers.filter(
    (provider): provider is Provider & { params: Provider['params'] } =>
      provider.kind === 'video' && provider.params.videoBackend === 'comfy',
  );
  for (const provider of candidates) {
    const target = (provider.params.comfySshHost ?? '').trim();
    if (target) return { target, direct: /^https?:\/\//i.test(target) };
  }

  throw new Error(
    '还不知道怎么连 ComfyUI。先在「设置 → 模型服务」里加一个本地 ComfyUI 的视频服务，填上 SSH 地址。',
  );
}

/**
 * 导入一个工作流文件。
 *
 * @param filePath 源文件路径
 * @param id 存成什么名字
 * @param sshHost 用哪个 ComfyUI 拿节点定义；不给就从配置里找
 */
export async function importComfyWorkflowFile(input: {
  filePath: string;
  id: string;
  sshHost?: string | null;
}): Promise<ComfyWorkflowImportResult> {
  const { target, direct } = resolveConnection(input.sshHost ?? null);

  let base: string;
  if (direct) {
    base = target.replace(/\/+$/, '');
  } else {
    const parsed = parseSshTarget(target);
    if (!parsed) {
      throw new Error(`SSH 地址不合法：${target}（要写成 user@host 或 user@host:端口）`);
    }
    base = await ensureTunnel(target, COMFY_REMOTE_PORT);
  }

  const objectInfo = await fetchObjectInfo(base);
  const result = importComfyWorkflow(input.filePath, input.id, objectInfo);

  return {
    id: result.id,
    kind: result.kind,
    nodeCount: result.nodeCount,
    warnings: result.warnings,
  };
}

/** 删一个模板，返回删完之后的清单 */
export function removeComfyWorkflow(id: string): ComfyWorkflowView[] {
  deleteComfyWorkflow(id);
  return comfyWorkflowViews();
}
