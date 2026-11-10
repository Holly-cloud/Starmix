// 局域网更新服务器：把这台机器上的发布目录，通过 HTTP 给同网段的设备。
//
// 四条约束，少一条都会出事：
// 1. 只发白名单文件（latest.yml / *.exe / *.exe.blockmap）。不做通用静态服务器，
//    目录里放了别的东西（截图、密钥、剧本）不会被顺手发出去。
// 2. 必须支持 Range。electron-updater 下载大包时走块差分，不支持会被迫整包重下；
//    分片/断点也依赖它。
// 3. 只读、不列目录。猜不到的文件名一律 404，不给目录索引。
// 4. 不解析路径。只取 basename，任何带子目录或 .. 的请求直接拒绝。

import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { UpdateLanState } from '../../shared/contract';

/** 认得的发布文件：更新说明 + 安装包 + 差分包索引 */
export function publishableFiles(dir: string | null): string[] {
  if (!dir || !existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((name) => name === 'latest.yml' || name.endsWith('.exe') || name.endsWith('.exe.blockmap'))
      .filter((name) => statSync(path.join(dir, name)).isFile())
      .sort();
  } catch {
    return [];
  }
}

/**
 * 局域网里别人能用的地址。
 * 虚拟网卡（WSL / Hyper-V / Docker / VPN）也列出来，但排到后面——
 * 它们往往排在真实网卡前面，用户照第一个填，多半连不上。
 */
const VIRTUAL_ADAPTER = /(vethernet|vmware|virtualbox|hyper-v|loopback|tailscale|zerotier|docker|wsl|bluetooth|npcap)/i;

export function lanUrls(port: number): string[] {
  const found: Array<{ url: string; virtual: boolean }> = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      // 169.254.x.x 是「没拿到 DHCP」的自分配地址，填给别人也连不上
      if (item.address.startsWith('169.254.')) continue;
      found.push({ url: `http://${item.address}:${port}/`, virtual: VIRTUAL_ADAPTER.test(name) });
    }
  }
  // Array.prototype.sort 是稳定的：同组内保持网卡原有顺序
  found.sort((a, b) => Number(a.virtual) - Number(b.virtual));
  return found.map((item) => item.url);
}

/**
 * 服务器角色、当前没在监听时的状态。
 * 界面照样能显示目录里有什么、地址会长什么样，只是 running = false。
 */
export function serverState(port: number, dir: string | null, on: boolean): UpdateLanState {
  const files = publishableFiles(dir);
  return {
    role: 'server',
    port,
    dir,
    on,
    running: false,
    urls: lanUrls(port),
    files,
    // 选了目录就先体检：刚点完「选择目录」就该看到缺什么，
    // 不用先点「启动服务」再去撞一次错。
    problem: on || dir ? problemOf(dir, files, port) : null,
    url: '',
  };
}

/** 服务器已经起来了但文件不齐，也要如实说，不要让客户端去撞 404 */
function problemOf(dir: string | null, files: string[], port: number): string | null {
  if (!dir) return '还没选发布目录';
  if (!existsSync(dir)) return `发布目录不存在：${dir}`;
  if (!files.includes('latest.yml')) return '这个目录里没有 latest.yml，别的设备检查更新会 404';
  if (!files.some((name) => name.endsWith('.exe'))) return '这个目录里没有安装包（.exe），检查得到新版也下不下来';
  if (lanUrls(port).length === 0) return '没找到局域网地址，检查这台机器是否连着网络';
  return null;
}

let server: Server | null = null;
let serving: { port: number; dir: string } | null = null;

export function updateServerState(): UpdateLanState | null {
  if (!server || !serving) return null;
  const files = publishableFiles(serving.dir);
  return {
    role: 'server',
    port: serving.port,
    dir: serving.dir,
    on: true,
    running: true,
    urls: lanUrls(serving.port),
    files,
    problem: problemOf(serving.dir, files, serving.port),
    url: '',
  };
}

/**
 * 起服务。端口被占、目录不存在都会 reject 成人话，由界面直接显示。
 * 重复调用同一个端口+目录是幂等的，不会报错。
 */
export async function startUpdateServer(port: number, dir: string): Promise<UpdateLanState> {
  if (server && serving && serving.port === port && serving.dir === dir) {
    return updateServerState() as UpdateLanState;
  }
  await stopUpdateServer();

  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`发布目录不存在：${dir}`);
  }

  const created = createServer((req, res) => {
    try {
      handle(req.url ?? '/', req.method ?? 'GET', req.headers.range, dir, res);
    } catch {
      res.writeHead(500).end('internal error');
    }
  });

  await new Promise<void>((resolve, reject) => {
    created.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') reject(new Error(`端口 ${port} 已被占用，换一个端口`));
      else if (error.code === 'EACCES') reject(new Error(`端口 ${port} 没有权限监听，换一个大于 1024 的端口`));
      else reject(new Error(`起不了更新服务：${error.message}`));
    });
    created.listen(port, '0.0.0.0', () => resolve());
  });

  server = created;
  serving = { port, dir };
  return updateServerState() as UpdateLanState;
}

export async function stopUpdateServer(): Promise<void> {
  const current = server;
  server = null;
  serving = null;
  if (!current) return;
  // keep-alive 连接会让 close() 一直等下去，保存线路时表现为「卡住」
  current.closeAllConnections();
  await new Promise<void>((resolve) => current.close(() => resolve()));
}

function handle(
  rawUrl: string,
  method: string,
  range: string | undefined,
  dir: string,
  res: import('node:http').ServerResponse,
): void {
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }

  const pathname = decodeURIComponent(rawUrl.split('?')[0] ?? '/');
  const name = path.basename(pathname);
  // 带子目录 / 目录穿越 / 空名，一律当成不存在的文件
  if (!name || name !== pathname.replace(/^\/+/, '') || name === '.' || name === '..') {
    res.writeHead(404).end('not found');
    return;
  }
  if (name !== 'latest.yml' && !name.endsWith('.exe') && !name.endsWith('.exe.blockmap')) {
    res.writeHead(404).end('not found');
    return;
  }

  const file = path.join(dir, name);
  if (!existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end('not found');
    return;
  }

  const size = statSync(file).size;
  const type = name.endsWith('.yml') ? 'text/yaml; charset=utf-8' : 'application/octet-stream';
  const start = range ? parseRange(range, size) : null;

  if (range && !start) {
    res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    return;
  }

  if (start) {
    const [from, to] = start;
    res.writeHead(206, {
      'content-type': type,
      'content-length': to - from + 1,
      'content-range': `bytes ${from}-${to}/${size}`,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file, { start: from, end: to }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'content-type': type,
    'content-length': size,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

/** 只支持单段 range（bytes=a-b / bytes=a- / bytes=-n），多段返回 null 让上层回 416 */
function parseRange(header: string, size: number): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawFrom, rawTo] = match;
  if (!rawFrom && !rawTo) return null;

  let from: number;
  let to: number;
  if (!rawFrom) {
    // bytes=-500：最后 500 字节
    const tail = Number(rawTo);
    if (!Number.isFinite(tail) || tail <= 0) return null;
    from = Math.max(0, size - tail);
    to = size - 1;
  } else {
    from = Number(rawFrom);
    to = rawTo ? Number(rawTo) : size - 1;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    if (from >= size) return null;
    to = Math.min(to, size - 1);
  }
  if (from > to) return null;
  return [from, to];
}

/** 关窗口/退出时兜底：不关会拖住进程 */
export function shutdownUpdateServer(): void {
  if (server) {
    server.close();
    server = null;
    serving = null;
  }
}
