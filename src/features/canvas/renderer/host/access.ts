import type { StarmixCanvasApi } from '../../contract';

/** 画布窗口访问 Starmix 宿主的唯一入口；其余桥只经这里取能力。 */
export function starmixCanvasApi(): StarmixCanvasApi | undefined {
  return (window as unknown as { starmixCanvas?: StarmixCanvasApi }).starmixCanvas;
}
