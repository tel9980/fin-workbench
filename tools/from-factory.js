#!/usr/bin/env node
/*
 * factory-accounting  →  财务工作台
 * 把 factory-accounting 的 /export-all 导出包，转成「财务工作台」能直接「从备份恢复」的 JSON。
 *
 * 用法：
 *   node tools/from-factory.js /path/to/factory-export.json -o /tmp/fb-import.json
 *   node tools/from-factory.js 导出包.json --book 2          # 多账本包里挑第 2 本
 *   node tools/from-factory.js 导出包.json --dry              # 只打印映射报告，不写文件
 *
 * 设计原则（重要）：
 *   1. 只做**能一一对应**的映射：映射不上的一律进 skipped 清单，写清「为什么没映射」「多少行」，
 *      绝不悄悄丢数据、也不为了凑数硬塞进某个模块。
 *   2. 金额一律 round2；日期一律 YYYY-MM-DD；月份一律 YYYY-MM。
 *   3. 余额序列（资金/应收/应付）在转换时就按明细推好，导入后第一次打开图表就是对的，
 *      不依赖程序里的种子逻辑。
 *   4. 回款只有一个数据源：收款单（collect）。收入单的「回款金额」是收款单的分摊结果，
 *      这样「勾稽第 13 项」在导入后天然成立。
 */
'use strict';

const fs = require('fs');
const path = require('path');

/* ---------- 小工具 ---------- */
const r2 = (n) => Math.round(((+n || 0) + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100;
const num = (n) => (+n || 0);

function day(x) {
  // factory 的时间字段有 'YYYY-MM-DD HH:mm:ss' 也有 ISO，统一切成 YYYY-MM-DD
  if (!x) return '';
  const s = String(x).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  const t = new Date(s);
  if (!isNaN(t)) return t.toISOString().slice(0, 10);
  return '';
}
const mon = (x) => day(x).slice(0, 7);

function monthsBetween(a, b) {
  const [y1, m1] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

const STATUS = { done: '已完成', doing: '处理中', wait: '待审核', todo: '未开始', void: '已作废' };

/* ---------- 读入 ---------- */
function loadPack(file, wantBook) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (raw && raw.kind === 'factory-accounting-multi' && Array.isArray(raw.books)) {
    const books = raw.books;
    const hit = wantBook
      ? books.find((b) => String(b.book_id) === String(wantBook))
      : books[0];
    if (!hit) throw new Error('导出包里没有第 ' + wantBook + ' 本账，可选：' + books.map((b) => b.book_id).join(', '));
    const pkg = hit.pkg || {};
    return { tables: pkg.tables || {}, book: hit.book || '', bookId: String(hit.book_id), at: pkg.at || raw.exported_at, kind: 'multi', bookCount: books.length };
  }
  if (raw && raw.tables) {
    return { tables: raw.tables, book: raw.book || '', bookId: String(raw.book_id || '1'), at: raw.at, kind: 'single', bookCount: 1 };
  }
  throw new Error('不是 factory-accounting 的导出包（缺少 tables 字段）');
}

/* ---------- 转换 ---------- */
function convert(pack) {
  const T = pack.tables;
  const rows = (t) => (Array.isArray(T[t]) ? T[t] : []);
  const recs = {};
  const put = (k, r) => { (recs[k] = recs[k] || []).push(r); };
  const skipped = {};     // 真正没搬过去的表
  const consumed = {};    // 已经搬过去的源表（不等于丢失）
  const skip = (t, why) => {
    const n = rows(t).length;
    if (!n) return;
    skipped[t] = { rows: n, why };
  };
  const used = (t, why) => {
    const n = rows(t).length;
    if (!n) return;
    consumed[t] = { rows: n, why };
  };

  // 账户表：account_id → 名称（资金流水上的「哪张卡」）
  const accName = {};
  rows('accounts').forEach((a) => { accName[num(a.id)] = String(a.name || '基本户'); });

  // 订单表：id → 订单（收款流水要回填客户与业务维度）
  const orderById = {};
  rows('orders').forEach((o) => { orderById[num(o.id)] = o; });

  /* 收入 + 应收：来自 orders */
  rows('orders').forEach((o) => {
    const id = num(o.id);
    const date = day(o.created_at);
    if (!date) return;
    const price = r2(o.price);
    const paid = r2(o.paid);
    const off = r2(o.written_off);
    const open = r2(price - paid - off);
    const dim = String(o.process || '').trim() ? '加工服务' : '加工服务';
    const title = String(o.item_name || '').trim() || ('加工订单 #' + id);
    put('income', {
      id: 'INC-' + id, date, month: mon(date), title, party: String(o.customer || ''),
      dim, amount: price, status: o.status === 2 ? STATUS.done : (o.status === 1 ? STATUS.doing : STATUS.wait),
      collected: 0, invoiced: 0, contract: 'ORD-' + id, target: 0
    });
    if (open > 0.005) {
      put('receivable', {
        id: 'AR-' + id, date, month: mon(date), title, party: String(o.customer || ''),
        dim, amount: price,
        status: STATUS.doing,
        openAmt: open,
        ageDays: Math.max(0, Math.round((Date.now() - new Date(date + 'T00:00:00').getTime()) / 86400000)),
        dueDate: day(o.deliver_date || o.due_date || ''),
        customer: String(o.customer || '')
      });
    }
  });

  /* 收款单（collect）+ 资金流入：来自 ledger */
  const collectApp = {};   // incomeId → 合计回款
  rows('ledger').forEach((l) => {
    const id = num(l.id);
    const date = day(l.created_at);
    if (!date) return;
    const amt = r2(l.amount);
    const inFlow = String(l.direction) === 'in';
    const ref = String(l.ref_type || '');
    const refId = num(l.ref_id);
    const acc = accName[num(l.account_id)] || '基本户';
    const memo = String(l.remark || '').trim();

    // 不动现金的（预收预付抵扣、摊销）不记资金台账，否则现金凭空多出来
    if (num(l.cash) === 1) {
      put('fund', {
        id: 'FUND-' + id, date, month: mon(date),
        title: memo || (inFlow ? '收款' : '付款'),
        party: ref === 'order' ? String((orderById[refId] || {}).customer || '') : '',
        dim: inFlow ? '流入' : '流出', amount: amt, status: STATUS.done,
        direction: inFlow ? '流入' : '流出', account: acc
      });
    }

    if (ref === 'order' && inFlow) {
      const o = orderById[refId] || {};
      put('collect', {
        id: 'COL-' + id, date, month: mon(date),
        title: (memo || '回款') + ' · 订单#' + refId,
        party: String(o.customer || ''), dim: '加工服务', amount: amt, status: STATUS.done,
        recovered: amt, round: '第1轮', promiseDate: '', ageDays: 0, linkId: 'INC-' + refId
      });
      const key = 'INC-' + refId;
      collectApp[key] = r2((collectApp[key] || 0) + amt);
    } else if (ref === 'expense') {
      put('expense', {
        id: 'EXP-' + id, date, month: mon(date),
        title: memo || ('支出 · ' + String(l.category || '其他')),
        party: String(l.operator || ''), dim: String(l.category || '其他'),
        amount: amt, status: STATUS.done,
        applicant: String(l.operator || ''), budgetItem: String(l.category || '其他'),
        invoiceNo: String(l.inv_state) === 'yes' ? 1 : 0
      });
    }
  });

  // 回款金额 = 收款单分摊结果（收入单不再自己记回款）
  (recs.income || []).forEach((r) => {
    r.collected = r2(Math.min(collectApp[r.id] || 0, r.amount));
  });

  /* 应付：来自 payables */
  rows('payables').forEach((p) => {
    const id = num(p.id);
    const date = day(p.created_at);
    if (!date) return;
    const amt = r2(p.amount);
    const open = r2(amt - r2(p.paid) - r2(p.written_off));
    put('payable', {
      id: 'AP-' + id, date, month: mon(date),
      title: String(p.remark || '').trim() || ('应付 · ' + String(p.supplier || '')),
      party: String(p.supplier || ''), dim: String(p.category || '采购货款'),
      amount: amt, status: open > 0.005 ? STATUS.doing : STATUS.done,
      openAmt: open, paid: r2(p.paid), dueDate: day(p.due_date || ''),
      supplier: String(p.supplier || '')
    });
  });

  /* 发票：来自 invoices */
  rows('invoices').forEach((v) => {
    const id = num(v.id);
    const date = day(v.date || v.created_at);
    if (!date) return;
    const out = String(v.type || 'out') !== 'in';
    const tax = r2(v.tax);
    const amt = r2(v.amount);
    const no = String(v.no || '');
    put('invoice', {
      id: 'INV-' + id, date, month: mon(date),
      title: (out ? '销项发票 ' : '进项发票 ') + (no || ('#' + id)),
      party: String(v.party || ''), dim: no ? '增值税专用发票' : '增值税普通发票',
      amount: amt, status: STATUS.done,
      type: out ? '销项' : '进项', invoiceNo: no, taxAmt: tax, invoiced: amt
    });
    if (!out && tax > 0) {
      put('verify', {
        id: 'VER-' + id, date, month: mon(date),
        title: '进项抵扣 · ' + (no || ('#' + id)),
        party: String(v.party || ''), dim: '增值税专用发票',
        amount: tax, status: STATUS.wait,
        deductible: tax, verified: 0, certDate: ''
      });
    }
  });

  /* 成本：来自 orders.cost（这一单的材料/外协成本）→ 营业成本，毛利才有意义 */
  rows('orders').forEach(function (o) {
    var id = num(o.id);
    var date = day(o.created_at);
    var cost = r2(o.cost);
    if (!date || cost <= 0.005) return;
    put('cost', {
      id: 'COST-' + id, date: date, month: mon(date),
      title: '加工成本 · ' + (String(o.item_name || '').trim() || ('订单#' + id)),
      party: String(o.customer || ''), dim: '直接材料',
      amount: cost, status: STATUS.done,
      pool: '直接材料', allocated: cost, qty: 1
    });
  });

  /* 税务：来自 invoices —— 按月汇总销项税额（factory 没有税种表，这是推导值） */
  var outTax = {};
  rows('invoices').forEach(function (v) {
    if (String(v.type || 'out') === 'in') return;
    var m = mon(v.date || v.created_at);
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    outTax[m] = r2((outTax[m] || 0) + num(v.tax));
  });
  Object.keys(outTax).sort().forEach(function (m) {
    if (outTax[m] <= 0.005) return;
    put('tax', {
      id: 'TAX-' + m + '-out', date: m + '-28', month: m,
      title: '销项税额 · ' + m, party: '税务中心', dim: '增值税',
      amount: outTax[m], status: STATUS.wait,
      taxType: '增值税', taxAmt: outTax[m], paid: 0, taxRate: 13
    });
  });
  if (rows('invoices').length) {
    used('invoices', '发票表 → 发票管理 + 认证抵扣 + 税务管理（销项税额按开票金额推导）');
  }

  /* 预算：来自 budgets（分类 → 维度），实际发生按同分类流水补 */
  const outByCat = {};
  rows('ledger').forEach((l) => {
    if (String(l.direction) !== 'out' || num(l.cash) !== 1) return;
    const cat = String(l.category || '其他');
    outByCat[cat] = r2((outByCat[cat] || 0) + num(l.amount));
  });
  rows('budgets').forEach((b) => {
    const id = num(b.id);
    const date = day(b.created_at);
    if (!date) return;
    const cat = String(b.category || '其他');
    put('budget', {
      id: 'BUD-' + id, date, month: mon(date),
      title: cat + ' 预算', party: '', dim: cat,
      amount: r2(b.amount), status: STATUS.done,
      budgetAmt: r2(b.amount), actualAmt: outByCat[cat] || 0, owner: ''
    });
  });

  /* 固定资产：来自 assets（直线法折旧补到「今天」） */
  const today = new Date().toISOString().slice(0, 10);
  rows('assets').forEach((a) => {
    const id = num(a.id);
    const date = day(a.buy_date || a.created_at);
    if (!date) return;
    const cost = r2(a.cost);
    const life = num(a.life_years) || 5;
    const res = num(a.residual_rate);
    const cap = life * 12;
    const used = Math.max(0, Math.min(cap, monthsBetween(mon(date), mon(today))));
    const dep = r2(cost * (1 - res / 100) * used / cap);
    put('asset', {
      id: 'AST-' + id, date, month: mon(date),
      title: String(a.name || ('资产 #' + id)), party: '', dim: '机器设备',
      amount: cost, status: a.disposed_at ? STATUS.void : STATUS.done,
      category: '机器设备', original: cost, dep, life
    });
  });

  /* 银行流水：来自 bank_flows（对账用） */
  rows('bank_flows').forEach((f) => {
    const id = num(f.id);
    const date = day(f.date || f.created_at);
    if (!date) return;
    const amt = r2(f.amount);
    const matched = num(f.matched_id) > 0;
    put('bankrec', {
      id: 'BR-' + id, date, month: mon(date),
      title: String(f.memo || '').trim() || ((String(f.direction) === 'in' ? '银行收入' : '银行支出')),
      party: '', dim: '基本户', amount: amt, status: matched ? STATUS.done : STATUS.wait,
      bookAmt: 0, diff: matched ? 0 : amt, flows: 1,
      direction: String(f.direction) === 'in' ? '流入' : '流出'
    });
  });

  /* 工资：来自 wage_pays（按月份汇总成一张工资单） */
  const payMonths = {};
  rows('wage_pays').forEach((w) => {
    const m = String(w.month || mon(w.created_at));
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    const s = payMonths[m] || (payMonths[m] = { amount: 0, who: new Set() });
    s.amount = r2(s.amount + num(w.amount));
    if (String(w.worker || '').trim()) s.who.add(String(w.worker).trim());
  });
  Object.keys(payMonths).sort().forEach((m) => {
    const s = payMonths[m];
    put('payroll', {
      id: 'PAY-' + m, date: m + '-28', month: m,
      title: '工资发放 · ' + m, party: '', dim: '生产中心',
      amount: s.amount, status: STATUS.done,
      headcount: s.who.size || 0, paidAmt: s.amount
    });
  });

  /* 不映射的表：每一张都写清原因（不是悄悄丢） */
  skip('advances', '客户预收 / 供应商预付：工作台没有独立的预收预付模块，这部分钱不进应收应付余额，需要在工作台里按月补记');
  skip('writeoffs', '坏账核销：已从「未收余额」里扣掉（orders.written_off / payables.written_off），不再单列记录');
  skip('transfers', '账户间转账（现金存银行）：一边出一边进，记进任何单一模块都会让收支虚增');
  skip('loans', '员工借支：factory 的借支是「不冲成本只减现金」，工作台没有对应模型');
  skip('debts', '借款 / 贷款：工作台没有负债台账模块');
  skip('debt_repays', '还款记录：同上');
  skip('prepaids', '待摊费用（房租按 12 个月摊）：工作台没有待摊模块');
  skip('fixed_expenses', '固定支出模板：这是「每月自动记一笔」的规则，不是已发生的账；请在工作台用「预算管理」或手工录入');
  skip('quotes', '报价单：未成交，不构成收入');
  skip('materials', '材料库存：工作台没有进销存');
  skip('material_moves', '材料出入库：同上');
  skip('outsourcing', '外协加工：工作台没有外协台账');
  skip('reworks', '返修记录：工作台没有返修台账');
  skip('frame_prices', '框价表：价格资料，不是账');
  skip('wage_records', '计件工资明细：已按月份汇总进「工资管理」，逐条明细不重复导入');
  skip('wage_rates', '计件单价：价格资料');
  skip('wage_deduct', '工资扣款：已体现在实发金额里');
  skip('credit_limits', '客户信用额度：工作台没有信用管控');
  skip('targets', '经营目标：请在「预算管理」里维护');
  skip('party_profiles', '客户档案扩展信息：工作台把往来单位存在单据上');
  skip('party_terms', '账期设置：工作台的到期日来自单据');
  skip('party_staff', '客户对接人：同上');
  skip('dunning_log', '催款发送记录：工作台没有发送台账');
  skip('statement_log', '对账单发送记录：同上');
  skip('recon_log', '对账记录：工作台用「银行对账」模块代替');
  skip('recon_confirm', '对账回音：同上');
  skip('month_archive', 'factory 月度报表存档：那是它自己格式的快照，导入后请用工作台的「三大财务报表」重看');
  skip('month_lock', '月结锁定：工作台的月结在「月结与期初」里重设一次即可');
  skip('month_report', '月度报表存档：同上');
  skip('net_snapshots', '净资产每日快照：工作台没有这个功能');
  skip('process_log', '工序/流程日志：工作台没有工序模型');
  skip('import_log', '导入批次日志：工厂侧的操作史');
  skip('track_log', '行为埋点：与本账无关');
  skip('op_dedupe', '防重复录入指纹：factory 专用');
  skip('trash', '回收站：工作台有「操作日志与撤销」，但那是本机操作栈，不能承接 factory 的回收站');
  skip('settings', '账套设置（口令、账本名、模块开关）：口令不随包走，账本名请在「编辑导航与标题」里改');
  skip('audit_log', 'factory 的操作审计：工作台导入后会记一条「从 factory 导入」的来源说明，不搬运历史审计');
  skip('attachments', '单据照片：图片本体不在导出包里');
  skip('staff_users', '员工账号与 PIN：不跨系统搬运');
  skip('uploads', '附件上传记录：同上');
  skip('upload_parts', '附件分片：同上');
  skip('backups', 'factory 的备份本体：不套娃');
  skip('migrations', 'factory 的数据库迁移记录：与工作台无关');
  skip('schema_meta', 'factory 的表结构版本：无关');
  skip('field_drift', '字段漂移检测结果：factory 专用');
  skip('error_log', '错误日志：factory 运行日志');
  skip('slow_log', '慢查询日志：同上');
  skip('auth_fails', '口令试错计数：安全数据，不搬运');
  skip('wx_users', '微信用户绑定：factory 小程序专用');
  skip('edit_requests', '员工改单申请：工作台没有审批流');
  used('categories', '收/支分类表 → 分类名已作为「业务维度」写进单据，未单独建表');
  used('accounts', '资金账户表 → 账户名写进每条流水、期初余额汇总为「期初货币资金」');
  used('orders', '订单主表 → 收入管理 + 应收账款 + 成本分摊（orders.cost 作为营业成本）');
  used('payables', '应付主表 → 应付账款');
  used('ledger', '流水主表 → 资金管理 / 收款单 / 费用报销');
  used('budgets', '预算表 → 预算管理');
  used('assets', '固定资产表 → 固定资产');
  used('bank_flows', '银行流水 → 银行对账');
  used('wage_pays', '工资发放 → 工资管理');

  /* ---------- 维度（业务分类） ---------- */
  const dimsOf = {};
  Object.keys(recs).forEach((k) => {
    const seen = [];
    recs[k].forEach((r) => {
      const d = String(r.dim || '').trim();
      if (d && seen.indexOf(d) < 0 && seen.length < 40) seen.push(d);
    });
    dimsOf[k] = seen;
  });

  /* ---------- 余额序列（按明细推，导入即可看） ---------- */
  let lo = '', hi = '';
  Object.keys(recs).forEach((k) => recs[k].forEach((r) => {
    const m = mon(r.date);
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    if (!lo || m < lo) lo = m;
    if (!hi || m > hi) hi = m;
  }));
  if (!lo) { lo = new Date().toISOString().slice(0, 7); hi = lo; }

  const monthList = [];
  {
    let [y, m] = lo.split('-').map(Number);
    const [hy, hm] = hi.split('-').map(Number);
    for (;;) {
      monthList.push(y + '-' + String(m).padStart(2, '0'));
      if (y === hy && m === hm) break;
      m += 1; if (m > 12) { m = 1; y += 1; }
      if (monthList.length > 600) break;
    }
  }

  const sumBy = (k, m, fn) => r2((recs[k] || []).filter((r) => mon(r.date) === m).reduce((s, r) => s + fn(r), 0));
  const openCash = r2(rows('accounts').reduce((s, a) => s + num(a.opening), 0));

  const series = { fund: {}, bank: {}, receivable: {}, payable: {} };
  let runCash = openCash;
  monthList.forEach((m) => {
    runCash = r2(runCash + sumBy('fund', m, (r) => (String(r.direction) === '流入' ? num(r.amount) : -num(r.amount))));
    series.fund[m] = runCash;
    series.bank[m] = runCash;
    series.receivable[m] = sumBy('receivable', m, (r) => (r.openAmt == null ? num(r.amount) : num(r.openAmt)));
    series.payable[m] = sumBy('payable', m, (r) => (r.openAmt == null ? num(r.amount) : num(r.openAmt)));
  });

  /* ---------- 组装 db ---------- */
  const mapped = {};
  Object.keys(recs).forEach((k) => { mapped[k] = recs[k].length; });
  const rowsTotal = Object.keys(T).reduce((s, t) => s + rows(t).length, 0);

  const db = {
    version: 3,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: {
      title: '财务工作台',
      subtitle: '由 factory-accounting 账套「' + (pack.book || '未命名') + '」转换',
      brand: '单机版 · 转换数据',
      autoSave: true,
      nav: {}
    },
    navOrder: ['income', 'receivable', 'collect', 'payable', 'expense', 'fund', 'forecast', 'budget',
      'asset', 'tax', 'invoice', 'verify', 'cost', 'payroll', 'bankrec'],
    fields: {},
    dims: dimsOf,
    dimOptions: {},
    records: recs,
    series,
    budgets: { annual: {}, expenseMonthly: 0 },
    targets: {},
    meta: { dataEnd: hi, seeded: false, minCash: 0, bookDiff: 0 },
    audit: [{
      at: new Date().toISOString(), act: '导入', k: 'overview',
      title: '从 factory-accounting 导入（账套 ' + (pack.book || '?') + ' / 第 ' + pack.bookId + ' 本，导出于 ' + (pack.at || '?') + '）',
      note: '共 ' + rowsTotal + ' 行；映射 ' + Object.keys(mapped).length + ' 个模块；跳过 ' + Object.keys(skipped).length + ' 张表'
    }],
    undoStack: [],
    closings: {},
    opening: { cash: openCash, bank: openCash, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 },
    reports: { equity: 0, taxRate: 0.25 },
    extras: {
      source: 'factory-accounting',
      book: pack.book || '', bookId: pack.bookId,
      exportedAt: pack.at || '', rowsTotal,
      mapped, skipped, consumed
    }
  };

  // 固定资产：数据首年之前买的，进「期初原值/累计折旧」；首年及以后买的，由资产模块记录自己带出来
  // （工作台的资产负债表规则是：期初 + 本年度资产模块新增，所以老资产必须放进期初，否则会重复计）
  const firstYear = monthList[0].slice(0, 4);
  {
    let oOrig = 0, oDep = 0;
    (recs.asset || []).forEach((a) => {
      if (String(a.date).slice(0, 4) < firstYear) { oOrig += num(a.original); oDep += num(a.dep); }
    });
    db.opening.assetOrig = r2(oOrig);
    db.opening.assetDep = r2(oDep);
  }

  // 累计净利润（与工作台利润表同一套口径：收入 - 成本 - 费用 - 薪酬 - 税金，再按税率扣所得税）
  const TAX_RATE = 0.25;
  let cumNet = 0;
  monthList.forEach((m) => {
    const rev = sumBy('income', m, (r) => num(r.amount));
    const cost = sumBy('cost', m, (r) => num(r.amount));
    const exp = sumBy('expense', m, (r) => num(r.amount));
    const pay = sumBy('payroll', m, (r) => num(r.amount));
    const tax = sumBy('tax', m, (r) => num(r.amount));
    const op = r2(rev - cost - exp - pay - tax);
    const it = op > 0 ? r2(op * TAX_RATE) : 0;
    cumNet = r2(cumNet + op - it);
  });

  // 权益：让「实收资本 + 未分配利润 = 资产 - 负债」精确成立。
  // 未分配利润由工作台按累计利润自己算，所以这里只填实收资本 = 权益合计 - 累计利润。
  // 期末（最后一个月）的资产：资金余额 + 应收余额 + 固定资产净值
  // 口径与工作台 balanceSheet 一致：期初（首月之前买的）+ 截至本月为止的全部资产记录（跨年承前）
  let allOrig = 0, allDep = 0;
  (recs.asset || []).forEach((a) => {
    if (String(a.date).slice(0, 7) > hi) return;
    allOrig += num(a.original); allDep += num(a.dep);
  });
  const assetNetHi = r2(db.opening.assetOrig + allOrig - db.opening.assetDep - allDep);
  const totalAssets = r2((series.fund[hi] || 0) + (series.receivable[hi] || 0) + assetNetHi);
  const totalLiab = r2(series.payable[hi] || 0);
  db.reports.taxRate = TAX_RATE;
  db.reports.equity = r2(totalAssets - totalLiab - cumNet);

  return { db, mapped, skipped, consumed, monthList, openCash, rowsTotal, pack, cumNet };
}

/* ---------- 报告 ---------- */
function report(res) {
  const { db, mapped, skipped, consumed, monthList, openCash, rowsTotal, pack } = res;
  const L = [];
  L.push('导出包：' + (pack.book || '(未命名)') + ' / 第 ' + pack.bookId + ' 本' + (pack.bookCount > 1 ? '（包里共 ' + pack.bookCount + ' 本）' : ''));
  L.push('导出时间：' + (pack.at || '?'));
  L.push('源数据：' + rowsTotal + ' 行');
  L.push('');
  L.push('== 映射到工作表 ==');
  const NAMES = {
    income: '收入管理', receivable: '应收账款', collect: '应收催收', payable: '应付账款', expense: '费用报销',
    fund: '资金管理', forecast: '现金预测', budget: '预算管理', asset: '固定资产', tax: '税务管理',
    invoice: '发票管理', verify: '发票认证抵扣', cost: '成本分摊', payroll: '工资管理', bankrec: '银行对账'
  };
  Object.keys(mapped).sort((a, b) => mapped[b] - mapped[a]).forEach((k) => {
    L.push('  ' + (NAMES[k] || k).padEnd(8, ' ') + ' ' + String(mapped[k]).padStart(6, ' ') + ' 条');
  });
  const totalMapped = Object.values(mapped).reduce((a, b) => a + b, 0);
  L.push('  合计' + ' '.repeat(8) + String(totalMapped).padStart(6, ' ') + ' 条');
  L.push('');
  L.push('== 源表去向（已消费）==');
  Object.keys(consumed).sort((a, b) => consumed[b].rows - consumed[a].rows).forEach((t) => {
    L.push('  ' + t.padEnd(16, ' ') + String(consumed[t].rows).padStart(6, ' ') + ' 行  ' + consumed[t].why);
  });
  L.push('');
  L.push('== 没有映射的表（原始行数 / 原因）==');
  Object.keys(skipped).sort((a, b) => skipped[b].rows - skipped[a].rows).forEach((t) => {
    L.push('  ' + t.padEnd(16, ' ') + String(skipped[t].rows).padStart(6, ' ') + ' 行  ' + skipped[t].why);
  });
  L.push('');
  L.push('== 转换后核对 ==');
  L.push('  月份跨度：' + monthList[0] + ' → ' + monthList[monthList.length - 1] + '（' + monthList.length + ' 个月）');
  L.push('  期初货币资金：¥' + openCash.toLocaleString('zh-CN'));
  L.push('  期末资金余额：¥' + ((db.series.fund[monthList[monthList.length - 1]] || 0).toLocaleString('zh-CN')));
  L.push('  期末应收余额：¥' + ((db.series.receivable[monthList[monthList.length - 1]] || 0).toLocaleString('zh-CN')));
  L.push('  期末应付余额：¥' + ((db.series.payable[monthList[monthList.length - 1]] || 0).toLocaleString('zh-CN')));
  L.push('  累计净利润：¥' + (db.reports.equity == null ? '' : '') + res.cumNet.toLocaleString('zh-CN'));
  L.push('  实收资本（倒挤）：¥' + db.reports.equity.toLocaleString('zh-CN'));
  if ((db.records.tax || []).length) {
    L.push('  注意：税务管理里的 ' + db.records.tax.length + ' 条「销项税额」是从开票金额推导的（factory 只记了发票税额，没有税种表），');
    L.push('        它会进「税金及附加」参与利润计算；如果你厂的税费另有口径，导入后删掉这几条即可。');
  }
  return L.join('\n');
}

/* ---------- CLI ---------- */
function main(argv) {
  const args = argv.slice(2);
  if (!args.length || args[0] === '-h' || args[0] === '--help') {
    console.log('用法: node tools/from-factory.js <factory 导出包.json> [-o 输出.json] [--book N] [--dry]');
    process.exit(args.length ? 0 : 1);
  }
  const file = args[0];
  let out = path.join(path.dirname(file), 'financial-workbench-import.json');
  let book = '';
  let dry = false;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '-o' || args[i] === '--out') out = args[++i];
    else if (args[i] === '--book') book = args[++i];
    else if (args[i] === '--dry') dry = true;
  }
  const pack = loadPack(file, book);
  const res = convert(pack);
  console.log(report(res));
  if (!dry) {
    const payload = {
      app: '财务工作台', version: 3, exportedAt: new Date().toISOString(),
      origin: { from: 'factory-accounting', book: pack.book, bookId: pack.bookId, exportedAt: pack.at },
      data: res.db
    };
    fs.writeFileSync(out, JSON.stringify(payload));
    console.log('\n已写出：' + out + '（' + (fs.statSync(out).size / 1024).toFixed(1) + ' KB）');
    console.log('导入方式：打开「财务系统.html」→ 数据备份与恢复 → 从备份恢复 → 选这个文件');
  }
}

if (require.main === module) main(process.argv);
module.exports = { convert, loadPack, report };
