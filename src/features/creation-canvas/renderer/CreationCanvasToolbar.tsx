import type { JSX } from 'react';
import { useReactFlow } from '@xyflow/react';
import { useCreationCanvas } from './CreationCanvasContext';
import { NODE_LIMIT } from './model/types';

export function CreationCanvasToolbar({
  projectName,
  canvasName,
  saving,
  dirty,
  runningCount,
  nodeCount,
  edgeCount,
  onAddGenerator,
  onAddAsset,
  onAddLocalImages,
  onAutoLayout,
  onToggleInspector,
}: {
  projectName: string;
  canvasName: string;
  saving: boolean;
  dirty: boolean;
  runningCount: number;
  nodeCount: number;
  edgeCount: number;
  onAddGenerator: (kind: 'image' | 'video') => void;
  onAddAsset: (assetId: string) => void;
  onAddLocalImages: () => void;
  onAutoLayout: () => void;
  onToggleInspector: () => void;
}): JSX.Element {
  const { assets } = useCreationCanvas();
  const { fitView } = useReactFlow();
  const full = nodeCount >= NODE_LIMIT;

  return (
    <header className="creation-canvas__toolbar">
      <div>
        <div className="view__eyebrow">{projectName} · 项目级创作空间</div>
        <h1 className="creation-canvas__title">{canvasName}</h1>
        <p className="creation-canvas__hint">
          从图片素材生成图片或视频，通过连线传递参考图。选中节点后在右侧调整参数。
        </p>
      </div>
      <div className="creation-canvas__actions">
        <span className="creation-canvas__save">
          {saving ? '保存中…' : dirty ? '有未保存修改' : '已保存'}
          {runningCount > 0 ? ` · ${runningCount} 个任务运行中` : ''}
          {` · ${nodeCount} 节点 / ${edgeCount} 连线`}
        </span>
        <button type="button" className="btn" onClick={onAddLocalImages} disabled={full}>
          导入图片
        </button>
        <select
          className="creation-canvas__assetpick"
          aria-label="从资产库添加图片"
          defaultValue=""
          disabled={full || assets.length === 0}
          onChange={(event) => {
            const asset = assets.find((item) => item.id === event.target.value);
            if (asset) onAddAsset(asset.id);
            event.currentTarget.value = '';
          }}
        >
          <option value="">{assets.length === 0 ? '资产库暂无图片' : '从资产库添加'}</option>
          {assets.map((asset) => (
            <option key={asset.id} value={asset.id}>
              {asset.name} · {asset.versionLabel}
            </option>
          ))}
        </select>
        <button type="button" className="btn" onClick={() => onAddGenerator('image')} disabled={full}>
          ＋ 图片生成
        </button>
        <button type="button" className="btn btn--primary" onClick={() => onAddGenerator('video')} disabled={full}>
          ＋ 视频生成
        </button>
        <button type="button" className="btn btn--ghost" onClick={onAutoLayout} disabled={nodeCount < 2}>
          整理布局
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void fitView({ padding: 0.2, duration: 300 })}
          disabled={nodeCount === 0}
        >
          适应画布
        </button>
        <button
          type="button"
          className="btn btn--ghost creation-canvas__inspector-toggle"
          onClick={onToggleInspector}
          aria-label="切换节点详情"
        >
          详情
        </button>
      </div>
    </header>
  );
}
