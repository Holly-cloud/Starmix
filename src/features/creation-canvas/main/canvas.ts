import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, unlink, writeFile } from 'node:fs/promises';
import { existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type {
  CreationCanvasAssetOption,
  CreationCanvasDocument,
  CreationCanvasEdge,
  CreationCanvasEdgeSlot,
  CreationCanvasNode,
  CreationCanvasNodeKind,
  CreationCanvasProgress,
  CreationCanvasSegmentOption,
} from '../../../platform/contract';
import type Database from 'better-sqlite3';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot, toMediaUrl } from '../../../platform/core/media-paths';
import { loadConfig } from '../../../platform/config/config';
import type { Provider } from '../../../platform/config/config';
import { loadSecrets } from '../../../platform/config/secrets';
import { getProjectAssetStyle, addCanvasImageToVersion } from '../../asset';
import { imageDataUrl } from '../../asset/generate';
import { extOf, submitTask, waitForTask } from '../../../platform/render/grsai';
import { sanitize } from '../../../platform/render/providers';
import { capsOf, comfyCapsOf, ratioOf } from '../../../platform/video/caps.mjs';
import { modelSupportsBackend, normalizeVideoSettings, videoModelOf } from '../../../platform/video/models.mjs';
import { h3SourceKey } from '../../../platform/video/h3-prompt-state.mjs';
import { EDGE_SLOTS, defaultSlotOf, validateEdgeStructure } from '../../../platform/canvas/edge-rules.mjs';
import { videoBackendOf } from '../../../platform/video/videobackend-registry';
import type { VideoRequest } from '../../../platform/video/videobackends';

const running = new Map<string, AbortController>();
const activeRuns = new Map<string, Promise<void>>();
const POLL_INTERVAL_MS = 2500;
const IMAGE_WAIT_MS = 5 * 60_000;

export type CanvasNodeRow = { id: string; kind: CreationCanvasNodeKind; position_x: number; position_y: number; data_json: string; created_at: number };
type CanvasEdgeRow = { id: string; source: string; target: string; position: number; slot: string | null };
type CanvasRunRow = { id: string; job_id: string; node_id: string; kind: 'image' | 'video'; status: CreationCanvasNode['runs'][number]['status']; progress: number; prompt: string; input_json: string; file_path: string | null; error_message: string | null; created_at: number; provider: string };
type CanvasUpstream = { nodeId: string; runId?: string; filePath: string; kind: string; imageId?: string; slot: CreationCanvasEdgeSlot };
export type CanvasInputs = { images: string[]; audios: string[]; firstFrame: string | null; lastFrame: string | null; upstream: CanvasUpstream[] };

function jsonOf(raw: string | null | undefined): Record<string, unknown> {
  try { const value = JSON.parse(raw ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}

function cleanNodeKind(value: unknown): CreationCanvasNodeKind {
  if (value === 'image' || value === 'video' || value === 'asset_image' || value === 'local_image') return value;
  throw new Error('画布节点类型不合法');
}

function ensureProject(projectId: string): void {
  if (!getDatabase().prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) throw new Error('项目不存在');
}

export function canvasOf(projectId: string): { id: string; name: string; updated_at: number } {
  ensureProject(projectId);
  const db = getDatabase();
  let row = db.prepare('SELECT id, name, updated_at FROM creation_canvases WHERE project_id = ?').get(projectId) as { id: string; name: string; updated_at: number } | undefined;
  if (!row) {
    const now = Date.now();
    row = { id: `cc_${randomUUID()}`, name: '创作画布', updated_at: now };
    db.prepare('INSERT INTO creation_canvases (id, project_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(row.id, projectId, row.name, now, now);
    const addNode = db.prepare('INSERT INTO creation_canvas_nodes (id, canvas_id, kind, position_x, position_y, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    addNode.run(`ccn_${randomUUID()}`, row.id, 'image', 460, 100, JSON.stringify({ title: '图片生成', prompt: '', aspectRatio: '16:9', imageSize: '1K' }), now, now);
    addNode.run(`ccn_${randomUUID()}`, row.id, 'video', 460, 650, JSON.stringify({ title: '视频生成', prompt: '', aspectRatio: '16:9', durationSeconds: 5 }), now, now);
  }
  return row;
}

function fileExists(relative: string | null): boolean {
  if (!relative) return false;
  const root = path.resolve(mediaRoot());
  const full = path.resolve(root, relative);
  const rel = path.relative(root, full);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) && existsSync(full);
}

function isCanvasInputFile(canvasId: string, relative: string): boolean {
  const root = path.resolve(mediaRoot());
  const inputRoot = path.resolve(root, 'creation-canvas', canvasId, 'inputs');
  const full = path.resolve(root, relative);
  const withinInputs = path.relative(inputRoot, full);
  return withinInputs !== '..' && !withinInputs.startsWith(`..${path.sep}`) && !path.isAbsolute(withinInputs) && fileExists(relative);
}

function titleOf(kind: CreationCanvasNodeKind, data: Record<string, unknown>): string {
  if (typeof data.title === 'string' && data.title.trim()) return data.title.trim().slice(0, 120);
  if (kind === 'image') return '图片生成';
  if (kind === 'video') return '视频生成';
  return typeof data.assetName === 'string' ? data.assetName : '图片素材';
}

function previewPath(kind: CreationCanvasNodeKind, data: Record<string, unknown>, run: CanvasRunRow | undefined): { path: string | null; stale: boolean } {
  if (kind === 'asset_image' || kind === 'local_image') {
    const relative = typeof data.filePath === 'string' ? data.filePath : null;
    return { path: fileExists(relative) ? relative : null, stale: false };
  }
  if (!run?.file_path || !fileExists(run.file_path)) return { path: null, stale: false };
  let stale = false;
  try {
    const input = JSON.parse(run.input_json) as { upstream?: Array<{ nodeId?: string; runId?: string; kind?: string; imageId?: string; filePath?: string }> };
    for (const source of input.upstream ?? []) {
      if (!source.nodeId) continue;
      const current = getDatabase().prepare('SELECT data_json FROM creation_canvas_nodes WHERE id = ?').get(source.nodeId) as { data_json: string } | undefined;
      if (!current || (source.filePath && !fileExists(source.filePath))) { stale = true; continue; }
      if (source.runId && jsonOf(current.data_json).selectedRunId !== source.runId) stale = true;
      if (source.kind === 'asset_image') {
        const imageId = source.imageId ?? jsonOf(current.data_json).imageId;
        const asset = getDatabase().prepare('SELECT file_path FROM asset_images WHERE id = ?').get(imageId) as { file_path: string } | undefined;
        if (!asset || asset.file_path !== source.filePath) stale = true;
      }
    }
  } catch { /* old or incomplete run snapshot */ }
  return { path: run.file_path, stale };
}

export function readDocument(projectId: string): CreationCanvasDocument {
  const canvas = canvasOf(projectId);
  const db = getDatabase();
  const nodeRows = db.prepare('SELECT id, kind, position_x, position_y, data_json, created_at FROM creation_canvas_nodes WHERE canvas_id = ? ORDER BY created_at, id').all(canvas.id) as CanvasNodeRow[];
  const runRows = db.prepare(`SELECT r.id, r.job_id, r.node_id, r.kind, r.status, r.progress, r.prompt, r.input_json,
                                     r.file_path, r.error_message, r.created_at,
                                     COALESCE(json_extract(r.input_json, '$.providerName'), json_extract(r.input_json, '$.provider'), '生成服务') AS provider
                                FROM creation_canvas_runs r WHERE r.canvas_id = ? ORDER BY r.created_at DESC`).all(canvas.id) as CanvasRunRow[];
  const byNode = new Map<string, CanvasRunRow[]>();
  for (const row of runRows) byNode.set(row.node_id, [...(byNode.get(row.node_id) ?? []), row]);
  const nodes = nodeRows.map((row): CreationCanvasNode => {
    const data = jsonOf(row.data_json);
    const runs = byNode.get(row.id) ?? [];
    const selectedRunId = typeof data.selectedRunId === 'string' && runs.some((run) => run.id === data.selectedRunId) ? data.selectedRunId : (runs.find((run) => run.status === 'succeeded')?.id ?? null);
    const selected = runs.find((run) => run.id === selectedRunId);
    const preview = previewPath(row.kind, data, selected);
    return {
      id: row.id, kind: row.kind, x: row.position_x, y: row.position_y, data,
      title: titleOf(row.kind, data),
      subtitle: row.kind === 'asset_image' ? `${String(data.assetType ?? '素材')} · ${String(data.versionLabel ?? '')}` : row.kind === 'local_image' ? '本地图片' : row.kind === 'video' ? String(data.durationSeconds ?? 5) + ' 秒' : String(data.aspectRatio ?? '16:9'),
      previewUrl: preview.path ? toMediaUrl(preview.path) : null,
      selectedRunId,
      isStale: preview.stale,
      runs: runs.map((run) => ({ id: run.id, jobId: run.job_id, status: run.status, progress: run.progress, prompt: run.prompt, createdAt: run.created_at, fileUrl: fileExists(run.file_path) ? toMediaUrl(run.file_path!) : null, missing: Boolean(run.file_path && !fileExists(run.file_path)), error: run.error_message, provider: run.provider })),
    };
  });
  const kindById = new Map(nodes.map((node) => [node.id, node.kind]));
  const edgeRows = db.prepare('SELECT id, source_node_id AS source, target_node_id AS target, position, slot FROM creation_canvas_edges WHERE canvas_id = ? ORDER BY position, id').all(canvas.id) as CanvasEdgeRow[];
  // 老数据 slot 为空：按来源类型兜底成 image / audio，不回写历史行
  const edges: CreationCanvasEdge[] = edgeRows.map((row) => ({
    id: row.id,
    source: row.source,
    target: row.target,
    position: row.position,
    slot: (EDGE_SLOTS as string[]).includes(row.slot ?? '')
      ? (row.slot as CreationCanvasEdgeSlot)
      : (defaultSlotOf(kindById.get(row.source) ?? '') as CreationCanvasEdgeSlot),
  }));
  return { id: canvas.id, projectId, name: canvas.name, updatedAt: canvas.updated_at, nodes, edges };
}

function normalizePosition(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error('节点位置不合法');
  return Math.max(-100_000, Math.min(100_000, Math.round(number * 10) / 10));
}

function validateDocument(projectId: string, input: CreationCanvasDocument): void {
  if (!input || typeof input !== 'object' || input.projectId !== projectId) throw new Error('画布项目不匹配');
  if (!Array.isArray(input.nodes) || input.nodes.length > 200) throw new Error('画布节点数量超出上限');
  if (!Array.isArray(input.edges) || input.edges.length > 600) throw new Error('画布连线数量超出上限');
  const ids = new Set<string>();
  for (const node of input.nodes) {
    if (!node || typeof node.id !== 'string' || !/^[\w-]{1,120}$/.test(node.id) || ids.has(node.id)) throw new Error('画布节点标识不合法');
    ids.add(node.id);
    const kind = cleanNodeKind(node.kind);
    const data = node.data && typeof node.data === 'object' && !Array.isArray(node.data) ? node.data : {};
    if (kind === 'asset_image') {
      if (typeof data.imageId !== 'string') throw new Error('资产图片节点缺少图片标识');
      const row = getDatabase().prepare(`SELECT a.project_id FROM asset_images i JOIN asset_versions v ON v.id = i.asset_version_id JOIN assets a ON a.id = v.asset_id WHERE i.id = ?`).get(data.imageId) as { project_id: string } | undefined;
      if (!row || row.project_id !== projectId) throw new Error('不能连接其他项目的资产图片');
    }
    if (kind === 'local_image' && (typeof data.filePath !== 'string' || !isCanvasInputFile(input.id, data.filePath))) throw new Error('本地图片文件不可用');
    if (kind === 'image' || kind === 'video') {
      if (typeof data.prompt !== 'string' || data.prompt.length > 8000) throw new Error('提示词必须为 8000 字以内的文本');
      if (data.aspectRatio !== undefined && !['16:9', '9:16', '1:1'].includes(String(data.aspectRatio))) throw new Error('画幅不合法');
    }
    if (kind === 'video') {
      const duration = Number(data.durationSeconds ?? 5);
      if (!Number.isFinite(duration) || duration < 1 || duration > 60) throw new Error('视频时长需在 1 至 60 秒之间');
    }
    if (typeof data.selectedRunId === 'string' && (kind === 'image' || kind === 'video')) {
      const run = getDatabase().prepare('SELECT 1 FROM creation_canvas_runs WHERE id = ? AND node_id = ? AND canvas_id = ?').get(data.selectedRunId, node.id, input.id);
      if (!run) throw new Error('所选结果不属于当前节点');
    }
  }
  const pairs = new Set<string>();
  const adjacency = new Map<string, string[]>();
  const kindById = new Map(input.nodes.map((node) => [node.id, cleanNodeKind(node.kind)]));
  for (const edge of input.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target) || edge.source === edge.target) throw new Error('连线节点不在当前画布中');
    const key = `${edge.source}\0${edge.target}`;
    if (pairs.has(key)) throw new Error('画布中存在重复连线');
    pairs.add(key);
    adjacency.set(edge.source, [...(adjacency.get(edge.source) ?? []), edge.target]);
  }
  // 结构规则与界面共用一份：类型兼容、槽位合法、首尾帧与参考图互斥
  const edgeProblem = validateEdgeStructure(input.edges, (nodeId) => kindById.get(nodeId) ?? null);
  if (edgeProblem) throw new Error(edgeProblem);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const walk = (id: string): void => {
    if (visiting.has(id)) throw new Error('画布连线不能形成循环');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) walk(next);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of ids) walk(id);
  const serialized = JSON.stringify(input.nodes.map((node) => node.data ?? {}));
  if (serialized.length > 1_000_000) throw new Error('画布参数过大');
}

export function getCreationCanvas(projectId: string): CreationCanvasDocument {
  return readDocument(projectId);
}

export function listCreationCanvasAssets(projectId: string): CreationCanvasAssetOption[] {
  ensureProject(projectId);
  const rows = getDatabase().prepare(`SELECT i.id AS image_id, a.id AS asset_id, v.id AS version_id,
                                            a.name, a.asset_type, v.label AS version_label, i.file_path
                                       FROM assets a JOIN asset_versions v ON v.id = COALESCE(a.active_version_id, (SELECT v2.id FROM asset_versions v2 WHERE v2.asset_id = a.id ORDER BY v2.seq DESC LIMIT 1))
                                       JOIN asset_images i ON i.asset_version_id = v.id
                                      WHERE a.project_id = ? ORDER BY a.name, i.is_primary DESC, i.created_at`).all(projectId) as Array<{ image_id: string; asset_id: string; version_id: string; name: string; asset_type: CreationCanvasAssetOption['assetType']; version_label: string; file_path: string }>;
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (seen.has(row.version_id) || !fileExists(row.file_path)) return [];
    seen.add(row.version_id);
    return [{ id: row.image_id, assetId: row.asset_id, versionId: row.version_id, imageId: row.image_id, name: row.name, assetType: row.asset_type, versionLabel: row.version_label, imageUrl: toMediaUrl(row.file_path), filePath: row.file_path }];
  });
}

export function listCreationCanvasSegments(projectId: string): CreationCanvasSegmentOption[] {
  ensureProject(projectId);
  return getDatabase().prepare(`SELECT s.id, e.id AS episodeId, e.seq AS episodeSeq, e.title AS episodeTitle,
                                       s.seq, s.title
                                  FROM segments s JOIN episodes e ON e.id = s.episode_id
                                 WHERE e.project_id = ? ORDER BY e.seq, s.seq`).all(projectId) as CreationCanvasSegmentOption[];
}

export function saveCreationCanvas(input: CreationCanvasDocument): CreationCanvasDocument {
  if (!input || typeof input.projectId !== 'string') throw new Error('画布参数不合法');
  const current = canvasOf(input.projectId);
  if (input.id !== current.id) throw new Error('画布标识不匹配');
  validateDocument(input.projectId, input);
  const db = getDatabase();
  const now = Date.now();
  const removedInputFiles: string[] = [];
  const save = db.transaction(() => {
    const existing = db.prepare('SELECT id, kind, data_json FROM creation_canvas_nodes WHERE canvas_id = ?').all(current.id) as Array<{ id: string; kind: string; data_json: string }>;
    const wanted = new Map(input.nodes.map((node) => [node.id, node]));
    const remove = db.prepare('DELETE FROM creation_canvas_nodes WHERE id = ? AND canvas_id = ?');
    for (const node of existing) {
      if (!wanted.has(node.id)) {
        const hasRun = db.prepare('SELECT 1 FROM creation_canvas_runs WHERE node_id = ? LIMIT 1').get(node.id);
        if (hasRun) throw new Error('有生成历史的节点不能删除；请保留节点以便回看结果');
        const usedByRun = db.prepare(`SELECT 1 FROM creation_canvas_runs r, json_each(r.input_json, '$.upstream') u
          WHERE json_extract(u.value, '$.nodeId') = ? LIMIT 1`).get(node.id);
        if (usedByRun) throw new Error('这个节点已作为生成结果的参考来源，暂时不能删除');
        const data = jsonOf(node.data_json);
        if (node.kind === 'local_image' && typeof data.filePath === 'string' && isCanvasInputFile(current.id, data.filePath)) {
          removedInputFiles.push(data.filePath);
        }
        remove.run(node.id, current.id);
      }
    }
    const upsert = db.prepare(`INSERT INTO creation_canvas_nodes (id, canvas_id, kind, position_x, position_y, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      position_x=excluded.position_x, position_y=excluded.position_y, data_json=excluded.data_json, updated_at=excluded.updated_at
      WHERE creation_canvas_nodes.canvas_id=excluded.canvas_id AND creation_canvas_nodes.kind=excluded.kind`);
    for (const node of input.nodes) {
      const old = existing.find((item) => item.id === node.id);
      if (!old && db.prepare('SELECT 1 FROM creation_canvas_nodes WHERE id = ?').get(node.id)) throw new Error('节点标识已在其他画布中使用');
      upsert.run(node.id, current.id, cleanNodeKind(node.kind), normalizePosition(node.x), normalizePosition(node.y), JSON.stringify(node.data ?? {}), now, now);
    }
    db.prepare('DELETE FROM creation_canvas_edges WHERE canvas_id = ?').run(current.id);
    const insertEdge = db.prepare('INSERT INTO creation_canvas_edges (id, canvas_id, source_node_id, target_node_id, position, slot, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    input.edges.forEach((edge, index) => insertEdge.run(edge.id || `ce_${randomUUID()}`, current.id, edge.source, edge.target, index, edge.slot ?? null, now));
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 120) : '创作画布';
    db.prepare('UPDATE creation_canvases SET name = ?, viewport_json = ?, updated_at = ? WHERE id = ?').run(name, '{}', now, current.id);
  });
  save();
  for (const relative of removedInputFiles) {
    try { unlinkSync(path.resolve(mediaRoot(), relative)); } catch { /* missing or locked files are harmless; project cleanup can retry */ }
  }
  return readDocument(input.projectId);
}

export async function addCreationCanvasImages(projectId: string, canvasId: string, files: string[]): Promise<CreationCanvasDocument> {
  const canvas = canvasOf(projectId);
  if (canvas.id !== canvasId) throw new Error('画布不存在');
  if (!Array.isArray(files) || files.length < 1 || files.length > 20) throw new Error('请选择 1 至 20 张图片');
  const db = getDatabase();
  const existing = db.prepare('SELECT COUNT(*) AS n FROM creation_canvas_nodes WHERE canvas_id = ?').get(canvas.id) as { n: number };
  if (existing.n + files.length > 200) throw new Error('画布最多容纳 200 个节点');
  for (const source of files) {
    if (!path.isAbsolute(source) || !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(source) || !existsSync(source)) throw new Error('所选文件不是可读取的图片');
  }
  const root = mediaRoot();
  const dir = path.join(root, 'creation-canvas', canvas.id, 'inputs');
  await mkdir(dir, { recursive: true });
  const now = Date.now();
  const added: Array<{ id: string; title: string; relative: string; target: string; x: number; y: number }> = [];
  for (const [index, source] of files.entries()) {
    const id = `ccn_${randomUUID()}`;
    const ext = path.extname(source).toLowerCase();
    const name = path.basename(source, ext).slice(0, 100) || '本地图片';
    const fileName = `${randomUUID()}${ext}`;
    const relative = path.join('creation-canvas', canvas.id, 'inputs', fileName).split(path.sep).join('/');
    added.push({ id, title: name, relative, target: path.join(dir, fileName), x: 70 + (index % 2) * 760, y: 90 + Math.floor(index / 2) * 290 });
  }
  const copied: string[] = [];
  try {
    for (const [index, source] of files.entries()) {
      await copyFile(source, added[index].target);
      copied.push(added[index].target);
    }
    db.transaction(() => {
      const insert = db.prepare('INSERT INTO creation_canvas_nodes (id, canvas_id, kind, position_x, position_y, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const item of added) insert.run(item.id, canvas.id, 'local_image', item.x, item.y, JSON.stringify({ title: item.title, filePath: item.relative }), now, now);
      db.prepare('UPDATE creation_canvases SET updated_at = ? WHERE id = ?').run(now, canvas.id);
    })();
  } catch (cause) {
    await Promise.all(copied.map((file) => unlink(file).catch(() => undefined)));
    throw cause;
  }
  return readDocument(projectId);
}

export function nodeFrom(db: Database.Database, canvasId: string, nodeId: string): CanvasNodeRow {
  const row = db.prepare('SELECT id, kind, position_x, position_y, data_json, created_at FROM creation_canvas_nodes WHERE id = ? AND canvas_id = ?').get(nodeId, canvasId) as CanvasNodeRow | undefined;
  if (!row) throw new Error('生成节点不在当前画布中');
  return row;
}

export function inputFiles(canvasId: string, node: CanvasNodeRow): CanvasInputs {
  const edges = getDatabase()
    .prepare('SELECT source_node_id AS source, slot FROM creation_canvas_edges WHERE canvas_id = ? AND target_node_id = ? ORDER BY position, id')
    .all(canvasId, node.id) as Array<{ source: string; slot: string | null }>;
  const inputs: CanvasInputs = { images: [], audios: [], firstFrame: null, lastFrame: null, upstream: [] };
  for (const edge of edges) {
    const source = nodeFrom(getDatabase(), canvasId, edge.source);
    const sourceData = jsonOf(source.data_json);
    let relative: string | null = null;
    let runId: string | null = null;
    let imageId: string | undefined;
    if (source.kind === 'asset_image') {
      imageId = typeof sourceData.imageId === 'string' ? sourceData.imageId : '';
      const row = getDatabase().prepare(`SELECT i.file_path FROM asset_images i
        JOIN asset_versions v ON v.id = i.asset_version_id
        JOIN assets a ON a.id = v.asset_id
        JOIN creation_canvases c ON c.project_id = a.project_id
      WHERE i.id = ? AND c.id = ?`).get(imageId, canvasId) as { file_path: string } | undefined;
      relative = row?.file_path ?? null;
    } else if (source.kind === 'local_image') {
      relative = typeof sourceData.filePath === 'string' && isCanvasInputFile(canvasId, sourceData.filePath) ? sourceData.filePath : null;
    }
    else if (source.kind === 'image') {
      runId = typeof sourceData.selectedRunId === 'string' ? sourceData.selectedRunId : null;
      const run = runId ? getDatabase().prepare("SELECT id, file_path, status FROM creation_canvas_runs WHERE id = ? AND canvas_id = ? AND node_id = ?").get(runId, canvasId, source.id) as { id: string; file_path: string | null; status: string } | undefined : undefined;
      if (!run || run.status !== 'succeeded') throw new Error(`请先为「${titleOf(source.kind, sourceData)}」选定一个成功的图片版本`);
      relative = run.file_path;
    }
    if (!relative || !fileExists(relative)) throw new Error(`「${titleOf(source.kind, sourceData)}」的图片文件不可用`);
    const absolute = path.resolve(mediaRoot(), relative);
    const slot = ((EDGE_SLOTS as string[]).includes(edge.slot ?? '') ? edge.slot : defaultSlotOf(source.kind)) as CreationCanvasEdgeSlot;
    if (slot === 'first') inputs.firstFrame = absolute;
    else if (slot === 'last') inputs.lastFrame = absolute;
    else if (slot === 'audio') inputs.audios.push(absolute);
    else inputs.images.push(absolute);
    inputs.upstream.push({ nodeId: source.id, ...(runId ? { runId } : {}), filePath: relative, kind: source.kind, ...(imageId ? { imageId } : {}), slot });
  }
  return inputs;
}

function imageProvider(providerId: string | null): { provider: Provider; apiKey: string } {
  const config = loadConfig();
  const provider = (providerId ? config.providers.find((item) => item.id === providerId) : config.providers.find((item) => item.kind === 'image')) as Provider | undefined;
  if (!provider) throw new Error('还没有图像服务。打开「设置 → 模型服务」添加图像服务');
  if (provider.kind !== 'image') throw new Error('选择的服务不是图像服务');
  const apiKey = loadSecrets()[provider.id] ?? '';
  if (!apiKey) throw new Error(`「${provider.name}」还没有填 API Key`);
  return { provider, apiKey };
}

export function videoProvider(providerId: string | null): { provider: Provider; apiKey: string } {
  const config = loadConfig();
  const provider = (providerId ? config.providers.find((item) => item.id === providerId) : config.providers.find((item) => item.id === config.videoProviderId) ?? config.providers.find((item) => item.kind === 'video')) as Provider | undefined;
  if (!provider || provider.kind !== 'video') throw new Error('还没有视频服务。打开「设置 → 模型服务」添加并选择视频服务');
  const apiKey = loadSecrets()[provider.id] ?? '';
  if ((provider.params.videoBackend ?? 'api') !== 'comfy' && !apiKey) throw new Error(`「${provider.name}」还没有填 API Key`);
  return { provider, apiKey };
}

function reportProgress(canvasId: string, nodeId: string, jobId: string, kind: 'image' | 'video', progress: number, note: string | null, emit?: (payload: CreationCanvasProgress) => void): void {
  const value = Math.max(0, Math.min(100, Math.round(progress)));
  getDatabase().prepare('UPDATE creation_canvas_runs SET progress = ? WHERE job_id = ?').run(value, jobId);
  getDatabase().prepare('UPDATE jobs SET progress = ? WHERE id = ?').run(value, jobId);
  emit?.({ canvasId, nodeId, jobId, kind, progress: value, note });
}

async function runImage(input: { canvasId: string; projectId: string; node: CanvasNodeRow; inputs: CanvasInputs; ack: boolean; emit?: (payload: CreationCanvasProgress) => void }): Promise<void> {
  const data = jsonOf(input.node.data_json);
  const { provider, apiKey } = imageProvider(typeof data.providerId === 'string' ? data.providerId : null);
  const referenceFiles = input.inputs.images;
  if (referenceFiles.length && !input.ack) throw new Error('图像服务的多图参考能力尚未核实。请确认当前模型支持参考图片后再运行');
  const prompt = String(data.prompt ?? '').trim();
  if (!prompt) throw new Error('请先填写图片提示词');
  const style = getProjectAssetStyle(input.projectId);
  const fullPrompt = [prompt, style.prompt].filter(Boolean).join('\n\n');
  const aspectRatio = String(data.aspectRatio ?? '16:9');
  const imageSize = String(data.imageSize ?? '1K');
  const snapshot = { providerName: provider.name, providerId: provider.id, model: provider.model, prompt: fullPrompt, userPrompt: prompt, aspectRatio, imageSize, references: referenceFiles.length, upstream: input.inputs.upstream, projectStyleHash: style.hash, projectStyle: style.profile };
  await executeRun({ ...input, upstream: input.inputs.upstream, kind: 'image', prompt: fullPrompt, providerName: provider.name, snapshot }, async (jobId, signal, progress) => {
    const images = await Promise.all(referenceFiles.map(async (file) => imageDataUrl(file)));
    progress(8, images.length ? `已准备 ${images.length} 张参考图` : '正在提交图像任务');
    const taskId = await submitTask({ providerId: provider.id, providerName: provider.name, baseUrl: provider.baseUrl.replace(/\/+$/, ''), apiKey, model: provider.model }, { model: provider.model, prompt: fullPrompt, images, aspectRatio, imageSize, replyType: 'async' });
    getDatabase().prepare('UPDATE creation_canvas_runs SET provider_task_id = ? WHERE job_id = ?').run(taskId, jobId);
    getDatabase().prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(JSON.stringify({ providerTaskId: taskId, providerId: provider.id, providerName: provider.name, backend: 'api' }), jobId);
    progress(10, '图像服务处理中');
    const remote = await waitForTask({ providerId: provider.id, providerName: provider.name, baseUrl: provider.baseUrl.replace(/\/+$/, ''), apiKey, model: provider.model }, taskId, { noun: '图片', intervalMs: POLL_INTERVAL_MS, timeoutMs: IMAGE_WAIT_MS, signal, onPoll: (poll) => progress(10 + Math.round((poll.percent ?? 0) * .8), poll.status) });
    const response = await fetch(remote, { signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
    if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error('图片下载回来是空的');
    const ext = extOf(response.headers.get('content-type'), '.png');
    const root = path.join(mediaRoot(), 'creation-canvas', input.canvasId, 'outputs');
    await mkdir(root, { recursive: true });
    const relative = path.join('creation-canvas', input.canvasId, 'outputs', `${randomUUID()}${ext}`).split(path.sep).join('/');
    await writeFile(path.join(mediaRoot(), relative), buffer);
    return { filePath: relative, providerTaskId: taskId, output: { remoteUrl: sanitize(remote, apiKey), bytes: buffer.length } };
  });
}

async function runVideo(input: { canvasId: string; projectId: string; node: CanvasNodeRow; inputs: CanvasInputs; ack: boolean; emit?: (payload: CreationCanvasProgress) => void }): Promise<void> {
  const data = jsonOf(input.node.data_json);
  const { provider, apiKey } = videoProvider(typeof data.providerId === 'string' ? data.providerId : null);
  const prompt = String(data.prompt ?? '').trim();
  if (!prompt) throw new Error('请先填写视频提示词');
  const backendId = provider.params.videoBackend ?? 'api';
  // 节点级模型优先；选了模型就按模型的能力算档位，没选跟随服务。
  // 节点上残留的模型若不属于当前后端（换过服务），忽略它，免得请求发到不支持的服务。
  const rawModel = typeof data.model === 'string' ? data.model.trim() : '';
  const modelName =
    (backendId === 'comfy' || modelSupportsBackend(rawModel, backendId) ? rawModel : '') || provider.model || '';
  // ComfyUI 跑工作流，不看模型能力表；线上 API 与 New API 都按模型档位收敛
  const knownModel = backendId === 'comfy' ? null : videoModelOf(modelName);

  let durationSeconds: number;
  let ratio: string;
  let resolution: string;
  let notes: string[] = [];
  if (knownModel) {
    const normalized = normalizeVideoSettings(knownModel, {
      durationSeconds: data.durationSeconds ?? 5,
      resolution: data.resolution,
      aspectRatio: data.aspectRatio,
    });
    if (normalized.problems.length > 0) throw new Error(normalized.problems[0]);
    durationSeconds = normalized.durationSeconds;
    // 能力表决定画幅写法：word 模型在组包层翻成 landscape，ratio 模型保持 16:9
    ratio = normalized.aspectRatio;
    resolution = normalized.resolution;
    notes = normalized.notes;
  } else {
    const caps = backendId === 'comfy' ? comfyCapsOf(provider.params.videoMaxSeconds) : capsOf(modelName, provider.params.videoMaxSeconds);
    const raw = ratioOf(String(data.aspectRatio ?? '16:9'), caps.ratioMode);
    ratio = raw.value;
    resolution = String(data.resolution ?? caps.resolution);
    durationSeconds = Number(data.durationSeconds ?? 5);
    if (!Number.isFinite(durationSeconds) || durationSeconds > caps.maxSeconds) throw new Error(`当前服务单次最多支持 ${caps.maxSeconds} 秒`);
    if (raw.note) notes = [raw.note];
  }

  if (backendId !== 'comfy' && !knownModel && input.inputs.images.length && !input.ack) {
    throw new Error('运行前请确认当前视频服务支持图片首帧输入');
  }

  const style = getProjectAssetStyle(input.projectId);
  const transformed = knownModel?.id === 'minimax-h3' && typeof data.h3Prompt === 'string' ? data.h3Prompt.trim() : '';
  let fullPrompt: string;
  if (transformed) {
    // 转化结果只在来源没变时可用：改了原文、时长、画幅或素材，就得重新转化
    const expected = h3SourceKey({
      prompt,
      durationSeconds,
      resolution,
      aspectRatio: ratio,
      images: input.inputs.images.length,
      audios: input.inputs.audios.length,
      firstFrame: Boolean(input.inputs.firstFrame),
      lastFrame: Boolean(input.inputs.lastFrame),
    });
    if (data.h3PromptFrom !== expected) {
      throw new Error('转化结果已失效：提示词、时长或素材有变化，请重新转化或清除');
    }
    fullPrompt = transformed;
  } else {
    fullPrompt = [prompt, style.prompt].filter(Boolean).join('\n\n');
  }
  const request: VideoRequest = {
    prompt: fullPrompt,
    durationSeconds,
    aspectRatio: ratio,
    resolution,
    model: modelName,
    referenceImages: input.inputs.images,
    referenceAudios: backendId !== 'comfy' ? input.inputs.audios : [],
    firstFrame: backendId !== 'comfy' ? input.inputs.firstFrame : null,
    lastFrame: backendId !== 'comfy' ? input.inputs.lastFrame : null,
  };
  const backend = videoBackendOf(backendId);
  const blocked = backend.check(request);
  if (blocked) throw new Error(blocked);
  const snapshot = {
    providerName: provider.name,
    providerId: provider.id,
    model: modelName,
    backend: backendId,
    prompt: fullPrompt,
    userPrompt: prompt,
    promptSource: transformed ? 'h3-transform' : 'original',
    durationSeconds,
    aspectRatio: ratio,
    resolution,
    references: input.inputs.images.length,
    audios: input.inputs.audios.length,
    firstFrame: Boolean(input.inputs.firstFrame),
    lastFrame: Boolean(input.inputs.lastFrame),
    notes,
    upstream: input.inputs.upstream,
    projectStyleHash: style.hash,
    projectStyle: style.profile,
  };
  await executeRun({ ...input, upstream: input.inputs.upstream, kind: 'video', prompt: fullPrompt, providerName: provider.name, snapshot }, async (jobId, signal, progress) => {
    const controllerContext = { providerId: provider.id, providerName: provider.name, baseUrl: provider.baseUrl.replace(/\/+$/, ''), apiKey, model: provider.model, params: provider.params, signal };
    const result = await backend.generate(controllerContext, request, (value) => progress(10 + Math.round(value.percent * .8), value.note), {
      onAccepted: (taskId) => {
        getDatabase().prepare('UPDATE creation_canvas_runs SET provider_task_id = ? WHERE job_id = ?').run(taskId, jobId);
        getDatabase().prepare('UPDATE jobs SET output_json = ? WHERE id = ?').run(JSON.stringify({ providerTaskId: taskId, providerId: provider.id, providerName: provider.name, backend: backendId }), jobId);
      },
    });
    const root = path.join(mediaRoot(), 'creation-canvas', input.canvasId, 'outputs');
    await mkdir(root, { recursive: true });
    const relative = path.join('creation-canvas', input.canvasId, 'outputs', `${randomUUID()}${result.ext}`).split(path.sep).join('/');
    await writeFile(path.join(mediaRoot(), relative), result.buffer);
    return { filePath: relative, providerTaskId: result.taskId, output: { remoteUrl: result.remoteUrl, bytes: result.buffer.length, width: result.width, height: result.height, durationMs: result.durationMs, workflow: result.workflow ?? null } };
  });
}

async function executeRun(input: { canvasId: string; projectId: string; node: CanvasNodeRow; kind: 'image' | 'video'; prompt: string; providerName: string; snapshot: Record<string, unknown>; upstream: CanvasUpstream[]; emit?: (payload: CreationCanvasProgress) => void }, work: (jobId: string, signal: AbortSignal, progress: (value: number, note: string | null) => void) => Promise<{ filePath: string; providerTaskId: string; output: Record<string, unknown> }>): Promise<void> {
  const db = getDatabase();
  const jobId = `job_${randomUUID()}`;
  const runId = `ccr_${randomUUID()}`;
  const now = Date.now();
  const data = jsonOf(input.node.data_json);
  const prior = db.prepare("SELECT id FROM creation_canvas_runs WHERE node_id = ? AND status IN ('queued', 'running') LIMIT 1").get(input.node.id);
  if (prior) throw new Error('这个生成节点已有任务在运行');
  const jobInput = { canvasId: input.canvasId, nodeId: input.node.id, nodeTitle: titleOf(input.node.kind, data), kind: input.kind, ...input.snapshot };
  const insert = db.transaction(() => {
    db.prepare(`INSERT INTO jobs (id, project_id, episode_id, target_type, target_id, kind, node_id, request_key, status, progress, input_json, created_at, started_at)
      VALUES (?, ?, NULL, 'creation_canvas_node', ?, ?, ?, ?, 'running', 1, ?, ?, ?)`).run(jobId, input.projectId, input.node.id, input.kind === 'image' ? 'image_gen' : 'video_gen', input.node.id, `${input.node.id}:${input.kind}:${now}:${randomUUID().slice(0, 8)}`, JSON.stringify(jobInput), now, now);
    db.prepare(`INSERT INTO creation_canvas_runs (id, canvas_id, node_id, job_id, kind, status, progress, prompt, input_json, created_at)
      VALUES (?, ?, ?, ?, ?, 'running', 1, ?, ?, ?)`).run(runId, input.canvasId, input.node.id, jobId, input.kind, input.prompt, JSON.stringify(input.snapshot), now);
  });
  insert();
  db.prepare('UPDATE creation_canvases SET updated_at = ? WHERE id = ?').run(now, input.canvasId);
  const controller = new AbortController();
  running.set(jobId, controller);
  let completedFile: string | null = null;
  const progress = (value: number, note: string | null): void => reportProgress(input.canvasId, input.node.id, jobId, input.kind, value, note, input.emit);
  const task = (async (): Promise<void> => {
    try {
      progress(1, '准备中');
      const result = await work(jobId, controller.signal, progress);
      completedFile = result.filePath;
      if (controller.signal.aborted) throw new Error('已取消');
      const finish = Date.now();
      db.transaction(() => {
        db.prepare("UPDATE creation_canvas_runs SET status='succeeded', progress=100, file_path=?, provider_task_id=?, input_json=?, finished_at=? WHERE job_id=?")
          .run(result.filePath, result.providerTaskId, JSON.stringify({ ...input.snapshot, output: result.output }), finish, jobId);
        db.prepare("UPDATE jobs SET status='succeeded', progress=100, output_json=?, finished_at=? WHERE id=?")
          .run(JSON.stringify({ providerTaskId: result.providerTaskId, providerName: input.providerName, filePath: result.filePath, ...result.output }), finish, jobId);
        const current = nodeFrom(db, input.canvasId, input.node.id);
        db.prepare('UPDATE creation_canvas_nodes SET data_json=?, updated_at=? WHERE id=?')
          .run(JSON.stringify({ ...jsonOf(current.data_json), selectedRunId: runId }), finish, input.node.id);
      })();
      progress(100, '生成完成');
    } catch (cause) {
      if (completedFile) await unlink(path.join(mediaRoot(), completedFile)).catch(() => undefined);
      const message = cause instanceof Error ? cause.message : String(cause);
      const status = controller.signal.aborted ? 'cancelled' : 'failed';
      const finish = Date.now();
      db.prepare('UPDATE creation_canvas_runs SET status=?, error_message=?, finished_at=? WHERE job_id=?').run(status, message.slice(0, 500), finish, jobId);
      db.prepare('UPDATE jobs SET status=?, error_message=?, finished_at=? WHERE id=?').run(status, message.slice(0, 500), finish, jobId);
      throw cause;
    } finally {
      running.delete(jobId);
      activeRuns.delete(jobId);
    }
  })();
  activeRuns.set(jobId, task);
  await task;
}

export async function runCreationCanvasNode(projectId: string, canvasId: string, nodeId: string, acknowledgeImageReferences: boolean, emit?: (payload: CreationCanvasProgress) => void): Promise<CreationCanvasDocument> {
  const canvas = canvasOf(projectId);
  if (canvas.id !== canvasId) throw new Error('画布不存在');
  const node = nodeFrom(getDatabase(), canvasId, nodeId);
  if (node.kind !== 'image' && node.kind !== 'video') throw new Error('请选择图片或视频生成节点');
  const inputs = inputFiles(canvasId, node);
  if (node.kind === 'image') await runImage({ canvasId, projectId, node, inputs, ack: acknowledgeImageReferences, emit });
  else await runVideo({ canvasId, projectId, node, inputs, ack: acknowledgeImageReferences, emit });
  return readDocument(projectId);
}

export function cancelCreationCanvasRun(jobId: string): void {
  const row = getDatabase().prepare("SELECT id, status FROM jobs WHERE id = ? AND target_type = 'creation_canvas_node'").get(jobId) as { id: string; status: string } | undefined;
  if (!row) throw new Error('画布任务不存在');
  if (row.status !== 'running' && row.status !== 'queued') return;
  const controller = running.get(jobId);
  if (controller) controller.abort();
  else {
    const now = Date.now();
    getDatabase().prepare("UPDATE jobs SET status='cancelled', error_message='已取消', finished_at=? WHERE id=?").run(now, jobId);
    getDatabase().prepare("UPDATE creation_canvas_runs SET status='cancelled', error_message='已取消', finished_at=? WHERE job_id=?").run(now, jobId);
  }
}

/** 项目删除前中断尚未完成的画布任务，防止远端返回后再次落下孤儿媒体文件。 */
export async function cancelCreationCanvasRunsForProject(projectId: string): Promise<void> {
  const rows = getDatabase().prepare(`SELECT r.job_id FROM creation_canvas_runs r
    JOIN creation_canvases c ON c.id = r.canvas_id
    WHERE c.project_id = ? AND r.status IN ('queued', 'running')`).all(projectId) as Array<{ job_id: string }>;
  for (const row of rows) cancelCreationCanvasRun(row.job_id);
  await Promise.all(rows.flatMap(({ job_id }) => {
    const task = activeRuns.get(job_id);
    return task ? [task.catch(() => undefined)] : [];
  }));
}

export async function addCreationCanvasImagesFromDialog(projectId: string, canvasId: string, files: string[]): Promise<CreationCanvasDocument> {
  return addCreationCanvasImages(projectId, canvasId, files);
}

export async function saveCreationCanvasImage(projectId: string, canvasId: string, nodeId: string, runId: string, versionId: string): Promise<void> {
  const canvas = canvasOf(projectId);
  if (canvas.id !== canvasId) throw new Error('画布不存在');
  const run = getDatabase().prepare("SELECT r.job_id, r.file_path, r.status FROM creation_canvas_runs r JOIN creation_canvas_nodes n ON n.id = r.node_id WHERE r.id = ? AND r.node_id = ? AND r.canvas_id = ? AND n.kind = 'image'").get(runId, nodeId, canvasId) as { job_id: string; file_path: string | null; status: string } | undefined;
  if (!run || run.status !== 'succeeded' || !run.file_path || !fileExists(run.file_path)) throw new Error('请选择一个可用的已完成图片结果');
  const version = getDatabase().prepare('SELECT v.content_hash, a.project_id FROM asset_versions v JOIN assets a ON a.id = v.asset_id WHERE v.id = ?').get(versionId) as { content_hash: string; project_id: string } | undefined;
  if (!version || version.project_id !== projectId) throw new Error('目标资产造型不属于当前项目');
  const style = getProjectAssetStyle(projectId);
  await addCanvasImageToVersion({ versionId, sourcePath: run.file_path, jobId: run.job_id, contentHash: version.content_hash, styleHash: style.hash });
}

export async function saveCreationCanvasVideo(projectId: string, canvasId: string, nodeId: string, runId: string, segmentId: string): Promise<void> {
  const canvas = canvasOf(projectId);
  if (canvas.id !== canvasId) throw new Error('画布不存在');
  const run = getDatabase().prepare("SELECT r.job_id, r.file_path, r.status, r.input_json FROM creation_canvas_runs r JOIN creation_canvas_nodes n ON n.id=r.node_id WHERE r.id=? AND r.node_id=? AND r.canvas_id=? AND r.kind='video' AND n.kind='video'").get(runId, nodeId, canvasId) as { job_id: string; file_path: string | null; status: string; input_json: string } | undefined;
  if (!run || run.status !== 'succeeded' || !run.file_path || !fileExists(run.file_path)) throw new Error('请选择一个可用的已完成视频结果');
  const segment = getDatabase().prepare(`SELECT s.id, s.episode_id, s.content_hash, e.project_id
                                         FROM segments s JOIN episodes e ON e.id=s.episode_id
                                        WHERE s.id=?`).get(segmentId) as { id: string; episode_id: string; content_hash: string; project_id: string } | undefined;
  if (!segment || segment.project_id !== projectId) throw new Error('目标分镜段不属于当前项目');
  const snapshot = jsonOf(run.input_json);
  const output = snapshot.output && typeof snapshot.output === 'object' ? snapshot.output as Record<string, unknown> : {};
  const hasSelected = (getDatabase().prepare("SELECT COUNT(*) AS n FROM outputs WHERE segment_id=? AND kind='video' AND is_selected=1").get(segmentId) as { n: number }).n;
  const durationMs = Number(output.durationMs);
  const bytes = Number(output.bytes);
  const now = Date.now();
  getDatabase().prepare(`INSERT INTO outputs (id, job_id, episode_id, segment_id, kind, provider, local_path,
      duration_ms, size_bytes, source_hash, is_selected, created_at)
      VALUES (?, ?, ?, ?, 'video', ?, ?, ?, ?, ?, ?, ?)`)
    .run(`out_${randomUUID()}`, run.job_id, segment.episode_id, segment.id, String(snapshot.providerName ?? '创作画布'), run.file_path,
      Number.isFinite(durationMs) ? durationMs : null, Number.isFinite(bytes) ? bytes : null, segment.content_hash, hasSelected ? 0 : 1, now);
}
