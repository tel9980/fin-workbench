  /* ---------------- 绑定 ---------------- */
  var contentBound = false;
  function bindContent() {
    if (!contentBound) {
      $('#content').addEventListener('click', onContentClick);
      contentBound = true;
    }
    if (ST.mod !== 'overview') bindTable();
  }

  // v73：行勾选改成 tbody 上的事件委托——原来每批追加都全表重扫一遍，2 万条时是 O(n²)
  function bindRowChecks(scope) {
    var tb = scope && scope.tagName === 'TBODY' ? scope : (scope ? scope.querySelector('tbody') : null);
    if (!tb || tb._rcDeleg) return;
    tb._rcDeleg = 1;
    tb.addEventListener('change', function (e) {
      var cb = e.target && e.target.closest ? e.target.closest('.row-check') : null;
      if (!cb) return;
      ST.sel[cb.getAttribute('data-id')] = cb.checked;
      var tr = cb.closest('tr');
      if (tr) tr.classList.toggle('selected', cb.checked);
    });
  }

  // v23：表格分段追加——一次显示上百条时先出首屏，剩下的每帧补一批
  // v73：每批 120 → 300，并且不再每批重扫全表（勾选走 tbody 事件委托）
  function drainChunks() {
    var job = ST._chunk;
    if (!job) return;
    var tbody = $('#tableCard tbody');
    if (!tbody) { ST._chunk = null; return; }
    if (job.i >= job.rows.length) {
      ST._chunk = null;
      var sen0 = tbody.querySelector('.chunk-sentinel');
      if (sen0 && sen0.parentNode) sen0.parentNode.removeChild(sen0);
      return;
    }
    var batch = job.rows.slice(job.i, job.i + 300);
    var html = '';
    batch.forEach(function (r) { html += rowHTML(r, job.fs); });
    var sentinel = tbody.querySelector('.chunk-sentinel');
    if (sentinel) sentinel.insertAdjacentHTML('beforebegin', html);
    else tbody.insertAdjacentHTML('beforeend', html);
    job.i += batch.length;
    if (job.i >= job.rows.length) {
      var sen2 = tbody.querySelector('.chunk-sentinel');
      if (sen2 && sen2.parentNode) sen2.parentNode.removeChild(sen2);
      ST._chunk = null;
      return;
    }
    var sen3 = tbody.querySelector('.chunk-sentinel');
    if (sen3 && sen3.firstChild) sen3.firstChild.textContent = '正在显示 ' + (job.base + job.i) + ' / ' + job.total + ' 条…';
    requestAnimationFrame(drainChunks);
  }

  /* v73：直接按 Ctrl+P 打印时，表里可能还只铺了前几百行（分块渲染没走完），
     打出来会少数据。这里在打印前把剩下的行一次性灌进去（上限 5000 行，再多本来也不该打）。 */
  function drainChunksSync(limit) {
    var job = ST._chunk;
    if (!job) return 0;
    var tbody = $('#tableCard tbody');
    if (!tbody) { ST._chunk = null; return 0; }
    var cap = limit || 5000;
    var added = 0, html = '';
    while (job.i < job.rows.length && added < cap) {
      var r = job.rows[job.i];
      html += rowHTML(r, job.fs);
      job.i++; added++;
    }
    var sentinel = tbody.querySelector('.chunk-sentinel');
    if (html) {
      if (sentinel) sentinel.insertAdjacentHTML('beforebegin', html);
      else tbody.insertAdjacentHTML('beforeend', html);
    }
    if (job.i >= job.rows.length) {
      ST._chunk = null;
      if (sentinel && sentinel.parentNode) sentinel.parentNode.removeChild(sentinel);
    } else if (sentinel && sentinel.firstChild) {
      sentinel.firstChild.textContent = '正在显示 ' + (job.base + job.i) + ' / ' + job.total + ' 条…';
    }
    return added;
  }

  function bindTable() {
    var card = $('#tableCard');
    if (!card) return;
    var s = $('#searchInput');
    if (s) {
      var t;
      s.addEventListener('input', function () {
        clearTimeout(t);
        var v = s.value;
        t = setTimeout(function () {
          ST.q = v; ST.page = 1;
          refreshTable();
          var el = $('#searchInput');
          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        }, 260);
      });
    }
    var ca = $('#checkAll');
    if (ca) ca.addEventListener('change', function () {
      var per = ST.size > 0 ? ST.size : filteredRows().length;
      var view = filteredRows().slice((ST.page - 1) * per, (ST.page - 1) * per + per);
      view.forEach(function (r) { ST.sel[r.id] = ca.checked; });
      refreshTable();
    });
    bindRowChecks(card);
    var ps = $('#pageSize');
    if (ps) ps.addEventListener('change', function () {
      ST.size = pageSizeInit(ps.value);
      ST.page = 1;
      FB.setSettings({ pageSize: ST.size });
      refreshTable();
    });
    var pss = $('#printSizeSel');
    if (pss) pss.addEventListener('change', function () {
      ST.printSize = pss.value;
      FB.setSettings({ printSize: ST.printSize });
      applyPrintSize();
      refreshTable();
    });
    drainChunks();
    $$('th[data-sort]', card).forEach(function (th) {
      th.addEventListener('click', function (e) {
        if (e.target.closest('.col-resizer')) return;
        var k = th.getAttribute('data-sort');
        if (ST.sort.key === k) ST.sort.dir = -ST.sort.dir;
        else ST.sort = { key: k, dir: 1 };
        refreshTable();
      });
    });
    // C-9：拖拽列宽并记住
    $$('.col-resizer', card).forEach(function (h) {
      h.addEventListener('mousedown', function (e) {
        e.preventDefault(); e.stopPropagation();
        var th = h.closest('th');
        var startX = e.clientX, startW = th.getBoundingClientRect().width;
        function move(ev) { th.style.width = Math.max(64, startW + ev.clientX - startX) + 'px'; }
        function up() {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          var w = Math.round(th.getBoundingClientRect().width);
          var colW = Object.assign({}, FB.settings().colW || {});
          colW[ST.mod + '.' + h.getAttribute('data-col')] = w;
          FB.setSettings({ colW: colW });
        }
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    });
    // C-5：双击单元格行内编辑
    $$('td[data-k]', card).forEach(function (td) {
      td.addEventListener('dblclick', function () { startInlineEdit(td); });
      // v171：手机上没有 dblclick —— 同一格 350ms 内连点两下，当成双击
      var lastTap = 0;
      td.addEventListener('touchstart', function () {
        var now = Date.now();
        if (now - lastTap <= 350) { lastTap = 0; startInlineEdit(td); }
        else lastTap = now;
      }, { passive: true });
    });
  }

  // 行内编辑：双击表格单元格直接改，回车保存、Esc 放弃
  function startInlineEdit(td) {
    if (td.querySelector('input,select')) return;
    var tr = td.closest('tr');
    if (!tr) return;
    var id = tr.getAttribute('data-id');
    var key = td.getAttribute('data-k');
    var f = FB.fields(ST.mod).filter(function (x) { return x.k === key; })[0];
    if (!f || f.req && false) return;
    var rec = (FB.monthly(ST.mod, ST.month).filter(function (r) { return r.id === id; })[0]) || null;
    if (!rec) return;
    var old = rec[key];
    var html;
    if (f.type === 'select') {
      var opts = FB.fieldOptions(ST.mod, key);
      html = '<select class="inline-input">' + opts.map(function (o) {
        return '<option value="' + esc(o) + '"' + (o === old ? ' selected' : '') + '>' + esc(o) + '</option>';
      }).join('') + '</select>';
    } else if (f.type === 'date') {
      html = '<input class="inline-input" type="date" value="' + esc(String(old || '').slice(0, 10)) + '">';
    } else if (f.type === 'money' || f.type === 'number' || f.type === 'percent') {
      html = '<input class="inline-input num" type="text" inputmode="decimal" value="' + esc(old == null ? '' : old) + '">';
    } else {
      html = '<input class="inline-input" type="text" value="' + esc(old == null ? '' : old) + '">';
    }
    td.innerHTML = html;
    var inp = td.querySelector('.inline-input');
    inp.focus();
    if (inp.select) inp.select();
    var done = false;
    function commit(ok) {
      if (done) return; done = true;
      var v = inp.value;
      var patch = {};
      if (f.type === 'money' || f.type === 'number' || f.type === 'percent') {
        patch[key] = numInput(v);
        if (!isFinite(patch[key])) { toast('「' + f.label + '」不是有效数字：' + v, 'err'); refreshTable(); return; }
      } else patch[key] = v;
      if (ok && String(patch[key]) !== String(old == null ? '' : old)) {
        FB.updateRecord(ST.mod, id, patch);
        toast('已更新「' + f.label + '」');
      }
      refreshTable();
      var kpiBox = $('#content .kpis');
      if (kpiBox) { kpiBox.outerHTML = '<div class="kpis">' + FB.kpi(ST.mod, ST.month).map(kpiHTML).join('') + '</div>'; }
      if (typeof drawModuleCharts === 'function' && ST.mod !== 'overview') drawModuleCharts(MOD[ST.mod]);
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
    });
    inp.addEventListener('blur', function () { commit(true); });
  }

  function onContentClick(e) {
    /* v115：每次点击派发完也自增一次 —— 弹窗类操作不触发整页渲染，
       e2e 里等「rev 变了」比睡固定毫秒稳。用 try/finally 保证抛错也记一笔。 */
    try { onContentClick_(e); }
    finally { window.__rev = (window.__rev || 0) + 1; }
  }
  function onContentClick_(e) {
    var btn = e.target.closest('[data-act],[data-mod]');
    if (!btn) return;
    if (btn.hasAttribute('data-mod')) { go(btn.getAttribute('data-mod')); return; }
    var act = btn.getAttribute('data-act');
    var id = btn.getAttribute('data-id');
    // v66：'n:模块' 是「跳到某个模块」的通用写法（三件事卡片的入口用的就是它）。
    // 以前没人接这个前缀，点「看应付明细」什么都不发生 —— 用户以为是按钮坏了。
    if (act && act.indexOf('n:') === 0) { go(act.slice(2)); return; }
    switch (act) {
      case 'add': openRecord(null); break;
      case 'edit': openRecord(id); break;
      case 'copyMonth': openCopyMonth(); break;
      case 'undoHistory': openUndoHistory(); break;
      case 'todo': openTodo(); break;
      case 'quickAdd': openQuickAdd(); break;
      case 'todayAr': go('receivable'); break;
      case 'todayAp': go('payable'); break;
      case 'todayClose': openWizard(); break;
      case 'todayClaims': openClaims(''); break;
      case 'todayPromise': openPromise(); break;
      /* v168：回看区「N 张单据」—— 这个按钮在内容区里，走内容区的分派，不是全局那个 */
      case 'peekRecs': openPeekRecs(ST.month); break;
      case 'del': confirmDelete(id); break;
      case 'batch': openBatch(); break;
      case 'exportDetail': exportDetail(); break;
      case 'fields': openFields(); break;
      case 'template': downloadTemplate(); break;
      case 'import': openImport(); break;
      case 'export': exportModule(); break;
      case 'exportAll': exportAll(); break;
      case 'add': openRecord(null); break;
      case 'copyMonth': openCopyMonth(); break;
      case 'undoHistory': openUndoHistory(); break;
      case 'todo': openTodo(); break;
      case 'print': printCurrentPage(); break;
      case 'bankRecon': openBankRecon(); break;
      case 'uninvoiced': openUninvoicedList(); break;
      case 'printFull':
        if (typeof printReports !== 'function') { toast('报表还没准备好，稍等一下再试', 'warn'); break; }
        try { printReports('month', { detail: true }); } catch (e) { toast('打印失败了：' + (e && e.message || e), 'warn'); }
        break;
      case 'toggleSettle': toggleSettle(); break;
      case 'backup': openBackup(); break;
      case 'openingImport': openOpeningImport({}); break;
      case 'reports': openReports(); break;
      case 'digest': openDigest(); break;
      case 'closing': openClosing(); break;
      case 'audit': openAudit(); break;
      case 'search': openSearch(); break;
      case 'books': openBooks(); break;
      case 'accessMgr': FB.openAccessMgr(); break;
      case 'masterData': FB.openMasterData(); break;
      case 'parties': openParties(); break;
      case 'trace': openTrace(ST.mod, btn.getAttribute('data-id')); break;
      case 'reconcile': openReconcile(); break;
      case 'monthReview': openMonthReview(); break;
      case 'partyCredit': openCreditList(); break;
      case 'roleGuides': openRoleGuides(); break;
      case 'wizard': openWizard(); break;
      case 'monthEnd': openMonthEnd(); break;
      case 'adjust': openAdjustCenter(ST.month); break;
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
      /* v228：本月收尾「下一步：补齐本月单据」→ 滚到首页五个入口大按钮并闪一下 */
      case 'd5go': {
        var d5box = document.querySelector('#content .d5');
        if (d5box) {
          if (d5box.scrollIntoView) d5box.scrollIntoView({ behavior: 'smooth', block: 'center' });
          d5box.classList.add('d5-flash');
          setTimeout(function () { d5box.classList.remove('d5-flash'); }, 1900);
        } else {
          go('overview');
        }
        break;
      }
      case 'stmtledger': openStmtLedger(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'redinv': openRedInvoice(id); break;
      case 'transit': openTransit(id); break;
      case 'transitlist': openTransitList(); break;
      case 'basis': openBasis(); break;
      case 'editBrand': openBrand(); break;
      case 'page-prev': ST.page = Math.max(1, ST.page - 1); refreshTable(); break;
      case 'page-next': ST.page = ST.page + 1; refreshTable(); break;
      case 'page-go': ST.page = +btn.getAttribute('data-page'); refreshTable(); break;
      case 'clearSearch': ST.q = ''; ST.page = 1; render(); break;
      case 'trendN':
        ST.trendN = +btn.getAttribute('data-n') || 6;
        FB.setSettings({ trendN: ST.trendN });
        render();
        break;
      case 'dup': duplicateSaved(id); break;
      case 'billcmp': openBillCompare(); break;
      case 'vatsheet': openVatSheet(); break;
      case 'agingpay': openPayAging(); break;
      case 'payterms': openPayTerms(); break;
      case 'gencit': openGenCit(); break;
      case 'paycmp': openPayCompare(); break;
      case 'stmt': openStatement(ST.mod, btn.getAttribute('data-party')); break;
      case 'payExp': doPayExpense(id); break;
      case 'bankMatch': doBankMatch(); break;
      case 'budgetAlert': openBudgetAlert(); break;
      case 'budgetVersions': openBudgetVersions(); break;
      case 'shortcuts': openShortcuts(); break;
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
      case 'writeoff': openWriteOff(ST.mod, id); break;
      case 'settleFull': doSettleFull(ST.mod, id); break;
      case 'settleParty': openSettleParty(ST.mod, id); break;
      case 'settleFlatDoc': openSettleFlatDoc(ST.mod, id); break;
      case 'advance': openAdvance(); break;
      case 'prepaid': openPrepaid(); break;
      case 'claims': openClaims(ST.mod === 'payable' ? 'out' : (ST.mod === 'receivable' ? 'in' : '')); break;
      case 'custterm': openCustTerms(); break;
      case 'exppay': openExpToPay(); break;
      case 'dupcheck': openDupCheck(); break;
      case 'gensur': openGenSurtax(); break;
      case 'healthCheck': FB.openHealthCheck(); break;
      case 'dimArchive': FB.openDimArchive(); break;
      case 'idleArchive': FB.openIdleArchive(); break;
      case 'unifiedImport': FB.openUnifiedImport(); break;
      case 'closeCenter': FB.openCloseCenter(); break;
      case 'recurring': FB.openRecurring(); break;
      case 'auditTrail': FB.openAuditTrail(); break;
      case 'consolidation': FB.openConsolidation(); break;
      case 'genvat': openGenVat(); break;
      case 'vatdetail': openVatDetail(); break;
      case 'certify': openCertify(); break;
      case 'nobill': openNoBill(); break;
      case 'nobillrate': openNoBillRate(); break;
      case 'shareholder': openShareholder(); break;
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
      case 'paywait': openPayWait(); break;
      case 'cashfc': openForecast(); break;
      case 'batchPay': openBatchPay(); break;
      case 'materials': openMaterials(); break;
      case 'owners': openOwners(); break;
      case 'forecastCalc': openForecast(); break;
      case 'selAllFiltered': selAllFiltered(); break;
    }
  }
