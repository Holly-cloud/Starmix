// 「文」环界面自检：项目列表的建、改名、进入导入与删除。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import { createAsset } from '../../assets';
import { mediaRoot } from '../../../platform/core/media-paths';
import { applyImport, parseDraft, listProjects } from '../project';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SAMPLE, delay, waitFor, clickByText } from '../../../qa/dom';

/**
 * 项目列表自检：装完第一次打开就是这个场景。
 * 空库 → 首页就地建 A（20 秒 / 竖屏）→ 卡片上改名 → 再建 B（30 秒 / 横屏）
 * → 点空项目直接进导入 → 导入时用 A 的默认值 → 卡片上删 A 并确认媒体文件一起清掉。
 * 截图留在 .tmp/qa/project/。
 */
export async function runProjectQa(window: BrowserWindow): Promise<void> {
  const shotDir = process.env['STARMIX_SHOT']
    ? path.dirname(path.resolve(process.env['STARMIX_SHOT']))
    : path.join(process.cwd(), '.tmp', 'qa', 'project');
  mkdirSync(shotDir, { recursive: true });
  const shoot = async (name: string): Promise<void> => {
    const image = await window.webContents.capturePage();
    await writeFile(path.join(shotDir, name), image.toPNG());
  };

  const fillName = async (selector: string, value: string): Promise<boolean> =>
    (await window.webContents.executeJavaScript(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)) as boolean;

  const clickCardButton = async (projectName: string, label: string): Promise<boolean> =>
    (await window.webContents.executeJavaScript(`(() => {
      const card = [...document.querySelectorAll('.projcard')].find((el) => el.textContent.includes(${JSON.stringify(projectName)}));
      if (!card) return false;
      const button = [...card.querySelectorAll('button')].find((el) => el.textContent.trim() === ${JSON.stringify(label)});
      if (!button) return false;
      button.click();
      return true;
    })()`)) as boolean;

  // 1. 空库首页：只留一句提示和「新建项目」，点开才出现表单
  const empty = await waitFor(
    window,
    `Boolean(document.querySelector('.projects--empty'))`,
    8000,
  );
  console.log('[qa] 空库首页', empty);
  await delay(250);
  await shoot('project-1-empty.png');
  await clickByText(window, '新建项目');
  await waitFor(window, `Boolean(document.querySelector('.projnew input'))`, 3000);

  // 2. 建第一个项目
  const filled = await fillName('.projnew input', '长夜难明');
  await delay(200);
  await shoot('project-2-create.png');

  await clickByText(window, '创建项目');
  const cardAppeared = await waitFor(window, `Boolean(document.querySelector('.projcard'))`, 6000);
  await delay(400);
  console.log('[qa] 建 A', filled && cardAppeared, JSON.stringify({
    projects: listProjects().length,
  }));
  await shoot('project-3-created.png');

  // 3. 在卡片上改名，不弹窗
  await clickCardButton('长夜难明', '改名');
  await waitFor(window, `Boolean(document.querySelector('.projcard__panel input'))`, 2000);
  await fillName('.projcard__panel input', '长夜难明 · 第一季');
  await clickByText(window, '保存');
  await delay(600);
  console.log('[qa] 改名 →', (getDatabase().prepare('SELECT name FROM projects').get() as { name: string }).name);

  // 4. 再建一个项目
  await clickByText(window, '新建项目');
  await waitFor(window, `Boolean(document.querySelector('.projnew input'))`, 3000);
  await fillName('.projnew input', '第二部');
  await clickByText(window, '创建项目');
  await waitFor(window, `document.querySelectorAll('.projcard').length === 2`, 6000);
  await delay(400);
  console.log('[qa] 建 B', JSON.stringify({ projects: listProjects().length }));
  await shoot('project-4-two-projects.png');

  // 5. 点卡片进空项目：一集都没有时直接开导入页
  const entered = (await window.webContents.executeJavaScript(`(() => {
    const card = [...document.querySelectorAll('.projcard')].find((el) => el.textContent.includes('长夜难明'));
    if (!card) return false;
    card.click();
    return true;
  })()`)) as boolean;
  const importOpen = await waitFor(window, `Boolean(document.querySelector('.sheet__title'))`, 6000);
  await delay(300);
  await shoot('project-5-enter-import.png');
  console.log('[qa] 空项目 → 导入页', entered && importOpen);
  await clickByText(window, '关闭');
  await waitFor(window, `Boolean(document.querySelector('.projcard'))`, 4000);
  await delay(300);

  // 6. 导入不读项目默认值，新集统一是 30 秒 / 16:9，之后在拆镜准备页改
  const projectA = getDatabase().prepare("SELECT id FROM projects WHERE name LIKE '长夜难明%'").get() as
    | { id: string }
    | undefined;
  if (!projectA) return;
  // 自检不连真实模型：直接给定 SAMPLE 的章节格式（第一章在第 1 行）
  process.env['STARMIX_QA_CHAPTER_FORMAT'] = JSON.stringify({
    template: '第{n}章',
    firstChapterLine: 1,
    extraHeadings: [],
  });
  const draft = await parseDraft(SAMPLE, '长夜难明.txt');
  const result = applyImport(projectA.id, draft.token, 'overwrite', 1);
  const episode = getDatabase()
    .prepare('SELECT id, duration_target, aspect_ratio FROM episodes WHERE project_id = ? ORDER BY seq LIMIT 1')
    .get(projectA.id) as { id: string; duration_target: number; aspect_ratio: string } | undefined;
  console.log('[qa] 导入 A', JSON.stringify({
    added: result.summary.added,
    episode: episode ? `${episode.duration_target}s/${episode.aspect_ratio}` : null,
  }));
  if (!episode) return;

  // 7. 造一个资产与两类媒体文件，走界面删掉 A：磁盘上不能留下认不出归属的孤儿
  const assetId = createAsset({
    projectId: projectA.id,
    episodeId: episode.id,
    type: 'character',
    name: '林深',
    description: '风衣，短发，右手有一道旧疤。',
  });
  const dir = path.join(mediaRoot(), 'outputs', episode.id);
  const assetDir = path.join(mediaRoot(), 'assets', assetId);
  mkdirSync(dir, { recursive: true });
  mkdirSync(assetDir, { recursive: true });
  writeFileSync(path.join(dir, 'probe.mp4'), 'qa');
  writeFileSync(path.join(assetDir, 'probe.png'), 'qa');

  // 导入是直接写库的，列表上的计数还是旧的，先刷一次再删
  await clickByText(window, '刷新');
  await delay(700);

  const askedDelete = await clickCardButton('长夜难明', '删除');
  const confirming = await waitFor(window, `Boolean(document.querySelector('.projcard__confirm'))`, 2000);
  await delay(200);
  await shoot('project-6-confirm.png');
  await clickByText(window, '确认删除');
  await delay(900);

  const after = {
    projects: (getDatabase().prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }).n,
    remaining: listProjects().map((item) => item.name),
    mediaGone: !existsSync(dir) && !existsSync(assetDir),
    episodesOfA: (
      getDatabase().prepare('SELECT COUNT(*) AS n FROM episodes WHERE project_id = ?').get(projectA.id) as {
        n: number;
      }
    ).n,
  };
  const toast = (await window.webContents.executeJavaScript(
    `document.querySelector('.toast')?.textContent ?? ''`,
  )) as string;
  console.log('[qa] 删 A', askedDelete && confirming, JSON.stringify(after), '·', toast);
  await delay(300);
  await shoot('project-7-after-delete.png');
}
