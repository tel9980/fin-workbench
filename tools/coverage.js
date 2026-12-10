#!/usr/bin/env node
/* 财务工作台 · 覆盖率（core.js 行覆盖 / 函数覆盖）
 *
 * 用法：
 *   node tools/coverage.js              算一遍并打印
 *   node tools/coverage.js --json       只输出 JSON（给 CI 读）
 *   node tools/coverage.js --check      与 tools/coverage-baseline.json 比，跌超 1 个点就退出码 1
 *   node tools/coverage.js --update     把当前数字写回基线（确认是「有意的提升」时才用）
 *
 * 原理：NODE_V8_COVERAGE 跑一遍 tools/unit.js（数据层单测，不碰 DOM），
 * 再从 V8 的原始覆盖数据里挑出 src/core.js 那一条。
 * 不需要 nyc / c8 —— 一个依赖都不加，CI 里跑得动就行。
 *
 * 口径（与 v95 方案里的基线一致）：
 *   行覆盖   = 有代码被执行到的行 / 文件总行数
 *   函数覆盖 = 至少执行过一次的函数 / 声明的函数总数
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'core.js');   // 逻辑文件名：vm 里用它当 filename，拼接源码行号与此一致
const JOIN = require('./src-join');
const BASELINE = path.join(__dirname, 'coverage-baseline.json');
const TOLERANCE = 1.0;   // 允许跌 1 个点，超过就红

/* v95 P0-2：这些函数「会写数据」或「直接影响报表」，必须保证单测真的执行到。
   覆盖率是个百分比，跌 1 个点可能是别处补的，所以这里单独点名检查 —— 
   一个函数从 100% 掉到 0 也可能被整体数字掩盖。 */
const MUST_RUN = [
  'yearEndClose', 'yearEndReopen', 'contraCandidates', 'newReceiptGuard', 'payExpense',
  'applySettlement', 'budgetAlertRange', 'dataQuality', 'addTemplate', 'trendRange',
  'structureRange', 'duplicateRecord', 'undoDiff', 'resetModule', 'trend', 'kpi'
];

function collect() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwcov-'));
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'tools', 'unit.js')], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { NODE_V8_COVERAGE: dir }),
      stdio: 'pipe'
    });
  } catch (e) {
    // 单测自己红了不算覆盖率的事：照常解析（能算多少算多少），但要把失败带出去
    process.stderr.write('[coverage] 单测有失败项，覆盖率仅供参考\n');
  }
  const files = fs.readdirSync(dir).filter(f => /\.json$/.test(f));
  const raw = files.map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  return raw;
}

function findCore(raw) {
  for (const block of raw) {
    for (const s of block.result || []) {
      // unit.js 用 vm.runInContext(..., { filename: 'core.js' }) 载入，url 就是 'core.js'；
      // 换成别的加载方式时 url 可能带完整路径，两种都认。
      if (/(^|[\\/])core\.js$/.test(String(s.url || ''))) return s;
    }
  }
  return null;
}

/* V8 给的是「区间 + 命中次数」，区间是嵌套的（外层整个函数，内层各个分支）。
   一行算不算覆盖：取这一行第一个非空字符的偏移，看**包含它的最内层区间**有没有执行。 */
function analyze(script) {
  const src = JOIN.core();
  const lines = src.split('\n');
  const offsets = [];
  let off = 0;
  for (const ln of lines) { offsets.push(off); off += ln.length + 1; }

  const ranges = [];
  for (const fn of script.functions || []) {
    for (const r of fn.ranges || []) ranges.push({ s: r.startOffset, e: r.endOffset, c: r.count });
  }
  // 最内层优先：按区间长度升序排，一行取第一个命中的
  const inner = ranges.slice().sort((a, b) => (a.e - a.s) - (b.e - b.s));

  let covered = 0, total = 0;
  const uncoveredLines = [];
  lines.forEach((text, i) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (/^(\/\/|\/\*|\*)/.test(trimmed)) return;   // 纯注释行不算可执行行
    total++;
    const pos = offsets[i] + (text.length - text.trimStart().length);
    // 先找「包含这一行的最小区间」——不管它执行没执行，再由它的 count 决定覆盖与否。
    // 以前写成「找最内层的已执行区间」，外层函数命中就算整行覆盖，覆盖率虚高到 100%。
    const innermost = inner.find(r => r.s <= pos && pos < r.e);
    if (innermost && innermost.c > 0) covered++;
    else uncoveredLines.push(i + 1);
  });

  const fns = script.functions || [];
  const neverRun = MUST_RUN.filter(function (name) {
    const f = fns.filter(function (x) { return x.functionName === name; })[0];
    return !f || !(f.ranges || [])[0] || f.ranges[0].count === 0;
  });
  const fnsTotal = fns.length;
  const fnsHit = fns.filter(f => (f.ranges || [])[0] && f.ranges[0].count > 0).length;

  return {
    lines: total,
    covered,
    linePct: total ? +(covered / total * 100).toFixed(1) : 0,
    fns: fnsTotal,
    fnsHit,
    fnPct: fnsTotal ? +(fnsHit / fnsTotal * 100).toFixed(1) : 0,
    neverRun,
    uncoveredLines
  };
}

function main() {
  const argv = process.argv.slice(2);
  const raw = collect();
  const script = findCore(raw);
  if (!script) {
    console.error('[coverage] 没拿到 src/core.js 的覆盖数据（unit.js 跑挂了？）');
    process.exit(2);
  }
  const r = analyze(script);

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ linePct: r.linePct, fnPct: r.fnPct, lines: r.lines, covered: r.covered, fns: r.fns, fnsHit: r.fnsHit }));
    return;
  }

  console.log('core.js 覆盖率');
  console.log('  行覆盖    ' + r.linePct + '%  (' + r.covered + '/' + r.lines + ' 行)');
  console.log('  函数覆盖  ' + r.fnPct + '%  (' + r.fnsHit + '/' + r.fns + ' 个)');
  console.log('  必测函数  ' + (MUST_RUN.length - r.neverRun.length) + '/' + MUST_RUN.length +
    (r.neverRun.length ? '  ✗ 没执行：' + r.neverRun.join(', ') : '  ✓'));

  if (argv.includes('--update')) {
    fs.writeFileSync(BASELINE, JSON.stringify({ linePct: r.linePct, fnPct: r.fnPct, at: new Date().toISOString() }, null, 2) + '\n');
    console.log('  基线已更新 → ' + path.relative(ROOT, BASELINE));
    return;
  }

  if (argv.includes('--check')) {
    let base;
    try { base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')); }
    catch (e) { console.log('  没有基线文件，跳过比对（先跑一次 --update）'); return; }
    const bad = [];
    if (r.neverRun.length) bad.push('这些必测函数一次都没执行：' + r.neverRun.join(', '));
    ['linePct', 'fnPct'].forEach(k => {
      const label = k === 'linePct' ? '行覆盖' : '函数覆盖';
      const d = +(r[k] - base[k]).toFixed(1);
      if (d < -TOLERANCE) bad.push(label + ' ' + base[k] + '% → ' + r[k] + '%（跌 ' + Math.abs(d) + ' 个点）');
    });
    if (bad.length) {
      console.log('\n✗ 覆盖率回退：');
      bad.forEach(x => console.log('  · ' + x));
      console.log('  要么把测试补回来，要么确认是有意为之再跑 --update。');
      process.exit(1);
    }
    console.log('  ✓ 不低于基线（行 ' + base.linePct + '% / 函数 ' + base.fnPct + '%）');
  }

  if (argv.includes('--gaps') || process.env.FW_COV_GAPS) {
    // 按连续区间打印，带一行源码 —— 「补哪里最划算」一眼能看出来
    const srcLines = JOIN.core().split('\n');
    const runs = [];
    r.uncoveredLines.forEach(n => {
      const last = runs[runs.length - 1];
      if (last && n === last.e + 1) last.e = n; else runs.push({ s: n, e: n });
    });
    runs.sort((a, b) => (b.e - b.s) - (a.e - a.s));
    console.log('\n未覆盖代码段（按长度排，共 ' + runs.length + ' 段）：');
    runs.slice(0, 25).forEach(x => {
      console.log('  ' + (x.s === x.e ? x.s : x.s + '-' + x.e) + '  (' + (x.e - x.s + 1) + ' 行)  ' +
        String(srcLines[x.s - 1] || '').trim().slice(0, 70));
    });
  }
}

main();
