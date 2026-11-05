// 资产生图提示词的手动重写。
//
// 定妆图用的是 `asset_versions.gen_prompt`：一句英文短语，图像模型直接吃。
// 这段以前只能人肉写——现在可以让模型按当前描述先写一版，人过目、改完再存。
//
// 刻意只返回文本：不落库、不出图。填进输入框是人决定的，
// 模型写得好不好由人判断，不该由程序替他按下保存。

import type { AssetType } from '../shared/contract';
import { getDatabase } from './db';
import { chatText } from './llm';
import { renderPrompt, skillForTask } from './skills';

const TYPE_LABEL: Record<AssetType, string> = {
  character: '角色',
  prop: '道具',
  scene: '场景',
};

/**
 * 按造型信息重写一版生图提示词。
 *
 * @returns 一行逗号分隔的英文短语；模型没给出可用内容时抛错。
 */
export async function regenerateAssetPrompt(versionId: string): Promise<string> {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT v.label, v.description, v.gen_prompt, a.name, a.asset_type
         FROM asset_versions v JOIN assets a ON a.id = v.asset_id
        WHERE v.id = ?`,
    )
    .get(versionId) as
    | {
        label: string;
        description: string;
        gen_prompt: string | null;
        name: string;
        asset_type: AssetType;
      }
    | undefined;
  if (!row) throw new Error('这个造型不存在');

  const skill = skillForTask('asset-prompt');
  const user = renderPrompt(skill.prompt, {
    name: row.name,
    type: TYPE_LABEL[row.asset_type] ?? row.asset_type,
    label: row.label.trim() || '默认造型',
    description: row.description.trim() || '（没有写描述，按名称推断合理的外观）',
    current: row.gen_prompt?.trim() || '（现在还没有提示词，从零写一版）',
  });

  const raw = await chatText({
    task: 'asset-prompt',
    system: skill.system,
    user,
    temperature: 0.7,
    maxTokens: 600,
  });

  const cleaned = tidyPrompt(raw);
  if (!cleaned) {
    throw new Error('模型这次没给出可用的提示词，再点一次「重新生成」试试');
  }
  return cleaned;
}

/**
 * 模型爱加前后说明、加引号、加编号，还爱写成好几行。
 * 这里收拾成一行逗号分隔的短语——那是图像模型能直接用的形式。
 */
export function tidyPrompt(raw: string): string {
  const body = raw
    .replace(/```[a-zA-Z]*\s*/g, '')
    .replace(/```/g, '')
    .split('\n')
    .map((line) => line.replace(/^[\s\-*·•]+/, '').replace(/^\d+[.、)]\s*/, '').trim())
    .filter((line) => line.length > 0)
    // 模型偶尔会补一句中文说明，或一句客套话：都不是提示词，丢掉
    .filter((line) => !/[一-龥]/.test(line))
    .filter((line) => !isSmallTalk(line))
    .map((line) => stripLeadIn(line))
    .filter((line) => line.length > 0);

  const parts: string[] = [];
  for (const line of body) {
    for (const piece of line.split(/[,，;；]/)) {
      const text = piece
        .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
        .replace(/\s+/g, ' ')
        .replace(/[.。]+$/, '')
        .trim();
      if (text && !parts.includes(text.toLowerCase())) parts.push(text);
    }
  }
  return parts.join(', ');
}

/** 客套话与引导语：这些行不是提示词 */
const SMALL_TALK = [
  'thanks',
  'thank you',
  'sure',
  'here is',
  "here's",
  'here are',
  'hope this helps',
  'let me know',
  'note:',
  'the prompt is',
  'this prompt',
  'i hope',
];

const SMALL_TALK_RE = new RegExp(
  `^(${SMALL_TALK.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
  'i',
);

function isSmallTalk(line: string): boolean {
  // 含逗号的多半是真短语（哪怕前面带引导语，stripLeadIn 会剥掉）
  if (line.includes(',')) return false;
  return SMALL_TALK_RE.test(line.trim());
}

/** 「Here is the prompt: young woman」这类引导语，冒号前面那句不要 */
function stripLeadIn(line: string): string {
  const at = line.indexOf(':');
  if (at <= 0) return line;
  const head = line.slice(0, at).trim();
  if (head.length > 40 || head.includes(',')) return line;
  return line.slice(at + 1).trim();
}
