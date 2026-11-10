// 局域网更新地址的归一与校验。
//
// 客户端真正要填的是「服务器那台机器上显示的地址」，例如
// http://192.168.1.20:8730/。人会省略 http:// 与端口，所以这里做三件事：
// 补协议、补默认端口（只对私有网段的 IP 补）、补末尾斜杠。
// 补不了的（公网域名不带端口）直接报错，不猜——猜错端口比报错更难查。

import { DEFAULT_LAN_PORT } from '../../shared/contract';

const PRIVATE_IPV4 = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./];

/** 只把私有网段的 IPv4 当「局域网」，公网地址不替它补端口 */
export function isPrivateIpv4(host: string): boolean {
  return PRIVATE_IPV4.some((pattern) => pattern.test(host));
}

/**
 * 把输入的地址归一成 electron-updater 能直接用的形式。
 * 空输入返回空串；写得不对就抛错，由界面原样显示。
 */
export function normalizeLanUrl(input: string): string {
  const raw = (input ?? '').trim();
  if (!raw) return '';

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('服务器地址填得不对，例：192.168.1.20:8730');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('服务器地址只支持 http:// 或 https://');
  }
  if (!url.hostname) throw new Error('服务器地址缺主机名，例：192.168.1.20:8730');

  // 端口是不是人写出来的：URL 会把 :80 归一成空串，不能靠 url.port 判断
  const authority = withScheme.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0] ?? '';
  const explicitPort = /:(\d+)$/.test(authority);
  if (!explicitPort) {
    if (url.protocol === 'http:' && isPrivateIpv4(url.hostname)) {
      url.port = String(DEFAULT_LAN_PORT);
    } else {
      throw new Error('服务器地址要带端口，例：192.168.1.20:8730');
    }
  }

  url.search = '';
  url.hash = '';
  if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`;
  return url.toString();
}
