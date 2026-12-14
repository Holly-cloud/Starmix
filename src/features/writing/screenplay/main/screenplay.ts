// 「文」的剧本稿：小说 → 剧本（COCO-19/23/24，已批准 2026-11-02）。
//
// 三条不变量：
// 1. 原文不动。剧本稿是派生物，清理它不会伤害任何已导入的内容。
// 2. 转换时记下原文指纹；原文再改，剧本稿标「过期」，由人决定是否重转。
// 3. 分镜拆的是哪一份，就把哪一份的指纹写进 segments.source_script_hash；
//    比对口径见 screenplayHashOf()，与迁移 0002 的视图保持一致。

import type {
  ScreenplayConvertResult,
  ScreenplaySaveResult,
  ScreenplayStats,
  ScreenplayView,
} from '../../../../platform/contract';
import { hashText } from '../../../../../db/lib/hash.mjs';
import { parseScreenplay } from './screenplay-parse.mjs';
import { getDatabase } from '../../../../platform/core/db';
import { chatText } from '../../../../platform/render/llm';
import { renderPrompt, skillForTask } from '../../../../platform/render/skills';

const MAX_SCREENPLAY_CHARS = 200_000;
/** 一次转换的原文上限：再长模型容易写成半截，宁可让人先拆集 */
const MAX_SOURCE_CHARS = 8_000;

interface EpisodeRow {
  id: string;
  seq: number;
  title: string;
  script_text: string;
  script_hash: string | null;
  screenplay_text: string;
  screenplay_hash: string | null;
  screenplay_source_hash: string | null;
  screenplay_prompt_version: string | null;
  screenplay_updated_at: number | null;
}

function loadEpisode(episodeId: string): EpisodeRow {
  const row = getDatabase()
    .prepare(
      `SELECT id, seq, title, script_text, script_hash, screenplay_text, screenplay_hash,
              screenplay_source_hash, screenplay_prompt_version, screenplay_updated_at
         FROM episodes WHERE id = ?`,
    )
    .get(episodeId) as EpisodeRow | undefined;
  if (!row) throw new Error('这一集不存在');
  return row;
}

/** 这一集当前用于分镜的那份稿子的指纹：有剧本稿就是剧本稿 */
export function effectiveScriptHash(row: { screenplay_hash: string | null; script_hash: string | null }): string {
  return (row.screenplay_hash ?? '') || (row.script_hash ?? '');
}

function statsOf(text: string): ScreenplayStats {
  return parseScreenplay(text).stats;
}

export function getScreenplay(episodeId: string): ScreenplayView {
  const row = loadEpisode(episodeId);
  return {
    episodeId: row.id,
    text: row.screenplay_text,
    hash: row.screenplay_hash,
    promptVersion: row.screenplay_prompt_version,
    updatedAt: row.screenplay_updated_at,
    outdated: Boolean(row.screenplay_hash) && (row.screenplay_source_hash ?? '') !== (row.script_hash ?? ''),
    stats: statsOf(row.screenplay_text),
  };
}

export function saveScreenplay(episodeId: string, next: string): ScreenplaySaveResult {
  const row = loadEpisode(episodeId);
  const text = String(next ?? '').replace(/\r\n?/g, '\n');
  if (Array.from(text).length > MAX_SCREENPLAY_CHARS) throw new Error('剧本稿太长了');

  const trimmed = text.trim();
  const hash = trimmed ? hashText(trimmed) : null;
  const changed = hash !== row.screenplay_hash;

  getDatabase()
    .prepare('UPDATE episodes SET screenplay_text = ?, screenplay_hash = ?, screenplay_updated_at = ? WHERE id = ?')
    .run(trimmed, hash, Date.now(), episodeId);

  return { hash: hash ?? '', changed, stats: statsOf(trimmed) };
}

/** 模型常加开头一句话或整段包在代码块里，这里只取第一行场景头之后的内容 */
function cleanScreenplay(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n').trim();
  const start = text.indexOf('【场景');
  if (start > 0) text = text.slice(start);
  return text.trim();
}

export interface ConvertScreenplayOptions {
  /** 用户点「取消」时中断请求 */
  signal?: AbortSignal;
  /** 流式进度：已生成多少字、已经过了多久 */
  onProgress?: (progress: { chars: number; elapsedMs: number }) => void;
}

export async function convertScreenplay(
  episodeId: string,
  overwrite: boolean,
  options: ConvertScreenplayOptions = {},
): Promise<ScreenplayConvertResult> {
  const row = loadEpisode(episodeId);
  if (!row.script_text.trim()) throw new Error('这一集还没有原文，先导入或编写剧本');
  if (Array.from(row.script_text).length > MAX_SOURCE_CHARS) {
    throw new Error(`这一集原文 ${Array.from(row.script_text).length} 字，超过一次转换的上限（${MAX_SOURCE_CHARS} 字），先把它拆成两集`);
  }
  if (row.screenplay_text.trim() && !overwrite) {
    throw new Error('这一集已经有剧本稿了，重新转换会覆盖手工修改');
  }

  const skill = skillForTask('script-adapt');
  const user = renderPrompt(skill.prompt, {
    seq: row.seq,
    title: row.title,
    script: row.script_text,
  });

  const started = Date.now();
  let lastReport = 0;
  const raw = await chatText(
    {
      task: 'script-adapt',
      system: skill.system.trim() || '你是小说改编编剧。只输出剧本正文，不要解释，不要代码块。',
      user,
    },
    {
      signal: options.signal,
      monitor: { label: '剧本转换', detail: `第 ${row.seq} 集 · ${row.title}` },
      onProgress: (chars) => {
        if (!options.onProgress) return;
        const now = Date.now();
        // 模型每吐几个字就回调一次，直接转发会把 IPC 打满
        if (now - lastReport < 200) return;
        lastReport = now;
        options.onProgress({ chars, elapsedMs: now - started });
      },
    },
  );

  const text = cleanScreenplay(raw);
  if (!text.includes('【场景')) {
    throw new Error(`模型没有按剧本格式返回（缺少场景头）：${text.slice(0, 80)}`);
  }
  if (Array.from(text).length > MAX_SCREENPLAY_CHARS) throw new Error('模型返回的剧本稿太长了');

  const parsed = parseScreenplay(text);
  if (parsed.stats.dialogueLines === 0) {
    throw new Error('模型返回的剧本里没有识别到任何台词行，检查是否写成了「角色：台词」');
  }

  const hash = hashText(text);
  getDatabase()
    .prepare(
      `UPDATE episodes
          SET screenplay_text = ?, screenplay_hash = ?, screenplay_source_hash = ?,
              screenplay_prompt_version = ?, screenplay_updated_at = ?
        WHERE id = ?`,
    )
    .run(text, hash, row.script_hash ?? '', skill.version, Date.now(), episodeId);

  return {
    text,
    hash,
    promptVersion: skill.version,
    elapsedMs: Date.now() - started,
    stats: parsed.stats,
  };
}
