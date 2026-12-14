import type { JSX } from 'react';
import type { CanvasOutputView, CanvasReferencePreview, CanvasSegmentView } from '../../../../platform/contract';

function bytesText(size: number | null): string {
  if (!size) return '—';
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function timeText(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function PreviewPanel({
  active,
  generatingThis,
  busy,
  running,
  referencesLoading,
  referencePreview,
  referenceError,
  generate,
  takes,
  takeIndex,
  selectedIndex,
  confirmDelete,
  prompt,
  selectOutput,
  setReferenceOutput,
  openWorkflow,
  removeOutput,
  setConfirmDelete,
}: {
  active: CanvasSegmentView;
  generatingThis: boolean;
  busy: boolean;
  running: boolean;
  referencesLoading: boolean;
  referencePreview: CanvasReferencePreview | null;
  referenceError: string | null;
  generate: () => void;
  takes: CanvasOutputView[];
  takeIndex: (outputId: string) => number;
  selectedIndex: number;
  confirmDelete: string | null;
  prompt: string | null;
  selectOutput: (output: CanvasOutputView) => Promise<void>;
  setReferenceOutput: (output: CanvasOutputView | null) => void;
  openWorkflow: (output: CanvasOutputView) => Promise<void>;
  removeOutput: (output: CanvasOutputView) => Promise<void>;
  setConfirmDelete: (outputId: string | null) => void;
}): JSX.Element {
  return (
    <>
    {/* 播放器：16:9 定尺 + 吸附在右栏顶部，滚到片子和提示词时也不消失 */}
    <div className="canvas__player">
    <div className={`canvas__stage${active.selected && !active.selected.missing ? ' glow' : ''}`}>
      {active.selected && !active.selected.missing && (
        <>
          <div className="glow__halo" aria-hidden="true" />
          <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
          <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
        </>
      )}
      <div className="canvas__surface">
      {active.selected && !active.selected.missing ? (
        // 本地片子只有几 MB，一次读完最稳；metadata 会贴着缓冲边缘边下边播，
        // 机器一忙就容易在关键帧边界停住（2026-11-06 用户报「卡在第 3 秒」）。
        <video
          key={active.selected.id}
          className="canvas__video"
          src={active.selected.url}
          controls
          preload="auto"
          playsInline
        />
      ) : generatingThis ? (
        // 阶段与耗时都在生成胶囊里，舞台只留占位
        <div className="canvas__empty canvas__empty--hold" aria-label="视频生成中" />
      ) : active.selected?.missing ? (
        <div className="canvas__empty">
          <div>文件缺失</div>
          <span>{active.selected.filePath ?? '—'}</span>
        </div>
      ) : (
        <div className="canvas__empty">
          <div>这一段还没有视频</div>
          {!active.blocked && (
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || running || referencesLoading || !referencePreview || Boolean(referenceError)}
              onClick={generate}
            >
              生成这一段
            </button>
          )}
        </div>
      )}
      </div>
    </div>

      {takes.length > 0 && (
        <div className="canvas__playerbar">
          <button
            type="button"
            className="btn btn--small btn--ghost"
            disabled={busy || running || selectedIndex <= 0}
            title="上一版"
            onClick={() => void selectOutput(takes[selectedIndex - 1])}
          >
            ‹
          </button>
          <span className="canvas__playerbar-version">
            {selectedIndex >= 0 ? `第 ${selectedIndex + 1} 版 / 共 ${takes.length} 版` : `共 ${takes.length} 版`}
          </span>
          <button
            type="button"
            className="btn btn--small btn--ghost"
            disabled={busy || running || selectedIndex < 0 || selectedIndex >= takes.length - 1}
            title="下一版"
            onClick={() => void selectOutput(takes[selectedIndex + 1])}
          >
            ›
          </button>
          {active.selected && (
            <span className="canvas__meta">
              {timeText(active.selected.createdAt)} · {bytesText(active.selected.sizeBytes)}
              {active.selected.references.length > 0 ? ` · 参考图 ${active.selected.references.length} 张` : ''}
            </span>
          )}
          {active.selected?.stale && <span className="state state--warn">{active.stale ? '分镜已旧' : '已过期'}</span>}
          {active.selected?.missing && <span className="state state--warn">文件缺失</span>}
          <span className="canvas__playerbar-actions">
            {active.selected && !active.selected.isSelected && (
              <button
                type="button"
                className="btn btn--small btn--ghost"
                disabled={busy || running || active.selected.missing}
                onClick={() => void selectOutput(active.selected!)}
              >
                设为主片
              </button>
            )}
            {active.selected?.isSelected && <span className="state state--ok">主片</span>}
            {active.selected?.workflow?.hasSnapshot && (
              <button type="button" className="btn btn--small btn--ghost" onClick={() => void openWorkflow(active.selected!)}>
                工作流
              </button>
            )}
          </span>
        </div>
      )}
    </div>

    <div className="canvas__takes">
      <div className="canvas__takes-head">
        <span>这一段的片子</span>
        <span className="canvas__meta">{takes.length} 条</span>
      </div>
      {takes.length === 0 ? (
        <div className="canvas__take canvas__take--empty">还没有生成过</div>
      ) : (
        takes.map((output) => (
          <div
            key={output.id}
            className={`canvas__take${output.isSelected ? ' canvas__take--active' : ''}`}
          >
            <span className="canvas__take-name">第 {takeIndex(output.id)} 版</span>
            <span className="canvas__meta">{timeText(output.createdAt)}</span>
            <span className="canvas__meta">{bytesText(output.sizeBytes)}</span>
            {output.references.length > 0 && <span className="canvas__meta">参考图 {output.references.length} 张</span>}
            {output.stale && (
              <span className="state state--warn">{active.stale ? '分镜已旧' : '已过期'}</span>
            )}
            {output.missing && <span className="state state--warn">文件缺失</span>}
            <span className="canvas__take-actions">
              {output.isSelected ? (
                <span className="state state--ok">主片</span>
              ) : (
                <button
                  type="button"
                  className="btn btn--small btn--ghost"
                  disabled={busy || running || output.missing}
                  onClick={() => void selectOutput(output)}
                >
                  设为主片
                </button>
              )}
              {output.workflow?.hasSnapshot && (
                <button
                  type="button"
                  className="btn btn--small btn--ghost"
                  onClick={() => void openWorkflow(output)}
                >
                  工作流
                </button>
              )}
              {output.references.length > 0 && (
                <button
                  type="button"
                  className="btn btn--small btn--ghost"
                  onClick={() => setReferenceOutput(output)}
                >
                  参考图
                </button>
              )}
              <button
                type="button"
                className={`btn btn--small${confirmDelete === output.id ? ' btn--danger' : ' btn--ghost'}`}
                disabled={busy || running}
                onClick={() => void removeOutput(output)}
              >
                {confirmDelete === output.id ? '确认删除' : '删除'}
              </button>
              {confirmDelete === output.id && (
                <button type="button" className="btn btn--small" onClick={() => setConfirmDelete(null)}>
                  取消
                </button>
              )}
            </span>
          </div>
        ))
      )}
    </div>

    <details className="splitpeek">
      <summary>发给模型的提示词</summary>
      <pre className="canvas__prompt">{prompt ?? '读取中…'}</pre>
    </details>
    </>
  );
}
