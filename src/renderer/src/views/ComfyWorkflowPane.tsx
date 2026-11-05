import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { ComfyWorkflowView } from '../../../shared/contract';
import { ComfyWorkflowDetailView } from './ComfyWorkflowDetail';
import { messageOf } from '../lib/errors';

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
 * 导入时会自动认格式：桌面版导出的 UI 格式会转成 API 格式再存，
 * 直接给 API 格式的就原样存。两种都能用。
 */
export function ComfyWorkflowPane(): JSX.Element {
  const [workflows, setWorkflows] = useState<ComfyWorkflowView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** 展开看细节的模板 id */
  const [expanded, setExpanded] = useState<string | null>(null);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    const list = await window.starmix.listComfyWorkflows();
    setWorkflows(list);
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
      // 文件名去掉扩展名当模板 id，不合法就让用户改
      const id = picked.fileName.replace(/\.json$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await window.starmix.importComfyWorkflow({
        filePath: picked.filePath,
        id: id || 'workflow',
      });
      await refresh();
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
      if (expanded === id) setExpanded(null);
      setToast(`已删除「${id}」`);
    } catch (cause) {
      fail(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings__pane">
      <div className="settings__panehead">
        <div>
          <h3>ComfyUI 工作流</h3>
        </div>
        <div className="settings__paneactions">
          <button type="button" className="btn btn--small" disabled={busy} onClick={() => void importFile()}>
            {busy ? '处理中…' : '导入工作流'}
          </button>
        </div>
      </div>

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
        <div className="providers">
          {workflows.map((workflow) => (
            <article className="provider" key={workflow.id}>
              <div className="provider__head">
                <span className={`kind kind--${workflow.kind === 'video' ? 'video' : 'image'}`}>
                  {KIND_LABEL[workflow.kind]}
                </span>
                <span className="provider__name">{workflow.displayName || workflow.name}</span>
                <span className="provider__key">{workflow.builtin ? '内置' : '本地'}</span>
              </div>
              <div className="provider__meta">
                <span className="provider__model">{workflow.nodeCount} 个节点</span>
                {workflow.summary && (
                  <span className="provider__summary">{workflow.summary}</span>
                )}
              </div>
              <div className="provider__actions">
                {expanded !== workflow.id && (
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() => setExpanded(workflow.id)}
                  >
                    查看参数
                  </button>
                )}
                {!workflow.builtin && (
                  <>
                    <button
                      type="button"
                      className={`btn btn--small${confirmDelete === workflow.id ? ' btn--danger' : ' btn--ghost'}`}
                      onClick={() => void remove(workflow.id)}
                    >
                      {confirmDelete === workflow.id ? '确认删除' : '删除'}
                    </button>
                    {confirmDelete === workflow.id && (
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() => setConfirmDelete(null)}
                      >
                        取消
                      </button>
                    )}
                  </>
                )}
              </div>
              {expanded === workflow.id && (
                <ComfyWorkflowDetailView
                  workflowId={workflow.id}
                  onClose={() => setExpanded(null)}
                  onSaved={setToast}
                />
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
