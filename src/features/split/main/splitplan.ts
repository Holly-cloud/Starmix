import type { SplitAnalysisProgress, SplitSnapshotView, StartSplitJobInput } from '../../../platform/contract';
import { regroupStory } from './story-grouping.mjs';
import { normalizeFactPlan, repairFactEvidence } from './split-provenance.mjs';
import { canonicalKey } from '../../../../db/lib/hash.mjs';
import { chatJson } from '../../../platform/render/llm';
import { prepareSplit } from './generate';
import { assertSnapshotCurrent, captureSplitSnapshot, discardSplitAnalysis, saveSplitAnalysis, splitSnapshotView } from './split-snapshots';

const planning = new Map<string, AbortController>();

const ANALYSIS_SYSTEM = `你是剧本事实规划员。只分析提供的原文，不写分镜，不补写剧情。只输出 JSON。
先按原文顺序识别实际连续场景，再识别最小完整事件。资料中没有资产库，不得猜测现有资产；也没有预先切好的交付段落，不按字数硬分。
source 里的小片段只是原文坐标，标点不能决定事件边界。把属于同一动作、对白及其说话归属的连续片段合为一个完整事件；一个动作被逗号或换行切成多个片段时仍然只是一个事件，不得把一句话的前半句和后半句分成两个事件。一个事件不能包含多个连续场景，不跨原文章节/场景标题。不为了凑段数拆开对白或捏造事件。
每个body来源片段必须按给定顺序恰好归属一个事件；heading只作证据，不独立建事件。sourceSpanIds只用提供的编号，不能漏掉或重复正文。事件kind只用action/dialogue/inner/memory/background；内心、回忆、背景不得自动变成当前现实动作。
场景地点与时间逐字使用本场景正文或对应场景标题里的原词，取自原文时status=source，原文没写则null且status=unknown。不得借用后面其他场景的地点或时间。继承地点要引用先前明确地点证据且status=inherited；每个连续时空片段独立建sceneId，离开后返回同一地点也新建sceneId，地点实体可以共用。同一连续动作顺带流经的相邻小空间（电梯间→楼道、门口→门内）仍属一个连续时空，只建一个sceneId，不要为每个小空间各建场景；只有动作中断、明确转场或时间跳跃才新建。标题用「/」「、」并列多个地点或标注「外/内」时，那是多个连续时空而不是一个地点：必须按正文实际转场拆成多个sceneId，每个location只写其中一个地点的原词；不得整串照抄标题，也不得把两个地点拼成一个地点实体名。回忆、比喻的地点不能取代当前现实场景。
previousContext只包含上一集已保存结尾的候选地点/时间及原文证据。它不是本集正文；不可把前集事件搬入本集、不可带入旧人物。仅当本集第一个连续场景有明确延续且没有本集明示冲突、转场或时间跳跃时，才可继承缺省的location/time；在该场景的inheritedFrom中按字段引用候选fact.id，status=inherited。无法确定延续时保持null，不猜测。当前原文明确地点、时间或新的时空优先；不得覆盖。场景sourceSpanIds仍须引用本集证据，不得混入前集编号。没有使用则不输出inheritedFrom。引用前集的相对时间仅表示沿用该集原有时刻，不能因“隔天”等字样再次推进一天；参照不明则不继承time。事件仅覆盖本集body，前文证据不建立本集事件。
实体name/aliases使用有证据的原名，不凭相似名字合并身份，不把他/她/老师当作别名；type只用character/scene/prop。地点也列scene实体。不得输出资产ID或人工确认标记。
每个事件只列此时涉及的实体，不把后文人物提前安排进来。event简述原文事件，openingState/closingState只概括有依据的起止状态。程序将依场景、事件及对白负荷组段，用户在预览确认最终段数。
输出结构：{"scenes":[{"id":"scene_1","location":null,"time":null,"sourceSpanIds":["来源编号"],"status":"unknown"}],"entities":[{"id":"entity_1","name":"原文名字","aliases":[],"type":"character","sourceSpanIds":["来源编号"]}],"beats":[{"id":"beat_1","sceneId":"scene_1","kind":"action","sourceSpanIds":["正文编号"],"entityIds":["entity_1"],"event":"完整事件","openingState":null,"closingState":null}]}`;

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
    const plan = prepareSplit(input.episodeId, input.durationTarget, input.count);
    const snapshot = captureSplitSnapshot(plan, input);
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
      const payload = await chatJson({ task: 'shot-split', system: ANALYSIS_SYSTEM,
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
