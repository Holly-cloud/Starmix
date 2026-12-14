import { existsSync, readFileSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  CanvasBoard,
  CanvasWorkflowSnapshot,
} from '../../../../platform/contract';
import { mediaRoot } from '../../../../platform/core/media-paths';
import { getDatabase } from '../../../../platform/core/db';
import { getCanvasBoard } from './board';

function contextOfOutput(outputId: string): {
  episodeId: string;
  durationTarget: number;
  setId: string | null;
} {
  const row = getDatabase()
    .prepare(
      `SELECT o.episode_id, s.duration_target, s.set_id
         FROM outputs o JOIN segments s ON s.id = o.segment_id
        WHERE o.id = ? AND o.kind = 'video'`,
    )
    .get(outputId) as { episode_id: string; duration_target: number; set_id: string } | undefined;
  if (!row) throw new Error('这条视频不存在');
  return { episodeId: row.episode_id, durationTarget: row.duration_target, setId: row.set_id };
}

/**
 * 读一条片子的工作流快照。
 *
 * 线上 API 生成的没有快照，返回 null；文件被手工删了也返回 null，
 * 界面据此隐藏入口而不是弹一个空窗。
 */
export function readOutputWorkflow(outputId: string): CanvasWorkflowSnapshot | null {
  const row = getDatabase()
    .prepare(
      `SELECT o.workflow_snapshot, st.label AS set_label, st.seq AS set_seq
         FROM outputs o
         JOIN segments s ON s.id = o.segment_id
         JOIN segment_sets st ON st.id = s.set_id
        WHERE o.id = ? AND o.kind = 'video'`,
    )
    .get(outputId) as { workflow_snapshot: string | null; set_label: string; set_seq: number } | undefined;
  if (!row?.workflow_snapshot) return null;

  const file = path.join(mediaRoot(), row.workflow_snapshot);
  if (!existsSync(file)) return null;
  try {
    // 套名现查而不是写进快照：快照是生成当时的记录，套可能后来改名
    return {
      ...(JSON.parse(readFileSync(file, 'utf8')) as CanvasWorkflowSnapshot),
      setLabel: row.set_label,
      setSeq: row.set_seq,
    };
  } catch {
    return null;
  }
}

export function selectCanvasOutput(outputId: string): CanvasBoard {
  const db = getDatabase();
  const { episodeId, durationTarget, setId } = contextOfOutput(outputId);
  const row = db.prepare('SELECT segment_id FROM outputs WHERE id = ?').get(outputId) as
    | { segment_id: string }
    | undefined;
  if (!row) throw new Error('这条视频不存在');
  db.transaction(() => {
    db.prepare('UPDATE outputs SET is_selected = 0 WHERE segment_id = ? AND kind = ?').run(row.segment_id, 'video');
    db.prepare('UPDATE outputs SET is_selected = 1 WHERE id = ?').run(outputId);
  })();
  return getCanvasBoard(episodeId, durationTarget, setId);
}

export async function deleteCanvasOutput(outputId: string): Promise<CanvasBoard> {
  const db = getDatabase();
  const { episodeId, durationTarget, setId } = contextOfOutput(outputId);
  const row = db
    .prepare('SELECT segment_id, local_path, is_selected FROM outputs WHERE id = ?')
    .get(outputId) as { segment_id: string; local_path: string | null; is_selected: number } | undefined;
  if (!row) throw new Error('这条视频不存在');

  db.transaction(() => {
    db.prepare('DELETE FROM outputs WHERE id = ?').run(outputId);
    if (row.is_selected === 1) {
      // 删掉主片后，让最新的那条接班；一条都不剩就空着
      const next = db
        .prepare(`SELECT id FROM outputs WHERE segment_id = ? AND kind = 'video' ORDER BY created_at DESC LIMIT 1`)
        .get(row.segment_id) as { id: string } | undefined;
      if (next) db.prepare('UPDATE outputs SET is_selected = 1 WHERE id = ?').run(next.id);
    }
  })();

  if (row.local_path) {
    const absolute = path.join(mediaRoot(), row.local_path);
    await unlink(absolute).catch(() => undefined);
  }
  return getCanvasBoard(episodeId, durationTarget, setId);
}
