// 界面自检：外壳与设置页（侧栏、主题、LLM 监控、任务页、服务管理）。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../platform/core/db';
import { startSplitJob } from '../../features/storyboard';
import { deleteProvider, getConfigView, loadConfig, saveProvider, setBinding } from '../../platform/config/config';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, prepareQaSnapshot, delay, waitFor, clickByText, openModulePage } from '../dom';
import { screenplayServer } from '../../features/writing/qa/script';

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
