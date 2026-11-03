// 「图」的定妆图生成：调图像服务出图，落到 asset_images，记一条 job。
//
// 目前只对接 Grsai 的异步协议（PPT 里配的 nano-banana 就是这家）：
//   POST {base}/v1/api/generate  { model, prompt, images, aspectRatio, imageSize, replyType:'async' }
//   GET  {base}/v1/api/result?id=...
// 换厂商时只需要替换下面两个请求函数，其余（任务、落库、主图、标黄）都不用动。

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AssetDetail, AssetType } from '../shared/contract';
import { getAssetDetail, mediaRoot } from './assets';
import { loadConfig } from './config';
import { getDatabase } from './db';
import { extOf, submitTask, waitForTask } from './grsai';
import type { GrsaiTarget } from './grsai';
import { sanitize } from './providers';
import { loadSecrets } from './secrets';

const POLL_INTERVAL = 2000;
const MAX_WAIT_MS = 5 * 60_000;

const STYLE = '写实电影剧照质感，自然光，细节清晰，画面干净；不要文字、水印、边框、拼贴、多余人物。';

function resolveImageTarget(): GrsaiTarget {
  const config = loadConfig();
  const provider = config.providers.find((item) => item.kind === 'image');
  if (!provider) {
    throw new Error('还没有图像服务。打开「设置 → 模型服务」添加一个类型为「图像」的服务');
  }
  const apiKey = loadSecrets()[provider.id] ?? '';
  if (!apiKey) throw new Error(`「${provider.name}」还没有填 API Key，去「设置 → 模型服务」补上`);
  return {
    providerId: provider.id,
    providerName: provider.name,
    baseUrl: provider.baseUrl.replace(/\/+$/, ''),
    apiKey,
    model: provider.model,
  };
}

/** 稳一点的做法：抽取时给的 gen_prompt 优先，没有才退回中文描述 */
function promptOf(type: AssetType, name: string, description: string, genPrompt: string | null): string {
  const body = (genPrompt ?? '').trim() || description.trim();
  if (type === 'character') return `角色定妆照：${name}。${body}。正面半身，中性表情，纯色背景。${STYLE}`;
  if (type === 'scene') return `场景概念图：${name}。${body}。无人物，交代空间与光线。${STYLE}`;
  return `道具特写：${name}。${body}。干净背景，材质清楚。${STYLE}`;
}

function ratioOf(type: AssetType): string {
  if (type === 'character') return '3:4';
  if (type === 'scene') return '16:9';
  return '1:1';
}

/** 生成图的扩展名从 content-type 推，别把 jpeg 写进 .png */
export async function generateAssetImage(versionId: string): Promise<AssetDetail> {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT v.id, v.asset_id, v.label, v.description, v.gen_prompt, v.content_hash,
              a.name, a.asset_type, a.project_id, a.origin_episode_id
         FROM asset_versions v JOIN assets a ON a.id = v.asset_id
        WHERE v.id = ?`,
    )
    .get(versionId) as
    | {
        id: string;
        asset_id: string;
        label: string;
        description: string;
        gen_prompt: string | null;
        content_hash: string;
        name: string;
        asset_type: AssetType;
        project_id: string;
        origin_episode_id: string | null;
      }
    | undefined;
  if (!row) throw new Error('这个造型不存在');

  const target = resolveImageTarget();
  const prompt = promptOf(row.asset_type, row.name, row.description, row.gen_prompt);
  const aspectRatio = ratioOf(row.asset_type);

  const jobId = `job_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key,
                       status, progress, input_json, created_at, started_at)
     VALUES (?, ?, ?, 'asset_version', ?, 'image_gen', ?, 'running', 5, ?, ?, ?)`,
  ).run(
    jobId,
    row.project_id,
    row.origin_episode_id,
    versionId,
    `${versionId}:image:${now}:${randomUUID().slice(0, 8)}`,
    JSON.stringify({ provider: target.providerName, model: target.model, prompt, aspectRatio }),
    now,
    now,
  );

  try {
    const taskId = await submitTask(target, {
      model: target.model,
      prompt,
      images: [],
      aspectRatio,
      imageSize: '1K',
      replyType: 'async',
    });
    const remoteUrl = await waitForTask(target, taskId, {
      noun: '图',
      intervalMs: POLL_INTERVAL,
      timeoutMs: MAX_WAIT_MS,
    });

    const response = await fetch(remoteUrl, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0) throw new Error('图片下载回来是空的');

    const dir = path.join(mediaRoot(), 'assets', row.asset_id);
    await mkdir(dir, { recursive: true });
    const fileName = `${randomUUID()}${extOf(response.headers.get('content-type'), '.png')}`;
    await writeFile(path.join(dir, fileName), buffer);
    const relative = path.join('assets', row.asset_id, fileName).split(path.sep).join('/');

    // 主图可能指向一个早就没了的文件（演示数据里就有）：那种不算数，
    // 顺手把它的主图标记摘掉，免得新图永远排在它后面。
    const primaries = db
      .prepare('SELECT id, file_path FROM asset_images WHERE asset_version_id = ? AND is_primary = 1')
      .all(versionId) as Array<{ id: string; file_path: string }>;
    let hasPrimary = false;
    for (const primary of primaries) {
      if (existsSync(path.join(mediaRoot(), primary.file_path))) hasPrimary = true;
      else db.prepare('UPDATE asset_images SET is_primary = 0 WHERE id = ?').run(primary.id);
    }

    db.prepare(
      `INSERT INTO asset_images (id, asset_version_id, role, file_path, source, is_primary,
                                 version_content_hash, job_id, created_at)
       VALUES (?, ?, ?, ?, 'generated', ?, ?, ?, ?)`,
    ).run(
      `img_${randomUUID()}`,
      versionId,
      row.asset_type === 'character' ? 'front' : row.asset_type === 'scene' ? 'scene' : 'other',
      relative,
      hasPrimary ? 0 : 1,
      row.content_hash,
      jobId,
      Date.now(),
    );

    db.prepare(
      `UPDATE jobs SET status = 'succeeded', progress = 100, output_json = ?, finished_at = ? WHERE id = ?`,
    ).run(JSON.stringify({ url: sanitize(remoteUrl, target.apiKey), file: relative }), Date.now(), jobId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.prepare(
      `UPDATE jobs SET status = 'failed', error_message = ?, finished_at = ? WHERE id = ?`,
    ).run(message.slice(0, 500), Date.now(), jobId);
    throw new Error(message);
  }

  const detail = getAssetDetail(row.asset_id);
  if (!detail) throw new Error('资产已不存在');
  return detail;
}
