// 分镜铺入画布时的初始坐标：资产网格在左，段按 seq 分列向右排。
// 段按 seq 定位而不是按注入顺序，分镜重排后重开画布也不会错位；
// 段数多时每列只放 8 段，否则 17 段排成一列会让画布长到看不清。
// 资产按首次被需要的顺序排网格，新资产自然落在旧资产之后。

export const SEED_LAYOUT = {
  assetColumns: 3,
  assetColumnStep: 300,
  assetRowStep: 260,
  videoX: 1020,
  videoStep: 420,
  videoPerColumn: 8,
  videoColumnStep: 440,
};

/** @param {number} index 资产在清单里的序号（从 0 起） */
export function assetGridPosition(index) {
  const i = Math.max(0, Math.floor(Number(index) || 0));
  const { assetColumns, assetColumnStep, assetRowStep } = SEED_LAYOUT;
  return { x: (i % assetColumns) * assetColumnStep, y: Math.floor(i / assetColumns) * assetRowStep };
}

/** @param {number} seq 段序号（从 1 起） */
export function segmentPosition(seq) {
  const n = Math.max(0, Math.floor(Number(seq) || 0)) || 1;
  const { videoX, videoStep, videoPerColumn, videoColumnStep } = SEED_LAYOUT;
  const index = n - 1;
  return {
    x: videoX + Math.floor(index / videoPerColumn) * videoColumnStep,
    y: (index % videoPerColumn) * videoStep,
  };
}
