// 把用户随手写的提示词改写成 MiniMax H3 官方结构的提示词。
//
// 走「用途绑定 → H3 提示词转化」选的语言模型，系统指令来自
// src/features/creation-canvas/skills/h3-prompt（按官方 h3-prompt-writing 收敛）。
//
// 这一次模型会直接看参考图：Ref2VA 要求写清「这张图里有什么」，
// 只给标签不给图，写出来的 subject_definitions 全是空话。
// 资产库里的图会把这次的逐图描述存回 asset_images.h3_brief，
// 下次再转化时作为参考文本交给模型——是参考，不是让人照抄的定稿。
//
// 结果存回节点数据，提交时优先用它——所以来源指纹（原文/时长/画幅/素材数）
// 必须一起存，任何一项变了旧结果就作废。

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chatText, LlmOutputTruncatedError } from '../../../platform/render/llm';
import { renderPrompt, skillForTask } from '../../../platform/render/skills';
import { normalizeVideoSettings, videoModelOf } from '../../../platform/video/models.mjs';
import {
  h3ModeOf,
  h3SourceKey,
  isH3PromptModel,
  parseH3TransformOutput,
} from '../../../platform/video/h3-prompt-state.mjs';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot } from '../../../platform/core/media-paths';
import { imageUploadDataUrl } from '../../../platform/core/image-upload';
import { h3BriefsOf, saveImageH3Brief } from '../../asset';
import { canvasOf, inputFiles, nodeFrom, readDocument, videoProvider } from './canvas';
import type { CanvasInputs } from './canvas';
import type { CreationCanvasDocument } from '../../../platform/contract';

const PROMPT_LIMIT = 8000;
const BRIEF_MIN_CHARS = 10;

type PictureRef = {
  /** <Picture N> 里的 N，从 1 开始 */
  label: string;
  file: string;
  imageId: string | null;
  kind: string;
  assetName: string | null;
};

function jsonOf(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** 本次要送进模型的图，按 H3 标签顺序排列 */
function pictureRefs(mode: string, inputs: CanvasInputs): Array<{ slot: string; ref: Omit<PictureRef, 'label'> }> {
  const absolute = (filePath: string): string => path.resolve(mediaRoot(), filePath);
  const toRef = (entry: CanvasInputs['upstream'][number]): Omit<PictureRef, 'label'> => ({
    file: absolute(entry.filePath),
    imageId: entry.kind === 'asset_image' ? entry.imageId ?? null : null,
    kind: entry.kind,
    assetName: null,
  });
  if (mode === 'FL2VA') {
    const first = inputs.upstream.find((entry) => entry.slot === 'first');
    const last = inputs.upstream.find((entry) => entry.slot === 'last');
    return [
      ...(first ? [{ slot: 'first', ref: toRef(first) }] : []),
      ...(last ? [{ slot: 'last', ref: toRef(last) }] : []),
    ];
  }
  return inputs.upstream.filter((entry) => entry.slot === 'image').map((entry) => ({ slot: 'image', ref: toRef(entry) }));
}

/** 资产图的名字，写进参考说明里，让模型知道这张图对应哪个角色/场景 */
function assetNamesOf(imageIds: string[]): Record<string, string> {
  const ids = imageIds.filter(Boolean);
  if (ids.length === 0) return {};
  const rows = getDatabase()
    .prepare(
      `SELECT i.id, a.name FROM asset_images i
       JOIN asset_versions v ON v.id = i.asset_version_id
       JOIN assets a ON a.id = v.asset_id
       WHERE i.id IN (${ids.map(() => '?').join(',')})`,
    )
    .all(...ids) as Array<{ id: string; name: string }>;
  const out: Record<string, string> = {};
  for (const row of rows) out[row.id] = row.name;
  return out;
}

/**
 * 参考素材说明：标签、来源、上次看图的描述。
 * 描述明确标注「仅供参考」——描述角度可能和这次不同，最终以模型看到的图为准。
 */
function referenceNote(pictures: PictureRef[], briefs: Record<string, string>): string {
  if (pictures.length === 0) return '没有参考图、参考视频或参考音频。';
  const lines = pictures.map((picture) => {
    const source = picture.assetName
      ? `来自资产「${picture.assetName}」`
      : picture.kind === 'image'
        ? '来自画布上的图片生成结果'
        : '本地导入的图片';
    const saved = picture.imageId ? briefs[picture.imageId] : '';
    return saved
      ? `<${picture.label}>：${source}。上次看图写下的描述（仅供参考，角度可能不同，以你这次看到的为准）：${saved}`
      : `<${picture.label}>：${source}。暂无历史描述，请直接看这张图。`;
  });
  return `${pictures.length} 张参考图，随消息一并附上，按下列顺序对应标签：\n${lines.join('\n')}\n没有参考视频，没有参考音频。`;
}

function isVisionUnsupported(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /does not support image|not support image|unsupported image|image (?:input )?is not supported|no vision support|vision .*not supported/i.test(
    message,
  );
}

export async function transformCreationCanvasPrompt(
  projectId: string,
  canvasId: string,
  nodeId: string,
  signal?: AbortSignal,
): Promise<CreationCanvasDocument> {
  const canvas = canvasOf(projectId);
  if (canvas.id !== canvasId) throw new Error('画布不存在');
  const node = nodeFrom(getDatabase(), canvasId, nodeId);
  if (node.kind !== 'video') throw new Error('只有视频生成节点能转化提示词');

  const data = jsonOf(node.data_json);
  const { provider } = videoProvider(typeof data.providerId === 'string' ? data.providerId : null);
  const backendId = provider.params.videoBackend ?? 'api';
  const modelName = (typeof data.model === 'string' ? data.model.trim() : '') || provider.model || '';
  if (backendId !== 'api' || !isH3PromptModel(modelName)) {
    throw new Error('只有 minimax-h3 的视频节点支持提示词转化');
  }

  const prompt = String(data.prompt ?? '').trim();
  if (!prompt) throw new Error('请先填写视频提示词');
  if (prompt.length > PROMPT_LIMIT) throw new Error(`提示词最多 ${PROMPT_LIMIT} 字`);

  const settings = videoModelOf(modelName)!;
  const normalized = normalizeVideoSettings(settings, {
    durationSeconds: data.durationSeconds ?? 5,
    resolution: data.resolution,
    aspectRatio: data.aspectRatio,
  });
  if (normalized.problems.length > 0) throw new Error(normalized.problems[0]);

  const inputs = inputFiles(canvasId, node);
  const mode = h3ModeOf({
    images: inputs.images.length,
    firstFrame: Boolean(inputs.firstFrame),
    lastFrame: Boolean(inputs.lastFrame),
  });
  const refs = pictureRefs(mode, inputs).map((entry, index) => ({
    ...entry.ref,
    label: `Picture ${index + 1}`,
  })) as PictureRef[];
  if (refs.length > settings.inputs.images) {
    throw new Error(`「${settings.label}」最多 ${settings.inputs.images} 张参考图，当前 ${refs.length} 张`);
  }

  const imageIds = refs.map((ref) => ref.imageId).filter((id): id is string => Boolean(id));
  const names = assetNamesOf(imageIds);
  const briefs = h3BriefsOf(imageIds);
  for (const ref of refs) if (ref.imageId && names[ref.imageId]) ref.assetName = names[ref.imageId];

  const references = referenceNote(refs, briefs);
  const skill = skillForTask('h3-prompt');
  const user = renderPrompt(skill.prompt, {
    duration: normalized.durationSeconds,
    mode,
    references,
    prompt,
  });

  // 图先缩到 1280 再 base64：9 张原图会把请求撑到几十兆
  const images = await Promise.all(refs.map(async (ref) => imageUploadDataUrl(ref.file, await readFile(ref.file))));

  const ask = async (withImages: string[]): Promise<string> =>
    chatText(
      {
        task: 'h3-prompt',
        system: skill.system,
        user,
        images: withImages,
        temperature: 0.3,
        // 全参考模式要写 350–500 词正文加五段结构，外加逐图描述；思考模型还会先花推理额度
        maxTokens: 6000,
        timeoutMs: 240_000,
      },
      { signal, monitor: { label: 'H3 提示词转化', detail: String(data.title ?? '视频生成') } },
    );

  let visionUsed = images.length > 0;
  let raw: string;
  try {
    raw = await ask(images);
  } catch (error) {
    if (error instanceof LlmOutputTruncatedError) {
      throw new Error('这次输出被截断了，转化没写完。稍后重试，或换一个更快的语言模型');
    }
    if (visionUsed && isVisionUnsupported(error)) {
      // 绑到了纯文本模型：退回只带文字（含历史描述），别让整次转化失败
      visionUsed = false;
      raw = await ask([]);
    } else {
      throw error;
    }
  }

  const parsed = parseH3TransformOutput(raw);
  if (!parsed) {
    throw new Error('模型没有按 H3 格式输出，请重试；连续失败就去「设置 → 模型服务 → 用途绑定」换一个语言模型');
  }

  // 资产图的逐图描述存回资产库，下次转化当作参考文本
  if (visionUsed) {
    const byLabel = new Map(parsed.references.map((item) => [item.label, item.description]));
    for (const ref of refs) {
      const description = byLabel.get(ref.label) ?? '';
      if (ref.imageId && description.length >= BRIEF_MIN_CHARS) {
        saveImageH3Brief(ref.imageId, description, `${provider.name} · ${provider.model}`);
      }
    }
  }

  const now = Date.now();
  const nextData = {
    ...data,
    h3Prompt: parsed.prompt,
    h3PromptFrom: h3SourceKey({
      prompt,
      durationSeconds: normalized.durationSeconds,
      resolution: normalized.resolution,
      aspectRatio: normalized.aspectRatio,
      images: inputs.images.length,
      audios: inputs.audios.length,
      firstFrame: Boolean(inputs.firstFrame),
      lastFrame: Boolean(inputs.lastFrame),
    }),
    h3PromptModel: settings.id,
    h3PromptVision: visionUsed,
    h3PromptAt: now,
  };
  getDatabase()
    .prepare('UPDATE creation_canvas_nodes SET data_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(nextData), now, node.id);
  getDatabase().prepare('UPDATE creation_canvases SET updated_at = ? WHERE id = ?').run(now, canvas.id);

  return readDocument(projectId);
}
