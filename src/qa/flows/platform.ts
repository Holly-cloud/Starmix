// 界面自检：平台能力（配置、更新、重置、ComfyUI、H3 技能）。
import { BrowserWindow } from 'electron';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { getDatabase } from '../../platform/core/db';
import { applySplit } from '../../features/storyboard';
import { extractAssets } from '../../features/assets';
import { mediaRoot } from '../../platform/core/media-paths';
import { resetAppData, resetTargets } from '../../platform/core/reset';
import { loadConfig, saveProvider, setBinding, writeConfig, saveUpdateSettings } from '../../platform/config/config';
import { testProvider } from '../../platform/render/providers';
import { activateSkill, activeSkillId, listSkills } from '../../platform/render/skills';
import { previewSegmentPrompt } from '../../features/film';
import { clearUpdaterCache, reloadUpdater, testUpdateSource, updateState, updaterCache } from '../../platform/updater/updater';
import { isPackagedRuntime, userDataRoot } from '../../platform/core/app-paths';
import { startFakeComfy } from '../../platform/comfy/fake-comfy';
import { comfyVideoBackend } from '../../platform/comfy/videobackends-comfy';
import { applyH3Values, loadH3Workflow, resolveH3Targets } from '../../platform/comfy/h3-i2v';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, qaSplitSegment, delay, waitFor, clickByText } from '../dom';
import { screenplayServer } from '../../features/writing/qa/script';
import { freePort } from '../../features/film/qa/video';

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
