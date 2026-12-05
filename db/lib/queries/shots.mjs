// 画布「生成前确认参考图」用的查询。
//
// 放在 db/lib 里不是为了复用，而是为了让 db:verify 能真跑一次：
// SQL 里的列名 tsc 看不见，写错（比如把 ai.visual_brief 写成 i.visual_brief）
// 只会在界面上炸成 SqliteError，测试全绿也拦不住。

// 旧版四视图切出的单机位（front/top/back/back-top）不再作为参考图；整图 board 仍可用。

/** 一段绑定的全部资产版本（含零图版本），用来提示「已绑定但还没生成图」 */
export const BOUND_ASSET_VERSIONS_SQL = `SELECT av.id AS asset_version_id, a.name AS asset_name, av.label AS version_label,
              MIN(CASE sa.role WHEN 'subject' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END) AS role_rank,
              MIN(s.seq) AS first_shot,
              COUNT(DISTINCT ai.id) AS image_count
         FROM shot_assets sa
         JOIN shots s ON s.id = sa.shot_id
         JOIN asset_versions av ON av.id = sa.asset_version_id
         JOIN assets a ON a.id = av.asset_id
    LEFT JOIN asset_images ai ON ai.asset_version_id = sa.asset_version_id
       AND ai.view_label NOT IN ('front', 'top', 'back', 'back-top')
        WHERE s.segment_id = ?
        GROUP BY av.id, a.name, av.label
        ORDER BY role_rank, first_shot, asset_name`;

/** 一段需要的参考图：按图去重，带出这张图的形象描述与标黄原因 */
export const REFERENCE_ROWS_SQL = `SELECT ai.id, ai.asset_version_id, a.id AS asset_id, a.name AS asset_name, av.label AS version_label,
              av.description AS version_description, ai.visual_brief,
              ai.file_path, ai.is_primary, ai.created_at,
              (SELECT reason FROM v_stale_images x WHERE x.image_id = ai.id) AS stale_reason,
              MIN(CASE sa.role WHEN 'subject' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END) AS role_rank,
              MIN(s.seq) AS first_shot
         FROM shot_assets sa
         JOIN shots s ON s.id = sa.shot_id
         JOIN asset_images ai ON ai.asset_version_id = sa.asset_version_id
         JOIN asset_versions av ON av.id = ai.asset_version_id
         JOIN assets a ON a.id = av.asset_id
        WHERE s.segment_id = ?
          AND ai.view_label NOT IN ('front', 'top', 'back', 'back-top')
        GROUP BY ai.id, ai.asset_version_id, a.id, a.name, av.label, av.description, ai.visual_brief,
                 ai.file_path, ai.is_primary, ai.created_at`;
