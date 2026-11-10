// 只从相邻前集的默认、完整、已审阅方案取结尾事实；不采纳生成的 carryOut。
import type { SplitPriorContext, SplitPriorFact, SplitStoryScene } from '../../shared/contract';
import type { SplitRunSnapshot, SplitSourceCheck } from './split-snapshots';
import { getDatabase } from '../core/db';
import { assertSnapshotCurrent, loadSplitSnapshot, segmentReviewHash } from './split-snapshots';
import { assertSegmentReviewContentCurrent } from './split-review';
import { usedPriorFactIds, exactFactEvidence } from '../../shared/split-context.mjs';

type Episode = { id: string; seq: number; title: string };
type Segment = { id: string; split_snapshot_id: string | null; source_index: number; semantic_review_id: string | null };
function previousEpisode(episodeId: string): Episode | undefined {
  return getDatabase().prepare(`SELECT p.id, p.seq, p.title FROM episodes p JOIN episodes e ON e.project_id = p.project_id
    WHERE e.id = ? AND p.seq < e.seq ORDER BY p.seq DESC LIMIT 1`).get(episodeId) as Episode | undefined;
}
function segmentsOf(setId: string): Segment[] {
  return getDatabase().prepare('SELECT id, split_snapshot_id, source_index, semantic_review_id FROM segments WHERE set_id = ? ORDER BY seq').all(setId) as Segment[];
}
function originalFact(snapshot: SplitRunSnapshot, scene: SplitStoryScene, kind: SplitPriorFact['kind']): SplitPriorFact | null {
  const value = scene[kind];
  if (!value || scene.status === 'user') return null;
  const inherited = scene.inheritedFrom?.[kind];
  if (inherited) {
    const fact = snapshot.priorContext?.facts.find(item => item.id === inherited && item.kind === kind && item.value === value);
    return fact ? { ...fact, id: 'prior_' + kind } : null;
  }
  const spans = exactFactEvidence(snapshot.spans.filter(span => scene.sourceSpanIds.includes(span.id)), value, snapshot.sourceText);
  if (!spans.length) return null;
  return { id: 'prior_' + kind, kind, value, episodeId: snapshot.episodeId, episodeSeq: snapshot.episodeSeq,
    episodeTitle: snapshot.episodeTitle, source: snapshot.source,
    spans: spans.map(span => ({ ...span, id: 'prior_' + snapshot.id + '_' + span.id })) };
}
export function collectPreviousContext(episodeId: string, target: number, enabled: boolean): SplitPriorContext {
  const empty = (note: string): SplitPriorContext => ({ enabled, note, facts: [] });
  if (!enabled) return empty('本次仅依据本集原文，不继承前集地点或时间。');
  const previous = previousEpisode(episodeId);
  if (!previous) return empty('没有相邻前集可供继承；未交代的地点和时间保持待确定。');
  const db = getDatabase();
  const sets = db.prepare('SELECT id, label, duration_target FROM segment_sets WHERE episode_id = ? AND is_active = 1 ORDER BY duration_target').all(previous.id) as Array<{ id: string; label: string; duration_target: number }>;
  const selected = sets.find(set => set.duration_target === target) ?? (sets.length === 1 ? sets[0] : null);
  if (!selected) return empty(`第${previous.seq}集没有唯一可用的默认方案；本次不自动继承。`);
  try {
    const rows = segmentsOf(selected.id), id = rows[0]?.split_snapshot_id;
    if (!id) throw new Error('默认方案尚无已确认剧情依据');
    const snapshot = loadSplitSnapshot(id, true);
    if (!snapshot.facts.beats || !snapshot.reviewPolicy) throw new Error('默认方案缺少完整事件或独立审阅依据');
    if (snapshot.episodeId !== previous.id || rows.length !== snapshot.blocks.length || rows.some((row, index) => row.split_snapshot_id !== id || row.source_index !== snapshot.blocks[index].index)) throw new Error('默认方案未完整保存同一份剧情规划');
    assertSnapshotCurrent(snapshot);
    for (const row of rows) if (!assertSegmentReviewContentCurrent(row.id)) throw new Error('默认方案尚未全部审阅');
    if (!['action', 'dialogue'].includes(snapshot.facts.beats.at(-1)?.kind ?? '')) throw new Error('结尾为回忆、内心或背景叙事，尚不能确认当前现实场景');
    const last = snapshot.facts.blocks.at(-1)!;
    if (last.sceneIds.length !== 1) throw new Error('结尾场景存在歧义');
    const scene = snapshot.facts.scenes.find(item => item.id === last.sceneIds[0])!;
    const facts = (['location', 'time'] as const).map(kind => originalFact(snapshot, scene, kind)).filter((fact): fact is SplitPriorFact => fact !== null);
    if (!facts.length) return empty(`第${previous.seq}集结尾没有可直接追溯原文的地点或时间；本次不自动继承。`);
    return { enabled, note: `候选依据来自第${previous.seq}集「${previous.title}」的${selected.label}。只在本集开头确实延续时引用，本集明确交代或转场优先。`, facts,
      dependency: { episodeId: previous.id, episodeSeq: previous.seq, episodeTitle: previous.title, setId: selected.id, setLabel: selected.label, snapshotId: snapshot.id,
        segments: rows.map(row => ({ id: row.id, sourceIndex: row.source_index, hash: segmentReviewHash(row.id), reviewId: row.semantic_review_id! })) } };
  } catch (cause) {
    return empty(`第${previous.seq}集的前文依据暂不可用：${cause instanceof Error ? cause.message : String(cause)}。本次不自动继承。`);
  }
}

/** 只遍历实际被引用的承接边；不相关前集或未使用的候选不会使本次规划失效。 */
export function assertPreviousContextCurrent(snapshot: SplitRunSnapshot, state: SplitSourceCheck): void {
  if (!usedPriorFactIds(snapshot.facts).length) return;
  const dependency = snapshot.priorContext?.dependency;
  if (!dependency) throw new Error('前集承接缺少已封存的依据，请重新分析');
  try {
    const previous = previousEpisode(snapshot.episodeId);
    if (previous?.id !== dependency.episodeId || previous.seq !== dependency.episodeSeq) throw new Error('分集顺序已变化');
    const active = getDatabase().prepare('SELECT episode_id, is_active FROM segment_sets WHERE id = ?').get(dependency.setId) as { episode_id: string; is_active: number } | undefined;
    if (!active || active.episode_id !== dependency.episodeId || active.is_active !== 1) throw new Error('引用的默认分镜方案已切换或删除');
    const parent = loadSplitSnapshot(dependency.snapshotId, true);
    if (parent.episodeId !== dependency.episodeId) throw new Error('前集规划归属不一致');
    assertSnapshotCurrent(parent, state);
    const rows = segmentsOf(dependency.setId);
    if (rows.length !== dependency.segments.length) throw new Error('前集分镜数量已变化');
    rows.forEach((row, index) => {
      const frozen = dependency.segments[index];
      if (row.id !== frozen.id || row.source_index !== frozen.sourceIndex || row.split_snapshot_id !== dependency.snapshotId || row.semantic_review_id !== frozen.reviewId || segmentReviewHash(row.id) !== frozen.hash) throw new Error('前集已保存分镜或审阅版本已变化');
      assertSegmentReviewContentCurrent(row.id);
    });
  } catch (cause) {
    throw new Error(`前集承接依据已失效（第${dependency.episodeSeq}集）：${cause instanceof Error ? cause.message : String(cause)}；请重新分析本集剧情规划。`);
  }
}
