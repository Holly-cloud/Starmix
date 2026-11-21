import type { EpisodeSummary } from '../../../platform/contract';

export type StepStatus = 'done' | 'active' | 'pending' | 'stale';

export interface PipelineStep {
  key: 'script' | 'assets' | 'shots' | 'canvas';
  index: number;
  name: string;
  caption: string;
  metric: string;
  status: StepStatus;
  note: string;
}

export const STATUS_TEXT: Record<StepStatus, string> = {
  done: '完成',
  active: '进行中',
  pending: '待开始',
  stale: '有过期',
};

/**
 * 状态完全由数据推导（ADR #1：不建状态机）。
 * 排序也来自数据：没有剧本稿时只有「文」是进行中，其余待开始。
 * 原文只是改编来源，剧本稿才是后续生产的前提。
 */
export function buildSteps(episode: EpisodeSummary): PipelineStep[] {
  const { has, counts, stale } = episode;
  const unlocked = has.screenplay;

  const scriptStatus: StepStatus = !has.screenplay
    ? 'active'
    : stale.assets > 0 || stale.segments > 0
      ? 'stale'
      : 'done';

  const assetStatus: StepStatus = !unlocked
    ? 'pending'
    : !has.assets
      ? 'active'
      : stale.assets > 0
        ? 'stale'
        : 'done';

  const shotStatus: StepStatus = !unlocked
    ? 'pending'
    : !has.segments
      ? has.assets
        ? 'active'
        : 'pending'
      : stale.segments > 0
        ? 'stale'
        : 'done';

  const canvasStatus: StepStatus = !unlocked
    ? 'pending'
    : !has.video
      ? has.segments
        ? 'active'
        : 'pending'
      : stale.outputs > 0
        ? 'stale'
        : 'done';

  return [
    {
      key: 'script',
      index: 1,
      name: '文',
      caption: '剧本导入与切集',
      metric: has.screenplay ? '剧本稿已就绪' : has.script ? '原文待转剧本' : '待导入',
      status: scriptStatus,
      note: has.screenplay
        ? '后续资产、分镜与成片都以剧本稿为准'
        : has.script
          ? '原文不能直接进入生产：先转成剧本，图 / 镜 / 画才会解锁'
          : '小说按原章节切集，支持手工编辑与导入前 diff',
    },
    {
      key: 'assets',
      index: 2,
      name: '图',
      caption: '角色 · 道具 · 场景',
      metric: `${counts.assets} 个资产`,
      status: assetStatus,
      note: '资产带参考图、锁定与多造型版本',
    },
    {
      key: 'shots',
      index: 3,
      name: '镜',
      caption: '段落与镜头',
      metric: `${counts.segments} 段 · ${counts.shots} 镜`,
      status: shotStatus,
      note: '每镜 2–4 秒，总时长必须等于段长',
    },
    {
      key: 'canvas',
      index: 4,
      name: '画',
      caption: '生成与成片',
      metric: `${counts.videos} 条视频`,
      status: canvasStatus,
      note: '云端生成，画布只提交任务与回显状态',
    },
  ];
}
