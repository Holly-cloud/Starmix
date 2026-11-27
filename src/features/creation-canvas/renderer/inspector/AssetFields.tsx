import type { JSX } from 'react';
import { Badge } from '@/components/ui/badge';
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

export function AssetFields({ node }: { node: CreationCanvasNode }): JSX.Element {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">素材信息</h3>
        <Badge variant="outline" className="text-[10px]">
          {NODE_KIND_LABEL[node.kind]}
        </Badge>
      </div>
      <dl className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2.5">
        <Fact label="说明" value={node.subtitle} />
        {textData(node, 'versionLabel') && <Fact label="版本" value={textData(node, 'versionLabel')} />}
        {textData(node, 'filePath') && <Fact label="文件" value={textData(node, 'filePath')} />}
      </dl>
    </section>
  );
}
