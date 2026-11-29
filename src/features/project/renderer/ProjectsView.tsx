// 首页：项目列表。
//
// 原首页是「当前这一集的四步概览」，只服务一集，换项目得先去侧栏点开一个弹窗。
// 现在首页先回答「我在哪个项目里」：一张卡一个项目，点进去直接落在「文」页。
// 新建、改名、新集默认、删除都在卡片上就地完成，不再另开弹窗。

import { useState } from 'react';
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
  currentId,
  onEnter,
  onCreate,
  onRename,
  onUpdateDefaults,
  onDelete,
}: {
  projects: ProjectSummary[];
  currentId: string;
  onEnter: (id: string) => void;
  onCreate: (input: ProjectCreateInput) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onUpdateDefaults: (id: string, input: { durationTarget: number; aspectRatio: string }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}): JSX.Element {
  const [creating, setCreating] = useState(projects.length === 0);
  const [name, setName] = useState('');
  const [duration, setDuration] = useState(30);
  const [aspect, setAspect] = useState('16:9');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [defaultsId, setDefaultsId] = useState<string | null>(null);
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
      await onCreate({ name: trimmed, durationTarget: duration, aspectRatio: aspect });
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

  const toggleDefaults = (id: string): void => {
    setDefaultsId((prev) => (prev === id ? null : id));
    setEditingId(null);
    setConfirmId(null);
  };

  const empty = projects.length === 0;
  // 一个项目都没有时必须把表单摊开：删掉最后一个项目以后，creating 会停在 false
  const showForm = creating || empty;

  return (
    <div className="projects">
      <header className="projects__head">
        <div>
          <div className="view__eyebrow">项目</div>
          <h1 className="projects__title">{empty ? '第一个项目' : '全部项目'}</h1>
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
          <div className="projnew__row">
            <span className="projnew__label">新集默认段长</span>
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
          <div className="projnew__row">
            <span className="projnew__label">新集默认画幅</span>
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
          {projects.map((item) => {
            const active = item.id === currentId;
            return (
              <article key={item.id} className={`projcard${active ? ' projcard--current' : ''}`}>
                <button
                  type="button"
                  className="projcard__open"
                  title={`进入「${item.name}」`}
                  onClick={() => onEnter(item.id)}
                >
                  <span className="projcard__name">
                    {item.name}
                    {active && <span className="tag">当前</span>}
                  </span>
                  <span className="projcard__meta">
                    {item.episodeCount} 集 · {item.assetCount} 个资产
                  </span>
                  <span className="chips">
                    <span className="chip">{item.defaults.durationTarget} 秒/段</span>
                    <span className="chip">{aspectLabel(item.defaults.aspectRatio)}</span>
                  </span>
                </button>

                <div className="projcard__foot">
                  <span className="projcard__time">编辑于 {editedAt(item.updatedAt)}</span>
                  <div className="projcard__acts">
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={busy}
                      onClick={() => {
                        setEditingId(item.id);
                        setEditName(item.name);
                        setDefaultsId(null);
                        setConfirmId(null);
                      }}
                    >
                      改名
                    </button>
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={busy}
                      onClick={() => toggleDefaults(item.id)}
                    >
                      新集默认
                    </button>
                    <button
                      type="button"
                      className="btn btn--small btn--ghost"
                      disabled={busy}
                      onClick={() => {
                        setConfirmId(item.id);
                        setEditingId(null);
                        setDefaultsId(null);
                      }}
                    >
                      删除
                    </button>
                  </div>
                </div>

                {editingId === item.id && (
                  <div className="projcard__panel projcard__panel--row">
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

                {defaultsId === item.id && (
                  <div className="projcard__panel">
                    <div className="projcard__defrow">
                      <span className="projcard__deflabel">新集默认段长</span>
                      <div className="segdur">
                        {DURATIONS.map((value) => (
                          <button
                            key={value}
                            type="button"
                            className={`segdur__item${item.defaults.durationTarget === value ? ' segdur__item--active' : ''}`}
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                onUpdateDefaults(item.id, {
                                  durationTarget: value,
                                  aspectRatio: item.defaults.aspectRatio,
                                }),
                              )
                            }
                          >
                            {value} 秒
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="projcard__defrow">
                      <span className="projcard__deflabel">新集默认画幅</span>
                      <div className="segdur">
                        {ASPECTS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            className={`segdur__item${item.defaults.aspectRatio === option.value ? ' segdur__item--active' : ''}`}
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                onUpdateDefaults(item.id, {
                                  durationTarget: item.defaults.durationTarget,
                                  aspectRatio: option.value,
                                }),
                              )
                            }
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {confirmId === item.id && (
                  <div className="projcard__confirm">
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
            );
          })}
        </div>
      )}
    </div>
  );
}
