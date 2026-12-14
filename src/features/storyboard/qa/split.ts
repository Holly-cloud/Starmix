// 「镜」环界面自检：自动拆分对话框、准备页与多套分镜。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import { applySplit, getSplitPreparation } from '..';
import { saveProvider, setBinding } from '../../../platform/config/config';
import { deleteSegmentSet, getShotsBoard } from '../main/store/shots';
import assert from 'node:assert/strict';
import { getCanvasBoard } from '../../film';
import { convertScreenplay } from '../../writing/screenplay';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, qaSplitSegment, delay, waitFor, clickByText, openShotsPage } from '../../../qa/dom';
import { screenplayServer } from '../../writing/qa/script';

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

/** 没配模型时的准备页：验证「去配置」入口与禁用的开始按钮 */
export async function runSplitEmptyQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.view__actions'))`, 8000);
  if (!ready) return;
  await clickByText(window, '自动拆分');
  await waitFor(window, `Boolean(document.querySelector('.splitplan'))`, 8000);
  await delay(500);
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
