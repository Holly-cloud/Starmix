// H3 提示词转化的纯逻辑：模式判定、来源指纹、输出校验。
//
// 指纹用可读字符串而不是哈希：存进节点数据后，出问题时一眼能看出
// 「这份转化结果是按哪段原文、多少秒、几张参考图生成的」。

import { videoModelOf } from './models.mjs';

/**
 * 转化结果的来源指纹。任何一项变了，旧结果就不能再用。
 *
 * @param {{
 *   prompt: string;
 *   durationSeconds: number;
 *   resolution: string;
 *   aspectRatio: string;
 *   images: number;
 *   audios: number;
 *   firstFrame: boolean;
 *   lastFrame: boolean;
 * }} input
 */
export function h3SourceKey(input) {
  const images = Math.max(0, Number(input.images) || 0);
  const audios = Math.max(0, Number(input.audios) || 0);
  const frames = `${input.firstFrame ? 1 : 0}${input.lastFrame ? 1 : 0}`;
  return [
    `${Math.round(Number(input.durationSeconds) || 0)}s`,
    String(input.resolution ?? ''),
    String(input.aspectRatio ?? ''),
    `i${images}`,
    `a${audios}`,
    `f${frames}`,
    String(input.prompt ?? ''),
  ].join('|');
}

/** 这次该按哪套结构改写：首尾帧 → FL2VA，有参考图 → Ref2VA，纯文本 → T2VA */
export function h3ModeOf(input) {
  if (input.firstFrame && input.lastFrame) return 'FL2VA';
  if ((Number(input.images) || 0) > 0) return 'Ref2VA';
  return 'T2VA';
}

/** 这个模型名是不是走 H3 提示词转化 */
export function isH3PromptModel(modelName) {
  return videoModelOf(modelName)?.id === 'minimax-h3';
}

/**
 * 清洗模型输出：去掉代码块围栏、行首的「提示词：」、首尾空白。
 * @returns {string | null} 不像 H3 提示词时返回 null
 */
export function cleanH3Prompt(raw) {
  let text = String(raw ?? '').trim();
  const fence = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/.exec(text);
  if (fence) text = fence[1].trim();
  text = text.replace(/^提示词[:：]\s*/u, '').trim();
  if (!text) return null;
  text = restoreBaseFieldName(text);
  // 至少要有一套合法结构：基础三字段，或全参考六段
  const hasBase = text.includes('integrated_multimodal_description:');
  const hasRef = text.includes('subject_definitions:') && text.includes('detailed_description:');
  if (!hasBase && !hasRef) return null;
  return text;
}

/**
 * 基础结构里正文写着「[Shot 1] …」却没写字段名时，把标签补回去。
 *
 * 模型常把首个字段名当成示例格式吞掉——正文内容是对的，缺的只是那一行标签。
 * 这种情况下补一行标签比整份判废划算：内容已经可用，扔掉等于白花一次额度。
 */
function restoreBaseFieldName(text) {
  if (text.includes('integrated_multimodal_description:')) return text;
  if (!text.includes('overall_soundscape:')) return text;
  const body = text.slice(0, text.indexOf('overall_soundscape:')).trim();
  if (!body.startsWith('[Shot 1]')) return text;
  return `integrated_multimodal_description: ${body}\n\n${text.slice(text.indexOf('overall_soundscape:')).trim()}`;
}

/**
 * 解析转化输出：优先按 JSON 契约（prompt + references），
 * 模型不守契约但正文是合法 H3 提示词时也接受，只是拿不到逐图描述。
 *
 * @returns {{ prompt: string; references: Array<{ label: string; description: string }> } | null}
 */
export function parseH3TransformOutput(raw) {
  let text = String(raw ?? '').trim();
  const fence = /^```(?:json|text)?\s*\n([\s\S]*?)\n?```$/i.exec(text);
  if (fence) text = fence[1].trim();

  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      const data = JSON.parse(text.slice(first, last + 1));
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const references = [];
        for (const item of Array.isArray(data.references) ? data.references : []) {
          if (!item || typeof item !== 'object') continue;
          const label = String(item.label ?? '').replace(/[<>]/g, '').trim();
          const description = String(item.description ?? '').trim();
          if (label && description) references.push({ label, description });
        }
        const prompt = cleanH3Prompt(typeof data.prompt === 'string' ? data.prompt : '');
        if (prompt) return { prompt, references };
      }
    } catch {
      // 不是 JSON：落到下面按纯文本处理
    }
  }

  const prompt = cleanH3Prompt(text);
  return prompt ? { prompt, references: [] } : null;
}
