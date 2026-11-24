import { createContext, useContext } from 'react';
import type {
  AssetVersionOption,
  CreationCanvasAssetOption,
  CreationCanvasDocument,
  CreationCanvasEdge,
  CreationCanvasNode,
  CreationCanvasProgress,
  CreationCanvasSegmentOption,
  ProviderView,
} from '../../../platform/contract';

export interface CreationCanvasActions {
  document: CreationCanvasDocument;
  assets: CreationCanvasAssetOption[];
  versions: AssetVersionOption[];
  segments: CreationCanvasSegmentOption[];
  providers: ProviderView[];
  progress: Record<string, CreationCanvasProgress>;
  busyNodes: Set<string>;
  runningCount: number;
  editNode: (nodeId: string, patch: Record<string, unknown>) => void;
  removeNode: (node: CreationCanvasNode) => void;
  runNode: (node: CreationCanvasNode) => void;
  cancelRun: (node: CreationCanvasNode) => void;
  selectRun: (node: CreationCanvasNode, runId: string) => void;
  saveImage: (node: CreationCanvasNode) => void;
  saveVideo: (node: CreationCanvasNode) => void;
  removeEdge: (edgeId: string) => void;
  onOpenAssets: () => void;
  incomingEdges: (nodeId: string) => CreationCanvasEdge[];
}

const CreationCanvasContext = createContext<CreationCanvasActions | null>(null);

export const CreationCanvasProvider = CreationCanvasContext.Provider;

export function useCreationCanvas(): CreationCanvasActions {
  const value = useContext(CreationCanvasContext);
  if (!value) throw new Error('创作画布上下文缺失');
  return value;
}
