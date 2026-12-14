  /* ---------------- v50：关账前自动体检 ---------------- */
  var CC_GO = {
    reconcile: function (m) { openReconcile(m); },
    claims: function () { openClaims(''); },
    budget: function (m) { openBudgetAlert(m); },
    pnl: function (m) { openWizard(m); },
    prev: function (m) { openWizard(m); },
    wizard: function (m) { openWizard(m); },
    cost: function () { go('cost'); },
    asset: function () { go('asset'); },
    receivable: function () { go('receivable'); },
    payable: function () { go('payable'); },
    dupcheck: function () { openDupCheck(); },
    bsheet: function () { openBossSheet(); },
    fund: function () { go('fund'); }
  };
  function openCloseCheck(month) {
    var m = month || ST.month;
    var c = FB.closeCheck(m);
    var cls = c.fail > 0 ? 'bad' : (c.warn > 0 ? 'warn' : 'ok');
    var tag = { ok: '通过', warn: '待确认', fail: '不过' };
    var acts = FB.closeActions(m);
    var actBy = {};
    acts.list.forEach(function (a) { actBy[a.key] = a; });
    var rows = c.items.map(function (x) {
      var act = actBy[x.key];
      var go = (x.sev !== 'ok' && act)
        ? '<button class="btn sm primary" data-ccdo="' + esc(act.kind) + '" data-cckey="' + esc(x.key) + '">' + esc(act.label) + (act.count ? '（' + act.count + '）' : '') + '</button>'
        // v66：入口模块在当前模式里没有 → 不给按钮，改写「本模式不可用」，避免点了没反应
        : ((CC_GO[x.go] && (!x.goModule || FB.moduleEnabled(x.goModule))) ? '<button class="btn sm ghost" data-ccgo="' + esc(x.go) + '">去处理</button>'
          : (CC_GO[x.go] ? '<span class="cc-na">本模式不可用</span>' : ''));
      return '<tr class="cc-row ' + x.sev + '">' +
        '<td class="cc-td-name">' + esc(x.name) + '</td>' +
        '<td><span class="cc-tag ' + x.sev + '">' + tag[x.sev] + '</span></td>' +
        '<td class="num">' + esc(x.value) + '</td>' +
        '<td class="cc-td-note">' + esc(x.note || '—') + '</td>' +
        '<td class="col-act">' + go + '</td></tr>';
    }).join('');
    var body =
      '<div class="cc-sum ' + cls + '">' +
        '<div class="cc-verdict">' + esc(c.verdict) + '</div>' +
        '<div class="cc-counts">共 ' + c.count + ' 项 · <b class="ok">通过 ' + c.okN + '</b> · <b class="warn">待确认 ' + c.warn + '</b> · <b class="bad">不过 ' + c.fail + '</b>' +
        (c.closed ? ' · <b>本月已关账</b>' : '') + '</div>' +
        '<div class="cc-sub">' + esc(c.label) + ' · 检查只读不改数；「不过」会拦关账，「待确认」是你自己判断</div>' +
      '</div>' +
      '<div class="preview-table cc-scroll"><table class="data compact">' +
        '<thead><tr><th style="width:104px">检查项</th><th style="width:60px">结果</th><th style="width:198px">实测</th><th>说明 / 去哪改</th><th style="width:76px"></th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div>';
    var mk = modal({
      eyebrow: '月结',
      title: '关账前体检 · ' + (c.label || ''),
      sub: '一遍跑完 ' + c.count + ' 项，凡是能自动查的都不靠你记',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="ccReload">重新检查</button>' +
        '<button class="btn primary" id="ccClose"' + ((c.fail > 0 || c.closed) ? ' disabled' : '') + '>' +
        (c.closed ? '本月已关账' : (c.fail > 0 ? '还有 ' + c.fail + ' 项不过' : '体检通过，关账')) + '</button>'
    });
    $$('[data-ccdo]', mk).forEach(function (b) {
      b.addEventListener('click', function () { ccDo(b.getAttribute('data-ccdo'), m, mk); });
    });
    $$('[data-ccgo]', mk).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-ccgo');
        closeModal(mk);
        var f = CC_GO[k];
        if (f) { try { f(m); } catch (e) { toast('打不开：' + e.message, 'err'); } }
      });
    });
    mk.querySelector('#ccReload').addEventListener('click', function () { closeModal(mk); openCloseCheck(m); });
    mk.querySelector('#ccClose').addEventListener('click', function () {
      var now = FB.closeCheck(m);
      if (!now.pass) { toast('还有 ' + now.fail + ' 项不过，不能关账', 'err'); return; }
      if (!window.confirm('关账后本月数据会被锁定（可随时解锁）。确定结清 ' + now.label + '？')) return;
      if (FB.closeMonth(m)) {
        closeModal(mk);
        toast(now.label + ' 已关账' + (now.warn ? '；还有 ' + now.warn + ' 项待确认，之后可在月结里解锁再改' : ''), 'ok');
        render();
      } else { toast('关账失败', 'err'); }
    });
  }

  /* v127：补单回来要能看见「少了一家」—— 向导不关，单据保存后把它重画一遍 */
  function wzRefresh() {
    if (typeof window.__wzRefresh === 'function') {
      try { window.__wzRefresh(); } catch (e) { }
    }
  }

  /* v127：对账单上缺的那一家 → 直接开一张填好的单（客户名、金额、月末日期） */
  function openStmtFix(m, it) {
    var mod = it.mod || (it.kind === 'receivable' ? 'income' : 'payable');
    /* v131：第 4 步「未分摊的那几笔」→ 直接把那张成本单打开，分摊金额按全额填好，人确认或改小 */
    if (it.type === 'cost' && it.id) {
      ST.mod = 'cost'; ST.page = 1; ST.q = ''; ST.sel = {}; render();
      openRecord(it.id, { allocated: it.full != null ? it.full : it.added });
      toast('已打开这笔成本，分摊金额填成全额了，按实际改完保存', 'info');
      return;
    }
    var d = new Date(+m.slice(0, 4), +m.slice(5, 7), 0);
    var day = m + '-' + (d.getDate() < 10 ? '0' + d.getDate() : '' + d.getDate());
    ST.mod = mod; ST.page = 1; ST.q = ''; ST.sel = {};
    render();
    if (it.type === 'reconcile') {
      /* v135：直接开勾稽面板（对不上的排在最上面，每项都写着差多少） */
      window.FBApp.closeAllModals();
      openReconcile();
      return;
    }
    if (it.type === 'opening') {
      /* v134：直接进「月结与期初余额」，让人当场改期初 */
      window.FBApp.closeAllModals();
      openClosing();
      return;
    }
    if (it.type === 'payroll') {
      /* v132：直接切到工资管理，并起一张本月末的工资计提单 */
      ST.mod = 'payroll'; ST.page = 1; ST.q = ''; ST.sel = {};
      render();
      openRecord(null, { date: day, title: '工资计提', party: '' });
      toast('已打开工资单，按部门把人数和金额填上', 'info');
      return;
    }
    if (mod === 'collect') {
      /* v128：对账单说「收了」→ 开一张收款单。冲哪几张应收不用人挑：
         收款单保存时引擎会按到期日自己冲（settleInMonth）。 */
      openRecord(null, { date: day, amount: it.added || '', party: it.party, title: it.party + ' 回款' });
      toast('已按对账单填好收款单，保存后会自动冲应收', 'info');
      return;
    }
    openRecord(null, {
      date: day, amount: it.added || '',
      party: it.party, customer: it.party, supplier: it.party,
      title: it.party + (it.kind === 'receivable' ? ' 货款' : ' 采购款')
    });
    toast('已按对账单填好「' + it.party + '」，核对金额后保存', 'info');
  }

  function openWizard(month) {
    var m = month || ST.month;
    var mask = modal({
      eyebrow: '月结',
      title: '月结向导 · ' + U.mLabel(m),
      sub: '按步走完，本月账就结清了。每步都能直接跳过去处理，做完回来打勾。',
      size: 'wide',
      body: '<div id="wzBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="wzReset">重置打勾</button>' +
        '<button class="btn ghost" id="wzAuto" title="补提折旧、分配回款、把余额清零的单据改成已完成">自动补全</button>' +
        '<button class="btn ghost" id="wzCheck">关账前体检</button>' +
        '<button class="btn primary" id="wzDone">全部完成，去关账</button>'
    });

    window.__wzRefresh = function () {
      if (!document.body.contains(mask)) { window.__wzRefresh = null; return; }
      draw();
    };

    function draw() {
      var w = FB.wizardState(m);
      var rows = w.steps.map(function (s, i) {
        // v66：skip = 当前模式没有这个模块，这步不参与进度，也不给「去处理」按钮
        if (s.status === 'skip') {
          return '<div class="wz-row skip">' +
            '<span class="wz-tick wz-tick-off" title="当前模式不需要">—</span>' +
            '<div class="wz-main"><div class="wz-name">' + esc(s.name) + '<span class="wz-tag">本模式跳过</span></div>' +
            '<div class="wz-detail">' + esc(s.detail || '') + '</div>' +
            (s.fix && s.fix.length ? '<div class="wz-fix">' +
              s.fix.slice(0, 6).map(function (f, fi) {
                if (f.act) return '<button type="button" class="wz-fixc" data-act="' + f.act + '" title="点一下打开">' + esc(f.label || '去处理') + '</button>';
                if (f.act) return '<button type="button" class="wz-fixc" data-act="' + f.act + '" title="点一下打开">' + esc(f.label || '去处理') + '</button>';
                return '<button type="button" class="wz-fixc" data-fix="' + esc(s.id) + ':' + fi + '" title="' + (f.type === 'cost' ? '点一下打开这笔成本，把分摊金额填好' : '点一下开一张已经填好的单') + '">' +
                  (f.label ? esc(f.label)
                    : (f.type === 'cost' ? '摊 ' : (f.type === 'cleared' ? '收 ' : '＋ ')) + esc(f.party) + (f.added ? ' ' + moneyFmt(f.added) : '')) + '</button>';
              }).join('') +
              (s.fix.length > 6 ? '<span class="wz-fixmore">还有 ' + (s.fix.length - 6) + ' 家</span>' : '') +
              '</div>' : '') + '</div>' +
            '<span class="wz-skip-note">切完整模式可用</span></div>';
        }
        var cls = s.ticked ? 'ok' : s.status;
        var tag = s.ticked ? '已手动打勾' : (s.status === 'ok' ? '已就绪' : (s.status === 'warn' ? '待确认' : '待处理'));
        return '<div class="wz-row ' + cls + '">' +
          '<button class="wz-tick" data-tick="' + s.id + '" aria-pressed="' + (s.ticked ? 'true' : 'false') + '" title="手动打勾">' +
          (s.ticked ? '✓' : (i + 1)) + '</button>' +
          '<div class="wz-main"><div class="wz-name">' + esc(s.name) + '<span class="wz-tag">' + tag + '</span></div>' +
          '<div class="wz-detail">' + esc(s.detail || '') + '</div>' +
            (s.fix && s.fix.length ? '<div class="wz-fix">' +
              s.fix.slice(0, 6).map(function (f, fi) {
                if (f.act) return '<button type="button" class="wz-fixc" data-act="' + f.act + '" title="点一下打开">' + esc(f.label || '去处理') + '</button>';
                return '<button type="button" class="wz-fixc" data-fix="' + esc(s.id) + ':' + fi + '" title="' + (f.type === 'cost' ? '点一下打开这笔成本，把分摊金额填好' : '点一下开一张已经填好的单') + '">' +
                  (f.label ? esc(f.label)
                    : (f.type === 'cost' ? '摊 ' : (f.type === 'cleared' ? '收 ' : '＋ ')) + esc(f.party) + (f.added ? ' ' + moneyFmt(f.added) : '')) + '</button>';
              }).join('') +
              (s.fix.length > 6 ? '<span class="wz-fixmore">还有 ' + (s.fix.length - 6) + ' 家</span>' : '') +
              '</div>' : '') + '</div>' +
          '<button class="btn sm ghost" data-go="' + s.id + '">去处理</button></div>';
      }).join('');
      $('#wzBody', mask).innerHTML =
        '<div class="wz-head"><div class="wz-bar"><i style="width:' + Math.round(w.pct * 100) + '%"></i></div>' +
        '<div class="wz-count"><b>' + w.done + '</b> / ' + w.total + ' 步完成' + (w.skipped ? '（本模式跳过 ' + w.skipped + ' 步）' : '') + (w.ready ? ' · 可以关账了' : '') + '</div></div>' +
        '<div class="wz-list">' + rows + '</div>' +
        '<div class="wz-note">打勾只记在本机，用来提醒自己走到哪一步；「已就绪」是系统按本月数据实时判的，不靠手点。</div>';
      $$('[data-fix]', mask).forEach(function (b) {
        b.addEventListener('click', function () {
          /* v131：按钮要记清自己属于哪一步 —— 以前这里写死了 'docs'，只有第 1 步有按钮时不出错 */
          var key131 = String(b.getAttribute('data-fix') || '').split(':');
          var st2 = FB.wizardState(m).steps.filter(function (x) { return x.id === key131[0]; })[0] || {};
          var it = (st2.fix || [])[+key131[1]];
          if (!it) return;
          openStmtFix(m, it);
        });
      });
      $$('[data-tick]', mask).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-tick');
          var st = FB.wizardState(m);
          var cur = st.steps.filter(function (x) { return x.id === id; })[0];
          FB.wizardTick(m, id, !(cur && cur.ticked));
          draw();
        });
      });
      $$('[data-go]', mask).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-go');
          var s = FB.wizardState(m).steps.filter(function (x) { return x.id === id; })[0];
          if (!s) return;
          closeModal(mask);
          if (s.act === 'reconcile') { openReconcile(m); return; }
          if (s.act === 'reports') { openReports(); return; }
          if (s.act === 'closing') { openClosing(); return; }
          // v66：目标模块在当前模式被隐藏时，不要硬跳进去（以前会进到侧栏里根本没有的页面）
          if (s.mod && !FB.moduleEnabled(s.mod)) {
            toast('「' + FB.moduleName(s.mod) + '」在基本模式下不显示，切完整模式再用', 'info');
            return;
          }
          ST.mod = s.mod; ST.month = m; ST.page = 1; ST.q = ''; render();
        });
      });
    }

    mask.querySelector('#wzAuto').addEventListener('click', function () {
      var r = FB.autoComplete(m);
      if (r.blocked === 'closed') { toast('本月已关账，先解锁再自动补全', 'warn'); return; }
      if (!r.total) { toast('没有能自动处理的项，剩下的要人工看一下', 'info'); return; }
      toast('已自动处理 ' + r.total + ' 项：' + r.acts.map(function (a) { return a.label + ' ' + a.n + ' 条'; }).join('；'), 'ok');
      draw();
      if (typeof render === 'function') render();
    });
    mask.querySelector('#wzCheck').addEventListener('click', function () { openCloseCheck(m); });
    mask.querySelector('#wzReset').addEventListener('click', function () {
      FB.wizardReset(m); draw(); toast('已重置本月打勾记录', 'warn');
    });
    mask.querySelector('#wzDone').addEventListener('click', function () {
      var w = FB.wizardState(m);
      if (!w.ready) { toast('还有 ' + (w.total - w.done) + ' 步没过，处理完再来', 'warn'); return; }
      closeModal(mask); openClosing();
    });
    draw();
  }

  /* ---------------- 收付款批量导入 ---------------- */
  var BATCH_HEAD = ['类型', '日期', '事项', '往来单位', '金额', '维度', '现金流项目', '备注'];
  function batchSample() {
    return [
      ['收款', '2026-08-15', '华东商贸 8 月货款', '华东商贸', '125000', '产品销售', '经营', ''],
      ['付款', '2026-08-16', '付中捷物流运费', '中捷物流', '3200', '物流', '经营', ''],
      ['报销', '2026-08-17', '8 月差旅报销', '张伟', '1800', '管理费用', '经营', ''],
      ['收入', '2026-08-18', '新签服务合同', '新锐科技', '88000', '项目服务', '经营', ''],
      ['支出', '2026-08-19', '办公室租金', '城市服务', '12000', '管理费用', '经营', '']
    ];
  }
  /* ---------- v100：微信 / 支付宝账单导入 ---------- */
  function openWechatImport(pre) {
    pre = pre || {};
    var accounts = (FB.accountList() || []).map(function (a) { return a.name; });
    var guess = accounts.filter(function (n) { return /微信|支付宝|现金|零钱/.test(n); })[0] || accounts[0] || '微信';
    var body = '<div class="form-grid">' +
      '<div class="field span2"><label>把账单导出的 CSV 整段粘在这里（带不带表头都行）</label>' +
      '<textarea id="wxText" rows="8" spellcheck="false" placeholder="交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式&#10;2026-08-03 09:12:00,商户消费,某某材料商,货款,支出,1200.00,零钱"></textarea>' +
      '<div class="hint">支持微信「账单 → 常见问题 → 下载账单 → 用于个人对账」导出的 CSV，也支持支付宝的账单项。<b>这里只认「已收/已付」的钱</b>，未成交的订单不会进账。</div></div>' +
      '<div class="field"><label>记到哪个户</label><select id="wxAcct">' +
      accounts.map(function (n) { return '<option value="' + esc(n) + '"' + (n === guess ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label>已有账单重复时</label><select id="wxDup"><option value="skip">跳过（推荐）</option><option value="keep">照样记，标成疑重</option></select></div>' +
      '<div class="field span2"><div id="wxPrev" class="settle-hint">粘贴后自动预演：多少条能进账、多少条重复、多少条格式不对。</div></div></div>';
    var mask = modal({
      eyebrow: '资金流水', title: '微信 / 支付宝账单导入', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="wxOk" disabled>导入</button>'
    });
    var rows = [], prevOk = false;
    var show = function () {
      var txt = mask.querySelector('#wxText').value || '';
      var box = mask.querySelector('#wxPrev');
      var ok = mask.querySelector('#wxOk');
      if (!txt.trim()) { box.innerHTML = '粘贴后自动预演：多少条能进账、多少条重复、多少条格式不对。'; rows = []; prevOk = false; ok.disabled = true; ok.textContent = '导入'; return; }
      rows = FB.wechatParse(txt);
      var st = FB.wechatStatus(rows);
      prevOk = st.ok > 0;
      ok.disabled = !prevOk;
      ok.textContent = prevOk ? ('导入 ' + st.ok + ' 条') : '没有可导入的行';
      var bad = rows.filter(function (r) { return r.status === 'bad'; }).slice(0, 3)
        .map(function (r) { return '第 ' + r.line + ' 行：' + (r.msg || '格式不对'); }).join('<br>');
      var dup = rows.filter(function (r) { return r.status === 'dup'; }).slice(0, 3)
        .map(function (r) { return r.date + ' ' + (r.counterparty || '—') + ' ' + moneyFmt(r.amount); }).join('<br>');
      box.innerHTML =
        '共读到 <b>' + rows.length + '</b> 行：可导入 <b>' + st.ok + '</b> 条' +
        '（收 ' + moneyFmt(st.inSum) + ' / 付 ' + moneyFmt(st.outSum) + '）' +
        (st.dup ? '，重复 <b>' + st.dup + '</b> 条' : '') +
        (st.bad ? '，格式不对 <b>' + st.bad + '</b> 条' : '') + '。' +
        (dup ? '<div class="wx-more">重复的几条：<br>' + dup + '</div>' : '') +
        (bad ? '<div class="wx-more">读不出来的：<br>' + bad + '</div>' : '');
    };
    mask.querySelector('#wxText').addEventListener('input', show);
    if (pre.text) { mask.querySelector('#wxText').value = pre.text; }
    show();
    mask.querySelector('#wxOk').addEventListener('click', function () {
      var acct = mask.querySelector('#wxAcct').value;
      var dupMode = mask.querySelector('#wxDup').value;
      var r = FB.wechatImport(rows, { account: acct, dup: dupMode });
      closeModal(mask);
      toast('已导入 ' + r.ok + ' 条（收 ' + moneyFmt(r.inSum) + ' / 付 ' + moneyFmt(r.outSum) + '）' +
        (r.dup ? '，跳过重复 ' + r.dup + ' 条' : '') + (r.bad ? '，' + r.bad + ' 条格式不对没导' : ''), 'ok');
      render();
    });
    return mask;
  }

  // ---- v62：模板中心（四个模板一个入口）----
  function openTemplateCenter() {
    var cards = [
      { k: 'opening', t: '建账期初', d: '货币资金 / 应收 / 应付 / 固定资产，一次导完', b: '第一次建账用', f: function () { return openOpeningImport({}); } },
      { k: 'stmtR', t: '客户对账单', d: '一行一笔：期初 / 新增 / 已收 / 期末，按月导', b: '每月必录', f: function () { return openStmtImport('receivable'); } },
      { k: 'stmtP', t: '供应商对账单', d: '同上，管「我还欠谁」', b: '每月必录', f: function () { return openStmtImport('payable'); } },
      { k: 'cash', t: '收支流水', d: '八列一张表：实际收到多少、付出去多少', b: '日常', f: function () { return openCashImport(); } },
      { k: 'pack', t: '模板包', d: '一本 Excel 三张表（流水 + 两张对账单）一起导', b: '月底', f: function () { return openPackImport(); } },
      /* v100：微信/支付宝账单 —— 老板天天用这两个收钱，账上却只有「微信」一个户，
         以前只能一笔笔手敲。现在把账单导出的 CSV 粘进来，方向和日期自动认。 */
      { k: 'wechat', t: '微信/支付宝账单', d: '把账单 CSV 粘进来：自动认收支方向、判重、认到「微信」这个户', b: '每月', f: function () { return openWechatImport(); } }
    ];
    var mask = modal({
      eyebrow: '批量录入',
      title: '模板中心',
      sub: '所有「填 Excel 再导进来」的入口都在这：挑一个，下载模板 → 填好 → 选文件。',
      size: 'wide',
      body: '<div class="tpl-grid">' + cards.map(function (c) {
        return '<button class="tpl-card" data-tpl="' + c.k + '">' +
          '<span class="tpl-badge">' + esc(c.b) + '</span>' +
          '<b>' + esc(c.t) + '</b><i>' + esc(c.d) + '</i>' +
          '<span class="tpl-go">打开 →</span></button>';
      }).join('') + '</div>' +
        '<div class="gd-tip" style="margin-top:12px">不确定用哪个？<b>第一次建账</b>用「建账期初」；<b>每月做账</b>用「客户/供应商对账单」+「收支流水」；<b>想一次导完</b>用「模板包」。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-tpl]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-tpl');
        var c = cards.filter(function (x) { return x.k === k; })[0];
        closeModal(mask);
        if (c) setTimeout(function () { c.f(); }, 180);
      });
    });
    return mask;
  }

  // ---- v61：期初余额模板包（新开账套一次导完）----
  var OPENING_NOTES = [
    '期初余额模板 · 填写说明（v61）',
    '',
    '【什么时候用】刚建账套、要把「建账那天账上有多少东西」一次性填进来的时候。',
    '             四张表各管一类，填几张导几张，不用填全。',
    '',
    '【四张表】',
    '1. 货币资金：一行一个账户（基本户 / 一般户 / 现金 / 微信 / 支付宝），金额是那天账上的余额。',
    '2. 应收期初：一行一个客户，金额是「已交付但还没收到」的钱（按对账单口径，与开票无关）；约定回款日可空。',
    '3. 应付期初：一行一个供应商，金额是「已收货但还没付」的钱；约定付款日可空。',
    '4. 固定资产：一行一台设备/车/装修，原值是买入价，累计折旧是不清楚就填 0。',
    '',
    '【导入后会发生什么】',
    '· 货币资金合计 → 期初货币资金（现金 + 银行）；',
    '· 应收/应付每家 → 一张「期初挂账」单据，资产负债表上看得见，以后收款/付款能自动冲掉；',
    '· 固定资产 → 期初原值与累计折旧，折旧从启用月开始算；',
    '· 期初应收/应付会自动等于这些挂账单的合计，弹窗里那两个框变成只读。',
    '',
    '【注意】',
    '· 同一个客户/供应商重复导入会跳过（提示「已有期初挂账」），不会重复计；',
    '· 表名要含「货币资金 / 应收 / 应付 / 固定资产」字样，程序靠它认表；',
    '· 金额只写数字，不带「¥」和千分位。'
  ];
  function openingTemplateSheets() {
    var m = ST.month || '2026-08';
    return [
      { name: '货币资金', aoa: [['账户', '金额', '备注'],
        ['基本户', 120000, '招商银行 · 尾号 8821'], ['一般户', 30000, ''], ['现金', 3000, '备用金']],
        cols: [{ wch: 16 }, { wch: 14 }, { wch: 28 }] },
      { name: '应收期初', aoa: [['客户', '金额', '约定回款日', '备注'],
        ['华东商贸', 50000, m + '-30', '7 月货款'], ['北方电子', 20000, '', '8 月货款']],
        cols: [{ wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 22 }] },
      { name: '应付期初', aoa: [['供应商', '金额', '约定付款日', '备注'],
        ['华南包材', 30000, m + '-25', '7 月材料款']],
        cols: [{ wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 22 }] },
      { name: '固定资产', aoa: [['资产名称', '原值', '累计折旧', '备注'],
        ['厢式货车', 80000, 20000, '2024 年购入'], ['办公设备', 26000, 8000, '']],
        cols: [{ wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 22 }] },
      { name: '填写说明', aoa: OPENING_NOTES.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ];
  }
  /* v164：把「现在期初是什么、哪天确认过」摆在模板说明上面。
     以前只能看见「下载模板」，刚建完账的人不知道那步到底算不算做完了。 */
  function NowTip() {
    var op = (FB.opening && FB.opening()) || {};
    var at = FB.db && FB.db.meta && FB.db.meta.openingAt;
    var money = +(op.cash || 0) + +(op.bank || 0);
    var allZero = !['cash', 'bank', 'receivable', 'payable'].some(function (k) { return Math.abs(+op[k] || 0) > 0.005; });
    var when = at ? new Date(at) : null;
    var d = when ? (when.getFullYear() + '-' + ('0' + (when.getMonth() + 1)).slice(-2) + '-' + ('0' + when.getDate()).slice(-2) +
      ' ' + ('0' + when.getHours()).slice(-2) + ':' + ('0' + when.getMinutes()).slice(-2)) : '';
    return '<b>当前期初</b>：货币资金 ' + moneyFmt(money) + ' · 应收 ' + moneyFmt(op.receivable || 0) + ' · 应付 ' + moneyFmt(op.payable || 0) +
      (at ? (allZero ? ('　已于 ' + d + ' <em>确认过（全部为 0）</em>') : ('　最近一次修改 ' + d)) : '　<em>还没确认过</em>') +
      '<span class="op-now-h">全 0 也算确认过 —— 以后有数了再导一次就行。' +
      '想把这步重走一遍？<button class="btn xs ghost" id="opAgain">重新确认一次</button></span>';
  }

  function openOpeningImport(opt) {
    opt = opt || {};
    var mask = modal({
      eyebrow: '建账',
      title: '期初余额导入（模板）',
      sub: '把建账那天账上有什么，按模板填好导进来：货币资金、应收、应付、固定资产一次导完。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<button class="btn sm ghost" id="opTpl">下载模板</button>' +
        '<label class="btn sm ghost" for="opFile">选择文件…</label>' +
        '<input id="opFile" type="file" accept=".xlsx,.xls" hidden>' +
        '</div>' +
        '<div class="op-now" id="opNow">' + NowTip() + '</div>' +
        '<div class="gd-tip">模板四张表：货币资金 / 应收期初 / 应付期初 / 固定资产。填几张导几张，不填的留空即可。</div>' +
        '<div id="opPreview" class="bc2-preview"><div class="bc2-empty">还没选文件。点「下载模板」照着填，回来选文件即可预览。</div></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="opRun" disabled>开始导入</button>'
    });
    var picked = null, previewed = null;
    function onAgain() {
      FB.reconfirmOpening();
      var box = mask.querySelector('#opNow');
      if (box) box.innerHTML = NowTip();
      var again2 = mask.querySelector('#opAgain');   /* innerHTML 换掉了旧按钮，得重新绑 */
      if (again2) again2.onclick = onAgain;
      toast('已重新确认期初（金额没动）', 'ok');
      render();
    }
    var again = mask.querySelector('#opAgain');
    if (again) again.onclick = onAgain;
    // 名字别叫 render：会把全局 render() 遮住，末尾调 render() 时拿到 undefined 直接抛错
    function renderPreview(r) {
      previewed = r;
      var box = mask.querySelector('#opPreview');
      var rows = r.sheets.map(function (s) {
        return '<tr class="' + (s.ok ? '' : 'bad') + '"><td>' + esc(s.name) + '</td><td>' + esc(s.label) + '</td>' +
          '<td class="ta-r">' + s.rows + '</td><td>' + (s.ok ? '<span class="tag ok">认得</span>' : '<span class="tag bad">有问题</span>') + '</td></tr>';
      }).join('');
      var sumIn = r.money.total, recv = r.recv, pay = r.pay, fx = r.fixed;
      box.innerHTML = '<table class="bc2-table"><thead><tr><th>表名</th><th>认成</th><th class="ta-r">行数</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="bc2-count" style="margin-top:10px">货币资金 <b>' + moneyFmt(sumIn) + '</b>（' + r.money.accounts.length + ' 个账户）· 应收 <b>' + moneyFmt(recv.total) + '</b>（' + recv.created + ' 家）· 应付 <b>' + moneyFmt(pay.total) + '</b>（' + pay.created + ' 家）' +
        (fx.items ? ' · 固定资产原值 <b>' + moneyFmt(fx.orig) + '</b>，累计折旧 ' + moneyFmt(fx.dep) : '') + '</div>' +
        (r.errors && r.errors.length ? '<div class="bc2-err">' + r.errors.slice(0, 8).map(esc).join('<br>') + '</div>' : '');
      mask.querySelector('#opRun').disabled = !r.sheets.length;
    }
    mask.querySelector('#opTpl').addEventListener('click', function () {
      saveSheets('期初余额模板.xlsx', openingTemplateSheets());
      toast('模板已下载（四张表 + 填写说明）');
    });
    mask.querySelector('#opFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(rd.result, f && f.name);
          picked = wb.SheetNames.map(function (n) {
            return { name: n, aoa: X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' }) };
          });
          renderPreview(FB.importOpeningPack(picked, { dry: true }));
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#opRun').addEventListener('click', function () {
      if (!picked) { toast('先选文件'); return; }
      var r;
      try { r = FB.importOpeningPack(picked, {}); } catch (e) { toast('导入失败：' + e.message); return; }
      toast('期初已导入：货币资金 ' + moneyFmt(r.money.total) + '，应收 ' + r.recv.created + ' 家，应付 ' + r.pay.created + ' 家');
      mask.remove();
      if (opt.after) opt.after(r); else { closeModal(mask); openClosing(); render(); }
    });
    return mask;
  }

  // ---- v60：收支流水（实收实付）导入 ----
  var CASH_HEAD = FB.CASH_HEAD;   // 列定义放 core，界面只引用，避免两处写死
  var CASH_NOTES = [
    '收支流水模板 · 填写说明（v60）',
    '',
    '【用途】把「这个月实际收到多少钱、实际付出去多少钱」整理成一张表，导进来一次入账。',
    '       每一行 = 一笔真实的钱进出（银行/微信/支付宝到账或付款）。',
    '',
    '【八列怎么填】',
    '1. 日期：2026-08-15 或 2026/8/15 都认。',
    '2. 收/支：写「收」或「支」即可（也认 收入 / 支出 / 收款 / 付款）。',
    '3. 金额：只写数字，不要「元」和千分位逗号；必须是正数。',
    '4. 对方单位：收付款的对象（客户、供应商、员工、税务…），可空。',
    '5. 业务分类：这笔钱归到哪类业务（如 产品销售 / 采购货款 / 管理费用 / 差旅费），影响利润表分类。',
    '6. 账户：基本户 / 一般户 / 现金 / 微信 / 支付宝，默认「基本户」。',
    '7. 冲减往来：只有「这笔钱是收客户欠款 / 付供应商欠款」时才填对方名字；',
    '   填了会自动生成收款单/付款单去冲应收应付；留空就只记收入支出，不动往来台账。',
    '8. 摘要：一句话说明，会变成单据标题。',
    '',
    '【导入后会发生什么】',
    '· 每一行 → 一张收入单（带「实际到账」）或支出单（带「实际付款」），并自动生成对应的资金流水；',
    '· 填了「冲减往来」的，额外生成收款单/付款单冲减应收应付；',
    '· 同一张表导两遍不会重复入账（按 日期+收/支+金额+对方+摘要 判重）。',
    '',
    '【注意】这里是「实收实付」口径：钱到了才记。给股东/税务看的报表如果是权责发生制，',
    '        收入应当按对账单上的「本期新增」确认，而不是按到账确认 —— 两者差额就是应收/应付；' +
    '        开票是另一套并行台账（票面 / 税额 / 进销项），不影响收入与应收。',
    '',
    '【报表怎么看】记完这批之后，利润表里「收入/支出」就是本月实际收付；',
    '        资产负债表的应收应付仍然来自对账单导入（谁还欠我、我还欠谁）。'
  ];
  function cashSample() {
    var m = ST.month || '2026-01';
    return [
      [m + '-05', '收', '80000', '华东商贸', '产品销售', '基本户', '华东商贸', '收到 8 月货款'],
      [m + '-08', '支', '30000', '华南包材', '采购货款', '基本户', '华南包材', '付 8 月材料款'],
      [m + '-12', '收', '1200', '', '其他业务', '基本户', '', '银行结息'],
      [m + '-15', '支', '12000', '城市服务', '管理费用', '基本户', '', '办公室租金'],
      [m + '-20', '支', '860', '张伟', '差旅费', '现金', '', '出差高铁票']
    ];
  }
  function cashTemplateSheets() {
    return [
      { name: '收支流水', aoa: [CASH_HEAD].concat(cashSample()),
        cols: [{ wch: 12 }, { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 16 }, { wch: 24 }] },
      { name: '填写说明', aoa: CASH_NOTES.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ];
  }
  function openCashImport() {
    var mask = modal({
      eyebrow: '批量录入',
      title: '收支流水导入（实收实付）',
      sub: '这个月实际收到多少、付出去多少，整理成一张表导进来：每行记一笔收入/支出，自动配资金流水。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<button class="btn sm ghost" id="cfTpl">下载模板</button>' +
        '<button class="btn sm ghost" id="cfDemo">填入示例</button>' +
        '<label class="btn sm ghost" for="cfFile">选择文件…</label>' +
        '<input id="cfFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
        '</div>' +
        '<textarea id="cfText" class="bc2-text" spellcheck="false" wrap="off" placeholder="' +
        '从 Excel 直接复制粘贴，第一行是表头：\n' + CASH_HEAD.join('\t') + '\n' +
        '2026-08-05\t收\t80000\t华东商贸\t产品销售\t基本户\t华东商贸\t收到 8 月货款\n' +
        '（「冲减往来」填了才会生成收款单/付款单去冲应收应付；留空只记收入支出）"></textarea>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="cfDedupe" checked> 跳过重复（日期+收/支+金额+对方+摘要 相同）</label>' +
        '</div>' +
        '<div id="cfPreview" class="bc2-preview"></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="cfRun">开始导入</button>'
    });
    function parse() {
      var txt = mask.querySelector('#cfText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var aoa = lines.map(function (l) { return String(l).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); }); });
      return FB.cashRowsFromAoa(aoa);
    }
    function opts(dry) { return { dry: dry, dedupe: mask.querySelector('#cfDedupe').checked }; }
    function preview() {
      var rows = parse();
      var box = mask.querySelector('#cfPreview');
      if (!rows.length) {
        /* v167：空态给两个真按钮（以前只说「点填入示例」，还得自己去工具条找） */
        box.innerHTML = '<div class="bc2-empty">还没有数据。粘贴表格、选文件，或者先看一份示例。' +
          '<div class="empty-go"><button class="btn sm ghost" id="ceDemo">填一份示例</button>' +
          '<button class="btn sm ghost" id="ceTpl">下载模板</button></div></div>';
        var d1 = box.querySelector('#ceDemo'), d2 = box.querySelector('#ceTpl');
        if (d1) d1.addEventListener('click', function () { var x = mask.querySelector('#cfDemo'); if (x) x.click(); });
        if (d2) d2.addEventListener('click', function () { var x = mask.querySelector('#cfTpl'); if (x) x.click(); });
        return;
      }
      var r;
      try { r = FB.importCashFlow(rows, opts(true)); } catch (e) { box.innerHTML = '<div class="bc2-empty">预览失败：' + esc(e.message) + '</div>'; return; }
      var tagOf = function (x) {
        if (x.status === 'bad') return '<span class="tag bad">' + esc(x.msg) + '</span>';
        if (x.status === 'dup') return '<span class="tag">记过了，跳过</span>';
        return '<span class="tag ok">' + (x.dir === 'in' ? '收入' : '支出') + (x.settle ? ' + 冲往来' : '') + '</span>';
      };
      var body = r.rows.map(function (x) {
        return '<tr class="' + (x.status === 'bad' ? 'bad' : '') + '">' +
          '<td>' + x.line + '</td><td>' + esc(x.date || '—') + '</td><td>' + (x.dir === 'in' ? '收' : (x.dir === 'out' ? '支' : '?')) + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.amount || 0) + '</td><td>' + esc(x.party || '—') + '</td>' +
          '<td>' + esc(x.dim || '—') + '</td><td>' + esc(x.settle || '—') + '</td><td>' + tagOf(x) + '</td></tr>';
      }).join('');
      var sumIn = 0, sumOut = 0, bad = 0;
      r.rows.forEach(function (x) {
        if (x.status === 'bad') bad++;
        else if (x.status !== 'dup') { if (x.dir === 'in') sumIn += x.amount; else sumOut += x.amount; }
      });
      box.innerHTML = '<div class="bc2-count">读到 <b>' + rows.length + '</b> 行：收入 <b>' + moneyFmt(sumIn) + '</b>，支出 <b>' + moneyFmt(sumOut) + '</b>' +
        (r.dup ? '；' + r.dup + ' 行记过了会跳过' : '') + (bad ? '；' + bad + ' 行有问题' : '') + '</div>' +
        '<table class="bc2-table"><thead><tr><th>#</th><th>日期</th><th>收/支</th><th class="ta-r">金额</th><th>对方</th><th>分类</th><th>冲往来</th><th>状态</th></tr></thead><tbody>' + body + '</tbody></table>';
    }
    mask.querySelector('#cfText').addEventListener('input', preview);
    mask.querySelector('#cfDedupe').addEventListener('change', preview);
    mask.querySelector('#cfDemo').addEventListener('click', function () {
      mask.querySelector('#cfText').value = [CASH_HEAD.join('\t')].concat(cashSample().map(function (r) { return r.join('\t'); })).join('\n');
      preview();
    });
    mask.querySelector('#cfTpl').addEventListener('click', function () {
      saveSheets('收支流水模板.xlsx', cashTemplateSheets());
      toast('模板已下载（含填写说明）');
    });
    mask.querySelector('#cfFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(rd.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#cfText').value = aoa.map(function (r) { return r.join('\t'); }).join('\n');
          preview();
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#cfRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据'); return; }
      var r;
      try { r = FB.importCashFlow(rows, opts(false)); } catch (e) { toast('导入失败：' + e.message); return; }
      var c = r.created;
      toast('导入完成：收入 ' + c.income + ' 笔 ' + moneyFmt(c.amountIn) + '，支出 ' + c.expense + ' 笔 ' + moneyFmt(c.amountOut) +
        (c.settle ? '，冲往来 ' + c.settle + ' 笔' : '') + (r.dup ? '，跳过重复 ' + r.dup + ' 行' : ''));
      mask.remove();
      if (typeof render === 'function') render();
    });
    preview();
  }

  // ---- v59：模板包（一本 Excel 三张表，日常维护完一次导进来）----
  var PACK_NOTES = [
    '日常记账模板包 · 填写说明（v59）',
    '',
    '【怎么用】把这本书放在桌面/网盘，平时就当 Excel 记账；月底在系统里「批量录入 → 模板包」选这个文件，一次导完。',
    '',
    '【三张表】',
    '1. 日常流水 —— 每笔钱进出：类型（收款/付款/收入/支出/报销）、日期、事项、往来单位、金额。',
    '    · 收款 = 客户回款，会自动冲应收；付款 = 付供应商，记已付应付；',
    '    · 收入 / 支出 = 不进往来的杂项收支（利息、租金、零星采购），会进利润表；',
    '    · 报销 = 员工报销，记费用；往来单位那列写报销人。',
    '2. 客户对账单 —— 一行一笔（同一家可写多行）：期初余额 / 本期新增 / 本期已收 / 期末余额。',
    '3. 供应商对账单 —— 一行一笔（同一家可写多行）：期初余额 / 本期新增 / 本期已付 / 期末余额。',
    '',
    '【三条规矩】',
    '· 表头别改（第一行那几个中文列名就是识别标志）；列的先后顺序可以调，多出来的列会被忽略。',
    '· 期初余额留空最省事 —— 系统自动取上月末账面未结余额；填了但对不上会被拦下等你确认。',
    '· 日期写 2026-08-15 或 2026/8/15 都认；金额只写数字，不要写「元」和千分位逗号。',
    '',
    '【重复保护】同样的「日期 + 事项 + 对方 + 金额」不会导两次，重复的会跳过并告诉你有几条。',
    '',
    '【什么时候别用它】要给客户出正式对账单、要做成本核算、要对外报送 —— 那几张表请走「完整模式」里的正式单据，模板包只适合一个人日常记账。'
  ];
  function packSampleDocs() {
    var m = ST.month || '2026-01';
    return [
      ['收款', m + '-05', '客户回款', '华东商贸', '80000', '产品销售', '经营', '对账单已收那笔'],
      ['付款', m + '-08', '付供应商货款', '华南包材', '30000', '采购货款', '经营', ''],
      ['收入', m + '-12', '银行利息', '', '1200', '其他业务', '经营', ''],
      ['支出', m + '-15', '办公室租金', '城市服务', '12000', '管理费用', '经营', ''],
      ['报销', m + '-20', '出差高铁票', '张伟', '860', '差旅费', '经营', '附票据 2 张']
    ];
  }
  function packSampleStmt(kind) {
    var isPay = kind === 'payable';
    // v72：列序对齐 STMT_HEAD（… 账期 / 税率 / 不开票 / 归属 / 业务日期 / 摘要 / 备注）
    var bel = isPay ? '营业成本' : '产品销售';
    var bel2 = isPay ? '销售费用' : '其他业务';
    return isPay
      ? [
        ['华南包材', '', '68000', '30000', '', '30', '', '', bel, '', '', '期初留空 = 自动取上月末账面'],
        ['恒信物流', '', '25000', '25000', '', '15', '', '', bel2, '', '', ''],
        ['城南五金', '', '', '', '', '45', '', '', '', '', '', '本月没往来就不填新增']
      ]
      : [
        ['华东商贸', '', '125000', '80000', '', '30', '', '', bel, '', '', '期初留空 = 自动取上月末账面'],
        ['北方电子', '', '46000', '46000', '', '15', '', '', bel2, '', '', ''],
        ['鼎盛机械', '', '', '', '', '45', '', '', '', '', '', '本月没往来就不填新增']
      ];
  }
  function packTemplateSheets() {
    return [
      { name: '日常流水', aoa: [BATCH_HEAD].concat(packSampleDocs()),
        cols: [{ wch: 8 }, { wch: 12 }, { wch: 22 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 20 }] },
      { name: '客户对账单', aoa: [STMT_HEAD].concat(packSampleStmt('receivable')),
        cols: [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 30 }] },
      { name: '供应商对账单', aoa: [STMT_HEAD].concat(packSampleStmt('payable')),
        cols: [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 30 }] },
      { name: '填写说明', aoa: PACK_NOTES.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ];
  }
  function openPackImport() {
    var mask = modal({
      eyebrow: '批量录入',
      title: '模板包导入（三张表一起）',
      sub: '一本 Excel：日常流水 + 客户对账单 + 供应商对账单。日常在 Excel 里维护，月底选这个文件一次导完。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<input type="month" id="pkMonth" class="inp sm" value="' + esc(ST.month) + '" style="width:150px">' +
        '<button class="btn sm ghost" id="pkTpl">下载模板包</button>' +
        '<label class="btn sm ghost" for="pkFile">选择文件…</label>' +
        '<input id="pkFile" type="file" accept=".xlsx,.xls" hidden>' +
        '</div>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="pkFund" checked> 同时生成资金流水</label>' +
        '<label class="chk"><input type="checkbox" id="pkReport"' + (FB.basis() === 'cash' ? ' checked' : '') + '> 现金口径：实收记收入 / 实付记支出</label>' +
        '<label class="chk"><input type="checkbox" id="pkDedupe" checked> 跳过重复流水</label>' +
        '</div>' +
        '<div id="pkPreview" class="bc2-preview"><div class="bc2-empty">还没有文件。先点「下载模板包」，按表头填好再选进来。</div></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="pkRun">开始导入</button>'
    });
    var pack = null;
    function opts(dry) {
      return {
        month: mask.querySelector('#pkMonth').value || ST.month, dry: dry,
        fund: mask.querySelector('#pkFund').checked,
        report: mask.querySelector('#pkReport').checked,
        dedupe: mask.querySelector('#pkDedupe').checked
      };
    }
    function draw(r) {
      var tagOf = function (x) {
        if (!x.kind) return '<span class="tag">' + esc(x.note || '跳过') + '</span>';
        if (x.note) return '<span class="tag bad">' + esc(x.note) + '</span>';
        if (x.kind === 'docs') {
          var bad = x.res && x.res.skip ? ' · 跳过 ' + x.res.skip : '';
          var dup = x.res && x.res.dup ? ' · 重复 ' + x.res.dup : '';
          return '<span class="tag ok">可导 ' + ((x.res && x.res.ok) || 0) + ' 笔' + bad + dup + '</span>';
        }
        var c = (x.res && x.res.created) || {};
        var w = '';
        if (x.res && x.res.dup) w += ' · 已导过 ' + x.res.dup;
        if (x.res && x.res.conflicts && x.res.conflicts.length) w += ' · 期初待确认 ' + x.res.conflicts.length;
        return '<span class="tag ok">新增 ' + moneyFmt(c.added || 0) + ' / 已收付 ' + moneyFmt(c.cleared || 0) + w + '</span>';
      };
      mask.querySelector('#pkPreview').innerHTML =
        '<div class="bc2-count">读到 <b>' + r.sheets.length + '</b> 张表，账期 <b>' + esc(r.month) + '</b></div>' +
        '<table class="bc2-table"><thead><tr><th>工作表</th><th>识别为</th><th class="ta-r">行数</th><th>状态</th></tr></thead><tbody>' +
        r.sheets.map(function (x) {
          var kn = x.kind === 'docs' ? '日常流水' : (x.kind === 'payable' ? '供应商对账单' : (x.kind === 'receivable' ? '客户对账单' : '—'));
          return '<tr><td>' + esc(x.name) + '</td><td>' + kn + '</td><td class="ta-r">' + x.rows + '</td><td>' + tagOf(x) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    function preview() {
      if (!pack) return;
      var r;
      try { r = FB.importPack(pack, opts(true)); } catch (e) {
        mask.querySelector('#pkPreview').innerHTML = '<div class="bc2-empty">解析失败：' + esc(e.message) + '</div>'; return;
      }
      draw(r);
    }
    mask.querySelector('#pkTpl').addEventListener('click', function () {
      saveSheets('日常记账模板_' + (mask.querySelector('#pkMonth').value || ST.month) + '.xlsx', packTemplateSheets());
      toast('模板已下载（三张表 + 填写说明）');
    });
    mask.querySelector('#pkMonth').addEventListener('change', preview);
    mask.querySelector('#pkFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(rd.result, f && f.name);
          pack = wb.SheetNames.map(function (n) {
            var aoa = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' });
            return { name: n, aoa: aoa };
          });
          preview();
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#pkRun').addEventListener('click', function () {
      if (!pack) { toast('先选文件'); return; }
      var r;
      try { r = FB.importPack(pack, opts(false)); } catch (e) { toast('导入失败：' + e.message); return; }
      var t = r.totals;
      toast('导入完成：流水 ' + t.docs + ' 笔' + (t.docsDup ? '（重复 ' + t.docsDup + '）' : '') +
        '，对账单新增 ' + moneyFmt(t.added) + ' / 已收付 ' + moneyFmt(t.cleared));
      mask.remove();
      if (typeof render === 'function') render();
    });
    preview();
  }

  function openBatchImport() {
    var mask = modal({
      eyebrow: '批量录入',
      title: '收付款批量导入',
      sub: '一张表混着收款、付款、报销一起进：收款自动冲应收，付款记为已付应付，报销落费用。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<button class="btn sm ghost" id="bcTpl">下载模板</button>' +
        '<button class="btn sm ghost" id="bcDemo">填入示例</button>' +
        '<button class="btn sm ghost" id="bcTplCenter">模板中心</button>' +
        '<button class="btn sm ghost" id="bcPack">模板包（三表一起）</button>' +
        '<button class="btn sm ghost" id="bcCash">收支流水（实收实付）</button>' +
        '<label class="btn sm ghost" for="bcFile">选择文件…</label>' +
        '<input id="bcFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
        '</div>' +
        '<textarea id="bcText" class="bc2-text" spellcheck="false" placeholder="' +
        '可以直接从 Excel 复制粘贴，第一行是表头：\n类型\t日期\t事项\t往来单位\t金额\t维度\t现金流项目\n收款\t2026-08-15\t华东商贸 8 月货款\t华东商贸\t125000\t产品销售\t经营\n（「现金流项目」可空，填 经营/投资/筹资 会直接决定现金流量表归到哪一类）"></textarea>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="bcFund" checked> 同时生成资金流水（收款记流入，付款/报销/支出记流出）</label>' +
        '<label class="chk"><input type="checkbox" id="bcDedupe" checked> 自动跳过重复记录（日期+事项+对方+金额 相同）</label>' +
        '</div>' +
        '<div id="bcPreview" class="bc2-preview"></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="bcRun">开始导入</button>'
    });

    function parse() {
      var txt = mask.querySelector('#bcText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var head = String(lines[0]).split(sep).map(function (h) { return h.trim(); });
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      var pick = function (cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        return '';
      };
      var out = [];
      for (var i = 1; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        out.push({
          type: pick(cells, ['类型', '单据类型', 'type']),
          date: pick(cells, ['日期', '业务日期', 'date']),
          title: pick(cells, ['事项', '业务事项', '摘要', 'title']),
          party: pick(cells, ['往来单位', '客户', '供应商', '对方', 'party']),
          amount: pick(cells, ['金额', 'amount']),
          dim: pick(cells, ['维度', '业务维度', '分类', 'dim']),
          cashFlow: pick(cells, ['现金流项目', '现金流', '现金分类', 'cashFlow']),
          note: pick(cells, ['备注', 'note'])
        });
      }
      return out;
    }

    function preview() {
      var rows = parse();
      var box = mask.querySelector('#bcPreview');
      if (!rows.length) { box.innerHTML = '<div class="bc2-empty">还没有数据。粘贴表格或点「填入示例」看看格式。</div>'; return; }
      var okType = { '收款': 1, '付款': 1, '报销': 1, '收入': 1, '支出': 1 };
      var head = '<tr><th>#</th><th>类型</th><th>日期</th><th>事项</th><th>往来单位</th><th class="ta-r">金额</th><th>现金流</th></tr>';
      previewPager(box, {
        rows: rows, head: head, cls: 'bc2-table', note: '标红的是类型/日期/金额有问题，导入时会跳过',
        bad: function (r) { return !okType[r.type] || !FB.normDate(r.date) || !FB.parseAmt(r.amount); },
        cell: function (r, i) {
          return '<td>' + (i + 1) + '</td><td>' + esc(r.type || '—') + '</td><td>' + esc(FB.normDate(r.date) || r.date || '—') +
          '</td><td>' + esc(r.title || '—') + '</td><td>' + esc(r.party || '—') + '</td><td class="ta-r">' +
          (FB.parseAmt(r.amount) ? moneyFmt(FB.parseAmt(r.amount)) : '—') + '</td><td>' + esc(r.cashFlow || '—') + '</td>';
        }
      });
    }

    mask.querySelector('#bcText').addEventListener('input', preview);
    mask.querySelector('#bcDemo').addEventListener('click', function () {
      mask.querySelector('#bcText').value = [BATCH_HEAD.join('\t')].concat(batchSample().map(function (r) { return r.join('\t'); })).join('\n');
      preview();
    });
    mask.querySelector('#bcTplCenter').addEventListener('click', function () { mask.remove(); openTemplateCenter(); });
    mask.querySelector('#bcPack').addEventListener('click', function () { mask.remove(); openPackImport(); });
    mask.querySelector('#bcCash').addEventListener('click', function () { mask.remove(); openCashImport(); });
    mask.querySelector('#bcTpl').addEventListener('click', function () {
      var notes = [
        '收付款批量导入模板 · 填写说明',
        '',
        '1. 第一行是表头，第二行起是数据；示例那几行可以直接改成你自己的。',
        '2. 类型只能填：收款 / 付款 / 报销 / 收入 / 支出。',
        '3. 日期写 2026-08-15 这种格式（2026/8/15 也认）。',
        '4. 往来单位写客户或供应商的**全名**，要和期初挂账、应收应付里的一致，收款才能自动冲到那张单据上。',
        '5. 金额填数字，不要带「¥」和千分位。',
        '6. 维度是分类（如 产品销售 / 管理费用），会进利润表的对应行。',
        '7. 现金流项目可空，填 经营 / 投资 / 筹资 会直接决定现金流量表归到哪一类；不填就按事项名推断。',
        '8. 收款按客户「先欠先还」冲销（FIFO）；勾了「同时生成资金流水」，收付款会一起进资金台账。'
      ];
      saveTemplate('收付款批量导入模板.xlsx', '收付款批量导入',
        [BATCH_HEAD].concat(batchSample()),
        [{ wch: 8 }, { wch: 12 }, { wch: 26 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 20 }], notes);
    });
    mask.querySelector('#bcFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(fr.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#bcText').value = aoa.filter(function (r) { return r.join('').trim(); })
            .map(function (r) { return r.join('\t'); }).join('\n');
          preview();
          toast('已读入 ' + Math.max(0, aoa.length - 1) + ' 行', 'ok');
        } catch (err) { toast('文件读不出来：' + err.message, 'err'); }
      };
      fr.readAsArrayBuffer(f);
    });
    mask.querySelector('#bcRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据', 'warn'); return; }
      var res = FB.batchDocImport(rows, {
        fund: mask.querySelector('#bcFund').checked,
        dedupe: mask.querySelector('#bcDedupe').checked
      });
      var msg = '导入 ' + res.ok + ' 条';
      if (res.dup) msg += '，跳过重复 ' + res.dup + ' 条';
      if (res.skip) msg += '，格式有问题 ' + res.skip + ' 条';
      if (res.fund) msg += '；另生成 ' + res.fund + ' 条资金流水';
      toast(msg, res.ok ? 'ok' : 'warn');
      if (res.errors && res.errors.length) {
        var box = mask.querySelector('#bcPreview');
        box.innerHTML = '<div class="bc2-err"><b>' + res.errors.length + ' 行没导进去：</b><ul>' +
          res.errors.slice(0, 12).map(function (e) { return '<li>第 ' + e.line + ' 行：' + esc(e.msg) + '</li>'; }).join('') +
          '</ul>' + (res.errors.length > 12 ? '<p>…还有 ' + (res.errors.length - 12) + ' 行</p>' : '') + '</div>';
      } else {
        closeModal(mask);
      }
      render();
    });
    preview();
  }

