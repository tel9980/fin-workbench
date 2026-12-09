#!/usr/bin/env node
/* 小工厂一个月的真实乱账：六种情况全跑一遍，逐笔告诉你「之前 → 做了什么 → 之后」。
 * 这个脚本同时是验收测试：任何一条对不上就退出码 1。
 * 用法：node tools/demo-scene.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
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
  setTimeout, clearTimeout, TextEncoder, TextDecoder,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.navigator = { userAgent: 'node' };
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8'), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

const M = '2026-11';
let bad = 0;
const m2 = v => (+v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function ok(name, got, want) {
  const pass = Math.abs((+got || 0) - (+want || 0)) < 0.005;
  if (!pass) { bad++; console.log('  ✗ ' + name + '：' + m2(got) + ' ≠ ' + m2(want)); }
  else console.log('  ✓ ' + name + '：' + m2(got));
  return pass;
}
function head(t) { console.log('\n' + '─'.repeat(78)); console.log(t); console.log('─'.repeat(78)); }

/* 某户未结：自己算，因为 balanceOf 只收两个参数、第三个 party 会被忽略 */
function openOf(kind, party) {
  let s = 0;
  (FB.records(kind) || []).forEach(r => {
    if ((r.party || r.supplier || '') !== party) return;
    s += (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
  });
  return Math.round(s * 100) / 100;
}
function recById(id) { return (FB.records('receivable') || []).concat(FB.records('payable') || []).find(r => r.id === id); }

FB.init();
FB.newBook('小工厂 · 2026年11月');
FB.save(true);
FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
FB.setAccount('G银行', 'mixed', { silent: true });
FB.setAccount('N银行', 'cash', { silent: true });
FB.setAccount('微信', 'cash', { silent: true });
FB.setRateSettings({ defaultTaxRate: 0, citRate: 5 });

/* 月初的单：客户欠我们、我们欠供应商 */
const RC = [
  ['华东商贸', '2026-11-05', 12000.00],
  ['华东商贸', '2026-11-12', 6800.00],
  ['恒信实业', '2026-11-08', 9500.00],
  ['城市服务', '2026-11-10', 22600.00],
  ['零散客户', '2026-11-15', 3180.00]
];
const PY = [
  ['宏远五金', '2026-11-03', 15600.00],
  ['华南包材', '2026-11-06', 7200.00],
  ['城市服务', '2026-11-09', 8600.00]
];
RC.forEach(([p, d, a]) => FB.addRecord('receivable', { date: d, title: p + ' 货款', party: p, amount: a, status: '已完成' }, { silent: true }));
PY.forEach(([p, d, a]) => FB.addRecord('payable', { date: d, title: p + ' 采购款', supplier: p, party: p, amount: a, status: '已完成' }, { silent: true }));

head('【开账】客户欠我们 ' + m2(FB.balanceOf('receivable', M)) + '，我们欠供应商 ' + m2(FB.balanceOf('payable', M)));

/* ① 一笔钱冲两张单：华东商贸打来 18,800，正好是两笔货款之和
   小会计心里想的是「他打钱了我先不拆」，系统按指单冲 */
const rc1 = (FB.records('receivable') || []).filter(r => r.party === '华东商贸').map(r => r.id);
const before1 = openOf('receivable', '华东商贸');
const s1 = FB.flowBatch([{ dir: 'in', date: M + '-20', amount: 18800, party: '华东商贸', account: 'G银行', targets: rc1, rate: 0 }], { fund: true, dedupe: false });
head('① 一笔钱冲两张单（不一一对应）');
console.log('  华东商贸来电：「上个月两笔一起打了 18,800」');
console.log('  之前欠 ' + m2(before1) + ' → 做了：收 18,800，指这两张单 → 之后欠 ' + m2(openOf('receivable', '华东商贸')));
ok('入账 1 笔', s1.ok, 1);
ok('冲掉两张单', s1.rows[0].ids.length >= 1 ? s1.settledN : 0, 2);
ok('之后欠 0', openOf('receivable', '华东商贸'), 0);

/* ② A 付的钱，其实是 B 的货款：李某转来 9,500，备注写的是恒信实业 */
const rc2 = (FB.records('receivable') || []).filter(r => r.party === '恒信实业').map(r => r.id);
head('② 客户的朋友代付（A 付 B 的钱）');
console.log('  收款方显示「李某」，实际是替恒信实业付的 9,500');
const s2 = FB.flowBatch([{ dir: 'in', date: M + '-21', amount: 9500, party: '李某', account: 'G银行', targets: rc2, cross: true, rate: 0, note: '李某代恒信实业付' }], { fund: true, dedupe: false });
ok('入账 1 笔', s2.ok, 1);
ok('恒信实业欠款清零', openOf('receivable', '恒信实业'), 0);
ok('钱记在李某名下', (FB.records('collect') || []).filter(r => r.party === '李某').length, 1);

/* ③ 客户同时是供应商：应收 22,600、应付 8,600，两边互抵 8,600 */
head('③ 客户与供应商互抵（相抵）');
console.log('  城市服务既欠我们货款、我们又欠他加工费 —— 不用互相打钱，直接对冲');
const c3 = FB.contraSettle('城市服务', 8600, M);
ok('互抵成功', c3.ok ? 1 : 0, 1);
ok('应收减 8,600', openOf('receivable', '城市服务'), 22600 - 8600);
ok('应付减 8,600', openOf('payable', '城市服务'), 0);

/* ④ 抹零：零散客户 3,180，实收 3,150，差 30 落营业外支出 */
const rc4 = (FB.records('receivable') || []).filter(r => r.party === '零散客户').map(r => r.id)[0];
head('④ 抹零（3,180 收 3,150，差 30）');
const s4 = FB.flowBatch([{ dir: 'in', date: M + '-22', amount: 3150, party: '零散客户', account: '微信', targets: [rc4], diff: true, rate: 0 }], { fund: true, dedupe: false });
const df4 = FB.diffSplit(M);
ok('入账 1 笔', s4.ok, 1);
ok('这张单冲平（剩 0）', openOf('receivable', '零散客户') <= 0.005 ? 0 : openOf('receivable', '零散客户'), 0);
ok('差额进营业外支出 30', df4.expense, 30);

/* ⑤ 含税 / 不含税 + 税率自定义：客户打来的钱是「价税合计」，
   13% 与小规模 3% 拆出来的收入不一样 —— 这件事在钱的这一层就要定 */
head('⑤ 含税与不含税：同样收到 11,300，13% 与 3% 拆出来差 1,000');
const s5 = FB.flowBatch([
  { dir: 'in', date: M + '-23', amount: 11300, party: '新客户甲', account: 'G银行', rate: 13, note: '货款（含税13%）' },
  { dir: 'in', date: M + '-24', amount: 10300, party: '新客户乙', account: '微信', rate: 3, note: '零售（含税3%）' }
], { fund: true, dedupe: false });
const c5 = FB.records('collect') || [];
const r13 = c5.filter(r => r.party === '新客户甲')[0] || {};
const r3 = c5.filter(r => r.party === '新客户乙')[0] || {};
ok('两笔都入账', s5.ok, 2);
ok('13% 那笔：不含税收入 10,000', r13.netAmt, 10000);
ok('13% 那笔：税额 1,300', r13.taxAmt, 1300);
ok('3% 那笔：不含税收入 10,000', r3.netAmt, 10000);
ok('3% 那笔：税额 300', r3.taxAmt, 300);

/* ⑥ 账户三档：G 银行「大部分有票」→ 不替人下结论；微信/现金 → 不开票 */
head('⑥ G 银行大多有票，N 银行 + 微信当现金');
const s6 = FB.flowBatch([
  { dir: 'in', date: M + '-25', amount: 500, party: '散客A', account: 'G银行' },
  { dir: 'in', date: M + '-25', amount: 300, party: '散客B', account: '微信' },
  { dir: 'out', date: M + '-25', amount: 200, party: '五金店', account: 'N银行' }
], { fund: true, dedupe: false });
const byParty6 = {};
(FB.records('collect') || []).concat(FB.records('payable') || []).forEach(r => { byParty6[r.party] = r; });
ok('三笔都入账', s6.ok, 3);
console.log('  · G银行 那笔开票情况 = ' + (byParty6['散客A'].noBill || '（留空，等人标）'));
console.log('  · 微信  那笔开票情况 = ' + byParty6['散客B'].noBill);
console.log('  · N银行 那笔开票情况 = ' + byParty6['五金店'].noBill);
ok('微信 → 不开票', /不开票/.test(byParty6['散客B'].noBill) ? 1 : 0, 1);
ok('N银行 → 不开票', /不开票/.test(byParty6['五金店'].noBill) ? 1 : 0, 1);
ok('G银行 → 留空不猜', byParty6['散客A'].noBill ? 1 : 0, 0);

/* 收尾：三档汇总 / 一页纸 / 勾稽 */
const ab = FB.accountBalanceByKind(M);
head('【账户三档】');
console.log('  有票（票据齐全）  进 ' + m2(ab.bill.inAmt) + ' / 出 ' + m2(ab.bill.outAmt));
console.log('  大部分有票（G银行）进 ' + m2(ab.mixed.inAmt) + ' / 出 ' + m2(ab.mixed.outAmt));
console.log('  现金零钱箱        进 ' + m2(ab.cash.inAmt) + ' / 出 ' + m2(ab.cash.outAmt) + '（N银行 + 微信）');

const bs = FB.bossSheet(M);
head('【真实经营一页纸】' + bs.label);
console.log('  本月真实净利      ' + m2(bs.profit));
console.log('  本月现金净流      ' + m2(bs.cashNet));
console.log('  现有现金          ' + m2(bs.cashBal));
console.log('  应收未收 / 应付未付 ' + m2(bs.recv) + ' / ' + m2(bs.pay));
console.log('  无票占比          ' + bs.noBill.noRatio + '%');

const rc = FB.reconcile(M);
head('【勾稽】' + rc.total + ' 项，未通过 ' + rc.failed + ' 项');
(rc.items || []).filter(x => x.kind === 'fail' && !x.ok).slice(0, 8).forEach(x => console.log('  ✗ ' + x.name + '：' + (x.note || '')));
ok('勾稽无硬伤', rc.failed, 0);

console.log('\n' + (bad ? '✗ 有 ' + bad + ' 项不对，别照抄' : '✓ 六个场景全部对上，小会计可以照这个节奏做'));
process.exitCode = bad ? 1 : 0;
