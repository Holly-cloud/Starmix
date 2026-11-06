import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type {
  ComfyNodeView,
  ComfySlotKind,
  ComfySubgraphView,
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

/** 侧边栏选中的是哪个 */
type Selection =
  | { type: 'overview' }
  | { type: 'node'; id: string }
  | { type: 'subgraph'; key: string }
  | { type: 'slots' };

/**
 * 工作流详情：左边一列节点，右边整块给选中的那一项。
 *
 * 用户 2026-11-06 定的几条：
 *   1. 子图本身也算最外层的一个节点，它对外露出的可配置参数要能看
 *      （所以子图不是「藏起来」，而是收成侧边栏里的一项）
 *   2. 节点之间界线分明，点哪个看哪个
 *   3. 参数只给三样：工作流里的参数名、所属节点、当前值。不写用途说明
 */
export function ComfyWorkflowDetailView({
  workflowId,
  onSaved,
}: {
  workflowId: string;
  onSaved: (message: string) => void;
}): JSX.Element {
  const [detail, setDetail] = useState<ComfyWorkflowDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);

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

  // 最外层节点：子图内部的那些不单独列，收进子图那一项里
  const outerNodes = useMemo(
    () => (detail ? detail.nodes.filter((node) => !node.isSubgraph) : []),
    [detail],
  );

  // 默认停在概览：先告诉人这个工作流出什么，再往细处点
  useEffect(() => {
    if (!detail || selection) return;
    setSelection({ type: 'overview' });
  }, [detail, selection]);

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
      if (!nodeId) delete next[kind];
      else next[kind] = { nodeId, field };
      await window.starmix.saveComfySlotBindings(workflowId, next);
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
    return <p className="wfdetail__loading">正在读取工作流…</p>;
  }

  if (!detail) {
    return (
      <>
        {error ? (
          <div className="alert">
            <strong>读不出来</strong>
            <span>{error}</span>
          </div>
        ) : null}
      </>
    );
  }

  const openedNode =
    selection?.type === 'node' ? detail.nodes.find((node) => node.id === selection.id) : undefined;
  const openedSubgraph =
    selection?.type === 'subgraph'
      ? detail.subgraphs.find((item) => item.key === selection.key)
      : undefined;
  const boundCount = Object.keys(detail.bindings).length;

  return (
    <div className="wfwork">
      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      <div className="wfwork__body">
        {/* ── 左：节点栏 ── */}
        <aside className="wfside">
          <div className="wfside__group">工作流</div>
          <SideItem
            label="概览"
            on={selection?.type === 'overview'}
            onClick={() => setSelection({ type: 'overview' })}
          />

          <div className="wfside__group">
            节点<span className="wfside__count">{outerNodes.length}</span>
          </div>
          {outerNodes.map((node) => (
            <SideItem
              key={node.id}
              label={node.label}
              on={selection?.type === 'node' && selection.id === node.id}
              onClick={() => setSelection({ type: 'node', id: node.id })}
            />
          ))}

          {detail.subgraphs.length > 0 && (
            <>
              <div className="wfside__group">
                子图<span className="wfside__count">{detail.subgraphs.length}</span>
              </div>
              {detail.subgraphs.map((sub) => (
                <SideItem
                  key={sub.key}
                  label={sub.label}
                  sub={`${sub.nodeCount} 个节点 · ${sub.paramCount} 个参数`}
                  on={selection?.type === 'subgraph' && selection.key === sub.key}
                  onClick={() => setSelection({ type: 'subgraph', key: sub.key })}
                />
              ))}
            </>
          )}

          <div className="wfside__group">生成</div>
          <SideItem
            label="生成时填入"
            sub={boundCount > 0 ? `${boundCount} 处手动指定` : '全部自动匹配'}
            on={selection?.type === 'slots'}
            onClick={() => setSelection({ type: 'slots' })}
          />
        </aside>

        {/* ── 右：选中项详情 ── */}
        <div className="wfwork__main">
          {selection?.type === 'overview' && (
            <OverviewPanel detail={detail} />
          )}

          {openedNode && <NodePanel node={openedNode} />}

          {openedSubgraph && <SubgraphPanel subgraph={openedSubgraph} />}

          {selection?.type === 'slots' && (
            <SlotsPanel
              detail={detail}
              busy={busy}
              effective={effective}
              onPick={pick}
              onReset={resetAll}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** 侧边栏的一项 */
function SideItem({
  label,
  sub,
  on,
  onClick,
}: {
  label: string;
  sub?: string;
  on: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <button type="button" className={`wfside__item${on ? ' wfside__item--on' : ''}`} onClick={onClick}>
      <span className="wfside__label">{label}</span>
      {sub && <span className="wfside__sub">{sub}</span>}
    </button>
  );
}

/** 参数表：参数名 / 所属节点 / 当前值 */
function ParamTable({
  rows,
}: {
  rows: Array<{ node: string; field: string; value: string }>;
}): JSX.Element {
  if (!rows.length) {
    return <p className="wfdetail__summary">这一项没有可配置参数，值都由上游节点给。</p>;
  }
  return (
    <table className="wfparams">
      <thead>
        <tr>
          <th>参数名</th>
          <th>所属节点</th>
          <th>当前值</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.node}-${row.field}`}>
            <td className="wfparams__field">{row.field}</td>
            <td className="wfparams__node">{row.node}</td>
            <td className="wfparams__value">{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 概览：这个工作流出什么、关键参数是多少、哪些参数由开关决定 */
function OverviewPanel({ detail }: { detail: ComfyWorkflowDetail }): JSX.Element {
  return (
    <div className="wfpanel">
      <div className="wfpanel__head">
        <span className="wfpanel__label">概览</span>
        <span className="wfpanel__type">{detail.nodeCount} 个节点</span>
      </div>

      <p className="wfoverview__summary">{detail.summary}</p>

      {detail.facts.length > 0 && (
        <dl className="wfoverview__facts">
          {detail.facts.map((fact) => (
            <div className="wfoverview__fact" key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {detail.switches.length > 0 && (
        <div className="wfoverview__switches">
          {detail.switches.map((item) => (
            <div className="wfswitch" key={item.label}>
              <span className="wfswitch__label">{item.label}</span>
              <span className="wfswitch__note">{item.note}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 一个节点的参数 */
function NodePanel({ node }: { node: ComfyNodeView }): JSX.Element {
  const rows = node.inputs
    .filter((input) => !input.linkedFrom)
    .map((input) => ({ node: node.label, field: input.field, value: shorten(input.value, 90) }));
  const linked = node.inputs.filter((input) => input.linkedFrom);

  return (
    <div className="wfpanel">
      <div className="wfpanel__head">
        <span className="wfpanel__label">{node.label}</span>
        <span className="wfpanel__type">{node.classType}</span>
      </div>
      <ParamTable rows={rows} />
      {linked.length > 0 && (
        <div className="wfparams__linked">
          由上游决定的：{linked.map((input) => input.field).join('、')}
        </div>
      )}
    </div>
  );
}

/**
 * 一个子图的参数。
 *
 * 子图在 ComfyUI 里本身就是一个最外层节点，所以这里把里面所有能改的参数
 * 摊成一张表，用「所属节点」列指出它在子图里哪一步。
 */
function SubgraphPanel({ subgraph }: { subgraph: ComfySubgraphView }): JSX.Element {
  const rows = subgraph.nodes.flatMap((node) =>
    node.inputs
      .filter((input) => !input.linkedFrom)
      .map((input) => ({ node: node.label, field: input.field, value: shorten(input.value, 90) })),
  );

  return (
    <div className="wfpanel">
      <div className="wfpanel__head">
        <span className="wfpanel__label">{subgraph.label}</span>
        <span className="wfpanel__type">
          {subgraph.nodeCount} 个节点 · {subgraph.paramCount} 个可配置参数
        </span>
      </div>
      <ParamTable rows={rows} />
    </div>
  );
}

/** 生成时参数填到哪里 */
function SlotsPanel({
  detail,
  busy,
  effective,
  onPick,
  onReset,
}: {
  detail: ComfyWorkflowDetail;
  busy: boolean;
  effective: (kind: ComfySlotKind) => { nodeId: string; field: string } | undefined;
  onPick: (kind: ComfySlotKind, nodeId: string, field: string) => Promise<void>;
  onReset: () => Promise<void>;
}): JSX.Element {
  const usable = VISIBLE_SLOTS.filter((kind) => (detail.candidates[kind] ?? []).length > 0);
  const missing = VISIBLE_SLOTS.filter((kind) => (detail.candidates[kind] ?? []).length === 0);
  const boundCount = Object.keys(detail.bindings).length;

  return (
    <div className="wfpanel">
      <div className="wfpanel__head">
        <span className="wfpanel__label">生成时填入</span>
        <span className="wfpanel__type">画每一段时，这些参数会填进工作流</span>
        {boundCount > 0 && (
          <button
            type="button"
            className="btn btn--small btn--ghost wfpanel__reset"
            disabled={busy}
            onClick={() => void onReset()}
          >
            恢复自动匹配
          </button>
        )}
      </div>

      {usable.map((kind) => {
        const list = detail.candidates[kind] ?? [];
        const current = effective(kind);
        const targetNode = current ? detail.nodes.find((node) => node.id === current.nodeId) : undefined;
        const hit = current
          ? list.find((item) => item.nodeId === current.nodeId && item.field === current.field)
          : undefined;
        return (
          <div className="wfslot" key={kind}>
            <span className="wfslot__label">{SLOT_LABEL[kind]}</span>
            <div className="wfslot__pick">
              <select
                className="wfslot__select"
                value={current ? `${current.nodeId}|${current.field}` : ''}
                disabled={busy}
                onChange={(event) => {
                  const raw = event.target.value;
                  if (!raw) {
                    void onPick(kind, '', '');
                    return;
                  }
                  const [nodeId, field] = raw.split('|');
                  void onPick(kind, nodeId, field);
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
              {targetNode?.isSubgraph && <span className="wfslot__tag wfslot__tag--auto">子图内</span>}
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
          <span className="wfslot__none">没有{missing.map((kind) => SLOT_LABEL[kind]).join('、')}</span>
        </div>
      )}

      {detail.notes.length > 0 && (
        <ul className="wfdetail__notes">
          {detail.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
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
