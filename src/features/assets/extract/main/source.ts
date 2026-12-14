// 资产提取的取稿规则：当前引擎的稿子优先，首选为空时回退另一份。
// 剧本稿不再是资产的前置；两份都空才拒绝。

import { getDatabase } from '../../../../platform/core/db';
import type { ScriptSource, SplitEngineId } from '../../../../platform/contract';

export interface AssetSourceEpisode {
  id: string;
  project_id: string;
  title: string;
  seq: number;
}

export interface AssetSource {
  episode: AssetSourceEpisode;
  text: string;
  kind: ScriptSource;
  hash: string;
  label: string;
}

export interface AssetSourceState {
  sourceKind: ScriptSource | null;
  ready: boolean;
  reason: string | null;
  label: string | null;
}

export function readAssetSource(episodeId: string, engine: SplitEngineId = 'classic'): AssetSource {
  const row = getDatabase()
    .prepare(
      `SELECT id, project_id, title, seq, script_text, script_hash, screenplay_text, screenplay_hash
         FROM episodes WHERE id = ?`,
    )
    .get(episodeId) as
    | {
        id: string;
        project_id: string;
        title: string;
        seq: number;
        script_text: string | null;
        script_hash: string | null;
        screenplay_text: string | null;
        screenplay_hash: string | null;
      }
    | undefined;
  if (!row) throw new Error('这一集不存在');

  const episode: AssetSourceEpisode = {
    id: row.id,
    project_id: row.project_id,
    title: row.title,
    seq: row.seq,
  };
  const novel = {
    kind: 'novel' as const,
    text: row.script_text ?? '',
    hash: row.script_hash ?? '',
    label: '小说原文',
  };
  const screenplay = {
    kind: 'screenplay' as const,
    text: row.screenplay_text ?? '',
    hash: row.screenplay_hash ?? '',
    label: '剧本稿',
  };

  const candidates = engine === 'novel' ? [novel, screenplay] : [screenplay, novel];
  const hit = candidates.find((item) => item.text.trim());
  if (!hit) throw new Error('这一集还没有原文，先导入或编写原文');
  return { episode, text: hit.text, kind: hit.kind, hash: hit.hash, label: hit.label };
}

export function getAssetSourceState(episodeId: string, engine: SplitEngineId): AssetSourceState {
  try {
    const source = readAssetSource(episodeId, engine);
    return { sourceKind: source.kind, ready: true, reason: null, label: source.label };
  } catch (cause) {
    return {
      sourceKind: null,
      ready: false,
      reason: cause instanceof Error ? cause.message : String(cause),
      label: null,
    };
  }
}
