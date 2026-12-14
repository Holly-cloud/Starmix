// 拆镜域对外的只读接口。域外（shot/project/render/asset）只允许经这里或 index 门面交互，
// 不得 import 域内实现文件。
import { getDatabase } from '../../platform/core/db';

export {
  assertSegmentSnapshotCurrent,
  assertSnapshotCurrent,
  loadSplitSnapshot,
  newSplitSourceCheck,
  snapshotIssue,
  splitSourceStaleness,
} from './main/store/split-snapshots';
export { selectedPriorContext, usedPriorFactIds } from './main/source/prior-context-read.mjs';

/** 这一集当前在用的分镜套里，拆镜标记过「缺资产」的名字（未过滤资产库） */
export function flaggedMissingNames(episodeId: string): string[] {
  const rows = getDatabase()
    .prepare(
      `SELECT s.missing_assets
         FROM segments s
         JOIN segment_sets st ON st.id = s.set_id
        WHERE s.episode_id = ? AND st.is_active = 1
        ORDER BY s.seq`,
    )
    .all(episodeId) as Array<{ missing_assets: string }>;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    let names: unknown;
    try {
      names = JSON.parse(row.missing_assets);
    } catch {
      continue;
    }
    if (!Array.isArray(names)) continue;
    for (const name of names) {
      if (typeof name !== 'string' || !name.trim() || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}