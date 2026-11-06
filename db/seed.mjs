// 演示数据：1 集 → 1 个 30 秒段落（10 镜）→ 1 条视频产物。
// 用途有两个：验证模型能否装下 M1 最小闭环；给前端与画布当开发样例。
//
// 用法：node --experimental-sqlite db/seed.mjs [db 路径]

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, applyMigrations } from './migrate.mjs';
import { hashText, assetVersionHash, segmentHash, canonicalKey } from './lib/hash.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB = path.join(HERE, '..', 'data', 'starmix.db');

const NOW = Date.now();
const PRJ = 'prj_demo';
const DOC = 'doc_demo';
const EP1 = 'ep_demo_01';

const CHAPTERS = [
  {
    seq: 1,
    title: '第一章 雨夜来客',
    content:
      '雨下了一整夜。林深把风衣领子立起来，站在旧仓库的铁门前。\n' +
      '门上的漆已经剥落，露出底下暗红的锈。他抬手看表，表盘上裂着一道细纹，指针停在二十三点四十七分。\n' +
      '“又停了。”他低声说，把表揣回内袋。',
  },
  {
    seq: 2,
    title: '第二章 货架之间',
    content:
      '仓库里堆着废弃的木箱，传送带锈成了暗褐色。林深推门进去，手电的光扫过一排排货架。\n' +
      '光停在半空——头顶传来金属摩擦的声音，像有人在铁架上挪动。\n' +
      '他没有抬头，只是把手电调暗了一格。',
  },
  {
    seq: 3,
    title: '第三章 照片',
    content:
      '地面积水里浮着一张照片。林深弯腰把它拾起来，光打在他的半张脸上。\n' +
      '照片上的人是他自己，穿的是同一件风衣。背面用铅笔写着一行日期：二十三点四十七分。\n' +
      '灯忽然全灭了。黑暗里只剩怀表走动的指针声。',
  },
];

const SCRIPT = CHAPTERS.map((c) => `${c.title}\n\n${c.content}`).join('\n\n---\n\n');

/** 林深 / 旧仓库 / 怀表 —— 三个资产，描述严格取自上文 */
const ASSETS = [
  {
    id: 'ast_lin_shen',
    type: 'character',
    name: '林深',
    quote: '林深把风衣领子立起来，站在旧仓库的铁门前。',
    description:
      '男性，三十岁上下。穿深色长风衣，风衣领子常立起。随身携带一只表盘有细裂纹的旧怀表。' +
      '神情克制，说话声音低。雨夜中头发被雨水打湿。',
    versions: [
      {
        id: 'av_lin_shen_01',
        label: '常态',
        description: '深色长风衣，领子立起，右手腕内侧有一道浅疤，短发被雨打湿。',
        genPrompt: 'cinematic portrait, man in his 30s, dark trench coat with raised collar, wet short hair, rainy night, moody lighting, 35mm film grain',
      },
      {
        id: 'av_lin_shen_02',
        label: '受伤态',
        description: '同常态造型，右肩渗血，风衣袖口有暗红污渍，脸色苍白。',
        genPrompt: 'cinematic portrait, same man, blood soaking through right shoulder of dark trench coat, pale face, rainy night, moody lighting',
      },
    ],
    images: [
      { id: 'img_lin_front', version: 'av_lin_shen_01', role: 'front', file: 'assets/lin_shen/front.png' },
      { id: 'img_lin_side', version: 'av_lin_shen_01', role: 'side', file: 'assets/lin_shen/side.png' },
      { id: 'img_lin_injured', version: 'av_lin_shen_02', role: 'front', file: 'assets/lin_shen/injured_front.png' },
    ],
  },
  {
    id: 'ast_warehouse',
    type: 'scene',
    name: '旧仓库',
    quote: '仓库里堆着废弃的木箱，传送带锈成了暗褐色。',
    description: '废弃仓库内部。铁门漆面剥落露出暗红锈迹，堆叠的木箱，生锈的传送带，货架排列到视野深处，地面积水反光。',
    versions: [
      {
        id: 'av_warehouse_01',
        label: '雨夜',
        description: '夜，雨。铁门内侧，地面积水，手电光柱穿过浮尘。',
        genPrompt: 'abandoned warehouse interior at rainy night, rusted conveyor belt, stacked wooden crates, puddles on concrete floor, volumetric flashlight beam, cinematic',
      },
    ],
    images: [{ id: 'img_wh_wide', version: 'av_warehouse_01', role: 'scene', file: 'assets/warehouse/wide.png' }],
  },
  {
    id: 'ast_pocket_watch',
    type: 'prop',
    name: '怀表',
    quote: '他抬手看表，表盘上裂着一道细纹，指针停在二十三点四十七分。',
    description: '老式黄铜怀表，表盘有一道自十二点斜向四点的细裂纹，指针停在二十三点四十七分，表链磨损。',
    versions: [
      {
        id: 'av_pocket_watch_01',
        label: '常态',
        description: '黄铜表壳，细裂纹横过表盘，指针停在 23:47。',
        genPrompt: 'macro shot of vintage brass pocket watch, cracked crystal, hands frozen at 11:47, worn chain, dark background',
      },
    ],
    images: [{ id: 'img_watch_macro', version: 'av_pocket_watch_01', role: 'other', file: 'assets/watch/macro.png' }],
  },
];

const SHOTS = [
  { seq: 1, size: '中景', camera: '固定', action: '雨夜，林深站在旧仓库铁门前，雨水顺着檐口成线落下。', dialogue: null, sfx: '雨声、远处闷雷', assets: ['subject:av_lin_shen_01', 'scene:av_warehouse_01'] },
  { seq: 2, size: '近景', camera: '手持轻晃', action: '林深抬手看表，拇指擦过表盘上的裂纹。', dialogue: '又停了。', sfx: '雨声减弱', assets: ['subject:av_lin_shen_01', 'prop:av_pocket_watch_01'] },
  { seq: 3, size: '特写', camera: '缓推', action: '怀表表盘占满画面，指针停在二十三点四十七分。', dialogue: null, sfx: '指针走动的咔哒声', assets: ['prop:av_pocket_watch_01'] },
  { seq: 4, size: '全景', camera: '横移', action: '仓库内部，堆叠的木箱与锈蚀的传送带向纵深延伸。', dialogue: null, sfx: '脚步回声', assets: ['scene:av_warehouse_01'] },
  { seq: 5, size: '中景', camera: '跟拍背影', action: '林深推门进入，手电光柱扫过一排货架。', dialogue: null, sfx: '铁门吱呀、脚步', assets: ['subject:av_lin_shen_01', 'scene:av_warehouse_01'] },
  { seq: 6, size: '近景', camera: '仰角固定', action: '林深停住脚步，侧耳听头顶传来的金属摩擦声。', dialogue: null, sfx: '金属摩擦、滴水', assets: ['subject:av_lin_shen_01'] },
  { seq: 7, size: '特写', camera: '固定俯拍', action: '地面积水上浮着一张被雨水泡软的照片。', dialogue: null, sfx: '水滴', assets: ['scene:av_warehouse_01'] },
  { seq: 8, size: '中景', camera: '环绕半圈', action: '林深弯腰拾起照片，手电光打在他的半张脸上。', dialogue: null, sfx: '衣料摩擦', assets: ['subject:av_lin_shen_01', 'scene:av_warehouse_01'] },
  { seq: 9, size: '近景', camera: '缓推至照片', action: '照片上是林深自己，穿同一件风衣；背面铅笔写着一行日期。', dialogue: null, sfx: '雨声回升', assets: ['subject:av_lin_shen_01', 'prop:av_pocket_watch_01'] },
  { seq: 10, size: '特写', camera: '固定', action: '灯忽然全灭，画面陷入黑暗，只剩怀表指针声。', dialogue: null, sfx: '电流爆响、指针咔哒', assets: ['prop:av_pocket_watch_01'] },
];

/**
 * 写入演示数据（幂等：先删同一 project 再重建）。
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function seedDemo(db) {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM projects WHERE id = ?').run(PRJ);

    db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
      PRJ, '织星演示项目 · 雨夜', NOW, NOW,
    );

    db.prepare(
      `INSERT INTO source_documents (id, project_id, filename, raw_text, content_hash, char_count, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(DOC, PRJ, '雨夜.txt', CHAPTERS.map((c) => c.content).join('\n\n'), hashText(CHAPTERS.map((c) => c.content).join('\n\n')), SCRIPT.length, NOW);

    for (const chapter of CHAPTERS) {
      db.prepare(
        `INSERT INTO chapters (id, document_id, seq, title, content, content_hash) VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(`ch_demo_${chapter.seq}`, DOC, chapter.seq, chapter.title, chapter.content, hashText(chapter.content));
    }

    db.prepare(
      `INSERT INTO episodes (id, project_id, seq, title, chapter_from, chapter_to, script_text, script_hash,
                             duration_target, aspect_ratio, resolution, source_document_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(EP1, PRJ, 1, '雨夜', 1, 3, SCRIPT, hashText(SCRIPT), 30, '16:9', '1080p', DOC, NOW, NOW);

    for (const asset of ASSETS) {
      db.prepare(
        `INSERT INTO assets (id, project_id, origin_episode_id, asset_type, name, canonical_key, description,
                             source_quote, active_version_id, source_script_hash, prompt_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        asset.id, PRJ, EP1, asset.type, asset.name, canonicalKey(asset.name), asset.description,
        asset.quote, null, hashText(SCRIPT), 'asset-extract@demo', NOW, NOW,
      );

      for (const [index, version] of asset.versions.entries()) {
        const hash = assetVersionHash(version);
        db.prepare(
          `INSERT INTO asset_versions (id, asset_id, label, seq, description, gen_prompt, content_hash,
                                       is_locked, locked_at, prompt_version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          version.id, asset.id, version.label, index + 1, version.description, version.genPrompt, hash,
          index === 0 ? 1 : 0, index === 0 ? NOW : null, 'asset-image@demo', NOW, NOW,
        );
      }

      db.prepare('UPDATE assets SET active_version_id = ? WHERE id = ?').run(asset.versions[0].id, asset.id);

      for (const image of asset.images) {
        const version = asset.versions.find((v) => v.id === image.version);
        db.prepare(
          `INSERT INTO asset_images (id, asset_version_id, role, file_path, width, height, source,
                                     is_primary, version_content_hash, job_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(image.id, image.version, image.role, image.file, 1024, 1024, 'generated',
          image.role === 'front' ? 1 : 0, assetVersionHash(version), null, NOW);
      }
    }

    // 分镜套：演示数据的这一段属于「30 秒第 1 套」
    db.prepare(
      `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, prompt_version, is_active, created_at)
       VALUES (?, ?, ?, 1, '第 1 套', 'shot-split@demo', 1, ?)`,
    ).run('set_demo_30', EP1, 30, NOW);

    db.prepare(
      `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, carry_in, carry_out,
                             source_script_hash, content_hash, prompt_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'seg_demo_01_01', 'set_demo_30', EP1, 1, '雨夜仓库 · 拾起照片', 30,
      '开场：夜色，雨。林深站在旧仓库铁门前，表停在二十三点四十七分。',
      '衔接至视频编号02：林深在黑暗中握紧怀表，手电重新亮起，光柱照向货架深处。',
      hashText(SCRIPT), '', 'shot-split@demo', NOW, NOW,
    );

    for (const shot of SHOTS) {
      db.prepare(
        `INSERT INTO shots (id, segment_id, seq, duration_ms, shot_size, camera, action, dialogue, sfx,
                            prompt, content_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `sht_demo_01_${String(shot.seq).padStart(2, '0')}`, 'seg_demo_01_01', shot.seq, 3000,
        shot.size, shot.camera, shot.action, shot.dialogue, shot.sfx,
        `${shot.size}，${shot.camera}：${shot.action}`, '', NOW, NOW,
      );
    }

    const shotRows = db.prepare('SELECT * FROM shots WHERE segment_id = ? ORDER BY seq').all('seg_demo_01_01');
    for (const shot of SHOTS) {
      const shotId = `sht_demo_01_${String(shot.seq).padStart(2, '0')}`;
      for (const binding of shot.assets) {
        const [role, versionId] = binding.split(':');
        const version = db.prepare('SELECT content_hash FROM asset_versions WHERE id = ?').get(versionId);
        db.prepare(
          'INSERT INTO shot_assets (shot_id, asset_version_id, role, asset_version_hash, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(shotId, versionId, role, version.content_hash, NOW);
      }
    }

    const segment = db.prepare('SELECT * FROM segments WHERE id = ?').get('seg_demo_01_01');
    const bindings = db
      .prepare(
        `SELECT sh.seq AS shot_seq, sa.role, sa.asset_version_id, sa.asset_version_hash
           FROM shot_assets sa JOIN shots sh ON sh.id = sa.shot_id
          WHERE sh.segment_id = ?`,
      )
      .all('seg_demo_01_01');
    db.prepare('UPDATE segments SET content_hash = ? WHERE id = ?').run(
      segmentHash(segment, shotRows, bindings),
      'seg_demo_01_01',
    );

    db.prepare(
      `INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, node_id, request_key,
                         status, progress, input_json, output_json, error_code, error_message,
                         created_at, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'job_demo_01', PRJ, EP1, 'segment', 'seg_demo_01_01', 'video_gen', 'node_seg_01_01', 'demo:video:seg_demo_01_01:v1',
      'succeeded', 100, JSON.stringify({ duration: 30, ratio: '16:9' }), JSON.stringify({ artifacts: 1 }),
      null, null, NOW - 600000, NOW - 590000, NOW - 400000,
    );

    db.prepare(
      `INSERT INTO outputs (id, job_id, episode_id, segment_id, kind, provider, provider_task_id,
                            remote_url, local_path, duration_ms, width, height, size_bytes, source_hash,
                            is_selected, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'out_demo_01_01', 'job_demo_01', EP1, 'seg_demo_01_01', 'video', 'kling', 'kl_task_demo_01',
      'https://cdn.example.com/tmp/demo_01.mp4', 'media/ep01/seg01/take01.mp4', 30000, 1920, 1080,
      48_200_000, segmentHash(segment, shotRows, bindings), 1, NOW - 400000,
    );

    db.prepare(
      `INSERT INTO import_batches (id, project_id, document_id, mode, summary_json, applied_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('imp_demo_01', PRJ, DOC, 'overwrite', JSON.stringify({ added: [1], replaced: [], deleted: [], manual_changes_lost: 0 }), NOW);

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dbPath = process.argv[2] ?? DEFAULT_DB;
  const db = openDatabase(dbPath);
  applyMigrations(db);
  seedDemo(db);
  const counts = db
    .prepare(`SELECT 'episodes' t, COUNT(*) n FROM episodes
              UNION ALL SELECT 'assets', COUNT(*) FROM assets
              UNION ALL SELECT 'asset_versions', COUNT(*) FROM asset_versions
              UNION ALL SELECT 'asset_images', COUNT(*) FROM asset_images
              UNION ALL SELECT 'segments', COUNT(*) FROM segments
              UNION ALL SELECT 'shots', COUNT(*) FROM shots
              UNION ALL SELECT 'shot_assets', COUNT(*) FROM shot_assets
              UNION ALL SELECT 'outputs', COUNT(*) FROM outputs`)
    .all();
  console.log('演示数据已写入：');
  for (const row of counts) console.log(`  ${String(row.t).padEnd(16)} ${row.n}`);
  console.log(`数据库：${dbPath}`);
  db.close();
}
