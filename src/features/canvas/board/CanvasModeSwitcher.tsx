/**
 * 画布模式切换器
 * 在列表视图与画布视图之间切换
 */

import { useState, useCallback, useMemo } from 'react';
import type { Node } from '@xyflow/react';
import type { CanvasBoard, CanvasProgress } from '../../../platform/contract';
import { ReactFlowBoard } from './ReactFlowBoard';
import { injectEpisode } from '../adapters/inject';
import './CanvasModeSwitcher.css';
import { useCanvasBoardSync } from './hooks/useCanvasBoardSync';
import type { ContextMenuItem } from './nodes/ContextMenu';
import './CanvasModeSwitcher.css';

export interface CanvasModeSwitcherProps {
  board: CanvasBoard;
  onSegmentClick: (segmentId: string) => void;
  onProgressUpdate?: (progress: CanvasProgress) => void;
  onGenerateSegment?: (segmentId: string) => void;
  onSelectOutput?: (segmentId: string) => void;
  children: React.ReactNode; // 原有的列表视图
}

type ViewMode = 'list' | 'board';

export function CanvasModeSwitcher({
  board,
  onSegmentClick,
  onProgressUpdate,
  onGenerateSegment,
  onSelectOutput,
  children,
}: CanvasModeSwitcherProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('list');

  // 生成画布数据
  const { nodes: initialNodes, edges } = useMemo(() => injectEpisode(board), [board]);

  // 同步 IPC 进度推送
  const { nodes } = useCanvasBoardSync(initialNodes, onProgressUpdate);

  // 节点点击处理
  const handleNodeClick = useCallback(
    (nodeId: string, nodeType: string) => {
      if (nodeType === 'segment') {
        onSegmentClick(nodeId);
      }
    },
    [onSegmentClick]
  );

  // 节点右键菜单
  const handleContextMenu = useCallback(
    (node: Node): ContextMenuItem[] => {
      if (node.type === 'segment') {
        const segmentId = node.id;
        const segment = board.segments.find((s) => s.id === segmentId);
        if (!segment) return [];

        const items: ContextMenuItem[] = [
          {
            label: '查看详情',
            action: () => onSegmentClick(segmentId),
          },
        ];

        if (onGenerateSegment) {
          items.push({
            label: '生成视频',
            action: () => onGenerateSegment(segmentId),
            disabled: !segment.valid,
          });
        }

        if (onSelectOutput && segment.outputs.length > 0) {
          items.push({
            label: '选择主片',
            action: () => onSelectOutput(segmentId),
          });
        }

        return items;
      }

      return [];
    },
    [board.segments, onSegmentClick, onGenerateSegment, onSelectOutput]
  );

  return (
    <div className="canvas-mode-switcher">
      <div className="canvas-mode-switcher__toolbar">
        <div className="canvas-mode-switcher__buttons">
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

      <div className="canvas-mode-switcher__content">
        {viewMode === 'board' ? (
          <ReactFlowBoard
            nodes={nodes}
            edges={edges}
            onNodeClick={handleNodeClick}
            onContextMenu={handleContextMenu}
          />
        ) : (
          children
        )}
      </div>
    </div>
  );
}
