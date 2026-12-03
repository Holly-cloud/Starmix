// 拆镜落库：把确认后的草稿写成分镜套并绑定资产版本。
// 属于拆镜域；段/镜头的存储原语见同域的 shots.ts。
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import type { SplitApplyInput, SplitApplyResult, SplitCheckResult, SplitItemInput } from "../../../platform/contract";
import { getDatabase } from "../../../platform/core/db";
import { mediaRoot } from '../../../platform/core/media-paths';
import { appendAliasInTransaction, buildAliasIndex, hasAliasHit, listAliasAssets, resolveAlias } from '../../asset';
import { asNameList, createSet, insertShot, normalizeShots, pickSet, recomputeSegmentHash, segmentSetsOf, textOrNull } from "./shots";
import { TARGETS, expectedShots } from "./split.mjs";
import { isDialogueMode, isPerformanceMode } from "./modes.mjs";
import { runChecks } from "./validate.mjs";
import type { CheckRule } from "./validate.mjs";
import { validatePlannedDraft, validateSplitCoverage } from "./validate.mjs";
import { assertSnapshotCurrent, loadSplitSnapshot } from "./split-snapshots";

function validateSnapshotItems(
  snapshot: ReturnType<typeof loadSplitSnapshot>,
  items: SplitItemInput[],
  options: { allowPartial: boolean },
): void {
  validateSplitCoverage(items, snapshot.blocks, snapshot.id, { allowPartial: options.allowPartial });
  for (const item of items) {
    const block = snapshot.blocks.find((entry) => entry.index === item.sourceIndex)!;
    const facts = snapshot.facts.blocks.find((entry) => entry.index === item.sourceIndex)!;
    if (item.durationTarget !== snapshot.durationTarget || item.performanceMode !== snapshot.performanceMode || item.dialogueMode !== snapshot.dialogueMode || item.combat !== snapshot.combat) throw new Error('分镜参数与本次规划不同');
    if (item.carryIn !== facts.openingState || item.carryOut !== facts.closingState) throw new Error('承接与已确认的剧情规划不同，请重新核对');
    const errors = validatePlannedDraft(item, facts, { ...block, sourceSpanIds: block.sourceSpanIds! }, snapshot.facts, snapshot.assets);
    const issues = runChecks(snapshot.skill.checks as CheckRule[] | null, {
      title: item.title, shots: item.shots.map((shot, index) => ({ ...shot, seq: index + 1 })),
    }, { expectedShots: expectedShots(snapshot.durationTarget),
      targetMs: snapshot.durationTarget * 1000, assetNames: snapshot.assets.map((asset) => asset.name), shotSizes: ['远景', '全景', '中景', '近景', '特写', '大特写', '超远景'] });
    errors.push(...issues.filter((issue) => issue.level === 'must').map((issue) => issue.message));
    if (item.shots.length !== expectedShots(snapshot.durationTarget) || item.shots.reduce((sum, shot) => sum + shot.durationMs, 0) !== snapshot.durationTarget * 1000) errors.push('镜数或总时长不符合交付要求');
    if (errors.length) throw new Error('第 ' + item.sourceIndex + ' 段尚未通过核验：' + errors.slice(0, 4).join('；'));
  }
}

function prepareSplitItem(item: SplitItemInput, durationTarget: number, label: number) {
  const title = String(item.title ?? '').trim();
  if (!title) throw new Error(`第 ${label} 段没有标题`);
  if (title.length > 80) throw new Error(`第 ${label} 段的标题超过 80 字`);
  if (item.durationTarget !== durationTarget) {
    throw new Error(`第 ${label} 段的段长与本次拆分不一致`);
  }

  // 老调用方不带模式时按默认值落库；带了但不合法就拒绝，别把错值写进去
  const performanceMode = item.performanceMode ?? 'normal';
  const dialogueMode = item.dialogueMode ?? 'locked';
  if (!isPerformanceMode(performanceMode)) throw new Error(`第 ${label} 段的表演模式不合法`);
  if (!isDialogueMode(dialogueMode)) throw new Error(`第 ${label} 段的台词模式不合法`);

  const shots = normalizeShots(item.shots);
  if (shots.length === 0) throw new Error(`第 ${label} 段没有镜头`);

  return {
    sourceIndex: item.sourceIndex!,
    provenance: item.shots.map((shot) => ({ sceneId: shot.sceneId, entityIds: shot.entityIds, sourceSpanIds: shot.sourceSpanIds, beatIds: shot.beatIds })),
    title,
    carryIn: textOrNull(item.carryIn, 1000, '承上'),
    carryOut: textOrNull(item.carryOut, 1000, '衔接'),
    performanceMode,
    dialogueMode,
    combat: Boolean(item.combat),
    promptVersion: item.promptVersion ?? null,
    missing: asNameList(item.missing),
    combatBible: textOrNull(item.combatBible, 4000, '武戏设定'),
    soundscape: textOrNull(item.soundscape, 1200, '音景'),
    music: textOrNull(item.music, 800, '配乐'),
    shots,
  };
}

type PreparedSplitItem = ReturnType<typeof prepareSplitItem>;

function insertPreparedSplitItem(params: {
  db: ReturnType<typeof getDatabase>;
  snapshot: ReturnType<typeof loadSplitSnapshot>;
  setId: string;
  episodeId: string;
  sourceHash: string;
  now: number;
  seq: number;
  item: PreparedSplitItem;
  aliasIndex: ReturnType<typeof buildAliasIndex>;
  entityAssetId: (entityId: string) => string | null;
  bindableAsset: (assetId: string) => unknown;
}): string {
  const { db, snapshot, setId, episodeId, sourceHash, now, seq, item, aliasIndex, entityAssetId, bindableAsset } = params;
  const segmentId = `seg_${randomUUID()}`;
  db.prepare(
    `INSERT INTO segments (id, set_id, episode_id, seq, title, duration_target, carry_in, carry_out,
                           source_script_hash, source_kind, content_hash, prompt_version,
                           performance_mode, dialogue_mode, combat, missing_assets, combat_bible,
                           soundscape, music,
                           created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    segmentId,
    setId,
    episodeId,
    seq,
    item.title,
    snapshot.durationTarget,
    item.carryIn,
    item.carryOut,
    sourceHash,
    snapshot.source,
    item.promptVersion,
    item.performanceMode,
    item.dialogueMode,
    item.combat ? 1 : 0,
    // 已经被资产名/别名认领的名字不再算缺失，避免分镜页反复提示
    JSON.stringify(item.missing.filter((name) => !hasAliasHit(aliasIndex, name))),
    item.combatBible,
    item.soundscape,
    item.music,
    now,
    now,
  );

  for (const [shotIndex, shot] of item.shots.entries()) {
    const shotId = insertShot(db, segmentId, shot, now);
    const provenance = item.provenance[shotIndex];
    const entityIds = new Set(provenance.entityIds ?? []);
    const assetIds = new Set<string>();
    for (const entityId of entityIds) {
      const assetId = entityAssetId(entityId);
      if (assetId) assetIds.add(assetId);
    }
    // 每镜点名的名字命中别名时补绑定。这类资产没有 entity 依据，
    // 是本需求的有意扩展：让「同一事物的不同叫法」也能挂上造型。
    for (const name of shot.wanted) {
      const hit = resolveAlias(aliasIndex, name);
      if (hit && bindableAsset(hit.assetId)) assetIds.add(hit.assetId);
    }
    for (const asset of snapshot.assets.filter((entry) => assetIds.has(entry.id) && entry.versionId && entry.versionHash)) {
      db.prepare('INSERT OR IGNORE INTO shot_assets (shot_id, asset_version_id, role, asset_version_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(shotId, asset.versionId, asset.type === 'character' ? 'subject' : asset.type === 'scene' ? 'scene' : 'prop', asset.versionHash, now);
    }
    db.prepare('UPDATE shots SET source_json = ? WHERE id = ?').run(JSON.stringify(provenance), shotId);
  }
  db.prepare('UPDATE segments SET split_snapshot_id = ?, source_index = ? WHERE id = ?').run(snapshot.id, item.sourceIndex, segmentId);
  // 必须在绑定之后再算指纹：绑定关系进 segments.content_hash，换过造型的旧视频才标黄
  recomputeSegmentHash(db, segmentId);
  return segmentId;
}

/**
 * 自动拆分的落库入口。
 *
 * 两种写法（用户 2026-11-06 要求）：
 * - new：另存一套，旧套原样留着，可以切回去比；默认就是这一种，不轻易毁掉已有分镜。
 * - replace：覆盖某一套（不指定就覆盖当前在用的那套），该套下的旧视频连文件一起清掉。
 *
 * 只影响「这一集 + 这个段长」，其他档不动。覆盖前界面已经在准备页列出「几段、几条视频」，
 * 这里不再二次拦截。
 */
export function applySplit(input: SplitApplyInput): SplitApplyResult {
  const db = getDatabase();
  const episode = db
    .prepare('SELECT id, project_id, script_hash, screenplay_hash FROM episodes WHERE id = ?')
    .get(input.episodeId) as
    | { id: string; project_id: string; script_hash: string | null; screenplay_hash: string | null }
    | undefined;
  if (!episode) throw new Error('这一集不存在');
  if (!TARGETS.includes(input.durationTarget)) throw new Error('段长只能是 8 / 10 / 12 / 15 / 20 / 30 秒');
  if (!Array.isArray(input.items) || input.items.length === 0) throw new Error('没有可以写入的段落');
  if (input.items.length > 60) throw new Error('一次最多写入 60 段');
  if (!input.snapshotId) throw new Error('这份草稿没有固定的剧情依据，请先重新分析剧情');
  const snapshot = loadSplitSnapshot(input.snapshotId, true);
  if (snapshot.episodeId !== input.episodeId || snapshot.durationTarget !== input.durationTarget) throw new Error('这份规划不属于当前集或段长');
  assertSnapshotCurrent(snapshot);
  const allowPartial = input.allowPartial === true;
  if (allowPartial && input.mode === 'replace') throw new Error('部分草稿只能另存一套，不能覆盖已有分镜');
  validateSnapshotItems(snapshot, input.items, { allowPartial });
  // 检查层传来的别名：冲突与泛称已由检查层校验，这里只做形状与数量兜底
  const aliasAssignments = (Array.isArray(input.aliasAssignments) ? input.aliasAssignments : [])
    .filter(
      (item) =>
        typeof item?.assetId === 'string' &&
        typeof item?.alias === 'string' &&
        Boolean(item.alias.trim()) &&
        item.alias.trim().length <= 30,
    )
    .slice(0, 20);
  const emptyCheck: SplitCheckResult = { status: 'skipped', matched: [], unresolved: [], warning: null };

  const prepared = input.items.map((item, index) => prepareSplitItem(item, input.durationTarget, index + 1));

  // replace 必须落在某一套上；这一档还没有套时退回 new
  const currentSets = segmentSetsOf(input.episodeId, input.durationTarget);
  const target = input.mode === 'replace' ? pickSet(input.setId ?? null, currentSets) : null;

  const existing = target
    ? (db.prepare('SELECT COUNT(*) AS n FROM segments WHERE set_id = ?').get(target.id) as { n: number })
    : { n: 0 };

  const oldVideos = target
    ? (db
        .prepare(
          `SELECT o.local_path
             FROM outputs o JOIN segments s ON s.id = o.segment_id
            WHERE s.set_id = ? AND o.kind = 'video'`,
        )
        .all(target.id) as Array<{ local_path: string | null }>)
    : [];

  const now = Date.now();
  const sourceHash = snapshot.sourceHash;
  const promptVersion = prepared[0]?.promptVersion ?? null;

  // 资产绑定使用已确认快照里的实体与造型版本。
  let setRef: { id: string; seq: number; label: string };

  db.exec('BEGIN');
  try {
    assertSnapshotCurrent(snapshot);
    // 别名与分镜同事务：任意一步失败都不留下「别名写了、分镜没写」的半截状态
    for (const assignment of aliasAssignments) {
      appendAliasInTransaction(db, assignment.assetId, assignment.alias.trim(), now);
    }
    // 事务内的最新别名视图；命中别名时仍要确认造型版本与快照一致
    const aliasIndex = buildAliasIndex(listAliasAssets(episode.project_id));
    const live = new Map(
      (
        db
          .prepare(
            `SELECT a.id, a.active_version_id AS versionId, v.content_hash AS hash
               FROM assets a LEFT JOIN asset_versions v ON v.id = a.active_version_id
              WHERE a.project_id = ?`,
          )
          .all(episode.project_id) as Array<{ id: string; versionId: string | null; hash: string | null }>
      ).map((row) => [row.id, row]),
    );
    const bindableAsset = (assetId: string) => {
      const asset = snapshot.assets.find((entry) => entry.id === assetId);
      const current = live.get(assetId);
      return asset && asset.versionId && asset.versionHash && current?.versionId === asset.versionId && current?.hash === asset.versionHash
        ? asset
        : null;
    };
    const entityAssetId = (entityId: string): string | null => {
      const entity = snapshot.facts.entities.find((entry) => entry.id === entityId);
      if (!entity) return null;
      // 快照里已绑定的直接用；没绑定的按名字/别名在运行期解析，绝不回写快照
      const assetId = entity.assetId ?? resolveAlias(aliasIndex, entity.name, entity.type)?.assetId ?? null;
      return assetId && bindableAsset(assetId) ? assetId : null;
    };

    if (target) {
      setRef = { id: target.id, seq: target.seq, label: target.label };
      db.prepare('DELETE FROM segments WHERE set_id = ?').run(target.id);
      db.prepare('UPDATE segment_sets SET prompt_version = ? WHERE id = ?').run(promptVersion, target.id);
      // 覆盖的这套顶成默认打开：用户的意图就是「现在用这份」
      db.prepare('UPDATE segment_sets SET is_active = 0 WHERE episode_id = ? AND duration_target = ? AND id <> ?').run(
        input.episodeId,
        input.durationTarget,
        target.id,
      );
      db.prepare('UPDATE segment_sets SET is_active = 1 WHERE id = ?').run(target.id);
    } else {
      setRef = createSet(input.episodeId, input.durationTarget, input.label ?? null, promptVersion);
    }

    prepared.forEach((item, index) => {
      insertPreparedSplitItem({
        db,
        snapshot,
        setId: setRef.id,
        episodeId: input.episodeId,
        sourceHash,
        now,
        seq: index + 1,
        item,
        aliasIndex,
        entityAssetId,
        bindableAsset,
      });
    });

    db.prepare('UPDATE episodes SET updated_at = ? WHERE id = ?').run(now, input.episodeId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  // 库已经提交，再删文件：反过来的话，事务失败会留下「记录还在、文件没了」的坏片子
  for (const row of oldVideos) {
    if (!row.local_path) continue;
    try {
      rmSync(path.join(mediaRoot(), row.local_path), { force: true });
    } catch {
      /* 文件被手工挪走或占用：库里已经删了，不留坏引用就行 */
    }
  }

  return {
    durationTarget: input.durationTarget,
    created: prepared.length,
    setId: setRef.id,
    setLabel: setRef.label,
    setSeq: setRef.seq,
    deleted: existing.n,
    deletedVideos: oldVideos.length,
    check: input.check ?? emptyCheck,
  };
}

/**
 * 把一段重新生成好的草稿补进已有的分镜套：按剧情段号插到正确位置，
 * 后面的段落顺延，其他内容与视频记录都不动。
 */
export function insertSplitItemIntoSegmentSet(input: {
  setId: string;
  item: SplitItemInput;
}): { segmentId: string } {
  const db = getDatabase();
  const set = db
    .prepare('SELECT id, episode_id, duration_target FROM segment_sets WHERE id = ?')
    .get(input.setId) as { id: string; episode_id: string; duration_target: number } | undefined;
  if (!set) throw new Error('这一套分镜不存在');
  const sourceIndex = Number(input.item.sourceIndex);
  if (!Number.isInteger(sourceIndex) || sourceIndex <= 0) throw new Error('段号不合法');
  if (!input.item.snapshotId) throw new Error('这份草稿没有固定的剧情依据，请先重新分析剧情');
  const snapshot = loadSplitSnapshot(input.item.snapshotId, true);
  if (snapshot.episodeId !== set.episode_id || snapshot.durationTarget !== set.duration_target) {
    throw new Error('这份规划不属于当前分镜套');
  }
  assertSnapshotCurrent(snapshot);
  const episode = db
    .prepare('SELECT id, project_id FROM episodes WHERE id = ?')
    .get(set.episode_id) as { id: string; project_id: string } | undefined;
  if (!episode) throw new Error('这一集不存在');
  validateSnapshotItems(snapshot, [input.item], { allowPartial: true });
  const prepared = prepareSplitItem(input.item, set.duration_target, sourceIndex);
  const now = Date.now();
  const sourceHash = snapshot.sourceHash;

  let segmentId = '';
  db.exec('BEGIN');
  try {
    assertSnapshotCurrent(snapshot);
    const aliasIndex = buildAliasIndex(listAliasAssets(episode.project_id));
    const live = new Map(
      (
        db
          .prepare(
            `SELECT a.id, a.active_version_id AS versionId, v.content_hash AS hash
               FROM assets a LEFT JOIN asset_versions v ON v.id = a.active_version_id
              WHERE a.project_id = ?`,
          )
          .all(episode.project_id) as Array<{ id: string; versionId: string | null; hash: string | null }>
      ).map((row) => [row.id, row]),
    );
    const bindableAsset = (assetId: string) => {
      const asset = snapshot.assets.find((entry) => entry.id === assetId);
      const current = live.get(assetId);
      return asset && asset.versionId && asset.versionHash && current?.versionId === asset.versionId && current?.hash === asset.versionHash
        ? asset
        : null;
    };
    const entityAssetId = (entityId: string): string | null => {
      const entity = snapshot.facts.entities.find((entry) => entry.id === entityId);
      if (!entity) return null;
      const assetId = entity.assetId ?? resolveAlias(aliasIndex, entity.name, entity.type)?.assetId ?? null;
      return assetId && bindableAsset(assetId) ? assetId : null;
    };

    const before = db
      .prepare('SELECT COUNT(*) AS n FROM segments WHERE set_id = ? AND source_index IS NOT NULL AND source_index < ?')
      .get(set.id, sourceIndex) as { n: number };
    const seq = Number(before.n) + 1;
    const toShift = db
      .prepare('SELECT id FROM segments WHERE set_id = ? AND seq >= ? ORDER BY seq DESC')
      .all(set.id, seq) as Array<{ id: string }>;
    for (const row of toShift) {
      db.prepare('UPDATE segments SET seq = seq + 1 WHERE id = ?').run(row.id);
    }
    segmentId = insertPreparedSplitItem({
      db,
      snapshot,
      setId: set.id,
      episodeId: set.episode_id,
      sourceHash,
      now,
      seq,
      item: prepared,
      aliasIndex,
      entityAssetId,
      bindableAsset,
    });
    db.prepare('UPDATE episodes SET updated_at = ? WHERE id = ?').run(now, set.episode_id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { segmentId };
}

