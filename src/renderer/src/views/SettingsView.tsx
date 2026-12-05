import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type {
  BindingView,
  ConfigView,
  LlmTask,
  ProviderKind,
  ProviderTestResult,
  ProviderView,
  AppInfo,
  BackupExportResult,
  BackupPickResult,
  RevealTarget,
  UpdateCacheInfo,
} from '../../../platform/contract';
import { BACKUP_RESTORE_WORD } from '../../../platform/contract';
import { ProviderPresetDialog } from '../components/ProviderPresetDialog';
import { ProviderEditDialog } from '../components/ProviderEditDialog';
import { presetOfProvider, presetsOf } from '../../../platform/config/provider-presets.mjs';
import { LocalModelPane } from './LocalModelPane';
import { UpdatePane } from './UpdatePane';
import { messageOf } from '../lib/errors';
import { useCapsuleMorph } from '../components/useCapsuleMorph';
import { comfyConnectionMode } from '../../../platform/comfy/comfy-connection';

/** 设置首页 + 子页：用途绑定已经并进「模型服务」，不再是独立标签 */
type Page = 'home' | 'providers' | 'local' | 'video-workflow' | 'general' | 'about';

const PAGE_LABEL: Record<Page, string> = {
  home: '设置',
  providers: '模型服务',
  local: '本地模型',
  'video-workflow': '视频工作流',
  general: '通用',
  about: '关于',
};

/** 模型服务按类型分开摆，每种一组；组内空着也给一行提示，不留大片空白 */
const KIND_GROUPS: Array<{ kind: ProviderKind; title: string; empty: string }> = [
  { kind: 'llm', title: '语言模型', empty: '还没有语言模型' },
  { kind: 'image', title: '图像模型', empty: '图像模型暂无可用预设，暂不能添加' },
  { kind: 'video', title: '视频模型', empty: '还没有视频模型' },
];

/** 首页入口卡；meta 里只放数量与版本，不放解释句 */
const HOME_CARDS: Array<{ page: Exclude<Page, 'home'>; title: string }> = [
  { page: 'providers', title: '模型服务' },
  { page: 'local', title: '本地模型' },
  { page: 'video-workflow', title: '视频工作流' },
  { page: 'general', title: '通用' },
  { page: 'about', title: '关于' },
];

const KIND_LABEL: Record<ProviderView['kind'], string> = { llm: 'LLM', image: '图像', video: '视频' };

const isComfyProvider = (provider: ProviderView): boolean =>
  provider.kind === 'video' && provider.params.videoBackend === 'comfy';

interface BindingDraft {
  providerId: string;
  model: string;
  temperature: string;
}

function buildDrafts(config: ConfigView): Record<string, BindingDraft> {
  const drafts: Record<string, BindingDraft> = {};
  for (const binding of config.bindings) {
    drafts[binding.task] = {
      providerId: binding.providerId ?? '',
      model: binding.overrideModel ?? '',
      temperature: binding.overrideTemperature === null ? '' : String(binding.overrideTemperature),
    };
  }
  return drafts;
}

/**
 * 测试连接：按钮形变成单行结果胶囊（成功 ok / 失败 danger），
 * 结果停留 2.8s 后收拢，不再把结果塞进行内把整行顶开。
 */
function ProviderTestButton({ providerId, disabled }: { providerId: string; disabled: boolean }): JSX.Element {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const capsule = useCapsuleMorph({ openRef: wrapRef, triggerRef: buttonRef, panelRef });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ProviderTestResult | null>(null);

  useEffect(() => {
    if (!result || busy) return undefined;
    const timer = window.setTimeout(() => capsule.closePanel(), 2800);
    return () => window.clearTimeout(timer);
    // 只按结果与忙碌变化起表；胶囊对象每次渲染都会变，不放进依赖
  }, [result, busy]);

  const run = async (): Promise<void> => {
    setResult(null);
    setBusy(true);
    capsule.openPanel();
    try {
      setResult(await window.starmix.testProvider(providerId));
    } catch (cause) {
      setResult({ ok: false, latencyMs: null, message: messageOf(cause), detail: null });
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="ptest" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn--small"
        disabled={disabled || busy}
        onClick={() => void run()}
      >
        {busy ? '测试中…' : '测试连接'}
      </button>
      {capsule.open && (
        <div
          ref={panelRef}
          className={`ptestcap ptestcap--${capsule.phase}`}
          style={capsule.geometry ? {
            left: capsule.geometry.left,
            top: capsule.geometry.top,
            right: 'auto',
            bottom: 'auto',
            width: capsule.geometry.width,
            height: capsule.geometry.height,
            borderRadius: capsule.geometry.radius,
          } : undefined}
        >
          <div className="ptestcap__morph">
            {result ? (
              <div className={`testresult ${result.ok ? 'testresult--ok' : 'testresult--bad'}`}>
                <span>{result.message}</span>
                {result.detail && <small>{result.detail}</small>}
              </div>
            ) : (
              <span className="ptestcap__pending">正在测试连接…</span>
            )}
          </div>
        </div>
      )}
    </span>
  );
}

export function SettingsView({ onBack }: { onBack: () => void }): JSX.Element {
  const [config, setConfig] = useState<ConfigView | null>(null);
  const [tab, setTab] = useState<Page>('home');
  /** 添加服务时预选的类型：从哪个分组点的「添加」，弹窗就落在那一种；null = 没开 */
  const [addingKind, setAddingKind] = useState<ProviderKind | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [editing, setEditing] = useState<ProviderView | null>(null);

  const openAdd = (kind: ProviderKind): void => {
    // 没有预设的类型不给入口；按钮已置灰，这里再挡一次
    if (presetsOf(kind).length === 0) return;
    setAddingKind(kind);
  };
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** 重置本机数据：确认词要与主进程 core/reset.ts 的 RESET_WORD 一致 */
  const RESET_WORD = '重置';
  const [resetOpen, setResetOpen] = useState(false);
  const [resetWord, setResetWord] = useState('');
  const [resetting, setResetting] = useState(false);

  /** 备份导出 / 导入：导入会覆盖本机全部数据，必须和重置一样手输确认词 */
  const [backupBusy, setBackupBusy] = useState<'export' | 'pick' | 'import' | null>(null);
  const [lastExport, setLastExport] = useState<BackupExportResult | null>(null);
  const [restore, setRestore] = useState<BackupPickResult | null>(null);
  const [restoreWord, setRestoreWord] = useState('');

  const [drafts, setDrafts] = useState<Record<string, BindingDraft>>({});
  const [savingBinding, setSavingBinding] = useState<string | null>(null);
  /** 加速步数的输入框草稿：失焦或回车才提交，不然每敲一个数字都写盘 */
  const [stepsDraft, setStepsDraft] = useState('');

  const [cache, setCache] = useState<UpdateCacheInfo | null>(null);

  const fail = useCallback((cause: unknown) => {
    setError(messageOf(cause));
  }, []);

  const refresh = useCallback(async () => {
    const next = await window.starmix.getConfig();
    setConfig(next);
    setDrafts(buildDrafts(next));
  }, []);

  useEffect(() => {
    void refresh().catch(fail);
  }, [refresh, fail]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const videoProviders = config?.providers.filter((provider) => provider.kind === 'video') ?? [];

  const pickVideoProvider = async (providerId: string | null): Promise<void> => {
    setError(null);
    try {
      const next = await window.starmix.setVideoProvider(providerId);
      setConfig(next);
      setDrafts(buildDrafts(next));
      setToast(providerId ? '视频服务已切换' : '已取消选择');
    } catch (cause) {
      fail(cause);
    }
  };

  const removeProvider = async (providerId: string): Promise<void> => {
    if (confirmDelete !== providerId) {
      setConfirmDelete(providerId);
      return;
    }
    try {
      const next = await window.starmix.deleteProvider(providerId);
      setConfig(next);
      setDrafts(buildDrafts(next));
      setConfirmDelete(null);
      setToast('服务已删除');
    } catch (cause) {
      fail(cause);
      setConfirmDelete(null);
    }
  };

  const saveBinding = async (task: LlmTask): Promise<void> => {
    const draft = drafts[task];
    if (!draft) return;
    setSavingBinding(task);
    setError(null);
    try {
      const next = await window.starmix.setBinding({
        task,
        providerId: draft.providerId || null,
        model: draft.model.trim() || null,
        temperature: draft.temperature.trim() === '' ? null : Number(draft.temperature),
      });
      setConfig(next);
      setDrafts(buildDrafts(next));
      setToast('用途绑定已保存');
    } catch (cause) {
      fail(cause);
    } finally {
      setSavingBinding(null);
    }
  };

  const reveal = (target: RevealTarget): void => {
    void window.starmix.revealPath(target).catch(fail);
  };

  // 首页卡片要显示数量与版本，进页面时拉一次；失败就留空，不该因为统计挡住设置页
  useEffect(() => {
    let cancelled = false;
    void window.starmix
      .getAppInfo()
      .then((app) => {
        if (cancelled) return;
        setInfo(app);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  /** 首页卡片右上的数字：只放数量与版本，不放解释 */
  const cardMeta = (page: Exclude<Page, 'home'>): string => {
    if (page === 'providers') return `${config?.providers.length ?? 0} 个服务`;
    if (page === 'local') {
      return `${config?.providers.filter(isComfyProvider).length ?? 0} 个本地服务`;
    }
    if (page === 'video-workflow') {
      if (!config) return '';
      return config.comfy.turboMode ? `加速开 · ${config.comfy.turboSteps} 步` : '加速关';
    }
    if (page === 'about') return info ? `v${info.appVersion}` : '';
    return '';
  };

  // 通用页才显示缓存大小：每次进来重新算，别拿旧数字骗人
  useEffect(() => {
    if (tab !== 'general') return;
    void window.starmix.updateCache().then(setCache).catch(fail);
  }, [tab, fail]);

  // 本地模型可能在别处被改过，进页面时重读一次
  useEffect(() => {
    if (tab !== 'local') return;
    void refresh().catch(fail);
  }, [tab, refresh, fail]);

  // 配置里的步数变了（保存回来，或别处改过），输入框跟着走
  const storedSteps = config?.comfy.turboSteps;
  useEffect(() => {
    if (storedSteps !== undefined) setStepsDraft(String(storedSteps));
  }, [storedSteps]);

  const doReset = async (): Promise<void> => {
    if (resetting) return;
    setResetting(true);
    setError(null);
    try {
      await window.starmix.resetAppData(resetWord.trim());
      setToast('已清空，正在重启…');
      // 主进程会在 200ms 后重启应用，这里不恢复按钮状态，避免用户以为还能再点
    } catch (cause) {
      setError(messageOf(cause));
      setResetting(false);
    }
  };

  const doExportBackup = async (): Promise<void> => {
    if (backupBusy) return;
    setBackupBusy('export');
    setError(null);
    try {
      const result = await window.starmix.exportBackup();
      if (result) {
        setLastExport(result);
        setToast('备份已导出');
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBackupBusy(null);
    }
  };

  const pickBackup = async (): Promise<void> => {
    if (backupBusy) return;
    setBackupBusy('pick');
    setError(null);
    try {
      const picked = await window.starmix.pickBackup();
      if (picked) {
        setRestore(picked);
        setRestoreWord('');
      }
    } catch (cause) {
      fail(cause);
    } finally {
      setBackupBusy(null);
    }
  };

  const doImportBackup = async (): Promise<void> => {
    if (!restore || backupBusy) return;
    setBackupBusy('import');
    setError(null);
    try {
      await window.starmix.importBackup(restore.filePath, restoreWord.trim());
      setToast('已恢复，正在重启…');
      // 主进程恢复完会重启应用，这里不恢复按钮状态
    } catch (cause) {
      setError(messageOf(cause));
      setBackupBusy(null);
    }
  };

  const clearCache = async (): Promise<void> => {
    try {
      setCache(await window.starmix.updateCacheClear());
      setToast('更新缓存已清空');
      window.setTimeout(() => setToast(null), 3000);
    } catch (cause) {
      fail(cause);
    }
  };

  /** 加速设置：两项一起交，避免只改一项时另一项被默认值悄悄盖掉 */
  const saveComfy = async (next: { turboMode: boolean; turboSteps: number }): Promise<void> => {
    setError(null);
    try {
      setConfig(await window.starmix.saveComfySettings(next));
      setToast('已保存');
    } catch (cause) {
      fail(cause);
    }
  };

  /** 步数在失焦或回车时提交；非法输入直接回退到已存的值 */
  const commitSteps = (): void => {
    if (!config) return;
    const value = Number(stepsDraft.trim());
    if (!Number.isFinite(value)) {
      setStepsDraft(String(config.comfy.turboSteps));
      return;
    }
    const next = Math.min(80, Math.max(1, Math.round(value)));
    setStepsDraft(String(next));
    if (next === config.comfy.turboSteps) return;
    void saveComfy({ turboMode: config.comfy.turboMode, turboSteps: next });
  };

  const bindingDirty = (binding: BindingView): boolean => {
    const draft = drafts[binding.task];
    if (!draft) return false;
    return (
      draft.providerId !== (binding.providerId ?? '') ||
      draft.model !== (binding.overrideModel ?? '') ||
      draft.temperature !== (binding.overrideTemperature === null ? '' : String(binding.overrideTemperature))
    );
  };

  return (
    <div className="view view--fill">
      <header className="view__head">
        <div className="view__title">
          <div className="view__eyebrow">设置</div>
          <h2>{tab === 'home' ? '配置中心' : PAGE_LABEL[tab]}</h2>
        </div>
        <div className="view__actions">
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            ← 返回
          </button>
        </div>
      </header>

      {tab !== 'home' && (
        <button type="button" className="settings__crumb" onClick={() => setTab('home')}>
          ← 设置
        </button>
      )}

      {error && (
        <div className="alert">
          <strong>操作失败</strong>
          <span>{error}</span>
        </div>
      )}

      {!config ? (
        <div className="placeholder">读取配置…</div>
      ) : (
        <div className="settings__body">
          {config.warnings.length > 0 && (
            <div className="alert alert--warn">
              <strong>配置提示</strong>
              <span>{config.warnings.join(' ')}</span>
            </div>
          )}

          {tab === 'home' && (
            <section className="settings__home">
              {HOME_CARDS.map((card) => (
                <button key={card.page} type="button" className="homecard" onClick={() => setTab(card.page)}>
                  <span className="homecard__title">{card.title}</span>
                  <span className="homecard__meta">{cardMeta(card.page)}</span>
                </button>
              ))}
            </section>
          )}

          {tab === 'providers' && (
            <section className="settings__pane">
              {KIND_GROUPS.map((group) => {
                const list = config.providers.filter((provider) => provider.kind === group.kind);
                return (
                  <div className="providergroup" key={group.kind}>
                    <div className="providergroup__head">
                      <div className="providergroup__title">
                        <span>{group.title}</span>
                        <span className="providergroup__count">{list.length}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn--small btn--ghost"
                        disabled={presetsOf(group.kind).length === 0}
                        title={presetsOf(group.kind).length === 0 ? `${group.title}暂无可用预设` : undefined}
                        onClick={() => openAdd(group.kind)}
                      >
                        + 添加
                      </button>
                    </div>

                    {group.kind === 'video' && videoProviders.length > 0 && (
                      <label className="formrow formrow--compact">
                        <span>当前视频服务</span>
                        <select value={config.videoProviderId ?? ''} onChange={(event) => void pickVideoProvider(event.target.value || null)}>
                          {videoProviders.map((provider) => (
                            <option key={provider.id} value={provider.id}>
                              {provider.name}
                              {provider.params.videoBackend === 'comfy' ? '（ComfyUI）' : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {list.length === 0 ? (
                      <div className="providergroup__empty">{group.empty}</div>
                    ) : (
                      <div className="providers">
                        {list.map((provider) => {
                          const isComfy = isComfyProvider(provider);
                          // 命中预设就标预设名；存量手填服务没有来源，统一标「手动配置」
                          const source = presetOfProvider(provider)?.label ?? (isComfy ? '本地 ComfyUI' : '手动配置');
                          return (
                            <article
                        className={`provider${config.videoProviderId === provider.id ? ' provider--active' : ''}`}
                        key={provider.id}
                      >
                        <div className="provider__head">
                          <span className={`kind kind--${provider.kind}`}>{KIND_LABEL[provider.kind]}</span>
                          <span className="provider__name">{provider.name}</span>
                          <span className="tag tag--muted">{source}</span>
                          <span className="provider__key">
                            {isComfy
                              ? comfyConnectionMode(provider.params.comfySshHost) === 'http'
                                ? 'HTTP 直连'
                                : 'SSH 隧道'
                              : provider.hasKey
                                ? `密钥 ${provider.keyHint}`
                                : '未配密钥'}
                          </span>
                        </div>

                        <div className="provider__meta">
                          {/* ComfyUI 的地址在 comfySshHost 里，没有接口地址可显示 */}
                          <code>{isComfy ? (provider.params.comfySshHost ?? '') : provider.baseUrl}</code>
                          {!isComfy && <span className="provider__model">{provider.model}</span>}
                        </div>

                        <div className="provider__actions">
                          <ProviderTestButton providerId={provider.id} disabled={provider.kind === 'image'} />
                          <button
                            type="button"
                            className="btn btn--small"
                            title={isComfy ? '到「本地模型」页修改连接' : undefined}
                            onClick={() => {
                              if (isComfy) {
                                setTab('local');
                                return;
                              }
                              setEditing(provider);
                            }}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className={`btn btn--small${confirmDelete === provider.id ? ' btn--danger' : ' btn--ghost'}`}
                            onClick={() => void removeProvider(provider.id)}
                          >
                            {confirmDelete === provider.id ? '确认删除' : '删除'}
                          </button>
                          {confirmDelete === provider.id && (
                            <button type="button" className="btn btn--small" onClick={() => setConfirmDelete(null)}>
                              取消
                            </button>
                          )}
                        </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="settings__section">
                <div className="settings__sectionhead">
                  <h4>用途绑定</h4>
                </div>
              <div className="bindings">
                {config.bindings.map((binding) => {
                  const draft = drafts[binding.task] ?? { providerId: '', model: '', temperature: '' };
                  const dirty = bindingDirty(binding);
                  return (
                    <article className="bindingrow" key={binding.task}>
                      <div className="bindingrow__name">
                        <span>{binding.label}</span>
                        <span className={`tag${binding.implemented ? '' : ' tag--muted'}`}>
                          {binding.implemented ? '已接入' : '待接入'}
                        </span>
                      </div>

                      <div className="bindingrow__fields">
                        <label className="formrow formrow--compact">
                          <span>服务</span>
                          <select
                            value={draft.providerId}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [binding.task]: { ...draft, providerId: event.target.value },
                              }))
                            }
                          >
                            <option value="">跟随默认（{config.providers.find((p) => p.id === config.defaultProviderId)?.name ?? '未设置'}）</option>
                            {config.providers
                              .filter((provider) => provider.kind === 'llm')
                              .map((provider) => (
                                <option key={provider.id} value={provider.id}>
                                  {provider.name} · {provider.model}
                                </option>
                              ))}
                          </select>
                        </label>

                        <label className="formrow formrow--compact">
                          <span>覆盖模型</span>
                          <input
                            value={draft.model}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [binding.task]: { ...draft, model: event.target.value },
                              }))
                            }
                            placeholder="留空用服务默认"
                            spellCheck={false}
                          />
                        </label>

                        <label className="formrow formrow--compact formrow--tiny">
                          <span>温度</span>
                          <input
                            value={draft.temperature}
                            onChange={(event) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [binding.task]: { ...draft, temperature: event.target.value },
                              }))
                            }
                            placeholder="默认"
                            inputMode="decimal"
                          />
                        </label>

                        <button
                          type="button"
                          className="btn btn--small btn--primary"
                          disabled={!dirty || savingBinding === binding.task}
                          onClick={() => void saveBinding(binding.task)}
                        >
                          {savingBinding === binding.task ? '保存中…' : '保存'}
                        </button>
                      </div>

                      <p className="bindingrow__effective">
                        生效：{binding.providerName ?? '未指定'} · {binding.model ?? '—'}
                        {binding.temperature !== null ? ` · 温度 ${binding.temperature}` : ''}
                      </p>
                    </article>
                  );
                })}
              </div>

              {config.providers.filter((provider) => provider.kind === 'llm').length === 0 && (
                <p className="warnline">还没有 LLM 服务，先去「模型服务」添加一个。</p>
              )}

              </div>
            </section>
          )}

          {tab === 'local' && (
            <LocalModelPane
              config={config}
              onChanged={(next, message) => {
                setConfig(next);
                setDrafts(buildDrafts(next));
                setToast(message);
              }}
              onError={fail}
            />
          )}

          {tab === 'video-workflow' && (
            <section className="settings__pane">
              <label className="formrow formrow--compact">
                <span>加速模式</span>
                <select
                  value={config.comfy.turboMode ? 'on' : 'off'}
                  aria-label="加速模式"
                  onChange={(event) =>
                    void saveComfy({
                      turboMode: event.target.value === 'on',
                      turboSteps: config.comfy.turboSteps,
                    })
                  }
                >
                  <option value="off">关</option>
                  <option value="on">开</option>
                </select>
              </label>

              <label className="formrow formrow--compact formrow--tiny">
                <span>加速步数</span>
                <input
                  value={stepsDraft}
                  aria-label="加速步数"
                  disabled={!config.comfy.turboMode}
                  inputMode="numeric"
                  onChange={(event) => setStepsDraft(event.target.value)}
                  onBlur={commitSteps}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }}
                />
              </label>
            </section>
          )}

          {tab === 'about' && (
            <section className="settings__pane">
              <div className="aboutbox">
                <div className="aboutbox__name">织星 Starmix</div>
                <div className="aboutbox__meta">版本 {info?.appVersion ?? '读取中…'}</div>
              </div>

              <UpdatePane showVersion={false} />
            </section>
          )}

          {tab === 'general' && (
            <section className="settings__pane">
              <div className="paths">
                <div className="pathrow">
                  <span className="pathrow__label">配置文件</span>
                  <code className="pathrow__value">{config.configPath}</code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('config')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">密钥文件</span>
                  <code className="pathrow__value">{config.secretsPath}</code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('config')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">技能覆盖目录</span>
                  <code className="pathrow__value">{config.skillsPath}</code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('skills')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">个人数据目录</span>
                  <span className="pathrow__value pathrow__value--muted">数据库、素材与配置都在这里</span>
                  <button type="button" className="btn btn--small" onClick={() => reveal('data')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">媒体目录</span>
                  <span className="pathrow__value pathrow__value--muted">参考图与生成的视频</span>
                  <button type="button" className="btn btn--small" onClick={() => reveal('media')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">程序目录</span>
                  <span className="pathrow__value pathrow__value--muted">卸载程序也在这里</span>
                  <button type="button" className="btn btn--small" onClick={() => reveal('app')}>
                    打开目录
                  </button>
                </div>
                <div className="pathrow">
                  <span className="pathrow__label">更新缓存</span>
                  <code className="pathrow__value">
                    {cache ? (cache.bytes === 0 ? '空的' : formatBytes(cache.bytes)) : '读取中…'}
                  </code>
                  <button type="button" className="btn btn--small" onClick={() => reveal('cache')}>
                    打开目录
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={!cache || cache.bytes === 0}
                    onClick={() => void clearCache()}
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="notice">
                <h4>密钥存储：明文文件</h4>
                <p>
                  这是你选的方式：密钥写在 <code>secrets.json</code>，位于当前用户目录，靠系统账户权限保护；
                  不进数据库，也不传给界面。在 macOS / Linux 上会以 0600 写入，Windows 下这层不等于加密——
                  任何能读取你用户目录的程序都能拿到它。要换成系统加密存储，只需替换这一层，服务与绑定不受影响。
                </p>
              </div>

              <div className="notice">
                <h4>备份与恢复</h4>
                <p>
                  把项目与素材、模型服务与密钥、技能覆盖打包成一个 <code>.starmix</code> 文件。
                  密钥是明文，备份文件请自己保管好；导入会抹除并替换本机现有全部数据，完成后自动重启。
                </p>
                <div className="backup-actions">
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={backupBusy !== null}
                    onClick={() => void doExportBackup()}
                  >
                    {backupBusy === 'export' ? '正在导出…' : '导出备份'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={backupBusy !== null}
                    onClick={() => void pickBackup()}
                  >
                    {backupBusy === 'pick' ? '读取中…' : '导入备份…'}
                  </button>
                </div>
                {lastExport && (
                  <p className="backup-last">
                    上次导出：{new Date(lastExport.summary.createdAt).toLocaleString()} ·{' '}
                    {formatBytes(lastExport.summary.fileSize)} · {lastExport.filePath}
                  </p>
                )}
              </div>

              <div className="notice notice--danger">
                <h4>重置本机数据</h4>
                <p>
                  清空全部项目与分镜、素材与生成的视频、模型服务与密钥、技能覆盖和更新缓存。
                  清完自动重启，状态与首次安装一致。<strong>无法撤销。</strong>
                </p>
                <button
                  type="button"
                  className="btn btn--danger btn--small"
                  onClick={() => {
                    setResetWord('');
                    setError(null);
                    setResetOpen(true);
                  }}
                >
                  重置本机数据
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {addingKind && (
        <ProviderPresetDialog
          kind={addingKind}
          providers={config?.providers ?? []}
          onClose={() => setAddingKind(null)}
          onSaved={(next, message) => {
            setConfig(next);
            setDrafts(buildDrafts(next));
            setAddingKind(null);
            setToast(message);
          }}
        />
      )}

      {editing && (
        <ProviderEditDialog
          provider={editing}
          onClose={() => setEditing(null)}
          onSaved={(next, message) => {
            setConfig(next);
            setDrafts(buildDrafts(next));
            setEditing(null);
            setToast(message);
          }}
        />
      )}

      {resetOpen && (
        <div className="overlay" role="presentation">
          <section className="dialog dialog--reset" role="dialog" aria-modal="true" aria-label="重置本机数据">
            <div className="dialog__head">
              <h3 className="dialog__title">重置本机数据</h3>
            </div>
            <div className="dialog__body">
              <p className="dialog__note">
                将删除：项目与分镜、素材与生成的视频、模型服务与密钥、技能覆盖、更新缓存。
                删完应用会自动重启，回到刚装好的状态，<strong>无法撤销</strong>。
              </p>
              <label className="formrow">
                <span>输入「{RESET_WORD}」确认</span>
                <input
                  value={resetWord}
                  onChange={(event) => setResetWord(event.target.value)}
                  placeholder={RESET_WORD}
                  autoFocus
                  spellCheck={false}
                />
              </label>
              {error && (
                <div className="alert">
                  <strong>重置失败</strong>
                  <span>{error}</span>
                </div>
              )}
            </div>
            <div className="dialog__foot">
              <button type="button" className="btn" disabled={resetting} onClick={() => setResetOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={resetWord.trim() !== RESET_WORD || resetting}
                onClick={() => void doReset()}
              >
                {resetting ? '正在清空…' : '清空并重启'}
              </button>
            </div>
          </section>
        </div>
      )}

      {restore && (
        <div className="overlay" role="presentation">
          <section className="dialog dialog--reset" role="dialog" aria-modal="true" aria-label="导入备份">
            <div className="dialog__head">
              <h3 className="dialog__title">导入备份</h3>
            </div>
            <div className="dialog__body">
              <p className="dialog__note">
                将用这份备份<strong>抹除并替换</strong>本机全部数据：项目与素材、模型服务与密钥、技能覆盖、
                完成后应用会自动重启，<strong>无法撤销</strong>。
              </p>
              <dl className="backup-summary">
                <div>
                  <dt>备份时间</dt>
                  <dd>{new Date(restore.summary.createdAt).toLocaleString()}</dd>
                </div>
                <div>
                  <dt>应用版本</dt>
                  <dd>{restore.summary.appVersion}</dd>
                </div>
                <div>
                  <dt>项目数据</dt>
                  <dd>
                    {restore.summary.stats.projects} 个项目 · {restore.summary.stats.episodes} 集 ·{' '}
                    {restore.summary.stats.assets} 个资产 · {restore.summary.stats.mediaFiles} 个素材（
                    {formatBytes(restore.summary.stats.mediaBytes)}）
                  </dd>
                </div>
                <div>
                  <dt>模型服务</dt>
                  <dd>
                    {restore.summary.stats.providers} 个
                    {restore.summary.contents.secrets ? '（含明文 API 密钥）' : '（不含密钥）'}
                  </dd>
                </div>
                <div>
                  <dt>技能覆盖</dt>
                  <dd>
                    {restore.summary.stats.skills} 个技能覆盖
                  </dd>
                </div>
                <div>
                  <dt>备份文件</dt>
                  <dd>
                    {formatBytes(restore.summary.fileSize)} · {restore.filePath}
                  </dd>
                </div>
              </dl>
              <label className="formrow">
                <span>输入「{BACKUP_RESTORE_WORD}」确认</span>
                <input
                  value={restoreWord}
                  onChange={(event) => setRestoreWord(event.target.value)}
                  placeholder={BACKUP_RESTORE_WORD}
                  autoFocus
                  spellCheck={false}
                />
              </label>
              {error && (
                <div className="alert">
                  <strong>导入失败</strong>
                  <span>{error}</span>
                </div>
              )}
            </div>
            <div className="dialog__foot">
              <button
                type="button"
                className="btn"
                disabled={backupBusy === 'import'}
                onClick={() => {
                  setRestore(null);
                  setError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={restoreWord.trim() !== BACKUP_RESTORE_WORD || backupBusy === 'import'}
                onClick={() => void doImportBackup()}
              >
                {backupBusy === 'import' ? '正在恢复…' : '抹除本机数据并导入'}
              </button>
            </div>
          </section>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/** 缓存大小：只给一位小数，超过 1GB 就别再精确到 KB 了 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
