// 把 Node fetch / undici 的 "fetch failed" 翻成能照着处理的中文。
//
// undici 只把「fetch failed」放在最外层，真正的原因（ECONNRESET、ENOTFOUND…）
// 在 cause 里；不挖这一层，界面上就只剩一句没用的英文。

/**
 * @param {unknown} error
 * @returns {string | null} 不是网络层失败时返回 null，交给原来的错误照常往上抛
 */
export function describeFetchFailure(error) {
  if (!(error instanceof Error)) return null;

  if (error.name === 'TimeoutError') return '请求超时：服务端长时间没有响应，检查网络或代理';
  if (!/fetch failed/i.test(error.message)) return null;

  const text = collectText(error);
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return '找不到服务器（域名解析失败）：检查网络或代理';
  if (/ECONNREFUSED/i.test(text)) return '连接被拒绝：接口地址或端口不对';
  if (/ECONNRESET|EPIPE|UND_ERR_SOCKET|socket hang up/i.test(text)) return '连接被中断：可能是网络或代理波动，稍后重试';
  if (/CERT_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT|ERR_TLS_CERT/i.test(text)) {
    return 'HTTPS 证书校验失败：检查代理是否在解密流量';
  }
  if (/UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(text)) return '连接超时：检查网络或代理';
  if (/ENETUNREACH|EHOSTUNREACH/i.test(text)) return '网络不可达：检查网络或代理';

  const inner = text.replace(/fetch failed/gi, '').replace(/\s+/g, ' ').trim();
  return inner ? `网络请求失败：${inner}` : '网络请求失败：对方没有响应';
}

/**
 * 把 cause / AggregateError 里的 code 与 message 全串起来，供上面的规则匹配。
 * @param {unknown} error
 */
function collectText(error) {
  const parts = [];
  /**
   * @param {unknown} value
   * @param {number} depth
   */
  const walk = (value, depth) => {
    if (depth > 4 || !value) return;
    if (value instanceof Error) {
      parts.push(value.message);
      const code = /** @type {any} */ (value).code;
      if (typeof code === 'string') parts.push(code);
      walk(/** @type {any} */ (value).cause, depth + 1);
      const nested = /** @type {any} */ (value).errors;
      if (Array.isArray(nested)) for (const item of nested) walk(item, depth + 1);
      return;
    }
    if (typeof value === 'object') {
      const code = /** @type {any} */ (value).code;
      if (typeof code === 'string') parts.push(code);
      walk(/** @type {any} */ (value).cause, depth + 1);
    }
  };
  walk(error, 0);
  return parts.join(' ');
}
