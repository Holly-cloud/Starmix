// 工作台：技能的可视化管理与编辑。
//
// 一个技能 = 一个文件夹：系统指令、用户提示词、段落库、输出契约、检查器。
// 这个页面只做四件事：选、看、改、切换。生成流程读的是同一份文件，
// 所以这里保存之后，下一次生成立刻用新版本，不需要重启。

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { SkillDetail, SkillSummary } from '../../../platform/contract';
import { messageOf } from '../lib/errors';

const TASK_LABEL: Record<string, string> = {
  'asset-extract': '资产抽取',
  'script-adapt': '剧本转换',
  'shot-split': '分镜拆分',
  'shot-split-novel': '分镜拆分（小说）',
  'script-check': '切集校验',
  'chapter-detect': '章节识别',
  'asset-prompt': '生图提示词',
};

const FILE_LABEL: Record<string, string> = {
  'system.md': '系统指令',
  'prompt.md': '用户提示词',
  'modes.md': '段落库',
  'contract.json': '输出契约',
  'checks.json': '检查器',
};

function fileLabel(name: string): string {
  return FILE_LABEL[name] ?? name;
}

/** 数一数当前文件里每个变量出现几次：写错变量名时这里是 0，一眼能看出来 */
function varCounts(text: string): Array<{ key: string; count: number }> {
  const counts = new Map<string, number>();
  for (const match of text.matchAll(/\{\{(\w+)\}\}/g)) {
    counts.set(match[1], (counts.get(match[1]) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => ({ key, count }));
}

export function StudioView({ onBack }: { onBack: () => void }): JSX.Element {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [file, setFile] = useState<string>('');
  const [text, setText] = useState('');
  const [dirty, setDirty] = useState(false);
  const [pendingFile, setPendingFile] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = useCallback((cause: unknown) => setError(messageOf(cause)), []);

  const openSkill = useCallback(
    async (id: string): Promise<void> => {
      const next = await window.starmix.readSkill(id);
      setDetail(next);
      const first = next.files[0]?.name ?? '';
      setFile(first);
      setText(next.files.find((item) => item.name === first)?.text ?? '');
      setDirty(false);
      setPendingFile(null);
    },
    [],
  );

  useEffect(() => {
    void (async () => {
      const list = await window.starmix.listSkills();
      setSkills(list);
      if (list[0]) await openSkill(list[0].id);
    })().catch(fail);
  }, [fail, openSkill]);

  const currentFile = detail?.files.find((item) => item.name === file) ?? null;
  const counts = useMemo(() => varCounts(text), [text]);
  const unknownVars = useMemo(
    () => counts.filter((item) => detail && !detail.vars.includes(item.key)).map((item) => item.key),
    [counts, detail],
  );

  const pickSkill = (id: string): void => {
    if (detail?.id === id) return;
    if (dirty) {
      setPendingFile(`skill:${id}`);
      return;
    }
    void openSkill(id).catch(fail);
  };

  const pickFile = (name: string): void => {
    if (name === file || !detail) return;
    if (dirty) {
      setPendingFile(name);
      return;
    }
    setFile(name);
    setText(detail.files.find((item) => item.name === name)?.text ?? '');
    setDirty(false);
  };

  const confirmPending = (): void => {
    if (!pendingFile) return;
    const target = pendingFile;
    setPendingFile(null);
    if (target.startsWith('skill:')) {
      void openSkill(target.slice(6)).catch(fail);
      return;
    }
    if (!detail) return;
    setFile(target);
    setText(detail.files.find((item) => item.name === target)?.text ?? '');
    setDirty(false);
  };

  const save = async (): Promise<void> => {
    if (!detail || !file) return;
    setSaving(true);
    setError(null);
    try {
      const result = await window.starmix.saveSkillFile(detail.id, file, text);
      const [list, next] = await Promise.all([
        window.starmix.listSkills(),
        window.starmix.readSkill(detail.id),
      ]);
      setSkills(list);
      setDetail(next);
      setText(next.files.find((item) => item.name === file)?.text ?? '');
      setDirty(false);
      setToast(
        result.issues.length
          ? `已保存 ${result.version}，但有 ${result.issues.length} 个问题需要处理`
          : `已保存 ${result.version}，只影响之后的生成`,
      );
      window.setTimeout(() => setToast(null), 4000);
    } catch (cause) {
      fail(cause);
    } finally {
      setSaving(false);
    }
  };

  const resetFile = async (): Promise<void> => {
    if (!detail || !file) return;
    setSaving(true);
    setError(null);
    try {
      await window.starmix.resetSkillFile(detail.id, file);
      const [list, next] = await Promise.all([
        window.starmix.listSkills(),
        window.starmix.readSkill(detail.id),
      ]);
      setSkills(list);
      setDetail(next);
      setText(next.files.find((item) => item.name === file)?.text ?? '');
      setDirty(false);
      setToast('已恢复内置版本');
      window.setTimeout(() => setToast(null), 3000);
    } catch (cause) {
      fail(cause);
    } finally {
      setSaving(false);
    }
  };

  const activate = async (): Promise<void> => {
    if (!detail) return;
    setActivating(true);
    setError(null);
    try {
      const list = await window.starmix.activateSkill(detail.task, detail.id);
      setSkills(list);
      setDetail({ ...detail, active: true });
      setToast(`「${detail.label}」已设为${TASK_LABEL[detail.task] ?? detail.task}当前使用`);
      window.setTimeout(() => setToast(null), 3000);
    } catch (cause) {
      fail(cause);
    } finally {
      setActivating(false);
    }
  };

  const grouped = useMemo(() => {
    const map = new Map<string, SkillSummary[]>();
    for (const skill of skills) {
      const list = map.get(skill.task) ?? [];
      list.push(skill);
      map.set(skill.task, list);
    }
    return [...map.entries()];
  }, [skills]);

  return (
    <div className="view view--fill studio">
      <header className="studio__head">
        <div>
          <h2>工作台</h2>
          <p className="studio__sub">技能、提示词、输出契约都在这里改；保存即对下一次生成生效。</p>
        </div>
        <div className="studio__headactions">
          <button type="button" className="btn btn--small" onClick={() => onBack()}>
            返回项目
          </button>
          <button
            type="button"
            className="btn btn--small"
            onClick={() => void window.starmix.revealPath('skills').catch(fail)}
          >
            打开技能目录
          </button>
        </div>
      </header>

      {error && <p className="warnline">{error}</p>}
      {toast && <p className="toastline">{toast}</p>}

      <div className="studio__body">
        <aside className="studio__tree">
          {skills.length === 0 && <div className="placeholder">读取技能…</div>}
          {grouped.map(([task, items]) => (
            <div key={task} className="studio__group">
              <div className="studio__grouptitle">{TASK_LABEL[task] ?? task}</div>
              {items.map((skill) => (
                <button
                  key={skill.id}
                  type="button"
                  className={`studio__item${detail?.id === skill.id ? ' studio__item--active' : ''}`}
                  onClick={() => pickSkill(skill.id)}
                >
                  <span className="studio__itemname">{skill.label}</span>
                  <span className="studio__itemmeta">
                    <code>{skill.version}</code>
                    {skill.active ? (
                      <span className="tag tag--accent">使用中</span>
                    ) : (
                      <span className="tag tag--muted">未启用</span>
                    )}
                    {skill.issues.length > 0 && (
                      <span className="tag tag--danger">{skill.issues.length} 个问题</span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          ))}
        </aside>

        <section className="studio__editor">
          {detail ? (
            <>
              <header className="studio__edithead">
                <div>
                  <h3>{detail.label}</h3>
                  <p className="studio__meta">
                    <code>{detail.version}</code> · 槽位 {TASK_LABEL[detail.task] ?? detail.task}
                    {detail.active ? ' · 当前使用' : ''}
                  </p>
                </div>
                <div className="studio__editactions">
                  {!detail.active && (
                    <button
                      type="button"
                      className="btn btn--small btn--primary"
                      disabled={activating || detail.issues.length > 0}
                      onClick={() => void activate()}
                    >
                      {activating ? '切换中…' : '设为使用'}
                    </button>
                  )}
                  {currentFile?.overridden && (
                    <button type="button" className="btn btn--small" disabled={saving} onClick={() => void resetFile()}>
                      恢复内置
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--small btn--primary"
                    disabled={!dirty || saving}
                    onClick={() => void save()}
                  >
                    {saving ? '保存中…' : '保存'}
                  </button>
                </div>
              </header>

              <nav className="studio__files">
                {detail.files.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    className={`studio__file${item.name === file ? ' studio__file--active' : ''}`}
                    onClick={() => pickFile(item.name)}
                  >
                    {fileLabel(item.name)}
                    {item.overridden && <span className="studio__dot" title="已覆盖内置" />}
                  </button>
                ))}
              </nav>

              {pendingFile && (
                <p className="warnline">
                  有未保存修改，再点一次将放弃。{' '}
                  <button type="button" className="btn btn--small" onClick={confirmPending}>
                    放弃并切换
                  </button>
                </p>
              )}

              <textarea
                className="studio__area"
                value={text}
                spellCheck={false}
                onChange={(event) => {
                  setText(event.target.value);
                  setDirty(event.target.value !== (currentFile?.text ?? ''));
                }}
              />

              <footer className="studio__foot">
                <div className="studio__vars">
                  <span className="studio__varslabel">变量</span>
                  {counts.length === 0 && <span className="muted">这个文件没有变量</span>}
                  {counts.map((item) => (
                    <span
                      key={item.key}
                      className={`studio__var${unknownVars.includes(item.key) ? ' studio__var--bad' : ''}`}
                      title={unknownVars.includes(item.key) ? '未在 skill.json 的 vars 里声明' : undefined}
                    >
                      {item.key} ×{item.count}
                    </span>
                  ))}
                </div>
                <span className="studio__state">{dirty ? '有未保存修改' : '已保存'}</span>
              </footer>

              {detail.issues.length > 0 && (
                <div className="studio__issues">
                  {detail.issues.map((issue) => (
                    <p key={issue} className="warnline">
                      {issue}
                    </p>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="placeholder">选择一个技能</div>
          )}
        </section>
      </div>
    </div>
  );
}
