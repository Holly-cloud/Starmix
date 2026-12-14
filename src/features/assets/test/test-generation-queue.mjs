// 资产出图队列：并发上限、排队推进、批量计数与失败统计。
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { rolldown } from 'rolldown';

const root = process.cwd();
const tmpRoot = path.join(root, '.tmp');
mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, 'generation-queue-'));

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const gates = new Map();
let running = 0;
let peak = 0;

globalThis.window = {
  starmix: {
    getConfig: async () => ({ general: { concurrency: 2 } }),
    previewAssetImage: async (versionId, mode) => ({ versionId, mode, fingerprint: `${versionId}:${mode}` }),
    generateAssetImage: async (versionId) => {
      running += 1;
      peak = Math.max(peak, running);
      const gate = deferred();
      gates.set(versionId, gate);
      try {
        await gate.promise;
      } finally {
        running -= 1;
      }
      return { warning: null };
    },
  },
};

const bundle = await rolldown({
  input: path.join(root, 'src/features/assets/renderer/generation-state.ts'),
  platform: 'node',
  logLevel: 'silent',
});
await bundle.write({ file: path.join(scratch, 'queue.mjs'), format: 'esm' });
await bundle.close();
const queue = await import(pathToFileURL(path.join(scratch, 'queue.mjs')).href);

const input = (assetId) => ({ projectId: 'p1', assetId, versionId: `v-${assetId}`, mode: 'sheet' });
const gateOf = (assetId) => {
  const gate = gates.get(`v-${assetId}`);
  assert.ok(gate, `缺少 ${assetId} 的模拟请求`);
  return gate;
};

try {
  assert.equal(queue.startBatch(['a', 'b', 'c', 'd', 'e'].map(input)), 5);
  await flush();
  let state = queue.getGeneration();
  assert.equal(state.tasks.filter((task) => task.status === 'running').length, 2, '并发上限按配置生效');
  assert.equal(state.tasks.filter((task) => task.status === 'queued').length, 3, '其余任务排队');
  assert.equal(running, 2);

  gateOf('a').resolve();
  await flush();
  await flush();
  state = queue.getGeneration();
  assert.equal(state.tasks.find((task) => task.assetId === 'a').status, 'done');
  assert.equal(state.batch.finished, 1);
  assert.equal(state.tasks.filter((task) => task.status === 'running').length, 2, '完成一个就补下一个');
  assert.equal(state.tasks.find((task) => task.assetId === 'c').status, 'running');

  gateOf('b').resolve();
  gateOf('c').resolve();
  await flush();
  await flush();
  gateOf('d').reject(new Error('模拟失败'));
  await flush();
  await flush();
  state = queue.getGeneration();
  assert.equal(state.tasks.find((task) => task.assetId === 'd').status, 'error', '失败单独记账');
  assert.equal(state.batch.failed, 1);
  assert.equal(state.tasks.find((task) => task.assetId === 'e').status, 'running');

  gateOf('e').resolve();
  await flush();
  await flush();
  state = queue.getGeneration();
  assert.equal(state.batch.finished, 5);
  assert.equal(state.batch.failed, 1);
  assert.equal(state.batch.running, false);
  assert.equal(peak, 2, '峰值并发不超过配置值');

  for (const task of state.tasks) queue.clearGenerationTask(task.assetId);
  queue.clearBatch();
  assert.deepEqual(queue.getGeneration(), { tasks: [], batch: null });

  queue.startGeneration(input('x'));
  queue.startGeneration(input('x'));
  await flush();
  assert.equal(queue.getGeneration().tasks.length, 1, '同一资产不重复入队');
  gateOf('x').resolve();
  await flush();
  await flush();
  assert.equal(queue.getGeneration().tasks[0].status, 'done');

  console.log('asset generation queue tests passed');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
