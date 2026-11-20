/**
 * 资产节点组件
 * 显示资产名称、类型、版本标签
 */

import type { NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import './AssetNode.css';

export interface AssetNodeData extends Record<string, unknown> {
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

export function AssetNode({ data }: NodeProps) {
  const typedData = data as AssetNodeData;

  return (
    <div className="asset-node">
      <Handle type="target" position={Position.Left} />

      <div className="asset-node__icon">
        {ASSET_TYPE_ICON[typedData.type]}
      </div>

      <div className="asset-node__content">
        <div className="asset-node__name">{typedData.name}</div>
        <div className="asset-node__meta">
          <span className="asset-node__type">{ASSET_TYPE_LABEL[typedData.type]}</span>
          <span>·</span>
          <span className="asset-node__version">{typedData.versionLabel}</span>
        </div>
      </div>
    </div>
  );
}
