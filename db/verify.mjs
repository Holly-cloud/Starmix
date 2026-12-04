// 模型自检：跑一遍迁移 + 演示数据，然后验证「约束真的生效」「标黄真的黄得准」。
// 这不是单元测试框架，是给数据模型用的体检脚本——每次改迁移都跑一次。
//
// 用法：node --experimental-sqlite db/verify.mjs

import { openDatabase, applyMigrations } from './migrate.mjs';
import { seedDemo } from './seed.mjs';
import { hashText, assetVersionHash, segmentHash } from './lib/hash.mjs';
import { BOUND_ASSET_VERSIONS_SQL, REFERENCE_ROWS_SQL } from './lib/queries/shots.mjs';
import { PROJECT_LIST_SQL } from './lib/queries/projects.mjs';

const db = openDatabase(':memory:');
applyMigrations(db);
seedDemo(db);

let pass = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push({ name, message: error.message });
    console.log(`  FAIL ${name}\n         ${error.message}`);
  }
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const eq = (actual, expected, message) => {
  if (actual !== expected) throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};
const throws = (fn, pattern, message) => {
  try {
    fn();
  } catch (error) {
    if (pattern && !String(error.message).includes(pattern)) {
      throw new Error(`${message}：抛错信息不符，实际「${error.message}」`);
    }
    return;
  }
  throw new Error(`${message}：本应抛错但没有`);
};
const one = (sql, ...params) => db.prepare(sql).get(...params);
const all = (sql, ...params) => db.prepare(sql).all(...params);
const run = (sql, ...params) => db.prepare(sql).run(...params);

// ------------------------------------------------------------
console.log('\n[1] 结构');
// ------------------------------------------------------------
check('迁移可重复执行（第二次无待执行项）', () => {
  eq(applyMigrations(db).length, 0, '重复执行迁移');
});

check('22 张业务表齐备', () => {
  const tables = all(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> '_migrations'`)
    .map((r) => r.name)
    .sort();
  const expected = ['asset_images', 'asset_versions', 'assets', 'chapters', 'creation_canvas_edges', 'creation_canvas_nodes',
    'creation_canvas_runs', 'creation_canvases', 'episodes', 'import_batches', 'jobs', 'outputs', 'project_asset_styles',
    'projects', 'segment_reference_selections', 'segment_reference_skips', 'segment_sets', 'segments', 'shot_assets',
    'shots', 'source_documents', 'split_snapshots'];
  eq(tables.join(','), expected.join(','), '表清单');
});

check('项目画布任务类型与外键完整', () => {
  const jobsSql = one("SELECT sql FROM sqlite_master WHERE type='table' AND name='jobs'").sql;
  assert(jobsSql.includes('creation_canvas_node'), 'jobs 缺少项目级画布任务类型');
  for (const table of ['asset_images', 'outputs', 'creation_canvas_runs']) {
    assert(all(`PRAGMA foreign_key_list(${table})`).some((row) => row.table === 'jobs'), `${table} 未保留 jobs 外键`);
  }
  const violations = all('PRAGMA foreign_key_check');
  eq(violations.length, 0, '迁移后的外键检查');
});

check('项目级画布任务可独立运行并随项目级联清理', () => {
  const projectId = 'prj_creation_canvas_verify';
  const canvasId = 'cc_creation_canvas_verify';
  const nodeId = 'ccn_creation_canvas_verify';
  const jobId = 'job_creation_canvas_verify';
  const now = Date.now();
  run('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', projectId, '画布迁移验证', now, now);
  run('INSERT INTO creation_canvases (id, project_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', canvasId, projectId, '创作画布', now, now);
  run(`INSERT INTO creation_canvas_nodes (id, canvas_id, kind, position_x, position_y, created_at, updated_at)
       VALUES (?, ?, 'image', 20, 30, ?, ?)`, nodeId, canvasId, now, now);
  run(`INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, node_id, request_key, status, created_at)
       VALUES (?, ?, NULL, 'creation_canvas_node', ?, 'image_gen', ?, ?, 'running', ?)`, jobId, projectId, nodeId, nodeId, 'verify:creation-canvas', now);
  run(`INSERT INTO creation_canvas_runs (id, canvas_id, node_id, job_id, kind, status, prompt, input_json, created_at)
       VALUES (?, ?, ?, ?, 'image', 'running', '验证提示词', '{}', ?)`, 'ccr_creation_canvas_verify', canvasId, nodeId, jobId, now);
  run('DELETE FROM projects WHERE id = ?', projectId);
  for (const [table, idColumn, id] of [
    ['creation_canvases', 'id', canvasId], ['creation_canvas_nodes', 'id', nodeId],
    ['creation_canvas_runs', 'id', 'ccr_creation_canvas_verify'], ['jobs', 'id', jobId],
  ]) eq(one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${idColumn} = ?`, id).n, 0, `${table} 级联删除`);
});

check('画布连线可记录素材位，老数据留空', () => {
  const projectId = 'prj_canvas_slot_verify';
  const canvasId = 'cc_canvas_slot_verify';
  const now = Date.now();
  run('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', projectId, '画布槽位验证', now, now);
  run('INSERT INTO creation_canvases (id, project_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', canvasId, projectId, '创作画布', now, now);
  for (const [id, kind] of [['ccn_slot_src', 'local_image'], ['ccn_slot_vid', 'video'], ['ccn_slot_vid2', 'video']]) {
    run(`INSERT INTO creation_canvas_nodes (id, canvas_id, kind, position_x, position_y, created_at, updated_at)
         VALUES (?, ?, ?, 0, 0, ?, ?)`, id, canvasId, kind, now, now);
  }
  run(`INSERT INTO creation_canvas_edges (id, canvas_id, source_node_id, target_node_id, position, slot, created_at)
       VALUES ('ce_slot_first', ?, 'ccn_slot_src', 'ccn_slot_vid', 0, 'first', ?)`, canvasId, now);
  run(`INSERT INTO creation_canvas_edges (id, canvas_id, source_node_id, target_node_id, position, created_at)
       VALUES ('ce_slot_legacy', ?, 'ccn_slot_src', 'ccn_slot_vid2', 1, ?)`, canvasId, now);
  eq(one("SELECT slot FROM creation_canvas_edges WHERE id = 'ce_slot_first'").slot, 'first', '新边写入素材位');
  eq(one("SELECT slot FROM creation_canvas_edges WHERE id = 'ce_slot_legacy'").slot, null, '老边允许为空');
  run('DELETE FROM projects WHERE id = ?', projectId);
});

check('资产参考图可保存 H3 描述（默认空）', () => {
  const cols = all('PRAGMA table_info(asset_images)').map((row) => row.name);
  for (const name of ['h3_brief', 'h3_brief_model', 'h3_brief_at']) {
    assert(cols.includes(name), `asset_images 缺少 ${name}`);
  }
  const ddl = one("SELECT sql FROM sqlite_master WHERE type='table' AND name='asset_images'").sql;
  assert(ddl.includes("h3_brief TEXT NOT NULL DEFAULT ''"), 'h3_brief 应非空且默认空串');
});

check('指纹算法对换行与全角差异稳定', () => {
  eq(hashText('林深\r\n站在门前'), hashText('林深\n站在门前'), 'CRLF 归一');
  eq(hashText('  林深  '), hashText('林深'), '首尾空白');
  eq(hashText('林深 '), hashText('林深'), '行尾空白');
});

// ------------------------------------------------------------
console.log('\n[2] 演示数据与分镜硬约束');
// ------------------------------------------------------------
check('1 集 / 3 资产 / 1 段 / 10 镜', () => {
  eq(one('SELECT COUNT(*) n FROM episodes').n, 1, '集数');
  eq(one('SELECT COUNT(*) n FROM assets').n, 3, '资产数');
  eq(one('SELECT COUNT(*) n FROM segments').n, 1, '段落数');
  eq(one('SELECT COUNT(*) n FROM shots').n, 10, '镜头数');
});

check('30 秒段 = 10 镜 × 3 秒，校验通过', () => {
  const row = one('SELECT * FROM v_segment_validation');
  eq(row.expected_shots, 10, '应为 10 镜');
  eq(row.shot_count, 10, '实际镜数');
  eq(row.total_ms, 30000, '总时长');
  eq(row.is_valid, 1, 'is_valid');
});

check('首页状态推导为 rendered', () => {
  const state = one('SELECT * FROM v_episode_state');
  eq(state.stage, 'rendered', '阶段');
  eq(state.has_script, 1, '有剧本');
  eq(state.has_screenplay, 0, '还没有剧本稿');
  eq(state.has_video, 1, '有视频');
});

check('单镜 1.5 秒被拒绝（CHECK 2–4 秒）', () => {
  throws(
    () => run(`UPDATE shots SET duration_ms = 1500 WHERE id = 'sht_demo_01_01'`),
    'CHECK',
    '1.5 秒镜头',
  );
});

check('单镜 4.5 秒被拒绝', () => {
  throws(
    () => run(`UPDATE shots SET duration_ms = 4500 WHERE id = 'sht_demo_01_02'`),
    'CHECK',
    '4.5 秒镜头',
  );
});

check('加到 11 镜 → 校验视图报 shot_count', () => {
  run(
    `INSERT INTO shots (id, segment_id, seq, duration_ms, action, created_at, updated_at)
     VALUES ('sht_tmp_11', 'seg_demo_01_01', 11, 3000, '测试多余镜头', 0, 0)`,
  );
  const row = one('SELECT * FROM v_segment_validation');
  eq(row.shot_count, 11, '镜数');
  eq(row.violation, 'shot_count', '违规类型');
  eq(row.is_valid, 0, 'is_valid');
  run(`DELETE FROM shots WHERE id = 'sht_tmp_11'`);
});

check('镜数对但总时长 29 秒 → 报 duration_sum', () => {
  run(`UPDATE shots SET duration_ms = 2000 WHERE id = 'sht_demo_01_10'`);
  const row = one('SELECT * FROM v_segment_validation');
  eq(row.shot_count, 10, '镜数');
  eq(row.total_ms, 29000, '总时长');
  eq(row.violation, 'duration_sum', '违规类型');
  run(`UPDATE shots SET duration_ms = 3000 WHERE id = 'sht_demo_01_10'`);
  eq(one('SELECT is_valid FROM v_segment_validation').is_valid, 1, '复原后应重新合法');
});

// ------------------------------------------------------------
console.log('\n[2b] 多模式参数（COCO-30 / 31 / 32）');
// ------------------------------------------------------------
check('老段落自动落到默认值：正常 / 原词锁定 / 武戏关', () => {
  const row = one('SELECT performance_mode, dialogue_mode, combat FROM segments LIMIT 1');
  eq(row.performance_mode, 'normal', '表演模式');
  eq(row.dialogue_mode, 'locked', '台词模式');
  eq(row.combat, 0, '武戏');
});

check('表演模式只认三档', () => {
  throws(() => run(`UPDATE segments SET performance_mode = 'qban'`), 'CHECK', '第四种表演模式');
});

check('台词模式只认两档', () => {
  throws(() => run(`UPDATE segments SET dialogue_mode = 'free'`), 'CHECK', '第三种台词模式');
});

check('武戏只能是 0 / 1', () => {
  throws(() => run(`UPDATE segments SET combat = 2`), 'CHECK', '越界武戏值');
});

check('换表演模式会换掉段落指纹（旧视频随之标黄）', () => {
  const segment = one('SELECT * FROM segments LIMIT 1');
  const shots = all('SELECT * FROM shots WHERE segment_id = ?', segment.id);
  const before = segmentHash(segment, shots, []);
  const after = segmentHash({ ...segment, performance_mode: 'chibi' }, shots, []);
  assert(before !== after, '换模式后指纹应变化');
});

check('镜头光线与情绪有独立列，修改后会换掉段落指纹', () => {
  const columns = all('PRAGMA table_info(shots)').map((item) => item.name);
  assert(columns.includes('lighting') && columns.includes('mood'), 'shots 应有 lighting / mood 列');
  const segment = one('SELECT * FROM segments LIMIT 1');
  const shots = all('SELECT * FROM shots WHERE segment_id = ? ORDER BY seq', segment.id);
  const before = segmentHash(segment, shots, []);
  const changed = shots.map((shot, index) => index === 0 ? { ...shot, lighting: '窗侧冷光', mood: '警觉' } : shot);
  assert(before !== segmentHash(segment, changed, []), '修改光线或情绪后指纹应变化');
});

check('镜头来源拆列：四列存在，旧 prompt / source_json 已移除', () => {
  const columns = all('PRAGMA table_info(shots)').map((item) => item.name);
  for (const name of ['scene_id', 'entity_ids_json', 'source_span_ids_json', 'beat_ids_json']) {
    assert(columns.includes(name), `shots 应有 ${name} 列`);
  }
  assert(!columns.includes('prompt') && !columns.includes('source_json'), 'shots 不应再有 prompt / source_json');
  eq(one('SELECT entity_ids_json FROM shots LIMIT 1').entity_ids_json, '[]', '演示镜头默认空数组');
  throws(() => run("UPDATE shots SET entity_ids_json = 'bad' WHERE id = 'sht_demo_01_01'"), 'CHECK', '非法 JSON 被拒绝');
});

check('缺资产清单：默认空数组，读得出、写得出', () => {
  const column = all("PRAGMA table_info(segments)").find((item) => item.name === 'missing_assets');
  assert(column, 'segments 应有 missing_assets 列');
  eq(column.dflt_value, "'[]'", '默认值是空数组');
  const segment = one('SELECT id FROM segments ORDER BY seq LIMIT 1');
  run(`UPDATE segments SET missing_assets = '["狱警甲"]' WHERE id = '${segment.id}'`);
  eq(one('SELECT missing_assets FROM segments WHERE id = ?', segment.id).missing_assets, '["狱警甲"]', '能写入');
  run(`UPDATE segments SET missing_assets = '[]' WHERE id = '${segment.id}'`);
});

check('画布参考图查询能跑通，并带出形象描述', () => {
  const segment = one('SELECT segment_id FROM shots LIMIT 1');
  assert(segment, '演示数据里应有镜头');
  const rows = all(REFERENCE_ROWS_SQL, segment.segment_id);
  assert(rows.length > 0, '演示数据里应查得到参考图');
  assert('visual_brief' in rows[0], '查询结果必须带 visual_brief');
  run('UPDATE asset_images SET visual_brief = ? WHERE id = ?', '深色短打，袖口卷到小臂', rows[0].id);
  const again = all(REFERENCE_ROWS_SQL, segment.segment_id);
  eq(again[0].visual_brief, '深色短打，袖口卷到小臂', '形象描述要能读出来');
  run('UPDATE asset_images SET visual_brief = ? WHERE id = ?', '', rows[0].id);
});
check('已绑定但还没生成图的资产版本查得到', () => {
  const shot = one('SELECT id, segment_id FROM shots ORDER BY id LIMIT 1');
  assert(shot, '演示数据里应有镜头');
  run(
    `INSERT INTO asset_versions (id, asset_id, label, seq, description, gen_prompt, content_hash, created_at, updated_at)
     VALUES ('av_nofig_tmp', 'ast_lin_shen', '无图测试', 999, '', NULL, 'sha256-nofig', 0, 0)`,
  );
  run(
    `INSERT INTO shot_assets (shot_id, asset_version_id, role, asset_version_hash, created_at)
     VALUES (?, 'av_nofig_tmp', 'subject', 'sha256-nofig', 0)`,
    shot.id,
  );
  const rows = all(BOUND_ASSET_VERSIONS_SQL, shot.segment_id);
  const row = rows.find((item) => item.asset_version_id === 'av_nofig_tmp');
  assert(row, '零图版本也要出现在绑定资产里');
  eq(Number(row.image_count), 0, '零图版本计数');
  run(`DELETE FROM shot_assets WHERE asset_version_id = 'av_nofig_tmp'`);
  run(`DELETE FROM asset_versions WHERE id = 'av_nofig_tmp'`);
});

check('资产别名：可写入且默认为空数组', () => {
  const column = all('PRAGMA table_info(assets)').find((item) => item.name === 'aliases');
  assert(column, 'assets 应有 aliases 列');
  eq(one("SELECT aliases FROM assets WHERE id = 'ast_lin_shen'").aliases, '[]', '别名默认空数组');
  run("UPDATE assets SET aliases = '[\"林深\"]' WHERE id = 'ast_lin_shen'");
  eq(one("SELECT aliases FROM assets WHERE id = 'ast_lin_shen'").aliases, '["林深"]', '别名能写入');
  run("UPDATE assets SET aliases = '[]' WHERE id = 'ast_lin_shen'");
});

check('群像角色：资产可标记，群像图角色可写入', () => {
  const column = all('PRAGMA table_info(assets)').find((item) => item.name === 'is_group');
  assert(column, 'assets 应有 is_group 列');
  eq(one("SELECT is_group FROM assets WHERE id = 'ast_lin_shen'").is_group, 0, '默认不是群像');
  const version = one('SELECT id, content_hash FROM asset_versions LIMIT 1');
  run(
    `INSERT INTO asset_images (id, asset_version_id, role, file_path, width, height, source,
                               is_primary, version_content_hash, job_id, created_at)
     VALUES ('img_group_verify', ?, 'group', 'verify/group.png', NULL, NULL, 'generated', 0, ?, NULL, 0)`,
    version.id,
    version.content_hash,
  );
  eq(one("SELECT role FROM asset_images WHERE id = 'img_group_verify'").role, 'group', '能写入群像图角色');
  run("DELETE FROM asset_images WHERE id = 'img_group_verify'");
});


// ------------------------------------------------------------
console.log('\n[2c] 分镜按段长分档 + 同档多套（2026-11-02 / 2026-11-06）');
// ------------------------------------------------------------
const insertSet = (id, duration, seq = 1, active = 1, label = `第 ${seq} 套`) =>
  run(
    `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, is_active, created_at)
     VALUES (?, 'ep_demo_01', ?, ?, ?, ?, 0)`,
    id,
    duration,
    seq,
    label,
    active,
  );

const insertSegment = (id, seq, duration, setId) =>
  run(
    `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, source_script_hash, created_at, updated_at)
     VALUES (?, ?, 'ep_demo_01', ?, ?, ?, 'sha256-demo', 0, 0)`,
    id,
    setId,
    seq,
    `${duration} 秒版第 ${seq} 段`,
    duration,
  );

check('同一集的两档可以有各自的第 1 段', () => {
  insertSet('set_demo_15', 15);
  insertSegment('seg_demo_15_01', 1, 15, 'set_demo_15');
  eq(one(`SELECT COUNT(*) n FROM segments WHERE episode_id = 'ep_demo_01'`).n, 2, '两档共存');
  eq(
    one(`SELECT COUNT(*) n FROM segments WHERE episode_id = 'ep_demo_01' AND seq = 1`).n,
    2,
    '同 seq 允许跨档',
  );
});

check('同一档可以再存一套，两套各从第 1 段开始', () => {
  insertSet('set_demo_15_b', 15, 2, 0, '第 2 套');
  insertSegment('seg_demo_15_b_01', 1, 15, 'set_demo_15_b');
  eq(
    one(`SELECT COUNT(*) n FROM segment_sets WHERE episode_id = 'ep_demo_01' AND duration_target = 15`).n,
    2,
    '15 秒档两套',
  );
  eq(
    one(`SELECT COUNT(*) n FROM segments WHERE set_id = 'set_demo_15_b'`).n,
    1,
    '第 2 套有自己的第 1 段',
  );
});

check('同一套里同 seq 仍然被拒绝', () => {
  throws(() => insertSegment('seg_demo_15_dup', 1, 15, 'set_demo_15'), 'UNIQUE', '同套重复序号');
});

check('同一档最多只有一套是默认打开的', () => {
  throws(() => insertSet('set_demo_15_bad', 15, 3, 1, '第 3 套'), 'UNIQUE', '两套同时 active');
});

check('删掉 15 秒档（含两套），30 秒档不受影响', () => {
  run(`DELETE FROM segment_sets WHERE episode_id = 'ep_demo_01' AND duration_target = 15`);
  eq(
    one(`SELECT COUNT(*) n FROM segments WHERE episode_id = 'ep_demo_01' AND duration_target = 30`).n,
    1,
    '30 秒档应还在',
  );
  eq(
    one(`SELECT COUNT(*) n FROM segments WHERE episode_id = 'ep_demo_01' AND duration_target = 15`).n,
    0,
    '15 秒档应清空（段随套级联删）',
  );
});

// ------------------------------------------------------------
console.log('\n[3] 任务与资产完整性');
// ------------------------------------------------------------
check('request_key 重复被拒绝（防重复扣费）', () => {
  throws(
    () => run(
      `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key, status, progress, created_at)
       VALUES ('job_dup', 'prj_demo', 'ep_demo_01', 'segment', 'seg_demo_01_01', 'video_gen', 'demo:video:seg_demo_01_01:v1', 'queued', 0, 0)`,
    ),
    'UNIQUE',
    '重复 request_key',
  );
});

check('任务状态不接受 recoverable（已否决项不得回流）', () => {
  throws(
    () => run(
      `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, request_key, status, progress, created_at)
       VALUES ('job_bad', 'prj_demo', 'ep_demo_01', 'segment', 'seg_demo_01_01', 'video_gen', 'demo:video:bad', 'recoverable', 0, 0)`,
    ),
    'CHECK',
    'recoverable 状态',
  );
});

check('active_version_id 不能指向别的资产的版本', () => {
  throws(
    () => run(`UPDATE assets SET active_version_id = 'av_warehouse_01' WHERE id = 'ast_lin_shen'`),
    'active_version_id must belong',
    '跨资产指向',
  );
});

check('删除版本后 active 指针自动清空', () => {
  run(
    `INSERT INTO asset_versions (id, asset_id, label, seq, description, content_hash, created_at, updated_at)
     VALUES ('av_tmp', 'ast_pocket_watch', '临时', 99, '临时版本', 'sha256-tmp', 0, 0)`,
  );
  run(`UPDATE assets SET active_version_id = 'av_tmp' WHERE id = 'ast_pocket_watch'`);
  eq(one(`SELECT active_version_id v FROM assets WHERE id = 'ast_pocket_watch'`).v, 'av_tmp', '设置成功');
  run(`DELETE FROM asset_versions WHERE id = 'av_tmp'`);
  eq(one(`SELECT active_version_id v FROM assets WHERE id = 'ast_pocket_watch'`).v, null, '删除后应清空');
});

check('未支持的 25 秒段长被拒绝', () => {
  throws(
    () => run(
      `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, source_script_hash, content_hash, created_at, updated_at)
       VALUES ('seg_bad', 'set_demo_30', 'ep_demo_01', 9, '非法段长', 25, 'x', '', 0, 0)`,
    ),
    'CHECK',
    '段长 25',
  );
});

check('分镜候选图确认可持久化并随段落级联', () => {
  run(
    `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, is_active, created_at)
     VALUES ('set_ref_tmp', 'ep_demo_01', 15, 99, '候选图测试', 0, 0)`,
  );
  run(
    `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, source_script_hash, created_at, updated_at)
     VALUES ('seg_ref_tmp', 'set_ref_tmp', 'ep_demo_01', 1, '候选图测试段', 15, 'sha256-demo-script', 0, 0)`,
  );
  run(
    `INSERT INTO segment_reference_selections (segment_id, selection_json, updated_at)
     VALUES ('seg_ref_tmp', '["img_lin_front"]', 0)`,
  );
  eq(one(`SELECT selection_json FROM segment_reference_selections WHERE segment_id = 'seg_ref_tmp'`).selection_json, '["img_lin_front"]', '保存确认选择');
  run(`DELETE FROM segment_sets WHERE id = 'set_ref_tmp'`);
  eq(one(`SELECT COUNT(*) n FROM segment_reference_selections WHERE segment_id = 'seg_ref_tmp'`).n, 0, '段落删除后确认选择应清理');
});

check('暂不绑定记录可写入，并随段落级联清理', () => {
  run(
    `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, is_active, created_at)
     VALUES ('set_skip_tmp', 'ep_demo_01', 15, 98, '暂不绑定测试', 0, 0)`,
  );
  run(
    `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, source_script_hash, created_at, updated_at)
     VALUES ('seg_skip_tmp', 'set_skip_tmp', 'ep_demo_01', 1, '暂不绑定测试段', 15, 'sha256-demo-script', 0, 0)`,
  );
  run(`INSERT INTO segment_reference_skips (segment_id, asset_version_id, created_at)
       VALUES ('seg_skip_tmp', 'av_lin_shen_01', 0)`);
  eq(one(`SELECT COUNT(*) n FROM segment_reference_skips WHERE segment_id = 'seg_skip_tmp'`).n, 1, '保存暂不绑定');
  run(`DELETE FROM segment_sets WHERE id = 'set_skip_tmp'`);
  eq(one(`SELECT COUNT(*) n FROM segment_reference_skips WHERE segment_id = 'seg_skip_tmp'`).n, 0, '段落删除后暂不绑定应清理');
});

// ------------------------------------------------------------
console.log('\n[4] 标黄：改上游，下游必须变黄');
// ------------------------------------------------------------
const ORIGINAL_SCRIPT_HASH = one(`SELECT script_hash h FROM episodes WHERE id = 'ep_demo_01'`).h;
const ORIGINAL_VERSION = one(`SELECT description, content_hash FROM asset_versions WHERE id = 'av_lin_shen_01'`);

check('初始状态全绿', () => {
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '资产');
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '段落');
  eq(one('SELECT COUNT(*) n FROM v_stale_shots').n, 0, '镜头');
  eq(one('SELECT COUNT(*) n FROM v_stale_images').n, 0, '参考图');
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 0, '产物');
});

check('改剧本 → 资产、段落、已生成视频传达标黄，镜头不误报', () => {
  run(`UPDATE episodes SET script_text = script_text || '（补写一句）', script_hash = 'sha256-dirty-script' WHERE id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 3, '资产标黄数');
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 1, '段落标黄数');
  eq(one(`SELECT reason FROM v_stale_segments`).reason, 'script_changed', '段落标黄原因');
  // 剧本变了但段落内容还没变，视频必须因为“上游已脏”而标黄，不能显示最新
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 1, '视频应传递标黄');
  eq(one(`SELECT reason FROM v_stale_outputs`).reason, 'upstream_changed', '视频标黄原因');
  eq(one('SELECT COUNT(*) n FROM v_stale_shots').n, 0, '镜头只受资产影响，不应误报');
});

check('剧本复原 → 黄色自动消失（不存在“清除标记”的逻辑）', () => {
  run(`UPDATE episodes SET script_hash = ? WHERE id = 'ep_demo_01'`, ORIGINAL_SCRIPT_HASH);
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '资产');
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '段落');
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 0, '视频');
});

check('改资产描述 → 6 个镜头 + 2 张图标黄，段落与视频传递标黄', () => {
  const version = one(`SELECT * FROM asset_versions WHERE id = 'av_lin_shen_01'`);
  const changed = { ...version, description: version.description + '，左手戴一枚银戒。' };
  run(`UPDATE asset_versions SET description = ?, content_hash = ? WHERE id = 'av_lin_shen_01'`,
    changed.description, assetVersionHash(changed));

  eq(one(`SELECT COUNT(*) n FROM v_stale_shots WHERE asset_version_id = 'av_lin_shen_01'`).n, 6, '镜头标黄数');
  eq(one(`SELECT COUNT(*) n FROM v_stale_images WHERE asset_version_id = 'av_lin_shen_01'`).n, 2, '参考图标黄数');
  eq(one(`SELECT reason FROM v_stale_segments`).reason, 'asset_changed', '段落标黄原因');
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 1, '视频应传递标黄');
});

check('锁定版本照样提示「图与文字不一致」，由人决定是否解锁', () => {
  const row = one(`SELECT is_locked FROM v_stale_images WHERE asset_version_id = 'av_lin_shen_01' LIMIT 1`);
  eq(row.is_locked, 1, '该版本已锁定，仍应出现在视图里');
});

check('资产复原 → 镜头、参考图、段落、视频全部转绿', () => {
  run(`UPDATE asset_versions SET description = ?, content_hash = ? WHERE id = 'av_lin_shen_01'`,
    ORIGINAL_VERSION.description, ORIGINAL_VERSION.content_hash);
  eq(one('SELECT COUNT(*) n FROM v_stale_shots').n, 0, '镜头');
  eq(one('SELECT COUNT(*) n FROM v_stale_images').n, 0, '参考图');
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '段落');
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 0, '视频');
});

check('改段落 → 已生成的视频标黄', () => {
  run(`UPDATE segments SET content_hash = 'sha256-changed' WHERE id = 'seg_demo_01_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 1, '视频标黄数');
  eq(one(`SELECT reason FROM v_stale_outputs`).reason, 'segment_changed', '视频标黄原因');
});

check('重新生成（写回新指纹）后黄色自动消失', () => {
  const segment = one(`SELECT * FROM segments WHERE id = 'seg_demo_01_01'`);
  run(`UPDATE outputs SET source_hash = ? WHERE segment_id = ?`, segment.content_hash, segment.id);
  eq(one('SELECT COUNT(*) n FROM v_stale_outputs').n, 0, '视频应转绿');
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '段落应保持绿');
});

// ------------------------------------------------------------
console.log('\n[4b] 剧本稿：生效稿变了才标黄');
// ------------------------------------------------------------
check('段落与资产跟的是剧本稿 → 不标黄', () => {
  run(
    `UPDATE episodes SET screenplay_text = '【场景1】屋内 · 夜 · 内\n\n陆景行：走吧。',
            screenplay_hash = 'sha256-sp-1', screenplay_source_hash = script_hash
      WHERE id = 'ep_demo_01'`,
  );
  run(`UPDATE segments SET source_script_hash = 'sha256-sp-1' WHERE episode_id = 'ep_demo_01'`);
  run(`UPDATE assets SET source_script_hash = 'sha256-sp-1' WHERE origin_episode_id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '跟上了剧本稿');
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '资产也跟上了剧本稿');
  eq(one('SELECT has_screenplay s FROM v_episode_state').s, 1, '状态视图应显示有剧本稿');
});

check('改剧本稿 → 段落与资产同时标黄', () => {
  run(`UPDATE episodes SET screenplay_hash = 'sha256-sp-2' WHERE id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 1, '段落标黄数');
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 3, '资产标黄数');
});

check('改原文但剧本稿没动 → 段落与资产都不标黄', () => {
  run(`UPDATE segments SET source_script_hash = 'sha256-sp-2' WHERE episode_id = 'ep_demo_01'`);
  run(`UPDATE assets SET source_script_hash = 'sha256-sp-2' WHERE origin_episode_id = 'ep_demo_01'`);
  run(`UPDATE episodes SET script_text = script_text || '（补一笔）', script_hash = 'sha256-dirty-novel' WHERE id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '原文改动不影响剧本稿口径');
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '资产也不受原文改动影响');
  eq(
    one(`SELECT screenplay_source_hash <> script_hash AS v FROM episodes WHERE id = 'ep_demo_01'`).v,
    1,
    '剧本稿应被判定为「基于旧原文」',
  );
});

check('清空剧本稿 → 从它拆的段落与资产标黄（上游没了）', () => {
  run(`UPDATE episodes SET screenplay_text = '', screenplay_hash = NULL WHERE id = 'ep_demo_01'`);
  run(`UPDATE episodes SET script_hash = ? WHERE id = 'ep_demo_01'`, ORIGINAL_SCRIPT_HASH);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 1, '剧本稿被清空，段落应标黄');
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 3, '剧本稿被清空，资产应标黄');
  eq(one('SELECT has_screenplay s FROM v_episode_state').s, 0, '清空后状态视图应显示没有剧本稿');
  // 按原文重拆一遍就转绿：指纹回到原文（旧资产兼容口径）
  run(`UPDATE segments SET source_script_hash = ? WHERE episode_id = 'ep_demo_01'`, ORIGINAL_SCRIPT_HASH);
  run(`UPDATE assets SET source_script_hash = ? WHERE origin_episode_id = 'ep_demo_01'`, ORIGINAL_SCRIPT_HASH);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '重拆后转绿');
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '资产重抽后转绿');
});

// ------------------------------------------------------------
console.log('\n[4c] 小说来源：只跟原文标黄');
// ------------------------------------------------------------
check('小说段落跟原文 → 不标黄', () => {
  run(`UPDATE episodes SET script_text = '小说原文一稿', script_hash = 'sha256-novel-1' WHERE id = 'ep_demo_01'`);
  run(`UPDATE segments SET source_kind = 'novel', source_script_hash = 'sha256-novel-1' WHERE episode_id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '小说段落跟上了原文');
});

check('改小说原文 → 小说段落标黄', () => {
  run(`UPDATE episodes SET script_text = '小说原文二稿', script_hash = 'sha256-novel-2' WHERE id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 1, '小说原文变了，段落应标黄');
});

check('改剧本稿不影响小说段落', () => {
  run(`UPDATE episodes SET screenplay_text = '【场景1】屋内 · 夜 · 内', screenplay_hash = 'sha256-sp-novel' WHERE id = 'ep_demo_01'`);
  run(`UPDATE segments SET source_script_hash = 'sha256-novel-2' WHERE episode_id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_segments').n, 0, '小说段落只认原文');
});

// ------------------------------------------------------------
console.log('\n[4d] 资产来源：跟自己的稿子标黄');
// ------------------------------------------------------------
check('小说资产跟原文 → 不标黄', () => {
  run(`UPDATE assets SET source_kind = 'novel', source_script_hash = 'sha256-novel-2' WHERE origin_episode_id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '小说资产跟上了原文');
});

check('改小说原文 → 小说资产标黄', () => {
  run(`UPDATE episodes SET script_text = '小说原文三稿', script_hash = 'sha256-novel-3' WHERE id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 3, '小说原文变了，资产应标黄');
});

check('改剧本稿不影响小说资产', () => {
  run(`UPDATE episodes SET screenplay_hash = 'sha256-sp-novel-2' WHERE id = 'ep_demo_01'`);
  run(`UPDATE assets SET source_script_hash = 'sha256-novel-3' WHERE origin_episode_id = 'ep_demo_01'`);
  eq(one('SELECT COUNT(*) n FROM v_stale_assets').n, 0, '小说资产只认原文');
});

check('首页项目列表查询能真跑：带 updated_at、计数与倒序', () => {  const rows = all(PROJECT_LIST_SQL);
  assert(rows.length > 0, '演示数据里应当至少有一个项目');
  assert(typeof rows[0].updated_at === 'number', 'updated_at 必须是数字（首页卡片要拿它排「最近编辑」）');
  assert(typeof rows[0].episode_count === 'number' && typeof rows[0].asset_count === 'number', '两项计数应在同一个查询里带出来');
  const sorted = [...rows].sort((a, b) => b.updated_at - a.updated_at || b.created_at - a.created_at);
  eq(rows.map((r) => r.id).join(','), sorted.map((r) => r.id).join(','), '应按最近编辑倒序');
});

check('删除项目 → 全库级联清空（被镜头引用的资产版本不阻塞）', () => {
  run('DELETE FROM projects WHERE id = ?', 'prj_demo');
  const left = one(`SELECT
    (SELECT COUNT(*) FROM episodes) AS e,
    (SELECT COUNT(*) FROM assets) AS a,
    (SELECT COUNT(*) FROM asset_versions) AS av,
    (SELECT COUNT(*) FROM shots) AS s,
    (SELECT COUNT(*) FROM shot_assets) AS sa,
    (SELECT COUNT(*) FROM outputs) AS o`);
  eq(left.e + left.a + left.av + left.s + left.sa + left.o, 0, '派生数据应全部清空');
});

// ------------------------------------------------------------
const total = pass + failures.length;
console.log(`\n${'='.repeat(48)}`);
console.log(`通过 ${pass}/${total}`);
if (failures.length) {
  console.log('失败项：');
  for (const f of failures) console.log(`  · ${f.name}`);
}
db.close();
process.exit(failures.length ? 1 : 0);
