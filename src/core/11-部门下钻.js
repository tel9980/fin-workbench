  /* ---------- E-6 预算执行率预警 ---------- */
  function budgetAlert(month) {
    var rows = liveRows('budget', month);
    var autoCount = 0, manualCount = 0;
    var list = rows.map(function (r) {
      var b = +r.budgetAmt || 0;
      var act = budgetActualOf(r, month);
      if (act.source === 'auto') autoCount++; else manualCount++;
      var rate = b ? act.value / b : 0;
      return { id: r.id, title: r.title || r.dim || '', dim: r.dim, owner: r.owner || '',
        budget: r2(b), actual: r2(act.value), actualSource: act.source, rate: rate, over: rate > 1.0001 };
    }).sort(function (x, y) { return y.rate - x.rate; });
    var over = list.filter(function (x) { return x.over; });
    var totalBudget = sum(rows, function (r) { return r.budgetAmt; });
    var totalActual = 0;
    list.forEach(function (x) { totalActual += x.actual; });
    return { month: month, list: list, over: over, totalBudget: r2(totalBudget), totalActual: r2(totalActual),
      rate: totalBudget ? totalActual / totalBudget : 0, count: list.length, overCount: over.length,
      autoCount: autoCount, manualCount: manualCount };
  }

  /* ---------- 期间（月 / 季 / 年）聚合 ----------
     给「季度 / 年度总结 PPT」用。设计原则：所有期间数都由「逐月数据相加」得到，
     不另建一套口径 —— 这样季报的年累计、年报的分月明细，都能对回月度报表。 */
  function periodOf(month, mode) {
    mode = mode || 'month';
    var y = String(month || '').slice(0, 4), mi = +String(month || '').slice(5);
    if (!y || !mi) return { mode: 'month', from: month, to: month, name: mLabel(month), year: y };
    if (mode === 'quarter') {
      var q = Math.floor((mi - 1) / 3);
      return { mode: 'quarter', from: y + '-' + pad2(q * 3 + 1), to: y + '-' + pad2(q * 3 + 3),
        name: '第 ' + (q + 1) + ' 季度', year: y, q: q + 1 };
    }
    if (mode === 'year') return { mode: 'year', from: y + '-01', to: y + '-12', name: y + ' 年度', year: y };
    return { mode: 'month', from: month, to: month, name: mLabel(month), year: y };
  }

  // 期间内实际有账期的月份（区间可能与账期边界交叉，所以以 MONTHS 为准）
  function periodMonths(from, to) {
    /* v175：入参可能是 '2027-01-01' 这种完整日期 —— 字符串比大小时 '2027-01' < '2027-01-01'，
       1 月会被整月漏掉（现金流量表 / 期间汇总都走这里）。
       v176：归一到 `monthRange`（与利润表区间共用一份口径）。 */
    var rb = monthRange(from, to);
    return MONTHS.filter(function (m) { return m >= rb.from && m <= rb.to; });
  }

  // 上一个同长度期间 / 去年同期期间
  function prevPeriodOf(month, mode) {
    var p = periodOf(month, mode);
    /* v175：用不夹账期的移位 —— 账套第一个月/第一季度查「上一期间」以前会返回自己，同比变 0% */
    if (p.mode === 'quarter') return periodOf(mShiftRaw(p.from, -3), 'quarter');
    if (p.mode === 'year') return periodOf(mShiftRaw(p.from, -12), 'year');
    return periodOf(mShiftRaw(month, -1), 'month');
  }
  function samePeriodLastYear(month, mode) {
    var p = periodOf(month, mode);
    if (p.mode === 'quarter') return periodOf(mShiftRaw(p.from, -12), 'quarter');
    if (p.mode === 'year') return periodOf(mShiftRaw(p.from, -12), 'year');
    return periodOf(mShiftRaw(month, -12), 'month');
  }

  // 区间趋势（按 MONTHS 落在 [from,to] 内的月份）
  function trendRange(k, from, to) {
    var ms = periodMonths(from, to);
    var labels = ms.map(mShort);
    if (k === 'overview') {
      var inc = ms.map(function (m) { return opFigures(m).inc; });
      var exp = ms.map(function (m) { return opFigures(m).exp; });
      var pro = ms.map(function (m) { return opFigures(m).profit; });
      return { labels: labels, months: ms, income: inc, expense: exp, profit: pro, type: 'combo' };
    }
    var mode = (MODMAP[k] || {}).trendMode || 'sum';
    var series;
    if (mode === 'balance') series = ms.map(function (m) { return balanceOf(k === 'bankrec' ? 'bank' : k, m); });
    else series = ms.map(function (m) { return total(k, m); });
    return { labels: labels, months: ms, values: series, type: 'line' };
  }

  // 区间现金流量表：逐月经营/投资流水相加；净增加以「期末余额 − 期初余额」为准（与资产负债表恒等）
  function cashFlowRange(from, to) {
    var ms = periodMonths(from, to);
    var salesIn = 0, otherIn = 0, purchaseOut = 0, wageOut = 0, taxOut = 0, otherOut = 0;
    var investIn = 0, investOut = 0, finIn = 0, finOut = 0;
    ms.forEach(function (m) {
      /* v250：凭证口径下月度现金流量表走凭证，区间表也必须走同一套 —— 否则
         「区间 ≠ 逐月之和」，模拟体检直接报出来。 */
      var ff = (typeof vlActive === 'function' && vlActive(m) && typeof vlCashFlowStatement === 'function')
        ? vlCashFlowStatement(m) : fundFlowOf(m);
      salesIn += ff.salesIn; otherIn += ff.otherIn;
      purchaseOut += ff.purchaseOut; wageOut += ff.wageOut; taxOut += ff.taxOut; otherOut += ff.otherOut;
      investIn += ff.investIn; investOut += ff.investOut; finIn += ff.finIn; finOut += ff.finOut;
    });
    salesIn = r2(salesIn); otherIn = r2(otherIn);
    purchaseOut = r2(purchaseOut); wageOut = r2(wageOut); taxOut = r2(taxOut); otherOut = r2(otherOut);
    investIn = r2(investIn); investOut = r2(investOut); finIn = r2(finIn); finOut = r2(finOut);
    var opIn = r2(salesIn + otherIn);
    var opOut = r2(purchaseOut + wageOut + taxOut + otherOut);
    var opNet = r2(opIn - opOut);
    var invNet = r2(investIn - investOut);
    var finNet = r2(finIn - finOut);
    var head = ms.length ? ms[0] : from;
    var tail = ms.length ? ms[ms.length - 1] : to;
    var ci = mIdx(head) - 1;
    var begin = r2(ci >= 0 ? balanceOf('fund', MONTHS[ci]) : ((db.opening || {}).cash || 0));
    var end = r2(balanceOf('fund', tail));
    var net = r2(end - begin);
    var unfiled = r2(net - opNet - invNet - finNet);
    return {
      from: from, to: to, months: ms.length,
      rows: [
        { label: '一、经营活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '销售商品、提供劳务收到的现金', value: salesIn, level: 1 },
        { label: '收到其他与经营活动有关的现金', value: otherIn, level: 1 },
        { label: '经营活动现金流入小计', value: opIn, level: 1, strong: true },
        { label: '购买商品、接受劳务支付的现金', value: '-' + num(purchaseOut), level: 1 },
        { label: '支付给职工以及为职工支付的现金', value: '-' + num(wageOut), level: 1 },
        { label: '支付的各项税费', value: '-' + num(taxOut), level: 1 },
        { label: '支付其他与经营活动有关的现金', value: '-' + num(otherOut), level: 1 },
        { label: '经营活动现金流出小计', value: '-' + num(opOut), level: 1, strong: true },
        { label: '经营活动产生的现金流量净额', value: opNet, level: 0, strong: true },
        { label: '二、投资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '收回投资收到的现金', value: investIn, level: 1 },
        { label: '购建固定资产、无形资产和其他长期资产支付的现金', value: '-' + num(investOut), level: 1 },
        { label: '投资活动产生的现金流量净额', value: invNet, level: 0, strong: true },
        { label: '三、筹资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '吸收投资收到的现金', value: finIn, level: 1 },
        { label: '偿还债务、分配利润支付的现金', value: '-' + num(finOut), level: 1 },
        { label: '筹资活动产生的现金流量净额', value: finNet, level: 0, strong: true },
        { label: '四、现金及现金等价物净增加额', value: net, level: 0, strong: true, total: true }
      ].concat(Math.abs(unfiled) > 0.005 ? [
        { label: '未分类现金流（核对项）', value: unfiled, level: 0, aux: true }
      ] : []),
      opNet: opNet, invNet: invNet, finNet: finNet, net: net, begin: begin, end: end,
      opIn: opIn, opOut: opOut, unfiled: unfiled,
      salesIn: salesIn, otherIn: otherIn,
      purchaseOut: purchaseOut, wageOut: wageOut, taxOut: taxOut, otherOut: otherOut,
      investIn: investIn, investOut: investOut, finIn: finIn, finOut: finOut
    };
  }

  // 区间结构（收入按维度 / 费用按科目）：逐月结构项按 label 汇总
  function structureRange(k, from, to) {
    var ms = periodMonths(from, to);
    var map = {}, order = [], unit = 'money';
    ms.forEach(function (m) {
      var st = structure(k, m);
      if (st.unit && unit === 'money') unit = st.unit;
      (st.items || []).forEach(function (it) {
        if (!map[it.label]) { map[it.label] = 0; order.push(it.label); }
        map[it.label] += (+it.value || 0);
      });
    });
    var items = order.map(function (lb) { return { label: lb, value: r2(map[lb]) }; })
      .sort(function (a, b) { return b.value - a.value; });
    return { unit: unit, items: items, months: ms.length };
  }

  // 区间预算执行
  // 预算基数不能用「有数据的月份相加」——账期只到 8 月时，年度预算会凭空少 4 个月。
  // 改成「该预算项的月度预算 × 期间自然月数」，这样年报的分母就是完整年度预算。
  function budgetAlertRange(from, to) {
    var ms = periodMonths(from, to);
    var map = {}, order = [], dataMonths = 0;
    ms.forEach(function (m) {
      var rows = liveRows('budget', m);
      if (rows.length) dataMonths++;
      rows.forEach(function (r) {
        var key = r.title || r.dim || '预算项';
        if (!map[key]) { map[key] = { title: key, dim: r.dim, owner: r.owner || '', mBudget: 0, budget: 0, actual: 0, auto: false }; order.push(key); }
        var b = +r.budgetAmt || 0, act = budgetActualOf(r, m);
        if (b > 0) map[key].mBudget = b;      // 取最近一个有值的月度预算作基数
        map[key].actual = r2(map[key].actual + act.value);
        if (act.source === 'auto') map[key].auto = true;
        if (!map[key].owner && r.owner) map[key].owner = r.owner;
      });
    });
    var nMonths = ms.length || 1;
    var list = order.map(function (k2) {
      var x = map[k2];
      x.budget = r2(x.mBudget * nMonths);
      x.rate = x.budget ? x.actual / x.budget : 0;
      x.over = x.rate > 1.0001;
      return x;
    }).sort(function (a, b) { return b.rate - a.rate; });
    var over = list.filter(function (x) { return x.over; });
    var tb = 0, ta = 0;
    list.forEach(function (x) { tb += x.budget; ta += x.actual; });
    return { from: from, to: to, months: nMonths, dataMonths: dataMonths, list: list, over: over,
      totalBudget: r2(tb), totalActual: r2(ta), rate: tb ? ta / tb : 0,
      count: list.length, overCount: over.length };
  }

  /* ---------- v34：责任预算（部门预算 vs 部门实际） ----------
     公司级预算只能回答「整体超没超」，回答不了「哪个部门在超」。
     这里按预算记录的「责任部门（owner）」归集预算与预算口径的实际发生，
     再把成本记录、费用记录按「业务对象/部门（party）」归集成明细来源。
     两列口径不同是有意的：
       · 预算 / 实际发生 —— 跟着预算项自己的取数口径（销售预算的自动实际是营业收入，不是销售费用）
       · 部门成本 / 部门费用 —— 按业务对象归集的明细，用来看「这个部门到底花了多少」
     所以本表不去强行让两列相等，而是在说明里写清楚。 */
  function ownerKeyOf(r) { return r.owner || r.party || '未指定部门'; }
  function ownerBudget(month) {
    var buds = liveRows('budget', month);
    var costs = liveRows('cost', month);
    var exps = liveRows('expense', month);
    var map = {}, order = [];
    function agg(name) {
      if (!map[name]) { map[name] = { name: name, budget: 0, actual: 0, cost: 0, expense: 0, items: [], auto: false, manual: false }; order.push(name); }
      return map[name];
    }
    buds.forEach(function (r) {
      var x = agg(ownerKeyOf(r));
      x.budget = r2(x.budget + (+r.budgetAmt || 0));
      var act = budgetActualOf(r, month);
      x.actual = r2(x.actual + act.value);
      if (act.source === 'auto') x.auto = true; else x.manual = true;
      if (r.dim || r.title) x.items.push(r.dim || r.title);
    });
    // v41：cost / expense 的部门统一走 ownerKeyOf（owner 优先，其次 party），
    // 与 budget 同口径；否则费用报销新加的「责任部门」永远归不进去。
    costs.forEach(function (r) { var x = agg(ownerKeyOf(r)); x.cost = r2(x.cost + (+r.amount || 0)); });
    exps.forEach(function (r) { var x = agg(ownerKeyOf(r)); x.expense = r2(x.expense + (+r.amount || 0)); });
    var list = order.map(function (k2) {
      var x = map[k2];
      x.rate = x.budget ? x.actual / x.budget : null;
      x.over = x.rate != null && x.rate > 1.0001;
      x.gap = x.budget ? r2(x.actual - x.budget) : null;
      x.spend = r2(x.cost + x.expense);
      return x;
    }).sort(function (a, b) {
      var av = a.rate == null ? -1 : a.rate, bv = b.rate == null ? -1 : b.rate;
      if (av !== bv) return bv - av;
      return b.spend - a.spend;
    });
    var tb = 0, ta = 0, tc = 0, te = 0;
    list.forEach(function (x) { tb += x.budget; ta += x.actual; tc += x.cost; te += x.expense; });
    return { month: month, list: list, count: list.length,
      totalBudget: r2(tb), totalActual: r2(ta), totalCost: r2(tc), totalExpense: r2(te),
      rate: tb ? ta / tb : null,
      noBudget: list.filter(function (x) { return !x.budget; }).length,
      overCount: list.filter(function (x) { return x.over; }).length };
  }

  // 区间版：预算基数按「月度预算 × 期间自然月数」（与 budgetAlertRange 同口径）
  function ownerBudgetRange(from, to) {
    var ms = periodMonths(from, to);
    var nMonths = ms.length || 1;
    var map = {}, order = [];
    function agg(name) {
      if (!map[name]) { map[name] = { name: name, mBudget: 0, budget: 0, actual: 0, cost: 0, expense: 0, items: [], auto: false, manual: false }; order.push(name); }
      return map[name];
    }
    ms.forEach(function (m) {
      liveRows('budget', m).forEach(function (r) {
        var x = agg(ownerKeyOf(r));
        var b = +r.budgetAmt || 0;
        if (b > 0) x.mBudget = b;
        var act = budgetActualOf(r, m);
        x.actual = r2(x.actual + act.value);
        if (act.source === 'auto') x.auto = true; else x.manual = true;
        if (r.dim || r.title) x.items.push(r.dim || r.title);
      });
      liveRows('cost', m).forEach(function (r) { var x = agg(ownerKeyOf(r)); x.cost = r2(x.cost + (+r.amount || 0)); });
      liveRows('expense', m).forEach(function (r) { var x = agg(ownerKeyOf(r)); x.expense = r2(x.expense + (+r.amount || 0)); });
    });
    var list = order.map(function (k2) {
      var x = map[k2];
      x.budget = r2(x.mBudget * nMonths);
      x.rate = x.budget ? x.actual / x.budget : null;
      x.over = x.rate != null && x.rate > 1.0001;
      x.gap = x.budget ? r2(x.actual - x.budget) : null;
      x.spend = r2(x.cost + x.expense);
      return x;
    }).sort(function (a, b) {
      var av = a.rate == null ? -1 : a.rate, bv = b.rate == null ? -1 : b.rate;
      if (av !== bv) return bv - av;
      return b.spend - a.spend;
    });
    var tb = 0, ta = 0, tc = 0, te = 0;
    list.forEach(function (x) { tb += x.budget; ta += x.actual; tc += x.cost; te += x.expense; });
    return { from: from, to: to, months: nMonths, list: list, count: list.length,
      totalBudget: r2(tb), totalActual: r2(ta), totalCost: r2(tc), totalExpense: r2(te),
      rate: tb ? ta / tb : null,
      noBudget: list.filter(function (x) { return !x.budget; }).length,
      overCount: list.filter(function (x) { return x.over; }).length };
  }

  // v35：责任预算趋势 —— 每个部门逐月的执行率，用来回答「这个部门是一直超，还是这个月才超」
  // 返回 { months:[{month,label,rows:[{name,budget,actual,rate,over}]}], owners:[{name,hit,over,avgRate}], monthsCount }
  function ownerBudgetTrend(endMonth, n) {
    n = n || 6;
    var ms = [];
    for (var i = n - 1; i >= 0; i--) ms.push(mShift(endMonth, -i));
    var owners = {}, order = [];
    var months = ms.map(function (m) {
      var ob = ownerBudget(m);
      var rows = ob.list.map(function (x) {
        if (!owners[x.name]) { owners[x.name] = { name: x.name, hit: 0, over: 0, budgetSum: 0, actualSum: 0, series: [] }; order.push(x.name); }
        var o = owners[x.name];
        if (x.rate != null) { o.hit++; if (x.over) o.over++; o.budgetSum += x.budget; o.actualSum += x.actual; }
        return { name: x.name, budget: x.budget, actual: x.actual, rate: x.rate, over: !!x.over };
      });
      // 每个部门在每月都留一个点位（没有预算的月份 rate 记 null），便于画线时断开
      order.forEach(function (nm) {
        var hit = rows.filter(function (r) { return r.name === nm; })[0];
        owners[nm].series.push(hit ? hit.rate : null);
      });
      return { month: m, rate: ob.rate, overCount: ob.overCount, rows: rows };
    });
    var list = order.map(function (nm) {
      var o = owners[nm];
      o.avgRate = o.budgetSum ? o.actualSum / o.budgetSum : null;
      o.trend = o.over >= 2 ? '连续超' : (o.over === 1 ? '偶发超' : (o.hit ? '未超' : '无预算'));
      return o;
    }).sort(function (a, b) {
      if (b.over !== a.over) return b.over - a.over;
      var av = a.avgRate == null ? -1 : a.avgRate, bv = b.avgRate == null ? -1 : b.avgRate;
      return bv - av;
    });
    return { endMonth: endMonth, monthsCount: ms.length, months: months, owners: list };
  }

  /* ---------- v36：责任预算按月留痕（历史快照） ----------
     之前 ownerBudget(month) 是纯实时计算：事后往 7 月补一张成本单，7 月的「执行率 82%」会立刻变成 85%，
     月报上印过的数字和现在看到的对不上。留痕 = 在某个时点把该月结果固化成快照，
     之后看历史就按当时的数看，实时重算仍可对比，差多少一眼可见。 */
  // v38：留痕的 key 既可以是单月（2026-08），也可以是区间（2026-07~2026-09）
  function snapKeyOf(from, to) { return from === to ? from : (from + '~' + to); }
  function snapIsRange(k) { return String(k || '').indexOf('~') >= 0; }
  function snapParts(k) {
    var t = String(k || '');
    if (t.indexOf('~') < 0) return { from: t, to: t, range: false };
    var q = t.split('~');
    return { from: q[0], to: q[1], range: true };
  }
  function operatorName() { return (db.settings && db.settings.operator) || ''; }
  /* v168：审计按时间筛。返回 [from, to) 毫秒；'' 表示不限 */
  function auditRangeBounds(key, now) {
    var d = now ? new Date(now) : new Date();
    function day0(x) { var y = new Date(x.getTime()); y.setHours(0, 0, 0, 0); return y.getTime(); }
    var t0 = day0(d), day = 86400000;
    switch (String(key || '')) {
      case 'today': return [t0, t0 + day];
      case 'yesterday': return [t0 - day, t0];
      case 'd3': return [t0 - 2 * day, t0 + day];
      case 'd7': return [t0 - 6 * day, t0 + day];
      case 'thisMonth': return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime()];
      case 'lastMonth': return [new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), new Date(d.getFullYear(), d.getMonth(), 1).getTime()];
      default: return null;
    }
  }
  /* 自定义区间：'2026-12-01' + '2026-12-14' → [起日 0 点, 末日 24 点) */
  function auditRangeOf(from, to) {
    var f = String(from || '').slice(0, 10), t = String(to || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) && !/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
    var lo = /^\d{4}-\d{2}-\d{2}$/.test(f) ? new Date(f + 'T00:00:00').getTime() : null;
    var hi = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(t + 'T00:00:00').getTime() + 86400000 : null;
    if (lo != null && hi != null && hi <= lo) { var tmp = lo; lo = hi - 86400000; hi = tmp + 86400000; }
    return [lo, hi];
  }
  function inRange(t, rg) {
    if (!rg) return true;
    var x = new Date(t).getTime();
    if (rg[0] != null && x < rg[0]) return false;
    if (rg[1] != null && x >= rg[1]) return false;
    return true;
  }
  function setOperator(name) {
    if (!db.settings) db.settings = {};
    db.settings.operator = String(name == null ? '' : name).trim().slice(0, 20);
    save(true);
    return db.settings.operator;
  }

  function ownerSnapSave(key, opt) {
    opt = opt || {};
    if (!db.ownerSnaps) db.ownerSnaps = {};
    var kk = String(key || '');
    var pr = snapParts(kk);
    if (!pr.from) return { ok: false, reason: 'empty', key: kk };
    var ob = pr.range ? ownerBudgetRange(pr.from, pr.to) : ownerBudget(pr.from);
    if (!ob.count) return { ok: false, reason: 'empty', key: kk };
    var existed = !!db.ownerSnaps[kk];
    var snap = {
      key: kk, kind: pr.range ? 'range' : 'month',
      month: pr.range ? null : pr.from,
      from: pr.range ? pr.from : null, to: pr.range ? pr.to : null,
      at: new Date().toISOString(), by: opt.by || 'manual', operator: operatorName(),
      list: ob.list.map(function (x) {
        return {
          name: x.name, budget: x.budget, actual: x.actual, cost: x.cost, expense: x.expense,
          rate: x.rate, over: !!x.over, gap: x.gap, spend: x.spend, items: (x.items || []).slice(0, 20)
        };
      }),
      totalBudget: ob.totalBudget, totalActual: ob.totalActual, totalCost: ob.totalCost,
      totalExpense: ob.totalExpense, rate: ob.rate, noBudget: ob.noBudget,
      overCount: ob.overCount, count: ob.count
    };
    db.ownerSnaps[kk] = snap;
    logAudit('ownerSnap', null, null, { key: kk, mode: existed ? 'overwrite' : 'new', count: ob.count });
    save(true);
    return { ok: true, key: kk, kind: snap.kind, count: ob.count, at: snap.at, existed: existed, snap: snap };
  }
  function ownerSnapGet(month) { return (db.ownerSnaps && db.ownerSnaps[month]) || null; }
  function ownerSnapDel(month) {
    if (!db.ownerSnaps || !db.ownerSnaps[month]) return false;
    delete db.ownerSnaps[month];
    logAudit('ownerSnapDel', null, null, { month: month });
    save(true);
    return true;
  }
  function ownerSnapList() {
    var o = db.ownerSnaps || {};
    return Object.keys(o).map(function (k) {
      var sn = o[k] || {};
      var pr = snapParts(k);
      return {
        key: k, month: pr.range ? null : k, kind: pr.range ? 'range' : 'month',
        from: pr.from, to: pr.to, range: pr.range,
        at: sn.at, by: sn.by, operator: sn.operator || '',
        count: sn.count, rate: sn.rate,
        totalBudget: sn.totalBudget, totalActual: sn.totalActual,
        overCount: sn.overCount, noBudget: sn.noBudget
      };
    }).sort(function (x, y) {
      // 最近留痕的排前面；同一时刻按 key 倒序，保证顺序稳定
      if (x.at !== y.at) return String(y.at || '') > String(x.at || '') ? 1 : -1;
      return x.key < y.key ? 1 : -1;
    });
  }
  // 看某月：有快照就按快照（历史口径），mode='live' 强制实时
  function ownerBudgetView(key, mode) {
    var mode2 = mode || 'auto';
    var kk = String(key || '');
    var pr = snapParts(kk);
    var snap = ownerSnapGet(kk);
    if (mode2 !== 'live' && snap) {
      return {
        key: kk, month: pr.range ? null : kk, pFrom: pr.from, pTo: pr.to, range: pr.range,
        list: snap.list, count: snap.count,
        totalBudget: snap.totalBudget, totalActual: snap.totalActual,
        totalCost: snap.totalCost, totalExpense: snap.totalExpense,
        rate: snap.rate, noBudget: snap.noBudget, overCount: snap.overCount,
        from: 'snap', snapAt: snap.at, snapBy: snap.by, snapOperator: snap.operator || ''
      };
    }
    var ob = pr.range ? ownerBudgetRange(pr.from, pr.to) : ownerBudget(pr.from);
    ob.key = kk;
    ob.month = pr.range ? null : kk;
    ob.pFrom = pr.from; ob.pTo = pr.to; ob.range = pr.range;
    ob.from = 'live';
    ob.snapAt = snap ? snap.at : null;
    ob.snapBy = null;
    ob.snapOperator = snap ? (snap.operator || '') : '';
    return ob;
  }
  // 快照 vs 现在重算：留痕之后又动了账，到底差在哪几个部门
  function ownerSnapDiff(key) {
    var snap = ownerSnapGet(key);
    if (!snap) return null;
    var pr = snapParts(key);
    var live = pr.range ? ownerBudgetRange(pr.from, pr.to) : ownerBudget(pr.from);
    var smap = {}, lmap = {}, order = [];
    (snap.list || []).forEach(function (x) { smap[x.name] = x; if (order.indexOf(x.name) < 0) order.push(x.name); });
    (live.list || []).forEach(function (x) { lmap[x.name] = x; if (order.indexOf(x.name) < 0) order.push(x.name); });
    var rows = order.map(function (nm) {
      var a = smap[nm], b = lmap[nm];
      var st;
      if (!b) st = '已消失';
      else if (!a) st = '新增';
      else if (Math.abs((+b.actual || 0) - (+a.actual || 0)) > 0.005 || Math.abs((+b.budget || 0) - (+a.budget || 0)) > 0.005) st = '变了';
      else st = '没变';
      return {
        name: nm, status: st,
        budgetS: a ? a.budget : null, budgetL: b ? b.budget : null,
        actualS: a ? a.actual : null, actualL: b ? b.actual : null,
        rateS: a ? a.rate : null, rateL: b ? b.rate : null,
        deltaActual: (!a || !b) ? null : r2(b.actual - a.actual),
        deltaBudget: (!a || !b) ? null : r2(b.budget - a.budget)
      };
    }).filter(function (r) { return r.status !== '没变'; });
    return {
      key: key, month: pr.range ? null : key, range: pr.range, pFrom: pr.from, pTo: pr.to,
      snapAt: snap.at, rows: rows, changed: rows.length,
      snapRate: snap.rate, liveRate: live.rate,
      snapActual: snap.totalActual, liveActual: live.totalActual,
      deltaActual: r2(live.totalActual - snap.totalActual),
      snapBudget: snap.totalBudget, liveBudget: live.totalBudget
    };
  }
