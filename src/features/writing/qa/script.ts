// 「文」环界面自检：剧本编辑与小说转剧本（含假模型服务）。
import { BrowserWindow } from 'electron';
import { createServer } from 'node:http';
import { getDatabase } from '../../../platform/core/db';
import { getSplitPreparation } from '../../storyboard';
import { saveProvider, setBinding } from '../../../platform/config/config';
import { convertScreenplay } from '../screenplay';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, clickByText, openModulePage } from '../../../qa/dom';
import { mockShotPayload, wuxiPayload } from '../../storyboard/qa/shots';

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

export function screenplayServer(options: MockOptions = {}): ReturnType<typeof createServer> {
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
