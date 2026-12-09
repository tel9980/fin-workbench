#!/usr/bin/env node
/* v88 场景验证 · 税点另收不冲货款 + 税费台账 + 收钱别记成新开单
 * 用法：node tools/scene-v88.js
 * 用模拟数据把「指南 5.3 / 4.2.1」那几条跑一遍，看账最后变成什么样。 */
'use strict';
const path = require('path');
const fs = require('fs');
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
ctx.document = {
  addEventListener() { }, createElement: () => ({ style: {}, setAttribute() { }, appendChild() { } }),
  body: { appendChild() { } }, querySelector: () => null, querySelectorAll: () => []
};
ctx.navigator = { userAgent: 'node' };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/core.js'), 'utf8'), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) { if (cond) pass++; else { fail++; fails.push(name + (extra ? '  → ' + extra : '')); } }
function eq(name, a, b) { ok(name, a === b, 'got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); }
function near(name, a, b, tol) { ok(name, Math.abs(a - b) <= (tol == null ? 0.01 : tol), 'got ' + a + ' want ' + b); }
function group(t) { console.log('\n— ' + t); }

FB.init();

/* =============== 场景一：客户还钱，税点另给（指南 5.3） ===============
   华东商贸欠 11300 货款（含税 13%）。
   客户把税钱一起打过来：货款 11300 + 税点 1300 = 到账 12600。
   期望：应收清零、没有多出来的预收、税费台账「另外收」1300。 */
group('场景一 · 税点另收不冲货款');
FB.initBook({ mode: 'blank', start: '2026-01', name: 'v88 税点',
  opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
{
  const AR = FB.addRecord('receivable', {
    date: '2026-01-05', title: '1月货款（含税13%）', party: '华东商贸', amount: 11300, status: '处理中'
  });
  near('建账：应收 11300', FB.balanceOf('receivable', '2026-01'), 11300);

  const pv = FB.settlePreview(12600, '华东商贸', '2026-01');
  near('裸总额 12600 会冲掉 11300、余 1300 挂账', pv.total, 11300);
  near('……余款 1300（这就是会变成预收的那笔）', pv.leftover, 1300);

  const base = FB.settleBaseOf({ amount: 12600, taxExtra: 1300 }, 'amount');
  near('扣掉税点后拿去冲单的钱 = 11300', base, 11300);
  const base2 = FB.settleBaseOf({ amount: 12600, taxExtra: 1300, taxExtraNotOffset: '并入货款' }, 'amount');
  near('勾「并入货款」时不扣 = 12600', base2, 12600);

  const c = FB.addRecord('collect', {
    date: '2026-01-15', title: '收到华东商贸货款', party: '华东商贸',
    amount: 12600, recovered: 12600, ticket: '有票', taxExtra: 1300, status: '已完成'
  });
  near('收款单实际冲掉 11300（税点没冲）', c.settled, 11300);
  near('冲完应收清零', FB.balanceOf('receivable', '2026-01'), 0);
  eq('只冲了 1 张单', (c.applied || []).length, 1);
  eq('没有把 1300 记成预收', FB.db.records.receivable.filter(r => r.id === AR.id)[0].openAmt, 0);

  const tl = FB.taxLedger('2026-01');
  near('税费台账：另外收 1300', tl.received, 1300);
  near('另外付 0', tl.paid, 0);
  near('已上缴 0', tl.remitted, 0);
  near('手上压着 1300', tl.holding, 1300);
}

/* =============== 场景二：交税记「上缴」，只动现金不动利润 =============== */
group('场景二 · 上缴税金');
{
  const profit0 = FB.incomeStatement('2026-01').netProfit;
  const cash0 = FB.balanceOf('fund', '2026-01');
  const t = FB.addRecord('tax', {
    date: '2026-01-20', title: '缴1月增值税', taxType: '增值税', taxAmt: 900, isRemit: '上缴', status: '已完成'
  });
  near('上缴 900 后手上压着 = 1300 - 900 = 400', FB.taxLedger('2026-01').holding, 400);
  near('现金少了 900（自动生成一条流出）', FB.balanceOf('fund', '2026-01') - cash0, -900);
  const profit1 = FB.incomeStatement('2026-01').netProfit;
  near('利润不再被砍一刀（上缴不动利润）', profit1, profit0);
  const flow = (FB.db.records.fund || []).filter(f => f.source === 'tax' && f.sourceId === t.id);
  eq('缴税流水 1 条', flow.length, 1);
  eq('流水方向是流出', flow[0].direction, '流出');
  near('流水金额 = 税单 900', flow[0].amount, 900);

  const rc = FB.reconcile('2026-01');
  const it26 = (rc.items || []).filter(x => x.no === '26')[0];
  ok('勾稽第 26 项存在', !!it26);
  ok('勾稽第 26 项通过', it26 && it26.ok, it26 && it26.note);

  FB.deleteRecord('tax', t.id);
  eq('删掉税单，缴税流水一并摘掉',
    (FB.db.records.fund || []).filter(f => f.source === 'tax' && f.sourceId === t.id).length, 0);
  near('现金回到 0', FB.balanceOf('fund', '2026-01'), cash0);
  near('手上压着回到 1300', FB.taxLedger('2026-01').holding, 1300);
}

/* =============== 场景三：税点另付给供应商 =============== */
group('场景三 · 税点另付');
{
  FB.addRecord('payable', {
    date: '2026-01-08', title: '采购钢板', party: '宏远五金', supplier: '宏远五金',
    amount: 10000, openAmt: 10000, status: '处理中'
  });
  const p = FB.addRecord('payable', {
    date: '2026-01-25', title: '付宏远五金货款', party: '宏远五金', supplier: '宏远五金',
    amount: 11300, paid: 11300, taxExtra: 1300, status: '已完成'
  });
  near('付款冲掉 10000（1300 税点不冲应付）', p.settled, 10000);
  near('应付清零', FB.balanceOf('payable', '2026-01'), 0);
  near('税费台账：另外付 1300', FB.taxLedger('2026-01').paid, 1300);
  near('手上压着 = 1300 - 1300 = 0', FB.taxLedger('2026-01').holding, 0);
}

/* =============== 场景四：收钱别记成新开单（指南 4.2.1） =============== */
group('场景四 · 收钱别记成新开单护栏');
{
  FB.addRecord('receivable', {
    date: '2026-02-03', title: '2月货款', party: '张老板', amount: 5000, status: '处理中'
  });
  const g1 = FB.newReceiptGuard('receivable', { party: '张老板', amount: 5000 });
  ok('同客户同金额 → 拦住问一句', !!g1);
  eq('提示里带出那张未结单', g1 && g1.hits.length, 1);
  near('欠款数带出来 5000', g1 && g1.hits[0].open, 5000);

  const g2 = FB.newReceiptGuard('receivable', { party: '张老板', amount: 4872 });
  ok('差 128（像抹零）→ 也拦', !!g2, g2 && g2.hits[0].diff);

  const g3 = FB.newReceiptGuard('receivable', { party: '张老板', amount: 8800 });
  ok('差得太远 → 不拦', !g3);

  const g4 = FB.newReceiptGuard('receivable', { party: '李老板', amount: 5000 });
  ok('换个客户 → 不拦', !g4);

  const g5 = FB.newReceiptGuard('income', { customer: '张老板', amount: 5000 });
  ok('收入单也拦（同一类错）', !!g5);

  ok('付款方向不拦', !FB.newReceiptGuard('payable', { party: '张老板', amount: 5000 }));
}

/* =============== 场景五：勾稽 26 项防呆 =============== */
group('场景五 · 勾稽第 26 项防呆');
{
  FB.initBook({ mode: 'blank', start: '2026-03', name: 'v88 防呆',
    opening: { cash: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, equity: 0 });
  FB.addRecord('collect', {
    date: '2026-03-10', title: '收款', party: '华东商贸', amount: 1000, recovered: 1000, taxExtra: 1500, status: '已完成'
  });
  const rc = FB.reconcile('2026-03');
  const it = (rc.items || []).filter(x => x.no === '26')[0];
  ok('税点大于这笔钱 → 第 26 项报错', it && !it.ok, it && it.note);
}

console.log('\n' + (fail === 0 ? '✅ 全部通过' : '❌ 有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { fails.forEach(f => console.log('  · ' + f)); process.exit(1); }
