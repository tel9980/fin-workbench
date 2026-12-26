#!/usr/bin/env node
/* 一条命令跑完全部体检。
 *
 * 为什么要有它：以前 CI 的 YAML 里手写了七行 `node tools/xxx.js`，
 * 本地想「全跑一遍」得自己拼 —— 加一个检查项就要改两处（CI + 记忆）。
 * 现在只有一份清单，CI 和本地都调 `npm test`。
 *
 * 用法：
 *   node tools/test-all.js          先构建，再全跑
 *   node tools/test-all.js --no-build   不重新构建（产物刚生成过时用）
 *   node tools/test-all.js --no-e2e     不跑浏览器端到端（CI 里 e2e 是独立 job，别让发布等它）
 *   node tools/test-all.js --list       只列会跑哪些
 */
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const noE2e = args.includes('--no-e2e');
const onlyList = args.includes('--list');

/* 顺序有依赖：build 先，smoke 依赖产物；其余互不依赖，但按「数据层 → 产物层 → 静态层」排，
   这样第一处失败就是最贴近根因的那一个。 */
const STEPS = [
  { name: '构建单文件', cmd: 'node', args: ['build.js'], skipIf: 'noBuild' },
  { name: '数据层单测', cmd: 'node', args: ['tools/unit.js'] },
  /* 覆盖率不只看百分比，还点名要求 16 个「会写数据 / 直接影响报表」的函数必须被执行到。 */
  { name: '覆盖率基线', cmd: 'node', args: ['tools/coverage.js', '--check'] },
  /* 9000 条记录的账套，量 9 条用户真会等的路径；超基线 3 倍或超 2 秒就红。 */
  { name: '性能闸门', cmd: 'node', args: ['tools/perf-gate.js'] },
  /* v100.4 P0-1：切模块体感的**绝对**预算。perf-gate 只管「比基线慢 3 倍」，没有上限；
     这条管「热态 p95 ≤ 25ms、冷态 ≤ 60ms、含绘制 p95 ≤ 150ms」。 */
  { name: '切模块体感', cmd: 'node', args: ['tools/perf-switch.js'], needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在/i },
  { name: '产物冒烟', cmd: 'node', args: ['tools/smoke-dom.js'] },
  // 线上发的是压缩版：这里只守体积（≤90%），约 2 秒、不开浏览器。
  // 「压缩后能不能起来 / 97 个动作对不对」在 CI 的 e2e job（有 Chromium）里跑。
  { name: '发布产物压缩', cmd: 'node', args: ['tools/minify.js'], needsBuild: true },
  { name: '股东借钱专项', cmd: 'node', args: ['tools/shareholder-test.js'] },
  { name: '勾稽对账', cmd: 'node', args: ['tools/demo-recon.js'] },
  { name: '六场景乱账', cmd: 'node', args: ['tools/demo-scene.js'] },
  /* v177：给每本模拟账随随机塞/改/删/作废/跨月搬/复制/关账/年结，每一步都验
     8 条「账不能散」的硬不变量（利润表算术、税务联动、资产=负债+权益、
     现金流三段和=净增加额、月份两种形态逐位相等、区间=逐月之和、save/reload 一致、
     关账拦截）。不开浏览器，node vm 里跑，约 10 秒。 */
  /* v211：手算标准账（恒达五金 3 个月，每一张表每一行数字手写死）。
     以前的测试都是「代码口径 A 对代码口径 B」，两个一起错就测不出来；这份是标准答案。 */
  { name: '手算标准账', cmd: 'node', args: ['tools/golden-book.js'] },
  /* v237：跨年标准账（2025-11 建账 → 2026-01），手算 4 个月利润/资产/负债/权益/现金桥，
     并把「年结之前 / 结 2025 / 再结 2026 / 先结后撤 / 全撤 / 重结」时报表数字钉死不变。 */
  { name: '跨年标准账', cmd: 'node', args: ['tools/crossyear-book.js'] },
  { name: '模拟数据随机体检', cmd: 'node', args: ['tools/sim-data.js'] },
  /* v236：随机操作序列体检（不变量）—— 随机乱点 24 种子 × 35 步（录单 / 认领 / 核销 / 改金额 / 改期初 / 删单 / 撤销），
     每一步核：勾稽零失败、复式凭证试算平、派生镜像零差、认领不超额、单据 settledBy 指向的流水必须存在。约 5 秒。 */
  /* v258：从「新建账套」开始随机录 24 个月（销售/成本/费用/工资/购置/税/手工调整），逐月凭证核对+勾稽+关账+自动年结。
     约 1.7 秒/本，这里跑 4 本。 */
  { name: '新建账套模拟体检', cmd: 'node', args: ['tools/sim-newbook.js', '--books', '4', '--seed', '258'] },
  { name: '随机操作序列体检', cmd: 'node', args: ['tools/fuzz-invariants.js'] },
  /* v170：按《新手教程》新建账套 → 模拟数据的数据层回归（node vm，不开浏览器）。
     下面的「教程建账演练」要 chromium；本机缺系统库时会跳过，那一跳过就等于教程没人测了。
     这一步专守教程里的关键数字与口径：对账单导入、现金流分类、一键补挂不重复造钱、29 项勾稽。 */
  { name: '教程数据层回归', cmd: 'node', args: ['tools/tutorial-vm.js'] },
  /* 第三轮复核：全新账套一整月逐张报表手算对死 + 税费台账（v88）+ 发票自动算税 + 月结锁账。
     和 golden-book / tutorial-vm 互补，专守这三块别处没手算过的路径。 */
  { name: '第三轮复核（手算）', cmd: 'node', args: ['tools/audit-round3.js'] },
  /* v163：按《小会计操作卡》从界面上建一本新账（建账向导 → 期初 → 模拟数据 → 卡①④⑤ → 其余入口），
     专抓「新账套里按钮是死的 / 文案与界面不一致」这类只在空账套才出现的问题。 */
  { name: '教程建账演练', cmd: 'node', args: ['tools/scene-tutorial.js'], needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在/i },
  { name: '死代码体检', cmd: 'node', args: ['tools/lint-dead.js', '--strict'] },
  /* v242：多用户账本 Worker（cloud/worker.mjs）—— 用 node:sqlite 造 D1 形状 shim 真跑一遍。
     纯 Node、不开浏览器、不连网，几秒完成，所以放进常规体检。 */
  { name: '多人账本云端自测', cmd: 'node', args: ['tools/cloud-selftest.mjs'] },
  /* v192：镜像字段（openAmt/claims/applied/settled/actualIn/actualOut/collected）的赋值点只减不增 ——
     新代码应走派生函数，不要手写一份「算出来」的镜像（这一轮的四个 bug 都是这么来的）。 */
  { name: '镜像赋值点只减不增', cmd: 'node', args: ['tools/lint-mirror.js'] },
  { name: 'CSS 变量层级', cmd: 'node', args: ['tools/css-levels.js', '--check'] },
  { name: '对比度', cmd: 'node', args: ['tools/contrast.js'] },
  { name: '版本号一致', cmd: 'node', args: ['tools/version-sync.js'] },
  /* v98 P0-3：sw.js 的缓存版本号必须等于 package.json —— 不等就等于「发版了但用户还是旧页面」，
     而这种问题在本地一切正常，只有换过版本之后再打开一次才看得出来。 */
  { name: 'SW 缓存版本', cmd: 'node', args: ['tools/sw-version.js', '--check'] },
  /* 源码动过但忘了重新生成 docs/代码地图.md → 红（防止索引慢慢过期变成误导） */
  { name: '代码地图', cmd: 'node', args: ['tools/code-map.js', '--check'] },
  /* 浏览器端到端：804 项，是唯一能抓到「按钮接了但没写库」这类 bug 的一层。
     没装浏览器 / 缺系统库时跳过（不是失败）——CI 里装了依赖，会真正跑。 */
  /* v99 P1-2：按钮级——数据类按钮断言到数据变化，其余按钮逐个点一遍看报不报错。
     和上面那条是两种视角：那条按业务流程走，这条按按钮走。 */
  /* v164：同一套扫地层再走一遍**空账套** —— 演示账套里每个按钮都有数据可点，
     空账套里才会露头「一条记录都没有时按钮是死的 / 空态是白板」。 */
  { name: '按钮级（空账套）', cmd: 'node', args: ['tools/e2e-acts.js'], env: { FB_BLANK: '1' }, needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在/i },
  { name: '按钮级端到端', cmd: 'node', args: ['tools/e2e-acts.js'], needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在/i },
  /* v100.3 P0-2：先跑真流程的 e2e，再拿它顺手采的覆盖数（build/cov-e2e.json）。
     顺序不能反 —— 以前「界面层覆盖率」自己造一条导览路线，结果有 10 个文件
     显示「0 个函数被编译」（互抵 / 月结向导 / 备份 / 批量导入…），
     那不是没测，是导览根本没打开那些弹窗。真流程跑一遍，这些文件才有真数字。 */
  { name: '浏览器端到端', cmd: 'node', args: ['tools/e2e.js'], needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在/i },
  /* v277：真浏览器 localStorage 多账套隔离 —— 假 localStorage（tools/unit.js）验不到
     浏览器分片键、key()/length、跨刷新持久化，单列一份真浏览器体检。 */
  { name: '多账套隔离（真浏览器）', cmd: 'node', args: ['tools/e2e-book-isolation.js'], needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在/i },
  { name: '界面层覆盖率（e2e 采集）', cmd: 'node', args: ['tools/cov-app.js', '--from-e2e'], needsBuild: true, skipIf: 'noE2e',
    skipOn: /error while loading shared libraries|Host system is missing dependencies|Executable doesn.t exist|没装 playwright|产物不存在|没有 build/i },
  /* v171：文案守卫放最后 —— 它要读 unit/e2e 刚写完的项数（build/unit-count.json、build/e2e-count.json），
     放前面读到的就是上一次的旧数，等于没守。 */
  { name: '文案与导航一致', cmd: 'node', args: ['tools/copy-guard.js'] }
].filter((s) => !((s.skipIf === 'noBuild' && noBuild) || (s.skipIf === 'noE2e' && noE2e)));

if (onlyList) {
  STEPS.forEach((s, i) => console.log(String(i + 1).padStart(2) + '. ' + s.name + '  →  ' + [s.cmd].concat(s.args).join(' ')));
  process.exit(0);
}

/* 不存在的检查项直接算「跳过」，而不是「失败」——
   免得有人 clone 了个精简副本时被不存在的东西卡住。 */
function run(step) {
  const t0 = Date.now();
  const r = spawnSync(step.cmd, step.args, { cwd: ROOT, encoding: 'utf8', timeout: 15 * 60 * 1000,
    env: Object.assign({}, process.env, step.env || {}) });
  const ms = Date.now() - t0;
  const out = (r.stdout || '') + (r.stderr || '');
  return { ok: r.status === 0, code: r.status, ms, out, missing: r.error && r.error.code === 'ENOENT' };
}

const results = [];
for (const step of STEPS) {
  process.stdout.write('→ ' + step.name + ' … ');
  const f = path.join(ROOT, step.args[0] || '');
  if (step.args[0] && !fs.existsSync(f)) {
    console.log('跳过（找不到 ' + step.args[0] + '）');
    results.push({ name: step.name, state: 'skip', ms: 0 });
    continue;
  }
  const r = run(step);
  if (r.missing) {
    console.log('跳过（命令不可用）');
    results.push({ name: step.name, state: 'skip', ms: r.ms });
    continue;
  }
  if (!r.ok && step.skipOn && step.skipOn.test(r.out)) {
    console.log('跳过（没有可用的浏览器）');
    results.push({ name: step.name, state: 'skip', ms: r.ms });
    continue;
  }
  if (r.ok) {
    console.log('通过（' + (r.ms / 1000).toFixed(1) + 's）');
    results.push({ name: step.name, state: 'ok', ms: r.ms });
  } else {
    console.log('失败（' + (r.ms / 1000).toFixed(1) + 's，exit ' + r.code + '）');
    results.push({ name: step.name, state: 'fail', ms: r.ms, out: r.out });
  }
}

const okN = results.filter((x) => x.state === 'ok').length;
const skipN = results.filter((x) => x.state === 'skip').length;
const bad = results.filter((x) => x.state === 'fail');
const total = (results.reduce((a, x) => a + x.ms, 0) / 1000).toFixed(1);

console.log('\n' + '='.repeat(52));
console.log((bad.length ? '✗ 有检查没通过' : '✓ 全部通过') + '：' + okN + ' 项通过' +
  (skipN ? ' · ' + skipN + ' 项跳过' : '') + (bad.length ? ' · ' + bad.length + ' 项失败' : '') +
  '，合计 ' + total + 's');
if (bad.length) {
  bad.forEach((b) => {
    console.log('\n--- ' + b.name + ' ---');
    const tail = String(b.out || '').trim().split('\n').slice(-25).join('\n');
    console.log(tail || '(没有输出)');
  });
  process.exit(1);
}
