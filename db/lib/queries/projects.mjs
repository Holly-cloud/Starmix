// 项目列表查询。
//
// 和 shots.mjs 一样放在 db/lib 下，是为了让 db:verify 能真跑一次：
// 首页卡片要显示「最近编辑」，需要 projects.updated_at 这一列真的存在，
// 写错列名 tsc 看不出来，只会在界面上炸成 SqliteError。

/** 项目卡片列表：计数 + 最近编辑时间，最近动过的排前面 */
export const PROJECT_LIST_SQL = `SELECT p.id, p.name, p.created_at, p.updated_at, p.duration_default, p.aspect_default,
              (SELECT COUNT(*) FROM episodes e WHERE e.project_id = p.id) AS episode_count,
              (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count
         FROM projects p
        ORDER BY p.updated_at DESC, p.created_at DESC`;
