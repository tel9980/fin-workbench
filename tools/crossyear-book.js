#!/usr/bin/env node
/* tools/crossyear-book.js —— v237：跨年标准账（2025-11 建账 → 2026-01），手算写死每一张表。
 *
 * 为什么要有它：golden-book 是单年 2026（1~3 月），跨年只有「年结记录」被单测点过；
 * 可跨年最容易出问题的地方是「年结之前 / 之后 / 先结后撤」时，利润表、资产负债表、
 * 现金桥的数字必须一分不变。这里手算 4 个月的每一个关键数：
 *   2025-11 净利 12,000 / 12 月净利 27,000（2025 全年 39,000）/ 2026-01 净利 35,000；
 *   权益 = 期初 100,000 + 累计利润；勾稽 0 失败、现金桥残差 0、凭证试算平。
 * 特别是：2025 还没点「年结」时，2026-01 的「以前年度未分配利润」也必须是 39,000 ——
 *   v237 前它只按年结记录累加，会算成 0，然后 39,000 全变成「平衡差额（未联动损益）」。
 * 用法：node tools/crossyear-book.js   （有失败项时 exit 1）
 */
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
FB.initBook({ mode: 'blank', start: '2025-11', name: '跨年标准账 · 宏远五金', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
FB.db.meta.dataEnd = '2026-01';

const C = '华东商贸', S = '恒盛材料';
const fundClaimsOf = (payId) => FB.records('fund').reduce((s, f) =>
  s + (f.claims || []).filter(c => c.kind === 'payable' && c.doc === payId).reduce((a, c) => a + (+c.amount || 0), 0), 0);

/* ============ 2025-11 ============ */
const inc2511 = FB.addRecord('income', { date: '2025-11-05', party: C, title: '11 月货款', amount: 60000, actualIn: 40000 });
FB.linkPnl('income', inc2511.id, 'arap');
FB.addRecord('cost', { date: '2025-11-20', party: S, title: '原材料', pool: '直接材料', amount: 25000 });
const pay2511 = FB.addRecord('payable', { date: '2025-11-20', party: S, title: '原材料款', amount: 25000, openAmt: 25000, dueDate: '2025-12-20' });
const pay2511f = FB.addRecord('fund', { date: '2025-11-25', direction: '流出', title: '付 恒盛材料 货款', party: S, amount: 10000 });
FB.claimFlow(pay2511f.id, 'payable', pay2511.id, 10000);
FB.addRecord('expense', { date: '2025-11-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
FB.addRecord('payroll', { date: '2025-11-30', title: '11 月工资', headcount: 2, amount: 15000 });
FB.addRecord('fund', { date: '2025-11-30', direction: '流出', title: '发放 11 月工资', amount: 15000 });

/* ============ 2025-12 ============ */
const inc2512 = FB.addRecord('income', { date: '2025-12-05', party: C, title: '12 月货款', amount: 80000, actualIn: 50000 });
FB.linkPnl('income', inc2512.id, 'arap');
FB.addRecord('cost', { date: '2025-12-20', party: S, title: '原材料', pool: '直接材料', amount: 30000 });
const pay2512 = FB.addRecord('payable', { date: '2025-12-20', party: S, title: '原材料款', amount: 30000, openAmt: 30000, dueDate: '2026-01-20' });
const pay2512f = FB.addRecord('fund', { date: '2025-12-25', direction: '流出', title: '付 恒盛材料 货款', party: S, amount: 20000 });
FB.claimFlow(pay2512f.id, 'payable', pay2511.id, 10000);
FB.claimFlow(pay2512f.id, 'payable', pay2512.id, 10000);
/* 收回 11 月货款 15,000 */
const recv2511 = FB.records('receivable').filter(r => r.sourceId === inc2511.id)[0];
const col2512 = FB.addRecord('fund', { date: '2025-12-18', direction: '流入', title: '收 华东商贸 货款', party: C, amount: 15000 });
FB.claimFlow(col2512.id, 'receivable', recv2511.id, 15000);
FB.addRecord('expense', { date: '2025-12-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
FB.addRecord('payroll', { date: '2025-12-31', title: '12 月工资', headcount: 2, amount: 15000 });
FB.addRecord('fund', { date: '2025-12-31', direction: '流出', title: '发放 12 月工资', amount: 15000 });

/* ============ 2026-01 ============ */
const inc2601 = FB.addRecord('income', { date: '2026-01-05', party: C, title: '1 月货款', amount: 90000, actualIn: 60000 });
FB.linkPnl('income', inc2601.id, 'arap');
FB.addRecord('cost', { date: '2026-01-20', party: S, title: '原材料', pool: '直接材料', amount: 32000 });
const pay2601 = FB.addRecord('payable', { date: '2026-01-20', party: S, title: '原材料款', amount: 32000, openAmt: 32000, dueDate: '2026-02-20' });
/* 收回 12 月货款 25,000 */
const recv2512 = FB.records('receivable').filter(r => r.sourceId === inc2512.id)[0];
const col2601 = FB.addRecord('fund', { date: '2026-01-15', direction: '流入', title: '收 华东商贸 货款', party: C, amount: 25000 });
FB.claimFlow(col2601.id, 'receivable', recv2512.id, 25000);
FB.addRecord('expense', { date: '2026-01-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
FB.addRecord('payroll', { date: '2026-01-31', title: '1 月工资', headcount: 2, amount: 15000 });
FB.addRecord('fund', { date: '2026-01-31', direction: '流出', title: '发放 1 月工资', amount: 15000 });

/* ============ 2025-11 手算 ============ */
head('2025-11 · 净利 12,000 / 现金 107,000 / 应收 20,000 / 应付 15,000');
{
  const is = FB.incomeStatement('2025-11');
  eq('2025-11 收入 60,000', is.rev, 60000);
  eq('2025-11 成本 25,000', is.cost, 25000);
  eq('2025-11 费用 8,000', is.expense, 8000);
  eq('2025-11 工资 15,000', is.payroll, 15000);
  eq('2025-11 净利 12,000', is.netProfit, 12000);
  const bs = FB.balanceSheet('2025-11');
  eq('2025-11 现金 107,000', FB.balanceOf('fund', '2025-11'), 107000);
  eq('2025-11 应收 20,000', bs.assets.filter(a => a.drill === 'ar')[0].value, 20000);
  eq('2025-11 应付 15,000', bs.liabs.filter(l => l.drill === 'ap')[0].value, 15000);
  eq('2025-11 资产 127,000', bs.totalAssets, 127000);
  eq('2025-11 负债 15,000', bs.totalLiab, 15000);
  eq('2025-11 权益 112,000', bs.totalEquity, 112000);
  eq('2025-11 权益差额 0', bs.equityAdjust, 0);
  const cf = FB.cashFlow('2025-11');
  eq('2025-11 经营现金净额 7,000', cf.opNet, 7000);
  eq('2025-11 现金净增加 7,000', cf.net, 7000);
  eq('2025-11 现金桥残差 0', FB.cashBridge('2025-11').residual, 0);
  eq('2025-11 勾稽失败 0', FB.reconcile('2025-11').failed, 0);
  ok('2025-11 凭证试算平', FB.voucherCheck('2025-11').trial.balanced, FB.voucherCheck('2025-11').trial);
}

/* ============ 2025-12 手算 ============ */
head('2025-12 · 净利 27,000 / 现金 129,000 / 应收 35,000 / 应付 25,000');
{
  const is = FB.incomeStatement('2025-12');
  eq('2025-12 收入 80,000', is.rev, 80000);
  eq('2025-12 净利 27,000', is.netProfit, 27000);
  const bs = FB.balanceSheet('2025-12');
  eq('2025-12 现金 129,000', FB.balanceOf('fund', '2025-12'), 129000);
  eq('2025-12 应收 35,000', bs.assets.filter(a => a.drill === 'ar')[0].value, 35000);
  eq('2025-12 应付 25,000', bs.liabs.filter(l => l.drill === 'ap')[0].value, 25000);
  eq('2025-12 资产 164,000', bs.totalAssets, 164000);
  eq('2025-12 权益 139,000', bs.totalEquity, 139000);
  eq('2025-12 本年利润 39,000', bs.curProfit, 39000);
  eq('2025-12 权益差额 0', bs.equityAdjust, 0);
  eq('2025-12 经营现金净额 22,000', FB.cashFlow('2025-12').opNet, 22000);
  eq('2025-12 现金桥残差 0', FB.cashBridge('2025-12').residual, 0);
  eq('2025-12 勾稽失败 0', FB.reconcile('2025-12').failed, 0);
  ok('2025-12 凭证试算平', FB.voucherCheck('2025-12').trial.balanced);
}

/* ============ 2026-01（年结之前） ============ */
head('2026-01 · 净利 35,000 / 现金 191,000 / 应收 40,000 / 应付 57,000');
{
  const is = FB.incomeStatement('2026-01');
  eq('2026-01 收入 90,000', is.rev, 90000);
  eq('2026-01 净利 35,000', is.netProfit, 35000);
  const bs = FB.balanceSheet('2026-01');
  eq('2026-01 现金 191,000', FB.balanceOf('fund', '2026-01'), 191000);
  eq('2026-01 应收 40,000', bs.assets.filter(a => a.drill === 'ar')[0].value, 40000);
  eq('2026-01 应付 57,000', bs.liabs.filter(l => l.drill === 'ap')[0].value, 57000);
  eq('2026-01 资产 231,000', bs.totalAssets, 231000);
  eq('2026-01 负债 57,000', bs.totalLiab, 57000);
  eq('2026-01 权益 174,000', bs.totalEquity, 174000);
  eq('2026-01 经营现金净额 62,000', FB.cashFlow('2026-01').opNet, 62000);
  eq('2026-01 现金桥残差 0', FB.cashBridge('2026-01').residual, 0);
  eq('2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
  ok('2026-01 凭证试算平', FB.voucherCheck('2026-01').trial.balanced);
  /* v237 核心：2025 还没点年结，2026-01 也要把 2025 的 39,000 算进「以前年度未分配利润」 */
  eq('2026-01 未年结：以前年度未分配 39,000', bs.priorRetained, 39000);
  eq('2026-01 未年结：本年利润 35,000', bs.curProfit, 35000);
  eq('2026-01 未年结：权益差额 0（不再把 39,000 算成未联动损益）', bs.equityAdjust, 0);
}
eq('2025 全年净利 39,000', FB.yearNetProfit('2025'), 39000);
eq('2025-11 ~ 2026-01 累计净利 74,000', FB.incomeStatementRange('2025-11', '2026-01').netProfit, 74000);
eq('2025-11 ~ 2026-01 累计现金净增加 91,000', FB.cashFlowRange('2025-11', '2026-01').net, 91000);
eq('2025-11 ~ 2026-01 累计经营现金净额 91,000', FB.cashFlowRange('2025-11', '2026-01').opNet, 91000);

/* ============ 年结 2025：报表数字一分不变 ============ */
head('年结 2025 → 2026-01 数字不变；撤销 / 先结后撤也不变');
const yc2025 = FB.yearEndClose('2025', { force: true });
eq('年结 2025：结转净利 39,000', yc2025.netProfit, 39000);
eq('年结 2025：结转前未分配 0', yc2025.retainedBefore, 0);
eq('年结 2025：结转后未分配 39,000', yc2025.retainedAfter, 39000);
{
  const bs = FB.balanceSheet('2026-01');
  eq('结 2025 后 2026-01 先年度未分配 39,000', bs.priorRetained, 39000);
  eq('结 2025 后 2026-01 本年利润 35,000', bs.curProfit, 35000);
  eq('结 2025 后 2026-01 权益 174,000', bs.totalEquity, 174000);
  eq('结 2025 后 2026-01 权益差额 0', bs.equityAdjust, 0);
  eq('结 2025 后 2026-01 净利仍 35,000', FB.incomeStatement('2026-01').netProfit, 35000);
  const bs25 = FB.balanceSheet('2025-12');
  eq('结 2025 后 2025-12 本年利润显示 0', bs25.curProfit, 0);
  eq('结 2025 后 2025-12 以前年度未分配 39,000', bs25.priorRetained, 39000);
  eq('结 2025 后 2025-12 权益差额 0', bs25.equityAdjust, 0);
  eq('结 2025 后 2025-12 权益仍 139,000', bs25.totalEquity, 139000);
  eq('结 2025 后 2025-12 勾稽失败 0', FB.reconcile('2025-12').failed, 0);
  eq('结 2025 后 2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
  ok('结 2025 后 2026-01 凭证试算平', FB.voucherCheck('2026-01').trial.balanced);
}

/* 再结 2026（这年只到 1 月；年结记录按全年利润表合计算） */
const yc2026 = FB.yearEndClose('2026', { force: true });
eq('年结 2026：结转净利 35,000', yc2026.netProfit, 35000);
eq('年结 2026：结转前未分配 39,000', yc2026.retainedBefore, 39000);
eq('年结 2026：结转后未分配 74,000', yc2026.retainedAfter, 74000);
{
  const bs = FB.balanceSheet('2026-01');
  /* v249：结转只改 12 月那一期的列报，回看 1 月按当时实际累计利润（35,000） */
  eq('结 2026 后 2026-01 本年利润 = 当时累计 35,000', bs.curProfit, 35000);
  eq('结 2026 后 2026-01 以前年度未分配 39,000', bs.priorRetained, 39000);
  eq('结 2026 后 2026-01 权益 174,000', bs.totalEquity, 174000);
  eq('结 2026 后 2026-01 权益差额 0', bs.equityAdjust, 0);
  eq('结 2026 后 2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
}

/* 先结 2026、再撤 2025：v237 前这里会掉成 35,000 未分配 + 39,000 平衡差额 */
ok('撤销年结 2025 返回 true', FB.yearEndReopen('2025') === true);
{
  const bs = FB.balanceSheet('2026-01');
  eq('先结后撤：2026-01 以前年度未分配仍 39,000', bs.priorRetained, 39000);
  eq('先结后撤：2026-01 本年利润仍 35,000', bs.curProfit, 35000);
  eq('先结后撤：2026-01 权益差额 0', bs.equityAdjust, 0);
  eq('先结后撤：2026-01 权益 174,000', bs.totalEquity, 174000);
  eq('先结后撤：2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
  ok('先结后撤：2026-01 凭证试算平', FB.voucherCheck('2026-01').trial.balanced);
}

/* 再撤 2026：2026-01 回到「本年利润 35,000 + 以前年度 39,000」 */
ok('撤销年结 2026 返回 true', FB.yearEndReopen('2026') === true);
{
  const bs = FB.balanceSheet('2026-01');
  eq('全撤：2026-01 本年利润 35,000', bs.curProfit, 35000);
  eq('全撤：2026-01 以前年度未分配 39,000', bs.priorRetained, 39000);
  eq('全撤：2026-01 权益差额 0', bs.equityAdjust, 0);
  eq('全撤：2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
  const bs25 = FB.balanceSheet('2025-12');
  eq('全撤：2025-12 本年利润 39,000', bs25.curProfit, 39000);
  eq('全撤：2025-12 以前年度未分配 0', bs25.priorRetained, 0);
  eq('全撤：2025-12 权益差额 0', bs25.equityAdjust, 0);
  eq('全撤：派生镜像一致', FB.derivedDiffs().length, 0);
}

/* 重新按顺序结 2025 → 2026，回原样 */
FB.yearEndClose('2025', { force: true });
FB.yearEndClose('2026', { force: true });
{
  const bs = FB.balanceSheet('2026-01');
  eq('按顺序重结：2026-01 以前年度未分配 39,000', bs.priorRetained, 39000);
  eq('按顺序重结：2026-01 权益差额 0', bs.equityAdjust, 0);
  eq('按顺序重结：2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
}

console.log(fail ? '\n✗ 跨年标准账：失败 ' + fail + ' 项 / 通过 ' + pass + ' 项' : '\n✓ 跨年标准账通过（' + pass + ' 项）');
if (fail) process.exitCode = 1;
