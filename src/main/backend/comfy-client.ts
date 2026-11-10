// ComfyUI 的协议细节：与「工作流模板」「视频后端」都无关的部分放这里。
//
// 为什么单独拆：清单管理（要连 ComfyUI 读节点定义）与视频生成（要提交工作流）
// 是两件事，但都要用到同一套「怎么跟 ComfyUI 说话」。放在一处，
// 假服务自检（scripts 里起一个假 ComfyUI）也能直接复用。

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { normalizeComfyConnection } from '../../shared/comfy-connection';
import type { ObjectInfo } from '../../shared/comfyui-workflow';

/**
 * 连接地址写成了 http(s):// 就直连，没写就交回给调用方走 SSH 隧道。
 *
 * ComfyUI 就跑在本机或已有可访问的 HTTP 地址时直接连接；
 * 只有填写 SSH 目标时才需要隧道。
 */
export function directBaseOf(target: string): string | null {
  const text = (target ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return null;
  return normalizeComfyConnection(text);
}

/** 拉一次节点定义；拿不到就返回 null（不阻断生成） */
export async function fetchObjectInfo(base: string): Promise<ObjectInfo | null> {
  try {
    const response = await fetch(`${base}/object_info`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    return (await response.json()) as ObjectInfo;
  } catch {
    return null;
  }
}

/** ComfyUI 版本号；拿不到就 null */
export async function fetchComfyVersion(base: string): Promise<string | null> {
  try {
    const response = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return null;
    const stats = (await response.json()) as { system?: { comfyui_version?: string } };
    return stats.system?.comfyui_version ?? null;
  } catch {
    return null;
  }
}

/**
 * 这张图在不在 ComfyUI 的 input 目录里。
 *
 * 工作流里常带着作者机器上的文件名，直接提交会让 ComfyUI 整份拒绝
 * （400 prompt_outputs_failed_validation）。提交前问一声，缺的就别带上。
 * 探测本身失败时按「在」处理：宁可保留原样，也不要因为网络抖动删掉用户的工作流结构。
 */
export async function comfyImageExists(base: string, name: string): Promise<boolean> {
  try {
    const response = await fetch(
      `${base}/view?filename=${encodeURIComponent(name)}&type=input`,
      { signal: AbortSignal.timeout(8_000) },
    );
    await response.body?.cancel();
    return response.status !== 404;
  } catch {
    return true;
  }
}


/**
 * 把一张图传到 ComfyUI。
 *
 * ComfyUI 的 LoadImage 节点要的是「已经存在于它的 input 目录里的文件名」，
 * 所以本地路径得先上传过去。传完返回它那边的文件名。
 *
 * @param base ComfyUI 地址
 * @param filePath 本地图片的绝对路径
 * @param uploadType 传到 ComfyUI 的哪个目录（input / temp）
 */
export async function uploadComfyImage(
  base: string,
  filePath: string,
  uploadType: 'input' | 'temp' = 'input',
): Promise<string> {
  const bytes = await readFile(filePath);
  const name = path.basename(filePath);

  // 用 FormData + Blob：Node 18+ 内置，不用装依赖
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name);
  form.append('type', uploadType);
  form.append('overwrite', 'true');

  const response = await fetch(`${base}/upload/image`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new Error(`上传图片失败（HTTP ${response.status}）`);
  }
  const result = (await response.json()) as { name?: string; subfolder?: string };
  const uploaded = result.name ?? name;
  // 有子目录时 LoadImage 要写成 "子目录/文件名"
  return result.subfolder ? `${result.subfolder}/${uploaded}` : uploaded;
}
