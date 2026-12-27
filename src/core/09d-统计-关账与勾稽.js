  /* ---------- v50：关账前自动体检 ----------
     把「月底该查的都查一遍」做成一个函数：每项给 通过 / 待确认(warn) / 不过(fail) + 一句话 + 去哪改 */
  function _cashOf(month) {
    var bs = balanceSheet(month) || {};
    var row = (bs.assets || []).filter(function (a) { return String(a.label || '').indexOf('货币资金') >= 0; })[0];
    if (!row) return 0;
    if (typeof row.value === 'number') return row.value;
    return parseFloat(String(row.value || '').replace(/[,\s¥]/g, '')) || 0;
  }
  function _overdueOf(kind, month) {
    var rows = openBook(kind, month) || [], amt = 0, n = 0;
    rows.forEach(function (r) {
      var od = overdueInfo(r, month);
      if (od && od.overdue) { amt += (+r.openAmt || 0); n++; }
    });
    return { amt: r2(amt), n: n };
  }
  function _monthDocs(month) {
    var n = 0;
    MODULES.forEach(function (x) {
      if (x.k === 'overview') return;
      n += (monthly(x.k, month) || []).filter(live).length;
    });
    return n;
  }

  /* ---------- v51：体检开药 ----------
     体检把问题查出来之后，「下一步做什么」也要给出来：
     能算的算出清单（逾期该催谁），能一键做的直接做（计提折旧、自动认领）。 */
  // ===== v54：该付名单 =====
  // 应收那边我们追着别人要；应付这边反过来 —— 欠着的钱拖久了会被断供、涨价、扣信用。
  // 按供应商聚合，给出「先付谁」的顺序：逾期最久 → 快到期的 → 金额大的。
  function payList(month, opt) {
    opt = opt || {};
    var m = month || latestMonth();
    var soonDays = +(opt.soonDays != null ? opt.soonDays : 7);
    var asOf = String(opt.asOf || _refDate(m));
    var by = {}, order = [];
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填供应商）';
      if (!by[p]) { by[p] = { party: p, openAmt: 0, cnt: 0, maxDays: 0, minLeft: null, dueDate: '', minDue: '', payId: '' }; order.push(p); }
      var x = by[p];
      x.openAmt = round2(x.openAmt + v);
      x.cnt++;
      var od = 0, left = null;
      try { var info = overdueInfo(r, m); od = +(info.overdue || 0); left = (info.notDue ? +info.leftDays : 0); } catch (e) { od = 0; left = null; }
      if (od > x.maxDays) { x.maxDays = od; x.payId = r.id; x.dueDate = String(r.dueDate || '').slice(0, 10); }
      if (left != null && (x.minLeft == null || left < x.minLeft)) { x.minLeft = left; x.minDue = String(r.dueDate || '').slice(0, 10); }
    });
    // 付款历史：settledBy 里 pay 条目的最近日期与次数
    var pays = {};
    (db.records.payable || []).forEach(function (r) {
      if (!live(r)) return;
      var p = partyOf(r) || '';
      if (!p) return;
      (r.settledBy || []).forEach(function (sb) {
        if (!sb || sb.collect) return;
        var d = String(sb.date || sb.at || '').slice(0, 10);
        var y = pays[p] || (pays[p] = { n: 0, last: '' });
        y.n++;
        if (d && d > y.last) y.last = d;
      });
    });
    var list = [];
    order.forEach(function (p) {
      var x = by[p];
      var kind = '', level = '';
      if (x.maxDays > 0) { kind = 'overdue'; level = 'bad'; }
      else if (x.minLeft != null && x.minLeft <= soonDays) { kind = 'soon'; level = 'warn'; }
      else { kind = 'later'; level = 'ok'; }
      var y = pays[p] || { n: 0, last: '' };
      list.push({
        party: p, openAmt: x.openAmt, cnt: x.cnt,
        maxDays: x.maxDays, minLeft: x.minLeft, dueDate: x.dueDate || x.minDue,
        paidTimes: y.n, lastPay: y.last, kind: kind, level: level,
        payId: x.payId,
        why: kind === 'overdue' ? ('已逾期 ' + x.maxDays + ' 天没付')
           : kind === 'soon' ? ('还有 ' + (x.minLeft == null ? 0 : x.minLeft) + ' 天到期')
           : '还不用急'
      });
    });
    list.sort(function (a, b) {
      var rank = { bad: 0, warn: 1, ok: 2 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      if (a.level === 'bad') return b.maxDays - a.maxDays;
      if (a.level === 'warn') return (a.minLeft == null ? 99 : a.minLeft) - (b.minLeft == null ? 99 : b.minLeft);
      return b.openAmt - a.openAmt;
    });
    var overdue = 0, overdueAmt = 0, soon = 0, soonAmt = 0, amount = 0;
    list.forEach(function (x) {
      amount += x.openAmt;
      if (x.kind === 'overdue') { overdue++; overdueAmt += x.openAmt; }
      if (x.kind === 'soon') { soon++; soonAmt += x.openAmt; }
    });
    return {
      month: m, label: mLabel(m), asOf: asOf, soonDays: soonDays,
      list: list, count: list.length, amount: round2(amount),
      overdue: overdue, overdueAmount: round2(overdueAmt),
      soon: soon, soonAmount: round2(soonAmt)
    };
  }

  // ===== v55：供应商账期 + 一周付款计划 =====
  // 「该付名单」回答先付谁；付款计划回答「这一周，哪天付谁、付多少」。
  // 到期日优先用应付单自己填的 dueDate；没填的，只在供应商设了账期时才推算（日期 + 账期天数），
  // 没设账期就老实说「没定到期日」—— 不替老板猜。
  function payTermsAll() {
    var t = (db.settings && db.settings.payTerms) || {};
    var out = {};
    Object.keys(t).forEach(function (k) { out[k] = +t[k]; });
    return out;
  }
  function payTermOf(party) {
    var t = (db.settings && db.settings.payTerms) || {};
    var v = t[String(party || '')];
    return (v == null || v === '') ? null : +v;
  }
  function setPayTerm(party, days) {
    var p = String(party || '').trim();
    if (!p) return false;
    var d = (days == null || days === '') ? null : Math.round(+days);
    if (d != null && (isNaN(d) || d < 0 || d > 365)) return false;
    if (!db.settings) db.settings = {};
    db.settings.payTerms = db.settings.payTerms || {};
    if (d == null) delete db.settings.payTerms[p];
    else db.settings.payTerms[p] = d;
    save();
    return true;
  }

  /* v68：客户账期（应收侧对称物）
     以前只有供应商账期，应收单的到期日在表单里还是隐藏字段 —— 于是「账期」这个概念
     在应收侧根本不存在，逾期只能回落到开单日，对账单导入的应收当月就被判成逾期。
     这里把客户账期补上：导入对账单时按「期末日 + 账期」写 dueDate，下月带出时也不用重填。 */
  function custTermsAll() {
    var t = (db.settings && db.settings.custTerms) || {};
    var out = {};
    Object.keys(t).forEach(function (k) { out[k] = +t[k]; });
    return out;
  }
  function custTermOf(party) {
    var t = (db.settings && db.settings.custTerms) || {};
    var v = t[String(party || '')];
    return (v == null || v === '') ? null : +v;
  }
  function setCustTerm(party, days) {
    var p = String(party || '').trim();
    if (!p) return false;
    var d = (days == null || days === '') ? null : Math.round(+days);
    if (d != null && (isNaN(d) || d < 0 || d > 365)) return false;
    if (!db.settings) db.settings = {};
    db.settings.custTerms = db.settings.custTerms || {};
    if (d == null) delete db.settings.custTerms[p];
    else db.settings.custTerms[p] = d;
    save();
    return true;
  }
  function _addDays(dateStr, n) {
    var ts = Date.parse(String(dateStr || '').slice(0, 10) + 'T00:00:00Z');
    if (isNaN(ts)) return '';
    return new Date(ts + (+n || 0) * 864e5).toISOString().slice(0, 10);
  }
  function _dow(dateStr) {
    var ts = Date.parse(String(dateStr || '').slice(0, 10) + 'T00:00:00Z');
    if (isNaN(ts)) return '';
    return '周' + '日一二三四五六'.charAt(new Date(ts).getUTCDay());
  }
  /* 一笔应付的「到期日」：优先单子自己填的；没填且供应商设了账期，才按 开单日 + 账期 推算。 */
  function _payDueOf(r) {
    var due = String(r.dueDate || '').slice(0, 10);
    if (due) return { due: due, derived: false, term: null };
    var p = partyOf(r) || '';
    var term = payTermOf(p);
    if (term != null && r.date) {
      var d = _addDays(r.date, term);
      if (d) return { due: d, derived: true, term: term };
    }
    return { due: '', derived: false, term: term };
  }

  /* 一周付款计划：按「到期日」把未付应付摊到具体某天。
     - 到期日已过的 → 马上付（overdue）
     - 落在 asOf..asOf+horizon-1 的 → 按天分组（days）
     - 更远的 → 以后再说（later）
     - 没填到期日、供应商也没设账期的 → 排不进计划（noDue），不瞎猜 */
  function payPlan(month, opt) {
    opt = opt || {};
    var m = month || latestMonth();
    var daysN = Math.max(1, Math.min(31, Math.round(+(opt.days != null ? opt.days : 7))));
    var asOf = String(opt.asOf || _refDate(m)).slice(0, 10);
    var endDate = _addDays(asOf, daysN);
    var overdue = { count: 0, amount: 0, list: [] };
    var later = { count: 0, amount: 0 };
    var noDue = { count: 0, amount: 0 };
    var buckets = {};
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填供应商）';
      var dd = _payDueOf(r);
      var due = dd.due, derived = dd.derived, term = dd.term;
      var item = {
        id: r.id, party: p, title: String(r.title || r.note || '').slice(0, 40),
        base: String(r.date || '').slice(0, 10), amount: round2(v),
        due: due, derived: derived, term: term
      };
      if (!due) {
        item.why = '没填到期日、供应商也没设账期';
        noDue.count++; noDue.amount += item.amount; return;
      }
      if (due < asOf) {
        item.why = '到期日 ' + due + ' 已经过了';
        overdue.list.push(item); overdue.count++; overdue.amount += item.amount; return;
      }
      if (due < endDate) {
        item.why = derived ? ('按账期 ' + term + ' 天，' + item.base + ' 起算') : ('约定 ' + due + ' 付款');
        var b = buckets[due] || (buckets[due] = { date: due, dow: _dow(due), list: [], amount: 0, count: 0 });
        b.list.push(item); b.count++; b.amount = round2(b.amount + item.amount); return;
      }
      item.why = '到期日 ' + due + ' 在本周之后';
      later.count++; later.amount += item.amount;
    });
    var days = Object.keys(buckets).sort().map(function (k) { return buckets[k]; });
    days.forEach(function (b) { b.list.sort(function (a, c) { return c.amount - a.amount; }); });
    overdue.list.sort(function (a, c) { return (a.due < c.due ? -1 : a.due > c.due ? 1 : c.amount - a.amount); });
    var weekCount = 0, weekAmount = 0;
    days.forEach(function (b) { weekCount += b.count; weekAmount += b.amount; });
    var total = round2(overdue.amount + later.amount + noDue.amount + weekAmount);
    return {
      month: m, label: mLabel(m), asOf: asOf, horizon: daysN, endDate: endDate,
      overdue: { count: overdue.count, amount: round2(overdue.amount), list: overdue.list },
      days: days, weekCount: weekCount, weekAmount: round2(weekAmount),
      later: { count: later.count, amount: round2(later.amount) },
      noDue: { count: noDue.count, amount: round2(noDue.amount) },
      count: overdue.count + weekCount + later.count + noDue.count,
      amount: total
    };
  }

  /* 付款日历：把本月的到期日铺成月历。
     格子里是「那天要付几笔、多少」；月初之前到期的算「已逾期」，下月才到期的算「下月」，
     没到期日也没账期的算「没定」—— 三类都不混进格子。 */
  function payCalendar(month, opt) {
    opt = opt || {};
    var m = month || latestMonth();
    var asOf = String(opt.asOf || _refDate(m)).slice(0, 10);
    var firstDate = m + '-01';
    var endDate = _monthEnd(m);
    var firstTs = Date.parse(firstDate + 'T00:00:00Z');
    var endTs = Date.parse(endDate + 'T00:00:00Z');
    var dow = (new Date(firstTs).getUTCDay() + 6) % 7;   // 0 = 周一
    var startTs = firstTs - dow * 864e5;
    var weekN = Math.ceil(((endTs - startTs) / 864e5 + 1) / 7);
    var byDate = {}, overdue = { count: 0, amount: 0, list: [] },
      after = { count: 0, amount: 0 }, unplanned = { count: 0, amount: 0 };
    var monthCount = 0, monthAmount = 0;
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填供应商）';
      var dd = _payDueOf(r);
      var item = {
        id: r.id, party: p, title: String(r.title || r.note || '').slice(0, 40),
        base: String(r.date || '').slice(0, 10), amount: round2(v),
        due: dd.due, derived: dd.derived, term: dd.term
      };
      if (!dd.due) { unplanned.count++; unplanned.amount += item.amount; return; }
      if (dd.due < firstDate) { overdue.list.push(item); overdue.count++; overdue.amount += item.amount; return; }
      if (dd.due > endDate) { after.count++; after.amount += item.amount; return; }
      (byDate[dd.due] = byDate[dd.due] || []).push(item);
      monthCount++; monthAmount += item.amount;
    });
    overdue.list.sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : b.amount - a.amount; });
    var refTs = Date.parse(asOf + 'T00:00:00Z');
    var cells = [], weeks = [];
    for (var i = 0; i < weekN * 7; i++) {
      var ts = startTs + i * 864e5;
      var date = new Date(ts).toISOString().slice(0, 10);
      var inMonth = date >= firstDate && date <= endDate;
      var items = (byDate[date] || []).slice().sort(function (a, b) { return b.amount - a.amount; });
      var amt = 0;
      items.forEach(function (x) { amt += x.amount; });
      var level = '';
      if (inMonth && items.length) level = ts < refTs ? 'bad' : (ts < refTs + 7 * 864e5 ? 'warn' : 'ok');
      var cell = {
        date: date, day: +date.slice(8, 10), inMonth: inMonth,
        dow: (new Date(ts).getUTCDay() + 6) % 7,
        items: items, count: items.length, amount: round2(amt), level: level,
        isToday: date === new Date().toISOString().slice(0, 10)
      };
      cells.push(cell);
      if (i % 7 === 0) { weeks.push({ cells: [], amount: 0, count: 0 }); }
      var w = weeks[weeks.length - 1];
      w.cells.push(cell); w.amount = round2(w.amount + cell.amount); w.count += cell.count;
    }
    return {
      month: m, label: mLabel(m), asOf: asOf, firstDate: firstDate, endDate: endDate,
      weeks: weeks, cells: cells, weekCount: weekN,
      monthCount: monthCount, monthAmount: round2(monthAmount),
      overdue: { count: overdue.count, amount: round2(overdue.amount), list: overdue.list },
      after: { count: after.count, amount: round2(after.amount) },
      unplanned: { count: unplanned.count, amount: round2(unplanned.amount) }
    };
  }

  // ===== v53：该催名单 =====
  // 承诺回款管的是「答应过、没兑现」；这里管另一半 ——「欠着、但我一直没开口」。
  // 两种该催：①逾期够久、一次都没催过（never）②催过，但距上次催收已经很久（stale）。
  function chaseList(month, opt) {
    opt = opt || {};
    var m = month || latestMonth();
    var gap = +(opt.gapDays != null ? opt.gapDays : 30);
    var asOf = String(opt.asOf || _refDate(m));
    var by = {}, order = [];
    openBook('receivable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填客户）';
      if (!by[p]) { by[p] = { party: p, openAmt: 0, cnt: 0, maxDays: 0, arId: '', arDate: '' }; order.push(p); }
      var x = by[p];
      x.openAmt = round2(x.openAmt + v);
      x.cnt++;
      var od = 0;
      try { od = +(overdueInfo(r, m).overdue || 0); } catch (e) { od = 0; }
      if (od > x.maxDays) { x.maxDays = od; x.arId = r.id; x.arDate = String(r.date || '').slice(0, 10); }
    });
    var rounds = {}, lastAt = {};
    (db.records.collect || []).forEach(function (c) {
      if (!live(c) || !isDunningRec(c)) return;   // v68：回款不算催收轮次
      var ar = (db.records.receivable || []).filter(function (x) { return x.id === c.recId; })[0];
      var p = String(c.party || c.customer || '').trim() || (ar ? (partyOf(ar) || '') : '');
      if (!p) return;
      rounds[p] = (+rounds[p] || 0) + 1;
      var d = String(c.date || '').slice(0, 10);
      if (d && (!lastAt[p] || d > lastAt[p])) lastAt[p] = d;
    });
    var list = [];
    order.forEach(function (p) {
      var x = by[p];
      var rn = rounds[p] || 0;
      var last = lastAt[p] || '';
      var since = last ? _dateDiff(last, asOf) : null;
      var kind = '', level = '';
      if (rn === 0 && x.maxDays >= gap) { kind = 'never'; level = 'bad'; }
      else if (rn > 0 && x.maxDays > 0 && since != null && since >= gap) { kind = 'stale'; level = 'warn'; }
      if (!kind) return;
      list.push({
        party: p, openAmt: x.openAmt, cnt: x.cnt, maxDays: x.maxDays,
        rounds: rn, lastCollect: last, daysSince: since, kind: kind, level: level,
        arId: x.arId, arDate: x.arDate,
        why: kind === 'never' ? ('逾期 ' + x.maxDays + ' 天，一次都还没催过')
           : ('逾期 ' + x.maxDays + ' 天，上次催收是 ' + last + '（' + since + ' 天前）')
      });
    });
    list.sort(function (a, b) {
      var rank = { bad: 0, warn: 1 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      if (a.maxDays !== b.maxDays) return b.maxDays - a.maxDays;
      return b.openAmt - a.openAmt;
    });
    var never = 0, neverAmt = 0, stale = 0, staleAmt = 0, amount = 0;
    list.forEach(function (x) {
      amount += x.openAmt;
      if (x.kind === 'never') { never++; neverAmt += x.openAmt; }
      else { stale++; staleAmt += x.openAmt; }
    });
    return {
      month: m, label: mLabel(m), gapDays: gap, asOf: asOf,
      list: list, count: list.length, amount: round2(amount),
      never: never, neverAmount: round2(neverAmt),
      stale: stale, staleAmount: round2(staleAmt)
    };
  }

  // ===== v52：承诺回款跟踪 =====
  // 「催收记录里写了承诺日」不等于「客户会还」。这里把承诺过、但对应客户还有未收余额的挑出来，
  // 按承诺日跟参照日比：过期 = 该再催 / 今天到期 = 今天就得问 / 一周内 = 先打个预防针。
  // 参照日默认真实今天（截图与使用都是「今天该干什么」），测试传 opt.asOf 固定下来。
  // 参照日：账套数据可能「只到上个月」，这时候拿真实今天去比会得到「过期 157 天」这种吓人的数，
  // 所以取 min(今天, 当月末) —— 看当月就是今天，看历史月就是那个月的月末。
  function _monthEnd(month) {
    var y = +String(month).slice(0, 4), mm = +String(month).slice(5, 7);
    if (!y || !mm) return String(month) + '-28';
    var d = new Date(Date.UTC(y, mm, 0));
    return String(month) + '-' + (d.getUTCDate() < 10 ? '0' : '') + d.getUTCDate();
  }
  function _refDate(month) {
    var today = new Date().toISOString().slice(0, 10);
    var end = _monthEnd(month);
    return today < end ? today : end;
  }
  function _dateDiff(from, to) {
    var x = Date.parse(String(from || '').slice(0, 10) + 'T00:00:00Z');
    var y = Date.parse(String(to || '').slice(0, 10) + 'T00:00:00Z');
    if (isNaN(x) || isNaN(y)) return 0;
    return Math.round((y - x) / 864e5);
  }
  function promiseList(month, opt) {
    opt = opt || {};
    var m = month || latestMonth();
    var asOf = String(opt.asOf || _refDate(m));
    var openBy = {};
    openBook('receivable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填客户）';
      openBy[p] = round2((+openBy[p] || 0) + v);
    });
    var rounds = {}, latest = {}, order = [];
    (db.records.collect || []).forEach(function (c) {
      if (!live(c)) return;
      var ar = (db.records.receivable || []).filter(function (x) { return x.id === c.recId; })[0];
      var p = String(c.party || c.customer || '').trim() || (ar ? (partyOf(ar) || '') : '');
      if (!p) return;
      rounds[p] = (+rounds[p] || 0) + 1;
      var pd = String(c.promiseDate || '').slice(0, 10);
      if (!pd) return;
      if (!latest[p]) { order.push(p); }
      if (!latest[p] || pd >= latest[p].promiseDate) {
        latest[p] = { promiseDate: pd, collectId: c.id, targetAmt: round2(+c.targetAmt || +c.amount || 0),
                      at: String(c.date || '').slice(0, 10), arId: c.recId || (ar ? ar.id : '') };
      }
    });
    var list = [];
    order.forEach(function (p) {
      var pf = latest[p];
      if (!pf) return;
      var open = +openBy[p] || 0;
      if (open <= 0.005) return;                 // 已经收齐了，不用再盯
      var days = _dateDiff(pf.promiseDate, asOf); // >0 已过期 N 天；0 = 今天到期；<0 还有 N 天
      var level = days > 0 ? 'bad' : (days === 0 ? 'today' : (days >= -7 ? 'soon' : 'plan'));
      list.push({
        party: p, promiseDate: pf.promiseDate, days: days, level: level,
        openAmt: round2(open), rounds: rounds[p] || 1, targetAmt: pf.targetAmt,
        collectId: pf.collectId, arId: pf.arId, lastAt: pf.at,
        why: days > 0 ? ('承诺 ' + pf.promiseDate + ' 回款，过期 ' + days + ' 天还没到账')
           : days === 0 ? ('今天就是承诺的回款日')
           : ('还有 ' + (-days) + ' 天到承诺日')
      });
    });
    list.sort(function (a, b) {
      var rank = { bad: 0, today: 1, soon: 2, plan: 3 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      if (a.level === 'bad') return b.days - a.days;
      return a.days - b.days;
    });
    var broken = 0, brokenAmt = 0, todayN = 0, soonN = 0, amount = 0;
    list.forEach(function (x) {
      amount += x.openAmt;
      if (x.level === 'bad') { broken++; brokenAmt += x.openAmt; }
      if (x.level === 'today') todayN++;
      if (x.level === 'soon') soonN++;
    });
    return {
      month: m, label: mLabel(m), asOf: asOf,
      list: list, count: list.length,
      amount: round2(amount), broken: broken, brokenAmount: round2(brokenAmt),
      today: todayN, soon: soonN
    };
  }

  /* v68：collect 表里混着两种东西 —— 真的催收动作（logDunning：金额 0、带轮次、recId 指向应收）
     和回款（对账单「本期已收」或批量回款：recovered > 0）。判断「催过没有」只能用前者。 */
  function isDunningRec(c) {
    if (!c) return false;
    if ((+c.recovered || 0) > 0.005) return false;
    if (c.src === 'statement' || c.src === 'stmtOpen') return false;
    if (String(c.round || '') === '对账') return false;
    return true;
  }
  function dunningList(month, opt) {
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    opt = opt || {};
    var minDays = opt.minDays != null ? +opt.minDays : 30;
    if (!m) return { month: '', list: [], count: 0, amount: 0, bad: 0, noAction: 0, total: 0 };
    var cols = (db.records.collect || []).filter(live);
    // v68：collect 表里混着两种东西 —— 真的催收动作（logDunning，金额 0、带轮次）
    // 和回款（对账单「本期已收」或批量回款，recovered > 0）。以前不分，
    // 结果「刚收过款」被当成「刚催过」，noAction 永远 false、该催名单直接把这家降级。
    var dunCols = cols.filter(isDunningRec);
    var paidCols = cols.filter(function (c) { return !isDunningRec(c); });
    var rows = [];
    openBook('receivable', m).forEach(function (r) {
      var od = overdueInfo(r, m);
      if (!od.valid || !od.overdue) return;
      var who = partyOf(r) || '';
      var key = normParty(who);
      var tr0 = transitOf(r);
      if (tr0 > 0.005 && round2((+r.openAmt || 0) - tr0) <= 0.005) return;   // 全额在途：先别催
      var my = dunCols.filter(function (c) { return normParty(c.party || '') === key; });
      var paid = paidCols.filter(function (c) { return normParty(c.party || '') === key; });
      var last = my.map(function (c) { return String(c.date || ''); }).filter(Boolean).sort().pop() || '';
      var promise = my.map(function (c) { return String(c.promiseDate || ''); }).filter(Boolean).sort().pop() || '';
      var paidAmt = r2(paid.reduce(function (a, c) { return a + (+c.recovered || 0); }, 0));
      var paidLast = paid.map(function (c) { return String(c.date || ''); }).filter(Boolean).sort().pop() || '';
      var days = od.overdue;
      var noAction = !last;
      var level = (days >= 90 || (noAction && days >= minDays)) ? 'bad' : (days >= minDays ? 'warn' : 'info');
      var why = days >= 90 ? ('逾期 ' + days + ' 天，通常该走催收或核销了')
        : (noAction ? ('逾期 ' + days + ' 天，还没记过一次催收') : ('最近一次催收 ' + last));
      if (paidAmt > 0.005) why += '；已回款 ' + money(paidAmt) + (paidLast ? '（' + paidLast + '）' : '');
      if (tr0 > 0.005) why += '；其中 ' + money(tr0) + ' 已在途（客户说已付、还没到账）';
      rows.push({
        id: r.id, party: who, date: String(r.date || ''), dueDate: String(r.dueDate || ''),
        amount: r2(+r.amount || 0), open: r2(+r.openAmt || 0), transit: tr0, days: days,
        lastCollect: last, promiseDate: promise, rounds: my.length, noAction: noAction,
        paidAmt: paidAmt, paidLast: paidLast,
        level: level, why: why
      });
    });
    rows.sort(function (a, b) { return (b.days - a.days) || (b.open - a.open); });
    var amount = r2(rows.reduce(function (a, x) { return a + x.open; }, 0));
    var bad = rows.filter(function (x) { return x.level === 'bad'; }).length;
    var noAction = rows.filter(function (x) { return x.noAction; }).length;
    return {
      month: m, label: m ? mLabel(m) : '', minDays: minDays,
      list: rows, count: rows.length, amount: amount, bad: bad, noAction: noAction,
      badAmount: r2(rows.filter(function (x) { return x.level === 'bad'; }).reduce(function (a, x) { return a + x.open; }, 0))
    };
  }
  // 记一次催收（不冲销任何余额：amount 记 0，只留催收痕迹 + 承诺回款日）
  function logDunning(arId, opt) {
    opt = opt || {};
    var ar = recOf('receivable', arId);
    if (!ar) return { ok: false, msg: '找不到这张应收单' };
    if (ar.status === '已作废') return { ok: false, msg: '这张单已作废' };
    var m = String(opt.month || ar.date || '').slice(0, 7) || latestMonth();
    if (isClosed(m) && !opt.force) return { ok: false, msg: mLabel(m) + ' 已关账，先解锁再记催收' };
    var dt = opt.date || (m + '-28');
    var rec = addRecord('collect', {
      date: dt, title: '催收 · ' + (partyOf(ar) || '客户'),
      party: partyOf(ar) || '', amount: 0, recovered: 0,
      round: opt.round || '第1轮', promiseDate: opt.promiseDate || '',
      targetAmt: r2(+ar.openAmt || +ar.amount || 0), recId: ar.id,
      note: opt.note || ''
    });
    if (!rec) return { ok: false, msg: '记录没写进去（可能这个月已关账）' };
    logAudit('dunning', 'collect', rec, { arId: ar.id });
    return { ok: true, rec: rec, id: rec.id };
  }
  // 体检 → 可执行动作（只给「不通过 / 待确认」的项出方子）
  function closeActions(month) {
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    var c = closeCheck(m);
    var dun = m ? dunningList(m, { minDays: 30 }) : { count: 0, bad: 0, noAction: 0, amount: 0 };
    var out = [];
    function push(key, name, kind, label, count, amount, tone, note) {
      out.push({ key: key, name: name, kind: kind, label: label, count: count || 0, amount: r2(amount || 0), tone: tone || 'warn', note: note || '' });
    }
    c.items.forEach(function (it) {
      if (it.sev === 'ok') return;
      if (it.key === 'dep' && it.sev !== 'ok') {
        var p = depreciationPending(m);
        push('dep', '固定资产折旧', 'depreciate', '一键计提本月折旧', p.length, p.reduce(function (a, x) { return a + (+x.amount || 0); }, 0), 'warn', '提完利润才是真的，也只动这一项');
      } else if (it.key === 'claims') {
        var cs = claimSummary(m);
        push('claims', '收付挂单', 'claim', '去自动认领', cs.count, (cs.inLeft || 0) + (cs.outLeft || 0), 'warn', '认之前会先给你看一遍预演');
      } else if (it.key === 'ar' && dun.count) {
        push('ar', '逾期应收', 'dunning', '生成催收清单', dun.bad || dun.count, dun.badAmount || dun.amount, 'warn',
          dun.bad + ' 笔该重点催，其中 ' + dun.noAction + ' 笔一次都没催过');
      } else if (it.key === 'noflow') {
        /* v114：体检里直接给「一键补流水」—— 看见问题就能当场处理，
           不用再跳到「报表 → 钱在哪」里找按钮。 */
        var pn114 = paidNoFlow(m), rn114 = recvNoFlow(m);
        push('noflow', '单清了钱没动', 'backfill', '一键补流水', pn114.count + rn114.count,
          (pn114.total || 0) + (rn114.total || 0), 'warn',
          '补之前先预演，日期默认取单据日期；整批一条撤销');
      } else if (it.key === 'chronic') {
        /* v162：体检里给「看是哪几家」—— 点进去就是台账，户名再点一下就是每一张单 */
        push('chronic', '老是这几家', 'stmtledger', '看是哪几家', parseInt(it.value, 10) || 0, 0, 'warn',
          '台账里点户名，能看到这家到最近一次对不上的那个月末的每一张单');
      } else if (it.key === 'stmtledger') {
        /* v146：体检里直接给「看对账单台账」，不用先去侧栏找 */
        var badSide146 = 'receivable';
        try {
          var r146 = stmtLedger('receivable').filter(function (x) { return x.month === m; });
          var has146 = r146.some(function (x) { return (x.list || []).some(function (p) { return Math.abs(+p.diff || 0) > 0.005; }); });
          badSide146 = has146 ? 'receivable' : 'payable';
        } catch (e) { }
        push('stmtledger', '对账单', 'stmtledger', '看对账单台账', it.value.indexOf('家对不上') > 0 ? parseInt(it.value, 10) || 0 : 0, 0, 'warn',
          '台账里点「差」看这几家的明细；少了就补单，多了就点开原单改（改的是 ' + (badSide146 === 'receivable' ? '应收' : '应付') + '）');
      } else if (it.key === 'dupin') {
        var dp = dupPairs(m);
        push('dupin', '重复录入', 'dupcheck', '去核对', dp.length, dp.reduce(function (a, x) { return a + (+x.amount || 0); }, 0), 'warn',
          '只提示，不会自动删；确认是哪张多录了再删');
      } else if (it.key === 'pnl') {
        push('pnl', '损益联动', 'pnl', '去月末处理', 0, Math.abs(pnlGap(m)), 'fail', '把本月损益补进资产负债表');
      } else if (it.key === 'reconcile') {
        push('reconcile', '账务勾稽', 'reconcile', '去看哪项对不上', 0, 0, 'fail', '');
      } else if (it.key === 'budget') {
        push('budget', '预算执行', 'budget', '打开超支清单', 0, 0, 'warn', '');
      } else if (it.key === 'prev') {
        push('prev', '上月结账', 'prev', '去结上月', 0, 0, 'warn', '');
      }
    });
    return { month: m, label: m ? mLabel(m) : '', list: out, count: out.length };
  }
  /* v80：一张单子「从哪来」—— 应收 / 应付 / 收入一律以对账单录入为准，
     可列表里以前完全看不出哪张是导进来的、哪张是手工补的。
     于是「我手工补的那笔会不会跟下月对账单撞」永远要打开单据才知道。 */
  function originOf(rec) {
    var s = String((rec && rec.src) || '');
    if (s === 'statement' || s === 'monthlyRecon') return { k: 'stmt', label: '对账单' };
    if (s === 'stmtOpen' || s === 'statementOpen') return { k: 'open', label: '期初' };
    if (s === 'expense') return { k: 'exp', label: '费用转' };
    return { k: 'manual', label: '手工' };
  }

  /* v80：对账单口径核对 —— 对账单说「本月期末共欠 X」，账面明细说「未收共 Y」。
     两个数不等，只可能是两种事：有笔业务没进对账单，或对账单里有行没落成单据。
     只报差额和逐户明细，不动任何数。 */
  function stmtBookCheck(kind, month) {
    kind = kind === 'payable' ? 'payable' : 'receivable';
    var m = String(month || latestMonth()).slice(0, 7);
    var ent = ((db.stmt || {})[kind] || {})[m];
    var stmtClose = 0, srows = [];
    if (ent && ent.parties) {
      ent.parties.forEach(function (p) {
        var cl = round2(+p.close || 0);
        stmtClose = r2(stmtClose + cl);
        srows.push({ party: String(p.party || ''), stmt: cl });
      });
    }
    var bookMap = {}, bookOpen = 0;
    liveRows(kind, m).forEach(function (r) {
      if (r.status === '已作废') return;
      var v = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
      bookOpen = r2(bookOpen + v);
      var nm = normParty(partyOf(r)) || '（未填）';
      bookMap[nm] = r2((bookMap[nm] || 0) + v);
    });
    var out = [];
    srows.forEach(function (p) {
      var nm = normParty(p.party) || '（未填）';
      var bk = bookMap[nm] || 0;
      var d = r2(p.stmt - bk);
      if (Math.abs(d) > 0.005) out.push({ party: p.party || '（未填）', stmt: p.stmt, book: bk, diff: d });
      delete bookMap[nm];
    });
    Object.keys(bookMap).forEach(function (nm) {
      if (Math.abs(bookMap[nm]) <= 0.005) return;
      out.push({ party: nm, stmt: 0, book: bookMap[nm], diff: r2(-bookMap[nm]) });
    });
    out.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    return {
      kind: kind, month: m, hasStmt: !!(ent && ent.parties && ent.parties.length),
      stmtClose: stmtClose, bookOpen: bookOpen, diff: r2(stmtClose - bookOpen),
      rows: out, ok: Math.abs(r2(stmtClose - bookOpen)) <= 0.005
    };
  }

  /* v69：同一笔钱录两遍的护栏。
     对账单导入生成的单据（src === 'statement'）与手工录的单据，同客户 + 同月 + 金额相等
     → 认为可能重复。只提示，不自动删（手工那张也可能是另一笔真实业务）。 */
  function dupPairs(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var out = [];
    ['income', 'expense', 'receivable', 'payable'].forEach(function (k) {
      var rows = monthly(k, m).filter(function (r) { return live(r) && r.status !== '已作废'; });
      var auto = rows.filter(function (r) { return r.src === 'statement'; });
      var manual = rows.filter(function (r) { return r.src !== 'statement'; });
      if (!auto.length || !manual.length) return;
      var used = {};
      auto.forEach(function (a) {
        var av = round2(Math.abs(+a.amount || 0));
        if (av <= 0.005) return;
        var ap = normParty(partyOf(a));
        manual.forEach(function (b) {
          if (used[b.id]) return;
          if (normParty(partyOf(b)) !== ap) return;
          if (Math.abs(round2(Math.abs(+b.amount || 0)) - av) > 0.01) return;
          used[b.id] = 1;
          out.push({
            kind: k, party: partyOf(b) || ap, amount: av,
            autoId: a.id, manualId: b.id,
            autoTitle: String(a.title || ''), manualTitle: String(b.title || '')
          });
        });
      });
    });
    return out;
  }
  function closeCheck(month) {
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    var items = [];
    function add(key, name, sev, value, note, go) {
      items.push({ key: key, name: name, sev: sev, value: value == null ? '' : String(value), note: note || '', go: go || '' });
    }
    var closed = m ? isClosed(m) : false;

    var rc = m ? reconcile(m) : { failed: 0, items: [] };
    add('reconcile', '账务勾稽', rc.failed > 0 ? 'fail' : 'ok',
      rc.failed > 0 ? rc.failed + ' 项对不上' : '全部对上',
      rc.failed > 0 ? (function () {
        var bad = (rc.items || []).filter(function (i) { return i.expected != null ? Math.abs((+i.expect || 0) - (+i.actual || 0)) > 0.011 : false; });
        return (bad[0] && bad[0].name) || '';
      })() : '资产 = 负债 + 权益，各项都自洽', 'reconcile');

    var docs = m ? _monthDocs(m) : 0;
    add('docs', '本月单据', docs > 0 ? 'ok' : 'warn', docs + ' 条',
      docs > 0 ? '' : '这个月一条单据都没有，确认是真没业务，还是忘了录', 'fund');

    var cash = m ? _cashOf(m) : 0;
    add('cash', '货币资金', cash >= 0 ? 'ok' : 'fail', money(cash),
      cash >= 0 ? '' : '账上现金是负的，通常是有付款没记收款，或者流水录错了', 'fund');

    // 历史遗留的平衡差额不该拦人关账：只有「本月新增的差额」才算硬伤
    var gap = m ? pnlGap(m) : 0;
    // v66：这里原来用 prevMonth()，但 MONTHS 从建账月开始 → 首月「上月」返回自己，
    // 于是本月新增的差额被算成 gapNew=0，被当成「以前月份留下的」放过去，canClose 还判 true。
    // 用纯算术的 mPrevRaw()，且它不在账期内（首月）时历史差额就是 0。
    var _pm = m ? mPrevRaw(m) : '';
    var gapPrev = (_pm && mIdx(_pm) >= 0) ? pnlGap(_pm) : 0;
    var gapNew = r2(gap - gapPrev);
    add('pnl', '损益联动', Math.abs(gap) <= 1 ? 'ok' : (Math.abs(gapNew) <= 1 ? 'warn' : 'fail'),
      money(gap) + (Math.abs(gapNew) > 1 ? '（本月新增 ' + money(gapNew) + '）' : ''),
      Math.abs(gap) <= 1 ? '损益已经和资产负债表对上，不用补损益，也不用补挂'
        : (Math.abs(gapNew) <= 1 ? '这是以前月份留下的差额，本月没再增加；本月新增的差额才是硬伤'
          /* v170：原来一律叫人「去补损益」，教程里这 1.88 万其实是收回前期应收——
             钱到了、往来清了、本月并没有新收入，补挂补不出来；照着提示点「一键补挂」
             反而会把对账单已确认的收入重复造一遍流水。先把回款对应的单据月份核清楚。 */
          : '本月新增差额先核一笔：如果是收回前期应收/应付（钱到了、老单清了），不用补损益；' +
            '确属本月收入的，去「月末处理 → 损益联动」补挂，注意别对对账单已生成流水的单据重复补挂'), 'pnl');

    /* v146：对账单对上了没有 —— 关账前最该问的一句。
          只提示、不拦关账：对小公司来说「账自洽」比「和对方一致」更硬；
          但对不上就意味着可能有漏单/多记，得让人在关账前看见。 */
    if (m) {
      try {
        var st146 = { receivable: { n: 0, bad: [], gap: 0 }, payable: { n: 0, bad: [], gap: 0 } };
        ['receivable', 'payable'].forEach(function (k) {
          stmtLedger(k).forEach(function (x) {
            if (x.month !== m) return;
            var b = st146[k];
            b.n += x.parties;
            (x.list || []).forEach(function (p) {
              if (Math.abs(+p.diff || 0) > 0.005) {
                b.bad.push(p.party);
                b.gap = r2(b.gap + (+p.diff || 0));
              }
            });
          });
        });
        var tot146 = st146.receivable.n + st146.payable.n;
        var bad146 = st146.receivable.bad.length + st146.payable.bad.length;
        if (tot146) {
          add('stmtledger', '对账单', bad146 ? 'warn' : 'ok',
            bad146 ? bad146 + ' 家对不上' : '每家都对得上',
            bad146
              ? ('应收 ' + st146.receivable.n + ' 家 / 应付 ' + st146.payable.n + ' 家；对不上：'
                + st146.receivable.bad.concat(st146.payable.bad).slice(0, 3).join('、')
                + (bad146 > 3 ? ' 等' : '') + '（差 ' + money(r2(st146.receivable.gap + st146.payable.gap)) + '）'
                + ' —— 多半是漏单或多记，到台账点「差」看明细，能补单也能点开原单改')
              : '应收 ' + st146.receivable.n + ' 家 / 应付 ' + st146.payable.n + ' 家，都和账上余额一致',
            'stmtledger');
        }
        /* v162：连着几个月都对不上的那几家 —— 体检只看「这个月差几家」，
           每月都差的那家不会因为某个月刚好对上就消失，该单独拎出来 */
        var ch162 = null;
        try { ch162 = stmtChronic('receivable', 6); } catch (e2) { ch162 = null; }
        var chPay162 = null;
        try { chPay162 = stmtChronic('payable', 6); } catch (e3) { chPay162 = null; }
        var all162 = ((ch162 && ch162.rows) || []).concat((chPay162 && chPay162.rows) || []);
        if (all162.length) {
          var top162 = all162.slice().sort(function (a, b) { return (b.months - a.months) || (b.abs - a.abs); });
          add('chronic', '老是这几家', 'warn',
            top162.length + ' 家 / 至少 2 个月对不上',
            '连着几个月都对不上：' + top162.slice(0, 3).map(function (o) {
              return o.party + '（' + o.months + ' 个月，累计 ' + money(o.abs) + '）';
            }).join('、') + (top162.length > 3 ? ' 等' : '')
            + ' —— 多半是同一类错在重复（对账单没导全、发票没开、期初就填错了）。先修这一家，比每月对一次省事',
            'stmtledger');
        }
      } catch (e) { }
    }

    // v69：同一笔钱录两遍的护栏（收入/费用/应收/应付四类）。只提示，不拦关账
    var dups = m ? dupPairs(m) : [];
    add('dupin', '重复录入', dups.length ? 'warn' : 'ok',
      dups.length ? dups.length + ' 组' : '没有重复',
      dups.length ? ('可能是同一笔业务录了两遍：' + dups.slice(0, 2).map(function (x) {
        return moduleName(x.kind) + ' · ' + x.party + ' ' + money(x.amount);
      }).join('、') + '；对账单已经录过的，手工那张应该删掉') : '', 'dupcheck');

    /* v85：无票业务体检 —— 只提示，不拦关账。
       关账要问的是「账对不对」，不是「票齐不齐」；但无票多了汇算要调增，
       得在月底就让人看见，别等到第二年汇算才吓一跳。 */
    if (m) {
      var nb85 = noBillFact(m);
      var nbAll85 = r2((+nb85.revNoBill || 0) + (+nb85.costNoBill || 0));
      if (nbAll85 > 0.005) {
        var rt85 = +nb85.noRatio || 0;
        add('nobill', '无票业务', rt85 >= 50 ? 'warn' : 'ok',
          nb85.nNo + ' 笔 · ' + money(nbAll85) + '（' + rt85.toFixed(1) + '%）',
          rt85 >= 50 ? '一半以上没票：这部分成本汇算要调增，提前把钱留出来（不是让你去补票）'
            : '无票占比 ' + rt85.toFixed(1) + '%，属正常范围；报表里已按实际发生入账',
          'bsheet');
      }
    }
    var pend = m ? depreciationPending(m) : [];
    add('dep', '固定资产折旧', pend.length ? 'warn' : 'ok', pend.length ? pend.length + ' 项待提' : '已提完',
      pend.length ? '这些资产本月还没提折旧，提了利润才是真的' : '', 'asset');

    var cs = m ? claimSummary(m) : { count: 0, inLeft: 0, outLeft: 0 };
    var csParts = [];
    if (cs.count) {
      if (cs.inLeft > 0.005) csParts.push('该收 ' + moneyShort(cs.inLeft));
      if (cs.outLeft > 0.005) csParts.push('该付 ' + moneyShort(cs.outLeft));
    }
    add('claims', '收付挂单', cs.count ? 'warn' : 'ok',
      cs.count ? cs.count + ' 笔没挂到单上' + (csParts.length ? '（' + csParts.join(' / ') + '）' : '') : '都挂上了',
      cs.count ? '这些钱没对到自己的单，账上差额就解释不清。点「去处理」直接进自动核销（先预演再认）' : '', 'claims');

    /* v112：单清了、钱没动（收付两侧对称）—— 只提示，不拦关账。
       这一项和上面「收付挂单」正好是一对：那个说「钱到了单没对上」，
       这个说「单清了钱没动」。两头都看见，账和钱才对得上。 */
    if (m) {
      var pnf112 = paidNoFlow(m);
      var rnf112 = recvNoFlow(m);
      var nf112 = rnf112.count + pnf112.count;
      if (nf112 > 0) {
        var nfParts = [];
        if (rnf112.count) nfParts.push('已收未进账 ' + rnf112.count + ' 张 ' + moneyShort(rnf112.total));
        if (pnf112.count) nfParts.push('已付未走流水 ' + pnf112.count + ' 张 ' + moneyShort(pnf112.total));
        add('noflow', '单清了钱没动', 'warn', nfParts.join(' · '),
          '这些单在账上已经结清，但现金没动（对账单导入、期初导入、手填已收/已付都会这样）。' +
          '钱确实动了就补一笔流水再认领；没动就把已收/已付改回去 —— 不然「本月收回/付了多少」会虚高',
          'receivable');
      }
    }

    var ob = m ? _overdueOf('receivable', m) : { amt: 0, n: 0 };
    add('ar', '逾期应收', ob.amt > 0.005 ? 'warn' : 'ok',
      ob.amt > 0.005 ? money(ob.amt) + ' · ' + ob.n + ' 笔' : '没有逾期',
      ob.amt > 0.005 ? '逾期不代表错，但关账前该催一轮，或核销掉确实收不回的' : '', 'receivable');

    var pb2 = m ? _overdueOf('payable', m) : { amt: 0, n: 0 };
    add('ap', '逾期应付', pb2.amt > 0.005 ? 'warn' : 'ok',
      pb2.amt > 0.005 ? money(pb2.amt) + ' · ' + pb2.n + ' 笔' : '没有逾期',
      pb2.amt > 0.005 ? '该付没付会影响供应商关系，也可能是漏记了付款' : '', 'payable');

    // v66：预算/成本两项只在该模块启用时才判 —— 基本模式没有预算和成本模块，
    // 这两项原来会报 warn / 给出「打开超支清单」按钮，点了进不去。
    if (moduleEnabled('budget')) {
      var ba = m ? budgetAlert(m) : { list: [] };
      var over = (ba.list || []).filter(function (x) { return x.over; });
      add('budget', '预算执行', over.length ? 'warn' : 'ok',
        over.length ? over.length + ' 项超支' : '没超',
        over.length ? '超支项：' + over.slice(0, 3).map(function (x) { return x.title || x.dim; }).join('、') : '', 'budget');
    }

    if (moduleEnabled('cost')) {
      var cs2 = m ? costStdCompare(m) : { rate: null };
      var cRate = cs2.rate;
      add('cost', '成本对标准', (cRate == null || Math.abs(cRate) < 5) ? 'ok' : 'warn',
        cRate == null ? '没有标准' : (cRate > 0 ? '+' : '') + cRate + '%',
        cRate == null ? '没填标准单价/用量，也没有标准成本预算，只能看总额' :
          (cRate > 0 ? '实际比标准高：去「报表 → 成本差异」点一行看是买贵了还是用多了' : '实际比标准低：确认一下别是把成本漏记了'),
        'cost');
    }

    // v66：首月不该有「上月未结」—— MONTHS 从建账月开始，prevMonth() 在首月返回自己，
    // 于是新建账套的第一个月永远挂着一条「上月还没结账」，看着像有历史包袱。
    var prev = m ? mPrevRaw(m) : '';
    var bs0 = (db.meta && db.meta.bookStart) || (MONTHS[0] || '');
    if (prev && bs0 && prev >= bs0) {
      var prevOk = isClosed(prev);
      add('prev', '上月结账', prevOk ? 'ok' : 'warn', prevOk ? '已结' : mLabel(prev) + ' 未结',
        prevOk ? '' : '上月还没结账，先结上月再结本月（否则本月数字以后还可能变）', 'wizard');
    } else {
      // 这本账的第一个月：没有「上月」，直接算通过并说明，不再挂一条假的「上月未结」
      add('prev', '上月结账', 'ok', '首月', '这本账的第一个月，不用管上月', 'wizard');
    }

    /* v283：小规模按季申报，免征线看「整季 ≤ 30 万」——季中关账时后两个月还没开票，
       本月算出来的「免征 / 本期应缴」到季末可能整笔翻过来（1 月先显示 0、3 月补票后变 1,000）。
       只提示不拦：单据本身没错，错的是「按季申报的结论还没定」。 */
    try {
      var st283 = db.settings || {};
      var mo283 = m ? String(m).slice(0, 7) : '';
      var mm283 = mo283 ? parseInt(mo283.slice(5, 7), 10) : 0;
      if (st283.taxpayer === 'small' && mo283 && mm283 >= 1 && mm283 <= 12 &&
        (mm283 % 3) !== 0 && (typeof _vatFreq !== 'function' || _vatFreq(st283) === 'quarterly')) {
        var qEnd283 = mo283.slice(0, 4) + '-' + pad2(Math.floor((mm283 - 1) / 3) * 3 + 3);
        add('smallq', '小规模按季申报', 'warn', '季中关账',
          '免征线看整季（30 万），本季到 ' + qEnd283 + ' 才定 —— 现在关账只锁定本月单据；' +
          '季末补开票后本月的「免征 / 应缴」可能变，增值税按季在 ' + qEnd283 + ' 汇总申报', '');
      }
    } catch (e) { }

    var fail = items.filter(function (x) { return x.sev === 'fail'; }).length;
    var warn = items.filter(function (x) { return x.sev === 'warn'; }).length;
    var okN = items.filter(function (x) { return x.sev === 'ok'; }).length;
    return {
      month: m, label: m ? mLabel(m) : '', closed: closed,
      items: items, count: items.length, fail: fail, warn: warn, okN: okN,
      pass: fail === 0, canClose: fail === 0 && !closed,
      verdict: fail > 0 ? ('还有 ' + fail + ' 项不过，别急着关账') : (warn > 0 ? ('没有硬伤，' + warn + ' 项要你自己确认') : '全部通过，可以关账')
    };
  }

  /* ---------- v286：月度复盘（异常清单） ----------
     把散在各处的「这个月有没有问题」收成一页：月结走到哪、勾稽过不过、异常几条。
     只读汇总：数字全部来自 monthFigures / closeCheck / reconcile / todayLine / creditSummary /
     partyCreditList，不另立口径、不改数据。每条异常都带一个跳过去处理的入口。
     故意不重复：勾稽失败的逐条列出（去掉了月结体检里的「账务勾稽」汇总行），
     月结体检里和勾稽同名的提示只出现一次；「收付没挂单」若体检里已有就不再列。 */
  function monthReview(month) {
    var m = monthKey(month || latestMonth());
    var f = monthFigures(m);
    var wiz = wizardState(m);
    var cc = closeCheck(m);
    var rc = reconcile(m);
    var tl = todayLine(m);
    var cr = creditSummary(m);
    var actOf = {
      reconcile: 'reconcile', stmtledger: 'stmtledger', dupin: 'dupcheck', nobill: 'nobill',
      claims: 'claims', ar: 'aging', ap: 'paywait', budget: 'budgetAlert', cash: 'cashfc'
    };
    var alerts = [];
    function pushAlert(tone, src, title, text, act) {
      for (var i = 0; i < alerts.length; i++) {
        if (alerts[i].title === title) return;
      }
      alerts.push({ tone: tone, src: src, title: title, text: text || '', act: act || 'wizard' });
    }
    // ① 勾稽失败：每条都是硬伤，逐项列出
    (rc.issues || []).forEach(function (it) {
      var t = (it.expect != null && it.actual != null && Math.abs((+it.expect || 0) - (+it.actual || 0)) > 0.005)
        ? ('应 ' + money(it.expect) + ' / 实 ' + money(it.actual))
        : (it.hint || '');
      pushAlert('bad', '勾稽', it.no + '. ' + it.name, t, 'reconcile');
    });
    // ② 月结体检不过的（去掉「账务勾稽」汇总行；它上面已经逐条列了）
    var haveKey = {};
    (cc.items || []).forEach(function (it) {
      if (it.sev === 'ok') return;
      haveKey[it.key] = 1;
      if (it.key === 'reconcile') return;
      pushAlert(it.sev === 'fail' ? 'bad' : 'warn', '月结体检', it.name,
        (it.value ? it.value + (it.note ? ' · ' + it.note : '') : it.note),
        actOf[it.key] || (it.go && it.go !== 'pnl' ? it.go : 'wizard'));
    });
    // ③ 今天条上的：收付没挂单（体检已有就不重复）/ 承诺没兑现 / 客户信用额度超限
    if (tl.unclaimedCount && !haveKey.claims) {
      pushAlert('warn', '当天', '有 ' + tl.unclaimedCount + ' 笔收付没挂到单据', '合计 ' + money(tl.unclaimed), 'claims');
    }
    if (tl.promiseCount) {
      pushAlert('warn', '催收', '有 ' + tl.promiseCount + ' 笔承诺回款没兑现', '合计 ' + money(tl.promise), 'todayPromise');
    }
    if (cr.overCount) {
      pushAlert('bad', '信用额度', cr.overCount + ' 户客户应收超过信用额度', '超 ' + money(cr.overAmt), 'partyCredit');
    }
    alerts.sort(function (a, b) { return (a.tone === 'bad' ? 0 : 1) - (b.tone === 'bad' ? 0 : 1); });
    var bad = alerts.filter(function (x) { return x.tone === 'bad'; }).length;
    var warn = alerts.length - bad;
    return {
      month: m, label: m ? mLabel(m) : '', closed: m ? isClosed(m) : false,
      clean: alerts.length === 0, bad: bad, warn: warn, alerts: alerts,
      figures: {
        rev: r2(f.rev), cost: r2(f.cost), expense: r2(f.expense), payroll: r2(f.payroll),
        grossProfit: r2(f.grossProfit), opProfit: r2(f.opProfit), profitTotal: r2(f.profitTotal),
        incomeTax: r2(f.incomeTax), netProfit: r2(f.netProfit),
        cash: r2(balanceOf('fund', m))
      },
      wiz: { done: wiz.done, total: wiz.total, pct: wiz.pct, ready: wiz.ready, skipped: wiz.skipped },
      check: { count: cc.count, fail: cc.fail, warn: cc.warn, verdict: cc.verdict, pass: cc.pass },
      rec: { total: rc.total, failed: rc.failed, ok: rc.ok },
      credit: { count: cr.count, overCount: cr.overCount, overAmt: cr.overAmt }
    };
  }

  /* ---------- v286：业务线利润率 ----------
     口径（页面上也这么写）：
       · 营业收入按凭证里 6001 主营业务收入 / 6051 其他业务收入 的分线取 —— 和利润表同一个数，
         合计必然等于利润表的营业收入。分线取单据上的「业务维度」：
         收入单看 income.dim；应收单看它挂的收入单的 dim，没有就用自己的 receivable.dim；
         都没有 → 未分类。手工调整凭证里记的收入 → 手工调整。
       · 投资收益（6111）、营业外收入（6301）不是营业收入，不算业务线收入 —— 与利润表一致。
       · 营业成本、期间费用、工资、税金及附加：单据上没有「业务线」字段，
         按各线收入占比分摊（收入越多的线背得越多）。
       · 毛利 = 分线收入 − 分摊成本；营业利润 = 毛利 − 分摊费用/工资/税金及附加。
       · 只是一张看结构的表，不参与勾稽、不进利润表；要精确到项目成本，
         得在费用/工资单据上自己填「业务维度」——而且那时也仍是分摊口径，不是直接归集。 */
  function bizLineProfit(month) {
    var m = monthKey(month || latestMonth());
    var f = monthFigures(m);
    var lines = {}, order = [];
    function addLine(name, amt) {
      if (!lines[name]) { lines[name] = { name: name, rev: 0, n: 0 }; order.push(name); }
      lines[name].rev = r2(lines[name].rev + amt);
      lines[name].n++;
    }
    var led = (typeof vlLedgerCached === 'function') ? vlLedgerCached() : null;
    if (led && led.vouchers) {
      led.vouchers.forEach(function (v) {
        if (v.month !== m || v.kind === 'closing') return;
        v.lines.forEach(function (l) {
          var ac = (typeof vlBaseAcct === 'function' ? vlBaseAcct(l.acct) : l.acct) || l.acct;
          if (ac !== '6001' && ac !== '6051') return;
          var amt = r2((+l.cr || 0) - (+l.dr || 0));
          if (Math.abs(amt) < 0.005) return;
          var d = '未分类';
          if (v.kind === 'income') {
            var ir = null;
            (db.records.income || []).forEach(function (x) { if (!ir && String(x.id) === String(v.id)) ir = x; });
            d = (ir && String(ir.dim || '').trim()) || '未分类';
          } else if (v.kind === 'receivable') {
            var rc = null, li = null;
            (db.records.receivable || []).forEach(function (x) { if (!rc && String(x.id) === String(v.id)) rc = x; });
            (db.records.income || []).forEach(function (x) { if (!li && rc && String(x.linkedDoc) === String(rc.id)) li = x; });
            d = (li && String(li.dim || '').trim()) || (rc && String(rc.dim || '').trim()) || '未分类';
          } else {
            d = '手工调整';
          }
          addLine(d, amt);
        });
      });
    }
    var totalRev = 0;
    order.forEach(function (k) { totalRev += lines[k].rev; });
    totalRev = r2(totalRev);
    var gap = r2((f.rev || 0) - totalRev);
    if (Math.abs(gap) > 0.01) addLine('其他（口径差）', gap);
    totalRev = r2(totalRev + gap);
    var poolCost = r2(f.cost), poolExp = r2((f.expense || 0) + (f.payroll || 0) + (f.taxSurcharge || 0));
    var rows = order.map(function (k) {
      var o = lines[k];
      var share = totalRev > 0.005 ? o.rev / totalRev : 0;
      var cost = r2(poolCost * share), exp = r2(poolExp * share);
      var gross = r2(o.rev - cost), op = r2(gross - exp);
      return {
        name: o.name, rev: r2(o.rev), count: o.n, share: share,
        cost: cost, grossProfit: gross,
        grossRate: o.rev > 0.005 ? gross / o.rev : null,
        expense: exp, opProfit: op,
        opRate: o.rev > 0.005 ? op / o.rev : null
      };
    });
    rows.sort(function (a, b) { return b.rev - a.rev; });
    var top = rows[0] || null;
    return {
      month: m, label: m ? mLabel(m) : '', rows: rows,
      totalRev: totalRev, totalCost: poolCost, totalExpense: poolExp,
      grossProfit: r2(totalRev - poolCost), opProfit: r2(totalRev - poolCost - poolExp),
      grossRate: totalRev > 0.005 ? (totalRev - poolCost) / totalRev : null,
      opRate: totalRev > 0.005 ? (totalRev - poolCost - poolExp) / totalRev : null,
      top: top ? { name: top.name, rev: top.rev, share: top.share } : null,
      empty: !rows.length,
      note: '收入按利润表口径（凭证 6001/6051）分线；成本费用按收入占比分摊；只是看结构，要按项目算成本请在单据上填「业务维度」'
    };
  }

  /* ---------- v33：预测准确率 = 预测净额 vs 真实资金净额 ----------
     以前「预测准确率」只是把每条预测项的 confidence 字段加权平均，跟真实结果毫无关系。
     现在逐月把「预测净额」（forecast 模块当月预测项合计）与「真实资金净额」
     （cashFlow(m).net，即资金台账余额变动）对比：
       偏差率 dev = |预测 − 实际| / |实际|
       准确率 acc = max(0, 1 − dev)
     只有「当月有预测项」且「当月有资金余额」的月份才计入，避免拿空数据算出一个 100%。 */
  function forecastAccuracy(months) {
    var n = months == null ? 6 : Math.max(1, Math.min(24, months|0));
    var end = mIdx(latestMonth());
    var start = Math.max(0, end - n + 1);
    var list = [];
    for (var i = start; i <= end; i++) {
      var m = MONTHS[i];
      var fr = monthly('forecast', m);
      if (!fr.length) continue;
      var cf = cashFlow(m);
      if (!cf || cf.end == null || !isFinite(cf.net)) continue;
      var pred = r2(sum(fr, amountOf));
      var actual = r2(cf.net);
      var diff = r2(pred - actual);
      var dev = Math.abs(actual) > 0.005 ? Math.abs(diff) / Math.abs(actual) : (Math.abs(diff) > 0.005 ? 1 : 0);
      list.push({ month: m, pred: pred, actual: actual, diff: diff, dev: dev, acc: Math.max(0, 1 - dev) });
    }
    var avgAcc = list.length ? r2(sum(list, function (x) { return x.acc; }) / list.length) : 0;
    var avgDev = list.length ? r2(sum(list, function (x) { return x.dev; }) / list.length) : 0;
    var avgAbsDiff = list.length ? r2(sum(list, function (x) { return Math.abs(x.diff); }) / list.length) : 0;
    return { months: list, avgAcc: avgAcc, avgDev: avgDev, avgAbsDiff: avgAbsDiff,
      count: list.length, window: n, hasEnough: list.length >= 1 };
  }

  /* ---------- 数据勾稽校验（P1-5 / v13 重构） ----------
     把「跨模块应当对得上」的关系逐条实测，返回 {ok, items[], issues[], warns[]}
     条目 kind：
       fail     = 真核对，不成立就是数据有错，必须处理
       warn     = 提示项，不成立只是「口径差异」，看一眼即可
       identity = 定义性恒等（表内算术、平衡数），恒真，不算校验，只在界面单列展示
     18 项里原本有 8 项是 identity 冒充校验（4/5/7/8/14/16/17/18），现已分开计数。 */
  /* v22：勾稽结果按「月份 + 数据版本」缓存 —— 打开弹窗/侧栏计数都读它，
     数据没动就不重算（1.6 万条库 43ms → 0ms），改过数据自动失效。 */
  var reconCache = { key: '', val: null };
  function reconcileCached(month) {
    // v177（模拟体检查漏）：月份口径要有唯一入口，完整日期必须归一，否则缓存键
    // 会分裂成两份（'2026-10' 与 '2026-10-01' 各算一次，结果还不一样）。
    month = monthKey(month || latestMonth());
    var key = month + '|' + dataRev + '|' + ((db.settings && db.settings.modulesOff) || []).length;
    if (reconCache.key === key && reconCache.val) return reconCache.val;
    var val = reconcile(month);
    reconCache.key = key;
    reconCache.val = val;
    return val;
  }
  function reconCacheClear() { reconCache.key = ''; reconCache.val = null; dataRev++; }

    function reconcile(month) {
    // v177：这里以前直接把入参当 'YYYY-MM' 用 —— 传完整日期时内部做
    // `slice(0,7) === month` 的比对全部落空（anyRec / allocateCollected / 本月单据），
    // 于是同一张表、同一个月的勾稽结果会随入参形态不同而不同（过/不过、条数都可能变）。
    month = monthKey(month || latestMonth());
    var items = [], issues = [], warns = [];
    // 该月是否有任何业务发生；没有业务时余额一律「承前」，不做差额校验
    var anyRec = false;
    Object.keys(db.records || {}).forEach(function (k) {
      if (!anyRec && (db.records[k] || []).some(function (r) {
        return String(r.date || '').slice(0, 7) === month;
      })) anyRec = true;
    });
    // 承前余额：本月无业务取上月（或最近有值月）余额
    function prevBalOf(kind) {
      if (kind === 'prepaid') return prepaidBook(mIdx(month) > 0 ? MONTHS[mIdx(month) - 1] : '');
      var i = mIdx(month) - 1;
      if (i < 0) return (db.opening || {})[kind === 'fund' ? 'cash' : kind] || 0;
      var pm = MONTHS[i];
      /* v261：有落在启用月之前的回看单据时，rebuildMonths 会把月份表往回扩，
         这一格「上月」既没有期初也没有流水、余额恒 0 —— 这时上月余额应取期初，
         否则勾稽第 3 项「资金余额 ↔ 上月余额 + 本月净流量」报假差
         （fuzz 实测：应付+成本错月 → 应=5971.65 实=12332.41）。 */
      if (pm && pm < bookStartMonth()) return (db.opening || {})[kind === 'fund' ? 'cash' : kind] || 0;
      return balanceOf(kind, pm);
    }
    // kind: 'fail' 真核对（不通过要处理）｜'warn' 提示项（不通过只提示）｜'identity' 定义性恒等（恒真，仅展示）
    function add(no, name, expect, actual, tol, hint, fix, kind) {
      var finite = isFinite(expect) && isFinite(actual);
      var diff = finite ? r2(actual - expect) : NaN;
      var ok = finite && Math.abs(diff) <= (tol == null ? 0.01 : tol);
      var kd = kind || 'fail';
      var it = {
        no: no, name: name, expect: r2(expect), actual: r2(actual),
        diff: diff, ok: ok, hint: hint || '', fix: fix || '', kind: kd
      };
      items.push(it);
      if (!ok) {
        if (kd === 'fail') issues.push(it);
        else if (kd === 'warn') warns.push(it);
      }
      return it;
    }

    var recvBal = balanceOf('receivable', month);
    var payBal = balanceOf('payable', month);
    var fundBal = balanceOf('fund', month);

    // 1. 应收余额 = 截至本月所有未结清应收单之和（v7 累计口径，跨月欠款不再丢）
    var recvDetail = cumulativeOpen('receivable', month);
    var it1 = add('1', '应收余额 ↔ 截至本月未结清应收单合计', recvBal, recvDetail, 0.01,
      '跨月没收回的应收会一直留在余额里，直到被收款单冲销');
    if (!monthly('receivable', month).length) it1.note = '本月无新应收业务，余额为历史欠款结转 ' + num(recvBal);

    // 2. 应付余额 = 截至本月所有未结清应付单之和
    var payDetail = cumulativeOpen('payable', month);
    var it2 = add('2', '应付余额 ↔ 截至本月未结清应付单合计', payBal, payDetail, 0.01,
      '跨月没付出去的应付会一直留在余额里，直到被付款冲销');
    if (!monthly('payable', month).length) it2.note = '本月无新应付业务，余额为历史欠款结转 ' + num(payBal);

    // 3. 资金余额 = 上月资金余额 + 本月资金净流量
    var prevBal = prevBalOf('fund');
    // v46：手录流水没有 dim 时以前一律按流出算，导致本项必报差
    var netFlow = sum(monthly('fund', month), function (r) {
      return flowDirOf(r) === 'out' ? -Math.abs(+r.amount || 0) : Math.abs(+r.amount || 0);
    });
    var it3 = add('3', '资金台账余额 ↔ 上月余额 + 本月资金净流量', r2(prevBal + netFlow), fundBal,
      0.01, '资金管理模块的期末余额必须等于上月余额加本月流入减流出');
    if (!monthly('fund', month).length) it3.note = '本月无资金业务，余额承前 ' + num(fundBal);

    // 4. 利润表：收入 - 成本 - 费用 - 薪酬 - 税金及附加 = 营业利润
    var is = incomeStatement(month);
    add('4', '利润表：营业毛利 = 营业收入 - 营业成本', is.rev - is.cost, is.grossProfit, 0.01,
      '表内算术恒等，不会不成立（列出来是为了让读者确认口径）', '', 'identity');
    add('5', '利润表：营业利润 = 毛利 - 期间费用 - 职工薪酬 - 税金及附加 + 投资收益',
      is.grossProfit - is.expense - is.payroll - is.taxSurcharge + (is.investIncome || 0), is.opProfit, 0.01,
      '表内算术恒等。期间费用已含财务费用；投资收益单列在营业利润之上（准则第八十一条）', '', 'identity');

    // 6. 资产负债表平衡
    var bs = balanceSheet(month);
    add('6', '资产负债表：资产合计 = 负债合计 + 所有者权益合计',
      bs.totalLiab + bs.totalEquity, bs.totalAssets, 0.01,
      '表内算术恒等：所有者权益本身是「资产 - 负债」的平衡数，所以这条永远成立，' +
      '它证明不了数据对不对。真正该看的是第 19 项「权益可推导性」', '', 'identity');

    // 7. 现金流量表：三段净额合计 = 现金净增加额
    var cf = cashFlow(month);
    add('7', '现金流量表：经营 + 投资 + 筹资净额 = 现金净增加额',
      cf.opNet + cf.invNet + cf.finNet, cf.net, 0.01,
      '表内算术恒等：每条资金流水必然归入某一段，所以三段之和就是净增加额。' +
      '如果这里不成立，说明有流水没被分类，会同时出现在「未分类现金流」行', '', 'identity');

    // 8. 现金流量表净增加额 = 资金台账本月变动
    add('8', '现金流量表净增加额 ↔ 资金台账本月变动', cf.net, r2(fundBal - prevBal), 0.01,
      '两张表对同一笔钱的表述必须一致（同一数据源，属恒等）', '', 'identity');

    // 9. 发票台账自洽：单张票的税额不应超过票面的 13%（增值税最高档）
    // v67：原来的「开票总额 ≤ 发票金额合计」随开票回写引擎一起作废（不再有「已开票金额」字段）。
    // 换成税率量级校验 —— 票面或税额填错，这里最快暴露。
    var overTax = 0, overTaxRow = null;
    monthly('invoice', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var cap = Math.abs(+r.amount || 0) * 0.13 + 0.01;
      var tv = Math.abs(+r.taxAmt || 0);
      if (tv > cap && r2(tv - cap) > overTax) { overTax = r2(tv - cap); overTaxRow = r; }
    });
    var it9 = add('9', '发票台账：单张票税额 ≤ 票面 × 13%', 0, overTax, 0.01,
      '增值税最高档 13%，税额超过票面 13% 基本就是「票面金额」或「税额」其中一项填错了' +
      (overTaxRow ? '；本月最突出的一张：' + (overTaxRow.title || overTaxRow.id) : ''));
    if (it9.ok) it9.note = '本月 ' + monthly('invoice', month).length + ' 张票，税额与票面匹配';

    // 10. 可抵扣进项 ≤ 当月税额合计（口径提示：进项是增值税口径，不属于税金及附加）
    var deductible = sum(monthly('verify', month), function (r) { return r.deductible || 0; });
    // v207：上缴单是付款、不是计提数，量级校验的「当月税额合计」要把它剔掉
    var taxAll = 0;
    monthly('tax', month).forEach(function (r) {
      if (!live(r) || String(r.isRemit || '') === '上缴') return;
      taxAll += Math.abs(+r.amount || 0);
    });
    taxAll = r2(taxAll);
    var it10 = add('10', '进项核验：可抵扣进项税额 ≤ 当月税额合计', Math.min(deductible, taxAll),
      deductible, 0.01, '进项税属增值税口径，不与利润表的税金及附加同口径，此处只校验量级关系');

    // 11/12. 单条未收/未付不得超过该条金额（复制行、手工改数最常见的事故点）
    var overRecv = Math.max(0, Math.max.apply(null, [0].concat(
      monthly('receivable', month).map(function (r) { return r2((r.openAmt || 0) - (r.amount || 0)); }))));
    add('11', '应收明细：单条未收余额 ≤ 该条金额', 0, overRecv, 0.01,
      '复制一行或手工改金额后，未收余额可能大于合同金额');

    var overPay = Math.max(0, Math.max.apply(null, [0].concat(
      monthly('payable', month).map(function (r) { return r2((r.openAmt || 0) - (r.amount || 0)); }))));
    add('12', '应付明细：单条未付余额 ≤ 该条金额', 0, overPay, 0.01,
      '同上，应付侧也做同样的上界校验');

    // 13. 口径对照（信息项，不判失败）：收入的「回款到账」与催收的「已催回」是两套口径
    // Q-1 之后两套口径已合并：收款单是唯一数据源，收入单上的「回款金额」只是它的分配结果
    var storedInc = sum(monthly('income', month), function (r) { return r.collected || 0; });
    var map13 = allocateCollected(db, month);
    var recomputed = 0;
    Object.keys(map13).forEach(function (id) { recomputed += map13[id]; });
    recomputed = r2(recomputed);
    var colTotal13 = incomeCollected(month);
    var unalloc13 = r2(Math.max(0, colTotal13 - recomputed));
    add('13', '回款口径：收入「回款金额」↔ 收款单分摊结果', r2(storedInc), recomputed, 0.01,
      '收款单是唯一回款数据源，收入侧的「回款金额」由它分摊得出，两者必须相等；不等说明有人手改收入单或导入了旧口径数据' +
      (unalloc13 > 0.005 ? '。本月另有 ¥' + unalloc13.toLocaleString('zh-CN') + ' 收款找不到对应收入单（客户预收/无本月合同），属正常' : ''),
      '在收入页重新保存本月任意一条记录即可触发重算，或点「收款管理」核对收款单');

    // 14. 年末结转核对：结转记录里的净利润 = 该年利润表净利润合计
    var cy = String(month).slice(0, 4);
    if (yearClosed(cy)) {
      add('14', '年末结转：' + cy + ' 年结转净利润 ↔ 该年利润表净利润合计',
        yearNetProfit(cy), db.yearClose[cy].netProfit, 0.01,
        '结转之后如果又改了该年数据，这里的差额会暴露出来 —— 撤销结转、改完再结一次即可');
    } else {
      var yp14 = yearProfit(cy, month);
      var it14 = add('14', '年末结转：' + cy + ' 年尚未结转', yp14, yp14, 0.01,
        '不结转不影响报表（权益取平衡数，表仍然平），只是「本年利润」和「以前年度未分配利润」混在一起；在「月结与期初」里可一键结转',
        '', 'identity');
      it14.note = '本年利润 ' + num(yp14) + '，尚未结转到以前年度';
    }

    // 15. 收款单的冲销记录 ↔ 应收单的已冲销记录，全库合计必须一致
    var sumApplied = 0, sumSettledBy = 0, sumFundClaim = 0;
    (db.records.collect || []).forEach(function (c) {
      (c.applied || []).forEach(function (a) { sumApplied += (+a.amt || 0); });
    });
    // v45：资金流水认领也是一种冲销（应收单 settledBy 里多出 {fund} 条目），
    // 左边必须把这块也算上，否则认领之后这一项会报假差。
    (db.records.fund || []).forEach(function (f) {
      (f.claims || []).forEach(function (c) {
        if (c.kind === 'receivable') sumFundClaim += (+c.amount || 0);
      });
    });
    (db.records.receivable || []).forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        /* v183 Step1：adj 是「差额对齐」链接（旧的裸 openAmt 翻译来的 / 对账导入差额 /
           无单据的冲减），没有对应的收款单 applied 或流水 claims —— 不进这一项的左表；
           照计的话老账套的期初/对账差额会全部报成「收款单没回滚干净」。 */
        if (x.adj) return;
        sumSettledBy += (+x.amt || 0);
        /* v80：互抵也是「钱没动、单子冲掉了」的一种冲销，左边不认它就永远差一笔。
           互抵在应收、应付两边各推一条 settledBy，这里只认应收侧。 */
        /* v91：跨户对冲同理 —— 也是"钱没动、单子冲掉了"，左边不认就差一笔。
           一条 netting 在两边各推一条 settledBy，这里只认应收侧，和 contra 同处理。 */
        /* v91：跨户对冲同理 —— 也是"钱没动、单子冲掉了"，左边不认就差一笔。
           一条 netting 在两边各推一条 settledBy，这里只认应收侧，和 contra 同处理。 */
        if (x.contra || x.netting) sumApplied += (+x.amt || 0);
      });
    });
    add('15', '收款单冲销 + 流水认领 ↔ 应收单已冲销额（全库合计）', round2(sumApplied + sumFundClaim), round2(sumSettledBy), 0.01,
      '两边是同一件事的两面：收款单记「这笔钱冲了哪几张应收」，应收单记「被哪几笔收款冲过」。合计不等说明有一边没回滚干净（多为直接删了应收单）');

    // 16~18：《小企业会计准则》口径自检（2026-12 新增）
    add('16', '利润表：期间费用 = 销售费用 + 管理费用 + 研发费用 + 财务费用',
      r2(is.sell + is.admin + is.rd + (is.fin || 0)), is.expense, 0.01,
      '准则第八十一条要求费用按功能分类列报；财务费用（利息、手续费）单列，不再并进管理费用', '', 'identity');
    var tx16 = taxSplit(month);
    add('17', '利润表：税金及附加 = 附加税费 + 印花税等（不含增值税/企业所得税/个人所得税）',
      tx16.sur, is.taxSurcharge, 0.01,
      '增值税是价外税不进利润表；企业所得税在营业利润之下单独列为「所得税费用」；个人所得税属代扣代缴', '', 'identity');
    add('18', '利润表：所得税费用 = 税务模块「企业所得税计提」',
      tx16.cit, is.incomeTax, 0.01,
      '不再按营业利润×税率估算，改为取实际计提数', '', 'identity');

    /* ---- 以下 4 项是 v13 新增的真核对 ---- */

    // 19. 权益可推导性：报表权益应当 = 实收资本 + 资本公积 + 盈余公积 + 本年利润 + 以前年度未分配利润
    //     不成立 = 损益记录没和往来/资金联动（非复式记账的必然结果），是提示不是错误
    // v279：把差额的「来龙去脉」算出来 —— 报表权益 = 这些未联动损益的往来项净额，减去按业务推导的权益
    //       就是差额。列出最大的几项，用户一眼能看出「哦，是应收/应付/资金撑起来的」，而不是一个看不见的数。
    var drv19 = [];
    (bs.assets || []).forEach(function (a) { if (!a.total) drv19.push({ label: a.label, v: (+a.value || 0) }); });
    (bs.liabs || []).forEach(function (l) { if (!l.total) drv19.push({ label: l.label, v: -(+l.value || 0) }); });
    drv19 = drv19.filter(function (d) { return Math.abs(d.v) > 0.005; }).sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); });
    var drvStr19 = drv19.slice(0, 3).map(function (d) { return d.label + (d.v >= 0 ? '+' : '') + num(d.v); }).join('、');
    add('19', '权益可推导性：报表权益 ↔ 按业务推导的权益',
      bs.equityDerived, bs.totalEquity, 0.01,
      '本工具不是复式记账：收入/费用记录不会自动生成应收应付或资金流水，权益只能取「资产 - 负债」的平衡数。' +
      '差额 = ' + num(bs.equityAdjust) + '，即资产负债表里「平衡差额（未联动损益）」那一行。' +
      (drvStr19 ? ('差额与这些尚未联动损益的往来项同量级：' + drvStr19 + '。') : '') +
      '想让权益完全可推导，需要把每笔收入挂到应收单、每笔费用挂到应付单或资金流水',
      '看「资产负债表」权益区的平衡差额行；差额为 0 时该项自动通过。差额的来源见提示正文',
      'warn');

    // 20. 未识别税种：税种名称无法归入 增值税/企业所得税/个人所得税/附加税费 的，会被当成「税金及附加」或漏计
    add('20', '税务模块：所有税种均可归类（无未识别税种）',
      0, tx16.other, 0.005,
      '税务模块里有税种名称没被识别：' + (tx16.unknown.length ? tx16.unknown.join('、') : '无') +
      '。它们既不算增值税也不算所得税，只能落进税金及附加，会让利润表口径失真',
      '把税种改成标准名称（增值税 / 企业所得税 / 个人所得税 / 城建税 / 教育费附加 / 印花税 等），或在 core.js 的 taxKind() 里补关键词',
      'fail');

    // 21. 间接法核对：经营活动现金净额 ≈ 净利润 + 折旧 − 应收增加 + 应付增加 + 应交税费增加 + 预收增加 − 预付增加
    //     v234：桥表补了押金待摊 / 员工借支 / 应付职工薪酬三项，这里（取桥表同一组项）自动跟着算进去
    //     这是现金流量表「补充资料（间接法）」的标准勾稽，差额能直接看出损益与现金脱钩多少
    // v211：不再在这里重算一遍折旧 / 往来变动 —— 直接取「钱在哪 → 现金桥表」的同一组项（单一推导）。
    //       两边只留一份算法，以后改口径不会只改一边（v210 现金桥补了税/投资/筹资后，这里就已经是第二份公式了）。
    var cb21 = cashBridge(month);
    var indTerms = cb21.terms.filter(function (t) { return t.k !== 'inv' && t.k !== 'fin'; });
    var indirect = 0;
    indTerms.forEach(function (t) { indirect += t.amount; });
    /* v277：处置损益加回已由 cashBridge 的 gain 项统一提供（单一推导），这里不再重复减一次 */
    var bridgeText = indTerms.map(function (t) { return t.name + ' ' + num(t.amount); }).join('，');
    add('21', '间接法核对：经营现金净额 ↔ 净利润 + 折旧 − 应收增加 + 应付增加 + 应交税费增加 + 预收增加 − 预付增加 − 押金待摊增加 − 借支增加 + 应付职工薪酬增加',
      indirect, cf.opNet, 0.01,
      '现金流量表补充资料的标准勾稽（与报表「钱在哪 → 桥表」同一算法，v211 起直接取桥表各项）。差额 = ' + num(r2(cf.opNet - indirect)) +
      '，说明损益和现金两套账没有完全联动（' + bridgeText + '）',
      '差额长期存在时，检查是否有收入未开应收单、费用未走应付单、或资金流水手工录入未挂单据',
      'fail');

    // 22. 资金流水来源完整性：由「实际收付」自动生成的流水，必须还能找到对应的收入/支出单，且金额一致
    var orphan = [], mismatch = [];
    (db.records.fund || []).forEach(function (r) {
      if (!r.source) return;                       // 手工录入的流水没有来源，属正常
      /* v179：已作废的流水不进资金余额、不进现金流量表，它和来源单的金额关系也已随作废解除，
         再拿它跟单据比等于拿「已经不算的钱」对账（一作废就永远报差）。 */
      if (String(r.status || '') === '已作废') return;
      /* v252：收付款单 / 付款单带出来的流水（source: collect / payable）是「结算类」链接 ——
         有 sourceId 就查那张单还在不在；没有 sourceId（付款冲销按一批旧应付，对不上单张）
         就是正常的人工付款，直接跳过。金额由单据/结算决定，不再跟单据比。 */
      if (r.source === 'collect' || r.source === 'payable') {
        if (!r.sourceId) return;
        var hit2 = (db.records[r.source] || []).some(function (x) { return x.id === r.sourceId; });
        if (!hit2) orphan.push(r.id);
        return;
      }
      /* v253：资产处置自动带的收款流水（source='disposal'，sourceId 指向处置记录 ——
         处置记录存在 db.records.asset 里、source='disposal'，不是单独的 records.disposal 池）。
         金额 = 处置收入 − 处置费，金额被改了就说明单据和流水对不上 */
      if (r.source === 'disposal') {
        var dp = (db.records.asset || []).filter(function (x) { return x.id === r.sourceId && x.source === 'disposal'; })[0];
        if (!dp) { orphan.push(r.id); return; }
        var wantDisp = r2((+(dp.disposalIncome != null ? dp.disposalIncome : dp.amount) || 0) - (+dp.disposalFee || 0));
        if (Math.abs(r2(r.amount) - wantDisp) > 0.01) mismatch.push(r.id);
        return;
      }
      var pool = db.records[r.source] || [];
      var hit = null;
      for (var i = 0; i < pool.length; i++) { if (pool[i].id === r.sourceId) { hit = pool[i]; break; } }
      if (!hit) { orphan.push(r.id); return; }
      /* v88：税单「上缴」生成的流出，金额比对的是税单的应纳额（它没有 actualOut 字段）
         v177（模拟体检查漏）：原来写的是 `+hit.taxAmt != null && …` —— `+undefined` 是 NaN，
         NaN != null 为 true，于是「没填应纳额的税单」走不到 amount 兜底，want 变成 NaN、
         再被 r2 当成 0，跟自动流水的 5,000 永远对不上（第 22 项恒报「金额与单据不一致」）。
         条件里去掉一元加号，和 syncTaxFlow 的口径保持一致：应纳额有数用应纳额，没有退到金额。 */
      /* v187：实收/实付已由「挂单流水」派生（第 28 项口径）—— 单条流水与单据实收合计天然一致，
         这里只保留「来源单还在不在」（orphan），金额比对只对税单这类非派生字段做 */
      /* v252：收付款单 / 付款单带出来的流水（source: collect / payable）是链接式来源，
         金额由单据决定，这里只查「单据还在不在」（orphan），不做金额比对 */
      if (r.source === 'income' || r.source === 'expense') return;
      /* v230：工资单自动生成的发放流水，金额比对的是工资单的「已发放」额 */
      if (r.source === 'payroll') {
        var wantWage = r2(+(hit.paidAmt != null && hit.paidAmt !== '' ? hit.paidAmt : 0) || 0);
        if (Math.abs(r2(r.amount) - wantWage) > 0.01) mismatch.push(r.id);
        return;
      }
      var want = r2(r.source === 'tax'
        ? +(hit.taxAmt != null && hit.taxAmt !== '' ? hit.taxAmt : hit.amount) || 0
        : 0);
      if (Math.abs(r2(r.amount) - want) > 0.01) mismatch.push(r.id);
    });
    add('22', '资金流水来源完整性：自动生成的流水 ↔ 对应收入/支出单',
      0, r2(orphan.length + mismatch.length), 0.005,
      '有 ' + orphan.length + ' 条流水指向已删除的单据，' + mismatch.length + ' 条金额与单据不一致。' +
      '典型场景：直接删了收入单但没删自动流水，或手工改了流水金额',
      '到「资金管理」按来源筛选这几条流水，删掉或重新保存对应单据即可自动重算',
      'fail');

    // 23. 资产处置自洽（v16）：净值冲回要对得上，处置损益要算得对，处置后不能再计提
    var badDisposal = [], badDepAfter = [];
    (db.records.asset || []).forEach(function (r) {
      if (r.source !== 'disposal' || !live(r)) return;
      var a = (db.records.asset || []).filter(function (x) { return x.id === r.assetId; })[0];
      var dm = String(r.date || '').slice(0, 7);
      if (!a) { badDisposal.push(r.id); return; }
      var orig = round2(+a.original || 0);
      if (Math.abs(round2(-(+r.original || 0)) - orig) > 0.01) badDisposal.push(r.id);
      var acc = assetAccum(r.assetId, dm);
      if (Math.abs(round2(+r.disposalNet || 0) - round2(orig - acc)) > 0.01) badDisposal.push(r.id);
      if (Math.abs(round2(+r.disposalGain || 0) - round2((+r.disposalIncome || 0) - (+r.disposalFee || 0) - (+r.disposalNet || 0))) > 0.01) badDisposal.push(r.id);
      (db.records.asset || []).forEach(function (d) {
        if (d.source === 'depreciation' && d.assetId === r.assetId && String(d.depMonth || '') > dm) badDepAfter.push(d.id);
      });
    });
    add('23', '资产处置：净值冲回与处置损益自洽，处置后不再计提',
      0, r2(badDisposal.length + badDepAfter.length), 0.005,
      '有 ' + badDisposal.length + ' 条处置记录的原值/净值/损益对不上，' + badDepAfter.length + ' 条计提发生在处置之后。' +
      '常见原因：先提了折旧再改处置日期，或手工改过处置记录的金额',
      '先「撤销处置」再重新处置；或删掉处置日期之后的计提记录', 'fail');

    // 24. 对账单台账 ↔ 账面余额（现金制下这是「谁欠我多少」的唯一校验点）
    // v279：期初差异被「接受」之后，对账单与账面就该完全一致 —— 这时还差就是真错，升 fail（同第 21 项口径）。
    //       没接受期初差异时的差额是预期的（就是那个期初差本身），仍报提示不拦截。
    var stmDiffs = [];
    var acceptedKind = {};
    ['receivable', 'payable'].forEach(function (k) {
      try {
        var sc = stmtCheck(month, k);
        if (sc.openAccepted) acceptedKind[k] = true;
        sc.diffs.forEach(function (d) { d.kind = k; stmDiffs.push(d); });
      } catch (e) { }
    });
    var realDiffs = stmDiffs.filter(function (d) { return acceptedKind[d.kind]; });
    add('24', '对账单台账 ↔ 账面往来余额（导入的期初/新增/已收付是否落地）',
      0, stmDiffs.length, 0.005,
      stmDiffs.length ? ('有 ' + stmDiffs.length + ' 家对不上：' + stmDiffs.slice(0, 3).map(function (d) {
        return d.party + ' 差 ' + d.diff;
      }).join('；')) : '对账单与账面一致',
      realDiffs.length
        ? ('期初差异已接受，对账单与账面仍不一致：' + realDiffs.slice(0, 3).map(function (d) {
          return d.party + ' 差 ' + d.diff;
        }).join('；') + '。到应收/应付里核对是否有人手工改过余额，或重导该月对账单')
        : '期初差异尚未接受，差额属预期（就是那个期初差本身）；勾「接受期初差异」重导一次即可消掉',
      realDiffs.length ? 'fail' : 'warn');

    // 25. 差额台账自洽（v79）：每张单记的差额合计不能超过单据金额，否则等于把大额差异洗掉了
    var badDiff = [];
    ['receivable', 'payable'].forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var sumD = 0;
        (r.diffLog || []).forEach(function (x) { sumD += (+x.amount || 0); });
        if (sumD > 0.005 && sumD > (+r.amount || 0) + 0.005) badDiff.push(r.id);
      });
    });
    add('25', '差额台账：每张单的抹零/折扣合计不超过单据金额',
      0, badDiff.length, 0.005,
      badDiff.length ? ('有 ' + badDiff.length + ' 张单的差额合计超过了单据金额（' + badDiff.slice(0, 3).join('、') + '）') :
        '差额台账正常',
      '到「应收/应付」打开该单的差额记录逐条撤销，再重新按正确金额冲销',
      'fail');

    // 26. 税费台账（v88）：税点另收/另付不能超过这笔收付的金额，否则等于把货款当税记了
    var badTax = [];
    [['collect', 'recovered'], ['payable', 'paid']].forEach(function (pair) {
      (db.records[pair[0]] || []).forEach(function (r) {
        if (!live(r)) return;
        var t = round2(Math.abs(+r.taxExtra || 0));
        if (t <= 0.005) return;
        var base = round2(Math.abs(+(r[pair[1]] != null && r[pair[1]] !== '' ? r[pair[1]] : r.amount) || 0));
        if (base <= 0.005 || t > base + 0.005) badTax.push(r.id);
      });
    });
    var tl26 = taxLedger(month);
    add('26', '税费台账：每笔「税点另收/另付」不超过该笔收付金额',
      0, r2(badTax.length), 0.005,
      badTax.length
        ? ('有 ' + badTax.length + ' 笔的税点超过了这笔钱本身（' + badTax.slice(0, 3).join('、') + '）')
        : ('另外收 ' + num(tl26.received) + '，另外付 ' + num(tl26.paid) + '，已上缴 ' + num(tl26.remitted) +
           '，手上压着 ' + num(tl26.holding) + (tl26.holding < -0.005 ? '（负数是自己先垫了）' : '')),
      '到「收款/应付」打开那几条记录，把「税点另收（付）」改成不超过这笔钱本身的数；' +
      '如果税点是单独付的，别填在这张单上，另开一张税单',
      'fail');

    // 27. 核销三层（v100）：主表 db.settles 必须和两边的「镜子」对得上。
    //     镜子 = 流水上的 claims + 单据上的 settledBy/openAmt + 对冲台账。
    //     任何一边手改了、或者老账套还没补主表，这里立刻报出来（不是猜错，是账真不齐）。
    var badFlow = [], badDoc = [];
    if (typeof settleByFlow === 'function') {
      /* 勾稽前先补齐（只补缺、不改值）：老路径写到镜子上的冲销，主表里没有就补一条，
         补不出来的才算真差异。跑一百次结果一样，不动任何余额。 */
      if (typeof settleHeal === 'function') settleHeal(db);
      (db.records.fund || []).forEach(function (f) {
        if (!live(f)) return;
        /* v190：income 认领也进了 claims（实收派生的镜子），但核销主表 db.settles 只记
           应收/应付核销 —— 27 项只比这两类，否则每笔收入认领都会报一条假差。 */
        var mc = flowClaims(f).sum - (Array.isArray(f.claims) ? f.claims : []).reduce(function (a, c) {
          return a + ((c && c.kind === 'income') ? (+c.amount || 0) : 0);
        }, 0);
        var ms = (settleByFlow(f.id) || []).reduce(function (a, x) { return a + (+x.amount || 0); }, 0);
        if (Math.abs(round2(mc) - round2(ms)) > 0.01) badFlow.push(String(f.id));
      });
      [['receivable', 'recv'], ['payable', 'pay']].forEach(function (pr) {
        (db.records[pr[0]] || []).forEach(function (r) {
          if (!live(r)) return;
          /* 单据这侧只查一件事：核销记录不能比「这张单已经清掉的钱」还多。
             多出来就是重复核销（同一笔钱冲了两遍），这是真错。
             反向不查 —— 对账单导入（importArAp）会直接改 openAmt 不写冲销记录，
             那是「以对账单为准」的合法通道，不是漏记。 */
          var amt = round2(Math.abs(+r.amount || 0));
          var open = r.openAmt == null ? amt : round2(Math.abs(+r.openAmt || 0));
          var cleared = round2(Math.max(0, amt - open));
          var ms = (settleByDoc(pr[1], r.id) || []).reduce(function (a, x) { return a + (+x.amount || 0); }, 0);
          if (round2(ms) > cleared + 0.01) badDoc.push(String(r.id));
        });
      });
    }
    add('27', '核销主表：流水认领额与核销记录一致，单据没被重复核销',
      0, badFlow.length + badDoc.length, 0.005,
      (badFlow.length + badDoc.length)
        ? ('有 ' + badFlow.length + ' 笔流水的认领额对不上、' + badDoc.length + ' 张单核销得比清掉的还多' +
           '（' + badFlow.concat(badDoc).slice(0, 3).join('、') + '）')
        : ('核销记录 ' + settlesOf(db).length + ' 条，三方一致'),
      '打开「数据 → 体检」，点「按单据和流水重建核销记录」；重建后仍对不上，说明单据的未结额被手改过，' +
      '到该单上打开认领明细逐条核对',
      'fail');

    /* v105：应付侧对称项 —— 每一张应付单，流水认领额 ↔ 单上记的「被哪几笔流水冲过」
       第一版想直接比「已付合计 ↔ 付款流水」，但 paid 还有很多来路（对账单导入的已付、期初、
       改单时直接填），会一路报假差。真正的对称检查是这一条：**同一张单的两边必须相等**，
       和应收侧第 15 项一个道理，只是做到逐单，比全库合计更能指出是哪张单没回滚干净。 */
    var payClaimOf = {}, paySbOf = {}, payBad = [];
    (db.records.fund || []).forEach(function (f) {
      if (!live(f) || String(f.status || '') === '已作废') return;
      (f.claims || []).forEach(function (c) {
        if (c.kind !== 'payable') return;
        payClaimOf[c.id] = round2((payClaimOf[c.id] || 0) + (+c.amount || 0));
      });
    });
    (db.records.payable || []).forEach(function (r) {
      /* v179 四轮：已作废的应付单也要算进来 —— 左侧资金流水上的 claims 不作废（流水还活着，
         只是单子作废了），右侧把作废单跳过就成了「一边算、一边不算」的假差
         （模拟体检 seed 8696：作废一张挂着 4.5 万认领的应付单，第 29 项立刻报差）。 */
      (r.settledBy || []).forEach(function (x) {
        if (!x.fund) return;
        paySbOf[r.id] = round2((paySbOf[r.id] || 0) + (+x.amt || 0));
      });
    });
    Object.keys(payClaimOf).concat(Object.keys(paySbOf)).forEach(function (id) {
      var a = round2(payClaimOf[id] || 0), b = round2(paySbOf[id] || 0);
      if (Math.abs(a - b) <= 0.01) return;
      var pr = recOf('payable', id);
      payBad.push((pr ? (partyOf(pr) || id) : id) + ' 流水 ' + num(a) + '／单据 ' + num(b));
    });
    var paySumClaim = 0, paySumSb = 0;
    Object.keys(payClaimOf).forEach(function (k) { paySumClaim += payClaimOf[k]; });
    Object.keys(paySbOf).forEach(function (k) { paySumSb += paySbOf[k]; });
    add('29', '应付单：流水认领额 ↔ 单据上记的已冲销（逐单）', round2(paySumClaim), round2(paySumSb), 0.01,
      payBad.length
        ? ('有 ' + payBad.length + ' 张应付单两边对不上（' + payBad.slice(0, 3).join('；') + '）')
        : ('逐单核过 ' + Object.keys(paySbOf).length + ' 张单，付款认领与冲销记录一致'),
      '多半是撤销付款只退了一边：到该单打开认领明细核对，或去「数据 → 体检」按单据和流水重建核销记录',
      'fail');

    /* v104：收入单的实收 ↔ 真正挂在它名下的流水
       以前这个等式没人守：从 Excel 粘改实收、或认领/撤销中途出错，账不会自己报。
       按 sourceId 精确配对（不只看 source 标记），两种来路都能罩住：
       「填实收自动生成的流水」和「先有流水再认成实收」。 */
    var incBad = [], incChecked = 0, incWant = 0, incGot = 0;
    /* v190：收入单的实收来源有两种镜子 —— 认领链接（claims kind=income，按认领额）和
       实收登记自动生成的流水（source=income，按整笔）。actualSumMap 就是派生实收用的同一张表，
       28 项直接拿它当「流水侧」，才和实收的算法同源（部分认领不再按整笔多计）。 */
    var fundByInc = (typeof actualSumMap === 'function') ? actualSumMap(db).income : {};
    (db.records.income || []).forEach(function (r) {
      if (!live(r) || String(r.status || '') === '已作废') return;
      var want = round2(+r.actualIn || 0), got = round2(fundByInc[r.id] || 0);
      if (want <= 0.005 && got <= 0.005) return;
      incChecked++;
      incWant = round2(incWant + want);
      incGot = round2(incGot + got);
      if (Math.abs(want - got) > 0.011) {
        incBad.push((partyOf(r) || r.id) + ' 写 ' + num(want) + '／流水 ' + num(got));
      }
    });
    add('28', '收入单的实收 ↔ 挂在收入单上的流水（全库合计）', incWant, incGot, 0.01,
      incBad.length
        ? ('有 ' + incBad.length + ' 张收入单的实收和流水对不上（' + incBad.slice(0, 3).join('；') + '）')
        : ('核过 ' + incChecked + ' 张有实收的收入单，实收与流水一致'),
      'v187 起实收/实付由「挂在单上的流水」直接派生（自动流水 + 认领流水 + 手改实收落的流水），' +
      '所以这条恒等；要改实收就去「资金流水」加/改/删挂单流水，或打开收入单改「实际到账金额」（自动补流水）。',
      'fail');

    /* v252：凭证账 ↔ 模块账 总对账 —— 「报表能不能信」的底闸。
       v250 起报表改由凭证出数，模块余额仍由单据算，两边对不上以前看不出来：
       凭证核对拿凭证报表跟凭证报表比（自证），第 1/2 项是「模块余额对模块余单」。
       这里把凭证科目余额对回模块余额：应收/应付/现金/应交税费。
       v252：只报差不判红 —— 单式台账允许单据不闭环（收款单没配流水、费用没挂应付……），
       这类差在凭证口径下必然存在；要逐行看差在哪，请看「凭证核对」面板（那才是硬比较）。 */
    var diffs30 = [], aside30 = { ar: 0, ap: 0 };
    function cmp30(label, glVal, modVal) {
      var a = round2(+glVal || 0), b = round2(+modVal || 0);
      if (Math.abs(a - b) > 0.011) diffs30.push(label + ' 凭证 ' + num(a) + ' ／ 模块 ' + num(b));
    }
    /* v252：凭证里「模块没有对应单据」的部分单列（不进比对）——
       收入单没挂应收单却已入账、收款单没有对应资金流水（借 2241 / 贷 1122）、
       未认领的收款流水、手工调整等。它们只影响凭证、不影响模块余额。
       扣掉这些「非单据部分」后，剩下的（模块单据记出来的部分）才该逐分等于模块余额；
       这样真重记 / 漏记（同一张单记两次、某张单没记）仍会报。 */
    var vc30 = null;
    try { vc30 = voucherCheck(month); } catch (e) { vc30 = null; }
    if (vc30 && vc30.gl) {
      var as30 = vlAside(month) || { ar: 0, ap: 0 };
      aside30.ar = as30.ar; aside30.ap = as30.ap;
      cmp30('应收账款', vc30.gl.ar - aside30.ar, recvBal);
      cmp30('应付账款', vc30.gl.ap - aside30.ap, payBal);
      cmp30('货币资金', vc30.gl.cash, fundBal);
      cmp30('应交税费', (vc30.gl.taxSigned != null ? vc30.gl.taxSigned : vc30.gl.tax), taxSignedOf(month));
    }
    /* v252：这一项只「报差」不判红。原因：单式台账允许单据不闭环（收款单没配流水、
       费用没挂应付、只登记应收没开票……），这些在凭证口径下必然有「单式差」，
       按它判红会把一大堆能用的旧账套全标成账不平（实测 18 个历史用例会误红）。
       真判红的是「凭证核对」（凭证报表 ↔ 单式报表），差异在凭证核对面板里逐行列。 */
    add('30', '凭证科目余额 ↔ 各模块余额（提示项：只报差，不判红）', 0, 0, 0.5,
      vc30 && vc30.gl
        ? (diffs30.length ? '有 ' + diffs30.length + ' 项口径差（单式台账没闭环造成）：' + diffs30.slice(0, 4).join('；')
          : ('凭证与模块两边一致' + ((aside30.ar || aside30.ap) ? '（另有单式口径的凭证分录已单列：应收 ' + num(aside30.ar) + '、应付 ' + num(aside30.ap) + '）' : '')))
        : '凭证层没取到数，无法对账（voucherCheck 返回空）',
      '要看「谁记重了 / 谁漏记了」请打开「凭证核对」：它拿凭证报表和单式报表逐行比，差在那一行就是那一行',
      'warn');

    return {
      month: month, ok: issues.length === 0, items: items, issues: issues, warns: warns,
      identity: items.filter(function (it) { return it.kind === 'identity'; }),
      cross: items.filter(function (it) { return it.kind === 'fail'; }),
      /* v271：提示项要按「全部」数，不能只数没通过的 —— 否则弹窗上写
         「共 30 项：跨模块核对 17 + 提示 0 + 定义性恒等 9」，17+0+9=26 对不上 30。 */
      warnAll: items.filter(function (it) { return it.kind === 'warn'; }),
      noData: !anyRec,
      checkedAt: new Date().toISOString(),
      total: items.length,
      failed: issues.length,
      failedCross: items.filter(function (it) { return it.kind === 'fail' && !it.ok; }).length,
      warnCount: warns.length,
      /* v280：申报期提醒（不进 30 项清单，只提醒不校验）。一般纳税人按月、小规模按季，
         申报截止都是次月 15 日；漏报有滞纳金。 */
      filing: (typeof vatFilingPeriod === 'function') ? vatFilingPeriod(month) : null
    };
  }

  /* ---------- v196：报表可信度（给老板/股东看之前，先看这一段） ----------
     老板只问三句：赚了多少、有多少家底、这个数靠不靠得住。前两句三张表能答，
     第三句以前散在「数据勾稽校验」的 29 项里 —— 股东版月报看不到，于是报表
     长得像真的，权益却是「资产 − 负债」倒挤出来的。
     这里把三件事收成一处：
       · 三表勾稽：fail 项 0 条才算账没错（第 19 项是 warn，说明权益还没对上；v278 起第 21 项间接法已是 fail）
       · 未联动损益：收入/费用没挂资金或往来的笔数与金额（平衡差额就出在这）
       · 利润→现金桥：residual
     返回 level：ok 能直接给股东 / warn 能看但要交代差额 / bad 先修账再给。 */
  /* v201：「往来有单、损益没记」——手工建的应收/应付单只有资产/负债那一头，
     收入/费用没确认，权益就被「资产 − 负债」倒挤（平衡差额多出这张单的金额）。
     以前 reportTruth / unlinkedGuide 只扫收入/费用两个方向，这类差额向导显示 0 笔，
     可信度却把它归成「多半是收回前期应收/应付」—— 说错了。
     不列四种：期初挂账（init）、按往来补齐建出来的（source=pnlLink，本来就有损益单）、
     已经挂了收入/费用单的（linkedDoc 指回这张单）、付款单（paid 有值且 openAmt=0，钱已付、不是欠款）。
     收付实现制下往来本来就不配损益，整段跳过。 */
  function docUnlinked(month) {
    var out = [];
    if (typeof basis === 'function' && basis() === 'cash') return out;
    month = monthKey(month || latestMonth());
    /* v270：应付的「损益另一头」不只 expense——成本归集单（cost）才是采购应付的正主。
       以前只把 linkedDoc 指回应付的 expense 当成「已配损益」，于是一笔正常的
       「成本归集 → 应付」在可信度里永远被列成「往来单未配损益」（演示账套自己就常年
       报 4 笔），白白把一份干净报表染黄。这里按凭证层同一套规则把 cost 也算进来：
       同月优先、其次更早、再次更晚；金额 = 应付含税额 − 税额；同往来单位；一张 cost 只配一次。 */
    var costAll = (db.records.cost || []).filter(live);
    var costUsed = {};
    ['receivable', 'payable'].forEach(function (k) {
      var pnlK = k === 'receivable' ? 'income' : 'expense';
      var hasPnl = {};
      (db.records[pnlK] || []).forEach(function (x) { if (x.linkedDoc) hasPnl[x.linkedDoc] = 1; });
      monthly(k, month).forEach(function (r) {
        if (!live(r) || r.init || r.source === 'pnlLink' || hasPnl[r.id]) return;
        if ((+r.paid || 0) > 0.005 && (+r.openAmt || 0) <= 0.005) return;
        var amt = r2(+r.amount || 0);
        if (amt <= 0.005) return;
        if (k === 'payable') {
          var tax = r2(+r.taxAmt || 0), netNeed = r2(amt - tax), pick = null, best = 9;
          costAll.forEach(function (c) {
            if (costUsed[c.id]) return;
            if (Math.abs(r2(+c.amount || 0) - netNeed) > 0.01) return;
            if (r.party && c.party && String(r.party) !== String(c.party)) return;
            var cm = String(c.date || '').slice(0, 7), mm = String(month).slice(0, 7);
            var score = cm === mm ? 0 : (cm < mm ? 1 : 2);
            if (score < best) { best = score; pick = c; }
          });
          if (pick) { costUsed[pick.id] = 1; return; }
        }
        out.push({
          mod: k, id: r.id, title: r.title || '', party: r.party || r.supplier || '',
          date: r.date || '', amount: amt
        });
      });
    });
    return out;
  }
  function reportTruth(month) {
    month = monthKey(month || latestMonth());
    var rc = reconcileCached(month);
    var bs = balanceSheet(month);
    var cb = cashBridge(month);
    /* 未联动的口径：一张收入/费用单只要「填了实收实付」（钱已落成流水）或「打了 linkedPnl」
       就算有落点；没填的按「金额 − 已收付」计缺口 —— 部分到账也能算准。
       v201：对账单导入的收入/费用单带 linkedDoc（指回它配的那张应收/应付单）——
       它已经有往来落点，不能再算「未联动」，否则一张完全正确的对账单也会让可信度报黄：
       实测「只走对账单导入、差额 0」的账套，v200 及以前这里会列出 2 笔、合计 15.6 万，
       可信度写「账没有硬错，但权益是倒挤的：累计差额 ¥0」—— 自相矛盾。 */
    var un = [];
    ['income', 'expense'].forEach(function (k) {
      monthly(k, month).forEach(function (r) {
        if (!live(r) || r.linkedPnl || r.linkedDoc) return;
        var act = +r[k === 'income' ? 'actualIn' : 'actualOut'] || 0;
        var gapAmt = r2((+r.amount || 0) - act);
        if (gapAmt > 0.005) {
          un.push({ mod: k, id: r.id, title: r.title || '', amount: gapAmt });
        }
      });
    });
    var unAmt = r2(sum(un, function (x) { return +x.amount || 0; }));
    /* v201：反方向 —— 「往来有单、损益没记」。手工建的应收/应付单只有资产/负债那一头，
       收入/费用没确认，权益照样被「资产 − 负债」倒挤，而且是最容易看漏的一种：
       向导只扫收入/费用两个方向，差额却明明白白在股东版上。 */
    var docUn = docUnlinked(month);
    var docUnAmt = r2(sum(docUn, function (x) { return +x.amount || 0; }));
    var fails = rc.issues || [];
    var eqAdj = r2(bs.equityAdjust || 0);
    /* 差额是建账以来的累计数（本年利润/留存都是累计），老板要问的是「这月又多欠了多少」——
       所以跟「本月未联动」比的是「本月新增差额」，不是累计差额。 */
    var _pm = mPrevRaw(month);
    var gapPrev = (_pm && mIdx(_pm) >= 0) ? pnlGap(_pm) : 0;
    var gapNew = r2(eqAdj - gapPrev);
    var eqOk = Math.abs(eqAdj) <= 0.01;
    var cfOk = !!cb.balanced;
    var level = fails.length ? 'bad' : ((eqOk && cfOk) ? 'ok' : 'warn');
    var money = function (v) { return '¥' + num(v, 0); };
    /* v197：差额是「资产 − 负债」比业务推导少/多出来的钱，带符号的 ¥-30,000 老板看不懂，
       统一写成「少 ¥30,000 / 多 ¥30,000」—— 负号藏在字里，方向一眼看得出来。 */
    var gapTxt = function (v) { return (v < 0 ? '少 ' : '多 ') + money(Math.abs(v)); };
    var rows = [
      { k: 'reconcile', label: '三表勾稽（' + rc.total + ' 项）',
        value: fails.length ? (fails.length + ' 项不通过') : '全部通过',
        tone: fails.length ? 'bad' : 'ok',
        note: fails.length
          ? fails.slice(0, 2).map(function (x) { return '第 ' + x.no + ' 项 ' + x.name; }).join('；')
          : '收入费用、往来、资金、税费各口径互相对得上' },
      { k: 'equity', label: '所有者权益能否推导',
        value: eqOk ? '能' : ('差额 ' + gapTxt(eqAdj)),
        tone: eqOk ? 'ok' : 'warn',
        note: eqOk
          ? '实收资本 + 本年利润 + 以前年度留存 = 所有者权益'
          : ('报表权益 ' + money(bs.totalEquity) + '，按业务推导 ' + money(bs.equityDerived) +
             '，' + gapTxt(eqAdj) + '（有损益没挂到钱或往来上）') },
      { k: 'cash', label: '净利润 → 现金变动',
        value: cfOk ? '能对上' : ('差 ' + money(cb.residual)),
        tone: cfOk ? 'ok' : 'warn',
        note: cfOk
          ? '净利润经折旧、应收应付、预收预付、应交税费、投资筹资调整后 = 现金净变动 ' + money(cb.cashNet)
          : ('净利润 ' + money(incomeStatement(month).netProfit) + '，桥表合计 ' + money(cb.total) +
             '，现金实际净变动 ' + money(cb.cashNet) + '，差 ' + money(cb.residual)) },
      { k: 'unlinked', label: '损益未挂资金/往来',
        value: un.length ? (un.length + ' 笔 · ' + money(unAmt)) : '0 笔',
        tone: un.length ? 'warn' : 'ok',
        note: un.length
          ? ('本月还有 ' + un.length + ' 笔收入/费用既没填实收实付、也没挂应收应付，合计 ' + money(unAmt) +
             '；本月新增的平衡差额 ' + gapTxt(gapNew) + '（累计 ' + gapTxt(eqAdj) + '）就出在这批单上')
          : (Math.abs(gapNew) <= 1
            ? '每笔收入/费用都能在资金或往来上找到落点'
            : (docUn.length
              ? ('本月没有未联动的收入/费用，但平衡差额又变了：' + gapTxt(gapNew) +
                 ' —— 是 ' + docUn.length + ' 张应收/应付单没配收入/费用（合计 ' + money(docUnAmt) + '）造成的')
              : ('本月没有未联动的收入/费用，但平衡差额又变了：' + gapTxt(gapNew) +
                 '：多半是收回前期应收/应付（钱到了、老单清了），核一笔就知道'))) },
      { k: 'docpnl', label: '往来单未配损益',
        value: docUn.length ? (docUn.length + ' 笔 · ' + money(docUnAmt)) : '0 笔',
        tone: docUn.length ? 'warn' : 'ok',
        note: docUn.length
          ? ('本月有 ' + docUn.length + ' 张应收/应付单只有资产/负债、没确认收入/费用，合计 ' + money(docUnAmt) +
             '：赊销/赊购请在「差额向导」里一键补一张同额收入/费用单（只补损益、不造钱），期初挂账/调整可忽略')
          : '每张应收/应付单都有配套的收入/费用（期初挂账、按往来补齐建的单不算）' }
    ];
    var headline = level === 'bad'
      ? ('有 ' + fails.length + ' 项勾稽不通过，先把账修好再给股东看。')
      : (level === 'warn'
        /* v201：权益对得上、只是桥表差钱时，以前也写「权益是倒挤的：累计差额 ¥0」—— 自相矛盾 */
        ? (!eqOk
          ? ('账没有硬错，但权益是倒挤的：累计差额 ' + money(eqAdj) +
             (Math.abs(gapNew) > 1 ? '（本月新增 ' + gapTxt(gapNew) + '）' : '（本月没再增加）') + '。')
          : ('账没有硬错，权益也对得上；但「净利润 → 现金」差 ' + money(cb.residual) +
             '，先核一下桥表再给股东看。'))
        : '三张表能互相推导，这份报表可以直接给股东看。');
    return {
      month: month, label: mLabel(month), level: level, ok: level === 'ok', headline: headline,
      equity: { total: r2(bs.totalEquity), derived: r2(bs.equityDerived), adjust: eqAdj, gapNew: gapNew, ok: eqOk },
      cash: { residual: r2(cb.residual), balanced: cfOk, net: r2(cb.cashNet), total: r2(cb.total) },
      unlinked: {
        count: un.length, amount: unAmt,
        rows: un.slice(0, 6).map(function (x) {
          return { mod: x.mod, id: x.id, title: x.title, amount: r2(x.amount) };
        })
      },
      docpnl: {
        count: docUn.length, amount: docUnAmt,
        rows: docUn.slice(0, 6).map(function (x) {
          return { mod: x.mod, id: x.id, title: x.title, amount: r2(x.amount) };
        })
      },
      checks: {
        total: rc.total, failed: fails.length, warns: (rc.warns || []).length,
        failRows: fails.slice(0, 4).map(function (x) { return { no: x.no, name: x.name }; })
      },
      rows: rows
    };
  }

  /* ---------- v198：差额从哪来 —— 逐笔给出补挂建议 ----------
     reportTruth 只回答「差多少」，会计下一句一定是「哪几笔、怎么补」。
     这里按月份列出还没落点的收入/费用，逐笔给建议与风险：
       · 已有挂单流水 / 对账单同批次流水 → 按资金补齐只打标记，绝不再造一条钱（防重复计资产）
       · 其余按往来补齐，只建未收/未付的那部分
     已关账的月份不能补 —— 关账就是拦住事后改数的那道闸。 */
  function stmtFlowOf(k, r) {
    var m = String(r.date || '').slice(0, 7);
    var rBatch = String(r.stmtBatch || '');
    return (db.records.fund || []).some(function (f) {
      if (String(f.src || f.source || '') !== 'statement') return false;
      if (String(f.date || '').slice(0, 7) !== m) return false;
      if ((flowDirOf(f) === 'out') !== (k === 'expense')) return false;
      if (rBatch && f.stmtBatch && String(f.stmtBatch) !== rBatch) return false;
      return !r.party || !f.party || String(f.party) === String(r.party);
    });
  }
  function unlinkedGuide(month) {
    month = monthKey(month || latestMonth());
    var closed = isClosed(month);
    var items = [];
    ['income', 'expense'].forEach(function (k) {
      monthly(k, month).forEach(function (r) {
        /* v201：对账单导入的单带 linkedDoc（指回它配的那张应收/应付单），已经有往来落点 */
        if (!live(r) || r.linkedPnl || r.linkedDoc) return;
        var amt = r2(+r.amount || 0);
        var act = r2(+r[k === 'income' ? 'actualIn' : 'actualOut'] || 0);
        var gap = r2(amt - act);
        if (gap <= 0.005) return;
        var hasFlow = actualFlowOf(k, r.id).length > 0;
        var hasStmt = !hasFlow && stmtFlowOf(k, r);
        items.push({
          mod: k, id: r.id, date: r.date || '', title: r.title || '', party: r.party || '',
          amount: amt, actual: act, gap: gap,
          hasFlow: hasFlow, hasStmtFlow: hasStmt, closed: closed,
          /* 建议口径（v198 修订 2）：按这笔钱「在不在现金里」分三种 ——
             · 实收实付 > 0（只到一部分）→ 按往来补齐，只建没到的差额；
             · 实收实付 = 0 但已有挂单流水 / 对账单同批次流水 → 钱已经在现金里，
               按资金补齐只打联动标记（按往来补齐会再挂一笔应收，现金+应收双记，差额反而变大）；
             · 什么都没有 → 按往来补齐（宁可挂成应收/应付，也不替用户凭空造现金）。 */
          mode: act > 0.005 ? 'arap' : ((hasFlow || hasStmt) ? 'fund' : 'arap'),
          risk: (hasFlow || hasStmt) ? 'dup' : 'none',
          advice: closed
            ? '本月已关账：先在「月结向导」重开本月，再补挂'
            : (act > 0.005
              ? '已收付 ¥' + num(act, 0) + '，剩 ¥' + num(gap, 0) + ' 按往来补齐（只建未收/未付部分）'
              : (hasFlow ? '已有挂单流水、实收为 0：按资金补齐只打联动标记，不会再造第二条流水'
                : (hasStmt ? '对账单已生成同批次流水：按资金补齐只打标记，不重复计钱'
                  : '整笔未落点：钱没到 → 按往来补齐；钱其实到了 → 按资金补齐')))
        });
      });
    });
    /* v201：反方向 —— 往来有单、损益没记。这类只能补损益（不造钱），所以单列一个 mode */
    docUnlinked(month).forEach(function (r) {
      var amt = r2(+r.amount || 0);
      var pnlK = r.mod === 'receivable' ? 'income' : 'expense';
      items.push({
        mod: r.mod, id: r.id, date: r.date || '', title: r.title || '', party: r.party || '',
        amount: amt, actual: 0, gap: amt,
        hasFlow: false, hasStmtFlow: false, closed: closed,
        mode: 'docpnl', risk: 'none',
        advice: closed
          ? '本月已关账：先在「月结向导」重开本月，再补'
          : ('这张' + (r.mod === 'receivable' ? '应收' : '应付') + '单只有往来、没记' + (pnlK === 'income' ? '收入' : '费用') +
             '：一键补一张同额' + (pnlK === 'income' ? '收入' : '费用') + '单（只补损益、不造钱）')
      });
    });
    return {
      month: month, label: mLabel(month), items: items,
      count: items.length,
      amount: r2(sum(items, function (x) { return x.gap; })),
      fundable: items.filter(function (x) { return x.mode === 'fund' && !x.closed; }).length,
      arapable: items.filter(function (x) { return x.mode === 'arap' && !x.closed; }).length,
      docable: items.filter(function (x) { return x.mode === 'docpnl' && !x.closed; }).length,
      blocked: items.filter(function (x) { return x.closed; }).length,
      dupRisk: items.filter(function (x) { return x.risk === 'dup'; }).length
    };
  }
