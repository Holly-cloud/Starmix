// 前文只提供经过核验的事实证据，不提供旧镜头、承接自由文本或整集摘要。
export function usedPriorFactIds(plan, block = null) {
  const scenes = plan.scenes.filter(scene => !block || block.sceneIds.includes(scene.id));
  const entities = plan.entities.filter(entity => !block || block.entityIds.includes(entity.id));
  return [...new Set([...scenes.flatMap(scene => Object.values(scene.inheritedFrom ?? {})), ...entities.flatMap(entity => entity.priorFactIds ?? [])])];
}
export function selectedPriorContext(context, plan, block = null) {
  if (!context) return undefined;
  const ids = usedPriorFactIds(plan, block);
  return { ...context, facts: context.facts.filter(fact => ids.includes(fact.id)), ...(ids.length ? {} : { dependency: undefined }) };
}
export function priorEvidence(context) {
  return [...new Map((context?.facts ?? []).flatMap(fact => fact.spans).map(span => [span.id, span])).values()];
}
export function validatePriorReferences(plan, context) {
  const errors = [], available = new Map((context?.facts ?? []).map(fact => [fact.id, fact]));
  const firstScene = plan.beats?.[0]?.sceneId;
  for (const scene of plan.scenes) {
    if (Object.keys(scene.inheritedFrom ?? {}).length && !['inherited', 'user'].includes(scene.status)) errors.push('引用前集事实的场景必须明确标为继承前文');
    for (const [field, id] of Object.entries(scene.inheritedFrom ?? {})) {
      const fact = available.get(id);
      if (!['location', 'time'].includes(field) || !context?.enabled || !context.dependency || !fact || fact.kind !== field || fact.value !== scene[field]) errors.push('继承的地点/时间必须对应本次提供的前集事实，不能伪造或改写依据');
      if (scene.id !== firstScene) errors.push('前集地点/时间只能作为本集第一个连续场景的继承依据');
    }
  }
  for (const entity of plan.entities) for (const id of entity.priorFactIds ?? []) {
    const fact = available.get(id);
    if (!context?.enabled || !context.dependency || entity.type !== 'scene' || !fact || fact.kind !== 'location' || entity.name !== fact.value || entity.aliases.length || !plan.scenes.some(scene => scene.entityId === entity.id && scene.inheritedFrom?.location === id)) errors.push('前集事实只可证明已继承场景的地点实体，不可据此带入旧人物、别名或道具');
  }
  return [...new Set(errors)];
}

/** 仅截取足以逐字证明地点/时间的来源片段，避免把整场或整集带入新任务。 */
export function exactFactEvidence(spans, value, sourceText) {
  const wanted = value.replace(/\s+/gu, '');
  if (!wanted) return [];
  let best = [], bestSize = Infinity;
  for (let i = 0; i < spans.length; i++) {
    let source = '', size = 0;
    for (let j = i; j < spans.length && j < i + 4; j++) {
      if (j > i && spans[j - 1].end !== spans[j].start) {
        if (sourceText === undefined || sourceText.slice(spans[j - 1].end, spans[j].start).trim()) break;
      }
      size += spans[j].text.length;
      if (size > 2000) break;
      source += spans[j].text.replace(/\s+/gu, '');
      if (source.includes(wanted)) {
        if (size < bestSize) { best = spans.slice(i, j + 1); bestSize = size; }
        break;
      }
    }
  }
  return best;
}
