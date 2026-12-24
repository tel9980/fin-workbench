  /* ---------------- v58：月度对账单导入 ---------------- */
  // v70：加「税率」「不开票」两列 —— 税率填了就按含税拆价税，不开票的不进「应开票未开」
  // v72：多一列「归属」—— 应付侧是费用归属（营业成本/销售费用/管理费用/…），应收侧是收入类别（主营/其他业务/营业外收入）
  var STMT_HEAD = ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '税率', '不开票', '归属', '业务日期', '摘要', '备注'];
  function stmtSample(kind) {
    var p = kind === 'payable' ? '华南包材' : '华东商贸';
    var p2 = kind === 'payable' ? '恒信物流' : '北方电子';
    var mm = ST.month || '2026-08';
    var bel = kind === 'payable' ? '营业成本' : '产品销售';
    return [
      ['', '', '', '', '', '', '', '', '', '', '', ''],
      [p, '', '60000', '50000', '', '30', '13%', '', bel, mm + '-05', '8/5 发货', '填了业务日期就按行出单，各算各的账期'],
      [p, '', '65000', '30000+15000', '', '30', '13%', '', bel, mm + '-20', '8/20 补货', '已收写 30000+15000 会拆成两笔，看得出哪天到账'],
      [p2, '', '46000', '46000', '', '15', '6%', '不开票', kind === 'payable' ? '销售费用' : '其他业务', '', '', '不开票也照样确认收入'],
      ['鼎盛机械', '38000', '', '', '', '45', '', '', '', '', '', '不填日期 = 整月汇总一笔（老用法）']
    ];
  }
  /* v73：导入影响清单（对账单 / 批量流水共用） */
  function showImportImpact(r, isPay) {
    var c = r.created || {};
    var rows = [
      { n: (isPay ? '应付单' : '应收单'), v: (c.docs || 0) + ' 张', d: '新增 ' + moneyFmt(c.added || 0) },
      { n: (isPay ? '付款冲销' : '收款冲销'), v: (c.cleared || 0) ? moneyFmt(c.cleared) : '—', d: (c.cleared ? '按「本期已' + (isPay ? '付' : '收') + '」落账' : '本期没填已' + (isPay ? '付' : '收')) },
      { n: '期初调整', v: (c.openAdj || 0) ? moneyFmt(c.openAdj) : '—', d: (c.openAdj ? '与账面期初的差额' : '期初对得上') },
      { n: (isPay ? '费用单' : '收入单'), v: (c.report || 0) + ' 笔', d: (c.report ? '权责制下按净额确认' : '本口径不另记') },
      { n: '增值税', v: (c.tax || 0) ? moneyFmt(c.tax) : '—', d: (c.tax ? '按行上的税率拆出，进税务台账' : '行上没填税率') },
      { n: '资金流水', v: (c.fund || 0) + ' 条', d: (c.fund ? '已同步到「资金账户」' : '没勾「同时生成资金流水」') }
    ];
    var skip = (c.skipClosed || 0) + (r.dup || 0) + (r.conflicts ? r.conflicts.length : 0);
    modal({
      eyebrow: '导入结果',
      title: '这次导进去了什么',
      sub: U.mLabel(r.month) + ' · ' + (isPay ? '应付（供应商）' : '应收（客户）') + (skip ? ' · ' + skip + ' 行没导' : ''),
      size: 'narrow',
      body: '<div class="imp-list">' + rows.map(function (x) {
        return '<div class="imp-row' + (x.v === '—' || /^0 (张|条|笔)$/.test(x.v) ? ' zero' : '') + '">' +
          '<span class="imp-n">' + esc(x.n) + ' <i>' + esc(x.d) + '</i></span>' +
          '<span class="imp-v">' + esc(x.v) + '</span></div>';
      }).join('') + '</div>' +
        '<p class="adv-note">导入可以撤销：按 Ctrl/⌘+Z，或到「审计日志」看这一批的明细。' +
        (c.skipClosed ? ' 有 ' + c.skipClosed + ' 行因本月已关账被拦。' : '') + '</p>',
      footer: '<button class="btn ghost" data-close>知道了</button>'
    });
  }

  function openStmtImport(kind0, pre) {
    var kind = kind0 === 'payable' ? 'payable' : 'receivable';
    pre = pre || {};
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var cash = FB.basis() === 'cash';
    var mask = modal({
      eyebrow: isPay ? '应付' : '应收',
      title: '月度对账单导入',
      sub: '一行一笔：期初 / 本期新增 / 本期已' + (isPay ? '付' : '收') + ' / 期末。同一家一个月可以写多行，填上「业务日期」就逐笔出单、各算各的账期；不填日期仍是一张月末汇总单。期初留空自动取上月末账面。',
      size: 'xwide',
      body: '<div class="bc2">' +
        /* v73：一张弹窗里两侧都能导 —— 以前应收、应付要切模块开两次，一个月至少两趟 */
        '<div class="seg seg-stmt" role="group" aria-label="导入哪一侧">' +
        '<button class="seg-btn' + (isPay ? '' : ' on') + '" data-kd="receivable">应收（客户）</button>' +
        '<button class="seg-btn' + (isPay ? ' on' : '') + '" data-kd="payable">应付（供应商）</button>' +
        '</div>' +
        '<div class="bc2-tools">' +
        '<input type="month" id="stMonth" class="inp sm" value="' + esc(pre.month || ST.month) + '" style="width:150px">' +
        '<button class="btn sm ghost" id="stTpl">下载模板</button>' +
        '<button class="btn sm ghost" id="stCarry">带上期余额</button>' +
        '<button class="btn sm ghost" id="stDemo">填入示例</button>' +
        '<label class="btn sm ghost" for="stFile">选择文件…</label>' +
        '<input id="stFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
        '</div>' +
        /* v224：客户/供应商几个月后才确认对账单是常事，那个月多半已经关账 —— 这里给一个直接补录的入口 */
        '<div id="stClosedTip" class="rpt-note-s" hidden></div>' +
        '<textarea id="stText" class="bc2-text" spellcheck="false" placeholder="' +
        '从 Excel 直接复制粘贴，第一行可以是表头，也可以直接贴数据：\n' +
        '客户/供应商\t期初\t新增\t已收(已付)\t期末\t账期\t税率\t不开票\t归属\t业务日期\t摘要\n' +
        '华东商贸\t\t60000\t50000\t\t30\t13%\t\t产品销售\t2026-08-05\t8/5 发货\n' +
        '华东商贸\t\t65000\t30000+15000\t\t30\t13%\t\t其他业务\t2026-08-20\t8/20 补货\n' +
        '城市服务\t\t45000\t\t\t30\t\t不开票\t\t\t\n' +
        '（期初/期末留空最省事；已收写 30000+15000 会拆成两笔；归属不填按默认）"></textarea>' +
        '<div class="bc2-opts">' +
        /* v100.7（教程实测查漏）：两个勾以前「现金口径才默认勾」，权责发生下默认都不勾 ——
           结果应收台账挂上了、收入没确认、钱也没动，权益被倒挤，正是「账不平但不报警」。
           对账单上的「本期已收」就是真的收了钱、「本期新增」就是该确认的收入，两头都该默认勾。 */
        '<label class="chk"><input type="checkbox" id="stFund"' + ((pre.fund != null ? pre.fund : true) ? ' checked' : '') + '> 同时生成资金流水（' + (isPay ? '流出' : '流入') + '，金额 = 本期已' + (isPay ? '付' : '收') + '）</label>' +
        '<label class="chk"><input type="checkbox" id="stReport"' + ((pre.report != null ? pre.report : true) ? ' checked' : '') + '> ' +
        (cash ? '现金口径：' + (isPay ? '实付记支出' : '实收记收入') + '（口径 A）' : '权责发生：按本期新增确认' + (isPay ? '费用' : '收入') + '（口径 B）') + '</label>' +
        '<label class="chk"><input type="checkbox" id="stAccept"> 接受期初差异（默认拦下来确认，勾了才自动按期初调整）</label>' +
        '</div>' +
        '<div id="stPreview" class="bc2-preview"></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="stRun">开始导入</button>'
    });

    function parse() {
      var txt = mask.querySelector('#stText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var first = String(lines[0]).split(sep).map(function (h) { return String(h).trim().replace(/^"|"$/g, ''); });
      var hasHead = !/^[\d.,\-\s]*$/.test(first.slice(1).join(''));
      var head = hasHead ? first : STMT_HEAD;
      var start = hasHead ? 1 : 0;
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      function pick(cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        for (var q = 0; q < names.length; q++) {
          for (var h in idx) if (String(h).indexOf(names[q]) === 0) return cells[idx[h]];
        }
        return '';
      }
      var out = [];
      for (var i = start; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        out.push({
          party: pick(cells, ['客户/供应商', '往来单位', '客户', '供应商', '单位', '名称', 'party']),
          open: pick(cells, ['期初余额', '期初', 'opening']),
          added: pick(cells, ['本期新增', '新增', '本期发生', '发生额', 'added']),
          cleared: pick(cells, ['本期已收(已付)', '本期已收', '本期已付', '已收', '已付', '回款', 'cleared']),
          close: pick(cells, ['期末余额', '期末', '余额', 'close']),
          term: pick(cells, ['账期天数', '账期', 'term']),
          rate: pick(cells, ['税率', 'rate', 'taxRate']),
          noBill: pick(cells, ['不开票', '开票情况', 'noBill']),
          belong: pick(cells, ['归属', '费用归属', '收入类别', '类别', 'belong']),
          date: pick(cells, ['业务日期', '日期', '发货日期', 'date']),
          note2: pick(cells, ['摘要', '事项', 'memo2']),
          note: pick(cells, ['备注', 'note'])
        });
      }
      return out;
    }
    function opts(dry) {
      return {
        kind: kind, month: mask.querySelector('#stMonth').value, dry: dry,
        fund: mask.querySelector('#stFund').checked,
        report: mask.querySelector('#stReport').checked,
        acceptOpen: mask.querySelector('#stAccept').checked
      };
    }
    /* v224：已关账的月份也能补录 —— 几个月后才确认的对账单，自动「解锁 → 导入 → 重新关账」 */
    function closedTip224() {
      var tip = mask.querySelector('#stClosedTip');
      if (!tip) return;
      var mo = String(mask.querySelector('#stMonth').value || '');
      var closed = false;
      try { closed = typeof FB.isClosed === 'function' && FB.isClosed(mo); } catch (e) { closed = false; }
      if (!closed) { tip.hidden = true; tip.innerHTML = ''; return; }
      tip.hidden = false;
      tip.innerHTML = '<b>' + esc(mo) + ' 已关账</b>。客户/供应商几个月后才确认对账单是常事 —— 可以直接补录：' +
        '<button class="btn sm primary" id="stUnlock224" style="margin-left:8px">解锁这个月并导入</button>' +
        '<span class="dim">（自动解锁 → 导入 → 重新关账）</span>';
    }
    function preview() {
      var rows = parse();
      var box = mask.querySelector('#stPreview');
      if (!rows.length) { box.innerHTML = '<div class="bc2-empty">还没有数据。粘贴表格，或点「填入示例」看看格式。</div>'; return; }
      var r;
      try { r = FB.importStatement(rows, opts(true)); } catch (e) { box.innerHTML = '<div class="bc2-empty">预览失败：' + esc(e.message) + '</div>'; return; }
      var tagOf = function (x) {
        if (x.status === 'conflict') return '<span class="tag warn">' + esc(x.why === 'closeGtSum' ? '三个数对不上，待核对' : '期初不符，待确认') + '</span>';
        if (x.status === 'bad') return '<span class="tag bad">关账拦截</span>';
        if (x.status === 'noop') return '<span class="tag">无变动</span>';
        if (x.status === 'dup') return '<span class="tag">本月已导过</span>';
        if (Math.abs(x.diffClose) > 0.005) return '<span class="tag warn">期末差 ' + moneyFmt(x.diffClose) + '</span>';
        return '<span class="tag ok">对平</span>';
      };
      var body = r.rows.map(function (x) {
        return '<tr class="' + (x.status === 'conflict' || x.status === 'bad' ? 'bad' : '') + '">' +
          '<td>' + x.line + '</td><td>' + esc(x.party) +
          (x.lines > 1 ? '<i class="pst-note">' + x.lines + ' 笔</i>' : '') +
          (x.detail ? '<i class="pst-note">逐笔</i>' : '') + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.bookOpen) + (x.openFromBook ? '<i class="pst-note">已取用</i>' : '') + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.stmtOpen) + '</td><td class="ta-r">' + moneyFmt(x.added) + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.cleared) + (x.derivedCleared ? '<i class="pst-note">按期末反推</i>' : '') + '</td><td class="ta-r">' + moneyFmt(x.close) + '</td>' +
          '<td class="ta-r">' + (x.taxRate || '—') +
          (x.tax > 0.005 ? '<i class="pst-note">税 ' + moneyFmt(x.tax) + '</i>' : '') +
          (x.noBill ? '<i class="pst-note">不开票</i>' : '') + '</td>' +
          '<td>' + esc(x.belong || '—') + (x.belongIn ? '' : '<i class="pst-note">默认</i>') + '</td>' +
          '<td>' + tagOf(x) + '</td></tr>';
      }).join('');
      // v72：列太多（11 列）会顶出弹窗，把「税率」并进税额那一列，
      // 只留 10 列；归属列必须看得见，不然用户填了也不知道有没有生效。
      var head = '<tr><th>#</th><th>' + who + '</th><th class="ta-r">账面期初</th><th class="ta-r">对账单期初</th>' +
        '<th class="ta-r">新增</th><th class="ta-r">已' + (isPay ? '付' : '收') + '</th><th class="ta-r">期末</th>' +
        '<th class="ta-r">税率 / 税额</th><th>' + (isPay ? '费用归属' : '收入类别') + '</th><th>状态</th></tr>';
      var warn = [];
      if (r.dup) warn.push(r.dup + ' 家本月已按同额导过（跳过）');
      if (r.conflicts.length) warn.push(r.conflicts.length + ' 家期初和账面不符（拦下不导，勾「接受期初差异」才调整）');
      if (r.diffs.length) warn.push(r.diffs.length + ' 家期末对不上（会照导，但月结体检会标出来）');
      if (r.errors.length) warn.push(r.errors.length + ' 行数据有问题');
      box.innerHTML = '<div class="bc2-count">读到 <b>' + rows.length + '</b> 行' +
        (warn.length ? '；' + warn.join('；') : '；都可以导') + '</div>' +
        '<table class="bc2-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    }
    mask.querySelector('#stText').addEventListener('input', preview);
    mask.querySelector('#stMonth').addEventListener('change', function () { closedTip224(); preview(); });
    mask.querySelector('#stAccept').addEventListener('change', preview);
    mask.querySelector('#stCarry').addEventListener('click', function () {
      var mv = mask.querySelector('#stMonth').value || ST.month;
      var got = FB.stmtCarryRows(kind, mv);
      if (!got.rows.length) {
        toast('这个月没有需要带的往来单位（上月没导过对账单、台账里也没有未结余额）', 'warn');
        return;
      }
      mask.querySelector('#stText').value = [STMT_HEAD.join('\t')]
        .concat(got.rows.map(function (r) { return r.join('\t'); })).join('\n');
      preview();
      toast('已带出 ' + got.parties + ' 家，期初已按账面填好；只填「本期新增 / 本期已收付」即可');
    });
    mask.querySelector('#stDemo').addEventListener('click', function () {
      mask.querySelector('#stText').value = [STMT_HEAD.join('\t')].concat(stmtSample(kind).map(function (r) { return r.join('\t'); })).join('\n');
      preview();
    });
    mask.querySelector('#stTpl').addEventListener('click', function () {
      var notes = [
        (isPay ? '应付' : '应收') + '月度对账单模板 · 填写说明',
        '',
        '1. 一行一笔（同一家可写多行）：期初余额 / 本期新增 / 本期已' + (isPay ? '付' : '收') + ' / 期末余额，其余列可空。',
        '2. 期初余额**留空**最省事 —— 系统自动取上月末账面该' + who + '的未结余额。',
        '3. 填了期初但对不上账面时，这一行会被**拦下**不导，由你确认后再决定是否按期初调整（不静默吃差额）。',
        '4. 本期新增为负数 = 退货 / 折让，按冲减处理，不会生成负金额单据。',
        '5. 同一家一个月可以写多行：填了「业务日期」就逐行出单、各按自己的日期算账期；不填日期仍汇总成一张月末单。',
        '6. 本期已' + (isPay ? '付' : '收') + ' 会生成' + (isPay ? '付款并冲应付' : '收款单并冲应收') + '；' +
          (cash ? '现金口径下同时记' + (isPay ? '支出' : '收入') + '（实收实付制）。' : '权责发生口径下只冲往来，不另记收入支出。'),
        '7. 期末余额填了但和「期初+新增-已收付」不一致，会照导但月结体检第 24 项会标出来。',
        '8. ' + who + '名称要和系统里完全一致（「华东商贸有限公司」≠「华东商贸」）。'
      ];
      saveTemplate((isPay ? '应付' : '应收') + '月度对账单模板.xlsx', (isPay ? '应付' : '应收') + '对账单',
        [STMT_HEAD].concat(stmtSample(kind)),
        [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 30 }], notes);
      toast('模板已下载');
    });
    mask.querySelector('#stFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(rd.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#stText').value = aoa.map(function (r) { return r.join('\t'); }).join('\n');
          preview();
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    function runImport224(unlock) {
      var rows = parse();
      if (!rows.length) { toast('还没有数据'); return; }
      var mo = String(mask.querySelector('#stMonth').value || '');
      var wasClosed = false;
      if (unlock) {
        try {
          if (typeof FB.isClosed === 'function' && FB.isClosed(mo)) { FB.reopenMonth(mo); wasClosed = true; }
        } catch (e) { toast('解锁失败：' + (e && e.message || e), 'err'); return; }
      }
      var r;
      try { r = FB.importStatement(rows, opts(false)); } catch (e) { toast('导入失败：' + e.message); return; }
      if (!r.ok) { toast(r.errors[0] && r.errors[0].msg || '导入失败'); return; }
      var ycAfter = null;
      if (wasClosed) {
        try {
          var cmr = FB.closeMonth(mo);
          ycAfter = cmr && cmr.yearClose;
        } catch (e) { toast('重新关账失败：' + (e && e.message || e), 'warn'); }
      }
      // v71：关账拦截是硬拦，不能藏在成功消息尾巴里用绿条糊过去
      var allBlocked = !!r.created.skipClosed && !r.created.added && !r.created.cleared;
      var msg = allBlocked
        ? (mo + ' 已关账，' + r.created.skipClosed +
           ' 行全部被拦。点上面「解锁这个月并导入」，自动解锁 → 导入 → 重新关账。')
        : ('导入完成：新增 ' + moneyFmt(r.created.added) + '，已' + (isPay ? '付' : '收') + ' ' + moneyFmt(r.created.cleared));
      if (!allBlocked) {
        if (r.created.openAdj) msg += '，期初调整 ' + moneyFmt(r.created.openAdj);
        if (r.created.report) msg += '，另记' + (isPay ? '支出' : '收入') + ' ' + r.created.report + ' 笔';
        if (ycAfter) {
          if (ycAfter.ok === false) msg += '；' + ycAfter.year + ' 年没自动结转：' + ((ycAfter.blockers || [])[0] || '');
          else if (ycAfter.ok && !ycAfter.already) msg += '；' + ycAfter.year + ' 年已自动结转（利润 ' + moneyFmt(ycAfter.netProfit || 0) + '）';
        }
        if (r.dup) msg += '；' + r.dup + ' 家本月已导过，跳过';
        if (r.conflicts.length) msg += '；' + r.conflicts.length + ' 家期初不符未导（勾「接受期初差异」再导一次）';
        if (r.created.skipClosed) msg = '⚠ ' + r.created.skipClosed + ' 行因关账被拦（本月已关账，先解锁再导）；' + msg;
      }
      toast(msg, allBlocked ? 'warn' : (r.created.skipClosed ? 'warn' : 'ok'));
      mask.remove();
      if (typeof render === 'function') render();
      // v73：导入完给一张「这次动了哪些数」的清单 —— 以前只弹一句 toast，用户不知道
      // 到底生成了几张单、有没有顺带记收入/支出/税，事后要一个个模块去翻。
      if (!allBlocked) showImportImpact(r, isPay);
    }
    mask.querySelector('#stRun').addEventListener('click', function () { runImport224(false); });
    mask.addEventListener('click', function (e) {
      var ub = e.target.closest ? e.target.closest('#stUnlock224') : null;
      if (ub) runImport224(true);
    });
    /* v73：切换应收/应付时把已粘贴的内容原样带过去，不清空 */
    $$('.seg-stmt .seg-btn', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var kd = b.getAttribute('data-kd');
        if (kd === kind) return;
        var txt = mask.querySelector('#stText').value;
        var mo = mask.querySelector('#stMonth').value;
        var fu = mask.querySelector('#stFund').checked;
        var rp = mask.querySelector('#stReport').checked;
        closeModal(mask);
        openStmtImport(kd, { month: mo, text: txt, fund: fu, report: rp });
      });
    });
    if (pre.text) mask.querySelector('#stText').value = pre.text;
    // 从台账「取回重导」进来：把上次的原始行原样铺回输入框
    if (pre.rows && pre.rows.length) {
      mask.querySelector('#stText').value = [STMT_HEAD.join('\t')].concat(pre.rows.map(function (r) {
        return [r.party || '', r.open == null ? '' : r.open, r.added == null ? '' : r.added,
          r.cleared == null ? '' : r.cleared, r.close == null ? '' : r.close,
          r.term == null ? '' : r.term, r.rate || '', r.noBill || '', r.belong || '',
          r.date || '', r.note || '', ''].join('\t');
      })).join('\n');
      toast('已取回 ' + pre.rows.length + ' 行，改完直接重导；同额行会被当成重复跳过');
    }
    preview();
    closedTip224();
  }
  /* v71：对账单台账 —— 「上个月那张对账单导了什么、能不能翻出来重导」。
     导入是一次性的动作，原来导完就只剩单据；现在把每次导入的批次、行数、合计与原始行都留在这里。 */
  /* v140：差额明细 —— 对账单说欠 close，账上是 total，差了 diff；
     中间每一张单列出来（日期/单号/金额/已收付/到月末还欠），人一眼看得出是多记还是漏记。 */
  function openStmtPartyDocs(kind, month, party, closeAmt) {
    var d = FB.stmtPartyDocs(kind, month, party);
    var isPay = d.kind === 'payable';
    var diff = Math.round(((+closeAmt || 0) - d.total) * 100) / 100;
    var mask = modal({
      eyebrow: isPay ? '应付' : '应收',
      title: party + ' · 到 ' + month + ' 月末的每一张单',
      sub: '账上剩 ' + moneyFmt(d.total) + '，对账单说 ' + moneyFmt(closeAmt)
        + '，差 ' + moneyFmt(diff) + '。逐张看，就知道多记了还是漏记了。',
      size: 'wide',
      body: (d.cnt
        ? '<table class="data"><thead><tr><th>日期</th><th>单号</th><th>事项</th>'
          + '<th class="ta-r">单据金额</th><th class="ta-r">已' + (isPay ? '付' : '收') + '</th>'
          + '<th class="ta-r">还欠</th></tr></thead><tbody>'
          + d.rows.map(function (x) {
              return '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.no || '—') + '</td>'
                /* v142：点这一行就打开那张单 —— 「多了 1,000」时得能退回去改原来那张 */
                + '<td><button class="btn sm ghost" data-docid="' + esc(x.id) + '">' + esc(x.title || '—') + '</button>'
                + (x.note ? ' <span class="tag">' + esc(x.note) + '</span>' : '') + '</td>'
                + '<td class="ta-r">' + moneyFmt(x.amount) + '</td>'
                + '<td class="ta-r">' + (x.settled > 0.005 ? moneyFmt(x.settled) : '—') + '</td>'
                + '<td class="ta-r">' + moneyFmt(x.open) + '</td></tr>';
            }).join('')
          + '<tr class="sl-total"><td colspan="5">账上合计（到 ' + esc(month) + ' 月末）</td>'
          + '<td class="ta-r"><b>' + moneyFmt(d.total) + '</b></td></tr>'
          + '</tbody></table>'
        : '<div class="bc2-empty">这家到 ' + esc(month) + ' 月末，账上一张单都没有 —— '
          + '对账单说欠 ' + moneyFmt(closeAmt) + '，说明这几张单还没录进来。</div>')
        + '<div class="rpt-note-s">只列 ' + esc(month) + ' 月末之前的单；之后月份的单不算进来，'
        + '否则差额会跟着后面的月份一直变。'
        + (diff > 0.005 ? ' 差 ' + moneyFmt(diff) + ' 说明账上少了，多半是这几张单还没录 —— 右下可以按差额补一张。'
          : (diff < -0.005 ? ' 账上比对账单多 ' + moneyFmt(-diff) + '：多半是多记了或记重了 —— 点上面那几行里的单，改金额或作废，别用补单去抵。' : ''))
        + '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
        /* v141：账上少了（diff > 0）→ 给「补一张差额单」；账上多了（diff < 0）不给，
           多记的那种要人去原来的单上改，不能靠再记一张把它抵掉。 */
        + (diff > 0.005 ? '<button class="btn" id="spdAdd">补一张 ' + moneyFmt(diff) + ' 的单</button>' : '')
        + (isPay ? '<button class="btn" id="spdPay">按对账单记付款</button>' : '')
    });
    mask.addEventListener('click', function (e) {
      var tg = e.target.closest ? e.target.closest('[data-docid]') : null;
      if (!tg) return;
      var rid = tg.getAttribute('data-docid');
      closeModal(mask);
      ST.mod = d.kind === 'payable' ? 'payable' : 'receivable';
      ST.page = 1; ST.q = ''; ST.sel = {};
      render();
      openRecord(rid);
    });
    var ab = mask.querySelector('#spdAdd');
    if (ab) ab.addEventListener('click', function () {
      /* 补单：金额取差额、日期取月末、往来单位填好 —— 剩下的事项、税率由人填 */
      var dd2 = new Date(+month.slice(0, 4), +month.slice(5, 7), 0);
      var endDay2 = month + '-' + (dd2.getDate() < 10 ? '0' + dd2.getDate() : '' + dd2.getDate());
      closeModal(mask);
      ST.mod = d.kind === 'payable' ? 'payable' : 'receivable';
      ST.page = 1; ST.q = ''; ST.sel = {};
      render();
      openRecord(null, {
        date: endDay2, amount: diff,
        party: party, customer: party, supplier: party,
        title: party + (d.kind === 'payable' ? ' 采购款（对账单补录）' : ' 货款（对账单补录）')
      });
      toast('已按差额填好，事项和税率按实际改完保存', 'info');
    });
    var pb = mask.querySelector('#spdPay');
    if (pb) pb.addEventListener('click', function () {
      if (!(closeAmt > 0.005)) { toast('对账单这家的期末是 0，没什么可付的', 'info'); return; }
      var dd = new Date(+month.slice(0, 4), +month.slice(5, 7), 0);
      var endDay = month + '-' + (dd.getDate() < 10 ? '0' + dd.getDate() : '' + dd.getDate());
      closeModal(mask);
      ST.mod = 'fund'; ST.page = 1; ST.q = ''; ST.sel = {};
      render();
      openRecord(null, { date: endDay, amount: closeAmt, party: party, title: party + ' 付款', direction: '流出' });
      toast('已按对账单填好付款，账户核对一下再保存', 'info');
    });
  }

  /* v159：已核对的能退 —— 只退核对标记，认领要退请用撤销栈 */
  function openStmtFlowChecked(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var L = FB.stmtFlowCheckedList(k, month);
    if (!L.count) { toast('这个月没有核对记录', 'info'); return; }
    var rows = L.rows.map(function (x, i) {
      return '<tr><td><input type="checkbox" class="slun159" value="' + esc(x.flowId) + '" checked></td>' +
        '<td>' + esc(x.party) + '</td><td>' + esc(x.date || '') + ' · ' + esc(x.title) + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="dim">' + esc(String(x.at || '').slice(0, 10)) + (x.claimed ? ' · 已认领' : ' · 只记核对') + '</td></tr>';
    }).join('');
    var mk = modal({
      eyebrow: '流水勾对', title: '撤销核对',
      sub: '这个月核对过 ' + L.count + ' 笔（合计 ' + moneyFmt(L.total) + '），勾掉哪几笔就退哪几笔',
      size: 'wide',
      body: '<table class="data"><thead><tr><th><input type="checkbox" id="slunAll" checked></th><th>' + (k === 'payable' ? '供应商' : '客户') +
        '</th><th>流水</th><th class="ta-r">金额</th><th>核对时间</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="rpt-note-s">撤销只删「核对过」这个标记，不动余额。<b>标着「已认领」的那几笔，撤销核对不会把认领退回去</b> —— 要退认领请到撤销栈点「撤销：批量认领 N 笔」。</div>',
      footer: '<button class="btn ghost" data-close>不改</button><button class="btn primary" id="slunGo">撤销勾选的</button>'
    });
    mk.querySelector('#slunAll').addEventListener('change', function (ev) {
      mk.querySelectorAll('.slun159').forEach(function (cb) { cb.checked = ev.target.checked; });
    });
    mk.querySelector('#slunGo').addEventListener('click', function () {
      var ids = [].slice.call(mk.querySelectorAll('.slun159')).filter(function (cb) { return cb.checked; }).map(function (cb) { return cb.value; });
      if (!ids.length) { toast('先勾几笔', 'warn'); return; }
      var r = FB.stmtFlowUncheck(k, month, ids);
      closeModal(mk);
      toast(r.ok ? '撤销了 ' + r.removed + ' 笔核对' : '这几笔已经不在核对记录里了', r.ok ? 'ok' : 'info');
    });
  }
  /* v154：批量确认的预演 —— 先说清哪几笔会动账、哪几笔只留痕 */
  function openStmtFlowConfirm(kind, month, ids) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var plan = FB.stmtFlowConfirmPlan(k, month, ids);
    if (!plan.items.length) { toast('这几笔之前都核对过了', 'info'); return; }
    var rows = plan.items.map(function (x, i) {
      return '<tr><td>' + (i + 1) + '</td><td>' + esc(x.party) + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td>' + (x.mode === 'claim' ? '<b>认领</b>（会冲这张单）' : '只记核对（不动余额）') + '</td>' +
        '<td class="dim">' + esc(x.why) + '</td></tr>';
    }).join('');
    var mk = modal({
      eyebrow: '流水勾对', title: '一次认掉这些',
      sub: '勾了 ' + ids.length + ' 笔，其中 ' + plan.claimCount + ' 笔会真正认领到单据、' + plan.checkCount + ' 笔只记「核对过」',
      size: 'wide',
      body: '<table class="data"><thead><tr><th>#</th><th>' + (k === 'payable' ? '供应商' : '客户') +
        '</th><th class="ta-r">金额</th><th>做法</th><th>为什么</th></tr></thead><tbody>' + rows + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td colspan="2">合计 ' + plan.items.length + ' 笔</td><td class="num">' + moneyFmt(plan.total) + '</td><td colspan="2"></td></tr></tfoot></table>' +
        (plan.skipped.length ? '<div class="rpt-note-s">跳过 ' + plan.skipped.length + ' 笔：' + plan.skipped.slice(0, 4).map(function (x) { return esc(x.party) + '（' + esc(x.why) + '）'; }).join('；') + '</div>' : '') +
        '<div class="rpt-note-s">「只记核对」不改任何余额 —— 对账单自己生成的流水已经冲过往来，再认领就冲两遍。核对过的那几笔下次不再出现在勾选里。</div>',
      footer: '<button class="btn ghost" data-close>先不动</button><button class="btn primary" id="slfcGo">确认 ' + plan.items.length + ' 笔</button>'
    });
    mk.querySelector('#slfcGo').addEventListener('click', function () {
      var r = FB.stmtFlowConfirm(k, month, plan.items);
      closeModal(mk);
      toast(r.ok
        ? '核对 ' + r.checked + ' 笔' + (r.claimed ? '，其中认领 ' + r.claimed + ' 笔（可整批撤销）' : '（不动余额）')
        : '没认成，刷新后再试', r.ok ? 'ok' : 'warn');
      if (r.failed && r.failed.length) console.warn('[流水勾对] 认领失败', r.failed);
    });
  }
  /* v153：导入刚结束就报差 —— 一张小表，说清哪几家、差多少，一键到台账 */
  function openStmtImportReport(kind0, bad, total) {
    var kind = kind0 === 'payable' ? 'payable' : 'receivable';
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var rows = bad.map(function (b) {
      return '<tr><td>' + esc(b.month) + '</td><td>' + esc(b.party) + '</td>' +
        '<td class="num">' + moneyFmt(b.stmt) + '</td><td class="num">' + moneyFmt(b.book) + '</td>' +
        '<td class="num"><b class="' + (b.diff > 0 ? 'c-red' : 'c-green') + '">' + (b.diff > 0 ? '+' : '') + moneyFmt(b.diff) + '</b></td></tr>';
    }).join('');
    var mk = modal({
      eyebrow: '对账单导入', title: '导进来了，但有对不上的',
      sub: '刚导入的这批里，' + bad.length + ' 家的对账单期末和账上余额不一致',
      size: 'wide',
      body: '<table class="data"><thead><tr><th>月份</th><th>' + who + '</th><th class="ta-r">对账单期末</th>' +
        '<th class="ta-r">账上余额</th><th class="ta-r">差</th></tr></thead><tbody>' + rows + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td colspan="4">合计 ' + bad.length + ' 家</td>' +
        '<td class="num">' + (total > 0 ? '+' : '') + moneyFmt(total) + '</td></tr></tfoot></table>' +
        '<div class="rpt-note-s">差额为正 = 对账单说对方欠得/我们欠得更多，账上少了（多半漏单）；为负 = 账上多记。<br>' +
        '下一步：到台账点「差」看这几家的明细 —— 少了能补一张单，多了能点开原单改。</div>',
      footer: '<button class="btn ghost" data-close>知道了</button>' +
        '<button class="btn primary" id="slrGo">去台账看明细</button>'
    });
    mk.querySelector('#slrGo').addEventListener('click', function () { closeModal(mk); openStmtLedger(kind); });
  }
  function openStmtLedger(kind0) {
    var kind = kind0 === 'payable' ? 'payable' : 'receivable';
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var fmMonCur = '';
    var mask = modal({
      eyebrow: isPay ? '应付' : '应收',
      title: '对账单台账',
      sub: '每次导入都留一条：哪个月、什么时候导的、几家、新增与已' + (isPay ? '付' : '收') + '多少。展开看每家，也可以把上次的行取回来重导。',
      size: 'wide',
      body: '<div id="slBox" class="sl-box"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="slCopy">复制结论发给' + who + '</button>' +
        '<button class="btn ghost" id="slXls">导出 Excel</button>' +
        '<button class="btn ghost" id="slPkg">导出给别的账套</button>' +
        '<button class="btn ghost" id="slImp">从文件导入</button>' +
        '<button class="btn" id="slNew">导入新的</button>'
    });
    var onlyDiff143 = false;
    /* v224：只看还没确认的 —— 客户/供应商拖几个月才回话，待确认的得能一眼挑出来 */
    var onlyPending224 = false;
    /* v224：确认完 draw() 会重画，展开的那月得记住还开着，不然点一下确认就收起来了 */
    var open224 = {};
    /* v149：会计要的是表，不是一段话 —— 导成 xlsx 才能贴进自己的底稿 */
    var xb = mask.querySelector('#slXls');
    if (xb) xb.addEventListener('click', function () {
      try {
        var aoa = FB.stmtLedgerAoa(kind);
        var X = XL();
        var wb = X.utils.book_new();
        var ws = X.utils.aoa_to_sheet(aoa);
        var cols = 8, wch = [22, 14, 14, 14, 14, 14, 14, 26];
        ws['!cols'] = wch.map(function (w) { return { wch: w }; });
        ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: cols - 1 } }];
        X.utils.book_append_sheet(wb, ws, (isPay ? '应付' : '应收') + '对账单台账');
        var tag149 = FB.stmtLedger(kind).length > 1 ? '全部' : (ST.month || '全部');
        writeXlsx(wb, (isPay ? '应付' : '应收') + '对账单台账_' + tag149 + '.xlsx');
        toast('已导出 ' + aoa.length + ' 行，月份按批次分开，不并表', 'ok');
      } catch (e) { toast('导出失败：' + (e && e.message || e), 'err'); }
    });
    /* v150：对账单在账套之间搬 —— 老板一本、代账一本，不用重录 */
    var pk150 = mask.querySelector('#slPkg');
    if (pk150) pk150.addEventListener('click', function () {
      try {
        var pack = FB.stmtLedgerPkg(kind);
        if (!pack.batches.length) { toast('这个账套还没导过对账单，没东西可导', 'warn'); return; }
        download(new Blob([JSON.stringify(pack, null, 1)], { type: 'application/json' }),
          (isPay ? '应付' : '应收') + '对账单包_' + pack.batches.length + '批.json');
        toast('已导出 ' + pack.batches.length + ' 个批次；到另一个账套点「从文件导入」', 'ok');
      } catch (e) { toast('导出失败：' + (e && e.message || e), 'err'); }
    });
    var imp150 = mask.querySelector('#slImp');
    if (imp150) imp150.addEventListener('click', function () {
      var fi = document.createElement('input');
      fi.type = 'file'; fi.accept = '.json,application/json';
      fi.style.display = 'none';
      document.body.appendChild(fi);
      fi.addEventListener('change', function () {
        var f = fi.files && fi.files[0];
        if (!f) { fi.remove(); return; }
        var rd = new FileReader();
        rd.onload = function () {
          var res;
          try { res = FB.stmtLedgerMerge(kind, JSON.parse(String(rd.result || ''))); }
          catch (e) { toast('文件读不了：' + (e && e.message || e), 'err'); fi.remove(); return; }
          fi.remove();
          var msg = [];
          if (res.added.length) msg.push('导入 ' + res.added.length + ' 批');
          if (res.replaced.length) msg.push('覆盖 ' + res.replaced.length + ' 批');
          if (res.skipped.length) msg.push('跳过已有 ' + res.skipped.length + ' 批');
          if (res.bad.length) msg.push('读不了 ' + res.bad.length + ' 条');
          if (res.bad.length) console.warn('[对账单导入]', res.bad);
          /* v153：导完就说差多少 —— 不等人自己点开台账才发现对不上 */
          var bad153 = [], sum153 = 0;
          try {
            var rp153 = FB.stmtImportDiff(kind, res.added.concat(res.replaced));
            bad153 = rp153.rows; sum153 = rp153.total;
          } catch (e) { }
          if (bad153.length) msg.push('其中 ' + bad153.length + ' 家和账上对不上（合计差 ' + (sum153 > 0 ? '+' : '') + moneyFmt(sum153) + '）');
          toast(msg.length ? msg.join('，') : '这个文件里没有能导入的批次', res.ok ? (bad153.length ? 'warn' : 'ok') : 'warn');
          closeModal(mask);
          if (bad153.length) { openStmtImportReport(kind, bad153, sum153); }
          else { openStmtLedger(kind); }
        };
        rd.readAsText(f, 'utf-8');
      });
      fi.click();
    });
    var cp = mask.querySelector('#slCopy');
    if (cp) cp.addEventListener('click', function () {
      /* v145：结论按当前看的范围生成 —— 已经「只看对不上的」就只发对不上的那几家 */
      var txt = FB.stmtLedgerText(kind, {}).text;
      var doCopy = function () {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () { toast('已复制，粘给' + who + '就能发', 'ok'); },
              function () { fallbackCopy(); });
            return;
          }
        } catch (e) { }
        fallbackCopy();
      };
      var fallbackCopy = function () {
        try {
          var ta = document.createElement('textarea');
          ta.value = txt; ta.style.position = 'fixed'; ta.style.left = '-9999px';
          document.body.appendChild(ta); ta.select();
          var okc = document.execCommand('copy');
          document.body.removeChild(ta);
          toast(okc ? '已复制（兼容模式）' : '浏览器不让复制，下面这段自己选一下', okc ? 'ok' : 'warn');
          if (!okc) modal({ title: '对账结论', eyebrow: '复制用', body: '<textarea readonly rows="14" style="width:100%;white-space:pre">' + esc(txt) + '</textarea>', footer: '<button class="btn" data-close>关闭</button>' });
        } catch (e) { toast('复制失败，可以手抄一下', 'warn'); }
      };
      doCopy();
    });
    function draw() {
      var list = FB.stmtLedger(kind);
      var box = mask.querySelector('#slBox');
      if (!list.length) {
        box.innerHTML = '<div class="bc2-empty">' + FB.emptyTip('导入过的对账单', '右下角「导入新的」', '或者从' + who + '那里要一张月度对账单粘进来') +
          '<div class="empty-go"><button class="btn sm primary" id="slGoNew">导入一张 ' + who + ' 的对账单</button></div></div>';
        var g = box.querySelector('#slGoNew');
        if (g) g.addEventListener('click', function () {
          var nb = mask.querySelector('#slNew');
          if (nb) nb.click(); else { closeModal(mask); openStmtImport(kind); }
        });
        return;
      }
      var totA = 0, totC = 0;
      list.forEach(function (x) { totA += x.added; totC += x.cleared; });
      /* v143：台账顶上先报「几家对不上、合计差多少」——
         逐月展开才有差额，人不知道这个月到底要不要管 */
      var bad143 = [];
      list.forEach(function (x) {
        x.list.forEach(function (p) {
          if (Math.abs(+p.diff || 0) > 0.005) bad143.push({ month: x.month, party: p.party, diff: +p.diff });
        });
      });
      var badSum143 = 0;
      bad143.forEach(function (b) { badSum143 = Math.round((badSum143 + b.diff) * 100) / 100; });
      var badLine143 = bad143.length
        ? '<div class="sl-sum sl-bad143">对不上 <b>' + bad143.length + '</b> 家（' + bad143.length + ' 条 · 合计差 <b>'
          + moneyFmt(badSum143) + '</b>）'
          + '<button class="btn sm ghost" id="slOnlyDiff" style="margin-left:8px">' + (onlyDiff143 ? '看全部' : '只看对不上的') + '</button></div>'
        : '<div class="sl-sum sl-ok143">每家都对得上（对账单期末 = 账上余额）</div>';
      /* v224：确认状态 —— 导入只是我们这边记了账，不等于对方认了；谁还没确认、拖了多久，这里看得见 */
      var cst224 = null;
      try { cst224 = FB.stmtConfirmStats(kind); } catch (e) { cst224 = null; }
      var cfm224 = '';
      if (cst224 && (cst224.pending || cst224.confirmed)) {
        cfm224 = '<div class="sl-sum sl-cfm224">对方确认：已确认 <b>' + cst224.confirmed + '</b> 家，待确认 <b class="'
          + (cst224.pending ? 'c-amber' : 'c-green') + '">' + cst224.pending + '</b> 家'
          + (cst224.pending && cst224.oldest ? '（最久 ' + esc(cst224.oldest.month) + ' · ' + esc(cst224.oldest.party)
            + '，已拖 ' + cst224.oldestDays + ' 天）' : '')
          + '<button class="btn sm ghost" id="slOnlyPending224" style="margin-left:8px">'
          + (onlyPending224 ? '看全部' : '只看待确认') + '</button></div>';
      }
      /* v152：对账单说收了钱，那笔钱在流水里是哪一笔 —— 只给候选，不自动认领 */
      var fm152 = null, fmMon152 = (list.some(function (x) { return x.month === ST.month; }) ? ST.month : list[0].month);
      try { fm152 = FB.stmtFlowMatch(kind, fmMon152); } catch (e) { fm152 = null; }
      fmMonCur = fmMon152;
      var flowSec152 = '';
      if (fm152 && (fm152.pairs.length || fm152.unmatched.length)) {
        var rows152 = fm152.pairs.map(function (t) {
          return '<tr><td><input type="checkbox" class="slfk154" value="' + esc(t.flowId) + '"' + (t.exact ? ' checked' : '') + '></td><td>' + esc(t.party) + '</td>' +
            '<td>' + esc(t.date || '（无日期）') + ' <span class="dim">' + moneyFmt(t.amount) + '</span></td>' +
            '<td>' + esc(t.flowDate) + ' · ' + esc(t.flowTitle || '') + ' <span class="dim">' + moneyFmt(t.flowAmount) + '</span></td>' +
            '<td class="num">' + (t.days == null ? '同月' : (t.days === 0 ? '同一天' : t.days + ' 天')) +
            (t.exact ? ' · <b>一分不差</b>' : ' · 差 ' + moneyFmt(Math.abs(t.flowAmount - t.amount)) + '（抹零？）') + '</td></tr>';
        }).join('');
        var un152 = fm152.unmatched.map(function (l) {
          return '<tr><td></td><td>' + esc(l.party) + '</td><td>' + esc(l.date || '（无日期）') + ' <span class="dim">' + moneyFmt(l.amt) + '</span></td>' +
            '<td colspan="2" class="dim">本月流水里没找到金额对得上的</td></tr>';
        }).join('');
        /* v156：口径对照 —— 两个数不一样是正常的，说清差在哪儿 */
        var gap156 = null;
        try { gap156 = FB.stmtFlowGap(kind, fmMon152); } catch (e) { gap156 = null; }
        var gapSec156 = '';
        if (gap156) {
          var g = gap156, diffG = g.gap;
          gapSec156 = '<div class="sl-gap156"><div class="sl-gap-top156">口径对照（' + U.mLabel(g.month) + '）：' +
            '对账单说已' + (isPay ? '付' : '收') + ' <b>' + moneyFmt(g.stmtCleared) + '</b> ｜ ' +
            '本月流水' + (isPay ? '付出' : '收到') + '合计 <b>' + moneyFmt(g.flowTotal) + '</b> ｜ ' +
            '差 <b class="' + (Math.abs(diffG) <= 0.005 ? 'c-green' : 'c-amber') + '">' + (diffG > 0 ? '+' : '') + moneyFmt(diffG) + '</b></div>' +
            '<div class="sl-gap-why156">这两个数<b>本来就不该相等</b>：对账单按对方记账日算「已' + (isPay ? '付' : '收') + '」、只算这一批对账单里的家；' +
            '流水按银行到账日算「进出的钱」，谁打的都算。差通常来自三件事：<br>' +
            '① 跨月 —— 月底对方记了账、钱下月才到（最常见；这月对账单有、这月流水没有）<br>' +
            '② 抹零 / 手续费 / 一笔钱分几次打（金额对得上但笔数不同）<br>' +
            '③ 不是这批对账单的钱 —— 预收、代收代付、别的户打进来的<br>' +
            '按这份账：对账单导入自动生成的流水 <b>' + moneyFmt(g.fromStmt) + '</b>；其余流水 <b>' + moneyFmt(g.other) + '</b>' +
            (g.noFlow > 0.005 ? '；单清了但钱没进账 <b class="c-amber">' + moneyFmt(g.noFlow) + '</b>（对账单说有、流水里没有）' : '') + '。</div></div>';
        }
        var ck159 = null;
        try { ck159 = FB.stmtFlowCheckedList(kind, fmMon152); } catch (e) { ck159 = null; }
        flowSec152 = gapSec156 + '<div class="sl-sum" style="margin-top:10px">流水勾对（' + U.mLabel(fmMon152) + '）：对得上 <b>' + fm152.pairs.length + '</b> 笔，没对上 <b>' + fm152.unmatched.length + '</b> 笔' +
          '<button class="btn sm ghost" id="slFlow152" style="margin-left:8px">去认领</button>' +
          '<button class="btn sm primary" id="slFlow154" style="margin-left:6px">一次认掉勾选的</button>' +
          (ck159 && ck159.count ? '<button class="btn sm ghost" id="slFlow159" style="margin-left:6px">已核对 ' + ck159.count + ' 笔 · 撤销核对</button>' : '') + '</div>' +
          '<table class="data sl-tbl"><thead><tr><th><input type="checkbox" id="slfAll154" checked title="全选"></th><th>' + who + '</th><th>对账单说已' + (isPay ? '付' : '收') + '</th><th>流水里的那一笔</th><th class="ta-r">差</th></tr></thead><tbody>' +
          rows152 + un152 + '</tbody></table>' +
          '<div class="rpt-note-s">只是候选：金额接近不等于同一笔（两家同一天都打 5,000 很常见）。要认领请点「去认领」，认完账上余额才对得上。</div>' +
          (function () {
            var cx = null;
            try { cx = FB.stmtFlowCross(kind, fmMon152); } catch (e) { cx = null; }
            if (!cx || !cx.items.length) return '';
            var lines = cx.items.map(function (x) {
              return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.date || '—') + ' <span class="dim">' + moneyFmt(x.amt) + '</span></td>' +
                '<td>' + esc(x.flowDate) + ' · ' + esc(x.flowTitle) + ' <span class="dim">' + moneyFmt(x.flowAmount) + '</span></td>' +
                '<td class="num">' + (x.days == null ? '' : x.days + ' 天后到') + '</td></tr>';
            }).join('');
            return '<div class="sl-cross157"><div class="sl-cross-top157">跨月到账 <b>' + cx.count + '</b> 笔 · 合计 <b>' + moneyFmt(cx.total) +
              '</b>：对账单说这个月已' + (isPay ? '付' : '收') + '，钱下个月才' + (isPay ? '出' : '到') + '</div>' +
              '<table class="data sl-tbl"><thead><tr><th>' + who + '</th><th>对账单</th><th>下月流水</th><th class="ta-r">差几天</th></tr></thead><tbody>' +
              lines + '</tbody></table>' +
              '<div class="rpt-note-s">这些是「对账单对了、钱在路上」。不用手工调 —— 下个月流水进来时，认领会自动接上；这里只是让这两个数看着对得上。</div></div>';
          })();
      }
      /* v155：近 6 个月的差额趋势 —— 光看这个月不知道是在收敛还是在扩大 */
      var tr155 = null;
      try { tr155 = FB.stmtDiffTrend(kind, 6); } catch (e) { tr155 = null; }
      var trend155 = '';
      if (tr155 && tr155.rows.length >= 2) {
        var mx155 = 1;
        tr155.rows.forEach(function (r) { mx155 = Math.max(mx155, Math.abs(r.sum)); });
        var bars155 = tr155.rows.map(function (r) {
          var h = Math.round(6 + Math.abs(r.sum) / mx155 * 26);
          return '<div class="sl-bar155" title="' + esc(r.label) + '：对不上 ' + r.bad + ' 家 · 合计差 ' + moneyFmt(r.sum) + '">' +
            '<div style="height:' + h + 'px;background:' + (r.bad ? (Math.abs(r.sum) > 0 ? '#e8b04b' : '#4b9e6a') : '#cfd8dd') + '"></div>' +
            '<span>' + esc(String(r.month).slice(5)) + '月</span></div>';
        }).join('');
        var dir155 = tr155.dir === 'worse' ? '<b class="c-red">在扩大</b>' : tr155.dir === 'better' ? '<b class="c-green">在收敛</b>' : '基本持平';
        trend155 = '<div class="sl-trend155"><div class="sl-bars155">' + bars155 + '</div>' +
          '<div class="sl-trend-txt155">近 ' + tr155.rows.length + ' 个月：对不上 <b>' + tr155.first.bad + ' → ' + tr155.last.bad + '</b> 家，' +
          '合计差 <b>' + moneyFmt(tr155.first.sum) + ' → ' + moneyFmt(tr155.last.sum) + '</b> · ' + dir155 + '</div></div>';
      }
      /* v158：老差户 —— 单月看是「这次差 4,000」，连起来看才是「这家一直都差」 */
      var ch158 = null;
      try { ch158 = FB.stmtChronic(kind, 6); } catch (e) { ch158 = null; }
      var chSec158 = '';
      if (ch158 && ch158.rows.length) {
        var chRows = ch158.rows.slice(0, 5).map(function (o) {
          /* v161：点户名 → 这家到最近对不上那个月末的每一张单 */
          return '<tr><td><button class="btn sm ghost sl-chron-link161" data-chron161="' + esc(o.party) + '"' +
            ' title="看这家每一张单">' + esc(o.party) + '</button></td>' +
            '<td class="num">' + o.months + '/' + ch158.months + ' 个月</td>' +
            '<td class="num"><b class="' + (o.lastDiff > 0 ? 'c-red' : 'c-green') + '">' + (o.lastDiff > 0 ? '+' : '') + moneyFmt(o.lastDiff) + '</b></td>' +
            '<td class="num">' + moneyFmt(o.abs) + '</td></tr>';
        }).join('');
        chSec158 = '<div class="sl-chron158"><div class="sl-chron-top158">老是这几家（近 ' + ch158.months + ' 个月对不上的）：<b>' + ch158.count + '</b> 家' +
          (ch158.count > 5 ? '，列出前 5' : '') + '</div>' +
          '<table class="data sl-tbl"><thead><tr><th>' + who + '</th><th class="ta-r">对不上的月数</th><th class="ta-r">最近一次差</th><th class="ta-r">累计｜差｜</th></tr></thead><tbody>' +
          chRows + '</tbody></table>' +
          '<div class="rpt-note-s">每个月都差同一家，通常是同一类错在重复：对账单没导全、发票没开、或者这家的期初一开始就填错了。先修这一家，比每月对一次省事。' +
          '<b>点户名</b>能看到这家到最近一次对不上的那个月末为止的每一张单。</div></div>';
      }
      box.innerHTML = '<div class="sl-sum">共 <b>' + list.length + '</b> 个批次（按月，每月保留最近一次）｜' +
        '新增合计 <b>' + moneyFmt(totA) + '</b>｜已' + (isPay ? '付' : '收') + '合计 <b>' + moneyFmt(totC) + '</b></div>'
        + badLine143 + cfm224 + trend155 + chSec158 + flowSec152 +
        list.map(function (x) {
          var when = x.at ? String(x.at).slice(0, 10) : '';
          return '<div class="sl-item" data-month="' + esc(x.month) + '">' +
            '<div class="sl-head">' +
            '<button class="sl-toggle" data-sl="' + esc(x.month) + '">' +
            '<span class="sl-month">' + esc(x.month) + '</span>' +
            '<span class="sl-meta">' + x.parties + ' 家 · 新增 ' + moneyFmt(x.added) + ' · 已' + (isPay ? '付' : '收') + ' ' + moneyFmt(x.cleared) + '</span>' +
            (x.detail ? '<span class="tag">逐笔</span>' : '') +
            (x.hist.length ? '<span class="tag">重导过 ' + x.hist.length + ' 次</span>' : '') +
            '</button>' +
            '<span class="sl-when">' + esc(when) + '</span>' +
            (x.hasRaw ? '<button class="btn sm ghost" data-reimport="' + esc(x.month) + '">取回重导</button>' : '') +
            (x.unconfirmed ? '<span class="tag warn">待确认 ' + x.unconfirmed + ' 家</span>' : '') +
            (x.unconfirmed ? '<button class="btn sm ghost" data-cfmall="' + esc(x.month) + '">整批确认</button>' : '') +
            '</div>' +
            '<div class="sl-body" id="slb-' + esc(x.month) + '"' + (open224[x.month] ? '' : ' hidden') + '>' +
            '<table class="data sl-tbl"><thead><tr><th>' + who + '</th><th class="ta-r">期初</th><th class="ta-r">新增</th>' +
            '<th class="ta-r">已' + (isPay ? '付' : '收') + '</th><th class="ta-r">期末</th><th class="ta-r">账期</th>' +
            '<th class="ta-r">不含税</th><th class="ta-r">税额</th><th>不开票</th>' +
            /* v139：余额比得了，逐笔付款比不了 —— 这里只比余额 */
            '<th class="ta-r">账上</th><th class="ta-r">差</th>' +
            /* v138：应付这边「已付」有数时给一个入口 —— 由人自己决定这一笔是不是这家付的 */
            '<th>确认</th>' +
            (isPay ? '<th>操作</th>' : '') + '</tr></thead><tbody>' +
            x.list.filter(function (p) {
              if (onlyDiff143 && Math.abs(+p.diff || 0) <= 0.005) return false;
              if (onlyPending224 && p.confirmAt) return false;
              return true;
            })
              .map(function (p) {
              return '<tr><td>' + esc(p.party) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.open) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.added) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.cleared) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.close) + '</td>' +
                '<td class="ta-r">' + (p.term == null || p.term === '' ? '—' : p.term + ' 天') + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.net) + '</td>' +
                '<td class="ta-r">' + (p.tax > 0.005 ? moneyFmt(p.tax) : '—') + '</td>' +
                '<td>' + (p.noBill ? '不开票' : '') + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.book) + '</td>' +
                '<td class="ta-r">' + (Math.abs(p.diff) <= 0.005 ? '—'
                  : '<button class="btn sm ghost" data-diff="' + esc(x.month) + '|' + x.list.indexOf(p) + '">'
                    + '<b class="' + (p.diff > 0 ? 'c-red' : 'c-green') + '">' + moneyFmt(p.diff) + '</b></button>') + '</td>' +
                '<td>' + (p.confirmAt
                  ? '<button class="btn sm ghost" data-unconfirm="' + esc(x.month) + '|' + x.list.indexOf(p) + '" title="点一下取消确认">已确认 '
                    + esc(p.confirmAt) + '（滞后 ' + p.lagDays + ' 天）</button>'
                  : '<button class="btn sm ghost" data-confirm="' + esc(x.month) + '|' + x.list.indexOf(p) + '" title="对方确认后点一下">标记已确认</button>'
                    + '<span class="dim" style="margin-left:6px">已拖 ' + p.lagDays + ' 天</span>') + '</td>' +
                (isPay ? '<td>' + (p.cleared > 0.005
                  ? '<button class="btn sm ghost" data-pay="' + esc(x.month) + '|' + x.list.indexOf(p) + '">按这条记付款</button>'
                  : '') + '</td>' : '') + '</tr>';
            }).join('') + '</tbody></table>' +
            '<div class="rpt-note-s">「账上」= 到本月末为止、这家在账上的应收/应付余额；「差」= 对账单期末 − 账上余额，'
              + '非零说明对账单和账面对不上（正数：账上少了；负数：账上多了）。余额比得了，逐笔付款比不了。'
              + '点这个差额，能看这家到月末为止的每一张单。</div>' +
            (isPay ? '<div class="rpt-note-s">「按这条记付款」只帮你把金额、日期、供应商填好 —— 哪笔钱对应哪家由你自己判断（付款不一一对应是常事）。</div>' : '') +
            (x.hist.length ? '<div class="sl-hist">历史批次：' + x.hist.map(function (h) {
              return (h.at ? String(h.at).slice(0, 10) : '') + '（' + (h.rows || 0) + ' 行）';
            }).join('、') + '</div>' : '') +
            '</div></div>';
        }).join('');
    }
    draw();
    mask.addEventListener('click', function (e) {
      var ob = e.target.closest ? e.target.closest('#slOnlyDiff') : null;
      if (ob) { onlyDiff143 = !onlyDiff143; draw(); return; }
      /* v224：确认 / 取消确认 / 整批确认 —— 对方回话后点一下，台账里就留了「哪天确认的」 */
      var pb224 = e.target.closest ? e.target.closest('#slOnlyPending224') : null;
      if (pb224) { onlyPending224 = !onlyPending224; draw(); return; }
      var cf224 = e.target.closest ? e.target.closest('[data-confirm],[data-unconfirm]') : null;
      if (cf224) {
        var un224 = !!cf224.getAttribute('data-unconfirm');
        var raw224 = String(cf224.getAttribute(un224 ? 'data-unconfirm' : 'data-confirm') || '');
        var pr224 = raw224.split('|');
        var led224 = FB.stmtLedger(kind).filter(function (x) { return x.month === pr224[0]; })[0];
        var it224 = led224 && led224.list[+pr224[1]];
        if (!it224) { toast('这条已经不在了，刷新一下', 'info'); return; }
        var r224 = FB.stmtConfirm(kind, pr224[0], it224.party, un224 ? '' : undefined);
        toast(r224.ok ? (un224 ? '已取消确认：' + it224.party : '已标记确认：' + it224.party) : (r224.msg || '没改成'),
          r224.ok ? 'ok' : 'warn');
        draw();
        return;
      }
      var ca224 = e.target.closest ? e.target.closest('[data-cfmall]') : null;
      if (ca224) {
        var m224 = ca224.getAttribute('data-cfmall');
        var r224b = FB.stmtConfirm(kind, m224, '*', undefined);
        toast(r224b.ok ? '整批已确认：' + m224 + '（' + r224b.hit + ' 家）' : (r224b.msg || '没改成'), r224b.ok ? 'ok' : 'warn');
        draw();
        return;
      }
      /* v152：流水勾对里的「去认领」—— 走的是老的认领弹窗，不新造一套 */
      var fb152 = e.target.closest ? e.target.closest('#slFlow152') : null;
      if (fb152) { closeModal(mask); openClaims(isPay ? 'out' : 'in'); return; }
      /* v154：批量确认 —— 勾了几笔就认几笔，先给预演 */
      var all154 = e.target.closest ? e.target.closest('#slfAll154') : null;
      if (all154) {
        mask.querySelectorAll('.slfk154').forEach(function (cb) { cb.checked = all154.checked; });
        return;
      }
      var go159 = e.target.closest ? e.target.closest('#slFlow159') : null;
      if (go159) { openStmtFlowChecked(kind, fmMonCur || ST.month); return; }
      var go154 = e.target.closest ? e.target.closest('#slFlow154') : null;
      if (go154) {
        var ids154 = [].slice.call(mask.querySelectorAll('.slfk154')).filter(function (cb) { return cb.checked; })
          .map(function (cb) { return cb.value; });
        if (!ids154.length) { toast('先勾几笔再点', 'warn'); return; }
        openStmtFlowConfirm(kind, fmMonCur || ST.month, ids154);
        return;
      }
      /* v161：老差户点户名 —— 直接从「老是这家」跳到「哪张单差」 */
      var ch161 = e.target.closest ? e.target.closest('[data-chron161]') : null;
      if (ch161) {
        var party161 = ch161.getAttribute('data-chron161');
        var chs161 = null;
        try { chs161 = FB.stmtChronic(kind, 6); } catch (e2) { chs161 = null; }
        var row161 = chs161 && chs161.rows.filter(function (o) { return o.party === party161; })[0];
        if (!row161) { toast('这条对不上的记录已经不在了，刷新一下', 'info'); return; }
        var led161 = FB.stmtLedger(kind).filter(function (x) { return x.month === row161.last; })[0];
        var pr161 = led161 && (led161.list || []).filter(function (pp) { return pp.party === party161; })[0];
        closeModal(mask);
        openStmtPartyDocs(kind, row161.last, party161, pr161 ? pr161.close : 0);
        return;
      }
      var tg = e.target.closest ? e.target.closest('[data-sl],[data-reimport],[data-pay],[data-diff]') : null;
      if (!tg) return;
      if (tg.hasAttribute('data-pay')) {
        var pv = String(tg.getAttribute('data-pay')).split('|');
        var pm = pv[0], pi = +pv[1];
        var led = FB.stmtLedger(kind).filter(function (x) { return x.month === pm; })[0];
        var pp = led && led.list ? led.list[pi] : null;
        if (!pp || !(pp.cleared > 0.005)) { toast('这条没有「已付」金额', 'info'); return; }
        var dd = new Date(+pm.slice(0, 4), +pm.slice(5, 7), 0);
        var endDay = pm + '-' + (dd.getDate() < 10 ? '0' + dd.getDate() : '' + dd.getDate());
        closeModal(mask);
        ST.mod = 'fund'; ST.page = 1; ST.q = ''; ST.sel = {};
        render();
        openRecord(null, {
          date: endDay, amount: pp.cleared, party: pp.party,
          title: pp.party + ' 付款', direction: '流出'
        });
        toast('已按对账单填好付款，账户核对一下再保存', 'info');
        return;
      }
      if (tg.hasAttribute('data-diff')) {
        /* v140：点差额 → 这家到月末为止的每一张单，最后一行是账上余额合计 */
        var dv = String(tg.getAttribute('data-diff')).split('|');
        var dm = dv[0], di = +dv[1];
        var dled = FB.stmtLedger(kind).filter(function (x) { return x.month === dm; })[0];
        var dp = dled && dled.list ? dled.list[di] : null;
        if (!dp) return;
        openStmtPartyDocs(kind, dm, dp.party, dp.close);
        return;
      }
      if (tg.hasAttribute('data-reimport')) {
        var mv = tg.getAttribute('data-reimport');
        var rows = FB.stmtLedgerRows(kind, mv);
        if (!rows.length) { toast('这个月没有可重导的原始行', 'info'); return; }
        closeModal(mask);
        openStmtImport(kind, { month: mv, rows: rows });
        return;
      }
      var m = tg.getAttribute('data-sl');
      var body = mask.querySelector('#slb-' + m);
      if (body) { body.hidden = !body.hidden; open224[m] = !body.hidden; }
    });
    var nb = mask.querySelector('#slNew');
    if (nb) nb.addEventListener('click', function () { closeModal(mask); openStmtImport(kind); });
  }

  function openTransitList() {
    var tl = FB.transitList(ST.month);
    var mask = modal({
      eyebrow: '资金',
      title: '在途资金',
      sub: U.mLabel(ST.month) + ' · 客户说已付、银行还没到账的 ' + tl.count + ' 笔，合计 ' + moneyFmt(tl.amount),
      size: 'wide',
      body: tl.count
        ? '<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>单据</th><th>开单日</th>' +
          '<th class="num">未收</th><th class="num">在途</th><th class="num">逾期</th><th>操作</th></tr></thead><tbody>' +
          tl.list.map(function (x) {
            return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.title || '') + '</td>' +
              '<td>' + esc(x.date) + '</td>' +
              '<td class="num">' + moneyFmt(x.open) + '</td>' +
              '<td class="num strong">' + moneyFmt(x.transit) + '</td>' +
              '<td class="num">' + (x.overdue > 0 ? x.overdue + ' 天' : '未逾期') + '</td>' +
              '<td><button class="btn sm" data-tr="' + esc(x.id) + '">已到账</button></td></tr>';
          }).join('') + '</tbody></table></div>' +
          '<div class="rpt-note-s">「已到账」只是清掉在途标记 —— 钱真正进账还要在资金台账里录一笔收款，或在对账单里把「本期已收」填上。</div>'
        : '<div class="adv-note">这个月没有在途资金。客户说已经付了、钱还没到时，去应收列表点那一行的「标记在途」。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-tr]') : null;
      if (!b) return;
      var id = b.getAttribute('data-tr');
      var r = FB.setTransit(id, 0);
      toast(r.ok ? '已标记到账，恢复正常催收口径' : (r.msg || '操作失败'), r.ok ? 'ok' : 'bad');
      closeModal(mask);
      render();
    });
  }

  /* v71：在途资金 —— 客户说「上周就付了」，钱还没到。
     标在途以后：这张单不再算逾期、不进催收名单，但应收余额一分不减（钱确实还没到）。
     到账那天点「到账」，标记清零，再正常走收款冲单。 */
  function openTransit(id) {
    var r = null;
    (FB.records('receivable') || []).forEach(function (x) { if (x.id === id) r = x; });
    if (!r) { toast('找不到这张应收单', 'bad'); return; }
    var open = +r.openAmt || 0;
    var cur = +r.transitAmt || 0;
    var mask = modal({
      eyebrow: '应收',
      title: '在途资金',
      sub: (r.party || '') + ' · ' + (r.title || '') + ' · 未收 ' + moneyFmt(open),
      body: '<div class="ri-field"><label class="ri-l">在途金额</label>' +
        '<div class="ri-v"><input class="inp" id="trAmt" type="number" step="0.01" min="0" max="' + open + '" value="' + (cur > 0 ? cur : open) + '">' +
        '<div class="ri-hint">客户说已经付了、银行还没到账的金额。标了以后这笔钱不再算逾期，也不上催收名单。</div></div></div>' +
        (cur > 0 ? '<div class="ri-card"><div class="ri-row"><span>当前在途</span><b>' + moneyFmt(cur) + '</b></div>' +
          '<div class="ri-row"><span>不计逾期的余额</span><b>' + moneyFmt(Math.max(0, open - cur)) + '</b></div></div>' : ''),
      footer: '<button class="btn ghost" data-close>取消</button>' +
        (cur > 0 ? '<button class="btn" id="trClear">已到账（清掉标记）</button>' : '') +
        '<button class="btn primary" id="trGo">标为在途</button>'
    });
    mask.querySelector('#trGo').addEventListener('click', function () {
      var v = +mask.querySelector('#trAmt').value || 0;
      var rr = FB.setTransit(id, v);
      if (!rr.ok) { toast(rr.msg || '设置失败', 'bad'); return; }
      closeModal(mask);
      toast(rr.transit > 0.005 ? ('已标记在途 ' + moneyFmt(rr.transit) + '，暂不计逾期') : '已清掉在途标记', 'ok');
      render();
    });
    var cb = mask.querySelector('#trClear');
    if (cb) cb.addEventListener('click', function () {
      var rr = FB.setTransit(id, 0);
      closeModal(mask);
      toast(rr.ok ? '已到账，恢复正常催收口径' : (rr.msg || '操作失败'), rr.ok ? 'ok' : 'bad');
      render();
    });
  }

  /* v71：一键红冲。开错票不用再手工复制一张再改负数 —— 选票、确认，红冲票自动生成，原票标「已红冲」。 */
  function openRedInvoice(id) {
    var invs = (FB.records ? FB.records('invoice') : []) || [];
    var mask = modal({
      eyebrow: '发票',
      title: '红冲发票',
      sub: '红冲会生成一张金额、税额都为负的票（票号带 -R），原票标记「已红冲」，账上的销项/进项与税负同时冲回。红冲票本身可以撤销。',
      body: '<div class="ri-field"><label class="ri-l">选发票</label>' +
        '<div class="ri-v"><select class="inp" id="riSel">' +
        '<option value="">— 选一张要红冲的票 —</option>' +
        invs.filter(function (r) { return !r.redOf && !r.redone && r.status !== '已作废'; }).map(function (r) {
          return '<option value="' + esc(r.id) + '"' + (id && r.id === id ? ' selected' : '') + '>' +
            esc((r.date || '') + ' · ' + (r.party || '') + ' · ' + (r.invoiceNo || '无号') + ' · ' + moneyFmt(r.amount || 0)) + '</option>';
        }).join('') + '</select></div></div>' +
        '<div class="ri-field"><label class="ri-l">红冲日期</label><div class="ri-v">' +
        '<span class="date-wrap"><input class="inp" type="date" id="riDate" value="' + esc(FB.stmtMonthEnd ? FB.stmtMonthEnd(ST.month) : (ST.month + '-01')) + '"></span></div></div>' +
        '<div id="riPrev" class="ri-prev"></div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn danger" id="riGo">生成红冲票</button>'
    });
    function prev() {
      var sid = mask.querySelector('#riSel').value;
      var box = mask.querySelector('#riPrev');
      if (!sid) { box.innerHTML = ''; return; }
      var r = null;
      invs.forEach(function (x) { if (x.id === sid) r = x; });
      if (!r) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="ri-card">' +
        '<div class="ri-row"><span>原票</span><b>' + esc(r.invoiceNo || '无号') + '</b></div>' +
        '<div class="ri-row"><span>方向</span><b>' + (FB.invoiceDir(r) === 'in' ? '进项' : '销项') + '</b></div>' +
        '<div class="ri-row"><span>票面（不含税）</span><b>' + moneyFmt(r.amount || 0) + '</b></div>' +
        '<div class="ri-row"><span>税额</span><b>' + moneyFmt(r.taxAmt || 0) + '</b></div>' +
        '<div class="ri-row ri-sum"><span>红冲后</span><b>' + moneyFmt(-Math.abs(+r.amount || 0)) + ' / 税 ' + moneyFmt(-Math.abs(+r.taxAmt || 0)) + '</b></div>' +
        '</div>';
    }
    prev();
    mask.querySelector('#riSel').addEventListener('change', prev);
    mask.querySelector('#riGo').addEventListener('click', function () {
      var sid = mask.querySelector('#riSel').value;
      if (!sid) { toast('先选一张要红冲的票', 'info'); return; }
      var d = mask.querySelector('#riDate').value;
      var r = FB.redInvoice(sid, d);
      if (!r.ok) { toast(r.msg || '红冲失败', 'bad'); return; }
      closeModal(mask);
      toast('已生成红冲票 ' + moneyFmt(r.amount) + '（税 ' + moneyFmt(r.tax) + '）', 'ok');
      render();
    });
  }

  function openBasis() {
    var cur = FB.basis();
    var mask = modal({
      eyebrow: '账套设置',
      title: '记账口径',
      sub: '决定利润表按「钱到没到」还是「业务发生没发生」来算。改这个不影响已录数据，只影响应收应付进不进资产负债表。',
      body: '<div>' +
        '<button class="pick' + (cur === 'cash' ? ' on' : '') + '" data-b="cash">' +
        '<b>收付实现制（现金制）</b><i>实收实付才进收入/支出；应收应付当「谁欠我多少」的台账用，不上资产负债表。最快，但不能直接对外报送。</i></button>' +
        '<button class="pick' + (cur === 'accrual' ? ' on' : '') + '" data-b="accrual">' +
        '<b>权责发生制</b><i>对账单本期新增即确认收入；应收应付是正式资产/负债。合规、能对外报送，但每月要多一步「确认」。</i></button>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.querySelectorAll('.pick').forEach(function (b) {
      b.addEventListener('click', function () {
        FB.setBasis(b.getAttribute('data-b'));
        toast('记账口径已切到' + FB.basisLabel());
        mask.remove();
        if (typeof render === 'function') render();
      });
    });
  }
  function openImport() {
    var k = ST.mod;
    var body =
      '<div class="import-box">' +
      '<p class="modal-text">选择 Excel 文件（.xlsx / .xls），系统按表头名称匹配字段；若文件第一行是「#字段键」，则按键匹配，列顺序怎么变都不会错位。<b>日期与业务事项为必需列</b>，不认识的列可选择自动建成自定义字段。</p>' +
      '<div class="imp-tpl"><button class="btn sm ghost" id="imTpl">下载本模块模板</button><span class="field-hint">带字段键行和填写说明，照着填不会错列</span></div>' +
      '<label class="switch-line"><input type="checkbox" id="autoField" checked><span>为未知列自动创建自定义字段</span></label>' +
      '<label class="switch-line"><input type="checkbox" id="dedupe" checked><span>自动跳过重复记录（日期+事项+往来单位+金额 相同）</span></label>' +
      '<input type="file" id="xlsFile" accept=".xlsx,.xls" hidden>' +
      '<div class="drop-zone" id="dropZone"><div class="dz-icon">⇪</div><div>点击选择文件，或把 Excel 拖到这里</div><div class="dz-hint">支持多行数据，导入后立即写入本机浏览器</div></div>' +
      '<div class="paste-box">' +
      '<div class="paste-head"><b>或者直接粘贴</b><span class="field-hint">从 Excel / WPS 选中一片区域 Ctrl+C，贴到下面 —— 第一行是表头</span></div>' +
      '<textarea class="inp paste-ta" id="pasteTa" rows="5" placeholder="业务日期\t业务事项\t业务对象/部门\t金额\n2026-08-15\t华东商贸 8 月货款\t华东商贸\t125000"></textarea>' +
      '<div class="paste-foot"><button class="btn ghost sm" id="pasteGo">解析粘贴内容</button>' +
      '<span class="field-hint" id="pasteMsg">按 Tab 分列、按换行分行</span></div></div>' +
      '<div id="importPreview"></div></div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '导入 Excel · ' + FB.moduleName(k),
      sub: '第一行为表头，建议先用「下载模板」',
      size: 'wide', body: body, footer: '<button class="btn ghost" data-close>取消</button>'
    });
    mask.querySelector('#imTpl').addEventListener('click', function () {
      try { moduleTemplate(k); } catch (e) { toast('下载失败：' + e.message, 'err'); }
    });
    var fileInput = mask.querySelector('#xlsFile');
    var dz = mask.querySelector('#dropZone');
    dz.addEventListener('click', function () { fileInput.click(); });
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('over'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault(); dz.classList.remove('over');
      if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', function (e) {
      if (e.target.files[0]) handleFile(e.target.files[0]);
    });

    // v22 E-3：粘贴导入 —— 和文件导入走同一条解析/预览/写入路径
    function parsePasted(text) {
      var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() !== ''; });
      if (lines.length < 2) { toast('至少要有一行表头 + 一行数据', 'warn'); return; }
      var aoa = lines.map(function (l) { return l.split('\t').map(function (c) { return c.trim(); }); });
      if (aoa[0].length < 2) {
        // 只粘了一列？再试逗号
        aoa = lines.map(function (l) { return l.split(',').map(function (c) { return c.trim(); }); });
      }
      var r0 = aoa[0];
      var keys = null, head = r0, startIdx = 1;
      if (r0.some(function (x) { return String(x).charAt(0) === '#'; })) {
        keys = r0.map(function (x) { return String(x).replace(/^#/, ''); });
        head = aoa.length > 1 ? aoa[1] : keys.slice();
        startIdx = 2;
      }
      var body2 = aoa.slice(startIdx).filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
      mask.querySelector('#pasteMsg').textContent = '解析到 ' + body2.length + ' 行';
      preview(head, body2, keys);
    }
    mask.querySelector('#pasteGo').addEventListener('click', function () {
      parsePasted(mask.querySelector('#pasteTa').value);
    });
    mask.querySelector('#pasteTa').addEventListener('paste', function () {
      var ta = this;
      // 粘贴后下一帧自动解析，省一次点击
      setTimeout(function () { if (ta.value.trim()) parsePasted(ta.value); }, 30);
    });

    function handleFile(file) {
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XL().read(rd.result, { type: 'array', cellDates: true, raw: false });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { toast('文件是空的', 'err'); return; }
          var r0 = aoa[0].map(function (x) { return String(x).trim(); });
          var keys = null, head = r0, startIdx = 1;
          // 第一行是「#字段键」→ 按 key 匹配（我们自己导出的文件都带这行）
          if (r0.some(function (x) { return x.charAt(0) === '#'; })) {
            keys = r0.map(function (x) { return x.replace(/^#/, ''); });
            head = aoa.length > 1 ? aoa[1].map(function (x) { return String(x).trim(); }) : keys.slice();
            startIdx = 2;
          }
          var body2 = aoa.slice(startIdx).filter(function (r) {
            return r.some(function (c) { return String(c).trim() !== ''; });
          });
          preview(head, body2, keys);
        } catch (err) { toast('读取失败：' + err.message, 'err'); }
      };
      rd.readAsArrayBuffer(file);
    }

    function preview(head, rows, keys) {
      var fs = FB.fields(k);
      var map = head.map(function (h, i) {
        if (keys && keys[i]) {
          var byKey = fs.filter(function (x) { return x.k === keys[i]; })[0];
          if (byKey) return byKey.k;
        }
        var f = matchField(fs, h);
        return f ? f.k : null;
      });
      var known = map.filter(Boolean).length;
      var unknown = head.filter(function (_, i) { return !map[i]; });
      var h = '<div class="preview-head">识别到 <b>' + rows.length + '</b> 行数据，' + known + ' 列已匹配' +
        (unknown.length ? '，' + unknown.length + ' 列未匹配：' + unknown.map(esc).join('、') : '') + '</div>';
      h += '<div class="preview-table"><table><thead><tr>';
      head.forEach(function (hn, i) {
        h += '<th' + (map[i] ? '' : ' class="unmatched"') + '>' + esc(hn) + '</th>';
      });
      h += '</tr></thead><tbody>';
      rows.slice(0, 5).forEach(function (r) {
        h += '<tr>';
        head.forEach(function (_, i) { h += '<td>' + esc(r[i] == null ? '' : (r[i] instanceof Date ? fmtDate(r[i]) : r[i])) + '</td>'; });
        h += '</tr>';
      });
      h += '</tbody></table>' + (rows.length > 5 ? '<div class="preview-more">仅预览前 5 行</div>' : '') + '</div>';
      h += '<div class="preview-actions"><button class="btn primary" id="doImport">确认导入 ' + rows.length + ' 行</button></div>';
      mask.querySelector('#importPreview').innerHTML = h;

      mask.querySelector('#doImport').addEventListener('click', function () {
        var auto = mask.querySelector('#autoField') && mask.querySelector('#autoField').checked;
        var madeFields = [];
        var fsNow = FB.fields(k);
        head.forEach(function (hn, i) {
          if (map[i]) return;
          if (!auto || !hn) return;
          var isMoney = rows.slice(0, 3).every(function (r) { return typeof r[i] === 'number'; });
          var f = FB.addField(k, { label: hn, type: isMoney ? 'money' : 'text', req: 0, options: [], show: 1 });
          map[i] = f.k;
          madeFields.push(hn);
        });
        var okCount = 0, dupCount = 0, skipCount = 0;
        var doDedupe = !mask.querySelector('#dedupe') || mask.querySelector('#dedupe').checked;
        var sig = function (r) {
          return [r.date || '', String(r.title || '').trim(), String(r.party || '').trim(), Math.round((+r.amount || 0) * 100) / 100].join('|');
        };
        var seen = {};
        if (doDedupe) FB.records(k).forEach(function (r) { seen[sig(r)] = 1; });
        rows.forEach(function (r) {
          var rec = {};
          head.forEach(function (hn, i) {
            var key = map[i];
            if (!key) return;
            var f = FB.fields(k).filter(function (x) { return x.k === key; })[0] || {};
            var v = r[i];
            if (f.type === 'date') {
              if (v instanceof Date) v = fmtDate(v);
              else v = String(v).replace(/[\/.]/g, '-').slice(0, 10);
            } else if (f.type === 'money' || f.type === 'number' || f.type === 'percent') {
              v = +String(v).replace(/[¥￥,%\s]/g, '') || 0;
            } else {
              v = v == null ? '' : String(v).trim();
            }
            rec[key] = v;
          });
          if (!rec.date || !rec.title) { skipCount++; return; }
          if (!rec.status) rec.status = '已完成';
          if (doDedupe) {
            var s = sig(rec);
            if (seen[s]) { dupCount++; return; }
            seen[s] = 1;
          }
          FB.addRecord(k, rec);
          okCount++;
        });
        closeModal(mask);
        render();
        var msg = '已导入 ' + okCount + ' 条记录';
        if (dupCount) msg += '，跳过 ' + dupCount + ' 条重复';
        if (skipCount) msg += '，' + skipCount + ' 条缺日期/事项未导入';
        if (madeFields.length) msg += '，新增字段：' + madeFields.join('、');
        toast(msg);
      });
    }
    function fmtDate(d) {
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    }
  }
