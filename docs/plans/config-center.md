# 配置中心 · v1 设计与实现记录

> 状态：已实现并实测（2026-11-01）。四项决策由你裁定，其中两项与我的建议相反，按你的选择执行。
> 与 ADR 的关系：落实 ADR #8（提示词注册表 + 管理界面）；不触碰 ADR #9（任务队列）；不引入成本/余额（已否决）。
> 借鉴合规：本方案未新增任何来自可可写作的借鉴项。

## 一、要解决的问题

1. **测试资产抽取被卡**：只有三项输入，填错只能在点「抽取」之后才知道；401、404、模型名拼错混在同一句报错里。
2. **配置位置错了**：入口藏在「图 · 资产」页右上角，而它是应用级配置。
3. **一个模型吃所有任务**：切集校验要便宜快、资产抽取要稳定 JSON、分镜拆分要长输出，共用一份配置是浪费也是风险。
4. **图像与视频服务无处安放**：第 6 步要接云端生成 API，每个厂商都有自己的地址、密钥、模型名。
5. **密钥与提示词都没有治理**：密钥是散落的单文件；提示词只能去文件夹里改，改了也说不清"现在用的是哪一版"。

## 二、四项决策

| 议题 | 你的决定 | 代价（已接受） |
|---|---|---|
| 配置结构 | **多服务 + 按用途绑定** | 多一层绑定界面；换来四个用途可各用各的模型 |
| 服务类型 | **LLM / 图像 / 视频三类** | 图像服务用于定妆图，视频服务用于段落成片，两类都走同一套 Grsai 异步协议 |
| 密钥存储 | **明文文件** | 可手动改、可随配置备份、换机可用；代价是磁盘上可读 |
| 提示词 | **可在线编辑** | 多一层用户覆盖目录与回退；换来不用离开应用调提示词 |

## 三、数据模型

三个位置，都在 `app.getPath('userData')` 下（自检时可用 `STARMIX_CONFIG_DIR` 指到临时目录）。**不动数据库。**

### 1. `config.json`（可读、可备份、不含密钥）

```jsonc
{
  "version": 2,
  "providers": [
    {
      "id": "prv_5d9f5dc7",
      "kind": "llm",                     // llm | image | video
      "name": "DeepSeek 官方",
      "baseUrl": "https://api.deepseek.com/v1",
      "model": "deepseek-chat",
      "params": { "temperature": null, "maxTokens": null, "timeoutMs": null },
      "createdAt": 1793543304947,
      "updatedAt": 1793543305025
    }
  ],
  "bindings": {
    "asset-extract": { "providerId": null, "model": null, "temperature": null },
    "script-adapt":  { "providerId": null, "model": null, "temperature": null },
    "shot-split":    { "providerId": null, "model": null, "temperature": null },
    "script-check":  { "providerId": null, "model": null, "temperature": null }
  },
  "general": { "concurrency": 1 }
}
```

- 视频服务多一个 `params.videoMaxSeconds`（单次最长秒数，空 = 按模型自动判断：minimax 15 / wan-3.0 30 / agnes 12 / veo 8 / 未知 10）。填了就以填的为准，用来兜住没登记过的新模型。
- `params.timeoutMs` 默认 180 秒。非流式任务（资产抽取、分镜拆分）里它是**总时长**；流式任务（剧本转换）里它是**多久没收到新内容**——只要模型还在吐字就一直续命，正常生成五分钟也不会被杀。
- `providerId: null` = **跟随默认**（第一个 LLM 服务）。只配一个服务时不必逐个绑定。
- 绑定的 `model` / `temperature` 是可选覆盖：同一个 Key 下，校验用便宜模型、分镜用强模型。
- 用途清单集中在 `config.ts` 的 `TASK_META`，加一个用途只改一处。

### 2. `secrets.json`（明文，按你的决定）

```jsonc
{ "v": 1, "storage": "plain", "items": { "prv_5d9f5dc7": "sk-..." } }
```

- 与 `config.json` 分离：前者可以截图、可以进版本库，后者不行。
- 写入是原子的（临时文件 + rename），避免写一半留下半份密钥。
- 程序请求 0600：**macOS / Linux 上生效；Windows 只认只读位，实际保护来自用户目录 ACL**。界面上如实写了这一点，没有把它说成加密。
- 只回传 `hasKey` 与尾巴四位（`…3f9a`），完整密钥不进渲染进程、不进数据库、不进日志。

### 3. `prompts/`（两层）

```
prompts/asset-extract.md             内置（随应用发布，只读）
<userData>/prompts/asset-extract.md  覆盖（在线编辑写入，优先）
```

- 版本号 = **实际生效内容**的 sha256 前 8 位，如 `asset-extract@b25c23ab`。
- 保存时若内容与内置完全一致，删掉覆盖文件，回到 `内置`，不留"看起来改过"的空壳。
- 「打开目录」永远打开覆盖目录（不存在就先建），避免把人带到只读的内置目录。

### 4. 迁移

首次启动时 `config.json` 不存在且旧 `llm.json` 存在 → 转成一条「默认模型（由旧配置迁移）」，全部用途指向它，密钥搬进 `secrets.json`，原文件改名为 `llm.json.bak` 保留。
`config.json` 损坏时：备份为 `.broken-<时间戳>`，按空配置启动，并在界面顶部给一条黄色提示——不静默覆盖。

## 四、安全边界

| 面 | 做法 |
|---|---|
| 渲染进程 | 只拿 `hasKey` / `keyHint`，永远拿不到明文 |
| 数据库 | 不存密钥（沿旧例） |
| 日志与错误 | `sanitize()` 统一替换 key 与 `sk-…`，再截断 240 字 |
| 测试连接 | 主进程发起；请求只发「只回复 pong」，不设 `max_tokens` 以兼容各家 |
| 打开目录 | IPC 只接受枚举 `prompts / config / data / media`，不接受任意路径 |
| 提示词读写 | id 必须匹配 `[a-z0-9-]` 且存在于内置目录，杜绝路径穿越 |

**明确没做到的**：`secrets.json` 是明文。同一系统账户下的任何进程都能读到它。要换成加密存储，只需替换 `secrets.ts`，`config.ts` 与界面都不用动。

## 五、界面

左栏「设置」不再置灰，进入独立页面，四个分区：

```
设置
├─ 模型服务   服务卡片（类型 / 名称 / 地址 / 模型 / 密钥状态）+ 测试连接 + 编辑 + 删除
├─ 用途绑定   四个用途 → 选服务、覆盖模型、覆盖温度；每行显示"生效：谁 · 哪个模型"
├─ 提示词     左列表 + 右编辑器；版本、来源（内置 / 已覆盖）、字数、保存、恢复默认
└─ 通用       配置 / 密钥 / 提示词 / 数据 / 媒体五个位置 + 密钥存储说明
```

**测试连接**分四种结果，每种都能指导下一步：

| 情况 | 文案 |
|---|---|
| 200 | 通过 · 842 ms · deepseek-chat |
| 401 / 403 | 密钥无效 / 密钥没有该模型的权限（HTTP 401 / 403） |
| 404 | 接口地址或模型名不对（HTTP 404） |
| 超时 / 连不上 | 超过 15 秒没有响应 / 连不上这个地址，检查网络或代理 |

**删除服务**：被用途绑定时直接拦下，并列出是哪几个用途在用。
**类型切换**：已被绑定的服务不允许改成图像 / 视频，避免绑定指向一个非 LLM 服务。
**提示词切换**：有未保存修改时，第一次点击只提示，第二次才放弃并切换。

## 六、代码落点

| 文件 | 职责 |
|---|---|
| `src/main/app-paths.ts` | 配置根目录；支持 `STARMIX_CONFIG_DIR` 隔离 |
| `src/main/config.ts` | 读写 `config.json`、校验、迁移、绑定解析、视图组装 |
| `src/main/secrets.ts` | 明文密钥文件、原子写、尾部提示 |
| `src/main/providers.ts` | `resolveLlm(task)`、连接测试、错误归类、脱敏 |
| `src/main/prompts.ts` | 两层提示词、版本哈希、列表 / 读取 / 保存 / 恢复默认 |
| `src/main/llm.ts` | `chatJson({ task })`：按用途取服务，不再读全局配置 |
| `src/main/ipc.ts` | `config:*` / `prompts:*` 通道，参数全部在主进程校验 |
| `src/renderer/src/views/SettingsView.tsx` | 设置页与四个分区 |
| `src/renderer/src/components/ProviderDialog.tsx` | 服务表单（含高级参数、清除密钥） |

已删除：`SettingsDialog.tsx`、`llm-settings.ts`、`llm:get-settings` / `llm:save-settings` 两个通道。

## 七、实测记录

| 验证 | 结果 |
|---|---|
| 错误密钥 | `密钥无效（HTTP 401）`，未泄漏密钥 |
| 正确密钥（本地假服务） | `通过 · 4 ms · mock-model` |
| 端到端抽取 | `extractAssets → chatJson('asset-extract') → 绑定` 走通：`{"created":1,...}`，产物记录 `asset-extract@7cbe41d8` |
| 提示词在线编辑 | 覆盖文件写入 `userData/prompts/asset-extract.md`，版本 `7cbe41d8 → b25c23ab`，来源变 `override` |
| 旧配置迁移 | `llm.json` → 一条服务 + 三个绑定 + 密钥搬迁；原文件变 `llm.json.bak`；界面顶部出现迁移提示 |
| 密钥隔离 | `config.json` 内搜不到 `sk-`；`secrets.json` 单独存放 |
| 自检隔离 | 全部在 `STARMIX_CONFIG_DIR` 临时目录与数据库副本上完成，未触碰真实数据 |

截图：`preview-config.png`（测试通过）、`preview-bindings.png`、`preview-prompts.png`（已覆盖）、`preview-general.png`、`preview-config-empty.png`（首次进入）。

## 八、本期没做

| 项 | 原因 |
|---|---|
| 图像 / 视频服务测试 | 只查一个不存在的任务 id（`/v1/api/result?id=ping`），验证地址与密钥，不花钱、不出图/片 |
| 提示词 diff 视图 | 已有版本号与来源，够定位"改没改"；逐行对比放二期 |
| 提示词多版本历史 | 当前只保留"内置 + 当前覆盖"两份，没有历史栈 |
| 项目级配置覆盖 | 单一项目，无真实需求 |
| 密钥加密 / 系统凭据库 | 你选了明文；替换 `secrets.ts` 即可切换 |
| 成本、余额、计费日志 | 已否决，未偷偷加回来 |
