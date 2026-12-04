// 「图」的定妆图生成：调图像服务出图，落到 asset_images，记一条 job。
//
// 目前只对接 Grsai 的异步协议（PPT 里配的 nano-banana 就是这家）：
//   POST {base}/v1/api/generate  { model, prompt, images, aspectRatio, imageSize, replyType:'async' }
//   GET  {base}/v1/api/result?id=...
// 换厂商时只需要替换下面两个请求函数，其余（任务、落库、主图、标黄）都不用动。

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AssetCatalogPort, AssetDetail, AssetImageMode, AssetImagePreview } from '../../contract';
import { loadConfig } from '../../../../platform/config/config';
import { loadSecrets } from '../../../../platform/config/secrets';
import { getDatabase } from '../../../../platform/core/db';
import { mediaRoot } from '../../../../platform/core/media-paths';
import { submitTask, waitForTask } from '../../../../platform/render/grsai';
import type { GrsaiTarget } from '../../../../platform/render/grsai';
import { assetImageAspectRatio, assetImageRole, buildAssetImagePrompt, buildSceneFourViewPrompt } from './image-prompt.mjs';
import { getProjectAssetStyle } from './style';
import { assetPromptContent } from './style-core.mjs';
import { ensureSceneFourView } from './scene-four-view';
import { splitFourView } from './four-view';

const POLL_INTERVAL = 2000;
const MAX_WAIT_MS = 5 * 60_000;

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

async function imageInput(catalog: AssetCatalogPort, versionId: string, requestedMode: AssetImageMode) {
  const facts = catalog.getVersionFacts(versionId);
  if (!facts) throw new Error('这个造型不存在');

  const style = getProjectAssetStyle(facts.projectId);
  if (!style.configured) throw new Error('请先在「项目全局风格」中确定画风，再预览生成');
  if (requestedMode === 'four-view' && facts.type !== 'scene') throw new Error('四视图只用于场景资产');

  const characterMode = requestedMode === 'portrait' ? 'portrait' : requestedMode === 'group' ? 'group' : 'sheet';
  const mode: AssetImageMode = requestedMode === 'four-view' ? 'four-view' : facts.type === 'character' ? characterMode : 'sheet';

  let prompt: string;
  if (mode === 'four-view') {
    const fourViewText = await ensureSceneFourView(catalog, versionId, facts, style);
    prompt = buildSceneFourViewPrompt({
      name: facts.name,
      description: facts.description,
      fourViewText,
      style: style.profile,
    });
  } else {
    prompt = buildAssetImagePrompt(facts.type, facts.name, facts.description, facts.genPrompt, mode, style.profile);
  }
  const aspectRatio = assetImageAspectRatio(facts.type, mode);
  const imageRole = assetImageRole(facts.type, mode);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ versionId, facts, styleHash: style.hash, mode, prompt, aspectRatio, imageRole }))
    .digest('hex');
  const preview: AssetImagePreview = {
    filteredStyleHints: assetPromptContent(facts.genPrompt).removed,
    versionId,
    mode,
    prompt,
    aspectRatio,
    imageRole,
    style,
    fingerprint,
  };
  return { facts, preview };
}

/** 只读预览，不创建任务，也不调用图像服务；四视图缺文本时会先展开一次并缓存。 */
export async function previewAssetImage(
  catalog: AssetCatalogPort,
  versionId: string,
  mode: AssetImageMode = 'sheet',
): Promise<AssetImagePreview> {
  return (await imageInput(catalog, versionId, mode)).preview;
}

async function requestImage(target: GrsaiTarget, prompt: string, aspectRatio: string, imageSize: string): Promise<string> {
  const taskId = await submitTask(target, {
    model: target.model,
    prompt,
    images: [],
    aspectRatio,
    imageSize,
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
  return `data:${response.headers.get('content-type')?.split(';')[0] || 'image/png'};base64,${buffer.toString('base64')}`;
}

function extOfDataUrl(dataUrl: string): string {
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/png';
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  return '.png';
}

async function writeImageFile(projectAssetId: string, dataUrl: string, name: string): Promise<string> {
  const dir = path.join(mediaRoot(), 'assets', projectAssetId);
  await mkdir(dir, { recursive: true });
  const fileName = `${name}${extOfDataUrl(dataUrl)}`;
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  await writeFile(path.join(dir, fileName), Buffer.from(base64, 'base64'));
  return path.join('assets', projectAssetId, fileName).split(path.sep).join('/');
}

/** 版式没画对时只补一句重试；尺寸或画幅无效说明模型没按参数出图，重试也白花钱。 */
function shouldRetryFourView(reason: string): boolean {
  return /分隔线|不均等/.test(reason);
}

/** 提交必须对应用户刚核对过的内容；请求开始后始终保存这份快照。 */
export async function generateAssetImage(
  catalog: AssetCatalogPort,
  versionId: string,
  mode: AssetImageMode,
  previewFingerprint: string,
): Promise<AssetDetail> {
  const { facts, preview } = await imageInput(catalog, versionId, mode);
  if (!previewFingerprint || previewFingerprint !== preview.fingerprint) {
    throw new Error('资产或全局风格已变化，请重新预览后生成');
  }
  const { prompt, aspectRatio, imageRole, style } = preview;
  const target = resolveImageTarget();
  const db = getDatabase();

  const jobId = `job_${randomUUID()}`;
  const now = Date.now();
  const imageSize = preview.mode === 'four-view' ? '2K' : '1K';
  db.prepare(
    `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key,
                       status, progress, input_json, created_at, started_at)
     VALUES (?, ?, ?, 'asset_version', ?, 'image_gen', ?, 'running', 5, ?, ?, ?)`,
  ).run(
    jobId,
    facts.projectId,
    facts.originEpisodeId,
    versionId,
    `${versionId}:image:${now}:${randomUUID().slice(0, 8)}`,
    JSON.stringify({
      provider: target.providerName,
      model: target.model,
      prompt,
      aspectRatio,
      imageRole,
      imageSize,
      mode: preview.mode,
      style: style.profile,
      styleHash: style.hash,
      previewFingerprint,
    }),
    now,
    now,
  );

  try {
    let dataUrl = await requestImage(target, prompt, aspectRatio, imageSize);
    let warning: string | undefined;

    if (preview.mode === 'four-view') {
      let split = splitFourView(dataUrl);
      if (!split.ok && shouldRetryFourView(split.reason)) {
        const retryPrompt = `${prompt}\n【版式重试】上一次没有画出标准 2×2：本次必须让 2 条白色分隔线分别位于画面正中的竖线与横线位置，贯穿整个画面，四格等大，不要外框或黑边。`;
        dataUrl = await requestImage(target, retryPrompt, aspectRatio, imageSize);
        split = splitFourView(dataUrl);
      }

      if (split.ok) {
        const views: Array<{ viewLabel: string; role: string; filePath: string }> = [];
        for (const part of split.parts) {
          const filePath = await writeImageFile(facts.assetId, part.dataUrl, `${randomUUID()}-${part.key}`);
          views.push({ viewLabel: part.key, role: imageRole, filePath });
        }
        // 整图也留着：切出来的四张是参考图，这张 2×2 是给人核对空间用的。
        const boardPath = await writeImageFile(facts.assetId, dataUrl, `${randomUUID()}-board`);
        views.push({ viewLabel: 'board', role: imageRole, filePath: boardPath });
        catalog.addGeneratedSceneViews({
          versionId,
          contentHash: facts.contentHash,
          styleHash: style.hash,
          jobId,
          views,
        });
      } else {
        const filePath = await writeImageFile(facts.assetId, dataUrl, `${randomUUID()}-grid`);
        catalog.addGeneratedSceneViews({
          versionId,
          contentHash: facts.contentHash,
          styleHash: style.hash,
          jobId,
          views: [{ viewLabel: 'grid', role: imageRole, filePath }],
          makePrimary: false,
        });
        warning = `四视图没有切分（${split.reason}），整张图已保留，可重新生成`;
      }
    } else {
      const filePath = await writeImageFile(facts.assetId, dataUrl, randomUUID());
      catalog.addGeneratedAssetImage({
        versionId,
        role: imageRole,
        filePath,
        contentHash: facts.contentHash,
        styleHash: style.hash,
        jobId,
      });
    }

    db.prepare(
      `UPDATE jobs SET status = 'succeeded', progress = 100, output_json = ?, finished_at = ? WHERE id = ?`,
    ).run(JSON.stringify({ file: true, mode: preview.mode }), Date.now(), jobId);

    const detail = catalog.getAssetDetail(facts.assetId, getProjectAssetStyle(facts.projectId).hash);
    if (!detail) throw new Error('资产已不存在');
    if (warning) detail.warning = warning;
    return detail;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.prepare(
      `UPDATE jobs SET status = 'failed', error_message = ?, finished_at = ? WHERE id = ?`,
    ).run(message.slice(0, 500), Date.now(), jobId);
    throw new Error(message);
  }
}
