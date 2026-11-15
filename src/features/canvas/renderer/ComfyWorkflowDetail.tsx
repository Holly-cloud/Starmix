import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ComfyNodeView, ComfySubgraphView, ComfyWorkflowDetail } from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

/** 侧边栏选中的是哪个 */
type Selection = { type: 'node'; id: string } | { type: 'subgraph'; key: string };

/** 参数表里的一行 */
interface ParamRow {
  nodeId: string;
  node: string;
  field: string;
  value: unknown;
}

const keyOf = (nodeId: string, field: string): string => `${nodeId}.${field}`;

/**
 * 工作流详情：左边一列节点，右边整块给选中的那一项。
 *
 * 用户 2026-11-06 定的几条：
 *   1. 子图本身也算最外层的一个节点，它对外露出的可配置参数要能看
 *   2. 节点之间界线分明，点哪个看哪个
 *   3. 参数只给三样：工作流里的参数名、所属节点、当前值。不写用途说明
 *   4. 参数要能直接改（2026-11-06 追加）
 *
 * 改的值存在工作流旁边的 <id>.params.json，不动工作流文件本身——
 * 内置模板在程序目录里是只读的，而且改原文件就回不到原样了。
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
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    try {
      setDetail(await window.starmix.getComfyWorkflowDetail(workflowId));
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

  // 默认停在第一个节点：进来就能看到参数，不用先点一下
  useEffect(() => {
    if (!detail || selection) return;
    if (outerNodes.length > 0) setSelection({ type: 'node', id: outerNodes[0].id });
    else if (detail.subgraphs.length > 0) setSelection({ type: 'subgraph', key: detail.subgraphs[0].key });
  }, [detail, outerNodes, selection]);

  /**
   * 改一个参数。
   *
   * 主进程把收好类型、写好文件之后的新详情直接还回来，
   * 所以这里不用再请求一次，也就不会闪一下「正在读取」。
   */
  const save = async (row: ParamRow, value: unknown): Promise<void> => {
    const key = keyOf(row.nodeId, row.field);
    setError(null);
    setSavingKey(key);
    try {
      setDetail(
        await window.starmix.saveComfyParam(workflowId, {
          nodeId: row.nodeId,
          field: row.field,
          value,
        }),
      );
    } catch (cause) {
      fail(cause);
    } finally {
      setSavingKey(null);
    }
  };

  const reset = async (row: ParamRow): Promise<void> => {
    const key = keyOf(row.nodeId, row.field);
    setError(null);
    setSavingKey(key);
    try {
      setDetail(
        await window.starmix.resetComfyParam(workflowId, {
          nodeId: row.nodeId,
          field: row.field,
        }),
      );
    } catch (cause) {
      fail(cause);
    } finally {
      setSavingKey(null);
    }
  };

  const resetAll = async (): Promise<void> => {
    setError(null);
    try {
      setDetail(await window.starmix.resetAllComfyParams(workflowId));
      onSaved('已还原全部改动');
    } catch (cause) {
      fail(cause);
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
  const editedCount = Object.keys(detail.overrides).length;

  return (
    <div className="wfwork">
      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {/* 素材位：这个工作流能接几种素材、各有几个位置、模型上限多少 */}
      <div className="wfwork__media">
        <span className="wfwork__media-title">素材位</span>
        {detail.materials.map((item) => (
          <span key={item.kind} className={item.declared > item.limit ? 'wfwork__media-item wfwork__media-item--over' : 'wfwork__media-item'}>
            {item.kind === 'image' ? '图片' : item.kind === 'video' ? '视频' : '音频'} {item.usable}/{item.limit}
          </span>
        ))}
        {detail.materials.some((item) => item.declared > item.limit) ? (
          <span className="wfwork__media-note">工作流留的位置比模型上限多，超出部分不会送进去</span>
        ) : null}
      </div>

      <div className="wfwork__body">
        {/* ── 左：节点栏 ── */}
        <aside className="wfside">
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
        </aside>

        {/* ── 右：选中项详情 ── */}
        <div className="wfwork__main">
          {openedNode && (
            <NodePanel
              node={openedNode}
              overrides={detail.overrides}
              savingKey={savingKey}
              onSave={save}
              onReset={reset}
              onResetAll={resetAll}
              editedCount={editedCount}
            />
          )}

          {openedSubgraph && (
            <SubgraphPanel
              subgraph={openedSubgraph}
              overrides={detail.overrides}
              savingKey={savingKey}
              onSave={save}
              onReset={reset}
              onResetAll={resetAll}
              editedCount={editedCount}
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

/** 参数表：参数名 / 所属节点 / 当前值（可改） */
function ParamTable({
  rows,
  overrides,
  savingKey,
  onSave,
  onReset,
}: {
  rows: ParamRow[];
  overrides: Record<string, unknown>;
  savingKey: string | null;
  onSave: (row: ParamRow, value: unknown) => Promise<void>;
  onReset: (row: ParamRow) => Promise<void>;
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
        {rows.map((row) => {
          const key = keyOf(row.nodeId, row.field);
          return (
            <tr key={key}>
              <td className="wfparams__field">
                {row.field}
                {overrides[key] !== undefined && <span className="wftag">已改</span>}
              </td>
              <td className="wfparams__node">{row.node}</td>
              <td className="wfparams__value">
                <div className="wfparam">
                  <ValueEditor
                    value={row.value}
                    disabled={savingKey === key}
                    onCommit={(next) => void onSave(row, next)}
                  />
                  {overrides[key] !== undefined && (
                    <button
                      type="button"
                      className="wfparam__reset"
                      disabled={savingKey === key}
                      onClick={() => void onReset(row)}
                    >
                      恢复
                    </button>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * 一个参数值的编辑框。
 *
 * 类型跟着原值走：原来是数字就给数字框，原来是开关就给开/关，
 * 原来是文本就给文本——换类型 ComfyUI 那边会拒收。
 * 按回车或点别处就存，不用额外的保存按钮。
 */
function ValueEditor({
  value,
  disabled,
  onCommit,
}: {
  value: unknown;
  disabled: boolean;
  onCommit: (next: unknown) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(() => textOf(value));

  useEffect(() => {
    setDraft(textOf(value));
  }, [value]);

  if (typeof value === 'boolean') {
    return (
      <select
        className="wfparam__input wfparam__input--bool"
        value={String(value)}
        disabled={disabled}
        onChange={(event) => onCommit(event.target.value === 'true')}
      >
        <option value="true">开</option>
        <option value="false">关</option>
      </select>
    );
  }

  if (typeof value === 'number') {
    return (
      <input
        className="wfparam__input wfparam__input--num"
        type="number"
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const next = Number(draft.trim());
          if (!draft.trim() || !Number.isFinite(next)) {
            // 不是数字就退回原值，不要静默存一个 NaN 进去
            setDraft(textOf(value));
            return;
          }
          if (next !== value) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    );
  }

  if (typeof value === 'string') {
    // 长文本（提示词这种）给多行框，短值一行就够
    const long = value.length > 80 || value.includes('\n');
    const commit = (): void => {
      if (draft !== value) onCommit(draft);
    };
    const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        event.currentTarget.blur();
      }
    };

    if (!long) {
      return (
        <input
          className="wfparam__input"
          type="text"
          value={draft}
          disabled={disabled}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
        />
      );
    }
    return (
      <textarea
        className="wfparam__input"
        rows={3}
        value={draft}
        disabled={disabled}
        spellCheck={false}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    );
  }

  // 对象、数组这类改不了：如实显示，不给假的可编辑入口
  return <span className="wfparams__value">{textOf(value) || '—'}</span>;
}

/** 一个节点的参数 */
function NodePanel({
  node,
  overrides,
  savingKey,
  onSave,
  onReset,
  onResetAll,
  editedCount,
}: {
  node: ComfyNodeView;
  overrides: Record<string, unknown>;
  savingKey: string | null;
  onSave: (row: ParamRow, value: unknown) => Promise<void>;
  onReset: (row: ParamRow) => Promise<void>;
  onResetAll: () => Promise<void>;
  editedCount: number;
}): JSX.Element {
  const rows = node.inputs
    .filter((input) => !input.linkedFrom)
    .map((input) => ({
      nodeId: node.id,
      node: node.label,
      field: input.field,
      value: input.value,
    }));
  const linked = node.inputs.filter((input) => input.linkedFrom);

  return (
    <div className="wfpanel">
      <div className="wfpanel__head">
        <span className="wfpanel__label">{node.label}</span>
        <span className="wfpanel__type">{node.classType}</span>
        {editedCount > 0 && (
          <button
            type="button"
            className="btn btn--small btn--ghost wfpanel__reset"
            onClick={() => void onResetAll()}
          >
            还原全部
          </button>
        )}
      </div>
      <ParamTable
        rows={rows}
        overrides={overrides}
        savingKey={savingKey}
        onSave={onSave}
        onReset={onReset}
      />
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
function SubgraphPanel({
  subgraph,
  overrides,
  savingKey,
  onSave,
  onReset,
  onResetAll,
  editedCount,
}: {
  subgraph: ComfySubgraphView;
  overrides: Record<string, unknown>;
  savingKey: string | null;
  onSave: (row: ParamRow, value: unknown) => Promise<void>;
  onReset: (row: ParamRow) => Promise<void>;
  onResetAll: () => Promise<void>;
  editedCount: number;
}): JSX.Element {
  const rows = subgraph.nodes.flatMap((node) =>
    node.inputs
      .filter((input) => !input.linkedFrom)
      .map((input) => ({
        nodeId: node.id,
        node: node.label,
        field: input.field,
        value: input.value,
      })),
  );

  return (
    <div className="wfpanel">
      <div className="wfpanel__head">
        <span className="wfpanel__label">{subgraph.label}</span>
        <span className="wfpanel__type">
          {subgraph.nodeCount} 个节点 · {subgraph.paramCount} 个可配置参数
        </span>
        {editedCount > 0 && (
          <button
            type="button"
            className="btn btn--small btn--ghost wfpanel__reset"
            onClick={() => void onResetAll()}
          >
            还原全部
          </button>
        )}
      </div>
      <ParamTable
        rows={rows}
        overrides={overrides}
        savingKey={savingKey}
        onSave={onSave}
        onReset={onReset}
      />
    </div>
  );
}

/** 编辑框里显示的文本 */
function textOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
