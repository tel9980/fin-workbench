  /* ---------------- v11：AR/AP 净头寸 ---------------- */
  function openNetPosition() {
    var np = FB.netPosition(null, ST.month, 12);
    var last = np.months.length - 1;
    var curAr = np.ar[last] || 0, curAp = np.ap[last] || 0, curNet = np.net[last] || 0;
    var rows = np.months.map(function (m2, i) {
      return '<tr><td>' + esc(m2) + '</td><td class="num">' + moneyFmt(np.ar[i]) + '</td><td class="num">' + moneyFmt(np.ap[i]) + '</td>' +
        '<td class="num ' + (np.net[i] >= 0 ? 'ok' : 'bad') + '">' + moneyFmt(np.net[i]) + '</td></tr>';
    }).join('');
    var body =
      '<div class="cal-sum"><div><span>期末应收</span><b>' + moneyFmt(curAr) + '</b><i>钱该进来</i></div>' +
      '<div><span>期末应付</span><b>' + moneyFmt(curAp) + '</b><i>钱该出去</i></div>' +
      '<div><span>净头寸（AR−AP）</span><b class="' + (curNet >= 0 ? 'ok' : 'bad') + '">' + moneyFmt(curNet) + '</b><i>' + (curNet >= 0 ? '先收后付，位置有利' : '先付后收，需垫资') + '</i></div></div>' +
      '<div class="ag-sec"><div class="ag-title">近 12 个月 AR / AP / 净头寸</div>' +
      '<div class="chart-wrap" style="height:300px"><div class="chart-slot" id="npChart" role="img" aria-label="应收应付净头寸走势图"></div></div></div>' +
      '<div class="preview-table"><table><thead><tr><th>月份</th><th class="num">应收</th><th class="num">应付</th><th class="num">净头寸</th></tr></thead><tbody>' + rows + '</tbody></table></div>';

    var mask = modal({
      eyebrow: '资金视角', title: '应收应付净头寸',
      sub: '净头寸为正说明先收钱后付钱，为负说明要先垫资', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    setTimeout(function () {
      var slot = mask.querySelector('#npChart');
      if (!slot || !window.Chart) return;
      var cv = document.createElement('canvas');
      cv.setAttribute('role', 'img');
      cv.setAttribute('aria-label', '应收应付净头寸走势图');
      slot.innerHTML = '';
      slot.appendChild(cv);
      new Chart(cv, {
        type: 'bar',
        data: {
          labels: np.labels,
          datasets: [
            { label: '应收', data: np.ar, backgroundColor: 'rgba(23,112,72,.75)', borderRadius: 3 },
            { label: '应付', data: np.ap, backgroundColor: 'rgba(201,162,39,.8)', borderRadius: 3 },
            { label: '净头寸', data: np.net, type: 'line', borderColor: '#0F6B4F', backgroundColor: 'transparent', tension: .3, borderWidth: 2, pointRadius: 2 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
          scales: { y: { ticks: { maxTicksLimit: 5, callback: function (v) { return U.wan ? U.wan(v) : v; } } }, x: { grid: { display: false } } }
        }
      });
    }, 60);
  }

  /* ---------------- v11：账龄分析弹窗 ---------------- */
  function openAging() {
    var m = ST.month;
    var ab = FB.agingBuckets('receivable', m);
    var bd = FB.badDebtProvision(m);
    var dd = FB.dueDistribution('receivable', m);
    var prevM = FB.prevMonth(m);
    var mig = FB.agingMigration(prevM, m);
    var maxV = ab.items.reduce(function (a, x) { return Math.max(a, x.amount); }, 1);

    var bars = ab.items.map(function (b) {
      var w = Math.round(b.amount / maxV * 100);
      return '<div class="ag-row"><span class="ag-lab">' + esc(b.label) + '</span>' +
        '<span class="ag-bar"><i style="width:' + w + '%" data-deep="' + (b.amount && b.label.indexOf('90 天以上') >= 0 ? 1 : 0) + '"></i></span>' +
        '<span class="ag-num">' + moneyFmt(b.amount) + '</span>' +
        '<span class="ag-pct">' + U.pct(b.pct, 1) + ' · ' + b.count + ' 笔</span></div>';
    }).join('');

    var provRows = bd.rows.filter(function (r) { return r.base > 0.005; }).map(function (r) {
      return '<tr><td>' + esc(r.label) + '</td><td class="num">' + moneyFmt(r.base) + '</td><td class="num">' + U.pct(r.rate, 0) + '</td><td class="num">' + moneyFmt(r.provision) + '</td></tr>';
    }).join('') || '<tr><td colspan="4" class="dim">没有需要计提的余额</td></tr>';

    var migHead = '<th>' + esc(prevM) + ' ↓ / ' + esc(m) + ' →</th>' + mig.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '<th>合计</th>';
    var migBody = mig.rows.map(function (r) {
      return '<tr><td><b>' + esc(r.label) + '</b></td>' + r.cells.map(function (v) { return '<td class="num' + (v > 0.005 ? '' : ' dim') + '">' + (v > 0.005 ? moneyFmt(v) : '—') + '</td>'; }).join('') +
        '<td class="num strong">' + moneyFmt(r.total) + '</td></tr>';
    }).join('');
    var migFoot = '<tr class="rpt-total"><td>合计</td>' + mig.totals.map(function (v) { return '<td class="num">' + moneyFmt(v) + '</td>'; }).join('') + '<td class="num">' + moneyFmt(mig.total) + '</td></tr>';

    /* v148：账龄看「谁欠得久」，对账单差看「谁和对方对不上」——
       老账常常不是催不动，是压根没对上：对账单说 5,000、账上只记 1,000。 */
    var sd148 = null;
    try { sd148 = FB.stmtDiffRows('receivable', m); } catch (e) { sd148 = null; }
    var stmtSec148 = '';
    if (sd148 && sd148.count) {
      stmtSec148 = '<div class="ag-sec"><div class="ag-title">对账单差（本月台账，按差额大小排）</div>' +
        '<div class="preview-table"><table><thead><tr><th>客户</th><th class="num">对账单期末</th><th class="num">账上余额</th><th class="num">差</th></tr></thead><tbody>' +
        sd148.rows.map(function (r) {
          return '<tr><td>' + esc(r.party) + '</td><td class="num">' + moneyFmt(r.stmt) + '</td>' +
            '<td class="num">' + moneyFmt(r.book) + '</td><td class="num ' + (r.diff > 0 ? 'bad' : '') + '">' +
            (r.diff > 0 ? '+' : '') + moneyFmt(r.diff) + '</td></tr>';
        }).join('') +
        '</tbody><tfoot><tr class="rpt-total"><td>合计 ' + sd148.count + ' 家</td><td class="num">—</td><td class="num">—</td><td class="num">' +
        (sd148.total > 0 ? '+' : '') + moneyFmt(sd148.total) + '</td></tr></tfoot></table></div>' +
        '<div class="ag-hint">差额为正 = 对账单说对方欠得更多（账上少了，多半漏单）；为负 = 账上多记。' +
        '<button class="btn sm ghost" id="agStmt149">去对账单台账</button></div></div>';
    }

    var body =
      '<div class="ag-sec"><div class="ag-title">账龄结构（按约定回款日算逾期，与 KPI / 对账表 / PPT 同一口径）</div>' +
      '<div class="ag-list">' + bars + '</div>' +
      '<div class="ag-foot">未结清合计 <b>' + moneyFmt(ab.total) + '</b> · 共 ' + ab.count + ' 笔' +
      '<span class="ag-bad">已逾期 ' + moneyFmt(dd.past) + '，占 ' + U.pct(ab.total ? dd.past / ab.total : 0, 1) + '</span></div>' +
      // v68：没填约定回款日的单，账龄只能按开单日估 —— 说清楚，别让老板拿估出来的数字去催
      (ab.noDue ? '<div class="rpt-note-s">其中 ' + ab.noDue + ' 笔没填「约定回款日」，账龄是按开单日估的。到应收页点「客户账期」设好账期，导入对账单时会自动算出到期日。</div>' : '') +
      '</div></div>' +

      stmtSec148 +
      '<div class="ag-sec"><div class="ag-title">到期分布（未来 30 / 60 / 90 天）</div>' +
      '<div class="ag-due"><div><span>已逾期</span><b class="bad">' + moneyFmt(dd.past) + '</b></div>' +
      '<div><span>未来 1–30 天</span><b>' + moneyFmt(dd.d30) + '</b></div>' +
      '<div><span>未来 31–60 天</span><b>' + moneyFmt(dd.d60) + '</b></div>' +
      '<div><span>未来 61–90 天</span><b>' + moneyFmt(dd.d90) + '</b></div>' +
      '<div><span>90 天以上</span><b>' + moneyFmt(dd.later) + '</b></div></div></div>' +

      '<div class="ag-sec"><div class="ag-title">坏账风险测算（备查，不计提、不写入资产负债表）</div>' +
      '<table class="rpt ag-prov"><thead><tr><th>账龄段</th><th class="num">余额</th><th class="num">计提比例</th><th class="num">应计提</th></tr></thead>' +
      '<tbody>' + provRows + '</tbody><tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + moneyFmt(bd.ar) + '</td><td class="num">' + U.pct(bd.pct, 1) + '</td><td class="num">' + moneyFmt(bd.total) + '</td></tr></tfoot></table>' +
      '<div class="ag-hint"><b>《小企业会计准则》第六条：小企业的资产不计提资产减值准备</b>；第十条：坏账损失于实际发生时计入营业外支出、同时冲减应收款项（直接转销法）。因此本表不做计提、不入账、不影响资产负债表，只按逾期天数估算「账龄风险」供催收参考。参考比例：未到期与逾期 1–30 天 0%、31–60 天 5%、61–90 天 20%、90 天以上 50%。</div></div>' +

      '<div class="ag-sec"><div class="ag-title">账龄迁徙（' + esc(prevM) + ' → ' + esc(m) + '，看催收有没有把老账推动）</div>' +
      '<div class="preview-table"><table><thead><tr>' + migHead + '</tr></thead><tbody>' + migBody + '</tbody><tfoot>' + migFoot + '</tfoot></table></div>' +
      '<div class="ag-hint">「已收回」列是本期真正收回的钱；从深账龄段往浅段走说明催收有效，从浅段往深段走说明在恶化。</div></div>';

    var mask = modal({
      eyebrow: '应收管理', title: '账龄分析 · ' + U.mLabel(m),
      sub: '结构 / 到期 / 坏账 / 迁徙，四个视角看同一批应收', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="agExport">导出账龄分析</button>'
    });
    var ags = mask.querySelector('#agStmt149');
    if (ags) ags.addEventListener('click', function () { closeModal(mask); openStmtLedger('receivable'); });

    mask.querySelector('#agExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['账龄结构', U.mLabel(m)], ['账龄段', '金额', '笔数', '占比']].concat(
            ab.items.map(function (b) { return [b.label, b.amount, b.count, Math.round(b.pct * 10000) / 100 + '%']; })
          ).concat([[], ['未结清合计', ab.total, ab.count, '']])
        ), '账龄结构');
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['到期分布', U.mLabel(m)], ['区间', '金额']].concat(
            dd.items.map(function (x) { return [x.label, x.value]; })
          ).concat([[], ['合计', dd.total]])
        ), '到期分布');
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['坏账风险测算（备查，小企业准则采直接转销法不计提）', U.mLabel(m)], ['账龄段', '余额', '参考比例', '测算金额']].concat(
            bd.rows.map(function (r) { return [r.label, r.base, Math.round(r.rate * 10000) / 100 + '%', r.provision]; })
          ).concat([[], ['合计', bd.ar, Math.round(bd.pct * 10000) / 100 + '%', bd.total]])
        ), '坏账风险');
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['账龄迁徙', prevM + ' → ' + m], ['上月账龄 \\ 本月去向'].concat(mig.cols).concat(['合计'])].concat(
            mig.rows.map(function (r) { return [r.label].concat(r.cells).concat([r.total]); })
          ).concat([['合计'].concat(mig.totals).concat([mig.total])])
        ), '账龄迁徙');
        /* v151：账龄表里也得有「谁和对方对不上」—— 催收的人和核账的人看的是同一批客户 */
        var sheets151 = 4;
        try {
          var aoa151 = FB.stmtDiffAoa('receivable', m);
          var has151 = aoa151[2] && (aoa151[2].length === 5);
          if (has151) {
            XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(aoa151), '对账单差');
            var ws151 = wb.Sheets['对账单差'];
            if (ws151) ws151['!cols'] = [{ wch: 22 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 26 }];
            sheets151 = 5;
          }
        } catch (e) { }
        writeXlsx(wb, '账龄分析_' + m + '.xlsx');
        toast('已导出账龄分析（' + sheets151 + ' 个工作表' + (sheets151 > 4 ? '，含对账单差' : '') + '）');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* ---------------- v11：单客户对账单 ---------------- */
  function openPartyStatement(name) {
    if (!name) { toast('请先选择一个客户', 'warn'); return; }
    var from = FB.ytdRange(ST.month).from;
    var to = ST.month;
    var st = FB.partyStatement(name, from, to);
    var rows = st.rows.map(function (r) {
      return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.kind) + '</td><td>' + esc(r.title) + (r.note ? '<i class="pst-note">' + esc(r.note) + '</i>' : '') + '</td>' +
        '<td class="num">' + (r.dir > 0 ? moneyFmt(r.amount) : '') + '</td>' +
        '<td class="num">' + (r.dir < 0 ? moneyFmt(r.amount) : '') + '</td>' +
        '<td class="num strong">' + moneyFmt(r.balance) + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="dim">该期间没有往来发生</td></tr>';

    var body =
      '<div class="pst-sum"><div><span>期初余额</span><b>' + moneyFmt(st.opening) + '</b></div>' +
      '<div><span>本期应收</span><b>' + moneyFmt(st.sales) + '</b></div>' +
      '<div><span>本期收回</span><b class="ok">' + moneyFmt(st.collected) + '</b></div>' +
      '<div><span>期末余额</span><b class="' + (st.closing > 0.005 ? 'bad' : '') + '">' + moneyFmt(st.closing) + '</b></div></div>' +
      '<p class="modal-text">期间 <b>' + U.mLabel(from) + ' — ' + U.mLabel(to) + '</b>，期末余额应等于该客户在「客户与供应商」台账里的应收余额 <b>' + moneyFmt(st.ar) + '</b>' +
      (Math.abs(st.closing - st.ar) < 0.51 ? ' <span class="pst-ok">✔ 一致</span>' : ' <span class="pst-bad">⚠ 差 ' + moneyFmt(st.closing - st.ar) + '</span>') + '。</p>' +
      '<div class="preview-table pst-table"><table><thead><tr><th>日期</th><th>类型</th><th>摘要</th><th class="num">应收</th><th class="num">收回</th><th class="num">余额</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>';

    var mask = modal({
      eyebrow: '客户对账单', title: name, sub: '可直接发给客户核对的往来明细', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="pstPrint">打印 / 存 PDF</button>' +
        '<button class="btn primary" id="pstExport">导出 Excel</button>'
    });

    mask.querySelector('#pstExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        var aoa = [['客户对账单', name], ['期间', U.mLabel(from) + ' — ' + U.mLabel(to)], [],
          ['期初余额', st.opening], [], ['日期', '类型', '摘要', '应收', '收回', '余额']]
          .concat(st.rows.map(function (r) { return [r.date, r.kind, r.title + (r.note ? '（' + r.note + '）' : ''), r.dir > 0 ? r.amount : '', r.dir < 0 ? r.amount : '', r.balance]; }))
          .concat([[], ['本期应收合计', st.sales], ['本期收回合计', st.collected], ['期末余额', st.closing]]);
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(aoa), '对账单');
        writeXlsx(wb, '对账单_' + name + '_' + to + '.xlsx');
        toast('已导出对账单');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#pstPrint').addEventListener('click', function () {
      var html = '<h1>客户对账单 · ' + esc(name) + '</h1>' +
        '<p class="pa-sub">期间 ' + esc(U.mLabel(from)) + ' — ' + esc(U.mLabel(to)) + ' · 单位：元</p>' +
        '<p class="pa-chk">期初 ' + moneyFmt(st.opening) + ' ／ 本期应收 ' + moneyFmt(st.sales) + ' ／ 本期收回 ' + moneyFmt(st.collected) + ' ／ 期末 ' + moneyFmt(st.closing) + '</p>' +
        '<table class="pa-tbl"><thead><tr><th>日期</th><th>类型</th><th>摘要</th><th>应收</th><th>收回</th><th>余额</th></tr></thead><tbody>' +
        st.rows.map(function (r) {
          return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.kind) + '</td><td>' + esc(r.title) + '</td>' +
            '<td class="pa-num">' + (r.dir > 0 ? moneyFmt(r.amount) : '') + '</td>' +
            '<td class="pa-num">' + (r.dir < 0 ? moneyFmt(r.amount) : '') + '</td>' +
            '<td class="pa-num">' + moneyFmt(r.balance) + '</td></tr>';
        }).join('') + '</tbody></table>';
      printArea(html);
    });
  }

  /* ---------------- 全局事件 ---------------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    /* v99 修：原来判「t 是否还在 #content 里」——但内容区自己的处理器会先 render()，
       整张表连同按钮一起被换掉，t 变成游离节点，这个判断当场失效 → 同一个按钮被处理两次。
       （「复制一行」一次点出两条副本就是这么来的。）
       composedPath 是派发那一刻就固定的路径，节点被换掉也认得出。 */
    if ($('#content') && (e.composedPath ? e.composedPath().indexOf($('#content')) >= 0 : $('#content').contains(t))) return;
    var act = t.getAttribute('data-act');
    var id = t.getAttribute('data-id');
    if (act && act.indexOf('n:') === 0) { go(act.slice(2)); return; }
    switch (act) {
      case 'month-prev': {
        var i = U.mIdx(ST.month);
        /* v166：停在启用月时再点一次 → 往前补一个月（只读），而不是什么都不发生 */
        if (i <= 0 && FB.canPeekBack() && FB.extendMonthsBack(1)) {
          /* 新补的月份要进余额序列（记 0），否则报表上那几列是空白 */
          try { FB.rebuildAllSeries(); } catch (e) { console.warn('补月份后重建余额序列失败', e); }
          i = U.mIdx(ST.month);
          if (typeof toast === 'function') toast('往前看 ' + U.mLabel(FB.MONTHS[0]) + '（建账前，只能看不能记）', 'ok');
        }
        if (i > 0) { ST.month = FB.MONTHS[i - 1]; ST.page = 1; ST.sel = {}; render(); }
        break;
      }
      case 'month-next': {
        var j = U.mIdx(ST.month);
        if (j < FB.MONTHS.length - 1) { ST.month = FB.MONTHS[j + 1]; ST.page = 1; ST.sel = {}; render(); }
        break;
      }
      case 'month-latest': ST.month = FB.latestMonth(); ST.page = 1; ST.sel = {}; render(); break;
      case 'month-pick': openMonthPicker(); break;
      case 'peekRecs': openPeekRecs(ST.month); break;
      case 'todo': openTodo(); break;
      case 'quickAdd': openQuickAdd(); break;
      case 'todayAr': go('receivable'); break;
      case 'todayAp': go('payable'); break;
      case 'todayClose': openWizard(); break;
      case 'todayClaims': openClaims(''); break;
      case 'todayPromise': openPromise(); break;
      case 'copyMonth': openCopyMonth(); break;
      case 'undoHistory': openUndoHistory(); break;
      case 'editBrand': openBrand(); break;
      case 'openingImport': openOpeningImport({}); break;
      case 'backup': openBackup(); break;
      case 'reports': openReports(); break;
      case 'closing': openClosing(); break;
      case 'audit': openAudit(); break;
      case 'search': openSearch(); break;
      case 'books': openBooks(); break;
      case 'accessMgr': FB.openAccessMgr(); break;
      case 'masterData': FB.openMasterData(); break;
      case 'parties': openParties(); break;
      case 'reconcile': openReconcile(); break;
      case 'monthReview': openMonthReview(); break;
      case 'partyCredit': openCreditList(); break;
      case 'roleGuides': openRoleGuides(); break;
      case 'wizard': openWizard(); break;
      case 'monthEnd': openMonthEnd(); break;
      case 'adjust': openAdjustCenter(ST.month); break;
      case 'coa': openCoaManage(); break;
      case 'aux': openAuxLedger(); break;
      case 'vatreturn': openVatReturn(); break;
      case 'accounting': openAccounting(); break;
      case 'healthCheck': FB.openHealthCheck(); break;
      case 'dimArchive': FB.openDimArchive(); break;
      case 'idleArchive': FB.openIdleArchive(); break;
      case 'unifiedImport': FB.openUnifiedImport(); break;
      case 'closeCenter': FB.openCloseCenter(); break;
      case 'recurring': FB.openRecurring(); break;
      case 'auditTrail': FB.openAuditTrail(); break;
      case 'consolidation': FB.openConsolidation(); break;
      case 'modules': openModules(); break;
        case 'theme': openTheme(); break;
      case 'nav': document.body.classList.contains('nav-open') ? closeNav() : openNav(); break;
      case 'assetCard': openAssetCard(id); break;
      case 'dispose': openDispose(id); break;
      case 'undispose': (function () {
        var u = FB.undispose(id);
        toast(u ? '已撤销处置' : '没有找到处置记录', u ? 'ok' : 'warn');
        FB.reload(); render();
      })(); break;
      case 'guide': openGuide(0); break;
      case 'guideOff': FB.setSettings({ guideSeen: true }); render(); break;
      case 'initBook': openInit(); break;
      case 'budgetSet': openBudgetSet(); break;
      case 'batchImport': openBatchImport(); break;
      case 'stmtIn': openStmtImport(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'stmtledger': openStmtLedger(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'redinv': openRedInvoice(id); break;
      case 'transit': openTransit(id); break;
      case 'transitlist': openTransitList(); break;
      case 'basis': openBasis(); break;
      case 'fields': openFields(); break;
      case 'template': downloadTemplate(); break;
      case 'import': openImport(); break;
      case 'export': exportModule(); break;
      case 'exportAll': exportAll(); break;
      case 'add': openRecord(null); break;
      case 'clearSearch': ST.q = ''; ST.page = 1; render(); break;
      case 'toggleSettle': toggleSettle(); break;
      case 'print': printCurrentPage(); break;
      case 'bankRecon': openBankRecon(); break;
      case 'uninvoiced': openUninvoicedList(); break;
      case 'printFull':
        try { printReports('month', { detail: true }); } catch (e) { toast('打印失败了：' + (e && e.message || e), 'warn'); }
        break;
      case 'batchCollect': openBatchCollect(); break;
      case 'flowBatch': openFlowBatch(); break;
      case 'stmtBatches': openStmtBatches(); break;
      case 'smartMatch': openSmartMatch(); break;
      case 'bossSheet': openBossSheet(); break;
      case 'dayBook': openDayBook(); break;
      case 'contra': openContra(); break;
      case 'agentbook': openAgentBook(); break;
      case 'netting': openNetting(); break;
      case 'promise': openPromise(); break;
      case 'chase': openChase(); break;
      case 'billcmp': openBillCompare(); break;
      case 'vatsheet': openVatSheet(); break;
      case 'agingpay': openPayAging(); break;
      case 'payterms': openPayTerms(); break;
      case 'gencit': openGenCit(); break;
      case 'paycmp': openPayCompare(); break;
      case 'paywait': openPayWait(); break;
      case 'cashfc': openForecast(); break;
      case 'digest': openDigest(); break;
      case 'batchPay': openBatchPay(); break;
      case 'materials': openMaterials(); break;
      case 'owners': openOwners(); break;
      case 'forecastCalc': openForecast(); break;
      case 'pay': openPay(); break;
      case 'arap': openArAp(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'aging': openAging(); break;
      case 'shsheet': openShareholderSheet(); break;
      case 'payplan': openPayPlan(); break;
      case 'paycal': openPayCal(); break;
      case 'mode': openMode(); break;
      case 'collectcal': openCollectCal(); break;
      case 'netpos': openNetPosition(); break;
      case 'wobook': openWriteOffBook(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'writeoff': openWriteOff(ST.mod, t.getAttribute('data-id')); break;
      case 'settleFull': doSettleFull(ST.mod, t.getAttribute('data-id')); break;
      case 'settleParty': openSettleParty(ST.mod, t.getAttribute('data-id')); break;
      case 'settleFlatDoc': openSettleFlatDoc(ST.mod, t.getAttribute('data-id')); break;
      case 'advance': openAdvance(); break;
      case 'prepaid': openPrepaid(); break;
      case 'claims': openClaims(ST.mod === 'payable' ? 'out' : (ST.mod === 'receivable' ? 'in' : '')); break;
      case 'custterm': openCustTerms(); break;
      case 'exppay': openExpToPay(); break;
      case 'dupcheck': openDupCheck(); break;
      case 'gensur': openGenSurtax(); break;
      case 'genvat': openGenVat(); break;
      case 'vatdetail': openVatDetail(); break;
      case 'certify': openCertify(); break;
      case 'nobill': openNoBill(); break;
      case 'nobillrate': openNoBillRate(); break;
      case 'shareholder': openShareholder(); break;
      case 'selAllFiltered': selAllFiltered(); break;
      case 'dup': duplicateSaved(t.getAttribute('data-id')); break;
      case 'stmt': openStatement(ST.mod, t.getAttribute('data-party')); break;
      case 'payExp': doPayExpense(t.getAttribute('data-id')); break;
      case 'bankMatch': doBankMatch(); break;
      case 'budgetAlert': openBudgetAlert(); break;
      case 'budgetVersions': openBudgetVersions(); break;
      case 'shortcuts': openShortcuts(); break;
      case 'healthClose': (function () {
        var bar = document.querySelector('.health-bar');
        if (bar) bar.remove();
        if (typeof conflictBar !== 'undefined') conflictBar = null;
      })(); break;
      /* v239：冲突条上「用对方那份」—— 放弃本页改动，以盘上最新（别的标签写的）为准 */
      case 'useOther': (function () {
        try {
          FB.reload({ fromOther: true });
          FB.clearUndo();
          if (ST.month && FB.MONTHS.indexOf(ST.month) < 0) ST.month = FB.latestMonth();
          var bar = document.querySelector('.conflict-bar');
          if (bar) bar.remove();
          if (typeof conflictBar !== 'undefined') conflictBar = null;
          render();
          toast('已改用另一个标签页的数据，本页未保存的改动已放弃', 'warn');
        } catch (err) {
          toast('同步失败，请手动刷新页面', 'err');
        }
      })(); break;
    }
  });

  // v73：Ctrl+P 直接打印时把没渲染完的行补齐，免得纸上少数据
  window.addEventListener('beforeprint', function () {
    try { if (ST._chunk) drainChunksSync(5000); } catch (e) { }
  });

  /* v294：31/32 号独立 IIFE 里的总控页要「点一下就进对应设置」，
     这些 open* 都是大 IIFE 的局部函数，外面拿不到 —— 统一从这里出一张快捷表。 */
  FB.openShortcut = function (k) {
    switch (k) {
      case 'backup': openBackup(); return true;
      case 'audit': openAudit(); return true;
      case 'books': openBooks(); return true;
      case 'coa': openCoaManage(); return true;
      case 'aux': openAuxLedger(); return true;
      case 'parties': openParties(); return true;
      case 'initBook': openInit(); return true;
      case 'modules': openModules(); return true;
      case 'editBrand': openBrand(); return true;
      case 'budgetSet': openBudgetSet(); return true;
      case 'batchImport': openBatchImport(); return true;
      case 'guide': openGuide(0); return true;
      case 'accessMgr': if (FB.openAccessMgr) { FB.openAccessMgr(); return true; } return false;
      case 'masterData': if (FB.openMasterData) { FB.openMasterData(); return true; } return false;
      case 'healthCheck': if (FB.openHealthCheck) { FB.openHealthCheck(); return true; } return false;
      case 'dimArchive': if (FB.openDimArchive) { FB.openDimArchive(); return true; } return false;
      case 'idleArchive': if (FB.openIdleArchive) { FB.openIdleArchive(); return true; } return false;
      case 'unifiedImport': if (FB.openUnifiedImport) { FB.openUnifiedImport(); return true; } return false;
      case 'closeCenter': if (FB.openCloseCenter) { FB.openCloseCenter(); return true; } return false;
      case 'recurring': if (FB.openRecurring) { FB.openRecurring(); return true; } return false;
      case 'auditTrail': if (FB.openAuditTrail) { FB.openAuditTrail(); return true; } return false;
      case 'consolidation': if (FB.openConsolidation) { FB.openConsolidation(); return true; } return false;
    }
    return false;
  };
  /* v294：税率档位改完要让下拉重新长出来 */
  FB.rerender = function () { try { render(); } catch (x) { } };
