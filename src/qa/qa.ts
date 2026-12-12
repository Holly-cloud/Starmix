// 开发期界面自检：由环境变量 STARMIX_QA 触发，生产不会执行。
// 作用是把「粘贴文本 → 解析 → 确认导入」这条真实链路跑一遍并截图，
// 以免只验证了静态布局、却漏掉 IPC 与落库前后的状态。
//
// 用法：STARMIX_QA=import STARMIX_SHOT=out.png npx electron .

import { app, net, BrowserWindow } from 'electron';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../platform/core/db';
import type { SplitSegmentInput, SplitSnapshotView, StartSplitJobInput } from '../platform/contract';
import { prepareSplitSnapshot } from '../features/split';
import { sealSplitSnapshot, splitSnapshotView } from '../features/split';
import { applyExtraction, createAsset, extractAssets, regenerateAssetPrompt } from '../features/asset';
import { mediaRoot, toMediaUrl } from '../platform/core/media-paths';
import { resetAppData, resetTargets } from '../platform/core/reset';
import { deleteProvider, getConfigView, loadConfig, saveProvider, setBinding, setVideoProvider, writeConfig } from '../platform/config/config';
import { testProvider } from '../platform/render/providers';
import { activateSkill, activeSkillId, listSkills } from '../platform/render/skills';
import { buildShotsMarkdown, deleteSegmentSet, getShotsBoard } from '../features/split/main/shots';
import assert from 'node:assert/strict';
import { applySplit } from '../features/split';
import { getSplitPreparation, splitSegment } from '../features/split';
import { buildEpisodeCanvasSeed, getCanvasBoard, previewSegmentPrompt } from '../features/compose';
import { saveUpdateSettings } from '../platform/config/config';
import {
  clearUpdaterCache,
  reloadUpdater,
  testUpdateSource,
  updateState,
  updaterCache,
} from '../platform/updater/updater';
import { isPackagedRuntime, userDataRoot } from '../platform/core/app-paths';
import { startSplitJob } from '../features/split';
import { convertScreenplay } from '../features/script';
import { applyImport, parseDraft, listProjects } from '../features/project';
import { openCreationCanvasWindow } from '../features/creation-canvas';
import { startFakeComfy } from '../platform/comfy/fake-comfy';
import { comfyVideoBackend } from '../platform/comfy/videobackends-comfy';
import { applyH3Values, loadH3Workflow, resolveH3Targets } from '../platform/comfy/h3-i2v';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { createServer as createNetServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * 自检截图的落盘目录。
 * data/ 只放数据库与素材，截图属于运行产物，统一进 .tmp/qa/（npm run clean 会回收）。
 * 需要改到别处时用 STARMIX_QA_ARTIFACT_DIR 覆盖。
 */
function qaArtifactDir(): string {
  const dir = process.env['STARMIX_QA_ARTIFACT_DIR'] ?? path.join(process.cwd(), '.tmp', 'qa');
  mkdirSync(dir, { recursive: true });
  return dir;
}

const SAMPLE = `第一章 雨夜来客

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
async function prepareQaSnapshot(input: StartSplitJobInput, seal = true): Promise<SplitSnapshotView> {
  const snapshot = await prepareSplitSnapshot({ ...input, requestId: randomUUID() });
  return seal ? getDatabase().transaction(() => splitSnapshotView(sealSplitSnapshot(snapshot.id, snapshot.facts)))() : snapshot;
}
async function qaSplitSegment(input: SplitSegmentInput): ReturnType<typeof splitSegment> {
  const snapshot = await prepareQaSnapshot({ ...input, count: 1 });
  return splitSegment({ ...input, snapshotId: snapshot.id, seq: 1 });
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 轮询直到脚本返回真值：did-finish-load 早于 React 挂载，不能用固定延时 */
async function waitFor(window: BrowserWindow, script: string, timeoutMs = 5000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const ok = (await window.webContents.executeJavaScript(script)) as boolean;
    if (ok) return true;
    await delay(120);
  }
  return false;
}

async function clickByText(window: BrowserWindow, label: string): Promise<boolean> {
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
async function enterFirstProject(window: BrowserWindow): Promise<boolean> {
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
async function openModulePage(window: BrowserWindow, page: 'script' | 'assets' | 'shots' | 'canvas'): Promise<boolean> {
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
async function openShotsPage(window: BrowserWindow): Promise<boolean> {
  return openModulePage(window, 'shots');
}

export async function runImportQa(window: BrowserWindow, apply = false): Promise<void> {
  // 自检不连真实模型：直接给定 SAMPLE 的章节格式（第一章在第 1 行）
  process.env['STARMIX_QA_CHAPTER_FORMAT'] = JSON.stringify({
    template: '第{n}章',
    firstChapterLine: 1,
    extraHeadings: [],
  });
  // 直接落在导入浮层的前提是已选项目；没有的话先进项目、到「文」页再点导入
  if (!(await waitFor(window, `Boolean(document.querySelector('.sheet__text'))`, 1500))) {
    if (!(await openModulePage(window, 'script'))) return;
    await delay(400);
    await clickByText(window, '导入小说');
  }
  const filled = await waitFor(
    window,
    `(() => {
      const area = document.querySelector('.sheet__text');
      if (!area) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, ${JSON.stringify(SAMPLE)});
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  if (!filled) return;

  await delay(300);
  await clickByText(window, '解析文本');

  await waitFor(window, `Boolean(document.querySelector('.chapters__list'))`);
  // 解析完直接出变更汇总，不再有单独的预览步骤
  await waitFor(window, `Boolean(document.querySelector('.chapters__summary'))`);
  await delay(300);

  if (apply) {
    await clickByText(window, '确认导入');
    await waitFor(window, `Boolean(document.querySelector('.toast'))`, 6000);
    await delay(600);
  }
}

/** 剧本编辑自检：改一句话 → 保存 → 等待「已保存」→ 截图（验证下游标黄） */
export async function runScriptQa(window: BrowserWindow): Promise<void> {
  if (!(await openModulePage(window, 'script'))) return;
  const filled = await waitFor(
    window,
    `(() => {
      const area = document.querySelector('.editor__area');
      if (!area || area.value.length === 0) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, area.value + ' 补写一句：门外有人敲了三下。');
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  if (!filled) return;

  await delay(250);
  await clickByText(window, '保存');
  await waitFor(window, `Boolean([...document.querySelectorAll('.savehint')].find((el) => el.textContent.includes('已保存')))`, 5000);
  await delay(500);
}

const EXTRACT_SAMPLE = {
  assets: [
    {
      type: 'character',
      name: '神秘女子',
      description: '二十出头的女性，黑色短发，穿深灰色连帽外套，帽檐压得很低，右手始终插在口袋里。',
      sourceQuote: '门口站着一个穿灰色外套的女人，帽子压得很低。',
      genPrompt: 'cinematic portrait, young woman, short black hair, grey hooded coat, hood down low, rainy night',
    },
    {
      type: 'scene',
      name: '铁门',
      description: '仓库外层的双扇铁门，漆面大片剥落露出暗红锈迹，门缝里透出微弱的光，地面有积水。',
      sourceQuote: '门上的漆已经剥落，露出底下暗红的锈。',
      genPrompt: 'rusted double iron gate, peeling paint, dim light through the gap, wet ground, cinematic',
    },
    {
      type: 'character',
      name: '林深',
      description: '重复项，应当被跳过',
      sourceQuote: '',
      genPrompt: '',
    },
  ],
};

/** 抽取落库自检：直接调 applyExtraction（跳过网络），再离开资产页重新进入，验证列表真的刷新 */
export async function runExtractQa(window: BrowserWindow): Promise<void> {
  if (!(await enterFirstProject(window))) throw new Error('首页没有可进入的项目');
  if (!(await waitFor(window, `Boolean(document.querySelector('.assetlist'))`))) return;

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) return;

  const result = applyExtraction(episode.id, EXTRACT_SAMPLE, 'asset-extract@qa');
  console.log('[qa] extraction', JSON.stringify(result));

  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="script"]')?.click()`);
  await delay(300);
  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="assets"]')?.click()`);
  await waitFor(window, `Boolean(document.querySelector('.assetlist'))`);
  await delay(500);
}

/** 配置中心自检：起一个本地假服务，先验 401 文案，再验 200，最后让界面点一次「测试连接」 */
export async function runConfigQa(window: BrowserWindow): Promise<void> {
  const server = createServer((req, res) => {
    const auth = req.headers.authorization ?? '';
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (auth !== 'Bearer sk-good') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
        return;
      }
      const body = Buffer.concat(chunks).toString('utf8');
      // 抽取请求带 system「资产抽取器」，其余按连通性测试处理
      const content = body.includes('资产抽取器')
        ? JSON.stringify({
            assets: [
              {
                type: 'character',
                name: '自检角色',
                description: '用于验证配置中心路由的角色，黑色短发，深灰色外套。',
                sourceQuote: '自检',
                genPrompt: 'test character, black hair, grey coat',
              },
            ],
          })
        : 'pong';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'mock-model', choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  const created = saveProvider({
    kind: 'llm',
    name: '本地模拟服务',
    baseUrl,
    model: 'mock-model',
    apiKey: 'sk-bad',
  });
  const id = created.providers.find((item) => item.name === '本地模拟服务')?.id;
  if (!id) throw new Error('自检未能创建服务');

  console.log('[qa] 错误密钥 →', JSON.stringify(await testProvider(id)));

  saveProvider({ id, kind: 'llm', name: '本地模拟服务', baseUrl, model: 'mock-model', apiKey: 'sk-good' });
  console.log('[qa] 正确密钥 →', JSON.stringify(await testProvider(id)));

  // 走真实链路：extractAssets → chatJson(task) → resolveLlm → 绑定到模拟服务
  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (episode) {
    console.log('[qa] 抽取结果 →', JSON.stringify(await extractAssets(episode.id)));
  }

  await window.webContents.reload();
  await waitFor(window, `Boolean(document.querySelector('.settings__tabs'))`, 8000);
  await delay(400);
  // 设置里的标签不跨刷新保留：回到「模型服务」再点测试连接
  await clickByText(window, '模型服务');
  await delay(400);
  await clickByText(window, '测试连接');
  await waitFor(window, `Boolean(document.querySelector('.testresult'))`, 8000);
  await delay(500);
  // 结果胶囊停留期间留一张证据
  const testShot = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-settings-test-capsule.png'), testShot.toPNG());

  server.close();
}

/**
 * 武戏端到端自检：技能 → 假模型 → 归一化 → 检查器 → 入库 → 提示词。
 * 不点界面，直接走主进程那条链路；任何一环没接上都会在这里露馅。
 */
export async function runWuxiQa(): Promise<void> {
  activateSkill('shot-split', 'shot-split-wuxi');

  const server = screenplayServer({ wuxi: true });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const created = saveProvider({ kind: 'llm', name: '本地模拟服务', baseUrl, model: 'mock-model', apiKey: 'sk-mock' });
  const providerId = created.providers.find((item) => item.baseUrl === baseUrl)?.id ?? null;
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    server.close();
    return;
  }

  const draft = await qaSplitSegment({
    episodeId: episode.id,
    seq: 1,
    text: '',
    durationTarget: 30,
    carryIn: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: true,
    extraPrompt: null,
  });

  const rules = draft.issues.map((item) => item.rule);
  const byRule: Record<string, number> = {};
  for (const rule of rules) byRule[rule] = (byRule[rule] ?? 0) + 1;
  console.log('[qa] 武戏草稿', JSON.stringify({
    shots: draft.shots.length,
    problem: draft.problem,
    bible: Boolean(draft.combatBible),
    issues: draft.issues.length,
    byRule,
    pronoun: rules.includes('noPronoun'),
    phrases: rules.includes('noPhrases'),
    cameraSide: rules.includes('cameraSide'),
    must: draft.issues.filter((item) => item.level === 'must').length,
  }));

  if (draft.problem) {
    server.close();
    return;
  }

  applySplit({
    snapshotId: draft.snapshotId,
    episodeId: episode.id,
    durationTarget: 30,
    // 自检要能反复跑：覆盖当前套，不每跑一次就留一套
    mode: 'replace',
    items: [
      {
        snapshotId: draft.snapshotId, sourceIndex: draft.sourceIndex,
        title: draft.title,
        durationTarget: 30,
        carryIn: draft.carryIn,
        carryOut: draft.carryOut,
        performanceMode: draft.performanceMode,
        dialogueMode: draft.dialogueMode,
        combat: draft.combat,
        promptVersion: draft.promptVersion,
        missing: draft.missing,
        combatBible: draft.combatBible,
        soundscape: draft.soundscape, music: draft.music,
        shots: draft.shots,
      },
    ],
  });

  const saved = getDatabase()
    .prepare('SELECT id, combat_bible AS bible FROM segments WHERE episode_id = ? AND duration_target = 30 ORDER BY seq LIMIT 1')
    .get(episode.id) as { id: string; bible: string | null } | undefined;

  const prompt = saved ? previewSegmentPrompt(saved.id) : '';
  console.log('[qa] 武戏落库', JSON.stringify({
    segment: Boolean(saved),
    bibleSaved: Boolean(saved?.bible),
    promptHasBible: prompt.includes('【武戏设定】'),
    promptChars: prompt.length,
  }));

  server.close();
}

/** 侧栏开合的动效自检：首页展开 → 点导航 → 逐帧量宽度，确认是过渡不是瞬切 */
/** 逐帧追踪到的一帧 */
interface RailTraceFrame {
  t: number;
  x: number;
  y: number;
  rail: number;
  op: number;
  cut: boolean;
  brand: string;
  home: string;
  nav: string;
  label: string;
}

/**
 * 侧栏开合自检。
 *
 * 两次检查：
 * 1. 文字有没有被挤——「看得见」且「被裁掉半截」的帧必须为 0；
 * 2. 图标有没有错位——错位就是某一帧突然跳了一下，所以逐帧算相邻位移。
 *
 * 追踪跑在渲染进程的 rAF 里：主进程按 40ms 采样会漏掉真正跳变的那一帧，
 * 而跳变恰恰只发生在一帧之内。
 */
export async function runRailAnimQa(window: BrowserWindow): Promise<void> {
  const shotDir = process.env['STARMIX_SHOT']
    ? path.dirname(path.resolve(process.env['STARMIX_SHOT']))
    : path.join(process.cwd(), '.tmp', 'qa', 'rail');
  mkdirSync(shotDir, { recursive: true });

  const shoot = async (name: string): Promise<void> => {
    const image = await window.webContents.capturePage();
    await writeFile(path.join(shotDir, name), image.toPNG());
  };

  /** 点一下某个导航项，并在渲染进程里逐帧记录几何 */
  const trace = async (clickSel: string, ms: number): Promise<RailTraceFrame[]> => {
    // 选择器要拼进注入脚本：转义单引号再用单引号包住，别用 JSON.stringify
    // （它产出的 \" 会在模板字符串里被吃掉，脚本语法直接坏掉）
    const sel = clickSel.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    /*
     * 采样器跑在页面里，结果挂在 window.__railTrace 上，主进程稍后再取。
     * 不能让 executeJavaScript 返回 Promise：这个 Electron 版本克隆不了它，
     * 会报「An object could not be cloned」。
     */
    await window.webContents.executeJavaScript(`(() => {
      window.__railTrace = [];
      const out = window.__railTrace;
      const t0 = performance.now();
      const box = (s) => {
        const el = document.querySelector(s);
        if (!el) return '-';
        const r = el.getBoundingClientRect();
        return Math.round(r.top * 10) / 10 + ':' + Math.round(r.height * 10) / 10;
      };
      const tick = () => {
        try {
          const icon = document.querySelector('.navitem__icon');
          if (!icon) { out.push({ error: 'no .navitem__icon' }); return; }
          const r = icon.getBoundingClientRect();
          const sels = ['.navitem__text', '.brand__text'];
          let cut = false;
          for (const s of sels) {
            const el = document.querySelector(s);
            if (!el) continue;
            const o = Number(getComputedStyle(el).opacity);
            if (o > 0.05 && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
              cut = true;
              break;
            }
          }
          out.push({
            t: Math.round(performance.now() - t0),
            x: Math.round(r.left * 10) / 10,
            y: Math.round(r.top * 10) / 10,
            rail: Math.round(document.querySelector('.rail').getBoundingClientRect().width),
            op: Math.round(Number(getComputedStyle(document.querySelector('.navitem__text')).opacity) * 100) / 100,
            cut: cut,
            brand: box('.brand'),
            home: box('.navitem[data-page="home"]'),
            nav: box('.rail__nav'),
            label: box('.rail__nav .rail__label'),
          });
        } catch (err) {
          out.push({ error: String((err && err.stack) || err) });
        }
        if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick);
      };
      const target = document.querySelector('${sel}');
      if (!target) { out.push({ error: 'no target' }); return; }
      target.click();
      requestAnimationFrame(tick);
    })()`);
    await delay(ms + 150);
    const raw = (await window.webContents.executeJavaScript(
      `JSON.stringify(window.__railTrace || [])`,
    )) as string;
    return JSON.parse(raw) as RailTraceFrame[];
  };

  const analyse = (frames: RailTraceFrame[], label: string): { dx: number; dy: number; cut: number } => {
    let dx = 0;
    let dy = 0;
    let cut = 0;
    let worst = 0;
    let worstAt = 0;
    for (let i = 0; i < frames.length; i += 1) {
      if (frames[i].cut) cut += 1;
      if (i === 0) continue;
      dx = Math.max(dx, Math.abs(frames[i].x - frames[i - 1].x));
      const d = Math.abs(frames[i].y - frames[i - 1].y);
      if (d > dy) dy = d;
      if (d > worst) { worst = d; worstAt = i; }
    }
    console.log(`[qa] ${label} 帧数 ${frames.length}，宽度`, frames.map((f) => f.rail).join(' '));
    console.log(`[qa] ${label} 图标 x`, frames.map((f) => f.x).join(' '));
    console.log(`[qa] ${label} 图标 y`, frames.map((f) => f.y).join(' '));
    console.log(`[qa] ${label} 文字透明度`, frames.map((f) => f.op).join(' '));
    console.log(`[qa] ${label} 导航小标题 top:height`, frames.map((f) => f.label).join(' '));
    console.log(`[qa] ${label} 首页入口 top:height`, frames.map((f) => f.home).join(' '));
    console.log(`[qa] ${label} 品牌行 top:height`, frames.map((f) => f.brand).join(' '));
    console.log(
      `[qa] ${label} 单帧最大位移 dx=${dx.toFixed(1)} dy=${dy.toFixed(1)}；半截字帧数 ${cut}`,
    );
    if (worstAt > 0) {
      console.log(`[qa] ${label} 竖直跳变最大在第 ${worstAt} 帧（t=${frames[worstAt].t}ms）`);
      console.log('   前一帧', JSON.stringify(frames[worstAt - 1]));
      console.log('   该帧  ', JSON.stringify(frames[worstAt]));
    }
    return { dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10, cut };
  };

  // 首页不再显示侧栏：先确认首页确实没有 .rail，再从卡片进项目
  await waitFor(window, `Boolean(document.querySelector('.projcard'))`, 8000);
  await delay(400);
  await shoot('rail-1-home.png');
  const homeRail = Boolean(
    await window.webContents.executeJavaScript(`Boolean(document.querySelector('.rail'))`),
  );
  if (homeRail) throw new Error('首页不应该出现左侧栏');
  console.log('[qa] 首页无侧栏');

  // 侧栏结构：首页 → 生产（文图镜画）→ 导航（创作画布）→ 底部（任务 设置）
  const entered = Boolean(
    await window.webContents.executeJavaScript(`(() => {
      const cards = [...document.querySelectorAll('.projcard')];
      const target = cards.find((card) => Number(card.dataset.episodes || 0) > 0) ?? cards[0];
      if (!target) return false;
      target.click();
      return true;
    })()`),
  );
  if (!entered) throw new Error('项目列表里没有可进入的项目，自检数据没建好');
  await waitFor(window, `Boolean(document.querySelector('.rail'))`, 8000);
  await delay(800);
  const layout = (await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.rail .navitem')].map((el) => ({
      page: el.getAttribute('data-page'),
      text: (el.textContent || '').trim(),
      disabled: el.disabled,
    }));
    const labels = [...document.querySelectorAll('.rail__label')].map((el) => (el.textContent || '').trim());
    return JSON.stringify({ items, labels });
  })()`)) as string;
  const nav = JSON.parse(layout) as {
    items: Array<{ page: string | null; text: string; disabled: boolean }>;
    labels: string[];
  };
  const order = nav.items.map((item) => item.page);
  console.log('[qa] 侧栏结构', JSON.stringify(order), '分组', JSON.stringify(nav.labels));
  const expected = ['home', 'script', 'assets', 'shots', 'canvas', 'creation', 'tasks', 'settings'];
  if (JSON.stringify(order) !== JSON.stringify(expected)) {
    throw new Error(`侧栏入口顺序不对：${JSON.stringify(order)}，应为 ${JSON.stringify(expected)}`);
  }
  if (nav.labels.join(',') !== '生产,导航') {
    throw new Error(`侧栏分组不对：${JSON.stringify(nav.labels)}`);
  }
  // 进项目后验四枚模块入口必须可点——这条断言守的是「有集却点不进去」。
  const navAfterEnter = JSON.parse(
    (await window.webContents.executeJavaScript(`JSON.stringify(
      [...document.querySelectorAll('.rail .navitem')].map((el) => ({
        page: el.getAttribute('data-page'),
        disabled: el.disabled,
      })),
    )`)) as string,
  ) as Array<{ page: string | null; disabled: boolean }>;
  const moduleDisabled = navAfterEnter
    .slice(0, 4)
    .filter((item) => item.disabled)
    .map((item) => item.page);
  if (moduleDisabled.length > 0) {
    throw new Error(`有集时这些入口不该是禁用态：${moduleDisabled.join(',')}`);
  }
  console.log('[qa] 进项目后四枚模块入口均可点');

  // 换页不该动侧栏（用户 2026-11-06 明确要求：只有点按钮才收起）。
  // 首页没有侧栏，所以这里在两个功能页之间切换，不点首页。
  const railWidth = async (): Promise<number> =>
    Number(
      await window.webContents.executeJavaScript(
        `Math.round(document.querySelector('.rail').getBoundingClientRect().width)`,
      ),
    );
  const widthBefore = await railWidth();
  await window.webContents.executeJavaScript(
    `document.querySelector('.navitem[data-page="tasks"]')?.click()`,
  );
  await delay(500);
  await window.webContents.executeJavaScript(
    `document.querySelector('.navitem[data-page="settings"]')?.click()`,
  );
  await delay(500);
  const widthAfter = await railWidth();
  if (widthBefore !== widthAfter) {
    throw new Error(`换页把侧栏收起来了：${widthBefore}px → ${widthAfter}px，应当保持不变`);
  }
  console.log(`[qa] 换页不收起：宽度保持 ${widthAfter}px`);

  // 侧栏开合只由这个按钮控制（换页不再自动收起），所以直接点它
  const collapse = await trace('.rail__toggle', 600);
  if (!Array.isArray(collapse)) {
    console.log('[qa] 收起追踪失败', JSON.stringify(collapse));
    throw new Error('侧栏追踪脚本执行失败');
  }
  const collapseStat = analyse(collapse, '收起');
  await shoot('rail-3-closed.png');

  const expand = await trace('.rail__toggle', 600);
  if (!Array.isArray(expand)) {
    console.log('[qa] 展开追踪失败', JSON.stringify(expand));
    throw new Error('侧栏追踪脚本执行失败');
  }
  const expandStat = analyse(expand, '展开');
  await shoot('rail-4-home.png');

  // 中间帧单独再走一遍：追踪期间没法截图
  await window.webContents.executeJavaScript(`document.querySelector('.rail__toggle')?.click()`);
  await delay(90);
  await shoot('rail-2-mid.png');
  await delay(400);
  await window.webContents.executeJavaScript(`document.querySelector('.rail__toggle')?.click()`);
  await delay(90);
  await shoot('rail-5-expand-mid.png');
  await delay(400);

  const totalCut = collapseStat.cut + expandStat.cut;
  const maxDx = Math.max(collapseStat.dx, expandStat.dx);
  const maxDy = Math.max(collapseStat.dy, expandStat.dy);
  // 骨架恒定后，竖直方向几乎不该动（实测总位移 0.5px）；
  // 水平方向是图标滑向窄栏正中，单帧 2–3px。
  // 竖直超过 3px 就说明又有元素在改变高度，图标会被推着走。
  if (totalCut > 0 || maxDx > 5 || maxDy > 3) {
    throw new Error(
      `侧栏开合出现挤压或错位：半截字 ${totalCut} 帧，单帧位移 dx=${maxDx} dy=${maxDy}`,
    );
  }
  console.log('[qa] 通过：无半截字，无跳帧');
}

/**
 * LLM 监控胶囊形变自检：空闲 → 形变中 → 展开 → 收拢，三态留图。
 * 只验证几何形变与 aria 状态，不依赖真实模型请求。
 */
export async function runLlmMonitorQa(window: BrowserWindow): Promise<void> {
  const dir = qaArtifactDir();
  const shoot = async (name: string): Promise<void> => {
    await writeFile(path.join(dir, name), (await window.webContents.capturePage()).toPNG());
  };
  const click = async (selector: string): Promise<void> => {
    await window.webContents.executeJavaScript(`document.querySelector('${selector}')?.click(); true`);
  };

  // 首页没有工作区顶栏：先进项目到「文」页，LLM 监控按钮才会渲染
  if (!(await openModulePage(window, 'script'))) {
    throw new Error('LLM 监控自检需要至少一个带集数的项目');
  }
  await delay(400);

  if (!(await waitFor(window, `Boolean(document.querySelector('.llmmon__trigger'))`, 8000))) {
    throw new Error('顶栏 LLM 监控按钮没有渲染出来');
  }

  // 本机可能开了「减少动态效果」，自检里按需模拟两种媒体状态，确保形变本身可被验证
  const dbg = window.webContents.debugger;
  const emulateReduced = async (value: 'no-preference' | 'reduce'): Promise<void> => {
    await dbg.sendCommand('Emulation.setEmulatedMedia', {
      media: '',
      features: [{ name: 'prefers-reduced-motion', value }],
    });
  };
  let attached = false;
  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      attached = true;
    }
    await emulateReduced('no-preference');
    await delay(80);
    await shoot('qa-llm-idle.png');

    // 截图本身有延迟：临时放慢形变，才能留到真正的中间帧（只影响本次自检）
    await window.webContents.executeJavaScript(`document.documentElement.style.setProperty('--dur-morph', '2400ms'); true`);
    await click('.llmmon__trigger');
    // ease-fluid 起手很快：120ms 左右取中间帧，截图与断言都在落位前完成
    await delay(120);
    const mid = (await window.webContents.executeJavaScript(`(() => {
      const pop = document.querySelector('.llmmon__pop');
      if (!pop) return null;
      const cs = getComputedStyle(pop);
      return {
        width: parseFloat(cs.width),
        height: parseFloat(cs.height),
        radius: parseFloat(cs.borderTopLeftRadius),
        targetWidth: Math.min(560, window.innerWidth - 40),
        running: pop.getAnimations().filter((a) => a.playState === 'running').length,
        className: pop.className,
      };
    })()`)) as
      | { width: number; height: number; radius: number; targetWidth: number; running: number; className: string }
      | null;
    console.log('[qa] LLM 形变中间帧', JSON.stringify(mid));
    assert.ok(mid, '形变中间帧没有面板');
    assert.ok(mid.running > 0, '几何过渡没有在跑');
    assert.ok(mid.width > 130, '面板没有从按钮宽度展开');
    assert.ok(mid.width < mid.targetWidth - 20, '形变已经结束，没有截到中间帧');
    assert.ok(mid.radius > 20 && mid.radius < 999, '圆角没有随几何一起插值');
    await shoot('qa-llm-morph.png');

    await delay(2600);
    const state = (await window.webContents.executeJavaScript(`(() => {
      const trigger = document.querySelector('.llmmon__trigger');
      const pop = document.querySelector('.llmmon__pop');
      const body = pop ? pop.querySelector('.llmmon__morph') : null;
      const cs = pop ? getComputedStyle(pop) : null;
      return {
        open: Boolean(pop),
        expanded: trigger ? trigger.getAttribute('aria-expanded') : null,
        width: cs ? parseFloat(cs.width) : null,
        radius: cs ? cs.borderTopLeftRadius : null,
        bodyOpacity: body ? getComputedStyle(body).opacity : null,
        reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      };
    })()`)) as {
      open: boolean;
      expanded: string | null;
      width: number | null;
      radius: string | null;
      bodyOpacity: string | null;
      reduced: boolean;
    };
    console.log('[qa] LLM 胶囊', JSON.stringify(state));
    assert.equal(state.open, true, '面板没有展开');
    assert.equal(state.expanded, 'true', 'aria-expanded 没有同步');
    assert.equal(state.radius, '20px', '展开后圆角应落在 20px');
    assert.equal(state.bodyOpacity, '1', '内容没有完成淡入');
    assert.equal(state.reduced, false, '未正确模拟 no-preference');
    await shoot('qa-llm-open.png');

    await click('.llmmon__close');
    await delay(440);
    const closed = (await window.webContents.executeJavaScript(`({
      open: Boolean(document.querySelector('.llmmon__pop')),
      expanded: document.querySelector('.llmmon__trigger')?.getAttribute('aria-expanded'),
    })`)) as { open: boolean; expanded: string | null };
    assert.equal(closed.open, false, '面板没有收拢');
    assert.equal(closed.expanded, 'false', 'aria-expanded 没有复位');
    await window.webContents.executeJavaScript(`document.documentElement.style.removeProperty('--dur-morph'); true`);

    // 减弱动效：几何直接落位（0ms），只保留 120ms 内容淡入
    await emulateReduced('reduce');
    await delay(80);
    await click('.llmmon__trigger');
    await delay(260);
    const reduced = (await window.webContents.executeJavaScript(`(() => {
      const pop = document.querySelector('.llmmon__pop');
      const body = pop ? pop.querySelector('.llmmon__morph') : null;
      const cs = pop ? getComputedStyle(pop) : null;
      return {
        reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        width: cs ? parseFloat(cs.width) : null,
        radius: cs ? cs.borderTopLeftRadius : null,
        targetWidth: Math.min(560, window.innerWidth - 40),
        bodyOpacity: body ? getComputedStyle(body).opacity : null,
      };
    })()`)) as { reduced: boolean; width: number | null; radius: string | null; targetWidth: number; bodyOpacity: string | null };
    console.log('[qa] LLM 减弱动效', JSON.stringify(reduced));
    assert.equal(reduced.reduced, true, '未正确模拟 reduce');
    assert.equal(reduced.radius, '20px', '减弱动效下应直接落在最终圆角');
    assert.ok(reduced.width !== null && Math.abs(reduced.width - reduced.targetWidth) < 1, '减弱动效下应直接落在最终宽度');
    assert.equal(reduced.bodyOpacity, '1', '减弱动效下内容应直接可见');
    await shoot('qa-llm-reduced.png');
    await click('.llmmon__close');
    await delay(300);

    console.log('[qa] 通过：胶囊展开、收拢与减弱动效正常');
  } finally {
    if (attached) dbg.detach();
  }
}

/**
 * 进设置的某个子页，用于截图核对布局。
 *
 * 设置已改成「首页 + 子页」：先等首页出来，再按标题点进目标页。
 * label 传「设置」就停在首页。
 */
export async function runSettingsTabQa(window: BrowserWindow, label: string): Promise<void> {
  if (!(await waitFor(window, `Boolean(document.querySelector('.settings__home'))`, 8000))) {
    throw new Error('设置首页没有渲染出来');
  }
  if (label && label !== '设置') {
    const opened = await clickByText(window, label);
    if (!opened) throw new Error(`设置首页没有「${label}」入口`);
  }
  await delay(600);
  // 可选：切完标签再按选择器点几下，用来截弹层、错误态这类二级界面
  // （图标按钮没有文字，clickByText 找不到它）。多个选择器用逗号分隔，按顺序点。
  const clickPath = process.env['STARMIX_SETTINGS_CLICK'];
  if (clickPath) {
    for (const selector of clickPath.split(',').map((item) => item.trim()).filter(Boolean)) {
      await window.webContents.executeJavaScript(
        `document.querySelector(${JSON.stringify(selector)})?.click()`,
      );
      await delay(600);
    }
  }
}

/**
 * 添加服务自检：预设新增、编辑已有服务、图像分组置灰。
 *
 * 自定义入口已经移除，服务只能从预设添加——这里验三件事：
 * 不该出现的字段别出现、预设把地址与模型带对、编辑只改名称与密钥。
 */
export async function runSettingsAddQa(window: BrowserWindow): Promise<void> {
  const problems: string[] = [];
  const check = (ok: boolean, message: string): void => {
    if (ok) console.log(`[qa] ✓ ${message}`);
    else {
      problems.push(message);
      console.log(`[qa] ✗ ${message}`);
    }
  };

  const shotDir = process.env['STARMIX_SHOT']
    ? path.dirname(path.resolve(process.env['STARMIX_SHOT']))
    : path.join(process.cwd(), '.tmp', 'qa');
  const shoot = async (name: string): Promise<void> => {
    mkdirSync(shotDir, { recursive: true });
    const image = await window.webContents.capturePage();
    await writeFileSync(path.join(shotDir, name), image.toPNG());
  };

  const exec = async <T>(script: string): Promise<T> =>
    (await window.webContents.executeJavaScript(script)) as T;

  const fillByLabel = async (label: string, value: string): Promise<boolean> =>
    exec<boolean>(
      `(() => {
        const hit = [...document.querySelectorAll('.dialog label.formrow')].find(
          (el) => (el.querySelector('span')?.textContent ?? '').trim() === ${JSON.stringify(label)}
        );
        const input = hit?.querySelector('input');
        if (!input) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        input.focus();
        setter.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.blur();
        return true;
      })()`,
    );

  const dialogLabels = async (): Promise<string[]> =>
    exec<string[]>(
      `[...document.querySelectorAll('.dialog label.formrow > span')].map((el) => el.textContent ?? '')`,
    );

  const clickPreset = async (text: string): Promise<boolean> =>
    exec<boolean>(
      `(() => {
        const card = [...document.querySelectorAll('.dialog .presetcard')].find((el) =>
          (el.textContent ?? '').includes(${JSON.stringify(text)})
        );
        if (!card) return false;
        card.click();
        return true;
      })()`,
    );

  const clickGroupAdd = async (groupText: string): Promise<boolean> =>
    exec<boolean>(
      `(() => {
        const group = [...document.querySelectorAll('.providergroup')].find((el) =>
          (el.textContent ?? '').includes(${JSON.stringify(groupText)})
        );
        const button = group
          ? [...group.querySelectorAll('button')].find((el) => (el.textContent ?? '').includes('添加'))
          : null;
        if (!button || button.disabled) return false;
        button.click();
        return true;
      })()`,
    );

  const clickCardAction = async (name: string, action: string): Promise<boolean> =>
    exec<boolean>(
      `(() => {
        const card = [...document.querySelectorAll('.provider')].find(
          (el) => el.querySelector('.provider__name')?.textContent === ${JSON.stringify(name)}
        );
        const btn = card
          ? [...card.querySelectorAll('button')].find((el) => (el.textContent ?? '').includes(${JSON.stringify(action)}))
          : null;
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
    );

  const saveDialog = async (): Promise<void> => {
    await exec(
      `(() => { document.querySelector('.dialog__foot .btn--primary')?.click(); return true; })()`,
    );
  };

  const deleteQuietly = (id: string | null): void => {
    if (!id) return;
    try {
      deleteProvider(id);
    } catch {
      // 删不掉也别让自检结果变红：下一次读配置会暴露
    }
  };

  let videoPresetId: string | null = null;
  let llmPresetId: string | null = null;
  let comfyId: string | null = null;

  try {
    await waitFor(window, `Boolean(document.querySelector('.settings__home'))`, 8000);
    await clickByText(window, '模型服务');
    await waitFor(window, `Boolean(document.querySelector('.providergroup'))`, 6000);

    // ── 图像分组：没有预设，入口置灰并说明原因 ──
    const imageState = await exec<{ disabled: boolean | null; empty: string } | null>(
      `(() => {
        const group = [...document.querySelectorAll('.providergroup')].find((el) =>
          (el.textContent ?? '').includes('图像')
        );
        if (!group) return null;
        const button = [...group.querySelectorAll('button')].find((el) => (el.textContent ?? '').includes('添加'));
        return {
          disabled: button ? button.disabled : null,
          empty: group.querySelector('.providergroup__empty')?.textContent ?? '',
        };
      })()`,
    );
    check(imageState?.disabled === true, '图像分组的「+ 添加」置灰');
    check((imageState?.empty ?? '').includes('暂无可用预设'), `图像空态说明原因（${imageState?.empty}）`);

    // ── 视频预设：只填 Key ──
    check(await clickGroupAdd('视频模型'), '从视频分组打开「添加服务」');
    await waitFor(window, `Boolean(document.querySelector('.dialog--provider'))`, 6000);
    await delay(300);

    const videoDialog = await exec<{ title: string; cards: string[]; custom: number; kindSwitch: number }>(
      `(() => ({
        title: document.querySelector('.dialog__title')?.textContent ?? '',
        cards: [...document.querySelectorAll('.dialog .presetcard')].map((el) => el.textContent ?? ''),
        custom: [...document.querySelectorAll('.dialog button')].filter((el) => (el.textContent ?? '').includes('自定义')).length,
        kindSwitch: document.querySelectorAll('.dialog .kindpick__item').length,
      }))()`,
    );
    check(videoDialog.title.includes('添加视频模型'), `标题是「添加视频模型」（${videoDialog.title}）`);
    check(videoDialog.cards.some((item) => item.includes('Grsai')), '视频分组显示 Grsai 预设卡');
    check(videoDialog.custom === 0, '没有自定义入口');
    check(videoDialog.kindSwitch === 0, '弹窗内没有类型切换');

    check(await clickPreset('Grsai'), '选中预设「Grsai · MiniMax H3」');
    await delay(300);
    const videoLabels = await dialogLabels();
    const videoSummary = await exec<string>(`document.querySelector('.presetpick--done')?.textContent ?? ''`);
    const prefilledName = await exec<string>(`document.querySelector('.dialog label.formrow input')?.value ?? ''`);
    check(!videoLabels.includes('接口地址'), '预设下不再手填接口地址');
    check(!videoLabels.includes('模型名称'), '预设下不再手填模型名称');
    check(videoLabels.includes('API Key'), '预设下只剩 API Key 要填');
    check(
      videoSummary.includes('https://grsaiapi.com') && videoSummary.includes('minimax-h3'),
      '摘要写明地址与模型',
    );
    check(prefilledName === 'Grsai MiniMax H3', `服务名称已预填（${prefilledName}）`);

    const beforeVideo = new Set(getConfigView().providers.map((item) => item.id));
    check(await fillByLabel('API Key', 'sk-qa-video-preset'), '只填了 API Key');
    await shoot('settings-add-preset-dialog.png');
    await saveDialog();
    check(await waitFor(window, `!document.querySelector('.dialog--provider')`, 8000), '预设保存后对话框关上了');

    const videoCreated = getConfigView().providers.find((item) => !beforeVideo.has(item.id));
    videoPresetId = videoCreated?.id ?? null;
    check(Boolean(videoCreated), '配置里多出一条视频预设服务');
    check(videoCreated?.kind === 'video', `类型是视频（${videoCreated?.kind}）`);
    check(videoCreated?.baseUrl === 'https://grsaiapi.com', `接口地址存对了（${videoCreated?.baseUrl}）`);
    check(videoCreated?.model === 'minimax-h3', `模型名称存对了（${videoCreated?.model}）`);
    check(videoCreated?.params.videoBackend === 'api', '生成方式是线上 API');
    check(videoCreated?.params.videoMaxSeconds === null, '单次最长秒数留空，交给能力表');
    check(videoCreated?.hasKey === true, 'API Key 已保存');

    // ── 语言模型预设 ──
    const beforeLlm = new Set(getConfigView().providers.map((item) => item.id));
    check(await clickGroupAdd('语言模型'), '从语言分组打开「添加服务」');
    await waitFor(window, `Boolean(document.querySelector('.dialog--provider'))`, 6000);
    await delay(300);
    check(await clickPreset('DeepSeek'), '选中预设「DeepSeek · Flash」');
    await delay(300);
    const llmSummary = await exec<string>(`document.querySelector('.presetpick--done')?.textContent ?? ''`);
    check(
      llmSummary.includes('https://api.deepseek.com') && llmSummary.includes('deepseek-flash'),
      'DeepSeek 摘要写明地址与模型',
    );
    check(await fillByLabel('API Key', 'sk-qa-llm-preset'), 'DeepSeek 只填 API Key');
    await saveDialog();
    check(await waitFor(window, `!document.querySelector('.dialog--provider')`, 8000), 'DeepSeek 保存后对话框关上了');

    const llmCreated = getConfigView().providers.find((item) => !beforeLlm.has(item.id));
    llmPresetId = llmCreated?.id ?? null;
    check(Boolean(llmCreated), '配置里多出一条语言模型预设服务');
    check(llmCreated?.baseUrl === 'https://api.deepseek.com', `地址是官方接口（${llmCreated?.baseUrl}）`);
    check(llmCreated?.model === 'deepseek-flash', `模型是 deepseek-flash（${llmCreated?.model}）`);

    // ── 编辑：只能改名称与 Key，地址与模型只读 ──
    const editedName = '自检 DeepSeek 改名';
    check(await clickCardAction('DeepSeek Flash', '编辑'), '打开已有服务的编辑弹窗');
    await waitFor(window, `Boolean(document.querySelector('.dialog--provider'))`, 6000);
    await delay(300);
    const editLabels = await dialogLabels();
    check(
      editLabels.includes('类型') && editLabels.includes('模型') && editLabels.includes('接口地址'),
      `只读项齐全（${editLabels.join('、')}）`,
    );
    const readonly = await exec<boolean>(
      `(() => {
        const rows = [...document.querySelectorAll('.dialog label.formrow')];
        const pick = (label) => rows.find((el) => (el.querySelector('span')?.textContent ?? '').trim() === label)?.querySelector('input');
        const type = pick('类型');
        const url = pick('接口地址');
        return Boolean(type?.readOnly && url?.readOnly);
      })()`,
    );
    check(readonly, '类型与接口地址只读');
    check(await fillByLabel('名称', editedName), '改了服务名称');
    await saveDialog();
    check(await waitFor(window, `!document.querySelector('.dialog--provider')`, 8000), '编辑保存后对话框关上了');
    const edited = getConfigView().providers.find((item) => item.id === llmPresetId);
    check(edited?.name === editedName, `名称已更新（${edited?.name}）`);
    check(
      edited?.baseUrl === 'https://api.deepseek.com' && edited?.model === 'deepseek-flash',
      '地址与模型没被改动',
    );

    // ── 清空密钥：空字符串表示清除 ──
    const cleared = await exec<{ providers: Array<{ id: string; hasKey: boolean }> }>(
      `window.starmix.updateProvider({ id: ${JSON.stringify(llmPresetId)}, apiKey: '' })`,
    );
    check(cleared.providers.find((item) => item.id === llmPresetId)?.hasKey === false, '清空 API Key 生效');

    // ── 本地 ComfyUI：连接配置迁到「本地模型」页 ──
    const comfyConfig = saveProvider({
      kind: 'video',
      name: '自检 ComfyUI',
      baseUrl: '',
      model: 'comfyui',
      params: { videoBackend: 'comfy', comfySshHost: 'http://127.0.0.1:8188' },
    });
    comfyId = comfyConfig.providers.find((item) => item.name === '自检 ComfyUI')?.id ?? null;
    check(Boolean(comfyId), '造出一条本地 ComfyUI 服务');

    check(
      await exec<boolean>(`(() => { document.querySelector('.settings__crumb')?.click(); return true; })()`),
      '回到设置首页',
    );
    await waitFor(window, `Boolean(document.querySelector('.settings__home'))`, 6000);
    check(await clickByText(window, '本地模型'), '进入「本地模型」页');
    check(
      await waitFor(
        window,
        `[...document.querySelectorAll('.provider__name')].some((el) => el.textContent === '自检 ComfyUI')`,
        8000,
      ),
      '本地模型页列出存量 ComfyUI 服务',
    );

    const heading = await exec<string>(`document.querySelector('.view__title h2')?.textContent ?? ''`);
    check(heading === '本地模型', `页面标题是「本地模型」（${heading}）`);
    const localText = await exec<string>(`document.querySelector('.settings__pane')?.textContent ?? ''`);
    check(localText.includes('本地部署'), '页面给本地部署留了位置');
    check(localText.includes('管理已经添加的本地 ComfyUI 连接'), '说明这里管理已有连接');

    const comfyFields = await exec<{ mode: string; address: string }>(
      `(() => {
        const row = [...document.querySelectorAll('.provider')].find(
          (el) => el.querySelector('.provider__name')?.textContent === '自检 ComfyUI'
        );
        return {
          mode: row?.querySelector('.provider__key')?.textContent ?? '',
          address: row?.querySelector('input[aria-label="ComfyUI 地址"]')?.value ?? '',
        };
      })()`,
    );
    check(comfyFields.mode === 'HTTP 直连', `卡片标出连接方式（${comfyFields.mode}）`);
    check(comfyFields.address === 'http://127.0.0.1:8188', `卡片带出已有地址（${comfyFields.address}）`);

    const switchedSsh = await exec<boolean>(
      `(() => {
        const select = document.querySelector('.provider select[aria-label="ComfyUI 连接方式"]');
        if (!select) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(select, 'ssh');
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`,
    );
    check(switchedSsh, '本地模型页切到 SSH 隧道');
    await delay(300);
    check(
      await exec<boolean>(
        `(() => {
          const input = document.querySelector('.provider input[aria-label="ComfyUI SSH 地址"]');
          if (!input) return false;
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(input, 'holly@127.0.0.1');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`,
      ),
      '填了 SSH 地址',
    );
    check(
      await exec<boolean>(
        `(() => {
          const row = [...document.querySelectorAll('.provider')].find(
            (el) => el.querySelector('.provider__name')?.textContent === '自检 ComfyUI'
          );
          const btn = row ? [...row.querySelectorAll('button')].find((el) => el.textContent === '保存') : null;
          if (!btn || btn.disabled) return false;
          btn.click();
          return true;
        })()`,
      ),
      '保存本地模型连接',
    );
    await waitFor(
      window,
      `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('本地模型已更新')))`,
      6000,
    );
    const comfyAfter = getConfigView().providers.find((item) => item.id === comfyId);
    check(
      comfyAfter?.params.comfySshHost === 'holly@127.0.0.1',
      `ComfyUI 地址已更新（${comfyAfter?.params.comfySshHost}）`,
    );

    let blocked = false;
    try {
      await exec(
        `window.starmix.updateProvider({ id: ${JSON.stringify(llmPresetId)}, comfyTarget: 'holly@127.0.0.1' })`,
      );
    } catch {
      blocked = true;
    }
    check(blocked, '线上服务拒绝修改 ComfyUI 地址');
  } finally {
    // 这些是自检造出来的，别留在用户配置里
    deleteQuietly(videoPresetId);
    deleteQuietly(llmPresetId);
    deleteQuietly(comfyId);
  }

  if (problems.length) {
    throw new Error(`添加服务自检 ${problems.length} 项没过：${problems.join('；')}`);
  }
  console.log('[qa] 添加服务自检通过');
}

/** 分镜自检：改第一镜对白 → 保存 → 等提示（验证校验条与落库） */
export async function runShotsQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.shotcard'))`, 8000);
  if (!ready) return;

  const changed = await waitFor(
    window,
    `(() => {
      const el = document.querySelector('.shotcard [data-field="dialogue"]');
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '自检修改的对白');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  if (!changed) return;

  await delay(250);
  await clickByText(window, '保存本段');
  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('已保存')))`,
    8000,
  );
  await delay(600);
}

/** 资产绑定自检：打开第一镜的绑定弹窗，勾一个未选资产，保存 */
export async function runShotsBindQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.shotcard'))`, 8000);
  if (!ready) return;

  await window.webContents.executeJavaScript(`(() => {
    const card = document.querySelector('.shotcard');
    if (!card) return false;
    const btn = [...card.querySelectorAll('button')].find((el) => el.textContent.includes('绑定资产'));
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  })()`);

  const opened = await waitFor(window, `Boolean(document.querySelector('.bindlist'))`, 6000);
  if (!opened) return;

  await window.webContents.executeJavaScript(`(() => {
    const row = document.querySelector('.bindrow:not(.bindrow--on) input[type="checkbox"]')
      || document.querySelector('.bindrow input[type="checkbox"]');
    if (!row) return false;
    row.click();
    return true;
  })()`);

  await delay(200);
  await window.webContents.executeJavaScript(`(() => {
    const btn = document.querySelector('.dialog .btn--primary');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);

  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('资产已绑定')))`,
    8000,
  );
  await delay(600);
}

/** 导出格式自检：直接生成 Markdown 到 .tmp/qa/qa-shots-export.md，不弹保存框 */
export async function runShotsExportQa(): Promise<void> {
  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) return;
  const { text, segmentCount } = buildShotsMarkdown(episode.id, 30);
  const out = path.join(qaArtifactDir(), 'qa-shots-export.md');
  await writeFile(out, text, 'utf8');
  console.log('[qa] export', segmentCount, '段', Array.from(text).length, '字 →', out);
}

/** 自动拆分用的假分镜：按请求里的段长与镜数配平时长，保证总和正好等于段长 */
function mockShotPayload(target: number, shots: number): string {
  const unit = Math.floor((target * 1000) / shots / 500) * 500;
  const durations = Array.from({ length: shots }, () => unit);
  let sum = durations.reduce((total, ms) => total + ms, 0);
  let cursor = 0;
  let guard = 0;
  while (sum < target * 1000 && guard < 500) {
    if (durations[cursor] + 500 <= 4000) {
      durations[cursor] += 500;
      sum += 500;
    }
    cursor = (cursor + 1) % shots;
    guard += 1;
  }

  const sizes = ['中景', '近景', '全景', '特写', '远景'];
  const cameras = ['缓推', '固定', '跟拍', '过肩 · 缓推', '横移'];

  return JSON.stringify({
    title: '铁门前的等待',
    carryIn: '雨水打在铁门上，门缝里透出一线光。',
    carryOut: '林深抬手推门，门轴发出一声长响。',
    // 一个对得上的名字、一个对不上的：验证白名单过滤与缺失提示
    missing: ['狱警甲'],
    shots: durations.map((durationMs, index) => ({
      durationMs,
      shotSize: sizes[index % sizes.length],
      camera: cameras[index % cameras.length],
      action: `自检第 ${index + 1} 镜：林深立在铁门前，雨水顺着风衣下摆往下淌。`,
      dialogue: index === 1 ? '有人吗？' : null,
      sfx: index === 0 ? '雨声' : null,
      cast: index % 2 === 0 ? ['林深', '旧仓库'] : ['林深'],
    })),
  });
}

/**
 * 武戏假稿：三处毛病都是故意的——代词、线式写法、机位没方位。
 * 检查器要是没接进链路，这三处不会被发现。
 */
function wuxiPayload(target: number, shots: number): string {
  const base = JSON.parse(mockShotPayload(target, shots)) as {
    combatBible?: string;
    shots: Array<{ action: string; camera: string }>;
  };
  base.combatBible = [
    '能量锁定：林深的赤红电弧，分叉的电弧和翻卷的红雾，贴着刀锋跳，不是火焰，不是光柱。',
    '技能：回身斩——刀锋贴地扫出一道赤红弧光，一闪即散。',
    '全局：仓库里的一对二近身战，镜头始终在林深侧后。',
  ].join('\n');
  base.shots[0].action = '林深侧身让开半步，他右肘顶上去，撞得铁门震响，锈屑簌簌落下，对面那人弯下腰。';
  base.shots[1].action = '林深一刀斩出，一道刃线扫出去，把对面的人逼退，铁门被撞得震响，锈屑簌簌落下。';
  base.shots[2].camera = '缓推';
  return JSON.stringify(base);
}

/**
 * 自动拆分自检：起一个假服务 → 绑到 shot-split → 打开对话框真跑一遍。
 * 第 3 次调用故意少给镜头，用来验证「问题段不进库」。
 */
export async function runSplitQa(
  window: BrowserWindow,
  apply = false,
  convertFirst = false,
  withModes = false,
  badJson = false,
  customPrompt: string | null = null,
): Promise<void> {
  // 第 3 次分镜调用故意少给镜头，用来验证「问题段不进库」
  const prompts: string[] = [];
  const server = screenplayServer({
    badAtShotCall: badJson ? undefined : 3,
    garbageAtShotCall: badJson ? 2 : undefined,
    // 慢一点回：关窗转后台后还要从任务页截到「运行中」的运行面板
    shotDelayMs: 2500,
    planDelayMs: 2500,
    capture: prompts,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  const created = saveProvider({ kind: 'llm', name: '本地模拟服务', baseUrl, model: 'mock-model', apiKey: 'sk-mock' });
  // 按地址找而不是按名字找：同一个配置目录里跑过多次自检时，名字会重名，
  // find(name) 会拿到上一次那个已经关掉的端口。
  const providerId = created.providers.find((item) => item.baseUrl === baseUrl)?.id ?? null;
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });
  setBinding({ task: 'script-adapt', providerId, model: null, temperature: null });

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    server.close();
    return;
  }

  const currentSource = getDatabase().prepare('SELECT screenplay_text FROM episodes WHERE id = ?').get(episode.id) as { screenplay_text: string };
  if (convertFirst || !currentSource.screenplay_text.trim()) {
    const screenplay = await convertScreenplay(episode.id, true);
    console.log('[qa] 先转剧本', screenplay.stats.scenes, '场 ·', screenplay.stats.dialogueChars, '字台词');
  }

  const preparation = getSplitPreparation(episode.id, 30);
  console.log('[qa] 剧本统计', preparation.sourceStats);
  const draft = await qaSplitSegment({
    episodeId: episode.id,
    seq: 1,
    text: '',
    durationTarget: 30,
    carryIn: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: false,
    extraPrompt: null,
  });
  console.log('[qa] 首段', draft.title, draft.shots.length, '镜', draft.totalMs, 'ms', 'problem =', draft.problem);

  // 夹具可能刚补齐剧本；刷新以重新读取素材就绪状态与模拟服务配置。
  window.webContents.reload();
  await delay(800);
  // 首页不再自动选项目：进第一个项目并切回「镜」，自动拆分入口才会出现
  const entered = await openShotsPage(window);
  console.log('[qa] 进入分镜页 →', entered ? 'ok' : '失败');
  const ready = await waitFor(window, `[...document.querySelectorAll('.view__actions button')].some(button => button.textContent.trim() === '自动拆分' && !button.disabled)`, 8000);
  if (!ready) {
    server.close();
    throw new Error('自检失败：自动拆分入口未就绪');
  }

  await clickByText(window, '自动拆分');
  const opened = await waitFor(window, `Boolean(document.querySelector('.splitplan'))`, 8000);
  if (!opened) {
    server.close();
    throw new Error('自检失败：准备页未打开');
  }
  await delay(500);

  const snapshot = async (name: string): Promise<void> => {
    const image = await window.webContents.capturePage();
    const artifacts = qaArtifactDir();
    await mkdir(artifacts, { recursive: true });
    await writeFile(path.join(artifacts, name), image.toPNG());
  };

  await snapshot('qa-split-plan.png');

  if (withModes) {
    // 走界面点三个模式按钮：验证选择真的传到了请求里，而不只是能显示。
    // 「开」必须精确匹配：模糊匹配会先撞上「开始拆分」。
    await clickByText(window, 'Q版头面');
    await clickByText(window, '可删并');
    const found = (await window.webContents.executeJavaScript(
      `(() => {
        const btn = [...document.querySelectorAll('.segdur__item')].find((el) => el.textContent.trim() === '开');
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
    )) as boolean;
    await delay(300);
    const active = (await window.webContents.executeJavaScript(
      `[...document.querySelectorAll('.splitplan .segdur__item--active')].map((el) => el.textContent.trim()).join(' / ')`,
    )) as string;
    console.log('[qa] 准备页选中 →', JSON.stringify(active), found ? '' : '（没找到武戏开关）');
    await snapshot('qa-split-modes-plan.png');
  }

  const preparationState = await window.webContents.executeJavaScript(`(() => {
    const dialog = document.querySelector('[role="dialog"][aria-label="自动拆分"]');
    return {
      removedApi: typeof window.starmix.prepareSplit === 'undefined',
      hasQuery: typeof window.starmix.getSplitPreparation === 'function',
      hasCoarsePreview: Boolean(dialog?.querySelector('.splitpeek')),
      count: dialog?.querySelector('.splitplan__num')?.textContent,
      text: dialog?.textContent ?? '',
    };
  })()`);
  assert.equal(preparationState.removedApi, true, '旧粗分接口必须移除');
  assert.equal(preparationState.hasQuery, true);
  assert.equal(preparationState.hasCoarsePreview, false, '准备页不能残留粗分预览');
  assert.equal(preparationState.count, '自动');
  assert.ok(!preparationState.text.includes('分析前初估'));
  assert.ok(preparationState.text.includes('按连续场景与完整事件确定分段'));
  // 设置期望值后恢复自动，验证调整只改变参数且能继续完整生成。
  await clickByText(window, '＋');
  assert.equal(await window.webContents.executeJavaScript(`document.querySelector('.splitplan__num')?.textContent`), '1');
  await clickByText(window, '按剧情自动分段');
  assert.equal(await window.webContents.executeJavaScript(`document.querySelector('.splitplan__num')?.textContent`), '自动');
  await snapshot('qa-split-preparation.png');

  if (customPrompt) {
    // React 的受控输入：必须走原生 setter 再派发 input，直接改 value 不会触发 onChange
    const typed = (await window.webContents.executeJavaScript(
      `(() => {
        const el = document.querySelector('.splitplan__custom');
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(customPrompt)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`,
    )) as boolean;
    await delay(250);
    console.log('[qa] 系统提示词输入 →', typed ? 'ok' : '没找到输入框');
    await snapshot('qa-split-custom.png');
  }

  const startedAt = Date.now();
  await clickByText(window, '分析剧情并生成镜头');
  // Phase 3 方案 A：确认后按钮就地展开成运行胶囊，不再立刻关窗
  const inlineRun = await waitFor(
    window,
    `Boolean(document.querySelector('.splitcapsule .splitrun'))`,
    20_000,
  );
  console.log('[qa] 运行胶囊在对话框内展开 →', inlineRun ? '是' : '否');
  await delay(800);
  await snapshot('qa-split-run-inline.png');
  // 转入后台：胶囊收拢回按钮，任务继续跑
  await clickByText(window, '转入后台');
  const closed = await waitFor(window, `!document.querySelector('.splitplan') && !document.querySelector('.splitrun')`, 20_000);
  console.log('[qa] 转入后台后对话框关闭 →', closed ? '是' : '否');
  await delay(300);

  // 任务页对运行中的拆镜给「实时进度」入口，从这里进运行面板
  const navRunning = (await window.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll('.navitem')].find((el) => el.textContent.trim() === '任务');
      if (btn) btn.click();
      return Boolean(btn);
    })()`,
  )) as boolean;
  const liveEntry = await waitFor(
    window,
    `[...document.querySelectorAll('.taskcard button')].some((el) => el.textContent.trim() === '实时进度')`,
    10_000,
  );
  console.log('[qa] 任务页运行中入口 →', navRunning && liveEntry ? 'ok' : '没找到');
  await window.webContents.executeJavaScript(
    `(() => {
      for (const card of document.querySelectorAll('.taskcard')) {
        const btn = [...card.querySelectorAll('button')].find((el) => el.textContent.trim() === '实时进度');
        if (btn) { btn.click(); return true; }
      }
      return false;
    })()`,
  );
  const runShown = await waitFor(window, `Boolean(document.querySelector('.splitrun'))`, 8_000);
  console.log('[qa] 运行面板出现 →', runShown ? '是' : '否');
  const planningShown = await waitFor(window, `Boolean(document.querySelector('.splitrun__planning'))`, 5_000);
  const planningText = (await window.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('.splitrun__planning'); return el ? el.innerText.replace(/\\s+/g, ' ').trim() : null; })()`,
  )) as string | null;
  console.log('[qa] 规划阶段可见 →', planningShown ? '是' : '否（可能已进入生成）', '|', JSON.stringify(planningText));
  await delay(500);
  await snapshot('qa-split-run-planning.png');
  // 规划在后台跑完才进入逐段生成，格子那时才出现
  const cellsShown = await waitFor(window, `Boolean(document.querySelector('.splitrun__cell'))`, 20_000);
  console.log('[qa] 进入逐段生成 →', cellsShown ? '是' : '否');
  await delay(600);
  await snapshot('qa-split-run.png');
  const runCells = (await window.webContents.executeJavaScript(
    `document.querySelectorAll('.splitrun__cell').length`,
  )) as number;
  const runStages = (await window.webContents.executeJavaScript(
    `[...document.querySelectorAll('.splitrun__stage-label')].map((el) => el.textContent.trim()).join(' | ')`,
  )) as string;
  console.log('[qa] 运行面板 →', runCells, '段格子 ·', runStages);
  // 点开第一段：验证实时输出区与思考/正文分通道真的渲染出来
  await window.webContents.executeJavaScript(
    `(() => { const cell = document.querySelector('.splitrun__cell'); if (cell) cell.click(); return true; })()`,
  );
  await delay(500);
  const detailShown = await waitFor(window, `Boolean(document.querySelector('.splitrun__detail'))`, 5_000);
  console.log('[qa] 单段实时输出区 →', detailShown ? '是' : '否');
  await snapshot('qa-split-run-detail.png');
  await clickByText(window, '关闭面板');
  const panelClosed = await waitFor(window, `!document.querySelector('.splitrun')`, 8_000);
  console.log('[qa] 关闭面板后任务仍在跑 →', panelClosed ? '是' : '否');
  await delay(300);

  const jobRow = (): { id: string; status: string; progress: number; error_message: string | null } | undefined =>
    getDatabase()
      .prepare(
        `SELECT id, status, progress, error_message FROM jobs
          WHERE kind = 'shot_split' AND episode_id = ? AND created_at >= ?
          ORDER BY created_at DESC LIMIT 1`,
      )
      .get(episode.id, startedAt - 1000) as
      | { id: string; status: string; progress: number; error_message: string | null }
      | undefined;

  let job = jobRow();
  const jobStarted = Date.now();
  while (job && (job.status === 'running' || job.status === 'queued') && Date.now() - jobStarted < 90_000) {
    await delay(400);
    job = jobRow();
  }
  console.log('[qa] 后台任务', JSON.stringify(job));
  const actualCount = job ? JSON.parse((getDatabase().prepare('SELECT input_json FROM jobs WHERE id = ?').get(job.id) as { input_json: string }).input_json).blocks.length as number : 0;

  if (job) {
    const nav = (await window.webContents.executeJavaScript(
      `(() => {
        const btn = [...document.querySelectorAll('.navitem')].find((el) => el.textContent.trim() === '任务');
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
    )) as boolean;
    await waitFor(window, `Boolean(document.querySelector('.taskcard'))`, 8000);
    // 任务页可能还停在上一轮的「实时进度」：等它轮询到完成态再找「查看结果」
    await waitFor(
      window,
      `[...document.querySelectorAll('.taskcard button')].some((el) => el.textContent.trim() === '查看结果')`,
      8000,
    );
    await delay(400);
    console.log('[qa] 打开任务页 →', nav ? 'ok' : '没找到导航');
    await snapshot('qa-tasks.png');

    const openedReview = (await window.webContents.executeJavaScript(
      `(() => {
        for (const card of document.querySelectorAll('.taskcard')) {
          const btn = [...card.querySelectorAll('button')].find((el) => el.textContent.trim() === '查看结果');
          if (btn) { btn.click(); return true; }
        }
        return false;
      })()`,
    )) as boolean;
    console.log('[qa] 查看结果 →', openedReview ? 'ok' : '没找到按钮');
  }

  const reviewed = await waitFor(window, `Boolean(document.querySelector('.splitcard'))`, 15_000);
  if (!reviewed) {
    server.close();
    return;
  }
  await window.webContents.executeJavaScript(`(() => {
    const title = document.querySelector('.splitcard__title');
    if (title) title.click();
    return true;
  })()`);
  await delay(500);
  await snapshot('qa-split-review.png');

  const errorLine = (await window.webContents.executeJavaScript(
    `(() => {
      const el = document.querySelector('.splitcard__note--error');
      if (!el) return null;
      const box = el.getBoundingClientRect();
      const card = el.closest('.splitcard').getBoundingClientRect();
      return {
        text: el.innerText,
        lines: Math.round(box.height / parseFloat(getComputedStyle(el).lineHeight)),
        inside: box.right <= card.right + 0.5 && box.bottom <= card.bottom + 0.5,
      };
    })()`,
  )) as { text: string; lines: number; inside: boolean } | null;
  if (errorLine) {
    console.log('[qa] 失败行', JSON.stringify(errorLine));
  }

  const table = (await window.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('.shottable'); return el ? el.innerText.slice(0, 120) : 'no table'; })()`,
  )) as string;
  console.log('[qa] 分镜表首段文字 →', JSON.stringify(table));

  if (customPrompt) {
    const last = JSON.parse(prompts[prompts.length - 1] ?? '{}') as {
      messages?: Array<{ content?: string }>;
    };
    const system = last.messages?.[0]?.content ?? '';
    const user = last.messages?.[1]?.content ?? '';
    console.log(
      '[qa] 手写提示词 →',
      JSON.stringify({
        first: system.startsWith('【用户追加的要求'),
        hasText: system.includes(customPrompt),
        beforeIdentity: system.indexOf(customPrompt) < system.indexOf('你是短剧分镜师'),
        notInUser: !user.includes(customPrompt),
      }),
    );
  }

  // 把展开的表格收起来，滚到有问题的段，单独留一张：问题说明现在占一行，不该被截断
  await window.webContents.executeJavaScript(`(() => {
    const title = document.querySelector('.splitcard__title');
    if (title && title.getAttribute('aria-expanded') === 'true') title.click();
    const bad = document.querySelector('.splitcard--bad');
    if (bad) bad.scrollIntoView({ block: 'center' });
    return true;
  })()`);
  await delay(300);
  await snapshot('qa-split-problem.png');

  if (withModes) {
    // 最后一次请求才是界面发的；第一次是打开对话框之前直接调的那次，用的是默认模式
    const sent = prompts[prompts.length - 1] ?? '';
    console.log(
      '[qa] 提示词模式 →',
      JSON.stringify({
        chibi: sent.includes('Q 版头面'),
        adapt: sent.includes('台词可按镜删并'),
        combat: sent.includes('按交锋写'),
      }),
    );
  }

  if (apply) {
    // 补齐全部失败或问题段；新机制不允许把它们静默跳过。
    for (let remaining = 0; remaining < 60; remaining += 1) {
      const retried = await window.webContents.executeJavaScript(`(() => {
        const card = document.querySelector('.splitcard--bad, .splitcard--error');
        const button = card && [...card.querySelectorAll('button')].find((item) => item.textContent.trim() === '重新生成');
        if (!button || button.disabled) return false; button.click(); return true;
      })()`);
      if (!retried) break;
      await waitFor(window, `![...document.querySelectorAll('.splitcard button')].some((button) => button.textContent.includes('生成中'))`, 10000);
    }
    // 选「覆盖当前这套」再点主按钮：主按钮文案里也带「覆盖」，
    // 用 clickByText 会先撞上计划页那个切换按钮
    await window.webContents.executeJavaScript(`(() => {
      const opt = [...document.querySelectorAll('.writemode__opt')].find((el) => el.textContent.includes('覆盖'));
      if (!opt) return false;
      opt.click();
      return true;
    })()`);
    await delay(200);
    const clicked = (await window.webContents.executeJavaScript(`(() => {
      const btn = [...document.querySelectorAll('button.btn--primary')].find((el) => el.textContent.includes('覆盖'));
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    })()`)) as boolean;
    if (!clicked) throw new Error('自检失败：覆盖按钮未启用，问题段尚未处理完成');
    console.log('[qa] 点「覆盖」写入 =', clicked);
    await waitFor(
      window,
      `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('已')))`,
      15_000,
    );
    const counts = getDatabase()
      .prepare(
        `SELECT (SELECT COUNT(*) FROM segments WHERE episode_id = ? AND duration_target = 30) AS segments,
                (SELECT COUNT(*) FROM shots WHERE segment_id IN
                   (SELECT id FROM segments WHERE episode_id = ? AND duration_target = 30)) AS shots,
                (SELECT COUNT(*) FROM outputs o JOIN segments s ON s.id = o.segment_id
                  WHERE s.episode_id = ? AND s.duration_target = 30 AND o.kind = 'video') AS videos,
                (SELECT COUNT(*) FROM segments WHERE episode_id = ? AND duration_target <> 30) AS otherSets`,
      )
      .get(episode.id, episode.id, episode.id, episode.id) as {
      segments: number;
      shots: number;
      videos: number;
      otherSets: number;
    };
    console.log('[qa] 覆盖后', JSON.stringify(counts));
    if (counts.segments !== actualCount || counts.shots !== actualCount * 10 || counts.videos !== 0) throw new Error('自检失败：完整分镜未实际覆盖保存');

    // 写入后再回任务页：这一份结果应标「已存入」，不该还是「查看结果」等着的状态
    const nav = (await window.webContents.executeJavaScript(
      `(() => {
        const btn = [...document.querySelectorAll('.navitem')].find((el) => el.textContent.trim() === '任务');
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
    )) as boolean;
    const marked = await waitFor(
      window,
      `[...document.querySelectorAll('.taskcard')].some((el) => el.innerText.includes('已存入'))`,
      6000,
    );
    console.log('[qa] 写入后任务卡 →', JSON.stringify({ nav, marked }));
    if (!nav || !marked) throw new Error('自检失败：任务未标记已存入');
    await delay(600);
  }

  server.close();
}

/**
 * 任务页自检：慢速假服务 → 后台拆镜 → 任务页显示「进行中」→ 点取消 → 变「已取消」。
 * 看一眼进度条与按钮是不是真的随任务状态走，而不是只有静态列表。
 */
export async function runTasksQa(window: BrowserWindow): Promise<void> {
  const server = screenplayServer({ shotDelayMs: 1500 });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  const created = saveProvider({ kind: 'llm', name: '本地模拟服务', baseUrl, model: 'mock-model', apiKey: 'sk-mock' });
  const providerId = created.providers.find((item) => item.baseUrl === baseUrl)?.id ?? null;
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    server.close();
    return;
  }

  const snapshot = await prepareQaSnapshot({ episodeId: episode.id, durationTarget: 30, count: null, performanceMode: 'normal', dialogueMode: 'locked', combat: false, extraPrompt: null }, false);
  const { jobId } = startSplitJob({
    snapshotId: snapshot.id, facts: snapshot.facts,
    episodeId: episode.id,
    durationTarget: 30,
    count: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: false,
    extraPrompt: null,
  });
  console.log('[qa] 起任务', jobId, snapshot.blocks.length, '段');

  const shown = await waitFor(window, `Boolean(document.querySelector('.taskcard'))`, 8000);
  // 等第一段生成完，进度条不是一条空槽
  await delay(2300);
  const running = getDatabase()
    .prepare('SELECT status, progress FROM jobs WHERE id = ?')
    .get(jobId) as { status: string; progress: number };
  console.log('[qa] 列表可见 →', shown ? '是' : '否', '· 任务', JSON.stringify(running));
  const image = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-tasks-running.png'), image.toPNG());

  const clicked = (await window.webContents.executeJavaScript(
    `(() => {
      const card = document.querySelector('.taskcard');
      if (!card) return false;
      const btn = [...card.querySelectorAll('button')].find((el) => el.textContent.trim() === '取消');
      if (!btn) return false;
      btn.click();
      return true;
    })()`,
  )) as boolean;
  console.log('[qa] 取消按钮 →', clicked ? 'ok' : '没找到');

  const until = Date.now();
  let after: { status: string } | undefined;
  while (Date.now() - until < 15_000) {
    after = getDatabase().prepare('SELECT status FROM jobs WHERE id = ?').get(jobId) as { status: string };
    if (after.status !== 'running' && after.status !== 'queued') break;
    await delay(300);
  }
  await delay(500);
  console.log('[qa] 取消后', JSON.stringify(after));
  const done = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-tasks-cancelled.png'), done.toPNG());
  server.close();
}

/**
 * 多模式自检（COCO-30 / 31 / 32）：Q版头面 + 可删并 + 武戏开，真调一次模型。
 * 检查四件事：规则拼进了提示词、模式原样带回、落库正确、画页提示词带同款风格尾；
 * 再用「正常 + 原词锁定 + 武戏关」跑一次，确认关掉的规则不会残留。
 */
export async function runSplitModesQa(): Promise<void> {
  const prompts: string[] = [];
  const server = screenplayServer({ capture: prompts });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;

  const created = saveProvider({
    kind: 'llm',
    name: '本地模拟服务',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    model: 'mock-model',
    apiKey: 'sk-mock',
  });
  const providerId =
    created.providers.find((item) => item.baseUrl === `http://127.0.0.1:${port}/v1`)?.id ?? null;
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    server.close();
    return;
  }

  const on = await qaSplitSegment({
    episodeId: episode.id,
    seq: 1,
    text: '',
    durationTarget: 15,
    carryIn: null,
    performanceMode: 'chibi',
    dialogueMode: 'adapt',
    combat: true,
    extraPrompt: '所有镜头都用固定机位，不要推拉',
  });
  const sent = prompts[prompts.length - 1] ?? '';

  const off = await qaSplitSegment({
    episodeId: episode.id,
    seq: 1,
    text: '',
    durationTarget: 15,
    carryIn: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: false,
    extraPrompt: null,
  });
  const offSent = prompts[prompts.length - 1] ?? '';

  const sentSystem = JSON.parse(sent).messages?.[0]?.content ?? '';
  const offSystem = JSON.parse(offSent).messages?.[0]?.content ?? '';

  const checks: Array<[string, boolean]> = [
    ['表演规则拼进提示词', sent.includes('Q 版头面') && sent.includes('起势')],
    ['台词规则换成可删并', sent.includes('台词可按镜删并') && !sent.includes('台词原词锁定')],
    ['武戏规则拼进提示词', sent.includes('按交锋写') && sent.includes('完整触发链')],
    ['关掉后不残留', !offSent.includes('按交锋写') && !offSent.includes('Q 版头面') && offSent.includes('台词原词锁定')],
    ['模式原样带回', on.performanceMode === 'chibi' && on.dialogueMode === 'adapt' && on.combat === true],
    ['正常版不带武戏', off.performanceMode === 'normal' && off.dialogueMode === 'locked' && off.combat === false],
    [
      '系统提示词排在身份之前',
      sentSystem.startsWith('【用户追加的要求') &&
        sentSystem.indexOf('所有镜头都用固定机位') < sentSystem.indexOf('你是短剧分镜师'),
    ],
    ['没写系统提示词时不加料', !offSystem.includes('用户追加的要求')],
    ['手写提示词只进有它的那次版本', on.promptVersion.includes('+plan@') && on.promptVersion !== off.promptVersion],
  ];

  if (on.problem) throw new Error(`多模式自检：这一段有问题（${on.problem}）`);

  applySplit({
    snapshotId: on.snapshotId,
    episodeId: episode.id,
    durationTarget: 15,
    mode: 'replace',
    items: [
      {
        snapshotId: on.snapshotId, sourceIndex: on.sourceIndex,
        title: on.title,
        durationTarget: on.durationTarget,
        carryIn: on.carryIn,
        carryOut: on.carryOut,
        performanceMode: on.performanceMode,
        dialogueMode: on.dialogueMode,
        combat: on.combat,
        promptVersion: on.promptVersion,
        missing: on.missing,
        combatBible: on.combatBible, soundscape: on.soundscape, music: on.music,
        shots: on.shots,
      },
    ],
  });

  const row = getDatabase()
    .prepare(
      `SELECT id, performance_mode, dialogue_mode, combat, prompt_version, missing_assets
         FROM segments WHERE episode_id = ? AND duration_target = 15
        ORDER BY seq DESC LIMIT 1`,
    )
    .get(episode.id) as {
    id: string;
    performance_mode: string;
    dialogue_mode: string;
    combat: number;
    prompt_version: string | null;
    missing_assets: string | null;
  };

  checks.push([
    '落库：三个模式',
    row.performance_mode === 'chibi' && row.dialogue_mode === 'adapt' && row.combat === 1,
  ]);
  checks.push([
    '落库：版本带两份提示词',
    Boolean(row.prompt_version?.includes('shot-split@') && row.prompt_version?.includes('+plan@')),
  ]);

  // COCO-34：cast 只可能是库里的名字，且写库时就绑好；缺失的单独提示
  const bound = getDatabase()
    .prepare(
      `SELECT COUNT(*) AS n FROM shot_assets sa
         JOIN shots sh ON sh.id = sa.shot_id
        WHERE sh.segment_id = ?`,
    )
    .get(row.id) as { n: number };
  checks.push(['落库：镜头资产已自动绑定', bound.n > 0]);
  checks.push([
    '落库：缺失资产单独记',
    on.missing.includes('狱警甲') &&
      (row.missing_assets ?? '').includes('狱警甲'),
  ]);

  const tail = previewSegmentPrompt(row.id);
  checks.push(['画页提示词带风格尾', tail.includes('【表演风格】Q 版头面')]);
  // COCO-35：资产区按角色 / 场景 / 道具分三行，不标镜号
  checks.push([
    '画页提示词资产分三类',
    tail.includes('【角色】') && tail.includes('【场景】') && !tail.includes('【出场角色与场景】'),
  ]);

  for (const [name, ok] of checks) console.log(`[qa] ${ok ? 'ok  ' : 'FAIL'} ${name}`);
  server.close();
  if (checks.some(([, ok]) => !ok)) throw new Error('多模式自检未通过');
}

/** 没配模型时的准备页：验证「去配置」入口与禁用的开始按钮 */
export async function runSplitEmptyQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.view__actions'))`, 8000);
  if (!ready) return;
  await clickByText(window, '自动拆分');
  await waitFor(window, `Boolean(document.querySelector('.splitplan'))`, 8000);
  await delay(500);
}

/** 假剧本稿：八场，含 ※改写 / 多人同句 / 长句，用来验证解析与估算 */
const MOCK_SCREENPLAY = `【场景1】云端 · 剑上 · 日 · 外｜对应原文第 2–4 段

△ 一柄飞剑破云而行，云层被撕成两道白浪向后退去。
△ 陆景行立在剑首，衣摆被风扯得笔直，眼睛睁得很大。

陆景行：这就是御剑？
陆景行：我竟然真站在一把剑上。※改写
沈寒舟：站不稳就坐下，掉下去我可不捞。※改写

【场景2】上塘村 · 老猎户家 · 夜 · 内｜对应原文第 5–9 段

△ 少年躺在土炕上睁眼，盯着漏风的房梁。
△ 他慢慢坐起来，手撑在补丁被褥上。

陆景行OS：上一世我把仇人送进地狱。※改写
陆景行OS：再睁眼却躺在这张土炕上。※改写
陆景行：大牛，我得去剑宗。

【场景3】上塘村 · 村口 · 日 · 外｜对应原文第 12–15 段

△ 大牛扛着锄头站在土路上，看见陆景行背着包袱走来。
△ 陆景行停下脚步，把包袱往肩上提了提。

陆大牛：你真要走？
陆大牛：你不会说话，是老头背你回来的。
陆景行：我若不去剑宗，就只能困在村里。※改写
陆景行：连自己是谁都说不清。

【场景4】上塘村 · 村口 · 日 · 外｜对应原文第 16–18 段

△ 大牛把锄头往地上一杵，别过头去。
陆大牛：那你走，走了就别回来。
陆大牛：村里不会再给你留饭。
陆景行：我会回来的。

【场景5】山道 · 黄昏 · 外｜对应原文第 19–21 段

△ 山路两侧的茅草被风吹得倒向一边。
△ 陆景行一个人往前走，身后没有人跟着。

沈寒舟：我看错你了，原以为你会留下。※改写
陆景行：说什么？说我不该走？
陆景行：还是说我该待一辈子？

【场景6】剑宗山门 · 夜 · 外｜对应原文第 22–24 段

△ 石阶尽头立着一座阙楼，灯笼在风里晃。
△ 陆景行抬头看那块匾，手指在袖口里攥紧。

陆景行：这就是剑宗。
沈寒舟：从今天起，你连名字都要重新学。

【场景7】剑宗 · 阙楼下 · 夜 · 外｜对应原文第 25–28 段

△ 守门弟子举着灯笼照过来，光扫过陆景行被雨打湿的脸。
守门弟子：来历、师承、担保人，有吗？
陆景行：担保人？
沈寒舟：我替他担保，出了事记在我头上。※改写

【场景8】剑宗 · 石阶 · 夜 · 外｜对应原文第 29–31 段

△ 两个人一前一后往上走，灯笼的光在前头晃。
沈寒舟：剑宗不收来历不明的人。
沈寒舟：名字、师承、来意，都得有人担保。
陆景行：那我就从名字开始学。
`;

/** 半截 JSON：引号里又套了引号，结尾停在字符串中间——真实模型断流时常见的样子 */
const MOCK_GARBAGE_SHOT =
  '{"title":"灌木丛后的喊声","carryIn":"驻马县城骤然响起，周围仿佛都安静下来" 身旁大牛的目光却往上一晃，' +
  '"carryOut":"大牛手指直指天上，声音变得沙哑，陆行舟等人顺着他的手势抬头"" """ "shots":"';

interface MockOptions {
  /** 回一份带毛病的武戏稿：验证检查器在真链路上跑，而不是只在测试里跑 */
  wuxi?: boolean;
  badAtShotCall?: number;
  /** 第 N 次分镜调用回一段写坏的 JSON：验证失败行不会把卡片撑破 */
  garbageAtShotCall?: number;
  /** 每次分镜调用慢一点回：任务页要截到「运行中」的样子 */
  shotDelayMs?: number;
  /** 规划调用慢一点回：要截到后台「剧情规划中」的样子 */
  planDelayMs?: number;
  /** 剧本转换故意无视 stream、回整段 JSON：验证兼容服务的兜底 */
  plainAdapt?: boolean;
  /** 只回响应头、再也不吐字：验证「同一条连接长时间没动静」的报错 */
  stallAdapt?: boolean;
  /** 流式分片大小与间隔：调慢一点，「生成中」状态才留得住 */
  adaptChunkChars?: number;
  adaptChunkDelayMs?: number;
  /** 把分镜请求的完整 user 提示词收进来，用于检查模式规则有没有拼进去 */
  capture?: string[];
}

/** 把整段文本按字数切片，避免把 emoji / 生僻字切成半个 */
function sliceText(text: string, size: number): string[] {
  const chars = Array.from(text);
  const pieces: string[] = [];
  for (let i = 0; i < chars.length; i += size) pieces.push(chars.slice(i, i + size).join(''));
  return pieces;
}

/** 按 OpenAI 的流式格式逐片吐字 */
function writeSse(
  res: import('node:http').ServerResponse,
  content: string,
  size: number,
  delayMs: number,
): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  res.on('error', () => undefined);
  const pieces = sliceText(content, size);
  let index = 0;
  const tick = (): void => {
    if (res.destroyed || res.writableEnded) return;
    if (index >= pieces.length) {
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: pieces[index] } }] })}\n\n`);
    index += 1;
    setTimeout(tick, delayMs);
  };
  setTimeout(tick, 120);
}

function screenplayServer(options: MockOptions = {}): ReturnType<typeof createServer> {
  let shotCalls = 0;
  return createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const request = JSON.parse(body) as { messages?: Array<{ role: string; content: string }> };
      if (request.messages?.[0]?.content.includes('剧本事实规划员')) {
        const input = JSON.parse(request.messages.find((message) => message.role === 'user')!.content) as {
          source: Array<{ id: string; text: string; kind: string }>;
        };
        const groups: Array<{ heading: typeof input.source; body: typeof input.source }> = [];
        let group: typeof groups[number] | null = null;
        for (const span of input.source) {
          if (span.kind === 'heading') { group = { heading: [span], body: [] }; groups.push(group); }
          else { if (!group) { group = { heading: [], body: [] }; groups.push(group); } group.body.push(span); }
        }
        const active = groups.filter(item => item.body.length);
        const allText = input.source.map(span => span.text).join('\n');
        const names = [{ name: '林深', type: 'character' }, { name: '陆景行', type: 'character' }, { name: '怀表', type: 'prop' }, ...['旧仓库', '教室', '仓库'].map(name => ({ name, type: 'scene' }))].filter(item => allText.includes(item.name));
        const entities = names.map((item, index) => ({ ...item, id: 'entity_' + index, aliases: [], sourceSpanIds: input.source.filter(span => span.text.includes(item.name)).map(span => span.id) }));
        const scenes = active.map((group, index) => {
          const evidence = [...group.heading, ...group.body];
          const location = ['旧仓库', '教室', '仓库'].find(name => evidence.some(span => span.text.includes(name))) ?? null;
          return { id: 'scene_' + index, location, time: null, sourceSpanIds: evidence.filter(span => !location || span.text.includes(location)).map(span => span.id), status: location ? 'source' : 'unknown' };
        });
        const facts = { scenes, entities, beats: active.flatMap((group, index) => group.body.map((span, position) => ({
          id: 'beat_' + index + '_' + position, sceneId: scenes[index].id, kind: 'action', sourceSpanIds: [span.id],
          entityIds: entities.filter(entity => group.body.some(source => source.text.includes(entity.name))).map(entity => entity.id), event: '按此处原文呈现人物动作。', openingState: null, closingState: null,
        }))) };
        res.writeHead(200, { 'content-type': 'application/json' });
        setTimeout(() => {
          res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(facts) } }] }));
        }, options.planDelayMs ?? 0);
        return;
      }
      const isAdapt = body.includes('小说改编编剧');
      const isSplit = body.includes('短剧分镜师') || body.includes('武戏导演');
      if (!isAdapt && !isSplit) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ model: 'mock-model', choices: [{ message: { content: 'pong' } }] }));
        return;
      }

      if (isAdapt) {
        if (options.stallAdapt) {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
          res.write(': ping\n\n');
          return;
        }
        const wantsStream = body.includes('"stream":true');
        if (wantsStream && !options.plainAdapt) {
          writeSse(res, MOCK_SCREENPLAY, options.adaptChunkChars ?? 24, options.adaptChunkDelayMs ?? 45);
          return;
        }
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ model: 'mock-model', choices: [{ message: { content: MOCK_SCREENPLAY } }] }));
        }, 120);
        return;
      }

      shotCalls += 1;
      options.capture?.push(body);
      const target = Number((body.match(/段长：(\d+) 秒/) ?? [])[1] ?? 30);
      const shots = Number((body.match(/镜数：正好 (\d+) 镜/) ?? [])[1] ?? 10);
      let content =
        shotCalls === options.garbageAtShotCall
          ? MOCK_GARBAGE_SHOT
          : options.wuxi
            ? wuxiPayload(target, shots)
            : mockShotPayload(
                target,
                shotCalls === options.badAtShotCall ? Math.max(1, shots - 3) : shots,
              );
      const user = request.messages?.find((message) => message.role === 'user')?.content ?? '';
      if (user.startsWith('【已确认的本段事实和原文依据】') && content !== MOCK_GARBAGE_SHOT) {
        const context = JSON.parse(user.split('\n')[1]) as { beats?: Array<{ id: string }>; scenes: Array<{ id: string }>; entities: Array<{ id: string; asset: { name: string } | null }>; source: Array<{ id: string; text: string }> };
        const payload = JSON.parse(content) as { shots: Array<Record<string, unknown>> };
        for (const shot of payload.shots) {
          shot.beatIds = context.beats?.map(beat => beat.id);
          shot.sceneId = context.scenes[0].id;
          shot.entityIds = context.entities.map((entity) => entity.id);
          shot.sourceSpanIds = context.source.map((span) => span.id);
          shot.cast = context.entities.flatMap((entity) => entity.asset ? [entity.asset.name] : []);
          if (!options.wuxi) {
            shot.action = context.source.map(span => span.text).join(' ').slice(0, 550);
            shot.dialogue = null;
          }
        }
        content = JSON.stringify(payload);
      }
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ model: 'mock-model', choices: [{ message: { content } }] }));
      }, options.shotDelayMs ?? 120);
    });
  });
}

/** 小说转剧本自检：假服务返回一份剧本 → 真跑转换 → 切到剧本稿标签截图 */
export async function runScreenplayQa(
  window: BrowserWindow,
  mode: 'apply' | 'progress' | 'fallback' | 'timeout' = 'apply',
): Promise<void> {
  // 「生成中」要留得住，所以片小、间隔长；其余模式用默认速度
  const server = screenplayServer({
    plainAdapt: mode === 'fallback',
    stallAdapt: mode === 'timeout',
    ...(mode === 'progress' ? { adaptChunkChars: 12, adaptChunkDelayMs: 110 } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;

  const created = saveProvider({
    kind: 'llm',
    name: '本地模拟服务',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    model: 'mock-model',
    apiKey: 'sk-mock',
    // 超时自检把「多久没新内容」压到 3 秒，不然要干等三分钟
    ...(mode === 'timeout' ? { params: { timeoutMs: 3000 } } : {}),
  });
  const providerId = created.providers.find((item) => item.name === '本地模拟服务')?.id ?? null;
  setBinding({ task: 'script-adapt', providerId, model: null, temperature: null });
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    server.close();
    return;
  }

  if (mode === 'progress' || mode === 'timeout') {
    // 真机上这一集可能已经有剧本稿：先清空并重载，才看得到「还没有稿」时的入口
    getDatabase()
      .prepare(
        `UPDATE episodes SET screenplay_text = '', screenplay_hash = NULL,
                screenplay_source_hash = NULL, screenplay_prompt_version = NULL,
                screenplay_updated_at = NULL WHERE id = ?`,
      )
      .run(episode.id);
    await window.webContents.reload();
    await delay(800);
    await openModulePage(window, 'script');
    await waitFor(window, `Boolean(document.querySelector('.segdur'))`, 8000);
    await delay(300);
    await clickByText(window, '剧本稿');
    await waitFor(
      window,
      `Boolean([...document.querySelectorAll('button')].find((el) => (el.textContent || '').includes('转成剧本')))`,
      5000,
    );
  }

  if (mode === 'timeout') {
    await clickByText(window, '转成剧本');
    const shown = await waitFor(
      window,
      `Boolean([...document.querySelectorAll('.alert')].find((el) => el.textContent.includes('没有返回新内容')))`,
      15_000,
    );
    const text = (await window.webContents.executeJavaScript(
      `(() => { const el = document.querySelector('.alert'); return el ? el.innerText : 'kein'; })()`,
    )) as string;
    console.log('[qa] 超时提示 →', JSON.stringify(text), '可见 =', shown);
    console.log('[qa] 是否残留 IPC 前缀 =', text.includes('Error invoking remote method'));
    await delay(400);
    server.close();
    return;
  }

  if (mode === 'progress') {
    // 走真实界面：点「转成剧本」→ 等进度条出现 → 截图 → 取消
    await clickByText(window, '转成剧本');

    const live = await waitFor(
      window,
      `(() => {
        const el = document.querySelector('.alert--progress');
        return Boolean(el && /已生成/.test(el.textContent || ''));
      })()`,
      20_000,
    );
    await delay(500);
    const progressText = (await window.webContents.executeJavaScript(
      `(() => { const el = document.querySelector('.alert--progress'); return el ? el.innerText : 'kein'; })()`,
    )) as string;
    console.log('[qa] 生成中提示 →', JSON.stringify(progressText), '可见 =', live);

    const shot = await window.webContents.capturePage();
    await writeFile(path.join(qaArtifactDir(), 'qa-screenplay-progress.png'), shot.toPNG());

    await clickByText(window, '取消');
    const cancelled = await waitFor(
      window,
      `Boolean([...document.querySelectorAll('.alert--warn')].find((el) => el.textContent.includes('已取消')))`,
      8000,
    );
    console.log('[qa] 取消后提示可见 =', cancelled);
    await delay(400);
    server.close();
    return;
  }

  const result = await convertScreenplay(episode.id, true);
  console.log(
    '[qa] 剧本稿',
    JSON.stringify(result.stats),
    result.promptVersion,
    `${result.elapsedMs}ms`,
    mode === 'fallback' ? '（服务无视 stream，走兜底）' : '（流式）',
  );

  const preparation = getSplitPreparation(episode.id, 30);
  console.log('[qa] 剧本统计', preparation.sourceStats);

  await window.webContents.reload();
  await delay(800);
  await openModulePage(window, 'script');
  await waitFor(window, `Boolean(document.querySelector('.segdur'))`, 8000);
  await clickByText(window, '剧本稿');
  await waitFor(window, `Boolean(document.querySelector('.editor__area--script'))`, 6000);
  await delay(600);

  server.close();
}

// ------------------------------------------------------------
// 定妆图生成自检：假 Grsai 服务（提交 → 轮询两次 → 成功 → 给图）
// ------------------------------------------------------------

let imageServerPort = 0;

function mockImageServer(): ReturnType<typeof createServer> {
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
  imageServerPort = address && typeof address === 'object' ? address.port : 0;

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

/** 生图细节草稿：真实模型调用边界、preload/IPC、人工应用与保存。 */
export async function runPromptRegenQa(window: BrowserWindow): Promise<void> {
  const versionId = process.env['STARMIX_PROMPT_VERSION'] ?? '';
  if (!versionId) throw new Error('跑这个用例要设 STARMIX_PROMPT_VERSION 为一个造型 id');

  let received = '';
  let truncateNext = false;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/chat/completions') {
      let body = '';
      req.on('data', (chunk) => {
        body += String(chunk);
      });
      req.on('end', () => {
        received = body;
        res.writeHead(200, { 'content-type': 'application/json' });
        const request = JSON.parse(body) as { messages: Array<{ content: string }> };
        const context = JSON.parse(request.messages[1].content.split('【本次资产上下文 JSON】\n')[1]) as { evidence: Array<{ text: string }>; dimensions: Record<string, string> };
        const keys = Object.keys(context.dimensions);
        const result = { details: [
          { dimension: keys[0], description: context.evidence[0].text, evidenceIds: ['description'] },
          { dimension: keys[1], description: '主体结构沿用已记录的描述，前侧轮廓与背侧对应，不移用其他角色特征。', evidenceIds: ['description'] },
          { dimension: keys[4], description: '描述中明确的配色和材质在各视图一致，未明确的部位保留待确认。', evidenceIds: ['description'] },
        ], designs: [], unresolved: ['原文未明确的面部细节需人工确认'] };
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: truncateNext ? 'length' : 'stop' }] }));
        truncateNext = false;
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;

  const saved = saveProvider({
    kind: 'llm',
    name: '本地模拟文本',
    baseUrl: `http://127.0.0.1:${port}`,
    model: 'mock-text',
    apiKey: 'sk-mock',
  });
  // 按本次端口找服务：临时配置目录里可能还留着上一次跑出来的旧 provider，
  // 取第一个会打到已经关掉的端口上
  const providerId =
    saved.providers.find((item) => item.baseUrl.includes(`:${port}`))?.id ??
    saved.providers[saved.providers.length - 1]?.id ??
    '';
  setBinding({ task: 'asset-prompt', providerId, model: null, temperature: null });

  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT a.name, v.description FROM asset_versions v JOIN assets a ON a.id = v.asset_id WHERE v.id = ?`,
    )
    .get(versionId) as { name: string; description: string } | undefined;
  if (!row) throw new Error('这个造型不存在');

  const direct = await regenerateAssetPrompt(versionId);
  console.log('[qa] 重写结果', direct);

  const carriedName = received.includes(row.name);
  const carriedDesc = received.includes(row.description.slice(0, 12));
  console.log('[qa] 发给模型带上了资产名 =', carriedName, '带上了描述 =', carriedDesc);

  const viaUi = (await window.webContents.executeJavaScript(
    `window.starmix.regenerateAssetPrompt(${JSON.stringify(versionId)})`,
  )) as string;
  console.log('[qa] 界面拿到', viaUi);

  const problems: string[] = [];
  if (direct !== viaUi) problems.push('主进程与界面结果不一致');
  if ((JSON.parse(received) as { max_tokens?: number }).max_tokens !== 8192) problems.push('未采用资产细节默认输出额度');
  if (!carriedName) problems.push('发给模型的提示词里没有资产名');
  if (!carriedDesc) problems.push('发给模型的提示词里没有资产描述');
  if (/```/.test(direct)) problems.push('结果里还有 Markdown 围栏');
  if (!/[一-龥]/.test(direct) || !direct.includes('【已记录的资产细节】')) problems.push('没有返回中文视觉细节');
  if (/here is|thanks/i.test(direct)) problems.push('结果里还有客套话');
  if (!direct.includes('\n')) problems.push('详细中文提示词被压成单行');

  // 界面链路：先复现截断失败并调整服务额度，再展开草稿、应用与保存。
  if (!(await enterFirstProject(window))) throw new Error('首页没有可进入的项目');
  await waitFor(window, `Boolean(document.querySelector('.assetitem'))`, 8000);
  await window.webContents.executeJavaScript(
    `document.querySelector('.navitem[data-page="assets"]')?.click()`,
  );
  await waitFor(window, `Boolean(document.querySelector('.assetitem'))`, 8000);
  const picked = (await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.assetitem')];
    const target = items.find((el) => (el.querySelector('.assetitem__name')?.textContent || '').trim() === ${JSON.stringify(row.name)});
    if (!target) return false;
    target.click();
    return true;
  })()`)) as boolean;
  console.log('[qa] 在列表里选中资产 =', picked);
  // 详情面板默认收成图标列：先展开「造型与文字」，编辑框才在
  await window.webContents.executeJavaScript(`document.querySelector('.detailrail__btn')?.click()`);
  await waitFor(window, `Boolean(document.querySelector('.assetedit textarea'))`, 8000);

  const before = (await window.webContents.executeJavaScript(
    `document.querySelectorAll('.assetedit textarea')[1]?.value || ''`,
  )) as string;
  truncateNext = true;
  await window.webContents.executeJavaScript(`(() => {
    const btn = [...document.querySelectorAll('.formrow--act button')].find(b => /展开视觉细节/.test(b.textContent || ''));
    btn?.click();
  })()`);
  const truncatedShown = await waitFor(window, `document.body.innerText.includes('8192 tokens') && document.body.innerText.includes('长度上限截断')`, 20_000);
  const failedState = await window.webContents.executeJavaScript(`({ prompt: document.querySelectorAll('.assetedit textarea')[1]?.value, hasDraft: Boolean(document.querySelector('.dialog--asset-prompt')) })`) as { prompt: string; hasDraft: boolean };
  if (!truncatedShown || failedState.hasDraft || failedState.prompt !== before) throw new Error('截断时未显示实际额度，或错误覆盖了资产编辑');
  saveProvider({ id: providerId, kind: 'llm', name: '本地模拟文本', baseUrl: `http://127.0.0.1:${port}`, model: 'mock-text', params: { maxTokens: 12288 } });
  const clicked = (await window.webContents.executeJavaScript(`(() => {
    const btn = [...document.querySelectorAll('.formrow--act button')]
      .find((b) => /展开视觉细节|展开中/.test(b.textContent || ''));
    if (!btn) return false;
    btn.click();
    return true;
  })()`)) as boolean;
  console.log('[qa] 点到展开视觉细节按钮 =', clicked);
  const opened = await waitFor(window, `Boolean(document.querySelector('.dialog--asset-prompt'))`, 20_000);
  if (!opened) throw new Error('没有显示可核对的视觉细节草稿');
  await delay(300);
  await writeFile(path.join(qaArtifactDir(), 'qa-asset-prompt-drawer.png'), (await window.webContents.capturePage()).toPNG());
  if ((JSON.parse(received) as { max_tokens?: number }).max_tokens !== 12288) throw new Error('修改模型服务输出额度未生效');
  console.log('[qa] 截断错误显示实际额度、编辑未覆盖；服务最大输出调整后真实请求为12288 tokens');
  const unchanged = await window.webContents.executeJavaScript(`document.querySelectorAll('.assetedit textarea')[1]?.value === ${JSON.stringify(before)}`);
  if (!unchanged) throw new Error('未应用草稿就覆盖了编辑框');
  await window.webContents.executeJavaScript(`document.querySelector('.dialog--asset-prompt .btn--primary').click()`);
  const filled = await waitFor(
    window,
    `document.querySelectorAll('.assetedit textarea')[1]?.value !== ${JSON.stringify(before)}`,
    20_000,
  );
  const value = (await window.webContents.executeJavaScript(
    `document.querySelectorAll('.assetedit textarea')[1]?.value || ''`,
  )) as string;
  console.log('[qa] 界面里输入框的内容 =', value);
  if (!clicked) problems.push('界面上找不到「展开视觉细节」按钮');
  if (!filled || value !== direct) problems.push('应用草稿后提示词与主进程结果不一致');
  await window.webContents.executeJavaScript(`document.querySelector('.assetedit__foot .btn--primary').click()`);
  const savedPrompt = await waitFor(window, `!document.body.innerText.includes('有未保存的改动')`);
  const persisted = db.prepare('SELECT description,gen_prompt FROM asset_versions WHERE id=?').get(versionId) as { description: string; gen_prompt: string };
  if (!savedPrompt || persisted.gen_prompt !== direct || persisted.description !== row.description) problems.push('保存草稿未生效或错误修改了事实描述');
  console.log('[qa] 中文细节草稿、未应用不覆盖、人工应用、真实IPC保存与事实保留均通过');

  server.close();
  if (problems.length) throw new Error(`提示词重写不合格：${problems.join('；')}`);
  console.log('[qa] 提示词重写通过');
}

/**
 * 更新链路自检：真的走局域网线路——本机起服务、自己从自己这里检查更新。
 *
 * 三步都要过：
 * 1. 服务直连：latest.yml 能取到、Range 请求回 206（electron-updater 的差分下载靠它）；
 * 2. 界面链路：选线路 → 保存 → 检查，应当读到 9.9.9；
 * 3. 坏包拦截：安装包内容与声明的 sha512 故意不符，下载必须失败而不是装上去。
 * 必须在**打包后**的应用上跑（dev 模式 autoUpdater 不可用）。
 */
export async function runUpdateQa(window: BrowserWindow): Promise<void> {
  const dir = path.join(userDataRoot(), 'qa-release');
  const shotDir = path.join(process.cwd(), '.tmp', 'qa', 'update');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(shotDir, { recursive: true });

  // 好包：校验和正确，检查与下载都应当成功
  const good = Buffer.alloc(2 * 1024 * 1024, 0x42);
  writeFakeRelease(dir, '9.9.9', good, createHash('sha512').update(good).digest('base64'));

  const port = await freePort();
  saveUpdateSettings({
    mode: 'lan',
    autoDownload: false,
    lanRole: 'server',
    lanPort: port,
    lanDir: dir,
    lanOn: true,
    lanUrl: '',
    githubOwner: '',
    githubRepo: '',
  });
  const applied = await reloadUpdater();
  const lanUrl = applied.lan.urls[0] ?? `http://127.0.0.1:${port}/`;
  console.log(
    `[qa] 服务器启动 = ${applied.lan.running}，端口 ${applied.lan.port}，局域网地址 ${
      applied.lan.urls.join(' ') || '（无网卡）'
    }，自身源 = ${applied.sourceUrl}`,
  );

  // 1. 直连服务：回环地址证明服务活着，局域网 IP 证明「别的设备真能拿到」
  const viaLoop = await fetch(`http://127.0.0.1:${port}/latest.yml`);
  const loopText = await viaLoop.text();
  const viaLan = await fetch(`${lanUrl}latest.yml`);
  const lanText = await viaLan.text();
  const ranged = await fetch(`${lanUrl}fake-setup.exe`, { headers: { range: 'bytes=0-99' } });
  const rangedBytes = (await ranged.arrayBuffer()).byteLength;
  const denied = await fetch(`${lanUrl}../config.json`);
  console.log(
    '[qa] 可达性',
    JSON.stringify({
      loopback: viaLoop.status === 200 && loopText.includes('9.9.9'),
      lan: viaLan.status === 200 && lanText.includes('9.9.9'),
      ranged: ranged.status === 206 && rangedBytes === 100,
      traversalBlocked: denied.status === 404,
    }),
  );

  const snapshot = async (name: string): Promise<void> => {
    const image = await window.webContents.capturePage();
    await writeFile(path.join(shotDir, name), image.toPNG());
  };

  // 2. 界面：服务器面板
  await waitFor(window, `Boolean(document.querySelector('.settings__tabs'))`, 8000);
  await window.webContents.executeJavaScript(`(() => {
    const tab = [...document.querySelectorAll('.settings__tabs button')].find((el) => (el.textContent || '').trim() === '更新');
    if (!tab) return false;
    tab.click();
    return true;
  })()`);
  const panel = await waitFor(window, `Boolean(document.querySelector('.updatepanel'))`, 8000);
  await delay(300);
  await clickByText(window, '保存线路');
  const runningShown = await waitFor(window, `Boolean(document.querySelector('.lanstate--on'))`, 6000);
  const shownUrls = (await window.webContents.executeJavaScript(
    `[...document.querySelectorAll('.lanurl')].map((el) => el.textContent).join(' ')`,
  )) as string;
  console.log(`[qa] 服务器面板 = ${panel}，运行中 = ${runningShown}，界面地址 = ${shownUrls || '（无）'}`);
  await delay(250);
  await snapshot('update-1-server.png');

  // 3. 切到客户端：地址故意只填「IP:端口」，验证自动补协议
  await clickByText(window, '从服务器更新');
  await delay(250);
  const typed = lanUrl.replace(/^http:\/\//, '').replace(/\/$/, '');
  const filled = (await window.webContents.executeJavaScript(`(() => {
    const input = document.querySelector('.settings__pane .formrow input');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(typed)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)) as boolean;
  await delay(200);
  await clickByText(window, '测试连接');
  const testOk = await waitFor(window, `Boolean(document.querySelector('.testrow__result--ok'))`, 8000);
  const testText = (await window.webContents.executeJavaScript(
    `(document.querySelector('.testrow__result') || {}).textContent || ''`,
  )) as string;
  console.log(`[qa] 客户端测试 = ${filled && testOk}，结果「${testText}」`);
  await delay(200);
  await snapshot('update-2-client.png');

  // 不点保存，直接「检查更新」：面板上的改动应当先落盘，再按它去查。
  // 这是最容易出错的一步——不先保存就会拿旧配置去查，界面说运行中却报没启动。
  await clickByText(window, '检查更新');
  await delay(1200);
  const asClient = updateState();
  console.log(
    '[qa] 切客户端',
    JSON.stringify({
      running: asClient.lan.running,
      role: asClient.lan.role,
      url: asClient.lan.url,
      source: asClient.sourceUrl,
    }),
  );

  // 4. 连不上的地址要说清楚原因，而不是一句「检查失败」
  const closedPort = await freePort();
  const badTest = await testUpdateSource(`127.0.0.1:${closedPort}/`);
  console.log(`[qa] 错误地址提示 = ${!badTest.ok}，${badTest.message ?? ''}`);

  // 5. 切回服务器：服务要重新起来，自身源指向回环
  saveUpdateSettings({
    mode: 'lan',
    autoDownload: false,
    lanRole: 'server',
    lanPort: port,
    lanDir: dir,
    lanOn: true,
    lanUrl: '',
    githubOwner: '',
    githubRepo: '',
  });
  const restored = await reloadUpdater();
  console.log(`[qa] 切回服务器 = ${restored.lan.running}，自身源 = ${restored.sourceUrl}`);

  // 面板还停在客户端形态，切个标签再回来，让它重读配置
  await clickByText(window, '通用');
  await delay(250);
  await clickByText(window, '更新');
  await delay(400);
  // 更新卡片在下半页：滚到视野里，胶囊与状态才有截图证据
  await window.webContents.executeJavaScript(
    `document.querySelector('.updatepanel')?.scrollIntoView({ block: 'center' })`,
  );
  await delay(200);
  await clickByText(window, '检查更新');
  await delay(1000);
  const updateShot = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-update-capsule.png'), updateShot.toPNG());
  await delay(600);
  const phase = updateState().phase;
  console.log(`[qa] 检查更新 = ${phase}`);

  if (!isPackagedRuntime()) {
    // 开发模式没有 autoUpdater，只能验到界面与线路；下载与坏包在打包版自检里跑
    await snapshot('update-3-dev.png');
    return;
  }

  // 6. 打包版：先放一个校验和对不上的包，确认「装不上去」不会被当成成功
  const badPayload = Buffer.alloc(1024, 0x41);
  writeFakeRelease(dir, '9.9.7', badPayload, 'A'.repeat(86) + '==');
  await clickByText(window, '检查更新');
  const badSeen = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('9.9.7')))`,
    15_000,
  );
  await clickByText(window, '下载这一版');
  const failed = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('失败')))`,
    20_000,
  );
  console.log('[qa] 坏包被拦住 =', badSeen && failed);
  await snapshot('update-3-error.png');

  // 7. 好包：检查到新版 → 下载 → 缓存里有包 → 清空
  writeFakeRelease(dir, '9.9.9', good, createHash('sha512').update(good).digest('base64'));
  await clickByText(window, '检查更新');
  const available = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('9.9.9')))`,
    15_000,
  );
  console.log('[qa] 检查到新版 =', available);
  await snapshot('update-4-available.png');
  if (!available) return;

  await clickByText(window, '下载这一版');
  const readyOk = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('可以安装')))`,
    30_000,
  );
  const cached = updaterCache();
  console.log(`[qa] 下载完成 = ${readyOk}，缓存 = ${(cached.bytes / 1024 / 1024).toFixed(1)} MB`);
  await snapshot('update-5-ready.png');

  const cleared = clearUpdaterCache();
  console.log(`[qa] 清空缓存后 = ${cleared.bytes} 字节`);
}

/** 写一份假的发布：latest.yml + 安装包。sha512 由调用方给定，用来区分「好包」与「坏包」 */
function writeFakeRelease(dir: string, version: string, payload: Buffer, sha512: string): void {
  writeFileSync(path.join(dir, 'fake-setup.exe'), payload);
  writeFileSync(
    path.join(dir, 'latest.yml'),
    [
      `version: ${version}`,
      'files:',
      '  - url: fake-setup.exe',
      `    sha512: ${sha512}`,
      `    size: ${payload.length}`,
      'path: fake-setup.exe',
      `sha512: ${sha512}`,
      `releaseDate: ${new Date().toISOString()}`,
      '',
    ].join('\n'),
    'utf8',
  );
}

/** 拿一个空闲端口：先 listen(0) 拿到系统分配的，再关掉交给更新服务 */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address() as { port: number };
      probe.close(() => resolve(address.port));
    });
  });
}

// ------------------------------------------------------------
// 「画」自检：假 Grsai 视频服务（提交 → 轮询三次 → 成功 → 给一段 MP4）
// ------------------------------------------------------------

let videoServerPort = 0;

function mockVideoServer(options: { stallAtPoll?: number } = {}): ReturnType<typeof createServer> {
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

/** 准备页把写入选择留到生成之后；生成前先分析与确认剧情。 */
export async function runSplitWriteQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  if (!await waitFor(window, 'Boolean(document.querySelector(".view__actions"))', 8000)) return;
  await clickByText(window, '自动拆分');
  if (!await waitFor(window, 'Boolean(document.querySelector(".splitplan"))', 8000)) return;
  console.log('[qa] 准备页', await window.webContents.executeJavaScript(`JSON.stringify({ analyze: [...document.querySelectorAll('button')].some((button) => button.textContent.includes('分析剧情并生成镜头')), deferred: document.body.innerText.includes('生成后可逐段打开镜头核对'), immediateWrite: Boolean(document.querySelector('.writemode')) })`));
  await writeFile(path.join(qaArtifactDir(), 'qa-split-write.png'), (await window.webContents.capturePage()).toPNG());
  await clickByText(window, '取消');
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
 * 多套分镜自检（2026-11-06）：
 * 同一档存两套 → 分镜页出现切换条，切过去段落真的换了 → 画页看板跟着套走
 * → 删掉自检那套回到一套。造出来的数据在 finally 里清干净，不留在用户的库里。
 */
export async function runSplitSetsQa(window: BrowserWindow): Promise<void> {
  const db = getDatabase();
  const episode = db.prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    console.log('[qa] 库里没有剧集，跳过多套自检');
    return;
  }

  // 用默认档做：分镜页一打开就是这一档，界面断言才看得见切换条
  const before = getShotsBoard(episode.id, null);
  const target = before.durationTarget;
  const natural = before.segmentSets;
  console.log('[qa] 起始套数 =', natural.length, natural.map((item) => `${item.label}/${item.segmentCount} 段`).join(' · '));
  if (before.segments.length === 0) {
    console.log(`[qa] ${target} 秒档没有段落，跳过多套自检`);
    return;
  }

  // 套切换夹具也通过新规划生成，避免给无来源的旧镜头伪造“已核验”身份。
  const server = screenplayServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const config = saveProvider({ kind: 'llm', name: '本地模拟服务', baseUrl, model: 'mock-model', apiKey: 'sk-mock' });
  const providerId = config.providers.find((provider) => provider.baseUrl === baseUrl)!.id;
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });
  let created: ReturnType<typeof applySplit>;
  try {
    const draft = await qaSplitSegment({ episodeId: episode.id, seq: 1, text: '', durationTarget: target, carryIn: null, performanceMode: 'normal', dialogueMode: 'locked', combat: false, extraPrompt: null });
    created = applySplit({ episodeId: episode.id, durationTarget: target, mode: 'new', label: '自检第 2 套', snapshotId: draft.snapshotId, items: [{ ...draft }] });
  } finally { server.close(); }
  console.log('[qa] 新建套 =', created.setLabel, '· id =', created.setId, '· 段数 =', created.created);

  try {
    const after = getShotsBoard(episode.id, target);
    console.log(
      '[qa] 数据层：套数',
      after.segmentSets.length,
      '· 当前套',
      after.segmentSets.find((item) => item.id === after.activeSetId)?.label,
      '· 段数',
      after.segments.length,
      '· 首页标题',
      JSON.stringify(after.segments[0]?.title),
    );

    await window.webContents.reload();
    await delay(800);
    await openShotsPage(window);
    await waitFor(window, `Boolean(document.querySelector('.setchip'))`, 10_000);
    await delay(500);

    const chips = (await window.webContents.executeJavaScript(`(() => {
      const list = [...document.querySelectorAll('.setchip')];
      return JSON.stringify({
        count: list.length,
        names: list.map((el) => el.textContent.trim()),
        active: list.find((el) => el.classList.contains('setchip--active'))?.textContent.trim() ?? null,
        firstTitle: document.querySelector('.segitem__title')?.textContent ?? null,
        segments: document.querySelectorAll('.segitem').length,
      });
    })()`)) as string;
    console.log('[qa] 分镜页切换条 →', chips);

    // 切回第 1 套：段落标题应当不再是「自检 · …」
    const first = (await window.webContents.executeJavaScript(`(() => {
      const list = [...document.querySelectorAll('.setchip')];
      const target = list.find((el) => !el.textContent.includes('自检'));
      if (!target) return 'none';
      target.click();
      return target.textContent.trim();
    })()`)) as string;
    await delay(1200);
    const switched = (await window.webContents.executeJavaScript(`(() => ({
      active: document.querySelector('.setchip--active')?.textContent.trim() ?? null,
      firstTitle: document.querySelector('.segitem__title')?.textContent ?? null,
      segments: document.querySelectorAll('.segitem').length,
    }))()`)) as string;
    console.log('[qa] 切到', JSON.stringify(first), '后 →', JSON.stringify(switched));

    const shot = await window.webContents.capturePage();
    await writeFile(path.join(process.cwd(), '.tmp', 'qa', 'split-sets.png'), shot.toPNG()).catch(() => undefined);

    // 画页也要有同一条切换条：换成 canvas 视图截一张
    await window.webContents.executeJavaScript(`(() => { window.location.search = '?view=canvas'; return true; })()`);
    await waitFor(window, `Boolean(document.querySelector('.setbar'))`, 10_000);
    await delay(900);
    const canvasShot = await window.webContents.capturePage();
    await writeFile(path.join(process.cwd(), '.tmp', 'qa', 'canvas-sets.png'), canvasShot.toPNG()).catch(
      () => undefined,
    );
    const canvasBar = (await window.webContents.executeJavaScript(`(() => {
      const list = [...document.querySelectorAll('.setchip')];
      return JSON.stringify({
        count: list.length,
        names: list.map((el) => el.textContent.trim()),
        active: list.find((el) => el.classList.contains('setchip--active'))?.textContent.trim() ?? null,
        segments: document.querySelectorAll('.segitem').length,
      });
    })()`)) as string;
    console.log('[qa] 画页切换条 →', canvasBar);

    // 画页数据层：按套取看板，段数与分镜页一致
    const canvas = getCanvasBoard(episode.id, target, created.setId);
    console.log(
      '[qa] 画页看板：套数',
      canvas.segmentSets.length,
      '· 当前套',
      canvas.activeSetId === created.setId ? '自检第 2 套' : canvas.activeSetId,
      '· 段数',
      canvas.segments.length,
      '· 首段',
      JSON.stringify(canvas.segments[0]?.title),
    );

    // 片子跟着分镜走：老套有片，新复制出来的套一条都没有
    const oldVideos = natural[0]
      ? getCanvasBoard(episode.id, target, natural[0].id).segments.reduce((sum, s) => sum + s.outputs.length, 0)
      : 0;
    const newVideos = getCanvasBoard(episode.id, target, created.setId).segments.reduce(
      (sum, s) => sum + s.outputs.length,
      0,
    );
    console.log('[qa] 片子归属：老套', oldVideos, '条 · 新套', newVideos, '条');

    const ok =
      after.segmentSets.length === natural.length + 1 &&
      canvas.segments.length === created.created &&
      canvas.segments[0]?.title.startsWith('自检') &&
      newVideos === 0;
    console.log('[qa] 多套分镜自检', ok ? '通过' : '未通过');
  } finally {
    deleteSegmentSet(created.setId);
    const restored = getShotsBoard(episode.id, target);
    console.log(
      '[qa] 清理后：套数',
      restored.segmentSets.length,
      '· 当前套',
      restored.segmentSets.find((item) => item.id === restored.activeSetId)?.label ?? '无',
      '· 段数',
      restored.segments.length,
    );
  }
}

/**
 * 自检建的服务，跑完一律删掉。
 *
 * 这些服务的地址是随机端口，进程一退就再也连不上；留在配置里，
 * 用户下次点生成只会看到一句「连不上 …」（2026-11-06 真实踩过：
 * 用户配置里积了 5 条「本地模拟视频」，当前视频服务指着其中一条）。
 * 名字是自检专用的，不会误伤用户自己建的服务。
 */
const QA_PROVIDER_NAMES = ['本地模拟服务', '本地模拟视频', '本地模拟图片'];

export function dropQaProviders(): void {
  try {
    const config = getConfigView();
    const doomed = config.providers.filter((item) => QA_PROVIDER_NAMES.includes(item.name)).map((item) => item.id);
    if (doomed.length === 0) return;

    // 先把绑定解开：删了服务还留着指向它的绑定，等于给这个用途塞了条死路
    // 注意 getConfigView().bindings 是数组（带 task 字段），不是以任务名为键的对象
    for (const binding of config.bindings) {
      if (binding.providerId && doomed.includes(binding.providerId)) {
        setBinding({ task: binding.task, providerId: null, model: null, temperature: null });
      }
    }
    for (const id of doomed) deleteProvider(id);
    console.log('[qa] 清掉自检服务', doomed.length, '条');
  } catch (error) {
    console.log('[qa] 清自检服务失败', error instanceof Error ? error.message : String(error));
  }
}

/**
 * 画页自检：
 * - mode 'generate'：点生成 → 进度条截图 → 等片子出现 → 核对 jobs / outputs
 * - mode 'cancel'：假服务一直不出片 → 点取消 → 确认没有落库、任务标 cancelled
 */
async function waitForCanvasWindow(title: string, timeoutMs = 15_000): Promise<BrowserWindow | null> {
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

/**
 * 分镜铺入集级画布：清单结构 → 画布落地 → 重复打开不重复铺。
 * 挑库里段最多的一套分镜，只读，不改分镜数据。
 */
export async function runShotsCanvasQa(): Promise<void> {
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
  if (!set) {
    console.log('[qa] 库里还没有带套的分镜，跳过分镜铺画布自检');
    return;
  }
  const episode = getDatabase()
    .prepare('SELECT project_id AS projectId FROM episodes WHERE id = ?')
    .get(set.episodeId) as { projectId: string } | undefined;
  if (!episode) {
    console.log('[qa] 找不到这一集，跳过');
    return;
  }

  const seed = buildEpisodeCanvasSeed({
    episodeId: set.episodeId,
    durationTarget: set.durationTarget,
    setId: set.setId,
  });
  const keys = new Set(seed.assets.map((asset) => asset.key));
  const stray = seed.segments.flatMap((segment) => segment.assetKeys.filter((key) => !keys.has(key)));
  console.log('[qa] 分镜清单 =', JSON.stringify({
    segments: seed.segments.length,
    assets: seed.assets.length,
    missing: seed.missingAssetNames.length,
    emptyPrompts: seed.segments.filter((segment) => !segment.prompt.trim()).length,
    stray: stray.length,
    duplicated: keys.size !== seed.assets.length,
  }));
  if (seed.segments.length === 0) {
    console.log('[qa] 清单为空，跳过');
    return;
  }

  const expectedNodes = seed.segments.length + seed.assets.length;
  const snapshot = async (target: BrowserWindow): Promise<{
    nodes: Array<{ id: string; promptLength: number; promptHead: string }>;
    edges: string[];
  } | null> => target.webContents.executeJavaScript(`(() => {
    const state = window.__starmixCanvasQa?.state?.();
    if (!state) return null;
    return {
      nodes: state.nodes.map((node) => ({
        id: node.id,
        promptLength: typeof node.data?.prompt === 'string' ? node.data.prompt.length : -1,
        promptHead: typeof node.data?.prompt === 'string' ? node.data.prompt.slice(0, 40) : '',
      })),
      edges: state.edges.map((edge) => edge.id),
    };
  })()`);

  const open = (): void => openCreationCanvasWindow(episode.projectId, {
    episodeId: set.episodeId,
    setId: set.setId,
    durationTarget: set.durationTarget,
    name: seed.name,
  });

  open();
  const target = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!target) {
    console.log('[qa] 画布窗口未打开');
    return;
  }
  const landed = await waitFor(
    target,
    `(window.__starmixCanvasQa?.state?.().nodes.length ?? 0) >= ${expectedNodes}`,
    30_000,
  );
  await delay(1200);
  const first = await snapshot(target);

  const missingNodes = seed.segments.filter((segment) => !first?.nodes.some((node) => node.id === `stmt-seg-${segment.segmentId}`)).length;
  const promptMismatch = seed.segments.filter((segment) => {
    const node = first?.nodes.find((item) => item.id === `stmt-seg-${segment.segmentId}`);
    return !node || node.promptLength !== segment.prompt.length || node.promptHead !== segment.prompt.slice(0, 40);
  }).length;
  const edgeIds = new Set(first?.edges ?? []);
  const missingEdges = seed.segments.reduce(
    (total, segment) => total + segment.assetKeys.filter((key) => !edgeIds.has(`stmt-edge-${segment.segmentId}-${key}`)).length,
    0,
  );
  console.log('[qa] 画布落地 =', JSON.stringify({
    landed,
    nodes: first?.nodes.length ?? 0,
    expectedNodes,
    edges: first?.edges.length ?? 0,
    missingNodes,
    missingEdges,
    promptMismatch,
  }));

  await delay(2200);
  const saveState = (await target.webContents.executeJavaScript(`(() => {
    const s = window.__starmixCanvasQa.state();
    return { failure: s.autoSaveFailure ?? null, status: s.projectLoadStatus };
  })()`)) as { failure: unknown; status: string };
  console.log('[qa] 自动保存 =', JSON.stringify(saveState));
  assert.equal(saveState.failure, null, '铺入带 filePath 的分镜后自动保存不应失败');
  const shot = path.join(qaArtifactDir(), 'qa-shots-canvas.png');
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  console.log('[qa] 分镜铺入画布截图 →', shot);

  // 窗口开着同一份画布时再点一次：只发刷新消息，不重载窗口，也不重复铺
  open();
  await delay(2600);
  const refreshed = await snapshot(target);
  console.log('[qa] 同窗口再点一次 =', JSON.stringify({
    nodes: refreshed?.nodes.length ?? 0,
    expectedNodes,
    reloaded: !target || target.isDestroyed(),
  }));

  // 关掉再开：走已有的映射重新进同一份画布，清单不变时不该再长节点
  target.close();
  await delay(1200);
  open();
  const reopened = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!reopened) {
    console.log('[qa] 画布重开失败');
    return;
  }
  await waitFor(reopened, `document.querySelectorAll('.react-flow__node').length >= ${expectedNodes}`, 20_000);
  await delay(2200);
  const second = await snapshot(reopened);
  console.log('[qa] 重复打开后节点 =', JSON.stringify({
    nodes: second?.nodes.length ?? 0,
    expectedNodes,
    duplicated: (second?.nodes.length ?? 0) > expectedNodes,
  }));
  const reopenedSave = (await reopened.webContents.executeJavaScript(`(() => {
    const s = window.__starmixCanvasQa.state();
    return { failure: s.autoSaveFailure ?? null };
  })()`)) as { failure: unknown };
  assert.equal(reopenedSave.failure, null, '重开画布后自动保存仍不应失败');
  const reopenShot = path.join(qaArtifactDir(), 'qa-shots-canvas-reopen.png');
  await writeFile(reopenShot, (await reopened.webContents.capturePage()).toPNG());
  console.log('[qa] 重开截图 →', reopenShot);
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
    imageServerPort = address && typeof address === 'object' ? address.port : 0;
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
    videoServerPort = address && typeof address === 'object' ? address.port : 0;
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
  imageServerPort = address && typeof address === 'object' ? address.port : 0;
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

export async function runCanvasQa(window: BrowserWindow, mode: 'generate' | 'cancel' = 'generate'): Promise<void> {
  if (!(await openModulePage(window, 'canvas'))) return;
  // 上一次自检被强杀会留下同名服务；先清掉，免得下面按名字/旧 id 认错服务
  dropQaProviders();

  const server = mockVideoServer(mode === 'cancel' ? { stallAtPoll: 1 } : {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  videoServerPort = address && typeof address === 'object' ? address.port : 0;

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

/**
 * 真实链路自检：用配置里那个 ComfyUI 服务，真的生成一段。
 *
 * 为的是复现「ComfyUI 已经出片，Starmix 却停在 100% 不动」。
 * 只读 DOM 的进度，不碰业务代码，跑多久就记多久。
 *
 * 用法（要指到隔离配置，别动真实的那份）：
 *   STARMIX_DATA_DIR=<临时目录> STARMIX_QA=comfy-real npx electron .
 * 超时上限给足：15 秒的段在 4070 上约 3 分钟。
 */
export async function runComfyRealQa(window: BrowserWindow): Promise<void> {
  const shotDir = process.env['STARMIX_SHOT']
    ? path.dirname(path.resolve(process.env['STARMIX_SHOT']))
    : path.join(process.cwd(), '.tmp', 'qa');
  const shoot = async (name: string): Promise<void> => {
    mkdirSync(shotDir, { recursive: true });
    const image = await window.webContents.capturePage();
    await writeFileSync(path.join(shotDir, name), image.toPNG());
  };

  const ready = await waitFor(window, `Boolean(document.querySelector('.segitem'))`, 20_000);
  console.log('[qa] 画页就绪 =', ready);
  if (!ready) return;

  // 挑一个还没生成过的段：有片子的段不会有「生成这一段」按钮
  const picked = (await window.webContents.executeJavaScript(
    `(() => {
      const items = [...document.querySelectorAll('.segitem')];
      const fresh = items.find((el) => el.textContent.includes('未生成'));
      const target = fresh ?? items[0];
      if (!target) return '';
      target.click();
      return target.textContent.trim().slice(0, 30);
    })()`,
  )) as string;
  console.log('[qa] 选中的段 =', picked);
  await delay(600);

  const started = Date.now();
  const stamped = (): string => ((Date.now() - started) / 1000).toFixed(1).padStart(6);

  const probe = async (): Promise<{
    stage: string;
    progress: string;
    hasVideo: boolean;
    alert: string;
    button: string;
  }> =>
    JSON.parse(
      (await window.webContents.executeJavaScript(
        `JSON.stringify({
          stage: document.querySelector('.canvas__empty div')?.textContent ?? '',
          progress: document.querySelector('.canvas__gencap__meta')?.textContent ?? '',
          hasVideo: Boolean(document.querySelector('.canvas__video')),
          alert: document.querySelector('.alert')?.textContent ?? '',
          button: [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === '取消生成')?.textContent ?? '',
        })`,
      )) as string,
    ) as { stage: string; progress: string; hasVideo: boolean; alert: string; button: string };

  const clicked = (await window.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === '生成这一段');
      if (!btn) return false;
      btn.click();
      return true;
    })()`,
  )) as boolean;
  console.log(`[qa] ${stamped()}s 点了生成 =`, clicked);

  // 每 3 秒看一眼，直到出现视频或报错，最多 15 分钟
  let last = '';
  let finished = false;
  for (let i = 0; i < 300; i += 1) {
    await delay(3000);
    const now = await probe();
    const line = `${now.stage} | ${now.progress}`.trim();
    if (line !== last) {
      console.log(`[qa] ${stamped()}s ${line}`);
      last = line;
    }
    if (now.hasVideo) {
      console.log(`[qa] ${stamped()}s 视频上屏`);
      finished = true;
      break;
    }
    if (now.alert && !now.button) {
      console.log(`[qa] ${stamped()}s 报错：${now.alert}`);
      finished = true;
      break;
    }
  }

  await shoot('comfy-real.png');

  // 片子出来之后，「工作流」按钮要能把当时的快照叫出来
  const workflowBtn = (await window.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll('.canvas__take-actions button')].find(
        (el) => el.textContent.trim() === '工作流'
      );
      if (!btn) return 'none';
      btn.click();
      return 'clicked';
    })()`,
  )) as string;
  console.log(`[qa] ${stamped()}s 工作流按钮 =`, workflowBtn);

  if (workflowBtn === 'clicked') {
    await waitFor(window, `Boolean(document.querySelector('.wfsnap'))`, 8000);
    await delay(400);
    const snap = (await window.webContents.executeJavaScript(
      `JSON.stringify({
        title: document.querySelector('.dialog__title')?.textContent ?? '',
        rows: [...document.querySelectorAll('.wfsnap__row')].map((el) => el.textContent),
        files: [...document.querySelectorAll('.wfsnap__files li')].length,
        hasJson: Boolean(document.querySelector('.wfsnap__code')),
      })`,
    )) as string;
    console.log('[qa] 快照 =', snap);
    await shoot('comfy-real-workflow.png');
  }

  console.log(`[qa] 结束：${finished ? '有结果' : '等到超时'}，共 ${stamped()}s`);
}

/**
 * H3 分镜技能自检：把它切成当前技能，看同一段分镜拼出来的提示词变没变。
 *
 * 验的是一条链：技能能不能装、能不能切、切完生成走的是不是 H3 格式。
 * 拿库里已有的段落做样本，不动任何分镜数据——切技能只影响拼装那一步。
 */
export async function runH3SkillQa(window: BrowserWindow): Promise<void> {
  void window;
  const problems: string[] = [];
  const check = (ok: boolean, message: string): void => {
    if (ok) console.log(`[qa] ✓ ${message}`);
    else {
      problems.push(message);
      console.log(`[qa] ✗ ${message}`);
    }
  };

  // ── ① 技能被认出来，且加载期没有报错 ──
  const list = listSkills();
  const h3 = list.find((item) => item.id === 'shot-split-h3');
  check(Boolean(h3), `技能列表里有 H3 版（${h3?.label ?? '没找到'}）`);
  check((h3?.provides ?? []).includes('h3'), '声明了 h3 能力——生成时靠它选拼装器');
  check((h3?.issues ?? []).length === 0, `加载期没有报错（${(h3?.issues ?? []).join('；') || '无'}）`);
  check(h3?.task === 'shot-split', '归在「分镜拆分」这个任务下，能和另外两套切换');

  // ── ② 拿一段真实分镜做样本 ──
  const row = getDatabase()
    .prepare(
      `SELECT s.id FROM segments s
         JOIN shots sh ON sh.segment_id = s.id
        GROUP BY s.id
        ORDER BY s.seq
        LIMIT 1`,
    )
    .get() as { id: string } | undefined;
  check(Boolean(row), '库里能找到一段有分镜的段落');

  if (row) {
    const before = activeSkillId('shot-split');
    // 原本有没有显式选过技能：没有的话，自检结束后要把这条也擦掉，
    // 不然用户配置里会多出一条「shot-split: shot-split」的测试痕迹
    const hadExplicit = 'shot-split' in loadConfig().skills.active;

    // 不能假设当前是哪套技能（用户可能正用着 H3 版），先显式切到中文版做对照。
    // 从这一步起就进 try：中途任何一步抛错都要把用户的技能切回去。
    try {
      activateSkill('shot-split', 'shot-split');
      const plain = previewSegmentPrompt(row.id);
      check(plain.includes('【镜头序列】'), '中文版技能拼的是中文镜头序列');

      activateSkill('shot-split', 'shot-split-h3');
      const text = previewSegmentPrompt(row.id);
      const fullReference = text.includes('subject_definitions:');
      if (fullReference) {
        check(text.includes('summary:\n[reference generation]'), '带上 H3 full-reference 的任务类型');
        check(text.includes('<Subject 1>'), '建立 Subject 与资产的对应关系');
        check(text.includes('<Picture 1>'), '建立 Picture 与参考图的对应关系');
        check(text.includes('retention_analysis:'), '带上参考对象保留分析');
        check(text.includes('detailed_description:'), '带上 H3 的详细描述字段');
      } else {
        check(text.includes('integrated_multimodal_description:'), '切过去后拼出 H3 的主体字段');
      }
      check(text.includes('overall_soundscape:'), '带上了整段音景');
      check(text.includes('non_diegetic_music:'), '带上了画外配乐');
      check(
        /\[Shot 1\][\s\S]*?\[Shot 2\] At \d{2}:\d{2}\.\d{3},/.test(text),
        '第二镜按 H3 写成 At MM:SS.mmm 的切镜',
      );
      check(!text.includes('【镜头序列】'), '不再出现中文模板');
      console.log(`[qa] H3 提示词（前 300 字）：${text.slice(0, 300)}`);
    } finally {
      // 自检不能把用户选的技能改掉
      if (hadExplicit) {
        activateSkill('shot-split', before);
      } else {
        const config = loadConfig();
        delete config.skills.active['shot-split'];
        writeConfig(config);
      }
    }

    const restored = activeSkillId('shot-split');
    check(restored === before, `结束后切回了原来的技能（${restored}）`);
  }

  if (problems.length) {
    throw new Error(`H3 分镜技能自检 ${problems.length} 项没过：${problems.join('；')}`);
  }
  console.log('[qa] H3 分镜技能自检通过');
}


/**
 * ComfyUI 后端自检：用假 ComfyUI 跑通全链路，不依赖真机。
 *
 * 验的是提交 → WebSocket 监听 → 等 history 出现记录 → 取产物 → 落盘，
 * 以及内置工作流的六处写入：提示词、时长、首帧图、画幅、加速开关、加速步数。
 * 其余参数一律照文件原样提交——这套工作流只允许改这六个位置。
 */
export async function runComfyQa(): Promise<void> {
  const problems: string[] = [];
  const check = (ok: boolean, message: string): void => {
    if (ok) console.log(`[qa] ✓ ${message}`);
    else {
      problems.push(message);
      console.log(`[qa] ✗ ${message}`);
    }
  };

  const fake = await startFakeComfy({
    historyDelayMs: 400,
    writeEmptyFirst: true,
    width: 768,
    height: 1360,
    durationSeconds: 5,
  });
  console.log('[qa] 假 ComfyUI 在', fake.base);

  // 首帧图：写一张 1×1 PNG 到隔离目录，上传时读它
  const firstFrame = path.join(userDataRoot(), 'qa-first-frame.png');
  writeFileSync(
    firstFrame,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AH+0g0AAAAASUVORK5CYII=',
      'base64',
    ),
  );

  try {
    // ── 工作流文件本身：注释与断开的尺寸预览不该还在 ──
    const stored = loadH3Workflow();
    const classes = Object.values(stored).map((node) => node.class_type);
    check(!classes.includes('MarkdownNote'), '文件里没有注释节点');
    check(
      !classes.includes('ImageScaleToTotalPixels') && !classes.includes('GetImageSize'),
      '文件里没有断开的尺寸预览节点',
    );
    const targets = resolveH3Targets(stored);
    const imageNode = stored[targets.image.nodeId];
    check(!('upload' in imageNode.inputs), 'LoadImage 没有前端专用 widget');
    check(
      targets.turboStepsOff?.value === 20,
      `加速关闭那一路是 20 步（实际 ${targets.turboStepsOff?.value}）`,
    );

    const ctx = {
      providerId: 'qa-comfy',
      providerName: '假 ComfyUI',
      baseUrl: fake.base,
      apiKey: '',
      model: 'fake',
      params: {
        temperature: null,
        maxTokens: null,
        timeoutMs: null,
        videoMaxSeconds: null,
        videoBackend: 'comfy' as const,
        comfySshHost: fake.base,
      },
      signal: new AbortController().signal,
    };

    // ── 全链路生成 ──
    const result = await comfyVideoBackend.generate(
      ctx,
      {
        prompt: '林深站在雨夜的仓库门口',
        durationSeconds: 6,
        aspectRatio: '16:9',
        resolution: '720P',
        referenceImages: [firstFrame],
      },
      () => {},
    );

    check(result.buffer.length > 0, `取回了产物（${result.buffer.length} 字节）`);
    check(result.ext === '.mp4', `扩展名是 .mp4（实际 ${result.ext}）`);
    check(result.taskId.startsWith('fake-prompt-'), `任务号是提交返回的 prompt_id（${result.taskId}）`);
    check(result.width === 768, `宽读出来了（${result.width}）`);
    check(result.height === 1360, `高读出来了（${result.height}）`);
    check(result.durationMs === 5000, `时长是 5000 毫秒（${result.durationMs}）`);
    check(fake.state.clientIds.length >= 1, '提交时带上了 client_id');
    check(fake.state.historyQueries >= 1, `history 被查了 ${fake.state.historyQueries} 次（说明等到了记录）`);

    const submitted = (fake.state.submitted?.prompt ?? {}) as Record<
      string,
      { class_type: string; inputs: Record<string, unknown> }
    >;

    // ── 六处写入 ──
    check(submitted[targets.prompt.nodeId]?.inputs.prompt === '林深站在雨夜的仓库门口', '提示词写进去了');
    check(submitted[targets.duration.nodeId]?.inputs.value === 6, `时长写成了 6 秒（实际 ${submitted[targets.duration.nodeId]?.inputs.value}）`);
    check(
      String(submitted[targets.image.nodeId]?.inputs.image).endsWith('qa-first-frame.png'),
      `首帧图写的是上传后的文件名（实际 ${String(submitted[targets.image.nodeId]?.inputs.image)}）`,
    );
    check(
      submitted[targets.aspect.nodeId]?.inputs.aspect_ratio === '16:9 (Widescreen)',
      `画幅写的是完整串（实际 ${String(submitted[targets.aspect.nodeId]?.inputs.aspect_ratio)}）`,
    );
    check(submitted[targets.turboMode.nodeId]?.inputs.value === false, '加速默认关');
    check(submitted[targets.turboSteps.nodeId]?.inputs.value === 8, `加速步数默认 8（实际 ${submitted[targets.turboSteps.nodeId]?.inputs.value}）`);

    // ── 连线没被压平：宽高与帧数仍指向上游 ──
    const i2v = submitted[targets.prompt.nodeId];
    check(Array.isArray(i2v?.inputs.width) && Array.isArray(i2v?.inputs.height), '宽高仍是连线');
    check(Array.isArray(i2v?.inputs.length), '帧数仍是连线（由时长换算）');

    // ── 其余参数照文件原样 ──
    const unetId = Object.entries(stored).find(([, node]) => node.class_type === 'UNETLoader')?.[0];
    const clipId = Object.entries(stored).find(([, node]) => node.class_type === 'CLIPLoader')?.[0];
    check(
      !!unetId && submitted[unetId]?.inputs.unet_name === stored[unetId].inputs.unet_name,
      '模型名没被动过',
    );
    check(
      !!clipId && submitted[clipId]?.inputs.clip_name === stored[clipId].inputs.clip_name,
      '文本编码器没被动过',
    );
    check(
      submitted[targets.aspect.nodeId]?.inputs.megapixels === 0.4,
      `分辨率档位仍是文件里的 0.4（实际 ${String(submitted[targets.aspect.nodeId]?.inputs.megapixels)}）`,
    );
    check(
      submitted[targets.turboStepsOff?.nodeId ?? '']?.inputs.value === 20,
      '加速关闭那一路仍是 20 步',
    );

    // ── 加速打开：写成 true，步数落在 on_true 那一路 ──
    const turboApi = loadH3Workflow();
    applyH3Values(turboApi, {
      prompt: '加速这一次',
      durationSeconds: 5,
      aspectRatio: '9:16 (Portrait)',
      image: 'qa-first-frame.png',
      turboMode: true,
      turboSteps: 12,
    });
    check(turboApi[targets.turboMode.nodeId]?.inputs.value === true, '加速开关能写成 true');
    check(turboApi[targets.turboSteps.nodeId]?.inputs.value === 12, '加速步数写成 12');
    check(
      turboApi[targets.turboStepsOff?.nodeId ?? '']?.inputs.value === 20,
      '加速打开时另一路仍是 20 步（没被一起改）',
    );

    // ── 缺首帧图：直接拦下，不提交 ──
    const before = fake.state.submitted;
    let blocked = '';
    try {
      await comfyVideoBackend.generate(
        ctx,
        {
          prompt: '没有首帧图',
          durationSeconds: 5,
          aspectRatio: '16:9',
          resolution: '720P',
          referenceImages: [],
        },
        () => {},
      );
    } catch (cause) {
      blocked = cause instanceof Error ? cause.message : String(cause);
    }
    check(blocked.includes('首帧图'), `缺图时报的是首帧图（实际「${blocked.slice(0, 40)}…」）`);
    check(fake.state.submitted === before, '缺图时没有提交新任务');

    // ── 连通性测试 ──
    const testResult = await comfyVideoBackend.test(ctx);
    check(testResult.ok, `测试连接成功：${testResult.message}`);
  } finally {
    await fake.stop();
    rmSync(firstFrame, { force: true });
  }

  if (problems.length) {
    throw new Error(`ComfyUI 自检 ${problems.length} 项没过：${problems.join('；')}`);
  }
  console.log('[qa] ComfyUI 全链路自检通过');
}

/**
 * 资产页「用户补充设定 + 参考图形象描述」自检。
 *
 * 两件事：确认两个输入口真的在界面上；在隔离库里跑一次读写往返。
 * 不调用模型——生成描述要花用户的钱，那一步留给手动。
 */
export async function runAssetBriefQa(window: BrowserWindow): Promise<void> {
  if (!(await enterFirstProject(window))) throw new Error('首页没有可进入的项目');
  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="assets"]')?.click()`);
  if (!(await waitFor(window, `Boolean(document.querySelector('.assetitem'))`, 10_000))) {
    throw new Error('资产列表没有加载出来');
  }

  const picked = (await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.assetitem')];
    const withImage = items.find((el) => /张候选图/.test(el.textContent || ''));
    if (!withImage) return null;
    withImage.click();
    return withImage.textContent.trim();
  })()`)) as string | null;
  if (!picked) throw new Error('没有带候选图的资产，形象描述无从验证');

  if (!(await waitFor(window, `Boolean(document.querySelector('.assetnote textarea'))`, 8000))) {
    throw new Error('资产详情里没有「用户补充设定」输入框');
  }
  if (!(await waitFor(window, `Boolean(document.querySelector('.assetbrief textarea'))`, 8000))) {
    throw new Error('候选图下面没有形象描述编辑块');
  }

  if (process.env['STARMIX_DATA_DIR']) {
    const round = (await window.webContents.executeJavaScript(`(async () => {
      const project = (await window.starmix.listProjects())[0];
      const assets = await window.starmix.listAssets(project.id);
      const target = assets.find((item) => item.imageCount > 0);
      const detail = await window.starmix.getAssetDetail(target.id);
      const image = detail.images[0];
      await window.starmix.saveAssetSettingNote(detail.id, '自检：缠在身上的确实是一条铁链');
      await window.starmix.saveAssetBrief(image.id, '自检：深色短打，袖口卷到小臂');
      const after = await window.starmix.getAssetDetail(detail.id);
      return { note: after.settingNote, brief: after.images.find((item) => item.id === image.id)?.brief ?? '' };
    })()`)) as { note: string; brief: string };
    if (!round.note.includes('铁链')) throw new Error('用户补充设定没有写回');
    if (!round.brief.includes('深色短打')) throw new Error('形象描述没有写回');
    console.log('[qa] 设定与形象描述的读写往返正常');
  }

  // 真实调用一次看图生成：默认关闭（要花 token），需要时设 STARMIX_QA_BRIEF_GEN=1。
  // 不设 STARMIX_DATA_DIR 时用真实配置里的服务，只写隔离库。
  if (process.env['STARMIX_QA_BRIEF_GEN'] === '1') {
    const generated = (await window.webContents.executeJavaScript(`(async () => {
      const project = (await window.starmix.listProjects())[0];
      const assets = await window.starmix.listAssets(project.id);
      const target = assets.find((item) => item.imageCount > 0);
      const detail = await window.starmix.getAssetDetail(target.id);
      const image = detail.images[0];
      const text = await window.starmix.generateAssetBrief(image.id);
      const after = await window.starmix.getAssetDetail(target.id);
      return { text, saved: after.images.find((item) => item.id === image.id)?.brief ?? '' };
    })()`)) as { text: string; saved: string };
    if (!generated.text) throw new Error('看图生成的描述为空');
    if (generated.saved !== generated.text) throw new Error('看图生成的描述没有写回数据库');
    console.log(`[qa] 看图生成成功：${generated.text}`);
  }

  // 描述块在候选图下面，滚到它再拍
  await window.webContents.executeJavaScript(`document.querySelector('.assetbrief')?.scrollIntoView({ block: 'center' })`);
  await delay(250);
  const shot = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-asset-brief.png'), shot.toPNG()).catch(() => undefined);
  console.log('[qa] 资产页设定与形象描述自检通过');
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

/**
 * 重置本机数据自检：只在隔离环境跑。
 *
 * 这是会删文件的动作，所以第一件事就是确认数据根与更新缓存都指到了临时目录：
 * 少一个都直接中止，宁可自检失败，也不碰真实数据。
 */
export async function runResetQa(window: BrowserWindow): Promise<void> {
  const needed = ['STARMIX_DATA_DIR', 'STARMIX_UPDATER_CACHE_DIR'];
  const missing = needed.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`重置自检必须在隔离环境运行，缺少：${missing.join('、')}`);
  }

  const projects = (await window.webContents.executeJavaScript('window.starmix.listProjects()')) as unknown[];
  if (!projects.length) throw new Error('隔离库里没有数据，重置前后无从对比');

  const existed = resetTargets().filter((item) => existsSync(item.path));
  if (!existed.length) throw new Error('清单里一项都不存在，重置没有意义');

  const report = await resetAppData();
  if (report.failed.length) {
    throw new Error(`重置有 ${report.failed.length} 项失败：${report.failed.map((item) => `${item.label}：${item.reason}`).join('；')}`);
  }

  // 素材目录是刻意重建的空目录，其余都不该再存在
  const leftover = resetTargets().filter((item) => item.path !== mediaRoot() && existsSync(item.path));
  if (leftover.length) throw new Error(`重置后仍有残留：${leftover.map((item) => item.label).join('、')}`);

  console.log(`[qa] 重置完成：清除 ${report.removed.length} 项，数据库、配置、密钥都不在了`);
}

/** 重置后重启的检查：库要按迁移重新建出来，且是空的 */
export async function runResetCheckQa(window: BrowserWindow): Promise<void> {
  const projects = (await window.webContents.executeJavaScript('window.starmix.listProjects()')) as unknown[];
  if (projects.length) throw new Error(`重置后重启仍有 ${projects.length} 个项目`);
  const config = (await window.webContents.executeJavaScript('window.starmix.getConfig()')) as { providers?: unknown[] };
  if ((config.providers ?? []).length) throw new Error('重置后仍残留模型服务配置');
  console.log('[qa] 重启后是全新状态：0 个项目、0 个模型服务');
}

/**
 * 复现「重置 → 自动重启 → 白屏」。
 *
 * 第一次启动走真实 IPC（会 relaunch + 退出），第二次启动检查渲染层到底哪一步断了：
 * preload 有没有挂上 window.starmix、#root 里有没有内容、控制台报了什么都写进日志。
 */
export async function runResetLiveQa(window: BrowserWindow): Promise<void> {
  const marker = path.join(os.tmpdir(), 'starmix-reset-live.marker');
  const log = path.join(qaArtifactDir(), 'reset-live.log');

  if (!existsSync(marker)) {
    writeFileSync(marker, 'first');
    await window.webContents.executeJavaScript(`window.starmix.resetAppData('重置')`);
    // 主进程会 relaunch 并退出；这里等它把进程换掉
    await delay(6000);
    return;
  }

  rmSync(marker, { force: true });
  const lines: string[] = [];
  lines.push('第二次启动：检查渲染层');
  await delay(2500);

  const probe = (await window.webContents.executeJavaScript(`(() => {
    const root = document.getElementById('root');
    return {
      hasBridge: typeof window.starmix === "object",
      bridgeKeys: window.starmix ? Object.keys(window.starmix).length : 0,
      hasRoot: Boolean(root),
      rootHtml: root ? root.innerHTML.length : -1,
      bodyText: (document.body.innerText || '').slice(0, 120),
      url: location.href,
      scripts: [...document.querySelectorAll("script")].map((s) => s.src || "inline"),
    };
  })()`)) as Record<string, unknown>;
  lines.push(JSON.stringify(probe, null, 2));

  // 把渲染进程的控制台错误也抓一份：白屏时这里通常是空的，正好用来区分
  const errors = (await window.webContents.executeJavaScript(`(window.__qaErrors || []).slice(0, 10)`)) as unknown[];
  lines.push(`捕获到的错误：${JSON.stringify(errors)}`);

  writeFileSync(log, lines.join('\n'));
  console.log(`[qa] 重启后检查结果：${JSON.stringify(probe)}`);
}

/**
 * 双主题自检：点顶栏外观入口切深色 / 浅色 / 跟随系统，
 * 断言 prefers-color-scheme、按钮档位与配置落盘，并留下两套截图。
 */
export async function runThemeQa(window: BrowserWindow): Promise<void> {
  if (!(await waitFor(window, `Boolean(document.querySelector('.themebtn'))`, 8000))) {
    throw new Error('首页没有外观切换按钮');
  }

  const shotDir = process.env['STARMIX_SHOT']
    ? path.dirname(path.resolve(process.env['STARMIX_SHOT']))
    : qaArtifactDir();
  const shoot = async (name: string): Promise<void> => {
    mkdirSync(shotDir, { recursive: true });
    const image = await window.webContents.capturePage();
    writeFileSync(path.join(shotDir, name), image.toPNG());
  };

  const exec = async <T>(script: string): Promise<T> =>
    (await window.webContents.executeJavaScript(script)) as T;

  const read = () =>
    exec<{ dark: boolean; bg: string }>(`({
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      bg: getComputedStyle(document.body).backgroundColor,
    })`);

  /** 打开外观菜单，返回当前档位文字，再把菜单收回去 */
  const activeTheme = async (): Promise<string | null> => {
    const opened = await exec<boolean>(
      `(() => { const button = document.querySelector('.themebtn'); if (!button) return false; button.click(); return true; })()`,
    );
    if (!opened) return null;
    await delay(120);
    const label = await exec<string | null>(
      `document.querySelector('.thememenu__item--active span')?.textContent?.trim() ?? null`,
    );
    await exec(`document.querySelector('.themebtn')?.click()`);
    await delay(100);
    return label;
  };

  const pick = async (label: string): Promise<void> => {
    const opened = await exec<boolean>(
      `(() => { const button = document.querySelector('.themebtn'); if (!button) return false; button.click(); return true; })()`,
    );
    if (!opened) throw new Error('首页外观菜单打不开');
    await delay(120);
    const clicked = await exec<boolean>(`(() => {
      const item = [...document.querySelectorAll('.thememenu__item')].find(
        (el) => (el.textContent ?? '').trim().includes(${JSON.stringify(label)})
      );
      if (!item) return false;
      item.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`外观菜单里没有「${label}」`);
    await delay(700);
  };

  const initialTheme = await activeTheme();
  await pick('深色');
  const dark = await read();
  assert.equal(dark.dark, true, '切到深色后 prefers-color-scheme 没有变成 dark');
  assert.equal(await activeTheme(), '深色', '外观菜单没有标出深色档位');
  assert.equal(loadConfig().appearance.theme, 'dark', '深色没有落盘');
  await shoot('theme-dark.png');

  await pick('浅色');
  const light = await read();
  assert.equal(light.dark, false, '切到浅色后 prefers-color-scheme 没有变成 light');
  assert.equal(await activeTheme(), '浅色', '外观菜单没有标出浅色档位');
  assert.equal(loadConfig().appearance.theme, 'light', '浅色没有落盘');
  await shoot('theme-light.png');

  await pick('跟随系统');
  assert.equal(await activeTheme(), '跟随系统', '外观菜单没有标出跟随系统档位');
  assert.equal(loadConfig().appearance.theme, 'system', '跟随系统没有落盘');

  console.log(`[qa] 主题切换通过（初始 ${initialTheme}，深浅两套截图已保存）`);
}
