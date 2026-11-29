import { useState } from 'react';
import type { JSX } from 'react';
import type { ConfigView, ProviderKind, ProviderView } from '../../../platform/contract';
import { messageOf } from '../lib/errors';
import { presetById, presetInUse, presetsOf } from '../../../platform/config/provider-presets.mjs';

/** 类型由入口分组决定，弹窗内不再提供切换 */
const KIND_TITLE: Record<ProviderKind, string> = { llm: '语言模型', image: '图像模型', video: '视频模型' };

/**
 * 新增服务只走预设：选一条预设，地址、模型与参数由主进程组装，这里只收名称与 API Key。
 * 没有预设的类型不会打开这个弹窗（入口已置灰），这里只留一句兜底提示。
 */
export function ProviderPresetDialog({
  kind,
  providers = [],
  onClose,
  onSaved,
}: {
  kind: ProviderKind;
  /** 现有服务：只用来在预设卡上标「已添加」，不影响保存 */
  providers?: ProviderView[];
  onClose: () => void;
  onSaved: (config: ConfigView, message: string) => void;
}): JSX.Element {
  const presets = presetsOf(kind);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = presetById(presetId);
  const canSave = preset !== null && name.trim().length > 0;

  const pick = (id: string): void => {
    const item = presetById(id);
    if (!item) return;
    setPresetId(item.id);
    setName(item.name);
    setError(null);
  };

  const save = async (): Promise<void> => {
    if (!preset) return;
    setBusy(true);
    setError(null);
    try {
      const next = await window.starmix.addProviderPreset({
        presetId: preset.id,
        name: name.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
      });
      onSaved(next, '已添加服务');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="添加模型服务">
      <div className="dialog dialog--wide dialog--provider">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">配置中心 · {KIND_TITLE[kind]}</div>
            <h2 className="dialog__title">添加{KIND_TITLE[kind]}</h2>
          </div>
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>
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

          {presets.length === 0 ? (
            <p className="dialog__note">这一类暂时没有可用预设，等有预设后再从这里添加。</p>
          ) : !preset ? (
            <div className="presetpick">
              <div className="presetpick__head">
                <strong>从预设添加</strong>
                <span>选完只填 API Key</span>
              </div>
              <div className="presetpick__list">
                {presets.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="presetcard"
                    disabled={busy}
                    onClick={() => pick(item.id)}
                  >
                    <span className="presetcard__title">
                      {item.label}
                      {presetInUse(item, providers) && <span className="presetcard__added">已添加</span>}
                    </span>
                    <span className="presetcard__meta">{item.summary}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="presetpick presetpick--done">
                <span className="presetpick__main">
                  <span className="presetpick__title">{preset.label}</span>
                  <span className="presetpick__meta">
                    {preset.baseUrl} · {preset.model}
                  </span>
                </span>
              </div>

              <div className="formgrid">
                <label className="formrow formrow--wide">
                  <span>名称</span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={preset.name}
                    spellCheck={false}
                  />
                </label>
                <label className="formrow formrow--wide">
                  <span>API Key</span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="sk-..."
                    spellCheck={false}
                  />
                </label>
              </div>

              <p className="dialog__note dialog__note--warn">
                密钥以明文保存在本机文件，不会写进数据库，也不会传给界面；任何能读取你用户目录的程序都能拿到它。
              </p>
            </>
          )}
        </div>

        <footer className="dialog__foot">
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={busy || !canSave}
              onClick={() => void save()}
            >
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
