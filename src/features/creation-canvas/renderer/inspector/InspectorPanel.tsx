import type { JSX } from 'react';
import { useCreationCanvas } from '../CreationCanvasContext';
import {
  isGeneratorKind,
  NODE_KIND_LABEL,
  type CanvasSelection,
} from '../model/types';
import { AssetFields } from './AssetFields';
import { GeneratorFields } from './GeneratorFields';
import { RunHistory } from './RunHistory';
import { SaveActions } from './SaveActions';

export function InspectorPanel({
  selection,
  onClose,
}: {
  selection: CanvasSelection;
  onClose: () => void;
}): JSX.Element {
  const actions = useCreationCanvas();
  const { document } = actions;

  if (!selection) {
    return (
      <div className="creation-inspector" data-testid="creation-inspector">
        <header className="creation-inspector__head">
          <div>
            <div className="view__eyebrow">节点详情</div>
            <h2 className="creation-inspector__title">未选择节点</h2>
          </div>
          <button type="button" className="creation-inspector__close" onClick={onClose} aria-label="收起详情">
            ×
          </button>
        </header>
        <p className="creation-inspector__empty">在画布上选中一个节点或连线，查看参数、运行历史与保存入口。</p>
      </div>
    );
  }

  if (selection.type === 'edge') {
    const edge = document.edges.find((item) => item.id === selection.id);
    if (!edge) {
      return (
        <div className="creation-inspector" data-testid="creation-inspector">
          <p className="creation-inspector__empty">这条连线已经不存在。</p>
        </div>
      );
    }
    const source = document.nodes.find((node) => node.id === edge.source);
    const target = document.nodes.find((node) => node.id === edge.target);
    return (
      <div className="creation-inspector" data-testid="creation-inspector">
        <header className="creation-inspector__head">
          <div>
            <div className="view__eyebrow">连线详情</div>
            <h2 className="creation-inspector__title">
              {source?.title ?? '未知节点'} → {target?.title ?? '未知节点'}
            </h2>
          </div>
          <button type="button" className="creation-inspector__close" onClick={onClose} aria-label="收起详情">
            ×
          </button>
        </header>
        <p className="creation-inspector__empty">这条连线表示参考图会从上游节点传给下游生成节点。</p>
        <button type="button" className="btn btn--small btn--danger" onClick={() => actions.removeEdge(edge.id)}>
          删除连线
        </button>
      </div>
    );
  }

  const node = document.nodes.find((item) => item.id === selection.id);
  if (!node) {
    return (
      <div className="creation-inspector" data-testid="creation-inspector">
        <p className="creation-inspector__empty">这个节点已经不存在。</p>
      </div>
    );
  }

  const generator = isGeneratorKind(node.kind);
  const incoming = actions.incomingEdges(node.id);
  const data = node.data ?? {};

  return (
    <div className="creation-inspector" data-testid="creation-inspector">
      <header className="creation-inspector__head">
        <div>
          <div className="view__eyebrow">{NODE_KIND_LABEL[node.kind]}</div>
          <h2 className="creation-inspector__title">{node.title}</h2>
        </div>
        <button type="button" className="creation-inspector__close" onClick={onClose} aria-label="收起详情">
          ×
        </button>
      </header>

      <section className="creation-inspector__section">
        <label className="creation-inspector__field">
          <span>名称</span>
          <input
            type="text"
            maxLength={120}
            value={String(data.title ?? node.title)}
            onChange={(event) => actions.editNode(node.id, { title: event.target.value })}
          />
        </label>
      </section>

      {generator && <GeneratorFields node={node} />}
      {generator && <RunHistory node={node} />}
      {generator && <SaveActions node={node} />}
      {!generator && <AssetFields node={node} />}

      {generator && (
        <section className="creation-inspector__section">
          <div className="creation-inspector__section-title">
            参考图输入
            <span className="creation-inspector__count">{incoming.length}</span>
          </div>
          {incoming.length === 0 ? (
            <p className="creation-inspector__muted">从图片素材或图片生成节点右侧圆点拖一条线到这里。</p>
          ) : (
            <div className="creation-inspector__inputs">
              {incoming.map((edge) => {
                const source = document.nodes.find((item) => item.id === edge.source);
                return (
                  <div key={edge.id} className="creation-inspector__input">
                    <span className="creation-inspector__thumb">
                      {source?.previewUrl && <img src={source.previewUrl} alt="" />}
                    </span>
                    <span className="creation-inspector__input-name">{source?.title ?? '未知节点'}</span>
                    <button
                      type="button"
                      className="creation-inspector__input-remove"
                      onClick={() => actions.removeEdge(edge.id)}
                      aria-label="移除输入"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="creation-inspector__section creation-inspector__section--danger">
        <button
          type="button"
          className="btn btn--small btn--danger"
          disabled={node.runs.length > 0}
          title={node.runs.length > 0 ? '保留生成历史的节点不能删除' : '删除节点'}
          onClick={() => actions.removeNode(node)}
        >
          删除节点
        </button>
        {node.runs.length > 0 && (
          <span className="creation-inspector__muted">有生成历史的节点不能删除，结果仍可回看。</span>
        )}
      </section>
    </div>
  );
}
