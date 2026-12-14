// 画布傍支自检：AI Canvas 宿主窗口的入口、生成桥、节点持久化与各面板。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot } from '../../../platform/core/media-paths';
import { deleteProvider, getConfigView, saveProvider, setVideoProvider } from '../../../platform/config/config';
import assert from 'node:assert/strict';
import { listProjects } from '../../writing/project';
import { openCreationCanvasWindow } from '..';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor } from '../../../qa/dom';
import { dropQaProviders } from '../../../qa/flows/shell';
import { mockImageServer, imageServerPort, setImageServerPort } from '../../assets/qa/image-gen';
import { mockVideoServer, videoServerPort, setVideoServerPort } from '../../film/qa/video';

export async function waitForCanvasWindow(title: string, timeoutMs = 15_000): Promise<BrowserWindow | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const target = BrowserWindow.getAllWindows().find(
      (item) => !item.isDestroyed() && item.getTitle().includes(title),
    );
    if (target) return target;
    await delay(120);
  }
  return null;
}

/** AI Canvas 宿主窗口自检：入口、生成桥、节点持久化；图片模式可验证一次真实生成。 */
export async function runAiCanvasQa(): Promise<void> {
  const imageMode = process.env['STARMIX_AI_CANVAS_IMAGE'] === '1';
  const videoMode = process.env['STARMIX_AI_CANVAS_VIDEO'] === '1';
  const assetsMode = process.env['STARMIX_AI_CANVAS_ASSETS'] === '1';
  const dialogMode = process.env['STARMIX_AI_CANVAS_DIALOG'] === '1';
  const inlineMode = process.env['STARMIX_AI_CANVAS_INLINE'] === '1';
  const homeMode = process.env['STARMIX_AI_CANVAS_HOME'] === '1';
  const homeEpisodeMode = process.env['STARMIX_AI_CANVAS_HOME_EPISODE'] === '1';
  // 资产面板要读真实资产：优先找一个已有资产的项目，只读不改。
  const assetProject = assetsMode
    ? (getDatabase()
        .prepare('SELECT p.id FROM projects p JOIN assets a ON a.project_id = p.id GROUP BY p.id LIMIT 1')
        .get() as { id: string } | undefined)
    : undefined;
  const projectId = imageMode
    ? 'prj_qa_ai_canvas_image'
    : videoMode
      ? 'prj_qa_ai_canvas_video'
      : assetsMode
        ? assetProject?.id ?? listProjects()[0]?.id ?? 'prj_qa_ai_canvas_assets'
        : dialogMode
          ? 'prj_qa_ai_canvas_dialog'
          : inlineMode
            ? listProjects()[0]?.id ?? 'prj_qa_ai_canvas_inline'
            : 'prj_qa_ai_canvas';
  openCreationCanvasWindow(projectId, { home: homeMode || homeEpisodeMode });
  const target = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!target) {
    console.log('[qa] AI 画布窗口未打开');
    return;
  }
  target.webContents.on('console-message', (...args: unknown[]) => {
    const details = args[1] as { level?: string; message?: string } | undefined;
    if (details?.message) console.log('[canvas]', details.level ?? '', details.message);
  });

  if (homeEpisodeMode) {
    await runAiCanvasHomeEpisodeQa(target);
    return;
  }

  if (homeMode) {
    await runAiCanvasHomeQa(target);
    return;
  }

  const ready = await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);  const bridgeReady = await target.webContents.executeJavaScript(`Boolean(window.starmixCanvas)`);
  console.log('[qa] AI 画布挂载 =', ready, '· 生成桥 =', bridgeReady);
  if (!ready) {
    const text = (await target.webContents.executeJavaScript(
      `document.body.innerText.replace(/\\s+/g, ' ').slice(0, 300)`,
    )) as string;
    console.log('[qa] 画布未挂载，页面文本 =', JSON.stringify(text));
    return;
  }

  if (imageMode) {
    await runAiCanvasImageQa(target);
    return;
  }

  if (videoMode) {
    await runAiCanvasVideoQa(target);
    return;
  }

  if (assetsMode) {
    await runAiCanvasAssetsQa(target);
    return;
  }

  if (dialogMode) {
    await runAiCanvasDialogQa(target);
    return;
  }

  if (inlineMode) {
    await runAiCanvasInlineQa(target, projectId);
    return;
  }

  const hasNode = await waitFor(target, `document.querySelectorAll('.react-flow__node').length > 0`, 1000);
  if (!hasNode) {
    await target.webContents.executeJavaScript(`(() => {
      const hit = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === '生成文本');
      if (hit) hit.click();
      return Boolean(hit);
    })()`);
    const created = await waitFor(target, `document.querySelectorAll('.react-flow__node').length > 0`, 8000);
    console.log('[qa] AI 画布建节点 =', created);
  }
  // 自动保存有 2 秒合并窗口，关窗前留出落盘时间
  await delay(3200);

  const shot = path.join(qaArtifactDir(), 'qa-ai-canvas.png');
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  console.log('[qa] AI 画布截图 →', shot);

  target.close();
  await delay(1000);
  openCreationCanvasWindow(projectId);
  const reopened = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!reopened) {
    console.log('[qa] AI 画布重开失败');
    return;
  }
  const persisted = await waitFor(reopened, `document.querySelectorAll('.react-flow__node').length > 0`, 15_000);
  console.log('[qa] AI 画布重开后节点保留 =', persisted);
  const reopenShot = path.join(qaArtifactDir(), 'qa-ai-canvas-reopen.png');
  await writeFile(reopenShot, (await reopened.webContents.capturePage()).toPNG());
  console.log('[qa] AI 画布重开截图 →', reopenShot);
}

async function runAiCanvasImageQa(target: BrowserWindow): Promise<void> {
  const hasNode = await waitFor(target, `document.querySelectorAll('.react-flow__node').length > 0`, 1500);
  if (!hasNode) {
    await target.webContents.executeJavaScript(`(() => {
      const hit = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === '生成图像');
      if (hit) hit.click();
      return Boolean(hit);
    })()`);
    const created = await waitFor(target, `document.querySelectorAll('.react-flow__node').length > 0`, 8000);
    console.log('[qa] 图像节点创建 =', created);
  }

  if (!(await waitFor(target, `Boolean(window.__starmixCanvasQa)`, 8000))) {
    console.log('[qa] AI 画布自检钩子未就绪');
    return;
  }

  const nodeId = await target.webContents.executeJavaScript(`window.__starmixCanvasQa.nodeIds()[0]`);
  if (!nodeId) {
    console.log('[qa] 没有可用的图像节点');
    return;
  }
  await target.webContents.executeJavaScript(
    `window.__starmixCanvasQa.setPrompt(${JSON.stringify(nodeId)}, '雨夜霓虹下的黑猫，电影感，低角度跟拍')`,
  );
  console.log('[qa] 图像节点 id =', nodeId);

  // 输出历史入口：面板由宿主装配，按钮在资产按钮旁边，点开要能看到状态变化。
  const historyEntry = await target.webContents.executeJavaScript(
    `Boolean(document.querySelector('[data-starmix-history-toggle]'))`,
  );
  const historyOpen = await target.webContents.executeJavaScript(`(() => {
    const button = document.querySelector('[data-starmix-history-toggle]');
    if (!button) return false;
    button.click();
    const opened = Boolean(window.__starmixCanvasQa.state().historyPanelOpen);
    window.__starmixCanvasQa.state().setHistoryPanelOpen(false);
    return opened;
  })()`);
  console.log('[qa] 输出历史入口 =', historyEntry, '· 打开 =', historyOpen);

  // @ 提及：用一张本地协议图验证提示词会被改写成 {image 1}，并进入参考图列表。
  const mention = await target.webContents.executeJavaScript(`(async () => {
    const state = window.__starmixCanvasQa.state();
    const id = 'qa-mention-image';
    state.addNode({
      id, type: 'source-image', position: { x: 0, y: 0 },
      data: { type: 'source-image', role: 'source', status: 'success', label: '参考图',
        imageUrl: 'starmix-media://local/qa/reference.png' },
    });
    const result = await window.__starmixCanvasQa.mentionImages('参考 @{qa-mention-image:参考图} 再画');
    const live = window.__starmixCanvasQa.state();
    live.setNodes(live.nodes.filter((node) => node.id !== id));
    return result;
  })()`).catch(() => null);
  console.log('[qa] @ 提及改写 =', JSON.stringify(mention));

  // 资产保存桥：用不存在的目标版本探一次，确认 IPC 已接到资产域。
  const assetBridge = await target.webContents.executeJavaScript(`(async () => {
    const projectId = window.__starmixCanvasQa.state().currentProjectId;
    try {
      await window.starmixCanvas.saveImageToAssetVersion({ projectId, versionId: 'qa-missing-version' });
      return 'unexpected-ok';
    } catch (error) {
      return String(error && error.message || error);
    }
  })()`);
  console.log('[qa] 资产保存桥 =', assetBridge);

  if (process.env['STARMIX_AI_CANVAS_GENERATE'] === '1') {
    // 只走仓库自带的本地模拟图像服务：验证 IPC → 预设 → 落盘 → 节点回显，不碰真实密钥与配额。
    dropQaProviders();
    const server = mockImageServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    setImageServerPort(address && typeof address === 'object' ? address.port : 0);
    console.log('[qa] 模拟图像端口 =', imageServerPort);
    const selfCheck = await fetch(`http://127.0.0.1:${imageServerPort}/mock.png`)
      .then((response) => response.status)
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    console.log('[qa] 模拟图像自检 =', selfCheck);
    // 隔离配置里可能残留上一轮的模拟服务；先删干净，确保默认图片服务指向本次端口。
    for (const provider of getConfigView().providers.filter((item) => item.kind === 'image')) {
      try {
        deleteProvider(provider.id);
      } catch {
        // 下一轮读取配置会暴露删除失败
      }
    }
    saveProvider({
      kind: 'image',
      name: '本地模拟图像',
      baseUrl: `http://127.0.0.1:${imageServerPort}`,
      model: 'nano-banana-fast',
      apiKey: 'sk-mock',
    });
    try {
      const result = await target.webContents.executeJavaScript(
        `window.__starmixCanvasQa.generate(${JSON.stringify(nodeId)})`,
      );
      console.log('[qa] 生成返回 =', JSON.stringify(result));
      const node = await target.webContents.executeJavaScript(`(() => {
        const state = window.__starmixCanvasQa.state();
        const node = state.nodes.find((item) => item.id === ${JSON.stringify(nodeId)});
        return node ? { status: node.data.status, imageUrl: node.data.imageUrl, error: node.data.error } : null;
      })()`);
      console.log('[qa] 节点结果 =', JSON.stringify(node));
      // 图片可能经预览缓存转成 blob:，这里只认「节点里的图真的解码成功」。
      const rendered = await waitFor(
        target,
        `(() => [...document.querySelectorAll('.react-flow__node img')].some((img) => img.complete && img.naturalWidth > 0))()`,
        20_000,
      );
      console.log('[qa] 图片渲染 =', rendered);

      const history = await waitFor(
        target,
        `window.__starmixCanvasQa.state().outputHistoryRecords.length > 0`,
        5_000,
      );
      const historyCount = (await target.webContents.executeJavaScript(
        `window.__starmixCanvasQa.state().outputHistoryRecords.length`,
      )) as number;
      console.log('[qa] 输出历史 =', history, '· 条数 =', historyCount);

      if (process.env['STARMIX_AI_CANVAS_SAVE_DIR'] && node && typeof node.imageUrl === 'string') {
        const saved = (await target.webContents.executeJavaScript(
          `window.starmixCanvas.saveOutput({ fileUrl: ${JSON.stringify(node.imageUrl)}, suggestedName: 'qa-ai-canvas-image.png' })`,
        )) as string | null;
        const savedPath = saved ?? '';
        console.log(
          '[qa] 另存为 =',
          savedPath,
          savedPath && existsSync(savedPath) ? `${readFileSync(savedPath).length} B` : 'missing',
        );
      }
    } finally {
      server.close();
    }
  }

  await delay(1000);
  const shot = path.join(qaArtifactDir(), 'qa-ai-canvas-image.png');
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  console.log('[qa] AI 画布图片模式截图 →', shot);
}

/** 读视频参数面板：滑杆上下限、参考帧角色、分辨率档位、H3 入口是否跟服务能力一致。 */
async function readAiCanvasVideoParams(target: BrowserWindow, nodeId: string): Promise<Record<string, unknown>> {
  // 生成完的节点点开的是播放器，直接用 store 打开弹层，免得点到播放器上。
  const clicked = (await target.webContents.executeJavaScript(`(() => {
    const store = window.__starmixCanvasQa.state();
    if (!store.openNodeDialog) return false;
    store.openNodeDialog(${JSON.stringify(nodeId)});
    return true;
  })()`)) as boolean;
  if (!(await waitFor(target, `Boolean(document.querySelector('.ai-dialog-float'))`, 5000))) {
    return { clicked, dialog: false };
  }
  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-video-dialog.png'), (await target.webContents.capturePage()).toPNG());
  await target.webContents.executeJavaScript(`(() => {
    const pill = document.querySelector('.ai-dialog-float .ui-schema-menu-trigger');
    if (pill) pill.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return Boolean(pill);
  })()`);
  await waitFor(target, `Boolean(document.querySelector('.rh-duration-input'))`, 4000);
  await delay(300);
  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-video-params.png'), (await target.webContents.capturePage()).toPNG());
  return (await target.webContents.executeJavaScript(`(() => {
    const slider = document.querySelector('.rh-duration-input');
    return {
      clicked: true,
      sliderMin: slider ? slider.getAttribute('min') : null,
      sliderMax: slider ? slider.getAttribute('max') : null,
      sections: [...document.querySelectorAll('.ai-dialog-float .img-rp-section-label')]
        .map((el) => (el.textContent || '').replace('＋ 添加', '').replace('!', '').replace(/\\s+/g, '').trim())
        .filter(Boolean),
      h3Entry: [...document.querySelectorAll('button')].some((el) => (el.textContent || '').trim() === 'H3 转化'),
    };
  })()`)) as Record<string, unknown>;
}

async function runAiCanvasVideoQa(target: BrowserWindow): Promise<void> {
  if (!(await waitFor(target, `Boolean(window.__starmixCanvasQa)`, 8000))) {
    console.log('[qa] AI 画布自检钩子未就绪');
    return;
  }

  const findNode = `window.__starmixCanvasQa.state().nodes.find((item) => item.type === 'ai-video')?.id ?? null`;
  let nodeId = (await target.webContents.executeJavaScript(findNode)) as string | null;
  if (!nodeId) {
    await target.webContents.executeJavaScript(`(() => {
      const hit = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === '生成视频');
      if (hit) hit.click();
      return Boolean(hit);
    })()`);
    await waitFor(target, `Boolean(window.__starmixCanvasQa.state().nodes.find((item) => item.type === 'ai-video'))`, 8000);
    nodeId = (await target.webContents.executeJavaScript(findNode)) as string | null;
  }
  if (!nodeId) {
    console.log('[qa] 没有可用的视频节点');
    return;
  }
  await target.webContents.executeJavaScript(
    `window.__starmixCanvasQa.setPrompt(${JSON.stringify(nodeId)}, '雨夜霓虹下的黑猫缓缓回头，低角度跟拍')`,
  );
  console.log('[qa] 视频节点 id =', nodeId);

  // 只验证桥已接通：空提示词会在调用模型前被拒，不会消耗真实配额。
  const promptProbe = (await target.webContents.executeJavaScript(
    `window.starmixCanvas.transformPrompt({ prompt: '', references: [] }).then(() => 'ok', (error) => String(error && error.message || error))`,
  )) as string;
  console.log('[qa] H3 转化桥 =', promptProbe.includes('请先填写视频提示词') ? 'ready' : promptProbe);

  if (process.env['STARMIX_AI_CANVAS_GENERATE'] === '1') {
    // 与画页自检共用同一段本地模拟视频服务，只验证生成桥，不碰真实配额。
    dropQaProviders();
    const server = mockVideoServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    setVideoServerPort(address && typeof address === 'object' ? address.port : 0);
    console.log('[qa] 模拟视频端口 =', videoServerPort);
    // 生成走 config.videoProviderId，把它指到本次模拟服务即可，无需删除用户自己的视频服务。
    const beforeIds = new Set(getConfigView().providers.map((item) => item.id));
    const mockSaved = saveProvider({
      kind: 'video',
      name: '本地模拟视频',
      baseUrl: `http://127.0.0.1:${videoServerPort}`,
      model: 'wan-3.0',
      apiKey: 'sk-mock',
    });
    const mockId = mockSaved.providers.find((item) => !beforeIds.has(item.id))?.id ?? null;
    if (mockId) setVideoProvider(mockId);
    try {
      const result = await target.webContents.executeJavaScript(
        `window.__starmixCanvasQa.generate(${JSON.stringify(nodeId)})`,
      );
      console.log('[qa] 视频生成返回 =', JSON.stringify(result));
      const node = await target.webContents.executeJavaScript(`(() => {
        const state = window.__starmixCanvasQa.state();
        const node = state.nodes.find((item) => item.id === ${JSON.stringify(nodeId)});
        return node ? { status: node.data.status, videoUrl: node.data.videoUrl, error: node.data.error } : null;
      })()`);
      console.log('[qa] 视频节点结果 =', JSON.stringify(node));
      // 视频播放器在点击前只显示封面，点开后才挂载 <video>；顺带验证 starmix-media 能否真正读取。
      const clicked = await target.webContents.executeJavaScript(`(() => {
        const btn = [...document.querySelectorAll('.react-flow__node button')].find((el) => (el.textContent || '').includes('点击播放'));
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      console.log('[qa] 点开视频 =', clicked);
      const mounted = await waitFor(
        target,
        `(() => { const v = document.querySelector('.react-flow__node video'); return Boolean(v && (v.readyState >= 1 || v.error)); })()`,
        15_000,
      );
      const playback = await target.webContents.executeJavaScript(`(() => {
        const video = document.querySelector('.react-flow__node video');
        return video ? {
          readyState: video.readyState,
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
          error: video.error ? video.error.code : null,
        } : null;
      })()`);
      console.log('[qa] 视频元素 =', mounted, JSON.stringify(playback));
    } finally {
      server.close();
    }
    const panel = await readAiCanvasVideoParams(target, nodeId);
    console.log('[qa] 视频参数面板 =', JSON.stringify(panel));
  }

  await delay(1000);
  const shot = path.join(qaArtifactDir(), 'qa-ai-canvas-video.png');
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  console.log('[qa] AI 画布视频模式截图 →', shot);
}

/** 画布首页自检：空态新建「画布」、进入画布、回首页、删除。 */
async function runAiCanvasHomeQa(target: BrowserWindow): Promise<void> {
  const home = await waitFor(target, `Boolean(document.querySelector('[data-starmix-canvas-create]'))`, 15_000);
  if (!home) {
    const text = (await target.webContents.executeJavaScript(
      `document.body.innerText.replace(/\\s+/g, ' ').slice(0, 300)`,
    )) as string;
    console.log('[qa] 画布首页未渲染，页面文本 =', JSON.stringify(text));
    return;
  }
  console.log('[qa] 画布首页（空态）=', JSON.stringify(await readCanvasHomeSummary(target)));

  // 新建普通画布后直接进入画布。
  await target.webContents.executeJavaScript(`document.querySelector('[data-starmix-canvas-create]')?.click()`);
  const created = await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);
  console.log('[qa] 新建画布进入画布 =', created);
  if (!created) return;

  // 回首页应看到「画布 1」卡片。
  await target.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find((item) => item.textContent?.includes("返回首页"))?.click()`);
  const back = await waitFor(target, `document.querySelectorAll('[data-canvas-entry-kind="canvas"]').length > 0`, 15_000);
  console.log('[qa] 画布首页（新建后）=', back, JSON.stringify(await readCanvasHomeSummary(target)));
  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-home.png'), (await target.webContents.capturePage()).toPNG());

  // 点卡片应进入对应画布。
  await target.webContents.executeJavaScript(`document.querySelector('[data-canvas-entry-kind="canvas"]')?.click()`);
  const entered = await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);
  console.log('[qa] 首页进画布 =', entered);
  if (!entered) return;

  // 删除后卡片应消失。
  await target.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find((item) => item.textContent?.includes("返回首页"))?.click()`);
  await waitFor(target, `document.querySelectorAll('[data-canvas-entry-kind="canvas"]').length > 0`, 15_000);
  await target.webContents.executeJavaScript(`document.querySelector('[data-canvas-entry-kind="canvas"] [aria-label^="删除画布"]')?.click()`);
  const dialog = await waitFor(target, `Boolean(document.querySelector('[role="dialog"] .ui-btn--danger'))`, 5000);
  if (dialog) {
    await target.webContents.executeJavaScript(`document.querySelector('[role="dialog"] .ui-btn--danger')?.click()`);
  }
  const removed = await waitFor(target, `document.querySelectorAll('[data-canvas-entry-kind="canvas"]').length === 0`, 15_000);
  console.log('[qa] 删除画布 =', dialog, '· 卡片已消失 =', removed);

  // 一次性清空：再建一份，移除版本键后重载，迁移应把旧画布全部删掉。
  await target.webContents.executeJavaScript(`document.querySelector('[data-starmix-canvas-create]')?.click()`);
  await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);
  await target.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find((item) => item.textContent?.includes("返回首页"))?.click()`);
  await waitFor(target, `document.querySelectorAll('[data-canvas-entry-kind="canvas"]').length > 0`, 15_000);
  await target.webContents.executeJavaScript(`localStorage.removeItem('starmix.canvasStorageVersion')`);
  const reloaded = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 8000);
    target.webContents.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  target.webContents.reload();
  await reloaded;
  await delay(300);
  const homeReloaded = await waitFor(target, `Boolean(document.querySelector('[data-starmix-canvas-create]'))`, 20_000);
  const wiped = homeReloaded
    && await waitFor(target, `document.querySelectorAll('[data-canvas-entry-kind="canvas"]').length === 0`, 5000);
  const storageVersion = (await target.webContents.executeJavaScript(
    `localStorage.getItem('starmix.canvasStorageVersion')`,
  )) as string | null;
  console.log('[qa] 旧画布一次性清空 =', wiped, '· 存储版本 =', storageVersion);

  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-home-entered.png'), (await target.webContents.capturePage()).toPNG());
}

async function readCanvasHomeSummary(target: BrowserWindow): Promise<{
  canvases: number;
  storyboards: number;
  titles: string[];
  columns: number;
  width: number;
}> {
  return (await target.webContents.executeJavaScript(`(() => ({
    canvases: document.querySelectorAll('[data-canvas-entry-kind="canvas"]').length,
    storyboards: document.querySelectorAll('[data-canvas-entry-kind="storyboard"]').length,
    titles: [...document.querySelectorAll('[data-starmix-canvas-entry]')].map((item) => item.innerText.replace(/\\s+/g, ' ').slice(0, 40)),
    columns: (() => {
      const grid = document.querySelector('[data-canvas-entry-kind="canvas"]')?.parentElement;
      return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0;
    })(),
    width: window.innerWidth,
  }))()`)) as { canvases: number; storyboards: number; titles: string[]; columns: number; width: number };
}

/** 重新加载画布窗口并等页面就绪，避免在导航过程中执行脚本。 */
async function loadCanvasWindow(target: BrowserWindow, open: () => void): Promise<void> {
  const loaded = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 8000);
    target.webContents.once('did-finish-load', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  open();
  await loaded;
  await delay(300);
}

/**
 * 首页点「分镜画布」卡片：应进入该集的画布，并按分镜清单铺出节点。
 * 分镜画布只列已建过的画布：首页没有条目时先按「送入画布」同一条路建一份，再回首页点卡片。
 */
async function runAiCanvasHomeEpisodeQa(target: BrowserWindow): Promise<void> {
  let rendered = await waitFor(target, `Boolean(document.querySelector('[data-canvas-entry-kind="storyboard"]'))`, 5000);
  const set = getDatabase()
    .prepare(
      `SELECT s.episode_id AS episodeId, s.duration_target AS durationTarget, s.set_id AS setId, COUNT(*) AS segs
         FROM segments s
        WHERE s.set_id IS NOT NULL
        GROUP BY s.episode_id, s.duration_target, s.set_id
        ORDER BY segs DESC
        LIMIT 1`,
    )
    .get() as { episodeId: string; durationTarget: number; setId: string; segs: number } | undefined;
  const episode = set
    ? (getDatabase()
        .prepare('SELECT project_id AS projectId FROM episodes WHERE id = ?')
        .get(set.episodeId) as { projectId: string } | undefined)
    : undefined;
  if (!rendered) {
    if (!set || !episode) {
      console.log('[qa] 库里还没有带套的分镜，跳过首页分镜画布自检');
      return;
    }
    await loadCanvasWindow(target, () => openCreationCanvasWindow(episode.projectId, {
      episodeId: set.episodeId,
      setId: set.setId,
      durationTarget: set.durationTarget,
    }));
    await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);
    await loadCanvasWindow(target, () => openCreationCanvasWindow(episode.projectId, { home: true }));
    rendered = await waitFor(target, `Boolean(document.querySelector('[data-canvas-entry-kind="storyboard"]'))`, 15_000);
    if (!rendered) {
      console.log('[qa] 建好分镜画布后首页仍没有分镜画布条目');
      return;
    }
  }

  await target.webContents.executeJavaScript(`document.querySelector('[data-canvas-entry-kind="storyboard"]')?.click()`);
  const entered = await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);
  console.log('[qa] 首页进分镜画布 =', entered);
  if (!entered) return;

  // 铺入分镜：等节点落地，核对视频节点数与映射键已记下。
  await waitFor(target, `window.__starmixCanvasQa?.nodeIds().length > 0`, 20_000);
  const nodes = (await target.webContents.executeJavaScript(
    `window.__starmixCanvasQa.nodeIds()`,
  )) as string[];
  const bound = (await target.webContents.executeJavaScript(
    `JSON.parse(localStorage.getItem('starmix.canvasBindings.v2') || '[]').length`,
  )) as number;
  // 节点应在视野内：适配后视口中心要落在节点包围盒附近。
  const view = (await target.webContents.executeJavaScript(`(() => {
    const pane = document.querySelector('.react-flow__viewport');
    const node = document.querySelector('.react-flow__node');
    const box = node ? node.getBoundingClientRect() : null;
    return {
      viewport: pane ? pane.style.transform : '',
      node: box ? { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } : null,
      inner: { w: window.innerWidth, h: window.innerHeight },
    };
  })()`)) as { viewport: string; node: { x: number; y: number; w: number; h: number } | null; inner: { w: number; h: number } };
  console.log('[qa] 分镜画布节点 =', nodes.length, '· 绑定数 =', bound, '· 视图 =', JSON.stringify(view));

  // 节点是否已被测量：宽度为 0 说明 React Flow 还没量出尺寸，此时适配无效。
  const measured = (await target.webContents.executeJavaScript(`(() => {
    const nodes = [...document.querySelectorAll('.react-flow__node')];
    return { count: nodes.length, widths: nodes.map((n) => Math.round(n.getBoundingClientRect().width)) };
  })()`)) as { count: number; widths: number[] };
  console.log('[qa] 节点测量宽度 =', JSON.stringify(measured));

  // 再手动适配一次，验证是适配时机问题还是适配本身失效。
  // 适配探测：自动适配有没有派发过、节点有没有进视野。
  const fitProbe = (await target.webContents.executeJavaScript(`(() => {
    const node = document.querySelector('.react-flow__node');
    const box = node ? node.getBoundingClientRect() : null;
    const state = window.__starmixCanvasQa.state();
    return {
      node: box ? { x: Math.round(box.x), y: Math.round(box.y) } : null,
      currentProjectId: state.currentProjectId,
      loadStatus: state.projectLoadStatus,
      nodeCount: state.nodes.length,
      inner: { w: window.innerWidth, h: window.innerHeight },
    };
  })()`)) as { node: { x: number; y: number } | null; currentProjectId: string | null; loadStatus: string; nodeCount: number; inner: { w: number; h: number } };
  console.log('[qa] 适配探测 =', JSON.stringify(fitProbe));

  // 节点要落在画面中央：贴边看不见等于没适配。
  const centerX = fitProbe.inner.w / 2;
  const centerY = fitProbe.inner.h / 2;
  if (fitProbe.node) {
    const inView = Math.abs(fitProbe.node.x + 160 - centerX) < centerX / 2
      && Math.abs(fitProbe.node.y + 90 - centerY) < centerY / 2;
    console.log('[qa] 节点已适配到视野中央 =', inView);
  }

  // 再次送入同一集套：应复用同一份画布，而不是新建。
  if (set && episode) {
    const bindingBefore = await readStoryboardCanvasId(target);
    await loadCanvasWindow(target, () => openCreationCanvasWindow(episode.projectId, {
      episodeId: set.episodeId,
      setId: set.setId,
      durationTarget: set.durationTarget,
    }));
    await waitFor(target, `Boolean(document.querySelector('.react-flow'))`, 20_000);
    const bindingAfter = await readStoryboardCanvasId(target);
    const projectCount = (await target.webContents.executeJavaScript(
      `window.__starmixCanvasQa.state().projects.length`,
    )) as number;
    console.log('[qa] 重复送入复用画布 =', Boolean(bindingBefore) && bindingBefore === bindingAfter,
      '· canvasId =', bindingAfter, '· 画布数 =', projectCount);
  }
  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-home-episode.png'), (await target.webContents.capturePage()).toPNG());
}

async function readStoryboardCanvasId(target: BrowserWindow): Promise<string | null> {
  return (await target.webContents.executeJavaScript(
    `JSON.parse(localStorage.getItem('starmix.canvasBindings.v2') || '[]')[0]?.canvasId ?? null`,
  )) as string | null;
}

async function runAiCanvasAssetsQa(target: BrowserWindow): Promise<void> {
  if (!(await waitFor(target, `Boolean(document.querySelector('[data-starmix-assets-toggle]'))`, 8000))) {
    console.log('[qa] 资产面板入口未渲染');
    return;
  }
  const before = (await target.webContents.executeJavaScript(
    `document.querySelectorAll('.react-flow__node').length`,
  )) as number;
  const beforeIds = (await target.webContents.executeJavaScript(
    `window.__starmixCanvasQa.nodeIds()`,
  )) as string[];
  await target.webContents.executeJavaScript(`document.querySelector('[data-starmix-assets-toggle]')?.click()`);
  const opened = await waitFor(target, `Boolean(document.querySelector('[data-starmix-assets-panel]'))`, 5000);
  await waitFor(
    target,
    `(() => {
      const panel = document.querySelector('[data-starmix-assets-panel]');
      return Boolean(panel && !panel.innerText.includes('读取中'));
    })()`,
    10_000,
  );
  const summary = (await target.webContents.executeJavaScript(`(() => {
    const panel = document.querySelector('[data-starmix-assets-panel]');
    return {
      text: panel ? panel.innerText.replace(/\\s+/g, ' ').slice(0, 120) : '',
      items: panel ? panel.querySelectorAll('[data-starmix-asset-item]').length : 0,
    };
  })()`)) as { text: string; items: number };
  console.log('[qa] 资产面板 =', opened, JSON.stringify(summary));
  const thumbsReady = await waitFor(
    target,
    `(() => {
      const panel = document.querySelector('[data-starmix-assets-panel]');
      const imgs = panel ? [...panel.querySelectorAll('img')] : [];
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    })()`,
    10_000,
  );
  console.log('[qa] 资产缩略图 =', thumbsReady);

  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-assets-panel.png'), (await target.webContents.capturePage()).toPNG());

  if (summary.items > 0) {
    await target.webContents.executeJavaScript(`document.querySelector('[data-starmix-asset-item]')?.click()`);
    const added = await waitFor(
      target,
      `document.querySelectorAll('.react-flow__node').length > ${before}`,
      8000,
    );
    const inserted = (await target.webContents.executeJavaScript(`(() => {
      const state = window.__starmixCanvasQa.state();
      const id = state.nodes.map((node) => node.id).find((value) => !${JSON.stringify(beforeIds)}.includes(value));
      const node = id ? state.nodes.find((item) => item.id === id) : null;
      return node ? { id: node.id, type: node.type, label: node.data.label, starmix: node.data.starmix ?? null } : null;
    })()`)) as { id: string; type: string; label: string; starmix: unknown } | null;
    console.log('[qa] 资产节点插入 =', added, JSON.stringify(inserted));
    if (inserted?.id) {
      // 换图入口：有资产身份就该出现；资产有多张图时实际点第二张，确认节点数据立即跟着变。
      const switched = (await target.webContents.executeJavaScript(`(async () => {
        const nodeId = ${JSON.stringify(inserted.id)};
        const node = window.__starmixCanvasQa.state().nodes.find((item) => item.id === nodeId);
        const assetId = node?.data?.starmix?.assetId ?? '';
        if (!assetId || !window.starmixCanvas?.listAssetImages) return { missing: true };
        const images = await window.starmixCanvas.listAssetImages(assetId);
        const root = document.querySelector('.react-flow__node[data-id="' + nodeId + '"]');
        const controlButton = root?.querySelector('[data-starmix-asset-switch]');
        const control = Boolean(controlButton);
        const label = (controlButton?.textContent ?? '').replace(/\\s+/g, ' ').trim();
        const before = node?.data?.imageUrl ?? '';
        if (!control || images.length < 2) return { control, label, images: images.length, switched: false, before };
        root.querySelector('[data-starmix-asset-switch]').click();
        let items = [];
        for (let attempt = 0; attempt < 20 && items.length === 0; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          items = [...document.querySelectorAll('[data-starmix-asset-image-item]')];
        }
        const next = items.find((item) => !item.classList.contains('border-brand'));
        next?.click();
        await new Promise((resolve) => setTimeout(resolve, 200));
        const after = window.__starmixCanvasQa.state().nodes.find((item) => item.id === nodeId)?.data;
        return {
          control,
          label,
          images: images.length,
          switched: Boolean(after && after.imageUrl !== before),
          before,
          after: after?.imageUrl ?? '',
          imageId: after?.starmix?.imageId ?? '',
        };
      })()`)) as { missing?: boolean; control?: boolean; label?: string; images?: number; switched?: boolean; before?: string; after?: string; imageId?: string };
      console.log('[qa] 资产节点换图 =', JSON.stringify(switched));
      if (!switched?.missing && !switched?.control) console.log('[qa] 资产节点缺少换图入口');
      if (!switched?.missing && (switched?.images ?? 0) >= 2 && !switched?.switched) {
        console.log('[qa] 切换图片后节点数据未更新');
      }
    }
    // 自检不把资产节点留在用户项目里：验证完就删掉。
    if (inserted?.id) {
      await target.webContents.executeJavaScript(`window.__starmixCanvasQa.state().deleteNode(${JSON.stringify(inserted.id)})`);
      await delay(400);
    }
  }

  await delay(800);
  const shot = path.join(qaArtifactDir(), 'qa-ai-canvas-assets.png');
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  console.log('[qa] AI 画布资产面板截图 →', shot);
}

async function runAiCanvasDialogQa(target: BrowserWindow): Promise<void> {
  if (!(await waitFor(target, `Boolean(window.__starmixCanvasQa)`, 8000))) {
    console.log('[qa] AI 画布自检钩子未就绪');
    return;
  }
  await target.webContents.executeJavaScript(`(() => {
    const hit = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === '生成图像');
    if (hit) hit.click();
    return Boolean(hit);
  })()`);
  if (!(await waitFor(target, `Boolean(document.querySelector('.react-flow__node'))`, 8000))) {
    console.log('[qa] 图片节点未创建');
    return;
  }
  const nodeId = (await target.webContents.executeJavaScript(
    `window.__starmixCanvasQa.state().nodes.find((node) => node.type === 'ai-image')?.id ?? null`,
  )) as string | null;
  if (!nodeId) return;

  await target.webContents.executeJavaScript(`(() => {
    const node = document.querySelector('.react-flow__node');
    node?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return Boolean(node);
  })()`);
  const dialog = await waitFor(target, `Boolean(document.querySelector('.ai-dialog-float'))`, 5000);
  console.log('[qa] 弹层打开 =', dialog);

  // 用本地模拟图像服务验证「弹层里选服务 → 点发送 → 桥接生成」这条真实用户路径。
  dropQaProviders();
  const server = mockImageServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  setImageServerPort(address && typeof address === 'object' ? address.port : 0);
  for (const provider of getConfigView().providers.filter((item) => item.kind === 'image')) {
    try {
      deleteProvider(provider.id);
    } catch {
      // 下一轮读取配置会暴露删除失败
    }
  }
  const beforeIds = new Set(getConfigView().providers.map((item) => item.id));
  const saved = saveProvider({
    kind: 'image',
    name: '本地模拟图像',
    baseUrl: `http://127.0.0.1:${imageServerPort}`,
    model: 'nano-banana-fast',
    apiKey: 'sk-mock',
  });
  const providerId = saved.providers.find((item) => !beforeIds.has(item.id))?.id ?? '';
  try {
    // 重开弹层，让服务选择器重新读取刚保存的模拟服务（选项只在挂载时拉一次）。
    await target.webContents.executeJavaScript(`window.__starmixCanvasQa.state().closeNodeDialog()`);
    await delay(200);
    await target.webContents.executeJavaScript(`(() => {
      const node = document.querySelector('.react-flow__node');
      node?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return Boolean(node);
    })()`);
    await waitFor(target, `Boolean(document.querySelector('[data-starmix-preset-select]'))`, 5000);
    const selected = (await target.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('[data-starmix-preset-select]');
      if (!el) return false;
      el.value = ${JSON.stringify(providerId)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`)) as boolean;
    await target.webContents.executeJavaScript(
      `window.__starmixCanvasQa.setPrompt(${JSON.stringify(nodeId)}, '雨夜霓虹下的黑猫，电影感，低角度跟拍')`,
    );
    await delay(300);
    const submitted = (await target.webContents.executeJavaScript(`(() => {
      const button = document.querySelector('.prompt-submit-btn');
      if (!button || button.classList.contains('disabled')) return false;
      button.click();
      return true;
    })()`)) as boolean;
    const settled = await waitFor(
      target,
      `(() => {
        const node = window.__starmixCanvasQa.state().nodes.find((item) => item.id === ${JSON.stringify(nodeId)});
        return Boolean(node && (node.data.status === 'success' || node.data.status === 'error'));
      })()`,
      90_000,
    );
    const result = await target.webContents.executeJavaScript(`(() => {
      const node = window.__starmixCanvasQa.state().nodes.find((item) => item.id === ${JSON.stringify(nodeId)});
      return node ? { status: node.data.status, providerId: node.data.providerId, imageUrl: node.data.imageUrl, error: node.data.error } : null;
    })()`);
    console.log('[qa] 弹层生成 =', JSON.stringify({ selected, submitted, settled, result }));
  } finally {
    server.close();
  }

  await delay(800);
  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-dialog-generate.png'), (await target.webContents.capturePage()).toPNG());
}

/** 内联媒体自检：塞一张 data: 图片 → 保存应把它写进媒体目录，重开后地址应已换成 starmix-media://。 */
async function runAiCanvasInlineQa(target: BrowserWindow, projectId: string): Promise<void> {
  const injected = (await target.webContents.executeJavaScript(`(() => {
    const state = window.__starmixCanvasQa.state();
    const id = 'qa-inline-node';
    state.addNode({
      id,
      type: 'source-image',
      position: { x: 60, y: 60 },
      data: {
        type: 'source-image',
        role: 'source',
        status: 'success',
        label: '内联媒体自检',
        imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      },
    });
    return { id, projectId: state.currentProjectId, before: state.nodes.length };
  })()`)) as { id: string; projectId: string; before: number };
  console.log('[qa] 内联媒体注入 =', JSON.stringify(injected));

  const outcome = (await target.webContents.executeJavaScript(`(async () => {
    const state = window.__starmixCanvasQa.state();
    const result = await state.saveCurrentProject();
    return {
      result: result ?? null,
      failure: state.autoSaveFailure ?? null,
      loadStatus: state.projectLoadStatus,
      nodeCount: state.nodes.length,
      toast: Array.from(document.querySelectorAll('.toast, [class*="toast"]')).map((el) => el.textContent || '').join(' | '),
    };
  })()`)) as { result: string | null; failure: unknown; loadStatus: string; nodeCount: number; toast: string };
  console.log('[qa] 手动保存结果 =', JSON.stringify(outcome));

  const assetDir = path.join(mediaRoot(), 'ai-canvas', injected.projectId, 'assets');
  const files = existsSync(assetDir) ? readdirSync(assetDir) : [];
  console.log('[qa] 内联媒体：媒体文件 =', files.join(','));

  assert.equal(outcome.failure, null, '内联媒体不该让保存失败');
  assert.equal(outcome.result, injected.projectId, '保存应返回当前画布 id');
  assert.ok(files.length > 0, '内联媒体应写进媒体目录');

  // 关窗重开：记录应还在，节点地址应已换成 starmix-media://
  target.close();
  await delay(1000);
  openCreationCanvasWindow(projectId);
  const reopened = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!reopened) {
    console.log('[qa] 内联媒体：画布重开失败');
    return;
  }
  const restored = (await waitFor(reopened, `(() => {
    const node = window.__starmixCanvasQa.state().nodes.find((item) => item.id === ${JSON.stringify(injected.id)});
    return Boolean(node);
  })()`, 15_000));
  const after = (await reopened.webContents.executeJavaScript(`(() => {
    const state = window.__starmixCanvasQa.state();
    const node = state.nodes.find((item) => item.id === ${JSON.stringify(injected.id)});
    const inline = state.nodes.filter((item) => typeof item.data.imageUrl === 'string' && item.data.imageUrl.startsWith('data:')).length;
    return { nodeCount: state.nodes.length, imageUrl: node?.data?.imageUrl ?? '', inline };
  })()`)) as { nodeCount: number; imageUrl: string; inline: number };
  console.log('[qa] 内联媒体：重开后 =', restored, JSON.stringify(after));
  assert.ok(restored, '重开后内联媒体节点应还在');
  assert.ok(after.imageUrl.startsWith('starmix-media://'), '重开后节点地址应已换成 starmix-media');
  assert.equal(after.inline, 0, '重开后不该再有 data: 地址');
  await writeFile(path.join(qaArtifactDir(), 'qa-ai-canvas-inline.png'), (await reopened.capturePage()).toPNG());
}
