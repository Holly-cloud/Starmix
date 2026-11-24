# Starmix 接入 ComfyUI —— 接入规格与实测报告

> 状态：**通道已打通，端到端验证通过**（2026-11-05）
> ComfyUI 是「视频」这一类 provider 下的**一种后端**，与线上视频 API 平级。
> 采集到的 ComfyUI 实况、真实工作流、UI→API 转换器实现，均在本文件与 `src/platform/comfy/comfy-ui-to-api.ts`。
> 
> **2026-11-24 剪枝**：工作流只剩内置一套（MiniMax H3 图生视频），清单 / 导入 / 槽位绑定 /
> 任意参数覆盖 / 节点详情页已删除。下文提到「槽位」「模板清单」「导入」的段落属于历史记录，
> 现状看 `src/platform/comfy/h3-i2v.ts` 与 `scripts/tools/build-h3-workflow.mjs`。

---

## 本机 ComfyUI 的配置步骤（2026-11-24 更新）

适用于 ComfyUI 与 Starmix 在同一台电脑、浏览器能访问 `http://127.0.0.1:8188/`。

1. 启动 ComfyUI，确认上述浏览器地址可访问。
2. 在 Starmix 的「设置 → 模型服务 → 视频模型 → + 添加」选择「视频 → 本地 ComfyUI」。
3. 名称填写「本机 ComfyUI」，连接方式选择「HTTP 直连（本机 / 局域网）」。地址默认 `http://127.0.0.1:8188`；若实际端口不同，填写浏览器正在使用的服务地址。
4. 点击「保存」，再在服务列表点击「测试连接」。有多个视频服务时，将它选为「当前视频服务」。
5. 加速模式与加速步数在「设置 → 视频工作流」里调：开启后走 Lightning LoRA 分支，步数用它；关闭时工作流自己走另一路（20 步）。

HTTP 直连无需 SSH 密钥、通用接口地址、模型名称或 API Key。原有 `user@host[:端口]` 配置会自动显示为「SSH 隧道」，可继续编辑使用。若连接另一台电脑，填写可从运行 Starmix 的电脑访问的服务地址；`127.0.0.1` 始终指运行 Starmix 的本机。

连接成功只说明服务可访问；实际能不能出片，取决于那台机器上有没有工作流要用的模型。本次自动化使用隔离的本机模拟服务，验证实际 HTTP / WebSocket 协议，不调用真实 GPU 或付费 API。

验证命令：`npm run test:comfy`（32 项）；`npm run build && npm run test:comfy-electron`（真实 Electron、preload / IPC、配置重读、连接测试、最小窗口可用性与加速设置落盘）；`STARMIX_QA=comfy`（假服务全链路）。

---

> **2026-11-24 起，工作流只剩一套。** 清单、导入、任意参数覆盖、槽位绑定、节点详情页都已移除；
> 内置的是 `resources/comfy-workflows/minimax_h3_i2v.json`（MiniMax H3 图生视频，24 节点），
> 由 `npm run workflow:build` 从 `design/comfy/minimax_h3_i2v.ui.json` 转出来。
> 生成时只写六处：提示词、时长、首帧图、画幅、加速模式、加速步数；其余参数照文件原样提交。
> 这套是图生视频，镜头没有首帧图会直接报错。

---
## 〇、视频后端的分层（先看这个）

「视频」是用途，「后端」是协议，两者分开：

```
ProviderKind = 'llm' | 'image' | 'video'      用途：这个服务干什么用
ProviderParams.videoBackend                     协议：怎么调用
    ├─ 'api'    线上视频模型 API（默认）——提交任务 → 轮询 → 下载
    ├─ 'comfy'  本地 ComfyUI —— HTTP 直连 / SSH 隧道 → 提交工作流 → WS 监听 → 取产物
    └─ 将来还能加别的协议，只改这一处
```

对应到代码：

| 文件 | 职责 |
|---|---|
| `src/platform/video/videobackends.ts` | 后端接口定义（`VideoBackend`） |
| `src/platform/video/videobackends-api.ts` | 线上 API 实现（原有 grsai 协议，行为不变） |
| `src/platform/comfy/videobackends-comfy.ts` | 本地 ComfyUI 实现 |
| `src/platform/video/videobackend-registry.ts` | 按 `videoBackend` 找实现；**加新协议只改这里** |
| `src/platform/comfy/comfy-tunnel.ts` | SSH 隧道生命周期 |
| `src/features/canvas/main/videogen.ts` | 只认后端接口，不关心底下是轮询还是 WebSocket |

**加一个线上视频厂商**：多数也是「提交 → 轮询 → 下载」，差别在提交体字段和结果字段名，那些差异集中在 `videobackends-api.ts` 里，不外泄。

**换一种新协议**（比如本地模型）：新写一个实现文件，在 registry 里登记一次，其余代码不用动。

### 可以同时存在多个视频服务

原来 `videogen.ts` 是 `find(kind === 'video')` 取第一个，只能有一个。现在配置里有 `videoProviderId`，用户在「设置 → 模型服务」里选当前用哪个。

- 老配置没有这个字段 → 自动用第一个视频服务顶���，升级不丢配置
- 指向的服务被删了 → 下次读配置时自动退回第一个

---

## 一、实测环境

| 项 | 实测值 |
|---|---|
| ComfyUI 版本 | **0.43.2**（frontend 要求 1.57.4，已装 1.59.0.dev2） |
| 运行位置 | 宿主机的 **WSL2 Ubuntu 26.04.1** 内，ComfyUI Desktop 2.1.8（AppImage） |
| ComfyUI 路径 | `/home/holly/ComfyUI-Installs/ComfyUI_Name/ComfyUI` |
| 监听地址 | `127.0.0.1:8188`（**仅 WSL 内回环**，外部直连不通） |
| Python / PyTorch | 3.13.12 / 2.12.1+cu130（venv 在 `.venv`） |
| GPU | NVIDIA GeForce RTX 4070，VRAM 12.88 GB（12GB 级别） |
| 系统内存 | 16.68 GB |
| 节点总数 | **1029** |
| 输入目录 | `/home/holly/ComfyUI-Shared/input` |
| 输出目录 | `/home/holly/ComfyUI-Shared/output`（Windows 侧快捷方式：`\\wsl.localhost\Ubuntu\home\holly\ComfyUI-Shared\output`） |
| 模型目录 | `D:\Comfy_Models\{COLL_MiniMax-H3, COLL_Qwen-Image-2.1, COLL_FireRed-Image-Edit-1.1, COLL_WeiFenLei}` |

**模型路径配置**：`/home/holly/.local/share/comfyui-desktop-2/instance-model-paths/inst-1793193267798.yaml`

---

## 二、连接方式（唯一可行路径）

ComfyUI 只听 `127.0.0.1:8188`，且宿主 Windows 侧能通过 WSL 转发访问（实测 `HOST_TO_WSL_8188=200`）。
**因此走 SSH 隧道，无需开放任何 ComfyUI 入站端口。**

```
本机 172.24.155.178  ──ssh -L 18188:127.0.0.1:8188──▶  宿主 1-11（172.24.144.1）──▶ WSL 127.0.0.1:8188
```

隧道命令（**不要用 8188 端口**，避免与 ComfyUI 默认端口混淆；Starmix 配置里用 18188）：

```bash
ssh -N -L 18188:127.0.0.1:8188 \
    -o ServerAliveInterval=30 \
    holly@1-11
```

验证：

```bash
curl --noproxy '*' http://127.0.0.1:18188/system_stats
```

> **注意**：本机设了 `http_proxy` 环境变量，直连 localhost 必须带 `--noproxy '*'`，否则会被代理劫持返回 502。
> Starmix 内部走 `fetch`/http 客户端时，同样要保证 localhost 不走代理。

### 凭据

- 密钥：`~/.ssh/id_ed25519`（ed25519，已加入 `known_hosts`）
- 账号：`holly@1-11`（**写主机名，不要写 IP**，见下）
- 宿主默认 shell 是 **cmd.exe**，远程命令要用 cmd 语法（`dir`、`type`、用 `&` 串联），不是 bash

---

### 直连还是走隧道

「ComfyUI 地址」这一栏有两种写法，Starmix 自动判断：

| 写法 | 行为 | 什么时候用 |
|---|---|---|
| `holly@1-11` | 起 SSH 隧道，本机连 `127.0.0.1:18188` | ComfyUI 只听 `127.0.0.1:8188`，外部连不上（**本机情况**） |
| `holly@1-11:2222` | 同上，但 SSH 走非标准端口 | 同上 |
| `http://127.0.0.1:8188` | 直连，不起隧道 | ComfyUI 跑在本机，或已经用端口转发暴露出来 |

隧道端口固定用 18188（不用 8188），免得和「ComfyUI 就跑在本机」的情况混淆。

### 地址写主机名，不要写 IP

Hyper-V 的虚拟交换机会随宿主的网络环境重新分配网段，宿主 IP 会变（实测从 `172.20.128.1` 变成 `172.24.144.1`），
但 Hyper-V 给宿主的**主机名不变**，它由虚拟交换机的 DNS 代理解析（`1-11` 与全名 `1-11.mshome.net` 等价，写短名即可）。

所以「SSH 地址」填 `holly@1-11`。写 IP 的后果：网段一变就连不上，而且旧版报错会误报成「SSH 隧道连上了但端口没通」，
把排查方向引到远端的 ComfyUI 上——实际是主机根本不可达。

换主机名/换主机后第一次连接，新版会自动接受新的主机密钥（`StrictHostKeyChecking=accept-new`）；
若对方密钥真的变了（换机或重装），仍会拒绝并提示先在终端核对指纹。

## 素材位与上限

H3 这几个输入都是「可增长的组」（`COMFY_AUTOGROW`），能接多少由模型定，工作流留再多也只按上限生效：

| 组 | 接什么 | 上限 | 加载节点 |
|---|---|---|---|
| `ref_images` | 参考图 | **9** | `LoadImage` |
| `ref_videos` | 参考视频的帧（24fps，2–15 秒） | **3** | `LoadVideo` → `GetVideoComponents` 的 IMAGE 输出 |
| `ref_video_audios` | 随视频一起送的原声 | 与视频同序号 | 同上，取 AUDIO 输出 |
| `ref_audios` | 独立参考音频 | **3** | `LoadAudio` |

判定写在 `src/platform/comfy/comfy-media.ts`：从消费方往回走到加载节点，把「自己又被别人引用」的中间节点（如 `GetVideoComponents`）筛掉，只留末端消费方。素材位与上限显示在工作流详情顶部，格式是「图片 9/9 · 视频 3/3 · 音频 3/3」——前一个数是工作流留了几个位置，后一个是模型上限。

没有素材的位置会在提交前整段摘掉：删掉消费方那几条输入，再从输出节点往回剪掉走不到的节点。不摘的话，作者留在工作流里的文件名（如 `mecha_dragon_lightning.png`）会让 ComfyUI 整份拒绝（400 `prompt_outputs_failed_validation`）。

## 三、API 契约

### 3.1 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/system_stats` | 探活：版本、GPU、内存、Python/PyTorch |
| `GET` | `/object_info` | 全部节点定义（1029 个，约 2MB JSON） |
| `GET` | `/queue` | 队列状态 |
| `POST` | `/upload/image` | 上传图片，multipart 字段名 `image`，返回 `{name, subfolder, type}` |
| `POST` | `/prompt` | 提交工作流，body `{prompt, client_id}`，返回 `{prompt_id, number, node_errors}` |
| `GET` | `/history/{prompt_id}` | 执行结果与产物清单 |
| `GET` | `/view?filename=&subfolder=&type=` | 取产物二进制（`type` 取 `output`/`temp`/`input`） |
| `WS` | `/ws?clientId={uuid}` | 进度事件流 |

### 3.2 一次调用的完整时序（已实测跑通）

```
1. POST /prompt  { prompt: <API格式工作流>, client_id: <uuid> }
   → { prompt_id: "3ccd9cd7-...", number: 0, node_errors: {} }

2. WS  /ws?clientId=<同一个 uuid>
   收到 executing 事件，data.node 为 null 表示整图跑完
   （不要等 status 事件，那是队列状态不是执行状态）

3. 轮询 GET /history?max_items=50
   等自己的 prompt_id 出现在返回里，取它的 outputs
   ⚠️ WS 报完成时 history 里还没这条记录，实测要再等几十秒，必须轮询

4. GET /view?filename=..&subfolder=..&type=..
   → 产物文件
```

**关键坑（都是实测踩出来的，务必遵守）**

1. `client_id` 在 `/prompt` 与 `/ws` 两处**必须是同一个 uuid**，否则收不到自己的进度事件。
2. 完成判定是 `type === "executing" && data.node === null`。
3. `MarkdownNote` 这类纯注释节点不在 `object_info` 里，提交前要剔除，否则报 `unknown node type`。
4. 提交响应里的 `node_errors` 必须检查——它是空对象才算提交成功。
5. **`/history/{prompt_id}` 单条查询在 0.43 上返回空响应**（长度 0），只能用 `/history` 全量查询再自己按 pid 挑。
6. **WS 报完成 ≠ history 里已有记录**。实测两者差几十秒，查一次就放弃必然拿空，必须轮询等待。
7. **视频产物在 `images` 数组里**，不是 `videos`——ComfyUI 的 `SaveVideo` 节点也往 `images` 放。
   判别要看 `metadata.kind === "video"`，只看数组名或文件名后缀都会漏。
   顺带：`metadata` 里还有 `width` / `height` / `duration` / `fps`，可以直接填进 `outputs` 表。
8. `type` 传 `output`；视频在 `video/` 子目录下，`subfolder` 要一起传。

### 3.3 实测耗时参考（RTX 4070 12GB）

| 阶段 | 耗时 |
|---|---|
| CLIP/文本编码 | 约 93s（首轮，含模型加载） |
| 采样（KSampler） | 约 183s |
| VAE 解码 + 存盘 | 约 10s |
| **渲染总计** | **约 290s** |
| WS 完成 → history 出现记录 | 再等几十秒 |

首轮最慢，因为 GGUF 模型要从磁盘加载。Starmix 的任务队列要按分钟级超时来设，不能按秒。

---

## 四、工作流格式：UI → API 转换（核心难点）

ComfyUI 桌面版存的是 **UI 格式**，`POST /prompt` 只吃 **API 格式**。
转换器已实现：`src/platform/comfy/comfy-ui-to-api.ts`

### 4.1 UI 格式结构

```jsonc
{
  "nodes": [ { "id": 13, "type": "ResolutionSelector", "inputs": [...], "widgets_values": [...] } ],
  "links": [ [linkId, originId, originSlot, targetId, targetSlot, type] ],   // 数组格式
  "definitions": { "subgraphs": [ { "id": "<uuid>", "nodes": [...], "links": [...] } ] }
}
```

### 4.2 API 格式结构

```jsonc
{
  "13": {
    "inputs": { "aspect_ratio": "3:4 (Portrait Standard)", "megapixels": 2 },
    "class_type": "ResolutionSelector",
    "_meta": { "title": "..." }
  }
}
```

连线写成 `["上游节点ID", 输出口序号]`。

### 4.3 转换必须处理的三个坑

**坑 1：子图（subgraph）必须摊平**

UI 里子图是一个 `type` 为 UUID 的节点（例：`1db9ada8-0f48-4990-95fc-9df56969dd2d`），
真实节点在 `definitions.subgraphs` 里。API 格式没有子图概念，必须摊平 + 重接线。

子图有两个**虚拟节点**（不在 `sg.nodes` 里）：

| 虚拟节点 | 角色 | 识别方式 |
|---|---|---|
| `-10` | 入口 | link 的 `origin_id === -10`，`origin_slot` = 该输入在 `sg.inputs` 里的序号 |
| `-20` | 出口 | link 的 `target_id === -20`，`origin_id` = 内部产出节点 |

另外：**子图内部的 links 是对象格式**，父级是数组格式：

```
子图 link: { id, origin_id, origin_slot, target_id, target_slot, type }
父级 link: [ linkId, originId, originSlot, targetId, targetSlot, type ]
```

摊平后内部节点 ID 要加前缀（如 `sg1db9ada8_187`）防撞号。

**坑 2：`widgets_values` 的对齐不是按 object_info 声明顺序**

`widgets_values` 是扁平数组，只含「有 widget 的输入」的值，
顺序对应节点 `inputs` 数组中带 `widget` 标记的项——**不是** `object_info` 里的 required/optional 顺序。
已连线的输入在 `widgets_values` 里**仍占一位**（值被忽略，但位置要跳过）。

**坑 3：`control_after_generate` 字段占两个位置**

seed 类字段在 `object_info` 里带 `control_after_generate: true`，
在 `widgets_values` 里占**两格**：值本身 + 控制后行为（`"fixed"` / `"increment"` / ...）。

例：`KSampler` 的 `widgets_values: [43, "fixed", 40, 4, "euler", "simple", 1]`
→ `seed=43`（占 43 + "fixed"）、`steps=40`（来自 ComfySwitchNode 连线，此处被覆盖）、
`sampler_name="euler"`、`scheduler="simple"`、`denoise=1`

若不处理这个错位，`sampler_name` 会拿到 `4`、`scheduler` 拿到 `"euler"`，能提交但出图是错的。

### 4.4 转换器 API

```ts
import { uiToApi, findPromptNode, findImageInputNodes, findOutputNodes } from './comfy-ui-to-api';

const { api, warnings } = uiToApi(uiJson, objectInfo);  // objectInfo 可选，用于类型校验
```

- `warnings` 列出类型不符的节点（如未知节点类型），不抛异常，避免卡死整条流水线
- `findPromptNode(api)` → 找提示词节点（按字段名语义匹配，排除 negative）
- `findImageInputNodes(api)` → 找图片输入节点
- `findOutputNodes(api)` → 找输出节点

### 4.5 槽位化建议

Starmix 不该硬编码节点 ID。宿主那套 `findPromptNode` / `findMediaNode` / `findFieldNode`
的思路（按**字段语义**找节点）比硬编码更稳。
建议在工作流模板配置里声明槽位 → 字段名的映射，例如：

```jsonc
{
  "slots": {
    "prompt":  { "match": "prompt|text", "exclude": "negative" },
    "image":   { "classType": "^LoadImage" },
    "seed":    { "match": "seed" },
    "width":   { "match": "width" },
    "height":  { "match": "height" },
    "duration":{"match": "duration|length|frames" }
  }
}
```

---

## 五、宿主已有的 6 份真实工作流

位置：`/home/holly/ComfyUI-Installs/ComfyUI_Name/ComfyUI/user/default/workflows/`

| 文件 | 用途 | 节点数 | 关键节点 |
|---|---|---|---|
| `image_qwen_image_2_1_t2i.json` | 文生图（Qwen-Image 2.1） | 16 | TextEncodeQwenImage21 / TextGenerate / ComfySwitchNode |
| `image_qwen_image_2_1_image_edit.json` | 图生图/图像编辑 | 19 | TextEncodeQwenImage21 / PreviewAny |
| `image_firered_image_edit1_1.json` | FireRed 图像编辑 1.1 | 7（子图内 20） | UnetLoaderGGUF / CLIPLoaderGGUF / 子图 |
| `video_minimax_h3_t2v.json` | MiniMax H3 文生音视频 | 6 | MiniMaxH3* |
| `video_minimax_h3_r2v.json` | MiniMax H3 参考图生视频 | 28 | — |
| `Unsaved Workflow.json` | 草稿 | — | — |

> ⚠️ **内容提示**：其中部分工作流的提示词含成人内容，**含涉及未成年人的性化描述**。
> 已确认这类内容**未被执行**（我只跑了 `image_firered_image_edit1_1`）。
> 把这些工作流接入 Starmix 前，请先自行确认内容合规边界；
> Starmix 侧应加提示词内容过滤，不应直接执行任意外来工作流。

### 已装模型清单（来自 `/object_info`）

| 节点 | 可选值 |
|---|---|
| `UNETLoader.unet_name` | `PinkCherry_h3_fl2va_int8_convrot_v0.3-alpha.safetensors`、`minimax_h3_fl2va_pruned_int8_convrot.safetensors`、`minimax_h3_ref2va_pruned_int8_convrot.safetensors`、`qwen-image-2.1-UC-fp8.safetensors` |
| `CLIPLoader.clip_name` | `qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors`、`qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors`、`qwen3vl_8b_int8_convrot.safetensors` |
| `VAELoader.vae_name` | `minimax_h3_audio_vae_fp32.safetensors`、`minimax_h3_video_vae_fp16.safetensors`、`minimax_h3_video_vae_int8_convrot.safetensors`、`qwen_image_2.1_vae_bf16.safetensors`、`qwen_image_vae.safetensors`、`pixel_space` |
| `CheckpointLoaderSimple.ckpt_name` | **空**（没装整包 checkpoint，全是拆分模型） |

GGUF 模型（在子图里用的，不在 object_info 的枚举里，需从工作流读）：
`FireRed-Image-Edit-1.1-transformer-q4_k_m.gguf`、`qwen2.5-vl-7b-instruct-q8_0.gguf`

### 5 份工作流的槽位特征（转换后实测）

| 工作流 | 节点数 | 提示词槽位 | 图片输入 | 输出节点 |
|---|---|---|---|---|
| `image_firered_image_edit1_1` | 25 | `sg1db9ada8_187.prompt` | 4 张 | `9:SaveImage` |
| `image_qwen_image_2_1_image_edit` | 19 | `516.prompt` | 2 张 | `461:SaveImageAdvanced` / `513:PreviewAny` |
| `image_qwen_image_2_1_t2i` | 16 | **无直接 prompt 槽**（见下） | 无 | `461:SaveImageAdvanced` / `492:PreviewAny` |
| `video_minimax_h3_r2v` | 27 | 无 | 2 张 | 无（走 comfy-agent） |
| `video_minimax_h3_t2v` | 23 | `sg79dd8a95_131.prompt` | 无 | 无（走 comfy-agent） |

> `image_qwen_image_2_1_t2i` 是**两段式提示词**：
> `PrimitiveStringMultiline 495`（系统提示词 10308 字）→ `TextGenerate 491`（LLM 改写）
> → `TextEncodeQwenImage21 485`。
> 也就是说它在 ComfyUI 内部自己跑了一轮 LLM 改写，外部提示词是喂给 491 的 `prompt` 字段。
> **Starmix 接入时要区分两种工作流**：
> - 直连型（有 `*.prompt` 文本槽）→ 直接填字符串
> - 改写型（有 `TextGenerate` 节点）→ 要么让 ComfyUI 自己改写，要么绕过它直接接 `TextEncode*` 节点
>
> 另两个 MiniMax 视频工作流的输出不走 `SaveImage`/`VHS_VideoCombine`，而是走 comfy-agent，
> 产物取回路径与图像工作流不同，接入时要单独确认。


### 宿主桌面上的相关资产

- `D:\Data_1-11\分镜` —— 分镜相关
- `桌面\任务单-H3.txt` / `迭代-H3.txt` / `任务单-探查.txt` / `任务单-改进.txt` —— H3 迭代的任务定义
- `桌面\各种有用的记录.txt`、`账本.txt` —— 记录
- `D:\Data_1-11\一台干净的虚拟机` —— 纯净环境快照（`pure` / `v` / `快照` 三层）

---

## 六、Starmix 侧接入设计

1. **新增 provider kind `comfy`**。与现有 `llm` / `image` provider 并列：
   ```jsonc
   { "id": "prv_xxx", "kind": "comfy", "name": "本地 ComfyUI",
     "baseUrl": "http://127.0.0.1:18188",     // 隧道本地端口
     "model": "image_qwen_image_2_1_t2i",      // 工作流模板 id
     "params": { "sshHost": "holly@1-11", "sshPort": 22 } }
   ```
2. **隧道由 Starmix 管理**：主进程检测 `baseUrl` 不通时，尝试拉起 `ssh -N -L ...` 子进程。
   密钥读 `~/.ssh/id_ed25519`，不要把私钥内容写进配置文件。
3. **不抢队列**（沿用 `canvas-selection.md` 结论）：Starmix 只做
   「提交 → 监听 → 取回产物 → 落 `outputs` 表」，调度仍在 Starmix 队列。
4. **工作流模板存 API 格式**（不是 UI 格式），因为模板要直接提交。
   UI→API 转换器只在「用户导入 UI 工作流」时用一次。
5. **连接测试按钮**：照搬更新面板的做法——调 `/system_stats` + `/object_info`，
   报告版本、GPU、节点总数，以及模板里缺的节点/模型。
6. **超时按分钟级**：实测单张图 290 秒，任务队列默认超时至少 10 分钟。
7. **产物回写**：走现有 `outputs` 表，不新增存储层。

---

## 七、落地状态

### 已完成（2026-11-05）

- [x] `src/platform/video/videobackends.ts`：后端接口 `VideoBackend`
- [x] `src/platform/video/videobackends-api.ts`：线上 API 实现（**原 grsai 行为不变**，只是换了壳）
- [x] `src/platform/comfy/videobackends-comfy.ts`：ComfyUI 实现（提交 → WS → 等 history → 取产物）
- [x] `src/platform/video/videobackend-registry.ts`：注册表，**加新协议只改这里**
- [x] `src/platform/comfy/comfy-tunnel.ts`：SSH 隧道（错误提示会翻译 ssh 的 stderr，不再只报退出码 255）
- [x] `src/platform/contract.ts`：`VideoBackend` 类型、`ProviderParams` 三个新字段、`videoProviderId`、IPC
- [x] `src/platform/config/config.ts`：参数校验与迁移（老配置自动用第一个视频服务顶���）
- [x] `src/features/canvas/main/videogen.ts`：改成只认后端接口
- [x] 设置页：视频服务可选（原来只能有一个）、ProviderDialog 加「生成方式」选择与 ComfyUI 专属字段
- [x] `scripts/tools/smoke-comfy.mjs`：冒烟脚本
- [x] **端到端验证通过**：MiniMax H3 视频工作流，产物 567475 字节 mp4，耗时 618 秒

### 已完成（2026-11-06 续）

- [x] `src/platform/comfy/comfy-workflows.ts`：工作流模板管理（清单、导入、删除）
- [x] `src/platform/comfy/comfy-client.ts`：协议细节（直连地址判断、拉节点定义、拉版本）
- [x] `src/platform/comfy/comfy-manager.ts`：对外编排（导入时自动找 ComfyUI 连上去拿节点定义）
- [x] `src/platform/comfy/fake-comfy.ts`：假 ComfyUI 服务（含手写 WebSocket 服务端）
- [x] 设置页新增「工作流」标签页：清单、导入、删除；内置模板不显示删除按钮
- [x] ProviderDialog 的「工作流」从手填改成下拉（不用再靠猜模板名）
- [x] **支持直连地址**：填 `http://host:port` 就直连，不套 SSH 隧道
- [x] `src/platform/qa/qa.ts` 增加 comfy 自检：假 ComfyUI 跑通 23 项，不依赖真机
- [x] 应用退出时关掉隧道（`stopTunnel()` 已接到 `before-quit`）

### 待做

- [ ] 提示词内容过滤（针对导入的外来工作流）——**用户明确说由他本人把关，暂不做**
- [ ] 分段关联参考图（参考图现在挂在资产上，`videogen.ts` 传的是空数组；
      ComfyUI 后端的上传与填充已就绪，接上就能用）

### 工作流文件放哪

```
%APPDATA%/starmix/comfy-workflows/<id>.json     ← API 格式，Starmix 直接提交
```

UI 格式只在导入时转换一次，转换完就存 API 格式。

### 工作流可视化与槽位绑定

「设置 → 工作流」点「查看参数」能展开一份工作流的完整结构：

- **参数填到哪里**——每一类参数（提示词 / 负提示词 / 时长 / 画幅 / 宽 / 高 / 参考图 / 随机种子）
  都列出来，下拉里是这份工作流里所有可能的位置，选中即绑定
- **节点结构**——按「模型 / 提示词 / 采样 / 输出 / 其他」分组，每个节点列出它的参数与连线来源

**为什么要有这个**：槽位识别是按字段语义猜的（`prompt|text|positive` 匹配第一个），
工作流里有多个同类槽位时，猜错哪个就出不了对的画面，而且事先看不出来。
现在识别结果摆在界面上，猜错了当场就能改。

**规则本体在 `src/platform/comfy/comfy-slots.ts`**，界面展示与生成时填值共用这一份——
所见即所得，不会出现「界面显示填 A、实际填 B」。

**绑定存在哪**：`<id>.slots.json`，跟工作流并排（`%APPDATA%/starmix/comfy-workflows/`）。
不塞进工作流本身，因为工作流必须是纯 API 格式才能提交给 ComfyUI。

**识别的评分规则**：提示词类按字段名打分（`positive` > `prompt` > `caption` > `text`），
标题里带「系统」「改写」的减分（那多半是中间步骤不是最终提示词）。
实测 FireRed 那份工作流有两个 `prompt` 槽，规则正确选了带 `(Positive)` 的那个。

### 参考图

- ComfyUI 的 `LoadImage` 要的是「已经存在于它 input 目录里的文件名」，
  所以本地路径要先 `POST /upload/image` 传过去（multipart，字段名 `image`）。
- 上传代码在 `comfy-client.ts` 的 `uploadComfyImage()`。
- **但目前分段本身没有关联参考图**（`videogen.ts` 里 `referenceImages` 传的是空数组，
  参考图挂在资产上）。所以后端能力已就绪，等分段接上参考图就能直接生效。

### 怎么导入

「设置 → 工作流 → 导入工作流」，选一个 JSON 文件。两种输入都收：

- **API 格式**（顶层是 `{ "1": { class_type, inputs } }`）→ 原样存
- **UI 格式**（顶层有 `nodes` 数组，ComfyUI 桌面版导出的那种）→ 先转成 API 格式再存

转 UI 格式**必须**有 ComfyUI 的节点定义（`/object_info`）：`widgets_values` 的对齐顺序、
`control_after_generate` 的双占位都靠它才准。所以导入这一步会自动连上 ComfyUI——
连的方式从配置里找那个 ComfyUI 视频服务（SSH 隧道或直连都行）。

导入时顺带会剔掉 `MarkdownNote` 这类纯注释节点：它们不在 `object_info` 里，
留着提交给 ComfyUI 会被拒。

现在已有两份（从宿主转过来的）：

| id | 类型 | 节点数 |
|---|---|---|
| `image_firered_image_edit1_1` | 图像编辑（FireRed） | 25 |
| `video_minimax_h3_t2v` | 文生音视频（MiniMax H3） | 23 |

---

## 附：本次探测用到的命令备忘

```bash
# 隧道
ssh -N -L 18188:127.0.0.1:8188 holly@1-11

# 探活
curl --noproxy '*' http://127.0.0.1:18188/system_stats
curl --noproxy '*' http://127.0.0.1:18188/object_info -o object_info.json

# 在宿主上进入 WSL
ssh holly@1-11 "wsl.exe -d Ubuntu -- bash -lc \"ls /home/holly/ComfyUI-Shared/output\""

# 取工作流（在宿主上打包再拉回，避免中文路径转义）
ssh holly@1-11 "wsl.exe -d Ubuntu -- bash -lc \"cd <wf_dir> && tar cf - *.json\"" | tar xf -
```
