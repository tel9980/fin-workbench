  /* ---------------- 三大财务报表 ---------------- */
  function rptVal(v) {
    if (v === '' || v == null) return '';
    if (typeof v === 'string' && v.charAt(0) === '-') {
      var n = +String(v).slice(1).replace(/,/g, '');
      return isNaN(n) ? esc(v) : '-' + moneyFmt(n);
    }
    var x = +String(v).replace(/,/g, '');
    return isNaN(x) ? esc(v) : moneyFmt(x);
  }
  function reportTable(rows, cols) {
    var h = '<table class="rpt"><tbody>';
    rows.forEach(function (r) {
      var cls = [r.total ? 'rpt-total' : '', r.aux ? 'rpt-aux' : '', r.drill ? 'rpt-drill' : ''].filter(Boolean).join(' ');
      h += '<tr' + (cls ? ' class="' + cls + '"' : '') +
        (r.drill ? ' data-drill="' + esc(r.drill) + '"' : '') + '>' +
        '<td class="rpt-label" style="padding-left:' + (8 + (r.level || 0) * 16) + 'px">' + esc(r.label) +
        (r.drill ? '<span class="rpt-go" aria-hidden="true">›</span>' : '') + '</td>' +
        '<td class="rpt-num' + (r.strong ? ' strong' : '') + '">' + rptVal(r.value) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  /* v199：报表溯源 —— 点一行，看这个数是哪几笔凑出来的。
     顺手把「列出来的合计」跟「报表数」比一次：对不上就红字明说，不让它悄悄过去。 */
  function openReportDrill(from, to, key) {
    var d = FB.reportDrill(from, to, key);
    if (!d) { toast('这一行没有可追溯的明细', 'warn'); return; }
    var h = '<div class="rpt-head"><h3>' + esc(d.label) + '</h3><span>' +
      esc(U.mLabel(d.from) + (d.from === d.to ? '' : ' — ' + U.mLabel(d.to))) + '</span></div>';
    h += '<div class="op-top ' + (d.ok ? 'op-ok' : 'op-bad') + '">' +
      '<div class="op-t-label">报表数 ' + moneyFmt(d.value) + '　·　列出来的合计 ' + moneyFmt(d.sum) +
      '　·　' + d.count + ' 笔</div>' +
      '<div class="op-t-verdict">' + (d.ok
        ? '对得上，构成就是下面这些单据。'
        : '对不上：差了 ' + moneyFmt(d.sum - d.value) + '。这说明这一行的口径和明细没接上 —— 这是要修的 bug，请把这张截图发我。') +
      '</div></div>';
    if (d.note) h += '<div class="hint" style="margin:6px 0 10px">' + esc(d.note) + '</div>';
    if (!d.rows.length) {
      h += '<div class="empty">这一行本期没有单据 —— 金额是 0 是因为确实没发生，不是漏算。</div>';
    } else {
      h += '<table class="tbl"><thead><tr><th>日期</th><th>事项</th><th>对象</th><th style="text-align:right">金额</th></tr></thead><tbody>';
      d.rows.forEach(function (x) {
        h += '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.title || '') +
          (x.note ? '<div class="dim">' + esc(x.note) + '</div>' : '') + '</td>' +
          '<td>' + esc(x.party || '') + '</td>' +
          '<td style="text-align:right;font-variant-numeric:tabular-nums">' + moneyFmt(x.amount) + '</td></tr>';
      });
      h += '</tbody></table>';
    }
    modal({
      eyebrow: '报表溯源', title: d.label,
      sub: '这一行的每一笔；合计与报表数已自动核对',
      size: 'wide', body: h,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  // 打印专用：把内容塞进 body 下的 #printArea，配合 CSS 只印它
  function printArea(html, footOverride) {
    var d = document.getElementById('printArea');
    if (!d) { d = document.createElement('div'); d.id = 'printArea'; document.body.appendChild(d); }
    // v18：每页页脚落款 —— 散页后还知道这是哪套账、哪个月的、什么时候打的
    var bk = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var foot = '<div class="print-foot">' + esc(bk) + ' · ' + esc(U.mLabel(ST.month)) + ' · 打印于 ' +
      new Date().toLocaleString('zh-CN', { hour12: false }) + '</div>';
    d.innerHTML = html + (footOverride == null ? foot : footOverride);
    document.body.classList.add('printing');
    window.print();
    setTimeout(function () { document.body.classList.remove('printing'); }, 400);
  }

  // P1（v25）：打印「本页」—— 只印当前模块当前的筛选结果，而不是整个工作台。
  // 原来 case 'print' 直接调 window.print()，没有填 #printArea，把侧栏、工具栏、图全打出来了。
  function printCurrentPage() {
    if (ST.mod === 'overview') { toast('总览页没有表格，请到具体模块再打印', 'warn'); return; }
    var fs = FB.visibleFields(ST.mod);
    var rows = filteredRows();
    if (!rows.length) { toast('当前没有可打印的记录', 'warn'); return; }
    var M = MOD[ST.mod] || {};
    var title = (M.name || ST.mod) + '明细表';
    var subBits = [U.mLabel(ST.month)];
    if (ST.q) subBits.push('筛选：' + ST.q);
    subBits.push('共 ' + rows.length + ' 条');
    var bkName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var stampStr = new Date().toLocaleString('zh-CN', { hour12: false });
    var PER_PAGE = { a4: 26, letter: 28, a5: 18 }[ST.printSize] || 26;
    var pages = [];
    for (var i = 0; i < rows.length; i += PER_PAGE) pages.push(rows.slice(i, i + PER_PAGE));
    if (!pages.length) pages = [[]];
    var h = '';
    pages.forEach(function (pageRows, pi) {
      h += '<div class="pa-page">';
      h += '<h1>' + esc(title) + '</h1><p class="pa-sub">' + esc(subBits.join(' · ')) + '</p>';
      h += '<table class="pa-tbl"><thead><tr>' +
        fs.map(function (f) { return '<th' + (f.type === 'money' || f.type === 'number' ? ' class="pa-num"' : '') + '>' + esc(f.label) + '</th>'; }).join('') +
        '</tr></thead><tbody>';
      pageRows.forEach(function (r) {
        h += '<tr>' + fs.map(function (f) {
          var v = r[f.k];
          var txt;
          if (f.type === 'money') txt = moneyFmt(+v || 0);
          else if (f.type === 'number') txt = U.num(+v || 0);
          else if (f.type === 'percent') txt = (+v || 0) + '%';
          else txt = (v == null || v === '') ? '' : String(v);
          var isNum = f.type === 'money' || f.type === 'number' || f.type === 'percent';
          return '<td' + (isNum ? ' class="pa-num"' : '') + '>' + esc(txt) + '</td>';
        }).join('') + '</tr>';
      });
      h += '</tbody></table>';
      h += '<div class="print-foot pa-foot">' + esc(bkName) + ' · ' + esc(U.mLabel(ST.month)) +
        ' · 第 ' + (pi + 1) + ' 页 / 共 ' + pages.length + ' 页 · 打印于 ' + esc(stampStr) + '</div>';
      h += '</div>';
    });
    // 金额类合计：附在最后一页表格下方
    var moneyFs = fs.filter(function (f) { return f.type === 'money'; });
    if (moneyFs.length) {
      var tot = '<p class="pa-chk">合计（本页筛选 ' + rows.length + ' 条）：' + moneyFs.map(function (f) {
        var t = 0;
        rows.forEach(function (r) { t += +r[f.k] || 0; });
        return esc(f.label) + ' ' + moneyFmt(t);
      }).join(' · ') + '</p>';
      h = h.replace(/<\/table>(<div class="print-foot pa-foot">[\s\S]*?)<\/div><\/div>$/, '</table>' + '<DIVTOT>' + '$1</div></div>');
      h = h.replace('<DIVTOT>', tot);
    }
    printArea(h, '');
  }

  // ================= v11：报表期间（本月 / 本季 / 本年累计 / 上年同期） =================
  function rptPeriod(key) {
    var m = ST.month;
    if (key === 'quarter') {
      var q = FB.quarterRange(m);
      return { key: key, mode: 'quarter', from: q.from, to: q.to, name: q.name, label: U.mLabel(q.from) + ' — ' + U.mLabel(q.to) };
    }
    if (key === 'ytd') {
      var y = FB.ytdRange(m);
      return { key: key, mode: 'year', from: y.from, to: y.to, name: '本年累计', label: U.mLabel(y.to).slice(0, 4) + ' 年 1–' + (+m.slice(5)) + ' 月累计' };
    }
    if (key === 'last') {
      var ly = FB.sameMonthLastYear(m);
      var lyM = String(ly || '').slice(0, 7) || String((+m.slice(0, 4) - 1)) + m.slice(4);
      var p2 = FB.periodOf(m, 'month');
      var prevY = String(+m.slice(0, 4) - 1) + m.slice(4);
      return { key: key, mode: 'month', from: prevY, to: prevY, name: '上年同期', label: U.mLabel(prevY) + '（上年同期）' };
    }
    return { key: 'month', mode: 'month', from: m, to: m, name: '本月', label: U.mLabel(m) };
  }
  // 按期间取三大报表数据（资产负债表取期末，现金流量表走区间）
  function reportData(p) {
    var is;
    if (p.from === p.to) {
      is = FB.incomeStatement(p.from);
    } else {
      is = FB.incomeStatementRange(p.from, p.to);
    }
    is.label = p.label;
    var bs = FB.balanceSheetRange(p.from, p.to);
    bs.label = (bs.asOf === p.to ? U.mLabel(p.to) : U.mLabel(bs.asOf)) + ' 期末';
    var cf = (p.from === p.to) ? FB.cashFlow(p.from) : FB.cashFlowRange(p.from, p.to);
    cf.label = p.label;
    return { is: is, bs: bs, cf: cf };
  }
  function rptFileTag(p) {
    if (p.key === 'quarter') return U.mLabel(p.to).slice(0, 4) + '年第' + (+p.to.slice(5) > 9 ? Math.ceil(+p.to.slice(5) / 3) : Math.ceil(+p.to.slice(5) / 3)) + '季度';
    if (p.key === 'ytd') return U.mLabel(p.to).slice(0, 4) + '年1-' + (+p.to.slice(5)) + '月累计';
    if (p.key === 'last') return U.mLabel(p.from).slice(0, 4) + '年' + (+p.from.slice(5)) + '月(上年同期)';
    return U.mLabel(p.to).slice(0, 4) + '年' + (+p.to.slice(5)) + '月';
  }
  // P1-3：三张表一起导成 Excel（一个工作簿三个工作表），v11 支持按期间导出
  function reportAoa(periodKey) {
    var p = rptPeriod(periodKey || 'month');
    var d = reportData(p);
    var is = d.is, bs = d.bs, cf = d.cf;
    function rowsOf(rs) { return rs.map(function (r) { return [r.label, typeof r.value === 'number' ? Math.round(r.value * 100) / 100 : (r.value || '')]; }); }
    var inc = [['利润表', p.label, '单位：元'], []].concat(rowsOf(is.rows))
      .concat([[], ['营业收入', is.rev], ['净利润', is.netProfit]]);
    var bal = [['资产负债表', bs.label, '单位：元'], []].concat([['资产', '']]).concat(rowsOf(bs.assets))
      .concat([[], ['负债及所有者权益', '']]).concat(rowsOf(bs.liabs)).concat(rowsOf(bs.equity))
      .concat([[], ['平衡校验', bs.balanced ? '资产 = 负债 + 所有者权益' : '未平衡']]);
    var cas = [['现金流量表', p.label, '单位：元'], []].concat(rowsOf(cf.rows))
      .concat([[], ['期初现金', cf.begin], ['本期净增加', cf.net], ['期末现金', cf.end]]);
    // v33：成本差异（三段 + 按物料 + 按部门）也进报表包，以前成本 tab 完全导不出去
    var cst3 = (p.from === p.to) ? FB.costStdCompare(p.to) : FB.costStdCompareRange(p.from, p.to);
    var cstM = (p.from === p.to) ? FB.costByMaterial(p.to) : FB.costByMaterialRange(p.from, p.to);
    var cstP = (p.from === p.to) ? FB.costByParty(p.to) : FB.costByPartyRange(p.from, p.to);
    var cost = [['成本差异 · ' + p.label, '单位：元'], []];
    cost.push(['一、按成本性质']);
    cost.push(['成本性质', '实际成本', '标准成本', '差异', '幅度']);
    cst3.rows.forEach(function (r) {
      var v = (r.std == null) ? '' : Math.round((r.actual - r.std) * 100) / 100;
      var pc = (r.std == null || !r.std) ? '' : Math.round((r.actual - r.std) / Math.abs(r.std) * 1000) / 10 + '%';
      cost.push([r.name, Math.round(r.actual * 100) / 100, r.std == null ? '未设标准' : Math.round(r.std * 100) / 100, v, pc]);
    });
    cost.push(['合计', Math.round(cst3.actual * 100) / 100, cst3.standard == null ? '—' : Math.round(cst3.standard * 100) / 100,
      cst3.variance == null ? '—' : Math.round(cst3.variance * 100) / 100, '']);
    cost.push([], ['二、按物料（哪种料超支最多）']);
    cost.push(['物料', '实际用量', '标准用量', '实际金额', '标准金额', '差异', '价格差异', '用量差异']);
    cstM.groups.forEach(function (g) {
      cost.push([g.name, g.qty, g.stdQty || '', Math.round(g.amount * 100) / 100,
        g.standard == null ? '未设标准' : Math.round(g.standard * 100) / 100,
        g.variance == null ? '' : Math.round(g.variance * 100) / 100,
        g.priceVar == null ? '' : Math.round(g.priceVar * 100) / 100,
        g.qtyVar == null ? '' : Math.round(g.qtyVar * 100) / 100]);
    });
    cost.push(['合计', '', '', Math.round(cstM.amount * 100) / 100, cstM.standard == null ? '—' : Math.round(cstM.standard * 100) / 100,
      cstM.variance == null ? '—' : Math.round(cstM.variance * 100) / 100, '', '']);
    cost.push([], ['三、按部门（承担主体）']);
    cost.push(['部门', '成本金额', '占比', '标准成本', '差异']);
    cstP.parties.forEach(function (x) {
      cost.push([x.name, Math.round(x.amount * 100) / 100, Math.round(x.share * 1000) / 10 + '%',
        x.standard == null ? '未设标准' : Math.round(x.standard * 100) / 100,
        x.variance == null ? '' : Math.round(x.variance * 100) / 100]);
    });
    cost.push(['合计', Math.round(cstP.amount * 100) / 100, '100%', '', cstP.variance == null ? '—' : Math.round(cstP.variance * 100) / 100]);
    // v34：责任预算（部门预算 vs 部门实际）
    var obp = (p.from === p.to) ? FB.ownerBudget(p.to) : FB.ownerBudgetRange(p.from, p.to);
    var obRows = [['责任预算 · ' + p.label, '单位：元'], [],
      ['责任部门', '预算', '预算口径实际', '执行率', '差额（超支为正）', '部门成本', '部门费用', '预算科目']];
    obp.list.forEach(function (x) {
      obRows.push([x.name, Math.round(x.budget * 100) / 100, Math.round(x.actual * 100) / 100,
        x.rate == null ? '—' : Math.round(x.rate * 1000) / 10 + '%',
        x.gap == null ? '—' : Math.round(x.gap * 100) / 100,
        Math.round(x.cost * 100) / 100, Math.round(x.expense * 100) / 100,
        (x.items || []).join('、')]);
    });
    obRows.push(['合计', Math.round(obp.totalBudget * 100) / 100, Math.round(obp.totalActual * 100) / 100,
      obp.rate == null ? '—' : Math.round(obp.rate * 1000) / 10 + '%',
      Math.round((obp.totalActual - obp.totalBudget) * 100) / 100,
      Math.round(obp.totalCost * 100) / 100, Math.round(obp.totalExpense * 100) / 100, '']);
    obRows.push([], ['说明：预算口径实际跟着各预算项的取数方式（销售→营业收入 / 管理→管理费用 / 资本→新增固定资产）；部门成本与部门费用按业务对象归集，两列合计天然不相等。']);
    // v38：超支预警 —— 月报包的第一眼就该看到「哪里超了」，而不是自己翻责任预算表找
    var alr = (p.from === p.to) ? FB.budgetAlert(p.to) : FB.budgetAlertRange(p.from, p.to);
    var alertRows = [['超支预警 · ' + p.label, '单位：元'], []];
    alertRows.push(['一、整体']);
    alertRows.push(['预算项', '超支项', '整体执行率', '预算合计', '实际发生合计']);
    alertRows.push([alr.count, alr.overCount, alr.rate == null ? '—' : Math.round(alr.rate * 1000) / 10 + '%',
      Math.round((alr.totalBudget || 0) * 100) / 100, Math.round((alr.totalActual || 0) * 100) / 100]);
    var srcTxt = function (x) { return x.actualSource === 'auto' ? '自动取数' : (x.auto ? '自动取数' : '手填'); };
    alertRows.push([]);
    alertRows.push(['二、超支的预算项（按执行率倒序）']);
    alertRows.push(['责任部门', '预算科目', '预算', '实际发生', '执行率', '超出金额', '取数方式']);
    if (alr.over.length) {
      alr.over.forEach(function (x) {
        alertRows.push([x.owner || '未指定部门', x.title || x.dim || '', Math.round((x.budget || 0) * 100) / 100,
          Math.round((x.actual || 0) * 100) / 100, Math.round((x.rate || 0) * 1000) / 10 + '%',
          Math.round(((x.actual || 0) - (x.budget || 0)) * 100) / 100, srcTxt(x)]);
      });
    } else {
      alertRows.push(['（这个期间没有超支的预算项）']);
    }
    var near = alr.list.filter(function (x) { return !x.over && x.rate != null && x.rate >= 0.9; });
    alertRows.push([]);
    alertRows.push(['三、接近超支（执行率 90% 以上、还没超）']);
    alertRows.push(['责任部门', '预算科目', '预算', '实际发生', '执行率', '还剩多少', '取数方式']);
    if (near.length) {
      near.forEach(function (x) {
        alertRows.push([x.owner || '未指定部门', x.title || x.dim || '', Math.round((x.budget || 0) * 100) / 100,
          Math.round((x.actual || 0) * 100) / 100, Math.round((x.rate || 0) * 1000) / 10 + '%',
          Math.round(((x.budget || 0) - (x.actual || 0)) * 100) / 100, srcTxt(x)]);
      });
    } else {
      alertRows.push(['（没有执行率 90% 以上但还没超的预算项）']);
    }
    alertRows.push([]);
    alertRows.push(['说明：取数方式「自动取数」= 跟着业务模块自动算（销售/收入→营业收入、管理/行政→管理费用、研发/技术→研发费用、销售费用→销售费用、资本/投资/设备→当月新增固定资产原值、标准成本/成本→当月归集成本）；「手填」= 记录里手工填的实际发生额。']);
    alertRows.push(['执行率超过 100% 记为超支；季度/年度的预算基数 = 月度预算 × 期间自然月数。']);
    // v39：一页纸经营摘要作为月报包第一张表 —— 老板打开先看这一张
    var one = FB.onePager(p.to);
    var sumRows = [['经营摘要 · ' + p.label, '单位：元'], [],
      ['账套', one.bookName],
      ['期间', p.label + (p.from !== p.to ? '（摘要按期间末月 ' + U.mLabel(p.to) + ' 单月口径）' : '')],
      ['总体判断', one.worst === 'bad' ? '有需要马上处理的问题' : (one.worst === 'warn' ? '有需要关注的地方' : '本月没有明显异常')],
      [], ['指标', '数值', '说明']];
    one.items.forEach(function (it) {
      sumRows.push([it.label, it.value == null ? '—' : it.value, it.sub]);
    });
    sumRows.push([], ['需要你决定的事']);
    if (one.verdicts.length) {
      one.verdicts.forEach(function (v2, i2) { sumRows.push([(i2 + 1) + '.', v2.text]); });
    } else {
      sumRows.push(['', '本月没有需要特别说明的问题。']);
    }
    sumRows.push([]);
    // v118：月报包也要留一份「一段话」—— 存档时只有表格，事后没人说得清当月结论是什么。
    // 文本与「发给老板的一段话」完全同源（digestText），不是另写一份。
    var dg = FB.packDigestRows(p.to);
    sumRows.push([]);
    dg.rows.forEach(function (r) { sumRows.push(r); });
    sumRows.push(['说明：摘要里每个数都从既有口径算 —— 营业收入/净利润取利润表，现金取现金流量表，应收应付取未结清单据（逾期按约定回款日或开票日算，与账龄表同一口径），预算取责任预算，成本比标准取成本差异，勾稽取自动校验的 ' + reconTotal(p.to) + ' 项。']);
    // v44：钱在哪 —— 口袋 + 两个口径对照 + 差在哪（一起进月报包）
    var crr = FB.cashReality(p.to);
    var mny = [['钱在哪 · ' + crr.label, '单位：元'], [],
      ['一、两个口径对照'],
      ['项目', '账面（该收该付）', '现金（实收实付）', '差']];
    crr.two.forEach(function (t2) {
      mny.push([t2.name, Math.round(t2.accrual * 100) / 100, Math.round(t2.cash * 100) / 100,
        Math.round((t2.cash - t2.accrual) * 100) / 100]);
    });
    mny.push([], ['二、钱在几个口袋里（合计 = 资产合计）']);
    mny.push(['口袋', '金额', '占资产', '说明']);
    crr.pockets.forEach(function (x2) {
      mny.push([x2.name, Math.round(x2.amount * 100) / 100, x2.share + '%', x2.note || '']);
    });
    mny.push(['资产合计', Math.round(crr.totalAssets * 100) / 100, '100.0%', '']);
    mny.push([], ['三、这些钱不是都能动（还欠着别人）']);
    mny.push(['谁的钱', '金额', '说明']);
    crr.owes.forEach(function (x2) {
      mny.push([x2.name, Math.round(x2.amount * 100) / 100, x2.note || '']);
    });
    mny.push(['负债合计', Math.round(crr.totalLiab * 100) / 100, '净资产（所有者权益）' + (Math.round(crr.totalEquity * 100) / 100)]);
    if (crr.payrollPending > 0) mny.push(['（另外）本月计提未发工资', Math.round(crr.payrollPending * 100) / 100, '当期进费用、发下去才走现金，不在负债合计里']);
    mny.push([], ['四、为什么赚的和多的不是同一个数（四条线索，不是加总关系）']);
    crr.leads.forEach(function (x2) {
      mny.push([x2.name, Math.round(x2.amount * 100) / 100, x2.note || '']);
    });
    mny.push([], ['说明：口袋直接取资产负债表的资产侧，合计恒等于资产合计；两个口径里只有「净额」一行可以直接比较（账面是不含增值税、现金是含增值税，上面两行不能相加减出净额差）；四条线索各自解释差异，加起来不等于差额 —— 资金台账与业务单据是两套记录，没有一笔流水认领哪张单据的关系。']);
    return { summary: sumRows, money: mny, inc: inc, bal: bal, cas: cas, cost: cost, budget: obRows, alert: alertRows, alertData: alr,
      p: p, is: is, bs: bs, cf: cf, cost3: cst3, costM: cstM, costP: cstP, ob: obp, one: one, cashReal: crr };
  }
  function exportReports(periodKey) {
    try {
      var a = reportAoa(periodKey);
      // v92：三大报表也带封面和目录。会计一次性把这一个文件发出去，
      // 收件人不用问「这是几月的、单位是元还是万元」。
      var wb = stackBook({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: '三大报表', period: a.p.label,
        bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        count: null,
        note: '三张表口径：利润表按权责发生制，资产负债表取期末数，现金流量表按区间实收实付。金额单位：元。',
        sheets: [
          { name: '利润表', aoa: a.inc, desc: '本期收入、成本、费用与净利润', cols: [{ wch: 26 }, { wch: 16 }] },
          { name: '资产负债表', aoa: a.bal, desc: '期末资产、负债、所有者权益，含平衡校验', cols: [{ wch: 30 }, { wch: 16 }] },
          { name: '现金流量表', aoa: a.cas, desc: '本期经营/投资/筹资现金进出与期末余额', cols: [{ wch: 30 }, { wch: 16 }] }
        ]
      });
      writeXlsx(wb, '三大报表_' + rptFileTag(a.p) + '.xlsx');
      toast('已导出三大报表（' + a.p.label + '，封面 + 目录 + 3 张表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  /* v22 C-1：完整月报包 —— 三张表 + 本月明细 + 勾稽 + 折旧，一个工作簿 6 个 sheet，
     省得为了交给会计/老板来回导五次。 */
  function exportMonthPack(periodKey) {
    try {
      var a = reportAoa(periodKey);
      var p = a.p, m = p.to;
      // v92：先攒成数组，最后统一过 stackBook（封面 + 目录 + 数字格式 + 筛选）
      var S = [];
      // 1 经营摘要（v39：老板打开先看这一张）
      S.push({ name: '经营摘要', aoa: a.summary, desc: '本月结论、关键指标、需要你决定的事' });
      // 2 钱在哪（v44：赚的和多的差在哪）
      S.push({ name: '钱在哪', aoa: a.money, desc: '账面利润与现金增加的差异、钱分布在几个口袋' });
      S.push({ name: '利润表', aoa: a.inc, desc: '本期收入、成本、费用与净利润' });
      S.push({ name: '资产负债表', aoa: a.bal, desc: '期末资产、负债、所有者权益' });
      S.push({ name: '现金流量表', aoa: a.cas, desc: '本期现金进出与期末余额' });

      // 本月明细：每个模块一节，横向排列，只放关键列
      var det = [['本月明细 · ' + p.label], []];
      var mods = (FB.navList() || []).filter(function (x) { return x.k !== 'overview'; });
      mods.forEach(function (mod) {
        var recs = FB.monthly(mod.k, m);
        if (!recs.length) return;
        det.push(['【' + mod.name + '】' + recs.length + ' 条']);
        var fs2 = (FB.fields(mod.k) || []).filter(function (x) { return x.show; }).slice(0, 7);
        det.push(['日期', '事项'].concat(fs2.map(function (x) { return x.label; })));
        recs.forEach(function (r) {
          det.push([String(r.date || ''), r.title || ''].concat(fs2.map(function (x) {
            var v = r[x.k];
            return v == null ? '' : v;
          })));
        });
        det.push([]);
      });
      S.push({ name: '本月明细', aoa: det, desc: '各模块本月全部业务记录（关键列）' });

      // 5 勾稽
      var rc = FB.reconcileCached(m);
      var rk = [['勾稽校验 · ' + p.label], ['序号', '检查项', '结果', '应有', '实有', '差额', '说明', '处理建议']];
      (rc.items || []).forEach(function (c) {
        rk.push([c.no || '', c.name || '', c.ok ? '通过' : (c.kind === 'warn' ? '提示' : '不通过'),
          c.expect, c.actual, c.diff, String(c.hint || ''), String(c.fix || '')]);
      });
      rk.push([], ['汇总', '共 ' + (rc.total || 0) + ' 项，真核对 ' + ((rc.cross || []).length) + ' 项，不通过 ' + (rc.failedCross || 0) + ' 项，提示 ' + (rc.warnCount || 0) + ' 条']);
      S.push({ name: '勾稽校验', aoa: rk, desc: '账内自动核对 ' + (rc.total || 0) + ' 项的结果与处理建议' });

      // 6 折旧表
      var sch = FB.depreciationSchedule(m);
      var dp = [['固定资产折旧 · ' + p.label], ['资产', '类别', '原值', '年限', '月折旧', '本月计提', '累计折旧', '净值', '剩余月数', '状态', '处置日期']];
      var tot = { o: 0, m: 0, a: 0, net: 0 };
      (sch || []).forEach(function (x) {
        tot.o += +x.original || 0; tot.m += +x.plan || 0; tot.a += +x.acc || 0; tot.net += +x.net || 0;
        dp.push([x.name || '', x.category || '', x.original, x.life, x.monthly, x.plan, x.acc, x.net, x.remainMonths, x.state, x.disposedAt || '']);
      });
      if (sch && sch.length) dp.push([], ['合计', '', tot.o, '', '', tot.m, tot.a, tot.net]);
      S.push({ name: '固定资产折旧', aoa: dp, desc: '在册资产的原值、月折旧、累计折旧与净值' });

      // 7 成本差异（v33 新增：按性质 / 按物料 / 按部门）
      S.push({ name: '成本差异', aoa: a.cost, desc: '实际成本与标准成本对比：按性质 / 按物料 / 按部门' });

      // 8 责任预算（v34 新增：部门预算 vs 部门实际）
      S.push({ name: '责任预算', aoa: a.budget, desc: '各部门预算额度与实际发生对比' });

      // 9 超支预警（v38 新增：月报包第一眼看到哪里超了）
      S.push({ name: '超支预警', aoa: a.alert, desc: '超预算、逾期应收应付、库存告警等' });

      var wb = stackBook({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: '月度报表包', period: p.label,
        bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        count: null,
        note: '这套表是同一个月的账：经营摘要到超支预警口径一致，明细是原始记录。金额单位：元。',
        sheets: S
      });
      writeXlsx(wb, '月度报表包_' + rptFileTag(p) + '.xlsx');
      toast('已导出完整月报包（封面 + 目录 + 9 张数据表，共 11 个工作表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }

  function tblHTML(rs) {
    if (rs.length && rs[0]._cols) {
      // v33：多列打印（成本差异用）。row._cols 是已格式化的单元格文本数组
      var head = rs[0]._cols.map(function (c, i) { return '<th' + (i ? ' class="pa-num"' : '') + '>' + esc(c) + '</th>'; }).join('');
      var bodyR = rs.slice(1).map(function (r) {
        if (r._total) return '<tr class="pa-total">' + r._cols.map(function (c, i) { return '<td' + (i ? ' class="pa-num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>';
        return '<tr>' + r._cols.map(function (c, i) { return '<td' + (i ? ' class="pa-num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('');
      return '<table class="pa-tbl pa-multi"><thead><tr>' + head + '</tr></thead><tbody>' + bodyR + '</tbody></table>';
    }
    return '<table class="pa-tbl"><tbody>' + rs.map(function (r) {
      return '<tr><td>' + esc(r.label) + '</td><td class="pa-num">' +
        (typeof r.value === 'number' ? moneyFmt(r.value) : esc(r.value || '')) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  // v26：三大报表分页打印。原来一次塞进一页，靠 CSS 自然断页 ——
  // 页脚是 position:fixed，断页后要么压住内容，要么只在最后出现一次，也没有页码。
  /* v94：printReports(periodKey, { detail: true }) 会多打三张明细（收入 / 支出 / 资金收付），
     供「打印本月全套」一次出全套 —— 之前这个入口埋在报表弹窗里，且不带明细。 */
  function printReports(periodKey, opts) {
    var a = reportAoa(periodKey);
    var p = a.p, is = a.is, bs = a.bs, cf = a.cf;
    var CAP = 28;   // A4 竖排 14mm 边距 + 10pt 表格，一页放 28 行比较稳
    // 把每一节按 CAP 行切片；切片自带「（续）」标题，跨页时重新出现表头
    var blocks = [];
    function sliceBody(title, n, render) {
      var off = 0, first = true;
      if (!n) { blocks.push({ title: title, html: render(0, 0), units: 2 }); return; }
      while (off < n || first) {
        var take = Math.min(n - off, CAP);
        blocks.push({ title: title + (first ? '' : '（续）'), html: render(off, take), units: take + 2 });
        off += take; first = false;
        if (off >= n) break;
      }
    }
    function slice(title, rows, render) { sliceBody(title, rows.length, render); }
    // v39：打印第一页 = 经营摘要（老板只看第一页；后面才是三张表和明细）
    var one39 = a.one;
    if (one39) {
      var vt39 = function (it) {
        if (it.value == null) return '—';
        if (it.unit === 'money') return '¥' + U.num(it.value, 0);
        if (it.unit === 'pct') return it.value + '%';
        return String(it.value);
      };
      var h39 = '<div class="pa-one pa-' + one39.worst + '">' +
        '<div class="pa-one-verdict">' + esc(one39.verdicts.length ? one39.verdicts[0].text : '本月没有需要特别说明的问题。') + '</div>' +
        '<table class="pa-tbl pa-one-tbl"><tbody>';
      one39.items.forEach(function (it) {
        h39 += '<tr><th>' + esc(it.label) + '</th><td class="pa-num">' + esc(vt39(it)) + '</td><td class="pa-sub">' + esc(it.sub) + '</td></tr>';
      });
      h39 += '</tbody></table>';
      if (one39.verdicts.length > 1) {
        h39 += '<div class="pa-one-h">需要你决定的事</div><ol class="pa-one-ol">';
        one39.verdicts.forEach(function (v3) { h39 += '<li>' + esc(v3.text) + '</li>'; });
        h39 += '</ol>';
      }
      h39 += '<div class="pa-one-note">摘要口径：营业收入 / 净利润取利润表，现金取现金流量表，应收应付取未结清单据（逾期按约定回款日或开票日算），预算取责任预算，成本比标准取成本差异，勾稽取自动校验的 ' + reconTotal(p.to) + ' 项。</div></div>';
      blocks.push({ title: '经营摘要 · ' + p.label, html: h39, units: 22 });
    }
    // v44：钱在哪 —— 第二页（账面赚的 vs 卡里多的，以及钱在几个口袋里）
    var crp = a.cashReal;
    if (crp) {
      var mkRow = function (cells) { return { _cols: cells }; };
      var sgv = function (v) { return (v >= 0 ? '+' : '−') + '¥' + U.num(Math.abs(v), 0); };
      var mtw = [mkRow(['项目', '账面（该收该付）', '现金（实收实付）', '差'])];
      crp.two.forEach(function (t) {
        var dd = Math.round((t.cash - t.accrual) * 100) / 100;
        mtw.push(mkRow([t.name, '¥' + U.num(t.accrual, 0), '¥' + U.num(t.cash, 0), sgv(dd)]));
      });
      var mpk = [mkRow(['口袋', '金额', '占资产', '说明'])];
      crp.pockets.forEach(function (x) { mpk.push(mkRow([x.name, '¥' + U.num(x.amount, 0), U.num(x.share, 1) + '%', x.note || ''])); });
      mpk.push(mkRow(['资产合计', '¥' + U.num(crp.totalAssets, 0), '100.0%', '']));
      var mow = [mkRow(['还欠着谁', '金额', '说明'])];
      crp.owes.forEach(function (x) { mow.push(mkRow([x.name, '¥' + U.num(x.amount, 0), x.note || ''])); });
      mow.push(mkRow(['负债合计', '¥' + U.num(crp.totalLiab, 0), '净资产 ¥' + U.num(crp.totalEquity, 0)]));
      if (crp.payrollPending > 0) mow.push(mkRow(['（另外）本月计提未发工资', '¥' + U.num(crp.payrollPending, 0), '当期进费用、发下去才走现金，不在负债合计里']));
      var h44 = '<div class="pa-one-note" style="margin-bottom:6px"><b>这个月账面赚了 ¥' + U.num(crp.profit.netProfit, 0) +
        '，卡里 ' + (crp.cash.net >= 0 ? '多了' : '少了') + ' ¥' + U.num(Math.abs(crp.cash.net), 0) +
        '，差 ' + sgv(crp.gap) + '。</b></div>' +
        tblHTML(mtw) + '<div class="pa-one-h">钱在几个口袋里</div>' + tblHTML(mpk) +
        '<div class="pa-one-h">这些钱不是都能动</div>' + tblHTML(mow) +
        '<div class="pa-one-h">为什么赚的和多的不是同一个数</div><ol class="pa-one-ol">';
      crp.leads.forEach(function (x) { h44 += '<li><b>' + esc(x.name) + ' ¥' + U.num(x.amount, 0) + '</b> —— ' + esc(x.note) + '</li>'; });
      h44 += '</ol><div class="pa-one-note">两个口径里只有「净额」可以直接比（账面不含增值税、现金含增值税，上面两行不能相加减出净额差）；四条线索各自解释差异，加起来不等于差额 —— 资金台账与业务单据是两套记录，没有一笔流水认领哪张单据的关系。本月还有 ' + crp.pendingCount + ' 项折旧没提（合计 ¥' + U.num(crp.pendingDep, 0) + '），提了利润会变小、现金不变。</div>';
      blocks.push({ title: '钱在哪 · ' + crp.label, html: h44, units: 26 });
    }
    slice('利润表', is.rows, function (off, take) {
      return tblHTML(is.rows.slice(off, off + take));
    });
    // v38：超支预警（月报第一页就该看到哪里超了）
    var alr2 = a.alertData;
    if (alr2 && alr2.list && alr2.list.length) {
      var alRows = [{ _cols: ['责任部门', '预算科目', '预算', '实际发生', '执行率', '超出金额'] }].concat(alr2.over.map(function (x) {
        return { _cols: [x.owner || '未指定部门', x.title || x.dim || '', moneyFmt(x.budget || 0), moneyFmt(x.actual || 0),
          U.num((x.rate || 0) * 100, 1) + '%', '+' + moneyFmt((x.actual || 0) - (x.budget || 0))] };
      }));
      if (!alr2.over.length) alRows.push({ _cols: ['（这个期间没有超支的预算项）', '', '', '', '', ''] });
      var near2 = alr2.list.filter(function (x) { return !x.over && x.rate != null && x.rate >= 0.9; });
      if (near2.length) {
        alRows.push({ _cols: ['接近超支（90% 以上）', '', '', '', '', ''] });
        near2.forEach(function (x) {
          alRows.push({ _cols: [x.owner || '未指定部门', x.title || x.dim || '', moneyFmt(x.budget || 0), moneyFmt(x.actual || 0),
            U.num((x.rate || 0) * 100, 1) + '%', '还剩 ' + moneyFmt((x.budget || 0) - (x.actual || 0))] });
        });
      }
      alRows.push({ _total: 1, _cols: ['合计', alr2.count + ' 个预算项 · 超支 ' + alr2.overCount + ' 个',
        moneyFmt(alr2.totalBudget || 0), moneyFmt(alr2.totalActual || 0),
        alr2.rate == null ? '—' : U.num(alr2.rate * 100, 1) + '%', ''] });
      slice('超支预警 · 预算执行偏差', alRows, function (off, take) {
        return tblHTML(alRows.slice(off, off + take));
      });
    }
    var bsRight = bs.liabs.concat(bs.equity);
    // 左右两栏行数不一样（左 6 行、右 10 行很常见），切片必须按「较长那栏」走，
    // 否则短栏会把长栏尾巴截掉 —— 之前就漏过「未分配利润 / 平衡差额」。
    var bsDepth = Math.max(bs.assets.length, bsRight.length);
    sliceBody('资产负债表（' + bs.label + '）', bsDepth, function (off, take) {
      return '<div class="pa-two"><div>' + tblHTML(bs.assets.slice(off, off + take)) +
        '</div><div>' + tblHTML(bsRight.slice(off, off + take)) + '</div></div>';
    });
    slice('现金流量表', cf.rows, function (off, take) {
      return tblHTML(cf.rows.slice(off, off + take));
    });
    // v33：成本差异（按性质 / 按物料 / 按部门）—— 以前成本 tab 打不出来
    var c3 = a.cost3, cM = a.costM, cP = a.costP;
    if (c3.actual > 0) {
    var costNatureRows = [{ _cols: ['成本性质', '实际成本', '标准成本', '差异'] }].concat(c3.rows.map(function (r) {
      var v = (r.std == null) ? '—' : moneyFmt(r.actual - r.std);
      return { _cols: [r.name, moneyFmt(r.actual), r.std == null ? '未设标准' : moneyFmt(r.std), v] };
    })).concat([{ _total: 1, _cols: ['合计', moneyFmt(c3.actual), c3.standard == null ? '—' : moneyFmt(c3.standard), c3.variance == null ? '—' : moneyFmt(c3.variance)] }]);
    slice('成本差异 · 按成本性质', costNatureRows, function (off, take) {
      return tblHTML(costNatureRows.slice(off, off + take));
    });
    if (cM.groups.length) {
      var costMatRows = [{ _cols: ['物料', '实际金额', '标准金额', '差异', '价格差异', '用量差异'] }].concat(cM.groups.map(function (g) {
        return { _cols: [g.name, moneyFmt(g.amount), g.standard == null ? '未设标准' : moneyFmt(g.standard),
          g.variance == null ? '—' : moneyFmt(g.variance), g.priceVar == null ? '—' : moneyFmt(g.priceVar), g.qtyVar == null ? '—' : moneyFmt(g.qtyVar)] };
      })).concat([{ _total: 1, _cols: ['合计', moneyFmt(cM.amount), cM.standard == null ? '—' : moneyFmt(cM.standard), cM.variance == null ? '—' : moneyFmt(cM.variance), '', ''] }]);
      slice('成本差异 · 按物料', costMatRows, function (off, take) {
        return tblHTML(costMatRows.slice(off, off + take));
      });
    }
    if (cP.parties.length) {
      var costPartyRows = [{ _cols: ['部门（承担主体）', '成本金额', '占比', '标准成本', '差异'] }].concat(cP.parties.map(function (x) {
        return { _cols: [x.name, moneyFmt(x.amount), Math.round(x.share * 1000) / 10 + '%',
          x.standard == null ? '未设标准' : moneyFmt(x.standard), x.variance == null ? '—' : moneyFmt(x.variance)] };
      })).concat([{ _total: 1, _cols: ['合计', moneyFmt(cP.amount), '100%', '', cP.variance == null ? '—' : moneyFmt(cP.variance)] }]);
      slice('成本差异 · 按部门', costPartyRows, function (off, take) {
        return tblHTML(costPartyRows.slice(off, off + take));
      });
    }
    }
    // v34：责任预算（部门预算 vs 部门实际）
    var obp = a.ob;
    if (obp && obp.list.length) {
      var obRows2 = [{ _cols: ['责任部门', '预算', '预算口径实际', '执行率', '差额（超支为正）', '部门成本', '部门费用'] }].concat(obp.list.map(function (x) {
        return { _cols: [x.name, x.budget ? moneyFmt(x.budget) : '未下达', x.budget ? moneyFmt(x.actual) : '—',
          x.rate == null ? '—' : U.num(x.rate * 100, 1) + '%',
          x.gap == null ? '—' : (x.gap > 0 ? '+' : '') + moneyFmt(x.gap),
          x.cost ? moneyFmt(x.cost) : '—', x.expense ? moneyFmt(x.expense) : '—'] };
      })).concat([{ _total: 1, _cols: ['合计', moneyFmt(obp.totalBudget), moneyFmt(obp.totalActual),
        obp.rate == null ? '—' : U.num(obp.rate * 100, 1) + '%',
        (obp.totalActual - obp.totalBudget) > 0 ? '+' + moneyFmt(obp.totalActual - obp.totalBudget) : moneyFmt(obp.totalActual - obp.totalBudget),
        moneyFmt(obp.totalCost), moneyFmt(obp.totalExpense)] }]);
      slice('责任预算 · 部门预算 vs 部门实际', obRows2, function (off, take) {
        return tblHTML(obRows2.slice(off, off + take));
      });
    }
    // v94：明细三张（只打本月，跨月明细靠「导出全量数据」）
    if (opts && opts.detail) {
      var DETAIL = [['income', '收入明细'], ['expense', '支出明细'], ['fund', '资金收付明细']];
      DETAIL.forEach(function (pair) {
        var k = pair[0];
        var list = (FB.records(k) || []).filter(function (r) {
          return String(r.date || '').slice(0, 7) === p.to && r.status !== '已作废';
        }).sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
        var fs2 = (FB.visibleFields(k) || []).filter(function (f) { return f.k !== 'note' && f.k !== 'id'; }).slice(0, 7);
        slice(pair[1] + ' · ' + U.mLabel(p.to) + '（' + list.length + ' 条）', list, function (off, take) {
          var rowsHtml = '';
          take = take || (list.length - off);
          list.slice(off, off + take).forEach(function (r) {
            rowsHtml += '<tr>' + fs2.map(function (f) {
              var v = r[f.k];
              var num = f.type === 'money' || f.type === 'number' || f.type === 'percent';
              var txt = f.type === 'money' ? moneyFmt(+v || 0)
                : f.type === 'number' ? U.num(+v || 0)
                  : f.type === 'percent' ? (+v || 0) + '%'
                    : (v == null || v === '' ? '' : String(v));
              return '<td' + (num ? ' class="pa-num"' : '') + '>' + esc(txt) + '</td>';
            }).join('') + '</tr>';
          });
          return '<table class="pa-tbl"><thead><tr>' + fs2.map(function (f) {
            return '<th' + (f.type === 'money' || f.type === 'number' ? ' class="pa-num"' : '') + '>' + esc(f.label) + '</th>';
          }).join('') + '</tr></thead><tbody>' + (rowsHtml || '<tr><td colspan="' + fs2.length + '">本月没有记录</td></tr>') + '</tbody></table>';
        });
      });
    }

    // 装页：能塞就塞，塞不下另起一页（第一节总在新页顶部）
    var pages = [[]], used = 0;
    blocks.forEach(function (b) {
      var cur = pages[pages.length - 1];
      if (cur.length && used + b.units > CAP + 4) { pages.push([]); used = 0; cur = pages[pages.length - 1]; }
      cur.push(b); used += b.units;
    });
    var bkName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
    var total = pages.length;
    var html = '';
    pages.forEach(function (pg, pi) {
      html += '<div class="pa-page">';
      if (pi === 0) html += '<h1>三大财务报表</h1><p class="pa-sub">' + esc(p.label) + ' · 单位：元 · 打印时间 ' + nowStr + '</p>';
      pg.forEach(function (b) { html += '<h2>' + esc(b.title) + '</h2>' + b.html; });
      if (pi === total - 1) {
        html += '<p class="pa-chk">' + (bs.balanced ? '资产 = 负债 + 所有者权益，报表平衡' : '报表未平衡') +
          (bs.isStale ? '（期间内最后有数据的月份为 ' + esc(U.mLabel(bs.asOf)) + '）' : '') + '</p>' +
          '<p class="pa-chk">现金流量表：期初 ' + moneyFmt(cf.begin) + ' ／ 本期净增加 ' + moneyFmt(cf.net) + ' ／ 期末 ' + moneyFmt(cf.end) + '</p>';
      }
      html += '<div class="print-foot pa-foot">' + esc(bkName) + ' · ' + esc(U.mLabel(ST.month)) +
        ' · 第 ' + (pi + 1) + ' 页 / 共 ' + total + ' 页 · 打印于 ' + esc(nowStr) + '</div>';
      html += '</div>';
    });
    printArea(html, '');
  }

  // v72：勾稽项数在页脚写死过「23 项」，v71 加了第 24 项后就成了错话。
  // 项数是固定清单，不随数据变，所以记一次就够。
  var _reconTotalCache = {};
  function reconTotal(month) {
    var mk = month || ST.month;
    if (_reconTotalCache[mk] == null) {
      try { _reconTotalCache[mk] = FB.reconcileCached(mk).total; } catch (e) { _reconTotalCache[mk] = 24; }
    }
    return _reconTotalCache[mk];
  }
  /* v94 P1-2：待开票清单 —— 卡片上那个数点得进来，看到是哪家、哪一笔、过没过期 */
  function openUninvoicedList(month) {
    month = month || ST.month;
    var u = FB.uninvoicedList(month);
    var h = '<div class="un-sum"><div class="un-k">应开票还没开</div>' +
      '<div class="un-v">' + moneyFmt(u.total) + '</div>' +
      '<div class="un-s">' + u.rows.length + ' 笔 · 已过开票期 ' + u.overdueCnt + ' 笔 ' + moneyFmt(u.overdueAmt) +
      '（按开票期 ' + u.dueDays + ' 天算）</div></div>' +
      '<p class="un-chk ' + (u.matched ? 'ok' : 'bad') + '">' +
      (u.matched ? '清单合计 ' + moneyFmt(u.total) + ' = 收入 × 开票对照里的「应开票还没开」' + moneyFmt(u.card) + '　✓ 对上了'
        : '清单合计 ' + moneyFmt(u.total) + ' 与卡片上的 ' + moneyFmt(u.card) + ' 差 ' + moneyFmt(Math.abs(u.gap)) + '，说明有收入的单子没落到清单里') +
      '</p>';
    if (u.rows.length) {
      h += '<table class="rpt un-tbl"><thead><tr><th>客户</th><th>单据</th><th>业务月份</th><th class="num">单笔金额</th><th class="num">还该开票</th><th>挂账天数</th><th>开票期</th></tr></thead><tbody>';
      u.rows.forEach(function (r) {
        h += '<tr><td>' + esc(r.party) + '</td><td>' + esc(r.title || '—') + '</td><td>' + (r.month ? esc(U.mLabel(r.month)) : '—') + '</td>' +
          '<td class="num">' + moneyFmt(r.amount) + '</td><td class="num">' + moneyFmt(r.remain) + '</td>' +
          '<td>' + (r.days == null ? '—' : r.days + ' 天') + '</td>' +
          '<td>' + (r.overdue ? '<span class="un-over">已过</span>' : '未过') + '</td></tr>';
      });
      h += '</tbody></table>';
      h += '<div class="un-ops"><button class="btn ghost sm" id="unCopy">复制成清单文字</button>' +
        '<span class="un-tip">复制后直接发给开票的人；票开完在发票页录一张，下个月这里就自动少了</span></div>';
    } else {
      h += '<p class="un-empty">本月没有该开票还没开的收入 —— 不用做什么。<br>' +
        '有票进来时去「发票」页录一张，下个月这里会自己少；不开票的收入（' +
        (FB.billVsRevenue(month).noBillCnt || 0) + ' 户）本来就不进这个清单。</p>' +
        '<div class="un-ops"><button class="btn sm primary" id="unGo">去「发票」录一张</button></div>';
    }
    var mk = modal({
      eyebrow: '发票',
      title: '待开票清单 · ' + U.mLabel(month),
      sub: '按「同一个月、先进先出」把已经开掉的票冲掉最早的单，剩下就是还该开票的',
      size: 'wide', body: h,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var ug = mk.querySelector('#unGo');
    if (ug) ug.addEventListener('click', function () { closeModal(mk); go('invoice'); });
    var cp = mk.querySelector('#unCopy');
    if (cp) cp.addEventListener('click', function () {
      var lines = ['待开票清单 · ' + U.mLabel(month), '合计 ' + moneyFmt(u.total)];
      u.rows.forEach(function (r) {
        lines.push([r.party, r.title || '—', r.month || '—', moneyFmt(r.remain), r.overdue ? '已过开票期' : ''].join(' | '));
      });
      var txt = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { toast('清单已复制', 'ok'); }, function () { toast('复制失败，请手动选中表格', 'warn'); });
      } else { toast('这个浏览器不让直接复制，请手动选中表格', 'warn'); }
    });
  }

  /* v94 P1-3：银行余额调节表 —— 四栏，差额归零才算对平 */
  function openBankRecon() {
    var month = ST.month;
    var chosen = null;
    var first = FB.bankReconSheet(FB.db, { month: month });
    chosen = first.account;
    var body = '<div class="field-row"><div class="field"><label>账户</label>' +
      '<select id="brAcct">' + first.accounts.map(function (a) {
        return '<option value="' + esc(a) + '">' + esc(a) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="field"><label>银行对账单余额</label><input id="brStmt" type="number" step="0.01" placeholder="照对账单最后一行填"></div>' +
      '<div class="field"><label>账面期初（该户建账时余额）</label><input id="brOpen" type="number" step="0.01" placeholder="不填按 0"></div>' +
      '</div><div id="brPane"></div>';
    var mask = modal({
      eyebrow: '银行对账',
      title: '银行余额调节表',
      sub: '银行对账单余额 ＋ 企业已收银行未收 － 企业已付银行未付 ＝ 企业账面余额；差额归零才算对平',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var sel = mask.querySelector('#brAcct');
    var stmtIn = mask.querySelector('#brStmt');
    var openIn = mask.querySelector('#brOpen');
    var pane = mask.querySelector('#brPane');

    function paint() {
      var r = FB.bankReconSheet(FB.db, { account: chosen, month: month });
      stmtIn.value = r.stmt == null ? '' : String(r.stmt);
      openIn.value = r.opening ? String(r.opening) : '';
      var tone = r.ok === true ? 'ok' : (r.ok === false ? 'bad' : 'flat');
      var verdict = r.ok === true ? '对平了' : (r.ok === false ? '差 ' + moneyFmt(Math.abs(r.diff)) + '，差在下面没勾的那几笔' : '还没填对账单余额');
      var h = '<div class="br-verdict br-' + tone + '">' + esc(verdict) + '</div>';
      h += '<table class="br-tbl"><tbody>';
      h += '<tr><th>银行对账单余额</th><td class="br-num">' + (r.stmt == null ? '未填' : moneyFmt(r.stmt)) + '</td><td class="br-hint">照银行给的单子最后一行</td></tr>';
      h += '<tr><th>＋ 企业已收、银行未收</th><td class="br-num">' + moneyFmt(r.inUncleared) + '</td><td class="br-hint">账上收了，银行那边还没到</td></tr>';
      h += '<tr><th>－ 企业已付、银行未付</th><td class="br-num">' + moneyFmt(r.outUncleared) + '</td><td class="br-hint">账上付了，银行那边还没出</td></tr>';
      h += '<tr class="br-sum"><th>＝ 调整后银行侧</th><td class="br-num">' + (r.adjusted == null ? '—' : moneyFmt(r.adjusted)) + '</td><td class="br-hint"></td></tr>';
      h += '<tr class="br-sum"><th>企业账面余额</th><td class="br-num">' + moneyFmt(r.book) + '</td><td class="br-hint">期初 ' + moneyFmt(r.opening) + ' ＋ 累计收付</td></tr>';
      h += '<tr class="br-diff br-' + tone + '"><th>差额</th><td class="br-num">' + (r.diff == null ? '—' : moneyFmt(r.diff)) + '</td><td class="br-hint">' + esc(verdict) + '</td></tr>';
      h += '</tbody></table>';
      h += '<div class="br-h">未达账项 · 本月 ' + esc(U.mLabel(month)) + ' ' + r.items.length + ' 笔（勾上的表示对账单上已经有，不再算未达）</div>';
      if (!r.items.length) {
        h += '<p class="br-empty">' + (r.ok === true
          ? '本月这个户没有未勾的流水，账对平了 —— 不用做什么。'
          : '本月这个户没有未勾的流水，但差额不为 0 —— 八成是期初填错，或者对账单余额抄错。<br>去「资金流水」核对这个户的期初，或把对账单最后一行重新抄一遍。') + '</p>' +
          /* v166：空态给个真能点的门 */
          '<div class="br-ops"><button class="btn sm primary" id="brGoFund">去「资金流水」看看这个户</button></div>';
      } else {
        h += '<table class="br-tbl br-list"><thead><tr><th style="width:36px"></th><th>日期</th><th>事项</th><th>往来</th><th class="br-num">金额</th><th>方向</th></tr></thead><tbody>';
        r.items.forEach(function (it) {
          h += '<tr><td><input type="checkbox" data-cleared="' + esc(it.id) + '"></td>' +
            '<td>' + esc(it.date || '') + '</td><td>' + esc(it.title || '') + '</td><td>' + esc(it.party || '') + '</td>' +
            '<td class="br-num">' + moneyFmt(it.amount) + '</td><td>' + esc(it.dir) + '</td></tr>';
        });
        h += '</tbody></table>';
      }
      pane.innerHTML = h;
      var bf = pane.querySelector('#brGoFund');
      if (bf) bf.addEventListener('click', function () { closeModal(mask); go('fund'); });
      $$('[data-cleared]', pane).forEach(function (cb) {
        cb.addEventListener('change', function () {
          FB.markCleared(FB.db, cb.dataset.cleared, cb.checked);
          FB.save(true);
          paint();
        });
      });
    }

    sel.addEventListener('change', function () { chosen = sel.value; paint(); });
    var onNum = function () {
      FB.setBankStmt(FB.db, chosen, month, stmtIn.value);
      FB.setAccountOpening(FB.db, chosen, openIn.value);
      FB.save(true);
      paint();
    };
    stmtIn.addEventListener('change', onNum);
    openIn.addEventListener('change', onNum);
    paint();
  }

  /* v116：发给老板的一段话。
     月报包（Excel）是存档、签字、给会计事务所看的；
     真正每天发生的是：月底了，老板在微信里问「这个月怎么样」。
     这里把同一套口径压成十几行纯文本，点一下就复制。 */
  function openDigest(month) {
    var m = month || (ST.month || (FB.months().length ? FB.months()[FB.months().length - 1] : ''));
    var withCmp = true;
    var who = 'boss';                       /* v122：两个收件人 —— 老板 / 代账 */
    var d = FB.digestText(m, { compare: withCmp });
    var textOf = function () {
      return who === 'agent' ? FB.digestForAgent(m) : FB.digestText(m, { compare: withCmp });
    };

    function logHtml() {
      var list = FB.digestLog(m).filter(function (x) { return (x.kind || 'boss') === who; });
      if (!list.length) return '<p class="hint" id="dgLogEmpty">还没有留底。发出去之前点「存一份」，以后老板问「上个月你怎么说的」能翻出来。</p>';
      return '<div class="dg-log">' + list.slice(0, 5).map(function (x) {
        var t = String(x.at || '').replace('T', ' ').slice(5, 16);
        return '<button class="btn ghost sm" data-dgload="' + x.id + '" title="把这一版放回上面的框里">' +
          esc(t) + ' · ' + (x.len || 0) + ' 字</button>';
      }).join(' ') + '</div>';
    }

    var body =
      '<div class="fld"><label>给谁看</label>' +
      '<div class="seg" id="dgWho">' +
      '<button class="seg-btn on" data-who="boss" aria-pressed="true">老板 / 自己看</button>' +
      '<button class="seg-btn" data-who="agent" aria-pressed="false">代账 / 会计事务所</button>' +
      '</div></div>' +
      '<div class="fld"><label>直接复制，粘到微信 / 邮件都行</label>' +
      '<textarea id="dgText" rows="16" readonly style="width:100%;font:13px/1.7 var(--mono,monospace);white-space:pre;overflow:auto">' + esc(d.text) + '</textarea></div>' +
      '<label class="chk" id="dgCmpWrap" style="display:flex;gap:6px;align-items:center;margin:8px 0">' +
      '<input type="checkbox" id="dgCmp" checked> <span>带上与上月的对比（老板常问「比上个月好在哪」）</span></label>' +
      '<div class="fld"><label>留底（每个月的最后发出去那版，只存本机）</label><div id="dgLogBox">' + logHtml() + '</div></div>' +
      '<p class="hint">口径与月报包完全一致（收入/利润取利润表，现金取现金流量表，应收应付取未结清单据）。' +
      '要改数就回去改单，这里不提供编辑 —— 免得发出去的和账上不是一套。</p>';
    var mk = modal({
      title: '发给老板的一段话 · ' + d.label,
      eyebrow: '经营小结',
      body: body,
      footer: '<button class="btn ghost" data-k="close" type="button">关闭</button>' +
        '<button class="btn ghost" data-k="all" type="button">全部留底</button>' +
        '<button class="btn ghost" data-k="save" type="button">存一份</button>' +
        '<button class="btn primary" data-k="copy" type="button">复制</button>'
    });
    var ta = mk.querySelector('#dgText');
    var cb = mk.querySelector('#dgCmp');
    var lb = mk.querySelector('#dgLogBox');
    if (ta) { ta.focus(); ta.setSelectionRange(0, 0); ta.scrollTop = 0; }
    if (cb) {
      cb.addEventListener('change', function () {
        withCmp = !!cb.checked;
        if (who !== 'boss') return;
        var nd = FB.digestText(m, { compare: withCmp });
        if (ta) { ta.value = nd.text; ta.scrollTop = 0; }
      });
    }
    var whoBox = mk.querySelector('#dgWho');
    var cmpWrap = mk.querySelector('#dgCmpWrap');
    if (whoBox) {
      whoBox.addEventListener('click', function (e) {
        var b = e.target.closest('[data-who]');
        if (!b) return;
        who = b.getAttribute('data-who') === 'agent' ? 'agent' : 'boss';
        whoBox.querySelectorAll('[data-who]').forEach(function (x) {
          var on = x.getAttribute('data-who') === who;
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
          x.classList.toggle('on', on);
        });
        if (cmpWrap) cmpWrap.style.display = who === 'agent' ? 'none' : 'flex';
        var nd2 = textOf();
        if (ta) { ta.value = nd2.text; ta.scrollTop = 0; }
        if (lb) lb.innerHTML = logHtml();
      });
    }
    if (lb) {
      lb.addEventListener('click', function (e) {
        var b = e.target.closest('[data-dgload]');
        if (!b) return;
        var id = b.getAttribute('data-dgload');
        var one = FB.digestLog(m).filter(function (x) { return x.id === id; })[0];
        if (one && ta) { ta.value = one.text; ta.scrollTop = 0; toast('已放回上面的框（' + String(one.at || '').slice(0, 10) + ' 那版）'); }
      });
    }
    mk.addEventListener('click', function (e) {
      var b = e.target.closest('[data-k]');
      if (!b) return;
      var k = b.getAttribute('data-k');
      if (k === 'close') { closeModal(mk); return; }
      var txt = ta ? ta.value : FB.digestText(m, { compare: withCmp }).text;
      if (k === 'all') { closeModal(mk); openDigestLog(); return; }
      if (k === 'save') {
        var e2 = FB.digestSave(m, txt, who);
        if (lb) lb.innerHTML = logHtml();
        toast(e2 ? '已留底（' + d.label + ' · ' + (who === 'agent' ? '代账版' : '老板版') + '）' : '这段是空的，没存', e2 ? 'ok' : 'warn');
        return;
      }
      if (k !== 'copy') return;
      /* 先试标准 API（在线/https 下可用），不行退回 execCommand —— 单文件是 file:// 打开的，
         clipboard API 在部分浏览器里不可用。两条都失败就把文本全选，让用户自己 Ctrl+C。 */
      var done = function (how) {
        toast(how === 'api' ? '已复制，粘到微信里就能发' : '已复制（兼容模式）', 'ok');
      };
      var fail = function () {
        if (ta) { ta.focus(); ta.select(); }
        toast('浏览器不让自动复制，文本已全选，按 Ctrl+C 即可', 'warn');
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () { done('api'); }, function () {
            var okc = false;
            try { if (ta) { ta.focus(); ta.select(); okc = document.execCommand('copy'); } } catch (e3) { okc = false; }
            if (okc) done('exec'); else fail();
          });
          return;
        }
      } catch (e4) { }
      var ok2 = false;
      try { if (ta) { ta.focus(); ta.select(); ok2 = document.execCommand('copy'); } } catch (e5) { ok2 = false; }
      if (ok2) done('exec'); else fail();
    });
    return mk;
  }

  /* v121：留底全部列出来 —— 弹窗里只给最近 5 条（当月），跨月找「三月怎么说的」得到这儿。 */
  function openDigestLog() {
    var list = FB.digestLog();
    function rows() {
      if (!list.length) return '<p class="hint">还没有留底。在「发给老板的一段话」里点「存一份」就会记在这里。</p>';
      return '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>月份</th><th>给谁</th><th>存的时间</th><th>字数</th><th>摘要</th><th></th></tr></thead><tbody>' +
        list.map(function (x) {
          var t = String(x.at || '').replace('T', ' ').slice(0, 16);
          var first = String(x.text || '').split('\n').filter(function (l) { return l && l.indexOf('【') < 0; })[0] || '';
          return '<tr><td>' + esc(x.month || '') + '</td><td>' + ((x.kind || 'boss') === 'agent' ? '代账' : '老板') + '</td>' +
            '<td>' + esc(t) + '</td><td>' + (x.len || 0) + '</td>' +
            '<td class="dim">' + esc(first.slice(0, 40)) + '</td>' +
            '<td class="nowrap"><button class="btn ghost sm" data-dgcopy="' + x.id + '">复制</button> ' +
            '<button class="btn ghost sm" data-dgdel="' + x.id + '">删除</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var mk = modal({
      title: '小结留底（' + list.length + ' 条）',
      eyebrow: '历史',
      body: '<div id="dgLogAll">' + rows() + '</div>' +
        '<p class="hint">只存本机浏览器（跟账套一起备份）。同一月份只留最后一次存的版本。</p>',
      footer: '<button class="btn ghost" data-k="close" type="button">关闭</button>' +
        '<button class="btn ghost" data-k="clear" type="button">全部清空</button>'
    });
    mk.addEventListener('click', function (e) {
      var b = e.target.closest('[data-k],[data-dgcopy],[data-dgdel]');
      if (!b) return;
      var k = b.getAttribute('data-k');
      if (k === 'close') { closeModal(mk); return; }
      if (k === 'clear') {
        if (!list.length) { toast('本来就是空的'); return; }
        if (!window.confirm('清空全部 ' + list.length + ' 条留底？清了就找不回来。')) return;
        FB.digestLogClear(); list = []; mk.querySelector('#dgLogAll').innerHTML = rows(); toast('已清空');
        return;
      }
      var cid = b.getAttribute('data-dgcopy');
      if (cid) {
        var one = list.filter(function (x) { return x.id === cid; })[0];
        if (!one) return;
        var t2 = one.text || '';
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(t2).then(function () { toast('已复制 ' + one.month + ' 那版'); }, function () { toast('浏览器不让自动复制，请到「发给老板的一段话」里打开再复制', 'warn'); });
            return;
          }
        } catch (e2) { }
        toast('浏览器不让自动复制，请到「发给老板的一段话」里打开再复制', 'warn');
        return;
      }
      var did = b.getAttribute('data-dgdel');
      if (did) {
        var one0 = list.filter(function (x) { return x.id === did; })[0];
        if (!window.confirm('删掉 ' + (one0 && one0.month ? one0.month + ' 的' : '这一条') + '留底？')) return;
        FB.digestDel(did);
        list = FB.digestLog();
        mk.querySelector('#dgLogAll').innerHTML = rows();
        toast('已删除');
      }
    });
    return mk;
  }

  function openReports() {
    var tab = 'summary', range = 'month';
    // v66：成本差异 / 预算执行两个 tab 依赖成本、预算模块。基本模式里没有这两个模块，
    // 但 tab 照样在、点开照样有数 —— 用户会以为自己在用，实际那两块数据没人维护。
    var tabCost = FB.moduleEnabled('cost'), tabBudget = FB.moduleEnabled('budget');
    var body = '<div class="tabs" id="rptTabs">' +
      '<button class="tab on" data-tab="summary">经营摘要</button>' +
      '<button class="tab" data-tab="money">钱在哪</button>' +
      '<button class="tab" data-tab="income">利润表</button>' +
      '<button class="tab" data-tab="balance">资产负债表</button>' +
      '<button class="tab" data-tab="cash">现金流量表</button>' +
      '<button class="tab" data-tab="dep">折旧表</button>' +
      '<button class="tab" data-tab="cmp">同比环比</button>' +
      '<button class="tab" data-tab="bizline">业务线利润</button>' +
      (tabCost ? '<button class="tab" data-tab="cost">成本差异</button>' : '') +
      (tabBudget ? '<button class="tab" data-tab="budget">预算执行</button>' : '') +
      (FB.moduleEnabled('invoice') ? '<button class="tab" data-tab="ticket">票账差异</button>' : '') + '</div>' +
      '<div class="rpt-range" id="rptRange">' +
      '<button class="seg-btn on" data-r="month">本月</button>' +
      '<button class="seg-btn" data-r="quarter">本季</button>' +
      '<button class="seg-btn" data-r="ytd">本年累计</button>' +
      '<button class="seg-btn" data-r="last">上年同期</button>' +
      '</div>' +
      '<div class="rpt-tools"><button class="btn primary sm" id="rptPack">导出完整月报包（11 表）</button>' +
      '<button class="btn ghost sm" id="rptExport">只导三张表</button>' +
      '<button class="btn ghost sm" id="rptPrint">打印 / 存 PDF</button>' +
      '<button class="btn ghost sm" id="rptPrintAll" title="三张表 + 本月收入/支出/资金收付明细，一次进打印队列">打印本月全套</button>' +
      '<button class="btn ghost sm" id="rptBasis">记账口径 · ' + esc(FB.basisLabel()) + '</button>' +
      '<button class="btn ghost sm" id="rptSheet">股东版一页纸</button></div>' +
      '<div id="rptPane"></div>';
    var mask = modal({
      eyebrow: '财务报表',
      title: '三大财务报表',
      sub: '由各模块数据自动汇总生成；本月 / 本季 / 本年累计 / 上年同期可切换，具体期间见报表标题' +
        '；点任意一行，看这个数是哪几笔凑出来的' +
        (FB.basis() === 'cash' ? '　·　当前口径：收付实现制（实收实付），报表仅内部参考，对外报送请切权责发生制' : ''),
      size: 'wide', body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    function paneSummary() {
      var box = mask.querySelector('#rptPane');
        var sp = rptPeriod(range);
        var one = FB.onePager(sp.to);
        var opDim = ST.opDim || 'all';
        var vTxt = function (it) {
          if (it.value == null) return '—';
          if (it.unit === 'money') return '¥' + U.num(it.value, 0);
          if (it.unit === 'pct') return it.value + '%';
          return String(it.value);
        };
        var html = '<div class="op-top op-' + one.worst + '">' +
          '<div class="op-t-label">' + esc(one.bookName) + ' · ' + esc(one.label) + ' 经营摘要</div>' +
          '<div class="op-t-verdict">' + esc(one.verdicts.length ? one.verdicts[0].text : '本月没有需要特别说明的问题。') + '</div>' +
          '</div>';
        /* v196：报表可信度 —— 老板先问「这数靠得住吗」。三表勾稽、权益能不能推导、
           利润→现金桥、未联动损益、往来单未配损益五行，放在摘要最前面；不通过就直说，不装作没这回事。 */
        if (FB.reportTruth) {
          var tr2 = FB.reportTruth(sp.to);
          var tcol = tr2.level === 'ok' ? '#1f7a45' : (tr2.level === 'bad' ? '#b4342b' : '#c99a2e');
          html += '<div style="border:1px solid #e3e3e6;border-left:4px solid ' + tcol +
            ';border-radius:5px;padding:8px 12px;margin:8px 0 2px">' +
            '<div style="font-weight:700;font-size:12.5px;margin-bottom:3px">报表可信度 · ' + esc(tr2.headline) + '</div>' +
            tr2.rows.map(function (r) {
              return '<div style="font-size:11.5px;color:#5a5a5f;margin-top:3px">' +
                '<span style="display:inline-block;min-width:150px">' + esc(r.label) + '</span>' +
                '<b>' + esc(r.value) + '</b>　' + esc(r.note) + '</div>';
            }).join('') +
            '<div style="margin-top:6px"><button class="btn ghost sm" data-gap-guide="' + esc(sp.to) +
            '">看差额是哪几笔</button> <button class="btn ghost sm" data-vcheck="' + esc(sp.to) +
            '">复式凭证核对</button></div></div>';
        }
        /* v212：复式凭证层 —— 一句话说清「凭证平不平、报表对不对得上」。
           v214：该月凭证能完全复现现行报表时，报表取数已切到凭证口径。 */
        if (FB.voucherCheck) {
          var vc0 = FB.voucherCheck(sp.to);
          var vOn = FB.voucherActive ? FB.voucherActive(sp.to) : false;
          html += '<div style="font-size:11.5px;color:#5a5a5f;margin:4px 0 2px">复式凭证：' + vc0.trial.vouchers + ' 张 · 借贷' +
            (vc0.trial.balanced && !vc0.trial.errors ? '全平' : '不平') + ' · 资产=负债+权益' +
            (vc0.identity.ok ? ' ✓' : ' ✗ 差 ' + moneyFmt(vc0.identity.diff)) + ' · 与现行报表差 ' + vc0.diffCount + ' 项' +
            ' · 本月取数：' + (vOn ? '凭证口径' : '单式口径') +
            ' <button class="btn ghost sm" data-vlist="' + esc(sp.to) + '">看凭证</button>' +
            ' <button class="btn ghost sm" data-adjcenter="' + esc(sp.to) + '">调整凭证</button></div>';
        }
        html += '<div class="op-grid">';
        one.items.forEach(function (it) {
          html += '<div class="op-card op-' + it.tone + '"><div class="op-k">' + esc(it.label) + '</div>' +
            '<div class="op-v">' + esc(vTxt(it)) + '</div>' +
            '<div class="op-s">' + esc(it.sub) + '</div></div>';
        });
        html += '</div>';
        if (one.verdicts.length) {
          html += '<div class="ag-sec"><div class="ag-title">需要你决定的事</div><div class="op-verdicts">';
          one.verdicts.forEach(function (v2) {
            html += '<div class="op-v-item op-' + v2.tone + '"><i class="op-dot"></i>' + esc(v2.text) + '</div>';
          });
          html += '</div></div>';
        }
        // v40：按部门 / 按往来单位切
        var dimBtns = [['all', '全公司'], ['owner', '按部门'], ['party', '按客户'], ['channel', '按渠道'], ['industry', '按行业'], ['region', '按区域']].map(function (d2) {
          return '<button class="seg-btn' + (opDim === d2[0] ? ' on' : '') + '" data-opdim="' + d2[0] + '">' + d2[1] + '</button>';
        }).join('');
        var dimHtml = '';
        if (opDim === 'owner') {
          var dsO = FB.dimSummary(sp.to, 'owner');
          var bodyD = dsO.rows.map(function (x) {
            var hd = x.head ? esc(x.head) : '<span class="dim">未指定</span>';
            return '<tr class="drill-owner' + (x.over ? ' over' : '') + '" data-owner="' + esc(x.name) + '">' +
              '<td>' + esc(x.name) + '<span class="drill-i">›</span></td>' +
              '<td>' + hd + '</td>' +
              '<td class="num">' + (x.budget ? moneyFmt(x.budget) : '<span class="dim">未下达</span>') + '</td>' +
              '<td class="num">' + (x.budget ? moneyFmt(x.actual) : '—') + '</td>' +
              '<td class="num ' + (x.over ? 'neg' : '') + '">' + (x.rate == null ? '—' : U.num(x.rate * 100, 1) + '%') + '</td>' +
              '<td class="num">' + (x.cost ? moneyFmt(x.cost) : '—') + '</td>' +
              '<td class="num">' + (x.expense ? moneyFmt(x.expense) : '—') + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="dim">这个月没有部门数据</td></tr>';
          dimHtml = '<div class="ag-sec"><div class="ag-title op-dim-h">按部门看（' + esc(U.mLabel(sp.to)) + '）' +
            '<span class="op-dims">' + dimBtns + '</span></div>' +
            '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>责任部门</th><th>负责人</th>' +
            '<th class="num">预算</th><th class="num">预算口径实际</th><th class="num">执行率</th>' +
            '<th class="num">部门成本</th><th class="num">部门费用</th></tr></thead><tbody>' + bodyD + '</tbody>' +
            '<tfoot><tr><td>合计</td><td>' + dsO.totals.overCount + ' 个超支</td>' +
            '<td class="num foot-num" data-label="预算">' + moneyFmt(dsO.totals.budget) + '</td>' +
            '<td class="num foot-num" data-label="预算口径实际">' + moneyFmt(dsO.totals.actual) + '</td>' +
            '<td class="num foot-num" data-label="执行率">' + (dsO.totals.rate == null ? '—' : U.num(dsO.totals.rate * 100, 1) + '%') + '</td>' +
            '<td class="num foot-num" data-label="部门成本">' + moneyFmt(dsO.totals.cost) + '</td>' +
            '<td class="num foot-num" data-label="部门费用">' + moneyFmt(dsO.totals.expense) + '</td></tr></tfoot></table></div>' +
            '<div class="rpt-note">和「预算执行」页签同一个口径：预算口径实际按每个预算项自己的取数规则算（销售预算 = 营业收入等），部门成本 / 部门费用是按成本与费用记录里的「业务对象/部门」归集的明细发生额，两者不是同一个东西，合计天然不相等。点任意一行可下钻看那张单据。</div></div>';
        } else if (opDim === 'party') {
          var dsP = FB.dimSummary(sp.to, 'party');
          var bodyP = dsP.rows.map(function (x) {
            return '<tr class="pf-row" data-pfp="' + esc(x.name) + '"><td>' + esc(x.name) + '<span class="drill-i">›</span></td>' +
              '<td class="num">' + moneyFmt(x.arOpen) + '</td>' +
              '<td class="num">' + (x.share == null ? '—' : U.num(x.share * 100, 1) + '%') + '</td>' +
              '<td class="num ' + (x.arOverdue > 0 ? 'neg' : '') + '">' + (x.arOverdue ? moneyFmt(x.arOverdue) : '—') + '</td>' +
              '<td class="num">' + (x.ovCount ? x.ovCount + ' 笔 · 最长 ' + x.maxDays + ' 天' : '—') + '</td>' +
              '<td class="num">' + (x.cashIn ? moneyFmt(x.cashIn) : '—') + '</td>' +
              '<td class="num">' + (x.rev ? moneyFmt(x.rev) : '—') + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="dim">这个月没有往来单位数据</td></tr>';
          dimHtml = '<div class="ag-sec"><div class="ag-title op-dim-h">按客户看（截至 ' + esc(U.mLabel(sp.to)) + '）' +
            '<span class="op-dims">' + dimBtns + '</span></div>' +
            '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>往来单位</th>' +
            '<th class="num">应收未结</th><th class="num">占比</th><th class="num">其中逾期</th>' +
            '<th class="num">逾期情况</th><th class="num">本月回款</th><th class="num">本月收入</th></tr></thead><tbody>' + bodyP + '</tbody>' +
            '<tfoot><tr><td>合计</td>' +
            '<td class="num foot-num" data-label="应收未结">' + moneyFmt(dsP.totals.arOpen) + '</td><td>100.0%</td>' +
            '<td class="num foot-num" data-label="其中逾期">' + moneyFmt(dsP.totals.arOverdue) + '</td>' +
            '<td class="num">' + dsP.totals.ovCount + ' 笔逾期</td>' +
            '<td class="num foot-num" data-label="本月回款">' + moneyFmt(dsP.totals.cashIn) + '</td>' +
            '<td class="num foot-num" data-label="本月收入">' + moneyFmt(dsP.totals.rev) + '</td></tr></tfoot></table></div>' +
            '<div class="rpt-note">应收未结 = 截至月末还没冲销掉的应收单据金额（与账龄表、未结清单据同一口径）；逾期按约定回款日算，没填回款日的按开票日算；本月回款取「应收催收」里本月记录的回款金额；本月收入取「收入管理」本月发生额。<b>回款和收入不是同一个客户同一个月就该对齐的两个数</b>——回款可能是上月的收入，收入也可能是本月还没收到的，两列并排只是让你看「谁欠着钱、谁在给钱」。<b>点任意一行打开这个客户的档案</b>（标签、未结、最近往来）。</div></div>';
        } else if (opDim === 'channel' || opDim === 'industry' || opDim === 'region') {
          var dsT = FB.partyTagSummary(sp.to, opDim);
          var tDims = FB.PARTY_TAG_DIMS || [];
          var tName = opDim;
          tDims.forEach(function (d4) { if (d4.k === opDim) tName = d4.name; });
          var bodyT = dsT.list.map(function (x) {
            return '<tr' + (x.ovRate > 0 ? ' class="over"' : '') + '>' +
              '<td>' + esc(x.tag) + '</td>' +
              '<td class="num">' + x.count + '</td>' +
              '<td class="num">' + moneyFmt(x.arOpen) + '</td>' +
              '<td class="num ' + (x.arOverdue > 0 ? 'neg' : '') + '">' + (x.arOverdue ? moneyFmt(x.arOverdue) : '—') + '</td>' +
              '<td class="num ' + (x.ovRate > 0 ? 'neg' : '') + '">' + (x.ovRate == null ? '—' : U.num(x.ovRate * 100, 1) + '%') + '</td>' +
              '<td class="num">' + (x.cashIn ? moneyFmt(x.cashIn) : '—') + '</td>' +
              '<td class="num">' + (x.maxDays ? x.maxDays + ' 天' : '—') + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="dim">还没有客户打上「' + esc(tName) + '」标签</td></tr>';
          dimHtml = '<div class="ag-sec"><div class="ag-title op-dim-h">按' + esc(tName) + '看（截至 ' + esc(U.mLabel(sp.to)) + '）' +
            '<span class="op-dims">' + dimBtns + '</span></div>' +
            '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>' + esc(tName) + '</th>' +
            '<th class="num">客户数</th><th class="num">应收未结</th><th class="num">其中逾期</th>' +
            '<th class="num">逾期率</th><th class="num">本月回款</th><th class="num">最长逾期</th></tr></thead><tbody>' + bodyT + '</tbody>' +
            '<tfoot><tr><td>合计</td><td class="num">' + dsT.count + ' 组</td>' +
            '<td class="num foot-num" data-label="应收未结">' + moneyFmt(dsT.totals.arOpen) + '</td>' +
            '<td class="num foot-num" data-label="其中逾期">' + moneyFmt(dsT.totals.arOverdue) + '</td>' +
            '<td class="num foot-num" data-label="逾期率">' + (dsT.totals.ovRate == null ? '—' : U.num(dsT.totals.ovRate * 100, 1) + '%') + '</td>' +
            '<td class="num foot-num" data-label="本月回款">' + moneyFmt(dsT.totals.cashIn) + '</td><td></td></tr></tfoot></table></div>' +
            '<div class="rpt-note">「' + esc(tName) + '」标签在「往来单位」弹窗里逐个客户打，一个客户可以只打其中几项；没打标签的会单独列成「未打标签」一行，不会混进任何一组。逾期率 = 逾期未收 ÷ 该组应收未结，<b>组越小这个比例越容易被一两笔带偏</b>，所以同时给出「客户数」和「最长逾期天」。点这里只能看趋势，要改标签去「往来单位」。</div></div>';
        } else {
          dimHtml = '<div class="ag-sec op-dim-h op-dim-only"><div class="ag-title">想看「哪个客户拖累了现金流」「哪个部门在超」？' +
            '<span class="op-dims">' + dimBtns + '</span></div></div>';
        }
        html += dimHtml;
        html += '<div class="rpt-note">摘要里每个数都从既有口径算：营业收入 / 净利润取利润表，现金取现金流量表，应收应付取未结清单据（逾期按约定回款日或开票日算，与账龄表同一口径），预算取责任预算，成本比标准取成本差异，勾稽取自动校验的 ' + reconTotal(sp.to) + ' 项。' +
          (sp.from !== sp.to ? '期间选的是「' + esc(sp.name) + '」，摘要固定按期间末月（' + esc(U.mLabel(sp.to)) + '）的单月口径。' : '') +
          '一页纸只是提请注意，具体到哪笔、哪个部门，点对应的表看。</div>';
        box.innerHTML = html;
        Array.prototype.forEach.call(box.querySelectorAll('[data-opdim]'), function (b3) {
          b3.addEventListener('click', function () {
            var v3 = b3.getAttribute('data-opdim');
            if (v3 === opDim) return;
            ST.opDim = v3;
            pane();
            if (v3 !== 'all') {
              var sec = box.querySelector('.ag-sec.op-dim-h') || box.querySelector('.ag-sec');
              if (sec) setTimeout(function () { sec.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80);
            }
          });
        });
        Array.prototype.forEach.call(box.querySelectorAll('#rptPane tr.drill-owner, .op-grid + .ag-sec tr.drill-owner'), function (tr) {
          tr.addEventListener('click', function () {
            openOwnerDrill(tr.getAttribute('data-owner'), sp.to);
          });
        });
        Array.prototype.forEach.call(box.querySelectorAll('#rptPane tr.pf-row'), function (tr) {
          tr.addEventListener('click', function () {
            openPartyProfile(tr.getAttribute('data-pfp'));
          });
        });
        return;   // 不 return 会掉进下面 if/else-if 链的兜底分支（默认渲染折旧表）
    }
    function paneBudget() {
      var box = mask.querySelector('#rptPane');
        // v34：责任预算 —— 部门预算 vs 部门实际，回答「哪个部门在超」
        // v36：月度视图优先吃「当月留痕快照」（历史口径不会因为事后补单而变）；区间合计仍走实时
        function repaint36() {
          var tb = $$('#rptTabs .tab', mask).filter(function (x) { return x.getAttribute('data-tab') === 'budget'; })[0];
          if (tb) tb.click();
        }
        var pb = rptPeriod(range);
        var isM36 = (pb.from === pb.to);
        // v38：留痕的 key 既可以是单月（2026-08），也可以是区间（2026-07~2026-09）
        var key36 = isM36 ? pb.to : (pb.from + '~' + pb.to);
        var periodTxt36 = isM36 ? U.mLabel(pb.to) : (U.mLabel(pb.from) + ' → ' + U.mLabel(pb.to));
        var snap36 = FB.ownerSnapGet(key36);
        var snapList36 = FB.ownerSnapList();
        var ob = FB.ownerBudgetView(key36);
        var pctTxt = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
        // v36：留痕口径条 —— 现在看的是「当时的数」还是「现在的数」，必须一句话说清
        var snapBar;
        if (snap36) {
          var atTxt = String(snap36.at || '').slice(0, 16).replace('T', ' ');
          snapBar = '<div class="snap-bar on"><span class="snap-dot"></span><b>' + (isM36 ? '这个月' : '这个区间') + '看的是留痕快照</b>' +
            '<span class="snap-meta">' + esc(periodTxt36) + ' · ' + esc(atTxt) + (snap36.by === 'close' ? ' · 关账自动留痕' : ' · 手动留痕') +
            (snap36.operator ? ' · ' + esc(snap36.operator) : '') +
            ' · ' + snap36.count + ' 个部门 · 事后补单不会改这张表</span>' +
            '<span class="snap-act">' + (snapList36.length ? '<button class="btn sm ghost" data-snap="list">历史留痕</button>' : '') +
            '<button class="btn sm ghost" data-snap="diff">对比当前数据</button>' +
            '<button class="btn sm ghost" data-snap="save">用当前数据重新留痕</button>' +
            '<button class="btn sm ghost" data-snap="del">取消留痕</button></span></div>';
        } else {
          snapBar = '<div class="snap-bar"><span class="snap-dot off"></span><b>' + (isM36 ? '这个月' : '这个区间') + '按当前数据实时计算</b>' +
            '<span class="snap-meta">' + esc(periodTxt36) + ' · ' +
            (isM36 ? '事后补单、改数都会改变这个月的数字，月报印过的数会对不上'
                   : '区间内任一笔单据变化都会改掉这个累计数；月报上的累计数建议留痕固化') + '</span>' +
            '<span class="snap-act"><button class="btn sm primary" data-snap="save">留痕' + (isM36 ? '这个月' : '这个区间') + '</button>' +
            (snapList36.length ? '<button class="btn sm ghost" data-snap="list">历史留痕</button>' : '') + '</span></div>';
        }
        // v35：部门趋势（近 6 个月，固定以当前账期为终点，不随区间按钮变）
        var tr35 = FB.ownerBudgetTrend(ST.month, 6);
        var trendCls = { '连续超': 'neg', '偶发超': 'warn', '未超': 'ok', '无预算': 'dim' };
        var bodyTrend = tr35.owners.map(function (o) {
          var spark = o.series.map(function (v) {
            return '<i class="spark' + (v == null ? ' none' : (v > 1.0001 ? ' over' : '')) + '" title="' + (v == null ? '无预算' : U.num(v * 100, 1) + '%') + '"></i>';
          }).join('');
          return '<tr><td>' + esc(o.name) + '</td><td class="num">' + o.hit + '</td>' +
            '<td class="num ' + (o.over ? 'neg' : '') + '">' + o.over + '</td>' +
            '<td class="num">' + (o.avgRate == null ? '—' : U.num(o.avgRate * 100, 1) + '%') + '</td>' +
            '<td class="' + (trendCls[o.trend] || '') + '">' + esc(o.trend) + '</td>' +
            '<td><span class="spark-row">' + spark + '</span></td></tr>';
        }).join('');
        // v39 → v40：与去年同期对比（单月 / 本季 / 本年累计都支持）
        var yoyBlock = '';
        var yo = FB.ownerBudgetYoYRange(pb.from, pb.to);
        var yoTitle = (pb.from === pb.to)
          ? (U.mLabel(pb.to) + ' vs ' + U.mLabel(yo.lyFrom) + ' · 单月口径')
          : (U.mLabel(pb.from) + ' → ' + U.mLabel(pb.to) + ' vs ' + U.mLabel(yo.lyFrom) + ' → ' + U.mLabel(yo.lyTo) + ' · ' + yo.nMonths + ' 个月累计');
        if (yo.hasLy) {
          var yoBody = yo.rows.map(function (x) {
            var cls = x.deltaRate == null ? '' : (x.deltaRate > 0.0001 ? 'neg' : (x.deltaRate < -0.0001 ? 'ok' : ''));
            return '<tr><td>' + esc(x.name) + (x.status !== '共同' ? ' <span class="dim">' + esc(x.status) + '</span>' : '') + '</td>' +
              '<td class="num">' + (x.budgetCur == null ? '—' : moneyFmt(x.budgetCur)) + '</td>' +
              '<td class="num">' + (x.budgetLy == null ? '—' : moneyFmt(x.budgetLy)) + '</td>' +
              '<td class="num strong">' + (x.actualCur == null ? '—' : moneyFmt(x.actualCur)) + '</td>' +
              '<td class="num">' + (x.actualLy == null ? '—' : moneyFmt(x.actualLy)) + '</td>' +
              '<td class="num">' + (x.rateLy == null ? '—' : pctTxt(x.rateLy)) + ' → ' + (x.rateCur == null ? '—' : pctTxt(x.rateCur)) + '</td>' +
              '<td class="num ' + cls + '">' + (x.deltaRate == null ? '—' : ((x.deltaRate > 0 ? '+' : '') + U.num(x.deltaRate * 100, 1) + ' pt')) + '</td></tr>';
          }).join('');
          yoyBlock = '<div class="rpt-head rpt-head-2"><h3>与去年同期对比</h3><span>' + esc(yoTitle) + '</span></div>' +
            '<div class="preview-table"><table class="rpt"><thead><tr><th>责任部门</th><th class="num">今年预算</th><th class="num">去年预算</th>' +
            '<th class="num">今年实际</th><th class="num">去年实际</th><th class="num">执行率（去年 → 今年）</th><th class="num">变化</th></tr></thead>' +
            '<tbody>' + (yoBody || '<tr><td colspan="7" class="dim">去年同期没有部门预算数据</td></tr>') + '</tbody>' +
            '<tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + moneyFmt(yo.budget) + '</td><td class="num">' + moneyFmt(yo.budgetLy) + '</td>' +
            '<td class="num">' + moneyFmt(yo.actual) + '</td><td class="num">' + moneyFmt(yo.actualLy) + '</td>' +
            '<td class="num">' + (yo.rateLy == null ? '—' : pctTxt(yo.rateLy)) + ' → ' + (yo.rate == null ? '—' : pctTxt(yo.rate)) + '</td>' +
            '<td class="num ' + (yo.deltaRate == null ? '' : (yo.deltaRate > 0.0001 ? 'neg' : 'ok')) + '">' + (yo.deltaRate == null ? '—' : ((yo.deltaRate > 0 ? '+' : '') + U.num(yo.deltaRate * 100, 1) + ' pt')) + '</td></tr></tfoot></table></div>' +
            '<div class="rpt-note">去年同期对比只列<b>今年或去年有预算/有发生额</b>的部门，状态标「仅今年」「仅去年」的说明那个部门只在一边出现（常见于今年新设或去年撤销）。变化列为执行率的百分点差：正 = 今年更接近/更超预算。' +
            (pb.from === pb.to ? '' : '<br>区间口径的去年预算 = 去年同区间各月预算相加（今年预算同理），所以「预算自己也被放大」，两边同倍放大才可比；差的是<b>执行率</b>，不是绝对金额。') +
            '</div>';
        } else {
          // v175：去年区间可能整段都在账期外（账套不满一年），说清是哪段
          var lyTxt = (pb.from === pb.to) ? U.mLabel(yo.lyFrom) : (U.mLabel(yo.lyFrom) + ' → ' + U.mLabel(yo.lyTo));
          yoyBlock = '<div class="rpt-head rpt-head-2"><h3>与去年同期对比</h3><span>' + esc(lyTxt) + '</span></div>' +
            '<div class="rpt-note">' + esc(lyTxt) + ' 不在这个账套的数据范围内，没有可比的去年同期。</div>';
        }
        // v36：每行可点，进部门下钻
        var bodyO = (ob.list || []).map(function (x) {
          return '<tr class="drill-owner' + (x.over ? ' over' : '') + '" data-owner="' + esc(x.name) + '" title="点这一行，看这个部门的预算项 / 成本 / 费用明细">' +
            '<td><span class="own-name">' + esc(x.name) + '</span><span class="drill-i">›</span>' +
            (x.items && x.items.length ? ' <span class="dim">' + esc(x.items.join('、')) + '</span>' : '') + '</td>' +
            '<td>' + (FB.ownerHead(x.name) ? esc(FB.ownerHead(x.name)) : '<span class="dim">未指定</span>') + '</td>' +
            '<td class="num">' + (x.budget ? moneyFmt(x.budget) : '<span class="dim">未下达</span>') + '</td>' +
            '<td class="num strong">' + (x.budget ? moneyFmt(x.actual) : '<span class="dim">—</span>') + '</td>' +
            '<td class="num ' + (x.over ? 'neg' : '') + '">' + pctTxt(x.rate) + '</td>' +
            '<td class="num ' + (x.gap == null ? 'dim' : (x.gap > 0 ? 'neg' : 'ok')) + '">' + (x.gap == null ? '—' : (x.gap > 0 ? '+' : '') + moneyFmt(x.gap)) + '</td>' +
            '<td class="num">' + (x.cost ? moneyFmt(x.cost) : '—') + '</td>' +
            '<td class="num">' + (x.expense ? moneyFmt(x.expense) : '—') + '</td></tr>';
        }).join('');
        box.innerHTML = '<div class="rpt-head"><h3>责任预算 · 部门预算 vs 部门实际</h3><span>' + esc(pb.label) + ' · 单位：元</span></div>' +
          '<div class="dtx-bar"><button class="btn ghost sm" data-act="owners">部门档案（把部门名对齐）</button>' +
          '<span class="dtx-bar-hint">同一个部门写成两种叫法会散成两行、各自算执行率</span></div>' +
          snapBar +
          '<div class="rpt-cash rpt-cash-3"><div><span>部门预算合计</span><b>' + moneyFmt(ob.totalBudget) + '</b></div>' +
          '<div><span>预算口径实际</span><b>' + moneyFmt(ob.totalActual) + '</b></div>' +
          '<div><span>整体执行率' + (ob.overCount ? '（' + ob.overCount + ' 个部门超）' : '') + '</span><b class="' + (ob.rate != null && ob.rate > 1 ? 'neg' : '') + '">' + pctTxt(ob.rate) + '</b></div></div>' +
          '<div class="ag-sec"><div class="ag-title">近 6 个月：整体执行率与各部门执行率走势</div>' +
          '<div class="chart-wrap" style="height:260px"><div class="chart-slot" data-chart="ownerTrend" role="img" aria-label="责任预算执行率走势图"></div></div></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>责任部门</th><th>负责人</th><th class="num">预算</th><th class="num">预算口径实际</th>' +
          '<th class="num">执行率</th><th class="num">差额（超支为正）</th><th class="num">部门成本</th><th class="num">部门费用</th></tr></thead>' +
          '<tbody>' + (bodyO || '<tr><td colspan="8" class="dim">这段时间没有预算或部门数据</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td></td><td class="num">' + moneyFmt(ob.totalBudget) + '</td><td class="num">' + moneyFmt(ob.totalActual) + '</td>' +
          '<td class="num">' + pctTxt(ob.rate) + '</td><td class="num">' + ((ob.totalActual - ob.totalBudget) > 0 ? '+' : '') + moneyFmt(ob.totalActual - ob.totalBudget) + '</td>' +
          '<td class="num">' + moneyFmt(ob.totalCost) + '</td><td class="num">' + moneyFmt(ob.totalExpense) + '</td></tr></tfoot></table></div>' +
          '<div class="rpt-head rpt-head-2"><h3>部门趋势（近 6 个月）</h3><span>一直超，还是这个月才超</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>责任部门</th><th class="num">有预算月数</th><th class="num">超支月数</th>' +
          '<th class="num">6 个月平均执行率</th><th>判断</th><th>逐月执行率</th></tr></thead><tbody>' + bodyTrend + '</tbody></table></div>' +
          yoyBlock +
          '<div class="rpt-note"><b>两个「实际」不是同一个东西，别混：</b><br>' +
          '· <b>预算口径实际</b>：跟着每个预算项自己的取数口径走（销售预算的自动实际是<b>营业收入</b>，管理预算是<b>管理费用</b>，资本预算是<b>当月新增固定资产原值</b>）。用来判断「目标完成得怎么样」。' +
          '<br>· <b>部门成本 / 部门费用</b>：按成本记录、费用记录里的「业务对象/部门」归集的明细发生额。用来判断「这个部门到底花了多少」。' +
          '<br>所以两列合计天然不相等，这不是错。' +
          (ob.noBudget ? '<br><b>还有 ' + ob.noBudget + ' 个部门只有支出没有预算</b>（如生产中心的成本归集），说明预算还没下达到这个部门——这类部门最容易失控。' : '') +
          '<br>区间口径的预算基数按「月度预算 × 期间自然月数」算，与超支清单一致。' +
          '<br><b>点任意一个部门</b>可以下钻，看这个部门的预算项（按什么口径自动取数）、成本按成本池、费用按类别到底由哪些单据组成。</div>';
        // v36：部门下钻绑定 + 留痕按钮绑定
        Array.prototype.forEach.call(box.querySelectorAll('tr.drill-owner'), function (tr) {
          tr.addEventListener('click', function () { openOwnerDrill(tr.getAttribute('data-owner'), pb.to); });
        });
        Array.prototype.forEach.call(box.querySelectorAll('.snap-bar [data-snap]'), function (b2) {
          b2.addEventListener('click', function (e2) {
            e2.stopPropagation();
            var act2 = b2.getAttribute('data-snap');
            if (act2 === 'save') {
              if (snap36 && !window.confirm(periodTxt36 + ' 已经留过痕了（' + String(snap36.at || '').slice(0, 16).replace('T', ' ') + '）。用当前数据覆盖它？覆盖后「当时的数」就找不回来了。')) return;
              var res36 = FB.ownerSnapSave(key36, { by: 'manual' });
              if (!res36.ok) { toast((isM36 ? '这个月' : '这个区间') + '还没有预算或部门数据，留痕没有意义', 'warn'); return; }
              toast((res36.existed ? '已用当前数据覆盖留痕' : '已留痕') + ' · ' + periodTxt36 + ' · ' + res36.count + ' 个部门', 'ok');
              repaint36();
            } else if (act2 === 'diff') {
              openOwnerSnapDiff(key36);
            } else if (act2 === 'del') {
              if (!window.confirm('取消 ' + periodTxt36 + ' 的留痕？取消后回到「按当前数据实时计算」，之后补单就会改掉它。')) return;
              FB.ownerSnapDel(key36);
              toast('已取消 ' + periodTxt36 + ' 的留痕', 'warn');
              repaint36();
            } else if (act2 === 'list') {
              openOwnerSnapList();
            }
          });
        });
        setTimeout(drawOwnerTrend, 60);
    }
    function paneMoney() {
      var box = mask.querySelector('#rptPane');
        // v44：钱在哪 —— 五个口袋 + 账面赚的和卡里多的差在哪
        var prm = rptPeriod(range);
        var cr = FB.cashReality(prm.to);
        var isM = (prm.from === prm.to);
        var sgn2 = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
        var kindCls = function (v) { return Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down'); };
        var pk = cr.pockets.map(function (x) {
          return '<tr>' +
            '<td>' + esc(x.name) + '</td>' +
            '<td class="num strong">' + moneyFmt(x.amount) + '</td>' +
            '<td class="num">' + U.num(x.share, 1) + '%</td>' +
            '<td class="dim">' + esc(x.note || '') + '</td></tr>';
        }).join('');
        var ow = cr.owes.map(function (x) {
          return '<tr><td>' + esc(x.name) + '</td>' +
            '<td class="num strong">' + moneyFmt(x.amount) + '</td>' +
            '<td class="dim">' + esc(x.note || '') + '</td></tr>';
        }).join('');
        var tw = cr.two.map(function (t) {
          var d = Math.round((t.cash - t.accrual) * 100) / 100;
          return '<tr class="' + (t.strong ? 'rpt-total' : '') + '">' +
            '<td>' + esc(t.name) + '</td>' +
            '<td class="num">' + moneyFmt(t.accrual) + '</td>' +
            '<td class="num">' + moneyFmt(t.cash) + '</td>' +
            '<td class="num ' + kindCls(d) + '">' + sgn2(d) + '</td></tr>';
        }).join('');
        var ld = cr.leads.map(function (x) {
          return '<li><b>' + esc(x.name) + '</b> ' + moneyFmt(x.amount) +
            ' <span class="dim">' + esc(x.note) + '</span></li>';
        }).join('');
        var gapTone = cr.gap >= 0 ? 'ok' : 'warn';
        box.innerHTML = '<div class="rpt-head"><h3>钱在哪</h3><span>' + esc(cr.label) + ' · 单位：元</span></div>' +
          '<div class="rpt-cash rpt-cash-3">' +
          '<div><span>这个月账面赚了</span><b>' + moneyFmt(cr.profit.netProfit) + '</b></div>' +
          '<div><span>卡里多了（少了）</span><b class="' + kindCls(cr.cash.net) + '">' + sgn2(cr.cash.net) + '</b></div>' +
          '<div><span>差 ' + (cr.gap >= 0 ? '（钱比利润多）' : '（钱比利润少）') + '</span><b class="' + kindCls(cr.gap) + '">' + sgn2(cr.gap) + '</b></div>' +
          '</div>' +
          (cr.transit && cr.transit.count
            ? '<div class="rpt-note-s">其中 <b>' + moneyFmt(cr.transit.amount) + '</b> 是<b>在途资金</b>（' + cr.transit.count +
              ' 笔，客户说已付、银行还没到账），这部分已从逾期与催收名单里扣掉。</div>' : '') +
          '<div class="rpt-head mt"><h3>钱在几个口袋里</h3><span>合计 = 资产合计 ' + moneyFmt(cr.totalAssets) + ' · 按资产负债表的资产侧逐项取，不会漏也不会重</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>口袋</th><th class="num">金额</th><th class="num">占资产</th><th>说明</th></tr></thead>' +
          '<tbody>' + (pk || '<tr><td colspan="4" class="dim">这个月还没有资产数据</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>资产合计</td><td class="num">' + moneyFmt(cr.totalAssets) + '</td><td class="num">100.0%</td><td></td></tr></tfoot></table></div>' +
          '<div class="rpt-head mt"><h3>这些钱不是都能动</h3><span>另一头还欠着别人 ' + moneyFmt(cr.totalLiab) + '</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>谁的钱</th><th class="num">金额</th><th>说明</th></tr></thead>' +
          '<tbody>' + (ow || '') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>负债合计</td><td class="num">' + moneyFmt(cr.totalLiab) + '</td><td class="dim">净资产（所有者权益）' + moneyFmt(cr.totalEquity) + '</td></tr></tfoot></table></div>' +
          (cr.payrollPending > 0 ? '<div class="rpt-note-s">另外：本月还有 <b>' + moneyFmt(cr.payrollPending) + '</b> 工资已计提未发 —— 工资当期进费用、发下去才走现金，所以它不在「负债合计」里，但确实是下个月要付的钱。</div>' : '') +
          '<div class="rpt-head mt"><h3>两个口径：账面 vs 卡里</h3><span>权责发生制（该收该付）　对照　收付实现制（实在收到实在付出）</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>项目</th><th class="num">账面（该收该付）</th><th class="num">现金（实收实付）</th><th class="num">差</th></tr></thead>' +
          '<tbody>' + tw + '</tbody></table></div>' +
          '<div class="rpt-head mt"><h3>为什么赚的和多的不是同一个数</h3><span>四条线索，每条都能单独核对</span></div>' +
          '<ul class="money-leads">' + ld + '</ul>' +
          (function () {
            // v45：把「钱」和「单」对上 —— 还没挂到单据上的收付在这里能看到并直接认领
            var uc = cr.unclaimed || { inLeft: 0, outLeft: 0, count: 0, list: [] };
            var urows = (uc.list || []).slice(0, 6).map(function (x) {
              return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.title || '') + '</td>' +
                '<td class="' + (x.dir === 'out' ? 'cl-out' : 'cl-in') + '">' + (x.dir === 'out' ? '付出' : '收到') + '</td>' +
                '<td class="num">' + moneyFmt(x.amount) + '</td>' +
                '<td class="num strong">' + moneyFmt(x.left) + '</td>' +
                '<td><button class="btn ghost sm" data-act="claims">去认领</button></td></tr>';
            }).join('');
            return '<div class="rpt-head mt"><h3>还没挂到单据上的收付</h3>' +
              '<span>收 ' + moneyFmt(uc.inLeft) + ' · 付 ' + moneyFmt(uc.outLeft) + ' · ' + (uc.count || 0) + ' 笔没对上单</span></div>' +
              ((uc.count || 0)
                ? '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>日期</th><th>摘要</th><th>方向</th>' +
                  '<th class="num">金额</th><th class="num">还没认</th><th></th></tr></thead><tbody>' + urows + '</tbody></table></div>'
                : '<p class="rpt-note-s">这个月的收付都能对上单据了。</p>') +
              '<div class="rpt-note-s">这一节是把「钱」和「单」缝起来的地方：认领一笔流水，就是告诉系统这笔钱收的是哪张单、付的是哪张单。' +
              '认完以后应收应付余额直接减、不会再挂一遍，勾稽也会跟着对上。</div>';
          })() +
          (function () {
            // v106：「已付无流水」—— 单据标了已付，但没有付款流水认给它（只提示，不拦）
            var pn = (FB.paidNoFlow ? FB.paidNoFlow(prm.to) : null);
            if (!pn || !pn.count) return '';
            var prow = pn.list.slice(0, 5).map(function (x) {
              return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.supplier || '（没写供应商）') + '</td>' +
                '<td class="num">' + moneyFmt(x.amount) + '</td>' +
                '<td class="num">' + moneyFmt(x.paid) + '</td>' +
                '<td class="num strong cl-out">' + moneyFmt(x.unbanked) + '</td></tr>';
            }).join('');
            return '<div class="rpt-head mt"><h3>已付、但账上没见着钱</h3>' +
              '<span>' + pn.count + ' 张单，合计 ' + moneyFmt(pn.total) + '</span></div>' +
              '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>日期</th><th>供应商</th>' +
              '<th class="num">单金额</th><th class="num">标了已付</th><th class="num">其中没走流水</th></tr></thead>' +
              '<tbody>' + prow + '</tbody></table></div>' +
              '<div class="rpt-note-s">这些人对账单导入、期初导入或手工填「已支付金额」时留下的 —— 欠供应商的钱是按单据清的，' +
              '可账上的现金还没动。如果钱确实付了，去「资金流水」补一笔付款再认领到该单；如果还没付，把「已支付金额」改回去。' +
              '<button class="btn ghost sm" data-goto="payable">去应付账款核对</button>' +
              '<button class="btn sm" data-backfill="payable">一键补付款流水</button></div>';
          })() +
          (function () {
            // v109：「已收、但钱还没进账」—— 应收侧对称清单（只提示，不拦）
            var rn = (FB.recvNoFlow ? FB.recvNoFlow(prm.to) : null);
            if (!rn || !rn.count) return '';
            var rrow = rn.list.slice(0, 5).map(function (x) {
              return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.customer || '（没写客户）') + '</td>' +
                '<td class="num">' + moneyFmt(x.amount) + '</td>' +
                '<td class="num">' + moneyFmt(x.got) + '</td>' +
                '<td class="num strong up">' + moneyFmt(x.unbanked) + '</td></tr>';
            }).join('');
            return '<div class="rpt-head mt"><h3>已收、但钱还没进账</h3>' +
              '<span>' + rn.count + ' 张单，合计 ' + moneyFmt(rn.total) + '</span></div>' +
              '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>日期</th><th>客户</th>' +
              '<th class="num">单金额</th><th class="num">标了已收</th><th class="num">其中没走流水</th></tr></thead>' +
              '<tbody>' + rrow + '</tbody></table></div>' +
              '<div class="rpt-note-s">和上面那节正好对称：这些单在账上已经结清，可卡里没有这笔钱进来。' +
              '对账单导入的「本期已收」、期初导入、手填已收都会留成这样。钱确实收到了，去「资金流水」补一笔收款再认领；' +
              '没收到就把「已收金额」改回去 —— 不然「本月收回来多少」会虚高。' +
              '<button class="btn ghost sm" data-goto="receivable">去应收账款核对</button>' +
              '<button class="btn sm" data-backfill="receivable">一键补收款流水</button></div>';
          })() +
          (function () {
            // v46：净利润 → 现金 的桥表（一行一行把账面利润调成卡里净增）
            var bg = FB.cashBridge(prm.to);   // 这里在 money 分支里，期间变量是 prm（sp 只在经营摘要分支）
            var trows = bg.terms.map(function (t, i) {
              return '<tr' + (i === 0 ? ' class="bg-first"' : '') + '><td>' + esc(t.name) + '</td>' +
                '<td class="num ' + (t.amount < 0 ? 'neg' : (t.amount > 0 ? 'pos' : '')) + '">' + moneyFmt(t.amount) + '</td>' +
                '<td class="dim">' + esc(t.note || '') + '</td></tr>';
            }).join('');
            return '<div class="rpt-head mt"><h3>净利润 → 现金：逐项调节</h3>' +
              '<span>' + esc(bg.label) + ' · ' + (bg.balanced ? '正好配上' : '还差 ' + moneyFmt(Math.abs(bg.residual))) + '</span></div>' +
              '<div class="preview-table"><table class="rpt bg-tbl"><thead><tr><th>项目</th><th class="num">金额</th><th>说明</th></tr></thead><tbody>' +
              trows +
              '<tr class="bg-sum"><td>调整后应该是多少现金净增</td><td class="num strong">' + moneyFmt(bg.total) + '</td><td class="dim">上面几项相加</td></tr>' +
              '<tr class="bg-sum"><td>现金流量表实际净增</td><td class="num strong">' + moneyFmt(bg.cashNet) + '</td><td class="dim">资金台账</td></tr>' +
              '<tr class="' + (bg.balanced ? 'bg-ok' : 'bg-diff') + '"><td>还没解释的差额</td><td class="num strong">' + moneyFmt(bg.residual) + '</td>' +
              '<td class="dim">为 0 说明每一分钱都对上了</td></tr>' +
              '</tbody></table></div>' +
              '<div class="rpt-note-s">' + esc(bg.note) + '</div>';
          })() +
          '<div class="rpt-note">' +
          '<b>这张表在看什么</b>：同一段时间，账面上「赚了多少」和卡里「多了多少」通常不是同一个数。' +
          '原因是记账按「该收该付」（开了单就算收入、收到票就算成本），而现金按「实在收到、实在付出」走。' +
          '<br><b>净额那一行</b>才是可以直接比的：账面净利润 ' + moneyFmt(cr.profit.netProfit) + ' vs 卡里净增 ' + moneyFmt(cr.cash.net) + '，差 ' + moneyFmt(cr.gap) + '。' +
          '上面两行（收入 / 成本费用）<b>不能相加减出净额差</b> —— 账面是不含增值税的，现金是含增值税的，还有代扣个税、所得税这些只进一边不进另一边的项。' +
          '<br><b>四条线索不是加总关系</b>：它们各自解释「为什么差」，但加起来不等于差额。' +
          '因为本项目里资金台账（收款/付款流水）和各模块单据（应收、成本、工资）是<b>分开录入</b>的，没有「哪笔流水是哪张单的」这层对应关系，硬凑等式只会凑出假数。' +
          '现在有了「流水认领单据」和上面的桥表：把收付认到具体的单上以后，这一行差额会越来越小；' +
          '想看「完全配平」长什么样，可以新建一本「闭环示例账套」（账套弹窗里一键生成），那本账的差额是 0。' +
          '<br><b>折旧这条要特别注意</b>：本月还有 ' + cr.pendingCount + ' 项折旧没提（合计 ' + moneyFmt(cr.pendingDep) + '）。' +
          '提了以后账面利润会变小，但卡里一分钱不变 —— 这就是「赚的」和「多的」天然会拉开的地方。' +
          (!isM ? '<br><b>期间</b>：上方数字固定按<b>期间末月（' + esc(cr.label) + '）单月</b>口径；要按区间看得把「本月」切回来。' : '') +
          '</div>';
    }
    function paneCost() {
      var box = mask.querySelector('#rptPane');
        // v29：标准成本 vs 实际 —— 材料 / 人工 / 制造费用三段差异
        var prc = rptPeriod(range);
        var cc = (prc.from === prc.to) ? FB.costStdCompare(prc.to) : FB.costStdCompareRange(prc.from, prc.to);
        var hasStd = cc.standard != null;
        var sgn = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
        var vCls = function (v) { return v == null ? 'dim' : (Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down')); };
        var body3 = cc.rows.map(function (r) {
          var v = (r.std == null) ? null : r.actual - r.std;
          var pct = (r.std == null || !r.std) ? null : (r.actual - r.std) / Math.abs(r.std) * 100;
          return '<tr class="drill" data-costseg="' + r.k + '" title="点这一行看是哪几条成本记录贡献的差异">' +
            '<td>' + esc(r.name) + ' <span class="drill-i">›</span></td>' +
            '<td class="num strong">' + moneyFmt(r.actual) + '</td>' +
            '<td class="num">' + (r.std == null ? '<span class="dim">未设标准</span>' : moneyFmt(r.std)) + '</td>' +
            '<td class="num ' + vCls(v) + '">' + (v == null ? '—' : sgn(v)) + '</td>' +
            '<td class="num ' + vCls(v) + '">' + (pct == null ? '—' : (pct > 0 ? '+' : '') + U.num(pct, 1) + '%') + '</td></tr>';
        }).join('');
        var totV = cc.variance;
        // v32：按物料汇总 —— 哪种料超支最多、是买贵了还是用多了
        var bm = (prc.from === prc.to) ? FB.costByMaterial(prc.to) : FB.costByMaterialRange(prc.from, prc.to);
        var bodyM = bm.groups.map(function (g) {
          return '<tr class="drill-mat" data-mat="' + esc(g.name) + '" title="点这一行看这个物料下的成本记录">' +
            '<td>' + esc(g.name) + (g.matched ? '' : ' <span class="dim">未匹配物料表</span>') + ' <span class="drill-i">›</span></td>' +
            '<td class="num">' + (g.qty ? g.qty + (g.unit ? ' ' + esc(g.unit) : '') : '—') +
              (g.stdQty ? '<span class="dim"> / ' + g.stdQty + '</span>' : '') + '</td>' +
            '<td class="num strong">' + moneyFmt(g.amount) + '</td>' +
            '<td class="num">' + (g.standard == null ? '<span class="dim">未设标准</span>' : moneyFmt(g.standard)) + '</td>' +
            '<td class="num ' + vCls(g.variance) + '">' + (g.variance == null ? '—' : sgn(g.variance)) + '</td>' +
            '<td class="num ' + vCls(g.priceVar) + '">' + (g.priceVar == null ? '—' : sgn(g.priceVar)) + '</td>' +
            '<td class="num ' + vCls(g.qtyVar) + '">' + (g.qtyVar == null ? '—' : sgn(g.qtyVar)) + '</td></tr>';
        }).join('');
        // v33：按部门（承担主体）汇总 —— 谁在花钱
        var bp = (prc.from === prc.to) ? FB.costByParty(prc.to) : FB.costByPartyRange(prc.from, prc.to);
        var bodyP = bp.parties.map(function (g) {
          return '<tr>' +
            '<td>' + esc(g.name) + '</td>' +
            '<td class="num">' + g.count + '</td>' +
            '<td class="num strong">' + moneyFmt(g.amount) + '</td>' +
            '<td class="num">' + U.num(g.share * 100, 1) + '%</td>' +
            '<td class="num">' + moneyFmt(g.qty) + '</td>' +
            '<td class="num">' + (g.standard == null ? '<span class="dim">未设标准</span>' : moneyFmt(g.standard)) + '</td>' +
            '<td class="num ' + vCls(g.variance) + '">' + (g.variance == null ? '—' : sgn(g.variance)) + '</td></tr>';
        }).join('');
        box.innerHTML = '<div class="rpt-head"><h3>成本差异分析</h3><span>' + esc(prc.label) + ' · 单位：元</span></div>' +
          '<div class="rpt-cash rpt-cash-3"><div><span>实际成本</span><b>' + moneyFmt(cc.actual) + '</b></div>' +
          '<div><span>标准成本</span><b>' + (hasStd ? moneyFmt(cc.standard) : '未设标准') + '</b></div>' +
          '<div><span>差异' + (hasStd && cc.rate != null ? '（' + (cc.rate > 0 ? '+' : '') + U.num(cc.rate, 1) + '%）' : '') + '</span><b class="' + vCls(totV) + '">' + (hasStd ? sgn(totV) : '—') + '</b></div></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>成本性质</th><th class="num">实际成本</th><th class="num">标准成本</th><th class="num">差异</th><th class="num">幅度</th></tr></thead>' +
          '<tbody>' + body3 + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + moneyFmt(cc.actual) + '</td><td class="num">' + (hasStd ? moneyFmt(cc.standard) : '—') + '</td>' +
          '<td class="num ' + vCls(totV) + '">' + (hasStd ? sgn(totV) : '—') + '</td>' +
          '<td class="num ' + vCls(totV) + '">' + (hasStd && cc.rate != null ? (cc.rate > 0 ? '+' : '') + U.num(cc.rate, 1) + '%' : '—') + '</td></tr></tfoot></table></div>' +
          '<div class="rpt-head mt"><h3>按物料看</h3><span>哪种料超支最多 · 按差异绝对值排序</span></div>' +
          '<div class="preview-table"><table class="rpt mat-sum"><thead><tr><th>物料</th><th class="num">实际 / 标准用量</th>' +
          '<th class="num">实际金额</th><th class="num">标准金额</th><th class="num">差异</th><th class="num">价格差异</th><th class="num">用量差异</th></tr></thead>' +
          '<tbody>' + (bodyM || '<tr><td colspan="7" class="dim">这段时间没有成本记录</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td></td><td class="num">' + moneyFmt(bm.amount) + '</td>' +
          '<td class="num">' + (bm.standard == null ? '—' : moneyFmt(bm.standard)) + '</td>' +
          '<td class="num ' + vCls(bm.variance) + '">' + (bm.variance == null ? '—' : sgn(bm.variance)) + '</td>' +
          '<td colspan="2"></td></tr></tfoot></table></div>' +
          '<div class="rpt-head mt"><h3>按部门看（承担主体）</h3><span>谁在花钱 · 按归集金额排序</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>部门 / 承担主体</th><th class="num">笔数</th>' +
          '<th class="num">归集成本</th><th class="num">占比</th><th class="num">业务量</th><th class="num">标准成本</th><th class="num">差异</th></tr></thead>' +
          '<tbody>' + (bodyP || '<tr><td colspan="7" class="dim">这段时间没有成本记录</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + bp.count + '</td><td class="num">' + moneyFmt(bp.amount) + '</td>' +
          '<td class="num">100.0%</td><td></td>' +
          '<td class="num">' + (bp.hasStd ? moneyFmt(bp.parties.reduce(function (a, g) { return a + (g.standard || 0); }, 0)) : '—') + '</td>' +
          '<td class="num ' + vCls(bp.variance) + '">' + (bp.variance == null ? '—' : sgn(bp.variance)) + '</td></tr></tfoot></table></div>' +
          '<div class="rpt-note">' +
          '<b>按部门看</b>：按成本记录的「业务对象/部门」归集，回答「哪个部门承担了多少成本」。和「按物料看」是同一批数据的两种切法，合计必然一致。' +
          '<br><b>按物料看</b>：事项名里能对上「物料标准表」的物料名（长名优先）就归到这个物料下，对不上的按成本池单列（如「其他 · 直接人工」），<b>不会把不同计量的用量加在一起</b>。点任意一行可以看这个物料下的成本记录。' +
          '<br><b>怎么读</b>：差异 = 实际 − 标准。<b>正数 = 超支（不利）</b>，负数 = 低于标准（有利、省钱）。颜色只表示金额高低，不代表责任归属——产量结构变了也会让材料差异变正。' +
          '<br><b>标准从哪来</b>：①成本记录上填了「单位标准成本」→ 标准 = 单位标准 × 当月业务量（本表当前口径：' + (cc.stdSource === 'unit' ? '<b>逐条单位标准</b>' : cc.stdSource === 'budget' ? '<b>预算模块里的标准成本</b>（按各段实际占比拆分，仅供参考）' : '<b>未设标准</b>') + '）；' +
          '②没填就看「预算管理」里业务维度为「标准成本」的那笔数。' +
          '<br><b>没设标准的那一段只显示实际</b>，不参与合计差异，避免把「没设标准」当成「省了钱」。想用起来：在成本模块给每条记录填「单位标准成本」，或到预算模块加一条维度为「标准成本」的月度预算。' +
          '<br><b>口径</b>：实际成本取成本模块当月归集额（含「折旧归集」那条制造费用，<b>不再叠加折旧计提</b>，否则制造费用会算两遍）。' +
          '<br><b>点上面任意一行</b>可以下钻，看是哪几条成本记录把差异拉开的（有标准单价/标准用量的记录会拆成价格差异与用量差异）。' +
          '</div>';
        Array.prototype.forEach.call(box.querySelectorAll('tr.drill'), function (tr) {
          tr.addEventListener('click', function () { openCostDrill(prc, tr.getAttribute('data-costseg')); });
        });
        Array.prototype.forEach.call(box.querySelectorAll('tr.drill-mat'), function (tr) {
          var nm = tr.getAttribute('data-mat');
          var grp = bm.groups.filter(function (g) { return g.name === nm; })[0];
          tr.addEventListener('click', function () { openMaterialDrill(prc, nm, grp ? grp.ids : []); });
        });
    }
    /* v286：业务线利润率 —— 回答「哪块业务赚钱、哪块摊了费用还亏」。
       数据全来自 FB.bizLineProfit(m)（收入按利润表凭证 6001/6051 分线，成本费用按收入占比分摊）。 */
    function paneBizline() {
      var box = mask.querySelector('#rptPane');
      var p = rptPeriod(range);
      var acc = {}, order = [];
      FB.MONTHS.forEach(function (m2) {
        if (m2 < p.from || m2 > p.to) return;
        var r = FB.bizLineProfit(m2);
        (r.rows || []).forEach(function (x) {
          if (!acc[x.name]) { acc[x.name] = { name: x.name, rev: 0, cost: 0, expense: 0, grossProfit: 0, opProfit: 0, count: 0 }; order.push(x.name); }
          var a = acc[x.name];
          a.rev += x.rev; a.cost += x.cost; a.expense += x.expense;
          a.grossProfit += x.grossProfit; a.opProfit += x.opProfit; a.count += x.count;
        });
      });
      var rows = order.map(function (k) {
        var a = acc[k];
        return {
          name: a.name, rev: Math.round(a.rev * 100) / 100, cost: Math.round(a.cost * 100) / 100,
          expense: Math.round(a.expense * 100) / 100, grossProfit: Math.round(a.grossProfit * 100) / 100,
          opProfit: Math.round(a.opProfit * 100) / 100, count: a.count
        };
      });
      var totRev = 0, totCost = 0, totExp = 0, totGross = 0, totOp = 0;
      rows.forEach(function (x) {
        totRev += x.rev; totCost += x.cost; totExp += x.expense; totGross += x.grossProfit; totOp += x.opProfit;
      });
      totRev = Math.round(totRev * 100) / 100; totCost = Math.round(totCost * 100) / 100;
      totExp = Math.round(totExp * 100) / 100; totGross = Math.round(totGross * 100) / 100; totOp = Math.round(totOp * 100) / 100;
      rows.forEach(function (x) { x.share = totRev > 0.005 ? x.rev / totRev : 0; });
      rows.sort(function (a2, b2) { return b2.rev - a2.rev; });
      var tbody = rows.map(function (x) {
        return '<tr><td>' + esc(x.name) + '</td>' +
          '<td class="num">' + moneyFmt(x.rev) + '</td><td class="num">' + (x.share * 100).toFixed(1) + '%</td>' +
          '<td class="num">' + moneyFmt(x.cost) + '</td><td class="num">' + moneyFmt(x.grossProfit) + '</td>' +
          '<td class="num">' + (x.rev > 0.005 ? (x.grossProfit / x.rev * 100).toFixed(1) + '%' : '—') + '</td>' +
          '<td class="num">' + moneyFmt(x.expense) + '</td><td class="num">' + moneyFmt(x.opProfit) + '</td>' +
          '<td class="num">' + (x.rev > 0.005 ? (x.opProfit / x.rev * 100).toFixed(1) + '%' : '—') + '</td></tr>';
      }).join('') || '<tr><td colspan="9" class="dim">这个期间没有收入，算不出业务线利润。</td></tr>';
      var tot = rows.length ? '<tr class="rpt-total"><td>合计</td>' +
        '<td class="num">' + moneyFmt(totRev) + '</td><td class="num">100%</td>' +
        '<td class="num">' + moneyFmt(totCost) + '</td><td class="num">' + moneyFmt(totGross) + '</td>' +
        '<td class="num">' + (totRev > 0.005 ? (totGross / totRev * 100).toFixed(1) + '%' : '—') + '</td>' +
        '<td class="num">' + moneyFmt(totExp) + '</td><td class="num">' + moneyFmt(totOp) + '</td>' +
        '<td class="num">' + (totRev > 0.005 ? (totOp / totRev * 100).toFixed(1) + '%' : '—') + '</td></tr>' : '';
      box.innerHTML = '<div class="rpt-head"><h3>业务线利润</h3><span>' + esc(p.label) + ' · 单位：元</span></div>' +
        '<div class="rpt-note">按收入单据上的「业务维度」分线。收入合计 = 利润表的营业收入（凭证 6001/6051 口径，自动对得上）；' +
        '成本、期间费用、工资、税金及附加没有业务维度，<b>按各线收入占比分摊</b> —— 所以这是「结构参考」，不是「项目成本核算」。' +
        '要看准某条线的真实成本，得在费用/工资单据上自己填「业务维度」并且之后另做归集。</div>' +
        '<div class="rpt-table-wrap"><table class="data bizline-tbl"><caption class="sr-only">业务线利润</caption>' +
        '<thead><tr><th scope="col">业务线</th><th scope="col">营业收入</th><th scope="col">收入占比</th><th scope="col">营业成本（分摊）</th>' +
        '<th scope="col">毛利</th><th scope="col">毛利率</th><th scope="col">期间费用+工资+税金（分摊）</th><th scope="col">营业利润</th><th scope="col">营业利润率</th></tr></thead>' +
        '<tbody>' + tbody + tot + '</tbody></table></div>' +
        '<div class="rpt-cash rpt-cash-4">' +
        '<div><span>营业收入</span><b>' + moneyFmt(totRev) + '</b></div>' +
        '<div><span>毛利 / 毛利率</span><b>' + moneyFmt(totGross) + ' · ' + (totRev > 0.005 ? (totGross / totRev * 100).toFixed(1) + '%' : '—') + '</b></div>' +
        '<div><span>营业利润 / 利润率</span><b>' + moneyFmt(totOp) + ' · ' + (totRev > 0.005 ? (totOp / totRev * 100).toFixed(1) + '%' : '—') + '</b></div>' +
        '<div><span>业务线数</span><b>' + rows.length + '</b></div></div>';
    }

    function pane() {
      var box = mask.querySelector('#rptPane');
      if (tab === 'summary') { paneSummary(); return; }
      if (tab === 'bizline') { paneBizline(); return; }
      if (tab === 'income') {
        var p = rptPeriod(range);
        var is = reportData(p).is;
        box.innerHTML = '<div class="rpt-head"><h3>利润表</h3><span>' + esc(is.label) + ' · 单位：元</span></div>' + reportTable(is.rows) +
          '<div class="rpt-cash rpt-cash-3"><div><span>营业收入</span><b>' + moneyFmt(is.rev) + '</b></div>' +
          '<div><span>净利润</span><b>' + moneyFmt(is.netProfit) + '</b></div>' +
          '<div><span>净利率</span><b>' + (is.rev ? U.num(is.netProfit / is.rev * 100, 2) + '%' : '—') + '</b></div></div>' +
          '<div class="rpt-note">营业收入取「收入管理」，营业成本取「成本核算」，销售 / 管理 / 研发费用按「费用报销」的预算科目拆分，职工薪酬取「工资管理」，税金及附加与所得税费用取「税务管理」。' +
          (range === 'month' ? '' : '累计口径是逐月金额直接相加（所得税也逐月相加），所以累计净利润恒等于各月净利润之和，可以一条条核对回去。') +
          '<br>按《小企业会计准则》第八十一条：费用按功能分类列报；<b>增值税是价外税，不进利润表</b>；<b>企业所得税在营业利润之下单列为「所得税费用」</b>，直接取税务模块的「企业所得税计提」数，不再按税率估算；个人所得税属代扣代缴，也不进利润表。职工薪酬单列一行——严格准则下它含在营业成本与期间费用里，本系统为便于核对单独列示，注意营业成本中的「直接人工」与它不可重复理解。</div>';
      } else if (tab === 'balance') {
        var pp = rptPeriod(range);
        var bs = reportData(pp).bs;
        box.innerHTML = '<div class="rpt-head"><h3>资产负债表</h3><span>' + esc(bs.label) + ' · 单位：元</span></div>' +
          '<div class="rpt-two">' +
          '<div><div class="rpt-sub">资产</div>' + reportTable(bs.assets) + '</div>' +
          '<div><div class="rpt-sub">负债及所有者权益</div>' + reportTable(bs.liabs.concat([{ label: '—', value: '' }]).concat(bs.equity)) + '</div>' +
          '</div>' +
          '<div class="rpt-check ' + (bs.balanced ? 'ok' : 'bad') + '">' + (bs.balanced ? '✔ 资产 = 负债 + 所有者权益，报表平衡' : '⚠ 报表未平衡，请检查期初余额与该月数据') + '</div>' +
          (bs.isStale ? '<div class="rpt-note warn">该期间最后有数据的月份是 ' + esc(U.mLabel(bs.asOf)) + '，' + esc(U.mLabel(bs.periodTo)) + ' 还没有业务发生，余额按上月结转，所以期末数取自 ' + esc(U.mLabel(bs.asOf)) + '。</div>' : '') +
          '<div class="rpt-note">货币资金与应收账款取各模块月末余额；固定资产按期初原值/折旧 + 截至本月资产模块新增计算；「应交税费」取税务模块截至本月的未缴税额（计提 − 已缴）；所有者权益按第五十三条列示实收资本、资本公积、盈余公积、本年利润、未分配利润，合计为倒挤值（资产 − 负债），实收资本等可在「月结与期初」中维护。资产负债表是时点数，季度/年度口径取「期末月」，不累加。</div>';
      } else if (tab === 'cash') {
        var pc = rptPeriod(range);
        var cf = reportData(pc).cf;
        box.innerHTML = '<div class="rpt-head"><h3>现金流量表</h3><span>' + esc(cf.label) + ' · 单位：元</span></div>' + reportTable(cf.rows) +
          '<div class="rpt-head rpt-head-2"><h3>现金余额</h3></div>' +
          '<div class="rpt-cash"><div><span>期初现金</span><b>' + moneyFmt(cf.begin) + '</b></div><div><span>本期净增加</span><b>' + moneyFmt(cf.net) + '</b></div><div><span>期末现金</span><b>' + moneyFmt(cf.end) + '</b></div></div>' +
          '<div class="rpt-note">经营收支直接取「资金管理」台账（台账就是现金日记账），不再叠加收款、费用等模块，避免重复计算。按《小企业会计准则》第八十二条～八十五条分三类列报，经营类单列「销售商品、提供劳务收到的现金」「购买商品、接受劳务支付的现金」「支付给职工以及为职工支付的现金」「支付的各项税费」，分类依据是台账里的事项名称（如「工资发放」「税费划转」「供应商付款」「设备采购」）。净增加额以资金台账月末余额与上月末余额之差为准，筹资及其他为轧差项，所以三段净额合计恒等于净增加额。</div>';
      } else if (tab === 'cmp') {
        // v18：同比环比 —— 老板最常问的那句「比去年这时候好还是差」
        var cm0 = ST.month, cy = +cm0.slice(0, 4), cmn = +cm0.slice(5);
        var pm0 = cmn === 1 ? (cy - 1) + '-12' : cy + '-' + (cmn - 1 < 10 ? '0' : '') + (cmn - 1);
        var ly0 = (cy - 1) + cm0.slice(4);
        var st0 = FB.incomeStatement(cm0), st1 = FB.incomeStatement(pm0), st2 = FB.incomeStatement(ly0);
        function rowOf(st, label) {
          for (var i = 0; i < st.rows.length; i++) if (st.rows[i].label === label) return +st.rows[i].value || 0;
          return 0;
        }
        var labs = [];
        st0.rows.forEach(function (r) {
          if (typeof r.value === 'number' && labs.indexOf(r.label) < 0) labs.push(r.label);
        });
        function pctCell(diff, base) {
          if (!base) return '<td class="num dim">—</td>';
          var p = diff / Math.abs(base) * 100;
          var cls = Math.abs(p) < 0.05 ? 'dim' : (p > 0 ? 'up' : 'down');
          return '<td class="num ' + cls + '">' + (p > 0 ? '+' : '') + U.num(p, 1) + '%</td>';
        }
        function diffCell(diff) {
          if (!diff) return '<td class="num dim">—</td>';
          return '<td class="num ' + (diff > 0 ? 'up' : 'down') + '">' + (diff > 0 ? '+' : '') + moneyFmt(diff) + '</td>';
        }
        var bodyC = labs.map(function (lb) {
          var v0 = rowOf(st0, lb), v1 = rowOf(st1, lb), v2 = rowOf(st2, lb);
          return '<tr><td>' + esc(lb) + '</td><td class="num strong">' + moneyFmt(v0) + '</td>' +
            '<td class="num">' + moneyFmt(v1) + '</td>' + diffCell(v0 - v1) + pctCell(v0 - v1, v1) +
            '<td class="num">' + moneyFmt(v2) + '</td>' + diffCell(v0 - v2) + pctCell(v0 - v2, v2) + '</tr>';
        }).join('');
        box.innerHTML = '<div class="rpt-head"><h3>利润表 · 同比环比</h3><span>' + esc(U.mLabel(cm0)) + ' vs ' + esc(U.mLabel(pm0)) + ' vs ' + esc(U.mLabel(ly0)) + ' · 单位：元</span></div>' +
          '<div class="preview-table"><table class="rpt cmp"><thead><tr><th>项目</th>' +
          '<th class="num">' + esc(U.mLabel(cm0)) + '</th><th class="num">' + esc(U.mLabel(pm0)) + '</th>' +
          '<th class="num">环比</th><th class="num">幅度</th>' +
          '<th class="num">' + esc(U.mLabel(ly0)) + '</th><th class="num">同比</th><th class="num">幅度</th></tr></thead>' +
          '<tbody>' + (bodyC || '<tr><td colspan="8" class="dim">本月还没有利润表数据</td></tr>') + '</tbody></table></div>' +
          '<div class="rpt-note">环比 = 本月 − 上月，同比 = 本月 − 上年同期；幅度 = 差额 ÷ 对比期绝对值。<b>颜色只表示数字升降，不表示好坏</b>——收入、利润升是好事，成本、费用升要盯。<br>' +
          '上年同期取 <b>' + esc(U.mLabel(ly0)) + '</b>；该月没有数据时各列为 0，幅度显示「—」。</div>';
      } else if (tab === 'budget') { paneBudget();
      } else if (tab === 'money') { paneMoney();
      } else if (tab === 'ticket') {
        // v71：票账差异 —— 开了票没确认收入 / 确认了收入没开票，各多少、配对了多少
        var tPr = rptPeriod(range);   // 这一支不能借 prm（它只在「钱在哪」分支里赋值）
        var tb = FB.ticketBookDiff(tPr.to);
        var tsum = function (label, val, sub, tone) {
          return '<div class="tk-card"><div class="tk-l">' + esc(label) + '</div>' +
            '<div class="tk-v ' + (tone || '') + '">' + moneyFmt(val) + '</div>' +
            '<div class="tk-s">' + esc(sub) + '</div></div>';
        };
        var tbody = tb.rows.map(function (x) {
          var why = Math.abs(x.net) < 0.005 ? '两边对平'
            : (x.net > 0 ? ('开票比确认收入多 ' + moneyFmt(x.net) + '（预开票 / 上期收入本期开票）')
              : ('还有 ' + moneyFmt(-x.net) + ' 收入没开票'));
          return '<tr><td>' + esc(x.party) + '</td>' +
            '<td class="num">' + moneyFmt(x.rev) + '</td>' +
            '<td class="num">' + moneyFmt(x.billOut) + '</td>' +
            '<td class="num">' + (x.over > 0.005 ? moneyFmt(x.over) : '—') + '</td>' +
            '<td class="num">' + (x.under > 0.005 ? moneyFmt(x.under) : '—') + '</td>' +
            '<td class="num">' + (x.paired > 0.005 ? moneyFmt(x.paired) : '—') + '</td>' +
            '<td class="dim">' + esc(why) + '</td></tr>';
        }).join('');
        body = '<div class="tk-cards">' +
          tsum('已开票、还没确认收入', tb.overAll, '票开了，收入还没确认（预开票）', tb.overAll > 0.005 ? 'warn' : '') +
          tsum('已确认收入、还没开票', tb.underAll, '收入确认了，票还没开（不开票也算）', tb.underAll > 0.005 ? 'warn' : '') +
          tsum('本月已配对', tb.pairedAll, tb.pairCnt + ' 张票配上了单据', 'ok') +
          '</div>' +
          (tb.rows.length ? '<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th>' +
            '<th class="num">确认收入</th><th class="num">销项票面</th>' +
            '<th class="num">已开票未确认</th><th class="num">已确认未开票</th><th class="num">已配对</th><th>说明</th></tr></thead><tbody>' +
            tbody + '</tbody></table></div>'
            : '<div class="adv-note">' + esc(tPr.to) + ' 这个月既没有确认收入、也没有销项票。</div>') +
          '<div class="rpt-note-s">差额不是错误，是<b>开票与确认收入的时间差</b>：先开票后发货、或先发货后开票，两边就会差一笔。' +
          '想看当月并排去「收入 × 开票对照」；想减少差异，用那里的「配票」把票和单据对上，这一页的「已配对」就会动。' +
          '收入与应收只认对账单，发票怎么开都不改收入 —— 这是 v67 定下的口径。</div>';
        box.innerHTML = body;
      } else if (tab === 'cost') { paneCost();
      } else {
        // v16：折旧表 —— 每台资产的月折旧、已提累计、净值、剩余月数
        var pd = rptPeriod(range);
        var dm = pd.to;
        var rows2 = FB.depreciationSchedule(dm);
        var totOrig = rows2.reduce(function (a, r) { return a + r.original; }, 0);
        var totAcc = rows2.reduce(function (a, r) { return a + r.acc; }, 0);
        var totMonth = rows2.reduce(function (a, r) { return a + (r.done ? 0 : r.plan); }, 0);
        var body2 = rows2.length ? rows2.map(function (r) {
          return '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.category || '—') + '</td>' +
            '<td class="num">' + moneyFmt(r.original) + '</td><td class="num">' + r.life + '</td>' +
            '<td class="num">' + moneyFmt(r.monthly) + '</td>' +
            '<td class="num">' + (r.done ? '已提' : moneyFmt(r.plan)) + '</td>' +
            '<td class="num">' + moneyFmt(r.acc) + '</td>' +
            '<td class="num strong">' + moneyFmt(r.net) + '</td>' +
            '<td class="num">' + r.remainMonths + '</td>' +
            '<td>' + esc(r.state) + (r.disposedAt ? '<i class="pst-note">' + esc(r.disposedAt) + '</i>' : '') + '</td></tr>';
        }).join('') : '<tr><td colspan="10" class="dim">还没有录入固定资产</td></tr>';
        box.innerHTML = '<div class="rpt-head"><h3>折旧表</h3><span>' + esc(U.mLabel(dm)) + ' · 单位：元</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>资产</th><th>类别</th><th class="num">原值</th><th class="num">年限</th>' +
          '<th class="num">月折旧</th><th class="num">本月</th><th class="num">累计折旧</th><th class="num">净值</th>' +
          '<th class="num">剩余月数</th><th>状态</th></tr></thead><tbody>' + body2 + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td></td><td class="num">' + moneyFmt(totOrig) + '</td><td></td><td></td>' +
          '<td class="num">' + moneyFmt(totMonth) + '</td><td class="num">' + moneyFmt(totAcc) + '</td>' +
          '<td class="num">' + moneyFmt(totOrig - totAcc) + '</td><td></td><td></td></tr></tfoot></table></div>' +
          '<div class="rpt-cash rpt-cash-3"><div><span>原值合计</span><b>' + moneyFmt(totOrig) + '</b></div>' +
          '<div><span>累计折旧</span><b>' + moneyFmt(totAcc) + '</b></div>' +
          '<div><span>净值</span><b>' + moneyFmt(totOrig - totAcc) + '</b></div></div>' +
          '<div class="rpt-note">按直线法：月折旧 = 原值 ÷ 折旧年限 ÷ 12。当月增加的资产下月起提，处置当月照提、次月停提；「本月」列显示本月计划额或「已提」。净值 = 原值 − 累计折旧，与资产负债表固定资产净值口径一致；单台明细到「固定资产」列表点卡片图标看。</div>';
      }
    }
    pane();
    /* v113：报表弹窗里的行内按钮统一在这里接。
       顺带修一个真 bug：v106/v109 放的「去应付账款核对」「去应收账款核对」两个
       data-goto 按钮，报表弹窗从来没绑过 [data-goto] 的点击 —— 点了没反应。
       现在连同「一键补流水」一起走一个委托。 */
    mask.addEventListener('click', function (e) {
      var bf = e.target.closest('[data-backfill]');
      if (bf) {
        /* 期间取当前选中的那段（range 是本函数的变量，prm 只在 pane() 里，拿不到） */
        var rp = rptPeriod(range);
        openBackfill(rp.to, bf.getAttribute('data-backfill'));
        return;
      }
      var dr = e.target.closest('[data-drill]');
      if (dr) {
        var rp2 = rptPeriod(range);
        openReportDrill(rp2.from, rp2.to, dr.getAttribute('data-drill'));
        return;
      }
      var gg = e.target.closest('[data-gap-guide]');
      if (gg) {
        closeModal(mask);
        openGapGuide(gg.getAttribute('data-gap-guide'));
        return;
      }
      var vck = e.target.closest('[data-vcheck]');
      if (vck) {
        closeModal(mask);
        openVoucherCheck(vck.getAttribute('data-vcheck'));
        return;
      }
      var vlBtn = e.target.closest('[data-vlist]');
      if (vlBtn) {
        closeModal(mask);
        var vlAc = vlBtn.getAttribute('data-vacct');
        openVoucherList(vlBtn.getAttribute('data-vlist'), vlAc ? {
          accts: vlAc.split(','), label: vlBtn.getAttribute('data-vlabel') || ''
        } : null);
        return;
      }
      var adjc = e.target.closest('[data-adjcenter]');
      if (adjc) {
        closeModal(mask);
        openAdjustCenter(adjc.getAttribute('data-adjcenter'));
        return;
      }
      var g = e.target.closest('[data-goto]');
      if (g) {
        var k = g.getAttribute('data-goto');
        closeModal(mask);
        go(k);
      }
    });

    mask.querySelector('#rptExport').addEventListener('click', function () { exportReports(range); });
    mask.querySelector('#rptPack').addEventListener('click', function () { exportMonthPack(range); });
    mask.querySelector('#rptPrint').addEventListener('click', function () { printReports(range); });
    var rptAllBtn = mask.querySelector('#rptPrintAll');
    if (rptAllBtn) rptAllBtn.addEventListener('click', function () { printReports(range, { detail: true }); });
    var shBtn = mask.querySelector('#rptSheet');
    if (shBtn) shBtn.addEventListener('click', function () { closeModal(mask); openShareholderSheet(); });
    var rptBasisBtn = mask.querySelector('#rptBasis');
    if (rptBasisBtn) rptBasisBtn.addEventListener('click', function () { openBasis(); });
    $$('#rptTabs .tab', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        tab = b.getAttribute('data-tab');
        $$('#rptTabs .tab', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        // v11：三个 tab 都支持切换期间（资产负债表取期末，现金流量表走区间累计）
        mask.querySelector('#rptRange').style.display = '';
        pane();
      });
    });
    $$('#rptRange .seg-btn', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        range = b.getAttribute('data-r');
        $$('#rptRange .seg-btn', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        pane();
      });
    });
  }


  /* ---------------- v113：一键补流水（预演 → 一次补 → 一次撤） ----------------
     体检和「钱在哪」都会列出「单清了、钱没动」。修法要么补流水、要么改回已收已付。
     以前补流水是「手录一笔 + 再认领一次」，20 张单 40 步。这里一次做完，且先预演。
     日期默认取单据日期（对账单导入的单本来没有收款日，填月末会把现金曲线画歪），
     每一行都能改；整批只记一条撤销。 */
  /* ---------- v198：差额从哪来（逐笔给出补挂建议） ----------
     报表可信度说「差多少」，这里回答「哪几笔、怎么补」。
     每笔都先判过风险：已有挂单流水 / 对账单同批次流水的，按资金补齐只打标记、不再造钱；
     剩下的按往来补齐（只建未收/未付的差额）；已关账的月份只提示「先重开本月」。 */
  function openGapGuide(month) {
    var g = FB.unlinkedGuide(month);
    if (!g || !g.count) {
      toast(U.mLabel(month) + ' 没有未落点的收入/费用、也没有只挂了往来没记损益的单 —— 差额不是这批单造成的（多为收回前期应收/应付）', 'ok');
      return null;
    }
    var body = '<p class="rpt-note-s">下面 ' + g.count + ' 笔合计缺口 ' + moneyFmt(g.amount) + '。' +
      '逐笔看建议再补：<b>已有流水</b>的按资金补齐只打标记、不会再造一条钱；其余按往来补齐，只建未收/未付的那部分；' +
      '<b>只有往来、没记损益</b>的单（手工建应收/应付）补一张同额收入/费用单，只补损益、不造钱。' +
      (g.blocked ? '<br><b>' + g.blocked + ' 笔在本月已关账</b>：先在「月结向导」重开本月，再补。' : '') + '</p>' +
      '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr>' +
      '<th>日期</th><th>单据</th><th>对象</th><th class="num">金额</th><th class="num">已收付</th><th class="num">缺口</th>' +
      '<th>建议</th><th style="width:160px"></th></tr></thead><tbody>' +
      g.items.map(function (x, i) {
        return '<tr data-i="' + i + '">' +
          '<td>' + esc(x.date) + '</td>' +
          '<td>' + (x.mod === 'income' ? '<span class="up">收入</span>'
            : (x.mod === 'expense' ? '<span class="cl-out">费用</span>'
              : (x.mod === 'receivable' ? '<span class="up">应收</span>' : '<span class="cl-out">应付</span>'))) +
          ' ' + esc(x.title || '—') + '</td>' +
          '<td>' + esc(x.party || '（没写单位）') + '</td>' +
          '<td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td class="num">' + moneyFmt(x.actual) + '</td>' +
          '<td class="num strong">' + moneyFmt(x.gap) + '</td>' +
          '<td class="dim">' + esc(x.advice) + '</td>' +
          '<td>' + (x.closed ? '<span class="dim">已关账</span>' :
            (x.mode === 'docpnl'
              ? '<button class="btn ghost sm" data-link="docpnl">补损益单</button>'
              : '<button class="btn ghost sm" data-link="fund">按资金补齐</button> ' +
                '<button class="btn ghost sm" data-link="arap">按往来补齐</button>')) + '</td></tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">补完回「三大财务报表 → 经营摘要」看「报表可信度」，差额会往下走；' +
      '整批只记一条撤销，补错了在「操作历史」里撤一次就全退。</div>';
    var mask = modal({
      eyebrow: '差额从哪来',
      title: U.mLabel(month) + '：' + g.count + ' 笔还没落点',
      sub: '合计缺口 ' + moneyFmt(g.amount) + ' · 建议按资金 ' + g.fundable + ' 笔 / 按往来 ' + g.arapable + ' 笔' +
        (g.docable ? ' / 补损益 ' + g.docable + ' 笔' : '') +
        (g.dupRisk ? ' · 其中 ' + g.dupRisk + ' 笔已有流水，不会重复造钱' : ''),
      body: body,
      footer: '<button class="btn ghost" data-close>先不补</button>' +
        (g.blocked === g.count ? '' : '<button class="btn primary" id="gapGo">按建议全部补齐</button>')
    });
    mask.addEventListener('click', function (e) {
      var b = e.target.closest('[data-link]');
      if (!b) return;
      var tr = b.closest('tr[data-i]');
      if (!tr) return;
      var x = g.items[+tr.getAttribute('data-i')];
      var mode = b.getAttribute('data-link');
      var res = mode === 'docpnl' ? FB.linkDocPnl(x.mod, x.id) : FB.linkPnl(x.mod, x.id, mode);
      if (!res) { toast('这笔补不了：可能已关账，或已经挂过了', 'warn'); return; }
      closeModal(mask);
      render();
      toast('已按' + (mode === 'fund' ? '资金' : (mode === 'arap' ? '往来' : '损益')) + '补齐 1 笔，缺口 ' + moneyFmt(x.gap), 'ok');
      openGapGuide(month);
    });
    var goBtn = mask.querySelector('#gapGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var fids = [], aids = [], dids = [];
      g.items.forEach(function (x) {
        if (x.closed) return;
        if (x.mode === 'docpnl') dids.push(x.mod + ':' + x.id);
        else (x.mode === 'fund' ? fids : aids).push(x.mod + ':' + x.id);
      });
      var r1 = fids.length ? FB.linkPnlMany(month, 'fund', fids) : { done: 0, skipped: 0 };
      var r2 = aids.length ? FB.linkPnlMany(month, 'arap', aids) : { done: 0, skipped: 0 };
      var r3 = dids.length ? FB.linkDocPnlMany(month, dids) : { done: 0, skipped: 0 };
      var done = (r1.done || 0) + (r2.done || 0) + (r3.done || 0);
      var skip = (r1.skipped || 0) + (r2.skipped || 0) + (r3.skipped || 0);
      closeModal(mask);
      render();
      if (!done) { toast('一笔都没补成' + (g.blocked ? '：本月已关账，先在月结向导重开本月' : ''), 'warn'); return; }
      toast('已补齐 ' + done + ' 笔（资金 ' + (r1.done || 0) + ' / 往来 ' + (r2.done || 0) + ' / 补损益 ' + (r3.done || 0) + '）' +
        (skip ? '，' + skip + ' 笔跳过' : ''), skip ? 'warn' : 'ok');
    });
    return mask;
  }

  /* ---------- v212：复式凭证核对 ----------
     单据 → 复式凭证（每张借贷必相等）→ 资产负债表 / 利润表 → 与现行报表逐项比。
     只读旁路；差异不是「错账」的同义词 —— 它指出的是现行单式口径没表达出来的那部分。 */
  /* v216：差异行「定位」—— 这个报表项目对应哪些科目，点开只看涉及这些科目的凭证 */
  var VL_PNL_ACCT = ['6001', '6051', '6111', '6301', '6401', '6402', '6403', '6601', '6602', '6603', '6604', '6711', '6801'];
  var VL_ROW_ACCT = {
    '货币资金': ['1001'], '应收账款': ['1122'], '其他应收款（押金+借支）': ['1221'], '预付账款': ['1123'],
    '长期待摊费用': ['1801'], '固定资产原值': ['1601'], '减：累计折旧': ['1602'],
    '应付账款': ['2202'], '预收款项': ['2203'], '应交税费': ['2221'],
    '负债合计': ['2202', '2203', '2211', '2221', '2241', '2501'],
    '资产合计': ['1001', '1122', '1123', '1221', '1601', '1602', '1801'],
    '本年利润': VL_PNL_ACCT, '未分配利润（以前年度）': ['4104'],
    '所有者权益合计': ['4001', '4104'].concat(VL_PNL_ACCT),
    '营业收入': ['6001', '6051'], '营业成本': ['6401', '6402'], '税金及附加': ['6403'],
    '销售费用': ['6601'], '研发费用': ['6604'], '财务费用': ['6603'], '管理费用（影子含工资）': ['6602'],
    '营业外收入': ['6301'], '营业外支出': ['6711'], '利润总额': VL_PNL_ACCT, '所得税费用': ['6801'],
    '净利润': VL_PNL_ACCT,
    '经营活动现金流量净额': ['1001'], '投资活动现金流量净额': ['1001'],
    '筹资活动现金流量净额': ['1001'], '现金及现金等价物净增加额': ['1001']
  };

  function openVoucherCheck(month) {
    var vc = FB.voucherCheck(month);
    if (!vc) { toast('还没法过账：账套里没有单据', 'warn'); return null; }
    var fm = function (n) { return moneyFmt(n || 0); };
    var tr = vc.trial, id = vc.identity;
    var diffB = vc.balance.filter(function (x) { return !x.ok; }).length;
    var diffI = vc.income.filter(function (x) { return !x.ok; }).length;
    var cfRows = vc.cashflow || [];
    var diffC = cfRows.filter(function (x) { return !x.ok; }).length;
    function rowBtn(label) {
      var ac = VL_ROW_ACCT[label];
      if (!ac) return '';
      return ' <button class="btn ghost sm" data-vlist="' + esc(month) + '" data-vacct="' + ac.join(',') +
        '" data-vlabel="' + esc(label) + '" title="只看涉及这些科目的凭证">定位</button>';
    }

    var body = '<p class="rpt-note-s">把单据翻译成复式凭证，校验「每张凭证借贷相等」和「资产 = 负债 + 权益」，' +
      '再和现行报表逐项对比。该月凭证能完全复现现行报表时（无差异、无待定），' +
      '报表取数就切到凭证口径；否则沿用单式口径。差异不是「错账」的同义词，' +
      '它指出的是现行单式口径没表达出来的那部分（比如收入/费用没挂往来或资金）。</p>' +
      '<div class="preview-table cl-scroll"><table class="rpt"><tbody>' +
      '<tr><td>试算平衡</td><td class="num">借 ' + fm(tr.totalDr) + ' / 贷 ' + fm(tr.totalCr) + '</td><td>' + (tr.balanced ? '✓ 平' : '✗ 不平') + '</td></tr>' +
      '<tr><td>凭证借贷</td><td class="num">' + tr.vouchers + ' 张（截至本月 ' + tr.through + ' 张）</td><td>' + (tr.errors ? '✗ ' + tr.errors + ' 张不平' : '✓ 全部平') + '</td></tr>' +
      '<tr><td>资产 = 负债 + 权益</td><td class="num">' + fm(id.assets) + ' = ' + fm(id.liab) + ' + ' + fm(id.equity) + '</td><td>' +
      (id.ok ? '✓' : '✗ 差 ' + fm(id.diff)) + '</td></tr>' +
      '</tbody></table></div>' +
      '<div class="ag-sec"><div class="ag-title">资产负债表对比（' + diffB + ' 项有差）</div>' +
      '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>项目</th><th class="num">凭证推出</th>' +
      '<th class="num">现行报表</th><th class="num">差</th><th></th></tr></thead><tbody>' +
      vc.balance.map(function (r) {
        return '<tr><td>' + esc(r.label) + '</td><td class="num">' + fm(r.gl) + '</td><td class="num">' +
          (r.app == null ? '—' : fm(r.app)) + '</td><td class="num' + (r.ok ? '' : ' strong') + '">' + fm(r.diff) +
          '</td><td>' + (r.ok ? '✓' : '✗') + (r.hint ? ' <span class="dim">' + esc(r.hint) + '</span>' : '') +
          (r.ok ? '' : rowBtn(r.label)) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +
      '<div class="ag-sec"><div class="ag-title">利润表对比（' + diffI + ' 项有差）</div>' +
      '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>项目</th><th class="num">凭证推出</th>' +
      '<th class="num">现行报表</th><th class="num">差</th><th></th></tr></thead><tbody>' +
      vc.income.map(function (r) {
        return '<tr><td>' + esc(r.label) + '</td><td class="num">' + fm(r.gl) + '</td><td class="num">' + fm(r.app) +
          '</td><td class="num' + (r.ok ? '' : ' strong') + '">' + fm(r.diff) + '</td><td>' + (r.ok ? '✓' : '✗') +
          (r.note ? ' <span class="dim">' + esc(r.note) + '</span>' : '') +
          (r.ok ? '' : rowBtn(r.label)) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +
      '<div class="ag-sec"><div class="ag-title">现金流量表对比（' + diffC + ' 项有差）</div>' +
      '<div class="rpt-note-s">凭证口径按对侧科目分三段（1601/1602 → 投资，2501/4001/4104 → 筹资），' +
      '现行表按资金台账标题关键词分类；两边不一致说明这笔钱的归属口径要人定。</div>' +
      '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>项目</th><th class="num">凭证推出</th>' +
      '<th class="num">现行报表</th><th class="num">差</th><th></th></tr></thead><tbody>' +
      cfRows.map(function (r) {
        return '<tr><td>' + esc(r.label) + '</td><td class="num">' + fm(r.gl) + '</td><td class="num">' + fm(r.app) +
          '</td><td class="num' + (r.ok ? '' : ' strong') + '">' + fm(r.diff) + '</td><td>' + (r.ok ? '✓' : '✗') +
          (r.ok ? '' : rowBtn(r.label)) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';

    if (vc.notes.length) {
      /* v218：待定笔记逐条确认 —— 确认过的不再拦住报表闸门 */
      var label = { unclassified: '资金流水认不出对方科目', unmatched_collect: '收款单没有对应流水', manual_vat_accrual: '手填增值税计提（不过账）', asset_without_flow: '资产购置没有同额流水' };
      var openN = vc.notes.filter(function (n) { return !n.acked; }).length;
      body += '<div class="ag-sec"><div class="ag-title">需要人看一眼的分录（未确认 ' + openN + ' / 共 ' + vc.notes.length + ' 条）</div>' +
        '<div class="rpt-note-s">逐条看一眼：认了（比如这笔确实是老板垫付、对方科目就挂「其他应付款」）点「确认」，' +
        '确认过的不再拦住报表闸门；单据改了，笔记会重新出现。</div>' +
        '<div class="preview-table cl-scroll" style="max-height:32vh;overflow:auto"><table class="rpt"><tbody>' +
        vc.notes.map(function (n) {
          return '<tr' + (n.acked ? ' style="opacity:.55"' : '') + '><td>' + esc(label[n.type] || n.type) + '</td>' +
            '<td>' + esc(String(n.date || '').slice(0, 10)) + ' ' + esc(n.title || n.party || '') + '</td>' +
            '<td class="num">' + fm(n.amount || 0) + '</td><td>' +
            '<button class="btn ghost sm" data-ack="' + esc(n.k || (n.type + ':' + n.id)) + '" data-ackon="' +
            (n.acked ? '0' : '1') + '">' + (n.acked ? '已确认 · 撤销' : '确认') + '</button></td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }

    var mask = modal({
      eyebrow: '复式凭证核对',
      title: vc.label + '：凭证 ' + tr.vouchers + ' 张 · 借贷' + (tr.balanced && !tr.errors ? '全平' : '不平'),
      sub: '资产 = 负债 + 权益 ' + (id.ok ? '✓' : '✗ 差 ' + fm(id.diff)) +
        ' · 与现行报表差 ' + vc.diffCount + ' 项' + (vc.notes.length ? ' · ' + vc.notes.length + ' 条分录要人看一眼' : ''),
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-adj="1">＋ 手工调整凭证</button>' +
        '<button class="btn ghost" data-vlist="' + esc(month) + '">看本月凭证</button>' +
        '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.addEventListener('click', function (e) {
      var ak = e.target.closest('[data-ack]');
      if (ak) {
        e.preventDefault();
        FB.voucherNoteAck(ak.getAttribute('data-ack'), ak.getAttribute('data-ackon') === '1');
        closeModal(mask);
        openVoucherCheck(month);
        return;
      }
      var aj = e.target.closest('[data-adj]');
      if (aj) {
        e.preventDefault();
        closeModal(mask);
        openAdjustForm(null, function () { openVoucherCheck(month); });
        return;
      }
      var vl = e.target.closest('[data-vlist]');
      if (vl) {
        var ac = vl.getAttribute('data-vacct');
        closeModal(mask);
        openVoucherList(vl.getAttribute('data-vlist'), ac ? {
          accts: ac.split(','), label: vl.getAttribute('data-vlabel') || ''
        } : null);
        return;
      }
      var vs = e.target.closest('[data-vsrc]');
      if (vs) {
        e.preventDefault();
        var mm = vs.getAttribute('data-vsrc'), sid = vs.getAttribute('data-vsid');
        closeModal(mask);
        voucherJumpTo(mm, sid);
      }
    });
    return mask;
  }

  /* ---------- v216：看凭证（凭证可看可追） ----------
     凭证是派生层（由单据实时翻译，不落库）。这里按月份列出来，点开看借贷两行，
     再点「来源单据」跳回原单 —— 核对表里说「差多少」，这里回答「是哪几张」。 */
  var VL_KIND_MOD = {
    fund: 'fund', receivable: 'receivable', payable: 'payable', collect: 'collect',
    income: 'income', expense: 'expense', cost: 'cost', payroll: 'payroll',
    tax: 'tax', asset: 'asset', depreciation: 'asset', amort: 'expense'
  };
  function voucherSourceOf(v) {
    var id = v.id, k = v.kind;
    if (!id || id === 'opening' || /^close-/.test(id)) return null;
    var mod = VL_KIND_MOD[k];
    if (k === 'contra' || k === 'writeoff') {
      var has = function (m) {
        return (FB.records(m) || []).some(function (r) { return r.id === id; });
      };
      if (has('receivable')) mod = 'receivable';
      else if (has('payable')) mod = 'payable';
      else return null;
    }
    return mod ? { mod: mod, id: id } : null;
  }
  function voucherJumpTo(mod, id) {
    var recs = FB.records(mod) || [];
    var rec = recs.filter(function (r) { return r.id === id; })[0];
    if (!rec) { toast('来源单据已不在账套里', 'warn'); return false; }
    ST.mod = mod; ST.page = 1; ST.q = ''; ST.sel = {};
    var mk = String(rec.date || '').slice(0, 7);
    if (FB.MONTHS.indexOf(mk) >= 0) ST.month = mk;
    render();
    setTimeout(function () { openRecord(id); }, 120);
    return true;
  }
  function openVoucherList(month, opts) {
    month = month || ST.month;
    opts = opts || {};
    var accts = opts.accts && opts.accts.length ? opts.accts : null;
    var hit = {};
    if (accts) accts.forEach(function (a) { hit[a] = 1; });
    var all = (FB.voucherList(month) || []).filter(function (v) { return v.month === month; });
    var rows = accts ? all.filter(function (v) {
      return v.lines.some(function (l) { return hit[l.acct]; });
    }) : all;
    var fm = function (n) { return moneyFmt(n || 0); };
    var items = rows.map(function (v) {
      var amt = 0;
      v.lines.forEach(function (l) { amt += l.dr || 0; });
      var src = voucherSourceOf(v);
      var lbl = v.kindLabel || (FB.voucherKindLabel ? FB.voucherKindLabel(v.kind) : v.kind);
      var adjId = (v.kind === 'adjust' && String(v.id || '').indexOf('adj-') === 0) ? String(v.id).slice(4) : '';
      var head = '<b>' + esc(v.noText || ('#' + v.no)) + '</b> ' + esc(String(v.date || '').slice(5, 10)) +
        ' <span class="dim">' + esc(lbl) + '</span> ' + esc(v.memo || '') +
        ' <span class="num">' + fm(amt) + '</span>' +
        (adjId ? ' <button class="btn ghost sm" data-adjedit="' + esc(adjId) + '">编辑</button>' +
          ' <button class="btn ghost sm" data-adjdel="' + esc(adjId) + '">删除</button>' : '') +
        (src ? ' <button class="btn ghost sm" data-vsrc="' + esc(src.mod) + '" data-vsid="' + esc(src.id) +
          '">来源单据</button>' : '');
      var lines = v.lines.map(function (l) {
        var on = accts && hit[l.acct];
        return '<tr' + (on ? ' style="background:#fff6d8;font-weight:600"' : '') + '><td>' + esc(l.acct) + ' ' + esc(l.name) +
          '</td><td class="num">' + (l.dr ? fm(l.dr) : '') + '</td><td class="num">' + (l.cr ? fm(l.cr) : '') + '</td></tr>';
      }).join('');
      return '<details class="vl-item" style="border-bottom:1px solid #eee;padding:4px 0">' +
        '<summary style="cursor:pointer;font-size:12px;line-height:1.8">' + head + '</summary>' +
        '<table class="rpt" style="width:auto;margin:2px 0 6px 16px"><thead><tr><th>科目</th>' +
        '<th class="num">借方</th><th class="num">贷方</th></tr></thead><tbody>' + lines + '</tbody></table></details>';
    }).join('');

    var sub = '本月共 ' + all.length + ' 张凭证' +
      (accts ? '，其中 ' + rows.length + ' 张涉及「' + (opts.label || accts.join('、')) + '」' : '') +
      ' · 凭证由单据自动翻译，随单据改动实时变化。点一行看借贷两行，点「来源单据」跳回原单。';
    var body = (all.length
      ? (rows.length ? (function () {
        /* v264：已封账的月份在凭证列表顶上挂一条封存戳 —— 看凭证的同时知道这笔数是谁签的、
           有没有被动过，不用再切到月结页去查。 */
        var cl = FB.db.closings && FB.db.closings[month];
        var sealNote = cl && cl.seal
          ? '<div class="rpt-note" style="margin:0 0 8px;background:var(--green-050);border-color:var(--line-green)">' +
            '🔒 本月已封存 · 签字人 ' + esc(cl.seal.by || '（未填姓名）') + ' · ' +
            new Date(cl.seal.at).toLocaleDateString('zh-CN') +
            (cl.seal.signed ? ' · 已签字' : ' · 未签字') +
            (FB.verifySeal ? (' · 校验' + (FB.verifySeal(month).ok ? '通过' : '⚠ 内容已被改动')) : '') +
            '</div>'
          : '';
        return sealNote + '<div class="rpt-note-s">点凭证号展开借贷明细；黄色底是本次筛选命中的科目。</div>' +
          '<div class="preview-table cl-scroll" style="max-height:60vh;overflow:auto">' + items + '</div>';
      })()
        : '<div class="rpt-note-s">本月没有涉及' + esc(opts.label || '这些科目') + '的凭证。</div>')
      : '<div class="rpt-note-s">' + esc(month) + ' 还没有凭证。凭证由单据日期自动归月，录了单据这里就有。</div>');

    var mask = modal({
      eyebrow: '复式凭证',
      title: '看凭证 · ' + month,
      sub: sub,
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-adj="1">＋ 手工调整凭证</button>' +
        '<button class="btn ghost" data-adjcenter="' + esc(month) + '">调整凭证管理</button>' +
        '<button class="btn ghost" data-vcsv="' + esc(month) + '">导出 CSV</button>' +
        '<button class="btn ghost" data-vprint="' + esc(month) + '">打印</button>' +
        (accts ? '<button class="btn ghost" data-vlist="' + esc(month) + '">看本月全部凭证</button>' : '') +
        '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.addEventListener('click', function (e) {
      var aj = e.target.closest('[data-adj]');
      if (aj) {
        e.preventDefault();
        closeModal(mask);
        openAdjustForm(null, function () { openVoucherList(month, opts); });
        return;
      }
      var ajc = e.target.closest('[data-adjcenter]');
      if (ajc) {
        e.preventDefault();
        closeModal(mask);
        openAdjustCenter(ajc.getAttribute('data-adjcenter') || month);
        return;
      }
      var ae = e.target.closest('[data-adjedit]');
      if (ae) {
        e.preventDefault();
        closeModal(mask);
        openAdjustForm(ae.getAttribute('data-adjedit'), function () { openVoucherList(month, opts); });
        return;
      }
      var ad = e.target.closest('[data-adjdel]');
      if (ad) {
        e.preventDefault();
        if (!window.confirm('删除这张调整凭证？删除后报表会跟着回去，确定吗？')) return;
        var okDel = FB.adjustDel(ad.getAttribute('data-adjdel'));
        toast(okDel ? '已删除调整凭证' : '已审核记账的凭证不能直接删，先反审核', okDel ? 'ok' : 'warn');
        closeModal(mask);
        openVoucherList(month, opts);
        return;
      }
      var cv = e.target.closest('[data-vcsv]');
      if (cv) { e.preventDefault(); voucherExportCSV(cv.getAttribute('data-vcsv')); return; }
      var pr = e.target.closest('[data-vprint]');
      if (pr) { e.preventDefault(); voucherPrint(pr.getAttribute('data-vprint')); return; }
      var vl = e.target.closest('[data-vlist]');
      if (vl) {
        e.preventDefault();
        closeModal(mask);
        openVoucherList(vl.getAttribute('data-vlist'), null);
        return;
      }
      var vs = e.target.closest('[data-vsrc]');
      if (vs) {
        e.preventDefault();
        var mm = vs.getAttribute('data-vsrc'), sid = vs.getAttribute('data-vsid');
        closeModal(mask);
        voucherJumpTo(mm, sid);
      }
    });
    return mask;
  }
  /* ---------- v218：手工调整凭证（计提 / 补提 / 调账） ----------
     不走业务单据的人工分录：与业务凭证同本账、同受借贷平衡校验，
     保存后单式报表（利润表/资产负债表）与凭证口径一起变。 */
  /* ---------- v225：调整凭证管理（一人财务的月底入口） ----------
     调整凭证以前只在「看凭证」弹窗底部露一个「＋ 手工调整凭证」，
     要先点报表 → 复式凭证核对 → 看凭证才找得到。这里集中管理：
     按月筛选、常用模板一键新建、能改能删、能看红字。 */
  function openAdjustCenter(month) {
    month = month || ST.month || FB.latestMonth();
    var fm = function (n) { return moneyFmt(n || 0); };
    var tpls = (FB.adjustTemplates && FB.adjustTemplates()) || [];
    var accts = (FB.voucherAccounts && FB.voucherAccounts()) || [];
    var acctName = {};
    accts.forEach(function (a) { acctName[a.code] = a.name; });

    var mask = modal({
      eyebrow: '复式凭证 · 调整凭证',
      title: '调整凭证管理',
      sub: '计提 / 补提 / 往来重分类 / 红字冲销 —— 不走业务单据的分录都在这里。平时不用碰，月底才用。',
      size: 'wide',
      body: '<div id="adjCenterBody"></div>',
      footer: '<button class="btn ghost" data-adjnew="1">＋ 新建调整凭证</button>' +
        '<button class="btn ghost" data-coamanage="1">科目表</button>' +
        '<button class="btn ghost" data-close>关闭</button>'
    });
    var bodyEl = mask.querySelector('#adjCenterBody');

    function draw() {
      var all = (FB.adjustList && FB.adjustList()) || [];
      var months = [];
      all.forEach(function (a) {
        var m = String(a.date || '').slice(0, 7);
        if (m && months.indexOf(m) < 0) months.push(m);
      });
      months.sort().reverse();
      if (months.indexOf(month) < 0) months.push(month);
      months.sort().reverse();
      var rows = all.filter(function (a) { return String(a.date || '').slice(0, 7) === month; });
      var redN = 0, total = 0;
      rows.forEach(function (a) {
        var amt = 0;
        (a.lines || []).forEach(function (l) { amt += (+l.dr || 0); });
        if (amt < -0.005) redN++;
        total += Math.abs(amt);
      });
      var list = rows.length ? rows.map(function (a) {
        var id = String(a.id || '');
        var amt = 0;
        (a.lines || []).forEach(function (l) { amt += (+l.dr || 0); });
        var st = (FB.adjustStatusOf && FB.adjustStatusOf(a)) || 'approved';
        var stTxt = (FB.adjustStatusLabel && FB.adjustStatusLabel(a)) || st;
        var stCls = st === 'approved' ? 'up' : st === 'rejected' ? 'cl-out' : st === 'pending' ? 'warn' : '';
        var wfBtns = st === 'draft' ? '<button class="btn ghost sm" data-adjsubmit="' + esc(id) + '">提交审核</button>'
          : st === 'pending' ? '<button class="btn ghost sm" data-adjapprove="' + esc(id) + '">审核通过</button>' +
            '<button class="btn ghost sm" data-adjreject="' + esc(id) + '">驳回</button>'
          : st === 'rejected' ? '<button class="btn ghost sm" data-adjsubmit="' + esc(id) + '">重新提交</button>'
          : '<button class="btn ghost sm" data-adjunapprove="' + esc(id) + '">反审核</button>';
        var ls = (a.lines || []).map(function (l) {
          var aux = l.aux || {};
          var auxTxt = [aux.party ? '往来：' + aux.party : '', aux.dept ? '部门：' + aux.dept : '', aux.project ? '项目：' + aux.project : '']
            .filter(Boolean).join(' · ');
          return '<tr><td>' + esc(l.acct + ' ' + (acctName[l.acct] || '')) +
            (auxTxt ? '<br><i class="dim" style="font-size:11px">' + esc(auxTxt) + '</i>' : '') + '</td>' +
            '<td class="num">' + (l.dr ? fm(l.dr) : '') + '</td>' +
            '<td class="num">' + (l.cr ? fm(l.cr) : '') + '</td></tr>';
        }).join('');
        return '<details class="vl-item" style="border-bottom:1px solid #eee;padding:4px 0">' +
          '<summary style="cursor:pointer;font-size:12px;line-height:1.8">' +
          '<b>' + esc(String(a.date || '').slice(5, 10)) + '</b> ' + esc(a.memo || '手工调整') +
          ' <span class="num">' + fm(amt) + '</span>' +
          ' <span class="tag ' + stCls + '">' + esc(stTxt) + '</span>' +
          (amt < -0.005 ? ' <span class="tag warn">红字</span>' : '') +
          ' <button class="btn ghost sm" data-adjedit="' + esc(id) + '">编辑</button>' +
          ' ' + wfBtns +
          ' <button class="btn ghost sm" data-adjdel="' + esc(id) + '">删除</button>' +
          '</summary>' +
          '<table class="rpt" style="width:auto;margin:2px 0 6px 16px"><thead><tr><th>科目</th>' +
          '<th class="num">借方</th><th class="num">贷方</th></tr></thead><tbody>' + ls + '</tbody></table></details>';
      }).join('') : '<div class="rpt-note-s">' + esc(month) + ' 还没有调整凭证。' +
        (all.length ? '' : '平时用不上——月底要计提折旧/摊销/工资/税金、往来重分类、或者改错冲红，才在这里做。') +
        '</div>';

      bodyEl.innerHTML =
        '<div class="rpt-note-s">共 <b>' + all.length + '</b> 张（全部月份）· 本月 <b>' + rows.length + '</b> 张' +
        (redN ? ' · 红字 <b>' + redN + '</b> 张' : '') +
        (rows.length ? ' · 本月借贷合计 <b>' + fm(total) + '</b>' : '') + '</div>' +
        '<div class="form-grid"><div class="field"><label for="adjCenterMonth">看哪个月</label>' +
        '<select id="adjCenterMonth" class="inp sm">' +
        months.map(function (m) {
          return '<option value="' + esc(m) + '"' + (m === month ? ' selected' : '') + '>' + esc(m) + '</option>';
        }).join('') + '</select></div></div>' +
        '<div class="rpt-note-s" style="margin-top:6px">常用模板一键新建：' +
        tpls.map(function (t) {
          return '<button class="chip" data-adjtpl="' + esc(t.key) + '" style="margin:2px">' + esc(t.name) + '</button>';
        }).join('') + '</div>' +
        '<div class="preview-table cl-scroll" style="max-height:46vh;overflow:auto">' + list + '</div>' +
        '<div class="rpt-note-s" style="margin-top:8px">不在调整凭证里做的事：收付款走<b>资金流水</b>；费用走<b>费用单</b>；' +
        '工资走<b>工资</b>；开票收票走<b>税单</b>。只有「没有业务单据、要自己写分录」的才用这里，货币资金（1001）不能动。</div>';
      var sel = bodyEl.querySelector('#adjCenterMonth');
      if (sel) sel.addEventListener('change', function () { month = sel.value; draw(); });
    }

    mask.addEventListener('click', function (e) {
      var cm = e.target.closest('[data-coamanage]');
      if (cm) {
        e.preventDefault();
        closeModal(mask);
        openCoaManage(function () { openAdjustCenter(month); });
        return;
      }
      var nw = e.target.closest('[data-adjnew]');
      if (nw) {
        e.preventDefault();
        closeModal(mask);
        openAdjustForm(null, function () { openAdjustCenter(month); });
        return;
      }
      var tp = e.target.closest('[data-adjtpl]');
      if (tp) {
        e.preventDefault();
        closeModal(mask);
        openAdjustForm(null, function () { openAdjustCenter(month); }, tp.getAttribute('data-adjtpl'));
        return;
      }
      var ed = e.target.closest('[data-adjedit]');
      if (ed) {
        e.preventDefault();
        closeModal(mask);
        openAdjustForm(ed.getAttribute('data-adjedit'), function () { openAdjustCenter(month); });
        return;
      }
      var dl = e.target.closest('[data-adjdel]');
      if (dl) {
        e.preventDefault();
        var delRec = FB.adjustOf ? FB.adjustOf(dl.getAttribute('data-adjdel')) : null;
        if (delRec && (FB.adjustStatusOf ? FB.adjustStatusOf(delRec) : 'approved') === 'approved') {
          toast('已审核的凭证不能直接删，先反审核', 'warn'); return;
        }
        if (!window.confirm('删除这张调整凭证？删除后报表会跟着回去，确定吗？')) return;
        FB.adjustDel(dl.getAttribute('data-adjdel'));
        toast('已删除调整凭证');
        draw();
        return;
      }
      var wf = e.target.closest('[data-adjsubmit],[data-adjapprove],[data-adjreject],[data-adjunapprove]');
      if (wf) {
        e.preventDefault();
        e.stopPropagation();
        var fn = wf.hasAttribute('data-adjsubmit') ? 'adjustSubmit' : wf.hasAttribute('data-adjapprove') ? 'adjustApprove'
          : wf.hasAttribute('data-adjreject') ? 'adjustReject' : 'adjustUnapprove';
        var dd = wf.getAttribute('data-adjsubmit') || wf.getAttribute('data-adjapprove') ||
          wf.getAttribute('data-adjreject') || wf.getAttribute('data-adjunapprove');
        var r = FB[fn] ? FB[fn](dd) : { ok: false, msg: '该功能不可用' };
        toast(r && r.ok ? (fn === 'adjustSubmit' ? '已提交审核' : fn === 'adjustApprove' ? '审核通过，已记账' :
          fn === 'adjustReject' ? '已驳回' : '已反审核，凭证已撤回') : ((r && r.msg) || '操作失败'), r && r.ok ? 'ok' : 'warn');
        draw();
      }
    });
    draw();
    return mask;
  }

  /* v256：科目表管理 —— 内置标准科目固定 + 自定义科目（db.coa，归入某个标准科目汇总）
     v266：可编辑（改名/改归类/加备注）、可停用/启用、可建多级子科目、批量导入、导出 CSV、显示用量。
     报表永远按「归类到的标准科目」汇总，所以自定义科目无论怎么改都不影响报表结构。 */
  function openCoaManage(onDone) {
    var mk = modal({
      eyebrow: '复式凭证 · 科目表',
      title: '会计科目表',
      sub: '内置标准科目给报表出数用、不能删；自定义科目只是更细的明细，报表仍按「归类到的标准科目」汇总。左边看余额和它落到报表哪一行，右边改科目。',
      size: 'wide',
      body: '<div id="coaBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var el = mk.querySelector('#coaBody');
    var editing = null;        /* 正在编辑的科目编码；null = 新增模式 */
    var tab = 'tb';            /* tb=科目余额表 / mg=管理 */
    /* 默认看「演示数据截止月」：工作台当前月可能已经翻到没数据的未来月（当月发生全是 0），
       那样一进来什么都看不见，反而像坏了。 */
    var tbMonth = null;
    try {
      var sm = (window.ST && ST.month) || null;
      tbMonth = sm || (FB && FB.latestMonth ? FB.latestMonth() : null);
    } catch (eTb) { tbMonth = null; }
    var onlyCustom = false;    /* 余额表只看自定义科目 */
    var pendingBase = null;    /* 编辑时先选归类，下面实时预览会挪到哪一行 */
    var selCodes = {};         /* v268：管理表里勾选的科目（批量停用/启用/删除） */
    var newCode = '';          /* v268：新增表单里暂存的编码/名称/上级（draw 会重建 DOM，需记住） */
    var newName = '';
    var newParent = '';
    var baseTouched = false;   /* v268：用户是否手动改过「归类」，没改就跟着上级走 */

    function typeLabel(t) {
      return ({ asset: '资产', liability: '负债', equity: '权益', revenue: '收入', expense: '费用' })[t] || t || '';
    }
    function treeSort(arr) {
      return arr.slice().sort(function (a, b) {
        var ka = a.code.replace(/\./g, ''), kb = b.code.replace(/\./g, '');
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      });
    }
    function codeDepth(c) { return String(c).replace(/[^0-9]/g, '').length <= 4 ? 0 : 1; }
    function money(x) {
      var n = +x || 0;
      /* v269：原来负数会出「−−34,062.00」（toFixed 自己带负号，前面又加了一个） */
      var s2 = Math.abs(n) < 0.005 ? '0.00' : Math.abs(n).toFixed(2);
      return (n < 0 ? '−' : '') + s2.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }

    /* ---------- A. 科目余额表：所见即所得 ---------- */
    function drawTrialBalance(months) {
      var rows;
      try { rows = FB.coaTrialBalance(tbMonth) || []; } catch (e) { rows = []; }
      if (onlyCustom) rows = rows.filter(function (r) { return r.custom; });
      var sumDr = 0, sumCr = 0;
      rows.forEach(function (r) {
        if (r.normal === 'D') sumDr += r.balance; else sumCr += r.balance;
      });
      var tb = rows.map(function (r) {
        var indent = r.depth ? ' style="padding-left:20px"' : '';
        var tag = r.custom ? (r.off ? ' <span class="pill-mini">停用</span>' : ' <span class="pill-mini custom">自定义</span>') : '';
        var lineTxt = r.reportSt ? (r.reportSt === '利润表' ? '利润表 · ' : '资产负债 · ') + r.reportLine : '—';
        return '<tr>' +
          '<td' + indent + ' class="mono">' + esc(r.code) + '</td>' +
          '<td>' + esc(r.name) + tag + '</td>' +
          '<td>' + (r.normal === 'D' ? '借' : '贷') + '</td>' +
          '<td class="num">' + money(r.monthAmount) + '</td>' +
          '<td class="num">' + money(r.balance) + '</td>' +
          '<td class="dim" style="font-size:11px">' + esc(lineTxt) + '</td>' +
          '<td><button class="btn ghost sm" data-coagoto="' + esc(r.code) + '">看明细</button></td>' +
          '</tr>';
      }).join('');
      /* 按报表行汇总：一行报表 = 哪几个科目加出来的，改归类就是挪进/挪出这一行 */
      var byLine = {}, order = [];
      rows.forEach(function (r) {
        if (!r.reportSt) return;
        var k = r.reportSt + '|' + r.reportLine;
        if (!byLine[k]) { byLine[k] = { st: r.reportSt, line: r.reportLine, sum: 0, n: 0, codes: [] }; order.push(k); }
        /* 科目余额本就是「按自然方向为正」，直接加；贷方科目（应付/应交/实收）也是正数，
           不在这里翻负号 —— 否则用户看到「应付账款 −604,042」会以为欠款是负的。 */
        byLine[k].sum += (/^减：/.test(r.reportLine) ? -Math.abs(r.balance) : r.balance);
        byLine[k].n++; byLine[k].codes.push(r.code);
      });
      var lineHtml = order.map(function (k) {
        var g = byLine[k];
        return '<tr><td>' + (g.st === '利润表' ? '利润表' : '资产负债') + '</td><td>' + esc(g.line) + '</td>' +
          '<td class="num">' + money(g.sum) + '</td>' +
          '<td class="dim" style="font-size:11px">' + esc(g.codes.join('、')) + '（' + g.n + ' 个科目）</td></tr>';
      }).join('');
      var lineBlock = order.length
        ? '<details style="margin:6px 0 10px"><summary style="cursor:pointer;font-size:12px;color:var(--green-600)">' +
          '▸ 按报表行汇总（点开看每一行是哪些科目加出来的）</summary>' +
          '<div class="preview-table" style="max-height:32vh;margin-top:6px"><table class="rpt"><thead><tr>' +
          '<th>报表</th><th>行次</th><th class="num">金额</th><th>由哪些科目组成</th></tr></thead><tbody>' +
          lineHtml + '</tbody></table></div></details>'
        : '';
      return lineBlock +
        '<div class="rpt-note-s" style="margin:8px 0">编制月份：<b>' + esc(tbMonth || '—') + '</b>（可换月；默认停在有数据的月）。' +
        '「当月发生」是本科目含子科目的本期发生额，「余额」是截至月末的累计数。最后一列直接告诉你这个科目喂给报表的哪一行 —— 改归类就是换这一行。' +
        ' 借方余额合计 <b>' + money(sumDr) + '</b> · 贷方余额合计 <b>' + money(sumCr) + '</b></div>' +
        (rows.length
          ? '<div class="preview-table" style="max-height:44vh"><table class="rpt"><thead><tr>' +
            '<th>编码</th><th>名称</th><th>方向</th><th class="num">当月发生</th><th class="num">余额</th><th>进报表哪一行</th><th></th>' +
            '</tr></thead><tbody>' + tb + '</tbody></table></div>'
          : '<div class="rpt-note-s">这个月没有科目发生额。换个月份，或先去「管理」里建科目。</div>');
    }

    /* ---------- B. 管理 tab ---------- */
    function drawManage(months) {
      var all = (FB.coaList && FB.coaList()) || [];
      var custom = treeSort(all.filter(function (c) { return c.custom; }));
      var builtin = all.filter(function (c) { return !c.custom; });
      var curEdit = editing ? all.filter(function (x) { return x.code === editing; })[0] : null;
      /* v268：新增子科目时，默认归类跟着上级走（不然会默认落在「1001 货币资金」上，很容易看错） */
      var inheritBase = '';
      if (!editing && newParent) {
        var pv = all.filter(function (c) { return c.code === newParent; })[0];
        if (pv) inheritBase = pv.base || pv.code;   /* 内置科目自己就是标准科目 */
      }
      var curBase = pendingBase || (curEdit && curEdit.base) || inheritBase || (builtin[0] && builtin[0].code);
      var baseOpts = builtin.map(function (c) {
        return '<option value="' + esc(c.code) + '"' + (c.code === curBase ? ' selected' : '') + '>' +
          esc(c.code + ' ' + c.name) + '</option>';
      }).join('');

      var rowsHtml = custom.map(function (c) {
        var u = (FB.coaUsage && FB.coaUsage(c.code)) || { lines: 0 };
        var kids = (FB.coaKids && FB.coaKids(c.code)) || [];
        var indent = codeDepth(c.code) ? ' style="padding-left:18px"' : '';
        var rl = (FB.coaReportLine && FB.coaReportLine(c.code)) || {};
        var sel = !!selCodes[c.code];
        /* v268：列收窄，操作按钮放得下（原来「归类到」列太宽把删除按钮挤出弹窗） */
        return '<tr' + (c.off ? ' class="dim"' : '') + '>' +
          '<td><input type="checkbox" data-coasel="' + esc(c.code) + '"' + (sel ? ' checked' : '') + '></td>' +
          '<td' + indent + ' class="mono" style="white-space:nowrap">' + esc(c.code) + (kids.length ? ' <span class="dim">(' + kids.length + '子)</span>' : '') + '</td>' +
          '<td title="' + esc((c.note ? c.note + ' · ' : '') + '归类到 ' + (c.base || '') + ' ' + ((all.filter(function (x) { return x.code === c.base; })[0] || {}).name || '')) + '">' +
            esc(c.name) + (c.note ? ' <span class="dim">· ' + esc(c.note) + '</span>' : '') + '</td>' +
          '<td class="dim" style="font-size:11px;white-space:nowrap">' + esc(rl.st ? rl.line : '—') + '</td>' +
          '<td style="white-space:nowrap">' + (c.off ? '<span class="dim">停用</span>' : '启用') + '</td>' +
          '<td class="num">' + (u.lines || 0) + '</td>' +
          '<td style="white-space:nowrap;text-align:right">' +
          '<button class="btn ghost sm" data-coaedit="' + esc(c.code) + '" title="改名称/归类/备注">改</button>' +
          '<button class="btn ghost sm" data-coaoff="' + esc(c.code) + '" data-off="' + (c.off ? '0' : '1') + '" title="' + (c.off ? '重新启用' : '停用（历史与报表不变）') + '">' + (c.off ? '启用' : '停用') + '</button>' +
          '<button class="btn ghost sm" data-coadel="' + esc(c.code) + '" title="删除（有引用/有子科目会被拦下）">删</button>' +
          '</td></tr>';
      }).join('');

      var selCount = Object.keys(selCodes).filter(function (k) { return selCodes[k]; }).length;
      var unusedCount = custom.filter(function (c) {
        return (FB.coaUsage && FB.coaUsage(c.code).lines === 0) && (!FB.coaKids || FB.coaKids(c.code).length === 0);
      }).length;

      /* 实时预览：改归类会把这笔余额从哪一行挪到哪一行 */
      var previewHtml = '';
      if (editing) {
        var imp = null;
        try { imp = FB.coaImpact(editing, curBase); } catch (e) { imp = null; }
        if (imp) {
          if (imp.moved) {
            previewHtml = '<div class="rpt-note-s" style="background:#fff8e6;border-left:3px solid #e6a700;padding:8px 10px;margin:6px 0">' +
              '⚠ 改了归类，报表会挪行：这个科目当前余额 <b>' + money(imp.balance) + '</b>，' +
              '将从「' + esc((imp.fromSt || '') + ' · ' + imp.fromLine) + '」挪到「' + esc((imp.toSt || '') + ' · ' + imp.toLine) + '」。' +
              (imp.note ? ' <span class="dim">' + esc(imp.note) + '</span>' : '') + '</div>';
          } else {
            previewHtml = '<div class="rpt-note-s" style="background:#eef8f2;border-left:3px solid #3a9;padding:8px 10px;margin:6px 0">' +
              '✓ 归类不变，报表行次不动（当前余额 ' + money(imp.balance) + '，落「' + esc(imp.fromSt || '—') + ' · ' + esc(imp.fromLine) + '」）。</div>';
          }
        }
      }

      /* v268：新增科目更省事 —— 先选上级，自动给下一个子编码；改编码时实时提示校验结果 */
      var parentOpts = ['<option value="">— 顶级科目（4 位编码）—</option>'].concat(
        builtin.map(function (c) {
          return '<option value="' + esc(c.code) + '"' + ((curEdit ? '' : newParent) === c.code ? ' selected' : '') + '>' +
            esc(c.code + ' ' + c.name) + '</option>';
        })
      ).concat(custom.filter(function (c) { return !c.off; }).map(function (c) {
        return '<option value="' + esc(c.code) + '"' + ((curEdit ? '' : newParent) === c.code ? ' selected' : '') + '>' +
          esc('　└ ' + c.code + ' ' + c.name) + '</option>';
      })).join('');

      return '<div class="rpt-note-s">自定义科目 <b>' + custom.length + '</b> 个（停用 <b>' + custom.filter(function (c) { return c.off; }).length + '</b>）· 内置 <b>' + builtin.length + '</b> 个' +
        '。自定义科目的凭证按自己的编码显示，报表按「归类到的标准科目」汇总；停用的不再出现在新凭证下拉里，历史沿用。</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 8px">' +
        '<button class="btn ghost sm" id="coaExport">导出科目表 CSV</button>' +
        '<span class="dim" style="font-size:11px">|</span>' +
        '<button class="btn ghost sm" id="coaSelOff"' + (selCount ? '' : ' disabled') + '>批量停用' + (selCount ? '（' + selCount + '）' : '') + '</button>' +
        '<button class="btn ghost sm" id="coaSelOn"' + (selCount ? '' : ' disabled') + '>批量启用' + (selCount ? '（' + selCount + '）' : '') + '</button>' +
        '<button class="btn ghost sm" id="coaSelDel"' + (selCount ? '' : ' disabled') + '>批量删除' + (selCount ? '（' + selCount + '）' : '') + '</button>' +
        '<button class="btn ghost sm" id="coaClean"' + (unusedCount ? '' : ' disabled') + ' title="删掉所有没被凭证用过、也没有子科目的自定义科目">一键清理未使用（' + unusedCount + '）</button>' +
        '</div>' +
        (custom.length ? '<div class="preview-table" style="max-height:30vh"><table class="rpt"><thead><tr>' +
          '<th style="width:26px"><input type="checkbox" id="coaSelAll"' + (custom.length && selCount === custom.length ? ' checked' : '') + '></th>' +
          '<th style="width:92px">编码</th><th>名称（悬停看归类）</th>' +
          '<th style="width:110px">进报表哪一行</th><th style="width:44px">状态</th><th class="num" style="width:52px">用量</th><th style="width:132px"></th></tr></thead><tbody>' +
          rowsHtml + '</tbody></table></div>'
          : '<div class="rpt-note-s">还没有自定义科目。用下面的「新增科目」建一个。</div>') +
        '<h4 style="margin:14px 0 6px">' + (editing ? '编辑科目 ' + esc(editing) : '新增科目') + '</h4>' +
        (editing ? '' :
          '<div class="form-grid" style="margin-bottom:6px">' +
          '<div class="field"><label for="coaParent">① 建在哪个科目下面（可选）</label>' +
          '<select id="coaParent" class="inp sm">' + parentOpts + '</select></div>' +
          '<div class="field"><label>&nbsp;</label>' +
          '<button class="btn ghost sm" id="coaAutoCode" style="width:100%">② 自动取下一个子编码</button></div>' +
          '</div>') +
        '<div class="form-grid" style="margin-top:4px">' +
        '<div class="field"><label for="coaCode">科目编码' + (editing ? '' : '（4 位，或上级编码后接 2~6 位子码）') + '</label>' +
        '<input id="coaCode" class="inp sm" placeholder="如 6605 或 660201"' + (editing ? ' readonly value="' + esc(editing) + '"' : ' value="' + esc(newCode) + '"') + '></div>' +
        '<div class="field"><label for="coaName">科目名称</label>' +
        '<input id="coaName" class="inp sm" placeholder="如 办公费" value="' + esc(curEdit ? curEdit.name : newName) + '"></div>' +
        '<div class="field"><label for="coaBase">归类到标准科目（决定报表落哪一行）</label>' +
        '<select id="coaBase" class="inp sm">' + baseOpts + '</select></div>' +
        '<div class="field"><label for="coaNote">备注（选填）</label>' +
        '<input id="coaNote" class="inp sm" placeholder="如 归行政部" value="' + esc(curEdit && curEdit.note ? curEdit.note : '') + '"></div>' +
        '</div>' +
        (editing ? '' : '<div id="coaCheck" class="rpt-note-s" style="margin:0 0 6px"></div>') +
        previewHtml +
        '<div style="margin-top:6px">' +
        '<button class="btn primary sm" id="coaAdd">' + (editing ? '保存修改' : '＋ 新增科目') + '</button>' +
        (editing ? ' <button class="btn ghost sm" id="coaCancel">取消编辑</button>' : '') +
        '</div>' +
        (editing ? '' :
          '<h4 style="margin:16px 0 6px">批量导入</h4>' +
          '<div class="rpt-note-s">每行一条：<code>编码,名称,归类标准科目编码[,备注]</code>，逗号/中文逗号/Tab 都行；# 开头的行忽略。</div>' +
          '<textarea id="coaImportTxt" class="inp" style="width:100%;height:70px;margin-top:4px" placeholder="6605,办公费,6602&#10;660501,办公用品,6602,行政部"></textarea>' +
          '<div style="margin-top:6px"><button class="btn ghost sm" id="coaImportBtn">批量导入</button></div>') +
        '<div class="rpt-note-s" style="margin-top:12px">内置科目：' +
        builtin.map(function (c) { return esc(c.code + ' ' + c.name); }).join('、') + '</div>';
    }

    function draw() {
      var months = [];
      try { months = (FB.MONTHS && FB.MONTHS.slice()) || []; } catch (e) { months = []; }
      if (months.length) {
        if (!tbMonth || months.indexOf(tbMonth) < 0) {
          var de2 = null;
          try { de2 = FB.latestMonth ? FB.latestMonth() : null; } catch (e2) { de2 = null; }
          tbMonth = (de2 && months.indexOf(de2) >= 0) ? de2 : months[months.length - 1];
        }
      }
      el.innerHTML =
        '<div class="tabs">' +
        '<button class="tab' + (tab === 'tb' ? ' on' : '') + '" data-coatab="tb">科目余额表</button>' +
        '<button class="tab' + (tab === 'mg' ? ' on' : '') + '" data-coatab="mg">管理科目</button>' +
        '</div>' +
        (tab === 'tb'
          ? '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">' +
            '<label class="rpt-note-s" style="margin:0">月份 <select id="coaTbMonth" class="inp sm">' +
            months.map(function (m) { return '<option value="' + esc(m) + '"' + (m === tbMonth ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') +
            '</select></label>' +
            '<label class="rpt-note-s" style="margin:0"><input type="checkbox" id="coaTbCustom"' + (onlyCustom ? ' checked' : '') + '> 只看自定义科目</label>' +
            '<span style="flex:1"></span>' +
            '<button class="btn ghost sm" id="coaTbXlsx" title="导成 Excel（含按报表行汇总，可直接交给会计）">导出 Excel</button>' +
            '<button class="btn ghost sm" id="coaTbPrint" title="按 A4 打印（只印这张表）">打印</button>' +
            '</div>' + drawTrialBalance(months)
          : drawManage(months));
      try { if (tab === 'mg' && !editing) renderCodeCheck(); } catch (eRC) {}
    }

    function readForm() {
      return {
        code: (mk.querySelector('#coaCode') || {}).value,
        name: (mk.querySelector('#coaName') || {}).value,
        base: (mk.querySelector('#coaBase') || {}).value,
        note: (mk.querySelector('#coaNote') || {}).value
      };
    }

    /* v268：新增表单的编码校验提示 —— 不用等点保存才告诉你错了 */
    function renderCodeCheck() {
      var box = mk.querySelector('#coaCheck');
      if (!box) return;
      var codeEl = mk.querySelector('#coaCode');
      var code = ((codeEl || {}).value || '').trim().replace(/[．。]/g, '.').replace(/\s/g, '');
      var nameEl = mk.querySelector('#coaName');
      if (nameEl) newName = nameEl.value;
      if (!code) { box.innerHTML = '<span class="dim">填编码后这里会实时告诉你「能不能建、会归到哪一行」。</span>'; return; }
      var all = (FB.coaList && FB.coaList()) || [];
      var dup = all.filter(function (c) { return c.code === code; })[0];
      var ok = /^\d{4}([.]?\d{1,6})?$/.test(code);
      if (dup) { box.innerHTML = '<span style="color:#c33">\u2717 编码 ' + esc(code) + ' 已存在（' + esc(dup.name) + '）。换个编码，或去编辑它。</span>'; return; }
      if (!ok) { box.innerHTML = '<span style="color:#c33">\u2717 编码格式不对：应是 4 位数字，或上级编码后接 2~6 位（如 660201）。</span>'; return; }
      var digits = code.replace(/[^0-9]/g, '');
      if (digits.length > 4) {
        var par = (FB.coaNearestParent && FB.coaNearestParent(code)) || '';
        if (!par) { box.innerHTML = '<span style="color:#c33">\u2717 建子科目要先有上级：' + esc(digits.slice(0, 4)) + ' 不存在。先去建它。</span>'; return; }
        var pObj = all.filter(function (c) { return c.code === par; })[0] || {};
        var lineCode = pObj.base || par;   /* 自定义上级按它归类的标准科目算报表行 */
        var lin = (FB.coaReportLine && FB.coaReportLine(lineCode)) || {};
        /* 若用户在上面（父科目）选了上级，提示「归类会跟随上级」 */
        var willInherit = '';
        var baseSelEl = mk.querySelector('#coaBase');
        if (baseSelEl) willInherit = baseSelEl.value;
        box.innerHTML = '<span style="color:#2a7">\u2713 可以建：作为「' + esc(par + ' ' + (pObj.name || '')) + '」的子科目，报表跟着上级落到「' +
          esc((lin.st || '') + ' · ' + (lin.line || '—')) + '」。</span>';
        return;
      }
      box.innerHTML = '<span style="color:#2a7">\u2713 可以建：这是一个顶级 4 位科目，报表落哪一行由下面的「归类到」决定。</span>';
    }

    mk.addEventListener('change', function (e) {
      if (e.target.id === 'coaTbMonth') { tbMonth = e.target.value; tab = 'tb'; draw(); return; }
      if (e.target.id === 'coaTbCustom') { onlyCustom = e.target.checked; tab = 'tb'; draw(); return; }
      if (e.target.id === 'coaBase') { baseTouched = true; pendingBase = e.target.value; draw(); return; }   /* 改归类 → 立刻刷新预览 */
      if (e.target.id === 'coaParent') {
        /* 只记下来，不重画整个表单；但要顺手把「归类」下拉跟着上级改过来 */
        newParent = e.target.value;
        if (!baseTouched) {
          var allc = (FB.coaList && FB.coaList()) || [];
          var pv2 = allc.filter(function (c) { return c.code === newParent; })[0];
          var bsel = mk.querySelector('#coaBase');
          if (pv2 && bsel) bsel.value = pv2.base || pv2.code;
        }
        return;
      }
      if (e.target.id === 'coaCode') { newCode = e.target.value; renderCodeCheck(); return; }
      if (e.target.id === 'coaName') { newName = e.target.value; return; }
      if (e.target.getAttribute && e.target.getAttribute('data-coasel') != null) {
        var sc = e.target.getAttribute('data-coasel');
        if (e.target.checked) selCodes[sc] = true; else delete selCodes[sc];
        draw();   /* 刷新「批量xx（n）」按钮上的计数 */
        return;
      }
      if (e.target.id === 'coaSelAll') {
        selCodes = {};
        if (e.target.checked) {
          ((FB.coaList && FB.coaList()) || []).forEach(function (c) { if (c.custom) selCodes[c.code] = true; });
        }
        draw(); return;
      }
    });
    mk.addEventListener('input', function (e) {
      if (e.target.id === 'coaCode') { newCode = e.target.value; renderCodeCheck(); return; }
      if (e.target.id === 'coaName') { newName = e.target.value; return; }
    });

    mk.addEventListener('click', function (e) {
      var tb2 = e.target.closest('[data-coatab]');
      if (tb2) { e.preventDefault(); tab = tb2.getAttribute('data-coatab'); draw(); return; }

      var go = e.target.closest('[data-coagoto]');
      if (go) {
        e.preventDefault();
        var m = tbMonth || (window.ST && ST.month);
        var c0 = go.getAttribute('data-coagoto');
        var accts = [c0].concat((FB.coaKids && FB.coaKids(c0)) || []);
        closeModal(mk);
        openVoucherList(m, { accts: accts });
        return;
      }

      var add = e.target.closest('#coaAdd');
      if (add) {
        e.preventDefault();
        var f = readForm(), r;
        if (editing) r = (FB.coaEdit && FB.coaEdit(editing, f)) || { ok: false, msg: '功能不可用' };
        else r = (FB.coaAdd && FB.coaAdd(f)) || { ok: false, msg: '功能不可用' };
        toast(r.ok ? (editing ? '已保存科目 ' + editing : '已新增科目 ' + r.code) : r.msg, r.ok ? 'ok' : 'warn');
        if (r.ok) {
          editing = null; pendingBase = null;
          newCode = ''; newName = ''; newParent = ''; baseTouched = false;   /* v268：成功后清空，接着建下一个 */
          draw(); if (typeof onDone === 'function') onDone();
        }
        return;
      }

      /* v268：按「上级」自动取下一个子编码 */
      var auto = e.target.closest('#coaAutoCode');
      if (auto) {
        e.preventDefault();
        var parSel = (mk.querySelector('#coaParent') || {}).value || '';
        if (!parSel) { toast('先在上面选一个上级科目；顶级科目请自己填 4 位编码', 'warn'); return; }
        var nc = (FB.coaNextChildCode && FB.coaNextChildCode(parSel)) || { ok: false, msg: '功能不可用' };
        if (!nc.ok) { toast(nc.msg, 'warn'); return; }
        newCode = nc.code;
        var codeInp = mk.querySelector('#coaCode');
        if (codeInp) codeInp.value = nc.code;
        renderCodeCheck();
        toast('已填入 ' + nc.code + '（该上级下已有 ' + (nc.existing || 0) + ' 个子科目）', 'ok');
        return;
      }

      /* v268：批量停用 / 启用 / 删除 / 一键清理未使用 */
      function selArr() { return Object.keys(selCodes).filter(function (k) { return selCodes[k]; }); }
      var so = e.target.closest('#coaSelOff');
      if (so) {
        e.preventDefault();
        var a1 = selArr(); if (!a1.length) return;
        var r1 = (FB.coaSetOffMany && FB.coaSetOffMany(a1, true)) || { ok: false, done: [], failed: [] };
        toast(r1.ok ? ('已停用 ' + r1.done.length + ' 个科目') : ('停用 ' + r1.done.length + ' 个，' + r1.failed.length + ' 个失败：' + ((r1.failed[0] || {}).msg || '')), r1.ok ? 'ok' : 'warn');
        selCodes = {}; draw(); if (r1.ok && typeof onDone === 'function') onDone();
        return;
      }
      var sn = e.target.closest('#coaSelOn');
      if (sn) {
        e.preventDefault();
        var a2 = selArr(); if (!a2.length) return;
        var r2 = (FB.coaSetOffMany && FB.coaSetOffMany(a2, false)) || { ok: false, done: [], failed: [] };
        toast(r2.ok ? ('已启用 ' + r2.done.length + ' 个科目') : ('启用 ' + r2.done.length + ' 个，' + r2.failed.length + ' 个失败'), r2.ok ? 'ok' : 'warn');
        selCodes = {}; draw(); return;
      }
      var sd = e.target.closest('#coaSelDel');
      if (sd) {
        e.preventDefault();
        var a3 = selArr(); if (!a3.length) return;
        if (!window.confirm('确定删除这 ' + a3.length + ' 个科目？\n被凭证用过或有子科目的会被跳过（可改用停用）。')) return;
        var r3 = (FB.coaDelMany && FB.coaDelMany(a3)) || { ok: false, done: [], failed: [] };
        toast('已删除 ' + r3.done.length + ' 个' + (r3.failed.length ? ('，跳过 ' + r3.failed.length + ' 个（' + r3.failed[0].msg + '）') : ''), r3.failed.length ? 'warn' : 'ok');
        selCodes = {}; draw(); return;
      }
      var cl = e.target.closest('#coaClean');
      if (cl) {
        e.preventDefault();
        var cd = (FB.coaDeleteUnused && FB.coaDeleteUnused()) || { candidates: [] };
        if (!cd.candidates.length) { toast('没有可清理的科目', 'warn'); return; }
        if (!window.confirm('将删除 ' + cd.candidates.length + ' 个从未被凭证使用、也没有子科目的自定义科目。确定？')) return;
        var rr2 = cd.result || { done: [], failed: [] };
        toast('已清理 ' + rr2.done.length + ' 个未使用科目', 'ok');
        draw(); return;
      }
      var cancel = e.target.closest('#coaCancel');
      if (cancel) { e.preventDefault(); editing = null; pendingBase = null; newCode = ''; newName = ''; newParent = ''; baseTouched = false; draw(); return; }

      var ed = e.target.closest('[data-coaedit]');
      if (ed) { e.preventDefault(); editing = ed.getAttribute('data-coaedit'); pendingBase = null; newCode = ''; newName = ''; newParent = ''; baseTouched = false; tab = 'mg'; draw(); return; }

      var off = e.target.closest('[data-coaoff]');
      if (off) {
        e.preventDefault();
        var code = off.getAttribute('data-coaoff'), setOff = off.getAttribute('data-off') === '1';
        /* v268：停用前先把影响摆出来（几张凭证、多少钱、有没有子科目），避免误操作 */
        if (setOff) {
          var imp = (FB.coaOffImpact && FB.coaOffImpact(code)) || null;
          var extra = '';
          if (imp) {
            extra = '\n\n' + imp.msg;
            if (imp.hasKids && imp.kidsOff < imp.kids.length) {
              extra += '\n注意：它有 ' + imp.kids.length + ' 个子科目，其中 ' + (imp.kids.length - imp.kidsOff) + ' 个还在启用 —— 子科目不会自动跟着停用。';
            }
          }
          if (!window.confirm('停用科目 ' + code + '？' + extra)) return;
        }
        var ro = (FB.coaSetOff && FB.coaSetOff(code, setOff)) || { ok: false, msg: '功能不可用' };
        toast(ro.ok ? (setOff ? '已停用 ' + code + '，历史与报表不变，只是新凭证不再出现' : '已启用 ' + code) : ro.msg, ro.ok ? 'ok' : 'warn');
        if (ro.ok) draw();
        return;
      }

      var del = e.target.closest('[data-coadel]');
      if (del) {
        e.preventDefault();
        var code2 = del.getAttribute('data-coadel');
        if (!window.confirm('确定删除科目 ' + code2 + '？如已被凭证用过请改用「停用」。')) return;
        var rr = (FB.coaDel && FB.coaDel(code2)) || { ok: false, msg: '功能不可用' };
        toast(rr.ok ? '已删除科目' : rr.msg, rr.ok ? 'ok' : 'warn');
        if (rr.ok) { if (editing === code2) { editing = null; pendingBase = null; } draw(); }
        return;
      }

      var imp = e.target.closest('#coaImportBtn');
      if (imp) {
        e.preventDefault();
        var txt = (mk.querySelector('#coaImportTxt') || {}).value || '';
        var ri = (FB.coaImport && FB.coaImport(txt)) || { ok: false, added: [], failed: [] };
        if (ri.failed && ri.failed.length) {
          toast('导入 ' + ri.added.length + ' 条，' + ri.failed.length + ' 条失败：第 ' + ri.failed[0].line + ' 行 ' + ri.failed[0].msg, 'warn');
        } else {
          toast(ri.added.length ? '已导入 ' + ri.added.length + ' 条科目' : '没有可导入的行', ri.added.length ? 'ok' : 'warn');
        }
        newCode = ''; newName = ''; newParent = '';
        if (ri.added.length) { draw(); if (typeof onDone === 'function') onDone(); }
        return;
      }

      var tbx = e.target.closest('#coaTbXlsx');
      if (tbx) { e.preventDefault(); coaTrialXlsx(tbMonth, onlyCustom); return; }
      var tbp = e.target.closest('#coaTbPrint');
      if (tbp) { e.preventDefault(); coaTrialPrint(tbMonth, onlyCustom); return; }

      var ex = e.target.closest('#coaExport');
      if (ex) {
        e.preventDefault();
        var csv = (FB.coaCSV && FB.coaCSV()) || '';
        if (!csv) { toast('没有可导出的科目', 'warn'); return; }
        download(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), '会计科目表.csv');
        toast('已导出科目表');
        return;
      }
    });
    draw();
    return mk;
  }

  /* v269：科目余额表 → Excel / 打印。
     Excel 走和三大报表同一套 stackBook（封面 + 目录 + 两个 sheet：明细 + 按报表行汇总），
     打印走 printArea（只印这张表、A4、带账套/月份/打印时间落款）。*/
  function coaTrialFileTag(d) {
    return String(d.month || '').replace('-', '年') + '月';
  }
  function coaTrialSheets(d) {
    var aoa = [['科目编码', '科目名称', '方向', '当月发生', '余额', '进报表哪一行', '标记']];
    d.rows.forEach(function (r) {
      aoa.push([r.code, r.name, r.normal === 'D' ? '借' : '贷',
        Math.round(r.monthAmount * 100) / 100, Math.round(r.balance * 100) / 100,
        r.reportSt ? (r.reportSt + ' · ' + r.reportLine) : '',
        [r.custom ? '自定义' : '', r.off ? '停用' : ''].filter(Boolean).join(' ')]);
    });
    aoa.push([]);
    aoa.push(['借方余额合计', '', '', '', Math.round(d.sumDr * 100) / 100, '', '']);
    aoa.push(['贷方余额合计', '', '', '', Math.round(d.sumCr * 100) / 100, '', '']);
    var lineAoa = [['报表', '行次', '金额', '由哪些科目组成', '科目数']];
    d.byLine.forEach(function (g) {
      lineAoa.push([g.st === '利润表' ? '利润表' : '资产负债', g.line, Math.round(g.sum * 100) / 100, g.codes.join('、'), g.n]);
    });
    return { aoa: aoa, lineAoa: lineAoa };
  }
  function coaTrialXlsx(month, onlyCustom) {
    try {
      var d = (FB.coaTrialAoa && FB.coaTrialAoa(month, onlyCustom)) || null;
      if (!d || !d.rows.length) { toast('这个月没有可导出的科目余额', 'warn'); return; }
      var sh = coaTrialSheets(d);
      var wb = stackBook({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: '科目余额表', period: d.month,
        bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        count: d.rows.length,
        note: '「当月发生」是本科目含子科目的本期发生额，「余额」是截至月末的累计数。第二张表把科目按报表行汇总，方便核对报表每一行由哪些科目加出来。金额单位：元。' + (onlyCustom ? '（只看自定义科目）' : ''),
        sheets: [
          { name: '科目余额表', aoa: sh.aoa, desc: '科目编码/名称/方向/当月发生/期末余额/进报表哪一行', cols: [{ wch: 12 }, { wch: 24 }, { wch: 6 }, { wch: 14 }, { wch: 14 }, { wch: 24 }, { wch: 12 }] },
          { name: '按报表行汇总', aoa: sh.lineAoa, desc: '每一行报表由哪些科目加出来', cols: [{ wch: 10 }, { wch: 26 }, { wch: 14 }, { wch: 46 }, { wch: 8 }] }
        ]
      });
      writeXlsx(wb, '科目余额表_' + coaTrialFileTag(d) + '.xlsx');
      toast('已导出科目余额表（' + d.month + '，封面 + 目录 + 2 张表）');
    } catch (e) { toast('导出失败：' + (e && e.message || e), 'err'); }
  }
  function coaTrialPrint(month, onlyCustom) {
    var d = (FB.coaTrialAoa && FB.coaTrialAoa(month, onlyCustom)) || null;
    if (!d || !d.rows.length) { toast('这个月没有可打印的科目余额', 'warn'); return; }
    var sh = coaTrialSheets(d);
    var fmt = function (v) {
      var n = +v || 0;
      return (n < 0 ? '−' : '') + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    };
    var perPage = 32, pages = [];
    for (var i = 0; i < d.rows.length; i += perPage) pages.push(d.rows.slice(i, i + perPage));
    if (!pages.length) pages = [[]];
    var h = '';
    pages.forEach(function (pg, pi) {
      h += '<div class="pa-page">';
      h += '<h1>科目余额表</h1><p class="pa-sub">编制月份 ' + esc(d.month) + ' · 金额单位：元' + (onlyCustom ? ' · 只看自定义科目' : '') + '</p>';
      h += '<table class="pa-tbl"><thead><tr><th>科目编码</th><th>科目名称</th><th style="text-align:center">方向</th>' +
           '<th class="pa-num">当月发生</th><th class="pa-num">余额</th><th>进报表哪一行</th></tr></thead><tbody>';
      pg.forEach(function (r) {
        h += '<tr><td>' + esc(r.code) + '</td><td>' + esc(r.name) + (r.custom ? '（自定义）' : '') + (r.off ? '（停用）' : '') + '</td>' +
          '<td style="text-align:center">' + (r.normal === 'D' ? '借' : '贷') + '</td>' +
          '<td class="pa-num">' + fmt(r.monthAmount) + '</td><td class="pa-num">' + fmt(r.balance) + '</td>' +
          '<td style="font-size:8.5pt;color:#555">' + esc(r.reportSt ? (r.reportSt + ' · ' + r.reportLine) : '—') + '</td></tr>';
      });
      h += '</tbody></table>';
      h += '<p class="pa-chk">借方余额合计 ' + fmt(d.sumDr) + ' · 贷方余额合计 ' + fmt(d.sumCr) +
        ' · 第 ' + (pi + 1) + ' 页 / 共 ' + pages.length + ' 页</p>';
      h += '</div>';
    });
    printArea(h);
  }

  function openAdjustForm(id, onDone, presetKey) {
    var cur = id && FB.adjustOf ? FB.adjustOf(id) : null;
    var lines = cur && cur.lines && cur.lines.length
      ? cur.lines.map(function (l) { return { acct: l.acct, dr: l.dr, cr: l.cr, aux: l.aux || null }; })
      : [{ acct: '6602', dr: 0, cr: 0 }, { acct: '2202', dr: 0, cr: 0 }];
    var accts = (FB.voucherAccounts && FB.voucherAccounts()) || [];
    function optsHtml(sel) {
      return accts.map(function (a) {
        return '<option value="' + esc(a.code) + '"' + (a.code === sel ? ' selected' : '') + '>' +
          esc(a.code + ' ' + a.name) + '</option>';
      }).join('');
    }
    function rowsHtml() {
      return lines.map(function (l, i) {
        var aux = l.aux || {};
        return '<tr><td><select class="inp sm adj-acct" data-i="' + i + '">' + optsHtml(l.acct) + '</select></td>' +
          '<td><input class="inp sm adj-dr" data-i="' + i + '" inputmode="decimal" value="' + (l.dr ? l.dr : '') + '"></td>' +
          '<td><input class="inp sm adj-cr" data-i="' + i + '" inputmode="decimal" value="' + (l.cr ? l.cr : '') + '"></td>' +
          '<td><input class="inp sm adj-party" data-i="' + i + '" placeholder="往来/客户" value="' + esc(aux.party || '') + '"></td>' +
          '<td><input class="inp sm adj-dept" data-i="' + i + '" placeholder="部门" value="' + esc(aux.dept || '') + '"></td>' +
          '<td><input class="inp sm adj-project" data-i="' + i + '" placeholder="项目" value="' + esc(aux.project || '') + '"></td>' +
          '<td><button class="btn ghost sm" data-rmrow="' + i + '" title="删这一行">删</button></td></tr>';
      }).join('');
    }
    var tpls = (FB.adjustTemplates && FB.adjustTemplates()) || [];
    var body = '<div class="rpt-note-s">调整凭证不走业务单据：计提折旧、补提税金、科目调账用它。' +
      '借贷必须相等；货币资金（1001）请通过资金流水录。保存后利润表 / 资产负债表同步变化。' +
      '红字冲销：金额填负数（如 -300），或点下方「整单取负」。</div>' +
      '<div class="form-grid">' +
      '<div class="field"><label for="adjTpl">常用模板</label>' +
      '<select id="adjTpl" class="inp sm"><option value="">— 不用模板，手工录 —</option>' +
      tpls.map(function (t) { return '<option value="' + esc(t.key) + '">' + esc(t.name) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label for="adjDate">日期<em>*</em></label>' +
      '<input id="adjDate" type="date" value="' + esc(cur ? cur.date : (ST.month ? ST.month + '-01' : '')) + '"></div>' +
      '<div class="field"><label for="adjMemo">摘要</label>' +
      '<input id="adjMemo" type="text" value="' + esc(cur ? cur.memo : '') + '" placeholder="例如：补提本月办公费"></div>' +
      '</div>' +
      '<div class="preview-table cl-scroll" style="margin-top:10px"><table class="rpt"><thead><tr>' +
      '<th>科目</th><th class="num">借方</th><th class="num">贷方</th>' +
      '<th>往来（选填）</th><th>部门（选填）</th><th>项目（选填）</th><th></th></tr></thead>' +
      '<tbody id="adjRows">' + rowsHtml() + '</tbody></table></div>' +
      '<div style="margin-top:8px"><button class="btn ghost sm" id="adjAddRow">＋ 加一行</button>' +
      ' <button class="btn ghost sm" id="adjNeg" title="把每行金额取负，做红字冲销">整单取负</button>' +
      ' <span class="dim" id="adjSum"></span></div>' +
      /* v267：所见即所得 —— 这张凭证一记账，报表哪几行会变、变多少 */
      '<div id="adjPreview" style="margin-top:10px"></div>';
    var mask = modal({
      eyebrow: '复式凭证 · 手工调整',
      title: cur ? '改调整凭证' : '新增调整凭证',
      sub: '保存为草稿 → 提交 → 审核通过才记账（已审核要改先反审核）；借贷平衡校验不通过不会落库',
      size: 'wide', body: body,
      footer: (cur ? '<button class="btn ghost" id="adjDel">删除</button>' : '') +
        '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="adjOk">保存（草稿）</button>'
    });
    var rowsEl = mask.querySelector('#adjRows');
    var sumEl = mask.querySelector('#adjSum');
    function syncLines() {
      var trs = rowsEl.querySelectorAll('tr');
      lines = Array.prototype.map.call(trs, function (tr) {
        var aux = {
          party: (tr.querySelector('.adj-party') ? tr.querySelector('.adj-party').value : '').trim(),
          dept: (tr.querySelector('.adj-dept') ? tr.querySelector('.adj-dept').value : '').trim(),
          project: (tr.querySelector('.adj-project') ? tr.querySelector('.adj-project').value : '').trim()
        };
        var hasAux = false;
        ['party', 'dept', 'project'].forEach(function (k) { if (aux[k]) hasAux = true; });
        return {
          acct: tr.querySelector('.adj-acct').value,
          dr: numInput(tr.querySelector('.adj-dr').value),
          cr: numInput(tr.querySelector('.adj-cr').value),
          aux: hasAux ? aux : null
        };
      });
      var dr = 0, cr = 0;
      lines.forEach(function (l) { dr += l.dr; cr += l.cr; });
      sumEl.innerHTML = '借 ' + moneyFmt(dr) + ' / 贷 ' + moneyFmt(cr) +
        (Math.abs(dr - cr) < 0.01 ? ' <span class="up">✓ 平</span>' : ' <span class="cl-out">✗ 差 ' + moneyFmt(dr - cr) + '</span>') +
        (dr < -0.005 || cr < -0.005 ? ' <span class="cl-out">红字</span>' : '');
      renderAdjPreview();
    }
    /* v267：把「这张凭证会影响报表哪一行、影响多少」当场算给用户看。
       借增加资产/费用，贷增加负债/权益/收入 —— 按科目自然方向折算成对报表行的增减。 */
    function renderAdjPreview() {
      var box = mask.querySelector('#adjPreview');
      if (!box) return;
      var byLine = {}, order = [];
      lines.forEach(function (l) {
        if (!l.acct) return;
        var rl = (FB.coaReportLine && FB.coaReportLine(l.acct)) || {};
        if (!rl.st) return;
        var k = rl.st + '|' + rl.line;
        if (!byLine[k]) { byLine[k] = { st: rl.st, line: rl.line, sum: 0, accts: [] }; order.push(k); }
        /* 报表行金额 = 该行在「借-贷」上更正常的那个方向；费用/资产用 借-贷，收入/负债/权益用 贷-借 */
        var net = (l.dr || 0) - (l.cr || 0);
        var isIncomeLike = /收入|应付|预收|应交|职工薪酬|借款|实收|未分配|累计折旧|其他应付/.test(rl.line);
        byLine[k].sum += isIncomeLike ? -net : net;
        var nm = (FB.coaList ? (FB.coaList().filter(function (c) { return c.code === l.acct; })[0] || {}).name : '') || '';
        byLine[k].accts.push(l.acct + (nm ? ' ' + nm : ''));
      });
      if (!order.length) { box.innerHTML = '<div class="rpt-note-s">选了科目就显示「这张凭证会让报表哪一行变、变多少」。</div>'; return; }
      var rows = order.map(function (k) {
        var g = (function (k) { var o = null; Object.keys(byLine).forEach(function (kk) { if (kk === k) o = byLine[kk]; }); return o; })(k);
        if (!g) return '';
        var v = g.sum, cls = v > 0.005 ? 'up' : (v < -0.005 ? 'cl-out' : 'dim');
        var sign = v > 0.005 ? '+' : '';
        return '<tr><td>' + (g.st === '利润表' ? '利润表' : '资产负债表') + '</td><td>' + esc(g.line) + '</td>' +
          '<td class="num ' + cls + '">' + sign + moneyFmt(v) + '</td>' +
          '<td class="dim" style="font-size:11px">' + esc(g.accts.join('、')) + '</td></tr>';
      }).join('');
      box.innerHTML = '<div class="rpt-note-s" style="margin:0 0 4px">这张凭证一记账，报表这些行会变（正数=增加，负数=减少；借贷不平不影响预览，只是不会落库）：</div>' +
        '<div class="preview-table" style="max-height:22vh"><table class="rpt"><thead><tr>' +
        '<th>报表</th><th>行次</th><th class="num">变动金额</th><th>涉及科目</th></tr></thead><tbody>' +
        rows + '</tbody></table></div>';
    }
    mask.addEventListener('click', function (e) {
      var rm = e.target.closest('[data-rmrow]');
      if (rm) {
        e.preventDefault();
        if (rowsEl.querySelectorAll('tr').length <= 2) { toast('至少留两行分录', 'warn'); return; }
        syncLines();
        lines.splice(+rm.getAttribute('data-rmrow'), 1);
        rowsEl.innerHTML = rowsHtml();
        syncLines();
        return;
      }
      var add = e.target.closest('#adjAddRow');
      if (add) {
        e.preventDefault();
        syncLines();
        lines.push({ acct: '2202', dr: 0, cr: 0 });
        rowsEl.innerHTML = rowsHtml();
        syncLines();
        return;
      }
      var neg = e.target.closest('#adjNeg');
      if (neg) {
        e.preventDefault();
        syncLines();
        lines = lines.map(function (l) {
          return { acct: l.acct, dr: Math.round(-l.dr * 100) / 100, cr: Math.round(-l.cr * 100) / 100 };
        });
        rowsEl.innerHTML = rowsHtml();
        syncLines();
        toast('已整单取负（红字）');
      }
    });
    mask.addEventListener('input', function (e) {
      if (e.target.classList && (e.target.classList.contains('adj-dr') || e.target.classList.contains('adj-cr'))) syncLines();
    });
    mask.addEventListener('change', function (e) {
      if (e.target.classList && e.target.classList.contains('adj-acct')) { syncLines(); return; }
      if (e.target.id === 'adjTpl') {
        var t = tpls.filter(function (x) { return x.key === e.target.value; })[0];
        if (!t) return;
        lines = t.lines.map(function (l) { return { acct: l.acct, dr: l.dr || 0, cr: l.cr || 0 }; });
        rowsEl.innerHTML = rowsHtml();
        syncLines();
        var memoEl = mask.querySelector('#adjMemo');
        if (memoEl && !memoEl.value.trim()) memoEl.value = t.memo || '';
        toast('已套用模板：' + t.name);
      }
    });
    syncLines();
    /* v225：从管理入口点模板芯片进来时，直接把模板套上 */
    if (!cur && presetKey) {
      var pt = tpls.filter(function (x) { return x.key === presetKey; })[0];
      if (pt) {
        lines = pt.lines.map(function (l) { return { acct: l.acct, dr: l.dr || 0, cr: l.cr || 0 }; });
        rowsEl.innerHTML = rowsHtml();
        syncLines();
        var psel = mask.querySelector('#adjTpl');
        if (psel) psel.value = pt.key;
        var pmemo = mask.querySelector('#adjMemo');
        if (pmemo && !pmemo.value.trim()) pmemo.value = pt.memo || '';
      }
    }
    var delBtn = mask.querySelector('#adjDel');
    if (delBtn) delBtn.addEventListener('click', function () {
      if (!cur) return;
      FB.adjustDel(cur.id);
      closeModal(mask);
      toast('已删除调整凭证');
      if (typeof onDone === 'function') onDone();
    });
    mask.querySelector('#adjOk').addEventListener('click', function () {
      syncLines();
      var res = FB.adjustSave({
        id: cur ? cur.id : null,
        date: mask.querySelector('#adjDate').value,
        memo: mask.querySelector('#adjMemo').value,
        lines: lines
      });
      if (!res || !res.ok) { toast((res && res.msg) || '保存失败', 'err'); return; }
      closeModal(mask);
      var stt = (res && res.rec && FB.adjustStatusOf) ? FB.adjustStatusOf(res.rec) : 'draft';
      toast(stt === 'draft' ? '已保存为草稿（还没记账）——提交并审核通过后才进凭证本' : '已保存');
      if (typeof onDone === 'function') onDone();
    });
    return mask;
  }

  /* v219：凭证导出 CSV / 打印 */
  function voucherExportCSV(month) {
    var csv = FB.voucherCSV ? FB.voucherCSV(month) : '';
    if (!csv) { toast('本月没有凭证可导出', 'warn'); return; }
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '记账凭证_' + month + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast('已导出 ' + month + ' 凭证');
  }
  function voucherPrint(month) {
    var html = FB.voucherPrintHTML ? FB.voucherPrintHTML(month) : '';
    if (!html) { toast('本月没有凭证可打印', 'warn'); return; }
    var w = window.open('', '_blank');
    if (!w) { toast('浏览器拦了新窗口，允许弹窗后再试', 'warn'); return; }
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + esc(month) + ' 记账凭证</title>' +
      '<style>body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;padding:18px;color:#111}' +
      '.vp-item{page-break-inside:avoid;margin:14px 0}.vp-head{font-size:13px;margin-bottom:4px}' +
      'table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #999;padding:4px 6px}' +
      'th{background:#f3f3f3;text-align:left}.r{text-align:right}.sum{font-weight:600}' +
      '@media print{@page{size:A4;margin:14mm}}</style></head><body>' + html + '</body></html>');
    w.document.close();
    setTimeout(function () { try { w.focus(); w.print(); } catch (e) { } }, 200);
  }

  function openBackfill(month, onlyMod) {
    var pv = FB.backfillPreview(month);
    var rows = (pv.rows || []).filter(function (x) { return !onlyMod || x.mod === onlyMod; });
    if (!rows.length) { toast('这个月没有「单清了、钱没动」的单，不用补', 'ok'); return; }
    var total = 0;
    rows.forEach(function (x) { total += x.amount; });

    var body = '<p class="rpt-note-s">下面这些单在账上已经结清，可现金没动。补一笔流水并认领回去，' +
      '「本月收回/付出多少」才对得上；<b>日期默认取单据日期</b>，跟实际到账日不一样的可以逐行改。' +
      '整批只记一条撤销，补错了在「操作历史」里撤一次就全退。</p>' +
      '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr>' +
      '<th style="width:34px"><input type="checkbox" id="bfAll" checked></th>' +
      '<th>类型</th><th>日期（可改）</th><th>对象</th><th>摘要</th>' +
      '<th class="num">要补的钱</th></tr></thead><tbody>' +
      rows.map(function (x, i) {
        return '<tr data-i="' + i + '">' +
          '<td><input type="checkbox" class="bf-pick" checked></td>' +
          '<td>' + (x.mod === 'receivable' ? '<span class="up">收款</span>' : '<span class="cl-out">付款</span>') + '</td>' +
          '<td><input type="date" class="bf-date" value="' + esc(x.outDate) + '" style="width:150px"></td>' +
          '<td>' + esc(x.party || '（没写单位）') + '</td>' +
          '<td class="dim">' + esc(x.title || '') + '</td>' +
          '<td class="num strong">' + moneyFmt(x.amount) + '</td></tr>';
      }).join('') +
      '</tbody><tfoot><tr class="rpt-total"><td colspan="5">合计 ' + rows.length + ' 张</td>' +
      '<td class="num">' + moneyFmt(total) + '</td></tr></tfoot></table></div>' +
      '<div class="rpt-note-s">补出来的流水记在「资金流水」里，摘要写成「补记收款：…」，事后一眼能认出来。</div>';

    var mask = modal({
      eyebrow: '补流水',
      title: '预演：要给 ' + rows.length + ' 张单补流水',
      sub: '合计 ' + moneyFmt(total) + ' · 补之前先看一眼，确认了才落账',
      body: body,
      footer: '<button class="btn ghost" data-close>先不补</button>' +
        '<button class="btn primary" id="bfGo">确认补 ' + rows.length + ' 笔</button>'
    });

    var all = mask.querySelector('#bfAll');
    if (all) all.addEventListener('change', function () {
      $$('.bf-pick', mask).forEach(function (c) { c.checked = all.checked; });
    });

    mask.querySelector('#bfGo').addEventListener('click', function () {
      var items = [], bad = 0;
      $$('tbody tr[data-i]', mask).forEach(function (tr) {
        var pick = tr.querySelector('.bf-pick');
        if (!pick || !pick.checked) return;
        var i = +tr.getAttribute('data-i');
        var d = (tr.querySelector('.bf-date') || {}).value || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { bad++; return; }
        items.push({ mod: rows[i].mod, docId: rows[i].docId, date: d, amount: rows[i].amount });
      });
      if (!items.length) { toast(bad ? '日期没填对，先改日期' : '一笔都没勾', 'warn'); return; }
      var r = FB.backfillApply(items);
      if (!r.ok) {
        toast('一笔都没补成：' + ((r.failed[0] || {}).msg || '原因不明'), 'err');
        return;
      }
      closeModal(mask);
      render();
      var msg = '补了 ' + r.count + ' 笔流水，合计 ' + moneyFmt(r.total);
      if (r.failed && r.failed.length) msg += '；' + r.failed.length + ' 张没补成（' + r.failed[0].msg + '）';
      toast(msg, r.failed && r.failed.length ? 'warn' : 'ok');
    });
    return mask;
  }
