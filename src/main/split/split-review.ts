import { priorEvidence, selectedPriorContext } from '../../shared/split-context.mjs';
// 独立审阅只比较原文、确认规划和最终文字；通过记录由主进程绑定到具体内容。
import { randomUUID } from 'node:crypto';
import type { SplitItemInput, SplitSemanticReview, SplitSourceSpan } from '../../shared/contract';
import { normalizeSemanticReport, semanticReviewAllowsSave, semanticReviewBlocker, splitReviewContent } from '../../shared/split-review.mjs';
import { validatePlannedDraft } from '../../shared/split-provenance.mjs';
import { runChecks } from '../../shared/checks.mjs';
import { expectedShots } from '../../shared/split.mjs';
import type { CheckRule } from '../../shared/checks.mjs';
import { hashFields } from '../../../db/lib/hash.mjs';
import { getDatabase } from '../core/db';
import { chatJson } from '../render/llm';
import { assertSnapshotCurrent, loadSplitSnapshot, segmentReviewHash } from './split-snapshots';
import type { SplitRunSnapshot } from './split-snapshots';

type Content = ReturnType<typeof splitReviewContent>;
const savedRunning = new Set<string>();
export const semanticContentHash = (candidate: SplitItemInput): string => hashFields(splitReviewContent(candidate));

function reviewContext(snapshot: SplitRunSnapshot, index: number): {
  facts: SplitRunSnapshot['facts']['blocks'][number]; block: SplitRunSnapshot['blocks'][number]; source: SplitSourceSpan[]; supportingSource: SplitSourceSpan[];
} {
  const block = snapshot.blocks.find(item => item.index === index);
  const facts = snapshot.facts.blocks.find(item => item.index === index);
  if (!block?.sourceSpanIds || !facts) throw new Error('这一段不属于已确认的剧情规划');
  const supportIds = new Set([
    ...snapshot.facts.scenes.filter(item => facts.sceneIds.includes(item.id)).flatMap(item => item.sourceSpanIds),
    ...snapshot.facts.entities.filter(item => facts.entityIds.includes(item.id)).flatMap(item => item.sourceSpanIds),
  ]);
  const source = snapshot.spans.filter(span => block.sourceSpanIds!.includes(span.id));
  const supportingSource = [...snapshot.spans.filter(span => supportIds.has(span.id) && !block.sourceSpanIds!.includes(span.id)), ...priorEvidence(selectedPriorContext(snapshot.priorContext, snapshot.facts, facts))];
  return { facts, block, source, supportingSource };
}

function deterministicErrors(snapshot: SplitRunSnapshot, candidate: SplitItemInput): string[] {
  const { facts, block } = reviewContext(snapshot, candidate.sourceIndex!);
  const errors = validatePlannedDraft(candidate, facts, { ...block, sourceSpanIds: block.sourceSpanIds! }, snapshot.facts, snapshot.assets);
  const expected = expectedShots(snapshot.durationTarget);
  if (candidate.durationTarget !== snapshot.durationTarget || candidate.performanceMode !== snapshot.performanceMode || candidate.dialogueMode !== snapshot.dialogueMode || candidate.combat !== snapshot.combat) errors.push('分镜模式与确认规划不同');
  if (candidate.shots.length !== expected || candidate.shots.some(shot => !shot.action.trim() || !Number.isInteger(shot.durationMs) || shot.durationMs < 2000 || shot.durationMs > 4000) || candidate.shots.reduce((n, shot) => n + shot.durationMs, 0) !== snapshot.durationTarget * 1000) errors.push('镜数、镜头内容或时长不符合交付要求');
  const checks = runChecks(snapshot.skill.checks as CheckRule[] | null, { title: candidate.title, shots: candidate.shots.map((shot, i) => ({ ...shot, seq: i + 1 })) }, {
    expectedShots: expected, targetMs: snapshot.durationTarget * 1000, assetNames: snapshot.assets.map(asset => asset.name), shotSizes: ['远景', '全景', '中景', '近景', '特写', '大特写', '超远景'],
  });
  return [...errors, ...checks.filter(issue => issue.level === 'must').map(issue => issue.message)];
}

function storeReview(review: SplitSemanticReview, content: Content): SplitSemanticReview {
  getDatabase().prepare(`INSERT INTO split_semantic_reviews
    (id, snapshot_id, source_index, content_hash, result, input_json, review_json, parent_review_id, acceptance_note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(review.id, review.snapshotId, review.sourceIndex, review.contentHash, review.status,
    JSON.stringify(content), JSON.stringify(review), review.parentReviewId ?? null, review.acceptanceNote ?? null, review.createdAt);
  return review;
}

export function loadSemanticReview(id: string): SplitSemanticReview {
  const row = getDatabase().prepare('SELECT * FROM split_semantic_reviews WHERE id = ?').get(id) as { id: string; snapshot_id: string; source_index: number; content_hash: string; result: string; review_json: string } | undefined;
  if (!row) throw new Error('剧情审阅记录不存在，请重新审阅');
  const review = JSON.parse(row.review_json) as SplitSemanticReview;
  if (review.id !== row.id || review.snapshotId !== row.snapshot_id || review.sourceIndex !== row.source_index || review.contentHash !== row.content_hash || review.status !== row.result) throw new Error('剧情审阅记录不一致，请重新审阅');
  return review;
}

export async function reviewSplitCandidate(snapshot: SplitRunSnapshot, candidate: SplitItemInput, signal?: AbortSignal): Promise<SplitSemanticReview> {
  if (!snapshot.reviewPolicy) throw new Error('这是旧版来源规划，请重新分析后使用独立剧情审阅');
  assertSnapshotCurrent(snapshot);
  const context = reviewContext(snapshot, candidate.sourceIndex!);
  const content = splitReviewContent(candidate);
  const started = Date.now();
  const review: SplitSemanticReview = { id: 'srv_' + randomUUID(), snapshotId: snapshot.id, sourceIndex: candidate.sourceIndex!, contentHash: hashFields(content),
    version: snapshot.reviewPolicy.version, status: 'error', summary: '剧情审阅尚未完成', checks: [], findings: [],
    modelLabel: snapshot.llm.providerName + ' · ' + snapshot.llm.model, createdAt: started, elapsedMs: 0 };
  try {
    const errors = deterministicErrors(snapshot, candidate);
    if (errors.length) throw new Error('先修复来源或格式问题：' + errors.slice(0, 4).join('；'));
    const request = { priorContext: selectedPriorContext(snapshot.priorContext, snapshot.facts, context.facts), source: context.source, supportingSource: context.supportingSource,
      confirmedPlan: { block: context.facts, beats: snapshot.facts.beats?.filter(beat => context.facts.beatIds?.includes(beat.id)), scenes: snapshot.facts.scenes.filter(scene => context.facts.sceneIds.includes(scene.id)),
        entities: snapshot.facts.entities.filter(entity => context.facts.entityIds.includes(entity.id)).map(entity => ({ id: entity.id, name: entity.name, aliases: entity.aliases, type: entity.type, userEdited: entity.userEdited, priorFactIds: entity.priorFactIds,
          visualReferenceName: snapshot.assets.find(asset => asset.id === entity.assetId)?.name ?? null })),
      }, candidate: content,
    };
    const raw = await chatJson({ task: 'shot-split', system: snapshot.reviewPolicy.system, user: JSON.stringify(request), temperature: 0,
      maxTokens: Math.min(snapshot.llm.maxTokens ?? 6000, 6000), timeoutMs: snapshot.llm.timeoutMs,
    }, { target: snapshot.llm, signal,
      monitor: { label: '剧情审阅', detail: `第 ${snapshot.episodeSeq} 集 · 第 ${candidate.sourceIndex ?? '?'} 段` },
      onProgress: () => {} });
    if (signal?.aborted) throw new Error('已取消剧情审阅，镜头草稿已保留，可只重审');
    Object.assign(review, normalizeSemanticReport(raw, content, [...context.source, ...context.supportingSource]));
  } catch (cause) {
    review.status = 'error';
    review.summary = signal?.aborted ? '已取消剧情审阅，镜头草稿已保留，可只重审' : '剧情审阅未完成：' + (cause instanceof Error ? cause.message : String(cause)).slice(0, 700);
  }
  // 迟到结果不能成为已变更原文的通过记录。
  assertSnapshotCurrent(snapshot);
  review.elapsedMs = Date.now() - started;
  return storeReview(review, content);
}

function matchingReview(snapshot: SplitRunSnapshot, candidate: SplitItemInput, id: string | null | undefined): SplitSemanticReview {
  if (!id) throw new Error('尚无独立剧情审阅记录，请先审阅再保存');
  const review = loadSemanticReview(id);
  if (review.snapshotId !== snapshot.id || review.sourceIndex !== candidate.sourceIndex || review.contentHash !== semanticContentHash(candidate) || review.version !== snapshot.reviewPolicy?.version) throw new Error('分镜内容与已审阅版本不同，请重新审阅');
  return review;
}

export function assertCandidateReviewed(snapshot: SplitRunSnapshot, candidate: SplitItemInput, id: string | null | undefined): SplitSemanticReview | null {
  if (!snapshot.reviewPolicy) return null; // 不给既有旧分镜追认“语义通过”。
  const review = matchingReview(snapshot, candidate, id);
  if (!semanticReviewAllowsSave(review)) throw new Error(semanticReviewBlocker(review)!);
  return review;
}

/** 只能明确接受“不确定”项；确切冲突须修正或重新生成，模型不能签署人工确认。 */
export function acceptSemanticReview(snapshot: SplitRunSnapshot, candidate: SplitItemInput, id: string, rawNote: string): SplitSemanticReview {
  assertSnapshotCurrent(snapshot);
  const original = matchingReview(snapshot, candidate, id);
  if (original.status !== 'uncertain' || original.findings.some(issue => issue.severity === 'block')) throw new Error('只有待核对项可人工确认；明确冲突请先修正');
  const note = rawNote.trim();
  if (note.length < 5 || note.length > 1000) throw new Error('请填写5–1000字的原文核对说明');
  return storeReview({ ...original, id: 'srv_' + randomUUID(), status: 'accepted', parentReviewId: original.id, acceptanceNote: note, createdAt: Date.now(), elapsedMs: 0 }, splitReviewContent(candidate));
}

function savedCandidate(segmentId: string): { snapshot: SplitRunSnapshot; candidate: SplitItemInput; reviewId: string | null; reviewHash: string | null; bindingErrors: string[] } | null {
  const db = getDatabase();
  const row = db.prepare('SELECT * FROM segments WHERE id = ?').get(segmentId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('这个段落不存在');
  if (!row.split_snapshot_id) return null;
  const snapshot = loadSplitSnapshot(String(row.split_snapshot_id), true);
  const rows = db.prepare('SELECT * FROM shots WHERE segment_id = ? ORDER BY seq').all(segmentId) as Array<Record<string, unknown>>;
  const bindingErrors: string[] = [];
  const shots = rows.map(shot => {
    let source: { sceneId?: string; entityIds?: string[]; sourceSpanIds?: string[]; beatIds?: string[] } = {};
    try { source = JSON.parse(String(shot.source_json ?? '{}')); } catch { /* 未关联的新镜头会被来源检查拒绝 */ }
    const assets = db.prepare(`SELECT a.id, a.name, sa.asset_version_id AS version_id, sa.asset_version_hash AS version_hash, sa.role
      FROM shot_assets sa JOIN asset_versions av ON av.id = sa.asset_version_id JOIN assets a ON a.id = av.asset_id
      WHERE sa.shot_id = ? ORDER BY a.name`).all(shot.id) as Array<{ id: string; name: string; version_id: string; version_hash: string; role: string }>;
    const expectedIds = new Set(snapshot.facts.entities.filter(entity => source.entityIds?.includes(entity.id)).map(entity => entity.assetId));
    if (assets.some(asset => !snapshot.assets.some(expected => expectedIds.has(expected.id) && expected.id === asset.id && expected.versionId === asset.version_id && expected.versionHash === asset.version_hash
      && asset.role === (expected.type === 'character' ? 'subject' : expected.type === 'scene' ? 'scene' : 'prop')))) bindingErrors.push('第 ' + shot.seq + ' 镜绑定的资产身份、版本或用途与已确认映射不同，请恢复绑定或重新分析规划');
    return { ...source, durationMs: Number(shot.duration_ms), shotSize: shot.shot_size as string | null, camera: shot.camera as string | null,
      lighting: shot.lighting as string | null, mood: shot.mood as string | null,
      action: String(shot.action), dialogue: shot.dialogue as string | null,
      sfx: shot.sfx as string | null, prompt: shot.prompt as string | null, cast: assets.map(asset => asset.name) };
  });
  return { snapshot, bindingErrors, reviewId: row.semantic_review_id as string | null, reviewHash: row.semantic_review_hash as string | null,
    candidate: { snapshotId: snapshot.id, sourceIndex: Number(row.source_index), title: String(row.title), durationTarget: Number(row.duration_target),
      performanceMode: row.performance_mode as SplitItemInput['performanceMode'], dialogueMode: row.dialogue_mode as SplitItemInput['dialogueMode'], combat: Number(row.combat) === 1,
      carryIn: row.carry_in as string | null, carryOut: row.carry_out as string | null, combatBible: row.combat_bible as string | null, soundscape: row.soundscape as string | null, music: row.music as string | null,
      promptVersion: row.prompt_version as string | null, shots,
    } };
}

export function segmentSemanticReview(segmentId: string): { required: boolean; review: SplitSemanticReview | null; stale: boolean } {
  const row = savedCandidate(segmentId);
  if (!row?.snapshot.reviewPolicy) return { required: false, review: null, stale: false };
  const review = row.reviewId ? loadSemanticReview(row.reviewId) : null;
  return { required: true, review, stale: row.bindingErrors.length > 0 || row.reviewHash !== segmentReviewHash(segmentId) || (review !== null && review.contentHash !== semanticContentHash(row.candidate)) };
}

/** 仅核对已保存内容与不可变审阅记录；跨集依赖遍历另外核对来源，避免重复递归。 */
export function assertSegmentReviewContentCurrent(segmentId: string): SplitRunSnapshot | null {
  const row = savedCandidate(segmentId);
  if (!row?.snapshot.reviewPolicy) return null;
  if (row.bindingErrors.length) throw new Error(row.bindingErrors[0]);
  if (row.reviewHash !== segmentReviewHash(segmentId)) throw new Error('分镜或资产绑定已修改，请到分镜页重新审阅剧情');
  assertCandidateReviewed(row.snapshot, row.candidate, row.reviewId);
  return row.snapshot;
}
export function assertSegmentReviewed(segmentId: string): void {
  const snapshot = assertSegmentReviewContentCurrent(segmentId);
  if (snapshot) assertSnapshotCurrent(snapshot);
}

export async function reviewSavedSegment(segmentId: string): Promise<void> {
  if (savedRunning.has(segmentId)) throw new Error('这一段正在审阅剧情，请等待完成');
  const row = savedCandidate(segmentId);
  if (!row?.snapshot.reviewPolicy) throw new Error('旧分镜缺少完整审阅依据，请重新分析拆镜');
  if (row.bindingErrors.length) throw new Error(row.bindingErrors[0]);
  const before = segmentReviewHash(segmentId);
  savedRunning.add(segmentId);
  try {
    const review = await reviewSplitCandidate(row.snapshot, row.candidate);
    getDatabase().transaction(() => {
      if (segmentReviewHash(segmentId) !== before) throw new Error('审阅期间分镜内容已改变，请重新审阅');
      getDatabase().prepare('UPDATE segments SET semantic_review_id = ?, semantic_review_hash = ? WHERE id = ?').run(review.id, before, segmentId);
      if (semanticReviewAllowsSave(review)) getDatabase().prepare('UPDATE segments SET review_hash = ? WHERE id = ?').run(before, segmentId);
    })();
  } finally { savedRunning.delete(segmentId); }
}

export function acceptSavedSegmentReview(segmentId: string, reviewId: string, note: string): void {
  if (savedRunning.has(segmentId)) throw new Error('这一段正在审阅，请等待完成');
  const row = savedCandidate(segmentId);
  if (!row || row.reviewId !== reviewId || row.reviewHash !== segmentReviewHash(segmentId)) throw new Error('这份审阅已不对应当前分镜，请重新核对');
  getDatabase().transaction(() => {
    const review = acceptSemanticReview(row.snapshot, row.candidate, reviewId, note);
    getDatabase().prepare('UPDATE segments SET semantic_review_id = ?, review_hash = ? WHERE id = ?').run(review.id, row.reviewHash, segmentId);
  })();
}
