// 拆镜的有效剧本来源；准备信息和任务快照共用校验，不生成交付段落。
import { getDatabase } from '../../../platform/core/db';
import { parseScreenplay, spokenChars } from '../../script/main/screenplay-parse.mjs';
import { TARGETS } from './split.mjs';

export function readSplitSource(episodeId: string, durationTarget: number) {
  if (!TARGETS.includes(durationTarget)) throw new Error('段长只能是 8 / 10 / 12 / 15 / 20 / 30 秒');
  const episode = getDatabase().prepare(
    'SELECT id, seq, title, project_id, screenplay_text, aspect_ratio FROM episodes WHERE id = ?',
  ).get(episodeId) as {
    id: string; seq: number; title: string; project_id: string; screenplay_text: string; aspect_ratio: string;
  } | undefined;
  if (!episode) throw new Error('这一集不存在');
  if (!episode.screenplay_text.trim()) throw new Error('这一集还没有剧本稿，先到「文」里把小说原文转成剧本再拆镜');
  if (episode.screenplay_text.length > 60000) throw new Error('本集正文超过六万字符，请先调整分集范围再规划');
  const parsed = parseScreenplay(episode.screenplay_text);
  if (!parsed.scenes.some(scene => scene.lines.some(line => spokenChars(line) > 0))) {
    throw new Error('剧本稿里没有可以拆的场景正文');
  }
  return { episode, stats: parsed.stats };
}
