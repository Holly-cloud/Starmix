# 云接入规划：生成记录上报、更新分发与密钥托管

> 状态：部分已决（§9 第 3、4 条），其余待作者拍板，未改任何产品代码。2026-12-11。基线版本 `0.1.4-0.hotfix.10`（`package.json:3`）。
> **P1 暂缓**：等仓库里当前未提交的 asset / creation-canvas 改动落地后再开工。
> 前提（已拍板）：服务器上的生成记录只留「计费与排障用得上的元数据」，不留创作内容。
> 本文与写作工作台共用一套服务端与接口契约，客户端代码不共用。

## 0 结论

1. 上报是一张**白名单投影**，不是整条 job 序列化。`jobs.input_json` 里 prompt 是明文（`src/features/compose/main/video-gen.ts:980`），投影函数逐字段取值；服务端 schema 再拒一次非白名单键。
2. **统一主键就用 `jobs.id`**（`job_<uuid>`）。三处落库点里成片与资产出图已经在用它，画布只差补一行 jobs —— `0027` 已备好 `target_type='creation_canvas_node'`。不需要新表，不需要改列。
3. 上报是旁路：本地 outbox 表 + 后台退避重发。生成本身与「服务器收没收到」解耦，服务端收不到时本机记录照样完整。
4. 接口沿用写作工作台的形状：`POST /v1/generations`，Bearer + `Idempotency-Key`，统一错误体，`app` 从 token 取而不是客户端自报。
5. 另两项只差收尾：更新分发缺「公网前缀 + https 默认端口 + latest.yml 上传后回读校验」；密钥托管在 `src/platform/config/` 内加云端来源，`loadSecrets()` 形状不变，两条消费线一行不改。

不做：不加依赖、不做服务端界面、不做批量导出、不动 LLM 调用链的现有行为。

## 1 现状核对（与上一轮简报的出入）

| 简报说法 | 代码事实 | 影响 |
|---|---|---|
| `creation_canvas_runs` 存在但全仓无 INSERT | 产品代码确实没有；唯一一处 INSERT 在 `db/verify.mjs:91`（验证脚本）。但该表 `job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id)`（`db/migrations/0026_creation_canvas.sql:39`） | 画布要落库不是「插一行」，得先有 jobs 行。这决定了主键方案（§3） |
| 画布视频只写 `logs/ai-canvas/<requestId>.log` | 成立。日志已含 providerName / baseUrl / model / nodeId / 阶段 / 任务号 / 错误，**不含 prompt 与 key**（`src/features/creation-canvas/main/ai-canvas-jobs.ts:3,50`） | 日志内容已经接近白名单，可直接作为投影的第二来源 |
| 三处各记一半 | 成立，且更碎：成片 jobs+outputs（`video-gen.ts:965,1085`）、资产出图只有 jobs 无 outputs（`src/features/asset/generate/main/image-gen.ts:149`）、画布只有日志、LLM 完全无记录 | 白名单要按「来源」写，不能假设都来自 outputs |
| jobs 有 `error_code` 列 | 列存在（`0001_init.sql` jobs 定义），当前无人写，失败只写 `error_message` | 上报的 errorCode 正好落这列，0 迁移 |

## 2 可上报字段白名单

**判据一句话**：能用来计费与排障的可以上云；能还原创作内容的留本地。

### 2.1 可以上云

| 组 | 字段 | 例 | 用途 |
|---|---|---|---|
| 标识 | `generationId` | `job_0192…` | 幂等键、跨端对账 |
| | `schema` | `1` | 契约演进 |
| | `app` | `starmix` | 与写作共用服务端时区分产品（以 token 为准） |
| | `surface` | `compose_segment` / `studio_canvas` / `asset_image` | 区分三处落库点 |
| 客户端 | `clientVersion` | `0.1.4-0.hotfix.10` | 排障按版本召回（原样上报，不改写预发布串） |
| | `platform` | `win32-x64` | 排障 |
| 服务 | `serviceId` | `prv_…` | 本机服务 id，反推不出密钥 |
| | `serviceName` | `可灵` | 计费口径 |
| | `backend` | `api` / `comfy` / `newapi` / `buliang` | 排障 |
| | `model` | `kling-v2` | 计费口径 |
| | `host` | `api.klingai.com` | 排障（**只到 host**：无协议、无路径、无查询串、非内网地址） |
| 参数 | `durationSeconds` / `resolution` / `aspectRatio` | `20` / `1080p` / `16:9` | 按秒计费 |
| | `width` / `height` / `sizeBytes` | `1080` / `1920` / `8123456` | 排障、容量 |
| | `imageSize` / `referenceImageCount` | `2K` / `2` | 按张计费、排障 |
| 结果 | `status` | `succeeded` / `failed` / `cancelled` | 计费确认 |
| | `errorCode` | `vendor_rejected` / `timeout` / `network` / `app_exit` / `cancelled` | 归一化枚举，不是原文 |
| | `httpStatus` | `400` / `503` | 排障 |
| | `vendorTaskId` | 厂商任务号 | 与厂商对账 |
| 耗时 | `queuedMs` / `generateMs` / `downloadMs` / `totalMs` | `120` / `84000` / `2100` | 看出哪一段慢 |
| 计费 | `unit` / `units` | `second` / `20` | 服务端算钱，客户端只报用量 |
| 引用 | `projectTag` | `prj_7f3…`（本机随机生成，与项目名无关，删项目即失效） | 按项目统计而不暴露项目名 |
| | `episodeSeq` / `segmentSeq` | `3` / `2` | 数字定位，不含标题 |
| 场合 | `channel` | `packaged` / `dev` | 排除开发噪声 |

### 2.2 必须留本地

| 内容 | 位置 | 理由 |
|---|---|---|
| 提示词原文（`prompt` / `stylePrompt` / H3 提示词） | `jobs.input_json`、`outputs` 工作流快照 | 能还原创作内容 |
| 剧本、小说、章节正文 | `episodes.script_text`、`chapters.content`、`source_documents.raw_text` | 同上 |
| 分镜文本（`action` / `dialogue` / `sfx` / `shots.prompt`） | `shots` | 同上 |
| 参考图与成片字节 | `media/` | 同上 |
| `local_path` | `outputs.local_path` | 本机目录结构，无上报价值 |
| `remote_url` | `outputs.remote_url` | 厂商签名地址：上云等于给出可下载入口，还可能替别人消耗厂商带宽 |
| `workflow_snapshot` / `workflow_id` / `workflow_name` | `outputs` | 快照内含 prompt 与整份工作流 |
| `sourceHash` / `styleHash` / `previewFingerprint` | `jobs.input_json` | 文本指纹，可做比对还原，且无计费价值 |
| 项目名、集标题、资产名、资产描述 | `projects` / `episodes` / `assets` | 创作内容 |
| `baseUrl` 全文 | `jobs.input_json` | 可能含路径或参数；只取 host（§2.1） |
| 密钥、账号口令 | `config/secrets.json` | 凭据 |

### 2.3 取值机制（为什么不能靠一个布尔开关）

1. **逐字段构造**：新增 `src/platform/cloud/generation-report.ts`，导出 `describeGeneration(jobId): GenerationReport`。它显式写每个白名单字段，不做 `JSON.stringify(row)`，也不做「先整条序列化再用正则洗 prompt」——洗不干净，且 prompt 里可能不含明显关键词。
2. **不设 `includePrompt: boolean`**：开关一旦存在，早晚有人打开；白名单应当只有一条路，没有「打开就全量」的分支。
3. **SQL 只取需要的列**，禁止 `SELECT *`：将来给 jobs 加列，默认就是不上报。
4. **按来源取**：jobs 取参数/状态/耗时，outputs 取 `vendorTaskId`/时长/宽高/字节，画布取日志里的 model/host（§3 补 jobs 行之后改为取行）。
5. **errorCode 归一化**：`error_message` → 枚举的映射表放同文件；原文只留本地。归一化结果顺手写进 `jobs.error_code`（列已在，0 迁移）。
6. **双端校验**：服务端 schema `additionalProperties: false`，出现任何非白名单键整包 `400 invalid_field` 并回报字段名（不回显值）；客户端单测断言「把一段特征明显的 prompt 写进 job，投影后的 JSON 里不出现它的任一 24 字子串」。

## 3 统一主键

### 方案 A（推荐）：`generationId = jobs.id`

理由，按证据：
- `video-gen.ts:959` 先拿 `job_<uuid>`，`:1085` 写 `outputs.job_id`，一条生成在两表里已经是同一行；
- `image-gen.ts:149` 写 jobs，`asset_images.job_id` 指回它（`0018_character_group.sql:21`）；
- 画布没有 jobs 行，但 `0027` 已经把 `creation_canvas_node` 加进 `target_type`，`node_id` 列也在——表结构就是为这一步留的。

做法：
- 画布在 `beginAiCanvasJob` 时插一行 jobs（`kind` 由 image/video 映射 `image_gen`/`video_gen`，`target_type='creation_canvas_node'`，`target_id=nodeId`，`request_key='canvas:<requestId>'`），结束时更新终态与 `output_json`。
- 借 `jobs.request_key` 的唯一索引（`0001_init.sql` jobs 定义）顺带拿到「同一 requestId 只记一次」的幂等；画布日志文件名仍用 requestId，不动前端契约。

迁移成本：
| 项 | 成本 |
|---|---|
| 表结构 | 0（不加表、不加列） |
| 代码 | 约 40 行：画布 begin/finish 两个函数 + 一处资产路径修正（见下） |
| 历史数据 | 不回填。画布历史只有日志文件，没有行可补；成片与出图的历史行本身就是合法主键，但建议只上报启用版本之后的记录，免得一次性把旧数据灌到服务端 |
| 拆调用 | 一个 job 可能被 Adapter 拆成 2–3 次厂商调用（ADR 第五节）。计费单仍按 job 一条 + `callCount`；要按次记账时子号为 `job_…#1`，服务端存 generations + calls 两张，本机不改表 |

### 方案 B（备选）：新增 `generations` 表

`id / job_id / surface / created_at`，三处落库点各写一行。
- 唯一值得做它的场景：**要给没有 job 的生成记账**。今天 LLM 调用完全没有记录（不在三处落库点内），如果将来 LLM 也要按次计费或排障，它没有 jobs 行可用。
- 代价：1 次迁移 + 3 处写入 + 历史回填；收益仅此。先不做。

### 落地前必须处理的一处隐患

`src/features/creation-canvas/main/ai-canvas-output.ts:38` 把 `ai-canvas-<uuid>` 写进 `asset_images.job_id`，而该列有外键（`0018:21`）且连接上 `foreign_keys = ON`（`src/platform/core/db.ts:103`），jobs 表里并没有这个 id。按定义，「画布结果存为目标资产」会在写入时外键失败。未实机复现（避免碰别人正在改的 asset/canvas 代码）。方案 A 落地后这条路径自然拿到真 job id，问题随之消失；若方案 A 暂缓，需单独一次修。

## 4 上报链路

### 4.1 模块

新建 `src/platform/cloud/`（同一次提交里登记 `docs/architecture/README.md`，否则 `test:structure` 会拦）：
- `generation-report.ts` 白名单投影（纯函数，可单测）；
- `outbox.ts` 入队/取批/标记（只碰一张表）；
- `client.ts` HTTP 传输（超时 8s、重试策略、错误码归一）；
- `index.ts` 门面：`enqueueGeneration(jobId)`、`pumpOutbox()`、`outboxSummary()`。

三处落库点只在**终态之后**调 `enqueueGeneration(jobId)`；不在提交时调——提交时还不知道结局、耗时与字节数。

### 4.2 outbox：用表，不用文件

`db/migrations/0034_cloud_outbox.sql`（只增，符合迁移规矩）：

```sql
CREATE TABLE cloud_outbox (
  generation_id     TEXT PRIMARY KEY,          -- = jobs.id
  payload_json      TEXT NOT NULL,             -- 白名单投影，不含任何原文
  payload_hash      TEXT NOT NULL,             -- 幂等冲突判定（同 key 不同内容 → 409）
  state             TEXT NOT NULL CHECK (state IN ('pending','sent','dead')),
  attempts          INTEGER NOT NULL DEFAULT 0,
  next_attempt_at   INTEGER NOT NULL,
  last_error_code   TEXT,
  last_error_at     INTEGER,
  server_received_at INTEGER,                  -- 服务器回执时间，不是本地发送时间
  created_at        INTEGER NOT NULL,
  sent_at           INTEGER
) STRICT;
```

为什么是表：与 jobs 同库、同一次备份、断网与崩溃后都还在，不需要另外的目录与文件锁；代价是 payload 会随 `.starmix` 备份外流——payload 已白名单化，但这件事要在 §7 里明说。

### 4.3 时机、阻塞与失败语义

| 问题 | 决定 |
|---|---|
| 上报时机 | 终态写入之后，独立事务插 outbox 行；插失败只记日志、不上抛 |
| 为什么不上抛 | 宁可少上报一条，也不让一次生成因为本地记账失败而报废；`pumpOutbox` 与 `rebuildOutbox(jobId)` 可从 jobs 重建这条记录 |
| 是否阻塞生成 | 不阻塞。HTTP 在后台队列，串行、并发上限 1；生成路径只多一次本地 INSERT |
| 断网 | `pending`，`next_attempt_at` 退避，不丢；恢复后按 `created_at` 升序补发 |
| 5xx / 429 | 可重试。退避 1s→5s→30s→2m→10m→1h→6h，单条封顶 24h；尊重 `Retry-After`（上限 1h） |
| 401 | 交给凭据模块续期一次；仍失败按 403 处理 |
| 400 / 403 / 409 / 413 | `dead`，保留 payload 与错误码，本地可查、可手动重试一次；不无限重试（这些是契约问题，重试没有意义） |
| 次数上限 | 12 次后转 `dead`，避免一条坏记录永远占队列 |
| 服务器收不到时 | 本机记录仍然完整：jobs / outputs / media 全部在本地，outbox 只是它们的派生 |

### 4.4 两个状态，别说混

- **本机已记录**：`jobs.status` + `outputs` 行 + 媒体文件。这是事实，永远成立。
- **服务器已收到**：`cloud_outbox.state = 'sent'` 且 `server_received_at` 非空。这是另一件事，可能永久不成立。

界面只在「设置 → 云服务」里显示一行：`已记录 N 条，服务器未确认 M 条（最近错误：xxx）`。不弹窗、不打断生成。

## 5 接口草案

与写作工作台同一套形状：复数资源、动词只出现在子资源上（`/v1/credentials/issue`）、camelCase、Bearer、统一错误体 `{ "error": { "code", "message", "field?" } }`。

### 5.1 上报

```
POST /v1/generations
Authorization: Bearer <access token>
Idempotency-Key: job_0192…
Content-Type: application/json
```

```json
{
  "app": "starmix",
  "generation": {
    "id": "job_0192…",
    "schema": 1,
    "surface": "compose_segment",
    "kind": "video_gen",
    "client": { "version": "0.1.4-0.hotfix.10", "platform": "win32-x64", "channel": "packaged" },
    "service": { "id": "prv_…", "name": "可灵", "backend": "api", "model": "kling-v2", "host": "api.klingai.com" },
    "params": { "durationSeconds": 20, "resolution": "1080p", "aspectRatio": "16:9",
                "width": 1080, "height": 1920, "sizeBytes": 8123456, "referenceImageCount": 2 },
    "result": { "status": "succeeded", "errorCode": null, "httpStatus": 200, "vendorTaskId": "…" },
    "timing": { "queuedMs": 120, "generateMs": 84000, "downloadMs": 2100 },
    "billing": { "unit": "second", "units": 20 },
    "refs": { "projectTag": "prj_7f3…", "episodeSeq": 3, "segmentSeq": 2 }
  }
}
```

回执（首次 `202`，重复 `200`）：

```json
{
  "generationId": "job_0192…",
  "receivedAt": "2026-12-11T02:10:33Z",
  "duplicate": false,
  "billing": { "status": "recorded", "unit": "second", "units": 20, "currency": null, "amountMicros": null }
}
```

`amountMicros` 允许为 null：先记用量，价格表另算，别让计价规则卡住上报。

### 5.2 幂等与错误码

- 幂等键 = `generationId`；服务端唯一约束 `(accountId, app, generationId)`。同键重复提交返回首次回执（`duplicate: true`）。
- 同键但 `payload_hash` 不同 → `409`（客户端标 `dead`，保留本地，别覆盖已有回执）。
- `app` 以 token 里的为准；body 里的 `app` 只作断言，不一致 → `403 app_mismatch`。

| HTTP | code | 客户端行为 |
|---|---|---|
| 400 | `invalid_field`（带 `field`）/ `invalid_payload` | dead |
| 401 | `unauthorized` | 续期后重试一次 |
| 403 | `app_mismatch` / `token_revoked` | dead |
| 409 | `idempotency_conflict` | dead |
| 413 | `payload_too_large`（上限 16 KiB） | dead |
| 429 | `rate_limited`（`Retry-After`） | 退避重试 |
| 503 | `unavailable` | 退避重试 |

### 5.3 排障读接口

```
GET /v1/generations/{generationId}   // 单条：状态、耗时分解、错误码、厂商任务号
GET /v1/generations?projectTag=&model=&from=&to=&status=   // 聚合计数，游标分页
```

只读白名单字段；不返回任何原文。作者本人与客服共用这一个读接口，不做后台界面（本阶段）。

### 5.4 账号主体复用

主体形状与写作工作台一致：`{ accountId, app: 'starmix' | 'inkstone', scopes: [] }`。
- 访问令牌仍走 `/v1/credentials/issue` 换发（短期、内存持有），scope 新增 `generations:write` 与 `generations:read`。
- 同一次登录可以同时持两个 app 的 scope，但 token 一次只属于一个 app，不混用。
- 厂商密钥托管（§6.2）用同一主体、另一个 scope `provider-credential:use`，不新开鉴权体系。

## 6 另两项云能力怎么接

### 6.1 更新分发：局域网原型 → 公网

现状：`src/platform/updater/upserver.ts` 只发白名单文件（`latest.yml` / `*.exe` / `*.exe.blockmap`，支持 Range、不列目录）；`latest.yml` 的唯一实现在 `latest-yml.mjs`，打包脚本调用它（ADR 已记「别让 electron-builder 自己生成」）；客户端走 electron-updater 的 generic provider，地址由配置推导。

过渡路线：
1. **发布端**：`pack.mjs` 生成 `latest.yml`（sha512 base64 + 文件名 + 体积）后，上传整个发布目录到对象存储/CDN 的固定前缀 `https://<cloud>/starmix/<channel>/`。`latest.yml` 仍由发布机生成，服务端不现算——保持单一实现。
2. **上传后回读校验**：拉回远端 `latest.yml`，与本地比 sha512 与体积；不一致就报错并停止发通知。传坏的包比没有新版更难查。
3. **客户端**：`updates.mode` 增加 `cloud`，存 https 前缀（不复用 `lan.client.url`：一个是局域网角色，一个是公网前缀，语义不同）。配置 version 2 的迁移规则写在 `config-version.mjs`。
4. **地址校验放宽**（`src/platform/updater/update-url.ts:21` 的 `normalizeLanUrl`）：
   - `https` 且无显式端口 → 按 443（当前直接抛错，这是必须改的一条）；
   - `http` + 私有网段 → 仍补 `DEFAULT_LAN_PORT`（现状）；
   - `http` + 公网主机 → 仍要求显式端口（明文 + 猜端口风险，保持现状）；
   - 允许路径前缀（现状已允许）。
5. **回退**：保留上一版目录 `<prefix>/prev/`，出事把地址指回 prev——`latest.yml` 覆盖即是回退点。
6. **信任边界**：公网必须 https。electron-updater 不做签名校验，靠 TLS + sha512；这条要写进设置界面的提示，别让人以为安装包有代码签名。

### 6.2 线路与密钥托管

落点：`src/platform/config/cloud-credentials.ts`（platform 内新文件，不新建目录）。

- **形状不变**：`loadSecrets(): Record<string, string>` 保持原签名（`secrets.ts:23`），返回 `{ ...本地明文, ...内存中的短期云端 token }`，云端优先。
- **消费点不动**：`providers.ts:43,62,94` 与 `video-gen.ts` 的 `resolveVideoTarget`（`:60`，取 key 在 `:74` 一带）只读这个 map，一行不改。
- **token 只进内存**：登录后经 `/v1/credentials/issue` 换短期 token（15 分钟），过期前静默续期一次；不落盘、不进备份、不进渲染进程、不进日志。
- **config 增量**：`cloud: { endpoint, accountId }`（endpoint 是自家服务地址，不是密钥；accountId 只是标识）。
- **失败语义**：token 不可用时回退本地明文 key；两者都没有 → 抛出既有那句「还没有填 API Key，去设置里补上」，不新增错误文案。生成中途不换 key 重试（半路换凭证会让对账对不上）。
- **前置条件**：服务端要先能替客户端持有厂商密钥（ADR 第五节第 3 条早就写了「密钥不能进客户端」）。这一步上云后才算真正兑现；在此之前本机明文 key 仍是事实，规划不假装已经安全。

## 7 隐私与隐患

### 7.1 备份里打包了 secrets.json 与全部 prompt

事实：`src/platform/core/backup.ts` 把 `config/secrets.json`、`skills/`、`media/` 与整库一起写进 `.starmix`；提示词在库里，所以一并出去。

建议**单独立项**，不并进这次云接入。理由：
- 它牵动的是「手动备份要能换机」这个既有产品语义，与上报字段是两个决策；
- 改它要动备份格式版本与导入端兼容（`BACKUP_FORMAT_VERSION` + `isManagedArchivePath` 允许的固定路径），风险面比上报大。

最小中间态（若作者要立刻降风险）：备份对话框加一个「包含 API 密钥」勾选，**默认不勾**；`config.json` 仍带（不含 key），导入旧包照常。

### 7.2 `data/logs/ai-canvas` 既不进备份也不进重置清单

事实：备份只收库 / media / skills / config，重置清单（`reset-plan.mjs:19`）也没有 logs。结果是「重置后仍能翻到上次的生成日志」，而且日志无保留上限，目录只增不减。

建议（小改动，单独一次）：
- 把 `logs` 目录加进 `planReset` 清单（重置是「抹掉本机数据」，日志算数据）；
- 保留上限：按文件数（如 500）或天数（如 30）清理，启动时做一次；
- **仍不进备份**：日志可从 jobs 重建，备份不需要它。

### 7.3 上报本身带来的新隐患

| 隐患 | 处置 |
|---|---|
| outbox 的 payload 随备份离开本机 | 已白名单化，可接受；但要在备份说明里写「含生成记录元数据」。不接受时：备份前删 outbox 行（`VACUUM INTO` 后再清） |
| `remote_url` 带签名 | 白名单里根本没有这个字段，从源头杜绝，不靠扫描 |
| `host` 可能填成本机 / 内网地址 | 上报前过一道 host 白名单：私网、`localhost`、`127.0.0.1`、`.local` 一律不报 |
| 服务端成为新的信任点 | 生成记录不含内容，泄露的最坏结果是「谁在什么时间用了哪个模型多久」；这是可以接受的残余风险，写进隐私说明 |
| 断网长期挂着 pending | 界面显示计数，不静默堆积；超过 7 天仍是 pending 的，转 `dead` 并提示 |

### 7.4 服务端保留期：30 天，到期全删（作者已拍板）

- **口径**：服务端不保留超过 30 天的生成记录。计费行与排障明细同一口径，到期自动删除；不做「计费行长期留、明细短留」的分层。
- **用户删除权**：作者可随时删自己的记录，服务端删掉即不可恢复。删除只作用于服务端——本机 `jobs` / `outputs` / 媒体不受影响，`cloud_outbox` 里已 `sent` 的行保持 `sent`、不回滚，否则下次 tick 会把它当成待补发重新报上去。
- **代价（这是作者的选择，不是遗留问题）**：超过 30 天就无法回溯计费与排障。月度 / 年度对账只能取 30 天窗口内的数据，或由本机自行导出；服务端不提供年度账单。
- **落地要求**：服务端每天清一次 `createdAt < now - 30d`；删除只记条数审计，不记内容。客户端「已上报」的判定只看本机 outbox 行，不靠「服务器查得到」——否则 30 天一到，所有历史记录都会被当成漏报重发一遍。

## 8 分阶段与验收

每阶段公共门槛：`npm test`（含 `test:structure`）、新增目录已登记 `docs/architecture/README.md`、改版本号要走 `version-approvals.json`。

### P1 白名单 + outbox + 上报客户端（本机可做完并验收）

做：投影函数、`cloud_outbox` 迁移、状态机与退避、对桩的 HTTP 客户端；三处落库点接 `enqueueGeneration`（先只接成片与出图，画布等 P2）。

验收（可执行）：
1. 新增 `scripts/support/cloud-stub.mjs`（`127.0.0.1:8790`，记录请求，可注入 500 / 429 / 超时 / 直接断连）。
2. 新增 `scripts/test/test-cloud-report.mjs`，挂进 `package.json` 的 `test`（新测试必须进 package.json）。断言：投影只含白名单键；把特征 prompt 写进 job 后包体不含其子串；同 job 两次入队不重复；500 后 `attempts` 增长且仍 `pending`；400 后转 `dead`；`rebuildOutbox` 能从 jobs 重建。
3. 手工：跑成功/失败/取消各一次生成，`SELECT state, attempts FROM cloud_outbox` 三行 `sent`；桩切成 503 再生成一次 → `pending`；桩重启后 ≤60s 变 `sent`，桩侧只收到一次该 id。

### P2 画布补 jobs 行 + 资产路径修正（本机可验）

做：`beginAiCanvasJob`/`finishAiCanvasJob` 写入 jobs（§3），画布取图入资产带真 job id。

验收：
1. 画布生成一条视频后 `SELECT id, kind, status FROM jobs WHERE target_type='creation_canvas_node'` 有行，且 `request_key` 与 requestId 对得上。
2. 画布「保存到资产」成功，`asset_images.job_id` 指向该 job（不再是 `ai-canvas-<uuid>`）。
3. 同一 requestId 重复发起不产生第二行（`request_key` 唯一索引生效）。

### P3 公网更新分发（需要域名与证书，或先对象存储）

做：§6.1 的 1–4。

验收：
1. 打包版填 `https://<prefix>/`（无端口）能保存；填 `http://` 公网无端口仍报「要带端口」。
2. 检查更新 → 下载 → sha512 通过 → 重启安装成功。
3. 故意改坏远端 `latest.yml` 的 sha512 → 显示「安装包校验失败」的人话，不进入安装。
4. 断网 → 「连不上更新服务器」，不刷屏、不崩。

### P4 服务端 generations（等服务器）

验收：
1. 断网连做 3 条生成 → `pending=3`，三条在本机可查、可播放。
2. 恢复网络后 ≤60s 全部 `sent`，服务端 3 行。
3. 用同一 `Idempotency-Key` 重放 → `duplicate: true`，服务端仍 1 行。
4. `curl` 塞一段 prompt → `400 invalid_field`，`field=generation.params.prompt`。
5. 造一条 `createdAt` 为 31 天前的记录 → 清理任务跑完查询为空，审计只留条数。
6. 作者删掉自己的一条记录后，本机 `jobs` / `outputs` 不变，且客户端不重报（该行 `cloud_outbox.state` 仍为 `sent`）。
5. `GET /v1/generations?model=&from=&status=failed` 能出「本周某模型失败数」。

### P5 密钥托管（等服务器）

验收：
1. 删掉本地 `secrets.json`、保持登录态 → 出图与出片都成功，请求头带短期 token。
2. token 过期 → 自动续期一次后成功，不打断生成。
3. 断网且无本地 key → 既有那句「还没有填 API Key」提示，不崩、不静默失败。
4. 导出备份解压后不含 token；`grep` 不到 access token 字符串。

## 9 待作者拍板

| # | 问题 | 选项 | 拍板结果 / 推荐 |
|---|---|---|---|
| 1 | 统一主键 | A：`jobs.id`；B：新增 `generations` 表；C：服务端发号 | **A**。B 只在 LLM 也要记账时才值得；C 会让本机离线时无法定 id |
| 2 | 画布是否补 jobs 行 | 补；继续只写日志 | **补**。不补则 A 作废，画布记录永远只活在日志里 |
| 3 | 上报能否关闭（**已定**） | 不可关；设置里可关（等于放弃这次计费） | 已定：**不可关**。设置里必须显示「已上报哪些字段」，让人看得见而不是被瞒着 |
| 4 | 服务端保留期与删除权（**已定**） | 计费行长期 + 明细短留；全部永久；30 天全删 | 已定：**一律 30 天后全删**；作者可随时删自己的记录，删了不影响本机。代价见 §7.4 |
| 5 | 断网时还能不能生成 | 能，pending 补发；不能，必须联网 | **能**。本机优先是这个产品的前提；代价是断网期间的用量可能永远补不上 |
| 6 | 备份含密钥与 prompt | 本次一并处理；单独立项 | **单独立项**（§7.1），本次最多加「默认不含密钥」勾选 |
| 7 | `logs/ai-canvas` 进重置清单 | 进 + 保留上限；不动 | **进 + 上限**（§7.2），单独一次提交 |
| 8 | 一个 job 拆多次厂商调用的记账粒度 | 先按 job + `callCount`；现在就按次 | **先按 job**。按次要等服务端 calls 表，且会显著抬高 P4 |
| 9 | ADR #205「计费日志已定不做」 | 追加一条 ADR 记录这次反转；不记 | **追加**（`docs/decisions/adr.md` 第五节末尾），说明改为「服务端记元数据、本机不留成本视图」；本次不改 ADR 文件 |

## 附：落地顺序建议

`0034_cloud_outbox` 迁移 + 投影 + 桩与单测（P1）→ 画布补 jobs 行（P2）→ 更新分发公网化（P3，可与 P4 并行）→ 服务端 generations（P4）→ 密钥托管（P5）。
P1 与 P2 完全在本机，能先跑通再谈服务器；P4/P5 的接口形状已经在上面的草案里定死，不应在服务端开工时再改。
