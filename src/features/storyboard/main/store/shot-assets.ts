// 分镜绑定关系的适配器：资产提取覆盖时经这个接口解除绑定、判断是否被引用。
// 绑定表归镜头域，资产域不直接写它。

import { getDatabase } from '../../../../platform/core/db';
import type { AssetUsagePort } from '../../../assets/contract';

export function createAssetUsagePort(): AssetUsagePort {
  const db = getDatabase();
  return {
    referencedAssetIds(projectId: string): Set<string> {
      const rows = db
        .prepare(
          `SELECT DISTINCT v.asset_id
             FROM shot_assets sa
             JOIN asset_versions v ON v.id = sa.asset_version_id
             JOIN assets a ON a.id = v.asset_id
            WHERE a.project_id = ?`,
        )
        .all(projectId) as Array<{ asset_id: string }>;
      return new Set(rows.map((row) => row.asset_id));
    },
    unbindAsset(assetId: string): void {
      db.prepare(
        `DELETE FROM shot_assets
          WHERE asset_version_id IN (SELECT id FROM asset_versions WHERE asset_id = ?)`,
      ).run(assetId);
    },
  };
}
