import { useEffect, useState } from 'react';
import { useAppStore } from '../src/store/useAppStore';
import type { BaseNodeData } from '../src/types';
import { starmixHost, type StarmixMediaPreset } from './host';

/**
 * 节点底部的服务选择器。
 * 上游 ModelSelector 读的是它自己的模型目录；在 Starmix 里只列已添加的图片/视频服务，
 * 选中后写入节点 providerId，生成桥按这个 id 取预设。
 */
export default function StarmixPresetSelect({ nodeId, kind }: { nodeId: string; kind: 'image' | 'video' }) {
  const [presets, setPresets] = useState<StarmixMediaPreset[]>([]);
  const [error, setError] = useState('');
  const selected = useAppStore((state) => {
    const data = state.nodes.find((node) => node.id === nodeId)?.data as
      | (BaseNodeData & { providerId?: string | null })
      | undefined;
    return typeof data?.providerId === 'string' ? data.providerId : '';
  });

  useEffect(() => {
    let cancelled = false;
    starmixHost()?.listMediaPresets?.().then(
      (list) => {
        if (!cancelled) setPresets(kind === 'image' ? list.image : list.video);
      },
      (reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [kind]);

  const change = (id: string) => {
    const preset = presets.find((item) => item.id === id);
    useAppStore.getState().updateNodeData(nodeId, {
      providerId: id || null,
      ...(preset ? { model: preset.model, provider: preset.id } : {}),
    } as Partial<BaseNodeData>);
  };

  return (
    <label
      className="flex min-w-0 items-center gap-1 text-xs text-canvas-text-muted"
      title={error || '选择 Starmix 模型服务'}
    >
      <span className="shrink-0">服务</span>
      <select
        data-starmix-preset-select
        value={selected}
        disabled={Boolean(error)}
        onChange={(event) => change(event.target.value)}
        className="ui-input h-7 max-w-52 truncate px-2 text-xs"
      >
        <option value="">默认服务</option>
        {presets.map((preset) => (
          <option key={preset.id} value={preset.id}>{preset.name} · {preset.model}</option>
        ))}
      </select>
    </label>
  );
}
