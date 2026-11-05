// ComfyUI 的协议细节：与「工作流模板」「视频后端」都无关的部分放这里。
//
// 为什么单独拆：清单管理（要连 ComfyUI 读节点定义）与视频生成（要提交工作流）
// 是两件事，但都要用到同一套「怎么跟 ComfyUI 说话」。放在一处，
// 假服务自检（scripts 里起一个假 ComfyUI）也能直接复用。

import type { ObjectInfo } from '../shared/comfyui-workflow';

/**
 * 连接地址写成了 http(s):// 就直连，没写就交回给调用方走 SSH 隧道。
 *
 * 为什么留这条：ComfyUI 默认只听 127.0.0.1:8188，所以多数情况要开隧道；
 * 但如果用户已经用端口转发把 8188 暴露出来了，或者 ComfyUI 就跑在本机，
 * 再套一层隧道反而是多余的折腾。
 */
export function directBaseOf(target: string): string | null {
  const text = (target ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return null;
  return text.replace(/\/+$/, '');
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
