#!/usr/bin/env node
/* 财务工作台 · 模拟数据随机体检（v177）
 *
 * 干什么：给每个账套随机塞/改/删几十步单据，每一步都验一遍「账不能散」的硬不变量。
 *   硬不变量（全都在本文件里自己算，不只看 reconcile 的结论）：
 *     1 利润表：毛利 / 营业利润 / 利润总额 / 净利润 / 期间费用 五条算术恒等
 *     2 利润表 ↔ 税务模块：税金及附加 = taxSplit.sur、所得税 = taxSplit.cit
 *     3 资产负债表：资产 = 负债 + 权益（balanced）
 *     4 现金流量表：三段和 = 净增加额（unfiled 必须 0）、期末现金 = 资金余额
 *     5 月份口径：同一月份传 'YYYY-MM' 与 'YYYY-MM-DD' 的报表数值叶子逐位相等
 *     6 区间 = 逐月之和（incomeStatementRange / cashFlowRange），区间传完整日期也一样
 *     7 记分牌上没有 NaN / Infinity
 *     8 save(true) → reload() 前后数值逐位一致（落盘不丢精度）
 *     9 关账：closeMonth 后 addRecord/updateRecord 必须被拦（null/false），开账后恢复
 *
 * 另外（只统计不判失败）：reconcile 里的「fail 项」出现次数按项号汇总，供人工看有没有
 *   数据本身该报的差（作废旧流水没跟着改实收之类，本来就是要报给用户看的）。
 *
 * 用法：
 *   node tools/sim-data.js                     # 24 个账套 × 30 步
 *   node tools/sim-data.js --books 10 --ops 40
 *   node tools/sim-data.js --seed 7 --ops 60 --verbose
 * 失败即退出码 1，并打印 seed / 步号 / 操作 / 哪条不变量。重跑同一个 seed 可复现。
 */
'use strict';
const vm = require('vm');
const fs = require('fs');
const path = require('path');

function argNum(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  if (v == null || v.startsWith('--')) return dflt;
  const n = Number(v);
  return isFinite(n) && n >= 0 ? n : dflt;
}
const OPT = {
  books: argNum('books', 24),
  ops: argNum('ops', 30),
  /* v192：不给 --seed 就随机 —— 固定种子跑一万遍也只覆盖同一批状态；
     随机后每跑一次都是新账套，失败了打印 seed 可复现。要固定可传 --seed 或 SIM_SEED。 */
  seed: (function () {
    if (process.argv.indexOf('--seed') >= 0) return argNum('seed', 0);
    const ev = Number(process.env.SIM_SEED);
    if (process.env.SIM_SEED && isFinite(ev) && ev >= 0) return ev;
    return Math.floor(Math.random() * 100000000);
  })(),
  verbose: process.argv.includes('--verbose'),
};

/* ---------- 加载核心（同 tools/unit.js：真源码 + 假 localStorage） ---------- */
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
vm.runInContext(require('./src-join').core(), ctx, { filename: 'core.js' });
const FB = ctx.window.FB;
FB.init();

/* ---------- 小型随机数（mulberry32，确定性） ---------- */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function Rng(seed) {
  const next = mulberry32(seed >>> 0);
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: a => a[Math.floor(next() * a.length)],
    chance: p => next() < p,
    money: () => Math.round((100 + next() * next() * 400000) * 100) / 100
  };
}

/* ---------- 断言 + 记分 ---------- */
let checks = 0;
const fails = [];
let stopAll = false;
const MAX_REPORT = 12;
let tagNow = '';
function bad(msg) {
  const line = tagNow + ' · ' + msg;
  fails.push(line);
  if (fails.length <= MAX_REPORT) console.log('\n  ✗ ' + line);
  if (fails.length >= MAX_REPORT) stopAll = true;
}
function near(name, got, want, tol) {
  checks++;
  const t = tol == null ? 0.011 : tol;
  if (!isFinite(got) || !isFinite(want) || Math.abs(got - want) > t) {
    bad(name + '  got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want) + '（差 ' + (isFinite(got) && isFinite(want) ? Math.round((got - want) * 100) / 100 : 'NaN') + '）');
  }
}
function _cut(v) {
  /* v278：快照（整月报表签名，动辄上万字符）比对失败时不再把整串灌进日志 ——
     以前一次失败就打 12KB，人眼看着全是数字，看不出差在哪。截到 400 字，
     要完整值就设 SIM_DBG=1 走 applyUndo 里的字段级 diff。 */
  if (typeof v === 'string' && v.length > 400) return v.slice(0, 400) + '…（共 ' + v.length + ' 字符）';
  return v;
}
function eq(name, got, want) {
  checks++;
  if (got !== want) bad(name + '  got ' + JSON.stringify(_cut(got)) + ' want ' + JSON.stringify(_cut(want)));
}
function ok(name, cond, extra) {
  checks++;
  if (!cond) bad(name + (extra ? '  ' + extra : ''));
}
/* 数值叶子签名：只收数字（字符串里的 month/from/to/label 不参与比较），且路径排序 */
function sigOf(o) {
  const out = [];
  (function walk(v, p) {
    if (typeof v === 'number') { out.push(p + ':' + (isFinite(v) ? v : String(v))); return; }
    if (v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) walk(v[i], p + '[' + i + ']'); return; }
    Object.keys(v).sort().forEach(k => walk(v[k], p ? p + '.' + k : k));
  })(o, '');
  return out.join('|');
}
function nanCount(o, pathStr, acc) {
  acc = acc || [];
  (function walk(v, p) {
    if (typeof v === 'number') { if (!isFinite(v)) acc.push(p + '=' + String(v)); return; }
    if (v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, p + '[' + i + ']')); return; }
    Object.keys(v).forEach(k => walk(v[k], p ? p + '.' + k : k));
  })(o, pathStr || '');
  return acc;
}

/* ---------- 不变量 1-4：逐月恒等（每次都跑） ---------- */
const DERIVED_KEYS = ['rev', 'cost', 'expense', 'payroll', 'taxSurcharge', 'sell', 'admin', 'rd', 'fin',
  'investIncome', 'nonOpIn', 'nonOpOut', 'vat', 'iit', 'taxOther', 'grossProfit', 'opProfit', 'profitTotal',
  'incomeTax', 'netProfit'];

function checkMonthly(tag) {
  tagNow = tag;
  const months = FB.MONTHS.slice();
  months.forEach(function (m) {
    const s = FB.incomeStatement(m);
    const tx = FB.taxSplit(m);
    near(m + ' 毛利=收入-成本', s.grossProfit, s.rev - s.cost);
    near(m + ' 营业利润公式', s.opProfit, s.grossProfit - s.expense - s.payroll - s.taxSurcharge + s.investIncome);
    near(m + ' 利润总额公式', s.profitTotal, s.opProfit + s.nonOpIn - s.nonOpOut);
    near(m + ' 净利润公式', s.netProfit, s.profitTotal - s.incomeTax);
    near(m + ' 期间费用=四项费用', s.expense, s.sell + s.admin + s.rd + s.fin);
    near(m + ' 税金及附加=taxSplit.sur', s.taxSurcharge, tx.sur);
    near(m + ' 所得税=taxSplit.cit', s.incomeTax, tx.cit);
    near(m + ' 增值税=taxSplit.vat', s.vat, tx.vat);
    near(m + ' 个税=taxSplit.iit', s.iit, tx.iit);
    near(m + ' 其他税=taxSplit.other', s.taxOther, tx.other);

    const bs = FB.balanceSheet(m);
    near(m + ' 资产=负债+权益', bs.totalAssets, bs.totalLiab + bs.totalEquity);
    ok(m + ' 资产负债表 balanced', bs.balanced === true, 'balanced=' + bs.balanced);

    const cf = FB.cashFlow(m);
    near(m + ' 现金流三段和=净增加额', cf.net, cf.opNet + cf.invNet + cf.finNet);
    near(m + ' 未分类现金流=0', cf.unfiled, 0);
    near(m + ' 净增加额=期末-期初', cf.net, cf.end - cf.begin);
    near(m + ' 期末现金=资金台账余额', cf.end, FB.balanceOf('fund', m));
    near(m + ' 经营流入=销售+其他', cf.opIn, cf.salesIn + cf.otherIn);
    near(m + ' 经营流出=四项合计', cf.opOut, cf.purchaseOut + cf.wageOut + cf.taxOut + cf.otherOut);

    /* v211：报表可信度必须和三张表说同一件事（不能自己另算一套） */
    const cb = FB.cashBridge(m);
    const rt = FB.reportTruth(m);
    near(m + ' 桥表合计=桥表各项之和', cb.total, cb.terms.reduce((a, t) => a + t.amount, 0));
    near(m + ' 桥表残差=现金净变动−桥表合计', cb.residual, cf.net - cb.total);
    near(m + ' 可信度·权益差额=资产负债表平衡差额', rt.equity.adjust, bs.equityAdjust);
    near(m + ' 可信度·现金差额=桥表残差', rt.cash.residual, cb.residual);
    ok(m + ' 可信度等级=失败项/权益/桥表决定', rt.level === (rt.checks.failed ? 'bad' : ((Math.abs(bs.equityAdjust) <= 0.01 && cb.balanced) ? 'ok' : 'warn')),
      rt.level + ' / failed=' + rt.checks.failed + ' / eqAdj=' + bs.equityAdjust + ' / residual=' + cb.residual);

    const na = nanCount(s).concat(nanCount(bs), nanCount(cf), nanCount(tx));
    ok(m + ' 无 NaN/Infinity', na.length === 0, na.slice(0, 3).join('，'));
  });
}

/* ---------- 不变量 5：月份形态（YYYY-MM vs YYYY-MM-DD）逐位相等 ---------- */
const DATEFORM_FNS = [
  ['incomeStatement', m => FB.incomeStatement(m)],
  ['balanceSheet', m => FB.balanceSheet(m)],
  ['cashFlow', m => FB.cashFlow(m)],
  ['vatSummary', m => FB.vatSummary(m)],
  ['taxSplit', m => FB.taxSplit(m)],
  ['taxSimple', m => FB.taxSimple(m)],
  ['onePager', m => FB.onePager(m)],
  ['expenseMonthTotal', m => FB.expenseMonthTotal(m)],
  ['balanceOf("fund")', m => FB.balanceOf('fund', m)],
  ['balanceOf("receivable")', m => FB.balanceOf('receivable', m)],
  ['balanceOf("payable")', m => FB.balanceOf('payable', m)],
  ['total("income")', m => FB.total('income', m)],
  ['total("expense")', m => FB.total('expense', m)],
  ['total("cost")', m => FB.total('cost', m)],
  ['total("tax")', m => FB.total('tax', m)]
];
function checkDateForm(tag, month) {
  tagNow = tag;
  DATEFORM_FNS.forEach(function (pair) {
    let a, b;
    try { a = sigOf(pair[1](month)); } catch (e) { bad(pair[0] + '(' + month + ') 抛错：' + e.message); return; }
    try { b = sigOf(pair[1](month + '-01')); } catch (e) { bad(pair[0] + '(' + month + '-01) 抛错：' + e.message); return; }
    if (a !== b) {
      // 只挑前几处差异出来，别整串糊屏
      const A = a.split('|'), B = b.split('|');
      const diffs = [];
      for (let i = 0; i < Math.max(A.length, B.length) && diffs.length < 3; i++) if (A[i] !== B[i]) diffs.push(A[i] + ' ↔ ' + B[i]);
      bad(pair[0] + '：传 ' + month + ' 与 ' + month + '-01 数字不同 —— ' + diffs.join('；'));
      if (OPT.verbose) { console.log('    ' + pair[0] + ' ' + month + ': ' + a); console.log('    ' + pair[0] + ' ' + month + '-01: ' + b); }
    }
  });
}

/* ---------- 不变量 6：区间 = 逐月之和，区间入参两种形态等价 ---------- */
function checkRanges(tag) {
  tagNow = tag;
  const M = FB.MONTHS.slice();
  const a = M[Math.floor(aIdx * (M.length - 1))] || M[0];
  const ia = Math.max(0, M.indexOf(a));
  const ib = Math.min(M.length - 1, ia + 1 + (rangeSpan % Math.max(1, M.length - 1)));
  const b = M[ib] || M[M.length - 1];
  const lo = a <= b ? a : b, hi = a <= b ? b : a;
  const R = FB.incomeStatementRange(lo, hi);
  const sum = {};
  M.forEach(function (m) {
    if (m < lo || m > hi) return;
    const s = FB.incomeStatement(m);
    DERIVED_KEYS.forEach(k => { sum[k] = (sum[k] || 0) + (+s[k] || 0); });
  });
  DERIVED_KEYS.forEach(k => near('区间 ' + lo + '~' + hi + ' 的 ' + k + ' = 逐月之和', R[k], Math.round((sum[k] || 0) * 100) / 100));
  near('区间 ' + lo + '~' + hi + ' 的月份数', R.months, M.filter(m => m >= lo && m <= hi).length);

  const R2 = FB.incomeStatementRange(lo + '-01', hi + '-28');
  DERIVED_KEYS.forEach(k => eq('区间完整日期入参 ' + k, R2[k], R[k]));
  eq('区间完整日期入参 months', R2.months, R.months);
  eq('periodMonths 两种入参', FB.periodMonths(lo + '-01', hi + '-28').join(','), FB.periodMonths(lo, hi).join(','));

  const C = FB.cashFlowRange(lo, hi);
  const cfk = ['opNet', 'invNet', 'finNet', 'net', 'opIn', 'opOut', 'unfiled', 'salesIn', 'otherIn',
    'purchaseOut', 'wageOut', 'taxOut', 'otherOut', 'investIn', 'investOut', 'finIn', 'finOut'];
  const csum = {};
  let cfirst = null, clast = null;
  M.forEach(function (m) {
    if (m < lo || m > hi) return;
    const c = FB.cashFlow(m);
    if (!cfirst) cfirst = c;
    clast = c;
    cfk.forEach(k => { csum[k] = (csum[k] || 0) + (+c[k] || 0); });
  });
  cfk.forEach(k => near('现金流区间 ' + lo + '~' + hi + ' 的 ' + k + ' = 逐月之和', C[k], Math.round((csum[k] || 0) * 100) / 100));
  near('现金流区间期初=首月期初', C.begin, cfirst.begin);
  near('现金流区间期末=末月期末', C.end, clast.end);
  const C2 = FB.cashFlowRange(lo + '-01', hi + '-28');
  cfk.forEach(k => eq('现金流区间完整日期入参 ' + k, C2[k], C[k]));
}

/* ---------- 不变量 7（含区间）：reconcile 的恒等项必须全真 ---------- */
// 30 个账套里把 reconcile 的 fail 项也统计出来（不判失败，只给人看有没有该报的差）
const failItemHit = {};
function checkReconcile(tag) {
  tagNow = tag;
  const M = FB.MONTHS.slice();
  M.forEach(function (m) {
    const rc = FB.reconcile(m);
    rc.items.forEach(function (it) {
      if (!it.ok && it.kind === 'fail' && it.no !== '21') {
        /* v181：fail 类是「账自己就能判定错」的项（来源完整性、认领镜像、实收↔流水…），
           随机操作后不该有任何一条不成立 —— 出现即视为打破不变量。
           v278：第 21 项（间接法）从 warn 提到 fail —— 随机操作序列里损益和现金可能不完全联动，
           所以 21 在随机体检里不判「不成立」（它确实可能不成立），只在确定性用例里判。 */
        bad('reconcile(' + m + ') fail 项 ' + it.no + ' 不成立：' + it.name + '（expect ' + it.expect + ' actual ' + it.actual + '）' + (it.hint ? ' · ' + it.hint : ''));
      }
      if (!it.ok && it.kind !== 'identity') {
        const k = String(it.no) + ':' + it.name;
        failItemHit[k] = (failItemHit[k] || 0) + 1;
      }
    });
    rc.items.forEach(function (it) {
      if (it.kind === 'identity' && !it.ok) {
        bad('reconcile(' + m + ') 恒等项 ' + it.no + ' 不成立：' + it.name + '（expect ' + it.expect + ' actual ' + it.actual + '）');
      }
    });
  });
}

/* ---------- 不变量 8：save → reload 来回一致 ---------- */

function snapDiff(a, b) {
  if (a === b) return '';
  const pa = a.split('§'), pb = b.split('§'), out = [];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    const fa = String(pa[i] || '').split('#'), fb = String(pb[i] || '').split('#');
    const names = ['P&L', 'BS', 'CF'];
    for (let j = 0; j < 3; j++) {
      if (fa[j] === fb[j]) continue;
      const ka = String(fa[j] || '').split('|'), kb = String(fb[j] || '').split('|');
      const keys = new Set([].concat(ka.map(x => x.split(':')[0]), kb.map(x => x.split(':')[0])));
      for (const k of keys) {
        const va = (ka.find(x => x.split(':')[0] === k) || '').split(':')[1];
        const vb = (kb.find(x => x.split(':')[0] === k) || '').split(':')[1];
        if (va !== vb) out.push('月' + i + ' ' + names[j] + ' ' + k + ': ' + va + ' → ' + vb);
      }
    }
  }
  return out.slice(0, 12).join('; ');
}
function dbgDiff(tag, before) { const n = snapshot(); if (n !== before) console.log('   DIFF ' + tag + ': ' + snapDiff(before, n)); }

function snapshot() {
  return FB.MONTHS.map(m => sigOf(FB.incomeStatement(m)) + '#' + sigOf(FB.balanceSheet(m)) + '#' + sigOf(FB.cashFlow(m))).join('§');
}
function checkSaveRoundTrip(tag) {
  tagNow = tag;
  const before = snapshot();
  FB.save(true);
  FB.reload();
  const after = snapshot();
  eq('save(true) → reload() 后逐月报数逐位一致', after, before);
}

/* ---------- 不变量 10：账龄分桶合计 = 应收/应付余额（v181） ---------- */
function checkAging(tag, month) {
  tagNow = tag;
  ['receivable', 'payable'].forEach(function (kind) {
    const b = FB.agingBuckets(kind, month);
    const items = b.items.reduce(function (a, x) { return a + (+x.amount || 0); }, 0);
    near(month + ' 账龄 ' + kind + ' 分桶合计 = total', items, b.total);
    near(month + ' 账龄 ' + kind + ' total = balanceOf', b.total, FB.balanceOf(kind, month));
    const d = FB.dueDistribution(kind, month, 90);
    near(month + ' 到期分布 ' + kind + ' total = 账龄 total', d.total, b.total);
    near(month + ' 到期分布 ' + kind + ' 分桶合计 = total',
      d.items.reduce(function (a, x) { return a + (+x.value || 0); }, 0), d.total);
  });
}

/* ---------- 不变量 11：一页纸 ↔ 报表（v181） ---------- */
function checkOnePager(tag, month) {
  tagNow = tag;
  const op = FB.onePager(month);
  const it = k => { const x = (op.items || []).filter(function (i) { return i.k === k; })[0]; return x ? x.value : null; };
  const is = FB.incomeStatement(month), cf = FB.cashFlow(month);
  near(month + ' 一页纸 营业收入 = 利润表 rev', it('rev'), is.rev);
  near(month + ' 一页纸 净利润 = 利润表 netProfit', it('net'), is.netProfit);
  near(month + ' 一页纸 现金净额 = 现金流量表 net', it('cash'), cf.net);
  near(month + ' 一页纸 应收未收 = balanceOf(receivable)', it('ar'), FB.balanceOf('receivable', month));
  near(month + ' 一页纸 应付未付 = balanceOf(payable)', it('ap'), FB.balanceOf('payable', month));
}

/* ---------- 不变量 13：openAmt = amount − 已冲销链接（v183 Step 1 派生收敛） ---------- */
const LINKSTAT = { docs: 0, drift: 0, negOpen: 0, overOpen: 0, sample: [] };
/* v192：派生一致性 —— 镜像字段必须等于「按链接重算」的结果（FB.derivedDiffs 在克隆上重算后比对） */
const DERIVED = { n: 0, bad: 0, sample: [] };
function checkDerived(tag) {
  if (typeof FB.derivedDiffs !== 'function') return;
  const d = FB.derivedDiffs();
  DERIVED.n++;
  if (!d.length) { checks++; return; }
  DERIVED.bad++;
  if (DERIVED.sample.length < 5) DERIVED.sample.push(tag + ' ' + JSON.stringify(d.slice(0, 3)));
  ok('派生字段与链接一致（' + tag + '）', false, JSON.stringify(d.slice(0, 3)));
}
function checkLinks(tag) {
  const d = FB.db;
  if (!d || !d.records) return;
  ['receivable', 'payable'].forEach(function (kind) {
    (d.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      LINKSTAT.docs++;
      const amt = +r.amount || 0;
      const open = r.openAmt == null ? amt : (+r.openAmt || 0);
      const sb = (r.settledBy || []).reduce((a, x) => a + (+x.amt || 0), 0);
      const wo = (r.writeOffLog || []).reduce((a, w) => a + (+w.amount || 0), 0);
      const df = (r.diffLog || []).reduce((a, x) => a + (x && x.dir === 'out' ? (+x.amount || 0) : 0), 0);
      const wantOpen = Math.max(0, Math.round((amt - sb - wo - df) * 100) / 100);
      if (Math.abs(wantOpen - open) > 0.01) {
        LINKSTAT.drift++;
        if (LINKSTAT.sample.length < 5) LINKSTAT.sample.push(tag + ' ' + r.id + ' open ' + open + ' want ' + wantOpen);
        ok('不变量13 openAmt 由链接派生（' + kind + ' ' + r.id + '）', false,
          tag + ' open ' + open + ' 派生 ' + wantOpen + '（amt ' + amt + ' 链接 ' + sb + ' 核销 ' + wo + ' 差额 ' + df + '）');
      } else checks++;
      if (open < -0.005) { LINKSTAT.negOpen++; ok('不变量13 openAmt 不为负（' + r.id + '）', false, 'open ' + open); }
      if (open > amt + 0.005) { LINKSTAT.overOpen++; ok('不变量13 openAmt 不超单据金额（' + r.id + '）', false, 'open ' + open + ' amt ' + amt); }
    });
  });
}

/* ---------- Step 2 勘察：镜像键多重集对比（claims↔settledBy{fund}；collect.applied↔settledBy{collect}） ---------- */
const MIRRORSTAT = { fkeys: 0, fmiss: 0, fsum: 0, ckeys: 0, cmiss: 0, csum: 0, pkeys: 0, pmiss: 0, psum: 0, sample: [] };
/* v187：income.actualIn / expense.actualOut ↔ 挂单流水（source === 单类 && sourceId === 单 id，活着的） */
const ACTSTAT = { keys: 0, miss: 0, sum: 0, sample: [] };
function checkMirrors(tag) {
  const d = FB.db;
  if (!d || !d.records) return;
  const A = {}, B = {};
  (d.records.fund || []).forEach(function (f) {
    (f.claims || []).forEach(function (c) {
      const key = f.id + '|' + c.kind + '|' + c.id;
      A[key] = (A[key] || 0) + (+c.amount || 0);
    });
  });
  ['receivable', 'payable', 'income'].forEach(function (k) {
    (d.records[k] || []).forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        if (x && x.fund) {
          const key = x.fund + '|' + k + '|' + r.id;
          B[key] = (B[key] || 0) + (+x.amt || 0);
        }
      });
    });
  });
  const keys = {};
  Object.keys(A).forEach(function (k) { keys[k] = 1; });
  Object.keys(B).forEach(function (k) { keys[k] = 1; });
  Object.keys(keys).forEach(function (k) {
    MIRRORSTAT.fkeys++;
    const a = Math.round((A[k] || 0) * 100) / 100, b = Math.round((B[k] || 0) * 100) / 100;
    if (!(k in A)) { MIRRORSTAT.fmiss++; if (MIRRORSTAT.sample.length < 10) MIRRORSTAT.sample.push(tag + ' 仅单据有 ' + k + ' ' + b); }
    else if (!(k in B)) { MIRRORSTAT.fmiss++; if (MIRRORSTAT.sample.length < 10) MIRRORSTAT.sample.push(tag + ' 仅流水有 ' + k + ' ' + a); }
    else if (Math.abs(a - b) > 0.01) { MIRRORSTAT.fsum++; if (MIRRORSTAT.sample.length < 10) MIRRORSTAT.sample.push(tag + ' 和不同 ' + k + ' 流水 ' + a + ' 单据 ' + b); }
  });
  const CA = {}, CB = {};
  (d.records.collect || []).forEach(function (c) {
    (c.applied || []).forEach(function (a) {
      const key = c.id + '|' + a.id;
      CA[key] = (CA[key] || 0) + (+a.amt || 0);
    });
  });
  ['receivable', 'payable'].forEach(function (k) {
    (d.records[k] || []).forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        if (x && x.collect) {
          const key = x.collect + '|' + r.id;
          CB[key] = (CB[key] || 0) + (+x.amt || 0);
        }
      });
    });
  });
  const ks = {};
  Object.keys(CA).forEach(function (k) { ks[k] = 1; });
  Object.keys(CB).forEach(function (k) { ks[k] = 1; });
  Object.keys(ks).forEach(function (k) {
    MIRRORSTAT.ckeys++;
    const a = Math.round((CA[k] || 0) * 100) / 100, b = Math.round((CB[k] || 0) * 100) / 100;
    if (!(k in CA)) { MIRRORSTAT.cmiss++; if (MIRRORSTAT.sample.length < 14) MIRRORSTAT.sample.push(tag + ' collect 仅单据有 ' + k + ' ' + b); }
    else if (!(k in CB)) { MIRRORSTAT.cmiss++; if (MIRRORSTAT.sample.length < 14) MIRRORSTAT.sample.push(tag + ' collect 仅钱单有 ' + k + ' ' + a); }
    else if (Math.abs(a - b) > 0.01) { MIRRORSTAT.csum++; if (MIRRORSTAT.sample.length < 14) MIRRORSTAT.sample.push(tag + ' collect 和不同 ' + k + ' 钱单 ' + a + ' 单据 ' + b); }
  });
  /* v186：付款单 payable.applied ↔ 应付单据 settledBy[].pay */
  const PA = {}, PB = {};
  (d.records.payable || []).forEach(function (p) {
    (p.applied || []).forEach(function (a) {
      const key = p.id + '|' + a.id;
      PA[key] = (PA[key] || 0) + (+a.amt || 0);
    });
    (p.settledBy || []).forEach(function (x) {
      if (x && x.pay) {
        const key = x.pay + '|' + p.id;
        PB[key] = (PB[key] || 0) + (+x.amt || 0);
      }
    });
  });
  const kp = {};
  Object.keys(PA).forEach(function (k) { kp[k] = 1; });
  Object.keys(PB).forEach(function (k) { kp[k] = 1; });
  Object.keys(kp).forEach(function (k) {
    MIRRORSTAT.pkeys++;
    const a = Math.round((PA[k] || 0) * 100) / 100, b = Math.round((PB[k] || 0) * 100) / 100;
    if (!(k in PA)) { MIRRORSTAT.pmiss++; if (MIRRORSTAT.sample.length < 18) MIRRORSTAT.sample.push(tag + ' pay 仅单据有 ' + k + ' ' + b); }
    else if (!(k in PB)) { MIRRORSTAT.pmiss++; if (MIRRORSTAT.sample.length < 18) MIRRORSTAT.sample.push(tag + ' pay 仅付款单有 ' + k + ' ' + a); }
    else if (Math.abs(a - b) > 0.01) { MIRRORSTAT.psum++; if (MIRRORSTAT.sample.length < 18) MIRRORSTAT.sample.push(tag + ' pay 和不同 ' + k + ' 付款单 ' + a + ' 单据 ' + b); }
  });
  /* v187：实收 / 实付 ↔ 挂单流水 */
  const ACT = { income: {}, expense: {} };
  (d.records.fund || []).forEach(function (f) {
    if (f.status === '已作废') return;
    /* v190：认成收入单的流水进了 claims（按认领额算实收）；身上没有 income 认领的
       source=income 流水是实收登记自动生成的，按整笔算 */
    let hasInc = false;
    (Array.isArray(f.claims) ? f.claims : []).forEach(function (c) {
      if (!c || c.kind !== 'income') return;
      const cid = String(c.id || '');
      if (!cid) return;
      hasInc = true;
      ACT.income[cid] = (ACT.income[cid] || 0) + Math.abs(+c.amount || 0);
    });
    if (hasInc) return;
    if (f.source !== 'income' && f.source !== 'expense') return;
    if (f.sourceId == null || f.sourceId === '') return;
    const key = String(f.sourceId);
    ACT[f.source][key] = (ACT[f.source][key] || 0) + Math.abs(+f.amount || 0);
  });
  ['income', 'expense'].forEach(function (k) {
    const fld = k === 'income' ? 'actualIn' : 'actualOut';
    const ks2 = {};
    Object.keys(ACT[k]).forEach(function (id) { ks2[id] = 1; });
    (d.records[k] || []).forEach(function (r) { if ((+r[fld] || 0) > 0.005) ks2[r.id] = 1; });
    Object.keys(ks2).forEach(function (id) {
      ACTSTAT.keys++;
      const want = Math.round((ACT[k][id] || 0) * 100) / 100;
      const r = (d.records[k] || []).filter(function (x) { return String(x.id) === id; })[0];
      const got = r ? Math.round((+r[fld] || 0) * 100) / 100 : NaN;
      if (!r) { ACTSTAT.miss++; if (ACTSTAT.sample.length < 5) ACTSTAT.sample.push(tag + ' 流水指向不存在的 ' + k + ' ' + id); }
      else if (Math.abs(want - got) > 0.01) { ACTSTAT.sum++; if (ACTSTAT.sample.length < 5) ACTSTAT.sample.push(tag + ' ' + k + ' ' + id + ' 流水 ' + want + ' 实收 ' + got); }
    });
  });
}

/* ---------- 不变量 12：导出 → 导入 往返不丢数（v181） ---------- */
/* v195：关账体检（closeCheck）在模拟账上跑一遍 —— 每一项都要有名字、勾稽项必须 ok；
   别的 fail 项（现金为负 / 损益联动新增差额）只统计，模拟数据本来就允许出现。
   这一步补的是「体检面板会不会在真实数据上崩/误报」的覆盖。 */
const CLOSESTAT = {};
function checkCloseCheck(tag) {
  tagNow = tag;
  const ms = FB.MONTHS.slice();
  ms.forEach(m => {
    let ck;
    try { ck = FB.closeCheck(m); } catch (e) {
      bad('closeCheck(' + m + ') 抛错：' + (e && e.message || e));
      return;
    }
    eq('closeCheck(' + m + ') 返回 items', !!(ck && Array.isArray(ck.items)), true);
    const rc = (ck.items || []).filter(i => i.key === 'reconcile')[0];
    eq('closeCheck(' + m + ') 有勾稽项', !!rc, true);
    if (rc) ok('closeCheck(' + m + ') 勾稽项有严重级别', ['ok', 'warn', 'fail'].indexOf(rc.sev) >= 0, rc.sev);
    (ck.items || []).forEach(i => {
      eq('closeCheck(' + m + ') 项 ' + i.key + ' 有名字', typeof i.name === 'string' && i.name.length > 0, true);
      if (i.sev === 'fail') CLOSESTAT[i.key] = (CLOSESTAT[i.key] || 0) + 1;
    });
  });
}

function checkExportRoundTrip(tag) {
  tagNow = tag;
  const before = snapshot();
  const bk = FB.exportData({ singleBook: true });
  FB.importData(bk);
  const after = snapshot();
  eq('exportData → importData 后逐月报数逐位一致', after, before);
  checkMonthly(tag + ' 导入后');
}

/* ---------- 变更操作池 ---------- */
const P = {
  customers: ['凯达贸易', '新元科技', '恒盛材料', '华东商贸', '城市服务', '远航物流'],
  suppliers: ['恒盛材料', '宏远五金', '华南包材', '优采供应链'],
  centers: ['市场中心', '产品中心', '运营中心', '职能中心'],
  incomeDims: ['产品销售', '加工服务', '项目服务', '其他业务', '投资收益', '营业外收入'],
  expenseItems: ['营业成本', '销售费用', '管理费用', '研发费用', '财务费用', '营业外支出', '其他业务支出'],
  expenseDims: ['差旅费', '办公费', '业务招待费', '交通通讯费', '其他', '手续费', '利息', '罚款', '捐赠'],
  costDims: ['直接材料', '直接人工', '制造费用', '共享成本'],
  assetDims: ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'],
  taxDims: ['增值税', '企业所得税', '附加税费', '印花税', '个人所得税'],
  fundOutTitles: ['支付货款', '支付供应商货款', '发放工资', '缴纳税费', '支付报销款'],
  fundInTitles: ['收到货款', '销售回款', '收到服务费'],
  fundFinTitles: ['借款', '还款', '股东增资'],
  fundInvTitles: ['设备采购']
};
const ADDABLE = ['income', 'cost', 'expense', 'payroll', 'fund', 'receivable', 'payable', 'collect', 'invoice', 'tax', 'asset'];
const EDITABLE = ['income', 'cost', 'expense', 'payroll', 'fund', 'receivable', 'payable', 'collect', 'invoice', 'tax', 'asset'];

function dayOf(R) { return String(R.int(1, 28)).padStart(2, '0'); }
function mkDate(m, R) { return m + '-' + dayOf(R); }

function makeRec(kind, m, R) {
  const date = mkDate(m, R);
  const money = R.money();
  switch (kind) {
    case 'income': {
      const dim = R.pick(P.incomeDims);
      const r = { date, title: R.pick(['销售商品', '提供服务', '收到项目款', '技术服务费']), party: R.pick(P.customers), dim, amount: money, status: '已完成' };
      if (dim === '投资收益') r.invest = true;
      if (dim === '营业外收入') r.nonOp = true;
      /* v187：三成收入单带实收 —— addRecord 落成挂单流水，实收是流水派生值 */
      if (R.chance(0.3)) r.actualIn = Math.round(money * R.pick([0.3, 0.5, 1]) * 100) / 100;
      return r;
    }
    case 'cost': return { date, title: R.pick(['采购原材料', '领用材料', '生产领料']), party: R.pick(P.suppliers), dim: R.pick(P.costDims), amount: money, qty: R.int(1, 50), status: '已完成' };
    case 'expense': {
      const e = { date, title: R.pick(['报销差旅费', '购买办公用品', '支付业务招待费', '支付手续费']), party: R.pick(P.centers), dim: R.pick(P.expenseDims), budgetItem: R.pick(P.expenseItems), amount: money, status: '已完成' };
      /* v187：两成支出单带实付（= 落成挂单流水的实付派生值） */
      if (R.chance(0.2)) e.actualOut = Math.round(money * R.pick([0.2, 0.6, 1]) * 100) / 100;
      return e;
    }
    case 'payroll': return { date, title: m.slice(5) + '月工资', party: R.pick(P.centers), amount: money, status: '已完成' };
    case 'fund': {
      const t = R.pick(['in', 'out', 'out', 'fin', 'inv']);
      if (t === 'in') return { date, title: R.pick(P.fundInTitles), party: R.pick(P.customers), dim: '流入', direction: '流入', amount: money, status: '已完成' };
      if (t === 'out') return { date, title: R.pick(P.fundOutTitles), party: R.pick(P.suppliers), dim: '流出', direction: '流出', amount: money, status: '已完成' };
      if (t === 'fin') return { date, title: R.pick(P.fundFinTitles), party: R.pick(P.customers), dim: R.chance(0.5) ? '流入' : '流出', amount: money, status: '已完成' };
      return { date, title: R.pick(P.fundInvTitles), party: R.pick(P.suppliers), dim: '流出', amount: money, status: '已完成' };
    }
    case 'receivable': return { date, title: '应收 · ' + R.pick(['6月货款', '服务费', '项目款']), party: R.pick(P.customers), amount: money, status: '待审核' };
    case 'payable': return { date, title: '应付 · ' + R.pick(['货款', '服务费']), party: R.pick(P.suppliers), amount: money, status: '待审核' };
    case 'collect': {
      const amt = money;
      return { date, title: R.pick(['收到货款', '客户回款']), party: R.pick(P.customers), dim: '销售回款', amount: amt, recovered: amt, status: '已完成' };
    }
    case 'invoice': {
      const dir = R.chance(0.5) ? 'out' : 'in';
      return { date, title: R.pick(['销售开票', '采购进项票']), party: dir === 'out' ? R.pick(P.customers) : R.pick(P.suppliers), ivDir: dir, type: '增值税专用发票', invoiceNo: 'S' + R.int(10000, 99999), taxRate: R.pick(['0.13', '0.09', '0.06', '0.03', '0.01']), amount: money, status: '已完成' };
    }
    case 'tax': {
      const dim = R.pick(P.taxDims);
      return { date, title: dim + ' 计提', taxType: dim, dim, amount: money, paid: 0, status: '已完成' };
    }
    case 'asset': {
      const dim = R.pick(P.assetDims);
      return { date, title: '购置' + dim, party: R.pick(P.suppliers), category: dim, dim, assetName: dim + '-' + R.int(1, 99), life: R.pick([36, 48, 60, 120]), original: money, amount: money, dep: 0, assetState: '正常', status: '已完成' };
    }
  }
  return null;
}

function applyAdd(kind, R) {
  const months = FB.MONTHS.slice();
  // 15% 概率往账期外（后一个月）加，验月份表自动扩展
  let m = R.pick(months);
  if (R.chance(0.15)) m = '2027-' + String(R.int(1, 6)).padStart(2, '0');
  /* v186：付款单（payable 里 paid=amount 那种）走 payInMonth 冲应付 —— 补上这条路，让
     payable.applied / settledBy[].pay 的派生在随机体检里有真实轨迹 */
  if (kind === 'pay') {
    const sup = R.pick(P.suppliers), amt = R.money();
    const rec = { date: mkDate(m, R), title: '付款 · ' + R.pick(['货款', '服务费']), party: sup, supplier: sup, amount: amt, paid: amt, status: '已完成' };
    const ret = FB.addRecord('payable', rec);
    return '付款 ' + m + ' ¥' + amt + (ret ? '' : '（被拦）');
  }
  const rec = makeRec(kind, m, R);
  const ret = FB.addRecord(kind, rec);
  return kind + ' ' + m + ' ¥' + rec.amount + (ret ? '' : '（被拦）');
}

function allRecordsShuffled(R) {
  const out = [];
  EDITABLE.forEach(k => (FB.records(k) || []).forEach(r => out.push({ k, r })));
  if (!out.length) return null;
  return out[R.int(0, out.length - 1)];
}

function applyEdit(type, R) {
  const hit = allRecordsShuffled(R);
  if (!hit) return null;
  const k = hit.k, rec = hit.r, m = String(rec.date || '').slice(0, 7);
  if (type === 'amount') {
    const a = R.money();
    const ret = FB.updateRecord(k, rec.id, { amount: a });
    return '改金额 ' + k + ' ' + rec.date + ' → ¥' + a + (ret ? '' : '（被拦）');
  }
  if (type === 'void') {
    const ns = rec.status === '已作废' ? '已完成' : '已作废';
    const ret = FB.updateRecord(k, rec.id, { status: ns });
    return '改状态 ' + k + ' ' + rec.date + ' → ' + ns + (ret ? '' : '（被拦）');
  }
  if (type === 'day') {
    const nd = m + '-' + dayOf(R);
    const ret = FB.updateRecord(k, rec.id, { date: nd });
    return '同月改日 ' + k + ' ' + rec.date + ' → ' + nd + (ret ? '' : '（被拦）');
  }
  if (type === 'month') {
    const months = FB.MONTHS.slice();
    const nm = R.pick(months);
    const nd = nm + '-' + String(Math.min(+String(rec.date).slice(8, 10) || 1, 28)).padStart(2, '0');
    const ret = FB.updateRecord(k, rec.id, { date: nd });
    return '跨月改日 ' + k + ' ' + rec.date + ' → ' + nd + (ret ? '' : '（被拦）');
  }
  if (type === 'delete') {
    const okDel = FB.deleteRecord(k, rec.id);
    return '删除 ' + k + ' ' + rec.date + '（' + (okDel ? '已删' : '被拦') + '）';
  }
  return null;
}

function applyCopy(R) {
  const months = FB.MONTHS.slice();
  const k = R.pick(['income', 'expense', 'cost', 'fund', 'payroll', 'tax', 'invoice', 'receivable', 'payable']);
  const from = R.pick(months);
  const to = R.pick(months);
  if (from === to) return null;
  const ret = FB.copyMonth(k, from, to);
  if (!ret || ret.error) return '复制 ' + k + ' ' + from + '→' + to + '：' + ((ret && ret.error) || '失败');
  return '复制 ' + k + ' ' + from + '→' + to + '：' + JSON.stringify({ created: ret.created, skipped: ret.skipped });
}

function applyUndo(R) {
  const hit = allRecordsShuffled(R);
  if (!hit) return null;
  const k = hit.k, rec = hit.r;
  const before = snapshot();
  const ret = FB.updateRecord(k, rec.id, { amount: R.money() });
  if (!ret) return '改金额被拦（' + k + '）';
  const changed = snapshot() !== before;
  const u = FB.undo();
  ok('撤销一步：update 后有可撤的条目', !!u, 'undo() 返回 ' + JSON.stringify(u && u.type));
  const _after = snapshot();
  if (process.env.SIM_DBG === '1' && _after !== before) {
    /* v278 调试口：只在显式 SIM_DBG=1 时展开字段级差异，默认不打印（以前会把整份快照灌进日志） */
    const _names = ['利润表', '资产负债表', '现金流量表'];
    const _mb = before.split('\u00a7'), _ma = _after.split('\u00a7');
    for (let _i = 0; _i < _mb.length; _i++) {
      if (_mb[_i] === _ma[_i]) continue;
      const _pb = _mb[_i].split('#'), _pa = _ma[_i].split('#');
      for (let _j = 0; _j < 3; _j++) {
        if (_pb[_j] === _pa[_j]) continue;
        const _fb = (_pb[_j] || '').split('|'), _fa = (_pa[_j] || '').split('|');
        const _d = [];
        for (let _k = 0; _k < Math.max(_fb.length, _fa.length); _k++) {
          if (_fb[_k] !== _fa[_k]) _d.push(_fb[_k] + ' → ' + _fa[_k]);
        }
        console.log('[DBG] ' + _names[_j] + ' 月份[' + _i + '] 差异: ' + _d.slice(0, 12).join(' ; '));
      }
    }
  }
  eq('撤销一步：撤销后逐月报数回到改之前', _after, before);
  return '改金额 ' + k + ' → 撤销（' + (changed ? '数字变过' : '数字没变') + '）';
}

/* v188：删 → 撤（撤销栈只存事实）—— 单据删掉再撤回来，冲销链接/未结额必须原样恢复。
   收款单与付款单（payable 付款凭证）删的时候会摘链接，撤销要按 appliedFact 重挂；
   应收/应付删的时候会打负核销行，撤销要摘掉负行、原核销行复活。 */
function applyUndoDel(R) {
  const k = R.pick(['collect', 'receivable', 'payable']);
  const pool = (FB.records(k) || []).filter(function (r) { return r.status !== '已作废' && r.status !== '已核销'; });
  if (!pool.length) return null;
  const rec = pool[R.int(0, pool.length - 1)];
  const before = snapshot();
  const side = k === 'collect' ? 'collect' : 'pay';
  const linksOf = function (id) {
    let n = 0, amt = 0;
    ['receivable', 'payable'].forEach(function (kk) {
      (FB.records(kk) || []).forEach(function (r) {
        (r.settledBy || []).forEach(function (x) {
          if (x[side] != null && String(x[side]) === String(id)) { n++; amt += (+x.amt || 0); }
        });
      });
    });
    return { n: n, amt: Math.round(amt * 100) / 100 };
  };
  const l0 = linksOf(rec.id);
  const okDel = FB.deleteRecord(k, rec.id);
  if (!okDel) return null;
  const changed = snapshot() !== before;
  if (side === 'collect' || k === 'payable') {
    const l1 = linksOf(rec.id);
    ok('撤销删：删除 ' + k + ' 后它留下的冲销链接应摘净', l1.n === 0, '剩 ' + l1.n + ' 条');
  }
  const u = FB.undo();
  ok('撤销删：undo 应返回 delete 条目', !!(u && u.type === 'delete'), 'undo=' + JSON.stringify(u && u.type));
  eq('撤销删：逐月报数回到删之前', snapshot(), before);
  const l2 = linksOf(rec.id);
  eq('撤销删：' + k + ' 的冲销链接条数与金额恢复', l2.n + '|' + l2.amt, l0.n + '|' + l0.amt);
  return '删 ' + k + ' → 撤销（链接 ' + l0.n + '→' + l2.n + '，' + (changed ? '数字变过' : '数字没变') + '）';
}

/* ---------- v189 查漏补缺：把单测里跑过、模拟里从没跑过的核心路径搬进随机体检 ----------
   认领/撤销认领、收入认领、核销、差额、对冲、多单核销、折旧、付款冲销、批量认领预演…… */
function simFlowDir(f) {
  const d = String((f && (f.direction || f.dim)) || '');
  if (/流入|收入|收款/.test(d)) return 'in';
  if (/流出|支出|付款/.test(d)) return 'out';
  const t = String((f && f.title) || '');
  if (/付款|发放|缴纳|缴税|支出|购买|采购|报销|划转|还款|付/.test(t)) return 'out';
  return 'in';
}
function simClaimableFunds() {
  return (FB.records('fund') || []).filter(function (f) {
    return f.status !== '已作废' && f.src !== 'statement' && f.source !== 'statement' && !(f.source && f.sourceId);
  });
}
function simPickOpen(kind, R) {
  const pool = (FB.records(kind) || []).filter(function (r) {
    return r.status !== '已作废' && (+r.openAmt || 0) > 0.005;
  });
  if (!pool.length) return null;
  return pool[R.int(0, pool.length - 1)];
}
function simPickOpenIncome(R) {
  const pool = (FB.records('income') || []).filter(function (r) {
    return r.status !== '已作废' && ((+r.amount || 0) - (+r.actualIn || 0)) > 0.005;
  });
  if (!pool.length) return null;
  return pool[R.int(0, pool.length - 1)];
}

/* 认领：流水 → 应收/应付；以及「认成收入单实收」；有 claims 时走撤销认领 + undo 还原 */
function applyClaim(R) {
  const funds = simClaimableFunds();
  if (!funds.length) return null;
  const withC = funds.filter(function (f) { return (f.claims || []).length > 0; });
  if (withC.length && R.chance(0.3)) {
    const f = withC[R.int(0, withC.length - 1)];
    const c = f.claims[R.int(0, f.claims.length - 1)];
    const before = snapshot();
    const r = FB.unclaimFlow(f.id, c.kind, c.id);
    if (!r || !r.ok) return '撤销认领被拦：' + (r && r.msg);
    if (R.chance(0.7)) {
      const u = FB.undo();
      ok('撤销认领后 undo 应回 unclaim/claim 条目', !!(u && (u.type === 'unclaim' || u.type === 'claim')), 'undo=' + JSON.stringify(u && u.type));
      eq('撤销认领→undo 后逐月报数回到原样', snapshot(), before);
    }
    return '流水 ' + f.id + ' 撤销认领（' + c.kind + ' ' + c.id + '）';
  }
  const f = funds[R.int(0, funds.length - 1)];
  const dir = simFlowDir(f);
  let kind = dir === 'out' ? 'payable' : 'receivable';
  let mode = 'flow';
  let rec = null;
  if (dir === 'in' && R.chance(0.2)) {
    rec = simPickOpenIncome(R);
    if (rec) mode = 'income';
  }
  if (!rec) rec = simPickOpen(kind, R);
  if (!rec) return '认领：没有可认的未结单';
  const before = snapshot();
  const ret = mode === 'income' ? FB.claimIncome(f.id, rec.id, null) : FB.claimFlow(f.id, kind, rec.id, null);
  if (!ret || !ret.ok) return null;
  if (R.chance(0.45)) {
    const u = FB.undo();
    ok('认领后 undo 应回 claim/claimIncome 条目', !!(u && (u.type === 'claim' || u.type === 'claimIncome')), 'undo=' + JSON.stringify(u && u.type));
    dbgDiff('claim-undo', before);
    eq('认领→undo 后逐月报数回到认领前', snapshot(), before);
  }
  return '认领 ' + mode + ' ' + f.id + ' → ' + kind + ' ' + rec.id + ' ¥' + (ret.take || 0);
}

/* 核销：writeOff / undoWriteOff / undo(update) 三条退路都跑 */
function applyWriteOff(R) {
  const kind = R.pick(['receivable', 'payable']);
  const rec = simPickOpen(kind, R);
  if (!rec) return null;
  const open = +rec.openAmt || 0;
  const amt = R.chance(0.3) ? open : Math.round(open * (0.2 + 0.6 * R.next()) * 100) / 100;
  if (!(amt > 0.005)) return null;
  const before = snapshot();
  const r = FB.writeOff(kind, rec.id, amt, '体检核销', '');
  if (!r || !r.ok) return '核销被拦：' + (r && r.msg);
  if (R.chance(0.45)) {
    const u = FB.undo();
    ok('核销后 undo 应回 update 条目', !!(u && u.type === 'update'), 'undo=' + JSON.stringify(u && u.type));
    eq('核销→undo 后逐月报数回到核销前', snapshot(), before);
  } else if (R.chance(0.5)) {
    const wl = rec.writeOffLog || [];
    const ok2 = FB.undoWriteOff(kind, rec.id, wl.length - 1);
    ok('undoWriteOff 应成功', ok2 === true);
    eq('undoWriteOff 后逐月报数回到核销前', snapshot(), before);
  }
  return '核销 ' + kind + ' ' + rec.id + ' ¥' + amt;
}

/* 差额：settleDiff（out 冲未结/in 挂多收）+ undoDiff / undo(update) */
function applyDiff(R) {
  const kind = R.pick(['receivable', 'payable']);
  const rec = simPickOpen(kind, R);
  if (!rec) return null;
  const dir = R.chance(0.7) ? 'out' : 'in';
  const open = +rec.openAmt || 0;
  const amt = dir === 'out'
    ? Math.round(open * (0.02 + 0.5 * R.next()) * 100) / 100
    : Math.round((10 + R.next() * 500) * 100) / 100;
  if (!(amt > 0.005)) return null;
  const before = snapshot();
  const r = FB.settleDiff(kind, rec.id, amt, dir, '体检差额', '');
  if (!r || !r.ok) return null;
  if (R.chance(0.45)) {
    const u = FB.undo();
    ok('差额后 undo 应回 update 条目', !!(u && u.type === 'update'), 'undo=' + JSON.stringify(u && u.type));
    eq('差额→undo 后逐月报数回到差额前', snapshot(), before);
  } else if (R.chance(0.5)) {
    const dl = rec.diffLog || [];
    const ok2 = FB.undoDiff(kind, rec.id, dl.length - 1);
    ok('undoDiff 应成功', ok2 === true);
    eq('undoDiff 后逐月报数回到差额前', snapshot(), before);
  }
  return '差额 ' + kind + ' ' + rec.id + ' ' + dir + ' ¥' + amt;
}

/* 对冲：netting → unNetting / undo(netting) */
function applyNetting(R) {
  const rc = simPickOpen('receivable', R);
  const py = simPickOpen('payable', R);
  if (!rc || !py) return null;
  const maxAmt = Math.min(+rc.openAmt || 0, +py.openAmt || 0);
  if (!(maxAmt > 0.005)) return null;
  const amt = R.chance(0.3) ? maxAmt : Math.round(maxAmt * (0.1 + 0.8 * R.next()) * 100) / 100;
  if (!(amt > 0.005)) return null;
  const before = snapshot();
  const r = FB.netting(rc.id, py.id, amt, String(rc.date || '').slice(0, 10), '体检对冲');
  if (!r || !r.ok) return '对冲被拦：' + (r && r.why);
  if (R.chance(0.5)) {
    const un = FB.unNetting(r.id);
    if (un && un.ok) eq('unNetting 后逐月报数回到对冲前', snapshot(), before);
  } else if (R.chance(0.6)) {
    const u = FB.undo();
    ok('对冲后 undo 应回 netting 条目', !!(u && u.type === 'netting'), 'undo=' + JSON.stringify(u && u.type));
    eq('对冲→undo 后逐月报数回到对冲前', snapshot(), before);
  }
  return '对冲 ' + rc.id + ' × ' + py.id + ' ¥' + amt;
}

/* 多单核销：settle(flowId, allocs) → undo(settle) */
function applySettle(R) {
  const funds = simClaimableFunds();
  if (!funds.length) return null;
  const f = funds[R.int(0, funds.length - 1)];
  const dir = simFlowDir(f);
  const kind = dir === 'out' ? 'payable' : 'receivable';
  let left = (+f.amount || 0) - (f.claims || []).reduce(function (s, c) { return s + (+c.amount || 0); }, 0);
  left = Math.round(left * 100) / 100;
  if (!(left > 0.005)) return null;
  const docs = (FB.records(kind) || []).filter(function (r) {
    return r.status !== '已作废' && (+r.openAmt || 0) > 0.005;
  });
  if (!docs.length) return null;
  const allocs = [];
  const used = {};
  const n = Math.min(docs.length, R.int(1, 2));
  for (let i = 0; i < n && left > 0.005; i++) {
    const d = docs[R.int(0, docs.length - 1)];
    if (used[d.id]) continue;
    used[d.id] = 1;
    const take = Math.round(Math.min(left, +d.openAmt || 0) * 100) / 100;
    if (take > 0.005) { allocs.push({ docId: d.id, take: take }); left = Math.round((left - take) * 100) / 100; }
  }
  if (!allocs.length) return null;
  const before = snapshot();
  const r = FB.settle(f.id, allocs, {});
  if (!r || !r.ok) return '核销被拦：' + (r && r.msg);
  if (R.chance(0.5)) {
    const u = FB.undo();
    ok('settle 后 undo 应回 settle 条目', !!(u && u.type === 'settle'), 'undo=' + JSON.stringify(u && u.type));
    dbgDiff('settle-undo', before);
    eq('settle→undo 后逐月报数回到核销前', snapshot(), before);
  }
  return '核销 ' + kind + ' ' + allocs.length + ' 单（' + f.id + '）';
}

/* 折旧：runDepreciation → undo(depreciation) / undoDepreciation */
function applyDeprec(R) {
  const m = R.pick(FB.MONTHS.slice());
  const before = snapshot();
  const r = FB.runDepreciation(m, {});
  if (!r || r.blocked) return null;
  if (!r.total) return null;
  if (R.chance(0.5)) {
    const u = FB.undo();
    ok('折旧后 undo 应回 depreciation 条目', !!(u && u.type === 'depreciation'), 'undo=' + JSON.stringify(u && u.type));
    { const _a = snapshot(); if (_a !== before) console.log('  差异：' + snapDiff(before, _a)); eq('折旧→undo 后逐月报数回到折旧前', _a, before); }
  } else if (R.chance(0.35)) {
    FB.undoDepreciation(m);
    { const _a = snapshot(); if (_a !== before) console.log('  差异：' + snapDiff(before, _a)); eq('undoDepreciation 后逐月报数回到折旧前', _a, before); }
  }
  return '折旧 ' + m + '（' + r.total + ' 条 ¥' + r.amount + '）';
}

/* 付款冲销：doPay → undo(pay) */
function applyPay(R) {
  const m = R.pick(FB.MONTHS.slice());
  const party = R.chance(0.5) ? R.pick(P.suppliers) : '';
  const amt = R.money();
  const before = snapshot();
  const r = FB.doPay(amt, party, m);
  if (!r || !r.applied || !r.applied.length) return null;
  if (R.chance(0.5)) {
    const u = FB.undo();
    ok('付款后 undo 应回 pay 条目', !!(u && u.type === 'pay'), 'undo=' + JSON.stringify(u && u.type));
    eq('付款→undo 后逐月报数回到付款前', snapshot(), before);
  }
  return '付款 ' + m + ' ¥' + amt + ' 冲 ' + r.applied.length + ' 单';
}

function applyDeleteMany(R) {
  const k = R.pick(EDITABLE);
  const pool = (FB.records(k) || []).filter(function (r) { return r.status !== '已作废'; });
  if (pool.length < 2) return null;
  const n = Math.min(pool.length, R.int(2, 4));
  const ids = [];
  for (let i = 0; i < n; i++) {
    const r = pool[R.int(0, pool.length - 1)];
    if (ids.indexOf(r.id) < 0) ids.push(r.id);
  }
  const ret = FB.deleteMany(k, ids);
  return '批量删 ' + k + ' ' + ids.length + ' 条（' + (ret ? '已删' : '被拦') + '）';
}

function applyCloseTest(R) {
  const months = FB.MONTHS.slice();
  const m = R.pick(months);
  const inc = (FB.income || []).length;
  const before = sigOf(FB.incomeStatement(m));
  FB.closeMonth(m);
  let a = null, b = null, c = null, d = null;
  try { a = FB.addRecord('income', { date: m + '-15', title: '关账后插单', party: '凯达贸易', amount: 777, dim: '产品销售' }); } catch (e) { a = null; }
  try { b = FB.addRecord('fund', { date: m + '-16', title: '关账后插流水', party: '凯达贸易', amount: 888, direction: '流入' }); } catch (e) { b = null; }
  const anyRec = FB.monthRecs(m)[0];
  if (anyRec) {
    try { c = FB.updateRecord(anyRec.kind, anyRec.id, { amount: 1 }); } catch (e) { c = null; }
    try { d = FB.deleteRecord(anyRec.kind, anyRec.id); } catch (e) { d = false; }
  }
  const afterClose = sigOf(FB.incomeStatement(m));
  // 关账后：新增/改/删都必须被拦，且月报数字不能被改
  tagNow = tagNow; // 由调用方设置
  ok('关账 ' + m + ' 后 addRecord 应返回 null', a == null, 'got ' + JSON.stringify(a && { id: a.id, amount: a.amount }));
  ok('关账 ' + m + ' 后资金 addRecord 应返回 null', b == null, 'got ' + JSON.stringify(b && { id: b.id }));
  if (anyRec) {
    ok('关账 ' + m + ' 后 updateRecord 应返回 null', c == null, 'got ' + JSON.stringify(c && { id: c.id }));
    ok('关账 ' + m + ' 后 deleteRecord 应返回 false', d === false, 'got ' + d);
  }
  eq('关账 ' + m + ' 后被拦的写入不应改动月报', afterClose, before);
  FB.reopenMonth(m);
  ok('开账 ' + m + ' 后 isClosed 应为 false', FB.isClosed(m) === false);
  return '关账拦截 ' + m + (a || b || c || d ? '（有写入没被拦住！）' : '（都拦住了）');
}

function applyYearEnd(R) {
  const y = 2026;
  const rec = FB.yearEndClose(y, { force: true });
  const bs = FB.balanceSheet('2026-12');
  tagNow = tagNow;
  ok('yearEndClose(2026) 后 yearClosed 为真', bs.yearClosed === true);
  // 结转后恒等项仍要全真（reconcile 里 14 号分支换口径）
  const rc = FB.reconcile('2026-12');
  rc.items.forEach(it => { if (it.kind === 'identity' && !it.ok) bad('年结后 reconcile 恒等项 ' + it.no + ' 不成立：' + it.name); });
  FB.yearEndReopen(y);
  ok('yearEndReopen(2026) 后 yearClosed 为假', FB.balanceSheet('2026-12').yearClosed === false);
  return '年结+撤销 ' + y + '（结转净利 ' + (rec && rec.netProfit) + '）';
}

/* ---------- 变更权重 ---------- */
const OP_WEIGHTS = [
  ['add:income', 14], ['add:cost', 8], ['add:expense', 10], ['add:payroll', 6], ['add:fund', 10],
  ['add:receivable', 7], ['add:payable', 6], ['add:collect', 7], ['add:pay', 3], ['add:invoice', 6], ['add:tax', 6], ['add:asset', 4],
  ['edit:amount', 8], ['edit:void', 5], ['edit:day', 4], ['edit:month', 5],
  ['delete', 6], ['deleteMany', 4], ['undo', 4], ['undoDel', 5], ['copy', 4], ['close', 3], ['yearEnd', 2],
  ['claim', 4], ['writeoff', 3], ['diff', 3], ['netting', 3], ['settle', 3], ['deprec', 2], ['pay', 2]
];
const OP_TOTAL = OP_WEIGHTS.reduce((s, x) => s + x[1], 0);
function pickOp(R) {
  let t = R.int(1, OP_TOTAL);
  for (const [name, w] of OP_WEIGHTS) { t -= w; if (t <= 0) return name; }
  return OP_WEIGHTS[0][0];
}

/* ---------- 主循环 ---------- */
let aIdx = 0, rangeSpan = 1;
function doOp(opName, R) {
  if (opName.startsWith('add:')) return applyAdd(opName.slice(4), R);
  switch (opName) {
    case 'edit:amount': return applyEdit('amount', R);
    case 'edit:void': return applyEdit('void', R);
    case 'edit:day': return applyEdit('day', R);
    case 'edit:month': return applyEdit('month', R);
    case 'delete': return applyEdit('delete', R);
    case 'deleteMany': return applyDeleteMany(R);
    case 'undo': return applyUndo(R);
    case 'undoDel': return applyUndoDel(R);
    case 'copy': return applyCopy(R);
    case 'close': return applyCloseTest(R);
    case 'yearEnd': return applyYearEnd(R);
    case 'claim': return applyClaim(R);
    case 'writeoff': return applyWriteOff(R);
    case 'diff': return applyDiff(R);
    case 'netting': return applyNetting(R);
    case 'settle': return applySettle(R);
    case 'deprec': return applyDeprec(R);
    case 'pay': return applyPay(R);
  }
  return null;
}

const t0 = Date.now();
const failBookCount = [];
const opCount = {};
for (let bi = 0; bi < OPT.books && !stopAll; bi++) {
  const seed = OPT.seed + bi * 7919;
  const R = Rng(seed);
  tagNow = 'seed=' + seed;
  FB.newLoopBook('模拟体检 #' + (bi + 1) + ' seed ' + seed);
  checkMonthly('seed=' + seed + ' 建账后');
  checkDateForm('seed=' + seed + ' 建账后', FB.MONTHS[0]);
  const bookFailStart = fails.length;

  for (let step = 1; step <= OPT.ops && !stopAll; step++) {
    const opName = pickOp(R);
    opCount[opName] = (opCount[opName] || 0) + 1;
    const tag = 'seed=' + seed + ' 第' + step + '步 ' + opName;
    tagNow = tag;
    let desc = null;
    try { desc = doOp(opName, R); } catch (e) {
      bad('操作抛错：' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' ') : e));
      break;
    }
    if (OPT.verbose) console.log('  ' + tag + ' → ' + desc);
    // 每个变更后：逐月恒等 + 一个月的月份形态
    checkMonthly(tag);
    const ms = FB.MONTHS.slice();
    checkDateForm(tag, ms[R.int(0, ms.length - 1)]);
    // v181：每步抽两个月验账龄 ↔ 余额、一页纸 ↔ 报表
    checkAging(tag, ms[R.int(0, ms.length - 1)]);
    checkAging(tag, ms[R.int(0, ms.length - 1)]);
    checkOnePager(tag, ms[R.int(0, ms.length - 1)]);
    checkLinks(tag); checkMirrors(tag); checkDerived(tag);
    // 每 6 步：区间之和 + 存盘回读
    if (step % 6 === 0) {
      aIdx = R.next(); rangeSpan = R.int(1, 5);
      checkRanges(tag);
      checkSaveRoundTrip(tag);
    }
    // 每 12 步：导出 → 导入 往返
    if (step % 12 === 0) checkExportRoundTrip(tag);
  }
  const tailTag = 'seed=' + seed + ' 收尾';
  if (!stopAll && fails.length === bookFailStart) {
    // 收尾体检：reconcile 恒等 + 全月区间 + 全月日期形态
    tagNow = tailTag;
    checkReconcile(tailTag);
    const ms = FB.MONTHS.slice();
    ms.forEach(m => checkDateForm(tailTag, m));
    ms.forEach(m => { checkAging(tailTag, m); checkOnePager(tailTag, m); });
    aIdx = 0.2; rangeSpan = 3; checkRanges(tailTag);
    checkSaveRoundTrip(tailTag);
    checkExportRoundTrip(tailTag);
    checkCloseCheck(tailTag);
    checkLinks(tailTag); checkMirrors(tailTag);
  }
  if (fails.length > bookFailStart) failBookCount.push(seed);
}

const sec = ((Date.now() - t0) / 1000).toFixed(1);
console.log('\n==================== 模拟数据随机体检 ====================');
console.log('账套 ' + OPT.books + ' 个 × 每账套最多 ' + OPT.ops + ' 步；base seed ' + OPT.seed + '；随机步' + OPT.ops + '');
console.log('操作分布：' + Object.keys(opCount).sort().map(k => k + '×' + opCount[k]).join('  '));
if (fails.length) {
  console.log('\n✗ 不变量被打破 ' + fails.length + ' 处（前 ' + Math.min(fails.length, MAX_REPORT) + ' 处已打印）');
  console.log('  取一个 seed 复跑：node tools/sim-data.js --seed ' + (failBookCount[0] || OPT.seed) + ' --books 1 --ops ' + OPT.ops + ' --verbose');
  process.exit(1);
}
console.log('CLOSESTAT ' + JSON.stringify(CLOSESTAT));
console.log('MIRRORSTAT ' + JSON.stringify(MIRRORSTAT)); console.log('LINKSTAT ' + JSON.stringify(LINKSTAT)); console.log('ACTSTAT ' + JSON.stringify(ACTSTAT));
console.log('✓ 全部通过：' + checks.toLocaleString() + ' 项断言，' + sec + 's');
console.log('（reconcile 的 fail 类提示项命中，按出现次数：）');
const ks = Object.keys(failItemHit);
if (!ks.length) console.log('  无');
else ks.sort((x, y) => failItemHit[y] - failItemHit[x]).slice(0, 12).forEach(k => console.log('  ' + failItemHit[k] + '×  ' + k));
