import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type {
  ComfyNodeView,
  ComfySlotCandidate,
  ComfySlotKind,
  ComfyWorkflowDetail,
} from '../../../shared/contract';
import { messageOf } from '../lib/errors';

const SLOT_LABEL: Record<ComfySlotKind, string> = {
  prompt: '提示词',
  negative: '负提示词',
  duration: '时长（秒）',
  aspect: '画幅',
  width: '宽',
  height: '高',
  seed: '随机种子',
  reference: '参考图',
};

/**
 * 界面上列出哪些槽位。
 * 顺序按「参数从大到小」排：先看提示词，再看时长与画幅。
 */
const VISIBLE_SLOTS: ComfySlotKind[] = [
  'prompt',
  'negative',
  'duration',
  'aspect',
  'width',
  'height',
  'reference',
  'seed',
];

const KIND_LABEL: Record<ComfyWorkflowDetail['kind'], string> = {
  video: '视频',
  image: '图像',
  unknown: '类型未知',
};

/**
 * 工作流详情：先看这个工作流出什么，再看节点，点进节点看参数。
 *
 * 三条界面规矩（用户 2026-11-06 定）：
 *   1. 只列**最外层**节点。子图（subgraph）里的节点是打包好的零件，不展开。
 *   2. 点节点进详情视图，节点之间界线分明。
 *   3. 参数只给三样：在工作流里的参数名、属于哪个节点、当前值。不写用途说明。
 */
export function ComfyWorkflowDetailView({
  workflowId,
  onClose,
  onSaved,
}: {
  workflowId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}): JSX.Element {
  const [detail, setDetail] = useState<ComfyWorkflowDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  /** 当前点开的节点 id；null = 停在节点列表 */
  const [openNode, setOpenNode] = useState<string | null>(null);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await window.starmix.getComfyWorkflowDetail(workflowId);
      setDetail(next);
    } catch (cause) {
      fail(cause);
    } finally {
      setLoading(false);
    }
  }, [workflowId, fail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** 当前生效的位置：绑定优先，没有绑定就看建议 */
  const effective = (kind: ComfySlotKind): { nodeId: string; field: string } | undefined => {
    if (!detail) return undefined;
    return detail.bindings[kind] ?? detail.suggested[kind];
  };

  const pick = async (kind: ComfySlotKind, nodeId: string, field: string): Promise<void> => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const next = { ...detail.bindings };
      if (!nodeId) {
        delete next[kind];
        // 回到「自动匹配」：清掉这一项的绑定
        await window.starmix.saveComfySlotBindings(workflowId, next);
      } else {
        next[kind] = { nodeId, field };
        await window.starmix.saveComfySlotBindings(workflowId, next);
      }
      await refresh();
      onSaved('已更新');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const resetAll = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await window.starmix.clearComfySlotBindings(workflowId);
      await refresh();
      onSaved('已恢复自动匹配');
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="wfdetail">
        <div className="wfdetail__head">
          <span className="wfdetail__title">{workflowId}</span>
          <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
            收起
          </button>
        </div>
        <p className="wfdetail__loading">正在读取工作流…</p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="wfdetail">
        <div className="wfdetail__head">
          <span className="wfdetail__title">{workflowId}</span>
          <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
            收起
          </button>
        </div>
        {error && (
          <div className="alert">
            <strong>读不出来</strong>
            <span>{error}</span>
          </div>
        )}
      </div>
    );
  }

  // 只留最外层节点：子图里的不展开
  const outerNodes = detail.nodes.filter((node) => !node.isSubgraph);
  const subgraphCount = detail.nodeCount - outerNodes.length;
  const openedNode = openNode ? detail.nodes.find((node) => node.id === openNode) : undefined;
  const boundCount = Object.keys(detail.bindings).length;

  return (
    <div className="wfdetail">
      <div className="wfdetail__head">
        <span className="wfdetail__title">
          {detail.displayName || workflowId}
          <span className="wfdetail__meta">{KIND_LABEL[detail.kind]}</span>
        </span>
        <div className="wfdetail__actions">
          {boundCount > 0 && (
            <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => void resetAll()}>
              恢复自动匹配
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
            收起
          </button>
        </div>
      </div>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {/* ── 这个工作流会出什么 ── */}
      <section className="wfdetail__section">
        <p className="wfdetail__summary">{detail.summary}</p>
        {detail.facts.length > 0 && (
          <dl className="wffacts">
            {detail.facts.map((fact) => (
              <div className="wffact" key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {detail.switches.length > 0 && (
          <div className="wfswitches">
            {detail.switches.map((item) => (
              <div className="wfswitch" key={item.label}>
                <span className="wfswitch__label">{item.label}</span>
                <span className="wfswitch__note">{item.note}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── 节点列表 / 节点详情 ── */}
      <section className="wfdetail__section">
        {openedNode ? (
          <NodeDetail node={openedNode} onBack={() => setOpenNode(null)} />
        ) : (
          <>
            <div className="wfdetail__h4row">
              <h4 className="wfdetail__h4">
                节点<span className="wfdetail__count">{outerNodes.length}</span>
              </h4>
              {subgraphCount > 0 && (
                <span className="wfdetail__folded">另有 {subgraphCount} 个在子图里，未展开</span>
              )}
            </div>
            <div className="wfnodes">
              {outerNodes.map((node) => (
                <NodeCard key={node.id} node={node} onOpen={() => setOpenNode(node.id)} />
              ))}
            </div>
          </>
        )}
      </section>

      {/* ── 生成时参数填到哪里 ── */}
      <section className="wfdetail__section">
        <h4 className="wfdetail__h4">生成时参数填到哪里</h4>
        {(() => {
          // 有位置的排前面，「这个工作流用不上」的收成一行
          const usable = VISIBLE_SLOTS.filter((kind) => (detail.candidates[kind] ?? []).length > 0);
          const missing = VISIBLE_SLOTS.filter((kind) => (detail.candidates[kind] ?? []).length === 0);
          return (
            <>
              {usable.map((kind) => {
                const list = detail.candidates[kind] ?? [];
                const current = effective(kind);
                const label = SLOT_LABEL[kind];
                // 选中位置属于哪个节点、现在放的值
                const targetNode = current
                  ? detail.nodes.find((node) => node.id === current.nodeId)
                  : undefined;
                const hit = current
                  ? list.find((item) => item.nodeId === current.nodeId && item.field === current.field)
                  : undefined;
                return (
                  <div className="wfslot" key={kind}>
                    <span className="wfslot__label">{label}</span>
                    <div className="wfslot__pick">
                      <select
                        className="wfslot__select"
                        value={current ? `${current.nodeId}|${current.field}` : ''}
                        disabled={busy}
                        onChange={(event) => {
                          const raw = event.target.value;
                          if (!raw) {
                            void pick(kind, '', '');
                            return;
                          }
                          const [nodeId, field] = raw.split('|');
                          void pick(kind, nodeId, field);
                        }}
                      >
                        {list.map((candidate) => (
                          <option
                            key={`${candidate.nodeId}|${candidate.field}`}
                            value={`${candidate.nodeId}|${candidate.field}`}
                          >
                            {candidate.nodeLabel} · {candidate.field}
                          </option>
                        ))}
                      </select>
                      {hit && hit.value !== undefined && (
                        <span className="wfslot__now">当前值：{shorten(hit.value, 40)}</span>
                      )}
                    </div>
                    <div className="wfslot__tags">
                      {targetNode?.isSubgraph && (
                        <span className="wfslot__tag wfslot__tag--auto">子图内</span>
                      )}
                      {detail.bindings[kind] ? (
                        <span className="wfslot__tag">你指定的</span>
                      ) : (
                        <span className="wfslot__tag wfslot__tag--auto">自动选的</span>
                      )}
                    </div>
                  </div>
                );
              })}
              {missing.length > 0 && (
                <div className="wfslot wfslot--empty">
                  <span className="wfslot__label">用不上的</span>
                  <span className="wfslot__none">
                    没有{missing.map((kind) => SLOT_LABEL[kind]).join('、')}
                  </span>
                </div>
              )}
            </>
          );
        })()}
        {detail.notes.length > 0 && (
          <ul className="wfdetail__notes">
            {detail.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** 最外层节点的一个卡片：点进去看参数 */
function NodeCard({ node, onOpen }: { node: ComfyNodeView; onOpen: () => void }): JSX.Element {
  // 可编辑参数 = 值直接写在节点上的那些；连线过来的值由上游决定，改不了
  const editable = node.inputs.filter((input) => !input.linkedFrom);
  return (
    <button type="button" className="wfnodecard" onClick={onOpen}>
      <div className="wfnodecard__top">
        <span className="wfnodecard__label">{node.label}</span>
        <span className="wfnodecard__go">详情</span>
      </div>
      <div className="wfnodecard__type">{node.classType}</div>
      <div className="wfnodecard__meta">
        {editable.length > 0 ? `${editable.length} 个参数` : '没有可编辑参数'}
      </div>
    </button>
  );
}

/** 一个节点的参数表：参数名 / 所属节点 / 当前值 */
function NodeDetail({ node, onBack }: { node: ComfyNodeView; onBack: () => void }): JSX.Element {
  const editable = node.inputs.filter((input) => !input.linkedFrom);
  const linked = node.inputs.filter((input) => input.linkedFrom);

  return (
    <div className="wfnodedetail">
      <div className="wfnodedetail__head">
        <button type="button" className="wfnodedetail__back" onClick={onBack}>
          ← 节点
        </button>
        <span className="wfnodedetail__label">{node.label}</span>
        <span className="wfnodedetail__type">{node.classType}</span>
      </div>

      {editable.length > 0 ? (
        <table className="wfparams">
          <thead>
            <tr>
              <th>参数名</th>
              <th>所属节点</th>
              <th>当前值</th>
            </tr>
          </thead>
          <tbody>
            {editable.map((input) => (
              <tr key={input.field}>
                <td className="wfparams__field">{input.field}</td>
                <td className="wfparams__node">{node.label}</td>
                <td className="wfparams__value">{shorten(input.value, 80)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="wfdetail__summary">这个节点没有可编辑参数，值都由上游节点给。</p>
      )}

      {linked.length > 0 && (
        <div className="wfparams__linked">
          由上游决定的：{linked.map((input) => input.field).join('、')}
        </div>
      )}
    </div>
  );
}

/** 值显示得太长就截断 */
function shorten(value: unknown, limit = 60): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') {
    if (!value) return '（空）';
    return value.length > limit ? `${value.slice(0, limit)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    const text = JSON.stringify(value);
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
  } catch {
    return String(value);
  }
}

/** 供外部复用：某个槽位当前绑到哪 */
export function slotTarget(
  detail: ComfyWorkflowDetail,
  kind: ComfySlotKind,
): ComfySlotCandidate | null {
  const target = detail.bindings[kind] ?? detail.suggested[kind];
  if (!target) return null;
  return (
    (detail.candidates[kind] ?? []).find(
      (item) => item.nodeId === target.nodeId && item.field === target.field,
    ) ?? null
  );
}
