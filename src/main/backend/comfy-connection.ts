import { normalizeComfyConnection } from '../../shared/comfy-connection';
import { COMFY_REMOTE_PORT, ensureTunnel } from './comfy-tunnel';

/** 导入、测试与生成使用同一个连接入口；HTTP 地址不会创建 SSH 隧道。 */
export async function resolveComfyBase(target: string | null): Promise<string> {
  const text = normalizeComfyConnection(target);
  if (/^https?:\/\//i.test(text)) return text;
  return ensureTunnel(text, COMFY_REMOTE_PORT);
}
