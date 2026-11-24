import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { useCreationCanvas } from '../CreationCanvasContext';
import { NODE_KIND_LABEL, textData } from '../model/types';

export function AssetFields({ node }: { node: CreationCanvasNode }): JSX.Element {
  const { onOpenAssets } = useCreationCanvas();
  return (
    <section className="creation-inspector__section">
      <div className="creation-inspector__section-title">素材信息</div>
      <dl className="creation-inspector__facts">
        <div>
          <dt>类型</dt>
          <dd>{NODE_KIND_LABEL[node.kind]}</dd>
        </div>
        <div>
          <dt>说明</dt>
          <dd>{node.subtitle}</dd>
        </div>
        {textData(node, 'versionLabel') && (
          <div>
            <dt>版本</dt>
            <dd>{textData(node, 'versionLabel')}</dd>
          </div>
        )}
        {textData(node, 'filePath') && (
          <div>
            <dt>文件</dt>
            <dd title={textData(node, 'filePath')}>{textData(node, 'filePath')}</dd>
          </div>
        )}
      </dl>
      <button type="button" className="btn btn--small" onClick={onOpenAssets}>
        打开资产库
      </button>
    </section>
  );
}
