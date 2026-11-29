import type { ProviderKind, ProviderParams } from '../contract';

export interface ProviderPreset {
  id: string;
  label: string;
  kind: ProviderKind;
  /** 卡片上的一行说明，例如「线上 API · 9 图 3 音」 */
  summary: string;
  /** 新服务的默认名称，保存后仍可改 */
  name: string;
  baseUrl: string;
  model: string;
  /** 固定参数；没定的项一律 null，交给能力表或默认值 */
  params: ProviderParams;
}

export declare const PROVIDER_PRESETS: ProviderPreset[];

export declare function presetsOf(kind: ProviderKind): ProviderPreset[];

export declare function presetById(id: string | null | undefined): ProviderPreset | null;

export declare function presetOfProvider(provider: {
  baseUrl: string;
  model: string;
}): ProviderPreset | null;

export declare function presetInUse(
  preset: ProviderPreset,
  providers: Array<{ baseUrl: string; model: string }>,
): boolean;
