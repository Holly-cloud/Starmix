export interface SeedPosition {
  x: number;
  y: number;
}

export declare const SEED_LAYOUT: {
  assetColumns: number;
  assetColumnStep: number;
  assetRowStep: number;
  videoX: number;
  videoStep: number;
  videoPerColumn: number;
  videoColumnStep: number;
};

export declare function assetGridPosition(index: number): SeedPosition;

export declare function segmentPosition(seq: number): SeedPosition;
