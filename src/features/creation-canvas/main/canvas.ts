import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  CreationCanvasAssetOption,
  CreationCanvasDocument,
  CreationCanvasEdge,
  CreationCanvasEdgeSlot,
  CreationCanvasNode,
  CreationCanvasNodeKind,
} from '../../../platform/contract';
import { getDatabase } from '../../../platform/core/db';
import { mediaRoot, toMediaUrl } from '../../../platform/core/media-paths';
import { loadConfig } from '../../../platform/config/config';
import type { Provider } from '../../../platform/config/config';
import { loadSecrets } from '../../../platform/config/secrets';
import { EDGE_SLOTS, defaultSlotOf } from '../../../platform/canvas/edge-rules.mjs';

type CanvasNodeRow = { id: string; kind: CreationCanvasNodeKind; position_x: number; position_y: number; data_json: string; created_at: number };
type CanvasEdgeRow = { id: string; source: string; target: string; position: number; slot: string | null };
type CanvasRunRow = { id: string; job_id: string; node_id: string; kind: 'image' | 'video'; status: CreationCanvasNode['runs'][number]['status']; progress: number; prompt: string; input_json: string; file_path: string | null; error_message: string | null; created_at: number; provider: string };

function jsonOf(raw: string | null | undefined): Record<string, unknown> {
  try { const value = JSON.parse(raw ?? '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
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
    // 旧画布文档只作为迁移来源；新画布打开时不读取这两条空节点。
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

/** 旧画布文档只读接口：新画布首次打开时读取它完成一次性迁移；项目不存在时返回 null。 */
export function getCreationCanvas(projectId: string): CreationCanvasDocument | null {
  if (!getDatabase().prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) return null;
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

export function imageProvider(providerId: string | null): { provider: Provider; apiKey: string } {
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
