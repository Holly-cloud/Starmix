// 参数覆盖：用户在工作流面板里亲手改的参数值。
//
// 存哪儿：跟工作流并排的 <id>.params.json，形如
//   { "sg79dd8a95_124": { "steps": 12 } }
//
// 为什么不直接改工作流文件：
//   - 内置模板在程序目录里，打包后只读，改不动；
//   - 改原文件就回不到原样了，想「恢复默认」得重新导入一次。
//   sidecar 只存差异，清掉即复原——和槽位绑定（<id>.slots.json）一个路子。

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ApiWorkflow } from '../../shared/comfyui-workflow';
import { comfyWorkflowsDir, loadComfyWorkflow } from './comfy-workflows';

/** 节点 id → 字段名 → 改后的值 */
export type ParamOverrides = Record<string, Record<string, unknown>>;

/** 覆盖文件放在哪 */
export function paramsPath(id: string): string {
  return path.join(comfyWorkflowsDir(), `${id}.params.json`);
}

/** 界面上判断「这一行改过没有」用的键 */
export function paramKey(nodeId: string, field: string): string {
  return `${nodeId}.${field}`;
}

/** 读覆盖；没有就返回空表 */
export function loadParamOverrides(id: string): ParamOverrides {
  const file = paramsPath(id);
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return sanitize(raw);
  } catch {
    // 文件坏了不该拖垮界面：当作没改过
    return {};
  }
}

/** 摊平成一层的键值表，给界面判断哪几行改过 */
export function flattenOverrides(overrides: ParamOverrides): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [nodeId, fields] of Object.entries(overrides)) {
    for (const [field, value] of Object.entries(fields)) {
      out[paramKey(nodeId, field)] = value;
    }
  }
  return out;
}

/**
 * 改一个参数。
 *
 * 值要按原值的类型收一遍：原值是数字就不能存成字符串，
 * 否则提交给 ComfyUI 时类型对不上（`steps: "8"` 会被拒）。
 * 传回来的值与原值相同，就等于没改，直接从覆盖里删掉。
 *
 * @returns 改完之后的覆盖表
 */
export function saveParamOverride(
  id: string,
  input: { nodeId: string; field: string; value: unknown },
): ParamOverrides {
  const api = loadWorkflowForOverrides(id);
  const node = api[input.nodeId];
  if (!node) throw new Error(`工作流里没有「${input.nodeId}」这个节点`);

  const inputs = node.inputs ?? {};
  if (!(input.field in inputs)) {
    throw new Error(`节点「${input.nodeId}」没有「${input.field}」这个参数`);
  }
  const current = inputs[input.field];
  if (isLink(current)) {
    throw new Error('这个参数的值由上游节点给，改不了。要改得改上游那个节点。');
  }

  const value = coerce(current, input.value, input.field);
  const overrides = loadParamOverrides(id);

  if (sameValue(current, value)) {
    // 改回原值 = 没改，别在文件里留一条无意义的记录
    delete overrides[input.nodeId]?.[input.field];
    if (overrides[input.nodeId] && !Object.keys(overrides[input.nodeId]).length) {
      delete overrides[input.nodeId];
    }
    writeOverrides(id, overrides);
    return overrides;
  }

  overrides[input.nodeId] = { ...(overrides[input.nodeId] ?? {}), [input.field]: value };
  writeOverrides(id, overrides);
  return overrides;
}

/** 把一个参数恢复成工作流里的原值 */
export function clearParamOverride(
  id: string,
  input: { nodeId: string; field: string },
): ParamOverrides {
  const overrides = loadParamOverrides(id);
  const fields = overrides[input.nodeId];
  if (fields) {
    delete fields[input.field];
    if (!Object.keys(fields).length) delete overrides[input.nodeId];
    writeOverrides(id, overrides);
  }
  return overrides;
}

/** 把这个工作流改过的参数全部还原 */
export function clearAllParamOverrides(id: string): void {
  const file = paramsPath(id);
  if (existsSync(file)) {
    // 用删文件而不是写空表：空表也算「有覆盖文件」，语义上不对
    rmSync(file, { force: true });
  }
}

/**
 * 把改过的值盖到工作流上，返回一份新的工作流。
 *
 * 键对不上的直接跳过——工作流重新导入过之后节点 id 可能变了，
 * 这条覆盖就失效了，不该让它把整份工作流弄坏。
 */
export function applyParamOverrides(api: ApiWorkflow, overrides: ParamOverrides): ApiWorkflow {
  const entries = Object.entries(overrides);
  if (!entries.length) return api;

  // 工作流是纯 JSON，深拷贝一份再改，别动调用方手里那份
  const copy = JSON.parse(JSON.stringify(api)) as ApiWorkflow;
  for (const [nodeId, fields] of entries) {
    const node = copy[nodeId];
    if (!node) continue;
    for (const [field, value] of Object.entries(fields)) {
      if (!(field in (node.inputs ?? {}))) continue;
      if (isLink(node.inputs[field])) continue;
      node.inputs[field] = value;
    }
  }
  return copy;
}

// ── 内部 ────────────────────────────────────────────────────────────

/** 读工作流本体；只用来对原值类型，不做别的 */
function loadWorkflowForOverrides(id: string): ApiWorkflow {
  return loadComfyWorkflow(id);
}

function writeOverrides(id: string, overrides: ParamOverrides): void {
  if (!Object.keys(overrides).length) {
    clearAllParamOverrides(id);
    return;
  }
  const dir = comfyWorkflowsDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(paramsPath(id), JSON.stringify(overrides, null, 2), 'utf8');
}

/** 值是连线时写成 [上游节点ID, 输出口序号] */
function isLink(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string';
}

/** 按原值的类型收一遍用户输入 */
function coerce(original: unknown, raw: unknown, field: string): unknown {
  if (typeof original === 'number') {
    const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(num)) throw new Error(`「${field}」要填数字`);
    return num;
  }
  if (typeof original === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    return raw === 'true' || raw === 1 || raw === '1';
  }
  if (typeof original === 'string') {
    if (typeof raw !== 'string') throw new Error(`「${field}」要填文本`);
    return raw;
  }
  throw new Error(`「${field}」这种类型的参数这里改不了`);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) < 1e-9;
  }
  return a === b;
}

/** 只接受「节点 id → 字段 → 字面量」这一形状 */
function sanitize(raw: unknown): ParamOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: ParamOverrides = {};
  for (const [nodeId, fields] of Object.entries(raw as Record<string, unknown>)) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) continue;
    const clean: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(fields as Record<string, unknown>)) {
      const type = typeof value;
      if (type === 'string' || type === 'number' || type === 'boolean') clean[field] = value;
    }
    if (Object.keys(clean).length) out[nodeId] = clean;
  }
  return out;
}
