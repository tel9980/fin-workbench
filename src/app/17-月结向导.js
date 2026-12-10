  /* ---------------- 数据勾稽校验（P1-5） ---------------- */
  /* ---------------- 月结向导 ---------------- */
  var WIZ_GO = { reports: 'openReports', reconcile: 'openReconcile', closing: 'openClosing' };
  /* ---------------- 账套管理（v7） ---------------- */
  function openBooks() {
    function renderB() {
      var list = FB.books();
      var box = $('#bkBody');
      if (!box) return;
      box.innerHTML =
        '<div class="bk-list">' + list.map(function (b) {
          return '<div class="bk-row' + (b.current ? ' on' : '') + '">' +
            '<div class="bk-main"><b>' + esc(b.name) + '</b>' +
            '<span class="bk-sub">' + (b.current ? '当前使用 · ' : '') + b.records + ' 条记录' +
            (b.at ? ' · 最近保存 ' + esc(String(b.at).replace('T', ' ').slice(0, 16)) : '') + '</span></div>' +
            '<div class="bk-act">' +
            (b.current ? '<span class="bk-cur">使用中</span>' : '<button class="btn ghost sm" data-bksw="' + esc(b.id) + '">切换</button>') +
            '<button class="btn ghost sm" data-bkren="' + esc(b.id) + '">重命名</button>' +
            '<button class="btn ghost sm" data-bkcopy="' + esc(b.id) + '">复制</button>' +
            (b.id === 'main' ? '' : '<button class="btn ghost sm danger" data-bkdel="' + esc(b.id) + '">删除</button>') +
            '</div></div>';
        }).join('') + '</div>' +
        '<div class="bk-new"><input class="inp" id="bkName" placeholder="新账套名称，例如：XX 公司 2026 账" maxlength="30">' +
        '<button class="btn primary sm" id="bkAdd">新建账套</button>' +
        '<button class="btn ghost sm" id="bkLoop" title="3 个月、2 个客户、1 个供应商的小账，每笔收款都认到具体的单上，用来验证「净利润 → 现金」桥表能配平">新建闭环示例账套</button></div>' +
        '<div class="rpt-note">每套账的数据完全独立（各自占用浏览器存储）。切换账套后，页面整体换成那一套；' +
        '「数据备份与恢复」导出的 JSON 只包含当前账套。想搬电脑，先切到对应账套再导出。</div>';
      $$('[data-bksw]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bksw');
          if (!window.confirm('切换到这套账？当前账套的数据已自动保存，随时可以切回来。')) return;
          FB.switchBook(id);
          closeModal();
          ST.mod = 'overview'; ST.month = FB.latestMonth(); ST.page = 1; ST.sel = {};
          renderNav(); render();
          toast('已切换到「' + (FB.books().filter(function (x) { return x.current; })[0] || {}).name + '」');
        });
      });
      $$('[data-bkren]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bkren');
          var cur = FB.books().filter(function (x) { return x.id === id; })[0];
          var nm = window.prompt('新的账套名称', cur ? cur.name : '');
          if (nm && nm.trim()) { FB.renameBook(id, nm.trim()); renderB(); renderNav(); }
        });
      });
      $$('[data-bkcopy]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bkcopy');
          var cur = FB.books().filter(function (x) { return x.id === id; })[0];
          var nm = window.prompt('复制成新账套，给它起个名字：', (cur ? cur.name : '账套') + ' 副本');
          if (!nm || !nm.trim()) return;
          var r = FB.copyBook(id, nm.trim());
          if (!r || r.error) { toast((r && r.error) || '复制失败', 'err'); return; }
          renderB();
          toast('已复制为「' + r.name + '」，' + r.records + ' 条记录（不会自动切过去）', 'ok');
        });
      });
      $$('[data-bkdel]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bkdel');
          if (!window.confirm('删除这套账？里面的记录会一起清掉，删了找不回来。\n建议先切过去导一份 JSON 备份。')) return;
          FB.deleteBook(id);
          renderB(); renderNav(); render();
          toast('已删除账套', 'warn');
        });
      });
      var add = $('#bkAdd');
      if (add) add.addEventListener('click', function () {
        var nm = ($('#bkName').value || '').trim();
        if (!nm) { toast('给新账套起个名字', 'warn'); return; }
        if (!window.confirm('新建「' + nm + '」并立即切换过去？当前账套会先自动保存。')) return;
        FB.newBook(nm);
        closeModal();
        ST.mod = 'overview'; ST.month = FB.latestMonth(); ST.page = 1; ST.sel = {};
        renderNav(); render();
        toast('已新建并切换到「' + nm + '」');
      });
      // v46：一键生成「闭环示例账套」——桥表能配平的那种小账
      var lpb = $('#bkLoop');
      if (lpb) lpb.addEventListener('click', function () {
        if (!window.confirm('新建一本「闭环示例账套」并切过去？\n\n它只有 2026 年 6–8 月、3 个往来单位，' +
          '每笔收款/付款都认到具体的单上，还各有一笔预收和预付。\n用于验证「净利润 → 现金」的桥表能不能配平（差额应为 0）。')) return;
        var r = FB.newLoopBook();
        closeModal();
        ST.mod = 'overview'; ST.month = r.months ? r.months[r.months.length - 1] : FB.latestMonth(); ST.page = 1; ST.sel = {};
        renderNav(); render();
        toast('已切换到「' + r.name + '」：' + (r.bridge && r.bridge.balanced ? '桥表差额 0，正好配上' : '桥表还差 ' + moneyFmt(r.bridge ? r.bridge.residual : 0)), r.bridge && r.bridge.balanced ? 'ok' : 'warn');
      });
    }
    modal({
      eyebrow: 'BOOKS', title: '账套管理', size: 'wide',
      sub: '一个浏览器里放多套账：两家公司、正式账与试算账，各算各的，互不影响。',
      body: '<div id="bkBody"></div>', footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    renderB();
  }

  /* ---------------- 现金预测推算（v7） ---------------- */
  function openForecast() {
    var days = 30;
    function renderF() {
      var f = FB.cashForecast(ST.month, days);
      var box = $('#fcBody');
      if (!box) return;
      var evs = f.events;
      box.innerHTML =
        '<div class="fc-kpis">' +
        '<div><span>期初现金</span><b>' + moneyFmt(f.begin) + '</b></div>' +
        '<div><span>预计流入</span><b class="up">+' + moneyFmt(f.inflow) + '</b></div>' +
        '<div><span>预计流出</span><b class="down">' + moneyFmt(f.outflow) + '</b></div>' +
        '<div><span>' + f.days + ' 天后余额</span><b>' + moneyFmt(f.end) + '</b></div>' +
        '</div>' +
        (f.shortfall ? '<div class="fc-warn">⚠ 最低点 ' + moneyFmt(f.minCash) + '（' + f.minDate + '）会缺口 ' + moneyFmt(f.shortfall) + '，建议提前安排回款或授信。</div>'
          : '<div class="fc-ok">✔ 全程最低余额 ' + moneyFmt(f.minCash) + '（' + f.minDate + '），不会出现资金缺口。</div>') +
        '<div class="fc-sub">按周滚动</div>' +
        '<table class="data fc-table"><thead><tr><th scope="col">截至</th><th scope="col">流入</th><th scope="col">流出</th><th scope="col">周末余额</th></tr></thead><tbody>' +
        f.weeks.map(function (w) {
          return '<tr><td>' + esc(w.to) + '</td><td class="num up">' + (w.inflow ? '+' + moneyFmt(w.inflow) : '—') + '</td>' +
            '<td class="num down">' + (w.outflow ? moneyFmt(w.outflow) : '—') + '</td><td class="num"><b>' + moneyFmt(w.end) + '</b></td></tr>';
        }).join('') + '</tbody></table>' +
        '<div class="fc-sub">明细（' + evs.length + ' 笔）</div>' +
        (evs.length ? '<div class="fc-list">' + evs.map(function (e) {
          return '<div class="fc-item"><span class="fc-date">' + esc(e.date) + '</span>' +
            '<span class="fc-lbl">' + esc(e.label) + '</span>' +
            '<span class="fc-amt ' + (e.amount > 0 ? 'up' : 'down') + '">' + (e.amount > 0 ? '+' : '') + moneyFmt(e.amount) + '</span></div>';
        }).join('') + '</div>' : '<div class="empty small"><p>未来 ' + days + ' 天没有到期单据。</p></div>') +
        '<div class="rpt-note">应收取自「截至本月仍未结清的应收单」，按约定回款日排期（没填回款日的排在次日）；应付同理；' +
        '工资按上月实际数估在下月 10 日、税金估在下月 15 日。这是「按现有单据推演」，不是承诺，客户晚付一周结果就会变。</div>';
    }
    modal({
      eyebrow: 'FORECAST', title: '现金预测推算', size: 'wide',
      sub: '不用手填：把未结应收应付按到期日排进未来，看会不会出现资金缺口。',
      body: '<div class="fc-bar">' +
        '<span class="fc-lbl2">展望</span>' +
        [7, 15, 30, 60, 90].map(function (n) { return '<button class="seg-btn' + (n === days ? ' on' : '') + '" data-fc="' + n + '">' + n + ' 天</button>'; }).join('') +
        '</div><div id="fcBody"></div>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="fcApply">写入现金预测模块</button>'
    });
    $$('[data-fc]').forEach(function (b) {
      b.addEventListener('click', function () {
        days = +b.getAttribute('data-fc');
        $$('[data-fc]').forEach(function (x) { x.classList.toggle('on', x === b); });
        renderF();
      });
    });
    $('#fcApply').addEventListener('click', function () {
      var r = FB.applyForecast(ST.month, days);
      closeModal();
      var firstMk = r.forecast.events.length ? String(r.forecast.events[0].date).slice(0, 7) : '';
      ST.mod = 'forecast';
      if (firstMk && FB.MONTHS.indexOf(firstMk) >= 0) ST.month = firstMk;
      render();
      toast('已按到期日生成 ' + r.made + ' 条预测记录');
    });
    renderF();
  }

  /* ---------------- 全局搜索（v7） ---------------- */
  /* v73：搜索结果里把关键词标出来；空态给「最近搜过」，不用每次从头想词 */
  var RECENT_KEY = 'FIN_WB_RECENT_Q';
  function recentQ() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 8); } catch (e) { return []; }
  }
  function pushRecentQ(q) {
    var t = String(q || '').trim();
    if (!t) return;
    var a = recentQ().filter(function (x) { return x !== t; });
    a.unshift(t);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(a.slice(0, 8))); } catch (e) { }
  }
  function hlText(txt, q) {
    var out = esc(txt == null ? '' : String(txt));
    var terms = String(q || '').replace(/[@>]/g, ' ').split(/\s+/).filter(function (x) { return x && x.length > 0; });
    terms.forEach(function (t) {
      var re = new RegExp('(' + esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
      out = out.replace(re, '<mark>$1</mark>');
    });
    return out;
  }
  function openSearch(q0) {
    var q = q0 || '';
    function renderRes() {
      var r = FB.searchAll(q, 80);
      var box = $('#gsRes');
      if (!box) return;
      if (!q.trim()) {
        var rq = recentQ();
        box.innerHTML = '<div class="gs-tip">输入关键词搜全库：事项、客户、部门、金额都能搜。' +
          '<div class="gs-eg"><code>@收入 华东</code> 只看收入模块<span class="gs-sep">·</span>' +
          '<code>&gt;10万</code> 金额大于十万<span class="gs-sep">·</span><code>未收</code> 多个词同时包含</div>' +
          (rq.length ? '<div class="gs-recent"><span class="gs-rlabel">最近搜过</span>' + rq.map(function (t) {
            return '<button class="gs-rchip" data-rq="' + esc(t) + '">' + esc(t) + '</button>';
          }).join('') + '</div>' : '') + '</div>';
        $$('[data-rq]', box).forEach(function (b) {
          b.addEventListener('click', function () {
            var v = b.getAttribute('data-rq');
            q = v;
            var qi0 = $('#gsQ'); if (qi0) qi0.value = v;
            renderRes();
          });
        });
        return;
      }
      var hiddenTip = r.hiddenMods
        ? '<div class="gs-hidden">已隐藏 ' + r.hiddenMods + ' 个停用模块的记录，用 <code>@全部 ' + esc(q.split(/\s+/)[0]) + '</code> 可以一起搜。</div>'
        : '';
      if (!r.total) { box.innerHTML = '<div class="empty small"><p>没有找到包含「' + esc(q) + '」的记录。</p>' + hiddenTip + '</div>'; return; }
      var groups = {}, order = [];
      r.rows.forEach(function (x) {
        if (!groups[x.k]) { groups[x.k] = []; order.push(x.k); }
        groups[x.k].push(x);
      });
      box.innerHTML = '<div class="gs-count">共 <b>' + r.total + '</b> 条' + (r.total > r.rows.length ? '，显示前 ' + r.rows.length + ' 条' : '') + '</div>' + hiddenTip +
        order.map(function (k) {
          return '<div class="gs-group"><div class="gs-gtitle">' + esc(FB.moduleName(k)) + ' <i>' + groups[k].length + '</i></div>' +
            groups[k].map(function (x) {
              return '<button class="gs-row" data-gs="' + esc(x.k) + '|' + esc(x.rec.id) + '">' +
                '<span class="gs-date">' + esc(String(x.rec.date || '').slice(0, 10)) + '</span>' +
                '<span class="gs-title">' + hlText(x.rec.title || '（无事项）', q) + '</span>' +
                '<span class="gs-party">' + hlText(x.rec.party || x.rec.supplier || '', q) + '</span>' +
                '<span class="gs-amt">' + moneyFmt(x.rec.amount) + '</span></button>';
            }).join('') + '</div>';
        }).join('');
      $$('[data-gs]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-gs').split('|');
          closeModal();
          ST.mod = p[0]; ST.page = 1; ST.q = '';
          var rec = (FB.db.records[p[0]] || []).filter(function (o) { return o.id === p[1]; })[0];
          var mk = rec ? String(rec.date || '').slice(0, 7) : '';
          if (rec && FB.MONTHS.indexOf(mk) >= 0) ST.month = mk;
          // C2（v23）：算出这条在第几页，落在那一页并高亮，关掉表单就能看到它
          ST.hl = p[1];
          ST.page = 1;
          (function () {
            var list = filteredRows();
            var idx = -1;
            for (var i = 0; i < list.length; i++) { if (list[i].id === p[1]) { idx = i; break; } }
            var per = ST.size > 0 ? ST.size : (list.length || 1);
            if (idx >= 0) ST.page = Math.floor(idx / per) + 1;
          })();
          render();
          setTimeout(function () {
            var tr = document.querySelector('tr[data-id="' + p[1] + '"]');
            if (tr && tr.scrollIntoView) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
            openRecord(p[1]);
          }, 120);
        });
      });
    }
    modal({
      eyebrow: 'SEARCH', title: '全局搜索', size: 'wide',
      sub: '一个框搜全部 15 个模块，不用先切模块再搜。',
      body: '<div class="gs-head"><input class="inp" id="gsQ" placeholder="搜事项 / 客户 / 部门 / 金额…（@模块、&gt;10万）" value="' + esc(q) + '"></div><div id="gsRes"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var qi = $('#gsQ');
    var timer = null;
    var rtimer = null;
    qi.addEventListener('input', function (e) {
      q = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(renderRes, 160);
      clearTimeout(rtimer);
      rtimer = setTimeout(function () { if (q.trim().length >= 2) pushRecentQ(q); }, 900);
    });
    qi.addEventListener('keydown', function (e) { if (e.key === 'Enter') pushRecentQ(q); });
    qi.focus();
    renderRes();
  }

