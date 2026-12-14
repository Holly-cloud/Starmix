// 「图」环界面自检：资产页的用户补充设定与参考图形象描述。
import { BrowserWindow } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, enterFirstProject } from '../../../qa/dom';

/**
 * 资产页「用户补充设定 + 参考图形象描述」自检。
 *
 * 两件事：确认两个输入口真的在界面上；在隔离库里跑一次读写往返。
 * 不调用模型——生成描述要花用户的钱，那一步留给手动。
 */
export async function runAssetBriefQa(window: BrowserWindow): Promise<void> {
  if (!(await enterFirstProject(window))) throw new Error('首页没有可进入的项目');
  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="assets"]')?.click()`);
  if (!(await waitFor(window, `Boolean(document.querySelector('.assetitem'))`, 10_000))) {
    throw new Error('资产列表没有加载出来');
  }

  const picked = (await window.webContents.executeJavaScript(`(() => {
    const items = [...document.querySelectorAll('.assetitem')];
    const withImage = items.find((el) => /张候选图/.test(el.textContent || ''));
    if (!withImage) return null;
    withImage.click();
    return withImage.textContent.trim();
  })()`)) as string | null;
  if (!picked) throw new Error('没有带候选图的资产，形象描述无从验证');

  if (!(await waitFor(window, `Boolean(document.querySelector('.assetnote textarea'))`, 8000))) {
    throw new Error('资产详情里没有「用户补充设定」输入框');
  }
  if (!(await waitFor(window, `Boolean(document.querySelector('.assetbrief textarea'))`, 8000))) {
    throw new Error('候选图下面没有形象描述编辑块');
  }

  if (process.env['STARMIX_DATA_DIR']) {
    const round = (await window.webContents.executeJavaScript(`(async () => {
      const project = (await window.starmix.listProjects())[0];
      const assets = await window.starmix.listAssets(project.id);
      const target = assets.find((item) => item.imageCount > 0);
      const detail = await window.starmix.getAssetDetail(target.id);
      const image = detail.images[0];
      await window.starmix.saveAssetSettingNote(detail.id, '自检：缠在身上的确实是一条铁链');
      await window.starmix.saveAssetBrief(image.id, '自检：深色短打，袖口卷到小臂');
      const after = await window.starmix.getAssetDetail(detail.id);
      return { note: after.settingNote, brief: after.images.find((item) => item.id === image.id)?.brief ?? '' };
    })()`)) as { note: string; brief: string };
    if (!round.note.includes('铁链')) throw new Error('用户补充设定没有写回');
    if (!round.brief.includes('深色短打')) throw new Error('形象描述没有写回');
    console.log('[qa] 设定与形象描述的读写往返正常');
  }

  // 真实调用一次看图生成：默认关闭（要花 token），需要时设 STARMIX_QA_BRIEF_GEN=1。
  // 不设 STARMIX_DATA_DIR 时用真实配置里的服务，只写隔离库。
  if (process.env['STARMIX_QA_BRIEF_GEN'] === '1') {
    const generated = (await window.webContents.executeJavaScript(`(async () => {
      const project = (await window.starmix.listProjects())[0];
      const assets = await window.starmix.listAssets(project.id);
      const target = assets.find((item) => item.imageCount > 0);
      const detail = await window.starmix.getAssetDetail(target.id);
      const image = detail.images[0];
      const text = await window.starmix.generateAssetBrief(image.id);
      const after = await window.starmix.getAssetDetail(target.id);
      return { text, saved: after.images.find((item) => item.id === image.id)?.brief ?? '' };
    })()`)) as { text: string; saved: string };
    if (!generated.text) throw new Error('看图生成的描述为空');
    if (generated.saved !== generated.text) throw new Error('看图生成的描述没有写回数据库');
    console.log(`[qa] 看图生成成功：${generated.text}`);
  }

  // 描述块在候选图下面，滚到它再拍
  await window.webContents.executeJavaScript(`document.querySelector('.assetbrief')?.scrollIntoView({ block: 'center' })`);
  await delay(250);
  const shot = await window.webContents.capturePage();
  await writeFile(path.join(qaArtifactDir(), 'qa-asset-brief.png'), shot.toPNG()).catch(() => undefined);
  console.log('[qa] 资产页设定与形象描述自检通过');
}
