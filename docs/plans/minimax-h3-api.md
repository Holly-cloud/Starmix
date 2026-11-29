# 接入 minimax-h3 线上视频 API（规划）

> 状态：**P0 已实现并自检通过**（2026-11-29）；P1（参考音频）未开工
> 范围：创作画布的视频生成节点。成片页（`compose` 的 CanvasView）本次不改行为。
> 接口来源：Grsai `POST /v1/api/generate` 的 minimax-h3 接口（apifox `514679297e0`，2026-11-11 修订）。
> 节点地址：`https://grsaiapi.com`（全球节点，用户指定）。

---

## 〇、落地结果（2026-11-29）

| 层 | 落点 |
|---|---|
| 能力表 | `src/platform/video/models.mjs`（`VIDEO_MODELS` / `videoModelOf` / `normalizeVideoSettings` / `videoInputProblems`） |
| 组包 | `src/platform/video/h3-request.mjs`（`buildMinimaxH3Body`，`promptSkill:false`） |
| 后端分叉 | `videobackends-api.ts`：命中 h3 走新 body，其余模型原样 |
| 缩图 | `src/platform/core/image-upload.ts`（最长边 1280 / JPEG 82，失败退回原图） |
| 槽位规则 | `src/platform/canvas/edge-rules.mjs`，界面与主进程共用一份 |
| 迁移 | `0028_canvas_edge_slot.sql`（`creation_canvas_edges.slot`，老数据 NULL） |
| 界面 | 「服务与模型」两段式 + 时长滑块（1~模型上限，1080p 自动收到 10 秒）+ 「输入素材」按槽位分组；参数栏换行，不再撑出面板 |

实测（隔离库 + 假 Grsai）：

```
STARMIX_DB=… STARMIX_CONFIG_DIR=… STARMIX_MEDIA_DIR=… \
STARMIX_QA=canvas-h3 STARMIX_SHOT=.tmp/qa/canvas-h3.png npx electron .
```

结果：提交体 `model=minimax-h3 / resolution=768p / duration=10 / aspectRatio=landscape / promptSkill=false / images=2（data URL）`，
产物落盘、`creation_canvas_runs.status=succeeded`；`1080p + 15 秒` 在本机就被拦下（不耗额度）；
画布窗口节点渲染、参数面板与素材分组 `参考图 2/9 · 首帧 0/1 · 尾帧 0/1` 均可见。
截图：`.tmp/qa/canvas-h3.png`、`.tmp/qa/canvas-h3-slots.png`。

### 提示词转化（2026-11-29 追加）

h3 对提示词结构要求很硬，用户随手写的一段话直接提交基本出不来可用的片子。所以在节点上加一条「转化」：

- 入口：视频节点面板里提示词右下角。没转化时是「转化」，转化完成后变成「已转化」，点开是只读预览（可「重新转化」「清除」）。
- 指令：`src/features/creation-canvas/skills/h3-prompt/`，按官方 `h3-prompt-writing` 收敛成三项结构（T2VA / FL2VA / Ref2VA），由素材自动选模式：首尾帧 → FL2VA，有参考图 → Ref2VA，纯文本 → T2VA。
- 模型：新用途 `h3-prompt`（用途绑定里可单独指定），走 `chatText`，输出 4000 token 额度、180 秒超时。
- 落库：`h3Prompt` / `h3PromptFrom` / `h3PromptModel` / `h3PromptAt` 写进节点数据。`h3PromptFrom` 是「原文 + 时长 + 分辨率 + 画幅 + 素材数」的可读指纹，任一项变了旧结果即失效。
- 提交：有有效转化结果就**原样提交它**，不再拼项目风格；指纹对不上则直接报错，提示重新转化或清除，不会悄悄退回原文。
- 自检：`canvas-h3` 里起一个假语言模型，点「转化」→ 断言写回、预览可见、提交体等于转化结果、原文没有混进去。
- **看图**（2026-11-29 追加）：Ref2VA 要写清「这张图里有什么」，只给标签写不出东西。现在把参考图缩到 1280 后随消息发给模型（`chatText({ images })`）；模型不支持看图时按明确错误回落到纯文本，结果标「未看图」。
- **描述回存**：模型按 JSON 契约返回 `{prompt, references:[{label, description}]}`；来自资产库的图，其描述写入 `asset_images.h3_brief`（迁移 0029，另有 model/at）。下次同一张图再转化时，把这段描述作为「上次看图写下的描述，仅供参考」交给模型——描述角度可能不同，不能当定稿照抄。
- 自检同时断言：3 张图确实发给模型、资产图描述落库、第二次转化的请求里带上了这段历史描述。

P0 与规划的差异：**参考音频槽位先不露出**——P1 之前没有音频节点，列出来是个填不了的入口；
等 `local_audio` 落地后按 `grouped.has('audio')` 自然出现，规则与能力表已经就位。

---

## 一、接口事实（先钉死，方案都从这里推）

| 字段 | 约束 | 备注 |
|---|---|---|
| `model` | `minimax-h3` | 必填 |
| `prompt` | 字符串 | 必填；官方强调「专业提示词」，我们 H3 技能产出的就是成品 |
| `aspectRatio` | `landscape` / `portrait` | **没有 1:1** |
| `resolution` | `480p` / `768p` / `1080p` | 不是 720p |
| `duration` | 1–15 秒；**1080p ≤ 10 秒** | 整数 |
| `images` | 最多 **9 张**，base64 或 URL | |
| `audios` | 最多 **3 个**，base64 或 URL | |
| `firstFrame` / `lastFrame` | 二选一都不行，**必须成对**；与 `images`/`audios` **互斥** | 首尾帧模式 |
| `seed` | 整数 | 可选 |
| `promptSkill` | 默认 `true` | 会二次改写提示词 |
| `replyType` | `json` / `stream` / `async` | 我们用 `async` |
| 任务 | 生成 1–15 分钟，任务超时 2 小时；结果只保留 2 小时 | 轮询 `GET /v1/api/result?id=`，返回 `progress` 0–100 |

**没有视频入参。** 用户提到的「视频素材」在 minimax-h3 上不存在对应字段；画布不设视频槽位，等 API 加 `videos` 再补（模型能力表里留位置即可）。

**两种素材模式互斥**，不能既传参考图又传首尾帧：

```
参考模式：images ≤ 9 + audios ≤ 3（可只图、只音、或都有）
首尾帧模式：firstFrame + lastFrame（成对，且不能再带 images / audios）
```

---

## 二、现状与差距

| 现状 | 位置 | 差距 |
|---|---|---|
| 线上后端把 `images` 当唯一素材，无音频、无首尾帧 | `src/platform/video/videobackends-api.ts:56-68` | 需按模型分支组包 |
| `VideoRequest` 只有 `referenceImages` | `src/platform/video/videobackends.ts:16-27` | 需加 `audios` / `firstFrame` / `lastFrame` / `model` |
| 能力表只有「最长秒数 / 默认分辨率 / 画幅写法」 | `src/platform/video/caps.mjs:10-15` | 缺素材上限、可选分辨率、1080p 时长特例 |
| 画布视频节点只允许 1 条入边，硬报「只接收一个首帧」 | `main/canvas.ts:193`、`renderer/model/graph.ts:45` | 需多入边 + 槽位 |
| 边表没有槽位概念 | `db/migrations/0026_creation_canvas.sql:26-35` | 需 `slot` 列 |
| 素材节点只有图片（资产图 / 本地图） | 节点 kind 的 CHECK 约束 0026:16 | 音频需新增 kind（表重建） |
| 工具栏分辨率写死 `480p/720p/1080p`，时长 `5…30` 秒，比例含 `1:1` | `GeneratorToolbar.tsx:11-33` | 与 h3 三处冲突 |
| 运行前无条件弹「图片参考能力未核实」确认框 | `CreationCanvasWindow.tsx:303-311` | 已知能力后应免确认 |
| 上传体积：直接 base64 原图 | `videobackends-api.ts:56-58` | 9 张 2K 图会撑爆请求 |
| 轮询超时 20 分钟 | `videobackends-api.ts:26` | h3 单条就可能跑 15 分钟，留 30 分钟 |

---

## 三、方案

三层，各管一件事：**能力表（什么模型能收什么）→ 请求组装（怎么拼 body）→ 画布（素材与参数从哪来）**。

### 1. 模型能力表（新增 `src/platform/video/models.mjs` + `.d.mts`）

```js
export const VIDEO_MODELS = [{
  id: 'minimax-h3', label: 'MiniMax H3', vendor: 'grsai',
  match: /minimax[-_.]?h3/i,
  ratios: ['16:9', '9:16'],                    // 画布词表，提交时映射 landscape/portrait
  resolutions: ['480p', '768p', '1080p'],      // 第一个是默认
  maxSeconds: 15,                              // 时长用滑块，1~上限，不设预设档位
  resolutionMaxSeconds: { '1080p': 10 },
  inputs: { images: 9, audios: 3, firstLastFrame: true, modes: ['reference', 'frames'] },
  promptSkill: false,
}];
```

- `capsOf()` 保持返回原有三字段（`maxSeconds` / `resolution` / `ratioMode`），成片页行为不变；内部优先查这张表，未登记模型仍走旧正则兜底。
- 新增纯函数 `resolveVideoSettings({ nodeModel, providerModel, duration, resolution, aspectRatio })` → 返回**有效模型 + 允许项 + 回落结果 + 人话原因**。画布参数面板与主进程校验共用这一份，不各写一套。
- 回落规则：`720p → 768p`；`1:1 → 拒绝并提示改横/竖`；`1080p + >10s → 拒绝并提示降到 10 秒`；`>15s → 拒绝`。

### 2. 请求组装（新增 `src/platform/video/h3-request.mjs`）

- `buildMinimaxH3Body(input)` 纯函数，输出 `{model,prompt,aspectRatio,resolution,duration,images?,audios?,firstFrame?,lastFrame?,seed?,promptSkill:false,replyType:'async'}`。
- `promptSkill` **固定 `false`**：我们的 H3 提示词已按官方 guide 逐镜写好，再「优化」一次会改写台词和镜头顺序。
- `videobackends-api.ts` 分叉：命中 h3 → 走上面这条；其余模型 → 原 body 一字不改（wan / agnes 不受影响）。
- 图片先缩再传：新增 `platform/core/image-upload.ts`（`nativeImage` 缩到最长边 1280、转 JPEG q80）后再 `imageDataUrl`。音频走 `audioDataUrl`（`data-url.mjs` 补音频 MIME）。
- 超时：h3 提交 120 秒（9 张图上传慢）、总轮询 30 分钟；`check()` 在点生成时就拦数量与参数，不等提交后报错。

### 3. 画布：素材槽位与参数

**槽位是本次的结构核心。** 边不只是「连上了」，还要说明「连到哪个位置」：

| 槽位 | 接受 | 上限（h3） |
|---|---|---|
| `first` / `last` | 图片类节点 | 各 1，必须成对 |
| `image` | 图片类节点 | 9 |
| `audio` | 音频节点 | 3 |

- 迁移 `0028_canvas_edge_slot.sql`：`ALTER TABLE creation_canvas_edges ADD COLUMN slot TEXT`（存量 null，按源节点类型兜底成 `image`）。
- 迁移 `0029_canvas_audio_nodes.sql`：放宽节点 kind 的 CHECK，加 `local_audio`。SQLite 只能重建表（建新表→复制→删旧→改名→重建索引），迁移期间需 `PRAGMA foreign_keys=OFF`，且要真跑一次 `db:migrate` + `db:verify` 确认边没被级联删掉。
- 连接规则抽成 `src/platform/canvas/edge-rules.mjs`（纯逻辑，node 可测），**替换现有两份重复实现**：`renderer/model/graph.ts` 的 `compatibleKinds` 与主进程 `validateDocument` 里的同款判断。规则分两段：
  - 存盘时只校验**结构**（类型兼容、槽位合法、首尾帧成对、首尾帧与图/音互斥、同槽不重复）。**不校验数量上限**——否则用户换个服务，旧画布就存不进去。
  - 生成前按**有效模型**校验数量（9 / 3），报错文案带具体数字。
- 主进程 `runVideo()`：按 `slot` 把入边分成 `images / audios / firstFrame / lastFrame`，去掉 `files.length > 1` 那道拦截；快照里记 `model`、各槽数量、分辨率、时长，便于回看。
- 本地音频导入：`addCreationCanvasMedia(kind)` 复用现有复制逻辑（`addCreationCanvasImages` 收敛进来），白名单 `mp3 / wav / m4a`，单个 ≤ 20MB；媒体协议补 `m4a` MIME（`src/main/index.ts` 的 `MEDIA_TYPES`）。

### 4. 界面

- **「服务与模型」**：把工具栏现有的「生成服务」浮层拆成上下两段——服务、模型（`跟随服务` + 已核实模型）。选模型写入 `node.data.model`，不选则用服务里填的模型名。不新增第 8 个图标。
- **时长用滑块，不设预设**（2026-11-29 调整）：`1 ~ 模型上限` 的整数秒；`1080p` 时上限自动收到 10 秒并在浮层里写明原因。比例 `16:9 / 9:16`、分辨率 `480p / 768p / 1080p` 仍是选择题；h3 下不出现 `1:1`、`720p`。
- **「输入素材」面板**（替换现在的「参考图输入」）：按槽位分组，显示 `3/9`、`1/1` 这类计数；每条可改槽位或移除；空状态用正常字号一句话。拖线默认落位：有首尾帧模式且首帧空 → `first`，否则图片→`image`、音频→`audio`；落位冲突时给原因而不是静默丢弃。
- **视频节点左端点常开**（`CreationNode.tsx:52` 的 `incoming === 0` 去掉），上限交给连接规则。
- **右键菜单**加「导入本地音频」；`local_audio` 节点补图标、`NODE_KIND_LABEL`、minimap 颜色、预览（音频条 + 时长）。**P1 才做。**
- **运行确认框**：有效模型已登记且能力明确 → 不再弹「能力未核实」；未登记模型仍弹（`CreationCanvasWindow.runNode`）。

---

## 四、分期（每期可独立验收）

**P0 · 能出片**
能力表 + 节点级模型 + 参数与校验 + 多图（≤9）+ 首尾帧（边槽位 + 迁移 0028）+ h3 组包 + 缩图 + 超时。
不做音频节点，但 `slot` 列与槽位规则一次到位，P1 只加节点与导入，不再动表。

**P1 · 参考音频**
`local_audio` 节点（迁移 0029，重建 nodes 表放宽 kind CHECK）+ 音频槽 + 导入与预览 + 数量校验。
放这一期而不是 P0 的理由：重建表是本次风险最高的一步（边表有级联删除，迁移写错会连带删边），先把出片路径跑通、把结构稳定下来，再动库结构；且参考音频只是「音色/配乐参考」，不是 h3 出片的必要入参。

**P2 · 可选**
`seed`、`promptSkill` 开关、`usage.credits` 记进运行快照、把 wan-video / agnes-video 核实后登记进能力表。

---

## 五、测试与自检

| 层 | 内容 |
|---|---|
| `scripts/test/test-video.mjs` | 扩展：h3 能力（9 图 / 3 音 / 首尾帧互斥 / 1080p≤10s / 无 1:1）；`resolveVideoSettings` 回落（720p→768p、1:1、15s@1080p）；`buildMinimaxH3Body` 字段与 `promptSkill:false`。**现有那条「minimax 15 秒 / 768p」断言要跟着改，不能只是加新用例。** |
| `scripts/test/test-canvas-edges.mjs`（新，进 `npm test`） | 槽位归类、首尾帧成对、互斥、数量上限、存盘与生成两段校验的差异 |
| `db:verify` | 若加「边槽位列存在」这类查询，放 `db/lib/queries/` 并登记 |
| `test:structure` | 新增文件都在既有目录内，无新目录；仍要跑一遍确认没漏登记 |
| QA | `STARMIX_QA=canvas-h3`：本地假 Grsai 服务（`platform/render` 旁挂一个 fake），验证 9 图 3 音的提交体、参数回落、下载落库；截图写 `.tmp/qa/` |

---

## 六、风险与待实测

1. **9 张图的体积**：2K PNG 原图 base64 可达 20MB+。先缩图再传，接口真实上限未知，需要一次实测（9 张 1280 JPEG 约 3–5MB）。
2. **音频体积**：3 段音频的时长/大小上限官方没写，先按单段 ≤20MB、总 ≤40MB 拦，实测后再定。
3. **`promptSkill`**：默认 `true` 会二次改写提示词。固定 `false`，若实测出片质量差再考虑开放为开关。
4. **时长/分辨率组合**：1080p 只能到 10 秒，这个约束必须同时出现在界面与 `check()`，不能只在一处。
5. **任务结果 2 小时过期**：中断后再续跑（`existingTaskId`）必须在 2 小时内，过期要给明确文案。
6. **成片页**：本次不改，仍只传图片、仍按旧 body 走。能力表是共用的，后续要放开只是传参问题。

---

## 七、已定的决策（2026-11-29）

| # | 事项 | 结论 |
|---|---|---|
| 1 | 视频素材位 | **不做**。API 没有视频入参；槽位规则里留位置，将来有 `videos` 字段再加 |
| 2 | 音频期次 | **P1**。P0 先把出片跑通，重建表放到结构稳定之后 |
| 3 | 模型选择 | **节点级**（工具栏「服务与模型」）。切换只影响当前节点，同一画布可用不同模型。已确认 |
| 4 | 参数形态 | 比例与分辨率给选项，**时长用滑块**（1~模型上限；1080p 收到 10 秒），不设预设档位 |
| 5 | 节点地址 | `https://grsaiapi.com`（全球节点） |

模型选择两种做法的区别（当时没讲清，这里补上）：

- **服务级**：设置里「一个模型 = 一个视频服务」。想同时用 h3 和别的模型，就要建两个服务、同一把 Key 填两次；画布上选的是「服务」，服务名基本等于模型名。改动最小，但以后配置页会越堆越多，换模型也得回设置。
- **节点级（本次）**：设置里只建**一个** Grsai 服务，填一次 Key；画布视频节点的浮层里分两段——选服务、选模型，切换只影响这个节点。代价是节点数据多存一个 `model` 字段、参数校验按节点选的模型算（能力表本来就要有，这层不额外增加）。
- 两者不冲突：节点没选模型时回落到服务里填的模型名，等于服务级照旧可用。

---

## 八、配置步骤（不动代码也能先验）

密钥只进 `userData/secrets.json`，**不写进仓库、不写进任何文档**。

1. 设置 → 模型服务 → 视频 → 添加：生成方式「线上 API」，接口地址 `https://grsaiapi.com`，模型名称 `minimax-h3`，填入 API Key。
2. 保存后点「测试连接」；把它设为「当前视频服务」。
3. 画布视频节点选这个服务（P0 之后可直接在同一个服务里切模型）。

---

## 九、明确不做

- 视频素材槽位（API 无此字段）。
- 资产库新增「音频资产」类型（现有资产类型是角色/场景/道具，加类型是另一件事）。
- 自动探测服务支持哪些模型（Grsai 无模型列表接口，只能按能力表登记）。
- 批量出片、按段队列（画布一次一节点，行为不变）。
