import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { ComfyWorkflowView, ProviderView } from '../../../platform/contract';
import { ComfyWorkflowDetailView } from './ComfyWorkflowDetail';
import { messageOf } from '../../../renderer/src/lib/errors';

const KIND_LABEL: Record<ComfyWorkflowView['kind'], string> = {
  video: '视频',
  image: '图像',
  unknown: '类型未知',
};

/**
 * ComfyUI 工作流模板管理。
 *
 * 「模板」就是一份工作流：ComfyUI 那边跑的东西长什么样，Starmix 这边照着填参数。
 * 视频服务选了哪个模板，「画」这一页就用哪个模板出片。
 *
 * 版式（用户 2026-11-06 定）：工作流在顶部排开，点哪个切哪个；
 * 下面整块留给详情（左侧节点栏 + 右侧节点详情），不再一条条展开。
 *
 * 导入时会自动认格式：桌面版导出的 UI 格式会转成 API 格式再存，
 * 直接给 API 格式的就原样存。两种都能用。
 */
export function ComfyWorkflowPane({ providers, videoProviderId }: { providers: ProviderView[]; videoProviderId: string | null }): JSX.Element {
  const connections = providers.filter(provider => provider.kind === 'video' && provider.params.videoBackend === 'comfy');
  const [providerId, setProviderId] = useState(() => connections.find(provider => provider.id === videoProviderId)?.id ?? connections[0]?.id ?? '');
  const selectedProvider = connections.find(provider => provider.id === providerId);

  useEffect(() => {
    if (selectedProvider) return;
    setProviderId(connections.find(provider => provider.id === videoProviderId)?.id ?? connections[0]?.id ?? '');
  }, [providers, videoProviderId, providerId]);

  const [workflows, setWorkflows] = useState<ComfyWorkflowView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** 当前选中的工作流；null = 还没选 */
  const [activeId, setActiveId] = useState<string | null>(null);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    const list = await window.starmix.listComfyWorkflows();
    setWorkflows(list);
    // 选中的那份没了（被删了）就落到第一份
    setActiveId((current) => {
      if (current && list.some((item) => item.id === current)) return current;
      return list[0]?.id ?? null;
    });
  }, []);

  useEffect(() => {
    void refresh().catch(fail);
  }, [refresh, fail]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const importFile = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const picked = await window.starmix.pickComfyWorkflowFile();
      if (!picked) return;
      // 文件名去掉扩展名当模板 id，不合法就换成下划线
      const id = picked.fileName.replace(/\.json$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await window.starmix.importComfyWorkflow({
        filePath: picked.filePath,
        id: /^[a-zA-Z0-9]/.test(id) ? id.slice(0, 80) : ('import_' + id).slice(0, 80),
        providerId: providerId || null,
      });
      await refresh();
      setActiveId(result.id);
      setToast(
        result.warnings.length
          ? `已导入「${result.id}」，有 ${result.warnings.length} 条提醒`
          : `已导入「${result.id}」`,
      );
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const list = await window.starmix.deleteComfyWorkflow(id);
      setWorkflows(list);
      setConfirmDelete(null);
      setActiveId((current) => (current === id ? (list[0]?.id ?? null) : current));
      setToast(`已删除「${id}」`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  const active = workflows.find((item) => item.id === activeId) ?? null;

  return (
    <section className="settings__pane wfpane">
      <div className="settings__panehead">
        <div>
          <h3>ComfyUI 工作流</h3>
        </div>
        <div className="settings__paneactions">
          <button type="button" className="btn btn--small" disabled={busy || !selectedProvider} onClick={() => void importFile()}>
            {busy ? '处理中…' : '导入工作流'}
          </button>
        </div>
      </div>

      <label className="formrow">
        <span>导入时连接的 ComfyUI</span>
        <select aria-label="导入时连接的 ComfyUI" value={providerId} onChange={(event) => setProviderId(event.target.value)} disabled={busy}>
          {!connections.length && <option value="">请先添加 ComfyUI 视频服务</option>}
          {connections.map(provider => <option key={provider.id} value={provider.id}>{provider.name} · {provider.params.comfySshHost}</option>)}
        </select>
      </label>
      <p className="dialog__note">选择已下载的工作流 JSON。普通工作流会通过所选 ComfyUI 的节点定义转换；导入后到「模型服务」中选择它作为该服务的工作流。{selectedProvider ? ` 当前连接：${selectedProvider.params.comfySshHost}` : ''}</p>
      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}

      {workflows.length === 0 ? (
        <div className="empty empty--inline">
          <div className="empty__title">还没有工作流</div>
          <p className="empty__text">
            从 ComfyUI 里导出一份工作流（JSON 文件），点上面的「导入工作流」。
          </p>
        </div>
      ) : (
        <>
          <div className="wftabs">
            {workflows.map((workflow) => (
              <button
                type="button"
                key={workflow.id}
                className={`wftab${workflow.id === activeId ? ' wftab--on' : ''}`}
                onClick={() => setActiveId(workflow.id)}
              >
                <span className={`wftab__kind wftab__kind--${workflow.kind}`}>
                  {KIND_LABEL[workflow.kind]}
                </span>
                <span className="wftab__name">{workflow.displayName || workflow.name}</span>
              </button>
            ))}

            {active && !active.builtin && (
              <div className="wftabs__end">
                <button
                  type="button"
                  className={`btn btn--small${confirmDelete === active.id ? ' btn--danger' : ' btn--ghost'}`}
                  disabled={busy}
                  onClick={() => (confirmDelete === active.id ? void remove(active.id) : setConfirmDelete(active.id))}
                >
                  {confirmDelete === active.id ? '确认删除' : '删除'}
                </button>
                {confirmDelete === active.id && (
                  <button type="button" className="btn btn--small btn--ghost" onClick={() => setConfirmDelete(null)}>
                    取消
                  </button>
                )}
              </div>
            )}
          </div>

          {active && (
            <ComfyWorkflowDetailView
              key={active.id}
              workflowId={active.id}
              onSaved={setToast}
            />
          )}
        </>
      )}
    </section>
  );
}
