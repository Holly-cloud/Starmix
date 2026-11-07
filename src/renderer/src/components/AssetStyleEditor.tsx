import type { JSX } from 'react';
import { ASSET_STYLE_PRESETS } from '../../../shared/asset-style.mjs';
import type { AssetStyleProfile, AssetStyleMedium } from '../../../shared/asset-style.mjs';

export function AssetStyleEditor({ value, onChange, disabled }: {
  value: AssetStyleProfile; onChange: (value: AssetStyleProfile) => void; disabled: boolean;
}): JSX.Element {
  return <div className="assetstyle__fields">
    <label className="formrow"><span>统一画风</span>
      <select aria-label="统一画风" disabled={disabled} value={value.medium} onChange={e => onChange({ ...value, medium: e.target.value as AssetStyleMedium })}>
        {ASSET_STYLE_PRESETS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </label>
    <label className="formrow"><span>剧情时代与世界观</span>
      <textarea aria-label="剧情时代与世界观" disabled={disabled} rows={2} maxLength={1200} value={value.world}
        placeholder="依据剧本填写时代、地域与世界规则；尚不明确的内容留空"
        onChange={e => onChange({ ...value, world: e.target.value })} />
    </label>
    <label className="formrow"><span>统一美术细节{value.medium === 'custom' ? '（必填）' : ''}</span>
      <textarea aria-label="统一美术细节" disabled={disabled} rows={2} maxLength={2000} value={value.visual}
        placeholder="例如：克制的低饱和色彩、柔和光影、统一线条与材质处理"
        onChange={e => onChange({ ...value, visual: e.target.value })} />
    </label>
    <label className="formrow"><span>禁用元素</span>
      <textarea aria-label="禁用元素" disabled={disabled} rows={2} maxLength={1200} value={value.avoid}
        placeholder="填写容易偏离剧情的元素，例如与时代不符的服饰、建筑或器物"
        onChange={e => onChange({ ...value, avoid: e.target.value })} />
    </label>
  </div>;
}
