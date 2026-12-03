// 首页：剧目表。
//
// 首页不再显示左侧栏，这里就是主内容：一张卡一部作品，点整张卡进入。
// 改名与删除在悬停或聚焦时出现，新建表单与两个就地面板仍在这里完成，不另开弹窗。

import { useState } from 'react';
import type { JSX } from 'react';
import type { ProjectCreateInput, ProjectSummary } from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

/** 卡片脚上的时间：只说到「多久之前」，跨年才写具体日期 */
function editedAt(ts: number): string {
  if (!ts) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  const date = new Date(ts);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function ProjectsView({
  projects,
  onEnter,
  onCreate,
  onRename,
  onDelete,
}: {
  projects: ProjectSummary[];
  onEnter: (id: string) => void;
  onCreate: (input: ProjectCreateInput) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}): JSX.Element {
  const [creating, setCreating] = useState(projects.length === 0);
  const [name, setName] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (task: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const submitCreate = (): void => {
    const trimmed = name.trim();
    if (!trimmed) return;
    void run(async () => {
      await onCreate({ name: trimmed });
      setName('');
      setCreating(false);
    });
  };

  const submitRename = (id: string): void => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    void run(async () => {
      await onRename(id, trimmed);
      setEditingId(null);
    });
  };

  const empty = projects.length === 0;
  // 一个项目都没有时必须把表单摊开：删掉最后一个项目以后，creating 会停在 false
  const showForm = creating || empty;

  return (
    <div className="projects">
      <header className="projects__head">
        <div>
          <div className="view__eyebrow">项目</div>
          <h1 className="projects__title">{empty ? '第一个项目' : '剧目表'}</h1>
          {!empty && <p className="projects__count">共 {projects.length} 部 · 点卡片进入</p>}
        </div>
        {!empty && !showForm && (
          <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
            ＋ 新建项目
          </button>
        )}
      </header>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {empty && <p className="projects__lead">一个项目装一部作品的全部剧本、资产、分镜与成片。</p>}

      {showForm && (
        <div className="projnew">
          <label className="formrow">
            <span>项目名称</span>
            <input
              value={name}
              autoFocus
              maxLength={40}
              placeholder="长夜难明"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitCreate();
                if (event.key === 'Escape' && !empty) setCreating(false);
              }}
            />
          </label>
          <div className="projnew__foot">
            {!empty && (
              <button type="button" className="btn" disabled={busy} onClick={() => setCreating(false)}>
                取消
              </button>
            )}
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || !name.trim()}
              onClick={submitCreate}
            >
              创建项目
            </button>
          </div>
        </div>
      )}

      {!empty && (
        <div className="projgrid">
          {projects.map((item) => (
            <article
              key={item.id}
              className="projcard"
              data-episodes={item.episodeCount}
              role="button"
              tabIndex={0}
              aria-label={`进入「${item.name}」`}
              onClick={(event) => {
                if (busy) return;
                if ((event.target as HTMLElement).closest('button, input')) return;
                onEnter(item.id);
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  if (!busy) onEnter(item.id);
                }
              }}
            >
              <div className="projcard__name" title={item.name}>
                {item.name}
              </div>
              <div className="projcard__time">编辑于 {editedAt(item.updatedAt)}</div>

              <div className="projcard__foot">
                <div className="projcard__acts">
                  <button
                    type="button"
                    className="btn btn--small btn--ghost"
                    disabled={busy}
                    onClick={() => {
                      setEditingId(item.id);
                      setEditName(item.name);
                      setConfirmId(null);
                    }}
                  >
                    改名
                  </button>
                  <button
                    type="button"
                    className="btn btn--small btn--ghost"
                    disabled={busy}
                    onClick={() => {
                      setConfirmId(item.id);
                      setEditingId(null);
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>

              {editingId === item.id && (
                <div className="projcard__panel projcard__panel--row" onClick={(event) => event.stopPropagation()}>
                  <input
                    value={editName}
                    autoFocus
                    maxLength={40}
                    onChange={(event) => setEditName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') submitRename(item.id);
                      if (event.key === 'Escape') setEditingId(null);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn--small btn--primary"
                    disabled={busy || !editName.trim()}
                    onClick={() => submitRename(item.id)}
                  >
                    保存
                  </button>
                  <button type="button" className="btn btn--small" onClick={() => setEditingId(null)}>
                    取消
                  </button>
                </div>
              )}

              {confirmId === item.id && (
                <div className="projcard__confirm" onClick={(event) => event.stopPropagation()}>
                  <span>
                    删除「{item.name}」？{item.episodeCount} 集剧本、{item.assetCount} 个资产，以及已生成的图与视频会一起删掉，不能恢复。
                  </span>
                  <button type="button" className="btn btn--small" disabled={busy} onClick={() => setConfirmId(null)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn--small btn--danger"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await onDelete(item.id);
                        setConfirmId(null);
                      })
                    }
                  >
                    确认删除
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
