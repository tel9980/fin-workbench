  /* ---------- 概览流程 ---------- */
  function flowNodes(month) {
    return enabledModules().map(function (m) {
      return { k: m.k, name: moduleName(m.k), badge: m.badge, count: monthly(m.k, month).length, sum: total(m.k, month) };
    });
  }

  /* ---------- 统计 ---------- */
  function stats(k) {
    var all = records(k);
    var monthsWith = {};
    all.forEach(function (r) { monthsWith[(r.date || '').slice(0, 7)] = 1; });
    return {
      count: all.length,
      months: Object.keys(monthsWith).length,
      sum: sum(all, amountOf)
    };
  }

  /* ---------- 三大报表 ---------- */
  function r2(n) { return round2(n || 0); }

  /* ---------- 税金口径拆分（按《小企业会计准则》第八十一条） ----------
     税务模块一张表里混着五种性质完全不同的税，以前整块塞进「税金及附加」，
     三处都错：
       1) 增值税是价外税，不进利润表（它只在资金台账里体现为「税费划转」）；
       2) 企业所得税是「所得税费用」，必须单列在营业利润之下；
       3) 个人所得税是代扣代缴，既不是企业的费用，也不是企业的收入。
     拆完之后，进利润表的只有「税金及附加」＝ 附加税费 + 印花税 + 房产税等。 */
  /* 税种归类：按关键词而不是全等。
     以前用 `t === '增值税'` 全等匹配，一旦写成「销项税额」「增值税（简易计税）」
     就落进税金及附加，增值税这个价外税直接进了利润表；而 else 分支因为
     TAX_NOT_SURCHARGE 已经把三种税都列了，永远走不到（死代码）。
     现在：认不出来的税种进 other，由勾稽第 20 项提示，不再静默改利润。 */
  function taxKind(t) {
    var s = String(t || '');
    if (/增值/.test(s)) return 'vat';
    if (/个人所得税|个税/.test(s)) return 'iit';   // 必须排在「所得税」前面
    if (/所得税/.test(s)) return 'cit';
    if (/附加|城建|教育费|地方教育|印花|房产税|土地使用|车船|水利|资源税/.test(s)) return 'sur';
    return 'other';
  }
  function taxSplit(month) {
    var sur = 0, cit = 0, vat = 0, iit = 0, other = 0, unknown = [];
    monthly('tax', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var t = String(r.taxType || r.dim || '');
      var a = Math.abs(+r.amount || 0);
      switch (taxKind(t)) {
        case 'vat': vat += a; break;
        case 'cit': cit += a; break;
        case 'iit': iit += a; break;
        case 'sur': sur += a; break;
        default: other += a; if (unknown.indexOf(t) < 0) unknown.push(t);
      }
    });
    return { sur: r2(sur), cit: r2(cit), vat: r2(vat), iit: r2(iit), other: r2(other), unknown: unknown };
  }

  /* ===== v94：不开票收入的销项 =====
     用户原话：「应收、应付有的是开票、有的是不开票的，税率不是固定的」。
     以前 vatSummary 的销项**只从发票模块累加** —— 不开票收入一分钱销项都不算，
     一般纳税人这么报，税局「开票数据 vs 申报数据」一比就跳。

     口径（与 billVsRevenue 同一套，这样发票页和收入页的数不会打架）：
       单据上标了「不开票」→ 不开票；否则客户档案里整户标了不开票 → 不开票；其余 → 开票。
       不开票收入里「已开出去的那部分」（单据的 invoiced 字段）要扣掉，否则会跟发票重复计税。

     税率**不猜**：逐户填过就用逐户的，没填就用兜底税率，都没有 → 进「税率待定」清单，
     金额照列、税额记 0，界面上提示去填。开关默认关，关着时 vatSummary 输出与 v93 逐位一致。 */
  function noBillRateMap() {
    if (!db.settings) db.settings = {};
    if (!db.settings.noBillRates || typeof db.settings.noBillRates !== 'object') db.settings.noBillRates = {};
    return db.settings.noBillRates;
  }
  function noBillOn() { return !!(db.settings && db.settings.vatOnNoBill === true); }
  function noBillRateOf(party) {
    var n = normParty(party);
    var m = noBillRateMap();
    var raw = n && m[n] != null ? m[n] : (db.settings && db.settings.noBillRateDefault);
    if (raw == null || String(raw).trim() === '') return null;
    var pr = parseRate(raw);
    if (pr.kind === 'none') return null;
    return pr;
  }
  function noBillIncomeOf(month) {
    var rows = [], byParty = {};
    liveRows('income', month).forEach(function (r) {
      if (!r) return;
      if (r.status === '已作废') return;
      var nob = isNoBillDoc(r) || isNoBill(r.party);
      if (!nob) return;
      var amt = +r.amount || 0;
      var billed = +r.invoiced || 0;
      var untaxed = r2(Math.max(0, amt - Math.abs(billed)));
      if (untaxed <= 0.005) return;                 // 已经全开票了，不重复计
      var pr = noBillRateOf(r.party);
      var tax = pr && pr.kind === 'normal' ? r2(untaxed * pr.rate) : 0;
      var kind = !pr ? 'pending' : (pr.kind === 'normal' ? 'rate' : pr.kind);
      var k = normParty(r.party) || '（未填客户）';
      var o = byParty[k] || (byParty[k] = { party: k, base: 0, tax: 0, cnt: 0, kind: kind });
      o.base = r2(o.base + untaxed);
      o.tax = r2(o.tax + tax);
      o.cnt++;
      if (kind === 'pending') o.kind = 'pending';
      rows.push({ id: r.id, date: r.date, party: k, amount: r2(amt), untaxed: untaxed, tax: tax, kind: kind });
    });
    var base = 0, tax = 0, pendingBase = 0;
    rows.forEach(function (x) {
      base = r2(base + x.untaxed);
      tax = r2(tax + x.tax);
      if (x.kind === 'pending') pendingBase = r2(pendingBase + x.untaxed);
    });
    var parties = Object.keys(byParty).map(function (k) { return byParty[k]; })
      .sort(function (a, b) { return b.base - a.base; });
    return {
      month: month, rows: rows, parties: parties,
      base: base, tax: tax, pendingBase: pendingBase,
      pending: parties.filter(function (x) { return x.kind === 'pending'; }),
      rateMissing: pendingBase > 0.005
    };
  }
  function setNoBillRateDefault(rate) {
    if (!db.settings) db.settings = {};
    var t = rate == null ? '' : String(rate).trim();
    if (!t) { delete db.settings.noBillRateDefault; }
    else {
      var pr = parseRate(t);
      if (pr.kind === 'none') return { ok: false, msg: '税率看不懂：' + t };
      db.settings.noBillRateDefault = t;
    }
    logAudit('vat', '不开票兜底税率', t || '清除');
    save(true);
    return { ok: true, rate: t };
  }
  function setNoBillOn(on) {
    if (!db.settings) db.settings = {};
    var v = !!on;
    if (db.settings.vatOnNoBill === v) return { ok: true, on: v, changed: false };
    db.settings.vatOnNoBill = v;
    logAudit('vat', '不开票收入计销项', v ? '开启' : '关闭');
    save(true);
    return { ok: true, on: v, changed: true };
  }
  function setNoBillRate(party, rate) {
    var n = normParty(party);
    if (!n) return { ok: false, msg: '没填客户' };
    var m = noBillRateMap();
    var t = rate == null ? '' : String(rate).trim();
    if (!t) { delete m[n]; }
    else {
      var pr = parseRate(t);
      if (pr.kind === 'none') return { ok: false, msg: '税率看不懂：' + t };
      m[n] = t;
    }
    logAudit('vat', '不开票收入税率', n + ' → ' + (t || '清除'));
    save(true);
    return { ok: true, party: n, rate: t };
  }
  /* 开这个开关之前，先让人看清「会多出多少税」：逐月列，不落账、不改任何数 */
  function vatNoBillImpact(from, to) {
    var lo = String(from || '').slice(0, 7) || MONTHS[0] || '';
    var hi = String(to || '').slice(0, 7) || lo;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var list = [], months = (db.months && db.months.length ? db.months.slice() : MONTHS.slice())
      .filter(function (m) { return m >= lo && m <= hi; });
    var sumBase = 0, sumTax = 0, sumPending = 0;
    months.forEach(function (m) {
      var nb = noBillIncomeOf(m);
      if (nb.base <= 0.005 && nb.pendingBase <= 0.005) return;
      var v = vatSummary(m);                       // 注意：这里开关若已开，v 已含不开票，下面另行算差额
      var onTax = noBillOn() ? v.noBillTax : 0;
      var billed = r2(v.outTax - onTax);           // 纯开票部分的销项
      var addTax = nb.tax;
      sumBase = r2(sumBase + nb.base);
      sumTax = r2(sumTax + addTax);
      sumPending = r2(sumPending + nb.pendingBase);
      list.push({
        month: m, base: nb.base, tax: addTax, pendingBase: nb.pendingBase,
        payableBefore: r2(billed - v.inTax),
        payableAfter: r2(billed + addTax - v.inTax),
        delta: addTax
      });
    });
    var rate = (db.reports && +db.reports.taxRate) || 0.25;
    var surRate = (db.settings && +db.settings.surtaxRate); if (!isFinite(surRate) || surRate <= 0) surRate = 0.12;
    return {
      from: lo, to: hi, months: list,
      base: sumBase, tax: sumTax, pendingBase: sumPending,
      surtaxDelta: r2(sumTax * surRate),
      rateMissing: sumPending > 0.005,
      on: noBillOn()
    };
  }

  /* v66：增值税进销项汇总 —— 原来「开票」和「税额」是两套互不相干的数，
     用户在发票模块录了销项票，税务模块照旧只显示手工录的税单，
     于是永远算不出「销项 − 进项」到底该交多少。这里把发票模块的税额算成一张申报口径表。 */
  // 进销项方向：兼容演示数据的 'in'/'out' 和界面上的「进项 / 销项」
  function invoiceDir(r) {
    var d = String((r && r.ivDir) || '');
    if (d === 'in' || d.indexOf('进') >= 0) return 'in';
    return 'out';
  }
  /* v69：进项票的认证状态。默认「已认证」—— 老数据没有这个字段，不能因为迁移就少抵扣 */
  function invoiceVerified(r) {
    var v = String(r && r.verified != null ? r.verified : '').trim();
    if (v === '待认证' || v === '未认证') return 'pending';
    return 'ok';
  }
  function vatSummary(month) {
    var outTax = 0, outCnt = 0, outRed = 0, inTax = 0, inCnt = 0, inRed = 0, inPending = 0;
    var outBase = 0, inBase = 0;
    // v70：免税 / 零税率 / 不征税 与「0%」不是一回事 —— 免税进项不得抵扣，零税率可退
    var exemptBase = 0, zeroBase = 0, noTaxBase = 0;
    monthly('invoice', month).forEach(function (r) {
      if (!live(r)) return;
      // 作废票不计入申报口径
      if (r.status === '已作废') return;
      var dir = invoiceDir(r);
      // v69：金额与税额按「带符号」累加。红字票本来就是负数，取绝对值等于「冲销反而多交税」
      var amt = +r.amount || 0;
      var tax = +r.taxAmt || 0;
      var red = amt < 0 || tax < 0;
      if (dir === 'in') {
        inBase = r2(inBase + amt);
        // 待认证的进项不能抵，单独累计；认证之后才算进 inTax
        if (invoiceVerified(r) === 'pending') inPending = r2(inPending + tax);
        else inTax = r2(inTax + tax);
        if (red) inRed++; else inCnt++;
      } else {
        var _pk = parseRate(r.taxRate).kind;
        if (_pk === 'exempt') exemptBase = r2(exemptBase + amt);
        else if (_pk === 'notax') noTaxBase = r2(noTaxBase + amt);
        else if (_pk === 'zero') zeroBase = r2(zeroBase + amt);
        outBase = r2(outBase + amt);
        outTax = r2(outTax + tax);
        if (red) outRed++; else outCnt++;
      }
    });
    /* v94：不开票收入也产生销项 —— 开关关着时 nbOn 为 false，下面四行全是 0，
       输出与 v93 逐位一致（单元测试盯着这一点）。税率不明的那部分只统计、不计税。 */
    var nb = noBillIncomeOf(month);
    var nbOn = noBillOn();
    var nbBase = 0, nbTax = 0, nbPendingBase = 0;
    if (nbOn) {
      nbBase = nb.base; nbTax = nb.tax; nbPendingBase = nb.pendingBase;
      if (nbTax) { outTax = r2(outTax + nbTax); outBase = r2(outBase + nbBase); }
    }
    monthly('verify', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      // 认证模块记的是「可抵扣进项」，没认证的不能抵，只算已认证部分
      var v = Math.abs(+(r.verified != null ? r.verified : r.deductible) || 0);
      if (v > 0.005) { inTax = r2(inTax + v); inCnt++; }
    });
    var pay = r2(outTax - inTax);
    // 已缴的增值税（税务模块里手工录的），用来算「还差多少要交」
    var paid = 0;
    monthly('tax', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (taxKind(String(r.taxType || r.dim || '')) !== 'vat') return;
      if (r.paid == null) return;
      paid = r2(paid + Math.abs(+r.paid || 0));
    });
    // v68：附加税费（城建税+教育费附加+地方教育附加，合计 12%）按应交增值税计提，
    // 以前完全不算 —— 老板以为交完增值税就完了。税率可在设置里改，默认 0.12。
    var surRate = (db.settings && +db.settings.surtaxRate);
    if (!isFinite(surRate) || surRate < 0 || surRate > 1) surRate = 0.12;
    var surtax = r2(Math.max(0, pay) * surRate);
    /* v71：算出来的税 vs 记进去的税
       vatSummary 回答「这个月按票算应该交多少」，资产负债表回答「账上记了欠多少」。
       两条线各算各的，于是发票页写「应交 ¥13,000」、报表里「应交税费」是 0，
       同一件事两个数 —— 而全库原本连一个「生成增值税税单」的入口都没有。
       booked = 本月已经落成税单的增值税（含对账单导入自动拆出来的），
       unbooked = 还差多少没入账，>0 时界面上要明确提示并给一键入账。 */
    var booked = 0;
    monthly('tax', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (taxKind(String(r.taxType || r.dim || '')) !== 'vat') return;
      booked = r2(booked + (+r.amount || 0));
    });
    return {
      outTax: outTax, outBase: outBase, outCnt: outCnt, outRed: outRed,
      inTax: inTax, inBase: inBase, inCnt: inCnt, inRed: inRed, inPending: inPending,
      payable: pay, paid: r2(paid), unpaid: r2(pay - paid),
      booked: booked, unbooked: r2(Math.max(0, pay - booked)),
      surtax: surtax, surtaxRate: surRate,
      exemptBase: exemptBase, zeroBase: zeroBase, noTaxBase: noTaxBase,
      hasInvoice: (outCnt + inCnt + outRed + inRed) > 0,
      // v94：不开票收入这一块（开关关着时全 0）
      noBillOn: nbOn, noBillBase: r2(nbBase), noBillTax: r2(nbTax),
      noBillPendingBase: r2(nbPendingBase),
      noBillPending: nbOn ? nb.pending : [],
      noBillParties: nbOn ? nb.parties : [],
      // 开关关着时也要让人知道「本月有这么多不开票收入没算销项」，否则永远想不起来去开
      noBillBaseRaw: r2(nb.base), noBillTaxRaw: r2(nb.tax), noBillPendingRaw: r2(nb.pendingBase)
    };
  }

  /* v71：把「已开票未入账」的增值税落成一张税单。
     以前全库只有附加税（openGenSurtax）和所得税（openGenCit）两个生成器，
     增值税算得出来却没有任何入口把它记进账 —— 口径条写「应交 ¥13,000」，
     资产负债表「应交税费」还是 0，用户只能手工去税务模块补一张。
     重复点不会重复生成：已经入账的部分（booked）会先扣掉。 */
  function genVatTax(month) {
    month = month || DATA_END;
    var vs = vatSummary(month);
    var amt = r2(vs.unbooked || 0);
    if (amt <= 0.005) {
      return { ok: false, reason: 'nothing', amount: 0, booked: r2(vs.booked || 0), payable: r2(vs.payable || 0) };
    }
    var rec = addRecord('tax', {
      date: stmtMonthEnd(month),
      title: mLabel(month) + '应交增值税',
      dim: '增值税', taxType: '增值税',
      amount: amt, taxAmt: amt, paid: 0,
      status: '待缴纳',
      note: '销项 ' + num(vs.outTax) + ' − 进项 ' + num(vs.inTax) + ' = ' + num(vs.payable) +
        '，本次入账 ' + num(amt)
    });
    return { ok: true, id: rec && rec.id, amount: amt, booked: r2(vs.booked || 0), payable: r2(vs.payable || 0) };
  }

  /* v71：待认证进项清单（基本模式没有 verify 模块，这件事原本完全没人提）。
     两处来源合起来看：发票台账里标了「待认证」的进项票 + 认证模块里没认证完的记录。
     360 天是认证抵扣的有效期（自开票日起算），快到期要红着提醒。 */
  function certifyList(month) {
    var list = [];
    var today = new Date().toISOString().slice(0, 10);
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) !== 'in') return;
      if (invoiceVerified(r) !== 'pending') return;
      var tax = Math.abs(+r.taxAmt || 0);
      if (tax <= 0.005) return;
      list.push({
        mod: 'invoice', id: r.id, date: String(r.date || '').slice(0, 10),
        party: r.party || '', title: r.title || '', no: r.invoiceNo || '',
        amount: Math.abs(+r.amount || 0), tax: tax, daysLeft: certDaysLeft(r.date), src: '发票'
      });
    });
    monthly('verify', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      var left = (+r.deductible || 0) - (+r.verified || 0);
      if (left <= 0.005) return;
      list.push({
        mod: 'verify', id: r.id, date: String(r.certDate || r.date || '').slice(0, 10),
        party: r.party || '', title: r.title || '', no: '',
        amount: Math.abs(+r.amount || 0), tax: r2(left), daysLeft: certDaysLeft(r.date), src: '认证'
      });
    });
    list.sort(function (a, b) { return (a.daysLeft == null ? 9999 : a.daysLeft) - (b.daysLeft == null ? 9999 : b.daysLeft); });
    var pending = r2(list.reduce(function (a, x) { return a + x.tax; }, 0));
    var vs = vatSummary(month);
    // 认证之后本月最多能少交多少：不能超过本月销项税减已抵进项
    var canSave = r2(Math.min(pending, Math.max(0, vs.outTax - vs.inTax)));
    var expiring = list.filter(function (x) { return x.daysLeft != null && x.daysLeft <= 60; }).length;
    return { month: month, list: list, pending: pending, canSave: canSave, expiring: expiring, today: today };
  }
  // 认证有效期：自开票日起 360 天。返回剩余天数（过期返回负数）
  function certDaysLeft(date) {
    var d = String(date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    var exp = new Date(Date.parse(d + 'T00:00:00Z') + 360 * 864e5).toISOString().slice(0, 10);
    var today = new Date().toISOString().slice(0, 10);
    return Math.round((Date.parse(exp + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
  }
  // 把一张待认证票标成已认证（发票走字段，认证模块走 verified 金额）
  function certifyInvoice(id, on) {
    var arr = records('invoice'), r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r) return null;
    r.verified = on === false ? '待认证' : '已认证';
    if (on !== false && !r.certDate) r.certDate = new Date().toISOString().slice(0, 10);
    logAudit('update', 'invoice', r.id, '认证状态改为「' + r.verified + '」');
    save(true);
    return r;
  }

  /* v67：开票与「对账单口径收入」的对照（只对照，不回写）
     用户口径：应收 / 收入一律以对账单录入为准，有的是开票的、有的是不开票的；
     开票另做一套台账。所以这里不去「冲销」任何东西，只把两边摆在一起，
     让「这个月确认了多少收入、其中开了多少票」一眼可见，差多少也不报错。 */
  function billVsRevenue(month) {
    var st = ((db.stmt || {}).receivable || {})[month] || null;
    var byParty = {};
    var stamp = function (n) {
      var k = normParty(n) || '（未填客户）';
      byParty[k] = byParty[k] || { party: k, rev: 0, revNoBill: 0, billOut: 0, billIn: 0, cntOut: 0, hasDoc: false };
      return byParty[k];
    };
    var pno = noBillMap();
    // v70：收入一律取「收入单」的净额 —— 对账单导进来的收入单已经是拆过税的净额，
    // 手工录的也按同一口径；以前拿对账单含税额去比票面不含税额，差额恒等于税额。
    liveRows('income', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var o = stamp(r.party);
      var amt = +r.amount || 0;
      o.hasDoc = true;
      if (isNoBillDoc(r)) o.revNoBill = r2(o.revNoBill + amt);
      else o.rev = r2(o.rev + amt);
    });
    // 现金制 / 老数据没有收入单时，退回对账单台账（优先用拆好的净额）
    if (st && st.parties) st.parties.forEach(function (p) {
      var o = stamp(p.party);
      if (o.hasDoc) return;
      var net = p.net != null ? +p.net : (+p.added || 0);
      if (p.noBill) o.revNoBill = r2(o.revNoBill + net);
      else o.rev = r2(o.rev + net);
    });
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (!r.party) return;
      var o = stamp(r.party);
      // v69：红字票是负数，不能再取绝对值（否则冲销反而把票面推高）
      if (invoiceDir(r) === 'in') { o.billIn = r2(o.billIn + (+r.amount || 0)); }
      else { o.billOut = r2(o.billOut + (+r.amount || 0)); o.cntOut++; }
    });
    var rows = Object.keys(byParty).map(function (k) {
      var o = byParty[k];
      // 客户档案里标了「不开票」、单子上又没逐笔标 → 整户当不开票
      if (pno[k] && o.revNoBill <= 0.005 && Math.abs(o.rev) > 0.005) {
        o.revNoBill = o.rev; o.rev = 0;
      }
      o.noBill = o.revNoBill > 0.005 || !!pno[k];
      // v70：对账单新增按「含不开票」的确认收入合计展示，差额也跟这个合计比，
      // 否则不开票的客户在表里会显示「新增 0、已对平」，等于把它的收入藏起来了
      o.revAll = r2(o.rev + o.revNoBill);
      o.diff = r2(o.billOut - o.revAll);   // 正数＝开票比确认收入多（预开票 / 上期收入本期开票）
      return o;
    }).filter(function (o) { return Math.abs(o.rev) > 0.005 || Math.abs(o.revNoBill) > 0.005 || Math.abs(o.billOut) > 0.005; })
      .sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });

    var revAll = 0, outAll = 0, outCnt = 0, inAll = 0, revNoBillAll = 0;
    rows.forEach(function (o) { revAll = r2(revAll + o.rev); revNoBillAll = r2(revNoBillAll + o.revNoBill); outAll = r2(outAll + o.billOut); outCnt += o.cntOut; });
    var un = 0, noBillCnt = 0;
    rows.forEach(function (o) {
      if (o.revNoBill > 0.005) noBillCnt++;
      un = r2(un + Math.max(0, r2(o.rev - o.billOut)));
    });
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) === 'in') inAll = r2(inAll + (+r.amount || 0));
    });
    return {
      month: month, rows: rows, hasStmt: !!(st && st.parties && st.parties.length),
      revAll: revAll, revNoBillAll: revNoBillAll, outAll: outAll, outCnt: outCnt, inAll: inAll,
      // 差额对「含不开票的确认收入合计」，与表格里的「差额」列同一口径
      diffAll: r2(outAll - revAll - revNoBillAll),
      // v69：只统计「应开票但还没开」的部分；不开票的收入单独汇总成 noBillAmt
      uninvoiced: r2(un), noBillAmt: revNoBillAll, noBillCnt: noBillCnt,
      noBillList: noBillAll()
    };
  }

  /* v94 P1-2：待开票清单 —— 把「应开票还没开」那个数字拆成「哪家、哪一笔、哪个月、过没过开票期」。
     拆法：同一个月里按单据日期先进先出，票先冲最早的单 —— 剩下的就是还该开票的。
     合计必须等于 billVsRevenue(month).uninvoiced，不相等就是拆漏了（自检会写出来）。 */
  function uninvoicedList(month) {
    month = month || thisMonth();
    var b = billVsRevenue(month);
    var dueDays = +((db.settings && db.settings.invoiceDueDays) || 30) || 30;
    var today = new Date().toISOString().slice(0, 10);
    var out = [];
    /* v96 P0-1：原来「每户都把当月收入全表扫一遍」+「每户再把已累积的 out 全扫一遍」，
       两处 O(n²)：400 户 3200 单实测 1840ms。改成一次分桶建索引、户内即时累加，实测 15ms（约 123×），
       结果与原实现逐项一致（合计与行数都不变）。
       分桶键必须与 billVsRevenue 的 stamp() 同口径：normParty(r.party) || '（未填客户）'。 */
    var byParty = {};
    liveRows('income', month).forEach(function (r) {
      if (r.status === '已作废') { return; }
      if (isNoBillDoc(r)) { return; }
      var pk = (normParty(r.party) || '（未填客户）');
      (byParty[pk] = byParty[pk] || []).push(r);
    });
    Object.keys(byParty).forEach(function (pk) {
      byParty[pk].sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
    });
    b.rows.forEach(function (o) {
      var need = r2(o.rev - o.billOut);
      if (need <= 0.005) { return; }
      var docs = byParty[o.party] || [];
      // 已经开掉的票，先冲最早的几单（先进先出）；剩下的单才是还该开票的
      var left = r2(o.billOut), got = 0;
      docs.forEach(function (r) {
        var amt = Math.abs(+r.amount || 0);
        if (amt <= 0.005) { return; }
        // 票冲完了的月份，后面的单照样全额挂清单 —— 不能因为「已经冲够」就跳过
        var used = left > 0.005 ? Math.min(amt, left) : 0;
        left = r2(left - used);
        var remain = r2(amt - used);
        if (remain <= 0.005) { return; }
        got = r2(got + remain);
        var days = Math.floor((new Date(today) - new Date(r.date || today)) / 86400000);
        out.push({
          id: r.id, party: o.party, date: r.date, title: r.title || '',
          amount: amt, remain: remain, month: String(r.date || '').slice(0, 7),
          days: days, overdue: days > dueDays
        });
      });
      // 单据加起来不够（老数据 / 只从对账单台账算出来的）→ 补一条无单据的行，别把数丢了
      if (r2(need - got) > 0.005) {
        out.push({ id: '', party: o.party, date: '', title: '（这家只有对账单口径的收入、没有逐笔单据）', amount: r2(need - got), remain: r2(need - got), month: month, days: null, overdue: false });
      }
    });
    out.sort(function (x, y) {
      if (x.overdue !== y.overdue) { return x.overdue ? -1 : 1; }
      return y.remain - x.remain;
    });
    var total = 0;
    out.forEach(function (r) { total = r2(total + r.remain); });
    return {
      month: month, rows: out, total: total,
      card: b.uninvoiced, gap: r2(total - b.uninvoiced),
      matched: Math.abs(r2(total - b.uninvoiced)) <= 0.01,
      dueDays: dueDays, overdueCnt: out.filter(function (r) { return r.overdue; }).length,
      overdueAmt: r2(out.reduce(function (n, r) { return n + (r.overdue ? r.remain : 0); }, 0))
    };
  }

  /* v69：采购 × 进项票对照（应付侧的 billVsRevenue）。
     口径与应收侧一致：应付以对账单为准，进项票另做台账；这里只把两边摆在一起，不回写任何东西。
     diff = 进项票面 − 对账单采购净额：正数＝票比采购多（可能含上期采购的票），负数＝还有采购没收到票。 */
  function billVsPurchase(month) {
    var st = ((db.stmt || {}).payable || {})[month] || null;
    var byParty = {};
    var stamp = function (n) {
      var k = normParty(n) || '（未填供应商）';
      byParty[k] = byParty[k] || { party: k, pay: 0, payNoBill: 0, billIn: 0, cntIn: 0, pending: 0, hasDoc: false };
      return byParty[k];
    };
    var pno = noBillMap();
    // v70：对账单采购一律用拆好的净额；供应商标了不开票（收据/白条）就单列
    if (st && st.parties) st.parties.forEach(function (p) {
      var o = stamp(p.party);
      var net = p.net != null ? +p.net : (+p.added || 0);
      o.hasDoc = true;
      if (p.noBill) o.payNoBill = r2(o.payNoBill + net);
      else o.pay = r2(o.pay + net);
    });
    liveRows('expense', month).forEach(function (r) {
      if (r.status === '已作废' || r.src !== 'statement') return;   // 只看对账单采购，房租/工资不算采购
      var o = stamp(r.party);
      if (o.hasDoc) return;                                          // 台账已经有了，别重复累加
      o.hasDoc = true;
      var amt = +r.amount || 0;
      if (isNoBillDoc(r)) o.payNoBill = r2(o.payNoBill + amt);
      else o.pay = r2(o.pay + amt);
    });
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) !== 'in') return;
      var o = stamp(r.party || '（未填供应商）');
      o.billIn = r2(o.billIn + (+r.amount || 0));
      if (invoiceVerified(r) === 'pending') o.pending = r2(o.pending + Math.abs(+r.taxAmt || 0));
      o.cntIn++;
    });
    var rows = Object.keys(byParty).map(function (k) {
      var o = byParty[k];
      if (pno[k] && o.payNoBill <= 0.005 && Math.abs(o.pay) > 0.005) { o.payNoBill = o.pay; o.pay = 0; }
      o.noBill = o.payNoBill > 0.005 || !!pno[k];
      o.diff = r2(o.billIn - o.pay);   // 正数＝票比采购多；负数＝还有采购没收到票
      return o;
    }).filter(function (o) { return Math.abs(o.pay) > 0.005 || Math.abs(o.payNoBill) > 0.005 || Math.abs(o.billIn) > 0.005; })
      .sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    var payAll = 0, payNoBillAll = 0, inAll = 0, inCnt = 0, pendingAll = 0;
    rows.forEach(function (o) {
      payAll = r2(payAll + o.pay); payNoBillAll = r2(payNoBillAll + o.payNoBill);
      inAll = r2(inAll + o.billIn); inCnt += o.cntIn; pendingAll = r2(pendingAll + o.pending);
    });
    var noBill = 0;
    rows.forEach(function (o) { noBill = r2(noBill + Math.max(0, r2(o.pay - o.billIn))); });
    return {
      month: month, rows: rows, hasStmt: !!(st && st.parties && st.parties.length),
      payAll: payAll, payNoBillAll: payNoBillAll, inAll: inAll, inCnt: inCnt, pendingAll: pendingAll,
      diffAll: r2(inAll - payAll), noBill: noBill
    };
  }

  /* v71：票账差异 —— 「开了票没确认收入」「确认了收入没开票」各是多少，配对了多少。
     和 v70 的「收入 × 开票对照」分工：那张表看当月并排，这里看差额构成与配对进度。
     差额不是错误，是开票与确认收入的时间差。 */
  function ticketBookDiff(month) {
    var m = month || DATA_END;
    var bv = billVsRevenue(m);
    var paired = {}, pairCnt = 0;
    (db.records.invoice || []).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) === 'in') return;
      if (!r.docRef) return;
      if (String(r.date || '').slice(0, 7) !== m) return;
      var k = normParty(r.party || '') || '（未填客户）';
      paired[k] = round2((paired[k] || 0) + Math.abs(+r.amount || 0));
      pairCnt++;
    });
    var rows = (bv.rows || []).map(function (x) {
      var billOut = round2(x.billOut || 0);
      var rev = round2(x.revAll != null ? x.revAll : (x.rev || 0));
      var p = paired[normParty(x.party) || '（未填客户）'] || 0;
      return {
        party: x.party, rev: rev, billOut: billOut,
        over: round2(Math.max(0, billOut - rev)),      // 已开票、还没确认收入
        under: round2(Math.max(0, rev - billOut)),     // 已确认收入、还没开票
        paired: p, net: round2(billOut - rev)
      };
    }).filter(function (x) { return Math.abs(x.rev) > 0.005 || Math.abs(x.billOut) > 0.005 || x.paired > 0.005; });
    rows.sort(function (a, b) { return Math.abs(b.net) - Math.abs(a.net); });
    var overAll = 0, underAll = 0, pairedAll = 0;
    rows.forEach(function (x) {
      overAll = round2(overAll + x.over); underAll = round2(underAll + x.under); pairedAll = round2(pairedAll + x.paired);
    });
    return {
      month: m, rows: rows, overAll: overAll, underAll: underAll, pairedAll: pairedAll,
      pairCnt: pairCnt, revAll: round2(bv.revAll || 0), outAll: round2(bv.outAll || 0),
      hasInvoice: (bv.outCnt || 0) > 0
    };
  }

  /* v68：费用记了、钱还没付 —— 一键转成应付。
     这是基本模式里最常走的一条路：月末把房租/水电/服务费按权责发生制记进费用，
     但钱下个月才付。以前这笔费用没有任何「欠着」的载体，于是：
       · 勾稽第 19 项（权益可推导性）差一笔；
       · 勾稽第 21 项（间接法）经营现金净额比净利润多这一笔；
       · 「该付名单」里也看不到它，付钱时又手工补一张应付单。
     这里按「费用金额 − 已付金额 − 已挂过的应付」算差额，差额补一张应付单（src:'expense'）。 */
  function expenseToPayable(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var rows = liveRows('expense', m);
    var made = [], skipped = [], total = 0;
    rows.forEach(function (r) {
      var amt = Math.abs(+r.amount || 0);
      if (amt <= 0.005) return;
      var paid = Math.abs(+(r.actualOut != null ? r.actualOut : 0) || 0);
      // 报销冲抵借支的那部分不产生现金流出，也不算「欠供应商」——要一起减掉
      var off = Math.abs(+r.offset || 0);
      var gap = round2(amt - paid - off);
      if (gap <= 0.005) return;
      // 已经挂过就不再挂（同一个 expense 只挂一次）
      var had = (db.records.payable || []).filter(function (p) {
        return live(p) && p.src === 'expense' && p.linkedDoc === r.id;
      })[0];
      if (had) { skipped.push({ id: r.id, title: r.title, payable: had.id }); return; }
      total = round2(total + gap);
      made.push({ exp: r, gap: gap });
    });
    if (opt.dry) {
      return { month: m, count: made.length, amount: total, list: made.map(function (x) {
        return { id: x.exp.id, title: x.exp.title, party: x.exp.party || '', amount: x.gap, date: String(x.exp.date || '') };
      }), skipped: skipped.length, dry: true };
    }
    var ids = [];
    made.forEach(function (x) {
      var e = x.exp;
      var p = addRecord('payable', {
        date: String(e.date || '').slice(0, 10) || (m + '-28'),
        title: (e.title || '费用') + ' · 未付',
        party: e.party || '待定供应商', dim: e.dim || '',
        amount: x.gap, openAmt: x.gap, status: '处理中',
        src: 'expense', linkedDoc: e.id,
        dueDate: e.dueDate || '',
        note: '由费用单「' + (e.title || '') + '」未付部分转入'
      }, { silent: true });
      if (p) ids.push(p.id);
    });
    if (ids.length) { rebuildRecvPaySeries(); save(); logAudit('create', 'payable', { ids: ids, from: 'expense' }); }
    return { month: m, count: ids.length, amount: total, ids: ids, skipped: skipped.length, dry: false };
  }

  // 费用按功能分类（准则第八十一条：营业成本 / 销售费用 / 管理费用 / 研发费用 / 财务费用）
  // 财务费用与营业外支出以前都被算进管理费用：利息支出跑进管理费用会让营业利润虚高，
  // 营业外支出跑进营业利润则让「营业利润」混入非经营损益。
  // 折旧按功能归属分摊到管理费用/营业成本（管理口径默认管理费用；母资产 budgetItem 可指定「营业成本/销售/研发」）。
  // 这是 v14 折旧引擎接入利润表的关键：否则折旧只进资产负债表累计折旧，间接法核对的 depM 无利润表对应项。
  function depreciationBreak(month) {
    var admin = 0, cost = 0, sell = 0, rd = 0;
    (db.records.asset || []).forEach(function (r) {
      if (!live(r) || r.source !== 'depreciation' || r.depMonth !== month) return;
      var a = (db.records.asset || []).filter(function (x) { return x.id === r.assetId; })[0];
      var b = String((a && a.budgetItem) || '');
      var amt = +r.dep || 0;
      if (b.indexOf('营业成本') >= 0) cost += amt;
      else if (b.indexOf('销售') >= 0) sell += amt;
      else if (b.indexOf('研发') >= 0) rd += amt;
      else admin += amt;
    });
    return { admin: r2(admin), cost: r2(cost), sell: r2(sell), rd: r2(rd) };
  }
  function expenseBreak(month) {
    var sell = 0, admin = 0, rd = 0, fin = 0, nonOpOut = 0, costIn = 0;
    // v43：不再只看「日期落在本月的单」，而是问每条费用单「本月该进多少」——
    // 常年房租/保险按月摊、押金不进损益，都靠 amortShareOf 一个口子算。
    // 一次性费用的 amortShareOf 就等于「日期在本月才算金额」，所以老数据结果一位不变。
    records('expense').forEach(function (r) {
      if (r.status === '已作废') return;
      var a = amortShareOf(r, month);
      if (a <= 0.005) return;
      var b = String(r.budgetItem || '');
      if (b.indexOf('财务') >= 0) fin += a;
      else if (b.indexOf('营业外') >= 0) nonOpOut += a;
      // v72：采购货款、卖废料的成本要进营业成本，不能挂在管理费用里 ——
      // 挂错一行，毛利就从正数变 0，利润表最上面两行全失真。
      else if (b.indexOf('营业成本') >= 0 || b.indexOf('其他业务支出') >= 0) costIn += a;
      else if (b.indexOf('销售') >= 0) sell += a;
      else if (b.indexOf('研发') >= 0) rd += a;
      else admin += a;
    });
    return { sell: r2(sell), admin: r2(admin), rd: r2(rd), fin: r2(fin), nonOpOut: r2(nonOpOut), costIn: r2(costIn) };
  }
  // 本月实际进损益的费用合计（摊销口径），给 KPI 与图表用
  function expenseMonthTotal(month) {
    var t = 0;
    records('expense').forEach(function (r) {
      if (r.status === '已作废') return;
      t = r2(t + amortShareOf(r, month));
    });
    return t;
  }

  // 收入里不属于「营业收入」的部分：投资收益（营业利润之上）、营业外收入（营业利润之下）
  // v72：另外把「其他业务收入」单独拎出来 —— 它是营业收入的一部分（准则第八十一条），
  // 但基本模式里常用来记卖废料、零星出租这类钱，利润表要在营业收入下面给一行交代。
  function incomeSplit(month) {
    var invest = 0, nonOp = 0, otherBiz = 0;
    monthly('income', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var d = String(r.dim || '');
      var a = +r.amount || 0;
      if (d === '投资收益') invest += a;
      else if (d === '营业外收入') nonOp += a;
      else if (d === '其他业务') otherBiz += a;
    });
    return { invest: r2(invest), nonOp: r2(nonOp), otherBiz: r2(otherBiz) };
  }
  // v72：营业收入 = 收入合计 − 投资收益 − 营业外收入。
  // KPI 以前直接用 total('income')，于是一笔政府补助就把「收入目标达成」顶到超额，
  // 而利润表那边的营业收入是剔过的 —— 同一页两个口径，必须统一到这里。
  function bizRev(month) {
    var sp = incomeSplit(month);
    return r2(total('income', month) - sp.invest - sp.nonOp);
  }

  /* ---------- v29：标准成本与实际对比（材料 / 人工 / 制造费用 三段差异） ----------
     口径说明（重要，写在代码里免得下次又猜）：
       1) 标准成本不是凭空算的 —— 它是「这个月的目标」，来源两处：
          ① 成本记录上手工填的 stdUnit（单位标准成本）× qty（业务量）；
          ② 没填就看预算模块里 costStd 预算的实际数（target/amount）。
          两个都没有 ⇒ standard=null，只报实际，绝不编一个标准出来。
       2) 实际成本 = 成本模块当月归集额。但它里面已经含了「折旧归集」那条（制造费用池），
          而成本模块自己不会产生折旧记录，所以这里不再叠加 depreciationBreak(month).cost，
          否则制造费用会被算两遍。折旧只通过费用侧进利润表，这个函数的用途是「成本差异分析」。
       3) 标准成本合计按与标准同口径的池子求和（只加有标准的分段），
          否则「实际 100 万里只有 60 万有标准」时直接相减会得出一个假差异。
       4) 差异符号：负数 = 实际低于标准（有利差异，省钱），正数 = 超支。
          成本池按「性质」归段，不按池名硬编码，用户改了成本池名称也不会漏。 */
  var COST_SEGMENTS = [
    { k: 'material', name: '直接材料', keywords: ['材料', '原料', '辅料', '外购', '采购'] },
    { k: 'labor', name: '直接人工', keywords: ['人工', '工资', '薪酬', '劳务'] },
    { k: 'overhead', name: '制造费用', keywords: ['制造', '折旧', '能耗', '水电', '车间', '共享', '分摊', '其他'] }
  ];
  function costSegmentOf(pool) {
    var p = String(pool || '');
    for (var i = 0; i < COST_SEGMENTS.length; i++) {
      var seg = COST_SEGMENTS[i];
      for (var j = 0; j < seg.keywords.length; j++) {
        if (p.indexOf(seg.keywords[j]) >= 0) return seg.k;
      }
    }
    return 'overhead';   // 认不出来就归制造费用，至少不会凭空消失
  }
  function costStdFromBudget(month) {
    var out = null;
    monthly('budget', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var tag = String(r.dim || '') + String(r.budgetItem || '');
      if (tag.indexOf('标准成本') < 0 && tag.indexOf('标准') < 0) return;
      var v = +r.amount || 0;
      if (!v && +r.target) v = +r.target || 0;
      if (v) out = (out || 0) + v;
    });
    return out;
  }
  /* ---------- v30：差异下钻 —— 价格差异 / 用量差异 ----------
     标准成本法的双因素分解（成本记录粒度）：
       设 ac = 实际金额（amount）、aq = 实际用量（qty）、sp = 标准单价、sq = 标准用量
       若记录上填了 sp / sq：
         价格差异 = (实际单价 − 标准单价) × 实际用量，其中实际单价 = ac / aq
         用量差异 = (实际用量 − 标准用量) × 标准单价
       若只填了 stdUnit（单位标准成本 = 单价 × 单耗 的合成值）而没有 sp/sq：
         只能算一个整体差异，标 basis:'unit'，不硬拆（拆出来是假的）
     符号沿用成本差异表：正数 = 超支（不利），负数 = 省钱（有利）。 */
  function costStdDetail(month, segKey) {
    var out = [];
    monthly('cost', month).forEach(function (r) {
      if (r.status === '已作废') return;
      if (segKey && segKey !== 'all' && costSegmentOf(r.pool || r.dim) !== segKey) return;
      var ac = r2(+r.amount || 0);
      var aq = +r.qty || 0;
      var su = +r.stdUnit || 0;
      var sp = +r.stdPrice || 0;
      var sq = +r.stdQty || 0;
      var std = null, priceVar = null, qtyVar = null, basis = 'none';
      if (sp > 0 && aq > 0) {
        // 有标准单价：价格差异一定能算；用量差异需要标准用量
        priceVar = r2((ac / aq - sp) * aq);
        if (sq > 0) { qtyVar = r2((aq - sq) * sp); std = r2(sp * sq); basis = 'price-qty'; }
        else { std = r2(sp * aq); basis = 'price'; }
      } else if (su > 0 && aq > 0) {
        std = r2(su * aq); basis = 'unit';
      }
      var varAmt = (std == null) ? null : r2(ac - std);
      // v31：这个标准值是物料标准表带出来的吗？（下钻表打标，让人知道去哪改）
      var mh = null;
      try { mh = materialFind(r.title || ''); } catch (e) { mh = null; }
      var fromMat = !!(mh && ((+mh.stdPrice > 0 && sp === +mh.stdPrice) || (+mh.stdQty > 0 && sq === +mh.stdQty)));
      out.push({
        id: r.id, date: r.date, title: r.title, party: r.party || '',
        seg: costSegmentOf(r.pool || r.dim),
        amount: ac, qty: aq, stdUnit: su > 0 ? su : null,
        stdPrice: sp > 0 ? sp : null, stdQty: sq > 0 ? sq : null,
        actualPrice: aq > 0 ? r2(ac / aq) : null,
        std: std, variance: varAmt, fromMaterial: fromMat, materialName: fromMat ? mh.name : '',
        priceVar: priceVar, qtyVar: qtyVar, basis: basis
      });
    });
    out.sort(function (a, b) { return Math.abs((b.variance == null ? 0 : b.variance)) - Math.abs((a.variance == null ? 0 : a.variance)); });
    var tot = { amount: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0, noStd: 0 };
    out.forEach(function (x) {
      tot.amount += x.amount;
      if (x.std != null) { tot.std += x.std; tot.variance += (x.variance || 0); }
      else tot.noStd++;
      if (x.priceVar != null) tot.priceVar += x.priceVar;
      if (x.qtyVar != null) tot.qtyVar += x.qtyVar;
    });
    return {
      month: month, seg: segKey || 'all', rows: out,
      amount: r2(tot.amount), standard: r2(tot.std), variance: r2(tot.variance),
      priceVar: r2(tot.priceVar), qtyVar: r2(tot.qtyVar), noStd: tot.noStd,
      count: out.length
    };
  }

  // 区间下钻：逐月合并（标准缺月不影响其它月）
  function costStdDetailRange(from, to, segKey) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var rows = [], tot = { amount: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0, noStd: 0 };
    MONTHS.forEach(function (m) {
      if (m < lo || m > hi) return;
      var d = costStdDetail(m, segKey);
      rows = rows.concat(d.rows);
      tot.amount += d.amount; tot.std += d.standard; tot.variance += d.variance;
      tot.priceVar += d.priceVar; tot.qtyVar += d.qtyVar; tot.noStd += d.noStd;
    });
    rows.sort(function (a, b) { return Math.abs(b.variance == null ? 0 : b.variance) - Math.abs(a.variance == null ? 0 : a.variance); });
    return {
      from: lo, to: hi, seg: segKey || 'all', rows: rows, count: rows.length,
      amount: r2(tot.amount), standard: r2(tot.std), variance: r2(tot.variance),
      priceVar: r2(tot.priceVar), qtyVar: r2(tot.qtyVar), noStd: tot.noStd
    };
  }

  // 单月：三段标准 vs 实际，返回 {rows, actual, standard, variance, coverage, qty, sources}
  function costStdCompare(month) {
    var acc = { material: { a: 0, s: 0 }, labor: { a: 0, s: 0 }, overhead: { a: 0, s: 0 } };
    var qty = 0, stdQty = 0, hasUnitStd = false, recStdTotal = 0;
    monthly('cost', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var seg = costSegmentOf(r.pool || r.dim);
      var a = +r.amount || 0;
      var q = +r.qty || 0;
      acc[seg].a += a;
      if (q) { qty += q; stdQty += q; }
      var su = +r.stdUnit || 0;
      var spc = +r.stdPrice || 0, sqc = +r.stdQty || 0;
      if (spc > 0 && sqc > 0) {                     // v32：整条标准 = 标准单价 × 标准用量（物料标准表带出的就是这两个）
        acc[seg].s += spc * sqc; hasUnitStd = true; recStdTotal += spc * sqc;
      } else if (su > 0 && q > 0) {
        acc[seg].s += su * q; hasUnitStd = true; recStdTotal += su * q;
      }
    });
    // 记录上没填单位标准成本 → 退到预算里的标准成本总额
    var budgetStd = costStdFromBudget(month);
    var stdSum = 0;
    COST_SEGMENTS.forEach(function (sg) { stdSum += acc[sg.k].s; });
    var standardSource = 'none';
    if (stdSum > 0) standardSource = 'unit';
    else if (budgetStd != null && budgetStd > 0) { stdSum = budgetStd; standardSource = 'budget'; }
    var actualSum = 0;
    var rows = COST_SEGMENTS.map(function (sg) {
      var a = r2(acc[sg.k].a);
      var hasStd = acc[sg.k].s > 0 || (standardSource === 'budget' && a > 0);
      var std = acc[sg.k].s > 0 ? r2(acc[sg.k].s) : null;   // null = 本段没有标准（不编 0 出来）
      actualSum += a;
      return { k: sg.k, name: sg.name, actual: a, stdInline: r2(acc[sg.k].s), std: std };
    });
    // 预算口径的标准只有一个总额，按各段实际占比拆回去（并注明是拆的）
    if (standardSource === 'budget' && actualSum > 0) {
      rows.forEach(function (rw) {
        rw.std = r2(stdSum * (rw.actual / actualSum));
        rw.synth = true;
      });
    }
    var variance = r2(actualSum - stdSum);
    return {
      month: month, rows: rows, actual: r2(actualSum),
      standard: standardSource === 'none' ? null : r2(stdSum),
      variance: standardSource === 'none' ? null : variance,
      rate: (standardSource !== 'none' && stdSum) ? Math.round(variance / stdSum * 1000) / 10 : null,
      qty: qty, stdSource: standardSource, hasUnitStd: hasUnitStd,
      budgetStd: budgetStd == null ? null : r2(budgetStd), recStdTotal: r2(recStdTotal)
    };
  }
  // 区间（月/季/年）：逐月累加，标准缺月不影响其它月
  function costStdCompareRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var accBy = { material: { a: 0, s: 0 }, labor: { a: 0, s: 0 }, overhead: { a: 0, s: 0 } };
    var actual = 0, standard = 0, anyStd = false, qty = 0, months = 0;
    MONTHS.forEach(function (m) {
      if (m < lo || m > hi) return;
      var c = costStdCompare(m);
      months++;
      actual += c.actual; qty += c.qty;
      c.rows.forEach(function (rw) {
        accBy[rw.k].a += rw.actual;
        if (rw.std != null) { accBy[rw.k].s += rw.std; }
      });
      if (c.standard != null) { standard += c.standard; anyStd = true; }
    });
    var rows = COST_SEGMENTS.map(function (sg) {
      var a = r2(accBy[sg.k].a), st = r2(accBy[sg.k].s);
      return { k: sg.k, name: sg.name, actual: a, std: anyStd ? st : null, stdInline: st };
    });
    return {
      from: lo, to: hi, months: months, rows: rows, actual: r2(actual), qty: qty,
      standard: anyStd ? r2(standard) : null,
      variance: anyStd ? r2(actual - standard) : null,
      rate: (anyStd && standard) ? Math.round((actual - standard) / standard * 1000) / 10 : null
    };
  }

  /* ---------- v32：成本按物料汇总 ----------
     把成本记录按「物料」归组，一眼看出哪种料超支最多、是买贵了还是用多了。
     归组键：事项名里能匹配到「物料标准表」里的物料名就用它（长名优先，同 materialFind），
     匹配不到就并入「（未匹配物料）」一组，绝不丢数。
     单条的算法与 costStdDetail 完全一致（有标准单价/用量就拆价格与用量，只有单位标准成本就整体比）。 */
  function _cmSegRows(recs) {
    var out = [];
    (recs || []).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var ac = r2(+r.amount || 0);
      var aq = +r.qty || 0;
      var su = +r.stdUnit || 0, sp = +r.stdPrice || 0, sq = +r.stdQty || 0;
      var std = null, priceVar = null, qtyVar = null, basis = 'none';
      if (sp > 0 && aq > 0) {
        priceVar = r2((ac / aq - sp) * aq);
        if (sq > 0) { qtyVar = r2((aq - sq) * sp); std = r2(sp * sq); basis = 'price-qty'; }
        else { std = r2(sp * aq); basis = 'price'; }
      } else if (su > 0 && aq > 0) {
        std = r2(su * aq); basis = 'unit';
      }
      out.push({ rec: r, amount: ac, qty: aq, std: std, priceVar: priceVar, qtyVar: qtyVar,
        variance: (std == null ? null : r2(ac - std)), basis: basis });
    });
    return out;
  }
  function costByMaterial(month) {
    return _costByMaterialOf(function () { return monthly('cost', month); }, month);
  }
  function costByMaterialRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    return _costByMaterialOf(function () {
      var all = [];
      MONTHS.forEach(function (m) { if (m >= lo && m <= hi) all = all.concat(monthly('cost', m)); });
      return all;
    }, lo === hi ? lo : (lo + ' 至 ' + hi));
  }
  function _costByMaterialOf(getRecs, label) {
    var rows = _cmSegRows(getRecs());
    var map = {}, order = [];
    rows.forEach(function (x) {
      var hit = null;
      try { hit = materialFind(x.rec.title || x.rec.material || ''); } catch (e) { hit = null; }
      // 匹配不到物料名的，按成本池（材料/人工/制造费用…）单独成组，不把不同计量的数加在一起
      var name = hit ? String(hit.name) : ('其他 · ' + String(x.rec.pool || x.rec.dim || '成本'));
      if (!(name in map)) {
        map[name] = { name: name, unit: hit ? String(hit.unit || '') : '', matched: !!hit,
          amount: 0, qty: 0, stdQty: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0,
          hasStd: false, canSplit: false, count: 0, basis: 'none', ids: [] };
        order.push(name);
      }
      var g = map[name];
      g.amount += x.amount; g.qty += x.qty; g.count++; g.ids.push(x.rec.id);
      if (x.std != null) { g.std += x.std; g.variance += (x.variance || 0); g.hasStd = true; }
      if (+x.rec.stdQty > 0) g.stdQty += +x.rec.stdQty;
      if (x.priceVar != null) g.priceVar += x.priceVar;
      if (x.qtyVar != null) g.qtyVar += x.qtyVar;
      if (x.basis === 'price-qty') g.canSplit = true;
    });
    var groups = order.map(function (nm) {
      var g = map[nm];
      var unsplit = g.hasStd ? r2(g.variance - (g.canSplit ? g.priceVar + g.qtyVar : 0)) : null;
      return {
        name: g.name, unit: g.unit, matched: g.matched, count: g.count,
        amount: r2(g.amount), qty: Math.round(g.qty * 100) / 100,
        stdQty: Math.round(g.stdQty * 100) / 100,
        standard: g.hasStd ? r2(g.std) : null,
        variance: g.hasStd ? r2(g.variance) : null,
        priceVar: g.canSplit ? r2(g.priceVar) : null,
        qtyVar: g.canSplit ? r2(g.qtyVar) : null,
        unsplit: unsplit, ids: g.ids,
        basis: g.canSplit ? 'price-qty' : (g.hasStd ? 'unit' : 'none')
      };
    });
    groups.sort(function (a, b) { return Math.abs(b.variance == null ? 0 : b.variance) - Math.abs(a.variance == null ? 0 : a.variance); });
    var tot = { amount: 0, standard: 0, variance: 0, matched: 0, unmatched: 0 };
    groups.forEach(function (g) {
      tot.amount += g.amount;
      if (g.standard != null) { tot.standard += g.standard; tot.variance += (g.variance || 0); }
      if (g.matched) tot.matched++; else tot.unmatched++;
    });
    return {
      label: label, groups: groups, count: groups.length,
      amount: r2(tot.amount),
      standard: groups.some(function (g) { return g.standard != null; }) ? r2(tot.standard) : null,
      variance: groups.some(function (g) { return g.variance != null; }) ? r2(tot.variance) : null,
      matched: tot.matched, unmatched: tot.unmatched
    };
  }

  /* ---------- v33：成本按部门（承担主体）汇总 ----------
     模块副标题一直写着「部门承接结构分析」，但结构卡按的是成本池（材料/人工/制造费用），
     看不出「哪个部门吃掉了多少成本」。这里按 party（生产中心/运营中心/职能中心…）归集，
     并带上标准成本与差异，顺带算出各部门占比。 */
  function costByParty(month) {
    return _costByPartyOf(function () { return monthly('cost', month); }, month);
  }
  function costByPartyRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    return _costByPartyOf(function () {
      var all = [];
      MONTHS.forEach(function (m) { if (m >= lo && m <= hi) all = all.concat(monthly('cost', m)); });
      return all;
    }, lo === hi ? lo : (lo + ' 至 ' + hi));
  }
  function _costByPartyOf(getRecs, label) {
    var rows = _cmSegRows(getRecs());
    var map = {}, order = [];
    rows.forEach(function (x) {
      var name = String(x.rec.party || x.rec.dim || '未指定部门');
      if (!(name in map)) {
        map[name] = { name: name, amount: 0, qty: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0,
          hasStd: false, canSplit: false, count: 0, pools: {}, ids: [] };
        order.push(name);
      }
      var g = map[name];
      g.amount += x.amount; g.qty += x.qty; g.count++; g.ids.push(x.rec.id);
      var pool = String(x.rec.pool || x.rec.dim || '其他');
      g.pools[pool] = r2((g.pools[pool] || 0) + x.amount);
      if (x.std != null) { g.std += x.std; g.variance += (x.variance || 0); g.hasStd = true; }
      if (x.priceVar != null) g.priceVar += x.priceVar;
      if (x.qtyVar != null) g.qtyVar += x.qtyVar;
      if (x.basis === 'price-qty') g.canSplit = true;
    });
    var total = r2(sum(order, function (nm) { return map[nm].amount; }));
    var parts = order.map(function (nm) {
      var g = map[nm];
      return {
        name: g.name, count: g.count,
        amount: r2(g.amount), qty: Math.round(g.qty * 100) / 100,
        share: total > 0 ? g.amount / total : 0,
        standard: g.hasStd ? r2(g.std) : null,
        variance: g.hasStd ? r2(g.variance) : null,
        priceVar: g.canSplit ? r2(g.priceVar) : null,
        qtyVar: g.canSplit ? r2(g.qtyVar) : null,
        pools: g.pools, ids: g.ids
      };
    }).sort(function (a, b) { return b.amount - a.amount; });
    return {
      label: label, parties: parts, count: parts.length, amount: total,
      hasStd: parts.some(function (p) { return p.standard != null; }),
      variance: parts.some(function (p) { return p.variance != null; })
        ? r2(sum(parts, function (p) { return p.variance || 0; })) : null
    };
  }

  /* ---------- v31：物料标准表 ----------
     标准单价 / 标准用量本来要一条条成本记录手填，几十种物料时会很累。
     这里维护一张「物料 → 标准单价 / 标准用量 / 单位」的表，录成本时按事项里的物料名自动带出。
     匹配规则：事项名称里包含物料名（长名优先），避免「钢板」抢在「镀锌钢板」前面。 */
  function materials() {
    return Array.isArray(db.materials) ? db.materials : (db.materials = []);
  }
  function materialList() {
    return materials().map(function (m) {
      return { id: m.id, name: m.name || '', unit: m.unit || '', stdPrice: +m.stdPrice || 0, stdQty: +m.stdQty || 0,
        taxRate: m.taxRate == null ? '' : String(m.taxRate) };
    });
  }
  function materialAdd(row) {
    row = row || {};
    var name = String(row.name || '').trim();
    if (!name) return { error: '物料名称不能为空' };
    var list = materials();
    var dup = list.filter(function (m) { return String(m.name || '').trim() === name; })[0];
    var rec = {
      id: dup ? dup.id : ('m' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)),
      name: name,
      unit: String(row.unit || '').trim(),
      stdPrice: +row.stdPrice || 0,
      stdQty: +row.stdQty || 0,
      taxRate: String(row.taxRate == null ? '' : row.taxRate).trim(),
      updatedAt: new Date().toISOString()
    };
    if (dup) { Object.assign(dup, rec); }
    else list.push(rec);
    save();
    return { ok: true, item: rec, replaced: !!dup };
  }
  // v71：物料/服务税率 —— 开票明细行选物料时自动带出税率（13% 的货、6% 的服务不用每次手选）
  function materialRate(name) {
    var t = String(name || '').trim();
    if (!t) return '';
    var hit = null;
    materials().forEach(function (m) {
      if (!m || !String(m.name || '').trim()) return;
      if (String(m.name).trim() === t) hit = m;
    });
    if (!hit) {
      materials().forEach(function (m) {
        if (hit || !m || !String(m.name || '').trim()) return;
        if (t.indexOf(String(m.name).trim()) >= 0) hit = m;
      });
    }
    return hit && hit.taxRate ? String(hit.taxRate) : '';
  }
  function materialDel(id) {
    var list = materials();
    var before = list.length;
    db.materials = list.filter(function (m) { return m.id !== id; });
    if (db.materials.length === before) return { error: '没找到这条物料' };
    save();
    return { ok: true };
  }
  function materialFind(text) {
    var t = String(text || '').trim();
    if (!t) return null;
    var list = materials().filter(function (m) { return String(m.name || '').trim() && (+m.stdPrice || +m.stdQty); });
    if (!list.length) return null;
    // 长名优先，避免短物料名命中长物料名的一部分
    list.sort(function (a, b) { return String(b.name).length - String(a.name).length; });
    for (var i = 0; i < list.length; i++) {
      var nm = String(list[i].name).trim();
      if (t.indexOf(nm) >= 0) return list[i];
    }
    return null;
  }
  /* 按物料名给一条成本记录补标准字段：只在用户没自己填时才补，
     返回补了哪些键（供 UI 提示「已按物料标准表带出」）。 */
  function applyMaterialStd(rec) {
    if (!rec || typeof rec !== 'object') return [];
    var hit = materialFind(rec.title || rec.material || '');
    if (!hit) return [];
    var filled = [];
    if (+hit.stdPrice > 0 && !(+rec.stdPrice > 0)) { rec.stdPrice = +hit.stdPrice; filled.push('stdPrice'); }
    if (+hit.stdQty > 0 && !(+rec.stdQty > 0)) { rec.stdQty = +hit.stdQty; filled.push('stdQty'); }
    if (hit.unit && !rec.materialUnit) rec.materialUnit = hit.unit;
    return filled;
  }
  /* 成本记录里哪些条目的标准值来自物料表（下钻表上打标 + 汇总覆盖率） */
  function materialStdCoverage(month) {
    var total = 0, fromMat = 0, missing = [];
    monthly('cost', month).forEach(function (r) {
      if (r.status === '已作废') return;
      total++;
      var hit = materialFind(r.title || r.material || '');
      if (!hit) { if (!(+r.stdPrice > 0) && !(+r.stdQty > 0)) missing.push(r.title || r.id); return; }
      if ((+hit.stdPrice > 0 && (+r.stdPrice || 0) === +hit.stdPrice) ||
          (+hit.stdQty > 0 && (+r.stdQty || 0) === +hit.stdQty)) fromMat++;
    });
    return { total: total, fromMaterial: fromMat, missing: missing, materials: materials().length };
  }
  /* 批量导入物料标准表：一行一个物料（物料名 / 标准单价 / 标准用量 / 单位） */
  function importMaterials(rows, opt) {
    opt = opt || {};
    var res = { added: 0, replaced: 0, skipped: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    function findCol(names) {
      for (var i = 0; i < names.length; i++) for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
      for (var q = 0; q < names.length; q++) for (var h = 0; h < head.length; h++) {
        if (head[h] && (head[h].indexOf(names[q]) >= 0 || names[q].indexOf(head[h]) >= 0)) return h;
      }
      return -1;
    }
    var cName = findCol(['物料名称', '物料', '品名', '材料名称', '名称', '物料名']);
    var cPrice = findCol(['标准单价', '单价', '标准价格']);
    var cQty = findCol(['标准用量', '用量', '标准耗量', '单耗']);
    var cUnit = findCol(['单位', '计量单位']);
    if (cName < 0) return { added: 0, replaced: 0, skipped: 0, errors: ['表头里找不到「物料名称」列'] };
    for (var i = 1; i < rows.length; i++) {
      var row = rows[i] || [];
      var name = String(row[cName] == null ? '' : row[cName]).trim();
      if (!name) { res.skipped++; continue; }
      var pr = cPrice >= 0 ? parseFloat(String(row[cPrice] == null ? '' : row[cPrice]).replace(/[¥,，\s]/g, '')) : 0;
      var qt = cQty >= 0 ? parseFloat(String(row[cQty] == null ? '' : row[cQty]).replace(/[,，\s]/g, '')) : 0;
      var r = materialAdd({ name: name, unit: cUnit >= 0 ? row[cUnit] : '', stdPrice: isNaN(pr) ? 0 : pr, stdQty: isNaN(qt) ? 0 : qt });
      if (r.error) { res.errors.push('第 ' + (i + 1) + ' 行：' + r.error); continue; }
      if (r.replaced) res.replaced++; else res.added++;
    }
    logAudit('import', 'material', { label: '导入物料标准表 ' + (res.added + res.replaced) + ' 条' });
    save(true);
    return res;
  }

  // 单月各科目金额（不含排版），供单月表与区间累计共用
  function monthFigures(month) {
    // v77 P0-3：按 (month, dataRev, taxRate, modulesOff) memo。
    // 一次 monthFigures 连调 incomeSplit/total/depreciationBreak/taxSplit/expenseBreak/
    // disposalSplit/writeOffSplit 八个函数各扫一遍表；onePager 又调 3 次、区间利润表逐月累加。
    // dataRev 由 dropIndex() 递增；taxRate/app.js:7089 与 modulesOff 直接改设置不推进 dataRev，
    // 所以键里必须带上这两项（照 reconcileCached 的先例），否则改税率后利润表停在旧数。
    var _mfEnv = dataRev + '|' + ((db.reports && db.reports.taxRate) || 0.25) + '|' + ((db.settings && db.settings.modulesOff || []).length);
    var _mfC = monthFigures._cache || (monthFigures._cache = { env: '', m: {} });
    if (_mfC.env !== _mfEnv) { _mfC.env = _mfEnv; _mfC.m = {}; }
    if (_mfC.m[month]) return _mfC.m[month];
    var inc = incomeSplit(month);
    var rev = r2(total('income', month) - inc.invest - inc.nonOp);
    var dbk = depreciationBreak(month);
    var cost = r2(total('cost', month) + dbk.cost);
    var payroll = total('payroll', month);
    var tx = taxSplit(month);
    var eb = expenseBreak(month);
    // 折旧按功能并入三项费用 + 营业成本。保留 expenseBreak 原义（仅 expense 模块），
    // 利润表口径 = expenseBreak + depreciationBreak，两边分别可追溯。
    eb.sell = r2(eb.sell + dbk.sell);
    eb.admin = r2(eb.admin + dbk.admin);
    eb.rd = r2(eb.rd + dbk.rd);
    var taxSurcharge = tx.sur;          // 只含附加税费 / 印花税等，不含增值税与所得税
    var incomeTax = tx.cit;             // 直接取税务模块「企业所得税计提」，不再按 25% 估算
    // v72：费用单里标了「费用归属 = 营业成本 / 其他业务支出」的，并进营业成本
    var costAll = r2(cost + eb.costIn);
    var periodExpense = r2(eb.sell + eb.admin + eb.rd + eb.fin);   // 期间费用合计（含财务费用）
    var grossProfit = r2(rev - costAll);
    // 营业利润 = 毛利 − 期间费用 − 职工薪酬 − 税金及附加 + 投资收益
    var opProfit = r2(grossProfit - periodExpense - payroll - taxSurcharge + inc.invest);
    // 利润总额 = 营业利润 + 营业外收入 − 营业外支出
    // v16：资产处置损益并进营业外收支。注意不能塞进 incomeSplit —— 那里被 rev 用「收入合计 − 投资收益 − 营业外收入」
    // 反推营业收入，塞进去会把处置利得当成负的营业收入。
    var dsp = disposalSplit(month);
    // v43：核销的坏账进营业外支出（应付豁免进营业外收入）—— 见 writeOff 注释里的准则依据。
    // 不进这一行的话，核销会让资产负债表上的应收减少、而权益不动，平衡差额里就多一个说不清的尾巴。
    var wo = writeOffSplit(month);
    // v79：差额核销（抹零/取整/现金折扣）也在这里落损益 ——
    // 少收的进营业外支出、多收的进营业外收入；policy='hold' 的单只挂账不上损益。
    var df = diffSplit(month);
    var nonOpIn = r2(inc.nonOp + dsp.gain + wo.gain + df.income);
    var nonOpOut = r2(eb.nonOpOut + dsp.loss + wo.loss + df.expense);
    var profitTotal = r2(opProfit + nonOpIn - nonOpOut);
    var netProfit = r2(profitTotal - incomeTax);
    var rate = (db.reports && db.reports.taxRate) || 0.25;
    var _mfOut = {
      rev: rev, cost: costAll, expense: periodExpense, payroll: r2(payroll),
      otherBiz: inc.otherBiz,
      taxSurcharge: r2(taxSurcharge), rate: rate,
      sell: eb.sell, admin: eb.admin, rd: eb.rd, fin: eb.fin,
      investIncome: inc.invest, nonOpIn: nonOpIn, nonOpOut: nonOpOut,
      diffExpense: df.expense, diffIncome: df.income, diffHold: df.hold,
      vat: tx.vat, iit: tx.iit, taxOther: tx.other,
      grossProfit: grossProfit, opProfit: opProfit, profitTotal: profitTotal,
      incomeTax: r2(incomeTax), netProfit: netProfit
    };
    _mfC.m[month] = _mfOut;
    return _mfOut;
  }

  /* 利润表行（按《小企业会计准则》第八十一条的功能分类列报）
     以前只到「营业毛利 / 营业利润 / 利润总额 / 净利润」四行，缺财务费用、
     投资收益、营业外收支，且营业外收入/支出被硬编码成 0 —— 准则要求的行次
     列不全，会计拿去对外报是过不了关的。现在按第八十一条补全：
       一、营业收入 − 营业成本 − 税金及附加 − 销售/管理/研发/财务费用 + 投资收益 = 营业利润
       二、营业利润 + 营业外收入 − 营业外支出 = 利润总额
       三、利润总额 − 所得税费用 = 净利润
     「营业毛利」与「职工薪酬」保留为辅助行（aux），不参与准则行次编号：
     本项目职工薪酬单独成模块、没有分摊进成本费用，单列是为了不让人误以为重复计算。 */
  function statementRows(f) {
    var rows = [
      { label: '一、营业收入', value: f.rev, level: 0, strong: true }
    ];
    // v72：其他业务收入是营业收入的一部分，但用户常用来记卖废料、零星出租，
    // 不单列一行就看不出「这个月收入里有 30 万不是主营」。有数才显示，没数不占行。
    if ((+f.otherBiz || 0) > 0.005) {
      rows.push({ label: '其中：其他业务收入', value: f.otherBiz, level: 1, aux: true });
    }
    rows.push(
      { label: '减：营业成本', value: f.cost, level: 1 },
      { label: '营业毛利（辅助）', value: f.grossProfit, level: 0, aux: true },
      { label: '减：税金及附加', value: f.taxSurcharge, level: 1 },
      { label: '减：销售费用', value: f.sell, level: 1 },
      { label: '减：管理费用', value: f.admin, level: 1 },
      { label: '减：研发费用', value: f.rd, level: 1 },
      { label: '减：财务费用', value: f.fin, level: 1 },
      { label: '加：投资收益', value: f.investIncome, level: 1 },
      { label: '职工薪酬（辅助，已含于成本费用）', value: f.payroll, level: 1, aux: true },
      { label: '二、营业利润', value: f.opProfit, level: 0, strong: true },
      { label: '加：营业外收入', value: f.nonOpIn, level: 1 },
      { label: '减：营业外支出', value: f.nonOpOut, level: 1 },
      { label: '三、利润总额', value: f.profitTotal, level: 0, strong: true },
      { label: '减：所得税费用', value: f.incomeTax, level: 1 },
      { label: '四、净利润', value: f.netProfit, level: 0, strong: true, total: true }
    );
    return rows;
  }

  /* ---------------- v64：股东版月报一页纸 ----------------
     股东只问三件事：赚了多少、账上还有多少钱、外面还欠我多少（以及欠多久）。
     一页纸就放这四个数 + 利润表摘要 + 账龄 + 欠款前五 + 一句话结论，别的都不放。
     口径固定权责发生制：收入按开票/对账确认，不看钱收没收到。 */
  function shareholderSheet(month) {
    month = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var f = monthFigures(month);
    var prevM = mPrevRaw(month);
    var pf = monthFigures(prevM);
    var cash = round2(balanceOf('fund', month));
    var cashPrev = round2(balanceOf('fund', prevM));
    var arB = agingBuckets('receivable', month);
    var arOverdue = 0;
    arB.items.forEach(function (b, i) { if (i > 0) arOverdue = round2(arOverdue + b.amount); });
    var apRows = openBook('payable', month).map(function (r) {
      return { party: arApName('payable', r), open: round2(r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)) };
    }).filter(function (x) { return x.open > 0.005; }).sort(function (a, b) { return b.open - a.open; });
    var apTotal = 0;
    apRows.forEach(function (x) { apTotal = round2(apTotal + x.open); });
    // 本月收入前五家（只统计真营业收入，不含投资收益与营业外）
    var cust = {};
    (db.records.income || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      if (r.invest || r.nonOp) return;
      var nm = normParty(String(r.party || r.customer || '').trim()) || '未写客户';
      cust[nm] = round2((cust[nm] || 0) + (+r.amount || 0));
    });
    var topCust = Object.keys(cust).map(function (k) { return { party: k, amount: cust[k] }; })
      .sort(function (a, b) { return b.amount - a.amount; }).slice(0, 5);
    var dRev = round2(f.rev - pf.rev);
    var dNet = round2(f.netProfit - pf.netProfit);
    var lines = [];
    lines.push({
      tone: f.netProfit >= 0 ? 'ok' : 'bad',
      text: f.netProfit >= 0
        ? '本月赚钱：收入 ' + moneyShort(f.rev) + '，净利 ' + moneyShort(f.netProfit) + '（' + pctShort(f.rev ? f.netProfit / f.rev : 0) + ' 净利率）。'
        : '本月亏钱：收入 ' + moneyShort(f.rev) + '，净亏 ' + moneyShort(-f.netProfit) + '。'
    });
    if (Math.abs(dRev) > 0.005) {
      lines.push({
        tone: dRev >= 0 ? 'ok' : 'warn',
        text: '收入比上月' + (dRev >= 0 ? '多 ' : '少 ') + moneyShort(Math.abs(dRev)) +
          (pf.rev ? '（' + (dRev >= 0 ? '+' : '−') + pctShort(Math.abs(dRev / pf.rev)) + '）' : '') + '。'
      });
    }
    lines.push({
      tone: cash - cashPrev >= 0 ? 'ok' : 'warn',
      text: '账上还有 ' + moneyShort(cash) + '现金，比上月末' + (cash - cashPrev >= 0 ? '多 ' : '少 ') + moneyShort(Math.abs(cash - cashPrev)) + '。'
    });
    if (arB.total > 0.005) {
      lines.push({
        tone: arOverdue / (arB.total || 1) > 0.3 ? 'bad' : 'warn',
        text: '外面还欠 ' + moneyShort(arB.total) + '，其中已逾期 ' + moneyShort(arOverdue) +
          '（占 ' + pctShort(arOverdue / (arB.total || 1)) + '），最长一笔已逾期 ' + arMaxOverdueDays(month) + ' 天。'
      });
    }
    if (apTotal > 0.005) {
      lines.push({ tone: 'warn', text: '我们还欠供应商 ' + moneyShort(apTotal) + '（' + apRows.length + ' 家）。' });
    }
    return {
      month: month, label: mLabel(month), basis: 'accrual',
      rev: f.rev, cost: f.cost, gross: f.grossProfit, expense: f.expense,
      payroll: f.payroll, opProfit: f.opProfit, netProfit: f.netProfit, incomeTax: f.incomeTax,
      cash: cash, cashPrev: cashPrev, cashDelta: round2(cash - cashPrev),
      arTotal: arB.total, arOverdue: arOverdue, arBuckets: arB.items,
      apTotal: apTotal, apTop: apRows.slice(0, 5), apCount: apRows.length,
      topCust: topCust || [], lines: lines,
      prevMonth: prevM
    };
  }
  function arMaxOverdueDays(month) {
    var max = 0;
    openBook('receivable', month).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var d = overdueInfo(r, month).overdue || 0;
      if (d > max) max = d;
    });
    return max;
  }
  /* ---------------- v90：股东版三条前瞻（12.10.md ①） ----------------
     股东版原来只有「已经发生的数」，没有「接下来会怎样」。补三条一眼能懂的话：
     ① 现金安全垫：账上的钱 ÷ 近 3 个月平均现金支出 = 还能撑几个月
     ② 收入集中度：前三大客户占本年累计收入的比重（>60% 就是「客户太集中」）
     ③ 逾期结构：逾期 60 天以上占逾期总额多少（36 天回款 ≈ 应收周转 21-36 天） */
  function shareholderExtras(month) {
    month = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var lines = [];
    /* ① 现金安全垫 —— 只算实际付出去的钱，内部转账不算支出 */
    var cash = round2(balanceOf('fund', month));
    var outSum = 0, outMonths = 0;
    for (var i = 0; i < 3; i++) {
      var mm = mShift(month, -i);
      if (!mm) continue;
      var s3 = round2(monthly('fund', mm).filter(function (f) {
        if (String(f.status || '') === '已作废') return false;
        if (f.src === 'transfer' || f.source === 'transfer') return false;
        return flowDirOf(f) === 'out';
      }).reduce(function (a, f) { return a + Math.abs(+f.amount || 0); }, 0));
      if (s3 > 0.005) outMonths++;
      outSum = round2(outSum + s3);
    }
    var avgOut = outMonths ? round2(outSum / 3) : 0;
    var runway = avgOut > 0.005 ? Math.round(cash / avgOut * 10) / 10 : null;
    var rLevel = runway == null ? 'muted' : (runway < 2 ? 'bad' : (runway < 3 ? 'warn' : 'ok'));
    lines.push({
      key: 'runway', level: rLevel, go: 'fund', title: '现金还能撑几个月',
      text: runway == null
        ? '近 3 个月没有现金支出，算不出还能撑几个月'
        : '账上的钱够撑 ' + runway + ' 个月（近 3 个月月均支出 ' + moneyShort(avgOut) + '）'
          + (rLevel === 'bad' ? ' —— 不到 2 个月，该收的钱要抓紧收' : '')
    });
    /* ② 收入集中度 —— 前三大客户占本年累计收入（不含投资收益/营业外） */
    var fy = month.slice(0, 4);
    var byCust = {}, revAll = 0;
    (db.records.income || []).forEach(function (r) {
      if (!live(r)) return;
      if (r.invest || r.nonOp) return;
      var d = String(r.date || '').slice(0, 7);
      if (!d || d.slice(0, 4) !== fy || d > month) return;
      var p = normParty(String(r.customer || r.party || '')) || '(未填客户)';
      var v = round2(+r.amount || 0);
      if (v <= 0.005) return;
      byCust[p] = round2((byCust[p] || 0) + v);
      revAll = round2(revAll + v);
    });
    var cList = Object.keys(byCust).map(function (k) { return { party: k, v: byCust[k] }; })
      .sort(function (a, b) { return b.v - a.v; });
    var top3 = round2(cList.slice(0, 3).reduce(function (a, x) { return a + x.v; }, 0));
    var cShare = revAll > 0.005 ? top3 / revAll : 0;
    var cLevel = revAll <= 0.005 ? 'muted' : (cShare > 0.75 ? 'bad' : (cShare > 0.6 ? 'warn' : 'ok'));
    lines.push({
      key: 'concentration', level: cLevel, go: 'receivable', title: '客户集中度',
      text: revAll <= 0.005
        ? fy + ' 年还没有收入，算不出客户集中度'
        : '前三大客户占今年收入 ' + pctShort(cShare) + '（' + cList.slice(0, 3).map(function (x) { return x.party; }).join('、') + '）'
          + (cLevel === 'bad' ? ' —— 过分依赖，跑掉一家就伤筋动骨' : '')
    });
    /* ③ 逾期结构 —— 逾期 30/60/90 天以上 */
    var arB = agingBuckets('receivable', month);
    var d30 = round2(arB.items[1] ? arB.items[1].amount : 0);
    var d60 = round2(arB.items[2] ? arB.items[2].amount : 0);
    var d90 = round2((arB.items[3] ? arB.items[3].amount : 0) + (arB.items[4] ? arB.items[4].amount : 0));
    var overdue = round2(d30 + d60 + d90);
    var p60 = overdue > 0.005 ? (d60 + d90) / overdue : 0;
    var aLevel = overdue <= 0.005 ? 'ok' : (p60 > 0.3 ? 'bad' : (p60 > 0.2 ? 'warn' : 'ok'));
    lines.push({
      key: 'aging', level: aLevel, go: 'aging', title: '逾期结构',
      text: overdue <= 0.005
        ? '应收没有逾期，账期管得不错'
        : '逾期 ' + moneyShort(overdue) + '，其中 60 天以上 ' + moneyShort(d60 + d90) + '（' + pctShort(p60) + '）'
          + (d90 > 0.005 ? '、90 天以上 ' + moneyShort(d90) : '')
          + (aLevel === 'bad' ? ' —— 60 天以上的欠款要专人跟' : '')
    });
    return {
      month: month, cash: cash, avgOut: avgOut, runway: runway,
      concentration: { rev: revAll, top3: top3, share: cShare, top: cList.slice(0, 3) },
      aging: { d30: d30, d60: d60, d90: d90, overdue: overdue, p60: p60 },
      lines: lines
    };
  }
  function moneyShort(n) {
    var v = Math.abs(+n || 0);
    if (v >= 10000) return (Math.round(v / 100) / 100).toFixed(2).replace(/\.00$/, '') + ' 万';
    return Math.round(v).toLocaleString('zh-CN') + ' 元';
  }
  function pctShort(x) { return (Math.round((+x || 0) * 1000) / 10).toFixed(1).replace(/\.0$/, '') + '%'; }

  /* ---------------- v65：本轮先做这三件事 ----------------
     首页最上面只放三张卡：先付哪笔钱、先催哪笔账、现金撑不撑得住。
     三张卡都按「最急的排前面」——逾期应付款 → 逾期应收 → 现金缺口；
     没有风险的那张变成绿色的「这项没事」，不能空着不显示（空着股东以为没做）。
     只做提醒，不代替决定：每张卡给一个按钮跳去能动手的地方。 */
  function nextThreeThings(month) {
    var m = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var pl = payList(m);
    var arB = agingBuckets('receivable', m);
    var arOverdue = 0, arOverdueCount = 0, worstDays = 0;
    arB.items.forEach(function (b, i) { if (i > 0 && b.amount > 0.005) { arOverdue = round2(arOverdue + b.amount); arOverdueCount += b.count; } });
    worstDays = arMaxOverdueDays(m);
    var cf = cashForecast(m, 30);
    var cash = round2(balanceOf('fund', m));
    var cards = [];

    // 1）先付钱：逾期应付款最急
    var payMaxDays = 0, payCnt = 0, payAmt = 0;
    (pl.list || []).forEach(function (x) {
      if (x.kind !== 'overdue') return;
      payCnt++;
      payAmt = round2(payAmt + x.openAmt);
      if (x.maxDays > payMaxDays) payMaxDays = x.maxDays;
    });
    if (payCnt) {
      cards.push({ key: 'pay', tone: 'bad', tag: '先付钱', title: '有 ' + payCnt + ' 家供应商的钱已经逾期',
        big: money(payAmt), sub: '最久一家逾期 ' + payMaxDays + ' 天 · 再拖可能断供或涨价',
        btn: '看该付名单', act: 'paywait' });
    } else if (pl.soon > 0) {
      cards.push({ key: 'pay', tone: 'warn', tag: '先付钱', title: pl.soon + ' 家供应商 7 天内到期',
        big: money(pl.soonAmt), sub: '还没逾期，但这周要安排出去', btn: '看该付名单', act: 'paywait' });
    } else {
      cards.push({ key: 'pay', tone: 'ok', tag: '先付钱', title: '应付款没有逾期、也没 7 天内到期的',
        big: money(pl.amount || 0), sub: '未付合计（含以后月份到期）', btn: '看应付明细', act: 'n:payable' });
    }

    // 2）先催账：逾期应收
    if (arOverdue > 0.005) {
      cards.push({ key: 'collect', tone: arOverdue / (arB.total || 1) > 0.3 ? 'bad' : 'warn', tag: '先催账',
        title: arOverdueCount + ' 张应收已逾期',
        big: money(arOverdue), sub: '占应收 ' + pctShort(arOverdue / (arB.total || 1)) + ' · 最久逾期 ' + worstDays + ' 天',
        btn: '去催收', act: 'aging' });
    } else {
      cards.push({ key: 'collect', tone: 'ok', tag: '先催账', title: '应收都还在账期内',
        big: money(arB.total), sub: '应收合计 ' + arB.count + ' 张', btn: '看账龄', act: 'aging' });
    }

    // 3）现金够不够：看 30 天预测的最低点
    if (cf.shortfall > 0.005) {
      cards.push({ key: 'cash', tone: 'bad', tag: '现金够不够', title: '按现在节奏，30 天内会出现缺口',
        big: money(cf.shortfall), sub: '最低时账上只有 ' + money(cf.minCash) + '（' + (cf.minDate || '') + '）',
        btn: '看现金预测', act: 'cashfc' });
    } else if (cf.minCash < cash * 0.25 && cash > 0) {
      cards.push({ key: 'cash', tone: 'warn', tag: '现金够不够', title: '30 天内现金会明显变薄',
        big: money(cf.minCash), sub: '最低点出现在 ' + (cf.minDate || '') + '，账上现在 ' + money(cash),
        btn: '看现金预测', act: 'cashfc' });
    } else {
      cards.push({ key: 'cash', tone: 'ok', tag: '现金够不够', title: '30 天内现金够用',
        big: money(cash), sub: '31 天最低点 ' + money(cf.minCash), btn: '看现金预测', act: 'cashfc' });
    }
    // v66：把三张卡压成一句人话，手机第一屏就能看完
    var _p = cards[0], _c = cards[1], _m = cards[2];
    var segs = [];
    if (_p.tone !== 'ok') segs.push('付 ' + _p.big + '（' + _p.title.replace(/^有 /, '') + '）');
    if (_c.tone !== 'ok') segs.push('催 ' + _c.big + '（' + _c.title + '）');
    if (_m.tone !== 'ok') segs.push('现金' + (_m.tone === 'bad' ? '有缺口 ' + _m.big : '偏紧'));
    // v71：进项票没认证 = 钱多交，且过了 360 天就白交 —— 这句话必须出现在第一屏
    var cert0 = null;
    try { cert0 = certifyList(m); } catch (e) { cert0 = null; }
    if (cert0 && cert0.list.length && cert0.canSave > 0.005) {
      segs.push('有 ' + cert0.list.length + ' 张进项票待认证（认证后少交 ' + money(cert0.canSave) + '）');
    }
    var line = segs.length ? ('今天：' + segs.join('；') + '。') : ('今天没什么急事：应付没逾期、应收都在账期内、30 天现金够用（' + money(cash) + '）。');
    return {
      month: m, cards: cards, cash: cash, line: line,
      certify: cert0 ? { count: cert0.list.length, pending: cert0.pending, canSave: cert0.canSave, expiring: cert0.expiring } : null,
      payList: { amount: pl.amount, overdue: pl.overdue, overdueAmt: pl.overdueAmt, soon: pl.soon, soonAmt: pl.soonAmt },
      arOverdue: arOverdue, shortfall: cf.shortfall
    };
  }

  function incomeStatement(month) {
    var f = monthFigures(month);
    return Object.assign({
      month: month, from: month, to: month, label: mLabel(month), months: 1,
      rows: statementRows(f)
    }, f);
  }

  // 区间利润表（本季 / 本年累计）：逐月金额相加，所得税也逐月相加。
  // 这样「累计」恒等于各月之和，会计逐月核对时能一条条对回去；
  // 亏损月不计提所得税的口径也因此保留（不是拿累计利润一次性乘税率）。
  function incomeStatementRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var acc = {
      rev: 0, cost: 0, expense: 0, payroll: 0, taxSurcharge: 0, incomeTax: 0,
      sell: 0, admin: 0, rd: 0, fin: 0, investIncome: 0, nonOpIn: 0, nonOpOut: 0,
      vat: 0, iit: 0, taxOther: 0, months: 0
    };
    MONTHS.forEach(function (m) {
      if (m < lo || m > hi) return;
      var f = monthFigures(m);
      acc.rev += f.rev; acc.cost += f.cost; acc.expense += f.expense;
      acc.payroll += f.payroll; acc.taxSurcharge += f.taxSurcharge; acc.incomeTax += f.incomeTax;
      acc.sell += f.sell; acc.admin += f.admin; acc.rd += f.rd; acc.fin += f.fin;
      acc.investIncome += f.investIncome; acc.nonOpIn += f.nonOpIn; acc.nonOpOut += f.nonOpOut;
      acc.vat += f.vat; acc.iit += f.iit; acc.taxOther += f.taxOther;
      acc.months++;
    });
    var rate = (db.reports && db.reports.taxRate) || 0.25;
    var grossProfit = r2(acc.rev - acc.cost);
    var periodExpense = r2(acc.sell + acc.admin + acc.rd + acc.fin);
    var opProfit = r2(grossProfit - periodExpense - acc.payroll - acc.taxSurcharge + acc.investIncome);
    var profitTotal = r2(opProfit + acc.nonOpIn - acc.nonOpOut);
    var netProfit = r2(profitTotal - acc.incomeTax);
    var f2 = {
      rev: r2(acc.rev), cost: r2(acc.cost), expense: periodExpense, payroll: r2(acc.payroll),
      taxSurcharge: r2(acc.taxSurcharge), rate: rate, grossProfit: grossProfit,
      sell: r2(acc.sell), admin: r2(acc.admin), rd: r2(acc.rd), fin: r2(acc.fin),
      investIncome: r2(acc.investIncome), nonOpIn: r2(acc.nonOpIn), nonOpOut: r2(acc.nonOpOut),
      vat: r2(acc.vat), iit: r2(acc.iit), taxOther: r2(acc.taxOther),
      opProfit: opProfit, profitTotal: profitTotal,
      incomeTax: r2(acc.incomeTax), netProfit: netProfit
    };
    var label = lo === hi ? mLabel(lo) : (lo.slice(0, 4) + '年' + (+lo.slice(5)) + '月—' + mLabel(hi));
    return Object.assign({
      month: to, from: lo, to: hi, label: label, months: acc.months,
      rows: statementRows(f2)
    }, f2);
  }

  function quarterRange(month) {
    var y = String(month).slice(0, 4), m = +String(month).slice(5);
    var q = Math.floor((m - 1) / 3);          // 0..3
    var from = y + '-' + pad2(q * 3 + 1);
    var to = y + '-' + pad2(q * 3 + 3);
    return { from: from, to: to, name: '第 ' + (q + 1) + ' 季度' };
  }
  function ytdRange(month) {
    return { from: String(month).slice(0, 4) + '-01', to: month, name: '本年累计' };
  }

  function balanceSheet(month) {
    var cash = balanceOf('fund', month);
    var recv = balanceOf('receivable', month);
    // 固定资产：期初原值 + 截至本月的全部资产模块记录
    // 以前只加「本年度」新增的资产 —— 固定资产原值会随年份翻篇被打回期初数，
    // 2026 年看 2025 年买的设备就凭空消失了（跨年账套必错）。现在改成承前累计。
    var addOrig = 0, addDep = 0;
    records('asset').forEach(function (r) {
      if ((r.date || '').slice(0, 7) > month) return;
      addOrig += r.original || 0;
      addDep += r.dep || 0;
    });
    var op = db.opening || {};
    var assetOrig = r2((op.assetOrig || 0) + addOrig);
    var assetDep = r2((op.assetDep || 0) + addDep);
    var assetNet = r2(assetOrig - assetDep);
    // v43：押金（其他应收款）与待摊费用也是资产。
    // 不加这两行会出怪事：付了 36000 房租，现金少 36000、损益只进 12000，
    // 于是「资产 = 负债 + 权益」凭空差 24000，全落进「平衡差额（未联动损益）」那一行。
    var prepaid = prepaidSplit(month);
    // v46：预付款项（先付钱、货还没到）也是资产。不加上去，付出去的定金就会
    // 「现金少了、资产没多」，全落进平衡差额那一行。
    var ppBook = prepaidBook(month);
    var totalAssets = r2(cash + recv + assetNet + prepaid.total + ppBook.pfd);
    var payable = balanceOf('payable', month);
    // 应交税费：截至本月「税额 − 已缴」的累计未缴额（增值税、企业所得税、个税都算在内）。
    // 《小企业会计准则》第八十条要求负债类单列「应交税费」，以前只有应付账款一项，
    // 导致「税还没交」这件事在资产负债表上完全看不见。
    var taxPayable = 0;
    records('tax').forEach(function (r) {
      if (!live(r)) return;
      if ((r.date || '').slice(0, 7) > month) return;
      // v70：按带符号累加。价税分离后，进项税记成负数（待抵扣/冲减应交），
      // 原来取绝对值会把「进项 13,000」也算成「欠 13,000」。
      taxPayable += (+r.amount || 0) - (+r.paid || 0);
    });
    taxPayable = r2(Math.max(0, taxPayable));
    // v46：预收款项（先收钱、单还没开）是负债 —— 钱收了，货/服务还欠着客户。
    var totalLiab = r2(payable + taxPayable + ppBook.adv);
    var equity = r2(totalAssets - totalLiab);
    /* v71：已开票但还没入账的增值税。
       不动合计（单边记负债会让权益凭空变负），只作为「应交税费」下面的一行小字露出来 ——
       不然发票页写着应交 13,000、报表写着 0，用户以为哪边算错了。 */
    var taxUnbooked = 0;
    try { taxUnbooked = r2(vatSummary(month).unbooked || 0); } catch (e) { taxUnbooked = 0; }
    var paidIn = (db.reports && db.reports.equity) || 0;
    var capReserve = r2((db.reports && db.reports.capitalReserve) || 0);
    var surplusReserve = r2((db.reports && db.reports.surplusReserve) || 0);
    var y = String(month).slice(0, 4);
    /* 权益拆解改成「业务推导 + 显式差额」：
       以前 equity = 资产 − 负债 直接倒挤，再拆成本年利润 + 以前年度（两个数都由倒挤反推），
       于是「资产 = 负债 + 权益」这条勾稽永远成立 —— 它根本不可能失败，是个假校验。
       现在：
         建账日权益 = 期初资产 − 期初负债（期初只有实收资本和留存收益两项）
         推导权益 = 实收资本 + 资本公积 + 盈余公积 + 本年利润 + 以前年度未分配利润
         平衡差额 = 报表权益 − 推导权益
       差额为 0 说明每笔损益都能在资金/往来上找到落点；不为 0 说明有损益没联动
       （本工作台不是复式记账，这是管理口径的正常现象，所以差额单列一行、明示金额）。 */
    var openingEquity = r2((op.cash || 0) + (op.receivable || 0) - (op.payable || 0) +
      ((op.assetOrig || 0) - (op.assetDep || 0)));
    var curProfit = yearProfit(y, month);
    var priorRetained = r2(openingEquity - paidIn - capReserve - surplusReserve + closedProfitBefore(y));
    var equityDerived = r2(paidIn + capReserve + surplusReserve + curProfit + priorRetained);
    var equityAdjust = r2(equity - equityDerived);
    var retained = r2(equity - paidIn);
    return {
      month: month,
      assets: [
        { label: '货币资金', value: r2(cash) },
        { label: '应收账款', value: r2(recv) },
        { label: '固定资产原值', value: assetOrig },
        { label: '减：累计折旧', value: '-' + num(assetDep) },
        { label: '固定资产净值', value: assetNet, strong: true },
        { label: '其他应收款（押金）', value: prepaid.deposit },
        { label: '预付账款', value: ppBook.pfd },
        { label: '长期待摊费用', value: prepaid.amort },
        { label: '资产合计', value: totalAssets, strong: true, total: true }
      ],
      liabs: [
        { label: '应付账款', value: r2(payable) },
        { label: '预收款项', value: ppBook.adv },
        { label: '应交税费', value: taxPayable },
        { label: '其中：已开票未入账', value: taxUnbooked, aux: true },
        { label: '负债合计', value: totalLiab, strong: true, total: true }
      ],
      equity: [
        { label: '实收资本', value: r2(paidIn) },
        { label: '资本公积', value: capReserve },
        { label: '盈余公积', value: surplusReserve },
        { label: '本年利润' + (yearClosed(y) ? '（已结转）' : ''), value: curProfit },
        { label: '未分配利润（以前年度）', value: priorRetained },
        { label: '平衡差额（未联动损益）', value: equityAdjust, aux: true },
        { label: '所有者权益合计', value: equity, strong: true, total: true }
      ],
      paidIn: r2(paidIn), capReserve: capReserve, surplusReserve: surplusReserve,
      taxPayable: taxPayable, taxUnbooked: taxUnbooked,
      prepaidAdv: ppBook.adv, prepaidPfd: ppBook.pfd,
      curProfit: curProfit, priorRetained: priorRetained,
      openingEquity: openingEquity, equityDerived: equityDerived, equityAdjust: equityAdjust,
      retained: retained, yearClosed: yearClosed(y),
      totalAssets: totalAssets, totalLiab: totalLiab, totalEquity: equity,
      balanced: Math.abs(totalAssets - (totalLiab + equity)) < 0.01
    };
  }

  /* ---------- 年末结转：本年利润 → 以前年度未分配利润 ----------
     不做结转也能出报表（权益是倒挤的，表永远平），但「本年利润」和
     「以前年度未分配利润」会混在一起，看年报时分不清哪年是哪年的。
     结转只写一条记录（年份、净利润、结转前后的未分配利润、时间），
     不动任何业务数据，随时可以撤销重来。 */
  function yearClosed(year) {
    return !!(db.yearClose && db.yearClose[String(year)]);
  }
  // 该年 1 月～month 的累计净利润；已结转的年份算 0（已推进以前年度）
  function yearProfit(year, month) {
    var y = String(year);
    if (yearClosed(y)) return 0;
    var upto = month || (y + '-12');
    var s = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) !== y || m > upto) return;
      s += monthFigures(m).netProfit;
    });
    return r2(s);
  }
  // 该年全年净利润（不看是否已结转）—— 结转时用它入账，勾稽也用它核对
  function yearNetProfit(year) {
    var y = String(year), s = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) === y) s += monthFigures(m).netProfit;
    });
    return r2(s);
  }
  // 早于 year 的已结转年度净利润合计 —— 进「以前年度未分配利润」
  function closedProfitBefore(year) {
    var y = String(year), s = 0, yc = db.yearClose || {};
    Object.keys(yc).forEach(function (k) {
      if (String(k) < y) s += (+(yc[k] && yc[k].netProfit) || 0);
    });
    return r2(s);
  }
  function yearEndClose(year) {
    var y = String(year);
    db.yearClose = db.yearClose || {};
    if (db.yearClose[y]) return db.yearClose[y];
    var np = yearNetProfit(y);
    var bs = balanceSheet(y + '-12');
    var rec = {
      year: y, at: new Date().toISOString(), netProfit: np,
      paidIn: bs.paidIn,
      retainedBefore: bs.priorRetained,
      retainedAfter: r2(bs.priorRetained + np),
      months: MONTHS.filter(function (m) { return m.slice(0, 4) === y; }).length
    };
    db.yearClose[y] = rec;
    logAudit('yearClose', null, null, { note: y + ' 年结转：本年利润 ' + money(np) + ' → 以前年度未分配利润' });
    save(true);
    return rec;
  }
  function yearEndReopen(year) {
    var y = String(year);
    if (!db.yearClose || !db.yearClose[y]) return false;
    var np = db.yearClose[y].netProfit;
    delete db.yearClose[y];
    logAudit('yearReopen', null, null, { note: y + ' 年撤销结转：' + money(np) + ' 退回本年利润' });
    save(true);
    return true;
  }

  // 从资金台账取本月真实收支（方向字段：direction 优先，回落到业务维度 dim）
  // 2026-12 起按《小企业会计准则》第八十二条细分现金流量项目：
  //   经营：销售产成品商品提供劳务收到的现金 / 购买原材料商品接受劳务支付的现金 /
  //         支付给职工以及为职工支付的现金 / 支付的各项税费
  //   投资：购建固定资产、无形资产和其他长期资产支付的现金
  // 分类依据是台账的 title（业务事项），因为台账没有专门的现金流项目字段。
  // 判断顺序很重要：「设备采购」必须先于「采购付款」，「费用报销」不能算进采购。
  /* 现金流三段归属（第八十二条～第八十五条）：
     优先用台账的「现金流项目」显式字段（cashFlow），没填才按 title 关键词猜。
     以前筹资净额是 `net - opNet - invNet` 轧差出来的 —— 台账里一笔借款都没有，
     筹资却每月冒出几十万，报表看不出任何异常。现在筹资是真实分类，
     没筹资流水就是 0；分类覆盖不到的钱会落在「未分类」，由勾稽提示。 */
  function cashSection(r) {
    var f = String(r.cashFlow || r.flowType || '');
    if (/投资/.test(f)) return 'invest';
    if (/筹资|融资/.test(f)) return 'fin';
    if (/经营/.test(f)) return 'op';
    var t = String(r.title || '');
    if (/借款|还款|贷款|利息|手续费|分红|股利|增资|实收资本|股东|融资|租赁费/.test(t)) return 'fin';
    if (/设备采购|购置|购建|工程款|固定资产|无形资产|长期资产/.test(t)) return 'invest';
    return 'op';
  }

  // 经营活动的细项（只在 cashSection === 'op' 时有意义）
  // 判断顺序很重要：「设备采购」已由 cashSection 归到投资，「费用报销」不能算进采购。
  function cashClass(r) {
    var t = String(r.title || '');
    // v46：手录的资金流水经常不带 direction/dim（只有摘要），以前一律当成「流入」，
    // 于是现金流量表把付款也算进收入里。flowDirOf 会按摘要里的「付/付/缴」判方向。
    var out = flowDirOf(r) === 'out';
    if (out) {
      if (/工资|薪酬|奖金|社保|公积金/.test(t)) return 'wageOut';
      if (/税费|纳税|缴税|税款/.test(t)) return 'taxOut';
      if (/供应商|采购|货款|原料|材料/.test(t)) return 'purchaseOut';
      return 'otherOut';
    }
    if (/销售|服务|回款|收款|货款/.test(t)) return 'salesIn';
    return 'otherIn';
  }

  function fundFlowOf(month) {
    var inSum = 0, outSum = 0;
    var salesIn = 0, otherIn = 0;
    var purchaseOut = 0, wageOut = 0, taxOut = 0, otherOut = 0;
    var investIn = 0, investOut = 0, finIn = 0, finOut = 0;
    records('fund').forEach(function (r) {
      if (String(r.date || '').slice(0, 7) !== month) return;
      // v46：没有 direction/dim 的手录流水，按摘要判方向（与 cashClass 一致）
      var isOut = flowDirOf(r) === 'out';
      var a = Math.abs(+r.amount || 0);
      if (isOut) outSum += a; else inSum += a;
      var sec = cashSection(r);
      if (sec === 'fin') { if (isOut) finOut += a; else finIn += a; return; }
      if (sec === 'invest') { if (isOut) investOut += a; else investIn += a; return; }
      switch (cashClass(r)) {
        case 'salesIn': salesIn += a; break;
        case 'otherIn': otherIn += a; break;
        case 'purchaseOut': purchaseOut += a; break;
        case 'wageOut': wageOut += a; break;
        case 'taxOut': taxOut += a; break;
        default: otherOut += a;
      }
    });
    return {
      inSum: r2(inSum), outSum: r2(outSum),
      salesIn: r2(salesIn), otherIn: r2(otherIn),
      purchaseOut: r2(purchaseOut), wageOut: r2(wageOut), taxOut: r2(taxOut),
      investIn: r2(investIn), investOut: r2(investOut), otherOut: r2(otherOut),
      finIn: r2(finIn), finOut: r2(finOut)
    };
  }

  function cashFlow(month) {
    // 经营收支一律以资金台账为准（台账就是现金日记账），避免与「收款记录」重复计算
    var ff = fundFlowOf(month);
    // 经营活动现金流入 = 销售商品提供劳务收到的现金 + 其他与经营活动有关的现金
    var salesIn = ff.salesIn, otherIn = ff.otherIn;
    var opIn = r2(salesIn + otherIn);
    // 经营活动现金流出 = 购买商品接受劳务支付 + 支付给职工 + 支付税费 + 其他
    var purchaseOut = ff.purchaseOut, wageOut = ff.wageOut, taxOut = ff.taxOut, otherOut = ff.otherOut;
    var opOut = r2(purchaseOut + wageOut + taxOut + otherOut);
    var opNet = r2(opIn - opOut);
    // 投资活动：直接用台账里「设备采购」这类支出，比用 asset 模块的应计原值更贴近现金口径
    var invIn = r2(ff.investIn), invOut = r2(ff.investOut);
    var invNet = r2(invIn - invOut);
    // 筹资活动：真实分类（借款/还款/增资/分红/利息），不再是轧差项
    var finIn = r2(ff.finIn), finOut = r2(ff.finOut);
    var finNet = r2(finIn - finOut);
    // 期初：上一个月的余额（balanceOf 会向前找最近有值的月，实现余额承前）；1 月用期初货币资金
    var ci = mIdx(month) - 1;
    var begin = r2(ci >= 0 ? balanceOf('fund', MONTHS[ci]) : ((db.opening || {}).cash || 0));
    var end = r2(balanceOf('fund', month));
    var net = r2(end - begin);                 // 以资金台账余额为准，保证与资产负债表勾稽
    // 三段没覆盖到的钱：正常情况下恒为 0（每条流水必然归入某一段），
    // 一旦非 0 说明分类逻辑漏了记录，单列一行比藏进筹资里强
    var unfiled = r2(net - opNet - invNet - finNet);
    return {
      month: month,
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
        { label: '收回投资收到的现金', value: invIn, level: 1 },
        { label: '购建固定资产、无形资产和其他长期资产支付的现金', value: '-' + num(invOut), level: 1 },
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
      investIn: invIn, investOut: invOut, finIn: finIn, finOut: finOut
    };
  }

  /* ---------- v44：钱在哪 + 这个月赚的和卡里多的差在哪 ----------
     老板最常问的那句话是「我这个月赚了十几万，怎么卡里只多了几万？」。
     以前答不了：利润表说「赚了 15.5 万」，现金流量表说「多了 46.7 万」，
     两张表各自都对，但没人告诉你这两个数为什么不一样、钱到底在哪。

     这个函数只做三件老实事（**刻意不做「净利润 → 现金」的配平等式**）：
       ① 口袋：钱分别在哪 —— 直接取资产负债表的资产侧，所以合计恒等于资产合计，不会配不平；
       ② 两个口径：账面赚了多少 / 卡里多了多少，差多少；
       ③ 差在哪：四条可核对的原因（客户欠、我欠供应商、欠税、还没提的折旧），
          **明确标注这四条不是加总关系** —— 因为本项目的台账流水（fund）与业务单据
          （cost/payroll/income…）是两套独立录入，没有「一笔流水认领哪张单据」这层关系。
          硬凑一个等式只会得出一个假数字，比不给答案更糟。 */
  function cashReality(month) {
    var is = incomeStatement(month);
    var cf = cashFlow(month);
    var bs = balanceSheet(month);
    var pp = prepaidSplit(month);
    var tx = taxSplit(month);

    // ① 口袋：从资产侧逐行取（合计 = 资产合计），累计折旧并入「厂房设备」、
    //    固定资产原值不单列（否则同一块钱数两遍），合计行跳过
    var pockets = [];
    var faGross = 0;
    (bs.assets || []).forEach(function (a) {
      var label = String(a.label || '');
      // 资产行有的值是格式化过的字符串（如「减：累计折旧」是 "-1,450,000"），先转成真数字再算
      var v = (typeof a.value === 'number') ? a.value : (parseFloat(String(a.value == null ? '' : a.value).replace(/[,\s¥]/g, '')) || 0);
      if (label.indexOf('资产合计') >= 0) return;
      if (label.indexOf('累计折旧') >= 0) return;
      if (label.indexOf('固定资产原值') >= 0) { faGross = v; return; }
      var k = 'cash';
      if (label.indexOf('应收账款') >= 0) k = 'ar';
      else if (label.indexOf('固定资产') >= 0) k = 'fa';
      else if (label.indexOf('押金') >= 0) k = 'deposit';
      else if (label.indexOf('待摊') >= 0) k = 'prepaid';
      else if (label.indexOf('预付') >= 0) k = 'pfd';
      pockets.push({
        k: k, name: label, amount: r2(v),
        share: bs.totalAssets ? Math.round(v / bs.totalAssets * 1000) / 10 : 0,
        note: k === 'fa' ? ('原值 ' + num(faGross) + '，已提折旧 ' + num(Math.abs(faGross - v))) : ''
      });
    });

    // ② 我还欠的 + 客户还欠我的明细
    var openAr = openBook('receivable', month);
    var arOverdue = 0, arCount = 0, arMax = 0, arSoon = 0;
    openAr.forEach(function (r) {
      arCount++;
      var inf = overdueInfo(r, month);
      var open = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (inf.overdue > 0) { arOverdue += open; if (inf.overdue > arMax) arMax = inf.overdue; }
      else if (inf.notDue && inf.leftDays <= 7) arSoon += open;
    });
    // 只放「资产负债表上真的挂着」的两项：工资是当月费用、发放时才走现金，
    // 不挂负债（老数据 paidAmt 留空即视为已发），单列在 payrollPending 里说明。
    var owes = [
      { k: 'ap', name: '欠供应商（应付账款）', amount: r2(balanceOf('payable', month)), note: '这笔钱还没付出去' },
      // v71：把「已开票未入账」的增值税也算进来 —— 它同样是欠税务局的钱，
      // 只是还没落成税单。不并进来会出现「发票页说应交 13,000、这里说 0」。
      { k: 'tax', name: '欠税务局（应交税费）', amount: r2((bs.taxPayable || 0) + (bs.taxUnbooked || 0)),
        note: (bs.taxUnbooked || 0) > 0.005
          ? ('已计提 ¥' + num(bs.taxPayable) + ' + 已开票未入账 ¥' + num(bs.taxUnbooked))
          : '已计提、还没缴' }
    ];
    // v46：预收款项 = 钱收了、货/服务还没给，是实打实欠客户的
    if ((bs.prepaidAdv || 0) > 0.005) {
      owes.push({ k: 'padv', name: '欠客户货（预收款项）', amount: r2(bs.prepaidAdv), note: '钱已经收了，货/服务还没给' });
    }

    // ③ 还没提的折旧：提了利润会更小、但现金一分不变 —— 这正是「赚的和多的」差的一大来源
    var pendRows = [];
    try { pendRows = depreciationPending(month) || []; } catch (e) { pendRows = []; }
    var pendDep = 0;
    pendRows.forEach(function (x) { pendDep += Math.abs(+x.dep || +x.amount || 0); });

    var tr1 = transitList(month);

    // ④ 两个口径对照
    var accrualExp = r2(is.cost + is.expense + is.payroll + is.taxSurcharge + is.incomeTax);
    var two = [
      { k: 'rev', name: '收入', accrual: r2(is.rev), cash: r2(cf.opIn), note: '账面是「该收的」（不含增值税）；现金是「实收的」（含增值税）' },
      { k: 'cost', name: '成本费用（含所得税）', accrual: accrualExp, cash: r2(cf.opOut), note: '账面是「该花的」；现金是「真付出去的」' },
      { k: 'net', name: '净额', accrual: r2(is.netProfit), cash: r2(cf.net), note: '账面净利润 vs 卡里净增加', strong: true }
    ];

    // ⑤ 差在哪：四条线索（**不是加总关系**）
    var leads = [
      { k: 'ar', name: '客户还欠着', amount: r2(balanceOf('receivable', month)),
        note: arCount + ' 笔未结清' + (arOverdue > 0 ? '，其中逾期 ¥' + num(arOverdue) + '（最长 ' + arMax + ' 天）' : '') + ' —— 这部分已经算进「赚了」，但没进卡里' },
      { k: 'ap', name: '我还没付出去', amount: r2(balanceOf('payable', month)),
        note: '这笔已经算进「花的」，但钱还在自己卡里（所以是加项）' },
      { k: 'tax', name: '欠税还没缴', amount: r2((bs.taxPayable || 0) + (bs.taxUnbooked || 0)),
        note: (bs.taxUnbooked || 0) > 0.005 ? ('含已开票未入账 ¥' + num(bs.taxUnbooked)) : '已计提、未缴纳' },
      { k: 'dep', name: '折旧还没提', amount: r2(pendDep),
        note: pendRows.length ? (pendRows.length + ' 项待提：提完账面利润会更小，但现金一分不变') : '本月折旧已提完' }
    ];

    return {
      month: month, label: mLabel(month),
      profit: { rev: r2(is.rev), cost: r2(is.cost), expense: r2(is.expense), payroll: r2(is.payroll),
        taxSurcharge: r2(is.taxSurcharge), incomeTax: r2(is.incomeTax), netProfit: r2(is.netProfit) },
      cash: { begin: cf.begin, end: cf.end, net: cf.net, opIn: cf.opIn, opOut: cf.opOut, opNet: cf.opNet,
        invNet: cf.invNet, finNet: cf.finNet, salesIn: cf.salesIn, otherIn: cf.otherIn,
        purchaseOut: cf.purchaseOut, wageOut: cf.wageOut, taxOut: cf.taxOut, otherOut: cf.otherOut },
      gap: r2(cf.net - is.netProfit),
      pockets: pockets,
      ar: { amount: r2(balanceOf('receivable', month)), count: arCount, overdue: r2(arOverdue), maxDays: arMax, soon: r2(arSoon) },
      owes: owes,
      totalAssets: bs.totalAssets, totalLiab: bs.totalLiab, totalEquity: bs.totalEquity,
      prepaid: { deposit: pp.deposit, amort: pp.amort },
      vat: { vat: r2(tx.vat), sur: r2(tx.sur), cit: r2(tx.cit) },
      payrollPending: r2(payrollUnpaid(month)),
      unclaimed: claimSummary(month),
      pendingDep: r2(pendDep), pendingCount: pendRows.length,
      transit: { amount: tr1.amount, count: tr1.count, list: tr1.list },
      two: two, leads: leads
    };
  }

  // 本月计提但还没发的工资（payroll 的 paidAmt 留空视为全额已发，与旧数据兼容）
  function payrollUnpaid(month) {
    var t = 0;
    monthly('payroll', month).forEach(function (r) {
      if (r.status === '已作废') return;
      if (r.paidAmt == null || r.paidAmt === '') return;   // 没填 = 按已发处理（老数据口径）
      t += Math.max(0, (+r.amount || 0) - (+r.paidAmt || 0));
    });
    return round2(t);
  }

  /* ---------- v45：流水认领单据（把台账和业务单据缝起来） ----------
     以前资金台账（fund）和应收/应付单据是两条平行的线：
       · 钱进来了，不知道是哪张单收的
       · 应收余额只能靠「收款单」（collect）冲，而收款单本身又跟真实流水没关系
     结果「钱在哪」那张表的四条线索永远凑不出差额 —— 没有这层关系，本来就配不出等式。
     v45 给 fund 记录加 claims:[{kind,id,amount,at}]，认领时：
       · receivable/payable 的 openAmt 减少，口径与 settleInMonth 完全一致（<=0.005 归零 + 已完成）
       · settledBy 追加 { fund: flowId, at, amt }，注意这条没有 collect/pay 字段，
         所以 paidInMonth 的 !x.collect / !x.pay 过滤天然跳过它，不会和收款单双计
       · 撤销时反向回滚；不调用 revertSettlement（那个按 a.at 月份匹配，会误删别的条目）
     方向判定：先看 direction/dim，老数据没有这两个字段时才按 title 关键词猜。 */
  function flowDirOf(r) {
    var dir = String(r.direction || r.dim || '');
    if (/流入|收入|收款/.test(dir)) return 'in';
    if (/流出|支出|付款/.test(dir)) return 'out';
    var t = String(r.title || '');
    if (/付款|发放|缴纳|缴税|支出|购买|采购|报销|划转|还款|付/.test(t)) return 'out';
    return 'in';
  }

  function recOf(kind, id) {
    var arr = db.records[kind] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  function flowClaims(f) {
    var list = (f && Array.isArray(f.claims)) ? f.claims : [];
    var t = 0;
    list.forEach(function (c) { t += +c.amount || 0; });
    return { list: list, sum: round2(t), left: round2((+f.amount || 0) - t) };
  }

  // 当月还没认完的流水；dir 不传就是全部
  function unclaimedFlows(month, dir) {
    var out = [];
    monthly('fund', month).forEach(function (f) {
      if (String(f.status || '') === '已作废') return;
      // v66：由收入/费用单「实收/实付登记」自动生成的流水自带 source+sourceId，
      // 它天生就不该再挂一次应收应付单 —— 原来也走进来报「没挂单」，每录一笔实收
      // 就多一条假警报，待办里永远清不干净。这类流水直接排除。
      if (f.source && f.sourceId) return;
      // v68：对账单导入生成的实收/实付流水写的是 src:'statement'（老数据没有 source/sourceId），
      // 上面那条排除条件正好落空 —— 每导一次对账单就凭空多几条「收付没挂单」，而认领会把
      // 已经冲销过的余额再冲一次。这里把两种字段名都排除掉。
      if (f.src === 'statement' || f.source === 'statement') return;
      var d = flowDirOf(f);
      if (dir && d !== dir) return;
      var c = flowClaims(f);
      if (c.left <= 0.005) return;
      out.push({
        id: f.id, date: f.date, title: f.title, party: String(f.party || ''),
        account: String(f.account || ''), dir: d,
        amount: round2(+f.amount || 0), claimed: c.sum, left: c.left
      });
    });
    out.sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; });
    return out;
  }

  // 给一笔流水找候选单据（不瞎猜：只有「流水里出现了对方名字」或「金额对得上」才给分）
  function claimTargets(fundId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    var dir = flowDirOf(f);
    var kind = dir === 'out' ? 'payable' : 'receivable';
    var amt = +f.amount || 0;
    var fc = flowClaims(f);
    var text = String(f.title || '') + ' ' + String(f.party || '');
    var hb = claimHabitOf(f.title);
    var list = [];
    records(kind).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
      if (open <= 0.005) return;
      var who = partyOf(r);
      var sc = 0, why = [];
      if (who && text.indexOf(who) >= 0) { sc += 500 + who.length; why.push('流水里出现了「' + who + '」'); }
      if (amt > 0.005 && Math.abs(open - amt) < 0.005) { sc += 300; why.push('未结金额和这笔流水一分不差'); }
      else if (amt > 0.005 && Math.abs(open - amt) <= amt * 0.01) { sc += 200; why.push('未结金额与流水相差不到 1%'); }
      if (String(r.date || '').slice(0, 7) === String(f.date || '').slice(0, 7)) { sc += 20; why.push('同一个月'); }
      // v48：上次把这类摘要认给了谁 —— 这是「你给过的证据」，权重高于金额巧合
      if (hb && hb.party && who && who === hb.party) { sc += 250; why.unshift('上次你把「' + hb.title + '」认给了「' + hb.party + '」'); }
      if (!sc) return;
      list.push({
        id: r.id, kind: kind, party: who, date: r.date, dueDate: String(r.dueDate || ''),
        amount: round2(+r.amount || 0), open: round2(open), score: sc, why: why,
        strong: sc >= 100
      });
    });
    list.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.date) < String(b.date) ? -1 : 1;
    });
    // 只有「名字对得上」或「金额对得上」才算强证据；剩下同月的只作参考，单独给
    var strong = [], weak = [];
    list.forEach(function (x) { if (x.strong) strong.push(x); else weak.push(x); });
    return {
      ok: true, flow: { id: f.id, date: f.date, title: f.title, amount: amt, dir: dir },
      kind: kind, left: fc.left, list: strong, weak: weak.slice(0, 8)
    };
  }

  /* v48：认领习惯。
     目的：真实流水的摘要常常只有「经营回款」「服务回款」这种通用词，没有客户名 ——
     系统没有证据说这钱是谁给的。但你手工认过一次之后，这个对应关系就是证据：
     同一个写法，下次优先推荐同一家。
     注意：习惯只是「排序 + 提示」，不是「自动认定」。金额、月份仍然要对得上才放进预演。 */
  function habitKeyOf(title) {
    var t = String(title || '').replace(/[0-9０-９]/g, '').replace(/[\s　]+/g, '');
    t = t.replace(/[，、,。.:：;；\-—_/\\()（）\[\]【】]/g, '');
    return t.length >= 2 ? t : '';
  }
  function claimHabits() {
    var h = (db && db.claimHabits) || {};
    var out = [];
    Object.keys(h).forEach(function (k) {
      var v = h[k] || {};
      out.push({ key: k, title: v.title || k, party: v.party || '', kind: v.kind || '', count: +v.count || 1, at: v.at || '' });
    });
    out.sort(function (a, b) { return (b.count - a.count) || (a.title < b.title ? -1 : 1); });
    return out;
  }
  function claimHabitOf(title) {
    var k = habitKeyOf(title);
    if (!k || k.length < 2) return null;
    var h = (db && db.claimHabits) || {};
    var v = h[k];
    if (!v) return null;
    return { key: k, title: v.title || k, party: v.party || '', kind: v.kind || '', count: +v.count || 1, at: v.at || '' };
  }
  function forgetHabit(key) {
    if (!db || !db.claimHabits || !db.claimHabits[key]) return { ok: false, msg: '没有这条习惯' };
    var old = db.claimHabits[key];
    delete db.claimHabits[key];
    logAudit('habitForget', 'fund', null, { note: '删除认领习惯「' + (old.title || key) + '」→ ' + (old.party || '') });
    save(true);
    return { ok: true, key: key, title: old.title || key, party: old.party || '' };
  }
  /* v49：录入端的「把名字写进摘要」提示 —— 用已学到的习惯反哺录流水。
     只提示、不自动改：摘要里已经有这个客户名就不再提。 */
  function flowTitleSuggest(title) {
    var t0 = String(title || '');
    var h = claimHabitOf(title);
    if (!h || !h.party) {
      // 写法不完全一样，但摘要里已经写了某个认识的客户名 —— 这也算「写好了」，只是不提示补
      var hs = claimHabits();
      for (var i = 0; i < hs.length; i++) {
        var p = hs[i].party;
        if (p && p.length >= 2 && t0.indexOf(p) >= 0) {
          return { hit: true, party: p, key: hs[i].key, kind: hs[i].kind, count: hs[i].count, hasName: true, via: 'name', title: t0 };
        }
      }
      return { hit: false };
    }
    var t = String(title || '');
    return { hit: true, party: h.party, key: h.key, kind: h.kind, count: h.count, hasName: t.indexOf(h.party) >= 0, via: 'habit', title: t };
  }
  function flowTitleWithParty(title, party) {
    var t = String(title || '').replace(/\s+$/, '');
    var p = String(party || '').trim();
    if (!p) return t;
    if (t.indexOf(p) >= 0) return t;
    return (t ? t + ' ' : '') + p;
  }

  // 认领成功后记一条（不改金额、不影响历史；撤销认领也不会把这条忘掉）
  function learnHabit(f, rec) {
    if (!db) return null;
    var k = habitKeyOf(f && f.title);
    if (!k || k.length < 2) return null;
    var party = partyOf(rec) || '';
    if (!party) return null;
    if (!db.claimHabits) db.claimHabits = {};
    var kind = flowDirOf(f) === 'out' ? 'out' : 'in';
    var v = db.claimHabits[k];
    if (v && v.party === party) {
      v.count = (+v.count || 1) + 1;
      v.at = new Date().toISOString();
      v.title = String(f.title || '').slice(0, 40);
      return v;
    }
    db.claimHabits[k] = { party: party, kind: kind, count: 1, at: new Date().toISOString(), title: String(f.title || '').slice(0, 40) };
    return db.claimHabits[k];
  }

  // 认领的纯改动部分（不 pushUndo、不 save）—— 单笔和批量共用，避免两套口径
  function claimCore(f, kind, rec, take, st) {
    st = st || {};
    var status0 = rec.status;
    var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
    if (!Array.isArray(f.claims)) f.claims = [];
    f.claims.push({ kind: kind, id: rec.id, amount: take, at: new Date().toISOString() });
    /* v100：claims 只是镜子，真正的主表是 db.settles —— 老路径（单笔认领、批量认领）也要落一条，
       否则主表会和镜子对不上，勾稽第 27 项立刻报差异。settle() 自己写的时候传 noSettle。 */
    if (!st.noSettle && typeof settleAddRaw === 'function') {
      settleAddRaw(db, {
        flowId: f.id, kind: st.kind || 'normal', docType: kind === 'payable' ? 'pay' : 'recv',
        docId: rec.id, amount: take, bizParty: partyOf(rec),
        settleParty: st.settleParty || partyOf(rec), date: String(f.date || ''), note: st.note || ''
      });
    }
    f.claimedAmt = round2(flowClaims(f).sum);
    // 认领之后这笔钱就挂在单据上了，不再是「预收/预付」
    if (prepaidTagOf(f)) { f.prepaid = ''; f.prepaidNote = ''; f.prepaidAt = ''; }
    if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
    rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: take, date: f.date });
    rec.openAmt = round2(open - take);
    if (rec.openAmt <= 0.005) {
      rec.openAmt = 0;
      rec.status = '已完成';
    }
    if (kind === 'payable') rec.paid = round2((+rec.paid || 0) + take);
    return status0;
  }

  function claimFlow(fundId, docKind, docId, amount) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废，不能认领' };
    // v68：对账单导入时已经按「本期已收/已付」冲过往来，这笔流水不能再认一次，否则余额被冲两遍
    if (f.src === 'statement' || f.source === 'statement') {
      return { ok: false, msg: '这笔流水来自对账单导入，已经冲过往来，不用再认领' };
    }
    var dir = flowDirOf(f);
    var kind = dir === 'out' ? 'payable' : 'receivable';
    if (docKind && docKind !== kind) {
      return { ok: false, msg: dir === 'out' ? '付款流水只能认到应付单' : '收款流水只能认到应收单' };
    }
    var rec = recOf(kind, docId);
    if (!rec) return { ok: false, msg: '找不到这张单据' };
    if (String(rec.status || '') === '已作废') return { ok: false, msg: '这张单据已作废' };
    if (!guardClosed(kind, rec.date, '认领')) {
      return { ok: false, msg: String(rec.date || '').slice(0, 7) + ' 已关账，先解锁再认领' };
    }
    var fc = flowClaims(f);
    var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
    var take = (amount == null) ? Math.min(fc.left, open) : Math.min(+amount || 0, fc.left, open);
    take = round2(take);
    if (!(take > 0.005)) {
      return { ok: false, msg: (fc.left <= 0.005) ? '这笔流水已经认领完了' : '这张单已经结清了' };
    }
    // status0 一定要记：演示/老数据的应收单本来就写着「已完成」，撤销时不能一律改回「处理中」
    var status0 = claimCore(f, kind, rec, take);

    // 认领跨两张记录（流水 + 单据），用 update 型撤销只能退回一边，必须自己记一条双向的
    pushUndo({ type: 'claim', mod: kind, docId: rec.id, fundId: f.id, take: take, status0: status0,
      label: '认领流水 ' + money(take) + ' → ' + (partyOf(rec) || rec.id) });
    learnHabit(f, rec);   // v48：记住「这类摘要 → 这家」，下次优先推荐
    logAudit('claim', kind, rec, { note: '流水 ' + f.id + '（' + (f.title || '') + '）认领 ' + money(take) });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: take, left: flowClaims(f).left, mod: kind, id: rec.id };
  }

  // 批量认领的「预演」：只挑有硬证据的，宁可少认也不瞎猜
  function claimPlan(month, opt) {
    opt = opt || {};
    var flows = unclaimedFlows(month, opt.dir || '');
    var items = [], skipped = [];
    flows.forEach(function (fl) {
      var t = claimTargets(fl.id);
      if (!t.ok || !t.list.length) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount, why: '找不到对得上的单据' });
        return;
      }
      var best = t.list[0];
      var whyTxt = (best.why || []).join('；');
      var nameHit = whyTxt.indexOf('流水里出现了') >= 0;
      var habitHit = whyTxt.indexOf('上次你把') >= 0;
      var exact = whyTxt.indexOf('一分不差') >= 0;
      var near = whyTxt.indexOf('相差不到') >= 0;
      var sameMonth = whyTxt.indexOf('同一个月') >= 0;
      var conf = ((nameHit || habitHit) && (exact || near)) ? 'high'
        : (exact || (habitHit && sameMonth)) ? 'mid' : '';
      if (!conf) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount,
          why: habitHit ? '按上次的认法对上了，但金额差得多，自己核一下' : '只有同月，名字和金额都对不上' });
        return;
      }
      // 同一分数有多个候选时说明证据不够排他，交给人挑
      var same = t.list.filter(function (x) { return x.score === best.score; }).length;
      if (same > 1) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount, why: '有 ' + same + ' 张单一样可疑，自己挑' });
        return;
      }
      var take = round2(Math.min(t.left, best.open));
      if (!(take > 0.005)) return;
      items.push({
        fundId: fl.id, date: fl.date, title: fl.title, amount: round2(+fl.amount || 0), left: round2(t.left),
        docKind: t.kind, docId: best.id, docParty: best.party || '', docDate: best.date, docOpen: best.open,
        take: take, why: best.why || [], conf: conf, habit: habitHit
      });
    });
    var total = 0;
    items.forEach(function (x) { total += x.take; });
    return {
      month: month, items: items, count: items.length, total: round2(total),
      high: items.filter(function (x) { return x.conf === 'high'; }).length,
      skipped: skipped, skipCount: skipped.length
    };
  }

  // 批量执行（一次撤销能把整批退回去）
  function claimApplyMany(items, opt) {
    opt = opt || {};
    if (!Array.isArray(items) || !items.length) return { ok: false, msg: '没有要认领的流水', done: [] };
    var done = [], failed = [], months = {};
    items.forEach(function (it) {
      var f = recOf('fund', it.fundId);
      if (!f) { failed.push({ fundId: it.fundId, msg: '找不到这笔流水' }); return; }
      if (String(f.status || '') === '已作废') { failed.push({ fundId: it.fundId, msg: '流水已作废' }); return; }
      var kind = flowDirOf(f) === 'out' ? 'payable' : 'receivable';
      var rec = recOf(kind, it.docId);
      if (!rec) { failed.push({ fundId: it.fundId, msg: '找不到单据' }); return; }
      if (String(rec.status || '') === '已作废') { failed.push({ fundId: it.fundId, msg: '单据已作废' }); return; }
      if (!guardClosed(kind, rec.date, '认领')) { failed.push({ fundId: it.fundId, msg: String(rec.date || '').slice(0, 7) + ' 已关账' }); return; }
      var fc = flowClaims(f);
      var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
      var take = round2(Math.min((+it.take || fc.left), fc.left, open));
      if (!(take > 0.005)) { failed.push({ fundId: it.fundId, msg: '已经认领完 / 单据已结清' }); return; }
      var status0 = claimCore(f, kind, rec, take);
      learnHabit(f, rec);
      months[String(rec.date || '').slice(0, 7)] = 1;
      done.push({ fundId: f.id, mod: kind, docId: rec.id, take: take, status0: status0, party: partyOf(rec) || '' });
    });
    if (done.length) {
      var total = 0;
      done.forEach(function (x) { total += x.take; });
      pushUndo({ type: 'claimBatch', list: done, label: '批量认领 ' + done.length + ' 笔 ' + money(round2(total)) });
      logAudit('claimBatch', 'fund', null, { note: '批量认领 ' + done.length + ' 笔，合计 ' + money(round2(total)) });
      rebuildMonths();
      rebuildRecvPaySeries();
      Object.keys(months).forEach(function (m) { syncCollected(m); });
      save(true);
    }
    var sum = 0;
    done.forEach(function (x) { sum += x.take; });
    return { ok: done.length > 0, done: done, count: done.length, total: round2(sum), failed: failed };
  }

  function unclaimFlow(fundId, docKind, docId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    var kind = docKind || 'receivable';
    var rec = recOf(kind, docId);
    if (!rec) return { ok: false, msg: '找不到这张单据' };
    var claims = Array.isArray(f.claims) ? f.claims : [];
    var idx = -1;
    for (var i = claims.length - 1; i >= 0; i--) {
      if (claims[i].id === docId) { idx = i; break; }
    }
    if (idx < 0) return { ok: false, msg: '这笔流水没有认领过这张单' };
    var c = claims[idx];
    var status0 = rec.status;
    claims.splice(idx, 1);
    f.claimedAmt = round2(flowClaims(f).sum);
    var amt = +c.amount || 0;
    var sb = Array.isArray(rec.settledBy) ? rec.settledBy : [];
    for (var j = sb.length - 1; j >= 0; j--) {
      if (sb[j].fund === f.id && Math.abs((+sb[j].amt || 0) - amt) < 0.005) { sb.splice(j, 1); break; }
    }
    rec.settledBy = sb;
    rec.openAmt = round2((rec.openAmt == null ? 0 : +rec.openAmt || 0) + amt);
    if (rec.openAmt > 0.005 && rec.status === '已完成') rec.status = '处理中';
    if (kind === 'payable') rec.paid = round2(Math.max(0, (+rec.paid || 0) - amt));
    /* v100：撤销认领同样要在主表留痕（金额取反 + undoOf），不物理删 */
    if (typeof settleAliveOf === 'function') {
      var alive = settleAliveOf().filter(function (x) {
        return String(x.flowId) === String(f.id) && String(x.docId) === String(rec.id) && Math.abs((+x.amount || 0) - amt) < 0.005;
      }).pop();
      if (alive) {
        settleAddRaw(db, {
          flowId: alive.flowId, kind: alive.kind, docType: alive.docType, docId: alive.docId,
          amount: -amt, bizParty: alive.bizParty, settleParty: alive.settleParty,
          date: new Date().toISOString().slice(0, 10), note: '撤销认领 ' + alive.id, undoOf: alive.id
        });
      }
    }

    pushUndo({ type: 'unclaim', mod: kind, docId: rec.id, fundId: f.id, take: amt, status0: status0,
      label: '撤销认领 ' + money(amt) });
    logAudit('unclaim', kind, rec, { note: '撤销流水 ' + f.id + ' 的认领 ' + money(amt) });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: amt };
  }

  // 当月台账与单据的挂接情况（给「钱在哪」用）
  function claimSummary(month) {
    // v68：对账单导入生成的实收/实付已经冲过往来，不能算进「没挂单」
    var flows = monthly('fund', month).filter(function (f) {
      if (String(f.status || '') === '已作废') return false;
      if (f.src === 'statement' || f.source === 'statement') return false;
      return true;
    });
    var inAll = 0, outAll = 0, inClaimed = 0, outClaimed = 0, nIn = 0, nOut = 0;
    var list = [];
    flows.forEach(function (f) {
      var d = flowDirOf(f);
      var amt = +f.amount || 0;
      var c = flowClaims(f);
      if (d === 'out') { outAll += amt; outClaimed += c.sum; } else { inAll += amt; inClaimed += c.sum; }
      if (c.left > 0.005) {
        if (d === 'out') nOut++; else nIn++;
        list.push({ id: f.id, date: f.date, title: f.title, dir: d, amount: round2(amt), claimed: c.sum, left: c.left, count: c.list.length });
      }
    });
    list.sort(function (a, b) { return b.left - a.left; });
    return {
      month: month, label: mLabel(month),
      inAll: round2(inAll), outAll: round2(outAll),
      inClaimed: round2(inClaimed), outClaimed: round2(outClaimed),
      inLeft: round2(inAll - inClaimed), outLeft: round2(outAll - outClaimed),
      nIn: nIn, nOut: nOut, count: list.length, list: list,
      rate: (inAll + outAll) > 0.005 ? Math.round((inClaimed + outClaimed) / (inAll + outAll) * 1000) / 10 : null
    };
  }

  /* ---------- v46：预收 / 预付（钱到了、单还没开） ----------
     以前这两个词只出现在提示文案里：认领面板会说「可能是这笔钱还没开单（预收/预付）」，
     但账上没有地方落。结果就是「现金多了、负债没多」，全落进资产负债表那行
     「平衡差额（未联动损益）」里，谁也说不清。
     现在给资金流水一个标记：prepaid = 'adv'（预收款项，负债）/ 'pfd'（预付账款，资产）。
     它的语义是「这笔钱还没挂到任何单据上，先按预收/预付挂着」——
     一旦认领到单据，标记就自动失效（不再计入预收/预付）。 */
  var PREPAID_KINDS = { adv: '预收款项', pfd: '预付账款' };

  function prepaidTagOf(f) {
    if (!f) return '';
    return (f.prepaid === 'adv' || f.prepaid === 'pfd') ? f.prepaid : '';
  }

  function markPrepaid(fundId, kind, note) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废' };
    var k = (kind === 'pfd') ? 'pfd' : 'adv';
    var dir = flowDirOf(f);
    if (k === 'adv' && dir !== 'in') return { ok: false, msg: '只有收款流水才能记成预收（先收钱、单还没开）' };
    if (k === 'pfd' && dir !== 'out') return { ok: false, msg: '只有付款流水才能记成预付（先付钱、货还没到）' };
    var fc = flowClaims(f);
    if (fc.sum > 0.005) return { ok: false, msg: '这笔流水已经认领到单据上了，先撤销认领再记预收/预付' };
    if (prepaidTagOf(f) === k) return { ok: true, kind: k, already: true };
    var before = JSON.parse(JSON.stringify(f));
    f.prepaid = k;
    f.prepaidNote = String(note || '').trim().slice(0, 40);
    f.prepaidAt = new Date().toISOString();
    pushUndo({ type: 'update', mod: 'fund', rec: before, label: PREPAID_KINDS[k] + ' ' + (+f.amount || 0) });
    logAudit('prepaid', 'fund', f, { note: PREPAID_KINDS[k] + (note ? ('：' + note) : '') });
    rebuildMonths();
    save(true);
    return { ok: true, kind: k };
  }

  function unmarkPrepaid(fundId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (!prepaidTagOf(f)) return { ok: true, already: true };
    var before = JSON.parse(JSON.stringify(f));
    f.prepaid = '';
    f.prepaidNote = '';
    f.prepaidAt = '';
    pushUndo({ type: 'update', mod: 'fund', rec: before, label: '取消预收/预付 ' + (+f.amount || 0) });
    logAudit('prepaid', 'fund', f, { note: '取消预收/预付标记' });
    rebuildMonths();
    save(true);
    return { ok: true };
  }

  // 截至某月还挂着预收/预付的流水（已认领的不再计入）
  function prepaidBook(month) {
    var adv = 0, pfd = 0, advList = [], pfdList = [];
    (db.records.fund || []).forEach(function (f) {
      if (!live(f)) return;
      var k = prepaidTagOf(f);
      if (!k) return;
      if (String(f.date || '').slice(0, 7) > month) return;
      if (flowClaims(f).sum > 0.005) return;
      var amt = +f.amount || 0;
      if (k === 'adv') {
        adv += amt;
        advList.push({ id: f.id, date: f.date, title: f.title, party: f.party, amount: amt, note: f.prepaidNote || '' });
      } else {
        pfd += amt;
        pfdList.push({ id: f.id, date: f.date, title: f.title, party: f.party, amount: amt, note: f.prepaidNote || '' });
      }
    });
    var list = advList.concat(pfdList).sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    return {
      month: month, label: mLabel(month),
      adv: r2(adv), pfd: r2(pfd), net: r2(adv - pfd),
      advList: advList, pfdList: pfdList, list: list, count: list.length
    };
  }

  /* ---------- v46：净利润 → 现金 的桥表 ----------
     一行一行把「账面赚的」调成「卡里多的」：
       净利润
       + 折旧与摊销（不动现金的费用）
       − 应收账款增加（开单了没收到钱）
       + 应付账款增加（收到货/服务了没付钱）
       + 预收款项增加（先收钱没开单）
       − 预付账款增加（先付钱没拿货）
       = 应该增加多少现金
     与现金流量表的净额相减 = 还没解释的差额（residual）。
     自洽的账（闭环示例账套）这一行必须是 0；演示账套不是 0，界面会如实标出来。 */
  function cashBridge(month) {
    var pm = mIdx(month) > 0 ? MONTHS[mIdx(month) - 1] : '';
    function bal(k, m) { return m ? balanceOf(k, m) : 0; }
    var is = incomeStatement(month);
    var cf = cashFlow(month);
    var dbk = depreciationBreak(month);
    var dep = r2((+dbk.admin || 0) + (+dbk.cost || 0) + (+dbk.sell || 0) + (+dbk.rd || 0));
    var amort = 0;
    records('expense').forEach(function (r) {
      if (!live(r)) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      if (amortOf(r) < 2) return;   // 一次性费用已经全额进了损益，不用再加回
      amort += amortShareOf(r, month);
    });
    amort = r2(amort);
    var pp = prepaidBook(month);
    var ppB = pm ? prepaidBook(pm) : { adv: 0, pfd: 0 };
    var dAr = r2(bal('receivable', month) - bal('receivable', pm));
    var dAp = r2(bal('payable', month) - bal('payable', pm));
    var dAdv = r2(pp.adv - ppB.adv);
    var dPfd = r2(pp.pfd - ppB.pfd);
    // 项目名跟着方向走：应收减少 / 应付减少时写「加」，免得出现「加：应付账款增加 −¥62,400」这种读起来别扭的行
    function adjName(upWord, downWord, d) { return (d > 0 ? upWord : (d < 0 ? downWord : upWord)); }
    var terms = [
      { k: 'net', name: '净利润', amount: r2(is.netProfit), note: '利润表' },
      { k: 'dep', name: '加：折旧与摊销', amount: r2(dep + amort), note: '不动现金的费用（折旧 ' + num(dep) + ' / 摊销 ' + num(amort) + '）' },
      { k: 'ar', name: adjName('减：应收账款增加', '加：应收账款减少', dAr), amount: r2(-dAr), note: dAr >= 0 ? '开单了还没收到钱' : '这个月收回来的比开单多' },
      { k: 'ap', name: adjName('加：应付账款增加', '减：应付账款减少', dAp), amount: dAp, note: dAp >= 0 ? '收到货/服务了还没付钱' : '这个月付出去的比欠的多' },
      { k: 'adv', name: adjName('加：预收款项增加', '减：预收款项减少', dAdv), amount: dAdv, note: '先收钱、单还没开' },
      { k: 'pfd', name: adjName('减：预付账款增加', '加：预付账款减少', dPfd), amount: r2(-dPfd), note: '先付钱、货还没到' }
    ];
    var total = 0;
    terms.forEach(function (t) { total += t.amount; });
    total = r2(total);
    var cashNet = r2(cf.net);
    var residual = r2(cashNet - total);
    return {
      month: month, label: mLabel(month), prevMonth: pm,
      terms: terms, total: total, cashNet: cashNet, residual: residual,
      balanced: Math.abs(residual) < 1,
      note: Math.abs(residual) < 1
        ? '每一分钱都能对上：账面赚的经过这几项调整，正好等于卡里多的。'
        : '还差 ' + num(Math.abs(residual)) + ' 对不上：说明有损益没在这几项里落地（例如期初余额、税金、固定资产、跨期挂账）。账越自洽，这个数越接近 0。'
    };
  }

  /* ---------- v46：闭环示例账套 ----------
     演示账套的 462 笔流水是各模块独立造的，跟单据没有对应关系，
     所以「净利润 → 现金」永远配不平（v44 实测：差额 31 万）。
     这里造一套小而自洽的账：3 个月、2 个客户、1 个供应商，
     每笔收款都认到具体的应收单上，预收/预付各一笔，
     桥表 residual 必须是 0 —— 用来看「配平长什么样」，也是自测基准。 */
  function newLoopBook(name) {
    var nm = String(name || '').trim() || '闭环示例（桥表能配平）';
    newBook(nm);
    var M = ['2026-06', '2026-07', '2026-08'];
    db.meta.bookStart = M[0];
    db.meta.dataEnd = M[2];
    db.meta.demo = false;
    db.meta.seeded = true;
    db.settings.brand = '单机版 · 闭环示例';
    db.settings.demo = false;
    db.opening = { cash: 100000, bank: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };
    db.reports = { capitalReserve: 0, surplusReserve: 0, equity: 100000, taxRate: 0 };
    var opt = { batch: true };
    function put(k, rec) { return addRecord(k, rec, opt); }
    var C = '凯达贸易', C2 = '新元科技', S = '恒盛材料';
    // 6 月
    put('receivable', { date: '2026-06-05', party: C, title: '6 月货款', amount: 60000, dueDate: '2026-06-30' });
    put('income', { date: '2026-06-05', party: C, title: '6 月货款', amount: 60000, actualIn: 50000, collected: 50000 });
    put('cost', { date: '2026-06-20', party: S, title: '原材料', pool: '直接材料', amount: 30000 });
    put('payable', { date: '2026-06-20', party: S, title: '原材料款', amount: 30000, dueDate: '2026-07-20' });
    put('expense', { date: '2026-06-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
    // 7 月
    put('receivable', { date: '2026-07-05', party: C, title: '7 月货款', amount: 80000, dueDate: '2026-07-31' });
    put('income', { date: '2026-07-05', party: C, title: '7 月货款', amount: 80000, actualIn: 80000, collected: 80000 });
    put('cost', { date: '2026-07-20', party: S, title: '原材料', pool: '直接材料', amount: 40000 });
    var p7 = put('payable', { date: '2026-07-20', party: S, title: '原材料款', amount: 40000, dueDate: '2026-08-20' });
    put('expense', { date: '2026-07-28', title: '房租', budgetItem: '管理费用', amount: 10000, actualOut: 10000 });
    var f7 = put('fund', { date: '2026-07-25', title: '付 恒盛材料 货款', party: S, amount: 10000 });
    // 8 月
    put('receivable', { date: '2026-08-05', party: C2, title: '8 月货款', amount: 90000, dueDate: '2026-08-31' });
    put('income', { date: '2026-08-05', party: C2, title: '8 月货款', amount: 90000, actualIn: 60000, collected: 60000 });
    put('cost', { date: '2026-08-20', party: S, title: '原材料', pool: '直接材料', amount: 45000 });
    var p8 = put('payable', { date: '2026-08-20', party: S, title: '原材料款', amount: 45000, dueDate: '2026-09-20' });
    put('expense', { date: '2026-08-28', title: '房租', budgetItem: '管理费用', amount: 12000, actualOut: 12000 });
    var f8 = put('fund', { date: '2026-08-22', title: '付 恒盛材料 货款', party: S, amount: 45000 });
    var adv = put('fund', { date: '2026-08-26', title: '预收 华兴包装 定金', party: '华兴包装', amount: 20000 });
    var pfd = put('fund', { date: '2026-08-27', title: '预付 恒盛材料 定金', party: S, amount: 15000 });
    // 认领：把「实收 · 6 月货款」等自动生成的收款流水挂到对应应收单上
    function claimBySource(kind, month, party) {
      var docs = (db.records[kind] || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month && r.party === party; });
      var doc = docs[0];
      if (!doc) return;
      var fund = (db.records.fund || []).filter(function (f) {
        return f.source === 'income' && String(f.date || '').slice(0, 7) === month && (!f.claims || !f.claims.length);
      })[0];
      if (!fund) return;
      claimFlow(fund.id, kind, doc.id, null, month === '2026-06');
    }
    claimBySource('receivable', '2026-06', C);
    claimBySource('receivable', '2026-07', C);
    claimBySource('receivable', '2026-08', C2);
    if (f7 && p7) claimFlow(f7.id, 'payable', p7.id, 10000, true);
    if (f8 && p8) claimFlow(f8.id, 'payable', p8.id, 45000, true);
    if (adv) markPrepaid(adv.id, 'adv', '华兴包装定金');
    if (pfd) markPrepaid(pfd.id, 'pfd', '恒盛材料定金');
    // v78：演示账套全部走 put()（batch:true），逐条重算与落盘被跳过 —— 这里一次补齐。
    afterBatch();
    undoStack = [];
    return { ok: true, book: curBook, name: nm, months: M, bridge: cashBridge(M[2]) };
  }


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
    var m = month || DATA_END;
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
    var m = month || DATA_END;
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
    var m = month || DATA_END;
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
    var m = month || DATA_END;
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
    var m = month || DATA_END;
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
    var m = String(opt.month || ar.date || '').slice(0, 7) || DATA_END;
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
    var m = String(month || DATA_END).slice(0, 7);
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
    var m = String(month || DATA_END).slice(0, 7);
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
      Math.abs(gap) <= 1 ? ''
        : (Math.abs(gapNew) <= 1 ? '这是以前月份留下的差额，本月没再增加；本月新增的差额才是硬伤'
          : '本月又新增了差额，去「月末处理 → 损益联动」把本月损益补上（费用没付钱的，先在费用页点「未付费用转应付」）'), 'pnl');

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

  /* ---------- v33：预测准确率 = 预测净额 vs 真实资金净额 ----------
     以前「预测准确率」只是把每条预测项的 confidence 字段加权平均，跟真实结果毫无关系。
     现在逐月把「预测净额」（forecast 模块当月预测项合计）与「真实资金净额」
     （cashFlow(m).net，即资金台账余额变动）对比：
       偏差率 dev = |预测 − 实际| / |实际|
       准确率 acc = max(0, 1 − dev)
     只有「当月有预测项」且「当月有资金余额」的月份才计入，避免拿空数据算出一个 100%。 */
  function forecastAccuracy(months) {
    var n = months == null ? 6 : Math.max(1, Math.min(24, months|0));
    var end = mIdx(DATA_END);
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
    month = month || DATA_END;
    var key = month + '|' + dataRev + '|' + ((db.settings && db.settings.modulesOff) || []).length;
    if (reconCache.key === key && reconCache.val) return reconCache.val;
    var val = reconcile(month);
    reconCache.key = key;
    reconCache.val = val;
    return val;
  }
  function reconCacheClear() { reconCache.key = ''; reconCache.val = null; dataRev++; }

    function reconcile(month) {
    month = month || DATA_END;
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
      return balanceOf(kind, MONTHS[i]);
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
    var taxAll = total('tax', month);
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
    add('19', '权益可推导性：报表权益 ↔ 按业务推导的权益',
      bs.equityDerived, bs.totalEquity, 0.01,
      '本工具不是复式记账：收入/费用记录不会自动生成应收应付或资金流水，权益只能取「资产 - 负债」的平衡数。' +
      '差额 = ' + num(bs.equityAdjust) + '，即资产负债表里「平衡差额（未联动损益）」那一行。' +
      '想让权益完全可推导，需要把每笔收入挂到应收单、每笔费用挂到应付单或资金流水',
      '看「资产负债表」权益区的平衡差额行；差额为 0 时该项自动通过', 'warn');

    // 20. 未识别税种：税种名称无法归入 增值税/企业所得税/个人所得税/附加税费 的，会被当成「税金及附加」或漏计
    add('20', '税务模块：所有税种均可归类（无未识别税种）',
      0, tx16.other, 0.005,
      '税务模块里有税种名称没被识别：' + (tx16.unknown.length ? tx16.unknown.join('、') : '无') +
      '。它们既不算增值税也不算所得税，只能落进税金及附加，会让利润表口径失真',
      '把税种改成标准名称（增值税 / 企业所得税 / 个人所得税 / 城建税 / 教育费附加 / 印花税 等），或在 core.js 的 taxKind() 里补关键词',
      'fail');

    // 21. 间接法核对：经营活动现金净额 ≈ 净利润 + 折旧 - 应收增加 + 应付增加 + 应交税费增加
    //     这是现金流量表「补充资料（间接法）」的标准勾稽，差额能直接看出损益与现金脱钩多少
    // v16：处置记录的 dep 是「冲回累计折旧」的负数，不是当期折旧费用，不能加回净利润
    var depM = r2(sum(monthly('asset', month), function (r) { return r.source === 'disposal' ? 0 : (r.dep || 0); }));
    var dAR = r2(recvBal - prevBalOf('receivable'));
    var dAP = r2(payBal - prevBalOf('payable'));
    var taxBal = balanceOf('tax', month);
    var dTax = r2(taxBal - prevBalOf('tax'));
    // v46：把预收/预付也并进来 —— 否则收了定金/付了定金，这一项必报差。
    // 口径与报表「钱在哪 → 净利润到现金的桥表」完全一致（同一个 cashBridge），避免两处算法打架。
    var ppM = prepaidBook(month), ppMPrev = prevBalOf('prepaid');
    var dAdv = r2(ppM.adv - ppMPrev.adv), dPfd = r2(ppM.pfd - ppMPrev.pfd);
    var indirect = r2(is.netProfit + depM - dAR + dAP + dTax + dAdv - dPfd);
    add('21', '间接法核对：经营现金净额 ↔ 净利润 + 折旧 - 应收增加 + 应付增加 + 应交税费增加 + 预收增加 - 预付增加',
      indirect, cf.opNet, 0.01,
      '现金流量表补充资料的标准勾稽（与报表「钱在哪 → 桥表」同一算法）。差额 = ' + num(r2(cf.opNet - indirect)) +
      '，说明损益和现金两套账没有完全联动（折旧 ' + num(depM) + '，应收变动 ' + num(dAR) +
      '，应付变动 ' + num(dAP) + '，应交税费变动 ' + num(dTax) +
      '，预收变动 ' + num(dAdv) + '，预付变动 ' + num(dPfd) + '）',
      '差额长期存在时，检查是否有收入未开应收单、费用未走应付单、或资金流水手工录入未挂单据',
      'warn');

    // 22. 资金流水来源完整性：由「实际收付」自动生成的流水，必须还能找到对应的收入/支出单，且金额一致
    var orphan = [], mismatch = [];
    (db.records.fund || []).forEach(function (r) {
      if (!r.source) return;                       // 手工录入的流水没有来源，属正常
      var pool = db.records[r.source] || [];
      var hit = null;
      for (var i = 0; i < pool.length; i++) { if (pool[i].id === r.sourceId) { hit = pool[i]; break; } }
      if (!hit) { orphan.push(r.id); return; }
      /* v88：税单「上缴」生成的流出，金额比对的是税单的应纳额（它没有 actualOut 字段） */
      var want = r2(r.source === 'income' ? (hit.actualIn || 0)
        : (r.source === 'tax'
          ? (+hit.taxAmt != null && hit.taxAmt !== '' ? +hit.taxAmt : (+hit.amount || 0))
          : (hit.actualOut || 0)));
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
    var stmDiffs = [];
    ['receivable', 'payable'].forEach(function (k) {
      try {
        stmtCheck(month, k).diffs.forEach(function (d) { d.kind = k; stmDiffs.push(d); });
      } catch (e) { }
    });
    add('24', '对账单台账 ↔ 账面往来余额（导入的期初/新增/已收付是否落地）',
      0, stmDiffs.length, 0.005,
      stmDiffs.length ? ('有 ' + stmDiffs.length + ' 家对不上：' + stmDiffs.slice(0, 3).map(function (d) {
        return d.party + ' 差 ' + d.diff;
      }).join('；')) : '对账单与账面一致',
      '重新导一次该月对账单（勾「接受期初差异」），或到应收/应付里核对是否有人手工改过余额',
      'warn');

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
        var mc = flowClaims(f).sum;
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

    return {
      month: month, ok: issues.length === 0, items: items, issues: issues, warns: warns,
      identity: items.filter(function (it) { return it.kind === 'identity'; }),
      cross: items.filter(function (it) { return it.kind === 'fail'; }),
      noData: !anyRec,
      checkedAt: new Date().toISOString(),
      total: items.length,
      failed: issues.length,
      failedCross: items.filter(function (it) { return it.kind === 'fail' && !it.ok; }).length,
      warnCount: warns.length
    };
  }

