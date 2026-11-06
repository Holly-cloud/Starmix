// ComfyUI 工作流模板的对外操作：清单、导入、删除。
//
// 导入的麻烦在于：UI 格式要转成 API 格式，得靠 ComfyUI 的节点定义
// （widgets_values 的对齐顺序、control_after_generate 的双占位都靠它）。
// 所以导入这一步要能连上 ComfyUI——从配置里找那个 ComfyUI 视频服务来连。

import { loadConfig } from './config';
import type { Provider } from './config';
import { fetchObjectInfo } from './comfy-client';
import { clearSlotBindings, loadSlotBindings, saveSlotBindings } from './comfy-bindings';
import {
  deleteComfyWorkflow,
  importComfyWorkflow,
  listComfyWorkflows,
  loadComfyWorkflow,
} from './comfy-workflows';
import type {
  ComfyWorkflowDetail,
  ComfyWorkflowImportResult,
  ComfyWorkflowView,
} from '../shared/contract';
import { analyzeSlots, workflowNodeViews } from '../shared/comfy-slots';
import type { SlotBindings } from '../shared/comfy-slots';
import { describeOutcome, workflowDisplayName } from '../shared/comfy-outcome';
import { fieldLabel, nodeLabel, nodePurpose } from '../shared/comfy-glossary';
import { subgraphKeyOf } from '../shared/comfyui-workflow';
import { COMFY_REMOTE_PORT, ensureTunnel, parseSshTarget } from './comfy-tunnel';

/** 清单：统一成契约里的视图类型 */
export function comfyWorkflowViews(): ComfyWorkflowView[] {
  return listComfyWorkflows().map((item) => {
    let summary = '';
    let displayName = '';
    try {
      const api = loadComfyWorkflow(item.id);
      summary = describeOutcome(api, item.kind).summary;
      displayName = workflowDisplayName(api, item.kind);
    } catch {
      // 读不出来就留空，不让清单整个挂掉
      summary = '';
    }
    return {
      id: item.id,
      name: item.name,
      kind: item.kind,
      builtin: item.builtin,
      nodeCount: item.nodeCount,
      displayName,
      summary,
    };
  });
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


/**
 * 工作流详情：节点结构 + 槽位候选 + 当前绑定。
 *
 * 界面用它来画「这个工作流长什么样、参数会填到哪儿」。
 * object_info 拿不到也能看——只是画幅的下拉候选列表会少几个。
 */
export async function comfyWorkflowDetail(id: string): Promise<ComfyWorkflowDetail> {
  const api = loadComfyWorkflow(id);
  const info = listComfyWorkflows().find((item) => item.id === id);

  // 有连接就顺手拉节点定义：画幅候选列表要用
  let objectInfo = null;
  try {
    const connection = resolveConnection(null);
    const base = connection.direct
      ? connection.target.replace(/\/+$/, '')
      : await ensureTunnel(connection.target, COMFY_REMOTE_PORT);
    objectInfo = await fetchObjectInfo(base);
  } catch {
    // 连不上也不挡着：结构与槽位照样能看
    objectInfo = null;
  }

  const analysis = analyzeSlots(api, objectInfo);
  const bindings = loadSlotBindings(id);
  const outcome = describeOutcome(api, info?.kind ?? 'unknown');

  // 候选位置补上人话标签：界面上直接显示「读懂提示词 · 提示词」
  const candidates = {} as ComfyWorkflowDetail['candidates'];
  for (const [kind, list] of Object.entries(analysis.candidates)) {
    candidates[kind as keyof typeof candidates] = list.map((item) => ({
      ...item,
      nodeLabel: nodeLabel(item.classType, item.title),
      fieldLabel: fieldLabel(item.field),
    }));
  }

  // 节点清单也补上人话信息
  const nodes = workflowNodeViews(api, analysis).map((node) => ({
    ...node,
    label: nodeLabel(node.classType, node.title),
    purpose: nodePurpose(node.classType),
  }));

  // 连线来源显示中文名，而不是 sg1db9ada8_181 这种内部 id
  const nodeLabels: Record<string, string> = {};
  for (const node of nodes) nodeLabels[node.id] = node.label;

  return {
    id,
    kind: info?.kind ?? 'unknown',
    nodeCount: Object.keys(api).length,
    displayName: workflowDisplayName(api, info?.kind ?? 'unknown'),
    summary: outcome.summary,
    facts: outcome.facts,
    switches: outcome.switches,
    nodes,
    subgraphs: groupSubgraphs(nodes),
    nodeLabels,
    candidates,
    suggested: analysis.suggested,
    bindings: bindings ?? {},
    notes: analysis.notes,
  };
}

/**
 * 把子图内部的节点收成「一个子图」。
 *
 * 为什么这么做：子图在 ComfyUI 里本身就是一个最外层节点，
 * 只是存成 API 格式时被摊平了。界面上应该按「一个节点」呈现，
 * 而不是把里面 21 个零件平铺出来。
 *
 * 分组靠 id 前缀（`sg<8位>_`），摊平时留下的，见 `subgraphKeyOf`。
 */
function groupSubgraphs(nodes: ComfyWorkflowDetail['nodes']): ComfyWorkflowDetail['subgraphs'] {
  const groups = new Map<string, ComfyWorkflowDetail['nodes']>();

  for (const node of nodes) {
    const key = subgraphKeyOf(node.id);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }

  return [...groups.entries()].map(([key, list], index) => ({
    key,
    // 叫「子图 1」「子图 2」而不是编个名字：编名字会让人以为那是有依据的
    label: groups.size > 1 ? `子图 ${index + 1}` : '子图',
    nodeCount: list.length,
    paramCount: list.reduce(
      (sum, node) => sum + node.inputs.filter((input) => !input.linkedFrom).length,
      0,
    ),
    nodes: list,
  }));
}

/** 保存槽位绑定 */
export function writeComfySlotBindings(
  id: string,
  bindings: Record<string, { nodeId: string; field: string }>,
): void {
  saveSlotBindings(id, bindings as SlotBindings);
}

/** 清掉绑定 */
export function resetComfySlotBindings(id: string): void {
  clearSlotBindings(id);
}
