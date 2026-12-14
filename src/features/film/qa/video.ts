// 「画」环界面自检：成片播放、Range 探测、抓帧与卡顿诊断（含假视频服务）。
import { app, net, BrowserWindow } from 'electron';
import { createServer } from 'node:http';
import { getDatabase } from '../../../platform/core/db';
import { toMediaUrl } from '../../../platform/core/media-paths';
import { readFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, openModulePage } from '../../../qa/dom';

// ------------------------------------------------------------
// 「画」自检：假 Grsai 视频服务（提交 → 轮询三次 → 成功 → 给一段 MP4）
// ------------------------------------------------------------

export let videoServerPort = 0;

/** 端口由起服务的那一方写入：画布自检也用这个模拟服务，读的是同一个值 */
export function setVideoServerPort(port: number): void {
  videoServerPort = port;
}

/** 端口由起服务的那一方写入：画布自检也用这个模拟服务，读的是同一个值 */
export function mockVideoServer(options: { stallAtPoll?: number } = {}): ReturnType<typeof createServer> {
  let polls = 0;
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/v1/api/generate') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'mock-vid-1', status: 'running' }));
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v1/api/result') {
      polls += 1;
      if (options.stallAtPoll && polls >= options.stallAtPoll) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'mock-vid-1', status: 'running', progress: 60 }));
        return;
      }
      const done = polls >= 3;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          done
            ? {
                id: 'mock-vid-1',
                status: 'succeeded',
                progress: 100,
                results: [{ url: `http://127.0.0.1:${videoServerPort}/mock.mp4` }],
              }
            : { id: 'mock-vid-1', status: 'running', progress: polls === 1 ? 25 : 60 },
        ),
      );
      return;
    }
    if (url.pathname === '/mock.mp4') {
      const file = readFileSync(path.join(process.cwd(), 'scripts', 'fixtures', 'mock-clip.mp4'));
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': file.length });
      res.end(file);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
}

/** 拿一个空闲端口：先 listen(0) 拿到系统分配的，再关掉交给更新服务 */
export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address() as { port: number };
      probe.close(() => resolve(address.port));
    });
  });
}

/**
 * 成片播放自检：本地媒体协议必须支持 Range，否则 `preload="metadata"` 的播放器
 * 拉到缓冲区边界就不动了——用户看到的是「每播到第 3 秒就停」。
 */
export async function runVideoPlayQa(window: BrowserWindow): Promise<void> {
  if (!(await openModulePage(window, 'canvas'))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 10_000);
  if (!ready) {
    console.log('[qa] 画页没就绪');
    return;
  }
  await delay(400);

  // 先切到 15 秒档，再找带片子的那一段（用户的片子都在 15 秒档）
  await window.webContents.executeJavaScript(`(() => {
    const tab = [...document.querySelectorAll('.segdur__item')].find((el) => el.textContent.includes('15 秒'));
    if (tab) tab.click();
    return Boolean(tab);
  })()`);
  await delay(1200);

  const picked = (await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.segitem')];
    const target =
      items.find((el) => (el.querySelector('.segitem__meta')?.textContent ?? '').includes('版')) ??
      items.find((el) => el.querySelector('.segitem__seq')?.textContent === '05') ??
      null;
    if (!target) return 'none';
    target.click();
    const seq = target.querySelector('.segitem__seq')?.textContent ?? '';
    const title = target.querySelector('.segitem__title')?.textContent ?? '';
    return seq + ' ' + title;
  })()`)) as string;
  console.log('[qa] 选中有片子的段 →', JSON.stringify(picked));
  await delay(1500);

  const probe = (await window.webContents.executeJavaScript(`(async () => {
    const v = document.querySelector('.canvas__video');
    if (!v) return 'no-video';
    const src = v.currentSrc || v.src;
    let head = null;
    try {
      const res = await fetch(src, { headers: { Range: 'bytes=0-1023' } });
      head = {
        status: res.status,
        accept: res.headers.get('accept-ranges'),
        range: res.headers.get('content-range'),
        type: res.headers.get('content-type'),
        len: res.headers.get('content-length'),
      };
    } catch (error) {
      head = { fetchError: String(error) };
    }
    return JSON.stringify({ src: src.slice(0, 70), duration: v.duration, readyState: v.readyState, head });
  })()`)) as string;
  console.log('[qa] 媒体探测 →', probe);

  // 主进程侧直接要一段：应该是 206 + Content-Range，这是「能边下边播」的前提
  const file = getDatabase()
    .prepare(
      `SELECT o.local_path FROM outputs o JOIN segments s ON s.id = o.segment_id
        WHERE o.kind = 'video' AND s.duration_target = 15 ORDER BY o.created_at DESC LIMIT 1`,
    )
    .get() as { local_path: string } | undefined;
  if (file?.local_path) {
    const res = await net.fetch(toMediaUrl(file.local_path), { headers: { Range: 'bytes=0-1023' } });
    const body = await res.arrayBuffer();
    console.log(
      '[qa] Range 探测 →',
      JSON.stringify({
        status: res.status,
        contentType: res.headers.get('content-type'),
        acceptRanges: res.headers.get('accept-ranges'),
        contentRange: res.headers.get('content-range'),
        bytes: body.byteLength,
      }),
    );
  }

  await window.webContents.executeJavaScript(
    `(() => { const v = document.querySelector('.canvas__video'); if (!v) return false; v.muted = true; void v.play(); return true; })()`,
  );

  for (let i = 0; i < 12; i += 1) {
    // 前 4 秒静音播，之后取消静音：音频解码出问题时，有声播放才会暴露
    if (i === 3) {
      await window.webContents.executeJavaScript(
        `(() => { const v = document.querySelector('.canvas__video'); if (v) v.muted = false; return true; })()`,
      );
    }
    await delay(1500);
    const state = (await window.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('.canvas__video');
      if (!v) return 'gone';
      const b = v.buffered.length ? [Number(v.buffered.start(0).toFixed(2)), Number(v.buffered.end(0).toFixed(2))] : null;
      return JSON.stringify({
        t: Number(v.currentTime.toFixed(2)),
        paused: v.paused,
        readyState: v.readyState,
        buffered: b,
        error: v.error ? v.error.code : null,
      });
    })()`)) as string;
    console.log('[qa] 播放', i, state);
  }

  // 拖到 10 秒：不能拖就等于不能看，这正是「卡在某个点」的另一种表现
  await window.webContents.executeJavaScript(
    `(() => { const v = document.querySelector('.canvas__video'); if (!v) return false; v.currentTime = 10; void v.play(); return true; })()`,
  );
  await delay(1200);
  const seeked = (await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    if (!v) return 'gone';
    return JSON.stringify({ t: Number(v.currentTime.toFixed(2)), readyState: v.readyState, paused: v.paused });
  })()`)) as string;
  console.log('[qa] 拖到 10 秒 →', seeked);

  const shot = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-video-play.png'), shot.toPNG()).catch(() => undefined);
}

/**
 * 播放诊断：用真实鼠标点原生播放按钮（不是脚本调 play），
 * 记录每一帧的呈现时间与 video 事件，看清到底哪一步停了。
 */
export async function runVideoDiagQa(window: BrowserWindow): Promise<void> {
  try {
    const gpu = app.getGPUFeatureStatus() as unknown as Record<string, string>;
    console.log('[qa] GPU 视频解码 =', gpu['video_decode'], '· 合成 =', gpu['gpu_compositing']);
  } catch (error) {
    console.log('[qa] GPU 状态读不到', error instanceof Error ? error.message : String(error));
  }

  const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 10_000);
  if (!ready) return;
  await delay(500);

  await window.webContents.executeJavaScript(`(() => {
    const tab = [...document.querySelectorAll('.segdur__item')].find((el) => el.textContent.includes('15 秒'));
    if (tab) tab.click();
    return true;
  })()`);
  await delay(1200);
  await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.segitem')];
    const target = items.find((el) => (el.querySelector('.segitem__meta')?.textContent ?? '').includes('版'));
    if (target) target.click();
    return true;
  })()`);
  await delay(1500);

  const rectText = (await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    if (!v) return 'none';
    v.muted = false;
    window.__frames = [];
    window.__events = [];
    const tick = (_now, meta) => {
      window.__frames.push([Number(v.currentTime.toFixed(2)), Number(meta.presentedFrames)]);
      if (window.__frames.length < 600) v.requestVideoFrameCallback(tick);
    };
    v.requestVideoFrameCallback(tick);
    for (const name of ['play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'error', 'ended']) {
      v.addEventListener(name, () => {
        window.__events.push([name, Number(v.currentTime.toFixed(2)), v.readyState, v.networkState]);
      });
    }
    const r = v.getBoundingClientRect();
    return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height });
  })()`)) as string;
  console.log('[qa] 播放器位置 =', rectText);
  if (rectText === 'none') return;

  const rect = JSON.parse(rectText) as { x: number; y: number; w: number; h: number };
  // 原生控件的播放按钮在左下角
  const x = Math.round(rect.x + 26);
  const y = Math.round(rect.y + rect.h - 26);
  console.log('[qa] 点击播放按钮于', x, y);
  window.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  window.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });

  for (let i = 0; i < 6; i += 1) {
    await delay(2000);
    const snap = (await window.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('.canvas__video');
      const f = window.__frames ?? [];
      const last = f[f.length - 1] ?? null;
      const b = v && v.buffered.length ? [Number(v.buffered.start(0).toFixed(2)), Number(v.buffered.end(0).toFixed(2))] : null;
      return JSON.stringify({
        t: v ? Number(v.currentTime.toFixed(2)) : null,
        paused: v ? v.paused : null,
        readyState: v ? v.readyState : null,
        networkState: v ? v.networkState : null,
        frames: f.length,
        lastFrame: last,
        buffered: b,
        events: (window.__events ?? []).slice(-6),
      });
    })()`)) as string;
    console.log('[qa] 诊断', i, snap);
  }
}

/**
 * 抓帧自检：在第 1 / 2.5 / 3.5 / 5 / 8 / 12 / 14 秒各截一张视频区域，
 * 用来判断「播到第 3 秒就停」是解码停了，还是画面本身从 3 秒起就不动了。
 */
export async function runVideoFramesQa(window: BrowserWindow): Promise<void> {
  if (!(await openModulePage(window, 'canvas'))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 10_000);
  if (!ready) return;
  await delay(500);

  await window.webContents.executeJavaScript(`(() => {
    const tab = [...document.querySelectorAll('.segdur__item')].find((el) => el.textContent.includes('15 秒'));
    if (tab) tab.click();
    return true;
  })()`);
  await delay(1200);
  await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.segitem')];
    const target = items.find((el) => (el.querySelector('.segitem__meta')?.textContent ?? '').includes('版'));
    if (target) target.click();
    return true;
  })()`);
  await delay(1500);

  const rectText = (await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    if (!v) return 'none';
    const r = v.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), duration: v.duration });
  })()`)) as string;
  console.log('[qa] 视频区域 =', rectText);
  if (rectText === 'none') return;
  const rect = JSON.parse(rectText) as { x: number; y: number; w: number; h: number; duration: number };

  const dir = path.join(process.cwd(), 'data', 'frames');
  await mkdir(dir, { recursive: true }).catch(() => undefined);

  for (const at of [1, 2.5, 3.5, 5, 8, 12, 14]) {
    await window.webContents.executeJavaScript(`(async () => {
      const v = document.querySelector('.canvas__video');
      if (!v) return false;
      await new Promise((resolve) => {
        const done = () => resolve(true);
        v.addEventListener('seeked', done, { once: true });
        v.currentTime = ${at};
        setTimeout(done, 2500);
      });
      return true;
    })()`);
    await delay(400);
    const image = await window.webContents.capturePage({
      x: rect.x,
      y: rect.y,
      width: rect.w,
      height: rect.h,
    });
    await writeFile(path.join(dir, `f-${String(at).replace('.', '_')}.png`), image.toPNG());
    const state = (await window.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('.canvas__video');
      return JSON.stringify({ t: v ? Number(v.currentTime.toFixed(2)) : null, rs: v ? v.readyState : null });
    })()`)) as string;
    console.log('[qa] 抓帧', at, '→', state);
  }
}

/**
 * 「飞剑云海间的一问一答」这条片子的定点诊断（2026-11-06）。
 * 之前几次自检选的是「第一个带版字的段」，根本不是用户报的那条，所以改完 Range
 * 用户那边依旧卡在第 3 秒。这里按标题精确选中，再用真实鼠标点原生播放按钮，
 * 逐秒记录 currentTime / buffered / readyState / 呈现帧数，看究竟停在哪一步。
 */
export async function runVideoStallQa(window: BrowserWindow): Promise<void> {
  if (!(await openModulePage(window, 'canvas'))) return;
  const NEEDLE = '飞剑云海间的一问一答';
  const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 10_000);
  if (!ready) {
    console.log('[qa] 画页没就绪');
    return;
  }
  await delay(500);
  await window.webContents.executeJavaScript(`(() => {
    const tab = [...document.querySelectorAll('.segdur__item')].find((el) => el.textContent.includes('15 秒'));
    if (tab) tab.click();
    return true;
  })()`);
  await delay(1300);

  const picked = (await window.webContents.executeJavaScript(`(() => {
    const item = [...document.querySelectorAll('.segitem')].find((el) =>
      (el.querySelector('.segitem__title')?.textContent ?? '').includes('${NEEDLE}'));
    if (!item) return 'none';
    item.click();
    return item.querySelector('.segitem__title')?.textContent ?? 'clicked';
  })()`)) as string;
  console.log('[qa] 选中段 =', JSON.stringify(picked));
  if (picked === 'none') return;
  await delay(1600);

  const rectText = (await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    if (!v) return 'none';
    window.__frames = [];
    window.__events = [];
    const tick = (_now, meta) => {
      window.__frames.push([Number(v.currentTime.toFixed(2)), Number(meta.presentedFrames)]);
      if (window.__frames.length < 900) v.requestVideoFrameCallback(tick);
    };
    if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(tick);
    for (const name of ['loadstart', 'loadedmetadata', 'canplay', 'play', 'playing', 'pause',
                        'waiting', 'stalled', 'suspend', 'seeking', 'seeked', 'error', 'ended']) {
      v.addEventListener(name, () => window.__events.push(
        [name, Number(v.currentTime.toFixed(2)), v.readyState, v.networkState]));
    }
    const r = v.getBoundingClientRect();
    return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height,
                            src: (v.currentSrc || v.src).slice(-46), duration: v.duration });
  })()`)) as string;
  console.log('[qa] 播放器 =', rectText);
  if (rectText === 'none') return;
  const rect = JSON.parse(rectText) as { x: number; y: number; w: number; h: number };

  // 用户是「点原生播放键、带声音」看的。自检第一版直接点，控件没 hover 出来所以没点上，
  // 回退成静音脚本 play()，结果一路播到 10 秒都没事——不代表用户那条路径没问题。
  const x = Math.round(rect.x + 26);
  const y = Math.round(rect.y + rect.h - 26);
  window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(rect.x + rect.w / 2), y: Math.round(rect.y + rect.h / 2) });
  await delay(350);
  window.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  await delay(250);
  window.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  window.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  await delay(400);
  const afterClick = (await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    return JSON.stringify({ paused: v ? v.paused : null, muted: v ? v.muted : null, t: v ? Number(v.currentTime.toFixed(2)) : null });
  })()`)) as string;
  console.log('[qa] 真实点击播放键 →', afterClick);

  // 无论点没点上，都保证是「有声 + 从 0 开始」这一轮
  await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    if (!v) return false;
    v.muted = false;
    v.currentTime = 0;
    void v.play();
    return true;
  })()`);
  await delay(200);
  const soundOn = (await window.webContents.executeJavaScript(`(() => {
    const v = document.querySelector('.canvas__video');
    return JSON.stringify({ muted: v ? v.muted : null, paused: v ? v.paused : null, volume: v ? v.volume : null });
  })()`)) as string;
  console.log('[qa] 有声播放起点 →', soundOn);

  type Snap = { t: number; paused: boolean; rs: number; ranges: number[][]; frames: number; err: number | null };
  let last: Snap | null = null;
  for (let i = 0; i < 10; i += 1) {
    await delay(1000);
    const snap = (await window.webContents.executeJavaScript(`(() => {
      const v = document.querySelector('.canvas__video');
      if (!v) return 'gone';
      const ranges = [];
      for (let k = 0; k < v.buffered.length; k += 1) {
        ranges.push([Number(v.buffered.start(k).toFixed(2)), Number(v.buffered.end(k).toFixed(2))]);
      }
      const f = window.__frames ?? [];
      return JSON.stringify({
        t: Number(v.currentTime.toFixed(2)),
        paused: v.paused, rs: v.readyState, ns: v.networkState,
        ranges, frames: f.length,
        lastFrame: f.length ? f[f.length - 1] : null,
        err: v.error ? v.error.code : null,
        events: (window.__events ?? []).slice(-4),
      });
    })()`)) as string;
    console.log('[qa] 秒', i + 1, snap);
    try { last = JSON.parse(snap) as Snap; } catch { /* 忽略 */ }
  }

  const bufferedEnd = last?.ranges?.length ? Math.max(...last.ranges.map((r) => r[1])) : 0;
  const ok = Boolean(
    last && !last.paused && last.t >= 9 && last.frames >= 150 && bufferedEnd >= 15 && !last.err,
  );
  console.log(
    '[qa] 这条片子有声播放自检',
    ok ? '通过' : '未通过',
    JSON.stringify({ t: last?.t, paused: last?.paused, frames: last?.frames, bufferedEnd, err: last?.err }),
  );

  const shot = await window.webContents.capturePage();
  await writeFile(path.join(process.cwd(), '.tmp', 'qa', 'video-stall.png'), shot.toPNG()).catch(() => undefined);
}
