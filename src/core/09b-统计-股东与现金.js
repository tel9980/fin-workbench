  /* ---------------- v64：股东版月报一页纸 ----------------
     股东只问三件事：赚了多少、账上还有多少钱、外面还欠我多少（以及欠多久）。
     一页纸就放这四个数 + 利润表摘要 + 账龄 + 欠款前五 + 一句话结论，别的都不放。
     口径固定权责发生制：收入按对账单确认（开不开票都算），不看钱收没收到。 */
  /* v204：只认「真营业收入」。投资收益 / 营业外收入不是客户收入 ——
     原来用 r.invest / r.nonOp 两个标志过滤，但这两个字段全库没人写，
     结果政府补助、出售设备款会被算进「客户前五 / 前三大客户占比」。 */
  function isOperIncome(r) {
    var d = String((r && r.dim) || '');
    return d !== '投资收益' && d !== '营业外收入';
  }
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
      if (!isOperIncome(r)) return;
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
    var outSum = 0, outMonths = 0, nMonths = 0;
    for (var i = 0; i < 3; i++) {
      var mm = mShift(month, -i);
      if (!mm) continue;
      // v204：账套头两个月 mShift 会钳到首月，同一个月被数两遍再除 3 →
      // 月均支出被摊薄、能撑的月数虚高。重复月份直接跳出，除数用实际月份数。
      if (i > 0 && mm === mShift(month, -(i - 1))) break;
      nMonths++;
      var s3 = round2(monthly('fund', mm).filter(function (f) {
        if (String(f.status || '') === '已作废') return false;
        if (f.src === 'transfer' || f.source === 'transfer') return false;
        return flowDirOf(f) === 'out';
      }).reduce(function (a, f) { return a + Math.abs(+f.amount || 0); }, 0));
      if (s3 > 0.005) outMonths++;
      outSum = round2(outSum + s3);
    }
    var avgOut = outMonths ? round2(outSum / nMonths) : 0;
    var runway = avgOut > 0.005 ? Math.round(cash / avgOut * 10) / 10 : null;
    var rLevel = runway == null ? 'muted' : (runway < 2 ? 'bad' : (runway < 3 ? 'warn' : 'ok'));
    lines.push({
      key: 'runway', level: rLevel, go: 'fund', title: '现金还能撑几个月',
      text: runway == null
        ? '近 ' + nMonths + ' 个月没有现金支出，算不出还能撑几个月'
        : '账上的钱够撑 ' + runway + ' 个月（近 ' + nMonths + ' 个月月均支出 ' + moneyShort(avgOut) + '）'
          + (rLevel === 'bad' ? ' —— 不到 2 个月，该收的钱要抓紧收' : '')
    });
    /* ② 收入集中度 —— 前三大客户占本年累计收入（不含投资收益/营业外） */
    var fy = month.slice(0, 4);
    var byCust = {}, revAll = 0;
    (db.records.income || []).forEach(function (r) {
      if (!live(r)) return;
      if (!isOperIncome(r)) return;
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
        big: money(pl.soonAmount), sub: '还没逾期，但这周要安排出去', btn: '看该付名单', act: 'paywait' });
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
    // v286：客户信用额度超限 —— 也和钱有关，进第一屏那句话
    var cr0 = null;
    try { cr0 = creditSummary(m); } catch (e) { cr0 = null; }
    if (cr0 && cr0.overCount > 0) {
      segs.push('信用额度超限 ' + cr0.overCount + ' 户（超 ' + money(cr0.overAmt) + '）');
    }
    var line = segs.length ? ('今天：' + segs.join('；') + '。') : ('今天没什么急事：应付没逾期、应收都在账期内、30 天现金够用（' + money(cash) + '）。');
    return {
      month: m, cards: cards, cash: cash, line: line,
      certify: cert0 ? { count: cert0.list.length, pending: cert0.pending, canSave: cert0.canSave, expiring: cert0.expiring } : null,
      credit: cr0 ? { count: cr0.count, overCount: cr0.overCount, overAmt: cr0.overAmt } : null,
      payList: { amount: pl.amount, overdue: pl.overdue, overdueAmt: pl.overdueAmount, soon: pl.soon, soonAmt: pl.soonAmount },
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
    /* v175：入参统一归到「YYYY-MM」（以前直接拿字符串比大小，传 '2027-01-01' 时
       '2027-01' < '2027-01-01' 成立，首月被整月跳过 —— 查账征收的所得税因此恒为 0）。
       v176：这段归一收口到 `monthRange`，与其它区间函数共用一份。 */
    var rb = monthRange(from, to), lo = rb.from, hi = rb.to;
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

  // 截至某月的应交税费未缴额（税额 − 已缴，带符号累加再夹到 ≥ 0）。
  // v206：抽出来给勾稽第 21 项复用 —— 那边原来用 balanceOf('tax') 取余额，
  // 但 'tax' 没有余额序列，恒返回 0，间接法里的「应交税费增加」等于没算。
  function taxPayableOf(month) {
    return r2(Math.max(0, taxSignedOf(month)));
  }
  /* v254：应交税费的「带符号」余额（负 = 进项留抵，是资产不是负债）。
     提单式报表时以前用 Math.max(0, …) 把留抵直接丢掉 → 资产负债表少一块资产，
     凭证核对（凭证口径有「其他流动资产（留抵/预付）」）每天报一条假差异。 */
  function taxSignedOf(month) {
    month = monthKey(month);
    var bm = String((db.meta && db.meta.bookStart) || '').slice(0, 7);
    var sum = (bm && month >= bm) ? (+((db.opening || {}).taxPayable) || 0) : 0;
    records('tax').forEach(function (r) {
      if (!live(r)) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      if (String(r.isRemit || '') === '上缴') {
        var payA = (r.taxAmt != null && r.taxAmt !== '') ? +r.taxAmt : +r.amount;
        if (isFinite(payA)) sum -= Math.abs(payA);
        return;
      }
      var tt = String(r.taxType || r.title || '');
      /* v254：增值税 = 收入单销项 − 应付单进项（凭证口径就是这么记 2221 的），
         税单里的「增值税申报」只是汇总，再计一遍就双份；留抵月它又是 0，
         旧写法会把留抵整块丢掉（凭证 -13,000 vs 单式 0）。这里跳过，下面按发票税额补。 */
      if (/增值税/.test(tt) && !/附加/.test(tt)) return;
      sum += (+r.amount || 0) - (+r.paid || 0);
    });
    var recs = db.records || {};
    (recs.income || []).forEach(function (r) {
      if (!live(r) || r.init) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      /* 收入单挂了应收/对账单时，凭证层面按那张单的税额过账（收入单自己不过账） */
      var linked = null;
      if (r.linkedDoc) {
        (recs.receivable || []).forEach(function (x) { if (x.id === r.linkedDoc) linked = x; });
      }
      sum += (+((linked || r).taxAmt) || 0);
    });
    (recs.payable || []).forEach(function (r) {
      if (!live(r) || r.init) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      sum -= (+r.taxAmt || 0);
      /* v275：付款单「税点另付」也是进项 —— 付给供应商的税点可以抵扣，应交税费要减掉。
         以前这笔只在「税费台账」里算「手上压着」，资产负债表与间接法完全看不见。 */
      sum -= r2(+r.taxExtra || 0);
    });
    /* v275：收款单「税点另收」是销项 —— 从客户那里收来的税要还给税局，应交税费要加上。
       同样，以前只在税费台账里、应交税费恒为 0，而凭证侧已按 taxExtra 记了 2221，
       凭证核对每天报一条「应交税费」假差异。 */
    (recs.collect || []).forEach(function (r) {
      if (!live(r) || r.init) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      sum += r2(+r.taxExtra || 0);
    });
    return r2(sum);
  }

  function balanceSheet(month) {
    if (typeof vlActive === 'function' && vlActive(month)) return vlBalanceSheet(month);
    var cash = balanceOf('fund', month);
    var recv = balanceOf('receivable', month);
    // 固定资产：期初原值 + 截至本月的全部资产模块记录
    // 以前只加「本年度」新增的资产 —— 固定资产原值会随年份翻篇被打回期初数，
    // 2026 年看 2025 年买的设备就凭空消失了（跨年账套必错）。现在改成承前累计。
    var addOrig = 0, addDep = 0;
    records('asset').forEach(function (r) {
      if ((r.date || '').slice(0, 7) > month) return;
      if (!live(r)) return;   // v249：作废的折旧/处置记录不能再进资产负债表
      addOrig += r.original || 0;
      addDep += r.dep || 0;
    });
    var op = db.opening || {};
    /* v220：建账日就有的其他科目。以前期初只能录货币资金 / 应收 / 应付 / 固定资产，
       会计给的期初表里「应交税费、预收、预付、押金、借支、应付职工薪酬、其他应付款、短期借款」
       没地方填，只能并进未分配利润 —— 报表就不是真实数了。 */
    var opTax = r2(op.taxPayable || 0);
    var opAdv = r2(op.advance || 0);
    var opPrepaid = r2(op.prepaid || 0);
    var opDeposit = r2(op.deposit || 0);
    var opLoan = r2(op.advLoan || 0);
    var opPayroll = r2(op.payrollPayable || 0);
    var opOtherPay = r2(op.otherPayable || 0);
    var opShortLoan = r2(op.shortLoan || 0);
    /* v291：《小企业会计准则》第八十条要求列示、以前没地方填的资产负债项目。
       都是建账日（期初）余额 —— 期初表里有什么就填什么，没填的按 0 走，原有口径不变。 */
    var opShortInvest = r2(op.shortInvest || 0);      // 短期投资
    var opNotesRecv = r2(op.notesRecv || 0);          // 应收票据
    var opDivRecv = r2(op.divRecv || 0);              // 应收股利
    var opIntRecv = r2(op.intRecv || 0);              // 应收利息
    var opLongBond = r2(op.longBond || 0);            // 长期债券投资
    var opLongEquity = r2(op.longEquity || 0);        // 长期股权投资
    var opConstInProg = r2(op.constInProg || 0);      // 在建工程
    var opIntangible = r2(op.intangible || 0);        // 无形资产
    var opOtherNca = r2(op.otherNca || 0);            // 其他非流动资产
    var opNotesPay = r2(op.notesPay || 0);            // 应付票据
    var opIntPay = r2(op.intPay || 0);                // 应付利息
    var opProfitPay = r2(op.profitPay || 0);          // 应付利润
    var opLongLoan = r2(op.longLoan || 0);            // 长期借款
    var opLongPayable = r2(op.longPayable || 0);      // 长期应付款
    var opDefIncome = r2(op.defIncome || 0);          // 递延收益
    var opExtraAsset = r2(opShortInvest + opNotesRecv + opDivRecv + opIntRecv +
      opLongBond + opLongEquity + opConstInProg + opIntangible + opOtherNca);
    var opExtraLiab = r2(opNotesPay + opIntPay + opProfitPay + opLongLoan + opLongPayable + opDefIncome);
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
    /* v213：员工借支未还也是资产（与复式凭证同口径；以前只挂在凭证外，报表会少一块）。 */
    var advLoan = 0;
    try { advLoan = r2((typeof staffAdvance === 'function' ? staffAdvance(month).left : 0) || 0); } catch (e) { advLoan = 0; }
    var taxSigned = taxSignedOf(month);
    var taxDebit = r2(Math.max(0, -taxSigned));
    /* v260：存货。legacy 单式口径没有存货概念，但凭证层对「没配上成本单的应付」记 借 1405 存货
       （09f:517-533）。legacy 资产侧以前完全没有这行，资产合计永远比凭证侧少一块
       （实测：应付 11,300 无匹配成本单 → 凭证资产 1,000,000 vs legacy 990,000，凭证核对 3 项假差异）。
       这里取凭证侧 1405 余额，与公开报表 vlBalanceSheet 同源；无凭证环境时为 0。 */
    var inventory = 0;
    try { inventory = r2(vlSumUp(vlLedgerCached(), month).balance('1405')); } catch (e) { inventory = 0; }
    var totalAssets = r2(cash + recv + inventory + assetNet + prepaid.total + ppBook.pfd + advLoan +
      opDeposit + opLoan + opPrepaid + taxDebit + opExtraAsset);
    var payable = balanceOf('payable', month);
    // 应交税费：截至本月「税额 − 已缴」的累计未缴额（增值税、企业所得税、个税都算在内）。
    // 《小企业会计准则》第八十条要求负债类单列「应交税费」，以前只有应付账款一项，
    // 导致「税还没交」这件事在资产负债表上完全看不见。
    var taxPayable = r2(Math.max(0, taxSigned));
    // v46：预收款项（先收钱、单还没开）是负债 —— 钱收了，货/服务还欠着客户。
    /* v220：应付职工薪酬 = 截至本月「已计提、已填已发放、还没发完」的工资。
       以前只在财务分析里单列一句，资产负债表上没有这一行 —— 计提了工资没发，
       利润少了、现金没动，差额全落进「平衡差额」那一行，老板看着像算错了。 */
    var payrollPay = 0;
    try { payrollPay = r2(payrollPayable(month)); } catch (e) { payrollPay = 0; }
    var totalLiab = r2(payable + taxPayable + ppBook.adv + payrollPay +
      opAdv + opPayroll + opOtherPay + opShortLoan + opExtraLiab);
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
      ((op.assetOrig || 0) - (op.assetDep || 0)) + opDeposit + opLoan + opPrepaid -
      opTax - opAdv - opPayroll - opOtherPay - opShortLoan + opExtraAsset - opExtraLiab);
    /* v249：已结转的年份只有「12 月」这一期把本年利润转成未分配利润；
       回看 1~11 月时必须按当时实际累计利润列报，否则权益多出 7~12 月的利润 → 不平。 */
    var yClosed = yearClosed(y);
    var closedAtEnd = yClosed && month === (y + '-12');
    var curProfit = closedAtEnd ? 0 : yearProfit(y, month);
    /* v213：已结转的当年净利润要并进「以前年度未分配利润」。
       结转后 yearProfit 返回 0，若这里不补回 yearClose[y].netProfit，
       该年报表会整年多出一笔「平衡差额 = 当年利润」（v212 影子账本对账时发现）。
       v237：以前年度按**实际利润表数**累加，不再按「年结记录」累加。
       只认年结记录时，上一年忘了点结转（或先结后撤）会让上年利润整个掉进
       「平衡差额（未联动损益）」—— 明明损益全联动了，跨年标准账里却显示 ¥39,000 未联动。 */
    var priorRetained = r2(openingEquity - paidIn - capReserve - surplusReserve + priorYearsNetProfit(y) +
      (closedAtEnd ? (+((db.yearClose || {})[y] || {}).netProfit || 0) : 0));
    var equityDerived = r2(paidIn + capReserve + surplusReserve + curProfit + priorRetained);
    var equityAdjust = r2(equity - equityDerived);
    var retained = r2(equity - paidIn);
    var _bs = {
      month: month,
      assets: [
        { label: '货币资金', value: r2(cash), drill: 'cash' },
        { label: '短期投资', value: opShortInvest },
        { label: '应收票据', value: opNotesRecv },
        { label: '应收账款', value: r2(recv), drill: 'ar' },
        { label: '应收股利', value: opDivRecv },
        { label: '应收利息', value: opIntRecv },
        { label: '存货', value: r2(inventory), drill: 'inv' },
        { label: '固定资产原值', value: assetOrig },
        { label: '减：累计折旧', value: -r2(assetDep) },
        { label: '固定资产净值', value: assetNet, strong: true },
        { label: '在建工程', value: opConstInProg },
        { label: '无形资产', value: opIntangible },
        { label: '长期债券投资', value: opLongBond },
        { label: '长期股权投资', value: opLongEquity },
        { label: '其他应收款（押金）', value: r2(prepaid.deposit + opDeposit) },
        { label: '其他应收款（借支）', value: r2(advLoan + opLoan) },
        { label: '预付账款', value: r2(ppBook.pfd + opPrepaid) },
        { label: '其他流动资产（留抵/预付）', value: taxDebit },
        { label: '长期待摊费用', value: prepaid.amort },
        { label: '其他非流动资产', value: opOtherNca },
        { label: '资产合计', value: totalAssets, strong: true, total: true }
      ],
      liabs: [
        { label: '应付账款', value: r2(payable), drill: 'ap' },
        { label: '应付票据', value: opNotesPay },
        { label: '预收款项', value: r2(ppBook.adv + opAdv) },
        { label: '应付职工薪酬', value: r2(payrollPay + opPayroll) },
        { label: '应交税费', value: r2(taxPayable) },
        { label: '应付利息', value: opIntPay },
        { label: '应付利润', value: opProfitPay },
        { label: '其他应付款', value: opOtherPay },
        { label: '短期借款', value: opShortLoan },
        { label: '长期借款', value: opLongLoan },
        { label: '长期应付款', value: opLongPayable },
        { label: '递延收益', value: opDefIncome },
        { label: '其中：已开票未入账', value: taxUnbooked, aux: true },
        { label: '负债合计', value: totalLiab, strong: true, total: true }
      ],
      equity: [
        { label: '实收资本', value: r2(paidIn) },
        { label: '资本公积', value: capReserve },
        { label: '盈余公积', value: surplusReserve },
        { label: '本年利润' + (closedAtEnd ? '（已结转）' : ''), value: curProfit },
        { label: '未分配利润（以前年度）', value: priorRetained },
        { label: '平衡差额（未联动损益）', value: equityAdjust, aux: true },
        { label: '所有者权益合计', value: equity, strong: true, total: true }
      ],
      paidIn: r2(paidIn), capReserve: capReserve, surplusReserve: surplusReserve,
      taxPayable: r2(taxPayable), taxSigned: taxSigned, taxUnbooked: taxUnbooked,
      payrollPayable: r2(payrollPay + opPayroll),
      otherPayable: opOtherPay, shortLoan: opShortLoan,
      prepaidAdv: r2(ppBook.adv + opAdv), prepaidPfd: r2(ppBook.pfd + opPrepaid),
      curProfit: curProfit, priorRetained: priorRetained,
      openingEquity: openingEquity, equityDerived: equityDerived, equityAdjust: equityAdjust,
      retained: retained, yearClosed: yearClosed(y),
      totalAssets: totalAssets, totalLiab: totalLiab, totalEquity: equity,
      balanced: Math.abs(totalAssets - (totalLiab + equity)) < 0.01
    };
    /* v218：手工调整凭证要进单式口径报表，否则「调了凭证、报表没动」 */
    if (typeof vlApplyAdjustBs === 'function') _bs = vlApplyAdjustBs(_bs, month);
    return _bs;
  }

  /* ---------- 年末结转：本年利润 → 以前年度未分配利润 ----------
     不做结转也能出报表（权益是倒挤的，表永远平），但「本年利润」和
     「以前年度未分配利润」会混在一起，看年报时分不清哪年是哪年的。
     结转只写一条记录（年份、净利润、结转前后的未分配利润、时间），
     不动任何业务数据，随时可以撤销重来。 */
  function yearClosed(year) {
    return !!(db.yearClose && db.yearClose[String(year)]);
  }
  // 该年 1 月～month 的累计净利润。
  // v249：已结转的年份**不再**一律返回 0 —— 结转只是把「本年利润」挪进未分配利润，
  //       并不改变 1~6 月当时实际赚了多少。以前返回 0、同时又往未分配利润里塞了全年净利，
  //       回看 1~11 月时权益多出一截（7~12 月的利润），资产负债表直接不平。
  //       现在：结转只影响「12 月那一期」的列报（见 balanceSheet 的 yClosed 分支）。
  function yearProfit(year, month) {
    var y = String(year);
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
  // 早于 year 各年净利润合计（按利润表实际数，不看有没有年结）—— 进「以前年度未分配利润」
  // 与 monthFiguresLegacy / vlEnvKey 同口径的缓存环境：每次渲染 balanceSheet 都会问一遍，
  // 不复用会跨年逐月重算（切模块体感 p95 从 120ms 掉到 178ms）。
  var _priorNetC = { env: '', y: {} };
  function priorYearsNetProfit(year) {
    var y = String(year);
    var env = String(dataRev) + '|' + ((db.reports && db.reports.taxRate) || 0.25) + '|' +
      ((db.settings && db.settings.modulesOff || []).length) + '|' + ((db.adjust || []).length) + '|' +
      Object.keys(db.voucherAck || {}).length + '|' + MONTHS.length + '@' + (MONTHS[0] || '');
    if (_priorNetC.env !== env) { _priorNetC.env = env; _priorNetC.y = {}; }
    if (_priorNetC.y[y] != null) return _priorNetC.y[y];
    var s = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) < y) s += monthFigures(m).netProfit;
    });
    return (_priorNetC.y[y] = r2(s));
  }
  /* v239：年结前置体检 —— 以前点「结转」直接记账，不管这一年是不是真的结束了、
     12 月账平不平。结果：年中就结转，把半年的利润当全年推走；12 月还有不平项，
     结转后「平衡差额」也跟着进了以前年度未分配，越结越乱。
     这里只负责「能不能结 / 有什么要先看」，不替用户拍板 —— 返回结构给 UI 用：
       { ok, year, months, hasDec, missingDec, lastMonth, np,
         recon: {month, failed, warns, items:[{no,name}]},
         blockers: [字符串], warns: [字符串] } */
  function yearCloseCheck(year) {
    var y = String(year);
    // 「这一年到底有没有走到年底」不能只看 MONTHS —— MONTHS 是按建账月铺的整 12 个月窗口，
    // 12 月永远在列表里。要看 12 月到底有没有录过单据。
    var monthsIn = MONTHS.filter(function (m) { return m.slice(0, 4) === y; });
    var withData = monthsIn.filter(function (m) {
      try { return (monthRecCount(m) || {}).n > 0; } catch (e) { return false; }
    });
    var hasDec = withData.indexOf(y + '-12') >= 0;
    var lastMonth = withData.length ? withData[withData.length - 1] : '';
    var blockers = [], warns = [];
    var out = {
      ok: true, year: y, months: withData.length, hasDec: hasDec,
      missingDec: !hasDec, lastMonth: lastMonth,
      np: 0, recon: null, blockers: blockers, warns: warns
    };
    if (yearClosed(y)) {
      blockers.push(y + ' 年已经结转过了，如需重结请先「撤销结转」');
      out.ok = false;
      return out;
    }
    if (!withData.length) {
      blockers.push(y + ' 年一笔数据都没有，没什么可结转的');
      out.ok = false;
      return out;
    }
    out.np = yearNetProfit(y);
    // 12 月没数据 = 这一年还没走到年底（或数据没录全），结转会把不完整的年度封账
    if (!hasDec) {
      blockers.push('该年 12 月还没有数据（最新到 ' + lastMonth + '），年度可能还没结束 —— 现在结转会把不完整的年度封账');
    }
    // 对有数据的最后一个月跑一遍勾稽，只看 fail 类，warn 只提示
    try {
      var rc = reconcileCached(lastMonth);
      var fails = (rc.issues || []).map(function (x) { return { no: x.no, name: x.name }; });
      var ws = (rc.warnAll || rc.warns || []).filter(function (x) { return !x.ok; });
      out.recon = { month: lastMonth, failed: fails.length, warns: ws.length, items: fails.slice(0, 4) };
      if (fails.length) {
        blockers.push('结账前最后一个月（' + lastMonth + '）勾稽有 ' + fails.length + ' 项不平：' +
          fails.slice(0, 3).map(function (x) { return x.no + ' ' + x.name; }).join('；'));
      }
      if (ws.length) {
        warns.push(lastMonth + ' 有 ' + ws.length + ' 项提示（不影响结转，但建议先看一眼）');
      }
    } catch (e) {
      warns.push('勾稽体检没跑起来（' + (e && e.message || e) + '），结转前请手动点一次「数据勾稽校验」');
    }
    out.ok = blockers.length === 0;
    return out;
  }

  function yearEndClose(year, opt) {
    var y = String(year);
    opt = opt || {};
    db.yearClose = db.yearClose || {};
    if (db.yearClose[y]) return db.yearClose[y];
    /* v243：结转前先过一遍 yearCloseCheck。默认不硬来 —— 12 月没数据（年度没走完）、
       或最后一个月勾稽不平，直接写库会把一个不完整的年度封死，事后只能撤销重结。
       要强行结转（已知年度完整、或批量生成的固定账套）传 opt.force=true。 */
    if (!opt.force) {
      var chk = null;
      try { chk = yearCloseCheck(y); } catch (e) { chk = null; }
      if (chk && chk.blockers && chk.blockers.length) {
        return { ok: false, needConfirm: true, year: y, blockers: chk.blockers, warns: chk.warns || [], check: chk };
      }
    }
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
  /* v256：反年结前置体检 —— 次年已经关过账时，反年结会让次年 1 月的期初
     （以前年度未分配利润）跟着变，已封账的次年数对不上；要先重开次年那些月份。 */
  function yearReopenCheck(year) {
    var y = String(year), blockers = [], warns = [];
    if (!db.yearClose || !db.yearClose[y]) blockers.push(y + ' 年没有年结记录，不需要反年结');
    var nxt = String((+y) + 1);
    var closedNext = Object.keys(db.closings || {}).filter(function (m) {
      return String(m).slice(0, 4) === nxt;
    }).sort();
    if (closedNext.length) {
      blockers.push(nxt + ' 年已关账 ' + closedNext.length + ' 个月（' + closedNext.slice(0, 3).join('、') +
        (closedNext.length > 3 ? ' 等' : '') + '），先重开这些月份再反年结，否则次年期初会跟着变');
    }
    return { ok: blockers.length === 0, year: y, blockers: blockers, warns: warns };
  }
  function yearEndReopen(year, opt) {
    var y = String(year);
    if (!db.yearClose || !db.yearClose[y]) return false;
    if (!(opt && opt.force)) {
      var chk = yearReopenCheck(y);
      if (chk.blockers.length) return false;
    }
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
    // v206：银行手续费是「支付其他与经营活动有关的现金」，不是筹资。
    // 以前关键词里有「手续费」，一笔 200 的账户管理费就把筹资净额弄成负数。
    if (/借款|还款|贷款|利息|分红|股利|增资|实收资本|股东|融资|租赁费/.test(t)) return 'fin';
    if (/设备采购|购置|购建|工程款|固定资产|无形资产|长期资产/.test(t)) return 'invest';
    return 'op';
  }

  // 经营活动的细项（只在 cashSection === 'op' 时有意义）
  // 判断顺序很重要：「设备采购」已由 cashSection 归到投资，「费用报销」不能算进采购。
  /* v170（按教程新建账套查漏）：以前只看摘要关键字，教程走下来的三类钱都归错——
     ① 对账单导入的「本月实收/实付 · XX」没有销售/采购字样 → 全落进「其他经营」；
     ② 逐笔收付生成的「收到 XX 12000」→ 也落进「其他经营」；
     ③ 供应商对账单的「实付 · XX」→ 落进「支付其他经营」，购买商品一栏是 0。
     资金流水上其实带着来源：src=statement、sourceId=collect-/payable-/income-/expense-。
     先按这些硬证据归，再看摘要；工资/税费仍优先，不能被来源覆盖。 */
  function cashClass(r) {
    var t = String(r.title || '');
    var src = String(r.source || r.src || '');
    var sid = String(r.sourceId || '');
    // v46：手录的资金流水经常不带 direction/dim（只有摘要），以前一律当成「流入」，
    // 于是现金流量表把付款也算进收入里。flowDirOf 会按摘要里的「付/付/缴」判方向。
    var out = flowDirOf(r) === 'out';
    if (out) {
      if (/工资|薪酬|奖金|社保|公积金/.test(t)) return 'wageOut';
      if (/税费|纳税|缴税|税款/.test(t)) return 'taxOut';
      if (/供应商|采购|货款|原料|材料/.test(t)) return 'purchaseOut';
      // 对账单导入的付款、逐笔收付里「应付单」的流水，都是买货/买劳务
      if (src === 'statement' || /^payable-/.test(sid)) return 'purchaseOut';
      return 'otherOut';
    }
    if (/销售|服务|回款|收款|货款|实收|收到/.test(t)) return 'salesIn';
    // 对账单导入的收款、逐笔收付里「收款单」的流水，本来就是销售回款
    if (src === 'statement' || /^(collect|income)-/.test(sid)) return 'salesIn';
    return 'otherIn';
  }

  function fundFlowOf(month) {
    // v177（模拟体检查漏）：入参可能是完整日期（'2026-07-15'）—— 这里原来直接拿原串比
    // `date.slice(0,7)`，整月流水一条都匹配不上，现金流经营段全归 0（利息/税也更着漏）。
    month = monthKey(month);
    var inSum = 0, outSum = 0;
    var salesIn = 0, otherIn = 0;
    var purchaseOut = 0, wageOut = 0, taxOut = 0, otherOut = 0;
    var investIn = 0, investOut = 0, finIn = 0, finOut = 0;
    records('fund').forEach(function (r) {
      if (String(r.date || '').slice(0, 7) !== month) return;
      // v177：作废流水不进任何统计（与 monthly/total/balancOf 同一口径）—— 以前没滤，
      // 现金流量表还把作废的单算成流入，同时资金余额序列也算它，勾稽第 3 项就报差。
      if (r.status === '已作废') return;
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
    if (typeof vlActive === 'function' && vlActive(month)) return vlCashFlowStatement(month);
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
        { label: '经营活动产生的现金流量净额', value: opNet, level: 0, strong: true, drill: 'opNet' },
        { label: '二、投资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '收回投资收到的现金', value: invIn, level: 1 },
        { label: '购建固定资产、无形资产和其他长期资产支付的现金', value: '-' + num(invOut), level: 1 },
        { label: '投资活动产生的现金流量净额', value: invNet, level: 0, strong: true },
        { label: '三、筹资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '吸收投资收到的现金', value: finIn, level: 1 },
        { label: '偿还债务、分配利润支付的现金', value: '-' + num(finOut), level: 1 },
        { label: '筹资活动产生的现金流量净额', value: finNet, level: 0, strong: true },
        { label: '四、现金及现金等价物净增加额', value: net, level: 0, strong: true, total: true, drill: 'net' }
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
      else if (label.indexOf('存货') >= 0) k = 'inv';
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
    // 只放「资产负债表上真的挂着」的项：这几项加起来必须等于负债合计，否则
    // 「我还欠多少」与报表对不上（v220 起工资计提未发也进负债，见 bs.payrollPayable）。
    /* v250：应付账款改取资产负债表上的数（凭证口径下是 2202 余额），
       与 taxPayable / payrollPayable 同源，欠款各项之和才对得上负债合计。 */
    var owes = [
      { k: 'ap', name: '欠供应商（应付账款）', amount: r2(bs.payable != null ? bs.payable : balanceOf('payable', month)), note: '这笔钱还没付出去' },
      // v71：把「已开票未入账」的增值税也算进来 —— 它同样是欠税务局的钱，
      // 只是还没落成税单。不并进来会出现「发票页说应交 13,000、这里说 0」。
      { k: 'tax', name: '欠税务局（应交税费）', amount: r2((bs.taxPayable || 0) + (bs.taxUnbooked || 0)),
        note: (bs.taxUnbooked || 0) > 0.005
          ? ('已计提 ¥' + num(bs.taxPayable) + ' + 已开票未入账 ¥' + num(bs.taxUnbooked))
          : '已计提、还没缴' }
    ];
    /* v220：工资计提了没发是实打实的负债（应付职工薪酬），进负债合计、也进这张清单 */
    if ((bs.payrollPayable || 0) > 0.005) {
      owes.push({ k: 'wage', name: '欠员工（应付职工薪酬）', amount: r2(bs.payrollPayable),
        note: '已计提、还没发放' });
    }
    if ((bs.otherPayable || 0) > 0.005) {
      owes.push({ k: 'opay', name: '其他应付款', amount: r2(bs.otherPayable), note: '期初挂账' });
    }
    if ((bs.shortLoan || 0) > 0.005) {
      owes.push({ k: 'loan', name: '短期借款', amount: r2(bs.shortLoan), note: '期初挂账' });
    }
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
