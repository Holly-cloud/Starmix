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
  /** 设置里选定的当前视频服务；节点没指定服务时按它算参数 */
  videoProviderId: string | null;
  progress: Record<string, CreationCanvasProgress>;
  busyNodes: Set<string>;
  editNode: (nodeId: string, patch: Record<string, unknown>) => void;
  removeNode: (node: CreationCanvasNode) => void;
  runNode: (node: CreationCanvasNode) => void;
  /** 按 H3 官方结构改写提示词；返回改好的文本（失败返回 null） */
  transformPrompt: (node: CreationCanvasNode) => Promise<string | null>;
  cancelRun: (node: CreationCanvasNode) => void;
  selectRun: (node: CreationCanvasNode, runId: string) => void;
  saveImage: (node: CreationCanvasNode) => void;
  saveVideo: (node: CreationCanvasNode) => void;
  downloadNode: (node: CreationCanvasNode) => void;
  removeEdge: (edgeId: string) => void;
  /** 改素材位（首帧/尾帧/参考图/参考音频） */
  setEdgeSlot: (edgeId: string, slot: CreationCanvasEdge['slot']) => void;
  incomingEdges: (nodeId: string) => CreationCanvasEdge[];
}

const CreationCanvasContext = createContext<CreationCanvasActions | null>(null);

export const CreationCanvasProvider = CreationCanvasContext.Provider;

export function useCreationCanvas(): CreationCanvasActions {
  const value = useContext(CreationCanvasContext);
  if (!value) throw new Error('创作画布上下文缺失');
  return value;
}
