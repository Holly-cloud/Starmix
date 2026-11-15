import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { ProjectCreateInput, ProjectSummary } from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

const DURATIONS = [15, 20, 30];
const ASPECTS: Array<{ value: string; label: string }> = [
  { value: '16:9', label: '横屏 16:9' },
  { value: '9:16', label: '竖屏 9:16' },
  { value: '1:1', label: '方形 1:1' },
];

function aspectLabel(value: string): string {
  return ASPECTS.find((item) => item.value === value)?.label ?? value;
}

/**
 * 项目对话框：新建、切换、改名、删除。
 *
 * 新设备装完是空库，此前只能看到一句「请先运行 npm run db:seed」——
 * 桌面应用不该要求用户去终端里建数据。这里是那个缺口的正面修补。
 */
export function ProjectDialog({
  projects,
  currentId,
  onClose,
  onSelect,
  onCreate,
  onRename,
  onUpdateDefaults,
  onDelete,
}: {
  projects: ProjectSummary[];
  currentId: string;
  onClose: () => void;
  onSelect: (id: string) => void;
  onCreate: (input: ProjectCreateInput) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onUpdateDefaults: (
    id: string,
    input: { durationTarget: number; aspectRatio: string },
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}): JSX.Element {
  const current = projects.find((item) => item.id === currentId) ?? null;

  const [creating, setCreating] = useState(projects.length === 0);
  const [name, setName] = useState('');
  const [duration, setDuration] = useState(current?.defaults.durationTarget ?? 30);
  const [aspect, setAspect] = useState(current?.defaults.aspectRatio ?? '16:9');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // 删掉最后一个项目后，别让用户对着空列表发呆——直接把新建表单摊开
  useEffect(() => {
    if (projects.length === 0) setCreating(true);
  }, [projects.length]);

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
      await onCreate({ name: trimmed, durationTarget: duration, aspectRatio: aspect });
      setName('');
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

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="项目">
      <div className="dialog projdlg">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">项目</div>
            <h2 className="dialog__title">{projects.length === 0 ? '建第一个项目' : '全部项目'}</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            关闭
          </button>
        </header>

        <div className="dialog__body">
          {error && (
            <div className="alert">
              <strong>操作失败</strong>
              <span>{error}</span>
            </div>
          )}

          {current && !creating && (
            <div className="projdlg__now">
              <div className="projdlg__nowhead">
                <span className="projdlg__nowlabel">当前项目</span>
                <strong className="projdlg__nowname">{current.name}</strong>
                <span className="projdlg__nowmeta">
                  {current.episodeCount} 集 · {current.assetCount} 个资产
                </span>
              </div>
              <div className="projdlg__defaults">
                <div className="projdlg__defrow">
                  <span className="projdlg__deflabel">新集默认段长</span>
                  <div className="segdur">
                    {DURATIONS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`segdur__item${current.defaults.durationTarget === value ? ' segdur__item--active' : ''}`}
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            onUpdateDefaults(current.id, {
                              durationTarget: value,
                              aspectRatio: current.defaults.aspectRatio,
                            }),
                          )
                        }
                      >
                        {value} 秒
                      </button>
                    ))}
                  </div>
                </div>
                <div className="projdlg__defrow">
                  <span className="projdlg__deflabel">新集默认画幅</span>
                  <div className="segdur">
                    {ASPECTS.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        className={`segdur__item${current.defaults.aspectRatio === item.value ? ' segdur__item--active' : ''}`}
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            onUpdateDefaults(current.id, {
                              durationTarget: current.defaults.durationTarget,
                              aspectRatio: item.value,
                            }),
                          )
                        }
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {projects.length > 0 && (
            <div className="projlist">
              {projects.map((item) => {
                const active = item.id === currentId;
                return (
                  <div key={item.id} className={`projrow${active ? ' projrow--active' : ''}`}>
                    {editingId === item.id ? (
                      <div className="projrow__rename">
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
                    ) : (
                      <>
                        <button
                          type="button"
                          className="projrow__main"
                          onClick={() => onSelect(item.id)}
                          title={active ? '当前项目' : '切换到该项目'}
                        >
                          <span className="projrow__name">
                            {item.name}
                            {active && <span className="tag projrow__tag">使用中</span>}
                          </span>
                          <span className="projrow__meta">
                            {item.episodeCount} 集 · {item.assetCount} 个资产 ·{' '}
                            {item.defaults.durationTarget} 秒/段 · {aspectLabel(item.defaults.aspectRatio)}
                          </span>
                        </button>
                        <div className="projrow__actions">
                          <button
                            type="button"
                            className="btn btn--small btn--ghost"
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
                            onClick={() => {
                              setConfirmId(item.id);
                              setEditingId(null);
                            }}
                          >
                            删除
                          </button>
                        </div>
                      </>
                    )}

                    {confirmId === item.id && (
                      <div className="projrow__confirm">
                        <span>
                          删除「{item.name}」？{item.episodeCount} 集剧本、{item.assetCount} 个资产，以及已生成的图与视频会一起删掉，不能恢复。
                        </span>
                        <button
                          type="button"
                          className="btn btn--small"
                          disabled={busy}
                          onClick={() => setConfirmId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="btn btn--small btn--danger"
                          disabled={busy}
                          onClick={() => void run(async () => {
                            await onDelete(item.id);
                            setConfirmId(null);
                          })}
                        >
                          确认删除
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {creating ? (
            <div className="projcreate">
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
                  }}
                />
              </label>
              <div className="projdlg__defrow">
                <span className="projdlg__deflabel">新集默认段长</span>
                <div className="segdur">
                  {DURATIONS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`segdur__item${duration === value ? ' segdur__item--active' : ''}`}
                      onClick={() => setDuration(value)}
                    >
                      {value} 秒
                    </button>
                  ))}
                </div>
              </div>
              <div className="projdlg__defrow">
                <span className="projdlg__deflabel">新集默认画幅</span>
                <div className="segdur">
                  {ASPECTS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`segdur__item${aspect === item.value ? ' segdur__item--active' : ''}`}
                      onClick={() => setAspect(item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="projcreate__foot">
                {projects.length > 0 && (
                  <button type="button" className="btn" onClick={() => setCreating(false)} disabled={busy}>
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
          ) : (
            <button type="button" className="projcreate__open" onClick={() => setCreating(true)}>
              ＋ 新建项目
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
