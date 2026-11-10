// SSH 隧道：把宿主（或别的机器）上的 ComfyUI 端口转到本机。
//
// 为什么需要：ComfyUI 默认只听 127.0.0.1:8188，外部连不上。
// 走隧道后本机看到的是 127.0.0.1:18188 —— 端口特意不用 8188，
// 免得和「ComfyUI 就跑在本机」的情况混淆。
//
// 密钥不在这里读，也不写进配置：ssh 自己会去找 ~/.ssh/id_ed25519。

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** 本机侧固定用这个端口 */
export const TUNNEL_LOCAL_PORT = 18188;
/** ComfyUI 在远端 listens 的端口 */
export const COMFY_REMOTE_PORT = 8188;

/** 一次隧道会话 */
interface Tunnel {
  child: ChildProcess;
  target: string;
  startedAt: number;
}

let active: Tunnel | null = null;

/** 'user@host' 或 'user@host:port' */
export function parseSshTarget(value: string): { user: string; host: string; port: number } | null {
  const text = value.trim();
  if (!text) return null;
  const at = text.lastIndexOf('@');
  if (at <= 0 || at === text.length - 1) return null;
  const user = text.slice(0, at);
  const rest = text.slice(at + 1);
  const colon = rest.lastIndexOf(':');
  const host = colon > 0 ? rest.slice(0, colon) : rest;
  const port = colon > 0 ? Number(rest.slice(colon + 1)) : 22;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { user, host, port };
}

/** 隧道是否已经在跑，且目标一致 */
export function tunnelTarget(): string | null {
  return active?.target ?? null;
}

function stopActive(): void {
  if (!active) return;
  const child = active.child;
  active = null;
  if (!child.killed) {
    child.kill('SIGTERM');
    // ssh 不理 SIGTERM 时用强杀，否则进程会留下
    const timer = setTimeout(() => {
      if (!child.killed) child.kill('SIGKILL');
    }, 2000);
    timer.unref?.();
  }
}

/**
 * 确保隧道在跑。目标变了会先停掉旧的再起新的。
 * @param sshTarget 'user@host' 或 'user@host:port'
 * @param remotePort ComfyUI 在远端的端口
 * @returns 本地应该连的地址
 */
export async function ensureTunnel(sshTarget: string, remotePort = COMFY_REMOTE_PORT): Promise<string> {
  const parsed = parseSshTarget(sshTarget);
  if (!parsed) throw new Error(`SSH 地址不合法：${sshTarget}（要写成 user@host 或 user@host:端口）`);

  const keyPath = path.join(process.env.HOME || '', '.ssh', 'id_ed25519');
  if (!existsSync(keyPath)) {
    throw new Error('找不到 SSH 密钥（~/.ssh/id_ed25519），没法连到 ComfyUI 所在机器');
  }

  // ssh 的 target 只写 user@host，端口用 -p 单独传
  // （写成 user@host:port 会被当成主机名的一部分，解析失败）
  const target = `${parsed.user}@${parsed.host}`;
  if (active && active.target === target) {
    return `http://127.0.0.1:${TUNNEL_LOCAL_PORT}`;
  }
  stopActive();

  // 端口被别的程序占着的话，ssh 会自己失败；先说清楚比让它退出码 255 更好
  if (await localPortBusy()) {
    throw new Error(
      `本机端口 ${TUNNEL_LOCAL_PORT} 已被别的程序占用。关掉占用它的程序再试，或改一下隧道端口。`,
    );
  }

  const args = [
    '-N',
    '-L',
    `${TUNNEL_LOCAL_PORT}:127.0.0.1:${remotePort}`,
    '-p',
    String(parsed.port),
    '-o',
    'ExitOnForwardFailure=yes',
    // 连不上的主机必须快点失败：没有超时的话 ssh 会一直卡在 TCP 连接阶段、
    // 进程不退出，调用方只能等到自己的截止时间，再把「连不上主机」误判成「端口没通」。
    '-o',
    'ConnectTimeout=8',
    '-o',
    'ServerAliveInterval=30',
    '-o',
    'BatchMode=yes',
    // 主机名/IP 换了就是一台「新主机」，首次连接自动接受；密钥变了仍然拒绝。
    // 不加这一项，换网段后必须先在终端手动 ssh 一次，否则应用只会报主机密钥失败。
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-i',
    keyPath,
    target,
  ];

  const child = spawn('ssh', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  active = { child, target, startedAt: Date.now() };

  // ssh 的报错都在 stderr，要收集起来才能告诉用户到底为什么没起来
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
    if (stderr.length > 2000) stderr = stderr.slice(-2000);
  });

  // 等隧道真的能连上：ssh 起进程很快，但端口转发就绪要一会儿
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      active = null;
      throw new Error(sshFailureMessage(target, stderr, child.exitCode));
    }
    if (await probeLocal()) return `http://127.0.0.1:${TUNNEL_LOCAL_PORT}`;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  // 到这里 ssh 还活着：可能是「网络卡住、连不上主机」，也可能是「隧道通了、远端端口没开」。
  // 用本地转发口是否已被 ssh 绑上来区分，别再把前者报成后者。
  const forwarded = await localPortBusy();
  stopActive();
  if (!forwarded) {
    throw new Error(unreachableMessage(target, stderr));
  }
  throw new Error(
    `SSH 隧道已建立，但远端 ${remotePort} 端口没有回应（${target}）。` +
      `确认远端的 ComfyUI 正在运行，并在该机器上监听 127.0.0.1:${remotePort}。`,
  );
}

/** 本地转发口没被绑上：说明 ssh 根本没走到端口转发这一步 */
function unreachableMessage(target: string, stderr: string): string {
  const text = stderr.trim();
  if (/Host key verification failed/i.test(text)) {
    return `这台机器的 SSH 主机密钥变了或不认识（${target}）。先在终端执行 ssh ${target} 核对指纹后再试。`;
  }
  if (/Permission denied/i.test(text)) {
    return `SSH 密钥没被接受（${target}）。确认 ~/.ssh/id_ed25519 已加入对方的 authorized_keys。`;
  }
  if (/Could not resolve hostname/i.test(text)) {
    return `连不上 ${target}：主机名解析不了。`;
  }
  if (/timed out|No route to host|Network is unreachable/i.test(text)) {
    return `连不上 ${target}：网络不通或对方没有响应。确认这台机器在线、SSH 端口已放行。`;
  }
  const detail = text ? `\n${text.slice(0, 300)}` : '';
  return `SSH 隧道没能建立（${target}），本地 ${TUNNEL_LOCAL_PORT} 端口没有监听。检查地址是否还能访问、SSH 服务是否在跑。${detail}`;
}

/** 把 ssh 的原始报错翻译成能看懂的话 */
function sshFailureMessage(target: string, stderr: string, exitCode: number | null): string {
  const text = stderr.trim();
  if (/Address already in use/i.test(text)) {
    return `本机端口 ${TUNNEL_LOCAL_PORT} 已被占用。关掉占用它的程序再试，或改一下隧道端口。`;
  }
  if (/Host key verification failed/i.test(text)) {
    return `这台机器的 SSH 主机密钥变了或不认识（${target}）。先在终端执行 ssh ${target} 核对指纹后再试。`;
  }
  if (/Permission denied/i.test(text)) {
    return `SSH 密钥没被接受（${target}）。确认 ~/.ssh/id_ed25519 是这台机器的私钥，且已加入对方的 authorized_keys。`;
  }
  if (/Could not resolve hostname/i.test(text)) {
    return `连不上 ${target}：主机名解析不了。`;
  }
  if (/Connection refused/i.test(text)) {
    return `连不上 ${target}：对方拒绝连接，SSH 服务可能没开。`;
  }
  if (/Connection timed out|No route to host/i.test(text)) {
    return `连不上 ${target}：网络不通或对方防火墙挡着。`;
  }
  const detail = text ? `\n${text.slice(0, 300)}` : '';
  return `SSH 隧道没起来（ssh 退出码 ${exitCode}）。检查「${target}」能不能免密登录。${detail}`;
}

/** 本地隧道口是否已经有东西在应答 */
async function probeLocal(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const response = await fetch(`http://127.0.0.1:${TUNNEL_LOCAL_PORT}/system_stats`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    return response.ok;
  } catch {
    return false;
  }
}

/** 本地端口是否已经被占（不管是谁占的） */
async function localPortBusy(): Promise<boolean> {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const socket = net.connect({ port: TUNNEL_LOCAL_PORT, host: '127.0.0.1' });
    let settled = false;
    const finish = (busy: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(800);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
  });
}

/** 关掉隧道（应用退出时调） */
export function stopTunnel(): void {
  stopActive();
}
