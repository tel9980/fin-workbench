  /* ---------------- v11：催收日历 ---------------- */
  function openCollectCal() {
    var m = ST.month;
    var cal = FB.collectCalendar(m, 30);
    var maxP = cal.promises.reduce(function (a, x) { return Math.max(a, x.amount); }, 1);

    var promiseRows = cal.promises.map(function (x) {
      var w = Math.round(x.amount / maxP * 100);
      return '<div class="cal-row"><span class="cal-date">' + esc(x.promiseDate.slice(5)) + '</span>' +
        '<span class="cal-party">' + esc(x.party) + '<i>' + esc(x.round || '') + '</i></span>' +
        '<span class="cal-bar"><i style="width:' + w + '%"></i></span>' +
        '<span class="cal-amt">' + moneyFmt(x.amount) + '</span></div>';
    }).join('') || '<div class="cal-empty">未来 30 天没有已承诺的回款日。在「应收催收」里填上「承诺回款日」就会出现在这里。</div>';

    var overdueRows = cal.overdue.slice(0, 10).map(function (x) {
      return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.title) + '</td><td>' + esc(x.dueDate) + '</td>' +
        '<td class="num bad">' + x.overdueDays + ' 天</td><td class="num">' + moneyFmt(x.amount) + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="dim">没有逾期未收</td></tr>';

    var dueRows = cal.dueSoon.slice(0, 10).map(function (x) {
      return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.title) + '</td><td>' + esc(x.dueDate) + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td></tr>';
    }).join('') || '<tr><td colspan="4" class="dim">未来 30 天没有新的到期</td></tr>';

    var overdueSum = cal.overdueTotal;
    var body =
      '<div class="cal-sum"><div><span>已承诺回款</span><b class="ok">' + moneyFmt(cal.promiseTotal) + '</b><i>' + cal.promises.length + ' 笔</i></div>' +
      '<div><span>未来 30 天到期</span><b>' + moneyFmt(cal.dueTotal) + '</b><i>' + cal.dueSoon.length + ' 笔</i></div>' +
      '<div><span>已逾期未收</span><b class="bad">' + moneyFmt(cal.overdueTotal) + '</b><i>' + cal.overdue.length + ' 笔</i></div></div>' +

      '<div class="ag-sec"><div class="ag-title">未来 30 天承诺回款（按承诺日排）</div>' +
      '<div class="cal-list">' + promiseRows + '</div></div>' +

      '<div class="ag-sec"><div class="ag-title">已逾期未收 · 按金额排序（合计 ' + moneyFmt(overdueSum) + '，与应收余额同口径）</div>' +
      '<div class="preview-table"><table><thead><tr><th>客户</th><th>事项</th><th>约定日</th><th class="num">逾期</th><th class="num">未收</th></tr></thead><tbody>' + overdueRows + '</tbody></table></div></div>' +

      '<div class="ag-sec"><div class="ag-title">未来 30 天新到期</div>' +
      '<div class="preview-table"><table><thead><tr><th>客户</th><th>事项</th><th>到期日</th><th class="num">金额</th></tr></thead><tbody>' + dueRows + '</tbody></table></div></div>';

    modal({
      eyebrow: '应收催收', title: '催收日历 · ' + U.mLabel(m),
      sub: '承诺回款日 / 近期到期 / 已逾期，一张表安排这周的催收电话', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" data-act="aging">看账龄分析</button>'
    });
  }

  /* ---------------- v11：付款计划 ---------------- */
  /* 付款日历：本月每一天要付几笔、多少；逾期与没定到期日单列，不混进格子。 */
  function openPayCal() {
    var cal = FB.payCalendar(ST.month);
    var DOW = ['一', '二', '三', '四', '五', '六', '日'];
    var head = DOW.map(function (d) { return '<div class="pc-dow">周' + d + '</div>'; }).join('');
    var body = cal.weeks.map(function (w) {
      var cells = w.cells.map(function (c) {
        var cls = 'pc-cell' + (c.inMonth ? '' : ' out') + (c.count ? ' has' : '') +
          (c.level ? ' lv-' + c.level : '') + (c.isToday ? ' today' : '');
        var inner = '<div class="pc-day">' + c.day + (c.isToday ? '<i class="pc-today">今天</i>' : '') + '</div>';
        if (c.count) {
          inner += '<div class="pc-cnt">' + c.count + ' 笔</div><div class="pc-amt">' + moneyFmt(c.amount) + '</div>';
        }
        return '<div class="' + cls + '"' + (c.count ? (' data-caldate="' + esc(c.date) + '" role="button" tabindex="0"') : '') + '>' + inner + '</div>';
      }).join('');
      var wt = (w.count ? ('<div class="pc-wsum">' + w.count + ' 笔 · ' + moneyFmt(w.amount) + '</div>') : '<div class="pc-wsum dim">—</div>');
      return '<div class="pc-week">' + cells + wt + '</div>';
    }).join('');

    var overdueBlock = cal.overdue.count
      ? ('<div class="ag-sec"><div class="ag-title">月初之前就到期的（不在格子里，已经在拖）</div>' +
        '<div class="preview-table"><table><thead><tr><th>供应商</th><th>事项</th><th>到期日</th><th class="num">未付</th><th>动作</th></tr></thead><tbody>' +
        cal.overdue.list.slice(0, 8).map(function (it) {
          return '<tr><td>' + esc(it.party) + '</td><td>' + esc(it.title) + '</td><td>' + esc(it.due) + '</td>' +
            '<td class="num bad">' + moneyFmt(it.amount) + '</td><td class="col-act"><button class="btn sm" data-pppay="' + esc(it.party) + '">去付款</button></td></tr>';
        }).join('') + '</tbody></table></div></div>')
      : '';

    var other = '';
    if (cal.after.count || cal.unplanned.count) {
      other = '<div class="pc-other">' +
        (cal.after.count ? ('<div><span>下月才到期</span><b>' + cal.after.count + ' 笔 · ' + moneyFmt(cal.after.amount) + '</b></div>') : '') +
        (cal.unplanned.count ? ('<div><span>没定到期日</span><b>' + cal.unplanned.count + ' 笔 · ' + moneyFmt(cal.unplanned.amount) + '</b><i>补日期或给供应商设账期</i></div>') : '') +
        '</div>';
    }

    var html = '<div class="cal-sum"><div><span>本月到期</span><b>' + moneyFmt(cal.monthAmount) + '</b><i>' + cal.monthCount + ' 笔</i></div>' +
      '<div><span>已逾期（月初前）</span><b class="bad">' + moneyFmt(cal.overdue.amount) + '</b><i>' + cal.overdue.count + ' 笔</i></div>' +
      '<div><span>本月最多的一天</span><b>' + (maxDay(cal) || '—') + '</b><i>' + (maxDayAmt(cal) ? moneyFmt(maxDayAmt(cal)) : '') + '</i></div></div>' +
      '<div class="ag-sec"><div class="ag-title">' + esc(cal.label) + ' · 每天要付多少（点有数的格子看当天明细）</div>' +
      '<div class="paycal"><div class="pc-head">' + head + '<div class="pc-dow pc-dow-sum">本周</div></div>' + body + '</div>' +
      '<div class="rpt-note-s">格子颜色：<b class="bad">红</b> = 已经过了这一天还没付 · <b class="warn">金</b> = 7 天内到期 · 绿 = 之后。只提醒、不自动付款。</div></div>' +
      overdueBlock + other;

    modal({
      eyebrow: '应付', title: '付款日历 · ' + cal.label,
      sub: '把本月的到期日摊到每一天：哪天三笔挤在一起、哪周可以缓，一眼看出来', size: 'wide', body: html,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn ghost" data-act="payplan">看付款计划</button>' +
        '<button class="btn primary" data-act="paywait">看该付名单</button>'
    });
    function maxDay(c) {
      var best = null;
      c.cells.forEach(function (x) { if (x.count && (!best || x.amount > best.amount)) best = x; });
      return best ? best.date.slice(5) : '';
    }
    function maxDayAmt(c) {
      var best = 0;
      c.cells.forEach(function (x) { if (x.amount > best) best = x.amount; });
      return best;
    }
  }

  document.addEventListener('click', function (e) {
    var cell = e.target && e.target.closest ? e.target.closest('[data-caldate]') : null;
    if (!cell) return;
    openPayDay(cell.getAttribute('data-caldate'));
  });

  /* 点日历里的一天 → 当天明细 */
  function openPayDay(date) {
    var cal = FB.payCalendar(ST.month);
    var cell = null;
    cal.cells.forEach(function (c) { if (c.date === date) cell = c; });
    if (!cell || !cell.count) return;
    var rows = cell.items.map(function (it) {
      return '<tr><td>' + esc(it.party) + '</td><td>' + esc(it.title) + '</td>' +
        '<td class="num">' + moneyFmt(it.amount) + '</td>' +
        '<td class="cc-td-note">' + (it.derived ? ('按账期 ' + it.term + ' 天推算') : '应付单上的到期日') + '</td>' +
        '<td class="col-act"><button class="btn sm" data-pppay="' + esc(it.party) + '">去付款</button></td></tr>';
    }).join('');
    modal({
      eyebrow: '应付', title: date + ' 要付的 ' + cell.count + ' 笔',
      sub: '合计 ' + moneyFmt(cell.amount) + '，点「去付款」进批量付款', size: 'wide',
      body: '<div class="preview-table"><table><thead><tr><th>供应商</th><th>事项</th><th class="num">未付</th><th>到期日来源</th><th>动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  function openPayPlan() {
    var m = ST.month;
    var dd = FB.dueDistribution('payable', m);
    var cash = FB.balanceOf('fund', m);
    var ap = FB.balanceOf('payable', m);
    var fc = FB.cashForecast(m, 90);
    var rows = FB.openBook('payable', m).slice().sort(function (a, b) {
      return String(a.dueDate || '') < String(b.dueDate || '') ? -1 : 1;
    }).map(function (r) {
      var info = FB.overdueInfo(r, m);
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      var tag = info.notDue ? '<span class="pp-tag ok">' + info.leftDays + ' 天后到期</span>' : '<span class="pp-tag bad">逾期 ' + info.overdue + ' 天</span>';
      return '<tr><td>' + esc(r.supplier || r.party) + '</td><td>' + esc(r.title) + '</td><td>' + esc(r.dueDate || '—') + '</td>' +
        '<td class="num">' + moneyFmt(v) + '</td><td>' + tag + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="dim">没有未付清的应付</td></tr>';

    var pp = null;
    try { pp = FB.payPlan(m, { days: 7 }); } catch (e) { pp = null; }
    var wkHtml = '';
    if (pp) {
      var pr = function (it) {
        return '<tr><td>' + esc(it.party) + '</td>' +
          '<td>' + (it.title ? esc(it.title) : '<span class="dim">—</span>') + '</td>' +
          '<td class="num">' + moneyFmt(it.amount) + '</td>' +
          '<td class="num">' + esc(it.due || '—') + '</td>' +
          '<td class="cc-td-note">' + esc(it.why) + '</td>' +
          '<td class="col-act"><button class="btn sm" data-pppay="' + esc(it.party) + '">去付款</button></td></tr>';
      };
      var wkRows = '';
      if (pp.overdue.count) {
        wkRows += '<tr class="pp-grp"><td colspan="6">马上付 · 已逾期 ' + pp.overdue.count + ' 笔，合计 <b>' + moneyFmt(pp.overdue.amount) + '</b></td></tr>' +
          pp.overdue.list.map(pr).join('');
      }
      pp.days.forEach(function (b) {
        wkRows += '<tr class="pp-grp"><td colspan="6">' + esc(b.date) + ' ' + esc(b.dow) + ' · ' + b.count + ' 笔，合计 <b>' + moneyFmt(b.amount) + '</b></td></tr>' +
          b.list.map(pr).join('');
      });
      if (!wkRows) wkRows = '<tr><td colspan="6" class="dim">这一周（' + esc(pp.asOf) + ' 起 7 天）没有要付的应付。</td></tr>';
      var wkNote = '逾期 ' + pp.overdue.count + ' 笔 ' + moneyFmt(pp.overdue.amount) +
        ' · 本周 ' + pp.weekCount + ' 笔 ' + moneyFmt(pp.weekAmount) +
        (pp.later.count ? ' · 之后 ' + pp.later.count + ' 笔 ' + moneyFmt(pp.later.amount) : '') +
        (pp.noDue.count ? ' · 没定到期日 ' + pp.noDue.count + ' 笔 ' + moneyFmt(pp.noDue.amount) : '');
      wkHtml = '<div class="ag-sec"><div class="ag-title">这一周怎么付 · 按天排（' + esc(pp.asOf) + ' 起 ' + pp.horizon + ' 天）</div>' +
        '<div class="preview-table pp-table"><table class="rpt"><thead><tr><th>供应商</th><th>事项</th><th class="num">未付</th><th class="num">到期日</th><th>为什么排这天</th><th style="width:110px">动作</th></tr></thead><tbody>' + wkRows + '</tbody></table></div>' +
        '<div class="rpt-note-s">' + wkNote + '。' +
        (pp.noDue.count ? '没定到期日的排不进计划 —— 点下面「供应商账期」给供应商设个账期（按开单日 + 天数推），或去补应付单的到期日。' : '') +
        '只提醒、不自动付款，点「去付款」再决定付多少。</div></div>';
    }
    var need30 = dd.past + dd.d30;
    var gap30 = Math.max(0, need30 - Math.max(0, cash - ((FB.db.meta && FB.db.meta.minCash) || 0)));
    var body =
      '<div class="cal-sum"><div><span>未来 30 天需付</span><b class="bad">' + moneyFmt(need30) + '</b><i>含已逾期 ' + moneyFmt(dd.past) + '</i></div>' +
      '<div><span>当前货币资金</span><b>' + moneyFmt(cash) + '</b><i>应付余额 ' + moneyFmt(ap) + '</i></div>' +
      '<div><span>30 天资金缺口</span><b class="' + (gap30 > 0 ? 'bad' : 'ok') + '">' + moneyFmt(gap30) + '</b><i>' + (gap30 > 0 ? '需提前安排头寸' : '头寸充足') + '</i></div></div>' +
      (gap30 > 0 ? '<p class="modal-text warnbox">未来 30 天要付 ' + moneyFmt(need30) + '，可动用现金只有 ' + moneyFmt(Math.max(0, cash - ((FB.db.meta && FB.db.meta.minCash) || 0))) + '，缺口 ' + moneyFmt(gap30) + '。建议先催收 90 天以上老账（' + moneyFmt(FB.dueDistribution('receivable', m).past) + ' 已逾期），或与供应商谈展期。</p>' : '') +
      wkHtml +
      '<div class="ag-sec"><div class="ag-title">未来 90 天现金预测</div>' +
      '<div class="ag-due"><div><span>期初</span><b>' + moneyFmt(fc.begin) + '</b></div>' +
      '<div><span>流入</span><b>' + moneyFmt(fc.inflow) + '</b></div>' +
      '<div><span>流出</span><b>' + moneyFmt(fc.outflow) + '</b></div>' +
      '<div><span>期末</span><b>' + moneyFmt(fc.end) + '</b></div>' +
      '<div><span>最低点</span><b>' + moneyFmt(fc.minCash) + '</b></div></div>' +
      '<div class="ag-hint">最低点出现在 ' + esc(fc.minDate || '—') + (fc.shortfall > 0 ? '，届时缺口 ' + moneyFmt(fc.shortfall) + '，需要提前安排。' : '，全程为正，头寸安全。') + '</div></div>' +
      '<div class="ag-sec"><div class="ag-title">全部未付应付（按到期日排）</div>' +
      '<div class="preview-table"><table><thead><tr><th>供应商</th><th>事项</th><th>到期日</th><th class="num">未付</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';

    var pMk = modal({
      eyebrow: '应付管理', title: '付款计划 · ' + U.mLabel(m),
      sub: '这一周哪天付谁、付多少；未来 30 天钱够不够、不够该怎么办', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn ghost" id="ppTerms">供应商账期</button><button class="btn primary" data-act="pay">付款冲销</button>'
    });
    var tBtn = pMk && pMk.querySelector('#ppTerms');
    if (tBtn) tBtn.addEventListener('click', function () {
      closeModal(pMk);
      setTimeout(function () { openPayTerms(); }, 40);
    });
    Array.prototype.forEach.call(pMk.querySelectorAll('[data-pppay]'), function (b) {
      b.addEventListener('click', function () {
        closeModal(pMk);
        setTimeout(function () { openBatchPay(); }, 40);
      });
    });
  }

  /* ---------------- v55：供应商账期 ---------------- */
  function openPayTerms() {
    var m = ST.month;
    var pw, terms;
    try { pw = FB.payList(m); terms = FB.payTermsAll(); } catch (e) { toast('取账期失败：' + e.message, 'err'); return; }
    var seen = {}, names = [];
    (pw.list || []).forEach(function (x) { if (!seen[x.party]) { seen[x.party] = 1; names.push(x.party); } });
    Object.keys(terms).forEach(function (p) { if (!seen[p]) { seen[p] = 1; names.push(p); } });
    names.sort();
    var rows = names.map(function (p) {
      var t = terms[p];
      return '<tr><td>' + esc(p) + '</td>' +
        '<td><input class="inp pp-term" data-party="' + esc(p) + '" type="number" min="0" max="365" step="1" value="' + (t == null ? '' : t) + '" placeholder="不设" style="width:110px"></td>' +
        '<td class="dim pp-hint">' + (t == null ? '只按应付单上的到期日排' : ('没填到期日的，按 开单日 + ' + t + ' 天 推')) + '</td></tr>';
    }).join('');
    var body = (names.length ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>供应商</th><th>账期（天）</th><th>怎么用</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
        '<div class="adv-note">现在没有未付的应付单，也没有设过账期。等有应付了再回来设。</div>') +
      '<div class="rpt-note-s">账期只用来<b>推算到期日</b>（应付单没填到期日时：开单日 + 账期天数），不会改动应付单本身。留空 = 不设账期，这笔就排在「没定到期日」里。<br>' +
      '嫌一家家填麻烦：在下面填个天数，点<b>「全部填」</b>一次刷满（这个天数会记住，下次打开就是它），再挑几家改成别的，改完点「保存账期」。</div>';
    var mk = modal({
      eyebrow: '应付', title: '供应商账期',
      sub: '给供应商设账期，没写到期日的应付也能排进付款计划',
      size: 'wide', body: body,
      footer: '<label class="term-fill" title="批量填用几天，会记住">按 ' +
          '<input class="inp sm" id="ppTermFillN" type="number" min="0" max="365" step="1" value="' + termFillDefault() + '" style="width:64px"> 天' +
        '</label>' +
        (names.length ? '<button class="btn ghost" id="ppTermFill">全部填</button>' : '') +
        '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="ppTermSave">保存账期</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('.pp-term'), function (inp) {
      inp.addEventListener('input', function () {
        var td = inp.parentNode ? inp.parentNode.nextElementSibling : null;
        if (!td) return;
        var v = String(inp.value || '').trim();
        td.textContent = v === '' ? '只按应付单上的到期日排' : ('没填到期日的，按 开单日 + ' + v + ' 天 推');
      });
    });
    var fillBtn = mk.querySelector('#ppTermFill');
    var fillN = mk.querySelector('#ppTermFillN');
    if (fillBtn) fillBtn.addEventListener('click', function () {
      var raw = String((fillN && fillN.value) || '').trim();
      var d = raw === '' ? NaN : Math.round(+raw);
      if (isNaN(d) || d < 0 || d > 365) {
        toast('批量填的天数要写 0–365 的整数', 'err');
        if (fillN) { try { fillN.focus(); } catch (e) { } }
        return;
      }
      var all = mk.querySelectorAll('.pp-term'), chg = 0;
      Array.prototype.forEach.call(all, function (inp) {
        if (String(inp.value || '').trim() !== String(d)) chg++;
        inp.value = String(d);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      });
      termFillSave(d);
      toast(chg ? ('已把 ' + all.length + ' 家全部填成 ' + d + ' 天，可以再逐家改，改完点「保存账期」')
        : ('全部已经是 ' + d + ' 天了，改完点「保存账期」'), chg ? 'ok' : '');
    });
    var saveBtn = mk.querySelector('#ppTermSave');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var n = 0, bad = 0;
      Array.prototype.forEach.call(mk.querySelectorAll('.pp-term'), function (inp) {
        var p = inp.getAttribute('data-party');
        var raw = String(inp.value || '').trim();
        var nv = raw === '' ? null : +raw;
        if (raw !== '' && (isNaN(nv) || nv < 0 || nv > 365)) { bad++; return; }
        var old = terms[p] == null ? null : terms[p];
        if (nv !== old && FB.setPayTerm(p, nv)) n++;
      });
      if (bad) toast(bad + ' 个账期填得不对（0–365 天的整数），这几个没保存', 'err');
      else toast(n ? ('已保存 ' + n + ' 个账期') : '账期没有变化', n ? 'ok' : '');
      closeModal(mk);
      setTimeout(function () { openPayPlan(); }, 60);
    });
  }
