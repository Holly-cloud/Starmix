import type { Dispatch, JSX, ReactNode, SetStateAction } from 'react';
import { History, PanelRightClose, PenLine, ScanFace, Tags, Type } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AssetDetail, AssetImageView, AssetType, AssetVersionView } from '../../../platform/contract';
import type { AssetImageMode, ProjectAssetStyle } from '../contract';
import { TYPE_LABEL, TYPE_ORDER } from './AssetList';

export type DetailPanel = 'text' | 'note' | 'alias' | 'brief' | 'source';

const DETAIL_PANELS: { id: DetailPanel; label: string; short: string; icon: LucideIcon }[] = [
  { id: 'text', label: '造型与文字', short: '造型', icon: Type },
  { id: 'note', label: '用户补充设定', short: '补充', icon: PenLine },
  { id: 'alias', label: '别名', short: '别名', icon: Tags },
  { id: 'brief', label: '参考图形象描述', short: '参考图', icon: ScanFace },
  { id: 'source', label: '来源与状态', short: '来源', icon: History },
];

function formatTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AssetDetailPanel({
  textPanel,
  briefPanel,
  detailOpen,
  creating,
  newType,
  newIsGroup,
  newName,
  newDesc,
  detail,
  nameDraft,
  version,
  versionId,
  stageImage,
  images,
  broken,
  showAllCandidates,
  sceneImageMode,
  characterImageMode,
  openPanel,
  dirty,
  styleDirty,
  styleState,
  assetBusy,
  pageBusy,
  selectedGenerating,
  settingNoteDraft,
  aliasDraft,
  setCreating,
  setDetailOpen,
  setNewType,
  setNewIsGroup,
  setNewName,
  setNewDesc,
  setNameDraft,
  setVersionId,
  setLightbox,
  setBroken,
  setShowAllCandidates,
  setSceneImageMode,
  setCharacterImageMode,
  setOpenPanel,
  setSettingNoteDraft,
  setAliasDraft,
  createAsset,
  rename,
  removeAsset,
  closeDetail,
  addVersion,
  promoteImage,
  generateImage,
  togglePanel,
  saveSettingNote,
  removeAlias,
  addAlias,
}: {
  textPanel: ReactNode;
  briefPanel: ReactNode;
  detailOpen: boolean;
  creating: boolean;
  newType: AssetType;
  newIsGroup: boolean;
  newName: string;
  newDesc: string;
  detail: AssetDetail | null;
  nameDraft: string;
  version: AssetVersionView | null;
  versionId: string;
  stageImage: AssetImageView | null;
  images: AssetImageView[];
  broken: string[];
  showAllCandidates: boolean;
  sceneImageMode: 'sheet' | 'four-view';
  characterImageMode: AssetImageMode;
  openPanel: DetailPanel | null;
  dirty: boolean;
  styleDirty: boolean;
  styleState: ProjectAssetStyle | null;
  assetBusy: boolean;
  pageBusy: boolean;
  selectedGenerating: boolean;
  settingNoteDraft: string;
  aliasDraft: string;
  setCreating: (creating: boolean) => void;
  setDetailOpen: (open: boolean) => void;
  setNewType: (type: AssetType) => void;
  setNewIsGroup: (isGroup: boolean) => void;
  setNewName: (name: string) => void;
  setNewDesc: (desc: string) => void;
  setNameDraft: (name: string) => void;
  setVersionId: (versionId: string) => void;
  setLightbox: (index: number) => void;
  setBroken: Dispatch<SetStateAction<string[]>>;
  setShowAllCandidates: Dispatch<SetStateAction<boolean>>;
  setSceneImageMode: (mode: 'sheet' | 'four-view') => void;
  setCharacterImageMode: (mode: AssetImageMode) => void;
  setOpenPanel: (panel: DetailPanel) => void;
  setSettingNoteDraft: (note: string) => void;
  setAliasDraft: (alias: string) => void;
  createAsset: () => Promise<void>;
  rename: () => Promise<void>;
  removeAsset: () => Promise<void>;
  closeDetail: () => void;
  addVersion: () => Promise<void>;
  promoteImage: (imageId: string) => Promise<void>;
  generateImage: () => void;
  togglePanel: (panel: DetailPanel) => void;
  saveSettingNote: () => Promise<void>;
  removeAlias: (alias: string) => Promise<void>;
  addAlias: () => Promise<void>;
}): JSX.Element {
  return (
    <section className={`assetdetail${detailOpen ? '' : ' assetdetail--closed'}`} aria-hidden={!detailOpen}>
      {creating ? (
        <div className="createform">
          <h3 className="createform__title">新增资产</h3>
          <label className="formrow formrow--inline">
            <span>类型</span>
            <select value={newType} onChange={(event) => {
              const next = event.target.value as AssetType;
              setNewType(next);
              if (next !== 'character') setNewIsGroup(false);
            }}>
              {TYPE_ORDER.map((type) => (
                <option key={type} value={type}>
                  {TYPE_LABEL[type]}
                </option>
              ))}
            </select>
          </label>
          <label className="checkline">
            <input type="checkbox" aria-label="群像角色" checked={newIsGroup} disabled={newType !== 'character'} onChange={(event) => setNewIsGroup(event.target.checked)} />
            群像角色（同一类角色的群体资产）
          </label>
          <label className="formrow">
            <span>名称</span>
            <input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="林深" />
          </label>
          <label className="formrow">
            <span>描述</span>
            <textarea
              rows={5}
              value={newDesc}
              onChange={(event) => setNewDesc(event.target.value)}
              placeholder="只写画面上看得见的：年龄、服装、随身物件。"
            />
          </label>
          <div className="createform__foot">
            <button type="button" className="btn" onClick={() => {
              setCreating(false);
              if (!detail) setDetailOpen(false);
            }}>
              取消
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={pageBusy || !newName.trim() || !newDesc.trim()}
              onClick={() => void createAsset()}
            >
              创建
            </button>
          </div>
        </div>
      ) : !detail ? (
        <div className="placeholder">从左侧选一个资产</div>
      ) : (
        <>
          <div className="assethead">
            <input
              className="assetname"
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              onBlur={() => void rename()}
              spellCheck={false}
            />
            <span className="tag">{TYPE_LABEL[detail.type]}</span>
            {detail.isGroup && <span className="badge badge--group">群像角色</span>}
            {detail.isLocked && <span className="badge badge--done">形象已锁定</span>}
            {detail.stale && <span className="badge badge--stale">剧本已变</span>}
            <button type="button" className="btn btn--ghost assethead__del" onClick={() => void removeAsset()}>
              删除资产
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--small assethead__collapse"
              title="收起详情，让资产铺满"
              onClick={closeDetail}
            >
              <PanelRightClose aria-hidden="true" />
              收起详情
            </button>
          </div>

          <div className="detail__body">
            <div className="detail__main">
              <div className="versionbar">
                {detail.versions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`vchip${item.id === versionId ? ' vchip--active' : ''}`}
                    onClick={() => setVersionId(item.id)}
                  >
                    {item.label}
                    {item.isLocked && <span className="vchip__lock">锁</span>}
                  </button>
                ))}
                <button type="button" className="vchip vchip--add" onClick={() => void addVersion()}>
                  + 新造型
                </button>
              </div>

              <div className="assetstagewrap">
              <div className={`assetstage${selectedGenerating ? ' glow' : ''}`}>
                <div className="glow__halo" aria-hidden="true" />
                <div className="glow__bloom" aria-hidden="true"><span className="glow__spin" /></div>
                <div className="glow__ring" aria-hidden="true"><span className="glow__spin" /></div>
                <div className="assetstage__surface">
                {stageImage ? (
                  broken.includes(stageImage.id) ? (
                    <div className="assetstage__missing">
                      <span>文件缺失</span>
                      <small>{stageImage.filePath}</small>
                    </div>
                  ) : (
                    <img
                      className="assetstage__img thumb__img"
                      src={stageImage.url}
                      alt={detail.name}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        void promoteImage(stageImage.id);
                      }}
                      onClick={() => {
                        const index = images.findIndex((item) => item.id === stageImage.id);
                        if (index >= 0) setLightbox(index);
                      }}
                      onError={() => setBroken((prev) => (prev.includes(stageImage.id) ? prev : [...prev, stageImage.id]))}
                    />
                  )
                ) : (
                  <div className="assetstage__empty">
                    <strong>{showAllCandidates ? '还没有参考图' : '当前造型还没有参考图'}</strong>
                    <span>确认造型文字与全局风格后，生成第一张定妆图。</span>
                    <button
                      type="button"
                      className="btn btn--primary btn--small"
                      disabled={assetBusy || dirty || styleDirty || !styleState?.configured}
                      onClick={() => void generateImage()}
                    >
                      {selectedGenerating ? '生成中…' : '✦ 生成第一张'}
                    </button>
                  </div>
                )}
                {selectedGenerating && stageImage && (
                  <span className="assetbusy assetbusy--stage" aria-label="正在生成参考图">
                    <span className="assetbusy__ring" />
                  </span>
                )}
                </div>
              </div>
              </div>

              <div className="assetrailbar">
                <span className="muted">
                  {images.length} 张 · {showAllCandidates ? '全部造型' : `当前造型 ${version?.label ?? ''}`}
                </span>
                <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowAllCandidates((value) => !value)}>
                  {showAllCandidates ? '只看当前造型' : '查看全部候选图'}
                </button>
                {detail.type === 'scene' && (
                  <div className="assetimage__mode" role="group" aria-label="场景生图模式">
                    <button type="button" className={sceneImageMode === 'sheet' ? 'assetimage__mode-active' : ''} aria-pressed={sceneImageMode === 'sheet'} onClick={() => setSceneImageMode('sheet')}>单图 16:9</button>
                    <button type="button" className={sceneImageMode === 'four-view' ? 'assetimage__mode-active' : ''} aria-pressed={sceneImageMode === 'four-view'} onClick={() => setSceneImageMode('four-view')}>四视图 16:9</button>
                  </div>
                )}
                {detail.type === 'character' && (
                  <div className="assetimage__mode" role="group" aria-label="角色生图模式">
                    <button type="button" className={characterImageMode === 'sheet' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'sheet'} onClick={() => setCharacterImageMode('sheet')}>设定板 16:9</button>
                    <button type="button" className={characterImageMode === 'portrait' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'portrait'} onClick={() => setCharacterImageMode('portrait')}>单人像 3:4</button>
                    <button type="button" className={characterImageMode === 'group' ? 'assetimage__mode-active' : ''} aria-pressed={characterImageMode === 'group'} onClick={() => setCharacterImageMode('group')}>群像 16:9</button>
                  </div>
                )}
              </div>
            </div>

            <aside className={`detail__side${openPanel ? '' : ' detail__side--rail'}`}>
              {openPanel === null ? (
                <nav className="detailrail" aria-label="资产详情">
                  {DETAIL_PANELS.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      className="detailrail__btn"
                      aria-label={label}
                      title={label}
                      aria-expanded={false}
                      onClick={() => setOpenPanel(id)}
                    >
                      <Icon aria-hidden="true" />
                      {id === 'text' && dirty && <span className="detailrail__dot" />}
                    </button>
                  ))}
                </nav>
              ) : (
                <div className="detailpanel">
                  <div className="detailtabs" role="tablist" aria-label="资产详情">
                    {DETAIL_PANELS.map(({ id, label, short, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={openPanel === id}
                        className={`detailtab${openPanel === id ? ' detailtab--active' : ''}`}
                        title={label}
                        onClick={() => togglePanel(id)}
                      >
                        <Icon aria-hidden="true" />
                        <span>{short}</span>
                        {id === 'text' && dirty && <span className="detailtab__dot" />}
                      </button>
                    ))}
                  </div>
                  <div className="detailpanel__body">
              {textPanel}

              <section className={`assetpanel${openPanel === 'note' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                <div className="assetpanel__head">
                  <span className="assetpanel__title">用户补充设定</span>
                  <span className="assetpanel__meta">{detail.settingNote ? '已填写' : '空'}</span>
                </div>
                <div className="assetpanel__body">
                  <label className="formrow assetnote">
                    <span>它究竟是什么</span>
                    <textarea
                      rows={3}
                      aria-label="用户补充设定"
                      value={settingNoteDraft}
                      onChange={(event) => setSettingNoteDraft(event.target.value)}
                      onBlur={() => void saveSettingNote()}
                      placeholder="例如「身上缠的是铁链，不是蛇」"
                    />
                  </label>
                </div>
              </section>

              <section className={`assetpanel${openPanel === 'alias' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                <div className="assetpanel__head">
                  <span className="assetpanel__title">别名</span>
                  <span className="assetpanel__meta">{detail.aliases.length ? `${detail.aliases.length} 个` : '空'}</span>
                </div>
                <div className="assetpanel__body">
                  <div className="aliaslist">
                    {detail.aliases.length === 0 && (
                      <span className="muted">还没有别名。拆镜检查层命中后会按需补充。</span>
                    )}
                    {detail.aliases.map((alias) => (
                      <span className="aliaschip" key={alias}>
                        {alias}
                        <button
                          type="button"
                          aria-label={`删除别名 ${alias}`}
                          title="删除这个别名"
                          disabled={assetBusy}
                          onClick={() => void removeAlias(alias)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <label className="formrow">
                    <span>新增别名</span>
                    <input
                      value={aliasDraft}
                      maxLength={30}
                      aria-label="新增别名"
                      placeholder="同一事物的另一个叫法"
                      onChange={(event) => setAliasDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void addAlias();
                        }
                      }}
                    />
                  </label>
                  <div className="formrow formrow--act assetedit__act">
                    <span className="muted">别名只用于按名字绑定资产，不改造型，也不会让旧视频标黄。</span>
                    <button type="button" className="btn btn--small" disabled={assetBusy || !aliasDraft.trim()} onClick={() => void addAlias()}>
                      添加
                    </button>
                  </div>
                </div>
              </section>

              {briefPanel}

              <section className={`assetpanel${openPanel === 'source' ? '' : ' assetpanel--hidden'}`} role="tabpanel">
                <div className="assetpanel__head">
                  <span className="assetpanel__title">来源与状态</span>
                  <span className="assetpanel__meta">{detail.promptVersion ? '剧本抽取' : '手工创建'}</span>
                </div>
                <div className="assetpanel__body">
                  <div className="provenance">
                    {detail.sourceQuote && <blockquote>“{detail.sourceQuote}”</blockquote>}
                    <div className="muted">
                      {detail.promptVersion ? `抽取自 ${detail.promptVersion}` : '手工创建'} · 更新于{' '}
                      {formatTime(detail.updatedAt)}
                    </div>
                  </div>
                  {version && version.staleImages > 0 && (
                    <p className="warnline">{version.staleImages} 张图的文字或风格需要复核，复用前请查看大图确认。</p>
                  )}
                  <p className="assetpanel__hint">点大图可查看原图；全局风格在页面顶部统一维护。</p>
                </div>
              </section>
                  </div>
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </section>
  );
}
