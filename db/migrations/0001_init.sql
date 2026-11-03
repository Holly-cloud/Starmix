-- ============================================================
-- 织星 Starmix · 数据模型 0001
-- 引擎：SQLite 3.51（STRICT 表）
-- ------------------------------------------------------------
-- 全局约定
--   1. 主键：应用侧生成 UUIDv7（TEXT）；测试数据用可读前缀 id。
--   2. 时间：一律 epoch 毫秒（INTEGER），不存本地时间字符串。
--   3. 布尔：INTEGER 0/1，均带 CHECK。
--   4. 指纹：'sha256-<16hex>'，算法见 db/lib/hash.mjs
--      （NFKC → CRLF 归一 → 去行尾空白 → trim → sha256）。
--   5. 「标黄」不建状态机：派生行保存上游指纹快照，读取时与当前值比较；
--      重新生成即写入新快照，黄色自动消失。规则集中在文件末尾 v_stale_* 系列视图。
--   6. 资产为项目级：角色/场景跨集复用，若按集建行会产生多条「林深」。
--      origin_episode_id 只记录「首次从哪一集抽出来」，用于标黄与来源追溯。
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 项目
-- ------------------------------------------------------------
CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;

-- ------------------------------------------------------------
-- 原始文档（导入的小说全文）
-- 存全文是为了「重新切集」与「导入 diff」时能回到原始依据。
-- ------------------------------------------------------------
CREATE TABLE source_documents (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  filename      TEXT NOT NULL,
  raw_text      TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  char_count    INTEGER NOT NULL CHECK (char_count >= 0),
  imported_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_source_documents_project ON source_documents(project_id);

-- ------------------------------------------------------------
-- 章节（切集的原始单位）
-- ------------------------------------------------------------
CREATE TABLE chapters (
  id            TEXT PRIMARY KEY,
  document_id   TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL CHECK (seq > 0),
  title         TEXT NOT NULL,
  content       TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  UNIQUE (document_id, seq)
) STRICT;

CREATE INDEX idx_chapters_document ON chapters(document_id);

-- ------------------------------------------------------------
-- 集（Episode）
-- 全系统的中枢对象：四个工作台都从「当前集」取值。
-- 状态不落库，由 v_episode_state 推导。
-- ------------------------------------------------------------
CREATE TABLE episodes (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq                 INTEGER NOT NULL CHECK (seq > 0),
  title               TEXT NOT NULL,
  chapter_from        INTEGER NOT NULL CHECK (chapter_from > 0),
  chapter_to          INTEGER NOT NULL,
  script_text         TEXT NOT NULL DEFAULT '',
  script_hash         TEXT,               -- NULL = 尚未导入/切集
  duration_target     INTEGER NOT NULL DEFAULT 30 CHECK (duration_target IN (15, 20, 30)),
  aspect_ratio        TEXT NOT NULL DEFAULT '16:9' CHECK (aspect_ratio IN ('16:9', '9:16', '1:1')),
  resolution          TEXT NOT NULL DEFAULT '1080p',
  source_document_id  TEXT REFERENCES source_documents(id) ON DELETE SET NULL,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  CHECK (chapter_to >= chapter_from),
  UNIQUE (project_id, seq)
) STRICT;

CREATE INDEX idx_episodes_project ON episodes(project_id);

-- ------------------------------------------------------------
-- 资产（角色 / 道具 / 场景）
-- 名称只做展示；关联一律走 id。canonical_key 用于查重与合并提示。
-- description 必须完全源于剧本，source_quote 保留出处原句以便复核。
-- ------------------------------------------------------------
CREATE TABLE assets (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  origin_episode_id  TEXT REFERENCES episodes(id) ON DELETE SET NULL,
  asset_type         TEXT NOT NULL CHECK (asset_type IN ('character', 'prop', 'scene')),
  name               TEXT NOT NULL,
  canonical_key      TEXT NOT NULL,
  description        TEXT NOT NULL,
  source_quote       TEXT,
  active_version_id  TEXT,                -- 指向 asset_versions.id，无 FK（避免级联删除顺序问题），由触发器校验归属
  source_script_hash TEXT,                -- 抽取时的剧本指纹 → 标黄依据
  prompt_version     TEXT,                -- 产出该资产的提示词版本，如 asset-extract@a3f9c21
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  UNIQUE (project_id, asset_type, canonical_key)
) STRICT;

CREATE INDEX idx_assets_project ON assets(project_id);
CREATE INDEX idx_assets_origin_episode ON assets(origin_episode_id);

-- ------------------------------------------------------------
-- 资产版本（造型：常态 / 受伤态 / 雨夜态）
-- 锁定在「版本」上：锁住的造型不会因文字改动被自动重画。
-- content_hash 覆盖 description + gen_prompt，是下游图与镜头的上游指纹。
-- ------------------------------------------------------------
CREATE TABLE asset_versions (
  id              TEXT PRIMARY KEY,
  asset_id        TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  label           TEXT NOT NULL,
  seq             INTEGER NOT NULL CHECK (seq > 0),
  description     TEXT NOT NULL,
  gen_prompt      TEXT,
  content_hash    TEXT NOT NULL,
  is_locked       INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0, 1)),
  locked_at       INTEGER,
  prompt_version  TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (asset_id, seq),
  CHECK (is_locked = 0 OR locked_at IS NOT NULL)
) STRICT;

CREATE INDEX idx_asset_versions_asset ON asset_versions(asset_id);

-- ------------------------------------------------------------
-- 任务（统一队列）
--   · request_key 唯一索引：防重复提交、防重复扣费（COCO-10，已批准）
--   · 无 recoverable / 无断点续跑（COCO-09，已否决）→ 失败即整段重来
--   · 无 workflowRevision、无计费字段（COCO-11 / COCO-12，已否决）
-- ------------------------------------------------------------
CREATE TABLE jobs (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id     TEXT REFERENCES episodes(id) ON DELETE CASCADE,
  target_type    TEXT NOT NULL CHECK (target_type IN ('episode', 'segment', 'asset', 'asset_version', 'shot')),
  target_id      TEXT,
  kind           TEXT NOT NULL CHECK (kind IN ('script_split', 'asset_extract', 'shot_split', 'image_gen', 'video_gen', 'export')),
  node_id        TEXT,                    -- 画布节点 id（COCO-08 固定接口形状）
  request_key    TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  progress       INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  input_json     TEXT,
  output_json    TEXT,
  error_code     TEXT,
  error_message  TEXT,
  created_at     INTEGER NOT NULL,
  started_at     INTEGER,
  finished_at    INTEGER,
  UNIQUE (request_key)
) STRICT;

CREATE INDEX idx_jobs_episode ON jobs(episode_id);
CREATE INDEX idx_jobs_status ON jobs(status);
CREATE INDEX idx_jobs_target ON jobs(target_type, target_id);

-- ------------------------------------------------------------
-- 资产参考图
-- version_content_hash：出图时该版本的文字指纹。
-- 与 asset_versions.content_hash 不一致 = 「文字改了、图还是旧的」。
-- ------------------------------------------------------------
CREATE TABLE asset_images (
  id                   TEXT PRIMARY KEY,
  asset_version_id     TEXT NOT NULL REFERENCES asset_versions(id) ON DELETE CASCADE,
  role                 TEXT NOT NULL CHECK (role IN ('front', 'side', 'back', 'expression', 'scene', 'other')),
  file_path            TEXT NOT NULL,
  width                INTEGER,
  height               INTEGER,
  source               TEXT NOT NULL CHECK (source IN ('generated', 'uploaded', 'extracted')),
  is_primary           INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  version_content_hash TEXT NOT NULL,
  job_id               TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  created_at           INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_asset_images_version ON asset_images(asset_version_id);

-- ------------------------------------------------------------
-- 视频段落（= 一次交付单元 = 一次模型调用，段长 15/20/30 可配）
-- 每段自带「承上 / 衔接至下一段」两行（COCO-02，已批准）。
-- 云端模型档位不足时由 Provider Adapter 拆调用，不在此建中间层。
-- ------------------------------------------------------------
CREATE TABLE segments (
  id                 TEXT PRIMARY KEY,
  episode_id         TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  seq                INTEGER NOT NULL CHECK (seq > 0),
  title              TEXT NOT NULL,
  duration_target    INTEGER NOT NULL CHECK (duration_target IN (15, 20, 30)),
  carry_in           TEXT,
  carry_out          TEXT,
  source_script_hash TEXT NOT NULL,
  content_hash       TEXT NOT NULL DEFAULT '',
  prompt_version     TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  UNIQUE (episode_id, seq)
) STRICT;

CREATE INDEX idx_segments_episode ON segments(episode_id);

-- ------------------------------------------------------------
-- 镜头（段落内部的时间轴，不是生成单位）
-- 硬约束（COCO-01，已批准）：单镜 2–4 秒；镜数按段长 5/7/10；
-- 总时长必须等于段长——镜数与求和是跨行约束，由 v_segment_validation 判定，
-- 写入口在应用层（COCO-17：表格内实时校验，不靠落盘后正则）。
-- ------------------------------------------------------------
CREATE TABLE shots (
  id           TEXT PRIMARY KEY,
  segment_id   TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
  seq          INTEGER NOT NULL CHECK (seq > 0),
  duration_ms  INTEGER NOT NULL CHECK (duration_ms BETWEEN 2000 AND 4000),
  shot_size    TEXT,                      -- 景别
  camera       TEXT,                      -- 机位 / 运动
  action       TEXT NOT NULL,             -- 画面与动作
  dialogue     TEXT,                      -- 对白
  sfx          TEXT,                      -- 音效
  prompt       TEXT,                      -- 派生字段，不是唯一真相
  content_hash TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  UNIQUE (segment_id, seq)
) STRICT;

CREATE INDEX idx_shots_segment ON shots(segment_id);

-- ------------------------------------------------------------
-- 镜头 ↔ 资产版本
-- 关键：引用的是 asset_version_id 而不是 asset_id，
-- 第 03 镜「林深·受伤态」与第 07 镜「林深·常态」才能区分。
-- asset_version_hash 是绑定时快照，用于判断该资产是否已变。
-- ------------------------------------------------------------
CREATE TABLE shot_assets (
  shot_id            TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
  -- 用 NO ACTION + 延迟到提交时检查，而不是 RESTRICT：
  -- RESTRICT 立即生效，删除整个项目时会因「级联删资产版本」早于「级联删镜头绑定」而误报；
  -- 延迟检查既能在提交时拦住「删除仍被引用的版本」，又不会阻断整项目清理。
  asset_version_id   TEXT NOT NULL REFERENCES asset_versions(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  role               TEXT NOT NULL CHECK (role IN ('subject', 'prop', 'scene')),
  asset_version_hash TEXT NOT NULL,
  created_at         INTEGER NOT NULL,
  PRIMARY KEY (shot_id, asset_version_id, role)
) STRICT;

CREATE INDEX idx_shot_assets_version ON shot_assets(asset_version_id);

-- ------------------------------------------------------------
-- 产物
-- remote_url 是厂商临时地址（数小时～24h 过期），local_path 才是长期真相。
-- source_hash：生成时段落的 content_hash，用于判断视频是否已过期。
-- 无 workflowRevision（已否决），改过连线只能靠时间戳区分。
-- ------------------------------------------------------------
CREATE TABLE outputs (
  id              TEXT PRIMARY KEY,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  episode_id      TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  segment_id      TEXT REFERENCES segments(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('video', 'image', 'audio', 'poster', 'export')),
  provider        TEXT,
  provider_task_id TEXT,
  remote_url      TEXT,
  local_path      TEXT,
  duration_ms     INTEGER,
  width           INTEGER,
  height          INTEGER,
  size_bytes      INTEGER,
  source_hash     TEXT,
  is_selected     INTEGER NOT NULL DEFAULT 0 CHECK (is_selected IN (0, 1)),
  created_at      INTEGER NOT NULL,
  CHECK (local_path IS NOT NULL OR remote_url IS NOT NULL)
) STRICT;

CREATE INDEX idx_outputs_episode ON outputs(episode_id);
CREATE INDEX idx_outputs_segment ON outputs(segment_id);
CREATE INDEX idx_outputs_job ON outputs(job_id);

-- ------------------------------------------------------------
-- 导入批次（diff 预览的落账）
-- summary_json: { added:[], replaced:[], deleted:[], manual_changes_lost:n }
-- 「覆盖」是默认值，必须能事后回答「上次导入冲掉了什么」。
-- ------------------------------------------------------------
CREATE TABLE import_batches (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_id   TEXT REFERENCES source_documents(id) ON DELETE SET NULL,
  mode          TEXT NOT NULL CHECK (mode IN ('append', 'overwrite')),
  summary_json  TEXT NOT NULL,
  applied_at    INTEGER NOT NULL
) STRICT;

CREATE INDEX idx_import_batches_project ON import_batches(project_id);

-- ============================================================
-- 触发器
-- ============================================================

-- active_version_id 必须属于该资产本身
CREATE TRIGGER trg_assets_active_version_owner_insert
BEFORE INSERT ON assets
WHEN NEW.active_version_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'active_version_id must belong to the same asset')
  WHERE NOT EXISTS (
    SELECT 1 FROM asset_versions
    WHERE asset_versions.id = NEW.active_version_id
      AND asset_versions.asset_id = NEW.id
  );
END;

CREATE TRIGGER trg_assets_active_version_owner_update
BEFORE UPDATE OF active_version_id ON assets
WHEN NEW.active_version_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'active_version_id must belong to the same asset')
  WHERE NOT EXISTS (
    SELECT 1 FROM asset_versions
    WHERE asset_versions.id = NEW.active_version_id
      AND asset_versions.asset_id = NEW.id
  );
END;

-- 删除版本时清空悬空的 active 指针
CREATE TRIGGER trg_asset_versions_clear_active
AFTER DELETE ON asset_versions
BEGIN
  UPDATE assets SET active_version_id = NULL WHERE active_version_id = OLD.id;
END;

-- ============================================================
-- 视图：状态推导与标黄
-- ============================================================

-- 集状态（首页步骤条直接读它，不建状态机）
CREATE VIEW v_episode_state AS
SELECT
  e.id            AS episode_id,
  e.project_id    AS project_id,
  e.seq           AS seq,
  e.title         AS title,
  CASE WHEN e.script_hash IS NULL OR e.script_hash = '' THEN 0 ELSE 1 END AS has_script,
  CASE WHEN EXISTS (SELECT 1 FROM assets a WHERE a.origin_episode_id = e.id) THEN 1 ELSE 0 END AS has_assets,
  CASE WHEN EXISTS (SELECT 1 FROM segments s WHERE s.episode_id = e.id) THEN 1 ELSE 0 END AS has_segments,
  CASE WHEN EXISTS (SELECT 1 FROM outputs o WHERE o.episode_id = e.id AND o.kind = 'video') THEN 1 ELSE 0 END AS has_video,
  CASE
    WHEN e.script_hash IS NULL OR e.script_hash = '' THEN 'empty'
    WHEN NOT EXISTS (SELECT 1 FROM segments s WHERE s.episode_id = e.id) THEN 'scripted'
    WHEN NOT EXISTS (SELECT 1 FROM outputs o WHERE o.episode_id = e.id AND o.kind = 'video') THEN 'storyboarded'
    ELSE 'rendered'
  END AS stage
FROM episodes e;

-- 资产标黄：抽取后剧本又改了
CREATE VIEW v_stale_assets AS
SELECT
  a.id        AS asset_id,
  a.project_id,
  a.name,
  a.asset_type,
  a.origin_episode_id AS episode_id,
  'script_changed'    AS reason
FROM assets a
JOIN episodes e ON e.id = a.origin_episode_id
WHERE a.source_script_hash IS NOT NULL
  AND a.source_script_hash <> COALESCE(e.script_hash, '');

-- 镜头标黄：所引用的资产版本文字已变
CREATE VIEW v_stale_shots AS
SELECT DISTINCT
  sh.id             AS shot_id,
  sh.segment_id,
  sh.seq            AS shot_seq,
  sa.asset_version_id,
  a.name            AS asset_name,
  'asset_changed'   AS reason
FROM shots sh
JOIN shot_assets sa   ON sa.shot_id = sh.id
JOIN asset_versions av ON av.id = sa.asset_version_id
JOIN assets a          ON a.id = av.asset_id
WHERE sa.asset_version_hash <> av.content_hash;

-- 段落标黄：剧本变了，或段内任一镜头所引资产变了
CREATE VIEW v_segment_staleness AS
SELECT
  s.id          AS segment_id,
  s.episode_id,
  s.seq,
  s.title,
  CASE WHEN s.source_script_hash <> COALESCE(e.script_hash, '') THEN 1 ELSE 0 END AS script_changed,
  CASE WHEN EXISTS (
    SELECT 1 FROM shots sh
    JOIN shot_assets sa    ON sa.shot_id = sh.id
    JOIN asset_versions av  ON av.id = sa.asset_version_id
    WHERE sh.segment_id = s.id
      AND sa.asset_version_hash <> av.content_hash
  ) THEN 1 ELSE 0 END AS asset_changed
FROM segments s
JOIN episodes e ON e.id = s.episode_id;

CREATE VIEW v_stale_segments AS
SELECT
  segment_id,
  episode_id,
  seq,
  title,
  CASE
    WHEN script_changed = 1 AND asset_changed = 1 THEN 'script_and_asset_changed'
    WHEN script_changed = 1 THEN 'script_changed'
    ELSE 'asset_changed'
  END AS reason
FROM v_segment_staleness
WHERE script_changed = 1 OR asset_changed = 1;

-- 参考图标黄：文字改过、图还是旧的（锁定版本也照常提示，由人决定是否解锁重画）
CREATE VIEW v_stale_images AS
SELECT
  ai.id              AS image_id,
  ai.asset_version_id,
  av.asset_id,
  a.name             AS asset_name,
  av.label           AS version_label,
  av.is_locked,
  ai.file_path,
  'description_changed' AS reason
FROM asset_images ai
JOIN asset_versions av ON av.id = ai.asset_version_id
JOIN assets a          ON a.id = av.asset_id
WHERE ai.version_content_hash <> av.content_hash;

-- 视频标黄：段落内容变了，或段落本身已因上游改动而标黄（传递）
-- 传递这一条很关键：剧本一改，段落还没重拆，但已生成的视频必然作废，
-- 若只看 segment.content_hash 会显示「最新」，误导用户。
CREATE VIEW v_stale_outputs AS
SELECT
  o.id,
  o.episode_id,
  o.segment_id,
  o.kind,
  o.provider,
  o.local_path,
  CASE
    WHEN o.source_hash IS NOT NULL AND o.source_hash <> s.content_hash THEN 'segment_changed'
    ELSE 'upstream_changed'
  END AS reason
FROM outputs o
JOIN segments s ON s.id = o.segment_id
LEFT JOIN v_segment_staleness st ON st.segment_id = s.id
WHERE (o.source_hash IS NOT NULL AND o.source_hash <> s.content_hash)
   OR st.script_changed = 1
   OR st.asset_changed = 1;

-- 段落合法性：镜数（5/7/10）与总时长必须同时满足段长
CREATE VIEW v_segment_validation AS
SELECT
  s.id            AS segment_id,
  s.episode_id,
  s.seq,
  s.duration_target,
  s.duration_target * 1000 AS target_ms,
  CASE s.duration_target WHEN 15 THEN 5 WHEN 20 THEN 7 WHEN 30 THEN 10 END AS expected_shots,
  COUNT(sh.id)               AS shot_count,
  COALESCE(SUM(sh.duration_ms), 0) AS total_ms,
  CASE
    WHEN COUNT(sh.id) = CASE s.duration_target WHEN 15 THEN 5 WHEN 20 THEN 7 WHEN 30 THEN 10 END
     AND COALESCE(SUM(sh.duration_ms), 0) = s.duration_target * 1000
    THEN 1 ELSE 0
  END AS is_valid,
  CASE
    WHEN COUNT(sh.id) <> CASE s.duration_target WHEN 15 THEN 5 WHEN 20 THEN 7 WHEN 30 THEN 10 END
      THEN 'shot_count'
    WHEN COALESCE(SUM(sh.duration_ms), 0) <> s.duration_target * 1000
      THEN 'duration_sum'
    ELSE NULL
  END AS violation
FROM segments s
LEFT JOIN shots sh ON sh.segment_id = s.id
GROUP BY s.id;
