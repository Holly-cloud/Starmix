export interface StarmixMediaPreset {
  id: string;
  name: string;
  model: string;
}

export interface StarmixHost {
  listMediaPresets?: () => Promise<{ image: StarmixMediaPreset[]; video: StarmixMediaPreset[] }>;
}

export function starmixHost(): StarmixHost | undefined {
  return (window as unknown as { starmixCanvas?: StarmixHost }).starmixCanvas;
}

/** 宿主是否在 Starmix 里运行；为 false 时保留上游的模型、插件与原生应用入口。 */
export function hasStarmixHost(): boolean {
  return Boolean(starmixHost());
}
