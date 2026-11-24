// ComfyUI 的协议细节：与「怎么连、怎么传」有关的部分放这里。
//
// 为什么单独拆：画幅要读它的节点定义（object_info 里的下拉选项），
// 首帧图要先传上去。这些都与「工作流里填哪个字段」无关，
// 假服务自检（scripts 里起一个假 ComfyUI）也能直接复用。

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ObjectInfo } from './comfy-ui-to-api';

/** 拉一次节点定义；拿不到就返回 null（由调用方决定怎么报） */
export async function fetchObjectInfo(base: string): Promise<ObjectInfo | null> {
  try {
    const response = await fetch(`${base}/object_info`, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    return (await response.json()) as ObjectInfo;
  } catch {
    return null;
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
