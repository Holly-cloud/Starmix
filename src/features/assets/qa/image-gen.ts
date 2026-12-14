// 「图」环界面自检：定妆图生成（含假 Grsai 图像服务）。
import { BrowserWindow } from 'electron';
import { createServer } from 'node:http';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot } from '../../../platform/core/media-paths';
import { saveProvider } from '../../../platform/config/config';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, openModulePage } from '../../../qa/dom';

// ------------------------------------------------------------
// 定妆图生成自检：假 Grsai 服务（提交 → 轮询两次 → 成功 → 给图）
// ------------------------------------------------------------

export let imageServerPort = 0;

/** 端口由起服务的那一方写入：画布自检也用这个模拟服务，读的是同一个值 */
export function setImageServerPort(port: number): void {
  imageServerPort = port;
}

/** 端口由起服务的那一方写入：画布自检也用这个模拟服务，读的是同一个值 */
export function mockImageServer(): ReturnType<typeof createServer> {
  let polls = 0;
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/v1/api/generate') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'mock-img-1', status: 'running' }));
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v1/api/result') {
      polls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          polls >= 2
            ? {
                id: 'mock-img-1',
                status: 'succeeded',
                results: [{ url: `http://127.0.0.1:${imageServerPort}/mock.png` }],
              }
            : { id: 'mock-img-1', status: 'running' },
        ),
      );
      return;
    }
    if (url.pathname === '/mock.png') {
      const file = readFileSync(path.join(process.cwd(), 'scripts', 'fixtures', 'mock-portrait.png'));
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': file.length });
      res.end(file);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
}

/** 通过真实 IPC 保存全局风格、预览并确认生成，再检查图片和任务快照。 */
export async function runImageGenQa(window: BrowserWindow): Promise<void> {
  const server = mockImageServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  setImageServerPort(address && typeof address === 'object' ? address.port : 0);

  saveProvider({
    kind: 'image',
    name: '本地模拟图像',
    baseUrl: `http://127.0.0.1:${imageServerPort}`,
    model: 'nano-banana-fast',
    apiKey: 'sk-mock',
  });

  const artifactDir = qaArtifactDir();
  await mkdir(artifactDir, { recursive: true });
  // 自检使用显式的隔离数据根（库、配置、素材都从它派生）。
  if (!process.env['STARMIX_DATA_DIR']) {
    server.close(); throw new Error('资产生图自检必须设置独立数据根 STARMIX_DATA_DIR');
  }
  await window.webContents.executeJavaScript(`(async () => {
    const project = (await window.starmix.listProjects())[0];
    const style = await window.starmix.getProjectAssetStyle(project.id);
    await window.starmix.updateProjectAssetStyle(project.id, {
      medium: 'ink', world: '剧情时代按资产描述保持，统一水墨表达',
      visual: '宣纸肌理、淡墨层次、克制色彩', avoid: '塑料质感、霓虹灯'
    }, style.hash);
  })()`);
  // 演示数据里有几条指向不存在文件的参考图，先清掉，截图里别一堆「文件缺失」
  const db = getDatabase();
  const images = db.prepare('SELECT id, file_path FROM asset_images').all() as Array<{
    id: string;
    file_path: string;
  }>;
  let removed = 0;
  for (const image of images) {
    if (!existsSync(path.join(mediaRoot(), image.file_path))) {
      db.prepare('DELETE FROM asset_images WHERE id = ?').run(image.id);
      removed += 1;
    }
  }
  if (removed > 0) console.log('[qa] 清掉失效参考图', removed, '条');

  // 首页不再自动挑项目：直接从首页进第一个项目，再切到资产页；详情默认收起，先选一个资产
  if (!(await openModulePage(window, 'assets'))) throw new Error('进不了资产页');
  await waitFor(window, `Boolean(document.querySelector('.assetitem'))`, 8000);
  await window.webContents.executeJavaScript(`document.querySelector('.assetitem').click()`);

  const ready = await waitFor(window, `Boolean(document.querySelector('.thumb--gen'))`, 8000);
  const before = (await window.webContents.executeJavaScript(
    `document.querySelectorAll('.images img').length`,
  )) as number;
  console.log('[qa] 生成前图片数', before, '按钮就绪 =', ready);
  if (!ready) {
    server.close();
    throw new Error('资产生成按钮未就绪');
  }

  const jobsBefore = (db.prepare("SELECT COUNT(*) n FROM jobs WHERE kind='image_gen'").get() as { n: number }).n;
  await window.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('.thumb--gen');
    if (el) el.click();
    return Boolean(el);
  })()`);

  // 点生成就该开始出图：不再有预览抽屉，卡片与主图台要能看出在等图
  const stillPreview = await waitFor(window, `Boolean(document.querySelector('.dialog--asset-preview'))`, 1200);
  if (stillPreview) throw new Error('点生成仍在弹预览');
  const busyShown = await waitFor(window, `Boolean(document.querySelector('.assetbusy__ring'))`, 4000);
  if (!busyShown) throw new Error('生成中没有转圈');
  await delay(300);
  await writeFile(path.join(artifactDir, 'qa-asset-generating.png'), (await window.webContents.capturePage()).toPNG());
  console.log('[qa] 点生成直接开始，卡片转圈 =', busyShown);
  const jobsAfterClick = (db.prepare("SELECT COUNT(*) n FROM jobs WHERE kind='image_gen'").get() as { n: number }).n;
  if (jobsAfterClick !== jobsBefore + 1) throw new Error('点生成没有创建生图任务');

  // 生成中切走再回来：指示不能丢（状态在渲染进程模块里，不随组件卸载）
  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="script"]')?.click()`);
  const leftPage = await waitFor(window, `!document.querySelector('.assetitem')`, 6000);
  if (!leftPage) throw new Error('没能切到别的页面');
  await delay(600);
  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="assets"]')?.click()`);
  await waitFor(window, `Boolean(document.querySelector('.assetitem'))`, 8000);
  const busyAfterSwitch = await waitFor(window, `Boolean(document.querySelector('.assetitem .assetbusy__ring'))`, 8000);
  if (!busyAfterSwitch) throw new Error('切页回来生成指示丢了');
  await window.webContents.executeJavaScript(`document.querySelector('.assetitem').click()`);
  console.log('[qa] 切页回来仍在生成中 =', busyAfterSwitch);

  const running = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.thumb--gen')].find((el) => (el.textContent || '').includes('生成中')))`,
    5000,
  );
  await delay(400);
  const shot = await window.webContents.capturePage();
  await writeFile(path.join(artifactDir, 'qa-imagegen-running.png'), shot.toPNG());
  console.log('[qa] 生成中状态可见 =', running);

  const finished = await waitFor(
    window,
    `document.querySelectorAll('.images img').length > ${before}`,
    30_000,
  );
  console.log('[qa] 新图已出现 =', finished);
  if (!finished) throw new Error('模拟生图未完成');
  const job = db.prepare("SELECT id, input_json FROM jobs WHERE kind='image_gen' ORDER BY created_at DESC LIMIT 1").get() as { id: string; input_json: string };
  const input = JSON.parse(job.input_json) as { prompt: string; styleHash: string; style: { medium: string } };
  const generated = db.prepare('SELECT asset_style_hash FROM asset_images WHERE job_id = ?').get(job.id) as { asset_style_hash: string };
  if (!input.prompt.includes('宣纸肌理') || !input.prompt.includes('塑料质感')) throw new Error('提交的提示词没有项目全局风格');
  if (input.style.medium !== 'ink' || generated.asset_style_hash !== input.styleHash) throw new Error('实际请求与图片风格快照不符');

  // 新图即主图：列表封面必须换到这张新图，卡片不再显示占位字
  const cover = (await window.webContents.executeJavaScript(`(() => {
    const card = document.querySelector('.assetitem--active');
    const img = card && card.querySelector('.assetitem__cover img');
    return {
      src: img ? img.src : '',
      meta: card ? (card.querySelector('.assetitem__meta').textContent || '') : '',
      placeholder: Boolean(card && card.querySelector('.assetitem__ph')),
    };
  })()`)) as { src: string; meta: string; placeholder: boolean };
  const newImageFile = (db.prepare('SELECT file_path FROM asset_images WHERE job_id = ?').get(job.id) as { file_path: string }).file_path;
  if (!cover.src.endsWith(newImageFile)) throw new Error('生成完成后资产封面没有换到新图');
  if (cover.meta.includes('待生图') || cover.placeholder) throw new Error('生成完成后卡片仍显示未生图');
  console.log('[qa] 点生成直接出图、生成中卡片转圈、完成后封面换新图均通过');
  // 等提示条自己消失再截图，别糊在缩略图上
  await delay(4300);

  // 素材库是功能页：侧栏应该已经自动收起
  const railClosed = (await window.webContents.executeJavaScript(
    `Boolean(document.querySelector('.rail--closed'))`,
  )) as boolean;
  console.log('[qa] 进功能页侧栏自动收起 =', railClosed);

  // 整页不应该出现滚动条：侧栏固定、只有内容区自己滚
  const noBodyScroll = (await window.webContents.executeJavaScript(
    `document.documentElement.scrollHeight <= window.innerHeight + 1`,
  )) as boolean;
  console.log('[qa] 整页无滚动（侧栏不跟着滚） =', noBodyScroll);

  // 点缩略图看大图：打开、Esc 关闭各验一次。
  // click 之后 React 要一帧才渲染，所以用 waitFor 轮询，不同步查 DOM
  const clicked = (await window.webContents.executeJavaScript(`(() => {
    const img = document.querySelector('.thumb__img');
    if (!img) return false;
    img.click();
    return true;
  })()`)) as boolean;
  const opened = clicked && (await waitFor(window, `Boolean(document.querySelector('.lightbox__img'))`, 4000));
  console.log('[qa] 点缩略图出大图 =', opened);
  await delay(400);
  const bigShot = await window.webContents.capturePage();
  await writeFile(path.join(artifactDir, 'qa-lightbox.png'), bigShot.toPNG());

  await window.webContents.executeJavaScript(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`,
  );
  const escaped = await waitFor(window, `!document.querySelector('.lightbox')`, 4000);
  console.log('[qa] Esc 关闭大图 =', escaped);

  // 删除确认：原生 window.confirm 已换成统一弹窗，截图核对后取消，不动数据
  await window.webContents.executeJavaScript(`document.querySelector('.assethead__del')?.click()`);
  const confirmOpen = await waitFor(window, `Boolean(document.querySelector('.dialog--confirm'))`, 4000);
  console.log('[qa] 删除确认弹窗 =', confirmOpen);
  await delay(300);
  await writeFile(path.join(artifactDir, 'qa-asset-confirm.png'), (await window.webContents.capturePage()).toPNG());
  await window.webContents.executeJavaScript(
    `[...document.querySelectorAll('.dialog--confirm .btn')].find((el) => !el.classList.contains('btn--danger'))?.click()`,
  );
  const confirmClosed = await waitFor(window, `!document.querySelector('.dialog--confirm')`, 4000);
  console.log('[qa] 取消后确认弹窗关闭 =', confirmClosed);

  server.close();
}
