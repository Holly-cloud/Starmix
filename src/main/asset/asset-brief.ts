// 「看图写一句外形描述」：把参考图交给视觉模型，产出一句话，长期绑定在这张图上。
//
// 为什么需要它：视频提示词里原先抄的是剧本长描述（80–96 字，含动作与情节），
// 既和画面打架，又不是「这张图里长什么样」。长描述留给生图提示词，
// 视频侧只带这一句话——它是照着图写的，换图就该重写。

import * as electron from 'electron';
import { existsSync } from 'node:fs';
import { getDatabase } from '../core/db';
import { chatText, LlmOutputTruncatedError } from '../render/llm';
import { resolveLlm } from '../render/providers';
import { briefSubjectOf } from './assets';
import { BRIEF_MAX_CHARS, tidyBrief } from '../../shared/asset-brief.mjs';

/** 送进模型的图最长边；原图可能有 2–3 MB，base64 之后会把请求撑爆 */
const MAX_SIDE = 1024;

const TYPE_LABEL: Record<string, string> = { character: '角色', scene: '场景', prop: '道具' };

const SYSTEM = [
  '你是分镜美术助理。用户给你一张用于视频生成的参考图，你要写一句中文外形描述，供视频模型在生成时对齐画面。',
  '只写看得见的东西：主体是什么、外形与服饰或材质与颜色、关键辨识点、所处环境。',
  '不写动作与情节，不写镜头语言，不写情绪判断，不用「这张图」「画面中」这类指代，不加评价。',
  '角色写「外貌 + 衣着」，场景写「地点 + 光色 + 主要物件」，道具写「是什么 + 材质 + 外形」。',
  `一句话，不超过 ${BRIEF_MAX_CHARS} 个汉字。只输出这句话本身：不要引号、不要前缀、不要解释。`,
].join('\n');

interface ElectronImage {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  resize(options: { width?: number; height?: number; quality?: string }): ElectronImage;
  toJPEG(quality: number): Buffer;
}

/** 把参考图压成一张小 JPEG，再转 data URL。原图直接发会让请求体过大。 */
export function imageDataUrl(file: string): string {
  if (!existsSync(file)) throw new Error('这张参考图的文件不在了，先重新生成或上传一张');
  const nativeImage = (electron as unknown as { nativeImage?: { createFromPath(p: string): ElectronImage } })
    .nativeImage;
  if (!nativeImage) throw new Error('当前环境读不了图片，无法看图');
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new Error('这张参考图读不出来，格式可能不受支持');
  const { width, height } = image.getSize();
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const target =
    scale < 1
      ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' })
      : image;
  return `data:image/jpeg;base64,${target.toJPEG(82).toString('base64')}`;
}

export interface GeneratedBrief {
  brief: string;
  modelLabel: string;
}

/** 让模型看这张图，写一句外形描述并存回 asset_images；返回这句话 */
export async function generateImageBrief(imageId: string, signal?: AbortSignal): Promise<GeneratedBrief> {
  const subject = briefSubjectOf(imageId);
  const target = resolveLlm('asset-brief');
  const dataUrl = imageDataUrl(subject.file);

  const lines = [
    `资产：${subject.assetName}（${TYPE_LABEL[subject.assetType] ?? '素材'}）`,
    subject.versionDescription.trim() ? `剧本里对这个造型的描述：${subject.versionDescription.trim()}` : '',
    subject.settingNote.trim() ? `用户补充设定（以它为准判断这是什么）：${subject.settingNote.trim()}` : '',
    '请按上面的要求，为这张参考图写一句外形描述。',
  ].filter(Boolean);

  let raw: string;
  try {
    raw = await chatText(
      {
        task: 'asset-brief',
        system: SYSTEM,
        user: lines.join('\n'),
        images: [dataUrl],
        temperature: 0.2,
        // 看图任务要留出推理额度：实测 deepseek-flash 一次描述约 270 个 reasoning tokens，
        // 300 会把正文挤成半句。2000 足够，且单次成本仍很低。
        maxTokens: 2000,
        timeoutMs: 90_000,
      },
      { signal, monitor: { label: '参考图形象描述', detail: subject.assetName } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof LlmOutputTruncatedError) {
      // 额度被推理吃光时会走到这里；别让用户去改服务设置，改的其实是本次请求的额度
      throw new Error(
        `「${target.providerName}」这次把输出额度用在思考上了，描述没写完。稍后重试，或换一个更快的模型。原始错误：${message}`,
      );
    }
    // 只认「明确说不支持图片」的说法：早期版本用 image 泛匹配，
    // 会把「图片过大」这类无关错误也翻成「不支持看图」，指错方向。
    if (/does not support image|not support image|unsupported image|image (?:input )?is not supported|no vision support|vision .*not supported/i.test(message)) {
      throw new Error(
        `「${target.providerName}」这个模型不支持看图。到「设置 → 模型服务 → 用途绑定 → 参考图形象描述」换一个能看图的模型。原始错误：${message}`,
      );
    }
    throw error;
  }

  const brief = tidyBrief(raw);
  if (!brief) throw new Error('模型没有给出可用的描述，请重试或换一个模型');

  const modelLabel = `${target.providerName} · ${target.model}`;
  getDatabase()
    .prepare('UPDATE asset_images SET visual_brief = ?, visual_brief_model = ?, visual_brief_at = ? WHERE id = ?')
    .run(brief, modelLabel, Date.now(), imageId);

  return { brief, modelLabel };
}

/** 这张图的描述是哪个模型在什么时候写的；界面用来判断要不要重写 */
export function briefMetaOf(imageId: string): { modelLabel: string | null; at: number | null } {
  const row = getDatabase()
    .prepare('SELECT visual_brief_model, visual_brief_at FROM asset_images WHERE id = ?')
    .get(imageId) as { visual_brief_model: string | null; visual_brief_at: number | null } | undefined;
  return { modelLabel: row?.visual_brief_model ?? null, at: row?.visual_brief_at ?? null };
}
