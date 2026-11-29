import { useState } from 'react';
import type { JSX } from 'react';
import type {
  ConfigView,
  ProviderKind,
  ProviderView,
  VideoBackend,
} from '../../../platform/contract';
import { messageOf } from '../lib/errors';
import { DEFAULT_COMFY_URL, comfyConnectionMode } from '../../../platform/comfy/comfy-connection';
import type { ComfyConnectionMode } from '../../../platform/comfy/comfy-connection';
import { presetById, presetInUse, presetsOf } from '../../../platform/config/provider-presets.mjs';
import type { ProviderPreset } from '../../../platform/config/provider-presets.mjs';
import { videoModelOf } from '../../../platform/video/models.mjs';

/** 类型由入口分组决定，弹窗内不再提供切换 */
const KIND_TITLE: Record<ProviderKind, string> = { llm: '语言模型', image: '图像模型', video: '视频模型' };

/** 视频服务走哪套协议 */
const VIDEO_BACKENDS: Array<{ value: VideoBackend; label: string; hint: string }> = [
  { value: 'api', label: '线上 API', hint: '提交任务后轮询下载，需要 API Key' },
  { value: 'comfy', label: '本地 ComfyUI', hint: '可直接连接本机或局域网的 ComfyUI，也支持 SSH 隧道' },
];

export function ProviderDialog({
  provider,
  initialKind,
  providers = [],
  onClose,
  onSaved,
}: {
  provider: ProviderView | null;
  /** 从哪个分组点的「添加」——弹窗里类型就预选哪一种 */
  initialKind?: ProviderKind;
  /** 现有服务：只用来在预设卡上标「已添加」，不影响保存 */
  providers?: ProviderView[];
  onClose: () => void;
  onSaved: (config: ConfigView, message: string) => void;
}): JSX.Element {
  const kind = provider?.kind ?? initialKind ?? 'llm';
  const [name, setName] = useState(provider?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? '');
  const [model, setModel] = useState(provider?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [temperature, setTemperature] = useState(
    provider?.params.temperature === null || provider?.params.temperature === undefined
      ? ''
      : String(provider.params.temperature),
  );
  const [maxTokens, setMaxTokens] = useState(
    provider?.params.maxTokens === null || provider?.params.maxTokens === undefined
      ? ''
      : String(provider.params.maxTokens),
  );
  const [timeoutMs, setTimeoutMs] = useState(
    provider?.params.timeoutMs === null || provider?.params.timeoutMs === undefined
      ? ''
      : String(provider.params.timeoutMs),
  );
  const [videoMaxSeconds, setVideoMaxSeconds] = useState(
    provider?.params.videoMaxSeconds === null || provider?.params.videoMaxSeconds === undefined
      ? ''
      : String(provider.params.videoMaxSeconds),
  );
  const [videoBackend, setVideoBackend] = useState<VideoBackend>(
    provider?.params.videoBackend ?? 'api',
  );
  const [comfyConnection, setComfyConnection] = useState<ComfyConnectionMode>(comfyConnectionMode(provider?.params.comfySshHost));
  const [comfyUrl, setComfyUrl] = useState(comfyConnectionMode(provider?.params.comfySshHost) === 'http' ? provider?.params.comfySshHost || DEFAULT_COMFY_URL : DEFAULT_COMFY_URL);
  const [comfySshHost, setComfySshHost] = useState(comfyConnectionMode(provider?.params.comfySshHost) === 'ssh' ? provider?.params.comfySshHost ?? '' : '');
  const comfyTarget = comfyConnection === 'http' ? comfyUrl : comfySshHost;
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 添加模式下选中的预设；null = 自定义。编辑已有服务时不出现预设 */
  const [presetId, setPresetId] = useState<string | null>(null);
  const preset = provider ? null : presetById(presetId);
  /** 自定义表单默认收起：有预设时先让用户选预设；没有预设时收起来只剩空白 */
  const [customOpen, setCustomOpen] = useState(provider != null || presetsOf(kind).length === 0);
  const hasPresets = !provider && presetsOf(kind).length > 0;
  /** 名称与密钥只在「选中预设」或「展开自定义」时出现；纯选预设时先不给空字段 */
  const showFields = customOpen || preset !== null;

  const openCustom = (): void => {
    setPresetId(null);
    setCustomOpen(true);
  };
  const closeCustom = (): void => {
    setPresetId(null);
    setCustomOpen(false);
  };

  /** 预设把「怎么连」一次填满，留下名称与 API Key */
  const applyPreset = (item: ProviderPreset): void => {
    setPresetId(item.id);
    setName(item.name);
    setBaseUrl(item.baseUrl);
    setModel(item.model);
    setVideoBackend(item.params.videoBackend ?? 'api');
    setAdvanced(false);
    setError(null);
  };

  /**
   * 本地 ComfyUI 不用接口地址，也没有线上模型名——
   * 它跑的是工作流，地址由 HTTP 直连或 SSH 隧道填写。
   */
  const comfy = kind === 'video' && videoBackend === 'comfy';
  // 已登记的模型有明确档位（如 minimax-h3），秒数由能力表决定，不再让手填覆盖
  const knownVideoModel = kind === 'video' && videoBackend === 'api' ? videoModelOf(model) : null;

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const toNumber = (value: string): number | null => (value.trim() === '' ? null : Number(value));
      const next = await window.starmix.saveProvider({
        id: provider?.id,
        kind,
        name,
        // 本地 ComfyUI 用不到这两项：地址在 comfySshHost、模型名是工作流
        baseUrl: comfy ? '' : baseUrl,
        model: comfy ? '' : model,
        params: {
          temperature: toNumber(temperature),
          maxTokens: toNumber(maxTokens),
          timeoutMs: toNumber(timeoutMs),
          videoMaxSeconds:
            kind === 'video' && (comfy || !knownVideoModel) ? toNumber(videoMaxSeconds) : null,
          videoBackend: kind === 'video' ? videoBackend : null,
          comfySshHost: comfy ? comfyTarget.trim() : null,
        },
        apiKey: clearKey ? '' : apiKey.trim() ? apiKey.trim() : undefined,
      });
      onSaved(next, provider ? '服务已更新' : '已添加服务');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="模型服务">
      <div className="dialog dialog--wide dialog--provider">
        <header className="dialog__head">
          <div>
            <div className="view__eyebrow">配置中心 · {KIND_TITLE[kind]}</div>
            <h2 className="dialog__title">{provider ? `编辑${KIND_TITLE[kind]}` : `添加${KIND_TITLE[kind]}`}</h2>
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

          {!preset && hasPresets && !customOpen && (
            <div className="presetpick">
              <div className="presetpick__head">
                <strong>从预设添加</strong>
                <span>选完只填 API Key</span>
              </div>
              <div className="presetpick__list">
                {presetsOf(kind).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="presetcard"
                    disabled={busy}
                    onClick={() => applyPreset(item)}
                  >
                    <span className="presetcard__title">
                      {item.label}
                      {presetInUse(item, providers) && (
                        <span className="presetcard__added">已添加</span>
                      )}
                    </span>
                    <span className="presetcard__meta">{item.summary}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {preset && (
            <div className="presetpick presetpick--done">
              <span className="presetpick__main">
                <span className="presetpick__title">{preset.label}</span>
                <span className="presetpick__meta">
                  {preset.baseUrl} · {preset.model}
                </span>
              </span>
              <button
                type="button"
                className="linkbtn"
                disabled={busy}
                onClick={openCustom}
              >
                改用自定义
              </button>
            </div>
          )}

          {hasPresets && !customOpen && !preset && (
            <button type="button" className="linkbtn formrow__toggle" disabled={busy} onClick={openCustom}>
              自定义配置（手动填接口地址与模型名）
            </button>
          )}
          {hasPresets && customOpen && (
            <button type="button" className="linkbtn formrow__toggle" disabled={busy} onClick={closeCustom}>
              收起自定义配置
            </button>
          )}

          {showFields && (
            <div className="formgrid">
              <label className={`formrow${comfy || preset ? ' formrow--wide' : ''}`}>
                <span>名称</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={comfy ? '本机 ComfyUI' : 'DeepSeek 官方'}
                  spellCheck={false}
                />
              </label>

              {!comfy && customOpen && (
                <label className="formrow">
                  <span>模型名称</span>
                  <input
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder="deepseek-chat"
                    spellCheck={false}
                  />
                </label>
              )}
            </div>
          )}

          {!comfy && customOpen && (
            <label className="formrow">
              <span>接口地址</span>
              <input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://api.deepseek.com/v1"
                spellCheck={false}
              />
            </label>
          )}
          {kind === 'video' && customOpen && (
            <>
              <div className="formrow">
                <span>生成方式</span>
                <div className="kindpick">
                  {VIDEO_BACKENDS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`kindpick__item${videoBackend === item.value ? ' kindpick__item--active' : ''}`}
                      disabled={busy}
                      onClick={() => setVideoBackend(item.value)}
                    >
                      <span className="kindpick__label">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <p className="dialog__note">
                {VIDEO_BACKENDS.find((item) => item.value === videoBackend)?.hint}
              </p>
            </>
          )}
          {kind === 'video' && videoBackend === 'comfy' && (
            <>
              <label className="formrow">
                <span>连接方式</span>
                <select aria-label="ComfyUI 连接方式" value={comfyConnection} onChange={(event) => setComfyConnection(event.target.value as ComfyConnectionMode)} disabled={busy}>
                  <option value="http">HTTP 直连（本机 / 局域网）</option>
                  <option value="ssh">SSH 隧道（远程机器）</option>
                </select>
              </label>
              {comfyConnection === 'http' ? (
                <>
                  <label className="formrow">
                    <span>ComfyUI 地址</span>
                    <input aria-label="ComfyUI 地址" value={comfyUrl} onChange={(event) => setComfyUrl(event.target.value)} placeholder="http://127.0.0.1:8188" spellCheck={false} disabled={busy} />
                  </label>
                  <p className="dialog__note">ComfyUI 与 Starmix 在同一台电脑时，填写浏览器能访问的地址即可，无需 SSH 密钥或 API Key。连接另一台电脑时，填写那台电脑可访问的局域网地址。</p>
                </>
              ) : (
                <>
                  <label className="formrow">
                    <span>SSH 地址</span>
                    <input aria-label="ComfyUI SSH 地址" value={comfySshHost} onChange={(event) => setComfySshHost(event.target.value)} placeholder="user@host 或 user@host:端口" spellCheck={false} disabled={busy} />
                  </label>
                  <p className="dialog__note">使用 SSH 密钥连接远程机器，通过隧道访问该机器的 ComfyUI 8188 端口。</p>
                </>
              )}
            </>
          )}
          {/* 已登记的模型按能力表定上限，这一项填了也不生效——只给没档位可依的情况露面 */}
          {kind === 'video' && customOpen && (comfy || !knownVideoModel) && (
            <label className="formrow">
              <span>单次最长秒数</span>
              <input
                value={videoMaxSeconds}
                onChange={(event) => setVideoMaxSeconds(event.target.value)}
                // ComfyUI 没档位可依，留空按 30 秒；线上未登记模型留空按 10 秒
                placeholder={comfy ? '按工作流能跑的长度填，留空 30' : '未登记模型，留空按 10 秒'}
                inputMode="numeric"
              />
            </label>
          )}
          {showFields && (kind !== 'video' || videoBackend === 'api') && (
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
                  placeholder={provider?.hasKey ? `已保存（${provider.keyHint ?? '已配置'}），留空不改` : 'sk-...'}
                  spellCheck={false}
                  disabled={clearKey}
                />
              </label>
              {provider?.hasKey && (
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
            </>
          )}

          {customOpen && (
            <>
              <button type="button" className="linkbtn formrow__toggle" onClick={() => setAdvanced((v) => !v)}>
                {advanced ? '收起高级参数' : '高级参数（温度、最大输出、超时）'}
              </button>

              {advanced && (
                <div className="formgrid formgrid--three">
                  <label className="formrow">
                    <span>温度</span>
                    <input
                      value={temperature}
                      onChange={(event) => setTemperature(event.target.value)}
                      placeholder="0.2"
                      inputMode="decimal"
                    />
                  </label>
                  <label className="formrow">
                    <span>最大输出（tokens）</span>
                    <input
                      value={maxTokens}
                      onChange={(event) => setMaxTokens(event.target.value)}
                      placeholder="留空使用任务默认值"
                      inputMode="numeric"
                    />
                  </label>
                  <label className="formrow">
                    <span>超时（毫秒）</span>
                    <input
                      value={timeoutMs}
                      onChange={(event) => setTimeoutMs(event.target.value)}
                      placeholder="180000"
                      inputMode="numeric"
                    />
                  </label>
                </div>
              )}
            </>
          )}

          {showFields && !comfy && (
            <p className="dialog__note dialog__note--warn">
              密钥以明文保存在本机文件，不会写进数据库，也不会传给界面；任何能读取你用户目录的程序都能拿到它。
            </p>
          )}
        </div>

        <footer className="dialog__foot">
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn--primary" disabled={busy || !showFields} onClick={() => void save()}>
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
