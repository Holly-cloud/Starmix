// 拆镜的有效原文来源；准备信息与任务快照共用校验，不生成交付段落。
// 引擎决定读哪一列：剧本引擎读 screenplay_text，小说引擎直接读 script_text。
import type { SplitEngineId, SplitSourceStats } from '../../../../platform/contract';
import { getDatabase } from '../../../../platform/core/db';
import { parseScreenplay, spokenChars } from '../../../writing/screenplay/main/screenplay-parse.mjs';
import { getSplitEngine } from '../plan/engines.mjs';
import { novelStats } from './novel-stats.mjs';
import { buildStorySources } from '../plan/story-grouping.mjs';

export function readSplitSource(
  episodeId: string,
  durationTarget: number,
  engineId: SplitEngineId = 'classic',
) {
  const engine = getSplitEngine(engineId);
  if (!engine.targets.includes(durationTarget)) {
    throw new Error(`${engine.label}只支持 ${engine.targets.join(' / ')} 秒段长`);
  }
  const episode = getDatabase().prepare(
    'SELECT id, seq, title, project_id, script_text, screenplay_text, aspect_ratio FROM episodes WHERE id = ?',
  ).get(episodeId) as {
    id: string; seq: number; title: string; project_id: string; script_text: string;
    screenplay_text: string; aspect_ratio: string;
  } | undefined;
  if (!episode) throw new Error('这一集不存在');

  const sourceText = engine.sourceKind === 'novel' ? episode.script_text : episode.screenplay_text;
  if (!sourceText.trim()) {
    throw new Error(
      engine.sourceKind === 'novel'
        ? '这一集还没有小说原文，先导入或编写原文'
        : '这一集还没有剧本稿，先到「文」里把小说原文转成剧本再拆镜',
    );
  }
  if (Array.from(sourceText).length > 60000) throw new Error('本集正文超过六万字符，请先调整分集范围再规划');

  if (engine.sourceKind === 'novel') {
    // 片段数与正文有效性由同一套切分规则先验一遍，避免到规划阶段才发现原文不可用。
    buildStorySources(sourceText);
    return { episode, sourceText, sourceKind: 'novel' as const, stats: novelStats(sourceText) };
  }

  const parsed = parseScreenplay(sourceText);
  if (!parsed.scenes.some(scene => scene.lines.some(line => spokenChars(line) > 0))) {
    throw new Error('剧本稿里没有可以拆的场景正文');
  }
  const stats: SplitSourceStats = {
    source: 'screenplay',
    chars: parsed.stats.dialogueChars + parsed.stats.actionChars,
    dialogueChars: parsed.stats.dialogueChars,
    narrationChars: parsed.stats.actionChars,
    dialogueRatio: parsed.stats.dialogueRatio,
    longLines: parsed.stats.longLines,
    scenes: parsed.stats.scenes,
    actionChars: parsed.stats.actionChars,
  };
  return { episode, sourceText, sourceKind: 'screenplay' as const, stats };
}
