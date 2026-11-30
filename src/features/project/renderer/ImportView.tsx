import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { ImportMode, ImportPlan, ImportResult, ParsedNovelInfo } from '../../../platform/contract';
import { messageOf } from '../../../renderer/src/lib/errors';

const MODES: Array<{ value: ImportMode; label: string; hint: string }> = [
  { value: 'overwrite', label: '覆盖', hint: '按集号覆盖剧本，保留分镜与视频（会自动标黄）' },
  { value: 'append', label: '追加', hint: '在已有集之后接着新增，不碰原有内容' },
];

export function ImportView({
  projectId,
  onClose,
  onDone,
}: {
  projectId: string;
  onClose: () => void;
  onDone: (result: ImportResult) => void;
}): JSX.Element {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('粘贴文本.txt');
  const [parsed, setParsed] = useState<ParsedNovelInfo | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [mode, setMode] = useState<ImportMode>('overwrite');
  const [perEpisode, setPerEpisode] = useState(1);
  const [busy, setBusy] = useState<null | 'parse' | 'plan' | 'apply'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const resetResult = (): void => {
    setParsed(null);
    setPlan(null);
  };

  const pickFile = async (): Promise<void> => {
    try {
      const file = await window.starmix.pickTextFile();
      if (!file) return;
      setText(file.text);
      setFileName(file.fileName);
      resetResult();
      setError(null);
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const runParse = async (): Promise<void> => {
    setBusy('parse');
    setError(null);
    try {
      const info = await window.starmix.parseNovel({ text, fileName });
      setParsed(info);
      setPlan(null);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const runPlan = async (): Promise<void> => {
    if (!parsed) return;
    setBusy('plan');
    setError(null);
    try {
      const next = await window.starmix.planImport({ projectId, token: parsed.token, mode, perEpisode });
      setPlan(next);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const runApply = async (): Promise<void> => {
    if (!parsed) return;
    setBusy('apply');
    setError(null);
    try {
      const result = await window.starmix.applyImport({ projectId, token: parsed.token, mode, perEpisode });
      onDone(result);
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(null);
    }
  };

  const primaryLabel = plan ? '确认导入' : parsed ? '预览变更' : '解析文本';
  const primaryDisabled = busy !== null || text.trim().length === 0;
  const estimated = parsed ? Math.ceil(parsed.chapterCount / perEpisode) : 0;

  const onPrimary = (): void => {
    if (plan) void runApply();
    else if (parsed) void runPlan();
    else void runParse();
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="导入小说">
      <div className="sheet">
        <header className="sheet__head">
          <div>
            <div className="view__eyebrow">文 · 导入</div>
            <h2 className="sheet__title">导入小说并按章节切集</h2>
          </div>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            关闭
          </button>
        </header>

        {error && (
          <div className="alert alert--inline">
            <strong>出错了</strong>
            <span>{error}</span>
          </div>
        )}

        <div className="sheet__body">
          <section className="sheet__left">
            <div className="sheet__toolbar">
              <button type="button" className="btn" onClick={() => void pickFile()}>
                选择 txt / md 文件
              </button>
              <span className="sheet__file">{fileName}</span>
              <span className="sheet__chars">{text.length.toLocaleString()} 字</span>
            </div>
            <textarea
              className="sheet__text"
              value={text}
              spellCheck={false}
              placeholder={'把小说全文粘贴到这里，或点上面的按钮选文件。\n\n章节标题支持：第一章 / 第一集 / 第 1 回 / 序章 / 番外 / Chapter 1，也支持 # 第一集 等 Markdown 标题。\n识别不到标题时，整篇会当作一章。'}
              onChange={(event) => {
                setText(event.target.value);
                resetResult();
              }}
            />
          </section>

          <aside className="sheet__right">
            {plan ? (
              <div className="plan">
                <div className="plan__summary">
                  <span className="plan__num plan__num--add">新增 {plan.summary.added}</span>
                  <span className="plan__num plan__num--cover">覆盖 {plan.summary.replaced}</span>
                  <span className="plan__num plan__num--del">删除 {plan.summary.deleted}</span>
                </div>

                <div className="plan__list">
                  {plan.items.map((item) => (
                    <div className={`plan__row plan__row--${item.action}`} key={`${item.action}-${item.seq}`}>
                      <span className={`badge ${item.action === 'add' ? 'badge--done' : 'badge--active'}`}>
                        {item.action === 'add' ? '新增' : '覆盖'}
                      </span>
                      <span className="plan__title">
                        第 {item.seq} 集 · {item.title}
                      </span>
                      <span className="plan__meta">
                        第 {item.chapterFrom}–{item.chapterTo} 章
                        {item.action === 'replace' && ` · ${item.segmentCount} 段 / ${item.videoCount} 视频`}
                      </span>
                      {item.manualEdits && <span className="badge badge--stale">手工改动</span>}
                    </div>
                  ))}

                  {plan.deleted.map((item) => (
                    <div className="plan__row plan__row--delete" key={`del-${item.seq}`}>
                      <span className="badge badge--danger">删除</span>
                      <span className="plan__title">
                        第 {item.seq} 集 · {item.title}
                      </span>
                      <span className="plan__meta">
                        {item.segmentCount} 段 / {item.videoCount} 视频一并删除
                      </span>
                      {item.manualEdits && <span className="badge badge--stale">手工改动</span>}
                    </div>
                  ))}
                </div>

                <div className="plan__warn">
                  {plan.summary.manualEditsLost > 0 && (
                    <p className="warnline">
                      {plan.summary.manualEditsLost} 集含手工改动，覆盖后无法恢复。
                    </p>
                  )}
                  {plan.summary.deleted > 0 && (
                    <p className="warnline">
                      删除的集里 {plan.summary.videosAffected} 条视频会一并消失（不是标黄，是删除）。
                    </p>
                  )}
                  {plan.summary.manualEditsLost === 0 && plan.summary.deleted === 0 && (
                    <p className="okline">没有手工改动被覆盖，也没有集会被删除。</p>
                  )}
                </div>
              </div>
            ) : parsed ? (
              <div className="chapters">
                <div className="chapters__head">
                  <span>
                    识别到 <strong>{parsed.chapterCount}</strong> 章
                  </span>
                  <span className="muted">预计切成 {estimated} 集</span>
                </div>
                <div className="chapters__list">
                  {parsed.chapters.map((chapter) => (
                    <div className="chapter" key={chapter.seq}>
                      <span className="chapter__seq">{String(chapter.seq).padStart(2, '0')}</span>
                      <span className="chapter__title">{chapter.title}</span>
                      <span className="chapter__len">{chapter.charCount}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="hintbox">
                <p className="hintbox__title">怎么切</p>
                <p>
                  按原章节切分，每集默认收 1 章；长章节可以设成 2–3 章一集。
                  切完仍可在「文」里逐集改剧本。
                </p>
                <p className="hintbox__title">覆盖与追加</p>
                <p>
                  覆盖会按集号重写剧本，但保留这一集的分镜与视频——剧本指纹一变，它们会自动标黄等重做。
                  追加只在末尾接新集，不碰已有内容。
                </p>
              </div>
            )}
          </aside>
        </div>

        <footer className="sheet__foot">
          <div className="sheet__settings">
            <label className="field">
              <span>每集章节数</span>
              <select value={perEpisode} onChange={(event) => {
                setPerEpisode(Number(event.target.value));
                setPlan(null);
              }}>
                {[1, 2, 3, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} 章
                  </option>
                ))}
              </select>
            </label>
            <div className="segmented" role="group" aria-label="导入模式">
              {MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`segmented__item${mode === item.value ? ' segmented__item--active' : ''}`}
                  title={item.hint}
                  onClick={() => {
                    setMode(item.value);
                    setPlan(null);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="sheet__modehint">
              {MODES.find((item) => item.value === mode)?.hint}
            </span>
          </div>
          <div className="sheet__actions">
            {plan && (
              <button type="button" className="btn btn--ghost" onClick={() => setPlan(null)}>
                返回
              </button>
            )}
            <button type="button" className="btn btn--primary" disabled={primaryDisabled} onClick={onPrimary}>
              {busy ? '处理中…' : primaryLabel}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
