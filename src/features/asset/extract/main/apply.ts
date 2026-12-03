// 把模型返回的首次提取结果落库；与网络调用分开，便于用固定样本测试解析与去重。

import { getDatabase } from '../../../../platform/core/db';
import type { ScriptSource } from '../../../../platform/contract';
import { canonicalKey } from '../../../../../db/lib/hash.mjs';
import type { ExtractionResult } from '../../contract';
import { insertAsset } from './catalog';
import { parseAliases } from './alias';
import { normalizeExtractionItems } from './normalize';

export function applyExtraction(
  episodeId: string,
  payload: unknown,
  promptVersion: string,
  targets: string[] = [],
  source?: { kind: ScriptSource; hash: string },
): ExtractionResult {
  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, project_id, screenplay_hash FROM episodes WHERE id = ?')
    .get(episodeId) as { id: string; project_id: string; screenplay_hash: string | null } | undefined;
  if (!episode) throw new Error('这一集不存在');

  const { candidates, skipped } = normalizeExtractionItems(payload);
  const targetKeys = new Set(targets.map((name) => canonicalKey(name)).filter(Boolean));
  const createdKeys = new Set<string>();
  let created = 0;

  const run = db.transaction(() => {
    for (const candidate of candidates) {
      const key = canonicalKey(candidate.name);
      if (targetKeys.size > 0 && !targetKeys.has(key)) {
        skipped.push({ name: candidate.name, reason: '不在本次定向名单内' });
        continue;
      }

      // 同名或命中已有别名都算「这个资产已经在库里」，不再建第二份
      const sameType = db
        .prepare('SELECT id, name, aliases FROM assets WHERE project_id = ? AND asset_type = ?')
        .all(episode.project_id, candidate.type) as Array<{ id: string; name: string; aliases: string }>;
      const exists = sameType.find(
        (row) =>
          canonicalKey(row.name) === key || parseAliases(row.aliases).some((alias) => canonicalKey(alias) === key),
      );
      if (exists) {
        skipped.push({
          name: candidate.name,
          reason: canonicalKey(exists.name) === key ? '项目里已有同名资产' : `项目里已有资产「${exists.name}」使用这个别名`,
        });
        continue;
      }

      insertAsset({
        projectId: episode.project_id,
        episodeId,
        ...candidate,
        promptVersion,
        sourceKind: source?.kind ?? 'screenplay',
        sourceScriptHash: source?.hash ?? episode.screenplay_hash,
      });
      createdKeys.add(key);
      created += 1;
    }
  });

  run();
  return {
    created,
    skipped,
    promptVersion,
    unmatched: targets.filter((name) => !createdKeys.has(canonicalKey(name))),
  };
}
