  /* ---------------- v265：辅助核算（往来 / 部门 / 项目） ----------------
     v256 起凭证行可带 aux（adjust 手工填，业务凭证经 vlAutoAux 自动带客户/部门），
     数据层 FB.auxLedger(month) 早就算好了，但导航里一直找不到入口 —— 这里补上一张表。 */
  function openAuxLedger() {
    var m = ST.month || FB.latestMonth();
    var al;
    try { al = FB.auxLedger(m) || {}; } catch (e) { toast('取辅助核算失败：' + (e && e.message || e), 'err'); return; }
    var nm = {};
    try {
      (FB.voucherAccounts() || []).forEach(function (a) { nm[a.code] = a.name; });
    } catch (e2) { }

    function section(dim, title, colHead, hint) {
      var by = al[dim] || {};
      var keys = Object.keys(by).sort();
      if (!keys.length) {
        return '<div class="ag-sec"><div class="ag-title">' + esc(title) + '</div>' +
          '<div class="rpt-note-s">' + hint + '</div></div>';
      }
      var rows = '';
      keys.forEach(function (k) {
        var accts = by[k] || {};
        var codes = Object.keys(accts).sort();
        if (!codes.length) return;
        codes.forEach(function (c, i) {
          var e = accts[c] || {};
          var dr = +e.dr || 0, cr = +e.cr || 0;
          rows += '<tr>' +
            (i === 0 ? '<td rowspan="' + codes.length + '"><b>' + esc(k) + '</b></td>' : '') +
            '<td>' + esc((c + ' ' + (nm[c] || '')).trim()) + '</td>' +
            '<td class="num">' + (dr ? moneyFmt(dr) : '—') + '</td>' +
            '<td class="num">' + (cr ? moneyFmt(cr) : '—') + '</td>' +
            '<td class="num">' + moneyFmt(dr - cr) + '</td></tr>';
        });
      });
      return '<div class="ag-sec"><div class="ag-title">' + esc(title) + ' · ' + keys.length + ' 个</div>' +
        '<div class="preview-table"><table><thead><tr><th>' + esc(colHead) + '</th><th>科目</th>' +
        '<th class="num">借方</th><th class="num">贷方</th><th class="num">余额（借−贷）</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div></div>';
    }

    modal({
      eyebrow: '复式凭证 · 辅助核算',
      title: '辅助核算汇总 · ' + U.mLabel(m),
      sub: '按往来单位 / 部门 / 项目 看每个月（截至所选月）的累计发生额 —— 截至 ' + m + '，不含年结分录',
      size: 'wide',
      body:
        '<div class="rpt-note-s">数据来自凭证行上的辅助核算：<b>业务凭证</b>自动带（收入/应收/收款/应付/资金带往来单位，费用/工资/成本/资产带部门）；' +
        '<b>调整凭证</b>的每一行可以手填往来 / 部门 / 项目。辅助核算不影响金额，只决定这一行算到哪个往来/部门/项目名下。</div>' +
        section('party', '往来单位（客户 / 供应商）', '往来单位',
          '还没有带往来单位的凭证行。') +
        section('dept', '部门', '部门',
          '还没有带部门的凭证行。') +
        section('project', '项目', '项目',
          '还没有带项目的凭证行（项目要在调整凭证里手工填）。') +
        '<div class="rpt-note-s">注：这张表是累计数 —— 「余额（借−贷）」是截至 ' + esc(m) + ' 的累计借减贷，' +
        '不是该往来/部门的对账单未结余额（未结余额看「应收应付对账表」）。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  /* ---------------- v265：增值税申报表（一般纳税人主表 / 小规模申报表） ----------------
     v264 加了数据层 FB.vatReturn(month)，但界面只有旧版「申报底稿」（vatSummary 汇总 + Excel），
     申报表主表的栏次（1/5/6/11/12 13 17 18 19 20 24 25 26 27 30）一直看不到。 */
  function openVatReturn() {
    var m = ST.month || FB.latestMonth();
    if (typeof FB.vatReturn !== 'function') { toast('这个版本没有增值税申报表', 'warn'); return; }
    var r;
    try { r = FB.vatReturn(m); } catch (e) { toast('取申报表失败：' + (e && e.message || e), 'err'); return; }
    if (!r) { toast('本月没有申报表数据（先录发票）', 'warn'); return; }

    function num(n) { return moneyFmt(+n || 0); }
    function row(no, label, val, cls) {
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + no + '</td><td>' + esc(label) + '</td>' +
        '<td class="num">' + num(val) + '</td></tr>';
    }
    var body = '';
    if (r.kind === 'small') {
      body =
        '<div class="rpt-note-s">当前是<b>小规模纳税人</b>申报口径（征收率 ' + (Math.round((+r.levy || 0) * 10000) / 100) + '%）。' +
        '纳税身份在「真实经营」页改。</div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>栏次</th><th>项目</th><th class="num">金额</th></tr></thead><tbody>' +
        row('1', '应征增值税不含税销售额', r.sales) +
        row('2', '应税销售额（按征收率）', r.taxableSales) +
        row('3', '应纳税额（按征收率）', r.levySales) +
        row('4', '本期应纳税额', r.due, 'rpt-total') +
        row('5', '本期免税额', r.exemptAmount, 'rpt-aux') +
        row('6', '本期已缴', r.paid) +
        row('7', '本期应缴 / 未缴', r.unpaid, 'rpt-total') +
        '</tbody></table></div>' +
        '<div class="rpt-note-s">' + esc(r.note || '') + '（销项票 ' + r.outCnt + ' 张，进项票 ' + r.inCnt + ' 张）</div>';
    } else {
      body =
        '<div class="rpt-note-s">当前是<b>一般纳税人</b>申报口径（增值税税率 ' + (Math.round((+r.levy || 0) * 10000) / 100) + '%），栏次按增值税纳税申报表主表（一般纳税人适用）编号。</div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>栏次</th><th>项目</th><th class="num">金额</th></tr></thead><tbody>' +
        row('1', '按适用税率计税销售额', r.line1) +
        row('5', '免税销售额', r.line5) +
        row('6', '出口免抵退税销售额', r.line6) +
        row('11', '销项税额', r.line11) +
        row('12', '进项税额（已认证可抵）', r.line12) +
        row('13', '进项税额转出', r.line13) +
        row('17', '应抵扣税额合计（12−13+14）', r.line17) +
        row('18', '实际抵扣税额', r.line18) +
        row('19', '应纳税额（11−18）', r.line19) +
        row('20', '期末留抵税额', r.line20) +
        row('24', '应纳税额合计', r.line24, 'rpt-total') +
        row('25', '期初未缴税额', r.line25) +
        row('26', '本期已缴税额', r.line26) +
        row('27', '本期应缴税额', r.line27, 'rpt-total') +
        row('30', '本期留抵税额（结转下期）', r.line30) +
        row('—', '待认证进项税额（不可抵）', r.inPending, 'rpt-aux') +
        '</tbody></table></div>' +
        '<div class="rpt-note-s">' + esc(r.note || '') + '（销项票 ' + r.outCnt + ' 张，进项票 ' + r.inCnt + ' 张）</div>';
    }
    modal({
      eyebrow: '税务 · 增值税申报表',
      title: '增值税申报表 · ' + U.mLabel(m),
      sub: '按本月发票台账与已认证进项算出的申报数，不含优惠政策与进项转出的特殊情形',
      size: 'wide',
      body: body +
        '<div class="rpt-note-s">这只是按账面发票算出的申报数，不是电子税务局申报系统；申报前请与发票台账 / 认证记录核对。' +
        '附加税费、企业所得税看「税单」页。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }
