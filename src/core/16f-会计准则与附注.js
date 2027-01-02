  /* ============================================================
   * v291 · 会计严谨性
   *   ① 准则适用性判定（《小企业会计准则》第二条 + 工信部联企业〔2011〕300号）
   *   ② 企业所得税纳税调整（业务招待费 60%/5‰、广宣费 15%、公益性捐赠 12%、
   *      罚款滞纳金不得扣除、研发费用 100% 加计、弥补以前年度亏损）
   *   ③ 财务报表附注（《小企业会计准则》第七十九条、第八十六条）
   *   ④ 会计政策变更 / 会计估计变更 / 前期差错更正台账（第八十八条，未来适用法）
   *   ⑤ 附加税费明细（城建税 7/5/1% + 教育费附加 3% + 地方教育附加 2%，六税两费减半）
   * 所有新增项默认值都保持原行为：残值率 0、六税两费减半默认关、附加税率仍 12%。
   * ============================================================ */

  /* ---------- ① 准则适用性 ---------- */
  var STD_INFO = {
    ASSE: {
      key: 'ASSE', name: '小企业会计准则', code: '财会〔2011〕17号',
      note: '不计提资产减值、不计提坏账准备、不确认递延所得税；会计政策变更、会计估计变更和会计差错更正一律采用未来适用法。'
    },
    CAS: {
      key: 'CAS', name: '企业会计准则', code: '财政部令第33号等',
      note: '要求计提资产减值、确认递延所得税；会计政策变更原则上追溯调整。'
    }
  };
  function standardKey() {
    var s = db.settings && db.settings.standard;
    return s === 'CAS' ? 'CAS' : 'ASSE';
  }
  function standardInfo() {
    var k = standardKey();
    return {
      key: k, name: STD_INFO[k].name, code: STD_INFO[k].code, note: STD_INFO[k].note,
      isASSE: k === 'ASSE'
    };
  }
  function setStandard(k) {
    if (k !== 'ASSE' && k !== 'CAS') return standardInfo();
    db.settings = db.settings || {};
    db.settings.standard = k;
    logAudit('standard', '会计准则', '设置', STD_INFO[k].name);
    save(true);
    return standardInfo();
  }

  /* 划型阈值（工信部联企业〔2011〕300号）：
     emp / rev / asset 是「中小微」的上限，超过全部上限才算大型；
     mid / small 是中型、小型的下限（都是「且」）。金额单位：万元。 */
  var STD_INDUSTRIES = [
    { name: '农、林、牧、渔业', rev: 20000, mid: { rev: 500 }, small: { rev: 50 } },
    { name: '工业', emp: 1000, rev: 40000, mid: { emp: 300, rev: 2000 }, small: { emp: 20, rev: 300 } },
    { name: '建筑业', rev: 80000, asset: 80000, mid: { rev: 6000, asset: 5000 }, small: { rev: 300, asset: 300 } },
    { name: '批发业', emp: 200, rev: 40000, mid: { emp: 20, rev: 5000 }, small: { emp: 5, rev: 1000 } },
    { name: '零售业', emp: 300, rev: 20000, mid: { emp: 50, rev: 500 }, small: { emp: 10, rev: 100 } },
    { name: '交通运输业', emp: 1000, rev: 30000, mid: { emp: 300, rev: 3000 }, small: { emp: 20, rev: 200 } },
    { name: '仓储业', emp: 200, rev: 30000, mid: { emp: 100, rev: 1000 }, small: { emp: 20, rev: 100 } },
    { name: '邮政业', emp: 1000, rev: 30000, mid: { emp: 300, rev: 2000 }, small: { emp: 20, rev: 100 } },
    { name: '住宿业', emp: 300, rev: 10000, mid: { emp: 100, rev: 2000 }, small: { emp: 10, rev: 100 } },
    { name: '餐饮业', emp: 300, rev: 10000, mid: { emp: 100, rev: 2000 }, small: { emp: 10, rev: 100 } },
    { name: '信息传输业', emp: 2000, rev: 100000, mid: { emp: 100, rev: 1000 }, small: { emp: 10, rev: 100 } },
    { name: '软件和信息技术服务业', emp: 300, rev: 10000, mid: { emp: 100, rev: 1000 }, small: { emp: 10, rev: 50 } },
    { name: '房地产开发经营', rev: 200000, asset: 10000, mid: { rev: 1000, asset: 5000 }, small: { rev: 100, asset: 2000 } },
    { name: '物业管理', emp: 1000, rev: 5000, mid: { emp: 300, rev: 1000 }, small: { emp: 100, rev: 500 } },
    { name: '租赁和商务服务业', emp: 300, asset: 120000, mid: { emp: 100, asset: 8000 }, small: { emp: 10, asset: 100 } },
    { name: '其他未列明行业', emp: 300, mid: { emp: 100 }, small: { emp: 10 } }
  ];
  function standardIndustries() {
    return STD_INDUSTRIES.map(function (x) { return x.name; });
  }
  function _stdVal(k, emp, rev, asset) {
    return k === 'emp' ? emp : (k === 'rev' ? rev : asset);
  }
  /* 是否达到某组下限（组内所有维度都「且」满足） */
  function _stdMeet(t, emp, rev, asset) {
    var ks = ['emp', 'rev', 'asset'].filter(function (k) { return t[k] != null; });
    if (!ks.length) return false;
    return ks.every(function (k) { return _stdVal(k, emp, rev, asset) >= t[k]; });
  }
  function stdClassify(ind, input) {
    var emp = +input.employees || 0;
    var rev = +input.revenueWan || 0;
    var asset = +input.assetsWan || 0;
    var dims = ['emp', 'rev', 'asset'].filter(function (k) { return ind[k] != null; });
    // 大型：同时超过「中小微」全部上限（上限之间是「或」关系，所以只有全部超过才算大型）
    var large = dims.length > 0 && dims.every(function (k) { return _stdVal(k, emp, rev, asset) >= ind[k]; });
    if (large) return '大型';
    if (_stdMeet(ind.mid || {}, emp, rev, asset)) return '中型';
    if (_stdMeet(ind.small || {}, emp, rev, asset)) return '小型';
    return '微型';
  }
  /* 适用性判定：《小企业会计准则》第二条 —— 三种情形不适用小企业会计准则 */
  function standardCheck(input) {
    input = input || {};
    var indName = input.industry || '其他未列明行业';
    var ind = STD_INDUSTRIES.filter(function (x) { return x.name === indName; })[0] ||
      STD_INDUSTRIES[STD_INDUSTRIES.length - 1];
    var size = stdClassify(ind, input);
    var excl = [];
    if (input.listed) excl.push('股票或债券在市场上公开交易');
    if (input.financial) excl.push('金融机构或其他具有金融性质');
    if (input.group) excl.push('企业集团内的母公司或子公司');
    var isSmall = (size === '小型' || size === '微型');
    var canASSE = isSmall && !excl.length;
    var reasons = [];
    reasons.push('按《中小企业划型标准规定》（工信部联企业〔2011〕300号）划为' + size + '企业');
    if (excl.length) reasons.push('存在排除情形：' + excl.join('、'));
    if (canASSE) reasons.push('符合《小企业会计准则》第二条，可以执行《小企业会计准则》');
    else if (isSmall) reasons.push('虽属小型/微型企业，但有排除情形，应执行《企业会计准则》');
    else reasons.push('不属于小企业，应执行《企业会计准则》');
    return {
      industry: ind.name, size: size, exclusions: excl,
      isSmall: isSmall, canASSE: canASSE, advise: canASSE ? 'ASSE' : 'CAS',
      adviseName: STD_INFO[canASSE ? 'ASSE' : 'CAS'].name, reasons: reasons
    };
  }

  /* ---------- ⑤ 附加税费明细 ---------- */
  function _surtaxRateBase() {
    var r = db.settings && +db.settings.surtaxRate;
    return (isFinite(r) && r > 0) ? r : 0.12;
  }
  /* 六税两费减半：城建税、教育费附加、地方教育附加减半征收（财政部 税务总局公告 2023 年第 12 号，
     执行至 2027-12-31）。默认关 —— 打开后才影响税金及附加，不开与历史口径一致。 */
  function surtaxHalfOn() { return !!(db.settings && db.settings.sixTaxHalf === true); }
  function effectiveSurtaxRate() {
    var r = _surtaxRateBase();
    return surtaxHalfOn() ? r / 2 : r;
  }
  function cityTaxRate() {
    var r = db.settings && +db.settings.cityTaxRate;
    return (isFinite(r) && r >= 0 && r <= 0.15) ? r : 0.07;
  }
  function surtaxDetail(vat) {
    var v = Math.max(0, +vat || 0);
    var half = surtaxHalfOn() ? 0.5 : 1;
    var city = round2(v * cityTaxRate() * half);
    var edu = round2(v * 0.03 * half);
    var ledu = round2(v * 0.02 * half);
    return {
      vat: round2(v), half: surtaxHalfOn(),
      cityRate: cityTaxRate(), city: city, edu: edu, ledu: ledu,
      total: round2(city + edu + ledu)
    };
  }

  /* ---------- ④ 会计政策变更 / 估计变更 / 前期差错 ---------- */
  function priorChanges() {
    if (!Array.isArray(db.priorChanges)) db.priorChanges = [];
    return db.priorChanges;
  }
  function addPriorChange(x) {
    x = x || {};
    var kind = x.kind === 'policy' ? 'policy' : (x.kind === 'estimate' ? 'estimate' : 'error');
    var desc = String(x.desc || '').trim();
    if (!desc) return { ok: false, msg: '要写清楚是哪个变更/差错' };
    var rec = {
      id: 'pc-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      year: String(x.year || '').slice(0, 4) || (MONTHS[MONTHS.length - 1] || '').slice(0, 4),
      kind: kind, desc: desc, amount: round2(+x.amount || 0),
      method: '未来适用法', at: new Date().toISOString()
    };
    priorChanges().push(rec);
    logAudit('prior', '会计政策变更与前期差错', '新增', desc);
    save(true);
    return { ok: true, rec: rec };
  }
  function delPriorChange(id) {
    var a = priorChanges();
    var i = -1;
    a.forEach(function (x, j) { if (x && x.id === id) i = j; });
    if (i < 0) return false;
    a.splice(i, 1);
    save(true);
    return true;
  }

  /* ---------- ② 企业所得税纳税调整 ---------- */
  var TAX_ADJ_KIND = { add: '调增', sub: '调减' };
  function taxManualList(year) {
    var y = String(year || '').slice(0, 4);
    if (!Array.isArray(db.taxManual)) db.taxManual = [];
    return db.taxManual.filter(function (x) { return x && String(x.year).slice(0, 4) === y; });
  }
  function addTaxManual(x) {
    x = x || {};
    var name = String(x.name || '').trim();
    if (!name) return { ok: false, msg: '要写清楚调整项目名称' };
    var rec = {
      id: 'tm-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      year: String(x.year || '').slice(0, 4) || (MONTHS[MONTHS.length - 1] || '').slice(0, 4),
      name: name, kind: x.kind === 'sub' ? 'sub' : 'add',
      amount: round2(Math.abs(+x.amount || 0)),
      note: String(x.note || '').trim(),
      at: new Date().toISOString()
    };
    if (!(rec.amount > 0)) return { ok: false, msg: '金额要大于 0' };
    if (!Array.isArray(db.taxManual)) db.taxManual = [];
    db.taxManual.push(rec);
    logAudit('taxManual', '纳税调整', '新增', name);
    save(true);
    return { ok: true, rec: rec };
  }
  function delTaxManual(id) {
    if (!Array.isArray(db.taxManual)) return false;
    var i = -1;
    db.taxManual.forEach(function (x, j) { if (x && x.id === id) i = j; });
    if (i < 0) return false;
    db.taxManual.splice(i, 1);
    save(true);
    return true;
  }

  function taxAdjust(year) {
    var y = String(year || '').slice(0, 4) || (MONTHS[MONTHS.length - 1] || '').slice(0, 4);
    var rev = 0, profitTotal = 0, payroll = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) !== y) return;
      var f = monthFigures(m);
      rev += +f.rev || 0;
      profitTotal += +f.profitTotal || 0;
      payroll += +f.payroll || 0;
    });
    rev = round2(rev); profitTotal = round2(profitTotal); payroll = round2(payroll);

    var ent = 0, adv = 0, fine = 0, donate = 0, rd = 0;
    records('expense').forEach(function (r) {
      if (!r || !live(r)) return;
      if (String(r.date || '').slice(0, 4) !== y) return;
      var amt = +r.amount || 0;
      if (amt <= 0) return;
      var d = String(r.dim || '');
      if (d.indexOf('招待') >= 0) ent += amt;
      else if (d.indexOf('广告') >= 0 || d.indexOf('宣传') >= 0) adv += amt;
      else if (d.indexOf('捐赠') >= 0) donate += amt;
      else if (d.indexOf('罚款') >= 0 || d.indexOf('滞纳') >= 0) fine += amt;
      if (String(r.budgetItem || '').indexOf('研发') >= 0) rd += amt;
    });

    var items = [];
    /* 业务招待费：按发生额 60% 扣除，且不超过当年营业收入的 5‰（实施条例第四十三条） */
    var entLimit = round2(Math.min(ent * 0.6, rev * 0.005));
    items.push({
      key: 'entertain', name: '业务招待费', actual: round2(ent), limit: entLimit,
      add: round2(Math.max(0, ent - entLimit)), sub: 0,
      note: '发生额 60% 与营业收入 5‰ 孰低扣除（《企业所得税法实施条例》第四十三条）'
    });
    /* 广告费和业务宣传费：不超过营业收入 15%（第四十四条），超过部分结转以后年度 */
    var advLimit = round2(rev * 0.15);
    items.push({
      key: 'advertise', name: '广告费和业务宣传费', actual: round2(adv), limit: advLimit,
      add: round2(Math.max(0, adv - advLimit)), sub: 0,
      note: '不超过营业收入 15%（《企业所得税法实施条例》第四十四条），超过部分准予结转以后年度扣除'
    });
    /* 公益性捐赠：不超过年度利润总额 12%（第五十三条），超过部分三年内结转 */
    var donLimit = round2(Math.max(0, profitTotal) * 0.12);
    items.push({
      key: 'donation', name: '公益性捐赠支出', actual: round2(donate), limit: donLimit,
      add: round2(Math.max(0, donate - donLimit)), sub: 0,
      note: '不超过年度利润总额 12%（《企业所得税法实施条例》第五十三条），超过部分准予三年内结转扣除'
    });
    /* 税收滞纳金、罚款：不得扣除（第十条） */
    items.push({
      key: 'fine', name: '税收滞纳金、罚款', actual: round2(fine), limit: 0,
      add: round2(fine), sub: 0,
      note: '税收滞纳金、行政罚款不得在税前扣除（《企业所得税法》第十条）'
    });
    /* 研发费用加计扣除：未形成无形资产的，按实际发生额 100% 加计扣除
       （财政部 税务总局公告 2023 年第 7 号，自 2023-01-01 起） */
    items.push({
      key: 'rd', name: '研发费用加计扣除', actual: round2(rd), limit: round2(rd),
      add: 0, sub: round2(rd),
      note: '未形成无形资产的研发费用按实际发生额 100% 加计扣除（财政部 税务总局公告 2023 年第 7 号）'
    });

    var manual = taxManualList(y);
    var addTotal = 0, subTotal = 0;
    items.forEach(function (it) { addTotal += it.add; subTotal += it.sub; });
    manual.forEach(function (x) {
      if (x.kind === 'sub') subTotal += +x.amount || 0; else addTotal += +x.amount || 0;
    });
    addTotal = round2(addTotal); subTotal = round2(subTotal);

    var taxable = round2(profitTotal + addTotal - subTotal);
    if (taxable < 0) taxable = 0;

    /* 小型微利企业：年应纳税所得额不超过 300 万元，减按 25% 计入应纳税所得额、
       按 20% 税率缴纳（实际税负 5%）—— 财政部 税务总局公告 2023 年第 12 号，执行至 2027-12-31。
       从业人数 ≤300 人、资产总额 ≤5000 万元也是条件，这里按设置里的 citRate 兜底。 */
    var smallRate = (db.settings && +db.settings.citRate) || 0.05;
    var isSmallProfit = taxable > 0 && taxable <= 3000000;
    var rate = isSmallProfit ? smallRate : 0.25;
    var tax = round2(taxable * rate);

    return {
      year: y, rev: rev, profitTotal: profitTotal, payroll: payroll,
      items: items, manual: manual,
      addTotal: addTotal, subTotal: subTotal, taxable: taxable,
      rate: rate, smallProfit: isSmallProfit, tax: tax
    };
  }

  /* ---------- ③ 财务报表附注 ---------- */
  function invMethodName() {
    var m = db.settings && db.settings.invMethod;
    if (m === 'fifo') return '先进先出法';
    if (m === 'specific') return '个别计价法';
    return '加权平均法';
  }
  function residualRate() {
    var r = db.settings && +db.settings.residualRate;
    return (isFinite(r) && r > 0 && r < 1) ? r : 0;
  }

  function reportNotes(month) {
    month = monthKey(month) || (MONTHS[MONTHS.length - 1] || '');
    var y = String(month).slice(0, 4);
    var st = standardInfo();
    var s = db.settings || {};
    var bs = balanceSheet(month);
    var f = monthFigures(month);
    var secs = [];

    secs.push({
      title: '一、编制基础',
      paras: [
        '本财务报表按照《' + st.name + '》（' + st.code + '）编制。',
        '会计期间为 ' + y + ' 年 1 月 1 日至 ' + y + ' 年 12 月 31 日；本次列报至 ' + month + '。',
        '记账本位币为人民币，金额单位为元。'
      ]
    });

    secs.push({
      title: '二、主要会计政策和会计估计',
      rows: [
        { label: '存货计价方法', text: invMethodName() },
        {
          label: '固定资产折旧',
          text: '年限平均法，预计净残值率 ' + (Math.round(residualRate() * 10000) / 100) +
            '%；当月增加的固定资产当月不计提折旧，从下月起计提（第三十一条）'
        },
        { label: '应收款项', text: '不计提坏账准备；实际发生坏账损失时计入营业外支出（第十条）' },
        { label: '长期待摊费用', text: '在受益期限内按月平均摊销' },
        { label: '所得税', text: '采用应付税款法核算，不确认递延所得税（第七十一条）' }
      ]
    });

    /* 税项：按当年实际开票税率列出，不猜纳税人身份 */
    var rates = {};
    records('income').forEach(function (r) {
      if (!r || !live(r)) return;
      if (String(r.date || '').slice(0, 4) !== y) return;
      var t = String(r.taxRate == null ? '' : r.taxRate).trim();
      if (t) rates[t] = (rates[t] || 0) + 1;
    });
    var rateList = Object.keys(rates).sort();
    secs.push({
      title: '三、主要税项',
      rows: [
        {
          label: '增值税',
          text: rateList.length
            ? '本年开票涉及税率：' + rateList.join('、')
            : '本年无开票记录，税率按实际申报口径'
        },
        {
          label: '附加税费',
          text: '城建税 ' + (Math.round(cityTaxRate() * 1000) / 10) + '%、教育费附加 3%、地方教育附加 2%' +
            (surtaxHalfOn() ? '，已按「六税两费」减半征收' : '') + '，以应交增值税为计税依据'
        },
        {
          label: '企业所得税',
          text: '应纳税所得额 ' + money(taxAdjust(y).taxable) + '，适用税率 ' +
            (Math.round(taxAdjust(y).rate * 10000) / 100) + '%（详见纳税调整表）'
        }
      ]
    });

    /* 报表项目注释：直接取资产负债表各行 + 利润表关键行 */
    var bsRows = [];
    ['assets', 'liabs', 'equity'].forEach(function (g) {
      (bs[g] || []).forEach(function (r) {
        if (r.aux || r.total) return;
        if (!(+r.value)) return;
        bsRows.push({ label: r.label, value: round2(+r.value) });
      });
    });
    secs.push({ title: '四、资产负债表项目注释', rows: bsRows });

    secs.push({
      title: '五、利润表项目注释',
      rows: [
        { label: '营业收入', value: round2(+f.rev || 0) },
        { label: '营业成本', value: round2(+f.cost || 0) },
        { label: '税金及附加', value: round2(+f.taxSurcharge || 0) },
        { label: '销售费用', value: round2(+f.sell || 0) },
        { label: '管理费用', value: round2(+f.admin || 0) },
        { label: '研发费用', value: round2(+f.rd || 0) },
        { label: '财务费用', value: round2(+f.fin || 0) },
        { label: '营业利润', value: round2(+f.opProfit || 0) },
        { label: '利润总额', value: round2(+f.profitTotal || 0) },
        { label: '所得税费用', value: round2(+f.incomeTax || 0) },
        { label: '净利润', value: round2(+f.netProfit || 0) }
      ]
    });

    var other = String((db.reports && db.reports.notesOther) || '').trim();
    secs.push({
      title: '六、其他需要说明的事项',
      paras: other ? [other] : ['本报告期内无需要披露的重大关联方交易、或有事项及资产负债表日后事项。']
    });

    return {
      month: month, year: y, standard: st,
      title: (s.title || '本企业') + ' ' + y + ' 年度财务报表附注（列报至 ' + month + '）',
      sections: secs
    };
  }
  /* 附注纯文本（给复制 / 导出用） */
  function reportNotesText(month) {
    var n = reportNotes(month);
    var out = [n.title, ''];
    n.sections.forEach(function (sec) {
      out.push(sec.title);
      (sec.paras || []).forEach(function (p) { out.push('  ' + p); });
      (sec.rows || []).forEach(function (r) {
        out.push('  ' + r.label + (r.value != null ? '：' + money(r.value) : '：' + r.text));
      });
      out.push('');
    });
    return out.join('\n');
  }
