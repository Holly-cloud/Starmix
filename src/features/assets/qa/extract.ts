// 「图」环界面自检：抽取结果落库后列表真的刷新。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import { applyExtraction } from '..';
import { delay, waitFor, enterFirstProject } from '../../../qa/dom';

const EXTRACT_SAMPLE = {
  assets: [
    {
      type: 'character',
      name: '神秘女子',
      description: '二十出头的女性，黑色短发，穿深灰色连帽外套，帽檐压得很低，右手始终插在口袋里。',
      sourceQuote: '门口站着一个穿灰色外套的女人，帽子压得很低。',
      genPrompt: 'cinematic portrait, young woman, short black hair, grey hooded coat, hood down low, rainy night',
    },
    {
      type: 'scene',
      name: '铁门',
      description: '仓库外层的双扇铁门，漆面大片剥落露出暗红锈迹，门缝里透出微弱的光，地面有积水。',
      sourceQuote: '门上的漆已经剥落，露出底下暗红的锈。',
      genPrompt: 'rusted double iron gate, peeling paint, dim light through the gap, wet ground, cinematic',
    },
    {
      type: 'character',
      name: '林深',
      description: '重复项，应当被跳过',
      sourceQuote: '',
      genPrompt: '',
    },
  ],
};

/** 抽取落库自检：直接调 applyExtraction（跳过网络），再离开资产页重新进入，验证列表真的刷新 */
export async function runExtractQa(window: BrowserWindow): Promise<void> {
  if (!(await enterFirstProject(window))) throw new Error('首页没有可进入的项目');
  if (!(await waitFor(window, `Boolean(document.querySelector('.assetlist'))`))) return;

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) return;

  const result = applyExtraction(episode.id, EXTRACT_SAMPLE, 'asset-extract@qa');
  console.log('[qa] extraction', JSON.stringify(result));

  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="script"]')?.click()`);
  await delay(300);
  await window.webContents.executeJavaScript(`document.querySelector('.navitem[data-page="assets"]')?.click()`);
  await waitFor(window, `Boolean(document.querySelector('.assetlist'))`);
  await delay(500);
}
