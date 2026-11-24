import { memo } from 'react';
import type { JSX } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { useCreationCanvas } from '../CreationCanvasContext';
import {
  isGeneratorKind,
  NODE_KIND_LABEL,
  nodeStatus,
  type CreationFlowNode,
} from '../model/types';
import { NodePreview } from './NodePreview';

function statusTitle(status: ReturnType<typeof nodeStatus>): string {
  return status === 'running'
    ? '生成中'
    : status === 'done'
      ? '已有结果'
      : status === 'failed'
        ? '最近一次生成失败'
        : '尚未生成';
}

export const CreationNode = memo(function CreationNode({
  data,
  selected,
}: NodeProps<CreationFlowNode>): JSX.Element {
  const actions = useCreationCanvas();
  const { node, progress, running } = data;
  const generator = isGeneratorKind(node.kind);
  const incoming = actions.incomingEdges(node.id).length;
  const status = nodeStatus(node, running);
  const busy = actions.busyNodes.has(node.id);

  return (
    <div
      className={`creation-flow-node creation-flow-node--${node.kind}${selected ? ' is-selected' : ''}${running ? ' is-running' : ''}`}
      data-node-id={node.id}
      data-node-kind={node.kind}
    >
      {generator && (
        <Handle
          type="target"
          position={Position.Left}
          className="creation-flow-handle"
          isConnectable={node.kind !== 'video' || incoming === 0}
          aria-label={`${node.title}输入端`}
        />
      )}
      {node.kind !== 'video' && (
        <Handle
          type="source"
          position={Position.Right}
          className="creation-flow-handle"
          aria-label={`${node.title}输出端`}
        />
      )}

      <header className="creation-flow-node__head">
        <span className="creation-flow-node__kind">{NODE_KIND_LABEL[node.kind]}</span>
        <span
          className={`creation-flow-node__status creation-flow-node__status--${status}`}
          title={statusTitle(status)}
          aria-label={statusTitle(status)}
        />
      </header>

      <NodePreview node={node} />

      <div className="creation-flow-node__meta">
        <strong title={node.title}>{node.title}</strong>
        <span>{node.subtitle}</span>
      </div>

      {running && (
        <div className="creation-flow-node__progress">
          <span>{progress === null ? '生成中…' : `${progress}%`}</span>
          <progress max={100} value={progress ?? 0} />
        </div>
      )}

      <footer className="creation-flow-node__foot nodrag">
        {generator ? (
          running ? (
            <button type="button" className="btn btn--small" onClick={() => actions.cancelRun(node)}>
              取消
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--small"
              disabled={busy}
              onClick={() => actions.runNode(node)}
            >
              {busy ? '提交中…' : node.runs.length > 0 ? '重跑' : '生成'}
            </button>
          )
        ) : (
          <button type="button" className="btn btn--small" onClick={actions.onOpenAssets}>
            查看素材
          </button>
        )}
      </footer>

      {node.isStale && <span className="creation-flow-node__stale">上游已更新</span>}
    </div>
  );
});
