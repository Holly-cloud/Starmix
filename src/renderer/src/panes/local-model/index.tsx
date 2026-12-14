import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { ConfigView, ProviderTestResult, ProviderView } from '../../../../platform/contract';
import { messageOf } from '../../lib/errors';
import { DEFAULT_COMFY_URL, comfyConnectionMode } from '../../../../platform/comfy/comfy-connection';
import type { ComfyConnectionMode } from '../../../../platform/comfy/comfy-connection';

/**
 * 本地模型页：先把已有 ComfyUI 服务的连接配置收进来。
 * 不提供新增入口——本地部署要等专门的开通流程，这里只管理存量记录。
 */
export function LocalModelPane({
  config,
  onChanged,
  onError,
}: {
  config: ConfigView;
  onChanged: (next: ConfigView, message: string) => void;
  onError: (cause: unknown) => void;
}): JSX.Element {
  const comfy = config.providers.filter(
    (provider) => provider.kind === 'video' && provider.params.videoBackend === 'comfy',
  );

  return (
    <section className="settings__pane">
      <div className="settings__sectionhead">
        <h4>本地 ComfyUI</h4>
      </div>
      <p className="dialog__note">
        这里管理已经添加的本地 ComfyUI 连接。可以就地修改名称、连接方式与地址，改完再测试。
      </p>

      {comfy.length === 0 ? (
        <div className="providergroup__empty">还没有本地 ComfyUI 服务。</div>
      ) : (
        <div className="providers">
          {comfy.map((provider) => (
            <ComfyRow key={provider.id} provider={provider} onChanged={onChanged} onError={onError} />
          ))}
        </div>
      )}

      <div className="settings__section">
        <div className="settings__sectionhead">
          <h4>本地部署</h4>
        </div>
        <div className="providergroup__empty">
          以后本机或局域网里的本地模型部署会集中在这里，目前先管理已有的 ComfyUI 连接。
        </div>
      </div>
    </section>
  );
}

function ComfyRow({
  provider,
  onChanged,
  onError,
}: {
  provider: ProviderView;
  onChanged: (next: ConfigView, message: string) => void;
  onError: (cause: unknown) => void;
}): JSX.Element {
  const savedMode = comfyConnectionMode(provider.params.comfySshHost);
  const [name, setName] = useState(provider.name);
  const [connection, setConnection] = useState<ComfyConnectionMode>(savedMode);
  const [httpUrl, setHttpUrl] = useState(
    savedMode === 'http' ? provider.params.comfySshHost || DEFAULT_COMFY_URL : DEFAULT_COMFY_URL,
  );
  const [sshHost, setSshHost] = useState(
    savedMode === 'ssh' ? provider.params.comfySshHost ?? '' : '',
  );
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<ProviderTestResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 保存或删除之后 provider 从新配置里回来，输入框跟着落盘值走
  useEffect(() => {
    const mode = comfyConnectionMode(provider.params.comfySshHost);
    setName(provider.name);
    setConnection(mode);
    setHttpUrl(mode === 'http' ? provider.params.comfySshHost || DEFAULT_COMFY_URL : DEFAULT_COMFY_URL);
    setSshHost(mode === 'ssh' ? provider.params.comfySshHost ?? '' : '');
  }, [provider.id, provider.name, provider.params.comfySshHost]);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await window.starmix.updateProvider({
        id: provider.id,
        name: name.trim(),
        comfyTarget: connection === 'http' ? httpUrl.trim() : sshHost.trim(),
      });
      onChanged(next, '本地模型已更新');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const runTest = async (): Promise<void> => {
    setTesting(true);
    setError(null);
    try {
      setTest(await window.starmix.testProvider(provider.id));
    } catch (cause) {
      onError(cause);
    } finally {
      setTesting(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      onChanged(await window.starmix.deleteProvider(provider.id), '本地模型已删除');
    } catch (cause) {
      onError(cause);
      setConfirmDelete(false);
    }
  };

  return (
    <article className="provider">
      <div className="provider__head">
        <span className="kind kind--video">本地</span>
        <span className="provider__name">{provider.name}</span>
        <span className="provider__key">{savedMode === 'http' ? 'HTTP 直连' : 'SSH 隧道'}</span>
      </div>

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      <div className="formgrid">
        <label className="formrow">
          <span>名称</span>
          <input
            aria-label="本地模型名称"
            value={name}
            onChange={(event) => setName(event.target.value)}
            spellCheck={false}
          />
        </label>
        <label className="formrow">
          <span>连接方式</span>
          <select
            aria-label="ComfyUI 连接方式"
            value={connection}
            onChange={(event) => setConnection(event.target.value as ComfyConnectionMode)}
            disabled={busy}
          >
            <option value="http">HTTP 直连（本机 / 局域网）</option>
            <option value="ssh">SSH 隧道（远程机器）</option>
          </select>
        </label>
        {connection === 'http' ? (
          <label className="formrow formrow--wide">
            <span>ComfyUI 地址</span>
            <input
              aria-label="ComfyUI 地址"
              value={httpUrl}
              onChange={(event) => setHttpUrl(event.target.value)}
              placeholder="http://127.0.0.1:8188"
              spellCheck={false}
              disabled={busy}
            />
          </label>
        ) : (
          <label className="formrow formrow--wide">
            <span>SSH 地址</span>
            <input
              aria-label="ComfyUI SSH 地址"
              value={sshHost}
              onChange={(event) => setSshHost(event.target.value)}
              placeholder="user@host 或 user@host:端口"
              spellCheck={false}
              disabled={busy}
            />
          </label>
        )}
      </div>

      {test && (
        <div className={`testresult${test.ok ? ' testresult--ok' : ' testresult--bad'}`}>
          <span>{test.message}</span>
          {test.detail && <small>{test.detail}</small>}
        </div>
      )}

      <div className="provider__actions">
        <button
          type="button"
          className="btn btn--small btn--primary"
          disabled={busy || !name.trim()}
          onClick={() => void save()}
        >
          {busy ? '保存中…' : '保存'}
        </button>
        <button
          type="button"
          className="btn btn--small"
          disabled={testing}
          onClick={() => void runTest()}
        >
          {testing ? '测试中…' : '测试连接'}
        </button>
        <button
          type="button"
          className={`btn btn--small${confirmDelete ? ' btn--danger' : ' btn--ghost'}`}
          onClick={() => void remove()}
        >
          {confirmDelete ? '确认删除' : '删除'}
        </button>
        {confirmDelete && (
          <button type="button" className="btn btn--small" onClick={() => setConfirmDelete(false)}>
            取消
          </button>
        )}
      </div>
    </article>
  );
}
