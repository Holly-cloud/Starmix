/**
 * 画布与业务数据同步 Hook
 * 监听 IPC 进度推送，实时更新画布节点状态
 */

import { useEffect, useState, useCallback } from 'react';
import type { Node } from '@xyflow/react';
import type { CanvasProgress } from '../../../../platform/contract';

export interface SegmentNodeStatus {
  segmentId: string;
  status: 'waiting' | 'generating' | 'generated' | 'failed';
  progress?: number;
  phase?: string;
}

export function useCanvasBoardSync(
  initialNodes: Node[],
  onProgressUpdate?: (progress: CanvasProgress) => void
) {
  const [nodes, setNodes] = useState<Node[]>(initialNodes);

  // 同步初始节点
  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes]);

  // 更新段落节点状态
  const updateSegmentStatus = useCallback((status: SegmentNodeStatus) => {
    setNodes((current) =>
      current.map((node) => {
        if (node.type === 'segment' && node.id === status.segmentId) {
          return {
            ...node,
            data: {
              ...node.data,
              status: status.status,
              progress: status.progress,
              phase: status.phase,
            },
          };
        }
        return node;
      })
    );
  }, []);

  // 监听 IPC 进度推送
  useEffect(() => {
    if (typeof window === 'undefined' || !window.starmix?.onCanvasProgress) {
      return;
    }

    const off = window.starmix.onCanvasProgress((progress) => {
      // 推送给外部（用于原有列表视图）
      onProgressUpdate?.(progress);

      // 更新画布节点
      const status: SegmentNodeStatus = {
        segmentId: progress.segmentId,
        status: progress.percent >= 100 ? 'generated' : 'generating',
        progress: progress.percent,
        phase: progress.phase,
      };

      updateSegmentStatus(status);
    });

    return off;
  }, [updateSegmentStatus, onProgressUpdate]);

  return {
    nodes,
    updateSegmentStatus,
  };
}
