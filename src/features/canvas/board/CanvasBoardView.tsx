/**
 * 画布视图模式切换器
 * 支持列表模式与画布模式
 */

import { useState, useMemo } from 'react';
import type { CanvasBoard } from '../../../platform/contract';
import { ReactFlowBoard } from '../board/ReactFlowBoard';
import { injectEpisode } from '../adapters/inject';

export interface CanvasBoardViewProps {
  board: CanvasBoard;
  activeSegmentId: string;
  runningSegmentId: string | null;
  onSegmentClick: (segmentId: string) => void;
}

type ViewMode = 'list' | 'board';

export function CanvasBoardView({ board, activeSegmentId, runningSegmentId, onSegmentClick }: CanvasBoardViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('list');

  const { nodes, edges } = useMemo(() => injectEpisode(board), [board]);

  const handleNodeClick = (nodeId: string, nodeType: string) => {
    if (nodeType === 'segment') {
      onSegmentClick(nodeId);
    }
  };

  return (
    <div className="canvas-board-view">
      <div className="canvas-board-view__toolbar">
        <div className="canvas-board-view__mode-switcher">
          <button
            type="button"
            className={`btn btn--small ${viewMode === 'list' ? 'btn--primary' : 'btn--ghost'}`}
            onClick={() => setViewMode('list')}
          >
            列表
          </button>
          <button
            type="button"
            className={`btn btn--small ${viewMode === 'board' ? 'btn--primary' : 'btn--ghost'}`}
            onClick={() => setViewMode('board')}
          >
            画布
          </button>
        </div>
      </div>

      <div className="canvas-board-view__content">
        {viewMode === 'board' ? (
          <ReactFlowBoard
            nodes={nodes}
            edges={edges}
            onNodeClick={handleNodeClick}
          />
        ) : (
          <div className="canvas-board-view__list-placeholder">
            {/* 原有的段落列表将在这里渲染 */}
          </div>
        )}
      </div>
    </div>
  );
}
