// 假 ComfyUI 服务：自检用，不依赖真机。
//
// 实现的是 Starmix 真正用到的那几件事：
//   POST /prompt              → 返回 prompt_id
//   GET  /history?max_items=N → 返回历史记录（含产物）
//   GET  /view?filename=...   → 返回产物字节
//   GET  /object_info         → 节点定义
//   GET  /system_stats        → 版本信息
//   WS   /ws?clientId=...     → 推 executing 事件
//
// 刻意复刻了真机上踩过的三个坑，免得自检通过、真机却挂：
//   1. /history/{id} 返回空响应（真机 0.43 就是这样）
//   2. WS 报完成时 history 里还没记录，要等一会儿
//   3. ComfyUI 会先写一条 outputs 为空的记录
//
// WebSocket 服务端是手写的：Node 自带的 WebSocket 只是客户端。
// 握手 + 帧编码就够用了——假服务只往客户端推消息，不收。

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

/** WebSocket 握手用的固定 GUID（RFC 6455） */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** 假服务的行为开关 */
export interface FakeComfyOptions {
  /** 产物文件名 */
  filename?: string;
  /** 产物的字节内容 */
  payload?: Buffer;
  /** 视频产物的宽高与时长 */
  width?: number;
  height?: number;
  durationSeconds?: number;
  /** WS 报完成之后，等多久 history 里才出现记录（毫秒） */
  historyDelayMs?: number;
  /** 要不要先写一条 outputs 为空的记录 */
  writeEmptyFirst?: boolean;
}

/** 假服务的状态：让自检能检查它到底收到了什么 */
export interface FakeComfyState {
  /** 收到的 /prompt 请求体 */
  submitted: Record<string, unknown> | null;
  /** 收到的 client_id 列表 */
  clientIds: string[];
  /** /history 被查了几次 */
  historyQueries: number;
}

/** 起一个假 ComfyUI */
export async function startFakeComfy(
  options: FakeComfyOptions = {},
): Promise<{ base: string; state: FakeComfyState; stop: () => Promise<void> }> {
  const {
    filename = 'fake_output_00001_.mp4',
    payload = Buffer.from('fake-mp4-bytes-for-starmix-self-check'),
    width = 768,
    height = 1360,
    durationSeconds = 5,
    historyDelayMs = 400,
    writeEmptyFirst = true,
  } = options;

  const state: FakeComfyState = { submitted: null, clientIds: [], historyQueries: 0 };

  /** promptId → 什么时候开始出现在 history 里 */
  const appearedAt = new Map<string, number>();
  /** promptId → 是否还要先写一条空记录 */
  const emptyPhase = new Map<string, boolean>();
  // 传过哪些图；LoadImage 只能读到这里出现过的文件名
  const knownInputs = new Set<string>();

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'POST' && url.pathname === '/prompt') {
      let body = '';
      req.on('data', (chunk) => {
        body += String(chunk);
      });
      req.on('end', () => {
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(body) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        state.submitted = parsed;
        const clientId = typeof parsed.client_id === 'string' ? parsed.client_id : '';
        if (clientId) state.clientIds.push(clientId);
        const promptId = `fake-prompt-${state.clientIds.length}`;
        // 延迟一会儿才出现在 history 里，模拟真机的写入延迟
        appearedAt.set(promptId, Date.now() + historyDelayMs);
        emptyPhase.set(promptId, writeEmptyFirst);

        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ prompt_id: promptId, number: state.clientIds.length, node_errors: {} }));
      });
      return;
    }

    if (url.pathname === '/history') {
      state.historyQueries += 1;
      const now = Date.now();
      const out: Record<string, unknown> = {};
      for (const [promptId, at] of appearedAt) {
        if (now < at) continue;
        if (emptyPhase.get(promptId) === true) {
          // 先写一条空的：真机就是这样，判空必须看键数
          emptyPhase.set(promptId, false);
          out[promptId] = { outputs: {}, status: { status_str: 'running', completed: false } };
          continue;
        }
        out[promptId] = {
          outputs: {
            '92': {
              images: [
                {
                  filename,
                  subfolder: 'video',
                  type: 'output',
                  metadata: { kind: 'video', width, height, duration: durationSeconds },
                },
              ],
            },
          },
          status: { status_str: 'success', completed: true },
        };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
      return;
    }

    if (url.pathname.startsWith('/history/')) {
      // 真机 0.43 的单条查询返回空响应，刻意复刻
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('');
      return;
    }

    if (url.pathname === '/upload/image') {
      // 记下传过哪些图：真机的 LoadImage 只认 input 目录里确实存在的文件
      let raw = '';
      req.on('data', (chunk) => { raw += chunk.toString('binary'); });
      req.on('end', () => {
        const matched = /filename="([^"]+)"/.exec(raw);
        const name = matched ? matched[1] : 'uploaded.png';
        knownInputs.add(name);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ name, subfolder: '', type: 'input' }));
      });
      return;
    }

    if (url.pathname === '/view') {
      // input 目录里的图只在传过之后才存在；其余（产物）照旧返回字节
      if (url.searchParams.get('type') === 'input' && !knownInputs.has(url.searchParams.get('filename') ?? '')) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'video/mp4' });
      res.end(payload);
      return;
    }

    if (url.pathname === '/object_info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(fakeObjectInfo()));
      return;
    }

    if (url.pathname === '/system_stats') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          system: { comfyui_version: '0.0.0-fake', os: 'fake', python_version: '3.13.0' },
          devices: [],
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  // ── WebSocket：只做握手与推帧，不解析客户端发来的东西 ──
  // upgrade 出来的 socket 不受 server.closeAllConnections 管，
  // 得自己记下来，停止时手动断开，否则 close() 永远不会回调。
  const wsSockets = new Set<Duplex>();

  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    wsSockets.add(socket);
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
      socket.destroy();
      return;
    }
    const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    const clientId = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('clientId') ?? '';

    // 找到这个 client_id 对应的 prompt，等它「跑完」再推完成事件
    const timer = setInterval(() => {
      const index = state.clientIds.lastIndexOf(clientId);
      if (index < 0) return;
      const promptId = `fake-prompt-${index + 1}`;
      if (!appearedAt.has(promptId)) return;
      if (Date.now() < (appearedAt.get(promptId) ?? 0)) return;
      clearInterval(timer);
      // 先推一个中间态（node 不为 null），再推完成态
      sendText(socket, JSON.stringify({ type: 'executing', data: { prompt_id: promptId, node: '92' } }));
      setTimeout(() => {
        sendText(socket, JSON.stringify({ type: 'executing', data: { prompt_id: promptId, node: null } }));
      }, 60);
    }, 120);

    socket.on('close', () => {
      clearInterval(timer);
      wsSockets.delete(socket);
    });
    socket.on('error', () => {
      clearInterval(timer);
      wsSockets.delete(socket);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;

  return {
    base: `http://127.0.0.1:${port}`,
    state,
    stop: () =>
      new Promise<void>((resolve) => {
        // 光 close 不够：还挂着 WebSocket 连接时它不会回调。
        // upgrade 出来的 socket 连 closeAllConnections 都管不着，得手动断。
        for (const socket of wsSockets) {
          try {
            socket.destroy();
          } catch {
            /* 已经断了 */
          }
        }
        wsSockets.clear();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

/** 发一个 WebSocket 文本帧（服务端发的不用掩码） */
function sendText(socket: Duplex, text: string): void {
  const payload = Buffer.from(text, 'utf8');
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.from([0x81, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

/** 节点定义：够自检用的转换与校验 */
export function fakeObjectInfo(): Record<string, unknown> {
  return {
    KSampler: {
      input: {
        required: {
          seed: ['INT', { control_after_generate: true }],
          steps: ['INT', { default: 20 }],
          cfg: ['FLOAT', { default: 8 }],
          sampler_name: [['euler', 'dpmpp_2m'], {}],
          scheduler: [['normal', 'karras'], {}],
          denoise: ['FLOAT', { default: 1 }],
        },
      },
      category: 'sampling',
    },
    CLIPTextEncode: {
      input: { required: { text: ['STRING', { multiline: true }] } },
      category: 'conditioning',
    },
    SaveVideo: {
      input: { required: { filename_prefix: ['STRING', { default: 'video' }] } },
      category: 'video',
    },
    EmptyLatentImage: {
      input: { required: { width: ['INT'], height: ['INT'] } },
      category: 'latent',
    },
  };
}
