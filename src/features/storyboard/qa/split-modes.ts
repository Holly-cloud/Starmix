// 「镜」环自检：Q 版头面 / 可删并 / 武戏三种模式的提示词与落库。
import { getDatabase } from '../../../platform/core/db';
import { applySplit } from '..';
import { saveProvider, setBinding } from '../../../platform/config/config';
import { previewSegmentPrompt } from '../../film';
import { qaSplitSegment } from '../../../qa/dom';
import { screenplayServer } from '../../writing/qa/script';

/**
 * 多模式自检（COCO-30 / 31 / 32）：Q版头面 + 可删并 + 武戏开，真调一次模型。
 * 检查四件事：规则拼进了提示词、模式原样带回、落库正确、画页提示词带同款风格尾；
 * 再用「正常 + 原词锁定 + 武戏关」跑一次，确认关掉的规则不会残留。
 */
export async function runSplitModesQa(): Promise<void> {
  const prompts: string[] = [];
  const server = screenplayServer({ capture: prompts });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;

  const created = saveProvider({
    kind: 'llm',
    name: '本地模拟服务',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    model: 'mock-model',
    apiKey: 'sk-mock',
  });
  const providerId =
    created.providers.find((item) => item.baseUrl === `http://127.0.0.1:${port}/v1`)?.id ?? null;
  setBinding({ task: 'shot-split', providerId, model: null, temperature: null });

  const episode = getDatabase().prepare('SELECT id FROM episodes ORDER BY seq LIMIT 1').get() as
    | { id: string }
    | undefined;
  if (!episode) {
    server.close();
    return;
  }

  const on = await qaSplitSegment({
    episodeId: episode.id,
    seq: 1,
    text: '',
    durationTarget: 15,
    carryIn: null,
    performanceMode: 'chibi',
    dialogueMode: 'adapt',
    combat: true,
    extraPrompt: '所有镜头都用固定机位，不要推拉',
  });
  const sent = prompts[prompts.length - 1] ?? '';

  const off = await qaSplitSegment({
    episodeId: episode.id,
    seq: 1,
    text: '',
    durationTarget: 15,
    carryIn: null,
    performanceMode: 'normal',
    dialogueMode: 'locked',
    combat: false,
    extraPrompt: null,
  });
  const offSent = prompts[prompts.length - 1] ?? '';

  const sentSystem = JSON.parse(sent).messages?.[0]?.content ?? '';
  const offSystem = JSON.parse(offSent).messages?.[0]?.content ?? '';

  const checks: Array<[string, boolean]> = [
    ['表演规则拼进提示词', sent.includes('Q 版头面') && sent.includes('起势')],
    ['台词规则换成可删并', sent.includes('台词可按镜删并') && !sent.includes('台词原词锁定')],
    ['武戏规则拼进提示词', sent.includes('按交锋写') && sent.includes('完整触发链')],
    ['关掉后不残留', !offSent.includes('按交锋写') && !offSent.includes('Q 版头面') && offSent.includes('台词原词锁定')],
    ['模式原样带回', on.performanceMode === 'chibi' && on.dialogueMode === 'adapt' && on.combat === true],
    ['正常版不带武戏', off.performanceMode === 'normal' && off.dialogueMode === 'locked' && off.combat === false],
    [
      '系统提示词排在身份之前',
      sentSystem.startsWith('【用户追加的要求') &&
        sentSystem.indexOf('所有镜头都用固定机位') < sentSystem.indexOf('你是短剧分镜师'),
    ],
    ['没写系统提示词时不加料', !offSystem.includes('用户追加的要求')],
    ['手写提示词只进有它的那次版本', on.promptVersion.includes('+plan@') && on.promptVersion !== off.promptVersion],
  ];

  if (on.problem) throw new Error(`多模式自检：这一段有问题（${on.problem}）`);

  applySplit({
    snapshotId: on.snapshotId,
    episodeId: episode.id,
    durationTarget: 15,
    mode: 'replace',
    items: [
      {
        snapshotId: on.snapshotId, sourceIndex: on.sourceIndex,
        title: on.title,
        durationTarget: on.durationTarget,
        carryIn: on.carryIn,
        carryOut: on.carryOut,
        performanceMode: on.performanceMode,
        dialogueMode: on.dialogueMode,
        combat: on.combat,
        promptVersion: on.promptVersion,
        missing: on.missing,
        combatBible: on.combatBible, soundscape: on.soundscape, music: on.music,
        shots: on.shots,
      },
    ],
  });

  const row = getDatabase()
    .prepare(
      `SELECT id, performance_mode, dialogue_mode, combat, prompt_version, missing_assets
         FROM segments WHERE episode_id = ? AND duration_target = 15
        ORDER BY seq DESC LIMIT 1`,
    )
    .get(episode.id) as {
    id: string;
    performance_mode: string;
    dialogue_mode: string;
    combat: number;
    prompt_version: string | null;
    missing_assets: string | null;
  };

  checks.push([
    '落库：三个模式',
    row.performance_mode === 'chibi' && row.dialogue_mode === 'adapt' && row.combat === 1,
  ]);
  checks.push([
    '落库：版本带两份提示词',
    Boolean(row.prompt_version?.includes('shot-split@') && row.prompt_version?.includes('+plan@')),
  ]);

  // COCO-34：cast 只可能是库里的名字，且写库时就绑好；缺失的单独提示
  const bound = getDatabase()
    .prepare(
      `SELECT COUNT(*) AS n FROM shot_assets sa
         JOIN shots sh ON sh.id = sa.shot_id
        WHERE sh.segment_id = ?`,
    )
    .get(row.id) as { n: number };
  checks.push(['落库：镜头资产已自动绑定', bound.n > 0]);
  checks.push([
    '落库：缺失资产单独记',
    on.missing.includes('狱警甲') &&
      (row.missing_assets ?? '').includes('狱警甲'),
  ]);

  const tail = previewSegmentPrompt(row.id);
  checks.push(['画页提示词带风格尾', tail.includes('【表演风格】Q 版头面')]);
  // COCO-35：资产区按角色 / 场景 / 道具分三行，不标镜号
  checks.push([
    '画页提示词资产分三类',
    tail.includes('【角色】') && tail.includes('【场景】') && !tail.includes('【出场角色与场景】'),
  ]);

  for (const [name, ok] of checks) console.log(`[qa] ${ok ? 'ok  ' : 'FAIL'} ${name}`);
  server.close();
  if (checks.some(([, ok]) => !ok)) throw new Error('多模式自检未通过');
}
