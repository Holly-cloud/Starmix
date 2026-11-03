// 判断「填进来的地址是不是这台机器自己」。
//
// 为什么需要：局域网线路里「服务器地址」留空 = 本机当服务器（开端口、发文件）；
// 填了别的机器 = 只当客户端。但人很容易把自己的机器名或内网 IP 填进去
// （意思是「我告诉你我的地址」），结果本机服务被停掉，自己连自己，永远连不上。
// 识别成本机时按「留空」处理。

import { hostname, networkInterfaces } from 'node:os';

export function isLocalHost(value: string): boolean {
  const host = (value ?? '').trim().toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return true;

  const name = hostname().toLowerCase();
  if (host === name || host === `${name}.local`) return true;

  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.address.toLowerCase() === host) return true;
    }
  }
  return false;
}
