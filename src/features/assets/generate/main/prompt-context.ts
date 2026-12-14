import { createHash } from 'node:crypto';
import type { AssetCatalogPort, AssetPromptEvidence } from '../../contract';
import { assetEvidenceExcerpts } from './prompt-core.mjs';
import { getProjectAssetStyle } from './style';

export function assetPromptContext(catalog: AssetCatalogPort, versionId: string) {
  const facts = catalog.getVersionFacts(versionId);
  if (!facts) throw new Error('这个造型不存在');

  const evidence: AssetPromptEvidence[] = [
    { id: 'description', kind: 'description', label: '当前资产描述（已记录）', text: facts.description },
  ];
  if (facts.sourceQuote && facts.scriptText.includes(facts.sourceQuote)) {
    evidence.push({ id: 'quote', kind: 'quote', label: '原文摘录', text: facts.sourceQuote });
  }
  evidence.push(...assetEvidenceExcerpts(facts.scriptText, facts.name, facts.sourceQuote ?? ''));

  const style = getProjectAssetStyle(facts.projectId);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ versionId, facts, styleHash: style.hash }))
    .digest('hex');

  return {
    versionId,
    name: facts.name,
    type: facts.type,
    label: facts.label,
    description: facts.description,
    current: facts.genPrompt,
    evidence,
    peers: facts.peers.map((peer) => ({
      ...peer,
      description: peer.description.slice(0, 1000),
      genPrompt: peer.genPrompt?.slice(0, 1800) ?? null,
    })),
    episodeTitle: facts.episodeTitle,
    style,
    fingerprint,
  };
}

export function assertAssetPromptContext(catalog: AssetCatalogPort, versionId: string, fingerprint: string): void {
  if (!fingerprint || assetPromptContext(catalog, versionId).fingerprint !== fingerprint) {
    throw new Error('资产、原文、同类资产或全局风格已变化，请重新展开提示词后再保存');
  }
}
