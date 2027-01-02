  /* ---------------- 启动 ---------------- */
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  Chart.defaults.color = C.muted;
  Chart.defaults.animation.duration = 520;

  shell();
  render();

  /* v18：上次写盘没写完（配额满 / 直接关标签页）—— 先提醒，别让人拿半截数据做决策 */
  /* v79：保存失败横幅。只挂一条（重复失败不叠加），带明确出口 ——
     先导备份、再清理旧月份或换台机器，而不是让用户对着「空间不足」四个字发愣。 */
  function saveFailedBar() {
    try {
      if (document.querySelector('.health-bar.save-fail')) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var mbTxt = '';
      try {
        var si = FB.storageInfo();
        mbTxt = '（本机已用 ' + si.mb + ' MB / 5 MB）';
      } catch (e) { }
      var bar = document.createElement('div');
      bar.className = 'health-bar err save-fail';
      bar.innerHTML = '⚠ 保存没写进去：本机存储空间可能已满' + esc(mbTxt) +
        '。这次改的内容只在这一页里，关掉就没了 —— 先导一份备份，再清理旧月份或换个浏览器。' +
        '<button class="btn ghost sm" data-act="backup">先导一份备份</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
    } catch (e) { }
  }

  (function bootInterrupted() {
    try {
      if (!FB.saveInterrupted || !FB.saveInterrupted()) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var bar = document.createElement('div');
      bar.className = 'health-bar err';
      bar.innerHTML = '⚠ 上次保存没有写完（可能是存储空间不足，或页面被直接关掉），当前数据可能不完整。' +
        '<button class="btn ghost sm" data-act="backup">先导一份备份</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
    } catch (e) { }
  })();

  /* v18：启动时静默跑一次勾稽。真核对不通过就在顶部挂一条黄条 ——
     数据被导入/手改弄坏时，用户不该等到自己想起来去点「数据校验」才发现。 */
  (function bootHealth() {
    try {
      var r = FB.reconcileCached(ST.month);
      if (!r || r.noData || !r.failedCross) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var bar = document.createElement('div');
      bar.className = 'health-bar';
      bar.innerHTML = '⚠ 数据勾稽发现 <b>' + r.failedCross + '</b> 项不平' +
        '<span class="hb-sub">（' + esc(r.month || ST.month) + ' · 共 ' + r.total + ' 项检查）</span>' +
        '<button class="btn ghost sm" data-act="reconcile">查看明细</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
    } catch (e) { }
  })();

  /* P0-1：多标签页同步 —— 另一标签页写盘后，本页重新加载数据并提示，避免静默互相覆盖
     v239：① 被动同步用 reload({fromOther:true})，不再回写自己的旧内存态（那是覆盖对方的元凶）；
           ② 本页有未保存改动时不再静默 reload，改为挂一条冲突条，让用户决定「用对方那份」还是「顶掉对方」。 */
  var conflictBar = null;
  function showConflictBar(info) {
    try {
      if (conflictBar && document.body.contains(conflictBar)) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var bar = document.createElement('div');
      bar.className = 'health-bar err conflict-bar';
      bar.innerHTML = '⚠ 另一个标签页（' + esc(String(info.other || '').slice(-5)) + '）也改了这本账，' +
        '刚才的保存把对方的改动盖掉了。两边的数据不会自动合并 ——' +
        '<button class="btn ghost sm" data-act="useOther">用对方那份（放弃本页改动）</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
      conflictBar = bar;
    } catch (e) { }
  }
  function hasLocalDirty() {
    /* v288：问本页自己有没有没落盘的改动（FB.hasPending 读的是 01-外壳.js 里的内存 dirty）。
       以前读盘上的 ::dirty，那是写盘方的「正在写」标记、两个标签共享 —— 对方写到一半时
       这边恰好收到指针事件，就会误判成「本页也有改动」，走冲突提示而不自动同步。 */
    try { if (FB.hasPending) return !!FB.hasPending(); } catch (e) { return false; }
    try { return !!localStorage.getItem(FB.bookKey() + '::dirty'); } catch (e) { return false; }
  }
  FB.onConflict = function (info) { showConflictBar(info || {}); };
  /* v287：跨标签同步只认「写盘完成的指针 key」，不认 ::dirty / ::meta / ::rec::* 中间态。
     一次 save() 会连写 dirty、15 个分片、meta、指针、books 再删 dirty；旧版对每一个
     key 都 reload + toast，两个标签页同时打开时，render() 里的 rememberView() 又会
     setSettings({lastMod,lastMonth}, true) 防抖写盘 —— 于是两边一收一写无限乒乓，
     屏幕不断叠「检测到另一个标签页修改了数据」。只监听最终指针，一次落盘只同步一次。 */
  var lastSyncAt = 0, lastSyncBy = '';
  window.addEventListener('storage', function (e) {
    if (!e.key || e.key.indexOf('FIN_WORKBENCH_V2') !== 0) return;
    // 另一个标签页切了账套：整页刷新最省事，避免两套数据混在一个页面里
    if (e.key === 'FIN_WORKBENCH_V2::cur') { location.reload(); return; }
    if (e.key === 'FIN_WORKBENCH_V2::books') return;
    // 只认当前账套的落盘指针；写盘中间态不触发同步
    if (e.key !== FB.bookKey()) return;
    if (!e.newValue && !e.oldValue) return;
    var ptr = null;
    try { ptr = JSON.parse(e.newValue || '{}'); } catch (e0) { }
    var by = (ptr && ptr.by) || '';
    var t = (ptr && ptr.t) || '';
    // 同一指针不重复提示（storage 事件本身不会回传给写入方标签页）
    if (by && by === lastSyncBy && t && t === lastSyncAt) return;
    lastSyncBy = by;
    lastSyncAt = t;
    /* v239：如果本页此刻也有没落盘的改动，直接 reload 会把这份改动冲掉 ——
       不静默同步，提示用户自己选（下方按钮「用对方那份」才真正 reload）。 */
    if (hasLocalDirty()) {
      showConflictBar({ other: by, at: t });
      return;
    }
    try {
      FB.reload({ fromOther: true });
      FB.clearUndo();
      if (ST.month && FB.MONTHS.indexOf(ST.month) < 0) ST.month = FB.latestMonth();
      render(true);
      toast('检测到另一个标签页修改了数据，已自动同步', 'warn');
    } catch (err) {
      toast('另一标签页更新了数据，请手动刷新页面', 'err');
    }
  });

  /* v24：手机上「展开本行全部字段」与工具栏「更多」——纯视图切换，不碰数据 */
  document.addEventListener('click', function (e) {
    var more = e.target.closest && e.target.closest('[data-act="rowMore"]');
    if (more) {
      var tr = more.closest('tr');
      var on = tr.classList.toggle('expanded');
      more.setAttribute('aria-expanded', on ? 'true' : 'false');
      more.setAttribute('title', on ? '收起' : '展开全部字段');
      return;
    }
    var tb = e.target.closest && e.target.closest('[data-act="tbMore"]');
    if (tb) {
      var bar = $('#toolbar');
      var open = bar.classList.toggle('open');
      tb.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  });

  /* P1-4 / P3：全局快捷键 —— Ctrl/⌘+Z 撤销、Ctrl/⌘+S 立即保存、Ctrl/⌘+K 搜索、Ctrl/⌘+M 选月 */
  // E3（v23）：Alt+N 在当前模块新增一条，Alt+Enter 在表单里「保存并继续」
  // 说明：Ctrl+N 被浏览器占着（新开窗口），拦不住，所以用 Alt+N。
  document.addEventListener('keydown', function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    var kk = (e.key || '').toLowerCase();
    if (kk === 'n') {
      if (document.querySelector('.mask.on')) return;
      if (ST.mod === 'overview' || !FB.fields(ST.mod).length) return;
      e.preventDefault();
      openRecord(null);
      return;
    }
    if (kk === 'q') {
      if (document.querySelector('.mask.on')) return;
      e.preventDefault();
      openQuickAdd();
      return;
    }
    if (e.key === 'Enter') {
      var nb = document.querySelector('.modal #saveNext');
      if (nb) { e.preventDefault(); nb.click(); }
    }
  });

  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    var tag = (e.target && e.target.tagName) || '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    var key = (e.key || '').toLowerCase();
    if (key === 's') {
      e.preventDefault();
      // v24：表单开着时 Ctrl+S 应该是「存这张单」，不是「刷一下存储」
      var fm = document.querySelector('.mask.on .modal');
      if (fm) {
        var sb = fm.querySelector('#saveNext') || fm.querySelector('.modal-foot .btn.primary');
        if (sb) { sb.click(); return; }
      }
      FB.flush(); toast('已保存到本机'); return;
    }
    if (key === 'z' && !typing) {
      if (!FB.canUndo()) { toast('没有可撤销的操作', 'warn'); return; }
      e.preventDefault();
      var lbl = FB.undoLabel();
      var r = FB.undo();
      if (r) { ST.sel = {}; render(); if (r.skipped) toast(r.label, 'warn'); else toast('已撤销：' + lbl); }
      return;
    }
    if (key === 'k') {
      // v20：Ctrl/⌘+K 打开命令面板——既能跳功能，也能搜记录（原来的全局搜索在这里）
      e.preventDefault();
      openPalette();
      return;
    }
    if (key === 'm') { e.preventDefault(); openMonthPicker(); return; }
  });

  // v24：`/` 直接跳到搜索框（不在输入框里、没有弹窗时）
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    if (document.querySelector('.mask.on')) return;
    var si = $('#searchInput');
    if (!si) return;
    e.preventDefault();
    si.focus();
    si.select();
  });

  try { setTimeout(gcAttachments, 2500); } catch (e) { }

  // P2-1：PWA —— 只有 https（线上）才注册 Service Worker，本地 file:// 双击打开不受影响
  try {
    var secureOrigin = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if ('serviceWorker' in navigator && secureOrigin) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* 离线能力不可用不影响主功能 */ });
      });
    }
  } catch (e) { }

  /* v293：app 大闭包里的通用 UI 助手挂到 FB，供 v292/v293 等独立章节模块调用
     （这些模块在文件拼接次序上排在大闭包之后，不能裸调 modal / closeModal / toast / esc） */
  FB.modal = modal;
  FB.closeModal = closeModal;
  FB.toast = toast;
  FB.esc = esc;
  /* v294：部门档案弹窗（基础资料设置里要能直达；31/32 是独立 IIFE，拿不到这里的局部函数） */
  FB.openOwners = openOwners;

  window.FBApp = {
    openPeekRecs: openPeekRecs,
  openPromise, openChase, openPayWait, openPayCal, openMode, renderNav, go: go, state: ST, render: render, toast: toast, openMonthPicker: openMonthPicker, openWizard: openWizard, openCloseCheck: openCloseCheck, openClaims: openClaims, openDunning: openDunning,
  closeAllModals: function () { while (modalStack.length) closeModal(modalStack[modalStack.length - 1]); },
  openPackImport: openPackImport, packTemplateSheets: packTemplateSheets, packNotes: PACK_NOTES, XL: XL,
  openCashImport: openCashImport, cashTemplateSheets: cashTemplateSheets, cashNotes: CASH_NOTES,
  openOpeningImport: openOpeningImport, openingTemplateSheets: openingTemplateSheets, openingNotes: OPENING_NOTES,
  /* v221：建账向导的测试 / 演练入口（里面有「谁在用这套账」） */
  openInit: openInit,
  openTemplateCenter: openTemplateCenter, openSearch: openSearch, openBillCompare: openBillCompare, openPayCompare: openPayCompare,
  /* v166：给 e2e / 教程演练一个确定入口（空态里那个「去导入一批」按钮背后就是它） */
  openStmtBatches: openStmtBatches, openStmtImport: openStmtImport, openUninvoicedList: openUninvoicedList, openBankRecon: openBankRecon,
  /* v225：调整凭证管理入口（侧栏工具项「调整凭证」/ 经营摘要里的按钮都走它） */
  openAdjustCenter: openAdjustCenter };
})();
