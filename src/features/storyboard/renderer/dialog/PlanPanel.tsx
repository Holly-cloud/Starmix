import type { Dispatch, JSX, SetStateAction } from 'react';
import type {
  ConfigView,
  SplitEngineId,
  SplitExtensionOption,
  SplitExtensionSelection,
  SplitLlmSelection,
  SplitPreparation,
  SplitSnapshotView,
} from '../../../../platform/contract';
import type { DialogueMode, PerformanceMode } from '../../main/plan/modes.mjs';
import {
  DIALOGUE_LABEL,
  DIALOGUE_MODES,
  PERFORMANCE_CAPTION,
  PERFORMANCE_LABEL,
  PERFORMANCE_MODES,
} from '../../main/plan/modes.mjs';
import { expectedShots, SHOT_LINE_BUDGET } from '../../main/generate/split.mjs';
import { duration } from './ReviewList';

const ASPECTS: Array<{ value: string; label: string }> = [
  { value: '16:9', label: '横屏 16:9' },
  { value: '9:16', label: '竖屏 9:16' },
  { value: '1:1', label: '方形 1:1' },
];

export function PlanPanel({
  engine,
  preparation,
  loading,
  allowedTargets,
  target,
  setTarget,
  busy,
  videoCapability,
  aspect,
  changeAspect,
  aspectSaving,
  inheritPrevious,
  setInheritPrevious,
  performance,
  setPerformance,
  dialogue,
  setDialogue,
  canCombat,
  combat,
  setCombat,
  extensionOpen,
  setExtensionOpen,
  extensionCount,
  extensions,
  setExtensions,
  extensionOptions,
  extensionQuery,
  setExtensionQuery,
  genreOptions,
  moduleGroups,
  toggleModule,
  extraPrompt,
  setExtraPrompt,
  count,
  setCount,
  snapshot,
  config,
  providerId,
  setProviderId,
  setModelName,
  setError,
  model,
  onOpenSettings,
}: {
  engine: SplitEngineId;
  preparation: SplitPreparation | null;
  loading: boolean;
  allowedTargets: number[];
  target: number;
  setTarget: (target: number) => void;
  busy: boolean;
  videoCapability: { providerName: string; maxSeconds: number } | null;
  aspect: string;
  changeAspect: (value: string) => Promise<void>;
  aspectSaving: boolean;
  inheritPrevious: boolean;
  setInheritPrevious: (inherit: boolean) => void;
  performance: PerformanceMode;
  setPerformance: (mode: PerformanceMode) => void;
  dialogue: DialogueMode;
  setDialogue: (mode: DialogueMode) => void;
  canCombat: boolean;
  combat: boolean;
  setCombat: (combat: boolean) => void;
  extensionOpen: boolean;
  setExtensionOpen: Dispatch<SetStateAction<boolean>>;
  extensionCount: number;
  extensions: SplitExtensionSelection;
  setExtensions: Dispatch<SetStateAction<SplitExtensionSelection>>;
  extensionOptions: SplitExtensionOption[];
  extensionQuery: string;
  setExtensionQuery: (query: string) => void;
  genreOptions: SplitExtensionOption[];
  moduleGroups: Map<string, SplitExtensionOption[]>;
  toggleModule: (id: string) => void;
  extraPrompt: string;
  setExtraPrompt: (prompt: string) => void;
  count: number | null;
  setCount: Dispatch<SetStateAction<number | null>>;
  snapshot: SplitSnapshotView | null;
  config: ConfigView | null;
  providerId: string;
  setProviderId: (providerId: string) => void;
  setModelName: (modelName: string | null) => void;
  setError: (error: string | null) => void;
  model: { ready: boolean; label: string; name: string; selection: SplitLlmSelection | null };
  onOpenSettings: () => void;
}): JSX.Element {
  return (
    <>
      <div className="splitplan">
        <div className="splitplan__row">
          <span className="splitplan__label">引擎</span>
          <span className="splitplan__value splitplan__value--row">
            <span className="splitplan__model">{engine === 'novel' ? '小说引擎' : '剧本引擎'}</span>
            <span className="splitplan__count">
              {engine === 'novel'
                ? '直接读小说原文拆分镜；不需要先转剧本。'
                : '先转剧本稿，再按剧本拆镜。'}
            </span>
          </span>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">素材</span>
          <span className="splitplan__value splitplan__value--row">
            {loading || !preparation ? (
              '计算中…'
            ) : preparation.source === 'novel' ? (
              <>
                <span className="splitplan__model">小说原文</span>
                <span className="splitplan__count">
                  {`${preparation.sourceStats.chapters ?? 0} 章 · 对白 ${preparation.sourceStats.dialogueChars} 字（${Math.round(preparation.sourceStats.dialogueRatio * 100)}%）· 叙述 ${preparation.sourceStats.narrationChars} 字`}
                </span>
              </>
            ) : (
              <>
                <span className="splitplan__model">剧本稿</span>
                <span className="splitplan__count">
                  {`${preparation.sourceStats.scenes ?? 0} 场 · 台词 ${preparation.sourceStats.dialogueChars} 字（${Math.round(preparation.sourceStats.dialogueRatio * 100)}%）· 动作 ${preparation.sourceStats.actionChars ?? 0} 字`}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">段长</span>
          <div className="splitplan__value splitplan__value--row">
            <div className="segdur">
              {allowedTargets.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`segdur__item${target === value ? ' segdur__item--active' : ''}`}
                  disabled={busy || Boolean(videoCapability && value > videoCapability.maxSeconds)}
                  title={videoCapability && value > videoCapability.maxSeconds ? `「${videoCapability.providerName}」单次最长 ${videoCapability.maxSeconds} 秒` : undefined}
                  onClick={() => {
                    setTarget(value);
                    setCount(null);
                  }}
                >
                  {value} 秒
                </button>
              ))}
            </div>
            <span className="splitplan__count">
              {preparation ? `每段 ${expectedShots(target)} 镜` : '—'}
              {videoCapability ? ` · 当前视频服务最长 ${videoCapability.maxSeconds} 秒` : ''}
            </span>
          </div>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">画幅</span>
          <div className="splitplan__value splitplan__value--row">
            <div className="segdur">
              {ASPECTS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`segdur__item${aspect === option.value ? ' segdur__item--active' : ''}`}
                  disabled={busy || aspectSaving}
                  onClick={() => void changeAspect(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <span className="splitplan__count">写回本集，拆镜提示词与出片都按它</span>
          </div>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">前文承接</span>
          <label className="splitplan__value"><input type="checkbox" aria-label="引用前集已核验地点与时间" checked={inheritPrevious} onChange={event => setInheritPrevious(event.target.checked)} />在本集开头延续时，引用前集已核验的地点与时间。</label>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">表演</span>
          <div className="splitplan__value splitplan__value--row">
            <div className="segdur">
              {PERFORMANCE_MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`segdur__item${performance === value ? ' segdur__item--active' : ''}`}
                  onClick={() => setPerformance(value)}
                >
                  {PERFORMANCE_LABEL[value]}
                </button>
              ))}
            </div>
            <span className="splitplan__count">{PERFORMANCE_CAPTION[performance]}</span>
          </div>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">台词</span>
          <div className="splitplan__value splitplan__value--row">
            <div className="segdur">
              {DIALOGUE_MODES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`segdur__item${dialogue === value ? ' segdur__item--active' : ''}`}
                  onClick={() => setDialogue(value)}
                >
                  {DIALOGUE_LABEL[value]}
                </button>
              ))}
            </div>
            <span className="splitplan__count">
              {preparation?.sourceStats ? `超 ${SHOT_LINE_BUDGET} 字 ${preparation.sourceStats.longLines} 句` : '—'}
            </span>
          </div>
        </div>

        {engine === 'classic' && (
          <div className="splitplan__row">
            <span className="splitplan__label">武戏</span>
            <div className="splitplan__value splitplan__value--row">
              <div className="segdur">
                <button
                  type="button"
                  className={`segdur__item${combat ? '' : ' segdur__item--active'}`}
                  onClick={() => setCombat(false)}
                >
                  关
                </button>
                <button
                  type="button"
                  className={`segdur__item${combat ? ' segdur__item--active' : ''}`}
                  disabled={!canCombat}
                  onClick={() => setCombat(true)}
                >
                  开
                </button>
              </div>
              {!canCombat && <span className="splitplan__count">当前技能不带武戏规则</span>}
            </div>
          </div>
        )}

        {engine === 'novel' && (
          <>
            <div className="splitplan__row">
              <span className="splitplan__label">拓展</span>
              <div className="splitplan__value splitplan__value--row">
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => setExtensionOpen((value) => !value)}
                >
                  {extensionOpen ? '收起' : '选择'}（{extensionCount}）
                </button>
                <span className="splitplan__count">默认全关；只加载选中的题材与表现模块，本次所有段共用。</span>
                {extensionCount > 0 && (
                  <button
                    type="button"
                    className="btn btn--small btn--ghost"
                    onClick={() => setExtensions({ genre: null, modules: [] })}
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
            {extensionOpen && (
              <div className="splitplan__extpanel">
                <input
                  className="splitplan__extsearch"
                  value={extensionQuery}
                  onChange={(event) => setExtensionQuery(event.target.value)}
                  placeholder="搜索题材或表现模块"
                  spellCheck={false}
                />
                {extensionOptions.length === 0 && <p className="splitplan__count">当前技能没有专项资料。</p>}
                {genreOptions.length > 0 && (
                  <div className="splitplan__extgroup">
                    <div className="splitplan__exttitle">题材（单选）</div>
                    <label className="splitplan__extitem">
                      <input
                        type="radio"
                        name="split-genre"
                        checked={extensions.genre === null}
                        onChange={() => setExtensions((prev) => ({ ...prev, genre: null }))}
                      />
                      不指定
                    </label>
                    {genreOptions.map((item) => (
                      <label key={item.id} className="splitplan__extitem" title={item.hint}>
                        <input
                          type="radio"
                          name="split-genre"
                          checked={extensions.genre === item.id}
                          onChange={() => setExtensions((prev) => ({ ...prev, genre: item.id }))}
                        />
                        {item.label}
                        <span className="splitplan__count">{item.hint}</span>
                      </label>
                    ))}
                  </div>
                )}
                {[...moduleGroups.entries()].map(([group, items]) => (
                  <div key={group} className="splitplan__extgroup">
                    <div className="splitplan__exttitle">{group}</div>
                    {items.map((item) => (
                      <label key={item.id} className="splitplan__extitem" title={item.hint}>
                        <input
                          type="checkbox"
                          checked={extensions.modules.includes(item.id)}
                          onChange={() => toggleModule(item.id)}
                        />
                        {item.label}
                        <span className="splitplan__count">{item.hint}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <div className="splitplan__row splitplan__row--top">
          <span className="splitplan__label">系统提示词</span>
          <div className="splitplan__value">
            <textarea
              className="splitplan__custom"
              rows={2}
              maxLength={2000}
              placeholder="例如：所有镜头都用固定机位，不要推拉"
              value={extraPrompt}
              onChange={(event) => setExtraPrompt(event.target.value)}
            />
          </div>
        </div>

        <div className="splitplan__row">
          <span className="splitplan__label">期望段数</span>
          <div className="splitplan__value splitplan__value--row">
            <button
              type="button"
              className="btn btn--small btn--ghost"
              disabled={!preparation || count === null || count <= 1}
              onClick={() => {
                if (!preparation) return;
                setCount(value => Math.max(1, (value ?? 1) - 1));
              }}
            >
              −
            </button>
            <span className="splitplan__num">{preparation ? count ?? '自动' : '—'}</span>
            <button
              type="button"
              className="btn btn--small btn--ghost"
              disabled={!preparation || (count !== null && count >= 80)}
              onClick={() => {
                if (!preparation) return;
                setCount(value => Math.min(80, value === null ? 1 : value + 1));
              }}
            >
              ＋
            </button>
            <span className="splitplan__count">
              {preparation ? snapshot?.grouping ? `剧情分析后：${snapshot.blocks.length} 段 · 成片 ${duration(snapshot.blocks.length * target * 1000)}` : '分析剧情后，按连续场景与完整事件确定分段' : '—'}
            </span>
            {preparation && count !== null && (
              <button type="button" className="btn btn--small btn--ghost" onClick={() => setCount(null)}>
                按剧情自动分段
              </button>
            )}
          </div>
        </div>

        <p className="splitplan__count">生成后可逐段打开镜头核对，再选择另存一套或覆盖已有分镜。</p>

        <div className="splitplan__row splitplan__row--top">
          <label className="splitplan__label" htmlFor="split-provider">模型</label>
          <div className="splitplan__value splitplan__models">
            <div className="splitplan__model-fields">
              <select id="split-provider" aria-label="拆镜模型服务" value={providerId} disabled={busy || !config} onChange={(event) => { setProviderId(event.target.value); setModelName(null); setError(null); }}>
                <option value="">跟随设置</option>
                {config?.providers.filter((provider) => provider.kind === 'llm').map((provider) => (
                  <option key={provider.id} value={provider.id} disabled={!provider.hasKey}>
                    {provider.name} · {provider.model}{provider.hasKey ? '' : '（缺 API Key）'}
                  </option>
                ))}
              </select>
              <input id="split-model" aria-label="拆镜模型名称" value={model.name} disabled={busy || !model.selection} maxLength={120} spellCheck={false} placeholder="模型名称" onChange={(event) => { setModelName(event.target.value); setError(null); }} />
            </div>
            <div className="splitplan__value--row">
              <span className={model.ready ? 'splitplan__count' : 'splitplan__model splitplan__model--bad'}>{model.label}</span>
              <button type="button" className="btn btn--small btn--ghost" onClick={onOpenSettings} disabled={busy}>管理模型</button>
            </div>
            <span className="splitplan__count">本次分析与生成使用此模型。切换后需重新分析剧情。</span>
          </div>
        </div>
      </div>

    </>
  );
}
