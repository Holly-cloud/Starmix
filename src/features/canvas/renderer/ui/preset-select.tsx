import { useEffect, useState } from 'react';
import { useAppStore } from '@canvas/store/useAppStore';
import type { BaseNodeData } from '@canvas/types';
import type { StarmixFrameRole, StarmixMediaPreset, StarmixVideoCapability } from '../host/host';
import { clampStarmixDuration, loadStarmixPresets } from '../canvas/video-capability';

/**
 * 节点底部的服务选择器。
 * 上游 ModelSelector 读的是它自己的模型目录；在 Starmix 里只列已添加的图片/视频服务，
 * 选中后写入节点 providerId，生成桥按这个 id 取预设。
 */
export default function StarmixPresetSelect({ nodeId, kind }: { nodeId: string; kind: 'image' | 'video' }) {
  const [presets, setPresets] = useState<StarmixMediaPreset[]>([]);
  const [defaultVideoId, setDefaultVideoId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const selected = useAppStore((state) => {
    const data = state.nodes.find((node) => node.id === nodeId)?.data as
      | (BaseNodeData & { providerId?: string | null })
      | undefined;
    return typeof data?.providerId === 'string' ? data.providerId : '';
  });

  useEffect(() => {
    let cancelled = false;
    loadStarmixPresets().then(
      (list) => {
        if (cancelled) return;
        setPresets(kind === 'image' ? list.image : list.video);
        setDefaultVideoId(list.defaultVideoId);
      },
      (reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [kind]);

  /**
   * 换服务时把节点里的参数收进新服务的区间：
   * 不然会带着 15 秒、1:1 或上一套服务才认的首尾帧，提交时才报错。
   */
  const change = (id: string) => {
    const state = useAppStore.getState();
    const preset = presets.find((item) => item.id === id);
    const capability: StarmixVideoCapability | undefined = preset?.video
      ?? presets.find((item) => item.id === defaultVideoId)?.video;
    const data = state.nodes.find((node) => node.id === nodeId)?.data as
      | (BaseNodeData & {
        seedanceDuration?: number;
        seedanceResolution?: string;
        seedanceRatio?: string;
        videoReferences?: Array<{ kind?: string; role?: string }>;
      })
      | undefined;
    const patch: Record<string, unknown> = {
      providerId: id || null,
      ...(preset ? { model: preset.model, provider: preset.id } : {}),
    };

    if (capability) {
      const duration = clampStarmixDuration(capability, data?.seedanceDuration);
      if (duration !== undefined) patch.seedanceDuration = duration;
      if (!data?.seedanceResolution || !capability.resolutions.includes(data.seedanceResolution)) {
        patch.seedanceResolution = capability.defaultResolution;
      }
      if (!data?.seedanceRatio || !capability.ratios.includes(data.seedanceRatio)) {
        patch.seedanceRatio = capability.defaultRatio;
      }
      const references = Array.isArray(data?.videoReferences) ? data.videoReferences : [];
      const stray = references.some((item) => item.kind === 'frame'
        && item.role !== 'reference'
        && !capability.frameRoles.includes(item.role as StarmixFrameRole));
      if (stray) {
        patch.videoReferences = references.map((item) => (
          item.kind === 'frame'
            && item.role !== 'reference'
            && !capability.frameRoles.includes(item.role as StarmixFrameRole)
            ? { ...item, role: 'reference' }
            : item
        ));
      }
    }

    state.updateNodeData(nodeId, patch as Partial<BaseNodeData>);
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
