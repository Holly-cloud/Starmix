// 槽位绑定：用户指定「提示词填到哪个位置」「画幅填到哪个位置」。
//
// 存哪儿：跟工作流并排的 <id>.slots.json。
// 为什么不塞进工作流本身——工作流要是纯 API 格式才能提交给 ComfyUI，
// 塞进别的字段会被当成节点参数。sidecar 互不干扰。
//
// 内置模板的绑定存哪：内置模板在程序目录里（只读），所以它们的绑定
// 存到用户目录的 <id>.slots.json——同名即覆盖，跟技能那套规矩一致。

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { SlotBindings } from '../../shared/comfy-slots';
import { comfyWorkflowsDir } from './comfy-workflows';

/** 绑定文件放在哪 */
export function slotBindingsPath(id: string): string {
  return path.join(comfyWorkflowsDir(), `${id}.slots.json`);
}

/** 读绑定；没有就返回 null（表示「按自动匹配」） */
export function loadSlotBindings(id: string): SlotBindings | null {
  const file = slotBindingsPath(id);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object') return null;
    return sanitizeBindings(raw as Record<string, unknown>);
  } catch {
    // 绑定文件坏了不该拖垮生成：当作没绑定
    return null;
  }
}

/** 写绑定 */
export function saveSlotBindings(id: string, bindings: SlotBindings): void {
  const dir = comfyWorkflowsDir();
  mkdirSync(dir, { recursive: true });
  const cleaned = sanitizeBindings(bindings as Record<string, unknown>);
  writeFileSync(slotBindingsPath(id), JSON.stringify(cleaned, null, 2), 'utf8');
}

/** 清掉绑定，回到自动匹配 */
export function clearSlotBindings(id: string): void {
  const file = slotBindingsPath(id);
  if (existsSync(file)) {
    // 用 rm 而不是写空文件：空文件也算「有绑定」，语义上不对
    rmSync(file, { force: true });
  }
}

/** 只接受合法的绑定：语义名 + 节点 id + 字段名 */
function sanitizeBindings(raw: Record<string, unknown>): SlotBindings {
  const KINDS = new Set([
    'prompt',
    'negative',
    'duration',
    'aspect',
    'width',
    'height',
    'seed',
    'reference',
  ]);
  const out: SlotBindings = {};
  for (const [kind, value] of Object.entries(raw)) {
    if (!KINDS.has(kind)) continue;
    if (!value || typeof value !== 'object') continue;
    const entry = value as { nodeId?: unknown; field?: unknown };
    if (typeof entry.nodeId !== 'string' || !entry.nodeId) continue;
    if (typeof entry.field !== 'string' || !entry.field) continue;
    out[kind as keyof SlotBindings] = { nodeId: entry.nodeId, field: entry.field };
  }
  return out;
}
