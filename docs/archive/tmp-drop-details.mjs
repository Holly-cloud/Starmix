// 一次性：视频提示词不再携带资产长描述（只保留指图与身份锚点）
import { readFileSync, writeFileSync } from 'node:fs';

function edit(file, fn) {
  const raw = readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const src = raw.replace(/\r\n/g, '\n');
  const out = fn(src);
  if (out === src) throw new Error('未产生改动: ' + file);
  writeFileSync(file, out.split('\n').join(eol));
  console.log('改 ' + file);
}
const need = (t, s) => { if (!t.includes(s)) throw new Error('未命中: ' + JSON.stringify(s.slice(0, 60))); return t; };
const swap = (t, a, b) => { need(t, a); return t.split(a).join(b); };

// ── 提示词：删掉「Visual details to preserve」整句 ──
edit('src/shared/video.mjs', (t) => {
  t = swap(
    t,
    `    const description = String(ref.description ?? '').trim();
    // 只放资产卡上的一句核心描述：完整视觉细节由生图提示词负责，
    // 视频模型这边本来就拿到了参考图，长文本只会和画面打架。
    const summary = String(ref.summary ?? '').trim().slice(0, 120);
    const details = summary ? \` Key visual anchors: \${summary}.\` : '';
    return \`\${subject} is the \${role} named \${name}, with its appearance and visual identity defined by \${picture}.\${details} Preserve the identity, material cues, color palette, and spatial role of this reference.\`;`,
    `    // 外观细节以参考图为准：资产生图提示词里已经写足了视觉细节，
    // 这里再抄一遍只会和画面打架，还白占篇幅（用户 2026-11-10 指出）。
    return \`\${subject} is the \${role} named \${name}, with its appearance and visual identity defined by \${picture}. Preserve the identity, material cues, color palette, and spatial role of this reference.\`;`,
  );
  t = swap(
    t,
    `    const desc = String(item.summary ?? item.description ?? '')
      .trim()`,
    `    const desc = String(item.description ?? '')
      .trim()`,
  );
  return t;
});

// ── 数据来源：撤掉多余的 asset_description 取值 ──
edit('src/main/render/videogen.ts', (t) => {
  t = swap(
    t,
    `  assetName: string;
  versionLabel: string;
  /** 版本长描述：只用于生图提示词，不进视频提示词 */
  description: string | null;
  /** 资产卡上的一句核心描述：视频提示词只用这个 */
  summary: string | null;`,
    `  assetName: string;
  versionLabel: string;
  description: string | null;`,
  );
  t = swap(
    t,
    `  version_description: string | null;
  asset_description: string | null;
  file_path: string;`,
    `  version_description: string | null;
  file_path: string;`,
  );
  t = swap(
    t,
    `              av.description AS version_description, a.description AS asset_description,
              ai.file_path, ai.is_primary, ai.created_at,`,
    `              av.description AS version_description, ai.file_path, ai.is_primary, ai.created_at,`,
  );
  t = swap(
    t,
    `        GROUP BY ai.id, ai.asset_version_id, a.name, av.label, av.description, a.description,
                 ai.file_path, ai.is_primary, ai.created_at`,
    `        GROUP BY ai.id, ai.asset_version_id, a.name, av.label, av.description,
                 ai.file_path, ai.is_primary, ai.created_at`,
  );
  t = swap(
    t,
    `       description: row.version_description,
      summary: row.asset_description,
      role: REFERENCE_ROLES[roleRank],`,
    `       description: row.version_description,
      role: REFERENCE_ROLES[roleRank],`,
  );
  t = swap(
    t,
    `        description: row.description,
        summary: row.summary,
        subjectLabel: \`<Subject \${index + 1}>\`,`,
    `        description: row.description,
        subjectLabel: \`<Subject \${index + 1}>\`,`,
  );
  t = swap(
    t,
    `  const shotReferences = new Map<number, Array<{ index: number; name: string; role: ShotAssetRole; description: string | null; summary: string | null; subjectLabel: string }>>();`,
    `  const shotReferences = new Map<number, Array<{ index: number; name: string; role: ShotAssetRole; description: string | null; subjectLabel: string }>>();`,
  );
  t = swap(
    t,
    `      \`SELECT a.name, sa.role, a.description
         FROM shots sh`,
    `      \`SELECT a.name, sa.role, av.description
         FROM shots sh`,
  );
  t = swap(
    t,
    `      role: row.role,
      description: row.description,
      summary: row.summary,
      subjectLabel: \`<Subject \${index + 1}>\`,`,
    `      role: row.role,
      description: row.description,
      subjectLabel: \`<Subject \${index + 1}>\`,`,
  );
  return t;
});
