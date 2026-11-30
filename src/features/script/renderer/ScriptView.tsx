import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { EpisodeDetail, ScreenplayProgress, ScreenplayView } from '../../../platform/contract';
import { capacityOf, recommendSegments } from '../main/dialogue-capacity.mjs';
import { parseScreenplay } from '../main/screenplay-parse.mjs';
import { messageOf } from '../../../renderer/src/lib/errors';
import { ConfirmDialog } from '../../../renderer/src/components/ConfirmDialog';

type Tab = 'novel' | 'screenplay';

function formatTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ScriptView({
  episodeId,
  onBack,
  onChanged,
  onOpenImport,
  onOpenSettings,
}: {
  episodeId: string;
  onBack: () => void;
  onChanged: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
}): JSX.Element {
  const [detail, setDetail] = useState<EpisodeDetail | null>(null);
  const [text, setText] = useState('');
  const [screenplay, setScreenplay] = useState<ScreenplayView | null>(null);
  const [spText, setSpText] = useState('');
  const [tab, setTab] = useState<Tab>('novel');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState<ScreenplayProgress | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRecast, setConfirmRecast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [converted, setConverted] = useState<string | null>(null);

  // 保存成功的勾选短暂出现 1.6s，不弹 Toast
  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), 1600);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [next, script] = await Promise.all([
          window.starmix.getEpisodeDetail(episodeId),
          window.starmix.getScreenplay(episodeId),
        ]);
        setDetail(next);
        setScreenplay(script);
        if (next) setText(next.scriptText);
        setSpText(script.text);
        // 剧本稿是后续生产前提：有原文但没有剧本稿时，直接落在「剧本稿」页引导转换
        setTab(script.text || next?.scriptText.trim() ? 'screenplay' : 'novel');
        setError(null);
      } catch (cause) {
        setError(messageOf(cause));
      } finally {
        setLoading(false);
      }
    },
    [episodeId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const novelDirty = detail ? text !== detail.scriptText : false;
  const screenplayDirty = screenplay ? spText !== screenplay.text : false;
  const dirty = tab === 'novel' ? novelDirty : screenplayDirty;

  const liveStats = useMemo(() => parseScreenplay(spText).stats, [spText]);
  const recommended = detail ? recommendSegments(liveStats.dialogueChars, detail.durationTarget) : 0;

  const save = useCallback(async () => {
    if (!detail || saving) return;
    setSaving(true);
    try {
      // 只回写刚保存的那一份：整个 reload 会把另一个标签页里没保存的改动冲掉
      if (tab === 'novel') {
        await window.starmix.saveEpisodeScript(detail.id, text);
        setDetail({ ...detail, scriptText: text, updatedAt: Date.now() });
      } else {
        const result = await window.starmix.saveScreenplay(detail.id, spText);
        setScreenplay((prev) =>
          prev
            ? { ...prev, text: spText, hash: result.hash, stats: result.stats, updatedAt: Date.now() }
            : prev,
        );
      }
      setSavedAt(Date.now());
      setJustSaved(true);
      setError(null);
      onChanged();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }, [detail, onChanged, saving, spText, tab, text]);

  // 主进程每 200ms 报一次「已生成多少字」，只认当前这一集
  useEffect(() => {
    return window.starmix.onScreenplayProgress((payload) => {
      if (payload.episodeId === episodeId) setProgress(payload);
    });
  }, [episodeId]);

  // 模型还没吐第一个字时也要有东西在走，否则界面看起来像卡死
  useEffect(() => {
    if (!converting) return;
    const startedAt = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [converting]);

  const cancelConvert = useCallback(async () => {
    if (!detail) return;
    try {
      await window.starmix.cancelScreenplay(detail.id);
    } catch {
      // 取消失败不额外报错：请求结束时会把真实结果显示出来
    }
  }, [detail]);

  const convert = useCallback(
    async (overwrite: boolean) => {
      if (!detail || converting) return;
      setConverting(true);
      setError(null);
      setNotice(null);
      setConverted(null);
      setProgress(null);
      setElapsed(0);
      try {
        const result = await window.starmix.convertScreenplay(detail.id, overwrite);
        setSpText(result.text);
        setScreenplay({
          episodeId: detail.id,
          text: result.text,
          hash: result.hash,
          promptVersion: result.promptVersion,
          updatedAt: Date.now(),
          outdated: false,
          stats: result.stats,
        });
        setTab('screenplay');
        setConfirmRecast(false);
        setConverted(`已转换：${result.stats.scenes} 场 · ${result.stats.dialogueLines} 句台词 · 用时 ${Math.round(result.elapsedMs / 1000)} 秒`);
        onChanged();
      } catch (cause) {
        const message = messageOf(cause);
        if (message.includes('已取消')) {
          setNotice('已取消转换，原文没有改动。');
        } else {
          setError(message);
        }
      } finally {
        setConverting(false);
        setProgress(null);
      }
    },
    [detail, converting, onChanged],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (dirty && !saving) void save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirty, save, saving]);

  if (loading) return <div className="placeholder">读取剧本中…</div>;

  if (!detail) {
    return (
      <div className="empty">
        <div className="empty__title">这一集不存在</div>
        <p className="empty__text">可能已被覆盖导入删除。</p>
        <button type="button" className="btn" onClick={onBack}>
          返回项目
        </button>
      </div>
    );
  }

  const hasScreenplay = Boolean(screenplay?.text);
  const ratio = Math.round(liveStats.dialogueRatio * 100);

  return (
    <div className="view">
      <div className="view__head">
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          ← 项目
        </button>
        <div className="view__title">
          <div className="view__eyebrow">
            Episode {String(detail.seq).padStart(2, '0')} · 文 · 第 {detail.chapterFrom}–{detail.chapterTo} 章
          </div>
          <h2>{detail.title}</h2>
        </div>
        <div className="view__actions">
          <span className={`savehint${justSaved ? ' savehint--ok' : ''}`}>
            {saving
              ? '保存中…'
              : justSaved
                ? '已保存 ✓'
                : dirty
                  ? '有未保存的改动'
                  : savedAt
                    ? `已保存 ${formatTime(savedAt)}`
                    : `最后保存 ${formatTime(detail.updatedAt)}`}
          </span>
          <div className="segdur">
            <button
              type="button"
              className={`segdur__item${tab === 'novel' ? ' segdur__item--active' : ''}`}
              onClick={() => setTab('novel')}
            >
              原文
            </button>
            <button
              type="button"
              className={`segdur__item${tab === 'screenplay' ? ' segdur__item--active' : ''}`}
              onClick={() => setTab('screenplay')}
            >
              剧本稿
            </button>
          </div>
          {tab === 'screenplay' && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={converting || !detail.scriptText.trim()}
              onClick={() => {
                // 已有稿会被覆盖，先走统一确认弹窗（打断型确认）
                if (hasScreenplay || screenplayDirty) {
                  setConfirmRecast(true);
                  return;
                }
                void convert(true);
              }}
            >
              {converting ? '转换中…' : hasScreenplay ? '重新转换' : '转成剧本'}
            </button>
          )}
          <button type="button" className="btn btn--primary" disabled={!dirty || saving} onClick={() => void save()}>
            保存 ⌘S
          </button>
        </div>
      </div>

      {converting && (
        <div className="alert alert--progress">
          <strong>正在生成剧本稿</strong>
          <span>
            {progress && progress.chars > 0 ? `已生成 ${progress.chars} 字` : '等待模型返回第一段'}
            {' · '}
            {elapsed} 秒
          </span>
          <button type="button" className="btn btn--small" onClick={() => void cancelConvert()}>
            取消
          </button>
        </div>
      )}

      {notice && <div className="alert alert--warn">{notice}</div>}

      {tab === 'novel' && !hasScreenplay && detail.scriptText.trim() && (
        <div className="alert alert--warn">
          <strong>原文还不能进入生产</strong>
          <span>小说原文只作为改编来源；先转成剧本，资产、分镜与成片才会解锁。</span>
          <button type="button" className="btn btn--small" onClick={() => setTab('screenplay')}>
            去转剧本
          </button>
        </div>
      )}

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
          {/配置|模型|服务|Key/.test(error) && (
            <button type="button" className="btn btn--small" onClick={onOpenSettings}>
              配置中心
            </button>
          )}
        </div>
      )}

      {tab === 'screenplay' && screenplay?.outdated && (
        <div className="alert alert--warn">
          <strong>剧本稿基于旧原文</strong>
          <span>原文改过了，这份剧本稿是上一版原文转的；要跟着变就重新转换。</span>
        </div>
      )}

      {converted && <div className="alert alert--ok">{converted}</div>}

      <div className="editor">
        <div className="editor__main">
          {tab === 'novel' ? (
            <>
              <textarea
                className="editor__area"
                value={text}
                spellCheck={false}
                onChange={(event) => setText(event.target.value)}
                placeholder="这一集还没有剧本。点右侧「重新导入小说」，或直接在这里写。"
              />
              <div className="editor__foot">
                <span>{text.length.toLocaleString()} 字</span>
                <span>{text.split('\n').length} 行</span>
                <span className="editor__foot-note">保存后剧本指纹变化，下游会自动标黄</span>
              </div>
            </>
          ) : hasScreenplay || spText ? (
            <>
              <textarea
                className="editor__area editor__area--script"
                value={spText}
                spellCheck={false}
                onChange={(event) => setSpText(event.target.value)}
                placeholder="【场景1】地点 · 时间 · 内/外"
              />
              <div className="editor__foot">
                <span>{liveStats.scenes} 场</span>
                <span>{liveStats.dialogueLines} 句台词</span>
                <span>{liveStats.dialogueChars} 字台词</span>
                <span>{liveStats.longLines} 句超 16 字</span>
              </div>
            </>
          ) : (
            <div className="empty empty--inline">
              <div className="empty__title">还没有剧本稿</div>
              <p className="empty__text">
                把这一集的原文转成剧本格式：台词变成「角色：台词」，动作变成 △ 行。分镜的段数就按台词量算，不再靠猜。
              </p>
              {!detail.scriptText.trim() ? (
                <button type="button" className="btn" onClick={onOpenImport}>
                  先导入原文
                </button>
              ) : (
                <button type="button" className="btn btn--primary" disabled={converting} onClick={() => void convert(false)}>
                  {converting ? '转换中…' : '转成剧本'}
                </button>
              )}
            </div>
          )}
        </div>

        <aside className="editor__side">
          {tab === 'novel' ? (
            <>
              <section className="panel">
                <div className="panel__head">
                  <span className="panel__title">原文构成</span>
                  <span className="panel__hint">
                    {detail.chapters.length} 章 · {detail.chapterFrom}–{detail.chapterTo}
                  </span>
                </div>
                <div className="panel__body panel__body--tight">
                  {detail.chapters.length === 0 ? (
                    <p className="muted">没有关联章节（可能是手工新建的集）。</p>
                  ) : (
                    detail.chapters.map((chapter) => (
                      <div className="chapter" key={chapter.seq}>
                        <span className="chapter__seq">{String(chapter.seq).padStart(2, '0')}</span>
                        <span className="chapter__title">{chapter.title}</span>
                        <span className="chapter__len">{chapter.charCount}</span>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="panel">
                <div className="panel__head">
                  <span className="panel__title">保存的影响</span>
                  {detail.manualEdits && <span className="badge badge--stale">含手工改动</span>}
                </div>
                <div className="panel__body">
                  <div className="health__row">
                    <span className="health__name">
                      <span className="dot dot--ok" />
                      下游段落 / 视频
                    </span>
                    <span className="health__count">
                      {detail.counts.segments} / {detail.counts.videos}
                    </span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">
                      <span className="dot dot--ok" />
                      当前已过期
                    </span>
                    <span className="health__count">
                      {detail.stale.segments} / {detail.stale.outputs}
                    </span>
                  </div>
                  <button type="button" className="btn btn--block" onClick={onOpenImport}>
                    重新导入小说 / 切集
                  </button>
                </div>
              </section>
            </>
          ) : (
            <>
              <section className="panel">
                <div className="panel__head">
                  <span className="panel__title">台词与动作</span>
                  <span className="panel__hint">{liveStats.scenes} 场</span>
                </div>
                <div className="panel__body">
                  <div className="health__row">
                    <span className="health__name">台词</span>
                    <span className="health__count">
                      {liveStats.dialogueChars} 字 · {ratio}%
                    </span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">动作</span>
                    <span className="health__count">{liveStats.actionChars} 字</span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">平均每句</span>
                    <span className="health__count">{liveStats.avgLineChars} 字</span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">最长一句</span>
                    <span className="health__count">{liveStats.longestLineChars} 字</span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">超 16 字的句子</span>
                    <span className="health__count">{liveStats.longLines} 句</span>
                  </div>
                </div>
              </section>

              <section className="panel">
                <div className="panel__head">
                  <span className="panel__title">台词来源</span>
                </div>
                <div className="panel__body">
                  <div className="health__row">
                    <span className="health__name">保留原话</span>
                    <span className="health__count">{liveStats.marks.kept} 句</span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">※改写</span>
                    <span className="health__count">{liveStats.marks.rewritten} 句</span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">※新增</span>
                    <span className="health__count">{liveStats.marks.added} 句</span>
                  </div>
                </div>
              </section>

              <section className="panel">
                <div className="panel__head">
                  <span className="panel__title">段数</span>
                  <span className="panel__hint">{detail.durationTarget} 秒 / 段</span>
                </div>
                <div className="panel__body">
                  <div className="health__row">
                    <span className="health__name">每段台词容量</span>
                    <span className="health__count">{capacityOf(detail.durationTarget)} 字</span>
                  </div>
                  <div className="health__row">
                    <span className="health__name">按台词推荐</span>
                    <span className="health__count">{recommended} 段</span>
                  </div>
                </div>
              </section>
            </>
          )}
        </aside>
      </div>

      {confirmRecast && (
        <ConfirmDialog
          title="覆盖重转剧本稿？"
          message="现有剧本稿会被重新生成的内容覆盖；原文与已拆分的分镜不受影响。"
          confirmLabel="覆盖重转"
          onConfirm={() => {
            setConfirmRecast(false);
            void convert(true);
          }}
          onCancel={() => setConfirmRecast(false)}
        />
      )}
    </div>
  );
}
