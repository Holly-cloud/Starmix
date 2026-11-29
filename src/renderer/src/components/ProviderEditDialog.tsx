import { useState } from 'react';
import type { JSX } from 'react';
import type { ConfigView, ProviderKind, ProviderView } from '../../../platform/contract';
import { messageOf } from '../lib/errors';
import { DEFAULT_COMFY_URL, comfyConnectionMode } from '../../../platform/comfy/comfy-connection';
import type { ComfyConnectionMode } from '../../../platform/comfy/comfy-connection';

const KIND_TITLE: Record<ProviderKind, string> = { llm: '语言模型', image: '图像模型', video: '视频模型' };

/**
 * 编辑已有服务：类型、接口地址、模型都只读展示——它们是预设或存量配置的一部分。
 * 能改的只有名称、API Key，以及本地 ComfyUI 的连接地址。
 */
export function ProviderEditDialog({
  provider,
  onClose,
  onSaved,
}: {
  provider: ProviderView;
  onClose: () => void;
  onSaved: (config: ConfigView, message: string) => void;
}): JSX.Element {
  const comfy = provider.kind === 'video' && provider.params.videoBackend === 'comfy';
  const initialMode = comfyConnectionMode(provider.params.comfySshHost);
  const [name, setName] = useState(provider.name);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [comfyConnection, setComfyConnection] = useState<ComfyConnectionMode>(initialMode);
  const [comfyUrl, setComfyUrl] = useState(
    initialMode === 'http' ? provider.params.comfySshHost || DEFAULT_COMFY_URL : DEFAULT_COMFY_URL,
  );
  const [comfySshHost, setComfySshHost] = useState(
    initialMode === 'ssh' ? provider.params.comfySshHost ?? '' : '',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await window.starmix.updateProvider({
        id: provider.id,
        name: name.trim(),
        apiKey: clearKey ? '' : apiKey.trim() ? apiKey.trim() : undefined,
        comfyTarget: comfy
          ? comfyConnection === 'http'
            ? comfyUrl.trim()
            : comfySshHost.trim()
          : undefined,
      });
      onSaved(next, '服务已更新');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="编辑模型服务">
      <div className="dialog dialog--wide dialog--provider">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">配置中心 · {KIND_TITLE[provider.kind]}</div>
            <h2 className="dialog__title">编辑{KIND_TITLE[provider.kind]}</h2>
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

          <div className="formgrid">
            <label className="formrow">
              <span>类型</span>
              <input value={KIND_TITLE[provider.kind]} readOnly />
            </label>
            {comfy ? (
              <label className="formrow">
                <span>模型</span>
                <input value="ComfyUI 工作流" readOnly />
              </label>
            ) : (
              <label className="formrow">
                <span>模型</span>
                <input value={provider.model} readOnly />
              </label>
            )}
            <label className="formrow formrow--wide">
              <span>{comfy ? 'ComfyUI 地址' : '接口地址'}</span>
              <input
                value={comfy ? provider.params.comfySshHost ?? '' : provider.baseUrl}
                readOnly
              />
            </label>
          </div>

          <label className="formrow">
            <span>名称</span>
            <input value={name} onChange={(event) => setName(event.target.value)} spellCheck={false} />
          </label>

          {comfy ? (
            <>
              <label className="formrow">
                <span>连接方式</span>
                <select
                  aria-label="ComfyUI 连接方式"
                  value={comfyConnection}
                  onChange={(event) => setComfyConnection(event.target.value as ComfyConnectionMode)}
                  disabled={busy}
                >
                  <option value="http">HTTP 直连（本机 / 局域网）</option>
                  <option value="ssh">SSH 隧道（远程机器）</option>
                </select>
              </label>
              {comfyConnection === 'http' ? (
                <label className="formrow">
                  <span>ComfyUI 地址</span>
                  <input
                    aria-label="ComfyUI 地址"
                    value={comfyUrl}
                    onChange={(event) => setComfyUrl(event.target.value)}
                    placeholder="http://127.0.0.1:8188"
                    spellCheck={false}
                    disabled={busy}
                  />
                </label>
              ) : (
                <label className="formrow">
                  <span>SSH 地址</span>
                  <input
                    aria-label="ComfyUI SSH 地址"
                    value={comfySshHost}
                    onChange={(event) => setComfySshHost(event.target.value)}
                    placeholder="user@host 或 user@host:端口"
                    spellCheck={false}
                    disabled={busy}
                  />
                </label>
              )}
            </>
          ) : (
            <>
              <label className="formrow">
                <span>API Key</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setClearKey(false);
                  }}
                  placeholder={
                    provider.hasKey ? `已保存（${provider.keyHint ?? '已配置'}），留空不改` : 'sk-...'
                  }
                  spellCheck={false}
                  disabled={clearKey}
                />
              </label>
              {provider.hasKey && (
                <label className="checkline">
                  <input
                    type="checkbox"
                    checked={clearKey}
                    onChange={(event) => {
                      setClearKey(event.target.checked);
                      if (event.target.checked) setApiKey('');
                    }}
                  />
                  清除已保存的密钥
                </label>
              )}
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
              disabled={busy || !name.trim()}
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
