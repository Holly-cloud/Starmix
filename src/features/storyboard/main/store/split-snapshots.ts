// 主进程持有拆镜快照；生成、重试与写入都从这里取同一份依据。
import { randomUUID } from 'node:crypto';
import type { SplitBlock, SplitFactPlan, ScriptSource, SplitEngineId, SplitSnapshotAsset, SplitSnapshotView, StartSplitJobInput } from '../../../../platform/contract';
import type { ResolvedLlm } from '../../../../platform/render/providers';
import { getDatabase } from '../../../../platform/core/db';
import { parseAliases } from '../../../assets';
import { skillForTask } from '../../../../platform/render/skills';
import { pickExtensions } from '../../../../platform/render/skill-extensions.mjs';
import { resolveLlm } from '../../../../platform/render/providers';
import { hashFields, hashText } from '../../../../../db/lib/hash.mjs';
import { collectPreviousContext, assertPreviousContextCurrent } from '../source/prior-context';
import { buildStorySources } from '../plan/story-grouping.mjs';
import { readSplitSource } from '../source/split-source';
import { DEFAULT_SPLIT_ENGINE, getSplitEngine } from '../plan/engines.mjs';
import { assertSplitSourceFresh, markFactEdits } from '../plan/split-provenance.mjs';
import { validateFactPlan } from '../check/validate.mjs';

export interface SplitRunExtension {
  genre: string | null;
  modules: string[];
  /** 选中正文已冻结；生成时不再回读技能文件 */
  text: string;
}

export interface SplitRunSnapshot {
  analysis?: { status: 'running' | 'completed' | 'failed' | 'cancelled'; startedAt: number; finishedAt?: number; error?: string };
  schemaVersion: 1 | 2 | 3 | 4 | 5;
  priorContext?: SplitSnapshotView['priorContext'];
  grouping?: SplitSnapshotView['grouping'];
  id: string;
  episodeId: string;
  episodeSeq: number;
  episodeTitle: string;
  projectId: string;
  engine: SplitEngineId;
  extensions: SplitRunExtension;
  source: ScriptSource;
  sourceText: string;
  sourceHash: string;
  aspect: string;
  spans: SplitSnapshotView['spans'];
  blocks: SplitBlock[];
  facts: SplitFactPlan;
  assets: SplitSnapshotAsset[];
  durationTarget: number;
  performanceMode: StartSplitJobInput['performanceMode'];
  dialogueMode: StartSplitJobInput['dialogueMode'];
  combat: boolean;
  extraPrompt: string | null;
  skill: Omit<ReturnType<typeof skillForTask>, 'extensions'>;
  llm: Omit<ResolvedLlm, 'apiKey'>;
  confirmedAt: number | null;
  planHash: string | null;
}

export function captureSplitSnapshot(input: StartSplitJobInput): SplitRunSnapshot {
  const db = getDatabase();
  const engine = getSplitEngine(input.engine ?? DEFAULT_SPLIT_ENGINE);
  if (input.combat && !engine.allowsCombat) throw new Error(`${engine.label}首版不含武戏设置`);
  const { episode, sourceText } = readSplitSource(input.episodeId, input.durationTarget, engine.id);
  const spans = buildStorySources(sourceText);
  const assetRows = db.prepare(`SELECT a.id, a.name, a.asset_type AS type, a.aliases, COALESCE(av.description, a.description) AS description,
      av.id AS versionId, av.content_hash AS versionHash FROM assets a
      LEFT JOIN asset_versions av ON av.id = a.active_version_id WHERE a.project_id = ? ORDER BY a.asset_type, a.name`).all(episode.project_id) as Array<
    Omit<SplitSnapshotAsset, 'aliases'> & { aliases: string }
  >;
  // 别名在规划时一并冻结：之后再加的别名只影响新的分析，不会悄悄改变旧快照的绑定依据。
  const assets: SplitSnapshotAsset[] = assetRows.map(({ aliases, ...rest }) => ({ ...rest, aliases: parseAliases(aliases) }));
  const resolved = resolveLlm('shot-split', input.llm);
  // apiKey 不进入磁盘或发给渲染进程。
  const { apiKey: _key, ...llm } = resolved;
  const skill = skillForTask(engine.skillTask);
  const { extensions: _catalog, ...skillSnapshot } = skill;
  const catalog = skill.extensions ?? [];
  const picked = pickExtensions(catalog, catalog.length ? input.extensions ?? { genre: null, modules: [] } : { genre: null, modules: [] });
  const snapshot: SplitRunSnapshot = {
    analysis: { status: 'running', startedAt: Date.now() },
    schemaVersion: 5, priorContext: collectPreviousContext(episode.id, input.durationTarget, input.inheritPrevious !== false), id: 'spl_' + randomUUID(), episodeId: episode.id, episodeSeq: episode.seq,
    episodeTitle: episode.title, projectId: episode.project_id, engine: engine.id,
    extensions: { genre: picked.genre, modules: picked.modules, text: picked.text },    source: engine.sourceKind, sourceText,
    sourceHash: hashText(sourceText), aspect: episode.aspect_ratio, spans, blocks: [],
    facts: { scenes: [], entities: [], blocks: [] }, assets, durationTarget: input.durationTarget,
    performanceMode: input.performanceMode, dialogueMode: input.dialogueMode, combat: input.combat,
    extraPrompt: input.extraPrompt?.trim() || null, skill: skillSnapshot, llm, confirmedAt: null, planHash: null,
  };
  db.prepare('INSERT INTO split_snapshots (id, episode_id, source_hash, snapshot_json, sealed, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(snapshot.id, snapshot.episodeId, snapshot.sourceHash, JSON.stringify(snapshot), Date.now());
  return snapshot;
}

export function loadSplitSnapshot(id: string, requireSealed = false): SplitRunSnapshot {
  const row = getDatabase().prepare('SELECT snapshot_json, sealed FROM split_snapshots WHERE id = ?').get(id) as { snapshot_json: string; sealed: number } | undefined;
  if (!row) throw new Error('这次剧情规划不存在，请重新分析');
  if (requireSealed && !row.sealed) throw new Error('请先确认剧情规划再生成镜头');
  const snapshot = JSON.parse(row.snapshot_json) as SplitRunSnapshot;
  if (![1, 2, 3, 4, 5].includes(snapshot.schemaVersion) || snapshot.id !== id) throw new Error('剧情规划版本无法识别，请重新分析');
  // 旧快照没有引擎与专项字段：一律按剧本引擎、零专项处理，不重写已封存的内容。
  snapshot.engine ??= DEFAULT_SPLIT_ENGINE;
  snapshot.extensions ??= { genre: null, modules: [], text: '' };
  if (requireSealed && snapshot.planHash !== snapshotHash(snapshot)) throw new Error('剧情规划的内容指纹不一致，请重新分析');
  return snapshot;
}

function snapshotHash(snapshot: SplitRunSnapshot): string {
  const { planHash: _hash, ...fields } = snapshot;
  return hashFields(fields);
}

/** 规划核对页已移除；失败或取消的分析不再保留为无入口的草稿。 */
export function discardSplitAnalysis(id: string): void {
  getDatabase().prepare('DELETE FROM split_snapshots WHERE id = ? AND sealed = 0').run(id);
}

export function saveSplitAnalysis(snapshot: SplitRunSnapshot): void {
  const errors = validateFactPlan(snapshot.facts, snapshot.blocks, snapshot.spans, snapshot.assets, snapshot.priorContext);
  if (errors.length) throw new Error('剧情规划需要重新分析：' + errors.slice(0, 5).join('；'));
  snapshot.analysis = { status: 'completed', startedAt: snapshot.analysis?.startedAt ?? Date.now(), finishedAt: Date.now() };
  const result = getDatabase().prepare('UPDATE split_snapshots SET snapshot_json = ? WHERE id = ? AND sealed = 0').run(JSON.stringify(snapshot), snapshot.id);
  if (!result.changes) throw new Error('这份规划已被使用，请重新分析');
}

/** 缓存仅在一次同步读取中复用，避免列表逐集重复遍历相同前文。 */
export interface SplitSourceCheck { visiting: Set<string>; issues: Map<string, string | null> }
export const newSplitSourceCheck = (): SplitSourceCheck => ({ visiting: new Set(), issues: new Map() });
export function assertSnapshotCurrent(snapshot: SplitRunSnapshot, state = newSplitSourceCheck()): void {
  if (state.issues.has(snapshot.id)) {
    const issue = state.issues.get(snapshot.id);
    if (issue) throw new Error(issue);
    return;
  }
  if (state.visiting.has(snapshot.id)) throw new Error('前集承接存在循环依赖，请重新分析');
  state.visiting.add(snapshot.id);
  try {
    assertPreviousContextCurrent(snapshot, state);
    const db = getDatabase();
    const episode = db.prepare('SELECT screenplay_text, script_text, aspect_ratio FROM episodes WHERE id = ?').get(snapshot.episodeId) as { screenplay_text: string; script_text: string; aspect_ratio: string } | undefined;
    if (!episode) throw new Error('这一集不存在');
    assertSplitSourceFresh(snapshot, episode);
    const used = new Set(snapshot.facts.entities.map((entity) => entity.assetId).filter(Boolean));
    for (const asset of snapshot.assets.filter((item) => used.has(item.id))) {
      const current = db.prepare('SELECT a.active_version_id, v.content_hash FROM assets a LEFT JOIN asset_versions v ON v.id = ? AND v.asset_id = a.id WHERE a.id = ?').get(asset.versionId, asset.id) as { active_version_id: string | null; content_hash: string | null } | undefined;
      if (!current || current.active_version_id !== asset.versionId || current.content_hash !== asset.versionHash) throw new Error('已预览的资产“' + asset.name + '”或造型已变化，请重新分析并确认资产版本');
    }
    state.issues.set(snapshot.id, null);
  } catch (cause) {
    state.issues.set(snapshot.id, cause instanceof Error ? cause.message : String(cause));
    throw cause;
  } finally { state.visiting.delete(snapshot.id); }
}

export function snapshotIssue(snapshot: SplitRunSnapshot, state = newSplitSourceCheck()): string | null {
  try { assertSnapshotCurrent(snapshot, state); return null; } catch (cause) { return cause instanceof Error ? cause.message : String(cause); }
}

/** 必须在创建后台任务的事务中调用；确认后的快照不再修改。 */
export function sealSplitSnapshot(id: string, edits: SplitFactPlan | undefined): SplitRunSnapshot {
  const db = getDatabase();
  const row = db.prepare('SELECT sealed FROM split_snapshots WHERE id = ?').get(id) as { sealed: number } | undefined;
  if (row?.sealed) throw new Error('这份规划已经开始生成，请到任务中查看或重试');
  const snapshot = loadSplitSnapshot(id);
  if (!edits) throw new Error('请先预览并确认剧情规划');
  snapshot.facts = markFactEdits(snapshot.facts, edits);
  const errors = validateFactPlan(snapshot.facts, snapshot.blocks, snapshot.spans, snapshot.assets, snapshot.priorContext);
  if (errors.length) throw new Error(errors.slice(0, 6).join('；'));
  assertSnapshotCurrent(snapshot);
  snapshot.confirmedAt = Date.now();
  snapshot.planHash = snapshotHash(snapshot);
  const result = db.prepare('UPDATE split_snapshots SET snapshot_json = ?, sealed = 1 WHERE id = ? AND sealed = 0').run(JSON.stringify(snapshot), id);
  if (!result.changes) throw new Error('这份规划已经开始生成');
  return snapshot;
}

export function splitSnapshotView(snapshot: SplitRunSnapshot): SplitSnapshotView {
  const missing = snapshot.facts.entities.filter((entity) => !entity.assetId).map((entity) => entity.name);
  const unknown = snapshot.facts.scenes.filter((scene) => !scene.location);
  return {
    grouping: snapshot.grouping, priorContext: snapshot.priorContext,
    id: snapshot.id, episodeId: snapshot.episodeId, engine: snapshot.engine, engineLabel: getSplitEngine(snapshot.engine).label,
    extensions: { genre: snapshot.extensions.genre, modules: snapshot.extensions.modules },
    source: snapshot.source, sourceHash: snapshot.sourceHash,
    sourceText: snapshot.sourceText, spans: snapshot.spans, blocks: snapshot.blocks, facts: snapshot.facts, assets: snapshot.assets,
    llm: { providerId: snapshot.llm.providerId, model: snapshot.llm.model },
    modelLabel: snapshot.llm.providerName + ' · ' + snapshot.llm.model, skillLabel: snapshot.skill.manifest.label,
    sealed: snapshot.confirmedAt !== null,
    warnings: [...(snapshot.grouping?.warnings ?? []), ...(missing.length ? ['缺少资产参考：' + missing.join('、') + '。仍按原文拍摄，不以其他资产顶替。'] : []), ...(unknown.length ? [unknown.length + ' 个场景地点待确定；生成时不得补写具体地名。'] : [])],
  };
}

/** 人工编辑后提示复核；包含旧段落指纹未覆盖的音景、音乐等字段。 */
export function segmentReviewHash(segmentId: string): string {
  const db = getDatabase();
  const row = db.prepare('SELECT content_hash, carry_in, carry_out, soundscape, music, combat_bible FROM segments WHERE id = ?').get(segmentId) as Record<string, unknown>;
  const sources = db.prepare('SELECT scene_id, entity_ids_json, source_span_ids_json, beat_ids_json FROM shots WHERE segment_id = ? ORDER BY seq').all(segmentId);
  return hashFields({ ...row, sources });
}

/** 旧版分镜继续兼容；新流程的视频请求须仍对应已确认的来源。 */
export function assertSegmentSnapshotCurrent(segmentId: string): void {
  const row = getDatabase().prepare('SELECT split_snapshot_id FROM segments WHERE id = ?').get(segmentId) as { split_snapshot_id: string | null } | undefined;
  if (row?.split_snapshot_id) assertSnapshotCurrent(loadSplitSnapshot(row.split_snapshot_id, true));
}

/** 列表与详情共享动态来源检查；不改写旧内容。 */
export function splitSourceStaleness(episodeId: string, state = newSplitSourceCheck()): { segmentIds: Set<string>; segmentIssues: Map<string, string>; segments: number; outputs: number } {
  const db = getDatabase();
  const rows = db.prepare('SELECT id, split_snapshot_id FROM segments WHERE episode_id = ? AND split_snapshot_id IS NOT NULL').all(episodeId) as Array<{ id: string; split_snapshot_id: string }>;
  const issues = new Map<string, string | null>(), segmentIds = new Set<string>(), segmentIssues = new Map<string, string>();
  for (const row of rows) {
    if (!issues.has(row.split_snapshot_id)) {
      try { issues.set(row.split_snapshot_id, snapshotIssue(loadSplitSnapshot(row.split_snapshot_id, true), state)); }
      catch (cause) { issues.set(row.split_snapshot_id, cause instanceof Error ? cause.message : String(cause)); }
    }
    const issue = issues.get(row.split_snapshot_id);
    if (issue) { segmentIds.add(row.id); segmentIssues.set(row.id, issue); }
  }
  const allSegments = new Set([...segmentIds, ...(db.prepare('SELECT segment_id FROM v_stale_segments WHERE episode_id = ?').all(episodeId) as Array<{ segment_id: string }>).map(row => row.segment_id)]);
  const outputs = new Set((db.prepare('SELECT id FROM v_stale_outputs WHERE episode_id = ?').all(episodeId) as Array<{ id: string }>).map(row => row.id));
  for (const row of db.prepare('SELECT id, segment_id FROM outputs WHERE episode_id = ?').all(episodeId) as Array<{ id: string; segment_id: string | null }>) if (row.segment_id && segmentIds.has(row.segment_id)) outputs.add(row.id);
  return { segmentIds, segmentIssues, segments: allSegments.size, outputs: outputs.size };
}
