import type { Dispatch, JSX, SetStateAction } from 'react';
import type { SplitBlock, SplitJobDetail, SplitSegmentDraft, SplitSnapshotView } from '../../../../platform/contract';

export interface Row {
  key: string;
  block: SplitBlock;
  status: 'pending' | 'running' | 'done' | 'error';
  draft: SplitSegmentDraft | null;
  error: string | null;
}

function seconds(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000} 秒` : `${(ms / 1000).toFixed(1)} 秒`;
}

export function duration(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} 秒`;
  const min = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${min} 分` : `${min} 分 ${rest} 秒`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function ReviewList({
  phase,
  resumeJobId,
  jobDetail,
  rows,
  expanded,
  setExpanded,
  busy,
  snapshot,
  retry,
}: {
  phase: 'plan' | 'run' | 'review';
  resumeJobId: string | null;
  jobDetail: SplitJobDetail | null;
  rows: Row[];
  expanded: Record<string, boolean>;
  setExpanded: Dispatch<SetStateAction<Record<string, boolean>>>;
  busy: boolean;
  snapshot: SplitSnapshotView | null;
  retry: (index: number) => Promise<void>;
}): JSX.Element {
  return (
    <>
    {phase === 'review' && (!resumeJobId || jobDetail) && (
      <div className="splitrows splitrows--review">
        {rows.length === 0 && <div className="placeholder">没有生成任何段落</div>}
        {rows.map((row, index) => {
          const draft = row.draft;
          const open = Boolean(expanded[row.key]);
          return (
            <article
              className={`splitcard${row.status === 'error' ? ' splitcard--error' : ''}${
                draft?.problem ? ' splitcard--bad' : ''
              }`}
              key={row.key}
            >
              <div className="splitcard__head">
                <span className="splitrow__seq">{pad(index + 1)}</span>
                <button
                  type="button"
                  className="splitcard__title"
                  aria-expanded={open}
                  onClick={() => setExpanded((prev) => ({ ...prev, [row.key]: !open }))}
                >
                  {draft?.title ?? row.block.preview}
                </button>
                <span className="splitrow__meta">
                  {row.status === 'error'
                    ? '失败'
                    : draft
                      ? `${draft.shots.length}/${draft.expectedShots} 镜 · ${duration(draft.totalMs)}${
                          draft.repaired ? ' · 时长已修正' : ''
                        }`
                      : '未生成'}
                </span>
                <div className="splitcard__actions">
                  <button
                    type="button"
                    className="btn btn--small btn--ghost"
                    disabled={busy || !snapshot || Boolean(jobDetail?.sourceIssue) || row.status === 'running'}
                    onClick={() => void retry(index)}
                  >
                    {row.status === 'running' ? '生成中…' : '重新生成'}
                  </button>

                </div>
              </div>

              {row.status === 'error' && (
                <div className="splitcard__note splitcard__note--error" title={row.error ?? undefined}>
                  {row.error ?? '这一段没有生成成功'}
                </div>
              )}

              {row.status !== 'error' && draft?.problem && (
                <div className="splitcard__note splitcard__note--warn">{draft.problem}</div>
              )}

              {row.status !== 'error' && draft && (draft.missing?.length ?? 0) > 0 && (
                <div className="splitcard__note splitcard__note--missing">
                  缺资产：{(draft.missing ?? []).join('、')}
                </div>
              )}

              {row.status !== 'error' && draft && (draft.issues?.length ?? 0) > 0 && (
                <div className="splitcard__note splitcard__note--check">
                  检查发现 {draft.issues.length} 条：
                  {draft.issues
                    .slice(0, 3)
                    .map((issue) => (issue.shotSeq ? `第 ${issue.shotSeq} 镜 ` : '') + issue.message)
                    .join('；')}
                  {draft.issues.length > 3 ? `；还有 ${draft.issues.length - 3} 条` : ''}
                </div>
              )}

              {open && draft && (
                <div className="splitcard__body">
                  <div className="splitcard__carry">
                    <span>承上：{draft.carryIn ?? '—'}</span>
                    <span>衔接：{draft.carryOut ?? '—'}</span>
                  </div>
                  {draft.combatBible && (
                    <div className="splitcard__bible">
                      <span className="splitcard__biblelabel">武戏设定</span>
                      <p>{draft.combatBible}</p>
                    </div>
                  )}
                  {draft.soundscape && (
                    <div className="splitcard__bible">
                      <span className="splitcard__biblelabel">音景</span>
                      <p>{draft.soundscape}</p>
                    </div>
                  )}
                  {draft.music && (
                    <div className="splitcard__bible">
                      <span className="splitcard__biblelabel">配乐</span>
                      <p>{draft.music}</p>
                    </div>
                  )}
                  <table className="shottable">
                    <thead>
                      <tr>
                        <th>镜号</th>
                        <th>时长</th>
                        <th>景别 / 机位</th>
                        <th>光线 / 情绪</th>
                        <th>画面与动作</th>
                        <th>资产</th>
                        <th>对白 / 音效</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.shots.map((shot, shotIndex) => (
                        <tr key={`${row.key}_${shotIndex}`}>
                          <td>{pad(shotIndex + 1)}</td>
                          <td>{seconds(shot.durationMs)}</td>
                          <td>{[shot.shotSize, shot.camera].filter(Boolean).join(' / ') || '—'}</td>
                          <td>{[
                            shot.lighting ? `光线：${shot.lighting}` : '',
                            shot.mood ? `情绪：${shot.mood}` : '',
                          ].filter(Boolean).join('；') || '—'}</td>
                          <td>{shot.action || '—'}
                            {snapshot && <details className="splitshot-source"><summary>查看本镜原文依据</summary>
                              <p>场景：{snapshot.facts.scenes.find((scene) => scene.id === shot.sceneId)?.location ?? '地点待确定'} · 出场：{snapshot.facts.entities.filter((entity) => shot.entityIds?.includes(entity.id)).map((entity) => entity.name).join('、') || '—'}</p>
                              <blockquote>{snapshot.spans.filter((span) => shot.sourceSpanIds?.includes(span.id)).map((span) => span.text).join('\n')}</blockquote>
                            </details>}
                          </td>
                          <td className="shottable__cast">
                            {(shot.cast?.length ?? 0) > 0 ? (
                              (shot.cast ?? []).map((name) => (
                                <span className="castchip" key={name}>
                                  @{name}
                                </span>
                              ))
                            ) : (
                              <span className="castchip castchip--none">—</span>
                            )}
                          </td>
                          <td>
                            {[shot.dialogue ? `对白：${shot.dialogue}` : '', shot.sfx ? `音效：${shot.sfx}` : '']
                              .filter(Boolean)
                              .join('；') || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          );
        })}
      </div>
    )}
    </>
  );
}
