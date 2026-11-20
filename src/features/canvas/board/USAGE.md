# React Flow 画布使用指南

## 快速集成

### 在 CanvasView 中集成画布

```tsx
import { CanvasBoardView } from './board';

function CanvasView() {
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  
  return (
    <div className="canvas-view">
      <header>
        <button onClick={() => setViewMode(viewMode === 'list' ? 'board' : 'list')}>
          {viewMode === 'list' ? '画布视图' : '列表视图'}
        </button>
      </header>
      
      {viewMode === 'board' ? (
        <CanvasBoardView episodeId={episodeId} />
      ) : (
        <aside className="seglist">
          {/* 原有的段落列表 */}
        </aside>
      )}
    </div>
  );
}
```

## 数据注入

画布会自动从数据库加载段落和资产数据：

```typescript
import { injectEpisode } from './adapters';

const { nodes, edges } = injectEpisode(episodeId, {
  segments: [
    {
      id: 'seg-1',
      title: '开场',
      duration: 30,
      shotCount: 5,
      status: 'generated'
    }
  ],
  assets: [
    {
      id: 'asset-1',
      name: '主角-李明',
      type: 'character',
      previewUrl: '/path/to/image.jpg'
    }
  ]
});
```

## 节点类型

### SegmentNode（段落节点）
- 显示段落标题、时长、镜头数
- 状态芯片（waiting / generating / generated / failed）
- 点击打开编辑/挑片视图

### AssetNode（资产节点）
- 显示资产名称、类型
- 预览图片
- 点击查看资产详情

## 自动布局

布局算法会自动排列节点：
- 段落节点：从上到下纵向排列
- 资产节点：在左侧横向排列
- 连线：表示段落引用了哪些资产

## 样式定制

编辑 `styles/nodes.css` 和 `styles/canvas-board.css` 来调整样式：

```css
/* 自定义节点颜色 */
.segment-node.generated {
  border-color: #6EE7B7;
}

/* 自定义画布背景 */
.react-flow__canvas-board {
  background: #0A0D12;
}
```

## IPC 集成（待实现）

```typescript
// 主进程推送生成进度
ipcMain.handle('canvas:segment-status', (event, segmentId, status) => {
  // 更新画布节点状态
});
```
