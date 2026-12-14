import type { Dispatch, JSX, ReactNode, RefObject, SetStateAction } from 'react';
import type { AssetListItem, AssetType } from '../../../platform/contract';
import type { GenerationState } from './generation-state';

export const TYPE_LABEL: Record<AssetType, string> = { character: '角色', prop: '道具', scene: '场景' };
export const TYPE_ORDER: AssetType[] = ['character', 'scene', 'prop'];

export function AssetList({
  children,
  loading,
  assets,
  groupTypes,
  activeType,
  selectedId,
  brokenCovers,
  generation,
  listScrollRef,
  groupEls,
  jumpToGroup,
  select,
  setBrokenCovers,
}: {
  children: ReactNode;
  loading: boolean;
  assets: AssetListItem[];
  groupTypes: AssetType[];
  activeType: AssetType;
  selectedId: string;
  brokenCovers: string[];
  generation: GenerationState;
  listScrollRef: RefObject<HTMLDivElement | null>;
  groupEls: RefObject<Map<AssetType, HTMLElement>>;
  jumpToGroup: (type: AssetType) => void;
  select: (assetId: string) => Promise<void>;
  setBrokenCovers: Dispatch<SetStateAction<string[]>>;
}): JSX.Element {
  return (
    <aside className="assetlist" aria-label="资产分类">
      {groupTypes.length > 1 && (
        <nav className="assetjump" aria-label="资产分类快速跳转">
          {groupTypes.map((type) => (
            <button
              key={type}
              type="button"
              className={`assetjump__btn${activeType === type ? ' assetjump__btn--active' : ''}`}
              aria-current={activeType === type ? 'true' : undefined}
              onClick={() => jumpToGroup(type)}
            >
              {TYPE_LABEL[type]}
            </button>
          ))}
        </nav>
      )}
      <div className="assetlist__scroll" ref={listScrollRef}>
      {loading ? (
        <div className="placeholder">读取中…</div>
      ) : assets.length === 0 ? (
        <div className="assetlist__empty">
          还没有资产。
          <br />
          点右上角「首次提取」，或手工新增。
        </div>
      ) : (
        TYPE_ORDER.map((type) => {
          const group = assets.filter((item) => item.type === type);
          if (group.length === 0) return null;
          return (
            <section
              className="assetgroup"
              key={type}
              ref={(el) => {
                if (el) groupEls.current.set(type, el);
                else groupEls.current.delete(type);
              }}
            >
              <div className="assetgroup__label">
                <span>{TYPE_LABEL[type]}</span>
                <span>{group.length}</span>
              </div>
              <div className="assetgroup__grid">
                {group.map((item) => {
                  // 按地址记住加载失败的封面：重新生成后地址变了，就该再试一次
                  const cover = item.coverUrl && !brokenCovers.includes(item.coverUrl) ? item.coverUrl : null;
                  const itemTask = generation.tasks.find((task) => task.assetId === item.id);
                  const itemActive = itemTask?.status === 'running' || itemTask?.status === 'queued';
                  return (
                  <button
                    key={item.id}
                    type="button"
                    className={`assetitem${item.id === selectedId ? ' assetitem--active' : ''}`}
                    onClick={() => void select(item.id)}
                  >
                    <span className="assetitem__cover">
                      {cover ? (
                        <img
                          src={cover}
                          alt=""
                          loading="lazy"
                          onError={() => setBrokenCovers((prev) => (prev.includes(cover) ? prev : [...prev, cover]))}
                        />
                      ) : (
                        <span className="assetitem__ph">{TYPE_LABEL[type].charAt(0)}</span>
                      )}
                      {itemActive && (
                        <span className="assetbusy" aria-label={itemTask?.status === 'running' ? '正在生成参考图' : '排队等待生成'}>
                          <span className="assetbusy__ring" />
                        </span>
                      )}
                      {item.isGroup && <span className="assetitem__flag">群像</span>}
                      {item.stale && <span className="assetitem__dot" title="剧本已变，资产需要重抽" />}
                    </span>
                    <span className="assetitem__name">{item.name}</span>
                    <span className="assetitem__meta">
                      {itemActive
                        ? itemTask?.status === 'running' ? '生成中…' : '排队中…'
                        : `${item.versionCount} 造型 · ${item.imageCount > 0 ? `${item.imageCount} 张候选图` : '待生图'}`}
                    </span>
                  </button>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
      </div>
      {children}
    </aside>
  );
}
