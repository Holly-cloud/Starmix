import { net, protocol } from 'electron';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mediaRoot } from '../platform/core/media-paths';

/**
 * 本地媒体响应：必须自己处理 Range。
 *
 * 为什么不能直接 `net.fetch(file://…)`：播放器是 `preload="metadata"`，边下边播，
 * 播到缓冲区尽头会带 `Range: bytes=<offset>-` 再要一段。回复整份文件（200、没有
 * `Accept-Ranges`）时，Chromium 会把它当成不可续的流，卡在缓冲区边界不动——
 * 用户看到的就是「每播到第 3 秒就停下」。同时补上 Content-Type，别让解码器靠猜。
 */
const MEDIA_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function mediaResponse(file: string, range: string | null): Response {
  const size = statSync(file).size;
  const type = MEDIA_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  // STARMIX_MEDIA_LOG=1 时把每次取流打出来，排查「播到某秒就不动」用
  const log = (status: number, detail: string): void => {
    if (process.env.STARMIX_MEDIA_LOG === '1') {
      console.log(`[media] ${status} ${detail} file=${path.basename(file)} size=${size} range=${range ?? '-'}`);
    }
  };

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const [, rawStart, rawEnd] = match;
      let start = rawStart ? Number(rawStart) : 0;
      let end = rawEnd ? Number(rawEnd) : size - 1;
      // `bytes=-1024` 表示「最后 1024 字节」，不是从 0 开始
      if (!rawStart && rawEnd) {
        start = Math.max(0, size - Number(rawEnd));
        end = size - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        log(416, 'bad range');
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      end = Math.min(end, size - 1);
      log(206, `bytes ${start}-${end}/${size}`);
      const stream = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream;
      return new Response(stream, {
        status: 206,
        headers: {
          'Content-Type': type,
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          // AI 画布用 file:// 页面，<video crossOrigin="anonymous"> 会按 CORS 取自定义协议；没有这个头会直接报 error 4。
          'Access-Control-Allow-Origin': '*',
        },
      });
    }
  }

  log(200, 'whole file');
  const stream = Readable.toWeb(createReadStream(file)) as unknown as ReadableStream;
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

// 参考图走自定义协议：既不用把二进制塞进 IPC，也不用关掉 CSP 放行 file://
// corsEnabled 是给 AI 画布准备的：它的 <video crossOrigin="anonymous"> 按 CORS 取流，
// 不开这个开关请求根本到不了 handler，播放器只会报 error 4。
// supportFetchAPI 让画布能 fetch 图片做预览缩放，否则只能退回 data URL。
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'starmix-media',
      privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true },
    },
  ]);
}

export function installMediaProtocol(): void {
  const root = path.resolve(mediaRoot());
  const mediaLog = process.env['STARMIX_MEDIA_LOG'] === '1';
  protocol.handle('starmix-media', (request) => {
    if (mediaLog) {
      console.log('[media] request', request.method, request.url, 'origin=', request.headers.get('Origin'));
    }
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const absolute = path.resolve(root, relative);
    // 防目录穿越：任何解析后跑出 media 根目录的请求一律拒绝
    if (absolute !== root && !absolute.startsWith(root + path.sep)) {
      return new Response('forbidden', { status: 403 });
    }
    if (!existsSync(absolute)) return new Response('not found', { status: 404 });
    // 对照实验用：STARMIX_MEDIA_LEGACY=1 时回到修复前的 net.fetch(file://) 写法，
    // 用来验证「播到 3 秒自动暂停」确实是缺 Range 造成的。正式运行不会走这里。
    if (process.env['STARMIX_MEDIA_LEGACY'] === '1') {
      return net.fetch(pathToFileURL(absolute).toString());
    }
    return mediaResponse(absolute, request.headers.get('Range'));
  });
}
