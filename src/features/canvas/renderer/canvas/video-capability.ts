import { useEffect, useState } from 'react';
import type { VideoModelCapability } from '@canvas/types/aiTypes';
import {
  hasStarmixHost,
  starmixHost,
  type StarmixPresetList,
  type StarmixVideoCapability,
} from '../host/host';

const EMPTY: StarmixPresetList = { image: [], video: [], defaultVideoId: null };

let inflight: Promise<StarmixPresetList> | null = null;

/**
 * 服务与能力在每次挂载时重新取：用户在 Starmix 里加完服务、回到画布重开弹层就能选到，
 * 只有同一轮并发调用共用一次请求。
 */
export function loadStarmixPresets(): Promise<StarmixPresetList> {
  if (inflight) return inflight;
  const api = starmixHost();
  if (!api?.listMediaPresets) return Promise.resolve(EMPTY);
  inflight = api.listMediaPresets().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** 节点没选服务时，宿主会用默认视频服务，面板要跟它保持一致。 */
export function useStarmixVideoCapability(providerId: string | undefined): StarmixVideoCapability | undefined {
  const [list, setList] = useState<StarmixPresetList | null>(null);
  useEffect(() => {
    if (!hasStarmixHost()) return;
    let alive = true;
    loadStarmixPresets().then(
      (value) => {
        if (alive) setList(value);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);

  if (!hasStarmixHost() || !list) return undefined;
  const id = providerId || list.defaultVideoId;
  return list.video.find((preset) => preset.id === id)?.video;
}

/**
 * 换成分辨率后上限会变（H3 的 1080p 只到 10 秒），所以按当前分辨率算 maxDuration；
 * 上游面板每次收到新的 seedanceResolution 都会重算，滑杆随之收窄。
 */
export function starmixVideoModelCapability(
  capability: StarmixVideoCapability,
  resolution: string | undefined,
): VideoModelCapability {
  const maxDuration = capability.resolutionMaxSeconds[resolution ?? capability.defaultResolution]
    ?? capability.maxSeconds;
  return {
    resolutions: [...capability.resolutions],
    defaultResolution: capability.defaultResolution,
    ratios: [...capability.ratios],
    defaultRatio: capability.defaultRatio,
    minDuration: capability.minSeconds,
    maxDuration,
    supportsAudio: false,
    supportsKeyframes: capability.frameRoles.length > 0,
    maxImageReferences: capability.maxImageReferences,
  };
}

/** 把秒数收进服务区间；没给值就原样返回，让面板去填默认值。 */
export function clampStarmixDuration(
  capability: StarmixVideoCapability,
  seconds: number | undefined,
): number | undefined {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return undefined;
  const round = Math.round(seconds);
  return Math.min(capability.maxSeconds, Math.max(capability.minSeconds, round));
}
