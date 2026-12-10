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
const ABS_CEIL = 2000;  // 任何一项超过 2 秒 → 红（用户能感觉到）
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
  const parties = ['甲商贸', '乙建材', '丙物流', '丁科技', '戊食品'];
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

  bench('存盘 save（3000 单）', () => FB.save(true));
  // 写完第一次读：索引要重建，这是「录完一笔马上切模块」的真实路径
  bench('写后首读 total', () => { FB.dropIndex(); FB.total('income', month); });
  bench('利润表', () => FB.incomeStatement(month));
  bench('资产负债表', () => FB.balanceSheet(month));
  bench('现金流量表', () => FB.cashFlow(month));
  bench('16 个模块 KPI', () => {
    ['income', 'receivable', 'payable', 'collect', 'fund', 'forecast', 'budget', 'asset',
      'cost', 'verify', 'payroll', 'bankrec', 'invoice', 'tax', 'expense', 'overview']
      .forEach(k => FB.kpi(k, month));
  });
  bench('数据体检 dataQuality', () => FB.dataQuality());
  bench('对冲候选 contraCandidates', () => FB.contraCandidates(month));
  bench('待开票清单', () => FB.uninvoicedList(month));
  return out;
}

function main() {
  const month = buildBook();
  const recs = Object.keys(FB.db.records).reduce((n, k) => n + FB.db.records[k].length, 0);
  const res = measure(month);

  console.log('性能闸门（' + recs + ' 条记录，取 3 次中位数）');
  const rows = Object.keys(res).map(k => ({ k, ...res[k] }));
  rows.forEach(r => {
    console.log('  ' + r.k.padEnd(22, ' ') + String(r.med).padStart(8) + ' ms   (最快 ' + r.min + ' / 最慢 ' + r.max + ')');
  });
  const bytes = (JSON.stringify(FB.db).length * 2 / 1024).toFixed(0);
  console.log('  账本大小 ' + bytes + ' KB（UTF-16 估算，配额 5MB）');

  if (args.includes('--update')) {
    const data = { at: new Date().toISOString(), records: recs, metrics: rows.reduce((a, r) => (a[r.k] = r.med, a), {}) };
    fs.writeFileSync(BASELINE, JSON.stringify(data, null, 2) + '\n');
    console.log('\n  基线已更新 → ' + path.relative(ROOT, BASELINE));
    return;
  }

  let base = null;
  try { base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')); } catch (e) { }
  if (!base) { console.log('\n  没有基线（先跑一次 --update），本次只量不判'); return; }

  const bad = [];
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
