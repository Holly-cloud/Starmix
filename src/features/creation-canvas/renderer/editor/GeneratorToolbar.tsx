import type { JSX } from 'react';
import { Cpu, Crop, Monitor, Scaling, Timer } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { useCreationCanvas } from '../CreationCanvasContext';
import { nodeData } from '../model/types';
import { OptionPopover, type PopoverOption } from './OptionPopover';
import { ReferenceInputsPopover } from './ReferenceInputsPopover';
import { RunHistoryPopover } from './RunHistoryPopover';
import { SavePopover } from './SavePopover';

const RATIOS: PopoverOption[] = [
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
];

const SIZES: PopoverOption[] = [
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
];

const DURATIONS: PopoverOption[] = [5, 8, 10, 15, 20, 30].map((seconds) => ({
  value: String(seconds),
  label: `${seconds} 秒`,
}));

const RESOLUTIONS: PopoverOption[] = [
  { value: 'default', label: '服务默认' },
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

/**
 * 浮层底部的参数图标栏。
 *
 * 每个参数只留一个图标和当前值，点开才展开选项；参考图、运行历史、保存也在这一排。
 */
export function GeneratorToolbar({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const data = nodeData(node);
  const providerKind = node.kind === 'image' ? 'image' : 'video';
  const providers = actions.providers.filter((provider) => provider.kind === providerKind);
  const providerId = typeof data.providerId === 'string' ? data.providerId : null;
  const provider = providers.find((item) => item.id === providerId) ?? null;
  const providerOptions: PopoverOption[] = [
    { value: 'default', label: '默认服务' },
    ...providers.map((item) => ({ value: item.id, label: `${item.name} · ${item.model}` })),
  ];

  const aspectRatio = typeof data.aspectRatio === 'string' ? data.aspectRatio : '16:9';
  const imageSize = typeof data.imageSize === 'string' ? data.imageSize : '1K';
  const durationSeconds = typeof data.durationSeconds === 'number' ? data.durationSeconds : 5;
  const resolution = typeof data.resolution === 'string' ? data.resolution : 'default';

  return (
    <div className="flex items-center gap-0.5 border-t border-border px-2 py-1.5">
      <OptionPopover
        icon={Crop}
        label="画面比例"
        value={aspectRatio}
        display={aspectRatio}
        options={RATIOS}
        onSelect={(value) => actions.editNode(node.id, { aspectRatio: value })}
      />

      {node.kind === 'image' ? (
        <OptionPopover
          icon={Scaling}
          label="输出尺寸"
          value={imageSize}
          display={imageSize}
          options={SIZES}
          onSelect={(value) => actions.editNode(node.id, { imageSize: value })}
        />
      ) : (
        <>
          <OptionPopover
            icon={Timer}
            label="视频时长"
            value={String(durationSeconds)}
            display={`${durationSeconds} 秒`}
            options={DURATIONS}
            onSelect={(value) => actions.editNode(node.id, { durationSeconds: Number(value) })}
          />
          <OptionPopover
            icon={Monitor}
            label="分辨率"
            value={resolution}
            display={resolution === 'default' ? '服务默认' : resolution}
            options={RESOLUTIONS}
            onSelect={(value) =>
              actions.editNode(node.id, { resolution: value === 'default' ? null : value })
            }
          />
        </>
      )}

      <OptionPopover
        icon={Cpu}
        label="生成服务"
        value={providerId ?? 'default'}
        display={provider ? provider.model || provider.name : '默认服务'}
        options={providerOptions}
        align="center"
        onSelect={(value) =>
          actions.editNode(node.id, { providerId: value === 'default' ? null : value })
        }
      />

      <ReferenceInputsPopover node={node} />
      <RunHistoryPopover node={node} />
      <SavePopover node={node} />
    </div>
  );
}
