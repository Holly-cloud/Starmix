import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import type { AssetStyleMedium, AssetStyleProfile } from '../../contract';
import { ASSET_STYLE_PRESETS } from '../main/style-core.mjs';

export type AssetStyleField = 'medium' | 'world' | 'visual' | 'avoid';

const FIELDS: Array<{ field: AssetStyleField; label: string; aria: string }> = [
  { field: 'medium', label: '画风', aria: '编辑统一画风' },
  { field: 'world', label: '时代', aria: '编辑剧情时代与世界观' },
  { field: 'visual', label: '我希望', aria: '编辑我希望的美术细节' },
  { field: 'avoid', label: '我不希望', aria: '编辑我不希望出现的内容' },
];

const TEXT_FIELDS = {
  world: {
    label: '剧情时代与世界观',
    max: 1200,
  },
  visual: {
    label: '我希望',
    max: 2000,
  },
  avoid: {
    label: '我不希望',
    max: 1200,
  },
} as const;

function mediumLabel(medium: AssetStyleMedium): string {
  return ASSET_STYLE_PRESETS.find((item) => item.id === medium)?.label ?? '待确定';
}

/** 资产页顶部的全局风格四胶囊；关闭面板时由外层决定是否落库 */
export function AssetStylePills({
  draft,
  active,
  dirty,
  saving,
  error,
  onChange,
  onOpen,
  onClose,
  onReload,
}: {
  draft: AssetStyleProfile;
  active: AssetStyleField | null;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  onChange: (next: AssetStyleProfile) => void;
  onOpen: (field: AssetStyleField) => void;
  onClose: () => void;
  onReload: () => void;
}): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null);
  const pillRefs = useRef<Partial<Record<AssetStyleField, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (!active) return undefined;

    const onPointer = (event: PointerEvent): void => {
      if (!wrapRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
      pillRefs.current[active]?.focus();
    };

    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [active, onClose]);

  const valueOf = (field: AssetStyleField): string => {
    if (field === 'medium') return mediumLabel(draft.medium);
    const text = field === 'visual' ? draft.visual : field === 'world' ? draft.world : draft.avoid;
    if (text.trim()) return text.trim();
    if (field === 'visual' && draft.medium === 'custom') return '必填';
    return '未填写';
  };

  const warnOf = (field: AssetStyleField): boolean => {
    if (field === 'medium') return draft.medium === 'unset';
    return field === 'visual' && draft.medium === 'custom' && !draft.visual.trim();
  };

  const setText = (field: 'world' | 'visual' | 'avoid', value: string): void => {
    const next = { ...draft };
    next[field] = value;
    onChange(next);
  };

  return (
    <div className="stylepills" ref={wrapRef} role="group" aria-label="项目全局风格，角色 / 道具 / 场景共用">
      {FIELDS.map(({ field, label, aria }, index) => {
        const value = valueOf(field);
        const warn = warnOf(field);
        return (
          <div className="stylepillitem" key={field}>
            <button
              ref={(node) => {
                pillRefs.current[field] = node;
              }}
              type="button"
              className="stylepill"
              data-field={field}
              aria-label={aria}
              aria-haspopup="dialog"
              aria-expanded={active === field}
              title={value}
              onClick={() => {
                if (active === field) onClose();
                else onOpen(field);
              }}
            >
              <span className="stylepill__label">{label}</span>
              <span className={`stylepill__value${warn ? ' stylepill__value--warn' : value === '未填写' || value === '必填' ? ' stylepill__value--muted' : ''}`}>
                {value}
              </span>
              <span className="stylepill__chev" aria-hidden="true">▾</span>
            </button>

            {active === field && (
              <div
                className={`stylepop${index >= 2 ? ' stylepop--right' : ''}`}
                role="dialog"
                aria-label={aria}
              >
                {field === 'medium' ? (
                  <label className="stylepop__field">
                    <span>统一画风</span>
                    <select
                      aria-label="统一画风"
                      autoFocus
                      disabled={saving}
                      value={draft.medium}
                      onChange={(event) => onChange({ ...draft, medium: event.target.value as AssetStyleMedium })}
                    >
                      {ASSET_STYLE_PRESETS.map((item) => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="stylepop__field">
                    <span>
                      {TEXT_FIELDS[field].label}
                      {field === 'visual' && draft.medium === 'custom' ? '（必填）' : ''}
                    </span>
                    <textarea
                      aria-label={TEXT_FIELDS[field].label}
                      autoFocus
                      rows={4}
                      maxLength={TEXT_FIELDS[field].max}
                      disabled={saving}
                      value={draft[field]}
                      onChange={(event) => setText(field, event.target.value)}
                    />
                  </label>
                )}

                {error && (
                  <div className="stylepop__error">
                    <span>{error}</span>
                    <button type="button" className="btn btn--small" onClick={onReload}>
                      重新载入
                    </button>
                  </div>
                )}

                <div className="stylepop__foot">
                  {saving ? (
                    '保存中…'
                  ) : (
                    <>
                      {dirty && <span className="stylepop__dot" aria-hidden="true" />}
                      {dirty ? '未保存 · 关闭即保存' : '关闭即保存'}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
