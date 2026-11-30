import type { JSX } from 'react';
import { Crop, Monitor, Scaling } from 'lucide-react';
import type { CreationCanvasNode } from '../../../../platform/contract';
import { capsOf } from '../../../../platform/video/caps.mjs';
import { normalizeVideoSettings, videoModelOf } from '../../../../platform/video/models.mjs';
import { useCreationCanvas } from '../CreationCanvasContext';
import { nodeData } from '../model/types';
import { DurationSlider } from './DurationSlider';
import { useEffectiveVideoModel } from './useEffectiveVideoModel';
import { OptionPopover, type PopoverOption } from './OptionPopover';
import { ProviderModelPopover } from './ProviderModelPopover';
import { ReferenceInputsPopover } from './ReferenceInputsPopover';
import { RunHistoryPopover } from './RunHistoryPopover';
import { SavePopover } from './SavePopover';

const IMAGE_RATIOS: PopoverOption[] = [
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
];

const SIZES: PopoverOption[] = [
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
];

const LEGACY_RESOLUTIONS: PopoverOption[] = [
  { value: 'default', label: '服务默认' },
  { value: '480p', label: '480p' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
];

/**
 * 浮层底部的参数图标栏。
 *
 * 每个参数只留一个图标和当前值，点开才展开选项。
 * 视频参数按当前模型的能力表给——模型不收的档位置灰并说明原因，不悄悄换成别的值。
 */
export function GeneratorToolbar({ node }: { node: CreationCanvasNode }): JSX.Element {
  const actions = useCreationCanvas();
  const data = nodeData(node);
  const providerKind = node.kind === 'image' ? 'image' : 'video';
  const providers = actions.providers.filter((provider) => provider.kind === providerKind);
  // 图像节点没有模型能力表，这里只用视频那一支
  const effective = useEffectiveVideoModel(node);
  const { providerId, provider, nodeModel, settings, isComfy } = effective;
  const effectiveModel = effective.modelName;

  const aspectRatio = typeof data.aspectRatio === 'string' ? data.aspectRatio : '16:9';
  const imageSize = typeof data.imageSize === 'string' ? data.imageSize : '1K';
  const durationSeconds = typeof data.durationSeconds === 'number' ? data.durationSeconds : 5;
  const rawResolution = typeof data.resolution === 'string' ? data.resolution : '';
  const resolution = settings ? rawResolution || settings.defaultResolution : rawResolution;

  const ratioOptions: PopoverOption[] = settings
    ? settings.ratios.map((value) => ({ value, label: value }))
    : IMAGE_RATIOS;

  // 滑块上限只由模型给：已登记模型按分辨率收紧，未登记模型按服务档位
  const durationMax = settings
    ? settings.resolutionMaxSeconds[resolution] ?? settings.maxSeconds
    : capsOf(effectiveModel, provider?.params.videoMaxSeconds).maxSeconds;
  const durationNote =
    settings && durationMax < settings.maxSeconds ? `${resolution} 最多 ${durationMax} 秒` : null;

  const resolutionOptions: PopoverOption[] = settings
    ? settings.resolutions.map((value) => ({ value, label: value }))
    : LEGACY_RESOLUTIONS;

  const applyModel = (nextModel: string | null): void => {
    const patch: Record<string, unknown> = { model: nextModel };
    const nextSettings = videoModelOf(nextModel ?? provider?.model ?? '');
    if (nextSettings) {
      // 换模型后旧值可能不合法（720p / 1:1 / 15 秒@1080p），一并收敛，别等点生成才报错
      const normalized = normalizeVideoSettings(nextSettings, { durationSeconds, resolution: rawResolution, aspectRatio });
      const cap = nextSettings.resolutionMaxSeconds[normalized.resolution] ?? nextSettings.maxSeconds;
      patch.aspectRatio = normalized.aspectRatio;
      patch.resolution = normalized.resolution;
      patch.durationSeconds = Math.min(Math.max(1, normalized.durationSeconds), cap);
    }
    actions.editNode(node.id, patch);
  };

  const applyResolution = (value: string): void => {
    if (!settings) {
      actions.editNode(node.id, { resolution: value === 'default' ? null : value });
      return;
    }
    const cap = settings.resolutionMaxSeconds[value] ?? settings.maxSeconds;
    actions.editNode(node.id, {
      resolution: value,
      ...(durationSeconds > cap ? { durationSeconds: cap } : {}),
    });
  };

  return (
    <div className="flex flex-col gap-0.5 border-t border-border px-2 py-1.5">
      {/* 第一行：画面参数；第二行：服务与素材。两行是排版决定，不是挤不下才换行 */}
      <div className="flex items-center gap-0.5">
        <OptionPopover
          icon={Crop}
          label="画面比例"
          value={aspectRatio}
          display={aspectRatio}
          options={ratioOptions}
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
            <DurationSlider
              seconds={durationSeconds}
              max={durationMax}
              note={durationNote}
              onChange={(value) => actions.editNode(node.id, { durationSeconds: value })}
            />
            <OptionPopover
              icon={Monitor}
              label="分辨率"
              value={resolution || 'default'}
              display={resolution || '服务默认'}
              options={resolutionOptions}
              onSelect={applyResolution}
            />
          </>
        )}
      </div>

      <div className="flex items-center gap-0.5">
        <ProviderModelPopover
          providers={providers}
          providerId={providerId}
          model={nodeModel}
          backend={effective.backend}
          workflow={isComfy}
          onSelectProvider={(value) => {
            const next = actions.providers.find((item) => item.id === value);
            // 换到本地工作流时把节点上残留的线上模型名清掉，否则卡片会一直写着 MiniMax H3
            actions.editNode(node.id, {
              providerId: value,
              ...((next?.params.videoBackend ?? 'api') === 'comfy' ? { model: null } : {}),
            });
          }}
          onSelectModel={applyModel}
        />
        <ReferenceInputsPopover node={node} limits={settings ? settings.inputs : null} />
        <RunHistoryPopover node={node} />
        <SavePopover node={node} />
      </div>
    </div>
  );
}
