# Canvas Board 使用指南

## 概述

Canvas Board 是一个基于 React Flow 的无限画布视图，用于可视化编排短剧段落、镜头和资产引用关系。

## 快速开始

### 1. 基本用法

```tsx
import { CanvasModeSwitcher } from '@/features/canvas/board';

function MyComponent() {
  const [board, setBoard] = useState<CanvasBoard>({
    episodeId: 'ep-001',
    segments: [...],
    assets: [...]
  });

  return (
    <CanvasModeSwitcher
      board={board}
      onSegmentClick={(segmentId) => {
        console.log('点击段落:', segmentId);
      }}
      onProgressUpdate={(progress) => {
        console.log('生成进度更新:', progress);
      }}
      onGenerateSegment={(segmentId) => {
        console.log('开始生成段落:', segmentId);
      }}
      onSelectOutput={(segmentId) => {
        console.log('挑选输出:', segmentId);
      }}
    >
      {/* 列表视图内容 */}
      <div className="segment-list">
        {/* 你的段落列表组件 */}
      </div>
    </CanvasModeSwitcher>
  );
}
```

### 2. 画布模式切换

用户可以通过工具栏按钮在**列表视图**和**画布视图**之间切换：

- **列表视图**：显示传统的段落列表（children 内容）
- **画布视图**：显示节点化的可视化画布

### 3. 节点类型

#### 段落节点（SegmentNode）

显示段落的核心信息：
- 序号（如 "P1", "P2"）
- 标题
- 时长和镜头数
- 生成状态（待生成、生成中、已完成）
- 阻塞原因（如缺少资产）

#### 资产节点（AssetNode）

显示资产的基本信息：
- 资产类型图标（👤 角色、🏠 场景、📦 道具）
- 资产名称
- 类型和版本

### 4. 节点交互

#### 点击操作

- **段落节点单击**：触发 `onSegmentClick`，打开段落详情/挑片视图
- **段落节点右键**：显示上下文菜单
  - 开始生成
  - 查看详情
  - 挑选输出
  - 删除段落

#### 上下文菜单

右键点击段落节点时，会显示操作菜单：

```tsx
// 菜单项会根据段落状态自动启用/禁用
// 例如：已生成的段落才能"挑选输出"
```

### 5. 自动布局

画布使用分层布局算法（Dagre）：

- **段落节点**：纵向排列，从上到下按集内序号
- **资产节点**：横向分散在左侧
- **连线**：表示段落引用哪些资产

拖动节点后，点击工具栏的"自动布局"按钮可重新排列。

### 6. 进度同步

画布会自动监听生成进度并更新节点状态：

```tsx
// CanvasView.tsx 中已集成
useEffect(() => {
  const cleanup = window.starmix.onCanvasProgress((progress) => {
    // 进度自动推送到画布
    onProgressUpdate?.(progress);
  });
  return cleanup;
}, [onProgressUpdate]);
```

### 7. 画布控制

React Flow 内置的控制器：

- **缩放**：鼠标滚轮 / Ctrl+滚轮
- **平移**：拖动画布背景 / 鼠标中键拖动
- **居中**：工具栏的"居中"按钮
- **适应视图**：工具栏的"适应"按钮
- **小地图**：右下角的缩略图导航

## 高级用法

### 自定义节点

如需添加新的节点类型，在 `ReactFlowBoard.tsx` 中注册：

```tsx
const nodeTypes = {
  segment: SegmentNode,
  asset: AssetNode,
  // 添加你的自定义节点
  custom: CustomNode,
};
```

### 自定义布局

修改 `layout.ts` 中的 `computeLayout` 函数：

```tsx
import dagre from '@dagrejs/dagre';

export function computeLayout(nodes: Node[], edges: Edge[]): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: 'TB',      // 方向：TB=上下, LR=左右
    nodesep: 80,        // 节点间距
    ranksep: 120,       // 层间距
  });
  // ...
}
```

### 主题定制

在 CSS 中覆盖自定义属性：

```css
.canvas-mode-switcher {
  --surface-0: #0a0d12;
  --surface-1: #0f131c;
  --surface-2: #161d2b;
  --accent-primary: #3b82f6;
  --text-primary: #e5e7eb;
}
```

## 数据结构

### CanvasBoard

```typescript
interface CanvasBoard {
  episodeId: string;
  segments: CanvasSegmentView[];
  assets: AssetVersion[];
}
```

### CanvasSegmentView

```typescript
interface CanvasSegmentView {
  id: string;
  seq: number;
  title: string;
  durationTarget: number;
  outputs: CanvasOutputView[];
  blockers?: string[];
  assetIds?: string[];
}
```

### CanvasProgress

```typescript
interface CanvasProgress {
  segmentId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress?: number;
  message?: string;
}
```

## 性能优化

- **节点虚拟化**：React Flow 默认启用，支持 1000+ 节点
- **节点记忆化**：`SegmentNode` 和 `AssetNode` 已使用 `memo` 优化
- **增量更新**：只在进度变化时更新受影响的节点

## 疑难排查

### 画布显示空白

检查 `CanvasBoard` 数据是否有效：

```tsx
console.log('segments:', board.segments);
console.log('assets:', board.assets);
```

### 节点位置不正确

手动触发布局：

```tsx
import { computeLayout } from './layout';

const layoutedNodes = computeLayout(nodes, edges);
```

### 右键菜单未显示

确保 `onGenerateSegment` 等回调已传递：

```tsx
<CanvasModeSwitcher
  onGenerateSegment={handleGenerate}
  onSelectOutput={handleSelect}
  // ...
/>
```

## 完整示例

参见 `src/features/canvas/renderer/CanvasView.tsx` 中的集成代码。
