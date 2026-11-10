import { createHash } from 'node:crypto';
import { getDatabase } from '../core/db';
import { getProjectAssetStyle } from './asset-style';
import { assetEvidenceExcerpts } from '../../shared/asset-prompt.mjs';
import type { AssetPromptEvidence } from '../../shared/asset-prompt.mjs';
import type { AssetType } from '../../shared/contract';

export function assetPromptContext(versionId: string) {
  const db = getDatabase();
  const row = db.prepare(`SELECT v.label, v.description, v.gen_prompt, a.id AS asset_id, a.name, a.asset_type,
    a.project_id, a.origin_episode_id, a.source_quote FROM asset_versions v JOIN assets a ON a.id=v.asset_id WHERE v.id=?`)
    .get(versionId) as { label: string; description: string; gen_prompt: string | null; asset_id: string; name: string; asset_type: AssetType; project_id: string; origin_episode_id: string | null; source_quote: string | null } | undefined;
  if (!row) throw new Error('这个造型不存在');
  const episode = row.origin_episode_id ? db.prepare('SELECT title,script_text FROM episodes WHERE id=? AND project_id=?').get(row.origin_episode_id, row.project_id) as { title: string; script_text: string } | undefined : undefined;
  const text = episode?.script_text ?? '';
  const evidence: AssetPromptEvidence[] = [{ id: 'description', kind: 'description', label: '当前资产描述（已记录）', text: row.description }];
  if (row.source_quote && text.includes(row.source_quote)) evidence.push({ id: 'quote', kind: 'quote', label: '原文摘录', text: row.source_quote });
  evidence.push(...assetEvidenceExcerpts(text, row.name, row.source_quote ?? ''));
  const peers = db.prepare(`SELECT a.id, a.name, v.label, v.description, v.gen_prompt AS genPrompt FROM assets a
    JOIN asset_versions v ON v.id=a.active_version_id WHERE a.project_id=? AND a.asset_type=? AND a.id<>?
    ORDER BY (a.origin_episode_id IS ?) DESC, a.name, a.id LIMIT 6`).all(row.project_id, row.asset_type, row.asset_id, row.origin_episode_id) as Array<{ id: string; name: string; label: string; description: string; genPrompt: string | null }>;
  const style = getProjectAssetStyle(row.project_id);
  const fingerprint = createHash('sha256').update(JSON.stringify({ versionId, row, text, peers, styleHash: style.hash })).digest('hex');
  return { versionId, name: row.name, type: row.asset_type, label: row.label, description: row.description, current: row.gen_prompt,
    evidence, peers: peers.map(peer => ({ ...peer, description: peer.description.slice(0, 1000), genPrompt: peer.genPrompt?.slice(0, 1800) ?? null })),
    episodeTitle: episode?.title ?? null, style, fingerprint };
}

export function assertAssetPromptContext(versionId: string, fingerprint: string): void {
  if (!fingerprint || assetPromptContext(versionId).fingerprint !== fingerprint) throw new Error('资产、原文、同类资产或全局风格已变化，请重新展开提示词后再保存');
}
