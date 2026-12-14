// 「文」环界面自检：粘贴小说 → 解析 → 确认导入。
import { BrowserWindow } from 'electron';
import { SAMPLE, delay, waitFor, clickByText, openModulePage } from '../../../qa/dom';

export async function runImportQa(window: BrowserWindow, apply = false): Promise<void> {
  // 自检不连真实模型：直接给定 SAMPLE 的章节格式（第一章在第 1 行）
  process.env['STARMIX_QA_CHAPTER_FORMAT'] = JSON.stringify({
    template: '第{n}章',
    firstChapterLine: 1,
    extraHeadings: [],
  });
  // 直接落在导入浮层的前提是已选项目；没有的话先进项目、到「文」页再点导入
  if (!(await waitFor(window, `Boolean(document.querySelector('.sheet__text'))`, 1500))) {
    if (!(await openModulePage(window, 'script'))) return;
    await delay(400);
    await clickByText(window, '导入小说');
  }
  const filled = await waitFor(
    window,
    `(() => {
      const area = document.querySelector('.sheet__text');
      if (!area) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(area, ${JSON.stringify(SAMPLE)});
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  if (!filled) return;

  await delay(300);
  await clickByText(window, '解析文本');

  await waitFor(window, `Boolean(document.querySelector('.chapters__list'))`);
  // 解析完直接出变更汇总，不再有单独的预览步骤
  await waitFor(window, `Boolean(document.querySelector('.chapters__summary'))`);
  await delay(300);

  if (apply) {
    await clickByText(window, '确认导入');
    await waitFor(window, `Boolean(document.querySelector('.toast'))`, 6000);
    await delay(600);
  }
}
