import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { useCreationCanvas } from '../CreationCanvasContext';
import { textData } from '../model/types';

export function SaveActions({ node }: { node: CreationCanvasNode }): JSX.Element | null {
  const actions = useCreationCanvas();
  const selectedRun = node.runs.find((run) => run.id === node.selectedRunId);
  if (!selectedRun || selectedRun.status !== 'succeeded') return null;

  if (node.kind === 'image') {
    return (
      <section className="creation-inspector__section">
        <div className="creation-inspector__section-title">保存结果</div>
        <select
          className="creation-inspector__select"
          value={textData(node, 'saveVersionId')}
          onChange={(event) => actions.editNode(node.id, { saveVersionId: event.target.value })}
        >
          <option value="">保存到资产造型…</option>
          {actions.versions
            .filter((version) => !version.isLocked)
            .map((version) => (
              <option key={version.versionId} value={version.versionId}>
                {version.assetName} · {version.versionLabel}
              </option>
            ))}
        </select>
        <button type="button" className="btn btn--small" onClick={() => actions.saveImage(node)}>
          保存为资产图
        </button>
      </section>
    );
  }

  return (
    <section className="creation-inspector__section">
      <div className="creation-inspector__section-title">保存结果</div>
      <select
        className="creation-inspector__select"
        value={textData(node, 'saveSegmentId')}
        onChange={(event) => actions.editNode(node.id, { saveSegmentId: event.target.value })}
      >
        <option value="">选择分镜段…</option>
        {actions.segments.map((segment) => (
          <option key={segment.id} value={segment.id}>
            第 {segment.episodeSeq} 集 · 段 {segment.seq} · {segment.title}
          </option>
        ))}
      </select>
      <button type="button" className="btn btn--small" onClick={() => actions.saveVideo(node)}>
        绑定到分镜
      </button>
    </section>
  );
}
