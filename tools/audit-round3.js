#!/usr/bin/env node
/* tools/audit-round3.js —— 第三轮复核：新建账套 → 模拟数据 → 手算对答案。
 *
 * 和已有探针的分工：
 *   golden-book.js 是「恒达五金 3 个月」标准答案，覆盖收入/成本/应付/费用/工资/税费/折旧/预收预付；
 *   tutorial-vm.js 覆盖对账单导入、现金流分类、补挂去重；
 *   本脚本专门补三块**别处没手算过**的路径（都是 v88 / v230 新加的）：
 *     A. 一整月（2026-05）从零建账，逐张报表对死数字：利润表、资产负债表、现金流量表、桥表；
 *     B. 税费台账「税点另收 − 税点另付 − 上缴 = 手上压着」（指南 5.3，v88）；
 *     C. 发票开票自动算税额 / 工资「已发放」自动落资金流出（v230）/ 月结锁账。
 * 全部用 node vm 加载真 core + mock localStorage，不开浏览器。
 * 用法：node tools/audit-round3.js   （有失败项时 exit 1）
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
  querySelector() { return null; }, querySelectorAll() { return []; },
  getElementById() { return null; }, body: { appendChild() { } }, documentElement: { style: {} }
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

/* ══════════════ A. 全新账套 + 一整月，手算对死 ══════════════ */
head('A. 全新账套「复核 · 五月」从零建账，整月手算');
FB.init();
FB.newBook('复核 · 五月');
FB.db.meta.bookStart = '2026-05';
FB.db.meta.dataEnd = '2026-05';
FB.db.meta.demo = false;
FB.db.meta.seeded = true;
FB.db.reports.equity = 400000; FB.db.reports.capitalReserve = 0; FB.db.reports.surplusReserve = 0; FB.db.reports.taxRate = 0;
FB.setOpening({ cash: 400000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 });

const M = '2026-05';
const C = '甲公司', S = '乙供';

// 1) 收入：开单 10 万，实收 6 万，未收 4 万挂应收（联动）
const inc = FB.addRecord('income', { date: M + '-05', party: C, title: '5 月货款', amount: 100000, actualIn: 60000 });
FB.linkPnl('income', inc.id, 'arap');
// 2) 成本 5 万，同时挂应付 5 万（未付）
FB.addRecord('cost', { date: M + '-08', party: S, title: '原材料', pool: '直接材料', amount: 50000 });
FB.addRecord('payable', { date: M + '-08', party: S, title: '原材料款', amount: 50000, openAmt: 50000, dueDate: '2026-06-08' });
// 3) 房租 8000，实付
FB.addRecord('expense', { date: M + '-12', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
// 4) 工资 30000，全额已发（v230：自动落一条资金流出）
FB.addRecord('payroll', { date: M + '-31', title: '5 月工资', headcount: 2, amount: 30000, paidAmt: 30000 });
// 5) 税费：城建税计提 500、所得税计提 2000；另上缴上月增值税 1500（只动现金不动利润）
FB.addRecord('tax', { date: M + '-31', title: '城建税及附加', taxType: '城建税', amount: 500, taxAmt: 500, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: M + '-31', title: '企业所得税', taxType: '企业所得税', amount: 2000, taxAmt: 2000, paid: 0, isRemit: '计提' });
FB.addRecord('tax', { date: M + '-15', title: '上缴上月增值税', taxType: '增值税', amount: 1500, taxAmt: 1500, isRemit: '上缴' });

const WANT = {
  rev: 100000, cost: 50000, gross: 50000, admin: 8000, expense: 8000, payroll: 30000,
  taxSur: 500, op: 11500, incomeTax: 2000, net: 9500,
  cash: 420500, receivable: 40000, assets: 460500,
  payable: 50000, taxPay: 1000, liab: 51000, equity: 409500, eqAdj: 0,
  opNet: 20500, invNet: 0, finNet: 0, netCF: 20500,
  bridge: { net: 9500, dep: 0, ar: -40000, ap: 50000, adv: 0, pfd: 0, tax: 1000, inv: 0, fin: 0, total: 20500, residual: 0 }
};

const is = FB.incomeStatement(M), bs = FB.balanceSheet(M), cf = FB.cashFlow(M), cb = FB.cashBridge(M);
eq('收入', is.rev, WANT.rev);
eq('成本', is.cost, WANT.cost);
eq('毛利', is.grossProfit, WANT.gross);
eq('管理费用', is.admin, WANT.admin);
eq('期间费用', is.expense, WANT.expense);
eq('工资', is.payroll, WANT.payroll);
eq('税金及附加', is.taxSurcharge, WANT.taxSur);
eq('营业利润', is.opProfit, WANT.op);
eq('所得税', is.incomeTax, WANT.incomeTax);
eq('净利润', is.netProfit, WANT.net);

eq('货币资金', FB.balanceOf('fund', M), WANT.cash);
eq('应收账款', FB.balanceOf('receivable', M), WANT.receivable);
eq('资产总计', bs.totalAssets, WANT.assets);
eq('应付账款', FB.balanceOf('payable', M), WANT.payable);
eq('应交税费', bs.taxPayable, WANT.taxPay);
eq('负债合计', bs.totalLiab, WANT.liab);
eq('所有者权益', bs.totalEquity, WANT.equity);
eq('平衡差额 = 0', bs.equityAdjust, WANT.eqAdj);

eq('经营现金流', cf.opNet, WANT.opNet);
eq('投资现金流', cf.invNet, WANT.invNet);
eq('筹资现金流', cf.finNet, WANT.finNet);
eq('现金净变动', cf.net, WANT.netCF);
eq('现金未分类', cf.unfiled, 0);

const terms = {};
cb.terms.forEach(t => { terms[t.k] = t.amount; });
Object.keys(WANT.bridge).forEach(k => {
  if (k === 'total' || k === 'residual') return;
  eq('桥表·' + k, terms[k], WANT.bridge[k]);
});
eq('桥表合计', cb.total, WANT.bridge.total);
eq('桥表残差', cb.residual, WANT.bridge.residual);
ok('桥表配平', cb.balanced === true, cb.residual);

// 工资「已发放」只落一条资金流出，别多造
const payFlows = FB.records('fund').filter(f => /工资|5 月工资/.test(f.title || ''));
eq('工资发放生成且仅生成 1 条流水', payFlows.length, 1);
eq('工资流水金额 30000', payFlows.length ? payFlows[0].amount : 0, 30000);
// 上缴税费只动现金、不进损益（利润表所得税已单独算 2000，不能被 1500 再砍）
const taxFlows = FB.records('fund').filter(f => f.source === 'tax');
eq('上缴税生成 1 条资金流出', taxFlows.length, 1);
eq('上缴税流水 1500（流出）', taxFlows.length ? Math.abs(taxFlows[0].amount) : 0, 1500);

// 勾稽 / 凭证 / 可信度
const rc = FB.reconcile(M);
eq('勾稽 fail 数', rc.failed, 0);
const vc = FB.voucherCheck(M);
eq('凭证差异项', vc.diffCount, 0);
eq('凭证待定项', vc.noteCount, 0);
ok('凭证试算平衡', vc.trial.balanced === true && !vc.trial.errors, vc.trial.vouchers + ' 张');
const rt = FB.reportTruth(M);
ok('报表可信度 ok', rt.level === 'ok', rt.level + ' / ' + rt.headline);

/* ══════════════ B. 税费台账（指南 5.3，v88）+ 发票自动算税 ══════════════ */
head('B. 税费台账「另收 − 另付 − 上缴 = 手上压着」+ 发票自动算税');
FB.newBook('复核 · 税费台账');
FB.initBook({ name: '复核 · 税费台账', start: '2026-06', mode: 'blank', opening: { cash: 100000 }, equity: 100000 });
const MB = '2026-06';
// 收到的钱里另收了税点 260（不冲货款）
FB.addRecord('collect', { date: MB + '-10', party: '甲', title: '收到货款（另收税点）', recovered: 20000, taxExtra: 260, taxExtraNotOffset: '不冲货款（单独记）' });
// 付出去的钱里另付了税点 1300（不冲货款）
FB.addRecord('payable', { date: MB + '-12', party: '乙', title: '付货款（另付税点）', amount: 10000, openAmt: 10000, taxExtra: 1300, taxExtraNotOffset: '不冲货款（单独记）' });
// 上缴 1500（只减「手上压着」，不进损益）
FB.addRecord('tax', { date: MB + '-28', taxType: '增值税', title: '上缴增值税', amount: 1500, taxAmt: 1500, isRemit: '上缴' });

const tl = FB.taxLedger(MB);
eq('台账·另收 260', tl.received, 260);
eq('台账·另付 1300', tl.paid, 1300);
eq('台账·上缴 1500', tl.remitted, 1500);
eq('台账·手上压着 = 260 − 1300 − 1500 = −2540', tl.holding, -2540);
ok('台账 hasData', tl.hasData === true, tl.hasData);

// 发票开票：填金额 + 13% 税率 → 税额、价税合计自动算
const inv = FB.addRecord('invoice', { date: MB + '-15', ivDir: '销项', amount: 100000, taxRate: '13%' });
eq('发票税额自动 = 13000', inv.taxAmt, 13000);
eq('发票价税合计自动 = 113000', inv.grossAmt, 113000);
// 填了明细行（多税率）时以明细合计为准
const inv2 = FB.addRecord('invoice', {
  date: MB + '-16', ivDir: '销项',
  lines: [{ amount: 10000, rate: '13%' }, { amount: 10000, rate: '6%' }]
});
eq('明细发票·金额合计 20000', inv2.amount, 20000);
eq('明细发票·税额 1300+600=1900', inv2.taxAmt, 1900);
eq('明细发票·价税合计 21900', inv2.grossAmt, 21900);

/* ══════════════ C. 月结锁账 ══════════════ */
head('C. 月结锁账：结账后不许改当月单');
FB.closeMonth(M);   // 无返回值，落 db.closings[M]
ok('月结已落账套锁', !!(FB.db.closings && FB.db.closings[M]), FB.db.closings && Object.keys(FB.db.closings));
const lockedRes = FB.addRecord('income', { date: M + '-20', party: '乱入', title: '结账后硬塞', amount: 9999, actualIn: 9999 });
ok('结账后新增当月单据被拦（返回空）', !lockedRes || lockedRes === null, lockedRes);
const afterCloseN = FB.records('income').filter(x => /结账后硬塞/.test(x.title || '')).length;
eq('结账后确实没写进库', afterCloseN, 0);
// 重开本月后又能录
FB.reopenMonth(M);
ok('重开月结后当月可再录单', !!(FB.addRecord('income', { date: M + '-20', party: '补录', title: '重开后补录', amount: 100, actualIn: 100 })));

console.log('\n' + '═'.repeat(60));
console.log((fail ? '✗ 第三轮复核失败 ' + fail + ' 处' : '✓ 第三轮复核全部对上') + '（通过 ' + pass + ' 项）');
process.exit(fail ? 1 : 0);
