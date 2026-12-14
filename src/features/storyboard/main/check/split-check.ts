// 拆镜检查层：生成完成、写进分镜库之前的收尾。
//
// 第一项能力是资产名判定：草稿说「资产库里没有这个名字」时，先用资产名/别名做确定性解析，
// 剩下的名字连同资产描述批量问一次模型；命中就写别名并绑定，没命中就原样保留缺失提醒。
//
// 三条硬约束：
// 1. 密封快照只读。判定结果只以「别名 + 名字映射」的形式交给 applySplit，绝不回写 snapshot。
// 2. 模型失败不阻塞落库。只降级为「保留缺失 + warning」。
// 3. 别名与分镜在同一个事务里写。由 applySplit 负责，避免出现「别名写了、分镜没写」的脏状态。

import type {
  AssetType,
  SplitApplyInput,
  SplitApplyResult,
  SplitCheckResult,
  SplitItemInput,
  SplitSnapshotAsset,
} from '../../../../platform/contract';
import { canonicalKey } from '../../../../../db/lib/hash.mjs';
import { applySplit } from '../store/apply';
import { getDatabase } from '../../../../platform/core/db';
import { chatJson } from '../../../../platform/render/llm';
import {
  buildAliasIndex,
  findAliasConflict,
  isGenericName,
  listAliasAssets,
  normalizeAlias,
  resolveAlias,
} from '../../../assets';
import { loadSplitSnapshot, type SplitRunSnapshot } from '../store/split-snapshots';

/** 一次最多判这么多名字；再多的留给用户手工处理，避免一次请求过大 */
const MAX_NAMES = 60;
/** 一次最多自动写这么多别名，防止一次误判污染整个项目 */
const MAX_AUTO_ALIASES = 20;
/** 单个资产描述进入提示词的长度 */
const DESCRIPTION_LIMIT = 160;

const CHECK_SYSTEM = `你是短剧资产名判定员。只回答「这些名字里，哪些其实是候选资产的同一个可见对象」。
只输出 JSON，不要解释。
规则：
1. 只有确定指代同一个可见对象时才返回 assetId；只是同类、同场、相关、上下位关系，一律返回 null。
2. 角色只能匹配角色，场景只能匹配场景，道具只能匹配道具。
3. 不得因为名字相似就合并身份；「他」「她」「他们」「众人」「男主」「女主」「老师」「老板」等泛称一律 null。
4. assetId 只能从候选里选，不能编造。
5. 每个输入名字都要有一条输出，顺序不限。
输出结构：{"matches":[{"name":"输入里的名字","assetId":"候选 id 或 null"}]}`;

interface PendingName {
  name: string;
  type: AssetType | null;
  segmentTitle: string;
}

interface LiveVersion {
  versionId: string | null;
  hash: string | null;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** 从 items 里收集段级 missing 与每镜 wanted，按去重后的名字归档 */
function collectNames(items: SplitItemInput[], snapshot: SplitRunSnapshot): PendingName[] {
  const byKey = new Map<string, PendingName>();
  for (const item of items) {
    const title = item.title || `第 ${item.sourceIndex ?? '?'} 段`;
    const names = [...(item.missing ?? []), ...item.shots.flatMap((shot) => shot.wanted ?? [])];
    for (const raw of names) {
      const name = normalizeAlias(raw);
      if (!name) continue;
      const key = canonicalKey(name);
      if (!key || byKey.has(key)) continue;
      const matched = snapshot.facts.entities.filter((entity) => canonicalKey(entity.name) === key);
      byKey.set(key, {
        name,
        type: matched.length === 1 ? (matched[0].type as AssetType) : null,
        segmentTitle: title,
      });
    }
  }
  return [...byKey.values()];
}

/** 只把「快照里有造型、且当前版本没变」的资产列为可绑定候选 */
function candidatesOf(snapshot: SplitRunSnapshot, live: Map<string, LiveVersion>): SplitSnapshotAsset[] {
  return snapshot.assets.filter((asset) => {
    if (!asset.versionId || !asset.versionHash) return false;
    const current = live.get(asset.id);
    return current?.versionId === asset.versionId && current.hash === asset.versionHash;
  });
}

function isBindable(asset: SplitSnapshotAsset | undefined, live: Map<string, LiveVersion>): asset is SplitSnapshotAsset {
  if (!asset?.versionId || !asset.versionHash) return false;
  const current = live.get(asset.id);
  return current?.versionId === asset.versionId && current.hash === asset.versionHash;
}

function liveVersions(projectId: string): Map<string, LiveVersion> {
  const rows = getDatabase()
    .prepare(
      `SELECT a.id, a.active_version_id AS versionId, v.content_hash AS hash
         FROM assets a LEFT JOIN asset_versions v ON v.id = a.active_version_id
        WHERE a.project_id = ?`,
    )
    .all(projectId) as Array<{ id: string; versionId: string | null; hash: string | null }>;
  return new Map(rows.map((row) => [row.id, { versionId: row.versionId, hash: row.hash }]));
}

/** 模型返回只认 matches 数组；坏数据当失败降级，不猜 */
function parseMatches(payload: unknown): Array<{ name: string; assetId: string | null }> {
  const list = Array.isArray(payload) ? payload : (payload as { matches?: unknown } | null)?.matches;
  if (!Array.isArray(list)) throw new Error('模型返回里没有 matches 数组');
  return list
    .map((raw) => {
      const item = (raw ?? {}) as { name?: unknown; assetId?: unknown };
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const assetId = typeof item.assetId === 'string' && item.assetId.trim() ? item.assetId.trim() : null;
      return name ? { name, assetId } : null;
    })
    .filter((item): item is { name: string; assetId: string | null } => item !== null);
}

/**
 * 落库前的检查层入口。
 * 没有待判名字时零模型调用；模型失败时照常落库，只把原因带回结果。
 */
export async function applySplitChecked(
  input: SplitApplyInput & { signal?: AbortSignal },
): Promise<SplitApplyResult> {
  if (!input.snapshotId) return applySplit(input);

  const snapshot = loadSplitSnapshot(input.snapshotId, true);
  const names = collectNames(input.items, snapshot);
  if (names.length === 0) {
    return applySplit({ ...input, check: { status: 'skipped', matched: [], unresolved: [], warning: null } });
  }

  const aliasIndex = buildAliasIndex(listAliasAssets(snapshot.projectId));
  const live = liveVersions(snapshot.projectId);
  const checkable = candidatesOf(snapshot, live);

  const matched: SplitCheckResult['matched'] = [];
  const bindings = new Map<string, { assetId: string; assetName: string }>();
  const pending: PendingName[] = [];
  let warning: string | null = null;

  for (const item of names) {
    if (isGenericName(item.name)) continue;
    const hit = resolveAlias(aliasIndex, item.name, item.type);
    if (!hit) {
      pending.push(item);
      continue;
    }
    bindings.set(canonicalKey(item.name), { assetId: hit.assetId, assetName: hit.name });
    matched.push({ name: item.name, assetId: hit.assetId, assetName: hit.name });
  }

  const toAsk = pending.slice(0, MAX_NAMES);
  if (pending.length > MAX_NAMES) {
    warning = `待判名字超过 ${MAX_NAMES} 个，剩下的请手工处理`;
  }

  let status: SplitCheckResult['status'] = pending.length === 0 && matched.length > 0 ? 'ok' : 'skipped';
  if (toAsk.length > 0 && checkable.length > 0) {
    const byId = new Map(checkable.map((asset) => [asset.id, asset]));
    const byName = new Map(toAsk.map((item) => [canonicalKey(item.name), item]));
    try {
      const payload = await chatJson(
        {
          task: 'shot-split',
          system: CHECK_SYSTEM,
          user: JSON.stringify({
            names: toAsk.map((item) => ({
              name: item.name,
              type: item.type,
              segment: item.segmentTitle,
            })),
            assets: checkable.map((asset) => ({
              id: asset.id,
              name: asset.name,
              type: asset.type,
              description: asset.description.slice(0, DESCRIPTION_LIMIT),
            })),
          }),
          defaultMaxTokens: 4096,
          timeoutMs: snapshot.llm.timeoutMs,
        },
        {
          signal: input.signal,
          target: snapshot.llm,
          // 与拆镜其他请求一致走流式：顶栏能看到「资产名判定」这一笔
          onProgress: () => {},
          monitor: { label: '资产名判定', detail: `第 ${snapshot.episodeSeq} 集 · ${toAsk.length} 个名字` },
        },
      );
      status = 'ok';
      const accepted: Array<{ item: PendingName; asset: SplitSnapshotAsset; alias: string | null }> = [];
      for (const match of parseMatches(payload)) {
        const item = byName.get(canonicalKey(match.name));
        const asset = match.assetId ? byId.get(match.assetId) : undefined;
        if (!item || !asset) continue;
        if (item.type && asset.type !== item.type) continue;
        if (!isBindable(asset, live)) continue;
        // 这个叫法已经属于别的资产：模型判错了，别硬绑
        if (findAliasConflict(aliasIndex, asset.id, asset.type, item.name)) continue;
        accepted.push({
          item,
          asset,
          alias: canonicalKey(item.name) === canonicalKey(asset.name) ? null : item.name,
        });
      }
      // 命中不等于都能写别名：超过上限的只保留原名命中，避免一次误判污染项目
      const aliasCap = accepted.filter((entry) => entry.alias).length > MAX_AUTO_ALIASES;
      const aliasAssignments: Array<{ assetId: string; alias: string }> = [];
      let written = 0;
      for (const entry of accepted) {
        if (entry.alias) {
          if (written >= MAX_AUTO_ALIASES) continue;
          written += 1;
          aliasAssignments.push({ assetId: entry.asset.id, alias: entry.alias });
        }
        bindings.set(canonicalKey(entry.item.name), { assetId: entry.asset.id, assetName: entry.asset.name });
        matched.push({ name: entry.item.name, assetId: entry.asset.id, assetName: entry.asset.name });
      }
      if (aliasCap) warning = `命中过多，只自动写入前 ${MAX_AUTO_ALIASES} 个别名`;
      input = { ...input, aliasAssignments };
    } catch (cause) {
      if (input.signal?.aborted) throw cause;
      status = 'failed';
      warning = errorText(cause).slice(0, 200);
    }
  }

  // unresolved 只算「这次真正问过但没结论」的名字，泛称也算没结论
  const unresolved = names
    .filter((item) => !bindings.has(canonicalKey(item.name)))
    .map((item) => item.name);

  return applySplit({
    ...input,
    check: { status, matched, unresolved, warning },
  });
}
