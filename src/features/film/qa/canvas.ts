// 「画」环界面自检：成片页的生成、取消、空态与参考图描述入口。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import { deleteProvider, getConfigView, saveProvider, setVideoProvider } from '../../../platform/config/config';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, clickByText, openModulePage } from '../../../qa/dom';
import { dropQaProviders } from '../../../qa/flows/shell';
import { mockVideoServer, videoServerPort, setVideoServerPort } from './video';

/**
 * 画页自检：
 * - mode 'generate'：点生成 → 进度条截图 → 等片子出现 → 核对 jobs / outputs
 * - mode 'cancel'：假服务一直不出片 → 点取消 → 确认没有落库、任务标 cancelled
 */

export async function runCanvasQa(window: BrowserWindow, mode: 'generate' | 'cancel' = 'generate'): Promise<void> {
  if (!(await openModulePage(window, 'canvas'))) return;
  // 上一次自检被强杀会留下同名服务；先清掉，免得下面按名字/旧 id 认错服务
  dropQaProviders();

  const server = mockVideoServer(mode === 'cancel' ? { stallAtPoll: 1 } : {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  setVideoServerPort(address && typeof address === 'object' ? address.port : 0);

  const before = getDatabase().prepare(`SELECT COUNT(*) AS n FROM outputs WHERE kind = 'video'`).get() as {
    n: number;
  };

  // 清完残留后再记原来的当前视频服务，恢复时才不会指向已删的 id
  const previousVideoId = getConfigView().videoProviderId;
  const beforeIds = new Set(getConfigView().providers.map((item) => item.id));
  const mockSaved = saveProvider({
    kind: 'video',
    name: '本地模拟视频',
    baseUrl: `http://127.0.0.1:${videoServerPort}`,
    model: 'wan-3.0',
    apiKey: 'sk-mock',
  });
  // 必须把它设成当前视频服务：生成走 config.videoProviderId，
  // 不设的话画页会用用户真正的 ComfyUI 服务，自检就打到真机上去了。
  // 用前后 id 差集认新服务，不按名字找——残留的同名旧服务会让 find 命中错的那条。
  const mockId = mockSaved.providers.find((item) => !beforeIds.has(item.id))?.id ?? null;
  if (mockId) setVideoProvider(mockId);
  console.log('[qa] 模拟服务 id =', mockId, '· 原当前视频服务 =', previousVideoId);

  try {
    // 看页面上有没有段落，而不是有没有空状态：第一段可能已经有片子
    const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 10_000);
    console.log('[qa] 画页就绪 =', ready, '· 生成前视频条数', before.n);
    if (!ready) return;

    // 挑一段还没生成过的：有片子的段不会出现「生成这一段」按钮
    const chosen = (await window.webContents.executeJavaScript(`(() => {
      const items = [...document.querySelectorAll('.segitem')];
      const target = items.find((el) => el.textContent.includes('未生成')) ?? items[1] ?? null;
      if (!target) return 'none';
      target.click();
      return target.querySelector('.segitem__seq')?.textContent ?? 'clicked';
    })()`)) as string;
    console.log('[qa] 选中的段 =', chosen);
    await delay(400);

    const promptHead = (await window.webContents.executeJavaScript(`(() => {
      const box = document.querySelector('.splitpeek');
      if (!box) return 'none';
      box.open = true;
      const text = box.querySelector('.canvas__prompt');
      const out = text ? text.innerText.slice(0, 260) : 'empty';
      box.open = false;
      return out;
    })()`)) as string;
    console.log('[qa] 提示词开头 →', JSON.stringify(promptHead));

    const started = await clickByText(window, '生成这一段');
    console.log('[qa] 点「生成这一段」=', started);
    // 生成前确认参考图仍然是遮罩弹窗，确认后按钮才形变成生成胶囊
    await delay(300);
    const confirmed = await clickByText(window, '确认并生成');
    console.log('[qa] 确认并生成 =', confirmed);
    // 阶段、耗时、取消都在生成胶囊里，舞台只留占位
    const moving = await waitFor(
      window,
      `Boolean(document.querySelector('.canvas__gencap')) &&
             [...document.querySelectorAll('button')].some((el) => el.textContent.includes('取消生成'))`,
      8000,
    );
    await delay(600);
    const shot = await window.webContents.capturePage();
    await writeFile(path.join(qaArtifactDir(), 'qa-canvas-running.png'), shot.toPNG());
    console.log('[qa] 生成胶囊可见 =', moving);

    if (mode === 'cancel') {
      await clickByText(window, '取消生成');
      const toast = await waitFor(
        window,
        `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('已取消')))`,
        15_000,
      );
      const after = getDatabase().prepare(`SELECT COUNT(*) AS n FROM outputs WHERE kind = 'video'`).get() as {
        n: number;
      };
      const job = getDatabase()
        .prepare(`SELECT status, error_message FROM jobs WHERE kind = 'video_gen' ORDER BY created_at DESC LIMIT 1`)
        .get() as { status: string; error_message: string | null } | undefined;
      console.log('[qa] 取消提示 =', toast, '· 视频条数', after.n, '· 任务', JSON.stringify(job));
      await delay(400);
      return;
    }

    const played = await waitFor(window, `Boolean(document.querySelector('.canvas__video'))`, 60_000);
    const after = getDatabase()
      .prepare(
        `SELECT (SELECT COUNT(*) FROM outputs WHERE kind = 'video') AS outputs,
                (SELECT COUNT(*) FROM outputs WHERE kind = 'video' AND is_selected = 1) AS selected,
                (SELECT status FROM jobs WHERE kind = 'video_gen' ORDER BY created_at DESC LIMIT 1) AS job,
                (SELECT size_bytes FROM outputs WHERE kind = 'video' ORDER BY created_at DESC LIMIT 1) AS size`,
      )
      .get() as { outputs: number; selected: number; job: string; size: number };
    const probing = (await window.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('.canvas__video');
      return el ? JSON.stringify({ src: el.currentSrc.slice(0, 40), duration: Number.isFinite(el.duration) ? Math.round(el.duration) : null, readyState: el.readyState }) : 'none';
    })()`)) as string;
    console.log('[qa] 片子已上屏 =', played, '· 库', JSON.stringify(after), '· 播放器', probing);
    // 等首帧出来再截图，否则播放器区域是黑的
    await delay(2000);

    // 任务页应该能看到这条视频，并且「去画页」回到生成它的那一段
    // 侧栏在功能页是收起态（图标按钮），在首页是展开态（文字按钮）：两种都要能点
    const nav = (await window.webContents.executeJavaScript(
      `(() => {
        const icon = document.querySelector('.rail__iconbtn[aria-label="任务"]');
        if (icon) { icon.click(); return true; }
        const text = [...document.querySelectorAll('.navitem')].find((el) => el.textContent.trim() === '任务');
        if (!text) return false;
        text.click();
        return true;
      })()`,
    )) as boolean;
    await waitFor(window, `Boolean(document.querySelector('.taskcard'))`, 8000);
    await delay(500);
    const taskshot = await window.webContents.capturePage();
    await writeFile(path.join(qaArtifactDir(), 'qa-tasks-video.png'), taskshot.toPNG());
    const back = (await window.webContents.executeJavaScript(
      `(() => {
        for (const card of document.querySelectorAll('.taskcard')) {
          const btn = [...card.querySelectorAll('button')].find((el) => el.textContent.trim() === '去画页');
          if (btn) { btn.click(); return true; }
        }
        return false;
      })()`,
    )) as boolean;
    const backOk = await waitFor(window, `Boolean(document.querySelector('.canvas__video'))`, 10_000);
    const activeSeq = (await window.webContents.executeJavaScript(
      `document.querySelector('.segitem--active .segitem__seq')?.textContent ?? 'none'`,
    )) as string;
    console.log('[qa] 任务页去画页 →', JSON.stringify({ nav, back, backOk, activeSeq }));
  } finally {
    server.close();
    // 自检建的服务要连记录一起删掉：只关端口会留下一条指向死地址的服务，
    // 下次点生成就是「连不上 …」——2026-11-06 用户正是这么踩到的。
    if (mockId) deleteProvider(mockId);
    // 删完再还回去，顺序反了会被 deleteProvider 的兜底逻辑改到别的服务上；
    // 原服务可能已被用户删掉，确认还在才恢复，否则只会抛「选择的服务不存在」
    if (previousVideoId && getConfigView().providers.some((item) => item.id === previousVideoId)) {
      setVideoProvider(previousVideoId);
    }
  }
}

/** 没配视频服务时的画页：验证「为什么不能生成」说得清楚 */
export async function runCanvasEmptyQa(window: BrowserWindow): Promise<void> {
  if (!(await openModulePage(window, 'canvas'))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 10_000);
  if (!ready) return;
  await delay(400);
  await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.segitem')];
    if (items[1]) items[1].click();
    return true;
  })()`);
  const blocked = (await window.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('.alert--inline'); return el ? el.innerText : 'kein'; })()`,
  )) as string;
  const service = (await window.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('.view__actions'); return el ? el.innerText : 'kein'; })()`,
  )) as string;
  console.log('[qa] 无服务提示 →', JSON.stringify(blocked), '· 顶部', JSON.stringify(service));
  await delay(300);
}

/**
 * 画布「生成前确认参考图」里的形象描述入口自检：只读真实库，不调用模型。
 * 逐段点开，找到第一个带参考图的段落后断言按钮与文案都在。
 */
export async function runCanvasBriefQa(window: BrowserWindow): Promise<void> {
  if (!(await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 12_000))) {
    throw new Error('画布段落列表没有加载出来');
  }

  const picked = (await window.webContents.executeJavaScript(`(async () => {
    const items = [...document.querySelectorAll('.segitem')];
    for (const item of items) {
      item.click();
      for (let wait = 0; wait < 8; wait += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (document.querySelector('.canvas__reference-card')) return item.textContent.trim();
      }
    }
    return null;
  })()`)) as string | null;
  if (!picked) throw new Error('没有任何段落带参考图，形象描述入口无从验证');

  const act = (await window.webContents.executeJavaScript(`(() => {
    const button = document.querySelector('.canvas__reference-group-act button');
    return button ? button.textContent.trim() : null;
  })()`)) as string | null;
  if (!act || !act.includes('描述')) throw new Error('参考图标题右侧没有写描述的按钮');

  await window.webContents.executeJavaScript(`document.querySelector('.canvas__references')?.scrollIntoView({ block: 'center' })`);
  await delay(250);
  const shot = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-canvas-brief.png'), shot.toPNG()).catch(() => undefined);
  console.log(`[qa] 画布参考图描述入口自检通过（${picked} · 按钮「${act}」）`);
}
