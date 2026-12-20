  /* ---------------- v20：命令面板（Ctrl+K） ---------------- */
  function openPalette() {
    var items = [];
    FB.navGroups(ST.month).forEach(function (g) {
      g.items.forEach(function (it) {
        items.push({ type: 'mod', k: it.k, label: it.name, badge: it.badge, group: g.name, count: it.count });
      });
    });
    FB.toolGroups(ST.month).forEach(function (g) {
      g.items.forEach(function (it) {
        items.push({ type: 'act', k: it.k, label: it.label, badge: it.badge, group: g.name, count: it.count });
      });
    });
    items.unshift({ type: 'mod', k: 'overview', label: '财务总览', badge: '总', group: '总览', count: 0 });
    var st = { tab: 'nav', q: '', sel: 0 };
    function norm(s) { return String(s || '').toLowerCase(); }
    function matchNav(q) {
      var t = norm(q).trim();
      if (!t) return items;
      return items.filter(function (it) {
        return norm(it.label).indexOf(t) >= 0 || norm(it.group).indexOf(t) >= 0 || norm(it.badge) === t;
      });
    }
    // 注意：这里是面板自己的局部渲染，名字不能叫 render——会遮蔽全局 render()，
    // 导致 run() 里跳页面时调用到它，页面不刷新（v20 踩过）。
    function renderList() {
      var box = $('#palList');
      if (!box) return;
      if (st.tab === 'nav') {
        var list = matchNav(st.q);
        if (!list.length) { box.innerHTML = '<div class="pal-empty">没有匹配的功能。</div>'; return; }
        if (st.sel >= list.length) st.sel = 0;
        box.innerHTML = list.map(function (it, i) {
          return '<button class="pal-row' + (i === st.sel ? ' on' : '') + '" data-pal="' + it.type + '|' + it.k + '">' +
            '<span class="pal-badge">' + esc(it.badge) + '</span>' +
            '<span class="pal-label">' + esc(it.label) + '</span>' +
            '<span class="pal-group">' + esc(it.group) + '</span>' +
            (it.count ? '<span class="nav-count' + (it.k === 'reconcile' ? ' hot' : '') + '">' + (it.count > 99 ? '99+' : it.count) + '</span>' : '') +
            '</button>';
        }).join('');
      } else {
        if (!st.q.trim()) { box.innerHTML = '<div class="pal-empty">输入关键词搜全库记录（事项 / 客户 / 金额）。</div>'; return; }
        var r = FB.searchAll(st.q, 20);
        if (!r.total) { box.innerHTML = '<div class="pal-empty">没有找到记录。</div>'; return; }
        box.innerHTML = '<div class="pal-count">共 ' + r.total + ' 条' + (r.total > r.rows.length ? '，显示前 ' + r.rows.length + ' 条' : '') + '</div>' +
          r.rows.map(function (x) {
            return '<button class="pal-row" data-pal="rec|' + esc(x.k) + '|' + esc(x.rec.id) + '">' +
              '<span class="pal-date">' + esc(String(x.rec.date || '').slice(5, 10)) + '</span>' +
              '<span class="pal-label">' + esc(x.rec.title || '（无事项）') + '</span>' +
              '<span class="pal-group">' + esc(FB.moduleName(x.k)) + '</span>' +
              '<span class="pal-amt">' + moneyFmt(x.rec.amount) + '</span></button>';
          }).join('');
      }
      var cur = $$('.pal-row', box)[st.sel];
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    }
    function run(type, k, id) {
      closeModal();
      if (type === 'mod') { go(k); return; }
      if (type === 'act') {
        var btn = document.querySelector('#nav [data-act="' + k + '"]') || document.querySelector('[data-act="' + k + '"]');
        if (btn) btn.click(); else toast('这个功能当前不可用', 'warn');
        return;
      }
      if (type === 'rec') {
        var rec = (FB.db.records[k] || []).filter(function (o) { return o.id === id; })[0];
        ST.mod = k; ST.page = 1; ST.q = ''; ST.sel = {};
        var mk = rec ? String(rec.date || '').slice(0, 7) : '';
        if (rec && FB.MONTHS.indexOf(mk) >= 0) ST.month = mk;
        render();
        setTimeout(function () { openRecord(id); }, 120);
      }
    }
    function syncTabs() {
      $$('.pal-tab').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-paltab') === st.tab); });
    }
    modal({
      eyebrow: 'COMMAND', title: '命令面板', size: 'wide',
      sub: '输入功能名或记录关键词，↑↓ 选择，Enter 打开，Tab 切换「导航 / 记录」。',
      body: '<div class="pal-head"><input class="inp" id="palQ" placeholder="例如：勾稽 / 月末 / 备份 / 华东">' +
        '<div class="pal-tabs"><button class="pal-tab on" data-paltab="nav">导航</button>' +
        '<button class="pal-tab" data-paltab="rec">记录</button></div></div><div id="palList" class="pal-list"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var qi = $('#palQ');
    if (!qi) return;
    qi.addEventListener('input', function (e) { st.q = e.target.value; st.sel = 0; renderList(); });
    qi.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); st.sel++; renderList(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); st.sel = Math.max(0, st.sel - 1); renderList(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var row = $$('.pal-row', $('#palList'))[st.sel];
        if (row) { var p = row.getAttribute('data-pal').split('|'); run(p[0], p[1], p[2]); }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        st.tab = st.tab === 'nav' ? 'rec' : 'nav'; st.sel = 0; syncTabs(); renderList();
      }
    });
    $$('.pal-tab').forEach(function (b) {
      b.addEventListener('click', function () { st.tab = b.getAttribute('data-paltab'); st.sel = 0; syncTabs(); renderList(); qi.focus(); });
    });
    $('#palList').addEventListener('click', function (e) {
      var row = e.target.closest('[data-pal]');
      if (!row) return;
      var p = row.getAttribute('data-pal').split('|');
      run(p[0], p[1], p[2]);
    });
    qi.focus();
    renderList();
  }


  /* ================= v22：复制上月 ================= */
  function openCopyMonth() {
    var k = ST.mod, M = MOD[k];
    if (!M || M.kind === 'overview') { toast('先选一个业务模块再复制', 'warn'); return; }
    var to = ST.month, from = FB.prevMonth(to);
    var c = FB.copyCount(k, from, to);
    var closed = FB.isClosed(to);
    var rows = (FB.records(k) || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === from && r.status !== '已作废' &&
        r.source !== 'depreciation' && r.source !== 'disposal';
    }).slice(0, 8);
    var prev = rows.map(function (r) {
      return '<div class="cp-row"><span class="cp-date">' + esc(String(r.date || '').slice(5)) + '</span>' +
        '<span class="cp-title">' + esc(r.title || '—') + '</span>' +
        '<span class="cp-party">' + esc(r.party || '') + '</span>' +
        '<span class="cp-amt">' + moneyFmt(r.amount) + '</span></div>';
    }).join('');
    var body =
      '<p class="modal-text">把 <b>' + U.mLabel(from) + '</b> 的 <b>' + esc(FB.moduleName(k)) + '</b> 业务清单搬到 <b>' + U.mLabel(to) + '</b>，' +
      '事项、对象、类别、金额都带过来，<b>收付状态清零</b>（上月的「已收」不是本月的「已收」）。' +
      '搬完再逐条改金额和日期。</p>' +
      (closed ? '<p class="me-warn">' + U.mLabel(to) + ' 已关账，先开账才能复制。</p>' : '') +
      '<div class="cp-sum"><b>' + c.total + '</b> 条可复制' +
        (c.already ? ' · 本月已有 <b>' + c.already + '</b> 条是复制来的（同一条不会重复搬）' : '') + '</div>' +
      (prev ? '<div class="cp-list">' + prev + '</div>' +
        (c.total > 8 ? '<p class="me-hint">只列出前 8 条，实际会搬 ' + c.total + ' 条。</p>' : '') : '') +
      (c.total ? '' : '<p class="me-hint">' + U.mLabel(from) + ' 在这个模块下没有可复制的记录。可以换个月份，或先从 Excel 导入。</p>');
    var mask = modal({
      eyebrow: '批量录入', title: '复制 ' + U.mLabel(from) + ' → ' + U.mLabel(to),
      sub: esc(FB.moduleName(k)) + ' · 只搬业务事实，不搬收付状态',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        (c.total && !closed ? '<button class="btn primary" id="cpOk">复制 ' + c.total + ' 条</button>' : '')
    });
    var ok = mask.querySelector('#cpOk');
    if (ok) ok.addEventListener('click', function () {
      var r = FB.copyMonth(k, from, to);
      if (r.error) { toast(r.error, 'err'); return; }
      closeModal(mask);
      toast('已复制 ' + r.created + ' 条' + (r.skipped ? '，' + r.skipped + ' 条之前复制过已跳过' : '') + ' 到 ' + U.mLabel(to));
      render();
    });
  }

  /* ================= v22：操作历史（撤销栈摊开） ================= */
  function openUndoHistory() {
    var list = FB.undoHistory();
    var rows = list.map(function (x, i) {
      return '<div class="uh-row' + (i === 0 ? ' on' : '') + '">' +
        '<span class="uh-step">' + (i === 0 ? '最近' : '退' + i + '步') + '</span>' +
        '<span class="uh-label">' + esc(x.label) + '</span>' +
        '<span class="uh-actor">' + esc(x.actor || '') + '</span>' +
        '<span class="uh-time">' + esc(x.at || '') + '</span>' +
      '</div>';
    }).join('');
    var body = list.length
      ? '<p class="modal-text">撤销只能<b>一步一步往回退</b>，退到你想停的那一步为止（每点一次「撤销一步」就回退上面一条）。' +
        '这里最多留' + list.length + '步，刷新页面后还在。</p><div class="uh-list">' + rows + '</div>'
      : '<p class="modal-text">还没有可撤销的操作。新增、编辑、删除、批量导入、折旧计提都会记录在这里。</p>';
    var mask = modal({
      eyebrow: '操作历史', title: '最近可撤销的操作',
      sub: 'Ctrl / ⌘ + Z 也可以，只是看不到退的是哪几步',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (list.length ? '<button class="btn primary" id="uhUndo">撤销一步（' + esc(list[0].label) + '）</button>' : '')
    });
    var btn = mask.querySelector('#uhUndo');
    if (btn) btn.addEventListener('click', function () {
      var r = FB.undo();
      if (!r) { toast('没有可撤销的操作', 'warn'); return; }
      closeModal(mask);
      if (r.skipped) toast(r.label, 'warn'); else toast('已撤销：' + (r.label || r.type));
      render();
    });
  }

  /* ================= v42：快捷记账 / 录入护栏 ================= */
  /* D1：手机上侧栏 34 项，记一笔要切模块再点新增。这里给一个四选一。
     不进 new 模块、不复制表单逻辑 —— 选完直接 go(k) + openRecord(null)。 */
  function openQuickAdd() {
    var picks = [
      { k: 'income', t: '收', name: '收入', sub: '卖出去、按对账单确认收入' },
      { k: 'expense', t: '费', name: '费用', sub: '报销、日常开销' },
      { k: 'collect', t: '催', name: '收款', sub: '客户回款、冲应收' },
      { k: 'payable', t: '付', name: '应付', sub: '进货、外包、该付的钱' }
    ];
    var mask = modal({
      eyebrow: '快捷记账', title: '记一笔',
      sub: '选一类直接进表单，日期默认本月 1 号（可改）。',
      size: 'narrow',
      body: '<div class="qa-grid">' + picks.map(function (p) {
        return '<button class="qa-cell" type="button" data-qa="' + p.k + '">' +
          '<span class="qa-t">' + p.t + '</span>' +
          '<span class="qa-n">' + p.name + '</span>' +
          '<span class="qa-s">' + esc(p.sub) + '</span></button>';
      }).join('') + '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-qa]'), function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-qa');
        closeModal();
        if (ST.mod !== k) go(k);
        setTimeout(function () { openRecord(null); }, 60);
      });
    });
  }

  /* A2：金额框实时算式预览。
     算式本身早就在 numInput/calcExpr 里支持了，但没人知道 —— 输入「1200*1.13」时
     旁边直接显示「= ¥1,356」。纯数字不显示，免得满屏都是等号。 */
  /* v70：多税率明细的增删与合计 */
  function bindLines(mask) {
    var box = mask.querySelector('#lnBox');
    if (!box) return;
    var rows = box.querySelector('#lnRows');
    var sum = box.querySelector('#lnSum');
    function recalc() {
      var amt = 0, tax = 0, n = 0;
      $$('.ln-row', box).forEach(function (row) {
        var a = numInput((row.querySelector('[data-ln="amount"]') || {}).value);
        if (!isFinite(a) || Math.abs(a) < 0.005) return;
        var rt = String(((row.querySelector('[data-ln="rate"]') || {}).value || '')).trim();
        var pr = FB.parseRate ? FB.parseRate(rt) : { rate: 0 };
        amt += a; tax += a * (pr.rate || 0); n++;
      });
      if (sum) {
        sum.innerHTML = n
          ? '合计 不含税 <b>' + moneyFmt(amt) + '</b> · 税额 <b>' + moneyFmt(tax) + '</b> · 价税合计 <b>' + moneyFmt(amt + tax) + '</b>（保存后按这个数记账）'
          : '不填明细就按上面的「金额 + 税率」算。';
      }
    }
    box.addEventListener('input', recalc);
    box.addEventListener('click', function (e) {
      var del = e.target.closest('.ln-del');
      if (del) {
        var row = del.closest('.ln-row');
        var all = $$('.ln-row', box);
        if (all.length > 1) row.parentNode.removeChild(row);
        else $$('input', row).forEach(function (i) { i.value = ''; });
        recalc();
        return;
      }
      if (e.target.closest('#lnAdd')) {
        var wrap = document.createElement('div');
        wrap.innerHTML = lineRowHTML({});
        rows.appendChild(wrap.firstChild);
        bindLineRate(box);
        recalc();
      }
    });
    // 选物料 → 自动带税率（只在该行税率还空着时填，不覆盖手填值）
    box.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute || t.getAttribute('data-ln') !== 'name') return;
      var row = t.closest('.ln-row');
      if (!row) return;
      var rateEl = row.querySelector('[data-ln="rate"]');
      if (!rateEl || String(rateEl.value || '').trim()) return;
      var r = '';
      try { r = FB.materialRate ? FB.materialRate(String(t.value || '').trim()) : ''; } catch (er) { r = ''; }
      if (r) { rateEl.value = r; recalc(); }
    });
    recalc();
  }

  function bindCalc(mask, fs) {
    fs.forEach(function (f) {
      if (f.type !== 'money' && f.type !== 'number') return;
      var inp = mask.querySelector('[data-k="' + f.k + '"]');
      var out = mask.querySelector('#calc_' + f.k);
      if (!inp || !out) return;
      var upd = function () {
        var t = String(inp.value || '').trim();
        if (!t || /^[\d.,\s]+$/.test(t)) { out.textContent = ''; out.className = 'calc-out'; return; }
        var v = numInput(t);
        if (!isFinite(v)) { out.textContent = ''; return; }
        out.textContent = '= ' + (f.type === 'money' ? '¥' + Number(v).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : Number(v).toLocaleString('zh-CN'));
        out.className = 'calc-out on';
      };
      inp.addEventListener('input', upd);
      inp.addEventListener('change', upd);
      upd();
    });
  }

  /* A1 + A3：录入时的两条护栏。
     A1：选完「预算科目」立刻告诉他这个科目本月还剩多少（超支变红）。
     A3：金额和实际到账/付款差得太远时问一句，避免整笔挂成未结。 */
  /* v49：录资金流水时，摘要命中「认领习惯」就提示补客户名 —— 从源头让流水自带名字，
     这样以后根本不用靠习惯去猜。只提示，点了才改。 */
  function bindTitleHabit(mask, rec) {
    var box = mask.querySelector('#titleHabit');
    var inp = mask.querySelector('[data-k="title"]');
    if (!box || !inp) return;
    var lastHit = null;
    function paint() {
      var t = String(inp.value || '').trim();
      if (t.length < 2) { box.className = 'flow-hint'; box.innerHTML = ''; lastHit = null; return; }
      var sg = null;
      try { sg = FB.flowTitleSuggest(t); } catch (e) { sg = null; }
      if (!sg || !sg.hit) { box.className = 'flow-hint'; box.innerHTML = ''; lastHit = null; return; }
      lastHit = sg;
      if (sg.hasName) {
        box.className = 'flow-hint ok';
        box.innerHTML = '摘要里已经有「' + esc(sg.party) + '」了 —— 以后这笔流水能直接按名字认到单上。';
        return;
      }
      box.className = 'flow-hint warn';
      box.innerHTML = '这笔看起来是「' + esc(sg.party) + '」的' + (sg.kind === 'out' ? '付款' : '回款') +
        '（你以前这样认过 ' + (sg.count || 1) + ' 次）。<b>把名字写进「业务事项」</b>，以后就不靠习惯猜了。' +
        '<button type="button" class="btn ghost sm" id="titleFill">补上「' + esc(sg.party) + '」</button>';
      var b = box.querySelector('#titleFill');
      if (b) b.addEventListener('click', function () {
        inp.value = FB.flowTitleWithParty(inp.value, sg.party);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        if (typeof toast === 'function') toast('摘要已补上客户名', 'ok');
        paint();
      });
    }
    inp.addEventListener('input', paint);
    inp.addEventListener('change', paint);
    if (rec && inp.value) paint();
  }

  function bindGuard(mask, k, fs) {
    var hintB = mask.querySelector('#budgetHint');
    var hintD = mask.querySelector('#diffHint');
    if (!hintB && !hintD) return;
    var amtEl = mask.querySelector('[data-k="amount"]');
    var actKey = (k === 'income') ? 'actualIn' : (k === 'expense' ? 'actualOut' : '');
    var actEl = actKey ? mask.querySelector('[data-k="' + actKey + '"]') : null;
    var biKey = (k === 'expense') ? 'budgetItem' : (k === 'budget' ? 'dim' : '');
    var biEl = biKey ? mask.querySelector('[data-k="' + biKey + '"]') : null;

    function pctOf(a, b) { return b ? Math.abs(a - b) / b : 0; }

    function updBudget() {
      if (!hintB || !biEl) return;
      var word = String(biEl.value || '').trim();
      if (!word) { hintB.className = 'settle-hint'; hintB.innerHTML = '选一个科目，这里会显示本月这个科目的预算还剩多少。'; return; }
      var r = FB.budgetLookup(word, ST.month);
      if (!r || !r.hit) {
        hintB.className = 'settle-hint';
        hintB.innerHTML = '「' + esc(word) + '」在预算里没有对得上的科目。要么在「预算管理」里加一条，要么这条不看预算。';
        return;
      }
      var cur = numInput(amtEl ? amtEl.value : '');
      if (!isFinite(cur)) cur = 0;
      var after = r.budget - r.actual - (k === 'budget' ? 0 : cur);
      var cls = after < 0 ? 'bad' : (r.rate >= 0.9 ? 'warn' : 'ok');
      hintB.className = 'settle-hint sg-' + cls;
      hintB.innerHTML = '预算「' + esc(r.title || r.dim) + '」本月：预算 <b>' + moneyFmt(r.budget) + '</b> · 已用 <b>' +
        moneyFmt(r.actual) + '</b>（' + Math.round(r.rate * 100) + '%）' +
        (k === 'expense' && cur > 0
          ? ' · 本条 ' + moneyFmt(cur) + ' 后<b class="' + (after < 0 ? 'neg' : '') + '">剩 ' + moneyFmt(after) + '</b>' +
            (after < 0 ? '（超 ' + moneyFmt(-after) + '）' : '')
          : '') + '。';
    }

    function updDiff() {
      if (!hintD || !amtEl || !actEl) return;
      var a = numInput(amtEl.value), r = numInput(actEl.value);
      if (!isFinite(a) || a === 0) { hintD.className = 'settle-hint'; hintD.innerHTML = ''; return; }
      var hasAct = String(actEl.value || '').trim() !== '' && isFinite(r) && r > 0;
      if (!hasAct) { hintD.className = 'settle-hint'; hintD.innerHTML = ''; return; }
      var d = a - r, p = pctOf(r, a);
      if (p < 0.2) { hintD.className = 'settle-hint'; hintD.innerHTML = ''; return; }
      hintD.className = 'settle-hint sg-warn';
      hintD.innerHTML = '金额 ' + moneyFmt(a) + '，实际' + (k === 'income' ? '到账' : '付款') + ' ' + moneyFmt(r) +
        '，差 <b>' + moneyFmt(d) + '</b>（' + Math.round(p * 100) + '%）。' +
        (k === 'income'
          ? '差的部分会留在「未结余额」里，之后用收款单回。确认只收到部分款项？'
          : '差的部分会留在「未付余额」里，之后用付款冲销。确认只付了部分？');
    }

    if (biEl) { biEl.addEventListener('change', updBudget); biEl.addEventListener('input', updBudget); }
    if (amtEl) { amtEl.addEventListener('input', updDiff); amtEl.addEventListener('change', updDiff); }
    if (actEl) { actEl.addEventListener('input', updDiff); actEl.addEventListener('change', updDiff); }
    updBudget(); updDiff();
  }

  /* ================= v22：今日待办 ================= */
  function openTodo() {
    var m = ST.month;
    var list = FB.todoSummary(m);
    var total = list.reduce(function (a, x) { return a + x.count; }, 0);
    var body = total
      ? '<p class="modal-text">' + U.mLabel(m) + ' 一共有 <b>' + total + '</b> 件要处理的事，点任意一条直接跳到对应模块。</p>' +
        '<div class="td-list">' + list.map(function (x) {
          return '<button type="button" class="td-row" data-td-mod="' + esc(x.mod) + '" data-td-k="' + esc(x.k) + '">' +
            '<span class="td-count">' + x.count + '</span>' +
            '<span class="td-main"><b>' + esc(x.name) + '</b>' +
            (x.amount ? '<span class="td-amt">' + moneyFmt(x.amount) + '</span>' : '') +
            '<span class="td-hint">' + esc(x.hint) + '</span></span>' +
            '<span class="td-go">去处理 ›</span></button>';
        }).join('') + '</div>'
      : '<p class="modal-text">这个月没有待办：应收没逾期、应付没到期、折旧提完了、损益也补齐了。</p>' +
        '<p class="me-hint">换个还没收尾的月份看看 —— 用顶部「统计月份」切。</p>';
    var mask = modal({
      eyebrow: '待办', title: '今日待办 · ' + U.mLabel(m),
      sub: '逾期未收 / 到期应付 / 承诺回款 / 待补损益 / 待提折旧 / 待认证 / 勾稽 / 收付没挂单',
      body: body, footer: '<button class="btn primary" data-close>知道了</button>'
    });
    $$('[data-td-mod]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var mod = b.getAttribute('data-td-mod');
        var tk = b.getAttribute('data-td-k');
        closeModal(mask);
        if (tk === 'coverage') { openCoverage(); return; }
        if (tk === 'claims') { openClaims(''); return; }
        if (tk === 'paidflow') { go('payable'); return; }   // v108：单清了钱没动，去应付账款核
        if (tk === 'recvflow') { go('receivable'); return; }   // v109：单清了钱没进来，去应收账款核
        if (tk === 'promise') { openPromise(); return; }
        if (tk === 'chase') { openChase(); return; }
        // v71：待认证进项现在是发票台账里的事，直接开认证清单，别跳去发票列表让人自己找
        if (tk === 'certify') { openCertify(); return; }
        if (mod === 'reconcile') { document.querySelector('#nav [data-act="reconcile"]').click(); return; }
        var gk = FB.navGroupOf(mod);
        if (gk && !FB.isNavOpen(gk)) FB.setNavOpen(gk, true);
        go(mod);
      });
    });
  }

  /* C3（v23）：导出一家往来单位的对账单（截至当前统计月份） */
  // v24：对账单升级成五段式（期初 / 本期新增 / 本期已收 / 期末 / 账龄），并可选月份区间
  function stmtRange(range) {
    var to = ST.month;
    if (range === 'all') return { from: '', to: to, label: '全部月份' };
    if (range === 'year') return { from: to.slice(0, 4) + '-01', to: to, label: to.slice(0, 4) + ' 年累计' };
    if (range === 'q3') {
      var y = +to.slice(0, 4), m = +to.slice(5, 7) - 2;
      while (m < 1) { m += 12; y -= 1; }
      return { from: y + '-' + ('0' + m).slice(-2), to: to, label: '近三个月' };
    }
    return { from: to, to: to, label: U.mLabel(to) };
  }

  function openStatement(kind, party) {
    var isPay = kind === 'payable';
    if (!party) { toast('这条记录没有往来单位，没法出对账单', 'warn'); return; }
    var mask = modal({
      title: (isPay ? '应付' : '应收') + '对账单 · ' + party,
      sub: '选一个期间，先看五段式汇总，确认无误再导出 Excel 发给对方',
      body: '<div class="stmt-tabs">' +
        [['month', '本月'], ['q3', '近三个月'], ['year', '本年'], ['all', '全部']].map(function (t, i) {
          return '<button class="chip stmt-r' + (i === 0 ? ' on' : '') + '" data-r="' + t[0] + '">' + t[1] + '</button>';
        }).join('') + '</div><div id="stmtBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="stmtPrint">打印 A4（盖章用）</button>' +
        '<button class="btn primary" id="stmtOk">导出对账单</button>'
    });
    var cur = 'month';
    function paint() {
      var rg = stmtRange(cur);
      var st = FB.stmtSections(kind, party, rg.from, rg.to);
      var ag = st.aging;
      var k = function (t, v, cls) { return '<div class="rc-cell"><span>' + t + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + moneyFmt(v) + '</b></div>'; };
      $('#stmtBody', mask).innerHTML =
        '<div class="rc-sum">' + k('期初余额', st.opening) + k('本期新增', st.added) + k('本期已' + (isPay ? '付' : '收'), st.cash) + k('期末余额', st.closing, st.closing > 0 ? 'down' : '') + '</div>' +
        '<p class="me-hint">' + rg.label + ' · 期初 + 本期新增 − 本期已' + (isPay ? '付' : '收') + ' = 期末；与「' + (isPay ? '应付' : '应收') + '账款」页面的未' + (isPay ? '付' : '收') + '余额同源。</p>' +
        '<div class="rc-scroll"><table class="rpt"><thead><tr><th>账龄段（期末未结清）</th><th class="num">金额</th></tr></thead><tbody>' +
        [['未到期', ag.notDue], ['逾期 1–30 天', ag.d30], ['逾期 31–60 天', ag.d60], ['逾期 61–90 天', ag.d90], ['逾期 90 天以上', ag.over90]].map(function (r) {
          return '<tr><td>' + r[0] + '</td><td class="num">' + moneyFmt(r[1]) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      $('#stmtOk', mask).onclick = function () { exportStatement(kind, party, cur); };
      $('#stmtPrint', mask).onclick = function () { printStatement(kind, party, cur); };
    }
    $$('.stmt-r', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        cur = b.getAttribute('data-r');
        $$('.stmt-r', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        paint();
      });
    });
    paint();
  }

  function exportStatement(kind, party, range) {
    var isPay = kind === 'payable';
    if (!party) { toast('这条记录没有往来单位，没法出对账单', 'warn'); return; }
    var rg = stmtRange(range || 'month');
    var st = FB.stmtSections(kind, party, rg.from, rg.to);
    var isRec = isPay ? '付' : '收';
    var sum = [
      [(isPay ? '应付' : '应收') + '对账单 · ' + party, '', ''],
      ['期间', rg.label + (rg.from && rg.from !== rg.to ? '（' + rg.from + ' ~ ' + rg.to + '）' : ''), ''],
      [],
      ['项目', '金额', '说明'],
      ['期初余额', st.opening, rg.from ? '截至 ' + rg.from + ' 之前还' + (isPay ? '欠' : '未收') + '的' : '无期初'],
      ['本期新增', st.added, '本期新开的单据合计'],
      ['本期已' + isRec, st.cash, '本期实际' + (isPay ? '付出' : '收到') + '并冲销的'],
      ['期末余额', st.closing, '期初 + 本期新增 − 本期已' + isRec],
      [],
      ['账龄段（期末未结清）', '金额', '说明'],
      ['未到期', st.aging.notDue, '还没到约定日期'],
      ['逾期 1–30 天', st.aging.d30, ''],
      ['逾期 31–60 天', st.aging.d60, ''],
      ['逾期 61–90 天', st.aging.d90, ''],
      ['逾期 90 天以上', st.aging.over90, '重点跟进']
    ];
    var head = isPay
      ? ['业务日期', '业务事项', '单据金额', '已付金额', '未付金额', '到期日']
      : ['业务日期', '业务事项', '单据金额', '已收金额', '未收金额', '约定回款日'];
    var det = [head];
    var ta = 0, tc = 0, to = 0;
    st.rows.forEach(function (r) {
      var op = (r.openAsOf == null) ? r.open : r.openAsOf;   // 用「截至期末」的未结清额，历史期间才对
      ta += r.amount; tc += r.cash; to += op;
      det.push([r.date, r.title, r.amount, r.cash, op, r.due || '']);
    });
    det.push(['合计（' + st.rows.length + ' 笔）', '', Math.round(ta * 100) / 100, Math.round(tc * 100) / 100, Math.round(to * 100) / 100, '']);
    var notes = [
      (isPay ? '应付' : '应收') + '对账单 · ' + party + ' · ' + rg.label,
      '',
      '1. 统计范围：' + (rg.from ? rg.from + ' 至 ' + rg.to : '建账至今至 ' + rg.to) + '，含期初挂账。',
      '2. 「期初余额」= 期间开始前还' + (isPay ? '欠' : '未收') + '的；「本期新增」= 期间内新开单据；「本期已' + isRec + '」= 期间内实际' + (isPay ? '付出' : '收到') + '并冲销的。',
      '3. 期初 + 本期新增 − 本期已' + isRec + ' = 期末，与系统「' + (isPay ? '应付' : '应收') + '账款」页面口径一致。',
      '4. 账龄按每张单据的' + (isPay ? '到期日' : '约定回款日') + '算（没填就用业务日期），基准日为 ' + rg.to + '。',
      '5. 如果对方算出来的数不一样，让对方把差异写在备注列回传，再用「导入对账表」贴回来。'
    ];
    saveSheets((isPay ? '应付' : '应收') + '对账单_' + party + '_' + rg.to + '.xlsx', [
      { name: '对账单', aoa: sum, cols: [{ wch: 26 }, { wch: 16 }, { wch: 34 }] },
      { name: '明细', aoa: det, cols: [{ wch: 12 }, { wch: 30 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 13 }] },
      { name: '说明', aoa: notes.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ]);
    toast('对账单已导出：' + party + '（' + st.rows.length + ' 笔，期末 ' + moneyFmt(st.closing) + '）', 'ok');
  }

  /* v95 P3-2：对账单 A4 打印。
     以前只能导 Excel —— 小公司实际是「打印出来给对方盖章」，或者微信里发一张图。
     这里复用 stmtSections 的同一份数，版面按正式对账单排：抬头、汇总、账龄、明细、说明、签章栏。 */
  function printStatement(kind, party, range) {
    var isPay = kind === 'payable';
    if (!party) { toast('这条记录没有往来单位，没法出对账单', 'warn'); return; }
    var rg = stmtRange(range || 'month');
    var st = FB.stmtSections(kind, party, rg.from, rg.to);
    var isRec = isPay ? '付' : '收';
    var bkName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var nowStr = new Date().toLocaleString('zh-CN', { hour12: false });

    var sumRows = [
      ['期初余额', moneyFmt(st.opening), rg.from ? '截至 ' + rg.from + ' 之前还' + (isPay ? '欠' : '未收') + '的' : '无期初'],
      ['本期新增', moneyFmt(st.added), '本期新开的单据合计'],
      ['本期已' + isRec, moneyFmt(st.cash), '本期实际' + (isPay ? '付出' : '收到') + '并冲销的'],
      ['期末余额', moneyFmt(st.closing), '期初 + 本期新增 − 本期已' + isRec]
    ];
    var agingRows = [
      ['未到期', moneyFmt(st.aging.notDue)],
      ['逾期 1–30 天', moneyFmt(st.aging.d30)],
      ['逾期 31–60 天', moneyFmt(st.aging.d60)],
      ['逾期 61–90 天', moneyFmt(st.aging.d90)],
      ['逾期 90 天以上', moneyFmt(st.aging.over90)]
    ];
    var detRows = st.rows.map(function (r) {
      var op = (r.openAsOf == null) ? r.open : r.openAsOf;
      return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.title || '') + '</td>' +
        '<td class="pa-num">' + moneyFmt(r.amount) + '</td>' +
        '<td class="pa-num">' + moneyFmt(r.cash) + '</td>' +
        '<td class="pa-num">' + moneyFmt(op) + '</td>' +
        '<td>' + esc(r.due || '') + '</td></tr>';
    }).join('');

    var html = '<div class="pa-page" data-size="a4">' +
      '<h1>' + (isPay ? '应付' : '应收') + '对账单</h1>' +
      '<p class="pa-sub">' + esc(bkName) + ' · ' + esc(rg.label) + ' · 基准日 ' + esc(rg.to) + ' · 单位：元</p>' +
      '<table class="pa-tbl pa-head"><tbody>' +
      '<tr><td class="pa-k">往来单位</td><td>' + esc(party) + '</td><td class="pa-k">对账期间</td><td>' +
        esc(rg.from ? rg.from + ' 至 ' + rg.to : '建账至今至 ' + rg.to) + '</td></tr>' +
      '<tr><td class="pa-k">单据笔数</td><td>' + st.rows.length + ' 笔</td><td class="pa-k">制表时间</td><td>' + esc(nowStr) + '</td></tr>' +
      '</tbody></table>' +
      '<h2>一、余额汇总</h2>' +
      '<table class="pa-tbl"><thead><tr><th>项目</th><th class="pa-num">金额</th><th>说明</th></tr></thead><tbody>' +
      sumRows.map(function (r) { return '<tr><td>' + r[0] + '</td><td class="pa-num">' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('') +
      '<tr class="pa-total"><td>期末' + (isPay ? '应付' : '应收') + '余额</td><td class="pa-num">' + moneyFmt(st.closing) + '</td><td>本对账单最终确认数</td></tr>' +
      '</tbody></table>' +
      '<h2>二、账龄（期末未结清）</h2>' +
      '<table class="pa-tbl"><thead><tr><th>账龄段</th><th class="pa-num">金额</th></tr></thead><tbody>' +
      agingRows.map(function (r) { return '<tr><td>' + r[0] + '</td><td class="pa-num">' + r[1] + '</td></tr>'; }).join('') +
      '</tbody></table>' +
      '<h2>三、单据明细</h2>' +
      '<table class="pa-tbl"><thead><tr><th>业务日期</th><th>业务事项</th><th class="pa-num">单据金额</th>' +
      '<th class="pa-num">已' + isRec + '金额</th><th class="pa-num">未' + isRec + '金额</th><th>' + (isPay ? '到期日' : '约定回款日') + '</th></tr></thead>' +
      '<tbody>' + (detRows || '<tr><td colspan="6">本期没有单据</td></tr>') + '</tbody></table>' +
      '<p class="pa-note">说明：</p>' +
      '<p class="pa-note">1. 统计范围 ' + esc(rg.from ? rg.from + ' 至 ' + rg.to : '建账至今至 ' + rg.to) + '，含期初挂账。</p>' +
      '<p class="pa-note">2. 账龄按每张单据的' + (isPay ? '到期日' : '约定回款日') + '计算（未填则按业务日期），基准日 ' + esc(rg.to) + '。</p>' +
      '<p class="pa-note">3. 如数据有异议，请在收到本对账单 7 日内回函说明差异金额与原因，逾期视为确认。</p>' +
      '<table class="pa-tbl pa-sign"><tbody><tr>' +
      '<td>我方（盖章）：' + esc(bkName) + '<div class="pa-line">日期：____年__月__日</div></td>' +
      '<td>对方（盖章）：' + esc(party) + '<div class="pa-line">日期：____年__月__日</div></td>' +
      '</tr></tbody></table>' +
      '<div class="print-foot pa-foot">' + esc(bkName) + ' · ' + esc(U.mLabel(ST.month)) + ' · 第 1 页 / 共 1 页 · 打印于 ' + esc(nowStr) + '</div>' +
      '</div>';
    printArea(html, '');
    toast('对账单已送去打印：' + party + '（' + st.rows.length + ' 笔，期末 ' + moneyFmt(st.closing) + '）', 'ok');
  }

  /* v95 P3-2：催款函（A4 正式信函）。
     催收清单里点一下就能打 —— 小公司没有法务，一封像样的函比口头催有效。 */
  function printDunningLetter(party) {
    if (!party) { toast('没有往来单位，没法出催款函', 'warn'); return; }
    var rg = stmtRange('all');
    var st = FB.stmtSections('receivable', party, '', rg.to);
    var open = st.rows.filter(function (r) { var o = (r.openAsOf == null) ? r.open : r.openAsOf; return +o > 0.005; });
    if (!open.length) { toast(party + ' 目前没有未收余额，不用发催款函', 'warn'); return; }
    var bkName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var today = new Date().toISOString().slice(0, 10);
    var nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
    var total = 0, overdue = 0, maxDays = 0;
    open.forEach(function (r) {
      var o = (r.openAsOf == null) ? r.open : r.openAsOf;
      total += o;
      var due = r.due || r.date;
      var d = due ? Math.floor((new Date(today) - new Date(due)) / 86400000) : 0;
      if (d > 0) { overdue += o; if (d > maxDays) maxDays = d; }
    });
    var rows = open.map(function (r) {
      var o = (r.openAsOf == null) ? r.open : r.openAsOf;
      var due = r.due || r.date;
      var d = due ? Math.floor((new Date(today) - new Date(due)) / 86400000) : 0;
      return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.title || '') + '</td>' +
        '<td class="pa-num">' + moneyFmt(r.amount) + '</td>' +
        '<td class="pa-num">' + moneyFmt(o) + '</td>' +
        '<td>' + esc(due || '') + '</td>' +
        '<td class="pa-num">' + (d > 0 ? d + ' 天' : '未到期') + '</td></tr>';
    }).join('');

    var html = '<div class="pa-page pa-letter" data-size="a4">' +
      '<h1>催款函</h1>' +
      '<p class="pa-sub">' + esc(bkName) + ' · ' + esc(today) + '</p>' +
      '<p class="pa-to">致：' + esc(party) + '</p>' +
      '<p class="pa-body">贵单位与我方业务往来中，截至 ' + esc(today) + '，尚有货款 <b>' + moneyFmt(total) + '</b> 元未结清' +
      (overdue > 0.005 ? '，其中已逾期 <b>' + moneyFmt(overdue) + '</b> 元（最久已逾期 ' + maxDays + ' 天）' : '（目前均在约定账期内）') +
      '。明细如下：</p>' +
      '<table class="pa-tbl"><thead><tr><th>业务日期</th><th>业务事项</th><th class="pa-num">单据金额</th>' +
      '<th class="pa-num">未收金额</th><th>约定回款日</th><th class="pa-num">逾期</th></tr></thead><tbody>' + rows +
      '<tr class="pa-total"><td colspan="3">合计</td><td class="pa-num">' + moneyFmt(total) + '</td><td colspan="2"></td></tr>' +
      '</tbody></table>' +
      '<p class="pa-body">请贵单位于收到本函之日起 <b>7 日内</b>安排付款，并将付款凭证回传我方。若款项已付，请忽略本函并告知付款日期与金额，以便我方核对销账。</p>' +
      '<p class="pa-body">如对上述金额有异议，请在收到本函 3 日内与我方联系核对；逾期未回复且未付款的，我方将按合同约定暂停供货并保留追索权利。</p>' +
      '<p class="pa-body">顺祝商祺。</p>' +
      '<table class="pa-tbl pa-sign"><tbody><tr>' +
      '<td>催款单位（盖章）：' + esc(bkName) + '<div class="pa-line">经办人：__________　电话：__________</div>' +
      '<div class="pa-line">日期：____年__月__日</div></td>' +
      '<td class="pa-tip">本函金额取自我方账簿，与「应收对账单」同源；<br>如对方口径不同，请以对账单逐笔核对。</td>' +
      '</tr></tbody></table>' +
      '<div class="print-foot pa-foot">' + esc(bkName) + ' · ' + esc(U.mLabel(ST.month)) + ' · 第 1 页 / 共 1 页 · 打印于 ' + esc(nowStr) + '</div>' +
      '</div>';
    printArea(html, '');
    toast('催款函已送去打印：' + party + '（未收 ' + moneyFmt(total) + '）', 'ok');
  }

  /* Q1（v23）：本月该录的往来单位（漏录检查） */
  function openCoverage() {
    var m = ST.month;
    var list = FB.monthCoverage(m);
    var ar = list.filter(function (x) { return x.kind === 'receivable'; });
    var ap = list.filter(function (x) { return x.kind === 'payable'; });
    function table(arr, isPay) {
      if (!arr.length) return '<p class="me-hint">' + (isPay ? '供应商' : '客户') + '这个月都录了，没有漏的。</p>';
      return '<div class="cov-scroll"><table class="data mini"><thead><tr><th>' + (isPay ? '供应商' : '客户') +
        '</th><th class="num">未结余额</th><th>最近单据</th><th>为什么算漏</th></tr></thead><tbody>' +
        arr.map(function (x) {
          return '<tr><td>' + esc(x.party) + '</td><td class="num">' + moneyFmt(x.balance) + '</td><td>' +
            esc(x.lastDate || '—') + '</td><td>' + esc(x.why) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var body = (list.length
      ? '<p class="modal-text">' + U.mLabel(m) + ' 有 <b>' + list.length + '</b> 个往来单位还有账、但这个月一条单都没有。漏录不会报错，只会让报表少一块。</p>'
      : '<p class="modal-text">' + U.mLabel(m) + ' 该录的往来单位都录了，没发现漏的。</p>') +
      '<div class="cov-sec"><div class="cov-h">应收 · 客户 ' + ar.length + ' 家</div>' + table(ar, false) + '</div>' +
      '<div class="cov-sec"><div class="cov-h">应付 · 供应商 ' + ap.length + ' 家</div>' + table(ap, true) + '</div>' +
      '<p class="me-hint">口径：还有未结清余额（含期初挂账），或上月有单据，但本月没有任何单据。只是提醒，不改任何数据。</p>';
    var mask = modal({
      eyebrow: '查漏', title: '本月该录的往来单位', sub: U.mLabel(m) + ' · 漏录检查',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" id="covExport">导出清单</button><button class="btn primary" data-close>知道了</button>'
    });
    var ex = mask.querySelector('#covExport');
    if (ex) ex.addEventListener('click', function () {
      if (!list.length) { toast('没有要导出的漏录项', 'warn'); return; }
      var aoa = [['类型', '往来单位', '未结余额', '最近单据', '为什么算漏']];
      list.forEach(function (x) {
        aoa.push([x.kind === 'payable' ? '应付' : '应收', x.party, x.balance, x.lastDate || '', x.why]);
      });
      saveSheets('本月未录往来单位_' + m + '.xlsx', [
        { name: '漏录清单', aoa: aoa, cols: [{ wch: 10 }, { wch: 22 }, { wch: 14 }, { wch: 13 }, { wch: 22 }] }
      ]);
      toast('清单已导出', 'ok');
    });
  }

  /* Q2（v23）：月度对账导入结果——逐客户差异 + 导出 */
  function openReconResult(kind, r) {
    var isPay = kind === 'payable';
    var det = r.detail || [];
    var body =
      '<div class="rc-sum">' +
      '<div class="rc-cell"><span>本期' + (isPay ? '应付' : '应收') + '</span><b>' + moneyFmt(r.arTotal) + '</b></div>' +
      '<div class="rc-cell"><span>本期' + (isPay ? '实付' : '实收') + '</span><b>' + moneyFmt(r.cashTotal) + '</b></div>' +
      '<div class="rc-cell"><span>未' + (isPay ? '付' : '收') + '差额</span><b>' + moneyFmt(r.gap) + '</b></div>' +
      '<div class="rc-cell"><span>单据 / 回款</span><b>' + r.ar + ' / ' + r.cash + '</b></div>' +
      (r.skipped ? '<div class="rc-cell"><span>没填金额（已跳过）</span><b>' + r.skipped + ' 行</b></div>' : '') +
      (r.dup ? '<div class="rc-cell"><span>本月已导过（已跳过）</span><b>' + r.dup + ' 项</b></div>' : '') +
      '</div>' +
      (det.length
        ? '<div class="rc-scroll"><table class="data mini"><thead><tr><th>#</th><th>' + (isPay ? '供应商' : '客户') +
          '</th><th class="num">本期' + (isPay ? '应付' : '应收') + '</th><th class="num">本期' + (isPay ? '实付' : '实收') +
          '</th><th class="num">差额</th><th>判断</th></tr></thead><tbody>' +
          det.map(function (x, i) {
            var tag = x.diff > 0.005 ? '<span class="rc-tag open">还欠着</span>'
              : (x.diff < -0.005 ? '<span class="rc-tag over">多收了</span>' : '<span class="rc-tag ok">已结清</span>');
            return '<tr><td>' + (i + 1) + '</td><td>' + esc(x.name) + '</td><td class="num">' + moneyFmt(x.ar) +
              '</td><td class="num">' + moneyFmt(x.cash) + '</td><td class="num">' + moneyFmt(x.diff) + '</td><td>' + tag + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">这次没有逐行明细。</p>') +
      (r.dupRows && r.dupRows.length
        ? '<div class="rc-err rc-dup"><b>跳过 ' + r.dupRows.length + ' 项（本月已经导过，没有再记一遍）</b><ul>' +
          r.dupRows.slice(0, 20).map(function (d) {
            return '<li>第 ' + d.line + ' 行 · ' + esc(d.name) + '：' + esc(d.why) + '</li>';
          }).join('') + '</ul>' +
          (r.dupRows.length > 20 ? '<p class="me-hint">只列前 20 条。</p>' : '') +
          '<p class="me-hint">真要重来一遍，回导入面板勾「本月已导过也重导」。</p></div>'
        : '') +
      (r.errors && r.errors.length
        ? '<div class="rc-err"><b>以下行没进来（' + r.errors.length + ' 行）</b><ul>' +
          r.errors.slice(0, 20).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') +
          '</ul>' + (r.errors.length > 20 ? '<p class="me-hint">只列前 20 条。</p>' : '') + '</div>'
        : '');
    var mask = modal({
      eyebrow: '对账', title: '月度对账导入结果', sub: U.mLabel(ST.month) + ' · 逐客户差异',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" id="rcExport">导出差异清单</button><button class="btn primary" data-close>知道了</button>'
    });
    var ex = mask.querySelector('#rcExport');
    if (ex) ex.addEventListener('click', function () {
      var aoa = [[isPay ? '供应商' : '客户', '本期' + (isPay ? '应付' : '应收'), '本期' + (isPay ? '实付' : '实收'), '差额', '判断']];
      det.forEach(function (x) {
        aoa.push([x.name, x.ar, x.cash, x.diff, x.diff > 0.005 ? '还欠着' : (x.diff < -0.005 ? '多收了' : '已结清')]);
      });
      aoa.push([]);
      aoa.push(['合计', r.arTotal, r.cashTotal, r.gap, '']);
      saveSheets((isPay ? '应付' : '应收') + '对账差异_' + ST.month + '.xlsx', [
        { name: '差异清单', aoa: aoa, cols: [{ wch: 22 }, { wch: 15 }, { wch: 15 }, { wch: 14 }, { wch: 10 }] }
      ]);
      toast('差异清单已导出', 'ok');
    });
  }

