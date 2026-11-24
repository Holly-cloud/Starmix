import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { useCreationCanvas } from '../CreationCanvasContext';
import { statusLabel } from '../model/types';

export function RunHistory({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const runningRun = node.runs.find((run) => run.status === 'running' || run.status === 'queued');
  const currentProgress = runningRun ? actions.progress[runningRun.jobId]?.progress ?? runningRun.progress : null;
  const busy = actions.busyNodes.has(node.id);

  return (
    <section className="creation-inspector__section">
      <div className="creation-inspector__section-title">
        运行
        <span className="creation-inspector__count">{node.runs.length} 次</span>
      </div>
      <div className="creation-inspector__runbar">
        {runningRun ? (
          <button type="button" className="btn btn--small" onClick={() => actions.cancelRun(node)}>
            取消生成
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--primary btn--small"
            disabled={busy}
            onClick={() => actions.runNode(node)}
          >
            {busy ? '提交中…' : node.runs.length > 0 ? '重新生成' : '运行此节点'}
          </button>
        )}
        {runningRun && (
          <span className="creation-inspector__muted">
            {currentProgress === null ? '任务已提交' : `${currentProgress}%`}
          </span>
        )}
      </div>
      {runningRun && (
        <progress className="creation-inspector__progress" max={100} value={currentProgress ?? 0} />
      )}
      {node.runs.length === 0 ? (
        <p className="creation-inspector__muted">还没有生成结果。</p>
      ) : (
        <div className="creation-inspector__runs">
          {node.runs.map((run) => (
            <button
              key={run.id}
              type="button"
              className={`creation-inspector__run${run.id === node.selectedRunId ? ' is-selected' : ''}`}
              onClick={() => actions.selectRun(node, run.id)}
              disabled={run.status !== 'succeeded'}
            >
              <span className="creation-inspector__thumb">
                {run.fileUrl &&
                  (node.kind === 'video' ? (
                    <video src={run.fileUrl} muted preload="metadata" />
                  ) : (
                    <img src={run.fileUrl} alt="" />
                  ))}
              </span>
              <span className="creation-inspector__runtext">
                <strong>
                  {statusLabel(run.status)} · {new Date(run.createdAt).toLocaleString()}
                </strong>
                <small>
                  {run.provider}
                  {run.missing ? ' · 文件缺失' : run.error ? ` · ${run.error}` : ''}
                </small>
              </span>
              <span className="creation-inspector__radio">{run.id === node.selectedRunId ? '●' : '○'}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
