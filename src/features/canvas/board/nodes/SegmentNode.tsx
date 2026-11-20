/**
 * 段落节点组件
 * 显示段落序号、标题、时长、镜头数和状态
 */

import type { NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import type { CanvasOutputView } from '../../../../platform/contract';
import './SegmentNode.css';

export interface SegmentNodeData extends Record<string, unknown> {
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
  /** 从 IPC 推送的实时状态 */
  status?: 'waiting' | 'generating' | 'generated' | 'failed';
  /** 生成进度（0-100） */
  progress?: number;
  /** 当前生成阶段 */
  phase?: string;
}

/**
 * 计算段落状态芯片
 */
function getSegmentState(data: SegmentNodeData): { text: string; tone: string } {
  // 优先使用 IPC 推送的实时状态
  if (data.status === 'generating') {
    const progressText = data.progress !== undefined ? ` ${data.progress}%` : '';
    const phaseText = data.phase ? ` · ${data.phase}` : '';
    return { text: `生成中${progressText}${phaseText}`, tone: 'run' };
  }
  if (data.status === 'failed') return { text: '生成失败', tone: 'warn' };

  if (!data.valid) return { text: '有问题', tone: 'warn' };
  if (data.selected) {
    if (data.selected.missing) return { text: '文件缺失', tone: 'warn' };
    if (!data.selected.stale) return { text: '已生成', tone: 'ok' };
    return data.stale ? { text: '分镜已旧', tone: 'warn' } : { text: '已过期', tone: 'warn' };
  }
  if (data.outputs.length > 0) return { text: '未选主片', tone: 'muted' };
  return { text: '未生成', tone: 'muted' };
}

export function SegmentNode({ data, selected }: NodeProps) {
  const typedData = data as SegmentNodeData;
  const state = getSegmentState(typedData);

  return (
    <div className={`segment-node ${selected ? 'segment-node--selected' : ''}`}>
      <Handle type="source" position={Position.Right} />

      <div className="segment-node__header">
        <div className="segment-node__seq">第 {typedData.seq} 段</div>
        <div className={`state state--${state.tone}`}>{state.text}</div>
      </div>

      <div className="segment-node__title">{typedData.title}</div>

      <div className="segment-node__meta">
        <span>{typedData.durationTarget} 秒</span>
        <span>·</span>
        <span>{typedData.shotCount} 镜</span>
      </div>

      {typedData.blocked && (
        <div className="segment-node__blocked">{typedData.blocked}</div>
      )}
    </div>
  );
}
