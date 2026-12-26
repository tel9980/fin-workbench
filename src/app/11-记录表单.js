  /* ---------------- 快捷键面板 ---------------- */
  function openShortcuts() {
    var rows = [
      ['Ctrl / ⌘ + S', '立即保存到本机'],
      ['Ctrl / ⌘ + Z', '撤销上一步（新增 / 编辑 / 删除 / 付款冲销）'],
      ['Ctrl / ⌘ + K', '命令面板：输功能名或记录关键词直接跳'],
      ['Ctrl / ⌘ + M', '选择月份'],
      ['Ctrl / ⌘ + Enter', '在弹窗里直接保存'],
      ['Alt + N', '在当前模块新增一条（连续录入从这里开始）'],
      ['Alt + Enter', '表单里「保存并继续」：上下文留着，只清事项和金额'],
      ['Alt + Q', '记一笔：收入 / 费用 / 收款 / 付款（手机上点右下角加号）'],
      ['?', '打开这个面板'],
      ['Esc', '关闭弹窗 / 侧栏'],
      ['双击表格行', '行内编辑该条记录']
    ];
    var body = '<div class="sc-list">' + rows.map(function (r) {
      return '<div class="sc-row"><kbd>' + esc(r[0]) + '</kbd><span>' + esc(r[1]) + '</span></div>';
    }).join('') + '</div>' +
      '<div class="gd-tip">手机上这些键用不了，直接点界面上的按钮就行。</div>';
    return modal({
      eyebrow: '效率', title: '键盘快捷键', sub: '记住三个就够用：保存、撤销、搜索',
      body: body, footer: '<button class="btn primary" data-close>知道了</button>'
    });
  }

  /* ---------------- 记录表单 ---------------- */
  function toggleSettle() {
    var on = !FB.autoSettle();
    FB.setAutoSettle(on);
    render();
    toast(on ? '已开启自动冲销：新增收款会自动冲减应收' : '已关闭自动冲销：收款不再自动冲减应收', on ? 'ok' : 'warn');
  }

  /* ---------------- 月结向导 ---------------- */
  /* 月份选择器：Ctrl/⌘+M 或点顶部月份也能开，一次跳很远不用连按箭头 */
  function openMonthPicker() {
    var years = {};
    FB.MONTHS.forEach(function (m) { (years[m.slice(0, 4)] = years[m.slice(0, 4)] || []).push(m); });
    var body = Object.keys(years).map(function (y) {
      return '<div class="mp-year"><div class="mp-y">' + y + ' 年</div><div class="mp-grid">' +
        years[y].map(function (m) {
          var n = +m.slice(5, 7);
          return '<button type="button" class="mp-m' + (m === ST.month ? ' on' : '') + '" data-mp="' + m + '">' + n + ' 月</button>';
        }).join('') + '</div></div>';
    }).join('');
    var mask = modal({
      eyebrow: '切换期间', title: '选择月份',
      sub: '共 ' + FB.MONTHS.length + ' 个月（' + FB.MONTHS[0] + ' 起）',
      body: '<div class="mp-wrap">' + body + '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-mp]'), function (b) {
      b.addEventListener('click', function () {
        ST.month = b.getAttribute('data-mp');
        ST.page = 1; ST.sel = {};
        closeModal(mask);
        render();
      });
    });
  }



  // v51：体检开药 —— 能一键做的直接做，要看的打开对应清单
  function ccDo(kind, m, mk) {
    if (kind === 'depreciate') {
      var p = FB.depreciationPending(m);
      if (!p.length) { toast('本月没有待提折旧了', 'ok'); closeModal(mk); openCloseCheck(m); return; }
      var amt = p.reduce(function (a, x) { return a + (+x.amount || 0); }, 0);
      if (!window.confirm('给 ' + p.length + ' 项资产计提本月折旧，合计 ¥' + U.num(amt) + '？\n（只增加折旧费用，不动现金；可 Ctrl+Z 撤销）')) return;
      var r = FB.runDepreciation(m);
      if (r && r.blocked === 'closed') { toast('这个月已关账，先解锁', 'warn'); return; }
      closeModal(mk);
      toast('已计提 ' + ((r.done || []).length) + ' 笔折旧，合计 ¥' + U.num(r.amount || amt) + '（Ctrl+Z 可撤销）', 'ok');
      render(); setTimeout(function () { openCloseCheck(m); }, 120);
      return;
    }
    if (kind === 'dunning') { closeModal(mk); openDunning(m); return; }
    if (kind === 'claim') { closeModal(mk); openClaimAuto(''); return; }
    if (kind === 'backfill') { closeModal(mk); openBackfill(m); return; }
    if (kind === 'pnl') { closeModal(mk); openWizard(m); return; }
    if (kind === 'reconcile') { closeModal(mk); openReconcile(m); return; }
    if (kind === 'budget') { closeModal(mk); openBudgetAlert(m); return; }
    if (kind === 'prev') { closeModal(mk); openWizard(m); return; }
    /* v146：哪边对不上就开哪边的台账 */
    if (kind === 'stmtledger') {
      var side = 'receivable';
      try {
        var hasR = FB.stmtLedger('receivable').some(function (x) {
          return x.month === m && (x.list || []).some(function (p) { return Math.abs(+p.diff || 0) > 0.005; });
        });
        side = hasR ? 'receivable' : 'payable';
      } catch (e) { }
      closeModal(mk);
      openStmtLedger(side);
      return;
    }
    closeModal(mk);
  }

  /* ---------------- v51：催收清单 ---------------- */
  // ===== v52：承诺回款 =====
  // 催收记录里写了「承诺 X 月 X 日还」，这里把这些承诺单独拉一张表：
  // 过了承诺日还没到账的排最前，方便今天就知道该找谁。
  // ===== v53：该催名单 =====
  // 逾期了、还一次没催过，或者催过但老久没动静 —— 这些客户不缺账龄分析，缺的是打一个电话。
  function openChase(month) {
    var m = ST.month;
    var ch, mk;
    try { ch = FB.chaseList(m); } catch (e) { toast('取该催名单失败：' + e.message, 'err'); return; }
    var rows = ch.list.map(function (x) {
      return '<tr class="dun-row ' + (x.level === 'bad' ? 'bad' : '') + '">' +
        '<td>' + esc(x.party) + '</td>' +
        '<td class="num">' + x.maxDays + ' 天</td>' +
        '<td class="num">' + moneyFmt(x.openAmt) + '</td>' +
        '<td>' + (x.rounds ? x.rounds + ' 次' : '<span class="dim">从没催过</span>') + '</td>' +
        '<td>' + (x.lastCollect ? esc(x.lastCollect) : '—') + '</td>' +
        '<td class="cc-td-note">' + esc(x.why) + '</td>' +
        '<td class="col-act">' +
          '<button class="btn sm" data-chchase="' + esc(x.arId) + '">记一次催收</button>' +
          '<button class="btn sm ghost" data-chstmt="' + esc(x.party) + '">对账单</button>' +
          '<button class="btn sm ghost" data-chletter="' + esc(x.party) + '">催款函</button>' +
        '</td></tr>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">该开口催</div><div class="rc-v bad">' + ch.count + ' 家</div><div class="rc-s">' + moneyFmt(ch.amount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">一次都没催过</div><div class="rc-v">' + ch.never + ' 家</div><div class="rc-s">' + moneyFmt(ch.neverAmount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">催过但老久没动静</div><div class="rc-v">' + ch.stale + ' 家</div><div class="rc-s">' + moneyFmt(ch.staleAmount) + '</div></div>' +
    '</div>' +
    (ch.count ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>最久逾期</th><th>还欠</th><th>催过</th><th>上次催收</th><th>为什么该催</th><th style="width:190px">动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">没有该开口催的客户 —— 逾期的要么刚催过，要么还没有逾期。判定口径：逾期 ≥ ' + ch.gapDays + ' 天且一次没催过，或距上次催收已 ≥ ' + ch.gapDays + ' 天。</div>') +
    '<div class="rpt-note-s">判定口径：逾期 ≥ ' + ch.gapDays + ' 天且<b>一次都没催过</b>，或<b>距上次催收 ≥ ' + ch.gapDays + ' 天</b>。参照日 ' + esc(ch.asOf) + '。刚催过的客户不会出现在这里，避免天天被同一批人骚扰。</div>';
    mk = modal({
      eyebrow: '催收',
      title: '该催名单 · ' + U.mLabel(m),
      sub: '逾期够久、却一直没开口的客户：先打电话，再谈账龄',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-chchase]'), function (b) {
      b.addEventListener('click', function () {
        var r = FB.logDunning(b.getAttribute('data-chchase'), { month: ST.month });
        if (r && r.ok) {
          toast('已记一次催收（不动余额）', 'ok');
          closeModal(mk);
          setTimeout(function () { openChase(ST.month); }, 40);
        } else {
          toast((r && r.msg) || '记催收失败', 'err');
        }
      });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-chstmt]'), function (b) {
      b.addEventListener('click', function () { exportStatement('receivable', b.getAttribute('data-chstmt')); });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-chletter]'), function (b) {
      b.addEventListener('click', function () { printDunningLetter(b.getAttribute('data-chletter')); });
    });
  }

  // ===== v54：该付名单 =====
  // 应收那边追着别人要（该催名单）；应付这边反过来 —— 欠着的钱拖久了会被断供、涨价、扣信用。
  // 按供应商聚合，先说「先付谁」：逾期最久 → 快到期 → 金额大的。
  /* v67：收入 × 开票对照 —— 只对照，不回写。应收/收入以对账单为准，开票另做台账。 */
  function openBillCompare() {
    var m = ST.month;
    var b;
    try { b = FB.billVsRevenue(m); } catch (e) { toast('取对照失败：' + e.message, 'err'); return; }
    var rows = b.rows.map(function (o) {
      var cls = Math.abs(o.diff) < 0.005 ? 'ok' : (o.diff > 0 ? 'warn' : 'warn');
      var why = o.noBill ? '这家不开票，收入照常按对账单确认'
        : (Math.abs(o.diff) < 0.005 ? '开票与收入一致'
          : (o.diff > 0 ? '开票比确认收入多 ' + moneyFmt(o.diff) + '（预开票 / 上期收入本期开票）'
            : '还有 ' + moneyFmt(-o.diff) + ' 收入没开票'));
      return '<tr' + (o.noBill ? ' class="nb-row"' : '') + '>' +
        '<td>' + esc(o.party) + '</td>' +
        '<td class="num">' + moneyFmt(o.revAll != null ? o.revAll : o.rev) + '</td>' +
        '<td class="num">' + moneyFmt(o.billOut) + '</td>' +
        '<td class="num ' + (Math.abs(o.diff) < 0.005 || o.noBill ? '' : 'neg') + '">' + (o.diff > 0 ? '+' : '') + moneyFmt(o.diff) + '</td>' +
        '<td class="cc-td-note">' + why + '</td>' +
        '<td><label class="nb-cell"><input type="checkbox" data-nobill="' + esc(o.party) + '"' + (o.noBill ? ' checked' : '') + '> 不开票</label></td>' +
        '<td>' + (Math.abs(o.diff) > 0.005 ? '<button class="btn tiny ghost" data-pair="' + esc(o.party) + '">配票</button>' : '<span class="dim">已对平</span>') + '</td>' +
      '</tr>';
    }).join('');
    // v70：确认收入一律取不含税净额；不开票的收入单列，不和「应开票未开」混在一起
    var revAllIn = b.revAll + b.revNoBillAll;
    var ytd = { rev: 0, out: 0, noBill: 0 };
    try {
      (FB.MONTHS || []).forEach(function (mm) {
        if (mm.slice(0, 4) !== m.slice(0, 4) || mm > m) return;
        var one = FB.billVsRevenue(mm);
        ytd.rev += (one.revAll + one.revNoBillAll); ytd.out += one.outAll; ytd.noBill += one.revNoBillAll;
      });
    } catch (e) { }
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">确认收入（不含税）</div><div class="rc-v">' + moneyFmt(revAllIn) + '</div><div class="rc-s">' +
        (b.hasStmt ? '按月对账单「本期新增」' : '本月还没导对账单') +
        (b.revNoBillAll > 0.005 ? (' · 其中不开票 ' + moneyFmt(b.revNoBillAll) + ' / ' + b.noBillCnt + ' 户') : '') + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">销项票面合计</div><div class="rc-v">' + moneyFmt(b.outAll) + '</div><div class="rc-s">' + b.outCnt + ' 张销项票 · 不含税</div></div>' +
      '<div class="rc-cell"><div class="rc-k">应开票还没开</div><div class="rc-v">' + moneyFmt(b.uninvoiced) + '</div><div class="rc-s">' +
        (ytd.rev > 0.005 ? ('本年累计 收入 ' + moneyFmt(ytd.rev) + ' · 开票 ' + moneyFmt(ytd.out)) : '只算该开票的那部分') + '</div></div>' +
    '</div>' +
    '<div class="rpt-note-s">两边是<b>两套独立台账</b>：应收与收入一律按对账单录入（开不开票都算收入），开票只做票面 / 税额 / 进销项管理，两者<b>互不回写、互不冲销</b>。所以这里的差额不是错误，是「哪些收入开了票、哪些没开」的对照。</div>' +
    (b.rows.length ? ('<div class="preview-table pp-table"><table class="rpt"><thead><tr><th>客户</th><th class="num">对账单新增<br><i class="th-sub">不含税</i></th><th class="num">销项票面<br><i class="th-sub">不含税</i></th><th class="num">差额</th><th>说明</th><th>标记</th><th>配对</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">本月既没有对账单新增、也没有发票记录。先在「月度对账单」里导一行（期初 / 新增 / 已收 / 期末），或在发票页录几张票，这里就有对照了。</div>');
    var mk = modal({
      eyebrow: '发票', title: '收入 × 开票对照 · ' + U.mLabel(m),
      sub: '开票是独立台账，不回写收入；这里只把两边摆在一起看', size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" data-uninv>待开票清单</button>' +
        '<button class="btn" data-vatsheet>导出申报底稿</button>'
    });
    if (mk) {
      // v69：哪家不开票，就在这张表上勾，勾了就不算进「应开票还没开」
      Array.prototype.forEach.call(mk.querySelectorAll('[data-nobill]'), function (cb) {
        cb.addEventListener('change', function () {
          FB.setNoBill(cb.getAttribute('data-nobill'), cb.checked);
          toast(cb.checked ? '已标记「' + cb.getAttribute('data-nobill') + '」不开票' : '已取消不开票标记', 'ok');
          closeModal(mk);
          openBillCompare();
        });
      });
      Array.prototype.forEach.call(mk.querySelectorAll('[data-pair]'), function (bt) {
        bt.addEventListener('click', function () { openPairInvoice(bt.getAttribute('data-pair')); });
      });
      var ub = mk.querySelector('[data-uninv]');
      if (ub) ub.addEventListener('click', function () { closeModal(mk); openUninvoicedList(m); });
      var vb = mk.querySelector('[data-vatsheet]');
      if (vb) vb.addEventListener('click', function () { openVatSheet(); });
    }
    return mk;
  }

  /* v69：采购 × 进项票对照（应付侧的「收入 × 开票对照」）。
     应付以对账单为准，进项票另做台账；这里只把两边摆在一起，不回写任何东西。 */
  function openPayCompare() {
    var m = ST.month, b;
    try { b = FB.billVsPurchase(m); } catch (e) { toast('取对照失败：' + e.message, 'err'); return; }
    var rows = b.rows.map(function (o) {
      var why = Math.abs(o.diff) < 0.005 ? '采购与进项票一致'
        : (o.diff > 0 ? '进项票比采购多 ' + moneyFmt(o.diff) + '（可能含上期采购的票）'
          : '还有 ' + moneyFmt(-o.diff) + ' 采购没收到票');
      if (o.pending > 0.005) why += '；待认证税额 ' + moneyFmt(o.pending);
      return '<tr><td>' + esc(o.party) + '</td>' +
        '<td class="num">' + moneyFmt(o.pay) + '</td>' +
        '<td class="num">' + moneyFmt(o.billIn) + '</td>' +
        '<td class="num' + (Math.abs(o.diff) < 0.005 ? '' : ' neg') + '">' + (o.diff > 0 ? '+' : '') + moneyFmt(o.diff) + '</td>' +
        '<td class="cc-td-note">' + esc(why) + '</td>' +
        '<td><label class="nb-cell"><input type="checkbox" data-nobill="' + esc(o.party) + '"' + (o.noBill ? ' checked' : '') + '> 不开票</label></td></tr>';
    }).join('');
    var payAllIn = b.payAll + b.payNoBillAll;
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">采购（不含税）</div><div class="rc-v">' + moneyFmt(payAllIn) + '</div><div class="rc-s">' +
        (b.hasStmt ? '按月对账单「本期新增」' : '本月还没导应付对账单') +
        (b.payNoBillAll > 0.005 ? (' · 其中不开票 ' + moneyFmt(b.payNoBillAll)) : '') + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">进项票面合计</div><div class="rc-v">' + moneyFmt(b.inAll) + '</div><div class="rc-s">' + b.inCnt + ' 张进项票 · 不含税</div></div>' +
      '<div class="rc-cell"><div class="rc-k">其中待认证</div><div class="rc-v">' + moneyFmt(b.pendingAll) + '</div><div class="rc-s">' +
        (b.pendingAll > 0.005 ? '未认证的进项不能抵，认证后再改状态' : '进项票都已认证') + '</div></div>' +
    '</div>' +
    '<div class="rpt-note-s">应付与费用一律按对账单 / 单据录入，进项票只做票面与抵扣管理，两边<b>互不回写</b>。差额不是错误：正数是先收到票、后确认采购（或含上期采购的票），负数是采购了还没拿到票。</div>' +
    (b.rows.length ? ('<div class="preview-table pp-table"><table class="rpt"><thead><tr><th>供应商</th><th class="num">对账单新增<br><i class="th-sub">不含税</i></th><th class="num">进项票面<br><i class="th-sub">不含税</i></th><th class="num">差额</th><th>说明</th><th>标记</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">本月既没有应付对账单新增、也没有进项票。先在「月度对账单」里导一行，或在发票页录几张进项票，这里就有对照了。</div>');
    var mk2 = modal({
      eyebrow: '应付', title: '采购 × 进项对照 · ' + U.mLabel(m),
      sub: '进项票是独立台账，不回写应付；这里只把两边摆在一起看', size: 'wide',
      body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    if (mk2) {
      Array.prototype.forEach.call(mk2.querySelectorAll('[data-nobill]'), function (cb) {
        cb.addEventListener('change', function () {
          FB.setNoBill(cb.getAttribute('data-nobill'), cb.checked);
          toast(cb.checked ? '已标记「' + cb.getAttribute('data-nobill') + '」不开票（收据 / 白条采购）' : '已取消不开票标记', 'ok');
          closeModal(mk2);
          openPayCompare();
        });
      });
    }
  }

  /* v70：把一张发票挂到具体单据上（只记关联，不改金额、不冲销）。
     用途：跨月开票、一张票对应多笔业务时，能点开看清楚「这张票开的是哪一笔」。 */
  function openPairInvoice(party) {
    var m = ST.month;
    var invs = (FB.records('invoice') || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === m && FB.invoiceDir(r) !== 'in' && r.status !== '已作废';
    });
    var docs = (FB.records('income') || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === m && r.status !== '已作废';
    });
    if (!invs.length) { toast('本月还没有销项票，先录一张', 'info'); return; }
    var iopt = invs.map(function (r) {
      return '<option value="' + esc(r.id) + '">' + esc((r.invoiceNo || '未填票号') + ' · ' + (r.party || '未填客户') + ' · ' + moneyFmt(r.amount || 0) + (r.docRef ? ' · 已配对' : '')) + '</option>';
    }).join('');
    var dopt = '<option value="">（不挂单据）</option>' + docs.map(function (r) {
      return '<option value="' + esc(r.id) + '">' + esc((r.title || r.id) + ' · ' + (r.party || '') + ' · ' + moneyFmt(r.amount || 0)) + '</option>';
    }).join('');
    var mk = modal({
      eyebrow: '发票', title: '配票 · ' + (party || ''), sub: U.mLabel(m) + ' · 只记关联，不动金额',
      body: '<div class="fld"><label>发票</label><select class="inp" id="pairInv">' + iopt + '</select></div>' +
        '<div class="fld"><label>对应单据</label><select class="inp" id="pairDoc">' + dopt + '</select></div>' +
        '<p class="hint-s">跨月开票时，把票挂到它对应的那笔收入上，以后在发票详情里能直接看到。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="pairOk">保存</button>'
    });
    mk.querySelector('#pairOk').addEventListener('click', function () {
      var inv = mk.querySelector('#pairInv').value, doc = mk.querySelector('#pairDoc').value;
      var r = FB.linkInvoice(inv, doc);
      if (!r.ok) { toast(r.msg || '配对失败', 'err'); return; }
      closeModal(mk);
      toast(doc ? '已配对' : '已取消配对', 'ok');
    });
  }

  /* v69：增值税申报底稿（销项明细 / 进项明细 / 申报汇总）。
     会计拿去报税、代账拿去对票，都能直接用。 */
  function openVatSheet() {
    var m = ST.month, v;
    try { v = FB.vatSummary(m); } catch (e) { toast('取税务数据失败：' + e.message, 'err'); return; }
    if (!v.hasInvoice) { toast('本月还没有发票记录，先把销项 / 进项票录进来', 'info'); return; }
    var all = (FB.records('invoice') || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === m && r.status !== '已作废';
    });
    var out = all.filter(function (r) { return FB.invoiceDir(r) === 'out'; });
    var inp = all.filter(function (r) { return FB.invoiceDir(r) === 'in'; });
    var mk = modal({
      eyebrow: '税务', title: '申报底稿 · ' + U.mLabel(m),
      sub: '销项 / 进项明细 + 申报汇总，导成 Excel 直接交给代账或报税', size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div class="rc-cell"><div class="rc-k">销项税额</div><div class="rc-v">' + moneyFmt(v.outTax) + '</div><div class="rc-s">' + v.outCnt + ' 张销项票' + (v.outRed ? ' · 红冲 ' + v.outRed + ' 张' : '') + '</div></div>' +
        '<div class="rc-cell"><div class="rc-k">进项税额</div><div class="rc-v">' + moneyFmt(v.inTax) + '</div><div class="rc-s">' + v.inCnt + ' 张进项票' + (v.inPending > 0.005 ? ' · 待认证 ' + moneyFmt(v.inPending) : '') + '</div></div>' +
        '<div class="rc-cell"><div class="rc-k">应交增值税</div><div class="rc-v">' + moneyFmt(Math.max(0, v.payable)) + '</div><div class="rc-s">附加税费 ' + moneyFmt(v.surtax) + ' · 已缴 ' + moneyFmt(v.paid) + '</div></div>' +
        '</div>' +
        (function () {
          var fp = (FB.vatFilingPeriod && FB.vatFilingPeriod(m)) || null;
          if (!fp) return '';
          var cls = fp.overdue ? 'rpt-warn' : (fp.daysLeft <= 3 ? 'rpt-warn' : 'rpt-note');
          return '<div class="' + cls + '" style="margin:8px 0 0"><b>📅 申报期：</b>' + esc(fp.note) +
            (fp.overdue ? '（滞纳金按每日万分之五计）' : '') + '</div>';
        })() +
        '<div class="rpt-note-s">底稿含四个 sheet：<b>销项明细</b>（每张销项票）、<b>进项明细</b>（含认证状态）、<b>申报汇总</b>（销项 − 进项 = 应交 + 附加）、<b>所得税参考</b>（按账面利润估算）。' +
        '金额一律按不含税票面，红字票按负数计入。数据只读，不改任何单据。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn" data-dl>下载 Excel</button>'
    });
    var btn = mk && mk.querySelector('[data-dl]');
    if (!btn) return;
    btn.addEventListener('click', function () {
      try {
        var X = XL(), wb = X.utils.book_new();
        var head1 = ['日期', '发票号', '客户', '票面金额(不含税)', '税率', '税额', '状态'];
        var a1 = [head1];
        out.forEach(function (r) {
          a1.push([String(r.date || ''), String(r.invoiceNo || ''), String(r.party || ''),
            +r.amount || 0, String(r.taxRate || ''), +r.taxAmt || 0,
            (+r.amount || 0) < 0 ? '红字' : '正常']);
        });
        a1.push(['合计', '', '', v.outBase, '', v.outTax, '']);
        var a2 = [['日期', '发票号', '供应商', '票面金额(不含税)', '税率', '税额', '认证状态']];
        inp.forEach(function (r) {
          a2.push([String(r.date || ''), String(r.invoiceNo || ''), String(r.party || ''),
            +r.amount || 0, String(r.taxRate || ''), +r.taxAmt || 0,
            FB.invoiceVerified ? (FB.invoiceVerified(r) === 'pending' ? '待认证' : '已认证') : String(r.verified || '')]);
        });
        a2.push(['合计', '', '', v.inBase, '', v.inTax, '']);
        var a3 = [['项目', '金额', '说明'],
          ['销项税额', v.outTax, v.outCnt + ' 张销项票'],
          ['进项税额（已认证可抵）', v.inTax, v.inCnt + ' 张'],
          ['待认证进项（本期不可抵）', v.inPending, v.inPending > 0.005 ? '认证后下期抵扣' : '无'],
          ['应交增值税', v.payable, v.payable < 0 ? '进项大于销项，留抵' : '销项 − 进项'],
          ['附加税费（' + Math.round((v.surtaxRate || 0.12) * 100) + '%）', v.surtax, '城建税 + 教育费附加 + 地方教育附加'],
          ['已缴增值税', v.paid, '税务模块登记的实缴'],
          ['还应缴', v.unpaid, v.unpaid > 0.005 ? '记得申报期内缴清' : '已缴清']];
        // v71：所得税参考 —— 按账面利润估算，给季度预缴一个能对得上的数
        var qs = FB.quarterOf ? FB.quarterOf(m) : null;
        var cit = 0, citPct = 25, citRev = 0, citCost = 0, citProfit = 0;
        try {
          var isx = FB.incomeStatement(m);
          citRev = isx.rev; citCost = (isx.cost + isx.expense + isx.payroll + isx.taxSurcharge);
          citProfit = isx.netProfit;
          var rs = FB.rateSettings ? FB.rateSettings() : null;
          if (rs && +rs.citRate > 0) citPct = +rs.citRate;
          cit = Math.max(0, Math.round(citProfit * (citPct / 100) * 100) / 100);
        } catch (e) { }
        var a4 = [['项目', '金额', '说明'],
          ['本月营业收入（不含税）', citRev, '对账单确认口径'],
          ['本月成本费用（不含所得税）', citCost, '成本 + 费用 + 工资 + 附加税费'],
          ['本月利润总额', citProfit, '收入 − 成本费用'],
          ['适用税率', citPct + '%', '在「账套与设置 · 预算与目标 → 税率与口径」里改'],
          ['本月应纳所得税额（估算）', cit, citProfit <= 0 ? '亏损不预缴' : '利润总额 × 税率'],
          ['', '', ''],
          ['说明', '', '按账面利润估算，年度汇算以申报表为准；小型微利企业优惠税率请按当年政策自行调整']];
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a4), '所得税参考');
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a3), '申报汇总');
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a1), '销项明细');
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a2), '进项明细');
        writeXlsx(wb, '申报底稿_' + m + '.xlsx');
        toast('申报底稿已导出', 'ok');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* v69：应付账龄。应收那套弹窗带着坏账计提、账龄迁徙，应付侧不需要那些；
     这里只给五档账龄 + 到期分布 + 逾期清单。 */
  function openPayAging() {
    var m = ST.month, ab, dd, ov;
    try {
      ab = FB.agingBuckets('payable', m);
      dd = FB.dueDistribution('payable', m);
      ov = FB.overdueList ? FB.overdueList('payable', m) : null;
    } catch (e) { toast('取账龄失败：' + e.message, 'err'); return; }
    var maxV = ab.items.reduce(function (a, x) { return Math.max(a, x.amount); }, 1) || 1;
    var bars = ab.items.map(function (b) {
      var w = Math.round(b.amount / maxV * 100);
      return '<div class="ag-row"><span class="ag-lab">' + esc(b.label) + '</span>' +
        '<span class="ag-bar"><i style="width:' + w + '%"></i></span>' +
        '<span class="ag-num">' + moneyFmt(b.amount) + '</span>' +
        '<span class="ag-pct">' + U.pct(b.pct, 1) + ' · ' + b.count + ' 笔</span></div>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">应付未付合计</div><div class="rc-v">' + moneyFmt(ab.total) + '</div><div class="rc-s">' + ab.count + ' 笔</div></div>' +
      '<div class="rc-cell"><div class="rc-k">已逾期</div><div class="rc-v bad">' + moneyFmt(dd.past) + '</div><div class="rc-s">逾期不付会断供 / 涨价</div></div>' +
      '<div class="rc-cell"><div class="rc-k">未来 30 天到期</div><div class="rc-v">' + moneyFmt(dd.d30) + '</div><div class="rc-s">提前安排头寸</div></div>' +
      '</div>' +
      (ab.noDue ? '<div class="rpt-note-s">有 ' + ab.noDue + ' 笔没有到期日（按单据日期算），在「供应商账期」里设一下账期，或在对账单里填「账期天数」，账龄才准。</div>' : '') +
      '<div class="ag-sec"><div class="ag-title">应付账龄（五档）</div><div class="ag-wrap">' + bars + '</div></div>' +
      '<div class="rpt-note-s">口径：按未付金额（`openAmt`）分档，到期日优先取单据上的到期日，没填就按「单据日期 + 供应商账期」，都没有就按单据日期。</div>';
    modal({
      eyebrow: '应付', title: '应付账龄 · ' + U.mLabel(m),
      sub: '哪笔欠着、欠了多久，一眼看全', size: 'wide',
      body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  /* v69：资金页「各账户余额」小表。以前只有资金总额，看不到基本户 / 一般户各剩多少 */
  function accountTableHTML(k) {
    if (k !== 'fund') return '';
    var ab;
    try { ab = FB.accountBalance(ST.month); } catch (e) { return ''; }
    if (!ab.count) return '';
    var rows = ab.rows.map(function (o) {
      return '<tr><td>' + esc(o.account) + '</td>' +
        '<td class="num">' + moneyFmt(o.inAmt) + '</td>' +
        '<td class="num">' + moneyFmt(o.outAmt) + '</td>' +
        '<td class="num' + (o.net < 0 ? ' neg' : '') + '">' + moneyFmt(o.net) + '</td>' +
        '<td class="num">' + o.count + ' 笔</td></tr>';
    }).join('');
    var endAll = ab.total + ab.opCash;
    return '<div class="acc-card"><div class="acc-h">各账户余额（期初现金 ' + moneyFmt(ab.opCash) + ' + 累计净流入）' +
      '<span class="acc-h-s">账户在资金流水表单的「账户」里填，不填按「基本户」算</span></div>' +
      '<div class="preview-table"><table class="rpt acc-tbl"><thead><tr><th>账户</th><th class="num">累计流入</th>' +
      '<th class="num">累计流出</th><th class="num">净额</th><th class="num">笔数</th></tr></thead><tbody>' + rows +
      '<tr class="acc-sum"><td><b>合计</b></td><td class="num">—</td><td class="num">—</td>' +
      '<td class="num strong">' + moneyFmt(endAll) + '</td><td class="num">—</td></tr></tbody></table></div></div>';
  }

  /* v69：按季度利润一键生成企业所得税税单（默认小微 5%） */
  function openGenCit() {
    var m = ST.month, c;
    try { c = FB.citHint(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!c.hasProfit) { toast('本季还没有利润，暂时不用计提所得税', 'info'); return; }
    var body = '<div class="preview-table"><table class="rpt"><tbody>' +
      '<tr><td>季度</td><td class="num">' + esc(c.quarter) + '（' + esc(c.from) + ' ~ ' + esc(c.to) + '）</td></tr>' +
      '<tr><td>利润总额</td><td class="num">' + moneyFmt(c.profit) + '</td></tr>' +
      '<tr><td>所得税率</td><td class="num">' + Math.round(c.rate * 100) + '%（小微默认 5%，可在设置里改）</td></tr>' +
      '<tr><td><b>应计提所得税</b></td><td class="num"><b>' + moneyFmt(c.tax) + '</b></td></tr>' +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">生成的是<b>一张待缴税单</b>。是否享受小微优惠要看全年应纳税所得额，这里只按季度利润 × 税率给参考，' +
      '年末汇算清缴时再按实际调整。</div>';
    var mk = modal({
      eyebrow: '税务', title: '生成企业所得税税单',
      sub: c.quarter + ' · 按利润总额计提', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (c.tax > 0.005 ? '<button class="btn primary" id="gcGo">生成 ' + moneyFmt(c.tax) + ' 的所得税单</button>' : '')
    });
    var goBtn = mk.querySelector('#gcGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      try {
        FB.addRecord('tax', {
          date: m + '-28', title: c.quarter + '企业所得税',
          dim: '企业所得税', taxType: '企业所得税',
          amount: c.tax, taxAmt: c.tax, paid: 0,
          status: '待缴纳', taxRate: c.rate,
          note: c.quarter + ' 利润 ' + c.profit + ' × ' + Math.round(c.rate * 100) + '% 计提'
        });
        toast('已生成所得税税单 ' + moneyFmt(c.tax), 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  function openPayWait(month) {
    var m = ST.month;
    var pw, mk;
    try { pw = FB.payList(m); } catch (e) { toast('取该付名单失败：' + e.message, 'err'); return; }
    var lvTxt = { bad: '已逾期', warn: '快到期', ok: '还不用急' };
    var rows = pw.list.map(function (x) {
      var st = x.maxDays > 0 ? ('逾期 ' + x.maxDays + ' 天')
        : (x.minLeft == null ? '—' : (x.minLeft <= 0 ? '今天到期' : '还有 ' + x.minLeft + ' 天'));
      return '<tr class="dun-row ' + (x.kind === 'overdue' ? 'bad' : '') + '">' +
        '<td>' + esc(x.party) + '</td>' +
        '<td>' + esc(lvTxt[x.level] || '') + '</td>' +
        '<td class="num">' + st + '</td>' +
        '<td class="num">' + moneyFmt(x.openAmt) + '</td>' +
        '<td>' + (x.paidTimes ? x.paidTimes + ' 次' : '<span class="dim">从没付过</span>') + '</td>' +
        '<td>' + (x.lastPay ? esc(x.lastPay) : '—') + '</td>' +
        '<td class="cc-td-note">' + esc(x.why) + '</td>' +
        '<td class="col-act">' +
          '<button class="btn sm" data-pwpay="' + esc(x.party) + '">去付款</button>' +
          '<button class="btn sm ghost" data-pwstmt="' + esc(x.party) + '">对账单</button>' +
        '</td></tr>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">逾期未付</div><div class="rc-v bad">' + pw.overdue + ' 家</div><div class="rc-s">' + moneyFmt(pw.overdueAmount) + ' · 再拖会断供/涨价</div></div>' +
      '<div class="rc-cell"><div class="rc-k">' + pw.soonDays + ' 天内到期</div><div class="rc-v">' + pw.soon + ' 家</div><div class="rc-s">' + moneyFmt(pw.soonAmount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">合计欠供应商</div><div class="rc-v">' + pw.count + ' 家</div><div class="rc-s">' + moneyFmt(pw.amount) + '</div></div>' +
    '</div>' +
    (pw.count ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>供应商</th><th>状态</th><th>到期</th><th>还欠</th><th>付过</th><th>上次付款</th><th>为什么先付它</th><th style="width:190px">动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">没有欠着没付的供应商 —— 应付都平了，或者还没录应付单。录一笔应付（日期 + 供应商 + 金额 + 约定付款日），这里就会按「先付谁」排出来。</div>') +
    '<div class="rpt-note-s">口径：按<b>供应商</b>聚合未付余额（一个供应商一行）；顺序是<b>逾期最久 → ' + pw.soonDays + ' 天内到期 → 金额大的</b>。参照日 ' + esc(pw.asOf) + '。只提醒、不自动付款，点「去付款」再决定付多少。</div>';
    mk = modal({
      eyebrow: '应付',
      title: '该付名单 · ' + U.mLabel(m),
      sub: '欠着供应商的钱，先付谁有先后：逾期最久 → 快到期 → 金额大的',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-pwpay]'), function (b) {
      b.addEventListener('click', function () {
        closeModal(mk);
        setTimeout(function () { openBatchPay(); }, 40);
      });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-pwstmt]'), function (b) {
      b.addEventListener('click', function () { exportStatement('payable', b.getAttribute('data-pwstmt')); });
    });
  }

  function openPromise(month) {
    var m = ST.month;
    var pr, mk;
    try { pr = FB.promiseList(m); } catch (e) { toast('取承诺回款失败：' + e.message, 'err'); return; }
    var lvTxt = { bad: '已过期', today: '今天到期', soon: '一周内', plan: '还早' };
    var rows = pr.list.map(function (x) {
      var st = x.days > 0 ? ('过期 ' + x.days + ' 天') : (x.days === 0 ? '今天到期' : ('还有 ' + (-x.days) + ' 天'));
      return '<tr class="dun-row ' + (x.level === 'bad' ? 'bad' : '') + '" data-party="' + esc(x.party) + '">' +
        '<td>' + esc(x.party) + '</td>' +
        '<td>' + esc(x.promiseDate) + '</td>' +
        '<td>' + esc(st) + '</td>' +
        '<td class="num">' + moneyFmt(x.openAmt) + '</td>' +
        '<td>' + x.rounds + ' 次</td>' +
        '<td class="col-act">' +
          '<button class="btn sm" data-prchase="' + esc(x.party) + '">再催一次</button>' +
          '<button class="btn sm ghost" data-prstmt="' + esc(x.party) + '">对账单</button>' +
        '</td></tr>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">承诺过期没到账</div><div class="rc-v bad">' + pr.broken + ' 家</div><div class="rc-s">' + moneyFmt(pr.brokenAmount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">今天到期</div><div class="rc-v">' + pr.today + ' 家</div><div class="rc-s">今天就该打电话</div></div>' +
      '<div class="rc-cell"><div class="rc-k">一周内到期</div><div class="rc-v">' + pr.soon + ' 家</div><div class="rc-s">先打个预防针</div></div>' +
    '</div>' +
    (pr.count ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>承诺回款日</th><th>状态</th><th>目前还欠</th><th>催过</th><th style="width:190px">动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">这段时间没有任何「承诺回款」的记录。客户答应什么时候还，就在催收清单里点「记催收」并填上承诺日，这里就会有东西可盯。</div>') +
    '<div class="rpt-note-s">口径：只算<b>客户还欠着钱</b>的承诺（收齐了自动消失）；同一客户多次承诺只看最近一次；参照日是今天（' + esc(pr.asOf) + '）。</div>';
    mk = modal({
      eyebrow: '催收',
      title: '承诺回款 · ' + U.mLabel(m),
      sub: '客户答应过要给钱的，答应哪天、现在过期多久，一眼看到',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-prchase]'), function (b) {
      b.addEventListener('click', function () {
        closeModal(mk);
        setTimeout(function () { openDunning(ST.month); }, 40);
      });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-prstmt]'), function (b) {
      b.addEventListener('click', function () {
        exportStatement('receivable', b.getAttribute('data-prstmt'));
      });
    });
  }

  function openDunning(month) {
    var m = month || ST.month;
    var mk = modal({
      eyebrow: '体检开药',
      title: '催收清单 · ' + U.mLabel(m),
      sub: '逾期未收的都在这，按逾期天数排；能记一次催收、也能导出去发对账',
      size: 'wide',
      body: '<div id="dunBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn ghost" id="dunExp">导出催收清单</button>'
    });
    function draw() {
      var d = FB.dunningList(m, { minDays: 30 });
      var tag = { bad: '重点', warn: '该催', info: '刚逾期' };
      var rows = d.list.map(function (x) {
        var pd = (function () { var t = new Date(m + '-28T00:00:00'); t.setDate(t.getDate() + 7); return t.toISOString().slice(0, 10); })();
        return '<tr class="dun-row ' + x.level + '">' +
          '<td>' + esc(x.party) + '</td>' +
          '<td class="num">' + esc(x.date) + '</td>' +
          '<td class="num">' + esc(x.dueDate || '—') + '</td>' +
          '<td class="num">' + moneyFmt(x.open) + '</td>' +
          '<td class="num">' + x.days + ' 天</td>' +
          '<td>' + (x.lastCollect ? esc(x.lastCollect) : '<span class="dim">没催过</span>') + (x.promiseDate ? '<span class="dim"> · 承诺 ' + esc(x.promiseDate) + '</span>' : '') + '</td>' +
          '<td><span class="cc-tag ' + (x.level === 'bad' ? 'fail' : (x.level === 'warn' ? 'warn' : 'ok')) + '">' + tag[x.level] + '</span></td>' +
          '<td class="col-act"><input type="date" class="inp dun-pd" data-pd="' + esc(x.id) + '" value="' + pd + '" title="承诺回款日"><button class="btn sm ghost" data-dun="' + esc(x.id) + '">记催收</button></td>' +
          '</tr>';
      }).join('');
      $('#dunBody', mk).innerHTML =
        '<div class="rpt-cash rpt-cash-3">' +
          '<div class="rc-cell"><div class="rc-k">逾期未收</div><div class="rc-v">' + moneyFmt(d.amount) + '</div><div class="rc-s">' + d.count + ' 张单</div></div>' +
          '<div class="rc-cell"><div class="rc-k">该重点催</div><div class="rc-v ' + (d.bad ? 'neg' : '') + '">' + d.bad + ' 笔</div><div class="rc-s">' + moneyFmt(d.badAmount) + '</div></div>' +
          '<div class="rc-cell"><div class="rc-k">一次都没催过</div><div class="rc-v ' + (d.noAction ? 'neg' : '') + '">' + d.noAction + ' 笔</div><div class="rc-s">逾期 ' + d.minDays + ' 天以上还没动作</div></div>' +
        '</div>' +
        (d.list.length ? '<div class="preview-table cc-scroll"><table class="data compact">' +
          '<thead><tr><th>客户</th><th>单据日期</th><th>到期日</th><th>未收</th><th>逾期</th><th>催收记录</th><th>轻重</th><th style="width:246px">动作</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>' : '<div class="rpt-note">这个月没有逾期未收的，干净。</div>') +
        '<div class="rpt-note-s">「记一次催收」只留痕，不冲销余额、不动现金；回款还是要用收款单，或者直接拿银行流水来认领。</div>';
      Array.prototype.forEach.call($('#dunBody', mk).querySelectorAll('[data-dun]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-dun');
          var pdEl = $('#dunBody', mk).querySelector('[data-pd="' + id + '"]');
          var r = FB.logDunning(id, { month: m, promiseDate: pdEl ? pdEl.value : '' });
          if (!r.ok) { toast(r.msg || '没记上', 'err'); return; }
          toast('已记一次催收' + (pdEl && pdEl.value ? '，承诺 ' + pdEl.value + ' 回款' : ''), 'ok');
          draw(); render();
        });
      });
    }
    mk.querySelector('#dunExp').addEventListener('click', function () {
      var d = FB.dunningList(m, { minDays: 30 });
      if (!d.list.length) { toast('这个月没有逾期未收的', 'warn'); return; }
      var aoa = [['客户', '单据日期', '到期日', '单据金额', '未收金额', '逾期天数', '最近催收', '承诺回款日', '轻重']];
      d.list.forEach(function (x) {
        aoa.push([x.party, x.date, x.dueDate, x.amount, x.open, x.days, x.lastCollect, x.promiseDate, x.level === 'bad' ? '重点' : (x.level === 'warn' ? '该催' : '刚逾期')]);
      });
      aoa.push(['合计', '', '', '', d.amount, '', '', '', d.count + ' 张']);
      saveSheets('催收清单_' + U.mLabel(m) + '.xlsx', [{ name: '催收清单', aoa: aoa }]);
      toast('已导出 ' + aoa.length + ' 行', 'ok');
    });
    draw();
  }

