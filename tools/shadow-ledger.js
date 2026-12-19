#!/usr/bin/env node
/* 财务工作台 · 影子账本（原型 / 实验工具，不进构建、不改现有功能）
 *
 * 为什么要有它：
 *   现在所有报表都是从「单据 + 多处口径函数」推导出来的（应收余额 = 单据 openAmt 累加、
 *   利润 = 收入 − 成本费用、权益 = 资产 − 负债倒挤）。这种「单式」结构下，
 *   一张单漏记、口径漏一处，账不会报错，只会悄悄差钱。v204–v207 修的几处都是这一型。
 *
 * 这个工具做一件很小的事：把账套里的**业务单据**翻译成**复式凭证**
 *   （每张凭证 借方合计 = 贷方合计），再从凭证推出 科目余额表 / 利润表 / 资产负债表，
 *   并与现行 FB.incomeStatement / FB.balanceSheet 逐项对比。
 *
 *   不变量（两条都能在输出里直接看到）：
 *     1) 每张凭证 借 = 贷
 *     2) 凭证推出的 资产 = 负债 + 权益（含本年利润）
 *   差异就是现行单式口径没表达出来的东西 —— 工具会把差异列出来、并说明原因。
 *
 * 用法：
 *   node tools/shadow-ledger.js --file <导出的备份.json> [--month YYYY-MM] [--vouchers]
 *   node tools/shadow-ledger.js --demo --month 2026-08     （演示数据只适合看输出长什么样）
 *
 * 只读：不写库、不改文件、不联网。跑在 vm 里的 FB 是内存副本。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ------------------------------------------------------------------ 环境 */
function loadFB() {
  const store = Object.create(null);
  const localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    get length() { return Object.keys(store).length; },
    key: (i) => Object.keys(store)[i],
  };
  const ctx = {
    console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite,
    Object, Array, String, Number, Boolean, RegExp, Error,
    setTimeout, clearTimeout, TextEncoder, TextDecoder, localStorage,
  };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  ctx.navigator = { userAgent: 'node' };
  ctx.document = {
    addEventListener() {},
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
    body: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  vm.createContext(ctx);
  vm.runInContext(require(path.join(__dirname, '..', 'tools', 'src-join')).core(), ctx, { filename: 'core.js' });
  const FB = ctx.window.FB;
  FB.init();
  return FB;
}

/* ------------------------------------------------------------------ 科目表 */
const ACCT = {
  '1001': { name: '货币资金', type: 'asset', normal: 'D' },
  '1122': { name: '应收账款', type: 'asset', normal: 'D' },
  '1221': { name: '其他应收款', type: 'asset', normal: 'D' },
  '1601': { name: '固定资产', type: 'asset', normal: 'D' },
  '1602': { name: '累计折旧', type: 'asset', normal: 'C' },
  '2202': { name: '应付账款', type: 'liability', normal: 'C' },
  '2203': { name: '预收账款', type: 'liability', normal: 'C' },
  '2211': { name: '应付职工薪酬', type: 'liability', normal: 'C' },
  '2221': { name: '应交税费', type: 'liability', normal: 'C' },
  '2241': { name: '其他应付款', type: 'liability', normal: 'C' },
  '2501': { name: '短期借款', type: 'liability', normal: 'C' },
  '4001': { name: '实收资本', type: 'equity', normal: 'C' },
  '4104': { name: '未分配利润', type: 'equity', normal: 'C' },
  '6001': { name: '主营业务收入', type: 'revenue', normal: 'C' },
  '6051': { name: '其他业务收入', type: 'revenue', normal: 'C' },
  '6301': { name: '营业外收入', type: 'revenue', normal: 'C' },
  '6401': { name: '主营业务成本', type: 'expense', normal: 'D' },
  '6402': { name: '其他业务成本', type: 'expense', normal: 'D' },
  '6403': { name: '税金及附加', type: 'expense', normal: 'D' },
  '6601': { name: '销售费用', type: 'expense', normal: 'D' },
  '6602': { name: '管理费用', type: 'expense', normal: 'D' },
  '6603': { name: '财务费用', type: 'expense', normal: 'D' },
  '6604': { name: '研发费用', type: 'expense', normal: 'D' },
  '6711': { name: '营业外支出', type: 'expense', normal: 'D' },
  '6801': { name: '所得税费用', type: 'expense', normal: 'D' },
};

const R2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const fmt = (n) => R2(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = (s, n) => { s = String(s); const w = s.replace(/[^\x00-\xff]/g, 'xx').length; return s + ' '.repeat(Math.max(0, n - w)); };
const rpad = (s, n) => { s = String(s); const w = s.replace(/[^\x00-\xff]/g, 'xx').length; return ' '.repeat(Math.max(0, n - w)) + s; };

function expAcct(item) {
  const s = String(item || '');
  if (/营业外/.test(s)) return '6711';
  if (/其他业务/.test(s)) return '6402';
  if (/营业成本|主营业务成本/.test(s)) return '6401';
  if (/销售费用/.test(s)) return '6601';
  if (/管理费用/.test(s)) return '6602';
  if (/研发/.test(s)) return '6604';
  if (/财务费用/.test(s)) return '6603';
  if (/税金及附加/.test(s)) return '6403';
  if (/所得税/.test(s)) return '6801';
  return '6602';
}
function revAcct(r) {
  const s = String(r.dim || '') + ' ' + String(r.title || '');
  if (/营业外/.test(s)) return '6301';
  if (/其他业务/.test(s)) return '6051';
  return '6001';
}
function sideOf(f) {
  if (f.dim === '流入') return 'in';
  if (f.dim === '流出') return 'out';
  if (f.direction) return String(f.direction).indexOf('入') >= 0 ? 'in' : 'out';
  return (+f.amount || 0) >= 0 ? 'in' : 'out';
}
function dayNum(s) {
  const t = Date.parse(String(s || '').slice(0, 10));
  return isNaN(t) ? null : t;
}

/* ------------------------------------------------------------------ 凭证生成 */
function buildLedger(FB) {
  const db = FB.db;
  const live = (k) => (db.records[k] || []).filter((r) => r && r.status !== '已作废');
  const vouchers = [];
  const errors = [];
  const notes = [];
  const stats = { kinds: {} };
  let seq = 0;

  function post(date, memo, kind, id, lines) {
    const ls = lines.filter(Boolean).map((l) => ({ acct: l[0], dr: R2(l[1] || 0), cr: R2(l[2] || 0) }))
      .filter((l) => l.dr !== 0 || l.cr !== 0);
    if (!ls.length) return;
    const dr = R2(ls.reduce((a, l) => a + l.dr, 0));
    const cr = R2(ls.reduce((a, l) => a + l.cr, 0));
    if (Math.abs(dr - cr) > 0.011) errors.push({ date, memo, kind, id, dr, cr });
    seq += 1;
    vouchers.push({ no: seq, date: String(date || '').slice(0, 10), month: String(date || '').slice(0, 7), memo, kind, id, lines: ls });
    stats.kinds[kind] = (stats.kinds[kind] || 0) + 1;
  }
  const rDate = (r) => String(r.date || (r.month ? r.month + '-01' : '')).slice(0, 10);

  /* ---- 0. 建账日余额：期初应收/应付已在 init 单据里但单据只做「挂账」，
     这里统一按 opening 数出一张余额凭证，init 单据不再单独入账（避免双重） ---- */
  const op = db.opening || {};
  const paidIn = R2((db.reports && db.reports.equity) || 0);
  const openCash = R2(op.cash || 0);
  const openRecv = R2(op.receivable || 0);
  const openPay = R2(op.payable || 0);
  const openOrig = R2(op.assetOrig || 0);
  const openDep = R2(op.assetDep || 0);
  const openRetain = R2(openCash + openRecv + openOrig - openDep - openPay - paidIn);
  let bookStart = String((db.meta && db.meta.bookStart) || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(bookStart)) {
    const mons = [];
    Object.keys(db.records || {}).forEach((k) => (db.records[k] || []).forEach((r) => { if (r && r.date) mons.push(String(r.date).slice(0, 7)); }));
    mons.sort();
    bookStart = mons[0] || '1970-01';
  }
  if (openCash || openRecv || openPay || openOrig || openDep || paidIn) {
    post(bookStart + '-01', '建账日余额（期初）', 'opening', 'opening', [
      ['1001', openCash, 0], ['1122', openRecv, 0], ['1601', openOrig, 0],
      ['1602', 0, openDep], ['2202', 0, openPay], ['4001', 0, paidIn],
      openRetain >= 0 ? ['4104', 0, openRetain] : ['4104', -openRetain, 0],
    ]);
  }

  /* ---- 索引 ---- */
  const receivableAll = live('receivable');
  const payableAll = live('payable');
  const collectAll = live('collect');
  const incomeAll = live('income');
  const expenseAll = live('expense');
  const funds = live('fund');
  const taxAll = live('tax');
  const payrollAll = live('payroll');
  const assetAll = live('asset');

  const recvIds = new Set(receivableAll.map((r) => r.id));
  const payIds = new Set(payableAll.map((r) => r.id));

  /* ---- 资产购置 ⇄ 资金流水 配对（同额、相近日期、标题像采购） ---- */
  const acqRecords = assetAll.filter((a) => a.source !== 'depreciation' && (+a.original || +a.amount || 0) > 0);
  const depRecords = assetAll.filter((a) => a.source === 'depreciation');
  const assetFlow = new Map(); // flowId → asset
  const assetMatched = new Map(); // assetId → flowId
  const takenFlow = new Set();
  acqRecords.forEach((a) => {
    const amt = R2(a.original || a.amount || 0);
    const at = dayNum(a.date);
    const cand = funds.filter((f) => !takenFlow.has(f.id) && sideOf(f) === 'out' &&
      Math.abs((+f.amount || 0) - amt) < 0.01 &&
      /购置|购进|采购|购买|购入|设备|机床|资产|建造|工程|车辆|家具/.test(String(f.title || '')) &&
      at != null && Math.abs((dayNum(f.date) || 0) - at) <= 45 * 86400000);
    if (cand.length) {
      const f = cand[0];
      takenFlow.add(f.id);
      assetFlow.set(f.id, a);
      assetMatched.set(a.id, f.id);
    }
  });

  /* ---- 对账单「已收」：collect 单 + 一条同额「实收」流水是一件事，
     两者只记一次 —— 现金走流水，collect 单不再重复冲应收 ---- */
  const collectMatched = new Set();
  funds.filter((f) => f.src === 'statement' && /实收/.test(String(f.title || '')) && sideOf(f) === 'in').forEach((f) => {
    const pay = R2(+f.amount || 0);
    const m = String(f.date || '').slice(0, 7);
    const cand = collectAll.find((c) => !collectMatched.has(c.id) && c.src === 'statement' &&
      String(c.party || '') === String(f.party || '') && String(c.date || '').slice(0, 7) === m &&
      Math.abs((c.settled != null ? +c.settled : +c.amount || 0) - pay) < 0.01);
    if (cand) collectMatched.add(cand.id);
  });

  /* ---- 工资发放流水（无 source、标题像工资）：对应 应付职工薪酬 ---- */
  const wageFlows = new Set();
  funds.forEach((f) => {
    /* v230：工资单自动生成的发放流水（source:'payroll'）也算工资发放流水 */
    if (f.source === 'payroll') { wageFlows.add(f.id); return; }
    if (!f.source && sideOf(f) === 'out' && /工资|薪酬|奖金/.test(String(f.title || '')) && !takenFlow.has(f.id)) wageFlows.add(f.id);
  });

  /* ---- 1. 资金流水（现金以流水为准：现行「货币资金」也是按 fund 推的） ---- */
  funds.forEach((f) => {
    const t = String(f.title || '');
    const src = String(f.source || '');
    const pay = R2(Math.abs(+f.amount || 0));
    if (pay < 0.005) return;
    const inFlow = sideOf(f) === 'in';
    let cp = '';
    if (src === 'expense') cp = '2241';
    else if (src === 'tax') cp = '2221';
    else if (src === 'income') cp = '1122';
    else if (assetFlow.has(f.id)) cp = '1601';
    else if (f.src === 'statement' && /实收/.test(t)) cp = '1122';
    else if (f.src === 'statement' && /实付/.test(t)) cp = '2202';
    else if (wageFlows.has(f.id)) cp = '2211';
    else if (/还款/.test(t)) cp = '2501';
    else if (/借款|贷款/.test(t)) cp = '2501';
    else if (/利息|手续费/.test(t)) cp = '6603';
    else if (/分红|利润分配/.test(t)) cp = '4104';
    else if (/投资款|实收资本|增资|注资|股东投入/.test(t)) cp = '4001';
    else if (/押金|保证金/.test(t)) cp = '1221';
    else if (/付款|支付|货款|采购/.test(t)) cp = '2202';
    else if (/回款|收款|销售/.test(t)) cp = '1122';
    if (!cp) {
      cp = inFlow ? '2241' : '1221';
      notes.push({ type: 'unclassified', id: f.id, date: f.date, title: t, amount: pay });
    }
    if (inFlow) post(rDate(f), '资金流入 · ' + t, 'fund', f.id, [['1001', pay, 0], [cp, 0, pay]]);
    else post(rDate(f), '资金流出 · ' + t, 'fund', f.id, [[cp, pay, 0], ['1001', 0, pay]]);
  });

  /* ---- 2. 应收 / 应付单据 ---- */
  receivableAll.forEach((r) => {
    if (r.init) return; // 期初已在一张余额凭证里
    const d = rDate(r);
    const amt = R2(+r.amount || 0);
    if (Math.abs(amt) < 0.005) return;
    if (r.src === 'stmtOpen') {
      post(d, '期初调整 · ' + (r.party || ''), 'receivable', r.id,
        amt >= 0 ? [['1122', amt, 0], ['4104', 0, amt]] : [['4104', -amt, 0], ['1122', 0, -amt]]);
      return;
    }
    const tax = R2(+r.taxAmt || 0);
    const net = r.netAmount != null ? R2(+r.netAmount) : R2(amt - tax);
    post(d, '应收 · ' + (r.title || r.party || ''), 'receivable', r.id,
      [['1122', amt, 0], [revAcct(r), 0, net], tax ? ['2221', 0, tax] : null]);
  });

  payableAll.forEach((r) => {
    if (r.init) return;
    const d = rDate(r);
    const amt = R2(+r.amount || 0);
    if (Math.abs(amt) < 0.005) return;
    if (r.src === 'stmtOpen') {
      post(d, '期初调整 · ' + (r.party || ''), 'payable', r.id,
        amt >= 0 ? [['4104', amt, 0], ['2202', 0, amt]] : [['2202', -amt, 0], ['4104', 0, -amt]]);
      return;
    }
    const tax = R2(+r.taxAmt || 0);
    const linkedEx = expenseAll.find((e) => e.linkedDoc === r.id);
    const net = r.netAmount != null ? R2(+r.netAmount) : (linkedEx ? R2(+linkedEx.amount || 0) : R2(amt - tax));
    const ea = expAcct(linkedEx ? linkedEx.budgetItem : (r.budgetItem || ''));
    post(d, '应付 · ' + (r.title || r.party || ''), 'payable', r.id,
      [[ea, net, 0], tax ? ['2221', tax, 0] : null, ['2202', 0, amt]]);
  });

  /* ---- 3. 收款单：有「实收」流水的已在上面的流水里记过；期初冲减不进损益、不动现金 ---- */
  collectAll.forEach((c) => {
    const amt = R2(+c.amount || 0);
    if (String(c.src || '') === 'stmtOpen') {
      if (amt) post(rDate(c), '应收期初调整（冲减）', 'collect', c.id, [['4104', amt, 0], ['1122', 0, amt]]);
      return;
    }
    if (collectMatched.has(c.id) || amt < 0.005) return;
    notes.push({ type: 'unmatched_collect', id: c.id, date: c.date, title: c.title || '', party: c.party || '', amount: amt });
    post(rDate(c), '收款单（无对应流水）· ' + (c.party || ''), 'collect', c.id, [['4104', amt, 0], ['1122', 0, amt]]);
  });

  /* ---- 4. 收入单（对账单生成、挂了应收单选单据的已在那张应收里记过） ---- */
  incomeAll.forEach((r) => {
    if (r.linkedDoc && recvIds.has(r.linkedDoc)) return;
    const d = rDate(r);
    const amt = R2(+r.amount || 0);
    if (!d || amt < 0.005) return;
    const tax = R2(+r.taxAmt || 0);
    if (tax > 0.005) {
      const gross = r.grossAmount != null ? R2(+r.grossAmount) : R2(amt + tax);
      post(d, '收入 · ' + (r.title || r.party || ''), 'income', r.id, [['1122', gross, 0], [revAcct(r), 0, amt], ['2221', 0, tax]]);
    } else {
      post(d, '收入 · ' + (r.title || r.party || ''), 'income', r.id, [['1122', amt, 0], [revAcct(r), 0, amt]]);
    }
    const paidField = R2(+r.actualIn || 0);
    const linked = funds.filter((f) => f.source === 'income' && f.sourceId === r.id).reduce((a, f) => a + R2(+f.amount || 0), 0);
    const gap = R2(paidField - linked);
    if (gap > 0.005) post(d, '收入实收（无流水，按 actualIn 补记）', 'income', r.id, [['1001', gap, 0], ['1122', 0, gap]]);
  });

  /* ---- 5. 费用单（挂应付的已在那张应付里记过） ---- */
  expenseAll.forEach((r) => {
    if (r.linkedDoc && payIds.has(r.linkedDoc)) return;
    const d = rDate(r);
    const amt = R2(+r.amount || 0);
    if (!d || amt < 0.005) return;
    post(d, '费用 · ' + (r.title || ''), 'expense', r.id, [[expAcct(r.budgetItem), amt, 0], ['2241', 0, amt]]);
    const paidField = R2(+r.actualOut || 0);
    const linked = funds.filter((f) => f.source === 'expense' && f.sourceId === r.id).reduce((a, f) => a + R2(+f.amount || 0), 0);
    const gap = R2(paidField - linked);
    if (gap > 0.005) post(d, '费用已付（无流水，按 actualOut 补记）', 'expense', r.id, [['2241', gap, 0], ['1001', 0, gap]]);
  });

  /* ---- 6. 工资：计提进管理费用，发放走「发放工资」流水 ---- */
  payrollAll.forEach((r) => {
    const d = rDate(r);
    const amt = R2(+r.amount || 0);
    if (!d || amt < 0.005) return;
    post(d, '工资 · ' + (r.title || ''), 'payroll', r.id, [['6602', amt, 0], ['2211', 0, amt]]);
    const paidField = R2(+r.paidAmt || 0);
    const m = String(d).slice(0, 7);
    const hasFlow = funds.some((f) => wageFlows.has(f.id) && String(f.date || '').slice(0, 7) === m &&
      (f.source === 'payroll' ? f.sourceId === r.id : true));
    if (paidField > 0.005 && !hasFlow) post(d, '工资发放（无流水，按 paidAmt 补记）', 'payroll', r.id, [['2211', paidField, 0], ['1001', 0, paidField]]);
  });

  /* ---- 7. 税单 ---- */
  const taxFlowIds = new Set(funds.filter((f) => f.source === 'tax' && f.sourceId).map((f) => f.sourceId));
  taxAll.forEach((r) => {
    const d = rDate(r);
    const amt = R2(Math.abs(+r.amount || 0) || Math.abs(+r.taxAmt || 0));
    if (!d || amt < 0.005) return;
    if (r.src === 'statement') return; // 销项 / 进项税已随应收 / 应付那张凭证入账
    if (String(r.isRemit || '') === '上缴') {
      if (taxFlowIds.has(r.id)) return; // 「缴税」流水已记了现金，税单不再重复
      post(d, '缴税 · ' + (r.taxType || r.title || ''), 'tax', r.id, [['2221', amt, 0], ['1001', 0, amt]]);
      return;
    }
    const tt = String(r.taxType || r.title || '');
    if (/增值税/.test(tt) && !/附加/.test(tt)) {
      notes.push({ type: 'manual_vat_accrual', id: r.id, date: r.date, taxType: tt, amount: amt });
      return;
    }
    const acct = (/所得税/.test(tt) && !/个人所得税/.test(tt)) ? '6801' : '6403';
    post(d, '计提税 · ' + tt, 'tax', r.id, [[acct, amt, 0], ['2221', 0, amt]]);
  });

  /* ---- 8. 固定资产：购置在流水里记；折旧在这里记 ---- */
  acqRecords.forEach((a) => {
    if (assetMatched.has(a.id)) return;
    const amt = R2(a.original || a.amount || 0);
    notes.push({ type: 'asset_without_flow', id: a.id, date: a.date, title: a.assetName || a.title || '', amount: amt });
    post(rDate(a), '购置资产（无同额流水）· ' + (a.assetName || a.title || ''), 'asset', a.id, [['1601', amt, 0], ['2241', 0, amt]]);
  });
  depRecords.forEach((r) => {
    const amt = R2(+r.dep || 0);
    if (amt < 0.005) return;
    const orig = assetAll.find((a) => a.id === r.assetId);
    const ea = expAcct(orig ? (orig.budgetItem || '管理费用') : (r.budgetItem || '管理费用'));
    post(rDate(r), '折旧 · ' + (orig ? (orig.assetName || orig.title || '') : (r.title || '')), 'depreciation', r.id, [[ea, amt, 0], ['1602', 0, amt]]);
  });

  vouchers.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no));
  return { vouchers, errors, notes, stats, bookStart };
}

/* ------------------------------------------------------------------ 汇总 */
function sumUp(ledger, month) {
  const upTo = String(month).slice(0, 7);
  const bal = {}; // acct → {dr, cr}
  const monthPl = {}; // acct → {dr, cr} 当月
  const yearPl = {}; // 本年累计
  const year = upTo.slice(0, 4);
  let totalDr = 0, totalCr = 0, cnt = 0;
  Object.keys(ACCT).forEach((c) => { bal[c] = { dr: 0, cr: 0 }; monthPl[c] = { dr: 0, cr: 0 }; yearPl[c] = { dr: 0, cr: 0 }; });
  ledger.vouchers.forEach((v) => {
    if (!v.month || v.month > upTo) return;
    cnt += 1;
    v.lines.forEach((l) => {
      bal[l.acct] = bal[l.acct] || { dr: 0, cr: 0 };
      bal[l.acct].dr = R2(bal[l.acct].dr + l.dr);
      bal[l.acct].cr = R2(bal[l.acct].cr + l.cr);
      totalDr = R2(totalDr + l.dr); totalCr = R2(totalCr + l.cr);
    });
    if (v.month === upTo) {
      v.lines.forEach((l) => {
        monthPl[l.acct] = monthPl[l.acct] || { dr: 0, cr: 0 };
        monthPl[l.acct].dr = R2(monthPl[l.acct].dr + l.dr);
        monthPl[l.acct].cr = R2(monthPl[l.acct].cr + l.cr);
      });
    }
    if (String(v.date || '').slice(0, 4) === year) {
      v.lines.forEach((l) => {
        yearPl[l.acct] = yearPl[l.acct] || { dr: 0, cr: 0 };
        yearPl[l.acct].dr = R2(yearPl[l.acct].dr + l.dr);
        yearPl[l.acct].cr = R2(yearPl[l.acct].cr + l.cr);
      });
    }
  });
  const balance = (c) => R2((bal[c] ? bal[c].dr : 0) - (bal[c] ? bal[c].cr : 0)); // 借正贷负
  const plOf = (map, c) => {
    const m = map[c] || { dr: 0, cr: 0 };
    return R2(m.dr - m.cr);
  };
  const plSum = (map, codes) => R2(codes.reduce((a, c) => a + plOf(map, c), 0));
  const revCodes = ['6001', '6051', '6301'];
  const expCodes = ['6401', '6402', '6403', '6601', '6602', '6603', '6604', '6711', '6801'];
  const yearProfit = R2(-(plSum(yearPl, revCodes) + plSum(yearPl, expCodes)));
  const monthProfit = R2(-(plSum(monthPl, revCodes) + plSum(monthPl, expCodes)));
  return { upTo, bal, monthPl, yearPl, totalDr, totalCr, cnt, balance, plOf, plSum, yearProfit, monthProfit, revCodes, expCodes };
}

/* ------------------------------------------------------------------ 对比（现行报表） */
const num = (v) => {
  if (typeof v === 'number') return v;
  const n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, ''));
  return isFinite(n) ? n : 0;
};
function lineVal(lines, label) {
  const x = (lines || []).find((l) => l.label === label);
  return x ? num(x.value) : null;
}

function main() {
  const argv = process.argv.slice(2);
  let file = '', month = '', showVouchers = false, demo = false, asJson = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file') file = argv[++i];
    else if (argv[i] === '--month') month = argv[++i];
    else if (argv[i] === '--vouchers') showVouchers = true;
    else if (argv[i] === '--demo') demo = true;
    else if (argv[i] === '--json') asJson = true;
  }
  const FB = loadFB();
  if (file) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    FB.importData(raw);
    if (raw && raw.books && raw.books[0] && typeof FB.switchBook === 'function') FB.switchBook(raw.books[0].id);
    if (raw && raw.books && raw.books.length > 1) console.log('提示：备份里有 ' + raw.books.length + ' 个账套，取第一个 ' + raw.books[0].name);
  } else if (!demo) {
    console.error('用法：node tools/shadow-ledger.js --file <备份.json> [--month YYYY-MM] [--vouchers]');
    console.error('     node tools/shadow-ledger.js --demo [--month YYYY-MM]');
    process.exit(2);
  }
  const db = FB.db;
  if (!month) {
    let mx = String((db.meta && db.meta.dataEnd) || '').slice(0, 7);
    Object.keys(db.records || {}).forEach((k) => (db.records[k] || []).forEach((r) => {
      const m = String((r && r.date) || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m) && (!mx || m > mx)) mx = m;
    }));
    month = mx || '2026-01';
  }
  const basis = (typeof FB.basis === 'function') ? FB.basis() : 'accrual';
  const ledger = buildLedger(FB);
  const s = sumUp(ledger, month);

  /* ---- 现行报表 ---- */
  let appIs = null, appBs = null;
  try { appIs = FB.incomeStatement(month); } catch (e) {}
  try { appBs = FB.balanceSheet(month); } catch (e) {}

  /* ---- 影子报表 ---- */
  const gl = {
    cash: R2(s.balance('1001')),
    ar: R2(s.balance('1122')),
    oar: R2(s.balance('1221')),
    faOrig: R2(s.balance('1601')),
    dep: R2(-s.balance('1602')),
    ap: R2(-(s.balance('2202'))),
    adv: R2(-s.balance('2203')),
    wage: R2(-s.balance('2211')),
    tax: R2(-s.balance('2221')),
    ol: R2(-s.balance('2241')),
    loan: R2(-s.balance('2501')),
    capital: R2(-s.balance('4001')),
    retained: R2(-s.balance('4104')),
    yearProfit: s.yearProfit,
  };
  gl.faNet = R2(gl.faOrig - gl.dep);
  gl.totalAssets = R2(gl.cash + gl.ar + gl.oar + gl.faNet);
  gl.totalLiab = R2(gl.ap + gl.adv + gl.wage + gl.tax + gl.ol + gl.loan);
  gl.totalEquity = R2(gl.capital + gl.retained + gl.yearProfit);
  const eqDiff = R2(gl.totalAssets - gl.totalLiab - gl.totalEquity);

  const mApp = {
    rev: appIs ? appIs.rev : 0, cost: appIs ? appIs.cost : 0, sur: appIs ? appIs.taxSurcharge : 0,
    sell: appIs ? appIs.sell : 0, admin: appIs ? appIs.admin : 0, rd: appIs ? appIs.rd : 0,
    fin: appIs ? appIs.fin : 0, nonOpIn: appIs ? appIs.nonOpIn : 0, nonOpOut: appIs ? appIs.nonOpOut : 0,
    incomeTax: appIs ? appIs.incomeTax : 0, net: appIs ? appIs.netProfit : 0, profitTotal: appIs ? appIs.profitTotal : 0,
    payroll: appIs ? appIs.payroll : 0,
  };
  const mGl = {
    rev: R2(-s.plSum(s.monthPl, ['6001', '6051'])),
    cost: s.plSum(s.monthPl, ['6401', '6402']),
    sur: s.plSum(s.monthPl, ['6403']),
    sell: s.plSum(s.monthPl, ['6601']),
    admin: s.plSum(s.monthPl, ['6602']),
    rd: s.plSum(s.monthPl, ['6604']),
    fin: s.plSum(s.monthPl, ['6603']),
    nonOpIn: R2(-s.plSum(s.monthPl, ['6301'])),
    nonOpOut: s.plSum(s.monthPl, ['6711']),
    incomeTax: s.plSum(s.monthPl, ['6801']),
  };
  mGl.profitTotal = R2(mGl.rev - mGl.cost - mGl.sur - mGl.sell - mGl.admin - mGl.rd - mGl.fin + mGl.nonOpIn - mGl.nonOpOut);
  mGl.net = R2(mGl.profitTotal - mGl.incomeTax);

  if (asJson) {
    console.log(JSON.stringify({
      book: (db.settings && db.settings.bookName) || '', month, basis,
      ledger: { vouchers: ledger.vouchers.length, throughMonth: s.cnt, totalDr: s.totalDr, totalCr: s.totalCr, errors: ledger.errors, notes: ledger.notes },
      gl, glIs: mGl, app, appIs: mApp,
    }, null, 2));
    return;
  }

  console.log('\n──────── 影子账本 · ' + ((db.settings && db.settings.bookName) || '未命名') + ' · ' + month + ' ────────');
  console.log('凭证：全部 ' + ledger.vouchers.length + ' 张（截至本月 ' + s.cnt + ' 张），借方合计 ' + fmt(s.totalDr) + '，贷方合计 ' + fmt(s.totalCr) +
    '  ' + (Math.abs(s.totalDr - s.totalCr) < 0.02 ? '✓ 试算平衡' : '✗ 试算不平'));
  console.log('凭证借贷平衡：' + (ledger.errors.length ? '✗ ' + ledger.errors.length + ' 张不平' : '✓ 全部平'));

  console.log('\n【科目余额表（截至 ' + month + '）】');
  Object.keys(ACCT).forEach((c) => {
    const b = s.bal[c] || { dr: 0, cr: 0 };
    if (Math.abs(b.dr) < 0.005 && Math.abs(b.cr) < 0.005) return;
    const net = R2(b.dr - b.cr);
    const dir = net > 0 ? '借' : (net < 0 ? '贷' : '平');
    console.log('  ' + c + ' ' + pad(ACCT[c].name, 14) + rpad(fmt(Math.abs(net)), 16) + ' ' + dir);
  });

  /* 对比表 */
  const rows = [];
  function cmp(label, glv, appv, hint) {
    const diff = R2((glv || 0) - (appv == null ? 0 : appv));
    rows.push({ label, gl: glv, app: appv, diff, ok: appv != null && Math.abs(diff) < 0.02, hint: hint || '' });
  }
  if (appBs) {
    const a = appBs.assets || [], l = appBs.liabs || [], e = appBs.equity || [];
    cmp('货币资金', gl.cash, lineVal(a, '货币资金'));
    cmp('应收账款', gl.ar, lineVal(a, '应收账款'), '其他应收款 ' + fmt(gl.oar));
    cmp('固定资产原值', gl.faOrig, lineVal(a, '固定资产原值'));
    const appDep = lineVal(a, '减：累计折旧');
    cmp('减：累计折旧', gl.dep, appDep == null ? null : Math.abs(appDep));
    cmp('应付账款', gl.ap, lineVal(l, '应付账款'));
    cmp('应交税费', gl.tax, lineVal(l, '应交税费'));
    cmp('负债合计', gl.totalLiab, appBs.totalLiab, '影子的其他应付/工资/预收/借款合计 ' + fmt(R2(gl.ol + gl.wage + gl.adv + gl.loan)));
    cmp('资产合计', gl.totalAssets, appBs.totalAssets);
    cmp('所有者权益合计', gl.totalEquity, appBs.totalEquity,
      '影子未分配利润 ' + fmt(gl.retained) + '，本年利润 ' + fmt(gl.yearProfit) + '，实收资本 ' + fmt(gl.capital));
    console.log('\n【资产负债表对比】' + pad('', 18) + rpad('影子账本', 14) + rpad('现行报表', 14) + rpad('差', 14));
    rows.forEach((r) => {
      console.log('  ' + pad(r.label, 18) + rpad(fmt(r.gl), 14) + rpad(r.app == null ? '—' : fmt(r.app), 14) +
        rpad(fmt(r.diff), 14) + (r.ok ? '✓' : '✗') + (r.hint ? '  · ' + r.hint : ''));
    });
    if (appBs.equityAdjust != null && Math.abs(appBs.equityAdjust) > 0.02) console.log('  · 现行报表的「平衡差额（未联动损益）」= ' + fmt(appBs.equityAdjust));
  }

  if (appIs) {
    console.log('\n【利润表对比（' + month + ' 当月）】');
    const r2 = [];
    const c2 = (label, glv, appv, note) => { const diff = R2(glv - (appv || 0)); r2.push({ label, gl: glv, app: appv || 0, diff, ok: Math.abs(diff) < 0.02, note: note || '' }); };
    c2('营业收入', mGl.rev, mApp.rev);
    c2('营业成本', mGl.cost, mApp.cost);
    c2('税金及附加', mGl.sur, mApp.sur);
    c2('销售费用', mGl.sell, mApp.sell);
    c2('研发费用', mGl.rd, mApp.rd);
    c2('财务费用', mGl.fin, mApp.fin);
    c2('管理费用（影子含工资）', mGl.admin, R2((mApp.admin || 0) + (mApp.payroll || 0)), '现行：管理费用 ' + fmt(mApp.admin) + ' + 职工薪酬 ' + fmt(mApp.payroll));
    c2('营业外收入', mGl.nonOpIn, mApp.nonOpIn);
    c2('营业外支出', mGl.nonOpOut, mApp.nonOpOut);
    c2('利润总额', mGl.profitTotal, mApp.profitTotal);
    c2('所得税费用', mGl.incomeTax, mApp.incomeTax);
    c2('净利润', mGl.net, mApp.net);
    r2.forEach((r) => {
      console.log('  ' + pad(r.label, 24) + rpad(fmt(r.gl), 14) + rpad(fmt(r.app), 14) + rpad(fmt(r.diff), 12) + (r.ok ? '✓' : '✗') + (r.note ? '  · ' + r.note : ''));
    });
  }

  console.log('\n【凭证推出的恒等式】资产 ' + fmt(gl.totalAssets) + ' = 负债 ' + fmt(gl.totalLiab) + ' + 权益 ' + fmt(gl.totalEquity) +
    '  ' + (Math.abs(eqDiff) < 0.02 ? '✓' : '✗ 差 ' + fmt(eqDiff)));

  if (ledger.notes.length) {
    console.log('\n【需要人看一眼的分录（' + ledger.notes.length + ' 条）】');
    const cnt = {};
    ledger.notes.forEach((n) => { cnt[n.type] = (cnt[n.type] || 0) + 1; });
    Object.keys(cnt).forEach((t) => console.log('  · ' + t + ' × ' + cnt[t]));
    ledger.notes.slice(0, 12).forEach((n) => console.log('     ' + (n.date || '') + ' ' + (n.title || n.taxType || n.party || '') + '  ' + fmt(n.amount || 0)));
    if (ledger.notes.length > 12) console.log('     … 还有 ' + (ledger.notes.length - 12) + ' 条');
  }
  if (ledger.errors.length) {
    console.log('\n【不平的凭证（' + ledger.errors.length + ' 张）】');
    ledger.errors.slice(0, 5).forEach((e) => console.log('  ' + e.date + ' ' + e.memo + ' 借 ' + fmt(e.dr) + ' 贷 ' + fmt(e.cr)));
  }
  if (showVouchers) {
    console.log('\n【全部凭证】');
    ledger.vouchers.forEach((v) => {
      if (v.month && v.month > month.slice(0, 7)) return;
      console.log(v.no + '. ' + v.date + ' ' + v.memo);
      v.lines.forEach((l) => console.log('     ' + pad(l.acct + ' ' + ACCT[l.acct].name, 20) + rpad(l.dr ? fmt(l.dr) : '', 14) + rpad(l.cr ? fmt(l.cr) : '', 14)));
    });
  }
}

main();
