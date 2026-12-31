  /* ---------------- v68：客户账期 ---------------- */
  function openCustTerms() {
    var m = ST.month;
    var ob, terms;
    try { ob = FB.openBook('receivable', m) || []; terms = FB.custTermsAll(); } catch (e) { toast('取账期失败：' + e.message, 'err'); return; }
    var seen = {}, names = [];
    ob.forEach(function (r) { var p = String(r.party || '').trim(); if (!p) return; if (!seen[p]) { seen[p] = 1; names.push(p); } });
    Object.keys(terms).forEach(function (p) { if (!seen[p]) { seen[p] = 1; names.push(p); } });
    names.sort();
    var rows = names.map(function (p) {
      var t = terms[p];
      return '<tr><td>' + esc(p) + '</td>' +
        '<td><input class="inp ct-term" data-party="' + esc(p) + '" type="number" min="0" max="365" step="1" value="' + (t == null ? '' : t) + '" placeholder="不设" style="width:110px"></td>' +
        '<td class="dim ct-hint">' + (t == null ? '只按应收单上的到期日排' : ('到期日 = 对账期末 + ' + t + ' 天')) + '</td></tr>';
    }).join('');
    var body = (names.length ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>账期（天）</th><th>怎么用</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
        '<div class="adv-note">现在没有未收的应收单，也没设过客户账期。等有应收了再回来设。</div>') +
      '<div class="rpt-note-s">账期只用来<b>算到期日</b>：导入月度对账单时，应收的到期日 = 对账期末日 + 账期天数（对账单里填了「账期天数」就以它为准，并记到这里）。留空 = 不设账期，这笔按开单日算账龄，逾期天数是估的。<br>' +
      '嫌一家家填麻烦：在下面填个天数，点<b>「全部填」</b>一次刷满（这个天数会记住，下次打开就是它），再挑几家改成别的，改完点「保存账期」。</div>';
    var mk = modal({
      eyebrow: '应收', title: '客户账期',
      sub: '给客户设账期，逾期天数才算得准',
      size: 'wide', body: body,
      footer: '<label class="term-fill" title="批量填用几天，会记住">按 ' +
          '<input class="inp sm" id="ctTermFillN" type="number" min="0" max="365" step="1" value="' + termFillDefault() + '" style="width:64px"> 天' +
        '</label>' +
        (names.length ? '<button class="btn ghost" id="ctTermFill">全部填</button>' : '') +
        '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="ctSave">保存账期</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('.ct-term'), function (inp) {
      inp.addEventListener('input', function () {
        var td = inp.parentNode ? inp.parentNode.nextElementSibling : null;
        if (!td) return;
        var v = String(inp.value || '').trim();
        td.textContent = v === '' ? '只按应收单上的到期日排' : ('到期日 = 对账期末 + ' + v + ' 天');
      });
    });
    var fillBtn = mk.querySelector('#ctTermFill');
    var fillN = mk.querySelector('#ctTermFillN');
    if (fillBtn) fillBtn.addEventListener('click', function () {
      var raw = String((fillN && fillN.value) || '').trim();
      var d = raw === '' ? NaN : Math.round(+raw);
      if (isNaN(d) || d < 0 || d > 365) {
        toast('批量填的天数要写 0–365 的整数', 'err');
        if (fillN) { try { fillN.focus(); } catch (e) { } }
        return;
      }
      var all = mk.querySelectorAll('.ct-term'), chg = 0;
      Array.prototype.forEach.call(all, function (inp) {
        if (String(inp.value || '').trim() !== String(d)) chg++;
        inp.value = String(d);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      });
      termFillSave(d);
      toast(chg ? ('已把 ' + all.length + ' 家全部填成 ' + d + ' 天，可以再逐家改，改完点「保存账期」')
        : ('全部已经是 ' + d + ' 天了，改完点「保存账期」'), chg ? 'ok' : '');
    });
    var saveBtn = mk.querySelector('#ctSave');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var n = 0, bad = 0;
      Array.prototype.forEach.call(mk.querySelectorAll('.ct-term'), function (inp) {
        var p = inp.getAttribute('data-party');
        var raw = String(inp.value || '').trim();
        var nv = raw === '' ? null : +raw;
        if (raw !== '' && (isNaN(nv) || nv < 0 || nv > 365)) { bad++; return; }
        var old = terms[p] == null ? null : terms[p];
        if (nv !== old && FB.setCustTerm(p, nv)) n++;
      });
      if (bad) toast(bad + ' 个账期填得不对（0–365 天的整数），这几个没保存', 'err');
      else toast(n ? ('已保存 ' + n + ' 个客户账期') : '账期没有变化', n ? 'ok' : '');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v68：未付费用转应付 ---------------- */
  function openExpToPay() {
    var m = ST.month, pv;
    try { pv = FB.expenseToPayable(m, { dry: true }); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var body = '';
    if (!pv.count) {
      body = '<div class="adv-note">本月没有「记了费用、钱还没付」的单子。<br>' +
        '费用单里填了「实际付款」的，说明钱已经付了；没填或填得比金额少的，才会出现在这里。</div>';
    } else {
      body = '<div class="rpt-note-s">下面这些费用已经记进本月损益，但钱还没付（或只付了一部分）。' +
        '生成应付单以后，「该付名单」能看到它们，资产负债表和间接法现金流量表也才对得上。</div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>日期</th><th>费用</th><th>对方</th><th class="num">未付金额</th></tr></thead><tbody>' +
        pv.list.map(function (x) {
          return '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.title || '') + '</td><td>' + esc(x.party || '—') + '</td><td class="num">' + moneyFmt(x.amount) + '</td></tr>';
        }).join('') +
        '</tbody><tfoot><tr><td colspan="3">合计 ' + pv.count + ' 笔</td><td class="num">' + moneyFmt(pv.amount) + '</td></tr></tfoot></table></div>';
    }
    var mk = modal({
      eyebrow: '费用', title: '未付费用转应付',
      sub: m + ' · 把「记了没付」的费用补成应付单',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (pv.count ? '<button class="btn primary" id="eptGo">生成 ' + pv.count + ' 张应付（' + moneyFmt(pv.amount) + '）</button>' : '')
    });
    var goBtn = mk.querySelector('#eptGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var r;
      try { r = FB.expenseToPayable(m); } catch (e) { toast('生成失败：' + e.message, 'err'); return; }
      if (!r.count) { toast('没有可生成的费用', 'info'); }
      else toast('已生成 ' + r.count + ' 张应付，共 ' + moneyFmt(r.amount), 'ok');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v68：附加税税单一键生成 ---------------- */
  function openGenSurtax() {
    var m = ST.month, vs;
    try { vs = FB.vatSummary(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!vs.hasInvoice) { toast('本月还没有发票记录，算不出附加税', 'info'); return; }
    var body = '<div class="preview-table"><table class="rpt"><tbody>' +
      '<tr><td>本月应交增值税</td><td class="num">' + moneyFmt(Math.max(0, vs.payable)) + '</td></tr>' +
      '<tr><td>附加税费率</td><td class="num">' + Math.round(vs.surtaxRate * 100) + '%（城建税 7% + 教育费附加 3% + 地方教育附加 2%）</td></tr>' +
      '<tr><td><b>应计提附加税费</b></td><td class="num"><b>' + moneyFmt(vs.surtax) + '</b></td></tr>' +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">生成的是<b>一张待缴税单</b>（税务模块里），金额按应交增值税计提。' +
      '实际申报时如果增值税变了，改了增值税那张税单，这里再生成一张补差就行 —— 重复生成不会自动去重，看清楚再点。</div>';
    var mk = modal({
      eyebrow: '税务', title: '生成附加税税单',
      sub: m + ' · 按应交增值税计提',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (vs.surtax > 0.005 ? '<button class="btn primary" id="gsGo">生成 ' + moneyFmt(vs.surtax) + ' 的附加税单</button>' : '')
    });
    var goBtn = mk.querySelector('#gsGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      try {
        FB.addRecord('tax', {
          date: m + '-28', title: U.mLabel(m) + '附加税费',
          dim: '附加税费', taxType: '附加税费',
          amount: vs.surtax, taxAmt: vs.surtax, paid: 0,
          status: '待缴纳', taxRate: vs.surtaxRate,
          note: '按应交增值税 ' + vs.payable + ' × ' + Math.round(vs.surtaxRate * 100) + '% 计提'
        });
        toast('已生成附加税税单 ' + moneyFmt(vs.surtax), 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v94：不开票收入的销项 ---------------- */
  /* 开之前先看清「会多出多少税」：逐月列出基数、新增销项、应交从多少变成多少。
     税率不明的那部分单列一行金额、税额记 0 —— 不猜、也不偷偷按 13% 算。 */
  function openNoBill() {
    var m = ST.month, imp;
    try { imp = FB.vatNoBillImpact(m.slice(0, 4) + '-01', m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var on = !!imp.on;
    var rows = imp.months.length
      ? imp.months.map(function (x) {
        return '<tr><td>' + U.mLabel(x.month) + '</td><td class="num">' + moneyFmt(x.base) + '</td>' +
          '<td class="num' + (x.pendingBase > 0.005 ? ' warn-cell' : '') + '">' + (x.pendingBase > 0.005 ? moneyFmt(x.pendingBase) : '—') + '</td>' +
          '<td class="num"><b>' + moneyFmt(x.tax) + '</b></td>' +
          '<td class="num dim">' + moneyFmt(x.payableBefore) + ' → ' + moneyFmt(x.payableAfter) + '</td></tr>';
      }).join('')
      : '<tr><td colspan="5" class="dim" style="text-align:center;padding:14px">这段时间没有不开票收入，不用管</td></tr>';
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">不开票收入</div><div class="rc-v">' + moneyFmt(imp.base) + '</div><div class="rc-s">' + U.mLabel(imp.from) + ' 起</div></div>' +
      '<div class="rc-cell"><div class="rc-k">会多出销项</div><div class="rc-v">' + moneyFmt(imp.tax) + '</div><div class="rc-s">附加税再加 ' + moneyFmt(imp.surtaxDelta) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">税率待定</div><div class="rc-v">' + moneyFmt(imp.pendingBase) + '</div><div class="rc-s">' + (imp.rateMissing ? '这些还没算，先去填税率' : '都填好了') + '</div></div>' +
      '</div>' +
      '<div class="preview-table" style="margin-top:12px"><table class="rpt">' +
      '<thead><tr><th>月份</th><th class="num">不开票收入</th><th class="num">其中税率待定</th><th class="num">新增销项</th><th class="num">应交（前 → 后）</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div class="rpt-note-s"><b>什么时候该开：</b>一般纳税人有不开票收入（现金收款、个人客户不要票）就要开 —— 按税法，不开票不等于不交税。' +
      '小规模纳税人季度销售额没超免征额、或者本来就是核定征收的，<b>不要开</b>。<br>' +
      '<b>开了会变什么：</b>只影响「增值税申报口径」里的销项和应交，不改进项、不动发票模块、不动任何单据；' +
      '附加税费跟着应交增值税一起变。<b>随时可以关</b>，关掉数字立刻回到没开的样子。<br>' +
      '<b>怎么算的：</b>单据标了「不开票」、或客户档案里整户标了不开票的收入，' +
      '扣掉已经开出去的那部分（单据上的「已开票」），剩多少按该户税率算销项。税率不猜 —— 没填的只统计、不计税。</div>';
    var mk = modal({
      eyebrow: '税务', title: on ? '不开票收入 · 调整' : '不开票收入要不要计销项',
      sub: on ? '当前：已计入销项' : '当前：没计，申报口径里少一块',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" data-rate>填客户税率</button>' +
        (imp.rateMissing && !on
          ? '<button class="btn" data-go disabled title="先把税率填了">税率没填完，先填</button>'
          : '<button class="btn ' + (on ? '' : 'primary') + '" data-go>' + (on ? '关掉（不计销项）' : '开启（计入销项）') + '</button>')
    });
    if (!mk) return;
    var rb = mk.querySelector('[data-rate]');
    if (rb) rb.addEventListener('click', function () { closeModal(mk); openNoBillRate(); });
    var go = mk.querySelector('[data-go]');
    if (go) go.addEventListener('click', function () {
      try {
        FB.setNoBillOn(!on);
        toast(on ? '已关闭：不开票收入不再计销项' : '已开启：不开票收入按客户税率计销项', 'ok');
      } catch (e) { toast('操作失败：' + e.message, 'err'); return; }
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* 逐户填税率。名单来自「这个月有不开票收入、但没税率」的客户，填一个算一个。 */
  function openNoBillRate() {
    var m = ST.month, nb;
    try { nb = FB.noBillIncomeOf(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var map = FB.noBillRateMap ? FB.noBillRateMap() : {};
    var defRaw = (FB.db.settings && FB.db.settings.noBillRateDefault) || '';
    var parties = nb.parties || [];
    var body = '<div class="rpt-note-s">填的是<b>这一户不开票收入的税率</b>（不含税金额 × 税率 = 销项）。' +
      '可以不填 —— 不填就不计税，界面上会一直提示「税率待定」。填「免税」「不征税」也行。</div>' +
      '<div class="preview-table" style="margin-top:10px"><table class="rpt">' +
      '<thead><tr><th>客户</th><th class="num">本月不开票收入</th><th>税率</th><th class="num">算出来销项</th></tr></thead><tbody>' +
      (parties.length ? parties.map(function (p, i) {
        var cur = map[p.party] != null ? map[p.party] : '';
        return '<tr><td>' + esc(p.party) + '</td><td class="num">' + moneyFmt(p.base) + '</td>' +
          '<td><input class="inp rate-inp" data-i="' + i + '" data-party="' + esc(p.party) + '" value="' + esc(cur) + '" placeholder="如 6% / 3% / 免税" style="width:120px"></td>' +
          '<td class="num" data-out="' + i + '">' + (p.kind === 'pending' ? '<span class="dim">待定</span>' : moneyFmt(p.tax)) + '</td></tr>';
      }).join('') : '<tr><td colspan="4" class="dim" style="text-align:center;padding:14px">本月没有不开票收入</td></tr>') +
      '</tbody></table></div>' +
      '<div class="field" style="margin-top:12px"><label>兜底税率（哪户都没填时用，留空＝不猜）</label>' +
      '<input class="inp" id="nbrDef" value="' + esc(defRaw) + '" placeholder="如 3%"></div>';
    var mk = modal({
      eyebrow: '税务', title: '不开票收入 · 客户税率',
      sub: U.mLabel(m) + ' · 按客户记，填一次以后都认',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" data-save>保存</button>'
    });
    if (!mk) return;
    var sv = mk.querySelector('[data-save]');
    if (sv) sv.addEventListener('click', function () {
      var n = 0, bad = [];
      mk.querySelectorAll('.rate-inp').forEach(function (inp) {
        var r = FB.setNoBillRate(inp.getAttribute('data-party'), inp.value);
        if (r.ok) n++; else bad.push(r.msg || '保存失败');
      });
      var df = mk.querySelector('#nbrDef');
      if (df) {
        var t = String(df.value || '').trim();
        if (t !== defRaw) {
          var rd = FB.setNoBillRateDefault(t);
          if (!rd.ok) bad.push(rd.msg || '兜底税率保存失败');
        }
      }
      toast(bad.length ? bad[0] : ('已保存 ' + n + ' 户税率'), bad.length ? 'err' : 'ok');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* v71：生成增值税税单。以前只算不入账，发票页写「应交」、报表里是 0。 */
  function openGenVat() {
    var m = ST.month, vs;
    try { vs = FB.vatSummary(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!vs.hasInvoice) { toast('本月还没有发票记录，算不出应交增值税', 'info'); return; }
    var body = '<div class="preview-table"><table class="rpt"><tbody>' +
      '<tr><td>销项税额（销项票合计）</td><td class="num">' + moneyFmt(vs.outTax) + '</td></tr>' +
      '<tr><td>可抵扣进项（已认证）</td><td class="num">' + moneyFmt(vs.inTax) + '</td></tr>' +
      (vs.inPending > 0.005 ? '<tr><td class="dim">其中待认证、还没抵</td><td class="num dim">' + moneyFmt(vs.inPending) + '</td></tr>' : '') +
      '<tr><td><b>本月应交增值税</b></td><td class="num"><b>' + moneyFmt(Math.max(0, vs.payable)) + '</b></td></tr>' +
      '<tr><td>已经入账的</td><td class="num">' + moneyFmt(vs.booked) + '</td></tr>' +
      '<tr><td><b>这次要入账</b></td><td class="num"><b>' + moneyFmt(vs.unbooked) + '</b></td></tr>' +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">生成的是一张<b>待缴税单</b>（税务模块里，状态「待缴纳」），只记「欠税务局多少」，' +
      '不动应收应付、也不进利润表（增值税是价外税）。已经入账的部分会自动扣掉，重复点不会重复生成；' +
      '实际缴纳时去税务模块把「已缴纳」填上，这张税单就从「欠税」里消失了。</div>';
    var mk = modal({
      eyebrow: '税务', title: '生成增值税税单',
      sub: U.mLabel(m) + ' · 销项 − 可抵进项',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (vs.unbooked > 0.005 ? '<button class="btn primary" id="gvGo">入账 ' + moneyFmt(vs.unbooked) + '</button>' : '')
    });
    var goBtn = mk.querySelector('#gvGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var r;
      try { r = FB.genVatTax(m); } catch (e) { toast('生成失败：' + e.message, 'err'); return; }
      if (!r.ok) { toast('没有需要入账的增值税（可能已经入过账了）', 'info'); closeModal(mk); return; }
      toast('已生成增值税税单 ' + moneyFmt(r.amount) + '，去「税务管理」可改可缴', 'ok');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* v71：待认证进项清单。基本模式没有「发票认证」模块，这件事原本完全没人提，
     可它直接决定这个月交多少税，过了 360 天还作废。 */
  /* v256：留抵明细 —— 一般纳税人进项大于销项时形成留抵，按月滚存到下月继续抵。 */
  function openVatDetail() {
    var m = ST.month, c;
    try { c = (FB.vatCarry && FB.vatCarry(m)) || { rows: [], creditEnd: 0, month: m }; } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var rows = (c.rows || []).filter(function (r) {
      return Math.abs(r.outTax) > 0.005 || Math.abs(r.inTax) > 0.005 ||
        Math.abs(r.creditIn) > 0.005 || Math.abs(r.creditEnd) > 0.005 || Math.abs(r.inTransferOut) > 0.005;
    });
    var body = rows.length
      ? '<div class="preview-table"><table class="rpt"><thead><tr><th>月份</th><th class="num">销项</th><th class="num">进项（已抵）</th>' +
        '<th class="num">期初留抵</th><th class="num">抵扣后应交</th><th class="num">期末留抵</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><td>' + esc(r.month) + '</td>' +
            '<td class="num">' + moneyFmt(r.outTax) + '</td>' +
            '<td class="num">' + moneyFmt(r.inTax) + (r.inTransferOut > 0.005 ? '<br><i class="dim">含进项转出 ' + moneyFmt(r.inTransferOut) + '</i>' : '') + '</td>' +
            '<td class="num">' + moneyFmt(r.creditIn) + '</td>' +
            '<td class="num strong">' + moneyFmt(r.payable) + '</td>' +
            '<td class="num">' + moneyFmt(r.creditEnd) + '</td></tr>';
        }).join('') +
        '</tbody></table></div>' +
        '<div class="rpt-note-s">期末留抵 <b>' + moneyFmt(c.creditEnd) + '</b>：本月进项没抵完的部分，' +
        '下个月先抵它再算应交。进项转出：进项票把已抵扣却不得抵扣的税额填在「进项转出税额」里，会从进项里减掉。</div>'
      : '<div class="rpt-note-s">还没有需要结转的留抵（销项每月都够抵），不用看。</div>';
    var mk = modal({
      eyebrow: '税务', title: '增值税留抵明细',
      sub: U.mLabel(m) + ' · 逐月销项 / 进项 / 留抵滚存', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    return mk;
  }

  function openCertify() {
    var m = ST.month, cl;
    try { cl = FB.certifyList(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!cl.list.length) {
      toast('本月没有待认证的进项票', 'ok');
      return;
    }
    var rows = cl.list.map(function (x, i) {
      var dl = x.daysLeft;
      var dlTxt = dl == null ? '—' : (dl < 0 ? '已过期 ' + (-dl) + ' 天' : '还剩 ' + dl + ' 天');
      var dlCls = dl == null ? 'dim' : (dl < 0 ? 'bad' : (dl <= 60 ? 'warn' : 'dim'));
      return '<tr>' +
        '<td><label class="cz-pick"><input type="checkbox" class="cz-ck" data-id="' + esc(x.id) + '" data-mod="' + esc(x.mod) + '"' + (dl != null && dl <= 60 ? ' checked' : '') + '></label></td>' +
        '<td>' + esc(x.date) + '</td>' +
        '<td>' + esc(x.party) + (x.no ? '<i class="cz-no">' + esc(x.no) + '</i>' : '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num"><b>' + moneyFmt(x.tax) + '</b></td>' +
        '<td class="' + dlCls + '">' + dlTxt + '</td>' +
        '<td>' + esc(x.src) + '</td></tr>';
    }).join('');
    var body = '<div class="cz-sum"><div><span>待认证进项</span><b>' + cl.list.length + ' 张</b></div>' +
      '<div><span>税额合计</span><b>' + moneyFmt(cl.pending) + '</b></div>' +
      '<div><span>认证后本月最多少交</span><b class="ok">' + moneyFmt(cl.canSave) + '</b></div></div>' +
      '<div class="preview-table"><table class="data"><thead><tr>' +
      '<th></th><th>开票日</th><th>供应商</th><th class="num">票面</th><th class="num">税额</th><th>认证期限</th><th>来源</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="rpt-note-s">进项票要在<b>开票日起 360 天内</b>做认证勾选才能抵扣，过期这张票的税就白交了。' +
      '已经在电子税务局勾选过的，在这里点「标记已认证」就行 —— 标完这张票的税额才进「可抵扣进项」，本月应交增值税会跟着减少。' +
      (cl.expiring ? '<br><b class="warn">有 ' + cl.expiring + ' 张 60 天内到期，先处理这些。</b>' : '') + '</div>';
    var mk = modal({
      eyebrow: '税务', title: '待认证进项',
      sub: U.mLabel(m) + ' · 勾选已认证的票，税额立刻能抵',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="czGo">标记已认证</button>'
    });
    var goBtn = mk.querySelector('#czGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var ids = [];
      mk.querySelectorAll('.cz-ck').forEach(function (el) { if (el.checked) ids.push(el.getAttribute('data-id')); });
      if (!ids.length) { toast('先勾选要标记的票', 'info'); return; }
      var n = 0;
      ids.forEach(function (id) {
        try { if (FB.certifyInvoice(id, true, m)) n++; } catch (e) { /* 单张失败不影响其它 */ }
      });
      toast('已标记 ' + n + ' 张为已认证，本月应交增值税已更新', n ? 'ok' : 'warn');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }
