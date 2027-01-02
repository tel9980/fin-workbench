  /* ---------------- 月结与期初余额 ---------------- */
  function openClosing() {
    var op = FB.opening();
    var closed = FB.isClosed(ST.month);
    /* v124：关账只该有一套标准。这个入口以前绕过了体检 —— 从这里能关，
       会计会以为「那就是没问题」。现在把体检结论摆在门口，点关账也走同一套检查。 */
    var ck = closed ? null : FB.closeCheck(ST.month);
    var ckLine = closed ? ''
      : '<div class="rpt-note" style="margin:0 0 10px">关账前体检：' +
        (ck.pass ? '<b>通过</b>（可以关）' : '<b>' + ck.fail + ' 项不过，先处理</b>') +
        (ck.warn ? '；另有 ' + ck.warn + ' 项待确认' : '') +
        ' <button class="btn ghost sm" id="doCheck" style="margin-left:6px">看看哪不过</button></div>';
    /* v125：关完账最怕「站在这儿不知道下一步点哪」。关账后把接下来要做的事列出来。 */
    var ac = closed ? FB.afterCloseState(ST.month) : null;
    var acHTML = !ac ? '' :
      '<div class="opening-title">关账之后 · 下一步该做什么</div>' +
      '<div class="ac-list">' + ac.items.map(function (it) {
        return '<div class="ac-row ' + it.status + '">' +
          '<span class="ac-dot"></span>' +
          '<div class="ac-main"><b>' + esc(it.name) + '</b>' +
          '<div class="ac-detail">' + esc(it.detail) + '</div></div>' +
          '<span class="ac-tag">' + (it.status === 'skip' ? '没有下个月' : (it.status === 'ok' ? '已就绪' : '待处理')) + '</span>' +
          '</div>';
      }).join('') + '</div>' +
      (ac.next ? '<div class="adj-bar"><button class="btn primary sm" id="doNextMonth">去 ' + esc(ac.next) + ' 开账</button>' +
        '<span class="adj-hint">关完账不用回头看，直接切到下个月接着记</span></div>'
        : '<div class="rpt-note">这已经是账套的最后一个月。要接着记，先在「设置」里把账套区间往后延。</div>');
    var body =
      '<div class="close-banner ' + (closed ? 'closed' : '') + '">' +
      '<div class="cb-main"><b>' + U.mLabel(ST.month) + '</b> ' + (closed ? '已关账' + (FB.db.closings[ST.month] && FB.db.closings[ST.month].at ? '（' + new Date(FB.db.closings[ST.month].at).toLocaleString('zh-CN') + '）' : '') : '尚未关账') + '</div>' +
      /* v264：封存戳 —— 关账那一刻是谁签的字、内容 hash 是多少，直接摆在界面上。
         以前关账只显示「已关账」三个字，出事后说不清这笔数是谁负责的、有没有被动过。 */
      '<div class="cb-seal">' + (function () {
        var cl = FB.db.closings && FB.db.closings[ST.month];
        if (!cl || !cl.seal) return '';
        var v = FB.verifySeal ? FB.verifySeal(ST.month) : null;
        return '<span class="cb-seal-tag ' + (v && v.ok ? 'ok' : 'bad') + '">' +
          '🔒 已封存' +
          ' · 签字人 ' + esc(cl.seal.by || '（未填姓名）') +
          ' · ' + new Date(cl.seal.at).toLocaleDateString('zh-CN') +
          (cl.seal.signed ? ' · 已签字' : '') +
          (v ? (' · 校验' + (v.ok ? '通过' : '⚠ 内容已被改动')) : '') +
          '</span>';
      })() + '</div>' +
      '<div class="cb-act">' + (closed
        ? '<button class="btn ghost sm" id="doReopen">重新开启本月</button>'
        : '<button class="btn primary sm" id="doClose">关闭本月账目</button>') + '</div>' +
      '</div>' +
      ckLine +
      /* v264：签字 —— 关账前的会计签字确认。签完字再关，封存戳里会带上签字人与理由；
         没签也能关，但封存戳会标 signed=false，事后可查。 */
      (function () {
        var sg = FB.signatureOf ? FB.signatureOf(ST.month) : null;
        var cl2 = FB.db.closings && FB.db.closings[ST.month];
        if (closed) return '';   // 已关账的月份不再签，要改先重开
        return '<div class="opening-title">签字确认</div>' +
          '<div class="rpt-note" style="margin:0 0 8px">关账前先签个字：确认本月数无误、所有凭证都已审核。' +
          '签字不拦关账，但会写进封存戳 —— 出事后能追溯到是谁签的。' +
          (sg ? ' <b>当前已签：' + esc(sg.by || '（未填姓名）') + '，' + new Date(sg.at).toLocaleString('zh-CN') + '</b>' : ' <b>尚未签字</b>') + '</div>' +
          '<div class="adj-bar">' +
          '<textarea id="signReason" rows="2" class="adj-input" style="min-width:320px;max-width:480px" placeholder="签字理由（例：4 月账我核过了，没问题）"></textarea>' +
          (sg ? '<button class="btn ghost sm" id="doUnsign">撤销签字</button>' : '<button class="btn ghost sm" id="doSign">签字确认</button>') +
          '</div>';
      })() +
      '<p class="modal-text">关账后该月默认<b>不允许再改数</b>（新增 / 编辑 / 删除 / 导入都会被拦下），确认无误再关；要改先「重新开启本月」，或在下面打开强制修改。</p>' +
      '<label class="chk" style="margin:2px 0 10px"><input type="checkbox" id="allowClosed"' + (FB.settings().allowClosedEdit ? ' checked' : '') + '> 允许修改已关账月份（不推荐，会让已定稿的报表变数）</label>' +
      acHTML +
      '<div class="opening-title">年末结转</div>' + yearCloseHTML() +
      '<div class="rpt-note">结转 = 把这一年的「本年利润」推进「以前年度未分配利润」，只写一条记录、不动任何业务数据，随时可以撤销。' +
      '不做结转报表也照样平（权益是倒挤的），但看年报时分不清哪年是哪年的利润。</div>' +
      '<div class="opening-title">期初余额 / 建账参数</div>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="opExport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出期初对账表</button>' +
      '<button class="btn ghost sm" id="opImport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>按对账金额批量导入</button>' +
      '<span class="adj-hint">先导出现有对账表，按会计给的余额改数字，再导回来</span>' +
      '<input type="file" id="opFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="opPartyRecv">按客户导入期初应收</button>' +
      '<button class="btn ghost sm" id="opPartyPay">按供应商导入期初应付</button>' +
      '<button class="btn ghost sm" id="opPartyTpl">下载期初挂账模板</button>' +
      '<button class="btn ghost sm" id="opPackBtn">期初模板包（四表一起导）</button>' +
      '<span class="adj-hint">模板三列：客户 / 金额 / 约定回款日，一行一个客户，70 个客户一次导完</span>' +
      '<input type="file" id="opPartyFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="opening-grid">' +
      fieldRow('opCash', '期初货币资金', op.cash) +
      /* v175：银行存款与货币资金是同一个资金池，只读镜像 —— 以前两个框各填各的，
         只填银行存款那笔钱不会进任何余额，报表一分不动。 */
      roRow('opBank', '期初银行存款', op.cash, '与期初货币资金是同一个资金池，改上面那个就一起算') +
      roRow('opRecv', '期初应收账款', FB.openingValue('receivable'), initCount('receivable') + ' 个客户挂了期初；点上面「按客户导入期初应收」批量录') +
      roRow('opPay', '期初应付账款', FB.openingValue('payable'), initCount('payable') + ' 个供应商挂了期初；点上面「按供应商导入期初应付」批量录') +
      fieldRow('opOrig', '固定资产原值', op.assetOrig) +
      fieldRow('opDep', '累计折旧', op.assetDep) +
      /* v220：会计给的期初表里这些科目都有，以前没地方填，只能并进未分配利润 */
      fieldRow('opTaxPay', '期初应交税费', op.taxPayable) +
      fieldRow('opAdv', '期初预收账款', op.advance) +
      fieldRow('opPre', '期初预付账款', op.prepaid) +
      fieldRow('opDeposit', '期初其他应收款（押金）', op.deposit) +
      fieldRow('opLoan', '期初其他应收款（借支）', op.advLoan) +
      fieldRow('opWage', '期初应付职工薪酬', op.payrollPayable) +
      fieldRow('opOtherPay', '期初其他应付款', op.otherPayable) +
      fieldRow('opShortLoan', '期初短期借款', op.shortLoan) +
      /* v291：《小企业会计准则》第八十条要求列示、以前没地方填的项目（期初表里有就填，没有留空按 0） */
      fieldRow('opShortInvest', '期初短期投资', op.shortInvest) +
      fieldRow('opNotesRecv', '期初应收票据', op.notesRecv) +
      fieldRow('opDivRecv', '期初应收股利', op.divRecv) +
      fieldRow('opIntRecv', '期初应收利息', op.intRecv) +
      fieldRow('opLongBond', '期初长期债券投资', op.longBond) +
      fieldRow('opLongEquity', '期初长期股权投资', op.longEquity) +
      fieldRow('opConstInProg', '期初在建工程', op.constInProg) +
      fieldRow('opIntangible', '期初无形资产', op.intangible) +
      fieldRow('opOtherNca', '期初其他非流动资产', op.otherNca) +
      fieldRow('opNotesPay', '期初应付票据', op.notesPay) +
      fieldRow('opIntPay', '期初应付利息', op.intPay) +
      fieldRow('opProfitPay', '期初应付利润', op.profitPay) +
      fieldRow('opLongLoan', '期初长期借款', op.longLoan) +
      fieldRow('opLongPayable', '期初长期应付款', op.longPayable) +
      fieldRow('opDefIncome', '期初递延收益', op.defIncome) +
      fieldRow('opEquity', '实收资本', (FB.db.reports && FB.db.reports.equity) || 0) +
      fieldRow('opTax', '所得税率(%)', Math.round(((FB.db.reports && FB.db.reports.taxRate) || 0.25) * 100)) +
      '</div>' +
      '<div class="rpt-note">期初货币资金 / 银行存款是资金台账的起点：保存后所有月份余额曲线整体平移，三大报表与勾稽校验立即重算。期初应收应付、实收资本与所得税率用于资产负债表与所得税测算。' +
      '期初应交税费 / 预收 / 预付 / 押金 / 借支 / 应付职工薪酬 / 其他应付款 / 短期借款同样进资产负债表，并同步进复式凭证的「建账日余额」凭证。</div>';

    // 年末结转列表：一年一行，已结转的显示结转时间并可撤销
    function yearCloseHTML() {
      var years = {};
      (FB.MONTHS || []).forEach(function (m) { years[String(m).slice(0, 4)] = true; });
      var list = Object.keys(years).sort();
      if (!list.length) return '<div class="empty small"><p>还没有跨年的数据。</p></div>';
      return '<div class="yc-list">' + list.map(function (y) {
        var np = FB.yearNetProfit(y);
        var rec = (FB.db.yearClose || {})[y];
        var hasDec = FB.MONTHS.indexOf(y + '-12') >= 0;
        /* v239：点「结转」前先把这一年体检一遍 —— 12 月有没有数据、最后一个月账平不平。
           体检不过不直接禁掉按钮（老账本来就平不了），而是把原因摊开、要用户确认才结。 */
        var ck = rec ? null : (FB.yearCloseCheck ? FB.yearCloseCheck(y) : null);
        var blocked = !!(ck && !ck.ok);
        var note, btn;
        if (rec) {
          note = '已结转 · ' + new Date(rec.at).toLocaleDateString('zh-CN');
          btn = '<button class="btn ghost sm" data-yc="' + y + '" data-mode="reopen">撤销结转</button>';
        } else if (!ck) {
          note = hasDec ? '未结转' : '该年 12 月还没有数据';
          btn = '<button class="btn primary sm" data-yc="' + y + '" data-mode="close">结转</button>';
        } else if (blocked) {
          note = '有 ' + ck.blockers.length + ' 项要先看';
          btn = '<button class="btn warn sm" data-yc="' + y + '" data-mode="close" data-blocked="1">仍要结转</button>';
        } else {
          note = '可结转' + (ck.warns.length ? '（' + ck.warns.length + ' 项提示）' : '');
          btn = '<button class="btn primary sm" data-yc="' + y + '" data-mode="close">结转</button>';
        }
        var detail = (ck && (ck.blockers.length || ck.warns.length))
          ? '<div class="yc-warn">' +
              ck.blockers.map(function (s) { return '<div class="yc-blk">✕ ' + esc(s) + '</div>'; }).join('') +
              ck.warns.map(function (s) { return '<div class="yc-wr">! ' + esc(s) + '</div>'; }).join('') +
            '</div>'
          : '';
        return '<div class="yc-row' + (rec ? ' done' : '') + (blocked ? ' blocked' : '') + '">' +
          '<span class="yc-year">' + y + ' 年</span>' +
          '<span class="yc-np">净利润 <b>' + moneyFmt(np) + '</b></span>' +
          '<span class="yc-state">' + esc(note) + '</span>' +
          btn +
          detail +
          '</div>';
      }).join('') + '</div>';
    }

    function fieldRow(id, label, v) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input class="inp num" id="' + id + '" type="number" step="0.01" value="' + (v == null ? 0 : v) + '"></div>';
    }
    // 期初应收/应付是「客户挂账单的汇总」，不是能直接改的数：只读显示 + 说明从哪改
    function initCount(kind) {
      return (FB.records(kind) || []).filter(function (x) { return x.init && x.status !== '已作废'; }).length;
    }
    function roRow(id, label, v, hint) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label>' +
        '<input class="inp num" id="' + id + '" type="text" readonly value="' + U.money(v == null ? 0 : v) + '">' +
        '<div class="field-hint">' + esc(hint) + '</div></div>';
    }

    var mask = modal({
      eyebrow: '期末处理',
      title: '月结与期初余额',
      sub: '标记已核对月份、维护建账基数',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="saveOpening">保存期初设置</button>'
    });

    var nextBtn = mask.querySelector('#doNextMonth');
    if (nextBtn) nextBtn.addEventListener('click', function () {
      var ac2 = FB.afterCloseState(ST.month);
      if (!ac2.next) return;
      ST.month = ac2.next; ST.page = 1; ST.q = '';
      closeModal(mask);
      toast('已切到 ' + U.mLabel(ac2.next) + '，接着记这个月的账', 'ok');
      render();
    });
    if (closed) {
      mask.querySelector('#doReopen').addEventListener('click', function () {
        /* v264：重开已封存的月份必须填理由 —— 审计日志里只有一条孤零零的 reopen，出事后说不清
           「为什么要动已关账的数」。理由会和封存戳的签字人、hash 一起留在 unseal 记录里。 */
        var reason = window.prompt('重新开启 ' + U.mLabel(ST.month) + '（已封存，会解锁让数据可改）\n\n请填理由：', '');
        if (reason === null) return;
        var rm = FB.reopenMonth(ST.month, { reason: reason });
        var ycr = rm && rm.yearClose;
        if (ycr && ycr.ok === false) {
          alert(U.mLabel(ST.month) + ' 已重新开启，但年结没有撤销：\n\n' +
            ycr.blockers.map(function (s) { return '· ' + s; }).join('\n'));
          closeModal(mask); render();
          return;
        }
        closeModal(mask);
        toast(U.mLabel(ST.month) + ' 已重新开启（已解锁）' + (ycr && ycr.reopened ? '；' + ycr.year + ' 年结转已撤销' : ''));
        render();
      });
    } else {
      mask.querySelector('#doClose').addEventListener('click', function () {
        var c = FB.closeCheck(ST.month);
        if (!c.pass) { toast('还有 ' + c.fail + ' 项不过，不能关账。点「看看哪不过」逐项处理', 'err'); return; }
        var warnTip = c.warn ? '\n\n另有 ' + c.warn + ' 项待确认（关完还能重新开启再改）。' : '';
        if (!window.confirm('关账后 ' + U.mLabel(ST.month) + ' 的数据会被锁定（可随时重新开启）。确定关账？' + warnTip)) return;
        var cm = FB.closeMonth(ST.month);
        var yc = cm && cm.yearClose;
        closeModal(mask); render();
        if (yc && yc.ok === false) {
          toast(U.mLabel(ST.month) + ' 已关账；' + yc.year + ' 年没自动结转：' + ((yc.blockers || [])[0] || ''), 'warn');
        } else if (yc && yc.ok && !yc.already) {
          toast(U.mLabel(ST.month) + ' 已关账，' + yc.year + ' 年已自动结转（本年利润 ' + moneyFmt(yc.netProfit || 0) + '）', 'ok');
        } else {
          toast(U.mLabel(ST.month) + ' 已关账', 'ok');
        }
      });
      /* v264：签字 / 撤销签字 */
      var doSign = mask.querySelector('#doSign');
      if (doSign) doSign.addEventListener('click', function () {
        var reason = (mask.querySelector('#signReason').value || '').trim();
        if (!reason) { toast('请先填签字理由', 'err'); mask.querySelector('#signReason').focus(); return; }
        var r = FB.signMonth(ST.month, reason);
        if (!r.ok) { toast(r.reason || '签字失败', 'err'); return; }
        toast(U.mLabel(ST.month) + ' 已签字（' + (FB.signatureOf(ST.month) && FB.signatureOf(ST.month).by || '未填姓名') + '）', 'ok');
        render();
      });
      var doUnsign = mask.querySelector('#doUnsign');
      if (doUnsign) doUnsign.addEventListener('click', function () {
        var reason = window.prompt('撤销 ' + U.mLabel(ST.month) + ' 的签字，请填理由：', '');
        if (reason === null) return;
        var r = FB.unsignMonth(ST.month, reason);
        if (!r.ok) { toast(r.reason || '撤销签字失败', 'err'); return; }
        toast(U.mLabel(ST.month) + ' 签字已撤销', 'ok');
        render();
      });
      var ckb = mask.querySelector('#doCheck');
      if (ckb) ckb.addEventListener('click', function () { closeModal(mask); openCloseCheck(ST.month); });
    }
    mask.querySelector('#allowClosed').addEventListener('change', function (e) {
      FB.setSettings({ allowClosedEdit: e.target.checked });
      toast(e.target.checked ? '已允许修改已关账月份' : '已恢复：关账后禁止改数', e.target.checked ? 'warn' : 'ok');
    });
    mask.querySelector('#saveOpening').addEventListener('click', function () {
      var g = function (id) { return +mask.querySelector('#' + id).value || 0; };
      FB.setOpening({
        cash: g('opCash'),
        assetOrig: g('opOrig'), assetDep: g('opDep'),
        taxPayable: g('opTaxPay'), advance: g('opAdv'), prepaid: g('opPre'),
        deposit: g('opDeposit'), advLoan: g('opLoan'), payrollPayable: g('opWage'),
        otherPayable: g('opOtherPay'), shortLoan: g('opShortLoan'),
        shortInvest: g('opShortInvest'), notesRecv: g('opNotesRecv'), divRecv: g('opDivRecv'),
        intRecv: g('opIntRecv'), longBond: g('opLongBond'), longEquity: g('opLongEquity'),
        constInProg: g('opConstInProg'), intangible: g('opIntangible'), otherNca: g('opOtherNca'),
        notesPay: g('opNotesPay'), intPay: g('opIntPay'), profitPay: g('opProfitPay'),
        longLoan: g('opLongLoan'), longPayable: g('opLongPayable'), defIncome: g('opDefIncome')
      });
      FB.db.reports = FB.db.reports || {};
      FB.db.reports.equity = g('opEquity');
      FB.db.reports.taxRate = (g('opTax') || 25) / 100;
      FB.save(true);
      closeModal(mask); toast('期初设置已保存'); render();
    });

    mask.querySelector('#opExport').addEventListener('click', function () {
      try {
        var rows = FB.openingRows();
        var wb = XL().utils.book_new();
        var ws = XL().utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 46 }];
        XL().utils.book_append_sheet(wb, ws, '期初对账表');
        writeXlsx(wb, '期初余额对账表_' + ST.month + '.xlsx');
        toast('已导出期初对账表，改完数字再导回来');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#opImport').addEventListener('click', function () {
      mask.querySelector('#opFile').click();
    });

    mask.querySelector('#opFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = readWorkbook(rd.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          var r = FB.importOpening(aoa);
          if (!r.ok) { alert('没有读到任何可识别的期初项目：\n' + (r.errors || []).join('\n')); return; }
          var msg = '已更新 ' + r.applied.length + ' 项：\n' + r.applied.join('\n');
          if (r.errors && r.errors.length) msg += '\n\n以下行被跳过：\n' + r.errors.join('\n');
          alert(msg);
          closeModal(mask); openClosing(); render();
          toast('期初已按对账金额更新 ' + r.applied.length + ' 项');
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });

    var partyKind = 'receivable';
    function partyTpl() {
      try {
        var isPay = partyKind === 'payable';
        var who = isPay ? '供应商' : '客户';
        var head = isPay ? ['供应商', '金额', '约定付款日'] : ['客户', '金额', '约定回款日'];
        var notes = [
          '期初' + (isPay ? '应付' : '应收') + '挂账模板 · 填写说明',
          '',
          '1. 一行一个' + who + '，共三列：' + who + ' / 金额 / 约定' + (isPay ? '付款' : '回款') + '日。',
          '2. 金额填数字，不要带「¥」和千分位；约定日期可以不填（写 2026-09-30 这种格式）。',
          '3. ' + who + '名要和「批量导入」里填的往来单位**完全一致**，否则以后的收款/付款冲不到这张期初挂账上。',
          '4. 同一个' + who + '重复导入会被跳过（提示「已有期初挂账」），不会重复计。要改金额，到应收/应付模块的「对账表」导入。',
          '5. 导入后，期初' + (isPay ? '应付' : '应收') + '自动等于这些挂账单的合计，弹窗里那个框是只读的。'
        ];
        saveTemplate((isPay ? '期初应付' : '期初应收') + '挂账模板.xlsx', '期初挂账',
          [head, [isPay ? '示例供应商' : '示例客户', 125000, '2026-09-30']],
          [{ wch: 24 }, { wch: 14 }, { wch: 14 }], notes);
      } catch (e) { toast('下载失败：' + e.message, 'err'); }
    }
    mask.querySelector('#opPartyTpl').addEventListener('click', partyTpl);
    var opPackBtn = mask.querySelector('#opPackBtn');
    if (opPackBtn) opPackBtn.addEventListener('click', function () {
      closeModal(mask);
      openOpeningImport({ after: function () { openClosing(); render(); } });
    });
    mask.querySelector('#opPartyRecv').addEventListener('click', function () { partyKind = 'receivable'; mask.querySelector('#opPartyFile').click(); });
    mask.querySelector('#opPartyPay').addEventListener('click', function () { partyKind = 'payable'; mask.querySelector('#opPartyFile').click(); });
    mask.querySelector('#opPartyFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = readWorkbook(rd.result, f && f.name, { type: 'array', cellDates: true, raw: false });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          var r = FB.importPartyOpening(partyKind, aoa, { month: ST.month });
          if (!r.created) {
            alert('没有新建任何挂账单。\n' + (r.errors || []).join('\n'));
            return;
          }
          var msg = '已生成 ' + r.created + ' 张期初挂账，合计 ' + moneyFmt(r.total) + '。';
          if (r.skipped) msg += '\n跳过 ' + r.skipped + ' 行。';
          if (r.errors && r.errors.length) msg += '\n\n' + r.errors.slice(0, 15).join('\n');
          alert(msg);
          closeModal(mask);
          openClosing();
          render();
          toast('期初挂账已导入 ' + r.created + ' 个' + (partyKind === 'payable' ? '供应商' : '客户'));
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });

    $$('[data-yc]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var y = b.getAttribute('data-yc'), mode = b.getAttribute('data-mode');
        if (mode === 'reopen') {
          var rchk = (typeof FB.yearReopenCheck === 'function') ? FB.yearReopenCheck(y) : { ok: true, blockers: [] };
          if (!rchk.ok) {
            alert('现在不能撤销 ' + y + ' 年结转：\n\n' + rchk.blockers.map(function (s) { return '· ' + s; }).join('\n'));
            return;
          }
          FB.yearEndReopen(y);
          closeModal(mask); openClosing(); render();
          toast(y + ' 年已撤销结转，本年利润退回');
        } else {
          var np = FB.yearNetProfit(y);
          var ck = FB.yearCloseCheck ? FB.yearCloseCheck(y) : null;
          var msg = y + ' 年结转：把本年利润 ' + moneyFmt(np) + ' 转入以前年度未分配利润。\n结转后该年「本年利润」显示为 0，可随时撤销。';
          /* v239：体检不通过时，把「为什么」逐条摆出来，让用户看清再决定，而不是默默结掉 */
          if (ck && !ck.ok) {
            msg = '⚠ 这一年还没准备好结转：\n\n' +
              ck.blockers.map(function (s) { return '· ' + s; }).join('\n') +
              (ck.warns.length ? '\n\n另需留意：\n' + ck.warns.map(function (s) { return '· ' + s; }).join('\n') : '') +
              '\n\n现在结转会把一个可能不完整的年度封账，以后要改得先「撤销结转」。\n\n仍要结转 ' + y + ' 年（净利润 ' + moneyFmt(np) + '）吗？';
          } else if (ck && ck.warns.length) {
            msg = y + ' 年结转：把本年利润 ' + moneyFmt(np) + ' 转入以前年度未分配利润。\n\n留意：\n' +
              ck.warns.map(function (s) { return '· ' + s; }).join('\n') +
              '\n\n继续结转？';
          }
          if (!confirm(msg)) return;
          /* v243：用户在上面已经看过 blockers 仍点「确定」，这里必须显式 force ——
             否则 yearEndClose 会走默认拦截、直接返回 {ok:false}，表现为「点了没反应」。 */
          var r = FB.yearEndClose(y, (ck && !ck.ok) ? { force: true } : undefined);
          if (r && r.ok === false && r.needConfirm) {
            alert('结转没有执行：\n' + (r.blockers || []).map(function (s) { return '· ' + s; }).join('\n'));
            return;
          }
          closeModal(mask); openClosing(); render();
          toast(y + ' 年已结转：' + moneyFmt(np));
        }
      });
    });
  }

  /* v99 修：这里原来直接引用了 ACT_LABEL，但全项目**从没定义过** ——
     点「审计日志」立刻 ReferenceError，整个弹窗打不开（只有真点一下才发现）。
     现在给常见动作配中文名，并且选项由「已知动作 ∪ 日志里真出现过的动作」生成：
     新加一个动作忘了配中文，最多是显示原名，不会再白屏。 */
  var ACT_LABEL = {
    create: '新增', update: '修改', delete: '删除', batchDelete: '批量删除', batchUpdate: '批量修改',
    'import': '导入', reset: '重置', purge: '清空', init: '初始化账套', copyMonth: '复制月份',
    settings: '改设置', rate: '改税率', account: '改账户', opening: '改期初（金额变了）',
    openingConfirm: '重新确认期初（金额未动）', modeSwitch: '切模式',
    moduleToggle: '显隐模块', modulePreset: '模块预设', partyTag: '客户标签', partyInfo: '往来资料',
    claim: '认款', claimBatch: '批量认款', unclaim: '撤销认款', match: '自动勾对',
    netting: '应收应付互抵', unnetting: '撤销互抵', contra: '互抵', diff: '差额处理', undoDiff: '撤销差额',
    pay: '付款', dispose: '资产处置', undispose: '撤销处置', depreciation: '计提折旧',
    depreciationUndo: '撤销折旧', writeOff: '核销', unWriteOff: '撤销核销', prepaid: '预付', arap: '应收应付',
    vat: '增值税', noBill: '不开票', dunning: '催收', forecast: '预测', budget: '预算', target: '目标',
    template: '模板', merge: '合并', pnlLink: '损益联动', pnlUnlink: '解除联动', ownerSnap: '责任预算留痕',
    ownerSnapDel: '删留痕', ownerHead: '部门负责人', habitForget: '忘掉习惯', autofix: '自动修复',
    close: '关账', reopen: '反关账', yearClose: '年结', yearReopen: '反年结',
    blocked: '被拦下的操作', bookStart: '改启用月'
  };

  /* ---------------- 审计日志与撤销 ---------------- */
  var ACT_LABOR = { seed: '初始化', init: '初始化账套', create: '新增', delete: '删除', batchDelete: '批量删除', batchUpdate: '批量修改', import: '导入', reset: '重置', close: '关账', reopen: '开账', opening: '改期初', openingConfirm: '确认期初', pay: '付款', arp: '核销', autofix: '自动修复', batch: '批量', claim: '认领', claimBatch: '批量认领', copyMonth: '复制月度', depreciation: '折旧', depreciationUndo: '折旧撤销', dispose: '处置', dunning: '催收', forecast: '预测', habitForget: '遗忘习惯', match: '匹配', merge: '合并', modeSwitch: '模式切换', modulePreset: '模块预设', moduleToggle: '模块开关', noBill: '无单据', ownerHead: '所有者', ownerSnap: '所有者快照', ownerSnapDel: '所有者快照删除', partyInfo: '合作方信息', partyTag: '合作方标签', prepaid: '预付款', purge: '清除', rate: '费率', settings: '设置', target: '目标', template: '模板', unWriteOff: '取消核销', unclaim: '取消认领', undispose: '取消处置', update: '更新', writeOff: '核销', yearClose: '年结', yearReopen: '重新年结', blocked: '被拦', bookStart: '改启用月', '模板包导入': '模板包导入' };
  function openAudit() {
    /* v169：上次筛的条件记在账套里，下次打开还是那一段（查「上周三」不用重选） */
    var _af = FB.auditFilter();
    var fMod = _af.mod, fAct = _af.act, fQ = _af.q, fWho = _af.who;
    var fRange = (_af.from || _af.to) ? '' : _af.range, fFrom = _af.from, fTo = _af.to;
    var fRes = _af.res;
    function persist() {
      try { FB.setAuditFilter({ mod: fMod, act: fAct, who: fWho, q: fQ, range: fRange, from: fFrom, to: fTo, res: fRes }); } catch (e) { }
    }
    /* v169：按「结果」筛 —— 只看被拦下来的（关账后改单、回看月补单、批量删里带关账的） */
    function resMatch(a) {
      if (!fRes) return true;
      return fRes === 'blocked' ? a.result === 'blocked' : a.result !== 'blocked';
    }
    /* v168：按时间筛 —— 预设（今天/近 7 天/本月…）或自填起止日，自填优先 */
    function rangeMatch(a) {
      var rg = (fFrom || fTo) ? FB.auditRangeOf(fFrom, fTo) : FB.auditRangeBounds(fRange);
      return FB.inRange(a.t, rg);
    }
    function whoMatch(a) {
      if (!fWho) return true;
      var n = String(a.actor || '').trim();
      if (fWho === '__blank') return !n;
      return n === fWho;
    }
    function rows() {
      return FB.auditLog().filter(function (a) {
        if (fMod && a.mod !== fMod) return false;
        if (fAct && a.action !== fAct) return false;
        /* v167：多人共用一台电脑时，得能只看自己改的 / 只看某个人改的 */
        if (!whoMatch(a)) return false;
        if (!rangeMatch(a)) return false;
        if (!resMatch(a)) return false;
        if (fQ) {
          var hay = [a.title, a.note, a.month, a.action].filter(Boolean).join(' ').toLowerCase();
          if (hay.indexOf(fQ.toLowerCase()) < 0) return false;
        }
        return true;
      });
    }
    function bodyHTML() {
      var log = rows();
      if (!log.length) return '<div class="empty small"><p>没有符合条件的操作记录。</p></div>';
      return '<div class="audit-list">' + log.map(function (a) {
        var t = new Date(a.t);
        var ts = ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2) + ' ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) + ':' + ('0' + t.getSeconds()).slice(-2);
        var modName = a.mod === 'opening' ? '期初' : (a.mod && MOD[a.mod] ? FB.moduleName(a.mod) : '系统');
        var detail = a.count ? ('共 ' + a.count + ' 条') : '';
        if (a.month) detail = a.month;
        if (a.note) detail = a.note;
        var actor = a.actor || '—';
        var bad = a.result === 'blocked';
        return '<div class="audit-row' + (bad ? ' au-blocked' : '') + '"><span class="au-time">' + ts + '</span>' +
          '<span class="au-actor">' + esc(actor) + '</span>' +
          '<span class="au-act au-' + esc(a.action) + '">' + (bad ? '被拦' : esc(ACT_LABOR[a.action] || a.action)) + '</span>' +
          '<span class="au-mod">' + esc(modName) + '</span>' +
          '<span class="au-title">' + esc(a.title || detail || '') + '</span>' +
          (bad && a.note ? '<span class="au-why">' + esc(a.note) + '</span>' : '') + '</div>';
      }).join('') + '</div>';
    }
    function matchFilter(a) {
      if (fMod && a.mod !== fMod) return false;
      if (fAct && a.action !== fAct) return false;
      if (!whoMatch(a)) return false;
      if (!rangeMatch(a)) return false;
      if (!resMatch(a)) return false;
      if (fQ) {
        var hay = [a.title, a.note, a.month, a.action].filter(Boolean).join(' ').toLowerCase();
        if (hay.indexOf(fQ.toLowerCase()) < 0) return false;
      }
      return true;
    }
    /* v94：导出全部 = 当前留着的 + 已归档的（归档的在 IndexedDB 里，要异步取） */
    function exportAllCSV() {
      loadAuditArchive().then(function (list) {
        var merged = rows().concat(list.filter(matchFilter));
        merged.sort(function (a, b) { return String(b.t).localeCompare(String(a.t)); });
        exportCSV(merged);
      }).catch(function () { exportCSV(rows()); });
    }
    function exportCSV(given) {
      var log = given || rows();
      if (!log.length) { toast('没有可导出的操作记录', 'warn'); return; }
      var head = ['时间', '操作人', '动作', '模块', '对象', '备注', '结果'];
      var lines = [head.join(',')].concat(log.map(function (a) {
        var cells = [new Date(a.t).toLocaleString('zh-CN'), a.actor || '', ACT_LABOR[a.action] || a.action,
          a.mod === 'opening' ? '期初' : (a.mod && MOD[a.mod] ? FB.moduleName(a.mod) : '系统'), a.title || '', a.note || (a.count ? '共 ' + a.count + ' 条' : (a.month || '')),
          a.result === 'blocked' ? '被拦' : '做成'];
        return cells.map(function (c) {
          var t = String(c == null ? '' : c).replace(/"/g, '""');
          return /[",\n]/.test(t) ? '"' + t + '"' : t;
        }).join(',');
      }));
      var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '操作日志_' + ST.month + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast('已导出 ' + log.length + ' 条日志');
    }
    var body = '<div class="au-tools">' +
      '<select class="inp sm" id="auMod"><option value="">全部模块</option>' +
      FB.navList().map(function (m) { return '<option value="' + esc(m.k) + '">' + esc(m.name) + '</option>'; }).join('') +
      '<option value="opening">期初（系统）</option>' +
      '</select>' +
      '<select class="inp sm" id="auAct"><option value="">全部动作</option>' +
      (function () {
        var keys = Object.keys(ACT_LABEL);
        ((FB && FB.db && FB.db.audit) || []).forEach(function (x) {
          if (x && x.action && keys.indexOf(x.action) < 0) keys.push(x.action);
        });
        return keys.map(function (a) { return '<option value="' + esc(a) + '">' + esc(ACT_LABEL[a] || a) + '</option>'; }).join('');
      })() +
      '</select>' +
      '<select class="inp sm" id="auWho"><option value="">全部操作人</option>' +
      (function () {
        var seen = {}, list = [];
        var me = String(FB.operatorName() || '').trim();
        if (me) { seen[me] = 1; list.push(me); }
        ((FB && FB.db && FB.db.audit) || []).forEach(function (x) {
          var n = String((x && x.actor) || '').trim();
          if (!n || seen[n]) return;
          seen[n] = 1; list.push(n);
        });
        var hasBlank = ((FB && FB.db && FB.db.audit) || []).some(function (x) { return !String((x && x.actor) || '').trim(); });
        return list.sort().map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('') +
          (hasBlank ? '<option value="__blank">（没填名字的）</option>' : '');
      })() +
      '</select>' +
      '<select class="inp sm" id="auRange">' +
      '<option value="">全部时间</option>' +
      '<option value="today">今天</option>' +
      '<option value="yesterday">昨天</option>' +
      '<option value="d3">近 3 天</option>' +
      '<option value="d7">近 7 天</option>' +
      '<option value="thisMonth">本月</option>' +
      '<option value="lastMonth">上月</option>' +
      '</select>' +
      '<select class="inp sm" id="auRes" title="按结果筛">' +
      '<option value="">全部结果</option>' +
      '<option value="blocked">只看被拦下的</option>' +
      '<option value="ok">只看做成了的</option>' +
      '</select>' +
      '<input class="inp sm au-date" type="date" id="auFrom" title="从哪天起（留空不限）">' +
      '<span class="au-dash">—</span>' +
      '<input class="inp sm au-date" type="date" id="auTo" title="到哪天止（留空不限）">' +
      '<input class="inp sm" id="auQ" placeholder="搜对象 / 备注">' +
      '<button class="btn ghost sm" id="auCsv">导出 CSV</button>' +
      '<button class="btn ghost sm" id="auAll">导出全部（含已归档）</button>' +
      '<button class="btn ghost sm" id="auHist">能退哪几步</button>' +
      '<span class="au-count" id="auCount"></span>' +
      '<span class="au-count" id="auArch"></span></div>' +
      /* v167：没填名字时日志里全是「—」，筛不出人；当场给个输入框。
         v168：填过之后不再消失 —— 换人（张会计 → 李出纳）也得能改，不然只能清空重填。 */
      '<div class="au-op-set" id="auOpSet">' +
      (String(FB.operatorName() || '').trim()
        ? '<span>当前操作人：<b>' + esc(FB.operatorName()) + '</b>（换人时改成新名字，之后都记新的）</span>' +
          '<input class="inp sm" id="auOpName" placeholder="比如：张会计" maxlength="20" value="' + esc(FB.operatorName()) + '">'
        : '<span>还没填操作人 —— 填一个，之后每次改动都会记上名字：</span>' +
          '<input class="inp sm" id="auOpName" placeholder="比如：张会计" maxlength="20">') +
      '<button class="btn sm primary" id="auOpSave">记上</button></div>' +
      '<div id="auList"></div>';

    var canUndo = FB.canUndo();
    var mask = modal({
      eyebrow: '可追溯',
      title: '操作日志',
      sub: '记录最近 ' + (FB.auditKeepInfo ? FB.auditKeepInfo().keep : 2000) + ' 次数据变更，方便核对「谁在什么时候改了什么」',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="doUndo"' + (canUndo ? '' : ' disabled') + '>' + (canUndo ? '撤销：' + esc(FB.undoLabel()) : '暂无可撤销操作') + '</button>'
    });
    /* 控件值按上次筛的回填（下拉选项是动态拼的，只能在建好之后设） */
    (function restoreFilter() {
      var modEl = mask.querySelector('#auMod'), actEl = mask.querySelector('#auAct');
      var whoEl = mask.querySelector('#auWho'), rgEl = mask.querySelector('#auRange');
      var resEl = mask.querySelector('#auRes');
      var frEl = mask.querySelector('#auFrom'), toEl = mask.querySelector('#auTo');
      var qEl = mask.querySelector('#auQ');
      function setVal(el, v) {
        if (!el || !v) return;
        var has = Array.prototype.some.call(el.options || [], function (o) { return o.value === v; });
        if (has) el.value = v;
      }
      setVal(modEl, fMod); setVal(actEl, fAct); setVal(whoEl, fWho);
      setVal(rgEl, fRange); setVal(resEl, fRes);
      if (frEl && fFrom) frEl.value = fFrom;
      if (toEl && fTo) toEl.value = fTo;
      if (qEl && fQ) qEl.value = fQ;
    })();
    function refreshList() {
      mask.querySelector('#auList').innerHTML = bodyHTML();
      var _n = rows().length, _rg = (fFrom || fTo) ? (fFrom || '最早') + ' 至 ' + (fTo || '今天') : '';
      if (fRange) _rg = { today: '今天', yesterday: '昨天', d3: '近 3 天', d7: '近 7 天', thisMonth: '本月', lastMonth: '上月' }[fRange] || '';
      mask.querySelector('#auCount').textContent = '共 ' + _n + ' 条' + (_rg ? '（' + _rg + '）' : '');
    }
    refreshList();
    /* 已归档多少条：读一次本地文件库，读到再补上（读不到就不显示，不报错） */
    var archEl = mask.querySelector('#auArch');
    loadAuditArchive().then(function (list) {
      if (!list.length) return;
      archEl.textContent = '另有 ' + list.length + ' 条已归档';
      archEl.title = '超出保留条数的操作记录已存进本地文件库（IndexedDB），没丢；点「导出全部」能一起导出来';
    });
    mask.querySelector('#auAll').addEventListener('click', exportAllCSV);
    mask.querySelector('#auHist').addEventListener('click', function () { openUndoHistory(); });
    mask.querySelector('#auMod').addEventListener('change', function (e) { fMod = e.target.value; persist(); refreshList(); });
    mask.querySelector('#auAct').addEventListener('change', function (e) { fAct = e.target.value; persist(); refreshList(); });
    mask.querySelector('#auQ').addEventListener('input', function (e) { fQ = e.target.value.trim(); persist(); refreshList(); });
    var resSel = mask.querySelector('#auRes');
    if (resSel) resSel.addEventListener('change', function (e) { fRes = e.target.value; persist(); refreshList(); });
    var rgSel = mask.querySelector('#auRange');
    if (rgSel) rgSel.addEventListener('change', function (e) {
      fRange = e.target.value;
      /* 选了预设就把自填的日期清掉，否则两套规则打架（自填优先，会看不出预设没生效） */
      if (fRange) {
        fFrom = ''; fTo = '';
        var fi = mask.querySelector('#auFrom'), ti = mask.querySelector('#auTo');
        if (fi) fi.value = '';
        if (ti) ti.value = '';
      }
      persist();
      refreshList();
    });
    var frIn = mask.querySelector('#auFrom'), toIn = mask.querySelector('#auTo');
    if (frIn) frIn.addEventListener('change', function (e) {
      fFrom = e.target.value || '';
      if (fFrom && rgSel) { fRange = ''; rgSel.value = ''; }
      persist();
      refreshList();
    });
    if (toIn) toIn.addEventListener('change', function (e) {
      fTo = e.target.value || '';
      if (fTo && rgSel) { fRange = ''; rgSel.value = ''; }
      persist();
      refreshList();
    });
    var whoSel = mask.querySelector('#auWho');
    if (whoSel) whoSel.addEventListener('change', function (e) {
      fWho = e.target.value;
      persist();
      refreshList();
    });
    var opSave = mask.querySelector('#auOpSave');
    if (opSave) opSave.addEventListener('click', function () {
      var inp = mask.querySelector('#auOpName');
      var prevOp = String(FB.operatorName() || '').trim();
      var nv = FB.setOperator(inp ? inp.value : '');
      if (!nv) { toast('名字不能是空的', 'warn'); return; }
      /* v168：换人时点明「以后记成谁」，防止两台人共用一台电脑串名 */
      toast(prevOp && prevOp !== nv
        ? '操作人从「' + prevOp + '」改成「' + nv + '」—— 以后都记成 ' + nv
        : '操作人已设为「' + nv + '」，之后每次改动都会记上名字', 'ok');
      /* 不整窗重开：重开会把正在用的筛选（时间/操作人/关键词）全清掉 */
      var setEl = mask.querySelector('#auOpSet');
      if (setEl) {
        var sp = setEl.querySelector('span');
        if (sp) sp.innerHTML = '当前操作人：<b>' + esc(nv) + '</b>（换人时改成新名字，之后都记新的）';
        var ip = setEl.querySelector('#auOpName');
        if (ip) ip.value = nv;
      }
      /* 下拉是打开弹窗时拼的：新名字要立刻补进去，不然刚填完就筛不到自己 */
      var wSel = mask.querySelector('#auWho');
      if (wSel && !Array.prototype.some.call(wSel.options, function (o) { return o.value === nv; })) {
        var op2 = document.createElement('option');
        op2.value = nv; op2.textContent = nv;
        wSel.appendChild(op2);
      }
    });
    mask.querySelector('#auCsv').addEventListener('click', exportCSV);

    var ub = mask.querySelector('#doUndo');
    if (canUndo) ub.addEventListener('click', function () {
      var lbl = FB.undoLabel();
      var r = FB.undo(); ST.sel = {};
      closeModal(mask); render(); if (r && r.skipped) toast(r.label, 'warn'); else toast('已撤销：' + lbl);
    });
  }
