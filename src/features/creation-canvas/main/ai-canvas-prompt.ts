import { readFile } from 'node:fs/promises';
import type { AiCanvasPromptInput } from '../../../platform/contract';
import { imageUploadDataUrl } from '../../../platform/core/image-upload';
import { chatText, LlmOutputTruncatedError } from '../../../platform/render/llm';
import { renderPrompt, skillForTask } from '../../../platform/render/skills';
import { h3ModeOf, isH3PromptModel, parseH3TransformOutput } from '../../../platform/video/h3-prompt-state.mjs';
import { fileFromMediaUrl } from '../../../platform/core/media-paths';
import { normalizeVideoSettings, videoModelOf } from '../../../platform/video/models.mjs';
import { videoProvider } from './canvas';

const PROMPT_LIMIT = 8000;

function isVisionUnsupported(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /does not support image|not support image|unsupported image|image (?:input )?is not supported|no vision support|vision .*not supported/i.test(
    message,
  );
}

/**
 * 把画布视频节点的提示词改写成 MiniMax H3 官方结构。
 * 与旧画布的差别只有取素材的方式：这里从画布传进来的媒体地址还原文件，
 * 其余技能、语言模型绑定与解析逻辑保持一致。
 */
export async function transformAiCanvasPrompt(input: AiCanvasPromptInput): Promise<string> {
  const prompt = input.prompt.trim();
  if (!prompt) throw new Error('请先填写视频提示词');
  if (prompt.length > PROMPT_LIMIT) throw new Error(`提示词最多 ${PROMPT_LIMIT} 字`);

  const { provider } = videoProvider(input.providerId ?? null);
  const backendId = provider.params.videoBackend ?? 'api';
  const modelName = provider.model || '';
  if (backendId !== 'api' || !isH3PromptModel(modelName)) {
    throw new Error('只有 minimax-h3 的视频服务支持提示词转化');
  }

  const settings = videoModelOf(modelName)!;
  const normalized = normalizeVideoSettings(settings, {
    durationSeconds: input.durationSeconds ?? 5,
    resolution: input.resolution,
    aspectRatio: input.aspectRatio,
  });
  if (normalized.problems.length > 0) throw new Error(normalized.problems[0]);

  const refs = (input.references ?? []).map((reference, index) => {
    const file = fileFromMediaUrl(reference.url);
    if (!file) throw new Error(`参考素材不可用：${reference.url}`);
    return { ...reference, file, label: `Picture ${index + 1}` };
  });
  if (refs.length > settings.inputs.images) {
    throw new Error(`「${settings.label}」最多 ${settings.inputs.images} 张参考图，当前 ${refs.length} 张`);
  }

  const mode = h3ModeOf({
    images: refs.filter((reference) => reference.role === 'reference').length,
    firstFrame: refs.some((reference) => reference.role === 'first_frame'),
    lastFrame: refs.some((reference) => reference.role === 'last_frame'),
  });
  const references = refs.length
    ? `${refs.length} 张参考图，随消息一并附上，按下列顺序对应标签：\n${refs
        .map((reference) => `<${reference.label}>：来自画布连线的图片。请直接看这张图。`)
        .join('\n')}\n没有参考视频，没有参考音频。`
    : '没有参考图、参考视频或参考音频。';

  const skill = skillForTask('h3-prompt');
  const user = renderPrompt(skill.prompt, {
    duration: normalized.durationSeconds,
    mode,
    references,
    prompt,
  });
  const images = await Promise.all(
    refs.map(async (reference) => imageUploadDataUrl(reference.file, await readFile(reference.file))),
  );

  const ask = (withImages: string[]): Promise<string> =>
    chatText(
      {
        task: 'h3-prompt',
        system: skill.system,
        user,
        images: withImages,
        temperature: 0.3,
        maxTokens: 6000,
        timeoutMs: 240_000,
      },
      { monitor: { label: 'H3 提示词转化', detail: '画布视频节点' } },
    );

  let raw: string;
  try {
    raw = await ask(images);
  } catch (error) {
    if (error instanceof LlmOutputTruncatedError) {
      throw new Error('这次输出被截断了，转化没写完。稍后重试，或换一个更快的语言模型');
    }
    if (images.length > 0 && isVisionUnsupported(error)) {
      raw = await ask([]);
    } else {
      throw error;
    }
  }

  const parsed = parseH3TransformOutput(raw);
  if (!parsed) {
    throw new Error('模型没有按 H3 格式输出，请重试；连续失败就去「设置 → 模型服务 → 用途绑定」换一个语言模型');
  }
  return parsed.prompt;
}
