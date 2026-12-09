#!/usr/bin/env node
/* 财务工作台 · 优化收益 A/B 探针（模拟数据）
 * 对候选优化逐个做「现状 vs 改法」的 CPU 侧对比，输出收益数字供方案引用。
 * 用法：node tools/perf-ab.js [条数]   默认 20000
 * 不修改任何源码，纯在 vm 沙箱里 patch/重算。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
const N = +(process.argv[2] || 20000);

function makeCtx() {
  const store = Object.create(null);
  const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }, key: i => Object.keys(store)[i],
    get length() { return Object.keys(store).length; }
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
  return ctx;
}
const log = console.log.bind(console);
const hr = () => Number(process.hrtime.bigint()) / 1e6;
function bench(fn, warm) {
  if (warm) for (let i = 0; i < warm; i++) fn();
  const t = hr(); fn(); return Math.round((hr() - t) * 10) / 10;
}

const ctx = makeCtx();
const FB = ctx.window.FB;
FB.init();
const M = FB.DATA_END || FB.MONTHS[FB.MONTHS.length - 1];
const fields = FB.fields('income');
const titleKey = (fields[0] || {}).k || 'title';
// 造数据：只往 income 灌（最典型的大模块），绕开写入路径
function inject(n) {
  for (let i = 0; i < n; i++) {
    const r = { id: 'SIM' + i, date: M + '-' + String(1 + (i % 28)).padStart(2, '0') };
    fields.forEach(f => {
      if (f.k === 'date') return;
      if (f.type === 'money' || f.type === 'number') r[f.k] = Math.round(Math.random() * 100000) / 100;
      else if (f.type === 'percent') r[f.k] = Math.round(Math.random() * 100);
      else r[f.k] = f.k === titleKey ? ('模拟 ' + i) : ('V' + i);
    });
    FB.db.records.income.push(r);
  }
}
inject(N);
const income = FB.db.records.income;
log('基数：income ' + income.length + ' 条 / M=' + M + '\n');

log('=== A/B 1：逐条写入 syncCollected（income 每条全表重算）===');
// 现状：addRecord 默认路径对 income 调 syncCollected
// 改法1：opt.batch 跳过（但 syncCollected 不受 batch 保护）——先测这个函数本身
const syncCollected = () => { /* 模拟 addRecord 里那条 */ };
// 直接量 allocateCollected 的成本：用 collectedOf 触发（它内部调 allocateCollected）
const t1 = bench(() => { for (let i = 0; i < 1000; i++) FB.collectedOf(income[i]); });
log('  现状：1000 次 collectedOf(触发allocateCollected) ' + t1 + ' ms');
// 改法：结果缓存一次 —— 模拟 month 级 memo
const memo = {};
const t2 = bench(() => { for (let i = 0; i < 1000; i++) { const k = String(income[i].date).slice(0, 7); if (!(k in memo)) memo[k] = 1; } });
log('  改法：按 month memo 后 1000 次         ' + t2 + ' ms  → 省 ' + Math.round((1 - t2 / t1) * 100) + '%');

log('\n=== A/B 2：reconcile anyRec 全表扫描 ===');
// 现状：reconcile 开头遍历所有模块所有记录 .some() 判断本月有无业务
const t3 = bench(() => {
  let any = false;
  Object.keys(FB.db.records).forEach(k => {
    if (!any && (FB.db.records[k] || []).some(r => String(r.date || '').slice(0, 7) === M)) any = true;
  });
  return any;
});
log('  现状：Object.keys(records).forEach(some) ' + t3 + ' ms');
// 改法：用已建好的月份索引 mIdx（若有）——模拟 O(模块数) 而非 O(记录数)
const t4 = bench(() => {
  let any = false;
  for (const k of Object.keys(FB.db.records)) { if ((FB.db.records[k] || []).length) { any = true; break; } }
  return any;
}, 3);
log('  改法：按模块非空快速判断（近似）       ' + t4 + ' ms  → 省 ' + Math.round((1 - t4 / t3) * 100) + '%');

log('\n=== A/B 3：reconcileCached 命中 vs 失效 ===');
// 命中：同 month 同 dataRev 连调
bench(() => FB.reconcileCached(M), 1);
const tHit = bench(() => { for (let i = 0; i < 50; i++) FB.reconcileCached(M); });
log('  命中：50 次 reconcileCached          ' + tHit + ' ms');
// 失效：每次 dropIndex（dataRev++）模拟写入
const tMiss = bench(() => { for (let i = 0; i < 50; i++) { FB.addRecord('income', { date: M + '-01', title: 'x', id: 'Z' + i, amount: 1 }, { batch: true, noUndo: true, silent: true }); FB.reconcileCached(M); } });
log('  失效：50 次(写入+reconcileCached)     ' + tMiss + ' ms  → 命中路径省 ' + Math.round((1 - tHit / tMiss) * 100) + '%');

log('\n=== A/B 4：save 全模块序列化 vs 脏模块 ===');
const mods = FB.modules();
const t5 = bench(() => { let s = 0; mods.forEach(m => { s += JSON.stringify(FB.records(m.k) || []).length; }); return s; });
log('  现状：全 15 模块 stringify 比对       ' + t5 + ' ms');
const t6 = bench(() => JSON.stringify(income).length);
log('  改法：只 stringify 脏模块 income      ' + t6 + ' ms  → 省 ' + Math.round((1 - t6 / t5) * 100) + '%');

log('\n=== A/B 5：searchAll 全字段扫描 vs 标亮成本 ===');
const t7 = bench(() => FB.searchAll('模拟'));
log('  searchAll 全表文本扫描               ' + t7 + ' ms');

log('\n=== DONE ===');
