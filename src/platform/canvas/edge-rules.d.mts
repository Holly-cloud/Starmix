export type CanvasEdgeSlot = 'first' | 'last' | 'image' | 'audio';

export declare const EDGE_SLOTS: CanvasEdgeSlot[];

export declare function isImageSourceKind(kind: string): boolean;
export declare function isAudioSourceKind(kind: string): boolean;
export declare function defaultSlotOf(sourceKind: string): CanvasEdgeSlot;
export declare function slotOf(
  edge: { slot?: string | null } | null | undefined,
  sourceKind: string,
): CanvasEdgeSlot;
export declare function slotAccepts(sourceKind: string, slot: string): boolean;
export declare function slotForNewEdge(sourceKind: string, edges: Array<{ slot?: string | null }>): CanvasEdgeSlot | null;
export declare function checkNewEdge(
  sourceKind: string,
  targetKind: string,
  edges: Array<{ slot?: string | null }>,
): { ok: true; slot: CanvasEdgeSlot } | { ok: false; reason: string };
export declare function validateEdgeStructure(
  edges: Array<{ id: string; source: string; target: string; slot?: string | null }>,
  kindOf: (nodeId: string) => string | null,
): string | null;
