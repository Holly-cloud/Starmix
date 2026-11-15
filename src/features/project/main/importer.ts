// 小说导入：解析 → 生成变更计划（diff）→ 事务落库。
//
// 两条原则：
// 1. 覆盖导入不删集、只改集：已存在的集保留 id 与下游数据（分镜/视频），
//    剧本指纹一变，下游自动标黄——正是标黄机制该发挥作用的地方。
// 2. 只有「新切分比原来少了几集」才会删集，且删前列清会一并消失的段落与视频。

import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../platform/core/db';
import { hashText } from '../../../../db/lib/hash.mjs';
import { parseNovel, assembleScript, groupIntoEpisodes } from '../../script/main/novel.mjs';
import type { ParsedNovel } from '../../script/main/novel.mjs';
import { hasManualEdits } from './episodes';
import type {
  ImportMode,
  ImportPlan,
  ImportPlanItem,
  ImportResult,
  ImportSummary,
  ParsedNovelInfo,
} from '../../../platform/contract';

interface Draft {
  token: string;
  fileName: string;
  text: string;
  parsed: ParsedNovel;
  createdAt: number;
}

interface ExistingEpisode {
  id: string;
  seq: number;
  title: string;
  script_hash: string | null;
  source_document_id: string | null;
  chapter_from: number;
  chapter_to: number;
  segments: number;
  videos: number;
}

const drafts = new Map<string, Draft>();
const MAX_DRAFTS = 5;

function requireDraft(token: string): Draft {
  const draft = drafts.get(token);
  if (!draft) throw new Error('草稿已失效，请重新解析文本');
  return draft;
}

function normalizePerEpisode(value: number): number {
  const n = Math.floor(Number(value) || 1);
  return Math.min(10, Math.max(1, n));
}

/** 解析文本并留在主进程，只把摘要和 token 交给渲染进程 */
export function parseDraft(text: string, fileName: string): ParsedNovelInfo {
  const parsed = parseNovel(text);
  if (parsed.chapters.length === 0) throw new Error('没有解析出任何章节，请检查文本内容');

  const token = randomUUID();
  const draft: Draft = { token, fileName, text, parsed, createdAt: Date.now() };
  drafts.set(token, draft);
  while (drafts.size > MAX_DRAFTS) {
    const oldest = [...drafts.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    drafts.delete(oldest.token);
  }

  return {
    token,
    fileName,
    charCount: parsed.charCount,
    chapterCount: parsed.chapters.length,
    chapters: parsed.chapters.map((chapter) => ({
      seq: chapter.seq,
      title: chapter.title,
      charCount: chapter.content.length,
      preview: chapter.content.slice(0, 40).replace(/\n/g, ' '),
    })),
  };
}

function loadExisting(projectId: string): ExistingEpisode[] {
  return getDatabase()
    .prepare(
      `SELECT e.id, e.seq, e.title, e.script_hash, e.source_document_id, e.chapter_from, e.chapter_to,
              (SELECT COUNT(*) FROM segments s JOIN segment_sets st ON st.id = s.set_id
                WHERE st.episode_id = e.id AND st.is_active = 1) AS segments,
              (SELECT COUNT(*) FROM outputs o WHERE o.episode_id = e.id AND o.kind = 'video') AS videos
       FROM episodes e
       WHERE e.project_id = ?
       ORDER BY e.seq`,
    )
    .all(projectId) as ExistingEpisode[];
}

export function planImport(
  projectId: string,
  token: string,
  mode: ImportMode,
  perEpisode: number,
): ImportPlan {
  const draft = requireDraft(token);
  const size = normalizePerEpisode(perEpisode);
  const groups = groupIntoEpisodes(draft.parsed.chapters, size);
  const existing = loadExisting(projectId);
  const maxSeq = existing.length > 0 ? existing[existing.length - 1].seq : 0;

  const items: ImportPlanItem[] = [];
  const deleted: ImportPlan['deleted'] = [];

  if (mode === 'append') {
    for (const group of groups) {
      items.push({
        seq: maxSeq + group.seq,
        title: group.title,
        chapterFrom: group.chapterFrom,
        chapterTo: group.chapterTo,
        action: 'add',
        manualEdits: false,
        segmentCount: 0,
        videoCount: 0,
      });
    }
  } else {
    for (const group of groups) {
      const current = existing.find((episode) => episode.seq === group.seq);
      items.push({
        seq: group.seq,
        title: group.title,
        chapterFrom: group.chapterFrom,
        chapterTo: group.chapterTo,
        action: current ? 'replace' : 'add',
        manualEdits: current ? hasManualEdits(current) : false,
        segmentCount: current?.segments ?? 0,
        videoCount: current?.videos ?? 0,
      });
    }
    for (const episode of existing.filter((item) => item.seq > groups.length)) {
      deleted.push({
        seq: episode.seq,
        title: episode.title,
        manualEdits: hasManualEdits(episode),
        segmentCount: episode.segments,
        videoCount: episode.videos,
      });
    }
  }

  const summary: ImportSummary = {
    added: items.filter((item) => item.action === 'add').length,
    replaced: items.filter((item) => item.action === 'replace').length,
    deleted: deleted.length,
    manualEditsLost:
      items.filter((item) => item.manualEdits).length + deleted.filter((item) => item.manualEdits).length,
    segmentsAffected:
      items.reduce((sum, item) => sum + item.segmentCount, 0) +
      deleted.reduce((sum, item) => sum + item.segmentCount, 0),
    videosAffected:
      items.reduce((sum, item) => sum + item.videoCount, 0) +
      deleted.reduce((sum, item) => sum + item.videoCount, 0),
  };

  return {
    mode,
    perEpisode: size,
    chapterCount: draft.parsed.chapters.length,
    episodeCount: groups.length,
    items,
    deleted,
    summary,
  };
}

export function applyImport(
  projectId: string,
  token: string,
  mode: ImportMode,
  perEpisode: number,
): ImportResult {
  const draft = requireDraft(token);
  const size = normalizePerEpisode(perEpisode);
  const groups = groupIntoEpisodes(draft.parsed.chapters, size);
  const db = getDatabase();
  const plan = planImport(projectId, token, mode, perEpisode);

  const batchId = `imp_${randomUUID()}`;
  const now = Date.now();

  // 新集用项目建的时候定的默认段长与画幅；已有集一律不动（覆盖导入只换剧本）
  const projectDefaults = db
    .prepare('SELECT duration_default, aspect_default FROM projects WHERE id = ?')
    .get(projectId) as { duration_default: number; aspect_default: string } | undefined;
  const episodeDuration = projectDefaults?.duration_default ?? 30;
  const episodeAspect = projectDefaults?.aspect_default ?? '16:9';

  const run = db.transaction(() => {
    const latest = db
      .prepare('SELECT id, raw_text, content_hash, char_count FROM source_documents WHERE project_id = ? ORDER BY imported_at DESC LIMIT 1')
      .get(projectId) as { id: string; raw_text: string; content_hash: string; char_count: number } | undefined;

    let documentId: string;
    let chapterOffset = 0;

    if (mode === 'overwrite' || !latest) {
      if (latest) db.prepare('DELETE FROM source_documents WHERE id = ?').run(latest.id);
      documentId = `doc_${randomUUID()}`;
      db.prepare(
        `INSERT INTO source_documents (id, project_id, filename, raw_text, content_hash, char_count, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(documentId, projectId, draft.fileName, draft.text, draft.parsed.hash, draft.parsed.charCount, now);
    } else {
      documentId = latest.id;
      chapterOffset = (
        db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM chapters WHERE document_id = ?').get(documentId) as {
          n: number;
        }
      ).n;
      const combined = `${latest.raw_text}\n\n${draft.text}`;
      db.prepare(
        'UPDATE source_documents SET raw_text = ?, content_hash = ?, char_count = ? WHERE id = ?',
      ).run(combined, hashText(combined), combined.length, documentId);
    }

    const insertChapter = db.prepare(
      `INSERT INTO chapters (id, document_id, seq, title, content, content_hash) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const chapter of draft.parsed.chapters) {
      insertChapter.run(
        `ch_${randomUUID()}`,
        documentId,
        chapter.seq + chapterOffset,
        chapter.title,
        chapter.content,
        chapter.contentHash,
      );
    }

    const maxSeq = (
      db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM episodes WHERE project_id = ?').get(projectId) as {
        n: number;
      }
    ).n;

    for (const group of groups) {
      const script = assembleScript(group.chapters);
      const scriptHash = hashText(script);
      const chapterFrom = group.chapterFrom + chapterOffset;
      const chapterTo = group.chapterTo + chapterOffset;

      if (mode === 'append') {
        db.prepare(
          `INSERT INTO episodes (id, project_id, seq, title, chapter_from, chapter_to, script_text, script_hash,
                                 duration_target, aspect_ratio, resolution, source_document_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          `ep_${randomUUID()}`,
          projectId,
          maxSeq + group.seq,
          group.title,
          chapterFrom,
          chapterTo,
          script,
          scriptHash,
          episodeDuration,
          episodeAspect,
          '1080p',
          documentId,
          now,
          now,
        );
        continue;
      }

      const current = db
        .prepare('SELECT id FROM episodes WHERE project_id = ? AND seq = ?')
        .get(projectId, group.seq) as { id: string } | undefined;

      if (current) {
        // 保留 id：分镜与视频都挂在它下面，改的只是剧本
        db.prepare(
          `UPDATE episodes
             SET title = ?, chapter_from = ?, chapter_to = ?, script_text = ?, script_hash = ?,
                 source_document_id = ?, updated_at = ?
           WHERE id = ?`,
        ).run(group.title, chapterFrom, chapterTo, script, scriptHash, documentId, now, current.id);
      } else {
        db.prepare(
          `INSERT INTO episodes (id, project_id, seq, title, chapter_from, chapter_to, script_text, script_hash,
                                 duration_target, aspect_ratio, resolution, source_document_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          `ep_${randomUUID()}`,
          projectId,
          group.seq,
          group.title,
          chapterFrom,
          chapterTo,
          script,
          scriptHash,
          episodeDuration,
          episodeAspect,
          '1080p',
          documentId,
          now,
          now,
        );
      }
    }

    if (mode === 'overwrite') {
      db.prepare('DELETE FROM episodes WHERE project_id = ? AND seq > ?').run(projectId, groups.length);
    }

    db.prepare(
      `INSERT INTO import_batches (id, project_id, document_id, mode, summary_json, applied_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(batchId, projectId, documentId, mode, JSON.stringify(plan.summary), now);

    db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now, projectId);
  });

  run();
  drafts.delete(token);
  return { batchId, summary: plan.summary };
}
