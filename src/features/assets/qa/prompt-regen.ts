// 「图」环界面自检：生图细节草稿的真实模型调用、人工应用与保存。
import { BrowserWindow } from 'electron';
import { createServer } from 'node:http';
import { getDatabase } from '../../../platform/core/db';
import { regenerateAssetPrompt } from '..';
import { saveProvider, setBinding } from '../../../platform/config/config';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, enterFirstProject } from '../../../qa/dom';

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
