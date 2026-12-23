#!/usr/bin/env node
/* tools/golden-book.js —— v211：手算标准账（黄金账套「恒达五金」）。
   为什么要有它：以前的测试都是「用代码算一遍，再拿代码的另一个口径对」——
   两个口径一起错就测不出来（v210 之前现金桥只有 6 项、勾稽第 21 项自己写 8 项，
   两处公式各自演化）。这里把三个月的每一张表、每一行数字**手算写死**：
   收入/成本/费用/工资/税 → 利润表；现金 → 资产负债表；三段 → 现金流量表；
   净利润到现金的桥表 residual 必须是 0；勾稽 29 项必须全过。
   改了引擎后这些数只要变一分，这里就红 —— 这就是「标准答案」。
   用法：node tools/golden-book.js   （有失败项时 exit 1）*/
'use strict';
const vm = require('vm');
const store = Object.create(null);
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
  key: i => Object.keys(store)[i],
  get length() { return Object.keys(store).length; }
};
const ctx = {
  console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
  Object, Array, String, Number, Boolean, RegExp, Error,
  setTimeout, clearTimeout, TextEncoder, TextDecoder, localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.navigator = { userAgent: 'node' };
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
vm.createContext(ctx);
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

const n = v => +(v || 0);
const r2 = v => Math.round(n(v) * 100) / 100;
let pass = 0, fail = 0;
function eq(name, actual, want) {
  if (Math.abs(n(actual) - n(want)) <= 0.01) { pass++; }
  else { fail++; console.log('  ✗ ' + name + '  实际=' + actual + '  手算=' + want); }
}
function ok(name, cond, actual) {
  if (cond) pass++;
  else { fail++; console.log('  ✗ ' + name + (actual !== undefined ? '  实际=' + JSON.stringify(actual).slice(0, 300) : '')); }
}
function head(t) { console.log('\n── ' + t); }

FB.init();
FB.newBook('恒达五金 · 手算标准账');
FB.db.meta.bookStart = '2026-01';
FB.db.meta.dataEnd = '2026-03';
FB.db.meta.demo = false;
FB.db.meta.seeded = true;
FB.setOpening({ cash: 300000, bank: 0, receivable: 120000, payable: 80000, assetOrig: 100000, assetDep: 20000 });
FB.db.reports.equity = 420000; FB.db.reports.capitalReserve = 0; FB.db.reports.surplusReserve = 0; FB.db.reports.taxRate = 0;

const C = '华东商贸', S = '恒盛材料';
const fundOf = (src, id) => (FB.db.records.fund || []).filter(f => f.source === src && f.sourceId === id)[0];

/* ============ 2026-01 ============ */
FB.addRecord('income', { date: '2026-01-05', party: C, title: '1 月货款', amount: 200000, actualIn: 150000, collected: 150000 });
FB.linkPnl('income', (FB.db.records.income || [])[0].id, 'arap');          // 未收 5 万 → 应收单（联动）
FB.addRecord('cost', { date: '2026-01-20', party: S, title: '原材料', pool: '直接材料', amount: 120000 });
const p1 = FB.addRecord('payable', { date: '2026-01-20', party: S, title: '原材料款', amount: 120000, openAmt: 120000, dueDate: '2026-02-20' });
const f1 = FB.addRecord('fund', { date: '2026-01-25', direction: '流出', title: '付 恒盛材料 货款', party: S, amount: 100000 });
FB.claimFlow(f1.id, 'payable', p1.id, 100000);
FB.addRecord('expense', { date: '2026-01-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
FB.addRecord('payroll', { date: '2026-01-31', title: '1 月工资', headcount: 2, amount: 40000 });
FB.addRecord('fund', { date: '2026-01-31', direction: '流出', title: '发放 1 月工资', amount: 40000 });
FB.addRecord('tax', { date: '2026-01-31', title: '城建税及附加', taxType: '城建税', amount: 1200, taxAmt: 1200, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: '2026-01-31', title: '企业所得税', taxType: '企业所得税', amount: 3000, taxAmt: 3000, paid: 0, isRemit: '计提' });
FB.addRecord('asset', { date: '2026-01-10', title: '购置机床', assetName: '机床', original: 36000, life: 3, budgetItem: '制造费用', assetState: '在用' });
FB.addRecord('fund', { date: '2026-01-10', direction: '流出', title: '购置机床', amount: 36000, cashFlow: '投资' });

/* ============ 2026-02 ============ */
FB.addRecord('income', { date: '2026-02-05', party: C, title: '2 月货款', amount: 180000, actualIn: 130000, collected: 130000 });
FB.linkPnl('income', (FB.db.records.income || [])[1].id, 'arap');
FB.addRecord('cost', { date: '2026-02-20', party: S, title: '原材料', pool: '直接材料', amount: 100000 });
const p2 = FB.addRecord('payable', { date: '2026-02-20', party: S, title: '原材料款', amount: 100000, openAmt: 100000, dueDate: '2026-03-20' });
const f2 = FB.addRecord('fund', { date: '2026-02-25', direction: '流出', title: '付 恒盛材料 货款', party: S, amount: 110000 });
FB.claimFlow(f2.id, 'payable', p2.id, 100000);
/* 另 1 万还的是 1 月那笔应付（p1 月初余额 2 万） */
FB.claimFlow(f2.id, 'payable', p1.id, 10000);
FB.addRecord('expense', { date: '2026-02-28', title: '房租', budgetItem: '管理费用', amount: 10000, actualOut: 10000 });
FB.addRecord('payroll', { date: '2026-02-28', title: '2 月工资', headcount: 2, amount: 40000 });
FB.addRecord('fund', { date: '2026-02-28', direction: '流出', title: '发放 2 月工资', amount: 40000 });
FB.addRecord('tax', { date: '2026-02-28', title: '城建税及附加', taxType: '城建税', amount: 1080, taxAmt: 1080, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: '2026-02-28', title: '企业所得税', taxType: '企业所得税', amount: 2600, taxAmt: 2600, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: '2026-02-15', title: '上缴 1 月税费', taxType: '城建税', amount: 4200, taxAmt: 4200, isRemit: '上缴' });
FB.runDepreciation('2026-02');

/* ============ 2026-03 ============ */
FB.addRecord('income', { date: '2026-03-05', party: C, title: '3 月货款', amount: 220000, actualIn: 200000, collected: 200000, noBill: '不开票' });
FB.linkPnl('income', (FB.db.records.income || [])[2].id, 'arap');
FB.addRecord('cost', { date: '2026-03-20', party: S, title: '原材料', pool: '直接材料', amount: 110000 });
const p3 = FB.addRecord('payable', { date: '2026-03-20', party: S, title: '原材料款', amount: 110000, openAmt: 110000, dueDate: '2026-04-20' });
const f3 = FB.addRecord('fund', { date: '2026-03-25', direction: '流出', title: '付 恒盛材料 货款', party: S, amount: 90000 });
FB.claimFlow(f3.id, 'payable', p3.id, 90000);
FB.addRecord('expense', { date: '2026-03-28', title: '房租', budgetItem: '管理费用', amount: 11000, actualOut: 11000 });
FB.addRecord('payroll', { date: '2026-03-31', title: '3 月工资', headcount: 2, amount: 40000 });
FB.addRecord('fund', { date: '2026-03-31', direction: '流出', title: '发放 3 月工资', amount: 40000 });
FB.addRecord('tax', { date: '2026-03-31', title: '城建税及附加', taxType: '城建税', amount: 1320, taxAmt: 1320, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: '2026-03-31', title: '企业所得税', taxType: '企业所得税', amount: 3200, taxAmt: 3200, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: '2026-03-15', title: '上缴 2 月税费', taxType: '城建税', amount: 3680, taxAmt: 3680, isRemit: '上缴' });
const advF = FB.addRecord('fund', { date: '2026-03-26', direction: '流入', title: '预收 华东商贸 定金', party: C, amount: 50000 });
FB.markPrepaid(advF.id, 'adv', '华东商贸定金');
const pfdF = FB.addRecord('fund', { date: '2026-03-27', direction: '流出', title: '预付 恒盛材料 定金', party: S, amount: 20000 });
FB.markPrepaid(pfdF.id, 'pfd', '恒盛材料定金');
FB.runDepreciation('2026-03');

/* ============ 手算标准答案 ============ */
const WANT = {
  '2026-01': {
    rev: 200000, cost: 120000, gross: 80000, admin: 8000, expense: 8000, payroll: 40000,
    taxSur: 1200, op: 30800, incomeTax: 3000, net: 27800,
    assets: 552000, liab: 104200, equity: 447800, eqAdj: 0, taxPay: 4200,
    opNet: 2000, invNet: -36000, finNet: 0, netCF: -34000,
    bridge: { net: 27800, dep: 0, ar: -50000, ap: 20000, adv: 0, pfd: 0, tax: 4200, inv: -36000, fin: 0, total: -34000, residual: 0 }
  },
  '2026-02': {
    rev: 180000, cost: 101000, gross: 79000, admin: 10000, expense: 10000, payroll: 40000,
    taxSur: 1080, op: 27920, incomeTax: 2600, net: 25320,
    assets: 566800, liab: 93680, equity: 473120, eqAdj: 0, taxPay: 3680,
    opNet: -34200, invNet: 0, finNet: 0, netCF: -34200,
    bridge: { net: 25320, dep: 1000, ar: -50000, ap: -10000, adv: 0, pfd: 0, tax: -520, inv: 0, fin: 0, total: -34200, residual: 0 }
  },
  '2026-03': {
    rev: 220000, cost: 111000, gross: 109000, admin: 11000, expense: 11000, payroll: 40000,
    taxSur: 1320, op: 56680, incomeTax: 3200, net: 53480,
    assets: 691120, liab: 164520, equity: 526600, eqAdj: 0, taxPay: 4520,
    opNet: 85320, invNet: 0, finNet: 0, netCF: 85320,
    bridge: { net: 53480, dep: 1000, ar: -20000, ap: 20000, adv: 50000, pfd: -20000, tax: 840, inv: 0, fin: 0, total: 85320, residual: 0 }
  }
};
let prevEqAdj = 0;
Object.keys(WANT).forEach(function (m) {
  const w = WANT[m];
  head(m + ' 手算标准答案');
  const is = FB.incomeStatement(m), bs = FB.balanceSheet(m), cf = FB.cashFlow(m), cb = FB.cashBridge(m);
  eq(m + ' 收入', is.rev, w.rev); eq(m + ' 成本', is.cost, w.cost); eq(m + ' 毛利', is.grossProfit, w.gross);
  eq(m + ' 管理费用', is.admin, w.admin); eq(m + ' 期间费用', is.expense, w.expense);
  eq(m + ' 工资', is.payroll, w.payroll); eq(m + ' 税金及附加', is.taxSurcharge, w.taxSur);
  eq(m + ' 营业利润', is.opProfit, w.op); eq(m + ' 所得税', is.incomeTax, w.incomeTax); eq(m + ' 净利润', is.netProfit, w.net);
  eq(m + ' 资产总计', bs.totalAssets, w.assets); eq(m + ' 负债合计', bs.totalLiab, w.liab);
  eq(m + ' 所有者权益', bs.totalEquity, w.equity); eq(m + ' 平衡差额', bs.equityAdjust, w.eqAdj);
  eq(m + ' 应交税费', bs.taxPayable, w.taxPay);
  eq(m + ' 经营现金净额', cf.opNet, w.opNet); eq(m + ' 投资现金净额', cf.invNet, w.invNet);
  eq(m + ' 筹资现金净额', cf.finNet, w.finNet); eq(m + ' 现金净变动', cf.net, w.netCF);
  eq(m + ' 现金未分类', cf.unfiled, 0);
  const terms = {};
  cb.terms.forEach(function (t) { terms[t.k] = t.amount; });
  Object.keys(w.bridge).forEach(function (k) {
    if (k === 'total' || k === 'residual') return;
    eq(m + ' 桥表·' + k, terms[k], w.bridge[k]);
  });
  eq(m + ' 桥表合计', cb.total, w.bridge.total);
  eq(m + ' 桥表残差', cb.residual, w.bridge.residual);
  ok(m + ' 桥表配平', cb.balanced === true, cb.residual);
  const rc = FB.reconcile(m);
  eq(m + ' 勾稽 fail 数', rc.failed, 0);
  eq(m + ' 勾稽 warn 数', rc.warnCount, 0);
  const rt = FB.reportTruth(m);
  ok(m + ' 报表可信度 ok', rt.level === 'ok', rt.level + ' / ' + rt.headline);
  eq(m + ' 可信度·权益差额=资产负债表平衡差额', rt.equity.adjust, bs.equityAdjust);
  eq(m + ' 可信度·现金差额=桥表残差', rt.cash.residual, cb.residual);
  eq(m + ' 可信度·未联动笔数', rt.unlinked.count, 0);
  /* 不变量：桥表残差 == 本月平衡差额的增量（两个口径同源） */
  eq(m + ' 不变量·残差=平衡差额增量', cb.residual, r2(bs.equityAdjust - prevEqAdj));
  /* v214：凭证口径能完全复现标准答案（差异 0 / 待定 0）→ 该月报表已切凭证取数 */
  const vc = FB.voucherCheck(m);
  eq(m + ' 凭证·差异项', vc.diffCount, 0);
  eq(m + ' 凭证·待定笔记', vc.noteCount, 0);
  ok(m + ' 凭证·试算平衡', vc.trial.balanced === true && !vc.trial.errors, vc.trial.vouchers + ' 张');
  ok(m + ' 取数已切凭证口径', FB.voucherActive && FB.voucherActive(m) === true, '');
  prevEqAdj = bs.equityAdjust;
});

head('累计');
const bs3 = FB.balanceSheet('2026-03');
eq('累计净利润 106,600', r2(FB.incomeStatement('2026-01').netProfit + FB.incomeStatement('2026-02').netProfit + FB.incomeStatement('2026-03').netProfit), 106600);
eq('权益 = 期初权益 420,000 + 累计净利润 106,600', bs3.totalEquity, 420000 + 106600);
eq('现金 = 期初 300,000 + 累计净变动', FB.balanceOf('fund', '2026-03'), 300000 - 34000 - 34200 + 85320);

/* ---- v215：年结转账凭证 —— 已结转年度同样走凭证口径 ---- */
head('v215 年结');
FB.yearEndClose('2026', { force: true });
eq('v215 年结记录净利 106,600', FB.db.yearClose['2026'].netProfit, 106600);
const vcC = FB.voucherCheck('2026-03');
eq('v215 年结后凭证差异 0', vcC.diffCount, 0);
eq('v215 年结后凭证待定 0', vcC.noteCount, 0);
ok('v215 年结后试算平衡', vcC.trial.balanced === true && !vcC.trial.errors, '');
ok('v215 年结后闸门仍开（走凭证口径）', FB.voucherActive('2026-03') === true, '');
const bsC = FB.balanceSheet('2026-03');
const eqValC = function (label) { const r = (bsC.equity || []).filter(function (x) { return x.label === label; })[0]; return r ? r.value : null; };
/* v249：年结只改 12 月那一期的列报；回看 3 月按当时累计利润列报 */
  eq('v215 年结后 3 月本年利润 = 当时累计 106,600', eqValC('本年利润'), 106600);
eq('v215 年结后 3 月以前年度未分配 = 0', eqValC('未分配利润（以前年度）'), 0);
eq('v215 年结后 平衡差额 0', bsC.equityAdjust, 0);
eq('v215 年结后 所有者权益 526,600', bsC.totalEquity, 526600);
eq('v215 年结不影响利润表（3 月净利 53,480）', FB.incomeStatement('2026-03').netProfit, 53480);
eq('v215 年结不影响利润表（1 月净利 27,800）', FB.incomeStatement('2026-01').netProfit, 27800);
FB.yearEndReopen('2026');
ok('v215 撤销年结后闸门仍开', FB.voucherActive('2026-03') === true, '');
const bsR = FB.balanceSheet('2026-03');
const eqValR = function (label) { const r = (bsR.equity || []).filter(function (x) { return x.label === label; })[0]; return r ? r.value : null; };
eq('v215 撤销年结后 本年利润 = 106,600', eqValR('本年利润'), 106600);
eq('v215 撤销年结后 未分配利润 = 0', eqValR('未分配利润（以前年度）'), 0);
eq('v215 撤销年结后凭证差异 0', FB.voucherCheck('2026-03').diffCount, 0);

console.log('\n' + (fail ? '✗ 标准账对不上：' + fail + ' 处（通过 ' + pass + ' 项）' : '✓ 手算标准账全部对上（' + pass + ' 项）'));
process.exit(fail ? 1 : 0);
