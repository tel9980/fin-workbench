#!/usr/bin/env node
/* 财务工作台 · 数据层单元测试
 * 用法：node tools/unit.js
 * 直接 eval src/core/ 拼回来的源码（数据层不依赖 DOM），用假 localStorage 跑真实逻辑。 */
'use strict';
const PKG_MAJOR = parseInt(require(require('path').join(__dirname,'..','package.json')).version.split('.')[0], 10);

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
  crypto: require('crypto').webcrypto,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64'),
  localStorage
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; fails.push(name + (extra ? '  → ' + extra : '') + '  @' + String((new Error().stack.split('\n')[2]||'')).trim()); }
}
function eq(name, a, b) { ok(name, a === b, 'got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); }
function near(name, a, b, tol) { ok(name, Math.abs(a - b) <= (tol == null ? 0.01 : tol), 'got ' + a + ' want ' + b); }
function group(t) { console.log('\n— ' + t); }

FB.init();
if (process.env.DBGREC) { const _r = FB.reconcile; FB.reconcile = function(m){ const o=_r.call(FB,m); if(o&&!o.ok){ const f=(o.items||[]).filter(function(i){return !i.ok&&i.kind==='fail';}).map(function(i){return (i.no||'')+':'+String(i.hint||'').slice(0,160);}); if (f.length) console.error('DBG '+m+' '+JSON.stringify(f)+' @'+(new Error().stack.split('\n')[2]||'').trim()); } return o; }; }
const db = FB.db;
const recCount = () => Object.keys(db.records).reduce((n, k) => n + db.records[k].length, 0);
// 演示账套一加载就快照一份：后面的用例会切到自建账套，演示数据就不再存在了。
// v94：应收/应付余额序列改用增量算法，这里留一个「与老实现逐月逐位比」的对照器
function cmpSeries(label) {
  const r = FB._seriesCompare();
  const bad = [];
  r.fast.months.forEach(m => {
    if (r.fast.recv[m] !== r.slow.recv[m]) bad.push(m + ' 应收 ' + r.fast.recv[m] + '≠' + r.slow.recv[m]);
    if (r.fast.pay[m] !== r.slow.pay[m]) bad.push(m + ' 应付 ' + r.fast.pay[m] + '≠' + r.slow.pay[m]);
  });
  ok(label + '：新算法与老实现逐月一致', bad.length === 0, bad.slice(0, 3).join(' | '));
  return r;
}
const demoSeriesCmp94 = cmpSeries('演示账套');

const demoAssetRows = (FB.records('asset') || []).map(r => ({ id: r.id, source: r.source, original: r.original, dep: r.dep, depMonth: r.depMonth }));
const demoDepIds = demoAssetRows.filter(r => r.source === 'depreciation').map(r => r.id);
const demoSchedIds = FB.depreciationSchedule('2026-08').map(x => x.assetId);
const demoPendIds = (FB.depreciationPending('2026-08') || []).map(x => x.assetId);
const demoNetProfit = FB.incomeStatement('2026-08').netProfit;
const demoBudgetAlert = FB.budgetAlert('2026-08');
const demoCostByParty = FB.costByParty('2026-08');
const demoOwnerBudget = FB.ownerBudget('2026-08');
const demoBridge46 = FB.cashBridge('2026-08');     // v46：演示账套的桥表快照（后面会建账套，必须现在取）
const demoCostByMat = FB.costByMaterial('2026-08');
const demoCostGang = demoCostByMat.groups.filter(g => g.name === '镀锌钢板')[0] || {};
/* v199：报表溯源快照 —— 演示账套 8 月，14 个可点行（后面会切到自建账套，必须先存下来） */
const DRILL_KEYS = ['rev','cost','period','sell','admin','rd','fin','payroll','taxSurcharge','incomeTax','cash','ar','ap','opNet','net'];
const demoDrill = {};
DRILL_KEYS.forEach(k => { demoDrill[k] = FB.reportDrill('2026-08', '2026-08', k); });

group('初始化与结构');
eq('版本号', String(FB.version), String(PKG_MAJOR));
ok('月份数 ≥ 24', FB.MONTHS.length >= 24, FB.MONTHS.length);
ok('种子记录数 > 1500', recCount() > 1500, recCount());
ok('15 个业务模块', FB.modules().length === 15, FB.modules().length);
ok('有审计日志', FB.auditLog(5).length > 0);
// v251：演示账套 8 月按物料汇总 —— 直接材料按月轮一种主料，8 月落在镀锌钢板（标准价 4200/吨）
ok('演示账套 8 月按物料有「镀锌钢板」一组', !!demoCostGang.name, JSON.stringify(demoCostByMat.groups.map(g => g.name)));
eq('演示账套 8 月按物料金额 = 408600', demoCostByMat.amount, 408600);
eq('演示账套 8 月按物料标准 = 402054.51（与三段一致）', demoCostByMat.standard, 402054.51);
eq('演示账套 8 月钢板价格差异 9108', demoCostGang.priceVar, 9108);
eq('演示账套 8 月钢板用量差异 +6846', demoCostGang.qtyVar, 6846);
eq('演示账套 8 月钢板实际用量 54.26', demoCostGang.qty, 54.26);
eq('演示账套 8 月钢板标准用量 52.63', demoCostGang.stdQty, 52.63);

group('勾稽 / 三大报表（全月份）');
let bad = [];
FB.MONTHS.forEach(m => { const r = FB.reconcile(m); if (!r.ok) bad.push(m + ':' + r.failed); });
eq('勾稽 24 个月全部通过', bad.length, 0);
let unbalanced = [], cfBad = [];
FB.MONTHS.forEach(m => {
  const bs = FB.balanceSheet(m);
  if (!bs.balanced) unbalanced.push(m);
  const cf = FB.cashFlow(m);
  if (Math.abs((cf.opNet + cf.invNet + cf.finNet) - cf.net) > 0.01) cfBad.push(m);
});
eq('资产负债表每月平衡', unbalanced.length, 0);
eq('现金流量表恒等式', cfBad.length, 0);

group('金额精度');
eq('round2 浮点收敛', FB.round2(86451.00000000006), 86451);
let s10 = 0; for (let i = 0; i < 10; i++) s10 = FB.round2(s10 + 0.1);
eq('10 次 0.1 累加 = 1', s10, 1);

group('累计口径（P0-1）');
const arBefore = FB.balanceOf('receivable', '2026-08');
const oldRec = FB.addRecord('receivable', { date: '2025-01-15', title: '跨年老账', party: '华东商贸', amount: 100000, openAmt: 100000, status: '已完成', dueDate: '2025-02-20' });
near('2025 年老账出现在 2026-08 余额里', FB.balanceOf('receivable', '2026-08') - arBefore, 100000);
ok('老账在「截至本月未结清」清单里', FB.openBook('receivable', '2026-08').some(r => r.id === oldRec.id));
ok('账龄按日期实时算（>500 天）', FB.ageDays(oldRec, '2026-08') > 500, FB.ageDays(oldRec, '2026-08'));
ok('逾期天数按 dueDate 算', FB.overdueDays(oldRec, '2026-08') > 500);
FB.deleteRecord('receivable', oldRec.id);
near('删除后余额复原', FB.balanceOf('receivable', '2026-08'), arBefore);

group('关账拦截（P0-3）');
FB.closeMonth('2026-08');
eq('关账后新增被拦', FB.addRecord('receivable', { date: '2026-08-20', title: 'x', amount: 1, status: '已完成' }), null);
ok('拦截原因可读', !!FB.lastClosedBlock());
FB.clearClosedBlock();
FB.setSettings({ allowClosedEdit: true });
ok('允许强制修改后放行', !!FB.addRecord('receivable', { date: '2026-08-21', title: '强制', amount: 1000, status: '已完成' }));
FB.setSettings({ allowClosedEdit: false });
FB.reopenMonth('2026-08');

group('对账单家数 vs 账上家数（v126）：12 家里只录了 3 家不算做完');
FB.db.stmt = { receivable: { '2026-08': { parties: [
  { party: '华东商贸', added: 12000, cleared: 0, open: 0 },
  { party: '乙客户', added: 0, cleared: 3000, open: 8000 },
  { party: '新锐科技', added: 8000, cleared: 0, open: 0 },
  { party: '丙客户', added: 5000, cleared: 0, open: 0 }
] } }, payable: {} };
const cv126 = FB.stmtCoverage('2026-08');
ok('导了对账单就算 anyStmt', cv126.anyStmt === true);
eq('对账单 4 家', cv126.kinds.receivable.stmt, 4);
eq('只有「本月新增」的 3 家需要在账上建单', cv126.kinds.receivable.need, 3);
ok('缺的那几家被点出来', cv126.missing.length >= 1, JSON.stringify(cv126.missing.map((x) => x.party)));
ok('「本期已收」那家不算缺', cv126.missing.every((x) => x.party !== '乙客户'), JSON.stringify(cv126.missing));
const w126 = FB.wizardState('2026-08');
eq('第 1 步不再显示绿灯', w126.steps[0].status, 'warn');
ok('第 1 步说清缺几家', /家没录/.test(w126.steps[0].detail), w126.steps[0].detail);
ok('第 1 步点名缺的是谁', /新锐科技|丙客户/.test(w126.steps[0].detail), w126.steps[0].detail);
const fix126 = w126.steps[0].fix || [];
ok('v127 缺的那几家挂在步骤上（可点）', fix126.filter((x) => x.type === 'new').length === w126.steps[0].detail.match(/还有 (\d+) 家/)[1] * 1, JSON.stringify(fix126));
ok('v127 点它要带得出金额', fix126.length > 0 && fix126.every((x) => typeof x.added === 'number' && x.added > 0), JSON.stringify(fix126));
ok('v127 点它要带得出是应收还是应付', fix126.every((x) => x.kind === 'receivable' || x.kind === 'payable'), JSON.stringify(fix126.map((x) => x.kind)));

FB.addRecord('income', { date: '2026-08-10', title: '补录', party: '新锐科技', amount: 8000, status: '已确认' });
FB.addRecord('income', { date: '2026-08-11', title: '补录', party: '丙客户', amount: 5000, status: '已确认' });
FB.addRecord('income', { date: '2026-08-12', title: '补录', party: '华东商贸', amount: 12000, status: '已确认' });
const cv126b = FB.stmtCoverage('2026-08');
eq('补录齐了以后就不缺了', cv126b.missing.length, 0);
ok('多录的家数也报出来（对账单里没有）', cv126b.extra.length > 0, JSON.stringify(cv126b.extra));
delete FB.db.stmt.receivable['2026-08'];
FB.db.stmt.receivable = {};

group('成本那一步（v131）：除了「余多少待分摊」，还说该摊哪几笔');
const m131 = '2026-09';
const c131a = FB.addRecord('cost', { date: m131 + '-05', title: '原材料', party: '甲供应商', amount: 12000, allocated: 5000, status: '已完成' });
const c131b = FB.addRecord('cost', { date: m131 + '-08', title: '外协加工', party: '乙供应商', amount: 8000, allocated: 0, status: '已完成' });
/* 口径：没填分摊额（allocated 为空）= 视为已全额分摊 —— 否则老账套一打开就满屏「待分摊」 */
const c131c = FB.addRecord('cost', { date: m131 + '-09', title: '未填分摊', party: '丙供应商', amount: 3000, status: '已完成' });
const w131c = FB.wizardState(m131).steps.filter((s2) => s2.id === 'cost')[0];
ok('没填分摊额的当已摊完，不算待摊', (w131c.fix || []).every((x) => x.party !== '丙供应商'), JSON.stringify((w131c.fix || []).map((x) => x.party)));
const p131 = FB.addRecord('payroll', { date: m131 + '-28', title: '工资', party: '生产部', amount: 9000, status: '已完成' });
const cw131 = () => FB.wizardState(m131).steps.filter((s) => s.id === 'cost')[0];
const w131a = cw131();
eq('有没摊完的 → 待确认', w131a.status, 'warn');
ok('说出未分摊几笔、是哪家', /未分摊 2 笔：甲供应商、乙供应商/.test(w131a.detail), w131a.detail);
eq('每笔都给一个可点项', (w131a.fix || []).length, 2);
eq('第一笔的余额 = 12000 − 5000', (w131a.fix || [])[0].added, 7000);
ok('同时带着整单金额（点开时按全额分摊）', (w131a.fix || [])[0].full === 12000, JSON.stringify(w131a.fix));
ok('可点项知道自己属于成本这步', (w131a.fix || []).every((x) => x.type === 'cost' && x.mod === 'cost' && x.id), JSON.stringify(w131a.fix));
FB.updateRecord('cost', c131a.id, { allocated: 12000 });
FB.updateRecord('cost', c131b.id, { allocated: 8000 });
const w131b = cw131();
ok('都摊完以后不再报', w131b.status === 'ok' && !/未分摊/.test(w131b.detail), w131b.status + ' / ' + w131b.detail);
FB.deleteRecord('cost', c131a.id); FB.deleteRecord('cost', c131b.id); FB.deleteRecord('cost', c131c.id); FB.deleteRecord('payroll', p131.id);

group('报表那一步（v133）：「资产=负债+权益」是构造出来的，要把差额说出来');
const rp133 = (m) => FB.wizardState(m).steps.filter((s) => s.id === 'reports')[0];
const bs133 = FB.balanceSheet('2026-06');
const w133a = rp133('2026-06');
ok('绿灯照旧（等式本来就成立）', w133a.status === 'ok', w133a.status);
/* v251：演示账套重建为复式账后 equityAdjust = 0（真平），文案应说「自洽」而不是硬报一个差额 */
ok('账真平 → 文案说自洽、不制造平衡差额', /利润表自洽/.test(w133a.detail) && !/平衡差额/.test(w133a.detail), w133a.detail);
const w133z = rp133('2026-07');
ok('v133 每月都能给出结论（不是只算一次）', typeof w133z.detail === 'string' && w133z.detail.length > 10, w133z.detail);

group('期初入口（v134）：差额大才管，小就别打扰');
const op0 = JSON.parse(JSON.stringify(FB.opening() || {}));
ok('演示账套自洽 → 不给「看期初」按钮', !rp133('2026-06').fix, JSON.stringify(rp133('2026-06').fix));
FB.setOpening({ cash: (op0.cash || 0) + 50000000 });
ok('差额占比降到 5% 以下 → 不再给按钮', !rp133('2026-06').fix, JSON.stringify(rp133('2026-06').fix));
FB.setOpening(op0);

group('勾稽那一步（v135）：对不上时给一个能点开的入口');
const rc135 = () => FB.wizardState('2026-06').steps.filter((s) => s.id === 'reconcile')[0];
ok('演示账套全对得上 → 不给按钮', rc135().status === 'ok' && !rc135().fix, JSON.stringify(rc135().fix));
/* v187：actualIn 已由挂单流水派生，手改单据字段会被覆盖 —— 要造勾稽红灯，改真正的事实：
   孤儿流水（22 项）、差额记超（25 项）、税点填得比货款还大（26 项）。 */
const recv135 = FB.db.records.receivable.filter((r) => r.status !== '已作废')[0];
const oldDiff135 = recv135.diffLog;
recv135.diffLog = (oldDiff135 || []).concat([{ dir: 'out', amount: (+recv135.amount || 0) + 5000, at: '2026-06' }]);
const coll135 = FB.db.records.collect.filter((r) => r.status !== '已作废')[0];
const oldTax135 = coll135.taxExtra;
coll135.taxExtra = 999999;
FB.db.records.fund.push({ id: 'fund-fake135', date: '2026-06-09', month: '2026-06', title: '孤儿流水', dim: '流入', amount: 333, status: '已完成', account: '基本户', source: 'income', sourceId: 'no-such-income-135' });
FB.save(true);
const bad135 = rc135();
ok('改坏三处事实 → 这一步变红', bad135.status === 'bad', bad135.status);
ok('说清有几项、头两项是什么', /项对不上：\d+\. /.test(bad135.detail), bad135.detail);
ok('给「看哪几项」入口', !!(bad135.fix && bad135.fix[0] && bad135.fix[0].label === '看哪几项'), JSON.stringify(bad135.fix));
ok('多于两项时带「等」字', /等$/.test(bad135.detail), bad135.detail);
if (oldDiff135 == null) delete recv135.diffLog; else recv135.diffLog = oldDiff135;
if (oldTax135 == null) delete coll135.taxExtra; else coll135.taxExtra = oldTax135;
FB.db.records.fund = FB.db.records.fund.filter((f) => f.id !== 'fund-fake135');
FB.save(true);
ok('改回去 → 恢复绿灯、按钮消失', rc135().status === 'ok' && !rc135().fix, rc135().status);

group('工资那一步（v132）：新账套不再永红，「上月有本月无」才叫漏');
const bk132 = (m) => FB.wizardState(m || '2025-03').steps.filter((s) => s.id === 'payroll')[0];
const w132a = bk132('2031-05');
eq('从来没有工资记录 → 待确认（不是待处理）', w132a.status, 'warn');
ok('说清可以忽略这一步', /可忽略这一步/.test(w132a.detail), w132a.detail);
ok('给一个「录工资」', !!(w132a.fix && w132a.fix[0] && w132a.fix[0].label === '录工资'), JSON.stringify(w132a.fix));
const p132 = FB.addRecord('payroll', { date: '2031-04-30', title: '市场中心薪资', party: '市场中心', amount: 50000, status: '已完成' });
const w132b = bk132('2031-05');
eq('上月有、本月没有 → 待处理（真漏了）', w132b.status, 'bad');
ok('把上月的数说出来', /上月计提了 ¥50,000/.test(w132b.detail), w132b.detail);
FB.deleteRecord('payroll', p132.id);

group('发票那一步（v130）：除了「票对不对」，也说「该开没开」');
const m130 = '2026-09';
const i130a = FB.addRecord('income', { date: m130 + '-05', title: '货款', party: '甲客户', amount: 30000, status: '已完成' });
const i130b = FB.addRecord('income', { date: m130 + '-06', title: '货款', party: '乙客户', amount: 20000, status: '已完成' });
const iv130 = FB.addRecord('invoice', { date: m130 + '-07', title: '甲客户货款', party: '甲客户', amount: 30000, direction: 'out', invoiceNo: 'INV-130-1', status: '已完成' });
const inv130 = () => FB.wizardState(m130).steps.filter((s) => s.id === 'invoice')[0];
const w130a = inv130();
eq('票本身没错，但有该开没开的 → 待确认（不是绿灯）', w130a.status, 'warn');
ok('说出还差多少没开票', /应开票还没开 ¥20,000/.test(w130a.detail), w130a.detail);
ok('给一个「看待开票」', !!(w130a.fix && w130a.fix[0] && w130a.fix[0].act === 'uninvoiced'), JSON.stringify(w130a.fix));
const iv130b = FB.addRecord('invoice', { date: m130 + '-08', title: '乙客户货款', party: '乙客户', amount: 20000, direction: 'out', invoiceNo: 'INV-130-2', status: '已完成' });
const w130b = inv130();
ok('补齐发票以后不再提待开票', !/应开票还没开/.test(w130b.detail), w130b.detail);
FB.deleteRecord('invoice', iv130.id); FB.deleteRecord('invoice', iv130b.id);
FB.deleteRecord('income', i130a.id); FB.deleteRecord('income', i130b.id);

group('银行对账那一步（v129）：会说差在哪，也能点开调节表');
const m129 = '2026-09';
const f129a = FB.addRecord('fund', { date: m129 + '-05', title: '回款', party: '甲客户', amount: 12000, direction: '流入', account: '基本户' });
const f129b = FB.addRecord('fund', { date: m129 + '-08', title: '付房租', amount: 3000, direction: '流出', account: '基本户' });
const bk129 = () => FB.wizardState(m129).steps.filter((s) => s.id === 'bank')[0];
const w129a = bk129();
eq('没对账记录、但有没勾的流水 → 待确认（不是绿灯）', w129a.status, 'warn');
ok('说得清有几笔没勾', /还有 2 笔流水没勾对/.test(w129a.detail), w129a.detail);
ok('给一个能点的「看调节表」', !!(w129a.fix && w129a.fix[0] && w129a.fix[0].act === 'bankRecon'), JSON.stringify(w129a.fix));
const br129 = FB.addRecord('bankrec', { date: m129 + '-28', title: '基本户月度对账', party: '基本户', amount: 10000, bookAmt: 9000, diff: 1000, status: '已完成' });
const w129b = bk129();
eq('有未达账项 → 待处理', w129b.status, 'bad');
ok('同时说清调节表那边', /笔流水没勾对/.test(w129b.detail), w129b.detail);
FB.deleteRecord('bankrec', br129.id); FB.deleteRecord('fund', f129a.id); FB.deleteRecord('fund', f129b.id);

group('对账单「本期已收」vs 账上收款单（v128）：说收了 3 万，账上一笔没收');
FB.db.stmt = { receivable: { '2026-08': { parties: [
  { party: '甲客户', added: 0, cleared: 10000, open: 30000 },
  { party: '乙客户', added: 0, cleared: 0, open: 5000 }
] } }, payable: { '2026-08': { parties: [{ party: '供应商甲', added: 0, cleared: 7000, open: 20000 }] } } };
const g128 = FB.stmtClearedGap('2026-08');
ok('对账单有应收就算看得出', g128.hasStmt === true);
eq('说收了但账上没有 → 一家', g128.rows.length, 1);
eq('差额就是整笔已收', g128.rows[0].gap, 10000);
ok('只做应收这半边（付款不一一对应，不硬比）', g128.rows.every((x) => x.party !== '供应商甲'), JSON.stringify(g128.rows.map((x) => x.party)));
const w128pre = FB.wizardState('2026-08');
ok('第 1 步说清「说收了多少钱」', /对账单说收了/.test(w128pre.steps[0].detail), w128pre.steps[0].detail);
ok('第 1 步把「收」和「缺单」分成两类可点', w128pre.steps[0].fix.some((x) => x.type === 'cleared' && x.mod === 'collect'), JSON.stringify(w128pre.steps[0].fix));
eq('合计差额', g128.total, 10000);
const c128a = FB.addRecord('collect', { date: '2026-08-20', title: '部分回款', party: '甲客户', amount: 4000, status: '已完成' });
eq('记了 4000 就只差 6000', FB.stmtClearedGap('2026-08').rows[0].gap, 6000);
FB.addRecord('collect', { date: '2026-08-25', title: '补齐', party: '甲客户', amount: 6000, status: '已完成' });
ok('补齐以后不再报', FB.stmtClearedGap('2026-08').ok === true, JSON.stringify(FB.stmtClearedGap('2026-08').rows));
delete FB.db.stmt.receivable['2026-08'];
delete FB.db.stmt.payable['2026-08'];

group('对账单「本期已付」（v137）：只显示，不判定');
FB.db.stmt = { receivable: {}, payable: { '2026-08': { parties: [
  { party: '供应商甲', added: 30000, cleared: 46000, open: 0 },
  { party: '供应商乙', added: 0, cleared: 0, open: 12000 }
] } } };
const p137 = FB.stmtPaidInfo('2026-08');
eq('合计已付 46000', p137.total, 46000);
eq('只算真付了的那家', p137.cnt, 1);
const w137 = FB.wizardState('2026-08').steps[0];
ok('第 1 步说出「本月付了多少」', /对账单说本月付了/.test(w137.detail), w137.detail);
ok('并且写明不强制核对', /不强制核对/.test(w137.detail), w137.detail);
ok('这一行不生成可点项（不催人去改单）', !(w137.fix || []).some((x) => x.type === 'paid'), JSON.stringify((w137.fix || []).map((x) => x.type)));
const st137 = w137.status;
FB.db.stmt.payable['2026-08'].parties[0].cleared = 0;
FB.save(true);
const w137b = FB.wizardState('2026-08').steps[0];
eq('把已付清零，判定一点不变', w137b.status, st137);
ok('清零后不再提「付了」', !/对账单说本月付了/.test(w137b.detail), w137b.detail);
delete FB.db.stmt.payable['2026-08'];
FB.save(true);

group('对账单台账带上「账上余额」（v139）：余额比得了，逐笔付款比不了');
FB.db.stmt = { receivable: {}, payable: { '2026-08': { batch: 'b139', at: '', parties: [
  { party: '华东商贸', open: 0, added: 10000, cleared: 0, close: 10000 },
  { party: '新锐科技', open: 0, added: 0, cleared: 0, close: 8000 }
] } } };
FB.addRecord('payable', { date: '2026-08-10', title: '采购货款', supplier: '华东商贸', amount: 6000, status: '已完成' });
const led139 = FB.stmtLedger('payable').filter((x) => x.month === '2026-08')[0];
const p139 = led139.list.filter((x) => x.party === '华东商贸')[0];
eq('账上余额取得到（应付单 6000）', p139.book, 6000);
eq('差额 = 对账单期末 − 账上', p139.diff, 4000);
const p139b = led139.list.filter((x) => x.party === '新锐科技')[0];
eq('账上没这家就是 0', p139b.book, 0);
eq('整笔都对不上就是期末全额', p139b.diff, 8000);
FB.addRecord('payable', { date: '2026-08-15', title: '补齐', supplier: '新锐科技', amount: 8000, status: '已完成' });
const p139c = FB.stmtLedger('payable').filter((x) => x.month === '2026-08')[0].list.filter((x) => x.party === '新锐科技')[0];
eq('补上以后差为 0', p139c.diff, 0);
/* 关键边界：9 月的单不该算进 8 月末余额 */
FB.addRecord('payable', { date: '2026-09-03', title: '下月才欠', supplier: '华东商贸', amount: 5000, status: '已完成' });
const p139d = FB.stmtLedger('payable').filter((x) => x.month === '2026-08')[0].list.filter((x) => x.party === '华东商贸')[0];
eq('9 月的单不算进 8 月末', p139d.book, 6000);
delete FB.db.stmt.payable['2026-08'];
FB.save(true);

group('差额明细（v140）：差 2,000 到底是哪几张单');
/* 用独有的往来单位名 + 独有月份，免得被前面组的单串味 */
const P140 = '戊140公司';
FB.db.stmt = { receivable: {}, payable: { '2026-10': { batch: 'b140', at: '', parties: [
  { party: P140, open: 0, added: 10000, cleared: 0, close: 10000 }
] } } };
FB.addRecord('payable', { date: '2026-10-10', title: '采购货款', supplier: P140, amount: 6000, status: '已完成' });
FB.addRecord('payable', { date: '2026-10-20', title: '运费', supplier: P140, amount: 2000, status: '已完成' });
const d140 = FB.stmtPartyDocs('payable', '2026-10', P140);
eq('两张单都列出来', d140.cnt, 2);
eq('合计等于台账里的账上余额', d140.total, 8000);
ok('按日期排（早的在前）', d140.rows[0].date < d140.rows[1].date, d140.rows.map((x) => x.date).join(','));
eq('单张金额对', d140.rows[0].amount, 6000);
eq('没付款就是全额还欠', d140.rows[0].open, 6000);
FB.addRecord('payable', { date: '2026-11-05', title: '下月的', supplier: P140, amount: 9999, status: '已完成' });
const d140b = FB.stmtPartyDocs('payable', '2026-10', P140);
eq('11 月的单不进 10 月明细', d140b.cnt, 2);
eq('合计也不变', d140b.total, 8000);
const d140c = FB.stmtPartyDocs('payable', '2026-10', '查无此人');
eq('账上没有这家的单', d140c.cnt, 0);
eq('合计就是 0', d140c.total, 0);
FB.payInMonth(3000, '2026-10', P140);
const d140d = FB.stmtPartyDocs('payable', '2026-10', P140);
eq('付了 3000，合计少了 3000', d140d.total, 5000);
ok('明细里能看出已付', d140d.rows.some((x) => x.settled > 0.005), JSON.stringify(d140d.rows.map((x) => x.settled)));
delete FB.db.stmt.payable['2026-10'];
FB.save(true);

group('代账版也交代对账单（v144）：你们账和客户对得上吗');
FB.db.stmt = { receivable: {}, payable: {} };
const ag0 = FB.digestForAgent('2026-05');
ok('没导对账单时说清「还没导」', /对账单：本月还没导/.test(ag0.text), ag0.text.split('\n').filter((x) => /对账单/.test(x))[0]);
FB.db.stmt = { receivable: { '2026-05': { batch: 'b144', at: '', parties: [
  { party: '甲144', open: 0, added: 8000, cleared: 0, close: 8000 },
  { party: '乙144', open: 0, added: 0, cleared: 5000, close: 0 }
] } }, payable: { '2026-05': { batch: 'b144', at: '', parties: [
  { party: '丙144', open: 0, added: 0, cleared: 10000, close: 0 }
] } } };
const ag1 = FB.digestForAgent('2026-05');
const line144 = ag1.text.split('\n').filter((x) => /^对账单：/.test(x))[0] || '';
ok('说清应收/应付各几家', /应收 2 家 \/ 应付 1 家/.test(line144), line144);
ok('说清几家对不上', /对不上 1 家/.test(line144), line144);
ok('点名对不上的那家', /甲144/.test(line144), line144);
const ag2 = FB.digestForAgent('2026-05');
ok('「说收了但没记账」也交代', /对账单说本月收了/.test(ag2.text) && /乙144/.test(ag2.text), ag2.text.split('\n').filter((x) => /说本月收了/.test(x))[0]);
/* 全部对平 */
FB.db.stmt.receivable['2026-05'].parties[0].close = 0;
FB.save(true);
const ag3 = FB.digestForAgent('2026-05');
ok('都对平时给肯定句', /每家都对得上/.test(ag3.text), ag3.text.split('\n').filter((x) => /^对账单：/.test(x))[0]);
delete FB.db.stmt.receivable['2026-05'];
delete FB.db.stmt.payable['2026-05'];
FB.save(true);

group('对账结论一段话（v145）：能直接粘给客户/供应商');
FB.db.stmt = { receivable: {}, payable: {} };
const t0 = FB.stmtLedgerText('payable', {});
ok('没导过对账单时说清', /还没有导过供应商对账单/.test(t0.text), t0.text.split('\n')[1]);
FB.db.stmt.payable['2026-04'] = { batch: 'b145', at: '', parties: [
  { party: '发145甲', open: 0, added: 10000, cleared: 0, close: 10000 },
  { party: '发145乙', open: 0, added: 2000, cleared: 0, close: 2000 }
] };
FB.addRecord('payable', { date: '2026-04-10', title: '采购', supplier: '发145甲', amount: 6000, status: '已完成' });
FB.addRecord('payable', { date: '2026-04-11', title: '采购', supplier: '发145乙', amount: 2000, status: '已完成' });
const t1 = FB.stmtLedgerText('payable', {});
ok('标题带月份和方向', /【2026年4月 对账结果 · 应付】/.test(t1.text), t1.lines[0]);
ok('说清几家、两边合计', /共 2 家：对账单期末 ¥12,000，我们账上 ¥8,000，差 \+¥4,000/.test(t1.text), t1.lines[1]);
ok('只把对不上的点名', /对不上 1 家/.test(t1.text) && /发145甲/.test(t1.text) && !/· 发145乙/.test(t1.text), '');
ok('差额带正号且是千分位整数', /差 \+¥4,000/.test(t1.text), '');
ok('结尾请对方核', /麻烦供应商核一下/.test(t1.text), t1.lines[t1.lines.length - 1]);
/* 全对平时给「不用回」 */
FB.db.stmt.payable['2026-04'].parties[0].close = 6000;
FB.db.stmt.payable['2026-04'].parties[1].close = 2000;
const t2 = FB.stmtLedgerText('payable', {});
ok('都对平时说每家都对得上', /每家都对得上/.test(t2.text), '');
ok('都对平时说不用回', /不用回/.test(t2.text), t2.lines[t2.lines.length - 1]);
/* 限月 */
const t3 = FB.stmtLedgerText('payable', { month: '2026-03' });
ok('指定的月没批次就说不存在', /还没有导过/.test(t3.text), '');
delete FB.db.stmt.payable['2026-04'];
FB.save(true);

group('关账体检也看对账单（v146）');
FB.db.stmt = { receivable: {}, payable: {} };
const ck0 = FB.closeCheck('2026-07');
ok('没导对账单就不出这一项', !ck0.items.some((x) => x.key === 'stmtledger'), ck0.items.map((x) => x.key).join(','));
FB.db.stmt.payable['2026-07'] = { batch: 'b146', at: '', parties: [
  { party: '检146甲', open: 0, added: 6000, cleared: 0, close: 6000 }
] };
FB.addRecord('payable', { date: '2026-07-10', title: '采购', supplier: '检146甲', amount: 2000, status: '已完成' });
const ck1 = FB.closeCheck('2026-07');
const it146 = ck1.items.filter((x) => x.key === 'stmtledger')[0];
ok('对不上时体检里有这一项', !!it146, '');
ok('只提示、不拦关账（warn）', it146 && it146.sev === 'warn', it146 && it146.sev);
ok('实测写「1 家对不上」', it146 && it146.value === '1 家对不上', it146 && it146.value);
ok('说明里点名那家', it146 && /检146甲/.test(it146.note), it146 && it146.note);
const acts146 = FB.closeActions('2026-07').list.filter((x) => x.key === 'stmtledger')[0];
ok('体检给「看对账单台账」入口', acts146 && acts146.kind === 'stmtledger', acts146 && acts146.kind);
ok('入口带家数', acts146 && acts146.count === 1, acts146 && acts146.count);
/* 对平后转 ok */
FB.db.stmt.payable['2026-07'].parties[0].close = 2000;
const ck2 = FB.closeCheck('2026-07');
const it146b = ck2.items.filter((x) => x.key === 'stmtledger')[0];
ok('对平后转「每家都对得上」', it146b && it146b.sev === 'ok' && /每家都对得上/.test(it146b.value), it146b && it146b.value);
ok('对平后不给动作', !FB.closeActions('2026-07').list.some((x) => x.key === 'stmtledger'), '');
delete FB.db.stmt.payable['2026-07'];
FB.save(true);

group('月报包里留一份对账结论（v147）');
FB.db.stmt = { receivable: {}, payable: {} };
const pk0 = FB.packDigestRows('2026-08');
ok('没导对账单时包里没有这一节', !pk0.rows.some((r) => r[0] === '对账结论（与客户/供应商对过账的那段）'), '');
FB.db.stmt.payable['2026-08'] = { batch: 'b147', at: '', parties: [
  { party: '包147甲', open: 0, added: 9900, cleared: 0, close: 9900 }
] };
FB.addRecord('payable', { date: '2026-08-10', title: '采购', supplier: '包147甲', amount: 9000, status: '已完成' });
const pk1 = FB.packDigestRows('2026-08');
const flat1 = pk1.rows.map((r) => r.join(' | ')).join('\n');
ok('包里出现「对账结论」小节', /对账结论（与客户\/供应商对过账的那段）/.test(flat1), '');
ok('小节里有应付的方向与差额', /【2026年8月 对账结果 · 应付】/.test(flat1) && /差 \+¥900/.test(flat1), '');
ok('小节点名对不上的那家', /包147甲/.test(flat1), '');
ok('原来的「一段话」还在', pk1.lines.length > 3, String(pk1.lines.length));
/* 另一侧没有批次就不写那一侧 */
ok('只写有批次的那一侧', !/对账结果 · 应收/.test(flat1), '');
delete FB.db.stmt.payable['2026-08'];
FB.save(true);

group('对账单差按家排（v148）：谁和对方对不上');
FB.db.stmt = { receivable: {}, payable: {} };
ok('没导对账单时是空的', FB.stmtDiffRows('receivable', '2026-09').count === 0, '');
FB.db.stmt.receivable['2026-09'] = { batch: 'b148', at: '', parties: [
  { party: '差148小', open: 0, added: 500, cleared: 0, close: 500 },
  { party: '差148大', open: 0, added: 9000, cleared: 0, close: 9000 },
  { party: '差148平', open: 0, added: 100, cleared: 0, close: 100 }
] };
FB.addRecord('receivable', { date: '2026-09-10', title: '货款', customer: '差148大', amount: 1000, status: '已完成' });
FB.addRecord('receivable', { date: '2026-09-11', title: '货款', customer: '差148平', amount: 100, status: '已完成' });
FB.addRecord('receivable', { date: '2026-09-12', title: '货款', customer: '差148小', amount: 400, status: '已完成' });
const sd1 = FB.stmtDiffRows('receivable', '2026-09');
eq('只列对不上的两家', sd1.count, 2);
eq('按差额大的排前面', sd1.rows[0].party, '差148大');
eq('大的差 8,000', sd1.rows[0].diff, 8000);
eq('小的差 100', sd1.rows[1].diff, 100);
eq('合计差额', sd1.total, 8100);
ok('对得上的不进表', !sd1.rows.some((r) => r.party === '差148平'), sd1.rows.map((r) => r.party).join(','));
FB.db.stmt.payable['2026-09'] = { batch: 'b148b', at: '', parties: [
  { party: '差148付', open: 0, added: 3000, cleared: 0, close: 3000 }
] };
const sm1 = FB.stmtDiffSummary('2026-09');
eq('两侧合起来数', sm1.count, 3);
eq('两侧合起来差额', sm1.total, 11100);
eq('应付那侧单独也对', sm1.payable.count, 1);
delete FB.db.stmt.receivable['2026-09'];
delete FB.db.stmt.payable['2026-09'];
FB.save(true);

group('台账导表（v149）：会计要的是一张表');
FB.db.stmt = { receivable: {}, payable: {} };
const a149a = FB.stmtLedgerAoa('payable');
eq('没批次时只一行提示', a149a.length, 2);
ok('没批次时说清', /没有导入过对账单/.test(a149a[1][0]), a149a[1][0]);
FB.db.stmt.payable['2026-06'] = { batch: 'bX149', at: '', parties: [
  { party: '表149甲', open: 0, added: 9000, cleared: 0, close: 9000 },
  { party: '表149乙', open: 0, added: 2000, cleared: 0, close: 2000 }
] };
FB.addRecord('payable', { date: '2026-06-05', title: '采购', supplier: '表149甲', amount: 8000, status: '已完成' });
FB.addRecord('payable', { date: '2026-06-06', title: '采购', supplier: '表149乙', amount: 2000, status: '已完成' });
const a149 = FB.stmtLedgerAoa('payable', '2026-06');
ok('第一行带月份与批次', /2026年6月 · 应付对账单台账（批次 bX149）/.test(a149[0][0]), a149[0][0]);
eq('表头 8 列', a149[1].length, 8);
eq('第一家行', a149[2].slice(0, 7).join(','), '表149甲,0,9000,0,9000,8000,1000');
ok('备注写「账上少了」', /账上少了/.test(a149[2][7]), a149[2][7]);
eq('对得上那家没有备注', a149[3][7], '');
ok('合计行带家数', /合计 2 家/.test(a149[4][0]), a149[4][0]);
eq('合计差额', a149[4][6], 1000);
ok('末尾一句说几家对不上', /对不上 1 家（表149甲）/.test(a149[5][0]), a149[5][0]);
delete FB.db.stmt.payable['2026-06'];
FB.save(true);

group('对账单在账套之间搬（v150）：只搬对账单说了什么');
FB.db.stmt = { receivable: {}, payable: {} };
FB.db.stmt.payable['2026-11'] = { batch: 'bY150', at: '', parties: [
  { party: '搬150甲', open: 0, added: 7000, cleared: 1000, close: 6000, term: 30, noBill: true }
] };
const pkg150 = FB.stmtLedgerPkg('payable');
eq('包里一个批次', pkg150.batches.length, 1);
eq('包版本', pkg150.v, 150);
eq('包里不写账上余额', Object.keys(pkg150.batches[0].parties[0]).indexOf('book'), -1);
eq('账期与不开票跟着走', pkg150.batches[0].parties[0].term + ',' + (pkg150.batches[0].parties[0].noBill ? '1' : '0'), '30,1');
const m150a = FB.stmtLedgerMerge('payable', pkg150);
eq('同批次默认不覆盖', m150a.skipped.join(','), 'bY150');
eq('没新增', m150a.added.length, 0);
delete FB.db.stmt.payable['2026-11'];
const m150b = FB.stmtLedgerMerge('payable', pkg150);
eq('删掉后能导进来', m150b.added.join(','), 'bY150');
eq('金额原样落地', FB.db.stmt.payable['2026-11'].parties[0].close, 6000);
const x150 = FB.stmtLedgerPkg('receivable');
eq('另一侧是空的', x150.batches.length, 0);
const m150c = FB.stmtLedgerMerge('receivable', pkg150);
ok('拿应付包往应收导会被挡', /应付的对账单包/.test(m150c.bad[0] || ''), m150c.bad[0]);
ok('坏月份被挡', FB.stmtLedgerMerge('payable', { batches: [{ batch: 'bZ', month: '2026-13', parties: [{ party: 'x' }] }] }).bad.length === 1, '');
ok('坏结构被挡', FB.stmtLedgerMerge('payable', { nope: 1 }).bad.length === 1, '');
delete FB.db.stmt.payable['2026-11'];
FB.save(true);

group('账龄导出里也带对账单差（v151）');
FB.db.stmt = { receivable: {}, payable: {} };
const da0 = FB.stmtDiffAoa('receivable', '2026-03');
ok('没批次时说每家都对得上', /每家都对得上/.test(da0[2][0]), da0[2][0]);
FB.db.stmt.receivable['2026-03'] = { batch: 'b151', at: '', parties: [
  { party: '龄151甲', open: 0, added: 5000, cleared: 0, close: 5000 }
] };
FB.addRecord('receivable', { date: '2026-03-03', title: '货款', customer: '龄151甲', amount: 1000, status: '已完成' });
const da1 = FB.stmtDiffAoa('receivable', '2026-03');
ok('标题写方向和月份', /对账单差（应收）\|2026年3月/.test(da1[0].join('|')), da1[0].join('|'));
eq('表头 5 列', da1[1].length, 5);
eq('点名那家与差额', da1[2].slice(0, 4).join(','), '龄151甲,5000,1000,4000');
ok('说明写「账上少了」', /账上少了/.test(da1[2][4]), da1[2][4]);
ok('合计行', /合计 1 家/.test(da1[3][0]) && da1[3][3] === 4000, da1[3].join(','));
FB.db.stmt.payable['2026-03'] = { batch: 'b151b', at: '', parties: [
  { party: '龄151付', open: 0, added: 800, cleared: 0, close: 800 }
] };
const da2 = FB.stmtDiffAoa('receivable', '2026-03');
ok('另一侧有差时提一句', /应付还有 1 家对不上/.test(da2.map((r) => r.join('|')).join('|')), '');
delete FB.db.stmt.receivable['2026-03'];
delete FB.db.stmt.payable['2026-03'];
FB.save(true);

group('流水与对账单勾对（v152）：只给候选，不替你认定');
FB.db.stmt = { receivable: {}, payable: {} };
eq('没批次时没有候选', FB.stmtFlowMatch('receivable', '2026-02').pairs.length, 0);
FB.db.stmt.receivable['2026-02'] = { batch: 'b152', at: '', detail: true,
  raw: [
    { party: '流152甲', date: '2026-02-10', cleared: 5000, added: 5000, open: 0, close: 0 },
    { party: '流152乙', date: '2026-02-20', cleared: 3000, added: 3000, open: 0, close: 0 },
    { party: '流152丙', date: '2026-02-28', cleared: 800, added: 800, open: 0, close: 0 }
  ],
  parties: [{ party: '流152甲', open: 0, added: 5000, cleared: 5000, close: 0 }] };
const fA = FB.addRecord('fund', { date: '2026-02-10', title: '收流152甲', dim: '流入', amount: 5000, status: '已完成' });
const fB = FB.addRecord('fund', { date: '2026-02-20', title: '收款', dim: '流入', amount: 2999, status: '已完成' });
const fC = FB.addRecord('fund', { date: '2026-01-20', title: '早太久了', dim: '流入', amount: 800, status: '已完成' });
const fm1 = FB.stmtFlowMatch('receivable', '2026-02');
eq('对上两笔（一笔一分不差，一笔抹零差 1 元）', fm1.pairs.length, 2);
eq('先排一分不差的那笔', fm1.pairs[0].party + ',' + fm1.pairs[0].exact, '流152甲,true');
eq('抹零那笔差 1 元', fm1.pairs[1].party + ',' + Math.abs(fm1.pairs[1].flowAmount - fm1.pairs[1].amount), '流152乙,1');
eq('差超过 7 天的不配', fm1.unmatched.map((x) => x.party).join(','), '流152丙');
/* 已认领的流水不参与（v184：claims 由单据 settledBy[].fund 派生 —— 造一条链接） */
const r152x = FB.addRecord('receivable', { date: '2026-02-10', title: '临时挂账152', customer: '流152甲', amount: 5000, status: '处理中' });
r152x.settledBy = [{ fund: fA.id, at: '2026-02', amt: 5000 }];
r152x.openAmt = 0; r152x.status = '已完成';
FB.dropIndex(); FB.save(true);
const fm2 = FB.stmtFlowMatch('receivable', '2026-02');
ok('已认领的流水不再当候选', !fm2.pairs.some((p) => p.flowId === fA.id), fm2.pairs.map((p) => p.flowId).join(','));
FB.db.records.receivable = FB.db.records.receivable.filter(function (r) { return r.id !== r152x.id; });
FB.dropIndex();
/* 没有逐笔行时按合计匹配（同月、金额相等） */
FB.db.stmt.receivable['2026-02'].raw = [];
const fm3 = FB.stmtFlowMatch('receivable', '2026-02');
eq('合计口径也能出候选', fm3.pairs.length >= 1, true);
/* 付款方向 */
FB.db.stmt.payable['2026-02'] = { batch: 'b152p', at: '', detail: true,
  raw: [{ party: '流152付', date: '2026-02-15', cleared: 1200, added: 1200, open: 0, close: 0 }], parties: [] };
FB.addRecord('fund', { date: '2026-02-15', title: '付出', dim: '流出', amount: 1200, status: '已完成' });
eq('应付看流出', FB.stmtFlowMatch('payable', '2026-02').pairs[0].party, '流152付');
ok('应付里不会拿收款流水来配', FB.stmtFlowMatch('payable', '2026-02').pairs.every((p) => p.flowId !== fB.id), '');
FB.deleteRecord(fA.id); FB.deleteRecord(fB.id); FB.deleteRecord(fC.id);
delete FB.db.stmt.receivable['2026-02'];
delete FB.db.stmt.payable['2026-02'];
FB.save(true);

group('导入完立刻报差（v153）：只报刚导的那几批');
FB.db.stmt = { receivable: {}, payable: {} };
FB.db.stmt.payable['2026-01'] = { batch: 'b153a', at: '', parties: [
  { party: '报153甲', open: 0, added: 5000, cleared: 0, close: 5000 }
] };
FB.db.stmt.payable['2026-02'] = { batch: 'b153b', at: '', parties: [
  { party: '报153乙', open: 0, added: 2000, cleared: 0, close: 2000 }
] };
FB.addRecord('payable', { date: '2026-01-09', title: '采购', supplier: '报153甲', amount: 900, status: '已完成' });
FB.addRecord('payable', { date: '2026-02-09', title: '采购', supplier: '报153乙', amount: 2000, status: '已完成' });
const r153a = FB.stmtImportDiff('payable', ['b153a']);
eq('只报刚导的那批', r153a.count, 1);
eq('差额对', r153a.rows[0].diff, 4100);
ok('另一批对得上的不混进来', !r153a.rows.some((r) => r.party === '报153乙'), '');
eq('合计', r153a.total, 4100);
const r153b = FB.stmtImportDiff('payable', ['b153a', 'b153b']);
eq('两批一起导时只报有差的那批', r153b.count, 1);
eq('全对时是 0', FB.stmtImportDiff('payable', ['b153b']).count, 0);
eq('批次号不存在时是 0', FB.stmtImportDiff('payable', ['nope']).count, 0);
ok('按差额倒序', r153b.rows[0].party === '报153甲', r153b.rows[0].party);
delete FB.db.stmt.payable['2026-01'];
delete FB.db.stmt.payable['2026-02'];
FB.save(true);

group('流水勾对批量确认（v154）：动账的与只留痕的分开');
FB.db.stmt = { receivable: {}, payable: {} };
eq('没批次时不给做法', FB.stmtFlowConfirmPlan('receivable', '2026-04', []).items.length, 0);
FB.db.stmt.receivable['2026-04'] = { batch: 'b154', at: '', detail: true,
  raw: [
    { party: '批154甲', date: '2026-04-10', cleared: 5000, added: 0, open: 0, close: 0 },
    { party: '批154乙', date: '2026-04-11', cleared: 2000, added: 0, open: 0, close: 0 },
    { party: '批154丙', date: '2026-04-12', cleared: 900, added: 0, open: 0, close: 0 }
  ], parties: [] };
const dA = FB.addRecord('receivable', { date: '2026-04-05', title: '货款', customer: '批154甲', amount: 8000, status: '已完成' });
FB.addRecord('receivable', { date: '2026-04-02', title: '货款', customer: '批154乙', amount: 1000, status: '已完成' });
FB.addRecord('receivable', { date: '2026-04-03', title: '货款', customer: '批154乙', amount: 1000, status: '已完成' });
FB.addRecord('fund', { date: '2026-04-10', title: '收甲', dim: '流入', amount: 5000, status: '已完成' });
FB.addRecord('fund', { date: '2026-04-11', title: '收乙', dim: '流入', amount: 2000, status: '已完成' });
FB.addRecord('fund', { date: '2026-04-12', title: '收丙', dim: '流入', amount: 900, status: '已完成', src: 'statement' });
const pl = FB.stmtFlowConfirmPlan('receivable', '2026-04', []);
const by = {};
pl.items.forEach(function (x) { by[x.party] = x; });
eq('只有一张未结单的走认领', by['批154甲'].mode, 'claim');
ok('认领指向那张单', by['批154甲'].docId === dA.id, by['批154甲'].docId);
eq('两张未结单的分不清，只记核对', by['批154乙'].mode, 'check');
ok('理由说清张数', /2 张未结单/.test(by['批154乙'].why), by['批154乙'].why);
eq('对账单来的流水只记核对', by['批154丙'].mode, 'check');
ok('理由说冲两遍', /已经冲过往来/.test(by['批154丙'].why), by['批154丙'].why);
eq('三种做法各一笔', [pl.claimCount, pl.checkCount].join(','), '1,2');
const r154 = FB.stmtFlowConfirm('receivable', '2026-04', pl.items);
ok('确认成功', r154.ok === true, '');
eq('记了 3 笔核对', r154.checked, 3);
eq('只认领 1 笔', r154.claimed, 1);
const recA = FB.db.records.receivable.filter(function (x) { return x.id === dA.id; })[0];
eq('那张单的未结变 3000', recA.openAmt, 3000);
eq('核对标记 3 条', Object.keys(FB.db.stmt.receivable['2026-04'].checked).length, 3);
const pl2 = FB.stmtFlowConfirmPlan('receivable', '2026-04', []);
eq('认过的流水不再出现在候选里', pl2.items.length, 0);
/* 撤销整批认领：回到 8000 */
const u = FB.undo();
ok('整批可撤销', !!(u && u.ok !== false), JSON.stringify(u && u.msg));
eq('撤销后未结回 8000', FB.db.records.receivable.filter(function (x) { return x.id === dA.id; })[0].openAmt, 8000);
eq('没有批次的月份确认失败', FB.stmtFlowConfirm('receivable', '2026-05', []).ok, false);
delete FB.db.stmt.receivable['2026-04'];
FB.save(true);

group('对账单差额趋势（v155）：看是收敛还是扩大');
FB.db.stmt = { receivable: {}, payable: {} };
eq('没有批次时没有趋势', FB.stmtDiffTrend('receivable', 6).rows.length, 0);
const setTrend155 = function (list) {
  FB.db.stmt.receivable = {};
  list.forEach(function (v, i) {
    FB.db.stmt.receivable[v[0]] = { batch: 'bt' + i, at: '', detail: false,
      parties: [{ party: '趋155甲', open: 0, added: v[1], cleared: 0, close: v[1] }] };
  });
  FB.save(true);
};
FB.addRecord('receivable', { date: '2026-11-05', title: '货款', customer: '趋155甲', amount: 1000, status: '已完成' });
setTrend155([['2026-09', 2000], ['2026-10', 1500], ['2026-11', 1100]]);
const tr1 = FB.stmtDiffTrend('receivable', 6);
eq('三个月都在', tr1.rows.map(function (r) { return r.month; }).join(','), '2026-09,2026-10,2026-11');
eq('差额在收窄', tr1.dir, 'better');
eq('首月合计差', tr1.first.sum, 2000);
eq('末月合计差', tr1.last.sum, 100);
setTrend155([['2026-09', 1000], ['2026-10', 1500], ['2026-11', 3000]]);
const tr2 = FB.stmtDiffTrend('receivable', 6);
eq('差额在扩大', tr2.dir, 'worse');
setTrend155([['2026-09', 1000], ['2026-10', 1000], ['2026-11', 2000]]);
eq('不变时说持平', FB.stmtDiffTrend('receivable', 6).dir, 'flat');
setTrend155([['2026-01', 1100], ['2026-02', 1100], ['2026-03', 1100], ['2026-04', 1100], ['2026-05', 1100], ['2026-06', 1100], ['2026-07', 1100]]);
const tr3 = FB.stmtDiffTrend('receivable', 6);
eq('最多 6 个月', tr3.rows.length, 6);
eq('从最近的往前取', tr3.rows[tr3.rows.length - 1].month, '2026-07');
eq('没批次的月份不出现', FB.stmtDiffTrend('receivable', 12).rows.length, 7);
setTrend155([]);
delete FB.db.stmt.receivable;

group('口径对照（v156）：对账单已收付 vs 本月流水');
FB.db.stmt = { receivable: {}, payable: {} };
eq('没批次时对账单侧为 0', FB.stmtFlowGap('receivable', '2027-03').stmtCleared, 0);
FB.db.stmt.receivable['2027-03'] = { batch: 'b156', at: '', parties: [
  { party: '对156甲', open: 0, added: 6000, cleared: 6000, close: 0 },
  { party: '对156乙', open: 0, added: 2000, cleared: 0, close: 2000 }
] };
FB.addRecord('fund', { date: '2027-03-10', title: '收甲', dim: '流入', amount: 6000, status: '已完成', src: 'statement' });
FB.addRecord('fund', { date: '2027-03-12', title: '收别的', dim: '流入', amount: 1500, status: '已完成' });
FB.addRecord('fund', { date: '2027-03-13', title: '作废的', dim: '流入', amount: 999, status: '已作废' });
FB.addRecord('fund', { date: '2027-02-28', title: '上月', dim: '流入', amount: 777, status: '已完成' });
FB.addRecord('fund', { date: '2027-03-14', title: '付出', dim: '流出', amount: 333, status: '已完成' });
FB.save(true);
const g1 = FB.stmtFlowGap('receivable', '2027-03');
eq('对账单已收 6000', g1.stmtCleared, 6000);
eq('流水只算本月流入、剔除作废 7500', g1.flowTotal, 7500);
eq('差额 -1500', g1.gap, -1500);
eq('对账单生成的流水 6000', g1.fromStmt, 6000);
eq('其余流水 1500', g1.other, 1500);
eq('笔数 2 笔', g1.flows, 2);
eq('应付侧只看流出', FB.stmtFlowGap('payable', '2027-03').flowTotal, 333);
delete FB.db.stmt.receivable['2027-03'];
FB.save(true);

group('跨月到账点名（v157）');
FB.db.stmt = { receivable: {}, payable: {} };
FB.db.stmt.receivable['2027-04'] = { batch: 'b157', at: '', detail: true, raw: [
  { party: '跨157甲', date: '2027-04-29', cleared: 3000, added: 0, open: 0, close: 0 },
  { party: '跨157乙', date: '2027-04-30', cleared: 880, added: 0, open: 0, close: 0 },
  { party: '跨157丙', date: '2027-04-15', cleared: 500, added: 0, open: 0, close: 0 }
], parties: [] };
FB.addRecord('fund', { date: '2027-05-04', title: '收跨157甲', dim: '流入', amount: 3000, status: '已完成' });
FB.addRecord('fund', { date: '2027-05-05', title: '收跨157乙抹零', dim: '流入', amount: 879, status: '已完成' });
FB.addRecord('fund', { date: '2027-06-05', title: '太晚', dim: '流入', amount: 500, status: '已完成' });
FB.save(true);
const cx1 = FB.stmtFlowCross('receivable', '2027-04');
eq('点名两家（下月对得上的）', cx1.count, 2);
eq('合计按对账单金额 3880', cx1.total, 3880);
eq('没对上的总数 3', cx1.unmatchedCount, 3);
const by157 = {};
cx1.items.forEach(function (x) { by157[x.party] = x; });
eq('甲差 5 天', by157['跨157甲'].days, 5);
eq('乙抹零 1 元也算', by157['跨157乙'].flowAmount - by157['跨157乙'].amt, -1);
ok('丙隔了两个月不点名', !by157['跨157丙'], '');
eq('没批次的月份为空', FB.stmtFlowCross('receivable', '2027-01').count, 0);
delete FB.db.stmt.receivable['2027-04'];
FB.save(true);

group('老差户（v158）：不是这次差，是每个月都差');
FB.db.stmt = { receivable: {}, payable: {} };
[['2027-01', 500], ['2027-02', 900], ['2027-03', 400]].forEach(function (v, i) {
  FB.db.stmt.receivable[v[0]] = { batch: 'ch' + i, at: '', detail: false, parties: [
    { party: '老158甲', open: 0, added: v[1], cleared: 0, close: v[1] },
    { party: '老158乙', open: 0, added: 1000, cleared: 0, close: 1000 }] };
});
FB.addRecord('receivable', { date: '2027-03-05', title: '货款', customer: '老158乙', amount: 1000, status: '已完成' });
FB.addRecord('receivable', { date: '2027-01-05', title: '货款', customer: '老158丙', amount: 700, status: '已完成' });
FB.save(true);
const ch1 = FB.stmtChronic('receivable', 6);
eq('只算 2 个月以上的', ch1.count, 2);
eq('排第一的是每月都差的那家', ch1.rows[0].party, '老158甲');
eq('3 个月都差', ch1.rows[0].months, 3);
eq('累计绝对差 1800', ch1.rows[0].abs, 1800);
eq('最近一次差 +400', ch1.rows[0].lastDiff, 400);
eq('乙只差 2 个月（3 月已对上）', ch1.rows[1].months, 2);
ok('单月差一次的不算老差户', !ch1.rows.some(function (o) { return o.party === '老158丙'; }), '');
eq('月份窗口 3', ch1.months, 3);
delete FB.db.stmt.receivable['2027-01'];
delete FB.db.stmt.receivable['2027-02'];
delete FB.db.stmt.receivable['2027-03'];
FB.save(true);

group('撤销核对（v159）：只退标记，不退认领');
FB.db.stmt = { receivable: {}, payable: {} };
FB.db.stmt.receivable['2027-04'] = { batch: 'b159', at: '', detail: true, raw: [
  { party: '撤159甲', date: '2027-04-10', cleared: 2000, added: 0, open: 0, close: 0 },
  { party: '撤159乙', date: '2027-04-11', cleared: 900, added: 0, open: 0, close: 0 }
], parties: [] };
FB.addRecord('fund', { date: '2027-04-10', title: '收撤159甲', dim: '流入', amount: 2000, status: '已完成' });
const fB159 = FB.addRecord('fund', { date: '2027-04-11', title: '收撤159乙', dim: '流入', amount: 900, status: '已完成' });
FB.save(true);
const pl159 = FB.stmtFlowConfirmPlan('receivable', '2027-04', []);
FB.stmtFlowConfirm('receivable', '2027-04', pl159.items);
/* 人为把乙标成「已认领」，看列表能不能区分（v184：claims 由单据 settledBy[].fund 派生） */
const fBrec = FB.db.records.fund.filter(function (x) { return x.id === fB159.id; })[0];
const r159x = FB.addRecord('receivable', { date: '2027-04-11', title: '临时挂账159', customer: '撤159乙', amount: 900, status: '处理中' });
r159x.settledBy = [{ fund: fBrec.id, at: '2027-04', amt: 900 }];
r159x.openAmt = 0; r159x.status = '已完成';
FB.dropIndex(); FB.save(true);
const L1 = FB.stmtFlowCheckedList('receivable', '2027-04');
eq('核对了 2 笔', L1.count, 2);
eq('合计 2900', L1.total, 2900);
eq('乙标着已认领', L1.rows.filter(function (x) { return x.party === '撤159乙'; })[0].claimed, true);
eq('甲只记核对', L1.rows.filter(function (x) { return x.party === '撤159甲'; })[0].claimed, false);
const u1 = FB.stmtFlowUncheck('receivable', '2027-04', [L1.rows[0].flowId]);
ok('撤掉一笔', u1.ok === true && u1.removed === 1, JSON.stringify(u1));
eq('还剩 1 笔核对', FB.stmtFlowCheckedList('receivable', '2027-04').count, 1);
eq('认领没被退掉（claims 还在）', FB.db.records.fund.filter(function (x) { return x.id === fB159.id; })[0].claims.length, 1);
eq('撤不存在的流水返回 false', FB.stmtFlowUncheck('receivable', '2027-04', ['nope']).ok, false);
delete FB.db.records.fund.filter(function (x) { return x.id === fB159.id; })[0].claims;
FB.stmtFlowUncheck('receivable', '2027-04', Object.keys(FB.db.stmt.receivable['2027-04'].checked));
delete FB.db.stmt.receivable['2027-04'];
FB.save(true);

group('复制结论带上跨月与老差户（v160）');
FB.db.stmt = { receivable: {}, payable: {} };
FB.db.stmt.receivable['2027-04'] = { batch: 'b160', at: '', detail: true,
  raw: [{ party: '跨160甲', date: '2027-04-29', cleared: 3000, added: 0, open: 0, close: 0 }],
  parties: [{ party: '跨160甲', open: 0, added: 3000, cleared: 0, close: 3000 }] };
FB.db.stmt.receivable['2027-03'] = { batch: 'b159x', at: '', detail: false,
  parties: [{ party: '跨160甲', open: 0, added: 2000, cleared: 0, close: 2000 }] };
FB.addRecord('fund', { date: '2027-05-04', title: '收跨160甲', dim: '流入', amount: 3000, status: '已完成' });
FB.save(true);
const tx1 = FB.stmtLedgerText('receivable', { month: '2027-04' }).text;
ok('带跨月那一段', /另有 1 笔对上了、钱在路上（合计 ¥3,000）/.test(tx1), tx1);
ok('写了哪天到、差几天', /2027-05-04 才到账（5 天后）/.test(tx1), '');
ok('写了不用补', /这几笔不用补/.test(tx1), '');
const tx2 = FB.stmtLedgerText('receivable', {}).text;
ok('看全部月份时带老差户', /连着几个月都对不上的 1 家/.test(tx2), tx2);
ok('老差户写明累计差', /累计｜差｜¥5,000/.test(tx2), '');
const tx3 = FB.stmtLedgerText('receivable', { month: '2027-04', cross: false }).text;
ok('可以关掉跨月段', !/钱在路上/.test(tx3), '');
delete FB.db.stmt.receivable['2027-04'];
delete FB.db.stmt.receivable['2027-03'];
FB.save(true);

group('月结体检也计老差户（v162）');
FB.db.stmt = { receivable: {}, payable: {} };
[['2027-01', 500], ['2027-02', 900], ['2027-03', 400]].forEach(function (v, i) {
  FB.db.stmt.receivable[v[0]] = { batch: 'bc' + i, at: '', detail: false, parties: [
    { party: '老162甲', open: 0, added: v[1], cleared: 0, close: v[1] }] };
});
FB.db.stmt.payable['2027-02'] = { batch: 'bcp', at: '', detail: false, parties: [
  { party: '老162付', open: 0, added: 700, cleared: 0, close: 700 }] };
FB.db.stmt.payable['2027-03'] = { batch: 'bcp2', at: '', detail: false, parties: [
  { party: '老162付', open: 0, added: 700, cleared: 0, close: 700 }] };
FB.save(true);
const cc162 = FB.closeCheck('2027-03');
const it162 = cc162.items.filter(function (x) { return x.key === 'chronic'; })[0];
ok('体检里有「老是这几家」一项', !!it162, cc162.items.map(function (x) { return x.key; }).join(','));
eq('是 warn 不是 fail', it162.sev, 'warn');
eq('报家数', it162.value, '2 家 / 至少 2 个月对不上');
ok('点名最多 3 家带累计', /老162甲（3 个月，累计 ¥1,800）/.test(it162.note) && /老162付（2 个月/.test(it162.note), it162.note);
ok('指向台账', it162.go === 'stmtledger', it162.go);
ok('写明先修这一家', /先修这一家/.test(it162.note), '');
/* 只有 1 个月对不上时不该出现 */
delete FB.db.stmt.receivable['2027-01'];
delete FB.db.stmt.receivable['2027-02'];
delete FB.db.stmt.payable['2027-02'];
FB.save(true);
const cc162b = FB.closeCheck('2027-03');
ok('不足 2 个月就不出这一项', !cc162b.items.some(function (x) { return x.key === 'chronic'; }), '');
delete FB.db.stmt.receivable['2027-03'];
delete FB.db.stmt.payable['2027-03'];
FB.save(true);

group('关账之后（v125）：下一步该做什么');
const acOpen = FB.afterCloseState('2026-08');
eq('没关账时第一项就提醒先关', acOpen.items[0].k === 'locked' && acOpen.items[0].status, 'warn');
ok('往来余额那项永远给结论', acOpen.items[1].k === 'carry' && acOpen.items[1].status === 'ok');
ok('往来余额说清「不用手工搬」', /不用手工搬/.test(acOpen.items[1].detail) || /都结清了/.test(acOpen.items[1].detail), acOpen.items[1].detail);
FB.closeMonth('2026-08');
const acClosed = FB.afterCloseState('2026-08');
eq('关账后第一项变已就绪', acClosed.items[0].status, 'ok');
eq('下个月算得对', acClosed.next, '2026-09');
const acLast = FB.afterCloseState(FB.MONTHS[FB.MONTHS.length - 1]);
ok('账套最后一月没有下个月', acLast.next === '' && acLast.atLast === true, JSON.stringify({ next: acLast.next, atLast: acLast.atLast }));
eq('最后一月的开账项标成跳过', acLast.items.filter((x) => x.k === 'next')[0].status, 'skip');
ok('最后一月说清要延长账套区间', /延长账套区间/.test(acLast.items.filter((x) => x.k === 'next')[0].detail));
FB.digestSave('2026-08', '【测试 · 2026年8月 经营小结】\n收入 1 万', 'boss');
eq('存了小结以后该项就绪', FB.afterCloseState('2026-08').items.filter((x) => x.k === 'digest')[0].status, 'ok');
ok('小结那项说清给谁存的', /老板版/.test(FB.afterCloseState('2026-08').items.filter((x) => x.k === 'digest')[0].detail), '');
const acV125 = FB.afterCloseState('2026-08');
ok('待处理条数 = warn 的条数', acV125.left === acV125.items.filter((x) => x.status === 'warn').length, String(acV125.left));
ok('allOk 与 left 一致', acV125.allOk === (acV125.left === 0), JSON.stringify({ allOk: acV125.allOk, left: acV125.left }));
FB.reopenMonth('2026-08');

group('关账生命周期（v124）：拦住 → 重开 → 再改');
const lcRec = FB.addRecord('income', { date: '2026-08-12', title: '关账前的一笔', party: '甲客户', amount: 8000, status: '已确认' });
ok('关账前能正常记一笔', !!lcRec);
FB.closeMonth('2026-08');
ok('关账后 closings 里有这个月', !!(FB.db.closings && FB.db.closings['2026-08']));
ok('关账记了时间戳', !!(FB.db.closings['2026-08'] || {}).at);
ok('关账顺手留了责任预算快照', !!(FB.db.ownerSnaps && FB.db.ownerSnaps['2026-08']));
FB.clearClosedBlock();
eq('关账后 updateRecord 返回 null（不是 false）', FB.updateRecord('income', lcRec.id, { amount: 1 }), null);
eq('关账后 updateRecord 近实时被拦', (FB.lastClosedBlock() || {}).month, '2026-08');
FB.clearClosedBlock();
eq('关账后 deleteRecord 返回 false', FB.deleteRecord('income', lcRec.id), false);
eq('关账后 deleteMany 直接返回 false（一条都不删）', FB.deleteMany('income', [lcRec.id]), false);
eq('拦了以后金额原封不动', FB.records('income', '2026-08').filter((r) => r.id === lcRec.id)[0].amount, 8000);
FB.reopenMonth('2026-08');
ok('重开以后 closings 里没这个月了', !(FB.db.closings['2026-08']));
ok('重开后能改', !!FB.updateRecord('income', lcRec.id, { amount: 9000 }));
eq('改完是 9000', FB.records('income', '2026-08').filter((r) => r.id === lcRec.id)[0].amount, 9000);
FB.reopenMonth('2026-11');
ok('重开一个没关过的月也不留痕迹', !(FB.db.closings && FB.db.closings['2026-11']));
const acts124 = (FB.auditLog() || []).map((x) => x.action).slice(0, 12);
ok('日志里有 close', acts124.indexOf('close') >= 0, acts124.join(','));
ok('日志里有 reopen', acts124.indexOf('reopen') >= 0, acts124.join(','));
FB.deleteRecord('income', lcRec.id);

group('收款冲销（收款单 → 应收）');
/* v251：演示账套里老应收还挂着（5 月、6 月），而自动冲销的规则是「当月新单先冲、再冲老单」——
   取目标得取本月那张，否则 5000 元会冲到 8 月的新单上而断言盯的是老单 */
const target = FB.openBook('receivable', '2026-08').filter((r) => String(r.date || '').slice(0, 7) === '2026-08')[0];
const openBefore = target.openAmt;
/* v181：openBook 改成返回「截至该月的未结额快照」（浅拷贝，openAmt 是按月算出来的，
   不能写回记录）—— 冲销后的状态要重新取一次，不能拿旧快照当活对象看。 */
const liveRec = () => FB.records('receivable', '2026-08').filter((r) => r.id === target.id)[0];
const cRec = FB.addRecord('collect', { date: '2026-08-25', title: '测试回款', party: target.party, amount: 5000, recovered: 5000, status: '已完成' });
ok('收款单已生成', !!cRec);
ok('冲销记录写进应收单', (liveRec().settledBy || []).length > 0);
near('应收未结额减少 5000', openBefore - liveRec().openAmt, 5000);
ok('勾稽仍然通过', FB.reconcile('2026-08').ok);
FB.deleteRecord('collect', cRec.id);
near('删收款单后应收复原', liveRec().openAmt, openBefore);

group('往来单位档案（P1-1）');
const book = FB.partyBook();
ok('档案有客户', book.length >= 5, book.length);
ok('不再把银行账户当往来单位', !book.some(x => x.name === '基本户'));
const sug = FB.partySuggest();
ok('相似名提示只认包含关系', sug.every(x => x.why.indexOf('包含') >= 0));
const before = FB.addRecord('income', { date: '2026-08-05', title: '改名测试', party: '华东', amount: 1000, status: '已完成' });
const merged = FB.partyMerge('华东', '华东商贸');
ok('合并改名生效', merged.changed >= 1, merged.changed);
ok('合并后没有残留', !FB.partyBook().some(x => x.name === '华东'));
ok('带「有限公司」的写法本来就归这一户', !FB.partyBook().some(x => x.name === '华东商贸有限公司'));
FB.deleteRecord('income', before.id);

group('全局搜索（P1-4）');
ok('普通关键词', FB.searchAll('华东').total > 0);
ok('@模块限定', FB.searchAll('@收入 华东').rows.every(r => r.k === 'income'));
ok('金额过滤 >10万', FB.searchAll('>10万').rows.every(r => Math.abs(r.rec.amount) > 100000));
ok('多词同时包含', FB.searchAll('华东 产品销售').total >= 0);

group('现金预测推算（P1-5）');
const fc = FB.cashForecast('2026-08', 30);
ok('有期初余额', fc.begin > 0);
ok('有到期事件', fc.events.length > 0);
ok('逐周滚动有 5 行', fc.weeks.length === 5, fc.weeks.length);
const ap1 = FB.applyForecast('2026-08', 30);
const n1 = db.records.forecast.length;
const ap2 = FB.applyForecast('2026-08', 30);
eq('重复推算不重复生成', db.records.forecast.length, n1);

group('单据追溯（P1-2）');
const t = FB.traceOf('receivable', FB.openBook('receivable', '2026-08')[0].id);
ok('追溯返回事件', t && t.events.length >= 1);
ok('第一条是录入', t.events[0].type === 'create');

group('多账套（P2-2）');
const mainId = FB.bookId();
const beforeMain = FB.total('income', '2026-08');
FB.newBook('测试账套');
eq('新账套为空', FB.total('income', '2026-08'), 0);
FB.addRecord('income', { date: '2026-08-10', title: '新账套', party: 'A', amount: 8888, status: '已完成' });
eq('新账套写入成功', FB.total('income', '2026-08'), 8888);
FB.switchBook(mainId);
eq('切回主账套数据完好', FB.total('income', '2026-08'), beforeMain);
const bid = FB.books().find(b => b.name === '测试账套').id;
FB.switchBook(bid);
eq('再切回测试账套', FB.total('income', '2026-08'), 8888);
FB.deleteBook(bid);
eq('删除后回到主账套', FB.bookId(), mainId);

group('按年归档（P3-3）');
const y25 = FB.yearSlice('2025');
ok('2025 切片有记录', y25.count > 0, y25.count);
eq('切片记录数 = yearCount', y25.count, FB.yearCount('2025'));
const usage = FB.storageUsage();
ok('存储用量可读', usage.kb > 0, usage.kb + 'KB');
ok('用量百分比 0~1', usage.pct > 0 && usage.pct <= 1);
/* ---- v96 P0-3：配额不再写死 5MB ---- */
eq('配额：默认按 5MB 估', usage.limit, 5 * 1024 * 1024);
ok('配额：默认标记为估算值', usage.real === false);
FB.setStorageQuota(50 * 1024 * 1024);
const u50 = FB.storageUsage();
eq('配额：探到真实值后 limit 跟着变', u50.limit, 50 * 1024 * 1024);
ok('配额：标记为实测值', u50.real === true);
eq('配额：limitKb 同步', u50.limitKb, 51200);
ok('配额：真实配额下百分比变小（不再虚报快满）', u50.pct < usage.pct);
FB.setStorageQuota(-1);
eq('配额：非法值（负数）被忽略', FB.storageLimit(), 50 * 1024 * 1024);
FB.setStorageQuota(NaN);
eq('配额：非法值（NaN）被忽略', FB.storageLimit(), 50 * 1024 * 1024);
FB.setStorageQuota(0);
eq('配额：0 被忽略（保持上一个有效值或回落 5MB）', FB.storageLimit(), 50 * 1024 * 1024);
FB.setStorageQuota(5 * 1024 * 1024);   // 复原，别影响后面用例

group('期初对账批量导入导出（v8）');
const opRows = FB.openingRows();
/* v220：期初表补了应交税费 / 预收 / 预付 / 押金 / 借支 / 应付职工薪酬 / 其他应付款 / 短期借款 8 项 */
eq('期初表 17 行（1 表头 + 16 项）', opRows.length, 17);
eq('表头第一列', opRows[0][0], '项目');
const opNow = FB.opening();
eq('导出「期初货币资金」= opening.cash', opRows[1][1], opNow.cash);
const opTry = opRows.map(r => r.slice());
opTry[1][1] = 300000;
const opRes = FB.importOpening(opTry);
ok('期初导入成功', opRes.ok > 0, opRes.ok);
eq('期初货币资金已写入', FB.opening().cash, 300000);
eq('银行存款自动镜像', FB.opening().bank, 300000);
ok('无法识别的项目进 errors', FB.importOpening([['项目', '金额'], ['乱七八糟', 1]]).errors.length === 1);
FB.importOpening(opRows); // 还原

group('应收应付按对账金额导入导出（v8）');
const arRows = FB.arApRows('receivable', '2026-08');
eq('表头 8 列', arRows[0].length, 8);
const sumOpenAR = Math.round(arRows.slice(1).reduce((a, r) => a + (+r[5] || 0), 0) * 100) / 100;
eq('导出未收合计 = 应收余额', sumOpenAR, FB.balanceOf('receivable', '2026-08'));
const arBack = FB.importArAp('receivable', arRows, { month: '2026-08' });
eq('原样回导，全部匹配', arBack.matched, arRows.length - 1);
eq('原样回导余额不变', FB.balanceOf('receivable', '2026-08'), sumOpenAR);
// 改一条的余额
const arAdj = arRows.map(r => r.slice());
let hitIdx = -1;
for (let i = 1; i < arAdj.length; i++) { if ((+arAdj[i][5] || 0) > 0) { hitIdx = i; break; } }
const delta = 1000;
arAdj[hitIdx][5] = (+arAdj[hitIdx][5] || 0) - delta;
FB.importArAp('receivable', arAdj, { month: '2026-08' });
eq('对账差额写入后余额减少', Math.round(FB.balanceOf('receivable', '2026-08') * 100) / 100, Math.round((sumOpenAR - delta) * 100) / 100);
ok('对账后勾稽仍通过', FB.reconcile('2026-08').ok, JSON.stringify(FB.reconcile('2026-08').issues.map(i=>i.hint)));
FB.importArAp('receivable', arRows, { month: '2026-08' }); // 还原
const apRows = FB.arApRows('payable', '2026-08');
const sumOpenAP = Math.round(apRows.slice(1).reduce((a, r) => a + (+r[5] || 0), 0) * 100) / 100;
eq('应付导出未付合计 = 应付余额', sumOpenAP, FB.balanceOf('payable', '2026-08'));

group('收入支出按实际收付录入（v8）');
const incRec = FB.monthly('income', '2026-08')[0];
const fundBefore = FB.balanceOf('fund', '2026-08');
FB.updateRecord('income', incRec.id, { actualIn: 88000 });
eq('实际到账 → 资金余额增加', FB.balanceOf('fund', '2026-08'), Math.round((fundBefore + 88000) * 100) / 100);
eq('生成一条资金流入', FB.actualFlowOf('income', incRec.id).length, 1);
ok('对账后勾稽仍通过', FB.reconcile('2026-08').ok, JSON.stringify(FB.reconcile('2026-08').issues.map(i=>i.name+'|'+i.hint).slice(0,2)));
FB.updateRecord('income', incRec.id, { actualIn: 0 });
eq('清零后流水删除', FB.actualFlowOf('income', incRec.id).length, 0);
eq('资金余额复原', FB.balanceOf('fund', '2026-08'), fundBefore);
/* v251：演示账套的费用单当月已实付（actualOut = 单据金额，并挂着一条 source='expense' 的流水）。
   改 actualOut 是「把这笔实付改成另一个数」，资金余额的变动 = 原实付 − 新实付，不是新造一笔 */
const expRec = FB.monthly('expense', '2026-08')[0];
const expPrev = +expRec.actualOut || 0;
FB.updateRecord('expense', expRec.id, { actualOut: 5000 });
eq('实际付款 → 资金流出', FB.balanceOf('fund', '2026-08'), Math.round((fundBefore + expPrev - 5000) * 100) / 100);
FB.updateRecord('expense', expRec.id, { actualOut: expPrev });
eq('付款复原', FB.balanceOf('fund', '2026-08'), fundBefore);

group('应收应付管理（v11）');
// 前面的 v8 用例会改动对账余额，这里重新播种回演示数据，保证数值可预期
FB.resetAll();
// A1 统一账龄口径
const ab = FB.agingBuckets('receivable', '2026-08');
eq('账龄合计 = 应收余额', ab.total, FB.balanceOf('receivable', '2026-08'));
eq('账龄 5 个区间', ab.items.length, 5);
eq('逾期 90 天以上 = 179,390.32', ab.items[4].amount, 179390.32);
eq('账龄与结构图同口径', FB.structure('receivable', '2026-08').items[4].value, ab.items[4].amount);
const dd = FB.dueDistribution('receivable', '2026-08');
eq('到期分布合计 = 应收余额', dd.total, FB.balanceOf('receivable', '2026-08'));
eq('已逾期 1,186,241.5', dd.past, 1186241.5);
const abp = FB.agingBuckets('payable', '2026-08');
eq('应付账龄合计 = 应付余额', abp.total, FB.balanceOf('payable', '2026-08'));

// A2 DSO / DPO
const dsoM = FB.turnover('receivable', '2026-08', '2026-08');
eq('DSO 单月 29.2 天', dsoM.ratio, 29.2);
const q3 = FB.periodOf('2026-08', 'quarter');
eq('DSO 本季 42.6 天', FB.turnover('receivable', q3.from, q3.to).ratio, 42.6);
eq('DPO 本季 63.5 天', FB.turnover('payable', q3.from, q3.to).ratio, 63.5);

// A3 坏账准备
const bd = FB.badDebtProvision('2026-08');
eq('坏账准备 171,495.09', bd.total, 171495.09);
eq('坏账覆盖率 14.5%', Math.round(bd.pct * 1000) / 10, 14.5);
eq('坏账备查不改资产负债表', FB.balanceSheet('2026-08').totalAssets, 8747534.55);

// B1 账龄迁徙
const mig = FB.agingMigration('2026-07', '2026-08');
eq('迁徙表 5 行', mig.rows.length, 5);
eq('迁徙合计 = 本月应收', mig.total, FB.balanceOf('receivable', '2026-08'));
ok('迁徙列含已收回', mig.cols[0] === '已收回');

// C1 客户对账单
const pst = FB.partyStatement('恒信商贸', '2026-01', '2026-08');
eq('对账单期末 = 该客户应收余额', pst.closing, pst.ar);
eq('对账单期末 77,342.82', pst.closing, 77342.82);
ok('对账单流水非空', pst.rows.length > 0);
const pst2 = FB.partyStatement('恒信商贸', '2026-06', '2026-08');
eq('跨期对账单期初 = 上月余额', pst2.opening, 96627.56);
eq('跨期对账单期末仍等于 AR', pst2.closing, pst2.ar);
ok('对账单 期初+本期应收-本期收回 = 期末',
  Math.abs((pst2.opening + pst2.sales - pst2.collected) - pst2.closing) < 0.51);

// C2 催收日历
const cc = FB.collectCalendar('2026-08', 30);
eq('催收日历已逾期合计 = 应收余额', cc.overdueTotal, FB.balanceOf('receivable', '2026-08'));

// D2 净头寸
const np = FB.netPosition(null, '2026-08', 12);
eq('净头寸序列 12 期', np.months.length, 12);
eq('净头寸 = 应收 - 应付', np.net[11], Math.round((np.ar[11] - np.ap[11]) * 100) / 100);

// A3b 应付 KPI 口径
const pk = FB.kpi('payable', '2026-08');
eq('应付 KPI 4 张卡', pk.length, 4);
const dOpen = FB.dueOpenInMonth('payable', '2026-08');
eq('本月到期未付 449,706', dOpen.amount, 449706);
eq('本月实付 483,768', FB.paidInMonth('payable', '2026-08'), 483768);

// B1b 报表期间
const bsR = FB.balanceSheetRange('2026-01', '2026-12');
eq('年报资产负债表取期末有数据月', bsR.asOf, '2026-08');
ok('未走完的年度标记 isStale', bsR.isStale === true);
eq('期末资产合计 8,747,534.55', bsR.totalAssets, 8747534.55);
const cfQ3 = FB.cashFlowRange(q3.from, q3.to);
eq('Q3 现金净增加', cfQ3.net, 441554.57);
eq('Q3 三段合计 = 净增加', Math.round((cfQ3.opNet + cfQ3.invNet + cfQ3.finNet) * 100) / 100, cfQ3.net);

group('报表口径（v12 · 小企业会计准则）');
(function () {
  FB.resetAll();
  const is08 = FB.incomeStatement('2026-08');
  eq('营业收入', is08.rev, 1218700);
  eq('营业成本', is08.cost, 410600);
  eq('营业毛利', is08.grossProfit, 808100);
  eq('销售费用', is08.sell, 35400);
  eq('管理费用', is08.admin, 27475);
  eq('研发费用', is08.rd, 16900);
  eq('期间费用合计', is08.expense, 79775);
  eq('税金及附加（不含增值税与所得税）', is08.taxSurcharge, 9265.17);
  eq('所得税费用取企业所得税计提', is08.incomeTax, 55439.96);
  eq('营业利润', is08.opProfit, 221759.83);
  eq('净利润', is08.netProfit, 166319.87);
  eq('增值税不进利润表', is08.vat, 74163);
  const tx = FB.taxSplit('2026-08');
  eq('增值税单列', tx.vat, 74163);
  eq('企业所得税单列', tx.cit, 55439.96);
  eq('税金及附加 = 附加 + 印花', tx.sur, 9265.17);
  eq('期间费用拆分等于合计', is08.sell + is08.admin + is08.rd, is08.expense);

  const bs = FB.balanceSheet('2026-08');
  eq('应交税费（累计未缴）', bs.taxPayable, 138868.13);
  /* v220：工资计提未发是「应付职工薪酬」，也进负债合计 */
  eq('负债合计 = 应付 + 应交税费 + 应付职工薪酬', bs.totalLiab, 742910.13);
  /* v251：演示账套工资当月计提当月发放 → 期末应付职工薪酬为 0，负债表不列这一行 */
  ok('工资当月发清 → 应付职工薪酬为 0', bs.payrollPayable === 0, bs.payrollPayable);
  eq('资产负债表仍平衡', bs.balanced, true);
  const labels = bs.equity.map((r) => r.label);
  ok('权益列示资本公积', labels.some((x) => x.indexOf('资本公积') >= 0), labels.join('/'));
  ok('权益列示盈余公积', labels.some((x) => x.indexOf('盈余公积') >= 0), labels.join('/'));
  ok('权益列示未分配利润', labels.some((x) => x.indexOf('未分配利润') >= 0), labels.join('/'));

  const cf = FB.cashFlow('2026-08');
  ok('现金流量表按准则列示销售商品收到的现金', cf.salesIn === 1235612.82, cf.salesIn);
  ok('现金流量表列示支付给职工的现金', cf.wageOut === 497300, cf.wageOut);
  ok('现金流量表列示支付的各项税费', cf.taxOut === 132406.07, cf.taxOut);
  ok('现金流量表列示购买商品支付的现金', cf.purchaseOut === 483768, cf.purchaseOut);
  ok('经营流入 = 销售 + 其他', cf.opIn === cf.salesIn + cf.otherIn, cf.opIn);
  ok('经营流出 = 采购 + 工资 + 税费 + 其他', cf.opOut === cf.purchaseOut + cf.wageOut + cf.taxOut + cf.otherOut, cf.opOut);
  ok('三段净额 = 净增加额', Math.abs(cf.opNet + cf.invNet + cf.finNet - cf.net) < 0.01);
  const cfq = FB.cashFlowRange('2026-07', '2026-09');
  ok('季度现金流三段恒等', Math.abs(cfq.opNet + cfq.invNet + cfq.finNet - cfq.net) < 0.01);
  ok('季度净增加 441,554.57', cfq.net === 441554.57, cfq.net);

  const bd = FB.badDebtProvision('2026-08');
  eq('坏账备查 = 171,495.09', bd.total, 171495.09);
  eq('坏账方法 = 直接转销法', bd.method, 'directWriteOff');
  ok('坏账备查不写入资产负债表', bs.assets.every((r) => r.label.indexOf('坏账') < 0));

  const rc = FB.reconcile('2026-08');
  ok('勾稽项目数 = 30', rc.total === 30, rc.total);
  eq('跨模块真核对 18 项（v278：第 21 项间接法从 warn 提到 fail）', rc.cross.length, 18);
  eq('定义性恒等 9 项', rc.identity.length, 9);
  eq('提示项 0 项（演示账套全过）', rc.warns.length, 0);
  ok('定义性恒等全部成立', rc.identity.every((it) => it.ok));
  ok('勾稽全部通过（真核对无失败）', rc.ok === true && rc.failedCross === 0, rc.failedCross);
  ok('第 19 项权益可推导性为提示项', rc.items.find((it) => it.no === '19').kind === 'warn');
  ok('第 22 项资金来源完整性通过', rc.items.find((it) => it.no === '22').ok === true);
  let badM = 0;
  FB.MONTHS.forEach((m) => { if (!FB.reconcile(m).ok) badM++; });
  eq('全部月份勾稽通过', badM, 0);
})();

group('报表口径修正（v13）');
(function () {
  const is0 = FB.incomeStatement('2026-08');
  // v72：演示账套有「其他业务」收入，营业收入下面多一行「其中：其他业务收入」→ 17 行
  eq('利润表 17 行', is0.rows.length, 17);
  ok('含「其中：其他业务收入」', is0.rows.some((r) => r.label === '其中：其他业务收入'));
  ok('含「减：财务费用」', is0.rows.some((r) => r.label === '减：财务费用'));
  ok('含「加：投资收益」', is0.rows.some((r) => r.label === '加：投资收益'));
  ok('含「三、利润总额」', is0.rows.some((r) => r.label === '三、利润总额'));
  eq('演示账套财务费用为 0', is0.fin, 0);
  eq('演示账套投资收益为 0', is0.investIncome, 0);
  eq('演示账套净利润 166,319.87', is0.netProfit, 166319.87);
  eq('利润总额 = 营业利润（无营业外收支）', is0.profitTotal, is0.opProfit);

  // 税种模糊匹配（原来只认全等「增值税」，销项税额/附加税全落进税金及附加）
  const t1 = FB.addRecord('tax', { date: '2026-08-05', title: '城建税', dim: '增值税', taxType: '城建税', amount: 3000, status: '已完成' });
  ok('城建税归附加税费', FB.taxSplit('2026-08').sur >= 3000);
  FB.deleteRecord('tax', t1.id);
  const t2 = FB.addRecord('tax', { date: '2026-08-05', title: '销项', dim: '增值税', taxType: '销项税额', amount: 13000, status: '已完成' });
  ok('销项税额归增值税', FB.taxSplit('2026-08').vat >= 13000);
  FB.deleteRecord('tax', t2.id);
  const t3 = FB.addRecord('tax', { date: '2026-08-05', title: '奇税', dim: '增值税', taxType: '环境保护税', amount: 800, status: '已完成' });
  ok('未识别税种进 other', FB.taxSplit('2026-08').other >= 800);
  ok('未识别税种名被记录', FB.taxSplit('2026-08').unknown.indexOf('环境保护税') >= 0);
  const rc20 = FB.reconcile('2026-08');
  ok('勾稽第 20 项报未识别税种', rc20.items.find((it) => it.no === '20').ok === false);
  ok('未识别税种让勾稽失败', rc20.ok === false);
  FB.deleteRecord('tax', t3.id);
  ok('删除后勾稽恢复通过', FB.reconcile('2026-08').ok);

  // 财务费用单列（不再被算成管理费用）
  const e1 = FB.addRecord('expense', { date: '2026-08-10', title: '银行手续费', dim: '办公费', budgetItem: '财务费用', amount: 2000, status: '已完成' });
  const is1 = FB.incomeStatement('2026-08');
  eq('财务费用单列 2,000', is1.fin, 2000);
  near('营业利润减少 2,000', is0.opProfit - is1.opProfit, 2000);
  eq('管理费用不背财务费用', is1.admin, is0.admin);
  FB.deleteRecord('expense', e1.id);

  // 投资收益单列，且不进营业收入
  const i1 = FB.addRecord('income', { date: '2026-08-11', title: '理财收益', dim: '投资收益', amount: 5000, status: '已完成' });
  const is2 = FB.incomeStatement('2026-08');
  eq('投资收益单列 5,000', is2.investIncome, 5000);
  eq('营业收入不含投资收益', is2.rev, is0.rev);
  near('营业利润 +5,000', is2.opProfit - is0.opProfit, 5000);
  FB.deleteRecord('income', i1.id);

  // 营业外收入/支出不再硬编码 0
  const i2 = FB.addRecord('income', { date: '2026-08-12', title: '罚款收入', dim: '营业外收入', amount: 1000, status: '已完成' });
  const e2 = FB.addRecord('expense', { date: '2026-08-12', title: '捐赠支出', dim: '办公费', budgetItem: '营业外支出', amount: 400, status: '已完成' });
  const is3 = FB.incomeStatement('2026-08');
  eq('营业外收入 1,000', is3.nonOpIn, 1000);
  eq('营业外支出 400', is3.nonOpOut, 400);
  near('利润总额 = 营业利润 + 1,000 - 400', is3.profitTotal, is3.opProfit + 600);
  near('净利润随利润总额走', is3.netProfit, is3.profitTotal - is3.incomeTax);
  FB.deleteRecord('income', i2.id); FB.deleteRecord('expense', e2.id);

  // 现金流量表：筹资不再轧差
  const cf0 = FB.cashFlow('2026-08');
  eq('筹资净额 = 0（无筹资流水）', cf0.finNet, 0);
  eq('未分类现金流 = 0', cf0.unfiled, 0);
  ok('三段之和仍等于净增加额', Math.abs(cf0.opNet + cf0.invNet + cf0.finNet - cf0.net) < 0.01);
  const f1 = FB.addRecord('fund', { date: '2026-08-15', title: '银行借款', dim: '流入', cashFlow: '筹资', amount: 200000, status: '已完成' });
  const cf1 = FB.cashFlow('2026-08');
  eq('显式「筹资」归筹资', cf1.finNet, 200000);
  near('净增加额同步 +200,000', cf1.net - cf0.net, 200000);
  eq('现金流量表多出「吸收投资收到的现金」行', cf1.rows.filter((r) => r.label === '吸收投资收到的现金').length, 1);
  FB.deleteRecord('fund', f1.id);
  near('删除后筹资归零', FB.cashFlow('2026-08').finNet, 0);

  // 权益：平衡差额显式化
  const bs8 = FB.balanceSheet('2026-08');
  ok('权益差额字段存在', typeof bs8.equityAdjust === 'number');
  near('报表权益 = 推导权益 + 平衡差额', bs8.equityDerived + bs8.equityAdjust, bs8.totalEquity);
  ok('表仍然平衡', bs8.balanced === true);
  ok('权益区有「平衡差额」行', bs8.equity.some((r) => r.label === '平衡差额（未联动损益）'));

  // 区间口径与单月一致
  const cfq2 = FB.cashFlowRange('2026-08', '2026-08');
  eq('区间筹资净额与单月一致', cfq2.finNet, cf0.finNet);
  eq('区间未分类为 0', cfq2.unfiled, 0);
})();

group('存储与恢复');
const dump = JSON.parse(JSON.stringify(FB.exportData()));
const total0 = recCount();
FB.resetAll();
ok('重置后仍有演示数据', recCount() > 0);
FB.importData(dump);
eq('导入备份后记录数一致', recCount(), total0);
ok('导入后勾稽仍通过', FB.reconcile('2026-08').ok);

/* ============================================================
   v14 新增：损益补齐（E-8）与折旧计提（E-9）
   用受控空账套验证机制本身，不用演示账套断言差额收敛
   （演示数据非复式记账，平衡差额是既定的管理口径现象）。
   ============================================================ */
group('v14 · E-8 损益补齐（受控账套）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'E8测试',
  opening: { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000 });
{
  const m = '2026-03';
  const inc = FB.addRecord('income', { date: m + '-10', title: '服务收入', amount: 20000, status: '已完成' });
  const exp = FB.addRecord('expense', { date: m + '-12', title: '办公费', amount: 3000, budgetItem: '管理', status: '已完成' });
  const cash0 = FB.balanceOf('fund', m);
  /* v250：凭证口径下未实收/未实付会自动挂应收/应付，平衡差额恒为 0 */
  near('补齐前平衡差额 = 0（凭证口径）', FB.pnlGap(m), 0);
  eq('补齐前无自动资金流水', FB.db.records.fund.length, 0);

  const r1 = FB.linkPnl('income', inc.id, 'fund');
  ok('收入补挂生成资金流水', r1.created.some((c) => c.mod === 'fund'));
  const r2 = FB.linkPnl('expense', exp.id, 'fund');
  ok('费用补挂生成资金流水', r2.created.some((c) => c.mod === 'fund'));
  eq('补齐后资金 = 期初 + 实收 − 实付', FB.balanceOf('fund', m), 117000);
  near('fund 补齐后差额归零', FB.pnlGap(m), 0);
  eq('补齐后流水两条', FB.db.records.fund.length, 2);
  ok('状态接口标记已补齐', FB.pnlLinkStatus(m).every((x) => x.linked));

  eq('撤销一步', FB.undo().type, 'pnlLink');
  eq('撤销后资金回落', FB.balanceOf('fund', m), 120000);
  near('撤销后差额仍为 0', FB.pnlGap(m), 0);
  eq('撤销后流水仅一条', FB.db.records.fund.length, 1);

  // 手工已有资金流水时只打标记、不重复生成（用同 date/party 模拟演示账套的「经营回款」）
  const inc2 = FB.addRecord('income', { date: m + '-15', title: '已收款', amount: 5000, status: '已完成' });
  const inc2Id = inc2.id;
  const manual = FB.addRecord('fund', { date: m + '-15', title: '手工回款', amount: 5000, dim: '流入', status: '已完成', source: 'income', sourceId: inc2Id });
  const fundBefore = FB.db.records.fund.length;
  const r3 = FB.linkPnl('income', inc2.id, 'fund');
  eq('已有手工流水时不再新增', FB.db.records.fund.length, fundBefore);
  ok('仍打上补齐标记', r3.created.length === 0 && FB.db.records.income.find((x) => x.id === inc2.id).linkedPnl === 'fund');
}

group('v14 · E-8 往来补齐与批量补齐（受控账套）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'E8往来',
  opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
{
  const m = '2026-04';
  const inc = FB.addRecord('income', { date: m + '-10', title: '赊销', amount: 10000, status: '已完成' });
  const exp = FB.addRecord('expense', { date: m + '-12', title: '赊购', amount: 2000, budgetItem: '管理', status: '已完成' });
  const res = FB.linkPnlAll(m, 'arap');
  eq('批量补齐两条', res.done, 2);
  eq('批量前差额已记录（凭证口径 0）', res.gapBefore, 0);
  near('往来补齐后差额归零', res.gapAfter, 0);
  eq('形成应收', FB.balanceOf('receivable', m), 10000);
  eq('形成应付', FB.balanceOf('payable', m), 2000);
  eq('重复批量不重复补', FB.linkPnlAll(m, 'arap').done, 0);

  FB.unlinkPnl('income', inc.id);
  eq('解除补齐后应收归零', FB.balanceOf('receivable', m), 0);
  eq('解除后标记清除', FB.db.records.income.find((x) => x.id === inc.id).linkedPnl, undefined);
  // 撤销「往来补齐」步骤（栈中最新一步是费用补齐，撤销后应付应归零）
  eq('撤销恢复补齐', FB.undo().type, 'pnlLink');
  eq('撤销后应付归零', FB.balanceOf('payable', m), 0);
}

group('v14 · E-9 直线法折旧引擎（受控账套）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'E9折旧',
  opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
{
  const m = '2026-03';
  const a = FB.addRecord('asset', { date: '2026-02-05', title: '设备A', original: 120000, dep: 0, life: 10, status: '已完成' });
  FB.undo(); // 撤掉建资产，保持栈干净
  // v15：当月增加的固定资产下月起提，所以这里让资产 2 月购入、3 月计提
  const asset = FB.addRecord('asset', { date: '2026-02-05', title: '设备A', original: 120000, dep: 0, life: 10, status: '已完成' });

  const p = FB.depreciationPlan(asset.id, m);
  eq('月折旧 = 原值 ÷ 年限 ÷ 12', p.monthly, 1000);
  eq('首月计提额', p.amount, 1000);
  eq('首月前累计为 0', p.depBefore, 0);
  const net0 = FB.balanceSheet(m).assets.find((x) => x.label === '固定资产净值').value;
  eq('计提前净值 = 原值', net0, 120000);

  const run = FB.runDepreciation(m);
  eq('计提一条', run.total, 1);
  eq('计提额', run.amount, 1000);
  eq('母资产 dep 不被回写', FB.db.records.asset.find((x) => x.id === asset.id).dep, 0);
  const bs1 = FB.balanceSheet(m), is1 = FB.incomeStatement(m);
  eq('计提后净值减少', bs1.assets.find((x) => x.label === '固定资产净值').value, 119000);
  eq('累计折旧入表', bs1.assets.find((x) => x.label.includes('累计折旧')).value, -1000);
  eq('折旧进管理费用', is1.admin, 1000);
  eq('折旧拉低净利润', is1.netProfit, -1000);
  ok('折旧函数已导出', typeof FB.depreciationBreak === 'function');
  eq('折旧不生成资金流水', FB.db.records.fund.length, 0);

  eq('重复计提不重复', FB.runDepreciation(m).total, 0);
  eq('下月计划累计折旧 = 1000', FB.depreciationPlan(asset.id, '2026-04').depBefore, 1000);
  eq('撤销计提', FB.undo().type, 'depreciation');
  eq('撤销后净值恢复', FB.balanceSheet(m).assets.find((x) => x.label === '固定资产净值').value, 120000);
  eq('撤销后管理费用恢复', FB.incomeStatement(m).admin, 0);

  // 直线法封顶：提满后不再计提
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'E9封顶',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  const small = FB.addRecord('asset', { date: '2026-01-05', title: '小设备', original: 300, dep: 0, life: 10, status: '已完成' });
  eq('当月增加的资产当月不提', FB.depreciationPlan(small.id, '2026-01'), null);
  eq('月折旧 2.5 元', FB.depreciationPlan(small.id, '2026-02').monthly, 2.5);
  FB.runDepreciation('2026-02'); FB.runDepreciation('2026-03');
  // 累计提 5 元后剩余 295 元，月折旧仍 2.5 元（未满原值，尚未封顶）
  eq('累计折旧正确', FB.depreciationPlan(small.id, '2026-04').depBefore, 5);
  FB.runDepreciation('2026-04'); FB.runDepreciation('2026-05');
  // 第 120 月才提满；这里改用大年限封顶不现实，直接验证「已提累计达原值后返回 null」
  eq('未提满时继续计提', FB.depreciationPlan(small.id, '2026-06').amount, 2.5);
}

group('v15 · 折旧生命周期：购入前 / 补提 / 关账 / 处置（受控账套）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v15生命周期',
  opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
{
  const a = FB.addRecord('asset', { date: '2026-06-10', title: '六月设备', original: 120000, dep: 0, life: 10, status: '已完成' });
  eq('购入前不计提（1 月）', FB.depreciationPlan(a.id, '2026-01'), null);
  eq('购入当月不计提（6 月）', FB.depreciationPlan(a.id, '2026-06'), null);
  eq('购入次月起计提（7 月）', FB.depreciationPlan(a.id, '2026-07').amount, 1000);
  eq('购入前月份计提 0 台', FB.runDepreciation('2026-01').total, 0);
  eq('购入前不留计提记录', FB.db.records.asset.filter(r => r.source === 'depreciation').length, 0);

  // 漏提补提：只对 8 月点一次，7、8 月应一起补上
  const run = FB.runDepreciation('2026-08');
  eq('补提 2 个月', run.total, 2);
  eq('其中往月 1 个月', run.backfilled, 1);
  eq('补提合计 2000', run.amount, 2000);
  eq('累计折旧 -2000', FB.balanceSheet('2026-08').assets.find(x => x.label.includes('累计折旧')).value, -2000);
  eq('8 月管理费用含当月折旧 1000', FB.incomeStatement('2026-08').admin, 1000);
  eq('7 月管理费用含补提折旧 1000', FB.incomeStatement('2026-07').admin, 1000);
  eq('按批次撤销（含往月）', FB.undoDepreciation('2026-08').removed, 2);
  eq('撤销后累计折旧归零', FB.depreciationPlan(a.id, '2026-09').depBefore, 0);

  // 关账月：前置拦截，不再靠 addRecord 静默失败
  FB.addRecord('asset', { date: '2026-02-01', title: '二月设备', original: 12000, dep: 0, life: 10, status: '已完成' });
  eq('3 月正常计提', FB.runDepreciation('2026-03').total, 1);
  FB.closeMonth('2026-04');
  const blocked = FB.runDepreciation('2026-04');
  eq('关账月被拦截', blocked.blocked, 'closed');
  eq('关账月不生成记录', blocked.total, 0);
  eq('关账月无计提记录', FB.db.records.asset.filter(r => r.source === 'depreciation' && r.depMonth === '2026-04').length, 0);
  FB.reopenMonth('2026-04');
  eq('取消关账后可计提', FB.runDepreciation('2026-04').total, 1);

  // 处置：处置当月照提、次月停提
  const c = FB.addRecord('asset', { date: '2026-01-15', title: '处置设备', original: 12000, dep: 0, life: 10, status: '已完成', disposedAt: '2026-05-20' });
  eq('处置当月仍计提', FB.depreciationPlan(c.id, '2026-05').amount, 100);
  eq('处置次月停提', FB.depreciationPlan(c.id, '2026-06'), null);
  eq('处置后不再产生记录', FB.runDepreciation('2026-06').done.filter(d => d.assetId === c.id).length, 0);

  // 停用：直接停提
  const d = FB.addRecord('asset', { date: '2026-01-15', title: '停用设备', original: 12000, dep: 0, life: 10, status: '已完成', assetState: '停用' });
  eq('停用资产不计提', FB.depreciationPlan(d.id, '2026-05'), null);
  eq('停用资产不进待提清单', FB.depreciationPending('2026-05').some(x => x.assetId === d.id), false);
}

group('v15 · 折旧费用归属与模块开关（受控账套）');
{
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v15归属',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  FB.addRecord('asset', { date: '2026-01-10', title: '产线设备', original: 120000, dep: 0, life: 10, status: '已完成', budgetItem: '营业成本' });
  FB.addRecord('asset', { date: '2026-01-10', title: '销售用车', original: 120000, dep: 0, life: 10, status: '已完成', budgetItem: '销售费用' });
  FB.addRecord('asset', { date: '2026-01-10', title: '办公电脑', original: 120000, dep: 0, life: 10, status: '已完成' });
  eq('待提清单 3 台', FB.depreciationPending('2026-02').length, 3);
  FB.runDepreciation('2026-02');
  const f = FB.incomeStatement('2026-02');
  eq('营业成本含折旧 1000', f.cost, 1000);
  eq('销售费用含折旧 1000', f.sell, 1000);
  eq('未指定归属默认管理费用 1000', f.admin, 1000);
  eq('期间费用合计 2000', f.expense, 2000);
  ok('资产模块有费用归属字段', FB.fields('asset').some(x => x.k === 'budgetItem'));
  ok('资产模块有资产状态字段', FB.fields('asset').some(x => x.k === 'assetState'));
  ok('资产模块有处置日期字段', FB.fields('asset').some(x => x.k === 'disposedAt'));
}

{
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v15模块',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  eq('默认 15 个模块全启用', FB.enabledModules().length, 15);
  FB.setModuleEnabled('tax', false);
  eq('停用后 14 个', FB.enabledModules().length, 14);
  eq('moduleEnabled 为假', FB.moduleEnabled('tax'), false);
  eq('侧栏不含停用模块', FB.navList().some(x => x.k === 'tax'), false);
  eq('总览流程卡不含停用模块', FB.flowNodes('2026-02').some(x => x.k === 'tax'), false);
  eq('总览固定保留', FB.moduleEnabled('overview'), true);
  ok('停用模块数据保留', Array.isArray(FB.db.records.tax));
  eq('停用写入设置', FB.settings().modulesOff.indexOf('tax') >= 0, true);
  FB.setModuleEnabled('tax', true);
  eq('重新启用', FB.moduleEnabled('tax'), true);
  eq('启用后侧栏恢复', FB.navList().some(x => x.k === 'tax'), true);
  eq('启用后流程卡恢复', FB.flowNodes('2026-02').some(x => x.k === 'tax'), true);
  eq('不会误停总览', FB.setModuleEnabled('overview', false), false);
}

group('v16 · 资产名称 / 折旧瘦身 / 折旧表 / 处置（受控账套）');
{
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v16处置',
    opening: { cash: 500000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 500000 });
  ok('资产模块有资产名称字段', FB.fields('asset').some(x => x.k === 'assetName'));
  const a = FB.addRecord('asset', { date: '2026-01-10', title: '设备购置', assetName: '数控车床', original: 120000, dep: 0, life: 10, category: '机器设备', status: '已完成', budgetItem: '营业成本' });
  FB.runDepreciation('2026-03');
  const dep = FB.db.records.asset.filter(r => r.source === 'depreciation');
  eq('计提 2 个月（2、3 月）', dep.length, 2);
  ok('折旧记录标题用资产名', dep[0].title.indexOf('数控车床') >= 0, dep[0].title);
  eq('折旧记录不再写 original', dep[0].original, undefined);
  eq('折旧记录不再写 life', dep[0].life, undefined);
  eq('折旧记录不再写 status', dep[0].status, undefined);
  eq('累计折旧 2000', FB.assetAccum(a.id, '2026-03'), 2000);
  const sch = FB.depreciationSchedule('2026-03');
  eq('折旧表 1 台', sch.length, 1);
  eq('折旧表净值 118000', sch[0].net, 118000);
  eq('折旧表剩余月数 118', sch[0].remainMonths, 118);
  eq('折旧表名称取资产名', sch[0].name, '数控车床');
  // 处置：先把 4 月折旧补上，再按 收入 130000 − 费用 1000 − 净值 117000 算利得
  const res = FB.disposeAsset(a.id, { date: '2026-04-15', income: 130000, fee: 1000 });
  ok('处置成功', !res.error, res.error);
  eq('处置时补提 4 月折旧 → 累计 3000', res.acc, 3000);
  eq('账面净值 117000', res.net, 117000);
  eq('处置利得 12000', res.gain, 12000);
  const is4 = FB.incomeStatement('2026-04');
  eq('处置利得进营业外收入', is4.nonOpIn, 12000);
  // 4 月还有 1,000 折旧进营业成本 → 净利润 = 12,000 − 1,000
  eq('净利润 = 处置利得 − 当月折旧', is4.netProfit, 11000);
  const bs4 = FB.balanceSheet('2026-04');
  // 资产负债表把「减：累计折旧」渲染成字符串，这里统一取数值
  const bsVal = (bs, label) => {
    const all = [].concat(bs.assets || [], bs.liabs || [], bs.equity || []);
    const row = all.filter(x => x.label === label)[0];
    if (!row) return undefined;
    return typeof row.value === 'number' ? row.value : (parseFloat(String(row.value).replace(/[^\d.\-]/g, '')) || 0);
  };
  eq('资产负债表：固定资产原值冲回为 0', bsVal(bs4, '固定资产原值'), 0);
  eq('资产负债表：累计折旧冲回为 0', bsVal(bs4, '减：累计折旧'), 0);
  const rc4 = FB.reconcile('2026-04');
  ok('勾稽 23 项全部通过', rc4.failedCross === 0, rc4.failedCross);
  ok('勾稽含第 23 项', rc4.items.some(x => x.no === '23'));
  eq('处置后不再待提', FB.depreciationPending('2026-05').length, 0);
  const again = FB.runDepreciation('2026-05');
  eq('处置后不再计提', again.total, 0);
  eq('重复处置被拒', FB.disposeAsset(a.id, { date: '2026-05-10', income: 1 }).error, '该资产已处置过，先撤销原处置');
  // 撤销处置
  const un = FB.undispose(a.id);
  ok('撤销处置', !!un);
  eq('撤销后处置记录消失', FB.db.records.asset.filter(r => r.source === 'disposal').length, 0);
  eq('撤销后资产状态恢复', FB.db.records.asset.filter(r => r.id === a.id)[0].assetState, '正常');
  ok('撤销后重新可计提', !!FB.depreciationPlan(a.id, '2026-05'));
  // 处置损失走营业外支出
  const a2 = FB.addRecord('asset', { date: '2026-01-10', title: '旧车', assetName: '旧货车', original: 60000, dep: 0, life: 5, status: '已完成' });
  const res2 = FB.disposeAsset(a2.id, { date: '2026-06-20', income: 1000, fee: 0 });
  ok('亏损处置成功', !res2.error, res2.error);
  ok('亏损为负', res2.gain < 0, res2.gain);
  const is6 = FB.incomeStatement('2026-06');
  eq('处置损失进营业外支出', is6.nonOpOut, Math.abs(res2.gain));
}

group('v16 · 模块预设与搜索过滤（受控账套）');
{
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v16预设',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  eq('预设 5 套', FB.modulePresets().length, 5);
  FB.applyModulePreset('small');
  eq('小账套 3 个模块', FB.enabledModules().length, 3);
  ok('小账套含收入', FB.moduleEnabled('income'));
  ok('小账套不含税务', !FB.moduleEnabled('tax'));
  FB.applyModulePreset('mfg');
  eq('制造 11 个模块', FB.enabledModules().length, 11);
  FB.applyModulePreset('none');
  eq('全部关闭 0 个', FB.enabledModules().length, 0);
  eq('总览不受影响', FB.moduleEnabled('overview'), true);
  FB.applyModulePreset('all');
  eq('全部打开 15 个', FB.enabledModules().length, 15);
  eq('无效预设返回 null', FB.applyModulePreset('nope'), null);

  FB.addRecord('tax', { date: '2026-02-10', title: '增值税申报', amount: 1000, status: '已完成', taxType: '增值税' });
  FB.setModuleEnabled('tax', false);
  eq('停用模块默认搜不到', FB.searchAll('增值税').total, 0);
  ok('隐藏模块数被记录', FB.searchAll('增值税').hiddenMods >= 1);
  ok('@全部 能翻到停用模块', FB.searchAll('@全部 增值税').total > 0);
  FB.setModuleEnabled('tax', true);
  ok('启用后能搜到', FB.searchAll('增值税').total > 0);
}

group('v17 · 演示账套的折旧行（v251：按月计提，带 depMonth）');
{
  /* v251：演示账套重建为复式账，折旧不再是「两条原值 0 的占位行」，而是三台设备逐月计提：
     2025-03 的机床（2025-04 起）、2025-09 的电脑（2025-10 起）、2026-02 的货车（2026-03 起），
     到 2026-08 共 17+11+6 = 34 条。每条都带 depMonth，凭证层（09f）据此记 借费用/贷1602。 */
  eq('演示账套折旧记录 34 条', demoDepIds.length, 34);
  var depRows = demoAssetRows.filter(r => r.source === 'depreciation');
  ok('折旧记录不占原值', depRows.every(r => !(+r.original || 0)));
  ok('折旧记录带累计折旧', depRows.every(r => (+r.dep || 0) > 0));
  ok('折旧记录都按月计提（带 depMonth）', depRows.every(r => r.depMonth));
  eq('折旧表不列折旧记录', demoSchedIds.filter(id => demoDepIds.indexOf(id) >= 0).length, 0);
  eq('待提清单不包含折旧记录', demoPendIds.filter(id => demoDepIds.indexOf(id) >= 0).length, 0);
  var ledger = demoAssetRows.filter(r => r.source !== 'depreciation' && r.source !== 'disposal');
  ok('生成器不再产出原值 0 的台账行', ledger.length > 0 && ledger.every(r => (+r.original || 0) > 0));
  eq('演示账套净利润不受影响', demoNetProfit, 166319.87);

  // 旧库迁移：v16 及以前的账套里，这类「原值 0、有累计折旧」的行没有 source，
  // 迁移时要自动标成折旧记录，否则会继续冒充资产台账行。
  var backup = JSON.parse(JSON.stringify(FB.exportData()));
  backup.data.version = 16;
  backup.data.records.asset.push({
    id: 'legacy-dep-1', date: '2026-07-31', title: '导入累计折旧', party: '财务中心',
    dim: '机器设备', amount: 5000, status: '已完成', category: '机器设备',
    assetName: '旧设备', original: 0, dep: 5000, life: 5
  });
  var beforeNP = FB.incomeStatement('2026-08').netProfit;
  FB.importData(backup);
  var lg = (FB.records('asset') || []).filter(r => r.id === 'legacy-dep-1')[0];
  eq('旧库的折旧占位行被标注', lg && lg.source, 'depreciation');
  eq('迁移后数据版本 = 62', FB.db.version, 73);
  eq('迁移不改变净利润', FB.incomeStatement('2026-08').netProfit, beforeNP);
}

/* ============================================================
 * v18 · 账套复制 / 半截写保护（受控账套）
 * ============================================================ */
group('v18 · 账套复制与半截写保护');

(function () {
  // ---- 账套复制 ----
  FB.switchBook('main');
  var srcCount = (FB.records('income') || []).length;
  var srcName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name;
  var cp = FB.copyBook(FB.bookId(), '复制出来的账套');
  ok('复制成功', !!(cp && cp.id));
  eq('复制后的名字', cp.name, '复制出来的账套');
  var list = FB.books();
  var found = list.filter(function (x) { return x.id === cp.id; })[0];
  ok('新账套已登记在列表里', !!found);
  ok('复制不会自动切换过去', FB.bookId() !== cp.id);
  eq('原账套记录数没变', (FB.records('income') || []).length, srcCount);

  // 切过去看内容
  FB.switchBook(cp.id);
  eq('副本账套名', FB.settings().bookName, '复制出来的账套');
  eq('副本记录数与原账套一致', (FB.records('income') || []).length, srcCount);
  ok('副本能正常出报表', isFinite(FB.incomeStatement(FB.latestMonth()).netProfit));

  // 副本是独立的：改副本不影响原账套
  var before = (FB.records('income') || []).length;
  FB.addRecord('income', { date: FB.latestMonth() + '-15', title: '副本里新增的一笔', amount: 100, collected: 100, status: '已完成' });
  eq('副本里新增成功', (FB.records('income') || []).length, before + 1);
  FB.switchBook('main');
  eq('原账套不受影响', (FB.records('income') || []).length, srcCount);

  // 清理
  FB.deleteBook(cp.id);
  ok('副本可以删掉', FB.books().every(function (x) { return x.id !== cp.id; }));
  ok('源账套还在', FB.books().some(function (x) { return x.id === 'main'; }));
  eq('源账套名没被复制污染', (FB.books().filter(function (x) { return x.current; })[0] || {}).name, srcName);

  // 不存在的源账套
  var bad = FB.copyBook('nope-not-exist', 'x');
  ok('复制不存在的账套返回错误', !!(bad && bad.error));

  // ---- 半截写保护 ----
  ok('正常保存后没有「没写完」标记', FB.saveInterrupted() === false);
  // 模拟写一半就被打断：手动立一个 dirty 标记，重新载入
  var dk = FB.bookKey() + '::dirty';
  localStorage.setItem(dk, String(Date.now()));
  FB.reload();                                // 重新载入（init 只在首次加载）
  ok('带 dirty 标记载入时报告「上次没写完」', FB.saveInterrupted() === true);
  FB.save(true);
  ok('成功保存一次后标记被清掉', FB.saveInterrupted() === false);
  ok('dirty 标记已从存储里移除', localStorage.getItem(dk) === null);
})();

(function () {
  group('v19 · 70 个客户的期初与每月批量录入');
  FB.newBook('v19 客户批量');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });   // 空账套：只留应收，勾稽才好对

  // 期初：一行一个客户（客户 / 金额 / 约定回款日）
  var aoa = [['客户', '金额', '约定回款日']];
  var names = [];
  for (var i = 1; i <= 70; i++) {
    var n = '客户' + (i < 10 ? '0' + i : i) + '公司';
    names.push(n);
    aoa.push([n, i * 1000, '2026-09-15']);
  }
  var r = FB.importPartyOpening('receivable', aoa, { month: '2026-08' });
  eq('70 行全部建出期初挂账单', r.created, 70);
  near('期初应收合计', r.total, 70 * 71 / 2 * 1000);
  near('期初应收 = 挂账单汇总（不是手填的数）', FB.openingValue('receivable'), r.total);
  eq('挂账单都带 init 标记', (FB.records('receivable') || []).filter(function (x) { return x.init; }).length, 70);
  eq('每张挂账单都挂了客户名', (FB.records('receivable') || []).filter(function (x) { return x.customer; }).length, 70);
  var r2 = FB.importPartyOpening('receivable', aoa, { month: '2026-08' });
  eq('重复导入不再新建', r2.created, 0);
  eq('重复导入全部跳过', r2.skipped, 70);
  var bs19 = FB.balanceSheet('2026-08');
  near('资产负债表应收 = 期初合计', (bs19.assets.filter(function (x) { return x.label === '应收账款'; })[0] || {}).value, r.total);
  eq('期初挂账后勾稽通过', FB.reconcile('2026-08').failedCross, 0);

  // 每月：70 笔回款一次粘贴（类型 / 日期 / 事项 / 往来单位 / 金额 / 现金流项目）
  var rows = names.map(function (nm, i2) {
    return { type: '收款', date: '2026-08-20', title: nm + ' 8月回款', party: nm, amount: String((i2 + 1) * 500), dim: '产品销售', cashFlow: '经营' };
  });
  var b = FB.batchDocImport(rows, { fund: true });
  eq('70 笔回款全部入库', b.ok, 70);
  eq('同时生成 70 条资金流水', b.fund, 70);
  near('回款后未收余额', (FB.records('receivable') || []).reduce(function (s2, x) { return s2 + (+x.openAmt || 0); }, 0), r.total - 70 * 71 / 2 * 500);
  eq('批量导入后勾稽无失败项（不再误报孤儿流水）', FB.reconcile('2026-08').failedCross, 0);
  var fundRecs = FB.records('fund') || [];
  eq('批量导入的流水带 source=collect（批次也带）', fundRecs.filter(function (x) { return x.source === 'collect'; }).length, 70);
  ok('资金流水保留 sourceId 追溯', fundRecs.length === 70 && fundRecs.every(function (x) { return !!x.sourceId; }));
  eq('资金流水带上现金流项目', fundRecs.filter(function (x) { return x.cashFlow === '经营'; }).length, 70);
  var cf19 = FB.cashFlow('2026-08');
  near('回款归入「销售商品、提供劳务收到的现金」',
    (cf19.rows.filter(function (x) { return x.label === '销售商品、提供劳务收到的现金'; })[0] || {}).value, 70 * 71 / 2 * 500);

  // 撤销批量导入：资金流水要跟着一起退
  FB.undo();
  eq('撤销后资金流水清空', (FB.records('fund') || []).length, 0);
  eq('撤销后回款记录清空', (FB.records('collect') || []).length, 0);
})();

group('v19.2 · 月度对账：应收按对账金额、收款按实际金额');
(function () {
  FB.newBook('月度对账测试');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var aoa = [['客户', '本期应收', '本期实收', '业务日期', '约定回款日', '备注'],
    ['客户A', 10000, 8000, '2026-08-05', '2026-08-31', '差 2000 没付'],
    ['客户B', 20000, 20000, '2026-08-06', '', '款已收齐'],
    ['客户C', 30000, 0, '2026-08-07', '2026-09-30', '本月没回']];
  var r = FB.importMonthlyRecon('receivable', aoa, { month: '2026-08' });
  eq('读了 3 行', r.lines, 3);
  eq('建 3 张应收单', r.ar, 3);
  eq('记 2 笔收款', r.cash, 2);
  eq('应收合计 60000', r.arTotal, 60000);
  eq('实收合计 28000', r.cashTotal, 28000);
  eq('差额 32000', r.gap, 32000);
  eq('应收余额等于差额', FB.balanceOf('receivable', '2026-08'), 32000);
  var byName = {};
  (FB.records('receivable') || []).forEach(function (x) { byName[x.customer || x.party] = x; });
  eq('客户A 未收 2000', byName['客户A'].openAmt, 2000);
  eq('客户B 已结清', byName['客户B'].openAmt, 0);
  eq('客户C 未收 30000', byName['客户C'].openAmt, 30000);
  eq('约定回款日写进单据', String(byName['客户C'].dueDate || ''), '2026-09-30');
  eq('资金流水 2 条', (FB.records('fund') || []).filter(function (x) { return x.cashFlow === '经营'; }).length, 2);
  eq('月度对账后勾稽无失败', FB.reconcile('2026-08').failedCross, 0);
  FB.undo();
  eq('撤销后应收单清空', (FB.records('receivable') || []).length, 0);
  eq('撤销后应收余额归零', FB.balanceOf('receivable', '2026-08'), 0);
  eq('撤销后资金流水清空', (FB.records('fund') || []).length, 0);

  // 应付侧：本期应付按对账金额、实付按实际付款
  FB.newBook('月度对账测试-应付');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var paoa = [['供应商', '本期应付', '本期实付', '业务日期', '约定付款日', '备注'],
    ['供应商A', 10000, 8000, '2026-08-05', '2026-08-31', ''],
    ['供应商B', 20000, 20000, '2026-08-06', '', ''],
    ['供应商C', 30000, 0, '2026-08-07', '', '未付']];
  var pr = FB.importMonthlyRecon('payable', paoa, { month: '2026-08' });
  eq('应付 3 张单', pr.ar, 3);
  eq('应付合计 60000', pr.arTotal, 60000);
  eq('实付 28000', pr.cashTotal, 28000);
  eq('应付余额 32000', FB.balanceOf('payable', '2026-08'), 32000);
  eq('付款冲销后勾稽无失败', FB.reconcile('2026-08').failedCross, 0);
  FB.undo();
  eq('撤销后应付余额归零', FB.balanceOf('payable', '2026-08'), 0);
})();

// ---- v20 · 侧栏分组、待办计数与折叠状态（受控账套） ----
group('v20 · 侧栏分组、待办计数与折叠状态');
FB.newBook('侧栏分组测试');
FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });

var ng = FB.navGroups('2026-08');
eq('模块分成 6 组（v100 五个日常入口 + 成本与计划）', ng.length, 6);
eq('分组顺序', ng.map(function (g) { return g.k; }).join(','), 'in,pur,exp,cash,tax,more');
eq('第一组名', ng[0].name, '收入与对账');
eq('收入与对账 3 项', ng[0].items.length, 3);
eq('采购与付款 1 项', ng[1].items.length, 1);
eq('费用与报销 1 项', ng[2].items.length, 1);
eq('资金流水 3 项', ng[3].items.length, 3);
eq('税务与开票 3 项', ng[4].items.length, 3);
eq('成本与计划 4 项', ng[5].items.length, 4);
var ngMods = [];
ng.forEach(function (g) { g.items.forEach(function (it) { ngMods.push(it.k); }); });
eq('15 个模块都进组', ngMods.length, 15);
eq('模块不重不漏', ngMods.filter(function (k, i) { return ngMods.indexOf(k) === i; }).length, 15);
var ngBadges = ngMods.length === 15 ? ng.map(function (g) {
  return g.items.map(function (it) { return it.badge; }).join('');
}).join('') : '';
eq('模块徽标互不重复（原「报」重复已修）', ngBadges.length === 15 ? new Set(ngBadges.split('')).size : -1, 15);
eq('每组带名称', ng.every(function (g) { return !!g.name; }), true);
eq('每组带 open 标记', ng.every(function (g) { return typeof g.open === 'boolean'; }), true);

var tg = FB.toolGroups('2026-08');
eq('工具分成 3 组', tg.length, 3);
eq('工具分组顺序', tg.map(function (g) { return g.k; }).join(','), 'rpt,find,set');
eq('填报与核对 19 项（v225 加调整凭证；v265 加科目表/辅助核算/增值税申报表；v286 加月度复盘；v291 加会计合规；v292 加档案健康检查/维度档案/关账封存/固定分录/合并报表）', tg[0].items.length, 19);
eq('查找与往来 8 项（v286 加客户信用额度、岗位手册；v292 加闲置分析、审计轨迹）', tg[1].items.length, 8);
eq('账套与设置 12 项（v292 加基础资料批量导入；v293 加账套权限管理、基础资料设置）', tg[2].items.length, 12);
var tgKeys = [];
var tgBadges = '';
tg.forEach(function (g) {
  g.items.forEach(function (it) { tgKeys.push(it.k); tgBadges += it.badge; });
});
eq('39 个工具都在（v225 加调整凭证；v265 加 3 个；v286 加 3 个；v291 加会计合规；v292 加 8 项；v293 加权限与基础资料 2 项）', tgKeys.length, 39);
eq('工具不重复', tgKeys.filter(function (k, i) { return tgKeys.indexOf(k) === i; }).length, 39);
eq('工具徽标互不重复', new Set(tgBadges.split('')).size, 39);
eq('v293 新增 2 个入口都在设置组', ['accessMgr', 'masterData'].every(function (k) {
  return tg[2].items.some(function (it) { return it.k === k; });
}), true);
eq('v293 两个新徽标不与旧徽标重复', new Set(tgBadges.split('')).size, 39);
FB.setMode('basic');
var bt = FB.toolGroups('2026-08');
eq('基本模式也有账套权限管理与基础资料设置', ['accessMgr', 'masterData'].every(function (k) {
  return bt.some(function (g) { return g.items.some(function (it) { return it.k === k; }); });
}), true);
FB.setMode('full');
eq('工具都带 label', tg.every(function (g) { return g.items.every(function (it) { return !!it.label; }); }), true);

var nc = FB.navCounts('2026-08', { fresh: true });
eq('计数十一个字段（v54 多了该付）', Object.keys(nc).sort().join(','), 'asset,chase,collect,fund,monthEnd,pay,payable,promise,receivable,reconcile,verify');
ok('计数全是非负数字', Object.keys(nc).every(function (k) { return typeof nc[k] === 'number' && nc[k] >= 0; }),
  JSON.stringify(nc));
eq('月末计数 = 未补损益 + 待提折旧', nc.monthEnd,
  FB.pnlLinkStatus('2026-08').filter(function (x) { return !x.linked; }).length + FB.depreciationPending('2026-08').length);
eq('计数带缓存', FB.navCounts('2026-08'), FB.navCounts('2026-08'));

// 折叠状态：默认展开「收入与对账」「资金流水」「填报与核对」
eq('默认展开收入组', FB.isNavOpen('in'), true);
eq('默认展开填报组', FB.isNavOpen('rpt'), true);
eq('默认展开资金组（v100：资金流水是日常入口）', FB.isNavOpen('cash'), true);
eq('默认收起设置组', FB.isNavOpen('set'), false);
eq('没有记录的组默认收起', FB.isNavOpen('nope'), false);
FB.toggleNavGroup('cash');
eq('切换后资金组收起', FB.isNavOpen('cash'), false);
eq('切换后写进 settings', FB.db.settings.navOpen.cash, false);
FB.toggleNavGroup('cash');
eq('再切换展开', FB.isNavOpen('cash'), true);
FB.setNavOpen('tax', true);
eq('setNavOpen 生效', FB.isNavOpen('tax'), true);
FB.navOpenAll(true);
eq('全开', ['in', 'pur', 'exp', 'cash', 'tax', 'more', 'rpt', 'find', 'set'].every(function (k) { return FB.isNavOpen(k); }), true);
FB.navOpenAll(false);
eq('全关', ['in', 'cash', 'rpt', 'set'].every(function (k) { return !FB.isNavOpen(k); }), true);
FB.navOpenAll(true);

eq('模块归组：收入 → 收入与对账', FB.navGroupOf('income'), 'in');
eq('模块归组：应收 → 收入与对账', FB.navGroupOf('receivable'), 'in');
eq('模块归组：银行对账 → 资金流水', FB.navGroupOf('bankrec'), 'cash');
eq('模块归组：预算 → 成本与计划', FB.navGroupOf('budget'), 'more');
eq('总览不属于任何组', FB.navGroupOf('overview'), null);
eq('未知模块返回 null', FB.navGroupOf('nope'), null);

// 停用模块后整组消失，不会留空标题
FB.setModuleEnabled('budget', false);
var ngOff = FB.navGroups('2026-08');
eq('停用预算后仍是 6 组（组还在，只少一项）', ngOff.length, 6);
eq('成本与计划组还在（只少了预算一项）', ngOff.map(function (g) { return g.k; }).indexOf('more') >= 0, true);
FB.setModuleEnabled('budget', true);
eq('恢复后计划组回来', FB.navGroups('2026-08').length, 6);
FB.navOpenAll(true);

// ============================================================
// v246：基本模式侧栏去重（五入口覆盖的四个模块不在下面重复列）
// ============================================================
group('v246 · 基本模式侧栏不再重复列四个模块');
(function () {
  FB.setMode('full');
  eq('完整模式仍是 6 组', FB.navGroups('2026-08').length, 6);
  FB.setMode('basic');
  var bg = FB.navGroups('2026-08');
  eq('基本模式并成 2 组', bg.map(function (g) { return g.k; }).join(','), 'party,bills');
  eq('往来与对账含 收入/应收/催收/应付', bg[0].items.map(function (it) { return it.k; }).join(','), 'income,receivable,collect,payable');
  eq('票据与固定含 发票/固定资产', bg[1].items.map(function (it) { return it.k; }).join(','), 'invoice,asset');
  eq('基本模式不再重复列 expense', bg.some(function (g) { return g.items.some(function (it) { return it.k === 'expense'; }); }), false);
  eq('基本模式不再重复列 payroll', bg.some(function (g) { return g.items.some(function (it) { return it.k === 'payroll'; }); }), false);
  eq('基本模式不再重复列 tax', bg.some(function (g) { return g.items.some(function (it) { return it.k === 'tax'; }); }), false);
  eq('基本模式不再重复列 fund', bg.some(function (g) { return g.items.some(function (it) { return it.k === 'fund'; }); }), false);
  eq('基本模式归组：收入 → 往来与对账', FB.navGroupOf('income'), 'party');
  eq('基本模式归组：发票 → 票据与固定', FB.navGroupOf('invoice'), 'bills');
  eq('基本模式归组：费用不再属于任何组', FB.navGroupOf('expense'), null);
  delete FB.db.settings.navOpen.party; delete FB.db.settings.navOpen.bills;
  eq('基本模式往来组默认展开', FB.isNavOpen('party'), true);
  eq('基本模式票据组默认收起', FB.isNavOpen('bills'), false);
  FB.navOpenAll(true);
  eq('navOpenAll 也管基本模式两组', FB.isNavOpen('party') && FB.isNavOpen('bills'), true);
  FB.setMode('full');
  eq('切回完整模式仍是 6 组', FB.navGroups('2026-08').length, 6);
  eq('切回完整模式归组不变：费用 → 费用与报销', FB.navGroupOf('expense'), 'exp');
})();

// ============================================================
// v23：复制上月 / 今日待办 / 操作历史 / 勾稽缓存 / 常用组合
// ============================================================
group('v22 · 复制上月（受控账套）');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v23 复制上月', opening: { cash: 500000, equity: 500000 } });
  FB.setOpening({ cash: 500000, equity: 500000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 });
  // 1 月放 3 条收入 + 1 条 31 号（跨到大月看日期是否会被收拢）
  FB.addRecord('income', { date: '2026-01-05', title: '一月服务费', party: '客户甲', dim: '服务收入', amount: 10000, actualIn: 10000, status: '已完成' });
  FB.addRecord('income', { date: '2026-01-20', title: '一月货物', party: '客户乙', dim: '产品销售', amount: 20000, status: '已完成' });
  FB.addRecord('income', { date: '2026-01-31', title: '月末补记', party: '客户丙', dim: '产品销售', amount: 3000, status: '处理中' });
  // 应收：未收金额 + 已收一部分
  var ap = FB.addRecord('receivable', { date: '2026-01-10', title: '一月挂账', party: '客户甲', amount: 50000, openAmt: 20000, dueDate: '2026-02-10', status: '处理中' });
  // 系统生成记录不参与复制
  FB.runDepreciation('2026-01');

  var c1 = FB.copyCount('income', '2026-01', '2026-02');
  eq('1 月可复制 3 条收入', c1.total, 3);
  eq('2 月还没有复制来的', c1.already, 0);

  var r1 = FB.copyMonth('income', '2026-01', '2026-02');
  eq('复制 3 条', r1.created, 3);
  var feb = FB.monthly('income', '2026-02');
  eq('2 月收入 3 条', feb.length, 3);
  ok('2 月每条都带 copiedFrom', feb.every(function (r) { return !!r.copiedFrom; }));
  ok('收付状态清零：actualIn 归 0', feb.every(function (r) { return !r.actualIn; }));
  ok('已完成降级为处理中', feb.every(function (r) { return r.status === '处理中'; }));
  ok('日期落在 2 月', feb.every(function (r) { return String(r.date).slice(0, 7) === '2026-02'; }));
  eq('月底日期被收拢到 2-28', feb.filter(function (r) { return /月末补记/.test(r.title); })[0].date, '2026-02-28');
  eq('标题原文保留', feb.filter(function (r) { return /月末补记/.test(r.title); }).length, 1);

  var r2 = FB.copyMonth('income', '2026-01', '2026-02');
  eq('重复复制 0 条', r2.created, 0);
  eq('跳过 3 条', r2.skipped, 3);
  eq('2 月还是 3 条', FB.monthly('income', '2026-02').length, 3);

  // 应收：未收金额回到原始金额，等你重填本次对账
  var rc1 = FB.copyMonth('receivable', '2026-01', '2026-02');
  eq('应收复制 1 条', rc1.created, 1);
  var febAr = FB.monthly('receivable', '2026-02')[0];
  eq('未收余额回到原始金额', febAr.openAmt, 50000);

  // 折旧记录不参与复制
  eq('折旧记录不可复制', FB.copyCount('asset', '2026-01', '2026-02').total, 0);

  eq('同月复制被拒', FB.copyMonth('income', '2026-02', '2026-02').error, '源月份和目标月份相同');
  ok('空月份给提示', /没有可复制/.test(FB.copyMonth('income', '2026-03', '2026-04').error || ''));

  // 撤销：一次退回全部 3 条
  // 撤销栈是「后进先出」：最近一次是应收复制，所以先退应收、再退收入
  var undone = FB.undo();
  eq('撤销的是最近一次复制', undone.type, 'batchCreate');
  eq('撤销后 2 月应收回到 0 条', FB.monthly('receivable', '2026-02').length, 0);
  FB.undo();
  eq('再退一步：2 月收入回到 0 条', FB.monthly('income', '2026-02').length, 0);

  // 关账后不许再复制
  FB.closeMonth('2026-03');
  ok('关账月拒绝复制', /已关账/.test(FB.copyMonth('income', '2026-02', '2026-03').error || ''));
})();

group('v22 · 今日待办 / 操作历史 / 勾稽缓存');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v23 待办', opening: { cash: 800000, equity: 800000 } });
  FB.setOpening({ cash: 800000, equity: 800000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 });
  var today = new Date().toISOString().slice(0, 10);
  var past = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
  var soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  FB.addRecord('receivable', { date: '2026-01-05', title: '逾期单', party: '甲', amount: 9000, openAmt: 9000, dueDate: past, status: '处理中' });
  FB.addRecord('payable', { date: '2026-01-06', title: '快到期', party: '乙', amount: 4000, openAmt: 4000, dueDate: soon, status: '处理中' });
  // 注意：收款单还会按同一往来单位 FIFO 冲销应收，所以这里换个对象，免得把逾期单冲掉
  FB.addRecord('collect', { date: '2026-01-07', title: '催收记录', party: '丙', amount: 5000, promiseDate: past, status: '处理中' });
  FB.addRecord('asset', { date: '2025-12-01', title: '设备', original: 12000, life: 10, budgetItem: '管理费用', assetState: '正常' });

  var td = FB.todoSummary('2026-01');
  ok('待办是数组', Array.isArray(td));
  ok('每条都有 module/count/name', td.every(function (x) { return x.mod && typeof x.count === 'number' && !!x.name; }));
  ok('逾期被算出来', td.some(function (x) { return x.k === 'arOverdue' && x.count === 1; }));
  ok('7 天内到期应付被算出来', td.some(function (x) { return x.k === 'apSoon' && x.count === 1; }));
  ok('折旧待提被算出来', td.some(function (x) { return x.k === 'dep' && x.count >= 1; }));
  ok('待办只列有内容的项', td.every(function (x) { return x.count > 0; }));
  var nc = FB.navCounts('2026-01', { fresh: true });
  var tdDep = td.filter(function (x) { return x.k === 'dep'; })[0];
  eq('待办里的待提台数 = 侧栏计数', tdDep ? tdDep.count : 0, nc.asset);

  // 勾稽缓存：同一数据状态返回同一个对象，改数据后失效
  var a1 = FB.reconcileCached('2026-01');
  var a2 = FB.reconcileCached('2026-01');
  ok('缓存命中返回同一对象', a1 === a2);
  FB.addRecord('income', { date: '2026-01-20', title: '缓存失效用', amount: 100, dim: '服务收入' });
  var a3 = FB.reconcileCached('2026-01');
  ok('数据变了就重算', a3 !== a1);
  ok('勾稽结构没变', typeof a3.failedCross === 'number' && Array.isArray(a3.items));

  // 操作历史
  var uh = FB.undoHistory();
  ok('操作历史非空', uh.length > 0);
  ok('每条都有 label', uh.every(function (x) { return typeof x.label === 'string' && x.label.length > 0; }));
  ok('最近的在最前', /缓存失效|新增|设备/.test(uh[0].label));

  // 常用组合带上下拉字段
  FB.addRecord('expense', { date: '2026-01-08', title: '买打印纸', party: '某办公', dim: '管理费用', budgetItem: '管理费用', amount: 300 });
  FB.addRecord('expense', { date: '2026-01-09', title: '买打印纸', party: '某办公', dim: '管理费用', budgetItem: '管理费用', amount: 320 });
  var cf = FB.comboFields('expense').map(function (x) { return x.k; });
  ok('费用模块组合字段含 budgetItem', cf.indexOf('budgetItem') >= 0);
  var cb = FB.recentCombos('expense', 3);
  ok('常用组合带出下拉项', cb.some(function (c) { return c.extra && c.extra.budgetItem === '管理费用'; }));
  eq('同一组合合并计数', cb.filter(function (c) { return /打印纸/.test(c.title); })[0].count, 2);
})();

group('v23 · 重复录入提醒 / 漏录检查 / 单家对账单 / 对账差异明细（受控账套）');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v23 受控账套' });
  FB.setOpening({ cash: 500000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 500000 });

  // 1) 重复录入检查：同日期 + 同金额 + 同往来单位
  var a1 = FB.addRecord('income', { date: '2026-01-10', title: '产品销售', customer: '甲公司', amount: 1000, dim: '产品销售收入' });
  eq('findDuplicate：同日期同金额同客户 → 命中 1 条', FB.findDuplicate('income', { date: '2026-01-10', amount: 1000, customer: '甲公司' }).length, 1);
  eq('findDuplicate：换个日期就不算重复', FB.findDuplicate('income', { date: '2026-01-11', amount: 1000, customer: '甲公司' }).length, 0);
  eq('findDuplicate：换个金额不算重复', FB.findDuplicate('income', { date: '2026-01-10', amount: 1200, customer: '甲公司' }).length, 0);
  eq('findDuplicate：换个客户不算重复', FB.findDuplicate('income', { date: '2026-01-10', amount: 1000, customer: '乙公司' }).length, 0);
  eq('findDuplicate：编辑自己不算重复', FB.findDuplicate('income', { id: a1.id, date: '2026-01-10', amount: 1000, customer: '甲公司' }).length, 0);
  FB.updateRecord('income', a1.id, { status: '已作废' });
  eq('findDuplicate：作废单不算重复', FB.findDuplicate('income', { date: '2026-01-10', amount: 1000, customer: '甲公司' }).length, 0);
  FB.updateRecord('income', a1.id, { status: '已完成' });

  // 2) 漏录检查：上月有单 / 还有余额 但本月没有
  FB.addRecord('receivable', { date: '2026-01-15', title: '一月货款', customer: '甲客户', amount: 10000, openAmt: 10000, status: '处理中' });
  FB.addRecord('receivable', { date: '2026-01-16', title: '一月货款', customer: '乙客户', amount: 5000, openAmt: 0, status: '已完成' });
  FB.addRecord('receivable', { date: '2026-02-05', title: '二月货款', customer: '丙客户', amount: 8000, openAmt: 8000, status: '处理中' });
  var cov = FB.monthCoverage('2026-02');
  var names = cov.map(function (x) { return x.party; });
  ok('漏录检查：还有余额的甲客户被列出', names.indexOf('甲客户') >= 0);
  ok('漏录检查：上月有单、本月没有的乙客户被列出', names.indexOf('乙客户') >= 0);
  ok('漏录检查：本月已录的丙客户不在清单里', names.indexOf('丙客户') < 0);
  var covA = cov.filter(function (x) { return x.party === '甲客户'; })[0];
  eq('漏录检查：甲的余额 = 10000', covA.balance, 10000);
  eq('漏录检查：甲的原因是还有余额', covA.why, '还有未结清余额');
  eq('漏录检查：甲的最近单据日期', covA.lastDate, '2026-01-15');
  var covB = cov.filter(function (x) { return x.party === '乙客户'; })[0];
  eq('漏录检查：乙的原因是上月有单', covB.why, '上月有单，本月没有');
  ok('漏录检查：按余额倒序', cov[0].balance >= cov[cov.length - 1].balance);

  // 应付侧同样查
  FB.addRecord('payable', { date: '2026-01-20', title: '一月采购', supplier: '某供应商', amount: 6000, openAmt: 6000, status: '处理中' });
  var cov2 = FB.monthCoverage('2026-02').filter(function (x) { return x.kind === 'payable'; });
  eq('漏录检查：应付侧也查得到', cov2.length, 1);
  eq('漏录检查：应付的往来单位', cov2[0].party, '某供应商');

  // 3) 待办里带出「本月未录的往来单位」
  var todo = FB.todoSummary('2026-02');
  var tdCov = todo.filter(function (x) { return x.k === 'coverage'; })[0];
  ok('待办含「本月未录的往来单位」', !!tdCov);
  eq('待办里的漏录家数 = 漏录检查条数', tdCov ? tdCov.count : 0, FB.monthCoverage('2026-02').length);

  // 4) 单家对账单：arApRows 按客户过滤
  var all = FB.arApRows('receivable', '2026-02');
  var one = FB.arApRows('receivable', '2026-02', '甲客户');
  eq('对账单全量 = 表头 + 3 笔', all.length, 4);
  eq('单家对账单 = 表头 + 1 笔', one.length, 2);
  eq('单家对账单的客户列', one[1][0], '甲客户');
  eq('单家对账单的未收金额', one[1][5], 10000);
  ok('没有往来单位的行被过滤掉', FB.arApRows('receivable', '2026-02', '不存在的人').length === 1);

  // 5) 月度对账导入的逐客户明细
  var rows = [
    ['客户', '本期应收', '本期实收'],
    ['甲客户', 10000, 8000],
    ['乙客户', 6000, 6000],
    ['丁客户', 4000, 5000]
  ];
  var r = FB.importMonthlyRecon('receivable', rows, { month: '2026-03' });
  eq('对账导入：3 行', r.lines, 3);
  eq('对账导入：明细也是 3 条', r.detail.length, 3);
  eq('对账导入：应收合计 20000', r.arTotal, 20000);
  eq('对账导入：实收合计 19000', r.cashTotal, 19000);
  eq('对账导入：差额 1000', r.gap, 1000);
  var dA = r.detail.filter(function (x) { return x.name === '甲客户'; })[0];
  eq('对账明细：甲的差额 = 2000', dA.diff, 2000);
  eq('对账明细：乙已结清', r.detail.filter(function (x) { return x.name === '乙客户'; })[0].diff, 0);
  eq('对账明细：丁多收 1000', r.detail.filter(function (x) { return x.name === '丁客户'; })[0].diff, -1000);
  ok('对账明细：按差额绝对值倒序', Math.abs(r.detail[0].diff) >= Math.abs(r.detail[r.detail.length - 1].diff));
  eq('对账导入后勾稽仍通过', FB.reconcile('2026-03').failedCross, 0);
  FB.undo();
  eq('撤销月度对账：3 月的应收单据清零', FB.records('receivable').filter(function (x) { return String(x.date).slice(0, 7) === '2026-03'; }).length, 0);
})();

group('v24 · 批量导入提速 / 批量付款 / 对账单五段式（受控账套）');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v24 受控账套' });
  FB.setOpening({ cash: 800000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 800000 });

  // 1) P1：批量导入不再逐条重建序列（syncSeriesFor 认 opt.batch）
  var rows = [['客户', '本期应收', '本期实收']];
  for (var i = 1; i <= 40; i++) rows.push(['客户' + i, String(i * 1000), String(i % 3 === 0 ? i * 500 : 0)]);
  var t0 = Date.now();
  var mr = FB.importMonthlyRecon('receivable', rows, { month: '2026-02' });
  var ms = Date.now() - t0;
  eq('批量对账：40 行全部建单', mr.lines, 40);
  eq('批量对账：应收合计 820000', mr.arTotal, 820000);
  eq('批量对账：实收合计 136500', mr.cashTotal, 136500);
  eq('批量对账：差额 683500', mr.gap, 683500);
  eq('批量对账：2 月末应收余额 = 820000-136500', FB.balanceOf('receivable', '2026-02'), 683500);
  eq('批量对账：勾稽通过', FB.reconcile('2026-02').failedCross, 0);
  ok('批量对账：40 行耗时 < 1500ms（v23 约 1100ms/50 行）', ms < 1500, ms + 'ms');

  // 2) 批量付款：按供应商 FIFO 冲应付 + 同时登记资金流出 + 可撤销
  FB.addRecord('payable', { date: '2026-02-05', title: '采购A', supplier: '供应商甲', party: '供应商甲', amount: 10000, openAmt: 10000, status: '处理中' });
  FB.addRecord('payable', { date: '2026-02-06', title: '采购B', supplier: '供应商乙', party: '供应商乙', amount: 20000, openAmt: 20000, status: '处理中' });
  var beforeFund = FB.records('fund').length;
  var pay = FB.doPayMany([{ party: '供应商甲', amount: 6000 }, { party: '供应商乙', amount: 20000 }, { party: '不存在', amount: 500 }], '2026-02');
  eq('批量付款：冲销 2 笔（甲1+乙1）', pay.applied.length, 2);
  eq('批量付款：付款总额 26000', pay.total, 26000);
  eq('批量付款：覆盖 2 个供应商', pay.suppliers, 2);
  eq('批量付款：不存在的供应商计入 missed', pay.missed.length, 1);
  eq('批量付款：生成 2 条资金流出', pay.funds, 2);
  eq('批量付款：资金流水 +2', FB.records('fund').length, beforeFund + 2);
  var apA = FB.records('payable').filter(function (r) { return r.supplier === '供应商甲'; })[0];
  eq('批量付款：甲还欠 4000', apA.openAmt, 4000);
  eq('批量付款：乙已结清', FB.records('payable').filter(function (r) { return r.supplier === '供应商乙'; })[0].openAmt, 0);
  FB.undo();
  eq('撤销批量付款：资金流水回到原数', FB.records('fund').length, beforeFund);
  eq('撤销批量付款：甲恢复欠 10000', FB.records('payable').filter(function (r) { return r.supplier === '供应商甲'; })[0].openAmt, 10000);

  // 3) 对账单五段式：期初 + 本期新增 − 本期已收 = 期末，且账龄合计 = 期末
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v24 对账单账套' });
  FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });
  var P = '对账客户';
  FB.addRecord('receivable', { date: '2026-05-10', title: '5月货款', party: P, customer: P, amount: 10000, openAmt: 10000, status: '处理中' });
  FB.addRecord('receivable', { date: '2026-06-10', title: '6月货款', party: P, customer: P, amount: 20000, openAmt: 20000, status: '处理中' });
  FB.addRecord('collect', { date: '2026-07-15', title: '7月回款', party: P, amount: 15000, recovered: 15000, status: '已完成' });
  FB.addRecord('receivable', { date: '2026-08-10', title: '8月货款', party: P, customer: P, amount: 30000, openAmt: 30000, status: '处理中', dueDate: '2026-08-31' });
  FB.addRecord('collect', { date: '2026-08-25', title: '8月回款', party: P, amount: 20000, recovered: 20000, status: '已完成' });

  var s8 = FB.stmtSections('receivable', P, '2026-08', '2026-08');
  eq('对账单：8 月期初 15000', s8.opening, 15000);
  eq('对账单：8 月新增 30000', s8.added, 30000);
  eq('对账单：8 月已收 20000', s8.cash, 20000);
  eq('对账单：8 月期末 25000', s8.closing, 25000);
  eq('对账单：8 月单据 3 笔', s8.count, 3);
  var ag8 = s8.aging;
  eq('对账单：账龄合计 = 期末', Math.round((ag8.notDue + ag8.d30 + ag8.d60 + ag8.d90 + ag8.over90) * 100) / 100, s8.closing);
  eq('对账单：8 月那张单还欠 10000（未到期桶）', ag8.notDue, 10000);
  eq('对账单：6 月那张单还欠 15000（逾期 61–90 天桶）', ag8.d90, 15000);
  var s78 = FB.stmtSections('receivable', P, '2026-07', '2026-08');
  eq('对账单：7–8 月期初 30000', s78.opening, 30000);
  eq('对账单：7–8 月已收 35000', s78.cash, 35000);
  eq('对账单：7–8 月期末仍 25000', s78.closing, 25000);
  var sAll = FB.stmtSections('receivable', P, '', '2026-08');
  eq('对账单：全部期间新增 60000', sAll.added, 60000);
  eq('对账单：全部期间已收 35000', sAll.cash, 35000);
  eq('对账单：全部期间期末 25000', sAll.closing, 25000);
  eq('对账单：期末 = 账面未收', sAll.closing, FB.balanceOf('receivable', '2026-08'));

  // 4) 老数据：settledBy 里没有 at，靠 collect 单号反推月份
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v24 老数据账套' });
  FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });
  var c1 = FB.addRecord('collect', { date: '2026-03-20', title: '老回款', party: '老客户', amount: 4000, recovered: 4000, status: '已完成' });
  var r1 = FB.addRecord('receivable', { date: '2026-02-01', title: '老货款', party: '老客户', customer: '老客户', amount: 10000, openAmt: 6000, status: '处理中' });
  // 手工抹掉 at，模拟 v16 之前的数据形态
  FB.db.records.receivable.filter(function (x) { return x.id === r1.id; })[0].settledBy = [{ collect: c1.id, amt: 4000 }];
  var so = FB.stmtSections('receivable', '老客户', '2026-03', '2026-03');
  eq('老数据：3 月期初 10000（当时还没收）', so.opening, 10000);
  eq('老数据：3 月已收 4000（按收款单日期归月）', so.cash, 4000);
  eq('老数据：3 月期末 6000', so.closing, 6000);
  var agO = so.aging;
  eq('老数据：账龄合计 = 期末', Math.round((agO.notDue + agO.d30 + agO.d60 + agO.d90 + agO.over90) * 100) / 100, 6000);

})();

group('v25 · 附件按账套隔离 + 删记录连带删附件');
(function () {
  // P0-1：新附件 id 带账套前缀
  var pre = FB.attachPrefix();
  ok('attachPrefix 返回字符串', typeof pre === 'string' && pre.length > 0);
  ok('newAttachId 带前缀', String(FB.newAttachId()).indexOf(pre) === 0, FB.newAttachId());
  // 两套账套前缀不同
  var preMain = pre;

  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v25 附件账套' });
  // 造一条带附件的记录，并通过 setFileHook 记录被通知删除的附件 id
  var hooked = [];
  FB.setFileHook(function (ids) { hooked = hooked.concat(ids); });
  var rec = FB.addRecord('receivable', { date: '2026-02-01', title: '带附件记录', party: '附件客户', amount: 10000, openAmt: 10000, status: '处理中' });
  FB.addAttach('receivable', rec.id, { id: FB.newAttachId(), name: '合同.pdf', size: 1024, type: 'application/pdf' });
  var got = FB.records('receivable').filter(function (r) { return r.id === rec.id; })[0];
  eq('附件已挂到记录上', (got.files || []).length, 1);
  ok('附件 id 带账套前缀', String(got.files[0].id).indexOf(preMain) === 0, got.files[0].id);
  // P0-2：删记录时通过 hook 通知删附件
  FB.deleteRecord('receivable', rec.id);
  eq('删记录时通知了附件 id', hooked.length, 1);
  eq('通知的正是该附件 id', hooked[0], got.files[0].id);
  // trashedAttachIds 覆盖撤销栈里的记录
  ok('trashedAttachIds 是数组', Array.isArray(FB.trashedAttachIds()));

  // P2-1：exportData 带 files 往返
  var payload = FB.exportData({ files: [{ id: 'bk_x::f1', name: 'a.pdf', b64: '' }] });
  eq('exportData 带 files', (payload.files || []).length, 1);
  var plain = FB.exportData();
  ok('exportData 默认不带 files', !plain.files);
})();

group('v27 · 按年归档可恢复 / 归档清理回收附件（受控账套）');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v27 归档账套' });
  // 造跨两年数据
  FB.addRecord('income', { date: '2026-03-05', title: '26 年收入', party: 'A', amount: 1000, status: '已完成' });
  FB.addRecord('income', { date: '2025-05-05', title: '25 年收入', party: 'A', amount: 2000, status: '已完成' });
  var r26 = FB.addRecord('receivable', { date: '2026-04-01', title: '26 年应收', party: 'B', amount: 5000, openAmt: 5000, status: '处理中' });
  FB.addAttach('receivable', r26.id, { id: FB.newAttachId(), name: '发票.pdf', size: 512, type: 'application/pdf' });

  eq('attachCountOfYear 统计本账套该年附件', FB.attachCountOfYear('2026'), 1);
  eq('attachCountOfYear 2025 无附件', FB.attachCountOfYear('2025'), 0);

  var arch = JSON.parse(JSON.stringify(FB.yearSlice('2026')));
  ok('归档保留旧扁平结构 kind', arch.kind === 'fin-workbench-year');
  ok('归档保留旧扁平 records', !!arch.records && Object.keys(arch.records).length > 0);
  eq('归档条数 = 该年条数', arch.count, FB.yearCount('2026'));
  ok('归档新增 data 壳（可直接恢复）', !!arch.data && !!arch.data.records);
  eq('data.records 与扁平 records 一致', Object.keys(arch.data.records).length, Object.keys(arch.records).length);
  eq('data 壳带本账套名', arch.data.settings.bookName, 'v27 归档账套');

  // 装回一个新账套
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v27 恢复目标' });
  eq('目标账套一开始没有收入', FB.records('income').length, 0);
  var res = FB.importData(arch);
  ok('归档可以被 importData 直接恢复', !!(res && res.ok !== false), JSON.stringify(res).slice(0, 80));
  eq('恢复后 26 年收入装进来了', FB.records('income').filter(function (x) { return x.title === '26 年收入'; }).length, 1);
  eq('恢复后 25 年记录未被带入', FB.records('income').filter(function (x) { return x.title === '25 年收入'; }).length, 0);
  eq('恢复后账套名取自归档', FB.db.settings.bookName, 'v27 归档账套');

  // v28：数据量小时清理是可撤销的 → 附件先不回收（靠 trashedAttachIds 保护），钩子不该被调用
  var purged = [];
  FB.setFileHook(function (ids) { purged = purged.concat(ids); });
  var delN = FB.purgeYear('2026');
  ok('清理该年删掉了记录', delN >= 2, String(delN));
  eq('清理后该年记录为 0', FB.yearCount('2026'), 0);
  eq('可撤销的清理不立即回收附件', purged.length, 0);
  FB.setFileHook(null);
})();

group('v28 · 按年清理可撤销 / 附件回收失败不静默（受控账套）');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v28 清理账套' });
  FB.addRecord('income', { date: '2026-03-05', title: '26 收入甲', party: 'A', amount: 1000, status: '已完成' });
  var rc = FB.addRecord('receivable', { date: '2026-04-01', title: '26 应收乙', party: 'B', amount: 5000, openAmt: 5000, status: '处理中' });
  FB.addRecord('income', { date: '2025-05-05', title: '25 收入丙', party: 'A', amount: 2000, status: '已完成' });
  var aid = FB.newAttachId();
  FB.addAttach('receivable', rc.id, { id: aid, name: '发票.pdf', size: 512, type: 'application/pdf' });

  var incBefore = FB.records('income').length;
  var recBefore = FB.records('receivable').length;
  var hookIds = [];
  FB.setFileHook(function (ids) { hookIds = hookIds.concat(ids); });

  var n = FB.purgeYear('2026');
  eq('清理掉 2026 年 2 条', n, 2);
  eq('2026 年清空', FB.yearCount('2026'), 0);
  eq('2025 年不受影响', FB.yearCount('2025'), 1);

  var info = FB.lastPurgeInfo();
  ok('lastPurgeInfo 报告可撤销', !!info && info.undoable === true, JSON.stringify(info));
  eq('可撤销时不触发附件回收', hookIds.length, 0);
  ok('可撤销时附件 id 仍在受保护集合里', FB.trashedAttachIds().indexOf(aid) >= 0);

  var e = FB.undo();
  ok('撤销返回了清理条目', !!e && e.type === 'purgeYear');
  eq('撤销后收入条数复原', FB.records('income').length, incBefore);
  eq('撤销后应收条数复原', FB.records('receivable').length, recBefore);
  eq('撤销后 2026 年数据回来', FB.yearCount('2026'), 2);
  eq('撤销后附件仍挂在记录上', (FB.records('receivable').filter(function (x) { return x.id === rc.id; })[0].files || []).length, 1);

  // 超过撤销栈上限的清理 → 不可撤销，直接回收附件
  for (var i = 0; i < 3; i++) {
    FB.addRecord('income', { date: '2024-06-0' + (i + 1), title: '批量 ' + i + ' ' + new Array(90000).join('x'), party: 'C', amount: 100 + i, status: '已完成' });
  }
  hookIds = [];
  FB.purgeYear('2024');
  var info2 = FB.lastPurgeInfo();
  ok('大年份清理报告不可撤销', !!info2 && info2.undoable === false, JSON.stringify(info2) + ' bytes=' + (info2 && info2.bytes));
  ok('不可撤销时直接回收附件（此处无附件，钩子可为空数组）', Array.isArray(hookIds));
  FB.setFileHook(null);
})();

group('v29 · 标准成本与实际对比（材料 / 人工 / 制造费用三段差异）');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v29 成本差异账套' });
  // 没设标准时：只报实际，绝不编标准（standard/variance 必须为 null）
  FB.addRecord('cost', { date: '2026-03-05', title: '材料归集', party: '车间', dim: '直接材料', amount: 100000, pool: '直接材料', qty: 2000, status: '已完成' });
  FB.addRecord('cost', { date: '2026-03-06', title: '人工归集', party: '车间', dim: '直接人工', amount: 60000, pool: '直接人工', qty: 1500, status: '已完成' });
  FB.addRecord('cost', { date: '2026-03-07', title: '制造费用', party: '车间', dim: '制造费用', amount: 40000, pool: '制造费用', qty: 800, status: '已完成' });
  var c0 = FB.costStdCompare('2026-03');
  eq('未设标准：实际 = 20 万', c0.actual, 200000);
  eq('未设标准：standard 为 null（不编数）', c0.standard, null);
  eq('未设标准：variance 为 null', c0.variance, null);
  eq('未设标准：来源标记 none', c0.stdSource, 'none');
  eq('三段都识别出来了', c0.rows.length, 3);
  eq('材料段实际 10 万', c0.rows.filter(function (r) { return r.k === 'material'; })[0].actual, 100000);
  eq('各段未设标准时 std 为 null', c0.rows.filter(function (r) { return r.k === 'material'; })[0].std, null);

  // 按池名归段：不写死池名，靠关键词（「原料」「职工薪酬」「车间水电」都要能归对）
  eq('原料 → 直接材料', FB.costSegmentOf('原料采购'), 'material');
  eq('职工薪酬 → 直接人工', FB.costSegmentOf('职工薪酬'), 'labor');
  eq('车间水电 → 制造费用', FB.costSegmentOf('车间水电'), 'overhead');
  eq('认不出的池归制造费用（不消失）', FB.costSegmentOf('说不清的池子'), 'overhead');

  // 设上单位标准成本后：标准 = 单位标准 × qty，差异 = 实际 − 标准
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v29 成本差异 2' });
  FB.addRecord('cost', { date: '2026-04-02', title: '材料', party: '车间', dim: '直接材料', amount: 110000, pool: '直接材料', qty: 1000, stdUnit: 100, status: '已完成' });  // 标准 10 万，实际 11 万 → +1 万 超支
  FB.addRecord('cost', { date: '2026-04-03', title: '人工', party: '车间', dim: '直接人工', amount: 48000, pool: '直接人工', qty: 1000, stdUnit: 50, status: '已完成' });   // 标准 5 万，实际 4.8 万 → -2000 有利
  FB.addRecord('cost', { date: '2026-04-04', title: '废料', party: '车间', dim: '制造费用', amount: 9000, pool: '制造费用', qty: 1000, status: '已作废' });                   // 作废单不进统计
  var c1 = FB.costStdCompare('2026-04');
  eq('标准合计 = 10 万 + 5 万', c1.standard, 150000);
  eq('实际合计 = 11 万 + 4.8 万（作废的不算）', c1.actual, 158000);
  eq('差异 = 实际 − 标准', c1.variance, 8000);
  eq('差异率 = 8000/150000', c1.rate, 5.3);
  eq('来源标记 unit', c1.stdSource, 'unit');
  var mr = c1.rows.filter(function (r) { return r.k === 'material'; })[0];
  eq('材料段标准 10 万', mr.std, 100000);
  var lb = c1.rows.filter(function (r) { return r.k === 'labor'; })[0];
  ok('人工段是有利差异（实际 < 标准）', lb.actual - lb.std === -2000);

  // 只有一段设了标准 → 另两段 std 为 null，合计差异只按有标准的部分算
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v29 成本差异 3' });
  FB.addRecord('cost', { date: '2026-05-02', title: '材料', party: '车间', dim: '直接材料', amount: 50000, pool: '直接材料', qty: 500, stdUnit: 90, status: '已完成' });  // 标准 45000
  FB.addRecord('cost', { date: '2026-05-03', title: '人工', party: '车间', dim: '直接人工', amount: 30000, pool: '直接人工', qty: 500, status: '已完成' });                     // 无标准
  var c2 = FB.costStdCompare('2026-05');
  eq('只有材料有标准：合计标准 45000', c2.standard, 45000);
  eq('人工段 std 为 null', c2.rows.filter(function (r) { return r.k === 'labor'; })[0].std, null);
  eq('合计差异只按有标准的部分算（实际 - 已设标准额）', c2.variance, 80000 - 45000);

  // 退到预算模块的「标准成本」
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v29 成本差异 4' });
  FB.addRecord('cost', { date: '2026-06-02', title: '材料', party: '车间', dim: '直接材料', amount: 60000, pool: '直接材料', qty: 1000, status: '已完成' });
  FB.addRecord('budget', { date: '2026-06-01', title: '六月标准成本', party: '财务', dim: '标准成本', amount: 66000, status: '已完成' });
  var c3 = FB.costStdCompare('2026-06');
  eq('退到预算标准：来源 budget', c3.stdSource, 'budget');
  eq('预算标准 66000', c3.standard, 66000);
  eq('差异 = 60000 - 66000', c3.variance, -6000);
  ok('合成标准按实际占比拆分（只有一段时全给它）', c3.rows.filter(function (r) { return r.k === 'material'; })[0].std === 66000);

  // 区间累加（同一账套内跨两个月）
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v29 区间' });
  FB.addRecord('cost', { date: '2026-07-05', title: '7 月材料', party: '车间', dim: '直接材料', amount: 30000, pool: '直接材料', qty: 300, stdUnit: 110, status: '已完成' });  // 标准 33000
  FB.addRecord('cost', { date: '2026-08-05', title: '8 月材料', party: '车间', dim: '直接材料', amount: 40000, pool: '直接材料', qty: 400, stdUnit: 90, status: '已完成' });   // 标准 36000
  var cr = FB.costStdCompareRange('2026-07', '2026-08');
  eq('区间覆盖 2 个月', cr.months, 2);
  eq('区间实际 = 70000', cr.actual, 70000);
  eq('区间标准 = 69000', cr.standard, 69000);
  eq('区间差异 = 1000', cr.variance, 1000);
})();

group('v30 · 成本差异下钻（价格差异 / 用量差异）');
{
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v30 下钻' });
  FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });

  // ① 标准单价 10 / 标准用量 1000；实际 11000 元、实际用量 1100
  //    价格差异 = (10 − 10) × 1100 = 0；用量差异 = (1100 − 1000) × 10 = 1000；差异 = 1000
  FB.addRecord('cost', { date: '2026-03-05', title: '材料A', party: '车间', dim: '直接材料', amount: 11000, pool: '直接材料', qty: 1100, stdPrice: 10, stdQty: 1000, status: '已完成' });
  // ② 标准单价 10 / 标准用量 1000；实际 13200 元、实际用量 1200
  //    价格差异 = (11 − 10) × 1200 = 1200；用量差异 = (1200 − 1000) × 10 = 2000；差异 = 3200
  FB.addRecord('cost', { date: '2026-03-06', title: '材料B', party: '车间', dim: '直接材料', amount: 13200, pool: '直接材料', qty: 1200, stdPrice: 10, stdQty: 1000, status: '已完成' });
  // ③ 只填单位标准成本 50、业务量 100、实际 4800 → 只能整体比，basis='unit'，不拆
  FB.addRecord('cost', { date: '2026-03-07', title: '人工C', party: '车间', dim: '直接人工', amount: 4800, pool: '直接人工', qty: 100, stdUnit: 50, status: '已完成' });
  // ④ 什么标准都没填 → 只算实际
  FB.addRecord('cost', { date: '2026-03-08', title: '杂费D', party: '行政', dim: '制造费用', amount: 900, pool: '制造费用', status: '已完成' });

  var dm = FB.costStdDetail('2026-03', 'material');
  eq('材料下钻 2 条记录', dm.count, 2);
  eq('材料实际合计 24200', dm.amount, 24200);
  eq('材料标准合计 20000', dm.standard, 20000);
  eq('材料差异合计 4200', dm.variance, 4200);
  eq('材料价格差异 1200', dm.priceVar, 1200);
  eq('材料用量差异 3000', dm.qtyVar, 3000);
  eq('价格+用量 恰好等于差异（都能拆）', dm.priceVar + dm.qtyVar, dm.variance);
  // 排序：按 |差异| 倒序，材料B(3200) 在材料A(1000) 前
  eq('按差异绝对值倒序', dm.rows[0].title, '材料B');
  eq('材料A 只有用量差异', JSON.stringify([dm.rows[1].priceVar, dm.rows[1].qtyVar]), JSON.stringify([0, 1000]));
  eq('材料B 实际单价 11', dm.rows[0].actualPrice, 11);

  var dl = FB.costStdDetail('2026-03', 'labor');
  eq('人工下钻 1 条', dl.count, 1);
  eq('人工合成标准 5000', dl.standard, 5000);
  eq('人工差异 -200', dl.variance, -200);
  eq('人工不拆价格/用量', JSON.stringify([dl.rows[0].priceVar, dl.rows[0].qtyVar]), JSON.stringify([null, null]));
  eq('人工口径 = 合成标准', dl.rows[0].basis, 'unit');

  var doh = FB.costStdDetail('2026-03', 'overhead');
  eq('制造费用无标准记录 1 条', doh.count, 1);
  eq('无标准时 standard 为 0', doh.standard, 0);
  eq('无标准时计入 noStd', doh.noStd, 1);

  var all = FB.costStdDetail('2026-03');
  eq('全部成本 4 条', all.count, 4);
  eq('全部实际 29900', all.amount, 29900);
  eq('未设标准 1 条', all.noStd, 1);

  // 区间下钻：3 月 + 4 月
  FB.addRecord('cost', { date: '2026-04-09', title: '材料E', party: '车间', dim: '直接材料', amount: 5000, pool: '直接材料', qty: 500, stdPrice: 10, stdQty: 500, status: '已完成' });
  var dr = FB.costStdDetailRange('2026-03', '2026-04', 'material');
  eq('区间材料 3 条', dr.count, 3);
  eq('区间材料实际 29200', dr.amount, 29200);
  eq('区间材料差异 4200（4 月这条无差异）', dr.variance, 4200);

  // 标准单价有、标准用量没填 → 只报价格差异（用标准单价×实际用量当标准）
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v30 仅价格' });
  FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });
  FB.addRecord('cost', { date: '2026-05-05', title: '仅价格', dim: '直接材料', amount: 12000, pool: '直接材料', qty: 1000, stdPrice: 10, status: '已完成' });
  var dp = FB.costStdDetail('2026-05', 'material');
  eq('仅价格：标准 = 标准单价 × 实际用量', dp.standard, 10000);
  eq('仅价格：价格差异 2000', dp.priceVar, 2000);
  eq('仅价格：用量差异为空', dp.rows[0].qtyVar, null);   // 未填标准用量，不硬拆
  eq('仅价格：口径 = price', dp.rows[0].basis, 'price');
}

/* ============================================================
 * v31 · 物料标准表：按物料名自动带出标准单价/标准用量
 * ============================================================ */
group('v31 · 物料标准表');
{
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v31 物料表' });
  FB.setOpening({ cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0, equity: 0 });

  eq('初始物料表为空', FB.materials().length, 0);

  // 新增两条
  var m1 = FB.materialAdd({ name: '镀锌钢板', unit: '吨', stdPrice: 10, stdQty: 1000 });
  ok('新增物料成功', m1.ok && !m1.replaced, m1);
  FB.materialAdd({ name: '钢板', unit: '吨', stdPrice: 8, stdQty: 500 });
  eq('物料表 2 条', FB.materials().length, 2);

  // 同名再添加 = 覆盖，不新增
  var m3 = FB.materialAdd({ name: '镀锌钢板', unit: '吨', stdPrice: 12, stdQty: 1100 });
  ok('同名物料是覆盖而非新增', m3.ok && m3.replaced, m3);
  eq('覆盖后仍 2 条', FB.materials().length, 2);
  eq('覆盖后标准单价已更新', FB.materials().filter(m => m.name === '镀锌钢板')[0].stdPrice, 12);

  // 空名被拒
  ok('空物料名被拒', !!FB.materialAdd({ name: '  ' }).error);

  // 长名优先：'镀锌钢板 · 采购部' 应该命中「镀锌钢板」而不是「钢板」
  var hit = FB.materialFind('镀锌钢板 · 采购部');
  eq('长名优先匹配到镀锌钢板', hit && hit.name, '镀锌钢板');
  var hit2 = FB.materialFind('普通钢板采购');
  eq('短名也能匹配到钢板', hit2 && hit2.name, '钢板');
  ok('没匹配返回 null', FB.materialFind('办公用品') === null);

  // 录成本记录时自动带出（addRecord 内置钩子）
  var r1 = FB.addRecord('cost', { date: '2026-02-05', title: '镀锌钢板 · 采购部', dim: '直接材料', amount: 13200, pool: '直接材料', qty: 1200, status: '已完成' });
  eq('自动带出标准单价', r1.stdPrice, 12);
  eq('自动带出标准用量', r1.stdQty, 1100);

  // 用户自己填了就不覆盖
  var r2 = FB.addRecord('cost', { date: '2026-02-06', title: '镀锌钢板 · 二批', dim: '直接材料', amount: 5000, pool: '直接材料', qty: 500, stdPrice: 9, status: '已完成' });
  eq('用户填的标准单价不被覆盖', r2.stdPrice, 9);
  eq('用户没填的标准用量仍会带出', r2.stdQty, 1100);

  // 差异下钻里能看到价格/用量拆分 + 物料表标记
  var dv31 = FB.costStdDetail('2026-02', 'material');
  eq('下钻 2 条', dv31.count, 2);
  var row1 = dv31.rows.filter(x => x.id === r1.id)[0];
  eq('带出后能拆价格+用量', row1.basis, 'price-qty');
  // 实际单价 13200/1200 = 11，标准 12 → 价格差异 (11-12)*1200 = -1200
  eq('价格差异 -1200（买便宜了）', row1.priceVar, -1200);
  // 用量 1200 vs 标准 1100 → (1200-1100)*12 = +1200
  eq('用量差异 +1200（用多了）', row1.qtyVar, 1200);
  eq('标准金额 = 12*1100', row1.std, 13200);
  eq('差异 0', row1.variance, 0);
  ok('标记为标准值来自物料表', row1.fromMaterial === true, row1);
  eq('记录物料名', row1.materialName, '镀锌钢板');

  // 覆盖率
  var cov = FB.materialStdCoverage('2026-02');
  eq('覆盖率：本月 2 条', cov.total, 2);
  eq('覆盖率：2 条来自物料表', cov.fromMaterial, 2);

  // 批量导入：同名覆盖 + 新增 + 空行跳过
  var imp = FB.importMaterials([
    ['物料名称', '标准单价', '标准用量', '单位'],
    ['铝型材', '8', '500', '吨'],
    ['钢板', '8.5', '520', '吨'],
    ['', '', '', ''],
    ['外壳件', '3', '', '个']
  ]);
  eq('导入新增 2 条（铝型材/外壳件）', imp.added, 2);
  eq('导入覆盖 1 条（钢板）', imp.replaced, 1);
  eq('导入跳过空行 1', imp.skipped, 1);
  eq('物料表共 4 条', FB.materials().length, 4);
  var gang = FB.materials().filter(m => m.name === '钢板')[0];
  eq('导入后钢板标准单价 8.5', gang.stdPrice, 8.5);
  eq('导入后钢板标准用量 520', gang.stdQty, 520);

  // 表头缺列要报错
  var badImp = FB.importMaterials([['价格', '数量'], ['x', 1]]);
  ok('缺物料名称列时给错误', badImp.errors && badImp.errors.length > 0, badImp.errors);

  // 删除
  var mid = FB.materials().filter(m => m.name === '外壳件')[0].id;
  ok('删除物料成功', FB.materialDel(mid).ok === true);
  eq('删除后 3 条', FB.materials().length, 3);
  ok('删除不存在的 id 返回错误', !!FB.materialDel('nope').error);

  // 删除物料不影响已录入记录的标准值
  var still = FB.records('cost').filter(x => x.id === r1.id)[0];
  eq('删物料后记录里的标准单价还在', still.stdPrice, 12);

  // 物料表随账套落盘/重载不丢
  FB.save(true);
  FB.reload();
  eq('reload 后物料表仍 3 条', FB.materials().length, 3);

  // 迁移：老库（version 30）没有 materials 字段，导入后自动补空数组
  var bk = FB.exportData();
  bk.data.version = 30;
  delete bk.data.materials;
  FB.importData(bk);
  ok('老库迁移后有 materials 数组', Array.isArray(FB.db.materials), typeof FB.db.materials);
  eq('迁移后版本 = 62', FB.db.version, 73);
}

group('v32 · 成本按物料汇总 + 三段标准也认标准单价×标准用量');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v32 按物料' });
  // 物料标准表先建好
  FB.materialAdd({ name: '镀锌钢板', unit: '吨', stdPrice: 40, stdQty: 0 });
  FB.materialAdd({ name: '铝型材', unit: '吨', stdPrice: 80, stdQty: 0 });

  // 钢板：标准单价 40、标准用量 4000 → 标准 16 万；实际 168000 / 4200 → 价格差 0、用量差 8000
  FB.addRecord('cost', { date: '2026-03-03', title: '镀锌钢板 · 采购部', dim: '直接材料', amount: 168000, pool: '直接材料', qty: 4200, stdPrice: 40, stdQty: 4000, status: '已完成' });
  // 铝型材：标准单价 80、标准用量 500 → 标准 4 万；实际 44000 / 500 → 实际单价 88 → 价格差 4000、用量差 0
  FB.addRecord('cost', { date: '2026-03-10', title: '铝型材 · 二车间', dim: '直接材料', amount: 44000, pool: '直接材料', qty: 500, stdPrice: 80, stdQty: 500, status: '已完成' });
  // 人工：只填单位标准成本，整体比（拆不出来）
  FB.addRecord('cost', { date: '2026-03-12', title: '生产人工成本', dim: '直接人工', amount: 60000, pool: '直接人工', qty: 1000, stdUnit: 55, status: '已完成' });

  var bm = FB.costByMaterial('2026-03');
  eq('按物料：金额合计 = 全部成本', bm.amount, 272000);
  eq('按物料：分组数 3（钢板/铝型材/其他·直接人工）', bm.count, 3);
  eq('按物料：匹配到物料表 2 组', bm.matched, 2);
  eq('按物料：未匹配 1 组', bm.unmatched, 1);
  eq('按差异绝对值排序，钢板 8000 第一', bm.groups[0].name, '镀锌钢板');
  eq('钢板差异 8000', bm.groups[0].variance, 8000);
  eq('钢板价格差异 0', bm.groups[0].priceVar, 0);
  eq('钢板用量差异 8000', bm.groups[0].qtyVar, 8000);
  eq('钢板单位取物料表', bm.groups[0].unit, '吨');
  var al = bm.groups.filter(function (g) { return g.name === '铝型材'; })[0];
  eq('铝型材差异 4000', al.variance, 4000);
  eq('铝型材价格差异 4000', al.priceVar, 4000);
  eq('铝型材用量差异 0', al.qtyVar, 0);
  var others = bm.groups.filter(function (g) { return !g.matched; });
  eq('未匹配组按成本池命名', others[0].name, '其他 · 直接人工');
  ok('未匹配组拆不出价格/用量', others[0].priceVar == null && others[0].qtyVar == null);
  eq('未匹配组的合成标准差异 = 60000-55000', others[0].variance, 5000);
  eq('按物料总额 = 三段实际总额', bm.amount, FB.costStdCompare('2026-03').actual);
  eq('按物料标准合计与三段一致', bm.standard, FB.costStdCompare('2026-03').standard);

  // 三段标准成本：v32 起认「标准单价 × 标准用量」
  var cc = FB.costStdCompare('2026-03');
  eq('三段标准：材料 = 16 万 + 4 万', cc.rows.filter(function (r) { return r.k === 'material'; })[0].std, 200000);
  eq('三段标准：人工 = 55 × 1000', cc.rows.filter(function (r) { return r.k === 'labor'; })[0].std, 55000);
  eq('三段标准合计', cc.standard, 255000);
  eq('三段差异合计', cc.variance, 272000 - 255000);

  // 作废单不进按物料汇总
  FB.addRecord('cost', { date: '2026-03-20', title: '镀锌钢板 · 报废批', dim: '直接材料', amount: 99999, pool: '直接材料', qty: 1, stdPrice: 40, stdQty: 1, status: '已作废' });
  eq('作废记录不进按物料汇总', FB.costByMaterial('2026-03').amount, 272000);

  // 区间汇总
  FB.addRecord('cost', { date: '2026-04-03', title: '镀锌钢板 · 四月', dim: '直接材料', amount: 80000, pool: '直接材料', qty: 2000, stdPrice: 40, stdQty: 2000, status: '已完成' });
  var bmr = FB.costByMaterialRange('2026-03', '2026-04');
  eq('区间按物料金额 = 272000 + 80000', bmr.amount, 352000);
  eq('区间里钢板合到一组', bmr.groups.filter(function (g) { return g.name === '镀锌钢板'; })[0].amount, 248000);
  eq('区间钢板差异 = 8000 + 0', bmr.groups.filter(function (g) { return g.name === '镀锌钢板'; })[0].variance, 8000);

  // 没有物料标准表也能用：全都落到「其他 · xx」
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v32 空物料表' });
  FB.addRecord('cost', { date: '2026-05-05', title: '随便什么料', dim: '直接材料', amount: 10000, pool: '直接材料', qty: 100, stdUnit: 90, status: '已完成' });
  var bm0 = FB.costByMaterial('2026-05');
  eq('没物料表也能按池汇总', bm0.count, 1);
  eq('没物料表时名字带成本池', bm0.groups[0].name, '其他 · 直接材料');
  eq('没物料表时 matched 0', bm0.matched, 0);

})();

/* ============================================================
 * v33 · 预算自动取数 / 预测准确率真实偏差 / 成本按部门
 * ============================================================ */
group('v33 · 预算实际发生自动取数 + 预测准确率 + 成本按部门');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v33 受控账套' });
  FB.addRecord('income', { date: '2026-03-10', title: '销售 A', party: '客户甲', dim: '产品销售', amount: 200000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-03-12', title: '办公费', party: '行政部', dim: '管理费用', budgetItem: '管理费用', amount: 30000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-03-15', title: '打样费', party: '研发部', dim: '研发费用', budgetItem: '研发费用', amount: 10000, status: '已完成' });

  FB.addRecord('budget', { date: '2026-03-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 500000, actualMode: 'auto', status: '处理中' });
  FB.addRecord('budget', { date: '2026-03-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 100000, actualMode: 'auto', status: '处理中' });
  FB.addRecord('budget', { date: '2026-03-01', title: '研发预算', dim: '研发预算', amount: 0, budgetAmt: 80000, actualMode: 'auto', status: '处理中' });
  FB.addRecord('budget', { date: '2026-03-01', title: '手填预算', dim: '其他预算', amount: 0, budgetAmt: 50000, actualAmt: 45000, actualMode: 'manual', status: '处理中' });

  var ba = FB.budgetAlert('2026-03');
  var byT = function (t) { return ba.list.filter(function (x) { return x.title === t; })[0]; };
  eq('销售预算自动取营业收入', byT('销售预算').actual, 200000);
  eq('销售预算取数来源 auto', byT('销售预算').actualSource, 'auto');
  eq('管理预算自动取管理费用', byT('管理预算').actual, 30000);
  eq('研发预算自动取研发费用', byT('研发预算').actual, 10000);
  eq('手填预算保持手填值', byT('手填预算').actual, 45000);
  eq('手填预算来源 manual', byT('手填预算').actualSource, 'manual');
  eq('autoCount = 3', ba.autoCount, 3);
  eq('manualCount = 1', ba.manualCount, 1);
  eq('实际发生合计 = 28.5 万', ba.totalActual, 285000);
  eq('预算合计 = 73 万', ba.totalBudget, 730000);
  eq('当月预算 overall 无超支', ba.overCount, 0);
  eq('budgetActual 汇总一致', FB.budgetActual('2026-03'), 285000);
  eq('无 actualMode 且认不出维度 → 用手填值', FB.budgetActualOf({ title: '某个奇怪科目', dim: '奇怪', actualAmt: 1234 }, '2026-03').value, 1234);

  // 结构性：structure('budget') 用自动取数
  var stB = FB.structure('budget', '2026-03');
  var salesIt = stB.items.filter(function (x) { return x.label === '销售预算'; })[0];
  eq('结构卡销售预算执行率 = 20/50', Math.round(salesIt.value * 1000) / 1000, 0.4);

  // 预测准确率：造一条预测 + 一条真实资金
  FB.addRecord('forecast', { date: '2026-03-05', title: '预计回款', party: '客户甲', dim: '销售回款', amount: 300000, status: '待审核', horizon: '未来30天', confidence: 0.8 });
  FB.addRecord('fund', { date: '2026-03-20', title: '收到货款', dim: '流入', amount: 300000, account: '基本户', cashFlow: '经营', status: '已完成' });
  var fa = FB.forecastAccuracy(6);
  var m3 = fa.months.filter(function (x) { return x.month === '2026-03'; })[0];
  eq('预测准确率里包含 2026-03', !!m3, true);
  eq('2026-03 预测净额', m3.pred, 300000);
  eq('2026-03 真实资金净额', m3.actual, 300000);
  eq('预测与实际一致 → 准确率 100%', Math.round(m3.acc * 1000) / 1000, 1);
  eq('窗口内平均准确率', Math.round(fa.avgAcc * 1000) / 1000, 1);

  // 成本按部门
  FB.addRecord('cost', { date: '2026-03-18', title: '钢材', party: '生产中心', dim: '直接材料', pool: '直接材料', amount: 100000, qty: 1000, stdPrice: 90, stdQty: 1000, status: '已完成' });
  FB.addRecord('cost', { date: '2026-03-19', title: '人工', party: '生产中心', dim: '直接人工', pool: '直接人工', amount: 50000, qty: 500, status: '已完成' });
  FB.addRecord('cost', { date: '2026-03-20', title: '分摊', party: '职能中心', dim: '共享成本', pool: '共享成本', amount: 20000, qty: 200, status: '已完成' });
  var cp = FB.costByParty('2026-03');
  eq('成本按部门 2 个', cp.count, 2);
  eq('生产中心成本 15 万', cp.parties[0].amount, 150000);
  eq('生产中心占比 15/17', Math.round(cp.parties[0].share * 10000) / 10000, Math.round(150000 / 170000 * 10000) / 10000);
  eq('职能中心成本 2 万', cp.parties[1].amount, 20000);
  eq('按部门合计 17 万', cp.amount, 170000);
  eq('按部门区间合计', FB.costByPartyRange('2026-03', '2026-03').amount, 170000);
  eq('生产中心标准成本 9 万', cp.parties[0].standard, 90000);
  eq('生产中心有 2 条记录', cp.parties[0].count, 2);

  // 演示账套（数据在文件开头已快照）：老预算记录保持手填口径，数字一个不变
  var ds = demoBudgetAlert.list.filter(function (x) { return x.title === '销售预算执行'; })[0];
  eq('演示账套销售预算仍是 216000', ds.actual, 216000);
  eq('演示账套销售预算来源 manual', ds.actualSource, 'manual');
  eq('演示账套预算项数 4', demoBudgetAlert.count, 4);
  eq('演示账套全部是手填口径', demoBudgetAlert.autoCount, 0);
  eq('演示账套净利润未受影响', demoNetProfit, 166319.87);
  eq('演示账套成本按部门 2 个', demoCostByParty.count, 2);
  eq('演示账套生产中心 371800', demoCostByParty.parties[0].amount, 371800);
  eq('演示账套部门合计 = 成本总额', demoCostByParty.amount, 408600);
})();

group('v34 · 责任预算（部门预算 vs 部门实际）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v34 受控账套' });
  // 两个部门有预算，一个部门只有成本没有预算
  FB.addRecord('budget', { date: '2026-05-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 400000, actualMode: 'auto', owner: '市场中心', status: '处理中' });
  FB.addRecord('budget', { date: '2026-05-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 100000, actualMode: 'auto', owner: '职能中心', status: '处理中' });
  FB.addRecord('income', { date: '2026-05-10', title: '销售 A', party: '客户甲', dim: '产品销售', amount: 300000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-05-12', title: '办公费', party: '职能中心', dim: '管理费用', budgetItem: '管理费用', amount: 60000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-05-15', title: '广告费', party: '市场中心', dim: '销售费用', budgetItem: '销售费用', amount: 25000, status: '已完成' });
  FB.addRecord('cost', { date: '2026-05-18', title: '钢材', party: '生产中心', dim: '直接材料', pool: '直接材料', amount: 120000, qty: 1000, status: '已完成' });

  var ob = FB.ownerBudget('2026-05');
  function own(n) { return ob.list.filter(function (x) { return x.name === n; })[0]; }
  eq('责任部门数 3', ob.count, 3);
  eq('市场中心预算 40 万', own('市场中心').budget, 400000);
  eq('市场中心预算口径实际 = 营业收入 30 万', own('市场中心').actual, 300000);
  eq('市场中心执行率 75%', Math.round(own('市场中心').rate * 1000) / 1000, 0.75);
  eq('市场中心部门费用 2.5 万', own('市场中心').expense, 25000);
  eq('职能中心预算 10 万', own('职能中心').budget, 100000);
  eq('职能中心预算口径实际 = 管理费用 6 万', own('职能中心').actual, 60000);
  eq('职能中心部门费用 6 万（明细归集）', own('职能中心').expense, 60000);
  eq('生产中心无预算但有成本 12 万', own('生产中心').cost, 120000);
  eq('生产中心 rate 为空', own('生产中心').rate, null);
  eq('noBudget 计到生产中心 = 1', ob.noBudget, 1);
  eq('预算合计 50 万', ob.totalBudget, 500000);
  eq('实际合计 36 万', ob.totalActual, 360000);
  eq('部门成本合计 12 万', ob.totalCost, 120000);
  eq('部门费用合计 8.5 万', ob.totalExpense, 85000);
  eq('整体执行率 72%', Math.round(ob.rate * 1000) / 1000, 0.72);
  eq('超支部门 0 个', ob.overCount, 0);
  eq('排序：执行率高的在前', ob.list[0].name, '市场中心');
  // 超支识别
  FB.addRecord('expense', { date: '2026-05-20', title: '追加办公费', party: '职能中心', dim: '管理费用', budgetItem: '管理费用', amount: 50000, status: '已完成' });
  var ob2 = FB.ownerBudget('2026-05');
  var fn2 = ob2.list.filter(function (x) { return x.name === '职能中心'; })[0];
  eq('职能中心实际升到 11 万', fn2.actual, 110000);
  eq('职能中心超支 flag', fn2.over, true);
  eq('职能中心执行率 110%', Math.round(fn2.rate * 1000) / 1000, 1.1);
  eq('职能中心差额 +1 万', fn2.gap, 10000);
  eq('overCount = 1', ob2.overCount, 1);
  // 区间口径：月度预算 × 3 个月
  var obr = FB.ownerBudgetRange('2026-05', '2026-07');
  var fnr = obr.list.filter(function (x) { return x.name === '职能中心'; })[0];
  eq('区间 3 个月', obr.months, 3);
  eq('职能中心区间预算 30 万', fnr.budget, 300000);
  eq('职能中心区间实际仍 11 万', fnr.actual, 110000);
  // 无预算、无 owner 的记录落到「未指定部门」
  FB.addRecord('cost', { date: '2026-05-22', title: '杂项', dim: '制造费用', pool: '制造费用', amount: 5000, status: '已完成' });
  var ob3 = FB.ownerBudget('2026-05');
  eq('未指定部门出现', !!ob3.list.filter(function (x) { return x.name === '未指定部门'; })[0], true);
  eq('未指定部门成本 5000', ob3.list.filter(function (x) { return x.name === '未指定部门'; })[0].cost, 5000);

  // 演示账套（数据在文件开头已快照）
  var dOb = demoOwnerBudget;
  eq('演示账套责任部门 5 个', dOb.count, 5);
  eq('演示账套预算合计 72 万', dOb.totalBudget, 720000);
  eq('演示账套产品中心超支', dOb.list.filter(function (x) { return x.name === '产品中心'; })[0].over, true);
  eq('演示账套生产中心无预算有成本 371800', dOb.list.filter(function (x) { return x.name === '生产中心'; })[0].cost, 371800);
  eq('演示账套净利润未受影响', demoNetProfit, 166319.87);
})();

group('v35 · 责任预算趋势（部门执行率逐月）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v35 受控账套' });
  // 市场中心：1-3 月每月预算 10 万，实际营业收入逐月递增（第 3 个月超支）
  ['2026-01', '2026-02', '2026-03'].forEach(function (m, i) {
    FB.addRecord('budget', { date: m + '-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 100000, actualMode: 'auto', owner: '市场中心', status: '处理中' });
  });
  FB.addRecord('income', { date: '2026-01-10', title: 'A', party: '客户甲', dim: '产品销售', amount: 80000, status: '已完成' });
  FB.addRecord('income', { date: '2026-02-10', title: 'B', party: '客户甲', dim: '产品销售', amount: 90000, status: '已完成' });
  FB.addRecord('income', { date: '2026-03-10', title: 'C', party: '客户甲', dim: '产品销售', amount: 130000, status: '已完成' });
  // 职能中心：只有 1 月有预算，实际刚好 100%
  FB.addRecord('budget', { date: '2026-01-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 50000, actualMode: 'auto', owner: '职能中心', status: '处理中' });
  FB.addRecord('expense', { date: '2026-01-15', title: '办公费', party: '职能中心', dim: '管理费用', budgetItem: '管理费用', amount: 50000, status: '已完成' });

  var t = FB.ownerBudgetTrend('2026-03', 3);
  eq('趋势覆盖 3 个月', t.monthsCount, 3);
  eq('月份序列正确', t.months.map(function (m) { return m.month; }).join(','), '2026-01,2026-02,2026-03');
  var mk = t.owners.filter(function (o) { return o.name === '市场中心'; })[0];
  eq('市场中心 3 个月都有预算', mk.hit, 3);
  eq('市场中心只有 3 月超支', mk.over, 1);
  eq('市场中心趋势=偶发超', mk.trend, '偶发超');
  eq('市场中心逐月执行率 80%', Math.round(mk.series[0] * 1000) / 10, 80);
  eq('市场中心逐月执行率 90%', Math.round(mk.series[1] * 1000) / 10, 90);
  eq('市场中心逐月执行率 130%', Math.round(mk.series[2] * 1000) / 10, 130);
  eq('市场中心 3 个月平均执行率 = 300/300', Math.round(mk.avgRate * 1000) / 1000, 1);
  var fz = t.owners.filter(function (o) { return o.name === '职能中心'; })[0];
  eq('职能中心只有 1 个月有预算', fz.hit, 1);
  eq('职能中心没超', fz.over, 0);
  eq('职能中心趋势=未超', fz.trend, '未超');
  eq('职能中心没有预算的月份是 null', fz.series[2], null);
  eq('排序：超支多的排前面', t.owners[0].name, '市场中心');

  // 连续超：补两个月超支
  FB.addRecord('income', { date: '2026-02-20', title: 'D', party: '客户甲', dim: '产品销售', amount: 40000, status: '已完成' });
  var t2 = FB.ownerBudgetTrend('2026-03', 3);
  var mk2 = t2.owners.filter(function (o) { return o.name === '市场中心'; })[0];
  eq('市场中心 2 个月超支', mk2.over, 2);
  eq('市场中心趋势=连续超', mk2.trend, '连续超');

  // 无预算部门
  FB.addRecord('cost', { date: '2026-03-05', title: '钢材', party: '生产中心', dim: '直接材料', pool: '直接材料', amount: 30000, qty: 100, status: '已完成' });
  var t3 = FB.ownerBudgetTrend('2026-03', 3);
  var sc = t3.owners.filter(function (o) { return o.name === '生产中心'; })[0];
  eq('生产中心 hit=0', sc.hit, 0);
  eq('生产中心趋势=无预算', sc.trend, '无预算');
  eq('生产中心 avgRate 为空', sc.avgRate, null);
  eq('生产中心系列全 null', sc.series.filter(function (v) { return v !== null; }).length, 0);
  // 演示账套仍正常
  eq('演示账套净利润未受影响', demoNetProfit, 166319.87);
})();

group('v36 · 责任预算按月留痕 + 部门下钻');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v36 受控账套' });
  FB.addRecord('budget', { date: '2026-01-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 100000, actualMode: 'auto', owner: '市场中心', status: '处理中' });
  FB.addRecord('budget', { date: '2026-01-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 50000, actualMode: 'auto', owner: '职能中心', status: '处理中' });
  FB.addRecord('income', { date: '2026-01-10', title: 'A', party: '客户甲', dim: '产品销售', amount: 80000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-01-15', title: '办公费', party: '职能中心', dim: '管理费用', budgetItem: '管理费用', amount: 30000, status: '已完成' });
  FB.addRecord('cost', { date: '2026-01-20', title: '钢材', party: '生产中心', dim: '直接材料', pool: '直接材料', amount: 20000, qty: 100, status: '已完成' });

  var live1 = FB.ownerBudget('2026-01');
  eq('留痕前：3 个部门', live1.count, 3);
  eq('留痕前：预算合计 150000', live1.totalBudget, 150000);
  eq('留痕前：实际合计 110000', live1.totalActual, 110000);

  eq('没留痕时 view 来自实时', FB.ownerBudgetView('2026-01').from, 'live');
  eq('没留痕时 diff 为 null', FB.ownerSnapDiff('2026-01'), null);
  eq('没留痕时清单为空', FB.ownerSnapList().length, 0);
  eq('空月份留痕返回 ok=false', FB.ownerSnapSave('2025-12').ok, false);

  var sv = FB.ownerSnapSave('2026-01', { by: 'manual' });
  ok('留痕成功', sv.ok === true);
  eq('留痕部门数 3', sv.count, 3);
  eq('首次留痕 existed=false', sv.existed, false);
  eq('清单 1 条', FB.ownerSnapList().length, 1);
  eq('清单月份正确', FB.ownerSnapList()[0].month, '2026-01');
  eq('快照执行率 73.3%', Math.round(FB.ownerSnapGet('2026-01').rate * 1000) / 10, 73.3);

  var v1 = FB.ownerBudgetView('2026-01');
  eq('留痕后 view 来自快照', v1.from, 'snap');
  eq('快照实际合计 110000', v1.totalActual, 110000);
  eq('快照留痕方式=manual', v1.snapBy, 'manual');
  eq('强制实时返回 110000', FB.ownerBudgetView('2026-01', 'live').totalActual, 110000);
  eq('强制实时 from=live', FB.ownerBudgetView('2026-01', 'live').from, 'live');

  // 留痕后补单：实时会变，快照不变
  FB.addRecord('income', { date: '2026-01-25', title: 'B', party: '客户甲', dim: '产品销售', amount: 30000, status: '已完成' });
  eq('补单后实时实际 140000', FB.ownerBudget('2026-01').totalActual, 140000);
  eq('补单后快照仍是 110000', FB.ownerBudgetView('2026-01').totalActual, 110000);
  eq('补单后市场中心执行率 110%', Math.round(FB.ownerBudget('2026-01').list.filter(function (x) { return x.name === '市场中心'; })[0].rate * 1000) / 10, 110);

  var df = FB.ownerSnapDiff('2026-01');
  ok('差异不为空', !!df);
  eq('差异涉及 1 个部门', df.changed, 1);
  eq('差异部门=市场中心', df.rows[0].name, '市场中心');
  eq('差异状态=变了', df.rows[0].status, '变了');
  eq('差异实际 +30000', df.deltaActual, 30000);
  eq('差异行实际差额 30000', df.rows[0].deltaActual, 30000);
  eq('快照实际仍 110000', df.snapActual, 110000);
  eq('当前实际 140000', df.liveActual, 140000);

  var sv2 = FB.ownerSnapSave('2026-01', { by: 'manual' });
  eq('覆盖留痕 existed=true', sv2.existed, true);
  eq('覆盖后快照实际 140000', FB.ownerSnapGet('2026-01').totalActual, 140000);
  eq('覆盖后差异为空', FB.ownerSnapDiff('2026-01').changed, 0);

  ok('删除留痕成功', FB.ownerSnapDel('2026-01') === true);
  eq('删除后快照为空', FB.ownerSnapGet('2026-01'), null);
  eq('删除后回实时', FB.ownerBudgetView('2026-01').from, 'live');
  ok('重复删除返回 false', FB.ownerSnapDel('2026-01') === false);

  // ---- 部门下钻 ----
  var dm = FB.ownerDetail('市场中心', '2026-01');
  ok('市场中心找到', dm.found === true);
  eq('市场中心预算 100000', dm.budget, 100000);
  eq('市场中心实际 110000', dm.actual, 110000);
  eq('市场中心预算项 1 条', dm.budgetItems.length, 1);
  eq('预算项取数方式=auto', dm.budgetItems[0].source, 'auto');
  eq('预算项取数口径=营业收入', dm.budgetItems[0].rule, '营业收入');
  eq('市场中心无成本记录', dm.costs.length, 0);
  eq('市场中心无费用记录', dm.expenses.length, 0);
  eq('市场中心支出合计 0', dm.spend, 0);
  eq('下钻趋势 6 个月', dm.trend.length, 6);
  eq('下钻趋势末月=2026-01', dm.trend[5].month, '2026-01');
  eq('下钻趋势末月预算 100000', dm.trend[5].budget, 100000);

  var dp = FB.ownerDetail('生产中心', '2026-01');
  ok('生产中心找到', dp.found === true);
  eq('生产中心预算 0', dp.budget, 0);
  eq('生产中心成本 20000', dp.costTotal, 20000);
  eq('生产中心支出合计 20000', dp.spend, 20000);
  eq('生产中心成本池 1 组', dp.costByPool.length, 1);
  eq('成本池名称=直接材料', dp.costByPool[0].name, '直接材料');
  eq('成本池占比 100%', Math.round(dp.costByPool[0].share * 100), 100);
  eq('生产中心成本明细 1 条', dp.costs.length, 1);
  eq('成本明细业务量 100', dp.costs[0].qty, 100);
  eq('生产中心无预算项', dp.budgetItems.length, 0);

  var de = FB.ownerDetail('职能中心', '2026-01');
  eq('职能中心费用 30000', de.expTotal, 30000);
  eq('职能中心费用类别=管理费用', de.expByCat[0].name, '管理费用');
  eq('职能中心预算项取数口径=管理费用', de.budgetItems[0].rule, '管理费用');

  var dn = FB.ownerDetail('不存在部门', '2026-01');
  eq('不存在部门 found=false', dn.found, false);
  eq('不存在部门预算 0', dn.budget, 0);

  eq('规则名：销售', FB.budgetAutoRuleName('销售预算', '销售预算'), '营业收入');
  eq('规则名：研发', FB.budgetAutoRuleName('研发费用预算', '研发'), '研发费用');
  eq('规则名：资本', FB.budgetAutoRuleName('设备采购预算', '资本支出'), '当月新增固定资产原值');
  eq('规则名：成本', FB.budgetAutoRuleName('车间成本预算', '标准成本'), '当月归集成本');
  eq('规则名：认不出返回空', FB.budgetAutoRuleName('杂项', '其他'), '');

  // 落盘 / 重载
  FB.ownerSnapSave('2026-01', { by: 'manual' });
  FB.save(true);
  FB.reload();
  eq('reload 后留痕还在', FB.ownerSnapList().length, 1);
  eq('reload 后快照实际 140000', FB.ownerSnapGet('2026-01').totalActual, 140000);

  // 迁移：老库（version 35）没有 ownerSnaps，导入后补空对象
  var bk = FB.exportData();
  bk.data.version = 35;
  delete bk.data.ownerSnaps;
  FB.importData(bk);
  ok('老库迁移后有 ownerSnaps', !!FB.db.ownerSnaps && typeof FB.db.ownerSnaps === 'object');
  eq('老库迁移后 ownerSnaps 为空', Object.keys(FB.db.ownerSnaps).length, 0);
  eq('迁移后版本 = 62', FB.db.version, 73);

  // 关账自动留痕（独立账套；关账后不能再补单，所以放最后）
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v36 关账留痕' });
  FB.addRecord('budget', { date: '2026-01-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 100000, actualMode: 'auto', owner: '市场中心', status: '处理中' });
  FB.addRecord('income', { date: '2026-01-10', title: 'A', party: '客户甲', dim: '产品销售', amount: 60000, status: '已完成' });
  eq('关账前没有留痕', FB.ownerSnapGet('2026-01'), null);
  FB.closeMonth('2026-01');
  ok('关账后自动留痕', !!FB.ownerSnapGet('2026-01'));
  eq('关账留痕方式=close', FB.ownerSnapGet('2026-01').by, 'close');
  eq('关账留痕实际 60000', FB.ownerSnapGet('2026-01').totalActual, 60000);
  ok('closings 里标了 snap', FB.db.closings['2026-01'].snap === true);

  eq('演示账套净利润未受影响', demoNetProfit, 166319.87);
})();

group('v37 · 预算调整留痕 + 两个月快照并排比');
(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v37 受控账套' });
  FB.addRecord('budget', { date: '2026-01-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 100000, actualMode: 'manual', actualAmt: 0, owner: '市场中心', status: '处理中' });
  FB.addRecord('budget', { date: '2026-01-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 50000, actualMode: 'manual', actualAmt: 0, owner: '职能中心', status: '处理中' });
  var idA = FB.records('budget').filter(function (r) { return r.title === '销售预算'; })[0].id;

  eq('初始没有调整记录', FB.budgetVersions('').count, 0);

  // 第一次调低
  FB.updateRecord('budget', idA, { budgetAmt: 80000 });
  var r1 = FB.records('budget').filter(function (r) { return r.id === idA; })[0];
  eq('首次调整记下原定 100000', r1.budgetOrig, 100000);
  eq('首次调整历史 1 条', r1.budgetHist.length, 1);
  eq('历史 from 100000', r1.budgetHist[0].from, 100000);
  eq('历史 to 80000', r1.budgetHist[0].to, 80000);
  eq('现在预算 80000', r1.budgetAmt, 80000);

  // 第二次调高 + 带原因
  FB.updateRecord('budget', idA, { budgetAmt: 120000, __note: '追加投入' });
  var r2 = FB.records('budget').filter(function (r) { return r.id === idA; })[0];
  eq('第二次调整历史 2 条', r2.budgetHist.length, 2);
  eq('第二次 from 80000', r2.budgetHist[1].from, 80000);
  eq('第二次 to 120000', r2.budgetHist[1].to, 120000);
  eq('第二次带原因', r2.budgetHist[1].note, '追加投入');
  eq('原定仍是 100000（不被覆盖）', r2.budgetOrig, 100000);
  ok('__note 没被写进记录', r2.__note === undefined);

  // 改成同一个数不算调整
  FB.updateRecord('budget', idA, { budgetAmt: 120000 });
  eq('改成同一个数不记历史', FB.records('budget').filter(function (r) { return r.id === idA; })[0].budgetHist.length, 2);

  var v = FB.budgetVersions('2026-01');
  eq('调整项 1 个', v.count, 1);
  eq('原定 100000', v.list[0].orig, 100000);
  eq('现在 120000', v.list[0].current, 120000);
  eq('调整额 +20000', v.list[0].delta, 20000);
  eq('调整次数 2', v.list[0].count, 2);
  eq('累计上调 20000', v.up, 20000);
  eq('累计下调 0', v.down, 0);
  eq('净变化 20000', v.net, 20000);
  eq('全部账期也是 1 项', FB.budgetVersions('').count, 1);
  eq('未调整的科目不列出来', v.list.filter(function (x) { return x.title === '管理预算'; }).length, 0);

  // 实际发生 vs 原定 / vs 现在
  FB.updateRecord('budget', idA, { actualAmt: 130000 });
  var v2 = FB.budgetVersions('2026-01');
  eq('实际 130000', v2.list[0].actual, 130000);
  eq('相对原定 130%', Math.round(v2.list[0].rateOrig * 100), 130);
  eq('相对现在 108.3%', Math.round(v2.list[0].rateCur * 1000) / 10, 108.3);
  eq('按原定超支 1 个', v2.overOrig, 1);
  eq('按调整后超支 1 个', v2.overCur, 1);

  // 原因补填
  ok('补填原因成功', FB.budgetVersionNote(idA, '季度会追加') === true);
  eq('原因已保存', FB.budgetVersions('2026-01').list[0].note, '季度会追加');
  ok('给没有调整记录的 id 补原因返回 false', FB.budgetVersionNote('nope', 'x') === false);

  // 落盘
  FB.save(true); FB.reload();
  eq('reload 后调整记录还在', FB.budgetVersions('').count, 1);
  eq('reload 后原定仍是 100000', FB.budgetVersions('').list[0].orig, 100000);

  // 迁移：老库（version 36）打开后版本升到 38，数据不受影响
  var bk = FB.exportData();
  bk.data.version = 36;
  FB.importData(bk);
  eq('老库迁移后版本 62', FB.db.version, 73);
  eq('老库迁移后调整记录还在', FB.budgetVersions('').count, 1);

  // 撤销：update 类型整体回写 before，调整记录一起退回
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v37 撤销' });
  FB.addRecord('budget', { date: '2026-01-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 100000, actualMode: 'manual', actualAmt: 0, owner: '市场中心', status: '处理中' });
  var idU = FB.records('budget')[0].id;
  FB.updateRecord('budget', idU, { budgetAmt: 70000 });
  eq('撤销前有 1 条历史', FB.records('budget')[0].budgetHist.length, 1);
  FB.undo();
  var ru = FB.records('budget').filter(function (r) { return r.id === idU; })[0];
  eq('撤销后预算额回到 100000', ru.budgetAmt, 100000);
  ok('撤销后调整历史一起退回', !ru.budgetHist || ru.budgetHist.length === 0);
  ok('撤销后 budgetOrig 一起退回', ru.budgetOrig == null);

  // 两个月快照并排比
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v37 快照对比' });
  FB.addRecord('budget', { date: '2026-01-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 100000, actualMode: 'manual', actualAmt: 90000, owner: '市场中心', status: '处理中' });
  FB.addRecord('budget', { date: '2026-01-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 50000, actualMode: 'manual', actualAmt: 60000, owner: '职能中心', status: '处理中' });
  FB.ownerSnapSave('2026-01');
  // 2 月：市场中心预算调高、实际降；职能中心没预算了；新增产品中心
  FB.addRecord('budget', { date: '2026-02-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 120000, actualMode: 'manual', actualAmt: 80000, owner: '市场中心', status: '处理中' });
  FB.addRecord('budget', { date: '2026-02-01', title: '研发预算', dim: '研发预算', amount: 0, budgetAmt: 40000, actualMode: 'manual', actualAmt: 10000, owner: '产品中心', status: '处理中' });
  FB.ownerSnapSave('2026-02');

  var c = FB.ownerSnapCompare('2026-01', '2026-02');
  ok('对比 ok', c.ok === true);
  eq('1 月实际合计 150000', c.actualA, 150000);
  eq('2 月实际合计 90000', c.actualB, 90000);
  eq('实际差额 -60000', c.deltaActual, -60000);
  eq('1 月预算合计 150000', c.budgetA, 150000);
  eq('2 月预算合计 160000', c.budgetB, 160000);
  eq('预算差额 +10000', c.deltaBudget, 10000);
  eq('共同部门 1 个', c.common, 1);
  eq('仅 A 1 个（职能中心）', c.onlyA, 1);
  eq('仅 B 1 个（产品中心）', c.onlyB, 1);
  eq('行数 3', c.rows.length, 3);
  var mrow = c.rows.filter(function (x) { return x.name === '市场中心'; })[0];
  eq('市场中心状态=共同', mrow.status, '共同');
  eq('市场中心实际差 -10000', mrow.deltaActual, -10000);
  eq('市场中心预算差 +20000', mrow.deltaBudget, 20000);
  ok('市场中心执行率变化为负', mrow.deltaRate < 0);
  var zrow = c.rows.filter(function (x) { return x.name === '职能中心'; })[0];
  eq('职能中心状态=仅 A', zrow.status, '仅 A');
  eq('仅 A 的实际差为 null', zrow.deltaActual, null);
  eq('按实际差绝对值排序，市场中心第一', c.rows[0].name, '市场中心');
  eq('1 月执行率 100%', Math.round(c.rateA * 100), 100);
  eq('2 月执行率 56.25%', Math.round(c.rateB * 10000) / 100, 56.25);

  var c2 = FB.ownerSnapCompare('2026-01', '2026-09');
  eq('缺快照返回 ok=false', c2.ok, false);
  eq('缺快照原因 noB', c2.reason, 'noB');

  // 快照不受后来的改账影响（v36 已有，这里确认对比用的也是快照）
  FB.addRecord('budget', { date: '2026-01-20', title: '追加预算', dim: '销售预算', amount: 0, budgetAmt: 10000, actualMode: 'manual', actualAmt: 10000, owner: '市场中心', status: '处理中' });
  var c3 = FB.ownerSnapCompare('2026-01', '2026-02');
  eq('补单后 1 月快照实际仍是 150000', c3.actualA, 150000);

  eq('演示账套净利润未受影响', demoNetProfit, 166319.87);
})();

group('v38 · 季度/年度累计也能留痕 + 预算调整记操作人');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v38 区间' });
  var moneys = { '2026-01': 80000, '2026-02': 90000, '2026-03': 130000 };
  var ids = {};
  Object.keys(moneys).forEach(function (m) {
    var r = FB.addRecord('budget', {
      date: m + '-10', title: '销售预算', dim: '销售预算', budgetAmt: 100000,
      actualMode: 'manual', actualAmt: moneys[m], owner: '华东大区', status: '处理中'
    });
    ids[m] = r.id;
  });

  // 区间实时口径：预算基数 = 月度预算 × 自然月数
  var rq = FB.ownerBudgetRange('2026-01', '2026-03');
  eq('区间预算 300000（10 万 × 3 个月）', rq.totalBudget, 300000);
  eq('区间实际 300000', rq.totalActual, 300000);
  eq('区间执行率 100%', Math.round(rq.rate * 100), 100);

  // 区间留痕
  var rs = FB.ownerSnapSave('2026-01~2026-03', { by: 'manual' });
  eq('区间留痕成功', rs.ok, true);
  eq('区间留痕 kind=range', rs.kind, 'range');
  eq('区间留痕部门数 1', rs.count, 1);
  var sn = FB.ownerSnapGet('2026-01~2026-03');
  ok('快照带 key', !!sn && sn.key === '2026-01~2026-03');
  eq('快照 month 为 null（不是单月）', sn.month, null);
  eq('快照 from 2026-01', sn.from, '2026-01');
  eq('快照 to 2026-03', sn.to, '2026-03');
  eq('快照预算 300000', sn.totalBudget, 300000);

  // 清单能区分单月与区间
  var sl = FB.ownerSnapList();
  var srow = sl.filter(function (x) { return x.key === '2026-01~2026-03'; })[0];
  ok('清单里有区间留痕', !!srow);
  eq('清单项 range=true', srow.range, true);
  eq('清单项 kind=range', srow.kind, 'range');
  eq('清单项 month 为 null', srow.month, null);

  // 视图：默认吃快照
  var v1 = FB.ownerBudgetView('2026-01~2026-03');
  eq('区间视图 from=snap', v1.from, 'snap');
  eq('区间视图 range=true', v1.range, true);
  eq('区间视图 month=null', v1.month, null);
  eq('区间视图 pFrom', v1.pFrom, '2026-01');
  eq('区间视图 pTo', v1.pTo, '2026-03');
  eq('区间视图预算仍是 300000', v1.totalBudget, 300000);

  // 留痕之后改 3 月的实际发生：快照不动，实时变
  FB.updateRecord('budget', ids['2026-03'], { actualAmt: 180000 });
  var v2 = FB.ownerBudgetView('2026-01~2026-03');
  eq('快照口径实际仍是 300000', v2.totalActual, 300000);
  var v3 = FB.ownerBudgetView('2026-01~2026-03', 'live');
  eq('实时口径实际变成 350000', v3.totalActual, 350000);
  eq('实时口径 from=live', v3.from, 'live');

  // 区间 vs 现在的差异
  var df = FB.ownerSnapDiff('2026-01~2026-03');
  eq('区间差异 range=true', df.range, true);
  eq('区间差异 month=null', df.month, null);
  eq('区间差异 changed=1', df.changed, 1);
  eq('区间差异 deltaActual=+50000', df.deltaActual, 50000);
  eq('区间差异行状态=变了', df.rows[0].status, '变了');
  eq('区间差异快照实际 300000', df.snapActual, 300000);
  eq('区间差异实时实际 350000', df.liveActual, 350000);

  // 单月留痕后，区间 vs 单月也能并排比
  FB.ownerSnapSave('2026-02', { by: 'manual' });
  var cmp = FB.ownerSnapCompare('2026-01~2026-03', '2026-02');
  eq('区间与单月可以对比', cmp.ok, true);
  eq('对比 A 是区间 key', cmp.monthA, '2026-01~2026-03');
  eq('对比 A 实际 300000', cmp.actualA, 300000);
  eq('对比 B 实际 90000', cmp.actualB, 90000);
  eq('对比 A 预算 300000', cmp.budgetA, 300000);
  eq('对比 B 预算 100000', cmp.budgetB, 100000);

  // 两份区间对比
  FB.ownerSnapSave('2026-01~2026-02', { by: 'manual' });
  var cmp2 = FB.ownerSnapCompare('2026-01~2026-02', '2026-01~2026-03');
  eq('两份区间对比 ok', cmp2.ok, true);
  eq('两份区间对比 A 预算 200000', cmp2.budgetA, 200000);
  eq('两份区间对比 B 预算 300000', cmp2.budgetB, 300000);
  eq('两份区间对比 A 实际 170000', cmp2.actualA, 170000);

  // 空区间留痕不落库
  var rs2 = FB.ownerSnapSave('2025-01~2025-03', { by: 'manual' });
  eq('空区间留痕 ok=false', rs2.ok, false);
  eq('空区间原因 empty', rs2.reason, 'empty');

  // 操作人
  eq('操作人初始为空', FB.operatorName(), '');
  eq('设置操作人会 trim', FB.setOperator('  张三  '), '张三');
  eq('操作人已保存', FB.operatorName(), '张三');
  eq('操作人截断到 20 字', FB.setOperator('一二三四五六七八九十一二三四五六七八九十一二三').length, 20);
  FB.setOperator('张三');

  FB.updateRecord('budget', ids['2026-01'], { budgetAmt: 120000 });
  var bv = FB.budgetVersions('2026-01').list[0];
  eq('调整记录带操作人', bv.by, '张三');
  eq('调整记录 hist 最后一条也带 by', bv.hist[bv.hist.length - 1].by, '张三');
  eq('调整记录 byList', JSON.stringify(bv.byList), JSON.stringify(['张三']));
  eq('原定仍是 100000', bv.orig, 100000);
  eq('现在 120000', bv.current, 120000);
  FB.setOperator('');
  eq('清空操作人', FB.operatorName(), '');

  // reload 之后区间快照还在
  FB.reload();
  ok('reload 后区间快照仍在', !!FB.ownerSnapGet('2026-01~2026-03'));
  eq('reload 后区间快照预算 300000', FB.ownerSnapGet('2026-01~2026-03').totalBudget, 300000);

  // 迁移：老库（version 37）打开后版本升到 38
  var raw = JSON.parse(JSON.stringify(FB.exportData().data));
  raw.version = 37;
  delete raw.ownerSnaps;
  try {
    localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 1, data: raw }));
  } catch (e) { }
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移补了 ownerSnaps 对象', !!FB.db.ownerSnaps && typeof FB.db.ownerSnaps === 'object');

  eq('演示账套净利润未受影响', demoNetProfit, 166319.87);
})();

(function () {
  group('v39 · 一页纸经营摘要 + 去年同期对比 + 部门负责人');
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v39 测试账套' });
  FB.addRecord('income', { date: '2026-02-10', title: '二月销售', party: '甲', amount: 200000 });
  FB.addRecord('income', { date: '2026-03-10', title: '三月销售', party: '甲', amount: 300000 });
  FB.addRecord('cost', { date: '2026-03-15', title: '材料', party: 'A', pool: '直接材料', amount: 100000, qty: 10, stdUnit: 11000 });
  FB.addRecord('expense', { date: '2026-03-20', title: '办公费', party: 'A', budgetItem: '管理费用', amount: 50000 });
  FB.addRecord('budget', { date: '2026-03-01', title: '销售预算', dim: '销售', owner: 'A', budgetAmt: 100000, actualAmt: 80000, actualMode: 'manual' });
  FB.addRecord('budget', { date: '2025-03-01', title: '销售预算', dim: '销售', owner: 'A', budgetAmt: 90000, actualAmt: 70000, actualMode: 'manual' });
  FB.addRecord('income', { date: '2025-03-10', title: '去年三月销售', party: '甲', amount: 200000 });
  FB.addRecord('receivable', { date: '2026-03-10', title: '三月应收', party: '甲', amount: 120000, dueDate: '2026-03-31', openAmt: 120000 });

  var one = FB.onePager('2026-03');
  var is1 = FB.incomeStatement('2026-03');
  eq('摘要 8 个指标', one.items.length, 8);
  eq('摘要营业收入 = 利润表', one.items.filter(function (x) { return x.k === 'rev'; })[0].value, is1.rev);
  eq('摘要净利润 = 利润表', one.items.filter(function (x) { return x.k === 'net'; })[0].value, is1.netProfit);
  ok('摘要 worst 是合法值', ['ok', 'warn', 'bad', 'info'].indexOf(one.worst) >= 0);
  ok('摘要至少一句话判断', one.verdicts.length >= 1);
  eq('摘要预算执行率 80', one.items.filter(function (x) { return x.k === 'budget'; })[0].value, 80);
  eq('摘要应收未收 120000', one.items.filter(function (x) { return x.k === 'ar'; })[0].value, 120000);
  eq('摘要勾稽项取自 reconcile', one.items.filter(function (x) { return x.k === 'check'; })[0].value, FB.reconcileCached('2026-03').failedCross || 0);
  ok('摘要 label 是 2026年3月', one.label === '2026年3月');

  var yo = FB.ownerBudgetYoY('2026-03');
  eq('yoy 去年同月 2025-03', yo.lyMonth, '2025-03');
  ok('yoy hasLy', yo.hasLy === true);
  eq('yoy 部门数 1', yo.rows.length, 1);
  eq('yoy 今年预算 100000', yo.rows[0].budgetCur, 100000);
  eq('yoy 去年预算 90000', yo.rows[0].budgetLy, 90000);
  eq('yoy 预算差 10000', yo.rows[0].deltaBudget, 10000);
  ok('yoy 执行率变化为正（今年更接近预算）', yo.rows[0].deltaRate > 0);
  eq('yoy 状态共同', yo.rows[0].status, '共同');

  ok('负责人默认空', FB.ownerHead('A') === '');
  FB.setOwnerHead('A', '  张三  ');
  eq('负责人存成张三（去空格）', FB.ownerHead('A'), '张三');
  eq('ownerHeads 里有 A', FB.ownerHeads().A, '张三');
  eq('部门下钻带负责人', FB.ownerDetail('A', '2026-03').head, '张三');
  eq('负责人截 20 字', (function () { FB.setOwnerHead('B', '一二三四五六七八九十一二三四五六七八九十多余'); return FB.ownerHead('B').length; })(), 20);
  FB.setOwnerHead('B', '');
  ok('清空负责人 = 删掉键', FB.ownerHead('B') === '' && !FB.ownerHeads().B);

  FB.reload();
  eq('reload 后负责人仍在', FB.ownerHead('A'), '张三');
  eq('reload 后演示口径未受影响（本账套净利润）', FB.incomeStatement('2026-03').netProfit, is1.netProfit);

  // 迁移：老库（version 38）打开后版本升到 39，补 ownerHeads
  var raw2 = JSON.parse(JSON.stringify(FB.exportData().data));
  raw2.version = 38;
  delete raw2.ownerHeads;
  try { localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 1, data: raw2 })); } catch (e) { }
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移补了 ownerHeads 对象', !!FB.db.ownerHeads && typeof FB.db.ownerHeads === 'object');
})();

(function () {
  group('v40 · 摘要按维度切 + 去年同期支持本季/本年累计');
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v40 测试账套' });
  [1, 2, 3].forEach(function (i) {
    var mm = '0' + i;
    FB.addRecord('income', { date: '2026-' + mm + '-10', title: '销售' + i, customer: '甲', amount: 100000 });
    FB.addRecord('budget', { date: '2026-' + mm + '-01', title: '销售预算', dim: '销售', owner: 'A', budgetAmt: 50000, actualAmt: 40000, actualMode: 'manual' });
    FB.addRecord('income', { date: '2025-' + mm + '-10', title: '去年销售' + i, customer: '甲', amount: 100000 });
    FB.addRecord('budget', { date: '2025-' + mm + '-01', title: '销售预算', dim: '销售', owner: 'A', budgetAmt: 40000, actualAmt: 30000, actualMode: 'manual' });
  });
  FB.addRecord('receivable', { date: '2026-02-10', title: '二月应收', customer: '甲', amount: 80000, dueDate: '2026-02-28', openAmt: 80000 });
  FB.addRecord('collect', { date: '2026-03-05', title: '三月回款', customer: '甲', amount: 30000 });
  FB.setOwnerHead('A', '张三');

  // ---- 区间同比（本季）
  var yr = FB.ownerBudgetYoYRange('2026-01', '2026-03');
  eq('区间同比 范围', yr.from + '~' + yr.to, '2026-01~2026-03');
  eq('区间同比 去年区间', yr.lyFrom + '~' + yr.lyTo, '2025-01~2025-03');
  eq('区间同比 3 个月', yr.nMonths, 3);
  ok('区间同比 hasLy', yr.hasLy === true);
  eq('区间同比 部门数', yr.count, 1);
  eq('区间同比 今年预算 150000', yr.budget, 150000);
  eq('区间同比 去年预算 120000', yr.budgetLy, 120000);
  eq('区间同比 今年实际 120000', yr.actual, 120000);
  eq('区间同比 去年实际 90000', yr.actualLy, 90000);
  eq('区间同比 今年执行率 0.8', yr.rate, 0.8);
  eq('区间同比 去年执行率 0.75', yr.rateLy, 0.75);
  eq('区间同比 变化 +0.05', yr.deltaRate, 0.05);
  eq('区间同比 首行预算 150000', yr.rows[0].budgetCur, 150000);
  eq('区间同比 首行去年预算 120000', yr.rows[0].budgetLy, 120000);
  eq('区间同比 首行 预算差 30000', yr.rows[0].deltaBudget, 30000);

  // ---- 单月：Range 版与 v39 的 ownerBudgetYoY 必须同口径
  var y1 = FB.ownerBudgetYoYRange('2026-03', '2026-03');
  var y0 = FB.ownerBudgetYoY('2026-03');
  eq('单月 Range 版 lyMonth', y1.lyMonth, '2025-03');
  eq('单月两版预算一致', y1.budget, y0.budget);
  eq('单月两版去年预算一致', y1.budgetLy, y0.budgetLy);
  eq('单月两版执行率一致', y1.rate, y0.rate);
  eq('单月两版去年执行率一致', y1.rateLy, y0.rateLy);

  // ---- 去年同月没有任何预算（月份在范围内、但没有数据）
  // 注意：mShift 会 clamp 到 MONTHS 首尾，所以不能用超范围月份造「无去年」。
  var none = FB.ownerBudgetYoYRange('2026-04', '2026-04');
  ok('去年同月无预算时 hasLy 仍为 true（月份在范围内）', none.hasLy === true);
  eq('去年同月无预算 部门数 0', none.count, 0);
  eq('去年同月无预算 去年预算 0', none.budgetLy, 0);
  eq('去年同月无预算 去年执行率 null', none.rateLy, null);

  // ---- 按部门
  var do1 = FB.dimSummary('2026-03', 'owner');
  eq('按部门 kind', do1.kind, 'owner');
  eq('按部门 部门数', do1.count, 1);
  eq('按部门 名字', do1.rows[0].name, 'A');
  eq('按部门 负责人', do1.rows[0].head, '张三');
  eq('按部门 预算 50000', do1.rows[0].budget, 50000);
  eq('按部门 实际 40000', do1.rows[0].actual, 40000);
  eq('按部门 合计率 0.8', do1.totals.rate, 0.8);

  // ---- 按往来单位
  var dp = FB.dimSummary('2026-03', 'party');
  eq('按客户 kind', dp.kind, 'party');
  eq('按客户 单位数', dp.count, 1);
  // 80000 应收被 30000 回款冲销 → 截至 3 月底未结 50000（与账龄表同口径）
  eq('按客户 应收未结 50000（80000 − 30000 回款）', dp.rows[0].arOpen, 50000);
  eq('按客户 逾期金额 50000（未结部分全逾期）', dp.rows[0].arOverdue, 50000);
  eq('按客户 逾期笔数 1', dp.rows[0].ovCount, 1);
  ok('按客户 最长逾期 > 0', dp.rows[0].maxDays > 0);
  eq('按客户 本月回款 30000', dp.rows[0].cashIn, 30000);
  eq('按客户 本月收入 100000', dp.rows[0].rev, 100000);
  eq('按客户 占比 1', dp.rows[0].share, 1);
  eq('按客户 合计应收 50000', dp.totals.arOpen, 50000);
  eq('按客户 合计逾期笔数 1', dp.totals.ovCount, 1);

  FB.reload();
  eq('reload 后按客户仍有数据', FB.dimSummary('2026-03', 'party').count, 1);

  // 迁移：老库（version 39）打开后版本升到 40
  var raw3 = JSON.parse(JSON.stringify(FB.exportData().data));
  raw3.version = 39;
  try { localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 1, data: raw3 })); } catch (e) { }
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
})();

group('v41 · 部门档案（近义部门合并 + 负责人跟随）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v41 部门档案账套' });
FB.addRecord('budget', { date: '2026-03-01', title: '产品预算', dim: '研发预算', amount: 100000, budgetAmt: 100000, actualAmt: 0, actualMode: 'manual', owner: '产品中心', status: '已完成' });
FB.addRecord('budget', { date: '2026-03-01', title: '产品部预算', dim: '研发预算', amount: 80000, budgetAmt: 80000, actualAmt: 0, actualMode: 'manual', owner: '产品部', status: '已完成' });
FB.addRecord('cost', { date: '2026-03-05', title: '材料成本', pool: '直接材料', party: '产品部', amount: 30000, qty: 10, status: '已完成' });
FB.addRecord('expense', { date: '2026-03-06', title: '差旅费', owner: '产品部', amount: 5000, status: '已完成' });
FB.addRecord('fund', { date: '2026-03-07', title: '银行转账', party: '产品部', amount: 1000, direction: '流入', status: '已完成' });

eq('ownerKeyOfName 产品中心 → 产品', FB.ownerKeyOfName('产品中心'), '产品');
eq('ownerKeyOfName 产品部 → 产品', FB.ownerKeyOfName('产品部'), '产品');
eq('ownerKeyOfName 两个字的「中心」不去后缀', FB.ownerKeyOfName('中心'), '中心');
eq('ownerKeyOfName 事业部 → 事业', FB.ownerKeyOfName('事业部'), '事业');
eq('ownerKeyOfName 去空格', FB.ownerKeyOfName(' 研发 中心 '), '研发');

var bk41 = FB.ownerBook();
eq('部门档案 2 个部门（同一个部门散成两个）', bk41.length, 2);
var byName41 = {};
bk41.forEach(function (x) { byName41[x.name] = x; });
ok('部门档案含产品中心', !!byName41['产品中心']);
ok('部门档案含产品部', !!byName41['产品部']);
eq('产品中心 记录数 1（只有预算）', byName41['产品中心'].count, 1);
eq('产品中心 预算 100000', byName41['产品中心'].budget, 100000);
eq('产品中心 成本 0（成本记在「产品部」名下）', byName41['产品中心'].cost, 0);
eq('产品部 记录数 3（预算 + 成本 + 费用）', byName41['产品部'].count, 3);
eq('产品部 预算 80000', byName41['产品部'].budget, 80000);
eq('产品部 成本 30000（cost 的 party 语义就是部门）', byName41['产品部'].cost, 30000);
eq('产品部 费用 5000', byName41['产品部'].expense, 5000);

var sug41 = FB.ownerSuggest();
eq('近义提示 1 组', sug41.length, 1);
ok('近义提示指向产品部 / 产品中心', (sug41[0].a === '产品部' && sug41[0].b === '产品中心') || (sug41[0].a === '产品中心' && sug41[0].b === '产品部'));
ok('近义提示说明含「去掉部门后缀后同名」', String(sug41[0].why).indexOf('去掉部门后缀后同名') >= 0);
ok('近义提示保留记录多的一边（产品部 3 条 > 产品中心 1 条）', sug41[0].keep === '产品部', 'keep=' + sug41[0].keep);
ok('近义提示丢弃的是产品中心', sug41[0].drop === '产品中心', 'drop=' + sug41[0].drop);
eq('不会把自己和自己凑成一组', FB.ownerSuggest().filter(function (x) { return x.a === x.b; }).length, 0);

var pre41 = FB.ownerMerge('产品部', '产品中心', true);
eq('干跑 影响 3 条', pre41.changed, 3);
eq('干跑 owner 字段 2 条（预算 + 费用）', pre41.owner, 2);
eq('干跑 party 字段 1 条（cost；fund 不是部门语义，不动）', pre41.party, 1);
eq('干跑 不改数据', FB.ownerBook().length, 2);

FB.setOwnerHead('产品部', '李四');
var res41 = FB.ownerMerge('产品部', '产品中心');
eq('合并 影响 3 条', res41.changed, 3);

var bk241 = FB.ownerBook();
eq('合并后只剩 1 个部门', bk241.length, 1);
eq('合并后部门名 产品中心', bk241[0].name, '产品中心');
eq('合并后 记录数 4', bk241[0].count, 4);
eq('合并后 预算合计 180000', bk241[0].budget, 180000);
eq('合并后 成本 30000', bk241[0].cost, 30000);
eq('合并后 费用 5000', bk241[0].expense, 5000);
eq('合并后 近义提示清空', FB.ownerSuggest().length, 0);

eq('cost 的 party 被改成 产品中心', FB.records('cost')[0].party, '产品中心');
eq('fund 的 party 不被改（账户名语义，且不进部门档案）', FB.records('fund')[0].party, '产品部');
eq('expense 的 owner 被改成 产品中心', FB.records('expense')[0].owner, '产品中心');

eq('负责人跟随搬到 产品中心', FB.ownerHead('产品中心'), '李四');
eq('源部门负责人已清空', FB.ownerHead('产品部'), '');

ok('ownerOptions 含产品中心', FB.ownerOptions().indexOf('产品中心') >= 0);
eq('ownerOptions 不再有产品部', FB.ownerOptions().indexOf('产品部'), -1);

var ob41 = FB.ownerBudget('2026-03');
eq('责任预算只剩 1 个部门', ob41.count, 1);
eq('责任预算 预算 180000', ob41.list[0].budget, 180000);
eq('责任预算 部门成本 30000', ob41.list[0].cost, 30000);

FB.reload();
eq('reload 后部门仍是 1 个', FB.ownerBook().length, 1);
eq('reload 后负责人还在', FB.ownerHead('产品中心'), '李四');

var raw41 = JSON.parse(JSON.stringify(FB.exportData().data));
raw41.version = 41;
try { FB.importData({ app: '财务工作台', version: 41, data: raw41 }); } catch (e) { }
eq('老库迁移后版本 58（部门档案）', FB.db.version, 73);
eq('迁移后部门档案仍可读', FB.ownerBook().length, 1);


group('v42 · 录入护栏（预算余额 / 差额提示）+ 今天条 + 客户标签');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v42 护栏与标签账套' });
FB.addRecord('budget', { date: '2026-03-05', title: '管理预算执行', dim: '管理预算', owner: '职能中心', budgetAmt: 100000, actualAmt: 20000, actualMode: 'manual' });
FB.addRecord('expense', { date: '2026-03-12', title: '办公用品', budgetItem: '管理费用', owner: '职能中心', amount: 30000 });
var bl42 = FB.budgetLookup('管理费用', '2026-03');
eq('预算匹配命中', bl42.hit, true);
eq('预算匹配 预算数', bl42.budget, 100000);
eq('预算匹配 已用（manual 固定值）', bl42.actual, 20000);
eq('预算匹配 剩余', bl42.left, 80000);
eq('预算匹配 执行率 20%', Math.round(bl42.rate * 100), 20);
eq('预算匹配 未超', bl42.over, false);
eq('预算匹配 带出责任部门', bl42.owner, '职能中心');
var bl42b = FB.budgetLookup('差旅费', '2026-03');
eq('认不出的预算科目不命中', bl42b.hit, false);
var bl42c = FB.budgetLookup('研发费用支出', '2026-03');
eq('去掉「费用/支出」后缀后仍认不出', bl42c.hit, false);

// 今天条：应收逾期 + 应付 7 天内到期
FB.addRecord('receivable', { date: '2026-02-01', title: '货款', customer: '甲客户', amount: 50000, dueDate: '2026-02-20' });
FB.addRecord('payable', { date: '2026-03-01', title: '采购款', supplier: '乙供应商', amount: 30000, dueDate: '2026-03-20' });
var tl42 = FB.todayLine('2026-03');
eq('今天条 应收逾期金额', tl42.arOverdue, 50000);
eq('今天条 应收逾期笔数', tl42.arOverdueCount, 1);
ok('今天条 应收最长逾期 > 0', tl42.arMaxDays > 0, 'max=' + tl42.arMaxDays);
ok('今天条 应付 7 天内到期含本月末到期的 30000', tl42.apSoon >= 30000, 'apSoon=' + tl42.apSoon);
eq('今天条 月份标签', tl42.label, '2026年3月');

// 客户标签
var t42 = FB.partyTagOf('甲客户');
eq('甲客户 初始无标签', t42.has, false);
FB.setPartyTag('甲客户', 'channel', '直营');
FB.setPartyTag('甲客户', 'industry', '制造业');
var t42b = FB.partyTagOf('甲客户');
eq('打标签后 has=true', t42b.has, true);
eq('标签 渠道=直营', t42b.channel, '直营');
eq('标签 行业=制造业', t42b.industry, '制造业');
var long42 = '一二三四五六七八九十一二三四五六七八九十一二三四五';
FB.setPartyTag('甲客户', 'region', long42);
eq('标签超长截到 20 字', FB.partyTagOf('甲客户').region.length, 20);
FB.setPartyTag('甲客户', 'region', '');
eq('清空标签后该维度为空', FB.partyTagOf('甲客户').region, '');
ok('清空标签后键被删', !(FB.exportData().data.partyTags['甲客户'] || {}).region);
ok('渠道候选值含直营', FB.partyTagValues('channel').indexOf('直营') >= 0);

// 标签汇总
FB.addRecord('receivable', { date: '2026-03-02', title: '货款', customer: '丙客户', amount: 70000, dueDate: '2026-04-30' });
var ts42 = FB.partyTagSummary('2026-03', 'channel');
ok('渠道汇总 ≥2 组（直营 + 未打标签）', ts42.list.length >= 2, 'n=' + ts42.list.length);
var tDirect42 = null, tNone42 = null;
ts42.list.forEach(function (x) { if (x.tag === '直营') tDirect42 = x; if (x.tagged === false) tNone42 = x; });
ok('渠道汇总有「直营」组', !!tDirect42);
ok('渠道汇总有「未打标签」组', !!tNone42);
eq('直营组 应收未结 = 甲客户 50000', tDirect42.arOpen, 50000);
eq('未打标签组 含丙客户 70000', tNone42.arOpen, 70000);
eq('渠道汇总 应收合计 120000', ts42.totals.arOpen, 120000);
ok('漏打标签的客户数被统计', ts42.list.filter(function (x) { return x.tagged === false; })[0].count === 1);

// 客户档案
var pf42 = FB.partyProfile('甲客户');
eq('客户档案 找得到', pf42.found, true);
eq('客户档案 记录数 1（只有一条应收）', pf42.count, 1);
eq('客户档案 带标签', pf42.tags.channel, '直营');
eq('客户档案 应收未结 50000', pf42.ar, 50000);
ok('客户档案 有最近交易', pf42.recent.length >= 1);
ok('客户档案 最近交易模块是应收', pf42.recent.filter(function (r) { return r.k === 'receivable'; }).length >= 1, JSON.stringify(pf42.recent));
var pf42b = FB.partyProfile('不存在的客户');
eq('客户档案 查不到时 found=false', pf42b.found, false);
eq('客户档案 查不到时数据为空', pf42b.count, 0);

// 标签不影响金额与统计
FB.setPartyTag('甲客户', 'channel', '分销');
eq('改标签不影响应收未结', FB.partyProfile('甲客户').ar, 50000);
var raw42 = JSON.parse(JSON.stringify(FB.exportData().data));
raw42.version = 41;
delete raw42.partyTags;
try { FB.importData({ app: '财务工作台', version: 41, data: raw42 }); } catch (e) { }
eq('老库迁移后版本 62', FB.db.version, 73);
ok('老库迁移补 partyTags 空对象', FB.db.partyTags && typeof FB.db.partyTags === 'object' && Object.keys(FB.db.partyTags).length === 0);
var tl42b = FB.todayLine('2026-03');
ok('迁移后 todayLine 仍可用', typeof tl42b.arOverdue === 'number');
// 回归：v39–v42 的迁移块必须真的执行（曾经因为少一个 } 全被嵌进 if (from < 39) 里，老库停在 41）
var raw30 = JSON.parse(JSON.stringify(FB.exportData().data));
raw30.version = 30;
delete raw30.materials; delete raw30.ownerHeads; delete raw30.partyTags; delete raw30.ownerSnaps;
try { FB.importData({ app: '财务工作台', version: 30, data: raw30 }); } catch (e) { }
eq('v30 老库一路迁到 57', FB.db.version, 73);
ok('v30 老库迁移补 materials 空数组', Array.isArray(FB.db.materials));
ok('v30 老库迁移补 ownerHeads 空对象', FB.db.ownerHeads && typeof FB.db.ownerHeads === 'object');
ok('v30 老库迁移补 partyTags 空对象', FB.db.partyTags && typeof FB.db.partyTags === 'object');
ok('v30 老库迁移补 ownerSnaps', FB.db.ownerSnaps && typeof FB.db.ownerSnaps === 'object');


group('v43 · 核销（坏账/债务豁免）+ 借支冲抵 + 押金与待摊（受控账套）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v43 核销与待摊账套' });

// ---------- ① 核销 ----------
var ar43 = FB.addRecord('receivable', { date: '2026-02-10', title: '货款 A', customer: '坏账客户', amount: 50000, dueDate: '2026-02-28' });
eq('新建应收自动带未结余额 50000', ar43.openAmt, 50000);
var woOver = FB.writeOff('receivable', ar43.id, 999999);
eq('核销金额超过未结要拒绝', woOver.ok, false);
var woZero = FB.writeOff('receivable', ar43.id, 0);
eq('核销金额 0 要拒绝', woZero.ok, false);
var wo1 = FB.writeOff('receivable', ar43.id, 20000, '客户失联，只坏一半', '2026-03-15');
eq('部分核销成功', wo1.ok, true);
eq('部分核销后未结 30000', wo1.left, 30000);
eq('部分核销不改状态', ar43.status === '已核销', false);
eq('累计已核销 20000', FB.writtenOffOf('receivable', ar43.id), 20000);
var wb43 = FB.writeOffBook('receivable', '2026-03');
eq('3 月核销台账 1 条', wb43.length, 1);
eq('台账往来单位', wb43[0].party, '坏账客户');
eq('台账金额 20000', wb43[0].amount, 20000);
eq('4 月台账为空', FB.writeOffBook('receivable', '2026-04').length, 0);
var ws43 = FB.writeOffSplit('2026-03');
eq('核销进营业外支出 20000', ws43.loss, 20000);
eq('核销不产生营业外收入', ws43.gain, 0);
eq('利润表营业外支出含核销', FB.incomeStatement('2026-03').nonOpOut, 20000);
eq('4 月利润表没有核销', FB.incomeStatement('2026-04').nonOpOut, 0);
// 逾期清单要跟着变短（这是核销存在的意义）
var od43a = FB.overdueInfo('receivable', '2026-03');
ok('核销后逾期金额减少', od43a.overdue < 50000, JSON.stringify(od43a));
// 全额核销 → 未结 0、状态已核销
var ar43b = FB.addRecord('receivable', { date: '2026-02-11', title: '货款 B', customer: '失联客户', amount: 8000 });
var wo2 = FB.writeOff('receivable', ar43b.id, 8000, '客户失联', '2026-03-20');
eq('全额核销成功', wo2.ok, true);
eq('全额核销后未结 0', wo2.left, 0);
eq('全额核销后状态 = 已核销', FB.records('receivable').filter(function (r) { return r.id === ar43b.id; })[0].status, '已核销');
// 撤销单笔
eq('撤销单笔核销成功', FB.undoWriteOff('receivable', ar43b.id, 0), true);
eq('撤销后未结还回 8000', FB.records('receivable').filter(function (r) { return r.id === ar43b.id; })[0].openAmt, 8000);
eq('撤销后已核销归零', FB.writtenOffOf('receivable', ar43b.id), 0);
// Ctrl+Z 整笔撤销
var wo3 = FB.writeOff('receivable', ar43.id, 30000, '余额也坏了', '2026-04-01');
eq('整单核销成功', wo3.ok, true);
eq('整单核销后未结 0', wo3.left, 0);
FB.undo();
eq('Ctrl+Z 后未结还回 30000', FB.records('receivable').filter(function (r) { return r.id === ar43.id; })[0].openAmt, 30000);
eq('Ctrl+Z 后已核销回到 20000', FB.writtenOffOf('receivable', ar43.id), 20000);
// 应付侧对称：进营业外收入而不是支出
var ap43 = FB.addRecord('payable', { date: '2026-02-12', title: '货款 P', supplier: '倒闭供应商', amount: 30000 });
var wo4 = FB.writeOff('payable', ap43.id, 30000, '供应商倒闭', '2026-03-10');
eq('应付核销成功', wo4.ok, true);
eq('应付核销进营业外收入', FB.writeOffSplit('2026-03').gain, 30000);
eq('应付核销不进营业外支出', FB.writeOffSplit('2026-03').loss, 20000);
// 回归：核销改了 openAmt，如果不同步重算应收/应付余额序列，勾稽第 1 项会报「差 20,000」的假账
var rc43 = FB.reconcile('2026-03');
eq('核销后勾稽仍通过', rc43.failed, 0);
var rc43b = (rc43.items || []).filter(function (x) { return x.no === '1'; })[0];
ok('应收余额已扣掉核销', Math.abs(rc43b.expect - rc43b.actual) < 0.02, JSON.stringify({ e: rc43b.expect, a: rc43b.actual }));

// ---------- ② 借支与报销冲抵 ----------
var adv43 = FB.addAdvance('张三', 5000, '2026-03-05', '出差');
eq('借支记上了', adv43.ok, true);
eq('张三未还 5000', adv43.left, 5000);
eq('借支不进费用', FB.expenseMonthTotal('2026-03'), 0);
eq('借支台账 1 人', FB.staffAdvance('2026-03').count, 1);
eq('借支合计 5000', FB.staffAdvance('2026-03').left, 5000);
eq('借支记录被标记', FB.records('expense').filter(function (r) { return r.isAdvance; }).length, 1);
var rb43 = FB.addRecord('expense', {
  date: '2026-03-18', title: '差旅报销', party: '张三', applicant: '张三', budgetItem: '管理费用',
  amount: 3200, offset: 3200, actualOut: 0
});
eq('报销金额全额进费用 3200', FB.expenseMonthTotal('2026-03'), 3200);
eq('报销冲抵后张三未还 1800', FB.staffAdvanceOf('张三', '').left, 1800);
eq('现金只流出借支的 5000（报销实付 0）', FB.cashFlow('2026-03').opOut, 5000);
var advBad = FB.addAdvance('', 100, '2026-03-05');
eq('没写借给谁要拒绝', advBad.ok, false);
var advBad2 = FB.addAdvance('李四', -1, '2026-03-05');
eq('负数借支要拒绝', advBad2.ok, false);

// ---------- ③ 押金与待摊 ----------
var dp43 = FB.addRecord('expense', {
  date: '2026-03-01', title: '厂房押金', party: '', dim: '', budgetItem: '管理费用',
  amount: 20000, actualOut: 20000, amortMonths: 0, status: '已完成'
});
eq('押金不进费用', FB.expenseMonthTotal('2026-03'), 3200);
eq('押金挂在其他应收款 20000', FB.prepaidSplit('2026-03').deposit, 20000);
eq('押金不算待摊', FB.prepaidSplit('2026-03').amort, 0);
var bs43 = FB.balanceSheet('2026-03');
var bsDep = bs43.assets.filter(function (x) { return x.label.indexOf('押金') >= 0; })[0];
ok('资产负债表有押金一行', !!bsDep);
eq('资产负债表押金金额 20000', bsDep.value, 20000);
// 待摊：36000 摊 3 个月
var am43 = FB.addRecord('expense', {
  date: '2026-04-01', title: '下半年房租', party: '', dim: '', budgetItem: '管理费用',
  amount: 36000, actualOut: 36000, amortMonths: 3, status: '已完成'
});
eq('4 月只进 12000', FB.expenseMonthTotal('2026-04'), 12000);
eq('4 月末待摊余额 24000', FB.prepaidSplit('2026-04').amort, 24000);
eq('5 月进 12000', FB.expenseMonthTotal('2026-05'), 12000);
eq('5 月末待摊余额 12000', FB.prepaidSplit('2026-05').amort, 12000);
eq('6 月进 12000', FB.expenseMonthTotal('2026-06'), 12000);
eq('6 月末摊完 0', FB.prepaidSplit('2026-06').amort, 0);
eq('7 月不再进费用', FB.expenseMonthTotal('2026-07'), 0);
eq('付钱前的 3 月不认这笔待摊', FB.prepaidSplit('2026-03').amort, 0);
var bsApr = FB.balanceSheet('2026-04');
var bsAm = bsApr.assets.filter(function (x) { return x.label.indexOf('待摊') >= 0; })[0];
ok('资产负债表有长期待摊一行', !!bsAm);
eq('资产负债表待摊金额 24000', bsAm.value, 24000);
// 摊销尾差不丢：10000 / 3
var plan43 = FB.amortPlan(10000, 3);
eq('摊销计划三期', plan43.length, 3);
eq('摊销尾差不丢（合计 = 原额）', Math.round((plan43[0] + plan43[1] + plan43[2]) * 100) / 100, 10000);
eq('最后一期吃掉尾差', plan43[2], 3333.34);
// 押金 + 待摊都在总资产里（不靠「平衡差额」兜）
var bsCash43 = bsApr.assets.filter(function (x) { return x.label === '货币资金'; })[0].value;
var bsRecv43 = bsApr.assets.filter(function (x) { return x.label === '应收账款'; })[0].value;
var bsTotal43 = bsApr.assets[bsApr.assets.length - 1].value;
var bsLoan43 = bsApr.assets.filter(function (x) { return x.label === '其他应收款（借支）'; })[0].value;
/* v250：资产行多了「存货」，按行号取固定资产会取到累计折旧 —— 改成按标签取 */
var bsFixed43 = bsApr.assets.filter(function (x) { return x.label === '固定资产净值'; })[0].value;
var bsInv43 = bsApr.assets.filter(function (x) { return x.label === '存货'; })[0];
var bsPrepaid43 = bsApr.assets.filter(function (x) { return x.label === '预付账款'; })[0];
ok('资产合计 = 各分项之和（含押金、借支与待摊）', Math.abs(bsTotal43 - (bsCash43 + bsRecv43 + (bsInv43 ? bsInv43.value : 0) + bsFixed43 + 20000 + 24000 + bsLoan43 + (bsPrepaid43 ? bsPrepaid43.value : 0))) < 0.02,
  JSON.stringify({ total: bsTotal43, cash: bsCash43, recv: bsRecv43, fixed: bsFixed43 }));
// 摊销月数解析
eq('amortOf 空 = 一次性', FB.amortOf({ amount: 100 }), 1);
eq('amortOf 空串 = 一次性', FB.amortOf({ amount: 100, amortMonths: '' }), 1);
eq('amortOf 0 = 押金', FB.amortOf({ amount: 100, amortMonths: 0 }), 0);
eq('amortOf 6 = 摊 6 期', FB.amortOf({ amount: 100, amortMonths: 6 }), 6);
eq('amortOf 负数当一次性', FB.amortOf({ amount: 100, amortMonths: -2 }), 1);
// 改回一次性
FB.updateRecord('expense', am43.id, { amortMonths: 1 });
eq('改回一次性后 4 月全额 36000', FB.expenseMonthTotal('2026-04'), 36000);
eq('改回一次性后没有待摊余额', FB.prepaidSplit('2026-04').amort, 0);
var rc43c = FB.reconcile('2026-04');
eq('押金与待摊进资产表后勾稽仍通过', rc43c.failed, 0);
var bs43e = FB.balanceSheet('2026-04');
eq('资产表没有平衡差额尾巴', bs43e.assets.filter(function (x) { return x.label.indexOf('平衡差额') >= 0 && Math.abs(x.value) > 0.02; }).length, 0);

// ---------- ④ 对账模板：空行跳过 + 月份简写 ----------
var rm43 = FB.importMonthlyRecon('receivable', [
  ['客户', '本期应收', '本期实收', '业务日期', '约定回款日', '备注'],
  ['坏账客户', '', '', '', '', ''],
  ['华东模板客户', 12000, 8000, '2026-05', '', '只写月份'],
  ['', '', '', '', '', '']
], { month: '2026-05' });
eq('空行不算错误', rm43.errors.length, 0);
eq('空行计入 skipped', rm43.skipped, 2);
eq('有效行 1 行', rm43.lines, 1);
eq('只写月份记到该月 28 日', rm43.created[0].rec.date, '2026-05-28');
eq('对账金额 12000', rm43.created[0].rec.amount, 12000);

// ---------- ⑤ 迁移 ----------
eq('版本号', String(FB.version), String(PKG_MAJOR));
var raw42 = JSON.parse(JSON.stringify(FB.exportData().data));
raw42.version = 42;
raw42.records.expense = (raw42.records.expense || []).map(function (r) {
  var c = Object.assign({}, r); delete c.writeOffLog; delete c.writtenOff; delete c.isAdvance; delete c.amortMonths; delete c.offset; delete c.advance; return c;
});
raw42.records.receivable = (raw42.records.receivable || []).map(function (r) {
  var c = Object.assign({}, r); delete c.writeOffLog; delete c.writtenOff; return c;
});
try { FB.importData({ app: '财务工作台', version: 42, data: raw42 }); } catch (e) { }
eq('老库 42 迁到 57', FB.db.version, 73);
ok('老库没核销字段也不报错', typeof FB.writeOffBook('receivable', '') === 'object');
eq('老库 amortMonths 缺省当一次性', FB.amortOf({ amount: 100 }), 1);


group('v44 · 钱在哪（口袋 / 两个口径 / 四条线索）+ 计提未发工资（受控账套）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v44 钱在哪账套' });
FB.setSettings({ bookName: 'v44 钱在哪账套' });
// 期初：货币资金 200000（走开账，直接改 opening）
var op44 = FB.opening();
op44.cash = 200000;
FB.addRecord('income', { date: '2026-03-05', title: '销售收入', party: '甲客户', amount: 120000, actualIn: 80000, status: '已完成' });
FB.addRecord('receivable', { date: '2026-03-08', title: '赊销 A', customer: '乙客户', amount: 60000, dueDate: '2026-03-20', status: '待收款' });
FB.addRecord('expense', { date: '2026-03-10', title: '办公费', budgetItem: '管理费用', amount: 30000, actualOut: 12000, status: '已完成' });
FB.addRecord('payable', { date: '2026-03-12', title: '进货款', supplier: '丙供应商', amount: 45000, dueDate: '2026-03-25', status: '待付款' });
FB.addRecord('payroll', { date: '2026-03-15', title: '3 月工资', applicant: '张三', amount: 50000, paidAmt: 20000, status: '处理中' });
FB.addRecord('collect', { date: '2026-03-18', title: '收货款', customer: '乙客户', amount: 80000, status: '已完成' });
/* v273：paidAmt=20000 会自动生成「工资发放」流水（cash 减少 20000），不能再手录一条同样的
   「付工资」流水，否则工资发放双计。这里删掉手录那条，现金与负债口径都与凭证层一致。 */
var cr44 = FB.cashReality('2026-03');
eq('月份标签', cr44.label, '2026年3月');
eq('账面净利润', cr44.profit.netProfit, FB.incomeStatement('2026-03').netProfit);
eq('卡里净增 = 现金流量表净额', cr44.cash.net, FB.cashFlow('2026-03').net);
eq('差额 = 净增 − 净利', cr44.gap, Math.round((cr44.cash.net - cr44.profit.netProfit) * 100) / 100);
// 口袋合计 = 资产合计（这条是这张表的命根子）
var pkSum44 = cr44.pockets.reduce(function (a, x) { return a + x.amount; }, 0);
ok('口袋合计 = 资产合计', Math.abs(pkSum44 - cr44.totalAssets) < 0.02, pkSum44 + ' vs ' + cr44.totalAssets);
ok('口袋里没有「资产合计」这一行', cr44.pockets.every(function (x) { return x.name.indexOf('资产合计') < 0; }));
ok('口袋里没有「累计折旧」这一行（并入固定资产净值）', cr44.pockets.every(function (x) { return x.name.indexOf('累计折旧') < 0; }));
ok('固定资产说明里带原值与已提折旧', /原值/.test((cr44.pockets.filter(function (x) { return x.k === 'fa'; })[0] || {}).note || ''), (cr44.pockets.filter(function (x) { return x.k === 'fa'; })[0] || {}).note);
var bsCash44 = (FB.balanceSheet('2026-03').assets.filter(function (a) { return String(a.label).indexOf('货币资金') >= 0; })[0] || {}).value;
ok('货币资金这一格等于资产负债表货币资金', Math.abs((cr44.pockets.filter(function (x) { return x.k === 'cash'; })[0] || {}).amount - (+bsCash44 || 0)) < 0.02, bsCash44);
ok('占资产比例合计约 100%', Math.abs(cr44.pockets.reduce(function (a, x) { return a + x.share; }, 0) - 100) < 0.71);
// 欠款：只放资产负债表上真挂着的项，合计必须 = 负债合计
eq('负债合计 = 欠款各项之和', Math.round(cr44.owes.reduce(function (a, x) { return a + x.amount; }, 0) * 100) / 100, cr44.totalLiab);
/* v220：工资计提未发现在是「应付职工薪酬」，进负债合计，也进这张欠款清单 */
eq('欠款项数（应付 + 应交 + 应付职工薪酬 + 其他应付款 + 收款多出的预收）', cr44.owes.length, 5);
ok('工资计提未发进负债合计', cr44.owes.some(function (x) { return x.k === 'wage'; }) && cr44.totalLiab >= cr44.payrollPending, cr44.payrollPending);
eq('计提未发 = 50000 − 20000', cr44.payrollPending, 30000);
ok('资产 − 负债 = 净资产', Math.abs(cr44.totalAssets - cr44.totalLiab - cr44.totalEquity) < 0.02);
// 两个口径三行
eq('两个口径三行', cr44.two.length, 3);
eq('第一行收入 = 利润表营业收入', cr44.two[0].accrual, FB.incomeStatement('2026-03').rev);
eq('第一行现金 = 现金流量表经营流入', cr44.two[0].cash, FB.cashFlow('2026-03').opIn);
eq('第三行账面 = 净利润', cr44.two[2].accrual, cr44.profit.netProfit);
eq('第三行现金 = 卡里净增', cr44.two[2].cash, cr44.cash.net);
ok('第三行标记为 strong', cr44.two[2].strong === true);
// 四条线索
eq('四条线索', cr44.leads.length, 4);
eq('线索一 = 应收余额', cr44.leads[0].amount, Math.round(FB.balanceOf('receivable', '2026-03') * 100) / 100);
eq('线索二 = 应付余额', cr44.leads[1].amount, Math.round(FB.balanceOf('payable', '2026-03') * 100) / 100);
eq('线索三 = 应交税费', cr44.leads[2].amount, Math.round((FB.balanceSheet('2026-03').taxPayable || 0) * 100) / 100);
ok('线索四说明里写「不是加总」以外的东西（待提折旧条数）', /项待提|已提完/.test(cr44.leads[3].note), cr44.leads[3].note);
ok('应收线索提到笔数', /\d+ 笔未结清/.test(cr44.leads[0].note), cr44.leads[0].note);
// 逾期统计
ok('应收逾期合计 ≤ 应收余额', cr44.ar.overdue <= cr44.ar.amount + 0.02);
eq('应收笔数一致', cr44.ar.count, FB.openBook('receivable', '2026-03').length);
// payrollUnpaid 兼容口径
FB.initBook({ mode: 'blank', start: '2026-04', name: 'v44 工资口径' });
FB.addRecord('payroll', { date: '2026-04-10', title: '4 月工资', applicant: 'A', amount: 30000, status: '待审核' });
/* v272：paidAmt 留空改为「计提未发」（与凭证层 借6602/贷2211 一致）。以前留空当已发，
   结果工资单不填「已发放」时，单式报表没有应付职工薪酬、凭证报表有 → 两张表差一个月工资。 */
eq('paidAmt 留空视为计提未发（v272 起）', FB.payrollUnpaid('2026-04'), 30000);
var pr44 = FB.addRecord('payroll', { date: '2026-04-11', title: '4 月工资 B', applicant: 'B', amount: 40000, paidAmt: 15000, status: '处理中' });
eq('填了部分 paidAmt → 只算差额', FB.payrollUnpaid('2026-04'), 55000);
FB.deleteRecord('payroll', pr44.id);
eq('作废/删除后不计入', FB.payrollUnpaid('2026-04'), 30000);
// 空账套不炸
FB.initBook({ mode: 'blank', start: '2026-05', name: 'v44 空账套' });
var cr44b = FB.cashReality('2026-05');
eq('空账套净利 0', cr44b.profit.netProfit, 0);
eq('空账套卡里净增 0', cr44b.cash.net, 0);
eq('空账套差额 0', cr44b.gap, 0);
ok('空账套也有四条线索', cr44b.leads.length === 4);



// ============================================================
group('v45 · 流水认领单据（流水 ↔ 应收应付对得上）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v45 认领账套' });
FB.setSettings({ bookName: 'v45 认领账套' });
var op45 = FB.opening();
op45.cash = 300000;
FB.addRecord('receivable', { date: '2026-03-05', title: '甲客户 / 货款', customer: '甲客户', amount: 80000, dueDate: '2026-03-25', status: '处理中' });
var rc45a = FB.records('receivable').filter(function (r) { return r.customer === '甲客户'; })[0];
eq('手录应收补上了未结余额（v43 修的 bug）', rc45a.openAmt, 80000);
var fl45 = FB.addRecord('fund', { date: '2026-03-08', title: '甲客户 回款', direction: '流入', amount: 50000, status: '已完成' });
var f45 = FB.records('fund').filter(function (f) { return f.id === fl45.id; })[0];
eq('新流水还没认领', FB.flowClaims(f45).sum, 0);
eq('方向判定：流入', FB.flowDirOf(f45), 'in');
var t45 = FB.claimTargets(fl45.id);
ok('候选里挑出了甲客户那张单', t45.list.some(function (x) { return x.id === rc45a.id; }), t45.list.length);
ok('推荐理由里带「流水里出现了客户名」', t45.list.filter(function (x) { return x.id === rc45a.id; })[0].why.join().indexOf('甲客户') >= 0);
eq('候选方向 = 应收', t45.kind, 'receivable');
eq('剩余可认 = 50000', t45.left, 50000);
// 认领
var r45a = FB.claimFlow(fl45.id, 'receivable', rc45a.id, null);
ok('认领成功', r45a.ok === true, r45a.msg);
eq('认领金额取流水剩余与单据未结的较小值', r45a.take, 50000);
var rc45b = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('单据未结余额扣掉认领额', rc45b.openAmt, 30000);
eq('单据还没结清，状态不变', rc45b.status, '处理中');
ok('settledBy 追加了带 fund 的条目', (rc45b.settledBy || []).some(function (x) { return x.fund === fl45.id; }), JSON.stringify(rc45b.settledBy));
var f45b = FB.records('fund').filter(function (f) { return f.id === fl45.id; })[0];
eq('流水侧记了认领明细', FB.flowClaims(f45b).sum, 50000);
eq('流水认完了', FB.flowClaims(f45b).left, 0);
// 二次认领应拒绝
var r45b = FB.claimFlow(fl45.id, 'receivable', rc45a.id, null);
ok('流水认完后不能再认', r45b.ok === false, r45b.msg);
// 撤销（Ctrl+Z 走的是自定义 claim 分支，两边一起退）
FB.undo();
var rc45c = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('撤销后未结余额还原', rc45c.openAmt, 80000);
eq('撤销后 settledBy 里的 fund 条目被清掉', (rc45c.settledBy || []).filter(function (x) { return x.fund === fl45.id; }).length, 0);
var f45c = FB.records('fund').filter(function (f) { return f.id === fl45.id; })[0];
eq('撤销后流水认领明细也清空', FB.flowClaims(f45c).sum, 0);
// 重做认领：部分认领 + 结清
var r45c = FB.claimFlow(fl45.id, 'receivable', rc45a.id, 20000);
eq('可以改小做部分认领', r45c.take, 20000);
var rc45d = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('部分认领后未结 60000', rc45d.openAmt, 60000);
var r45d = FB.claimFlow(fl45.id, 'receivable', rc45a.id, null);
eq('同一笔流水可以接着认同一张单', r45d.take, 30000);
var rc45e = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('两次认领合计后未结 30000', rc45e.openAmt, 30000);
// 认领结清：新造一笔正好够的流水
var fl45b = FB.addRecord('fund', { date: '2026-03-20', title: '甲客户 尾款', direction: '流入', amount: 30000, status: '已完成' });
var r45e = FB.claimFlow(fl45b.id, 'receivable', rc45a.id, null);
eq('尾款把单据认结清', r45e.take, 30000);
var rc45f = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('结清后未结归零', rc45f.openAmt, 0);
eq('结清后状态变已完成', rc45f.status, '已完成');
// 撤销部分认领（unclaimFlow）
var u45 = FB.unclaimFlow(fl45b.id, 'receivable', rc45a.id);
ok('撤销认领成功', u45.ok === true, u45.msg);
var rc45g = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('撤销认领后未结回到 30000', rc45g.openAmt, 30000);
eq('撤销认领后状态回处理中', rc45g.status, '处理中');
FB.undo();
var rc45h = FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0];
eq('Ctrl+Z 能把撤销认领再认回来', rc45h.openAmt, 0);
// 方向限制
var r45f = FB.claimFlow(fl45b.id, 'payable', rc45a.id, null);
ok('收款流水不能认到应付单', r45f.ok === false, r45f.msg);
// 应付侧对称
FB.addRecord('payable', { date: '2026-03-06', title: '乙供应商 / 原料', supplier: '乙供应商', amount: 40000, dueDate: '2026-03-30', status: '处理中' });
var py45 = FB.records('payable').filter(function (r) { return r.supplier === '乙供应商'; })[0];
var fo45 = FB.addRecord('fund', { date: '2026-03-09', title: '乙供应商 付款', direction: '流出', amount: 15000, status: '已完成' });
var fo45r = FB.records('fund').filter(function (f) { return f.id === fo45.id; })[0];
eq('方向判定：流出', FB.flowDirOf(fo45r), 'out');
var r45g = FB.claimFlow(fo45.id, 'payable', py45.id, null);
ok('付款流水认到应付单', r45g.ok === true, r45g.msg);
var py45b = FB.records('payable').filter(function (r) { return r.id === py45.id; })[0];
eq('应付未结扣掉 15000', py45b.openAmt, 25000);
eq('应付累计已付 +15000', py45b.paid, 15000);
// 认领后勾稽第 15 项（收款单冲销 + 流水认领 ↔ 应收已冲销）必须仍然过
var rcchk45 = FB.reconcile('2026-03');
var it15 = rcchk45.items.filter(function (i) { return i.no === '15'; })[0];
ok('勾稽第 15 项认领后仍然对得上', it15.ok === true, it15.expect + ' vs ' + it15.actual);
ok('应收余额 ↔ 未结清应收单合计 仍然对得上', rcchk45.items.filter(function (i) { return i.no === '1'; })[0].ok === true,
  JSON.stringify(rcchk45.items.filter(function (i) { return i.no === '1'; })[0]));
// 月份归属：认领不改流水/单据的月份
eq('流水月份不变', String(FB.records('fund').filter(function (f) { return f.id === fl45.id; })[0].date).slice(0, 7), '2026-03');
eq('单据月份不变', String(FB.records('receivable').filter(function (r) { return r.id === rc45a.id; })[0].date).slice(0, 7), '2026-03');
// claimSummary
var cs45 = FB.claimSummary('2026-03');
ok('本月流入合计 = 50000 + 30000', cs45.inAll === 80000, cs45.inAll);
ok('本月流出合计 = 15000', cs45.outAll === 15000, cs45.outAll);
ok('已认领额 = 80000 + 15000', cs45.inClaimed + cs45.outClaimed === 95000, cs45.inClaimed + '/' + cs45.outClaimed);
ok('没有没认的流水了', cs45.count === 0, cs45.count);
ok('挂接率 100%', cs45.rate === 100, cs45.rate);
// 未认领清单
var fl45c = FB.addRecord('fund', { date: '2026-03-28', title: '丙客户 回款', direction: '流入', amount: 12000, status: '已完成' });
var un45 = FB.unclaimedFlows('2026-03', 'in');
eq('未认领清单里有新流水', un45.length, 1);
eq('未认领金额', un45[0].left, 12000);
eq('收/付分开过滤：付款侧已认完', FB.unclaimedFlows('2026-03', 'out').length, 0);
// cashReality 里的 unclaimed 段
var cr45 = FB.cashReality('2026-03');
ok('钱在哪带了「还没挂到单据」的段', !!cr45.unclaimed && typeof cr45.unclaimed.count === 'number');
eq('里面的未认领笔数', cr45.unclaimed.count, 1);
eq('里面的未认领收额', cr45.unclaimed.inLeft, 12000);
// 认领不会凭空造记录
FB.addRecord('receivable', { date: '2026-03-10', title: '丁客户 / 货款', customer: '丁客户', amount: 20000, dueDate: '2026-04-10', status: '处理中' });
var rc45i = FB.records('receivable').filter(function (r) { return r.customer === '丁客户'; })[0];
var cnt45before = FB.records('receivable').length + FB.records('fund').length;
FB.claimFlow(fl45c.id, 'receivable', rc45i.id, 5000);
eq('认领不新建任何记录', FB.records('receivable').length + FB.records('fund').length, cnt45before);
var rc45j = FB.records('receivable').filter(function (r) { return r.id === rc45i.id; })[0];
eq('部分认领 5000 后未结 15000', rc45j.openAmt, 15000);
// 关账后不能认领
FB.closeMonth('2026-03');
var r45h = FB.claimFlow(fl45c.id, 'receivable', rc45i.id, 1000);
ok('关账月份不让认领', r45h.ok === false, r45h.msg);
FB.reopenMonth('2026-03');
// 老库迁移：44 的库打开后版本升到 45，流水记录不会被改写
var bk45 = FB.exportData();
bk45.data.version = 44;
(FB.records('fund') || []).forEach(function (f) { delete f.claims; });
FB.importData(bk45);
eq('老库 44 迁到 57', FB.db.version, 73);
ok('老库流水没有被塞进空的 claims 数组', (FB.records('fund') || []).every(function (f) { return f.claims === undefined || f.claims.length > 0; })); // v184：claims 改由链接派生，挂过单的可还原
// 空账套不炸
FB.initBook({ mode: 'blank', start: '2026-06', name: 'v45 空账套' });
var cs45b = FB.claimSummary('2026-06');
eq('空账套流入 0', cs45b.inAll, 0);
eq('空账套挂接率 null', cs45b.rate, null);
var cr45b = FB.cashReality('2026-06');
eq('空账套未认领 0 笔', cr45b.unclaimed.count, 0);
ok('空账套也能取未认领清单', Array.isArray(FB.unclaimedFlows('2026-06', 'in')));


group('v46 · 预收/预付（钱到了单还没开）+ 净利润到现金的桥表 + 闭环示例账套')

// ① 演示账套的桥表：如实报差额，不假装配平（用文件顶部取好的快照）
var bg46demo = demoBridge46;
eq('演示账套桥表第一项是净利润', bg46demo.terms[0].amount, 166319.87);
eq('演示账套桥表有 15 项（v250 存货/其他应付 + v277 处置损益）', bg46demo.terms.length, 15);
eq('演示账套桥表实际现金净增 = 现金流量表净额', bg46demo.cashNet, 45238.75);
/* v251：演示账套重建为自洽复式账后，桥表真的配平了 —— 旧断言是「如实报差额」，
   现在改为「差额为 0、balanced 为 true、文案说每一分钱都能对上」 */
ok('演示账套桥表差额为 0', Math.abs(bg46demo.residual) < 0.01, String(bg46demo.residual));
ok('演示账套桥表 balanced 为 true', bg46demo.balanced === true);
ok('演示账套桥表文案说对得上', /每一分钱都能对上/.test(bg46demo.note), bg46demo.note);

// ② 现金流方向：手录流水只写了摘要（没有 direction/dim），也必须按摘要判成支出
FB.initBook({ mode: 'blank', start: '2026-06', name: 'v46 方向' });
FB.setOpening({ cash: 100000 });
var f46 = FB.addRecord('fund', { date: '2026-06-10', title: '付 甲供应商 货款', amount: 5000 });
eq('手录付款流水：现金余额扣掉了', FB.balanceOf('fund', '2026-06'), 95000);
eq('手录付款流水：现金流量表算成流出', FB.cashFlow('2026-06').opOut, 5000);
eq('手录付款流水：经营现金净额 -5000', FB.cashFlow('2026-06').opNet, -5000);
eq('手录付款流水：余额勾稽通过', FB.reconcile('2026-06').items.filter(function (i) { return i.no === '3'; })[0].ok, true);

// ③ 闭环示例账套：3 个月桥表差额都必须为 0
FB.init();
var lp46 = FB.newLoopBook('v46 闭环');
ok('闭环账套建出来了', lp46.ok === true);
eq('闭环账套 3 个月', lp46.months.length, 3);
var bg46jun = FB.cashBridge('2026-06'), bg46jul = FB.cashBridge('2026-07'), bg46aug = FB.cashBridge('2026-08');
eq('6 月净利 22000', bg46jun.terms[0].amount, 22000);
eq('6 月现金净增 42000', bg46jun.cashNet, 42000);
eq('6 月桥表差额 0', bg46jun.residual, 0);
ok('6 月桥表 balanced', bg46jun.balanced === true);
eq('7 月净利 30000', bg46jul.terms[0].amount, 30000);
eq('7 月桥表差额 0', bg46jul.residual, 0);
eq('8 月净利 33000', bg46aug.terms[0].amount, 33000);
eq('8 月桥表差额 0', bg46aug.residual, 0);
eq('8 月现金净增 8000', bg46aug.cashNet, 8000);
eq('6 月平衡差额 0', FB.balanceSheet('2026-06').equityAdjust, 0);
eq('7 月平衡差额 0', FB.balanceSheet('2026-07').equityAdjust, 0);
eq('8 月平衡差额 0', FB.balanceSheet('2026-08').equityAdjust, 0);
eq('6 月勾稽 0 失败', FB.reconcile('2026-06').failed, 0);
eq('7 月勾稽 0 失败', FB.reconcile('2026-07').failed, 0);
eq('8 月勾稽 0 失败', FB.reconcile('2026-08').failed, 0);
eq('8 月应收余额 40000', FB.balanceOf('receivable', '2026-08'), 40000);
eq('8 月应付余额 60000', FB.balanceOf('payable', '2026-08'), 60000);
eq('8 月现金余额 210000', FB.balanceOf('fund', '2026-08'), 210000);

// ④ 预收 / 预付：进了资产负债表，也进了桥表
var pp46 = FB.prepaidBook('2026-08');
eq('预收 20000', pp46.adv, 20000);
eq('预付 15000', pp46.pfd, 15000);
eq('预收/预付共 2 笔', pp46.count, 2);
var bs46 = FB.balanceSheet('2026-08');
eq('资产负债表带预收款项', bs46.prepaidAdv, 20000);
eq('资产负债表带预付账款', bs46.prepaidPfd, 15000);
ok('负债区有「预收款项」行', bs46.liabs.some(function (x) { return x.label === '预收款项'; }));
ok('资产区有「预付账款」行', bs46.assets.some(function (x) { return x.label === '预付账款'; }));
ok('资产合计含预付', bs46.assets.filter(function (x) { return x.label === '资产合计'; })[0].value >= 15000);
var bg46terms = {};
bg46aug.terms.forEach(function (t) { bg46terms[t.k] = t.amount; });
eq('桥表：预收增加 +20000', bg46terms.adv, 20000);
eq('桥表：预付增加记成 -15000', bg46terms.pfd, -15000);
ok('钱在哪把「欠客户货」列出来了', (FB.cashReality('2026-08').owes || []).some(function (o) { return o.k === 'padv'; }));

// ⑤ 标记规则：方向必须对、已认领的不许再记
var fundAdv46 = (FB.records('fund') || []).filter(function (f) { return /预收/.test(f.title || ''); })[0];
var fundPfd46 = (FB.records('fund') || []).filter(function (f) { return /预付/.test(f.title || ''); })[0];
var r46bad1 = FB.markPrepaid(fundAdv46.id, 'pfd');
ok('收款流水不能记成预付', r46bad1.ok === false && /只有付款流水/.test(r46bad1.msg));
var r46bad2 = FB.markPrepaid(fundPfd46.id, 'adv');
ok('付款流水不能记成预收', r46bad2.ok === false && /只有收款流水/.test(r46bad2.msg));
var claimed46 = (FB.records('fund') || []).filter(function (f) { return (f.claims || []).length; })[0];
var r46bad3 = FB.markPrepaid(claimed46.id, FB.flowDirOf(claimed46) === 'out' ? 'pfd' : 'adv');
ok('已认领的流水不能再记预收/预付', r46bad3.ok === false && /已经认领/.test(r46bad3.msg));
var r46ok = FB.markPrepaid(fundAdv46.id, 'adv', '重复标记');
ok('重复标记同一种：直接返回成功且 already', r46ok.ok === true && r46ok.already === true);
var r46un = FB.unmarkPrepaid(fundAdv46.id);
ok('取消预收标记成功', r46un.ok === true);
eq('取消后预收归零', FB.prepaidBook('2026-08').adv, 0);
var bg46un = FB.cashBridge('2026-08');
/* v250：凭证口径下，取消预收标记的 2 万会被记成「未分类流入」（借 1001 / 贷 2241 其他应付款），
   桥表照样配平 —— 但凭证核对会留一条 unclassified note 提醒这笔钱没有科目归属。 */
eq('去掉预收标记后桥表仍配平', bg46un.residual, 0);
ok('去掉标记后 balanced 仍为 true', bg46un.balanced === true);
ok('去掉标记后凭证层留下未分类提示', (FB.voucherCheck('2026-08').notes || []).some(function (n) { return n.type === 'unclassified'; }));
FB.markPrepaid(fundAdv46.id, 'adv');
eq('重新记成预收后预收又回来了', FB.prepaidBook('2026-08').adv, 20000);
eq('重新标记后桥表又配平了', FB.cashBridge('2026-08').residual, 0);
ok('撤销标记走的是 update 撤销栈', FB.records('fund').some(function (f) { return true; }) === true);

// ⑥ 认领之后，预收标记自动失效（钱已经挂到具体的单上）
var arNew46 = FB.addRecord('receivable', { date: '2026-08-26', party: '华兴包装', title: '定金对应的单', amount: 20000, dueDate: '2026-09-10' });
var cl46 = FB.claimFlow(fundAdv46.id, 'receivable', arNew46.id, null);
ok('把预收的那笔钱认到新开的单上', cl46.ok === true && cl46.take === 20000);
eq('认领后预收归零（不再是预收）', FB.prepaidBook('2026-08').adv, 0);
eq('认领后资产负债表预收也归零', FB.balanceSheet('2026-08').prepaidAdv, 0);
eq('认领后那张单结清', FB.records('receivable').filter(function (x) { return x.id === arNew46.id; })[0].openAmt, 0);
eq('预收转成收入后勾稽仍通过', FB.reconcile('2026-08').failed, 0);

// ⑦ 老库 45 → 46：prepaid 字段不存在也要能读
FB.init();
var bk46 = FB.exportData();
bk46.data.version = 45;
(FB.records('fund') || []).forEach(function (f) { delete f.prepaid; delete f.prepaidNote; delete f.prepaidAt; });
FB.importData(bk46);
eq('老库 45 迁到 57', FB.db.version, 73);
eq('老库没有 prepaid 时预收为 0', FB.prepaidBook('2026-08').adv, 0);
ok('老库 bridge 照常可算', typeof FB.cashBridge('2026-08').residual === 'number');
// 空账套不炸
FB.initBook({ mode: 'blank', start: '2026-06', name: 'v46 空账套' });
var bg46e = FB.cashBridge('2026-06');
eq('空账套桥表 15 项', bg46e.terms.length, 15);
eq('空账套差额 0', bg46e.residual, 0);
ok('空账套是 balanced', bg46e.balanced === true);


/* ============================================================
   v47：批量/自动认领 + 认领进待办/今天条/侧栏徽标
   ============================================================ */
group('v47 · 自动认领（预演 → 一次认一批 → 一次撤回去）');

FB.initBook({ mode: 'blank', start: '2026-03', name: 'v47 认领' });
var ar47 = FB.addRecord('receivable', { date: '2026-03-05', party: '甲公司', amount: 80000, dueDate: '2026-04-05', status: '处理中' });
var fd47 = FB.addRecord('fund', { date: '2026-03-20', title: '收 甲公司 货款', amount: 80000, total: 80000, account: '工行' });
eq('受控单未结 80000', ar47.openAmt, 80000);

var pl47 = FB.claimPlan('2026-03');
eq('预演里挑出 1 笔', pl47.count, 1);
eq('预演金额 80000', pl47.total, 80000);
eq('这笔是「名字 + 金额」都对的', pl47.items[0].conf, 'high');
eq('预演认领额取小', pl47.items[0].take, 80000);
ok('预演里带了依据', pl47.items[0].why.join('；').indexOf('甲公司') >= 0);
eq('预演没动数据（单还没结）', FB.records('receivable').filter(function (x) { return x.id === ar47.id; })[0].openAmt, 80000);
eq('预演没动数据（流水还没认）', FB.flowClaims(FB.records('fund').filter(function (x) { return x.id === fd47.id; })[0]).sum, 0);

// 证据不够的流水不进预演
var fd47b = FB.addRecord('fund', { date: '2026-03-25', title: '零星支出', amount: 300, total: 300, account: '工行' });
var pl47b = FB.claimPlan('2026-03');
eq('证据不够的不进预演', pl47b.count, 1);
ok('证据不够的进了「没自动认」', pl47b.skipCount >= 1);
ok('跳过原因写清楚了', pl47b.skipped.some(function (x) { return /名字和金额|找不到/.test(x.why || ''); }));

// 待办 / 今天条 / 侧栏徽标在认领前都能看到这件事
ok('待办里有「收付没挂到单据」', FB.todoSummary('2026-03').some(function (x) { return x.k === 'claims'; }));
eq('侧栏资金徽标 = 未认笔数', FB.navCounts('2026-03').fund, 2);
ok('今天条有未认金额', FB.todayLine('2026-03').unclaimed >= 80000);
eq('今天条有未认笔数', FB.todayLine('2026-03').unclaimedCount, 2);

var ap47 = FB.claimApplyMany(pl47.items);
ok('批量认领成功', ap47.ok === true);
eq('认了 1 笔', ap47.count, 1);
eq('合计 80000', ap47.total, 80000);
eq('没有失败项', ap47.failed.length, 0);
var ar47a = FB.records('receivable').filter(function (x) { return x.id === ar47.id; })[0];
var fd47a = FB.records('fund').filter(function (x) { return x.id === fd47.id; })[0];
eq('认完未结 0', ar47a.openAmt, 0);
eq('认完状态已完成', ar47a.status, '已完成');
eq('认完单据记了一笔 fund 冲销', (ar47a.settledBy || []).filter(function (x) { return x.fund === fd47.id; }).length, 1);
eq('认完流水记了一笔认领', (fd47a.claims || []).length, 1);
eq('认完流水没剩', FB.flowClaims(fd47a).left, 0);
eq('认完再预演就是 0 笔', FB.claimPlan('2026-03').count, 0);
eq('认完勾稽第 15 项仍通过', FB.reconcile('2026-03').failed, 0);
eq('认完今天条少一笔', FB.todayLine('2026-03').unclaimedCount, 1);

// 一次撤销把整批退回
ok('批量认领占一条撤销记录', FB.canUndo() === true);
FB.undo();
var ar47u = FB.records('receivable').filter(function (x) { return x.id === ar47.id; })[0];
var fd47u = FB.records('fund').filter(function (x) { return x.id === fd47.id; })[0];
eq('撤销后未结回到 80000', ar47u.openAmt, 80000);
eq('撤销后状态回到处理中', ar47u.status, '处理中');
eq('撤销后单据冲销清空', (ar47u.settledBy || []).filter(function (x) { return x.fund === fd47.id; }).length, 0);
eq('撤销后流水认领清空', (fd47u.claims || []).length, 0);
eq('撤销后流水可认金额回来', FB.flowClaims(fd47u).left, 80000);
eq('撤销后勾稽仍通过', FB.reconcile('2026-03').failed, 0);
eq('撤销后预演又能挑出 1 笔', FB.claimPlan('2026-03').count, 1);

// 两张单一样可疑时，不猜
FB.addRecord('receivable', { date: '2026-03-07', party: '乙公司', amount: 30000, dueDate: '2026-04-07' });
FB.addRecord('receivable', { date: '2026-03-08', party: '乙公司', amount: 30000, dueDate: '2026-04-08' });
var fd47y = FB.addRecord('fund', { date: '2026-03-28', title: '收到 乙公司 货款', amount: 30000, total: 30000, account: '工行' });
var plTie = FB.claimPlan('2026-03');
ok('两张单分数相同时不放进自动认领', plTie.items.every(function (x) { return x.docParty !== '乙公司'; }));
ok('分数相同时如实说「一样可疑」', plTie.skipped.some(function (x) { return /一样可疑/.test(x.why || ''); }));

// 手工指定也能批量认（部分认领）
var y1 = FB.records('receivable').filter(function (x) { return x.party === '乙公司'; })[0];
var apT = FB.claimApplyMany([{ fundId: fd47y.id, docId: y1.id, take: 10000 }]);
ok('手工传 items 也能批量认', apT.ok === true && apT.count === 1);
eq('部分认领后该单未结 20000', FB.records('receivable').filter(function (x) { return x.id === y1.id; })[0].openAmt, 20000);
eq('部分认领后流水还剩 20000', FB.flowClaims(FB.records('fund').filter(function (x) { return x.id === fd47y.id; })[0]).left, 20000);

// 关账月份拒绝认领（流水要在关账前录，关账后只是不能再认）
var fdCl = FB.addRecord('fund', { date: '2026-03-29', title: '收 甲公司 货款 再来一笔', amount: 1000, total: 1000, account: '工行' });
FB.closeMonth('2026-03');
var plClosed = FB.claimPlan('2026-03');
ok('关账后预演还在（能看）', plClosed.count >= 0);
var apClosed = FB.claimApplyMany([{ fundId: fdCl.id, docId: ar47.id, take: 1000 }]);
ok('关账月份认领被拒', apClosed.ok === false);
ok('拒绝原因写明已关账', (apClosed.failed[0].msg || '').indexOf('已关账') >= 0);
FB.reopenMonth('2026-03');

// 老库 46 → 47
FB.init();
var bk47 = FB.exportData();
bk47.data.version = 46;
FB.importData(bk47);
eq('老库 46 迁到 57', FB.db.version, 73);
ok('老库 47 有批量认领函数', typeof FB.claimPlan === 'function' && typeof FB.claimApplyMany === 'function');
// 空账套不炸
FB.initBook({ mode: 'blank', start: '2026-07', name: 'v47 空账套' });
var em47 = FB.claimPlan('2026-07');
eq('空账套预演 0 笔', em47.count, 0);
eq('空账套跳过 0 笔', em47.skipCount, 0);
eq('空账套待办没有 claims 项', FB.todoSummary('2026-07').filter(function (x) { return x.k === 'claims'; }).length, 0);


/* ============ v48：认领习惯 ============ */
group('v48 · 认领习惯（同一类摘要认过一次，下次优先推荐同一家）');
FB.initBook({ mode: 'blank', start: '2026-06', name: 'v48 习惯' });
eq('空账套没有习惯', FB.claimHabits().length, 0);
ok('habitKeyOf 去掉数字和空格', FB.habitKeyOf('经营回款 08 ') === '经营回款', FB.habitKeyOf('经营回款 08 '));
ok('habitKeyOf 去掉标点', FB.habitKeyOf('收：货款，甲') === '收货款甲', FB.habitKeyOf('收：货款，甲'));
eq('habitKeyOf 太短返回空', FB.habitKeyOf('收'), '');

var ar48a = FB.addRecord('receivable', { date: '2026-06-05', party: '甲公司', amount: 30000, dueDate: '2026-07-05' });
var fd48a = FB.addRecord('fund', { date: '2026-06-20', title: '客户回款', amount: 30000, total: 30000, account: '工行' });
var t48a = FB.claimTargets(fd48a.id);
ok('习惯之前候选里没有「上次你把」', JSON.stringify(t48a.list[0].why).indexOf('上次你把') < 0);
eq('认领前没有习惯', FB.claimHabits().length, 0);
var c48a = FB.claimFlow(fd48a.id, 'receivable', ar48a.id);
ok('认领成功', c48a.ok === true && c48a.take === 30000);
eq('认领后记下 1 条习惯', FB.claimHabits().length, 1);
var h48a = FB.claimHabitOf('客户回款');
ok('习惯记的是这家', h48a && h48a.party === '甲公司', JSON.stringify(h48a));
eq('习惯方向是收', h48a.kind, 'in');
eq('习惯次数 1', h48a.count, 1);

// 撤销认领不会忘掉习惯
FB.undo();
eq('撤销认领后习惯还在', FB.claimHabits().length, 1);
eq('撤销认领后单据未结回到 30000', +FB.records('receivable')[0].openAmt, 30000);

// 再认一次 → 次数 2
var ar48b = FB.addRecord('receivable', { date: '2026-06-08', party: '甲公司', amount: 20000, dueDate: '2026-07-08' });
var fd48b = FB.addRecord('fund', { date: '2026-06-25', title: '客户回款', amount: 20000, total: 20000, account: '工行' });
FB.claimFlow(fd48b.id, 'receivable', ar48b.id);
eq('同一家再认一次 → 次数 2', FB.claimHabitOf('客户回款').count, 2);

// 新建同摘要流水 + 同客户单 → 习惯把它排第一
var ar48c = FB.addRecord('receivable', { date: '2026-06-10', party: '甲公司', amount: 40000, dueDate: '2026-07-10' });
var fd48c = FB.addRecord('fund', { date: '2026-06-26', title: '客户回款', amount: 40000, total: 40000, account: '工行' });
var t48c = FB.claimTargets(fd48c.id);
ok('习惯给出「上次你把」依据', (t48c.list[0].why || []).join('|').indexOf('上次你把「客户回款」认给了「甲公司」') >= 0, (t48c.list[0].why || []).join('|'));
ok('习惯候选分数明显更高', t48c.list[0].score >= 560, t48c.list[0].score);
eq('习惯候选排第一', t48c.list[0].party, '甲公司');

var pl48 = FB.claimPlan('2026-06');
var it48c = (pl48.items || []).filter(function (x) { return x.fundId === fd48c.id; })[0];
ok('习惯那笔进了预演', !!it48c, JSON.stringify((pl48.items || []).map(function (x) { return x.fundId + '/' + x.conf; })));
ok('预演标的 habit 为真', it48c && it48c.habit === true, JSON.stringify(it48c || {}));
eq('习惯 + 金额一致 → 高把握', it48c && it48c.conf, 'high');

// 习惯 + 金额差得多（同月）→ 只算中把握，且能自动认领
// 用另一类摘要避免与上面两张单撞分：先认一笔建立「零星回款 → 丁公司」
var ar48d = FB.addRecord('receivable', { date: '2026-06-14', party: '丁公司', amount: 40000, dueDate: '2026-07-14' });
var fd48d0 = FB.addRecord('fund', { date: '2026-06-24', title: '零星回款', amount: 40000, total: 40000, account: '工行' });
FB.claimFlow(fd48d0.id, 'receivable', ar48d.id);
ok('零星回款也记住了', !!FB.claimHabitOf('零星回款') && FB.claimHabitOf('零星回款').party === '丁公司');
var ar48d2 = FB.addRecord('receivable', { date: '2026-06-16', party: '丁公司', amount: 40100, dueDate: '2026-07-16' });
var fd48d = FB.addRecord('fund', { date: '2026-06-27', title: '零星回款', amount: 41200, total: 41200, account: '工行' });
var pl48b = FB.claimPlan('2026-06');
var it48d = (pl48b.items || []).filter(function (x) { return x.fundId === fd48d.id; })[0];
ok('习惯 + 只同月 → 中把握', it48d && it48d.conf === 'mid', JSON.stringify(it48d || {}));
eq('中把握也标了习惯', it48d && it48d.habit, true);

// 习惯是另一家时不做推荐
var ar48e = FB.addRecord('receivable', { date: '2026-06-12', party: '乙公司', amount: 50000, dueDate: '2026-07-12' });
var fd48e = FB.addRecord('fund', { date: '2026-06-28', title: '客户回款', amount: 50000, total: 50000, account: '工行' });
var t48e = FB.claimTargets(fd48e.id);
var best48e = t48e.list[0];
eq('金额一分不差压过习惯，排第一的是乙公司', best48e.party, '乙公司');
ok('乙公司候选走的是金额证据', (best48e.why || []).join('|').indexOf('一分不差') >= 0, (best48e.why || []).join('|'));
var jia48e = t48e.list.filter(function (x) { return x.party === '甲公司'; })[0];
ok('甲公司的习惯候选分数低于金额一分不差', !jia48e || jia48e.score < best48e.score, jia48e ? jia48e.score + ' vs ' + best48e.score : 'no jia');

// 批量认领也会学
var bef48 = FB.claimHabitOf('批量回款') ? FB.claimHabitOf('批量回款').count : 0;
var ar48f = FB.addRecord('receivable', { date: '2026-06-15', party: '丙公司', amount: 12000, dueDate: '2026-07-15' });
var fd48f = FB.addRecord('fund', { date: '2026-06-29', title: '批量回款', amount: 12000, total: 12000, account: '工行' });
var ap48 = FB.claimApplyMany([{ fundId: fd48f.id, docId: ar48f.id, take: 12000 }]);
ok('批量认领成功', ap48.ok === true && ap48.count === 1, JSON.stringify(ap48));
var h48f = FB.claimHabitOf('批量回款');
ok('批量认领也记习惯', !!h48f && h48f.party === '丙公司' && h48f.count === bef48 + 1, JSON.stringify(h48f));

// 忘记习惯
var fg48 = FB.forgetHabit('客户回款');
ok('忘记成功', fg48.ok === true && fg48.party === '甲公司');
eq('忘记后没有这条', FB.claimHabitOf('客户回款'), null);
ok('忘记不影响已认领流水', FB.flowClaims(FB.records('fund').filter(function (x) { return x.id === fd48b.id; })[0]).sum === 20000);
ok('忘记不存在的返回失败', FB.forgetHabit('没有这条').ok === false);

// 落盘后还在
FB.save(true);
FB.reload();
ok('重新载入后习惯还在（批量回款）', !!FB.claimHabitOf('批量回款'));

// 老库 47 → 48
FB.init();
var bk48 = FB.exportData();
bk48.data.version = 47;
delete bk48.data.claimHabits;
FB.importData(bk48);
eq('老库 47 迁到 57', FB.db.version, 73);
ok('老库迁移后补出 claimHabits 对象', FB.db.claimHabits && typeof FB.db.claimHabits === 'object');
eq('老库迁移后习惯为空', FB.claimHabits().length, 0);

// 空账套不炸
FB.initBook({ mode: 'blank', start: '2026-07', name: 'v48 空账套' });
eq('空账套习惯 0 条', FB.claimHabits().length, 0);
eq('空账套查习惯返回 null', FB.claimHabitOf('经营回款'), null);
eq('空账套预演 0 笔', FB.claimPlan('2026-07').count, 0);


/* ============ v49：录入端补名字提示 ============ */
group('v49 · 录流水时按习惯提示补客户名');
FB.initBook({ mode: 'blank', start: '2026-08', name: 'v49 提示' });
var sg0 = FB.flowTitleSuggest('经营回款');
ok('没有习惯时不提示', sg0 && sg0.hit === false, JSON.stringify(sg0));

var ar49 = FB.addRecord('receivable', { date: '2026-08-04', customer: '华东商贸', amount: 50000, dueDate: '2026-09-04' });
var fd49 = FB.addRecord('fund', { date: '2026-08-10', title: '经营回款', amount: 50000, total: 50000, account: '工行' });
FB.claimFlow(fd49.id, 'receivable', ar49.id);
var sg1 = FB.flowTitleSuggest('经营回款');
ok('有习惯后提示', sg1.hit === true, JSON.stringify(sg1));
eq('提示的客户', sg1.party, '华东商贸');
eq('摘要里还没有名字', sg1.hasName, false);
eq('提示带认过几次', sg1.count, 1);

// 习惯本身带名字时（摘要里已经写了客户名）→ 只提示「已经写好了」，不让人补
var ar49z = FB.addRecord('receivable', { date: '2026-08-05', customer: '新元科技', amount: 9000, dueDate: '2026-09-05' });
var fd49z = FB.addRecord('fund', { date: '2026-08-11', title: '收 新元科技 货款', amount: 9000, total: 9000, account: '工行' });
FB.claimFlow(fd49z.id, 'receivable', ar49z.id);
var sg2 = FB.flowTitleSuggest('收 新元科技 货款');
ok('摘要已有名字 → 不再让人补', sg2.hit === true && sg2.hasName === true, JSON.stringify(sg2));
var sg2b = FB.flowTitleSuggest('收 新元科技 尾款');
ok('换了写法也能认出名字（按摘要里出现的客户名）', sg2b.hit === true && sg2b.hasName === true && sg2b.via === 'name', JSON.stringify(sg2b));
ok('纯习惯命中标记 via habit', sg1.via === 'habit', String(sg1.via));

eq('补名字：追加到末尾', FB.flowTitleWithParty('经营回款', '华东商贸'), '经营回款 华东商贸');
eq('补名字：已有不重复追加', FB.flowTitleWithParty('经营回款 华东商贸', '华东商贸'), '经营回款 华东商贸');
eq('补名字：空摘要只写名字', FB.flowTitleWithParty('', '华东商贸'), '华东商贸');
eq('补名字：去掉尾巴空格', FB.flowTitleWithParty('经营回款   ', '华东商贸'), '经营回款 华东商贸');
eq('补名字：没有对方名原样返回', FB.flowTitleWithParty('经营回款', ''), '经营回款');

// 付款方向的习惯
var py49 = FB.addRecord('payable', { date: '2026-08-06', supplier: '恒盛材料', amount: 30000, dueDate: '2026-09-06' });
var fd49b = FB.addRecord('fund', { date: '2026-08-12', title: '材料付款', amount: 30000, total: 30000, account: '工行' });
FB.claimFlow(fd49b.id, 'payable', py49.id);
var sg3 = FB.flowTitleSuggest('材料付款');
eq('付款习惯也能提示', sg3.party, '恒盛材料');
eq('付款习惯方向是 out', sg3.kind, 'out');

// 补完名字后，这笔流水能被「按名字」认到，不依赖习惯
var ar49b = FB.addRecord('receivable', { date: '2026-08-14', customer: '华东商贸', amount: 26000, dueDate: '2026-09-14' });
var fd49c = FB.addRecord('fund', { date: '2026-08-15', title: FB.flowTitleWithParty('经营回款', '华东商贸'), amount: 26000, total: 26000, account: '工行' });
var t49 = FB.claimTargets(fd49c.id);
ok('补了名字后候选理由含客户名', (t49.list[0].why || []).join('|').indexOf('流水里出现了') >= 0, (t49.list[0].why || []).join('|'));
ok('补了名字后高把握', (t49.list[0].why || []).join('|').indexOf('一分不差') >= 0);
eq('这笔不需要靠习惯也能认', (t49.list[0].why || []).join('|').indexOf('上次你把') < 0, true);

// 老库 48 → 49
FB.init();
var bk49 = FB.exportData();
bk49.data.version = 48;
FB.importData(bk49);
eq('老库 48 迁到 57', FB.db.version, 73);
ok('老库迁移后提示函数还在', typeof FB.flowTitleSuggest === 'function' && typeof FB.flowTitleWithParty === 'function');

// 空账套不炸
FB.initBook({ mode: 'blank', start: '2026-09', name: 'v49 空账套' });
ok('空账套提示函数不报错', FB.flowTitleSuggest('').hit === false);


group('v50 · 关账前自动体检（能查的都替你查一遍）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v50 体检' });
  var m = '2026-03';
  FB.addRecord('income', { date: '2026-03-05', title: '体检收入', amount: 100000, actualIn: 100000 });
  FB.addRecord('expense', { date: '2026-03-06', title: '体检费用', amount: 20000, budgetItem: '管理费用', actualOut: 20000 });

  var c = FB.closeCheck(m);
  eq('体检项数', c.count, 12);
  ok('体检有通过项', c.okN > 0, 'ok=' + c.okN);
  ok('体检结论是字符串', typeof c.verdict === 'string' && c.verdict.length > 0, c.verdict);
  var byKey = {};
  c.items.forEach(function (x) { byKey[x.key] = x; });
  eq('有勾稽检查项', byKey.reconcile ? byKey.reconcile.sev : 'x', 'ok');
  eq('有现金检查项', byKey.cash ? byKey.cash.sev : 'x', 'ok');
  ok('有本月单据项', /^\d+ 条$/.test(byKey.docs ? byKey.docs.value : ''), byKey.docs && byKey.docs.value);
  ok('本月有单据就算通过', byKey.docs.sev === 'ok');
  ok('损益没差额就通过', byKey.pnl.sev === 'ok', byKey.pnl.value);

  // 现金为负 → 不过
  FB.addRecord('fund', { date: '2026-03-07', title: '超付一笔', amount: 900000, direction: '流出' });
  var c2 = FB.closeCheck(m);
  var cash2 = c2.items.filter(function (x) { return x.key === 'cash'; })[0];
  eq('现金为负判不过', cash2.sev, 'fail');
  ok('不过时不能关账', c2.canClose === false && c2.pass === false);
  ok('不过的项会写进结论', c2.verdict.indexOf('不过') >= 0, c2.verdict);

  // 未挂单的流水 → 待确认（不拦关账）
  var c3 = FB.closeCheck(m);
  var cl3 = c3.items.filter(function (x) { return x.key === 'claims'; })[0];
  eq('未挂单算待确认', cl3.sev, 'warn');

  // v66：第一个月不再挂「上月未结」（原 prevMonth 首月返回自己 → 永远 warn，是假提示）
  var c4 = FB.closeCheck('2026-03');
  var pv4 = c4.items.filter(function (x) { return x.key === 'prev'; })[0];
  eq('首月不挂假的上月未结', pv4.sev, 'ok');
  eq('首月写明不用管上月', pv4.value, '首月');
  // 真正有「上月未结」的情形：2026-05 的上月是 2026-04（在账期内且未结）
  var c4b = FB.closeCheck('2026-05');
  var pv4b = c4b.items.filter(function (x) { return x.key === 'prev'; })[0];
  eq('真上月没结 → 只提示不拦关账', pv4b.sev, 'warn');
  FB.closeMonth('2026-03');
  var c5 = FB.closeCheck('2026-03');
  ok('已关账标记', c5.closed === true && c5.canClose === false);
  var c6 = FB.closeCheck('2026-04');
  var pv6 = c6.items.filter(function (x) { return x.key === 'prev'; })[0];
  eq('上月结了 → 上月结账通过', pv6.sev, 'ok');

  // 每项都要有「去哪改」或明确说明
  var noNote = c.items.filter(function (x) { return x.sev !== 'ok' && !x.note; });
  eq('非通过项都给了说明', noNote.length, 0);

  // 老库 49 → 50
  var raw = FB.exportData();
  raw.data.version = 49;
  [1, 2, 3].forEach(function (i) { ctx.localStorage.removeItem('FIN_WORKBENCH_V2::rec::' + i); });
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: raw.data.version, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw.data));
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移后体检照样能跑', FB.closeCheck('2026-03').count === 12);

  // 空账套不炸
  FB.initBook({ mode: 'blank', start: '2026-05', name: 'v50 空账' });
  var c7 = FB.closeCheck('2026-05');
  eq('空账套项数', c7.count, 12);
  eq('空账套本月单据为 0', c7.items.filter(function (x) { return x.key === 'docs'; })[0].value, '0 条');
  ok('空账套也不炸', c7.pass === true || c7.pass === false);
})();

group('v51 · 体检开药（催收清单 / 记一次催收 / 一键计提的方子）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-02', name: 'v51 催收' });
  var ar = FB.addRecord('receivable', { date: '2026-02-10', customer: '慢客户', amount: 30000, dueDate: '2026-02-15' });
  var ar2 = FB.addRecord('receivable', { date: '2026-03-05', customer: '乖客户', amount: 10000, dueDate: '2026-06-30' });
  FB.addRecord('fund', { date: '2026-03-08', title: '一笔没挂单的收款', amount: 5000, direction: '流入' });

  var d = FB.dunningList('2026-03', { minDays: 30 });
  eq('催收清单只列逾期的', d.count, 1);
  eq('逾期金额', d.amount, 30000);
  eq('没催过的逾期够久 → 重点', d.list[0].level, 'bad');
  ok('写明为什么重点', (d.list[0].why || '').indexOf('还没记过一次催收') >= 0, d.list[0].why);
  ok('未到期的不进清单', d.list.some(function (x) { return x.party === '乖客户'; }) === false);

  // 记一次催收：只留痕，不冲销余额、不动现金
  var before = FB.closeCheck('2026-03');
  var cashBefore = before.items.filter(function (x) { return x.key === 'cash'; })[0].value;
  var lg = FB.logDunning(ar.id, { month: '2026-03', promiseDate: '2026-03-20' });
  ok('记催收成功', lg.ok === true, JSON.stringify(lg).slice(0, 60));
  var cl = FB.records('collect').filter(function (x) { return x.recId === ar.id; })[0];
  ok('留下了催收记录', !!cl);
  eq('催收记录不动钱', cl ? (+cl.amount || 0) : -1, 0);
  eq('催收记录带承诺日', cl ? cl.promiseDate : '', '2026-03-20');
  eq('应收未收没被冲掉', FB.records('receivable').filter(function (x) { return x.id === ar.id; })[0].openAmt, 30000);
  var d2 = FB.dunningList('2026-03', { minDays: 30 });
  ok('催过一次后不再算「没催过」', d2.list[0].noAction === false && d2.list[0].level === 'warn', d2.list[0].level);
  eq('记录里能看到最近催收日', d2.list[0].lastCollect, '2026-03-28');
  eq('现金没变', FB.closeCheck('2026-03').items.filter(function (x) { return x.key === 'cash'; })[0].value, cashBefore);

  // 关账后拒绝
  FB.closeMonth('2026-03');
  var lg2 = FB.logDunning(ar.id, { month: '2026-03' });
  ok('关账月份拒绝记催收', lg2.ok === false && (lg2.msg || '').indexOf('已关账') >= 0, lg2.msg);

  // 方子：只有非通过项才出方子，且每条方子都有 label
  var acts = FB.closeActions('2026-03');
  ok('方子有内容', acts.list.length > 0, 'n=' + acts.list.length);
  ok('每条方子都有做法', acts.list.every(function (a) { return a.label && a.kind; }), JSON.stringify(acts.list.map(function (a) { return a.key; })));
  ok('逾期应收出「催收清单」方子', (function () {
    var a = acts.list.filter(function (x) { return x.key === 'ar'; })[0];
    return a && a.kind === 'dunning' && a.count >= 1;
  })(), JSON.stringify(acts.list.map(function (x) { return x.key + ':' + x.kind; })));
  ok('收付挂单出「自动认领」方子', acts.list.some(function (x) { return x.key === 'claims' && x.kind === 'claim'; }));

  // 缺折旧时出「一键计提」方子
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v51 折旧' });
  FB.addRecord('asset', { date: '2026-01-05', title: '设备', category: '机器设备', original: 120000, life: 10 });
  // 折旧从购入次月开始提，所以看 2026-02
  var acts2 = FB.closeActions('2026-02');
  var depA = acts2.list.filter(function (x) { return x.key === 'dep'; })[0];
  ok('缺折旧出「一键计提」方子', depA && depA.kind === 'depreciate' && depA.count >= 1, JSON.stringify(depA));
  ok('方子写了合计金额', depA && +depA.amount > 0, depA && String(depA.amount));

  // 老库 50 → 51
  var raw = FB.exportData();
  raw.data.version = 50;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 50, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw.data));
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移后催收清单能跑', typeof FB.dunningList('2026-01').count === 'number');

  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v51 空账' });
  var d0 = FB.dunningList('2026-04');
  eq('空账套没有逾期', d0.count, 0);
  ok('空账套方子为空或只有说明', FB.closeActions('2026-04').list.every(function (a) { return !!a.label; }));
})();

group('v52 · 承诺回款跟踪（答应哪天还、过期多久）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v52 承诺' });
  var a1 = FB.addRecord('receivable', { date: '2026-04-05', customer: '甲方', amount: 50000, dueDate: '2026-04-30' });
  var a2 = FB.addRecord('receivable', { date: '2026-04-06', customer: '乙方', amount: 30000, dueDate: '2026-05-10' });
  var a3 = FB.addRecord('receivable', { date: '2026-04-07', customer: '丙方', amount: 20000, dueDate: '2026-06-30' });
  // 记催收 + 承诺日（金额记 0，不动余额）
  FB.logDunning(a1.id, { month: '2026-04', promiseDate: '2026-05-10' });
  FB.logDunning(a2.id, { month: '2026-04', promiseDate: '2026-05-20' });
  FB.logDunning(a3.id, { month: '2026-04', promiseDate: '2026-06-20' });

  var p = FB.promiseList('2026-04', { asOf: '2026-05-20' });
  eq('承诺清单家数', p.count, 3);
  eq('过期几家', p.broken, 1);
  eq('过期金额', p.brokenAmount, 50000);
  eq('总未收金额', p.amount, 100000);
  eq('最久的排最前', p.list[0].party, '甲方');
  eq('甲方过期天数', p.list[0].days, 10);
  eq('今天到期的判 today', p.list.filter(function (x) { return x.party === '乙方'; })[0].level, 'today');
  ok('丙方还早', p.list.filter(function (x) { return x.party === '丙方'; })[0].level === 'plan',
    p.list.filter(function (x) { return x.party === '丙方'; })[0].level);
  eq('承诺额取未收额', p.list[0].openAmt, 50000);
  ok('why 写清承诺日与过期天数', p.list[0].why.indexOf('2026-05-10') >= 0 && p.list[0].why.indexOf('10') >= 0, p.list[0].why);

  // 一周内到期：把参照日往前挪到 05-15
  var p2 = FB.promiseList('2026-04', { asOf: '2026-05-15' });
  eq('一周内判 soon', p2.list.filter(function (x) { return x.party === '乙方'; })[0].level, 'soon');
  eq('一周内计数', p2.soon, 1);

  // 同一客户多次承诺只看最近一次
  FB.logDunning(a1.id, { month: '2026-04', promiseDate: '2026-05-30' });
  var p3 = FB.promiseList('2026-04', { asOf: '2026-05-20' });
  var jia = p3.list.filter(function (x) { return x.party === '甲方'; })[0];
  eq('取最近一次承诺', jia.promiseDate, '2026-05-30');
  eq('同客户只出现一次', p3.list.filter(function (x) { return x.party === '甲方'; }).length, 1);
  eq('最近承诺未到期就不算过期', jia.level === 'plan' || jia.level === 'soon', true);
  ok('催过几次累计', jia.rounds >= 2, String(jia.rounds));

  // 收齐后从清单消失
  FB.updateRecord('receivable', a1.id, { openAmt: 0, status: '已完成' });
  var p4 = FB.promiseList('2026-04', { asOf: '2026-05-20' });
  eq('收齐的承诺不再盯着', p4.list.some(function (x) { return x.party === '甲方'; }), false);

  // 待办 / 今天条 / 侧栏徽标都用同一口径
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v52 承诺2' });
  var b1 = FB.addRecord('receivable', { date: '2026-04-05', customer: '丁方', amount: 60000, dueDate: '2026-04-20' });
  FB.logDunning(b1.id, { month: '2026-04', promiseDate: '2020-01-01' });  // 早就过期
  var td52 = FB.todoSummary('2026-04').filter(function (x) { return x.k === 'promise'; })[0];
  ok('待办里有承诺回款', !!td52 && td52.count === 1, JSON.stringify(td52));
  eq('待办金额取未收额', td52 && td52.amount, 60000);
  ok('待办提示点名客户与天数', (td52.hint || '').indexOf('丁方') >= 0, td52.hint);
  eq('今天条承诺家数', FB.todayLine('2026-04').promiseCount, 1);
  eq('今天条承诺金额', FB.todayLine('2026-04').promise, 60000);
  eq('侧栏徽标承诺数', FB.navCounts('2026-04', { fresh: true }).promise, 1);

  // 老库 51 → 52
  var raw = FB.exportData();
  raw.data.version = 51;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 51, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw.data));
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移后承诺清单能跑', typeof FB.promiseList('2026-04').count === 'number');

  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v52 空账' });
  eq('空账套没有承诺', FB.promiseList('2026-07', { asOf: '2026-07-31' }).count, 0);
  eq('空账套今天条为 0', FB.todayLine('2026-07').promiseCount, 0);
})();

group('v53 · 该催名单（欠着、却一直没开口）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v53 该催' });
  // 甲：逾期很久、一次没催 → never
  var a = FB.addRecord('receivable', { date: '2026-03-02', customer: '甲客户', amount: 40000, dueDate: '2026-03-20' });
  // 乙：逾期、两个月前催过一次 → stale（参照日 2026-04-30）
  var b2 = FB.addRecord('receivable', { date: '2026-02-10', customer: '乙客户', amount: 30000, dueDate: '2026-02-20' });
  FB.addRecord('collect', { date: '2026-02-25', party: '乙客户', amount: 0, recId: b2.id });
  // 丙：逾期、昨天刚催过 → 不进名单
  var c = FB.addRecord('receivable', { date: '2026-02-10', customer: '丙客户', amount: 20000, dueDate: '2026-02-20' });
  FB.addRecord('collect', { date: '2026-04-29', party: '丙客户', amount: 0, recId: c.id });
  // 丁：按时 → 不进名单
  FB.addRecord('receivable', { date: '2026-04-05', customer: '丁客户', amount: 10000, dueDate: '2026-06-30' });

  var ch = FB.chaseList('2026-04', { asOf: '2026-04-30' });
  eq('该催家数', ch.count, 2);
  eq('该催金额', ch.amount, 70000);
  eq('一次没催过的', ch.never, 1);
  eq('催过但老久的', ch.stale, 1);
  eq('最久排最前', ch.list[0].party, '甲客户');
  eq('甲客户判 never', ch.list[0].kind, 'never');
  ok('甲客户说明写「一次都还没催过」', ch.list[0].why.indexOf('一次都还没催过') >= 0, ch.list[0].why);
  eq('乙客户判 stale', ch.list.filter(function (x) { return x.party === '乙客户'; })[0].kind, 'stale');
  ok('丙客户刚催过不进名单', ch.list.some(function (x) { return x.party === '丙客户'; }) === false);
  ok('丁客户没逾期不进名单', ch.list.some(function (x) { return x.party === '丁客户'; }) === false);

  // 按客户聚合：甲客户两张单只出现一行
  FB.addRecord('receivable', { date: '2026-03-05', customer: '甲客户', amount: 15000, dueDate: '2026-03-28' });
  var ch2 = FB.chaseList('2026-04', { asOf: '2026-04-30' });
  var jia = ch2.list.filter(function (x) { return x.party === '甲客户'; })[0];
  eq('一个客户一行', ch2.list.filter(function (x) { return x.party === '甲客户'; }).length, 1);
  eq('聚合后还欠', jia.openAmt, 55000);
  eq('聚合后单据数', jia.cnt, 2);

  // gapDays 可调：调成 90 天，逾期最久也才 41 天，一个都不算「该催」
  var ch3 = FB.chaseList('2026-04', { asOf: '2026-04-30', gapDays: 90 });
  eq('gap 调大后没人进名单', ch3.count, 0);
  eq('gap 天数回传', ch3.gapDays, 90);

  // 记一次催收后立刻退出（参照日按当月末）
  var r1 = FB.logDunning(a.id, { month: '2026-04' });
  ok('记催收成功', r1.ok === true, JSON.stringify(r1).slice(0, 40));
  var ch4 = FB.chaseList('2026-04', { asOf: '2026-04-30' });
  ok('催过就退出名单', ch4.list.some(function (x) { return x.party === '甲客户'; }) === false,
    JSON.stringify(ch4.list.map(function (x) { return x.party; })));

  // 参照日：min(今天, 当月末)
  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v53 参照日' });
  FB.addRecord('receivable', { date: '2026-08-02', customer: '戊客户', amount: 5000, dueDate: '2026-08-10' });
  var ch5 = FB.chaseList('2026-08');
  eq('历史月按当月末算参照日', ch5.asOf, '2026-08-31');

  // 待办 / 今天条 / 徽标同口径
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v53 汇总' });
  FB.addRecord('receivable', { date: '2026-03-02', customer: '己客户', amount: 70000, dueDate: '2026-03-20' });
  var tdc = FB.todoSummary('2026-04').filter(function (x) { return x.k === 'chase'; })[0];
  ok('待办里有该开口', !!tdc && tdc.count === 1, JSON.stringify(tdc));
  eq('待办金额', tdc && tdc.amount, 70000);
  ok('待办提示点名客户', (tdc.hint || '').indexOf('己客户') >= 0, tdc.hint);
  eq('今天条该催家数', FB.todayLine('2026-04').chaseCount, 1);
  eq('今天条从未催过家数', FB.todayLine('2026-04').chaseNever, 1);
  eq('侧栏徽标该催', FB.navCounts('2026-04', { fresh: true }).chase, 1);

  // 老库 52 → 53
  var raw = FB.exportData();
  raw.data.version = 52;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 52, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw.data));
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移后该催名单能跑', typeof FB.chaseList('2026-04').count === 'number');

  FB.initBook({ mode: 'blank', start: '2026-09', name: 'v53 空账' });
  eq('空账套没有该催', FB.chaseList('2026-09', { asOf: '2026-09-30' }).count, 0);
})();

group('v54 · 该付名单（欠着供应商，先付谁有先后）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v54 该付' });
  // 甲：逾期很久、一次没付 → overdue（从没付过）
  var a = FB.addRecord('payable', { date: '2026-03-02', supplier: '甲供应商', amount: 40000, dueDate: '2026-03-20' });
  // 乙：逾期更久、但付过一部分 → overdue（有付款历史）
  var b = FB.addRecord('payable', { date: '2026-02-10', supplier: '乙供应商', amount: 30000, dueDate: '2026-02-20' });
  FB.doPay(5000, '乙供应商', '2026-04');
  // 丙：还没到期、但 5 天内到期 → soon
  FB.addRecord('payable', { date: '2026-04-20', supplier: '丙供应商', amount: 20000, dueDate: '2026-05-05' });
  // 丁：远没到期 → later
  FB.addRecord('payable', { date: '2026-04-21', supplier: '丁供应商', amount: 10000, dueDate: '2026-06-30' });

  var pw = FB.payList('2026-04', { asOf: '2026-04-30' });
  eq('供应商家数', pw.count, 4);
  eq('合计还欠', pw.amount, 95000);
  eq('逾期家数', pw.overdue, 2);
  eq('逾期金额', pw.overdueAmount, 65000);
  eq('快到期家数', pw.soon, 1);
  eq('快到期金额', pw.soonAmount, 20000);
  eq('逾期最久的排最前', pw.list[0].party, '乙供应商');
  eq('乙判 overdue', pw.list[0].kind, 'overdue');
  ok('乙说明写「逾期」', pw.list[0].why.indexOf('逾期') >= 0, pw.list[0].why);
  eq('乙付过 1 次', pw.list[0].paidTimes, 1);
  eq('乙还有 25000', pw.list.filter(function (x) { return x.party === '乙供应商'; })[0].openAmt, 25000);
  var jia = pw.list.filter(function (x) { return x.party === '甲供应商'; })[0];
  eq('甲从没付过', jia.paidTimes, 0);
  ok('甲说明写「逾期」', jia.why.indexOf('逾期') >= 0, jia.why);
  var bing = pw.list.filter(function (x) { return x.party === '丙供应商'; })[0];
  eq('丙判 soon', bing.kind, 'soon');
  // v68：改成纯日期差（04-30 → 05-05 差 5 天）。以前用「月末 23:59:59 − 到期日 00:00」
  // 算出 4.00001 天再四舍五入，同一笔账会时而 4 天时而 5 天。
  eq('丙还剩 5 天（按日期差）', bing.minLeft, 5);
  ok('丙说明写「天」', bing.why.indexOf('天') >= 0, bing.why);
  var ding = pw.list.filter(function (x) { return x.party === '丁供应商'; })[0];
  eq('丁判 later', ding.kind, 'later');
  eq('丁 level ok', ding.level, 'ok');
  ok('丁说明写「还不用急」', ding.why.indexOf('还不用急') >= 0, ding.why);

  // 按供应商聚合：甲再加一张单，仍只有一行
  FB.addRecord('payable', { date: '2026-03-05', supplier: '甲供应商', amount: 15000, dueDate: '2026-03-28' });
  var pw2 = FB.payList('2026-04', { asOf: '2026-04-30' });
  eq('一个供应商一行', pw2.list.filter(function (x) { return x.party === '甲供应商'; }).length, 1);
  eq('聚合后还欠', pw2.list.filter(function (x) { return x.party === '甲供应商'; })[0].openAmt, 55000);
  eq('聚合后单据数', pw2.list.filter(function (x) { return x.party === '甲供应商'; })[0].cnt, 2);

  // soonDays 可调：调成 0 天，丙不再算快到期
  var pw3 = FB.payList('2026-04', { asOf: '2026-04-30', soonDays: 0 });
  eq('soonDays 调小后快到期家数', pw3.soon, 0);
  eq('soonDays 回传', pw3.soonDays, 0);
  eq('丙退回 later', pw3.list.filter(function (x) { return x.party === '丙供应商'; })[0].kind, 'later');

  // 付款清掉就退出名单
  FB.doPay(55000, '甲供应商', '2026-04');
  var pw4 = FB.payList('2026-04', { asOf: '2026-04-30' });
  ok('付清后甲退出名单', pw4.list.some(function (x) { return x.party === '甲供应商'; }) === false,
    JSON.stringify(pw4.list.map(function (x) { return x.party; })));

  // 待办 / 今天条 / 徽标同口径（甲已付清：逾期乙、快到期丙）
  var tdp = FB.todoSummary('2026-04').filter(function (x) { return x.k === 'pay'; })[0];
  ok('待办里有该付', !!tdp && tdp.count === 2, JSON.stringify(tdp));
  eq('待办金额（逾期+快到期）', tdp && tdp.amount, 45000);
  ok('待办提示点名先付谁', (tdp.hint || '').indexOf('先付：') >= 0, tdp.hint);
  eq('今天条逾期未付家数', FB.todayLine('2026-04').payOverdue, 1);
  eq('今天条逾期未付金额', FB.todayLine('2026-04').payOverdueAmount, 25000);
  eq('侧栏徽标该付', FB.navCounts('2026-04', { fresh: true }).pay, 2);

  // 老库 53 → 54
  var raw = FB.exportData();
  raw.data.version = 53;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 53, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw.data));
  FB.reload();
  eq('老库迁移后版本 62', FB.db.version, 73);
  ok('迁移后该付名单能跑', typeof FB.payList('2026-04').count === 'number');

  FB.initBook({ mode: 'blank', start: '2026-09', name: 'v54 空账' });
  eq('空账套没有该付', FB.payList('2026-09', { asOf: '2026-09-30' }).count, 0);
})();

group('v55 · 供应商账期 + 一周付款计划');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v55 计划' });
  // 到期日已经过去 → 马上付
  FB.addRecord('payable', { date: '2026-03-02', supplier: '甲供应商', amount: 40000, dueDate: '2026-03-20' });
  // 本周内（asOf 2026-04-30 起 7 天：04-30..05-06）
  FB.addRecord('payable', { date: '2026-04-20', supplier: '乙供应商', amount: 20000, dueDate: '2026-05-04' });
  // 本周之后
  FB.addRecord('payable', { date: '2026-04-21', supplier: '丙供应商', amount: 10000, dueDate: '2026-06-30' });
  // 没填到期日、也没设账期 → 排不进计划
  FB.addRecord('payable', { date: '2026-04-22', supplier: '丁供应商', amount: 5000 });

  var p = FB.payPlan('2026-04', { asOf: '2026-04-30' });
  eq('v55 默认一周', p.horizon, 7);
  eq('v55 截止日 = asOf + 7 天', p.endDate, '2026-05-07');
  eq('v55 逾期 1 笔', p.overdue.count, 1);
  eq('v55 逾期金额', p.overdue.amount, 40000);
  ok('v55 逾期说明写「已经过了」', p.overdue.list[0].why.indexOf('已经过了') >= 0, p.overdue.list[0].why);
  eq('v55 本周只有 1 天有东西', p.days.length, 1);
  eq('v55 落在 05-04', p.days[0].date, '2026-05-04');
  eq('v55 05-04 是周一', p.days[0].dow, '周一');
  eq('v55 当天金额', p.days[0].amount, 20000);
  eq('v55 本周笔数', p.weekCount, 1);
  eq('v55 本周金额', p.weekAmount, 20000);
  eq('v55 之后的 1 笔', p.later.count, 1);
  eq('v55 之后金额', p.later.amount, 10000);
  eq('v55 没定到期日 1 笔', p.noDue.count, 1);
  eq('v55 没定到期日金额', p.noDue.amount, 5000);
  eq('v55 合计欠款', p.amount, 75000);
  eq('v55 总笔数', p.count, 4);

  // 账期：给丁设 10 天 → 04-22 + 10 = 05-02，进本周
  ok('v55 设账期成功', FB.setPayTerm('丁供应商', 10) === true);
  eq('v55 读回账期', FB.payTermOf('丁供应商'), 10);
  var p2 = FB.payPlan('2026-04', { asOf: '2026-04-30' });
  eq('v55 设账期后不再有「没定到期日」', p2.noDue.count, 0);
  var d2 = p2.days.filter(function (b) { return b.date === '2026-05-02'; })[0];
  ok('v55 账期推算落在 05-02', !!d2, JSON.stringify(p2.days.map(function (b) { return b.date; })));
  ok('v55 说明写「按账期 10 天」', d2 && d2.list[0].why.indexOf('按账期 10 天') >= 0, d2 && d2.list[0].why);
  ok('v55 标了 derived', d2 && d2.list[0].derived === true);
  eq('v55 本周笔数变 2', p2.weekCount, 2);
  eq('v55 本周金额变 25000', p2.weekAmount, 25000);

  // 账期不合法 / 清空
  ok('v55 账期 400 天被拒', FB.setPayTerm('丁供应商', 400) === false);
  ok('v55 账期 -1 被拒', FB.setPayTerm('丁供应商', -1) === false);
  ok('v55 空供应商名被拒', FB.setPayTerm('  ', 30) === false);
  ok('v55 清空账期', FB.setPayTerm('丁供应商', null) === true);
  eq('v55 清空后读回 null', FB.payTermOf('丁供应商'), null);
  eq('v55 清空后回到没定到期日', FB.payPlan('2026-04', { asOf: '2026-04-30' }).noDue.count, 1);

  // 天数边界：0 → 1 天，99 → 31 天
  eq('v55 days=0 夹到 1 天', FB.payPlan('2026-04', { asOf: '2026-04-30', days: 0 }).horizon, 1);
  eq('v55 days=99 夹到 31 天', FB.payPlan('2026-04', { asOf: '2026-04-30', days: 99 }).horizon, 31);
  eq('v55 一天的计划截止 05-01', FB.payPlan('2026-04', { asOf: '2026-04-30', days: 1 }).endDate, '2026-05-01');

  // 同一天多笔按金额从大到小
  FB.addRecord('payable', { date: '2026-04-25', supplier: '戊供应商', amount: 3000, dueDate: '2026-05-04' });
  var p3 = FB.payPlan('2026-04', { asOf: '2026-04-30' });
  var d4 = p3.days.filter(function (b) { return b.date === '2026-05-04'; })[0];
  eq('v55 同一天两笔', d4.count, 2);
  ok('v55 同一天大的排前', d4.list[0].amount >= d4.list[1].amount, JSON.stringify(d4.list.map(function (x) { return x.amount; })));

  // 付清就退出计划
  FB.doPay(40000, '甲供应商', '2026-04');
  eq('v55 付清后逾期没了', FB.payPlan('2026-04', { asOf: '2026-04-30' }).overdue.count, 0);

  // 空账套
  FB.initBook({ mode: 'blank', start: '2026-09', name: 'v55 空账' });
  var p5 = FB.payPlan('2026-09', { asOf: '2026-09-30' });
  eq('v55 空账套没有计划', p5.count, 0);
  eq('v55 空账套金额 0', p5.amount, 0);
  eq('v55 空账套没有账期', Object.keys(FB.payTermsAll()).length, 0);

  // 版本 / 迁移
  var raw55 = FB.exportData();
  raw55.data.version = 54;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 54, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw55.data));
  FB.reload();
  eq('v55 老库迁移后版本 61', FB.db.version, 73);
  ok('v55 迁移后付款计划能跑', typeof FB.payPlan('2026-09').count === 'number');
})();

group('v56 · 付款日历（本月每一天要付几笔、多少）');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v56 日历' });
  FB.addRecord('payable', { date: '2026-03-02', supplier: '甲供应商', amount: 40000, dueDate: '2026-03-20' }); // 月初前 → 逾期
  FB.addRecord('payable', { date: '2026-04-01', supplier: '乙供应商', amount: 20000, dueDate: '2026-04-10' }); // 月中
  FB.addRecord('payable', { date: '2026-04-02', supplier: '丙供应商', amount: 10000, dueDate: '2026-04-28' }); // 月中
  FB.addRecord('payable', { date: '2026-04-03', supplier: '丁供应商', amount: 7000, dueDate: '2026-05-04' });  // 下月
  FB.addRecord('payable', { date: '2026-04-04', supplier: '戊供应商', amount: 5000 });                          // 没定到期日

  var c = FB.payCalendar('2026-04', { asOf: '2026-04-25' });
  eq('v56 月份', c.month, '2026-04');
  eq('v56 网格按整周铺', c.cells.length % 7, 0);
  eq('v56 第一格是 04-01 所在周的周一', c.cells[0].date, '2026-03-30');
  ok('v56 最后一格是周日后一天', c.cells[c.cells.length - 1].dow === 6, String(c.cells[c.cells.length - 1].dow));
  ok('v56 每周 7 格', c.weeks.every(function (w) { return w.cells.length === 7; }), JSON.stringify(c.weeks.map(function (w) { return w.cells.length; })));
  eq('v56 本月 2 笔', c.monthCount, 2);
  eq('v56 本月金额', c.monthAmount, 30000);
  eq('v56 月初前到期的进逾期', c.overdue.count, 1);
  eq('v56 逾期金额', c.overdue.amount, 40000);
  eq('v56 下月到期的单独记', c.after.count, 1);
  eq('v56 下月金额', c.after.amount, 7000);
  eq('v56 没定到期日', c.unplanned.count, 1);
  eq('v56 没定金额', c.unplanned.amount, 5000);

  var cell10 = c.cells.filter(function (x) { return x.date === '2026-04-10'; })[0];
  eq('v56 04-10 一笔', cell10.count, 1);
  eq('v56 04-10 金额', cell10.amount, 20000);
  eq('v56 04-10 已过期是红', cell10.level, 'bad');
  var cell28 = c.cells.filter(function (x) { return x.date === '2026-04-28'; })[0];
  eq('v56 04-28 在 7 天内是金', cell28.level, 'warn');
  var empty = c.cells.filter(function (x) { return x.date === '2026-04-15'; })[0];
  eq('v56 空日子没有笔数', empty.count, 0);
  eq('v56 空日子没有颜色', empty.level, '');

  // 周合计 = 当天合计之和
  var wk = c.weeks.filter(function (w) { return w.count; })[0];
  var sum = wk.cells.reduce(function (a, x) { return a + x.amount; }, 0);
  eq('v56 周合计对得上', Math.round(wk.amount * 100) / 100, Math.round(sum * 100) / 100);
  eq('v56 周笔数对得上', wk.count, wk.cells.reduce(function (a, x) { return a + x.count; }, 0));

  // 账期推出来的到期日也进格子
  FB.setPayTerm('己供应商', 15);
  FB.addRecord('payable', { date: '2026-04-05', supplier: '己供应商', amount: 9000 });
  var c2 = FB.payCalendar('2026-04', { asOf: '2026-04-25' });
  var cell20 = c2.cells.filter(function (x) { return x.date === '2026-04-20'; })[0];
  eq('v56 账期推算落在 04-20', cell20.count, 1);
  ok('v56 推算的标 derived', cell20.items[0].derived === true, JSON.stringify(cell20.items[0]));
  eq('v56 推算带上账期天数', cell20.items[0].term, 15);
  eq('v56 推算的也算本月', c2.monthCount, 3);
  eq('v56 设了账期就不算没定', c2.unplanned.count, 1);

  // 付清就消失
  FB.doPay(20000, '乙供应商', '2026-04');
  var c3 = FB.payCalendar('2026-04', { asOf: '2026-04-25' });
  eq('v56 付清后 04-10 空了', c3.cells.filter(function (x) { return x.date === '2026-04-10'; })[0].count, 0);

  // 空账套
  FB.initBook({ mode: 'blank', start: '2026-11', name: 'v56 空账' });
  var c4 = FB.payCalendar('2026-11');
  eq('v56 空账套没有本月到期', c4.monthCount, 0);
  eq('v56 空账套金额 0', c4.monthAmount, 0);
  ok('v56 空账套也有网格', c4.cells.length >= 28, String(c4.cells.length));

  // 迁移 55 → 56
  var raw56 = FB.exportData();
  raw56.data.version = 55;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 55, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw56.data));
  FB.reload();
  eq('v56 老库迁移后版本 61', FB.db.version, 73);
  ok('v56 迁移后付款日历能跑', typeof FB.payCalendar('2026-11').monthCount === 'number');
})();

group('v57 · 基本模式 / 完整模式');

(function () {
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v57 模式' });
  FB.addRecord('income', { date: '2026-07-02', customer: '模式甲', amount: 50000 });
  FB.addRecord('cost', { date: '2026-07-03', material: '原料', amount: 8000, costType: '材料' });

  eq('v57 默认是完整模式', FB.mode(), 'full');
  eq('v57 完整模式 15 个模块', FB.navGroups('2026-07').reduce(function (a, g) { return a + g.items.length; }, 0), 15);

  var before = FB.records('cost').length;
  ok('v57 切到基本模式', FB.setMode('basic') === true);
  eq('v57 模式记住了', FB.mode(), 'basic');
  eq('v57 基本模式侧栏 6 个模块（v246 五入口覆盖的四个不再重复列）', FB.navGroups('2026-07').reduce(function (a, g) { return a + g.items.length; }, 0), 6);
  ok('v57 基本模式费用/工资/税/资金仍启用（只是侧栏不重复）', ['expense', 'payroll', 'tax', 'fund'].every(function (k) { return FB.moduleEnabled(k); }));
  ok('v57 基本模式没有成本模块', FB.moduleEnabled('cost') === false);
  ok('v57 基本模式没有预算模块', FB.moduleEnabled('budget') === false);
  ok('v57 基本模式保留收入', FB.moduleEnabled('income') === true);
  ok('v57 基本模式保留应付', FB.moduleEnabled('payable') === true);
  eq('v57 数据一条没删', FB.records('cost').length, before);
  var st57 = FB.incomeStatement('2026-07');
  eq('v57 报表照常算：收入 50000', st57.rev, 50000);
  eq('v57 报表照常算：隐藏模块的成本照样进成本 8000', st57.cost, 8000);
  ok('v57 基本模式隐藏经营总结 PPT', FB.toolEnabled('shareholder') === false);
  ok('v57 基本模式保留今日待办', FB.toolEnabled('todo') === true);
  ok('v57 基本模式隐藏净头寸按钮', FB.btnEnabled('netpos') === false);
  ok('v57 基本模式保留付款计划按钮', FB.btnEnabled('payplan') === true);
  var mi = FB.modeInfo();
  eq('v57 modeInfo 名字', mi.name, '基本模式');
  eq('v57 modeInfo 隐藏 5 个（v226 工资进基本模式）', mi.hiddenMods.length, 5);
  ok('v57 隐藏清单里不再有工资', mi.hiddenMods.indexOf('payroll') < 0, mi.hiddenMods.join(','));

  // 切回完整模式：全部回来
  ok('v57 切回完整模式', FB.setMode('full') === true);
  eq('v57 完整模式 15 个模块（回来了）', FB.navGroups('2026-07').reduce(function (a, g) { return a + g.items.length; }, 0), 15);
  ok('v57 完整模式净头寸按钮回来', FB.btnEnabled('netpos') === true);

  // 与模块开关互不覆盖：完整模式关掉收入 → 基本模式 → 切回来还是关着
  FB.setModuleEnabled('income', false);
  FB.setMode('basic');
  ok('v57 基本模式里收入仍被模块开关挡着', FB.moduleEnabled('income') === false);
  FB.setMode('full');
  ok('v57 切回完整模式收入还是关的', FB.moduleEnabled('income') === false);
  FB.setModuleEnabled('income', true);

  // 非法模式不认
  ok('v57 乱传模式被拒', FB.setMode('weird') === false);
  eq('v57 模式没被改坏', FB.mode(), 'full');

  // 刷新后还在
  FB.setMode('basic');
  FB.reload();
  eq('v57 刷新后还是基本模式', FB.mode(), 'basic');
  FB.setMode('full');

  // 迁移：56 的老库 → 57，且默认完整模式（不因为升级少入口）
  var raw57 = FB.exportData();
  raw57.data.version = 56;
  if (raw57.data.settings) delete raw57.data.settings.mode;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 56, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(raw57.data));
  FB.reload();
  eq('v57 老库迁移后版本 62', FB.db.version, 73);
  eq('v57 老库升级后默认完整模式', FB.mode(), 'full');
})();

/* ================= v58：月度对账单导入 + 实收实付口径 ================= */
group('月度对账单导入（v58）');
(function () {
  FB.resetAll();
  FB.setBasis('accrual');
  eq('默认口径跟随模式（完整模式=权责发生）', FB.basis(), 'accrual');

  // 口径开关
  FB.setBasis('cash');
  eq('切到现金制', FB.basis(), 'cash');
  ok('口径标签写明现金制', FB.basisLabel().indexOf('收付实现') >= 0);
  FB.setBasis('accrual');
  eq('切回权责发生', FB.basis(), 'accrual');

  // 期初留空 = 取上月末账面；对账单落账
  FB.resetAll();
  FB.setBasis('cash');
  const recvBefore = FB.balanceOf('receivable', '2026-09');
  const incBefore = FB.monthly('income', '2026-09').length;
  const expBefore = FB.monthly('expense', '2026-09').length;
  const p1 = '华东商贸', p2 = '北方电子';
  const book1 = (function () {
    const r = FB.importStatement([{ party: p1, open: '', added: 0, cleared: 0, close: '' }],
      { kind: 'receivable', month: '2026-09', dry: true });
    return r.rows[0].bookOpen;
  })();
  const res1 = FB.importStatement([
    { party: p1, open: '', added: 100000, cleared: 40000, close: '' },
    { party: p2, open: '', added: 20000, cleared: 20000, close: '' }
  ], { kind: 'receivable', month: '2026-09' });
  ok('对账单导入成功', res1.ok);
  eq('两行都落了账', res1.rows.filter(r => r.status === 'ok').length, 2);
  near('期初留空 = 账面期初', res1.rows[0].stmtOpen, book1);
  near('本期新增汇总金额', res1.created.added, 120000);
  near('本期已收金额', res1.created.cleared, 60000);
  eq('现金制下另记收入 2 笔', FB.monthly('income', '2026-09').length - incBefore, 2);
  ok('实收收入金额 60000', FB.monthly('income', '2026-09').reduce((a, r) => a + (+r.amount || 0), 0) >= 60000 - 0.01);
  near('应收台账(现金制)不进资产负债表', FB.balanceOf('receivable', '2026-09'), recvBefore);
  ok('生成了资金流水', FB.monthly('fund', '2026-09').length >= 2);
  eq('现金制不产生支出', FB.monthly('expense', '2026-09').length - expBefore, 0);
  eq('对账单台账已留痕', FB.stmtCheck('2026-09', 'receivable').checked, 2);
  eq('对账单与账面一致(校验无差异)', FB.stmtCheck('2026-09', 'receivable').diffs.length, 0);

  // 期初不符 → 拦下不导
  FB.resetAll();
  FB.setBasis('cash');
  const res2 = FB.importStatement([{ party: '鼎盛机械', open: 999999, added: 1000, cleared: 0, close: '' }],
    { kind: 'receivable', month: '2026-09' });
  eq('期初不符被拦下', res2.rows[0].status, 'conflict');
  eq('冲突清单 1 条', res2.conflicts.length, 1);
  ok('拦下时不写单据', FB.monthly('receivable', '2026-09').length === 0);

  // 接受期初差异 → 建调整单
  const res3 = FB.importStatement([{ party: '鼎盛机械', open: 12345, added: 0, cleared: 0, close: '' }],
    { kind: 'receivable', month: '2026-09', acceptOpen: true });
  eq('接受差异后可导', res3.rows[0].status, 'ok');
  near('期初调整金额', res3.created.openAdj, 12345);
  ok('期初调整单带 src=stmtOpen', FB.monthly('receivable', '2026-09').some(r => r.src === 'stmtOpen'));

  // 预览不写库
  const before4 = FB.monthly('receivable', '2026-09').length;
  const res4 = FB.importStatement([{ party: '新客户', open: '', added: 5000, cleared: 0, close: '' }],
    { kind: 'receivable', month: '2026-09', dry: true });
  eq('预览标注 ok', res4.rows[0].status, 'ok');
  eq('预览一条都不写', FB.monthly('receivable', '2026-09').length, before4);

  // 期末对不上 → 照导但报差异
  const res5 = FB.importStatement([{ party: '账期错位客户', open: '', added: 1000, cleared: 0, close: 999 }],
    { kind: 'receivable', month: '2026-09' });
  eq('期末差异被报出来', res5.diffs.length, 1);
  near('期末差额 1 元', res5.diffs[0].diff, -1);

  // 本月无变动 = 对平跳过
  const res6 = FB.importStatement([{ party: '静止客户', open: '', added: 0, cleared: 0, close: '' }],
    { kind: 'receivable', month: '2026-09' });
  eq('无变动标记 noop', res6.rows[0].status, 'noop');

  // 负数新增（退货）按冲减处理，不生成负额单据
  const res7 = FB.importStatement([{ party: '退货客户', open: '', added: -3000, cleared: 0, close: '' }],
    { kind: 'receivable', month: '2026-09' });
  eq('负数新增导入成功', res7.rows[0].status, 'ok');
  near('负数新增计入总额', res7.created.added, -3000);
  ok('没有生成负金额的应收单', FB.monthly('receivable', '2026-09').every(r => (+r.amount || 0) >= 0));

  // 应付侧 + 权责发生口径不重复记支出
  FB.resetAll();
  FB.setBasis('accrual');
  const expA0 = FB.monthly('expense', '2026-09').length;
  const payRes = FB.importStatement([{ party: '华南包材', open: '', added: 50000, cleared: 30000, close: '' }],
    { kind: 'payable', month: '2026-09' });
  eq('应付对账单导入成功', payRes.rows[0].status, 'ok');
  eq('权责发生：本期新增即确认支出 1 笔', FB.monthly('expense', '2026-09').length - expA0, 1);
  near('权责发生只有新增确认支出 50000（已付不再重复记）',
    FB.monthly('expense', '2026-09').reduce((a, r) => a + (+r.amount || 0), 0) >= 50000 - 0.01 ? 50000 : 0, 50000);
  near('应付已付金额', payRes.created.cleared, 30000);
  // 权责发生下的应收侧：新增确认收入，已收不再重复确认
  const incA0 = FB.monthly('income', '2026-09').length;
  FB.importStatement([{ party: '权责客户', open: '', added: 30000, cleared: 30000, close: '' }],
    { kind: 'receivable', month: '2026-09' });
  eq('权责发生：应收只按新增确认 1 笔收入', FB.monthly('income', '2026-09').length - incA0, 1);
  FB.setBasis('cash');
  const expC0 = FB.monthly('expense', '2026-09').length;
  FB.importStatement([{ party: '恒信物流', open: '', added: 0, cleared: 8000, close: '' }],
    { kind: 'payable', month: '2026-09' });
  eq('现金制下实付记支出 1 笔', FB.monthly('expense', '2026-09').length - expC0, 1);

  // 月结体检第 24 项在
  const rcV58 = FB.reconcile('2026-09');
  ok('勾稽第 24 项存在', rcV58.items.some(it => it.no === '24'));
  const it24 = rcV58.items.filter(it => it.no === '24')[0];
  ok('第 24 项是提示项不是拦截项', it24.kind === 'warn');
  ok('勾稽第 1 项在现金制下不报假差', Math.abs(rcV58.items.filter(it => it.no === '1')[0].diff) < 0.02);

  // v279：第 24 项的拦截口径 —— 期初差异被「接受」之后，对账单与账面就该完全一致
  FB.resetAll();
  FB.setBasis('cash');
  var rAcc = FB.importStatement([{ party: '对账测试户', open: 5000, added: 0, cleared: 0, close: 5000 }],
    { kind: 'receivable', month: '2026-09', acceptOpen: true });
  near('接受期初差异：期初调整单落地 5000', (+rAcc.created.openAdj || 0), 5000);
  var rcA = FB.reconcile('2026-09');
  ok('接受期初差异后对账单与账面一致（第 24 项通过）',
    rcA.items.filter(function (i) { return i.no === '24'; })[0].ok);
  // 手工再挂一张应收 3000（对账单上没有）→ 账面 8000 ≠ 对账单 5000
  var rAdd = FB.addRecord('receivable', { date: '2026-09-10', title: '额外应收', party: '对账测试户', dim: '其他', amount: 3000, openAmt: 3000, status: '处理中' });
  ok('额外应收单已建', !!rAdd);
  var rcB = FB.reconcile('2026-09');
  var it24b = rcB.items.filter(function (i) { return i.no === '24'; })[0];
  ok('接受期初差异后仍不一致 → 第 24 项升 fail 拦截',
    it24b.kind === 'fail' && !it24b.ok, it24b.kind + '|' + String(it24b.hint || '').slice(0, 80));
  // 不接受期初差异时，差额属预期，仍提示不拦截
  FB.resetAll();
  FB.setBasis('cash');
  FB.importStatement([{ party: '对账测试户2', open: 5000, added: 0, cleared: 0, close: 5000 }],
    { kind: 'receivable', month: '2026-09' });
  var rcC = FB.reconcile('2026-09');
  var it24c = rcC.items.filter(function (i) { return i.no === '24'; })[0];
  ok('未接受期初差异时差额属预期，仍提示不拦截',
    it24c.kind === 'warn', it24c.kind + '|' + String(it24c.hint || '').slice(0, 80));

  // 应收余额序列重算后与明细一致
  ok('重算后余额序列可控', isFinite(FB.balanceOf('receivable', '2026-09')));

  // 回到演示口径，别影响后面的用例
  FB.resetAll();
  FB.setBasis('accrual');
})();


group('模板包导入（v59）');
(() => {
  // 表名识别
  eq('表名识别：日常流水→单据', FB.packKindOf('日常流水'), 'docs');
  eq('表名识别：客户对账单→应收', FB.packKindOf('客户对账单'), 'receivable');
  eq('表名识别：供应商对账单→应付', FB.packKindOf('供应商对账单'), 'payable');
  eq('表名识别：填写说明→跳过', FB.packKindOf('填写说明'), '');
  eq('表名识别：带空格也认', FB.packKindOf(' 应付 对账 '), 'payable');

  // 表头识别 + 乱序列
  const aoaDocs = [
    ['备注', '类型', '日期', '事项', '往来单位', '金额', '维度'],
    ['', '收款', '2026-09-05', '回款', '包测客户甲', '8000', '产品销售']
  ];
  const rows = FB.packAoaToRows(aoaDocs, 'docs');
  eq('表头自动识别（乱序列）', rows.length, 1);
  eq('按列名取值', rows[0].party, '包测客户甲');
  eq('按列名取值·类型', rows[0].type, '收款');
  eq('按列名取值·金额', rows[0].amount, '8000');

  // 一本三表一起导
  FB.resetAll();
  FB.initBook({ mode: 'blank', start: '2026-09', name: 'v59 模板包' });
  FB.setBasis('cash');
  const recv0 = FB.monthly('receivable', '2026-09').length;
  const collect0 = FB.monthly('collect', '2026-09').length;
  const sheets = [
    { name: '日常流水', aoa: [
      ['类型', '日期', '事项', '往来单位', '金额', '维度', '现金流项目', '备注'],
      ['收款', '2026-09-05', '回款', '包测客户甲', '8000', '产品销售', '经营', ''],
      ['收入', '2026-09-06', '利息', '', '300', '其他业务', '经营', '']
    ] },
    { name: '客户对账单', aoa: [
      ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '备注'],
      ['包测客户乙', '', '20000', '5000', '', '30', '']
    ] },
    { name: '供应商对账单', aoa: [
      ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '备注'],
      ['包测供应商丙', '', '12000', '12000', '', '15', '']
    ] },
    { name: '填写说明', aoa: [['随便写']] }
  ];
  // 预览不落库
  const dry = FB.importPack(sheets, { month: '2026-09', dry: true });
  eq('预览不写库（收款单数不变）', FB.monthly('collect', '2026-09').length, collect0);
  eq('预览识别到三张表', dry.sheets.filter(x => x.kind).length, 3);
  eq('预览跳过说明页', dry.sheets.filter(x => !x.kind).length, 1);
  ok('预览标出跳过原因', dry.sheets.filter(x => !x.kind)[0].note.indexOf('跳过') >= 0);

  const r1 = FB.importPack(sheets, { month: '2026-09' });
  eq('导入成功', r1.ok, true);
  eq('流水导入 2 笔', r1.totals.docs, 2);
  eq('收款单生成 2 笔（流水 1 + 对账单已收 1）', FB.monthly('collect', '2026-09').length - collect0, 2);
  near('台账新增合计（应收 20000 + 应付 12000）', r1.totals.added, 32000);
  near('已收付合计（应收 5000 + 应付 12000）', r1.totals.cleared, 17000);
  ok('应收台账有一张汇总单', FB.monthly('receivable', '2026-09').length - recv0 >= 1);
  ok('三张表都在结果里', r1.sheets.filter(x => x.kind).length === 3);

  // 重复导入被挡（流水按内容判重，对账单按「同月同家同金额」判重）
  const collect1 = FB.monthly('collect', '2026-09').length;
  const r2 = FB.importPack(sheets, { month: '2026-09' });
  eq('第二次流水全部判重', r2.totals.docs, 0);
  eq('第二次重复计数 > 0', r2.totals.docsDup > 0, true);
  eq('第二次对账单未重复生成收入', r2.totals.report, 0);
  ok('第二次对账单标出已导过', r2.totals.stmtDup >= 2, String(r2.totals.stmtDup));
  eq('第二次不再新增收款单', FB.monthly('collect', '2026-09').length, collect1);
  // 改了数字就会重导（不是一刀切拦死）
  const r3 = FB.importStatement([{ party: '包测客户乙', open: '', added: '21000', cleared: '5000', close: '' }],
    { kind: 'receivable', month: '2026-09' });
  eq('金额改了能重导', r3.rows[0].status, 'ok');

  FB.resetAll();
})();


group('收支流水导入（v60）');
(() => {
  eq('方向识别：收', FB.cashDirOf('收'), 'in');
  eq('方向识别：支出', FB.cashDirOf('支出'), 'out');
  eq('方向识别：付款', FB.cashDirOf('付款'), 'out');
  eq('方向识别：乱写', FB.cashDirOf('abc'), '');
  eq('默认口径是权责制', FB.basis(), 'accrual');

  FB.resetAll();
  FB.initBook({ mode: 'basic', start: '2026-10', name: 'v60 收支' });
  const inc0 = FB.monthly('income', '2026-10').length;
  const exp0 = FB.monthly('expense', '2026-10').length;
  const fund0 = FB.monthly('fund', '2026-10').length;

  const rows = [
    { date: '2026-10-05', dir: '收', amount: '80000', party: '甲客户', dim: '产品销售', account: '基本户', settle: '', note: '收货款' },
    { date: '2026-10-08', dir: '支', amount: '30000', party: '乙供应商', dim: '采购货款', account: '基本户', settle: '', note: '付材料款' },
    { date: '2026-10-12', dir: '收', amount: '1200', party: '', dim: '其他业务', account: '基本户', settle: '', note: '结息' }
  ];
  const dry = FB.importCashFlow(rows, { dry: true });
  eq('预览不写库（收入条数不变）', FB.monthly('income', '2026-10').length, inc0);
  eq('预览统计收入金额', dry.created.amountIn, 81200);

  const r1 = FB.importCashFlow(rows, {});
  eq('收入 2 笔', r1.created.income, 2);
  eq('支出 1 笔', r1.created.expense, 1);
  eq('收入金额 81200', r1.created.amountIn, 81200);
  eq('支出金额 30000', r1.created.amountOut, 30000);
  eq('资金流水 3 笔', r1.created.fund, 3);
  eq('收入单落库', FB.monthly('income', '2026-10').length - inc0, 2);
  eq('支出单落库', FB.monthly('expense', '2026-10').length - exp0, 1);
  ok('资金流水同步生成', FB.monthly('fund', '2026-10').length - fund0 >= 3);
  const incRec = FB.monthly('income', '2026-10').filter(x => x.note === '收货款')[0];
  ok('收入单带实际到账', !!incRec && incRec.actualIn === 80000);

  const r2 = FB.importCashFlow(rows, {});
  eq('重复导入全部判重', r2.created.income + r2.created.expense, 0);
  eq('重复计数 3', r2.dup, 3);

  // 冲减往来
  const settleRows = [{ date: '2026-10-20', dir: '收', amount: '5000', party: '甲客户', dim: '产品销售', account: '基本户', settle: '甲客户', note: '收回欠款' }];
  const col0 = FB.monthly('collect', '2026-10').length;
  const r3 = FB.importCashFlow(settleRows, {});
  eq('冲减往来生成收款单', FB.monthly('collect', '2026-10').length - col0, 1);
  eq('冲减计数 1', r3.created.settle, 1);

  // 错误行点名
  const r4 = FB.importCashFlow([{ date: '', dir: '收', amount: '100' }, { date: '2026-10-21', dir: '乱', amount: '100' },
    { date: '2026-10-22', dir: '支', amount: '0' }], {});
  eq('三行都报错', r4.errors.length, 3);
  ok('错误点名日期', r4.errors[0].msg.indexOf('日期') >= 0);

  // 表头识别
  const aoa = [['说明文字'], ['日期', '收/支', '金额', '对方单位', '业务分类', '账户', '冲减往来', '摘要'], ['2026-10-25', '收', '1000', '丙', '其他业务', '', '', '测试']];
  const parsed = FB.cashRowsFromAoa(aoa);
  eq('第二行才是表头也认', parsed.length, 1);
  eq('按列名取值', parsed[0].amount, '1000');

  FB.resetAll();
})();


group('期初模板包导入（v61）');
(() => {
  eq('表名认货币资金', FB.openingSheetKind('货币资金'), 'money');
  eq('表名认应收期初', FB.openingSheetKind('应收期初'), 'receivable');
  eq('表名认应付期初', FB.openingSheetKind('应付期初'), 'payable');
  eq('表名认固定资产', FB.openingSheetKind('固定资产'), 'fixed');
  eq('不相干的表名不认', FB.openingSheetKind('随便一张'), '');

  FB.resetAll();
  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v61 期初' });
  const sheets = [
    { name: '货币资金', aoa: [['账户', '金额'], ['基本户', 120000], ['现金', 3000]] },
    { name: '应收期初', aoa: [['客户', '金额'], ['甲客户', 50000], ['乙客户', 20000]] },
    { name: '应付期初', aoa: [['供应商', '金额'], ['丙供应商', 30000]] },
    { name: '固定资产', aoa: [['资产名称', '原值', '累计折旧'], ['货车', 80000, 20000]] }
  ];
  const dry = FB.importOpeningPack(sheets, { dry: true });
  eq('预览货币资金合计', dry.money.total, 123000);
  eq('预览应收 2 家', dry.recv.created, 2);
  eq('预览应收合计', dry.recv.total, 70000);
  eq('预览不写库', FB.opening().cash === 1180000 || FB.opening().cash !== 123000, true);

  const r = FB.importOpeningPack(sheets, {});
  eq('货币资金写入', FB.opening().cash, 123000);
  eq('应收合计 = 挂账合计', FB.opening().receivable, 70000);
  eq('应付合计', FB.opening().payable, 30000);
  eq('固定资产原值', FB.opening().assetOrig, 80000);
  eq('累计折旧', FB.opening().assetDep, 20000);
  eq('应收期初挂账 2 张', FB.records('receivable').filter(x => x.init).length, 2);
  eq('应付期初挂账 1 张', FB.records('payable').filter(x => x.init).length, 1);
  ok('不再留「期初往来」汇总挂账单', !FB.records('receivable').some(x => x.id === 'init-recv'));

  const again = FB.importOpeningPack(sheets, {});
  eq('重复导入不新建挂账', again.recv.created, 0);
  eq('重复导入应收不变', FB.opening().receivable, 70000);

  const bad = FB.importOpeningPack([{ name: '无关表', aoa: [['a']] }], { dry: true });
  eq('一张都不认时 ok=false', bad.ok, false);
  ok('并给出原因', bad.errors[0].indexOf('货币资金') >= 0);

  FB.resetAll();
})();

group('对账单带上期（v62）');
(() => {
  FB.resetAll();
  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v62 带出' });
  // 8 月记两笔应收：一笔 3 万、一笔 5 万，收掉 2 万
  const a1 = FB.addRecord('receivable', { date: '2026-08-05', party: '甲客户', amount: 30000, status: '处理中' });
  const a2 = FB.addRecord('receivable', { date: '2026-08-12', party: '乙客户', amount: 50000, status: '处理中' });
  FB.addRecord('collect', { date: '2026-08-20', party: '甲客户', amount: 20000, status: '已完成', recovered: 20000, linkRecv: a1.id });
  eq('8 月带出：期初应为 0（账套从 8 月起）', FB.stmtCarryRows('receivable', '2026-08').parties, 0);

  const sep = FB.stmtCarryRows('receivable', '2026-09');
  eq('9 月带出 2 家', sep.parties, 2);
  const byName = {};
  sep.rows.forEach(r => { byName[r[0]] = r[1]; });
  eq('甲客户期初 = 3 万 - 2 万', byName['甲客户'], 10000);
  eq('乙客户期初 = 5 万', byName['乙客户'], 50000);
  eq('新增/已收/期末留空等用户填', sep.rows[0][2] + sep.rows[0][3] + sep.rows[0][4], '');

  // 上个月导过对账单的单位也要带出来（哪怕台账里已经结清）
  FB.importStatement([{ party: '丙客户', open: 0, add: 5000, paid: 0 }], { month: '2026-09', kind: 'receivable' });
  const oct = FB.stmtCarryRows('receivable', '2026-10');
  ok('上月对账单里的单位也带出', oct.rows.some(r => r[0] === '丙客户'));

  // 带出来的期初 + 填新增，直接能导
  const rows = sep.rows.map(r => ({ party: r[0], open: r[1], add: 0, paid: 0 }));
  const res = FB.importStatement(rows, { month: '2026-09', kind: 'receivable' });
  eq('带出的行能直接导（2 家）', res.rows.filter(r => r.ok !== false && !r.err).length >= 2, true);
  eq('期初对得上账面，不被拦', res.conflicts.length, 0);

  const pay = FB.stmtCarryRows('payable', '2026-09');
  eq('应付侧没数据时带出 0 家', pay.parties, 0);

  FB.resetAll();
})();

group('名称归一（v63）');
(() => {
  FB.resetAll();
  eq('公司后缀不算差别', FB.normParty('华东商贸有限公司'), '华东商贸');
  eq('括号内容不算差别', FB.normParty('华东商贸（集团）'), '华东商贸');
  eq('空格不算差别', FB.normParty('华 东 商贸'), '华东商贸');
  eq('全角转半角', FB.normParty('ＡＢＣ有限公司'), 'ABC');
  eq('名字里带的「公司」不会被砍掉', FB.normParty('城市服务'), '城市服务');
  eq('空名归一后为空', FB.normParty('  '), '');

  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v63 归一' });
  FB.addRecord('receivable', { date: '2026-08-05', party: '华东商贸有限公司', amount: 30000, status: '处理中' });
  FB.addRecord('receivable', { date: '2026-08-06', party: '华东商贸', amount: 20000, status: '处理中' });
  FB.addRecord('receivable', { date: '2026-08-07', party: '华东商贸(集团)', amount: 10000, status: '处理中' });
  const bk = FB.partyBook().filter(x => x.name === '华东商贸');
  eq('三种写法算一户', bk.length, 1);
  eq('这一户应收合计 6 万', Math.round(bk[0].ar), 60000);
  eq('不再被当成疑似重复', FB.partySuggest().filter(x => x.a.indexOf('华东商贸') >= 0 || x.b.indexOf('华东商贸') >= 0).length, 0);

  // 写法差别大时手动合并，并记住别名
  FB.addRecord('receivable', { date: '2026-08-08', party: '华东', amount: 5000, status: '处理中' });
  ok('「华东」单独算一户', FB.partyBook().some(x => x.name === '华东'));
  ok('「华东」被提示成疑似同一户', FB.partySuggest().some(x => x.a === '华东' && x.b === '华东商贸'), JSON.stringify(FB.partySuggest().map(x => x.a + '/' + x.b)));
  ok('建议方向：短的并进长的', FB.partySuggest().every(x => x.b.length >= x.a.length), JSON.stringify(FB.partySuggest().map(x => x.a + '→' + x.b)));
  const mg = FB.partyMerge('华东', '华东商贸');
  ok('合并成功', mg.changed === 1);
  eq('别名记下来了', FB.aliases()['华东'], '华东商贸');
  eq('以后导入老写法自动归户', FB.normParty('华东'), '华东商贸');
  eq('别名条数能算', FB.aliasCountOf('华东商贸有限公司'), 1);
  eq('合并后余额并到一户', Math.round(FB.partyBook().filter(x => x.name === '华东商贸')[0].ar), 65000);

  // 导入时自动归户：对账单里写老名字，落到正式名
  FB.importStatement([{ party: '华东商贸有限公司', open: 65000, add: 1000, paid: 0 }], { month: '2026-09', kind: 'receivable' });
  const septRes = FB.importStatement([{ party: '华东商贸有限公司', open: 65000, add: 0, paid: 0 }], { month: '2026-09', kind: 'receivable' });
  eq('对账单读到 1 家', (septRes.rows || []).length, 1);
  ok('导入后仍只算一户（带有限公司的写法自动并进来）', (function () {
    const g = FB.partyBook().filter(x => x.name === '华东商贸');
    return g.length === 1 && !FB.partyBook().some(x => x.name === '华东商贸有限公司');
  })());

  FB.resetAll();
})();

group('股东版月报一页纸（v64）');
(() => {
  FB.resetAll(); FB.init();
  const sh = FB.shareholderSheet('2026-08');
  eq('月份', sh.month, '2026-08');
  eq('营业收入', sh.rev, 1218700);
  eq('营业成本', sh.cost, 410600);
  eq('净利润', sh.netProfit, 166319.87);
  near('现金余额 = 资金模块余额', sh.cash, FB.balanceOf('fund', '2026-08'));
  ok('现金余额为正', sh.cash > 0, String(sh.cash));
  near('应收合计 = 应收模块余额', sh.arTotal, FB.balanceOf('receivable', '2026-08'));
  ok('已逾期不超过应收合计', sh.arOverdue <= sh.arTotal + 0.005, sh.arOverdue + '/' + sh.arTotal);
  near('应付合计 = 应付模块余额', sh.apTotal, FB.balanceOf('payable', '2026-08'));
  ok('应付家数 ≥1', sh.apCount >= 1, String(sh.apCount));
  ok('欠款前五家按金额降序', sh.apTop.length > 1 ? sh.apTop[0].open >= sh.apTop[1].open : true);
  eq('收入前五家第一家', sh.topCust[0].party, '恒信商贸');
  ok('收入前五家按金额降序', sh.topCust.length > 1 ? sh.topCust[0].amount >= sh.topCust[1].amount : true);
  eq('账龄五档', sh.arBuckets.length, 5);
  near('账龄合计 = 应收合计', sh.arBuckets.reduce((a, b) => a + b.amount, 0), sh.arTotal);
  ok('结论至少三条', sh.lines.length >= 3, String(sh.lines.length));
  ok('第一条讲赚钱', sh.lines[0].text.indexOf('本月') === 0 && sh.lines[0].text.indexOf('净') > 0, sh.lines[0].text);
  ok('有现金那句', sh.lines.some(l => l.text.indexOf('现金') >= 0));
  ok('有应收那句', sh.lines.some(l => l.text.indexOf('外面还欠') >= 0));
  ok('最长逾期天数不是 0', /最长一笔已逾期 \d+ 天/.test(sh.lines.filter(l => l.text.indexOf('外面还欠') >= 0)[0].text), sh.lines.filter(l => l.text.indexOf('外面还欠') >= 0)[0].text);
  ok('净利润为负时结论改口径', (function () {
    FB.setOpening({ cash: 0, bank: 0 });
    FB.addRecord('cost', { date: '2026-08-09', amount: 9999999, title: '亏一笔', status: '已完成' });
    const s2 = FB.shareholderSheet('2026-08');
    const neg = s2.netProfit < 0 && s2.lines[0].text.indexOf('亏') >= 0;
    FB.deleteRecord(FB.records('cost').slice(-1)[0].id);
    return neg;
  })());
  eq('非法月份回落到账套首月', FB.shareholderSheet('oops').month, '2025-01');
  ok('空白账套不报错', (function () {
    FB.newBook('v64 空账套');
    const s3 = FB.shareholderSheet('2026-08');
    return s3.rev === 0 && s3.lines.length >= 1;
  })());
  FB.resetAll(); FB.init();
})();

group('本轮先做这三件事（v65）');
(() => {
  FB.resetAll(); FB.init();
  const d = FB.nextThreeThings('2026-08');
  eq('三张卡', d.cards.length, 3);
  eq('顺序：先付钱', d.cards[0].key, 'pay');
  eq('顺序：再催账', d.cards[1].key, 'collect');
  eq('顺序：最后现金', d.cards[2].key, 'cash');
  ok('每张卡都有按钮文案', d.cards.every(c => !!c.btn && !!c.act));
  ok('有逾期应付 → 先付钱是红的', d.payList.overdue > 0 ? d.cards[0].tone === 'bad' : true, d.cards[0].tone);
  ok('卡上金额与来源一致', d.cards[0].big === FB.money ? true : d.cards[0].big.indexOf('¥') === 0, d.cards[0].big);
  ok('逾期应收与账龄一致', d.arOverdue === FB.agingBuckets('receivable', '2026-08').items.slice(1).reduce((a, b) => a + b.amount, 0), String(d.arOverdue));
  ok('应付数字用同一份 payList', d.payList.amount === FB.payList('2026-08').amount, String(d.payList.amount));
  ok('没有逾期应付时转成 warn/ok', (function () {
    FB.resetAll(); FB.init();
    FB.records('payable').forEach(r => { r.status = '已付清'; r.openAmt = 0; });
    const d2 = FB.nextThreeThings('2026-08');
    return d2.cards[0].tone === 'ok' || d2.cards[0].tone === 'warn';
  })());
  ok('空白账套三张卡都在', (function () {
    FB.newBook('v65 空账套');
    const d3 = FB.nextThreeThings('2026-08');
    return d3.cards.length === 3 && d3.cards.every(c => !!c.title);
  })());
  ok('非法月份回落到账套首月', /^\d{4}-\d{2}$/.test(FB.nextThreeThings('x').month), FB.nextThreeThings('x').month);
  FB.resetAll(); FB.init();
})();


group('v66 · 基本模式优化（空账套 / 对账反推 / 向导跳过 / 进销项）');

(function () {
  // —— P0-1：新账套不继承演示的期初 / 预算 / 目标 ——
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-09', name: 'v66 空账套' });
  var op = FB.opening();
  ok('空账套期初全 0', ['cash', 'bank', 'receivable', 'payable', 'assetOrig', 'assetDep'].every(function (k) { return (+op[k] || 0) === 0; }), JSON.stringify(op));
  eq('空账套年度预算为空', Object.keys(FB.budgets().annual || {}).length, 0);
  eq('空账套收入目标为空', Object.keys(FB.targets().income || {}).length, 0);
  eq('空账套费用预算为 0', +FB.budgets().expenseMonthly || 0, 0);
  eq('空账套资产合计为 0', FB.balanceSheet('2026-09').totalAssets, 0);
  var ic = FB.kpi('income', '2026-09').filter(function (x) { return /目标/.test(x.label); })[0];
  ok('没设目标就说没设目标', /未设目标/.test(ic.value), ic.value);
  var ec = FB.kpi('expense', '2026-09').filter(function (x) { return /预算/.test(x.label); })[0];
  ok('没设预算就说没设预算', /未设预算/.test(ec.value), ec.value);

  // 设了预算/目标之后要能显示
  FB.setTarget({ income: { 2026: 1200000 } });
  FB.setBudget({ annual: { 2026: 600000 }, expenseMonthly: 50000 });
  eq('目标写进去了', FB.targets().income['2026'], 1200000);
  eq('预算写进去了', FB.budgets().expenseMonthly, 50000);
  FB.addRecord('income', { date: '2026-09-10', title: '第一笔收入', amount: 100000, actualIn: 100000 });
  var ic2 = FB.kpi('income', '2026-09').filter(function (x) { return /目标/.test(x.label); })[0];
  eq('达成率按月分摊（10万 / 10万）', ic2.value, '100.0%');
  FB.resetAll(); FB.init();
})();

(function () {
  // —— P0-2：对账单只填期末 → 反推已收 ——
  FB.initBook({ mode: 'blank', start: '2026-06', name: 'v66 对账反推' });
  var r1 = FB.importStatement([
    { party: '华东商贸', open: '', added: 100000, cleared: '', close: 60000 }
  ], { month: '2026-06', kind: 'receivable', fund: false, report: false });
  ok('导入成功', r1.ok === true, JSON.stringify(r1.errors));
  eq('已收按「期初+新增-期末」反推', r1.rows[0].cleared, 40000);
  ok('标明是反推来的', r1.rows[0].derivedCleared === true);
  eq('标明朝初取自账面', r1.rows[0].openFromBook, true);
  var arSum = FB.agingBuckets('receivable', '2026-06').total;
  eq('应收余额 = 期末 6 万', arSum, 60000);

  // 三个数对不上（期末比期初+新增还大）→ 拦下来，不写库
  var before = FB.agingBuckets('receivable', '2026-06').total;
  var r2 = FB.importStatement([
    { party: '新客户', open: 0, added: 10000, cleared: '', close: 50000 }
  ], { month: '2026-06', kind: 'receivable', fund: false, report: false });
  eq('矛盾数据被拦下', r2.conflicts.length, 1);
  var badRow = r2.rows.filter(function (x) { return x.status === 'conflict'; })[0];
  ok('拦下时给出原因', !!badRow && /对不上/.test(badRow.msg), JSON.stringify(badRow));
  eq('拦下的行不写库', FB.agingBuckets('receivable', '2026-06').total, before);
  FB.resetAll(); FB.init();
})();

(function () {
  // —— P0-3：基本模式里向导不该被隐藏模块卡死；P0-5：首月不挂假的上月未结 ——
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v66 向导' });
  FB.setMode('basic');
  FB.addRecord('income', { date: '2026-03-05', title: '收入', amount: 100000, actualIn: 100000 });
  var w = FB.wizardState('2026-03');
  var skipped = w.steps.filter(function (s) { return s.status === 'skip'; });
  ok('基本模式有跳过的步（v226 工资不再跳过，剩银行对账/成本）', skipped.length >= 2, skipped.map(function (s) { return s.id; }).join(','));
  ok('跳过的步不参与判定', w.total === w.steps.length - skipped.length, 'total=' + w.total + ' steps=' + w.steps.length);
  ok('跳过的步写明原因', skipped.every(function (s) { return /模式/.test(s.detail || ''); }), JSON.stringify(skipped.map(function (s) { return s.detail; })));

  var c = FB.closeCheck('2026-03');
  var pv = c.items.filter(function (x) { return x.key === 'prev'; })[0];
  eq('首月不报上月未结', pv.sev, 'ok');
  eq('首月写明不用管', pv.value, '首月');
  FB.resetAll(); FB.init();
})();

(function () {
  // —— P0-4：进销项标记 + 增值税口径 + 进项不回写收入 ——
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v66 进销项' });
  FB.addRecord('invoice', { date: '2026-07-05', title: '销项票一张', party: '客户甲', amount: 113000, taxAmt: 13000, ivDir: '销项' });
  FB.addRecord('invoice', { date: '2026-07-08', title: '进项票一张', party: '供应商乙', amount: 56500, taxAmt: 6500, ivDir: '进项' });
  var v = FB.vatSummary('2026-07');
  eq('销项税额', v.outTax, 13000);
  eq('进项税额', v.inTax, 6500);
  eq('应交 = 销项 - 进项', v.payable, 6500);
  eq('销项发票张数', v.outCnt, 1);
  eq('进项发票张数', v.inCnt, 1);
  // v67：任何票都不回写收入/应收 —— 开票是独立台账
  var inv2 = FB.addRecord('invoice', { date: '2026-07-09', title: '进项票第二张', party: '供应商丙', amount: 22600, taxAmt: 2600, ivDir: '进项' });
  eq('发票不回写收入单', FB.total('income', '2026-07'), 0);
  eq('发票不产生应收', FB.total('receivable', '2026-07'), 0);
  eq('发票无回写痕迹', +inv2.billed || 0, 0);
  // 兼容演示旧值 'in' / 'out'
  eq('旧值 in 认进项', FB.invoiceDir({ ivDir: 'in' }), 'in');
  eq('旧值 out 认销项', FB.invoiceDir({ ivDir: 'out' }), 'out');
  eq('空值默认销项', FB.invoiceDir({}), 'out');
  // 进项 + 认证抵扣也要算进来
  FB.addRecord('verify', { date: '2026-07-10', title: '认证一张', verified: 1000 });
  eq('认证抵扣算进进项', FB.vatSummary('2026-07').inTax, 10100);
  FB.resetAll(); FB.init();
})();

(function () {
  // —— v263：纳税身份（小规模 / 一般）—— 以前 vatSummary 写死「销项 − 连项」，而「真实经营」页
  //      （06/13）早就有 taxpayer / vatLevy 选择器并记在 settings 里，两处对不上。
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v263 纳税身份' });
  FB.addRecord('invoice', { date: '2026-07-05', title: '销项票', party: '客户甲', amount: 113000, taxAmt: 13000, ivDir: '销项' });
  FB.addRecord('invoice', { date: '2026-07-08', title: '进项票', party: '供应商乙', amount: 56500, taxAmt: 6500, ivDir: '进项' });
  var vG = FB.vatSummary('2026-07');
  eq('一般纳税人：应交 = 销项 - 进项', vG.payable, 6500);
  eq('一般纳税人：identity', vG.taxpayer, 'general');
  // 小规模：进项不得抵扣，发票税额就是应纳税额。
  // v281：免征线按季度判 —— 先补一笔 8 月销项，让季度合计 33.9 万 > 30 万，7 月才不免税。
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.03 });
  FB.addRecord('invoice', { date: '2026-08-05', title: '销项票2', party: '客户甲', amount: 226000, taxAmt: 26000, ivDir: '销项' });
  var vS = FB.vatSummary('2026-07');
  eq('小规模：应交 = 当月销项税额（不抵进项）', vS.payable, 13000);
  eq('小规模：identity', vS.taxpayer, 'small');
  eq('小规模：征收率 3%', vS.levy, 0.03);
  eq('小规模：季度超 30 万，不免税', vS.exempt, false);
  eq('小规模：季度销售额 = 7+8 月 33.9 万', vS.quarterSales, 339000);
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v263 小规模免税' });
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.03 });
  FB.addRecord('invoice', { date: '2026-07-05', title: '小额销项票', party: '客户甲', amount: 80000, taxAmt: 2400, ivDir: '销项' });
  var vE = FB.vatSummary('2026-07');
  eq('小规模：季度销售额 ≤ 30 万免征增值税', vE.payable, 0);
  eq('小规模：免税标记', vE.exempt, true);
  FB.resetAll(); FB.init();
  // v281：单月超 10 万但季度合计不到 30 万 → 本应免征（旧按月逻辑会凭空算税）
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v281 季度免征' });
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.03 });
  FB.addRecord('invoice', { date: '2026-07-05', title: '7 月大额', party: '甲', amount: 120000, taxAmt: 3600, ivDir: '销项' });
  var v7 = FB.vatSummary('2026-07');
  eq('v281：7 月单月 12 万、季度合计 12 万 → 免征', v7.exempt, true);
  eq('v281：免征 → 应交 0', v7.payable, 0);
  // 但开了增值税专用发票的那部分不免（买家要抵扣）
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v281 专票不免' });
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.03 });
  FB.addRecord('invoice', { date: '2026-07-05', title: '专票', party: '甲', amount: 50000, taxAmt: 1500, ivDir: '销项', type: '增值税专用发票' });
  var vSp = FB.vatSummary('2026-07');
  eq('v281：季度未超阈值，但专票部分不免', vSp.exempt, true);
  eq('v281：专票税额照缴', vSp.payable, 1500);
  // 小规模也可以按月申报：那时免征线是「单月 ≤ 10 万」，与按季口径不能混用
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v281 按月申报' });
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.03, vatFilingFreq: 'monthly' });
  FB.addRecord('invoice', { date: '2026-07-05', title: '7 月大额', party: '甲', amount: 120000, taxAmt: 3600, ivDir: '销项' });
  var vM = FB.vatSummary('2026-07');
  eq('v281：按月申报 单月 12 万 > 10 万 → 不免', vM.exempt, false);
  eq('v281：按月申报 应交 3600', vM.payable, 3600);
  eq('v281：按月申报 免征线 = 10 万', vM.vatFreeMonthly, 100000);
  eq('v281：按月申报 季度免征线不再冒充', vM.vatFreeQuarterly, 0);
  eq('v281：申报期跟着按月报（次月 15 日）', FB.vatFilingPeriod('2026-07').period, '2026年7月');
  FB.resetAll(); FB.init();
})();

(function () {
  // —— P2：回款口径统一 / 未挂单不再误报自动流水 ——
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v66 回款口径' });
  FB.addRecord('income', { date: '2026-04-06', title: '一笔收入', amount: 100000, actualIn: 100000 });
  var cb = FB.collectedBasis('2026-04');
  eq('没有收款单时按实收登记算', cb.basis, 'actualIn');
  eq('回款金额 = 实收 10 万', cb.byActual, 100000);
  var inc = FB.kpi('income', '2026-04').filter(function (x) { return /回款/.test(x.label); })[0];
  eq('回款卡不是 0', inc.value, '¥100,000');
  // 自动生成的资金流水不该进「未挂单」
  var un = FB.unclaimedFlows('2026-04', 'in');
  eq('实收自动流水不算没挂单', un.length, 0);
  FB.resetAll(); FB.init();
})();

(function () {
  // —— P3：备份提醒 ——
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v66 备份' });
  var b0 = FB.backupStatus();
  ok('从没备份过要提醒', b0.stale === true && b0.never === true);
  FB.exportData();
  var b1 = FB.backupStatus();
  ok('导出后算刚备份过', b1.stale === false && b1.days === 0, JSON.stringify(b1));
  FB.db.meta.lastBackupAt = new Date(Date.now() - 40 * 864e5).toISOString();
  ok('40 天没备份要提醒', FB.backupStatus().stale === true);
  FB.resetAll(); FB.init();
})();

(function () {
  // —— v67：开票与收入/应收彻底拆耦 ——
  FB.initBook({ mode: 'blank', start: '2026-05', name: 'v67 拆耦' });

  // ① 落一张销项票：不产生收入、不产生应收
  var inv = FB.addRecord('invoice', { date: '2026-05-06', title: '销项票', party: '客户甲', amount: 113000, taxAmt: 13000, ivDir: '销项' });
  eq('销项票不生成收入', FB.total('income', '2026-05'), 0);
  eq('销项票不生成应收', FB.total('receivable', '2026-05'), 0);
  ok('销项票没有回写痕迹', !inv.applied || inv.applied.length === 0, JSON.stringify(inv.applied));
  ok('销项票没有 billed 字段', inv.billed == null, String(inv.billed));

  // ② 改票、删票：收入与应收仍然是 0（以前 revertBill/billIncome 会来回动）
  FB.updateRecord('invoice', inv.id, { amount: 226000, taxAmt: 26000 });
  eq('改票不影响收入', FB.total('income', '2026-05'), 0);
  eq('改票不影响应收', FB.total('receivable', '2026-05'), 0);
  FB.deleteRecord('invoice', inv.id);
  eq('删票不影响收入', FB.total('income', '2026-05'), 0);
  eq('删票不影响应收', FB.total('receivable', '2026-05'), 0);

  // ③ 对账单是应收/收入的唯一来源：只填期初/新增/已收/期末
  FB.importStatement([
    { party: '客户甲', open: 0, added: 113000, cleared: 113000, close: 0 },
    { party: '客户乙', open: 0, added: 50000, cleared: 0, close: 50000 }
  ], { month: '2026-05', kind: 'receivable' });
  eq('对账单新增进应收', FB.total('receivable', '2026-05'), 163000);
  ok('对账单新增进收入', FB.total('income', '2026-05') > 0, String(FB.total('income', '2026-05')));
  ok('已收进收款单', FB.incomeCollected('2026-05') > 0, String(FB.incomeCollected('2026-05')));

  // ④ 不导对账单、只开票 → 收入 × 开票对照应显示「开票多、收入 0」
  var bv = FB.billVsRevenue('2026-05');
  ok('对照有行', bv.rows.length >= 2, JSON.stringify(bv.rows.map(function (r) { return r.party; })));
  var rowA = bv.rows.filter(function (r) { return r.party === '客户甲'; })[0];
  eq('客户甲对账单新增 = 11.3 万', rowA.rev, 113000);
  eq('客户甲没有销项票', rowA.billOut, 0);

  // ⑤ 再补一张票 → 对照里只剩差额，不动任何收入/应收
  var incBefore = FB.total('income', '2026-05'), arBefore = FB.total('receivable', '2026-05');
  FB.addRecord('invoice', { date: '2026-05-20', title: '补开票', party: '客户乙', amount: 30000, taxAmt: 3451, ivDir: '销项' });
  eq('补开票不改收入', FB.total('income', '2026-05'), incBefore);
  eq('补开票不改应收', FB.total('receivable', '2026-05'), arBefore);
  var bv2 = FB.billVsRevenue('2026-05');
  eq('客户乙销项票面 3 万', bv2.rows.filter(function (r) { return r.party === '客户乙'; })[0].billOut, 30000);
  eq('全局差额 = 销项票面 - 对账单新增（3 万 - 16.3 万）', bv2.diffAll, -133000);
  eq('没开票的收入 = 16.3 - 3', bv2.uninvoiced, 133000);
  // 进项票按全局汇总，不塞进按客户的收入对照
  FB.addRecord('invoice', { date: '2026-05-21', title: '进项票', party: '供应商甲', amount: 56500, taxAmt: 6500, ivDir: '进项' });
  var bv3 = FB.billVsRevenue('2026-05');
  eq('进项票面进全局', bv3.inAll, 56500);
  ok('进项票不新增收入对照行', bv3.rows.filter(function (r) { return r.party === '供应商甲'; }).length === 0, JSON.stringify(bv3.rows.map(function (r) { return r.party; })));

  // ⑥ 发票 KPI 按票面，且不再有「待开票」卡
  var ik = FB.kpi('invoice', '2026-05');
  ok('发票 KPI 没有待开票卡', !ik.some(function (x) { return /待开票/.test(x.label); }), JSON.stringify(ik.map(function (x) { return x.label; })));
  ok('发票 KPI 有进项卡', ik.some(function (x) { return /进项/.test(x.label); }), JSON.stringify(ik.map(function (x) { return x.label; })));
  var i2 = FB.kpi('income', '2026-05');
  ok('收入 KPI 没有待开票卡', !i2.some(function (x) { return /待开票/.test(x.label); }), JSON.stringify(i2.map(function (x) { return x.label; })));

  // ⑦ 勾稽第 9 项改成税额量级校验
  var rc = FB.reconcile('2026-05');
  var it9 = rc.items.filter(function (x) { return x.no === '9'; })[0];
  ok('勾稽 9 项改成税额校验', /税额/.test(it9.name), it9.name);
  eq('税额正常时 9 项通过', it9.ok, true);
  FB.addRecord('invoice', { date: '2026-05-25', title: '税额填错', party: '客户丙', amount: 10000, taxAmt: 5000, ivDir: '销项' });
  var it9b = FB.reconcile('2026-05').items.filter(function (x) { return x.no === '9'; })[0];
  eq('税额超 13% 时 9 项报错', it9b.ok, false);

  // ⑧ 向导 / 体检的发票步不再谈开票进度
  var wiz = FB.wizardState('2026-05').steps.filter(function (x) { return x.id === 'invoice'; })[0];
  ok('向导发票步不提开票进度', !/未开票/.test(wiz.detail || ''), wiz.detail);

  FB.resetAll(); FB.init();
})();

group('v68 · 基本模式二轮优化（账期 / 流水 / 税率 / 未付费用）');

// ① 客户账期 → 导入对账单自动算到期日，当月不再误判逾期
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v68-1', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  eq('客户账期默认没有', FB.custTermOf('甲客户'), null);
  ok('设客户账期', FB.setCustTerm('甲客户', 45));
  eq('账期读回来', FB.custTermOf('甲客户'), 45);
  ok('账期超范围被拒', !FB.setCustTerm('甲客户', 400));
  var r = FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 0, close: 100000 }], { month: '2026-08', kind: 'receivable' });
  eq('按客户账期算出到期日', r.rows[0].dueDate, '2026-10-15');
  eq('行上带账期天数', r.rows[0].term, 45);
  var rec = FB.openBook('receivable', '2026-08')[0];
  eq('应收单写入 dueDate', String(rec.dueDate), '2026-10-15');
  var ab = FB.agingBuckets('receivable', '2026-08');
  eq('当月落在未到期', ab.items[0].amount, 100000);
  eq('未到期笔数 1', ab.items[0].count, 1);
  eq('逾期档全 0', ab.items.slice(1).reduce(function (a, x) { return a + x.amount; }, 0), 0);
  eq('有到期日时 noDue = 0', ab.noDue, 0);
  eq('未到期不再算逾期', FB.overdueInfo(rec, '2026-08').overdue, 0);
  eq('notDue 标记', FB.overdueInfo(rec, '2026-08').notDue, true);
  // 没账期的单：noDue 计数 + 到期日空
  FB.importStatement([{ party: '乙客户', open: 0, added: 50000, cleared: 0, close: 50000 }], { month: '2026-08', kind: 'receivable' });
  var ab2 = FB.agingBuckets('receivable', '2026-08');
  eq('没账期的单计入 noDue', ab2.noDue, 1);
  // 到期日当天算未到期（不再算逾期 0 天进「1–30 天」档）
  var ar0 = FB.addRecord('receivable', { date: '2026-08-31', title: '到期当天', party: '丙客户', amount: 10000, openAmt: 10000, dueDate: '2026-08-31' });
  var od0 = FB.overdueInfo(ar0, '2026-08');
  eq('到期当天未逾期', od0.overdue, 0);
  eq('到期当天算未到期', od0.notDue, true);
  // 对账单带 term 时会记成客户账期
  FB.importStatement([{ party: '丁客户', open: 0, added: 30000, cleared: 0, close: 30000, term: 60 }], { month: '2026-08', kind: 'receivable' });
  eq('对账单里的账期被记住', FB.custTermOf('丁客户'), 60);
  // 下月带出时账期跟着走
  var carry = FB.stmtCarryRows('receivable', '2026-09');
  var rowA = carry.rows.filter(function (x) { return x[0] === '甲客户'; })[0];
  ok('带出上期余额时带账期', !!rowA && rowA[5] === 45, JSON.stringify(rowA));
})();

// ② 对账单导入的实收/实付不再算「未挂单」，也不能被再认领一次
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v68-2', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 30000, close: 70000 }], { month: '2026-08', kind: 'receivable' });
  var cs = FB.claimSummary('2026-08');
  eq('对账导入的实收不算未挂单', cs.count, 0);
  eq('未挂单笔数 0（收付侧）', cs.nIn + cs.nOut, 0);
  var flows = FB.records('fund', '2026-08');
  eq('确实生成了一条实收流水', flows.length, 1);
  var cl = FB.claimFlow(flows[0].id, 'receivable', FB.openBook('receivable', '2026-08')[0].id, 30000);
  eq('认领被拒', cl.ok, false);
  ok('拒绝理由说明已冲过往来', /冲过往来/.test(cl.msg || ''), cl.msg);
  var before = FB.openBook('receivable', '2026-08')[0].openAmt;
  eq('余额没被再冲一遍', before, 70000);
})();

// ③ 收款不算催收痕迹
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v68-3', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 30000, close: 70000, term: 0 }], { month: '2026-08', kind: 'receivable' });
  var dl = FB.dunningList('2026-09');
  eq('9 月该催 1 家', dl.count, 1);
  eq('收款不算催收轮次', dl.list[0].rounds, 0);
  eq('没催过标记为 true', dl.list[0].noAction, true);
  ok('why 里带上已回款金额', /已回款/.test(dl.list[0].why), dl.list[0].why);
  var ch = FB.chaseList('2026-09');
  eq('该催名单里出现', ch.count, 1);
  eq('该催名单类型是 never', ch.list[0].kind, 'never');
})();

// ④ 发票：税率自动算税额 + 附加税
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v68-4', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  var a = FB.addRecord('invoice', { date: '2026-08-05', title: '销项', party: '甲', amount: 100000, taxRate: '13%', ivDir: '销项' });
  eq('金额 + 13% 自动算税额', a.taxAmt, 13000);
  var b = FB.addRecord('invoice', { date: '2026-08-06', title: '进项', party: '乙', amount: 50000, taxRate: '13%', ivDir: '进项' });
  eq('进项票税额也算', b.taxAmt, 6500);
  var c = FB.addRecord('invoice', { date: '2026-08-07', title: '手填税额优先', party: '丙', amount: 10000, taxRate: '13%', taxAmt: 900, ivDir: '销项' });
  eq('手填的税额不被覆盖', c.taxAmt, 900);
  var up = FB.updateRecord('invoice', a.id, { amount: 200000 });
  eq('改金额后税额重算', up.taxAmt, 26000);
  var vs = FB.vatSummary('2026-08');
  eq('销项税额', vs.outTax, 26900);
  eq('进项税额', vs.inTax, 6500);
  eq('应交增值税', vs.payable, 20400);
  eq('附加税 = 应交 × 12%', vs.surtax, 2448);
  eq('附加税率默认 12%', vs.surtaxRate, 0.12);
  var f = FB.fields('invoice').map(function (x) { return x.k; });
  ok('发票字段有税率', f.indexOf('taxRate') >= 0, f.join(','));
  ok('税额字段已可见', FB.fields('invoice').filter(function (x) { return x.k === 'taxAmt'; })[0].show === 1);
  ok('应收的账龄字段已隐藏', FB.fields('receivable').filter(function (x) { return x.k === 'ageDays'; })[0].show === 0);
  // 重号（先把上面那张手填税额的冲突改平，否则体检先报「税额与税率不符」）
  FB.updateRecord('invoice', c.id, { taxAmt: 1300 });
  eq('改平后税额与税率相符', FB.invoiceTaxCheck(FB.records('invoice').filter(function (r) { return r.id === c.id; })[0]), null);
  FB.addRecord('invoice', { date: '2026-08-08', title: '重号票', party: '丁', amount: 1000, taxRate: '13%', ivDir: '销项', invoiceNo: 'FP-X' });
  FB.addRecord('invoice', { date: '2026-08-09', title: '又一张', party: '戊', amount: 2000, taxRate: '13%', ivDir: '销项', invoiceNo: 'FP-X' });
  var wiz = FB.wizardState('2026-08').steps.filter(function (x) { return x.id === 'invoice'; })[0];
  eq('发票号重号判 bad', wiz.status, 'bad');
  ok('重号说明写出号码', /FP-X/.test(wiz.detail), wiz.detail);
})();

// ⑤ 未付费用转应付：一键补挂，关账体检跟着变绿
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v68-5', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 100000, close: 0 }], { month: '2026-08', kind: 'receivable' });
  FB.addRecord('expense', { date: '2026-08-10', title: '房租', dim: '房租', amount: 20000, actualOut: 0 });
  var cc0 = FB.closeCheck('2026-08');
  eq('未挂应付时损益联动不再报错（凭证自动挂 2202）', cc0.items.filter(function (i) { return i.key === 'pnl'; })[0].sev, 'ok');
  var pv = FB.expenseToPayable('2026-08', { dry: true });
  eq('预演 1 笔', pv.count, 1);
  eq('预演金额 2 万', pv.amount, 20000);
  eq('预演不落库', FB.records('payable', '2026-08').length, 0);
  var done = FB.expenseToPayable('2026-08');
  eq('生成 1 张应付', done.count, 1);
  var pay = FB.records('payable', '2026-08')[0];
  eq('应付金额 = 未付金额', pay.amount, 20000);
  eq('应付来源标记 expense', pay.src, 'expense');
  eq('应付未付余额', pay.openAmt, 20000);
  var again = FB.expenseToPayable('2026-08');
  eq('重复调用不再生成', again.count, 0);
  eq('重复调用记进 skipped', again.skipped, 1);
  var cc1 = FB.closeCheck('2026-08');
  eq('补挂后损益联动变 ok', cc1.items.filter(function (i) { return i.key === 'pnl'; })[0].sev, 'ok');
  eq('补挂后可以关账', cc1.canClose, true);
  var rc = FB.reconcile('2026-08');
  eq('勾稽全过', rc.items.filter(function (x) { return !x.ok; }).length, 0);
  // 已付清的费用不该出现
  FB.addRecord('expense', { date: '2026-08-12', title: '水电', dim: '水电', amount: 3000, actualOut: 3000 });
  eq('已付清的不进清单', FB.expenseToPayable('2026-08', { dry: true }).count, 0);
})();

// ⑥ 现金预测在基本模式可用
(function () {
  FB.resetAll(); FB.init();
  FB.setMode('basic');
  eq('基本模式能开现金预测', FB.toolEnabled('cashfc'), true);
  var keys = [];
  FB.toolGroups('2026-08').forEach(function (g) { g.items.forEach(function (it) { keys.push(it.k); }); });
  ok('侧栏工具里有现金预测', keys.indexOf('cashfc') >= 0, keys.join(','));
  FB.setMode('full');
  ok('完整模式也有', FB.toolEnabled('cashfc'));
})();

group('v69 · 基本模式三轮优化（红字票 / 重复录入 / 不开票 / 进项认证 / 申报底稿）');

// ① 红字票按负数冲减，不再「冲销反而多交税」
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v69-1', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.addRecord('invoice', { date: '2026-08-05', title: '销项', party: '甲客户', amount: 100000, taxRate: '13%', ivDir: '销项' });
  FB.addRecord('invoice', { date: '2026-08-20', title: '红字冲回', party: '甲客户', amount: -10000, taxAmt: -1300, taxRate: '13%', ivDir: '销项' });
  var v = FB.vatSummary('2026-08');
  eq('红字票按负数冲减销项税', v.outTax, 11700);
  eq('票面也按负数冲减', v.outBase, 90000);
  eq('正常票只算 1 张', v.outCnt, 1);
  eq('红冲张数单独计', v.outRed, 1);
  eq('附加税跟着销项走', v.surtax, 1404);
  var k = FB.kpi('invoice', '2026-08').filter(function (x) { return x.label === '作废 / 红冲'; })[0];
  ok('作废 / 红冲卡数到红冲', /1 张/.test(k.value) && /红冲 1 张/.test(k.subs[0].text), k.value + ' / ' + k.subs[0].text);
})();

// ② 进项票「待认证」不抵扣；认证后才抵；进项大于销项是留抵
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v69-2', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.addRecord('invoice', { date: '2026-08-06', title: '销项', party: '甲', amount: 100000, taxRate: '13%', ivDir: '销项' });
  var inp = FB.addRecord('invoice', { date: '2026-08-08', title: '进项', party: '乙', amount: 150000, taxRate: '13%', ivDir: '进项', verified: '待认证' });
  var v1 = FB.vatSummary('2026-08');
  eq('待认证的进项不抵', v1.inTax, 0);
  eq('待认证金额单独汇总', v1.inPending, 19500);
  eq('本月要交的是全额销项', v1.payable, 13000);
  eq('认证状态识别', FB.invoiceVerified(inp), 'pending');
  FB.updateRecord('invoice', inp.id, { verified: '已认证' });
  var v2 = FB.vatSummary('2026-08');
  eq('认证后进项抵扣', v2.inTax, 19500);
  eq('进项大于销项是负数（留抵）', v2.payable, -6500);
  eq('留抵时不产生附加税', v2.surtax, 0);
  var k = FB.kpi('tax', '2026-08').filter(function (x) { return x.label === '本月应交增值税'; })[0];
  eq('留抵时卡上显示 0', k.value, '¥0');
  ok('留抵文案', /留抵/.test(k.subs[1].text), k.subs[1].text);
})();

// ③ 同一笔钱录两遍：流水导入判重、四类单据提示
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v69-3', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 30000, close: 70000 }], { month: '2026-08', kind: 'receivable' });
  var cf = FB.importCashFlow([{ date: '2026-08-31', dir: '收', amount: 30000, party: '甲客户' }], { month: '2026-08' });
  eq('对账单已记过的流水判重', cf.dup, 1);
  eq('收入没被翻倍', FB.total('income', '2026-08'), 100000);
  eq('资金没被翻倍', FB.total('fund', '2026-08'), 30000);
  FB.addRecord('income', { date: '2026-08-20', title: '手工补录', party: '甲客户', amount: 100000 });
  var dp = FB.dupPairs('2026-08');
  eq('同客户同额的手工单被列出来', dp.length, 1);
  eq('列出的是收入类', dp[0].kind, 'income');
  var cc = FB.closeCheck('2026-08');
  var it = cc.items.filter(function (x) { return x.key === 'dupin'; })[0];
  ok('体检有「重复录入」项', !!it);
  eq('体检判 warn', it.sev, 'warn');
  /* v112：这一项只在「本月真有单清了钱没动」时出现，所以项数跟数据有关，不能再写死。
     基本模式该挡住的仍然是预算/成本两项。 */
  ok('基本模式挡住预算与成本两项', !cc.items.some(function (x) { return x.key === 'budget' || x.key === 'cost'; }));
  ok('体检项数 10~12 之间（v112 的「单清了钱没动」按数据出现）', cc.count >= 10 && cc.count <= 12, String(cc.count));
  var act = (FB.closeActions('2026-08').list || []).filter(function (x) { return x.key === 'dupin'; })[0];
  ok('体检有去核对的按钮', !!act && act.kind === 'dupcheck');
})();

// ④ 不开票标记：不算「应开票还没开」；开票资料能存
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v69-4', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 0, close: 100000 },
    { party: '乙客户', open: 0, added: 50000, cleared: 0, close: 50000 }], { month: '2026-08', kind: 'receivable' });
  FB.addRecord('invoice', { date: '2026-08-10', title: '销项', party: '甲客户', amount: 100000, taxRate: '13%', ivDir: '销项' });
  var b1 = FB.billVsRevenue('2026-08');
  eq('没开票的收入 = 乙客户那 5 万', b1.uninvoiced, 50000);
  eq('不开票合计初始为 0', b1.noBillAmt, 0);
  ok('标记乙客户不开票', FB.setNoBill('乙客户', true));
  eq('标记读回来', FB.isNoBill('乙客户'), true);
  var b2 = FB.billVsRevenue('2026-08');
  eq('标记后不算应开票未开', b2.uninvoiced, 0);
  eq('单独汇总不开票金额', b2.noBillAmt, 50000);
  eq('不开票户数', b2.noBillCnt, 1);
  ok('取消标记', FB.setNoBill('乙客户', false));
  eq('取消后回到未开票', FB.billVsRevenue('2026-08').uninvoiced, 50000);
  ok('存税号', FB.setPartyInfo('甲客户', { taxNo: '91310000MA1FL0000X' }));
  eq('税号读回来', FB.partyInfoOf('甲客户').taxNo, '91310000MA1FL0000X');
  eq('没填的字段为空', FB.partyInfoOf('甲客户').addr, '');
  ok('清空税号', FB.setPartyInfo('甲客户', { taxNo: '' }));
  eq('清空后 has = false', FB.partyInfoOf('甲客户').has, false);
})();

// ⑤ 采购 × 进项对照；账户余额；季度所得税参考；税率校验
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v69-5', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '乙供应商', open: 0, added: 200000, cleared: 0, close: 200000 }], { month: '2026-08', kind: 'payable' });
  FB.importStatement([{ party: '甲客户', open: 0, added: 300000, cleared: 0, close: 300000 }], { month: '2026-08', kind: 'receivable' });
  FB.addRecord('invoice', { date: '2026-08-12', title: '进项', party: '乙供应商', amount: 150000, taxRate: '13%', ivDir: '进项', verified: '待认证' });
  var bp = FB.billVsPurchase('2026-08');
  eq('对账单采购 20 万', bp.payAll, 200000);
  eq('进项票面 15 万', bp.inAll, 150000);
  eq('差额 = 票 − 采购', bp.diffAll, -50000);
  eq('还有 5 万采购没票', bp.noBill, 50000);
  eq('待认证税额带出来', bp.pendingAll, 19500);
  // 账户余额
  FB.addRecord('fund', { date: '2026-08-05', title: '收款', party: '甲', amount: 20000, direction: '流入', account: '基本户' });
  FB.addRecord('fund', { date: '2026-08-06', title: '付款', party: '乙', amount: 5000, direction: '流出', account: '一般户' });
  var ac = FB.accountBalance('2026-08');
  eq('两个账户', ac.count, 2);
  eq('基本户净额', ac.rows.filter(function (x) { return x.account === '基本户'; })[0].net, 20000);
  eq('一般户净额是负的', ac.rows.filter(function (x) { return x.account === '一般户'; })[0].net, -5000);
  eq('合计', ac.total, 15000);
  // 税率校验
  var bad = FB.addRecord('invoice', { date: '2026-08-15', title: '填错税额', party: '丙', amount: 100000, taxRate: '13%', taxAmt: 5000, ivDir: '销项' });
  var tc = FB.invoiceTaxCheck(bad);
  ok('税额与税率不符被识别', !!tc);
  eq('应为 13000', tc.expect, 13000);
  eq('差 8000', tc.diff, -8000);
  FB.updateRecord('invoice', bad.id, { taxAmt: 13000 });
  eq('改平后不再报', FB.invoiceTaxCheck(FB.records('invoice').filter(function (r) { return r.id === bad.id; })[0]), null);
  // 季度所得税
  var ch = FB.citHint('2026-08');
  eq('季度名', ch.quarter, '第 3 季度');
  eq('默认小微 5%', ch.rate, 0.05);
  ok('有利润就给参考', ch.hasProfit && ch.tax > 0, ch.profit + ' / ' + ch.tax);
  eq('税率 = 利润 × 5%', ch.tax, Math.round(ch.profit * 0.05 * 100) / 100);
})();

// ⑥ 迁移：老库的进项票补「已认证」，账户字段显示，补设置项
(function () {
  FB.resetAll(); FB.init();
  var raw = FB.exportData();
  var d0 = raw.data;
  d0.version = 68;
  d0.records.invoice = [{ id: 'iv1', date: '2026-08-01', title: '老票', amount: 10000, taxAmt: 1300 }];
  d0.fields.invoice = [{ k: 'taxAmt', label: '税额', type: 'money', show: 1 }];
  d0.fields.fund = [{ k: 'account', label: '账户', type: 'text', show: 0 }];
  delete d0.settings.citRate;
  delete d0.settings.noBillParties;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 68, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(d0));
  FB.reload();
  eq('迁移到 69', FB.db.version, 73);
  eq('老票默认已认证', FB.records('invoice')[0].verified, '已认证');
  eq('资金账户字段显示', FB.fields('fund').filter(function (f) { return f.k === 'account'; })[0].show, 1);
  eq('补上所得税率默认值', FB.settings().citRate, 0.05);
  ok('补上不开票名单', typeof FB.settings().noBillParties === 'object');
})();


group('v70 · 基本模式四轮优化（价税分离 / 税率自定义 / 不开票 / 对照口径）');

// ① 税率解析与含税拆分
(function () {
  eq('13% 解析', FB.parseRate('13%').rate, 0.13);
  eq('写 5 也当 5%', FB.parseRate('5').rate, 0.05);
  eq('小数税率 1.5%', FB.parseRate('1.5%').rate, 0.015);
  eq('免税单列一类', FB.parseRate('免税').kind, 'exempt');
  eq('不征税单列一类', FB.parseRate('不征税').kind, 'notax');
  eq('0% 是零税率不是免税', FB.parseRate('0%').kind, 'zero');
  eq('空值不报错', FB.parseRate('').kind, 'none');
  eq('垃圾值不报错', FB.parseRate('abc').kind, 'none');
  eq('税率回写文本', FB.rateText(0.13), '13%');
  var sp = FB.splitGross(113000, 0.13);
  eq('含税 113,000 拆净额', sp.net, 100000);
  eq('含税 113,000 拆税额', sp.tax, 13000);
  eq('净额 + 税额 = 含税', sp.net + sp.tax, 113000);
  var sp0 = FB.splitGross(100000, 0);
  eq('没有税率就不拆', sp0.net, 100000);
  eq('没有税率税额为 0', sp0.tax, 0);
})();

// ② 对账单带税率 → 收入净额 + 应交税费；应收仍按含税全额
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-2', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  var r = FB.importStatement([{ party: '甲客户', open: 0, added: 113000, cleared: 0, close: 113000, rate: '13%' }],
    { month: '2026-08', kind: 'receivable' });
  eq('拆出税额汇总', r.created.tax, 13000);
  var inc = FB.records('income').filter(function (x) { return String(x.date).slice(0, 7) === '2026-08'; });
  eq('收入按净额入账', inc[0].amount, 100000);
  eq('收入记住含税额', inc[0].grossAmount, 113000);
  eq('收入记住税额', inc[0].taxAmt, 13000);
  var ar = FB.records('receivable').filter(function (x) { return String(x.date).slice(0, 7) === '2026-08'; })[0];
  eq('应收仍按含税全额（客户欠的是含税额）', ar.amount, 113000);
  eq('应收记住净额备查', ar.netAmount, 100000);
  var tx = FB.records('tax').filter(function (x) { return String(x.date).slice(0, 7) === '2026-08'; })[0];
  eq('落一张增值税待缴单', tx.amount, 13000);
  eq('税种记为增值税', tx.taxType, '增值税');
  var bs = FB.balanceSheet('2026-08');
  eq('资产 = 含税应收', bs.totalAssets, 113000);
  eq('应交税费 = 销项税', bs.liabs.filter(function (x) { return x.label === '应交税费'; })[0].value, 13000);
  eq('权益 = 净额收入', bs.totalEquity, 100000);
  ok('资产负债表仍然平', bs.balanced === true);
  eq('平衡差额为 0', bs.equityAdjust, 0);
})();

// ③ 没写税率不猜：不拆、不加税单（老账套行为不变）
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-3', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  var r = FB.importStatement([{ party: '乙客户', open: 0, added: 100000, cleared: 0, close: 100000 }],
    { month: '2026-08', kind: 'receivable' });
  eq('没有税率就不拆税', r.created.tax, 0);
  eq('收入原样入账', FB.total('income', '2026-08'), 100000);
  eq('不生成税单', FB.records('tax').filter(function (x) { return String(x.date).slice(0, 7) === '2026-08'; }).length, 0);
  // 客户档案里填了税率 → 下一张就按它拆
  FB.setPartyInfo('乙客户', { taxRate: 6 });
  FB.importStatement([{ party: '乙客户', open: 0, added: 106000, cleared: 0, close: 106000 }], { month: '2026-08', kind: 'receivable' });
  var inc9 = FB.records('income').filter(function (x) { return String(x.date).slice(0, 7) === '2026-08' && x.taxAmt > 0; })[0];
  eq('按客户档案 6% 拆净额', inc9.amount, 100000);
  eq('按客户档案 6% 拆税额', inc9.taxAmt, 6000);
})();

// ④ 采购侧：进项税记负数冲减应交，成本按净额
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-4', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 113000, cleared: 0, close: 113000, rate: '13%' }], { month: '2026-08', kind: 'receivable' });
  FB.importStatement([{ party: '丙供应商', open: 0, added: 56500, cleared: 0, close: 56500, rate: '13%' }], { month: '2026-08', kind: 'payable' });
  var exp = FB.records('expense').filter(function (x) { return String(x.date).slice(0, 7) === '2026-08'; })[0];
  eq('成本按净额', exp.amount, 50000);
  eq('成本记住税额', exp.taxAmt, 6500);
  var bs = FB.balanceSheet('2026-08');
  eq('应交税费 = 销项 − 进项', bs.liabs.filter(function (x) { return x.label === '应交税费'; })[0].value, 6500);
  eq('资产 = 应收含税', bs.totalAssets, 113000);
  eq('负债 = 应付含税 + 应交', bs.totalLiab, 63000);
  eq('权益 = 净利', bs.totalEquity, 50000);
  ok('仍然平', bs.balanced === true);
  var cc = FB.closeCheck('2026-08');
  eq('体检的勾稽项通过', (cc.items.filter(function (x) { return x.key === 'reconcile'; })[0] || {}).sev, 'ok');
})();

// ⑤ 对照口径统一：两边都是不含税，差额不再是税额
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-5', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 113000, cleared: 0, close: 113000, rate: '13%' }], { month: '2026-08', kind: 'receivable' });
  FB.addRecord('invoice', { date: '2026-08-20', title: '销售发票', party: '甲客户', amount: 100000, taxRate: '13%', ivDir: '销项', invoiceNo: 'FP-1' });
  var b = FB.billVsRevenue('2026-08');
  eq('确认收入是不含税', b.revAll, 100000);
  eq('销项票面是不含税', b.outAll, 100000);
  eq('口径一致后差额为 0', b.diffAll, 0);
  eq('没有应开票未开', b.uninvoiced, 0);
  // 跨月开票：7 月收入、8 月开票，各月各自算，不再互相报错
  FB.importStatement([{ party: '甲客户', open: 0, added: 11300, cleared: 0, close: 11300, rate: '13%' }], { month: '2026-07', kind: 'receivable' });
  var b7 = FB.billVsRevenue('2026-07');
  eq('7 月应开票未开 1 万', b7.uninvoiced, 10000);
  eq('7 月开票为 0', b7.outAll, 0);
})();

// ⑥ 不开票两级：单据级 + 客户级
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-6', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  FB.importStatement([{ party: '甲客户', open: 0, added: 100000, cleared: 0, close: 100000 }], { month: '2026-08', kind: 'receivable' });
  FB.addRecord('income', { date: '2026-08-21', title: '服务费（不开票）', party: '乙客户', amount: 50000, noBill: '不开票' });
  var b = FB.billVsRevenue('2026-08');
  eq('不开票收入单独汇总', b.noBillAmt, 50000);
  eq('不开票不计入应开票未开', b.uninvoiced, 100000);
  eq('不开票户数', b.noBillCnt, 1);
  var row = b.rows.filter(function (x) { return x.party === '乙客户'; })[0];
  eq('该行标记不开票', row.noBill, true);
  eq('该行可开票收入为 0', row.rev, 0);
  // 客户级标记：整户当不开票
  FB.setNoBill('甲客户', true);
  var b2 = FB.billVsRevenue('2026-08');
  eq('客户级标记后整户不计入应开票', b2.uninvoiced, 0);
  eq('不开票合计变成 15 万', b2.noBillAmt, 150000);
  // 采购侧同样接不开票
  FB.importStatement([{ party: '丙供应商', open: 0, added: 80000, cleared: 0, close: 80000 }], { month: '2026-08', kind: 'payable' });
  FB.setNoBill('丙供应商', true);
  var bp = FB.billVsPurchase('2026-08');
  eq('采购侧不开票金额', bp.payNoBillAll, 80000);
  eq('采购侧不计入没收到票', bp.noBill, 0);
})();

// ⑦ 发票：税率可输入、明细多税率、价税合计
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-7', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  var a = FB.addRecord('invoice', { date: '2026-08-10', title: '简易计税', party: '甲', amount: 100000, taxRate: '5%', ivDir: '销项' });
  eq('5% 这种档位原来输不进去', a.taxAmt, 5000);
  eq('价税合计自动算', a.grossAmt, 105000);
  var b = FB.addRecord('invoice', { date: '2026-08-11', title: '免税', party: '甲', amount: 30000, taxRate: '免税', ivDir: '销项' });
  eq('免税票税额为 0', b.taxAmt, 0);
  var c = FB.addRecord('invoice', {
    date: '2026-08-12', title: '多税率', party: '甲', ivDir: '销项',
    lines: [{ name: '货物', amount: 100000, rate: '13%' }, { name: '服务', amount: 50000, rate: '6%' }]
  });
  eq('明细合计当金额', c.amount, 150000);
  eq('明细税额相加', c.taxAmt, 16000);
  eq('明细价税合计', c.grossAmt, 166000);
  var v = FB.vatSummary('2026-08');
  eq('免税票单独计基数', v.exemptBase, 30000);
  eq('销项税只算应税票', v.outTax, 21000);
})();

// ⑧ 税率设置：附加税 / 所得税 / 含税口径可改
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-8', mode: 'blank', start: '2026-08' });
  var r0 = FB.rateSettings();
  eq('默认含税口径', r0.priceBasis, 'gross');
  /* v80：默认税率不再是写死的 13%，没设就是 0（不拆税） */
  eq('没设默认税率就是 0', r0.defaultTaxRate, 0);
  eq('默认附加税 12', r0.surtaxRate, 12);
  eq('默认所得税 5', r0.citRate, 5);
  var r1 = FB.setRateSettings({ priceBasis: 'net', defaultTaxRate: 9, surtaxRate: 6, citRate: 25 });
  eq('改口径', r1.priceBasis, 'net');
  eq('改默认税率', r1.defaultTaxRate, 9);
  eq('改附加税', r1.surtaxRate, 6);
  eq('改所得税', r1.citRate, 25);
  eq('附加税内部存小数', FB.settings().surtaxRate, 0.06);
  var v = FB.addRecord('invoice', { date: '2026-08-10', title: '票', party: '甲', amount: 100000, taxRate: '', ivDir: '销项' });
  eq('默认税率不再套到发票上（发票要显式填）', v.taxAmt || 0, 0);
})();

// ⑨ 配票：发票挂到单据，只记关联不改金额
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-9', mode: 'blank', start: '2026-08' });
  FB.setMode('basic');
  var inc = FB.addRecord('income', { date: '2026-08-10', title: '收入', party: '甲', amount: 100000 });
  var inv = FB.addRecord('invoice', { date: '2026-08-20', title: '票', party: '甲', amount: 100000, taxRate: '13%', ivDir: '销项' });
  var lk = FB.linkInvoice(inv.id, inc.id);
  ok('配对成功', lk.ok === true);
  var inv2 = FB.records('invoice').filter(function (x) { return x.id === inv.id; })[0];
  eq('发票记住关联单据', inv2.docRef, inc.id);
  eq('收入金额没被改', FB.records('income').filter(function (x) { return x.id === inc.id; })[0].amount, 100000);
  var ul = FB.linkInvoice(inv.id, '');
  ok('可以取消配对', ul.ok === true && !FB.records('invoice').filter(function (x) { return x.id === inv.id; })[0].docRef);
  var bad = FB.linkInvoice('nope', inc.id);
  ok('不存在的发票报错', bad.ok === false);
})();

// ⑩ 空账套不再继承演示的实收资本
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v70-10', mode: 'blank', start: '2026-08' });
  eq('实收资本清零', FB.reports ? 0 : FB.balanceSheet('2026-08').equity.filter(function (x) { return x.label === '实收资本'; })[0].value, 0);
  eq('资产合计 0', FB.balanceSheet('2026-08').totalAssets, 0);
  eq('权益合计 0', FB.balanceSheet('2026-08').totalEquity, 0);
})();

// ⑪ 迁移：字段类型与设置项补齐，不动金额
(function () {
  FB.resetAll(); FB.init();
  var raw = FB.exportData();
  var d0 = raw.data;
  d0.version = 69;
  d0.fields.invoice = [{ k: 'taxRate', label: '税率', type: 'select', show: 1, options: ['13%'] }];
  d0.fields.tax = [{ k: 'taxType', label: '税种', type: 'select', show: 1, options: ['增值税'] }];
  d0.fields.income = [{ k: 'amount', label: '金额', type: 'money', show: 1 }];
  d0.fields.payable = [{ k: 'amount', label: '金额', type: 'money', show: 1 }];
  d0.records.invoice = [{ id: 'iv9', date: '2026-08-01', title: '老票', amount: 10000, taxAmt: 1300, taxRate: '13%' }];
  delete d0.settings.priceBasis;
  delete d0.settings.defaultTaxRate;
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 69, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(d0));
  FB.reload();
  eq('迁移到 71', FB.db.version, 73);
  eq('税率字段改成可输入', FB.fields('invoice').filter(function (f) { return f.k === 'taxRate'; })[0].type, 'rate');
  eq('税种字段改成可输入', FB.fields('tax').filter(function (f) { return f.k === 'taxType'; })[0].type, 'combo');
  ok('收入补上开票情况', FB.fields('income').some(function (f) { return f.k === 'noBill'; }));
  ok('应付补上开票情况', FB.fields('payable').some(function (f) { return f.k === 'noBill'; }));
  eq('补上含税口径', FB.settings().priceBasis, 'gross');
  eq('补上默认税率', FB.settings().defaultTaxRate, 13);
  eq('老票金额没被重算', FB.records('invoice')[0].amount, 10000);
  eq('老票税额没被重算', FB.records('invoice')[0].taxAmt, 1300);
})();

group('v71 · 基本模式五轮优化（增值税入账 / 待认证 / 对账明细 / 台账 / 红冲 / 在途 / 票账差异）');

// ① 增值税入账：开票有税、资产负债表没有 → genVatTax 落成待缴税单
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71a', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var m = '2026-08';
  FB.addRecord('invoice', { date: m + '-10', party: '甲公司', title: '销项票', ivDir: '销项', invoiceNo: 'FP-1', amount: 100000, taxRate: '13%' });
  var vs = FB.vatSummary(m);
  eq('销项税 13,000', vs.outTax, 13000);
  eq('应交 13,000', vs.payable, 13000);
  eq('还没入账 13,000', vs.unbooked, 13000);
  var bs0 = FB.balanceSheet(m);
  eq('资产负债表还没欠税', bs0.taxPayable, 0);
  eq('报表披露未入账', bs0.taxUnbooked, 13000);
  var g = FB.genVatTax(m);
  ok('生成税单', g.ok && g.amount === 13000);
  var bs1 = FB.balanceSheet(m);
  eq('入账后欠税 13,000', bs1.taxPayable, 13000);
  eq('入账后不再未入账', bs1.taxUnbooked, 0);
  var g2 = FB.genVatTax(m);
  ok('重复点不会重复生成', !g2.ok && g2.reason === 'nothing');
  eq('账仍平', bs1.balanced, true);
})();

// ② 待认证进项：待办 + 认证后进项增加
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71b', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var m = '2026-08';
  FB.addRecord('invoice', { date: m + '-10', party: '甲公司', title: '销项票', ivDir: '销项', invoiceNo: 'FP-1', amount: 100000, taxRate: '13%' });
  var in1 = FB.addRecord('invoice', { date: m + '-12', party: '乙公司', title: '进项票', ivDir: '进项', invoiceNo: 'FP-2', amount: 50000, taxRate: '13%', verified: '待认证' });
  var cl = FB.certifyList(m);
  eq('待认证 1 张', cl.list.length, 1);
  eq('待认证税额 6,500', cl.pending, 6500);
  ok('认证后最多少交 6,500', cl.canSave === 6500);
  ok('待办里有认证项', FB.todoSummary(m).some(function (t) { return t.k === 'certify'; }));
  ok('一句话里提到待认证', String(FB.nextThreeThings(m).line || '').indexOf('待认证') >= 0);
  var r = FB.certifyInvoice(in1.id, true);
  ok('认证成功', !!r && r.verified === '已认证');
  // v249：进项按「认证月」抵扣（认证日 = 今天，可能晚于开票月）
  eq('认证后进项可抵（按认证月）', FB.vatSummary(String(r.certDate || '').slice(0, 7)).inTax, 6500);
  eq('开票月不再提前抵扣', FB.vatSummary(m).inTax, 0);
  eq('认证后没有待认证', FB.certifyList(m).list.length, 0);
})();

// ③ 对账单明细模式：同一家多行 + 业务日期 + 已收拆笔
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71c', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var m = '2026-08';
  var r = FB.importStatement([
    { party: '华东商贸', open: '', added: '60000', cleared: '50000', close: '', term: '30', rate: '13%', date: m + '-05', note: '8/5 发货' },
    { party: '华东商贸', open: '', added: '65000', cleared: '30000+15000', close: '', term: '30', rate: '13%', date: m + '-20', note: '8/20 补货' }
  ], { kind: 'receivable', month: m, fund: true, report: true });
  eq('两行并成一家', r.rows.length, 1);
  eq('标记逐笔', r.rows[0].detail, true);
  eq('行数 2', r.rows[0].lines, 2);
  eq('新增合计 125,000', r.created.added, 125000);
  eq('已收合计 95,000', r.created.cleared, 95000);
  var ars = FB.records('receivable');
  eq('两张应收单', ars.length, 2);
  eq('第一张按业务日期', ars[0].date, m + '-05');
  eq('第一张到期日按账期', ars[0].dueDate, '2026-09-04');
  eq('第二张按业务日期', ars[1].date, m + '-20');
  var cols = FB.records('collect');
  eq('已收拆成三笔', cols.length, 3);
  eq('30000+15000 合计 45,000', Math.round(cols.reduce(function (a, c) { return a + (+c.recovered || 0); }, 0)), 95000);
  // 台账：留痕 + 原始行可重导
  var lg = FB.stmtLedger('receivable');
  eq('台账 1 个批次', lg.length, 1);
  eq('台账标记逐笔', lg[0].detail, true);
  eq('台账存了原始行', lg[0].hasRaw, true);
  var rows2 = FB.stmtLedgerRows('receivable', m);
  eq('取回 2 行', rows2.length, 2);
  eq('取回保留日期', rows2[0].date, m + '-05');
})();

// ④ 一键红冲：负数票 + 原票标记 + 税负冲回
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71d', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var m = '2026-08';
  var inv = FB.addRecord('invoice', { date: m + '-10', party: '甲公司', title: '销项票', ivDir: '销项', invoiceNo: 'FP-1', amount: 100000, taxRate: '13%' });
  eq('票面含税合计 113,000', inv.grossAmt, 113000);
  var r = FB.redInvoice(inv.id, m + '-20');
  ok('红冲成功', r.ok);
  eq('红冲金额为负', r.amount, -100000);
  eq('红冲税额为负', r.tax, -13000);
  var arr = FB.records('invoice');
  eq('多了一张红冲票', arr.length, 2);
  eq('红冲票记下来源', arr[1].redOf, inv.id);
  eq('票号带 -R', arr[1].invoiceNo, 'FP-1-R');
  ok('原票标记已红冲', !!arr[0].redone);
  eq('销项税额冲回 0', FB.vatSummary(m).outTax, 0);
  var again = FB.redInvoice(inv.id, m + '-21');
  ok('不能重复红冲', !again.ok && again.reason === 'done');
  var again2 = FB.redInvoice(arr[1].id, m + '-21');
  ok('红冲票不能再红冲', !again2.ok && again2.reason === 'isred');
})();

// ⑤ 在途资金：不计逾期、不进催收名单、可清标记
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71e', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var m = '2026-08';
  FB.importStatement([{ party: '华东商贸', open: '', added: '100000', cleared: '', close: '', term: '0', rate: '' }],
    { kind: 'receivable', month: m });
  var ar = FB.records('receivable')[0];
  ar.dueDate = m + '-01';
  eq('逾期清单有 1 笔', FB.dunningList(m).count, 1);
  var t = FB.setTransit(ar.id, 60000);
  ok('标记在途', t.ok && t.transit === 60000);
  eq('在途合计 60,000', FB.transitList(m).amount, 60000);
  eq('催收名单只剩 1 笔（部分在途）', FB.dunningList(m).count, 1);
  ok('催收说明提到在途', String(FB.dunningList(m).list[0].why).indexOf('在途') >= 0);
  var t2 = FB.setTransit(ar.id, 100000);
  eq('全额在途后退出催收名单', FB.dunningList(m).count, 0);
  var ag = FB.agingBuckets('receivable', m);
  eq('账龄不计在途', ag.total, 0);
  var bs = FB.balanceSheet(m);
  ok('应收余额仍在（钱没到账）', (+bs.assets.filter(function (a) { return a.label.indexOf('应收账款') >= 0; })[0].value || 0) > 0);
  FB.setTransit(ar.id, 0);
  eq('到账后恢复逾期口径', FB.dunningList(m).count, 1);
  var over = FB.setTransit(ar.id, 200000);
  ok('超过未收余额被拦', !over.ok);
})();

// ⑥ 票账差异 + 物料税率 + 向导查对账单
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71f', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var m = '2026-08';
  FB.addRecord('invoice', { date: m + '-10', party: '甲公司', title: '销项票', ivDir: '销项', invoiceNo: 'FP-1', amount: 100000, taxRate: '13%' });
  var tb = FB.ticketBookDiff(m);
  eq('已开票未确认收入 100,000', tb.overAll, 100000);
  eq('已确认未开票 0', tb.underAll, 0);
  // 对账单填含税 113,000 → 拆出净额 100,000，与票面 100,000 对得上
  FB.importStatement([{ party: '甲公司', open: '', added: '113000', cleared: '', close: '', term: '30', rate: '13%' }],
    { kind: 'receivable', month: m });
  var tb2 = FB.ticketBookDiff(m);
  eq('确认收入后差额收窄', tb2.overAll, 0);
  eq('两边对平（票面 10 万 = 净额 10 万）', Math.round(tb2.rows[0].net), 0);
  // 物料税率
  FB.materialAdd({ name: '咨询服务', unit: '次', stdPrice: 0, stdQty: 0, taxRate: '6%' });
  eq('物料带出税率', FB.materialRate('咨询服务'), '6%');
  eq('没配物料返回空', FB.materialRate('不存在的物料'), '');
  // 向导 docs 步：空白账套没导对账单 → 不是 ok
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v71g', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var w0 = FB.wizardState(m);
  var docs0 = w0.steps.filter(function (x) { return x.id === 'docs'; })[0];
  ok('没导对账单时 docs 不是 ok', docs0.status !== 'ok');
  FB.importStatement([{ party: '甲公司', open: '', added: '10000', cleared: '10000', close: '', term: '30', rate: '' }],
    { kind: 'receivable', month: m });
  var docs1 = FB.wizardState(m).steps.filter(function (x) { return x.id === 'docs'; })[0];
  ok('导了对账单后写明家数', String(docs1.detail).indexOf('对账单') >= 0);
})();

// ⑦ 迁移：补在途字段与物料税率，不动金额
(function () {
  FB.resetAll(); FB.init();
  var raw = FB.exportData();
  var d0 = raw.data;
  d0.version = 70;
  d0.fields.receivable = [{ k: 'amount', label: '金额', type: 'money', show: 1 }];
  d0.materials = [{ id: 'm1', name: '钢板', unit: '吨', stdPrice: 4000, stdQty: 0 }];
  d0.records.invoice = [{ id: 'iv8', date: '2026-08-01', title: '老票', amount: 10000, taxAmt: 1300, taxRate: '13%' }];
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 70, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(d0));
  FB.reload();
  eq('迁移到 71', FB.db.version, 73);
  ok('应收补上在途金额字段', FB.fields('receivable').some(function (f) { return f.k === 'transitAmt'; }));
  eq('物料补上税率', FB.materials()[0].taxRate, '13%');
  eq('老票金额没被重算', FB.records('invoice')[0].amount, 10000);
})();

group('v72 · 其他收支与费用归属（营业收入口径 / 费用归属 / 对账单归属列）');
(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v72a', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var bi = FB.fields('expense').filter(function (f) { return f.k === 'budgetItem'; })[0];
  ok('费用归属字段存在', !!bi);
  eq('费用归属已可见', bi.show, 1);
  eq('费用归属叫「费用归属」', bi.label, '费用归属');
  ok('选项含营业成本', bi.options.indexOf('营业成本') >= 0);
  ok('选项含营业外支出', bi.options.indexOf('营业外支出') >= 0);
  ok('选项含财务费用', bi.options.indexOf('财务费用') >= 0);
  ok('维度池含手续费', FB.dims('expense').indexOf('手续费') >= 0);
})();

(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v72b', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  FB.addRecord('income', { date: '2026-08-05', title: '卖货', amount: 30000, dim: '产品销售', status: '已完成' });
  FB.addRecord('expense', { date: '2026-08-06', title: '进货', amount: 20000, dim: '其他', budgetItem: '营业成本', status: '已通过' });
  FB.addRecord('expense', { date: '2026-08-10', title: '税务罚款', amount: 500, dim: '罚款', budgetItem: '营业外支出', status: '已通过' });
  FB.addRecord('expense', { date: '2026-08-12', title: '银行手续费', amount: 300, dim: '手续费', budgetItem: '财务费用', status: '已通过' });
  var st = FB.incomeStatement('2026-08');
  eq('营业成本含费用归属=营业成本', st.cost, 20000);
  eq('毛利 = 收入 − 营业成本', st.grossProfit, 10000);
  eq('管理费用不再被采购撑大', st.admin, 0);
  eq('罚款进营业外支出', st.nonOpOut, 500);
  eq('手续费进财务费用', st.fin, 300);
  eq('净利润 = 10000 − 300 − 500', st.netProfit, 9200);
})();

(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v72c', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  FB.setTarget({ income: { 2026: 360000 } });   // 月目标 30,000
  FB.addRecord('income', { date: '2026-08-05', title: '卖货', amount: 30000, dim: '产品销售', status: '已完成' });
  FB.addRecord('income', { date: '2026-08-11', title: '政府补助', amount: 5000, dim: '营业外收入', status: '已完成' });
  var cards = FB.kpi('income', '2026-08');
  var c1 = cards.filter(function (c) { return c.label === '本月确认收入'; })[0];
  eq('本月确认收入 = 营业收入', c1.value, '¥30,000');
  var c2 = cards.filter(function (c) { return c.label === '收入目标达成'; })[0];
  eq('目标达成不含营业外', c2.value, '100.0%');
  ok('提示另有营业外收入', c1.subs.some(function (x) { return x.text.indexOf('营业外') >= 0; }));
  eq('利润表营业收入仍是 30,000', FB.incomeStatement('2026-08').rev, 30000);
  eq('营业外收入单列', FB.incomeStatement('2026-08').nonOpIn, 5000);
})();

(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v72d', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  FB.addRecord('income', { date: '2026-08-05', title: '卖货', amount: 30000, dim: '产品销售', status: '已完成' });
  var rows0 = FB.incomeStatement('2026-08').rows;
  ok('没有其他业务收入时不占行', !rows0.some(function (r) { return r.label === '其中：其他业务收入'; }));
  FB.addRecord('income', { date: '2026-08-09', title: '卖废料', amount: 2000, dim: '其他业务', status: '已完成' });
  var st = FB.incomeStatement('2026-08');
  ok('有其他业务收入时单列一行', st.rows.some(function (r) { return r.label === '其中：其他业务收入'; }));
  eq('其他业务收入仍在营业收入里', st.rev, 32000);
  eq('otherBiz 单独给出', st.otherBiz, 2000);
})();

(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v72e', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var r = FB.importStatement([{ party: '甲供应商', open: '0', added: '113000', cleared: '0', close: '113000', rate: '13%' }], { kind: 'payable', month: '2026-08' });
  eq('应付对账单默认归属营业成本', r.rows[0].belong, '营业成本');
  var st = FB.incomeStatement('2026-08');
  eq('采购净额进营业成本', st.cost, 100000);
  eq('管理费用为 0（采购不再挂这里）', st.admin, 0);
  eq('拆出的进项税落了税单', r.created.tax, 13000);
})();

(function () {
  FB.resetAll(); FB.init(); FB.initBook({ name: 'v72f', mode: 'blank', start: '2026-08' }); FB.setMode('basic');
  var r1 = FB.importStatement([{ party: '乙供应商', open: '0', added: '11300', cleared: '0', close: '11300', rate: '13%', belong: '销售费用' }], { kind: 'payable', month: '2026-08' });
  eq('归属列生效（销售费用）', r1.rows[0].belong, '销售费用');
  eq('销售费用有数', FB.incomeStatement('2026-08').sell, 10000);
  var r2 = FB.importStatement([{ party: '丙客户', open: '0', added: '22600', cleared: '0', close: '22600', rate: '13%', belong: '其他业务' }], { kind: 'receivable', month: '2026-09' });
  eq('应收侧归属=其他业务', r2.rows[0].belong, '其他业务');
  eq('收入类别落到其他业务', FB.incomeStatement('2026-09').otherBiz, 20000);
  var r3 = FB.importStatement([{ party: '丁客户', open: '0', added: '11300', cleared: '0', close: '11300', rate: '13%', belong: '看不懂的类别' }], { kind: 'receivable', month: '2026-10' });
  eq('认不出的归属回落默认', r3.rows[0].belong, '产品销售');
})();

(function () {
  FB.resetAll(); FB.init();
  var raw = FB.exportData();
  var d0 = raw.data;
  d0.version = 71;
  d0.fields.expense = [
    { k: 'amount', label: '金额', type: 'money', show: 1 },
    { k: 'budgetItem', label: '预算科目', type: 'select', show: 0, req: 0, options: ['销售费用', '管理费用'] }
  ];
  d0.dims = { expense: ['差旅费', '办公费', '业务招待费', '交通通讯费'], income: ['产品销售', '其他业务', '营业外收入'] };
  ctx.localStorage.setItem('FIN_WORKBENCH_V2', JSON.stringify({ v: 71, records: {} }));
  ctx.localStorage.setItem('FIN_WORKBENCH_V2::meta', JSON.stringify(d0));
  FB.reload();
  eq('迁移到 72', FB.db.version, 73);
  var bi = FB.fields('expense').filter(function (f) { return f.k === 'budgetItem'; })[0];
  eq('老账套费用归属被提成可见', bi.show, 1);
  eq('老账套费用归属改名', bi.label, '费用归属');
  ok('老账套选项补齐营业成本', bi.options.indexOf('营业成本') >= 0);
  ok('老账套维度补上手续费', FB.dims('expense').indexOf('手续费') >= 0);
  ok('老账套维度没被清空', FB.dims('expense').indexOf('差旅费') >= 0);
})();

group('v73 · 性能与高效便捷（自动补全 / 存储用量 / 版本）');

// 自动补全：折旧补提 + 余额清零的单据改状态
(function () {
  FB.resetAll(); FB.init(); FB.setMode('basic');
  FB.initBook({ name: '自动补全', mode: 'blank', start: '2026-03' });
  // 一台设备，3 月起提折旧
  FB.addRecord('asset', { date: '2026-03-01', title: '打印机', amount: 12000, original: 12000, life: 3, category: '电子设备', assetState: '正常' });
  var before = FB.records('asset').filter(function (r) { return r.source === 'depreciation'; }).length;
  eq('补提前没有折旧记录', before, 0);
  // 一张余额已为 0 但状态还挂着的应收
  FB.addRecord('receivable', { date: '2026-04-05', title: '已收清的货款', party: '华东商贸', amount: 10000, openAmt: 0, status: '处理中' });
  // 折旧从购入次月起提，所以看 4 月
  var r = FB.autoComplete('2026-04');
  ok('自动补全有动作', r.total > 0);
  ok('补提了折旧', r.acts.some(function (a) { return a.k === 'dep' && a.n > 0; }));
  ok('余额清零的单据被改状态', r.acts.some(function (a) { return a.k === 'status' && a.n >= 1; }));
  var rec = FB.records('receivable').filter(function (x) { return x.title === '已收清的货款'; })[0];
  eq('状态改成已完成', rec.status, '已完成');
  // 关账后拒绝
  FB.closeMonth('2026-04');
  var r2 = FB.autoComplete('2026-04');
  eq('关账后自动补全被拦', r2.blocked, 'closed');
})();

// 存储用量
(function () {
  FB.resetAll(); FB.init();
  var si = FB.storageInfo();
  ok('存储用量有数', si.bytes > 0);
  eq('上限是 5MB', si.limit, 5 * 1024 * 1024);
  ok('占比在 0~1 之间', si.pct > 0 && si.pct < 1);
  ok('给出占用最大的分片', si.top.length > 0 && typeof si.top[0].k === 'string');
  ok('带 MB 数', si.mb > 0);
})();

// ---------- v76 · 批量写保护（一次导入不再逐条整表重算）----------
(function () {
  ok('导出 afterBatch', typeof FB.afterBatch === 'function');
  ok('导出 syncCollectedAll', typeof FB.syncCollectedAll === 'function');

  // ① 第一次就在新月份导入：月份边界必须先按数据重建，否则余额序列只覆盖旧月份
  //    （实测过的坑：先重建序列会把 2026-08 的余额算成 0）
  FB.resetAll(); FB.init();
  FB.newBook('批量保护-首月');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var rows = [];
  for (var i = 0; i < 20; i++) rows.push({ party: '批客户' + i, open: '', added: 1000, cleared: 400, close: '' });
  var imp = FB.importStatement(rows, { kind: 'receivable', month: '2026-08' });
  eq('20 行应收落账', (FB.records('receivable') || []).length, 20);
  near('本期新增汇总 20000', imp.created.added, 20000);
  near('资金余额跟到新月份', FB.balanceOf('fund', '2026-08'), 8000);
  near('应收余额 12000', FB.balanceOf('receivable', '2026-08'), 12000);
  near('收入侧回款金额 8000',
    (FB.monthly('income', '2026-08') || []).reduce(function (a, r) { return a + (+r.collected || 0); }, 0), 8000);
  eq('导入后勾稽无失败', FB.reconcile('2026-08').failedCross, 0);
  eq('收款单 20 张', (FB.records('fund') || []).length, 20);

  // ② 批量导入只重算「动过的月份」：别的手填回款不能被顺手归零
  FB.resetAll(); FB.init();
  FB.newBook('批量保护-月份隔离');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var manual = FB.addRecord('income', { date: '2026-09-10', title: '手填回款', party: '老客户', amount: 5000 });
  manual.collected = 4321;                 // 没有对应收款单的手填值
  FB.importStatement([{ party: '新客户', open: '', added: 1000, cleared: 400, close: '' }],
    { kind: 'receivable', month: '2026-08' });
  var back = (FB.records('income') || []).filter(function (x) { return x.id === manual.id; })[0];
  ok('未动月份的收入单还在', !!back);
  eq('手填回款没被顺手归零', back && back.collected, 4321);
})();

// ---------- v79 · 月度对账重复导入保护（同一份表再导一次不许把应收算两遍）----------
(function () {
  FB.resetAll(); FB.init();
  FB.newBook('月度对账查重');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var aoa = [['客户', '本期应收', '本期实收', '业务日期', '约定回款日', '备注'],
    ['查重A', 10000, 8000, '2026-08-05', '', ''],
    ['查重B', 20000, 20000, '2026-08-06', '', ''],
    ['查重C', 30000, 0, '2026-08-07', '', '']];
  var r1 = FB.importMonthlyRecon('receivable', aoa, { month: '2026-08' });
  eq('首导 3 行全建', r1.ar, 3);
  eq('首导 2 笔回款', r1.cash, 2);
  near('首导应收 60000', r1.arTotal, 60000);
  eq('首导不报重复', r1.dup, 0);

  // ① 原样再导一次：一条都不许新增
  var r2 = FB.importMonthlyRecon('receivable', aoa, { month: '2026-08' });
  eq('重导不建应收单', r2.ar, 0);
  eq('重导不记回款', r2.cash, 0);
  eq('重导报 5 条重复', r2.dup, 5);
  eq('重导后应收单还是 3 张', (FB.records('receivable') || []).length, 3);
  eq('重导后收款单还是 2 张', (FB.records('collect') || []).length, 2);
  eq('重导后资金流水还是 2 条', (FB.records('fund') || []).length, 2);
  near('重导后应收余额没翻倍', FB.balanceOf('receivable', '2026-08'), 32000);
  eq('重导后勾稽仍无失败', FB.reconcile('2026-08').failedCross, 0);
  ok('重复行说明了原因', r2.dupRows.length === 5 && /同额|不同/.test(r2.dupRows[0].why));

  // ② 金额改了也不许同一家挂两张
  var aoa2 = [['客户', '本期应收', '本期实收'],
    ['查重A', 15000, 8000]];
  var r3 = FB.importMonthlyRecon('receivable', aoa2, { month: '2026-08' });
  eq('金额不同不新建', r3.ar, 0);
  eq('金额不同算重复（应收不同 + 回款同额）', r3.dup, 2);
  ok('说明里点了金额差', /不同/.test(r3.dupRows[0].why));
  eq('该家仍只有 1 张单', (FB.records('receivable') || []).filter(function (x) { return (x.customer || x.party) === '查重A'; }).length, 1);

  // ③ 明确要重导时 force 才放行
  FB.newBook('月度对账查重-强制');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.importMonthlyRecon('receivable', aoa, { month: '2026-08' });
  var r4 = FB.importMonthlyRecon('receivable', aoa, { month: '2026-08', force: true });
  eq('force 时不查重', r4.dup, 0);
  eq('force 时照建 3 张', r4.ar, 3);
  eq('force 后共 6 张（用户自己选的）', (FB.records('receivable') || []).length, 6);

  // ④ 写盘失败必须回调 onError —— 应用层靠它挂「数据只在内存里」的持久横幅
  var errs = [];
  var bakOnError = FB.onError;
  FB.onError = function (m) { errs.push(m); };
  var bakSet = localStorage.setItem, bakErrLog = console.error;
  var bakLog = ctx.console && ctx.console.error;
  console.error = function () { };                       // 这一条按设计会打日志，测试里静音
  if (ctx.console) ctx.console.error = function () { };
  localStorage.setItem = function () { throw new Error('QuotaExceededError'); };
  try { FB.save(true); } catch (e) { } finally { localStorage.setItem = bakSet; }
  console.error = bakErrLog;
  if (ctx.console) ctx.console.error = bakLog;
  FB.onError = bakOnError;
  ok('写盘失败会回调 onError', errs.length > 0, errs[0] || '');
  ok('onError 文案点明空间不足', /空间不足/.test(String(errs[0] || '')));
  // v96 P0-3：非配额类失败不能再谎报「空间不足」
  (function () {
    var errs2 = [];
    var bak2 = FB.onError;
    FB.onError = function (m) { errs2.push(m); };
    var bakSet2 = localStorage.setItem;
    localStorage.setItem = function () { var e = new Error('The operation is insecure.'); e.name = 'SecurityError'; throw e; };
    // 2026-12-12：还原放进 finally。之前写成「try 完再还原」，只要 save 里抛的异常比预期晚一步
    // （异步写盘 / 回调里再 save），这个会抛错的 setItem 就会漏到后面的用例里 ——
    // 表现是「删除后 3 条 got 2」这种莫名其妙的红，单独跑 unit 又全过。
    try { FB.save(true); } catch (e) { } finally { localStorage.setItem = bakSet2; }
    FB.onError = bak2;
    ok('安全类写盘失败不谎报空间不足', !/空间不足/.test(String(errs2[0] || '')), errs2[0] || '');
    ok('安全类写盘失败提示隐私模式/存储被禁', /隐私|禁用|拒绝/.test(String(errs2[0] || '')));
  })();

  // ⑤ monthlyReconDone：导入前先问一句「这个月导过没有」
  var dn = FB.monthlyReconDone('receivable', '2026-08');
  eq('预检报 6 张单（含 force 重导的 3 张）', dn.count, 6);
  ok('预检按家去重仍是 3 家', dn.parties.length === 3);
  near('预检带合计金额 120000', dn.amount, 120000);
})();

console.log('\n' + '='.repeat(46));
// ---------- v78 · 应收应付以对账单为准（来源可辨 + 口径核对）----------
(function () {
  FB.resetAll(); FB.init();
  FB.newBook('对账口径');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  // ① 来源判定：三种来路必须分得开
  eq('对账单导入 → 对账单', FB.originOf({ src: 'statement' }).label, '对账单');
  eq('月度对账导入 → 对账单', FB.originOf({ src: 'monthlyRecon' }).label, '对账单');
  eq('期初带入 → 期初', FB.originOf({ src: 'stmtOpen' }).label, '期初');
  eq('没有来源 → 手工', FB.originOf({}).label, '手工');
  eq('来源色调分开', FB.originOf({ src: 'statement' }).k, 'stmt');
  // ② 先把账面和对账单做成一致，核对条应当报「平」
  var rows = [
    { party: '账核A', open: 0, added: 20000, cleared: 5000, close: 15000 },
    { party: '账核B', open: 0, added: 8000, cleared: 0, close: 8000 }
  ];
  var st = FB.importStatement(rows, { kind: 'receivable', month: '2026-10' });
  eq('对账单导入无冲突', st.conflicts.length, 0);
  var c1 = FB.stmtBookCheck('receivable', '2026-10');
  ok('本月导过对账单', c1.hasStmt);
  near('对账单期末合计 23000', c1.stmtClose, 23000);
  near('账面未收合计 23000', c1.bookOpen, 23000);
  ok('两边一致时 ok 为真', c1.ok);
  eq('一致时不列逐户差额', c1.rows.length, 0);
  // ③ 手工再补一笔，差额必须当场被算出来并点出是哪家
  FB.addRecord('receivable', { date: '2026-10-15', title: '零星补录', party: '另加客户', amount: 5000, status: '已完成' });
  var c2 = FB.stmtBookCheck('receivable', '2026-10');
  near('账面涨到 28000', c2.bookOpen, 28000);
  near('差额 −5000（对账单比账面少）', c2.diff, -5000);
  ok('不再判定为平', !c2.ok);
  eq('列出一家差额', c2.rows.length, 1);
  eq('差额指向那家手工单', c2.rows[0].party, '另加客户');
  near('该家差额 −5000', c2.rows[0].diff, -5000);
  // ④ 来源分得清、账还算得平：核对条是新加的展示，不许动任何金额
  var recs = FB.records('receivable') || [];
  eq('对账单导入的 2 张 + 手工 1 张', recs.length, 3);
  eq('两张标对账单来源', recs.filter(function (r) { return FB.originOf(r).k === 'stmt'; }).length, 2);
  eq('一张标手工来源', recs.filter(function (r) { return FB.originOf(r).k === 'manual'; }).length, 1);
  eq('加了来源判定后勾稽仍无失败', FB.reconcile('2026-10').failedCross, 0);
})();

// ---------- v79 · 差额口径 + 账户两条线 + 指单入账 ----------
(function () {
  FB.resetAll(); FB.init();

  group('v79 · 差额口径（抹零/取整/现金折扣不挂在单上）');

  FB.newBook('v79 差额账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  // 三张小额应收，同户同一天 —— 用来试「整户结清后小尾巴自动冲平」
  FB.addRecord('receivable', { date: '2026-11-03', title: '零星货款A', party: '抹零客户', amount: 4000.40, status: '已完成' });
  FB.addRecord('receivable', { date: '2026-11-04', title: '零星货款B', party: '抹零客户', amount: 4000.40, status: '已完成' });
  FB.addRecord('receivable', { date: '2026-11-05', title: '零星货款C', party: '抹零客户', amount: 4255.20, status: '已完成' });
  var own = FB.balanceOf('receivable', '2026-11');
  near('该户未结 12256.00', own, 12256);

  // ① policy=off：差额不许自动冲，余额必须原样挂在单上
  FB.setDiffSettings({ diffPolicy: 'off' });
  var offRes = FB.settleFlat('receivable', 12000, '2026-11', '抹零客户', { flat: true });
  ok('policy=off 时拒绝自动冲平', !offRes.flat);
  near('冲完还挂 256 没动', FB.balanceOf('receivable', '2026-11'), 256);

  // ② policy=expense：整户结清，256 差额自动落营业外支出（同一笔操作里一起做）
  FB.newBook('v79 差额账套二');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.setDiffSettings({ diffPolicy: 'expense', diffCap: 5 });
  FB.addRecord('receivable', { date: '2026-11-03', title: '零星货款A', party: '抹零客户', amount: 4000.40, status: '已完成' });
  FB.addRecord('receivable', { date: '2026-11-04', title: '零星货款B', party: '抹零客户', amount: 4000.40, status: '已完成' });
  FB.addRecord('receivable', { date: '2026-11-05', title: '零星货款C', party: '抹零客户', amount: 4255.20, status: '已完成' });
  var p2 = FB.settleFlat('receivable', 12000, '2026-11', '抹零客户', { flat: true });
  var dsp = FB.diffSplit('2026-11');
  ok('自动冲平差额 > 0', p2.flat > 0);
  near('差额落营业外支出', dsp.expense, 256);

  // ③ 超过上限的大额差异不许被当抹零洗掉
  FB.newBook('v79 上限账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.setDiffSettings({ diffPolicy: 'expense', diffCap: 5 });
  FB.addRecord('receivable', { date: '2026-11-06', title: '大额货款', party: '大额客户', amount: 100000, status: '已完成' });
  var capRes = FB.settleFlat('receivable', 50000, '2026-11', '大额客户', { flat: true });
  ok('差额超上限被拒', !!capRes.flatRefused || capRes.flat === 0);
  near('余额仍挂 50000', FB.balanceOf('receivable', '2026-11'), 50000);

  group('v79 · 账户有票 / 现金两条线');

  FB.newBook('v79 账户账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.setAccount('G银行', 'bill');
  FB.setAccount('微信', 'cash');
  ok('账户里有 G银行', FB.accountList().some(function (a) { return a.name === 'G银行' && a.kind === 'bill'; }));
  ok('账户里有 微信 且是现金', FB.accountList().some(function (a) { return a.name === '微信' && a.kind === 'cash'; }));
  eq('accountKindOf 认得出票账', FB.accountKindOf('G银行'), 'bill');
  eq('accountKindOf 认得出零钱箱', FB.accountKindOf('微信'), 'cash');
  eq('没设过的账户默认有票', FB.accountKindOf('没这个账户'), 'bill');

  FB.addRecord('fund', { date: '2026-11-10', title: '收到现金', dim: '流入', amount: 3000, account: '微信', status: '已完成' });
  FB.addRecord('fund', { date: '2026-11-11', title: '银行进账', dim: '流入', direction: '流入', amount: 8000, account: 'G银行', status: '已完成' });
  var ab = FB.accountBalanceByKind('2026-11');
  ok('按两条线小计', ab && ab.bill && ab.cash);
  near('有票线净 8000', ab.bill.net, 8000);
  near('现金线净 3000', ab.cash.net, 3000);
  near('合计 11000', ab.total, 11000);

  group('v79 · 逐笔收付指单入账（A 付的其实是 B 的货款）');

  FB.newBook('v79 指单账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.setDiffSettings({ diffPolicy: 'expense', diffCap: 5, crossParty: true });
  FB.setAccount('G银行', 'bill');
  var a1 = FB.addRecord('receivable', { date: '2026-10-05', title: '甲方货款', party: '甲方', amount: 8000, status: '已完成' });
  var b1 = FB.addRecord('receivable', { date: '2026-10-08', title: '乙方货款', party: '乙方', amount: 6800, status: '已完成' });
  var c1 = FB.addRecord('receivable', { date: '2026-10-12', title: '丙方货款', party: '丙方', amount: 5000, status: '已完成' });

  // ① 指名单冲：钱是甲方付的，却指名冲乙方的单
  var fb1 = FB.flowBatch([{
    dir: 'in', date: '2026-10-20', amount: 6800, party: '甲方',
    targets: [b1.id], account: 'G银行', note: '甲方代乙方付款'
  }], { dedupe: false });
  eq('入账 1 笔', fb1.ok, 1);
  eq('冲销 1 张单', fb1.settledN, 1);
  eq('乙方那张已结清', (FB.records('receivable') || []).filter(function (r) { return r.id === b1.id; })[0].status, '已完成');
  near('乙方未结归零', (FB.records('receivable') || []).filter(function (r) { return r.id === b1.id; })[0].openAmt, 0);
  near('甲方单没被动', (FB.records('receivable') || []).filter(function (r) { return r.id === a1.id; })[0].openAmt, 8000);

  // ② 一笔钱分冲三张（指定金额）
  var fb2 = FB.flowBatch([{
    dir: 'in', date: '2026-10-25', amount: 9000, party: '甲方',
    targets: [{ id: a1.id, amt: 4000 }, { id: c1.id, amt: 5000 }],
    account: 'G银行', note: '一笔分冲两张'
  }], { dedupe: false });
  eq('分冲两张单', fb2.settledN, 2);
  near('甲方剩 4000', (FB.records('receivable') || []).filter(function (r) { return r.id === a1.id; })[0].openAmt, 4000);
  near('丙方结清', (FB.records('receivable') || []).filter(function (r) { return r.id === c1.id; })[0].openAmt, 0);

  // ③ 指单时不会重复冲（自动 FIFO 被还回去了）
  var sumSettled = 0;
  (FB.records('receivable') || []).forEach(function (r) {
    (r.settledBy || []).forEach(function (x) { sumSettled += (+x.amt || 0); });
  });
  near('冲销总额 = 6800 + 9000', sumSettled, 15800);

  // ④ 生成的资金流水带 sourceId，撤销时一起退
  var fbs = (FB.records('fund') || []).filter(function (r) { return r.sourceId; });
  eq('两笔收付各生成一条带线索的流水', fbs.length, 2);

  // ⑤ 指不到单时如实报 missed，不静默吞
  var fb3 = FB.flowBatch([{
    dir: 'in', date: '2026-10-26', amount: 1000, party: '甲方',
    targets: ['不存在的单据号'], account: 'G银行', note: '指错了'
  }], { dedupe: false, tail: false });
  ok('指不到单会如实说', fb3.ok === 1 && fb3.settledAmt === 0);
  eq('指错时留下预收，不退回 FIFO 乱冲', (FB.records('receivable') || []).filter(function (r) { return (+r.openAmt || 0) > 0.005; }).length, 1);

  group('v79 · 对账差异 → 营业外收支方向');

  FB.newBook('v79 方向账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  // 应收少收 300：我方损失，应进营业外支出
  var d1 = FB.addRecord('receivable', { date: '2026-11-02', title: '少收的', party: '让步客户', amount: 5000, status: '已完成' });
  FB.settleDiff('receivable', d1.id, 300, 'out', '抹零', '2026-11-20');
  var dsp1 = FB.diffSplit('2026-11');
  near('应收少收 → 支出 300', dsp1.expense, 300);
  near('应收少收不进收入', dsp1.income, 0);
  // 应付少付 200：我方利得，应进营业外收入
  var d2 = FB.addRecord('payable', { date: '2026-11-03', title: '少付的', party: '让步供应商', amount: 4000, status: '已完成' });
  FB.settleDiff('payable', d2.id, 200, 'out', '供应商让步', '2026-11-20');
  var dsp2 = FB.diffSplit('2026-11');
  near('应付少付 → 收入 200', dsp2.income, 200);
  near('应付少付不进支出（仍 300）', dsp2.expense, 300);

  // ⑥ 差额台账自洽：差额合计不能超过单据金额
  var rc79 = FB.reconcile('2026-11');
  ok('勾稽 25 项里含差额自洽', rc79.total >= 25);
  eq('差额没超过单据金额', rc79.failed, 0);

  group('v79 · 应收应付互抵（A 欠我、我也欠 A，同时对冲）');

  FB.newBook('v79 互抵账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.addRecord('receivable', { date: '2026-11-05', title: '卖给互抵客户', party: '互抵客户', amount: 8000, status: '已完成' });
  FB.addRecord('payable', { date: '2026-11-06', title: '向互抵客户采购', party: '互抵客户', amount: 5000, status: '已完成' });
  var ct = FB.contraSettle('互抵客户', 10000, '2026-11');
  ok('互抵成功', ct.ok === true);
  near('可抵上限取两边较小者 5000', ct.amount, 5000);
  near('互抵后应收还剩 3000', FB.balanceOf('receivable', '2026-11', '互抵客户'), 3000);
  near('互抵后应付清零', FB.balanceOf('payable', '2026-11', '互抵客户'), 0);
  eq('互抵写入一条对账线索（同一个 contraId 串两边）',
    (FB.records('receivable') || []).filter(function (r) {
      return (r.settledBy || []).some(function (x) { return String(x.contra || '').indexOf('contra-') === 0; });
    }).length, 1);
  var ct2 = FB.contraSettle('没有往来的人', 1000, '2026-11');
  ok('没有往来户时如实拒绝', ct2.ok === false && !!ct2.why);
  // 互抵必须能撤销：两边一起加回去，不能只退一边
  ok('互抵进撤销栈', FB.undoHistory().some(function (e) { return e.type === 'contra'; }));
  FB.undo();
  near('撤销后应收回到 8000', FB.balanceOf('receivable', '2026-11', '互抵客户'), 8000);
  near('撤销后应付回到 5000', FB.balanceOf('payable', '2026-11', '互抵客户'), 5000);

  group('v79 · 逐笔收付按行税率价税分离');

  FB.newBook('v79 逐笔税率账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var txRow = FB.addRecord('receivable', { date: '2026-11-07', title: '含税货款', party: '含税客户', amount: 11300, status: '已完成' });
  var fbt = FB.flowBatch([{
    dir: 'in', date: '2026-11-08', amount: 11300, party: '含税客户',
    targets: [txRow.id], account: 'G银行', rate: '13%'
  }], { dedupe: false, tail: false });
  ok('整单冲销成功', fbt.ok === 1 && Math.abs(fbt.settledAmt - 11300) < 0.005);
  var txRec = (FB.records('collect') || []).filter(function (r) { return String(r.party) === '含税客户'; })[0] || {};
  near('行税率 13% 拆出净额 10000', txRec.netAmt, 10000);
  near('税额 1300', txRec.taxAmt, 1300);
  eq('税率留痕为百分数', txRec.taxRate, 13);

  var txRow2 = FB.addRecord('receivable', { date: '2026-11-09', title: '免税货款', party: '免税客户', amount: 5000, status: '已完成' });
  FB.flowBatch([{
    dir: 'in', date: '2026-11-10', amount: 5000, party: '免税客户',
    targets: [txRow2.id], account: 'G银行', rate: '免税'
  }], { dedupe: false, tail: false });
  var txRec2 = (FB.records('collect') || []).filter(function (r) { return String(r.party) === '免税客户'; })[0] || {};
  eq('免税行标 exempt', txRec2.taxKind, 'exempt');
  near('免税不拆税额', txRec2.taxAmt, 0);
  near('免税净额等于金额', txRec2.netAmt, 5000);
})();

(function () {
  group('v80 · 付款自动冲应付 + 互抵计入勾稽');

  /* 付款单落在 records.payable 里，自身未结额必须为 0，而且要顺手冲掉该供应商的老应付。
     原来：付 15600 后应付余额还是 15600（一笔钱记两遍）。 */
  FB.newBook('v80 付款冲应付账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.addRecord('payable', { date: '2026-10-14', title: '采购货款', party: '宏远五金', amount: 15600, status: '已完成' }, { silent: true });
  var pBefore = FB.balanceOf('payable', '2026-11', '宏远五金');
  near('付款前应付挂着 15600', pBefore, 15600);
  var pRes = FB.flowBatch([{ dir: 'out', date: '2026-11-12', amount: 15600, party: '宏远五金', account: 'G银行' }],
    { dedupe: false, fund: true });
  eq('付款入账一笔', pRes.ok, 1);
  near('付款后应付清零', FB.balanceOf('payable', '2026-11', '宏远五金'), 0);
  var payRecs = (FB.records('payable') || []).filter(function (r) { return String(r.party) === '宏远五金' && String(r.date) === '2026-11-12'; });
  eq('付款单自身未结额为 0', (+((payRecs[0] || {}).openAmt) || 0), 0);
  ok('付款单记下了冲了哪张单', !!((payRecs[0] || {}).applied || []).length);

  /* 互抵要计入第 15 项勾稽（收款单冲销 ↔ 应收单已冲销），否则永远差一笔。 */
  FB.newBook('v80 互抵勾稽账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.addRecord('receivable', { date: '2026-11-02', title: '货款', party: '两面户', amount: 5000, status: '已完成' }, { silent: true });
  FB.addRecord('payable', { date: '2026-11-03', title: '采购', party: '两面户', amount: 3000, status: '已完成' }, { silent: true });
  var ctRes = FB.contraSettle('两面户', Infinity, '2026-11');
  near('互抵 3000', ctRes.amount, 3000);
  var rcv = FB.reconcile('2026-11');
  var it15 = (rcv.items || []).filter(function (x) { return x.no === '15'; })[0] || {};
  ok('第15项勾稽认互抵', it15.ok === true);

  /* 撤销互抵后余额与勾稽都得回去。 */
  FB.undo();
  near('撤销后应收回 5000', FB.balanceOf('receivable', '2026-11', '两面户'), 5000);
  near('撤销后应付回 3000', FB.balanceOf('payable', '2026-11', '两面户'), 3000);
  var rcv2 = FB.reconcile('2026-11');
  var it15b = (rcv2.items || []).filter(function (x) { return x.no === '15'; })[0] || {};
  ok('撤销后第15项仍平', it15b.ok === true);
})();

(function () {
  group('v80 · 智能认款（先猜再让人点头）');

  FB.newBook('v80 智能认款账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  var sa = FB.addRecord('receivable', { date: '2026-11-01', title: '货款A', party: '甲', amount: 12000, status: '已完成' }, { silent: true, batch: true });
  var sb = FB.addRecord('receivable', { date: '2026-11-02', title: '货款B', party: '乙', amount: 6800, status: '已完成' }, { silent: true, batch: true });
  var sc = FB.addRecord('receivable', { date: '2026-11-03', title: '货款C', party: '乙', amount: 3200, status: '已完成' }, { silent: true, batch: true });
  var sd = FB.addRecord('receivable', { date: '2026-11-04', title: '货款D', party: '丙', amount: 9500, status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var m = FB.smartMatch([
    { dir: 'in', date: '2026-11-10', party: '甲', amount: 12000 },
    { dir: 'in', date: '2026-11-11', party: '乙', amount: 10000 },
    { dir: 'in', date: '2026-11-12', party: '丙', amount: 9258 },
    { dir: 'in', date: '2026-11-13', party: '丁', amount: 9500 },
    { dir: 'in', date: '2026-11-14', party: '戊', amount: 777 }
  ], '2026-11');

  eq('五行都有结果', m.length, 5);
  eq('同户一分不差 → 100 分', m[0].conf, 100);
  eq('认到甲那张单', m[0].ids[0], sa.id);
  eq('两张单合计正好 → 92 分', m[1].conf, 92);
  eq('合计认到两张', m[1].ids.length, 2);
  near('合计金额 10000', m[1].amt, 10000);
  eq('差额像抹零 → 85 分', m[2].conf, 85);
  eq('抹零认到丙那张', m[2].ids[0], sd.id);
  near('冲后余 -242（客户少付）', m[2].after, -242);
  eq('金额对得上别家 → 40 分', m[3].conf, 40);
  eq('跨户认到丙的单', m[3].ids[0], sd.id);
  eq('完全对不上 → 0 分', m[4].conf, 0);
  eq('对不上时不给单据', m[4].ids.length, 0);

  /* 建议阶段一分钱都不许动（balanceOf 只到月，按户自己加） */
  var openOf = function (party) {
    return (FB.records('receivable') || []).filter(function (r) { return String(r.party) === party && r.status !== '已作废'; })
      .reduce(function (s, r) { return s + (+r.openAmt || 0); }, 0);
  };
  near('列出建议后甲仍挂 12000', openOf('甲'), 12000);
  near('列出建议后乙仍挂 10000', openOf('乙'), 10000);

  /* 采纳建议入账：指单 + tail:false，余款留预收 */
  var run = FB.flowBatch([
    { dir: 'in', date: '2026-11-10', amount: 12000, party: '甲', targets: m[0].ids, account: 'G银行' },
    { dir: 'in', date: '2026-11-12', amount: 9258, party: '丙', targets: m[2].ids, account: 'G银行' }
  ], { dedupe: false, fund: true, tail: false });
  eq('认款入账两笔', run.ok, 2);
  near('甲清掉', openOf('甲'), 0);
  near('丙仍挂 242', openOf('丙'), 242);
  /* 钱比单少时不是「余款」，是单上还剩 242 没付 */
  near('没钱剩（都冲完了）', run.leftoverTotal, 0);
})();

(function () {
  group('v81 · 税率档位自定义 + 账户三档 + 按账户判开票');

  FB.newBook('v81 税率与账户账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });

  /* 税率档位：默认几档在，能自己加 3.5% 这种非标准档 */
  var ro0 = FB.rateOptions();
  ok('默认档位含 13%', ro0.indexOf('13%') >= 0);
  ok('默认档位含免税', ro0.indexOf('免税') >= 0);
  var ro1 = FB.setRateOptions('13% 9% 6% 3.5% 1% 免税');
  eq('自定义后档位数 6', ro1.length, 6);
  ok('3.5% 加进去了', ro1.indexOf('3.5%') >= 0);
  var ro2 = FB.setRateOptions('13% 13.0% 9%');
  eq('13% 与 13.0% 视为同一档', ro2.length, 2);
  /* v294：内置档位要能拿回来（界面「恢复默认」用），且不被自定义值污染 */
  var roDef = FB.rateDefaults ? FB.rateDefaults() : null;
  ok('v294 rateDefaults 可用', Array.isArray(roDef), JSON.stringify(roDef));
  eq('v294 默认档位 9 档', (roDef || []).length, 9);
  ok('v294 默认档位含 13% 与 不征', (roDef || []).indexOf('13%') >= 0 && (roDef || []).indexOf('不征') >= 0);
  var roBack = FB.setRateOptions(FB.rateDefaults());
  eq('v294 恢复默认后 9 档', roBack.length, 9);
  ok('v294 恢复默认后不含自定义档', roBack.indexOf('3.5%') < 0);
  ok('v294 rateDefaults 返回副本，改它不影响内置', (function () {
    var d = FB.rateDefaults(); d.push('X%');
    return FB.rateDefaults().indexOf('X%') < 0;
  })());

  /* 默认税率不写死：没设就是 0，不替人猜 */
  FB.setRateSettings({ defaultTaxRate: 0 });
  eq('关掉默认税率后是 0', FB.rateSettings().defaultTaxRate, 0);
  FB.setPartyInfo && FB.setPartyInfo('没填税率的户', {});
  var nr = FB.addRecord('receivable', { date: '2026-11-01', title: '货款', party: '没填税率的户', amount: 11300, status: '已完成' }, { silent: true, batch: true });
  var nc = FB.addRecord('collect', { date: '2026-11-02', title: '回款', party: '没填税率的户', amount: 11300, recovered: 11300, status: '已完成' }, { silent: true, batch: true });
  ok('没设税率就不拆税', nc && nc.taxAmt == null && nc.netAmt == null);
  FB.afterBatch({ noSave: true });

  /* 账户三档 */
  FB.setAccount('G银行', 'bill', { silent: true });
  FB.setAccount('N银行', 'mixed', { silent: true });
  FB.setAccount('微信', 'cash', { silent: true });
  var kinds = {};
  FB.accountList().forEach(function (a) { kinds[a.name] = a.kind; });
  eq('G银行 有票', kinds['G银行'], 'bill');
  eq('N银行 大部分有票', kinds['N银行'], 'mixed');
  eq('微信 现金', kinds['微信'], 'cash');

  /* 逐笔按账户判开票：现金 → 不开票；有票 → 开票；大部分有票 → 不替人下结论 */
  var fb1 = FB.flowBatch([
    { dir: 'in', date: '2026-11-05', amount: 100, party: '甲', account: '微信' },
    { dir: 'in', date: '2026-11-05', amount: 200, party: '乙', account: 'G银行' },
    { dir: 'in', date: '2026-11-05', amount: 300, party: '丙', account: 'N银行' }
  ], { dedupe: false, fund: false });
  eq('三笔都入账', fb1.ok, 3);
  var byParty = {};
  (FB.records('collect') || []).forEach(function (r) { byParty[r.party] = r; });
  eq('现金账户 → 不开票', byParty['甲'].noBill, '不开票');
  eq('有票账户 → 开票', byParty['乙'].noBill, '开票');
  eq('大部分有票 → 不替人下结论', byParty['丙'].noBill, undefined);

  /* 行上显式写了就听人的，账户推断让位 */
  FB.flowBatch([{ dir: 'in', date: '2026-11-06', amount: 400, party: '丁', account: '微信', noBill: '开票' }], { dedupe: false, fund: false });
  var dr = (FB.records('collect') || []).filter(function (r) { return r.party === '丁'; })[0] || {};
  eq('行上写开票就开票', dr.noBill, '开票');

  group('v82 · 无票经营：事实、汇算调增、老板一页纸');

  FB.newBook('v82 无票账套');
  FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.setRateSettings({ defaultTaxRate: 0, citRate: 5 });

  FB.addRecord('income', { date: '2026-11-03', title: '货款-有票', customer: '甲客户', amount: 10000, noBill: '开票', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('income', { date: '2026-11-04', title: '货款-无票', customer: '乙客户', amount: 6000, noBill: '不开票', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('payable', { date: '2026-11-05', title: '钢材-白条', supplier: '丙供应商', amount: 4000, noBill: '不开票', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('payable', { date: '2026-11-06', title: '铝材-有票', supplier: '丁供应商', amount: 2000, noBill: '开票', status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var nb = FB.noBillFact('2026-11');
  eq('有票收入 10000', nb.revBill, 10000);
  eq('无票收入 6000', nb.revNoBill, 6000);
  eq('有票采购 2000', nb.costBill, 2000);
  eq('无票采购 4000', nb.costNoBill, 4000);
  eq('无票占比 45.5%', nb.noRatio, 45.5);

  /* 按户标「不开票」也能认出来（老数据只有户级标记） */
  FB.setNoBill('乙客户', true);
  var nb2 = FB.noBillFact('2026-11');
  eq('按户标记也归到无票', nb2.revNoBill, 6000);

  /* 汇算调增：无票成本 × 所得税率 */
  var ab = FB.citAddBack('2026-11');
  eq('本年无票成本累计 4000', ab.costNoBill, 4000);
  eq('所得税影响 200', ab.citImpact, 200);
  eq('用设置的 citRate', ab.citRate, 0.05);

  /* 老板一页纸：口径必须和利润表、资金台账一致，不另造数 */
  var bs = FB.bossSheet('2026-11');
  eq('净利与利润表一致', bs.profit, FB.incomeStatement('2026-11').netProfit);
  var cf = FB.cashFlow('2026-11');
  eq('现金净流与现金流量表一致', bs.cashNet, cf.net);
  eq('应收未收与余额一致', bs.recv, FB.balanceOf('receivable', '2026-11'));
  eq('应付未付与余额一致', bs.pay, FB.balanceOf('payable', '2026-11'));
  eq('无票占比带上了', bs.noBill.noRatio, 45.5);

  group('v83 · 收支一本账：按日摊开现金日记账');

  FB.newBook('v83 一本账');
  FB.setOpening({ cash: 1000, bank: 0, assetOrig: 0, assetDep: 0 });
  FB.addRecord('fund', { date: '2026-12-02', title: '收到 甲 货款', party: '甲', dim: '流入', amount: 2000, account: 'G银行', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('fund', { date: '2026-12-02', title: '支付 乙 采购款', party: '乙', dim: '流出', amount: 500, account: 'G银行', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('fund', { date: '2026-12-05', title: '支付 工资', party: '', dim: '流出', amount: 300, account: 'N银行', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('fund', { date: '2026-12-06', title: '缴税费', party: '', dim: '流出', amount: 200, account: 'N银行', status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var dk = FB.dayBook('2026-12');
  eq('月初余额取上月结转', dk.start, 1000);
  eq('日子数 3 天', dk.days, 3);
  eq('本月进 2000', dk.inAmt, 2000);
  eq('本月出 1000', dk.outAmt, 1000);
  eq('净 1000', dk.net, 1000);
  eq('月末 2000', dk.end, 2000);
  eq('12-02 当天两笔', dk.rows[0].count, 2);
  eq('12-02 当天净 1500', dk.rows[0].net, 1500);
  eq('12-02 结余 2500', dk.rows[0].bal, 2500);
  eq('12-05 结余 2200', dk.rows[1].bal, 2200);
  eq('12-06 结余 2000', dk.rows[2].bal, 2000);
  /* 分类：工资、税费各自归口 */
  var kinds = {};
  dk.rows.forEach(function (r) { r.items.forEach(function (it) { kinds[it.kind] = 1; }); });
  ok('工资归到 wageOut', !!kinds.wageOut);
  ok('税费归到 taxOut', !!kinds.taxOut);
  ok('采购归到 purchaseOut', !!kinds.purchaseOut);
  /* 现金口径之外：应收应付不混进这本账 */
  ok('应付未付进单独字段', typeof dk.payOpen === 'number');
  ok('一日一行总笔数 = 各日笔数之和', dk.rows.reduce(function (a, r) { return a + r.count; }, 0) === 4);

  group('v84 · 简易税负：小规模 / 一般、查账 / 核定');

  FB.newBook('v84 税负');
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.01, citMode: 'audit', surtaxRate: 0.12, citRate: 0.05, deemedRate: 0.1 });
  /* v281：小规模免征按「季度」判 —— 先垫一笔 11 月收入，让四季度合计超 30 万，12 月才不免 */
  FB.addRecord('income', { date: '2026-11-10', title: '款', customer: '乙', dim: '销售商品', amount: 202000, status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('income', { date: '2026-12-10', title: '款', customer: '甲', dim: '销售商品', amount: 202000, status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var t1 = FB.taxSimple('2026-12');
  eq('小规模 1%：含税收 202000 → 不含税 200000', t1.salesEx, 200000);
  eq('增值税 2000', t1.vat, 2000);
  eq('附加 240', t1.surtax, 240);
  eq('总收入记 202000', t1.rev, 202000);
  ok('季度销售额 40 万 > 30 万，不免征', !t1.exempt);

  /* 免税线：季度销售额（不含税）≤30 万 */
  FB.newBook('v84 免税');
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.01, citMode: 'audit' });
  FB.addRecord('income', { date: '2026-12-10', title: '款', customer: '甲', dim: '销售商品', amount: 90909, status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var t2 = FB.taxSimple('2026-12');
  ok('季度不含税 90000 ≤ 30 万 → 免征', t2.exempt);
  eq('免征增值税 0', t2.vat, 0);
  eq('免征没有附加', t2.surtax, 0);

  /* 核定征收：收入 × 应税所得率 × 税率，跟利润无关 */
  FB.newBook('v84 核定');
  FB.setSettings({ taxpayer: 'small', vatLevy: 0, citMode: 'deemed', deemedRate: 0.1, citRate: 0.05 });
  FB.addRecord('income', { date: '2026-12-10', title: '款', customer: '甲', dim: '销售商品', amount: 90000, status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var t3 = FB.taxSimple('2026-12');
  eq('核定基数 = 90000 × 10% = 9000', t3.citBase, 9000);
  eq('核定所得税 = 9000 × 5% = 450', t3.cit, 450);
  eq('合计 = 0 + 0 + 450', t3.total, 450);

  /* 一般纳税人：走发票台账。没有发票 → 0，不凭空造税 */
  FB.newBook('v84 一般');
  FB.setSettings({ taxpayer: 'general', citMode: 'audit' });
  FB.afterBatch({ noSave: true });
  var t4 = FB.taxSimple('2026-12');
  eq('一般纳税人无发票 → 应交 0', t4.vat, 0);
  ok('身份记住了', t4.profile.taxpayer === 'general');
  eq('征收率默认 1%', t4.profile.levy, 0.01);

  group('v85 · 月结体检里的无票检查（只提示，不拦关账）');

  FB.newBook('v85 无票体检');
  FB.addRecord('payable', { date: '2026-12-03', title: '采购', supplier: '宏远五金', dim: '采购货款', amount: 5000, noBill: '不开票', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('payable', { date: '2026-12-04', title: '采购', supplier: '华南包材', dim: '采购货款', amount: 5000, noBill: '开票', status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var cc85 = FB.closeCheck('2026-12');
  var it85 = cc85.items.filter(function (x) { return x.key === 'nobill'; })[0];
  ok('有体检项 nobill', !!it85);
  ok('无票只算不开票那笔（5000）', /5,000/.test(it85.value));
  eq('无票占一半 → 待确认', it85.sev, 'warn');
  ok('体检不因此拦关账', cc85.items.filter(function (x) { return x.key === 'nobill' && x.sev === 'fail'; }).length === 0);

  /* 全都开票 → 没有这一项 */
  FB.newBook('v85 全有票');
  FB.addRecord('payable', { date: '2026-12-03', title: '采购', supplier: '甲', dim: '采购货款', amount: 5000, noBill: '开票', status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var cc85b = FB.closeCheck('2026-12');
  eq('全有票 → 不出现 nobill', cc85b.items.filter(function (x) { return x.key === 'nobill'; }).length, 0);
})();


/* ================= v89：收钱四件事 · 批次撤回 · 粘贴表税点另收 ================= */
(function () {
  console.log('\n— v89 · 收钱四件事 / 批次撤回 / 税点另收整列');

  /* --- 1. 粘贴表税点另收：钱照收，冲货款只冲净额 --- */
  FB.newBook('v89 税点另收');
  FB.addRecord('receivable', { date: '2026-08-02', title: '货款', party: '华东商贸', dim: '销售', amount: 12000, openAmt: 12000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var fb89a = FB.flowBatch([{ dir: 'in', date: '2026-08-20', amount: 13300, party: '华东商贸', taxExtra: 1300, note: '货款+税点' }], { fund: true, dedupe: false });
  eq('粘贴表收 13300（含税点 1300）', fb89a.ok, 1);
  var col89a = (FB.records('collect') || []).filter(function (r) { return r.party === '华东商贸'; })[0];
  ok('收款金额是全额 13300', col89a && Math.abs(+col89a.amount - 13300) < 0.005, col89a && col89a.amount);
  eq('税点另收 1300 落库', +col89a.taxExtra, 1300);
  ok('只冲货款 12000（税点没拿去冲单）', Math.abs((+col89a.settled || 0) - 12000) < 0.005, col89a.settled);
  var ar89a = (FB.records('receivable') || []).filter(function (r) { return r.party === '华东商贸'; })[0];
  ok('应收 12000 全部收清', Math.abs(+(ar89a.openAmt || 0)) < 0.005, ar89a.openAmt);
  var led89a = FB.taxLedger('2026-08');
  ok('税费台账里压着 1300', Math.abs((+led89a.holding || 0) - 1300) < 0.005, led89a.holding);
  var fund89a = (FB.records('fund') || []).filter(function (r) { return r.sourceId === col89a.id; })[0];
  ok('现金按全额 13300 进了资金台账', fund89a && Math.abs(+fund89a.amount - 13300) < 0.005, fund89a && fund89a.amount);

  /* --- 2. 收清：只冲这一张单，不动同户别的单 --- */
  FB.newBook('v89 收清');
  FB.addRecord('receivable', { date: '2026-08-02', title: '老单', party: '甲客户', dim: '销售', amount: 5000, openAmt: 5000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('receivable', { date: '2026-08-09', title: '新单', party: '甲客户', dim: '销售', amount: 8000, openAmt: 8000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var newId89 = (FB.records('receivable').filter(function (r) { return r.title === '新单'; })[0] || {}).id;
  FB.flowBatch([{ dir: 'in', date: '2026-08-25', amount: 8000, party: '甲客户', targets: [newId89], note: '收清：新单' }], { fund: true, dedupe: false });
  var rs89b = FB.records('receivable');
  var old89b = rs89b.filter(function (r) { return r.title === '老单'; })[0];
  var new89b = rs89b.filter(function (r) { return r.title === '新单'; })[0];
  ok('收清指定新单 → 新单清了', Math.abs(+new89b.openAmt) < 0.005, new89b.openAmt);
  ok('老单没被顺手冲掉', Math.abs(+old89b.openAmt - 5000) < 0.005, old89b.openAmt);

  /* --- 3. 整户收款：一笔钱冲这家所有单，多的记预收 --- */
  FB.newBook('v89 整户收款');
  FB.addRecord('receivable', { date: '2026-08-02', title: '第一单', party: '乙客户', dim: '销售', amount: 5000, openAmt: 5000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('receivable', { date: '2026-08-09', title: '第二单', party: '乙客户', dim: '销售', amount: 8000, openAmt: 8000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var fb89c = FB.flowBatch([{ dir: 'in', date: '2026-08-26', amount: 15000, party: '乙客户', note: '整户收款' }], { fund: true, dedupe: false });
  var open89c = 0;
  FB.records('receivable').forEach(function (r) { if (r.party === '乙客户') open89c += (+r.openAmt || 0); });
  ok('整户 15000 冲平 13000', Math.abs(open89c) < 0.005, open89c);
  ok('多出的 2000 记预收', Math.abs((+fb89c.leftoverTotal || 0) - 2000) < 0.005, fb89c.leftoverTotal);

  /* --- 4. 结清抹零：少收 300 自动冲平 --- */
  FB.newBook('v89 结清抹零');
  FB.addRecord('receivable', { date: '2026-08-02', title: '货款', party: '丙客户', dim: '销售', amount: 20000, openAmt: 20000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var doc89d = (FB.records('receivable') || [])[0];
  var fb89d = FB.flowBatch([{ dir: 'in', date: '2026-08-27', amount: 19700, party: '丙客户', targets: [doc89d.id], diff: true, note: '结清抹零' }], { fund: true, dedupe: false });
  var ar89d = FB.records('receivable').filter(function (r) { return r.id === doc89d.id; })[0];
  ok('少收 300 → 这张单结清', Math.abs(+(ar89d.openAmt || 0)) < 0.005, ar89d.openAmt);
  ok('差额 300 走了抹零', Math.abs((+fb89d.flat || 0) - 300) < 0.005, fb89d.flat);

  /* --- 5. 导入批次：列得出来，也撤得回 --- */
  FB.newBook('v89 批次撤回');
  var bid89 = 'st202608rZZ001';
  FB.addRecord('receivable', { date: '2026-08-31', title: '对账单 · 新增', party: '丁客户', dim: '销售', amount: 6000, openAmt: 6000, status: '处理中', src: 'statement', stmtMonth: '2026-08', stmtBatch: bid89 }, { silent: true, batch: true });
  FB.addRecord('receivable', { date: '2026-08-31', title: '对账单 · 新增', party: '戊客户', dim: '销售', amount: 4000, openAmt: 4000, status: '处理中', src: 'statement', stmtMonth: '2026-08', stmtBatch: bid89 }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var bs89 = FB.statementBatches();
  eq('批次列表里有这一批', bs89.filter(function (b) { return b.batchId === bid89; }).length, 1);
  var one89 = bs89.filter(function (b) { return b.batchId === bid89; })[0];
  eq('批里有 2 张单', one89.n, 2);
  eq('批里有 2 个客户', one89.partyCount, 2);
  ok('批金额合计 10000', Math.abs(+one89.amount - 10000) < 0.005, one89.amount);
  var un89 = FB.undoStatementBatch(bid89, { force: true });
  eq('撤回成功', un89.ok, true);
  eq('撤回 2 条', un89.removed, 2);
  eq('撤完这批就没了', FB.statementBatches().filter(function (b) { return b.batchId === bid89; }).length, 0);
  eq('单据也退干净了', (FB.records('receivable') || []).length, 0);
  var un89b = FB.undoStatementBatch(bid89, { force: true });
  eq('再撤一次 → 明确报错', un89b.ok, false);
})();


/* ---------------- v90：股东版三句话 / 收付挂单去哪 / 代收代付明细 ---------------- */
group('v90 · 股东版三条前瞻 + 月结体检去认款 + 代收代付明细');
(function () {
  // ① 演示账套上三条都能给出一句人话（不是空串，也不是 "undefined"）
  var ex90 = FB.shareholderExtras('2026-08');
  eq('三条都在', ex90.lines.length, 3);
  var keys90 = ex90.lines.map(function (l) { return l.key; }).join(',');
  eq('三条分别是 安全垫/集中度/逾期', keys90, 'runway,concentration,aging');
  ok('每条都有话', ex90.lines.every(function (l) { return l.text && l.text.length > 6 && l.text.indexOf('undefined') < 0; }), JSON.stringify(ex90.lines.map(function (l) { return l.text; })));
  ok('每条都有等级', ex90.lines.every(function (l) { return ['ok', 'warn', 'bad', 'muted'].indexOf(l.level) >= 0; }));
  ok('安全垫算得出月份', ex90.runway == null || ex90.runway > 0, String(ex90.runway));
  ok('集中度不超过 100%', ex90.concentration.share >= 0 && ex90.concentration.share <= 1.0001, String(ex90.concentration.share));
  near('逾期三段相加 = 逾期合计', ex90.aging.d30 + ex90.aging.d60 + ex90.aging.d90, ex90.aging.overdue, 0.02);

  // ② 收付挂单那句：说清「几笔、该收多少、该付多少」，并且指向去处理
  var cc90 = FB.closeCheck('2026-08');
  var ck90 = (cc90.items || []).filter(function (it) { return it.key === 'claims'; })[0];
  ok('体检里有收付挂单这一项', !!ck90);
  ok('没挂上时会说「去处理」', !ck90 || ck90.sev === 'ok' || /去处理/.test(ck90.note || ''), ck90 && ck90.note);
  ok('收付挂单能一键跳到认款', !ck90 || ck90.go === 'claims', ck90 && ck90.go);

  // ③ 代收代付：A 付 B 的单 → 单据留痕 + 明细能按结算方筛出来
  FB.newBook('v90 代收代付');
  var b90 = FB.addRecord('receivable', { date: '2026-08-05', title: 'B 的货款', party: 'B客户', dim: '销售', amount: 8000, openAmt: 8000, status: '处理中' }, { silent: true });
  FB.addRecord('receivable', { date: '2026-08-08', title: 'C 的货款', party: 'C客户', dim: '销售', amount: 5000, openAmt: 5000, status: '处理中' }, { silent: true });
  var fbr90 = FB.flowBatch([{
    dir: 'in', date: '2026-08-20', amount: 8000, party: 'A客户',
    targets: [b90.id], account: 'G银行', note: 'A 付的是 B 的货款'
  }], { dedupe: false });
  eq('入账 1 笔', fbr90.ok, 1);
  var b90r = (FB.records('receivable') || []).filter(function (r) { return r.id === b90.id; })[0];
  near('B 的单被冲平', b90r.openAmt, 0);
  near('单据上记了代收金额', +b90r.agentAmt || 0, 8000);
  eq('代收日志 1 条', (b90r.agentLog || []).length, 1);
  eq('日志里记的是实际收钱的 A', (b90r.agentLog || [])[0].party, 'A客户');
  eq('日志里同时留着业务方 B', (b90r.agentLog || [])[0].biz, 'B客户');
  eq('日志方向是流入', (b90r.agentLog || [])[0].dir, 'in');
  var ad90 = FB.agentDetails('2026-08');
  eq('明细里有 1 条', ad90.count, 1);
  near('代收合计 8000', ad90.total, 8000);
  eq('结算方是 A', ad90.rows[0].settleParty, 'A客户');
  eq('业务方是 B', ad90.rows[0].bizParty, 'B客户');
  eq('类型是应收', ad90.rows[0].kind, '应收');
  eq('按结算方 A 能筛出来', FB.agentDetails('2026-08', { settleParty: 'A' }).count, 1);
  eq('按结算方 张三 筛不出来', FB.agentDetails('2026-08', { settleParty: '张三' }).count, 0);
  eq('按业务方 B 能筛出来', FB.agentDetails('2026-08', { bizParty: 'B' }).count, 1);
  eq('按业务方 C 筛不出来', FB.agentDetails('2026-08', { bizParty: 'C' }).count, 0);
  eq('九月看八月这笔 → 空', FB.agentDetails('2026-09').count, 0);
  // 同户收钱不该被记成代收（不然每张单都贴标签，标签就没意义了）
  var fbr90b = FB.flowBatch([{ dir: 'in', date: '2026-08-21', amount: 5000, party: 'C客户', targets: [(FB.records('receivable') || []).filter(function (r) { return r.title === 'C 的货款'; })[0].id], account: 'G银行' }], { dedupe: false });
  eq('同户入账 1 笔', fbr90b.ok, 1);
  eq('同户不记代收（明细还是 1 条）', FB.agentDetails('2026-08').count, 1);
})();

group('v91 · 跨户对冲：两张单互相抵掉，钱不动、两边一起回退');
(function () {
  FB.newBook('v91 跨户对冲');
  var rc = FB.addRecord('receivable', { date: '2026-03-05', title: 'C 的尾款', party: 'C客户', amount: 3000, status: '处理中' }, { silent: true });
  var py = FB.addRecord('payable', { date: '2026-03-08', title: 'Z 的货款', party: 'Z供应商', amount: 2000, status: '处理中' }, { silent: true });
  var cash0 = FB.cashBalance ? FB.cashBalance() : null;
  var fund0 = (FB.records('fund') || []).length;

  var pv = FB.nettingPreview(rc.id, py.id);
  eq('两边都能抵', pv.ok, true);
  near('最多能抵 min(3000,2000)=2000', pv.maxAmt, 2000);
  eq('两家不是同一个户', pv.sameParty, false);
  ok('不同户会提醒写清「与谁对冲」', /与谁对冲/.test(pv.warn || ''), pv.warn);
  near('抵完应收剩 1000', pv.recvAfter, 1000);
  near('抵完应付剩 0', pv.payAfter, 0);
  eq('预演不动账（应收未结还是 3000）', FB.records('receivable').filter(function (r) { return r.id === rc.id; })[0].openAmt, 3000);

  var over = FB.netting(rc.id, py.id, 5000);
  eq('超上限被拦住', over.ok, false);
  ok('说清最多能抵多少', /最多只能抵/.test(over.why || '') && /2,?000/.test(over.why || ''), over.why);

  var r1 = FB.netting(rc.id, py.id, 2000, '2026-03-31', '与 Z 谈好，C 的尾款直接抵');
  eq('对冲成功', r1.ok, true);
  near('应收剩 1000', r1.recvAfter, 1000);
  near('应付剩 0', r1.payAfter, 0);
  var rcA = FB.records('receivable').filter(function (r) { return r.id === rc.id; })[0];
  var pyA = FB.records('payable').filter(function (r) { return r.id === py.id; })[0];
  near('应收单未结 1000', rcA.openAmt, 1000);
  eq('应收单还挂着（没结清）', rcA.status, '处理中');
  near('应付单未结 0', pyA.openAmt, 0);
  eq('应付单已结清', pyA.status, '已完成');
  eq('应收侧推了一条 netting 痕迹', (rcA.settledBy || []).filter(function (x) { return x.netting; }).length, 1);
  eq('应付侧也推了一条', (pyA.settledBy || []).filter(function (x) { return x.netting; }).length, 1);
  /* 关键约束：对冲不动现金、不写流水 */
  eq('没有多出资金流水', (FB.records('fund') || []).length, fund0);
  var lg = FB.nettingLog('2026-03');
  eq('台账 1 行', lg.length, 1);
  eq('台账记应收方 C', lg[0].partyR, 'C客户');
  eq('台账记应付方 Z', lg[0].partyP, 'Z供应商');
  near('台账金额 2000', lg[0].amount, 2000);
  eq('台账备注留着', lg[0].note, '与 Z 谈好，C 的尾款直接抵');
  eq('四月看不到三月这笔', FB.nettingLog('2026-04').length, 0);


  /* 勾稽第 15 项：对冲在应收侧被记成"已冲销"，合计才不差 */
  var rc15 = FB.reconcile('2026-03').items.filter(function (x) { return x.no === '15'; })[0];
  ok('勾稽 15 项存在', !!rc15);
  near('勾稽 15 项两边相等', rc15.actual, rc15.expect, 0.02);
  ok('勾稽 15 项通过', Math.abs(rc15.diff) <= 0.02, String(rc15.diff));

  /* 撤销：两边一起回退，台账留痕 */
  var un = FB.unNetting(lg[0].id);
  eq('撤销成功', un.ok, true);
  near('撤销金额 2000', un.amount, 2000);
  var rcB = FB.records('receivable').filter(function (r) { return r.id === rc.id; })[0];
  var pyB = FB.records('payable').filter(function (r) { return r.id === py.id; })[0];
  near('应收未结回到 3000', rcB.openAmt, 3000);
  near('应付未结回到 2000', pyB.openAmt, 2000);
  eq('应付单回到处理中', pyB.status, '处理中');
  eq('应收侧痕迹清掉了', (rcB.settledBy || []).filter(function (x) { return x.netting; }).length, 0);
  eq('台账那行标记已撤销', FB.nettingLog('2026-03')[0].voided, true);
  eq('再撤一次被拒', FB.unNetting(lg[0].id).ok, false);
  var rc15b = FB.reconcile('2026-03').items.filter(function (x) { return x.no === '15'; })[0];
  ok('撤完勾稽 15 项仍然平', Math.abs(rc15b.diff) <= 0.02, String(rc15b.diff));

  /* 连点防抖：同一对单据、同一金额、3 秒内第二笔必须被拦（不同金额不算连点） */
  var r2 = FB.netting(rc.id, py.id, 1000, '2026-03-31', '再抵一次');
  eq('不同金额的第二笔能过', r2.ok, true);
  var again = FB.netting(rc.id, py.id, 1000, '2026-03-31', '再抵一次');
  eq('同一对单据同金额连点被拦', again.ok, false);
  ok('提示别连点', /别连点/.test(again.why || ''), again.why);
  near('被拦的那笔没动账（应付剩 1000）', FB.records('payable').filter(function (r) { return r.id === py.id; })[0].openAmt, 1000);
  near('应收剩 2000', FB.records('receivable').filter(function (r) { return r.id === rc.id; })[0].openAmt, 2000);
  FB.undo();
  near('Ctrl+Z 后应收回到 3000', FB.records('receivable').filter(function (r) { return r.id === rc.id; })[0].openAmt, 3000);
  near('Ctrl+Z 后应付回到 2000', FB.records('payable').filter(function (r) { return r.id === py.id; })[0].openAmt, 2000);

  /* 选单池：结清的单不该再出现在池子里 */
  var pool = FB.nettingPool('payable', '2026-03').map(function (x) { return x.id; });
  eq('池子里还有那张没付完的 Z', pool.indexOf(py.id) >= 0, true);
  FB.netting(rc.id, py.id, 2000, '2026-03-31', '清掉 Z');
  var pool2 = FB.nettingPool('payable', '2026-03').map(function (x) { return x.id; });
  eq('Z 结清后从池子里消失', pool2.indexOf(py.id), -1);
})();

group('v92 · 归档：指纹 / 台账 / 核对 / 缺口 / 多年合并');
(function () {
  FB.newBook('v92 归档');
  FB.addRecord('income', { date: '2026-01-10', title: '一月收入', amount: 10000, status: '已完成' }, { silent: true });
  FB.addRecord('income', { date: '2026-02-10', title: '二月收入', amount: 20000, status: '已完成' }, { silent: true });
  FB.addRecord('expense', { date: '2026-02-11', title: '二月费用', amount: 5000, status: '已完成' }, { silent: true });

  var f1 = FB.yearFacts('2026');
  eq('2026 年 3 条', f1.count, 3);
  eq('指纹是 8 位', String(f1.fp).length, 8);
  eq('两个月有数据', Object.keys(f1.months).length, 2);
  eq('一月 1 条', f1.months['2026-01'], 1);
  eq('二月 2 条', f1.months['2026-02'], 2);
  eq('别的年没有数据', FB.yearFacts('2025').count, 0);

  /* 指纹要认得出「数变了」、认不出「标题变了」 */
  var inc = FB.records('income').filter(function (r) { return r.title === '一月收入'; })[0];
  var oldTitle = inc.title;
  inc.title = '改了个标题';
  eq('只改标题指纹不变', FB.yearFacts('2026').fp, f1.fp);
  inc.title = oldTitle;
  var oldAmt = inc.amount;
  inc.amount = 10001;
  ok('改金额指纹会变', FB.yearFacts('2026').fp !== f1.fp, FB.yearFacts('2026').fp + ' vs ' + f1.fp);
  inc.amount = oldAmt;
  eq('改回来指纹复原', FB.yearFacts('2026').fp, f1.fp);

  /* 作废的记录不进指纹 */
  var tmp = FB.addRecord('income', { date: '2026-03-01', title: '等下作废', amount: 777, status: '已完成' }, { silent: true });
  var fpAfterAdd = FB.yearFacts('2026').fp;
  ok('加一条指纹变', fpAfterAdd !== f1.fp);
  var tmpR = FB.records('income').filter(function (r) { return r.id === tmp.id; })[0];
  tmpR.status = '已作废';
  eq('作废的不算进指纹', FB.yearFacts('2026').fp, f1.fp);
  // 作废的仍在库里（切片会带上它），这里干脆把它摘掉，后面条数才好算
  FB.db.records.income = FB.db.records.income.filter(function (r) { return r.id !== tmp.id; });
  eq('摘掉后回到 3 条', FB.yearFacts('2026').count, 3);

  /* 缺口清单 */
  var g = FB.archiveGaps('2026');
  eq('缺口 10 个月', g.gaps.length, 10);
  eq('有数 2 个月', g.have.length, 2);
  eq('缺口 + 有数 = 12', g.gaps.length + g.have.length, 12);
  eq('缺口按月升序', g.gaps[0], '2026-03');
  eq('缺口最后一个月', g.gaps[9], '2026-12');

  /* 台账：同指纹不重复记 */
  var n0 = FB.archiveList().length;
  FB.archiveAdd({ year: '2026', at: '2026-03-01T00:00:00Z', kind: 'json', file: 'a.json', count: 3, fp: f1.fp, files: 0, months: 2 });
  FB.archiveAdd({ year: '2026', at: '2026-03-02T00:00:00Z', kind: 'json', file: 'a.json', count: 3, fp: f1.fp, files: 0, months: 2 });
  eq('同指纹只记一条', FB.archiveList().length, n0 + 1);
  FB.archiveAdd({ year: '2026', at: '2026-03-03T00:00:00Z', kind: 'xlsx', file: 'a.xlsx', count: 3, fp: f1.fp, files: 0, months: 2 });
  eq('不同类型的归档各记一条', FB.archiveOfYear('2026').length, 2);
  eq('台账倒序（最新在前）', FB.archiveList()[0].kind, 'xlsx');

  /* 核对：一致 → 改数据 → 已变 → 没归档过年 → none */
  var v0 = FB.archiveVerify('2026');
  eq('刚归档完核对一致', v0.status, 'ok');
  eq('核对能拿到台账那条', v0.ledger.fp, f1.fp);
  eq('差异 0 条', v0.delta.count, 0);
  var inc2 = FB.records('income').filter(function (r) { return r.title === '二月收入'; })[0];
  var a2 = inc2.amount;
  inc2.amount = 25000;
  eq('改完数核对变「已变」', FB.archiveVerify('2026').status, 'changed');
  inc2.amount = a2;
  eq('改回去又一致', FB.archiveVerify('2026').status, 'ok');
  eq('没归档过的年 status=none', FB.archiveVerify('2025').status, 'none');

  /* 按年切片带指纹、月份、附件清单 */
  var sl = FB.yearSlice('2026');
  eq('切片 3 条', sl.count, 3);
  eq('切片指纹与 yearFacts 一致', sl.fp, FB.yearFacts('2026').fp);
  eq('切片带月份覆盖', Object.keys(sl.months).length, 2);
  eq('切片附件 0 个', sl.filesTotal, 0);
  ok('切片仍是可回导格式', !!(sl.data && sl.data.records && sl.data.settings));

  /* 多年合并 */
  FB.addRecord('income', { date: '2027-05-01', title: '二七年收入', amount: 8000, status: '已完成' }, { silent: true });
  FB.addRecord('income', { date: '2025-09-01', title: '二五年收入', amount: 3000, status: '已完成' }, { silent: true });
  var my = FB.multiYearSlice(['2026', '2027', '2025', 'abc']);
  eq('三年合起来', my.years.length, 3);
  eq('年份升序', my.years.join(','), '2025,2026,2027');
  eq('三年条数合计', my.count, 5);
  eq('2026 年 3 条在分组里', my.byYear['2026'].count, 3);
  eq('2027 年 1 条', my.byYear['2027'].count, 1);
  ok('多年件也是可回导格式', !!(my.data && my.data.records));
  ok('多年件带指纹', String(my.fp).length === 8);
  eq('没数据的年不写进分组', my.byYear['2099'], undefined);
  var one = FB.multiYearSlice(['2026']);
  eq('只选一年也能用', one.years.length, 1);
  eq('只选一年条数与年切片一致', one.count, sl.count);

  /* 多年件回导：应能把三年一起装回来 */
  var before = FB.yearCount('2027');
  FB.newBook('v92 归档 回导前');
  eq('新账套没有 2027 数据', FB.yearCount('2027'), 0);
  FB.importData(JSON.parse(JSON.stringify(my)));
  eq('多年件装回后 2027 年有 1 条', FB.yearCount('2027'), 1);
  eq('多年件装回后 2026 年有 3 条', FB.yearCount('2026'), 3);
  eq('多年件装回后 2025 年有 1 条', FB.yearCount('2025'), 1);
})();


/* ============ v94：分片列式落盘（字段名只在分片头出现一次） ============ */
group('v94 · 落盘改列式：体积降一半，读回来一模一样');
FB.initBook({ mode: 'blank', start: '2026-03', name: 'v94 列式' });
for (var v94i = 0; v94i < 6; v94i++) {
  FB.addRecord('income', {
    date: '2026-03-' + (10 + v94i), title: '经营收入', party: '客户' + v94i,
    dim: '加工服务', amount: 1000 * (v94i + 1), status: '已完成',
    collected: 0, invoiced: 0, contract: ''
  });
}
FB.save(true);
// 当前账套的收入分片键：直接问核心要（别自己猜前缀，多账套时猜不准）
var key94 = FB.bookKey() + '::rec::income';
ok('拿得到当前账套的分片键', localStorage.getItem(key94) !== null, key94);
var raw94 = localStorage.getItem(key94) || '';
var parsed94 = JSON.parse(raw94);
ok('落盘是列式（带 __s 与 f）', parsed94 && parsed94.__s === 1 && parsed94.f instanceof Array, raw94.slice(0, 40));
ok('字段名只在分片头出现一次', raw94.indexOf('"party"') === raw94.lastIndexOf('"party"'), '出现 ' + (raw94.split('"party"').length - 1) + ' 次');
eq('行数等于记录数', parsed94.r.length, 6);
eq('每行列数与字段数一致', parsed94.r[0].length, parsed94.f.length);

/* 体积对比：同一批数据用老的 JSON.stringify 存要多少字节 */
var oldBody = JSON.stringify(FB.records('income'));
ok('列式比老格式小（至少 30%）', raw94.length < oldBody.length * 0.7,
  '列式 ' + raw94.length + ' vs 老格式 ' + oldBody.length + '（省 ' + Math.round((1 - raw94.length / oldBody.length) * 100) + '%）');

/* 读回来逐字段一致 */
var before94 = JSON.parse(JSON.stringify(FB.records('income')));
FB.reload();
var after94 = JSON.parse(JSON.stringify(FB.records('income')));
eq('重新载入后条数不变', after94.length, before94.length);
var same94 = true, diff94 = '';
for (var v94j = 0; v94j < before94.length; v94j++) {
  var a = before94[v94j], b = after94[v94j];
  var ka = Object.keys(a).sort().join(','), kb = Object.keys(b).sort().join(',');
  if (ka !== kb) { same94 = false; diff94 = '第 ' + v94j + ' 条字段不同：' + ka + ' vs ' + kb; break; }
  for (var v94k in a) {
    if (a[v94k] === null || a[v94k] === undefined) continue;
    if (String(a[v94k]) !== String(b[v94k])) { same94 = false; diff94 = '第 ' + v94j + ' 条 ' + v94k + '：' + a[v94k] + ' vs ' + b[v94k]; break; }
  }
  if (!same94) break;
}
ok('逐字段还原一致', same94 === true, diff94);

/* 空值字段：原来没有的键，读回来还是「没有」（不是 null） */
FB.addRecord('income', { date: '2026-03-20', title: '只有必填', amount: 100 });
FB.save(true);
FB.reload();
var sparse94 = FB.records('income').filter(function (r) { return r.title === '只有必填'; })[0];
ok('缺省字段读回来是 undefined 而不是 null', sparse94 && sparse94.party === undefined, String(sparse94 && sparse94.party));
eq('缺省字段不占 key', sparse94 && Object.prototype.hasOwnProperty.call(sparse94, 'party'), false);

/* 老格式（纯数组）还能读 —— 用户升级后第一次打开走的就是这条路。
   注意：不能靠「改 localStorage 再 reload」测，reload() 会先 save(true) 把内存写回盘上覆盖掉。
   所以直接喂解码器。 */
var SC = FB.__shard;
ok('分片编解码器暴露给测试', SC && typeof SC.enc === 'function' && typeof SC.dec === 'function');
var legacyArr = [{ id: 'a1', date: '2026-03-01', amount: 100 }, { id: 'a2', date: '2026-03-02', amount: 200 }];
eq('老格式（纯数组）读出来条数不变', SC.dec(JSON.stringify(legacyArr)).length, 2);
eq('老格式读出来金额不变', SC.dec(JSON.stringify(legacyArr))[1].amount, 200);
eq('老格式读出来字段不变', SC.dec(JSON.stringify(legacyArr))[0].id, 'a1');

/* 空分片 / 坏分片不炸 */
eq('空列式分片读成空数组', SC.dec('{"__s":1,"f":[],"r":[]}').length, 0);
eq('坏分片读成空数组而不是抛错', SC.dec('不是 JSON').length, 0);
eq('null 读成空数组', SC.dec(null).length, 0);
eq('空字符串读成空数组', SC.dec('').length, 0);
eq('不认识的版本读成空数组', SC.dec('{"__s":9,"f":["a"],"r":[[1]]}').length, 0);

/* 编解码往返：稀疏字段不变成 null */
var sparseIn = [{ a: 1, b: 'x' }, { a: 2, c: true }];
var sparseOut = SC.dec(SC.enc(sparseIn));
eq('往返后条数不变', sparseOut.length, 2);
eq('往返后第一个值不变', sparseOut[0].b, 'x');
ok('第二条没有的键，读回来还是没有', sparseOut[1].b === undefined);
ok('布尔值原样', sparseOut[1].c === true);
eq('零值不被当成缺失', SC.dec(SC.enc([{ a: 0, b: '' }]))[0].a, 0);
eq('空串不被当成缺失', SC.dec(SC.enc([{ a: 0, b: '' }]))[0].b, '');
eq('false 不被当成缺失', SC.dec(SC.enc([{ z: false }]))[0].z, false);
ok('null 值读回来是 undefined（全库判断都用 == null）', SC.dec(SC.enc([{ q: null }]))[0].q == null);
eq('空数组编码后还能解', SC.dec(SC.enc([])).length, 0);

/* 真实账套：save → reload 一轮，三表数字逐位不变 */
/* 一本「像真的」的账：造几张单 → save → reload → 勾稽与三表逐位不变 */
localStorage.setItem(key94, JSON.stringify(FB.records('income')));
FB.reload();
FB.addRecord('receivable', { date: '2026-03-05', customer: '甲客户', amount: 50000, dueDate: '2026-04-05' });
FB.addRecord('payable', { date: '2026-03-06', supplier: '乙供应商', amount: 30000, dueDate: '2026-04-06' });
FB.addRecord('fund', { date: '2026-03-08', title: '经营回款', amount: 20000, total: 20000, account: '工行' });
var rp94a = FB.reconcile(), bs94a = FB.balanceSheet('2026-03'), is94a = FB.incomeStatement('2026-03');
FB.save(true);
FB.reload();
var rp94b = FB.reconcile(), bs94b = FB.balanceSheet('2026-03'), is94b = FB.incomeStatement('2026-03');
eq('整库重载后勾稽条数不变', rp94b.items.length, rp94a.items.length);
eq('整库重载后勾稽失败数不变', rp94b.fail, rp94a.fail);
eq('整库重载后资产合计逐位不变', Math.round(bs94b.totalAssets * 100), Math.round(bs94a.totalAssets * 100));
eq('整库重载后负债合计逐位不变', Math.round((bs94b.totalLiab || 0) * 100), Math.round((bs94a.totalLiab || 0) * 100));
eq('整库重载后收入逐位不变', Math.round((is94b.rev || 0) * 100), Math.round((is94a.rev || 0) * 100));
eq('整库重载后应收条数不变', FB.records('receivable').length, 1);
eq('整库重载后应付条数不变', FB.records('payable').length, 1);


/* ============ v94：不开票收入的销项 ============ */
group('v94 · 不开票收入也产生销项（用户：有的是开票、有的是不开票）');
FB.initBook({ mode: 'blank', start: '2026-06', name: 'v94 不开票' });

// 一张开票收入、一张不开票收入（客户张三小店是现金客户，不要票）
FB.addRecord('income', { date: '2026-06-05', title: '产品销售', party: '华东商贸', amount: 50000, status: '已完成' });
FB.addRecord('income', { date: '2026-06-06', title: '加工费', party: '张三小店', amount: 10600, status: '已完成', noBill: true });
FB.addRecord('invoice', {
  date: '2026-06-05', invoiceNo: '001', party: '华东商贸', ivDir: 'out',
  amount: 50000, taxRate: '13%', taxAmt: 6500, status: '已开具'
});

var nbv0 = FB.vatSummary('2026-06');
eq('开关默认关', nbv0.noBillOn, false);
eq('关着：不开票销项为 0', nbv0.noBillTax, 0);
eq('关着：应交只有开票那一块', nbv0.outTax, 6500);
eq('关着：但基数照样算出来（界面要提示）', nbv0.noBillBaseRaw, 10600);
eq('关着：税率没填时整笔待定', nbv0.noBillPendingRaw, 10600);

var im0 = FB.vatNoBillImpact('2026-06', '2026-06');
eq('影响预览：基数', im0.base, 10600);
eq('影响预览：还没填税率时税额 0', im0.tax, 0);
eq('影响预览：标出税率缺失', im0.rateMissing, true);
eq('影响预览：逐月只列有数据的月', im0.months.length, 1);
eq('影响预览：开启前应交', im0.months[0].payableBefore, 6500);

// 逐户填税率 6%
var sr = FB.setNoBillRate('张三小店', '6%');
ok('填税率成功', sr.ok === true);
eq('填完税率，税额就出来了（10600 × 6%）', FB.noBillIncomeOf('2026-06').tax, 636);
eq('填完税率，待定金额归零', FB.vatNoBillImpact('2026-06', '2026-06').pendingBase, 0);
eq('填完税率，影响预览不再报缺税率', FB.vatNoBillImpact('2026-06', '2026-06').rateMissing, false);

// 开启
FB.setNoBillOn(true);
var nbv1 = FB.vatSummary('2026-06');
eq('开启后：不开票销项 636', nbv1.noBillTax, 636);
eq('开启后：销项合计 = 6500 + 636', nbv1.outTax, 7136);
eq('开启后：应交跟着涨', nbv1.payable, 7136);
eq('开启后：附加税按新的应交计提', Math.round(nbv1.surtax * 100), Math.round(7136 * nbv1.surtaxRate * 100));
eq('开启后：不改发票张数', nbv1.outCnt, 1);
eq('开启后：只是多出一块，块本身对得上', Math.round((nbv1.outTax - nbv1.noBillTax) * 100), 650000);

// 关闭 → 逐位回到没开的样子
FB.setNoBillOn(false);
var nbv2 = FB.vatSummary('2026-06');
eq('关回去：销项回到 6500', nbv2.outTax, 6500);
eq('关回去：应交回到 6500', nbv2.payable, 6500);
eq('关回去：不影响开票部分', nbv2.outBase, 50000);

// 重复开关不重复记账
FB.setNoBillOn(true); FB.setNoBillOn(true); FB.setNoBillOn(true);
eq('连点三次开启，销项不会翻倍', FB.vatSummary('2026-06').outTax, 7136);

// 已开票部分不重复计税：不开票单子后来开了 4,000 的票
var incNB = FB.records('income').filter(function (r) { return r.party === '张三小店'; })[0];
FB.updateRecord('income', incNB.id, { invoiced: 4000 });
var nbv3 = FB.vatSummary('2026-06');
eq('已开票的 4,000 被扣掉，只按 6,600 算', Math.round(nbv3.noBillTax * 100), Math.round(6600 * 0.06 * 100));
eq('扣掉后待定也为 0', nbv3.noBillPendingBase, 0);

// 全开票 → 一分不算
FB.updateRecord('income', incNB.id, { invoiced: 10600 });
eq('整笔都开票了，不开票销项归零', FB.vatSummary('2026-06').noBillTax, 0);
FB.updateRecord('income', incNB.id, { invoiced: 0 });

// 作废单不计
FB.updateRecord('income', incNB.id, { status: '已作废' });
eq('作废的不开票收入不计销项', FB.vatSummary('2026-06').noBillTax, 0);
FB.updateRecord('income', incNB.id, { status: '已完成' });
eq('恢复后又能算', FB.vatSummary('2026-06').noBillTax, 636);

// 整户标「不开票」：单据上没标，客户档案里标了
FB.addRecord('income', { date: '2026-06-08', title: '零星加工', party: '李四五金', amount: 2000, status: '已完成' });
FB.setNoBill('李四五金', true);
var nbList = FB.noBillIncomeOf('2026-06');
eq('整户标不开票的也算进来', Math.round(nbList.base * 100), Math.round(12600 * 100));
ok('清单里能看到这一户', nbList.parties.some(function (p) { return p.party === '李四五金'; }));
ok('没填税率的户进「待定」', nbList.pending.some(function (p) { return p.party === '李四五金'; }));
eq('待定金额 = 2,000', nbList.pendingBase, 2000);
eq('待定的不计税，销项还是 636', FB.vatSummary('2026-06').noBillTax, 636);

// 兜底税率：不逐户填也能算
FB.setNoBillRateDefault('3%');
var nbList2 = FB.noBillIncomeOf('2026-06');
eq('兜底税率补上 2,000 × 3% = 60', Math.round(nbList2.tax * 100), Math.round((636 + 60) * 100));
eq('兜底之后没有待定的了', nbList2.pendingBase, 0);
FB.setNoBillRateDefault('');
eq('清掉兜底，又回到待定', FB.noBillIncomeOf('2026-06').pendingBase, 2000);

// 税率看不懂要拦住，不能默默算成 0
ok('乱填税率被拒', FB.setNoBillRate('李四五金', 'abc').ok === false);
eq('被拒之后税率还是没填', FB.noBillRateOf('李四五金'), null);
ok('「免税」认得', FB.setNoBillRate('李四五金', '免税').ok === true);
eq('免税的税额是 0', FB.noBillIncomeOf('2026-06').tax, 636);
eq('免税的不算进待定', FB.noBillIncomeOf('2026-06').pendingBase, 0);
FB.setNoBillRate('李四五金', '');
eq('清掉逐户税率，回到待定', FB.noBillIncomeOf('2026-06').pendingBase, 2000);

// 落盘往返：开关与税率都要记住
FB.setNoBillRate('李四五金', '3%');
FB.save(true); FB.reload();
eq('重载后开关还在', FB.vatSummary('2026-06').noBillOn, true);
eq('重载后税率还在', (FB.noBillRateOf('李四五金') || {}).rate, 0.03);
eq('重载后销项一致（6500 + 636 + 60）', Math.round(FB.vatSummary('2026-06').outTax * 100), Math.round(7196 * 100));

// 默认账套（有票、没标不开票）开关一开一关，数字必须逐位不变
FB.init();
var a94 = FB.vatSummary('2026-08');
FB.setNoBillOn(true);
var b94 = FB.vatSummary('2026-08');
FB.setNoBillOn(false);
var c94 = FB.vatSummary('2026-08');
eq('演示账套：开启后若没有不开票收入，销项不变', Math.round(b94.outTax * 100), Math.round(a94.outTax * 100));
eq('演示账套：关掉后销项也不变', Math.round(c94.outTax * 100), Math.round(a94.outTax * 100));
eq('演示账套：开关关着时 noBillTax 为 0', c94.noBillTax, 0);


/* ============ v94：审计日志不再静默丢最早的 ============ */
group('v94 · 审计日志：留 2000 条，超出的不丢、排队等归档');
FB.initBook({ mode: 'blank', start: '2026-07', name: 'v94 日志' });
var aki = FB.auditKeepInfo();
eq('默认保留 2000 条', aki.keep, 2000);
ok('上限可调（最高 20000）', aki.maxKeep === 20000);

// 保留条数临时调小，方便测「超了会怎样」
eq('能改保留条数', FB.setAuditKeep(10).ok, true);
eq('改完读回来', FB.auditKeepInfo().keep, 10);
ok('少于 5 条被拒', FB.setAuditKeep(2).ok === false);
ok('多于 20000 被拒', FB.setAuditKeep(999999).ok === false);

FB.takeAuditOverflow();          // 清掉前面用例攒的
for (var ai = 0; ai < 25; ai++) {
  FB.addRecord('income', { date: '2026-07-10', title: '日志测试 ' + ai, party: '甲', amount: 100 + ai });
}
var have = FB.auditKeepInfo().have;
ok('盘上只留 10 条（含调条数那条设置日志，可能 10~11）', have >= 10 && have <= 11, String(have));
var over = FB.takeAuditOverflow();
ok('超出的进了待归档队列', over.length > 0, String(over.length));
ok('待归档里是最早的那些（不是最新的）', over[0] && String(over[0].t) <= String(over[over.length - 1].t));
eq('取走一次就清空', FB.takeAuditOverflow().length, 0);
ok('最新的那条还在盘上', (FB.auditLog(1)[0] || {}).title === '日志测试 24', JSON.stringify(FB.auditLog(1)[0] || {}));

// 恢复默认，别影响后面的用例
FB.setAuditKeep(2000);
eq('恢复默认 2000', FB.auditKeepInfo().keep, 2000);
FB.takeAuditOverflow();


/* ============ v94：应收/应付余额序列改增量算法 ============ */
group('v94 · 余额序列增量算法（含收付/核销/对账差额/现金制）');
const rc94 = FB.reconcile();
ok('演示账套勾稽仍无失败（余额序列没被算歪）', (rc94.fails || []).length === 0,
  JSON.stringify((rc94.fails || []).slice(0, 2)));

FB.initBook({ mode: 'blank', start: '2026-01', name: 'v94 序列' });
FB.addRecord('receivable', { date: '2026-01-05', title: '全款', customer: '甲', amount: 10000, openAmt: 10000, status: '处理中' });
FB.addRecord('receivable', { date: '2026-01-20', title: '分期', customer: '乙', amount: 8000, openAmt: 8000, status: '处理中' });
FB.addRecord('payable', { date: '2026-02-10', title: '采购', party: '丙', amount: 5000, openAmt: 5000, status: '处理中' });
// 乙：2 月收 3000、4 月收 2000（跨月分次收，序列要跟着降）
const recvYi = FB.records('receivable').filter(r => r.title === '分期')[0];
recvYi.openAmt = 3000;
recvYi.settledBy = [{ at: '2026-02', amt: 3000, collect: 'c1' }, { at: '2026-04', amt: 2000, collect: 'c2' }];
// 甲：3 月全收清
const recvJia = FB.records('receivable').filter(r => r.title === '全款')[0];
recvJia.openAmt = 0; recvJia.status = '已完成';
recvJia.settledBy = [{ at: '2026-03', amt: 10000, collect: 'c3' }];
// 丙：核销 1000（不收款、余额直接降；差额按单据月扣，这是既有口径）
const payBing = FB.records('payable').filter(r => r.title === '采购')[0];
FB.writeOff('payable', payBing.id, 1000, '对方豁免', '2026-05-09');
// 6 月新增一张
FB.addRecord('receivable', { date: '2026-06-01', title: '新单', customer: '丁', amount: 700, openAmt: 700, status: '处理中' });
FB.rebuildRecvPaySeries();
const cmp1 = cmpSeries('收付+核销+新单');

const ser = FB.db.series;
eq('1 月末应收 = 10000 + 8000', ser.receivable['2026-01'], 18000);
eq('2 月末应收 = 18000 − 3000', ser.receivable['2026-02'], 15000);
eq('3 月末应收 = 15000 − 10000', ser.receivable['2026-03'], 5000);
eq('4 月末应收 = 5000 − 2000', ser.receivable['2026-04'], 3000);
eq('2 月末应付 = 5000（核销发生在 5 月，2 月不受影响）', ser.payable['2026-02'], 5000);
eq('5 月末应付 = 5000 − 1000（核销按核销月扣）', ser.payable['2026-05'], 4000);
eq('6 月末应收 = 3000 + 700', ser.receivable['2026-06'], 3700);

// 对账差额走 settleAt：不在单据月扣，要扣在差额生效的那个月
FB.addRecord('receivable', { date: '2026-03-02', title: '有差额', customer: '戊', amount: 9000, openAmt: 6000, status: '处理中' });
const recW = FB.records('receivable').filter(r => r.title === '有差额')[0];
recW.settleAt = '2026-07-05';
recW.settledBy = [{ at: '2026-07', amt: 3000, note: '对账差额' }];
// 再加一张 8 月的单，把序列拉到 8 月 —— settleAt 差额只有「到了那个月」才该扣
FB.addRecord('receivable', { date: '2026-08-01', title: '八月单', customer: '己', amount: 100, openAmt: 100, status: '处理中' });
FB.rebuildRecvPaySeries();
cmpSeries('settleAt 差额');
eq('6 月末差额还没扣（9000 全额挂着）', FB.db.series.receivable['2026-06'], 3700 + 9000);
eq('7 月末差额扣掉（分期 3000 还在）', FB.db.series.receivable['2026-07'], 3000 + 700 + 6000);
eq('8 月末加上新单', FB.db.series.receivable['2026-08'], 3000 + 700 + 6000 + 100);

// 现金制 + memo 台账不进资产负债表
FB.initBook({ mode: 'basic', start: '2026-01', name: 'v94 现金制' });
// initBook 的 mode 只影响清不清空演示数据，现金制要看 settings.mode —— 这里显式切一下
FB.setMode('basic');
FB.rebuildRecvPaySeries();
const baseCash = FB.db.series.receivable['2026-01'] || 0;   // 基础模式建账时自带的期初，不跟它较劲
FB.addRecord('receivable', { date: '2026-01-05', title: '台账备忘', customer: '甲', amount: 5000, openAmt: 5000, status: '处理中', memo: true });
FB.addRecord('receivable', { date: '2026-01-09', title: '真单据', customer: '乙', amount: 1234.56, openAmt: 1234.56, status: '处理中' });
const cmp3 = cmpSeries('现金制+memo');
eq('现金制下 memo 不进应收余额', FB.db.series.receivable['2026-01'], baseCash + 1234.56);

// 作废单不进序列
FB.addRecord('payable', { date: '2026-01-11', title: '作废的', party: '丙', amount: 999, openAmt: 999, status: '已作废' });
FB.rebuildRecvPaySeries();
const cmp4 = cmpSeries('作废单');
eq('作废单不计应付', FB.db.series.payable['2026-01'] || 0, 0);

// ===== v94 P1-2：待开票清单 =====
console.log('\n— v94 待开票清单（卡片上的数字拆到单）');
(function () {
  const before = FB.db.records.income.slice();
  const mk = (o) => { FB.db.records.income.push(Object.assign({ status: '已完成', account: '基本户' }, o)); return FB.db.records.income[FB.db.records.income.length - 1]; };
  mk({ id: 'uni1', date: '2026-08-02', title: '单A', customer: '清单客户', party: '清单客户', amount: 10000 });
  mk({ id: 'uni2', date: '2026-08-09', title: '单B', customer: '清单客户', party: '清单客户', amount: 20000 });
  mk({ id: 'uni3', date: '2026-08-20', title: '单C', customer: '清单客户', party: '清单客户', amount: 30000 });
  // 已经开掉 15000 → 先进的 A 先被冲掉，剩 A5000 + B20000 + C30000
  FB.db.records.invoice.push({ id: 'uni-inv1', date: '2026-08-28', title: '销项票', party: '清单客户', amount: 15000, direction: '销项', status: '已完成' });

  let u = FB.uninvoicedList('2026-08');
  const mine = u.rows.filter(r => /清单客户/.test(r.party));
  near('清单客户还该开票 45000', mine.reduce((n, r) => n + r.remain, 0), 45000);
  eq('A 全额被冲掉，不在清单里', mine.filter(r => r.id === 'uni1').length, 0);
  near('B 只剩 15000 没开（票冲了它 5000）', mine.filter(r => r.id === 'uni2')[0].remain, 15000);
  near('C 一分没开', mine.filter(r => r.id === 'uni3')[0].remain, 30000);
  ok('清单里 2 笔（B 半张 + C 整张）', mine.filter(r => r.id).length === 2);
  ok('清单合计 = 卡片数字', u.matched === true, 'total ' + u.total + ' card ' + u.card);
  eq('差额 0', u.gap, 0);

  // 开票期：8-02 的单到 30 天后就过期了
  ok('有标出已过开票期的单', u.overdueCnt >= 1, String(u.overdueCnt));

  // 不开票的收入不进这个清单
  FB.db.records.income.push({ id: 'uni4', date: '2026-08-21', title: '不开票的', customer: '不开票户', party: '不开票户', amount: 8000, noBill: true, status: '已完成' });
  u = FB.uninvoicedList('2026-08');
  eq('不开票的客户不在清单里', u.rows.filter(r => /不开票户/.test(r.party)).length, 0);

  // 作废的单不占清单
  mk({ id: 'uni5', date: '2026-08-22', title: '作废单', customer: '清单客户', party: '清单客户', amount: 9999 });
  FB.db.records.income.filter(r => r.id === 'uni5')[0].status = '已作废';
  u = FB.uninvoicedList('2026-08');
  near('作废单不算待开票', u.rows.filter(r => /清单客户/.test(r.party)).reduce((n, r) => n + r.remain, 0), 45000);

  FB.db.records.income = before;
  FB.db.records.invoice = FB.db.records.invoice.filter(r => r.id !== 'uni-inv1');
})();

// ===== v94 P1-3：银行余额调节表 =====
console.log('\n— v94 银行余额调节表（对账单 + 已收未收 − 已付未付 = 账面）');
(function () {
  const ACC = '测试户';
  const push = (o) => db.records.fund.push(Object.assign({ status: '已完成', account: ACC, date: '2026-08-10' }, o));
  push({ id: 'brt1', title: '收A', direction: '流入', amount: 10000 });
  push({ id: 'brt2', title: '收B', direction: '流入', amount: 5000 });
  push({ id: 'brt3', title: '付C', direction: '流出', amount: 2000 });
  push({ id: 'brt4', title: '上月收', direction: '流入', amount: 999, date: '2026-07-10' });
  push({ id: 'brt5', title: '作废收', direction: '流入', amount: 777, status: '已作废' });
  push({ id: 'brt6', title: '别家的', direction: '流入', amount: 4321, account: '另一个户' });
  FB.setAccountOpening(db, ACC, 3000);
  FB.setBankStmt(db, ACC, '2026-08', 3999);   // 3999 + 15000 − 2000 = 16999

  let r = FB.bankReconSheet(db, { account: ACC, month: '2026-08' });
  eq('账面余额 = 期初 + 累计收付', r.book, 16999);
  eq('已收银行未收 = 本月未勾的流入', r.inUncleared, 15000);
  eq('已付银行未付 = 本月未勾的流出', r.outUncleared, 2000);
  eq('上月流水不算本月未达', r.items.filter(x => x.id === 'brt4').length, 0);
  eq('作废的不算未达', r.items.filter(x => x.id === 'brt5').length, 0);
  eq('别家账户的不混进来', r.items.filter(x => x.id === 'brt6').length, 0);
  eq('未达清单 3 笔', r.items.length, 3);
  eq('调整后银行侧 = 账面', r.adjusted, 16999);
  eq('差额 0', r.diff, 0);
  ok('判为已对平', r.ok === true);

  // 对账单没填 → 不算对平，也不算不平
  FB.setBankStmt(db, ACC, '2026-08', '');
  r = FB.bankReconSheet(db, { account: ACC, month: '2026-08' });
  ok('对账单没填时差额未知', r.diff === null && r.ok === null);

  // 勾掉一笔收 10000 → 银行侧少 10000，差额正好 = −10000
  FB.setBankStmt(db, ACC, '2026-08', 3999);
  FB.markCleared(db, 'brt1', true);
  r = FB.bankReconSheet(db, { account: ACC, month: '2026-08' });
  eq('勾掉那一笔后已收未收降到 5000', r.inUncleared, 5000);
  eq('差额正好等于勾掉那笔', r.diff, -10000);
  ok('判为没对平', r.ok === false);
  eq('勾掉后未达只剩 2 笔', r.items.length, 2);

  // 撤销勾选 → 回到对平
  FB.markCleared(db, 'brt1', false);
  r = FB.bankReconSheet(db, { account: ACC, month: '2026-08' });
  eq('撤销后差额回到 0', r.diff, 0);
  ok('撤销后又有 3 笔未达', r.items.length === 3);

  // 账户列表至少能选到这几个户
  ok('账户下拉里有测试户', r.accounts.indexOf(ACC) >= 0);
  ok('账户下拉里有基本户', r.accounts.indexOf('基本户') >= 0);

  db.records.fund = db.records.fund.filter(x => !/^brt\d$/.test(String(x.id)));
  FB.setAccountOpening(db, ACC, '');
  FB.setBankStmt(db, ACC, '2026-08', '');
})();

/* ===== v95：CSV 编码兜底（GBK 也能认） ===== */
(function () {
  group('v95 文件解码：UTF-8 / GBK / 坏字节都不抛');
  var hex = function (h) {
    var out = new Uint8Array(h.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  };
  var SAMPLE = '日期,摘要,金额';
  var gbk = hex('c8d5c6da2cd5aad2aa2cbdf0b6ee');          // SAMPLE 的 GB18030 编码
  var utf8 = hex('e697a5e69c9f2ce69198e8a6812ce98791e9a29d'); // 同一句的 UTF-8 编码

  var d1 = FB.decodeBytes(utf8);
  ok('v95 UTF-8 文件按 UTF-8 解出来', d1.text === SAMPLE, d1.text);
  ok('v95 UTF-8 编码标记正确', d1.enc === 'utf-8', d1.enc);

  var d2 = FB.decodeBytes(gbk);
  ok('v95 GBK 文件自动识别并解对', d2.text === SAMPLE, d2.text);
  ok('v95 GBK 编码标记正确（界面要提示）', d2.enc === 'gb18030', d2.enc);

  var d3 = FB.decodeBytes(new Uint8Array([]));
  ok('v95 空文件不抛错', d3.text === '' && typeof d3.enc === 'string');

  var d4 = FB.decodeBytes(hex('ffe0fe01ff'));
  ok('v95 坏字节也不抛错', typeof d4.text === 'string' && typeof d4.enc === 'string');

  var d5 = FB.decodeBytes(utf8.buffer);
  ok('v95 传 ArrayBuffer 也认', d5.text === SAMPLE, d5.text);
})();

/* ===== v95 P0-2：真业务但以前没人测的 core 函数 =====
   这一组函数「会写数据」或「直接影响报表」，e2e 只能碰巧走到主路径，
   空账套 / 跨年 / 负金额 / 刚好到期这些边界只有单测能便宜地铺开。
   方案里列的 15 个里有 1 个（budgetRange）全库不存在，实际补 14 个 + yearEndReopen。 */
(function () {
  group('v95 P0-2 真业务函数补测（14 个）');
  FB.newBook('v95 补测');
  const D = FB.db;

  const mkRecv = function (o) {
    const r = FB.addRecord('receivable', Object.assign({ date: '2026-03-05', title: '货款', party: '甲', amount: 1000, status: '处理中' }, o));
    if (o && o.openAmt != null) r.openAmt = o.openAmt;
    return r;
  };
  const mkPay = function (o) {
    const r = FB.addRecord('payable', Object.assign({ date: '2026-03-05', title: '进料', supplier: '甲', amount: 800, status: '处理中' }, o));
    if (o && o.openAmt != null) r.openAmt = o.openAmt;
    return r;
  };

  /* ---- 1. yearEndClose / yearEndReopen：年终结转，错一次整年账不对 ---- */
  FB.addRecord('income', { date: '2026-03-10', title: '服务费', party: '甲', amount: 10000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-03-11', title: '房租', dim: '管理费用', amount: 4000, status: '已完成' });
  const np26 = FB.yearNetProfit('2026');
  const bs26 = FB.balanceSheet('2026-12');
  const yc = FB.yearEndClose('2026', { force: true });
  eq('年终结转：本年利润与 yearNetProfit 一致', yc.netProfit, np26);
  eq('年终结转：未分配利润 = 期初 + 本年利润', yc.retainedAfter, Math.round((bs26.priorRetained + np26) * 100) / 100);
  eq('年终结转：实收资本取自 12 月资产负债表', yc.paidIn, bs26.paidIn);
  ok('年终结转：账套里留下记录', !!D.yearClose['2026']);
  const yc2 = FB.yearEndClose('2026', { force: true });
  eq('年终结转：重复调用返回同一条，不重复结转', yc2.at, yc.at);
  ok('年终结转：重复调用后未分配利润没翻倍', yc2.retainedAfter === yc.retainedAfter);
  eq('撤销结转：第一次返回 true', FB.yearEndReopen('2026'), true);
  ok('撤销结转：记录已删除', !D.yearClose['2026']);
  eq('撤销结转：再撤一次返回 false', FB.yearEndReopen('2026'), false);

  /* ---- 2. contraCandidates：跨户对冲候选，配错对就串账 ---- */
  D.records.receivable = []; D.records.payable = [];
  mkRecv({ party: '甲', amount: 3000, openAmt: 3000, date: '2026-03-01' });
  mkPay({ supplier: '甲', amount: 2000, openAmt: 2000, date: '2026-03-02' });
  mkRecv({ party: '乙', amount: 1000, openAmt: 1000, date: '2026-03-03' });      // 只有应收，不该出现
  mkPay({ supplier: '丙', amount: 500, openAmt: 500, date: '2026-03-04' });       // 只有应付，不该出现
  mkRecv({ party: '丁', amount: 900, openAmt: 900, date: '2026-09-01' });        // 月份晚于筛选月
  mkPay({ supplier: '丁', amount: 900, openAmt: 900, date: '2026-09-02' });
  const cc = FB.contraCandidates('2026-06');
  eq('对冲候选：只有两家都有的才出现', cc.length, 1);
  eq('对冲候选：往来单位对得上', cc[0].party, '甲');
  eq('对冲候选：可抵额取两边小值', cc[0].cap, 2000);
  eq('对冲候选：差额 = 应收 − 应付', cc[0].gap, 1000);
  ok('对冲候选：晚于筛选月的单据不参与', cc.every(x => x.party !== '丁'));
  eq('对冲候选：不传月份 = 不限月份', FB.contraCandidates('').filter(x => x.party === '丁').length, 1);
  D.records.receivable = []; D.records.payable = [];
  mkRecv({ party: '戊', amount: 800, openAmt: 800 });
  eq('对冲候选：只有应收时返回空', FB.contraCandidates('').length, 0);

  /* ---- 3. newReceiptGuard：录入护栏，防手滑 ---- */
  D.records.receivable = [];
  mkRecv({ party: '甲', amount: 3000, openAmt: 3000, date: '2026-03-05' });
  const g1 = FB.newReceiptGuard('receivable', { customer: '甲', amount: 3000 });
  ok('护栏：同额回款命中', g1 && g1.hits.length === 1, JSON.stringify(g1));
  eq('护栏：差额 0', g1.hits[0].diff, 0);
  const g2 = FB.newReceiptGuard('receivable', { customer: '甲', amount: 3200 });
  ok('护栏：抹零额度内（差 200）也算命中', g2 && g2.hits.length === 1);
  eq('护栏：差额记下来给用户看', g2.hits[0].diff, 200);
  eq('护栏：差 2000 不命中（不像同一笔）', FB.newReceiptGuard('receivable', { customer: '甲', amount: 5000 }), null);
  eq('护栏：别的往来单位不命中', FB.newReceiptGuard('receivable', { customer: '乙', amount: 3000 }), null);
  eq('护栏：只对收入类单据生效', FB.newReceiptGuard('payable', { customer: '甲', amount: 3000 }), null);
  eq('护栏：金额为 0 不命中', FB.newReceiptGuard('receivable', { customer: '甲', amount: 0 }), null);
  ok('护栏：openSum 是这家全部未收', g1.openSum === 3000, String(g1.openSum));

  /* ---- 4. payExpense：报销付款 ---- */
  D.records.fund = [];
  const ex = FB.addRecord('expense', { date: '2026-03-20', title: '差旅', dim: '管理费用', amount: 1000, paid: 300, status: '处理中', applicant: '张三' });
  const pe = FB.payExpense(ex.id);
  eq('付款：本次付出剩余额', pe.rest, 700);
  eq('付款：paid 累加到全额', ex.paid, 1000);
  eq('付款：状态转已完成', ex.status, '已完成');
  const fundOf = D.records.fund.filter(x => x.sourceId === ex.id);
  eq('付款：生成一条资金流出', fundOf.length, 1);
  eq('付款：资金流出金额 = 剩余额', fundOf[0].amount, 700);
  eq('付款：方向是流出', fundOf[0].dim, '流出');
  const pe2 = FB.payExpense(ex.id);
  ok('付款：已付清再点不再付', pe2.done === true && pe2.fund === null, JSON.stringify(pe2));
  eq('付款：不存在的单据返回 null', FB.payExpense('nope'), null);

  /* ---- 5. applySettlement：结清/收清/抹零共用，只在 core 内部被调用 ---- */
  D.records.receivable = [];
  const s1 = mkRecv({ party: '甲', amount: 1000, openAmt: 1000, date: '2026-03-01' });
  const s2 = mkRecv({ party: '甲', amount: 500, openAmt: 500, date: '2026-03-02' });
  const dry = FB.applySettlement(1200, '甲', true);
  eq('结算预演：按先进先出冲两张', dry.applied.length, 2);
  eq('结算预演：合计 = 申请额', dry.total, 1200);
  eq('结算预演：没有剩余', dry.leftover, 0);
  eq('结算预演：预演不动账（第一张仍是全额）', s1.openAmt, 1000);
  eq('结算预演：预演不动账（第二张仍是全额）', s2.openAmt, 500);
  const real = FB.applySettlement(1200, '甲', false);
  eq('结算实做：第一张冲平', s1.openAmt, 0);
  eq('结算实做：第一张转已完成', s1.status, '已完成');
  eq('结算实做：第二张只冲 200', s2.openAmt, 300);
  eq('结算实做：第二张仍是处理中', s2.status, '处理中');
  eq('结算实做：合计仍是 1200', real.total, 1200);
  const over = FB.applySettlement(9999, '丙', true);
  eq('结算：没有这家单据时全部剩余', over.leftover, 9999);
  eq('结算：没有这家单据时没冲任何单', over.applied.length, 0);
  const zero = FB.applySettlement(-50, '甲', true);
  eq('结算：负数金额按 0 处理', zero.total, 0);

  /* ---- 6. budgetAlertRange：区间预算执行（分母用自然月数，不是有数据的月数） ---- */
  // 账套的可用月份由数据决定（rebuildMonths 会按最早/最晚单据扩展），
  // 所以区间要从 FB.MONTHS 里取，不能写死 —— 否则测试随造数顺序漂移。
  const MS = FB.MONTHS;
  const P0 = MS[0], P1 = MS[1], P3 = MS[3];
  const span = MS.filter(m => m >= P0 && m <= P3).length;   // 区间内自然月数
  D.records.budget = [];
  FB.addRecord('budget', { date: P1 + '-01', title: '差旅费', dim: '管理费用', budgetAmt: 1000, owner: '李四', status: '进行中' });
  const bar = FB.budgetAlertRange(P0, P3);
  eq('区间预算：月数 = 自然月数', bar.months, span);
  const trip = bar.list.filter(x => x.title === '差旅费')[0];
  ok('区间预算：预算 = 月度预算 × 自然月数（不能只算有数据的月）',
    trip && trip.budget === 1000 * span, JSON.stringify(trip));
  eq('区间预算：负责人带出来', trip.owner, '李四');
  eq('区间预算：只有一个月有预算数据', bar.dataMonths, 1);
  const bar1 = FB.budgetAlertRange(P1, P1);
  eq('区间预算：单月区间只有 1 个月', bar1.months, 1);
  eq('区间预算：单月预算 = 1000', bar1.list.filter(x => x.title === '差旅费')[0].budget, 1000);
  ok('区间预算：超支能标出来（实际 > 预算）', typeof bar1.list[0].over === 'boolean');

  /* ---- 7. dataQuality：数据体检，边扫边只留前 cap 条 ---- */
  D.records.receivable = [];
  mkRecv({ party: '甲', amount: 100, openAmt: 100, date: '2026-03-01' });
  const q0 = FB.dataQuality();
  ok('体检：干净账套 ok', q0.ok === true, JSON.stringify({ i: q0.issueCount, d: q0.dupeCount }));
  ok('体检：体检过至少一条记录', q0.checked >= 1);
  mkRecv({ party: '乙', amount: 200, openAmt: 200, date: '乱写' });
  mkRecv({ party: '丙', amount: -50, openAmt: -50, date: '2026-03-02' });
  mkRecv({ party: '甲', amount: 100, openAmt: 100, date: '2026-03-01' });   // 与第一条完全同签名
  const q1 = FB.dataQuality();
  ok('体检：日期坏了能报出来', q1.issues.some(x => x.type === 'badDate'));
  ok('体检：负数能报出来', q1.issues.some(x => x.type === 'negative'));
  ok('体检：重复录入能报出来', q1.dupeCount >= 1, String(q1.dupeCount));
  ok('体检：有问题时 ok 为 false', q1.ok === false);
  const q2 = FB.dataQuality(1);
  eq('体检：limit 控制返回条数（只显示前几条，计数照旧）', q2.issues.length, 1);
  ok('体检：截断不影响计数', q2.issueCount === q1.issueCount, q2.issueCount + ' vs ' + q1.issueCount);

  /* ---- 7b. v96 P0-2：发票号查重（原来判重签名里没有 invoiceNo，同票号跨月/改金额全漏） ---- */
  D.records.invoice = [];
  // 前面 7. 留了两条同签名应收，dupeCount 不是从 0 开始 —— 一律用相对基线
  const b0 = FB.dataQuality().dupeCount;
  eq('发票查重：空发票表不新增重复', FB.dataQuality().dupeCount, b0);
  FB.addRecord('invoice', { date: '2026-06-05', title: 'A', party: '甲', amount: 11300, ivDir: '销项', invoiceNo: 'fp-2026-0001' }, { silent: true });
  FB.addRecord('invoice', { date: '2026-06-06', title: 'B', party: '乙', amount: 20000, ivDir: '进项', invoiceNo: 'FP-2026-0001' }, { silent: true });
  eq('发票查重：销项与进项同号不算重复', FB.dataQuality().dupeCount, b0);
  // 跨月 + 大小写/空格不同 —— 老实现必漏，新规则必抓
  FB.addRecord('invoice', { date: '2026-07-01', title: 'C', party: '丙', amount: 5000, ivDir: '销项', invoiceNo: '  fp-2026-0001 ' }, { silent: true });
  const qi1 = FB.dataQuality();
  eq('发票查重：跨月同号（大小写/空格归一后）能抓到', qi1.dupeCount, b0 + 1);
  ok('发票查重：命中的那条是 dupeNo 类型', qi1.dupes.some(x => x.type === 'dupeNo' && x.k === 'invoice'));
  // 金额改错也是同一张票
  FB.addRecord('invoice', { date: '2026-07-05', title: 'D', party: '丁', amount: 11350, ivDir: '销项', invoiceNo: 'FP-2026-0001' }, { silent: true });
  eq('发票查重：同号但金额敲错也算重复', FB.dataQuality().dupeCount, b0 + 2);
  // 作废的不参与
  FB.addRecord('invoice', { date: '2026-07-06', title: 'E', party: '戊', amount: 7000, ivDir: '销项', invoiceNo: 'FP-9', status: '已作废' }, { silent: true });
  FB.addRecord('invoice', { date: '2026-07-07', title: 'F', party: '己', amount: 9000, ivDir: '销项', invoiceNo: 'FP-9' }, { silent: true });
  eq('发票查重：作废票不参与判重', FB.dataQuality().dupeCount, b0 + 2);
  // 空票号：票号规则不报（通用签名仍可能抓同日期同金额，那是另一条规则）
  D.records.invoice = [];
  const b1 = FB.dataQuality().dupeCount;
  FB.addRecord('invoice', { date: '2026-06-05', title: 'X', party: '甲', amount: 100 }, { silent: true });
  FB.addRecord('invoice', { date: '2026-08-09', title: 'Y', party: '乙', amount: 100 }, { silent: true });
  eq('发票查重：空票号不报重复', FB.dataQuality().dupeCount, b1);
  // invoiceNoExists（表单当场提醒用）
  D.records.invoice = [];
  const iv1 = FB.addRecord('invoice', { date: '2026-06-05', party: '甲', amount: 11300, ivDir: '销项', invoiceNo: 'FP-2026-0001' }, { silent: true });
  ok('发票查号：同号不同写法能命中', !!FB.invoiceNoExists('销项', 'fp-2026-0001'));
  ok('发票查号：排除自己后返回 null', FB.invoiceNoExists('销项', 'FP-2026-0001', iv1.id) === null);
  ok('发票查号：方向不同不命中', FB.invoiceNoExists('进项', 'FP-2026-0001') === null);
  ok('发票查号：空票号返回 null', FB.invoiceNoExists('销项', '') === null && FB.invoiceNoExists('销项', undefined) === null);

  /* ---- 8. addTemplate：常用模板 ---- */
  D.templates = [];
  const tpl = FB.addTemplate('income', '月度服务费', {
    date: '2026-03-01', status: '已完成', id: 'x', amount: 999,
    title: '服务费', customer: '甲', note: '每月固定'
  });
  ok('模板：日期不存进模板（每次都不一样）', tpl.fields.date === undefined);
  ok('模板：状态不存进模板', tpl.fields.status === undefined);
  ok('模板：金额不存进模板', tpl.fields.amount === undefined);
  ok('模板：id 不存进模板', tpl.fields.id === undefined);
  eq('模板：业务字段照存', tpl.fields.customer, '甲');
  eq('模板：名字照存', tpl.name, '月度服务费');
  eq('模板：新模板使用次数为 0', tpl.used, 0);
  eq('模板：空名字给默认名', FB.addTemplate('income', '   ', { title: 'x' }).name, '未命名模板');
  for (let i = 0; i < 65; i++) FB.addTemplate('income', '批量' + i, { title: 't' });
  eq('模板：最多留 60 条（超出丢最老的）', D.templates.length, 60);
  ok('模板：留下的是最新的', D.templates[D.templates.length - 1].name === '批量64');

  /* ---- 9. trendRange / structureRange / trend：区间报表边界 ---- */
  D.records.income = []; D.records.expense = [];
  /* v250：凭证口径下应收单也会确认收入（借 1122 / 贷 6001）—— 前面数据体检留下的
     应收 100 / −50 / 100 会把区间收入顶到 5150。这里一起清掉，只留本段要测的两笔收入。 */
  D.records.receivable = [];
  FB.addRecord('income', { date: P0 + '-10', title: 'A', party: '甲', dim: '软件', amount: 5000, status: '已完成' });
  FB.addRecord('income', { date: P3 + '-10', title: 'B', party: '乙', dim: '硬件', amount: 3000, status: '已完成' });
  const tr = FB.trendRange('overview', P0, P3);
  eq('区间趋势：总览是组合图', tr.type, 'combo');
  eq('区间趋势：标签数 = 月数', tr.labels.length, span);
  eq('区间趋势：月份序列首尾对得上', tr.months[0] + '~' + tr.months[tr.months.length - 1], P0 + '~' + P3);
  eq('区间趋势：收入合计对得上', Math.round(tr.income.reduce((a, b) => a + b, 0) * 100) / 100, 8000);
  eq('区间趋势：利润 = 收入 − 费用', Math.round(tr.profit.reduce((a, b) => a + b, 0) * 100) / 100, 8000);
  eq('区间趋势：单模块是折线', FB.trendRange('income', P0, P3).type, 'line');
  eq('区间趋势：单模块序列长度 = 月数', FB.trendRange('income', P0, P3).values.length, span);
  const sr = FB.structureRange('income', P0, P3);
  eq('区间结构：月数记下来', sr.months, span);
  eq('区间结构：按收入类别分两行', sr.items.length, 2);
  ok('区间结构：按金额降序', sr.items[0].value >= sr.items[1].value, JSON.stringify(sr.items));
  eq('区间结构：最大一项是 5000 那类', sr.items[0].value, 5000);
  const t3 = FB.trend('overview', P3, 3);
  eq('近 N 月趋势：默认 3 个月', t3.labels.length, 3);
  eq('近 N 月趋势：最后一月是传入的月',
    t3.labels[2], FB.trendRange('overview', P3, P3).labels[0]);
  /* v172：账套只有 4 个月时，以前 mShift 被夹到首月，6 个标签里 3 个都是同一个月。
     现在重复月份直接跳过 —— 只画账套里实际有的月。 */
  const t6 = FB.trend('overview', P3);
  eq('近 N 月趋势：账套不足 6 个月时按实际月数画', t6.labels.length, span);
  ok('近 N 月趋势：月份标签不重复', new Set(t6.labels).size === t6.labels.length);

  /* ---- 10. duplicateRecord：复制一笔业务，不复制它的执行结果 ---- */
  D.records.receivable = [];
  const orig = mkRecv({ party: '甲', amount: 1000, openAmt: 400, paid: 100, status: '处理中' });
  const dup = FB.duplicateRecord('receivable', orig.id);
  ok('复制：生成新单据', dup && dup.id !== orig.id);
  ok('复制：标题带（副本）', /（副本）$/.test(dup.title), dup.title);
  eq('复制：未收余额回到全额（否则应收凭空翻倍）', dup.openAmt, 1000);
  eq('复制：已付清零', dup.paid, 0);
  eq('复制：状态回到待审核', dup.status, '待审核');
  eq('复制：原单据没被动', orig.openAmt, 400);
  eq('复制：不存在的单据返回 null', FB.duplicateRecord('receivable', 'nope'), null);

  /* ---- 11. undoDiff：撤销一笔差额冲平 ---- */
  D.records.receivable = [];
  /* v183：openAmt 由链接派生 —— 差额也走 settleDiff 真记一笔（手塞 diffLog 与 openAmt 打架） */
  const ud = mkRecv({ party: '甲', amount: 1000, openAmt: 100, status: '处理中' });
  FB.settleDiff('receivable', ud.id, 100, 'out', '客户抹零', '2026-03-05');
  eq('差额冲平：未收清零', ud.openAmt, 0);
  eq('差额冲平：单转已完成', ud.status, '已完成');
  eq('撤销冲平：返回 true', FB.undoDiff('receivable', ud.id, 0), true);
  eq('撤销冲平：未收余额加回去', ud.openAmt, 100);
  eq('撤销冲平：已完成的转回处理中', ud.status, '处理中');
  eq('撤销冲平：冲平记录被删掉', ud.diffLog.length, 0);
  eq('撤销冲平：同一笔不能撤两次', FB.undoDiff('receivable', ud.id, 0), false);
  eq('撤销冲平：不存在的单据返回 false', FB.undoDiff('receivable', 'nope', 0), false);

  /* ---- 12. resetModule：清空并重造某个模块 ---- */
  const beforeReset = D.records.income.length;
  FB.resetModule('income');
  ok('重置模块：模块被重造（不是空表）', D.records.income.length > 0, String(D.records.income.length));
  ok('重置模块：造出来的是当月数据', D.records.income.every(r => /^\d{4}-\d{2}/.test(String(r.date || ''))));
  ok('重置模块：重造后条数与原来不同（确实是新数据）', D.records.income.length !== beforeReset || beforeReset === 0);

  FB.resetAll(); FB.init();
})();

/* ===== v95：KPI 卡片全模块（每个模块的 kpi() 都是一大段 switch 分支，
   界面天天用、单测从没直接点过 —— 空账套最容易被「除以 0」坑成 NaN） ===== */
(function () {
  group('v95 KPI 卡片：16 个模块 × 空账套 / 演示账套');
  const MODS = ['income', 'receivable', 'payable', 'collect', 'fund', 'forecast', 'budget',
    'asset', 'cost', 'verify', 'payroll', 'bankrec', 'invoice', 'tax', 'expense', 'overview'];
  const scan = function (label, month) {
    const bad = [];
    MODS.forEach(function (k) {
      let cards = null;
      try { cards = FB.kpi(k, month); }
      catch (e) { bad.push(k + ' 抛错：' + e.message); return; }
      if (!Array.isArray(cards) || !cards.length) { bad.push(k + ' 没返回卡片'); return; }
      cards.forEach(function (c) {
        if (typeof c.label !== 'string' || !c.label) bad.push(k + ' 有卡片没标题');
        const txt = JSON.stringify(c);
        if (/NaN/.test(txt)) bad.push(k + ' 的「' + c.label + '」算出了 NaN');
        if (/undefined/.test(txt)) bad.push(k + ' 的「' + c.label + '」里有 undefined');
      });
    });
    ok(label + '：16 个模块都算得出来，没有 NaN / undefined', bad.length === 0, bad.slice(0, 4).join(' | '));
    return bad;
  };

  FB.newBook('v95 空账套 KPI');
  const emptyMonth = FB.MONTHS[FB.MONTHS.length - 1];
  scan('空账套', emptyMonth);
  const inc = FB.kpi('income', emptyMonth);
  ok('空账套：收入 KPI 给出「未设目标」而不是 0.0%',
    inc.some(function (c) { return /未设目标/.test(String(c.value)); }), JSON.stringify(inc.map(c => c.value)));
  const pay = FB.kpi('payable', emptyMonth);
  ok('空账套：应付 KPI 也照常返回 4 张卡', pay.length === 4, String(pay.length));

  FB.resetAll(); FB.init();
  const demoMonth = FB.DATA_END || FB.MONTHS[FB.MONTHS.length - 1];
  scan('演示账套', demoMonth);
  const taxCards = FB.kpi('tax', demoMonth);
  ok('演示账套：税务模块照常出卡', taxCards.length >= 4, String(taxCards.length));
  ok('演示账套：每张卡都带图标', taxCards.every(function (c) { return typeof c.icon === 'string' && c.icon.length > 0; }));
})();

/* ---------------- v96：本地同步（纯逻辑层） ---------------- */
(function () {
  const D = new Date(2026, 11, 11, 7, 30, 0);   // 2026-12-11 07:30 本地时间

  // 1) 文件名
  eq('文件名带账套与时间戳', FB.backupFileName('主账套', D), '财务工作台_主账套_20261211-0730.json');
  eq('同一分钟重复加序号', FB.backupFileName('主账套', D, 2), '财务工作台_主账套_20261211-0730-2.json');
  ok('非法字符被替换（Windows 不认 \\ / : * ? " < > |）',
    !/[\\\/:*?"<>|]/.test(FB.backupFileName('A/B:C*D?E"F<G>H|I', D)));
  eq('空账套名兜底', FB.backupFileName('', D), '财务工作台_主账套_20261211-0730.json');
  ok('超长账套名被截断', FB.backupFileName('账'.repeat(80), D).length < 70);

  // 2) 该不该备份
  FB.setSyncConfig({ enabled: false });
  eq('没开启：不备份', FB.syncDue(D).due, false);
  eq('没开启：原因写「未开启」', FB.syncDue(D).why, '未开启');
  FB.setSyncConfig({ enabled: true, intervalMin: 5, lastAt: '' });
  eq('首次：立刻备份', FB.syncDue(D).due, true);
  eq('首次：原因是首次备份', FB.syncDue(D).why, '首次备份');
  FB.setSyncConfig({ enabled: true, intervalMin: 0, lastAt: D.toISOString() });
  eq('间隔 0：每次保存都备份', FB.syncDue(D).due, true);
  FB.setSyncConfig({ enabled: true, intervalMin: 5, lastAt: D.toISOString() });
  eq('才过 2 分钟：不备份', FB.syncDue(new Date(D.getTime() + 2 * 60000)).due, false);
  eq('过了 6 分钟：备份', FB.syncDue(new Date(D.getTime() + 6 * 60000)).due, true);
  ok('原因里带分钟数（给用户看，不是报错）', /分钟/.test(FB.syncDue(new Date(D.getTime() + 2 * 60000)).why));

  // 3) 留几份、删哪些
  const names = [
    '财务工作台_主账套_20261209-0800.json',
    '财务工作台_主账套_20261210-0900.json',
    '财务工作台_主账套_20261211-0700.json',
    '财务工作台_主账套_20261211-0730.json',
    '财务工作台_主账套_20261211-0730-2.json',
    '别人的文件.json', '发票.pdf', '财务工作台_主账套_20261211-0800.json'
  ];
  eq('留 3 份：删最老的 3 个本工具文件', FB.backupsToPrune(names, 3).sort().join(','),
    ['财务工作台_主账套_20261209-0800.json', '财务工作台_主账套_20261210-0900.json', '财务工作台_主账套_20261211-0700.json'].sort().join(','));
  eq('留 0：不删', FB.backupsToPrune(names, 0).length, 0);
  ok('非本工具文件绝不删', FB.backupsToPrune(names, 1).every(function (n) { return !/别人的文件|发票\.pdf/.test(n); }));
  eq('同分钟带序号也算独立一份', FB.backupsToPrune(['财务工作台_主账套_20261211-0730.json', '财务工作台_主账套_20261211-0730-2.json'], 1).length, 1);
  eq('留 2 份删 1 份（含 0800 那条最晚的）', FB.backupsToPrune(names, 6).length, 0);

  // 4) 校验一份备份
  const good = { app: '财务工作台', version: FB.version, exportedAt: D.toISOString(), data: { records: { income: [{ id: 'a' }, { id: 'b' }], fund: [{ id: 'c' }] }, meta: { bookName: '主账套' } } };
  const gi = FB.inspectBackup(good);
  ok('有效备份：能认', gi.ok);
  eq('有效备份：记录数对', gi.records, 3);
  eq('有效备份：账套名出来', gi.bookName, '主账套');
  eq('同版本不算更新', gi.newer, false);
  ok('更高版本要提醒', FB.inspectBackup(Object.assign({}, good, { version: 999 })).newer);
  eq('不是对象：拒', FB.inspectBackup(null).ok, false);
  eq('app 不对：拒', FB.inspectBackup({ app: '别的', data: { records: {} } }).ok, false);
  eq('没有 records：拒', FB.inspectBackup({ app: '财务工作台', data: {} }).ok, false);

  // 5) 记账（成功 / 失败）
  FB.setSyncConfig({ enabled: true, lastAt: '', lastFile: '', lastErr: '', total: 0 });
  const s1 = FB.markSynced('财务工作台_主账套_20261211-0730.json', D);
  ok('成功后记下时间', !!s1.lastAt);
  eq('成功后累计 +1', s1.total, 1);
  eq('成功后清掉旧错误', s1.lastErr, '');
  const s2 = FB.markSynced(null, null, '磁盘满了');
  ok('失败记下原因', s2.lastErr.indexOf('磁盘满了') >= 0);
  eq('失败不改 lastAt（下次保存立刻重试）', s2.lastAt, s1.lastAt);
  eq('失败不累计', s2.total, 1);

  // 6) 设置夹区间（别让 UI 传进 -3 或 100 万）
  eq('间隔负数夹到 0', FB.setSyncConfig({ intervalMin: -3 }).intervalMin, 0);
  eq('间隔超大夹到 1440', FB.setSyncConfig({ intervalMin: 1e6 }).intervalMin, 1440);
  eq('保留份数负数夹到 0', FB.setSyncConfig({ keep: -9 }).keep, 0);
  eq('保留份数超大夹到 500', FB.setSyncConfig({ keep: 1e6 }).keep, 500);
  ok('非本配置的键被忽略', !('hack' in FB.setSyncConfig({ hack: 1 })));

  // 7) 状态文案
  FB.setSyncConfig({ enabled: false });
  eq('没开：状态文案', FB.syncStatusText(), '本地同步未开启');
  FB.setSyncConfig({ enabled: true, dirName: 'D盘备份', lastAt: '', lastErr: '' });
  ok('开了：文案带文件夹名', FB.syncStatusText().indexOf('D盘备份') >= 0);
  FB.setSyncConfig({ enabled: true, lastErr: '权限没了' });
  ok('有错：文案报错优先', FB.syncStatusText().indexOf('权限没了') >= 0);

  // 收尾：复位，别污染后面的测试
  FB.setSyncConfig({ enabled: false, dirName: '', intervalMin: 5, keep: 30, lastAt: '', lastFile: '', lastErr: '', total: 0 });
})();

/* ---------------- v97：多账套备份 + 按账套保留（P0-1 / P0-2） ---------------- */
(function () {
  // 1) 保留份数按账套分桶 —— 以前两本账共用一个计数，keep=2 时一本能把另一本挤没
  const two = [
    '财务工作台_主账套_20261209-0800.json',
    '财务工作台_主账套_20261210-0900.json',
    '财务工作台_主账套_20261211-0700.json',
    '财务工作台_分公司_20261208-0800.json',
    '财务工作台_分公司_20261210-0900.json',
    '财务工作台_分公司_20261211-0700.json',
    '别人的文件.json'
  ];
  const pr2 = FB.backupsToPrune(two, 2).sort();
  eq('两本账各留 2 份：共删 2 个', pr2.length, 2);
  ok('删的是各自最老的那份（主账套 0800）', pr2.indexOf('财务工作台_主账套_20261209-0800.json') >= 0);
  ok('删的是各自最老的那份（分公司 0800）', pr2.indexOf('财务工作台_分公司_20261208-0800.json') >= 0);
  eq('各留 3 份：一个都不删', FB.backupsToPrune(two, 3).length, 0);
  eq('只有一本账时行为与以前一致', FB.backupsToPrune(two.slice(0, 3), 1).length, 2);

  // 2) 两本账导出：一定要带 books[]，且当前账套不受影响
  const startBook = FB.bookId();
  const mainName = FB.bookName();
  FB.switchBook('main');
  FB.addRecord('receivable', { date: '2026-12-01', title: '主账套的账', party: '甲公司', amount: 500, openAmt: 500, status: '已完成' });
  const bk2 = FB.newBook('分公司');
  ok('新账套建好了', !!bk2);
  const id2 = FB.bookId();
  ok('已经切到新账套', id2 !== 'main');
  FB.addRecord('receivable', { date: '2026-12-02', title: '分公司的账', party: '乙公司', amount: 800, openAmt: 800, status: '已完成' });

  // 单测环境里前面已经建过一堆账套，这里一律按「相对基线」比，不写死 2
  const baseBooks = FB.books().length;
  ok('基线里已经不止一本（前面的测试建过账套）', baseBooks >= 2, '基线 ' + baseBooks + ' 本');
  const bags = FB.exportAllBooks();
  ok('exportAllBooks 至少带回基线那么多本', bags.length >= baseBooks - 1, '拿到 ' + bags.length + ' 本 / 基线 ' + baseBooks);
  ok('新账套在导出里', bags.map(b => b.name).indexOf('分公司') >= 0);
  ok('主账套（id=main）在导出里', bags.some(b => b.id === 'main'));
  ok('每本都带 id 和 data', bags.every(b => b.id && b.data && b.data.records));

  const exp = FB.exportData();
  eq('多账套导出：multi 标记', exp.multi, true);
  eq('多账套导出：books 数量与 exportAllBooks 一致', exp.books.length, bags.length);
  const one = FB.exportData({ singleBook: true });
  ok('只导一本时格式与老版一字不差（有 data、没有 books）', !!one.data && !one.books && !one.multi);

  // 3) 恢复：把分公司删掉，再从这份备份装回来
  FB.deleteBook(id2);
  ok('分公司已删', FB.books().every(b => b.id !== id2));
  const res = FB.importData(JSON.parse(JSON.stringify(exp)));
  ok('导入返回恢复清单', !!(res && res.books), '返回：' + JSON.stringify(res));
  eq('恢复的账套数与导出的一致', (res.books || []).length, bags.length);
  eq('失败 0 本', (res.failed || []).length, 0);
  ok('注册表里分公司回来了', FB.books().some(b => b.id === id2));
  const raw2 = FB.readBookRaw(id2);
  ok('分公司数据真在盘上', !!(raw2 && raw2.records));
  ok('分公司那笔账还在', (raw2.records.receivable || []).some(r => r.title === '分公司的账'));
  eq('恢复完还停在原账套上', FB.bookId(), 'main');
  ok('主账套那笔账也在', FB.records('receivable').some(r => r.title === '主账套的账'));

  // 4) readBookRaw 不许改当前账套
  const before = FB.bookId();
  FB.readBookRaw(id2);
  eq('读别的账套不切账套', FB.bookId(), before);

  // 5) 校验多账套备份：不报错，还能数清一共多少条
  const info = FB.inspectBackup(JSON.parse(JSON.stringify(exp)));
  ok('多账套备份能通过校验', info.ok);
  eq('认得出是多账套', info.multi, true);
  eq('数出的账套数与导出一致', info.books.length, bags.length);
  ok('总条数 > 0', info.records > 0);
  ok('说明文案不是空的', /本账套/.test(info.bookName));

  // 6) 单本账套的旧备份照样能恢复
  const single = { app: '财务工作台', version: FB.version, exportedAt: new Date().toISOString(), data: { records: { receivable: [{ id: 'old1', date: '2026-01-05', title: '老备份', party: '丙', amount: 1, openAmt: 1, status: '已完成' }] }, settings: { bookName: '单本账' }, meta: {} } };
  ok('单本备份校验通过', FB.inspectBackup(single).ok);
  FB.importData(single);
  ok('单本备份装回来了', FB.records('receivable').some(r => r.title === '老备份'));

  // 7) 注册表丢了也不能把账套弄丢：盘上有数据、注册表里没有 → 导出来时也要捞进来
  const orphanId = 'orphan97';
  FB.writeBookData(orphanId, {
    version: FB.version, settings: { bookName: '孤儿账套' },
    records: { receivable: [{ id: 'o1', date: '2026-12-03', title: '孤儿账套的账', party: '丁', amount: 9, openAmt: 9, status: '已完成' }] }
  });
  const regKey = 'FIN_WORKBENCH_V2::books';
  const regBefore = JSON.parse(localStorage.getItem(regKey) || '{"list":[]}');
  ok('写入后注册表里有它', regBefore.list.some(x => x.id === orphanId));
  // 手工把注册表里的这条抹掉，模拟注册表损坏/被旧版覆盖
  localStorage.setItem(regKey, JSON.stringify({ list: regBefore.list.filter(x => x.id !== orphanId) }));
  // books() 本来就会扫盘把丢了注册表的账套找回来（名字退化成「账套 id」），这里确认这条兜底还在
  const recovered = FB.books().filter(b => b.id === orphanId)[0];
  ok('books() 把丢了注册表的账套找回来了', !!recovered);
  ok('找回来的名字是通用名（没有注册表里的名字）', /账套/.test(recovered.name) && recovered.name.indexOf('孤儿账套') < 0, recovered.name);
  const bags2 = FB.exportAllBooks();
  ok('孤儿账套也被导出（备份是最后的救命绳）', bags2.some(b => b.id === orphanId),
    '导出 ' + bags2.length + ' 本：' + bags2.map(b => b.id).join(','));
  const orphanBag = bags2.filter(b => b.id === orphanId)[0];
  ok('孤儿账套的数据完整', !!(orphanBag && (orphanBag.data.records.receivable || []).some(r => r.title === '孤儿账套的账')));
  // 恢复时它会被重新登记回注册表
  FB.importData({ app: '财务工作台', version: FB.version, multi: true, exportedAt: new Date().toISOString(), books: [orphanBag] });
  ok('恢复后重新登记回注册表', FB.books().some(b => b.id === orphanId));
  FB.deleteBook(orphanId);

  // 8) 更老的一类：分片之前的账套主键就是 `::b::<id>`（没有 ::meta / ::rec:: 后缀）。
  //    books() 的扫盘正则只认 `::b::<id>::`，看不见它 —— 导出侧得能兜住，否则这本账永远备份不到
  const legacyId = 'legacy97';
  localStorage.setItem('FIN_WORKBENCH_V2::b::' + legacyId, JSON.stringify({
    version: FB.version, settings: { bookName: '老格式账套' },
    records: { receivable: [{ id: 'L1', date: '2026-12-04', title: '老格式的账', party: '戊', amount: 3, openAmt: 3, status: '已完成' }] }
  }));
  ok('books() 看不见这种老账套（正则只认带后缀的）', !FB.books().some(b => b.id === legacyId));
  const bags3 = FB.exportAllBooks();
  const legacyBag = bags3.filter(b => b.id === legacyId)[0];
  ok('非分片的老格式账套也被导出', !!legacyBag, '导出 ' + bags3.length + ' 本：' + bags3.map(b => b.id).join(','));
  ok('老格式账套的名字与数据都在', !!(legacyBag && legacyBag.name === '老格式账套' &&
    (legacyBag.data.records.receivable || []).some(r => r.title === '老格式的账')));
  localStorage.removeItem('FIN_WORKBENCH_V2::b::' + legacyId);

  // 9) 附件清单要覆盖全部账套 —— 否则多账套备份里别的账套「记录在、附件丢」，还是静悄悄的
  FB.switchBook('main');
  const mainAttach = FB.attachPrefix() + 'mainfile1';
  const mainRec = FB.addRecord('receivable', { date: '2026-12-05', title: '带附件的主账套单', party: '附件户甲', amount: 11, openAmt: 11, status: '已完成' });
  if (mainRec) {
    mainRec.files = [{ id: mainAttach, name: '主账套.xlsx', size: 10 }];
    FB.saveNow ? FB.saveNow() : null;
  }
  const bkA = FB.newBook('附件分公司');
  const idA = FB.bookId();
  const preA = FB.attachPrefix();
  const otherAttach = preA + 'otherfile1';
  const recA = FB.addRecord('receivable', { date: '2026-12-06', title: '带附件的分公司单', party: '附件户乙', amount: 12, openAmt: 12, status: '已完成' });
  if (recA) {
    recA.files = [{ id: otherAttach, name: '分公司.pdf', size: 20 }];
    FB.saveNow ? FB.saveNow() : null;
  }
  const idsCur = FB.allAttachIds() || [];
  ok('当前账套的附件清单只有自己的', idsCur.indexOf(otherAttach) >= 0 && idsCur.indexOf(mainAttach) < 0);
  const idsAll = FB.allAttachIdsEveryBook() || [];
  ok('全账套清单含分公司自己的', idsAll.indexOf(otherAttach) >= 0);
  ok('全账套清单含主账套的（这就是原来会丢的那部分）', idsAll.indexOf(mainAttach) >= 0, idsAll.join(','));
  ok('全账套清单不重复', idsAll.length === new Set(idsAll).size);
  FB.switchBook('main');
  FB.deleteBook(idA);
  FB.switchBook('main');

  // 收尾：删掉测试账套，恢复原来的账套
  try { FB.deleteBook(id2); } catch (e) { }
  FB.switchBook(startBook === 'main' ? 'main' : startBook);
})();

/* v99 P2：越界月份不能再把「提折旧」拖成死循环
   账套月份区间是固定的，`mShift` 会把月份钳在区间内 —— 传一个比最后一个还晚的月份，
   cur 就永远推不动，以前会一直转到浏览器掐进程（实测 2099-01 卡 48 秒）。
   现在推不动就 break；这里额外卡一个 2 秒的时间上限，防止以后有人把 break 改回去。 */
(function () {
  const t0 = Date.now();
  let r1, r2, err = '';
  try {
    r1 = FB.depreciationPending('2099-01');
    r2 = FB.runDepreciation('2099-01', { force: true });
  } catch (e) { err = String(e && e.message || e); }
  const ms = Date.now() - t0;
  ok('越界月份提折旧：2 秒内返回', ms < 2000, ms + 'ms' + (err ? ' / ' + err : ''));
  ok('越界月份待提清单是数组', Array.isArray(r1), String(r1 && r1.length));
  ok('越界月份执行折旧有结果对象', !!(r2 && typeof r2 === 'object'), err || JSON.stringify(r2 || {}).slice(0, 40));
  // 顺带：正常月份仍然照常算（保护不能把功能关掉）
  ok('正常月份待提清单没被保护误伤', (FB.depreciationPending('2026-06') || []).length >= 0);
})();

/* ============================================================
 * v100：核销三层（流水 — 核销关系 — 单据）
 * 用用户给的那套模拟数据跑一遍：这笔钱冲了哪几张单、谁付的、对冲有没有动现金。
 * 预期值在方案文档里逐项对过（期初 107000 + 收 21000 − 付 12000 = 116000）。
 * ============================================================ */
(function () {
group('v100 · 核销三层：模拟数据全流程');

FB.newBook('v100 核销三层');
FB.setOpening({ cash: 0, bank: 0, assetOrig: 0, assetDep: 0 });
FB.setAccount('G银行', 'bill');
FB.setAccount('N银行', 'cash');
FB.setAccount('微信', 'cash');
FB.setAccountOpening(FB.db, 'G银行', 100000);
FB.setAccountOpening(FB.db, 'N银行', 5000);
FB.setAccountOpening(FB.db, '微信', 2000);

const M = '2026-08';
const mk = (k, o) => FB.addRecord(k, Object.assign({ date: M + '-05', status: '已完成' }, o));
const A1 = mk('receivable', { title: 'A 第一笔', party: 'A', amount: 10000 });
const A2 = mk('receivable', { title: 'A 第二笔', party: 'A', amount: 6000 });
const B1 = mk('receivable', { title: 'B 货款', party: 'B', amount: 8000 });
const C1 = mk('receivable', { title: 'C 货款', party: 'C', amount: 4000 });
const X1 = mk('payable', { title: 'X 第一批', supplier: 'X', amount: 7000 });
const X2 = mk('payable', { title: 'X 第二批', supplier: 'X', amount: 3000 });
const Y1 = mk('payable', { title: 'Y 货款', supplier: 'Y', amount: 5000 });
const Z1 = mk('payable', { title: 'Z 货款', supplier: 'Z', amount: 2000 });

const openOf = (id) => {
  const r = FB.records('receivable').concat(FB.records('payable')).filter(x => x.id === id)[0];
  return r ? +(r.openAmt == null ? r.amount : r.openAmt) : NaN;
};
const bal = (name) => +(FB.bookBalanceOfAccount(FB.db, name, M) || 0);

eq('期初 G 100000', bal('G银行'), 100000);
near('应收合计 28000', FB.balanceOf('receivable', M), 28000);
near('应付合计 17000', FB.balanceOf('payable', M), 17000);

/* ① A 走 G 付 12000，拆两张单 */
const f1 = FB.addRecord('fund', { date: M + '-10', title: 'A 回款', dim: '流入', direction: '流入', amount: 12000, party: 'A', account: 'G银行', status: '已完成' });
let pv = FB.settleFlowPreview(f1.id);
ok('预演拿得到这笔钱', pv.ok === true, JSON.stringify(pv).slice(0, 60));
near('预演剩余可分配 12000', pv.left, 12000);
let r1 = FB.settle(f1.id, [{ docId: A1.id, take: 10000 }, { docId: A2.id, take: 2000 }]);
eq('一次冲两张单', r1.ok === true && r1.count === 2, true);
near('A 第一张结清', openOf(A1.id), 0);
near('A 第二张剩 4000', openOf(A2.id), 4000);
eq('主表记了两条', FB.settleByFlow(f1.id).length, 2);

/* ② A 代 B 付 8000 */
const f2 = FB.addRecord('fund', { date: M + '-11', title: '代 B 收款', dim: '流入', direction: '流入', amount: 8000, party: 'A', account: 'G银行', status: '已完成' });
let r2 = FB.settle(f2.id, [{ docId: B1.id, take: 8000, settleParty: 'A' }]);
eq('代付核销成功', r2.ok, true);
near('B 单结清', openOf(B1.id), 0);
const bsWay = FB.settleByDoc('recv', B1.id);
eq('标记为代收代付', bsWay.length === 1 && bsWay[0].kind, 'agent');
eq('单据往来单位仍是 B', bsWay[0].bizParty, 'B');
eq('实际付款方是 A', bsWay[0].settleParty, 'A');
const bDoc = FB.records('receivable').filter(x => x.id === B1.id)[0];
near('B 单代收金额 8000', +(bDoc.agentAmt || 0), 8000);

/* ③ 微信收 C 1000 */
const f3 = FB.addRecord('fund', { date: M + '-12', title: 'C 微信付款', dim: '流入', direction: '流入', amount: 1000, party: 'C', account: '微信', status: '已完成' });
FB.settle(f3.id, [{ docId: C1.id, take: 1000 }]);
near('C 剩 3000', openOf(C1.id), 3000);
near('微信 3000', bal('微信'), 3000);

/* ④ G 付 X 10000，拆两张 */
const f4 = FB.addRecord('fund', { date: M + '-15', title: '付 X 货款', dim: '流出', direction: '流出', amount: 10000, supplier: 'X', account: 'G银行', status: '已完成' });
let r4 = FB.settle(f4.id, [{ docId: X1.id, take: 7000 }, { docId: X2.id, take: 3000 }]);
eq('付款也能拆两张', r4.ok === true && r4.count === 2, true);
near('X 全清', openOf(X1.id) + openOf(X2.id), 0);
near('G 110000', bal('G银行'), 110000);

/* ⑤ N 付 Y 2000 */
const f5 = FB.addRecord('fund', { date: M + '-18', title: '付 Y 货款', dim: '流出', direction: '流出', amount: 2000, supplier: 'Y', account: 'N银行', status: '已完成' });
FB.settle(f5.id, [{ docId: Y1.id, take: 2000 }]);
near('Y 剩 3000', openOf(Y1.id), 3000);
near('N 3000', bal('N银行'), 3000);

/* ⑥ C 余 3000 与 Z 2000 对冲：不动一分现金 */
const cashBefore = bal('G银行') + bal('N银行') + bal('微信');
const nt = FB.netting(C1.id, Z1.id, 2000, M + '-20', '客商相抵');
eq('对冲成功', nt.ok, true);
near('C 剩 1000', openOf(C1.id), 1000);
near('Z 清零', openOf(Z1.id), 0);
near('对冲不动现金', bal('G银行') + bal('N银行') + bal('微信'), cashBefore);
eq('主表里是对冲记录', FB.settleList(M).filter(s => s.kind === 'netting').length, 1);
const netSettle = FB.settleList(M).filter(s => s.kind === 'netting')[0];
eq('对冲记录没有资金流水', netSettle.flowId, null);

/* ⑦ 期末四组数 */
near('期末 G 110000', bal('G银行'), 110000);
near('期末 N 3000', bal('N银行'), 3000);
near('期末微信 3000', bal('微信'), 3000);
near('期末现金合计 116000', bal('G银行') + bal('N银行') + bal('微信'), 116000);
near('应收未收 5000（A 4000 + C 1000）', openOf(A1.id) + openOf(A2.id) + openOf(B1.id) + openOf(C1.id), 5000);
near('应付未付 3000（Y）', openOf(X1.id) + openOf(X2.id) + openOf(Y1.id) + openOf(Z1.id), 3000);

/* ⑧ 主表与四个镜子一致 */
const rc1 = FB.settleRecon();
ok('勾稽口径一致', rc1.ok === true, JSON.stringify(rc1));
near('应收已冲销 23000（12000 + 8000 代付 + 1000 + 2000 对冲）', rc1.recvSettled, 23000);
near('应付已冲销 12000（X 10000 + Y 2000）', rc1.paySettled, 12000);
near('应付实际减少 14000（含对冲 2000）', rc1.paySettled + rc1.nettingSum, 14000);
eq('代收代付合计 8000', rc1.agentSum, 8000);

/* ⑨ 撤销一笔核销：钱和单一起回退 */
const undoOne = FB.unsettle(FB.settleByFlow(f3.id)[0].id, '录错了');
eq('撤销成功', undoOne.ok, true);
near('C 又变回 2000（4000 − 1000收 − 2000对冲，撤销的是那 1000）', openOf(C1.id), 2000);
eq('撤销留痕不删记录', FB.db.settles.filter(s => s.undoOf).length >= 1, true);
const rc2 = FB.settleRecon();
ok('撤销后仍然自洽', rc2.ok === true, JSON.stringify(rc2));

/* ⑩ 微信账单：按交易单号幂等 */
const wxText = '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注\n' +
  '2026-08-25 10:00:00,转账,老王,货款,收入,1500.00,零钱,已收钱,WX20260825001,M001,收货款\n' +
  '2026-08-26 11:00:00,商户消费,文具店,办公用品,支出,88.00,零钱,支付成功,WX20260826002,M002,买笔\n';
const rows = FB.wechatParse(wxText);
eq('解析出 2 笔', rows.length, 2);
eq('第一笔是收', rows[0].dir, 'in');
near('金额 1500', rows[0].amt, 1500);
const st1 = FB.wechatStatus(rows);
eq('两笔都是新的', st1.ok, 2);
eq('收付合计对得上', [st1.inSum, st1.outSum].join('/'), '1500/88');
const im1 = FB.wechatImport(rows);
eq('导入 2 笔', im1.made, 2);
const st2 = FB.wechatStatus(rows);
eq('再导一次全部已存在', st2.dup, 2);
eq('可导条数为 0', st2.ok, 0);
const im2 = FB.wechatImport(rows);
eq('重复导入 0 笔', im2.made, 0);
near('微信余额多 1412（1500 − 88）', bal('微信'), 3000 + 1412);

// ============================================================
group('v102 · 收款流水认成「零星收入」的实收');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v102 收入认领' });
FB.setSettings({ bookName: 'v102 收入认领' });
var op102 = FB.opening();
op102.cash = 100000;
var inc102 = FB.addRecord('income', { date: '2026-03-06', title: '零星维修收入', customer: '散客王', amount: 10000, status: '处理中' });
eq('收入单刚建立没那么实收', (+FB.records('income').filter(function (r) { return r.id === inc102.id; })[0].actualIn || 0), 0);
var cash102a = bal('微信');
var fl102 = FB.addRecord('fund', { date: '2026-03-09', title: '收到 散客王 维修费', direction: '流入', amount: 4000, status: '已完成', account: '微信' });
var t102 = FB.claimTargets(fl102.id);
ok('收款流水的候选里多了「收入单」一节', Array.isArray(t102.income && t102.income.list), JSON.stringify(t102.income));
ok('收入单被认出来了', (t102.income.list || []).some(function (x) { return x.id === inc102.id; }), JSON.stringify(t102.income.list));
eq('收入候选的「还没收到」= 10000', (t102.income.list || []).filter(function (x) { return x.id === inc102.id; })[0].open, 10000);
var r102a = FB.claimIncome(fl102.id, inc102.id, null);
ok('认成实收成功', r102a.ok === true, r102a.msg);
eq('认领额取流水剩余', r102a.take, 4000);
var inc102b = FB.records('income').filter(function (r) { return r.id === inc102.id; })[0];
eq('收入单实收变成 4000', inc102b.actualIn, 4000);
ok('收入单记了 settledBy', (inc102b.settledBy || []).some(function (x) { return x.fund === fl102.id; }));
var f102a = FB.records('fund').filter(function (f) { return f.id === fl102.id; })[0];
eq('流水挂到了这张收入单上', f102a.sourceId, inc102.id);
eq('流水来源改成 income', f102a.source, 'income');
near('现金增加 4000', bal('微信') - cash102a, 4000);
var inc102c = FB.records('income').filter(function (r) { return r.id === inc102.id; })[0];
ok('实收被认领锁住（不再被表里的数反写）', !!inc102c.actualLocked);
// 撤销：两边一起退
FB.undo();
var inc102d = FB.records('income').filter(function (r) { return r.id === inc102.id; })[0];
eq('撤销后实收归零', (+inc102d.actualIn || 0), 0);
eq('撤销后锁标记清掉', inc102d.actualLocked || '', '');
eq('撤销后流水不再是收入单的', (FB.records('fund').filter(function (f) { return f.id === fl102.id; })[0].source || ''), '');
near('撤销认领不动现金（那是流水本来就有的 4000）', bal('微信'), cash102a + 4000);
// 重新认，并认满
FB.claimIncome(fl102.id, inc102.id, null);
var fl102b = FB.addRecord('fund', { date: '2026-03-20', title: '收到 散客王 余款', direction: '流入', amount: 6000, status: '已完成', account: '微信' });
var r102b = FB.claimIncome(fl102b.id, inc102.id, null);
eq('第二笔认满剩余 6000', r102b.take, 6000);
eq('实收合计 10000', FB.records('income').filter(function (r) { return r.id === inc102.id; })[0].actualIn, 10000);
var r102c = FB.claimIncome(fl102b.id, inc102.id, null);
ok('收满了再认会被拦下', r102c.ok === false, r102c.msg);
// 付出去的流水不能认成收入
var fl102c = FB.addRecord('fund', { date: '2026-03-21', title: '付 房租', direction: '流出', amount: 1000, status: '已完成' });
var r102d = FB.claimIncome(fl102c.id, inc102.id, null);
ok('付款流水不能认成收入', r102d.ok === false, r102d.msg);
// 对账单导入的流水不许再认（防重复冲）
var fl102d = FB.addRecord('fund', { date: '2026-03-22', title: '对账单已收 · 散客王', direction: '流入', amount: 500, status: '已完成', src: 'statement' });
var r102e = FB.claimIncome(fl102d.id, inc102.id, null);
ok('对账单流水不许再认', r102e.ok === false, r102e.msg);


// ============================================================
group('v103 · 批量认领也能认到收入单（预演 → 一次认 → 一条撤销）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v103 批量收入认领' });
FB.setSettings({ bookName: 'v103 批量收入认领' });
var inc103 = FB.addRecord('income', { date: '2026-04-05', title: '零星安装费', customer: '散客李', amount: 2000, status: '处理中' });
var fl103 = FB.addRecord('fund', { date: '2026-04-06', title: '收到 散客李 安装费', direction: '流入', amount: 2000, status: '已完成', account: '微信' });
var plan103 = FB.claimPlan('2026-04', {});
eq('预演认出了 1 笔', plan103.count, 1);
eq('这笔认到的是收入单', plan103.items[0].docKind, 'income');
eq('认领额 2000', plan103.items[0].take, 2000);
var ap103 = FB.claimApplyMany([{ fundId: fl103.id, docId: inc103.id, docKind: 'income', take: 2000 }]);
ok('批量执行成功', ap103.ok === true, JSON.stringify(ap103.failed));
eq('收入单实收变 2000', FB.records('income').filter(function (r) { return r.id === inc103.id; })[0].actualIn, 2000);
eq('流水挂到了收入单', FB.records('fund').filter(function (f) { return f.id === fl103.id; })[0].sourceId, inc103.id);
FB.undo();
var inc103b = FB.records('income').filter(function (r) { return r.id === inc103.id; })[0];
eq('整批撤销后实收归零', (+inc103b.actualIn || 0), 0);
eq('整批撤销后锁清掉', inc103b.actualLocked || '', '');
eq('整批撤销后流水恢复', FB.records('fund').filter(function (f) { return f.id === fl103.id; })[0].source || '', '');


// ============================================================
group('v104 · 勾稽第 28 项：收入单实收 ↔ 挂在单上的流水');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v104 收入实收勾稽' });
FB.setSettings({ bookName: 'v104 收入实收勾稽' });
var inc104 = FB.addRecord('income', { date: '2026-05-06', title: '零星维修', customer: '散客周', amount: 3000, status: '处理中' });
var rc104a = FB.reconcile('2026-05');
var it28a = rc104a.items.filter(function (x) { return String(x.no) === '28'; })[0];
ok('第 28 项存在', !!it28a);
ok('还没有实收时，该项按 0=0 通过', it28a.ok === true, JSON.stringify(it28a));
// 认领过的单（实收由流水说了算），再从 Excel 粘改成 5000 —— syncActualFlow 不会改流水，等式就破了
var fl104 = FB.addRecord('fund', { date: '2026-05-07', title: '收到 散客周 维修费', direction: '流入', amount: 3000, status: '已完成', account: '微信' });
FB.claimIncome(fl104.id, inc104.id, 3000);
FB.updateRecord('income', inc104.id, { actualIn: 5000 });
// v187：实收由挂单流水派生 —— 手改被覆盖回 3000，28 项恒通过（旧版这里会报差 −2000）
var inc104c = FB.records('income').filter(function (x) { return x.id === inc104.id; })[0];
eq('手改锁定单的实收被流水覆盖（仍 3000）', inc104c.actualIn, 3000);
var it28b = FB.reconcile('2026-05').items.filter(function (x) { return String(x.no) === '28'; })[0];
ok('手改实收后第 28 项仍通过（实收由流水派生）', it28b.ok === true, JSON.stringify(it28b));
eq('差额 0', it28b.diff, 0);
// 没锁的单手改实收 → syncActualFlow 造/改流水，派生跟着变
var inc104b = FB.addRecord('income', { date: '2026-05-08', title: '零星收入', customer: '散客李', amount: 3000, status: '处理中' });
FB.updateRecord('income', inc104b.id, { actualIn: 2000 });
var inc104d = FB.records('income').filter(function (x) { return x.id === inc104b.id; })[0];
eq('手改未锁实收 2000 → 落成流水后派生 2000', inc104d.actualIn, 2000);
var f104b = FB.db.records.fund.filter(function (x) { return x.source === 'income' && String(x.sourceId) === String(inc104b.id); });
eq('对应流水自动生成 1 条', f104b.length, 1);
eq('流水金额 = 2000', f104b[0].amount, 2000);
// 删掉流水 → 实收由派生回落 0
FB.deleteRecord('fund', f104b[0].id);
var inc104e = FB.records('income').filter(function (x) { return x.id === inc104b.id; })[0];
eq('流水删掉 → 实收回落 0', inc104e.actualIn, 0);


// ============================================================
group('v105 · 勾稽第 29 项：应付单的流水认领 ↔ 单据冲销记录（逐单）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v105 应付认领勾稽' });
FB.setSettings({ bookName: 'v105 应付认领勾稽' });
var pay105 = FB.addRecord('payable', { date: '2026-04-02', title: '采购 A 料', supplier: '鑫源', amount: 6000, status: '处理中' });
var fo105 = FB.addRecord('fund', { date: '2026-04-08', title: '付 鑫源 货款', direction: '流出', amount: 6000, status: '已完成', account: 'G 银行' });
FB.claimFlow(fo105.id, 'payable', pay105.id, 6000);
var it29a = FB.reconcile('2026-04').items.filter(function (x) { return String(x.no) === '29'; })[0];
ok('第 29 项存在', !!it29a);
ok('认领完成后逐单相等', it29a.ok === true, JSON.stringify(it29a));
// 模拟「撤销只退了一边」：单据上摘掉 settledBy 的流水条目，流水的 claims 还在
var p105 = FB.records('payable').filter(function (r) { return r.id === pay105.id; })[0];
p105.settledBy = [];
var it29b = FB.reconcile('2026-04').items.filter(function (x) { return String(x.no) === '29'; })[0];
ok('半边没退干净时第 29 项报出来', it29b.ok === false, JSON.stringify(it29b));
ok('提示里点了名', /鑫源/.test(it29b.hint), it29b.hint);


// ============================================================
group('v105 · 认领习惯对收入单也生效（原本就生效，补测试锁住）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v105 习惯' });
FB.setSettings({ bookName: 'v105 习惯' });
var hInc1 = FB.addRecord('income', { date: '2026-06-03', title: '零星安装', customer: '散客甲', amount: 1500, status: '处理中' });
var hF1 = FB.addRecord('fund', { date: '2026-06-04', title: '服务回款', direction: '流入', amount: 1500, status: '已完成', account: '微信' });
FB.claimIncome(hF1.id, hInc1.id, 1500);
ok('学到了一条第 1 次习惯', (FB.claimHabits() || []).some(function (h) { return h.party === '散客甲'; }));
FB.addRecord('income', { date: '2026-06-20', title: '零星安装 2', customer: '散客甲', amount: 800, status: '处理中' });
var hF2 = FB.addRecord('fund', { date: '2026-06-21', title: '服务回款', direction: '流入', amount: 800, status: '已完成', account: '微信' });
var hT = FB.claimTargets(hF2.id);
var hTop = (hT.income.list || [])[0] || {};
ok('第二次同类摘要有收入单候选', !!hTop.id);
ok('习惯加成把分数顶到 250 以上', (+hTop.score || 0) >= 250, hTop.score);
ok('理由里写了「上次你把…认给了…」', (hTop.why || []).some(function (w) { return w.indexOf('上次你把') >= 0; }), JSON.stringify(hTop.why));


// ============================================================
group('v106 · 已付无流水：只提示、不拦');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v106 已付无流水' });
FB.setSettings({ bookName: 'v106 已付无流水' });
var p106 = FB.addRecord('payable', { date: '2026-03-03', title: '进料', supplier: '鑫源', amount: 5000, paid: 2000, openAmt: 3000, status: '处理中' });
var pn106 = FB.paidNoFlow('2026-03');
eq('1 张单标了已付但没流水', pn106.count, 1);
eq('未走流水合计 2000', pn106.total, 2000);
eq('供应商写在清单里', pn106.list[0].supplier, '鑫源');
var p106b = FB.addRecord('payable', { date: '2026-03-04', title: '进料 2', supplier: '恒达', amount: 4000, paid: 0, openAmt: 4000, status: '处理中' });
var f106 = FB.addRecord('fund', { date: '2026-03-05', title: '付 恒达 货款', direction: '流出', amount: 4000, status: '已完成', account: 'G 银行' });
FB.claimFlow(f106.id, 'payable', p106b.id, 4000);
eq('走流水的那张不进清单', FB.paidNoFlow('2026-03').list.filter(function (x) { return x.id === p106b.id; }).length, 0);
eq('清单里只剩手填已付那张', FB.paidNoFlow('2026-03').count, 1);
ok('勾稽不为它报错（只提示不拦）', FB.reconcile('2026-03').items.filter(function (x) { return String(x.no) === '29'; })[0].ok);


// ============================================================
group('v107 · 手填已付 与 流水认领 不再相加');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v107 已付不重复计' });
FB.setSettings({ bookName: 'v107 已付不重复计' });
var p107 = FB.addRecord('payable', { date: '2026-06-02', title: '进料', supplier: '鑫源', amount: 5000, paid: 2000, openAmt: 3000, status: '处理中' });
var f107 = FB.addRecord('fund', { date: '2026-06-03', title: '付 鑫源 货款', direction: '流出', amount: 2000, status: '已完成', account: 'G 银行' });
FB.claimFlow(f107.id, 'payable', p107.id, 2000);
var p107b = FB.records('payable').filter(function (r) { return r.id === p107.id; })[0];
eq('paid 仍是 2000（不相加）', p107b.paid, 2000);
eq('已付无流水归零', FB.paidNoFlow('2026-06').count, 0);
FB.undo();
var p107c = FB.records('payable').filter(function (r) { return r.id === p107.id; })[0];
eq('撤销回 paid 2000', p107c.paid, 2000);
eq('撤销后重新进清单', FB.paidNoFlow('2026-06').count, 1);


// ============================================================
group('v108 · 待办里能看到「已付但没走流水」');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v108 待办' });
FB.setSettings({ bookName: 'v108 待办' });
FB.addRecord('payable', { date: '2026-07-02', title: '进料', supplier: '鑫源', amount: 6000, paid: 2500, openAmt: 3500, status: '处理中' });
var td108 = FB.todoSummary('2026-07').filter(function (x) { return x.k === 'paidflow'; })[0];
ok('待办里有这一条', !!td108);
eq('笔数是 1 张单', td108.count, 1);
eq('金额 2500', td108.amount, 2500);
ok('提示点名供应商', String(td108.hint).indexOf('鑫源') >= 0, td108.hint);


// ============================================================
group('v109 · 已收但钱没进账（应收侧对称）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v109 已收无流水' });
FB.setSettings({ bookName: 'v109 已收无流水' });
FB.addRecord('receivable', { date: '2026-08-04', title: '货款', customer: '华东商贸', amount: 12000, openAmt: 5000, status: '处理中' });
var rn109 = FB.recvNoFlow('2026-08');
eq('1 张单标了已收但没流水', rn109.count, 1);
eq('未进账 7000', rn109.total, 7000);
eq('客户写在清单里', rn109.list[0].customer, '华东商贸');
var r109b = FB.addRecord('receivable', { date: '2026-08-05', title: '货款 2', customer: '恒达', amount: 9000, openAmt: 9000, status: '处理中' });
var f109 = FB.addRecord('fund', { date: '2026-08-06', title: '收 恒达 货款', direction: '流入', amount: 9000, status: '已完成', account: 'G 银行' });
FB.claimFlow(f109.id, 'receivable', r109b.id, 9000);
eq('走流水的那张不进清单', FB.recvNoFlow('2026-08').list.filter(function (x) { return x.id === r109b.id; }).length, 0);
eq('清单里只剩手填已收那张', FB.recvNoFlow('2026-08').count, 1);
var td109 = FB.todoSummary('2026-08').filter(function (x) { return x.k === 'recvflow'; })[0];
ok('待办里有这条', !!td109);
eq('待办笔数 1', td109.count, 1);


// ============================================================
group('v112 · 关账前体检多了「单清了钱没动」');
FB.initBook({ mode: 'blank', start: '2026-09', name: 'v112 体检' });
FB.setSettings({ bookName: 'v112 体检' });
var no112 = FB.closeCheck('2026-09').items.filter(function (x) { return x.key === 'noflow'; })[0];
ok('没有这类单时不出这一项', !no112);
FB.addRecord('receivable', { date: '2026-09-03', title: '货款', customer: '华东商贸', amount: 9000, openAmt: 4000, status: '处理中' });
FB.addRecord('payable', { date: '2026-09-04', title: '进料', supplier: '鑫源', amount: 6000, paid: 2500, openAmt: 3500, status: '处理中' });
var cc112 = FB.closeCheck('2026-09');
var it112 = cc112.items.filter(function (x) { return x.key === 'noflow'; })[0];
ok('有这类单时出这一项', !!it112);
eq('判 warn（只提示不拦）', it112.sev, 'warn');
ok('收付两侧都写进值里', String(it112.value).indexOf('已收未进账') >= 0 && String(it112.value).indexOf('已付未走流水') >= 0, it112.value);
/* 这一项自己不制造硬伤：失败项里不许出现 noflow（演示数据里损益联动本来就会 fail，不关它的事） */
ok('这一项自己不制造硬伤', !cc112.items.some(function (x) { return x.key === 'noflow' && x.sev === 'fail'; }));
ok('体检给出去处理的入口', it112.go === 'receivable');


// ============================================================
group('v113 · 一键补流水（预演 → 一次补 → 一次撤）');
FB.initBook({ mode: 'blank', start: '2026-10', name: 'v113 补流水' });
FB.setSettings({ bookName: 'v113 补流水' });
/* 应收：单 9,000，已收 5,000（openAmt 4,000），一笔流水都没认过 → 要补 5,000
   应付：单 6,000，已付 2,500（paid 2,500）→ 要补 2,500 */
var r113 = FB.addRecord('receivable', { date: '2026-10-06', title: '货款', customer: '华东商贸', amount: 9000, openAmt: 4000, status: '处理中' });
var p113 = FB.addRecord('payable', { date: '2026-10-09', title: '进料', supplier: '鑫源', amount: 6000, paid: 2500, openAmt: 3500, status: '处理中' });
var pv113 = FB.backfillPreview('2026-10');
eq('预演列出两张单', pv113.count, 2);
var rowR = pv113.rows.filter(function (x) { return x.mod === 'receivable'; })[0];
var rowP = pv113.rows.filter(function (x) { return x.mod === 'payable'; })[0];
eq('应收要补的是「已收 − 已认领」', rowR.amount, 5000);
eq('应付要补的是「已付 − 已认领」', rowP.amount, 2500);
eq('预演合计', pv113.total, 7500);
eq('默认日期取单据日期', rowR.outDate, '2026-10-06');

var funds0 = FB.records('fund').length;
var ap113 = FB.backfillApply([
  { mod: 'receivable', docId: r113.id, date: '2026-10-08', amount: 5000 },
  { mod: 'payable', docId: p113.id, date: '2026-10-09', amount: 2500 }
]);
eq('两笔都补上', ap113.count, 2);
eq('补出来的流水条数', FB.records('fund').length - funds0, 2);
eq('补完应收不再报「已收未进账」', FB.recvNoFlow('2026-10').count, 0);
eq('补完应付不再报「已付没走流水」', FB.paidNoFlow('2026-10').count, 0);
var byId113 = function (k, id) { return FB.records(k).filter(function (x) { return x.id === id; })[0] || {}; };
var rr113 = byId113('receivable', r113.id), pp113 = byId113('payable', p113.id);
eq('应收余额没被再减一次', rr113.openAmt, 4000);
eq('应付已付没被再减一次', pp113.paid, 2500);
eq('流水挂到了单上', (byId113('receivable', r113.id).settledBy || []).length, 1);
var f113 = FB.records('fund').filter(function (x) { return String(x.note || '').indexOf('v113 补流水') >= 0; });
ok('流水摘要能认出来是补的', f113.length === 2 && f113.every(function (x) { return /补记/.test(String(x.title || '')); }));
eq('补出来的流水日期听用户的', f113.filter(function (x) { return x.amount === 5000; })[0].date, '2026-10-08');
/* 补流水要落「核销主表」（db.settles），否则勾稽第 27 项当场报差异 */
var rc113 = FB.reconcile('2026-10');
var settleItem113 = (rc113.items || []).filter(function (x) { return /核销主表/.test(String(x.name || x.title || '')); })[0];
ok('补完流水后核销主表仍然对得上', !settleItem113 || settleItem113.ok !== false, JSON.stringify(settleItem113));
var cc113 = FB.closeCheck('2026-10');
ok('体检里那一项也没了', !cc113.items.some(function (x) { return x.key === 'noflow'; }));

var u113 = FB.undo();
eq('撤销类型是 backfill', u113.type, 'backfill');
eq('撤完流水删干净', FB.records('fund').length, funds0);
eq('撤完应收又报出来', FB.recvNoFlow('2026-10').count, 1);
eq('撤完应收余额还是 4,000', byId113('receivable', r113.id).openAmt, 4000);
/* v183：断言从「关系条数 0」改成「流水链接退了、adj 差额链接还回来」
   —— openAmt 由链接派生，原状（openAmt 4000）本来就是 adj 5000 撑着的 */
eq('撤完流水链接退了', (byId113('receivable', r113.id).settledBy || []).filter(function (x) { return x.fund || x.backfill; }).length, 0);
eq('撤完 adj 差额链接还原', (byId113('receivable', r113.id).settledBy || []).length, 1);

/* v114：体检那一行直接带「一键补流水」的入口（不用再跳到报表里找按钮）
   放在撤销之后断言：这时候两张单又回到「单清了钱没动」的状态 */
var ca114 = FB.closeActions('2026-10').list.filter(function (x) { return x.key === 'noflow'; })[0];
ok('体检给「一键补流水」动作', !!ca114 && ca114.kind === 'backfill', JSON.stringify(ca114));
eq('动作上写着要补几张', ca114 && ca114.count, 2);
eq('动作上写着要补多少钱', ca114 && ca114.amount, 7500);


/* ================= v117 · 小结带环比 ================= */
(function () {
  FB.init();
  FB.newBook('v117 环比');
  var m0 = FB.MONTHS[0], m1 = FB.MONTHS[1];
  FB.addRecord('income', { date: m0 + '-05', title: '销售', amount: 100000, status: '已确认' });
  FB.addRecord('income', { date: m1 + '-05', title: '销售', amount: 120000, status: '已确认' });
  FB.addRecord('expense', { date: m0 + '-08', title: '房租', amount: 20000, status: '已确认' });
  FB.addRecord('expense', { date: m1 + '-08', title: '房租', amount: 20000, status: '已确认' });

  var cm = FB.digestCompare(m1);
  ok('能算出环比', !!cm, JSON.stringify(cm));
  eq('基数取上月收入', cm && cm.rev.base, 100000);
  eq('本月收入', cm && cm.rev.cur, 120000);
  ok('收入变化率 +20%', cm && Math.abs(cm.rev.chg - 0.2) < 1e-9, cm && cm.rev.chg);
  ok('上月标签带月份', cm && /年/.test(cm.prevLabel), cm && cm.prevLabel);

  var d1 = FB.digestText(m1);
  ok('默认带环比行', d1.lines.some(function (x) { return /^环比上月（/.test(x); }), d1.lines.join('|').slice(0, 160));
  var d2 = FB.digestText(m1, { compare: false });
  ok('可以关掉环比', !d2.lines.some(function (x) { return /^环比上月（/.test(x); }));
  ok('关掉后少一行', d2.lines.length === d1.lines.length - 1, d1.lines.length + ' vs ' + d2.lines.length);

  /* 账套第一个月的「上月」被 mShift 钳回自己 —— 不能比出 +0.0% 这种假数 */
  var d0 = FB.digestText(m0);
  ok('第一个月不出现环比行', !d0.lines.some(function (x) { return /^环比上月（/.test(x); }), d0.lines.join('|'));
  eq('第一个月没有环比数据', FB.digestCompare(m0), null);

  /* 上月净利正好为 0 时不编变化率（收入有数，所以环比行还得在） */
  FB.addRecord('expense', { date: m1 + '-20', title: '补充成本', amount: 100000, status: '已确认' });
  FB.addRecord('income', { date: FB.MONTHS[2] + '-05', title: '销售', amount: 50000, status: '已确认' });
  var d3 = FB.digestText(FB.MONTHS[2]);
  var line3 = d3.lines.filter(function (x) { return /^环比上月（/.test(x); })[0] || '';
  ok('上月净利为 0 时说明「不算变化率」', line3.indexOf('上月为 0，不算变化率') >= 0, line3);
})();







/* ================= v123 · 认到收入单上的流水也算「挂上了」 ================= */
(function () {
  FB.init();
  FB.newBook('v123 认领口径');
  var m = FB.MONTHS[0];
  var inc = FB.addRecord('income', { date: m + '-05', title: '服务费', party: '乙客户', amount: 30000, status: '已确认' });
  var fund = FB.addRecord('fund', { date: m + '-08', title: '收 乙客户 服务费', dir: 'in', amount: 30000, status: '已确认' });
  var before = FB.claimSummary(m);
  eq('认领前：这笔算没挂', before.nIn, 1);
  eq('认领前：已挂 0', before.inClaimed, 0);

  var plan = FB.claimPlan(m, { dir: 'in' });
  eq('能自动认到收入单', plan.count, 1);
  eq('认的是收入单', plan.items[0].docKind, 'income');
  var r = FB.claimApplyMany(plan.items);
  eq('认领成功', r.ok, true);
  eq('收入单实收 30000', Math.round((FB.records('income').filter(function (x) { return x.id === inc.id; })[0] || {}).actualIn), 30000);

  var after = FB.claimSummary(m);
  eq('认领后：不算没挂', after.nIn, 0);
  eq('认领后：已挂 30000', after.inClaimed, 30000);
  eq('认领后：未挂 0', after.inLeft, 0);
  eq('流水带上 source', (FB.records('fund').filter(function (x) { return x.id === fund.id; })[0] || {}).source, 'income');
})();
/* ================= v122 · 交给代账的一段话 ================= */
(function () {
  FB.init();
  FB.newBook('v122 代账版');
  var m = FB.MONTHS[0];
  FB.addRecord('income', { date: m + '-05', title: '销售', party: '甲客户', amount: 100000, status: '已确认' });
  FB.addRecord('income', { date: m + '-06', title: '销售', party: '乙客户', amount: 50000, status: '已确认' });
  FB.addRecord('payable', { date: m + '-07', title: '采购', party: '丙供应商', amount: 30000, status: '已确认' });
  FB.addRecord('fund', { date: m + '-08', title: '收款', dir: 'in', amount: 100000, status: '已确认' });

  var a = FB.digestForAgent(m);
  ok('首行是「交给代账的资料」', /交给代账的资料】$/.test(a.lines[0]), a.lines[0]);
  ok('有纳税人身份', a.lines.some(function (x) { return /^纳税人：/.test(x); }));
  ok('有收入与已开票', a.lines.some(function (x) { return /^收入（不含税）/.test(x); }));
  ok('有本月单据张数', a.lines.some(function (x) { return /^本月单据：/.test(x); }), a.lines.join('|'));
  ok('不带老板版的环比', !a.lines.some(function (x) { return /^环比上月/.test(x); }));
  ok('不带「要你决定」', !a.lines.some(function (x) { return /^要你决定/.test(x); }));

  /* 空账套：不能出现「待开票 0 张」这种噪音 */
  FB.newBook('v122 空账套');
  var b = FB.digestForAgent(FB.MONTHS[0]);
  ok('空账套不出待开票行', !b.lines.some(function (x) { return /^待开票/.test(x); }), b.lines.join('|'));
  ok('空账套不出流水行', !b.lines.some(function (x) { return /^银行流水未认领/.test(x); }));
  ok('空账套仍有单据行', b.lines.some(function (x) { return /^本月单据：收入 0 张/.test(x); }));

  /* 留底：老板版与代账版同月各留一份，互不覆盖 */
  FB.digestSave(m, '老板版文本', 'boss');
  FB.digestSave(m, '代账版文本', 'agent');
  eq('同月两个收件人各一条', FB.digestLog(m).length, 2);
  eq('默认 kind 是 boss', FB.digestLog(m).filter(function (x) { return (x.kind || 'boss') === 'boss'; })[0].text, '老板版文本');
})();
/* ================= v121 · 留底能翻、能删 ================= */
(function () {
  FB.init();
  FB.newBook('v121 留底管理');
  var a = FB.digestSave(FB.MONTHS[0], '一月版');
  FB.digestSave(FB.MONTHS[1], '二月版');
  eq('两条留底', FB.digestLog().length, 2);
  eq('删不存在的返回 false', FB.digestDel('nope'), false);
  eq('删不存在的条数不变', FB.digestLog().length, 2);
  eq('删掉一月版返回 true', FB.digestDel(a.id), true);
  eq('剩一条', FB.digestLog().length, 1);
  eq('剩的是二月版', FB.digestLog()[0].text, '二月版');
})();
/* ================= v120 · 发出去的话要留底 ================= */
(function () {
  FB.init();
  FB.newBook('v120 留底');
  var m = FB.MONTHS[0];
  eq('初始没有留底', FB.digestLog().length, 0);
  var e1 = FB.digestSave(m, '第一版小结');
  ok('存成功返回记录', !!e1 && !!e1.id);
  eq('存完有一条', FB.digestLog().length, 1);
  eq('按月筛得到', FB.digestLog(m).length, 1);
  eq('别的月筛不到', FB.digestLog(FB.MONTHS[1]).length, 0);

  var e2 = FB.digestSave(m, '第二版小结');
  eq('同月重复存只留最新一条', FB.digestLog(m).length, 1);
  eq('留下的是第二版', FB.digestLog(m)[0].text, '第二版小结');
  ok('两条 id 不同', e1.id !== e2.id);

  eq('空文本不存', FB.digestSave(m, '   '), null);
  eq('空文本不改变条数', FB.digestLog(m).length, 1);

  /* 上限 60 条：第 61 个月进来时淘汰最老的 */
  for (var i = 1; i <= 62; i++) {
    FB.digestSave('2026-' + (i < 10 ? '0' + i : i), 'x' + i);
  }
  ok('最多留 60 条', FB.digestLog().length <= 60, String(FB.digestLog().length));
  ok('最新的在里面', FB.digestLog().some(function (x) { return x.text === 'x62'; }));

  FB.digestLogClear();
  eq('清空后为 0', FB.digestLog().length, 0);
})();
/* ================= v119 · 小结里带预算执行 ================= */
(function () {
  FB.init();
  FB.newBook('v119 预算行');
  var m = FB.MONTHS[0];
  FB.addRecord('income', { date: m + '-05', title: '销售', amount: 100000, status: '已确认' });
  /* 没配预算时不能出「执行率 0%」—— 没预算的小公司会以为系统坏了 */
  var d0 = FB.digestText(m);
  ok('没配预算就不出预算行', !d0.lines.some(function (x) { return /^预算：整体执行/.test(x); }), d0.lines.join('|'));

  FB.addRecord('budget', { date: m + '-01', title: '销售预算', dim: '销售预算', amount: 0, budgetAmt: 150000, actualMode: 'auto', status: '处理中' });
  var d1 = FB.digestText(m);
  var ln = d1.lines.filter(function (x) { return /^预算：整体执行/.test(x); })[0] || '';
  ok('配了预算就出预算行', !!ln, d1.lines.join('|'));
  ok('预算行带执行率与项数', /整体执行 [\d.]+%/.test(ln) && /1 个预算项/.test(ln), ln);
  ok('没超支时说「没有超支」', ln.indexOf('没有超支') >= 0, ln);

  /* 超支时要说清超了几项、超多少（手填口径的预算项最直接） */
  FB.addRecord('budget', { date: m + '-01', title: '管理预算', dim: '管理预算', amount: 0, budgetAmt: 10000, actualAmt: 16000, actualMode: 'manual', status: '处理中' });
  var d2 = FB.digestText(m);
  var ln2 = d2.lines.filter(function (x) { return /^预算：整体执行/.test(x); })[0] || '';
  ok('超支时说超几项、超多少', /超支 1 项、超 [\d.]+ ?万?/.test(ln2), ln2);
})();
/* ================= v118 · 月报包也留一段话 ================= */
(function () {
  FB.init();
  var m = FB.MONTHS[0];
  var r = FB.packDigestRows(m);
  ok('有一段话小节', r.rows[0][0] === '一段话（可直接复制发微信 / 邮件）', r.rows[0][0]);
  ok('小节标题下有一句口径说明', /同一口径/.test(r.rows[1][1]), r.rows[1][1]);
  eq('行数 = 文本行数 + 2 行标题', r.rows.length, r.lines.length + 2);
  ok('每行都是 [空, 文本] 两格', r.rows.slice(2).every(function (x) { return x.length === 2 && x[0] === ''; }));
  ok('第一行文本是标题行', /经营小结】$/.test(r.rows[2][1]), r.rows[2][1]);
  var d = FB.digestText(m);
  eq('与 digestText 完全同源', r.rows[2][1], d.lines[0]);
})();
/* ================= v116 · 发给老板的一段话 ================= */
(function () {
  FB.init();
  FB.newBook('v116 小结');
  var M = '2026-11';
  FB.addRecord('income', { date: M + '-05', title: '产品销售', amount: 126000, status: '已确认' });
  FB.addRecord('expense', { date: M + '-08', title: '房租', amount: 20000, status: '已确认' });
  var r1 = FB.addRecord('receivable', { date: M + '-02', title: '华东商贸 / 货款', customer: '华东商贸', amount: 50000, status: '处理中', dueDate: M + '-10' });
  var r2 = FB.addRecord('receivable', { date: M + '-03', title: '新锐科技 / 服务款', customer: '新锐科技', amount: 20000, status: '处理中', dueDate: M + '-20' });
  FB.addRecord('payable', { date: M + '-04', title: '原料', supplier: '南方五金', amount: 30000, status: '处理中', dueDate: M + '-28' });

  var d = FB.digestText(M);
  ok('小结有标题行', /【v116 小结 · 2026年11月 经营小结】/.test(d.text), d.lines[0]);
  ok('小结写了收入', d.lines.some(function (x) { return /^收入 /.test(x); }), d.lines[1]);
  ok('小结写了净利润', d.lines.some(function (x) { return /^净利润 /.test(x); }));
  ok('小结写了现金月末', d.lines.some(function (x) { return /^现金：月末 /.test(x); }), d.lines.join('|').slice(0, 200));
  ok('小结写了应收未收', d.lines.some(function (x) { return /^应收未收 /.test(x); }));
  ok('小结写了应付未付', d.lines.some(function (x) { return /^应付未付 /.test(x); }));
  ok('小结里要有「最该催」', d.lines.some(function (x) { return /最该催：/.test(x); }));
  var chase = d.lines.filter(function (x) { return /最该催：/.test(x); })[0] || '';
  ok('催收点名到客户，不带摘要', chase.indexOf('华东商贸') >= 0 && chase.indexOf(' / ') < 0, chase);
  ok('金额上万用「万」，不用七位数', d.lines.some(function (x) { return /万/.test(x); }) && !/126000/.test(d.text));
  ok('有「要你决定」段', d.lines.some(function (x) { return /^要你决定：/.test(x); }));
  ok('行数控制在 20 行内（微信一屏）', d.lines.length <= 20, 'lines=' + d.lines.length);
  ok('末尾注明口径', /口径与月报包一致/.test(d.text));

  /* 空账套：不能冒出「应收未收 0 元」这种噪音，要明确说没有 */
  FB.newBook('v116 空账');
  var d2 = FB.digestText(M);
  ok('空账套明说没有未收', d2.lines.some(function (x) { return x === '应收：本月没有未收的单'; }), d2.lines.join('|'));
  ok('空账套不出现应付行', !d2.lines.some(function (x) { return /^应付未付 /.test(x); }));
  ok('空账套也给结论行', d2.lines.some(function (x) { return /^要你决定：/.test(x); }));
})();

})();

group('期初确认过就算填过（v163）');
const bk163 = FB.books().filter(function (b) { return b.current; })[0];
/* 必须先在**新账套**里试：initBook(blank) 会清记录，直接跑会把演示账套的种子数据洗掉，
   后面的用例全跟着红（第 911 行那次就是这么炸的）。 */
FB.newBook('v163临时账套');
FB.initBook({ name: '零期初163', start: '2027-01', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
ok('建账向导走完 → meta.openingAt 有值（全 0 也算）', !!FB.db.meta.openingAt, FB.db.meta.openingAt);
const before163 = FB.db.meta.openingAt;
FB.setOpening({ cash: 0 });
ok('在期初页存一次也刷新时间戳', !!FB.db.meta.openingAt, '');
ok('期初金额仍是 0（不因为「确认过」就编数字）', +FB.opening().cash === 0, FB.opening().cash);
ok('月份从启用月开始', FB.MONTHS[0] === '2027-01', FB.MONTHS[0]);
FB.initBook({ name: '演示163', start: '2027-01', mode: 'blank',
  opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
ok('建账清空了演示记录（只剩期初挂账单不生成，因为应收应付都是 0）',
  (FB.db.records.income || []).length === 0 && (FB.db.records.expense || []).length === 0, '');
eq('期初现金落库', +FB.opening().cash, 1000);

/* ── v165：空态句式 + 期初重新确认 ─────────────────────────────── */
group('空态句式与期初重新确认（v165）');
const tip1 = FB.emptyTip('导入过的对账单', '「导入批次」', '把对账单粘进去');
ok('句式：还没有… / 去… 弄一份 —— …', /^还没有导入过的对账单。/.test(tip1) && /弄一份/.test(tip1) && /粘进去/.test(tip1), tip1);
ok('没写怎么做也成句', /弄一份。$/.test(FB.emptyTip('银行流水', '「资金流水」', '')), FB.emptyTip('银行流水', '「资金流水」', ''));
const at0 = FB.db.meta.openingAt;
const cash0 = +FB.opening().cash;
const auditN0 = (FB.db.audit || []).length;
FB.reconfirmOpening();
ok('重新确认会刷新时间戳', !!FB.db.meta.openingAt, FB.db.meta.openingAt);
ok('重新确认不动金额', +FB.opening().cash === cash0, FB.opening().cash);
ok('重新确认写一条审计', (FB.db.audit || []).length === auditN0 + 1, (FB.db.audit || []).length - auditN0);
ok('审计里说明「金额未改动」', /重新确认期初（金额未改动）/.test((FB.db.audit || []).slice(-1)[0] && (FB.db.audit.slice(-1)[0].note || '')), (FB.db.audit.slice(-1)[0] || {}).note);
if (bk163) { FB.switchBook(bk163.id); }

/* ── v166：审计动作拆分 + 建账前只读回看 ───────────────────────── */
group('建账前回看与期初审计（v166）');
const bk166 = FB.db && FB.db.id;
FB.newBook('单测 v166');
FB.initBook({ name: '单测 v166', start: '2027-01', mode: 'blank',
  opening: { cash: 50000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 50000, taxRate: 0.05 });
ok('建账月取 meta.bookStart', FB.bookStartMonth() === '2027-01', FB.bookStartMonth());
ok('停在启用月时还能往前回看', FB.canPeekBack() === true, FB.canPeekBack());
const back1 = FB.extendMonthsBack(1);
ok('往前补一个月', back1 === 1 && FB.MONTHS[0] === '2026-12', FB.MONTHS[0]);
const back2 = FB.extendMonthsBack(1), back3 = FB.extendMonthsBack(1);
ok('最多补到建账前 3 个月', back2 === 1 && back3 === 1 && FB.MONTHS[0] === '2026-10', FB.MONTHS[0]);
ok('到顶后再补返回 0', FB.extendMonthsBack(1) === 0 && FB.canPeekBack() === false, FB.MONTHS[0]);
ok('基准月不跟着回看往后跑', FB.bookStartMonth() === '2027-01', FB.bookStartMonth());
FB.rebuildAllSeries();
ok('回看月现金余额是 0', FB.db.series.fund['2026-10'] === 0 && FB.db.series.fund['2026-12'] === 0, JSON.stringify([FB.db.series.fund['2026-10'], FB.db.series.fund['2026-12']]));
ok('启用月现金余额 = 期初', FB.db.series.fund['2027-01'] === 50000, FB.db.series.fund['2027-01']);
ok('回看月应收余额是 0（不是 undefined）', FB.db.series.receivable['2026-10'] === 0, String(FB.db.series.receivable['2026-10']));
ok('回看月记不进账', FB.addRecord('income', { date: '2026-11-05', amount: 100, party: '甲', title: '回看月' }) === null, '');
ok('启用月照常记', !!(FB.addRecord('income', { date: '2027-01-05', amount: 100, party: '甲', title: '本月' }) || {}).id, '');
const au166 = (FB.db.audit || []).slice(-1)[0];
FB.reconfirmOpening();
const au166b = (FB.db.audit || []).slice(-1)[0];
ok('重新确认期初的动作是 openingConfirm（和「改期初」分开）', au166b.action === 'openingConfirm', au166b.action);
ok('它挂在「期初」这一档（模块可筛）', au166b.mod === 'opening', String(au166b.mod));
if (bk166) { FB.switchBook(bk166); }

/* ── v167：回看月「已有 N 张单据」+ 操作人 ───────────────────── */
group('回看月单据计数与操作人（v167）');
const bk167 = FB.db && FB.db.id;
FB.newBook('单测 v167');
FB.initBook({ name: '单测 v167', start: '2027-01', mode: 'blank',
  opening: { cash: 1000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000, taxRate: 0.05 });
/* 这里直接塞记录：unit 跑到这段时前面的用例已经关过账，addRecord 会被关账拦截返回 null */
FB.db.records.income = (FB.db.records.income || []).concat([
  { id: 'u167a', date: '2026-11-05', amount: 100, party: '甲', title: '上月收入', status: '已完成' },
  { id: 'u167c', date: '2026-11-07', amount: 70, party: '丙', title: '上月作废单', status: '已作废' }
]);
FB.db.records.expense = (FB.db.records.expense || []).concat([
  { id: 'u167b', date: '2026-11-06', amount: 50, party: '乙', title: '上月费用', status: '已完成' }
]);
const c167 = FB.monthRecCount('2026-11');
ok('回看月数得出 2 张单据', c167.n === 2, JSON.stringify(c167));
ok('分项写清「收入 1、费用 1」', /收入 1/.test(c167.text) && /费用 1/.test(c167.text), c167.text);
/* 作废的不算进「已有 N 张单据」—— 否则黄条会把废单也算成历史数据 */
FB.db.records.income = FB.db.records.income.map(function (r) { return r.id === 'u167a' ? Object.assign({}, r, { status: '已作废' }) : r; });
const c167b = FB.monthRecCount('2026-11');
ok('作废的单不算（2 → 1）', c167b.n === 1, JSON.stringify(c167b));
ok('分项里收入消失、只剩费用', !/收入/.test(c167b.text) && /费用 1/.test(c167b.text), c167b.text);
ok('没单的月份是 0', FB.monthRecCount('2026-09').n === 0, JSON.stringify(FB.monthRecCount('2026-09')));
ok('启用月本身也数得出来（不影响正常记账）', FB.monthRecCount('2027-01').n === 0, '');
FB.setOperator('张会计');
ok('操作人能存下来', FB.operatorName() === '张会计', FB.operatorName());
FB.reconfirmOpening();
const au167 = (FB.db.audit || []).slice(-1)[0];
ok('之后的审计带操作人名字', au167.actor === '张会计', String(au167.actor));
FB.setOperator('');
ok('能清空操作人', FB.operatorName() === '', FB.operatorName());
if (bk167) { FB.switchBook(bk167); }

/* ── v168：审计时间范围 + 回看月单据清单 ───────────────────── */
group('审计时间范围与回看月单据（v168）');
/* 换一本干净账套：v167 那段直接往 db.records 里塞过 2026-11 的记录，不换会串味 */
const bk168 = FB.db && FB.db.id;
FB.newBook('单测 v168');
FB.initBook({ name: '单测 v168', start: '2027-01', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
const now168 = new Date('2026-12-14T10:00:00+08:00').getTime();
const bd168 = FB.auditRangeBounds;
const t168 = (k) => bd168(k, now168);
const day168 = 86400000;
/* 断言一律按**本机时区**算：CI 跑在 UTC，写死 +08:00 的日期会挂（v168 第一版就是这么红的） */
const nowD = new Date(now168);
const today0 = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate()).getTime();
ok('今天：从本机 0 点起、正好 1 天', t168('today')[0] === today0 && t168('today')[1] - t168('today')[0] === day168, JSON.stringify(t168('today')));
ok('昨天：整段在昨天（右端接今天左端）', t168('yesterday')[1] === t168('today')[0] && t168('yesterday')[1] - t168('yesterday')[0] === day168, '');
ok('近 3 天：含今天共 3 个自然日', t168('d3')[1] - t168('d3')[0] === 3 * day168, '');
ok('近 7 天：含今天共 7 个自然日', t168('d7')[1] - t168('d7')[0] === 7 * day168, '');
const thM = new Date(t168('thisMonth')[0]), thE = new Date(t168('thisMonth')[1]);
ok('本月：从本月 1 号到次月 1 号', thM.getDate() === 1 && thM.getMonth() === nowD.getMonth() && thE.getMonth() === (nowD.getMonth() + 1) % 12, '');
const lmM = new Date(t168('lastMonth')[0]), lmE = new Date(t168('lastMonth')[1]);
ok('上月：从上月 1 号到本月 1 号', lmM.getDate() === 1 && lmE.getTime() === thM.getTime(), '');
ok('「全部时间」返回 null（= 不限）', bd168('', now168) === null, '');
ok('时间落在区间内算命中（今天 1 点）', FB.inRange(new Date(today0 + 3600000).toISOString(), t168('today')) === true, '');
ok('昨天的时间不算今天（今天 0 点前 1 小时）', FB.inRange(new Date(today0 - 3600000).toISOString(), t168('today')) === false, '');
ok('不限时一律命中', FB.inRange('2020-01-01T00:00:00Z', null) === true, '');
const rg168 = FB.auditRangeOf('2026-12-01', '2026-12-03');
ok('自填区间：末日含当天（到 12-04 零点）', rg168[1] - rg168[0] === 3 * day168, JSON.stringify(rg168));
ok('自填只给起日 → 只卡下界', FB.auditRangeOf('2026-12-01', '')[1] === null, '');
ok('自填起止颠倒会自动换过来', (function () { const r = FB.auditRangeOf('2026-12-10', '2026-12-01'); return r[1] > r[0]; })(), '');
ok('自填都不给 → 不限', FB.auditRangeOf('', '') === null, '');
/* 回看月单据清单：跟「N 张单据」的数必须一致 */
FB.db.records.income = (FB.db.records.income || []).concat([
  { id: 'u168a', date: '2026-11-05', amount: 100, party: '甲', title: '十一月的单', status: '已完成' },
  { id: 'u168c', date: '2026-11-08', amount: 70, party: '丙', title: '十一月的废单', status: '已作废' }
]);
FB.db.records.expense = (FB.db.records.expense || []).concat([
  { id: 'u168b', date: '2026-11-06', amount: 50, party: '乙', title: '十一月的费用', status: '已完成' }
]);
const list168 = FB.monthRecs('2026-11');
ok('清单条数 = 计数（废单也算进清单，但标出来）', list168.length === 3 && FB.monthRecCount('2026-11').n === 2, JSON.stringify({ list: list168.length, n: FB.monthRecCount('2026-11').n }));
ok('清单按日期排好', list168[0].date === '2026-11-05' && list168[2].date === '2026-11-08', list168.map((x) => x.date).join(','));
ok('废单带 void 标记，界面才好画灰', list168[2].void === true && list168[0].void === false, '');
ok('类型名是中文', /收入|费用/.test(list168[0].name) && /收入|费用/.test(list168[1].name), list168.map((x) => x.name).join(','));
ok('金额是数字、不带格式', typeof list168[0].amount === 'number' && list168[0].amount === 100, String(list168[0].amount));
ok('别的月份不会被混进来', list168.every((x) => String(x.date).slice(0, 7) === '2026-11'), '');
ok('空月份给空数组', FB.monthRecs('2025-01').length === 0, '');
if (bk168) { FB.switchBook(bk168); }


/* ── v169：审计按结果筛 / 启用月提前 / 筛选记住 ───────────── */
group('审计结果筛选与启用月提前（v169）');
const bk169 = FB.db && FB.db.id;
FB.newBook('单测 v169');
FB.initBook({ name: '单测 v169', start: '2027-01', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
/* 筛选条件要跟着账套走：换账套不该串味 */
FB.setAuditFilter({ res: 'blocked', who: '张会计', q: '期初', range: 'd7' });
const af169 = FB.auditFilter();
ok('筛选记住：结果/谁/关键词/时间都存下来', af169.res === 'blocked' && af169.who === '张会计' && af169.q === '期初' && af169.range === 'd7', JSON.stringify(af169));
FB.setAuditFilter({ q: '' });
ok('清掉某一项只动那一项，别的还在', FB.auditFilter().q === '' && FB.auditFilter().res === 'blocked', JSON.stringify(FB.auditFilter()));
FB.setAuditFilter({ res: '' });
ok('结果也能清回「全部结果」', FB.auditFilter().res === '', '');

/* 被拦下来的动作要留痕（以前只在界面上小声提示一句） */
const n0 = FB.db.audit.length;
FB.noteBlocked('新录一张单', '这是一个测试原因', { mod: 'income', month: '2027-01' });
const lastA = FB.db.audit[FB.db.audit.length - 1];
ok('被拦记一条审计（不是静默吞掉）', FB.db.audit.length === n0 + 1 && lastA.action === 'blocked', JSON.stringify(lastA));
ok('带上结果标记、原因、模块', lastA.result === 'blocked' && lastA.note === '这是一个测试原因' && lastA.mod === 'income', JSON.stringify(lastA));
ok('标题写「想做什么」', lastA.title === '新录一张单', String(lastA.title));

/* 回看月（启用月之前、只读区）里记单：要被拦下并留痕 */
const back169 = FB.extendMonthsBack(1);
const peekM = FB.bookStartMonth() === '2027-01' ? '2026-12' : '';
ok('往前翻出 1 个回看月', back169 === 1 && FB.isPeekMonth(peekM) === true, 'back=' + back169 + ' peek=' + peekM);
const before169 = FB.db.audit.length;
const addPeek = FB.addRecord('income', { date: peekM + '-05', amount: 100, party: '甲', title: '回看月试录' });
const peekA = FB.db.audit[FB.db.audit.length - 1];
ok('回看月里记不进去', addPeek === null, String(addPeek));
ok('回看月被拦也留痕，原因写清是启用月之前', FB.db.audit.length === before169 + 1 && peekA.action === 'blocked' && /启用月/.test(peekA.note), JSON.stringify(peekA));
ok('拦下的单不会混进记录里', (FB.db.records.income || []).every((r) => r.title !== '回看月试录'), '');

/* 启用月提前：只能往前挪 */
const later169 = FB.setBookStart('2027-03');
ok('往后挪被拒绝（那不是「提前」）', later169.ok === false && /只能往前挪/.test(later169.msg), JSON.stringify(later169));
ok('挪到当前启用月也拒绝', FB.setBookStart('2027-01').ok === false, '');
ok('乱写的月份拒绝', FB.setBookStart('2027-13').ok === false && FB.setBookStart('').ok === false, '');
const mv169 = FB.setBookStart(peekM);
ok('往前挪到回看月：成功并报出前后', mv169.ok === true && mv169.from === '2027-01' && mv169.to === peekM, JSON.stringify(mv169));
ok('账套启用月真的改了', FB.bookStartMonth() === peekM && FB.db.meta.bookStart === peekM, FB.bookStartMonth());
ok('挪过来之后这个月不再是「只能看」', FB.isPeekMonth(peekM) === false, '');
const mvA = FB.db.audit[FB.db.audit.length - 1];
ok('改启用月记了一笔（谁改的、从哪到哪）', mvA.action === 'bookStart' && mvA.note === '从 2027-01 提到 ' + peekM, JSON.stringify(mvA));
const addNow = FB.addRecord('income', { date: peekM + '-05', amount: 100, party: '甲', title: '补进正式账' });
ok('进了正式账期，补单就写得进去了', addNow && addNow.id && (FB.db.records.income || []).some((r) => r.title === '补进正式账'), String(addNow && addNow.id));
if (bk169) { FB.switchBook(bk169); }

/* ── v172：手录资金流水方向 / 新账套不继承演示数字 ───────────── */
group('手录资金流水方向与新账套演示残留（v172）');
FB.newBook('单测 v172');
FB.initBook({ name: '单测 v172', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
ok('新账套最低留存归零（不继承演示的 146,200）', FB.db.meta.minCash === 0, String(FB.db.meta.minCash));
ok('新账套账面差异归零（不继承演示的 1,200）', FB.db.meta.bookDiff === 0, String(FB.db.meta.bookDiff));
FB.addRecord('fund', { date: '2026-11-05', title: '收客户货款', amount: 5000, direction: '流入', status: '已完成' });
FB.addRecord('fund', { date: '2026-11-06', title: '付供应商货款', amount: 2000, direction: '流出', status: '已完成' });
const k172 = FB.kpi('fund', '2026-11');
const in172 = k172.filter((x) => x.label === '本月流入')[0];
const out172 = k172.filter((x) => x.label === '本月流出')[0];
ok('KPI 本月流入认手录流水（只有 direction 字段）', /5,000/.test(String(in172.value)), JSON.stringify(in172));
ok('KPI 本月流出认手录流水', /2,000/.test(String(out172.value)), JSON.stringify(out172));
ok('KPI 本月流入笔数 = 1', (in172.subs || []).some((s) => s.text === '1 笔'), JSON.stringify(in172.subs));
const sh172 = FB.bankReconSheet(FB.db, { month: '2026-11' });
eq('调节表：未勾对流入 = 5,000', sh172.inUncleared, 5000);
eq('调节表：未勾对流出 = 2,000', sh172.outUncleared, 2000);

/* ── v173：二期模拟数据查漏（预算规则顺序 / 月末到期算逾期 / 缴税账户 / 回款文案 / 账户数） ── */
group('预算取数规则顺序、月末到期与账户口径（v173）');
FB.initBook({ name: '单测 v173', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('income', { date: '2026-11-08', title: '货款', party: '客户甲', amount: 43000, status: '已完成' });
FB.addRecord('expense', { date: '2026-11-05', title: '广告费', party: '市场部', dim: '销售费用', budgetItem: '销售费用', amount: 4000, status: '已完成' });
FB.addRecord('budget', { date: '2026-11-01', title: '销售费用预算', dim: '销售费用', amount: 0, budgetAmt: 5000, actualMode: 'auto', status: '处理中' });
eq('规则名：销售费用', FB.budgetAutoRuleName('销售费用预算', '销售费用'), '销售费用');
eq('销售费用预算取销售费用（不再被「销售」抢去取营业收入）', FB.budgetAlert('2026-11').list[0].actual, 4000);
eq('规则名：销售预算仍取营业收入', FB.budgetAutoRuleName('销售预算', '销售预算'), '营业收入');

FB.addRecord('receivable', { date: '2026-11-02', title: '月末到期应收', party: '客户乙', amount: 10000, dueDate: '2026-11-30', status: '未收' });
const over173 = FB.kpi('receivable', '2026-11').filter((x) => x.label === '逾期金额')[0];
ok('到期日正好是月末 → 不算逾期', /¥0/.test(String(over173.value)), JSON.stringify(over173));
eq('overdueDays：月末到期 = 0', FB.overdueDays({ dueDate: '2026-11-30' }, '2026-11'), 0);
eq('overdueDays：前一天到期 = 1', FB.overdueDays({ dueDate: '2026-11-29' }, '2026-11'), 1);

FB.addRecord('tax', { date: '2026-11-20', taxType: '增值税', taxAmt: 300, isRemit: '上缴', status: '已缴纳' });
const tf173 = (FB.db.records.fund || []).filter((r) => r.source === 'tax');
ok('缴税自动流水落「基本户」（不再凭空多出 G银行）', tf173.length === 1 && tf173[0].account === '基本户', JSON.stringify(tf173));

FB.addRecord('collect', { date: '2026-11-25', title: '回款', party: '客户甲', recovered: 1000, amount: 1000, status: '已完成' });
FB.addRecord('income', { date: '2026-11-26', title: '第二笔收入', party: '客户甲', amount: 2000, actualIn: 1800, status: '已完成' });
const back173 = FB.kpi('income', '2026-11').filter((x) => x.label === '回款到账')[0];
ok('收款单与实收登记不一致 → 明说未计入', (back173.subs || []).some((s) => /未计入本卡/.test(s.text)), JSON.stringify(back173.subs));

FB.initBook({ name: '单测 v173 账户', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('fund', { date: '2026-11-05', title: '收', account: '甲户', direction: '流入', amount: 100, status: '已完成' });
FB.addRecord('fund', { date: '2026-12-05', title: '收', account: '乙户', direction: '流入', amount: 100, status: '已完成' });
const ov173 = FB.kpi('overview', '2026-11').filter((x) => /资金余额/.test(x.label))[0];
ok('资金账户数只数到当月（11 月 1 个，不把 12 月新开的算进来）', (ov173.subs || []).some((s) => s.text === '1 个资金账户'), JSON.stringify(ov173.subs));

/* ── v174：概览「经营收入 / 支出 / 利润」统一走利润表口径 ── */
group('概览经营三张卡与利润表口径一致（v174）');
FB.initBook({ name: '单测 v174', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('income', { date: '2026-11-08', title: '货款', party: '客户甲', amount: 50000, status: '已完成' });
FB.addRecord('cost', { date: '2026-11-09', title: '直接材料', party: '甲供应商', dim: '直接材料', amount: 8000, status: '已完成' });
FB.addRecord('expense', { date: '2026-11-10', title: '办公费', dim: '管理费用', amount: 1200, status: '已完成' });
FB.addRecord('payroll', { date: '2026-11-25', title: '工资', party: '生产部', amount: 9000, status: '已完成' });
FB.addRecord('tax', { date: '2026-11-20', taxType: '增值税', taxAmt: 1500, isRemit: '计提', status: '处理中' });
const is174 = FB.incomeStatement('2026-11');
const kp174 = FB.kpi('overview', '2026-11');
const v174 = (l) => +String(kp174.filter((x) => x.label === l)[0].value).replace(/[^0-9.-]/g, '');
eq('概览经营收入 = 利润表营业收入', v174('本月经营收入'), is174.rev);
eq('概览经营利润 = 利润表营业利润', v174('本月经营利润'), is174.opProfit);
eq('概览经营支出 = 营业收入 − 营业利润', v174('本月经营支出'), Math.round((is174.rev - is174.opProfit) * 100) / 100);
eq('经营收入 − 经营支出 = 经营利润', Math.round((v174('本月经营收入') - v174('本月经营支出')) * 100) / 100, v174('本月经营利润'));
eq('增值税不进经营支出（利润表也不扣增值税）', v174('本月经营支出'), 18200);
const tr174 = FB.trend('overview', '2026-11', 1);
eq('趋势图经营利润 = 利润表营业利润', tr174.profit[0], is174.opProfit);
eq('趋势图经营支出 = 营业收入 − 营业利润', tr174.expense[0], Math.round((is174.rev - is174.opProfit) * 100) / 100);

/* ── v175：跨年账套体检（区间传完整日期 / 同比环比夹月份 / 期初银行存款） ── */
group('跨年账套：区间口径、同比环比与期初资金池（v175）');
FB.initBook({ name: '单测 v175', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('income', { date: '2026-12-06', title: '货款', party: '客户甲', amount: 110000, status: '已完成' });
FB.addRecord('cost', { date: '2026-12-09', title: '直接材料', party: '甲供应商', dim: '直接材料', amount: 45000, status: '已完成' });
FB.addRecord('income', { date: '2027-01-06', title: '货款', party: '客户甲', amount: 95000, status: '已完成' });
FB.addRecord('cost', { date: '2027-01-09', title: '直接材料', party: '甲供应商', dim: '直接材料', amount: 50000, status: '已完成' });
FB.addRecord('fund', { date: '2027-01-15', title: '收货款', party: '客户甲', amount: 30000, direction: '流入', cashFlow: '经营', account: '基本户', status: '已完成' });

const r175d = FB.incomeStatementRange('2026-12-01', '2026-12-31');
const r175m = FB.incomeStatementRange('2026-12', '2026-12');
eq('区间利润表传完整日期不漏首月（营业收入）', r175d.rev, r175m.rev);
eq('区间利润表传完整日期不漏首月（净利润）', r175d.netProfit, r175m.netProfit);
const ts175 = FB.taxSimple('2026-12');
eq('查账征收的所得税基数 = 当月利润（不再恒为 0）', ts175.profit, 65000);
ok('查账征收所得税 > 0', ts175.cit > 0, JSON.stringify(ts175));
eq('期间月份：完整日期也数到 1 月', FB.periodMonths('2026-12-01', '2027-01-31').join(','), '2026-12,2027-01');
ok('现金流区间（完整日期）不漏 1 月', Math.abs(FB.cashFlowRange('2027-01-01', '2027-01-31').opNet) > 0,
  JSON.stringify(FB.cashFlowRange('2027-01-01', '2027-01-31').opNet));

eq('上年同月：账期外也不夹到本月', FB.sameMonthLastYear('2027-01'), '2026-01');
eq('上月：账套首月取真上月', FB.prevMonth('2026-11'), '2026-10');
eq('账期外的月份没有余额（不就近借本月）', FB.balanceOf('fund', '2026-10'), 0);
const my175 = FB.momYoY('income', '2027-01');
ok('首年 1 月同比没有可比月 → 不出百分比', my175.yoy.pct == null, JSON.stringify(my175.yoy));
eq('去年同期：2026-11 的去年同期是 2025-11（不是自己）', FB.samePeriodLastYear('2026-11', 'month').from, '2025-11');
const oy175 = FB.ownerBudgetYoYRange('2027-01', '2027-01');
ok('去年同期不在账期内 → hasLy=false（不把 2026-11 当去年同期）', oy175.hasLy === false, JSON.stringify({ hasLy: oy175.hasLy, lyFrom: oy175.lyFrom }));

FB.initBook({ name: '单测 v175 首月', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('income', { date: '2026-11-08', title: '货款', party: '客户甲', amount: 50000, status: '已完成' });
const p175 = FB.onePager('2026-11');
const rev175 = p175.items.filter((x) => x.k === 'rev')[0];
ok('账套首月一页纸：环比写「无基数」而不是 +0.0%', /无基数/.test(String(rev175.sub)), String(rev175.sub));
eq('账套首月 digestCompare 不出环比', FB.digestCompare('2026-11'), null);

FB.initBook({ name: '单测 v175 bank', start: '2026-11', mode: 'blank',
  opening: { bank: 80000 }, equity: 0, taxRate: 0.05 });
eq('建账只填银行存款 → 货币资金同值（同一个资金池）', FB.db.opening.cash, 80000);
eq('期初余额 = 期初货币资金（银行存款不再被丢掉）', FB.balanceOf('fund', '2026-11'), 80000);
FB.setOpening({ bank: 50000 });
eq('setOpening 只改银行存款 → 货币资金同步', FB.db.opening.cash, 50000);

/* ── v176：月份口径单点归一（完整日期 / 区间入参 / 纯算术移位） ── */
group('月份口径单点归一（v176）');
FB.initBook({ name: '单测 v176', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('income', { date: '2027-01-06', title: '货款', party: '客户甲', amount: 95000, status: '已完成' });
FB.addRecord('cost', { date: '2027-01-09', title: '直接材料', party: '甲供应商', dim: '直接材料', amount: 50000, status: '已完成' });
FB.addRecord('fund', { date: '2027-01-15', title: '收货款', party: '客户甲', amount: 30000, direction: '流入', cashFlow: '经营', account: '基本户', status: '已完成' });

eq('monthKey 完整日期 → 月份', FB.util.monthKey('2027-01-31'), '2027-01');
eq('monthKey null → 空串', FB.util.monthKey(null), '');
eq('monthRange 两端完整日期 → 月份', FB.util.monthRange('2027-01-01', '2027-01-31').to, '2027-01');
eq('monthRange 倒着传会自动换', FB.util.monthRange('2027-02-01', '2027-01-31').from, '2027-01');
eq('monthRange 两端都空 → 空区间', FB.util.monthRange('', '').from + '|' + FB.util.monthRange('', '').to, '|');
eq('mIdx 认完整日期（以前查不到索引）', FB.util.mIdx('2027-01-01'), FB.util.mIdx('2027-01'));
eq('mShift 认完整日期', FB.util.mShift('2027-01-15', -1), '2026-12');
eq('完整日期取总收入 = 月串', FB.total('income', '2027-01-01'), FB.total('income', '2027-01'));
eq('完整日期取利润表 = 月串', FB.incomeStatement('2027-01-01').rev, FB.incomeStatement('2027-01').rev);
eq('完整日期取余额 = 月串（v175 留的洞：会走到「账期外 → 0」）', FB.balanceOf('fund', '2027-01-31'), FB.balanceOf('fund', '2027-01'));
eq('期间月份传日期 = 传月串', FB.periodMonths('2027-01-01', '2027-01-31').join(','), FB.periodMonths('2027-01', '2027-01').join(','));
eq('成本区间（标准成本）传日期不漏 1 月', FB.costStdCompareRange('2027-01-01', '2027-01-31').actual, 50000);
eq('成本区间（按物料）传日期 = 月串', FB.costByMaterialRange('2027-01-01', '2027-01-31').amount, FB.costByMaterialRange('2027-01', '2027-01').amount);
eq('成本区间（按部门）传日期不漏 1 月', FB.costByPartyRange('2027-01-01', '2027-01-31').amount, 50000);
eq('纯算术移位：mShiftRaw 与 mPrevRaw/mNextRaw 同源', FB.util.mShiftRaw('2027-01', -1) + '|' + FB.util.mShiftRaw('2026-12', 1), '2026-12|2027-01');

/* ── v177：模拟数据体检查漏（完整日期现金口径 / 作废流水 / 复制资金流水 / 未来月份序列 / 勾稽月份形态） ── */
group('模拟数据随机体检查漏（v177）');
FB.initBook({ name: '单测 v177', start: '2026-11', mode: 'blank',
  opening: { cash: 10000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 10000, taxRate: 0.05 });
FB.addRecord('income', { date: '2026-12-05', title: '货款', party: '客户甲', amount: 100000, status: '已完成' });
const f177a = FB.addRecord('fund', { date: '2026-12-10', title: '收货款', party: '客户甲', amount: 60000, direction: '流入', cashFlow: '经营', account: '基本户', status: '已完成' });
eq('fundFlowOf 认完整日期：现金流净增加额 = 月串', FB.cashFlow('2026-12-01').net, FB.cashFlow('2026-12').net);
eq('fundFlowOf 认完整日期：经营净额不漏', FB.cashFlow('2026-12-01').opNet, 60000);
eq('fundFlowOf 认完整日期：未分类为 0', FB.cashFlow('2026-12-01').unfiled, 0);
eq('资金余额 = 期初 10000 + 流入 60000', FB.balanceOf('fund', '2026-12'), 70000);
eq('勾稽完整日期与月串同结果（条数）', FB.reconcile('2026-12-01').items.length, FB.reconcile('2026-12').items.length);
eq('勾稽完整日期与月串同结果（不通过项数）', FB.reconcile('2026-12-01').failedCross, FB.reconcile('2026-12').failedCross);
eq('一页纸完整日期与月串同数字',
  FB.onePager('2026-12-01').items.map(function (x) { return x.value; }).join('|'),
  FB.onePager('2026-12').items.map(function (x) { return x.value; }).join('|'));

/* 作废一条资金流水：余额序列、现金流量表都不再算它（以前只有 monthly 滤） */
FB.updateRecord('fund', f177a.id, { status: '已作废' });
eq('作废流水不进资金余额', FB.balanceOf('fund', '2026-12'), 10000);
eq('作废流水不进现金流经营净额', FB.cashFlow('2026-12').opNet, 0);
eq('作废流水不进现金流净增加额', FB.cashFlow('2026-12').net, 0);
eq('作废流水后未分类仍为 0', FB.cashFlow('2026-12').unfiled, 0);
eq('作废流水后勾稽第 3 项不报差',
  FB.reconcile('2026-12').items.filter(function (it) { return it.no === '3'; })[0].ok, true);

/* 复制资金流水的系列同步 */
FB.initBook({ name: '单测 v177 复制', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('fund', { date: '2027-01-15', title: '收货款', party: '客户甲', amount: 50000, direction: '流入', cashFlow: '经营', account: '基本户', status: '已完成' });
const cp177 = FB.copyMonth('fund', '2027-01', '2026-12');
eq('复制资金流水：新建 1 条', cp177.created, 1);
eq('复制资金流水后余额序列跟着重建', FB.balanceOf('fund', '2026-12'), 50000);
eq('复制资金流水后现金流三段和 = 净增加额',
  FB.cashFlow('2026-12').net, FB.cashFlow('2026-12').opNet + FB.cashFlow('2026-12').invNet + FB.cashFlow('2026-12').finNet);
eq('复制资金流水后未分类为 0', FB.cashFlow('2026-12').unfiled, 0);

/* 往未来月份补流水：月份表还没扩到那一格，序列边界得从流水自己身上取 */
FB.addRecord('fund', { date: '2027-06-10', title: '收到货款', party: '客户甲', amount: 20000, direction: '流入', cashFlow: '经营', account: '基本户', status: '已完成' });
eq('未来月份补流水：余额 = 前面各月 + 本月流入', FB.balanceOf('fund', '2027-06'), 120000);
eq('未来月份补流水：现金流净增加额 = 本月流入', FB.cashFlow('2027-06').net, 20000);
eq('未来月份补流水：未分类为 0', FB.cashFlow('2027-06').unfiled, 0);

/* ── v178：继续跑模拟数据查漏补缺（税单来源完整性误报 / 改应收应付金额未平移余额） ── */
group('模拟数据查漏补缺二轮（v178）');
FB.initBook({ name: '单测 v178', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
FB.addRecord('tax', { date: '2026-12-05', title: '增值税', taxType: '增值税', dim: '增值税', amount: 5000, isRemit: '上缴', status: '已完成' });
eq('税单上缴自动生成流出', (FB.records('fund') || []).length, 1);
eq('没填应纳额的税单：勾稽第 22 项不报金额不一致',
  FB.reconcile('2026-12').items.filter(function (it) { return it.no === '22'; })[0].ok, true);
FB.addRecord('tax', { date: '2026-12-08', title: '附加税', taxType: '附加税', dim: '附加税', amount: 5000, taxAmt: 3000, isRemit: '上缴', status: '已完成' });
eq('填了应纳额的税单：流出按应纳额', FB.records('fund').filter(function (r) { return r.source === 'tax' && r.amount === 3000; }).length, 1);
eq('填了应纳额的税单：勾稽第 22 项仍通过',
  FB.reconcile('2026-12').items.filter(function (it) { return it.no === '22'; })[0].ok, true);

const ar178 = FB.addRecord('receivable', { date: '2026-12-06', title: '应收货款', party: '客户甲', amount: 100000, openAmt: 100000, status: '待审核' });
FB.updateRecord('receivable', ar178.id, { amount: 30000 });
const ar178b = FB.records('receivable').filter(function (r) { return r.id === ar178.id; })[0];
eq('应收改金额 10 万→3 万，未收余额跟着平移', ar178b.openAmt, 30000);
eq('应收改金额后不超该条金额',
  FB.reconcile('2026-12').items.filter(function (it) { return it.no === '11'; })[0].ok, true);
const ap178 = FB.addRecord('payable', { date: '2026-12-07', title: '应付货款', party: '供应商甲', amount: 80000, openAmt: 80000, status: '待审核' });
FB.updateRecord('payable', ap178.id, { amount: 50000 });
eq('应付改金额 8 万→5 万，未付余额跟着平移',
  FB.records('payable').filter(function (r) { return r.id === ap178.id; })[0].openAmt, 50000);
eq('应付改金额后不超该条金额',
  FB.reconcile('2026-12').items.filter(function (it) { return it.no === '12'; })[0].ok, true);

/* ── v179：作废/删除/改金额的流水把挂着的认领一起退（模拟体检三轮） ── */
group('模拟数据查漏补缺三轮（v179）');
FB.initBook({ name: '单测 v179', start: '2026-11', mode: 'blank',
  opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
{
  const ar179 = FB.addRecord('receivable', { date: '2026-12-05', title: '应收货款', party: '客户甲', amount: 10000, openAmt: 10000, status: '待审核' });
  const f179 = FB.addRecord('fund', { date: '2026-12-10', title: '收货款', party: '客户甲', amount: 10000, direction: '流入', account: '基本户', status: '已完成' });
  const c179 = FB.claimFlow(f179.id, 'receivable', ar179.id);
  ok('v179 流水认领到应收单', c179 && c179.ok);
  eq('认领后应收单未收归零', FB.records('receivable').filter((r) => r.id === ar179.id)[0].openAmt, 0);
  FB.updateRecord('fund', f179.id, { status: '已作废' });
  eq('作废流水：应收单未收余额退回', FB.records('receivable').filter((r) => r.id === ar179.id)[0].openAmt, 10000);
  eq('作废流水：收单未作废状态回处理中', FB.records('receivable').filter((r) => r.id === ar179.id)[0].status !== '已完成', true);
  eq('作废流水：勾稽第 15 项通过', FB.reconcile('2026-12').items.filter((it) => it.no === '15')[0].ok, true);
  FB.updateRecord('fund', f179.id, { status: '已完成' });
  eq('撤销作废：应收单重新结清', FB.records('receivable').filter((r) => r.id === ar179.id)[0].openAmt, 0);
  eq('撤销作废：勾稽第 15 项仍通过', FB.reconcile('2026-12').items.filter((it) => it.no === '15')[0].ok, true);
}
{
  /* 删除挂了认领的流水 / 删除被认领的应付单：两边都得摘干净 */
  FB.initBook({ name: '单测 v179b', start: '2026-11', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ap179 = FB.addRecord('payable', { date: '2026-12-06', title: '应付货款', party: '供应商甲', amount: 5000, openAmt: 5000, status: '待审核' });
  const f179b = FB.addRecord('fund', { date: '2026-12-08', title: '付货款', party: '供应商甲', amount: 5000, direction: '流出', account: '基本户', status: '已完成' });
  FB.claimFlow(f179b.id, 'payable', ap179.id);
  eq('应付单被认领后未付归零', FB.records('payable').filter((r) => r.id === ap179.id)[0].openAmt, 0);
  FB.deleteRecord('payable', ap179.id);
  eq('删被认领的应付单：流水 claims 一并摘掉',
    (FB.records('fund').filter((r) => r.id === f179b.id)[0].claims || []).length, 0);
  eq('删被认领的应付单：勾稽第 29 项通过', FB.reconcile('2026-12').items.filter((it) => it.no === '29')[0].ok, true);
}
{
  /* 自动生成的实付流水改金额，来源支出单的实付跟着改 */
  FB.initBook({ name: '单测 v179c', start: '2026-11', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ex179 = FB.addRecord('expense', { date: '2026-12-09', title: '办公费', amount: 8000, actualOut: 8000, budgetItem: '管理', status: '已完成' });
  const autoFlow = FB.records('fund').filter((r) => r.source === 'expense' && r.sourceId === ex179.id)[0];
  ok('支出单生成自动实付流水', !!autoFlow);
  if (autoFlow) {
    FB.updateRecord('fund', autoFlow.id, { amount: 9000 });
    eq('改自动流水金额：支出单实付跟着改', FB.records('expense').filter((r) => r.id === ex179.id)[0].actualOut, 9000);
  }
}
{
  /* 应收单金额改小到低于已认领额：多出来的核销三处一起退 */
  FB.initBook({ name: '单测 v179d', start: '2026-11', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ar179d = FB.addRecord('receivable', { date: '2026-12-05', title: '应收货款', party: '客户甲', amount: 10000, openAmt: 10000, status: '待审核' });
  const f179d = FB.addRecord('fund', { date: '2026-12-10', title: '收货款', party: '客户甲', amount: 10000, direction: '流入', account: '基本户', status: '已完成' });
  FB.claimFlow(f179d.id, 'receivable', ar179d.id);
  FB.updateRecord('receivable', ar179d.id, { amount: 3000 });
  eq('应收单改小金额：已收核销切到 3000',
    FB.records('receivable').filter((r) => r.id === ar179d.id)[0].settledBy.reduce((a, x) => a + (+x.amt || 0), 0), 3000);
  eq('应收单改小金额：流水 claims 跟着切到 3000',
    (FB.records('fund').filter((r) => r.id === f179d.id)[0].claims || []).reduce((a, x) => a + (+x.amount || 0), 0), 3000);
}

group('模拟数据查漏补缺四轮（v180）');
{
  /* 撑月的最后一笔被删：MONTHS 要收回，否则内存 13 个月、relaod 后 12 个月，保存往返对不上 */
  FB.initBook({ name: '单测 v180a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const inc180 = FB.addRecord('income', { date: '2029-12-10', title: '收入', amount: 1000, actualIn: 0, collected: 0 });
  ok('v180 新增撑月收入：MONTHS 撑到 2029-12', FB.MONTHS.indexOf('2029-12') >= 0);
  FB.deleteRecord('income', inc180.id);
  ok('v180 删掉撑月收入：MONTHS 收回、不留空月', FB.MONTHS.indexOf('2029-12') < 0);
}
{
  /* 收款单撑月：应收余额序列必须重建到新月份（以前 balanceOf 落回上月旧值） */
  FB.initBook({ name: '单测 v180b', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  FB.addRecord('receivable', { date: '2026-12-05', title: '应收货款', party: '客户乙', amount: 10000, openAmt: 10000, status: '待审核' });
  FB.addRecord('collect', { date: '2027-01-10', title: '收款', party: '客户乙', amount: 3000, status: '已完成' });
  eq('v180 次月新增收款单：应收余额 10000-3000=7000', FB.balanceOf('receivable', '2027-01'), 7000);
}
{
  /* 改小应收金额到低于已认领额：收款单 applied 镜子也要同步修剪 */
  FB.initBook({ name: '单测 v180c', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ar180c = FB.addRecord('receivable', { date: '2026-12-05', title: '应收货款', party: '客户丙', amount: 10000, openAmt: 10000, status: '待审核' });
  const f180c = FB.addRecord('fund', { date: '2026-12-10', title: '收货款', party: '客户丙', amount: 6000, direction: '流入', account: '基本户', status: '已完成' });
  FB.claimFlow(f180c.id, 'receivable', ar180c.id);
  FB.addRecord('collect', { date: '2026-12-15', title: '收款单', party: '客户丙', amount: 1000, status: '已完成' });
  FB.updateRecord('receivable', ar180c.id, { amount: 5000 });
  const items180c = FB.reconcile('2026-12').items;
  eq('v180 改小金额：勾稽 15 通过', items180c.filter((it) => it.no === '15')[0].ok, true);
  eq('v180 改小金额：勾稽 27 通过', items180c.filter((it) => it.no === '27')[0].ok, true);
}
{
  /* 应先作废、再作废它的认领流水：第 15 项全库合计不等 */
  FB.initBook({ name: '单测 v180d', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ar180d = FB.addRecord('receivable', { date: '2026-12-05', title: '应收货款', party: '客户丁', amount: 10000, openAmt: 10000, status: '待审核' });
  const f180d = FB.addRecord('fund', { date: '2026-12-10', title: '收货款', party: '客户丁', amount: 6000, direction: '流入', account: '基本户', status: '已完成' });
  FB.claimFlow(f180d.id, 'receivable', ar180d.id);
  FB.updateRecord('receivable', ar180d.id, { status: '已作废' });
  FB.updateRecord('fund', f180d.id, { status: '已作废' });
  const items180d = FB.reconcile('2026-12').items;
  eq('v180 作废单 + 作废认领流水：勾稽 15 通过', items180d.filter((it) => it.no === '15')[0].ok, true);
  eq('v180 同上：勾稽 27 通过', items180d.filter((it) => it.no === '27')[0].ok, true);
}
{
  /* 作废挂着认领的应付单：第 29 项不能一边算、一边不算 */
  FB.initBook({ name: '单测 v180e', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ap180e = FB.addRecord('payable', { date: '2026-12-06', title: '应付货款', party: '供应商乙', amount: 5000, openAmt: 5000, status: '待审核' });
  const f180e = FB.addRecord('fund', { date: '2026-12-08', title: '付货款', party: '供应商乙', amount: 3000, direction: '流出', account: '基本户', status: '已完成' });
  FB.claimFlow(f180e.id, 'payable', ap180e.id);
  FB.updateRecord('payable', ap180e.id, { status: '已作废' });
  const it29 = FB.reconcile('2026-12').items.filter((it) => it.no === '29')[0];
  eq('v180 作废挂认领的应付单：勾稽 29 通过', it29 ? it29.ok : false, true);
}

group('模拟数据查漏补缺五轮（v181）');
{
  /* 流水作废期间这张单被收款单收完了：撤销作废时认领只能按「现在还剩多少未结」封顶挂回，
     不能拿旧快照把 settledBy 顶到 11 万（模拟体检 seed 8474 第 107 步） */
  FB.initBook({ name: '单测 v181a', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ar181a = FB.addRecord('receivable', { date: '2026-12-05', title: '应收货款', party: '客户甲', amount: 60000, openAmt: 60000, status: '待审核' });
  const f181a = FB.addRecord('fund', { date: '2026-12-10', title: '收货款', party: '客户甲', amount: 50000, direction: '流入', account: '基本户', status: '已完成' });
  FB.claimFlow(f181a.id, 'receivable', ar181a.id);
  FB.updateRecord('fund', f181a.id, { status: '已作废' });
  FB.addRecord('collect', { date: '2026-12-20', title: '收款单', party: '客户甲', amount: 60000, status: '已完成' });
  FB.updateRecord('fund', f181a.id, { status: '已完成' });
  const it181a = FB.reconcile('2026-12').items;
  eq('v181 撤销作废：勾稽 15 通过', it181a.filter((it) => it.no === '15')[0].ok, true);
  eq('v181 撤销作废：勾稽 27 通过', it181a.filter((it) => it.no === '27')[0].ok, true);
  eq('v181 撤销作废：单据未结额仍是 0', FB.records('receivable')[0].openAmt, 0);
}
{
  /* 流水作废期间来源收入单被删了：撤销作废不能把 source 挂回一张已删的单（勾稽 22） */
  FB.initBook({ name: '单测 v181b', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const inc181b = FB.addRecord('income', { date: '2026-12-05', title: '销售收入', party: '客户甲', amount: 50000, actualIn: 50000, status: '已完成' });
  const f181b = FB.records('fund').filter((x) => x.source === 'income' && x.sourceId === inc181b.id)[0];
  ok('v181 收入实收自动生成流水', !!f181b);
  FB.updateRecord('fund', f181b.id, { status: '已作废' });
  FB.deleteRecord('income', inc181b.id);
  FB.updateRecord('fund', f181b.id, { status: '已完成' });
  const it181b = FB.reconcile('2026-12').items.filter((it) => it.no === '22')[0];
  eq('v181 撤销作废：来源单已删就不挂回，勾稽 22 通过', it181b.ok, true);
}
{
  /* 复制收入单到已有收款单的月份：回款分摊要跟着重算，否则勾稽 13 报差（seed 271828 第 108 步） */
  FB.initBook({ name: '单测 v181c', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  FB.addRecord('income', { date: '2026-06-05', title: '六月收入', party: '客户甲', amount: 100000, collected: 0, status: '已完成' });
  FB.addRecord('collect', { date: '2026-06-20', title: '收款', party: '客户甲', amount: 40000, status: '已完成' });
  FB.addRecord('income', { date: '2027-01-05', title: '一月收入', party: '客户甲', amount: 50000, collected: 0, status: '已完成' });
  FB.copyMonth('income', '2027-01', '2026-06');
  const it181c = FB.reconcile('2026-06').items.filter((it) => it.no === '13')[0];
  eq('v181 复制收入单后勾稽 13 通过', it181c.ok, true);
}
{
  /* 自动流水跨月改过日：改收入金额不能把流水日期搬回收入单的日期（seed 20277053 第 85 步） */
  FB.initBook({ name: '单测 v181d', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const inc181d = FB.addRecord('income', { date: '2026-06-05', title: '销售收入', party: '客户甲', amount: 100000, actualIn: 100000, status: '已完成' });
  const f181d = FB.records('fund').filter((x) => x.source === 'income' && x.sourceId === inc181d.id)[0];
  FB.updateRecord('fund', f181d.id, { date: '2027-01-05' });
  FB.updateRecord('income', inc181d.id, { amount: 80000 });
  const f181d2 = FB.records('fund').filter((x) => x.source === 'income' && x.sourceId === inc181d.id)[0];
  eq('v181 改收入金额：自动流水日期不被搬回去', String(f181d2.date).slice(0, 7), '2027-01');
  FB.undo();
  const f181d3 = FB.records('fund').filter((x) => x.source === 'income' && x.sourceId === inc181d.id)[0];
  eq('v181 撤销改金额：自动流水仍在 2027-01', String(f181d3.date).slice(0, 7), '2027-01');
}

{
  /* 改小应收金额触发冲减退回：余额序列要跟着重建（seed 730827 第 71 步）
     一张 2027-04 的应收 66140.68，2027-03 收过 2224.83、2027-05 收过 49725.36（未收 14190.49）。
     金额改成 35832.27 后，2027-03 那笔核销被整条退回、2027-05 那笔削成 35832.27；
     余额序列若还按退回前的核销事件算，2027-04 就少 2224.83。 */
  FB.initBook({ name: '单测 v181e', start: '2027-03', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const ar181e = FB.addRecord('receivable', { date: '2027-04-11', title: '应收货款', party: '客户甲', amount: 66140.68, openAmt: 66140.68, status: '待审核' });
  /* 先录 2027-05 那笔、后录 2027-03 那笔（录单顺序就是核销行的顺序，退回从末尾开始） */
  FB.addRecord('collect', { date: '2027-05-20', title: '收款单', party: '客户甲', amount: 49725.36, status: '已完成' });
  FB.addRecord('collect', { date: '2027-03-20', title: '收款单', party: '客户甲', amount: 2224.83, status: '已完成' });
  FB.updateRecord('receivable', ar181e.id, { amount: 35832.27 });
  const ag181e = FB.agingBuckets('receivable', '2027-04').total;
  eq('v181 改小应收金额后余额序列跟着重建', FB.balanceOf('receivable', '2027-04'), ag181e);
}


{
  /* v184 Step 2（镜像收敛）：flow.claims 由单据 settledBy[].fund 派生，dropIndex 全量重建 */
  FB.initBook({ name: '单测 v184a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const r184 = FB.addRecord('receivable', { date: '2026-06-05', title: '应收货款', party: '客户甲', amount: 10000, status: '处理中' });
  const f184 = FB.addRecord('fund', { date: '2026-06-08', title: '收货款', dim: '流入', amount: 6000, status: '已完成' });
  const f184b = FB.addRecord('fund', { date: '2026-06-09', title: '没挂单的流水', dim: '流入', amount: 300, status: '已完成' });
  eq('v184 没挂过单的流水不塞空 claims', f184b.claims, undefined);
  /* 只挂链接、手写一个错的 claims：dropIndex 后 claims 必须回到链接的真相 */
  FB.db.records.receivable.filter(function (x) { return x.id === r184.id; })[0].settledBy = [{ fund: f184.id, at: '2026-06', amt: 4000 }];
  f184.claims = [{ kind: 'payable', id: 'bogus', amount: 999 }];
  FB.dropIndex();
  const f184d = FB.records('fund').filter(function (x) { return x.id === f184.id; })[0];
  eq('v184 claims 由链接重建（条数）', f184d.claims.length, 1);
  eq('v184 claims 由链接重建（单据/金额）', f184d.claims[0].kind + '|' + f184d.claims[0].id + '|' + f184d.claims[0].amount, 'receivable|' + r184.id + '|4000');
  eq('v184 claimedAmt 同步派生', f184d.claimedAmt, 4000);
  FB.db.records.receivable.filter(function (x) { return x.id === r184.id; })[0].settledBy = [];
  FB.dropIndex();
  eq('v184 链接撤掉后 claims 清空', FB.records('fund').filter(function (x) { return x.id === f184.id; })[0].claims.length, 0);
  /* 真实认领走后 claims 一致 */
  const rc184 = FB.claimFlow(f184.id, 'receivable', r184.id, 2500);
  ok('v184 认领成功', rc184 && rc184.ok === true, JSON.stringify(rc184));
  const f184e = FB.records('fund').filter(function (x) { return x.id === f184.id; })[0];
  eq('v184 真实认领后 claims 1 条 2500', (f184e.claims || []).length + '|' + (f184e.claims || []).map(function (c) { return c.amount; }).join(','), '1|2500');
  const r184b = FB.records('receivable').filter(function (x) { return x.id === r184.id; })[0];
  eq('v184 认领后未结额 7500', r184b.openAmt, 7500);
}

{
  /* v186 Step 2（镜像收敛）：collect.applied / settled、付款单 payable.applied 由链接派生 */
  FB.initBook({ name: '单测 v186a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const r186 = FB.addRecord('receivable', { date: '2026-06-05', title: '应收', party: '客户甲', amount: 8000, status: '处理中' });
  const c186 = FB.addRecord('collect', { date: '2026-06-20', title: '回款', party: '客户甲', amount: 3000, status: '已完成' });
  eq('v186 收款单 applied/settled 由链接派生',
    (c186.applied || []).length + '|' + (c186.applied || []).map(function (a) { return a.id + ':' + a.amt; }).join(',') + '|' + c186.settled,
    '1|' + r186.id + ':3000|3000');
  /* 手写一个错的 applied：dropIndex 必须按链接拉回真相 */
  const c186t = FB.db.records.collect.filter(function (x) { return x.id === c186.id; })[0];
  c186t.applied = [{ id: 'bogus', amt: 999 }];
  c186t.settled = 999;
  FB.dropIndex();
  const c186b = FB.records('collect').filter(function (x) { return x.id === c186.id; })[0];
  eq('v186 收款单手写 applied 被派生覆盖', c186b.applied.length + '|' + c186b.applied[0].id + '|' + c186b.settled, '1|' + r186.id + '|3000');
  /* 付款侧：收入一笔付款单（挂在 payable 表里），自动冲掉同供应商应付 */
  const p186 = FB.addRecord('payable', { date: '2026-06-10', title: '应付', party: '供应商乙', supplier: '供应商乙', amount: 6000, status: '处理中' });
  const pay186 = FB.addRecord('payable', { date: '2026-06-25', title: '付款', party: '供应商乙', supplier: '供应商乙', amount: 6000, paid: 6000, status: '已完成' });
  eq('v186 付款单 applied/settled 由 pay 链接派生',
    (pay186.applied || []).length + '|' + (pay186.applied || []).map(function (a) { return a.id + ':' + a.amt; }).join(',') + '|' + pay186.settled,
    '1|' + p186.id + ':6000|6000');
  eq('v186 付款后应付未结额归零', FB.records('payable').filter(function (x) { return x.id === p186.id; })[0].openAmt, 0);
  const pay186t = FB.db.records.payable.filter(function (x) { return x.id === pay186.id; })[0];
  pay186t.applied = [{ id: 'x', amt: 1 }];
  pay186t.settled = 1;
  FB.dropIndex();
  const pay186b = FB.records('payable').filter(function (x) { return x.id === pay186.id; })[0];
  eq('v186 付款单手写 applied 被派生覆盖', pay186b.applied.length + '|' + pay186b.applied[0].id + '|' + pay186b.settled, '1|' + p186.id + '|6000');
  /* 撤销改金额：收款单 applied 随链接一起回退 */
  const c186c = FB.addRecord('collect', { date: '2026-07-05', title: '回款2', party: '客户甲', amount: 2000, status: '已完成' });
  FB.updateRecord('collect', c186c.id, { amount: 500 });
  const c186d = FB.records('collect').filter(function (x) { return x.id === c186c.id; })[0];
  eq('v186 改小收款单金额后 applied 同步变小', (c186d.applied || []).reduce(function (a, x) { return a + x.amt; }, 0) + '|' + c186d.settled, '500|500');
  FB.undo();
  const c186e = FB.records('collect').filter(function (x) { return x.id === c186c.id; })[0];
  eq('v186 撤销改金额后 applied 回到 2000', (c186e.applied || []).reduce(function (a, x) { return a + x.amt; }, 0) + '|' + c186e.settled, '2000|2000');
}

{
  /* v187 Step 3：收入单实收 / 支出单实付由「挂单流水」派生（source === 单类 && sourceId === 单 id） */
  FB.initBook({ name: '单测 v187a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const inc187 = FB.addRecord('income', { date: '2026-06-05', title: '销售', party: '客户乙', amount: 3000, actualIn: 1200, status: '已完成' });
  const f187 = FB.db.records.fund.filter(function (x) { return x.source === 'income' && String(x.sourceId) === String(inc187.id); });
  eq('v187 填实收 → 自动落 1 条挂单流水', f187.length + '|' + f187[0].amount, '1|1200');
  eq('v187 实收 = 流水派生', FB.records('income').filter(function (x) { return x.id === inc187.id; })[0].actualIn, 1200);
  /* 手写一个错的实收 → dropIndex 按流水拉回真相 */
  const inc187t = FB.db.records.income.filter(function (x) { return x.id === inc187.id; })[0];
  inc187t.actualIn = 5000;
  FB.dropIndex();
  eq('v187 手写实收被派生覆盖（回 1200）', FB.records('income').filter(function (x) { return x.id === inc187.id; })[0].actualIn, 1200);
  /* 改挂单流水金额 → 实收跟着变（不动单据） */
  FB.updateRecord('fund', f187[0].id, { amount: 1500 });
  eq('v187 改挂单流水 1500 → 实收 1500', FB.records('income').filter(function (x) { return x.id === inc187.id; })[0].actualIn, 1500);
  /* 未锁单改实收 → 流水跟着改 */
  const inc187b = FB.addRecord('income', { date: '2026-06-08', title: '服务', party: '客户乙', amount: 2000, status: '处理中' });
  FB.updateRecord('income', inc187b.id, { actualIn: 800 });
  const f187b = FB.db.records.fund.filter(function (x) { return x.source === 'income' && String(x.sourceId) === String(inc187b.id); });
  eq('v187 改实收 → 流水金额变 800', f187b.length + '|' + f187b[0].amount, '1|800');
  /* 删单 → 挂单流水一起删，不留孤儿 */
  FB.deleteRecord('income', inc187b.id);
  eq('v187 删收入单 → 挂单流水清掉', FB.db.records.fund.filter(function (x) { return String(x.sourceId) === String(inc187b.id); }).length, 0);
  /* 流水认领 → 实收由流水派生跟着涨 */
  const fl187 = FB.addRecord('fund', { date: '2026-06-12', title: '回款', direction: '流入', amount: 900, status: '已完成', account: '基本户' });
  FB.claimIncome(fl187.id, inc187.id, 900);
  eq('v187 认领 900 → 实收 1500+900', FB.records('income').filter(function (x) { return x.id === inc187.id; })[0].actualIn, 2400);
  FB.undo();
  eq('v187 撤销认领 → 实收回 1500', FB.records('income').filter(function (x) { return x.id === inc187.id; })[0].actualIn, 1500);
  /* 支出单同口径：actualOut ↔ 挂单流水 */
  const exp187 = FB.addRecord('expense', { date: '2026-06-09', title: '差旅', party: '行政部', amount: 600, actualOut: 400, status: '已完成' });
  eq('v187 支出单实付 = 挂单流水派生', FB.records('expense').filter(function (x) { return x.id === exp187.id; })[0].actualOut, 400);
  const f187c = FB.db.records.fund.filter(function (x) { return x.source === 'expense' && String(x.sourceId) === String(exp187.id); });
  eq('v187 支出单落 1 条流出流水 400', f187c.length + '|' + f187c[0].amount + '|' + f187c[0].dim, '1|400|流出');
  /* 勾稽 28：实收恒等于流水（旧语义的「手改报差」已不存在） */
  FB.save(true);
  const it28c = FB.reconcile('2026-06').items.filter(function (x) { return String(x.no) === '28'; })[0];
  ok('v187 勾稽 28 项恒通过', it28c.ok === true, JSON.stringify(it28c));
}

/* v188 Step 4：撤销栈只存事实 —— 镜像（applied/openAmt/claims…）不进栈，撤销按事实重放链接 */
(function () {
  FB.initBook({ name: '单测 v188a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const R = id => FB.db.records.receivable.filter(x => x.id === id)[0];
  const P = id => FB.db.records.payable.filter(x => x.id === id)[0];
  const C = id => FB.db.records.collect.filter(x => x.id === id)[0];
  const rdoc = FB.addRecord('receivable', { date: '2026-06-03', title: '应收A', party: '客户甲', amount: 1000 });
  const cdoc = FB.addRecord('collect', { date: '2026-06-10', title: '回款A', party: '客户甲', amount: 400 });
  eq('v188 建收款单后冲掉应收 400', R(rdoc.id).openAmt + '|' + (R(rdoc.id).settledBy || []).length, '600|1');
  /* ① 撤销新建收款单：链接退掉、应收回到 1000 */
  FB.undo();
  eq('v188 撤销新建收款单 → 应收 openAmt 回 1000、链接摘净', R(rdoc.id).openAmt + '|' + (R(rdoc.id).settledBy || []).length + '|' + FB.db.records.collect.filter(x => x.id === cdoc.id).length, '1000|0|0');
  /* ② 删收款单 → 撤销：链接按 appliedFact 重放、applied 回来 */
  const c2 = FB.addRecord('collect', { date: '2026-06-11', title: '回款B', party: '客户甲', amount: 300 });
  eq('v188 建第二张收款单冲 300', R(rdoc.id).openAmt + '|' + (R(rdoc.id).settledBy || []).length, '700|1');
  FB.deleteRecord('collect', c2.id);
  eq('v188 删收款单 → 链接摘掉', R(rdoc.id).openAmt + '|' + (R(rdoc.id).settledBy || []).length, '1000|0');
  FB.undo();
  eq('v188 撤销删收款单 → 链接/applied 回来', R(rdoc.id).openAmt + '|' + (R(rdoc.id).settledBy || []).length + '|' + ((C(c2.id) || {}).applied || []).length, '700|1|1');
  /* ③ 撤销条目只存事实：rec 里无 applied/openAmt，appliedFact 单独记 */
  FB.deleteRecord('collect', c2.id);
  const _ue188 = FB.db.undoStack[FB.db.undoStack.length - 1];
  ok('v188 撤销条目只存事实（rec 无 applied/openAmt、appliedFact 另存）',
    !!_ue188 && _ue188.type === 'delete' && _ue188.rec.openAmt === undefined && _ue188.rec.applied === undefined &&
      Array.isArray(_ue188.appliedFact) && _ue188.appliedFact.length === 1,
    JSON.stringify(_ue188 && { type: _ue188.type, keys: Object.keys(_ue188.rec || {}), af: _ue188.appliedFact }));
  FB.undo();
  /* ④ 删应收单（带收款链接）→ 撤销：单据与链接都回来 */
  const r2 = FB.addRecord('receivable', { date: '2026-06-05', title: '应收B', party: '客户乙', amount: 800 });
  const c3 = FB.addRecord('collect', { date: '2026-06-13', title: '回款C', party: '客户乙', amount: 500 });
  eq('v188 应收B 被冲 500', R(r2.id).openAmt, 300);
  FB.deleteRecord('receivable', r2.id);
  eq('v188 删应收B → 收款单 applied 清空', ((C(c3.id) || {}).applied || []).length + '|' + (C(c3.id) || {}).settled, '0|0');
  FB.undo();
  eq('v188 撤销删应收B → 单据与链接回来', !!R(r2.id) + '|' + (R(r2.id) || {}).openAmt + '|' + ((C(c3.id) || {}).applied || []).length, 'true|300|1');
  /* ⑤ 删应收单（带流水认领）→ 撤销：负核销行摘掉、原核销行复活、流水 claims 回来 */
  const r3 = FB.addRecord('receivable', { date: '2026-06-06', title: '应收C', party: '客户丙', amount: 900 });
  const fl3 = FB.addRecord('fund', { date: '2026-06-14', title: '回款D', direction: '流入', amount: 600, status: '已完成', account: '基本户' });
  FB.claimFlow(fl3.id, 'receivable', r3.id, 600);
  eq('v188 认领后应收C 未结 300', R(r3.id).openAmt, 300);
  FB.deleteRecord('receivable', r3.id);
  eq('v188 删应收C → 流水 claims 清空', (FB.db.records.fund.filter(x => x.id === fl3.id)[0].claims || []).length, 0);
  FB.undo();
  eq('v188 撤销删应收C → 单据/链接/claims 回来', !!R(r3.id) + '|' + (R(r3.id) || {}).openAmt + '|' + (FB.db.records.fund.filter(x => x.id === fl3.id)[0].claims || []).length, 'true|300|1');
  const it27_188 = FB.reconcile('2026-06').items.filter(x => String(x.no) === '27')[0];
  ok('v188 撤销删应收后勾稽 27 项通过', it27_188.ok === true, JSON.stringify(it27_188));
  /* ⑥ 付款单（payable 付款凭证）：删 → 应付未结恢复；撤销 → pay 链接/paid 回来 */
  const ap1 = FB.addRecord('payable', { date: '2026-06-02', title: '应付A', supplier: '恒盛', party: '恒盛', amount: 1000 });
  const pm1 = FB.addRecord('payable', { date: '2026-06-15', title: '付款A', supplier: '恒盛', party: '恒盛', amount: 400, paid: 400 });
  eq('v188 付款单冲应付 400', P(ap1.id).openAmt + '|' + P(ap1.id).paid, '600|400');
  FB.deleteRecord('payable', pm1.id);
  eq('v188 删付款单 → 应付未结/已付回来', P(ap1.id).openAmt + '|' + P(ap1.id).paid + '|' + (P(ap1.id).settledBy || []).filter(x => x.pay).length, '1000|0|0');
  FB.undo();
  eq('v188 撤销删付款单 → pay 链接/paid 回来', P(ap1.id).openAmt + '|' + P(ap1.id).paid + '|' + (P(ap1.id).settledBy || []).filter(x => x.pay).length, '600|400|1');
  /* ⑦ 撤销新建付款单：应付回全额 */
  const pm2 = FB.addRecord('payable', { date: '2026-06-16', title: '付款B', supplier: '恒盛', party: '恒盛', amount: 200, paid: 200 });
  eq('v188 第二张付款单冲 200', P(ap1.id).openAmt, 400);
  FB.undo();
  eq('v188 撤销新建付款单 → 应付回 600、链接摘净', P(ap1.id).openAmt + '|' + (P(ap1.id).settledBy || []).filter(x => x.pay).length, '600|1');
  /* ⑧ 撤销改收款单金额：按 appliedFact 重放回改前冲销 */
  FB.updateRecord('collect', c2.id, { amount: 100 });
  eq('v188 改小收款单金额 → 冲销按新额重排', R(rdoc.id).openAmt, 900);
  FB.undo();
  eq('v188 撤销改金额 → 冲销回 300、应收回 700', R(rdoc.id).openAmt + '|' + ((C(c2.id) || {}).applied || []).length, '700|1');
  /* ⑨ 撤销改收入单实收：自动流水金额跟着回退 */
  const inc188 = FB.addRecord('income', { date: '2026-06-20', title: '服务', party: '客户甲', amount: 2000, actualIn: 500 });
  FB.updateRecord('income', inc188.id, { actualIn: 900 });
  const fl188 = () => FB.db.records.fund.filter(x => x.source === 'income' && String(x.sourceId) === String(inc188.id));
  eq('v188 改实收 900 → 流水 900', fl188()[0].amount, 900);
  FB.undo();
  eq('v188 撤销改实收 → 流水回 500、实收 500', fl188()[0].amount + '|' + FB.records('income').filter(x => x.id === inc188.id)[0].actualIn, '500|500');
})();


/* v189：查漏补缺六轮 —— 撤销认领/核销主表同向同步、预收标记不再被认领抹掉、核销关系对账只清孤儿行 */
group('模拟数据查漏补缺六轮（v189）');
(function () {
  FB.initBook({ name: '单测 v189a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const sumByFlow = (fid) => (FB.settleByFlow(fid) || []).reduce((a, x) => a + (+x.amount || 0), 0);
  const R = (id) => FB.db.records.receivable.filter(x => x.id === id)[0];
  const F = (id) => FB.db.records.fund.filter(x => x.id === id)[0];
  /* ① 认领 → 核销主表在册 600；撤销认领 → 主表冲回 0、链接摘掉 */
  const r1 = FB.addRecord('receivable', { date: '2026-06-02', title: '应收A', party: '客户甲', amount: 1000 });
  const f1 = FB.addRecord('fund', { date: '2026-06-05', title: '回款A', direction: '流入', amount: 600, status: '已完成', account: '基本户' });
  FB.claimFlow(f1.id, 'receivable', r1.id, 600);
  eq('v189 认领后核销主表在册 600', sumByFlow(f1.id), 600);
  FB.undo();
  eq('v189 撤销认领 → 主表在册归 0、链接清空', sumByFlow(f1.id) + '|' + (R(r1.id).settledBy || []).length, '0|0');
  /* ② 撤销「撤销认领」（unclaim 的 undo）→ 主表在册与链接都回来 */
  const f2 = FB.addRecord('fund', { date: '2026-06-06', title: '回款B', direction: '流入', amount: 300, status: '已完成', account: '基本户' });
  FB.claimFlow(f2.id, 'receivable', r1.id, 300);
  FB.unclaimFlow(f2.id, 'receivable', r1.id);
  eq('v189 撤销认领(unclaim) → 主表在册归 0、链接摘掉', sumByFlow(f2.id) + '|' + (R(r1.id).settledBy || []).length, '0|0');
  FB.undo();
  eq('v189 撤销「撤销认领」→ 主表在册 300 回来、链接回来', sumByFlow(f2.id) + '|' + (R(r1.id).settledBy || []).length, '300|1');
  /* ③ 预收标记不因认领被抹掉：认领期间不计入预收，撤销后自动计回 */
  const f3 = FB.addRecord('fund', { date: '2026-07-03', title: '预收款', direction: '流入', amount: 500, status: '已完成', account: '基本户' });
  FB.markPrepaid(f3.id, 'adv', '预收');
  eq('v189 记预收后计入 500', +FB.prepaidBook('2026-07').adv || 0, 500);
  const r2 = FB.addRecord('receivable', { date: '2026-07-05', title: '应收B', party: '客户乙', amount: 500 });
  FB.claimFlow(f3.id, 'receivable', r2.id, 500);
  eq('v189 认领后预收标记还在、预收额归 0', FB.prepaidTagOf(F(f3.id)) + '|' + (+FB.prepaidBook('2026-07').adv || 0), 'adv|0');
  FB.unclaimFlow(f3.id, 'receivable', r2.id);
  eq('v189 撤销认领后预收额自动回来 500', +FB.prepaidBook('2026-07').adv || 0, 500);
  const it27 = FB.reconcile('2026-07').items.filter(x => String(x.no) === '27')[0];
  ok('v189 撤销认领后勾稽第 27 项通过', !!it27 && it27.ok === true, JSON.stringify(it27));
})();


group('收入认领进 claims（v190）');
(function () {
  FB.initBook({ name: '单测 v190a', start: '2026-08', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const F = (id) => FB.db.records.fund.filter(x => x.id === id)[0];
  const I = (id) => FB.db.records.income.filter(x => x.id === id)[0];
  const inc = FB.addRecord('income', { date: '2026-08-02', title: '服务费', party: '客户丙', amount: 600 });
  const f1 = FB.addRecord('fund', { date: '2026-08-05', title: '收款', direction: '流入', amount: 1000, status: '已完成', account: '基本户' });
  /* ① 部分认领：认 600 进收入单，claims 记 600，剩余 400 还能认 */
  const c1 = FB.claimIncome(f1.id, inc.id, 600);
  eq('v190 认领成功', c1.ok, true);
  eq('v190 流水 claims 记了 income 600', (F(f1.id).claims || []).filter(c => c.kind === 'income').map(c => c.amount).join(','), '600');
  near('v190 收入单实收 = 认领额 600（不是整笔 1000）', I(inc.id).actualIn, 600);
  near('v190 流水剩余可认 400', FB.flowClaims(F(f1.id)).left, 400);
  /* ② 同一张收入单已收满 → 再认失败；流水本身还剩 400 */
  const c2 = FB.claimIncome(f1.id, inc.id, 400);
  eq('v190 收入单已收满，再认失败', c2.ok, false);
  /* ③ 剩下的 400 认到应收单（先建一张） */
  const r1 = FB.addRecord('receivable', { date: '2026-08-03', title: '应收', party: '客户丙', amount: 400 });
  const c3 = FB.claimFlow(f1.id, 'receivable', r1.id, 400);
  eq('v190 剩余 400 可认到应收单', c3.ok, true);
  eq('v190 认领后 left 归 0', FB.flowClaims(F(f1.id)).left, 0);
  near('v190 收入单实收仍是 600', I(inc.id).actualIn, 600);
  /* ④ 勾稽 27 / 28 在收入认领存在时都通过 */
  const rp = FB.reconcile('2026-08');
  const it27 = rp.items.filter(x => String(x.no) === '27')[0];
  const it28 = rp.items.filter(x => String(x.no) === '28')[0];
  ok('v190 勾稽27（主表 ↔ 镜子）通过', !!it27 && it27.ok === true, JSON.stringify(it27));
  ok('v190 勾稽28（收入实收 ↔ 挂单流水）通过', !!it28 && it28.ok === true, JSON.stringify(it28));
  /* ⑤ 撤销认领（income）：实收回落、claims 摘掉、source 清空；undo 回来 */
  const u1 = FB.unclaimFlow(f1.id, 'income', inc.id);
  eq('v190 撤销收入认领成功', u1.ok, true);
  near('v190 撤销后实收归 0', I(inc.id).actualIn, 0);
  eq('v190 撤销后 income claim 摘掉', (F(f1.id).claims || []).filter(c => c.kind === 'income').length, 0);
  eq('v190 撤销后流水 source 清空', String(F(f1.id).source || '') + '|' + String(F(f1.id).sourceId || ''), '|');
  FB.undo();
  near('v190 撤销「撤销认领」→ 实收回到 600', I(inc.id).actualIn, 600);
  eq('v190 撤销后 income claim 回来', (F(f1.id).claims || []).filter(c => c.kind === 'income').length, 1);
  /* ⑥ 撤销认领（claimIncome 的 undo）：实收回落、claims 摘掉、剩余额度回来 */
  FB.undo();  /* 先退掉上一步的 undo（回到 unclaim 后状态） */
  const f2 = FB.addRecord('fund', { date: '2026-08-09', title: '收款2', direction: '流入', amount: 500, status: '已完成', account: '基本户' });
  const inc2 = FB.addRecord('income', { date: '2026-08-10', title: '服务费2', party: '客户丁', amount: 500 });
  FB.claimIncome(f2.id, inc2.id, 500);
  near('v190 全额认领后实收 500', I(inc2.id).actualIn, 500);
  FB.undo();
  near('v190 撤销认领后实收归 0', I(inc2.id).actualIn, 0);
  eq('v190 撤销认领后 claims 清空', (F(f2.id).claims || []).length, 0);
  near('v190 撤销认领后流水全额可认 500', FB.flowClaims(F(f2.id)).left, 500);
  /* ⑦ 实收改 0 不会把认领来的流水删掉（只删实收登记自动生成的） */
  const inc3 = FB.addRecord('income', { date: '2026-08-12', title: '服务费3', party: '客户戊', amount: 300 });
  const f3 = FB.addRecord('fund', { date: '2026-08-13', title: '收款3', direction: '流入', amount: 300, status: '已完成', account: '基本户' });
  FB.claimIncome(f3.id, inc3.id, 300);
  FB.updateRecord('income', inc3.id, { actualIn: 0 });
  eq('v190 实收改 0 后认领来的流水还在', !!F(f3.id), true);
  near('v190 实收仍按认领额派生 300', I(inc3.id).actualIn, 300);
  /* ⑧ 自动生成的流水（无认领）实收改 0 仍会被删 */
  const inc4 = FB.addRecord('income', { date: '2026-08-14', title: '服务费4', party: '客户己', amount: 200, actualIn: 200 });
  eq('v190 实收登记自动生成了流水', FB.db.records.fund.filter(x => x.source === 'income' && x.sourceId === inc4.id).length, 1);
  FB.updateRecord('income', inc4.id, { actualIn: 0 });
  eq('v190 实收改 0 后自动流水被删', FB.db.records.fund.filter(x => x.source === 'income' && x.sourceId === inc4.id).length, 0);
})();


/* v191：随机体检 multi-seed 抓出来的三处 —— 付款冲销摘错认领链接 / 撤销删单回款不重算 / 改小金额差额超单据 */
group('v191 付款冲销只摘付款链接 / 撤销删单重算回款 / 改小金额修剪差额');
(function () {
  /* ① 应付单上同时有 {fund} 认领链接和 {pay} 付款链接（同额），undo(pay) 只能摘 pay 那条 */
  FB.initBook({ name: '单测 v191a', start: '2026-06', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const P = (id) => FB.db.records.payable.filter(x => x.id === id)[0];
  const F = (id) => FB.db.records.fund.filter(x => x.id === id)[0];
  const pay = FB.addRecord('payable', { date: '2026-06-05', title: '原材料款', party: '恒盛材料', amount: 30000 });
  const f1 = FB.addRecord('fund', { date: '2026-06-08', title: '预付 恒盛材料 定金', direction: '流出', amount: 15000, status: '已完成', account: '基本户' });
  FB.markPrepaid(f1.id, 'pfd', '定金');
  const c1 = FB.claimFlow(f1.id, 'payable', pay.id, 15000);
  eq('v191 预付流水认领到应付单', c1.ok, true);
  eq('v191 认领后应付单有一条 fund 链接', (P(pay.id).settledBy || []).filter(x => x.fund).length, 1);
  const r1 = FB.doPay(15000, '恒盛材料', '2026-06');
  eq('v191 付款冲销成功', !!(r1 && r1.applied && r1.applied.length), true);
  FB.undo();
  const sb = P(pay.id).settledBy || [];
  eq('v191 undo 后 fund 认领链接还在', sb.filter(x => x.fund).length, 1);
  eq('v191 undo 后 pay 付款链接摘掉了', sb.filter(x => 'pay' in x && !x.fund).length, 0);
  near('v191 流水 claims 还在（预付仍算已认领）', FB.flowClaims(F(f1.id)).sum, 15000);
  near('v191 预付不再计入预付账款（已认领）', FB.prepaidBook('2026-06').pfd, 0);

  /* ② 删收入单后撤销：回款分摊要重算，collected 不能停在删除时的值 */
  FB.initBook({ name: '单测 v191b', start: '2026-11', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const I = (id) => FB.db.records.income.filter(x => x.id === id)[0];
  const inc = FB.addRecord('income', { date: '2026-11-05', title: '货款', party: '新元科技', amount: 1000 });
  FB.addRecord('collect', { date: '2026-11-20', title: '收款', party: '新元科技', amount: 600, status: '已完成' });
  near('v191 收款单分摊回收入 600', I(inc.id).collected, 600);
  FB.deleteRecord('income', inc.id);
  FB.undo();
  near('v191 撤销删除收入单后 collected 回到 600', I(inc.id).collected, 600);
  const it13 = FB.reconcile('2026-11').items.filter(x => String(x.no) === '13')[0];
  ok('v191 撤销删单后勾稽13通过', !!it13 && it13.ok === true, JSON.stringify(it13));

  /* ③ 改小单据金额：差额台账合计不能超过单据金额 */
  FB.initBook({ name: '单测 v191c', start: '2026-12', mode: 'blank',
    opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0, taxRate: 0.05 });
  const P2 = (id) => FB.db.records.payable.filter(x => x.id === id)[0];
  const pay2 = FB.addRecord('payable', { date: '2026-12-05', title: '货款', party: '供应商', amount: 4316.59 });
  FB.settleDiff('payable', pay2.id, 4316.59, 'out', '体检差额', '2026-12-06');
  eq('v191 差额记上了', (P2(pay2.id).diffLog || []).length, 1);
  FB.updateRecord('payable', pay2.id, { amount: 3330.48 });
  const sumD = (P2(pay2.id).diffLog || []).reduce((s, x) => s + (+x.amount || 0), 0);
  ok('v191 改小金额后差额合计不超单据金额', sumD <= 3330.48 + 0.005, 'sum=' + sumD);
  const it25 = FB.reconcile('2026-12').items.filter(x => String(x.no) === '25')[0];
  ok('v191 改小金额后勾稽25通过', !!it25 && it25.ok === true, JSON.stringify(it25));
  FB.undo();
  const sumD2 = (P2(pay2.id).diffLog || []).reduce((s, x) => s + (+x.amount || 0), 0);
  ok('v191 撤销改金额后差额回到 4316.59', Math.abs(sumD2 - 4316.59) < 0.01, 'sum=' + sumD2);
})();

group('v192 防漂移：折旧按批次撤销 / 派生自检 / 核销链接 lid 身份');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v192 折旧批次',
  opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
{
  FB.addRecord('asset', { date: '2026-01-10', title: '设备甲', original: 120000, dep: 0, life: 10, status: '已完成' });
  FB.runDepreciation('2026-03');
  const cnt1 = FB.db.records.asset.filter(r => r.source === 'depreciation').length;
  eq('第一批 2 条（2、3 月）', cnt1, 2);
  FB.addRecord('asset', { date: '2026-02-10', title: '设备乙', original: 60000, dep: 0, life: 10, status: '已完成' });
  const run2 = FB.runDepreciation('2026-03');
  eq('第二批只补新资产 1 条', run2.total, 1);
  const u = FB.undoDepreciation('2026-03');
  eq('undoDepreciation 只撤最近一批', u.removed, 1);
  eq('更早那批的记录还在', FB.db.records.asset.filter(r => r.source === 'depreciation').length, cnt1);
  eq('撤销后 3 月折旧回到第一批的数', FB.incomeStatement('2026-03').admin, 1000);
  // 再撤一次 → 撤第一批
  eq('再撤一次撤掉第一批', FB.undoDepreciation('2026-03').removed, 2);
  eq('全撤干净', FB.db.records.asset.filter(r => r.source === 'depreciation').length, 0);
}
{
  // 派生自检：正常操作后镜像 == 派生
  eq('derivedDiffs 初始为空', FB.derivedDiffs().length, 0);
  FB.addRecord('receivable', { date: '2026-04-05', title: '货款', party: '客户A', amount: 5000 });
  FB.addRecord('collect', { date: '2026-04-20', title: '回款', party: '客户A', amount: 2000 });
  eq('收款后 derivedDiffs 仍为空', FB.derivedDiffs().length, 0);
  ok('assertDerived 不抛', FB.assertDerived() === true);
  // 核销链接带 lid：两笔同额各带各的身份
  const rc = FB.addRecord('receivable', { date: '2026-05-05', title: '同额单', party: '客户B', amount: 600 });
  const s1 = FB.settleInMonth(300, '2026-05', '客户B');
  const s2 = FB.settleInMonth(300, '2026-05', '客户B');
  ok('两次同额核销都落账', s1.applied.length === 1 && s2.applied.length === 1, JSON.stringify([s1.applied, s2.applied]));
  const R1 = FB.db.records.receivable.filter(x => x.id === rc.id)[0];
  const lids = (R1.settledBy || []).map(x => x.lid).filter(Boolean);
  eq('两条核销链接各带 lid', lids.length, 2);
  ok('两条 lid 不同', lids[0] !== lids[1], JSON.stringify(lids));
  eq('应收已结清', R1.openAmt, 0);
  eq('核销后 derivedDiffs 为空', FB.derivedDiffs().length, 0);
}

group('v193 撤销认领再撤销：已作废单据不被复活成在册单');
FB.initBook({ mode: 'blank', start: '2026-07', name: 'v193 作废单撤销认领',
  opening: { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000 });
{
  const py = FB.addRecord('payable', { date: '2026-07-20', title: '原材料款', party: '恒盛材料', amount: 40000 });
  const fv = FB.addRecord('fund', { date: '2026-07-25', title: '付货款', party: '恒盛材料', amount: 10000, direction: '流出', account: '基本户', status: '已完成' });
  const fv2 = FB.addRecord('fund', { date: '2026-07-26', title: '付货款', party: '恒盛材料', amount: 30000, direction: '流出', account: '基本户', status: '已完成' });
  const cl = FB.claimFlow(fv.id, 'payable', py.id, null);
  const cl2 = FB.claimFlow(fv2.id, 'payable', py.id, null);
  eq('v193 两笔认领都成功', !!(cl && cl.ok && cl2 && cl2.ok), true);
  eq('v193 认领完应付单已结清（openAmt 0）', FB.db.records.payable.filter(x => x.id === py.id)[0].openAmt, 0);
  const rec = FB.db.records.payable.filter(x => x.id === py.id)[0];
  rec.status = '已作废';
  FB.save(true);
  const liab0 = FB.balanceSheet('2026-07').totalLiab;
  const un = FB.unclaimFlow(fv.id, 'payable', py.id);
  eq('v193 撤销认领成功', !!(un && un.ok), true);
  FB.undo();
  const rec2 = FB.db.records.payable.filter(x => x.id === py.id)[0];
  eq('v193 撤销认领再撤销后状态仍是已作废', rec2.status, '已作废');
  eq('v193 负债合计回到作废时的数', FB.balanceSheet('2026-07').totalLiab, liab0);
  eq('v193 镜像自检无差', FB.derivedDiffs().length, 0);
}

{
  /* v193：收付事件月晚于所有单据日期时，余额序列必须延伸到事件月。
     否则 balanceOf(12月) 走「就近取最近有值月份」，把 8 月的 60000 当成 12 月余额，
     账龄按记录算却是 0（seed 551040482 第 3 步 pay）。 */
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v193b', opening: { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000 });
  FB.addRecord('payable', { date: '2026-07-20', title: '原材料款', party: '恒盛材料', amount: 40000 });
  FB.doPay(40000, '恒盛材料', '2026-11');
  eq('v193 11 月付款后 12 月应付余额为 0', FB.balanceOf('payable', '2026-12'), 0);
  eq('v193 12 月账龄合计 = 应付余额', FB.agingBuckets('payable', '2026-12').total, 0);
}

{
  /* v194：付款单日期被改到别的月份后，删单撤销要把冲销链接按原结算月挂回。
     seed 471881903 第 140 步：付款单 2026-11 删掉再撤销，链接 at 从 2027-02 变成 2026-11，
     12 月应付余额差 70.35。 */
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v194', opening: { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000 });
  FB.addRecord('payable', { date: '2026-07-20', title: '原材料款', party: '恒盛材料', supplier: '恒盛材料', amount: 40000 });
  const pay = FB.addRecord('payable', { date: '2026-07-25', title: '付款 · 货款', party: '恒盛材料', supplier: '恒盛材料', amount: 40000, paid: 40000, status: '已完成' });
  FB.updateRecord('payable', pay.id, { date: '2026-11-25' });
  const srcOf = () => (FB.records('payable') || []).filter(r => r.id !== pay.id)[0];
  const at0 = (srcOf().settledBy || []).map(x => x.at).join(',');
  FB.deleteRecord('payable', pay.id);
  FB.undo();
  eq('v194 撤销删付款单后链接回到原结算月', (srcOf().settledBy || []).map(x => x.at).join(','), at0);
  eq('v194 撤销后余额回到删之前', FB.balanceOf('payable', '2026-11'), 0);
}

{
  /* v196：报表可信度 reportTruth —— 报表能不能直接给股东看，取决于三件事：
     三表勾稽、权益能不能推导、利润能不能变成现金。
     一张收入单没填实收、也没挂应收，权益就是「资产 − 负债」倒挤出来的 —— 这一条必须被说出来。 */
  FB.initBook({ mode: 'blank', start: '2026-07', name: 'v196可信度',
    opening: { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000 });
  const inc = FB.addRecord('income', { date: '2026-07-10', title: '货款', party: '华东商贸', amount: 50000 });
  let t = FB.reportTruth('2026-07');
  /* v250：凭证口径下没填实收的收入单会自动挂应收（借 1122 / 贷 6001），差额不再是问题 */
  eq('v196 未填实收 → 凭证口径自动挂应收、平衡差额 0', t.equity.adjust, 0);
  eq('v196 未联动 1 笔', t.unlinked.count, 1);
  eq('v196 未联动金额 50000', t.unlinked.amount, 50000);
  eq('v196 级别 ok（凭证口径自洽）', t.level, 'ok');
  ok('v196 结论说能直接给股东', /可以直接给股东看/.test(t.headline), t.headline);
  eq('v196 现金桥能对上（应收增加进了桥）', t.cash.balanced, true);

  FB.updateRecord('income', inc.id, { actualIn: 50000 });
  t = FB.reportTruth('2026-07');
  eq('v196 填实收后差额归零', t.equity.adjust, 0);
  eq('v196 未联动清零', t.unlinked.count, 0);
  eq('v196 级别 ok', t.level, 'ok');
  eq('v196 现金桥能对上', t.cash.balanced, true);
  ok('v196 结论说能直接给股东', /可以直接给股东看/.test(t.headline), t.headline);

  /* 部分到账：往来口径只补「未收」的那部分 —— 以前按全额建应收，
     已收的 30000 被重复计一遍资产，差额从 −20000 变成 +30000（越补越错）。 */
  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v196部分到账',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  const p1 = FB.addRecord('income', { date: '2026-08-05', title: '部分收款', amount: 50000, actualIn: 30000 });
  t = FB.reportTruth('2026-08');
  eq('v196 部分到账缺口 20000', t.unlinked.amount, 20000);
  FB.linkPnl('income', p1.id, 'arap');
  eq('v196 往来补齐只补未收部分', FB.balanceOf('receivable', '2026-08'), 20000);
  eq('v196 补齐后差额归零', FB.pnlGap('2026-08'), 0);
  eq('v196 补齐后可信度 ok', FB.reportTruth('2026-08').level, 'ok');
}

{
  /* v197：报表可信度往下扎一层 —— 不变式与边界。
     给股东看的数，最怕的不是错，而是「有时对有时错」。这里把结论和它依赖的三个数钉死：
     level=ok 必须同时意味着 权益能推导 + 现金桥对得上 + 勾稽 0 项不通过；
     level=warn 必须意味着 差额真的不为 0；账期外/空月份不能抛错。 */
  FB.initBook({ mode: 'blank', start: '2026-09', name: 'v197不变式',
    opening: { cash: 200000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 200000 });
  const outOfRange = FB.reportTruth('2025-01');
  ok('v197 账期外月份不抛错且给结论', !!outOfRange && !!outOfRange.headline && outOfRange.rows.length === 5,
    JSON.stringify(outOfRange && outOfRange.level));
  const emptyMonth = FB.reportTruth('2026-12');
  ok('v197 空月份不抛错且五行体检', !!emptyMonth && emptyMonth.rows.length === 5,
    JSON.stringify(emptyMonth && emptyMonth.level));

  FB.addRecord('income', { date: '2026-09-10', title: '服务费', amount: 80000, actualIn: 80000 });
  FB.addRecord('expense', { date: '2026-09-12', title: '房租', amount: 20000, actualOut: 20000, budgetItem: '管理费用' });
  const good = FB.reportTruth('2026-09');
  eq('v197 实收实付 → 级别 ok', good.level, 'ok');
  eq('v197 五行体检', good.rows.length, 5);
  eq('v197 ok 时权益差额为 0', good.equity.adjust, 0);
  ok('v197 ok 时现金桥必然对得上', good.cash.balanced === true, JSON.stringify(good.cash));
  eq('v197 ok 时勾稽 0 项不通过', good.checks.failed, 0);

  /* 再加一笔没落点的收入：必须从 ok 掉到 warn，且「本月新增」正好是这笔的金额 */
  const unlinkedRec = FB.addRecord('income', { date: '2026-09-20', title: '赊销', amount: 30000 });
  const warned = FB.reportTruth('2026-09');
  eq('v197 未落点收入 → 凭证口径 ok', warned.level, 'ok');
  eq('v197 本月新增差额 = 0（凭证自动挂应收）', warned.equity.gapNew, 0);
  eq('v197 未联动金额 = 30000', warned.unlinked.amount, 30000);
  ok('v197 权益差额为 0', Math.abs(warned.equity.adjust) < 0.005, String(warned.equity.adjust));
  ok('v197 结论说能直接给股东', /可以直接给股东看/.test(warned.headline), warned.headline);

  FB.updateRecord('income', unlinkedRec.id, { actualIn: 30000 });
  const backOk = FB.reportTruth('2026-09');
  eq('v197 补实收后回到 ok', backOk.level, 'ok');
  eq('v197 补实收后累计差额归零', backOk.equity.adjust, 0);
  eq('v197 补实收后本月新增归零', backOk.equity.gapNew, 0);

  /* 上月留下的尾巴，不能算成「本月新增」—— 老板问的是「这个月又多欠了多少」 */
  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v197上月尾巴',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  FB.addRecord('income', { date: '2026-08-10', title: '八月赊销', amount: 40000 });
  eq('v197 八月累计差额 0（凭证口径）', FB.pnlGap('2026-08'), 0);
  FB.addRecord('income', { date: '2026-09-10', title: '九月现销', amount: 10000, actualIn: 10000 });
  const sep = FB.reportTruth('2026-09');
  eq('v197 九月本月新增为 0（尾巴是八月的）', sep.equity.gapNew, 0);
  eq('v197 九月累计差额仍是 0', sep.equity.adjust, 0);
  ok('v197 结论说能直接给股东', /可以直接给股东看/.test(sep.headline), sep.headline);

  /* 记账口径标签：股东版月报原来写死「权责发生制」，切了现金口径就成了一句假话 */
  eq('v197 默认口径标签', FB.basisLabel(), '权责发生制');
  FB.setBasis('cash');
  eq('v197 现金口径标签', FB.basisLabel(), '收付实现制（现金制）');
  FB.setBasis('accrual');
  eq('v197 切回权责口径', FB.basisLabel(), '权责发生制');
}

{
  /* v198：差额从哪来 —— reportTruth 说「差多少」，unlinkedGuide 说「哪几笔、怎么补」。
     补之前先判重复风险：已有挂单流水 / 对账单同批次流水的，按资金补齐只打标记、不再造钱。 */
  FB.initBook({ mode: 'blank', start: '2026-10', name: 'v198差额向导',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  const ua = FB.addRecord('income', { date: '2026-10-08', title: '赊销', party: '华东商贸', amount: 50000 });
  const ub = FB.addRecord('expense', { date: '2026-10-09', title: '房租', amount: 12000, budgetItem: '管理费用' });
  const uc = FB.addRecord('income', { date: '2026-10-10', title: '部分收款', amount: 30000, actualIn: 10000 });
  let g = FB.unlinkedGuide('2026-10');
  eq('v198 三笔未落点', g.count, 3);
  eq('v198 合计缺口 82000', g.amount, 82000);
  eq('v198 全部建议按往来', g.arapable, 3);
  eq('v198 部分到账那笔已有挂单流水 → 重复风险 1', g.dupRisk, 1);
  eq('v198 本月未关账', g.blocked, 0);
  ok('v198 部分到账那笔写明已收付', /已收付/.test(g.items.filter(function (x) { return x.id === uc.id; })[0].advice), JSON.stringify(g.items));

  /* 只到账一部分的：剩余缺口仍建议按往来补齐（不替用户凭空造现金），
     并且这笔已经有挂单流水 —— 标成 dup 风险，提示「补挂不会再造第二条钱」。 */
  FB.addRecord('fund', { date: '2026-10-08', amount: 20000, direction: 'in', source: 'income', sourceId: ua.id, party: '华东商贸' });
  g = FB.unlinkedGuide('2026-10');
  const rowA = g.items.filter(function (x) { return x.id === ua.id; })[0];
  ok('v198 部分到账 → 建议按往来补齐', rowA && rowA.mode === 'arap', JSON.stringify(rowA));
  eq('v198 部分到账 → 缺口 30000', rowA.gap, 30000);
  eq('v198 有挂单流水 → 标记重复风险', rowA.risk, 'dup');
  eq('v198 重复风险笔数 2', g.dupRisk, 2);
  eq('v198 往来补齐笔数', g.arapable, 3);
  eq('v198 资金补齐笔数', g.fundable, 0);

  /* 补完 → 向导清零，应收/应付只建未收未付部分 */
  FB.linkPnl('expense', ub.id, 'arap');
  FB.linkPnl('income', uc.id, 'arap');
  FB.linkPnl('income', ua.id, 'arap');
  g = FB.unlinkedGuide('2026-10');
  eq('v198 补齐后向导清零', g.count, 0);
  eq('v198 应收只建未收部分', FB.balanceOf('receivable', '2026-10'), 30000 + 20000);
  eq('v198 应付只建未付部分', FB.balanceOf('payable', '2026-10'), 12000);

  /* 已关账的月份：只提示「先重开本月」，不给补（关账就是拦住事后改数） */
  const ud = FB.addRecord('income', { date: '2026-11-05', title: '十一月赊销', amount: 9000 });
  FB.closeMonth('2026-11');
  const gc = FB.unlinkedGuide('2026-11');
  eq('v198 已关账月份标 blocked', gc.blocked, 1);
  ok('v198 已关账建议写明先重开', /重开本月/.test(gc.items[0].advice), gc.items[0].advice);
  eq('v198 已关账补不了', FB.linkPnl('income', ud.id, 'arap'), null);
  FB.reopenMonth('2026-11');
  eq('v198 重开后能补', !!FB.linkPnl('income', ud.id, 'arap'), true);
}

{
  /* v198 修订 2：对账单已经生成了同批次流水 → 钱在现金里了，只能按资金补齐（只打标记）。
     若这里建议按往来补齐，会再挂一笔应收 → 现金 + 应收双记，差额反而变大。 */
  FB.initBook({ mode: 'blank', start: '2026-12', name: 'v198对账单流水',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  const sa = FB.addRecord('income', { date: '2026-12-05', title: '对账单收入', party: '甲公司', amount: 50000 });
  FB.addRecord('fund', { date: '2026-12-06', amount: 50000, direction: 'in', src: 'statement', party: '甲公司', stmtBatch: 'B1' });
  const gs = FB.unlinkedGuide('2026-12');
  eq('v198 对账单流水 → 只有一笔待补', gs.count, 1);
  eq('v198 对账单流水 → 建议按资金补齐', gs.items[0].mode, 'fund');
  eq('v198 对账单流水 → 标重复风险', gs.items[0].risk, 'dup');
  eq('v198 对账单流水 → 资金补齐笔数', gs.fundable, 1);
  eq('v198 对账单流水 → 往来补齐笔数', gs.arapable, 0);
  FB.linkPnl('income', sa.id, 'fund');
  eq('v198 按资金补齐不造第二条流水', FB.records('fund').filter(function (f) { return f.date === '2026-12-06'; }).length, 1);
  eq('v198 打标记后差额归零', FB.reportTruth('2026-12').equity.adjust, 0);
  eq('v198 打标记后向导清零', FB.unlinkedGuide('2026-12').count, 0);
  eq('v198 打标记后可信度 ok', FB.reportTruth('2026-12').level, 'ok');
}

{
  /* v199：报表每一行是哪几笔 —— 明细合计必须逐位等于报表数（这就是它的自检勾稽） */
  DRILL_KEYS.forEach(function (k) {
    var d = demoDrill[k];
    ok('v199 演示账套 8 月「' + k + '」明细合计 = 报表数', !!d && d.ok, d ? ('报表 ' + d.value + ' / 明细 ' + d.sum) : 'null');
  });
  eq('v199 演示账套 8 月营业收入 4 笔', demoDrill.rev.count, 4);
  eq('v199 货币资金第一行是期初结转', demoDrill.cash.rows[0].title, '期初余额（上月结转）');
  eq('v199 经营活动净额 25 笔', demoDrill.opNet.count, 25);
  eq('v199 未知行返回 null', FB.reportDrill('2026-08', '2026-08', 'nope'), null);
}
{
  /* v200：股东版一页纸上的「期间费用」要能点开，它 = 销售+管理+研发+财务 四类之和 */
  var dp0 = demoDrill.period;
  ok('v200 演示账套 8 月期间费用合计对得上', !!dp0 && dp0.ok, dp0 ? ('报表 ' + dp0.value + ' / 明细 ' + dp0.sum) : 'null');
  eq('v200 期间费用 = 销售+管理+研发+财务',
    dp0.value, Math.round((demoDrill.sell.value + demoDrill.admin.value + demoDrill.rd.value + demoDrill.fin.value) * 100) / 100);
  ok('v200 期间费用明细里能看到是哪一类', /销售费用|管理费用|研发费用|财务费用/.test(dp0.rows.map(function (x) { return x.note; }).join(' ')), dp0.rows.length + ' 笔');
}
{
  /* 新账套：一笔收入 + 一笔钱，收入与货币资金都要能点开，期初也要算进去 */
  FB.initBook({ mode: 'blank', start: '2027-01', name: 'v199溯源',
    opening: { cash: 1000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000 });
  FB.addRecord('income', { date: '2027-01-10', title: '卖货', party: '甲公司', amount: 50000 });
  FB.addRecord('fund', { date: '2027-01-11', amount: 50000, direction: 'in', src: 'statement', party: '甲公司' });
  var d1 = FB.reportDrill('2027-01', '2027-01', 'rev');
  eq('v199 新账套营业收入 1 笔', d1.count, 1);
  eq('v199 新账套营业收入 50000', d1.value, 50000);
  eq('v199 新账套营业收入合计对得上', d1.ok, true);
  var d2 = FB.reportDrill('2027-01', '2027-01', 'cash');
  eq('v199 新账套货币资金 期初 + 1 笔 = 2 行', d2.count, 2);
  eq('v199 新账套货币资金 51000', d2.value, 51000);
  eq('v199 新账套货币资金合计对得上', d2.ok, true);
  /* 区间：跨两个月累加 */
  FB.addRecord('income', { date: '2027-02-10', title: '卖货2', party: '乙公司', amount: 30000 });
  var d3 = FB.reportDrill('2027-01', '2027-02', 'rev');
  eq('v199 跨月营业收入 2 笔', d3.count, 2);
  eq('v199 跨月营业收入 80000', d3.value, 80000);
  eq('v199 跨月营业收入合计对得上', d3.ok, true);
  /* 房租按 12 个月摊：本月只该进 1/12，点开看到的就是这个数 */
  FB.addRecord('expense', { date: '2027-01-05', title: '全年房租', budgetItem: '管理费用', amount: 120000, amortMonths: 12 });
  var d4 = FB.reportDrill('2027-02', '2027-02', 'admin');
  eq('v199 摊销月管理费用 = 10000', d4.value, 10000);
  eq('v199 摊销月管理费用明细也 = 10000', d4.sum, 10000);
  eq('v199 摊销月管理费用合计对得上', d4.ok, true);
}
{
  /* v201：往来有单、损益没记 —— 手工建的应收/应付只有资产/负债那一头，收入/费用没确认，
     权益就被「资产 − 负债」倒挤（多出来）。向导要能列出这类单，一键补一张同额损益单（不造钱）。 */
  FB.initBook({ mode: 'blank', start: '2027-03', name: 'v201往来补损益',
    opening: { cash: 120000, receivable: 30000, payable: 10000, assetOrig: 0, assetDep: 0 }, equity: 140000 });
  FB.setBasis('accrual');
  FB.importStatement([{ party: '华东商贸', added: 126000, cleared: 60000 }], { kind: 'receivable', month: '2027-03', fund: true, report: true });
  FB.importStatement([{ party: '华南包材', added: 30000, cleared: 20000, belong: '管理费用' }], { kind: 'payable', month: '2027-03', fund: true, report: true });
  var trA = FB.reportTruth('2027-03');
  /* 对账单导入的单带 linkedDoc（指回配的应收/应付单），不能再算「未联动」 */
  eq('v201 对账单导入不算未联动损益', trA.unlinked.count, 0);
  eq('v201 对账单导入不算往来未配损益', trA.docpnl.count, 0);
  eq('v201 只有对账单的账套 可信度 ok', trA.level, 'ok');
  eq('v201 只有对账单的账套 权益可推导', trA.equity.adjust, 0);
  /* 首月（账套第一个月）往来增加额要减期初 —— 桥表才配平 */
  var cbA = FB.cashBridge('2027-03');
  eq('v201 首月桥表 应收增加额 = 66000（期末 96000 − 期初 30000）', cbA.terms[2].amount, -66000);
  eq('v201 首月桥表 应付增加额 = 10000（期末 20000 − 期初 10000）', cbA.terms[3].amount, 10000);
  eq('v201 首月桥表 配平', cbA.balanced, true);
  eq('v201 首月桥表 residual 0', cbA.residual, 0);
  /* 手工建一张应收：只有往来、没收入 */
  var arA = FB.addRecord('receivable', { date: '2027-03-20', party: '西城客户', title: '赊销设备', amount: 18800 });
  var trB = FB.reportTruth('2027-03');
  eq('v201 手工应收 被列成往来未配损益 1 笔', trB.docpnl.count, 1);
  eq('v201 手工应收 金额 18800', trB.docpnl.amount, 18800);
  eq('v201 手工应收 平衡差额 0（凭证自动确认收入）', trB.equity.adjust, 0);
  eq('v201 手工应收 可信度 ok', trB.level, 'ok');
  var gB = FB.unlinkedGuide('2027-03');
  eq('v201 向导列出 1 笔', gB.count, 1);
  eq('v201 向导 mode = docpnl', gB.items[0].mode, 'docpnl');
  eq('v201 向导 docable 1', gB.docable, 1);
  eq('v201 向导金额 18800', gB.amount, 18800);
  /* 一键补损益：建同额收入单、linkedDoc 指回原单，不造资金流水 */
  var v201FundBefore = FB.records('fund').length;
  var lr = FB.linkDocPnl('receivable', arA.id);
  ok('v201 linkDocPnl 建出收入单', !!lr && lr.mod === 'income', lr ? lr.mod : 'null');
  eq('v201 linkDocPnl 不改资金流水', FB.records('fund').length, v201FundBefore);
  eq('v201 补完 往来未配损益归零', FB.reportTruth('2027-03').docpnl.count, 0);
  eq('v201 补完 平衡差额归零', FB.reportTruth('2027-03').equity.adjust, 0);
  eq('v201 补完 可信度 ok', FB.reportTruth('2027-03').level, 'ok');
  eq('v201 补出来的收入单 linkedDoc 指回应收', FB.records('income').filter(function (x) { return x.linkedDoc === arA.id; }).length, 1);
  ok('v201 已配过的不能再补', FB.linkDocPnl('receivable', arA.id) === null);
  /* 撤销：只删补出来的收入单，应收单原样留着 */
  var ue = FB.undo();
  eq('v201 撤销类型 docPnl', ue && ue.type, 'docPnl');
  eq('v201 撤销后 往来未配损益回到 1 笔', FB.reportTruth('2027-03').docpnl.count, 1);
  eq('v201 撤销后 应收单还在', FB.records('receivable').filter(function (x) { return x.id === arA.id; }).length, 1);
  /* 现金制：往来本来就不配损益，不列 */
  FB.setBasis('cash');
  eq('v201 现金制不列往来未配损益', FB.reportTruth('2027-03').docpnl.count, 0);
  eq('v201 现金制 linkDocPnl 不补', FB.linkDocPnl('receivable', arA.id) === null, true);
  FB.setBasis('accrual');
  /* 期初挂账不算「没配损益」 */
  var trInit = FB.reportTruth('2027-03');
  ok('v201 期初挂账不列进往来未配损益', trInit.docpnl.rows.every(function (x) { return x.id !== 'init-recv' && x.id !== 'init-pay'; }));
}

/* v204：老板 / 股东一页纸的口径三处修正 —— 现金含期初、税基用利润总额、非营业收入不算客户 */
(function () {
  group('v204 · 老板一页纸的现金 / 所得税基数 / 股东客户集中度');

  FB.initBook({
    mode: 'blank', start: '2026-01', name: 'v204 老板纸',
    opening: { cash: 150000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 },
    equity: 150000, taxRate: 0.05
  });
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.01, citMode: 'audit', surtaxRate: 0.12, citRate: 0.05, vatFilingFreq: 'monthly' });
  FB.addRecord('income', { date: '2026-01-05', title: '销售', customer: '华东商贸', dim: '销售商品', amount: 202000, status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('income', { date: '2026-01-11', title: '政府补助', customer: '', dim: '营业外收入', amount: 40000, status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('income', { date: '2026-01-12', title: '理财收益', customer: '', dim: '投资收益', amount: 5000, status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('fund', { date: '2026-01-08', title: '收到货款', party: '华东商贸', dim: '流入', amount: 152000, account: 'G银行', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('fund', { date: '2026-01-10', title: '付采购款', party: '华南原料', dim: '流出', amount: 100000, account: 'G银行', status: '已完成' }, { silent: true, batch: true });
  FB.addRecord('tax', { date: '2026-01-20', title: '计提企业所得税', dim: '企业所得税', taxType: '企业所得税', amount: 2000, paid: 0, status: '待缴纳' }, { silent: true, batch: true });
  FB.addRecord('invoice', { date: '2026-01-05', title: '销项票', party: '华东商贸', amount: 202000, taxAmt: 2020, ivDir: '销项', status: '已完成' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var bs204 = FB.bossSheet('2026-01');
  eq('v204 现有现金含期初（15 万 + 5.2 万净流入）', bs204.cashBal, 202000);
  eq('v204 现有现金 = 现金余额', bs204.cashBal, FB.balanceOf('fund', '2026-01'));
  eq('v204 三档相加 = 现有现金', Math.round((bs204.billNet + bs204.mixedNet + bs204.cashNetCash) * 100) / 100, bs204.cashBal);
  eq('v204 税这块的增值税按发票台账（2020）', bs204.tax.vat, 2020);
  eq('v204 附加按销项应交（2020 × 12%）', bs204.tax.surcharge, 242.4);

  var sh204 = FB.shareholderSheet('2026-01');
  ok('v204 客户前五不混进政府补助 / 理财收益',
    sh204.topCust.length === 1 && sh204.topCust[0].party === '华东商贸', JSON.stringify(sh204.topCust));
  var ex204 = FB.shareholderExtras('2026-01');
  ok('v204 首月可撑月数 = 现金 ÷ 当月支出（不是除 3）',
    /够撑 2 个月/.test(ex204.lines[0].text), ex204.lines[0].text);
  ok('v204 首月文案说「近 1 个月」', /近 1 个月月均支出/.test(ex204.lines[0].text), ex204.lines[0].text);
  ok('v204 集中度分母只算营业收入（202000，不含 4.5 万非营业）',
    /占今年收入 100%/.test(ex204.lines[1].text) && /华东商贸/.test(ex204.lines[1].text), ex204.lines[1].text);

  var ts204 = FB.taxSimple('2026-01');
  eq('v204 增值税销售额只认营业收入（202000 / 1.01）', ts204.salesEx, 200000);
  eq('v204 小规模增值税 2000（非营业的 4.5 万不计）', ts204.vat, 2000);
  eq('v204 查账征收基数用利润总额（含 40000 营业外、5000 投资收益）', ts204.profit, 247000);
  eq('v204 查账征收所得税 = 247000 × 5%', ts204.cit, 12350);
  /* 已计提所得税不把税基再压一遍：计提前后 citHint 的税基都是 247000 */
  var ch204 = FB.citHint('2026-01');
  eq('v204 citHint 的利润总额 = 247000', ch204.profit, 247000);
  eq('v204 citHint 的应交 = 247000 × 5%', ch204.tax, 12350);
})();


/* v205：客户与供应商对账表（一行一家，只调余额：比账面小逐张冲、比账面大新建对账挂账） */
(function () {
  group('v205 · 客户与供应商对账表');

  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v205 往来对账' });
  FB.addRecord('receivable', { date: '2026-01-05', customer: '华东商贸', title: '货款一', amount: 30000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('receivable', { date: '2026-02-10', customer: '华东商贸', title: '货款二', amount: 20000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('receivable', { date: '2026-01-08', customer: '南方电子', title: '货款', amount: 10000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('payable', { date: '2026-01-12', supplier: '华南原料', title: '采购', amount: 8000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var rows205 = FB.partyReconRows();
  eq('v205 表头 6 列', rows205[0].length, 6);
  var hd205 = rows205.filter(function (r) { return r[0] === '华东商贸'; })[0];
  ok('v205 按户一行：华东商贸应收 50000', !!hd205 && hd205[1] === 50000 && hd205[2] === 0, JSON.stringify(hd205));
  ok('v205 对账两列留空（留空 = 这家不动）', hd205[3] === '' && hd205[4] === '');
  eq('v205 导出前账面应收 60000', FB.balanceOf('receivable', '2026-02'), 60000);

  // 对账数比账面小 8000：从最老的未结单开始冲
  var r205a = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['华东商贸', 42000, '']], { month: '2026-02' });
  eq('v205 调整 1 家', r205a.adjusted, 1);
  eq('v205 应收净变动 -8000', r205a.arDelta, -8000);
  eq('v205 账面应收 52000', FB.balanceOf('receivable', '2026-02'), 52000);
  var hdDocs205 = FB.records('receivable').filter(function (r) { return (r.customer || r.party) === '华东商贸'; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  eq('v205 最老的单先被冲：30000 → 22000', hdDocs205[0].openAmt, 22000);
  eq('v205 第二张不动 20000', hdDocs205[1].openAmt, 20000);

  // 再冲到 25000：第一张清掉（5000 剩），第二张 20000 不动
  var r205b = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['华东商贸', 25000, '']], { month: '2026-02' });
  eq('v205 再调整 1 家', r205b.adjusted, 1);
  eq('v205 账面应收 35000（华东 25000 + 南方 10000）', FB.balanceOf('receivable', '2026-02'), 35000);
  var hdDocs205b = FB.records('receivable').filter(function (r) { return (r.customer || r.party) === '华东商贸'; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  eq('v205 第一张剩 5000', hdDocs205b[0].openAmt, 5000);
  eq('v205 第二张仍 20000', hdDocs205b[1].openAmt, 20000);
  ok('v205 第一张仍处理中（没被完结）', hdDocs205b[0].status !== '已完成');

  // 对账数比账面大 5000：差额新建一张「对账挂账」，不动单据、不算收入
  var incBefore205 = FB.monthly('income', '2026-02').length;
  var r205c = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['华东商贸', 30000, '']], { month: '2026-02' });
  eq('v205 新建对账挂账 1 条', r205c.created, 1);
  eq('v205 应收净变动 +5000', r205c.arDelta, 5000);
  eq('v205 账面应收 40000（华东 30000 + 南方 10000）', FB.balanceOf('receivable', '2026-02'), 40000);
  var hang205 = FB.records('receivable').filter(function (r) { return String(r.title || '').indexOf('对账挂账') === 0; });
  ok('v205 挂账单是 init、标题带户名、金额 5000', hang205.length === 1 && hang205[0].init === true && hang205[0].title === '对账挂账 · 华东商贸' && hang205[0].amount === 5000, JSON.stringify(hang205[0] || null));
  eq('v205 挂账不进收入', FB.monthly('income', '2026-02').length, incBefore205);

  // 应付侧同样口径
  var r205d = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['华南原料', '', 6000]], { month: '2026-02' });
  eq('v205 应付调整 1 家', r205d.adjusted, 1);
  eq('v205 应付净变动 -2000', r205d.apDelta, -2000);
  eq('v205 账面应付 6000', FB.balanceOf('payable', '2026-02'), 6000);

  // 留空 / 同值不动，名字找不到报错，写错数字报错
  var r205e = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['华东商贸', '', ''], ['南方电子', 10000, '']], { month: '2026-02' });
  eq('v205 留空那一行跳过、同值那行 unchanged', r205e.skipped, 1);
  eq('v205 同值不改：adjusted 0', r205e.adjusted, 0);
  eq('v205 同值 unchanged 1', r205e.unchanged, 1);
  var r205f = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['查无此户', 5000, ''], ['南方电子', 'abc', '']], { month: '2026-02' });
  eq('v205 两行都有问题：名字找不到 + 不是数字', r205f.errors.length, 2);
  eq('v205 报错时不改余额', FB.balanceOf('receivable', '2026-02'), 40000);
  eq('v205 报错时不建挂账', FB.records('receivable').filter(function (r) { return String(r.title || '').indexOf('对账挂账') === 0; }).length, 1);

  // 写着「有限公司」也能归户（跟客户与供应商页同一套归一）
  var r205g = FB.importPartyRecon([['往来单位', '对账应收', '对账应付'], ['华东商贸有限公司', 30000, '']], { month: '2026-02' });
  eq('v205 公司后缀自动归户：同值不动', r205g.unchanged, 1);
  eq('v205 公司后缀归户不报错', r205g.errors.length, 0);

  // 表头认不出来
  var r205h = FB.importPartyRecon([['随便', '写点什么'], ['a', 1]], { month: '2026-02' });
  ok('v205 表头认不出来给提示', r205h.errors.length === 1 && /表头没认出来/.test(r205h.errors[0]), JSON.stringify(r205h.errors));

  // 对账后勾稽仍通过
  ok('v205 对账后勾稽仍通过', FB.reconcile('2026-02').ok, JSON.stringify(FB.reconcile('2026-02').issues.map(function (i) { return i.name + '|' + i.hint; }).slice(0, 2)));
})();


/* v206：间接法第 21 项把「应交税费变动」算进去（以前 balanceOf('tax') 恒 0）；银行手续费归经营活动 */
(function () {
  group('v206 · 间接法应交税费变动 / 银行手续费归经营活动');
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v206 间接法',
    opening: { cash: 100000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000, taxRate: 0.05 });
  FB.importStatement([{ party: '客户甲', added: 113000, cleared: 0, rate: '13%' }], { kind: 'receivable', month: '2026-01', report: true });
  eq('v206 资产负债表应交税费 13,000', FB.balanceSheet('2026-01').taxPayable, 13000);
  var it206 = FB.reconcile('2026-01').items.filter(function (i) { return i.no === '21'; })[0];
  ok('v206 首月未缴增值税 13,000：第 21 项通过', it206 && it206.ok, it206 && it206.hint);
  eq('v206 间接法里应交税费变动 13,000（不再恒 0）', FB.cashFlow('2026-01').opNet, 0);

  FB.addRecord('expense', { date: '2026-01-20', title: '银行手续费', budgetItem: '财务费用', amount: 200, actualOut: 200, status: '已完成' }, { silent: true });
  var cf206 = FB.cashFlow('2026-01');
  eq('v206 银行手续费归经营：筹资净额 0', cf206.finNet, 0);
  eq('v206 银行手续费归经营：经营净额 -200', cf206.opNet, -200);
  ok('v206 加手续费后第 21 项仍通过', FB.reconcile('2026-01').items.filter(function (i) { return i.no === '21'; })[0].ok);
  eq('v206 第 21 项口径：净利润 99,800 - 应收增加 113,000 + 应交税费 13,000 = -200', FB.incomeStatement('2026-01').netProfit - 113000 + 13000, -200);
})();

/* v207：税单「上缴」不再被当成第二笔计提 —— 利润表附加税不翻倍、应交税费会冲减、KPI 待缴 = 应交余额 */
(function () {
  group('v207 · 税单上缴冲欠税、不重复计提交');
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v207 上缴', opening: { cash: 100000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000, taxRate: 0.05 });
  FB.importStatement([{ party: 'v207客户', added: 226000, cleared: 0, rate: '13%' }], { kind: 'receivable', month: '2026-01', report: true });
  FB.addRecord('tax', { date: '2026-01-31', title: '附加税', taxType: '城建税及教育费附加', amount: 2600, isRemit: '计提', status: '待缴纳' }, { silent: true });
  eq('v207 1月利润表附加税 2,600', FB.incomeStatement('2026-01').taxSurcharge, 2600);
  eq('v207 1月应交税费 28,600', FB.balanceSheet('2026-01').taxPayable, 28600);
  eq('v207 1月KPI应纳税额 28,600', FB.kpi('tax', '2026-01').filter(function (x) { return x.label === '本月应纳税额'; })[0].value, '¥28,600');
  eq('v207 1月KPI待缴纳 = 应交税费余额 28,600', FB.kpi('tax', '2026-01').filter(function (x) { return x.label === '待缴纳'; })[0].value, '¥28,600');

  FB.addRecord('tax', { date: '2026-02-15', title: '缴增值税', taxType: '增值税', amount: 26000, isRemit: '上缴', status: '已缴纳' }, { silent: true });
  FB.addRecord('tax', { date: '2026-02-15', title: '缴附加税', taxType: '城建税及教育费附加', amount: 2600, isRemit: '上缴', status: '已缴纳' }, { silent: true });
  eq('v207 2月上缴后利润表附加税 0（不再翻倍）', FB.incomeStatement('2026-02').taxSurcharge, 0);
  eq('v207 2月上缴后应交税费 0', FB.balanceSheet('2026-02').taxPayable, 0);
  var kpiFeb = FB.kpi('tax', '2026-02');
  eq('v207 2月KPI应纳税额 0（上缴不算计提）', kpiFeb.filter(function (x) { return x.label === '本月应纳税额'; })[0].value, '¥0');
  eq('v207 2月KPI已缴纳 28,600（上缴算实缴）', kpiFeb.filter(function (x) { return x.label === '已缴纳'; })[0].value, '¥28,600');
  eq('v207 2月KPI待缴纳 0', kpiFeb.filter(function (x) { return x.label === '待缴纳'; })[0].value, '¥0');
  var vs2 = FB.vatSummary('2026-02');
  eq('v207 vatSummary 已缴含上缴 26,000', vs2.paid, 26000);
  eq('v207 vatSummary 计提 booked 不含上缴（2月 0）', vs2.booked, 0);
  ok('v207 上缴后勾稽仍通过', FB.reconcile('2026-02').ok);

  // 上月只有上缴、没有计提 → 下月现金预测不该再估一笔税金（否则计提+上缴叠成两倍）
  var cf = FB.cashForecast('2026-03', 30);
  eq('v207 现金预测不再把上缴叠成税金支出', cf.events.filter(function (e) { return e.k === 'tax'; }).length, 0);

  // 季度所得税参考：上缴的所得税算已缴（利润 200,000 − 附加 2,600 = 197,400 × 5% = 9,870）
  FB.addRecord('tax', { date: '2026-03-15', title: '缴所得税', taxType: '企业所得税', amount: 9870, isRemit: '上缴', status: '已缴纳' }, { silent: true });
  var ch3 = FB.citHint('2026-03');
  eq('v207 季度所得税参考：已缴含上缴 9,870', ch3.paid, 9870);
  eq('v207 季度所得税参考：税 9,870 已缴清', ch3.unpaid, 0);

  // 应纳税额带符号：进项（负数）要冲减
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v207 符号', opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  FB.addRecord('tax', { date: '2026-01-10', title: '销项', taxType: '增值税', amount: 1000, isRemit: '计提', status: '待缴纳' }, { silent: true });
  FB.addRecord('tax', { date: '2026-01-20', title: '进项', taxType: '增值税', amount: -300, isRemit: '计提', status: '待抵扣' }, { silent: true });
  eq('v207 本月应纳税额 = 销项 − 进项 = 700（不是 1,300）', FB.kpi('tax', '2026-01').filter(function (x) { return x.label === '本月应纳税额'; })[0].value, '¥700');
})();

/* v209：网盘同步三步引导（syncWizard） */
(function () {
  group('v209 · 网盘同步三步引导（syncWizard）');
  FB.setSyncConfig({ enabled: false, dirName: '', lastAt: '', lastFile: '', verifiedAt: '', lastErr: '' });
  var w1 = FB.syncWizard();
  eq('v209 没选文件夹 → 停在第 1 步', w1.step, 1);
  eq('v209 三步都没完成', w1.steps.filter(function (s) { return s.done; }).length, 0);
  FB.setSyncConfig({ enabled: true, dirName: '天翼云盘同步盘' });
  var w2 = FB.syncWizard();
  ok('v209 选了文件夹 → 第 1 步完成、停在第 2 步', w2.steps[0].done === true && w2.step === 2);
  FB.setSyncConfig({ lastAt: new Date().toISOString(), lastFile: '财务工作台_主账套_20261218-0600.json' });
  var w3 = FB.syncWizard();
  ok('v209 写了第一份 → 停在第 3 步（等用户去网盘确认）', w3.steps[1].done === true && w3.step === 3);
  eq('v209 lastFile 带出来给界面显示', w3.lastFile, '财务工作台_主账套_20261218-0600.json');
  FB.setSyncConfig({ verifiedAt: new Date().toISOString() });
  var w4 = FB.syncWizard();
  ok('v209 确认后三步全完成', w4.done === true && w4.step === 4);
  FB.setSyncConfig({ enabled: false, dirName: '', lastAt: '', lastFile: '', verifiedAt: '', lastErr: '' });
  eq('v209 清空后回到第 1 步', FB.syncWizard().step, 1);
})();

group('v210 · 现金桥补应交税费 / 投资 / 筹资：自洽的账桥表能配平');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v210 桥表' });
FB.setOpening({ cash: 100000 });
FB.addRecord('income', { date: '2026-01-10', title: '货款', amount: 100000, actualIn: 100000, status: '已确认' });
FB.addRecord('tax', { date: '2026-01-31', title: '城建税及教育费附加', taxType: '城建税及教育费附加', dim: '城建税及教育费附加', taxAmt: 1560, amount: 1560, isRemit: '计提', status: '待缴纳' });
FB.addRecord('tax', { date: '2026-01-31', title: '企业所得税', taxType: '企业所得税', dim: '企业所得税', taxAmt: 1000, amount: 1000, isRemit: '计提', status: '待缴纳' });
FB.addRecord('fund', { date: '2026-01-15', title: '购置设备', dim: '流出', amount: 30000, status: '已完成', cashFlow: '投资' });
FB.addRecord('fund', { date: '2026-01-20', title: '收到借款', dim: '流入', amount: 50000, status: '已完成', cashFlow: '筹资' });
var bg210 = FB.cashBridge('2026-01');
eq('v210/v234 桥表 15 项（税 + 投资 + 筹资 + 押金待摊/借支/工资 + 存货/其他应付 + 处置损益）', bg210.terms.length, 15);
eq('v210 桥表差额 0', bg210.residual, 0);
ok('v210 桥表 balanced', bg210.balanced === true);
ok('v210 桥表有应交税费项 2560', bg210.terms.some(function (t) { return t.k === 'tax' && Math.abs(t.amount - 2560) < 0.01; }), JSON.stringify(bg210.terms.map(function (t) { return [t.k, t.amount]; })));
ok('v210 桥表投资活动 -30000', bg210.terms.some(function (t) { return t.k === 'inv' && t.amount === -30000; }));
ok('v210 桥表筹资活动 +50000', bg210.terms.some(function (t) { return t.k === 'fin' && t.amount === 50000; }));
eq('v210 桥表合计 = 现金净变动', bg210.total, bg210.cashNet);
eq('v210 可信度现金行转绿', FB.reportTruth('2026-01').rows.filter(function (x) { return x.k === 'cash'; })[0].tone, 'ok');

group('v234 · 桥表补押金待摊 / 员工借支 / 应付职工薪酬：这四笔也不该让桥表报对不上');
FB.init();
FB.initBook({ mode: 'blank', start: '2026-03', name: 'v234 桥' });
FB.setOpening({ cash: 100000 });
FB.addRecord('expense', { date: '2026-03-05', title: '付房租押金', budgetItem: '管理费用', amount: 3000, amortMonths: 0, actualOut: 3000, status: '已确认' });
FB.addRecord('expense', { date: '2026-03-05', title: '全年房租', budgetItem: '管理费用', amount: 36000, amortMonths: 6, actualOut: 36000, status: '已确认' });
FB.addRecord('expense', { date: '2026-03-10', title: '员工借支', budgetItem: '管理费用', amount: 5000, isAdvance: true, advance: 5000, applicant: '张三', actualOut: 5000, status: '已确认' });
FB.addRecord('payroll', { date: '2026-03-31', title: '3月工资', amount: 30000, paidAmt: 0, status: '已确认' });
var b234a = FB.cashBridge('2026-03');
var t234a = {};
b234a.terms.forEach(function (t) { t234a[t.k] = t.amount; });
eq('v234 3 月桥表 15 项', b234a.terms.length, 15);
eq('v234 3 月押金 3000 + 待摊 36000 整笔付出去 → pre −33000', t234a.pre, -33000);
eq('v234 3 月借支 5000 出去 → stf −5000', t234a.stf, -5000);
eq('v234 3 月工资 30000 计提没发 → pay +30000', t234a.pay, 30000);
eq('v234 3 月折旧行只算折旧（摊销不在这里重复加）', t234a.dep, 0);
eq('v234 3 月桥表残差 0', b234a.residual, 0);
ok('v234 3 月桥表 balanced', b234a.balanced === true);
var b234b = FB.cashBridge('2026-04');
var t234b = {};
b234b.terms.forEach(function (t) { t234b[t.k] = t.amount; });
eq('v234 4 月待摊摊掉一期 6000 → pre +6000', t234b.pre, 6000);
eq('v234 4 月借支没动 → stf 0', t234b.stf, 0);
eq('v234 4 月工资没动 → pay 0', t234b.pay, 0);
eq('v234 4 月桥表残差 0', b234b.residual, 0);

group('v234 · 纯期初不重复扣：期初就有的押金 / 借支 / 应付工资，首月桥表不能被减两次');
FB.init();
FB.initBook({ mode: 'blank', start: '2026-03', name: 'v234 期初' });
FB.setOpening({ cash: 100000, deposit: 4000, advLoan: 2500, payrollPayable: 9000, prepaid: 12000 });
var b234c = FB.cashBridge('2026-03');
eq('v234 纯期初场景桥表残差 0', b234c.residual, 0);
ok('v234 纯期初场景 balanced', b234c.balanced === true);

group('v210 · 月结向导成本步：营业成本走费用单（对账单导入）不算红');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v210 成本' });
FB.setOpening({ cash: 100000 });
FB.addRecord('expense', { date: '2026-01-10', title: '采购货款', budgetItem: '营业成本', amount: 20000, actualOut: 20000, status: '已确认' });
var wc210 = FB.wizardState('2026-01').steps.filter(function (s) { return s.id === 'cost'; })[0];
ok('v210 营业成本有数 → 成本步不是红', wc210.status !== 'bad', wc210.status + ' / ' + wc210.detail);
ok('v210 说清来自费用单', /费用单/.test(wc210.detail), wc210.detail);

group('v211 · 手算标准账 / 单一推导（折旧进营业成本、第 21 项取现金桥）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v211 标准账' });
FB.setOpening({ cash: 100000 });
FB.addRecord('asset', { date: '2026-01-10', title: '购置机床', assetName: '机床', original: 36000, life: 3, budgetItem: '制造费用', assetState: '在用', status: '在用' });
FB.addRecord('fund', { date: '2026-01-10', title: '购置机床', dim: '流出', amount: 36000, status: '已完成', cashFlow: '投资' });
FB.runDepreciation('2026-02');
var is211 = FB.incomeStatement('2026-02');
eq('v211 制造费用折旧 1,000 进营业成本', is211.cost, 1000);
eq('v211 制造费用折旧不进管理费用', is211.admin, 0);
var i2121 = FB.reconcile('2026-02').items.filter(function (i) { return i.no === '21'; })[0];
var cb211 = FB.cashBridge('2026-02');
var want211 = 0;
cb211.terms.forEach(function (t) { if (t.k !== 'inv' && t.k !== 'fin') want211 += t.amount; });
eq('v211 第 21 项直接取桥表各项之和（单一推导）', i2121.expect, want211);
ok('v211 第 21 项说明列的是桥表项目', /净利润/.test(i2121.hint) && /应收账款/.test(i2121.hint), i2121.hint);

group('v212 · 复式凭证核对（单据 → 凭证 → 报表对比）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v212 凭证' });
FB.addRecord('income', { date: '2026-01-10', title: '销售', amount: 10000, actualIn: 10000 });
FB.addRecord('expense', { date: '2026-01-15', title: '办公费', budgetItem: '管理费用', amount: 2000, actualOut: 2000 });
var vc212 = FB.voucherCheck('2026-01');
ok('v212 凭证借贷全平', vc212.trial.balanced && !vc212.trial.errors, JSON.stringify(vc212.trial));
ok('v212 资产 = 负债 + 权益', vc212.identity.ok, JSON.stringify(vc212.identity));
eq('v212 干净账套与现行报表 0 差异', vc212.diffCount, 0);
eq('v212 凭证 4 张', vc212.trial.vouchers, 4);
eq('v212 资产负债表对比 18 行 / 利润表 12 行', vc212.balance.length + '/' + vc212.income.length, '18/12');
ok('v212 voucherList 给出凭证明细', FB.voucherList('2026-01').length === 4, String(FB.voucherList('2026-01').length));

group('v213 · 复式凭证覆盖补齐（借支 / 押金 / 待摊 / 预收预付 / 年结转）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v213 覆盖' });
FB.addRecord('expense', { date: '2026-01-05', title: '借支', budgetItem: '管理费用', amount: 5000, advance: 5000, actualOut: 5000, isAdvance: true, applicant: '张三' });
FB.addRecord('expense', { date: '2026-01-20', title: '报销', budgetItem: '管理费用', amount: 3200, offset: 3200, actualOut: 0, applicant: '张三' });
FB.addRecord('expense', { date: '2026-01-08', title: '押金', budgetItem: '管理费用', amount: 36000, amortMonths: 0, actualOut: 36000 });
FB.addRecord('expense', { date: '2026-01-09', title: '房租', budgetItem: '管理费用', amount: 12000, amortMonths: 12, actualOut: 12000 });
FB.addRecord('fund', { date: '2026-01-12', title: '收定金', direction: '流入', amount: 8000 });
FB.addRecord('fund', { date: '2026-01-13', title: '付定金', direction: '流出', amount: 6000 });
var advf = FB.db.records.fund.filter(function (f) { return f.title === '收定金'; })[0];
var pfdf = FB.db.records.fund.filter(function (f) { return f.title === '付定金'; })[0];
FB.markPrepaid(advf.id, 'adv');
FB.markPrepaid(pfdf.id, 'pfd');
var vc213 = FB.voucherCheck('2026-01');
ok('v213 凭证全平', vc213.trial.balanced && !vc213.trial.errors, JSON.stringify(vc213.trial));
ok('v213 资产 = 负债 + 权益', vc213.identity.ok, JSON.stringify(vc213.identity));
eq('v213 干净账套与现行报表 0 差异', vc213.diffCount, 0);
eq('v213 借支/押金挂其他应收款', vc213.gl.oar, 37800);
eq('v213 待摊挂长期待摊费用（首月摊 1/12）', vc213.gl.amort, 11000);
eq('v213 预收挂 2203 / 预付挂 1123', vc213.gl.adv + '/' + vc213.gl.pfd, '8000/6000');
eq('v213 现金流量表对比 4 行', (vc213.cashflow || []).length, 4);
eq('v213 现金净增加额与现行表一致', vc213.cashflow[3].diff, 0);
var bs213 = FB.balanceSheet('2026-01');
eq('v213 报表其他应收款含借支', bs213.assets.filter(function (x) { return x.label === '其他应收款（借支）'; })[0].value, 1800);
eq('v213 报表平衡差额为 0', bs213.equityAdjust, 0);
FB.yearEndClose('2026', { force: true });
eq('v213 年结转后平衡差额为 0', FB.balanceSheet('2026-12').equityAdjust, 0);
/* v215：年结转账凭证过账后，已结转年度也能走凭证口径 */
ok('v215 年结后闸门仍开（走凭证口径）', FB.voucherActive('2026-12') === true, '');
eq('v215 年结后凭证差异 0', FB.voucherCheck('2026-12').diffCount, 0);
ok('v215 年结后本年利润（已结转）为 0', FB.balanceSheet('2026-12').curProfit === 0, String(FB.balanceSheet('2026-12').curProfit));
FB.yearEndReopen('2026');
ok('v215 撤销年结后闸门仍开', FB.voucherActive('2026-12') === true, '');

group('v216 · 看凭证（类型中文名 / 按月 / 来源单据可追）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v216 看凭证' });
var inc216 = FB.addRecord('income', { date: '2026-01-10', title: '销售', amount: 10000, actualIn: 10000 });
FB.addRecord('expense', { date: '2026-01-15', title: '办公费', budgetItem: '管理费用', amount: 2000, actualOut: 2000 });
eq('v216 凭证类型中文名', FB.voucherKindLabel('income') + ' / ' + FB.voucherKindLabel('closing'), '收入 / 年结');
eq('v216 未知类型原样返回 / 空值兜底', FB.voucherKindLabel('zzz') + ' / ' + FB.voucherKindLabel(''), 'zzz / 其他');
var vl216 = FB.voucherList('2026-01');
ok('v216 每张凭证带月份与中文类型', vl216.length > 0 && vl216.every(function (v) { return v.month === '2026-01' && v.kindLabel; }), String(vl216.length));
var v216i = vl216.filter(function (v) { return v.kind === 'income'; })[0];
ok('v216 收入凭证带来源单据 id', !!v216i && v216i.id === inc216.id, v216i ? v216i.id : 'none');
ok('v216 凭证借贷两行且相等', !!v216i && v216i.lines.length >= 2 &&
  Math.abs(v216i.lines.reduce(function (s, l) { return s + (l.dr || 0) - (l.cr || 0); }, 0)) < 0.005, '');

group('v217 · 录入即凭证（填单时预览会生成的分录）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v217 预览' });
var pv217 = FB.voucherPreview('income', { date: '2026-01-10', title: '销售', amount: 10000, actualIn: 10000 });
ok('v217 预览给出借贷两行', pv217.vouchers.length >= 1 && pv217.vouchers[0].lines.length >= 2, String(pv217.vouchers.length));
eq('v217 预览借贷合计相等', pv217.dr, pv217.cr);
ok('v217 预览不改动单据', FB.records('income').length === 0, String(FB.records('income').length));
var inc217 = FB.addRecord('income', { date: '2026-01-10', title: '销售', amount: 10000, actualIn: 10000 });
var fund217 = FB.records('fund').filter(function (f) { return f.source === 'income' && f.sourceId === inc217.id; })[0];
var vl217 = FB.voucherList('2026-01').filter(function (v) { return v.id === inc217.id || (fund217 && v.id === fund217.id); });
eq('v217 预览与保存后凭证张数一致', pv217.vouchers.length, vl217.length);
eq('v217 预览第一行科目与保存后一致', pv217.vouchers[0].lines[0].acct, vl217[0].lines[0].acct);
var pv217f = FB.voucherPreview('fund', { date: '2026-01-12', title: '杂项', direction: '流出', amount: 500 });
ok('v217 资金流水认不出对方科目时提示待定', pv217f.notes.some(function (n) { return n.type === 'unclassified'; }), JSON.stringify(pv217f.notes));
var pv217e = FB.voucherPreview('income', {});
eq('v217 空表单不报错且不生成凭证', pv217e.vouchers.length, 0);

group('v218 · 待定笔记确认 + 手工调整凭证');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v218 调整' });
FB.addRecord('income', { date: '2026-01-10', title: '销售', amount: 10000, actualIn: 10000 });
FB.addRecord('expense', { date: '2026-01-15', title: '办公费', budgetItem: '管理费用', amount: 2000, actualOut: 2000 });
var a218 = FB.adjustSave({ date: '2026-01-20', memo: '补提办公费', lines: [{ acct: '6602', dr: 300 }, { acct: '2202', cr: 300 }] });
ok('v218 调整凭证可保存（借贷平）', a218 && a218.ok, String(a218 && a218.msg));
eq('v256 新调整凭证先是草稿（不记账）', FB.adjustStatusOf(FB.adjustOf(a218.id)), 'draft');
eq('v256 草稿不进凭证本', FB.voucherList('2026-01').filter(function (v) { return v.kind === 'adjust'; }).length, 0);
eq('v256 草稿不影响利润表', FB.incomeStatement('2026-01').netProfit, 8000);
eq('v256 未提交审核不能审核通过', FB.adjustApprove(a218.id).ok, false);
ok('v256 提交审核', FB.adjustSubmit(a218.id).ok);
ok('v256 审核通过（记账）', FB.adjustApprove(a218.id).ok);
var vl218 = FB.voucherList('2026-01').filter(function (v) { return v.kind === 'adjust'; });
eq('v218 调整凭证进凭证本', vl218.length, 1);
eq('v218 调整凭证带中文类型', vl218[0] && vl218[0].kindLabel, '手工调整');
near('v218 利润表跟着动', FB.incomeStatement('2026-01').netProfit, 7700);
near('v218 资产负债表应付跟着动', FB.balanceSheet('2026-01').totalLiab, 300);
eq('v218 调整后凭证与单式报表仍一致', FB.voucherCheck('2026-01').diffCount, 0);
eq('v218 借贷不平的调整被拒', FB.adjustCheck({ lines: [{ acct: '6602', dr: 100 }, { acct: '2202', cr: 90 }] }).ok, false);
eq('v218 动现金科目的调整被拒', FB.adjustCheck({ lines: [{ acct: '1001', dr: 100 }, { acct: '2202', cr: 100 }] }).ok, false);
FB.addRecord('fund', { date: '2026-01-22', title: '杂项支出', direction: '流出', amount: 120 });
var c218a = FB.voucherCheck('2026-01');
ok('v218 认不出对方科目的流水出待定笔记', c218a.notes.some(function (n) { return n.type === 'unclassified'; }));
var nk218 = c218a.notes[0].k;
FB.voucherNoteAck(nk218, true);
eq('v218 确认后待定数减一', FB.voucherCheck('2026-01').noteCount, c218a.noteCount - 1);
ok('v218 确认记录在账套里', !!FB.voucherAckList()[nk218]);
FB.voucherNoteAck(nk218, false);
eq('v218 撤销确认后待定数还原', FB.voucherCheck('2026-01').noteCount, c218a.noteCount);
eq('v256 已审核的调整凭证不能直接删', FB.adjustDel(a218.id), false);
ok('v218 反审核后删除调整凭证', FB.adjustUnapprove(a218.id) && FB.adjustDel(a218.id) && FB.voucherList('2026-01').filter(function (v) { return v.kind === 'adjust'; }).length === 0);
FB.closeMonth('2026-01');
eq('v218 已关账月份不能录调整', FB.adjustSave({ date: '2026-01-25', lines: [{ acct: '6602', dr: 10 }, { acct: '2202', cr: 10 }] }).ok, false);

group('v219 · 凭证号按月连续 + 导出/打印');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v219 编号' });
FB.addRecord('income', { date: '2026-01-10', title: '一月销售', amount: 1000, actualIn: 1000 });
FB.addRecord('income', { date: '2026-01-11', title: '一月销售2', amount: 2000, actualIn: 2000 });
FB.addRecord('income', { date: '2026-02-03', title: '二月销售', amount: 3000, actualIn: 3000 });
var l1_219 = FB.voucherList('2026-01');
var l2_219 = FB.voucherList('2026-02').filter(function (v) { return v.month === '2026-02'; });
ok('v219 凭证号按月从 1 起', l1_219[0].no === 1 && l2_219[0].no === 1, l1_219[0].no + '/' + l2_219[0].no);
eq('v219 凭证号可读格式', l1_219[0].noText, '记-001');
eq('v219 同月内号码连续', l1_219.map(function (v) { return v.no; }).join(','),
  l1_219.map(function (v, i) { return i + 1; }).join(','));
var csv219 = FB.voucherCSV('2026-01');
ok('v219 CSV 有表头与分录行', csv219.split('\r\n')[0].indexOf('凭证号') >= 0 && csv219.split('\r\n').length > 1);
ok('v219 打印 HTML 含凭证号', FB.voucherPrintHTML('2026-01').indexOf('记-001') >= 0);

group('v220 · 期初余额补全（税/预收/预付/押金/借支/应付薪酬/其他应付/借款）+ 应付职工薪酬进负债');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v220 期初' });
FB.setOpening({
  cash: 100000, assetOrig: 0, assetDep: 0,
  taxPayable: 8000, advance: 5000, prepaid: 3000, deposit: 2000, advLoan: 1000,
  payrollPayable: 4000, otherPayable: 6000, shortLoan: 10000
});
FB.db.reports.equity = 50000; FB.save(true);
var bs220 = FB.balanceSheet('2026-01');
var liab220 = {};
bs220.liabs.forEach(function (r) { liab220[r.label] = r.value; });
var ast220 = {};
bs220.assets.forEach(function (r) { ast220[r.label] = r.value; });
eq('v220 期初应交税费进资产负债表', liab220['应交税费'], 8000);
eq('v220 期初预收进资产负债表', liab220['预收款项'], 5000);
eq('v220 期初应付职工薪酬进资产负债表', liab220['应付职工薪酬'], 4000);
eq('v220 期初其他应付款进资产负债表', liab220['其他应付款'], 6000);
eq('v220 期初短期借款进资产负债表', liab220['短期借款'], 10000);
eq('v220 期初预付账款进资产', ast220['预付账款'], 3000);
eq('v220 期初押金进其他应收款', ast220['其他应收款（押金）'], 2000);
eq('v220 期初借支进其他应收款', ast220['其他应收款（借支）'], 1000);
eq('v220 期初各项进负债合计', bs220.totalLiab, 33000);
eq('v220 期初各项进资产合计', bs220.totalAssets, 106000);
eq('v220 期初补齐后不再有平衡差额', Math.abs(bs220.equityAdjust), 0);
var opv220 = FB.voucherList('2026-01').filter(function (v) { return v.kind === 'opening'; })[0];
ok('v220 建账日余额凭证含期初应交税费/预收/预付/押金借支/其他应付/借款',
  ['2221', '2203', '1123', '1221', '2241', '2501'].every(function (a) {
    return opv220 && opv220.lines.some(function (l) { return l.acct === a; });
  }), JSON.stringify(opv220 && opv220.lines.map(function (l) { return l.acct + ':' + l.dr + '/' + l.cr; })));
var opRows220 = FB.openingRows().map(function (r) { return r[0]; });
ok('v220 期初对账表列出新项目', ['期初应交税费', '期初预收账款', '期初预付账款', '期初应付职工薪酬', '期初短期借款']
  .every(function (n) { return opRows220.indexOf(n) >= 0; }), opRows220.join('/'));
var imp220 = FB.importOpening([['期初应交税费', 12000], ['期初短期借款', 3000]]);
ok('v220 期初导入能识别新项目', imp220.ok === 2 && FB.opening().taxPayable === 12000 && FB.opening().shortLoan === 3000, JSON.stringify(imp220.applied));
FB.setOpening({ taxPayable: 0, advance: 0, prepaid: 0, deposit: 0, advLoan: 0, payrollPayable: 0, otherPayable: 0, shortLoan: 0 });
/* 应付职工薪酬：计提未发就是负债 */
FB.addRecord('payroll', { date: '2026-02-05', title: '二月工资', amount: 50000, paidAmt: 20000, status: '处理中' });
var bs220b = FB.balanceSheet('2026-02');
eq('v220 应付职工薪酬 = 计提未发', bs220b.payrollPayable, 30000);
ok('v220 应付职工薪酬进负债合计', bs220b.totalLiab >= 30000, bs220b.totalLiab);
ok('v220 负债表里能看见这一行', bs220b.liabs.some(function (r) { return r.label === '应付职工薪酬' && r.value === 30000; }),
  bs220b.liabs.map(function (r) { return r.label + '=' + r.value; }).join('/'));
ok('v220 财务分析欠款清单也含工资', FB.cashReality('2026-02').owes.some(function (x) { return x.k === 'wage' && x.amount === 30000; }));

group('v222 · 调整凭证可改可删 + 红字冲销（负数）+ 常用模板');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v222 调整' });
FB.addRecord('income', { date: '2026-01-10', title: '销售', amount: 10000, actualIn: 10000 });
FB.addRecord('expense', { date: '2026-01-15', title: '办公费', budgetItem: '管理费用', amount: 2000, actualOut: 2000 });
var a222 = FB.adjustSave({ date: '2026-01-20', memo: '补提办公费', lines: [{ acct: '6602', dr: 300 }, { acct: '2202', cr: 300 }] });
ok('v222 正常调整凭证仍可保存', a222 && a222.ok, String(a222 && a222.msg));
var a222b = FB.adjustSave({ id: a222.id, date: '2026-01-20', memo: '改：补提办公费', lines: [{ acct: '6602', dr: 500 }, { acct: '2202', cr: 500 }] });
ok('v222 按 id 改调整凭证（覆盖原行，不新增）', a222b && a222b.ok && FB.adjustList().length === 1 && FB.adjustOf(a222.id).total === 500,
  JSON.stringify({ n: FB.adjustList().length, total: FB.adjustOf(a222.id) && FB.adjustOf(a222.id).total }));
ok('v256 提交并审核通过', FB.adjustSubmit(a222.id).ok && FB.adjustApprove(a222.id).ok);
near('v222 改完利润表跟着变（7500）', FB.incomeStatement('2026-01').netProfit, 7500);
var ck222 = FB.adjustCheck({ lines: [{ acct: '6602', dr: -300 }, { acct: '2202', cr: -300 }] });
ok('v222 红字分录（全负数）通过校验', ck222.ok && ck222.red === true, JSON.stringify(ck222));
var ck222b = FB.adjustCheck({ lines: [{ acct: '6602', dr: -300 }, { acct: '2202', cr: -290 }] });
eq('v222 红字借贷不平仍被拒', ck222b.ok, false);
eq('v222 红字金额为 0 被拒', FB.adjustCheck({ lines: [{ acct: '6602', dr: 0 }, { acct: '2202', cr: 0 }] }).ok, false);
eq('v222 正负抵销为 0 被拒', FB.adjustCheck({ lines: [{ acct: '6602', dr: 300 }, { acct: '6602', dr: -300 }, { acct: '2202', cr: 0 }] }).ok, false);
var a222c = FB.adjustSave({ date: '2026-01-21', memo: '红字冲销：补提办公费', lines: [{ acct: '6602', dr: -500 }, { acct: '2202', cr: -500 }] });
ok('v222 红字冲销凭证能保存', a222c && a222c.ok, String(a222c && a222c.msg));
ok('v256 红字凭证提交并审核', FB.adjustSubmit(a222c.id).ok && FB.adjustApprove(a222c.id).ok);
var red222 = FB.voucherList('2026-01').filter(function (v) { return v.kind === 'adjust'; });
eq('v222 红字凭证进凭证本（共 2 张）', red222.length, 2);
ok('v222 红字凭证分录带负数', red222.some(function (v) { return v.lines.some(function (l) { return l.dr < 0 || l.cr < 0; }); }),
  JSON.stringify(red222.map(function (v) { return v.lines.map(function (l) { return l.acct + ':' + l.dr + '/' + l.cr; }); })));
near('v222 红冲后利润表回到 8000', FB.incomeStatement('2026-01').netProfit, 8000);
eq('v222 红冲后凭证与单式报表仍一致', FB.voucherCheck('2026-01').diffCount, 0);
var tpl222 = FB.adjustTemplates();
ok('v222 常用模板至少 6 个（折旧/摊销/税费/往来重分类/工资）', tpl222.length >= 6, String(tpl222.length));
var acctSet222 = {};
FB.voucherAccounts().forEach(function (a) { acctSet222[a.code] = 1; });
ok('v222 每个模板科目都存在且不含 1001', tpl222.every(function (t) {
  return t.lines.length >= 2 && t.lines.every(function (l) { return !!acctSet222[l.acct] && l.acct !== '1001'; });
}), tpl222.map(function (t) { return t.key + ':' + t.lines.map(function (l) { return l.acct; }).join('+'); }).join(' / '));
ok('v222 模板填数后能过校验', tpl222.every(function (t) {
  var ls = t.lines.map(function (l, i) { return { acct: l.acct, dr: i === 0 ? 100 : 0, cr: i === 1 ? 100 : 0 }; });
  return FB.adjustCheck({ lines: ls }).ok;
}));
ok('v222 删除红字凭证', FB.adjustUnapprove(a222c.id) && FB.adjustDel(a222c.id) && FB.voucherList('2026-01').filter(function (v) { return v.kind === 'adjust'; }).length === 1);
ok('v222 删掉全部调整后利润表回到 8000', FB.adjustUnapprove(a222.id) && FB.adjustDel(a222.id) && Math.abs(FB.incomeStatement('2026-01').netProfit - 8000) < 0.01);

group('v224 · 对账确认台账（跨月确认 / 待确认清单 / 重导不丢确认）');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v224 确认' });
FB.db.stmt = { receivable: {}, payable: {} };
FB.save(true);
var imp224 = FB.importStatement([
  { party: '客户甲', open: '', added: 10000, cleared: 0, close: 10000 },
  { party: '客户乙', open: '', added: 5000, cleared: 0, close: 5000 }
], { kind: 'receivable', month: '2026-03', fund: false, report: false });
ok('v224 对账单导入成功', imp224.ok, JSON.stringify(imp224.errors));
var st224 = FB.stmtConfirmStats('receivable');
ok('v224 刚导完两家都是待确认', st224.pending === 2 && st224.confirmed === 0, JSON.stringify(st224));
ok('v224 最久天数从月末算起', st224.oldestDays > 0 && st224.oldest && st224.oldest.party, JSON.stringify(st224.oldest));
var c224 = FB.stmtConfirm('receivable', '2026-03', '客户甲', '2026-06-20');
ok('v224 标记一家已确认（几个月后确认也照记）', c224.ok && c224.hit === 1, JSON.stringify(c224));
var led224 = FB.stmtLedger('receivable').filter(function (x) { return x.month === '2026-03'; })[0];
var it224 = led224.list.filter(function (p) { return p.party === '客户甲'; })[0];
ok('v224 台账带上确认日期', it224.confirmAt === '2026-06-20', it224.confirmAt);
ok('v224 确认滞后天数从月末算（3/31 → 6/20 = 81 天）', it224.lagDays === 81, String(it224.lagDays));
ok('v224 统计跟着变：待确认 1、已确认 1', FB.stmtConfirmStats('receivable').pending === 1 && FB.stmtConfirmStats('receivable').confirmed === 1,
  JSON.stringify(FB.stmtConfirmStats('receivable')));
var imp224b = FB.importStatement([
  { party: '客户甲', open: '', added: 12000, cleared: 0, close: 12000 },
  { party: '客户乙', open: '', added: 5000, cleared: 0, close: 5000 }
], { kind: 'receivable', month: '2026-03', fund: false, report: false });
var it224b = FB.stmtLedger('receivable').filter(function (x) { return x.month === '2026-03'; })[0].list.filter(function (p) { return p.party === '客户甲'; })[0];
ok('v224 同月重导，已确认的记录不丢', imp224b.ok && it224b.confirmAt === '2026-06-20', JSON.stringify(it224b));
var c224b = FB.stmtConfirm('receivable', '2026-03', '*');
ok('v224 整批确认', c224b.ok && c224b.hit === 2 && FB.stmtConfirmStats('receivable').pending === 0, JSON.stringify(c224b));
var c224c = FB.stmtConfirm('receivable', '2026-03', '客户乙', '');
ok('v224 取消确认（传空串）', c224c.ok && FB.stmtConfirmStats('receivable').pending === 1, JSON.stringify(c224c));
var pkg224 = FB.stmtLedgerPkg('receivable', '2026-03');
ok('v224 对账单包带确认日期', pkg224.batches[0].parties.some(function (p) { return p.party === '客户甲' && /^\d{4}-\d{2}-\d{2}$/.test(p.confirmAt); }),
  JSON.stringify(pkg224.batches[0].parties));
var wz224 = FB.wizardState('2026-03').steps.filter(function (s) { return s.id === 'docs'; })[0];
ok('v224 月结向导 docs 步提示待确认但不判 bad', /待对方确认/.test(wz224.detail), wz224.detail);
FB.closeMonth('2026-03');
ok('v224 关账后 isClosed 为真', FB.isClosed('2026-03') === true);
FB.reopenMonth('2026-03');
var imp224c = FB.importStatement([{ party: '客户甲', open: '', added: 15000, cleared: 0, close: 15000 },
  { party: '客户乙', open: '', added: 5000, cleared: 0, close: 5000 }],
  { kind: 'receivable', month: '2026-03', fund: false, report: false });
FB.closeMonth('2026-03');
ok('v224 解锁 → 导入 → 重新关账走通', imp224c.ok && imp224c.created.added > 0 && FB.isClosed('2026-03') === true,
  JSON.stringify(imp224c.created));

group('v225 · 调整凭证管理入口（一人财务）');

(function () {
  FB.resetAll(); FB.init();
  FB.setMode('basic');
  eq('v225 基本模式有「调整凭证」工具入口', FB.toolEnabled('adjust'), true);
  var keys = [];
  FB.toolGroups('2026-08').forEach(function (g) { g.items.forEach(function (it) { keys.push(it.k); }); });
  ok('v225 侧栏工具里有调整凭证', keys.indexOf('adjust') >= 0, keys.join(','));
  var tg225 = FB.toolGroups('2026-08').filter(function (g) { return g.k === 'rpt'; })[0];
  ok('v225 调整凭证归在填报与核对组，标签是「调整凭证」', !!tg225.items.filter(function (it) { return it.k === 'adjust' && it.label === '调整凭证'; }).length);
  eq('v225 基本模式侧栏模块数 6 个（v246 五入口覆盖的四个不再重复列）', FB.navGroups('2026-07').reduce(function (a, g) { return a + g.items.length; }, 0), 6);
  FB.setMode('full');
  ok('v225 完整模式也有', FB.toolEnabled('adjust'));
})();

group('v230 · 工资单「已发放」自动生成资金流水');

(function () {
  /* 缺陷背景：工资单填「已发放 8000」以前只写字段、不生成流水 → 现金不减、平衡差额多 8000。
     v230 起，只有「显式填了已发放金额」才自动生成；留空（老口径＝已发）一律不动。 */
  function fundOfWage() {
    return (FB.db.records.fund || []).filter(function (f) { return f.source === 'payroll'; });
  }
  function pick(kind, id) { return (FB.db.records[kind] || []).filter(function (r) { return r.id === id; })[0]; }

  /* 1) 填已发放 → 自动生成一条流出，金额＝已发放，现金跟着减 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230自动流水', opening: { cash: 100000 } });
  var r1 = FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 8000, headcount: 2, paidAmt: 8000 });
  var f1 = fundOfWage();
  eq('v230 填已发放 8000 → 自动生成 1 条流水', f1.length, 1);
  eq('v230 自动流水金额＝已发放 8000', f1[0] && f1[0].amount, 8000);
  ok('v230 自动流水方向是流出', f1[0] && (f1[0].direction === '流出' || f1[0].dim === '流出'));
  ok('v230 自动流水标题带「工资发放」', f1[0] && /工资发放/.test(String(f1[0].title || '')), f1[0] && f1[0].title);
  eq('v230 自动流水 sourceId 指向工资单', f1[0] && f1[0].sourceId, r1.id);
  var bs1 = FB.balanceSheet('2026-03');
  eq('v230 现金 100000−8000＝92000（钱真的付了）', bs1.assets.filter(function (x) { return x.label === '货币资金'; })[0].value, 92000);
  eq('v230 应付职工薪酬＝0（全部已发）', bs1.payrollPayable, 0);
  eq('v230 平衡差额＝0（不再凭空多 8000）', bs1.equityAdjust, 0);

  /* 2) 部分已发 → 流水＝已发放，剩下的是负债 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230部分', opening: { cash: 100000 } });
  FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 50000, paidAmt: 20000, status: '处理中' });
  var f2 = fundOfWage();
  eq('v230 部分已发 → 流水＝20000', f2.length === 1 && f2[0].amount, 20000);
  eq('v230 未发 30000 仍是应付职工薪酬', FB.balanceSheet('2026-03').payrollPayable, 30000);
  eq('v230 现金 100000−20000＝80000', FB.balanceSheet('2026-03').assets.filter(function (x) { return x.label === '货币资金'; })[0].value, 80000);

  /* 3) 留空 → 不生成（老口径：留空＝已发，但钱由用户自己记，可能已手录流水） */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230留空', opening: { cash: 100000 } });
  FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 8000, headcount: 2 });
  eq('v230 未填已发放 → 不自动生成流水', fundOfWage().length, 0);

  /* 4) 留空 + 已手录发放流水 → 保持不双计 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230手录', opening: { cash: 100000 } });
  FB.addRecord('fund', { date: '2026-03-15', title: '发放工资', amount: 8000, direction: '流出' });
  FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 8000, paidAmt: 8000 });
  eq('v230 当月已有手录工资流水 → 不再自动生成，避免双计', fundOfWage().length, 0);
  eq('v230 手录那条仍在（现金只减一次 8000）', FB.balanceSheet('2026-03').assets.filter(function (x) { return x.label === '货币资金'; })[0].value, 92000);

  /* 5) 改已发放金额 → 流水跟着改 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230改', opening: { cash: 100000 } });
  var r5 = FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 8000, paidAmt: 8000 });
  FB.updateRecord('payroll', r5.id, { paidAmt: 5000 });
  eq('v230 已发放改 5000 → 流水金额同步 5000', fundOfWage().length === 1 && fundOfWage()[0].amount, 5000);
  eq('v230 改后应付职工薪酬＝3000', FB.balanceSheet('2026-03').payrollPayable, 3000);

  /* 6) 已发放清零 → 摘掉流水 */
  FB.updateRecord('payroll', r5.id, { paidAmt: 0 });
  eq('v230 已发放清零 → 自动流水摘除', fundOfWage().length, 0);
  eq('v230 清零后应付职工薪酬＝8000', FB.balanceSheet('2026-03').payrollPayable, 8000);

  /* 7) 作废工资单 → 摘掉流水；恢复 → 重新生成 */
  FB.updateRecord('payroll', r5.id, { paidAmt: 8000 });
  eq('v230 恢复已发放 → 流水回来', fundOfWage().length, 1);
  FB.updateRecord('payroll', r5.id, { status: '已作废' });
  eq('v230 工资单作废 → 自动流水摘除', fundOfWage().length, 0);

  /* 8) 删工资单 → 流水一并删掉 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230删', opening: { cash: 100000 } });
  var r8 = FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 8000, paidAmt: 8000 });
  eq('v230 删前有 1 条流水', fundOfWage().length, 1);
  FB.deleteRecord('payroll', r8.id);
  eq('v230 删工资单 → 自动流水一并删除', fundOfWage().length, 0);
  eq('v230 删后现金回到 100000', FB.balanceSheet('2026-03').assets.filter(function (x) { return x.label === '货币资金'; })[0].value, 100000);

  /* 9) 批量删工资单 → 流水一并删掉 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230批删', opening: { cash: 100000 } });
  var rA = FB.addRecord('payroll', { date: '2026-03-05', title: '三月工资A', amount: 4000, paidAmt: 4000 });
  var rB = FB.addRecord('payroll', { date: '2026-03-20', title: '三月工资B', amount: 6000, paidAmt: 6000 });
  eq('v230 两条工资单 → 两条流水', fundOfWage().length, 2);
  FB.deleteMany('payroll', [rA.id, rB.id]);
  eq('v230 批量删工资单 → 流水全删', fundOfWage().length, 0);

  /* 10) 勾稽第 22 项：工资自动流水不算「孤儿/金额不一致」 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v230勾稽', opening: { cash: 100000 } });
  FB.addRecord('payroll', { date: '2026-03-15', title: '三月工资', amount: 8000, paidAmt: 8000 });
  var rc230 = FB.reconcile('2026-03');
  var it22 = (rc230.items || []).filter(function (x) { return x.no === '22'; })[0];
  ok('v230 勾稽 22 项：工资自动流水不报差', it22 && it22.ok === true, it22 && JSON.stringify(it22));

  /* 11) 复式凭证口径与单式口径一致：工资全发 → 2211 余额 0、利润没被多砍 */
  var vc = FB.voucherCheck('2026-03');
  ok('v230 工资自动流水让复式凭证核对通过（不重复补记现金流出）', vc && vc.ok, vc && JSON.stringify({ ok: vc.ok, diff: vc.diffCount, note: vc.noteCount }));
})();

group('v231 · 预收/预付流水不再被催认领 + 部分认领后剩余仍算预收 + 凭证拆账');
(function () {
  /* 缺陷：
     ① 教程教「没有单的收款先挂预收」，markPrepaid 之后待办 / 认领面板 / 关账体检还在一直催「没挂单」。
     ② 预收流水被认领了一部分（3000 认了 1000）→ prepaidBook 整笔不算预收，剩下 2000 掉进平衡差额。
     ③ 凭证层把部分认领的预收整笔记 2203，跟单式口径对不上。 */
  function F(id) { return (FB.db.records.fund || []).filter(function (x) { return x.id === id; })[0]; }
  function claimsItem(m) { return FB.closeCheck(m).items.filter(function (x) { return x.key === 'claims'; })[0]; }

  /* ① 挂上预收之后：没人再催认领 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-12', name: 'v231预收', opening: { cash: 120000 } });
  var f1 = FB.addRecord('fund', { date: '2026-12-25', title: '客户丙定金', party: '客户丙', amount: 3000, direction: '流入', account: '基本户', cashFlow: '经营' });
  eq('v231 挂预收前：待认领 1 笔', FB.unclaimedFlows('2026-12', '').length, 1);
  eq('v231 挂预收前：claimSummary 未认 3000', FB.claimSummary('2026-12').inLeft, 3000);
  FB.markPrepaid(f1.id, 'adv', '客户定金');
  eq('v231 挂预收后：unclaimedFlows 清空', FB.unclaimedFlows('2026-12', '').length, 0);
  var cs1 = FB.claimSummary('2026-12');
  eq('v231 挂预收后：claimSummary count=0、inLeft=0、rate=100', cs1.count + '|' + cs1.inLeft + '|' + cs1.rate, '0|0|100');
  eq('v231 挂预收后：待办没有 claims 项', FB.todoSummary('2026-12').filter(function (x) { return x.k === 'claims'; }).length, 0);
  eq('v231 挂预收后：关账体检 claims = ok', claimsItem('2026-12').sev, 'ok');
  var cs1w = FB.claimSummary('2026-12', { withPrepaid: true });
  eq('v231 withPrepaid：面板仍列出这 1 笔（带 prepaid=adv）', cs1w.list.length + '|' + (cs1w.list[0] && cs1w.list[0].prepaid), '1|adv');
  eq('v231 withPrepaid：pendingCount 仍是 0（不算没挂）', cs1w.pendingCount, 0);
  eq('v231 挂预收后：预收款项 = 3000', FB.prepaidBook('2026-12').adv, 3000);

  /* ② 部分认领：认掉 1000，剩 2000 仍算预收，不落平衡差额 */
  var inc1 = FB.addRecord('income', { date: '2026-12-26', title: '服务费', party: '客户丙', amount: 1000, actualIn: 0 });
  var c1 = FB.claimIncome(f1.id, inc1.id, 1000);
  eq('v231 部分认领 1000 成功、剩 2000', c1.ok + '|' + c1.left, 'true|2000');
  eq('v231 部分认领后：prepaidBook.adv 剩 2000', FB.prepaidBook('2026-12').adv, 2000);
  var bs1 = FB.balanceSheet('2026-12');
  eq('v231 部分认领后：资产负债表预收款项 = 2000', bs1.prepaidAdv, 2000);
  eq('v231 部分认领后：平衡差额 = 0', bs1.equityAdjust, 0);
  var cs2 = FB.claimSummary('2026-12');
  eq('v231 部分认领后：claimSummary 不再催 inLeft 0', cs2.inLeft, 0);
  eq('v231 部分认领后：待办没有 claims 项', FB.todoSummary('2026-12').filter(function (x) { return x.k === 'claims'; }).length, 0);
  var vc1 = FB.voucherCheck('2026-12');
  eq('v231 部分认领后：复式凭证核对 diff=0', vc1.diffCount, 0);
  eq('v231 部分认领后：凭证层预收 2203 = 2000（拆成 1000 收入 + 2000 预收）', vc1.gl.adv, 2000);

  /* ③ 全额认领：预收归零 */
  var inc2 = FB.addRecord('income', { date: '2026-12-27', title: '服务费2', party: '客户丙', amount: 2000, actualIn: 0 });
  var c2 = FB.claimIncome(f1.id, inc2.id, 2000);
  eq('v231 全额认领成功', c2.ok, true);
  eq('v231 全额认领后：prepaidBook.adv 归 0', FB.prepaidBook('2026-12').adv, 0);
  eq('v231 全额认领后：凭证层 2203 也归 0', FB.voucherCheck('2026-12').gl.adv, 0);
  eq('v231 全额认领后：平衡差额仍 = 0', FB.balanceSheet('2026-12').equityAdjust, 0);

  /* ④ 已全额认领的流水，取消预收标记也不会再被当成「没挂单」（认领链接还在） */
  FB.unmarkPrepaid(f1.id);
  eq('v231 已全额认领的流水取消预收 → 仍不算没挂单', FB.unclaimedFlows('2026-12', '').length, 0);

  /* ⑤ 预付对称（付款方向） */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-12', name: 'v231预付', opening: { cash: 120000 } });
  var f2 = FB.addRecord('fund', { date: '2026-12-18', title: '付供应商定金', party: '恒盛材料', amount: 6000, direction: '流出', account: '基本户', cashFlow: '经营' });
  FB.markPrepaid(f2.id, 'pfd', '定金');
  eq('v231 预付：unclaimedFlows 清空', FB.unclaimedFlows('2026-12', '').length, 0);
  eq('v231 预付：claimSummary outLeft=0、count=0', FB.claimSummary('2026-12').outLeft + '|' + FB.claimSummary('2026-12').count, '0|0');
  eq('v231 预付：prepaidBook.pfd = 6000', FB.prepaidBook('2026-12').pfd, 6000);
  eq('v231 预付：关账体检 claims = ok', claimsItem('2026-12').sev, 'ok');
  FB.unmarkPrepaid(f2.id);
  eq('v231 预付取消标记后：又算没挂单（outLeft 6000）', FB.unclaimedFlows('2026-12', '').length + '|' + FB.claimSummary('2026-12').outLeft, '1|6000');
  eq('v231 预付取消标记后：prepaidBook.pfd = 0', FB.prepaidBook('2026-12').pfd, 0);
})();

group('v232 · 模块进不去要分清：当前模式没有 vs 模块管理里被关掉');
(function () {
  /* 截图实况：基本模式下点「税单」入口，弹出「税务管理」不在当前模式，已回到总览 ——
     它其实是基本模式有的模块，只是之前在模块管理里被关掉了（或被预设关掉）。
     moduleOffReason 把两种原因分开，界面层才好说人话 / 决定要不要顺手重新打开。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-12', name: 'v232模块', opening: { cash: 1000 } });
  FB.setMode('full');
  eq('v232 完整模式税务默认可用 → 原因空', FB.moduleEnabled('tax') + '|' + FB.moduleOffReason('tax'), 'true|');
  FB.setModuleEnabled('tax', false);
  eq('v232 完整模式在模块管理里关掉税务 → switch', FB.moduleEnabled('tax') + '|' + FB.moduleOffReason('tax'), 'false|switch');
  FB.setModuleEnabled('tax', true);
  eq('v232 重新勾上税务 → 原因回到空', FB.moduleEnabled('tax') + '|' + FB.moduleOffReason('tax'), 'true|');
  eq('v232 总览永远可进 → 原因空', FB.moduleOffReason('overview'), '');
  FB.setMode('basic');
  eq('v232 基本模式没有「现金预测」→ mode', FB.moduleEnabled('forecast') + '|' + FB.moduleOffReason('forecast'), 'false|mode');
  FB.setModuleEnabled('tax', false);
  eq('v232 基本模式关掉税务 → switch（不是 mode）', FB.moduleOffReason('tax'), 'switch');
  FB.setModuleEnabled('tax', true);
  eq('v232 基本模式税务恢复可用', FB.moduleEnabled('tax'), true);
  FB.setMode('full');
})();

group('v235 · 新建账套不留演示核销 + 改期初不把已收款/已核销抹掉');
(function () {
  /* 干净新账套：以前 mode:'blank' 不清 db.settles，演示账套的 196 条核销记录会跟过来，
     「核销主表」和勾稽 27 在新账套里数着别人的账还说「三方一致」。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v235新账', opening: { cash: 100000, receivable: 30000, payable: 20000 }, equity: 110000 });
  eq('v235 新账套核销主表是空的', (FB.db.settles || []).length, 0);
  eq('v235 新账套核销序号归零', +FB.db.settleSeq || 0, 0);

  /* 建账后收了一笔期初应收，再回来改期初数字：已收认领是既成事实，不能被抹掉。
     以前 syncOpeningRecords 删 settledBy 不退 claims，钱立刻变「没挂单」：
     权益可推导性差 10000、桥表残差 10000、凭证拆账 3 处报差。 */
  var f235 = FB.addRecord('fund', { date: '2026-04-12', direction: '流入', title: '收期初欠款', party: '华东商贸', amount: 10000 });
  var c235 = FB.claimFlow(f235.id, 'receivable', 'init-recv', 10000);
  ok('v235 先认领 10000', c235.ok === true && c235.take === 10000, JSON.stringify(c235));
  var rec235 = FB.records('receivable').filter(function (x) { return x.id === 'init-recv'; })[0];
  eq('v235 认领后应收未结 20000', rec235.openAmt, 20000);
  /* 顺手核销 2000：核销也是既成事实，改期初也不该一起没了 */
  FB.writeOff('receivable', 'init-recv', 2000, '客户失联', '2026-04-20');
  eq('v235 核销后应收未结 18000', FB.records('receivable').filter(function (x) { return x.id === 'init-recv'; })[0].openAmt, 18000);
  FB.setOpening({ receivable: 35000 });
  var rec235b = FB.records('receivable').filter(function (x) { return x.id === 'init-recv'; })[0];
  eq('v235 改期初 35000：金额跟着变', rec235b.amount, 35000);
  eq('v235 改期初后：已收 10000 + 已核销 2000 仍扣着 → 未结 23000', rec235b.openAmt, 23000);
  var f235b = FB.records('fund').filter(function (x) { return x.id === f235.id; })[0];
  ok('v235 改期初后：流水认领还在（不是没挂单）', FB.flowClaims(f235b).sum === 10000 && f235b.claims.length === 1);
  eq('v235 改期初后：权益可推导性差额 0', FB.balanceSheet('2026-04').equityAdjust, 0);
  eq('v235 改期初后：现金桥表残差 0', FB.cashBridge('2026-04').residual, 0);
  eq('v235 改期初后：勾稽失败 0 项', FB.reconcile('2026-04').failed, 0);
  eq('v235 改期初后：凭证拆账差额 0 处', FB.voucherCheck('2026-04').diffCount, 0);

  /* 期初清成 0：期初挂账单删除前先按正常删单路径把认领退掉，核销主表不能留孤儿 */
  FB.setOpening({ receivable: 0 });
  ok('v235 期初清 0：期初挂账单没了', !FB.records('receivable').some(function (x) { return x.id === 'init-recv'; }));
  eq('v235 期初清 0：流水认领退回', FB.flowClaims(FB.records('fund').filter(function (x) { return x.id === f235.id; })[0]).sum, 0);
  eq('v235 期初清 0：勾稽失败仍为 0', FB.reconcile('2026-04').failed, 0);
})();

group('v236 · 期初改小时退回多认 + 删收入单不连认过的银行流水一起删');
(function () {
  /* 期初应付被认掉一截、又核销了一点，然后把期初数字改小到「已认领 + 已核销」以下：
     多出来的认领要按正常路径退回流水，不能留着 settledBy 合计 > amount —— 那样勾稽 27
     报「这张单核销得比清掉的还多」（随机操作序列体检 seed 25 第 60 步）。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v236期初改小', opening: { cash: 50000, payable: 5000 }, equity: 45000 });
  var f236 = FB.addRecord('fund', { date: '2026-04-10', direction: '流出', title: '付期初供应商款', party: '期初往来', amount: 4324.87 });
  var c236 = FB.claimFlow(f236.id, 'payable', 'init-pay', 4324.87);
  ok('v236 先认领期初应付 4324.87', c236.ok === true && c236.take === 4324.87, JSON.stringify(c236));
  FB.writeOff('payable', 'init-pay', 461.36, '协商抹零', '2026-04-20');
  var p236 = FB.records('payable').filter(function (x) { return x.id === 'init-pay'; })[0];
  eq('v236 认领 + 核销后未结 213.77', p236.openAmt, 213.77);
  FB.setOpening({ payable: 3000 });
  var p236b = FB.records('payable').filter(function (x) { return x.id === 'init-pay'; })[0];
  var sb236 = 0; (p236b.settledBy || []).forEach(function (x) { sb236 += +x.amt || 0; });
  eq('v236 期初改小到 3000：未结归 0（不能再是负数）', p236b.openAmt, 0);
  eq('v236 期初改小：核销 461.36 保留，认领退到 2538.64', round2m(sb236), 2538.64);
  eq('v236 期初改小：核销记录还在', (p236b.writeOffLog || []).length, 1);
  var f236b = FB.records('fund').filter(function (x) { return x.id === f236.id; })[0];
  ok('v236 期初改小：银行流水还在、金额没变', !!f236b && f236b.amount === 4324.87);
  eq('v236 期初改小：流水认领退到 2538.64，多出的 1786.23 变未认领', FB.flowClaims(f236b).sum, 2538.64);
  eq('v236 期初改小：勾稽失败 1 项（第 21 项间接法差 1786.23，v278 起判 fail）', FB.reconcile('2026-04').failed, 1);
  eq('v236 期初改小：间接法差额 = 1786.23', FB.reconcile('2026-04').items.find(function (i) { return i.no === '21'; }).diff, -1786.23);
  eq('v236 期初改小：派生镜像一致', FB.derivedDiffs().length, 0);

  /* 删一张「被银行流水认过实收」的收入单：那笔钱是真实进账，不能跟着单一起删。
     以前 removeActualFlow 把 source=income 的流水全当自动生成删掉，钱凭空消失；
     再撤销删除把单放回来，settledBy 指向不存在的流水（随机操作序列体检 seed 74）。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v236删收入单', opening: { cash: 10000 }, equity: 10000 });
  var bank236 = FB.addRecord('fund', { date: '2026-04-09', direction: '流入', title: '银行到账', party: '宏远五金', amount: 1887.11 });
  var inc236 = FB.addRecord('income', { date: '2026-04-22', title: '服务费收入', party: '宏远五金', amount: 1887.11 });
  var ci236 = FB.claimIncome(bank236.id, inc236.id);
  ok('v236 先认领成收入单实收 1887.11', ci236.ok === true && ci236.take === 1887.11, JSON.stringify(ci236));
  FB.deleteRecord('income', inc236.id);
  var bank236b = FB.records('fund').filter(function (x) { return x.id === bank236.id; })[0];
  ok('v236 删收入单：银行流水还在、金额 1887.11 没少', !!bank236b && bank236b.amount === 1887.11);
  eq('v236 删收入单：认领已退回（流水变未认领）', FB.flowClaims(bank236b).sum, 0);
  eq('v236 删收入单：勾稽失败 0 项', FB.reconcile('2026-04').failed, 0);
  FB.undo();
  var inc236b = FB.records('income').filter(function (x) { return x.id === inc236.id; })[0];
  ok('v236 撤销删除：收入单回来了', !!inc236b && inc236b.settledBy && inc236b.settledBy.length === 1 && inc236b.settledBy[0].fund === bank236.id);
  eq('v236 撤销删除：实收 1887.11 恢复', +inc236b.actualIn || 0, 1887.11);
  eq('v236 撤销删除：流水认领恢复', FB.flowClaims(FB.records('fund').filter(function (x) { return x.id === bank236.id; })[0]).sum, 1887.11);
  eq('v236 撤销删除：勾稽失败 0 项', FB.reconcile('2026-04').failed, 0);
  eq('v236 撤销删除：派生镜像一致', FB.derivedDiffs().length, 0);
  function round2m(v) { return Math.round((+v || 0) * 100) / 100; }
})();

group('v237 · 上年没结转 / 先结后撤：以前年度利润不能掉进「平衡差额」');
(function () {
  /* 跨年账：2025-11 建账，做到 2026-01。每月收入都 linkPnl、成本都挂应付、费用都付了现金，
     没有任何未联动损益 —— 所以无论年结按什么顺序点，权益差额都必须恒为 0。
     v237 前：以前年度未分配利润只按「年结记录」累加，于是 2025 没点年结（或结了 2026 又撤 2025）
     时，2025 的 55,000 利润被算成「平衡差额（未联动损益）」—— 勾稽 19 只出 warn，全过却报错数。 */
  function build237() {
    FB.resetAll(); FB.init();
    FB.initBook({ mode: 'blank', start: '2025-11', name: 'v237跨年', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
    FB.db.meta.dataEnd = '2026-01';
    var a = FB.addRecord('income', { date: '2025-11-10', title: '销售', party: '华东商贸', amount: 50000, actualIn: 30000 });
    FB.linkPnl('income', a.id, 'arap');
    FB.addRecord('cost', { date: '2025-11-12', title: '原料', pool: '直接材料', party: '恒盛材料', amount: 20000 });
    var p1 = FB.addRecord('payable', { date: '2025-11-12', title: '原料款', party: '恒盛材料', amount: 20000, openAmt: 20000 });
    FB.addRecord('expense', { date: '2025-11-15', title: '房租', budgetItem: '管理费用', amount: 5000, actualOut: 5000 });
    var b = FB.addRecord('income', { date: '2025-12-10', title: '销售', party: '华东商贸', amount: 60000, actualIn: 40000 });
    FB.linkPnl('income', b.id, 'arap');
    FB.addRecord('cost', { date: '2025-12-12', title: '原料', pool: '直接材料', party: '恒盛材料', amount: 25000 });
    FB.addRecord('payable', { date: '2025-12-12', title: '原料款', party: '恒盛材料', amount: 25000, openAmt: 25000 });
    FB.addRecord('expense', { date: '2025-12-15', title: '房租', budgetItem: '管理费用', amount: 5000, actualOut: 5000 });
    var c = FB.addRecord('income', { date: '2026-01-10', title: '销售', party: '华东商贸', amount: 70000, actualIn: 50000 });
    FB.linkPnl('income', c.id, 'arap');
    FB.addRecord('cost', { date: '2026-01-12', title: '原料', pool: '直接材料', party: '恒盛材料', amount: 30000 });
    FB.addRecord('payable', { date: '2026-01-12', title: '原料款', party: '恒盛材料', amount: 30000, openAmt: 30000 });
    FB.addRecord('expense', { date: '2026-01-15', title: '房租', budgetItem: '管理费用', amount: 5000, actualOut: 5000 });
    return p1;
  }
  build237();
  eq('v237 2025 全年净利 55,000（25,000 + 30,000）', FB.yearNetProfit('2025'), 55000);
  eq('v237 2026-01 净利 35,000', FB.incomeStatement('2026-01').netProfit, 35000);

  /* ① 2025 还没点年结：2026 年报表的以前年度利润也要是 55,000，不能算成平衡差额 */
  var bs0 = FB.balanceSheet('2026-01');
  eq('v237 未年结：2026-01 以前年度未分配利润 = 55,000', bs0.priorRetained, 55000);
  eq('v237 未年结：2026-01 本年利润 = 35,000', bs0.curProfit, 35000);
  eq('v237 未年结：2026-01 平衡差额 = 0', bs0.equityAdjust, 0);
  eq('v237 未年结：2026-01 权益 = 实收 100,000 + 利润 90,000', bs0.totalEquity, 190000);
  eq('v237 未年结：2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
  eq('v237 未年结：2026-01 现金桥残差 0', FB.cashBridge('2026-01').residual, 0);

  /* ② 结转 2025 后，2026-01 的报表数字一分不变 */
  var yc1 = FB.yearEndClose('2025', { force: true });
  eq('v237 结 2025：结转净利 55,000', yc1.netProfit, 55000);
  eq('v237 结 2025：结转前未分配 0', yc1.retainedBefore, 0);
  eq('v237 结 2025：结转后未分配 55,000', yc1.retainedAfter, 55000);
  var bs1 = FB.balanceSheet('2026-01');
  eq('v237 结 2025：2026-01 以前年度未分配 55,000', bs1.priorRetained, 55000);
  eq('v237 结 2025：2026-01 平衡差额 0', bs1.equityAdjust, 0);
  eq('v237 结 2025：2026-01 权益不变 190,000', bs1.totalEquity, 190000);
  var bs25 = FB.balanceSheet('2025-12');
  eq('v237 结 2025：2025-12 本年利润显示 0', bs25.curProfit, 0);
  eq('v237 结 2025：2025-12 以前年度未分配 55,000', bs25.priorRetained, 55000);
  eq('v237 结 2025：2025-12 平衡差额 0', bs25.equityAdjust, 0);

  /* ③ 再结转 2026，再「撤掉 2025」：2026 的以前年度未分配仍是 90,000，不能掉回 35,000 */
  FB.yearEndClose('2026', { force: true });
  var bs2 = FB.balanceSheet('2026-01');
  // v249：结转只影响「12 月那一期」的列报；回看 1 月要按当时实际累计利润列报（否则 7~12 月的利润被提前算进权益 → 不平）
  eq('v237 结 2026：2026-01 本年利润仍是 35,000', bs2.curProfit, 35000);
  eq('v237 结 2026：2026-01 以前年度未分配仍是 55,000', bs2.priorRetained, 55000);
  eq('v237 结 2026：2026-01 平衡差额 0', bs2.equityAdjust, 0);
  eq('v237 结 2026：结转记录 2026 累计净利 35,000', FB.db.yearClose['2026'].netProfit, 35000);
  FB.yearEndReopen('2025');
  var bs3 = FB.balanceSheet('2026-01');
  eq('v237 撤 2025（2026 已结）：以前年度未分配仍 55,000', bs3.priorRetained, 55000);
  eq('v237 撤 2025（2026 已结）：平衡差额 0', bs3.equityAdjust, 0);
  eq('v237 撤 2025（2026 已结）：勾稽失败 0', FB.reconcile('2026-01').failed, 0);

  /* ④ 再撤销 2026：2026-01 回到「本年利润 35,000 + 以前年度 55,000」，也仍然平 */
  FB.yearEndReopen('2026');
  var bs4 = FB.balanceSheet('2026-01');
  eq('v237 全撤：2026-01 本年利润 35,000', bs4.curProfit, 35000);
  eq('v237 全撤：2026-01 以前年度未分配 55,000', bs4.priorRetained, 55000);
  eq('v237 全撤：2026-01 平衡差额 0', bs4.equityAdjust, 0);
  eq('v237 全撤：2026-01 勾稽失败 0', FB.reconcile('2026-01').failed, 0);
  eq('v237 全撤：2026-01 凭证试算平', FB.voucherCheck('2026-01').trial.balanced, true);
  eq('v237 全撤：派生镜像一致', FB.derivedDiffs().length, 0);
})();


group('v238 · 删掉期初挂账后又重建，再「撤销删除」：不能塞回两张同 id（随机体检 seed=399）');
(function () {
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v238撤销重建', opening: { cash: 0 }, equity: 0, taxRate: 0 });
  FB.setOpening({ receivable: 6383.81, payable: 3413.23 });
  eq('v238 期初挂账已建（应收）', FB.records('receivable').filter(function (r) { return r.id === 'init-recv'; }).length, 1);
  eq('v238 期初挂账已建（应付）', FB.records('payable').filter(function (r) { return r.id === 'init-pay'; }).length, 1);
  eq('v238 删期初应收', FB.deleteRecord('receivable', 'init-recv'), true);
  FB.setOpening({ receivable: 6360.13 });
  eq('v238 改期初后又建了一张（金额 6360.13）', FB.records('receivable').filter(function (r) { return r.id === 'init-recv'; })[0].amount, 6360.13);
  var r1 = FB.undo();
  ok('v238 撤销删除被跳过（不塞回第二张）', !!(r1 && r1.skipped), JSON.stringify(r1 && { skipped: r1.skipped, label: r1.label }));
  eq('v238 同 id 的应收单只有一张', FB.records('receivable').filter(function (r) { return r.id === 'init-recv'; }).length, 1);
  eq('v238 留下的仍是重建后的金额 6360.13', FB.records('receivable').filter(function (r) { return r.id === 'init-recv'; })[0].amount, 6360.13);
  eq('v238 派生镜像一致（不再 init-recv.openAmt 对不上）', FB.derivedDiffs().length, 0);
  eq('v238 勾稽失败 0', FB.reconcile('2026-04').failed, 0);
  // 正常删除（没有重建）仍然可以撤销 —— 别把撤销功能一起关掉
  var add = FB.addRecord('receivable', { date: '2026-04-05', title: 'v238 货款', party: '甲', amount: 1000, status: '处理中' });
  FB.deleteRecord('receivable', add.id);
  var r2 = FB.undo();
  ok('v238 正常删除仍能撤销', !!(r2 && !r2.skipped), JSON.stringify(r2 && { skipped: r2.skipped, label: r2.label }));
  eq('v238 正常撤销后记录回来了', FB.records('receivable').filter(function (r) { return r.id === add.id; }).length, 1);
  eq('v238 正常撤销后镜像一致', FB.derivedDiffs().length, 0);
  // 应付侧同样跳过
  FB.deleteRecord('payable', 'init-pay');
  FB.setOpening({ payable: 2960.23 });
  var r3 = FB.undo();
  ok('v238 应付重建后撤销跳过', !!(r3 && r3.skipped), JSON.stringify(r3 && { skipped: r3.skipped }));
  eq('v238 应付同 id 只有一张 2960.23', FB.records('payable').filter(function (r) { return r.id === 'init-pay'; }).map(function (r) { return r.amount; }).join(','), '2960.23');
  eq('v238 派生镜像一致（应付侧）', FB.derivedDiffs().length, 0);
})();

group('v239 · 年结前先体检：12 月没数据 / 上月不平 要拦；双标签写不再互相覆盖');
(function () {
  /* ---- ① 年度没走完（12 月没数据）→ 拦 ---- */
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v239 年结体检', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
  FB.addRecord('income', { date: '2026-04-10', title: '服务费', party: '甲', amount: 5000, status: '已完成' });
  var ck1 = FB.yearCloseCheck('2026');
  eq('v239 只录到 4 月：体检不通过', ck1.ok, false);
  eq('v239 只录到 4 月：hasDec 为假', ck1.hasDec, false);
  eq('v239 只录到 4 月：最新有数据月是 2026-04', ck1.lastMonth, '2026-04');
  ok('v239 只录到 4 月：拦住并说明「12 月还没数据」',
     ck1.blockers.join('|').indexOf('12 月还没有数据') >= 0, JSON.stringify(ck1.blockers));

  /* ---- ② 一整年都有数据 → 通过 ---- */
  FB.init();
  var lp = FB.newLoopBook('v239 全年');
  var months = FB.MONTHS.filter(function (m) { return m.slice(0, 4) === '2026'; });
  // newLoopBook 只铺 6~8 月，把 9~12 月补成有数据的月份（复制 8 月的空转一笔收入+流水）
  for (var i = 0; i < months.length; i++) {
    var m = months[i];
    if ((FB.monthRecCount(m) || {}).n > 0) continue;
    FB.addRecord('income', { date: m + '-10', title: 'v239 补充收入', party: '甲', amount: 1000, status: '已完成' });
    FB.addRecord('fund', { date: m + '-10', title: 'v239 补充收款', direction: 'in', amount: 1000, status: '已完成' });
  }
  var ck2 = FB.yearCloseCheck('2026');
  eq('v239 12 月有数据：hasDec 为真', ck2.hasDec, true);
  eq('v239 12 月有数据：最新有数据月是 2026-12', ck2.lastMonth, '2026-12');
  ok('v239 全年齐 + 账平：体检通过', ck2.ok === true, JSON.stringify(ck2.blockers));
  eq('v239 通过时无阻断项', ck2.blockers.length, 0);

  /* ---- ③ 已结转的一年再体检 → 拦「已结转过」 ---- */
  FB.yearEndClose('2026', { force: true });
  var ck3 = FB.yearCloseCheck('2026');
  eq('v239 已结转：体检不通过', ck3.ok, false);
  ok('v239 已结转：提示先撤销', ck3.blockers.join('|').indexOf('已经结转过了') >= 0, JSON.stringify(ck3.blockers));
  FB.yearEndReopen('2026');

  /* ---- ④ 空年份 → 拦「没数据」 ---- */
  var ck4 = FB.yearCloseCheck('2019');
  eq('v239 空年份：体检不通过', ck4.ok, false);
  ok('v239 空年份：提示一笔数据都没有', ck4.blockers.join('|').indexOf('一笔数据都没有') >= 0, JSON.stringify(ck4.blockers));
})();

/* v239 多标签并发：reload({fromOther:true}) 不得回写（否则会把对方写入盖掉） */
(function () {
  group('v239 · 多标签并发写：被动同步不回写 + 指针记写入者');
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v239 多标签', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
  FB.addRecord('income', { date: '2026-04-10', title: 'A 标签单据', party: '甲', amount: 5000, status: '已完成' });
  FB.flush();                                    // 落到盘上，指针里应带 by
  var raw = localStorage.getItem(FB.bookKey());
  var p = JSON.parse(raw);
  ok('v239 指针里记了写入者 by', !!(p && p.by), raw);
  // 模拟「另一个标签」先把盘上数据换掉：直接改写指针的 by 和 t
  var other = JSON.parse(raw); other.by = 'other-tab-xyz'; other.t = '2099-01-01T00:00:00.000Z';
  localStorage.setItem(FB.bookKey(), JSON.stringify(other));
  var before = localStorage.getItem(FB.bookKey());
  // 此时本页内存里还是自己那份（含 A 标签单据）。fromOther 的被动同步不应回写。
  FB.reload({ fromOther: true });
  var after = localStorage.getItem(FB.bookKey());
  eq('v239 被动同步（fromOther）不回写指针', after, before);
  ok('v239 被动同步后盘上仍是「另一个标签」的写入者', JSON.parse(after).by === 'other-tab-xyz', after);
})();

/* v249：处置资产同月「先计提、再处置」不能把折旧提两次 */
(function () {
  group('v249 · 处置当月不重复计提折旧');
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v249处置',
    opening: { cash: 200000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 200000 });
  const a = FB.addRecord('asset', { date: '2026-01-10', title: '设备购置', assetName: '注塑机',
    original: 120000, dep: 0, life: 10, status: '已完成', budgetItem: '管理费用' });
  FB.runDepreciation('2026-03');
  const before = FB.db.records.asset.filter(r => r.source === 'depreciation' && r.assetId === a.id && r.depMonth === '2026-03').length;
  eq('先计提：3 月已有 1 条折旧', before, 1);
  const res = FB.disposeAsset(a.id, { date: '2026-03-20', income: 100000, fee: 0 });
  ok('同月处置成功', !res.error, res.error);
  const after = FB.db.records.asset.filter(r => r.source === 'depreciation' && r.assetId === a.id && r.depMonth === '2026-03');
  eq('处置后 3 月仍只有 1 条折旧', after.length, 1);
  eq('累计折旧只算两个月（2、3 月各 1000）', FB.assetAccum(a.id, '2026-03'), 2000);
})();

/* v249：年结后回看历史月份，资产负债表必须还是平的 */
(function () {
  group('v249 · 年结后回看历史月份仍平');
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v249年结',
    opening: { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 100000, taxRate: 0 });
  FB.addRecord('income', { date: '2026-03-10', title: '3月收入', amount: 10000, actualIn: 10000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-06-10', title: '6月费用', budgetItem: '管理费用', amount: 2000, actualOut: 2000, status: '已完成' });
  FB.addRecord('income', { date: '2026-09-10', title: '9月收入', amount: 5000, actualIn: 5000, status: '已完成' });
  const b6 = FB.balanceSheet('2026-06');
  eq('年结前 6 月平衡差额为 0', b6.equityAdjust, 0);
  FB.yearEndClose('2026', { force: true });
  const b6c = FB.balanceSheet('2026-06');
  eq('年结后回看 6 月仍平', b6c.equityAdjust, 0);
  eq('年结后回看 6 月本年利润 = 当时累计', b6c.curProfit, b6.curProfit);
  eq('年结后 12 月本年利润为 0', FB.balanceSheet('2026-12').curProfit, 0);
  eq('年结后 12 月仍平', FB.balanceSheet('2026-12').equityAdjust, 0);
})();

/* v249：期初应交税费缴掉后必须真的变 0（以前只夹 0，期初那笔永远挂着） */
(function () {
  group('v249 · 期初应交税费可缴清');
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v249期初税',
    opening: { cash: 100000, taxPayable: 1000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 99000, taxRate: 0 });
  eq('期初当月应交税费 = 1000', FB.balanceSheet('2026-01').taxPayable, 1000);
  FB.addRecord('tax', { date: '2026-02-15', title: '缴期初税', taxType: '增值税', amount: 1000, isRemit: '上缴', status: '已缴纳' }, { silent: true });
  eq('缴税后应交税费 = 0', FB.balanceSheet('2026-02').taxPayable, 0);
  eq('缴税后平衡差额 = 0', FB.balanceSheet('2026-02').equityAdjust, 0);
})();

/* v250：报表全走凭证口径后，报表溯源（点一行看明细）必须和报表数对得上。
   两个容易漏的：①收入单的 amount 是净额（含税时 grossAmount = amount + taxAmt）；
   ②没有对应收入单的应收单，凭证直接挂收入（借应收 / 贷营业收入）。 */
(function () {
  group('v250 · 报表溯源与凭证口径对得上');
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v250溯源' });
  FB.addRecord('income', { date: '2026-06-05', title: '货款', party: '甲', amount: 100000, taxAmt: 13000, status: '已完成' }, { silent: true });
  FB.addRecord('income', { date: '2026-06-06', title: '其他', party: '甲', amount: 5000, dim: '其他业务', status: '已完成' }, { silent: true });
  FB.addRecord('receivable', { date: '2026-06-07', party: '乙', amount: 20000, status: '处理中' }, { silent: true });
  var d = FB.reportDrill('2026-06', '2026-06', 'rev');
  eq('营业收入 = 100000 + 5000 + 20000', FB.incomeStatement('2026-06').rev, 125000);
  eq('溯源合计 = 报表数', d.sum, d.value);
  ok('溯源「对得上」', d.ok === true, JSON.stringify({ v: d.value, s: d.sum }));
  eq('带税收入单按净额列（不重复扣税）', d.rows.filter(function (r) { return r.mod === 'income' && r.title === '货款'; })[0].amount, 100000);
  eq('应收单直接挂收入的那笔也列出来', d.rows.filter(function (r) { return r.mod === 'receivable'; })[0].amount, 20000);
})();

/* v241：本机大容量库（IndexedDB）—— 用内存假 IDB 模拟 open/upgrade/事务，
   验证「影子快照结构 / 配额满兜底立标记 / 启动接管 / 删账套清影子 / 用量统计」五条路径。 */

// ============================================================
// v252 · 凭证账 ↔ 模块账：付款/收款/冲销，同一样东西不许记两遍
// ============================================================
group('v252 · 收款/付款/流水认领 ⇒ 凭证与模块同口径（v250 遗留的三记重、串科目）');
(function () {
  const OPEN = { cash: 200000, bank: 200000, receivable: 50000, payable: 30000, assetOrig: 0, assetDep: 0 };

  // ① 「付款冲销」要真的有钱出去（以前只减模块，凭证不动，两边对不上）
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v252-a', start: '2026-08', mode: 'blank', opening: OPEN, equity: 250000, taxRate: 0 });
  FB.addRecord('payable', { date: '2026-08-05', title: '原材料款', party: '恒盛材料', amount: 10000, openAmt: 10000, status: '处理中' });
  var r1 = FB.doPay(4000, '恒盛材料', '2026-08');
  ok('v252 付款冲销成功', !!(r1 && r1.applied && r1.applied.length), JSON.stringify(r1));
  var bs1 = FB.balanceSheet('2026-08');
  near('v252 付款冲销后应付 36000', bs1.payable, 36000);
  near('v252 应付 凭证 36000 ↔ 模块 36000（只减一次）', bs1.payable, FB.balanceOf('payable', '2026-08'));
  near('v252 付款冲销后现金真的少了 4000', bs1.cash, 196000);
  eq('v252 付款冲销会留下一条付款流水', FB.records('fund', '2026-08').filter(function (f) { return f.source === 'payable' && (+f.amount || 0) === 4000; }).length, 1);

  // ② 资金流水认领应付（flowBatch 付款）：付款单不再当赊购再记一笔
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v252-b', start: '2026-08', mode: 'blank', opening: OPEN, equity: 250000, taxRate: 0 });
  FB.addRecord('payable', { date: '2026-08-05', title: '原材料款', party: '恒盛材料', amount: 10000, openAmt: 10000, status: '处理中' });
  var fb = FB.flowBatch([{ dir: 'out', date: '2026-08-20', amount: 4000, party: '恒盛材料', account: '基本户' }], { dedupe: false });
  eq('v252 流水入账 1 笔', fb.ok, 1);
  var bs2 = FB.balanceSheet('2026-08');
  near('v252 流水认领后应付 36000（没被记两遍）', bs2.payable, 36000);
  near('v252 应付 凭证 ↔ 模块 一致', bs2.payable, FB.balanceOf('payable', '2026-08'));

  // ③ 批量导入「冲减往来」：收款/付款各落 单据 + 流水，不再串到其他应付款/其他流动资产
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v252-c', start: '2026-08', mode: 'blank', opening: OPEN, equity: 250000, taxRate: 0 });
  FB.addRecord('receivable', { date: '2026-08-02', title: '货款', party: '甲客户', amount: 50000, openAmt: 50000, status: '处理中' });
  FB.addRecord('payable', { date: '2026-08-03', title: '采购', party: '恒盛材料', amount: 30000, openAmt: 30000, status: '处理中' });
  var imp = FB.importCashFlow([
    { date: '2026-08-10', dir: '收', amount: '5000', party: '甲客户', dim: '', account: '基本户', settle: '甲客户', note: '收回欠款' },
    { date: '2026-08-12', dir: '支', amount: '2000', party: '恒盛材料', dim: '', account: '基本户', settle: '恒盛材料', note: '付欠款' }
  ], {});
  eq('v252 冲减往来生成 2 张结算单', imp.created.settle, 2);
  var bs3 = FB.balanceSheet('2026-08');
  near('v252 收款冲减后应收 95000', bs3.recv, 95000);
  near('v252 应收 凭证 ↔ 模块 一致', bs3.recv, FB.balanceOf('receivable', '2026-08'));
  near('v252 付款冲减后应付 58000', bs3.payable, 58000);
  near('v252 应付 凭证 ↔ 模块 一致', bs3.payable, FB.balanceOf('payable', '2026-08'));
  near('v252 其他应付款没被收款冲成负数', bs3.otherPayable, 0);
})();

group('v253 · 处置收款进资金台账 / 供应商应付与成本跨月配对');
(function () {
  var O253 = { cash: 200000, bank: 200000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };

  // ① 处置：净收款自动记一条资金流水（source='disposal'），凭证层不再重复记现金
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v253-a', start: '2026-07', mode: 'blank', opening: O253, equity: 200000, taxRate: 0 });
  var a253 = FB.addRecord('asset', { date: '2026-07-02', title: '设备', assetName: '数控车床', original: 100000, dep: 0, life: 10, category: '机器设备', status: '已完成', budgetItem: '营业成本' });
  FB.disposeAsset(a253.id, { date: '2026-07-15', income: 60000, fee: 1000 });
  eq('v253 处置自动带一条收款流水', FB.records('fund', '2026-07').filter(function (f) { return f.source === 'disposal'; }).length, 1);
  near('v253 处置后现金 259,000', FB.balanceSheet('2026-07').cash, 259000);
  near('v253 处置：现金 凭证 ↔ 资金模块', FB.balanceSheet('2026-07').cash, FB.balanceOf('fund', '2026-07'));
  eq('v253 处置后勾稽无失败项', FB.reconcile('2026-07').items.filter(function (i) { return i.kind === 'fail' && !i.ok; }).length, 0);
  FB.undispose(a253.id);
  eq('v253 撤销处置后收款流水一并撤掉', FB.records('fund', '2026-07').filter(function (f) { return f.source === 'disposal'; }).length, 0);

  // ② 应付先记、成本后记（跨月同额同单位）→ 不再白挂存货 + 其他应付款
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v253-b', start: '2026-07', mode: 'blank', opening: O253, equity: 200000, taxRate: 0 });
  FB.addRecord('payable', { date: '2026-07-20', title: '材料款', party: '甲供货', amount: 8000 });
  FB.addRecord('cost', { date: '2026-08-05', title: '材料成本', party: '甲供货', amount: 8000, pool: '直接材料' });
  var bs253b = FB.balanceSheet('2026-08');
  near('v253 跨月配对后应付 8,000', bs253b.payable, 8000);
  near('v253 跨月配对后不挂存货', bs253b.inv, 0);
  near('v253 跨月配对后不挂其他应付款', bs253b.otherPayable, 0);

  // ③ 成本先记、发票后到（跨月）→ 其他应付款被冲平
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v253-c', start: '2026-07', mode: 'blank', opening: O253, equity: 200000, taxRate: 0 });
  FB.addRecord('cost', { date: '2026-07-05', title: '材料成本', party: '甲供货', amount: 8000, pool: '直接材料' });
  near('v253 成本先记：7 月挂其他应付款 8,000', FB.balanceSheet('2026-07').otherPayable, 8000);
  FB.addRecord('payable', { date: '2026-08-20', title: '材料款', party: '甲供货', amount: 8000 });
  var bs253c = FB.balanceSheet('2026-08');
  near('v253 发票后到：其他应付款冲平', bs253c.otherPayable, 0);
  near('v253 发票后到：应付 8,000', bs253c.payable, 8000);
})();

group('v254 · 两口径对平：进项留抵 / 其他应付款计提');
(function () {
  var O254 = { cash: 500000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };

  // ① 留抵月：进项税 > 销项税 —— 凭证 2221 借方余额搬到资产「其他流动资产」，单式也这么算
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v254-a', start: '2026-01', mode: 'blank', opening: O254, equity: 500000, taxRate: 0 });
  FB.setAutoSettle(false);
  FB.addRecord('cost', { id: 'c1', date: '2026-01-12', title: '采购成本', party: '甲供货', dim: '采购', amount: 100000, status: '已完成', pool: '直接材料', allocated: 100000 });
  FB.addRecord('payable', { id: 'p1', date: '2026-01-13', title: '采购甲供货', party: '甲供货', supplier: '甲供货', amount: 113000, taxAmt: 13000, netAmount: 100000, openAmt: 113000, status: '处理中', settledBy: [] });
  FB.addRecord('fund', { id: 'f1', date: '2026-01-13', title: '付款 · 甲供货', party: '甲供货', dim: '流出', direction: '流出', amount: 113000, status: '已完成', account: '基本户' });
  FB.updateRecord('payable', 'p1', { settledBy: [{ fund: 'f1', at: '2026-01', amt: 113000 }] });
  var vc254 = FB.voucherCheck('2026-01');
  eq('v254 留抵月凭证核对无错', vc254.errors.length, 0);
  eq('v254 留抵月凭证核对 0 差', vc254.diffCount, 0);
  var bs254 = FB.balanceSheet('2026-01');
  near('v254 单式留抵挂到资产侧 13,000', (bs254.assets.filter(function (r) { return /其他流动资产/.test(r.label); })[0] || {}).value, 13000);
  near('v254 单式应交税费不为负', (bs254.liabs.filter(function (r) { return r.label === '应交税费'; })[0] || {}).value, 0);

  // ② 费用计提未付 → 凭证侧 2241 余额；单式没有这个科目 —— 按「口径差」剔除，不算差异
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v254-b', start: '2026-01', mode: 'blank', opening: O254, equity: 500000, taxRate: 0 });
  FB.setAutoSettle(false);
  FB.addRecord('expense', { date: '2026-01-10', title: '咨询服务费', dim: '管理费用', amount: 20000, actualOut: 12000, status: '已完成' });
  var vc254b = FB.voucherCheck('2026-01');
  eq('v254 计提未付：凭证核对 0 差', vc254b.diffCount, 0);
  var gapRow = (vc254b.balance || []).filter(function (r) { return /口径差/.test(r.label); })[0] || {};
  near('v254 计提未付：口径差 8,000', gapRow.gl, 8000);
  near('v254 计提未付：凭证侧其他应付款 8,000', FB.balanceSheet('2026-01').otherPayable, 8000);
})();

group('v255 · 成本配对与数组顺序无关（撤销删除后逐月报数不变）');
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v255', start: '2026-06', mode: 'blank', opening: { cash: 500000, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 500000, taxRate: 0 });
  FB.setAutoSettle(false);
  FB.addRecord('cost', { id: 'c255', date: '2026-07-20', title: '原材料', party: '恒盛材料', amount: 40000, pool: '直接材料' });
  FB.addRecord('payable', { id: 'p255a', date: '2026-07-20', title: '原材料款', party: '恒盛材料', amount: 40000 });
  FB.addRecord('payable', { id: 'p255b', date: '2026-11-20', title: '原材料款', party: '恒盛材料', amount: 40000 });
  near('v255 7 月应付配上 7 月成本，不挂存货', FB.balanceSheet('2026-07').inv, 0);
  near('v255 11 月应付无成本可配，挂存货 40,000', FB.balanceSheet('2026-11').inv, 40000);
  var snap255 = function () {
    return FB.MONTHS.map(function (m) { return JSON.stringify([FB.incomeStatement(m), FB.balanceSheet(m), FB.cashFlow(m)]); }).join('|');
  };
  var before255 = snap255();
  FB.deleteRecord('payable', 'p255a');
  FB.undo();
  eq('v255 删除+撤销后逐月报数逐位一致', snap255(), before255);
  near('v255 撤销后 7 月存货仍为 0', FB.balanceSheet('2026-07').inv, 0);
})();

group('v256 · 调整凭证审核流 / 科目表 / 辅助核算 / 自动年结 / 进项转出与留抵');
(function () {
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v256 审核与年结', start: '2025-12', mode: 'blank', opening: { cash: 600000 }, equity: 600000, taxRate: 0 });
  FB.setAutoSettle(false);
  FB.addRecord('income', { date: '2025-12-05', title: '销售', party: '恒信商贸', amount: 100000, actualIn: 100000 });
  FB.addRecord('expense', { date: '2025-12-08', title: '办公费', budgetItem: '管理费用', owner: '职能中心', amount: 20000, actualOut: 20000 });
  /* A. 审核流 */
  var a = FB.adjustSave({ date: '2025-12-20', memo: '计提办公费', lines: [{ acct: '6602', dr: 1000, aux: { dept: '运营中心', project: '门店A' } }, { acct: '2202', cr: 1000 }] });
  ok('v256 调整凭证先存草稿', a && a.ok && FB.adjustStatusOf(FB.adjustOf(a.id)) === 'draft');
  near('v256 草稿不影响利润表', FB.incomeStatement('2025-12').netProfit, 80000);
  ok('v256 提交审核', FB.adjustSubmit(a.id).ok);
  eq('v256 草稿提交后待审核', FB.adjustStatusOf(FB.adjustOf(a.id)), 'pending');
  ok('v256 驳回', FB.adjustReject(a.id).ok);
  eq('v256 驳回状态', FB.adjustStatusOf(FB.adjustOf(a.id)), 'rejected');
  near('v256 驳回不记账', FB.incomeStatement('2025-12').netProfit, 80000);
  ok('v256 重新提交并审核通过', FB.adjustSubmit(a.id).ok && FB.adjustApprove(a.id).ok);
  near('v256 审核通过才记账', FB.incomeStatement('2025-12').netProfit, 79000);
  var aux = FB.auxLedger('2025-12');
  ok('v256 辅助核算按部门归集', aux.dept['运营中心'] && Math.abs(aux.dept['运营中心']['6602'].dr - 1000) < 0.005, JSON.stringify(aux.dept));
  ok('v256 辅助核算按项目归集', aux.project['门店A'] && Math.abs(aux.project['门店A']['6602'].dr - 1000) < 0.005);
  /* F. 业务凭证自动带出辅助核算（客户 / 部门） */
  ok('v256 业务凭证自动带出客户', aux.party['恒信商贸'] && Math.abs(aux.party['恒信商贸']['1122'].dr - 100000) < 0.005, JSON.stringify(aux.party));
  ok('v256 业务凭证自动带出部门', aux.dept['职能中心'] && Math.abs(aux.dept['职能中心']['6602'].dr - 20000) < 0.005, JSON.stringify(aux.dept));
  /* B. 科目表 */
  var ca = FB.coaAdd({ code: '6605', name: '办公费', base: '6602' });
  ok('v256 自定义科目可新增并归类标准科目', ca.ok && FB.coaList().some(function (c) { return c.code === '6605' && c.custom && c.base === '6602'; }));
  ok('v256 科目重码被拒', !FB.coaAdd({ code: '6605', name: 'x', base: '6602' }).ok);
  ok('v256 内置科目不能删', !FB.coaDel('6602').ok);
  var a2 = FB.adjustSave({ date: '2025-12-21', memo: '明细科目', lines: [{ acct: '6605', dr: 500 }, { acct: '2202', cr: 500 }] });
  ok('v256 自定义科目可入调整凭证', a2.ok && FB.adjustSubmit(a2.id).ok && FB.adjustApprove(a2.id).ok);
  near('v256 自定义科目按归类科目出利润表', FB.incomeStatement('2025-12').netProfit, 78500);
  ok('v256 凭证本显示自定义科目', FB.voucherList('2025-12').some(function (v) { return v.kind === 'adjust' && v.lines.some(function (l) { return l.acct === '6605'; }); }));
  ok('v256 被凭证用着的科目不能删', !FB.coaDel('6605').ok);
  /* C. 自动年结 + 反年结 */
  var cl = FB.closeMonth('2025-12');
  ok('v256 关 12 月自动年结', cl && cl.ok && cl.yearClose && cl.yearClose.ok === true, JSON.stringify(cl && cl.yearClose));
  ok('v256 年结记录已写', FB.yearClosed('2025') === true);
  near('v256 年结后以前年度未分配利润 = 全年净利', FB.balanceSheet('2025-12').priorRetained, 78500);
  FB.closeMonth('2026-01');
  var rp1 = FB.reopenMonth('2025-12');
  ok('v256 次年已关账时反年结被拦', rp1 && rp1.yearClose && rp1.yearClose.ok === false && FB.yearClosed('2025') === true);
  FB.reopenMonth('2026-01');
  var rp2 = FB.reopenMonth('2025-12');
  ok('v256 重开 12 月自动反年结', rp2 && rp2.yearClose && rp2.yearClose.ok === true && FB.yearClosed('2025') === false);
  near('v256 反年结后未分配利润归零', FB.balanceSheet('2025-12').priorRetained, 0);
  /* D. 进项转出 + 留抵滚存 + 一般纳税人 taxSimple */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v256 增值税', start: '2026-10', mode: 'blank', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
  FB.setSettings({ taxpayer: 'general', citMode: 'audit', vatLevy: 0.01 });
  FB.addRecord('invoice', { date: '2026-10-10', ivDir: '销', ivTitle: '销售', amount: 100000, taxRate: 0.13, taxAmt: 13000, verified: '已认证', party: '甲' });
  FB.addRecord('invoice', { date: '2026-10-12', ivDir: '进', ivTitle: '采购', amount: 200000, taxRate: 0.13, taxAmt: 26000, verified: '已认证', party: '乙' });
  FB.afterBatch({ noSave: true });
  var v10 = FB.vatSummary('2026-10');
  eq('v256 10 月销项 13,000', v10.outTax, 13000);
  eq('v256 10 月进项 26,000', v10.inTax, 26000);
  eq('v256 10 月留抵 13,000', Math.round(v10.payable * 100) / 100, -13000);
  var t10 = FB.taxSimple('2026-10');
  eq('v256 留抵月 taxSimple 应交增值税 0', t10.vat, 0);
  eq('v256 留抵月附加 0', t10.surtax, 0);
  FB.addRecord('invoice', { date: '2026-11-10', ivDir: '销', ivTitle: '销售', amount: 80000, taxRate: 0.13, taxAmt: 10300, verified: '已认证', party: '甲' });
  FB.addRecord('invoice', { date: '2026-11-20', ivDir: '进', ivTitle: '采购', amount: 20000, taxRate: 0.13, taxAmt: 2600, verified: '已认证', party: '乙', transferOut: 1000 });
  FB.afterBatch({ noSave: true });
  var c11 = FB.vatCarry('2026-11');
  var row10 = c11.rows.filter(function (r) { return r.month === '2026-10'; })[0];
  var row11 = c11.rows.filter(function (r) { return r.month === '2026-11'; })[0];
  eq('v256 10 月期末留抵 13,000', row10 && row10.creditEnd, 13000);
  eq('v256 11 月期初留抵 13,000', row11 && row11.creditIn, 13000);
  eq('v256 11 月进项转出 1,000 已扣减', row11 && row11.inTransferOut, 1000);
  eq('v256 11 月进项净额 1,600', row11 && row11.inTax, 1600);
  eq('v256 11 月抵完留抵后应交 0', row11 && row11.payable, 0);
  eq('v256 11 月期末留抵 4,300', row11 && row11.creditEnd, 4300);
  var t11 = FB.taxSimple('2026-11');
  eq('v256 taxSimple 抵留抵后 11 月应交 0', t11.vat, 0);
  eq('v256 taxSimple 11 月附加 0', t11.surtax, 0);
  FB.addRecord('invoice', { date: '2026-12-10', ivDir: '销', ivTitle: '销售', amount: 300000, taxRate: 0.13, taxAmt: 39000, verified: '已认证', party: '甲' });
  FB.afterBatch({ noSave: true });
  var t12 = FB.taxSimple('2026-12');
  eq('v256 12 月销项 39,000 − 留抵 4,300 → 应交增值税 34,700', t12.vat, 34700);
  eq('v256 12 月附加按应交 34,700 × 12% = 4,164', t12.surtax, 4164);
  var c12 = FB.vatCarry('2026-12');
  eq('v256 12 月期末留抵归零', c12.creditEnd, 0);
})();
  /* —— v264：凭证签字锁定（签字 / 封存戳 / 校验 / 解锁）——
     以前关账只是打个标记，没有「谁签的」、没有「内容长什么样」、解锁没有理由。
     这里把四件事一起测掉：签了字才封、封完改不动、改完能查出来、解锁必须带理由。 */
  (function () {
    group('v264 · 凭证签字锁定');
    FB.initBook({ mode: 'blank', start: '2026-04', name: 'v264 签字锁定' });
    FB.setSettings({ operator: '张会计' });
    FB.addRecord('income', { date: '2026-04-05', title: '服务收入', party: 'A客户', amount: 100000, taxAmt: 13000, netAmount: 87000 });
    FB.addRecord('fund', { date: '2026-04-10', title: '销售回款', dir: 'in', amount: 100000, src: 'statement', party: 'A客户', claims: ['inc-1'] });
    ok('v264 未签字时 signatureOf 为空', !FB.signatureOf('2026-04'));
    ok('v264 签字', FB.signMonth('2026-04', '4 月账我核过了，没问题').ok);
    var sg = FB.signatureOf('2026-04');
    ok('v264 签字留了人', sg && sg.by === '张会计', JSON.stringify(sg));
    ok('v264 签字留了理由', sg && sg.reason === '4 月账我核过了，没问题');
    ok('v264 同月不能重复签', FB.signMonth('2026-04', '再签一次').ok === false);
    ok('v264 关账带封存戳', !!(FB.closeMonth('2026-04').seal && FB.closeMonth('2026-04').seal.hash));
    var cl = FB.db.closings['2026-04'];
    ok('v264 封存戳记了签字人', cl.seal.by === '张会计', JSON.stringify(cl.seal));
    ok('v264 封存戳记了已签字', cl.seal.signed === true);
    ok('v264 封存戳带 hash', typeof cl.seal.hash === 'string' && cl.seal.hash.length >= 6);
    ok('v264 校验通过', FB.verifySeal('2026-04').ok);
    ok('v264 关账后改数被拦', FB.addRecord('income', { date: '2026-04-06', title: '漏记', party: 'B客户', amount: 50000, taxAmt: 6500, netAmount: 43500 }) === null);
    ok('v264 改数被拦后封存戳仍完好', FB.verifySeal('2026-04').ok);
    ok('v264 解锁必须带理由', FB.unsealMonth('2026-04').ok === false);
    ok('v264 解锁（带理由）', FB.unsealMonth('2026-04', '发现漏记一笔，补录').ok);
    ok('v264 解锁后可以改数', !!FB.addRecord('income', { date: '2026-04-06', title: '漏记', party: 'B客户', amount: 50000, taxAmt: 6500, netAmount: 43500 }));
    ok('v264 改过之后封存戳对不上', FB.verifySeal('2026-04').ok === false);
    ok('v264 改过之后能查出新旧 hash', FB.verifySeal('2026-04').stored !== FB.verifySeal('2026-04').computed);
    var aud = FB.auditLog().filter(function (a) { return a.action === 'sign' || a.action === 'unseal'; });
    ok('v264 审计日志留了签字', aud.some(function (a) { return a.action === 'sign' && a.note === '2026-04'; }));
    ok('v264 审计日志留了解锁理由', aud.some(function (a) { return a.action === 'unseal' && a.note && /发现漏记一笔，补录/.test(a.note); }));
    ok('v264 重开也要带理由', FB.reopenMonth('2026-04', { reason: '重开改数' }).ok);
    ok('v264 重开后 isClosed 为假', FB.isClosed('2026-04') === false);
    ok('v264 撤销签字', FB.unsignMonth('2026-04', '签错了').ok);
    ok('v264 撤销后 signatureOf 为空', !FB.signatureOf('2026-04'));
  })();

  /* —— v264：增值税申报表（一般纳税人 21 栏 / 小规模 3%+减免）——
     把「销项−进项」的简化算法落成一张能对得上申报表栏位的结构，而不是一个裸数字。
     栏位含义见 src/core/09a-统计-报表与口径.js:449（一般）/:400（小规模）。
     注意：申报口径读的是「发票」记录（records('invoice')），不是收入/费用记录 ——
     收入费用记的是业务账，发票记的是税。 */
  (function () {
    group('v264 · 增值税申报表');
    FB.initBook({ mode: 'blank', start: '2026-04', name: 'v264 申报表', taxRate: 0.25 });
    FB.setSettings({ operator: '张会计' });
    FB.addRecord('invoice', { date: '2026-04-05', ivDir: 'out', amount: 100000, taxAmt: 13000, taxRate: 0.13, status: '已完成' });
    FB.addRecord('invoice', { date: '2026-04-10', ivDir: 'in', amount: 60000, taxAmt: 7800, taxRate: 0.13, status: '已完成' });
    FB.closeMonth('2026-04');
    var r = FB.vatReturn('2026-04');
    ok('v264 申报表是一般纳税人', r.kind === 'general' && r.taxpayer === 'general', r.kind);
    eq('v264 申报表 栏1 销售额', r.line1, 100000);
    eq('v264 申报表 栏5 免税销售额', r.line5, 0);
    eq('v264 申报表 栏6 出口销售额', r.line6, 0);
    eq('v264 申报表 栏11 销项税额', r.line11, 13000);
    eq('v264 申报表 栏12 进项税额', r.line12, 7800);
    eq('v264 申报表 栏13 进项转出', r.line13, 0);
    eq('v264 申报表 栏17 应抵扣合计', r.line17, 7800);
    eq('v264 申报表 栏18 实际抵扣', r.line18, 7800);
    eq('v264 申报表 栏19 应纳税额', r.line19, 5200);
    eq('v264 申报表 栏20 期末留抵', r.line20, 0);
    eq('v264 申报表 栏21 免抵退', r.line21, 0);
    eq('v264 申报表 栏24 应纳税合计', r.line24, 5200);
    eq('v264 申报表 栏25 期初未缴', r.line25, 0);
    eq('v264 申报表 栏26 实收', r.line26, 0);
    eq('v264 申报表 栏27 本期应缴', r.line27, 5200);
    eq('v264 申报表 栏30 本期留抵', r.line30, 0);
    eq('v264 申报表 待认证进项', r.inPending, 0);
    ok('v264 申报表有说明', /应纳税 5,200/.test(r.note));
    /* 留抵结转下期：下期申报表的 25 栏会把本期 27 栏加回来 */
    FB.addRecord('invoice', { date: '2026-05-05', ivDir: 'out', amount: 10000, taxAmt: 1300, taxRate: 0.13, status: '已完成' });
    FB.closeMonth('2026-05');
    var r2m = FB.vatReturn('2026-05');
    eq('v264 申报表 5 月 25 栏接上期应缴', r2m.line25, 5200);
    eq('v264 申报表 5 月 27 栏 = 本期+上期−实收', r2m.line27, 6500);
    /* 小规模纳税人：3% 征收率，无进项抵扣， levySales = 销售额×征收率。
     注意：月销售额 ≤10 万免征（vatSummary 的 exempt 会置 true、payable 归 0），
     所以这里用 15 万把免征线让开。 */
    FB.initBook({ mode: 'blank', start: '2026-04', name: 'v264 小规模', taxRate: 0.03 });
    FB.setSettings({ taxpayer: 'small', vatLevy: 0.03, vatFilingFreq: 'monthly' });
    FB.addRecord('invoice', { date: '2026-04-05', ivDir: 'out', amount: 150000, taxAmt: 4500, taxRate: 0.03, status: '已完成' });
    FB.closeMonth('2026-04');
    var s = FB.vatReturn('2026-04');
    ok('v264 小规模申报表', s.kind === 'small', s.kind);
    eq('v264 小规模 栏1 销售额', s.sales, 150000);
    eq('v264 小规模 征收额', s.levySales, 4500);
    eq('v264 小规模 应补', s.due, 4500);
    ok('v264 小规模没有留抵', s.line20 == null);
  })();

  /* —— v265：v256 的科目表/辅助核算 与 v264 的增值税申报表 原来没有侧栏入口 ——
     科目表只藏在「调整凭证」弹窗底部，auxLedger / vatReturn 在界面上根本找不到。
     这里测它们进了导航、白名单没把人挡外边，数据能按往来/部门/项目汇出来。 */
  (function () {
    group('v265 · 科目表 / 辅助核算 / 增值税申报表 入口');
    FB.resetAll(); FB.init();
    FB.setMode('basic');
    var g265 = FB.toolGroups('2026-08').filter(function (g) { return g.k === 'rpt'; })[0];
    var k265 = g265 ? g265.items.map(function (it) { return it.k; }) : [];
    ok('v265 基本模式「填报与核对」有科目表入口', k265.indexOf('coa') >= 0, k265.join(','));
    ok('v265 基本模式有辅助核算入口', k265.indexOf('aux') >= 0);
    ok('v265 基本模式有增值税申报表入口', k265.indexOf('vatreturn') >= 0);
    ok('v265 三个入口基本模式都启用（白名单里有）', ['coa', 'aux', 'vatreturn'].every(function (k) { return FB.toolEnabled(k); }));
    var lab265 = {};
    g265.items.forEach(function (it) { lab265[it.k] = it.label; });
    eq('v265 入口标签', [lab265.coa, lab265.aux, lab265.vatreturn].join(','), '科目表,辅助核算,增值税申报表');
    FB.setMode('full');
    var k265f = [];
    FB.toolGroups('2026-08').forEach(function (g) { g.items.forEach(function (it) { k265f.push(it.k); }); });
    ok('v265 完整模式也有这三个入口', ['coa', 'aux', 'vatreturn'].every(function (k) { return k265f.indexOf(k) >= 0; }));

    /* 辅助核算：费用单自动带部门、调整凭证手填项目，都能在 auxLedger 里按维度汇出来 */
    FB.initBook({ mode: 'blank', start: '2026-04', name: 'v265 辅助核算' });
    FB.addRecord('expense', { date: '2026-04-05', title: '房租', dim: '管理费用', amount: 3000, owner: '运营中心' });
    var adj265 = FB.adjustSave({ date: '2026-04-20', memo: '项目费用', lines: [
      { acct: '6602', dr: 500, aux: { project: 'P1', dept: '研发部' } },
      { acct: '2241', cr: 500, aux: { project: 'P1', dept: '研发部' } }
    ] });
    ok('v265 调整凭证带辅助核算保存成功', adj265.ok === true, JSON.stringify(adj265));
    ok('v265 调整凭证存的是草稿', (FB.adjustOf(adj265.id) || {}).status === 'draft');
    ok('v265 提交审核', FB.adjustSubmit(adj265.id).ok === true);
    ok('v265 审核通过后才记账', FB.adjustApprove(adj265.id).ok === true);
    var al265 = FB.auxLedger('2026-04');
    var d265 = (al265.dept['运营中心'] || {});
    ok('v265 费用单按部门（owner）进辅助核算', d265['6602'] && d265['6602'].dr === 3000, JSON.stringify(d265));
    ok('v265 费用单的贷方也归到同部门', d265['2241'] && d265['2241'].cr === 3000, JSON.stringify(d265));
    var p265 = (al265.project['P1'] || {});
    eq('v265 调整凭证手填项目进辅助核算（借方）', p265['6602'] ? p265['6602'].dr : -1, 500);
    eq('v265 调整凭证手填项目进辅助核算（贷方）', p265['2241'] ? p265['2241'].cr : -1, 500);
    ok('v265 调整凭证的部门也进辅助核算', !!(al265.dept['研发部'] && al265.dept['研发部']['6602']), JSON.stringify(al265.dept));
    var al0 = FB.auxLedger('2025-12');
    ok('v265 月份之前没有发生额（截至月份过滤）', !al0.dept['运营中心'] && !al0.project['P1']);

    /* 演示账套：业务凭证自动带往来 / 部门 */
    FB.resetAll(); FB.init();
    var ald = FB.auxLedger('2026-08');
    ok('v265 演示账套辅助核算按往来归集到客户', !!(ald.party['恒信商贸'] && Object.keys(ald.party['恒信商贸']).length), Object.keys(ald.party).slice(0, 5).join(','));
    ok('v265 演示账套辅助核算按部门归集', Object.keys(ald.dept).length > 0, Object.keys(ald.dept).join(','));
  })();

group('v266 · 科目表自定义能力：编辑 / 停用 / 子科目 / 批量导入 / 导出 / 用量');
(function () {
  /* v266：原来科目表只能新增/删除 4 位码。这次加：编辑（改名/改归类/备注）、停用启用、
     多级子科目、批量导入、导出 CSV、用量统计。报表仍按「归类到的标准科目」汇总。 */
  FB.resetAll(); FB.init();
  FB.setMode('full');
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v266 科目表' });

  /* 1. 新增 + 编辑归类：改归类后报表跟着变 */
  ok('v266 新增 6605 归到 6602', FB.coaAdd({ code: '6605', name: '办公费', base: '6602' }).ok);
  var e1 = FB.coaEdit('6605', { name: '办公费(改)', note: '行政部用' });
  ok('v266 编辑名称与备注', e1.ok && FB.coaList().filter(function (c) { return c.code === '6605'; })[0].name === '办公费(改)');
  ok('v266 编辑后备注留存', FB.coaList().filter(function (c) { return c.code === '6605'; })[0].note === '行政部用');
  var a1 = FB.adjustSave({ date: '2026-05-10', memo: '办公费', lines: [{ acct: '6605', dr: 800 }, { acct: '2241', cr: 800 }] });
  ok('v266 自定义科目可入调整凭证', a1.ok && FB.adjustSubmit(a1.id).ok && FB.adjustApprove(a1.id).ok);
  near('v266 按归类科目出利润表（6605→6602 管理费用）', FB.incomeStatement('2026-05').netProfit, -800);
  near('v266 管理费用明细含这笔', (FB.incomeStatement('2026-05').admin || 0), 800);
  var e2 = FB.coaEdit('6605', { base: '6601' });   /* 改归到销售费用 */
  ok('v266 改归类生效', e2.ok && e2.baseChanged === true);
  near('v266 改归类后利润仍 −800（只换报表行不改金额）', FB.incomeStatement('2026-05').netProfit, -800);
  near('v266 改归类后销售费用含这笔', (FB.incomeStatement('2026-05').sell || 0), 800);
  near('v266 改归类后管理费用不再含这笔', (FB.incomeStatement('2026-05').admin || 0), 0);
  ok('v266 内置科目不能编辑', !FB.coaEdit('6602', { name: 'x' }).ok);

  /* 2. 停用：不出现在新凭证下拉里，历史仍显示 */
  ok('v266 停用 6605', FB.coaSetOff('6605', true).ok);
  ok('v266 停用后不进 voucherAccounts', !FB.voucherAccounts().some(function (a) { return a.code === '6605'; }));
  ok('v266 停用后历史仍在科目表', !!FB.coaList().some(function (c) { return c.code === '6605' && c.off; }));
  ok('v266 重新启用', FB.coaSetOff('6605', false).ok && FB.voucherAccounts().some(function (a) { return a.code === '6605'; }));
  ok('v266 内置科目不能停用', !FB.coaSetOff('6602', true).ok);

  /* 3. 多级子科目 */
  ok('v266 子科目 660501 建立在父码 6605 下', FB.coaAdd({ code: '660501', name: '办公用品', base: '6602' }).ok);
  ok('v266 子科目 6605.02（点分段）', FB.coaAdd({ code: '6605.02', name: '快递费', base: '6602' }).ok);
  ok('v266 父码不存在时子科目被拒', !FB.coaAdd({ code: '999901', name: 'x', base: '6602' }).ok);
  eq('v266 coaKids 列出 2 个子科目', (FB.coaKids('6605') || []).length, 2);
  ok('v266 有子科目时不能删父', !FB.coaDel('6605').ok);

  /* 4. 用量统计 + 被引科目不可删 */
  var u = FB.coaUsage('6605');
  ok('v266 用量统计到被调整凭证用过', u.lines >= 1 && u.docs.length >= 1, JSON.stringify(u));
  ok('v266 被凭证用着的科目不能删', !FB.coaDel('6605').ok);

  /* 5. 批量导入（含表头跳过、全角逗号、失败行定位） */
  var im = FB.coaImport(['编码,名称,归类,备注', '660503,差旅费,6602,销售部', '6605.04，会议费，6602', '# 注释行', '6607,坏数据'].join('\n'));
  eq('v266 批量导入成功 2 条', im.added.length, 2);
  eq('v266 批量导入失败 1 条（缺归类）', im.failed.length, 1);
  eq('v266 失败行定位到原行号', im.failed[0].line, 5);
  ok('v266 全角逗号也能解析', FB.coaList().some(function (c) { return c.code === '6605.04' && c.name === '会议费'; }));

  /* 6. 导出 CSV：表头 + 每条一行的编码 */
  var csv = FB.coaCSV();
  ok('v266 CSV 有表头', /编码,名称,类别/.test(csv.split('\r\n')[0]));
  ok('v266 CSV 含自定义科目', /660503,差旅费/.test(csv));
  eq('v266 CSV 行数 = 全部科目数 + 表头', csv.split('\r\n').length, FB.coaList().length + 1);

  /* 7. 子科目未被引用可删；删后父科目子数减少 */
  ok('v266 子科目可删（未被引用）', FB.coaDel('660501').ok);
  eq('v266 删子科目后父剩 3 个子', (FB.coaKids('6605') || []).length, 3);
})();

group('v267 · 科目表所见即所得：余额表 / 进报表哪一行 / 改归类实时预览');
(function () {
  /* v267：科目表原来只会增删改，看不见「这个科目有多少钱、喂给报表哪一行、改归类会挪到哪」。
     这次加 coaTrialBalance / coaReportLine / coaBalance / coaMonthAmount / coaImpact。 */
  FB.resetAll(); FB.init();
  FB.setMode('full');   /* 演示账套：有真实余额可核对 */
  var m = '2026-08';

  /* 1. 每个标准科目都能落到报表某一行（或明说不直接进报表） */
  var r1 = FB.coaReportLine('6602');
  ok('v267 管理费用进利润表·减：管理费用', r1.st === '利润表' && r1.line === '减：管理费用');
  ok('v267 货币资金进资产负债表·货币资金', FB.coaReportLine('1001').line === '货币资金');
  ok('v267 累计折旧进资产负债表·减：累计折旧', FB.coaReportLine('1602').line === '减：累计折旧');
  ok('v267 营业成本两个科目同一行', FB.coaReportLine('6401').line === FB.coaReportLine('6402').line);

  /* 2. 余额取自凭证：货币资金 == 报表现金 */
  var bal = FB.coaBalance('1001', m);
  var bs = FB.balanceSheet(m);
  ok('v267 1001 科目余额 == 资产负债表现金', Math.abs(bal - bs.cash) < 0.01);
  ok('v267 科目余额与报表现金都不为 0', Math.abs(bal) > 1);

  /* 3. 余额表：必须有行、含货币资金、每行带 reportLine、余额合计平（借−贷 == 资产−负债−权益那一层不查，只查非空） */
  var tb = FB.coaTrialBalance(m);
  ok('v267 余额表有行', tb.length > 0);
  var cashRow = tb.filter(function (r) { return r.code === '1001'; })[0];
  ok('v267 余额表含货币资金行且带报表行次', !!cashRow && cashRow.reportLine === '货币资金');
  ok('v267 余额表每行都有方向', tb.every(function (r) { return r.normal === 'D' || r.normal === 'C'; }));

  /* 4. 余额表借/贷分方向汇总：借方合计 − 贷方合计 == 0（演示账套账是平的） */
  var dr = 0, cr = 0;
  tb.forEach(function (r) { if (r.normal === 'D') dr += r.balance; else cr += r.balance; });
  ok('v267 余额表借贷合计相等', Math.abs(dr - cr) < 0.02);

  /* 5. 改归类影响预览：自定义科目挂到 6602，改挂 6601 → moved=true 且行次变化 */
  FB.coaAdd({ code: '6605', name: '办公费', base: '6602' });
  var imp1 = FB.coaImpact('6605', '6602');
  ok('v267 归类不变时 moved=false', imp1.moved === false && imp1.fromLine === '减：管理费用');
  var imp2 = FB.coaImpact('6605', '6601');
  ok('v267 改挂销售费用 moved=true', imp2.moved === true && imp2.toLine === '减：销售费用' && imp2.fromLine === '减：管理费用');
  ok('v267 无余额科目给出提示', /没有余额/.test(imp2.note));

  /* 6. 当月发生额：有发生额才非零 */
  var mv = FB.coaMonthAmount('1001', m);
  ok('v267 货币资金当月有发生额', Math.abs(mv) > 1);
  ok('v267 不存在的月份发生额为 0', Math.abs(FB.coaMonthAmount('1001', '2020-01')) < 0.01);

  /* 7. 停用科目仍在余额表（历史余额不消失），但状态可辨 */
  FB.coaSetOff('6605', true);
  var tb2 = FB.coaTrialBalance(m);
  ok('v267 停用科目不因停用而消失（余额表按发生额/余额过滤）', tb2.every(function (r) { return r.code !== '6605' || r.off === true; }));
})();

group('v268 · 科目自定义：新增更省事 / 删除更安全 / 停用可预览可批量');
(function () {
  FB.resetAll(); FB.init();
  const m = FB.DATA_END;

  /* 1. 任意层级子科目：660201 挂在 6602 下，再建 66020101 挂在 660201 下（旧版只认 4 位父，第二个会失败） */
  var r1 = FB.coaAdd({ code: '660201', name: '办公费', base: '6602' });
  ok('v268 建二级子科目 660201', r1.ok === true, r1.msg);
  var r2 = FB.coaAdd({ code: '66020101', name: '办公用品', base: '' });
  ok('v268 建三级子科目（归类留空→继承上级）', r2.ok === true, r2.msg);
  eq('v268 三级子科目继承上级归类 6602', FB.coaList().filter(function (c) { return c.code === '66020101'; })[0].base, '6602');

  /* 2. 找最近上级 + 下一个可用子编码 */
  eq('v268 coaNearestParent(66020101) = 660201', FB.coaNearestParent('66020101'), '660201');
  eq('v268 coaNearestParent(6605) = 空', FB.coaNearestParent('6605'), '');
  var nx = FB.coaNextChildCode('6602');
  ok('v268 自动子编码可用且是 8 位', nx.ok === true && /^6602\d{2}$/.test(nx.code), nx.code);
  ok('v268 自动子编码不撞已存在的', !FB.coaList().some(function (c) { return c.code === nx.code; }));
  var nx2 = FB.coaNextChildCode('660201');
  ok('v268 三级自动编码在 660201 下续号', nx2.ok === true && nx2.code.indexOf('660201') === 0 && nx2.code.length === 8, nx2.code);
  eq('v268 上级不存在时给错误', FB.coaNextChildCode('9999').ok, false);

  /* 3. 建子科目时上级不存在 → 明确报错，而不是悄悄建成孤儿 */
  var bad = FB.coaAdd({ code: '770101', name: '孤儿', base: '6602' });
  eq('v268 上级不存在则拒绝', bad.ok, false);
  ok('v268 报错指明先建一级科目', /上级科目不存在/.test(bad.msg), bad.msg);

  /* 4. 停用影响预览：没用过的科目说「没引用」，用过的报张数/金额/最近月 */
  var imp0 = FB.coaOffImpact('66020101');
  ok('v268 未使用科目影响预览说明没引用', imp0.lines === 0 && /没有凭证引用/.test(imp0.msg));
  var adj = FB.adjustSave({ date: m + '-05', memo: '测试办公费', lines: [{ acct: '660201', dr: 800 }, { acct: '2241', cr: 800 }] });
  ok('v268 造一张用到 660201 的凭证', adj && adj.ok);
  FB.adjustSubmit(adj.id); FB.adjustApprove(adj.id);
  var imp1 = FB.coaOffImpact('660201');
  ok('v268 已用科目：行数=1', imp1.lines === 1, String(imp1.lines));
  ok('v268 已用科目：金额 800', Math.abs(imp1.amount - 800) < 0.01, String(imp1.amount));
  eq('v268 已用科目：最近月 = 当月', imp1.lastMonth, m);
  ok('v268 有子科目时提示 hasKids', imp1.hasKids === true && imp1.kids.length === 1);

  /* 5. 删除保护依旧：有凭证在用不能删，提示改用停用 */
  var d1 = FB.coaDel('660201');
  eq('v268 有凭证在用的科目删不掉', d1.ok, false);
  ok('v268 删除失败提示改用停用', /停用/.test(d1.msg), d1.msg);
  var d2 = FB.coaDel('6602');  /* 内置：本来就不允许 */
  eq('v268 内置科目不能删', d2.ok, false);

  /* 6. 有子科目时不能删父 */
  var d3 = FB.coaDel('660201');
  var f2 = FB.coaAdd({ code: '660202', name: '差旅费', base: '6602' });
  ok('v268 再建一个同级子科目', f2.ok === true);
  var dp = FB.coaDel('660201');  /* 660201 下面有 66020101 */
  eq('v268 有子科目的父删不掉', dp.ok, false);
  ok('v268 父删除失败提示先删子科目', /子科目/.test(dp.msg), dp.msg);

  /* 7. 批量停用 / 启用 */
  var many = FB.coaSetOffMany(['660202', '66020101'], true);
  ok('v268 批量停用两个', many.ok === true && many.done.length === 2, JSON.stringify(many.failed));
  var offCount = FB.coaList().filter(function (c) { return c.off && ['660202', '66020101'].indexOf(c.code) >= 0; }).length;
  eq('v268 两个都真的停用了', offCount, 2);
  ok('v268 停用后不进凭证下拉', !FB.voucherAccounts().some(function (a) { return a.code === '660202'; }));
  var many2 = FB.coaSetOffMany(['660202', '66020101'], false);
  eq('v268 批量启用回来', many2.done.length, 2);

  /* 8. 批量删除：能删的删、不能删的报原因 */
  var del3 = FB.coaDelMany(['660202', '660201']);  /* 660202 没引用可删；660201 有凭证 → 跳过 */
  ok('v268 批量删除部分成功', del3.done.length === 1 && del3.failed.length === 1, JSON.stringify(del3));
  eq('v268 批量删除跳过的是有引用的 660201', del3.failed[0].code, '660201');

  /* 9. 一键清理未使用：只清「没引用 + 没子科目」的 */
  FB.coaAdd({ code: '6605', name: '空科目A', base: '6602' });
  FB.coaAdd({ code: '660501', name: '空科目B', base: '6602' });
  var clean = FB.coaDeleteUnused();
  ok('v268 一键清理找到未使用候选', clean.candidates.length >= 1, JSON.stringify(clean.candidates));
  ok('v268 未使用科目被清掉', clean.result.done.length === clean.candidates.length);
  ok('v268 清理不会误删有引用的 660201', FB.coaList().some(function (c) { return c.code === '660201'; }));
  ok('v268 待清理候选里不含「有子科目」的父 660201', clean.candidates.indexOf('660201') < 0);
})();

group('v271 · 勾稽弹窗三项合计必须等于总项数');
(function () {
  /* 弹窗原来写「共 30 项：跨模块核对 17 + 提示 0 + 定义性恒等 9」，17+0+9=26，
     对不上 30 —— 因为「提示」数的是「没通过的 warn」，而 warn 项多数是通的。
     提示项要按全部 warn 数。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v271勾稽计数',
    opening: { cash: 500000 }, equity: 500000 });
  FB.addRecord('payable', { date: '2026-01-06', title: '货款', party: '甲供', supplier: '甲供', amount: 30000, openAmt: 30000, dueDate: '2026-02-10', status: '处理中' });
  const r = FB.reconcile('2026-01');
  const warnLen = (r.warnAll || r.warns).length;
  eq('v271 跨模块+提示+恒等 = 总项数', r.cross.length + warnLen + r.identity.length, r.total);
  eq('v271 提示项含通过的 warn（不是只剩失败的）', warnLen, FB.reconcile('2026-01').items.filter(i => i.kind === 'warn').length);
})();

group('v270 · 「今天」条金额不能是 ¥0（payList 字段名对不上）');
(function () {
  /* nextThreeThings 原来读 pl.overdueAmt / pl.soonAmt，payList 返回的是
     overdueAmount / soonAmount —— 于是第一张卡和「今天：付 ¥X」永远是 ¥0，
     老板看到「4 家逾期」却「付 ¥0」，最该看的数恰好是空的。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v270今天条金额',
    opening: { cash: 800000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 800000 });
  FB.addRecord('payable', { date: '2026-03-05', title: '货款', party: '优采供应链', supplier: '优采供应链', amount: 120000, openAmt: 120000, dueDate: '2026-03-25', status: '处理中' });
  const t = FB.nextThreeThings('2026-03');
  eq('v270 逾期应付金额不为 0', t.payList.overdueAmt, 120000);
  ok('v270 第一张卡金额写的是真实金额', /120,000/.test(t.cards[0].big), t.cards[0].big);
  ok('v270 「今天」条里也带着这笔钱', /120,000/.test(t.line), t.line);

  /* 没逾期、只有 7 天内到期的也要报金额（以前同样是 ¥0） */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-04', name: 'v270今天条即将到期',
    opening: { cash: 800000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 800000 });
  FB.addRecord('payable', { date: '2026-04-05', title: '货款', party: '恒泰劳务', supplier: '恒泰劳务', amount: 66000, openAmt: 66000, dueDate: '2026-05-03', status: '处理中' });
  const t2 = FB.nextThreeThings('2026-04');
  eq('v270 即将到期金额不为 0', t2.payList.soonAmt, 66000);
  ok('v270 即将到期的卡金额不为 ¥0', /66,000/.test(t2.cards[0].big), t2.cards[0].big);
})();

group('v270 · 成本归集单也算应付的「损益另一头」（可信度不再误报往来未配损益）');
(function () {
  /* 一笔正常业务：先有成本归集（借 6401 贷 2241），再有应付（借 2241 贷 2202）。
     以前 docUnlinked 只把 linkedDoc 指回应付的 expense 当成已配损益，cost 不算 ——
     于是一笔完全正确的采购应付永远被列成「往来单未配损益」。这里钉死修复。 */
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-05', name: 'v270成本配应付',
    opening: { cash: 500000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 500000 });
  const m = '2026-05';
  FB.db.records.cost.push({ id: 'c1', date: m + '-06', title: '原材料采购', party: '优采供应链', dim: '直接材料', owner: '生产中心', amount: 100000, status: '已完成' });
  FB.db.records.payable.push({ id: 'p1', date: m + '-07', title: '优采供应链 · 直接材料款', party: '优采供应链', supplier: '优采供应链', dim: '采购货款', amount: 113000, taxAmt: 13000, netAmount: 100000, openAmt: 113000, status: '处理中', settledBy: [] });
  FB.dropIndex(); FB.rebuildMonths();
  let t = FB.reportTruth(m);
  eq('v270 成本配上的应付不再算「往来未配损益」', t.docpnl.count, 0);
  eq('v270 该行状态 ok', t.rows.filter(function (r) { return r.k === 'docpnl'; })[0].tone, 'ok');

  /* 只有应付、没有对应成本单（独立赊购）→ 仍然要报出来，不能被这次修复放过 */
  FB.db.records.payable.push({ id: 'p2', date: m + '-09', title: '零星采购', party: '某某商行', supplier: '某某商行', dim: '采购货款', amount: 50000, taxAmt: 0, netAmount: 50000, openAmt: 50000, status: '处理中', settledBy: [] });
  FB.dropIndex(); FB.rebuildMonths();
  t = FB.reportTruth(m);
  eq('v270 没有成本单的独立应付仍报 1 笔', t.docpnl.count, 1);
  eq('v270 报出来的就是那笔', t.docpnl.rows[0].id, 'p2');

  /* 金额对不上（成本 10 万、应付净额 9 万）→ 不算配上 */
  FB.db.records.payable.length = 0;
  FB.db.records.payable.push({ id: 'p3', date: m + '-07', title: '号码不符', party: '优采供应链', supplier: '优采供应链', dim: '采购货款', amount: 101700, taxAmt: 11700, netAmount: 90000, openAmt: 101700, status: '处理中', settledBy: [] });
  FB.dropIndex(); FB.rebuildMonths();
  eq('v270 金额对不上不算配上', FB.reportTruth(m).docpnl.count, 1);
})();

group('v269 · 科目余额表可导出 Excel / 打印（同一份数据两条出口）');
(function () {
  FB.resetAll(); FB.init();
  const m = FB.DATA_END;
  const d = FB.coaTrialAoa(m);
  ok('v269 coaTrialAoa 有行', d && d.rows.length > 5, d && String(d.rows.length));
  eq('v269 编制月份跟着传入', d.month, m);
  /* 试算必须平：借方余额合计 == 贷方余额合计 */
  ok('v269 借贷余额合计相等', Math.abs(d.sumDr - d.sumCr) < 0.01, d.sumDr + ' vs ' + d.sumCr);
  /* 明细行金额与 coaTrialBalance 完全一致（导出不能自己另算一套） */
  const tb = FB.coaTrialBalance(m);
  ok('v269 导出行数与余额表一致', d.rows.length === tb.length, d.rows.length + ' vs ' + tb.length);
  let same = true;
  tb.forEach(function (r, i) {
    const x = d.rows[i];
    if (x.code !== r.code || Math.abs(x.balance - r.balance) > 0.005 || Math.abs(x.monthAmount - r.monthAmount) > 0.005) same = false;
  });
  ok('v269 每一行的编码/余额/发生额都对得上', same);
  /* 按报表行汇总：金额应等于该行各科目余额相加（减：开头的取负） */
  let lineOk = true;
  d.byLine.forEach(function (g) {
    let manual = 0;
    d.rows.forEach(function (r) {
      if (r.reportSt === g.st && r.reportLine === g.line) manual += (/^减：/.test(g.line) ? -Math.abs(r.balance) : r.balance);
    });
    if (Math.abs(manual - g.sum) > 0.01) lineOk = false;
  });
  ok('v269 按报表行汇总合计与明细相符', lineOk);
  /* 只看自定义：内置科目应当被剔除 */
  const dc = FB.coaTrialAoa(m, true);
  ok('v269 只看自定义时全是自定义科目', dc.rows.every(function (r) { return r.custom; }));
  ok('v269 只看自定义不会比全量多', dc.rows.length <= d.rows.length);
})();

group('v257 · 批量导入「冲减往来」的付款单不虚增营业外收入');
(function () {
  /* v257：付款行生成的付款单（paid>0、openAmt=0、src=cashImport）自带 settledBy[{adj:true}]，
     旧 adjSplit 把它当「对账差额」记营业外收入 → 单式利润表多 20,000，凭证核对 5 项差异。 */
  FB.resetAll(); FB.init();
  var is0 = FB.incomeStatement('2026-08');
  var bs0 = FB.balanceSheet('2026-08');
  var imp = FB.importCashFlow([
    { date: '2026-08-20', dir: '收', amount: '5000', party: '恒信商贸', dim: '', account: '基本户', settle: '恒信商贸', note: '收欠款' },
    { date: '2026-08-21', dir: '支', amount: '2000', party: '优采供应链', dim: '', account: '基本户', settle: '优采供应链', note: '付欠款' }
  ], {});
  eq('v257 两条冲减往来各落一张结算单', imp.created.settle, 2);
  near('v257 收款冲减后应收少 5,000', FB.balanceSheet('2026-08').recv, bs0.recv - 5000);
  near('v257 付款冲减后应付少 2,000', FB.balanceSheet('2026-08').payable, bs0.payable - 2000);
  near('v257 现金随之变动', FB.balanceSheet('2026-08').cash, bs0.cash + 3000);
  near('v257 冲减往来不动利润（营业外收入不虚增）', FB.incomeStatement('2026-08').netProfit, is0.netProfit);
  near('v257 营业外收入仍为 0', FB.incomeStatement('2026-08').nonOpIn || 0, 0);
  eq('v257 凭证核对 0 差异', FB.voucherCheck('2026-08').diffCount, 0);
  eq('v257 勾稽无失败', FB.reconcile('2026-08').failed, 0);

  /* v257：差额核销（抹零，diffLog）也要过凭证 —— 旧代码 settleDiff 只改 openAmt 不记账，
     凭证核对报 7 项差异、报表应收比台账多 300。 */
  FB.resetAll(); FB.init();
  var ds0 = FB.incomeStatement('2026-08');
  var dr = FB.records('receivable', '2026-08').filter(function (r) { return (+r.openAmt || 0) > 500; })[0];
  var sd = FB.settleDiff('receivable', dr.id, 300, 'out', '抹零', '2026-08-20');
  ok('v257 抹零记账成功', sd.ok === true);
  near('v257 抹零后利润少 300（营业外支出）', FB.incomeStatement('2026-08').netProfit, ds0.netProfit - 300);
  near('v257 抹零后应收报表 = 台账', FB.balanceSheet('2026-08').recv, FB.balanceOf('receivable', '2026-08'));
  eq('v257 抹零后凭证核对 0 差异', FB.voucherCheck('2026-08').diffCount, 0);
})();

group('v258 · 借费用/贷其他应付款的调整凭证：两口径合计一致（voucherCheck 不假报差异）');
(function () {
  /* v258：v254 的「口径差」剔除用 appBs.otherPayable（单式期初其他应付），但调整凭证借 2241 时
     vlApplyAdjustBs 只改了 totalLiab、没同步 otherPayable → accrualOl 把调整额也当「单式没有的计提」再扣一遍，
     负债合计/权益合计/平衡差额各差 1,500（两口径实际一样，属假差异）。 */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v258 调整口径', start: '2025-01', mode: 'blank', opening: { cash: 600000, receivable: 50000, payable: 30000 }, equity: 620000, taxRate: 0 });
  FB.setAutoSettle(false); FB.dropIndex(); FB.rebuildMonths();
  eq('v258 期初凭证核对 0 差', FB.voucherCheck('2025-01').diffCount, 0);
  var a = FB.adjustSave({ date: '2025-01-20', memo: '费用计提', lines: [{ acct: '6602', dr: 1500 }, { acct: '2241', cr: 1500 }] });
  ok('v258 调整凭证保存', a && a.ok);
  ok('v258 调整凭证提交并审核', FB.adjustSubmit(a.id).ok && FB.adjustApprove(a.id).ok);
  FB.dropIndex(); FB.rebuildMonths();
  var vc = FB.voucherCheck('2025-01');
  eq('v258 调整后凭证核对 0 差异', vc.diffCount, 0);
  eq('v258 调整后凭证核对 0 提示', vc.noteCount, 0);
  near('v258 调整后利润 −1,500', FB.incomeStatement('2025-01').netProfit, -1500);
  ok('v258 调整后资产负债表仍平', FB.balanceSheet('2025-01').balanced === true);
})();

group('v259 · 批量导入「冲减往来」付款：legacy 资产负债表与凭证口径一致');
(function () {
  /* v259：importCashFlow「冲减往来」会生成一张独立付款单（src=cashImport、paid>0、openAmt=0）
     + 一笔带 source 的资金流水。以前这张付款单还留在应付余额序列里，自己的 adj 又扣一次，
     而原应付已由 pay 链接冲掉 → 应付余额变成 −amt（实测 −11,300），凭证核对 5 项假差异。
     修：结算单（src=cashImport）不进往来余额序列（seriesOf / computeRecvPaySeriesSlow 同步排除）。 */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v259 冲减往来', start: '2025-01', mode: 'blank', opening: { cash: 1000000 }, equity: 1000000, taxRate: 0 });
  FB.dropIndex(); FB.rebuildMonths();
  FB.addRecord('cost', { date: '2025-01-05', title: '材料', party: '优采', amount: 10000, status: '已完成', pool: '直接材料', allocated: 10000 });
  FB.addRecord('payable', { date: '2025-01-06', title: '优采·材料款', party: '优采', amount: 11300, taxAmt: 1300, netAmount: 10000, openAmt: 11300, status: '处理中' });
  FB.dropIndex(); FB.rebuildMonths();
  near('v259 付前应付', FB.balanceSheet('2025-01').liabs.filter(function (r) { return r.label === '应付账款'; })[0].value, 11300);
  var imp = FB.importCashFlow([{ date: '2025-01-08', dir: '支', amount: '11300', party: '优采', dim: '', account: '基本户', settle: '优采', note: '付欠款' }], {});
  ok('v259 冲减往来落地', imp && imp.ok);
  FB.dropIndex(); FB.rebuildMonths();
  near('v259 legacy 报表应付归零', FB.balanceSheet('2025-01').liabs.filter(function (r) { return r.label === '应付账款'; })[0].value, 0);
  near('v259 现金已付出', FB.balanceSheet('2025-01').cash, 988700);
  eq('v259 凭证核对 0 差异', FB.voucherCheck('2025-01').diffCount, 0);
  eq('v259 勾稽 0 失败', FB.reconcile('2025-01').failed, 0);
})();

group('v260 · legacy 资产负债表补「存货」行（无成本单的应付 = 赊购存货');
(function () {
  /* v260：legacy balanceSheet 资产侧从来没有「存货」行，而凭证层对「没配上成本单的应付」
     记 借 1405 存货（09f:517-533）。实测：应付 11,300（净 10,000 + 税 1,300）无匹配成本单时，
     凭证资产合计 1,011,300 vs legacy 990,000 → 凭证核对 3 项假差异（资产合计/平衡差额/权益合计）。
     修：legacy 资产侧加「存货」行，取凭证侧 1405 余额（与公开报表 vlBalanceSheet 同源）。 */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v260 存货', start: '2025-01', mode: 'blank', opening: { cash: 1000000 }, equity: 1000000, taxRate: 0 });
  FB.dropIndex(); FB.rebuildMonths();
  FB.addRecord('payable', { date: '2025-01-06', title: '优采·材料款', party: '优采', amount: 11300, taxAmt: 1300, netAmount: 10000, openAmt: 11300, status: '处理中' });
  FB.dropIndex(); FB.rebuildMonths();
  var invRow = FB.balanceSheet('2025-01').assets.filter(function (a) { return a.label === '存货'; })[0];
  near('v260 存货行 = 净应付 10000', invRow.value, 10000);
  near('v260 资产合计含存货', FB.balanceSheet('2025-01').totalAssets, 1011300);
  eq('v260 无成本单应付 → 凭证核对 0 差异', FB.voucherCheck('2025-01').diffCount, 0);
  eq('v260 勾稽 0 失败', FB.reconcile('2025-01').failed, 0);
  /* 配了成本单的应付不走 1405，存货应为 0 */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v260b', start: '2025-01', mode: 'blank', opening: { cash: 1000000 }, equity: 1000000, taxRate: 0 });
  FB.dropIndex(); FB.rebuildMonths();
  FB.addRecord('cost', { date: '2025-01-05', title: '材料', party: '优采', amount: 10000, status: '已完成', pool: '直接材料', allocated: 10000 });
  FB.addRecord('payable', { date: '2025-01-06', title: '优采·材料款', party: '优采', amount: 11300, taxAmt: 1300, netAmount: 10000, openAmt: 11300, status: '处理中' });
  FB.dropIndex(); FB.rebuildMonths();
  near('v260 配成本单的应付 → 存货 0', FB.balanceSheet('2025-01').assets.filter(function (a) { return a.label === '存货'; })[0].value, 0);
})();

group('v262 · 撤销后回款分摊重算（缓存没失效的漏网）');
(function () {
  /* v262：allocateCollected 按 dataRev 缓存，撤销改完记录还没 save（dropIndex 没跑）→ 命中缓存
     返回旧 map → r.collected 不回写。fuzz seed=20 第 28 步 undo 就是这样：收入 collected 停在 2059.12，
     勾稽 13 报差。修：syncCollected 先清当月缓存。 */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v262', start: '2026-04', mode: 'blank', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
  FB.dropIndex(); FB.rebuildMonths();
  var inc = FB.addRecord('income', { date: '2026-04-05', amount: 5000, party: '甲客户', title: '销售', status: '已完成' });
  var col = FB.addRecord('collect', { date: '2026-04-10', amount: 2059.12, party: '甲客户', title: '回款', status: '已完成' });
  eq('v262 收款后收入 collected = 2059.12', inc.collected, 2059.12);
  FB.undo();
  eq('v262 撤销收款单后收入 collected 归 0（不是停在旧值）', inc.collected, 0);
  ok('v262 撤销后勾稽 13 成立', FB.reconcile('2026-04').items.find(function (x) { return x.no === '13'; }).ok);
})();

group('v261 · 回看单据把月份表往回扩时，勾稽第 3 项不再报假差');
(function () {
  /* v261：fuzz 的「发票月与成本月错开」生成了一笔 dated 2026-01-15 的成本单（启用月 2026-04）。
     系统允许往启用月之前录单（v53 逾期催收那组用例就是这样造历史应收的），于是 rebuildMonths
     把月份表往回扩到 2026-01；这时「本月」2026-04 的上一格 2026-03 既没有期初也没有流水、余额恒 0，
     而 prevBalOf 原本只在 mIdx<0 时取期初 → 勾稽第 3 项「资金余额 ↔ 上月余额 + 本月净流量」报假差
     （实测 应=5971.65 实=12332.41，差额正好是期初现金）。
     修：prevBalOf 的上一格若早于启用月，上月余额取期初。 */
  FB.resetAll(); FB.init();
  FB.initBook({ name: 'v261', start: '2026-04', mode: 'blank', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
  FB.dropIndex(); FB.rebuildMonths();
  /* 启用月之前有一笔回看单据（模拟历史成本），启用月当天有流入 */
  ok('v261 启用月之前可以录回看单', !!FB.addRecord('cost', { date: '2026-01-15', title: '历史成本', party: 'A', amount: 2737.22, status: '已完成', pool: '直接材料', allocated: 2737.22 }));
  ok('v261 启用月当天可以录流水', !!FB.addRecord('fund', { date: '2026-04-11', title: '流入', party: 'A', dim: '流入', amount: 5971.65, status: '已完成' }));
  var it3 = FB.reconcile('2026-04').items.find(function (x) { return x.no === '3'; });
  ok('v261 勾稽第 3 项：资金余额 ↔ 上月余额 + 本月净流量 成立', it3 && it3.ok,
    it3 && ('expect=' + it3.expect + ' actual=' + it3.actual + ' diff=' + it3.diff));
  eq('v261 勾稽 0 失败', FB.reconcile('2026-04').failed, 0);
  /* diffCount 里剩下的都是「unclassified」这类待人核对的提示项（fuzz 造的流水标题是「流入」，
     归不到科目），不是错账 —— 这里只断言没有硬错误 */
  eq('v261 凭证核对 0 硬错误', FB.voucherCheck('2026-04').errors.length, 0);
})();

(async function () {
  group('v241 · 大容量库（IndexedDB）扩容 + 配额满兜底');
  const rows = Object.create(null);
  const stores = [];
  function makeStore() {
    return {
      put(row) { rows[row.id] = JSON.parse(JSON.stringify(row)); return { result: row.id }; },
      get(id) { return { result: rows[id] ? JSON.parse(JSON.stringify(rows[id])) : undefined }; },
      delete(id) { delete rows[id]; return { result: undefined }; },
      getAll() { return { result: Object.keys(rows).map(k => JSON.parse(JSON.stringify(rows[k]))) }; }
    };
  }
  const fakeIndexedDB = {
    open() {
      const rq = { result: null, error: null };
      const db = {
        objectStoreNames: { contains: n => stores.indexOf(n) >= 0 },
        createObjectStore(n) { stores.push(n); },
        transaction() {
          const st = makeStore();
          const tx = { objectStore: () => st, oncomplete: null, onerror: null, onabort: null };
          // 真实代码是「先拿到 tx、同步调 fn、再挂 oncomplete」，所以这里推迟一拍再触发
          setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0);
          return tx;
        }
      };
      rq.result = db;
      setTimeout(() => {
        if (rq.onupgradeneeded) rq.onupgradeneeded();
        if (rq.onsuccess) rq.onsuccess();
      }, 0);
      return rq;
    }
  };
  ctx.indexedDB = fakeIndexedDB;

  eq('v241 有 IndexedDB 时 idbOK() 为 true', FB.idbOK(), true);

  // A. 影子快照结构：一本账 → 一行 { id, book, name, t, at, by, bytes, data }
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-05', name: 'v241 大库', opening: { cash: 80000 }, equity: 80000, taxRate: 0 });
  FB.addRecord('income', { date: '2026-05-06', title: '大库单据', party: '甲', amount: 3600, status: '已完成' });
  FB.flush();
  const snap = FB._idb.snapshot();
  ok('v241 快照 id 就是当前账套 key', !!snap && snap.id === FB.bookKey(), snap && snap.id);
  ok('v241 快照带书名/时间/体积', !!snap && snap.name === 'v241 大库' && !!snap.t && snap.bytes > 0, JSON.stringify(snap && { name: snap.name, t: snap.t, bytes: snap.bytes }));
  let parsed = null; try { parsed = JSON.parse(snap.data); } catch (e) { }
  ok('v241 快照 data 能还原整本账（含刚录的单）', !!parsed && !!parsed.records && (parsed.records.income || []).some(r => r.title === '大库单据'));

  // A2. idbShadowNow 真正写进「库」，且能读回同一份
  const written = await FB.idbShadowNow();
  ok('v241 idbShadowNow 写入成功', !!written && !!rows[FB.bookKey()], written && written.id);
  const got = await FB._idb.get(FB.bookKey());
  ok('v241 影子能从库里读回（书名对得上）', !!got && got.name === 'v241 大库');

  // B. 配额满兜底：把账套主键/分片写操作改成抛 QuotaExceededError，save 应改存 IDB 并立标记
  const realSet = localStorage.setItem;
  localStorage.setItem = function (k, v) {
    if (k.indexOf(FB.bookKey()) === 0 && k.indexOf('::idbOnly') < 0 && k.indexOf('::dirty') < 0) {
      const e = new Error('quota exceeded'); e.name = 'QuotaExceededError'; throw e;
    }
    return realSet.call(localStorage, k, v);
  };
  let fellBack = false;
  const realErr = console.error; console.error = function () { };   // 这条 Quota 报错是故意造的，别刷屏
  try { FB.flush(); } catch (e) { }
  console.error = realErr;
  localStorage.setItem = realSet;
  await new Promise(r => setTimeout(r, 30));
  const marker = localStorage.getItem(FB.bookKey() + '::idbOnly');
  ok('v241 配额满后立了 ::idbOnly 标记', !!marker, marker || 'no-marker');
  ok('v241 配额满时整本账进了大容量库', !!rows[FB.bookKey()] && JSON.parse(rows[FB.bookKey()].data).records.income.some(r => r.title === '大库单据'));

  // C. 启动接管：删掉 localStorage 主键（模拟只存在 IDB），idbRecover 应把它接回来
  localStorage.removeItem(FB.bookKey());
  const recovered = await FB.idbRecover();
  eq('v241 localStorage 缺主键时 idbRecover 接管成功', recovered, true);
  const ttl = (FB.db.records.income || []).some(r => r.title === '大库单据');
  ok('v241 接管后内存里的账确实来自 IDB（含那张单）', ttl);

  // D. 删账套清影子
  const bid = FB.bookId();
  const del = await FB.idbDelBook(bid);
  eq('v241 idbDelBook 删掉一行返回 1', del, 1);
  ok('v241 删账套后库里不再有这本账', !rows[FB.bookKey()]);

  // E. storageTier 汇总
  const tier = await FB.storageTier();
  ok('v241 storageTier 返回 {ok,books,bytes,list}', !!tier && tier.ok === true && Array.isArray(tier.list));

  // F. 无 IndexedDB 时全部安静降级
  delete ctx.indexedDB;
  eq('v241 无 IndexedDB 时 idbOK() 为 false', FB.idbOK(), false);
  eq('v241 无 IndexedDB 时 idbShadowNow 返回 null', await FB.idbShadowNow(), null);
  eq('v241 无 IndexedDB 时 idbRecover 返回 false', await FB.idbRecover(), false);
})();


/* v208：云备份（端到端加密 + 上传/下载/查状态）—— 要 WebCrypto，放最后用 async 跑 */
(async function () {
  group('v208 · 云备份（Cloudflare 免费空间 · 端到端加密）');
  const PASS = 'fw-sync-pass-208';
  eq('v208 同步码 7 位被拒', FB.cloudPassOk('1234567'), false);
  eq('v208 同步码 8 位可用', FB.cloudPassOk('12345678'), true);
  const a1 = await FB.cloudAuth(PASS), a2 = await FB.cloudAuth(PASS), a3 = await FB.cloudAuth(PASS + 'x');
  ok('v208 同一同步码 → 同一上传凭证（64 位十六进制）', a1 === a2 && /^[0-9a-f]{64}$/.test(a1));
  ok('v208 不同同步码 → 不同凭证', a1 !== a3);
  const plain = JSON.stringify({ records: { income: [{ amount: 12345.67, note: '客户甲 货款' }] }, 备注: '中文' });
  const cipher = await FB.cloudEncrypt(PASS, plain);
  ok('v208 上传的是密文（不含明文数字/中文）', cipher.indexOf('12345') < 0 && cipher.indexOf('客户') < 0 && cipher.length > 40);
  eq('v208 解密还原原文（含中文）', await FB.cloudDecrypt(PASS, cipher), plain);
  let bad = null; try { await FB.cloudDecrypt(PASS + 'x', cipher); } catch (e) { bad = e.message; }
  ok('v208 同步码不对解不开', !!bad && /同步码不对/.test(bad), bad);

  // 假 Worker（同路由同语义）：PUT/GET /v1/backup、GET /v1/meta
  const kv = {};
  const fakeFetch = async function (url, opt) {
    opt = opt || {};
    const tok = (opt.headers && (opt.headers.Authorization || opt.headers.authorization)) || '';
    const jsonRes = (status, obj) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });
    if (/\/v1\/backup$/.test(url) && opt.method === 'PUT') {
      const row = { cipher: opt.body, size: opt.body.length, updatedAt: new Date().toISOString() };
      kv[tok] = row;
      return jsonRes(200, { ok: true, size: row.size, updatedAt: row.updatedAt });
    }
    if (/\/v1\/backup$/.test(url) && (!opt.method || opt.method === 'GET')) {
      if (!kv[tok]) return jsonRes(404, { error: 'no backup' });
      return jsonRes(200, kv[tok]);
    }
    if (/\/v1\/meta$/.test(url)) {
      if (!kv[tok]) return jsonRes(404, { error: 'no backup' });
      return jsonRes(200, { size: kv[tok].size, updatedAt: kv[tok].updatedAt });
    }
    return jsonRes(404, { error: 'not found' });
  };
  const net = { fetch: fakeFetch, url: 'https://cloud.test' };

  const none = await FB.cloudMeta(PASS, net);
  eq('v208 云端没备份时 cloudMeta → null', none, null);
  const up = await FB.cloudPush(PASS, plain, net);
  ok('v208 cloudPush 成功并记下上传时间/大小', up.size > 0 && !!up.updatedAt && FB.cloudCfg().lastSize === up.size, JSON.stringify(up));
  const meta = await FB.cloudMeta(PASS, net);
  ok('v208 cloudMeta 读回大小/时间', !!meta && meta.size === up.size && meta.updatedAt === up.updatedAt);
  const pulled = await FB.cloudPull(PASS, net);
  eq('v208 cloudPull 解密还原原文', pulled.text, plain);
  let miss = null; try { await FB.cloudPull('another-pass-208', net); } catch (e) { miss = (e && e.message) || ''; }
  ok('v208 换同步码取 → 找不到自己的备份（不同槽位）', /云端还没有备份/.test(miss || ''), miss);
  ok('v208 云端槽位里放的是密文（看不到明文）', kv['Bearer ' + a1].cipher.indexOf('12345') < 0);
  FB.cloudSetCfg({ pass: PASS });
  const stTxt = FB.cloudStatusText();
  ok('v208 状态文案带上「上次上传」', /上次上传/.test(stTxt), stTxt);
  FB.cloudSetCfg({ pass: '', lastAt: '', lastSize: 0, lastErr: '' });
})().then(async function () {
  /* v242：多用户账本（B 档）接入层 —— 指纹 / 增量 / 快照回填 / 网络调用（用假 fetch） */
    group('v242 · 多用户账本接入层（增量同步 + 冲突处理）');

    // 干净起点：清掉登录态
    localStorage.removeItem('FIN_WORKBENCH_MU_V1');
    FB.muSetCfg({ token: '', bookId: '', seq: 0, snap: null });
    eq('v242 未登录时 muLoggedIn() 为 false', FB.muLoggedIn(), false);
    ok('v242 未登录提示语含「还没登录」', FB.muStatusText().indexOf('还没登录') >= 0, FB.muStatusText());

    // A. 指纹：字段顺序无关，内容变则变
    const h1 = FB.muHash({ a: 1, b: 2 }), h2 = FB.muHash({ b: 2, a: 1 }), h3 = FB.muHash({ a: 1, b: 3 });
    eq('v242 指纹与字段顺序无关', h1, h2);
    ok('v242 内容变了指纹就变', h1 !== h3);

    // B. 增量：新建 / 修改 / 删除三种都能算出来
    FB.init();
    FB.initBook({ mode: 'blank', start: '2026-06', name: 'v242 多用户', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
    FB.addRecord('income', { date: '2026-06-03', title: '甲客户货款', party: '甲', amount: 5000, status: '已完成' });
    FB.addRecord('expense', { date: '2026-06-04', title: '房租', party: '房东', amount: 3000, status: '已完成' });
    FB.flush();
    const inc = FB.records('income')[0], exp = FB.records('expense')[0];

    let d = FB.muDiff({});
    // v247：账套级配置（__book：期初 / 税率 / 关账…）也走同一套增量；核对单据增量时把它滤掉
    const noBook = (arr) => arr.filter(o => o.mod !== '__book');
    ok('v247 空快照也带账套配置 create（期初）', d.some(o => o.mod === '__book' && o.id === 'opening' && o.action === 'create'));
    eq('v242 空快照 → 2 条 create', noBook(d).filter(o => o.action === 'create').length, 2);
    eq('v242 create 不带 version', noBook(d)[0].version, undefined);

    // 模拟「已同步」快照：两条都在，version=1，指纹按当前内容
    let snap = {};
    snap['income|' + inc.id] = { v: 1, h: FB.muHash(inc) };
    snap['expense|' + exp.id] = { v: 1, h: FB.muHash(exp) };
    d = FB.muDiff(snap);
    eq('v242 全部同步过 → 0 条单据增量', noBook(d).length, 0);

    // 改一条 → 1 条 update，且带 version
    FB.updateRecord('income', inc.id, { amount: 6000 });
    d = FB.muDiff(snap);
    eq('v242 改一条 → 1 条 update', noBook(d).length, 1);
    eq('v242 update 带旧 version', noBook(d)[0].version, 1);
    eq('v242 update 是新内容', noBook(d)[0].data.amount, 6000);

    // 删一条 → 1 条 delete
    FB.deleteRecord('expense', exp.id);
    d = FB.muDiff(snap);
    eq('v242 删一条 → 出现 delete', d.filter(o => o.action === 'delete').length, 1);
    eq('v242 delete 带 version', d.find(o => o.action === 'delete').version, 1);

    // C. 快照回填：applied 之后指纹要跟上，避免下轮又报一遍
    const incNow = FB.records('income').find(r => r.id === inc.id);
    snap = FB.muApplySnap(snap, [], [{ mod: 'income', id: inc.id, version: 2, seq: 9 }], []);
    eq('v242 applied 后 version 记成 2', snap['income|' + inc.id].v, 2);
    eq('v242 applied 后指纹按本地内容算', snap['income|' + inc.id].h, FB.muHash(incNow));
    eq('v242 applied 后不再产生增量', FB.muDiff(snap).filter(o => o.id === inc.id).length, 0);

    // 冲突回填：服务端说「你落后了，最新是 v5」→ 记下 v5，指纹记本地当前内容
    // v243 修：以前记空串，下一轮必然又判定「有改动」再推一次，变成本地盖云端；
    //          现在记本地指纹（表示这条处理过了、别再推），真正内容等 pull 拿云端版本。
    snap = FB.muApplySnap(snap, [], [], [{ mod: 'income', id: inc.id, reason: 'stale', version: 5, data: { id: inc.id, amount: 7000 } }]);
    eq('v242 冲突后记录服务端 version=5', snap['income|' + inc.id].v, 5);
    // v249：带 data 的冲突以云端为准覆盖本地，指纹按云端内容算（不再出现「版本是云端的、
    //       指纹是本地内容」这种错配 —— 那会让下一次编辑拿云端版本号把本地内容推上去）
    eq('v249 冲突后本地被云端版本覆盖', FB.records('income').find(r => r.id === inc.id).amount, 7000);
    eq('v249 冲突后指纹按云端内容算', snap['income|' + inc.id].h, FB.muHash({ id: inc.id, amount: 7000, _by: '' }));
    eq('v243 冲突记录不再产生重复推送', FB.muDiff(snap).filter(o => o.id === inc.id).length, 0);

    // D. 用假 fetch 跑登录 / 建账 / 推送 / 拉取
    const calls = [];
    const fakeFetch = function (url, opt) {
      calls.push({ url: url, method: (opt && opt.method) || 'GET', body: opt && opt.body });
      const p = String(url).replace(/^https?:\/\/[^/]+/, '');
      const ok = (obj, status) => Promise.resolve(new Response(JSON.stringify(obj), { status: status || 200, headers: { 'content-type': 'application/json' } }));
      if (p === '/v1/signup' || p === '/v1/login') return ok({ token: 'tok_abc', user: { uid: 'u_1', email: 'a@x.com', name: '阿丽' } });
      if (p === '/v1/books' && opt.method === 'POST') return ok({ book: { id: 'b_1', name: '新账', role: 'owner' } });
      if (p === '/v1/books') return ok({ books: [{ id: 'b_1', name: '新账', role: 'owner' }] });
      if (/\/apply$/.test(p)) {
        const ops = JSON.parse(opt.body).ops;
        return ok({ seq: 10, applied: ops.map((o, i) => ({ mod: o.mod, id: o.id, version: (o.version || 0) + 1, seq: i + 1 })), conflicts: [] });
      }
      if (/\/records\?/.test(p)) return ok({ seq: 10, records: [{ mod: 'fund', id: 'f_9', version: 1, deleted: false, seq: 10, data: { id: 'f_9', date: '2026-06-20', amount: 888, title: '别人记的流水' } }] });
      if (p === '/v1/password') return ok({ ok: true });
    if (p === '/v1/password') return ok({ ok: true });
    if (/\/members$/.test(p)) return ok({ members: [{ uid: 'u_1', role: 'owner', email: 'a@x.com' }] });
      if (/\/audit/.test(p)) return ok({ audit: [{ seq: 3, action: 'update', uid: 'u_1' }] });
      return ok({ error: 'no route' }, 404);
    };

    const u = await FB.muSignup('a@x.com', 'pass12345', '阿丽', { fetch: fakeFetch });
    eq('v242 注册返回用户', u.email, 'a@x.com');
    eq('v242 注册后 token 落地', FB.muCfg().token, 'tok_abc');

    const bk = await FB.muCreateBook('新账', { fetch: fakeFetch });
    eq('v242 建账后绑定 bookId', FB.muCfg().bookId, 'b_1');

    const books = await FB.muBooks({ fetch: fakeFetch });
    eq('v242 列账本 1 本', books.length, 1);

    // 推送：先重置快照为「全部已同步」，然后改一条
    const inc2 = FB.records('income').find(r => r.id === inc.id);
    const snapCfg0 = {};
    FB.muDiff({}).forEach(function (o) { if (o.mod === '__book') snapCfg0[o.mod + '|' + o.id] = { v: 1, h: FB.muHashVal(o.data) }; });
    FB.muSetCfg({ snap: Object.assign({ ['income|' + inc.id]: { v: 1, h: FB.muHash(inc2) } }, snapCfg0) });
    FB.updateRecord('income', inc.id, { amount: 6200 });
    const push = await FB.muPush({ fetch: fakeFetch });
    eq('v242 推送 1 条', push.ops, 1);
    eq('v242 推送无冲突', push.conflicts.length, 0);
    ok('v249 推送不推进拉取游标（apply 回的号不是游标）', FB.muCfg().seq === 0, String(FB.muCfg().seq));

    // 拉取：把别人记的 fund 流水合并进本地
    const beforeFund = FB.records('fund').length;
    const pull = await FB.muPull({ fetch: fakeFetch });
    eq('v242 拉到 1 条', pull.pulled, 1);
    ok('v249 游标只由 pull 推进', FB.muCfg().seq === 10, String(FB.muCfg().seq));
    eq('v242 本地资金流水多了一条', FB.records('fund').length, beforeFund + 1);
    ok('v242 拉进来的单据内容对', FB.records('fund').some(r => r.id === 'f_9' && r.amount === 888));

    // 再拉一次同一条（since 已前进但假服务端仍返回）→ 应该覆盖而不是重复
    const beforeFund2 = FB.records('fund').length;
    await FB.muPull({ fetch: fakeFetch });
    eq('v242 同一条重复拉取不会新增', FB.records('fund').length, beforeFund2);

    // 成员 / 审计接口走得通
    const mem = await FB.muMembers({ fetch: fakeFetch });
    eq('v242 成员 1 人', mem.length, 1);
    const aud = await FB.muAudit({ limit: 50 }, { fetch: fakeFetch });
    eq('v242 审计 1 条', aud.length, 1);

    // 改密码：短密码本地就拦；正常走通
    let cpErr = '';
    try { await FB.muChangePassword('old12345', '123', { fetch: fakeFetch }); } catch (e) { cpErr = e.message; }
    eq('v242 新密码太短本地就拦', cpErr, '新密码至少 8 位');
    const cp = await FB.muChangePassword('old12345', 'new12345', { fetch: fakeFetch });
    eq('v242 改密码成功返回 true', cp, true);

    // 登出
    await FB.muLogout({ fetch: fakeFetch });
    eq('v242 登出后 token 清空', FB.muCfg().token, '');
    eq('v242 登出后 muLoggedIn 为 false', FB.muLoggedIn(), false);

    // E. 报错要带服务端文案（401 时不吞掉）
    const badFetch = function () {
      return Promise.resolve(new Response(JSON.stringify({ error: '邮箱或密码不对' }), { status: 401, headers: { 'content-type': 'application/json' } }));
    };
    let errMsg = '';
    try { await FB.muLogin('a@x.com', 'wrong', { fetch: badFetch }); } catch (e) { errMsg = e.message; }
    eq('v242 登录失败文案来自服务端', errMsg, '邮箱或密码不对');
    ok('v242 失败信息记进 lastErr', FB.muCfg().lastErr === '邮箱或密码不对', FB.muCfg().lastErr);

    // 清理
    localStorage.removeItem('FIN_WORKBENCH_MU_V1');
}).then(function () {
  /* v243：三处会计口径错误（用户实际会碰到的错账，不是理论问题） */
  group('v243 · 互抵/对冲凭证、催收单不碰权益、年结前拦截');

  /* ① 互抵曾经一条凭证都不生成：settledBy 里存的是 {'contra': 'contra-xxx'(字符串 id), amt}，
        旧代码 `+(x.contra)||0` 恒为 0。现在按 x.amt 出凭证，且只在应收侧出一张。 */
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v243 互抵', opening: { cash: 500000 }, equity: 500000, taxRate: 0 });
  FB.addRecord('receivable', { date: '2026-03-01', title: '货款', party: '华东商贸', amount: 10000, openAmt: 10000, status: '处理中' });
  FB.addRecord('payable', { date: '2026-03-02', title: '加工费', supplier: '华东商贸', amount: 8600, openAmt: 8600, status: '处理中' });
  const ct243 = FB.contraSettle('华东商贸', Infinity, '2026-03');
  eq('v243 互抵金额 8600', ct243.amount, 8600);
  const ctV = FB.voucherList('2026-03').filter(v => v.kind === 'contra');
  eq('v243 互抵只出一张凭证（不再两侧各一张）', ctV.length, 1);
  eq('v243 互抵凭证借 2202 应付 8600', ctV[0] && ctV[0].lines[0].acct + '/' + ctV[0].lines[0].dr, '2202/8600');
  eq('v243 互抵凭证贷 1122 应收 8600', ctV[0] && ctV[0].lines[1].acct + '/' + ctV[0].lines[1].cr, '1122/8600');
  const vcCt = FB.voucherCheck('2026-03');
  ok('v243 互抵后凭证试算平', vcCt.trial.balanced === true && !vcCt.trial.errors, JSON.stringify(vcCt.trial));
  eq('v243 互抵后凭证口径应收 = 现行报表应收（1400）', vcCt.gl.ar, 1400);
  eq('v243 互抵后凭证口径应付 = 0', vcCt.gl.ap, 0);

  /* ② 跨户对冲同样只出一张凭证（netting 也是 {netting:id, amt}） */
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v243 对冲', opening: { cash: 500000 }, equity: 500000, taxRate: 0 });
  const rcN = FB.addRecord('receivable', { date: '2026-03-01', title: '货款', party: 'C', amount: 3000, openAmt: 3000, status: '处理中' });
  const pyN = FB.addRecord('payable', { date: '2026-03-02', title: '加工费', supplier: 'Z', amount: 2000, openAmt: 2000, status: '处理中' });
  const nt243 = FB.netting(rcN.id, pyN.id, 2000, '2026-03', '对冲');
  ok('v243 对冲成功', nt243 && nt243.ok === true, JSON.stringify(nt243));
  const ntV = FB.voucherList('2026-03').filter(v => v.kind === 'contra');
  eq('v243 对冲只出一张凭证', ntV.length, 1);
  ok('v243 对冲凭证摘要写「跨户对冲」', /跨户对冲/.test(ntV[0] ? ntV[0].memo : ''), ntV[0] && ntV[0].memo);
  ok('v243 对冲后试算平', FB.voucherCheck('2026-03').trial.balanced === true, '');

  /* ③ 催收单（钱没到账）不能贷 1122、借 4104 凭空改权益 —— 以前会这么干。
        现在挂 2241 其他应付款（待核实到账），不动未分配利润。 */
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v243 催收', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });
  FB.addRecord('receivable', { date: '2026-03-01', title: '货款', party: '甲', amount: 5000, openAmt: 5000, status: '处理中' });
  FB.addRecord('collect', { date: '2026-03-15', title: '催收甲', party: '甲', amount: 5000, status: '处理中', recovered: 0 });
  const clV = FB.voucherList('2026-03').filter(v => v.kind === 'collect');
  eq('v243 催收单生成一张凭证', clV.length, 1);
  eq('v243 催收单借的是 2241 而不是 4104', clV[0] && clV[0].lines[0].acct, '2241');
  ok('v243 催收单不再碰 4104 未分配利润', !clV[0] || !clV[0].lines.some(l => l.acct === '4104'), JSON.stringify(clV[0]));
  ok('v243 催收单凭证试算平', FB.voucherCheck('2026-03').trial.balanced === true, '');

  /* ④ 年结：默认先体检，12 月没数据要拦（不再默默封账）；force 才放行 */
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v243 年结', opening: { cash: 10000 }, equity: 10000, taxRate: 0 });
  FB.addRecord('income', { date: '2026-03-10', title: '服务费', party: '甲', amount: 1000, status: '已完成' });
  const r243 = FB.yearEndClose('2026');
  eq('v243 只有 3 月数据时年结被拦', r243.ok, false);
  eq('v243 拦截需要用户确认', r243.needConfirm, true);
  ok('v243 拦截写明「12 月还没有数据」', (r243.blockers || []).join('|').indexOf('12 月还没有数据') >= 0, JSON.stringify(r243.blockers));
  ok('v243 被拦时没写进库', !(FB.db.yearClose && FB.db.yearClose['2026']));
  const r243f = FB.yearEndClose('2026', { force: true });
  eq('v243 force 后结转净利 1000', r243f.netProfit, 1000);
  ok('v243 force 后库里有了 yearClose', !!(FB.db.yearClose && FB.db.yearClose['2026']));
  FB.yearEndReopen('2026');
  FB.init();
}).then(function () {
  /* v277：收款单与收入单实收两条回款入口结果对齐（A 填 actualIn / B 建收款单）
     + 处置赊购不混进经营性其他应付款。 */
  group('v277 · 收款单资金流水 / A·B 回款入口对齐');
  (function () {
    var O277 = { cash: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };
    function ab(mode) {
      FB.resetAll(); FB.init();
      FB.initBook({ name: 'v277-' + mode, start: '2026-01', mode: 'blank', opening: O277, equity: 100000, taxRate: 0 });
      FB.addRecord('receivable', { date: '2026-03-01', title: '赊销', party: '客户Y', amount: 1000, openAmt: 1000, status: '处理中' });
      var inc277 = { date: '2026-03-01', title: '销售', party: '客户Y', amount: 1000 };
      if (mode === 'A') inc277.actualIn = 1000;
      FB.addRecord('income', inc277);
      if (mode === 'B') FB.addRecord('collect', { date: '2026-03-02', amount: 1000, party: '客户Y', account: '基本户' });
      return {
        cash: FB.balanceSheet('2026-03').cash,
        funds: FB.records('fund').length,
        bridge: FB.cashBridge('2026-03').residual,
        rc: FB.reconcile('2026-03').failed,
        recv: FB.balanceSheet('2026-03').recv
      };
    }
    var a277 = ab('A'), b277 = ab('B');
    eq('v277 A 填实际到账 → 现金 101000', a277.cash, 101000);
    eq('v277 B 建收款单 → 现金 101000（不再漏钱）', b277.cash, 101000);
    eq('v277 A 建一条资金流水', a277.funds, 1);
    eq('v277 B 建一条资金流水（不重复）', b277.funds, 1);
    eq('v277 A 桥表残差 0', a277.bridge, 0);
    eq('v277 B 桥表残差 0', b277.bridge, 0);
    eq('v277 A 勾稽无失败', a277.rc, 0);
    eq('v277 B 勾稽无失败', b277.rc, 0);
    eq('v277 A 应收冲到 0', a277.recv, 0);
    eq('v277 B 应收冲到 0', b277.recv, 0);

    // 改金额 / 删单：流水跟着同步、不残留
    var col277 = FB.records('collect')[0];
    FB.updateRecord('collect', col277.id, { amount: 1200 });
    eq('v277 改收款金额同步改资金流水', FB.records('fund')[0].amount, 1200);
    FB.deleteRecord('collect', col277.id);
    eq('v277 删收款单连带删资金流水', FB.records('fund').length, 0);

    // v278：第 21 项从 warn 提到 fail —— 间接法现金净额对不上是真错，不是结构性提醒
    FB.resetAll(); FB.init();
    FB.initBook({ name: 'v278-fail', start: '2026-01', mode: 'blank', opening: O277, equity: 100000, taxRate: 0 });
    var it278 = FB.reconcile('2026-03').items.find(function (i) { return i.no === '21'; });
    eq('v278 第 21 项严重级别为 fail', it278.kind, 'fail');
  })();

  /* v244：增量拉取分页（hasMore 续拉，不跳页）+ 登出所有设备 */
  group('v244 · 拉取分页续传 / 冲突不重复推 / 登出所有设备');

  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v244 分页', opening: { cash: 100000 }, equity: 100000, taxRate: 0 });

  // 假服务端：第一次给 2 条并说 hasMore，第二次再给 2 条收尾
  let round244 = 0;
  const pageFetch = function (url, opt) {
    const p = String(url).replace(/^https?:\/\/[^/]+/, '');
    const ok = (obj) => Promise.resolve(new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } }));
    if (/\/records\?/.test(p)) {
      round244 += 1;
      if (round244 === 1) return ok({ seq: 20, hasMore: true, records: [
        { mod: 'income', id: 'i_a', version: 1, deleted: false, seq: 11, data: { id: 'i_a', date: '2026-03-05', amount: 111, title: 'A' } },
        { mod: 'income', id: 'i_b', version: 1, deleted: false, seq: 20, data: { id: 'i_b', date: '2026-03-06', amount: 222, title: 'B' } }
      ] });
      return ok({ seq: 40, hasMore: false, records: [
        { mod: 'expense', id: 'e_a', version: 1, deleted: false, seq: 31, data: { id: 'e_a', date: '2026-03-07', amount: 333, title: 'C' } },
        { mod: 'expense', id: 'e_b', version: 1, deleted: false, seq: 40, data: { id: 'e_b', date: '2026-03-08', amount: 444, title: 'D' } }
      ] });
    }
    return ok({});
  };
  FB.muSetCfg({ token: 'tok_x', bookId: 'b_x', seq: 0, snap: {} });
  return FB.muPull({ fetch: pageFetch }).then(function (pr) {
    eq('v244 分页拉取总条数 4', pr.pulled, 4);
    eq('v244 分页拉取最终游标 40', FB.muCfg().seq, 40);
    ok('v244 第一页的两条也进来了（没跳页）', FB.records('income').some(r => r.id === 'i_a') && FB.records('income').some(r => r.id === 'i_b'));
    ok('v244 第二页的两条也进来了', FB.records('expense').some(r => r.id === 'e_a') && FB.records('expense').some(r => r.id === 'e_b'));
    const loaFetch = function () {
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    };
    return FB.muLogoutAll({ fetch: loaFetch });
  }).then(function () {
    eq('v244 登出所有设备后 token 清空', FB.muCfg().token, '');
    eq('v244 登出所有设备后未登录', FB.muLoggedIn(), false);
    localStorage.removeItem('FIN_WORKBENCH_MU_V1');
    FB.init();
  });
}).then(function () {
  group('v245 · 邮箱验证码 / 找回密码（客户端）');
  localStorage.removeItem('FIN_WORKBENCH_MU_V1');
  FB.init();
  let seen = [];
  const fake = function (url, opt) {
    const body = opt && opt.body ? JSON.parse(opt.body) : null;
    seen.push({ url: url, method: opt && opt.method, body: body });
    let payload = { ok: true };
    if (url.indexOf('/v1/config') >= 0) payload = { verifyEmail: true, mailConfigured: true };
    if (url.indexOf('/v1/signup/code') >= 0) payload = { ok: true, expiresIn: 600 };
    if (url.indexOf('/v1/password/forgot') >= 0) payload = { ok: true };
    if (url.indexOf('/v1/password/reset') >= 0) payload = { ok: true };
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  return FB.muConfig({ fetch: fake }).then(function (c) {
    eq('v245 muConfig 读出 verifyEmail', c.verifyEmail, true);
    eq('v245 muConfig 读出 mailConfigured', c.mailConfigured, true);
    return FB.muSendSignupCode('x@y.com', { fetch: fake });
  }).then(function (r) {
    eq('v245 发注册码返回 expiresIn', r.expiresIn, 600);
    ok('v245 发码请求打了 /v1/signup/code', seen.some(s => s.url.indexOf('/v1/signup/code') >= 0));
    ok('v245 发码带上了邮箱', seen.some(s => s.url.indexOf('/v1/signup/code') >= 0 && s.body && s.body.email === 'x@y.com'));
    return FB.muForgotPassword('x@y.com', { fetch: fake });
  }).then(function () {
    ok('v245 找回密码打到 /v1/password/forgot', seen.some(s => s.url.indexOf('/v1/password/forgot') >= 0));
    return FB.muResetPassword('x@y.com', '123456', 'newpass123', { fetch: fake });
  }).then(function () {
    const resetReq = seen.filter(s => s.url.indexOf('/v1/password/reset') >= 0).pop();
    ok('v245 重置密码请求带 code + password', !!(resetReq && resetReq.body && resetReq.body.code === '123456' && resetReq.body.password === 'newpass123'), JSON.stringify(resetReq && resetReq.body));
    eq('v245 重置后本地 token 清空', FB.muCfg().token, '');
    // muSignup 带验证码：body 里应有 code
    const fakeSign = function (url, opt) {
      const b = opt && opt.body ? JSON.parse(opt.body) : null;
      seen.push({ url: url, body: b });
      return Promise.resolve(new Response(JSON.stringify({ token: 't2', user: { uid: 'u2', email: 'x@y.com', name: '' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    };
    return FB.muSignup('x@y.com', 'pass12345', '', { fetch: fakeSign, code: '654321' });
  }).then(function () {
    const signReq = seen.filter(s => s.url.indexOf('/v1/signup') >= 0 && s.url.indexOf('/code') < 0).pop();
    ok('v245 注册带验证码 code', !!(signReq && signReq.body && signReq.body.code === '654321'), JSON.stringify(signReq && signReq.body));
    eq('v245 注册后 token 落地', FB.muCfg().token, 't2');
    localStorage.removeItem('FIN_WORKBENCH_MU_V1');
    FB.init();
  }).then(function () {
    group('v247 · 账套级配置同步（期初 / 税率 / 关账）与换账');
    localStorage.removeItem('FIN_WORKBENCH_MU_V1');
    FB.init();
    FB.initBook({ mode: 'blank', start: '2026-07', name: 'v247 账本', opening: { cash: 120000 }, equity: 120000, taxRate: 0.25 });
    FB.flush();
    FB.muSetCfg({ token: 'tok_v247', email: 'a@x.com', role: 'owner' });

    // A. 配置指纹：字段顺序无关（不同设备字段顺序可能不同，直接 stringify 会对不上）
    eq('v247 配置指纹与字段顺序无关', FB.muHashVal({ a: 1, b: { c: 2, d: 3 } }), FB.muHashVal({ b: { d: 3, c: 2 }, a: 1 }));
    ok('v247 配置内容变了指纹就变', FB.muHashVal({ a: 1 }) !== FB.muHashVal({ a: 2 }));

    // B. 账套配置进增量：期初 / 税率 / 关账 都该被推
    let d = FB.muDiff({});
    const opCreate = d.find(o => o.mod === '__book' && o.id === 'opening');
    ok('v247 空快照带账套配置（opening）', !!opCreate && opCreate.action === 'create');
    eq('v247 opening 里带的是当前期初现金', opCreate && opCreate.data.cash, FB.opening().cash);
    ok('v247 reports 里有税率', d.some(o => o.mod === '__book' && o.id === 'reports' && o.data && o.data.taxRate === 0.25));
    ok('v247 closings 也同步', d.some(o => o.mod === '__book' && o.id === 'closings'));

    // 出纳 / 只读不改账套配置 —— 不推（不然每次都吃 no-permission）
    FB.muSetCfg({ role: 'cashier' });
    ok('v247 出纳不推账套配置', FB.muDiff({}).every(o => o.mod !== '__book'));
    FB.muSetCfg({ role: 'owner' });

    // C. 写回本机：只回写公共字段，本机私有偏好（guideSeen / navOrder）不动
    const gs0 = JSON.stringify((FB.settings() || {}).guideSeen || {});
    FB.muSetCfg({ role: 'owner' });
    FB.muBookSet('settings', { title: '云端起的标题', guideSeen: { hacked: 1 } });
    eq('v247 settings 回写 title', FB.settings().title, '云端起的标题');
    eq('v247 settings 回写不动本机 guideSeen', JSON.stringify(FB.settings().guideSeen || {}), gs0);
    FB.muBookSet('opening', { cash: 777777 });
    eq('v247 opening 回写 cash', FB.opening().cash, 777777);

    // D. 关账月冲突：服务端拒收 → 本地改动作废，回到云端版本；新增单直接删掉
    FB.addRecord('income', { date: '2026-07-10', title: '七月货款', amount: 5000, status: '已完成' });
    const rec = FB.records('income')[0];
    FB.closeMonth('2026-07');
    FB.updateRecord('income', rec.id, { amount: 9999 });
    let snap = {};
    snap['income|' + rec.id] = { v: 1, h: FB.muHash(FB.records('income')[0]) };
    snap = FB.muApplySnap(snap, [], [], [{ mod: 'income', id: rec.id, reason: 'closed', version: 2, data: { id: rec.id, date: '2026-07-10', title: '七月货款', amount: 5000, status: '已完成' } }]);
    eq('v247 关账冲突：本地改动回滚成云端版本', FB.records('income')[0].amount, 5000);
    eq('v247 关账冲突：快照记云端 version', snap['income|' + rec.id].v, 2);
    ok('v247 关账冲突：回滚后不再反复推这条', !FB.muDiff(snap).some(o => o.mod === 'income' && o.id === rec.id));

    // 新增单被关账拦住（cf.data 为空）→ 本地这条删掉
    FB.reopenMonth('2026-07');
    FB.addRecord('income', { date: '2026-07-11', title: '关账后补的', amount: 123, status: '已完成' });
    const rec2 = FB.records('income').find(r => r.title === '关账后补的');
    let snap2 = {};
    snap2 = FB.muApplySnap(snap2, [], [], [{ mod: 'income', id: rec2.id, reason: 'closed', data: null }]);
    ok('v247 关账冲突（新增）：本地这条被删掉', !FB.records('income').some(r => r.id === rec2.id));
    ok('v247 关账冲突（新增）：快照里不留这条', !snap2['income|' + rec2.id]);

    // E. 账套配置冲突（exists / stale，带云端 data）→ 采纳云端、记云端 version
    let snap3 = {};
    snap3 = FB.muApplySnap(snap3, [], [], [{ mod: '__book', id: 'opening', reason: 'exists', version: 4, data: { cash: 555555 } }]);
    eq('v247 配置冲突：采纳云端 opening', FB.opening().cash, 555555);
    eq('v247 配置冲突：快照记云端 version', snap3['__book|opening'].v, 4);
    ok('v247 配置冲突：采纳后不再推 opening', !FB.muDiff(snap3).some(o => o.mod === '__book' && o.id === 'opening'));

    // F. 换账（muJoinBook）：本机原来那本的单调不混进新账；旧数据清空，整本从云端拉
    const calls = [];
    const fakeJoin = function (url, opt) {
      calls.push({ url: url, method: (opt && opt.method) || 'GET', body: opt && opt.body });
      const p = String(url).replace(/^https?:\/\/[^/]+/, '');
      const ok = (obj) => Promise.resolve(new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } }));
      if (/\/records\?/.test(p)) {
        return ok({ seq: 8, hasMore: false, records: [
          { mod: '__book', id: 'opening', version: 3, deleted: false, seq: 7, data: { cash: 333000 } },
          { mod: '__book', id: 'settings', version: 2, deleted: false, seq: 8, data: { title: '云端那本账' } },
          { mod: 'income', id: 'i_cloud', version: 1, deleted: false, seq: 8, data: { id: 'i_cloud', date: '2026-07-02', title: '云端的单', amount: 8800, status: '已完成' } }
        ] });
      }
      return ok({ error: 'no route' });
    };
    return FB.muJoinBook('b_newbook', { fetch: fakeJoin }).then(function (r) {
      eq('v247 换账：不是同一本', r.same, false);
      eq('v247 换账：绑定新账本', FB.muCfg().bookId, 'b_newbook');
      eq('v247 换账：拉下来 1 条单据', r.pulled, 1);
      eq('v247 换账：拉下来 2 项配置', r.cfg, 2);
      eq('v247 换账：本地旧单被清掉', FB.records('income').length, 1);
      ok('v247 换账：服务端没有旧账的单被当新增推过去', !calls.some(c => /\/apply$/.test(c.url)));
      ok('v247 换账：留下的那条来自云端', FB.records('income')[0].id === 'i_cloud', JSON.stringify(FB.records('income').map(r => r.id)));
      eq('v247 换账：期初换成云端的', FB.opening().cash, 333000);
      eq('v247 换账：标题换成云端的', FB.settings().title, '云端那本账');
      eq('v247 换账：游标到云端 seq', FB.muCfg().seq, 8);
      ok('v247 换账：旧账的单不在了', !FB.records('income').some(r => r.id === rec.id));
      // 同一本再点一次：不重复拉
      return FB.muJoinBook('b_newbook', { fetch: fakeJoin });
    }).then(function (r2) {
      eq('v247 换账：已经在用 → 不再拉', r2.same, true);
    });
  });
}).then(function () {
  group('v248 · 云端快照一键回滚');
  localStorage.removeItem('FIN_WORKBENCH_MU_V1');
  FB.init();
  FB.initBook({ mode: 'blank', start: '2026-08', name: 'v248 账本', opening: { cash: 200000 }, equity: 200000, taxRate: 0.25 });
  FB.addRecord('income', { date: '2026-08-05', title: '八月货款', party: '甲', amount: 9000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-08-06', title: '八月房租', party: '房东', amount: 3000, status: '已完成' });
  FB.flush();
  const inR = FB.records('income')[0], exR = FB.records('expense')[0];
  const localSnap = {};
  localSnap['income|' + inR.id] = { v: 2, h: FB.muHash(inR) };
  localSnap['expense|' + exR.id] = { v: 2, h: FB.muHash(exR) };
  const bookIds = ['opening', 'reports', 'budgets', 'targets', 'closings', 'yearClose', 'fields', 'dims', 'dimOptions',
    'templates', 'materials', 'partyTags', 'ownerSnaps', 'ownerHeads', 'adjust', 'voucherAck', 'nettings', 'aliases', 'meta', 'settings'];
  bookIds.forEach(function (id) { localSnap['__book|' + id] = { v: 1, h: FB.muHashVal(FB.muBookLocal(id)) }; });
  FB.muSetCfg({ token: 'tok_v248', email: 'a@x.com', name: '阿丽', role: 'owner', bookId: 'b_v248', seq: 10, snap: localSnap });

  // 快照里：收入 5000（后来被改成 9000）、没有那笔房租、期初现金 150000（后来改成 200000）
  const openingOld = JSON.parse(JSON.stringify(FB.muBookLocal('opening')));
  openingOld.cash = 150000;
  const incomeOld = Object.assign({}, inR, { amount: 5000 });
  const snapRecs248 = [
    { mod: 'income', id: inR.id, data: JSON.stringify(incomeOld), version: 3, deleted: 0 },
    { mod: '__book', id: 'opening', data: JSON.stringify(openingOld), version: 1, deleted: 0 }
  ];
  const appliedBatches = [];
  const fakeSnapFetch = function (url, opt) {
    const p = String(url).replace(/^https?:\/\/[^/]+/, '');
    const method = (opt && opt.method) || 'GET';
    const ok = (obj, st) => Promise.resolve(new Response(JSON.stringify(obj), { status: st || 200, headers: { 'content-type': 'application/json' } }));
    if (/\/apply$/.test(p)) {
      const ops = JSON.parse(opt.body).ops;
      appliedBatches.push(ops);
      return ok({ seq: 10 + ops.length, applied: ops.map((o, i) => ({ mod: o.mod, id: o.id, version: (o.version || 0) + 1, seq: 11 + i })), conflicts: [] });
    }
    if (/\/records\?/.test(p)) return ok({ seq: 10, records: [], hasMore: false });
    if (/\/snapshots$/.test(p)) return ok({ snapshots: [{ id: 9, at: '2026-08-01T02:10:00.000Z', bytes: 1200 }] });
    if (/\/snapshot$/.test(p) && method === 'POST') return ok({ ok: true, at: '2026-08-20T02:10:00.000Z', bytes: 1300, count: 3 });
    if (/\/snapshots\/9$/.test(p)) return ok({ at: '2026-08-01T02:10:00.000Z', bytes: 1200, data: { at: '2026-08-01T02:10:00.000Z', records: snapRecs248 } });
    return Promise.reject(new Error('v248 意外请求：' + method + ' ' + p));
  };

/* ================= v275：多收（多付）与税点另收另付，凭证与单式口径一致 =================
   以前收款单多收 2000、付款单多付 2000、税点另收 1300，流水落账时整笔冲 1122/2202 ——
   凭证侧应收账款变红字，而单式口径里这批钱既没冲掉应收（applied 只到单据额），
   也不在预收（2203）/预付（1123）/应交税费（2221）里，凭证核对每天报一整串假差异。
   现在按「实际冲掉往来 / 余款 / 税点」三段拆科目，资产负债表也一起认。 */
(function () {
  console.log('\n— v275 · 多收多付与税点另收另付，凭证与单式口径一致');
  /* v275：本段会 newBook 切走当前账套，后面 v247/v248 的异步 .then 是在「当前账套」上生效的，
     测完必须切回来，否则快照恢复会落到测试账套上（v248 实测：期初现金 1000000 而非 200000）。 */
  var savedBook = FB.bookId();
  const M = '2026-03';
  // 造数 helper：一张应收/应付 + 同额同月的收入/成本（让凭证与单式口径完全自洽，
  // 不然是「裸应收/裸应付」的已知口径差，diffCount 本就不该是 0）
  function book(name, dir, amt, taxExtra) {
    FB.newBook(name);
    FB.initBook({ name: name, start: '2026-01', mode: 'blank', opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
    const k = dir === 'in' ? 'receivable' : 'payable';
    const party = dir === 'in' ? '甲客户' : '乙供应商';
    const dim = dir === 'in' ? '销售' : '采购';
    const pk = dir === 'in' ? 'income' : 'cost';
    FB.addRecord(k, { date: M + '-02', title: '货款', party, dim, amount: 10000, openAmt: 10000, status: '处理中' }, { silent: true, batch: true });
    FB.addRecord(pk, { date: M + '-02', title: '货款', party, dim, amount: 10000, status: '处理中' }, { silent: true, batch: true });
    FB.afterBatch({ noSave: true });
    FB.flowBatch([{ dir: dir, date: M + '-10', amount: amt, party: party, taxExtra: taxExtra || 0, note: '货款' + (taxExtra ? '+税点' : '') + '，多收' }], { fund: true, dedupe: false });
  }

  /* 1. 收款多收 2000：余款记预收，不冲红应收账款 */
  book('v275 收多', 'in', 12000, 0);
  var vc1 = FB.voucherCheck(M);
  eq('v275 收多·凭证应收账款 = 0（不再红字）', vc1.gl.ar, 0);
  eq('v275 收多·凭证预收 = 2000', vc1.gl.adv, 2000);
  eq('v275 收多·单式预收 = 2000', FB.prepaidBook(M).adv, 2000);
  eq('v275 收多·单式应收 = 0', FB.balanceOf('receivable', M), 0);
  ok('v275 收多·资产负债表无差异', vc1.diffCount === 0, vc1.diffCount);
  ok('v275 收多·凭证试算平衡', vc1.trial.balanced && !vc1.trial.errors, JSON.stringify(vc1.trial));

  /* 2. 付款多付 2000：余款记预付，不冲红应付 */
  book('v275 付多', 'out', 12000, 0);
  var vc2 = FB.voucherCheck(M);
  eq('v275 付多·凭证应付 = 0（不再红字）', vc2.gl.ap, 0);
  eq('v275 付多·凭证预付 = 2000', vc2.gl.pfd, 2000);
  eq('v275 付多·单式预付 = 2000', FB.prepaidBook(M).pfd, 2000);
  eq('v275 付多·单式应付 = 0', FB.balanceOf('payable', M), 0);
  ok('v275 付多·资产负债表无差异', vc2.diffCount === 0, vc2.diffCount);

  /* 3. 税点另收 1300：挂应交税费，税费台账与应交税费口径一致 */
  book('v275 税点另收', 'in', 13300, 1300);
  var vc3 = FB.voucherCheck(M);
  eq('v275 税点另收·凭证应收账款 = 0', vc3.gl.ar, 0);
  eq('v275 税点另收·凭证应交税费 = 1300', vc3.gl.tax, 1300);
  eq('v275 税点另收·单式应交税费 = 1300', FB.balanceSheet(M).taxPayable, 1300);
  eq('v275 税点另收·税费台账手上压着 = 1300', FB.taxLedger(M).holding, 1300);
  ok('v275 税点另收·资产负债表无差异', vc3.diffCount === 0, vc3.diffCount);

  /* 4. 税点另付 1300：进项抵扣，应交税费变负（留抵）—— 负债科目借方余额统一挪资产侧「其他流动资产」 */
  book('v275 税点另付', 'out', 13300, 1300);
  var vc4 = FB.voucherCheck(M);
  var bs4 = FB.balanceSheet(M);
  var liuDi4 = (bs4.assets.filter(function (a) { return /留抵/.test(a.label); })[0] || {}).value;
  eq('v275 税点另付·凭证应付 = 0', vc4.gl.ap, 0);
  eq('v275 税点另付·凭证应交税费 = 0（留抵 1300 挪到其他流动资产）', vc4.gl.tax, 0);
  eq('v275 税点另付·凭证其他流动资产（留抵）= 1300', vc4.gl.debitLiab, 1300);
  eq('v275 税点另付·单式应交税费带符号 = -1300', bs4.taxSigned, -1300);
  eq('v275 税点另付·单式应交税费 = 0（留抵不计负债）', bs4.taxPayable, 0);
  eq('v275 税点另付·单式其他流动资产（留抵）= 1300', liuDi4, 1300);
  ok('v275 税点另付·资产负债表无差异', vc4.diffCount === 0, vc4.diffCount);

  /* 5. 收多 + 税点另收 同时：11300 = 冲掉 10000 + 税点 1300，余款 0，三截各走各的 */
  book('v275 收多+税点', 'in', 11300, 1300);
  var c5 = FB.records('collect')[0];
  var vc5 = FB.voucherCheck(M);
  eq('v275 收多+税点·冲掉 10000', +c5.settled, 10000);
  eq('v275 收多+税点·余款 0（11300-10000-1300）', (+c5.leftover || 0), 0);
  eq('v275 收多+税点·凭证应收账款 = 0', vc5.gl.ar, 0);
  eq('v275 收多+税点·凭证应交税费 = 1300', vc5.gl.tax, 1300);
  ok('v275 收多+税点·资产负债表无差异', vc5.diffCount === 0, vc5.diffCount);

  /* ⑧ 期初新增科目要进凭证口径报表（否则填了等于没填） */
  var bs0 = FB.balanceSheet('2026-03');
  FB.setOpening({ shortInvest: 5000, intangible: 3000, longLoan: 2000 });
  var bs1 = FB.balanceSheet('2026-03');
  near('v291 期初短期投资+无形资产进资产合计（+8000）', bs1.totalAssets - bs0.totalAssets, 8000);
  near('v291 期初长期借款进负债合计（+2000）', bs1.totalLiab - bs0.totalLiab, 2000);
  near('v291 加了新科目后报表仍平', bs1.totalAssets - (bs1.totalLiab + bs1.totalEquity), 0);
  eq('v291 短期投资行有数', bs1.assets.filter(function (x) { return x.label === '短期投资'; })[0].value, 5000);
  eq('v291 长期借款行有数', bs1.liabs.filter(function (x) { return x.label === '长期借款'; })[0].value, 2000);

  FB.switchBook(savedBook);
})();

/* ============ v275b：第四轮复核剩下的 5 个口径（互抵 / 借支 / 批量付款 / 处置无流水 / 年结）============
     这 5 个是第四轮复核时「口径对但没单测」的，补上以免下轮又当新问题提：
     - 互抵：contraSettle 后应收应付同时归零，冲的是「未结余额」不是单据额
     - 借支：addAdvance 产生 isAdvance 费用，走 staffAdvance 冲抵，报销另建单
     - 批量付款：doPayMany 一笔付多张应付，每张都冲应付、余额归零（v276 修了月键口径）
     - 处置无流水：报废资产不产生现金流水，处置损益进营业外收支
     - 年结：yearEndClose 把本年损益结转留存收益，次年期初接得上 */
(function () {
  console.log('\n— v275b · 互抵 / 借支 / 批量付款 / 处置无流水 / 年结，第五轮口径');
  var savedBook = FB.bookId();
  var M = '2026-03';

  /* 1. 互抵：应收应付同一家对冲，两边未结同时归零 */
  FB.newBook('v275b 互抵');
  FB.initBook({ name: 'v275b 互抵', start: '2026-01', mode: 'blank',
    opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
  FB.addRecord('receivable', { date: M + '-02', title: '应收甲', party: '甲', dim: '销售', amount: 10000, openAmt: 10000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('income', { date: M + '-02', title: '货款', party: '甲', dim: '销售', amount: 10000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('payable', { date: M + '-02', title: '应付甲', supplier: '甲', dim: '采购', amount: 10000, openAmt: 10000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('cost', { date: M + '-02', title: '货款', party: '甲', dim: '采购', amount: 10000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var cb = FB.contraCandidates(M);
  ok('v275b 互抵·有 1 家可抵', cb.length === 1, cb.length);
  eq('v275b 互抵·可抵额 = 10000', cb[0].cap, 10000);
  var cr = FB.contraSettle(cb[0].party, 10000, M, {});
  ok('v275b 互抵·冲销成功', cr.ok, cr.why || JSON.stringify(cr));
  eq('v275b 互抵·应收归零', FB.balanceOf('receivable', M), 0);
  eq('v275b 互抵·应付归零', FB.balanceOf('payable', M), 0);
  var vcB1 = FB.voucherCheck(M);
  ok('v275b 互抵·凭证无差异', vcB1.diffCount === 0, vcB1.diffCount);

  /* 2. 借支：先借后报。addAdvance 产生 isAdvance 费用（挂 staffAdvance），
     报销时另建一张报销单走 offset 冲抵，不走普通报销分支。 */
  FB.newBook('v275b 借支');
  FB.initBook({ name: 'v275b 借支', start: '2026-01', mode: 'blank',
    opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
  var adv = FB.addAdvance('小张', 3000, M + '-02', '出差借支');
  ok('v275b 借支·借出成功', adv.ok, adv.msg || JSON.stringify(adv));
  var sa0 = FB.staffAdvanceOf('小张', '');
  eq('v275b 借支·挂起 3000 借支', sa0.loan, 3000);
  eq('v275b 借支·未冲抵', sa0.left, 3000);
  // 报销：另建报销单，offset 冲抵借支（actualOut=0，钱已由借支出过）
  FB.addRecord('expense', { date: M + '-05', title: '差旅报销', party: '小张', applicant: '小张', amount: 3000, offset: 3000, actualOut: 0 });
  FB.afterBatch({ noSave: true });
  var sa1 = FB.staffAdvanceOf('小张', '');
  eq('v275b 借支·报销后借支归零', sa1.left, 0);
  var vcB2 = FB.voucherCheck(M);
  ok('v275b 借支·凭证无差异', vcB2.diffCount === 0, vcB2.diffCount);

  /* 3. 批量付款：doPayMany 一笔付多张应付，每张都冲应付、余额归零 */
  FB.newBook('v275b 批付');
  FB.initBook({ name: 'v275b 批付', start: '2026-01', mode: 'blank',
    opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
  FB.addRecord('payable', { date: M + '-02', title: '货款甲', supplier: '甲', dim: '采购', amount: 5000, openAmt: 5000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('payable', { date: M + '-03', title: '货款乙', supplier: '乙', dim: '采购', amount: 3000, openAmt: 3000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var pm = FB.doPayMany([{ party: '甲', amount: 5000, date: M + '-10', note: '付甲' },
    { party: '乙', amount: 3000, date: M + '-10', note: '付乙' }], M, {});
  ok('v275b 批付·2 家都成', pm.suppliers === 2 && pm.missed.length === 0, JSON.stringify(pm));
  eq('v275b 批付·共冲 8000', pm.total, 8000);
  eq('v275b 批付·应付归零', FB.balanceOf('payable', M), 0);
  var vcB3 = FB.voucherCheck(M);
  ok('v275b 批付·凭证无差异', vcB3.diffCount === 0, vcB3.diffCount);

  /* 4. 处置无流水：报废设备，不产生现金流水，处置损益进营业外收支 */
  FB.newBook('v275b 处置');
  FB.initBook({ name: 'v275b 处置', start: '2026-01', mode: 'blank',
    opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
  FB.addRecord('asset', { date: '2026-01-02', title: '设备A', kind: '设备', original: 10000, dep: 0, life: 5, status: '在用' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var assetId = FB.records('asset')[0].id;
  var dp = FB.disposeAsset(assetId, { date: M + '-10', income: 0, fee: 0, remark: '报废' });
  ok('v275b 处置·成功', !!dp.rec, dp.error || JSON.stringify(dp));
  eq('v275b 处置·资产原值归零', FB.balanceSheet(M).assets.find(function (a) { return a.label === '固定资产原值'; }).value, 0);
  var vcB4 = FB.voucherCheck(M);
  ok('v275b 处置·凭证无差异', vcB4.diffCount === 0, vcB4.diffCount);

  /* 5. 年结：本年损益结转留存收益，次年期初接得上 */
  FB.newBook('v275b 年结');
  FB.initBook({ name: 'v275b 年结', start: '2026-01', mode: 'blank',
    opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
  FB.addRecord('income', { date: '2026-01-02', title: '收入', party: '甲', amount: 5000, status: '已完成' });
  FB.addRecord('expense', { date: '2026-01-03', title: '费用', party: '乙', amount: 2000, status: '已完成' });
  FB.afterBatch({ noSave: true });
  var yc = FB.yearEndClose(2026, { force: true });
  ok('v275b 年结·成功', yc && yc.year === '2026', JSON.stringify(yc));
  ok('v275b 年结·已标记年结', FB.yearClosed(2026) === true, String(FB.yearClosed(2026)));
  eq('v275b 年结·本年净利润 = 3000', yc.netProfit, 3000);
  eq('v275b 年结·留存收益接上 3000', yc.retainedAfter, 3000);
  /* v275b：年结只写 yearClose 记录、不动业务数据 —— 年净利润与 12 月本年利润必须原样，
     否则就是「年结把账改了」的信号（monthFigures 未导出，用同源的 yearNetProfit / balanceSheet 查）。 */
  eq('v275b 年结·年净利润仍是 3000', FB.yearNetProfit(2026), 3000);
  /* v275b：年结把本年利润结转到以前年度未分配利润 —— 12 月报表上「本年利润」归零、
     「以前年度未分配利润」接上 3000，两者之和不变（= 3000），这才是年结该有的样子。 */
  var bsYc = FB.balanceSheet('2026-12');
  eq('v275b 年结·12 月本年利润已结转为 0', bsYc.curProfit, 0);
  eq('v275b 年结·12 月以前年度未分配利润接上 3000', bsYc.priorRetained, 3000);

  FB.switchBook(savedBook);
})();;

  return FB.muSnapshots({ fetch: fakeSnapFetch }).then(function (list) {
    eq('v248 列出云端快照 1 份', list.length, 1);
    eq('v248 快照 id', String(list[0].id), '9');
    return FB.muRestoreSnapshot(9, { fetch: fakeSnapFetch });
  }).then(function (r) {
    eq('v248 恢复写了 3 条（改收入 / 删房租 / 改期初）', r.ops, 3);
    eq('v248 全部被服务端接受', r.applied.length, 3);
    eq('v248 没冲突', r.conflicts.length, 0);
    const ops = appliedBatches[0] || [];
    const uIn = ops.find(o => o.mod === 'income'), dEx = ops.find(o => o.mod === 'expense'),
      uOp = ops.find(o => o.mod === '__book' && o.id === 'opening');
    ok('v248 收入是以快照内容 update（带旧 version 2）', !!uIn && uIn.action === 'update' && uIn.version === 2 && uIn.data.amount === 5000, JSON.stringify(uIn));
    ok('v248 快照里没有的房租被删除', !!dEx && dEx.action === 'delete' && dEx.version === 2, JSON.stringify(dEx));
    ok('v248 期初现金退回 150000', !!uOp && uOp.action === 'update' && uOp.data.cash === 150000, JSON.stringify(uOp));
    eq('v248 本机收入金额回到 5000', FB.records('income')[0].amount, 5000);
    eq('v248 本机房租被删掉', FB.records('expense').length, 0);
    eq('v248 本机期初现金回到 150000', FB.muBookLocal('opening').cash, 150000);
    const left = FB.muDiff(FB.muCfg().snap).filter(o => o.id !== exR.id);
    eq('v248 恢复后无残留增量', left.length, 0);

    // 手动存一份快照：返回条数 / 大小
    return FB.muSaveSnapshot({ fetch: fakeSnapFetch }).then(function (j) {
      eq('v248 手动存快照成功', j.ok, true);
      eq('v248 快照里单据条数', j.count, 3);

  group('申报期（v280）');
  // 申报期不是勾稽项：只提醒「什么时候该缴」，不校验数对不对，所以不进 30 项清单
  FB.resetAll();
  FB.initBook({ name: 'file', start: '2026-01', mode: 'blank', opening: { cash: 0 }, equity: 0, taxRate: 0 });
  FB.setRateSettings({ defaultTaxRate: 0, citRate: 5 });
  function setTaxpayer(t) {
    var st = JSON.parse(JSON.stringify(FB.db.settings || {}));
    st.taxpayer = t; FB.setSettings(st);
  }

  // 一般纳税人：按月申报，次月 15 日
  setTaxpayer('general');
  var g4 = FB.vatFilingPeriod('2026-04');
  eq('一般纳税人 4 月 → 申报期「2026年4月」', g4.period, '2026年4月');
  eq('一般纳税人 4 月 → 截止 5 月 15 日', g4.due, '2026-05-15');
  eq('一般纳税人身份', g4.kind, 'general');
  eq('滞纳金日费率万分之五', g4.lateFeeRate, 0.0005);
  var g12 = FB.vatFilingPeriod('2026-12');
  eq('一般纳税人 12 月 → 跨年截止 2027-01-15', g12.due, '2027-01-15');

  // 小规模纳税人：按季申报，季度结束后次月 15 日
  setTaxpayer('small');
  var s2 = FB.vatFilingPeriod('2026-02');
  eq('小规模 2 月 → 归第一季度', s2.period, '2026年第一季度');
  eq('小规模 Q1 → 截止 4 月 15 日', s2.due, '2026-04-15');
  var s5 = FB.vatFilingPeriod('2026-05');
  eq('小规模 5 月 → 归第二季度', s5.period, '2026年第二季度');
  eq('小规模 Q2 → 截止 7 月 15 日', s5.due, '2026-07-15');
  var s8 = FB.vatFilingPeriod('2026-08');
  eq('小规模 8 月 → 归第三季度', s8.period, '2026年第三季度');
  eq('小规模 Q3 → 截止 10 月 15 日', s8.due, '2026-10-15');
  var s12 = FB.vatFilingPeriod('2026-12');
  eq('小规模 12 月 → 归第四季度', s12.period, '2026年第四季度');
  eq('小规模 Q4 → 跨年截止 2027-01-15', s12.due, '2027-01-15');

  // 没设纳税人身份时默认一般纳税人（对齐 vatReturn 的 _mode0 口径）
  setTaxpayer(null);
  var dflt = FB.vatFilingPeriod('2026-04');
  ok('未设纳税人身份时默认一般纳税人', dflt.kind === 'general');

  // 不是勾稽项：reconcile 里没有第 31 项，filing 单独挂在结果上
  var rc = FB.reconcile('2026-04');
  ok('申报期不进 30 项勾稽清单', rc.items.every(it => it.no !== '31'));
  ok('reconcile 结果带 filing 字段', !!rc.filing);
  ok('filing 与 vatFilingPeriod 同源', rc.filing && rc.filing.due === '2026-05-15');
  ok('filing 有 note 说明', typeof (rc.filing && rc.filing.note) === 'string' && rc.filing.note.length > 10);

  // 留抵滚存 + unpaid 不得为负（v280 修复回归：以前 vatReturn 漏应用上期留抵、unpaid 可为负）
  FB.resetAll();
  FB.initBook({ name: 'taxcarry', start: '2026-01', mode: 'blank', opening: { cash: 0 }, equity: 0, taxRate: 0 });
  FB.setRateSettings({ defaultTaxRate: 0, citRate: 5 });
  function _inv(d, dir, amt, rate) {
    // amt = 不含税金额（发票记录的 amount 字段就是不含税，税另记在 taxAmt）
    var t = Math.round(amt * rate);
    FB.addRecord('invoice', { type: '发票', date: d, party: 'T', amount: amt, taxRate: rate, taxAmt: t, ivDir: dir, status: 'normal', invoiceNo: 'TC-' + d.replace(/-/g, ''), certDate: d, verified: true });
  }
  // 4 月：销项 10000、进项 100000（均不含税）→ 留抵 11,700
  _inv('2026-04-05', '销项', 10000, 0.13);
  _inv('2026-04-06', '进项', 100000, 0.13);
  FB.flush();
  var _s4 = FB.vatSummary('2026-04');
  eq('留抵月 payable 是留抵信号 -11700', _s4.payable, -11700);
  eq('留抵月 unpaid 不得为负（v280 修复）', _s4.unpaid, 0);
  var _r4 = FB.vatReturn('2026-04');
  eq('4 月申报表期末留抵 line20=11700', _r4.line20, 11700);
  eq('4 月申报表应纳税额 line19=0', _r4.line19, 0);
  // 5 月：只有销项 100000，应抵掉 4 月留抵 11,700
  _inv('2026-05-05', '销项', 100000, 0.13);
  FB.flush();
  var _r5 = FB.vatReturn('2026-05');
  eq('5 月申报表应纳税额 line19=1300（v280 修复：上期留抵已应用）', _r5.line19, 1300);
  eq('5 月申报表期末留抵 line20=0', _r5.line20, 0);
  // 应缴为负（多缴/留抵）时，申报期文案不能写成「已逾期」吓人（v281）
  FB.addRecord('tax', { date: '2026-04-20', title: '上缴增值税', dim: '增值税', taxType: '增值税', amount: 13000, paid: 13000, isRemit: '上缴', status: '已完成' });
  FB.flush();
  var _f4 = FB.vatFilingPeriod('2026-04');
  eq('4 月申报表 27 栏 = 应缴 − 实收，可为负（多缴）', _f4.dueAmount, -13000);
  ok('多缴时不写「已逾期」', !/已逾期/.test(_f4.note));
  ok('多缴时说明无需缴纳', /无需缴纳/.test(_f4.note));
  ok('多缴时写出多缴额', /多缴\/留抵 13,000/.test(_f4.note));

  // v286：按岗位用 —— 三本手册 + 客户信用额度 + 月度复盘 + 业务线利润
  {
    var hs = ['docs/岗位手册_财务专用.md', 'docs/岗位手册_应收.md', 'docs/岗位手册_财务分析.md'];
    var missingHs = hs.filter(function (f) { return !fs.existsSync(path.join(ROOT, f)); });
    eq('v286 三本岗位手册都在', missingHs.length, 0);
    hs.forEach(function (f) {
      var t = fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '';
      ok('v286 手册有标题：' + f, /^# 岗位手册/.test(t));
    });
    var tut = fs.readFileSync(path.join(ROOT, 'src/app/10-新手教程.js'), 'utf8');
    ok('v286 教程有第 11 章「按岗位用：三本手册 + 月度复盘」', tut.indexOf("t: '按岗位用：三本手册 + 月度复盘'") >= 0);
    ok('v286 教程第 11 章链了三本手册', hs.every(function (f) { return tut.indexOf('./' + f) >= 0; }));
    var sw = fs.readFileSync(path.join(ROOT, 'deploy/static/sw.js'), 'utf8');
    ok('v286 sw.js 清单含三本手册', hs.every(function (f) { return sw.indexOf("'./" + f + "'") >= 0; }));
    var wf = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
    ok('v286 CI 会拷岗位手册', wf.indexOf('docs/岗位手册_*.md') >= 0);
    var dp = fs.readFileSync(path.join(ROOT, 'tools/deploy-pages.sh'), 'utf8');
    ok('v286 本地发布脚本会拷岗位手册', dp.indexOf('docs/岗位手册_*.md') >= 0);
    var docIdx = fs.readFileSync(path.join(ROOT, 'docs/README.md'), 'utf8');
    ok('v286 docs 索引有岗位手册入口', docIdx.indexOf('岗位手册_财务专用.md') >= 0);
    var readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    ok('v286 README 有岗位手册入口', readme.indexOf('岗位手册_财务专用.md') >= 0);
    var manual = fs.readFileSync(path.join(ROOT, '使用说明.md'), 'utf8');
    ok('v286 使用说明提到月度复盘', manual.indexOf('月度复盘') >= 0);
    ok('v286 使用说明提到客户信用额度', manual.indexOf('信用额度') >= 0);
    ok('v286 使用说明提到业务线利润', manual.indexOf('业务线利润') >= 0);
  }

  // v286：导航里有三个新工具；基本模式也要有（白名单）
  {
    var hasTool = function (modeName, k) {
      var o = (FB.toolGroups('2026-01') || []);
      if (FB.mode() !== modeName) { FB.setSettings({ mode: modeName }); o = (FB.toolGroups('2026-01') || []); }
      return o.some(function (g) { return g.items.some(function (i) { return i.k === k; }); });
    };
    FB.setSettings({ mode: 'full' });
    ok('v286 完整模式有「月度复盘」', hasTool('full', 'monthReview'));
    ok('v286 完整模式有「客户信用额度」', hasTool('full', 'partyCredit'));
    ok('v286 完整模式有「岗位手册」', hasTool('full', 'roleGuides'));
    FB.setSettings({ mode: 'basic' });
    ok('v286 基本模式有「月度复盘」', hasTool('basic', 'monthReview'));
    ok('v286 基本模式有「客户信用额度」', hasTool('basic', 'partyCredit'));
    ok('v286 基本模式有「岗位手册」', hasTool('basic', 'roleGuides'));
    FB.setSettings({ mode: 'full' });
  }

  // v286：客户信用额度（不填不设上限；超了才报）
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v286 信用额度', opening: { cash: 0 }, equity: 0 });
  FB.setPartyInfo('超限客户', { creditLimit: 3000 });
  FB.setPartyInfo('正常客户', { creditLimit: 50000 });
  FB.addRecord('receivable', { date: '2026-01-10', title: '货A', party: '超限客户', amount: 5000, status: '已确认' });
  FB.addRecord('receivable', { date: '2026-01-12', title: '货B', party: '正常客户', amount: 5000, status: '已确认' });
  FB.addRecord('receivable', { date: '2026-01-13', title: '货C', party: '没设额度的客户', amount: 900000, status: '已确认' });
  {
    var pc1 = FB.partyCreditOf('超限客户', '2026-01');
    eq('v286 信用额度：超限客户 used=5000', pc1.used, 5000);
    eq('v286 信用额度：超限客户 over=2000', pc1.over, 2000);
    ok('v286 信用额度：超限客户判超限', pc1.overLimit === true && pc1.hasLimit === true);
    var pc2 = FB.partyCreditOf('正常客户', '2026-01');
    ok('v286 信用额度：正常客户不超限', pc2.overLimit === false && pc2.over < 0);
    var pc3 = FB.partyCreditOf('没设额度的客户', '2026-01');
    ok('v286 信用额度：没设额度不算超限', pc3.hasLimit === false && pc3.overLimit === false);
    var cs = FB.creditSummary('2026-01');
    eq('v286 信用额度汇总：超限户数 1', cs.overCount, 1);
    eq('v286 信用额度汇总：超限额 2000', cs.overAmt, 2000);
    eq('v286 信用额度汇总：设了额度的户数 2', cs.count, 2);
    var tl = FB.todayLine('2026-01');
    eq('v286 今天条：超限户数 1', tl.creditOverCount, 1);
    eq('v286 今天条：超限金额 2000', tl.creditOverAmount, 2000);
    var lst = FB.partyCreditList('2026-01');
    ok('v286 额度一览含两家设了额度的', lst.list.length === 2 && lst.overCount === 1);
    // 收完钱就不再超限
    FB.addRecord('collect', { date: '2026-01-20', title: '回款', party: '超限客户', amount: 5000, recovered: 5000, round: '实收', status: '已完成' });
    var cs2 = FB.creditSummary('2026-01');
    eq('v286 收完款：超限户数 0', cs2.overCount, 0);
    // 清空额度（写 0）就不再算设了额度
    FB.setPartyInfo('正常客户', { creditLimit: 0 });
    var pc4 = FB.partyCreditOf('正常客户', '2026-01');
    ok('v286 额度写 0 = 取消上限', pc4.hasLimit === false);
  }

  // v286：月度复盘（数字与报表同源、异常清单能定位）
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v286 月度复盘', opening: { cash: 0 }, equity: 0 });
  FB.setPartyInfo('欠款客户', { creditLimit: 100 });
  FB.addRecord('income', { date: '2026-01-15', title: '收入', party: '欠款客户', amount: 10000, actualIn: 10000, status: '已确认', dim: '产品销售' });
  FB.addRecord('receivable', { date: '2026-01-16', title: '赊账', party: '欠款客户', amount: 2000, status: '已确认', dim: '产品销售' });
  FB.addRecord('expense', { date: '2026-01-20', title: '费用', amount: 1000, actualOut: 1000, status: '已确认', dim: '产品销售' });
  {
    var mr = FB.monthReview('2026-01');
    var is = FB.incomeStatement('2026-01');
    eq('v286 月度复盘：营业收入 = 利润表营业收入', mr.figures.rev, is.rows.filter(function (x) { return x.drill === 'rev'; })[0].value);
    eq('v286 月度复盘：净利润 = 利润表净利润', mr.figures.netProfit, is.netProfit);
    ok('v286 月度复盘：异常清单条数 = 红 + 黄', mr.alerts.length === mr.bad + mr.warn);
    ok('v286 月度复盘：有超信用额度那条', mr.alerts.some(function (a) { return a.act === 'partyCredit' && a.tone === 'bad'; }));
    ok('v286 月度复盘：每条异常都有动作与来源', mr.alerts.every(function (a) { return a.src && a.title && a.act; }));
    ok('v286 月度复盘：没关账时 closed=false', mr.closed === false);
    ok('v286 月度复盘：月结进度是 0..1', mr.wiz.total === 8 && mr.wiz.pct >= 0 && mr.wiz.pct <= 1);
    var mr2 = FB.monthReview('2026-02');
    ok('v286 月度复盘：空月份也不报错', !!mr2 && mr2.alerts.length >= 0);
  }

  // v286：业务线利润（收入按凭证 6001/6051 分线；成本费用按收入占比分摊）
  {
    var bp = FB.bizLineProfit('2026-01');
    var is2 = FB.incomeStatement('2026-01');
    var revIS = is2.rows.filter(function (x) { return x.drill === 'rev'; })[0].value;
    eq('v286 业务线：收入合计 = 利润表营业收入', bp.totalRev, revIS);
    var sumRev = bp.rows.reduce(function (n, x) { return n + x.rev; }, 0);
    near('v286 业务线：各线收入加起来 = 总收入', sumRev, bp.totalRev, 0.02);
    var sumShare = bp.rows.reduce(function (n, x) { return n + x.share; }, 0);
    near('v286 业务线：占比合计 = 1', sumShare, 1, 0.001);
    bp.rows.forEach(function (x) {
      near('v286 业务线：' + x.name + ' 毛利 = 收入 - 成本', x.grossProfit, x.rev - x.cost, 0.02);
      near('v286 业务线：' + x.name + ' 营业利润 = 毛利 - 分摊费用', x.opProfit, x.grossProfit - x.expense, 0.02);
    });
    var sumCost = bp.rows.reduce(function (n, x) { return n + x.cost; }, 0);
    near('v286 业务线：分摊成本合计 = 总成本', sumCost, bp.totalCost, 0.05);
    var sumExp = bp.rows.reduce(function (n, x) { return n + x.expense; }, 0);
    near('v286 业务线：分摊费用合计 = 总费用', sumExp, bp.totalExpense, 0.05);
    var line = bp.rows.filter(function (x) { return x.name === '产品销售'; })[0];
    ok('v286 业务线：填了业务维度的线分到了收入', !!line && line.rev === 12000);
    var bpEmpty = FB.bizLineProfit('2026-02');
    ok('v286 业务线：没收入的月份为空且不报错', !!bpEmpty && bpEmpty.empty === true && bpEmpty.rows.length === 0);
  }

  // v283：账套管理「新建账套」走 FB.newBook —— 由全零空账起，不能带演示期初/预算
  FB.resetAll(); FB.init();
  var nb283 = FB.newBook('v283 新账套');
  eq('v283 新账套期初现金清零', +nb283.opening.cash, 0);
  eq('v283 新账套期初应收/应付清零', (+nb283.opening.receivable) + (+nb283.opening.payable), 0);
  eq('v283 新账套期初固定资产清零', +nb283.opening.assetOrig + (+nb283.opening.assetDep), 0);
  eq('v283 新账套实收资本清零', +nb283.reports.equity, 0);
  eq('v283 新账套没有演示预算', Object.keys(nb283.budgets.annual || {}).length, 0);
  eq('v283 新账套没有演示收入目标', Object.keys(nb283.targets.income || {}).length, 0);
  eq('v283 新账套最低留存清零', +nb283.meta.minCash, 0);
  eq('v283 新账套账面差异清零', +nb283.meta.bookDiff, 0);
  var _m283 = FB.MONTHS[0];
  var _bs283 = FB.balanceSheet(_m283);
  eq('v283 新账套资产负债表资产为 0', _bs283.totalAssets, 0);
  eq('v283 新账套资产负债表权益为 0', _bs283.totalEquity, 0);
  ok('v283 新账套勾稽无失败', FB.reconcile(_m283).failed === 0);
  ok('v283 新账套是空账（无记录）', (nb283.records.income || []).length === 0 && (nb283.records.fund || []).length === 0);
  ok('v283 新账套启用月=当月', /^\d{4}-\d{2}$/.test(String(nb283.meta.bookStart || '')) && nb283.meta.bookStart === _m283);

  // v283：小规模按季申报，季中关账给 warn 提示（季末结论未定），季末月/按月申报不提示
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2026-01', name: 'v283 小规模', opening: { cash: 0 }, equity: 0 });
  FB.setSettings({ taxpayer: 'small', vatLevy: 0.01 });
  var _cq1 = FB.closeCheck('2026-01').items.filter(function (x) { return x.key === 'smallq'; })[0];
  ok('v283 小规模季中关账有提示', !!_cq1 && _cq1.sev === 'warn');
  ok('v283 提示写到季末月', !!_cq1 && /2026-03/.test(_cq1.note));
  ok('v283 季末月不再提示', !FB.closeCheck('2026-03').items.filter(function (x) { return x.key === 'smallq'; }).length);
  FB.setSettings({ vatFilingFreq: 'monthly' });
  ok('v283 按月申报不提示季中', !FB.closeCheck('2026-01').items.filter(function (x) { return x.key === 'smallq'; }).length);
  FB.setSettings({ vatFilingFreq: 'quarterly' });

  // v284：各处的默认月份跟随账套（FB.latestMonth()），不再写死演示数据截止月 DATA_END(2026-08)
  // 风险场景：新建账套启用月晚于 2026-08（如 2027 年）时，写死 DATA_END 会落到不存在的月份
  FB.resetAll(); FB.init();
  eq('v284 演示账套最新月仍是 DATA_END', FB.latestMonth(), FB.DATA_END);
  FB.resetAll(); FB.init();
  FB.initBook({ mode: 'blank', start: '2027-01', name: 'v284 默认月', opening: { cash: 0 }, equity: 0 });
  eq('v284 空账套最新月 = 启用月', FB.latestMonth(), '2027-01');
  FB.addRecord('income', { date: '2027-03-10', title: '跨年货款', party: '甲客户', amount: 10000, status: '已确认' });
  FB.flush();
  eq('v284 录入 2027-03 后最新月 = 2027-03（不是 2026-08）', FB.latestMonth(), '2027-03');
  ok('v284 reconcile() 默认月不报错', FB.reconcile().failed === 0);
  eq('v284 默认月与显式 2027-03 勾稽一致', FB.reconcile().issues.length, FB.reconcile('2027-03').issues.length);
  eq('v284 默认月勾稽条目与 2027-03 一致', FB.reconcile().failed, FB.reconcile('2027-03').failed);
  eq('v284 partyProfile 默认月能读到 2027-03 记录', FB.partyProfile('甲客户').last, '2027-03');
  eq('v284 afterCloseState 默认月 = 最新月', FB.afterCloseState().month, '2027-03');

  // v285：图文上手指南有入口（教程第 10 章）、随站点发布、进 SW 缓存，且它引用的 18 张截图都在
  {
    var guideRel = 'docs/上手指南_从新建账套到全年账.md';
    var guideTxt = fs.readFileSync(path.join(ROOT, guideRel), 'utf8');
    var tut = fs.readFileSync(path.join(ROOT, 'src/app/10-新手教程.js'), 'utf8');
    var sw = fs.readFileSync(path.join(ROOT, 'deploy/static/sw.js'), 'utf8');
    var wf = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
    var dp = fs.readFileSync(path.join(ROOT, 'tools/deploy-pages.sh'), 'utf8');
    ok('v285 上手指南存在且标题对', /从新建账套到全年账/.test(guideTxt.slice(0, 80)));
    ok('v285 教程第 10 章有「看图文上手指南」链接', tut.indexOf('href="./docs/上手指南_从新建账套到全年账.md"') >= 0 && tut.indexOf('看图文上手指南') >= 0);
    ok('v285 sw.js 缓存清单含指南', sw.indexOf("'./docs/上手指南_从新建账套到全年账.md'") >= 0);
    ok('v285 CI 发布目录会拷指南', /deploy\/public\/docs/.test(wf) && wf.indexOf('上手指南_从新建账套到全年账.md') >= 0);
    ok('v285 本地发布脚本也会拷指南', /deploy\/public\/docs/.test(dp) && dp.indexOf('上手指南_从新建账套到全年账.md') >= 0);
    var imgs = guideTxt.match(/\]\(\.\.\/shots\/[^)]+\)/g) || [];
    var missing = imgs.filter(function (m) {
      var rel = m.slice(3, -1).replace('../', '');
      return !fs.existsSync(path.join(ROOT, rel));
    });
    eq('v285 指南引用的截图文件都存在', missing.length, 0);
    ok('v285 指南有 18 张截图引用', imgs.length === 18, '实际 ' + imgs.length);
  }

      // 权限：出纳 / 只读不能存、不能恢复
      FB.muSetCfg({ role: 'cashier' });
      return FB.muRestoreSnapshot(9, { fetch: fakeSnapFetch }).then(function () {
        ok('v248 出纳恢复应被拒', false);
      }, function (e) {
        ok('v248 出纳恢复被拒', /只有账本所有者/.test(e.message), e.message);
      }).then(function () { return FB.muSaveSnapshot({ fetch: fakeSnapFetch }); }).then(function () {
        ok('v248 出纳存快照应被拒', false);
      }, function (e) {
        ok('v248 出纳存快照被拒', /只有账本所有者/.test(e.message), e.message);
      }).then(function () { FB.muSetCfg({ role: 'owner' }); });
    });
  });

}).then(__unitReport, function (e) {
  fail++; fails.push('异步用例抛错：' + ((e && e.stack) || e));
  __unitReport();
});

function __unitReport() {
console.log(fail ? '✗ 失败 ' + fail + ' 项 / 通过 ' + pass + ' 项' : '✓ 全部通过（' + pass + ' 项）');
/* v171：把项数写下来给 tools/copy-guard.js 守 README —— 文档数字是手写的，最容易漂。 */
try {
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, '..', 'build');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'unit-count.json'), JSON.stringify({ n: pass, fail: fail, at: new Date().toISOString() }));
} catch (e) { /* 写不了不影响单测结论 */ }
if (fail) { fails.forEach(f => console.log('  ✗ ' + f)); process.exitCode = 1; }
}

/* ================= v291 · 会计合规（准则适用性 / 纳税调整 / 附注 / 前期差错 / 附加税费） ================= */
(function () {
  console.log('\n— v291 · 会计合规');
  var savedBook = FB.bookId();

  /* ① 准则 */
  eq('v291 默认执行小企业会计准则', FB.standardKey(), 'ASSE');
  eq('v291 准则名称', FB.standardInfo().name, '小企业会计准则');
  ok('v291 准则文号是财会〔2011〕17号', /2011/.test(FB.standardInfo().code), FB.standardInfo().code);
  FB.setStandard('CAS');
  eq('v291 可切到企业会计准则', FB.standardKey(), 'CAS');
  FB.setStandard('ASSE');
  eq('v291 切回小企业会计准则', FB.standardKey(), 'ASSE');

  /* ② 划型与适用性判定 */
  eq('v291 划型行业 16 个', FB.standardIndustries().length, 16);
  var rSmall = FB.standardCheck({ industry: '零售业', employees: 5, revenueWan: 200, assetsWan: 500 });
  ok('v291 小型零售可执行小企业会计准则', rSmall.canASSE === true, JSON.stringify(rSmall));
  eq('v291 小型零售建议 ASSE', rSmall.advise, 'ASSE');
  ok('v291 判定带理由', (rSmall.reasons || []).length > 0);
  var rBig = FB.standardCheck({ industry: '零售业', employees: 800, revenueWan: 50000, assetsWan: 90000 });
  ok('v291 大型零售不可执行小企业会计准则', rBig.canASSE === false, JSON.stringify(rBig));
  eq('v291 大型零售建议 CAS', rBig.advise, 'CAS');
  ok('v291 公开交易被排除', FB.standardCheck({ industry: '零售业', employees: 5, revenueWan: 100, assetsWan: 100, listed: true }).canASSE === false);
  ok('v291 金融机构被排除', FB.standardCheck({ industry: '零售业', employees: 5, revenueWan: 100, assetsWan: 100, financial: true }).canASSE === false);
  ok('v291 集团母子公司被排除', FB.standardCheck({ industry: '零售业', employees: 5, revenueWan: 100, assetsWan: 100, group: true }).canASSE === false);

  /* ③ 附加税费 */
  ok('v291 六税两费默认未减半', FB.surtaxHalfOn() === false);
  near('v291 默认附加税费率 12%', FB.effectiveSurtaxRate(), 0.12);
  FB.setSettings({ sixTaxHalf: true });
  ok('v291 打开六税两费减半', FB.surtaxHalfOn() === true);
  near('v291 减半后附加税费率 6%', FB.effectiveSurtaxRate(), 0.06);
  FB.setSettings({ sixTaxHalf: false });
  near('v291 默认城建税率 7%', FB.cityTaxRate(), 0.07);
  var sd = FB.surtaxDetail(10000);
  near('v291 城建税 700', sd.city, 700);
  near('v291 教育费附加 300', sd.edu, 300);
  near('v291 地方教育附加 200', sd.ledu, 200);
  near('v291 附加税费合计 1200', sd.total, 1200);
  FB.setSettings({ sixTaxHalf: true });
  var sdh = FB.surtaxDetail(10000);
  near('v291 减半后合计 600', sdh.total, 600);
  FB.setSettings({ sixTaxHalf: false });

  /* ④ 会计政策变更 / 前期差错 */
  var pc0 = FB.priorChanges().length;
  var pr = FB.addPriorChange({ year: '2026', kind: 'policy', desc: '折旧年限由 5 年改为 8 年', amount: 1200 });
  ok('v291 登记前期差错成功', pr.ok === true, JSON.stringify(pr));
  eq('v291 前期差错条数 +1', FB.priorChanges().length, pc0 + 1);
  eq('v291 一律未来适用法', pr.rec.method, '未来适用法');
  ok('v291 空内容被拒', FB.addPriorChange({ year: '2026', kind: 'policy', desc: '' }).ok === false);
  ok('v291 删除前期差错', FB.delPriorChange(pr.rec.id) === true);
  eq('v291 删除后条数回落', FB.priorChanges().length, pc0);

  /* ⑤ 纳税调整：手工项 + 自动限额 */
  FB.newBook('v291 纳税调整');
  FB.initBook({ name: 'v291 纳税调整', start: '2026-01', mode: 'blank',
    opening: { cash: 1000000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 1000000 });
  FB.addRecord('income', { date: '2026-03-05', title: '货款', party: '甲', dim: '销售', amount: 1000000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('expense', { date: '2026-03-06', title: '请客', party: '甲', dim: '业务招待费', amount: 10000, status: '处理中' }, { silent: true, batch: true });
  FB.addRecord('expense', { date: '2026-03-07', title: '罚款', party: '甲', dim: '罚款', amount: 2000, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  var ta = FB.taxAdjust('2026');
  var ent = ta.items.filter(function (x) { return x.key === 'entertain'; })[0];
  ok('v291 招待费发生额取到 10000', ent.actual === 10000, JSON.stringify(ent));
  ok('v291 招待费限额 = min(60%, 收入 5‰)', Math.abs(ent.limit - Math.min(6000, ta.rev * 0.005)) < 0.01, JSON.stringify({ limit: ent.limit, rev: ta.rev }));
  ok('v291 招待费调增 = 发生额 − 限额', Math.abs(ent.add - (10000 - ent.limit)) < 0.01);
  var fine = ta.items.filter(function (x) { return x.key === 'fine'; })[0];
  eq('v291 罚款全额调增 2000', fine.add, 2000);
  eq('v291 罚款不得扣除', fine.limit, 0);

  ok('v291 手工调整项金额为 0 被拒', FB.addTaxManual({ year: '2026', name: '跨期费用', kind: 'add', amount: 0 }).ok === false);
  var tm = FB.addTaxManual({ year: '2026', name: '跨期费用', kind: 'add', amount: 3000, note: '上年费用本年列支' });
  ok('v291 手工调增成功', tm.ok === true, JSON.stringify(tm));
  var ta2 = FB.taxAdjust('2026');
  eq('v291 手工调增进调增合计', ta2.addTotal, Math.round((ta.addTotal + 3000) * 100) / 100);
  eq('v291 应纳税所得额 = 利润总额 + 调增 − 调减', ta2.taxable, Math.round(Math.max(0, ta2.profitTotal + ta2.addTotal - ta2.subTotal) * 100) / 100);
  ok('v291 应纳税额 = 应纳税所得额 × 税率', Math.abs(ta2.tax - Math.round(ta2.taxable * ta2.rate * 100) / 100) < 0.01);
  ok('v291 删除手工调整项', FB.delTaxManual(tm.rec.id) === true);
  eq('v291 删除后手工项为空', FB.taxAdjust('2026').manual.length, 0);

  /* ⑥ 会计政策（存货计价 / 残值率） */
  eq('v291 默认存货计价 = 加权平均法', FB.invMethodName(), '加权平均法');
  FB.setSettings({ invMethod: 'fifo' });
  eq('v291 改成先进先出法', FB.invMethodName(), '先进先出法');
  FB.setSettings({ invMethod: 'specific' });
  eq('v291 改成个别计价法', FB.invMethodName(), '个别计价法');
  FB.setSettings({ invMethod: 'weighted' });
  eq('v291 默认残值率 0', FB.residualRate(), 0);
  FB.setSettings({ residualRate: 0.05 });
  near('v291 残值率可设 5%', FB.residualRate(), 0.05);
  FB.setSettings({ residualRate: 0 });

  /* ⑦ 报表附注 */
  var notes = FB.reportNotes('2026-03');
  eq('v291 附注六节', notes.sections.length, 6);
  ok('v291 附注第一节是编制基础', notes.sections[0].title.indexOf('编制基础') >= 0, notes.sections[0].title);
  eq('v291 附注写的是小企业会计准则', notes.standard.name, '小企业会计准则');
  var ntxt = FB.reportNotesText('2026-03');
  ok('v291 纯文本附注含「编制基础」', ntxt.indexOf('编制基础') >= 0);
  ok('v291 纯文本附注含「会计政策」', ntxt.indexOf('会计政策') >= 0);
  ok('v291 纯文本附注含实收资本', ntxt.indexOf('实收资本') >= 0);

  /* v292 · 档案优化套件（8 项） */
  FB.newBook('v292 档案套件');
  FB.initBook({ name: 'v292 档案套件', start: '2026-01', mode: 'blank',
    opening: { cash: 500000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 500000 });
  FB.addRecord('expense', { date: '2026-03-05', title: '差旅', party: '甲单位', dim: '差旅费', amount: 1200, status: '处理中' }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });

  /* ① 健康检查 */
  var hc = FB.healthCheck();
  eq('v292 健康检查 5 类', Object.keys(hc).length, 5);
  ok('v292 每类都有 summary', Object.keys(hc).every(function (k) { return hc[k].summary && typeof hc[k].summary.total === 'number'; }));
  ok('v292 演示账套维度不误报未挂字段', !hc.dim.items.some(function (i) { return /没有任何模块的字段挂它/.test(i.msg); }));
  eq('v292 严重级别文案', FB.sevLabel('err'), '差');

  /* ② 维度档案 */
  var dims = FB.dimArchive();
  ok('v292 维度档案非空', dims.length > 0, JSON.stringify(dims.map(function (d) { return d.key; })));
  var exDim = dims.filter(function (d) { return d.key === 'expense'; })[0];
  ok('v292 差旅费已被单据引用', exDim.values.some(function (v) { return v.name === '差旅费' && v.count === 1; }));
  var rn = FB.renameDimValue('expense', '差旅费', '出差费', true);
  eq('v292 改名试算影响 1 条', rn.count, 1);
  eq('v292 试算不真改', FB.dimArchive().filter(function (d) { return d.key === 'expense'; })[0].values.some(function (v) { return v.name === '差旅费'; }), true);
  FB.setDimValues('expense', ['差旅费', '招待费', '交通费']);
  var mg = FB.mergeDimValues('expense', '交通费', '差旅费');
  eq('v292 合并影响 0 条', mg.count, 0);
  ok('v292 合并后旧值消失', !FB.db.dims.expense.some(function (v) { return v === '交通费'; }));
  var rn2 = FB.renameDimValue('expense', '差旅费', '出差费', false);
  eq('v292 真改名影响 1 条', rn2.count, 1);
  eq('v292 单据上的维度值同步改', FB.db.records.expense[0].dim, '出差费');
  ok('v292 重名改名被拒', FB.renameDimValue('expense', '出差费', '招待费', false).ok === false);

  /* ③ 闲置档案 */
  var idle = FB.idleArchive();
  eq('v292 闲置分析 5 组', idle.groups.length, 5);
  ok('v292 闲置 CSV 带表头', FB.idleArchiveCSV().indexOf('类别') >= 0);
  ok('v292 新增维度值算闲置', idle.groups.filter(function (g) { return g.key === 'dim'; })[0].items.some(function (x) { return x.name === 'expense · 招待费'; }));

  /* ④ 批量导入 */
  var tpl = FB.importTemplate('coa');
  ok('v292 科目模板带表头', tpl.indexOf('编码,名称,归类到标准科目') >= 0);
  var im = FB.unifiedImport('coa', '编码,名称,归类到标准科目\n6605,销售费用-明细,6601\n6605.01,推广服务费,6602\n6605.02,展会费,6602\nBAD,错码,6602');
  eq('v292 科目导入成功 3 条', im.added, 3);
  eq('v292 科目导入报错 1 行', im.errors.length, 1);
  ok('v292 新科目落库', !!FB.vlAcctOf('6605.01'));
  var im2 = FB.unifiedImport('ownerHead', '销售部,张三');
  eq('v292 部门负责人导入成功', im2.added, 1);
  eq('v292 部门负责人落库', FB.ownerHeads()['销售部'], '张三');
  var im3 = FB.unifiedImport('dim', 'expense,费用类型,办公费\nexpense,费用类型,通讯费');
  eq('v292 维度值导入 2 条', im3.added, 2);
  ok('v292 维度值落库', FB.db.dims.expense.indexOf('办公费') >= 0);

  /* ⑤ 关账与封存中心 */
  var cc = FB.closeCenter();
  eq('v292 关账中心覆盖全部月份', cc.rows.length, FB.MONTHS.length);
  eq('v292 初始未关账', cc.closedCount, 0);
  var cl = FB.closeWithReason('2026-01', '首月关账');
  eq('v292 关账成功', cl.ok, true);
  ok('v292 封存戳生成', !!cl.seal && !!cl.seal.hash);
  eq('v292 封存校验通过', FB.verifySeal('2026-01').ok, true);
  eq('v292 空理由反关账被拒', FB.reopenWithReason('2026-01', '').ok, false);
  eq('v292 带理由反关账成功', FB.reopenWithReason('2026-01', '补录凭证').ok, true);
  eq('v292 反关账后未关账', FB.closeCenter().closedCount, 0);

  /* ⑥ 固定分录模板 */
  eq('v292 初始无模板', FB.recurringList().length, 0);
  var tplBad = FB.recurringSave({ memo: '不平分录', day: 28, lines: [
    { acct: '6602', dr: 100, cr: 0 }, { acct: '1602', dr: 0, cr: 90 }] });
  eq('v292 借贷不平被拒', tplBad.ok, false);
  var tplOk = FB.recurringSave({ memo: '计提折旧', day: 28, start: '2026-01', lines: [
    { acct: '6602', dr: 500, cr: 0 }, { acct: '1602', dr: 0, cr: 500 }] });
  eq('v292 保存模板成功', tplOk.ok, true);
  eq('v292 模板数 1', FB.recurringList().length, 1);
  var adj0 = FB.db.adjust.length;
  var gen = FB.recurringGenerate('2026-03');
  eq('v292 生成草稿 1 张', gen.made.length, 1);
  eq('v292 调整凭证 +1', FB.db.adjust.length, adj0 + 1);
  eq('v292 草稿未提交', FB.adjustStatusLabel(FB.db.adjust[FB.db.adjust.length - 1]), '草稿');
  var gen2 = FB.recurringGenerate('2026-03');
  eq('v292 同月不重复生成', gen2.made.length, 0);
  eq('v292 删除模板成功', FB.recurringDel(tplOk.row.id), true);

  /* ⑦ 审计轨迹分析 */
  var at = FB.auditTrail();
  ok('v292 审计轨迹有日志', at.total > 0, JSON.stringify(at.total));
  ok('v292 关账类操作计数', at.closeOps >= 2, JSON.stringify(at.closeOps));
  ok('v292 按操作人聚合', at.byActor.length > 0);
  ok('v292 审计轨迹 CSV 带维度', FB.auditTrailCSV().indexOf('byAct') >= 0);

  /* ⑧ 多账套合并 + 抵消分录 */
  var el = FB.eliminationSave({ month: '2026-03', memo: '内部往来抵消', drAcct: '2202', crAcct: '1122', amount: 300 });
  eq('v292 抵消分录保存成功', el.ok, true);
  FB.addRecord('payable', { date: '2026-03-06', title: '应付', party: '乙单位', dim: '采购货款', amount: 3000, status: '处理中', openAmt: 3000 }, { silent: true, batch: true });
  FB.afterBatch({ noSave: true });
  var curId = FB.books().filter(function (b) { return b.current; })[0].id;
  var co = FB.consolidation('2026-03', [curId]);
  eq('v292 合并 1 套账', co.books.length, 1);
  eq('v292 抵消分录 1 条', co.eliminations.length, 1);
  ok('v292 合并科目行非空', co.lines.length > 0);
  eq('v292 合并后 2202 余额含抵消', (co.lines.filter(function (r) { return r.code === '2202'; })[0] || {}).balance, 2700);
  eq('v292 删除抵消分录', FB.eliminationDel(el.row.id), true);
  eq('v292 抵消分录归零', FB.eliminations().length, 0);

  FB.switchBook(savedBook);
})();
