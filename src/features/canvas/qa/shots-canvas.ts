// 画布傍支自检：分镜铺入集级画布的清单、落地与去重。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import assert from 'node:assert/strict';
import { buildEpisodeCanvasSeed } from '../../film';
import { openCreationCanvasWindow } from '..';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor } from '../../../qa/dom';
import { waitForCanvasWindow } from './ai-canvas';

/**
 * 分镜铺入集级画布：清单结构 → 画布落地 → 重复打开不重复铺。
 * 挑库里段最多的一套分镜，只读，不改分镜数据。
 */
export async function runShotsCanvasQa(): Promise<void> {
  const set = getDatabase()
    .prepare(
      `SELECT s.episode_id AS episodeId, s.duration_target AS durationTarget, s.set_id AS setId, COUNT(*) AS segs
         FROM segments s
        WHERE s.set_id IS NOT NULL
        GROUP BY s.episode_id, s.duration_target, s.set_id
        ORDER BY segs DESC
        LIMIT 1`,
    )
    .get() as { episodeId: string; durationTarget: number; setId: string; segs: number } | undefined;
  if (!set) {
    console.log('[qa] 库里还没有带套的分镜，跳过分镜铺画布自检');
    return;
  }
  const episode = getDatabase()
    .prepare('SELECT project_id AS projectId FROM episodes WHERE id = ?')
    .get(set.episodeId) as { projectId: string } | undefined;
  if (!episode) {
    console.log('[qa] 找不到这一集，跳过');
    return;
  }

  const seed = buildEpisodeCanvasSeed({
    episodeId: set.episodeId,
    durationTarget: set.durationTarget,
    setId: set.setId,
  });
  const keys = new Set(seed.assets.map((asset) => asset.key));
  const stray = seed.segments.flatMap((segment) => segment.assetKeys.filter((key) => !keys.has(key)));
  console.log('[qa] 分镜清单 =', JSON.stringify({
    segments: seed.segments.length,
    assets: seed.assets.length,
    missing: seed.missingAssetNames.length,
    emptyPrompts: seed.segments.filter((segment) => !segment.prompt.trim()).length,
    stray: stray.length,
    duplicated: keys.size !== seed.assets.length,
  }));
  if (seed.segments.length === 0) {
    console.log('[qa] 清单为空，跳过');
    return;
  }

  const expectedNodes = seed.segments.length + seed.assets.length;
  const snapshot = async (target: BrowserWindow): Promise<{
    nodes: Array<{ id: string; promptLength: number; promptHead: string }>;
    edges: string[];
  } | null> => target.webContents.executeJavaScript(`(() => {
    const state = window.__starmixCanvasQa?.state?.();
    if (!state) return null;
    return {
      nodes: state.nodes.map((node) => ({
        id: node.id,
        promptLength: typeof node.data?.prompt === 'string' ? node.data.prompt.length : -1,
        promptHead: typeof node.data?.prompt === 'string' ? node.data.prompt.slice(0, 40) : '',
      })),
      edges: state.edges.map((edge) => edge.id),
    };
  })()`);

  const open = (): void => openCreationCanvasWindow(episode.projectId, {
    episodeId: set.episodeId,
    setId: set.setId,
    durationTarget: set.durationTarget,
    name: seed.name,
  });

  open();
  const target = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!target) {
    console.log('[qa] 画布窗口未打开');
    return;
  }
  const landed = await waitFor(
    target,
    `(window.__starmixCanvasQa?.state?.().nodes.length ?? 0) >= ${expectedNodes}`,
    30_000,
  );
  await delay(1200);
  const first = await snapshot(target);

  const missingNodes = seed.segments.filter((segment) => !first?.nodes.some((node) => node.id === `stmt-seg-${segment.segmentId}`)).length;
  const promptMismatch = seed.segments.filter((segment) => {
    const node = first?.nodes.find((item) => item.id === `stmt-seg-${segment.segmentId}`);
    return !node || node.promptLength !== segment.prompt.length || node.promptHead !== segment.prompt.slice(0, 40);
  }).length;
  const edgeIds = new Set(first?.edges ?? []);
  const missingEdges = seed.segments.reduce(
    (total, segment) => total + segment.assetKeys.filter((key) => !edgeIds.has(`stmt-edge-${segment.segmentId}-${key}`)).length,
    0,
  );
  console.log('[qa] 画布落地 =', JSON.stringify({
    landed,
    nodes: first?.nodes.length ?? 0,
    expectedNodes,
    edges: first?.edges.length ?? 0,
    missingNodes,
    missingEdges,
    promptMismatch,
  }));

  await delay(2200);
  const saveState = (await target.webContents.executeJavaScript(`(() => {
    const s = window.__starmixCanvasQa.state();
    return { failure: s.autoSaveFailure ?? null, status: s.projectLoadStatus };
  })()`)) as { failure: unknown; status: string };
  console.log('[qa] 自动保存 =', JSON.stringify(saveState));
  assert.equal(saveState.failure, null, '铺入带 filePath 的分镜后自动保存不应失败');
  const shot = path.join(qaArtifactDir(), 'qa-shots-canvas.png');
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  console.log('[qa] 分镜铺入画布截图 →', shot);

  // 窗口开着同一份画布时再点一次：只发刷新消息，不重载窗口，也不重复铺
  open();
  await delay(2600);
  const refreshed = await snapshot(target);
  console.log('[qa] 同窗口再点一次 =', JSON.stringify({
    nodes: refreshed?.nodes.length ?? 0,
    expectedNodes,
    reloaded: !target || target.isDestroyed(),
  }));

  // 关掉再开：走已有的映射重新进同一份画布，清单不变时不该再长节点
  target.close();
  await delay(1200);
  open();
  const reopened = await waitForCanvasWindow('创作画布 · 织星 Starmix');
  if (!reopened) {
    console.log('[qa] 画布重开失败');
    return;
  }
  await waitFor(reopened, `document.querySelectorAll('.react-flow__node').length >= ${expectedNodes}`, 20_000);
  await delay(2200);
  const second = await snapshot(reopened);
  console.log('[qa] 重复打开后节点 =', JSON.stringify({
    nodes: second?.nodes.length ?? 0,
    expectedNodes,
    duplicated: (second?.nodes.length ?? 0) > expectedNodes,
  }));
  const reopenedSave = (await reopened.webContents.executeJavaScript(`(() => {
    const s = window.__starmixCanvasQa.state();
    return { failure: s.autoSaveFailure ?? null };
  })()`)) as { failure: unknown };
  assert.equal(reopenedSave.failure, null, '重开画布后自动保存仍不应失败');
  const reopenShot = path.join(qaArtifactDir(), 'qa-shots-canvas-reopen.png');
  await writeFile(reopenShot, (await reopened.webContents.capturePage()).toPNG());
  console.log('[qa] 重开截图 →', reopenShot);
}
