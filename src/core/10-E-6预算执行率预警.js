  /* ---------- 账龄与逾期（v7：按日期实时算，不再依赖手填） ---------- */
  function monthEndTs(month) {
    return new Date(mYear(month), mMonth(month), 0, 23, 59, 59).getTime();
  }
  function tsDate(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function toTs(v) {
    if (!v) return NaN;
    if (v instanceof Date) return v.getTime();
    var t = new Date(String(v).replace(/-/g, '/')).getTime();
    return isFinite(t) ? t : NaN;
  }
  // 账龄：从开单日到月末的天数
  function ageDays(r, month) {
    var t = toTs(r && r.date);
    if (!isFinite(t)) return 0;
    return Math.max(0, Math.round((monthEndTs(month || latestMonth()) - t) / 86400000));
  }
  // 逾期天数：从约定回款日到月末，未到期为 0
  /* v173：统一走 overdueInfo（v68 的纯日期口径）。以前这里用「月末 23:59:59 − 到期日 00:00」，
     到期日正好是月末时会差出 0.99 天、四舍五入成逾期 1 天 —— 于是 KPI 的「逾期金额」把
     当月最后一天才到期的单也算成逾期，和同一页的账龄表（overdueInfo）对不上。
     口径只留一处，两边永远一致。 */
  function overdueDays(r, month) {
    var od = overdueInfo(r, month);
    return od.valid ? od.overdue : 0;
  }
  // ================= v11：应收应付管理（统一账龄口径 / 到期分布 / 周转 / 坏账 / 迁徙 / 对账单） =================
  // 逾期信息：notDue = 尚未到期，overdue = 已逾期天数，leftDays = 距到期还有多少天
  /* v71：在途资金 —— 客户说「上周就付了」，钱还没到账。
     原来这种单只能继续算逾期、继续上催收名单，业务员白挨骂。
     在途金额从「逾期金额」和「催收名单」里扣掉，但不动应收余额本身（钱确实还没到）。
     到账那天点一下「到账」，标记清零、正常走收款冲销。 */
  function transitOf(r) {
    if (!r) return 0;
    var t = Math.abs(+r.transitAmt || 0);
    if (t <= 0.005) return 0;
    var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
    return round2(Math.min(t, Math.max(0, open)));
  }
  function setTransit(id, amt) {
    var r = recOf('receivable', id);
    if (!r) return { ok: false, msg: '找不到这张应收单' };
    var v = Math.abs(+amt || 0);
    var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
    if (v > open + 0.005) return { ok: false, msg: '在途金额不能超过未收余额 ' + money(open) };
    if (v <= 0.005) delete r.transitAmt; else r.transitAmt = round2(v);
    logAudit('update', '在途标记', (r.title || r.id) + ' · ' + (partyOf(r) || ''), v > 0.005 ? ('在途 ' + money(v)) : '已到账');
    save(true);
    return { ok: true, transit: v > 0.005 ? round2(v) : 0, open: round2(open) };
  }
  // 在途清单：资金页与「钱在哪」用
  function transitList(month) {
    var m = month || latestMonth();
    var rows = [];
    (db.records.receivable || []).forEach(function (r) {
      if (!live(r)) return;
      var t = transitOf(r);
      if (t <= 0.005) return;
      var mk = String(r.date || '').slice(0, 7);
      if (mk && mk > m) return;
      var od = overdueInfo(r, m);
      rows.push({
        id: r.id, party: partyOf(r) || '', title: r.title || '', date: String(r.date || ''),
        dueDate: String(r.dueDate || ''), open: round2(+r.openAmt || 0), transit: t,
        overdue: od.valid ? od.overdue : 0,
        note: String(r.transitNote || '')
      });
    });
    rows.sort(function (a, b) { return b.transit - a.transit; });
    return { month: m, list: rows, count: rows.length, amount: round2(rows.reduce(function (a, x) { return a + x.transit; }, 0)) };
  }

  function overdueInfo(r, month) {
    var hasDue = !!(r && r.dueDate);
    var dueStr = String((hasDue ? r.dueDate : (r && r.date)) || '').slice(0, 10);
    var mStr = String(month || latestMonth()).slice(0, 7);
    // v68：纯日期比较（都取当天 00:00 的 UTC 时间戳）。以前拿「月末 23:59:59」减「到期日 00:00」，
    // 到期日正好是月末时会差出 0.99 天、四舍五入成逾期 1 天 —— 对账单导入的应收就是这种情况。
    var due = Date.parse(dueStr + 'T00:00:00Z');
    var end = /^\d{4}-\d{2}$/.test(mStr) ? Date.parse(mStr + '-' + (daysInMonth(mStr) < 10 ? '0' : '') + daysInMonth(mStr) + 'T00:00:00Z') : toTs(mStr);
    if (!isFinite(due) || !isFinite(end)) return { overdue: 0, notDue: false, leftDays: 0, valid: false, noDue: true };
    var diff = Math.round((end - due) / 86400000);
    // v68：diff === 0 是「正好到期当天」，算未到期。以前算成逾期 0 天，落进「逾期 1–30 天」
    // 那一档 —— 对账单导入的应收单日期就是期末日，于是当月 100% 被判成已逾期。
    return { overdue: diff > 0 ? diff : 0, notDue: diff <= 0, leftDays: diff < 0 ? -diff : 0, valid: true, noDue: !hasDue };
  }
  var AGING_LABELS = ['未到期', '逾期 1–30 天', '逾期 31–60 天', '逾期 61–90 天', '逾期 90 天以上'];
  function agingBucketIndex(info) {
    if (info.notDue) return 0;
    if (info.overdue <= 30) return 1;
    if (info.overdue <= 60) return 2;
    if (info.overdue <= 90) return 3;
    return 4;
  }
  // 本月到期的未付余额（跨月账单也算：只看 dueDate 落在本月且尚未付清的单据）
  function dueOpenInMonth(kind, month) {
    var pool = (db.records[kind] || []).filter(function (r) {
      if (r.status === '已作废') return false;
      if (String(r.dueDate || '').slice(0, 7) !== month) return false;
      var open = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      return open > 0.005;
    });
    var amount = 0, overdueCount = 0;
    pool.forEach(function (r) {
      amount += (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (overdueInfo(r, month).overdue > 0) overdueCount++;
    });
    return { amount: round2(amount), count: pool.length, overdueCount: overdueCount };
  }
  // 本月真实发生的实付/实收：优先读冲销明细 settledBy 的月份，其次退回本月单据自身的 paid
  function paidInMonth(kind, month) {
    var side = kind === 'payable' ? 'pay' : 'collect';
    var total = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var sb = r.settledBy || [];
      var hit = false;
      sb.forEach(function (x) {
        if (!x) return;
        /* v251：资金流水认领应付（settledBy 里只有 fund）也是真金白银付出去的 ——
           演示账套与「流水认领」走的都是这条路，只认 pay/collect 会把实付实收算成 0 */
        if (side === 'pay' ? !(x.pay || x.fund) : !(x.collect || x.fund)) return;
        var at = String(x.at || '').slice(0, 7);
        if (at === month) { total += (+x.amt || 0); hit = true; }
      });
      if (!hit && !sb.length && String(r.date || '').slice(0, 7) === month) total += (+r.paid || 0);
    });
    return round2(total);
  }
  // 统一账龄分桶：全部按「约定回款日 / 到期日」算，结构图、KPI、对账表、PPT 共用这一个口径
  function agingBuckets(kind, month) {
    var rows = openBook(kind, month);
    var items = AGING_LABELS.map(function (l) { return { label: l, amount: 0, count: 0, pct: 0 }; });
    var total = 0, noDue = 0;
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      // v71：在途的钱还没到账，不算逾期（否则业务员刚收完还挨催）
      if (kind === 'receivable') v = round2(v - transitOf(r));
      if (v <= 0.005) return;
      var od = overdueInfo(r, month);
      if (od.noDue) noDue++;
      var i = agingBucketIndex(od);
      items[i].amount = items[i].amount + v;
      items[i].count++;
      total += v;
    });
    items.forEach(function (b) { b.amount = round2(b.amount); b.pct = total ? b.amount / total : 0; });
    // noDue：没填约定回款日的单数。这些单只能按开单日算账龄，界面上要说一句，别假装精确。
    return { items: items, total: round2(total), count: rows.length, noDue: noDue };
  }
  // 到期分布：已逾期 / 未来 1–30 / 31–60 / 61–90 / 90 天以上
  function dueDistribution(kind, month, horizon) {
    horizon = horizon || 90;
    var rows = openBook(kind, month);
    var items = [
      { label: '已逾期', value: 0, count: 0 },
      { label: '未来 1–30 天', value: 0, count: 0 },
      { label: '未来 31–60 天', value: 0, count: 0 },
      { label: '未来 61–90 天', value: 0, count: 0 },
      { label: '90 天以上', value: 0, count: 0 }
    ];
    var past = 0, d30 = 0, d60 = 0, d90 = 0, later = 0;
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var info = overdueInfo(r, month);
      var idx;
      if (!info.notDue) { past += v; idx = 0; }
      else if (info.leftDays <= 30) { d30 += v; idx = 1; }
      else if (info.leftDays <= 60) { d60 += v; idx = 2; }
      else if (info.leftDays <= 90) { d90 += v; idx = 3; }
      else { later += v; idx = 4; }
      items[idx].value = round2(items[idx].value + v);
      items[idx].count++;
    });
    return {
      month: month, kind: kind, horizon: horizon, items: items,
      past: round2(past), d30: round2(d30), d60: round2(d60), d90: round2(d90), later: round2(later),
      total: round2(past + d30 + d60 + d90 + later), count: rows.length
    };
  }
  // 周转天数：DSO（应收）/ DPO（应付）
  function turnover(kind, from, to) {
    from = from || MONTHS[0];
    to = to || (MONTHS[MONTHS.length - 1] || from);
    var ms = periodMonths(from, to);
    var span = ms.length * 30;
    var st = incomeStatementRange(from, to);
    var ar = balanceOf('receivable', to);
    var ap = balanceOf('payable', to);
    var base = kind === 'payable' ? st.cost : st.rev;
    var bal = kind === 'payable' ? ap : ar;
    var ratio = base > 0 ? (bal / base * span) : null;
    return {
      kind: kind, from: from, to: to, months: ms.length, span: span,
      base: round2(base), balance: round2(bal),
      ratio: ratio == null ? null : Math.round(ratio * 10) / 10,
      ar: round2(ar), ap: round2(ap), rev: round2(st.rev), cost: round2(st.cost)
    };
  }
  // 坏账准备（只算不写库）：>90 天 50%、61–90 天 20%、31–60 天 5%、未逾期 0
  function badDebtProvision(month, rates) {
    rates = Object.assign({ d30: 0.05, d60: 0.2, d90: 0.5 }, rates || {});
    var rows = openBook('receivable', month);
    var byBucket = AGING_LABELS.map(function (l) { return { label: l, base: 0, rate: 0, provision: 0 }; });
    var total = 0;
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var info = overdueInfo(r, month);
      var i = agingBucketIndex(info);
      var rate = 0;
      if (!info.notDue) rate = info.overdue > 90 ? rates.d90 : info.overdue > 60 ? rates.d60 : info.overdue > 30 ? rates.d30 : 0;
      byBucket[i].base = round2(byBucket[i].base + v);
      byBucket[i].provision = round2(byBucket[i].provision + v * rate);
      total += v * rate;
    });
    byBucket.forEach(function (b) {
      var info = AGING_LABELS.indexOf(b.label);
      b.rate = info === 0 ? 0 : info === 1 ? 0 : info === 2 ? rates.d30 : info === 3 ? rates.d60 : rates.d90;
    });
    var ar = balanceOf('receivable', month);
    return {
      month: month, rows: byBucket, total: round2(total), ar: round2(ar), pct: ar ? total / ar : 0, rates: rates,
      /* 《小企业会计准则》第六条：「小企业的资产不计提资产减值准备。」
         第十条：应收及预付款项的坏账损失应当于实际发生时计入营业外支出，同时冲减应收及预付款项
         —— 即「直接转销法」。所以本表只是账龄风险备查，不确认减值损失、不写入资产负债表。 */
      method: 'directWriteOff',
      standard: '《小企业会计准则》第六条 / 第十条',
      note: '小企业会计准则采直接转销法：不计提坏账准备、不确认资产减值损失。本表仅用于账龄风险备查，不入账、不影响资产负债表；实际发生坏账时直接计入营业外支出并冲减应收款项。'
    };
  }
  // 账龄迁徙：上月末各账龄段的余额，在本月末落到哪一段（含「已收回」）
  function agingMigration(fromMonth, toMonth) {
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var cols = ['已收回'].concat(AGING_LABELS);
    var grid = {};
    AGING_LABELS.forEach(function (a) { grid[a] = {}; cols.forEach(function (b) { grid[a][b] = 0; }); });
    var rowsOut = [];
    (db.records.receivable || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var amtFrom = openAtMonth(r, fromMonth, idx);
      if (amtFrom <= 0.005) return;
      var rem = openAtMonth(r, toMonth, idx);
      var bf = AGING_LABELS[agingBucketIndex(overdueInfo(r, fromMonth))];
      var bt = rem <= 0.005 ? '已收回' : AGING_LABELS[agingBucketIndex(overdueInfo(r, toMonth))];
      grid[bf][bt] = round2(grid[bf][bt] + (rem <= 0.005 ? 0 : rem));
      if (rem <= 0.005) rowsOut.push({ from: bf, to: '已收回', party: r.party, amount: amtFrom, id: r.id });
    });
    var bodyRows = AGING_LABELS.map(function (a) {
      var row = { label: a, cells: cols.map(function (b) { return grid[a][b]; }) };
      row.total = round2(cols.reduce(function (s, b) { return s + grid[a][b]; }, 0));
      return row;
    });
    var totals = cols.map(function (b) { return round2(bodyRows.reduce(function (s, r) { return s + grid[r.label][b]; }, 0)); });
    return { from: fromMonth, to: toMonth, cols: cols, rows: bodyRows, totals: totals, total: round2(totals.reduce(function (a, b) { return a + b; }, 0)) };
  }
  // 单客户对账单：期初 + 本期应收发生 - 本期收回 = 期末
  function partyStatement(name, from, to) {
    from = from || MONTHS[0];
    to = to || (MONTHS[MONTHS.length - 1] || from);
    var prevM = (function () { var i = mIdx(from) - 1; return i >= 0 ? MONTHS[i] : null; })();
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });

    // 只按「应收单据 + 它的 settledBy 冲销明细」建流水，保证 期末余额 === 该客户应收余额
    var ars = (db.records.receivable || []).filter(function (r) {
      if (r.status === '已作废') return false;
      return (r.party || r.customer || '') === name;
    });

    var opening = 0;
    if (prevM) ars.forEach(function (r) {
      // 只看「开单月 <= 上月」的单据；未来月份的单据不能算进期初
      if (String(r.date || '').slice(0, 7) > prevM) return;
      opening += openAtMonth(r, prevM, idx);
    });

    var evts = [];
    ars.forEach(function (r) {
      var mk = String(r.date || '').slice(0, 7);
      if (mk >= from && mk <= to) {
        evts.push({
          date: String(r.date || '').slice(0, 10), kind: '应收', title: r.title || '',
          amount: +r.amount || 0, dir: 1, id: r.id,
          note: r.dueDate ? '约定 ' + r.dueDate : ''
        });
      }
      (r.settledBy || []).forEach(function (x) {
        if (!x || !x.amt) return;
        var at = String(x.at || idx[x.collect] || mk).slice(0, 7);
        if (at < from || at > to) return;
        var isPay = !!x.pay;
        evts.push({
          date: at + '-' + pad2(daysInMonth(at)), kind: isPay ? '付款' : '收款', title: '冲销 · ' + (r.title || ''),
          amount: +x.amt || 0, dir: -1, id: r.id + '#' + at, note: '关联单据 ' + r.id
        });
      });
    });

    evts.sort(function (a, b) {
      return String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : (a.dir > b.dir ? -1 : 1);
    });
    var run = round2(opening);
    evts.forEach(function (e) { run = round2(run + e.dir * e.amount); e.balance = run; });

    var sales = round2(evts.filter(function (e) { return e.dir > 0; }).reduce(function (s2, e) { return s2 + e.amount; }, 0));
    var collected = round2(evts.filter(function (e) { return e.dir < 0; }).reduce(function (s2, e) { return s2 + e.amount; }, 0));
    var arNow = round2(ars.reduce(function (s2, r) { return s2 + openAtMonth(r, to, idx); }, 0));

    // 预收挂账（收款单里没有对应应收单据的部分）单独提示，不进余额公式
    var unpaidCredit = 0;
    (db.records.collect || []).forEach(function (c) {
      if (c.status === '已作废') return;
      if ((c.party || '') !== name) return;
      var amt = +(c.recovered != null ? c.recovered : c.amount) || 0;
      var applied = (c.applied || []).reduce(function (s2, a) { return s2 + (+a.amt || 0); }, 0);
      if (amt - applied > 0.005) unpaidCredit += amt - applied;
    });

    return {
      party: name, from: from, to: to,
      opening: round2(opening), sales: sales, collected: collected,
      closing: round2(arNow), rows: evts, ar: arNow,
      credit: round2(unpaidCredit)
    };
  }
  // 催收日历：承诺回款日 + 近期到期 + 已逾期
  function collectCalendar(month, horizon) {
    horizon = horizon || 30;
    var rows = openBook('receivable', month);
    var promises = [], dueSoon = [], overdue = [];
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var info = overdueInfo(r, month);
      var base = { id: r.id, party: r.party, title: r.title, amount: round2(v), dueDate: r.dueDate || '', overdueDays: info.overdue };
      if (!info.notDue) { overdue.push(base); return; }
      if (info.leftDays <= horizon) dueSoon.push(base);
    });
    (db.records.collect || []).forEach(function (c) {
      if (c.status === '已作废') return;
      var p = String(c.promiseDate || '').slice(0, 10);
      if (!p) return;
      var i = mIdx(p.slice(0, 7));
      if (i < 0) return;
      if (p.slice(0, 7) < month) return;
      var limit = monthEndTs(month) + horizon * 86400000;
      if (toTs(p) > limit) return;
      promises.push({
        id: c.id, party: c.party, title: c.title, promiseDate: p,
        amount: round2(+(c.recovered != null ? c.recovered : c.amount) || 0),
        round: c.round || '', linkId: c.linkId || ''
      });
    });
    promises.sort(function (a, b) { return a.promiseDate < b.promiseDate ? -1 : 1; });
    overdue.sort(function (a, b) { return b.amount - a.amount; });
    dueSoon.sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : 1; });
    return {
      month: month, horizon: horizon, promises: promises, dueSoon: dueSoon, overdue: overdue,
      promiseTotal: round2(promises.reduce(function (s, x) { return s + x.amount; }, 0)),
      dueTotal: round2(dueSoon.reduce(function (s, x) { return s + x.amount; }, 0)),
      overdueTotal: round2(overdue.reduce(function (s, x) { return s + x.amount; }, 0))
    };
  }
  // AR / AP 余额与净头寸走势
  function netPosition(from, to, limit) {
    from = from || MONTHS[0];
    to = to || (MONTHS[MONTHS.length - 1] || from);
    var ms = periodMonths(from, to);
    if (limit && ms.length > limit) ms = ms.slice(-limit);
    var labels = [], ar = [], ap = [], net = [];
    ms.forEach(function (m) {
      var a = balanceOf('receivable', m), p = balanceOf('payable', m);
      labels.push(mShort(m)); ar.push(a); ap.push(p); net.push(round2(a - p));
    });
    return { labels: labels, months: ms, ar: ar, ap: ap, net: net };
  }
  // 期间内最后一个有业务数据的月份（资产负债表/勾稽/预测都该看它，而不是空月份）
  function lastDataMonth(upto) {
    var found = {};
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var m = String(r.date || '').slice(0, 7);
        if (!m) return;
        if (upto && m > upto) return;
        found[m] = 1;
      });
    });
    var ms = Object.keys(found).sort();
    return ms.length ? ms[ms.length - 1] : (upto || null);
  }
  // 期间版资产负债表（时点数，取期间末最后一个有数据的月份）
  function balanceSheetRange(from, to) {
    var asOf = lastDataMonth(to) || to;
    var bs = balanceSheet(asOf);
    bs.asOf = asOf;
    bs.periodFrom = from;
    bs.periodTo = to;
    bs.isStale = (asOf !== to);
    return bs;
  }

  // 删除应收/应付单时，把收款单/付款单里指向它的冲销记录一起摘掉，避免两边对不上
  function unlinkSettlements(kind, r) {
    if (!r) return;
    var side = kind === 'receivable' ? 'collect' : 'payable';
    /* v179：应付侧 settledBy 里写的是 `pay`（付款单单号，见 06 的 payInMonth），
       原来一律读 `x.collect` —— 应付单删除时永远找不到那张付款单，applied 摘不掉，
       勾稽 15/29 与「应付余额 ↔ 未结清应付单」一起对不上（模拟体检默认种子 12 次命中）。 */
    var key = kind === 'receivable' ? 'collect' : 'pay';
    var linked = (r.settledBy || []).slice();
    linked.forEach(function (x) {
      /* v179：被资金流水认领过（safely：x.fund）—— 删单要把流水上的认领也摘掉，
         否则钱那头还记着冲过这张单，勾稽 15 与 27 对不上。 */
      if (x.fund) {
        var f = (db.records.fund || []).filter(function (o) { return o.id === x.fund; })[0];
        /* v185：claims 派生自链接，删单由 deleteRecord→save→dropIndex 重建 */
        if (typeof settleAliveOf === 'function' && typeof settleAddRaw === 'function') {
          settleAliveOf().filter(function (s) {
            return String(s.flowId) === String(x.fund) && String(s.docId) === String(r.id);
          }).forEach(function (s) {
            settleAddRaw(db, { flowId: s.flowId, kind: s.kind, docType: s.docType, docId: s.docId,
              amount: -(+s.amount || 0), bizParty: s.bizParty, settleParty: s.settleParty,
              date: new Date().toISOString().slice(0, 10), note: '删除单据，撤销认领 ' + s.id, undoOf: s.id,
              delDocId: r.id });   /* v188：记下是为哪张被删的单打的负行，撤销删除时按它摘掉 */
          });
        }
        return;
      }
      /* v186：c.applied / c.settled 由链接派生，链接随 r.settledBy=[] 一起没了，镜像自动一致 */
    });
    r.settledBy = [];
    /* v181：已作废流水的认领快照（__voidRefs.claims）里也可能挂着这张单 —— 单删了，快照里的
       认领也要摘掉，否则撤销「作废」时认领会复活到一张已经不存在的单上，勾稽 15 报差
       （模拟体检 seed 70159 第 98 步：流水从已作废恢复 → 认领 80000 回来了、单没了）。 */
    (db.records.fund || []).forEach(function (f) {
      var bk = f.__voidRefs;
      if (bk && Array.isArray(bk.claims)) {
        bk.claims = bk.claims.filter(function (c) {
          return !(String(c.id) === String(r.id) && String(c.kind || '') === kind);
        });
      }
    });
  }

  /* ---------- v67 拆耦说明 ----------
     原「模块联动二：开票回写收入」整段已删除（billableIncome / billIncome / revertBill）。
     应收与收入一律以对账单录入为准；开票只是另一套并行的台账（票面、税额、进销项），
     互不冲销、互不回写。老数据里残留的 invoiced / billedBy / applied 字段只是历史痕迹，不再参与任何计算。 */
  var currentCollectId = null;   // 当前正在写入的收款单 id，供 settleInMonth 回填 settledBy
  var currentPayId = null;       // 付款侧同理

  /* ---------- E-8 损益补齐（v14）：让「权益可推导性」差额收敛 ----------
     根因：本工具不是复式记账，收入/费用记录只进利润表，不会自动生成应收应付或资金流水，
     于是资产负债表权益只能取「资产−负债」的平衡数，与「实收资本+利润+留存」推导数之间
     出现差额。补齐策略（按用户口径二选一，纯增量、可撤销）：
       · 资金口径：收入→资金流入(actualIn)、费用→资金流出(actualOut)
       · 往来口径：收入→应收单(openAmt=未收)、费用→应付单(openAmt=未付)
     已挂过的记录打 `linkedPnl` 标记，不会重复补；再次调用返回 skipped。 */
  function pnlGap(month) {
    var bs = balanceSheet(month);
    return r2(bs.equityAdjust || 0);
  }
  function pnlLinkStatus(month) {
    var rows = [];
    (['income', 'expense']).forEach(function (k) {
      monthly(k, month).forEach(function (r) {
        if (!live(r)) return;
        rows.push({
          id: r.id, mod: k, title: r.title || '', amount: +r.amount || 0,
          linked: !!r.linkedPnl,
          mode: r.linkedPnl || ''
        });
      });
    });
    return rows;
  }
  function linkPnl(k, id, mode, opt) {
    if (k !== 'income' && k !== 'expense') return null;
    var arr = db.records[k] || [];
    var r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r || !live(r)) return null;
    if (r.linkedPnl) return null;
    mode = mode === 'arap' ? 'arap' : 'fund';
    opt = opt || {};
    if (!guardClosed(k, r.date, opt)) return null;
    var amt = round2(+r.amount || 0);
    var beforeM = String(r.date || '').slice(0, 7);
    var created = [];
    if (mode === 'fund') {
      var field = k === 'income' ? 'actualIn' : 'actualOut';
      // 已填过实际收付的：沿用该金额，syncActualFlow 会更新已有流水；
      // 没填的：按全额生成一条资金流水，同时回填实际收付字段保持口径统一。
      var useAmt = round2(+r[field] || amt);
      var existingFlow = actualFlowOf(k, id);
      /* v170（按教程新建账套查漏）：对账单导入时「本期已收/已付」已经生成了资金流水
         （src=statement），但没有挂在这张按「本期新增」确认的收入/费用单上。
         一键补挂只看到 actualIn 为空，又按全额造一条实收 —— 同一笔钱进两次，
         平衡差额从 0 变成 126000（教程里客户 126000 / 已收 60000 那步可复现）。
         有这批流水就只打联动标记，绝不再造第二条钱。 */
      var rBatch = String(r.stmtBatch || '');
      var stmtFlow = (db.records.fund || []).some(function (f) {
        if (String(f.src || f.source || '') !== 'statement') return false;
        if (String(f.date || '').slice(0, 7) !== beforeM) return false;
        if ((flowDirOf(f) === 'out') !== (k === 'expense')) return false;
        /* v170：对账单导入时给收入/费用单和流水都带上批次号（stmtBatch），
           同一家同月导了两次时，用批次号精确区分，不会把第二批的收入单误判成「已有流水」。
           老数据没有批次号，退回「同月 + 同单位 + 同方向」的保守匹配。 */
        if (rBatch && f.stmtBatch && String(f.stmtBatch) !== rBatch) return false;
        return !r.party || !f.party || String(f.party) === String(r.party);
      });
      // 已经手工登记过资金流水（含演示账套的「经营回款」）的单据，一键补齐时只打标记，
      // 不再生成第二条流水 —— 否则同一笔业务资金被计两次，平衡差额反而扩大。
      if (!stmtFlow && useAmt > 0.005 && !existingFlow.length) {
        r[field] = useAmt;
        var fl = syncActualFlow(k, r);
        /* v187：实收/实付由流水派生 —— 流水造出来了就把字段拉回派生值 */
        if (typeof refreshActualOf === 'function') { try { refreshActualOf(k, r); } catch (e) { } }
        if (fl) created.push({ mod: 'fund', rec: fl });
      }
    } else {
      var targetK = k === 'income' ? 'receivable' : 'payable';
      /* v196：已经收/付掉的那部分不该再挂往来 —— 收入 50000、实收 30000 的单子按全额建应收，
         会把已收的 30000 重复计一遍资产，平衡差额从 −20000 变成 +30000（越补越错）。
         往来口径只补「未收/未付」的差额；已全额收付的直接跳过。 */
      var actAmt = r2(+r[k === 'income' ? 'actualIn' : 'actualOut'] || 0);
      var remain = r2(amt - actAmt);
      if (remain <= 0.005) return null;
      var rec2 = {
        date: r.date, title: (k === 'income' ? '补齐应收 · ' : '补齐应付 · ') + (r.title || ''),
        party: r.party || '', amount: remain, openAmt: remain, status: '待审核',
        source: 'pnlLink', sourceId: r.id, sourceMod: k
      };
      var ar = addRecord(targetK, rec2, { noUndo: true });
      if (ar) created.push({ mod: targetK, rec: ar });
    }
    r.linkedPnl = mode;
    pushUndo({ type: 'pnlLink', mod: k, rec: Object.assign({}, r), created: created, label: '损益补齐「' + (r.title || r.id) + '」' });
    logAudit('pnlLink', k, r, { mode: mode, created: created.length, stmtFlow: !!stmtFlow });
    // v15：批量补挂时 defer 掉逐笔重算，循环结束统一重算一次（O(n²) → O(n)）
    if (!opt.defer) { rebuildMonths(); rebuildAllSeries(); save(true); }
    return { mod: k, id: id, mode: mode, created: created };
  }
  // v15：按勾选清单批量补挂。ids 形如 'income:rec-xxx'
  function linkPnlMany(month, mode, ids) {
    var ok = 0, skipped = 0, results = [];
    (ids || []).forEach(function (token) {
      var i = String(token).indexOf(':');
      if (i <= 0) { skipped++; return; }
      var k = String(token).slice(0, i), id = String(token).slice(i + 1);
      var r = linkPnl(k, id, mode, { defer: true });
      if (r) { ok++; results.push(r); } else skipped++;
    });
    if (ok) { rebuildMonths(); rebuildAllSeries(); save(true); }
    return { month: month, mode: mode, done: ok, skipped: skipped, results: results };
  }
  function unlinkPnl(mod, id) {
    var arr = db.records[mod] || [];
    var r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r || !r.linkedPnl) return null;
    var mode = r.linkedPnl;
    var created = [];
    if (mode === 'arap') {
      created = (db.records[mod === 'income' ? 'receivable' : 'payable'] || []).filter(function (x) { return x.source === 'pnlLink' && x.sourceId === id; });
      created.forEach(function (x) { db.records[mod === 'income' ? 'receivable' : 'payable'] = (db.records[mod === 'income' ? 'receivable' : 'payable'] || []).filter(function (y) { return y.id !== x.id; }); });
    } else {
      removeActualFlow(mod, id);
      /* v187：挂单流水删了 → 实收/实付由派生归零 */
      if (typeof refreshActualOf === 'function') { try { refreshActualOf(mod, r); } catch (e) { } }
      else r[mod === 'income' ? 'actualIn' : 'actualOut'] = 0;
    }
    delete r.linkedPnl;
    logAudit('pnlUnlink', mod, r, { mode: mode });
    rebuildMonths(); rebuildAllSeries(); save(true);
    return { mod: mod, id: id, mode: mode, removed: created.length };
  }
  /* v201：往来有单、损益没记 —— 给一张只有资产/负债一头的应收/应付单，补一张同额收入/费用单。
     只补损益那一半：不造资金流水、不改原单金额（钱已经在，或本来就还欠着）。
     补出来的单带 linkedDoc 指回这张往来单，报告和向导据此不再把它报成「未联动」。
     收付实现制下往来本来就不配损益；已关账、期初挂账、已配过的不补。 */
  function linkDocPnl(k, id) {
    if (k !== 'receivable' && k !== 'payable') return null;
    var arr = db.records[k] || [];
    var r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r || !live(r) || r.init || r.source === 'pnlLink') return null;
    if (typeof basis === 'function' && basis() === 'cash') return null;
    var pnlK = k === 'receivable' ? 'income' : 'expense';
    if ((db.records[pnlK] || []).some(function (x) { return x.linkedDoc === r.id; })) return null;
    if (isClosed(monthKey(String(r.date || '').slice(0, 7)))) return null;
    var amt = r2(+r.amount || 0);
    if (amt <= 0.005) return null;
    var rec = {
      date: r.date, title: (pnlK === 'income' ? '补记收入 · ' : '补记费用 · ') + (r.title || ''),
      party: r.party || '', amount: amt,
      linkedDoc: r.id, source: 'docPnl', sourceId: r.id, sourceMod: k
    };
    var ar = addRecord(pnlK, rec, { noUndo: true });
    if (!ar) return null;
    pushUndo({
      type: 'docPnl', mod: pnlK, rec: Object.assign({}, ar),
      label: '往来补损益「' + (r.title || r.id) + '」'
    });
    logAudit('docPnl', pnlK, ar, { doc: r.id, amount: amt });
    rebuildMonths(); rebuildAllSeries(); save(true);
    return { mod: pnlK, id: ar.id, docMod: k, docId: r.id, amount: amt };
  }
  // v201：批量补「往来单未配损益」。ids 形如 'receivable:rec-xxx'
  function linkDocPnlMany(month, ids) {
    var ok = 0, skipped = 0;
    (ids || []).forEach(function (token) {
      var i = String(token).indexOf(':');
      if (i <= 0) { skipped++; return; }
      var k = String(token).slice(0, i), id = String(token).slice(i + 1);
      var r = linkDocPnl(k, id);
      if (r) ok++; else skipped++;
    });
    if (ok) { rebuildMonths(); rebuildAllSeries(); save(true); }
    return { month: month, done: ok, skipped: skipped };
  }
  function linkPnlAll(month, mode) {
    var gapBefore = pnlGap(month);              // 必须在循环前捕获，否则 before/after 恒等
    var rows = pnlLinkStatus(month).filter(function (x) { return !x.linked; });
    var done = 0, skipped = 0;
    rows.forEach(function (x) {
      var res = linkPnl(x.mod, x.id, mode, { force: true });
      if (res) done++; else skipped++;
    });
    return {
      month: month, mode: mode, total: rows.length, done: done, skipped: skipped,
      gapBefore: gapBefore, gapAfter: pnlGap(month),
      warning: '批量补挂只适用于「新录入、尚未手工登记资金/往来」的单据。演示账套或已手工录过资金流水的账套补挂会重复计算资产，使平衡差额扩大而非收敛。'
    };
  }

  /* ---------- E-9 折旧计提引擎（v14）----------
     固定资产模块已有「原值 / 累计折旧 / 折旧年限」字段，但只会手填，不会自动按月计提。
     本引擎按 直线法（原值 ÷ 年限 ÷ 12）逐月计提，额度封顶在「原值 − 累计折旧」，
     每条资产按 assetId 去重，已提过的月份跳过。生成的计提记录进 asset 模块，
     dep=月折旧、original=0，因此自动进入资产负债表的累计折旧与间接法核对；
     折旧按功能分摊进营业成本/管理/销售/研发费用，同步进入利润表（见 depreciationBreak）。
     折旧非付现，不生成资金流水；现金流量表只在间接法补充资料中体现。 */
  // v15：折旧起算月 = 购入月的下一个月（当月增加的固定资产，下月起计提折旧）。
  // 没有录入日期的老资产不设起算月，按调用月处理，避免历史数据突然停止计提。
  function depStartMonth(a) {
    var acq = String(a.date || '').slice(0, 7);
    return acq ? mShift(acq, 1) : null;
  }
  // v15：资产在 month 是否仍应计提。
  // 处置当月照提、次月起停提；标了「停用 / 已处置」但没填处置日期的，直接停提。
  function depActive(a, month) {
    var dz = String(a.disposedAt || '').slice(0, 7);
    if (dz && month > dz) return false;
    if (!dz && (a.assetState === '停用' || a.assetState === '已处置')) return false;
    var start = depStartMonth(a);
    if (start && month < start) return false;
    return true;
  }
  function depreciationPlan(assetId, month) {
    var a = (db.records.asset || []).filter(function (r) { return r.id === assetId; })[0];
    if (!a || !live(a) || a.source === 'depreciation' || a.source === 'disposal') return null;
    if (!depActive(a, month)) return null;
    var orig = round2(+a.original || 0);
    var life = +a.life || 0;
    if (orig <= 0 || life <= 0) return null;
    /* v291：预计净残值率（默认 0，与历史口径一致）。年折旧额 = 原值 × (1 − 残值率) ÷ 使用年限 */
    var monthlyAmt = round2(orig * (1 - residualRate()) / (life * 12));
    if (monthlyAmt <= 0) return null;
    // 已提累计 = 本引擎生成、且指向同一台母资产的全部计提记录之和。
    // 注意：不读母资产的 dep 字段 —— 本系统 asset 模块是「每条记录独立计原值/折旧」，
    // 母资产 dep 通常保持 0，把累计写回它会让资产负债表累计折旧被重复加一遍。
    var depBefore = 0;
    (db.records.asset || []).forEach(function (r) {
      if (!live(r)) return;   // v249：作废的折旧记录不算「已提」，否则以后每月都少提
      if (r.source === 'depreciation' && r.assetId === assetId) depBefore += (+r.dep || 0);
    });
    depBefore = round2(depBefore);
    var remain = round2(Math.max(0, orig - depBefore));
    var amt = round2(Math.min(monthlyAmt, remain));
    if (amt <= 0) return null;
    return {
      assetId: a.id, title: assetLabel(a), month: month, original: orig,
      depBefore: depBefore, life: life, monthly: monthlyAmt,
      amount: amt, remainAfter: round2(remain - amt),
      startMonth: depStartMonth(a), budgetItem: a.budgetItem || '管理费用'
    };
  }
  function depreciationDone(assetId, month) {
    return (db.records.asset || []).some(function (r) {
      return live(r) && r.source === 'depreciation' && r.assetId === assetId && r.depMonth === month;
    });
  }
  // v15：本月还差几个月没提 —— 用于在弹窗里提前告知「有 3 台资产缺 7 个月」，不再闷头只提当月。
  function depreciationPending(month) {
    var rows = [];
    (db.records.asset || []).forEach(function (a) {
      if (!live(a) || a.source === 'depreciation' || a.source === 'disposal') return;
      if (!depActive(a, month)) return;
      var start = depStartMonth(a) || month;
      if (start > month) return;
      var months = [], cur = start, guard = 0;
      while (cur <= month) {
        if (!depreciationDone(a.id, cur) && !isClosed(cur)) months.push(cur);
        /* v99 P2：`mShift` 会把月份钳在账套区间内，所以「传入的月份比账套最后一个还晚」
           时 cur 永远推不动 —— 这里以前是死循环（实测 2099-01 卡 48 秒才被浏览器掐掉）。
           推不动就收手：本账套的月份上限已经到了，再多也没有月份可提。 */
        var nxt = mShift(cur, 1);
        if (nxt <= cur) break;
        cur = nxt;
        if (++guard > 600) break;
      }
      if (!months.length) return;
      var p = depreciationPlan(a.id, months[0]);
      rows.push({
        assetId: a.id, title: assetLabel(a), months: months, pending: months.length,
        amount: p ? round2(p.monthly * months.length) : 0
      });
    });
    return rows;
  }
  function runDepreciation(month, opt) {
    month = month || latestMonth();
    opt = opt || {};
    // v15：关账月份直接拒绝，不再靠 addRecord 内部拦截后静默跳过（那样 UI 会误报「已提满」）
    if (isClosed(month) && !opt.force) {
      return { month: month, blocked: 'closed', done: [], skipped: [], backfilled: 0, closedSkipped: 0, total: 0, amount: 0 };
    }
    var done = [], skipped = [], created = [], closedSkipped = 0;
    (db.records.asset || []).slice().forEach(function (a) {
      if (!live(a) || a.source === 'depreciation' || a.source === 'disposal') return;
      if (!depActive(a, month)) { skipped.push(a.id); return; }
      var start = depStartMonth(a) || month;
      if (start > month) { skipped.push(a.id); return; }
      var cur = start, made = 0;
      while (cur <= month) {
        /* 同上：推不动就停，否则月末那个「提折旧」按钮在越界月份上会转圈 */
        var nxt2 = mShift(cur, 1);
        if (nxt2 <= cur) break;
        if (isClosed(cur)) { if (cur === month) closedSkipped++; cur = nxt2; continue; }
        if (depreciationDone(a.id, cur)) { cur = nxt2; continue; }
        var p = depreciationPlan(a.id, cur);
        if (!p) break;                       // 已提满 / 已处置，后续月份也不用再提
        var depRec = addRecord('asset', {
          // v16：只写这条记录真正需要的字段。以前带上 original:0 / life / status，
          // 单条 265 字节，500 条多占 30% 空间，列表里还多出几列空值。
          date: cur + '-28', title: '折旧 · ' + assetLabel(a), category: a.category || '',
          dep: p.amount, source: 'depreciation', assetId: a.id, depMonth: cur, depRun: month
        }, { noUndo: true, silent: true, batch: true });
        if (!depRec) break;
        // 不回写母资产的 dep：本系统 asset 模块每条记录独立计原值/折旧，
        // 累计折旧由所有 source='depreciation' 记录的 dep 求和得出（见 depreciationPlan）。
        done.push({ assetId: a.id, month: cur, amount: p.amount });
        created.push({ mod: 'asset', rec: depRec });
        made++;
        cur = nxt2;
      }
      if (!made) skipped.push(a.id);
    });
    if (created.length) {
      pushUndo({ type: 'depreciation', month: month, created: created, label: month + ' 折旧计提 ' + created.length + ' 条' });
      logAudit('depreciation', 'asset', null, { month: month, count: created.length });
      rebuildMonths(); rebuildAllSeries(); save(true);
    }
    var backfilled = done.filter(function (d) { return d.month !== month; }).length;
    return {
      month: month, done: done, skipped: skipped, created: created.length,
      backfilled: backfilled, closedSkipped: closedSkipped,
      total: done.length, amount: round2(done.reduce(function (s, d) { return s + d.amount; }, 0))
    };
  }
  function undoDepreciation(month) {
    // v15：按「本次计提批次」撤销 —— 补提会把往月记录一起建出来，只删当月会留下半截数据。
    // v192：同一月份可能计提过多批（又买了资产 / 撤销后再提），depRun 是「计提月份」不是「批次」。
    // 以前按 depRun===month 一把全删，会把更早那批的往月记录（如 2026-11）也抹掉 ——
    // 现在只认撤销栈里最近一个「还有记录在册」的同月批次；找不到批次才退回按 depRun 过滤。
    var liveIds = {};
    (db.records.asset || []).forEach(function (r) {
      if (r.source === 'depreciation') liveIds[r.id] = 1;
    });
    var pick = null;
    try {
      for (var i = undoStack.length - 1; i >= 0; i--) {
        var e = undoStack[i];
        if (!e || e.type !== 'depreciation' || e.month !== month) continue;
        var ids = {};
        var n = 0;
        (e.created || []).forEach(function (c) {
          if (c && c.rec && liveIds[c.rec.id]) { ids[c.rec.id] = 1; n++; }
        });
        if (n) { pick = ids; break; }
      }
    } catch (x) { pick = null; }
    var hit = function (r) {
      if (r.source !== 'depreciation') return false;
      if (pick) return !!pick[r.id];
      return r.depRun === month || (!r.depRun && r.depMonth === month);
    };
    var created = (db.records.asset || []).filter(hit);
    if (!created.length) return null;
    db.records.asset = (db.records.asset || []).filter(function (r) { return !hit(r); });
    logAudit('depreciationUndo', 'asset', null, { month: month, count: created.length });
    rebuildMonths(); rebuildAllSeries(); save(true);
    return { month: month, removed: created.length };
  }

  /* ---------- v16：资产处置 ----------
     以前「处置」只是一个状态标签：卖掉的设备照样计提，处置损益也没人算。
     现在一次处置做三件事：
       1) 生成处置记录（source='disposal'）：原值/累计折旧按负数冲回资产负债表；
          处置收入 − 清理费用 − 账面净值 = 处置损益；
       2) 处置当月照提（先把当月折旧补上再算净值），次月起停提；
       3) 处置损益进利润表「营业外收支」——利得进营业外收入，损失进营业外支出。
     卖设备的钱通常走银行，不在资金台账自动生成，避免和手工流水重复计。 */
  function assetAccum(assetId, uptoMonth) {
    var s2 = 0;
    (db.records.asset || []).forEach(function (r) {
      if (r.source === 'depreciation' && r.assetId === assetId && live(r) && String(r.depMonth || '') <= uptoMonth) s2 += (+r.dep || 0);
    });
    return round2(s2);
  }
  function disposalOf(assetId) {
    return (db.records.asset || []).filter(function (r) { return r.source === 'disposal' && r.assetId === assetId; })[0] || null;
  }
  function disposeAsset(assetId, opt) {
    opt = opt || {};
    var a = (db.records.asset || []).filter(function (r) { return r.id === assetId; })[0];
    if (!a) return { error: '资产不存在' };
    if (a.source === 'depreciation' || a.source === 'disposal') return { error: '请选择资产原始记录，不要选折旧或处置记录' };
    if (disposalOf(assetId)) return { error: '该资产已处置过，先撤销原处置' };
    var orig = round2(+a.original || 0);
    if (orig <= 0) return { error: '资产原值为 0，无法计算处置损益' };
    var date = String(opt.date || '').slice(0, 10) || (((db.ui && db.ui.month) ? db.ui.month : latestMonth()) + '-28');
    var month = date.slice(0, 7);
    if (isClosed(month)) return { error: '处置日期所在月份已关账，请先取消关账' };
    // 处置当月照提：当月还没提的话先补上，否则净值会多算一个月折旧
    // v249 修：这里必须再查一次「当月是否已经提过」—— 常见顺序是「先计提折旧、再处置」，
    //          以前无条件调 depreciationPlan，当月就生成两条折旧记录，折旧翻倍、
    //          处置净值偏低、处置利得虚增。
    var pend = depreciationDone(assetId, month) ? null : depreciationPlan(assetId, month);
    if (pend && pend.amount > 0) {
      addRecord('asset', {
        date: month + '-28', title: '折旧 · ' + assetLabel(a), category: a.category || '',
        dep: pend.amount, source: 'depreciation', assetId: assetId, depMonth: month, depRun: 'dispose'
      }, { noUndo: true, silent: true, batch: true });
    }
    var acc = assetAccum(assetId, month);
    var net = round2(Math.max(0, orig - acc));
    var income = round2(+opt.income || 0);
    var fee = round2(+opt.fee || 0);
    var gain = round2(income - fee - net);
    var rec = addRecord('asset', {
      date: date, title: '处置 · ' + assetLabel(a), amount: income,
      original: round2(-orig), dep: round2(-acc),
      source: 'disposal', assetId: assetId,
      disposalIncome: income, disposalFee: fee, disposalNet: net, disposalGain: gain,
      remark: opt.remark || ''
    }, { batch: true });
    /* v253：处置收到的净现金要进资金台账 —— 凭证层处置分录已经借了 1001（netCash），
       以前这里不建流水：资金模块看不到这笔钱，两边余额差一截；用户再手工补一笔又会被记两遍。
       用 source='disposal' 标记，凭证层见到就跳过（现金已在处置凭证里，不再重复记）。 */
    var cashNet = round2(income - fee);
    var fundRec = null;
    if (Math.abs(cashNet) > 0.005) {
      fundRec = addRecord('fund', {
        date: date, title: '处置收款 · ' + assetLabel(a), party: opt.party || a.party || '',
        dim: cashNet > 0 ? '流入' : '流出', amount: Math.abs(cashNet), status: '已完成', account: '基本户',
        cashFlow: '投资', source: 'disposal', sourceId: rec.id
      }, { batch: true });
    }
    updateRecordRaw('asset', assetId, Object.assign({}, a, { assetState: '已处置', disposedAt: date }));
    rebuildMonths(); rebuildAllSeries(); save(true);
    logAudit('dispose', 'asset', assetId, { net: net, gain: gain });
    return { rec: rec, net: net, acc: acc, income: income, fee: fee, gain: gain, date: date, fund: fundRec };
  }
  function undispose(assetId) {
    var d = disposalOf(assetId);
    if (!d) return null;
    db.records.asset = (db.records.asset || []).filter(function (r) { return r.id !== d.id; });
    /* v253：处置时自动生成的收款流水（source='disposal'、sourceId=处置记录）一并撤掉 */
    db.records.fund = (db.records.fund || []).filter(function (r) { return !(r.source === 'disposal' && r.sourceId === d.id); });
    var a = (db.records.asset || []).filter(function (r) { return r.id === assetId; })[0];
    if (a) updateRecordRaw('asset', assetId, Object.assign({}, a, { assetState: '正常', disposedAt: '' }));
    rebuildMonths(); rebuildAllSeries(); save(true);
    logAudit('undispose', 'asset', assetId, {});
    return { assetId: assetId, removed: d.id };
  }
  // 处置损益按月份汇总：利得进营业外收入，损失进营业外支出
  function disposalSplit(month) {
    var gain = 0, loss = 0;
    (db.records.asset || []).forEach(function (r) {
      if (!live(r) || r.source !== 'disposal') return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      var g = +r.disposalGain || 0;
      if (g > 0) gain += g; else loss += -g;
    });
    return { gain: round2(gain), loss: round2(loss) };
  }

  // v16：折旧计划表 —— 每台资产在本月的月折旧、已提累计、净值、剩余月数、状态
  function depreciationSchedule(month) {
    month = month || latestMonth();
    var out = [];
    (db.records.asset || []).forEach(function (a) {
      if (!live(a) || a.source === 'depreciation' || a.source === 'disposal') return;
      var orig = round2(+a.original || 0);
      if (orig <= 0) return;
      var life = +a.life || 0;
      var acc = assetAccum(a.id, month);
      var p = depreciationPlan(a.id, month);
      var monthly = p ? p.monthly : (life > 0 ? round2(orig * (1 - residualRate()) / (life * 12)) : 0);
      var net = round2(Math.max(0, orig - acc));
      var disp = disposalOf(a.id);
      out.push({
        assetId: a.id, name: assetLabel(a), category: a.category || '',
        original: orig, life: life, monthly: monthly, acc: acc, net: net,
        remainMonths: monthly > 0 ? Math.ceil(net / monthly) : 0,
        done: depreciationDone(a.id, month),
        plan: p ? p.amount : 0,
        state: disp ? '已处置' : (a.assetState || '正常'),
        disposedAt: a.disposedAt || (disp ? disp.date : '')
      });
    });
    return out;
  }

  /* ---------- 模块联动三：报销付款 → 资金流出 ----------
     报销单点「付款」，自动生成一条资金台账的流出记录，
     资金余额、现金流量表、勾稽三处同时跟着动。 */
  function payExpense(id) {
    var arr = db.records.expense || [];
    var r = arr.filter(function (x) { return x.id === id; })[0];
    if (!r) return null;
    var total = +r.amount || 0;
    var paid = +r.paid || 0;
    var rest = round2(total - paid);
    if (rest <= 0.005) return { done: true, rest: 0, fund: null };
    var month = String(r.date || '').slice(0, 7) || latestMonth();
    var fundRec = addRecord('fund', {
      date: r.date, title: '报销付款 · ' + (r.title || ''), party: r.applicant || r.party || '',
      dim: '流出', amount: rest, status: '已完成', account: '基本户',
      source: 'expense', sourceId: r.id
    }, { silentSettle: true });
    r.paid = round2(paid + rest);
    if (r.paid >= total - 0.005) r.status = '已完成';
    logAudit('pay', 'expense', r, { note: '生成资金流出 ' + num(rest) });
    rebuildRecvPaySeries();
    save(true);
    return { done: true, rest: rest, fund: fundRec };
  }

  /* ---------- v33：预算的「实际发生」从账里取，不再手填 ----------
     以前 actualAmt 只是记录上一个手填的数，跟账本毫无关系 —— 执行率、超支预警、
     标准成本三处全建在这个死数上。现在按预算科目的业务维度回账里取真实发生额：
       销售预算 → 营业收入（incomeStatement().rev，已剔除投资收益/营业外收入）
       管理预算 → 管理费用（expenseBreak().admin）
       研发预算 → 研发费用（expenseBreak().rd）
       资本预算 → 当月新增固定资产原值（不含折旧计提 / 处置记录）
       标准成本 → 成本模块当月归集额
     认不出维度的预算项仍然用手填的 actualAmt（老账套不受影响；记录上标
     actualMode:'manual' 的也一律用手填值，保证历史数字一个不变）。 */
  var BUDGET_AUTO_RULES = [
    { keys: ['销售', '收入', '营收'], label: '营业收入', pick: function (m) { return incomeStatement(m).rev; } },
    { keys: ['管理', '行政'], label: '管理费用', pick: function (m) { return expenseBreak(m).admin; } },
    { keys: ['研发', '技术'], label: '研发费用', pick: function (m) { return expenseBreak(m).rd; } },
    { keys: ['销售费用', '营销'], label: '销售费用', pick: function (m) { return expenseBreak(m).sell; } },
    { keys: ['资本', '投资', '设备', '资产'], label: '当月新增固定资产原值', pick: function (m) {
      return sum(monthly('asset', m).filter(function (r) {
        return r.source !== 'depreciation' && r.source !== 'disposal';
      }), function (r) { return +r.original || 0; });
    } },
    { keys: ['标准成本', '成本'], label: '当月归集成本', pick: function (m) { return total('cost', m); } }
  ];
  /* v173：关键字之间有包含关系（「销售」⊂「销售费用」）。以前按规则顺序命中就返回，
     一条「销售费用预算」被第一条的「销售」抢走，取成营业收入 —— 预算 4,000、实际 43,000、
     超支 39,000 全是假的。改成最长关键字优先，同长再按规则顺序。 */
  function budgetAutoMatch(title, dim) {
    var tag = String(dim || '') + '|' + String(title || '');
    var best = null, bestLen = 0;
    for (var i = 0; i < BUDGET_AUTO_RULES.length; i++) {
      var rule = BUDGET_AUTO_RULES[i];
      for (var j = 0; j < rule.keys.length; j++) {
        var key = rule.keys[j];
        if (tag.indexOf(key) >= 0 && key.length > bestLen) { best = rule; bestLen = key.length; }
      }
    }
    return best;
  }
  // v36：这条预算是按哪个口径自动取数的（给部门下钻显示用）
  function budgetAutoRuleName(title, dim) {
    var rule = budgetAutoMatch(title, dim);
    return rule ? (rule.label || '') : '';
  }
  function budgetAutoActual(title, dim, month) {
    var rule = budgetAutoMatch(title, dim);
    if (rule) { try { return r2(rule.pick(month)); } catch (e) { return null; } }
    return null;   // 认不出 → 退回手填值
  }
  // 单条预算记录在某月的「实际发生」：返回 { value, source: 'auto'|'manual' }
  function budgetActualOf(r, month) {
    if (r.actualMode === 'manual') {
      return { value: r.actualAmt != null ? r2(r.actualAmt) : r2(r.amount), source: 'manual' };
    }
    var auto = budgetAutoActual(r.title, r.dim, month);
    if (auto != null) return { value: auto, source: 'auto' };
    return { value: r.actualAmt != null ? r2(r.actualAmt) : r2(r.amount), source: 'manual' };
  }
  // 当月所有预算项的实际发生合计（KPI / 趋势图用）
  function budgetActual(month) {
    return r2(sum(liveRows('budget', month), function (r) { return budgetActualOf(r, month).value; }));
  }
