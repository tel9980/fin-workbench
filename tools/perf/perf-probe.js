#!/usr/bin/env node
/* 财务工作台 · 性能探针 v2（模拟数据实测）
 * 用法：node tools/perf-probe.js [条数]   默认 20000
 * eval src/core.js，用假 localStorage 跑真实逻辑。
 * mock setItem 只累计字节数 → 测的是 CPU 侧（序列化/计算）耗时；
 * 浏览器端 setItem 磁盘 IO 另计（v73 实测约 24ms/次）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const N = +(process.argv[2] || 20000);
let bytesWritten = 0, setCalls = 0;
const store = Object.create(null);
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); bytesWritten += (k.length + String(v).length) * 2; setCalls++; },
  removeItem: k => { delete store[k]; }, key: i => Object.keys(store)[i],
  get length() { return Object.keys(store).length; }
};
const ctx = {
  console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
  Object, Array, String, Number, Boolean, RegExp, Error,
  setTimeout, clearTimeout, TextEncoder, TextDecoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'), localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  body: { appendChild() {} }, querySelector: () => null, querySelectorAll: () => [] };
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8'), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;
const log = console.log.bind(console);
const hr = () => Number(process.hrtime.bigint()) / 1e6;
const ms = (t) => Math.round((hr() - t) * 10) / 10;
function bench(label, fn, warm) {
  if (warm) for (let i = 0; i < warm; i++) fn();
  const t = hr(); const r = fn(); const d = ms(t);
  log('  ' + label.padEnd(30) + String(d).padStart(9) + ' ms');
  return d;
}

FB.init();
const M = FB.DATA_END || FB.MONTHS[FB.MONTHS.length - 1];
log('=== 模拟数据：' + M + ' 注入 ' + N + ' 条收入 ===');

// 直接注入 db，绕过写入路径的 O(n²) 重算，只为给后续「读」函数制造基数
const incomeFields = FB.fields('income');
const titleKey = (incomeFields[0] || {}).k || 'title';
const base = FB.records('income').length;
let t = hr();
for (let i = 0; i < N; i++) {
  const r = { id: 'SIM' + i, date: M + '-' + String(1 + (i % 28)).padStart(2, '0') };
  incomeFields.forEach(f => {
    if (f.k === 'date') return;
    if (f.type === 'money' || f.type === 'number') r[f.k] = Math.round(Math.random() * 100000) / 100;
    else if (f.type === 'percent') r[f.k] = Math.round(Math.random() * 100);
    else r[f.k] = f.k === titleKey ? ('模拟收入 ' + i) : ('V' + i);
  });
  FB.db.records.income.push(r);
}
log('  直接 push 注入 ' + ms(t) + ' ms，收入合计 ' + FB.records('income').length + ' 条');

log('\n=== 序列化 / 保存（CPU 侧） ===');
bench('stringify 单模块 income', () => JSON.stringify(FB.records('income')));
bench('stringify 全 15 模块', () => { let s = 0; FB.modules().forEach(m => { s += JSON.stringify(FB.records(m.k) || []).length; }); return s; });
bytesWritten = 0; setCalls = 0;
bench('save(true) 全量分片', () => FB.save(true));
log('  写入 ' + (bytesWritten / 1048576).toFixed(2) + ' MB / ' + setCalls + ' 次 setItem');

log('\n=== 读函数（大数据基数） ===');
bench('reconcile 勾稽', () => FB.reconcile(M));
bench('incomeStatement 利润表', () => FB.incomeStatement(M));
bench('balanceSheet 资产负债表', () => FB.balanceSheet(M));
bench('cashFlow 现金流量表', () => FB.cashFlow(M));
bench('costStdCompare 成本差异', () => FB.costStdCompare(M));
bench('costByMaterial 按物料', () => FB.costByMaterial(M));
bench('costByParty 按部门', () => FB.costByParty(M));
bench('budgetAlert 预算预警', () => FB.budgetAlert(M));
bench('searchAll 全局搜索', () => FB.searchAll ? FB.searchAll('模拟') : null);
bench('incomeCollected 回款口径', () => FB.incomeCollected ? FB.incomeCollected(M) : null);

log('\n=== 单条 addRecord 边际成本（O(n²) 验证）===');
const one = { date: M + '-15', title: 'T' };
incomeFields.forEach(f => { if (f.k !== 'date' && f.k !== titleKey) one[f.k] = (f.type === 'money' || f.type === 'number') ? 100 : ('X'); });
bytesWritten = 0; setCalls = 0;
bench('addRecord 单条(默认路径)', () => FB.addRecord('income', Object.assign({}, one, { id: 'X' + Math.random() })));
log('  写入 ' + (bytesWritten / 1048576).toFixed(2) + ' MB / ' + setCalls + ' 次 setItem');
bytesWritten = 0; setCalls = 0;
bench('addRecord 单条(batch路径)', () => FB.addRecord('income', Object.assign({}, one, { id: 'B' + Math.random(), titleKey: 't' }), { batch: true, noUndo: true, silent: true }));
log('  写入 ' + (bytesWritten / 1048576).toFixed(2) + ' MB / ' + setCalls + ' 次 setItem');

log('\n=== 内存占用 ===');
const recCount = Object.keys(FB.db.records).reduce((n, k) => n + FB.db.records[k].length, 0);
log('  总记录 ' + recCount + '，审计 ' + (FB.db.audit || []).length + '，撤销栈 ' + (FB.db.undoStack || []).length);
log('=== DONE ===');
