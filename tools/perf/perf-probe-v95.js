#!/usr/bin/env node
/* 体检探针：把「现在的数字」量出来，别凭感觉说"还有优化空间"。
 *
 *   node tools/perf/perf-probe-v95.js            # 演示账套 + 三年规模
 *   node tools/perf/perf-probe-v95.js 1200       # 自定义单据数
 *
 * 量的东西：
 *   · 账本存进 localStorage 占多少**字符**（配额按 UTF-16 算，5MB ≈ 250 万字符）
 *   · 一次 save() 的 stringify 耗时；逐笔写 vs 批量写的差
 *   · 写完之后第一次读（索引重建）的耗时
 *   · 高频读路径：三表、待开票清单、余额调节表、对冲候选、智能认款
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const N = +(process.argv[2] || 0);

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
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8'), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

const ms = (fn, times = 1) => {
  const t0 = process.hrtime.bigint();
  let out;
  for (let i = 0; i < times; i++) out = fn();
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6 / times, out };
};
const n1 = v => (Math.round(v * 10) / 10) + 'ms';
const kb = v => (v / 1024).toFixed(1) + 'KB';

function quota() {
  let chars = 0, bytes = 0;
  for (const k of Object.keys(store)) {
    chars += k.length + store[k].length;
    bytes += Buffer.byteLength(k, 'utf8') + Buffer.byteLength(store[k], 'utf8');
  }
  const capChars = 2.5e6;        // Chrome 5MB / 2 字节每字符（小数按字符数计）
  return { chars, bytes, pct: (chars / capChars) * 100 };
}

const PARTIES = ['华东商贸', '南方五金', '恒信电器', '金桥包装', '宏达塑胶', '启明灯饰', '天成线缆', '宁波精工'];
const SUPPLIERS = ['C 供应商', 'Z 供应商', 'D 原料行', 'E 物流', 'F 耗材'];

/* 造一份「小工厂三年」：n 张应收 + n/2 张应付 + n 笔收款 + n/4 笔付款 */
function build(n) {
  FB.init();
  FB.newBook('探针账套');
  const months = [];
  for (let y = 2023; y <= 2025; y++) for (let m = 1; m <= 12; m++) months.push(y + '-' + String(m).padStart(2, '0'));
  const per = Math.max(1, Math.floor(n / months.length));
  let k = 0;
  const cats = ['货款', '加工费', '运费', '杂费'];
  for (const mo of months) {
    for (let d = 1; d <= per; d++) {
      const day = mo + '-' + String(((d * 7) % 27) + 1).padStart(2, '0');
      const p = PARTIES[k % PARTIES.length];
      FB.addRecord('receivable', {
        date: day, title: p + ' ' + cats[k % 4], party: p,
        amount: 1000 + ((k * 137) % 9000) + (k % 100) / 100,
        status: '已完成', rate: [0, 0.03, 0.06, 0.13][k % 4]
      }, { silent: true });
      k++;
    }
    for (let d = 0; d < Math.max(1, Math.floor(per / 2)); d++) {
      const s = SUPPLIERS[d % SUPPLIERS.length];
      FB.addRecord('payable', {
        date: mo + '-' + String(((d * 11) % 27) + 1).padStart(2, '0'), title: s + ' 采购',
        supplier: s, party: s, amount: 800 + ((d * 91) % 4000), status: '已完成'
      }, { silent: true });
    }
  }
  // 只认领一部分，留一堆未认领流水（真实场景：月底总有没认完的）
  const rc = FB.records('receivable');
  for (let i = 0; i < Math.floor(rc.length * 0.6); i++) {
    const r = rc[i];
    FB.flowBatch([{ dir: 'in', date: r.date, amount: r.amount, party: r.party, account: 'G银行', targets: [r.id] }],
      { fund: true, dedupe: false, silent: true });
  }
  const py = FB.records('payable');
  for (let i = 0; i < Math.floor(py.length * 0.5); i++) {
    const r = py[i];
    FB.flowBatch([{ dir: 'out', date: r.date, amount: r.amount, party: r.party, account: 'G银行', targets: [r.id] }],
      { fund: true, dedupe: false, silent: true });
  }
  FB.save(true);
}

function report(title) {
  const q = quota();
  const recv = FB.records('receivable').length, pay = FB.records('payable').length;
  const flows = (FB.unclaimedFlows ? FB.unclaimedFlows('2025-12') || [] : []).length;
  console.log('\n' + '─'.repeat(72));
  console.log(title + '：应收 ' + recv + ' 张 / 应付 ' + pay + ' 张 / 本月未认领流水 ' + flows + ' 笔');
  console.log('─'.repeat(72));
  console.log('存盘体积      ' + kb(q.bytes) + ' UTF-8；写入 localStorage 的字符数 ' + q.chars.toLocaleString()
    + '（占 5MB 配额约 ' + q.pct.toFixed(1) + '%）');

  const saveT = ms(() => FB.save(true), 5).ms;
  console.log('save() 一次   ' + n1(saveT) + '（整本 ledger JSON.stringify + setItem）');

  // 逐笔写 vs 批量写：只在有真写入时才准
  const one = ms(() => FB.addRecord('receivable', { date: '2025-12-31', title: '探针', party: '华东商贸', amount: 100, status: '已完成' }, { silent: true }), 10).ms;
  console.log('addRecord 1 条 ' + n1(one) + '（silent：不存盘、不重建，只算记账逻辑）');

  // 索引重建：写一条后立刻读一次全表
  FB.addRecord('receivable', { date: '2025-12-31', title: '探针2', party: '华东商贸', amount: 100, status: '已完成' }, { silent: true });
  const idx = ms(() => FB.records('receivable').length).ms;
  console.log('写后首次读全表  ' + n1(idx) + '（dropIndex 后重建索引）');

  const M = '2025-12';
  const rows = [
    ['资产负债表', () => FB.balanceSheet(M)],
    ['利润表', () => FB.incomeStatement(M)],
    ['现金流量表', () => FB.cashFlow(M)],
    ['待开票清单', () => FB.uninvoicedList && FB.uninvoicedList(M)],
    ["银行余额调节表", () => FB.bankReconSheet && FB.bankReconSheet(FB.db, { month: M })],
    ['对账单 vs 账面', () => FB.stmtBookCheck && FB.stmtBookCheck(M)],
    ['该催名单', () => FB.chaseList && FB.chaseList(M)],
    ['该付名单', () => FB.payList && FB.payList(M)],
    ['月度覆盖矩阵', () => FB.monthCoverage && FB.monthCoverage()]
  ];
  const out = [];
  for (const [name, fn] of rows) {
    try {
      const r = ms(fn, 3);
      out.push([name, r.ms, typeof r.out === 'object' && r.out ? Object.keys(r.out).length : '-']);
    } catch (e) {
      out.push([name, -1, e.message.slice(0, 40)]);
    }
  }
  for (const [name, t, extra] of out) {
    console.log(('  ' + name).padEnd(22) + (t < 0 ? '× ' + extra : n1(t)) + (t >= 0 ? '  （返回 ' + extra + ' 键）' : ''));
  }
}

FB.init();
FB.newBook('演示账套');
FB.save(true);
report('① 空账套');

build(N || 360);
report('② 三年规模（' + (N || 360) + ' 张应收口径）');

// 极端规模：一年 3000 单，看配额和折行情况
build(3000);
report('③ 压测（3000 张应收口径）');

console.log('\n说明：配额按 Chrome 的 5MB（每字符 2 字节）折算；Safari 更严，约 1/5。\n');
