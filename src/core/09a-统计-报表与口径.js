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
      // v207：上缴税单是「把欠的税付掉」（借应交税费、贷现金），不是本月的计提数。
      // 不剔掉的话：1 月计提附加 3,792、2 月上缴再记一张 3,792 → 2 月利润表附加税翻倍。
      if (String(r.isRemit || '') === '上缴') return;
      var t = String(r.taxType || r.dim || '');
      // v243：金额按「带符号」累加（与 vatSummary v69 同一口径）。
      // 红字税单本来就是负数，是「冲销多计提」；以前这里取绝对值，等于冲销反而再加一笔，
      // 让税金及附加 / 所得税费用 / 应交税费三处一起偏高。只有「上缴」单被排除（见上）
      // 和「已作废」单被跳过，其余一律保留符号。
      var a = +r.amount || 0;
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
    // v176：区间归一收口到 monthRange（传完整日期不再漏首月）
    var rb = monthRange(from, to), lo = rb.from || MONTHS[0] || '', hi = rb.to || lo;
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
  /* v281：把「扫一遍发票 + 认证清单」的原始累加抽出来 ——
     小规模免征线要按「申报期（季度）」汇总销售额，不能再靠 vatSummary 自己递归
     （会无限递归）。_vatScan 只算原始累加量，不含身份 / 免征 / 已缴 / 税单这些派生判断。 */
  function _vatScan(month) {
    /* v250：入参可能是完整日期（2026-09-01）—— 先归到月，否则 effM !== month 全落空、整张表变 0 */
    month = String(month || '').slice(0, 7);
    var outTax = 0, outCnt = 0, outRed = 0, inTax = 0, inCnt = 0, inRed = 0, inPending = 0;
    var inTransferOut = 0;
    var outBase = 0, inBase = 0;
    // v281：开了增值税专用发票的销售额 —— 小规模这部分不免税（买家要拿去抵扣）
    var specialBase = 0, specialTax = 0;
    // v70：免税 / 零税率 / 不征税 与「0%」不是一回事 —— 免税进项不得抵扣，零税率可退
    var exemptBase = 0, zeroBase = 0, noTaxBase = 0;
    /* v249：进项票按「认证（抵扣）月份」入申报口径，不是开票月份 ——
       8 月开票、9 月才勾选认证的进项，8 月就抵掉等于提前少交税。
       销项票仍按开票日期（纳税义务发生时间）。 */
    records('invoice').forEach(function (r) {
      if (!live(r)) return;
      // 作废票不计入申报口径
      if (r.status === '已作废') return;
      var dir = invoiceDir(r);
      var effM = String((dir === 'in' && r.certDate) ? r.certDate : (r.date || '')).slice(0, 7);
      if (effM !== month) return;
      // v69：金额与税额按「带符号」累加。红字票本来就是负数，取绝对值等于「冲销反而多交税」
      var amt = +r.amount || 0;
      var tax = +r.taxAmt || 0;
      var red = amt < 0 || tax < 0;
      if (dir === 'in') {
        inBase = r2(inBase + amt);
        // 待认证的进项不能抵，单独累计；认证之后才算进 inTax
        if (invoiceVerified(r) === 'pending') inPending = r2(inPending + tax);
        else inTax = r2(inTax + tax);
        /* v256：进项税额转出 —— 已抵扣的进项后来用于不得抵扣项目，转出税额从进项抵扣里减掉 */
        var tro = r2(Math.abs(+r.transferOut || 0));
        if (tro > 0.005) {
          inTransferOut = r2(inTransferOut + tro);
          if (invoiceVerified(r) !== 'pending') inTax = r2(inTax - tro);
        }
        if (red) inRed++; else inCnt++;
      } else {
        var _pk = parseRate(r.taxRate).kind;
        if (_pk === 'exempt') exemptBase = r2(exemptBase + amt);
        else if (_pk === 'notax') noTaxBase = r2(noTaxBase + amt);
        else if (_pk === 'zero') zeroBase = r2(zeroBase + amt);
        outBase = r2(outBase + amt);
        outTax = r2(outTax + tax);
        // v281：专票单独累计（小规模专票不免税）
        if (String(r.type || '').indexOf('专用') >= 0) { specialBase = r2(specialBase + amt); specialTax = r2(specialTax + tax); }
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
    /* v281：原始累加到此为止 —— 身份 / 免征 / 已缴 / 税单这些派生判断全部放到 vatSummary */
    return {
      outTax: outTax, outCnt: outCnt, outRed: outRed,
      inTax: inTax, inCnt: inCnt, inRed: inRed, inPending: inPending,
      inTransferOut: inTransferOut,
      outBase: outBase, inBase: inBase,
      specialBase: specialBase, specialTax: specialTax,
      exemptBase: exemptBase, zeroBase: zeroBase, noTaxBase: noTaxBase,
      noBillOn: nbOn, noBillBase: nbBase, noBillTax: nbTax,
      noBillPendingBase: nbPendingBase,
      noBillPending: nbOn ? nb.pending : [],
      noBillParties: nbOn ? nb.parties : [],
      nbRaw: nb
    };
  }

  /* v281：小规模免征线要按「申报期」算，不能一律按月 ——
     小规模按季申报的，免征线是「季度不含税销售额 ≤ 30 万」；按月申报的才是「月 ≤ 10 万」。
     vatFilingPeriod 早就声明小规模按季申报，这里却按月判：1 月开票 12 万、2/3 月 0
     （季度合计 12 万 < 30 万，本应全免）被凭空算出 1200 的税；反过来单月 9 万但季度 32 万
     又会逐月免掉、少算税。开增值税专票的部分不免（买家要抵扣），单独累计。
     申报频率放 settings.vatFilingFreq（'quarterly' 默认 / 'monthly'），阈值
     季度默认 300000（vatFreeQuarterly）、月默认 100000（vatFreeMonthly）。 */
  function _vatFreq(st) {
    st = st || {};
    if (st.taxpayer !== 'small') return 'monthly';   // 一般纳税人恒按月
    if (st.vatFilingFreq === 'monthly') return 'monthly';
    return 'quarterly';   // 小规模默认按季（与 vatFilingPeriod 一致，且对纳税人更有利）
  }
  function _smallQuarterSales(month) {
    month = String(month || '').slice(0, 7);
    var y = month.slice(0, 4), mo = +month.slice(5, 7);
    var qStart = Math.floor((mo - 1) / 3) * 3 + 1;
    var sales = 0, special = 0, specialTaxAmt = 0;
    for (var i = 0; i < 3; i++) {
      var s = _vatScan(y + '-' + pad2(qStart + i));
      sales = r2(sales + s.outBase);
      special = r2(special + s.specialBase);
      specialTaxAmt = r2(specialTaxAmt + s.specialTax);
    }
    return { sales: sales, special: special, specialTax: specialTaxAmt, from: y + '-' + pad2(qStart), to: y + '-' + pad2(qStart + 2) };
  }

  function vatSummary(month) {
    month = String(month || '').slice(0, 7);
    var _s = _vatScan(month);
    var outTax = _s.outTax, outCnt = _s.outCnt, outRed = _s.outRed;
    var inTax = _s.inTax, inCnt = _s.inCnt, inRed = _s.inRed, inPending = _s.inPending;
    var inTransferOut = _s.inTransferOut;
    var outBase = _s.outBase, inBase = _s.inBase;
    var exemptBase = _s.exemptBase, zeroBase = _s.zeroBase, noTaxBase = _s.noTaxBase;
    var nbOn = _s.noBillOn, nbBase = _s.noBillBase, nbTax = _s.noBillTax, nbPendingBase = _s.noBillPendingBase;
    var nb = _s.nbRaw;
    /* v263：纳税身份 —— 以前这里写死「销项 − 进项」（一般纳税人口径），而「真实经营」页
       （06/13）早已做了小规模/一般/核定的选择器并记在 settings.taxpayer / vatLevy 里，
       两处对不上：发票页、应交税费余额、报表、凭证核对全部按一般纳税人算，
       选了小规模只在那张老板表上生效。这里改成按 settings 走。
       小规模：发票税额本身就是应纳税额（发票税率栏写的就是征收率），进项不得抵扣。 */
    var _st0 = db.settings || {};
    /* v263：默认一般纳税人 —— 只有显式设成 small 才走小规模口径。以前写成
       「不等于 general 就是 small」，而 settings 里根本没有 taxpayer 这个键（它是「真实经营」页
       才会写进去的可选设置），于是全库默认当成小规模：发票税额直接当应交、
       月销售额 ≤10 万一律免征，v69/v71 那些「应交 13,000」的用例当场变 0。 */
    var _mode0 = _st0.taxpayer === 'small' ? 'small' : 'general';
    var _levy0 = +_st0.vatLevy;
    if (!isFinite(_levy0) || _levy0 < 0 || _levy0 > 0.13) _levy0 = 0.01;
    var _exempt0 = false, _q = null, _thr = 0, _specialDue = 0, _freq0 = 'monthly';
    if (_mode0 === 'small' && _levy0 > 0) {
      _freq0 = _vatFreq(_st0);
      if (_freq0 === 'monthly') {
        // 按月申报：免征线是「单月不含税销售额 ≤ 10 万」，专票部分不免
        _thr = +_st0.vatFreeMonthly;
        if (!isFinite(_thr) || _thr <= 0) _thr = 100000;
        _q = { sales: outBase, special: _s.specialBase, specialTax: _s.specialTax, from: month, to: month };
        _exempt0 = _q.sales > 0 && _q.sales <= _thr;
      } else {
        // 按季申报（小规模默认）：免征线是「季度不含税销售额 ≤ 30 万」，专票部分不免
        _thr = +_st0.vatFreeQuarterly;
        if (!isFinite(_thr) || _thr <= 0) _thr = 300000;
        _q = _smallQuarterSales(month);
        _exempt0 = _q.sales > 0 && _q.sales <= _thr;
      }
      /* v281：免征时只缴「本月」专票税额，不是整季的 —— 整季的会在季度内每个月重复计一遍 */
      _specialDue = r2(+(_s.specialTax || 0));
    }
    var pay;
    if (_mode0 === 'small') pay = _exempt0 ? r2(Math.max(0, _specialDue)) : r2(outTax);
    else pay = r2(outTax - inTax);
    // 已缴的增值税（税务模块里手工录的），用来算「还差多少要交」
    var paid = 0;
    monthly('tax', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (taxKind(String(r.taxType || r.dim || '')) !== 'vat') return;
      // v207：上缴单本身就是交出去的增值税，算已缴；它不是合规的计提数
      if (String(r.isRemit || '') === '上缴') {
        var payA = (r.taxAmt != null && r.taxAmt !== '') ? +r.taxAmt : +r.amount;
        if (isFinite(payA)) paid = r2(paid + Math.abs(payA));
        return;
      }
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
      if (String(r.isRemit || '') === '上缴') return;   // v207：上缴不算计提
      booked = r2(booked + (+r.amount || 0));
    });
    return {
      outTax: outTax, outBase: outBase, outCnt: outCnt, outRed: outRed,
      inTax: inTax, inBase: inBase, inCnt: inCnt, inRed: inRed, inPending: inPending,
      inTransferOut: inTransferOut,
      // v263：纳税身份（小规模/一般）与是否触达免征线，供发票页与报表一起显示
      taxpayer: _mode0, levy: _levy0, exempt: _exempt0,
      /* v281：小规模免征按季度判 —— 把季度口径一并带出去，界面/申报表才能说清「凭什么是这个数」 */
      quarterSales: _q ? _q.sales : 0, quarterSpecial: _q ? _q.special : 0,
      quarterSpecialTax: _q ? _q.specialTax : 0,
      quarterFrom: _q ? _q.from : '', quarterTo: _q ? _q.to : '',
      vatFreeQuarterly: (_mode0 === 'small' && _freq0 === 'quarterly' ? _thr : 0),
      vatFreeMonthly: (_mode0 === 'small' && _freq0 === 'monthly' ? _thr : 0),
      filingFreq: (_mode0 === 'small' ? _freq0 : 'monthly'),
      payable: pay, paid: r2(paid), unpaid: r2(Math.max(0, pay - paid)),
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

  /* v256：留抵税额滚存 —— vatSummary.payable 是「本月销项 − 进项」（负数＝本月形成留抵），
     并不体现以前月份没抵完的进项。vatCreditBefore(m) = m 月之前尚未抵完的进项；
     vatCarry(m) 给出逐月明细（期初留抵 / 销项 / 进项 / 抵扣后应交 / 期末留抵），供「留抵明细」用。 */
  function vatCreditBefore(month) {
    var m = String(month || '').slice(0, 7), credit = 0;
    if (!m) return 0;
    for (var i = 0; i < MONTHS.length; i++) {
      var mm = MONTHS[i];
      if (mm >= m) break;
      var v = vatSummary(mm);
      var net = r2(+v.payable || 0);
      credit = net >= 0 ? r2(Math.max(0, credit - net)) : r2(credit - net);
    }
    return credit;
  }
  function vatCarry(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var credit = 0, rows = [];
    MONTHS.forEach(function (mm) {
      if (mm > m) return;
      var v = vatSummary(mm);
      var net = r2(+v.payable || 0);
      var cin = credit;
      var pay = net >= 0 ? r2(Math.max(0, net - credit)) : 0;
      var cout = net >= 0 ? r2(Math.max(0, credit - net)) : r2(credit - net);
      rows.push({
        month: mm, outTax: v.outTax, inTax: v.inTax, inTransferOut: v.inTransferOut || 0,
        net: net, creditIn: cin, payable: pay, creditEnd: cout
      });
      credit = cout;
    });
    return { month: m, rows: rows, creditEnd: credit };
  }

  /* v264：增值税纳税申报表（申报级口径）。
     以前 vatSummary 只回答「这个月按票算应该交多少」，那是对内核数；对外要交的是申报表。
     申报表和「算出来的税」有四处不一样，单独写成一张表才对得上报税软件：
       1) 一般纳税人的「应纳税额」= 销项 − (进项 − 进项转出) − 上期留抵，不是简单的销项−进项；
       2) 销项要拆「应税/免税/零税率」三栏，免税和零税率不产生销项税额；
       3) 进项要拆「已认证可抵/待认证/已转出」，待认证的当期不能抵；
       4) 小规模是另一张表：按征收率直接算、季度销售额≤30 万免征（v281 由月改季）、且没有留抵。
     返回结构与真实申报表栏位对齐（一般纳税人 11/12/13/17/18/19/20/24/27/30 号栏），
     小规模另带 salesRate/levy/exempt 三栏。 */
  /* v280 性能：vatReturn 的 25 栏要累加以前各月的 27 栏，原实现对每个前驱月都递归重算整张表
     —— 复杂度是 O(2^N)：reconcile 逐月调一次，实测第 6 个月就要 37 秒，第 24 个月会算到天荒夜老。
     加一层按月缓存：同一账套内每个月的申报表只算一次；数据变了（save / 建账 / 导入 / 清空）
     就整体作废（_vatReturnInvalidate），不会读到旧数据。 */
  var _vatReturnCache = {};
  var _vatReturnCacheGen = 0;
  function _vatReturnInvalidate() { _vatReturnCacheGen++; _vatReturnCache = {}; }

  function vatReturn(month) {
    month = String(month || '').slice(0, 7);
    var _cached = _vatReturnCache[month];
    if (_cached && _cached[0] === _vatReturnCacheGen) return _cached[1];
    var v = vatSummary(month);
    var _st = db.settings || {};
    var taxpayer = _st.taxpayer === 'small' ? 'small' : 'general';
    var levy = isFinite(+_st.vatLevy) && +_st.vatLevy > 0 ? +_st.vatLevy : (taxpayer === 'small' ? 0.01 : 0.13);
    var creditBefore = vatCreditBefore(month);
    var result;
    if (taxpayer === 'small') {
      /* 小规模纳税人申报表：应税销售额（分征收率）/ 本期应纳税额 / 本期免税额 / 本期减征额 */
      var sales = v.outBase;
      var taxable = sales;   // 小规模没有免税/零税率拆分的申报意义，免税走下面的免税额
      var due = v.payable;   // v.payable 在 small 口径下已是「发票税额当应纳税额、扣掉季度免征」
      result = {
        kind: 'small', month: month, taxpayer: taxpayer, levy: levy,
        sales: r2(sales), taxableSales: r2(taxable),
        levySales: r2(taxable * levy),
        due: r2(due),
        exempt: v.exempt ? r2(sales) : 0,
        exemptAmount: v.exempt ? r2(due) : 0,
        paid: v.paid, unpaid: v.unpaid,
        outCnt: v.outCnt, inCnt: v.inCnt,
        quarterSales: r2(v.quarterSales || 0), quarterFrom: v.quarterFrom || '', quarterTo: v.quarterTo || '',
        note: '小规模：应税销售额 ' + num(sales) + ' × ' + pct(levy) + ' = ' + num(due) +
          (v.exempt ? ((v.filingFreq === 'monthly' ? '（月销售额≤' : '（季度销售额≤') +
            num((v.vatFreeMonthly || v.vatFreeQuarterly || 300000) / 10000) + '万，免征）') : '')
      };
      _vatReturnCache[month] = [_vatReturnCacheGen, result];
      return result;
    }
    /* 一般纳税人申报表主表 */
    var outTax = v.outTax;
    var inTax = v.inTax;
    var inTransferOut = v.inTransferOut || 0;
    var inPending = v.inPending || 0;
    // 12 进项税额：只含已认证可抵的；待认证的单列，当期不能抵
    /* v281 修复：vatSummary.inTax 里已经减过转出（inTax = 进项 − 转出），这里若直接拿来当 12 栏、
       再让 17 栏减一次 13 栏（转出），转出就被减了两遍 → 可抵额变小、应纳额变大（多交税）。
       12 栏是「进项税额」（未减转出的原额），13 栏是「进项税额转出」，17 栏才做 12−13。 */
    var line12 = r2(inTax + inTransferOut);
    // 13 进项税额转出
    var line13 = r2(inTransferOut);
    // 14 免抵退应退税额（本系统暂不做出口，恒 0）
    var line14 = 0;
    // 17 应抵扣税额合计 = 12 - 13 + 14 + 上期留抵（v280 修复：以前漏了上期留抵，
    //    creditBefore 算出来却没用到 —— 4 月留抵 11,700，5 月只有销项时申报表仍照算 13,000，
    //    留抵永远抵不掉，等于提醒了却不生效。上期留抵并入本期可抵扣池，再由 18 栏 min 出实际抵扣）
    var line17 = r2(line12 - line13 + line14 + creditBefore);
    // 18 实际抵扣税额 = min(11 销项, 17)，且不得为负（v281：line17 异常为负时以前会让 18 变负、
    //    19 反而 = 销项 + |17| 多算税，这里钳到 0）
    var line18 = r2(Math.max(0, Math.min(outTax, line17)));
    // 19 应纳税额 = 11 - 18
    var line19 = r2(outTax - line18);
    // 20 期末留抵 = 17 - 18（>0 时结转下期；v281 钳到 ≥0，负留抵无意义）
    var line20 = r2(Math.max(0, line17 - line18));
    // 21 免抵退应退税额（本系统暂不做出口，恒 0）
    var line21 = 0;
    // 24 应纳税额合计 = 19 + 21
    var line24 = r2(line19 + line21);
    // 25 期初未缴（= 上一个月申报表的 27 栏「期末应缴」，多缴为负）
    /* v281 修复：以前这里把「所有以前月份」的 line27 全累加进来，而 line27 本身又是
       含期初的累计数（27 = 24 + 25 − 26）—— 于是 1/2/3 月各应缴 1300、一分没缴时，
       算出 1 月 1300、2 月 2600、3 月 5200，越滚越大。期初未缴只该接上一个月，不是全历史。 */
    var line25 = 0;
    var _prevM = '';
    MONTHS.forEach(function (mm) { if (mm < month) _prevM = mm; });
    if (_prevM) {
      var prev = vatReturn(_prevM);
      if (prev && prev.kind === 'general') line25 = r2(+prev.line27 || 0);
    }
    // 26 实收（本期实际已缴入国库，来自税务模块上缴单）
    var line26 = v.paid;
    // 27 本期应缴 = 24 + 25 - 26
    var line27 = r2(line24 + line25 - line26);
    // 30 本期留抵（= 20，结转下期；小规模无留抵概念，此处仅一般纳税人有效）
    var line30 = line20;
    result = {
      kind: 'general', month: month, taxpayer: taxpayer, levy: levy,
      line1: r2(v.outBase),           // 按适用税率计税销售额
      line5: r2(v.exemptBase),        // 免税销售额
      line6: r2(v.zeroBase),          // 出口免抵退税销售额（本系统暂无）
      line11: r2(outTax),             // 销项税额
      line12: line12,                 // 进项税额（已认证）
      line13: line13,                 // 进项税额转出
      line14: line14,
      line17: line17,                 // 应抵扣税额合计
      line18: line18,                 // 实际抵扣税额
      line19: line19,                 // 应纳税额
      line20: line20,                 // 期末留抵
      line21: line21,
      line24: line24,                 // 应纳税额合计
      line25: line25,                 // 期初未缴
      line26: line26,                 // 实收
      line27: line27,                 // 本期应缴
      line30: line30,                 // 本期留抵
      inPending: r2(inPending),       // 待认证进项（当期不能抵，单列）
      paid: v.paid, unpaid: v.unpaid,
      outCnt: v.outCnt, inCnt: v.inCnt,
      note: '一般纳税人：销项 ' + num(outTax) + ' − 实抵 ' + num(line18) +
        ' = 应纳税 ' + num(line19) + '；留抵 ' + num(line20) + '；本期应缴 ' + num(line27)
    };
    _vatReturnCache[month] = [_vatReturnCacheGen, result];
    return result;
  }

  /* v280：申报期概念。vatReturn 回答「本期应缴多少」，但从没回答「什么时候缴」。
     申报期是真会漏的：一般纳税人按月申报、次月 15 日前；小规模按季申报、
     季度结束后次月 15 日前。漏报有滞纳金（每日万分之五），必须让系统提醒。
     不是勾稽项：它不校验「数对不对」，只提醒「什么时候该交」，所以不进 30 项清单，
     单独挂在 reconcile 结果里（reconcile.filing）。 */
  function vatFilingPeriod(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var st = db.settings || {};
    var taxpayer = st.taxpayer === 'small' ? 'small' : 'general';
    var y = +m.slice(0, 4), mo = +m.slice(5, 7);
    var dueMo, dueY, periodLabel;
    /* v281：小规模默认按季，但 settings.vatFilingFreq='monthly' 时按月申报 —— 与 vatSummary 免征线口径保持一致 */
    if (taxpayer === 'small' && _vatFreq(st) === 'quarterly') {
      /* 小规模按季：1–3 季 / 4–6 季 / 7–9 季 / 10–12 季，季度结束后次月 15 日前申报 */
      var qEnd = mo <= 3 ? 3 : mo <= 6 ? 6 : mo <= 9 ? 9 : 12;
      var qName = qEnd === 3 ? '一' : qEnd === 6 ? '二' : qEnd === 9 ? '三' : '四';
      periodLabel = y + '年第' + qName + '季度';
      dueMo = qEnd + 1; dueY = y;
    } else {
      /* 一般纳税人按月申报，次月 15 日前 */
      periodLabel = y + '年' + mo + '月';
      dueMo = mo + 1; dueY = y;
    }
    if (dueMo > 12) { dueMo = 1; dueY += 1; }
    var due = new Date(dueY, dueMo - 1, 15);
    var today = new Date(new Date().toDateString());   // 本地当日 00:00，只比日期不比时刻
    var daysLeft = Math.round((due - today) / 86400000);
    var dueText = dueY + '-' + String(dueMo).padStart(2, '0') + '-15';
    var r = vatReturn(m);
    var dueAmt = r && r.kind === 'general' ? r2(+r.line27 || 0) : (r ? r2(+r.due || 0) : 0);
    /* v281：应缴为负 = 上期多缴/留抵，不是「倒找钱」。这时不存在欠税，
       「已逾期」也不成立（没有应缴额就没有滞纳金），文案得说清，别把人吓一跳。 */
    var dueText2 = dueAmt > 0.005
      ? '本期应缴 ' + num(dueAmt) + (daysLeft < 0 ? '，已逾期 ' + Math.abs(daysLeft) + ' 天' :
        (daysLeft <= 3 ? '，距截止只剩 ' + daysLeft + ' 天，尽快' : '，距截止还有 ' + daysLeft + ' 天'))
      : (dueAmt < -0.005
        ? '本期无需缴纳（多缴/留抵 ' + num(-dueAmt) + '）' + (daysLeft < 0 ? '；申报期已过，但无应缴额，无滞纳金' : '')
        : '本期应缴 0' + (daysLeft < 0 ? '；申报期已过，但无应缴额，无滞纳金' : '，距截止还有 ' + daysLeft + ' 天'));
    return {
      kind: taxpayer, month: m, period: periodLabel,
      due: dueText, dueDateObj: dueText,
      daysLeft: daysLeft, overdue: daysLeft < 0,
      lateFeeRate: 0.0005,
      dueAmount: dueAmt,
      note: (taxpayer === 'small' ? (r && r.kind === 'small' ? '小规模' + (_vatFreq(st) === 'monthly' ? '按月申报' : '按季申报') : '小规模按季申报') : '一般纳税人按月申报') +
        '，申报截止 ' + dueText + '（当日 24:00 前，以电子税务局实际截止为准）；' + dueText2
    };
  }

  /* v71：把「已开票未入账」的增值税落成一张税单。
     以前全库只有附加税（openGenSurtax）和所得税（openGenCit）两个生成器，
     增值税算得出来却没有任何入口把它记进账 —— 口径条写「应交 ¥13,000」，
     资产负债表「应交税费」还是 0，用户只能手工去税务模块补一张。
     重复点不会重复生成：已经入账的部分（booked）会先扣掉。 */
  function genVatTax(month) {
    month = month || latestMonth();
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
  function certifyInvoice(id, on, month) {
    var arr = records('invoice'), r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r) return null;
    r.verified = on === false ? '待认证' : '已认证';
    /* v249：进项按认证月抵扣。界面是在「某个账期」里点的认证，认证日就落在这个月；
       没传月份时才用今天。 */
    if (on !== false) {
      var mm0 = String(month || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mm0)) r.certDate = mm0 + '-28';
      else if (!r.certDate) r.certDate = new Date().toISOString().slice(0, 10);
    }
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
    var m = month || latestMonth();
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
    var m = month || latestMonth();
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
      /* v211：生产设备的折旧归「制造费用」，要进营业成本 —— 以前没认这个词，落到 else 变成管理费用，
         毛利凭空变大、毛利率失真（手算标准账里一台机床一年就多出 1,000 管理费用）。 */
      if (b.indexOf('营业成本') >= 0 || b.indexOf('制造') >= 0) cost += amt;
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
    // v176：区间归一收口到 monthRange（传完整日期不再漏首月）
    var rb = monthRange(from, to), lo = rb.from, hi = rb.to;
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
    // v176：区间归一收口到 monthRange（传完整日期不再漏首月）
    var rb = monthRange(from, to), lo = rb.from, hi = rb.to;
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
    // v176：区间归一收口到 monthRange（传完整日期不再漏首月）
    var rb = monthRange(from, to), lo = rb.from, hi = rb.to;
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
      // v251：成本按「承担部门」归集：有 owner 用 owner，否则退回 party（与 11-部门下钻 ownerKeyOf 同口径）
      var name = String(x.rec.owner || x.rec.party || x.rec.dim || '未指定部门');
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
  // v214：C 阶段 —— 该月凭证能完全复现现行报表时（见 09f vlActive），单月损益改从凭证取数
  function monthFigures(month) {
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    if (typeof vlActive === 'function' && vlActive(month)) return vlMonthFigures(month);
    return monthFiguresLegacy(month);
  }
  /* v252：对账差额（应收/应付的 settledBy[].adj）进损益的月份口径 ——
     与凭证层 09f「adjdiff」凭证同一口径：应收调减 → 营业外支出，应付调减 → 营业外收入。
     不含 init 期初挂账单（期初余额已在建账日一次性入账，不走损益）。 */
  function adjSplit(month) {
    var ar = 0, ap = 0;
    /* v257：付款单自己的 settledBy[].adj 是「自动结平」的账面记号，不是对账差额。
       钱已经在资金流水里走了 2202，这里再记营业外收入就把利润多算了（批量导入「冲减往来」后
       单式利润表多 20,000 营业外收入，凭证核对报 5 项差异）。与凭证层 09f 的 payDocIds 口径一致。 */
    var payDocs257 = {};
    (db.records.payable || []).forEach(function (r) {
      if (!r) return;
      (r.settledBy || []).forEach(function (x) { if (x && x.pay) payDocs257[x.pay] = 1; });
      if ((r.src === 'flowBatch' || r.src === 'cashImport') && (+r.paid || 0) > 0.005 && (+r.openAmt || 0) <= 0.005) payDocs257[r.id] = 1;
      if (r.applied && r.applied.length) payDocs257[r.id] = 1;
    });
    ['receivable', 'payable'].forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (!r || r.init || !r.settledBy) return;
        if (k === 'payable' && payDocs257[r.id]) return;
        r.settledBy.forEach(function (x) {
          if (!x || !x.adj) return;
          if (month && String(x.at || r.date || '').slice(0, 7) !== month) return;
          var a = r2(+x.amt || 0);
          if (a < 0.005) return;
          if (k === 'receivable') ar += a; else ap += a;
        });
      });
    });
    return { ar: r2(ar), ap: r2(ap), loss: r2(ar), gain: r2(ap) };
  }

  function monthFiguresLegacy(month) {
    // v176：入参可能是完整日期 —— 先归到 YYYY-MM，否则 memo 键多一份、内部按月查表也漏月
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    // v77 P0-3：按 (month, dataRev, taxRate, modulesOff) memo。
    // 一次 monthFigures 连调 incomeSplit/total/depreciationBreak/taxSplit/expenseBreak/
    // disposalSplit/writeOffSplit 八个函数各扫一遍表；onePager 又调 3 次、区间利润表逐月累加。
    // dataRev 由 dropIndex() 递增；taxRate/app.js:7089 与 modulesOff 直接改设置不推进 dataRev，
    // 所以键里必须带上这两项（照 reconcileCached 的先例），否则改税率后利润表停在旧数。
    var _mfEnv = dataRev + '|' + ((db.reports && db.reports.taxRate) || 0.25) + '|' + ((db.settings && db.settings.modulesOff || []).length) + '|' + ((db.adjust || []).length);
    var _mfC = monthFiguresLegacy._cache || (monthFiguresLegacy._cache = { env: '', m: {} });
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
    var adjS = (typeof adjSplit === 'function') ? adjSplit(month) : { loss: 0, gain: 0 };
    var nonOpIn = r2(inc.nonOp + dsp.gain + wo.gain + df.income + adjS.gain);
    var nonOpOut = r2(eb.nonOpOut + dsp.loss + wo.loss + df.expense + adjS.loss);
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
    /* v218：手工调整凭证 → 单式口径利润表 */
    if (typeof vlApplyAdjustMf === 'function') vlApplyAdjustMf(_mfOut, month);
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
      { label: '一、营业收入', value: f.rev, level: 0, strong: true, drill: 'rev' }
    ];
    // v72：其他业务收入是营业收入的一部分，但用户常用来记卖废料、零星出租，
    // 不单列一行就看不出「这个月收入里有 30 万不是主营」。有数才显示，没数不占行。
    if ((+f.otherBiz || 0) > 0.005) {
      rows.push({ label: '其中：其他业务收入', value: f.otherBiz, level: 1, aux: true });
    }
    rows.push(
      { label: '减：营业成本', value: f.cost, level: 1, drill: 'cost' },
      { label: '营业毛利（辅助）', value: f.grossProfit, level: 0, aux: true },
      { label: '减：税金及附加', value: f.taxSurcharge, level: 1, drill: 'taxSurcharge' },
      { label: '减：销售费用', value: f.sell, level: 1, drill: 'sell' },
      { label: '减：管理费用', value: f.admin, level: 1, drill: 'admin' },
      { label: '减：研发费用', value: f.rd, level: 1, drill: 'rd' },
      { label: '减：财务费用', value: f.fin, level: 1, drill: 'fin' },
      { label: '加：投资收益', value: f.investIncome, level: 1 },
      { label: '职工薪酬（辅助，已含于成本费用）', value: f.payroll, level: 1, aux: true, drill: 'payroll' },
      { label: '二、营业利润', value: f.opProfit, level: 0, strong: true },
      { label: '加：营业外收入', value: f.nonOpIn, level: 1 },
      { label: '减：营业外支出', value: f.nonOpOut, level: 1 },
      { label: '三、利润总额', value: f.profitTotal, level: 0, strong: true },
      { label: '减：所得税费用', value: f.incomeTax, level: 1, drill: 'incomeTax' },
      { label: '四、净利润', value: f.netProfit, level: 0, strong: true, total: true }
    );
    return rows;
  }

  /* ===== v199：报表每一行是哪几笔（报表溯源） =====
     老板问「这个月 125 万收入是哪几笔」，以前只能自己去翻明细表凑。
     现在点报表任意一行，就把构成它的单据列出来，并当场把「列出来的合计」跟
     「报表上的数」比一次 —— 对不上就明说，不让它悄悄过去（这本身也是一道勾稽）。
     from/to 是期间（月 / 季 / 年累计）：利润表与现金流量表按区间累加，
     资产负债表类科目只认 to（时点数）。 */
  function reportDrill(from, to, key) {
    var m0 = monthKey(from), m1 = monthKey(to || from);
    if (m1 < m0) { var swp = m0; m0 = m1; m1 = swp; }
    var months = [];
    for (var i = monthAbs(m0); i <= monthAbs(m1); i++) months.push(monthStr(i));
    var rows = [], label = '', value = 0, note = '';

    function push(mod, r, amt, why) {
      rows.push({
        mod: mod, id: (r && r.id) || '', date: (r && r.date) || '',
        title: (r && r.title) || '', party: (r && r.party) || '',
        amount: r2(amt), note: why || ''
      });
    }
    function synth(mod, title, amt, why) {
      rows.push({ mod: mod, id: '', date: m1, title: title, party: '', amount: r2(amt), note: why || '' });
    }
    function eachMonth(fn) { months.forEach(fn); }
    var rng = incomeStatementRange(m0, m1);

    if (key === 'rev') {
      label = '一、营业收入';
      value = r2(rng.rev);
      note = '营业收入 = 收入单据合计 − 投资收益 − 营业外收入；标了这两类的单独成行，不进营业收入。';
      eachMonth(function (m) {
        liveRows('income', m).forEach(function (r) {
          var d = String(r.dim || '');
          if (d === '投资收益' || d === '营业外收入') return;
          /* v250：收入单的 amount 本身是净额（含税时 grossAmount = amount + taxAmt），
             凭证按 amount 进 6001/6051，这里照抄即可。 */
          push('income', r, +r.amount || 0, d === '其他业务' ? '其他业务收入' : '');
        });
        /* v250：没有对应收入单的应收单，凭证会直接挂收入（借应收 / 贷营业收入），溯源也要列出来，
           否则「报表数 65000 · 列出来的合计 0」永远对不上。 */
        var incAll = records('income');
        var byVoucher = typeof vlActive === 'function' ? vlActive(m) : false;
        if (byVoucher) liveRows('receivable', m).forEach(function (r) {
          if (r.init || r.src === 'stmtOpen' || r.source === 'pnlLink') return;
          if (incAll.some(function (x) { return x.linkedDoc === r.id; })) return;
          var amt = +r.amount || 0;
          if (Math.abs(amt) < 0.005) return;
          var tax = +r.taxAmt || 0;
          var net = r.netAmount != null ? +r.netAmount : amt - tax;
          push('receivable', r, net, '应收单直接挂收入' + (tax ? '（不含增值税）' : ''));
        });
      });
    } else if (key === 'cost') {
      label = '减：营业成本';
      value = r2(rng.cost);
      note = '营业成本 = 成本核算单据 + 按功能计入成本的折旧 + 费用单里标了「营业成本 / 其他业务支出」的。';
      eachMonth(function (m) {
        liveRows('cost', m).forEach(function (r) { push('cost', r, +r.amount || 0, ''); });
        var dbk = depreciationBreak(m);
        if (Math.abs(dbk.cost) > 0.005) synth('asset', '折旧（计入营业成本）', dbk.cost, '固定资产按月计提');
        records('expense').forEach(function (r) {
          if (r.status === '已作废') return;
          var b = String(r.budgetItem || '');
          if (b.indexOf('营业成本') < 0 && b.indexOf('其他业务支出') < 0) return;
          var a = amortShareOf(r, m);
          if (a > 0.005) push('expense', r, a, '费用归属 = ' + b);
        });
      });
    } else if (key === 'sell' || key === 'admin' || key === 'rd' || key === 'fin') {
      var names = { sell: '减：销售费用', admin: '减：管理费用', rd: '减：研发费用', fin: '减：财务费用' };
      label = names[key];
      value = r2(rng[key]);
      note = '费用按「预算科目」归到销售 / 管理 / 研发 / 财务；房租保险这类按本月应摊金额计，折旧按功能并入。';
      eachMonth(function (m) {
        records('expense').forEach(function (r) {
          if (r.status === '已作废') return;
          var a = amortShareOf(r, m);
          if (a <= 0.005) return;
          var b = String(r.budgetItem || '');
          var k2;
          if (b.indexOf('财务') >= 0) k2 = 'fin';
          else if (b.indexOf('营业外') >= 0) k2 = '';
          else if (b.indexOf('营业成本') >= 0 || b.indexOf('其他业务支出') >= 0) k2 = '';
          else if (b.indexOf('销售') >= 0) k2 = 'sell';
          else if (b.indexOf('研发') >= 0) k2 = 'rd';
          else k2 = 'admin';
          if (k2 !== key) return;
          push('expense', r, a, b ? (b + ' → ' + names[key].replace('减：', '')) : '未填预算科目 → 管理费用');
        });
        var dbk2 = depreciationBreak(m);
        if (Math.abs(dbk2[key]) > 0.005) {
          synth('asset', '折旧（计入' + names[key].replace('减：', '') + '）', dbk2[key], '固定资产按月计提');
        }
      });
    } else if (key === 'period') {
      /* v200：股东版一页纸上写的是「期间费用」一个数，点开要看得出它由四类费用组成 */
      label = '减：期间费用';
      value = r2(rng.expense);
      note = '期间费用 = 销售 + 管理 + 研发 + 财务费用。每笔费用按「预算科目」归到其中一项，折旧按功能并入。';
      eachMonth(function (m) {
        records('expense').forEach(function (r) {
          if (r.status === '已作废') return;
          var a = amortShareOf(r, m);
          if (a <= 0.005) return;
          var b = String(r.budgetItem || '');
          if (b.indexOf('营业外') >= 0) return;
          if (b.indexOf('营业成本') >= 0 || b.indexOf('其他业务支出') >= 0) return;
          var k3 = b.indexOf('财务') >= 0 ? '财务费用'
            : (b.indexOf('销售') >= 0 ? '销售费用'
              : (b.indexOf('研发') >= 0 ? '研发费用' : '管理费用'));
          push('expense', r, a, k3 + (b ? '（' + b + '）' : '（未填预算科目 → 管理费用）'));
        });
        var dbk3 = depreciationBreak(m);
        /* v251：depreciationBreak 只返 sell/admin/rd/cost，没有 fin —— 以前写 +dbk3.fin 得 NaN，
           Math.abs(NaN) > 0.005 是 false，折旧行永远不出现（演示账套老数据没有折旧单，没人发现）。
           演示账套按月计提折旧后，这里必须补上，否则「报表 79,775 / 明细 76,900」对不上。 */
        var dp = r2(dbk3.sell + dbk3.admin + dbk3.rd);
        if (Math.abs(dp) > 0.005) synth('asset', '折旧（计入期间费用）', dp, '固定资产按月计提');
      });
    } else if (key === 'payroll') {
      label = '职工薪酬（辅助）';
      value = r2(rng.payroll);
      note = '取「工资管理」本月单据。它在利润表上是辅助行 —— 严格准则下已含在成本与费用里，单列是为了不让人误以为重复计算。';
      eachMonth(function (m) { liveRows('payroll', m).forEach(function (r) { push('payroll', r, +r.amount || 0, ''); }); });
    } else if (key === 'taxSurcharge') {
      label = '减：税金及附加';
      value = r2(rng.taxSurcharge);
      note = '只含附加税费 / 印花税等；增值税、企业所得税、个人所得税不进这一行。';
      eachMonth(function (m) {
        liveRows('tax', m).forEach(function (r) {
          if (String(r.isRemit || '') === '上缴') return;   // v207：上缴单不是当月计提
          var t = String(r.taxType || r.dim || '');
          if (taxKind(t) !== 'sur') return;
          push('tax', r, Math.abs(+r.amount || 0), t);
        });
      });
    } else if (key === 'incomeTax') {
      label = '减：所得税费用';
      value = r2(rng.incomeTax);
      note = '取税务模块「企业所得税」的计提数，不按税率估算。';
      eachMonth(function (m) {
        liveRows('tax', m).forEach(function (r) {
          if (String(r.isRemit || '') === '上缴') return;   // v207：上缴单不是当月计提
          var t = String(r.taxType || r.dim || '');
          if (taxKind(t) !== 'cit') return;
          push('tax', r, Math.abs(+r.amount || 0), t);
        });
      });
    } else if (key === 'cash') {
      label = '货币资金';
      value = r2(balanceOf('fund', m1));
      note = '货币资金 = 上月结转 + 本月每一笔资金流水。这里把期初和本月流水都列出来，合计应等于报表数。';
      var ci = mIdx(m1) - 1;
      var begin = r2(ci >= 0 ? balanceOf('fund', MONTHS[ci]) : ((db.opening || {}).cash || 0));
      synth('', '期初余额（上月结转）', begin, '');
      liveRows('fund', m1).forEach(function (r) {
        var a = Math.abs(+r.amount || 0);
        var out = flowDirOf(r) === 'out';
        push('fund', r, out ? -a : a, out ? '流出' : '流入');
      });
    } else if (key === 'ar' || key === 'ap') {
      var kind = key === 'ar' ? 'receivable' : 'payable';
      label = key === 'ar' ? '应收账款' : '应付账款';
      value = r2(balanceOf(kind, m1));
      note = '截至本月的未结清余额，逐张单列出「此刻还挂着多少」；已收（付）的部分不再列出。';
      var cidx = {};
      records('collect').forEach(function (c) { cidx[c.id] = String(c.date || '').slice(0, 7); });
      var skipMemo = cashBasisOf(db);
      records(kind).forEach(function (r) {
        if (r.status === '已作废') return;
        if (skipMemo && r.memo) return;
        if (String(r.date || '').slice(0, 7) > m1) return;
        var open = openAtMonth(r, m1, cidx);
        if (open <= 0.005) return;
        push(kind, r, open, '未' + (key === 'ar' ? '收' : '付') + '余额');
      });
    } else if (key === 'opNet' || key === 'net') {
      label = key === 'opNet' ? '经营活动产生的现金流量净额' : '四、现金及现金等价物净增加额';
      value = r2(months.reduce(function (a, m) { return a + cashFlow(m)[key]; }, 0));
      note = key === 'opNet'
        ? '经营活动 = 台账里不属于投资 / 筹资的流水（先看「现金流项目」，没填才按摘要归类）。'
        : '净增加额 = 本月全部资金流水之和（流入为正、流出为负）。';
      eachMonth(function (m) {
        liveRows('fund', m).forEach(function (r) {
          if (key === 'opNet' && cashSection(r) !== 'op') return;
          var a = Math.abs(+r.amount || 0);
          var out = flowDirOf(r) === 'out';
          push('fund', r, out ? -a : a, out ? '流出' : '流入');
        });
      });
    } else {
      return null;
    }

    /* 账期外的月份：报表按 balanceOf 的「账期外 = 0」显示，明细也就没什么可列 ——
       与其列出期初余额让两边对不上，不如照实说「这个月还没建账」。 */
    if ((key === 'cash' || key === 'ar' || key === 'ap') && mIdx(m1) < 0) {
      rows = [];
      value = 0;
      note = '本月不在账套账期内（' + m1 + '），报表这一行按 0 显示，所以没有可列的明细。';
    }

    var sum = 0;
    rows.forEach(function (x) { sum += x.amount; });
    sum = r2(sum);
    var ok = Math.abs(r2(sum - value)) <= 0.01;
    return {
      key: key, label: label, from: m0, to: m1,
      value: r2(value), rows: rows, sum: sum, ok: ok, note: note, count: rows.length
    };
  }
