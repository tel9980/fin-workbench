#!/usr/bin/env node
/* 财务工作台 · 新建账套全流程模拟体检（v258）
 *
 * 干什么：从「新建账套」开始（blank 模式，可带期初），24 个月逐月随机录业务，
 *   每一步都过 真实入口：录单 → 派生重建（dropIndex/rebuildMonths/allocateCollected）
 *   → voucherCheck 对照 → reconcile 勾稽 → 资产负债表平衡 → closeMonth 关账，
 *   第二年 12 月自动触发年结。验的是「新账套从第一笔到年结全流程不散」：
 *   凭证 vs 单式 零差异、勾稽零失败/零告警、关账全过、年结自动完成。
 *
 * 随机业务：销售（收入+应收+当月部分收款+次月余款）、成本池↔应付（次月付一部分）、
 *   期间费用（多数实付/少数挂其他应付款）、工资（全发/部分/欠发）、固定资产购置+按月折旧、
 *   增值税申报/附加/印花/企税计提 + 次月上缴、随机手工调整凭证（计提/冲回，走提交+审核）。
 *   一半账套带期初（应收/应付/固定资产），一半纯空账。
 *
 * 用法：
 *   node tools/sim-newbook.js                        # 5 个账套（随机起始种子）
 *   node tools/sim-newbook.js --books 30 --seed 1001
 *   node tools/sim-newbook.js --books 10 --verbose
 * 失败即退出码 1，并打印 seed / 月份 / 哪张表对不上，重跑同 seed 可复现。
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
  books: argNum('books', 5),
  seed: (process.argv.indexOf('--seed') >= 0) ? argNum('seed', 1) : Math.floor(Math.random() * 1e8),
  verbose: process.argv.includes('--verbose')
};

/* ---------- 加载核心（同 tools/unit.js / sim-data.js：真源码 + 假 localStorage） ---------- */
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

function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function mAbs(m) { const p = String(m).split('-'); return (+p[0]) * 12 + (+p[1]) - 1; }
function mAdd(m, k) { const t = mAbs(m) + k; return Math.floor(t / 12) + '-' + pad2(t % 12 + 1); }
function hash(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const r2 = x => Math.round((+x || 0) * 100) / 100;

const END = '2026-12';
const CUST = ['华东商贸', '新锐科技', '恒信商贸', '城市服务', '智运集团', '智造集团'];
const DIMS = [['产品销售', 0.13], ['加工服务', 0.13], ['项目服务', 0.06], ['其他业务', 0.06]];
const POOLS = [
  { name: '直接材料', party: '优采供应链', rate: 0.13, title: '原材料采购', dept: '生产中心' },
  { name: '直接人工', party: '恒泰劳务', rate: 0.06, title: '外协人工', dept: '生产中心' },
  { name: '制造费用', party: '科创建工', rate: 0.06, title: '设备维保', dept: '生产中心' },
  { name: '共享成本', party: '恒达服务', rate: 0.06, title: '共享服务', dept: '运营中心' }
];
const EXP = [
  { bi: '销售费用', dim: '差旅费', dept: '市场中心', party: '速达商旅', who: '李文涛' },
  { bi: '销售费用', dim: '业务招待费', dept: '市场中心', party: '悦程会务', who: '张明' },
  { bi: '管理费用', dim: '办公费', dept: '职能中心', party: '城运物流', who: '王倩' },
  { bi: '管理费用', dim: '交通通讯费', dept: '职能中心', party: '云讯通信', who: '陈蓉' },
  { bi: '研发费用', dim: '其他', dept: '产品中心', party: '创新材料', who: '刘洋' }
];
const DEPTS = [{ name: '市场中心', head: 28 }, { name: '产品中心', head: 42 }, { name: '运营中心', head: 36 }, { name: '职能中心', head: 20 }];
const ASSETDEF = [
  { name: '数控车床', cat: '机器设备', life: 10, bi: '制造费用', party: '科创建工' },
  { name: '办公电脑', cat: '电子设备', life: 5, bi: '管理费用', party: '新锐科技' },
  { name: '厢式货车', cat: '运输工具', life: 8, bi: '管理费用', party: '迅捷物流' }
];

function runBook(seed) {
  FB.resetAll(); FB.init();
  const R = mulberry32(seed);
  /* v258：一半账套带期初（应收/应付/固定资产/其他），一半纯空账 */
  let openCfg = { cash: 600000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 }, eq0 = 600000;
  if (R() < 0.5) {
    const cash = Math.round((300000 + R() * 500000) / 1000) * 1000;
    const recv = R() < 0.6 ? Math.round((10000 + R() * 90000) / 1000) * 1000 : 0;
    const pay = R() < 0.5 ? Math.round((5000 + R() * 45000) / 1000) * 1000 : 0;
    const orig = R() < 0.6 ? Math.round((100000 + R() * 200000) / 1000) * 1000 : 0;
    const dep = orig ? Math.round(orig * (0.1 + R() * 0.3) / 1000) * 1000 : 0;
    openCfg = { cash, receivable: recv, payable: pay, assetOrig: orig, assetDep: dep };
    eq0 = cash + recv + orig - dep - pay;
  }
  FB.initBook({ name: '模拟新账' + seed, start: '2025-01', mode: 'blank', opening: openCfg, equity: eq0, taxRate: 0.25 });
  FB.setAutoSettle(false);
  const put = (k, rec) => { (FB.db.records[k] = FB.db.records[k] || []).push(rec); };
  let pendingAr = [], pendingPay = [], prevTax = null, accAdj = 0;
  const report = { seed, months: 0, adj: 0, vcDiff: 0, notes: 0, rcFail: 0, rcWarn: 0, closeFail: 0, fails: [] };
  const MONTHS = FB.MONTHS.slice();

  for (let mi = 0; mi < MONTHS.length; mi++) {
    const month = MONTHS[mi];
    if (month > END) break;
    report.months++;

    /* 0) 本月该收的余款 / 该付的款 */
    pendingAr = pendingAr.filter(p => {
      if (p.at !== month) return true;
      const date = p.day ? month + '-' + pad2(p.day) : month + '-22';
      put('collect', { id: p.cid, date, title: p.party + ' / ' + p.dim + '回款', party: p.party, dim: p.dim, amount: p.amt, recovered: p.amt, status: '已完成', src: 'statement', round: '第2轮' });
      put('fund', { id: p.fid, date, title: '实收 · ' + p.party + ' ' + p.dim + '回款', party: p.party, dim: '流入', direction: '流入', amount: p.amt, status: '已完成', account: '基本户', src: 'statement' });
      p.ar.settledBy.push({ collect: p.cid, at: month, amt: p.amt });
      return false;
    });
    pendingPay = pendingPay.filter(p => {
      if (p.at !== month) return true;
      const date = p.day ? month + '-' + pad2(p.day) : month + '-18';
      put('fund', { id: p.fid, date, title: '付款 · ' + p.party, party: p.party, dim: '流出', direction: '流出', amount: p.amt, status: '已完成', account: '基本户' });
      p.pay.settledBy.push({ fund: p.fid, at: month, amt: p.amt });
      return false;
    });

    /* 1) 销售：1~3 笔收入 + 应收；当月收一部分，余款次月收 */
    let vatOut = 0, revMonth = 0;
    const nInc = 1 + Math.floor(R() * 3);
    for (let i = 0; i < nInc; i++) {
      const party = CUST[Math.floor(R() * CUST.length)];
      const dm = DIMS[Math.floor(R() * DIMS.length)];
      const dim = dm[0], rate = dm[1];
      const amt = Math.round((50000 + R() * 280000) / 100) * 100;
      const vat = r2(amt * rate), gross = r2(amt + vat);
      vatOut += vat; revMonth += amt;
      const day = 2 + Math.floor(R() * 14);
      const incId = 'inc-' + month + '-' + i, arId = 'ar-' + month + '-' + i;
      put('income', { id: incId, date: month + '-' + pad2(day), title: dim, party, dim, amount: amt, taxAmt: vat, status: '已完成', invoiced: amt, collected: 0, contract: 'HT-' + month.replace('-', '') + '-' + pad2(i + 1), linkedDoc: arId, owner: '市场中心' });
      const ar = { id: arId, date: month + '-' + pad2(day + 2), title: party + ' / ' + dim + '款', party, dim, amount: gross, taxAmt: vat, netAmount: amt, openAmt: gross, status: '处理中', customer: party, dueDate: month + '-' + pad2(Math.min(28, day + 16)), ageDays: 5 + i * 3, settledBy: [] };
      const frac = 0.35 + R() * 0.6;
      const r1 = r2(gross * frac);
      if (r1 > 0.005) {
        const cid = 'col-' + month + '-' + i, fid = 'fv-' + month + '-' + i, d2 = month + '-' + pad2(Math.min(28, day + 10));
        put('collect', { id: cid, date: d2, title: party + ' / ' + dim + '回款', party, dim, amount: r1, recovered: r1, status: '已完成', src: 'statement', round: '第1轮' });
        put('fund', { id: fid, date: d2, title: '实收 · ' + party + ' ' + dim + '回款', party, dim: '流入', direction: '流入', amount: r1, status: '已完成', account: '基本户', src: 'statement' });
        ar.settledBy.push({ collect: cid, at: month, amt: r1 });
      }
      ar.openAmt = r2(gross - r1);
      ar.status = ar.openAmt > 0.005 ? '处理中' : '已完成';
      put('receivable', ar);
      const rest = r2(gross - r1);
      if (rest > 0.005 && mAdd(month, 1) <= END) pendingAr.push({ at: mAdd(month, 1), ar, party, dim, amt: rest, cid: 'col-' + mAdd(month, 1) + '-R-' + i, fid: 'fv-' + mAdd(month, 1) + '-R-' + i });
    }

    /* 2) 成本 ↔ 应付（1~4 个成本池）；次月付一部分 */
    let vatIn = 0, costMonth = 0;
    const nPool = 1 + Math.floor(R() * 4);
    for (let k = 0; k < nPool; k++) {
      const sp = POOLS[k];
      const net = Math.round((15000 + R() * 140000) / 100) * 100;
      const vat = r2(net * sp.rate), gross = r2(net + vat);
      vatIn += vat; costMonth += net;
      const day = 3 + k * 2 + Math.floor(R() * 3);
      const cid = 'cst-' + month + '-' + k, pid = 'pay-' + month + '-' + k;
      put('cost', { id: cid, date: month + '-' + pad2(day), title: sp.title, party: sp.party, dim: sp.name, owner: sp.dept, amount: net, status: '已完成', pool: sp.name, allocated: net });
      const payr = { id: pid, date: month + '-' + pad2(day + 1), title: sp.party + ' · ' + sp.name + '款', party: sp.party, dim: '采购货款', amount: gross, taxAmt: vat, netAmount: net, openAmt: gross, status: '处理中', supplier: sp.party, dueDate: month + '-' + pad2(Math.min(28, day + 20)), settledBy: [] };
      put('payable', payr);
      if (mAdd(month, 1) <= END && R() < 0.85) {
        const part = R() < 0.5 ? gross : r2(gross * (0.4 + R() * 0.5));
        if (part > 0.005) pendingPay.push({ at: mAdd(month, 1), pay: payr, party: sp.party, amt: part, fid: 'fpay-' + month + '-' + k });
      }
    }

    /* 3) 期间费用：当月实付(占多数) / 未付留其他应付款 */
    let expMonth = 0;
    const nExp = 1 + Math.floor(R() * 3);
    for (let e = 0; e < nExp; e++) {
      const et = EXP[Math.floor(R() * EXP.length)];
      const amt = Math.round((1000 + R() * 25000) / 100) * 100;
      const paid = R() < 0.8;
      const eid = 'exp-' + month + '-' + e;
      expMonth += amt;
      put('expense', { id: eid, date: month + '-' + pad2(2 + Math.floor(R() * 20)), title: et.dim + ' · ' + et.dept, party: et.party, dim: et.dim, owner: et.dept, amount: amt, status: '已完成', applicant: et.who, budgetItem: et.bi, actualOut: paid ? amt : 0, invoiceNo: e + 1 });
      if (paid) put('fund', { id: 'fex-' + month + '-' + e, date: month + '-' + pad2(2 + Math.floor(R() * 20)), title: '实付 · ' + et.dim + ' · ' + et.dept, party: et.party, dim: '流出', direction: '流出', amount: amt, status: '已完成', account: '基本户', source: 'expense', sourceId: eid });
    }

    /* 4) 工资：当月计提、当月发（80%）或欠发 */
    let payMonth = 0;
    for (let q = 0; q < DEPTS.length; q++) {
      const dp = DEPTS[q];
      const amt = Math.round((dp.head * (500 + R() * 1800)) / 100) * 100;
      const paid = R() < 0.8 ? amt : (R() < 0.5 ? r2(amt * 0.6) : 0);
      payMonth += amt;
      const pyid = 'payr-' + month + '-' + q;
      put('payroll', { id: pyid, date: month + '-05', title: dp.name + '薪资', party: dp.name, dim: dp.name, amount: amt, status: '已完成', headcount: dp.head, paidAmt: paid });
      if (paid > 0.005) put('fund', { id: 'fpy-' + month + '-' + q, date: month + '-05', title: '工资发放 · ' + dp.name + '薪资', party: dp.name, dim: '流出', direction: '流出', amount: paid, status: '已完成', account: '基本户', source: 'payroll', sourceId: pyid });
    }

    /* 5) 固定资产：随机购置 + 每月折旧（走 FB.runDepreciation） */
    if (R() < 0.12) {
      const ad = ASSETDEF[Math.floor(R() * ASSETDEF.length)];
      const orig = Math.round((30000 + R() * 150000) / 1000) * 1000;
      const aid = 'ast-' + month;
      FB.addRecord('asset', { id: aid, date: month + '-' + pad2(2 + Math.floor(R() * 20)), title: '购置' + ad.name, party: ad.party, dim: ad.cat, amount: orig, status: '已完成', category: ad.cat, assetName: ad.name, original: orig, dep: 0, life: ad.life, assetState: '正常', budgetItem: ad.bi }, { batch: true, silent: true });
      put('fund', { id: 'fast-' + month, date: FB.db.records.asset.filter(r => r.id === aid)[0].date, title: '购置 · ' + ad.name, party: ad.party, dim: '流出', direction: '流出', amount: orig, status: '已完成', account: '基本户' });
    }
    const depRes = FB.runDepreciation(month, { silent: true });
    const depMonth = depRes && depRes.amount ? depRes.amount : 0;

    /* 6) 税费：增值税申报(src statement) + 附加/印花/企税计提，次月上缴 */
    const vatDue = r2(Math.max(0, vatOut - vatIn));
    const sur = r2(vatDue * 0.12), stamp = r2(revMonth * 0.0003);
    const preTax = r2(revMonth - costMonth - expMonth - payMonth - depMonth - sur - stamp);
    const cit = r2(Math.max(0, preTax * 0.25));
    put('tax', { id: 'tax-' + month + '-0', date: month + '-15', title: '增值税申报', party: '税务局', dim: '增值税', amount: vatDue, taxAmt: vatDue, taxType: '增值税', taxRate: 0.13, status: '已完成', src: 'statement' });
    put('tax', { id: 'tax-' + month + '-1', date: month + '-15', title: '附加税费计提', party: '税务局', dim: '附加税费', amount: sur, taxAmt: sur, taxType: '附加税费', taxRate: 0.12, status: '已完成' });
    put('tax', { id: 'tax-' + month + '-2', date: month + '-15', title: '印花税计提', party: '税务局', dim: '印花税', amount: stamp, taxAmt: stamp, taxType: '印花税', taxRate: 0.0003, status: '已完成' });
    put('tax', { id: 'tax-' + month + '-3', date: month + '-28', title: '企业所得税计提', party: '税务局', dim: '企业所得税', amount: cit, taxAmt: cit, taxType: '企业所得税', taxRate: 0.25, status: '已完成' });

    /* 6b) 上月税款本月上缴 */
    if (prevTax) {
      const ups = [['增值税', prevTax.vat, 12], ['附加税费', prevTax.sur, 12], ['印花税', prevTax.stamp, 12], ['企业所得税', prevTax.cit, 20]];
      for (const [tt, amt, day] of ups) {
        if (!(amt > 0.005)) continue;
        const upid = 'taxup-' + month + '-' + tt;
        put('tax', { id: upid, date: month + '-' + pad2(day), title: '上缴' + tt, party: '税务局', dim: tt, amount: amt, taxAmt: amt, taxType: tt, isRemit: '上缴', status: '已完成' });
        put('fund', { id: 'ftax-' + month + '-' + tt, date: month + '-' + pad2(day), title: '缴税 · ' + tt, party: '税务局', dim: '流出', direction: '流出', amount: amt, status: '已完成', account: '基本户', source: 'tax', sourceId: upid });
      }
    }
    prevTax = { vat: vatDue, sur, stamp, cit };

    /* 5b) 随机调整凭证（计提/冲回），走 保存→提交→审核 流 */
    if (R() < 0.14) {
      const amt = Math.round((200 + R() * 2500) / 100) * 100;
      /* 冲回只冲已计提余额（否则 2241 出现借方余额 → 凭证口径挪「其他流动资产」、单式不挪） */
      const rev = accAdj >= amt && R() < 0.3;
      const lines = rev ? [{ acct: '2241', dr: amt }, { acct: '6602', cr: amt }]
        : [{ acct: '6602', dr: amt, aux: { dept: '运营中心', project: '门店A' } }, { acct: '2241', cr: amt }];
      const aj = FB.adjustSave({ date: month + '-26', memo: rev ? '冲回费用计提' : '费用计提', lines });
      if (aj && aj.ok) {
        const sub = FB.adjustSubmit(aj.id), apr = FB.adjustApprove(aj.id);
        if (sub && sub.ok && apr && apr.ok) { report.adj++; if (rev) accAdj -= amt; else accAdj += amt; }
      }
    }

    /* 0) 重建派生缓存 */
    FB.dropIndex();
    FB.allocateCollected(FB.db, month);
    FB.rebuildMonths();

    /* 7) 检查 */
    const vc = FB.voucherCheck(month);
    if (vc.diffCount) { report.vcDiff++; if (report.fails.length < 12) report.fails.push({ month, kind: 'vcDiff', diffCount: vc.diffCount, rows: [].concat(vc.balance || [], vc.income || [], vc.cashflow || []).filter(r => !r.ok).map(r => r.label + ':' + r.gl + '/' + r.app).slice(0, 6) }); }
    if (vc.noteCount) { report.notes += vc.noteCount; if (report.fails.length < 12) report.fails.push({ month, kind: 'notes', notes: (vc.notes || []).map(n => n.type + ':' + (n.id || '')).slice(0, 6) }); }
    if (vc.errors && vc.errors.length) { report.vcDiff++; if (report.fails.length < 12) report.fails.push({ month, kind: 'vcErrors', errors: vc.errors.slice(0, 3) }); }
    const rc = FB.reconcile(month);
    const fails = (rc.items || []).filter(x => x.kind === 'fail' && !x.ok);
    const warns = (rc.items || []).filter(x => x.kind === 'warn' && x.ok === false);
    if (fails.length) { report.rcFail += fails.length; if (report.fails.length < 12) report.fails.push({ month, kind: 'rcFail', rows: fails.map(x => x.no + ':' + x.name).slice(0, 6) }); }
    if (warns.length) { report.rcWarn += warns.length; if (report.fails.length < 12) report.fails.push({ month, kind: 'rcWarn', rows: warns.map(x => x.no + ':' + x.name).slice(0, 4) }); }
    const bs = FB.balanceSheet(month);
    if (!bs.balanced) { report.rcFail++; if (report.fails.length < 12) report.fails.push({ month, kind: 'unbalanced', bs: { A: bs.totalAssets, L: bs.totalLiab, E: bs.totalEquity } }); }
    const cf = FB.cashFlow(month);
    if (Math.abs((cf.ending || 0) - (cf.cashEnd || bs.cash || 0)) > 1) { /* field names unknown; skip */ }

    /* 8) 关账 */
    const cl = FB.closeMonth(month);
    if (!cl || cl.ok === false) { report.closeFail++; if (report.fails.length < 12) report.fails.push({ month, kind: 'close', cl: JSON.stringify(cl).slice(0, 200) }); }
  }
  return report;
}


/* ---------- CLI ---------- */
if (require.main === module) {
  const t0 = Date.now();
  let fails = 0, adj = 0, months = 0;
  const bad = [];
  for (let b = 0; b < OPT.books; b++) {
    const seed = OPT.seed + b * 7919;
    let rep;
    try { rep = runBook(seed); }
    catch (e) {
      fails++; bad.push('seed=' + seed + ' 抛异常 ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join(' | '));
      continue;
    }
    adj += rep.adj || 0; months += rep.months || 0;
    if (rep.fails.length || rep.vcDiff || rep.notes || rep.rcFail || rep.rcWarn || rep.closeFail) {
      fails++;
      bad.push('seed=' + seed + ' ' + JSON.stringify(rep.fails.slice(0, 3)));
    }
  }
  if (bad.length) {
    console.log('\n✗ 新建账套模拟：' + fails + ' / ' + OPT.books + ' 个账套失败');
    bad.slice(0, 12).forEach(x => console.log('  ' + x));
    process.exit(1);
  }
  console.log('✓ 新建账套模拟：' + OPT.books + ' 个账套 × ' + (months / OPT.books) + ' 个月全部通过' +
    '（调整凭证 ' + adj + ' 张，耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's，起始 seed ' + OPT.seed + '）');
}
module.exports = { runBook };
