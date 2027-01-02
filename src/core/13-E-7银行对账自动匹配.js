  /* ---------- v42：今天该做什么 / 预算余额护栏 / 客户标签 ---------- */

  /* A1：录费用或预算时，按「预算科目 / 维度」找对应的预算行，算出还剩多少。
     匹配口径与 budgetAutoActual 一致：把 word 去掉「费用/支出/成本」后缀，再去对应
     预算行的「维度 + 科目」里找。找不到就老实地返回 hit:false，不编一个 0。 */
  function budgetLookup(word, month) {
    var w = normParty(String(word == null ? '' : word).replace(/费用|支出|成本/g, ''));
    if (!w) return { hit: false, word: String(word || '') };
    var a = budgetAlert(month || latestMonth());
    for (var i = 0; i < a.list.length; i++) {
      var x = a.list[i];
      var tag = normParty(String(x.dim || '') + '|' + String(x.title || ''));
      if (tag.indexOf(w) >= 0) {
        return {
          hit: true, word: String(word || ''), title: x.title, dim: x.dim, owner: x.owner,
          budget: x.budget, actual: x.actual, rate: x.rate, over: !!x.over,
          left: r2(x.budget - x.actual)
        };
      }
    }
    return { hit: false, word: String(word || '') };
  }

  /* B1：总览顶部「今天」条 —— 一个人打开系统最该先看到的三件事。
     口径与应收/应付模块完全一致（都用 openBook + overdueInfo），不另算一套。 */
  function todayLine(month) {
    var m = month || latestMonth();
    var arOv = 0, arN = 0, maxD = 0;
    openBook('receivable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      var info = overdueInfo(r, m);
      if (info.notDue || !(info.overdue > 0)) return;
      arOv += v; arN++;
      if (info.overdue > maxD) maxD = info.overdue;
    });
    var apSoon = 0, apN = 0;
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      var info = overdueInfo(r, m);
      if (!info.valid) return;
      if (info.overdue > 0 || (info.notDue && info.leftDays <= 7)) { apSoon += v; apN++; }
    });
    // v47：本月还没挂到单据上的收付（今天条与待办都要用）
    var uncN = 0, uncAmt = 0;
    try {
      unclaimedFlows(m, '').forEach(function (f) {
        var l = +f.left || 0;
        if (l > 0.005) { uncN++; uncAmt += l; }
      });
    } catch (e) { uncN = 0; uncAmt = 0; }
    return {
      month: m, label: mLabel(m),
      arOverdue: r2(arOv), arOverdueCount: arN, arMaxDays: maxD,
      apSoon: r2(apSoon), apSoonCount: apN,
      unclaimed: r2(uncAmt), unclaimedCount: uncN,
      promise: r2((function () { try { return promiseList(m).brokenAmount; } catch (e) { return 0; } })()),
      promiseCount: (function () { try { return promiseList(m).broken; } catch (e) { return 0; } })(),
      chase: r2((function () { try { return chaseList(m).amount; } catch (e) { return 0; } })()),
      chaseCount: (function () { try { return chaseList(m).count; } catch (e) { return 0; } })(),
      chaseNever: (function () { try { return chaseList(m).never; } catch (e) { return 0; } })(),
      payOverdue: (function () { try { return payList(m).overdue; } catch (e) { return 0; } })(),
      payOverdueAmount: r2((function () { try { return payList(m).overdueAmount; } catch (e) { return 0; } })()),
      payListCount: (function () { try { return payList(m).count; } catch (e) { return 0; } })(),
      /* v286：客户信用额度超限（已有额度且应收未结 > 额度） */
      creditCount: (function () { try { return creditSummary(m).count; } catch (e) { return 0; } })(),
      creditOverCount: (function () { try { return creditSummary(m).overCount; } catch (e) { return 0; } })(),
      creditOverAmount: r2((function () { try { return creditSummary(m).overAmt; } catch (e) { return 0; } })()),
      closed: isClosed(m)
    };
  }

  /* v69：收入 / 应付按来源拆开 —— 对账单导入的（src === 'statement'）与手工录的各多少 */
  function srcSplit(k, month) {
    var stmt = 0, manual = 0, nStmt = 0, nManual = 0;
    monthly(k, month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      var a = Math.abs(+r.amount || 0);
      if (r.src === 'statement' || r.src === 'stmtOpen') { stmt = r2(stmt + a); nStmt++; }
      else { manual = r2(manual + a); nManual++; }
    });
    return { stmt: stmt, manual: manual, nStmt: nStmt, nManual: nManual };
  }
  /* v69：每个银行账户到本月底的余额（期初现金 + 累计净流入）。
     老账套没有 account 字段的一律归「基本户」。 */
  function accountBalance(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var map = {};
    (db.records.fund || []).forEach(function (r) {
      if (!live(r)) return;
      var d = String(r.date || '').slice(0, 7);
      if (!d || d > m) return;
      var acc = String(r.account || '').trim() || '基本户';
      var o = map[acc] || (map[acc] = { account: acc, inAmt: 0, outAmt: 0, net: 0, count: 0 });
      var a = Math.abs(+r.amount || 0);
      if (flowDirOf(r) === 'out') o.outAmt = r2(o.outAmt + a); else o.inAmt = r2(o.inAmt + a);
      o.count++;
    });
    var rows = Object.keys(map).map(function (k) {
      var o = map[k]; o.net = r2(o.inAmt - o.outAmt); return o;
    }).sort(function (a, b) { return b.net - a.net; });
    var total = r2(rows.reduce(function (a, x) { return a + x.net; }, 0));
    return { month: m, rows: rows, total: total, count: rows.length, opCash: +((db.opening || {}).cash) || 0 };
  }
  /* v69：票面 × 税率 与手填税额对不上就报出来。税率没填或税额没填的不算错。 */
  function invoiceTaxCheck(r) {
    var amt = +r.amount || 0;
    var pr = parseRate(r.taxRate);
    if (pr.kind === 'none') return null;
    var rate = pr.rate;
    if (r.taxAmt == null || String(r.taxAmt) === '') return null;
    if (!(Math.abs(amt) > 0.005)) return null;
    var expect = r2(amt * rate);
    var diff = r2((+r.taxAmt || 0) - expect);
    if (Math.abs(diff) <= 0.05) return null;
    return { expect: expect, diff: diff, rate: rate };
  }
  /* v69：季度所得税参考（小微企业默认 5%，可在设置里改成 25%）。
     只给参考数，不自动计提 —— 是否享受小微优惠要看全年应纳税所得额。 */
  function citHint(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var q = quarterRange(m);
    var rate = (db.settings && +db.settings.citRate);
    if (!isFinite(rate) || rate <= 0 || rate > 1) rate = 0.05;
    var f = null;
    try { f = incomeStatementRange(q.from, q.to); } catch (e) { f = null; }
    // v204：所得税的基数是利润总额，不是净利。用净利会把已计提的所得税又扣一遍；
    // 界面上这一行本来就写着「利润总额」，口径得跟标签对上。
    var profit = f ? (+f.profitTotal || 0) : 0;
    var tax = r2(Math.max(0, profit) * rate);
    var paid = 0;
    // v207：① 这张卡叫「本季所得税参考」，但以前只数了本月一个月的税单，跨月缴的就看不见 →
    // 改成数整个季度三个月；② 上缴税单本身是已缴的所得税，算进已缴；③ 计提单带 paid 的也照旧算。
    var qa = q.from.slice(0, 7), qb = q.to.slice(0, 7);
    MONTHS.forEach(function (mm) {
      if (mm < qa || mm > qb) return;
      monthly('tax', mm).forEach(function (r) {
        if (!live(r) || r.status === '已作废') return;
        if (taxKind(String(r.taxType || r.dim || '')) !== 'cit') return;
        if (String(r.isRemit || '') === '上缴') {
          var pa = (r.taxAmt != null && r.taxAmt !== '') ? +r.taxAmt : +r.amount;
          if (isFinite(pa)) paid = r2(paid + Math.abs(pa));
          return;
        }
        paid = r2(paid + Math.abs(+r.paid || 0));
      });
    });
    return { month: m, quarter: q.name, from: q.from, to: q.to, profit: r2(profit), rate: rate, tax: tax, paid: paid, unpaid: r2(tax - paid), hasProfit: Math.abs(profit) > 0.005 };
  }
  /* ---------- v84：简易税负（按你实际的纳税身份算，不套别人的口径） ----------
     小工厂多半是小规模纳税人：增值税按征收率（1% / 3% / 免税）算；
     v281：小规模按季申报，免征线是「季度不含税销售额 ≤ 30 万」，原来这里按月 10 万判，
     和 vatSummary 一起错（vatSummary 已改成按季，这里同步）。
     所得税要么查账（利润 × 税率），要么核定（收入 × 应税所得率 × 税率）。
     两种口径差一倍是常事，不能替用户默认 —— 所以给选择器，选了就记住。 */
  function taxProfile() {
    var st = db.settings || {};
    var levy = +st.vatLevy;
    if (!isFinite(levy) || levy < 0 || levy > 0.13) levy = 0.01;
    var deemed = +st.deemedRate;
    if (!isFinite(deemed) || deemed <= 0 || deemed > 1) deemed = 0.1;
    var cit = +st.citRate;
    if (!isFinite(cit) || cit <= 0 || cit > 1) cit = 0.05;
    /* v291：附加税率走 effectiveSurtaxRate()，开了「六税两费减半」就自动折半 */
    var sur = effectiveSurtaxRate();
    var fq = +st.vatFreeQuarterly;
    if (!isFinite(fq) || fq <= 0) fq = 300000;
    return {
      taxpayer: st.taxpayer === 'general' ? 'general' : 'small',
      levy: levy, mode: st.citMode === 'deemed' ? 'deemed' : 'audit',
      deemedRate: deemed, citRate: cit, surtaxRate: sur,
      vatFreeQuarterly: fq,
      vatFreeMonthly: 100000,  // 保留：月 10 万是小规模另一种可选口径（月报时用）
      filingFreq: (typeof _vatFreq === 'function') ? _vatFreq(st) : 'quarterly'
    };
  }
  function taxSimple(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var p = taxProfile();
    // v204：增值税的小规模免税线、核定征收的应税基数都只认「营业收入」——
    // 用 total('income') 会把政府补助、投资收益也当销售额，税和免税判断都虚高。
    var rev = r2(bizRev(m));
    var f = incomeStatementRange(m + '-01', m + '-31');
    // v204：查账征收按「利润总额」算，净利已经扣过所得税，不能再当税基。
    var profit = r2(+f.profitTotal || 0);
    var vat = 0, surtax = 0, exempt = false, salesEx = rev, vs = null;
    if (p.taxpayer === 'general') {
      vs = vatSummary(m);
      /* v256：先抵以前月份没抵完的留抵，再算本月应交与附加税 */
      var creditIn = (typeof vatCreditBefore === 'function') ? vatCreditBefore(m) : 0;
      vat = r2(Math.max(0, (+vs.payable || 0) - creditIn));
      surtax = r2(vat * p.surtaxRate);
    } else {
      salesEx = p.levy > 0 ? r2(rev / (1 + p.levy)) : rev;
      /* v281：免征线按申报期（季度）判定 —— 小规模季度申报，季度销售额 ≤ 30 万免征。
         按月判会漏：1 月 12 万 + 2/3 月 0（季度 12 万）本应全免，却被算成 1200 的税。 */
      /* v281：申报期可选 —— 按月报的免征线是「月 ≤ 10 万」，按季报的才是「季 ≤ 30 万」，
         必须和 vatSummary 用同一个 frequency，否则同一账套两处税率结论会打架。 */
      var _freq = (typeof _vatFreq === 'function') ? _vatFreq(db.settings || {}) : 'quarterly';
      var basisSales = salesEx, thr = p.vatFreeQuarterly;
      if (_freq === 'monthly') { thr = p.vatFreeMonthly; }
      else {
        try {
          var _y = m.slice(0, 4), _mo = +m.slice(5, 7);
          var _qs = Math.floor((_mo - 1) / 3) * 3 + 1;
          basisSales = 0;
          for (var _i = 0; _i < 3; _i++) {
            var _mm = _y + '-' + pad2(_qs + _i);
            var _rv = r2(bizRev(_mm));
            basisSales = r2(basisSales + (p.levy > 0 ? r2(_rv / (1 + p.levy)) : _rv));
          }
        } catch (e) { basisSales = salesEx; }
      }
      exempt = p.levy > 0 && basisSales > 0 && basisSales <= thr;
      vat = exempt ? 0 : r2(salesEx * p.levy);
      surtax = r2(vat * p.surtaxRate);
    }
    var citBase = p.mode === 'deemed' ? r2(Math.max(0, salesEx) * p.deemedRate) : profit;
    var cit = r2(Math.max(0, citBase) * p.citRate);
    return {
      month: m, profile: p, rev: rev, salesEx: r2(salesEx),
      vat: vat, surtax: surtax, cit: cit, citBase: r2(citBase),
      total: r2(vat + surtax + cit), exempt: exempt, profit: profit, vs: vs
    };
  }
  /* v69：本年累计的销项 / 进项 / 应交（发票页头部用） */
  function vatYtd(month) {
    var m = monthKey(month || latestMonth());   // v176：归一口径收口到 monthKey
    var y = m.slice(0, 4);
    var outTax = 0, inTax = 0;
    MONTHS.forEach(function (mm) {
      if (mm.slice(0, 4) !== y || mm > m) return;
      var v = vatSummary(mm);
      outTax = r2(outTax + v.outTax);
      inTax = r2(inTax + v.inTax);
    });
    return { year: y, outTax: outTax, inTax: inTax, payable: r2(outTax - inTax) };
  }

  /* v69：往来单位的开票资料（税号 / 地址 / 开户行）。存在 db.partyInfo，按归一后的名字索引，
     不动历史记录 —— 没填也能正常开票，只是开票时要另翻本子。 */
  function partyInfoMap() {
    /* v286：读的时候不要顺手建空对象 —— 否则光是读一次（今天条算信用额度）就会让
       主账套的 meta 分片多出 "partyInfo":{}，多账套隔离的逐字节比对当场破。建对象只在 setPartyInfo 里做。 */
    return (db.partyInfo && typeof db.partyInfo === 'object') ? db.partyInfo : {};
  }
  function partyInfoOf(name) {
    var n = normParty(name);
    var o = partyInfoMap()[n] || {};
    return {
      name: n, taxNo: o.taxNo || '', addr: o.addr || '', bank: o.bank || '',
      // v70：这家默认按几个点开票（对账单导入时用来拆价税）
      taxRate: (isFinite(+o.taxRate) && +o.taxRate > 0 && +o.taxRate <= 100) ? +o.taxRate : 0,
      // v286：客户信用额度（元）。只有「客户」（应收侧）用；0 / 未填 = 不设限
      creditLimit: (isFinite(+o.creditLimit) && +o.creditLimit > 0) ? +o.creditLimit : 0,
      has: !!(o.taxNo || o.addr || o.bank || o.taxRate || o.creditLimit)
    };
  }
  function setPartyInfo(name, patch) {
    var n = normParty(name);
    if (!n) return false;
    if (!db.partyInfo || typeof db.partyInfo !== 'object') db.partyInfo = {};
    var m = db.partyInfo;
    var o = m[n] || (m[n] = {});
    ['taxNo', 'addr', 'bank'].forEach(function (k) {
      if (!patch || patch[k] == null) return;
      var v = String(patch[k]).trim();
      if (v) o[k] = v; else delete o[k];
    });
    if (patch && patch.taxRate != null) {
      var tr = +String(patch.taxRate).replace('%', '');
      if (isFinite(tr) && tr > 0 && tr <= 100) o.taxRate = tr; else delete o.taxRate;
    }
    // v286：客户信用额度（元）。填 0 / 清空 = 不设限
    if (patch && patch.creditLimit != null) {
      var cl = +String(patch.creditLimit).replace(/[,，\s¥￥]/g, '');
      if (isFinite(cl) && cl > 0) o.creditLimit = cl; else delete o.creditLimit;
    }
    if (!o.taxNo && !o.addr && !o.bank && !o.taxRate && !o.creditLimit) delete m[n];
    logAudit('partyInfo', '往来单位', n, '开票资料');
    save(true);
    return true;
  }
  /* v69：哪些往来单位「不开票」。口径是有的是开票的、有的是不开票的，
     不开票的那部分不该天天挂在「还没开票」的提醒里。 */
  function noBillMap() {
    if (!db.settings) db.settings = {};
    if (!db.settings.noBillParties || typeof db.settings.noBillParties !== 'object') db.settings.noBillParties = {};
    return db.settings.noBillParties;
  }
  function noBillAll() {
    var m = noBillMap(), out = [];
    Object.keys(m).forEach(function (k) { if (m[k]) out.push(k); });
    return out.sort();
  }
  function isNoBill(party) {
    var n = normParty(party);
    return !!(n && noBillMap()[n]);
  }
  function setNoBill(party, on) {
    var n = normParty(party);
    if (!n) return false;
    var m = noBillMap();
    if (on) m[n] = 1; else delete m[n];
    logAudit('noBill', '往来单位', n, on ? '标记不开票' : '取消不开票标记');
    save(true);
    return true;
  }

  /* ================= v83：收支一本账 =================
     老板问的从来不是「应收账款余额多少」，而是「这个月钱怎么走的、还剩多少」。
     这一节把资金台账按天摊开：每天进了多少、出了多少、当天结余多少、
     每笔钱冲的是哪张单。口径就是现金日记账（收付实现），不掺权责。
     另有「本月发生了但还没收付」的应收应付，单独列在末尾，不混进这本来。 */
  function dayBook(month) {
    month = month || latestMonth();
    /* 月初余额＝期初货币资金 + 本月之前所有流水的净额。
       不能借用 balanceOf(上个月) —— 台账序列只从建账月开始生成，
       建账当月查「上个月」会往前找不到、被 balanceOf 就近取到本月末，凭空多出一个月。 */
    var start = r2(+((db.opening || {}).cash) || 0);
    var mkStart = month + '-01';
    records('fund').forEach(function (r) {
      if (r.status === '已作废') return;
      var d = String(r.date || '').slice(0, 10);
      if (d && d < mkStart) start = r2(start + (flowDirOf(r) === 'out' ? -Math.abs(+r.amount || 0) : Math.abs(+r.amount || 0)));
    });
    var map = {}, dates = [];
    records('fund').forEach(function (r) {
      var d = String(r.date || '').slice(0, 10);
      if (!d || d.slice(0, 7) !== month) return;
      if (r.status === '已作废') return;
      var isOut = flowDirOf(r) === 'out';
      var a = r2(Math.abs(+r.amount || 0));
      if (!(a > 0)) return;
      var row = map[d];
      if (!row) { row = map[d] = { date: d, inAmt: 0, outAmt: 0, items: [] }; dates.push(d); }
      if (isOut) row.outAmt = r2(row.outAmt + a); else row.inAmt = r2(row.inAmt + a);
      row.items.push({
        dir: isOut ? 'out' : 'in', amt: a,
        party: String(r.party || '').trim(),
        account: String(r.account || '').trim() || '未填账户',
        title: String(r.title || '').trim(),
        kind: cashClass(r),
        sourceId: String(r.sourceId || ''),
        claims: Array.isArray(r.claims) ? r.claims.length : 0
      });
    });
    dates.sort();
    var bal = start, rows = [], tin = 0, tout = 0;
    dates.forEach(function (d) {
      var row = map[d];
      row.net = r2(row.inAmt - row.outAmt);
      bal = r2(bal + row.net);
      row.bal = bal;
      row.count = row.items.length;
      row.items.sort(function (a, b) {
        if (a.dir !== b.dir) return a.dir === 'in' ? -1 : 1;
        return b.amt - a.amt;
      });
      tin = r2(tin + row.inAmt); tout = r2(tout + row.outAmt);
      rows.push(row);
    });
    return {
      month: month, label: mLabel(month),
      start: start, end: bal, inAmt: tin, outAmt: tout, net: r2(tin - tout),
      rows: rows, days: rows.length,
      // 现金口径之外的「发生了、还没收付」
      recvOpen: r2(balanceOf('receivable', month)),
      payOpen: r2(balanceOf('payable', month))
    };
  }

  /* ================= v82：无票经营 · 真实反映 =================
     小工厂大多数业务没有发票：采购是收据、白条，销售是微信转账、现金。
     发票是税务凭证，不是业务事实 —— 收入有没有发生，看钱和货；
     成本有没有发生，看收据和欠条。这一节只做一件事：
     把「无票那部分」单独量出来，让老板知道真实赚了多少、税上还要补多少。
     系统不会因为「没票」就把这笔业务当作没发生。 */
  function noBillFact(month) {
    month = month || latestMonth();
    var o = { month: month, revBill: 0, revNoBill: 0, costBill: 0, costNoBill: 0,
      nRev: 0, nCost: 0, nNo: 0, allAmt: 0, noRatio: 0 };
    function isNo(r) {
      var nb = String(r.noBill || '');
      if (nb === '不开票') return true;
      if (nb === '开票') return false;
      var p = r.customer || r.supplier || r.party || r.name || '';
      return isNoBill(p);
    }
    records('income').forEach(function (r) {
      if (String(r.date || '').slice(0, 7) !== month) return;
      var a = amountOf(r); if (!a) return;
      o.nRev++;
      if (isNo(r)) { o.revNoBill = r2(o.revNoBill + a); o.nNo++; }
      else o.revBill = r2(o.revBill + a);
    });
    ['payable', 'expense', 'cost'].forEach(function (k) {
      records(k).forEach(function (r) {
        if (String(r.date || '').slice(0, 7) !== month) return;
        var a = amountOf(r); if (!a) return;
        o.nCost++;
        if (isNo(r)) { o.costNoBill = r2(o.costNoBill + a); o.nNo++; }
        else o.costBill = r2(o.costBill + a);
      });
    });
    var all = r2(o.revBill + o.revNoBill + o.costBill + o.costNoBill);
    o.allAmt = all;
    o.noRatio = all > 0 ? Math.round((o.revNoBill + o.costNoBill) / all * 1000) / 10 : 0;
    return o;
  }

  /* 本年累计无票成本 → 汇算清缴要调增多少。
     所得税法上「没有合法凭证的成本不得税前扣除」，所以无票成本照样入账
     （真实反映经营），但汇算时要调增、按所得税率补一笔。
     税率取设置里的 citRate（小规模/小微企业常见 5%），没设按 5% 估算。 */
  function citAddBack(month) {
    month = month || latestMonth();
    var y = String(month).slice(0, 4);
    var add = 0, revNo = 0, nNo = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) !== y || m > month) return;
      var nb = noBillFact(m);
      add = r2(add + nb.costNoBill);
      revNo = r2(revNo + nb.revNoBill);
      nNo += nb.nNo;
    });
    var rate = 0.05;
    if (db.settings && isFinite(+db.settings.citRate) && +db.settings.citRate > 0 && +db.settings.citRate <= 1) rate = +db.settings.citRate;
    return { year: y, upto: month, costNoBill: add, revNoBill: revNo, nNo: nNo,
      citRate: rate, citImpact: r2(add * rate) };
  }

  /* 老板一页纸：真实赚了多少 / 钱在哪 / 欠人与被欠 / 税上还差多少。
     数字全部来自已有函数（monthFigures / fundFlowOf / accountBalanceByKind / balanceOf），
     不新造口径 —— 这样老板看到的和会计报的一致。 */
  function bossSheet(month) {
    month = month || latestMonth();
    var f = monthFigures(month);
    var ff = fundFlowOf(month);
    var nb = noBillFact(month);
    var ab = accountBalanceByKind(month);
    /* v204：accountBalance 的合计只是「累计净流入」，不含期初现金 ——
       别的页面都自己加了 opCash，这里漏了，首月「现有现金」少一期初（实测 7.6 万 vs 22.6 万）。
       期初现金没有账户归属，按「基本户」归到 bill 档，三档相加才等于现金余额。 */
    var opCash = r2(+((db.opening || {}).cash) || 0);
    var vs = vatSummary(month);
    return {
      month: month, label: mLabel(month),
      rev: f.rev, cost: f.cost, profitTotal: f.profitTotal, profit: f.netProfit,
      cashIn: ff.inSum, cashOut: ff.outSum, cashNet: r2(ff.inSum - ff.outSum),
      cashBal: r2(balanceOf('fund', month)), billNet: r2(ab.bill.net + opCash),
      mixedNet: ab.mixed.net, cashNetCash: ab.cash.net,
      recv: r2(balanceOf('receivable', month)), pay: r2(balanceOf('payable', month)),
      // v204：这一排的口径文案写的是「按发票台账算，无票业务不产生」，
      // 但取的是税务模块已记的税单 —— 没记税单时恒显示 0。改用发票台账算出来的应交数。
      tax: { vat: r2(Math.max(0, +vs.payable || 0)), surcharge: r2(+vs.surtax || 0),
        cit: f.incomeTax,
        total: r2(Math.max(0, +vs.payable || 0) + (+vs.surtax || 0) + f.incomeTax) },
      noBill: nb, addBack: citAddBack(month),
      hasInvoiceData: (nb.revBill + nb.costBill) > 0.005
    };
  }

  /* C1：客户标签（渠道 / 行业 / 区域）。
     存在 db.partyTags 里、按客户名索引 —— 不动历史记录，删标签也不影响任何金额。 */
  var PARTY_TAG_DIMS = [
    { k: 'channel', name: '渠道' },
    { k: 'industry', name: '行业' },
    { k: 'region', name: '区域' }
  ];
  /* v70：单据级「不开票」标记 —— 客户档案是整户默认，但同一客户有的开票、有的不开票 */
  function isNoBillDoc(r) {
    if (!r) return false;
    var v = r.noBill;
    return v === true || v === 1 || String(v || '').trim() === '不开票';
  }
  /* v70：发票挂到具体单据（P2-4）。只记关联，不改金额、不冲销 */
  function linkInvoice(invId, docId) {
    var inv = null;
    records('invoice').forEach(function (r) { if (r.id === invId) inv = r; });
    if (!inv) return { ok: false, msg: '发票不存在' };
    if (!docId) { inv.docRef = ''; save(true); return { ok: true, docRef: '' }; }
    var found = null;
    ['income', 'payable', 'receivable', 'expense'].forEach(function (k) {
      records(k).forEach(function (r) { if (r.id === docId) found = { k: k, r: r }; });
    });
    if (!found) return { ok: false, msg: '单据不存在' };
    inv.docRef = docId;
    inv.docRefMod = found.k;
    logAudit('update', '发票关联单据', inv.title || inv.invoiceNo || inv.id, '→ ' + (found.r.title || found.r.id));
    save(true);
    return { ok: true, docRef: docId, docRefMod: found.k };
  }

  /* v71：一键红冲。开错票原来只能手工复制一张、金额改负、税额改负，还要记得回去作废原票 ——
     漏一步就对不上。红冲票是「负数票」：金额与税额取负、票号带 -R、记下红冲的是哪张，
     原票标 redone（不改 status，「作废」留给真作废用），红冲票本身还能撤销。
     走 addRecord 正常入账，所以 vatSummary 的带符号累加会自然把销项冲减掉。 */
  function redInvoice(id, date) {
    var arr = records('invoice'), src = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { src = arr[i]; break; }
    if (!src) return { ok: false, reason: 'notfound', msg: '发票不存在' };
    if (src.redOf) return { ok: false, reason: 'isred', msg: '这本身是一张红冲票，不能再红冲' };
    if (src.redone) return { ok: false, reason: 'done', msg: '这张票已经红冲过了' };
    if (src.status === '已作废') return { ok: false, reason: 'void', msg: '已作废的票不用红冲' };
    var d = String(date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) d = stmtMonthEnd(latestMonth());
    var amt = Math.abs(+src.amount || 0), tax = Math.abs(+src.taxAmt || 0);
    if (amt <= 0.005 && tax <= 0.005) return { ok: false, reason: 'empty', msg: '这张票金额是 0，没有可冲的' };
    var rec = addRecord('invoice', {
      date: d,
      title: '红字冲回 · ' + (src.title || src.invoiceNo || ''),
      party: src.party || '', dim: src.dim || '',
      ivDir: invoiceDir(src) === 'in' ? '进项' : '销项',
      invoiceNo: src.invoiceNo ? (src.invoiceNo + '-R') : '',
      amount: -amt, taxAmt: -tax,
      taxRate: src.taxRate || '', verified: src.verified || '',
      status: '已完成', redOf: src.id,
      note: '冲回 ' + (src.invoiceNo || src.id) + (src.title ? '（' + src.title + '）' : '')
    });
    if (!rec) return { ok: false, reason: 'closed', msg: d.slice(0, 7) + ' 已关账，不能红冲' };
    src.redone = true;
    logAudit('update', 'invoice', src.id, '红冲 → ' + rec.id);
    save(true);
    return { ok: true, id: rec.id, amount: -amt, tax: -tax, redOf: src.id };
  }

  function partyTagMap() {
    if (!db) return {};
    if (!db.partyTags || typeof db.partyTags !== 'object') db.partyTags = {};
    return db.partyTags;
  }
  function partyTagOf(name) {
    var n = normParty(name);
    var t = partyTagMap()[n] || {};
    var out = {};
    PARTY_TAG_DIMS.forEach(function (d) { out[d.k] = t[d.k] || ''; });
    out.has = !!(out.channel || out.industry || out.region);
    return out;
  }
  function setPartyTag(name, dim, value) {
    var n = normParty(name);
    if (!n) return false;
    var ok = false;
    for (var i = 0; i < PARTY_TAG_DIMS.length; i++) if (PARTY_TAG_DIMS[i].k === dim) ok = true;
    if (!ok) return false;
    var v = String(value == null ? '' : value).trim().slice(0, 20);
    var map = partyTagMap();
    var t = map[n] || (map[n] = {});
    if (v) t[dim] = v; else delete t[dim];
    if (!Object.keys(t).length) delete map[n];
    logAudit('partyTag', '', null, { note: '客户标签：' + n + ' · ' + dim + ' = ' + (v || '（清空）') });
    save(true);
    return true;
  }
  // 某个维度下已经用过的值（做下拉候选，避免同一渠道写成「直营 / 直销」）
  function partyTagValues(dim) {
    var map = partyTagMap(), out = {};
    Object.keys(map).forEach(function (n) {
      var v = map[n] && map[n][dim];
      if (v) out[v] = (out[v] || 0) + 1;
    });
    return Object.keys(out).sort(function (a, b) { return out[b] - out[a]; });
  }

  /* C2：按标签汇总「哪个渠道的账最难收」。
     底层复用 dimSummary(month,'party') —— 客户明细口径不变，这里只做一层归并。 */
  function partyTagSummary(month, dim) {
    dim = dim || 'channel';
    var d = dimSummary(month, 'party');
    var map = {}, list = [];
    d.rows.forEach(function (x) {
      var t = partyTagOf(x.name);
      var tag = t[dim] || '未打标签';
      var o = map[tag];
      if (!o) {
        o = map[tag] = {
          tag: tag, count: 0, names: [], arOpen: 0, arOverdue: 0, ovCount: 0,
          cashIn: 0, rev: 0, maxDays: 0, tagged: tag !== '未打标签'
        };
        list.push(o);
      }
      o.count++;
      o.names.push(x.name);
      o.arOpen += (+x.arOpen || 0);
      o.arOverdue += (+x.arOverdue || 0);
      o.ovCount += (+x.ovCount || 0);
      o.cashIn += (+x.cashIn || 0);
      o.rev += (+x.rev || 0);
      if ((+x.maxDays || 0) > o.maxDays) o.maxDays = +x.maxDays || 0;
    });
    var tAr = 0, tOv = 0, tCash = 0;
    list.forEach(function (o) {
      o.arOpen = r2(o.arOpen); o.arOverdue = r2(o.arOverdue);
      o.cashIn = r2(o.cashIn); o.rev = r2(o.rev);
      o.ovRate = o.arOpen > 0 ? o.arOverdue / o.arOpen : null;
      tAr += o.arOpen; tOv += o.arOverdue; tCash += o.cashIn;
    });
    list.sort(function (a, b) {
      var ra = a.arOpen > 0 ? a.arOverdue / a.arOpen : -1;
      var rb = b.arOpen > 0 ? b.arOverdue / b.arOpen : -1;
      if (rb !== ra) return rb - ra;
      return b.arOpen - a.arOpen;
    });
    return {
      month: d.month, dim: dim, list: list, count: list.length,
      totals: { arOpen: r2(tAr), arOverdue: r2(tOv), cashIn: r2(tCash), ovRate: tAr > 0 ? tOv / tAr : null }
    };
  }

  /* C3：客户档案 —— 一张表看全一个客户：标签、笔数、未收、逾期、账期、最近交易 */
  function partyProfile(name) {
    var n = normParty(name);
    var bk = partyBook().filter(function (x) { return x.name === n; })[0] || null;
    var t = partyTagOf(n);
    var arOpen = 0, arCount = 0, ovAmt = 0, ovCount = 0, maxDays = 0, leftSum = 0;
    openBook('receivable', latestMonth()).forEach(function (r) {
      if (partyOf(r) !== n) return;
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      arOpen += v; arCount++;
      var info = overdueInfo(r, latestMonth());
      if (!info.notDue && info.overdue > 0) {
        ovAmt += v; ovCount++;
        if (info.overdue > maxDays) maxDays = info.overdue;
      }
      leftSum += info.notDue ? info.leftDays : 0;
    });
    var apOpen = 0, apCount = 0;
    openBook('payable', latestMonth()).forEach(function (r) {
      if (partyOf(r) !== n) return;
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      apOpen += v; apCount++;
    });
    var recent = [];
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (partyOf(r) !== n) return;
        if (r.status === '已作废') return;
        recent.push({ k: k, mod: moduleName(k), date: r.date || '', title: r.title || '', amount: +r.amount || 0 });
      });
    });
    recent.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    return {
      name: n, tags: t, found: !!bk,
      count: bk ? bk.count : recent.length,
      amount: bk ? bk.amount : sum(recent, function (r) { return r.amount; }),
      last: bk ? bk.last : (recent[0] ? String(recent[0].date).slice(0, 7) : ''),
      mods: bk ? bk.mods : {},
      ar: r2(arOpen), arCount: arCount, arOverdue: r2(ovAmt), ovCount: ovCount,
      maxDays: maxDays, avgLeft: arCount ? Math.round(leftSum / arCount) : null,
      ap: r2(apOpen), apCount: apCount,
      recent: recent.slice(0, 30)
    };
  }

  /* ================= v286：客户信用额度 =================
     只给「客户」（欠我们钱的）用：在客户档案里填一个额度（元）。
     口径和「客户与供应商」页的应收余额一致：
       占用 = 该客户截至当月的应收未结（openBook('receivable', month) 里有 openAmt 的那些），
       超限 = 占用 − 额度（> 0.005 才算超）。
     只提醒、不拦截：开单不因为超限而不能录 —— 额度是给人看、给催收看、给复盘看的。
     额度 0 / 未填 = 不设限，不进预警。 */
  function partyCreditOf(name, month) {
    var n = normParty(name);
    var m = monthKey(month || latestMonth());
    var o = partyInfoMap()[n] || {};
    var limit = (isFinite(+o.creditLimit) && +o.creditLimit > 0) ? +o.creditLimit : 0;
    var used = 0, od = 0, odN = 0, cnt = 0;
    openBook('receivable', m).forEach(function (r) {
      if (partyOf(r) !== n) return;
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (!(v > 0.005)) return;
      used += v; cnt++;
      var info = overdueInfo(r, m);
      if (!info.notDue && info.overdue > 0) { od += v; odN++; }
    });
    used = r2(used); od = r2(od);
    return {
      name: n, month: m, limit: r2(limit), used: used, openCount: cnt,
      over: r2(used - limit), rate: limit > 0 ? used / limit : null,
      overLimit: limit > 0 && used - limit > 0.005,
      overdue: od, overdueCount: odN,
      hasLimit: limit > 0
    };
  }
  /* 所有「填了额度」的客户，按「超限优先、占用比例高优先」排。没填额度的一律不出现（= 不设限）。 */
  function partyCreditList(month) {
    var m = monthKey(month || latestMonth());
    var pm = partyInfoMap(), out = [];
    Object.keys(pm).forEach(function (n) {
      if (!(+((pm[n] || {}).creditLimit) > 0)) return;
      out.push(partyCreditOf(n, m));
    });
    out.sort(function (a, b) {
      if (a.overLimit !== b.overLimit) return a.overLimit ? -1 : 1;
      if ((b.rate || 0) !== (a.rate || 0)) return (b.rate || 0) - (a.rate || 0);
      return b.over - a.over;
    });
    var oc = 0, oa = 0, ou = 0;
    out.forEach(function (x) { ou += x.used; if (x.overLimit) { oc++; oa += x.over; } });
    return { month: m, list: out, count: out.length, overCount: oc, overAmt: r2(oa), usedAmt: r2(ou) };
  }
  function creditSummary(month) {
    var r = partyCreditList(month);
    return { month: r.month, count: r.count, overCount: r.overCount, overAmt: r.overAmt, usedAmt: r.usedAmt };
  }
