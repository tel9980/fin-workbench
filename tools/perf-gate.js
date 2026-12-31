#!/usr/bin/env node
/* 财务工作台 · 性能闸门（不是「跑个探针看看」，是会红的那种）
 *
 * 用法：
 *   node tools/perf-gate.js            量一遍，与基线比，超了退出码 1
 *   node tools/perf-gate.js --update   把当前数字写成新基线（确认是有意的性能变化时才用）
 *   node tools/perf-gate.js --detail   把每项的中位数 / 最快 / 最慢都打出来
 *
 * 为什么要有它：v95 之前性能全靠「跑一遍探针觉得还行」，
 * 谁往热路径里塞一个 O(n²) 也发现不了。这里挑 8 条用户真的会等的路径，
 * 用 3000 单 + 5000 流水的规模量中位数，和基线比。
 *
 * 阈值怎么定：**相对基线 3 倍**才红（CI 机器快慢差很多，绝对毫秒数不可靠），
 * 另加一条绝对上限（>2 秒就是用户能感觉到的卡，多少倍都不该放过）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const BASELINE = path.join(__dirname, 'perf-baseline.json');
const args = process.argv.slice(2);
const REL = 3.0;        // 超过基线 3 倍 → 红
/* v262：绝对上限从 2000 降到 1200。原来 2 秒才红太松 —— 报表类冷算在 3000 单规模下
   现在实测都在 100–320ms，2 秒等于给 6–20 倍的退化留了后门。1.2 秒仍是慢机器的
   安全余量（约 4 倍），同时能抓住真正的退化。 */
const ABS_CEIL = 1200;  // 任何一项超过 1.2 秒 → 红（用户能明显感觉到卡）
const MIN_BASE = 5;     // 基线不到 5ms 的项不按倍数判（0ms 的 3 倍还是 0，会误报），只看绝对上限

/* ---------- 载入 core.js（和 unit.js 一样的假浏览器） ---------- */
const store = Object.create(null);
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  key: i => Object.keys(store)[i],
  get length() { return Object.keys(store).length; }
};
const ctx = {
  console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite, Object, Array, String, Number,
  Boolean, RegExp, Error, setTimeout, clearTimeout, TextEncoder, TextDecoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

/* ---------- 造数：3000 单 + 5000 流水（三年规模） ---------- */
const N_REC = 3000, N_FLOW = 5000;
function buildBook() {
  FB.init();                 // 先 load 一次，newBook 里会先 save() 旧账套
  FB.newBook('性能闸门');
  const months = FB.MONTHS.slice();
  // v96 P1-3：原来只造 5 个客户 —— 「每户扫全表再逐户累加」那种 O(n²) 在这个规模下
  // 便宜到测不出来（v96 修的 uninvoicedList 就是这么漏过去的）。改成 60 个客户，
  // 并另建一本「400 户 × 8 单」的专项账本单独量，专治按户循环里的平方项。
  const parties = Array.from({ length: 60 }, (_, i) => '客户' + (1000 + i));
  const opt = { batch: true, silent: true, noUndo: true };
  (function () {
    for (let i = 0; i < N_REC; i++) {
      const m = months[i % months.length];
      const d = m + '-' + String((i % 27) + 1).padStart(2, '0');
      const p = parties[i % parties.length];
      const amt = 500 + (i % 97) * 130;
      FB.addRecord('income', { date: d, title: '货款 ' + i, party: p, dim: '软件', amount: amt, status: '已完成' }, opt);
      if (i % 3 === 0) {
        FB.addRecord('receivable', { date: d, title: '应收 ' + i, party: p, amount: amt, status: '处理中' }, opt);
      }
    }
    for (let i = 0; i < N_FLOW; i++) {
      const m = months[i % months.length];
      FB.addRecord('fund', {
        date: m + '-' + String((i % 27) + 1).padStart(2, '0'),
        title: '流水 ' + i, party: parties[i % parties.length],
        dim: i % 2 ? '流入' : '流出', amount: 100 + (i % 53) * 40, account: '基本户', status: '已完成'
      }, opt);
    }
  })();
  return FB.MONTHS[FB.MONTHS.length - 1];
}

const timeIt = (fn) => {
  const t0 = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t0) / 1e6;
};
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function measure(month) {
  const runs = 3;
  const out = {};
  const bench = (name, fn) => {
    const xs = [];
    for (let i = 0; i < runs; i++) xs.push(timeIt(fn));
    out[name] = { med: +median(xs).toFixed(1), min: +Math.min(...xs).toFixed(1), max: +Math.max(...xs).toFixed(1) };
  };
  /* v262：报表类改测「首次冷算」。
     原来这些项走 bench()（3 次取中位数），第 2/3 次吃 memo 缓存 —— 中位数正好把唯一一次
     冷算丢掉，基线里 "利润表": 0 就是这个原因（报表不可能 0ms）。用户的真实路径是
     「录完一笔 → dropIndex 让缓存失效 → 切到报表」，也就是冷算。
     每轮先 dropIndex() 再计一次，3 轮取中位数，每轮都是真冷。 */
  const benchCold = (name, fn) => {
    const xs = [];
    for (let i = 0; i < runs; i++) { FB.dropIndex(); xs.push(timeIt(fn)); }
    out[name] = { med: +median(xs).toFixed(1), min: +Math.min(...xs).toFixed(1), max: +Math.max(...xs).toFixed(1) };
  };

  bench('存盘 save（3000 单）', () => FB.save(true));
  // 写完第一次读：索引要重建，这是「录完一笔马上切模块」的真实路径
  bench('写后首读 total', () => { FB.dropIndex(); FB.total('income', month); });
  benchCold('利润表（首次冷算）', () => FB.incomeStatement(month));
  benchCold('资产负债表（首次冷算）', () => FB.balanceSheet(month));
  benchCold('现金流量表（首次冷算）', () => FB.cashFlow(month));
  // v262：勾稽校验以前没进闸门 —— 恰恰是最慢的一项（冷算曾达 2.4 秒）
  benchCold('勾稽校验（首次冷算）', () => FB.reconcile(month));
  benchCold('16 个模块 KPI（首次冷算）', () => {
    ['income', 'receivable', 'payable', 'collect', 'fund', 'forecast', 'budget', 'asset',
      'cost', 'verify', 'payroll', 'bankrec', 'invoice', 'tax', 'expense', 'overview']
      .forEach(k => FB.kpi(k, month));
  });
  bench('数据体检 dataQuality', () => FB.dataQuality());
  bench('对冲候选 contraCandidates', () => FB.contraCandidates(month));
  bench('待开票清单', () => FB.uninvoicedList(month));
  return out;
}

/* ---------- v96 P1-3：规模专项 —— 按户循环的热路径 + 容量基线 ---------- */
function buildScaleBook() {
  FB.newBook('规模闸门');
  const opt = { batch: true, silent: true, noUndo: true };
  // 400 户 × 8 单 = 3200 单，全在一个月里 —— 这是 uninvoicedList 当年最坏的真实形状
  for (let c = 0; c < 400; c++) {
    for (let j = 0; j < 8; j++) {
      FB.addRecord('income', {
        date: '2026-06-' + String(j + 1).padStart(2, '0'),
        title: '货款 ' + c + '-' + j, party: '客户' + (1000 + c),
        dim: '软件', amount: 2000 + j * 100, status: '已完成'
      }, opt);
    }
  }
  FB.save(true);
  return '2026-06';
}

function measureScale(month) {
  const runs = 3, out = {};
  const bench = (name, fn) => {
    const xs = [];
    for (let i = 0; i < runs; i++) xs.push(timeIt(fn));
    out[name] = { med: +median(xs).toFixed(1), min: +Math.min(...xs).toFixed(1), max: +Math.max(...xs).toFixed(1) };
  };
  bench('待开票清单（400户×8单）', () => FB.uninvoicedList(month));
  bench('数据体检（3200 单）', () => FB.dataQuality());
  return out;
}

/* 容量：按「每条约多少字节」外推到 5MB 能记多少条。有人往记录里塞大字段，这里会红。 */
function capacity() {
  const recs = Object.keys(FB.db.records).reduce((n, k) => n + FB.db.records[k].length, 0);
  const bytes = JSON.stringify(FB.db).length * 2;
  const perRec = recs ? bytes / recs : 0;
  return { recs, kb: Math.round(bytes / 1024), perRec: Math.round(perRec), limitRecs: Math.round(5 * 1024 * 1024 / (perRec || 1)) };
}

const PER_REC_CEIL = 1200;      // 每条记录超过 1.2KB → 红（当前约 131B）
const LIMIT_RECS_FLOOR = 12000;  // 5MB 记不满 1.2 万条 → 红（当前约 3.8 万条）

function main() {
  const month = buildBook();
  const recs = Object.keys(FB.db.records).reduce((n, k) => n + FB.db.records[k].length, 0);
  const res = Object.assign(measure(month), measureScale(buildScaleBook()));

  console.log('性能闸门（' + recs + ' 条记录，取 3 次中位数）');
  const rows = Object.keys(res).map(k => ({ k, ...res[k] }));
  rows.forEach(r => {
    console.log('  ' + r.k.padEnd(22, ' ') + String(r.med).padStart(8) + ' ms   (最快 ' + r.min + ' / 最慢 ' + r.max + ')');
  });
  // v96 P1-3：容量基线 —— 换回主账本再算（规模账本数据量不同）
  buildBook();
  const cap = capacity();
  console.log('  容量：' + cap.recs + ' 条 / ' + cap.kb + ' KB · 每条约 ' + cap.perRec + ' B · 5MB 约可记 ' + cap.limitRecs + ' 条');

  if (args.includes('--update')) {
    const data = { at: new Date().toISOString(), records: recs, perRec: cap.perRec, limitRecs: cap.limitRecs, metrics: rows.reduce((a, r) => (a[r.k] = r.med, a), {}) };
    fs.writeFileSync(BASELINE, JSON.stringify(data, null, 2) + '\n');
    console.log('\n  基线已更新 → ' + path.relative(ROOT, BASELINE));
    return;
  }

  let base = null;
  try { base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')); } catch (e) { }
  if (!base) { console.log('\n  没有基线（先跑一次 --update），本次只量不判'); return; }

  const bad = [];
  if (cap.perRec > PER_REC_CEIL) bad.push('单条记录 ' + cap.perRec + ' B，超过上限 ' + PER_REC_CEIL + ' B（5MB 只能记 ' + cap.limitRecs + ' 条）');
  else if (cap.limitRecs < LIMIT_RECS_FLOOR) bad.push('5MB 只能记 ' + cap.limitRecs + ' 条，低于下限 ' + LIMIT_RECS_FLOOR + ' 条');
  rows.forEach(r => {
    const b = base.metrics[r.k];
    if (r.med > ABS_CEIL) bad.push(r.k + '：' + r.med + ' ms，超过绝对上限 ' + ABS_CEIL + ' ms');
    else if (b && b >= MIN_BASE && r.med > b * REL) bad.push(r.k + '：' + b + ' ms → ' + r.med + ' ms（' + (r.med / b).toFixed(1) + ' 倍）');
  });

  if (bad.length) {
    console.log('\n✗ 性能回退：');
    bad.forEach(x => console.log('  · ' + x));
    console.log('  确实是有意的改动（比如换了更准的算法）才跑 --update 更新基线。');
    process.exit(1);
  }
  console.log('\n  ✓ 全部在基线 ' + REL + ' 倍以内');
}

main();
