import type {
  AiCanvasFrameRole,
  AiCanvasMediaPreset,
  AiCanvasMediaPresetList,
  AiCanvasVideoCapability,
  StarmixCanvasApi,
} from '../../contract';
import { starmixCanvasApi } from './access';

export type StarmixFrameRole = AiCanvasFrameRole;
export type StarmixVideoCapability = AiCanvasVideoCapability;
export type StarmixMediaPreset = AiCanvasMediaPreset;
export type StarmixPresetList = AiCanvasMediaPresetList;

export function starmixHost(): StarmixCanvasApi | undefined {
  return starmixCanvasApi();
}

/** 宿主是否在 Starmix 里运行；为 false 时保留上游的模型、插件与原生应用入口。 */
export function hasStarmixHost(): boolean {
  return Boolean(starmixCanvasApi());
}
