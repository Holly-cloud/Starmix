# 织星 Starmix · React Flow 画布实施计划

> 2026-11-21 当前状态：本计划中「替换 CanvasView 左侧列表」的方案已废弃并移除；`canvas/board/**` 与 `canvas/adapters/**` 已删除。React Flow 现由项目级「创作画布」使用，见 `src/features/creation-canvas/renderer/`。
>
> 2026-11-25 更新：创作画布改为独立强制最大化 BrowserWindow，界面层换成 React Flow UI + shadcn；渲染仍用 React Flow，主进程与数据契约不变。

> 计划日期：2026-11-20
> 技术决策：基于 ADR #4 与 `canvas-selection.md` 选定方案
> 目标：引入 React Flow 作为无限画布，实现「注入 → 生成 → 挑片 → 导出」四步链路的可视化

---

## 一、实施范围

### M1：核心画布能力（2 周）

**功能目标**：
- ✅ 替换现有段落列表为画布节点视图
- ✅ 自动布局（段落纵向分列、段内镜头横向排列）
- ✅ 段落节点（显示标题、时长、镜头数、生成状态）
- ✅ 资产引用可视化（连线表示依赖关系）
- ✅ 生成进度实时同步（IPC 推送）
- ✅ 节点点击打开详情面板

**技术架构**：
```
主进程                    渲染进程（React）
  │                           │
  ├─ canvas-inject.ts ────────▶ ReactFlowBoard.tsx
  │   注入接口                   画布容器
  │                           │
  ├─ canvas-layout.ts         ├─ nodes/SegmentNode.tsx
  │   自动布局算法               段落节点
  │                           │
  └─ IPC 推送              ├─ nodes/AssetNode.tsx
      进度更新                   资产节点
                              │
                              └─ edges/
                                  依赖连线
```

### M2：交互增强（预留）

- 拖拽排序段落
- 镜头级节点展开（可选）
- 缩放导航、小地图
- 节点框选多选
- 画布状态持久化（坐标、缩放级别）

---

## 二、技术栈

### 2.1 核心依赖

```json
{
  "dependencies": {
    "@xyflow/react": "^12.3.4"  // MIT 许可证，最新稳定版
  }
}
```

### 2.2 已有技术栈对照

| 维度 | 当前 | 画布 | 兼容性 |
|---|---|---|---|
| 框架 | React 19.3.1 | @xyflow/react | ✅ 完全兼容 |
| 构建 | Vite 8.3.5 | — | ✅ 无额外配置 |
| 进程隔离 | Electron 45.2.1 | WebContentsView | ✅ 主窗口渲染 |
| 样式 | 原生 CSS（styles.css） | @xyflow/react/dist/style.css | ✅ 引入即用 |
| TypeScript | 5.9.3 | 内置类型 | ✅ |

---

## 三、数据契约

### 3.1 注入接口（adapters/inject.ts）

```typescript
/**
 * 画布注入接口：从 CanvasBoard 生成 React Flow 节点与连线
 * 这是画布与业务数据的唯一适配层
 */
export function injectEpisode(
  board: CanvasBoard
): { nodes: Node[]; edges: Edge[] }
```

**输入**：`CanvasBoard`（来自 `src/platform/contract.ts`）
- `segments: CanvasSegmentView[]` — 段落列表
- `runningSegmentId: string | null` — 当前生成中的段落

**输出**：React Flow 数据结构
- `nodes: Node[]` — 节点数组（段落节点 + 资产节点）
- `edges: Edge[]` — 连线数组（段落 → 资产依赖）

### 3.2 节点类型定义

#### SegmentNode（段落节点）

```typescript
interface SegmentNodeData {
  segmentId: string;      // 段落 ID
  seq: number;            // 序号（01, 02, ...）
  title: string;          // 段落标题
  durationTarget: number; // 时长（秒）
  shotCount: number;      // 镜头数
  state: {                // 状态芯片
    text: string;         // '未生成' | '生成中' | '已生成' | ...
    tone: 'ok' | 'warn' | 'run' | 'muted';
  };
  valid: boolean;         // 是否可生成
  blocked: string | null; // 阻塞原因
}
```

#### AssetNode（资产节点）

```typescript
interface AssetNodeData {
  assetId: string;        // 资产 ID
  type: 'character' | 'scene' | 'prop';
  name: string;           // 资产名称
  versionLabel: string;   // 版本标签
  thumbnailUrl?: string;  // 缩略图（可选）
}
```

### 3.3 自动布局算法

**规则**（按 `canvas-selection.md` 第 9.3 节）：
1. 段落节点纵向排列（Y 轴递增，间距 120px）
2. 资产节点横向右侧排列（X 轴 +400px，按类型分组）
3. 连线：段落 → 引用的资产版本

```typescript
// src/features/canvas/board/layout.ts
export interface LayoutConfig {
  segmentSpacingY: number;  // 段落垂直间距（默认 120）
  assetOffsetX: number;     // 资产右偏移（默认 400）
  assetSpacingY: number;    // 资产垂直间距（默认 80）
}

export function autoLayout(
  segments: CanvasSegmentView[],
  assets: AssetReference[],
  config?: Partial<LayoutConfig>
): { nodes: Node[]; edges: Edge[] }
```

---

## 四、文件结构

```
src/features/canvas/
├── board/
│   ├── ReactFlowBoard.tsx        # 画布容器（替换现有 CanvasView 左侧列表）
│   ├── layout.ts                 # 自动布局算法
│   ├── nodes/
│   │   ├── SegmentNode.tsx       # 段落节点组件
│   │   ├── AssetNode.tsx         # 资产节点组件
│   │   └── index.ts
│   ├── edges/
│   │   ├── DependencyEdge.tsx    # 依赖连线（可选自定义）
│   │   └── index.ts
│   └── styles/
│       └── board.css             # 画布专用样式
├── adapters/
│   └── inject.ts                 # 注入接口（CanvasBoard → React Flow）
└── renderer/
    └── CanvasView.tsx            # 主视图（集成画布 + 右侧详情面板）
```

---

## 五、实施步骤

### 5.1 安装依赖（手动执行）

```bash
cd /c/Users/Holly/Documents/Starmix
npm install @xyflow/react
```

### 5.2 创建核心文件（按顺序）

#### 步骤 1：注入接口

创建 `src/features/canvas/adapters/inject.ts`
- 输入：`CanvasBoard`
- 输出：`{ nodes, edges }`
- 逻辑：调用 `layout.ts` 的自动布局

#### 步骤 2：自动布局算法

创建 `src/features/canvas/board/layout.ts`
- 段落纵向排列
- 资产横向排列
- 生成连线（段落 → 资产）

#### 步骤 3：节点组件

创建 `src/features/canvas/board/nodes/SegmentNode.tsx`
- 显示序号、标题、时长、镜头数
- 状态芯片（未生成 / 生成中 / 已生成）
- 点击事件（选中段落）

创建 `src/features/canvas/board/nodes/AssetNode.tsx`
- 显示资产名称、类型、版本标签
- 缩略图（可选）

#### 步骤 4：画布容器

创建 `src/features/canvas/board/ReactFlowBoard.tsx`
- 接收 `board: CanvasBoard` props
- 调用 `injectEpisode()` 生成节点
- 处理节点点击事件（`onSelectSegment`）
- 监听进度更新（`progress` prop）

#### 步骤 5：集成到主视图

修改 `src/features/canvas/renderer/CanvasView.tsx`
- 替换 `.seglist` 为 `<ReactFlowBoard />`
- 传递 `board`, `activeId`, `runningId`, `progress` props
- 保持右侧详情面板不变

#### 步骤 6：样式调整

创建 `src/features/canvas/board/styles/board.css`
- 画布容器尺寸
- 节点样式（卡片、状态芯片）
- 连线样式

修改 `src/renderer/src/styles.css`
- `.shots` grid 布局调整（左侧画布 400px → 自适应）

---

## 六、进度同步机制

### 6.1 IPC 推送（已有）

**主进程**：生成任务更新时推送 `CanvasProgress`
```typescript
export interface CanvasProgress {
  segmentId: string;
  phase: 'submit' | 'render' | 'download';
  percent: number;
  elapsedMs: number;
  note: string | null;
}
```

**渲染进程**：`CanvasView` 接收更新，传递给画布
```tsx
<ReactFlowBoard
  board={board}
  progress={progress}  // ← 实时进度
  onSelectSegment={setActiveId}
/>
```

### 6.2 节点状态更新

画布内部逻辑：
```typescript
useEffect(() => {
  if (progress && progress.segmentId) {
    // 找到对应节点，更新状态
    setNodes((nds) =>
      nds.map((node) =>
        node.id === progress.segmentId
          ? {
              ...node,
              data: {
                ...node.data,
                state: { text: '生成中', tone: 'run' },
                progress: progress.percent,
              },
            }
          : node
      )
    );
  }
}, [progress]);
```

---

## 七、测试策略

### 7.1 单元测试（可选）

```bash
# 测试注入接口
node src/features/canvas/adapters/test-inject.mjs

# 测试自动布局
node src/features/canvas/board/test-layout.mjs
```

### 7.2 集成测试

```bash
# 启动开发环境
npm run dev

# 打开画布视图
# 检查点：
# 1. 段落节点是否正确显示
# 2. 资产节点是否出现在右侧
# 3. 连线是否正确连接
# 4. 点击节点是否能打开详情面板
# 5. 生成任务时状态是否实时更新
```

---

## 八、风险与缓解

### 8.1 性能风险

**问题**：大项目（50+ 段落，100+ 资产）时渲染卡顿

**缓解**：
- React Flow 内置虚拟化（`onlyRenderVisibleElements`）
- 默认开启，支持上千节点
- M1 阶段节点数 < 100，无需特殊优化

### 8.2 布局冲突

**问题**：自动布局时节点重叠

**缓解**：
- 使用 React Flow 的 `getLayoutedElements` helper
- 或引入 `elkjs` / `d3-hierarchy` 做层次布局
- M1 采用固定间距布局，M2 再优化

### 8.3 状态同步延迟

**问题**：IPC 推送进度时，画布更新不及时

**缓解**：
- `useEffect` 监听 `progress` prop 变化
- 直接调用 `setNodes()` 强制更新
- 必要时使用 `useReactFlow().setNodes()` 绕过 React 调度

---

## 九、与文档决策的对照

### 9.1 符合 ADR #4「先选项目再适配」

- ✅ 选定 React Flow（MIT 许可证）
- ✅ 不选 tldraw（许可证风险）
- ✅ 不选 ComfyUI（GPL + Python 运行时）

### 9.2 符合 canvas-selection.md 第 9.3 节

- ✅ **界面形态**：无限画布（不做故事板视图）
- ✅ **技术承载**：主窗口渲染（WebContentsView 隔离留作 M2）
- ✅ **通信机制**：Electron IPC（已有 `CanvasProgress` 推送）
- ✅ **数据模型**：画布不建第二套后端（只做展示与交互）

### 9.3 符合第 7 节「落地要点」

1. ✅ **节点类型三种**：段落节点 + 资产节点（镜头节点留作 M2）
2. ✅ **注入接口固定**：`injectEpisode(board)`
3. ✅ **画布产物回写**：节点点击 → 选中段落 → 右侧详情面板
4. ✅ **生成不在画布里做**：画布只展示状态，执行走任务队列

---

## 十、下一步行动

### 立即执行

1. 安装依赖：`npm install @xyflow/react`
2. 创建目录结构：
   ```bash
   mkdir -p src/features/canvas/board/{nodes,edges,styles}
   mkdir -p src/features/canvas/adapters
   ```
3. 创建核心文件（按「五、实施步骤」顺序）

### 代码编写顺序

1. `adapters/inject.ts` — 注入接口（空壳）
2. `board/layout.ts` — 自动布局算法
3. `board/nodes/SegmentNode.tsx` — 段落节点
4. `board/nodes/AssetNode.tsx` — 资产节点
5. `board/ReactFlowBoard.tsx` — 画布容器
6. 修改 `renderer/CanvasView.tsx` — 集成画布
7. `board/styles/board.css` — 样式

### 验收标准

- [ ] 画布能正确显示段落节点（序号、标题、状态）
- [ ] 资产节点出现在右侧，连线正确
- [ ] 点击段落节点能打开右侧详情面板
- [ ] 生成任务时状态实时更新（「未生成」→「生成中」→「已生成」）
- [ ] TypeScript 编译通过（`npm run typecheck`）
- [ ] 开发环境运行正常（`npm run dev`）

---

## 附录：React Flow 核心 API

### A.1 基础用法

```tsx
import { ReactFlow, Node, Edge, useNodesState, useEdgesState } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

function Board() {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      fitView
    />
  );
}
```

### A.2 自定义节点

```tsx
function SegmentNode({ data }: NodeProps<SegmentNodeData>) {
  return (
    <div className="segment-node">
      <div className="segment-node__seq">{data.seq}</div>
      <div className="segment-node__title">{data.title}</div>
      <div className={`state state--${data.state.tone}`}>
        {data.state.text}
      </div>
    </div>
  );
}

const nodeTypes = {
  segment: SegmentNode,
  asset: AssetNode,
};
```

### A.3 节点位置更新

```tsx
import { useReactFlow } from '@xyflow/react';

function MyComponent() {
  const { setNodes } = useReactFlow();

  const updateNodeState = (nodeId: string, newState: any) => {
    setNodes((nds) =>
      nds.map((node) =>
        node.id === nodeId
          ? { ...node, data: { ...node.data, ...newState } }
          : node
      )
    );
  };
}
```

---

**计划制定**：Claude Opus 5.5  
**最后更新**：2026-11-20
