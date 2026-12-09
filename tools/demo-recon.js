#!/usr/bin/env node
/* 模拟真实杂乱收付：A 付 B 的货款、一笔分冲多单、抹零、互抵、含税/免税混着。
 * 跑一遍，把「入账前 / 入账后」摆出来，小会计照着这个节奏做就行。
 * 用法：node tools/demo-recon.js */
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
const w = (s, n) => { s = String(s); let pad = n - [...s].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 2 : 1), 0); return s + ' '.repeat(Math.max(0, pad)); };
const m2 = v => (+v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const line = (a, b, c, d, e) => '  ' + w(a, 18) + w(b, 12) + w(c, 12) + w(d, 12) + w(e, 12);

function dump(title) {
  console.log('\n' + '─'.repeat(78));
  console.log(title);
  console.log('─'.repeat(78));
  console.log(line('往来单位', '应收未收', '应付未付', '净头寸', '备注'));
  const rc = {}, py = {};
  (FB.records('receivable') || []).forEach(r => { if ((+r.openAmt || 0) > 0.005 && r.status !== '已作废') rc[r.party] = (rc[r.party] || 0) + (+r.openAmt || 0); });
  (FB.records('payable') || []).forEach(r => { const p = r.supplier || r.party; if ((+r.openAmt || 0) > 0.005 && r.status !== '已作废') py[p] = (py[p] || 0) + (+r.openAmt || 0); });
  const names = [...new Set([...Object.keys(rc), ...Object.keys(py)])];
  names.forEach(n => {
    const a = rc[n] || 0, b = py[n] || 0;
    console.log(line(n, m2(a), m2(b), m2(a - b), a > 0 && b > 0 ? '两边都挂 → 可互抵' : ''));
  });
  console.log('  ' + '—'.repeat(34));
  console.log('  ' + w('合计', 18) + w(m2(Object.values(rc).reduce((x, y) => x + y, 0)), 12) + w(m2(Object.values(py).reduce((x, y) => x + y, 0)), 12));
}

/* ① 建账 */
FB.init();
FB.newBook('模拟账套 · 杂乱收付');
FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
FB.setAccount('G银行', 'mixed', { silent: true });   // 大部分有票：工资/税费/手续费没票
FB.setAccount('基本户', 'bill', { silent: true });    // 票据齐全的那本
FB.setAccount('N银行', 'cash', { silent: true });
FB.setAccount('微信', 'cash', { silent: true });
FB.save(true);

/* ② 期初挂账：四家客户 + 三家供应商，其中「华东商贸」两边都有 */
const RC = [
  ['华东商贸', '2026-10-05', 12000.00],
  ['华东商贸', '2026-10-18', 6800.00],
  ['恒信实业', '2026-10-08', 9500.00],
  ['恒信实业', '2026-10-22', 4300.00],
  ['城市服务', '2026-10-11', 22600.00],
  ['零散客户', '2026-10-25', 3180.00]
];
const PY = [
  ['华东商贸', '2026-10-09', 8000.00],
  ['宏远五金', '2026-10-14', 15600.00],
  ['华南包材', '2026-10-20', 7200.00]
];
RC.forEach(([p, d, a]) => FB.addRecord('receivable', { date: d, title: p + ' 货款', party: p, amount: a, status: '已完成' }, { silent: true }));
PY.forEach(([p, d, a]) => FB.addRecord('payable', { date: d, title: p + ' 采购款', party: p, amount: a, status: '已完成' }, { silent: true }));

/* v82：小工厂的常态 —— 一半生意没票。这两笔就是「收据 / 白条」那种。
   记的是业务，不是发票：无票收入照样确认，无票成本照样入账，
   汇算时再单独提示调增多少（见下面「真实经营一页纸」）。 */
FB.addRecord('income', { date: M + '-06', title: '现金销售-有票', customer: '华东商贸', amount: 12000, noBill: '开票', status: '已完成' }, { silent: true });
FB.addRecord('income', { date: M + '-07', title: '微信零售-无票', customer: '零散客户', amount: 6800, noBill: '不开票', status: '已完成' }, { silent: true });
FB.addRecord('cost', { date: M + '-08', title: '钢材-白条进货', supplier: '宏远五金', amount: 4200, noBill: '不开票', status: '已完成' }, { silent: true });

dump('【入账前】账面挂着的（这就是你打开软件看到的）');

/* ⑨ 智能认款：给一批「银行流水」让系统自己猜 */
console.log('─'.repeat(78));
console.log('【智能认款 · 只提建议不动账】把流水粘进去，先看它猜得对不对');
console.log('─'.repeat(78));
const probe = FB.smartMatch([
  { dir: 'in', date: M + '-20', party: '华东商贸', amount: 12000 },
  { dir: 'in', date: M + '-21', party: '恒信实业', amount: 9258 },
  { dir: 'in', date: M + '-22', party: '陌生客户', amount: 3180 },
  { dir: 'out', date: M + '-23', party: '宏远五金', amount: 15600 }
], M);
probe.forEach(x => {
  const tag = x.conf >= 85 ? '可以采纳' : (x.conf > 0 ? '要你看一眼' : '找不到单据');
  console.log('  ' + w((x.dir === 'in' ? '收' : '付'), 3) + w(m2(x.amount), 10) + w(x.party, 12) +
    w(x.conf + ' 分', 7) + w(tag, 12) + x.why);
});
console.log('  （分数：100 同户一分不差 / 92 两三张合计正好 / 85 差额像抹零 / 40 金额对得上别家）');

/* ③ 一批「不一一对应」的实际收付——照抄到「逐笔收付」里 */
const rows = [
  { dir: 'in', date: '2026-11-03', amount: 12000, party: '恒信实业', targets: ['__A__'], account: 'G银行', rate: '13%', note: '恒信付的，其实是华东第一笔货款' },
  { dir: 'in', date: '2026-11-06', amount: 9000, party: '恒信实业', account: 'N银行', rate: '免税', note: '微信收的，抵 9500 那笔，还差 500' },
  { dir: 'in', date: '2026-11-07', amount: 4300, party: '恒信实业', account: 'G银行', rate: '13%', diff: true, note: '把 4300 那笔也结清，剩下的 500 抹掉' },
  { dir: 'in', date: '2026-11-08', amount: 22600, party: '城市服务', account: 'G银行', rate: '6%', note: '全额' },
  { dir: 'in', date: '2026-11-10', amount: 3180, party: '零散客户', account: '微信', note: '不开票，现金收' },
  { dir: 'out', date: '2026-11-12', amount: 15600, party: '宏远五金', account: 'G银行', rate: '13%', note: '全额' },
  { dir: 'out', date: '2026-11-15', amount: 7200, party: '华南包材', account: 'G银行', rate: '13%', note: '全额' }
];
// 把「__A__」换成华东商贸第一笔的单据号，模拟「指单」
const eastId = (FB.records('receivable') || []).filter(r => r.party === '华东商贸')[0].id;
rows[0].targets = [eastId];

console.log('\n' + '─'.repeat(78));
console.log('【这笔账怎么录】一行一笔钱，不要求对应到单上');
console.log('─'.repeat(78));
console.log('  ' + w('方向', 6) + w('日期', 12) + w('金额', 12) + w('往来单位', 14) + w('账户', 10) + '税率 / 说明');
rows.forEach(r => console.log('  ' + w(r.dir === 'in' ? '收' : '付', 6) + w(r.date, 12) + w(m2(r.amount), 12) +
  w(r.party, 14) + w(r.account, 10) + (r.rate || '不拆') + ' · ' + r.note));

const res = FB.flowBatch(rows, { dedupe: false, fund: true });
console.log('\n  入账 ' + res.ok + ' 笔，冲销 ' + res.settledN + ' 张单共 ' + m2(res.settledAmt) + '，另记资金流水 ' + res.funds + ' 笔');

/* ④ 互抵：华东商贸两边都挂着 */
const cands = FB.contraCandidates(M);
if (cands.length) {
  console.log('\n' + '─'.repeat(78));
  console.log('【互抵】两边都挂着的户 —— 钱一分不动，两边一起减');
  console.log('─'.repeat(78));
  console.log('  ' + w('往来单位', 18) + w('应收', 12) + w('应付', 12) + w('可抵', 12) + '抵后差额');
  cands.forEach(c => console.log('  ' + w(c.party, 18) + w(m2(c.rc), 12) + w(m2(c.py), 12) + w(m2(c.cap), 12) + m2(c.gap)));
  const ct = FB.contraSettle(cands[0].party, Infinity, M);
  console.log('\n  抵掉 ' + m2(ct.amount) + '（' + cands[0].party + '），应收剩 ' + m2(FB.balanceOf('receivable', M, cands[0].party)) +
    '，应付剩 ' + m2(FB.balanceOf('payable', M, cands[0].party)));
}

dump('【入账后】账面（该清的清了，该留的留着）');

/* ⑤ 抹零差额去了哪 */
const dsp = FB.diffSplit(M);
console.log('\n' + '─'.repeat(78));
console.log('【抹零 / 取整去哪了】自动进营业外收支，不进收入也不硬塞成应收');
console.log('─'.repeat(78));
console.log('  营业外支出（我方少收）：' + m2(dsp.expense));
console.log('  营业外收入（我方少付）：' + m2(dsp.income));
FB.diffBook('receivable', M).concat(FB.diffBook('payable', M)).forEach(x => {
  console.log('   · ' + w(x.date, 12) + w(x.party, 14) + w(m2(x.amount), 10) + w(x.dir === 'out' ? '少收/少付' : '', 10) + (x.reason || ''));
});

/* ⑥ 税率留痕 */
console.log('\n' + '─'.repeat(78));
console.log('【含税 / 免税 留痕】每笔收付款各自带税率，不搞一刀切');
console.log('─'.repeat(78));
(FB.records('collect') || []).forEach(r => {
  if (!r.taxRate && !r.taxKind) return;
  console.log('  ' + w('收款 ' + r.party, 18) + w(m2(r.amount), 10) + w(r.taxKind === 'exempt' ? '免税' : (r.taxRate + '%'), 8) +
    '净额 ' + w(m2(r.netAmt), 10) + '税额 ' + m2(r.taxAmt));
});

/* ⑦ 账户两条线 */
const ab = FB.accountBalanceByKind(M);
console.log('\n' + '─'.repeat(78));
console.log('【账户三档：有票 / 大部分有票 / 现金】');
console.log('─'.repeat(78));
console.log('  有票（票据齐全）  进：' + w(m2(ab.bill.inAmt), 12) + '出：' + w(m2(ab.bill.outAmt), 12) + '净：' + m2(ab.bill.net));
console.log('  大部分有票（银行）进：' + w(m2(ab.mixed.inAmt), 12) + '出：' + w(m2(ab.mixed.outAmt), 12) + '净：' + m2(ab.mixed.net));
console.log('  现金零钱箱        进：' + w(m2(ab.cash.inAmt), 12) + '出：' + w(m2(ab.cash.outAmt), 12) + '净：' + m2(ab.cash.net));
console.log('  账户档案：' + FB.accountList().map(a => a.name + '=' + (a.kind === 'cash' ? '现金' : (a.kind === 'mixed' ? '大部分有票' : '有票'))).join(' · '));
console.log('  常用税率档位：' + FB.rateOptions().join(' '));

/* ⑦b v82 真实经营一页纸：没票照样看清楚赚没赚 */
const bs = FB.bossSheet(M);
const nb2 = bs.noBill, abo = bs.addBack;
console.log('\n' + '─'.repeat(78));
console.log('【真实经营一页纸】' + bs.label);
console.log('─'.repeat(78));
console.log('  本月真实净利      ' + m2(bs.profit) + '（利润总额 ' + m2(bs.profitTotal) + '，已含无票成本）');
console.log('  本月现金净流      ' + m2(bs.cashNet) + '（收 ' + m2(bs.cashIn) + ' / 付 ' + m2(bs.cashOut) + '）');
console.log('  现有现金          ' + m2(bs.cashBal) + '（银行 ' + m2(bs.billNet + bs.mixedNet) + ' · 现金 ' + m2(bs.cashNetCash) + '）');
console.log('  应收未收 / 应付未付 ' + m2(bs.recv) + ' / ' + m2(bs.pay));
console.log('  无票占比          ' + nb2.noRatio + '%（收入无票 ' + m2(nb2.revNoBill) + '，成本无票 ' + m2(nb2.costNoBill) + '）');
console.log('  本年无票成本累计  ' + m2(abo.costNoBill) + ' → 汇算调增后所得税影响 ' + m2(abo.citImpact) + '（按 ' + (abo.citRate * 100) + '%）');

/* ⑧ 勾稽 */
const rc = FB.reconcile(M);
console.log('\n' + '─'.repeat(78));
console.log('【勾稽】' + rc.total + ' 项，未通过 ' + rc.failed + ' 项' + (rc.failed ? '（下面这些要去处理）' : ' ✓ 账面自洽'));
console.log('─'.repeat(78));
/* 只列「fail」类未通过项 —— warn 是提示（比如演示账套没填期初注册资本，
   权益推导自然对不上），identity 是恒真展示项，都不算账面出错。 */
(rc.items || []).filter(x => x.kind === 'fail' && !x.ok).slice(0, 10)
  .forEach(x => console.log('  ✗ ' + x.name + '：' + (x.note || '')));
const wn = (rc.items || []).filter(x => x.kind === 'warn' && !x.ok);
if (wn.length) console.log('  （另有 ' + wn.length + ' 条提示项，多为演示账套期初未填，不影响业务勾稽）');
console.log('');
console.log('');
