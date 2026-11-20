/**
 * 资产节点组件
 * 显示资产名称、类型、版本标签
 */

import type { NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';

export interface AssetNodeData {
  assetId: string;
  versionId: string;
  type: 'character' | 'scene' | 'prop';
  name: string;
  versionLabel: string;
}

const ASSET_TYPE_LABEL: Record<string, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
};

const ASSET_TYPE_ICON: Record<string, string> = {
  character: '👤',
  scene: '🎬',
  prop: '📦',
};

export function AssetNode({ data }: NodeProps<AssetNodeData>) {
  return (
    <div className="asset-node">
      <Handle type="target" position={Position.Left} />

      <div className="asset-node__icon">
        {ASSET_TYPE_ICON[data.type]}
      </div>

      <div className="asset-node__content">
        <div className="asset-node__name">{data.name}</div>
        <div className="asset-node__meta">
          <span className="asset-node__type">{ASSET_TYPE_LABEL[data.type]}</span>
          <span>·</span>
          <span className="asset-node__version">{data.versionLabel}</span>
        </div>
      </div>
    </div>
  );
}
