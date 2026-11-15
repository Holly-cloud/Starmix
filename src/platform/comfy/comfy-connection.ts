/** ComfyUI 连接地址；保留旧版 comfySshHost 字段存储，兼容已有服务。 */
export const DEFAULT_COMFY_URL = 'http://127.0.0.1:8188';
export type ComfyConnectionMode = 'http' | 'ssh';

export function comfyConnectionMode(target: string | null | undefined): ComfyConnectionMode {
  return target && !/^https?:\/\//i.test(target.trim()) ? 'ssh' : 'http';
}

export function normalizeComfyConnection(value: string | null | undefined): string {
  const text = (value ?? '').trim();
  if (!text) throw new Error('请填写 ComfyUI 地址，例如 http://127.0.0.1:8188');
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try { url = new URL(text); } catch { throw new Error('ComfyUI 地址不合法，请填写完整的 HTTP 地址，例如 http://127.0.0.1:8188'); }
    if (/\s/.test(text) || url.username || url.password || url.search || url.hash) {
      throw new Error('ComfyUI 地址请填写服务根地址，不包含账号、查询参数或页面锚点');
    }
    return url.href.replace(/\/+$/, '');
  }
  const ssh = /^([^@\s:/]+)@([^@\s:/]+)(?::(\d+))?$/.exec(text);
  if (!ssh || (ssh[3] && (Number(ssh[3]) < 1 || Number(ssh[3]) > 65535))) {
    throw new Error('ComfyUI 地址不合法：HTTP 直连填写 http://127.0.0.1:8188，SSH 隧道填写 user@host 或 user@host:端口');
  }
  return text;
}
