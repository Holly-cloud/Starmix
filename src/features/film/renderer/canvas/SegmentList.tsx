import type { JSX } from 'react';
import type { CanvasBoard, CanvasSegmentView } from '../../../../platform/contract';

function chipOf(segment: CanvasSegmentView, running: boolean): { text: string; tone: string } {
  if (running) return { text: '生成中', tone: 'run' };
  if (!segment.valid) return { text: '有问题', tone: 'warn' };
  if (segment.selected) {
    if (segment.selected.missing) return { text: '文件缺失', tone: 'warn' };
    if (!segment.selected.stale) return { text: '已生成', tone: 'ok' };
    // 分镜本身已旧：片子没坏，是它依据的分镜还是旧的
    return segment.stale ? { text: '分镜已旧', tone: 'warn' } : { text: '已过期', tone: 'warn' };
  }
  if (segment.outputs.length > 0) return { text: '未选主片', tone: 'muted' };
  return { text: '未生成', tone: 'muted' };
}

export function SegmentList({
  board,
  activeId,
  runningId,
  setActiveId,
  setConfirmDelete,
}: {
  board: CanvasBoard;
  activeId: string;
  runningId: string | null;
  setActiveId: (segmentId: string) => void;
  setConfirmDelete: (outputId: string | null) => void;
}): JSX.Element {
  return (
    <aside className="seglist">
      {board.segments.map((segment) => {
        const chip = chipOf(segment, segment.id === runningId);
        return (
          <button
            key={segment.id}
            type="button"
            className={`segitem${segment.id === activeId ? ' segitem--active' : ''}`}
            onClick={() => {
              setConfirmDelete(null);
              setActiveId(segment.id);
            }}
          >
            <span className="segitem__head">
              <span className="segitem__seq">{String(segment.seq).padStart(2, '0')}</span>
              <span className="segitem__title">{segment.title}</span>
              <span className={`state state--${chip.tone}`}>{chip.text}</span>
            </span>
            <span className="segitem__meta">
              <span>{segment.durationTarget} 秒</span>
              <span>{segment.shotCount} 镜</span>
              {segment.outputs.length > 0 && <span>{segment.outputs.length} 版</span>}
              {segment.stale && !segment.selected && <span className="segitem__bad">分镜已改</span>}
            </span>
          </button>
        );
      })}
    </aside>
  );
}
