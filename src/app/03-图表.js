  /* ---------------- 模块页 ---------------- */
  // v11：应收 / 应付的管理指标横条（DSO·DPO / 坏账准备 / 集中度 / 到期分布）
  /* v66：发票 / 税务两页共用的一条「进销项 → 应交增值税」口径条。
     原来发票模块只管开票、税务模块只管手工税单，两边数字对不上也看不出该交多少。 */
  // v71：在途资金条 —— 资金页一眼看到「说已付、还没到账」有多少
  function transitStripHTML(k) {
    if (k !== 'fund' && k !== 'receivable') return '';
    var tl;
    try { tl = FB.transitList(ST.month); } catch (e) { return ''; }
    if (!tl || !tl.count) return '';
    return '<div class="vat-strip tr-strip"><span class="vs-h">在途资金</span>' +
      '<span class="vs-item"><b>' + moneyFmt(tl.amount) + '</b> · ' + tl.count + ' 笔</span>' +
      '<span class="vs-op">客户说已付、银行还没到账；这部分已不计逾期</span>' +
      '<button class="vs-btn" data-act="transitlist">查看 / 到账</button></div>';
  }

  /* v88：税费台账（指南 5.3）—— 另外收 − 另外付 − 上缴 = 手上压着。
     这一条线和「欠款」彻底分开：欠款只看金额，票和税只影响这一块。 */
  function taxStripHTML(k) {
    if (k !== 'tax') return '';
    var t;
    try { t = FB.taxLedger(ST.month); } catch (e) { return ''; }
    if (!t.hasData) return '';
    var holdCls = t.holding > 0.005 ? 'warn' : (t.holding < -0.005 ? 'info' : 'ok');
    var holdNote = t.holding > 0.005 ? '<i>收进来还没交上</i>'
      : (t.holding < -0.005 ? '<i>负数＝自己先垫了</i>' : '<i>收、付、交平了</i>');
    return '<div class="vat-strip tax-strip"><span class="vs-h">税费台账（税点这条线）</span>' +
      '<span class="vs-item">另外收 <b>' + moneyFmt(t.received) + '</b><i>' + t.recvList.length + ' 笔</i></span>' +
      '<span class="vs-op">−</span>' +
      '<span class="vs-item">另外付 <b>' + moneyFmt(t.paid) + '</b><i>' + t.paidList.length + ' 笔</i></span>' +
      '<span class="vs-op">−</span>' +
      '<span class="vs-item">已上缴 <b>' + moneyFmt(t.remitted) + '</b><i>' + t.remitList.length + ' 张</i></span>' +
      '<span class="vs-op">=</span>' +
      '<span class="vs-res vs-' + holdCls + '">手上压着 <b>' + moneyFmt(t.holding) + '</b>' + holdNote + '</span>' +
      '</div>';
  }

  function vatStripHTML(k) {
    if (k !== 'invoice' && k !== 'tax') return '';
    var v;
    try { v = FB.vatSummary(ST.month); } catch (e) { return ''; }
    // v94：一张票都没有、但有不开票收入的，这条也必须出来 —— 否则永远看不见「漏了销项」
    if (!v.hasInvoice && !(v.noBillBaseRaw > 0.005)) return '';
    // v69：进项大于销项时是「留抵」，不是 0
    var neg = v.payable < -0.005;
    var payCls = neg ? 'ok' : (v.payable > 0.005 ? 'warn' : 'ok');
    var redN = (v.outRed || 0) + (v.inRed || 0);
    return '<div class="vat-strip">' +
      '<span class="vs-h">增值税申报口径（按发票）</span>' +
      '<span class="vs-item">销项 <b>' + moneyFmt(v.outTax) + '</b><i>' + v.outCnt + ' 张' +
        (v.outRed ? ' · 红冲 ' + v.outRed + ' 张' : '') + '</i></span>' +
      '<span class="vs-op">−</span>' +
      '<span class="vs-item">进项 <b>' + moneyFmt(v.inTax) + '</b><i>' + v.inCnt + ' 张' +
        (v.inTransferOut > 0.005 ? ' · 含转出 ' + moneyFmt(v.inTransferOut) : '') +
        (v.inPending > 0.005 ? ' · 待认证 ' + moneyFmt(v.inPending) + ' 未抵' : '') + '</i>' +
        (v.inPending > 0.005 ? '<button class="vs-btn" data-act="certify" title="待认证的进项票认证后才能抵扣">去认证</button>' : '') + '</span>' +
      '<span class="vs-op">=</span>' +
      '<span class="vs-res vs-' + payCls + '">' + (neg ? '留抵' : '应交') + ' <b>' +
        moneyFmt(neg ? -v.payable : v.payable) + '</b>' +
        (neg ? '<i>进项大于销项，下月继续抵</i>' : (v.payable <= 0.005 ? '<i>进项够抵，本月不用交</i>' : '')) + '</span>' +
      (function () {
        var cg = 0;
        try { cg = (FB.vatCreditBefore && FB.vatCreditBefore(ST.month)) || 0; } catch (e) { cg = 0; }
        if (!(cg > 0.005)) return '';
        return '<span class="vs-item">期初留抵 <b>' + moneyFmt(cg) + '</b>' +
          '<button class="vs-btn" data-act="vatdetail" title="逐月销项 / 进项 / 留抵滚存">明细</button></span>';
      })() +
      // v71：算出来的税和记进账的税是两条线。没入账时这里直接给一键入账的入口 ——
      // 以前全库没有生成增值税税单的地方，用户只能去税务模块手工补一张。
      (v.unbooked > 0.005
        ? '<span class="vs-item vs-unbooked">还没入账 <b>' + moneyFmt(v.unbooked) + '</b>' +
          '<button class="vs-btn" data-act="genvat" title="生成一张待缴的增值税税单">入账</button></span>'
        : (v.payable > 0.005 && v.booked > 0.005
          ? '<span class="vs-item vs-booked">已入账 <b>' + moneyFmt(v.booked) + '</b><i>税务模块里可改可缴</i></span>'
          : '')) +
      // v94：不开票收入那一块。开关关着时也把基数亮出来 —— 不然永远想不起来去开。
      (function () {
        var raw = +v.noBillBaseRaw || 0;
        var pend = +v.noBillPendingRaw || 0;
        if (!v.noBillOn) {
          if (raw <= 0.005) return '';
          return '<span class="vs-item vs-nobill">不开票收入 <b>' + moneyFmt(raw) + '</b>' +
            '<i>没计销项，申报会漏</i>' +
            '<button class="vs-btn" data-act="nobill" title="先看会多出多少税，再决定开不开">计销项</button></span>';
        }
        return '<span class="vs-item vs-nobill">不开票 销项 <b>' + moneyFmt(v.noBillTax) + '</b>' +
          '<i>基数 ' + moneyFmt(v.noBillBase) + '</i>' +
          (pend > 0.005
            ? '<button class="vs-btn" data-act="nobillrate" title="这些户还没填税率，填了才算销项">填税率</button>'
            : '<button class="vs-btn" data-act="nobill" title="看明细 / 关闭">调整</button>') +
          '</span>';
      })() +
      (function () {
        var y = null;
        try { y = FB.vatYtd(ST.month); } catch (e) { y = null; }
        if (!y || Math.abs(y.outTax) < 0.005) return '';
        return '<span class="vs-ytd">本年累计 销项 <b>' + moneyFmt(y.outTax) + '</b> · 进项 <b>' + moneyFmt(y.inTax) +
          '</b> · 应交 <b>' + moneyFmt(y.payable) + '</b></span>';
      })() +
      (k === 'invoice'
        ? '<span class="vs-note">金额按发票上的「金额」填（不含税），选税率后税额自动算；红字票填负数会直接冲减' +
          (redN ? '（本月 ' + redN + ' 张）' : '') + '；进项票记得标「已认证 / 待认证」，待认证的不抵</span>'
        : '<span class="vs-note">附加税费按应交增值税 × ' + Math.round((v.surtaxRate || 0.12) * 100) + '% 计提，点「生成附加税税单」可一键落账' +
          ((v.exemptBase > 0.005 || v.zeroBase > 0.005)
            ? '；免税 ' + moneyFmt(v.exemptBase) + ' / 零税率 ' + moneyFmt(v.zeroBase) + ' 不计销项（免税的进项不得抵扣）'
            : '') + '</span>') +
      '</div>';
  }

  /* v69：同一笔钱录两遍的提示条。只提示，不自动删 */
  /* v80：应收 / 应付页顶那条「对账单 vs 账面」核对条。
     口径是你定的：应收应付以对账单录入为准，所以「对账单期末」和「账面未收」本该相等；
     不等只有两种原因 —— 有业务没进对账单，或对账单里有行没落成单据。当场看见比月底才见强。 */
  function stmtBandHTML(k) {
    if (k !== 'receivable' && k !== 'payable') return '';
    var who = (k === 'payable' ? '应付' : '应收');
    var c = FB.stmtBookCheck(k, ST.month);
    if (!c.hasStmt) {
      return '<div class="stmt-band none">' +
        '<span class="sb-k">对账单口径</span>' +
        '<span class="sb-v">本月还没导' + who + '对账单</span>' +
        '<span class="sb-s">账面' + (k === 'payable' ? '未付' : '未收') + ' ' + moneyFmt(c.bookOpen) + ' 来自手工单</span>' +
        '<button class="btn ghost sm" data-act="stmtIn">去导入</button></div>';
    }
    var tone = c.ok ? 'ok' : 'warn';
    var top = c.rows.slice(0, 3).map(function (x) {
      return esc(x.party) + ' ' + (x.diff > 0 ? '+' : '') + moneyFmt(x.diff);
    }).join(' · ');
    return '<div class="stmt-band ' + tone + '">' +
      '<span class="sb-k">对账单口径</span>' +
      '<span class="sb-v">对账单期末 ' + moneyFmt(c.stmtClose) + ' / 账面' + (k === 'payable' ? '未付' : '未收') + ' ' + moneyFmt(c.bookOpen) + '</span>' +
      (c.ok
        ? '<span class="sb-s">两边一致，可以放心用对账单做准</span>'
        : '<span class="sb-s">差 ' + moneyFmt(c.diff) + '：' + c.rows.length + ' 家有差额' +
          (top ? '（' + top + (c.rows.length > 3 ? ' 等' : '') + '）' : '') + '</span>') +
      '<button class="btn ghost sm" data-act="stmtledger">看逐户</button></div>';
  }

  function dupHintHTML(k) {
    if (['income', 'expense', 'receivable', 'payable'].indexOf(k) < 0) return '';
    var list;
    try { list = FB.dupPairs(ST.month); } catch (e) { return ''; }
    var mine = list.filter(function (x) { return x.kind === k; });
    if (!mine.length) return '';
    return '<div class="dup-hint"><span class="dh-ico">!</span><span>本月有 <b>' + mine.length + '</b> 笔' +
      esc(MOD[k].name.replace('管理', '')) + '可能录了两遍（对账单已经生成过一张，手工又录了一张同额同客户的）</span>' +
      '<button class="btn ghost sm" data-act="dupcheck">去核对</button></div>';
  }

  /* v69：重复录入核对弹窗 */
  function openDupCheck() {
    var m = ST.month, list = [];
    try { list = FB.dupPairs(m); } catch (e) { list = []; }
    var body;
    if (!list.length) {
      body = '<div class="adv-note">这个月没发现「对账单 + 手工」同额同客户的单据。' +
        '<br>对账单导入后，同一笔业务不用再手工录一遍；银行流水也导入过的，系统会直接判重跳过。</div>';
    } else {
      var rows = list.map(function (x) {
        return '<tr><td>' + esc(FB.moduleName(x.kind)) + '</td><td>' + esc(x.party || '—') + '</td>' +
          '<td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td>' + esc(x.autoTitle || '对账单生成') + '</td>' +
          '<td>' + esc(x.manualTitle || '手工录入') + '</td>' +
          '<td><button class="btn ghost sm" data-dupdel="' + esc(x.manualId) + '" data-dupkind="' + esc(x.kind) + '">删掉手工那张</button></td></tr>';
      }).join('');
      body = '<div class="adv-note">对账单导入时已经生成了单据，这里列的是「同客户、同月、同金额」的手工单据。' +
        '确认是多录的，点右边删掉；如果确实是另一笔业务（比如同一天收了两笔一样多的钱），留着就行。</div>' +
        '<div class="preview-table"><table><thead><tr><th>模块</th><th>客户/供应商</th><th class="num">金额</th>' +
        '<th>对账单生成</th><th>手工录入</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }
    var mk = modal({
      eyebrow: '关账体检', title: '重复录入核对 · ' + U.mLabel(m),
      sub: '同一笔业务录两遍，收入、费用、往来会一起翻倍', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    if (!mk) return;
    Array.prototype.forEach.call(mk.querySelectorAll('[data-dupdel]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-dupdel'), kind = b.getAttribute('data-dupkind');
        if (!confirm('确定删掉这张手工录入的单据？删了可以撤销。')) return;
        try {
          FB.deleteRecord(kind, id);
          toast('已删掉，可在「撤销」里恢复', 'ok');
          closeModal(mk);
          render();
        } catch (e) { toast('删除失败：' + e.message, 'err'); }
      });
    });
  }

  function miniStatsHTML(k) {
    if (k !== 'receivable' && k !== 'payable') return '';
    var m = ST.month;
    var q = FB.quarterRange(m), y = FB.ytdRange(m);
    var items = [];
    if (k === 'receivable') {
      var tM = FB.turnover('receivable', m, m), tQ = FB.turnover('receivable', q.from, q.to), tY = FB.turnover('receivable', y.from, y.to);
      items.push({ lab: 'DSO 应收周转天数', val: (tM.ratio == null ? '—' : tM.ratio + ' 天'), sub: '本季 ' + (tQ.ratio == null ? '—' : tQ.ratio + ' 天') + ' · 本年 ' + (tY.ratio == null ? '—' : tY.ratio + ' 天'), act: 'aging' });
      var bd = FB.badDebtProvision(m);
      items.push({ lab: '坏账风险（备查）', val: moneyFmt(bd.total), sub: '占 AR ' + U.pct(bd.pct, 1) + ' · 小企业准则不计提', act: 'aging' });
      var dd = FB.dueDistribution('receivable', m);
      items.push({ lab: '未来 30 天将到期', val: moneyFmt(dd.d30), sub: '已逾期 ' + moneyFmt(dd.past) + ' · 未结清 ' + dd.count + ' 笔', act: 'aging' });
      var pb = FB.partyBook().filter(function (x) { return x.ar > 0; }).sort(function (a, b) { return b.ar - a.ar; });
      var arT = pb.reduce(function (a, x) { return a + x.ar; }, 0);
      items.push({ lab: '前三大客户集中度', val: arT ? U.pct(pb.slice(0, 3).reduce(function (a, x) { return a + x.ar; }, 0) / arT, 1) : '—', sub: pb.length + ' 户有余额 · 最大 ' + (pb[0] ? pb[0].name : '—'), act: 'parties' });
    } else {
      var pM = FB.turnover('payable', m, m), pQ = FB.turnover('payable', q.from, q.to), pY = FB.turnover('payable', y.from, y.to);
      items.push({ lab: 'DPO 应付周转天数', val: (pM.ratio == null ? '—' : pM.ratio + ' 天'), sub: '本季 ' + (pQ.ratio == null ? '—' : pQ.ratio + ' 天') + ' · 本年 ' + (pY.ratio == null ? '—' : pY.ratio + ' 天'), act: 'payplan' });
      var dO = FB.dueOpenInMonth('payable', m);
      items.push({ lab: '本月到期未付', val: moneyFmt(dO.amount), sub: dO.count + ' 笔 · 逾期 ' + dO.overdueCount + ' 笔', act: 'payplan' });
      var dd2 = FB.dueDistribution('payable', m);
      items.push({ lab: '未来 30 天将到期', val: moneyFmt(dd2.d30), sub: '已逾期 ' + moneyFmt(dd2.past) + ' · 未结清 ' + dd2.count + ' 笔', act: 'payplan' });
      var apT = FB.balanceOf('payable', m);
      var cash = FB.balanceOf('fund', m);
      var cov = apT > 0 ? cash / apT : null;
      items.push({ lab: '货币资金覆盖应付', val: cov == null ? '—' : U.num(cov, 2) + ' 倍', sub: '现金 ' + moneyFmt(cash) + ' / 应付 ' + moneyFmt(apT), act: 'payplan' });
    }
    return '<div class="mini-stats">' + items.map(function (x) {
      return '<button class="mini" data-act="' + x.act + '"><span class="mini-lab">' + esc(x.lab) + '</span>' +
        '<b class="mini-val">' + x.val + '</b><span class="mini-sub">' + esc(x.sub) + '</span></button>';
    }).join('') + '</div>';
  }

  function moduleHTML() {
    var k = ST.mod, M = MOD[k];
    var kpis = FB.kpi(k, ST.month);
    var h = '<div class="kpis">' + kpis.map(kpiHTML).join('') + '</div>';
    h += stmtBandHTML(k);
    h += dupHintHTML(k);
    h += accountTableHTML(k);
    h += vatStripHTML(k);
    h += taxStripHTML(k);
    h += transitStripHTML(k);
    h += miniStatsHTML(k);
    h += '<div class="panels">' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(M.trendTitle) + '</h2>' +
      '<p class="card-sub">' + esc(M.trendSub) + '</p></div>' + trendSeg() + '</div>' +
      '<div class="chart-wrap"><div class="chart-slot" data-chart="chartTrend" role="img" aria-label="月度趋势图"></div></div></section>' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(M.structTitle) + '</h2>' +
      '<p class="card-sub">' + esc(M.structSub) + '</p></div><span class="tag">' + (M.trendMode === 'budget' ? '执行率' : '结构') + '</span></div>' +
      '<div class="chart-wrap"><div class="chart-slot" data-chart="chartStruct" role="img" aria-label="结构占比图"></div></div></section>' +
      '</div>';
    h += '<section class="card table-card" id="tableCard">' + tableHTML() + '</section>';
    return h;
  }

  // 金额输入：支持「1,200」「12.5万」「3千」「1.2亿」，省得数零
  /* 金额算式：只认数字、小数点、+ - * / ( ) 和空格。
     自己写递归下降，不用 eval —— 输入框里的东西不配执行代码。 */
  function calcExpr(t) {
    if (!t || !/^[\d.+\-*/()\s]+$/.test(t)) return null;
    if (!/[+*/]/.test(t) && !/\d\s*-\s*\d/.test(t)) return null;   // 纯数字/纯负数不当算式
    var i = 0;
    function skip() { while (t.charAt(i) === ' ') i++; }
    function num() {
      skip();
      var st = i;
      while (/[\d.]/.test(t.charAt(i))) i++;
      var x = parseFloat(t.slice(st, i));
      if (!isFinite(x)) throw 0;
      return x;
    }
    function factor() {
      skip();
      var c = t.charAt(i);
      if (c === '-') { i++; return -factor(); }
      if (c === '+') { i++; return factor(); }
      if (c === '(') {
        i++;
        var v = expr();
        skip();
        if (t.charAt(i) !== ')') throw 0;
        i++;
        return v;
      }
      return num();
    }
    function term() {
      var v = factor();
      for (;;) {
        skip();
        var c = t.charAt(i);
        if (c === '*') { i++; v *= factor(); }
        else if (c === '/') { i++; var d = factor(); if (!d) throw 0; v /= d; }
        else return v;
      }
    }
    function expr() {
      var v = term();
      for (;;) {
        skip();
        var c = t.charAt(i);
        if (c === '+') { i++; v += term(); }
        else if (c === '-') { i++; v -= term(); }
        else return v;
      }
    }
    try {
      var r = expr();
      skip();
      if (i !== t.length || !isFinite(r)) return null;
      return r;
    } catch (e) { return null; }
  }

  function numInput(v) {
    var t = String(v).replace(/[,\s￥¥]/g, '');
    var ex = calcExpr(t);
    if (ex !== null) return Math.round(ex * 100) / 100;
    var m = t.match(/^(-?\d+(?:\.\d+)?)(万|千|亿)?$/);
    if (!m) return +t;
    var n = parseFloat(m[1]);
    var unit = { '万': 10000, '千': 1000, '亿': 100000000 }[m[2]] || 1;
    return Math.round(n * unit * 100) / 100;
  }

  function filteredRows() {
    // 明细表按当前统计月份取数：切换月份即切换明细
    var arr = FB.monthly(ST.mod, ST.month);
    var q = ST.q.trim();
    if (q) {
      // 多关键词用空格分隔 = 同时满足；另外支持「>10000」「<500」这类数值条件
      var terms = q.split(/\s+/).filter(Boolean);
      var fl = FB.fields(ST.mod);
      arr = arr.filter(function (r) {
        return terms.every(function (t) {
          var m = t.match(/^([<>])(=)?\s*(-?\d+(?:\.\d+)?)$/);
          if (m) {
            var th = parseFloat(m[3]);
            return fl.some(function (f) {
              if (f.type !== 'money' && f.type !== 'number' && f.type !== 'percent') return false;
              var v = +r[f.k] || 0;
              return m[1] === '>' ? (m[2] ? v >= th : v > th) : (m[2] ? v <= th : v < th);
            });
          }
          var low = t.toLowerCase();
          return fl.some(function (f) {
            return String(r[f.k] == null ? '' : r[f.k]).toLowerCase().indexOf(low) >= 0;
          });
        });
      });
    }
    var sk = ST.sort.key, dir = ST.sort.dir;
    arr = arr.slice().sort(function (a, b) {
      var f = (FB.fields(ST.mod).filter(function (x) { return x.k === sk; })[0] || {}).type;
      if (sk === 'ageDays') return (FB.ageDays(a, ST.month) - FB.ageDays(b, ST.month)) * dir;
      var va = a[sk], vb = b[sk];
      if (f === 'money' || f === 'number' || f === 'percent') {
        va = +va || 0; vb = +vb || 0;
        return (va - vb) * dir;
      }
      va = String(va == null ? '' : va); vb = String(vb == null ? '' : vb);
      return va.localeCompare(vb, 'zh-CN') * dir;
    });
    return arr;
  }

  // v24：手机卡片只显示这几列，其余折叠（12 个字段全铺开要 320px，一屏只看得下两条）
  var ROW_KEY = { date: 1, title: 1, party: 1, customer: 1, supplier: 1, amount: 1, status: 1 };

  function round2Like(n) { return Math.round((+n || 0) * 100) / 100; }
  // v23：行 HTML 抽成独立函数——分页渲染、分段追加、手机卡片化都用它
  function rowHTML(r, fs) {
    var h = '';
        h += '<tr data-id="' + esc(r.id) + '" class="' + (ST.sel[r.id] ? 'selected' : '') + (ST.hl === r.id ? ' hl' : '') + '">' +
          '<td class="col-check"><input type="checkbox" class="row-check" data-id="' + esc(r.id) + '"' + (ST.sel[r.id] ? ' checked' : '') + '></td>';
        fs.forEach(function (f) {
          h += '<td data-k="' + f.k + '" data-label="' + esc(f.label) + '"' + (ROW_KEY[f.k] ? '' : ' class="minor"') +
            (f.type === 'select' ? '' : ' title="双击编辑"') + '>' + fmtCell(f, r) + '</td>';
        });
        if (ST.mod === 'income' || ST.mod === 'receivable' || ST.mod === 'payable') {
          var og = FB.originOf(r);
          var agAmt90 = round2Like(+r.agentAmt || 0);
          h += '<td class="col-origin" data-label="来源"><span class="origin-tag og-' + og.k + '" title="' +
            (og.k === 'manual' ? '手工录入：月底导对账单时，同客户同月同额会识别为重复，不会两边都算'
              : (og.k === 'open' ? '期初余额带入' : '对账单导入')) + '">' + og.label + '</span>' +
            (agAmt90 > 0.005
              ? '<span class="agent-tag" title="这张单上 ' + moneyFmt(agAmt90) + ' 是别的单位' +
                (ST.mod === 'payable' ? '代付' : '代收') + '的（A 付的是 B 的货款）。点上面「代收代付」看明细">' +
                (ST.mod === 'payable' ? '代付 ' : '代收 ') + (FB.moneyShort ? FB.moneyShort(agAmt90) : moneyFmt(agAmt90)) + '</span>' : '') +
            '</td>';
        }
        h += '<td class="col-act"><div class="row-actions">' +
          '<button class="icon-btn row-more" data-act="rowMore" aria-expanded="false" title="展开全部字段">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 6.5L8 10l4-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
          '<button class="icon-btn" data-act="edit" data-id="' + esc(r.id) + '" title="编辑">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M11.3 2.4l2.3 2.3-8.4 8.4-3 .7.7-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button>' +
          (ST.mod === 'asset' && r.source !== 'disposal'
            ? '<button class="icon-btn" data-act="assetCard" data-id="' + esc(r.id) + '" title="资产卡片：累计折旧、净值、剩余月数">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><rect x="2.5" y="3.5" width="11" height="9" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 6.5h11M5 9.5h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>' : '') +
          (ST.mod === 'asset' && r.source === 'disposal'
            ? '<button class="icon-btn" data-act="undispose" data-id="' + esc(r.assetId) + '" title="撤销这笔处置">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 8a4 4 0 104-4H6.5M6.5 1.5L4.5 4l2 2.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' : '') +
          (ST.mod === 'expense' ? '<button class="icon-btn" data-act="payExp" data-id="' + esc(r.id) + '" title="标记付款并生成资金流出">' +
            '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M2.5 5.5h11v6h-11zM2.5 5.5l5.5-2 5.5 2M5.5 9h2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button>' : '') +
          '<button class="icon-btn" data-act="trace" data-id="' + esc(r.id) + '" title="追溯这张单子的来龙去脉">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="4" cy="8" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="4" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7.2l5-2.4M5.5 8.8l5 2.4" stroke="currentColor" stroke-width="1.3"/></svg></button>' +
          ((ST.mod === 'receivable' || ST.mod === 'payable')
            ? '<button class="icon-btn" data-act="stmt" data-party="' + esc(FB.partyOf(r)) + '" title="导出这家的对账单（截至本月）">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 2.5h5.5L13 6v7.5H4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9 2.5V6h3.5M6 8.5h4M6 11h2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>' : '') +
          ((ST.mod === 'receivable' || ST.mod === 'payable') && (+r.openAmt || 0) > 0.005
            ? /* v89：收钱四件事 —— 收清 / 整户收款 / 结清抹零（核销在后面那个按纽） */
              '<button class="icon-btn" data-act="settleFull" data-id="' + esc(r.id) + '" title="' + (ST.mod === 'payable' ? '付清：这笔欠款一次付完（生成付款单，不动别的单）' : '收清：客户把这张单欠的全付了（生成收款单，不动别的单）') + '">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.2 8.2l1.9 1.9 3.8-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
              '<button class="icon-btn" data-act="settleParty" data-id="' + esc(r.id) + '" title="整户收款：一笔钱冲这家所有未结的单，多出来的记预收">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><rect x="2.5" y="2.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 9.5v3M6.8 11.3L8 12.5l1.2-1.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
              '<button class="icon-btn" data-act="settleFlatDoc" data-id="' + esc(r.id) + '" title="结清抹零：客户少付一点（抹零/取整/现金折扣），差额自动冲平">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 5h10M3 5l2.5-2M3 5l2.5 2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".45"/><circle cx="5" cy="10.5" r="1.3" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="10.5" cy="10.5" r="1.3" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4 13l7-5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>' : '') +
          ((ST.mod === 'receivable' || ST.mod === 'payable') && (+r.openAmt || 0) > 0.005
            ? '<button class="icon-btn" data-act="writeoff" data-id="' + esc(r.id) + '" title="' + (ST.mod === 'payable' ? '这笔不打算付了：核销（不动现金，进营业外收入）' : '这笔收不回来了：核销（不动现金，进营业外支出）') + '">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 4.5h7M3 8h7M3 11.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.5 8l3 3m0-3l-3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>' : '') +
          (ST.mod === 'receivable' && (+r.openAmt || 0) > 0.005
            ? ((+r.transitAmt || 0) > 0.005
              ? '<button class="icon-btn on" data-act="transit" data-id="' + esc(r.id) + '" title="在途 ' + moneyFmt(r.transitAmt) + '：点一下表示已到账">' +
                '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.4 8.2l1.8 1.8 3.4-3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
              : '<button class="icon-btn" data-act="transit" data-id="' + esc(r.id) + '" title="客户说已付、钱还没到：标记在途，先别算逾期">' +
                '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M2.5 5.5h11v6h-11z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 5.5l5.5-2 5.5 2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 8.5h2.5M5.5 10.5h1.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>')
            : '') +
          (ST.mod === 'invoice' && !r.redOf && !r.redone && r.status !== '已作废'
            ? '<button class="icon-btn" data-act="redinv" data-id="' + esc(r.id) + '" title="红冲这张票：生成一张负数票，原票标「已红冲」">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3.5 8h6.5M7.5 4.5L4 8l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 4.5v7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>' : '') +
          '<button class="icon-btn" data-act="dup" data-id="' + esc(r.id) + '" title="复制一行">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 5.5v-2a1 1 0 00-1-1h-6a1 1 0 00-1 1v6a1 1 0 001 1h2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>' +
          '<button class="icon-btn danger" data-act="del" data-id="' + esc(r.id) + '" title="删除">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
          '</div></td></tr>';
    return h;
  }

  function tableHTML() {
    var k = ST.mod;
    // v80：应收 / 应付 / 收入一律以对账单为准，那就得让人一眼看出每张单从哪来
    var hasOrigin = (k === 'income' || k === 'receivable' || k === 'payable');
    var fs = FB.visibleFields(k);
    var rows = filteredRows();
    // v73：选「全部」时封顶 1000 条——万级数据一次性铺进 DOM 会把主线程拖死
    var ALL_CAP = 1000;
    var capped = ST.size === 0 && rows.length > ALL_CAP;
    var per = ST.size > 0 ? ST.size : (capped ? ALL_CAP : (rows.length || 1));
    var pages = Math.max(1, Math.ceil(rows.length / per));
    if (ST.page > pages) ST.page = pages;
    var start = (ST.page - 1) * per;
    var view = rows.slice(start, start + per);
    var allSel = view.length > 0 && view.every(function (r) { return ST.sel[r.id]; });
    var selCount = Object.keys(ST.sel).filter(function (id) { return ST.sel[id]; }).length;

    var h = '<div class="card-head table-head">' +
      '<div class="table-title-wrap"><h2 class="card-title">' + U.mLabel(ST.month) + ' 基础数据明细</h2>' +
      '<span class="live-tag"><span class="live-dot"></span>实时明细</span>' +
      '<p class="card-sub">共 ' + rows.length + ' 条' + (ST.q ? '（已筛选）' : '核心记录') +
      (rows.length > per ? ' · <button class="link-btn" data-act="selAllFiltered">全选这 ' + rows.length + ' 条</button>' : '') + '</p></div>' +
      '<div class="table-tools">' +
      '<div class="search"><svg viewBox="0 0 16 16" width="13" height="13"><circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.2 10.2L14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
      '<input type="search" id="searchInput" placeholder="搜索业务事项、对象、维度…" value="' + esc(ST.q) + '"></div>' +
      '<button class="btn ghost sm" data-act="batch"' + (selCount ? ' data-badge="' + selCount + '"' : '') + '>批量操作</button>' +
      '<button class="btn ghost sm" data-act="copyMonth" title="把上个月的业务清单搬过来，收付状态清零">复制上月</button>' +
      '<button class="btn ghost sm" data-act="exportDetail">导出明细</button>' +
      '</div></div>';

    h += '<div class="table-scroll"><table class="data">' +
      '<caption class="sr-only">' + U.mLabel(ST.month) + ' ' + FB.moduleName(k) + ' 基础数据明细，共 ' + rows.length + ' 条</caption>' +
      '<thead><tr>' +
      '<th class="col-check" scope="col"><input type="checkbox" id="checkAll"' + (allSel ? ' checked' : '') + ' aria-label="全选本页"></th>';
    fs.forEach(function (f) {
      var arrow = ST.sort.key === f.k ? (ST.sort.dir > 0 ? ' ↑' : ' ↓') : '';
      var cw = (FB.settings().colW || {})[ST.mod + '.' + f.k];
      h += '<th scope="col" data-sort="' + f.k + '"' + (cw ? ' style="width:' + cw + 'px"' : (f.width ? ' style="width:' + f.width + '"' : '')) +
        ' class="sortable">' + esc(f.label) + '<span class="arrow">' + arrow + '</span><span class="col-resizer" data-col="' + f.k + '"></span></th>';
    });
    if (hasOrigin) h += '<th class="col-origin" scope="col" title="这张单从哪来：对账单导入 / 期初余额 / 手工录入">来源</th>';
    h += '<th class="col-act" scope="col">操作</th></tr></thead><tbody>';

    if (!view.length) {
      // 区分「本月真的没录」和「搜索没搜到」两种空态
      var emptyMsg = ST.q ? ('没有找到包含「' + esc(ST.q) + '」的记录') : (U.mLabel(ST.month) + ' 还没有录入数据');
      var emptyHint = ST.q ? '换个关键词，或清空搜索看本月全部记录。' : '可以从 Excel 批量导入，也可以从任意一个月复制一份月度数据再来改。';
      /* v167：现金预测的空态不该让人「新增一条数据」—— 这个模块的数是从应收应付推出来的 */
      if (!ST.q && k === 'forecast') {
        emptyMsg = U.mLabel(ST.month) + ' 还没有现金预测';
        emptyHint = '按已知应收应付的到期日推算一次，就能看到未来哪个月现金会紧张。也可以手工填一行。';
      }
      h += '<tr><td colspan="' + (fs.length + 2 + (hasOrigin ? 1 : 0)) + '"><div class="empty">' +
        '<div class="empty-icon">' + (ST.q ? '⌕' : '▤') + '</div><p>' + emptyMsg + '</p>' +
        '<p class="empty-hint">' + emptyHint + '</p>' +
        (ST.q ? '<button class="btn ghost sm" data-act="clearSearch">清空搜索</button>'
              : k === 'forecast'
                ? '<button class="btn primary sm" data-act="forecastCalc">按到期日推算</button>' +
                  '<button class="btn ghost sm" data-act="add">手工填一行</button>'
                : '<button class="btn primary sm" data-act="add">新增第一条数据</button>' +
                '<button class="btn ghost sm" data-act="import">从 Excel 导入</button>' +
                '<button class="btn ghost sm" data-act="copyMonth">复制上月</button>') +
        '</div></td></tr>';
    } else {
      // v23：一次显示很多条时分段追加，先出首屏再补，避免大 innerHTML 卡一下
      var CHUNK = 120;
      var head = view.length > CHUNK ? view.slice(0, CHUNK) : view;
      head.forEach(function (r) { h += rowHTML(r, fs); });
      if (view.length > head.length) {
        ST._chunk = { rows: view.slice(head.length), fs: fs, i: 0, base: head.length, total: view.length };
        h += '<tr class="chunk-sentinel"><td colspan="' + (fs.length + 2) + '">正在显示 ' + head.length + ' / ' + view.length + ' 条…</td></tr>';
      } else {
        ST._chunk = null;
      }
    }
    h += '</tbody>';
    // P1-1：合计行（金额类字段求和）
    var moneyKeys = fs.filter(function (f) { return f.type === 'money' || f.type === 'number'; }).map(function (f) { return f.k; });
    if (view.length && moneyKeys.length) {
      var sums = {};
      moneyKeys.forEach(function (key) {
        sums[key] = rows.reduce(function (a, r) { return a + (typeof r[key] === 'number' ? r[key] : 0); }, 0);
      });
      h += '<tfoot><tr><td class="col-check"></td>';
      fs.forEach(function (f, i) {
        if (i === 0) { h += '<td class="foot-label">合计</td>'; return; }
        if (sums.hasOwnProperty(f.k)) h += '<td class="foot-num" data-label="' + esc(f.label) + '">' + moneyFmt(sums[f.k]) + '</td>';
        else h += '<td></td>';
      });
      h += '<td class="col-act"></td></tr></tfoot>';
    }
    h += '</table></div>';

    var sizeOpts = PAGE_SIZES.map(function (n) {
      return '<option value="' + n + '"' + (n === ST.size ? ' selected' : '') + '>' + (n ? n + ' 条/页' : '全部') + '</option>';
    }).join('');
    h += '<div class="pager"><div class="pager-info">第 ' + (rows.length ? start + 1 : 0) + '–' + (start + view.length) + ' 条，共 ' + rows.length + ' 条' +
      (capped ? ' · <b class="pg-cap">「全部」按每页 ' + ALL_CAP + ' 条分页</b>（数据太多一次铺完会卡），全量请用「导出明细」' : '') +
      ' · <label class="pg-size-wrap">每页<select class="pg-size" id="pageSize" aria-label="每页显示条数">' + sizeOpts + '</select></label></div>' +
      '<div class="pager-btns">' +
      '<button class="pg" data-act="page-prev"' + (ST.page <= 1 ? ' disabled' : '') + '>上一页</button>';
    var from = Math.max(1, ST.page - 2), to = Math.min(pages, from + 4);
    from = Math.max(1, to - 4);
    for (var i = from; i <= to; i++) h += '<button class="pg' + (i === ST.page ? ' on' : '') + '" data-act="page-go" data-page="' + i + '">' + i + '</button>';
    h += '<button class="pg" data-act="page-next"' + (ST.page >= pages ? ' disabled' : '') + '>下一页</button>' +
      '</div></div>';
    return h;
  }

  function refreshTable() {
    var card = $('#tableCard');
    if (!card) return;
    card.innerHTML = tableHTML();
    bindTable();
  }
