  /* ---------- 聚合 ---------- */
  function monthsBack(month, n) {
    var out = [];
    for (var i = n - 1; i >= 0; i--) {
      /* v172：账套只有两三个月时 mShift 会被夹到首月，同一月份重复出现 ——
         「近 6 个月」会画出 6 个一模一样的点。重复的直接跳过。 */
      var m = mShift(month, -i);
      if (out.indexOf(m) < 0) out.push(m);
    }
    return out;
  }

  function trend(k, month, n) {
    n = n || 6;
    var ms = monthsBack(month, n);
    var labels = ms.map(mShort);
    if (k === 'overview') {
      var inc = ms.map(function (m) { return opFigures(m).inc; });
      var exp = ms.map(function (m) { return opFigures(m).exp; });
      var pro = ms.map(function (m) { return opFigures(m).profit; });
      return { labels: labels, income: inc, expense: exp, profit: pro, type: 'combo' };
    }
    var mode = (MODMAP[k] || {}).trendMode || 'sum';
    var series;
    if (mode === 'balance') series = ms.map(function (m) { return balanceOf(k === 'bankrec' ? 'bank' : k, m); });
    else series = ms.map(function (m) { return total(k, m); });
    return { labels: labels, values: series, type: 'line' };
  }

  /* v174：概览的「经营收入 / 经营支出 / 经营利润」以前各算各的 —— 收入取 total('income')（含投资
     收益与营业外收入），支出只算 费用 + 薪酬 + 全部税（含增值税、不含营业成本），利润 = 两者之差。
     结果同一页概览说「本月经营利润 34,300」、利润表说「营业利润 30,800」（v173 模拟账套实测）。
     现在三者统一取利润表：收入 = 营业收入，利润 = 营业利润，支出 = 营业收入 − 营业利润
     （营业成本 + 税金及附加 + 期间费用 + 薪酬 − 投资收益），三张卡自洽，也能和利润表逐行对上。 */
  function opFigures(month) {
    var f = incomeStatement(month);
    var inc = round2(+f.rev || 0), profit = round2(+f.opProfit || 0);
    return { inc: inc, exp: round2(inc - profit), profit: profit };
  }
  function opExpense(month) { return opFigures(month).exp; }
  function opIncome(month) { return opFigures(month).inc; }

  /* 结构分析 */
  function structure(k, month) {
    var rows = liveRows(k, month);
    var MOD = MODMAP[k];
    if (!MOD || !MOD.structField) return { unit: 'money', items: [] };
    var field = MOD.structField;

    if (field === 'ageBucket') {
      // v11：统一按「约定回款日 / 到期日」算逾期账龄，与 KPI、对账表、PPT 同一口径
      var ab = agingBuckets(k, month);
      return {
        unit: 'money',
        items: ab.items.map(function (b) { return { label: b.label, value: b.amount, count: b.count, pct: b.pct }; }),
        total: ab.total
      };
    }

    if (k === 'budget') {
      var items = rows.map(function (r) {
        var b = r.budgetAmt || 0, a = budgetActualOf(r, month).value || 0;
        return { label: r.dim, value: b ? a / b : 0, text: pct(b ? a / b : 0, 1), sub: wan(a) + ' / ' + wan(b) };
      });
      return { unit: 'pct', items: items };
    }

    var map = {};
    var absMode = k === 'forecast';
    rows.forEach(function (r) {
      var key = r[field] || '未分类';
      if (typeof key === 'number') key = String(key);
      map[key] = (map[key] || 0) + (absMode ? Math.abs(r.amount || 0) : (r.amount || 0));
    });
    var arr = Object.keys(map).map(function (k2) { return { label: k2, value: map[k2] }; });
    arr.sort(function (a, b) { return b.value - a.value; });
    return { unit: 'money', items: arr };
  }

  /* ---------- KPI ---------- */
  function kv(label, value, icon, tone) { return { label: label, value: value, icon: icon, tone: tone }; }
  function subLine(kind, v, dir) {
    if (v == null || !isFinite(v)) return { text: kind + ' —', tone: 'flat' };
    return { text: (dir === 'up' ? '↑ ' : dir === 'down' ? '↓ ' : '— ') + pct(Math.abs(v)) + ' ' + kind, tone: dir };
  }

  function kpi(k, month) {
    var M = MODMAP[k];
    var out = [];
    var t;

    function withMom(kk, label, icon, tone, extra) {
      var r = momYoY(kk, month);
      var o = kv(label, money(r.cur), icon, tone);
      o.subs = [subLine('环比', r.mom.pct, r.mom.dir), subLine('同比', r.yoy.pct, r.yoy.dir)];
      if (extra) o.subs = extra;
      return o;
    }

    switch (k) {
      case 'overview': {
        var of0 = opFigures(month);
        var inc = of0.inc, exp = of0.exp;
        var profit = of0.profit;
        var r1 = momYoY('income', month);
        var o1 = kv('本月经营收入', money(inc), '收', 'green');
        o1.subs = [subLine('环比', r1.mom.pct, r1.mom.dir), subLine('同比', r1.yoy.pct, r1.yoy.dir)];
        out.push(o1);

        var prevExp = opFigures(prevMonth(month)).exp, yoyExp = opFigures(sameMonthLastYear(month)).exp;
        var ce = change(exp, prevExp), ye = change(exp, yoyExp);
        var o2 = kv('本月经营支出', money(exp), '支', 'amber');
        o2.subs = [subLine('环比', ce.pct, ce.dir), subLine('同比', ye.pct, ye.dir)];
        out.push(o2);

        var prevProfit = opFigures(prevMonth(month)).profit;
        var yoyProfit = opFigures(sameMonthLastYear(month)).profit;
        var o3 = kv('本月经营利润', money(profit), '利', 'purple');
        o3.subs = [subLine('环比', change(profit, prevProfit).pct, change(profit, prevProfit).dir),
          { text: '利润率 ' + (inc ? pct(profit / inc) : '—'), tone: 'flat' }];
        out.push(o3);

        var bal = balanceOf('fund', month);
        var pb = balanceOf('fund', prevMonth(month));
        var o4 = kv('资金余额合计', money(bal), '资', 'blue');
        /* v173：只数「到这个月末为止」出现过的账户。以前不看月份，后面月份才开的新账户
           会被算进 10 月的「N 个资金账户」，跟同一行资金页的「银行账户 N 个」对不上。 */
        var accMap = {};
        records('fund').forEach(function (r) {
          if (String(r.date || '').slice(0, 7) > month) return;
          var a = r.account || r.party; if (a) accMap[a] = 1;
        });
        var accN = Object.keys(accMap).length;
        o4.subs = [subLine('环比', change(bal, pb).pct, change(bal, pb).dir),
          { text: accN ? accN + ' 个资金账户' : '还没有账户流水', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'income': {
        // v72：全部改成「营业收入」口径（剔除投资收益与营业外收入）。
        // 以前这里读 total('income')，一笔政府补助就能把「收入目标达成」顶到超额，
        // 而同一页的利润表营业收入是剔过的 —— 两个口径，必须统一。
        var revM = bizRev(month);
        var revPrev = bizRev(prevMonth(month)), revYoy = bizRev(sameMonthLastYear(month));
        var cRevM = change(revM, revPrev), cRevY = change(revM, revYoy);
        var o1i = kv('本月确认收入', money(revM), '收', 'green');
        o1i.subs = [subLine('环比', cRevM.pct, cRevM.dir), subLine('同比', cRevY.pct, cRevY.dir)];
        // v69：说清这个收入是「对账单确认的」还是「手工补录的」——基本模式两条路都能进
        var spI = { stmt: 0, manual: 0 };
        monthly('income', month).forEach(function (r) {
          if (!live(r) || r.status === '已作废') return;
          var d = String(r.dim || '');
          if (d === '投资收益' || d === '营业外收入') return;
          var a = Math.abs(+r.amount || 0);
          if (r.src === 'statement' || r.src === 'stmtOpen') spI.stmt = r2(spI.stmt + a);
          else spI.manual = r2(spI.manual + a);
        });
        if (spI.stmt > 0.005 || spI.manual > 0.005) {
          o1i.subs.push({ text: '对账单确认 ' + money(spI.stmt) + ' · 手工录入 ' + money(spI.manual), tone: 'flat' });
        }
        var spN = incomeSplit(month);
        var nonOpAll = r2(spN.invest + spN.nonOp);
        if (nonOpAll > 0.005) {
          o1i.subs.push({ text: '另有投资收益及营业外收入 ' + money(nonOpAll) + '，不计入营业收入', tone: 'flat' });
        }
        out.push(o1i);
        var rows = monthly(k, month);
        var collected = incomeCollected(month);
        var cb = collectedBasis(month);
        var o2 = kv('回款到账', money(collected), '支', 'blue');
        o2.subs = [{ text: '回款率 ' + (revM ? pct(collected / revM) : '—'), tone: 'flat' },
          { text: '环比 ' + signed(change(collected, incomeCollected(prevMonth(month))).pct * 100, 1) + '%', tone: 'flat' }];
        var actIn = sum(rows, function (r) { return +r.actualIn || 0; });
        var actCnt = rows.filter(function (r) { return (+r.actualIn || 0) > 0.005; }).length;
        var shortCnt = rows.filter(function (r) { return (+r.actualIn || 0) > 0.005 && (+r.actualIn || 0) < (r.amount || 0) - 0.005; }).length;
        // v66：说明这个数字是哪来的，并让两个口径（收款单 / 实收登记）不再互相打脸
        if (cb.basis === 'collect') {
          /* v173：收款单和收入单实收登记是两处独立录入，金额可以不一样（实测 18,000 vs 28,000）。
             原来一律写「已含在内」，用户会以为 28,000 就包含在那 18,000 里 —— 两数对不上时是假话。
             一致才说一致，不一致就直说没计入、请核对是否重复登记。 */
          var sameAct = actCnt > 0 && Math.abs(actIn - collected) <= 0.005;
          o2.subs.push({ text: '按收款单计' + (actCnt ? '；另有 ' + actCnt + ' 笔在收入单上登记了实收 ' + money(actIn) +
            (sameAct ? '（与收款单一致，不重复计）' : '（未计入本卡，请核对是否重复登记）') : ''), tone: 'flat' });
        } else if (cb.basis === 'actualIn') {
          o2.subs.push({ text: '本月没有收款单，按收入单「实收登记」' + actCnt + ' 笔 · ' + money(actIn) + (shortCnt ? '（' + shortCnt + ' 笔部分到账）' : ''), tone: 'flat' });
        } else {
          o2.subs.push({ text: '本月还没有回款记录', tone: 'flat' });
        }
        out.push(o2);
        // v67：删除「待开票金额」——开票与收入已拆成两套独立台账，收入单不再有开票进度，
        // 这个数永远等于全部收入额，只会误导。
        // v66：没有设目标就不显示达成率（原来 target=0 时 rate 记 0，界面写「0.0%」，看着像有目标却没完成）
        var targetRaw = (db.targets.income[mYear(month)] || 0) / 12;
        if (targetRaw > 0.005) {
          var o4 = kv('收入目标达成', pct(revM / targetRaw), '资', 'purple');
          o4.subs = [{ text: (revM >= targetRaw ? '超目标 ' : '距目标 ') + money(Math.abs(revM - targetRaw)), tone: revM >= targetRaw ? 'up' : 'down' }];
          out.push(o4);
        } else {
          var o4b = kv('收入目标达成', '未设目标', '资', 'flat');
          o4b.subs = [{ text: '在「账套与设置 · 预算与目标」里填年度目标', tone: 'flat' }];
          out.push(o4b);
        }
        return out;
      }

      case 'receivable': {
        var bal = balanceOf('receivable', month);
        var pb = balanceOf('receivable', prevMonth(month));
        var o1 = kv('应收余额', money(bal), '收', 'green');
        o1.subs = [subLine('环比', change(bal, pb).pct, change(bal, pb).dir)];
        out.push(o1);
        var rows2 = openBook('receivable', month);
        var overRows = rows2.filter(function (r) { return overdueDays(r, month) > 0; });
        var over = sum(overRows, function (r) { return r.openAmt == null ? r.amount : r.openAmt; });
        var o2 = kv('逾期金额', money(over), '支', 'amber');
        o2.subs = [{ text: overRows.length + ' 笔逾期 · 占比 ' + (bal ? pct(over / bal) : '—'), tone: 'flat' }];
        out.push(o2);
        var deepRows = rows2.filter(function (r) { return overdueDays(r, month) > 90; });
        var deep = sum(deepRows, function (r) { return r.openAmt == null ? r.amount : r.openAmt; });
        var o3 = kv('逾期 90 天以上', money(deep), '利', 'purple');
        o3.subs = [{ text: deepRows.length + ' 笔长账龄', tone: 'flat' }];
        out.push(o3);
        var back = incomeCollected(month);
        var o4 = kv('本月回款', money(back), '资', 'blue');
        var tgt = sum(monthly('income', month), amountOf);
        o4.subs = [{ text: '达成率 ' + (tgt ? pct(back / tgt) : '—'), tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'collect': {
        out.push(withMom('collect', '本月催收金额', '催', 'green'));
        var rows3 = monthly(k, month);
        var rec = sum(rows3, function (r) { return r.recovered; });
        var o2 = kv('已催回金额', money(rec), '收', 'blue');
        o2.subs = [{ text: '回款率 ' + (total(k, month) ? pct(rec / total(k, month)) : '—'), tone: 'flat' }];
        out.push(o2);
        var pending = total(k, month) - rec;
        var o3 = kv('待催余额', money(pending), '利', 'amber');
        o3.subs = [{ text: rows3.length + ' 户在催', tone: 'flat' }];
        out.push(o3);
        var longOver = sum(rows3.filter(function (r) { return overdueDays(r, month) > 90; }), amountOf);
        var o4 = kv('超90天未回', money(longOver), '资', 'purple');
        o4.subs = [{ text: '重点关注', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'payable': {
        var bal2 = balanceOf('payable', month);
        var pb2 = balanceOf('payable', prevMonth(month));
        var o1 = kv('应付余额', money(bal2), '付', 'green');
        o1.subs = [subLine('环比', change(bal2, pb2).pct, change(bal2, pb2).dir)];
        out.push(o1);
        // v11 口径修正：分母改为「本月到期的未付余额」，分子改为「本月真实发生的实付」
        var dueInfo = dueOpenInMonth('payable', month);
        var ovP = _overdueOf('payable', month);
        var o2 = kv('本月到期未付', money(dueInfo.amount), '支', 'amber');
        o2.subs = [{ text: dueInfo.count + ' 笔待支付' + (dueInfo.overdueCount ? ' · 其中已逾期 ' + dueInfo.overdueCount + ' 笔' : ''), tone: dueInfo.overdueCount ? 'down' : 'flat' }];
        // v69：逾期应付以前只在体检里看得到，KPI 上要能直接看见金额
        if (ovP.amt > 0.005) o2.subs.push({ text: '已逾期 ' + money(ovP.amt) + ' · ' + ovP.n + ' 笔', tone: 'down' });
        out.push(o2);
        var spP = srcSplit('payable', month);
        if (spP.stmt > 0.005 || spP.manual > 0.005) {
          o1.subs.push({ text: '对账单 ' + money(spP.stmt) + ' · 手工 ' + money(spP.manual), tone: 'flat' });
        }
        var payIn = paidInMonth('payable', month);
        var o3 = kv('本月实付', money(payIn), '利', 'blue');
        o3.subs = [{ text: '支付率 ' + (dueInfo.amount + payIn ? pct(payIn / (dueInfo.amount + payIn)) : '—') + '（本月实付 ÷ 本月到期总额）', tone: 'flat' }];
        out.push(o3);
        var gap = Math.max(0, dueInfo.amount - (balanceOf('fund', month) - (db.meta.minCash || 0)));
        var o4 = kv('资金缺口', money(gap), '资', gap > 0 ? 'purple' : 'green');
        o4.subs = [{ text: gap > 0 ? '需提前安排头寸' : '头寸充足', tone: gap > 0 ? 'down' : 'up' }];
        out.push(o4);
        return out;
      }

      case 'expense': {
        out.push(withMom('expense', '本月报销', '费', 'green'));
        var rows5 = monthly(k, month);
        var pending = sum(rows5.filter(function (r) { return r.status !== '已完成'; }), amountOf);
        var o2 = kv('待审核金额', money(pending), '支', 'amber');
        o2.subs = [{ text: rows5.filter(function (r) { return r.status !== '已完成'; }).length + ' 笔待处理', tone: 'flat' }];
        var actOut = sum(rows5, function (r) { return +r.actualOut || 0; });
        var outCnt = rows5.filter(function (r) { return (+r.actualOut || 0) > 0.005; }).length;
        if (outCnt) o2.subs.push({ text: '实付登记 ' + outCnt + ' 笔 · ' + money(actOut), tone: 'flat' });
        out.push(o2);
        var bud = +db.budgets.expenseMonthly || 0;
        if (bud > 0.005) {
          var o3 = kv('预算占用', pct(total(k, month) / bud), '利', 'purple');
          o3.subs = [{ text: '剩余 ' + money(bud - total(k, month)), tone: total(k, month) > bud ? 'down' : 'flat' }];
          out.push(o3);
        } else {
          var o3b = kv('预算占用', '未设预算', '利', 'flat');
          o3b.subs = [{ text: '在「账套与设置 · 预算与目标」里填月度费用预算', tone: 'flat' }];
          out.push(o3b);
        }
        var avg = rows5.length ? total(k, month) / rows5.length : 0;
        var o4 = kv('单笔均值', money(avg), '资', 'blue');
        o4.subs = [{ text: '共 ' + rows5.length + ' 笔', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'fund': {
        var fb = balanceOf('fund', month);
        var fpb = balanceOf('fund', prevMonth(month));
        var o1 = kv('资金余额', money(fb), '资', 'green');
        o1.subs = [subLine('环比', change(fb, fpb).pct, change(fb, fpb).dir)];
        out.push(o1);
        var rows6 = monthly(k, month);
        /* v172：方向一律走 flowDirOf —— 表单里手录的资金流水只写 direction（流入/流出），
           老数据和导入的流水写 dim，之前这里只认 dim，手录的流水在 KPI 上算成 0 笔 0 元。 */
        var inRows = rows6.filter(function (r) { return flowDirOf(r) === 'in'; });
        var outRows = rows6.filter(function (r) { return flowDirOf(r) === 'out'; });
        var absAmt = function (r) { return Math.abs(+r.amount || 0); };
        var inflow = sum(inRows, absAmt);
        var outflow = sum(outRows, absAmt);
        var o2 = kv('本月流入', money(inflow), '收', 'blue');
        o2.subs = [{ text: inRows.length + ' 笔', tone: 'flat' }];
        out.push(o2);
        var o3 = kv('本月流出', money(outflow), '支', 'amber');
        o3.subs = [{ text: outRows.length + ' 笔', tone: 'flat' }];
        out.push(o3);
        var usable = fb - db.meta.minCash;
        var o4 = kv('可用头寸', money(usable), '利', 'purple');
        var accB = accountBalance(month);
        o4.subs = [{ text: usable > 0 ? '安全水位以上' : '低于最低留存', tone: usable > 0 ? 'up' : 'down' },
          { text: accB.count ? '银行账户 ' + accB.count + ' 个 · 合计 ' + money(accB.total + accB.opCash) : '还没记过银行账户', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'forecast': {
        var rows7 = monthly(k, month);
        var net = sum(rows7, amountOf);
        var o1 = kv('未来30天净流入', money(net), '预', 'green');
        o1.subs = [{ text: '预测项 ' + rows7.length + ' 条', tone: 'flat' }];
        out.push(o1);
        var endCash = balanceOf('fund', month) + net;
        var o2 = kv('预测期末头寸', money(endCash), '资', 'blue');
        o2.subs = [{ text: endCash > db.meta.minCash ? '高于安全水位' : '存在缺口', tone: endCash > db.meta.minCash ? 'up' : 'down' }];
        out.push(o2);
        var stock = Math.abs(sum(rows7.filter(function (r) { return (r.amount || 0) < 0; }), amountOf));
        var o3 = kv('预计流出合计', money(stock), '支', 'amber');
        var conf = rows7.length ? sum(rows7, function (r) {
          var v = r.confidence == null ? 0 : +r.confidence;
          return v > 1 ? v / 100 : v;
        }) / rows7.length : 0;
        o3.subs = [{ text: '加权可信度 ' + (conf ? pct(conf, 0) : '—'), tone: 'flat' }];
        out.push(o3);
        var fa = forecastAccuracy(6);
        var o4 = kv('预测准确率', fa.count ? pct(fa.avgAcc, 1) : '—', '利', 'purple');
        o4.subs = [{ text: fa.count
          ? '预测净额 vs 真实资金净额，近 ' + fa.count + ' 个月平均偏差 ' + money(fa.avgAbsDiff) + '（' + pct(fa.avgDev, 1) + '）'
          : '还没有可对比的月份（当月要有预测项、也要有资金流水）', tone: fa.count ? (fa.avgAcc >= 0.8 ? 'up' : 'down') : 'flat' }];
        out.push(o4);
        return out;
      }

      case 'budget': {
        var year = mYear(month);
        var annual = db.budgets.annual[year] || 0;
        var rows8 = monthly(k, month);
        var monthBudget = sum(rows8, function (r) { return r.budgetAmt; });
        var actual = budgetActual(month);
        var o1 = kv('年度预算', money(annual), '算', 'green');
        o1.subs = [{ text: '本月预算 ' + money(monthBudget), tone: 'flat' }];
        out.push(o1);
        var o2 = kv('实际发生', money(actual), '支', 'blue');
        o2.subs = [{ text: '执行率 ' + (monthBudget ? pct(actual / monthBudget) : '—'), tone: 'flat' }];
        out.push(o2);
        var saved = monthBudget - actual;
        var o3 = kv(saved >= 0 ? '节约金额' : '超支金额', money(Math.abs(saved)), '利', saved >= 0 ? 'purple' : 'amber');
        o3.subs = [{ text: saved >= 0 ? '优于目标' : '需追加预算', tone: saved >= 0 ? 'up' : 'down' }];
        out.push(o3);
        var over = rows8.filter(function (r) { return budgetActualOf(r, month).value > (+r.budgetAmt || 0); });
        var o4 = kv('超预算项目', over.length + ' 项', '资', over.length ? 'amber' : 'green');
        o4.subs = [{ text: over.length ? over.map(function (r) { return r.dim; }).join('、') : '全部在预算内', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'asset': {
        var rows9 = records(k);
        var original = sum(rows9, function (r) { return r.original || 0; });
        var dep = sum(rows9, function (r) { return r.dep || 0; });
        var o1 = kv('固定资产原值', money(original), '固', 'green');
        o1.subs = [{ text: rows9.length + ' 项资产记录', tone: 'flat' }];
        out.push(o1);
        var o2 = kv('累计折旧', money(dep), '支', 'amber');
        o2.subs = [{ text: '折旧率 ' + (original ? pct(dep / original) : '—'), tone: 'flat' }];
        out.push(o2);
        var net = original - dep;
        var o3 = kv('资产净值', money(net), '利', 'blue');
        o3.subs = [{ text: '净值率 ' + (original ? pct(net / original) : '—'), tone: 'flat' }];
        out.push(o3);
        var added = sum(monthly(k, month).filter(function (r) { return (r.original || 0) > 0; }), function (r) { return r.original; });
        var o4 = kv('本月新增', money(added), '资', 'purple');
        o4.subs = [{ text: added ? '已入账' : '本月无新增', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'tax': {
        // v66：先看发票算出来的增值税申报口径（销项 − 进项），再谈手工税单
        var vs0 = vatSummary(month);
        if (vs0.hasInvoice) {
          // v69：进项大于销项时是「留抵」，不是 0 也不是负数 —— 要说清下个月还能抵
          var vatNeg = vs0.payable < -0.005;
          var ov = kv('本月应交增值税', money(vatNeg ? 0 : vs0.payable), '票', vatNeg ? 'green' : (vs0.payable > 0.005 ? 'amber' : 'green'));
          ov.subs = [
            { text: '销项 ' + money(vs0.outTax) + ' − 进项 ' + money(vs0.inTax) + (vs0.inPending > 0.005 ? '（另有待认证 ' + money(vs0.inPending) + ' 未抵）' : ''), tone: 'flat' },
            { text: vatNeg ? ('进项大于销项，留抵 ' + money(-vs0.payable) + '，下月继续抵')
                          : (vs0.payable <= 0.005 ? '进项够抵，本月不用交' : ('还要交 ' + money(vs0.unpaid))),
              tone: (vatNeg || vs0.payable <= 0.005) ? 'up' : 'down' }
          ];
          out.push(ov);
          // v68：附加税费（增值税 × 12%）以前完全不算，老板以为交完增值税就完了
          var osur = kv('附加税费参考', money(vs0.surtax), '附', 'amber');
          osur.subs = [
            { text: '按应交增值税 × ' + Math.round(vs0.surtaxRate * 100) + '%（城建税 ' + (Math.round(cityTaxRate() * 1000) / 10) + '% + 教育费附加 3% + 地方教育附加 2%' + (surtaxHalfOn() ? '，已按六税两费减半' : '') + '）', tone: 'flat' },
            { text: vs0.payable > 0.005 ? '跟着增值税一起申报，别只交增值税' : '本月无应交增值税，通常也不用交附加', tone: 'flat' }
          ];
          out.push(osur);
        }
        // v69：季度所得税参考 —— 以前 tax 模块只能手录，老板问「这个季度要交多少所得税」没人答得上
        var cit0 = citHint(month);
        if (cit0.hasProfit || cit0.paid > 0.005) {
          var ocit = kv('本季所得税参考', money(cit0.tax), '税', cit0.unpaid > 0.005 ? 'amber' : 'green');
          ocit.subs = [
            { text: cit0.quarter + ' 利润 ' + money(cit0.profit) + ' × ' + pct(cit0.rate, 0) + '（小微默认 5%）', tone: 'flat' },
            { text: cit0.paid > 0.005 ? ('已缴 ' + money(cit0.paid) + (cit0.unpaid > 0.005 ? '，还差 ' + money(cit0.unpaid) : '，已缴清')) : '还没计提所得税，可一键生成税单',
              tone: cit0.unpaid > 0.005 ? 'down' : 'up' }
          ];
          out.push(ocit);
        }
        // v207：税单分两种 —— 计提（isRemit 空/计提）才是「本月应纳税额」，上缴（借应交税费、贷现金）
        // 只是把钱交了，不是又产生一笔税。以前 total(k) 不区分：1 月计提 3,792、2 月上缴 3,792，
        // 2 月的「本月应纳税额」和「已缴纳」都多一倍，缴清率还能超过 100%。
        function taxAcc(kk, mm) {
          var acc = 0, pay = 0;
          monthly(kk, mm).forEach(function (r) {
            if (!live(r) || r.status === '已作废') return;
            if (String(r.isRemit || '') === '上缴') {
              var pa = (r.taxAmt != null && r.taxAmt !== '') ? +r.taxAmt : +r.amount;
              if (isFinite(pa)) pay += Math.abs(pa);
              return;
            }
            acc += (+r.amount || 0);   // 带符号：进项税是负数，抵扣要冲减应纳税额
            pay += Math.abs(+r.paid || 0);
          });
          return { acc: r2(acc), pay: r2(pay) };
        }
        var tm = taxAcc(k, month);
        var tmPrev = taxAcc(k, prevMonth(month)), tmYoy = taxAcc(k, sameMonthLastYear(month));
        var o1t = kv('本月应纳税额', money(tm.acc), '税', 'green');
        o1t.subs = [subLine('环比', change(tm.acc, tmPrev.acc).pct, change(tm.acc, tmPrev.acc).dir),
          subLine('同比', change(tm.acc, tmYoy.acc).pct, change(tm.acc, tmYoy.acc).dir)];
        out.push(o1t);
        var paid = tm.pay;
        var o2 = kv('已缴纳', money(paid), '收', 'blue');
        o2.subs = [{ text: '本月实缴（含上月税单）' + (tm.acc ? '，本月计提 ' + money(tm.acc) : ''), tone: 'flat' }];
        out.push(o2);
        // 待缴纳改成「截至本月末的应交税费余额」——原来的「本月计提 − 本月实缴」会出负数
        // （本月交的是上月的税，本月计提的税下月才交）。
        var arrear = taxPayableOf(month);
        var o3 = kv('待缴纳', money(arrear), '支', arrear > 0 ? 'amber' : 'green');
        o3.subs = [{ text: arrear > 0 ? '截至本月应交税费余额（含以前月份）' : '已缴清', tone: arrear > 0 ? 'down' : 'up' }];
        out.push(o3);
        var ytdTax = 0, ytdIncome = 0;
        MONTHS.forEach(function (m) {
          if (mYear(m) === mYear(month) && mIdx(m) <= mIdx(month)) {
            ytdTax += taxAcc(k, m).acc; ytdIncome += total('income', m);
          }
        });
        var burden = ytdIncome ? ytdTax / ytdIncome : 0;
        var o4 = kv('综合税负率', pct(burden), '利', 'purple');
        o4.subs = [{ text: '本年累计 ' + money(ytdTax), tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'invoice': {
        var rows11 = monthly(k, month);
        // v66：进项票不能混进「开票」口径。原来不区分方向，一张进项票会被算成本月开票、
        // 它的税额也会被算成销项税额 —— 销项/进项一抵消，税额卡就直接看错。
        var outRows = rows11.filter(function (r) { return invoiceDir(r) === 'out'; });
        var inRows = rows11.filter(function (r) { return invoiceDir(r) === 'in'; });
        // v67：发票只做票的台账，口径统一按票面 amount（不再读 invoiced），
        // 「待开票」这个概念随回写引擎一起消失。
        var invAmt = sum(outRows, function (r) { return r.amount || 0; });
        var o1 = kv('本月销项票面', money(invAmt), '票', 'green');
        o1.subs = [{ text: outRows.length + ' 张销项票' + (inRows.length ? ' · 进项 ' + inRows.length + ' 张' : ''), tone: 'flat' }];
        out.push(o1);
        var inAmt = sum(inRows, function (r) { return r.amount || 0; });
        var o2 = kv('本月进项票面', money(inAmt), '支', 'blue');
        var inPend = inRows.filter(function (r) { return invoiceVerified(r) === 'pending'; });
        o2.subs = [{ text: inRows.length ? (inRows.length + ' 张进项票' + (inPend.length ? ' · 待认证 ' + inPend.length + ' 张' : '')) : '本月未收进项票', tone: 'flat' }];
        out.push(o2);
        var taxAmt = sum(outRows, function (r) { return r.taxAmt || 0; });
        var o3 = kv('销项税额', money(taxAmt), '利', 'blue');
        var inTaxNow = sum(inRows, function (r) { return r.taxAmt || 0; });
        o3.subs = [{ text: '平均税率 ' + (invAmt ? pct(taxAmt / invAmt) : '—') + (inTaxNow ? ' · 进项 ' + money(inTaxNow) : ''), tone: 'flat' }];
        out.push(o3);
        var voided = rows11.filter(function (r) { return r.status === '已作废'; });
        // v69：红字票（负数）以前不算进「红冲」，只在作废里数，红冲了看不出
        var reds = rows11.filter(function (r) { return r.status !== '已作废' && ((+r.amount || 0) < 0 || (+r.taxAmt || 0) < 0); });
        var o4 = kv('作废 / 红冲', (voided.length + reds.length) + ' 张', '资', (voided.length + reds.length) ? 'amber' : 'green');
        o4.subs = [{ text: voided.length || reds.length ? ('作废 ' + voided.length + ' 张 · 红冲 ' + reds.length + ' 张，需复核') : '本月无异常', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'verify': {
        var rows12 = monthly(k, month);
        var cert = sum(rows12, amountOf);
        var o1 = kv('本月认证金额', money(cert), '抵', 'green');
        o1.subs = [{ text: rows12.length + ' 张进项票', tone: 'flat' }];
        out.push(o1);
        var ded = sum(rows12, function (r) { return r.deductible || 0; });
        var o2 = kv('可抵扣税额', money(ded), '收', 'blue');
        o2.subs = [{ text: '抵扣率 ' + (cert ? pct(ded / cert) : '—'), tone: 'flat' }];
        out.push(o2);
        var ver = sum(rows12, function (r) { return r.verified || 0; });
        var o3 = kv('已抵扣税额', money(ver), '利', 'purple');
        o3.subs = [{ text: '抵扣进度 ' + (ded ? pct(ver / ded) : '—'), tone: 'flat' }];
        out.push(o3);
        var wait = ded - ver;
        var o4 = kv('待认证税额', money(wait), '资', 'amber');
        o4.subs = [{ text: rows12.filter(function (r) { return !r.verified; }).length + ' 张待处理', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'cost': {
        out.push(withMom('cost', '本月归集成本', '成', 'green'));
        var rows13 = monthly(k, month);
        var alloc = sum(rows13, function (r) { return r.allocated || 0; });
        var o2 = kv('已完成分摊', money(alloc), '支', 'blue');
        o2.subs = [{ text: '完成率 ' + (total(k, month) ? pct(alloc / total(k, month)) : '—'), tone: 'flat' }];
        out.push(o2);
        var wait2 = total(k, month) - alloc;
        var o3 = kv('待分摊金额', money(wait2), '利', 'amber');
        o3.subs = [{ text: rows13.length + ' 个成本池', tone: 'flat' }];
        out.push(o3);
        var qty = sum(rows13, function (r) { return r.qty || 0; });
        var unit = qty ? total(k, month) / qty : 0;
        var o4 = kv('单位成本', money(unit, 2), '资', 'purple');
        o4.subs = [{ text: '业务量 ' + num(qty) + ' 件', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'payroll': {
        out.push(withMom('payroll', '工资总额', '薪', 'green'));
        var rows14 = monthly(k, month);
        var heads = sum(rows14, function (r) { return r.headcount || 0; });
        var o2 = kv('计薪人数', num(heads) + ' 人', '收', 'blue');
        o2.subs = [{ text: rows14.length + ' 个部门', tone: 'flat' }];
        out.push(o2);
        var avg = heads ? total(k, month) / heads : 0;
        var o3 = kv('人均薪酬', money(avg), '利', 'purple');
        o3.subs = [{ text: '较上月 ' + signed(change(avg, (function () {
          var pr = monthly(k, prevMonth(month));
          var ph = sum(pr, function (r) { return r.headcount || 0; });
          return ph ? sum(pr, amountOf) / ph : 0;
        })()).pct * 100, 1) + '%', tone: 'flat' }];
        out.push(o3);
        var unpaid = sum(rows14, function (r) { return Math.max(0, (r.amount || 0) - (r.paidAmt || 0)); });
        var o4 = kv('待发放金额', money(unpaid), '资', unpaid ? 'amber' : 'green');
        o4.subs = [{ text: unpaid ? '存在待发放记录' : '已完成发放', tone: unpaid ? 'down' : 'up' }];
        out.push(o4);
        return out;
      }

      case 'bankrec': {
        var bank = balanceOf('bank', month);
        var o1 = kv('银行账户余额', money(bank), '账', 'green');
        var accUsed = {};
        records('fund').forEach(function (r) { accUsed[r.account || '基本户'] = 1; });
        var accN2 = Object.keys(accUsed).length;
        o1.subs = [{ text: accN2 ? accN2 + ' 个账户有流水' : '还没有流水', tone: 'flat' }];
        out.push(o1);
        var book = bank - db.meta.bookDiff;
        var o2 = kv('账面账户余额', money(book), '支', 'blue');
        o2.subs = [{ text: '差异 ' + money(db.meta.bookDiff), tone: 'flat' }];
        out.push(o2);
        var rows15 = monthly(k, month);
        var doneRows = rows15.filter(function (r) { return r.status === '已完成'; });
        var flowAll = sum(rows15, function (r) { return r.flows || 0; });
        var flowDone = sum(doneRows, function (r) { return r.flows || 0; });
        var o3 = kv('已核对流水', num(flowDone) + ' 笔', '利', 'purple');
        o3.subs = [{ text: '核对率 ' + (flowAll ? pct(flowDone / flowAll) : '—') + ' · 共 ' + num(flowAll) + ' 笔', tone: 'flat' }];
        out.push(o3);
        var open = rows15.filter(function (r) { return r.status !== '已完成'; }).length;
        var o4 = kv('未达账项', open + ' 笔', '资', open ? 'amber' : 'green');
        o4.subs = [{ text: open ? '待核对调整' : '本月已核对', tone: 'flat' }];
        out.push(o4);
        return out;
      }
    }
    return out;
  }
