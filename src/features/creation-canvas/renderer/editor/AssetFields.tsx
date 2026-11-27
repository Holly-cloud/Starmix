import type { JSX } from 'react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { NODE_KIND_LABEL, textData } from '../model/types';

function Fact({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex items-start justify-between gap-3 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right" title={value}>
        {value}
      </dd>
    </div>
  );
}

/** 素材节点浮层里的只读信息：说明、版本、文件。 */
export function AssetFields({ node }: { node: CreationCanvasNode }): JSX.Element {
  return (
    <div className="space-y-2 px-3 pb-3">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>素材信息</span>
        <span>{NODE_KIND_LABEL[node.kind]}</span>
      </div>
      <dl className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2.5">
        <Fact label="说明" value={node.subtitle} />
        {textData(node, 'versionLabel') && <Fact label="版本" value={textData(node, 'versionLabel')} />}
        {textData(node, 'filePath') && <Fact label="文件" value={textData(node, 'filePath')} />}
      </dl>
      <p className="text-[10.5px] leading-relaxed text-muted-foreground">
        素材来自资产库，设定与版本在这里只读；要改图或换版本请回到资产页。
      </p>
    </div>
  );
}
