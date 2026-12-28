  /* ---------------- 消息 ---------------- */
  var toastTimer;
  function toast(msg, type, opt) {
    var host = $('#toasts');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.setAttribute('role', type === 'err' ? 'alert' : 'status');
    var html = '<span class="toast-dot"></span><span>' + esc(msg) + '</span>';
    // v16：大额操作（一次补提几百条折旧）在提示条上给一个「撤销」，不用再回头找弹窗按钮
    if (opt && opt.action) html += '<button class="toast-act" type="button">' + esc(opt.action) + '</button>';
    el.innerHTML = html;
    host.appendChild(el);
    var life = (opt && opt.action) ? 8000 : 2400;
    if (opt && opt.action) {
      el.querySelector('.toast-act').addEventListener('click', function () {
        el.remove();
        try { if (opt.onAction) opt.onAction(); } catch (e) { /* 撤销失败不阻塞界面 */ }
      });
    }
    setTimeout(function () { el.classList.add('out'); }, life);
    setTimeout(function () { el.remove(); }, life + 500);
  }

  var dirty = false;
  /* v94：审计日志超出保留条数的那部分，搬进 IndexedDB 归档（别丢）。
     放在「已保存」回调里做，因为它一定在 logAudit 之后跑；失败就静默 ——
     归档是锦上添花，不能因为它没搬成就不让人存账。 */
  var AUDIT_ARCHIVE_ID = 'auditArchive', AUDIT_ARCHIVE_MAX = 50000;
  var auditArchivedCount = -1;      // -1 = 还没读过
  function archiveAuditOverflow() {
    var rows;
    try { rows = FB.takeAuditOverflow ? FB.takeAuditOverflow() : []; } catch (e) { rows = []; }
    if (!rows || !rows.length) return;
    idbGet(AUDIT_ARCHIVE_ID).then(function (cur) {
      var list = (cur && cur.rows) ? cur.rows.concat(rows) : rows.slice();
      if (list.length > AUDIT_ARCHIVE_MAX) list = list.slice(list.length - AUDIT_ARCHIVE_MAX);
      return idbPut({ id: AUDIT_ARCHIVE_ID, rows: list, updatedAt: new Date().toISOString(), count: list.length });
    }).then(function (o) {
      auditArchivedCount = o.count;
    }).catch(function () { /* 归档失败不打扰用户 */ });
  }
  function loadAuditArchive() {
    return idbGet(AUDIT_ARCHIVE_ID).then(function (cur) {
      var list = (cur && cur.rows) || [];
      auditArchivedCount = list.length;
      return list;
    }).catch(function () { auditArchivedCount = 0; return []; });
  }
  var dirty = false;
  FB.onSaved = function () {
    dirty = false;
    archiveAuditOverflow();
    var pill = $('#savePill');
    if (pill) {
      pill.className = 'save-pill';
      pill.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>数据已保存';
      pill.title = '全部更改已写入本机浏览器 · ' + new Date().toLocaleTimeString('zh-CN');
    }
  };
  FB.onDirty = function () {
    dirty = true;
    var pill = $('#savePill');
    if (pill) {
      pill.className = 'save-pill dirty';
      pill.innerHTML = '<span class="dot-warn"></span>有未保存更改';
      pill.title = '自动保存已关闭，请点此手动保存';
    }
  };
  /* v288：本标签页还有没有没落盘的改动。只读本页内存的 dirty ——
     盘上的 ::dirty 是「上一次写盘写到一半」的共享标记，别的标签正在写的时候会闪一下，
     拿它判断「本页有没有改动」会把正常同步误当成冲突。 */
  FB.hasPending = function () { return !!dirty; };
  /* v96 P0-3：把浏览器真实配额探出来，别再用写死的 5MB。
     navigator.storage.estimate() 给出的是「本站可用总额度」，Chrome 常是 10MB+ 或磁盘的 60%，
     Safari 私有模式可能只有几百 KB。探测失败（老浏览器、权限被拒）就保持原 5MB 估算。
     探到之后存进核心层，storageUsage() 下次调用就用真实值，面板不用改。 */
  (function probeQuota() {
    try {
      if (!(navigator.storage && navigator.storage.estimate)) return;
      navigator.storage.estimate().then(function (est) {
        // estimate 的 quota 包含 IndexedDB 等全部存储，localStorage 的实际上限通常远小于它，
        // 所以取「估算值」与「5MB 下限」里较大的那个做参照，避免把额度报得过宽。
        var q = est && +est.quota || 0;
        if (q > 0) FB.setStorageQuota(Math.max(q, 5 * 1024 * 1024));
      }).catch(function () { /* 拿不到就沿用 5MB */ });
    } catch (e) { /* 隐私模式直接抛，忽略 */ }
  })();

  FB.onError = function (m) {
    toast(m, 'err');
    // v79：写盘失败意味着「改的东西只在内存里」，一条几秒就消失的 toast 太轻了 ——
    // 关掉页面就没了，得挂一条持久横幅，并给一个「先导备份」的出口。
    if (/写入失败|空间不足|quota/i.test(String(m || ''))) saveFailedBar();
  };

  /* v241：localStorage 的 5 MB 用完时，核心层会把整本账改存进「大容量库（IndexedDB）」。
     数据没丢、能继续记 —— 但这不是「扩容到无上限就万事大吉」，得让用户知道三件事：
     ① 现在存在哪；② 换电脑/清浏览器数据会一起没（所以还是要备份）；③ 别再按 5MB 去清老数据。 */
  FB.onIdbFallback = function () {
    toast('本机 5 MB 用完了，已自动把账改存到「大容量库」，数据没丢，可以继续记', 'warn');
    try {
      if (document.querySelector('.health-bar.idb-fallback')) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var bar = document.createElement('div');
      bar.className = 'health-bar idb-fallback';
      bar.innerHTML = 'ℹ 本机 5 MB 已满，账已自动改存到<b>大容量库（IndexedDB）</b> —— 数据没丢，可以照常记。' +
        '但它和原来一样<b>只在这台电脑这个浏览器里</b>，换电脑 / 清浏览器数据会一起消失，建议现在导一份备份。' +
        '<button class="btn ghost sm" data-act="backup">导一份备份</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
      // 保存失败横幅（如果说的是空间不足）此时已不准确 —— 摘掉，换成这条
      var sf = document.querySelector('.health-bar.save-fail');
      if (sf) sf.parentNode && sf.parentNode.removeChild(sf);
    } catch (e) { }
  };

  /* v202：界面显示程序版本号 + 点一下查有没有新版。
     读的是同一份 index.html 里的 `VERSION = N`，所以它反映「服务器上现在的版本」；
     和页面自己跑的 FB.version 一比，就知道有没有更新到。带 ts 参数绕开 Service Worker 缓存。 */
  function checkUpdate() {
    var el = $('#sideVer');
    if (!el) return;
    var cur = +FB.version || 0;
    var restore = function (txt, tip) {
      el.textContent = txt;
      if (tip) el.title = tip;
    };
    el.textContent = '检查中…';
    fetch('./index.html?ts=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (t) {
        var m = t.match(/VERSION\s*=\s*(\d+)/);
        var latest = m ? +m[1] : 0;
        if (!latest) { restore('v' + cur, '没从页面里读到版本号，稍后再试'); return; }
        if (latest > cur) {
          restore('v' + cur + ' → v' + latest + ' · 点我刷新', '发现新版 v' + latest + '，点这里刷新到新版');
          el.classList.add('newer');
          el.onclick = function () { location.reload(); };
          toast('发现新版 v' + latest + '，点左下角版本号刷新', 'ok');
        } else {
          restore('v' + cur, '已是最新（服务器上也是 v' + latest + '）· 点一下再查');
          toast('已是最新版本 v' + cur, 'ok');
        }
      })
      .catch(function () {
        restore('v' + cur, '网络不通，查不了更新（离线使用不受影响）· 点一下再试');
        toast('查更新失败：网络不通（离线使用不受影响）', 'err');
      });
  }

  /* ---------------- 外壳 ---------------- */
  function shell() {
    var s = FB.settings();
    document.body.innerHTML =
      '<div class="app">' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="brand">' +
      '<div class="brand-mark">财</div>' +
      '<div class="brand-text"><div class="brand-title" id="brandTitle">' + esc(s.title) + '</div>' +
      '<div class="brand-badge" id="brandBadge">' + esc(s.brand) + '</div>' +
      '<div class="brand-sub" id="brandSub">' + esc(s.subtitle) + '</div></div>' +
      '</div>' +
      '<nav class="nav" id="nav"></nav>' +
      '<div class="side-foot"><button class="mode-pill" id="modePill" type="button" data-act="mode" title="切换基本 / 完整模式">' +
      '<span class="live-dot"></span><span id="modePillText">完整模式</span></button>' +
      '<span class="side-note">数据保存在本机浏览器</span>' +
      '<span class="side-ver" id="sideVer" role="button" tabindex="0" title="当前版本 v' + FB.version + ' · 点一下检查有没有新版">v' + FB.version + '</span></div>' +
      '</aside>' +
      '<div class="scrim" id="scrim"></div>' +
      '<button class="fab" type="button" data-act="quickAdd" aria-label="记一笔" title="记一笔：收入 / 费用 / 收款 / 付款（Alt+Q）">' +
      '<svg viewBox="0 0 16 16" width="22" height="22"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
      '<span class="fab-lb">记一笔</span></button>' +
      '<main class="main">' +
      '<header class="topbar">' +
      '<button class="nav-toggle" type="button" data-act="nav" aria-label="展开模块列表" aria-controls="sidebar"><span></span><span></span><span></span></button>' +
      '<div class="topbar-left">' +
      '<div class="eyebrow">FINANCIAL OPERATING SYSTEM</div>' +
      '<h1 class="page-title" id="pageTitle">财务总览</h1>' +
      '<p class="page-sub" id="pageSub"></p>' +
      '</div>' +
      '<div class="topbar-right">' +
      '<button class="save-pill" id="savePill" type="button"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>数据已保存</button>' +
      '<label class="switch" title="关闭后需手动保存"><input type="checkbox" id="autoSave"' + (s.autoSave ? ' checked' : '') + '><span class="track"></span><span class="switch-label">自动保存</span></label>' +
      '</div>' +
      '</header>' +
      '<div class="toolbar" id="toolbar"></div>' +
      '<div class="content" id="content"></div>' +
      '</main>' +
      '</div>' +
      '<div class="toasts" id="toasts" aria-live="polite" aria-atomic="false"></div>';

    renderNav();

    $('#autoSave').addEventListener('change', function (e) {
      FB.setSettings({ autoSave: e.target.checked });
      if (e.target.checked) { FB.flush(); toast('已开启自动保存'); }
      else { FB.onDirty(); toast('已关闭自动保存，改完记得手动保存'); }
    });
    $('#savePill').addEventListener('click', function () {
      FB.flush();
      toast('已保存到本机浏览器');
      FB.onSaved();
      dirty = false;
    });
    $('#scrim').addEventListener('click', closeNav);
    var sideVer = $('#sideVer');
    if (sideVer) {
      sideVer.addEventListener('click', checkUpdate);
      sideVer.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); checkUpdate(); }
      });
    }
    $('#nav').addEventListener('click', function (e) {
      var hd = e.target.closest('[data-navgroup]');
      if (hd) {
        var gk = hd.getAttribute('data-navgroup');
        // v42：窄屏下工具组是「会话级折叠」的，点一下就解除
        if ((window.innerWidth || 0) <= 920 && !ST._navToolOpen) ST._navToolOpen = true;
        FB.toggleNavGroup(gk); renderNav(); return;
      }
      var b = e.target.closest('[data-mod]');
      if (!b) return;
      go(b.getAttribute('data-mod'));
      closeNav();
    });
    $('#nav').addEventListener('click', function (e) {
      var act = e.target.closest('[data-act]');
      if (act && act.getAttribute('data-act') === 'backup') { closeNav(); openBackup(); return; }
    });
    // v76：存储计量那一条是 role=button + tabindex=0，键盘用户能聚焦却按不动 —— 补上回车/空格。
    $('#nav').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      var act = e.target.closest('[data-act="backup"]');
      if (!act) return;
      e.preventDefault();
      closeNav(); openBackup();
    });
    document.addEventListener('keydown', function (e) {
      // C-7：? 打开快捷键面板
      if (e.key === '?' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || ''))) {
        e.preventDefault(); openShortcuts(); return;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        var sb = document.querySelector('.modal #saveRec, .modal #payOk, .modal #bcSave');
        if (sb) { e.preventDefault(); sb.click(); return; }
      }
      if (e.key === 'Escape') { closeModal(); closeNav(); }
    });
  }

  /* v168：回看区「N 张单据」点开 —— 到底是哪几张、谁录的、金额多少。
     只读：点行开原单看，但这里不给改（这个月本来就记不了账）。 */
  function openPeekRecs(month) {
    var mm = String(month || ST.month);
    var list = FB.monthRecs(mm);
    var sum = list.filter(function (x) { return !x.void; }).reduce(function (a, x) {
      return a + (x.kind === 'expense' ? -x.amount : x.amount);
    }, 0);
    var body = '<div class="rpt-note-s" style="margin:0 0 10px">这是建账之前（' + esc(U.mLabel(mm)) + '）的单据，'
      + '余额和报表都按它们算 —— 只是这里补不了新单。点任意一行能打开原单看。</div>'
      + (list.length
        ? '<table class="tbl sm"><thead><tr><th>日期</th><th>类型</th><th>往来单位</th><th>事项</th>'
          + '<th class="ta-r">金额</th><th>状态</th></tr></thead><tbody>'
          + list.map(function (x) {
            return '<tr' + (x.void ? ' class="dim"' : '') + ' data-pkrec="' + esc(x.id) + '">'
              + '<td>' + esc(String(x.date).slice(5)) + '</td>'
              + '<td>' + esc(x.name) + '</td>'
              + '<td>' + esc(x.party || '—') + '</td>'
              + '<td>' + esc(x.title || '—') + '</td>'
              + '<td class="ta-r">' + moneyFmt(x.amount) + '</td>'
              + '<td>' + esc(x.void ? '已作废' : '已完成') + '</td></tr>';
          }).join('')
          + '</tbody></table>'
          + '<div class="rpt-note-s">共 ' + list.length + ' 张，其中作废 '
          + list.filter(function (x) { return x.void; }).length + ' 张；'
          + '收入 − 费用 合计 <b>' + moneyFmt(sum) + '</b>（只是这个月的，不含别的月份）</div>'
        : '<div class="bc2-empty">这个月一张单都没有。</div>');
    var mask = modal({
      eyebrow: '建账前 · 只读',
      title: U.mLabel(mm) + ' 的单据',
      sub: '共 ' + list.length + ' 张，' + (list.filter(function (x) { return x.void; }).length) + ' 张已作废。点任意一行能打开原单。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (list.length ? '<button class="btn primary" id="pkFormal">把这 ' + list.length + ' 张纳入正式账期</button>' : '')
    });
    /* v169：光看没用 —— 这些单本来就是导入的历史数据，把启用月提到这个月，
       它们就从「回看」变成正式账期里的单，之后想补新单也能直接补。 */
    var pf = mask.querySelector('#pkFormal');
    if (pf) pf.addEventListener('click', function () {
      closeModal(mask);
      var cm = modal({
        eyebrow: '确认',
        title: '把启用月提前到 ' + U.mLabel(mm) + '？',
        sub: '这 ' + list.length + ' 张单不复制、不重算，余额口径不变；只是这个月从「只能看」变成「可以补新单」。',
        body: '<div class="rpt-note-s" style="margin:0 0 8px">单据：'
          + esc(list.map(function (x) { return String(x.date).slice(5) + ' ' + (x.party || x.title || '') + ' ' + moneyFmt(x.amount); }).slice(0, 8).join('；'))
          + (list.length > 8 ? ' 等 ' + list.length + ' 张' : '') + '</div>'
          + '<div class="rpt-note-s">期初余额还是按 <b>' + esc(U.mLabel(FB.bookStartMonth())) + '</b> 那份记的；'
          + '提前之后它仍然算在正式账期的头一个月。改错了可以用「撤销」退回。</div>',
        footer: '<button class="btn ghost" data-close>不改</button><button class="btn primary" id="pkGo">确认提前</button>'
      });
      var go = cm.querySelector('#pkGo');
      if (go) go.addEventListener('click', function () {
        var res = FB.setBookStart(mm);
        closeModal(cm);
        if (!res || !res.ok) { toast('没改成：' + ((res && res.msg) || '未知原因'), 'warn'); return; }
        ST.month = mm; ST.page = 1; ST.sel = {};
        render();
        toast('启用月已从 ' + res.from + ' 提到 ' + res.to + '，这个月可以补新单了', 'ok');
      });
    });
    mask.addEventListener('click', function (e) {
      var tg = e.target.closest ? e.target.closest('[data-pkrec]') : null;
      if (!tg) return;
      var rid = tg.getAttribute('data-pkrec');
      var hit = list.filter(function (x) { return x.id === rid; })[0];
      closeModal(mask);
      /* 先把模块切到这张单所属的模块，再开原单 ——
         否则 openRecord 会按当前模块（比如总览）去取，弹出来的是「编辑财务总览记录」 */
      if (hit && hit.kind) {
        ST.mod = hit.kind;
        ST.page = 1; ST.q = ''; ST.sel = {};
        render();
      }
      if (typeof openRecord === 'function') openRecord(rid);
    });
  }

  function openNav() { document.body.classList.add('nav-open'); }
  function closeNav() { document.body.classList.remove('nav-open'); }

  function navCountHtml(n, cls) {
    if (!n) return '';
    var t = n > 99 ? '99+' : String(n);
    return '<span class="nav-count' + (cls ? ' ' + cls : '') + '">' + t + '</span>';
  }
  function navItem(k, badge, name, count) {
    return '<button class="nav-item" data-mod="' + k + '"><span class="nav-badge">' + esc(badge) + '</span>' +
      '<span class="nav-label">' + esc(name) + '</span>' + navCountHtml(count) + '</button>';
  }
  // 一组 = 组标题 + 可折叠的子项。收起用 CSS display:none（不删 DOM）：
  // 全局搜索、快捷键、「#nav [data-mod] 共 15 个」这类断言都依赖 DOM 里始终齐全。
  function navGroupHtml(g, kind) {
    var sum = g.items.reduce(function (a, it) { return a + (it.count || 0); }, 0);
    var sub = g.items.map(function (it) {
      if (kind === 'mod') return navItem(it.k, it.badge, it.name, it.count);
      return '<button class="nav-item nav-tool" data-act="' + it.k + '">' +
        '<span class="nav-badge ghost">' + esc(it.badge) + '</span>' +
        '<span class="nav-label">' + esc(it.label) + '</span>' +
        navCountHtml(it.count, it.k === 'reconcile' ? 'hot' : '') + '</button>';
    }).join('');
    return '<div class="nav-group' + (g.open ? '' : ' closed') + '" data-gk="' + g.k + '">' +
      '<button class="nav-head" data-navgroup="' + g.k + '" aria-expanded="' + (g.open ? 'true' : 'false') + '">' +
      '<span class="nav-head-name">' + esc(g.name) + '</span>' +
      (g.open ? '' : navCountHtml(sum)) +
      '<span class="nav-caret" aria-hidden="true">▾</span></button>' +
      '<div class="nav-sub">' + sub + '</div></div>';
  }
  function renderNav() {
    var s = FB.settings();
    var m = ST.month || FB.latestMonth();
    var mods = FB.navGroups(m), tools = FB.toolGroups(m);
    /* v226：基本模式的「日常五个入口」放最上面（一人财务先看到每天要点的五个），
       其余工具组仍在模块下面。完整模式没有 daily 组，顺序不变。 */
    var daily = tools.filter(function (g) { return g.k === 'daily'; });
    var restTools = tools.filter(function (g) { return g.k !== 'daily'; });
    var html = '';
    html += navItem('overview', '总', '财务总览');
    html += daily.map(function (g) { return navGroupHtml(g, 'tool'); }).join('');
    html += mods.map(function (g) { return navGroupHtml(g, 'mod'); }).join('');
    html += '<div class="nav-sep"></div>';
    // v42 D2：手机上侧栏 34 项、可视只有 11 项 —— 工具组默认收起，先看模块。
    // 用会话级标记 ST._navToolOpen 而不是存库，免得把桌面端的展开状态也改掉。
    var narrow = (window.innerWidth || 0) <= 920;
    html += restTools.map(function (g) {
      var gg = g;
      if (narrow && !ST._navToolOpen && !(FB.settings().navOpen || {})[g.k]) {
        gg = { k: g.k, name: g.name, items: g.items, open: false, count: g.count };
      }
      return navGroupHtml(gg, 'tool');
    }).join('');
    // v73：侧栏底部一条「本机已用 / 5MB」，快满时变黄变红，点一下去备份
    var si = FB.storageInfo ? FB.storageInfo() : null;
    if (si) {
      var lv = si.pct >= 0.85 ? 'bad' : (si.pct >= 0.6 ? 'warn' : '');
      html += '<div class="st-mini ' + lv + '" data-act="backup" role="button" tabindex="0" title="本机存储 ' + si.mb + ' MB / 5 MB，点一下去备份">' +
        '<span>本机 ' + si.mb + 'MB</span><span class="st-mini-bar"><i style="width:' + Math.min(100, Math.round(si.pct * 100)) + '%"></i></span></div>';
    }
    $('#nav').innerHTML = html;
    $$('#nav [data-mod]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mod') === ST.mod);
    });
    var mi = FB.modeInfo();
    ST._modeRendered = mi.mode;
    var pill = $('#modePillText');
    if (pill) pill.textContent = mi.name;
    var pillBox = $('#modePill');
    if (pillBox) pillBox.setAttribute('data-mode', mi.mode);
    $('#brandTitle').textContent = s.title;
    $('#brandBadge').textContent = s.brand;
    $('#brandSub').textContent = s.subtitle;
  }

  /* ---------------- 跳转 ---------------- */
  function go(k) {
    /* v232：日常五个入口 / 待办 / 三件事这类跳转，若目标模块只是被用户在「模块管理」里关了
       （当前模式本来有它），就顺手重新打开再进 —— 入口还在、点一下却弹回总览，看着像坏了。 */
    var _reopened = false;
    if (k !== 'overview' && FB.moduleOffReason && FB.moduleOffReason(k) === 'switch') {
      _reopened = FB.setModuleEnabled(k, true);
      if (_reopened && typeof toast === 'function') toast('「' + FB.moduleName(k) + '」之前在模块管理里关掉了，已重新打开', 'ok');
    }
    ST.mod = k; ST.page = 1; ST.q = ''; ST.sel = {}; ST.hl = null;
    // 跳进收起分组里的模块时，先把这一组展开（否则高亮项在 display:none 里，用户会以为没跳过去）
    var gk = FB.navGroupOf(k);
    if (gk && !FB.isNavOpen(gk)) { FB.setNavOpen(gk, true); renderNav(); }
    else if (_reopened) renderNav();
    render();
  }

  /* ---------------- 主渲染 ---------------- */
  // P3-2：全局错误兜底 —— 任何一处抛异常都不该让页面变白屏
  function crashBar(msg) {
    try {
      var bar = document.getElementById('crashBar');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'crashBar';
        bar.className = 'crash-bar';
        bar.setAttribute('role', 'alert');
        document.body.appendChild(bar);
      }
      bar.innerHTML = '<span class="crash-txt">⚠ 页面出错了：' + esc(String(msg || '未知错误').slice(0, 160)) +
        '。数据还在本机，建议先导出备份再刷新。</span>' +
        '<span class="crash-act"><button class="btn sm ghost" id="crashDl">导出备份</button>' +
        '<button class="btn sm primary" id="crashReload">刷新页面</button></span>';
      var dl = document.getElementById('crashDl');
      if (dl) dl.addEventListener('click', function () {
        try {
          var blob = new Blob([JSON.stringify(FB.exportData(), null, 2)], { type: 'application/json' });
          download(blob, '财务工作台备份_救急_' + Date.now() + '.json');
          toast('备份已导出');
        } catch (e2) { toast('导出也失败了，请截图联系维护者', 'err'); }
      });
      var rl = document.getElementById('crashReload');
      if (rl) rl.addEventListener('click', function () { location.reload(); });
    } catch (e) { /* 连错误条都画不出来就放弃 */ }
  }
  window.addEventListener('error', function (e) {
    if (e && e.message) crashBar(e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    crashBar((r && (r.message || r)) || '异步操作失败');
  });

  function render(fromOther) {
    refreshChartColors();
    // v57：模式变了（弹窗切换 / 恢复备份）就重画侧栏，否则药丸和模块数还是旧的
    if (ST._modeRendered !== FB.mode()) renderNav();
    try { renderUnsafe(!!fromOther); }
    catch (err) {
      console.error('渲染失败', err);
      crashBar(err && err.message ? err.message : err);
    }
  }

  /* v100.4 P0-1：切模块的分段计时。只在 window.__GO_TIMING 打开时记录（e2e / perf 闸门看），
     平时零成本：一个对象赋值，不建 DOM、不打日志。 */
  function renderUnsafe(fromOther) {
    // v66 兜底：任何路径（待办、体检按钮、向导、代码里的 ST.mod=）把状态指到当前模式没有的模块，
    // 一律回总览。以前只有侧栏判了 moduleEnabled，弹窗/待办/向导都能把用户送进「打不开的页面」。
    if (ST.mod !== 'overview' && !FB.moduleEnabled(ST.mod)) {
      var _blockedName = FB.moduleName(ST.mod);
      var _offWhy = FB.moduleOffReason ? FB.moduleOffReason(ST.mod) : '';
      ST.mod = 'overview';
      if (typeof toast === 'function') toast(_offWhy === 'mode'
        ? '「' + _blockedName + '」只有完整模式才有，已回到总览（左下角可切模式）'
        : '「' + _blockedName + '」在模块管理里被关掉了，已回到总览', 'info');
    }
    var M = MOD[ST.mod];
    var isOverview = M.kind === 'overview';
    $('#pageTitle').textContent = isOverview ? '财务总览' : FB.moduleName(M.k);
    $('#pageSub').textContent = isOverview
      ? '收入、支出、利润、资金、应收应付 —— 一站式财务全景工作台'
      : M.sub;
    document.title = FB.moduleName(M.k) + ' · ' + FB.settings().title + ' · v' + FB.version;
    rememberView(!!fromOther);

    $$('#nav [data-mod]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mod') === ST.mod);
    });

    var _t0 = (window.performance && performance.now) ? performance.now() : 0;
    renderToolbar(isOverview);
    var _t1 = (window.performance && performance.now) ? performance.now() : 0;
    var _html = isOverview ? overviewHTML() : moduleHTML();
    /* v166：建账月之前的月份是「回看」，顶上一条黄条说清楚 —— 否则报表一片 0 会让人以为账丢了 */
    if (ST.month < FB.bookStartMonth()) {
      var _cnt = FB.monthRecCount(ST.month);
      _html = '<div class="peek-bar"><b>这是建账之前的月份（' + esc(U.mLabel(ST.month)) + '）</b>' +
        (_cnt.n > 0
          /* 有单：说明这些是导入的历史数据，余额按它们算，只是补不了新单 */
          ? '<span>这个月已有 <button class="btn sm ghost peek-n" data-act="peekRecs">' + _cnt.n + ' 张单据</button>（' + esc(_cnt.text) + (_cnt.kinds.length > 3 ? ' 等' : '') +
            '）—— 是导入的历史数据，余额和报表都按这些单算。这里只补不了新单：要补，去「初始化账套」把启用月改到 ' +
            esc(U.mLabel(ST.month)) + '。</span>'
          : '<span>账套从 ' + esc(U.mLabel(FB.bookStartMonth())) + ' 才开始，这个月只能看、不能记，余额一律按 0 显示。' +
            '要记这几个月的账，去「初始化账套」把启用月改到那时候。</span>') +
        '<button class="btn sm ghost" data-act="n:overview">回到总览</button></div>' + _html;
    }
    var _t2 = (window.performance && performance.now) ? performance.now() : 0;
    $('#content').innerHTML = _html;
    var _t3 = (window.performance && performance.now) ? performance.now() : 0;
    bindContent();
    var _t4 = (window.performance && performance.now) ? performance.now() : 0;
    if (window.__GO_TIMING) {
      window.__goT = window.__goT || {};
      window.__goT[ST.mod] = { toolbar: +(_t1 - _t0).toFixed(1), html: +(_t2 - _t1).toFixed(1),
        mount: +(_t3 - _t2).toFixed(1), bind: +(_t4 - _t3).toFixed(1), htmlLen: _html.length };
    }
    // v22 P-1：图表挪到下一帧再画 —— 先让表格/KPI 出现，用户不再对着空白等图；
    // 用 token 防止连续切月份时旧图回填到新页面。
    var chartTok = (ST._chartTok = (ST._chartTok || 0) + 1);
    var paint = function () {
      if (ST._chartTok !== chartTok) return;
      try { if (isOverview) drawOverviewCharts(); else drawModuleCharts(M); } catch (e) { }
    };
    if (window.requestAnimationFrame) requestAnimationFrame(paint); else setTimeout(paint, 0);
    $('#toolbar').scrollLeft = 0;
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (!FB.settings().autoSave) FB.onDirty();
    /* v115：一次渲染结束的标记。e2e 用它替代「睡 400 毫秒」——
       等的是「这一屏画完了」，不是「时间过去了」。只在浏览器里多一个自增数字。 */
    window.__rev = (window.__rev || 0) + 1;
  }
