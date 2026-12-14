// 小说导入：解析 → 生成变更计划（diff）→ 事务落库。
//
// 两条原则：
// 1. 覆盖导入不删集、只改集：已存在的集保留 id 与下游数据（分镜/视频），
//    剧本指纹一变，下游自动标黄——正是标黄机制该发挥作用的地方。
// 2. 只有「新切分比原来少了几集」才会删集，且删前列清会一并消失的段落与视频。

import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../../platform/core/db';
import { hashText } from '../../../../../db/lib/hash.mjs';
import { parseNovel, detectChapterFormat, assembleScript, groupIntoEpisodes } from '../../screenplay';
import type { ParsedNovel } from '../../screenplay';
import { hasManualEdits } from './episodes';
import type {
  ImportMode,
  ImportResult,
  ImportSummary,
  ParsedNovelInfo,
} from '../../../../platform/contract';

interface Draft {
  token: string;
  fileName: string;
  text: string;
  parsed: ParsedNovel;
  createdAt: number;
}

/** 导入只负责建集；段长与画幅在拆镜准备页按集决定 */
const NEW_EPISODE_DURATION = 30;
const NEW_EPISODE_ASPECT = '16:9';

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

/** 解析文本并留在主进程，只把摘要和 token 交给渲染进程。
 *  章节格式先交给模型判断；模型不可用或判断不合法会直接报错，不退回旧规则。 */
export async function parseDraft(text: string, fileName: string): Promise<ParsedNovelInfo> {
  const format = await detectChapterFormat(text);
  const parsed = parseNovel(text, format);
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
    detection: format,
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
): ImportSummary {
  const draft = requireDraft(token);
  const size = normalizePerEpisode(perEpisode);
  const groups = groupIntoEpisodes(draft.parsed.chapters, size);
  const existing = loadExisting(projectId);

  let added = 0;
  let replaced = 0;
  let deleted = 0;
  let manualEditsLost = 0;
  let segmentsAffected = 0;
  let videosAffected = 0;

  if (mode === 'append') {
    // 追加只在末尾接新集，不碰已有内容
    added = groups.length;
  } else {
    for (const group of groups) {
      const current = existing.find((episode) => episode.seq === group.seq);
      if (!current) {
        added += 1;
        continue;
      }
      replaced += 1;
      segmentsAffected += current.segments;
      videosAffected += current.videos;
      if (hasManualEdits(current)) manualEditsLost += 1;
    }
    for (const episode of existing) {
      if (episode.seq <= groups.length) continue;
      deleted += 1;
      segmentsAffected += episode.segments;
      videosAffected += episode.videos;
      if (hasManualEdits(episode)) manualEditsLost += 1;
    }
  }

  return { added, replaced, deleted, manualEditsLost, segmentsAffected, videosAffected };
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
  const summary = planImport(projectId, token, mode, perEpisode);

  const batchId = `imp_${randomUUID()}`;
  const now = Date.now();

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
          NEW_EPISODE_DURATION,
          NEW_EPISODE_ASPECT,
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
          NEW_EPISODE_DURATION,
          NEW_EPISODE_ASPECT,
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
    ).run(batchId, projectId, documentId, mode, JSON.stringify(summary), now);

    db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now, projectId);
  });

  run();
  drafts.delete(token);
  return { batchId, summary };
}
