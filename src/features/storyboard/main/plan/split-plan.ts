import type { SplitAnalysisProgress, SplitSnapshotView, StartSplitJobInput } from '../../../../platform/contract';
import { regroupStory } from './story-grouping.mjs';
import { normalizeFactPlan, repairFactEvidence } from './split-provenance.mjs';
import { canonicalKey } from '../../../../../db/lib/hash.mjs';
import { chatJson } from '../../../../platform/render/llm';
import { planningSystemFor } from './engine-prompts.mjs';
import { assertSnapshotCurrent, captureSplitSnapshot, discardSplitAnalysis, saveSplitAnalysis, splitSnapshotView } from '../store/split-snapshots';

const planning = new Map<string, AbortController>();

export async function prepareSplitSnapshot(input: StartSplitJobInput & { requestId: string }, options: { onProgress?: (progress: SplitAnalysisProgress) => void; signal?: AbortSignal } = {}): Promise<SplitSnapshotView> {
  if (!input.requestId || planning.has(input.requestId)) throw new Error('这次剧情分析已经在进行');
  if ((input.extraPrompt?.length ?? 0) > 2000) throw new Error('系统提示词最多 2000 字');
  if (input.count != null && (!Number.isInteger(input.count) || input.count < 1 || input.count > 80)) throw new Error('期望段数必须是1–80的整数');
  if (options.signal?.aborted) throw new Error('已取消剧情分析');
  const controller = new AbortController();
  // 后台任务取消时要能停掉规划这次付费请求，而不是只停生成
  const onExternalAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  planning.set(input.requestId, controller);
  try {
    const snapshot = captureSplitSnapshot(input);
    let receivedChars = 0;
    let lastReport = 0;
    let lastStage = '';
    const report = (stage: SplitAnalysisProgress['stage']): void => {
      if (controller.signal.aborted) return;
      const now = Date.now();
      if (stage === lastStage && now - lastReport < 150) return;
      lastStage = stage; lastReport = now;
      options.onProgress?.({ requestId: input.requestId, stage, receivedChars });
    };
    report('requesting');
    try {
      const payload = await chatJson({ task: 'shot-split', system: planningSystemFor(snapshot.engine),
        user: JSON.stringify({ episode: { seq: snapshot.episodeSeq, title: snapshot.episodeTitle },
          previousContext: snapshot.priorContext ? { note: snapshot.priorContext.note, facts: snapshot.priorContext.facts } : undefined,
          source: snapshot.spans.map((span) => ({ id: span.id, kind: span.kind, text: span.text })),
        }), timeoutMs: snapshot.llm.timeoutMs, defaultMaxTokens: 204800,
      }, { signal: controller.signal, target: snapshot.llm,
        monitor: { label: '剧情规划', detail: `第 ${snapshot.episodeSeq} 集 · ${snapshot.durationTarget} 秒档` },
        onActivity: () => report('receiving'),
        onProgress: (chars) => { receivedChars = chars; report('receiving'); },
      });
      if (controller.signal.aborted) throw new Error('已取消剧情分析');
      report('checking');
      snapshot.facts = normalizeFactPlan(payload);
      // 地点与资产是两层。模型漏列地点实体时补出原文地点，绝不拿旧场景来填。
      for (const scene of snapshot.facts.scenes) {
        if (!scene.location) continue;
        let entity = snapshot.facts.entities.find((item) => item.type === 'scene' && item.name === scene.location);
        if (!entity) {
          entity = { id: 'place_' + scene.id, name: scene.location, aliases: [], type: 'scene', sourceSpanIds: scene.sourceSpanIds, assetId: null };
          snapshot.facts.entities.push(entity);
        }
        scene.entityId = entity.id;
        if (scene.inheritedFrom?.location) entity.priorFactIds = [scene.inheritedFrom.location];
        for (const beat of snapshot.facts.beats?.filter(item => item.sceneId === scene.id) ?? []) {
          if (!beat.entityIds.includes(entity.id)) beat.entityIds.push(entity.id);
        }
      }
      // 模型已识别事实但漏绑坐标时，只从该场景自己的事件片段补齐精确依据。
      snapshot.facts = repairFactEvidence(snapshot.facts, snapshot.spans);
      if (!snapshot.facts.beats) throw new Error('剧情规划未返回有原文依据的完整事件，请重新分析');
      const grouped = regroupStory(snapshot.sourceText, snapshot.spans, snapshot.facts, { durationTarget: snapshot.durationTarget, requestedCount: input.count ?? null });
      snapshot.blocks = grouped.blocks; snapshot.facts = grouped.facts; snapshot.grouping = grouped.grouping;
      // 规划时就用别名：同一个事物在剧本里换了叫法，也能绑到已有资产。
      // 只在「唯一命中」时绑，多个候选一律不猜，留给检查层或人工处理。
      for (const entity of snapshot.facts.entities) {
        const names = new Set([entity.name, ...entity.aliases].map((name) => canonicalKey(name)).filter(Boolean));
        const matches = snapshot.assets.filter(
          (asset) =>
            asset.versionId &&
            asset.type === entity.type &&
            [asset.name, ...(asset.aliases ?? [])].some((name) => names.has(canonicalKey(name))),
        );
        if (matches.length === 1) entity.assetId = matches[0].id;
      }
      assertSnapshotCurrent(snapshot);
      saveSplitAnalysis(snapshot);
      return splitSnapshotView(snapshot);
    } catch (cause) {
      discardSplitAnalysis(snapshot.id);
      throw cause;
    }
  } finally {
    options.signal?.removeEventListener('abort', onExternalAbort);
    planning.delete(input.requestId);
  }
}

export function cancelSplitSnapshot(requestId: string): void {
  planning.get(requestId)?.abort();
}
