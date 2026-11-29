// 结构回归：目录清单与磁盘互相核对。
//
// 为什么要有：README 的目录表曾经漏掉 creation-canvas、src/main、scripts/fixtures，
// 这类漂移 tsc 与功能测试都看不见，只能专门扫一遍（同类问题见 test-paths.mjs）。
// 名单的唯一事实源是 docs/architecture/README.md 的 structure 区块，测试只解析、不另存一份。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const docPath = 'docs/architecture/README.md';
let checks = 0;
const ok = (name, fn) => { fn(); checks += 1; console.log('  ok   ' + name); };

const read = (file) => readFileSync(path.join(root, file), 'utf8');
const abs = (p) => path.join(root, p.replace(/\/$/, ''));
const isDir = (p) => existsSync(abs(p)) && statSync(abs(p)).isDirectory();
const listDirs = (p) => readdirSync(abs(p), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => `${p.replace(/\/$/, '')}/${entry.name}/`);
const join = (dir, name) => (dir ? `${dir}/${name}` : name);

/** 递归列出某目录下指定后缀的文件（路径相对仓库根，统一用 /） */
function walkFiles(dir, exts) {
  const found = [];
  for (const entry of readdirSync(abs(dir), { withFileTypes: true })) {
    const child = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walkFiles(child, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) found.push(child);
  }
  return found;
}

/** 抓静态 import / export-from / 动态 import() 里的模块说明符 */
function specifiersOf(file) {
  const text = read(file);
  const specs = [];
  for (const hit of text.matchAll(/(?:from\s*|import\s*\(\s*)['"]([^'"]+)['"]/g)) specs.push(hit[1]);
  for (const hit of text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) specs.push(hit[1]);
  return specs;
}

/** 清单区块的每行：目录、环、说明（目录保留尾部斜杠） */
function structureRows() {
  const text = read(docPath);
  const begin = text.indexOf('<!-- structure:begin -->');
  const end = text.indexOf('<!-- structure:end -->');
  assert.ok(begin >= 0 && end > begin, `${docPath} 缺少 structure:begin / structure:end 区块`);
  return text.slice(begin, end).split('\n').flatMap((line) => {
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    const hit = cells[0]?.match(/^`([^`]+)`$/);
    return hit ? [{ dir: hit[1], ring: cells[1], what: cells[2] }] : [];
  });
}

/** 清单区块第一列登记的目录（路径带尾部斜杠） */
const documented = () => structureRows().map((row) => row.dir);

// 环只有这七种；两个容器目录不属于具体环，用 — 占位
const RINGS = new Set(['文', '图', '镜', '画', '平台', '支撑', '傍支']);
const CONTAINERS = new Set(['src/features/', 'src/platform/']);

// 运行期目录（git 不入库、由 npm run 生成）不参与空目录检查
const RUNTIME_DIRS = new Set(['node_modules', '.git', '.tmp', '.screenshots', 'data', 'out']);

function walkEmpty(dir) {
  const found = [];
  for (const entry of readdirSync(abs(dir), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (RUNTIME_DIRS.has(entry.name) || /^release/.test(entry.name)) continue;
    const child = join(dir, entry.name);
    if (readdirSync(abs(child)).length === 0) found.push(child);
    else found.push(...walkEmpty(child));
  }
  return found;
}

ok('清单里登记的目录都存在', () => {
  const missing = documented().filter((dir) => !isDir(dir));
  assert.deepEqual(missing, [], '这些目录登记了但磁盘上没有，删掉这一行或补回目录');
});

ok('清单每行的环字段合法', () => {
  const bad = structureRows()
    .filter((row) => !(row.ring === '—' && CONTAINERS.has(row.dir)) && !RINGS.has(row.ring))
    .map((row) => `${row.dir} → ${row.ring}`);
  assert.deepEqual(bad, [], '环只允许 文/图/镜/画/平台/支撑/傍支（容器行 src/features/、src/platform/ 用 —）');
});

ok('features / platform 下的模块都登记了', () => {
  const listed = new Set(documented());
  const undeclared = ['src/features', 'src/platform']
    .flatMap((parent) => listDirs(parent))
    .filter((dir) => !listed.has(dir));
  assert.deepEqual(undeclared, [], '新增了模块但没进 docs/architecture/README.md 的清单');
});

ok('每个域都有 index.ts 门面', () => {
  const missing = listDirs('src/features')
    .filter((dir) => !existsSync(abs(`${dir}index.ts`)));
  assert.deepEqual(missing, [], '域缺 index.ts，域外只能直接 import 它的 main/');
});

ok('platform 不依赖 features（src/platform/contract.ts 只转发各域 contract 类型）', () => {
  const offenders = [];
  for (const file of walkFiles('src/platform', ['.ts', '.mjs'])) {
    for (const spec of specifiersOf(file)) {
      if (!spec.includes('features/')) continue;
      const isContractForward = file === 'src/platform/contract.ts'
        && /(^|\/)features\/[^/]+\/contract$/.test(spec);
      if (!isContractForward) offenders.push(`${file} → ${spec}`);
    }
  }
  assert.deepEqual(offenders, [], 'platform 只能依赖 platform；跨域类型放各域 contract.ts，由 src/platform/contract.ts 转发');
});

ok('features 域间依赖不成环', () => {
  const domains = listDirs('src/features').map((dir) => dir.replace(/^src\/features\//, '').replace(/\/$/, ''));
  const graph = new Map(domains.map((domain) => [domain, new Set()]));
  for (const domain of domains) {
    for (const file of walkFiles(`src/features/${domain}`, ['.ts', '.tsx', '.mjs'])) {
      for (const spec of specifiersOf(file)) {
        if (!spec.startsWith('.')) continue;
        const target = path.relative(root, path.resolve(root, path.dirname(file), spec)).replace(/\\/g, '/');
        const hit = target.match(/^src\/features\/([^/]+)/);
        if (hit && hit[1] !== domain) graph.get(domain).add(hit[1]);
      }
    }
  }
  const state = new Map();
  const stack = [];
  let cycle = null;
  const visit = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (state.get(next) === 1) {
        cycle = [...stack.slice(stack.indexOf(next)), next].join(' → ');
        return;
      }
      if (!state.get(next)) visit(next);
      if (cycle) return;
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const domain of domains) if (!state.get(domain)) visit(domain);
  assert.equal(cycle, null, `域间依赖成环：${cycle}。先拆环，不要靠门面掩盖`);
});

ok('域的 renderer 之间不互相 import', () => {
  const offenders = [];
  for (const domainDir of listDirs('src/features')) {
    const domain = domainDir.replace(/^src\/features\//, '').replace(/\/$/, '');
    const renderer = `${domainDir}renderer/`;
    if (!isDir(renderer)) continue;
    for (const file of walkFiles(renderer, ['.ts', '.tsx', '.mjs'])) {
      for (const spec of specifiersOf(file)) {
        if (!spec.startsWith('.')) continue;
        const target = path.relative(root, path.resolve(root, path.dirname(file), spec)).replace(/\\/g, '/');
        const hit = target.match(/^src\/features\/([^/]+)\/renderer/);
        if (hit && hit[1] !== domain) offenders.push(`${file} → ${spec}`);
      }
    }
  }
  assert.deepEqual(offenders, [], '域的 renderer 只能经 props / contract 交换，不能直接 import 另一个域的 renderer');
});

ok('仓库里没有空目录（运行期 data/out/release*、.tmp、.screenshots 除外）', () => {
  assert.deepEqual(walkEmpty(''), [], '出现空目录：填内容或删掉，不留占位');
});

ok('每个技能目录都有 skill.json', () => {
  const skillDirs = [...listDirs('skills')];
  for (const domain of listDirs('src/features')) {
    if (isDir(`${domain}skills`)) skillDirs.push(...listDirs(`${domain}skills`));
    for (const sub of listDirs(domain)) {
      if (isDir(`${sub}skills`)) skillDirs.push(...listDirs(`${sub}skills`));
    }
  }
  const missing = skillDirs.filter((dir) => !existsSync(abs(`${dir}skill.json`)));
  assert.deepEqual(missing, [], '技能目录缺 skill.json，装载器会跳过它');
});

ok('.mjs 实现旁都有同名 .d.mts（测试与脚本除外）', () => {
  const missing = [...walkFiles('src', ['.mjs']), ...walkFiles('db/lib', ['.mjs'])]
    .filter((file) => !file.includes('/test/'))
    .filter((file) => !existsSync(abs(file.replace(/\.mjs$/, '.d.mts'))));
  assert.deepEqual(missing, [], '被 TS import 的 .mjs 要有同名 .d.mts，否则类型解析会退化成 any');
});

console.log(`结构回归：${checks} 项通过`);
