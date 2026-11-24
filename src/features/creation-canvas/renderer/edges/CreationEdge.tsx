import type { JSX } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
  type EdgeTypes,
} from '@xyflow/react';
import { useCreationCanvas } from '../CreationCanvasContext';

export function CreationEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  selected,
}: EdgeProps): JSX.Element {
  const actions = useCreationCanvas();
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 14,
  });

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      <EdgeLabelRenderer>
        <button
          type="button"
          className={`creation-flow-edge-delete nodrag nopan${selected ? ' is-selected' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          onClick={(event) => {
            event.stopPropagation();
            actions.removeEdge(id);
          }}
          aria-label="删除连线"
          title="删除连线"
        >
          ×
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

/** 模块级常量：React Flow 要求 edgeTypes 引用稳定 */
export const edgeTypes: EdgeTypes = { creation: CreationEdge };
