#!/usr/bin/env node
/* tools/tutorial-vm.js —— 按《新手教程》走一遍「新建账套 → 模拟数据」的纯 core 回归探针。
   背景：浏览器 E2E（tools/scene-tutorial.js）依赖 Playwright 的 chromium 系统库（libatk 等），
   本机跑不起来；这里用 node vm 加载 tools/src-join.js 拼出的真 core + mock localStorage，
   不碰源码、不需要浏览器，验证教程第 2~8 章的关键数字与口径。
   用法：node tools/tutorial-vm.js   （有失败项时 exit 1）*/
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
const M = '2026-12';
const n = v => +(v || 0);
const r2 = v => Math.round(n(v) * 100) / 100;
let pass = 0, fail = 0;
const gaps = [];
function ok(name, cond, actual) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (actual !== undefined ? '  实际=' + JSON.stringify(actual).slice(0, 400) : '')); gaps.push({ name, actual }); }
}
function head(t) { console.log('\n── ' + t + ' ' + '─'.repeat(Math.max(0, 70 - t.length))); }

FB.init();

head('ch2 按向导建账（名称/启用月/期初/清空演示）');
FB.initBook({
  name: '教程演示公司', start: M, mode: 'blank',
  opening: { cash: 120000, receivable: 30000, payable: 10000 }, equity: 140000, taxRate: 0.05
});
ok('账套名/启用月对', FB.bookInfo().name === '教程演示公司' && FB.bookInfo().start === M);
ok('演示数据清干净、只剩期初挂账两张',
  FB.db.meta.demo === false && Object.values(FB.db.records).reduce((a, r) => a + r.length, 0) === 2,
  Object.fromEntries(Object.entries(FB.db.records).filter(([, v]) => v.length).map(([k, v]) => [k, v.length])));
ok('期初落库', n(FB.opening().cash) === 120000 && n(FB.opening().receivable) === 30000);
ok('确认时间戳已写', !!FB.db.meta.openingAt);
ok('月份从启用月起', (FB.MONTHS || [])[0] === M);

head('ch3 客户/供应商对账单导入（新增 126000/已收 60000；应付新增 30000/已付 20000）');
const r1 = FB.importStatement([{ party: '华东商贸', added: 126000, cleared: 60000 }],
  { kind: 'receivable', month: M, fund: true, report: true });
// 供应商对账单的「归属」不填时默认进营业成本；教程里给的是管理费用，模拟时显式带上
const r2p = FB.importStatement([{ party: '华南包材', added: 30000, cleared: 20000, belong: '管理费用' }],
  { kind: 'payable', month: M, fund: true, report: true });
ok('两侧导入都无错', r1.ok && r2p.ok && !r1.errors.length && !r2p.errors.length,
  { rc: r1.errors, py: r2p.errors });
ok('应收余额 96000', Math.abs(FB.balanceOf('receivable', M) - 96000) < 0.005, FB.balanceOf('receivable', M));
ok('应付余额 20000（10000 期初 + 30000 − 20000）', Math.abs(FB.balanceOf('payable', M) - 20000) < 0.005, FB.balanceOf('payable', M));
const is1 = FB.incomeStatement(M);
ok('利润表收入 126000 / 管理费用 30000',
  Math.abs(is1.rev - 126000) < 0.005 && Math.abs(is1.admin - 30000) < 0.005,
  { rev: is1.rev, admin: is1.admin, cost: is1.cost, expense: is1.expense });
const cf = FB.cashFlow(M);
ok('已收 60000 进「销售商品收到的现金」', Math.abs(cf.salesIn - 60000) < 0.005,
  { salesIn: cf.salesIn, otherIn: cf.otherIn });
ok('已付 20000 进「购买商品支付的现金」', Math.abs(cf.purchaseOut - 20000) < 0.005,
  { purchaseOut: cf.purchaseOut, otherOut: cf.otherOut });
ok('现金流三段与资金变动一致', Math.abs(cf.net - cf.opNet - cf.invNet - cf.finNet) < 0.005,
  { net: cf.net, op: cf.opNet, inv: cf.invNet, fin: cf.finNet });

head('ch3 零星收入两条路（先开单填实收 / 先流水再认领）');
const inc1 = FB.addRecord('income', { date: M + '-15', title: '零星服务费', party: '散客甲', amount: 3000, actualIn: 3000 });
ok('先开单：自动生成资金流水', FB.records('fund').some(f => /零星服务费/.test(f.title || '')));
const f0 = FB.addRecord('fund', { date: M + '-16', title: '微信转来 2000 服务费', party: '散客乙', dim: '流入', amount: 2000, status: '已完成', account: '微信' });
const inc2 = FB.addRecord('income', { date: M + '-16', title: '零星咨询费', party: '散客乙', amount: 2000 });
const fundN = FB.records('fund').length;
const cl = FB.claimIncome(f0.id, inc2.id, 2000);
ok('先流水：认到收入单成功', cl && cl.ok === true, cl);
ok('认领后 actualIn=2000', Math.abs(n(FB.records('income').filter(x => x.id === inc2.id)[0].actualIn) - 2000) < 0.005);
ok('认领没有多造一条流水', FB.records('fund').length === fundN, { before: fundN, after: FB.records('fund').length });

head('ch4 一笔钱冲两张单 / 抹零 / A 替 B 付 / 互抵');
FB.addRecord('receivable', { date: M + '-05', title: '货款A', party: '华东商贸', amount: 12000, status: '已完成' });
FB.addRecord('receivable', { date: M + '-06', title: '货款B', party: '华东商贸', amount: 6800, status: '已完成' });
const ids = FB.records('receivable').filter(x => /货款[AB]/.test(x.title || '')).map(x => x.id);
const fb = FB.flowBatch([{ dir: 'in', date: M + '-20', amount: 18800, party: '华东商贸', account: 'G银行', targets: ids }],
  { fund: true, dedupe: false });
ok('一笔冲两张单', fb.ok === 1 && fb.settledN === 2, fb);
const rcv = FB.addRecord('receivable', { date: M + '-05', title: '零散货款', party: '北方电子', amount: 12556, status: '已完成' });
const fb2 = FB.flowBatch([{ dir: 'in', date: M + '-21', amount: 12000, party: '北方电子', account: 'G银行', targets: [rcv.id], diff: true }],
  { fund: true, dedupe: false });
ok('抹零 556 自动入账', fb2.flat === 556, fb2.flat);
const py = FB.addRecord('payable', { date: M + '-07', title: '欠华南包材', party: '华南包材', amount: 5000, status: '已完成' });
const fb3 = FB.flowBatch([{ dir: 'out', date: M + '-22', amount: 5000, party: '北方电子', account: 'G银行', targets: [py.id], cross: true }],
  { fund: true, dedupe: false });
ok('跨户付款成功', fb3.ok === 1 && fb3.settledAmt === 5000, fb3);
ok('互抵期初往来成功', FB.contraSettle('期初往来', 5000, M).ok === true);

head('ch5 月结：一键补挂不能把对账单的钱造两遍');
const bs0 = FB.balanceSheet(M);
const gap0 = n((bs0.equity.find(x => /平衡差额/.test(x.label)) || {}).value);
const funds0 = FB.records('fund').length;
const link = FB.linkPnlAll(M, 'fund');
const bs1 = FB.balanceSheet(M);
const gap1 = n((bs1.equity.find(x => /平衡差额/.test(x.label)) || {}).value);
console.log('  补挂 ' + link.done + ' 笔 · 差额 ' + gap0 + ' → ' + gap1 + ' · 流水 ' + funds0 + ' → ' + FB.records('fund').length);
ok('补挂没有新增重复流水', FB.records('fund').length === funds0,
  { before: funds0, after: FB.records('fund').length, created: link.done });
ok('补挂没有扩大平衡差额', gap1 <= gap0 + 0.005, { before: gap0, after: gap1 });
const chk = FB.closeCheck(M);
ok('损益差额的提示不再一味叫人去补挂',
  /收回前期应收|不用补损益/.test((chk.items.find(x => x.key === 'pnl') || {}).note || ''),
  (chk.items.find(x => x.key === 'pnl') || {}).note);

head('ch6 三大报表 / ch7 勾稽 29 项');
const bs = FB.balanceSheet(M);
ok('资产 = 负债 + 权益',
  Math.abs(n(bs.assets.find(x => x.total).value) - n(bs.liabs.find(x => x.total).value) - n(bs.equity.find(x => x.strong).value)) < 0.005,
  { a: bs.assets.find(x => x.total).value, l: bs.liabs.find(x => x.total).value, e: bs.equity.find(x => x.strong).value });
const rcAll = FB.reconcile(M);
ok('勾稽 29 项、无硬伤', rcAll.total === 29 && rcAll.failed === 0,
  { total: rcAll.total, failed: rcAll.failed, bad: (rcAll.items || []).filter(x => x.kind === 'fail' && !x.ok).map(x => x.name) });
ok('发给老板的一段话可生成', (FB.digestText(M).text || '').length > 50);

head('ch5 关账 → 补单被拦 → 重开');
FB.closeMonth(M);
ok('关账生效', FB.isClosed(M) === true);
const late = FB.addRecord('fund', { date: M + '-23', title: '关账后测试', dim: '流入', amount: 1, status: '已完成' });
ok('关账后新增被拦', !late || !FB.records('fund').some(x => x.title === '关账后测试'));
FB.reopenMonth(M);
ok('重开成功', FB.isClosed(M) === false);

head('ch3 归属默认值与批次精确匹配（v170 第六节两项）');
FB.newBook('归属测试');
FB.initBook({ name: '归属测试', start: M, mode: 'blank', opening: {}, equity: 0 });
FB.importStatement([{ party: '乙', added: 30000, cleared: 0 }],
  { kind: 'payable', month: M, fund: true, report: true });
const isB = FB.incomeStatement(M);
ok('供应商对账单不填归属 → 默认营业成本',
  Math.abs(isB.cost - 30000) < 0.005 && Math.abs(isB.admin) < 0.005,
  { cost: isB.cost, admin: isB.admin });

FB.newBook('批次测试');
FB.initBook({ name: '批次测试', start: M, mode: 'blank', opening: {}, equity: 0 });
FB.importStatement([{ party: '甲', added: 10000, cleared: 4000 }],
  { kind: 'receivable', month: M, fund: true, report: true });
FB.importStatement([{ party: '甲', added: 20000, cleared: 0 }],
  { kind: 'receivable', month: M, fund: true, report: true });
const newDocs = FB.records('income').filter(x => /对账单 · 新增/.test(x.title || ''));
ok('两批新增单各带自己的批次号', new Set(newDocs.map(x => x.stmtBatch)).size === 2,
  newDocs.map(x => [x.amount, x.stmtBatch]));
const fundsBefore = FB.records('fund').length;
FB.linkPnlAll(M, 'fund');
ok('第二批新增补挂按自己的批次判断，不误用第一批流水',
  FB.records('fund').length === fundsBefore + 1,
  { before: fundsBefore, after: FB.records('fund').length });

head('ch8 备份导出 → 恢复（含多账套）');
FB.newBook('第二本账');
FB.initBook({ name: '第二本账', start: M, mode: 'blank', opening: { cash: 1000 }, equity: 1000 });
const dump = FB.exportData();
ok('多账套备份带 books[]', dump.multi === true && (dump.books || []).length >= 2,
  { multi: dump.multi, books: (dump.books || []).length });
const imp = FB.importData(dump);
ok('多账套恢复无失败', !imp.failed || imp.failed.length === 0, imp.failed);

console.log('\n' + '═'.repeat(74));
console.log('通过 ' + pass + ' / 失败 ' + fail);
if (gaps.length) console.log('GAPS:', JSON.stringify(gaps, null, 2).slice(0, 6000));
process.exitCode = fail ? 1 : 0;
