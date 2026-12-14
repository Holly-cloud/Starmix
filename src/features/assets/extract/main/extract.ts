// 资产提取：原文（小说或剧本）→ 模型候选 → 预览比对 → 覆盖式落库。
// 不直接访问分镜绑定表：引用检查与解绑由 AssetUsagePort 注入。

import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { getDatabase } from '../../../../platform/core/db';
import { mediaRoot } from '../../../../platform/core/media-paths';
import { notifyAssetImagesChanged } from '../../../../platform/core/asset-image-events';
import { canonicalKey } from '../../../../../db/lib/hash.mjs';
import { chatJson } from '../../../../platform/render/llm';
import { renderPrompt, skillForTask } from '../../../../platform/render/skills';
import type {
  AssetExtractionApplyResult,
  AssetExtractionExisting,
  AssetExtractionPreview,
  AssetType,
  AssetUsagePort,
  ExtractionResult,
} from '../../contract';
import type { SplitEngineId } from '../../../../platform/contract';
import { applyExtraction } from './apply';
import { insertAsset } from './catalog';
import { normalizeExtractionItems, normalizeExtractionTargets } from './normalize';
import { readAssetSource, type AssetSource } from './source';

interface PendingExtraction {
  episodeId: string;
  projectId: string;
  source: Pick<AssetSource, 'kind' | 'hash'>;
  promptVersion: string;
  candidates: AssetExtractionPreview['candidates'];
  skipped: Array<{ name: string; reason: string }>;
  createdAt: number;
}

const pendingExtractions = new Map<string, PendingExtraction>();
const PENDING_TTL = 15 * 60_000;

function prunePendingExtractions(): void {
  const cutoff = Date.now() - PENDING_TTL;
  for (const [token, pending] of pendingExtractions) {
    if (pending.createdAt < cutoff) pendingExtractions.delete(token);
  }
}

async function requestAssetExtraction(
  episodeId: string,
  requestedTargets: string[],
  stylePrompt: string,
  engine: SplitEngineId,
): Promise<{
  payload: unknown;
  promptVersion: string;
  targets: string[];
  episode: AssetSource['episode'];
  source: AssetSource;
}> {
  const db = getDatabase();
  const source = readAssetSource(episodeId, engine);
  const episode = source.episode;

  const targets = normalizeExtractionTargets(requestedTargets);
  if (requestedTargets.length > 0 && targets.length === 0) throw new Error('定向提取名单为空或不合法');
  const overwriting = targets.length === 0;
  const skill = skillForTask('asset-extract');
  const existing = overwriting
    ? []
    : (db
        .prepare(
          `SELECT name, asset_type FROM assets WHERE project_id = ?
           ORDER BY CASE asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, name`,
        )
        .all(episode.project_id) as Array<{ name: string; asset_type: AssetType }>);

  const existingText = overwriting
    ? '（本次为覆盖式重新提取，不提供已有资产清单；请按原文重新列出全部资产）'
    : existing.length === 0
      ? '（还没有任何资产）'
      : existing
          .map(
            (item) =>
              `- ${item.name}（${item.asset_type === 'character' ? '角色' : item.asset_type === 'prop' ? '道具' : '场景'}）`,
          )
          .join('\n');

  const baseUser = renderPrompt(skill.prompt, { existing: existingText, script: source.text, style: stylePrompt });
  const user = targets.length
    ? `${baseUser}\n\n## 本次定向提取名单（最高优先级）\n\n只抽取下面这些被分镜指出缺失的资产，name 必须与名单完全一致；名单之外的资产一律不要输出。\n如果某个名字在原文里找不到足够的可见依据，直接跳过，不要编造。\n\n${targets.map((name) => `- ${name}`).join('\n')}`
    : baseUser;
  const targeted = targets.length
    ? '\n\n【本次定向提取】只输出用户指定名单内的资产，name 必须与名单完全一致；名单外一律不要输出；没有依据时宁可不输出，不得补造。'
    : '';
  const overwrite = overwriting
    ? '\n\n【本次为覆盖式重新提取】不要参考已有资产清单，也不要因为资产库里已有同名资产而省略；请重新输出本集原文里所有会在画面上出现的资产。'
    : '';

  const payload = await chatJson(
    {
      task: 'asset-extract',
      defaultMaxTokens: 16384,
      system: `${skill.system.trim() || '你是短剧资产抽取器。只输出 JSON 对象，不要解释。'}\n\n【应用统一美术约束】\n${stylePrompt}\n此约束优先于技能中固定的画风建议。全局风格不是剧情证据，不得据此补写 description 或 sourceQuote；genPrompt 仅写资产专属可见事实，不固定添加画风。按轮廓、部件关系、材质和可见辨识点展开，不受旧版英文短语或字数模板限制；资料不足不补造事实。${targeted}${overwrite}`,
      user,
    },
    {
      onProgress: () => {},
      monitor: { label: '资产抽取', detail: `第 ${episode.seq} 集 · ${episode.title}` },
    },
  );

  return { payload, promptVersion: skill.version, targets, episode, source };
}

/** 覆盖式提取第一步：只调用模型并对比现有资产，不写库。 */
export async function previewAssetExtraction(
  episodeId: string,
  deps: { stylePrompt: string; usage: AssetUsagePort },
  engine: SplitEngineId = 'classic',
): Promise<AssetExtractionPreview> {
  const { payload, promptVersion, episode, source } = await requestAssetExtraction(
    episodeId,
    [],
    deps.stylePrompt,
    engine,
  );
  const db = getDatabase();
  const { candidates, skipped } = normalizeExtractionItems(payload);
  prunePendingExtractions();

  const rows = db
    .prepare(
      `SELECT a.id, a.name, a.asset_type, a.is_group, a.origin_episode_id,
              (SELECT COUNT(*) FROM asset_versions v WHERE v.asset_id = a.id) AS version_count,
              (SELECT COUNT(*) FROM asset_images i
                 JOIN asset_versions v ON v.id = i.asset_version_id
                WHERE v.asset_id = a.id) AS image_count
         FROM assets a
        WHERE a.project_id = ?
        ORDER BY CASE a.asset_type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, a.name`,
    )
    .all(episode.project_id) as Array<{
    id: string;
    name: string;
    asset_type: AssetType;
    is_group: number;
    origin_episode_id: string | null;
    version_count: number;
    image_count: number;
  }>;

  const referenced = deps.usage.referencedAssetIds(episode.project_id);
  const candidateKeys = new Set(candidates.map((item) => `${item.type}:${canonicalKey(item.name)}`));
  const existing: AssetExtractionExisting[] = rows.map((row) => ({
    assetId: row.id,
    name: row.name,
    type: row.asset_type,
    isGroup: row.is_group === 1,
    versionCount: row.version_count,
    imageCount: row.image_count,
    originEpisodeId: row.origin_episode_id,
    referenced: referenced.has(row.id),
    sameName: candidateKeys.has(`${row.asset_type}:${canonicalKey(row.name)}`),
  }));

  const token = `aex_${randomUUID()}`;
  pendingExtractions.set(token, {
    episodeId,
    projectId: episode.project_id,
    source: { kind: source.kind, hash: source.hash },
    promptVersion,
    candidates,
    skipped,
    createdAt: Date.now(),
  });

  return { token, promptVersion, candidates, existing, skipped };
}

/** 覆盖式提取第二步：清空未保留的现有资产，再写入新批次。 */
export function applyAssetExtraction(
  token: string,
  keepAssetIds: string[],
  usage: AssetUsagePort,
): AssetExtractionApplyResult {
  prunePendingExtractions();
  const pending = pendingExtractions.get(token);
  if (!pending) throw new Error('这次提取已过期，请重新提取');
  if (pending.candidates.length === 0) throw new Error('本次没有提取到可用资产，资产库未改动');

  const db = getDatabase();
  const episode = db.prepare('SELECT id, script_hash, screenplay_hash FROM episodes WHERE id = ?').get(pending.episodeId) as
    | { id: string; script_hash: string | null; screenplay_hash: string | null }
    | undefined;
  if (!episode) {
    pendingExtractions.delete(token);
    throw new Error('这一集不存在');
  }
  const currentHash =
    pending.source.kind === 'novel'
      ? (episode.script_hash ?? '')
      : (episode.screenplay_hash ?? '') || (episode.script_hash ?? '');
  if (currentHash !== pending.source.hash) throw new Error('原文已变化，请重新提取后再覆盖');

  const keep = new Set(keepAssetIds.filter((id): id is string => typeof id === 'string'));
  const skipped = [...pending.skipped];
  const rows = db
    .prepare('SELECT id, name, asset_type FROM assets WHERE project_id = ?')
    .all(pending.projectId) as Array<{ id: string; name: string; asset_type: AssetType }>;

  const candidates = pending.candidates.slice();
  const protectedKeys = new Set<string>();
  const toDelete: string[] = [];
  const filesToRemove: string[] = [];
  let created = 0;
  let removed = 0;
  let kept = 0;

  const run = db.transaction(() => {
    for (const row of rows) {
      const key = `${row.asset_type}:${canonicalKey(row.name)}`;
      if (keep.has(row.id)) {
        kept += 1;
        protectedKeys.add(key);
        continue;
      }

      // 用户没有选择保留：无论是否被分镜引用都清空。先经接口解除镜头绑定，再删资产。
      usage.unbindAsset(row.id);
      const images = db
        .prepare(
          `SELECT i.file_path FROM asset_images i
             JOIN asset_versions v ON v.id = i.asset_version_id
            WHERE v.asset_id = ?`,
        )
        .all(row.id) as Array<{ file_path: string }>;
      for (const image of images) filesToRemove.push(image.file_path);
      toDelete.push(row.id);
    }

    for (const assetId of toDelete) db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
    removed = toDelete.length;

    for (const candidate of candidates) {
      if (protectedKeys.has(`${candidate.type}:${canonicalKey(candidate.name)}`)) {
        skipped.push({ name: candidate.name, reason: '用户选择保留原资产' });
        continue;
      }
      insertAsset({
        projectId: pending.projectId,
        episodeId: pending.episodeId,
        ...candidate,
        promptVersion: pending.promptVersion,
        sourceKind: pending.source.kind,
        sourceScriptHash: pending.source.hash,
      });
      created += 1;
    }
  });

  run();
  pendingExtractions.delete(token);
  for (const assetId of toDelete) notifyAssetImagesChanged(assetId);
  for (const filePath of filesToRemove) void rm(path.join(mediaRoot(), filePath), { force: true });
  return { created, removed, kept, skipped };
}

/** 定向或首次提取：模型输出直接落库，不做覆盖。 */
export async function extractAssets(
  episodeId: string,
  requestedTargets: string[] = [],
  stylePrompt = '',
  engine: SplitEngineId = 'classic',
): Promise<ExtractionResult> {
  const { payload, promptVersion, targets, source } = await requestAssetExtraction(
    episodeId,
    requestedTargets,
    stylePrompt,
    engine,
  );
  return applyExtraction(episodeId, payload, promptVersion, targets, source);
}
