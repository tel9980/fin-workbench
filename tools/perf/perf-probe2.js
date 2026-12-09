#!/usr/bin/env node
/* 财务工作台 · 性能探针 v3（第二轮：v11+ 分析函数，模拟数据实测）
 * 覆盖上一轮没测的：账龄 / 对账 / 净头寸 / 一页纸 / 维度汇总 / 客户画像 / 数据质量。
 * 三模块同时注入（income+receivable+collect），让分析函数有真实基数。
 * 用法：node tools/perf-probe2.js [条数]   默认 20000 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
const N = +(process.argv[2] || 20000);
const store = Object.create(null);
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; },
  key: i => Object.keys(store)[i], get length() { return Object.keys(store).length; }
};
const ctx = {
  console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
  Object, Array, String, Number, Boolean, RegExp, Error, setTimeout, clearTimeout, TextEncoder, TextDecoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'), localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  body: { appendChild() {} }, querySelector: () => null, querySelectorAll: () => [] };
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8'), ctx, { filename: 'core.js' });
const FB = ctx.window.FB, log = console.log.bind(console);
const hr = () => Number(process.hrtime.bigint()) / 1e6;
const ms = t => Math.round((hr() - t) * 10) / 10;
function bench(label, fn, warm = 1) {
  for (let i = 0; i < warm; i++) { try { fn(); } catch (e) {} }
  const t = hr(); let r; try { r = fn(); } catch (e) { log('  ' + label.padEnd(30) + ' ERROR ' + e.message); return; }
  log('  ' + label.padEnd(30) + String(ms(t)).padStart(9) + ' ms' + (r && r.rows ? ' (' + r.rows.length + '行)' : ''));
  return r;
}
FB.init();
const M = FB.DATA_END || FB.MONTHS[FB.MONTHS.length - 1];
const MONTHS = FB.MONTHS;
const prev = MONTHS[Math.max(0, MONTHS.indexOf(M) - 1)];
const from = MONTHS[Math.max(0, MONTHS.length - 6)];
const parties = ['甲客户','乙客户','丙客户','丁客户','戊客户'];
log('=== 模拟数据：M=' + M + '，每模块注入 ' + N + ' 条（income/receivable/collect）===');

function inject(kind, n) {
  const fs0 = FB.fields(kind), tk = (fs0[0] || {}).k || 'title';
  for (let i = 0; i < n; i++) {
    const r = { id: 'SIM' + kind + i, date: MONTHS[i % MONTHS.length] + '-' + String(1 + (i % 28)).padStart(2, '0') };
    fs0.forEach(f => {
      if (f.k === 'date') return;
      if (f.type === 'money' || f.type === 'number') r[f.k] = Math.round(Math.random() * 100000) / 100;
      else if (f.type === 'percent') r[f.k] = Math.round(Math.random() * 100);
      else r[f.k] = f.k === tk ? ('模拟' + i) : parties[i % parties.length];
    });
    if (kind === 'receivable' || kind === 'payable') r.openAmt = +(r.amount || 0) * (i % 3 === 0 ? 0 : 0.5);
    if (kind === 'collect') r.recovered = +(r.amount || 0) * 0.5;
    FB.db.records[kind].push(r);
  }
}
let t = hr();
inject('income', N); inject('receivable', Math.round(N * 0.4)); inject('collect', Math.round(N * 0.4));
log('  注入完成 ' + ms(t) + ' ms, 总记录 ' + Object.keys(FB.db.records).reduce((n,k)=>n+FB.records(k).length,0));

log('\n=== 第二轮：未测的分析函数 ===');
bench('agingBuckets(receivable)', () => FB.agingBuckets('receivable', M));
bench('agingBuckets(payable)', () => FB.agingBuckets('payable', M));
bench('turnover(receivable,6月)', () => FB.turnover('receivable', from, M));
bench('badDebtProvision', () => FB.badDebtProvision(M));
bench('agingMigration(上月→本月)', () => FB.agingMigration(prev, M));
bench('partyStatement(甲客户)', () => FB.partyStatement('甲客户', from, M));
bench('netPosition(6月)', () => FB.netPosition(from, M));
bench('onePager(本月)', () => FB.onePager(M));
bench('dimSummary(party)', () => FB.dimSummary(M, 'party'));
bench('dimSummary(owner)', () => FB.dimSummary(M, 'owner'));
bench('partyTagSummary', () => FB.partyTagSummary(M, 'channel'));
bench('partyProfile(甲客户)', () => FB.partyProfile('甲客户'));
bench('dataQuality(50)', () => FB.dataQuality(50));
bench('forecastAccuracy(6)', () => FB.forecastAccuracy(6));
bench('pnlGap(本月)', () => FB.pnlGap(M));
bench('ownerBudgetView', () => FB.ownerBudgetView('all', 'live'));

log('\n=== 反复调用（找 O(n²) 缓存缺失）===');
bench('100× agingBuckets', () => { for (let i = 0; i < 100; i++) FB.agingBuckets('receivable', M); }, 0);
bench('100× onePager', () => { for (let i = 0; i < 100; i++) FB.onePager(M); }, 0);
bench('50× 月切换式读(6函数各一次)', () => {
  for (let i = 0; i < 50; i++) {
    FB.agingBuckets('receivable', M); FB.badDebtProvision(M); FB.netPosition(from, M);
    FB.onePager(M); FB.dimSummary(M, 'party'); FB.reconcileCached(M);
  }
}, 0);
log('=== DONE ===');
