// ComfyUI 工作流模板的管理：清单、导入、删除。
//
// 存的是什么格式：API 格式（ComfyUI 的 /prompt 只吃这个）。
// 导入时如果拿到的是 UI 格式（ComfyUI 桌面版导出的那种，带 nodes/links 数组），
// 就在这里转一次，转完存 API 格式——运行时不再碰 UI 格式。
//
// 目录规矩和技能一样：内置模板在 resources/ 下当底，用户目录里的同名优先。

import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ApiWorkflow, ObjectInfo } from '../../shared/comfyui-workflow';
import { uiToApi } from '../../shared/comfyui-workflow';
import { userDataRoot } from '../core/app-paths';

/** 用户目录：放自己的工作流模板 */
export function comfyWorkflowsDir(): string {
  return path.join(userDataRoot(), 'comfy-workflows');
}

/**
 * 内置模板目录（打包后是 process.resourcesPath/comfy-workflows）。
 * 和技能一样：内置的当底，用户目录里的优先。
 */
export function builtinWorkflowsDir(): string | null {
  // Electron 不可用时（自检脚本）退回当前目录
  const packaged = app?.isPackaged ?? false;
  const appPath = app?.getAppPath?.() ?? process.cwd();
  const candidates = packaged
    ? [path.join(process.resourcesPath, 'comfy-workflows')]
    : [
        path.join(appPath, 'resources', 'comfy-workflows'),
        path.join(process.cwd(), 'resources', 'comfy-workflows'),
      ];
  return candidates.find((dir) => existsSync(dir)) ?? null;
}

/** 工作流模板清单里的一项 */
export interface ComfyWorkflowInfo {
  id: string;
  name: string;
  /** 这个模板是不是视频工作流（决定能不能用于「画」） */
  kind: 'image' | 'video' | 'unknown';
  /** 内置的还是用户自己的 */
  builtin: boolean;
  /** 节点数，用来让人一眼看出工作流的分量 */
  nodeCount: number;
}

/** 模板清单：用户目录优先（能覆盖内置的同名模板） */
export function listComfyWorkflows(): ComfyWorkflowInfo[] {
  const seen = new Set<string>();
  const out: ComfyWorkflowInfo[] = [];

  for (const [dir, builtin] of [
    [comfyWorkflowsDir(), false],
    [builtinWorkflowsDir(), true],
  ] as const) {
    if (!dir || !existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const id = name.replace(/\.json$/, '');
      if (seen.has(id)) continue;
      seen.add(id);
      try {
        const raw = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Record<string, unknown>;
        const api = unwrapApi(raw);
        out.push({
          id,
          name: id,
          kind: classifyWorkflow(api),
          builtin,
          nodeCount: Object.keys(api).length,
        });
      } catch {
        out.push({ id, name: id, kind: 'unknown', builtin, nodeCount: 0 });
      }
    }
  }
  return out;
}

/** 从工作流里看出是图还是视频：看有没有视频输出节点 */
export function classifyWorkflow(api: Record<string, unknown>): 'image' | 'video' | 'unknown' {
  const types = Object.values(api)
    .map((node) => (node as { class_type?: string } | null)?.class_type ?? '')
    .join(' ');
  if (/VHS_VideoCombine|VideoCombine|SaveVideo|VideoHelper/i.test(types)) return 'video';
  if (/SaveImage|SaveAnimated/i.test(types)) return 'image';
  return 'unknown';
}

/**
 * 取出工作流本体。
 * 存的时候可以直接是 API 格式，也可以是 { prompt: {...} } 包一层。
 */
export function unwrapApi(raw: unknown): ApiWorkflow {
  if (!raw || typeof raw !== 'object') return {};
  const record = raw as Record<string, unknown>;
  if ('prompt' in record && record.prompt && typeof record.prompt === 'object') {
    return record.prompt as ApiWorkflow;
  }
  return record as ApiWorkflow;
}

/** 读一个模板的 API 格式内容 */
export function loadComfyWorkflow(id: string): ApiWorkflow {
  const candidates = [
    path.join(comfyWorkflowsDir(), `${id}.json`),
    ...(builtinWorkflowsDir() ? [path.join(builtinWorkflowsDir()!, `${id}.json`)] : []),
  ];
  const file = candidates.find((item) => existsSync(item));
  if (!file) {
    throw new Error(`找不到 ComfyUI 工作流「${id}」，在 ${comfyWorkflowsDir()} 里放一个 ${id}.json`);
  }
  const api = unwrapApi(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  if (!api || typeof api !== 'object' || !Object.keys(api).length) {
    throw new Error(`工作流「${id}」是空的`);
  }
  return api;
}

/** 导入结果 */
export interface ComfyWorkflowImportResult {
  id: string;
  /** 存到哪了 */
  path: string;
  kind: 'image' | 'video' | 'unknown';
  nodeCount: number;
  /** 转换过程中的提醒（比如某个节点类型没认出来） */
  warnings: string[];
}

/**
 * 导入一个工作流文件。
 *
 * 两种输入都收：
 *   - API 格式（顶层是 { "1": { class_type, inputs } }）→ 直接存
 *   - UI 格式（顶层有 nodes 数组）→ 用 object_info 转成 API 格式再存
 *
 * object_info 是 ComfyUI 的节点定义。转 UI 格式时必须要它：
 * widgets_values 的对齐顺序、control_after_generate 的双占位，都靠它才准。
 * 没有它也能转，但可能把 sampler_name 之类的值填错位置。
 */
export function importComfyWorkflow(
  filePath: string,
  id: string,
  objectInfo: ObjectInfo | null,
): ComfyWorkflowImportResult {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id)) {
    throw new Error('工作流名字只能用字母、数字、下划线和短横线');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  } catch (cause) {
    throw new Error(`这个文件不是 JSON：${cause instanceof Error ? cause.message : String(cause)}`);
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error('这个文件的内容不是工作流');
  }

  const warnings: string[] = [];
  let api: ApiWorkflow;

  const isUiFormat = Array.isArray((raw as { nodes?: unknown }).nodes);
  if (isUiFormat) {
    if (!objectInfo) {
      throw new Error(
        '转 UI 格式的工作流需要 ComfyUI 的节点定义。先确认 ComfyUI 连得上，再导入一次。',
      );
    }
    const result = uiToApi(raw as Parameters<typeof uiToApi>[0], objectInfo);
    api = result.api;
    warnings.push(...result.warnings);
  } else {
    api = unwrapApi(raw);
  }

  if (!Object.keys(api).length) {
    throw new Error('这个工作流里没有节点');
  }

  // 注释节点（MarkdownNote）不在 object_info 里，提交给 ComfyUI 会被拒
  for (const [nodeId, node] of Object.entries(api)) {
    if (node?.class_type === 'MarkdownNote') delete api[nodeId];
  }

  const dir = comfyWorkflowsDir();
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${id}.json`);
  writeFileSync(target, JSON.stringify(api, null, 2), 'utf8');

  // 覆盖导入等于换了份工作流：旧的槽位绑定和参数改动都作废。
  // 留着的话，键还能对上就会静默生效，用户会莫名看到旧值。
  rmSync(path.join(dir, `${id}.slots.json`), { force: true });
  rmSync(path.join(dir, `${id}.params.json`), { force: true });

  return {
    id,
    path: target,
    kind: classifyWorkflow(api),
    nodeCount: Object.keys(api).length,
    warnings,
  };
}

/** 删除一个用户自己的模板。内置的不给删。 */
export function deleteComfyWorkflow(id: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id)) {
    throw new Error('工作流名字不合法');
  }
  const file = path.join(comfyWorkflowsDir(), `${id}.json`);
  if (!existsSync(file)) {
    throw new Error('这个工作流不在你的目录里，删不了');
  }
  rmSync(file, { force: true });
  // 删工作流要连它的 sidecar 一起删：留着就是认不出归属的孤儿文件
  rmSync(path.join(comfyWorkflowsDir(), `${id}.slots.json`), { force: true });
  rmSync(path.join(comfyWorkflowsDir(), `${id}.params.json`), { force: true });
}
