  /* ---------- v36：部门下钻（这个部门的数到底由哪些单据组成） ---------- */
  function ownerDetail(name, month) {
    name = name || '';
    var ob = ownerBudget(month);
    var mine = ob.list.filter(function (x) { return x.name === name; })[0] || null;
    var buds = liveRows('budget', month).filter(function (r) { return ownerKeyOf(r) === name; });
    var costs = liveRows('cost', month).filter(function (r) { return ownerKeyOf(r) === name; });
    var exps = liveRows('expense', month).filter(function (r) { return ownerKeyOf(r) === name; });

    var budgetItems = buds.map(function (r) {
      var act = budgetActualOf(r, month);
      var bud = +r.budgetAmt || 0;
      var rule = act.source === 'auto' ? budgetAutoRuleName(r.title, r.dim) : '';
      return {
        id: r.id, date: r.date, title: r.title || '', dim: r.dim || r.title || '',
        budget: r2(bud), actual: act.value, source: act.source, rule: rule,
        rate: bud ? act.value / bud : null, over: bud ? act.value / bud > 1.0001 : false
      };
    }).sort(function (a, b) { return b.budget - a.budget; });

    function groupBy(arr, keyFn, valFn) {
      var m = {}, order = [];
      arr.forEach(function (r) {
        var kk = keyFn(r) || '未分类';
        if (!m[kk]) { m[kk] = { name: kk, amount: 0, count: 0 }; order.push(kk); }
        m[kk].amount = r2(m[kk].amount + valFn(r));
        m[kk].count++;
      });
      return order.map(function (kk) { return m[kk]; }).sort(function (a, b) { return b.amount - a.amount; });
    }
    var costByPool = groupBy(costs, function (r) { return r.pool || r.dim; }, function (r) { return +r.amount || 0; });
    var expByCat = groupBy(exps, function (r) { return r.budgetItem || r.dim; }, function (r) { return +r.amount || 0; });
    var costTotal = r2(costs.reduce(function (s2, r) { return s2 + (+r.amount || 0); }, 0));
    var expTotal = r2(exps.reduce(function (s2, r) { return s2 + (+r.amount || 0); }, 0));
    costByPool.forEach(function (g) { g.share = costTotal ? g.amount / costTotal : 0; });
    expByCat.forEach(function (g) { g.share = expTotal ? g.amount / expTotal : 0; });

    var trend = [];
    for (var i = 5; i >= 0; i--) {
      var m2 = mShift(month, -i);
      var row = ownerBudget(m2).list.filter(function (x) { return x.name === name; })[0];
      trend.push({
        month: m2,
        budget: row ? row.budget : 0, actual: row ? row.actual : 0,
        cost: row ? row.cost : 0, expense: row ? row.expense : 0,
        rate: row ? row.rate : null, over: row ? !!row.over : false
      });
    }

    return {
      month: month, name: name, found: !!mine, row: mine,
      budget: mine ? mine.budget : 0, actual: mine ? mine.actual : 0, rate: mine ? mine.rate : null,
      spend: r2(costTotal + expTotal), costTotal: costTotal, expTotal: expTotal,
      budgetItems: budgetItems,
      costs: costs.map(function (r) {
        return { id: r.id, date: r.date, title: r.title || '', pool: r.pool || r.dim || '',
          amount: r2(+r.amount || 0), qty: +r.qty || 0 };
      }).sort(function (a, b) { return b.amount - a.amount; }),
      expenses: exps.map(function (r) {
        return { id: r.id, date: r.date, title: r.title || '',
          cat: r.budgetItem || r.dim || '', amount: r2(+r.amount || 0) };
      }).sort(function (a, b) { return b.amount - a.amount; }),
      costByPool: costByPool, expByCat: expByCat, trend: trend,
      head: ownerHead(name)          // v39：部门负责人（没设就是空串）
    };
  }

  /* ---------- E-6b 预算调整留痕（原定 → 调整后 → 实际） ---------- */
  // month 传空 = 全部月份
  function budgetVersions(month) {
    var rows = month ? liveRows('budget', month) : (db.records.budget || []).filter(live);
    var list = [];
    rows.forEach(function (r) {
      var hist = Array.isArray(r.budgetHist) ? r.budgetHist : [];
      if (!hist.length) return;
      var orig = r.budgetOrig != null ? r2(r.budgetOrig) : r2(+hist[0].from || 0);
      var cur = r2(+r.budgetAmt || 0);
      var m = String(r.date || '').slice(0, 7);
      var act = budgetActualOf(r, month || m);
      var last = hist[hist.length - 1];
      list.push({
        id: r.id, date: r.date, month: m,
        title: r.title || r.dim || '', dim: r.dim || '', owner: r.owner || '',
        orig: orig, current: cur, delta: r2(cur - orig), count: hist.length,
        actual: r2(act.value), actualSource: act.source,
        rateOrig: orig ? act.value / orig : null,
        rateCur: cur ? act.value / cur : null,
        lastAt: last.at || '', note: last.note || '',
        // v38：谁改的（单机应用没有登录态，取设置里的「操作人」，没填就是空）
        by: last.by || '', byList: hist.map(function (h) { return h.by || ''; }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }),
        hist: hist
      });
    });
    list.sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); });
    var up = 0, down = 0, totalOrig = 0, totalCur = 0, overOrig = 0, overCur = 0;
    list.forEach(function (x) {
      if (x.delta > 0) up += x.delta; else if (x.delta < 0) down += x.delta;
      totalOrig += x.orig; totalCur += x.current;
      if (x.rateOrig != null && x.rateOrig > 1.0001) overOrig++;
      if (x.rateCur != null && x.rateCur > 1.0001) overCur++;
    });
    return {
      month: month || '', list: list, count: list.length,
      up: r2(up), down: r2(down), net: r2(up + down),
      totalOrig: r2(totalOrig), totalCur: r2(totalCur),
      overOrig: overOrig, overCur: overCur
    };
  }
  // 给最近一条调整记录补一句原因（在「预算调整记录」弹窗里填，不打断录单）
  function budgetVersionNote(id, note) {
    var arr = db.records.budget || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id !== id) continue;
      var hist = Array.isArray(arr[i].budgetHist) ? arr[i].budgetHist : [];
      if (!hist.length) return false;
      hist[hist.length - 1].note = String(note || '').slice(0, 200);
      arr[i].budgetHist = hist;
      logAudit('update', 'budget', arr[i], { note: '调整原因' });
      save();
      return true;
    }
    return false;
  }
  // 两个月留痕并排比（快照 vs 快照）
  function ownerSnapCompare(monthA, monthB) {
    var A = (db.ownerSnaps || {})[monthA], B = (db.ownerSnaps || {})[monthB];
    if (!A || !B) return { ok: false, reason: !A ? 'noA' : 'noB', monthA: monthA, monthB: monthB };
    var map = {};
    function put(src, tag) {
      (src.list || []).forEach(function (x) {
        var k = x.name;
        if (!map[k]) map[k] = { name: k, budgetA: null, budgetB: null, actualA: null, actualB: null,
          costA: null, costB: null, expenseA: null, expenseB: null, rateA: null, rateB: null };
        map[k]['budget' + tag] = r2(+x.budget || 0);
        map[k]['actual' + tag] = r2(+x.actual || 0);
        map[k]['cost' + tag] = r2(+x.cost || 0);
        map[k]['expense' + tag] = r2(+x.expense || 0);
        map[k]['rate' + tag] = (x.rate == null ? null : x.rate);
      });
    }
    put(A, 'A'); put(B, 'B');
    var rows = Object.keys(map).map(function (k) {
      var x = map[k];
      x.status = (x.budgetA != null && x.budgetB != null) ? '共同' : (x.budgetB == null ? '仅 A' : '仅 B');
      x.deltaBudget = (x.budgetA != null && x.budgetB != null) ? r2(x.budgetB - x.budgetA) : null;
      x.deltaActual = (x.actualA != null && x.actualB != null) ? r2(x.actualB - x.actualA) : null;
      x.deltaCost = (x.costA != null && x.costB != null) ? r2(x.costB - x.costA) : null;
      x.deltaExpense = (x.expenseA != null && x.expenseB != null) ? r2(x.expenseB - x.expenseA) : null;
      x.deltaRate = (x.rateA != null && x.rateB != null) ? (x.rateB - x.rateA) : null;
      return x;
    });
    rows.sort(function (a, b) {
      var av = a.deltaActual == null ? -1e18 : Math.abs(a.deltaActual);
      var bv = b.deltaActual == null ? -1e18 : Math.abs(b.deltaActual);
      return bv - av;
    });
    return {
      ok: true, monthA: monthA, monthB: monthB,
      atA: A.at || '', atB: B.at || '', byA: A.by || '', byB: B.by || '',
      rateA: (A.rate == null ? null : A.rate), rateB: (B.rate == null ? null : B.rate),
      actualA: r2(+A.totalActual || 0), actualB: r2(+B.totalActual || 0),
      budgetA: r2(+A.totalBudget || 0), budgetB: r2(+B.totalBudget || 0),
      costA: r2(+A.totalCost || 0), costB: r2(+B.totalCost || 0),
      deltaActual: r2((+B.totalActual || 0) - (+A.totalActual || 0)),
      deltaBudget: r2((+B.totalBudget || 0) - (+A.totalBudget || 0)),
      deltaCost: r2((+B.totalCost || 0) - (+A.totalCost || 0)),
      deltaRate: (A.rate != null && B.rate != null) ? (B.rate - A.rate) : null,
      rows: rows,
      common: rows.filter(function (x) { return x.status === '共同'; }).length,
      onlyA: rows.filter(function (x) { return x.status === '仅 A'; }).length,
      onlyB: rows.filter(function (x) { return x.status === '仅 B'; }).length
    };
  }

  /* ================= v39：一页纸经营摘要 =================
     老板不会翻 9 张表。这里给 8 个关键数 + 几句话，一屏看完。
     每个数字都从既有口径算（利润表 / 现金流量表 / 未结清单据 / 责任预算 /
     成本差异 / 勾稽），不引入新口径 —— 「摘要跟报表对不上」是最难受的那种 bug。 */
  /* v116：一段话发给老板。
     月报包是给「要签字/要存档」的人，微信里发给老板的其实是几句话：
     收入利润多少、钱够不够、谁欠着、这周要付什么、有没有要他决定的。
     取数全部走既有口径（onePager / openBook / overdueInfo），不新造算法 —— 
     否则「报表里的数」和「发出去的数」迟早对不上。 */
  /* v117：老板第二句一定是「比上个月好在哪」。
     这里把本月/上月三个主指标并排放，变化率按「上月为基数」算（上月为 0 时不编变化率）。 */
  function digestCompare(month) {
    month = month || latestMonth();
    var prevM = mShiftRaw(month, -1);
    /* mShift 会把月份钳在账套区间内：第一个月减一个月还是它自己，
       这时「上月」就是本月，比出来的 +0.0% 是假数，直接不出。 */
    if (MONTHS.indexOf(prevM) < 0 || prevM === month) return null;
    var a = monthFigures(month), b = monthFigures(prevM);
    var ca = cashFlow(month), cb = cashFlow(prevM);
    /* 上月一个数都没有（新账套、或上月没录过东西）就别硬凑一行「0 → X」：
       老板会以为上个月真的一分钱没进。这种情况直接不出环比。 */
    if (Math.abs(b.rev) < 0.005 && Math.abs(b.netProfit) < 0.005 &&
      Math.abs(cb.net) < 0.005 && Math.abs(cb.end) < 0.005) return null;
    function row(cur, base) {
      var chg = Math.abs(+base || 0) < 0.005 ? null : (cur - base) / Math.abs(base);
      return { cur: r2(cur), base: r2(base), chg: chg };
    }
    return {
      prevMonth: prevM, prevLabel: mLabel(prevM),
      rev: row(a.rev, b.rev), net: row(a.netProfit, b.netProfit),
      cashNet: row(ca.net, cb.net), cashEnd: row(ca.end, cb.end)
    };
  }

  /* v120：发出去的这段话得留底。月底老板问「上个月你怎么说的」，会计翻微信记录翻不到，
     这里按账套存一份（只存文本，一条几百字，上限 60 条自动淘汰最老的）。 */
  function digestSave(month, text, kind) {
    month = month || latestMonth();
    kind = kind === 'agent' ? 'agent' : 'boss';
    var txt = String(text == null ? '' : text).trim();
    if (!txt) return null;
    db.digestLog = Array.isArray(db.digestLog) ? db.digestLog : [];
    var e = {
      id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      month: month, kind: kind, at: new Date().toISOString(), text: txt, len: txt.length
    };
    /* 同一个月、同一个收件人重复存：只留最新一条（老板版和代账版是两份，互不覆盖） */
    db.digestLog = db.digestLog.filter(function (x) { return x && !(x.month === month && (x.kind || 'boss') === kind); });
    db.digestLog.push(e);
    db.digestLog.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
    if (db.digestLog.length > 60) db.digestLog = db.digestLog.slice(0, 60);
    dropIndex(); save();
    return e;
  }
  function digestLog(month) {
    var list = Array.isArray(db.digestLog) ? db.digestLog.slice() : [];
    if (month) list = list.filter(function (x) { return x && x.month === month; });
    return list.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
  }
  function digestDel(id) {
    if (!Array.isArray(db.digestLog)) return false;
    var before = db.digestLog.length;
    db.digestLog = db.digestLog.filter(function (x) { return x && x.id !== id; });
    if (db.digestLog.length === before) return false;
    dropIndex(); save();
    return true;
  }
  function digestLogClear() {
    db.digestLog = [];
    dropIndex(); save();
    return true;
  }

  /* v122：同一份账，第二个收件人 —— 代账 / 会计事务所。
     他们不要「比上月好在哪」，要的是「这个月该给我什么、哪些票没到、税要交多少」。
     口径同样全部取既有函数（vatSummary / uninvoicedList / claimSummary / noBillFact / nettingLog），不另算。 */
  function digestForAgent(month) {
    month = month || latestMonth();
    var tp = taxProfile(month);
    function w(v) {
      var n = +v || 0, a = Math.abs(n);
      if (a >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
      return num(n, 0) + ' 元';
    }
    var L = [];
    L.push('【' + ((db.settings && db.settings.bookName) || '财务工作台') + ' · ' + mLabel(month) + ' 交给代账的资料】');
    /* 征收率不写进这句话：小规模也有开 6% 票的情况，写死会跟下面的销项税对不上 */
    /* v281：小规模按季申报，免征线是季度 30 万（与 vatSummary / taxSimple 一致） */
    L.push('纳税人：' + (tp.taxpayer === 'small' ? '小规模纳税人' : '一般纳税人') +
      (tp.taxpayer === 'small' && tp.vatFreeQuarterly ? '（季度销售额 ' + w(tp.vatFreeQuarterly) + '以内免征增值税）' : ''));

    var vs = null;
    try { vs = vatSummary(month); } catch (e) { vs = null; }
    if (vs) {
      L.push('销项税 ' + w(vs.outTax) + '（开票 ' + w(vs.outBase) + ' · ' + vs.outCnt + ' 张）' +
        '；进项税 ' + w(vs.inTax) + '（' + vs.inCnt + ' 张）');
      L.push('本月应交增值税约 ' + w(vs.payable) + (vs.surtax ? '，附加税约 ' + w(vs.surtax) : '') +
        '（系统按当前口径估，以申报表为准）');
    }

    var bv = null;
    try { bv = billVsRevenue(month); } catch (e) { bv = null; }
    if (bv) {
      var rev = 0, billOut = 0, noBill = 0;
      (bv.rows || []).forEach(function (r) { rev += +r.rev || 0; billOut += +r.billOut || 0; noBill += +r.revNoBill || 0; });
      L.push('收入（不含税）' + w(rev) + '：已开票 ' + w(billOut) + (noBill > 0.005 ? '、不开票 ' + w(noBill) : ''));
    }

    var ui = null;
    try { ui = uninvoicedList(month); } catch (e) { ui = null; }
    if (ui && ui.rows && ui.rows.length) {
      var od = ui.rows.filter(function (r) { return r.overdue; }).length;
      L.push('待开票：' + ui.rows.length + ' 张、' + w(ui.total) + (od ? '（其中超 ' + (ui.dueDays || 30) + ' 天 ' + od + ' 张）' : ''));
    }

    var cs = null;
    try { cs = claimSummary(month); } catch (e) { cs = null; }
    if (cs && cs.count) {
      L.push('银行流水未认领：' + cs.count + ' 笔（进 ' + cs.nIn + ' 笔 ' + w(cs.inLeft) + ' · 出 ' + cs.nOut + ' 笔 ' + w(cs.outLeft) + '）');
    }

    var nl = [];
    try { nl = (nettingLog(month) || []).filter(function (n) { return !n.voided; }); } catch (e) { nl = []; }
    if (nl.length) {
      L.push('跨户对冲 ' + nl.length + ' 笔、' + w(nl.reduce(function (a, n) { return a + (+n.amount || 0); }, 0)) +
        '（两家不相干的户相互抵账，对账单已注明与谁对冲）');
    }

    /* v144：对账单落地了没有 —— 代账最先问的就是这句「你们账和客户对得上吗」。
       家数、合计差额，以及「对账单说收了但账上没记」的那部分，都在这里交代。 */
    try {
      var led = { receivable: stmtLedger('receivable'), payable: stmtLedger('payable') };
      var stCnt = { receivable: 0, payable: 0 }, bad = [], badGap = 0;
      ['receivable', 'payable'].forEach(function (k) {
        (led[k] || []).forEach(function (x) {
          if (x.month !== month) return;
          stCnt[k] = x.parties || 0;
          (x.list || []).forEach(function (p) {
            if (Math.abs(+p.diff || 0) > 0.005) {
              bad.push(p.party);
              badGap = Math.round((badGap + (+p.diff || 0)) * 100) / 100;
            }
          });
        });
      });
      if (stCnt.receivable || stCnt.payable) {
        L.push('对账单：应收 ' + stCnt.receivable + ' 家 / 应付 ' + stCnt.payable + ' 家；'
          + (bad.length
            ? '对不上 ' + bad.length + ' 家（合计差 ' + w(badGap) + '）：' + bad.slice(0, 3).join('、')
              + (bad.length > 3 ? ' 等' : '')
            : '每家都对得上（期末 = 账上余额）'));
      } else {
        L.push('对账单：本月还没导（客户/供应商的对账单到手后导一次，账才和对方对得上）');
      }
    } catch (e) { }
    try {
      var g144 = stmtClearedGap(month);
      if (g144.rows.length) {
        L.push('对账单说本月收了 ' + w(g144.total) + '，其中 ' + g144.rows.length + ' 家账上还没记收款'
          + '（' + g144.rows.slice(0, 2).map(function (x) { return x.party; }).join('、') + '）');
      }
    } catch (e) { }

    /* 单据张数：代账要按张核对，给个总账 */
    var cnt = { income: 0, payable: 0, expense: 0, fund: 0 };
    Object.keys(cnt).forEach(function (k) {
      cnt[k] = (liveRows(k, month) || []).length;
    });
    L.push('本月单据：收入 ' + cnt.income + ' 张 · 应付 ' + cnt.payable + ' 张 · 报销 ' + cnt.expense + ' 张 · 资金 ' + cnt.fund + ' 张');
    L.push('（口径与月报包一致；税相关数字是系统按当前纳税人设置估的，以申报表为准）');
    return { label: mLabel(month), month: month, lines: L, text: L.join('\n') };
  }

  /* v118：月报包「经营摘要」表末尾要留一段话 —— 存档时只有表格，事后没人说得清当月结论。
     行结构放在 core 里，是为了 unit 能直接验（app 那边只负责塞进工作表）。 */
  function packDigestRows(month) {
    var d = digestText(month);
    var rows = [['一段话（可直接复制发微信 / 邮件）'],
      ['', '—— 以下为纯文本，与侧栏「发给老板的一段话」同一口径 ——']];
    d.lines.forEach(function (ln) { rows.push(['', ln]); });
    /* v147：存档里也要有「和对方对过账」的凭据 —— 月报包交出去以后，
       代账/老板翻的时候最先问的就是「这月和客户对上了吗」。 */
    try {
      var has = { receivable: false, payable: false };
      ['receivable', 'payable'].forEach(function (k) {
        has[k] = stmtLedger(k).some(function (x) { return x.month === month; });
      });
      if (has.receivable || has.payable) {
        rows.push([]);
        rows.push(['对账结论（与客户/供应商对过账的那段）']);
        ['receivable', 'payable'].forEach(function (k) {
          if (!has[k]) return;
          var tt = stmtLedgerText(k, { month: month });
          tt.lines.forEach(function (ln) { rows.push(['', ln]); });
        });
      }
    } catch (e) { }
    return { label: d.label, rows: rows, lines: d.lines };
  }

  function digestText(month, opt) {
    month = month || latestMonth();
    opt = opt || {};
    var one = onePager(month);
    var byK = {};
    (one.items || []).forEach(function (it) { byK[it.k] = it; });
    /* 万元口径：>= 1 万按「X.X 万」，否则按元。微信里没人想看 126000.00。 */
    function w(v) {
      var n = +v || 0, a = Math.abs(n);
      if (a >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
      return num(n, 0) + ' 元';
    }
    function wSigned(v) { var n = +v || 0; return (n > 0 ? '+' : (n < 0 ? '-' : '')) + w(Math.abs(n)); }
    var L = [];
    L.push('【' + (one.bookName || '财务工作台') + ' · ' + mLabel(month) + ' 经营小结】');

    var rev = byK.rev, net = byK.net;
    if (rev) L.push('收入 ' + w(rev.value) + '（' + rev.sub + '）');
    if (net) L.push('净利润 ' + w(net.value) + '（' + net.sub + '）');
    /* 现金自己拼：onePager 的 sub 是「期末余额 1,414,200 · 经营净额 +466,600」，
       微信里看这种七位数最费劲，这里统一换成万。 */
    var cf = cashFlow(month);
    L.push('现金：月末 ' + w(cf.end) + '，本月净增 ' + wSigned(cf.net) +
      (cf.opNet != null ? '（经营 ' + wSigned(cf.opNet) + '）' : ''));
    /* v117：环比上月（默认带，opt.compare===false 可关）。老板第二句问的就是这个。 */
    if (opt.compare !== false) {
      var cm = digestCompare(month);
      if (cm) {
        function chgTxt(r) {
          if (r.chg == null) return '上月为 0，不算变化率';
          /* +787% 这种在微信里读不出量级，超过 3 倍就换成「是上月的 N 倍」 */
          if (Math.abs(r.chg) >= 3) return '是上月的 ' + (1 + r.chg).toFixed(1).replace(/\.0$/, '') + ' 倍';
          return (r.chg >= 0 ? '+' : '') + pct(r.chg, 1);
        }
        function seg(label, r) {
          return label + ' ' + w(r.base) + ' → ' + w(r.cur) + '（' + chgTxt(r) + '）';
        }
        L.push('环比上月（' + cm.prevLabel + '）：' + seg('收入', cm.rev) + '；' +
          seg('净利润', cm.net) + '；' + seg('现金净增', cm.cashNet));
      }
    }

    /* 应收：总额 + 逾期 + 最该催的两家 —— 「谁欠着」是老板第一句会问的。 */
    var arRows = openBook('receivable', month);
    var arOpen = 0, arOd = 0, arList = [];
    arRows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      arOpen += v;
      var info = overdueInfo(r, month);
      if (!info.notDue && info.overdue > 0) {
        arOd += v;
        /* partyOf 有时返回「客户 / 摘要」的拼串，微信里只要客户名 */
        arList.push({ party: String(r.customer || String(r.title || '').split(' / ')[0] || partyOf('receivable', r) || '（没写客户）'), amt: v, days: info.overdue });
      }
    });
    if (arOpen > 0.005) {
      var line = '应收未收 ' + w(arOpen);
      if (arOd > 0.005) line += '，其中逾期 ' + w(arOd) + '（' + arList.length + ' 家）';
      L.push(line);
      arList.sort(function (a, b) { return b.amt - a.amt || b.days - a.days; });
      if (arList.length) {
        L.push('  最该催：' + arList.slice(0, 2).map(function (x) {
          return x.party + ' ' + w(x.amt) + '（逾期 ' + x.days + ' 天）';
        }).join('、'));
      }
    } else {
      L.push('应收：本月没有未收的单');
    }

    /* 应付：总额 + 7 天内到期 —— 「这周要付多少」是第二句。 */
    var apRows = openBook('payable', month);
    var apOpen = 0, apSoon = 0, apSoonN = 0;
    apRows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      apOpen += v;
      var info2 = overdueInfo(r, month);
      if (!info2.notDue && info2.leftDays > 0 && info2.leftDays <= 7) { apSoon += v; apSoonN++; }
    });
    if (apOpen > 0.005) {
      L.push('应付未付 ' + w(apOpen) + (apSoon > 0.005 ? '，7 天内到期 ' + w(apSoon) + '（' + apSoonN + ' 笔）' : ''));
    }

    /* v119：预算执行是老板必问的第三句「花超了没有」。
       只有真配了预算才出这一行 —— 没预算的小公司看到「执行率 0%」只会以为系统坏了。 */
    try {
      var al = budgetAlert(month);
      if (al && al.count > 0 && al.rate != null) {
        var overTxt = al.overCount
          ? ('超支 ' + al.overCount + ' 项、超 ' + w(al.over.reduce(function (a, x) { return a + Math.max(0, (x.actual || 0) - (x.budget || 0)); }, 0)))
          : '没有超支';
        L.push('预算：整体执行 ' + pct(al.rate, 1) + '（' + al.count + ' 个预算项，' + overTxt + '）');
      }
    } catch (e) { }

    var vs = (one.verdicts || []).map(function (v) { return v.text; }).filter(Boolean);
    if (vs.length) {
      L.push('要你决定：');
      vs.slice(0, 3).forEach(function (t, i) { L.push('  ' + (i + 1) + '. ' + t); });
      if (vs.length > 3) L.push('  …另有 ' + (vs.length - 3) + ' 条，见月报包');
    } else {
      L.push('要你决定：本月没有需要你拍板的事');
    }
    L.push('（口径与月报包一致；金额为不含税，四舍五入到万位；环比以上月为基数）');
    return { month: month, label: mLabel(month), bookName: one.bookName || '', text: L.join('\n'), lines: L };
  }

  function onePager(month) {
    month = month || latestMonth();
    var f = monthFigures(month);
    // v175：真上个月。以前用 mShift，账套首月会被夹回本月 → 拿本月比自己，环比恒 0%
    var prev = monthFigures(mShiftRaw(month, -1));
    var lyM = String(+month.slice(0, 4) - 1) + month.slice(4);
    var ly = MONTHS.indexOf(lyM) >= 0 ? monthFigures(lyM) : null;
    var cf = cashFlow(month);
    var ob = ownerBudget(month);
    var cs = costStdCompare(month);
    var rc = reconcileCached(month);

    function openAgg(kind) {
      var rows = openBook(kind, month), amt = 0, od = 0, odN = 0, maxDays = 0, soon = 0, soonN = 0, noDue = 0;
      rows.forEach(function (r) {
        var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
        if (v <= 0.005) return;
        amt += v;
        if (!r.dueDate) noDue++;
        var info = overdueInfo(r, month);
        if (!info.notDue && info.overdue > 0) {
          od += v; odN++;
          if (info.overdue > maxDays) maxDays = info.overdue;
        } else if (info.leftDays > 0 && info.leftDays <= 7) { soon += v; soonN++; }
      });
      return {
        amt: r2(amt), overdue: r2(od), overdueCount: odN, maxDays: maxDays,
        soon: r2(soon), soonCount: soonN, noDue: noDue, count: rows.length
      };
    }
    var ar = openAgg('receivable'), ap = openAgg('payable');

    function chg(cur, base) {
      if (base == null || Math.abs(+base || 0) < 0.005) return null;
      return (cur - base) / Math.abs(base);
    }
    function chgTxt(r, word) {
      if (r == null) return (word || '环比') + ' 无基数';
      return (word || '环比') + (r >= 0 ? ' +' : ' ') + pct(r, 1);
    }

    var netRate = f.rev ? f.netProfit / f.rev : null;
    var arOdRate = ar.amt ? ar.overdue / ar.amt : null;
    var revChg = chg(f.rev, prev.rev), revYoy = ly ? chg(f.rev, ly.rev) : null;
    var netChg = chg(f.netProfit, prev.netProfit), netYoy = ly ? chg(f.netProfit, ly.netProfit) : null;

    var items = [];
    items.push({
      k: 'rev', label: '营业收入', value: f.rev, unit: 'money',
      sub: chgTxt(revChg) + (revYoy == null ? '' : ' · 同比 ' + (revYoy >= 0 ? '+' : '') + pct(revYoy, 1)),
      tone: revChg == null ? 'info' : (revChg < -0.1 ? 'warn' : 'ok')
    });
    items.push({
      k: 'net', label: '净利润', value: f.netProfit, unit: 'money',
      sub: (netRate == null ? '无收入' : '净利率 ' + pct(netRate, 1)) + (netYoy == null ? '' : ' · 同比 ' + (netYoy >= 0 ? '+' : '') + pct(netYoy, 1)),
      tone: f.netProfit < 0 ? 'bad' : (netRate != null && netRate < 0.05 ? 'warn' : 'ok')
    });
    items.push({
      k: 'cash', label: '现金净额', value: cf.net, unit: 'money',
      sub: '期末余额 ' + num(cf.end, 0) + ' · 经营净额 ' + signed(cf.opNet, 0),
      tone: cf.net < 0 ? 'warn' : 'ok'
    });
    items.push({
      k: 'ar', label: '应收未收', value: ar.amt, unit: 'money',
      sub: (ar.overdueCount ? ('其中逾期 ' + num(ar.overdue, 0) + '（' + pct(arOdRate, 1) + ' · ' + ar.overdueCount + ' 笔 · 最长 ' + ar.maxDays + ' 天）') : (ar.amt > 0 ? '全部在信用期内' : '没有未收款项')) +
        (ar.noDue ? ' · ' + ar.noDue + ' 笔未填约定回款日（按开票日算）' : ''),
      tone: ar.overdueCount ? (arOdRate > 0.3 ? 'bad' : 'warn') : 'ok'
    });
    items.push({
      k: 'ap', label: '应付未付', value: ap.amt, unit: 'money',
      sub: (ap.overdueCount ? ('其中已逾期 ' + num(ap.overdue, 0) + ' · ' + ap.overdueCount + ' 笔') : (ap.soonCount ? (ap.soonCount + ' 笔 ' + num(ap.soon, 0) + ' 将在 7 天内到期') : (ap.amt > 0 ? '都在 7 天以上' : '没有未付款项'))) +
        (ap.noDue ? ' · ' + ap.noDue + ' 笔未填约定付款日' : ''),
      tone: ap.overdueCount ? 'warn' : 'ok'
    });
    items.push({
      k: 'budget', label: '预算执行率', value: ob.rate == null ? null : Math.round(ob.rate * 1000) / 10, unit: 'pct',
      sub: ob.count ? (ob.count + ' 个部门 · ' + (ob.overCount ? ob.overCount + ' 个超支' : '没有超支') + (ob.noBudget ? ' · ' + ob.noBudget + ' 个有支出没预算' : '')) : '本月没下达预算',
      tone: ob.overCount ? 'bad' : (ob.rate != null && ob.rate > 0.9 ? 'warn' : 'ok')
    });
    items.push({
      k: 'cost', label: '成本对标准', value: cs.rate == null ? null : cs.rate, unit: 'pct',
      sub: cs.standard == null ? '没有标准成本可比' : ('实际 ' + num(cs.actual, 0) + ' / 标准 ' + num(cs.standard, 0) + ' · 差异 ' + signed(cs.variance, 0)),
      tone: cs.rate == null ? 'info' : (Math.abs(cs.rate) > 5 ? 'warn' : 'ok')
    });
    items.push({
      k: 'check', label: '数据勾稽', value: rc.failedCross || 0, unit: 'count',
      sub: (rc.failedCross ? (rc.failedCross + ' 项不通过，报表可信度打折') : '全部通过'),
      tone: rc.failedCross ? 'bad' : 'ok'
    });

    // —— 一句话判断：只写「需要你决定的那件事」，不写「一切正常」这种废话
    var verdicts = [];
    if (f.netProfit < 0) {
      verdicts.push({ tone: 'bad', text: '本月亏损 ' + num(Math.abs(f.netProfit), 0) + ' 元（净利率 ' + pct(netRate, 1) + '），先看是收入掉了还是成本费用顶上去了。' });
    } else if (netRate != null && netRate < 0.05) {
      verdicts.push({ tone: 'warn', text: '净利率只有 ' + pct(netRate, 1) + '，利润薄：毛利率 ' + pct(f.rev ? f.grossProfit / f.rev : 0, 1) + '，三项费用吃掉 ' + pct(f.rev ? f.expense / f.rev : 0, 1) + '。' });
    } else {
      verdicts.push({ tone: 'ok', text: '本月盈利 ' + num(f.netProfit, 0) + ' 元，净利率 ' + pct(netRate, 1) + '。' });
    }
    if (cf.net < 0) {
      verdicts.push({ tone: 'warn', text: '现金净流出 ' + num(Math.abs(cf.net), 0) + ' 元，期末还有 ' + num(cf.end, 0) + '；账上有利润但没钱，通常是回款慢了或备货压着。' });
    }
    if (ar.overdueCount) {
      verdicts.push({
        tone: arOdRate > 0.3 ? 'bad' : 'warn',
        text: ar.overdueCount + ' 笔应收逾期、合计 ' + num(ar.overdue, 0) + ' 元，占未收 ' + pct(arOdRate, 1) + '，最长逾期 ' + ar.maxDays + ' 天' + (arOdRate > 0.3 ? ' —— 超过三成，该催了。' : '。')
      });
    }
    if (ap.overdueCount) {
      verdicts.push({ tone: 'warn', text: '自己也有 ' + ap.overdueCount + ' 笔应付逾期、' + num(ap.overdue, 0) + ' 元没付，注意供应商关系。' });
    }
    if (ob.overCount) {
      verdicts.push({ tone: 'bad', text: ob.overCount + ' 个部门预算超支（整体执行率 ' + pct(ob.rate, 1) + '），报表 → 预算执行可看是哪个部门、哪个科目。' });
    } else if (ob.noBudget) {
      verdicts.push({ tone: 'warn', text: '整体执行率 ' + pct(ob.rate, 1) + '，但还有 ' + ob.noBudget + ' 个部门只有支出、没有预算 —— 这部分不在任何额度里。' });
    }
    if (cs.rate != null && Math.abs(cs.rate) > 5) {
      verdicts.push({
        tone: 'warn',
        text: '成本比标准' + (cs.rate > 0 ? '高' : '低') + ' ' + pct(Math.abs(cs.rate), 1) + '（' + signed(cs.variance, 0) + '）' +
          (cs.rate > 0 ? '，先看是不是料涨价或用料超了。' : '，省得太多也要确认成本有没有少归集。')
      });
    }
    if (rc.failedCross) {
      verdicts.push({ tone: 'bad', text: '有 ' + rc.failedCross + ' 项勾稽不通过，先修数据再看经营结论。' });
    }

    var order = { bad: 0, warn: 1, ok: 2, info: 3 };
    var worst = 'ok';
    items.concat(verdicts).forEach(function (x) {
      if (order[x.tone] < order[worst]) worst = x.tone;
    });

    // v39：顶部那句话要放最严重的，不能总是「本月盈利」——按严重度稳定排序
    var RANK_V = { bad: 0, warn: 1, ok: 2, info: 3 };
    verdicts.sort(function (a, b) {
      return (RANK_V[a.tone] == null ? 9 : RANK_V[a.tone]) - (RANK_V[b.tone] == null ? 9 : RANK_V[b.tone]);
    });

    return {
      month: month, label: mLabel(month),
      bookName: (db.settings && db.settings.bookName) || '财务工作台',
      rev: f.rev, netProfit: f.netProfit, netRate: netRate,
      items: items, verdicts: verdicts, worst: worst
    };
  }

  /* ================= v40：去年同期对比（支持本季 / 本年累计） =================
     v39 只做了单月。累计数的「去年同期」不能拿单月数糊弄：预算基数要按月数放大，
     实际也要取去年同区间的合计，否则「本季 59%」会被拿去跟「去年 8 月 80%」比。 */
  function ownerBudgetYoYRange(from, to) {
    var ms = periodMonths(from, to);
    var nMonths = ms.length;
    /* v175：去年同期必须用不夹账期的移位 —— 2027 年的「去年同期」若被夹到账套首月，
       会把 2026-11 当成去年同期，同比变成拿一年比一个月。 */
    var lyFrom = mShiftRaw(from, -12), lyTo = mShiftRaw(to, -12);
    var lyMs = periodMonths(lyFrom, lyTo);
    var hasLy = MONTHS.indexOf(lyFrom) >= 0 && MONTHS.indexOf(lyTo) >= 0;
    var cur = ownerBudgetRange(from, to);
    var ly = hasLy ? ownerBudgetRange(lyFrom, lyTo) : null;
    var map = {}, order = [];
    function slot(name) {
      if (!map[name]) {
        map[name] = {
          name: name, budgetCur: 0, budgetLy: 0, actualCur: 0, actualLy: 0,
          costCur: 0, costLy: 0, rateCur: null, rateLy: null,
          deltaBudget: null, deltaActual: null, deltaRate: null, status: '共同'
        };
        order.push(name);
      }
      return map[name];
    }
    (cur.list || []).forEach(function (x) {
      var o = slot(x.name);
      o.budgetCur = r2(x.budget || 0); o.actualCur = r2(x.actual || 0);
      o.costCur = r2(x.cost == null ? 0 : x.cost);
      o.rateCur = x.rate == null ? null : Math.round(x.rate * 1000) / 1000;
      o._inCur = true;
    });
    if (ly) {
      (ly.list || []).forEach(function (x) {
        var o = slot(x.name);
        o.budgetLy = r2(x.budget || 0); o.actualLy = r2(x.actual || 0);
        o.costLy = r2(x.cost == null ? 0 : x.cost);
        o.rateLy = x.rate == null ? null : Math.round(x.rate * 1000) / 1000;
        o._inLy = true;
      });
    }
    var totalB = 0, totalBLy = 0, totalA = 0, totalALy = 0, overCur = 0, overLy = 0, noB = 0;
    order.forEach(function (nm) {
      var o = map[nm];
      if (o._inCur && !o._inLy) o.status = '仅今年';
      else if (!o._inCur && o._inLy) o.status = '仅去年';
      if (o.budgetCur > 0) o.deltaBudget = r2(o.budgetCur - o.budgetLy);
      if (o._inCur || o._inLy) o.deltaActual = r2(o.actualCur - o.actualLy);
      if (o.rateCur != null && o.rateLy != null) o.deltaRate = Math.round((o.rateCur - o.rateLy) * 1000) / 1000;
      delete o._inCur; delete o._inLy;
      totalB += o.budgetCur; totalBLy += o.budgetLy;
      totalA += o.actualCur; totalALy += o.actualLy;
      if (o.rateCur != null && o.rateCur > 1.0001) overCur++;
      if (o.rateLy != null && o.rateLy > 1.0001) overLy++;
      if (!o.budgetCur && o.actualCur) noB++;
    });
    order.sort(function (a, b) { return Math.abs(map[b].actualCur) - Math.abs(map[a].actualCur); });
    var rows = order.map(function (k) { return map[k]; });
    var rateCur = totalB ? Math.round((totalA / totalB) * 1000) / 1000 : null;
    var rateLy = totalBLy ? Math.round((totalALy / totalBLy) * 1000) / 1000 : null;
    return {
      month: (from === to ? to : null), range: true, from: from, to: to,
      lyFrom: lyFrom, lyTo: lyTo, lyMonth: (from === to ? lyFrom : null),
      nMonths: nMonths, lyMonths: lyMs.length, hasLy: hasLy,
      rows: rows, count: rows.length,
      rate: rateCur, rateLy: rateLy,
      deltaRate: (rateCur != null && rateLy != null) ? Math.round((rateCur - rateLy) * 1000) / 1000 : null,
      budget: r2(totalB), budgetLy: r2(totalBLy),
      actual: r2(totalA), actualLy: r2(totalALy),
      overCount: overCur, overCountLy: overLy, noBudget: noB
    };
  }

  /* ================= v40：经营摘要按维度切（部门 / 往来单位） =================
     全公司口径回答不了「哪个客户拖累了现金流」。这里给两张按主体的表：
     - owner：直接复用 ownerBudget（预算 / 预算口径实际 / 部门成本 / 部门费用）+ 负责人
     - party：按应收未结 / 逾期 / 本月回款 / 本月收入归集，按未结金额倒序
     口径与 onePager、openBook、ownerBudget 完全一致，不新造算法。 */
  function dimSummary(month, kind) {
    month = month || latestMonth();
    kind = (kind === 'owner') ? 'owner' : 'party';
    if (kind === 'owner') {
      var ob = ownerBudget(month);
      var rowsO = (ob.list || []).map(function (x) {
        return {
          name: x.name, head: ownerHead(x.name),
          budget: x.budget, actual: x.actual, rate: x.rate, over: !!x.over,
          cost: x.cost, expense: x.expense, spend: x.spend, items: x.items
        };
      });
      return {
        month: month, kind: 'owner', rows: rowsO, count: rowsO.length,
        totals: {
          budget: ob.totalBudget, actual: ob.totalActual, cost: ob.totalCost,
          expense: ob.totalExpense, rate: ob.rate, overCount: ob.overCount, noBudget: ob.noBudget
        }
      };
    }
    var agg = {}, list = [];
    function slot(name) {
      var nm = name || '未指定往来单位';
      if (!agg[nm]) {
        agg[nm] = {
          name: nm, arOpen: 0, arCount: 0, arOverdue: 0, ovCount: 0, maxDays: 0,
          cashIn: 0, rev: 0, share: null, avgLeft: null
        };
        list.push(agg[nm]);
      }
      return agg[nm];
    }
    openBook('receivable', month).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var x = slot(partyOf(r));
      x.arOpen += v; x.arCount++;
      var info = overdueInfo(r, month);
      if (!info.notDue && info.overdue > 0) {
        x.arOverdue += v; x.ovCount++;
        if (info.overdue > x.maxDays) x.maxDays = info.overdue;
      }
    });
    liveRows('collect', month).forEach(function (r) { slot(partyOf(r)).cashIn += (+r.amount || 0); });
    liveRows('income', month).forEach(function (r) { slot(partyOf(r)).rev += (+r.amount || 0); });
    var tAr = 0, tOd = 0, tCash = 0, tRev = 0, tOvN = 0;
    list.forEach(function (x) {
      x.arOpen = r2(x.arOpen); x.arOverdue = r2(x.arOverdue);
      x.cashIn = r2(x.cashIn); x.rev = r2(x.rev);
      x.avgLeft = x.arCount ? Math.round((x.arOpen / x.arCount) * 100) / 100 : null;
      tAr += x.arOpen; tOd += x.arOverdue; tCash += x.cashIn; tRev += x.rev; tOvN += x.ovCount;
    });
    list.forEach(function (x) { x.share = tAr ? Math.round((x.arOpen / tAr) * 1000) / 1000 : null; });
    list.sort(function (a, b) { return b.arOpen - a.arOpen; });
    return {
      month: month, kind: 'party', rows: list, count: list.length,
      totals: { arOpen: r2(tAr), arOverdue: r2(tOd), cashIn: r2(tCash), rev: r2(tRev), ovCount: tOvN }
    };
  }

  /* ================= v39：去年同期对比（责任预算） =================
     单看「本月执行率 107%」没意义 —— 去年同月是 88% 还是 120%？
     这里逐部门给 本月 / 去年同月 的预算、实际、执行率与差值，只列有数的部门。 */
  function ownerBudgetYoY(month) {
    month = month || latestMonth();
    var lyM = String(+month.slice(0, 4) - 1) + month.slice(4);
    var cur = ownerBudget(month);
    var hasLy = MONTHS.indexOf(lyM) >= 0;
    var ly = hasLy ? ownerBudget(lyM) : { list: [], count: 0, rate: null, totalBudget: 0, totalActual: 0 };
    var map = {};
    function put(src, tag) {
      (src.list || []).forEach(function (x) {
        var o = map[x.name] || (map[x.name] = { name: x.name });
        o['budget' + tag] = r2(+x.budget || 0);
        o['actual' + tag] = r2(+x.actual || 0);
        o['cost' + tag] = r2(+x.cost || 0);
        o['expense' + tag] = r2(+x.expense || 0);
        o['rate' + tag] = (x.rate == null ? null : x.rate);
      });
    }
    put(ly, 'Ly');
    put(cur, 'Cur');
    var rows = Object.keys(map).map(function (k) {
      var x = map[k];
      x.status = (x.budgetCur != null && x.budgetLy != null) ? '共同' : (x.budgetCur == null ? '仅去年' : '仅今年');
      x.deltaBudget = (x.budgetCur != null && x.budgetLy != null) ? r2(x.budgetCur - x.budgetLy) : null;
      x.deltaActual = (x.actualCur != null && x.actualLy != null) ? r2(x.actualCur - x.actualLy) : null;
      x.deltaRate = (x.rateCur != null && x.rateLy != null) ? (x.rateCur - x.rateLy) : null;
      return x;
    });
    rows.sort(function (a, b) {
      var av = a.actualCur == null ? -1e18 : Math.abs(a.actualCur);
      var bv = b.actualCur == null ? -1e18 : Math.abs(b.actualCur);
      return bv - av;
    });
    return {
      month: month, lyMonth: lyM, hasLy: hasLy,
      rows: rows, count: rows.length,
      rate: cur.rate, rateLy: ly.rate,
      deltaRate: (cur.rate != null && ly.rate != null) ? (cur.rate - ly.rate) : null,
      budget: cur.totalBudget, budgetLy: ly.totalBudget,
      actual: cur.totalActual, actualLy: ly.totalActual,
      overCount: cur.overCount, overCountLy: ly.overCount || 0,
      noBudget: cur.noBudget
    };
  }

  /* ================= v39：部门负责人 =================
     部门名是自由文本，之前只有名字没有「归谁管」。多一个部门 → 负责人的映射，
     存在 db.ownerHeads（跟着账套走），责任预算表与部门下钻都能看到。 */
  function ownerHeads() {
    return Object.assign({}, (db && db.ownerHeads) || {});
  }
  function ownerHead(name) {
    var h = (db && db.ownerHeads) || {};
    return h[name] || '';
  }
  function setOwnerHead(name, head) {
    if (!name) return false;
    if (!db.ownerHeads || typeof db.ownerHeads !== 'object') db.ownerHeads = {};
    var v = String(head == null ? '' : head).trim().slice(0, 20);
    if (v) db.ownerHeads[name] = v;
    else delete db.ownerHeads[name];
    logAudit('ownerHead', null, null, { name: name, head: v });
    save(true);
    return true;
  }
