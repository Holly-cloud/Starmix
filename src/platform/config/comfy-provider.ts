// 从服务配置里找出「导入/测试工作流时该连哪台 ComfyUI」。
//
// 为什么放在配置层：这是服务选择，不是工作流管理。
// 调用方可能明确给了地址，也可能只给了服务 id，剩下的回退顺序
// （指定服务 → 当前视频服务 → 首个 ComfyUI 服务）属于配置语义。

import { loadConfig } from './config';
import type { Provider } from './config';

/**
 * 返回 ComfyUI 连接目标。
 * 可能是 http(s):// 直连地址，也可能是 user@host 形式的 SSH 目标。
 */
export function resolveComfyProviderTarget(
  target: string | null,
  providerId: string | null,
): string {
  if (target?.trim()) return target.trim();
  const config = loadConfig();
  const candidates = config.providers.filter(
    (provider): provider is Provider =>
      provider.kind === 'video' && provider.params.videoBackend === 'comfy',
  );
  const provider = providerId
    ? candidates.find((item) => item.id === providerId)
    : candidates.find((item) => item.id === config.videoProviderId) ?? candidates[0];
  if (providerId && !provider) throw new Error('选择的 ComfyUI 服务不存在，请重新选择');
  if (provider?.params.comfySshHost) return provider.params.comfySshHost;
  throw new Error(
    '请先在「设置 → 模型服务」添加 ComfyUI 视频服务，连接方式选 HTTP 直连，地址填 http://127.0.0.1:8188；远程机器也可使用 SSH 隧道',
  );
}
