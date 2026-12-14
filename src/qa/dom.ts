// 界面自检的公共原语与夹具：截图目录、轮询、按文字点击、页面入口。
import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../platform/core/db';
import type { SplitSegmentInput, SplitSnapshotView, StartSplitJobInput } from '../platform/contract';
import { prepareSplitSnapshot, sealSplitSnapshot, splitSnapshotView, splitSegment } from '../features/storyboard';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * 自检截图的落盘目录。
 * data/ 只放数据库与素材，截图属于运行产物，统一进 .tmp/qa/（npm run clean 会回收）。
 * 需要改到别处时用 STARMIX_QA_ARTIFACT_DIR 覆盖。
 */
export function qaArtifactDir(): string {
  const dir = process.env['STARMIX_QA_ARTIFACT_DIR'] ?? path.join(process.cwd(), '.tmp', 'qa');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export const SAMPLE = `第一章 雨夜来客

雨下了一整夜。林深把风衣领子立起来，站在旧仓库的铁门前。
他抬手看表，指针停在二十三点四十七分。

第二章 货架之间

仓库里堆着废弃的木箱，传送带锈成了暗褐色。
林深推门进去，手电的光扫过一排排货架。

第三章 照片

地面积水里浮着一张照片。林深弯腰把它拾起来。
照片上的人是他自己，穿的是同一件风衣。
`;

// 自检也走来源规划，不为旧夹具开放绕过确认与来源检查的生产入口。
export async function prepareQaSnapshot(input: StartSplitJobInput, seal = true): Promise<SplitSnapshotView> {
  const snapshot = await prepareSplitSnapshot({ ...input, requestId: randomUUID() });
  return seal ? getDatabase().transaction(() => splitSnapshotView(sealSplitSnapshot(snapshot.id, snapshot.facts)))() : snapshot;
}

export async function qaSplitSegment(input: SplitSegmentInput): ReturnType<typeof splitSegment> {
  const snapshot = await prepareQaSnapshot({ ...input, count: 1 });
  return splitSegment({ ...input, snapshotId: snapshot.id, seq: 1 });
}

export const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 轮询直到脚本返回真值：did-finish-load 早于 React 挂载，不能用固定延时 */
export async function waitFor(window: BrowserWindow, script: string, timeoutMs = 5000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ok = (await window.webContents.executeJavaScript(script)) as boolean;
    if (ok) return true;
    await delay(120);
  }
  return false;
}

export async function clickByText(window: BrowserWindow, label: string): Promise<boolean> {
  const script = `(() => {
    const target = [...document.querySelectorAll('button')].find((el) => el.textContent && el.textContent.includes(${JSON.stringify(
      label,
    )}) && !el.disabled);
    if (!target) return false;
    target.click();
    return true;
  })()`;
  return (await window.webContents.executeJavaScript(script)) as boolean;
}

/**
 * 首页不再替用户挑项目：直达功能页的自检先点进第一个项目卡片。
 * 首页本身没有侧栏，所以只有当前不在首页时才需要通过导航回去。
 * 返回是否真的点到了（没有项目时是 false）。
 */
export async function enterFirstProject(window: BrowserWindow): Promise<boolean> {
  if (!(await waitFor(window, `Boolean(document.querySelector('.projcard'))`, 1200))) {
    // 直达功能页时 Rail 还在：点「首页」回首页
    await waitFor(window, `Boolean(document.querySelector('.navitem[data-page="home"]'))`, 8000);
    await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="home"]')?.click()`);
  }
  if (!(await waitFor(window, `Boolean(document.querySelector('.projcard'))`, 8000))) return false;
  return (await window.webContents.executeJavaScript(`(() => {
    // 功能页需要剧集：优先选有集数的项目，避免点到刚建的空项目
    const cards = [...document.querySelectorAll('.projcard')];
    const withEpisodes = cards.find((card) => Number(card.dataset.episodes || 0) > 0);
    const target = withEpisodes ?? cards[0];
    if (!target) return false;
    target.click();
    return true;
  })()`)) as boolean;
}

/** 功能页自检入口：首页不再自动选项目，先进项目再切到目标模块页。 */
export async function openModulePage(window: BrowserWindow, page: 'script' | 'assets' | 'shots' | 'canvas'): Promise<boolean> {
  if (!(await enterFirstProject(window))) return false;
  // 进项目后剧集还在读，模块按钮先是禁用；等它能点再切页
  await waitFor(
    window,
    `(() => { const el = document.querySelector('.navitem[data-page="${page}"]'); return Boolean(el && !el.disabled); })()`,
    8000,
  );
  await window.webContents.executeJavaScript(
    `document.querySelector('.navitem[data-page="${page}"]')?.click()`,
  );
  return true;
}

/** 分镜页自检入口 */
export async function openShotsPage(window: BrowserWindow): Promise<boolean> {
  return openModulePage(window, 'shots');
}
