// 「镜」环界面自检：分镜对白、资产绑定、导出与假分镜夹具。
import { BrowserWindow } from 'electron';
import { getDatabase } from '../../../platform/core/db';
import { buildShotsMarkdown } from '../main/store/shots';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { qaArtifactDir, delay, waitFor, clickByText, openShotsPage } from '../../../qa/dom';

/** 分镜自检：改第一镜对白 → 保存 → 等提示（验证校验条与落库） */
export async function runShotsQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.shotcard'))`, 8000);
  if (!ready) return;

  const changed = await waitFor(
    window,
    `(() => {
      const el = document.querySelector('.shotcard [data-field="dialogue"]');
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '自检修改的对白');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  if (!changed) return;

  await delay(250);
  await clickByText(window, '保存本段');
  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('已保存')))`,
    8000,
  );
  await delay(600);
}

/** 资产绑定自检：打开第一镜的绑定弹窗，勾一个未选资产，保存 */
export async function runShotsBindQa(window: BrowserWindow): Promise<void> {
  if (!(await openShotsPage(window))) return;
  const ready = await waitFor(window, `Boolean(document.querySelector('.shotcard'))`, 8000);
  if (!ready) return;

  await window.webContents.executeJavaScript(`(() => {
    const card = document.querySelector('.shotcard');
    if (!card) return false;
    const btn = [...card.querySelectorAll('button')].find((el) => el.textContent.includes('绑定资产'));
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  })()`);

  const opened = await waitFor(window, `Boolean(document.querySelector('.bindlist'))`, 6000);
  if (!opened) return;

  await window.webContents.executeJavaScript(`(() => {
    const row = document.querySelector('.bindrow:not(.bindrow--on) input[type="checkbox"]')
      || document.querySelector('.bindrow input[type="checkbox"]');
    if (!row) return false;
    row.click();
    return true;
  })()`);

  await delay(200);
  await window.webContents.executeJavaScript(`(() => {
    const btn = document.querySelector('.dialog .btn--primary');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);

  await waitFor(
    window,
    `Boolean([...document.querySelectorAll('.toast')].find((el) => el.textContent.includes('资产已绑定')))`,
    8000,
  );
  await delay(600);
}

/** 导出格式自检：直接生成 Markdown 到 .tmp/qa/qa-shots-export.md，不弹保存框 */
export async function runShotsExportQa(): Promise<void> {
  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) return;
  const { text, segmentCount } = buildShotsMarkdown(episode.id, 30);
  const out = path.join(qaArtifactDir(), 'qa-shots-export.md');
  await writeFile(out, text, 'utf8');
  console.log('[qa] export', segmentCount, '段', Array.from(text).length, '字 →', out);
}

/** 自动拆分用的假分镜：按请求里的段长与镜数配平时长，保证总和正好等于段长 */
export function mockShotPayload(target: number, shots: number): string {
  const unit = Math.floor((target * 1000) / shots / 500) * 500;
  const durations = Array.from({ length: shots }, () => unit);
  let sum = durations.reduce((total, ms) => total + ms, 0);
  let cursor = 0;
  let guard = 0;
  while (sum < target * 1000 && guard < 500) {
    if (durations[cursor] + 500 <= 4000) {
      durations[cursor] += 500;
      sum += 500;
    }
    cursor = (cursor + 1) % shots;
    guard += 1;
  }

  const sizes = ['中景', '近景', '全景', '特写', '远景'];
  const cameras = ['缓推', '固定', '跟拍', '过肩 · 缓推', '横移'];

  return JSON.stringify({
    title: '铁门前的等待',
    carryIn: '雨水打在铁门上，门缝里透出一线光。',
    carryOut: '林深抬手推门，门轴发出一声长响。',
    // 一个对得上的名字、一个对不上的：验证白名单过滤与缺失提示
    missing: ['狱警甲'],
    shots: durations.map((durationMs, index) => ({
      durationMs,
      shotSize: sizes[index % sizes.length],
      camera: cameras[index % cameras.length],
      action: `自检第 ${index + 1} 镜：林深立在铁门前，雨水顺着风衣下摆往下淌。`,
      dialogue: index === 1 ? '有人吗？' : null,
      sfx: index === 0 ? '雨声' : null,
      cast: index % 2 === 0 ? ['林深', '旧仓库'] : ['林深'],
    })),
  });
}

/**
 * 武戏假稿：三处毛病都是故意的——代词、线式写法、机位没方位。
 * 检查器要是没接进链路，这三处不会被发现。
 */
export function wuxiPayload(target: number, shots: number): string {
  const base = JSON.parse(mockShotPayload(target, shots)) as {
    combatBible?: string;
    shots: Array<{ action: string; camera: string }>;
  };
  base.combatBible = [
    '能量锁定：林深的赤红电弧，分叉的电弧和翻卷的红雾，贴着刀锋跳，不是火焰，不是光柱。',
    '技能：回身斩——刀锋贴地扫出一道赤红弧光，一闪即散。',
    '全局：仓库里的一对二近身战，镜头始终在林深侧后。',
  ].join('\n');
  base.shots[0].action = '林深侧身让开半步，他右肘顶上去，撞得铁门震响，锈屑簌簌落下，对面那人弯下腰。';
  base.shots[1].action = '林深一刀斩出，一道刃线扫出去，把对面的人逼退，铁门被撞得震响，锈屑簌簌落下。';
  base.shots[2].camera = '缓推';
  return JSON.stringify(base);
}
