export type CanvasEdgeSlot = 'first' | 'last' | 'image' | 'audio';

export declare const EDGE_SLOTS: CanvasEdgeSlot[];

export declare function defaultSlotOf(sourceKind: string): CanvasEdgeSlot;
