import { selectedPriorContext } from '../../read';
// 「镜」：段落与镜头。
//
// 两条底线：
// 1. 镜头是段落内部的时间轴，不是生成单位；段长 15/20/30，对应 5/7/10 镜，每镜 2–4 秒。
// 2. 任何改动（段落字段、镜头、资产绑定）都要重算 segments.content_hash，
//    否则已生成的视频不会标黄，人就会拿着旧片当新片。

import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import type {
  AssetVersionOption,
  DurationSetView,
  PendingSegmentView,
  SegmentDetail,
  SegmentSaveInput,
  SegmentSetView,
  SegmentSummary,
  ShotAssetInput,
  ShotAssetRole,
  ShotAssetView,
  ShotInput,
  ShotProvenanceView,
  ShotsBoard,
  ShotView,
} from '../../../../platform/contract';
import { getDatabase } from '../../../../platform/core/db';
import { mediaRoot } from '../../../../platform/core/media-paths';
import { effectiveScriptHash } from '../../../writing/screenplay';
import { isDefaultModes, modeSummary } from '../../contract';
import {
  CAMERA_MAX,
  MAX_CAST_PER_SHOT,
  MAX_MISSING_PER_SEGMENT,
  SHOT_LIGHTING_MAX,
  SHOT_MOOD_MAX,
  TARGETS,
} from '../../contract';
import { hashFields, segmentHash } from '../../../../../db/lib/hash.mjs';
import { loadSplitSnapshot, snapshotIssue, splitSourceStaleness } from '../../read';

const ROLES: ShotAssetRole[] = ['subject', 'prop', 'scene'];

function toSummary(row: Record<string, unknown>): SegmentSummary {
  return {
    id: String(row['id']),
    seq: Number(row['seq']),
    title: String(row['title']),
    durationTarget: Number(row['duration_target']),
    performanceMode: (row['performance_mode'] as SegmentSummary['performanceMode']) ?? 'normal',
    dialogueMode: (row['dialogue_mode'] as SegmentSummary['dialogueMode']) ?? 'locked',
    combat: Number(row['combat'] ?? 0) === 1,
    expectedShots: Number(row['expected_shots']),
    shotCount: Number(row['shot_count']),
    totalMs: Number(row['total_ms']),
    isValid: Number(row['is_valid']) === 1,
    violation: (row['violation'] as SegmentSummary['violation']) ?? null,
    stale: Number(row['stale']) === 1 || Boolean(row['sourceIssue']),
    assetCount: Number(row['asset_count'] ?? 0),
    missingAssets: parseMissing(row['missing_assets']),
  };
}

/**
 * 把任意来源的名单收敛成干净的字符串数组。
 * 库里的 JSON、模型返回的数组、界面传上来的东西都走这里：去空白、去重、限长、限量。
 */
export function asNameList(value: unknown, max = MAX_MISSING_PER_SEGMENT): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const name = typeof item === 'string' ? item.trim() : '';
    if (!name || name.length > 30 || seen.has(name)) continue;
    seen.add(name);
    if (out.length >= max) break;
    out.push(name);
  }
  return out;
}

/** missing_assets 存的是 JSON 数组字符串；读坏了按空处理，别让一条坏数据炸掉整页 */
function parseMissing(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    return asNameList(JSON.parse(value));
  } catch {
    return [];
  }
}

/**
 * 这一集三档各有多少段、多少条视频。
 * 段数只报「当前在用那一套」——一档可以有多套，全加起来会让顶部的
 * 「15 秒 · 22 段」看着像一集真有两倍内容。套数单独给出，界面自己补「2 套」。
 */
export function durationSetsOf(episodeId: string): DurationSetView[] {
  const db = getDatabase();
  const counts = new Map<number, { segmentCount: number; setCount: number }>();
  const videos = new Map<number, number>();

  for (const row of db
    .prepare(
      `SELECT st.duration_target,
              COUNT(*) AS set_count,
              COALESCE(SUM(CASE WHEN st.is_active = 1
                                THEN (SELECT COUNT(*) FROM segments s WHERE s.set_id = st.id)
                                ELSE 0 END), 0) AS active_segments
         FROM segment_sets st
        WHERE st.episode_id = ?
        GROUP BY st.duration_target`,
    )
    .all(episodeId) as Array<{ duration_target: number; set_count: number; active_segments: number }>) {
    counts.set(Number(row.duration_target), {
      segmentCount: Number(row.active_segments),
      setCount: Number(row.set_count),
    });
  }
  for (const row of db
    .prepare(
      `SELECT s.duration_target, COUNT(*) AS n
         FROM outputs o JOIN segments s ON s.id = o.segment_id
        WHERE s.episode_id = ? AND o.kind = 'video'
        GROUP BY s.duration_target`,
    )
    .all(episodeId) as Array<{ duration_target: number; n: number }>) {
    videos.set(Number(row.duration_target), Number(row.n));
  }

  return TARGETS.map((durationTarget) => ({
    durationTarget,
    segmentCount: counts.get(durationTarget)?.segmentCount ?? 0,
    videoCount: videos.get(durationTarget) ?? 0,
    setCount: counts.get(durationTarget)?.setCount ?? 0,
  }));
}

/** 这一档里的所有套，按新建顺序排（第 1 套在最左） */
export function segmentSetsOf(episodeId: string, durationTarget: number): SegmentSetView[] {
  const rows = getDatabase()
    .prepare(
      `SELECT st.id, st.seq, st.label, st.duration_target, st.prompt_version, st.is_active, st.created_at,
              (SELECT COUNT(*) FROM segments s WHERE s.set_id = st.id) AS segment_count,
              (SELECT COUNT(*) FROM outputs o
                 JOIN segments s ON s.id = o.segment_id
                WHERE s.set_id = st.id AND o.kind = 'video') AS video_count
         FROM segment_sets st
        WHERE st.episode_id = ? AND st.duration_target = ?
        ORDER BY st.seq`,
    )
    .all(episodeId, durationTarget) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row['id']),
    seq: Number(row['seq']),
    label: String(row['label']),
    durationTarget: Number(row['duration_target']),
    segmentCount: Number(row['segment_count']),
    videoCount: Number(row['video_count']),
    isActive: Number(row['is_active']) === 1,
    promptVersion: (row['prompt_version'] as string | null) ?? null,
    createdAt: Number(row['created_at']),
  }));
}

/**
 * 打开哪一套：明确指定且存在就用它，否则用标了 is_active 的，再否则用最后一套。
 * 返回 null 表示这一档一套都还没有。
 */
export function pickSet(wanted: string | null | undefined, sets: SegmentSetView[]): SegmentSetView | null {
  if (!sets.length) return null;
  if (wanted) {
    const hit = sets.find((item) => item.id === wanted);
    if (hit) return hit;
  }
  return sets.find((item) => item.isActive) ?? sets[sets.length - 1] ?? null;
}

/** 把某一套设为这一档默认打开的；同档其他套自动取消 */
export function setActiveSegmentSet(setId: string): void {
  const db = getDatabase();
  const set = db
    .prepare('SELECT id, episode_id, duration_target FROM segment_sets WHERE id = ?')
    .get(setId) as { id: string; episode_id: string; duration_target: number } | undefined;
  if (!set) throw new Error('这一套分镜不存在');

  db.exec('BEGIN');
  try {
    // 先全部取消再设新的：部分唯一索引不允许同一档同时有两套 active
    db.prepare('UPDATE segment_sets SET is_active = 0 WHERE episode_id = ? AND duration_target = ?').run(
      set.episode_id,
      set.duration_target,
    );
    db.prepare('UPDATE segment_sets SET is_active = 1 WHERE id = ?').run(setId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** 这一档还没有任何套时建一套「第 1 套」，供手写段落落脚 */
function ensureSet(episodeId: string, durationTarget: number): string {
  const db = getDatabase();
  const active = db
    .prepare(
      `SELECT id FROM segment_sets
        WHERE episode_id = ? AND duration_target = ?
        ORDER BY is_active DESC, seq DESC LIMIT 1`,
    )
    .get(episodeId, durationTarget) as { id: string } | undefined;
  if (active) return active.id;

  const id = `set_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, prompt_version, is_active, created_at)
     VALUES (?, ?, ?, 1, '第 1 套', NULL, 1, ?)`,
  ).run(id, episodeId, durationTarget, now);
  return id;
}

/** 新建一套：编号接在该档最后一套之后，并自动切到它 */
export function createSet(episodeId: string, durationTarget: number, label: string | null, promptVersion: string | null): {
  id: string;
  seq: number;
  label: string;
} {
  const db = getDatabase();
  const max = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM segment_sets WHERE episode_id = ? AND duration_target = ?')
    .get(episodeId, durationTarget) as { n: number };
  const seq = max.n + 1;
  const id = `set_${randomUUID()}`;
  const text = (label ?? '').trim().slice(0, 40) || `第 ${seq} 套`;
  const now = Date.now();

  db.prepare('UPDATE segment_sets SET is_active = 0 WHERE episode_id = ? AND duration_target = ?').run(
    episodeId,
    durationTarget,
  );
  db.prepare(
    `INSERT INTO segment_sets (id, episode_id, duration_target, seq, label, prompt_version, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(id, episodeId, durationTarget, seq, text, promptVersion, now);
  return { id, seq, label: text };
}

/**
 * 删掉一套分镜：段、镜头、绑定、视频记录跟着级联删；视频文件也要清。
 * 删的是默认打开的套时，把同档最后一套顶上去，不留「档位空着但下面有一套」的怪状态。
 */
export function deleteSegmentSet(setId: string): void {
  const db = getDatabase();
  const set = db
    .prepare('SELECT id, episode_id, duration_target, is_active FROM segment_sets WHERE id = ?')
    .get(setId) as { id: string; episode_id: string; duration_target: number; is_active: number } | undefined;
  if (!set) throw new Error('这一套分镜不存在');

  const videos = db
    .prepare(
      `SELECT o.local_path FROM outputs o JOIN segments s ON s.id = o.segment_id
        WHERE s.set_id = ? AND o.kind = 'video'`,
    )
    .all(setId) as Array<{ local_path: string | null }>;

  db.prepare('DELETE FROM segment_sets WHERE id = ?').run(setId);

  if (set.is_active === 1) {
    const next = db
      .prepare(
        `SELECT id FROM segment_sets
          WHERE episode_id = ? AND duration_target = ?
          ORDER BY seq DESC LIMIT 1`,
      )
      .get(set.episode_id, set.duration_target) as { id: string } | undefined;
    if (next) db.prepare('UPDATE segment_sets SET is_active = 1 WHERE id = ?').run(next.id);
  }

  // 库已提交再删文件，避免事务回滚后文件先没了
  for (const row of videos) {
    if (!row.local_path) continue;
    try {
      rmSync(path.join(mediaRoot(), row.local_path), { force: true });
    } catch {
      /* 被手工挪走或占用：库里已经删了，不留坏引用就行 */
    }
  }
}

/**
 * 选当前打开哪一档：明确指定就用指定的（哪怕是空档）；
 * 没指定就先用集的默认段长，默认档是空的才退到第一个有段落的档。
 */
export function pickDuration(
  wanted: number | null,
  defaultDuration: number,
  sets: DurationSetView[],
): number {
  if (Number.isInteger(wanted) && TARGETS.includes(wanted as number)) return wanted as number;
  const fallback = TARGETS.includes(defaultDuration) ? defaultDuration : 30;
  const own = sets.find((item) => item.durationTarget === fallback);
  if (own && own.segmentCount > 0) return fallback;
  const first = sets.find((item) => item.segmentCount > 0);
  return first ? first.durationTarget : fallback;
}

/** 当前套里没有写进来的段落：段号取自封存的剧情规划，原因取自最近一次任务。 */
function pendingSegmentsOfSet(rows: Array<Record<string, unknown>>): PendingSegmentView[] {
  const snapshotId = rows
    .map((row) => row['split_snapshot_id'])
    .find((value): value is string => typeof value === 'string' && value.length > 0);
  if (!snapshotId) return [];
  let snapshot: ReturnType<typeof loadSplitSnapshot>;
  try {
    snapshot = loadSplitSnapshot(snapshotId, true);
  } catch {
    return [];
  }
  const present = new Set(
    rows.map((row) => Number(row['source_index'])).filter((value) => Number.isFinite(value)),
  );
  const job = getDatabase()
    .prepare(
      `SELECT output_json FROM jobs
        WHERE kind = 'shot_split' AND json_extract(input_json, '$.snapshotId') = ?
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(snapshotId) as { output_json: string | null } | undefined;
  let errors: Array<{ seq?: unknown; message?: unknown }> = [];
  let drafts: Array<{ seq?: unknown; problem?: unknown }> = [];
  if (job?.output_json) {
    try {
      const output = JSON.parse(job.output_json) as { errors?: unknown; drafts?: unknown };
      if (Array.isArray(output.errors)) errors = output.errors as typeof errors;
      if (Array.isArray(output.drafts)) drafts = output.drafts as typeof drafts;
    } catch {
      // 老任务输出坏了就只报段号，不报原因
    }
  }
  return snapshot.blocks
    .filter((block) => !present.has(block.index))
    .map((block) => {
      const failure = errors.find((item) => Number(item.seq) === block.index);
      const draft = drafts.find((item) => Number(item.seq) === block.index);
      return {
        sourceIndex: block.index,
        preview: block.preview,
        reason:
          typeof failure?.message === 'string' && failure.message
            ? failure.message
            : typeof draft?.problem === 'string' && draft.problem
              ? draft.problem
              : null,
      };
    });
}

export function getShotsBoard(
  episodeId: string,
  durationTarget: number | null = null,
  setId: string | null = null,
): ShotsBoard {
  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, seq, title, duration_target FROM episodes WHERE id = ?')
    .get(episodeId) as
    | { id: string; seq: number; title: string; duration_target: number }
    | undefined;
  if (!episode) throw new Error('这一集不存在');

  const sets = durationSetsOf(episodeId);
  const active = pickDuration(durationTarget, episode.duration_target, sets);
  const segmentSets = segmentSetsOf(episodeId, active);
  const set = pickSet(setId, segmentSets);

  // 这一档一套都还没有：返回空段落列表，让界面走「先拆一套」的空状态
  if (!set) {
    return {
      episodeId: episode.id,
      episodeSeq: episode.seq,
      episodeTitle: episode.title,
      durationTarget: active,
      durationSets: sets,
      segmentSets,
      activeSetId: null,
      defaultDuration: episode.duration_target,
      segments: [],
      pending: [],
    };
  }

  const rows = db
    .prepare(
      `SELECT s.id, s.seq, s.title, s.duration_target,
              s.split_snapshot_id, s.source_index,
              s.performance_mode, s.dialogue_mode, s.combat, s.missing_assets,
              v.expected_shots, v.shot_count, v.total_ms, v.is_valid, v.violation,
              CASE WHEN st.script_changed = 1 OR st.asset_changed = 1 THEN 1 ELSE 0 END AS stale,
              (SELECT COUNT(*) FROM shot_assets sa
                 JOIN shots sh ON sh.id = sa.shot_id
                WHERE sh.segment_id = s.id) AS asset_count
         FROM segments s
         JOIN v_segment_validation v ON v.segment_id = s.id
    LEFT JOIN v_segment_staleness st ON st.segment_id = s.id
        WHERE s.set_id = ?
        ORDER BY s.seq`,
    )
    .all(set.id) as Array<Record<string, unknown>>;

  const sourceStale = splitSourceStaleness(episodeId).segmentIds;
  return {
    episodeId: episode.id,
    episodeSeq: episode.seq,
    episodeTitle: episode.title,
    durationTarget: active,
    durationSets: sets,
    segmentSets,
    activeSetId: set.id,
    defaultDuration: episode.duration_target,
    segments: rows.map(row => toSummary({ ...row, stale: sourceStale.has(String(row.id)) ? 1 : row.stale })),
    pending: pendingSegmentsOfSet(rows),
  };
}

function bindingsForSegment(db: ReturnType<typeof getDatabase>, segmentId: string): Array<Record<string, unknown>> {
  return db
    .prepare(
      `SELECT sh.seq AS shot_seq, sa.role, sa.asset_version_id, sa.asset_version_hash
         FROM shot_assets sa
         JOIN shots sh ON sh.id = sa.shot_id
        WHERE sh.segment_id = ?`,
    )
    .all(segmentId) as Array<Record<string, unknown>>;
}

export function recomputeSegmentHash(db: ReturnType<typeof getDatabase>, segmentId: string): void {
  const segment = db.prepare('SELECT * FROM segments WHERE id = ?').get(segmentId);
  const shots = db.prepare('SELECT * FROM shots WHERE segment_id = ? ORDER BY seq').all(segmentId);
  const bindings = bindingsForSegment(db, segmentId);
  db.prepare('UPDATE segments SET content_hash = ?, updated_at = ? WHERE id = ?').run(
    segmentHash(segment, shots, bindings),
    Date.now(),
    segmentId,
  );
}

function parseIdList(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** 把库里存的 ID 解析成界面与导出能直接读的地点、实体名、事件和原文 */
function resolveShotProvenance(
  shot: Record<string, unknown>,
  snapshot: ReturnType<typeof loadSplitSnapshot> | null,
): ShotProvenanceView | null {
  const sceneId = typeof shot['scene_id'] === 'string' && shot['scene_id'] ? shot['scene_id'] : null;
  const entityIds = parseIdList(shot['entity_ids_json']);
  const sourceSpanIds = parseIdList(shot['source_span_ids_json']);
  const beatIds = parseIdList(shot['beat_ids_json']);
  if (!sceneId && entityIds.length === 0 && sourceSpanIds.length === 0 && beatIds.length === 0) return null;

  const scene = snapshot?.facts.scenes.find((item) => item.id === sceneId) ?? null;
  const entities = entityIds.map((id) => snapshot?.facts.entities.find((item) => item.id === id)?.name ?? id);
  const beats = beatIds.map((id) => ({
    id,
    event: snapshot?.facts.beats?.find((item) => item.id === id)?.event ?? '',
  }));
  const sourceText = sourceSpanIds
    .map((id) => snapshot?.spans.find((item) => item.id === id)?.text.trim() ?? '')
    .filter(Boolean)
    .join('\n');

  return {
    sceneId,
    scene: scene?.location ?? null,
    entityIds,
    entities,
    sourceSpanIds,
    sourceText: sourceText || null,
    beatIds,
    beats,
  };
}

export function getSegmentDetail(segmentId: string): SegmentDetail | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT s.*, v.expected_shots, v.shot_count, v.total_ms, v.is_valid, v.violation,
              CASE WHEN st.script_changed = 1 OR st.asset_changed = 1 THEN 1 ELSE 0 END AS stale,
              (SELECT COUNT(*) FROM shot_assets sa
                 JOIN shots sh ON sh.id = sa.shot_id
                WHERE sh.segment_id = s.id) AS asset_count
         FROM segments s
         JOIN v_segment_validation v ON v.segment_id = s.id
    LEFT JOIN v_segment_staleness st ON st.segment_id = s.id
        WHERE s.id = ?`,
    )
    .get(segmentId) as Record<string, unknown> | undefined;
  if (!row) return null;

  let snapshot: ReturnType<typeof loadSplitSnapshot> | null = null;
  if (row['split_snapshot_id']) {
    try {
      snapshot = loadSplitSnapshot(String(row['split_snapshot_id']), true);
    } catch {
      // 快照损坏或已缺：分镜照常打开，只是没有可解析的来源
      snapshot = null;
    }
  }

  const shotRows = db
    .prepare(
      `SELECT sh.*,
              CASE WHEN EXISTS (
                SELECT 1 FROM shot_assets sa
                  JOIN asset_versions av ON av.id = sa.asset_version_id
                 WHERE sa.shot_id = sh.id AND sa.asset_version_hash <> av.content_hash
              ) THEN 1 ELSE 0 END AS stale
         FROM shots sh
        WHERE sh.segment_id = ?
        ORDER BY sh.seq`,
    )
    .all(segmentId) as Array<Record<string, unknown>>;

  const assetRows = db
    .prepare(
      `SELECT sa.shot_id, sa.role, sa.asset_version_id, sa.asset_version_hash,
              a.id AS asset_id, a.name, a.asset_type, av.label, av.content_hash
         FROM shot_assets sa
         JOIN shots sh ON sh.id = sa.shot_id
         JOIN asset_versions av ON av.id = sa.asset_version_id
         JOIN assets a ON a.id = av.asset_id
        WHERE sh.segment_id = ?
        ORDER BY a.asset_type, a.name`,
    )
    .all(segmentId) as Array<Record<string, unknown>>;

  const byShot = new Map<string, ShotAssetView[]>();
  for (const item of assetRows) {
    const list = byShot.get(String(item['shot_id'])) ?? [];
    list.push({
      assetId: String(item['asset_id']),
      assetName: String(item['name']),
      assetType: item['asset_type'] as ShotAssetView['assetType'],
      versionId: String(item['asset_version_id']),
      versionLabel: String(item['label']),
      role: item['role'] as ShotAssetRole,
      stale: String(item['asset_version_hash']) !== String(item['content_hash']),
    });
    byShot.set(String(item['shot_id']), list);
  }

  const shots: ShotView[] = shotRows.map((shot) => ({
    id: String(shot['id']),
    seq: Number(shot['seq']),
    durationMs: Number(shot['duration_ms']),
    shotSize: (shot['shot_size'] as string | null) ?? null,
    camera: (shot['camera'] as string | null) ?? null,
    lighting: (shot['lighting'] as string | null) ?? null,
    mood: (shot['mood'] as string | null) ?? null,
    action: String(shot['action']),
    dialogue: (shot['dialogue'] as string | null) ?? null,
    sfx: (shot['sfx'] as string | null) ?? null,
    provenance: resolveShotProvenance(shot, snapshot),
    updatedAt: Number(shot['updated_at']),
    assets: byShot.get(String(shot['id'])) ?? [],
    stale: Number(shot['stale']) === 1,
  }));

  let provenance: SegmentDetail['provenance'] = null;
  if (snapshot) {
    const index = Number(row['source_index']);
    const block = snapshot.blocks.find((item) => item.index === index);
    const facts = snapshot.facts.blocks.find((item) => item.index === index);
    const priorContext = selectedPriorContext(snapshot.priorContext, snapshot.facts, snapshot.facts.blocks.find(item => item.index === index));
    provenance = { priorContext, snapshotId: snapshot.id, sourceIndex: index,
      sourceText: snapshot.spans.filter((span) => block?.sourceSpanIds?.includes(span.id)).map((span) => span.text.trim()).join('\n'),
      locations: snapshot.facts.scenes.filter((scene) => facts?.sceneIds.includes(scene.id)).map((scene) => scene.location ?? '地点待确定'),
      entities: snapshot.facts.entities.filter((entity) => facts?.entityIds.includes(entity.id)).map((entity) => entity.name),
      sourceIssue: snapshotIssue(snapshot),
    };
  }
  return {
    ...toSummary({ ...row, sourceIssue: provenance?.sourceIssue }),
    provenance,
    episodeId: String(row['episode_id']),
    carryIn: (row['carry_in'] as string | null) ?? null,
    carryOut: (row['carry_out'] as string | null) ?? null,
    combatBible: (row['combat_bible'] as string | null) ?? null,
    soundscape: (row['soundscape'] as string | null) ?? null,
    music: (row['music'] as string | null) ?? null,
    promptVersion: (row['prompt_version'] as string | null) ?? null,
    updatedAt: Number(row['updated_at']),
    shots,
  };
}

export function createSegment(episodeId: string, durationTarget: number): SegmentDetail {
  const db = getDatabase();
  if (!TARGETS.includes(durationTarget)) throw new Error('段长只能是 8 / 10 / 12 / 15 / 20 / 30 秒');

  const episode = db
    .prepare('SELECT id, script_hash, screenplay_hash, duration_target FROM episodes WHERE id = ?')
    .get(episodeId) as
    | { id: string; script_hash: string | null; screenplay_hash: string | null; duration_target: number }
    | undefined;
  if (!episode) throw new Error('这一集不存在');

  const setId = ensureSet(episodeId, durationTarget);
  const max = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM segments WHERE set_id = ?')
    .get(setId) as { n: number };
  const seq = max.n + 1;
  const now = Date.now();
  const id = `seg_${randomUUID()}`;

  db.prepare(
    `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, carry_in, carry_out,
                           source_script_hash, content_hash, prompt_version,
                           performance_mode, dialogue_mode, combat, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, '', NULL, 'normal', 'locked', 0, ?, ?)`,
  ).run(id, setId, episodeId, seq, `第 ${seq} 段`, durationTarget, effectiveScriptHash(episode), now, now);

  recomputeSegmentHash(db, id);

  const detail = getSegmentDetail(id);
  if (!detail) throw new Error('段落创建失败');
  return detail;
}

export function textOrNull(value: string | null | undefined, max: number, field: string): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) throw new Error(`${field}太长了（最多 ${max} 字）`);
  return text;
}

interface NormalizedShot {
  id?: string;
  seq: number;
  durationMs: number;
  shotSize: string | null;
  camera: string | null;
  lighting: string | null;
  mood: string | null;
  action: string;
  dialogue: string | null;
  sfx: string | null;
  /** 这一镜画面里的资产名；写库时按名字绑到 shot_assets */
  cast: string[];
  /** 模型点名但当时资产库没有的名字；检查层命中别名后按它精确补绑定 */
  wanted: string[];
}

/** 自动拆分落库时带上的每镜来源；人工保存不传，已有镜头保持原值 */
interface ShotProvenanceInput {
  sceneId?: string | null;
  entityIds?: string[];
  sourceSpanIds?: string[];
  beatIds?: string[];
}

/** 手动保存与自动写入共用一套镜头校验：两处各写一份迟早会走偏 */
export function normalizeShots(list: unknown): NormalizedShot[] {
  if (!Array.isArray(list)) throw new Error('镜头列表不合法');
  if (list.length > 50) throw new Error('一个段落最多 50 个镜头');

  return list.map((raw, index) => {
    const shot = (raw ?? {}) as ShotInput;
    const durationMs = Number(shot.durationMs);
    if (!Number.isInteger(durationMs) || durationMs < 2000 || durationMs > 4000) {
      throw new Error(`第 ${index + 1} 镜的时长必须在 2–4 秒之间`);
    }
    return {
      id: typeof shot.id === 'string' && shot.id ? shot.id : undefined,
      seq: index + 1,
      durationMs,
      shotSize: textOrNull(shot.shotSize, 30, '景别'),
      // 和拆镜那边共用同一个上限：以前两处各写一个数，拆的时候收下、存的时候拦下
      camera: textOrNull(shot.camera, CAMERA_MAX, '机位 / 运动'),
      lighting: textOrNull(shot.lighting, SHOT_LIGHTING_MAX, '光线'),
      mood: textOrNull(shot.mood, SHOT_MOOD_MAX, '情绪'),
      action: String(shot.action ?? '').trim(),
      dialogue: textOrNull(shot.dialogue, 500, '对白'),
      sfx: textOrNull(shot.sfx, 300, '音效'),
      cast: asNameList(shot.cast, MAX_CAST_PER_SHOT),
      wanted: asNameList(shot.wanted, MAX_MISSING_PER_SEGMENT),
    };
  });
}

export function insertShot(
  db: ReturnType<typeof getDatabase>,
  segmentId: string,
  shot: NormalizedShot,
  now: number,
  provenance?: ShotProvenanceInput | null,
): string {
  const contentHash = hashFields({
    duration_ms: shot.durationMs,
    shot_size: shot.shotSize,
    camera: shot.camera,
    lighting: shot.lighting,
    mood: shot.mood,
    action: shot.action,
    dialogue: shot.dialogue,
    sfx: shot.sfx,
  });

  const shotId = `sht_${randomUUID()}`;
  db.prepare(
    `INSERT INTO shots (id, segment_id, seq, duration_ms, shot_size, camera, lighting, mood, action,
                        dialogue, sfx, scene_id, entity_ids_json, source_span_ids_json, beat_ids_json,
                        content_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    shotId,
    segmentId,
    shot.seq,
    shot.durationMs,
    shot.shotSize,
    shot.camera,
    shot.lighting,
    shot.mood,
    shot.action,
    shot.dialogue,
    shot.sfx,
    provenance?.sceneId ?? null,
    JSON.stringify(provenance?.entityIds ?? []),
    JSON.stringify(provenance?.sourceSpanIds ?? []),
    JSON.stringify(provenance?.beatIds ?? []),
    contentHash,
    now,
    now,
  );
  return shotId;
}

export function saveSegment(segmentId: string, input: SegmentSaveInput): SegmentDetail {
  const db = getDatabase();
  const segment = db
    .prepare('SELECT id, episode_id, duration_target FROM segments WHERE id = ?')
    .get(segmentId) as { id: string; episode_id: string; duration_target: number } | undefined;
  if (!segment) throw new Error('这个段落不存在');

  const title = String(input.title ?? '').trim();
  if (!title) throw new Error('段落标题不能为空');
  if (title.length > 80) throw new Error('段落标题最多 80 字');
  if (!TARGETS.includes(input.durationTarget)) throw new Error('段长只能是 8 / 10 / 12 / 15 / 20 / 30 秒');
  // 段长是「档」的键：在段落里改会把它挪到另一档，还可能撞上那一档的同号段落
  if (input.durationTarget !== segment.duration_target) {
    throw new Error('段长属于整档，要换请在分镜页顶部切换段长后重拆');
  }

  const shots = normalizeShots(input.shots);

  const existing = db.prepare('SELECT id FROM shots WHERE segment_id = ?').all(segmentId) as Array<{ id: string }>;
  const existingIds = new Set(existing.map((row) => row.id));
  const kept = new Set<string>();

  for (const shot of shots) {
    if (!shot.id) continue;
    if (!existingIds.has(shot.id)) throw new Error('镜头不属于这个段落，请刷新后重试');
    if (kept.has(shot.id)) throw new Error('镜头重复提交');
    kept.add(shot.id);
  }

  const now = Date.now();

  db.exec('BEGIN');
  try {
    for (const row of existing) {
      if (!kept.has(row.id)) db.prepare('DELETE FROM shots WHERE id = ?').run(row.id);
    }

    // 先整体挪开序号，避免「10 → 9」这类重排撞上 UNIQUE(segment_id, seq)
    db.prepare('UPDATE shots SET seq = seq + 10000 WHERE segment_id = ?').run(segmentId);

    for (const shot of shots) {
      const contentHash = hashFields({
        duration_ms: shot.durationMs,
        shot_size: shot.shotSize,
        camera: shot.camera,
        lighting: shot.lighting,
        mood: shot.mood,
        action: shot.action,
        dialogue: shot.dialogue,
        sfx: shot.sfx,
      });

      if (shot.id) {
        db.prepare(
          `UPDATE shots
              SET seq = ?, duration_ms = ?, shot_size = ?, camera = ?, lighting = ?, mood = ?, action = ?,
                  dialogue = ?, sfx = ?, content_hash = ?, updated_at = ?
            WHERE id = ?`,
        ).run(
          shot.seq,
          shot.durationMs,
          shot.shotSize,
          shot.camera,
          shot.lighting,
          shot.mood,
          shot.action,
          shot.dialogue,
          shot.sfx,
          contentHash,
          now,
          shot.id,
        );
      } else {
        insertShot(db, segmentId, shot, now);
      }
    }

    db.prepare(
      `UPDATE segments
          SET title = ?, duration_target = ?, carry_in = ?, carry_out = ?, combat_bible = ?,
              soundscape = ?, music = ?, updated_at = ?
        WHERE id = ?`,
    ).run(
      title,
      input.durationTarget,
      textOrNull(input.carryIn, 1000, '承上'),
      textOrNull(input.carryOut, 1000, '衔接'),
      textOrNull(input.combatBible, 4000, '武戏设定'),
      textOrNull(input.soundscape, 1200, '音景'),
      textOrNull(input.music, 800, '配乐'),
      now,
      segmentId,
    );

    recomputeSegmentHash(db, segmentId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const detail = getSegmentDetail(segmentId);
  if (!detail) throw new Error('段落保存后读取失败');
  return detail;
}

export function deleteSegment(segmentId: string): void {
  const db = getDatabase();
  const row = db.prepare('SELECT id FROM segments WHERE id = ?').get(segmentId);
  if (!row) throw new Error('这个段落不存在');
  db.prepare('DELETE FROM segments WHERE id = ?').run(segmentId);
}

export function setShotAssets(shotId: string, assets: ShotAssetInput[]): SegmentDetail {
  const db = getDatabase();
  const shot = db
    .prepare(
      `SELECT sh.id, sh.segment_id, e.project_id
         FROM shots sh
         JOIN segments s ON s.id = sh.segment_id
         JOIN episodes e ON e.id = s.episode_id
        WHERE sh.id = ?`,
    )
    .get(shotId) as { id: string; segment_id: string; project_id: string } | undefined;
  if (!shot) throw new Error('这个镜头不存在');
  if (!Array.isArray(assets)) throw new Error('资产列表不合法');
  if (assets.length > 20) throw new Error('一个镜头最多绑定 20 个资产');

  const seen = new Set<string>();
  const rows = assets.map((item) => {
    if (!ROLES.includes(item.role)) throw new Error('资产角色不合法');
    const version = db
      .prepare(
        `SELECT av.id, av.content_hash, a.project_id, a.id AS asset_id
           FROM asset_versions av JOIN assets a ON a.id = av.asset_id
          WHERE av.id = ?`,
      )
      .get(item.versionId) as
      | { id: string; content_hash: string; project_id: string; asset_id: string }
      | undefined;
    if (!version) throw new Error('选择的资产造型不存在');
    if (version.project_id !== shot.project_id) throw new Error('不能绑定其他项目的资产');

    const key = `${version.id}:${item.role}`;
    if (seen.has(key)) throw new Error('同一个资产造型重复绑定');
    seen.add(key);

    return { versionId: version.id, hash: version.content_hash, role: item.role };
  });

  const now = Date.now();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM shot_assets WHERE shot_id = ?').run(shotId);
    for (const row of rows) {
      db.prepare(
        'INSERT INTO shot_assets (shot_id, asset_version_id, role, asset_version_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(shotId, row.versionId, row.role, row.hash, now);
    }
    db.prepare('UPDATE shots SET updated_at = ? WHERE id = ?').run(now, shotId);
    recomputeSegmentHash(db, shot.segment_id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const detail = getSegmentDetail(shot.segment_id);
  if (!detail) throw new Error('绑定后读取段落失败');
  return detail;
}

export function listAssetVersions(projectId: string): AssetVersionOption[] {
  const db = getDatabase();
  return db
    .prepare(
      `SELECT a.id AS asset_id, a.name, a.asset_type, v.id AS version_id, v.label, v.is_locked
         FROM assets a
         JOIN asset_versions v ON v.asset_id = a.id
        WHERE a.project_id = ?
        ORDER BY CASE a.asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END,
                 a.name, v.seq`,
    )
    .all(projectId)
    .map((row) => {
      const item = row as Record<string, unknown>;
      return {
        assetId: String(item['asset_id']),
        assetName: String(item['name']),
        assetType: item['asset_type'] as AssetVersionOption['assetType'],
        versionId: String(item['version_id']),
        versionLabel: String(item['label']),
        isLocked: Number(item['is_locked']) === 1,
      };
    });
}

function seconds(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000}秒` : `${(ms / 1000).toFixed(1)}秒`;
}

function trimTail(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/[。；;，,、\s]+$/u, '')
    .trim();
}

function cell(value: string | null | undefined): string {
  const text = (value ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
  return text || '—';
}

/** 导出用：分镜表的 Markdown 表达。一次只导一档，数据仍以数据库为准。 */
export function buildShotsMarkdown(
  episodeId: string,
  durationTarget: number,
): { text: string; segmentCount: number } {
  const db = getDatabase();
  if (!TARGETS.includes(durationTarget)) throw new Error('段长只能是 8 / 10 / 12 / 15 / 20 / 30 秒');
  const episode = db
    .prepare('SELECT id, seq, title FROM episodes WHERE id = ?')
    .get(episodeId) as { id: string; seq: number; title: string } | undefined;
  if (!episode) throw new Error('这一集不存在');

  // 一档可能有多套：导出当前打开的那一套，不要把几套混在一份稿子里
  const set = pickSet(null, segmentSetsOf(episodeId, durationTarget));
  const segments = set
    ? (db.prepare('SELECT * FROM segments WHERE set_id = ? ORDER BY seq').all(set.id) as Array<
        Record<string, unknown>
      >)
    : [];

  // 同一档的多段通常共用一个快照：按 snapshotId 缓存，避免每段重复解析
  const snapshotCache = new Map<string, ReturnType<typeof loadSplitSnapshot> | null>();
  const snapshotOf = (id: string): ReturnType<typeof loadSplitSnapshot> | null => {
    if (snapshotCache.has(id)) return snapshotCache.get(id) ?? null;
    try {
      const snapshot = loadSplitSnapshot(id, true);
      snapshotCache.set(id, snapshot);
      return snapshot;
    } catch {
      snapshotCache.set(id, null);
      return null;
    }
  };

  const lines: string[] = [
    `# 第 ${episode.seq} 集 · ${episode.title} · ${durationTarget} 秒版${set ? ` · ${set.label}` : ''}`,
    '',
  ];

  for (const segment of segments) {
    const seq = Number(segment['seq']);
    lines.push(`## 视频编号${String(seq).padStart(2, '0')}｜${String(segment['title'])}`);

    const carryIn = String(segment['carry_in'] ?? '').replace(/^←?承上[：:]\s*/u, '').trim();
    if (carryIn) lines.push(`←承上：${carryIn}`);

    const assets = db
      .prepare(
        `SELECT sa.role, a.name
           FROM shot_assets sa
           JOIN shots sh ON sh.id = sa.shot_id
           JOIN asset_versions av ON av.id = sa.asset_version_id
           JOIN assets a ON a.id = av.asset_id
          WHERE sh.segment_id = ?
          GROUP BY sa.role, a.id
          ORDER BY a.name`,
      )
      .all(String(segment['id'])) as Array<{ role: string; name: string }>;

    const roles: Array<{ key: string; label: string }> = [
      { key: 'scene', label: '场景' },
      { key: 'subject', label: '人物' },
      { key: 'prop', label: '道具' },
    ];
    for (const role of roles) {
      const names = assets.filter((item) => item.role === role.key).map((item) => item.name);
      if (names.length) lines.push(`${role.label}：${names.join('、')}`);
    }

    lines.push(`总时长：${Number(segment['duration_target'])}秒`);

    // 非默认模式要写进导出稿：同一份分镜，Q 版头面与自然表演拍出来不是一回事
    const modes = {
      performanceMode: String(segment['performance_mode'] ?? 'normal'),
      dialogueMode: String(segment['dialogue_mode'] ?? 'locked'),
      combat: Number(segment['combat'] ?? 0) === 1,
    };
    if (!isDefaultModes(modes)) lines.push(`模式：${modeSummary(modes)}`);

    // 拆镜时要用、但资产库里没有的名字：导出的稿子也要带着，免得补建这件事只存在于界面里
    const missing = parseMissing(segment['missing_assets']);
    if (missing.length) lines.push(`缺资产：${missing.join('、')}`);

    const snapshot = segment['split_snapshot_id'] ? snapshotOf(String(segment['split_snapshot_id'])) : null;
    if (snapshot) {
      const index = Number(segment['source_index']);
      const block = snapshot.blocks.find((item) => item.index === index);
      const facts = snapshot.facts.blocks.find((item) => item.index === index);
      const sourceText = snapshot.spans
        .filter((span) => block?.sourceSpanIds?.includes(span.id))
        .map((span) => span.text.trim())
        .join('\n');
      if (sourceText) {
        lines.push('原文依据：');
        for (const line of sourceText.split('\n')) lines.push(`> ${line}`);
      }
      const locations = snapshot.facts.scenes
        .filter((scene) => facts?.sceneIds.includes(scene.id))
        .map((scene) => scene.location ?? '地点待确定');
      if (locations.length) lines.push(`场景：${locations.join('、')}`);
      const entities = snapshot.facts.entities
        .filter((entity) => facts?.entityIds.includes(entity.id))
        .map((entity) => entity.name);
      if (entities.length) lines.push(`人物：${entities.join('、')}`);
    }
    const soundscape = String(segment['soundscape'] ?? '').trim();
    if (soundscape) lines.push(`音景：${soundscape}`);
    const music = String(segment['music'] ?? '').trim();
    if (music) lines.push(`画外配乐：${music}`);
    const combatBible = String(segment['combat_bible'] ?? '').trim();
    if (combatBible) {
      lines.push('武戏设定：');
      for (const line of combatBible.split('\n')) {
        if (line.trim()) lines.push(`> ${line.trim()}`);
      }
    }

    lines.push('| 镜号 | 时长 | 景别 / 机位 / 运动 | 光线 / 情绪 | 画面与动作 | 资产 | 对白 / 音效 | 依据 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');

    const shots = db
      .prepare('SELECT * FROM shots WHERE segment_id = ? ORDER BY seq')
      .all(String(segment['id'])) as Array<Record<string, unknown>>;

    const castByShot = new Map<string, string[]>();
    const castRows = db
      .prepare(
        `SELECT sa.shot_id, a.name
           FROM shot_assets sa
           JOIN shots sh ON sh.id = sa.shot_id
           JOIN asset_versions av ON av.id = sa.asset_version_id
           JOIN assets a ON a.id = av.asset_id
          WHERE sh.segment_id = ?
          ORDER BY CASE a.asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, a.name`,
      )
      .all(String(segment['id'])) as Array<{ shot_id: string; name: string }>;
    for (const row of castRows) {
      const list = castByShot.get(row.shot_id) ?? [];
      list.push(row.name);
      castByShot.set(row.shot_id, list);
    }

    const sourceIds: string[] = [];
    for (const shot of shots) {
      const sound = [
        shot['dialogue'] ? `对白：${trimTail(String(shot['dialogue']))}` : '',
        shot['sfx'] ? `音效：${trimTail(String(shot['sfx']))}` : '',
      ]
        .filter(Boolean)
        .join('；');
      const camera = [shot['shot_size'], shot['camera']].filter(Boolean).join(' / ');
      const atmosphere = [
        shot['lighting'] ? `光线：${trimTail(String(shot['lighting']))}` : '',
        shot['mood'] ? `情绪：${trimTail(String(shot['mood']))}` : '',
      ].filter(Boolean).join('；');
      // 资产列写成 @名字：和可可的分镜稿同一个记法，也方便把某一行单独粘给别的工具
      const cast = (castByShot.get(String(shot['id'])) ?? []).map((name) => `@${name}`);
      const source = resolveShotProvenance(shot, snapshot);
      const sourceBrief = source
        ? [source.scene ?? '地点待确定', source.entities.join('、'), source.beats.find((beat) => beat.event)?.event]
            .filter(Boolean)
            .join(' · ')
        : '';
      const seqLabel = String(Number(shot['seq'])).padStart(2, '0');
      if (source) {
        sourceIds.push(
          `${seqLabel} → scene:${source.sceneId ?? '—'}｜entity:${source.entityIds.join(',') || '—'}｜beat:${
            source.beatIds.join(',') || '—'
          }｜span:${source.sourceSpanIds.join(',') || '—'}`,
        );
      }
      lines.push(
        `| ${seqLabel} | ${seconds(Number(shot['duration_ms']))} | ${cell(
          camera,
        )} | ${cell(atmosphere)} | ${cell(String(shot['action']))} | ${cell(cast.join(' '))} | ${cell(sound)} | ${cell(
          trimTail(sourceBrief) || '—',
        )} |`,
      );
    }

    if (sourceIds.length) {
      lines.push('');
      lines.push('依据编号：');
      for (const line of sourceIds) lines.push(line);
    }

    const carryOut = String(segment['carry_out'] ?? '')
      .replace(/^←?衔接至视频编号\d+[：:]\s*/u, '')
      .trim();
    if (carryOut) lines.push(`←衔接至视频编号${String(seq + 1).padStart(2, '0')}：${carryOut}`);
    lines.push('');
  }

  const text = `${lines.join('\n').trimEnd()}\n`;
  return { text, segmentCount: segments.length };
}
