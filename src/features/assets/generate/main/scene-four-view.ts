// 场景四视图：把已保存的视觉设定展开成四段机位文本。
//
// 文本是派生缓存（asset_versions.four_view_prompt），描述或 genPrompt 改动时由提取域清空；
// 这里只负责「没有就展开一次」，不把结果写进内容指纹。

import type { AssetCatalogPort, AssetStyleProfile, AssetVersionFacts } from '../../contract';
import { chatJson } from '../../../../platform/render/llm';
import { renderPrompt, skillForTask } from '../../../../platform/render/skills';
import { compileSceneFourViewText, normalizeSceneFourView } from './four-view-core.mjs';

export async function ensureSceneFourView(
  catalog: AssetCatalogPort,
  versionId: string,
  facts: AssetVersionFacts,
  style: { profile: AssetStyleProfile; prompt: string },
): Promise<string> {
  const cached = catalog.getFourViewPrompt(versionId);
  if (cached) return cached;

  const skill = skillForTask('scene-four-view');
  const user = renderPrompt(skill.prompt, {
    name: facts.name,
    description: facts.description,
    prompt: facts.genPrompt?.trim() || '（尚未保存视觉设定：只按场景说明展开，缺的写进待补，不要编造结构）',
    style: style.prompt,
  });
  const system = `${skill.system}

【应用统一美术约束】
${style.prompt}
此约束只影响表面设计与光影气质，不是场景事实；不得把画风、媒介或镜头参数写进四段视角。`;

  const payload = await chatJson(
    { task: 'scene-four-view', system, user, temperature: 0.5, defaultMaxTokens: 4096 },
    { onProgress: () => {}, monitor: { label: '场景四视图展开', detail: facts.name } },
  );
  const text = compileSceneFourViewText(normalizeSceneFourView(payload));
  catalog.saveFourViewPrompt(versionId, text);
  return text;
}
