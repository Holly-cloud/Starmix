import type { JSX } from 'react';
import type { CanvasWorkflowSnapshot } from '../../../../platform/contract';

export function WorkflowDialog({
  snapshot,
  setSnapshotOpen,
}: {
  snapshot: CanvasWorkflowSnapshot | null;
  setSnapshotOpen: (open: boolean) => void;
}): JSX.Element {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="生成这条片子的工作流">
      <div className="dialog dialog--wide">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">这条片子是怎么来的</div>
            <h2 className="dialog__title">{snapshot?.workflowName ?? '读取中…'}</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => setSnapshotOpen(false)}>
            关闭
          </button>
        </header>
        <div className="dialog__body">
          {!snapshot ? (
            <p className="wfdetail__loading">读取中…</p>
          ) : (
            <>
              <dl className="wfsnap">
                <div className="wfsnap__row">
                  <dt>工作流</dt>
                  <dd>{snapshot.workflowId}</dd>
                </div>
                <div className="wfsnap__row">
                  <dt>生成的</dt>
                  <dd>{new Date(snapshot.generatedAt).toLocaleString()}</dd>
                </div>
                {snapshot.setLabel && (
                  <div className="wfsnap__row">
                    <dt>分镜</dt>
                    <dd>{snapshot.setLabel}</dd>
                  </div>
                )}
                <div className="wfsnap__row">
                  <dt>服务</dt>
                  <dd>{snapshot.provider}</dd>
                </div>
                <div className="wfsnap__row">
                  <dt>时长</dt>
                  <dd>{snapshot.durationSeconds} 秒</dd>
                </div>
                <div className="wfsnap__row">
                  <dt>画幅</dt>
                  <dd>{snapshot.aspectRatio}</dd>
                </div>
                <div className="wfsnap__row">
                  <dt>参考图</dt>
                  <dd>{snapshot.referenceImages.length} 张</dd>
                </div>
              </dl>

              {snapshot.referenceImages.length > 0 && (
                <ul className="wfsnap__files">
                  {snapshot.referenceImages.map((file, index) => (
                    <li key={`${file}-${index}`}>{file}</li>
                  ))}
                </ul>
              )}

              {Object.keys(snapshot.overrides).length > 0 && (
                <details className="splitpeek" open>
                  <summary>改过的参数（{Object.keys(snapshot.overrides).length} 项）</summary>
                  <table className="wfparams">
                    <thead>
                      <tr>
                        <th>参数</th>
                        <th>节点</th>
                        <th>值</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(snapshot.overrides).map(([key, value]) => {
                        const cut = key.lastIndexOf('.');
                        return (
                          <tr key={key}>
                            <td className="wfparams__field">{key.slice(cut + 1)}</td>
                            <td className="wfparams__node">{key.slice(0, cut)}</td>
                            <td className="wfparams__value">{String(value)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </details>
              )}

              <details className="splitpeek">
                <summary>完整工作流</summary>
                <pre className="canvas__prompt wfsnap__code">
                  {JSON.stringify(snapshot.workflow, null, 2)}
                </pre>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
