import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type {
  ComfyNodeGroup,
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
 * 每个槽位是干什么的、Starmix 会往里填什么。
 *
 * 这句话是给用户看的「这东西对我有什么用」，
 * 不是给开发者看的字段名说明。
 */
const SLOT_HINT: Record<ComfySlotKind, string> = {
  prompt: '写这一段画面的描述',
  negative: '写不希望出现的东西',
  duration: '这一段的时长',
  aspect: '画面的宽高比',
  width: '画面的宽度',
  height: '画面的高度',
  seed: '换一个数就换一张画面',
  reference: '这一段用到的参考图',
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

const GROUP_LABEL: Record<ComfyNodeGroup, string> = {
  model: '模型',
  prompt: '提示词',
  sampling: '采样',
  output: '输出',
  other: '其他',
};

const GROUP_ORDER: ComfyNodeGroup[] = ['model', 'prompt', 'sampling', 'output', 'other'];

/** 一张卡片：这个工作流会出什么、参数填到哪儿 */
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
  /** 节点结构要不要展开 */
  const [showNodes, setShowNodes] = useState(false);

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
  const grouped = GROUP_ORDER.map((group) => ({
    group,
    nodes: detail.nodes.filter((node) => node.group === group),
  })).filter((item) => item.nodes.length > 0);

  const boundCount = Object.keys(detail.bindings).length;

  return (
    <div className="wfdetail">
      <div className="wfdetail__head">
        <span className="wfdetail__title">
          {detail.displayName || workflowId}
          <span className="wfdetail__meta">
            {KIND_LABEL[detail.kind]} · {detail.nodeCount} 个节点
          </span>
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
        <h4 className="wfdetail__h4">这个工作流会出什么</h4>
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

      {/* ── 参数填到哪里 ── */}
      <section className="wfdetail__section">
        <h4 className="wfdetail__h4">生成时参数填到哪里</h4>
        <p className="wfdetail__summary">画每一段时，Starmix 会把提示词、时长这些填进下面选中的位置。</p>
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
                // 选中位置现在放的值：告诉用户「改这里之后会被换成什么」
                const currentValue = current
                  ? (() => {
                      const hit = list.find(
                        (item) => item.nodeId === current.nodeId && item.field === current.field,
                      );
                      if (!hit || hit.value === undefined) return '';
                      return shorten(hit.value, 40);
                    })()
                  : '';
                return (
                  <div className="wfslot" key={kind}>
                    <div className="wfslot__what">
                      <span className="wfslot__label">{label}</span>
                      <span className="wfslot__hint">{SLOT_HINT[kind]}</span>
                    </div>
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
                            {candidate.nodeLabel} · {candidate.fieldLabel}
                          </option>
                        ))}
                      </select>
                      {currentValue && (
                        <span className="wfslot__now">这个位置现在放着：{currentValue}</span>
                      )}
                    </div>
                    {detail.bindings[kind] ? (
                      <span className="wfslot__tag">你指定的</span>
                    ) : (
                      <span className="wfslot__tag wfslot__tag--auto">自动选的</span>
                    )}
                  </div>
                );
              })}
              {missing.length > 0 && (
                <div className="wfslot wfslot--empty">
                  <span className="wfslot__label">用不上的</span>
                  <span className="wfslot__none">
                    这个工作流里没有{missing.map((kind) => SLOT_LABEL[kind]).join('、')}这些位置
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

      {/* ── 节点结构（要精调的人才看） ── */}
      <section className="wfdetail__section">
        <button
          type="button"
          className="wfdetail__toggle"
          onClick={() => setShowNodes((prev) => !prev)}
          aria-expanded={showNodes}
        >
          {showNodes ? '收起节点结构' : `展开节点结构（${detail.nodeCount} 个节点）`}
        </button>
        {showNodes &&
          grouped.map((item) => (
            <div className="wfgroup" key={item.group}>
              <div className="wfgroup__head">
                <span className="wfgroup__title">{GROUP_LABEL[item.group]}</span>
                <span className="wfgroup__count">{item.nodes.length}</span>
              </div>
              {item.nodes.map((node) => (
                <NodeCard key={node.id} node={node} labels={detail.nodeLabels} />
              ))}
            </div>
          ))}
      </section>
    </div>
  );
}

/** 一个节点卡片 */
function NodeCard({
  node,
  labels,
}: {
  node: ComfyNodeView;
  labels: Record<string, string>;
}): JSX.Element {
  return (
    <article className="wfnode">
      <div className="wfnode__head">
        <span className="wfnode__label">{node.label}</span>
        {node.purpose && <span className="wfnode__purpose">{node.purpose}</span>}
        {node.slots.length > 0 && (
          <span className="wfnode__slots">
            {node.slots.map((slot) => (
              <span className="wfnode__slot" key={`${slot.kind}-${slot.field}`}>
                {SLOT_LABEL[slot.kind]}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="wfnode__raw">{node.classType}</div>
      {node.inputs.length > 0 && (
        <dl className="wfnode__params">
          {node.inputs.map((input) => (
            <div className="wfnode__param" key={input.field}>
              <dt>
                {input.label}
                {input.label !== input.field && (
                  <span className="wfnode__field">{input.field}</span>
                )}
              </dt>
              <dd>
                {input.linkedFrom ? (
                  <span className="wfnode__link">
                    ← {labels[input.linkedFrom] ?? input.linkedFrom}
                  </span>
                ) : (
                  shorten(input.value)
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </article>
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
