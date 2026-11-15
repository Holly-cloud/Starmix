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
 * 排序也来自数据：没有剧本时只有「文」是进行中，其余待开始。
 */
export function buildSteps(episode: EpisodeSummary): PipelineStep[] {
  const { has, counts, stale } = episode;

  const scriptStatus: StepStatus = !has.script
    ? 'active'
    : stale.assets > 0 || stale.segments > 0
      ? 'stale'
      : 'done';

  const assetStatus: StepStatus = !has.assets
    ? has.script
      ? 'active'
      : 'pending'
    : stale.assets > 0
      ? 'stale'
      : 'done';

  const shotStatus: StepStatus = !has.segments
    ? has.assets
      ? 'active'
      : 'pending'
    : stale.segments > 0
      ? 'stale'
      : 'done';

  const canvasStatus: StepStatus = !has.video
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
      metric: has.script ? '剧本已就绪' : '待导入',
      status: scriptStatus,
      note: '小说按原章节切集，支持手工编辑与导入前 diff',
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
