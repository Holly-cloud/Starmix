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

/** 一张卡片：工作流长什么样、参数会填到哪儿 */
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
      onSaved('槽位已更新');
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
          {workflowId}
          <span className="wfdetail__meta">
            {detail.nodeCount} 个节点 · {KIND_LABEL[detail.kind]}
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

      {/* ── 参数会填到哪儿 ── */}
      <section className="wfdetail__section">
        <h4 className="wfdetail__h4">参数填到哪里</h4>
        {VISIBLE_SLOTS.map((kind) => {
          const list = detail.candidates[kind] ?? [];
          const current = effective(kind);
          const label = SLOT_LABEL[kind];
          if (!list.length) {
            return (
              <div className="wfslot wfslot--empty" key={kind}>
                <span className="wfslot__label">{label}</span>
                <span className="wfslot__none">这个工作流里没有对应位置</span>
              </div>
            );
          }
          return (
            <div className="wfslot" key={kind}>
              <span className="wfslot__label">{label}</span>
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
                    {candidate.title} · {candidate.field}
                    {candidate.value === undefined ? '' : `（现在：${shorten(candidate.value)}）`}
                  </option>
                ))}
              </select>
              {detail.bindings[kind] ? (
                <span className="wfslot__tag">手动指定</span>
              ) : (
                <span className="wfslot__tag wfslot__tag--auto">自动匹配</span>
              )}
            </div>
          );
        })}
        {detail.notes.length > 0 && (
          <ul className="wfdetail__notes">
            {detail.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </section>

      {/* ── 节点结构 ── */}
      <section className="wfdetail__section">
        <h4 className="wfdetail__h4">节点结构</h4>
        {grouped.map((item) => (
          <div className="wfgroup" key={item.group}>
            <div className="wfgroup__head">
              <span className="wfgroup__title">{GROUP_LABEL[item.group]}</span>
              <span className="wfgroup__count">{item.nodes.length}</span>
            </div>
            {item.nodes.map((node) => (
              <NodeCard key={node.id} node={node} />
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}

/** 一个节点卡片 */
function NodeCard({ node }: { node: ComfyNodeView }): JSX.Element {
  return (
    <article className="wfnode">
      <div className="wfnode__head">
        <span className="wfnode__id">{node.id}</span>
        <span className="wfnode__type">{node.classType}</span>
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
      {node.inputs.length > 0 && (
        <dl className="wfnode__params">
          {node.inputs.map((input) => (
            <div className="wfnode__param" key={input.field}>
              <dt>{input.field}</dt>
              <dd>
                {input.linkedFrom ? (
                  <span className="wfnode__link">← {input.linkedFrom}</span>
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
function shorten(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') {
    if (!value) return '（空）';
    return value.length > 60 ? `${value.slice(0, 60)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    const text = JSON.stringify(value);
    return text.length > 60 ? `${text.slice(0, 60)}…` : text;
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
