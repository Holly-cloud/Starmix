/**
 * 段落节点组件
 * 显示段落序号、标题、时长、镜头数和状态
 */

import type { NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import type { CanvasOutputView } from '../../../../platform/contract';

export interface SegmentNodeData {
  segmentId: string;
  seq: number;
  title: string;
  durationTarget: number;
  shotCount: number;
  valid: boolean;
  stale: boolean;
  blocked: string | null;
  outputs: CanvasOutputView[];
  selected: CanvasOutputView | null;
}

/**
 * 计算段落状态芯片
 */
function getSegmentState(data: SegmentNodeData, running: boolean): { text: string; tone: string } {
  if (running) return { text: '生成中', tone: 'run' };
  if (!data.valid) return { text: '有问题', tone: 'warn' };
  if (data.selected) {
    if (data.selected.missing) return { text: '文件缺失', tone: 'warn' };
    if (!data.selected.stale) return { text: '已生成', tone: 'ok' };
    return data.stale ? { text: '分镜已旧', tone: 'warn' } : { text: '已过期', tone: 'warn' };
  }
  if (data.outputs.length > 0) return { text: '未选主片', tone: 'muted' };
  return { text: '未生成', tone: 'muted' };
}

export function SegmentNode({ data, selected }: NodeProps<SegmentNodeData>) {
  // TODO: 从外部传入 runningSegmentId，判断当前是否在生成
  const running = false;
  const state = getSegmentState(data, running);

  return (
    <div className={`segment-node ${selected ? 'segment-node--selected' : ''}`}>
      <Handle type="source" position={Position.Right} />

      <div className="segment-node__header">
        <div className="segment-node__seq">第 {data.seq} 段</div>
        <div className={`state state--${state.tone}`}>{state.text}</div>
      </div>

      <div className="segment-node__title">{data.title}</div>

      <div className="segment-node__meta">
        <span>{data.durationTarget} 秒</span>
        <span>·</span>
        <span>{data.shotCount} 镜</span>
      </div>

      {data.blocked && (
        <div className="segment-node__blocked">{data.blocked}</div>
      )}
    </div>
  );
}
