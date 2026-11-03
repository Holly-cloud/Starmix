// 开发期界面自检：由环境变量 STARMIX_QA 触发，生产不会执行。
// 作用是把「粘贴文本 → 解析 → 预览变更」这条真实链路跑一遍并截图，
// 以免只验证了静态布局、却漏掉 IPC 与落库前后的状态。
//
// 用法：STARMIX_QA=import STARMIX_SHOT=out.png npx electron .

import type { BrowserWindow } from 'electron';
import { app } from 'electron';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { getDatabase } from './db';
import { applyExtraction, extractAssets, mediaRoot } from './assets';
import { saveProvider, setBinding } from './config';
import { testProvider } from './providers';
import { listPrompts } from './prompts';
import { buildShotsMarkdown, applySplit } from './shots';
import { prepareSplit, splitSegment } from './split';
import { saveUpdateSettings } from './config';
import { reloadUpdater } from './updater';
import { userDataRoot } from './app-paths';
import { startSplitJob } from './splitjob';
import { previewSegmentPrompt } from './videogen';
import { convertScreenplay } from './screenplay';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { hostname } from 'node:os';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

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

export async function runImportQa(window: BrowserWindow, apply = false): Promise<void> {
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
  await delay(250);
  await clickByText(window, '预览变更');

  await waitFor(window, `Boolean(document.querySelector('.plan__list'))`);
  await delay(300);

  if (apply) {
    await clickByText(window, '确认导入');
    await waitFor(window, `Boolean(document.querySelector('.toast'))`, 6000);
    await delay(600);
  }
}

/** 剧本编辑自检：改一句话 → 保存 → 等待「已保存」→ 截图（验证下游标黄） */
export async function runScriptQa(window: BrowserWindow): Promise<void> {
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

/** 抽取落库自检：直接调 applyExtraction（跳过网络），再回首页重新进入资产页验证刷新 */
export async function runExtractQa(window: BrowserWindow): Promise<void> {
  const ready = await waitFor(window, `Boolean(document.querySelector('.assetlist'))`);
  if (!ready) return;

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) return;

  const result = applyExtraction(episode.id, EXTRACT_SAMPLE, 'asset-extract@qa');
  console.log('[qa] extraction', JSON.stringify(result));

  await clickByText(window, '← 首页');
  await waitFor(window, `Boolean(document.querySelector('.steps'))`);
  await delay(300);
  await clickByText(window, '角色 · 道具 · 场景');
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
  await clickByText(window, '测试连接');
  await waitFor(window, `Boolean(document.querySelector('.testresult'))`, 8000);
  await delay(500);

  server.close();
}

/** 提示词自检：进入提示词页 → 追加一行 → 保存 → 等提示 → 截图 */
export async function runPromptQa(window: BrowserWindow): Promise<void> {
  await waitFor(window, `Boolean(document.querySelector('.settings__tabs'))`, 8000);
  await clickByText(window, '提示词');

  const ready = await waitFor(window, `Boolean(document.querySelector('.promptedit__area'))`, 8000);
  if (!ready) return;
  await delay(300);

  const edited = await waitFor(
    window,
    `(() => {
      const area = document.querySelector('.promptedit__area');
      if (!area || !area.value) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, area.value + ' 自检追加的一行，用于验证在线编辑。');
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  if (!edited) return;

  await delay(250);
  await clickByText(window, '保存');
  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('已保存')))`,
    6000,
  );
  await delay(600);

  console.log('[qa] prompts', JSON.stringify(listPrompts().map((item) => ({
    id: item.id,
    version: item.version,
    source: item.source,
  }))));
}

/** 只切到指定标签页，用于截图核对布局 */
export async function runSettingsTabQa(window: BrowserWindow, label: string): Promise<void> {
  await waitFor(window, `Boolean(document.querySelector('.settings__tabs'))`, 8000);
  await clickByText(window, label);
  await delay(600);
}

/** 打开「添加服务」对话框，核对表单布局 */
export async function runSettingsAddQa(window: BrowserWindow): Promise<void> {
  await waitFor(window, `Boolean(document.querySelector('.settings__tabs'))`, 8000);
  await clickByText(window, '添加服务');
  await waitFor(window, `Boolean(document.querySelector('.dialog--wide'))`, 6000);
  await delay(400);
}

/** 分镜自检：改第一镜对白 → 保存 → 等提示（验证校验条与落库） */
export async function runShotsQa(window: BrowserWindow): Promise<void> {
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

/** 导出格式自检：直接生成 Markdown 到 data/qa-shots-export.md，不弹保存框 */
export async function runShotsExportQa(): Promise<void> {
  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) return;
  const { text, segmentCount } = buildShotsMarkdown(episode.id, 30);
  const out = path.join(process.cwd(), 'data', 'qa-shots-export.md');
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

  if (convertFirst) {
    const screenplay = await convertScreenplay(episode.id, true);
    console.log('[qa] 先转剧本', screenplay.stats.scenes, '场 ·', screenplay.stats.dialogueChars, '字台词');
  }

  const plan = prepareSplit(episode.id, 30, null);
  console.log(
    '[qa] 拆分计划',
    plan.source,
    plan.blocks.length,
    '段 · 推荐',
    plan.recommendedSegments,
    '· 台词',
    plan.screenplay?.dialogueChars ?? 0,
    '字',
  );
  const draft = await splitSegment({
    episodeId: episode.id,
    seq: 1,
    text: plan.blocks[0].text,
    durationTarget: 30,
    carryIn: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: false,
    extraPrompt: null,
  });
  console.log('[qa] 首段', draft.title, draft.shots.length, '镜', draft.totalMs, 'ms', 'problem =', draft.problem);

  const ready = await waitFor(window, `Boolean(document.querySelector('.view__actions'))`, 8000);
  if (!ready) {
    server.close();
    return;
  }

  await clickByText(window, '自动拆分');
  const opened = await waitFor(window, `Boolean(document.querySelector('.splitplan'))`, 8000);
  if (!opened) {
    server.close();
    return;
  }
  await delay(500);

  const snapshot = async (name: string): Promise<void> => {
    const image = await window.webContents.capturePage();
    await writeFile(path.join(process.cwd(), 'data', name), image.toPNG());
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
  await clickByText(window, '开始拆分');
  // 对话框应该立刻关掉：任务在后台跑，界面不再占着
  const closed = await waitFor(window, `!document.querySelector('.splitplan')`, 8000);
  console.log('[qa] 点开始后对话框关闭 →', closed ? '是' : '否');
  await delay(400);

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
    await clickByText(window, '覆盖');
    await waitFor(
      window,
      `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('已写入')))`,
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

    // 写入后再回任务页：这一份结果应标「已写入」，不该还是「查看结果」等着的状态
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
      `[...document.querySelectorAll('.taskcard')].some((el) => el.innerText.includes('已写入'))`,
      6000,
    );
    console.log('[qa] 写入后任务卡 →', JSON.stringify({ nav, marked }));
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

  const plan = prepareSplit(episode.id, 30, null);
  const { jobId } = startSplitJob({
    episodeId: episode.id,
    durationTarget: 30,
    count: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: false,
    extraPrompt: null,
  });
  console.log('[qa] 起任务', jobId, plan.blocks.length, '段');

  const shown = await waitFor(window, `Boolean(document.querySelector('.taskcard'))`, 8000);
  // 等第一段生成完，进度条不是一条空槽
  await delay(2300);
  const running = getDatabase()
    .prepare('SELECT status, progress FROM jobs WHERE id = ?')
    .get(jobId) as { status: string; progress: number };
  console.log('[qa] 列表可见 →', shown ? '是' : '否', '· 任务', JSON.stringify(running));
  const image = await window.webContents.capturePage();
  await writeFile(path.join(process.cwd(), 'data', 'qa-tasks-running.png'), image.toPNG());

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
  await writeFile(path.join(process.cwd(), 'data', 'qa-tasks-cancelled.png'), done.toPNG());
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

  const plan = prepareSplit(episode.id, 15, 1);
  const on = await splitSegment({
    episodeId: episode.id,
    seq: 1,
    text: plan.blocks[0].text,
    durationTarget: 15,
    carryIn: null,
    performanceMode: 'chibi',
    dialogueMode: 'adapt',
    combat: true,
    extraPrompt: '所有镜头都用固定机位，不要推拉',
  });
  const sent = prompts[prompts.length - 1] ?? '';

  const off = await splitSegment({
    episodeId: episode.id,
    seq: 1,
    text: plan.blocks[0].text,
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
    ['手写提示词只进有它的那次版本', on.promptVersion.includes('+custom@') && !off.promptVersion.includes('+custom@')],
  ];

  if (on.problem) throw new Error(`多模式自检：这一段有问题（${on.problem}）`);

  applySplit({
    episodeId: episode.id,
    durationTarget: 15,
    items: [
      {
        title: on.title,
        durationTarget: on.durationTarget,
        carryIn: on.carryIn,
        carryOut: on.carryOut,
        performanceMode: on.performanceMode,
        dialogueMode: on.dialogueMode,
        combat: on.combat,
        promptVersion: on.promptVersion,
        missing: on.missing,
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
    Boolean(row.prompt_version?.includes('shot-split@') && row.prompt_version?.includes('shot-split-modes@')),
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
  badAtShotCall?: number;
  /** 第 N 次分镜调用回一段写坏的 JSON：验证失败行不会把卡片撑破 */
  garbageAtShotCall?: number;
  /** 每次分镜调用慢一点回：任务页要截到「运行中」的样子 */
  shotDelayMs?: number;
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
      const isAdapt = body.includes('小说改编编剧');
      const isSplit = body.includes('短剧分镜师');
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
      const content =
        shotCalls === options.garbageAtShotCall
          ? MOCK_GARBAGE_SHOT
          : mockShotPayload(
              target,
              shotCalls === options.badAtShotCall ? Math.max(1, shots - 3) : shots,
            );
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
    await writeFile(path.join(process.cwd(), 'data', 'qa-screenplay-progress.png'), shot.toPNG());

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

  const plan = prepareSplit(episode.id, 30, null);
  console.log('[qa] 拆分来源', plan.source, '推荐', plan.recommendedSegments, '实际', plan.segmentCount);

  await window.webContents.reload();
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

/** 点资产页的「✦ 生成」，截一张生成中，再等新图出现 */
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
  if (removed > 0) {
    await window.webContents.reload();
    console.log('[qa] 清掉失效参考图', removed, '条');
  }

  const ready = await waitFor(window, `Boolean(document.querySelector('.thumb--gen'))`, 8000);
  const before = (await window.webContents.executeJavaScript(
    `document.querySelectorAll('.images img').length`,
  )) as number;
  console.log('[qa] 生成前图片数', before, '按钮就绪 =', ready);
  if (!ready) {
    server.close();
    return;
  }

  await window.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('.thumb--gen');
    if (el) el.click();
    return Boolean(el);
  })()`);

  const running = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.thumb--gen')].find((el) => (el.textContent || '').includes('生成中')))`,
    5000,
  );
  await delay(400);
  const shot = await window.webContents.capturePage();
  await writeFile(path.join(process.cwd(), 'data', 'qa-imagegen-running.png'), shot.toPNG());
  console.log('[qa] 生成中状态可见 =', running);

  const finished = await waitFor(
    window,
    `document.querySelectorAll('.images img').length > ${before}`,
    30_000,
  );
  console.log('[qa] 新图已出现 =', finished);
  // 等提示条自己消失再截图，别糊在缩略图上
  await delay(4300);

  // 素材库是功能页：侧栏应该已经自动收起
  const railClosed = (await window.webContents.executeJavaScript(
    `Boolean(document.querySelector('.app--rail-closed'))`,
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
  await writeFile(path.join(process.cwd(), 'data', 'qa-lightbox.png'), bigShot.toPNG());

  await window.webContents.executeJavaScript(
    `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`,
  );
  const escaped = await waitFor(window, `!document.querySelector('.lightbox')`, 4000);
  console.log('[qa] Esc 关闭大图 =', escaped);

  server.close();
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
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // 坏包：内容与声明的 sha512 故意不符，用来验证「装不上去」
  const BAD_SHA = 'A'.repeat(86) + '==';
  const badPayload = Buffer.alloc(1024, 0x41);
  writeFakeRelease(dir, '9.9.9', badPayload, BAD_SHA);

  const port = await freePort();
  saveUpdateSettings({
    mode: 'lan',
    autoDownload: false,
    lanHost: '',
    lanPort: port,
    lanDir: dir,
    githubOwner: '',
    githubRepo: '',
  });
  const applied = await reloadUpdater();
  console.log(`[qa] 局域网服务 = ${applied.lan.running}，端口 ${applied.lan.port}，地址 ${applied.lan.urls.join(' ') || '（无）'}`);

  // 直连服务：不必等界面，先把「文件发得出去」这件事钉死
  const yml = await fetch(`http://127.0.0.1:${port}/latest.yml`);
  const ymlText = await yml.text();
  const ranged = await fetch(`http://127.0.0.1:${port}/fake-setup.exe`, { headers: { range: 'bytes=0-99' } });
  const rangedBytes = (await ranged.arrayBuffer()).byteLength;
  const denied = await fetch(`http://127.0.0.1:${port}/../config.json`);
  console.log(
    `[qa] 服务直连 = ${yml.status === 200 && ymlText.includes('9.9.9')}，Range 206 = ${
      ranged.status === 206 && rangedBytes === 100
    }，越界拒绝 = ${denied.status === 404}`,
  );

  const snapshot = async (name: string): Promise<void> => {
    const image = await window.webContents.capturePage();
    await writeFile(path.join(process.cwd(), 'data', name), image.toPNG());
  };

  // 必须先等标签栏出现：did-finish-load 时 React 还没挂载，直接点会点空
  const tabsReady = await waitFor(window, `Boolean(document.querySelector('.settings__tabs'))`, 8000);
  const opened = await window.webContents.executeJavaScript(`(() => {
    const tab = [...document.querySelectorAll('.settings__tabs button')].find((el) => (el.textContent || '').trim() === '更新');
    if (!tab) return 'no-tab';
    tab.click();
    return 'clicked';
  })()`);
  const panel = await waitFor(window, `Boolean(document.querySelector('.updatepanel'))`, 8000);
  console.log(`[qa] 标签栏就绪 = ${tabsReady}，点「更新」= ${opened}，面板出现 = ${panel}`);
  await delay(300);

  // 走一遍界面的「保存线路」：验证 IPC 回来的是更新状态、且服务由主进程拉起
  await clickByText(window, '保存线路');
  const savedToast = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.toast')].find((el) => (el.textContent || '').includes('局域网服务已启动')))`,
    8000,
  );
  const lanOn = await waitFor(window, `Boolean(document.querySelector('.lanstate--on'))`, 6000);
  const shotUrl = await window.webContents.executeJavaScript(
    `[...document.querySelectorAll('.lanstate__urls code')].map((el) => el.textContent).join(' ')`,
  );
  const versionShown = await window.webContents.executeJavaScript(
    `(document.querySelector('.settings__version') || {}).textContent || ''`,
  );
  console.log(
    `[qa] 界面保存 = ${savedToast}，服务运行中 = ${lanOn}，分享地址 = ${shotUrl || '（无）'}，版本仍显示 = ${String(
      versionShown,
    ).includes(app.getVersion())}`,
  );
  await snapshot('qa-update-pane.png');

  // 换成「校验和正确」的包再走一遍：下载应当成功、进入可安装，
  // 并在更新缓存里留下一份安装包——那是唯一会悄悄长到上百 MB 的残留。
  const good = Buffer.alloc(2 * 1024 * 1024, 0x42);
  writeFakeRelease(dir, '9.9.9', good, createHash('sha512').update(good).digest('base64'));

  await clickByText(window, '检查更新');
  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('9.9.9')))`,
    15_000,
  );
  await clickByText(window, '下载这一版');
  const readyOk = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('可以安装')))`,
    30_000,
  );
  const cached = JSON.parse(
    await window.webContents.executeJavaScript(`window.starmix.updateCache().then((c) => JSON.stringify(c))`),
  ) as { dir: string; bytes: number };
  console.log(`[qa] 好包可安装 = ${readyOk}，缓存占用 = ${(cached.bytes / 1024 / 1024).toFixed(1)} MB`);
  await snapshot('qa-update-ready.png');

  // 界面上的「清空」要真能把缓存清掉
  const cleared = JSON.parse(
    await window.webContents.executeJavaScript(`window.starmix.updateCacheClear().then((c) => JSON.stringify(c))`),
  ) as { dir: string; bytes: number };
  console.log(`[qa] 清空缓存后 = ${cleared.bytes} 字节`);

  // 换回坏包：最后一步要验证「校验不过就装不上去」
  writeFakeRelease(dir, '9.9.9', badPayload, BAD_SHA);
  await clickByText(window, '检查更新');
  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('9.9.9')))`,
    15_000,
  );

  // 换成「只当客户端」：填了服务器地址就应当停掉本机服务、地址指向对方。
  // 这里直接走主进程写配置再重挂面板——模拟键盘输入在自检里不稳定，
  // 真正要验证的是「客户端模式下服务会停、界面显示对方地址」。
  saveUpdateSettings({
    mode: 'lan',
    autoDownload: false,
    lanHost: '10.1.2.3',
    lanPort: port,
    lanDir: dir,
    githubOwner: '',
    githubRepo: '',
  });
  const client = await reloadUpdater();
  await clickByText(window, '提示词');
  await delay(250);
  await clickByText(window, '更新');
  await delay(400);
  const asClient = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.lanstate')].find((el) => (el.textContent || '').includes('从 10.1.2.3 更新')))`,
    8000,
  );
  console.log(`[qa] 客户端模式 = ${asClient}，本机服务已停 = ${!client.lan.running}，host = ${client.lan.host}`);
  await snapshot('qa-update-client.png');

  // 复位成「本机当服务器」：后面的检查更新还要靠它
  saveUpdateSettings({
    mode: 'lan',
    autoDownload: false,
    lanHost: '',
    lanPort: port,
    lanDir: dir,
    githubOwner: '',
    githubRepo: '',
  });
  const restored = await reloadUpdater();
  console.log('[qa] 复位成服务器 =', restored.lan.running);

  // 填自己的机器名：必须按「本机当服务器」处理，而不是变成连自己的客户端。
  // 这是真机踩过的坑——用户把本机名填进「服务器地址」，服务被停掉，永远连不上。
  saveUpdateSettings({
    mode: 'lan',
    autoDownload: false,
    lanHost: hostname(),
    lanPort: port,
    lanDir: dir,
    githubOwner: '',
    githubRepo: '',
  });
  const asSelf = await reloadUpdater();
  console.log(
    `[qa] 填本机名 ${hostname()} = 服务启动 ${asSelf.lan.running}，存下来的 host = ${JSON.stringify(
      asSelf.lan.host,
    )}（应为空）`,
  );

  // 互联网线路：只验证「地址由仓库推导」与「没填就存不进去」，不发真实请求。
  // 放在打包判断之前，开发模式也能覆盖这段纯界面逻辑。
  await clickByText(window, '互联网（GitHub）');
  await delay(250);
  const preview = await window.webContents.executeJavaScript(
    `(document.querySelector('.settings__pane .formrow input[readonly]') || {}).value || ''`,
  );
  await clickByText(window, '保存线路');
  const guarded = await waitFor(
    window,
    // 只认红框（保存失败），别把常驻的黄色提示当成错误
    `Boolean([...document.querySelectorAll('.alert:not(.alert--warn)')].find((el) => (el.textContent || '').includes('仓库')))`,
    6000,
  );
  console.log(`[qa] GitHub 地址待填 = ${String(preview).includes('填好作者')}，空仓库被拦 = ${guarded}`);
  // 错误框在页面底部，截图前滚到它，否则证据里看不到
  await window.webContents.executeJavaScript(
    `(() => { const el = document.querySelector('.alert:not(.alert--warn)'); if (el) el.scrollIntoView({ block: 'center' }); return true; })()`,
  );
  await delay(250);
  await snapshot('qa-update-github.png');

  // 回到局域网，后面的检查更新仍按局域网线路跑
  await clickByText(window, '局域网');
  await delay(200);

  await clickByText(window, '检查更新');
  const available = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('9.9.9')))`,
    15_000,
  );
  console.log('[qa] 检查到新版 =', available);
  await delay(300);
  await snapshot('qa-update-available.png');

  // 开发模式没有 autoUpdater：没有「下载这一版」按钮，后面的下载校验跳过
  if (!available) return;

  // 下载：内容与校验和不符，应当报错而不是装坏包
  await clickByText(window, '下载这一版');
  const failed = await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.updatepanel__phase')].find((el) => (el.textContent || '').includes('失败')))`,
    20_000,
  );
  console.log('[qa] 坏包被拦住 =', failed);
  await delay(300);
  await snapshot('qa-update-error.png');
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

/**
 * 画页自检：
 * - mode 'generate'：点生成 → 进度条截图 → 等片子出现 → 核对 jobs / outputs
 * - mode 'cancel'：假服务一直不出片 → 点取消 → 确认没有落库、任务标 cancelled
 */
export async function runCanvasQa(window: BrowserWindow, mode: 'generate' | 'cancel' = 'generate'): Promise<void> {
  const server = mockVideoServer(mode === 'cancel' ? { stallAtPoll: 1 } : {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  videoServerPort = address && typeof address === 'object' ? address.port : 0;

  const before = getDatabase().prepare(`SELECT COUNT(*) AS n FROM outputs WHERE kind = 'video'`).get() as {
    n: number;
  };

  saveProvider({
    kind: 'video',
    name: '本地模拟视频',
    baseUrl: `http://127.0.0.1:${videoServerPort}`,
    model: 'wan-3.0',
    apiKey: 'sk-mock',
  });

  const ready = await waitFor(window, `Boolean(document.querySelector('.canvas__empty'))`, 10_000);
  console.log('[qa] 画页就绪 =', ready, '· 生成前视频条数', before.n);
  if (!ready) {
    server.close();
    return;
  }

  // 选第二段，避开已有产物
  await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.segitem')];
    if (items[1]) items[1].click();
    return items.length;
  })()`);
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

  await clickByText(window, '生成这一段');
  const moving = await waitFor(window, `Boolean(document.querySelector('.canvas__prog'))`, 8000);
  await delay(600);
  const shot = await window.webContents.capturePage();
  await writeFile(path.join(process.cwd(), 'data', 'qa-canvas-running.png'), shot.toPNG());
  console.log('[qa] 进度条可见 =', moving);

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
    server.close();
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
  await writeFile(path.join(process.cwd(), 'data', 'qa-tasks-video.png'), taskshot.toPNG());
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

  server.close();
}

/** 没配视频服务时的画页：验证「为什么不能生成」说得清楚 */
export async function runCanvasEmptyQa(window: BrowserWindow): Promise<void> {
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

/** 首页第 4 张卡（画）应当直接打开成片页 */
export async function runHomeCanvasQa(window: BrowserWindow): Promise<void> {
  const ready = await waitFor(window, `Boolean(document.querySelector('.steps'))`, 8000);
  if (!ready) return;
  await delay(300);
  const clicked = (await window.webContents.executeJavaScript(`(() => {
    const buttons = [...document.querySelectorAll('.step')];
    const target = buttons.find((el) => (el.textContent || '').trim().startsWith('画'));
    if (!target) return 'no-card';
    if (target.disabled) return 'disabled';
    target.click();
    return 'clicked';
  })()`)) as string;
  const opened = await waitFor(window, `Boolean(document.querySelector('.canvas__panel'))`, 6000);
  console.log('[qa] 首页第 4 张卡 →', clicked, '· 打开画页 =', opened);
  await delay(300);
}
