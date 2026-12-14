  /* ---------- v36：部门下钻 / 留痕对比 / 留痕清单 ---------- */
  // 一个部门的数到底由哪些单据组成：预算项（按什么口径取数）+ 成本（按成本池）+ 费用（按类别）
  function openOwnerDrill(name, month) {
    var cur = month || ST.month;
    var d = FB.ownerDetail(name, cur);
    var pct = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
    var row = d.row;
    var budBody = d.budgetItems.length ? d.budgetItems.map(function (x) {
      var src = x.source === 'auto'
        ? '<span class="drill-b">自动 · ' + esc(x.rule || '可识别口径') + '</span>'
        : '<span class="drill-b dim">手填</span>';
      return '<tr><td>' + esc(x.dim || x.title) + '</td>' +
        '<td class="num">' + moneyFmt(x.budget) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.actual) + '</td>' +
        '<td class="num ' + (x.over ? 'neg' : '') + '">' + pct(x.rate) + '</td>' +
        '<td>' + src + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="dim">这个部门这个月没有下达预算 —— 只有支出没有预算，最容易失控</td></tr>';

    var costBody = d.costs.length ? d.costs.map(function (x) {
      return '<tr><td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td><span class="drill-b dim">' + esc(x.pool || '未分类') + '</span></td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num">' + (x.qty || '—') + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="dim">这个部门这个月没有成本记录</td></tr>';
    var poolBody = d.costByPool.length ? d.costByPool.map(function (g) {
      return '<tr><td>' + esc(g.name) + '</td><td class="num">' + g.count + '</td>' +
        '<td class="num">' + moneyFmt(g.amount) + '</td><td class="num">' + pct(g.share) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">—</td></tr>';

    var expBody = d.expenses.length ? d.expenses.map(function (x) {
      return '<tr><td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td><span class="drill-b dim">' + esc(x.cat || '未分类') + '</span></td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">这个部门这个月没有费用记录</td></tr>';
    var catBody = d.expByCat.length ? d.expByCat.map(function (g) {
      return '<tr><td>' + esc(g.name) + '</td><td class="num">' + g.count + '</td>' +
        '<td class="num">' + moneyFmt(g.amount) + '</td><td class="num">' + pct(g.share) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">—</td></tr>';

    var trendBody = d.trend.map(function (t) {
      var on = (t.month === cur);
      return '<tr class="' + (on ? 'on' : '') + '" data-omonth="' + esc(t.month) + '" title="点这一行看这个月的明细">' +
        '<td>' + esc(U.mLabel(t.month)) + '</td>' +
        '<td class="num">' + (t.budget ? moneyFmt(t.budget) : '<span class="dim">未下达</span>') + '</td>' +
        '<td class="num">' + (t.budget ? moneyFmt(t.actual) : '<span class="dim">—</span>') + '</td>' +
        '<td class="num ' + (t.over ? 'neg' : '') + '">' + pct(t.rate) + '</td>' +
        '<td class="num">' + (t.cost ? moneyFmt(t.cost) : '—') + '</td>' +
        '<td class="num">' + (t.expense ? moneyFmt(t.expense) : '—') + '</td></tr>';
    }).join('');

    var mask2 = modal({
      eyebrow: '部门下钻',
      title: name + ' · ' + U.mLabel(cur),
      sub: '这个部门这个月的预算、成本、费用分别由哪些单据组成 · 单位：元',
      size: 'wide',
      body: '<div class="head-bar"><span class="head-k">负责人</span>' +
        '<input class="inp head-inp" id="odHead" maxlength="20" placeholder="填这个部门归谁管（可留空）" value="' + esc(d.head || '') + '">' +
        '<span class="head-hint">填了就记到账套上，责任预算表和这里都会显示；单人应用没有登录体系，靠这个知道找谁</span></div>' +
        '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>部门预算</span><b>' + (d.budget ? moneyFmt(d.budget) : '<span class="dim">未下达</span>') + '</b></div>' +
        '<div><span>预算口径实际</span><b class="' + (row && row.over ? 'neg' : '') + '">' + (d.budget ? moneyFmt(d.actual) + ' · ' + pct(d.rate) : '—') + '</b></div>' +
        '<div><span>部门支出合计</span><b>' + moneyFmt(d.spend) + '</b></div></div>' +
        '<div class="rpt-cash rpt-cash-3 drill-split">' +
        '<div><span>其中：部门成本</span><b>' + moneyFmt(d.costTotal) + '</b></div>' +
        '<div><span>其中：部门费用</span><b>' + moneyFmt(d.expTotal) + '</b></div>' +
        '<div><span>成本 − 预算口径实际</span><b class="dim">' + (d.budget ? moneyFmt(d.costTotal - d.actual) : '—') + '</b></div></div>' +

        '<div class="rpt-head rpt-head-2"><h3>预算项（按什么口径算的实际）</h3><span>' + d.budgetItems.length + ' 项</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>预算科目</th><th class="num">预算</th>' +
        '<th class="num">实际发生</th><th class="num">执行率</th><th>取数方式</th></tr></thead><tbody>' + budBody + '</tbody></table></div>' +

        '<div class="rpt-head rpt-head-2"><h3>成本明细 · 按成本池</h3><span>' + d.costs.length + ' 笔 / ' + moneyFmt(d.costTotal) + '</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>成本池</th><th class="num">笔数</th>' +
        '<th class="num">金额</th><th class="num">占比</th></tr></thead><tbody>' + poolBody + '</tbody></table></div>' +
        '<div class="preview-table drill-tbl"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>事项</th>' +
        '<th>成本池</th><th class="num">金额</th><th class="num">业务量</th></tr></thead><tbody>' + costBody + '</tbody></table></div>' +

        '<div class="rpt-head rpt-head-2"><h3>费用明细 · 按类别</h3><span>' + d.expenses.length + ' 笔 / ' + moneyFmt(d.expTotal) + '</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>费用类别</th><th class="num">笔数</th>' +
        '<th class="num">金额</th><th class="num">占比</th></tr></thead><tbody>' + catBody + '</tbody></table></div>' +
        '<div class="preview-table drill-tbl"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>事项</th>' +
        '<th>费用类别</th><th class="num">金额</th></tr></thead><tbody>' + expBody + '</tbody></table></div>' +

        '<div class="rpt-head rpt-head-2"><h3>这个部门近 6 个月</h3><span>点某一行，切到那个月看明细</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl drill-month"><thead><tr><th>月份</th><th class="num">预算</th>' +
        '<th class="num">预算口径实际</th><th class="num">执行率</th><th class="num">部门成本</th><th class="num">部门费用</th>' +
        '</tr></thead><tbody>' + trendBody + '</tbody></table></div>' +
        '<div class="rpt-note">' +
        '<b>预算口径实际 与 部门成本 差额那一格不算「浪费」</b>：前者是按预算项的取数口径算出来的（销售预算 = 营业收入，管理预算 = 管理费用），后者是这个部门实际归集的成本与费用，两者本来就不是同一个东西。' +
        '<br>「部门成本 − 预算口径实际」只是把两个口径摆在一起，看差多少，不做任何好坏判断。' +
        '<br>要看部门到底花了多少、花在哪：看<b>部门成本 / 部门费用</b>这两列和下面的明细。' +
        '</div>',
      footer: '<button class="btn ghost" id="odExport">导出这个部门</button><button class="btn ghost" data-close>关闭</button>'
    });
    var headInp = mask2.querySelector('#odHead');
    if (headInp) {
      var saveHead = function () {
        var v = headInp.value;
        if (v === (d.head || '')) return;
        FB.setOwnerHead(name, v);
        d.head = String(v || '').trim();
        toast(d.head ? ('已把「' + name + '」的负责人设为 ' + d.head) : ('已清空「' + name + '」的负责人'), d.head ? 'ok' : 'warn');
      };
      headInp.addEventListener('change', saveHead);
      headInp.addEventListener('blur', saveHead);
    }
    Array.prototype.forEach.call(mask2.querySelectorAll('tr[data-omonth]'), function (tr) {
      tr.addEventListener('click', function () {
        var m2 = tr.getAttribute('data-omonth');
        if (!m2 || m2 === cur) return;
        closeModal(mask2);
        openOwnerDrill(name, m2);
      });
    });
    var ex = mask2.querySelector('#odExport');
    ex.addEventListener('click', function () {
      var budAoa = [['预算科目', '预算', '实际发生', '执行率', '取数方式', '取数口径']];
      d.budgetItems.forEach(function (x) {
        budAoa.push([x.dim || x.title, x.budget, x.actual, x.rate == null ? '' : Math.round(x.rate * 1000) / 10,
          x.source === 'auto' ? '自动取数' : '手填', x.rule || '']);
      });
      var costAoa = [['日期', '事项', '成本池', '金额', '业务量']];
      d.costs.forEach(function (x) { costAoa.push([String(x.date || '').slice(0, 10), x.title, x.pool, x.amount, x.qty || '']); });
      var expAoa = [['日期', '事项', '费用类别', '金额']];
      d.expenses.forEach(function (x) { expAoa.push([String(x.date || '').slice(0, 10), x.title, x.cat, x.amount]); });
      var trAoa = [['月份', '预算', '预算口径实际', '执行率', '部门成本', '部门费用']];
      d.trend.forEach(function (t) {
        trAoa.push([t.month, t.budget, t.actual, t.rate == null ? '' : Math.round(t.rate * 1000) / 10, t.cost, t.expense]);
      });
      var sumAoa = [['部门', name], ['月份', cur], ['部门预算', d.budget], ['预算口径实际', d.actual],
        ['执行率%', d.rate == null ? '' : Math.round(d.rate * 1000) / 10],
        ['部门成本', d.costTotal], ['部门费用', d.expTotal], ['部门支出合计', d.spend]];
      saveSheets('部门下钻_' + name + '_' + cur + '.xlsx', [
        { name: '汇总', aoa: sumAoa, cols: [{ wch: 16 }, { wch: 18 }] },
        { name: '预算项', aoa: budAoa, cols: [{ wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 18 }] },
        { name: '成本明细', aoa: costAoa, cols: [{ wch: 12 }, { wch: 28 }, { wch: 14 }, { wch: 14 }, { wch: 10 }] },
        { name: '费用明细', aoa: expAoa, cols: [{ wch: 12 }, { wch: 28 }, { wch: 14 }, { wch: 14 }] },
        { name: '近6个月', aoa: trAoa, cols: [{ wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 14 }] }
      ]);
    });
  }

  // 留痕快照 vs 现在重算：留痕之后又动了账，差在哪几个部门
  // v37：预算调整记录（原定 → 调整后 → 实际）
  function openBudgetVersions(month) {
    var v = FB.budgetVersions(month || '');
    var pct = function (x) { return x == null ? '—' : U.num(x * 100, 1) + '%'; };
    var sgn = function (x) { return x == null ? '—' : (x > 0 ? '+' : '') + moneyFmt(x); };
    var body = v.list.length ? v.list.map(function (x) {
      var arrow = (x.rateOrig == null || x.rateCur == null) ? '' : (x.rateCur > x.rateOrig ? ' ↑' : (x.rateCur < x.rateOrig ? ' ↓' : ''));
      return '<tr data-bv="' + esc(x.id) + '" class="drill-owner">' +
        '<td><span class="own-name">' + esc(x.owner || '未指定部门') + ' · ' + esc(x.title) + '</span><span class="drill-i">›</span></td>' +
        '<td>' + esc(U.mLabel(x.month)) + '</td>' +
        '<td class="num">' + moneyFmt(x.orig) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.current) + '</td>' +
        '<td class="num ' + (x.delta > 0 ? 'neg' : (x.delta < 0 ? 'ok' : 'dim')) + '">' + sgn(x.delta) + '</td>' +
        '<td class="num">' + x.count + ' 次</td>' +
        '<td class="num">' + moneyFmt(x.actual) + '</td>' +
        '<td class="num">' + pct(x.rateOrig) + '</td>' +
        '<td class="num ' + (x.rateCur != null && x.rateCur > 1.0001 ? 'neg' : '') + '">' + pct(x.rateCur) + arrow + '</td>' +
        '<td class="dim">' + esc(x.by || '—') + '</td>' +
        '<td class="dim">' + esc(String(x.lastAt || '').slice(0, 10)) + (x.note ? ' · ' + esc(x.note) : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="11" class="dim">还没有预算被调整过。改预算金额（编辑预算记录 → 预算金额）就会自动记一条，不用手工登记。</td></tr>';
    var mask2 = modal({
      eyebrow: '预算调整留痕',
      title: '预算被改过几次，改成了多少',
      sub: (month ? U.mLabel(month) : '全部账期') + ' · 原定 → 调整后 → 实际 · 单位：元',
      size: 'xwide',
      body: '<div class="snap-pick"><span class="snap-pick-t">操作人（改了预算会记下是谁改的，多人共用一台机器时有用）</span>' +
        '<input class="inp" id="bvOp" value="' + esc(FB.operatorName()) + '" placeholder="比如 张三 / 财务部" maxlength="20" style="flex:0 0 200px">' +
        '<button class="btn sm ghost" id="bvOpSave">保存操作人</button></div>' +
        '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>调整过的预算项</span><b>' + v.count + ' 个</b></div>' +
        '<div><span>累计调整（上调 ' + sgn(v.up) + ' / 下调 ' + sgn(v.down) + '）</span><b class="' + (v.net > 0 ? 'neg' : (v.net < 0 ? 'ok' : 'dim')) + '">' + sgn(v.net) + '</b></div>' +
        '<div><span>按原定超支 / 按调整后超支</span><b>' + v.overOrig + ' 个 / ' + v.overCur + ' 个</b></div></div>' +
        '<div class="preview-table bv-wrap"><table class="rpt drill-tbl bv-tbl"><thead><tr><th>责任部门 · 科目</th><th>账期</th>' +
        '<th class="num">原定预算</th><th class="num">现在预算</th><th class="num">调整</th><th class="num">次数</th>' +
        '<th class="num">实际发生</th><th class="num">相对原定</th><th class="num">相对调整后</th><th>操作人</th><th>最近一次</th></tr></thead>' +
        '<tbody>' + body + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td>合计</td><td>' + v.count + ' 项</td>' +
        '<td class="num">' + moneyFmt(v.totalOrig) + '</td><td class="num">' + moneyFmt(v.totalCur) + '</td>' +
        '<td class="num">' + sgn(v.net) + '</td><td class="num">—</td><td class="num">—</td>' +
        '<td class="num">—</td><td class="num">—</td><td></td><td></td></tr></tfoot></table></div>' +
        '<div class="rpt-note">' +
        '这张表回答的是：<b>是我们超支了，还是预算被砍过</b>。' +
        '<br>「相对原定」是拿最初下达的预算算执行率，「相对调整后」是拿现在的预算算——<b>两个数差很多的时候，别急着说超支</b>，先看中间那条调整。' +
        '<br>调整记录是<b>自动</b>的：改预算记录的「预算金额」时系统自己记一条，撤销（Ctrl+Z）会把这条记录一起退回去。原因可以事后补——点某一行，在明细里填。' +
        '<br><b>操作人</b>是单机应用的折中：没有登录体系，就在上面填一个名字，之后每次改预算都记到这条记录上（老记录留空是正常的）。' +
        '</div>',
      footer: '<button class="btn ghost" id="bvExport">导出调整记录</button><button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('tr[data-bv]'), function (tr) {
      tr.addEventListener('click', function () { openBudgetHist(tr.getAttribute('data-bv')); });
    });
    var opInp = mask2.querySelector('#bvOp'), opBtn = mask2.querySelector('#bvOpSave');
    if (opBtn) opBtn.addEventListener('click', function () {
      var prevOp = String(FB.operatorName() || '').trim();
      var nv = FB.setOperator(opInp ? opInp.value : '');
      toast(!nv ? '已清空操作人（之后改预算不记名字）'
        : (prevOp && prevOp !== nv ? '操作人从「' + prevOp + '」改成「' + nv + '」—— 以后都记成 ' + nv
          : '操作人已设为「' + nv + '」，之后改预算会记到这条记录上'), 'ok');
    });
    var bx = mask2.querySelector('#bvExport');
    if (bx) bx.addEventListener('click', function () {
      var aoa = [['责任部门', '预算科目', '账期', '原定预算', '现在预算', '调整额', '调整次数', '实际发生', '相对原定%', '相对调整后%', '操作人', '最近调整', '原因']];
      v.list.forEach(function (x) {
        aoa.push([x.owner || '未指定部门', x.title, x.month, x.orig, x.current, x.delta, x.count, x.actual,
          x.rateOrig == null ? '' : Math.round(x.rateOrig * 1000) / 10,
          x.rateCur == null ? '' : Math.round(x.rateCur * 1000) / 10,
          x.by || '', String(x.lastAt || '').slice(0, 16).replace('T', ' '), x.note || '']);
      });
      aoa.push([]);
      aoa.push(['合计', '', '', v.totalOrig, v.totalCur, v.net, '', '', '', '', '', '', '']);
      saveSheets('预算调整记录_' + (month || '全部') + '.xlsx', [{ name: '调整记录', aoa: aoa, cols: [{ wch: 18 }, { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 18 }, { wch: 24 }] }]);
    });
  }
  // 某条预算的调整明细（可补原因）
  function openBudgetHist(id) {
    var all = FB.budgetVersions('');
    var x = all.list.filter(function (y) { return y.id === id; })[0];
    if (!x) { toast('这条预算没有调整记录', 'warn'); return; }
    var body = x.hist.map(function (h, i) {
      var d37 = (+h.to || 0) - (+h.from || 0);
      var lastOne = (i === x.hist.length - 1);
      return '<tr><td>' + esc(String(h.at || '').slice(0, 16).replace('T', ' ')) + '</td>' +
        '<td>' + esc(h.by || '—') + '</td>' +
        '<td class="num">' + moneyFmt(+h.from || 0) + '</td>' +
        '<td class="num strong">' + moneyFmt(+h.to || 0) + '</td>' +
        '<td class="num ' + (d37 > 0 ? 'neg' : (d37 < 0 ? 'ok' : 'dim')) + '">' + ((d37 > 0 ? '+' : '') + moneyFmt(d37)) + '</td>' +
        '<td>' + (lastOne
          ? '<input class="inp bv-note" data-bvnote="' + esc(id) + '" value="' + esc(h.note || '') + '" placeholder="填一句原因（可空）" maxlength="200">'
          : esc(h.note || '—')) + '</td></tr>';
    }).join('');
    var mask2 = modal({
      eyebrow: '预算调整明细',
      title: (x.owner || '未指定部门') + ' · ' + x.title,
      sub: U.mLabel(x.month) + ' · 原定 ' + moneyFmt(x.orig) + ' → 现在 ' + moneyFmt(x.current) + ' · 实际发生 ' + moneyFmt(x.actual),
      size: 'wide',
      body: '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>调整时间</th><th>操作人</th>' +
        '<th class="num">原预算</th><th class="num">改成</th><th class="num">变动</th><th>原因</th></tr></thead>' +
        '<tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note">只有最近一次的原因可以在这里补填（改完失焦即保存）。更早的记录留空是正常的——系统只保证数字有痕迹。' +
        '<br>撤销（Ctrl+Z）会连调整记录一起退回去，不会出现「数字回去了、记录还在」。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('[data-bvnote]'), function (inp) {
      inp.addEventListener('change', function () {
        var ok37 = FB.budgetVersionNote(inp.getAttribute('data-bvnote'), inp.value);
        toast(ok37 ? '原因已保存' : '保存失败', ok37 ? 'ok' : 'err');
      });
    });
  }

  function openOwnerSnapDiff(month) {
    var d = FB.ownerSnapDiff(month);
    if (!d) { toast('这个期间还没有留痕，没法对比', 'warn'); return; }
    var pct = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
    var sgn = function (v) { return v == null ? '—' : (v > 0 ? '+' : '') + moneyFmt(v); };
    var stCls = { '变了': 'warn', '新增': 'ok', '已消失': 'neg', '没变': 'dim' };
    var body = d.rows.length ? d.rows.map(function (x) {
      return '<tr><td>' + esc(x.name) + '</td>' +
        '<td><span class="drill-b ' + (stCls[x.status] === 'dim' ? 'dim' : '') + '">' + esc(x.status) + '</span></td>' +
        '<td class="num">' + (x.budgetS == null ? '—' : moneyFmt(x.budgetS)) + '</td>' +
        '<td class="num">' + (x.budgetL == null ? '—' : moneyFmt(x.budgetL)) + '</td>' +
        '<td class="num">' + (x.actualS == null ? '—' : moneyFmt(x.actualS)) + '</td>' +
        '<td class="num strong">' + (x.actualL == null ? '—' : moneyFmt(x.actualL)) + '</td>' +
        '<td class="num ' + (x.deltaActual == null ? 'dim' : (x.deltaActual > 0 ? 'neg' : (x.deltaActual < 0 ? 'ok' : 'dim'))) + '">' +
        (x.deltaActual == null ? '—' : sgn(x.deltaActual)) + '</td></tr>';
    }).join('') : '<tr><td colspan="7" class="dim">留痕之后没有动过账，两份数完全一致</td></tr>';
    var mask2 = modal({
      eyebrow: '留痕对比',
      title: '留痕时的数 · 现在的数',
      sub: snapLabel(month) + ' · 留痕于 ' + String(d.snapAt || '').slice(0, 16).replace('T', ' ') + ' · 单位：元',
      size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>留痕时执行率</span><b>' + pct(d.snapRate) + '</b></div>' +
        '<div><span>现在重算执行率</span><b class="' + (d.liveRate != null && d.snapRate != null && d.liveRate > d.snapRate ? 'neg' : '') + '">' + pct(d.liveRate) + '</b></div>' +
        '<div><span>实际发生差额</span><b class="' + (d.deltaActual > 0 ? 'neg' : (d.deltaActual < 0 ? 'ok' : 'dim')) + '">' + sgn(d.deltaActual) + '</b></div></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>责任部门</th><th>状态</th>' +
        '<th class="num">留痕时预算</th><th class="num">现在预算</th><th class="num">留痕时实际</th><th class="num">现在实际</th>' +
        '<th class="num">实际差额</th></tr></thead><tbody>' + body + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td>合计</td><td>' + (d.changed ? d.changed + ' 个部门有变化' : '无变化') + '</td>' +
        '<td class="num">' + moneyFmt(d.snapBudget) + '</td><td class="num">' + moneyFmt(d.liveBudget) + '</td>' +
        '<td class="num">' + moneyFmt(d.snapActual) + '</td><td class="num">' + moneyFmt(d.liveActual) + '</td>' +
        '<td class="num">' + sgn(d.deltaActual) + '</td></tr></tfoot></table></div>' +
        '<div class="rpt-note">' +
        '这张表回答的是：<b>留痕之后，这个月的账又被改了哪些</b>。' +
        '<br>「变了」= 预算或实际跟留痕时不一样了；「新增」= 留痕时没有这个部门（比如新下达了预算）；「已消失」= 留痕时的部门现在一条记录都没有了。' +
        '<br><b>月报上印出去的数字以「留痕时」为准</b>，现在的数只是告诉你后来改了什么。要按新数印，就点「用当前数据重新留痕」，那一版的旧数会被覆盖。' +
        '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  // v38：留痕的 key 可能是单月（2026-08）也可能是区间（2026-07~2026-09）
  function snapLabel(key) {
    var t = String(key || '');
    if (t.indexOf('~') < 0) return U.mLabel(t);
    var q = t.split('~');
    return U.mLabel(q[0]) + ' → ' + U.mLabel(q[1]);
  }
  function snapShort(key) {
    var t = String(key || '');
    if (t.indexOf('~') < 0) return U.mLabel(t).replace(/^\d{4}年/, '');
    var q = t.split('~');
    return U.mLabel(q[0]).replace(/^\d{4}年/, '') + '→' + U.mLabel(q[1]).replace(/^\d{4}年/, '');
  }

  // v37：两个月留痕并排比（快照 vs 快照）
  function openOwnerSnapCompare(a, b) {
    var d = FB.ownerSnapCompare(a, b);
    if (!d.ok) { toast('两个月都得先留痕才能对比', 'warn'); return; }
    var pct = function (x) { return x == null ? '—' : U.num(x * 100, 1) + '%'; };
    var sgn = function (x) { return x == null ? '—' : (x > 0 ? '+' : '') + moneyFmt(x); };
    var stCls = { '共同': 'dim', '仅 A': 'warn', '仅 B': 'ok' };
    var mA = snapShort(d.monthA), mB = snapShort(d.monthB);
    var body = d.rows.map(function (x) {
      return '<tr><td>' + esc(x.name) + '</td>' +
        '<td><span class="drill-b ' + (stCls[x.status] === 'dim' ? 'dim' : '') + '">' + esc(x.status) + '</span></td>' +
        '<td class="num">' + (x.budgetA == null ? '—' : moneyFmt(x.budgetA)) + '</td>' +
        '<td class="num">' + (x.budgetB == null ? '—' : moneyFmt(x.budgetB)) + '</td>' +
        '<td class="num">' + (x.deltaBudget == null ? '—' : sgn(x.deltaBudget)) + '</td>' +
        '<td class="num">' + (x.actualA == null ? '—' : moneyFmt(x.actualA)) + '</td>' +
        '<td class="num strong">' + (x.actualB == null ? '—' : moneyFmt(x.actualB)) + '</td>' +
        '<td class="num ' + (x.deltaActual == null ? 'dim' : (x.deltaActual > 0 ? 'neg' : (x.deltaActual < 0 ? 'ok' : 'dim'))) + '">' +
        (x.deltaActual == null ? '—' : sgn(x.deltaActual)) + '</td>' +
        '<td class="num">' + pct(x.rateA) + ' <span class="dim">→</span> <span class="' + (x.rateB != null && x.rateB > 1.0001 ? 'neg' : '') + '">' + pct(x.rateB) + '</span>' +
        (x.deltaRate == null ? '' : ' <span class="' + (x.deltaRate > 0 ? 'neg' : (x.deltaRate < 0 ? 'ok' : 'dim')) + '">(' + (x.deltaRate > 0 ? '+' : '') + U.num(x.deltaRate * 100, 1) + 'pt)</span>') + '</td></tr>';
    }).join('');
    var mask2 = modal({
      eyebrow: '两份留痕并排比',
      title: snapLabel(d.monthA) + ' → ' + snapLabel(d.monthB),
      sub: '两份快照都是留痕那一刻的数，不会被后来的补单改掉 · 单位：元',
      size: 'xwide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>整体执行率</span><b>' + pct(d.rateA) + ' → ' + pct(d.rateB) +
        (d.deltaRate == null ? '' : '（' + (d.deltaRate > 0 ? '+' : '') + U.num(d.deltaRate * 100, 1) + 'pt）') + '</b></div>' +
        '<div><span>实际发生</span><b>' + moneyFmt(d.actualA) + ' → ' + moneyFmt(d.actualB) + '</b></div>' +
        '<div><span>部门预算</span><b>' + moneyFmt(d.budgetA) + ' → ' + moneyFmt(d.budgetB) + '</b></div></div>' +
        '<div class="preview-table cmp37"><table class="rpt drill-tbl"><thead><tr><th>责任部门</th><th>状态</th>' +
        '<th class="num">' + mA + ' 预算</th><th class="num">' + mB + ' 预算</th><th class="num">预算差</th>' +
        '<th class="num">' + mA + ' 实际</th><th class="num">' + mB + ' 实际</th><th class="num">实际差</th>' +
        '<th class="num">执行率（' + mA + ' → ' + mB + '）</th></tr></thead>' +
        '<tbody>' + body + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td>合计</td><td>' + d.common + ' 个共同 · ' + d.onlyA + ' 个仅 A · ' + d.onlyB + ' 个仅 B</td>' +
        '<td class="num">' + moneyFmt(d.budgetA) + '</td><td class="num">' + moneyFmt(d.budgetB) + '</td>' +
        '<td class="num">' + sgn(d.deltaBudget) + '</td>' +
        '<td class="num">' + moneyFmt(d.actualA) + '</td><td class="num">' + moneyFmt(d.actualB) + '</td>' +
        '<td class="num">' + sgn(d.deltaActual) + '</td>' +
        '<td class="num">' + pct(d.rateA) + ' → ' + pct(d.rateB) +
        (d.deltaRate == null ? '' : ' (' + (d.deltaRate > 0 ? '+' : '') + U.num(d.deltaRate * 100, 1) + 'pt)') + '</td></tr></tfoot></table></div>' +
        '<div class="rpt-note">' +
        '「仅 A」= 这个部门只在前一个月有预算；「仅 B」= 后一个月才下达的。' +
        '<br>两个月的执行率本来就会因为季节、订单节奏不一样，<b>单看一涨一跌不说明问题</b>——要看是不是同一个部门连着两三个月往同一个方向走（那个用「部门趋势（近 6 个月）」看更准）。' +
        '<br>这里比的都是<b>留痕时</b>的数：A 留痕于 ' + esc(String(d.atA || '').slice(0, 16).replace('T', ' ')) + '，B 留痕于 ' + esc(String(d.atB || '').slice(0, 16).replace('T', ' ')) + '。' +
        '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  // 所有月份的留痕清单
  function openOwnerSnapList() {
    var list = FB.ownerSnapList();
    var pct = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
    var body = list.length ? list.map(function (x) {
      return '<tr><td class="col-check"><input type="checkbox" data-snapck="' + esc(x.key) + '" title="选中两份可以并排比"></td>' +
        '<td>' + esc(snapLabel(x.key)) +
        (x.range ? ' <span class="drill-b">区间</span>' : '') + '</td>' +
        '<td>' + esc(String(x.at || '').slice(0, 16).replace('T', ' ')) +
        (x.operator ? ' <span class="dim">· ' + esc(x.operator) + '</span>' : '') + '</td>' +
        '<td>' + (x.by === 'close' ? '<span class="drill-b">关账自动</span>' : '<span class="drill-b dim">手动</span>') + '</td>' +
        '<td class="num">' + x.count + '</td>' +
        '<td class="num">' + moneyFmt(x.totalBudget) + '</td>' +
        '<td class="num">' + moneyFmt(x.totalActual) + '</td>' +
        '<td class="num ' + (x.rate != null && x.rate > 1 ? 'neg' : '') + '">' + pct(x.rate) + '</td>' +
        '<td class="num">' + (x.overCount || 0) + '</td>' +
        '<td><button class="btn sm ghost" data-snapdiff="' + esc(x.key) + '">对比当前</button>' +
        '<button class="btn sm ghost" data-snapdel="' + esc(x.key) + '">删除</button></td></tr>';
    }).join('') : '<tr><td colspan="10" class="dim">还没有任何留痕。去「报表 → 预算执行」，把期间切到某个月（或某个季度/年度），点「留痕这个月 / 这个区间」。</td></tr>';
    var mask2 = modal({
      eyebrow: '责任预算留痕',
      title: '已留痕的期间',
      sub: '单月、季度、年度都可以各存一份快照，之后补单改数不会动它 · 单位：元',
      size: 'xwide',
      body: '<div class="snap-pick"><span class="snap-pick-t">勾两份可以并排比（7 月留痕 vs 8 月留痕、本季 vs 上季都行）</span>' +
        '<button class="btn sm ghost" id="snapCmp" disabled>对比选中的两份</button></div>' +
        '<div class="preview-table cmp37"><table class="rpt drill-tbl"><thead><tr><th class="col-check">选</th><th>账期</th><th>留痕时间</th><th>方式</th>' +
        '<th class="num">部门数</th><th class="num">预算合计</th><th class="num">实际合计</th><th class="num">执行率</th>' +
        '<th class="num">超支部门</th><th>操作</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note">关账（月结向导最后一步）会<b>自动</b>给这个月留一份痕——因为关账之后补单会被拦住，那一刻的数就是账上的最终数。' +
        '<br>已经有留痕的月份，关账不会覆盖它（手动留的时点可能更早，留着才有对比意义）。' +
        '<br>「对比当前」看留痕之后改了什么；<b>勾两份点上面的按钮</b>，看两个期间的部门环比；「删除」之后那个期间回到按当前数据实时计算。' +
        '<br>季度 / 年度累计也能留痕：把报表期间切到「本季 / 本年」，点「留痕这个区间」，累计数就固化了（区间留痕的预算基数 = 月度预算 × 期间自然月数）。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var ck37 = Array.prototype.slice.call(mask2.querySelectorAll('[data-snapck]'));
    var cmpBtn37 = mask2.querySelector('#snapCmp');
    function refreshCmp37() {
      var picked = ck37.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-snapck'); });
      if (picked.length > 2) {
        // 最多两个月：点第三个时把最早选的那个退掉
        var drop = picked.shift();
        ck37.forEach(function (c) { if (c.getAttribute('data-snapck') === drop) c.checked = false; });
        picked = ck37.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-snapck'); });
      }
      if (cmpBtn37) {
        cmpBtn37.disabled = picked.length !== 2;
        var ps = picked.slice().sort();
        cmpBtn37.textContent = picked.length === 2
          ? '对比 ' + snapShort(ps[0]) + ' → ' + snapShort(ps[1])
          : '对比选中的两份（已选 ' + picked.length + '）';
      }
    }
    ck37.forEach(function (c) { c.addEventListener('change', refreshCmp37); });
    refreshCmp37();
    if (cmpBtn37) cmpBtn37.addEventListener('click', function () {
      var picked = ck37.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-snapck'); });
      if (picked.length !== 2) return;
      picked.sort();
      openOwnerSnapCompare(picked[0], picked[1]);
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('[data-snapdiff]'), function (b2) {
      b2.addEventListener('click', function () { openOwnerSnapDiff(b2.getAttribute('data-snapdiff')); });
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('[data-snapdel]'), function (b2) {
      b2.addEventListener('click', function () {
        var m2 = b2.getAttribute('data-snapdel');
        if (!window.confirm('删除 ' + U.mLabel(m2) + ' 的留痕？这个月会回到按当前数据实时计算。')) return;
        FB.ownerSnapDel(m2);
        toast('已删除 ' + U.mLabel(m2) + ' 的留痕', 'warn');
        closeModal(mask2);
        openOwnerSnapList();
      });
    });
  }

  function openCostDrill(prc, segKey) {
    var d = (prc.from === prc.to) ? FB.costStdDetail(prc.to, segKey) : FB.costStdDetailRange(prc.from, prc.to, segKey);
    var segName = { material: '直接材料', labor: '直接人工', overhead: '制造费用', all: '全部成本' }[segKey] || '全部成本';
    var sgn = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
    var cls = function (v) { return v == null ? 'dim' : (Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down')); };
    var body = '';
    if (!d.rows.length) {
      body = '<div class="empty-cell">' + esc(prc.label) + ' 没有「' + esc(segName) + '」的成本记录。</div>';
    } else {
      body = d.rows.map(function (x) {
        var bTxt = x.basis === 'price-qty' ? '<span class="drill-b">价格+用量</span>'
          : x.basis === 'price' ? '<span class="drill-b">仅价格</span>'
            : x.basis === 'unit' ? '<span class="drill-b dim">合成标准</span>'
              : '<span class="drill-b dim">无标准</span>';
        return '<tr>' +
          '<td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
          '<td>' + esc(x.title || '') + (x.party ? '<span class="dim"> · ' + esc(x.party) + '</span>' : '') + '</td>' +
          '<td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td class="num">' + (x.qty || '—') + '</td>' +
          '<td class="num">' + (x.std == null ? '<span class="dim">—</span>' : moneyFmt(x.std)) + '</td>' +
          '<td class="num ' + cls(x.variance) + '">' + (x.variance == null ? '—' : sgn(x.variance)) + '</td>' +
          '<td class="num ' + cls(x.priceVar) + '">' + (x.priceVar == null ? '—' : sgn(x.priceVar)) + '</td>' +
          '<td class="num ' + cls(x.qtyVar) + '">' + (x.qtyVar == null ? '—' : sgn(x.qtyVar)) + '</td>' +
          '<td>' + bTxt + (x.fromMaterial ? '<span class="drill-b mat" title="标准值由「物料标准表」按物料名带出">物料表</span>' : '') + '</td></tr>';
      }).join('');
    }
    var canSplit = (d.priceVar || d.qtyVar);
    var matRows = d.rows.filter(function (x) { return x.fromMaterial; }).length;
    var mask2 = modal({
      eyebrow: '成本差异下钻',
      title: segName + ' · ' + prc.label,
      sub: '按记录列出差异来源；有标准单价与标准用量的记录会拆成价格差异与用量差异',
      size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>实际成本</span><b>' + moneyFmt(d.amount) + '</b></div>' +
        '<div><span>标准成本</span><b>' + (d.standard ? moneyFmt(d.standard) : '未设标准') + '</b></div>' +
        '<div><span>差异合计</span><b class="' + cls(d.variance) + '">' + (d.standard ? sgn(d.variance) : '—') + '</b></div></div>' +
        '<div class="rpt-cash rpt-cash-3 drill-split">' +
        '<div><span>其中：价格差异</span><b class="' + cls(d.priceVar) + '">' + (canSplit ? sgn(d.priceVar) : '—') + '</b></div>' +
        '<div><span>其中：用量差异</span><b class="' + cls(d.qtyVar) + '">' + (canSplit ? sgn(d.qtyVar) : '—') + '</b></div>' +
        '<div><span>还差多少没拆</span><b>' + moneyFmt((d.variance || 0) - (d.priceVar || 0) - (d.qtyVar || 0)) + '</b></div></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr>' +
        '<th>日期</th><th>事项</th><th class="num">实际金额</th><th class="num">实际用量</th><th class="num">标准金额</th>' +
        '<th class="num">差异</th><th class="num">价格差异</th><th class="num">用量差异</th><th>拆分口径</th>' +
        '</tr></thead><tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note">' +
        '<b>价格差异</b> =（实际单价 − 标准单价）× 实际用量，看采购价买贵了还是买便宜了。' +
        '<br><b>用量差异</b> =（实际用量 − 标准用量）× 标准单价，看料工费花多了还是少了。' +
        (canSplit ? '' : '<br><b>这批记录都只填了「单位标准成本」，没有标准单价/标准用量，所以拆不出价格与用量</b>——去「字段配置」把这两个字段打开并填写，就能拆细。') +
        '<br>两项相加不等于整条差异时，剩下的那部分来自「只填了单位标准成本、没填标准单价/标准用量」的记录——这种记录只能整体比，硬拆会得出假数，所以标成「合成标准」不拆。' +
        (d.noStd ? '<br><b>另有 ' + d.noStd + ' 条记录没设任何标准</b>，只显示实际，不参与差异。' : '') +
        (matRows ? '<br>其中 <b>' + matRows + '</b> 条的标准单价/用量由「物料标准表」按物料名自动带出（标着「物料表」），改标准值去成本页工具栏「物料标准表」。' : '') +
        '</div>',
      footer: '<button class="btn ghost" id="cdExport">导出这张表</button><button class="btn ghost" data-close>关闭</button>'
    });
    var ex = mask2.querySelector('#cdExport');
    ex.addEventListener('click', function () {
      var aoa = [['日期', '事项', '往来/部门', '实际金额', '实际用量', '标准金额', '差异', '价格差异', '用量差异', '拆分口径']];
      d.rows.forEach(function (x) {
        aoa.push([String(x.date || '').slice(0, 10), x.title || '', x.party || '', x.amount, x.qty || '',
          x.std == null ? '' : x.std, x.variance == null ? '' : x.variance,
          x.priceVar == null ? '' : x.priceVar, x.qtyVar == null ? '' : x.qtyVar,
          x.basis === 'price-qty' ? '价格+用量' : x.basis === 'price' ? '仅价格' : x.basis === 'unit' ? '合成标准' : '无标准']);
      });
      aoa.push([]);
      aoa.push(['合计', '', '', d.amount, '', d.standard, d.variance, d.priceVar, d.qtyVar, '']);
      saveSheets('成本差异下钻_' + segName + '_' + (prc.from === prc.to ? prc.from : prc.from + '至' + prc.to) + '.xlsx',
        [{ name: '差异下钻', aoa: aoa, cols: [{ wch: 11 }, { wch: 30 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }] }]);
      toast('已导出差异下钻表');
    });
  }

  // v32：按物料下钻 —— 这个物料底下的成本记录
  function openMaterialDrill(prc, name, ids) {
    var idSet = {};
    (ids || []).forEach(function (i) { idSet[i] = 1; });
    var d = (prc.from === prc.to) ? FB.costStdDetail(prc.to) : FB.costStdDetailRange(prc.from, prc.to);
    var rows = d.rows.filter(function (x) { return idSet[x.id]; });
    var sgn = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
    var cls = function (v) { return v == null ? 'dim' : (Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down')); };
    var body = rows.length ? rows.map(function (x) {
      var bTxt = x.basis === 'price-qty' ? '<span class="drill-b">价格+用量</span>'
        : x.basis === 'price' ? '<span class="drill-b">仅价格</span>'
          : x.basis === 'unit' ? '<span class="drill-b dim">合成标准</span>'
            : '<span class="drill-b dim">无标准</span>';
      return '<tr><td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(x.title || '') + (x.party ? '<span class="dim"> · ' + esc(x.party) + '</span>' : '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td><td class="num">' + (x.qty || '—') + '</td>' +
        '<td class="num">' + moneyFmt(x.actualPrice) + '</td>' +
        '<td class="num">' + (x.stdPrice || '—') + '</td><td class="num">' + (x.stdQty || '—') + '</td>' +
        '<td class="num">' + (x.std == null ? '<span class="dim">—</span>' : moneyFmt(x.std)) + '</td>' +
        '<td class="num ' + cls(x.variance) + '">' + (x.variance == null ? '—' : sgn(x.variance)) + '</td>' +
        '<td class="num ' + cls(x.priceVar) + '">' + (x.priceVar == null ? '—' : sgn(x.priceVar)) + '</td>' +
        '<td class="num ' + cls(x.qtyVar) + '">' + (x.qtyVar == null ? '—' : sgn(x.qtyVar)) + '</td>' +
        '<td>' + bTxt + '</td></tr>';
    }).join('') : '<tr><td colspan="12" class="empty-cell">这个物料下没有可显示的成本记录。</td></tr>';
    var sumAmt = rows.reduce(function (a, x) { return a + (x.amount || 0); }, 0);
    var sumStd = rows.reduce(function (a, x) { return a + (x.std == null ? 0 : x.std); }, 0);
    var sumVar = rows.reduce(function (a, x) { return a + (x.variance == null ? 0 : x.variance); }, 0);
    var sumPv = rows.reduce(function (a, x) { return a + (x.priceVar == null ? 0 : x.priceVar); }, 0);
    var sumQv = rows.reduce(function (a, x) { return a + (x.qtyVar == null ? 0 : x.qtyVar); }, 0);
    var hasStd = rows.some(function (x) { return x.std != null; });
    var canSplit = rows.some(function (x) { return x.priceVar != null; });
    var m = modal({
      eyebrow: '按物料 · 差异下钻',
      title: name + ' · ' + prc.label,
      sub: '这个物料下的成本记录；拆得出价格差异与用量差异的会分开列',
      size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>实际金额</span><b>' + moneyFmt(sumAmt) + '</b></div>' +
        '<div><span>标准金额</span><b>' + (hasStd ? moneyFmt(sumStd) : '未设标准') + '</b></div>' +
        '<div><span>差异合计</span><b class="' + cls(hasStd ? sumVar : null) + '">' + (hasStd ? sgn(sumVar) : '—') + '</b></div></div>' +
        '<div class="rpt-cash rpt-cash-2 drill-split">' +
        '<div><span>其中：价格差异</span><b class="' + cls(canSplit ? sumPv : null) + '">' + (canSplit ? sgn(sumPv) : '—') + '</b></div>' +
        '<div><span>其中：用量差异</span><b class="' + cls(canSplit ? sumQv : null) + '">' + (canSplit ? sgn(sumQv) : '—') + '</b></div></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>事项</th><th class="num">实际金额</th><th class="num">实际用量</th>' +
        '<th class="num">实际单价</th><th class="num">标准单价</th><th class="num">标准用量</th><th class="num">标准金额</th>' +
        '<th class="num">差异</th><th class="num">价格差异</th><th class="num">用量差异</th><th>拆分口径</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note"><b>价格差异</b> =（实际单价 − 标准单价）× 实际用量；<b>用量差异</b> =（实际用量 − 标准用量）× 标准单价。' +
        (canSplit ? '' : '<br><b>这些记录只填了「单位标准成本」，没有标准单价/标准用量，所以拆不出价格与用量</b>。') +
        '<br>标准值可以在成本页工具栏「物料标准表」里一次维护、长期复用。</div>',
      footer: '<button class="btn ghost" id="mdExport">导出这张表</button><button class="btn ghost" data-close>关闭</button>'
    });
    var ex = m.querySelector('#mdExport');
    ex.addEventListener('click', function () {
      var aoa = [['日期', '事项', '实际金额', '实际用量', '实际单价', '标准单价', '标准用量', '标准金额', '差异', '价格差异', '用量差异', '拆分口径']];
      rows.forEach(function (x) {
        aoa.push([String(x.date || '').slice(0, 10), x.title || '', x.amount, x.qty || '', x.actualPrice || '',
          x.stdPrice || '', x.stdQty || '', x.std == null ? '' : x.std, x.variance == null ? '' : x.variance,
          x.priceVar == null ? '' : x.priceVar, x.qtyVar == null ? '' : x.qtyVar,
          x.basis === 'price-qty' ? '价格+用量' : x.basis === 'price' ? '仅价格' : x.basis === 'unit' ? '合成标准' : '无标准']);
      });
      aoa.push([]);
      aoa.push(['合计', '', sumAmt, '', '', '', '', hasStd ? sumStd : '', hasStd ? sumVar : '', canSplit ? sumPv : '', canSplit ? sumQv : '', '']);
      saveSheets('成本按物料下钻_' + String(name).replace(/[\\/:*?"<>|]/g, '_') + '_' + (prc.from === prc.to ? prc.from : prc.from + '至' + prc.to) + '.xlsx',
        [{ name: '按物料下钻', aoa: aoa, cols: [{ wch: 11 }, { wch: 30 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }] }]);
      toast('已导出物料差异表');
    });
  }

  // v92：数字列自动套格式。以前导出的金额是一串 12345.6789，会计拿到还得自己刷格式。
  // 规则很土但够用：某列数字单元格占多数 → 金额级（>=1000）用两位小数千分位，否则用自适应。
  function autoNumFmt(ws, aoa) {
    var rows = aoa || [];
    if (rows.length < 2) return;
    var maxC = 0;
    rows.forEach(function (r) { if (r && r.length > maxC) maxC = r.length; });
    var range = XLSXRange(ws);
    if (!range) return;
    for (var c = 0; c < maxC; c++) {
      var num = 0, tot = 0, big = false;
      for (var i = 1; i < rows.length; i++) {
        var v = rows[i] && rows[i][c];
        if (v === '' || v == null) continue;
        tot++;
        if (typeof v === 'number') { num++; if (Math.abs(v) >= 1000) big = true; }
      }
      // 至少一半是数字、且这个数字列不是「日期/编号」那种小整数列，才刷格式
      if (tot < 3 || num < tot * 0.6 || num < 2) continue;
      var fmt = big ? '#,##0.00' : '#,##0.##';
      for (var r = 1; r <= range.e.r; r++) {
        var addr = XLSXEncodeCol(c) + (r + 1);
        var cell = ws[addr];
        if (cell && typeof cell.v === 'number') cell.z = fmt;
      }
    }
  }
  function XLSXRange(ws) {
    var ref = ws['!ref'];
    if (!ref) return null;
    try { return XL().utils.decode_range(ref); } catch (e) { return null; }
  }
  function XLSXEncodeCol(c) {
    var s2 = '';
    c = c + 1;
    while (c > 0) { var m = (c - 1) % 26; s2 = String.fromCharCode(65 + m) + s2; c = Math.floor((c - 1) / 26); }
    return s2;
  }

  /* ===== v93：SheetJS 写不进去的三样，自己后处理 XML 补上 =====
     SheetJS 的写路径只认 !cols / !rows / !merges / !margins / !autofilter，
     下面这三样在社区版里「读了能认出、写了当没看见」：
       !freeze      冻结窗格 —— 实测写出的 sheet1.xml 里根本没有 <pane>
       !pageSetup   横向 / 纸张 / 缩放成一页宽 —— 完全没写
       !printHeader 每页重复的表头行 —— 完全没写
     做法：先让 SheetJS 生成完整 xlsx（全部条目都是 store 不压缩），
     再用我们自己的 unzipStore() 摊平、逐个改 sheet XML / workbook.xml、最后用 PPTX._zip 重打包。
     代价：SheetJS 升级后要重验一次；收益：几千行的明细表往下滚时表头不跑，打印直接是横向一页宽。

     每个工作表的「冻结几行 / 表头哪几行」由 buildFreezePlan() 按表结构推出来：
     - 封面 / 目录 / 一页纸：不冻结（本身短，冻结反而怪）
     - 明细表（第 1 行是 #字段键、第 2 行是中文表头）：冻结到 A3，打印重复第 1–2 行
     - 三张报表 / 月报包里的表（第 1 行是标题、第 2 行是表头）：冻结到 A3，打印重复第 1–2 行
     - 只有一行表头的简单清单：冻结到 A2，打印重复第 1 行 */
  function freezeRowsOf(aoa) {
    var rows = aoa || [];
    if (!rows.length) return 0;
    // 第 1 行是「表名 + 期间 + 单位」这种标题行（只有 1–3 个非空格、且含"表"字或"·"或"单位"）
    var r0 = (rows[0] || []).filter(function (v) { return v !== '' && v != null; });
    var looksTitle = r0.length <= 3 && r0.some(function (v) {
      return typeof v === 'string' && (v.indexOf('单位') >= 0 || v.indexOf('·') >= 0 || /表$/.test(v));
    });
    if (looksTitle) {
      // 标题 + 表头 → 冻到第 3 行（往下数 2 行）
      // 但标题下面若还有一行空行，也要一起算进去
      if (rows.length > 1 && (rows[1] || []).every(function (v) { return v === '' || v == null; })) return 2;
      return 2;
    }
    // 第 1 行是 #字段键行（明细导出）
    if (typeof (rows[0] || [])[0] === 'string' && String(rows[0][0]).charAt(0) === '#') return 2;
    return 1;
  }
  // 给每个 sheet 算「冻结几行、打印标题哪几行」；返回与 sheets 等长的数组
  function buildFreezePlan(sheets) {
    return (sheets || []).map(function (sh) {
      var name = String(sh.name || '');
      if (/^封面$|^目录$|一页纸|股东版|说明|模板/.test(name)) return { freeze: 0, titles: 0 };
      var n = freezeRowsOf(sh.aoa);
      return { freeze: n, titles: n };
    });
  }
  /* 重打包一个 SheetJS 工作簿：补 <pane> 冻结、<pageSetup> 横向一页宽、Print_Titles 重复表头。
     plan = [{freeze:N, titles:N}]，与 wb.SheetNames 顺序一一对应（缺省则按表名自动推）。 */
  function packXlsx(wb, plan) {
    var X = XL();
    var u8 = new Uint8Array(X.write(wb, { bookType: 'xlsx', type: 'array' }));
    if (!window.PPTX || typeof PPTX._zip !== 'function') return u8;   // 环境缺 zip 能力，退回原样
    var entries;
    try { entries = unzipStore(u8); } catch (e) { return u8; }
    // workbook.xml 里 <sheet> 的顺序 = 工作表顺序，用来算 localSheetId
    var names = wb.SheetNames || [];
    var byName = {};
    for (var i = 0; i < names.length; i++) byName[names[i]] = i;
    // 工作表名 → sheetN.xml（按 rels 顺序；SheetJS 永远是 sheet1..sheetN 按顺序）
    var sheetXmlNo = {};
    names.forEach(function (nm, idx) { sheetXmlNo[nm] = idx + 1; });
    // 各 sheet 的冻结/标题计划
    var plans = plan || buildFreezePlan(names.map(function (nm) {
      return { name: nm, aoa: worksheetAoaOf(wb.Sheets[nm]) };
    }));
    var printTitles = [];
    entries.forEach(function (ent) {
      var m = /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(ent.name);
      if (!m) return;
      var idx = (+m[1]) - 1;
      var pl = plans[idx] || { freeze: 0, titles: 0 };
      var xml = (typeof ent.data === 'string') ? ent.data : utf8dec(ent.data);
      if (pl.freeze > 0) {
        var top = 'A' + (pl.freeze + 1);
        var pane = '<pane ySplit="' + pl.freeze + '" topLeftCell="' + top + '" activePane="bottomLeft" state="frozen"/>' +
          '<selection pane="bottomLeft" activeCell="' + top + '" sqref="' + top + '"/>';
        if (/<sheetView[^>]*\/>/.test(xml)) {
          xml = xml.replace(/<sheetView([^>]*)\/>/, '<sheetView$1>' + pane + '</sheetView>');
        } else {
          xml = xml.replace(/<sheetView([^>]*)>/, '<sheetView$1>' + pane);
        }
      }
      // 横向 + A4 + 缩放成一页宽（fitToWidth），行不限制
      var needFit = pl.freeze > 0;
      if (needFit) {
        if (!/<sheetPr[\s\S]*?<\/sheetPr>/.test(xml)) {
          xml = xml.replace(/(<worksheet[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
        }
        xml = xml.replace(/<\/worksheet>/, '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>');
      }
      ent.data = utf8enc(xml);
      if (pl.titles > 0) printTitles.push({ idx: idx, rows: pl.titles, name: names[idx] });
    });
    // Print_Titles 进 workbook.xml
    if (printTitles.length) {
      var wbEnt = null;
      entries.forEach(function (e) { if (e.name === 'xl/workbook.xml') wbEnt = e; });
      if (wbEnt) {
        var wx = (typeof wbEnt.data === 'string') ? wbEnt.data : utf8dec(wbEnt.data);
        var dn = printTitles.map(function (t) {
          var esc = String(t.name).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          var rng = t.rows === 1 ? '$1:$1' : ('$1:$' + t.rows);
          return '<definedName name="_xlnm.Print_Titles" localSheetId="' + t.idx + '">\'' + esc + '\'!' + rng + '</definedName>';
        }).join('');
        var block = '<definedNames>' + dn + '</definedNames>';
        if (/<definedNames>[\s\S]*?<\/definedNames>/.test(wx)) {
          wx = wx.replace(/<definedNames>[\s\S]*?<\/definedNames>/, block);
        } else if (wx.indexOf('</sheets>') >= 0) {
          wx = wx.replace('</sheets>', '</sheets>' + block);
        }
        wbEnt.data = utf8enc(wx);
      }
    }
    try { return new Uint8Array(PPTX._zip(entries)); } catch (e) { return u8; }
  }
  // 从 SheetJS 的 ws 反推二维数组（只为判断「第 1 行是不是标题行」，宽松即可）
  function worksheetAoaOf(ws) {
    if (!ws || !ws['!ref']) return [];
    var rg;
    try { rg = XLSXRange(ws); } catch (e) { return []; }
    if (!rg) return [];
    var out = [];
    var cap = Math.min(rg.e.r, 2);   // 只看前两行就够判断
    for (var r = 0; r <= cap; r++) {
      var row = [];
      for (var c = 0; c <= rg.e.c; c++) {
        var cell = ws[XLSXEncodeCol(c) + (r + 1)];
        row.push(cell ? cell.v : '');
      }
      out.push(row);
    }
    return out;
  }
  function utf8dec(u8) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(u8);
    return String.fromCharCode.apply(null, u8);
  }
  function utf8enc(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }
  // 统一出口：先 packXlsx 补冻结/打印，再走 SheetJS 的 writeFile 语义（自己拼 blob 下载）
  function writeXlsx(wb, fileName, plan) {
    var u8 = packXlsx(wb, plan);
    var blob = new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    download(blob, fileName);
  }

  /* v92：报表导出统一三件套 —— 封面 / 目录 / 数据表。
     老板拿到一个几十页的工作簿，第一眼得看见「这是谁的账、哪个月、什么时候导的」。 */
  function coverAoa(o) {
    var rows = [
      [String(o.book || '财务工作台')],
      [],
      ['报表名称', String(o.title || '')],
      ['统计期间', String(o.period || '')],
      ['账套起始', String(o.bookStart || '') || '（未设置）'],
      ['导出时间', String(o.at || '').replace('T', ' ').slice(0, 19)],
      ['记录条数', o.count == null ? '' : o.count],
      ['工作表数', o.sheets == null ? '' : o.sheets],
      ['文件版本', 'v' + FB.version],
      [],
      ['口径说明'],
      [String(o.note || '金额单位：元；数据取自本机账套，未经云端。')]
    ];
    return rows;
  }
  function tocAoa(list) {
    var rows = [['序号', '工作表', '内容', '行数']];
    (list || []).forEach(function (x, i) {
      rows.push([i + 1, x.name, String(x.desc || ''), x.rows == null ? '' : x.rows]);
    });
    rows.push([]);
    rows.push(['', '提示', '不同工作表之间不要整行复制粘贴，口径不同、行结构也不同；要合到一起请用「导出全量数据」。', '']);
    return rows;
  }
  // 把「封面 + 目录 + 若干数据表」装进一个工作簿。data 里每项 {name, aoa, desc, cols, pad}
  function stackBook(o) {
    var X = XL();
    var wb = X.utils.book_new();
    var list = o.sheets || [];
    var cv = X.utils.aoa_to_sheet(coverAoa({
      book: o.book, title: o.title, period: o.period, bookStart: o.bookStart,
      at: new Date().toISOString(), count: o.count, sheets: list.length, note: o.note
    }));
    cv['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
    cv['!rows'] = [{ hpx: 40 }, { hpx: 8 }, { hpx: 22 }, { hpx: 22 }, { hpx: 22 }, { hpx: 22 },
      { hpx: 22 }, { hpx: 22 }, { hpx: 22 }, { hpx: 10 }, { hpx: 24 }, { hpx: 34 }];
    cv['!cols'] = [{ wch: 16 }, { wch: 40 }, { wch: 14 }, { wch: 14 }];
    cv['!margins'] = { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };
    X.utils.book_append_sheet(wb, cv, '封面');
    var tc = X.utils.aoa_to_sheet(tocAoa(list.map(function (s) { return { name: s.name, desc: s.desc, rows: (s.aoa || []).length }; })));
    tc['!cols'] = [{ wch: 6 }, { wch: 22 }, { wch: 62 }, { wch: 8 }];
    tc['!margins'] = cv['!margins'];
    X.utils.book_append_sheet(wb, tc, '目录');
    list.forEach(function (sh) {
      var ws = X.utils.aoa_to_sheet(sh.aoa);
      if (sh.cols) ws['!cols'] = sh.cols;
      if (sh.margins) ws['!margins'] = sh.margins;
      if (sh.autofilter !== false) {
        var rg = XLSXRange(ws);
        if (rg && rg.e.r > 1) ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rg.e.r, c: rg.e.c } }) };
      }
      autoNumFmt(ws, sh.aoa);
      X.utils.book_append_sheet(wb, ws, sheetName(sh.name, []));
    });
    return wb;
  }
  function saveSheets(fileName, sheets) {
    var X = XL();
    var wb = X.utils.book_new();
    sheets.forEach(function (sh) {
      var ws = X.utils.aoa_to_sheet(sh.aoa);
      if (sh.cols) ws['!cols'] = sh.cols;
      if (sh.merges) ws['!merges'] = sh.merges;
      if (sh.rows) ws['!rows'] = sh.rows;
      if (sh.margins) ws['!margins'] = sh.margins;
      if (sh.autofilter) {
        var rg2 = XLSXRange(ws);
        if (rg2 && rg2.e.r > 1) ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rg2.e.r, c: rg2.e.c } }) };
      }
      if (sh.numFmt) autoNumFmt(ws, sh.aoa);
      X.utils.book_append_sheet(wb, ws, sh.name);
    });
    writeXlsx(wb, fileName);
  }

  function saveTemplate(fileName, sheetName, aoa, cols, notes) {
    var X = XL();
    var wb = X.utils.book_new();
    var ws = X.utils.aoa_to_sheet(aoa);
    if (cols) ws['!cols'] = cols;
    X.utils.book_append_sheet(wb, ws, sheetName);
    if (notes && notes.length) {
      var ws2 = X.utils.aoa_to_sheet(notes.map(function (t) { return [t]; }));
      ws2['!cols'] = [{ wch: 92 }];
      X.utils.book_append_sheet(wb, ws2, '填写说明');
    }
    writeXlsx(wb, fileName);
    toast('模板已下载：' + fileName, 'ok');
  }
  var COMPUTED_FIELDS = { linkedPnl: 1, ageDays: 1 };
  function moduleTemplate(k) {
    var fs = FB.fields(k).filter(function (f) { return !COMPUTED_FIELDS[f.k]; });
    var keyRow = fs.map(function (f) { return '#' + f.k; });
    var head = fs.map(function (f) { return f.label; });
    var cols = fs.map(function (f) {
      return { wch: f.type === 'money' ? 15 : f.type === 'date' ? 12 : Math.max(12, String(f.label).length * 2 + 4) };
    });
    var notes = [
      FB.moduleName(k) + ' · 导入模板填写说明',
      '',
      '1. 第一行是字段键（#date 这种），第二行是中文表头，第三行起填数据。字段键那一行不要删、不要改，列顺序可以随便调。',
      '2. 日期写 2026-08-01 这种格式（2026/8/1 也认）；金额填数字，不要带「¥」和千分位逗号。',
      '3. 必填列：' + (fs.filter(function (f) { return f.req; }).map(function (f) { return f.label; }).join('、') || '无') + '。',
      ''
    ];
    fs.forEach(function (f) {
      var opt = (f.options && f.options.length) ? '（只能填：' + f.options.join(' / ') + '）' : '';
      notes.push('· ' + f.label + '（#' + f.k + '）' + (f.req ? ' 必填' : '') + opt);
    });
    notes.push('', '4. 不认识的列可以选择「自动建成自定义字段」，导入后能在字段配置里改名字。');
    notes.push('5. 同一个文件重复导入不会重复记账：日期+事项+往来单位+金额 相同会被跳过。');
    saveTemplate(FB.moduleName(k) + '导入模板.xlsx', '数据', [keyRow, head], cols, notes);
  }
  /* v22：表头模糊匹配 —— 用户从 Excel 粘过来的表头往往是自己起的名字
     （「金额」对应字段「金额/指标」、「客户」对应「业务对象/部门」），
     先精确、再字段键、再前缀/包含，最后才放弃。 */
  function matchField(fs, h) {
    var raw = String(h == null ? '' : h).trim();
    if (!raw) return null;
    var t = raw.replace(/^[#＊*\s]+/, '').replace(/[（(].*?[)）]/g, '').replace(/[:：\s]+$/, '').toLowerCase();
    var exact = fs.filter(function (x) { return x.label === raw || x.k === t; })[0];
    if (exact) return exact;
    // 「金额/指标」拆成「金额」「指标」两个别名
    var alias = function (x) {
      return [x.label, x.k].concat(String(x.label || '').split(/[\/／、·]/)).map(function (v) {
        return String(v == null ? '' : v).trim().toLowerCase();
      }).filter(Boolean);
    };
    var hit = fs.filter(function (x) { return alias(x).indexOf(t) >= 0; })[0];
    if (hit) return hit;
    // 前缀 / 包含（取最长匹配，避免「日期」撞上「业务日期」和「约定日期」两个）
    var cands = [];
    fs.forEach(function (x) {
      alias(x).forEach(function (av) {
        if (!av) return;
        if (av.indexOf(t) === 0 || t.indexOf(av) === 0 || av.indexOf(t) >= 0 || t.indexOf(av) >= 0) {
          cands.push({ f: x, score: Math.min(av.length, t.length) });
        }
      });
    });
    if (!cands.length) return null;
    cands.sort(function (a, b) { return b.score - a.score; });
    return cands[0].f;
  }

    /* v24：把剪贴板文本转成 AOA（Tab 优先，退逗号），月度对账粘贴导入用 */
  function textToAoa(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return null;
    var aoa = lines.map(function (l) { return l.split('\t').map(function (c) { return c.trim(); }); });
    if (aoa.length && aoa[0].length < 2) {
      aoa = lines.map(function (l) { return l.split(',').map(function (c) { return c.trim(); }); });
    }
    return aoa;
  }

