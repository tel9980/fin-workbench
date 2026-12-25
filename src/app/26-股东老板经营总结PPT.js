  /* ---------------- 应收 / 应付 对账表（按对账金额批量导入导出） ---------------- */
  function openArAp(kind) {
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var rows = FB.arApRows(kind, ST.month);
    var totalOpen = rows.slice(1).reduce(function (a, r) { return a + (+r[5] || 0); }, 0);
    var bal = FB.balanceOf(kind, ST.month);
    var body =
      '<p class="modal-text">导出的「对账未' + (isPay ? '付' : '收') + '金额」就是会计对账单上的余额。<b>直接改这一列</b>再导回来，系统按「单据ID → 单位+金额+日期」匹配到原单据并写入余额，不动业务分录；匹配不到的行会新建一张「期初挂账」单据。</p>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="arapExport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出对账表</button>' +
      '<button class="btn ghost sm" id="arapImport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入对账金额</button>' +
      '<span class="adj-hint">对账差额从当前账期（' + U.mLabel(ST.month) + '）起生效</span>' +
      '<input type="file" id="arapFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar adj-bar2">' +
      '<button class="btn ghost sm" id="arapMtpl"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>下载月度对账模板</button>' +
      '<button class="btn ghost sm" id="arapMimport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入月度对账</button>' +
      '<span class="adj-hint">一行一个' + who + '：本期' + (isPay ? '应付' : '应收') + '按对账金额建单，本期' + (isPay ? '实付' : '实收') + '按实际' + (isPay ? '付款' : '到账') + '冲销，差额自动留作未' + (isPay ? '付' : '收') + '</span>' +
      '<input type="file" id="arapMfile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar adj-bar2">' +
      '<button class="btn ghost sm" id="arapMpaste"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M6 3.5h4M4.5 3.5h-1v10h9v-10h-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 8h5M5.5 10.5h3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>从 Excel 粘贴</button>' +
      '<span class="adj-hint">复制「' + who + ' / 本期' + (isPay ? '应付' : '应收') + ' / 本期' + (isPay ? '实付' : '实收') + '」三列（含表头）直接贴进来，不用先存文件</span>' +
      '</div>' +
      // v79：默认查重。本月已经导过的行会整行跳过（不会把应收算两遍）；
      // 只有明确要重来一遍时才勾这个 —— 勾了就是你自己要求「再记一遍」。
      '<label class="switch-line mforce-line"><input type="checkbox" id="arapMforce"><span>本月已导过也重导（不查重，会产生第二套单）</span></label>' +
      '<div class="paste-box" id="arapMbox" hidden>' +
      '<div class="paste-head">粘贴区<span>从 Excel 选中三列复制，Ctrl+V 贴到这里</span></div>' +
      '<textarea id="arapMta" class="paste-ta" placeholder="' + who + '\t本期' + (isPay ? '应付' : '应收') + '\t本期' + (isPay ? '实付' : '实收') + '"></textarea>' +
      '<div class="paste-foot"><button class="btn primary sm" id="arapMgo">解析并导入</button><span class="paste-msg" id="arapMmsg"></span></div>' +
      '</div>' +
      '<div class="arap-sum"><div><span>' + who + '数</span><b>' + (rows.length - 1) + '</b></div>' +
      '<div><span>表内未' + (isPay ? '付' : '收') + '合计</span><b>' + moneyFmt(totalOpen) + '</b></div>' +
      '<div><span>账面余额</span><b' + (Math.abs(totalOpen - bal) > 0.51 ? ' class="bad"' : '') + '>' + moneyFmt(bal) + '</b></div>' +
      '<div><span>差额</span><b' + (Math.abs(totalOpen - bal) > 0.51 ? ' class="bad"' : '') + '>' + moneyFmt(totalOpen - bal) + '</b></div></div>' +
      '<div class="preview-table arap-table"><table><thead><tr>' +
      ['客户/供应商', '业务日期', '业务事项', '单据金额', '已' + (isPay ? '付' : '收') + '金额', '对账未' + (isPay ? '付' : '收'), '约定日期'].map(function (x) { return '<th>' + x + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      rows.slice(1).filter(function (r) { return (+r[5] || 0) > 0.005; }).concat(
        rows.slice(1).filter(function (r) { return (+r[5] || 0) <= 0.005; })
      ).slice(0, 20).map(function (r) {
        return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td>' +
          '<td class="num">' + moneyFmt(r[3]) + '</td><td class="num">' + moneyFmt(r[4]) + '</td>' +
          '<td class="num' + (+r[5] > 0 ? ' hot' : '') + '">' + moneyFmt(r[5]) + '</td><td>' + esc(r[6] || '—') + '</td></tr>';
      }).join('') +
      '</tbody></table><div class="preview-more">共 ' + (rows.length - 1) + ' 行（其中未' + (isPay ? '付' : '收') + ' ' +
      rows.slice(1).filter(function (r) { return (+r[5] || 0) > 0.005; }).length + ' 行），此处按「未结清优先」预览前 20 行；完整数据请导出 Excel</div></div>';

    var mask = modal({
      eyebrow: '对账', title: (isPay ? '应付' : '应收') + '对账表',
      sub: '按对账金额批量导入 / 导出', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#arapExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        var ws = XL().utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 18 }, { wch: 12 }, { wch: 24 }, { wch: 13 }, { wch: 13 }, { wch: 15 }, { wch: 12 }, { wch: 22 }];
        XL().utils.book_append_sheet(wb, ws, isPay ? '应付对账' : '应收对账');
        writeXlsx(wb, (isPay ? '应付' : '应收') + '对账表_' + ST.month + '.xlsx');
        toast('已导出 ' + (rows.length - 1) + ' 行对账表');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#arapImport').addEventListener('click', function () {
      mask.querySelector('#arapFile').click();
    });

    // v43：模板改成「名字预填好、你只填金额」。
    // 以前模板里放的是两行带数字的示例（示例客户A 10000/8000）—— 那不是提示，是真实数据：
    // 谁忘了删这两行，导进去就凭空多出「示例客户A 应收 ¥10,000」。现在示例说明挪到「填写说明」页，
    // 数据页只预填账套里已有的往来单位名（按累计金额倒序），金额全留空，空行导入时直接跳过。
    mask.querySelector('#arapMtpl').addEventListener('click', function () {
      var parties = [];
      try { parties = FB.partyBook().map(function (x) { return x.name; }); } catch (e) { parties = []; }
      var aoa = [[who, '本期' + (isPay ? '应付' : '应收'), '本期' + (isPay ? '实付' : '实收'), '业务日期', '约定' + (isPay ? '付款' : '回款') + '日', '备注']];
      parties.forEach(function (n) { aoa.push([n, '', '', '', '', '']); });
      for (var i = 0; i < 5; i++) aoa.push(['', '', '', '', '', '']);
      saveTemplate((isPay ? '应付' : '应收') + '月度对账模板.xlsx', '月度对账', aoa, [26, 14, 14, 14, 14, 30], [
        '月度对账模板 · 填写说明',
        '',
        '1. 数据页的「' + who + '」已经按你账套里的往来单位预填好了（按累计金额从大到小），你只填金额。',
        '2. 没填金额的行会自己跳过，不报错、不产生单据 —— 所以整张表只填你这次对过账的那几家就行。',
        '3. 下面还留了 5 行空白，碰到账套里没有的新' + who + '，直接在空白行写名字。',
        '4. 「' + who + '」名称要和系统里完全一致（这是匹配键）—— 写错会当成一家新' + who + '，对不上原来的欠款。',
        '5. 「本期' + (isPay ? '应付' : '应收') + '」填对方对账单上的本期金额，会生成一张' + (isPay ? '应付' : '应收') + '单据；',
        '6. 「本期' + (isPay ? '实付' : '实收') + '」填银行实际' + (isPay ? '付出' : '到账') + '的钱，会自动冲销这家最早的未' + (isPay ? '付' : '收') + '单据；',
        '7. 两个数不一样很正常：差额就是还没' + (isPay ? '付' : '收') + '的钱，留在余额里，账龄照样算。',
        '8. 「业务日期」可以写 2026-08-05、2026/8/5、20260805，也可以只写 2026-08（记到 8 月 28 日），留空默认本月 28 日。',
        '9. 「约定' + (isPay ? '付款' : '回款') + '日」留空则按单据日期算账龄。',
        '',
        '⚠ 同一家、同一个月，别既逐笔开单又填这张对账 —— 应收会算两遍。已经逐笔开过单的月份，这一行留空。'
      ]);
      toast('月度对账模板已下载（' + parties.length + ' 个' + who + '名字已预填）');
    });

    mask.querySelector('#arapMimport').addEventListener('click', function () {
      // v79：先告诉一句「这个月已经导过 N 家」，再开文件框
      try {
        var done = FB.monthlyReconDone(kind, ST.month);
        if (done.count) {
          toast('本月已导过 ' + done.count + ' 家的月度对账（合计 ' + moneyFmt(done.amount) + '）：同额的行会自动跳过，勾「已导过也重导」才会再记一遍', 'warn');
        }
      } catch (e) { }
      mask.querySelector('#arapMfile').click();
    });

    function applyMonthly(aoa) {
      if (!aoa || !aoa.length) { toast('没有可导入的内容', 'warn'); return; }
      var forceEl = mask.querySelector('#arapMforce');
      var force = !!(forceEl && forceEl.checked);
      var r = FB.importMonthlyRecon(kind, aoa, { month: ST.month, force: force });
      if (!r.lines) {
        toast('没有解析到有效行：' + ((r.errors && r.errors[0]) || '检查表头是否为「' + who + ' / 本期' + (isPay ? '应付' : '应收') + '」'), 'err');
        return;
      }
      closeModal(mask); render();
      toast('月度对账已导入：' + r.lines + ' 行，实' + (isPay ? '付' : '收') + ' ' + moneyFmt(r.cashTotal) +
        (r.dup ? '；' + r.dup + ' 行本月已导过，已跳过（没有算两遍）' : '') +
        (r.skipped ? '；' + r.skipped + ' 行没填金额，已跳过' : ''),
        r.dup && !r.ar && !r.cash ? 'warn' : '');
      openReconResult(kind, r);
    }
    mask.querySelector('#arapMpaste').addEventListener('click', function () {
      var box = mask.querySelector('#arapMbox');
      box.hidden = !box.hidden;
      if (!box.hidden) mask.querySelector('#arapMta').focus();
    });
    mask.querySelector('#arapMta').addEventListener('input', function () {
      var aoa = textToAoa(this.value);
      mask.querySelector('#arapMmsg').textContent = aoa ? '解析到 ' + Math.max(0, aoa.length - 1) + ' 行' : '';
    });
    mask.querySelector('#arapMgo').addEventListener('click', function () {
      applyMonthly(textToAoa(mask.querySelector('#arapMta').value));
    });
    mask.querySelector('#arapMfile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = readWorkbook(rd.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { alert('文件是空的'); return; }
          applyMonthly(aoa);
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });

    mask.querySelector('#arapFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = readWorkbook(rd.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { alert('文件是空的'); return; }
          var r = FB.importArAp(kind, aoa, { month: ST.month });
          var msg = '匹配到已有单据 ' + r.matched + ' 行（更新 ' + r.updated + ' 行）' +
            (r.created ? '，新建挂账 ' + r.created + ' 行' : '') +
            '\n表内未' + (isPay ? '付' : '收') + '合计：' + moneyFmt(r.totalOpen);
          if (r.errors && r.errors.length) msg += '\n\n以下行有问题：\n' + r.errors.slice(0, 20).join('\n');
          alert(msg);
          closeModal(mask); render();
          toast('对账已导入：更新 ' + r.updated + ' 行' + (r.created ? '，新建 ' + r.created + ' 行' : ''));
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });
  }

  /* ---------------- 股东 / 老板 经营总结 PPT ---------------- */
  var SH_MODE = 'month';
  var SH_OUTLINE = {
    month: ['封面：公司 · 期间 · 三个核心数字',
      '本期经营概览：六张指标卡 + 本月要点 + 勾稽结论',
      '收入与利润：近 6 个月双色柱 + 利润表（本月 / 本年累计）',
      '收入与成本费用结构：构成占比表 + 条形',
      '资产负债与现金流：两表简表 + 平衡校验',
      '应收与应付：账龄分桶 + 前 5 大客户',
      '预算执行：四项预算明细 + 超支关注',
      '下阶段展望：30 天现金预测 + 经营建议'],
    quarter: ['封面：公司 · 季度 · 三个核心数字',
      '季度经营概览：六张指标卡 + 本季要点 + 勾稽结论',
      '收入与利润：本季各月双色柱 + 利润表（本季合计 / 上年同期）',
      '收入与成本费用结构：季度累计构成占比',
      '资产负债与现金流：季末两表简表 + 平衡校验',
      '应收与应付：季末账龄分桶 + 前 5 大客户',
      '预算执行：季度累计执行率（按 N 个月折预算基数）',
      '下阶段展望：30 天现金预测 + 经营建议'],
    year: ['封面：公司 · 年度 · 三个核心数字',
      '年度经营概览：六张指标卡 + 本年要点 + 勾稽结论',
      '收入与利润：全年各月双色柱 + 利润表（本年合计 / 上年同期）',
      '收入与成本费用结构：全年累计构成占比',
      '资产负债与现金流：年末两表简表 + 平衡校验',
      '应收与应付：年末账龄分桶 + 前 5 大客户',
      '预算执行：年度累计执行率（12 个月预算基数）',
      '下阶段展望：30 天现金预测 + 经营建议']
  };

  function openShareholder() {
    var bi = FB.bookInfo();
    var m = ST.month;
    var body =
      '<div class="sh-seg" role="tablist">' +
      [['month', '月度总结'], ['quarter', '季度总结'], ['year', '年度总结']].map(function (p) {
        return '<button class="sh-seg-btn' + (SH_MODE === p[0] ? ' on' : '') + '" data-shm="' + p[0] + '">' + p[1] + '</button>';
      }).join('') +
      '</div>' +
      '<p class="modal-text" id="shDesc"></p>' +
      '<div class="pp-outline" id="shOutline"></div>' +
      '<div class="pp-meta">' +
      '<span>账套：<b>' + esc(bi.name || '当前账套') + '</b></span>' +
      '<span>数据：<b>' + bi.records + '</b> 条 · <b>' + bi.months + '</b> 个月</span>' +
      '<span>口径：<b>' + (bi.demo ? '演示数据' : '真实账套') + '</b></span>' +
      '</div>' +
      '<div class="pp-hint" id="ppHint"><span class="pp-dot"></span>正在准备数据…</div>';

    var mask = modal({
      eyebrow: '对外报送', title: '导出经营总结 PPT',
      sub: '给股东 / 老板看的演示文稿（16:9，8 页，.pptx 可直接用 PowerPoint / WPS / Keynote 打开）',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="ppGo">生成并下载</button>'
    });

    function refresh() {
      var P = FB.periodOf(m, SH_MODE);
      var desc = mask.querySelector('#shDesc');
      var range = P.from === P.to ? U.mLabel(P.from) : (P.from + ' ~ ' + P.to);
      var tail = '所有数字都由逐月数据相加得到，因此季报 = 3 个月之和、年报 = 12 个月之和，能和月度报表一条条对回去。';
      desc.innerHTML = (P.from === P.to
        ? '将导出 <b>' + esc(P.name) + '</b> 的经营数据（单月）。' + tail
        : '将导出 <b>' + esc(P.name) + '</b>（' + range + '）的经营数据，共 <b>' +
          FB.periodMonths(P.from, P.to).length + '</b> 个自然月。' + tail);
      mask.querySelector('#shOutline').innerHTML = SH_OUTLINE[SH_MODE].map(function (t, i) {
        return '<div class="pp-row"><span class="pp-no">' + (i + 1) + '</span><span>' + t + '</span></div>';
      }).join('');

      var hint = mask.querySelector('#ppHint');
      // 预检取「期间内最后一个有数据的月份」——未走完的年度不能拿 12 月的空报表下结论
      var PMS = FB.periodMonths(P.from, P.to), chk = PMS.length ? PMS[PMS.length - 1] : P.to;
      for (var i = PMS.length - 1; i >= 0; i--) {
        var hit = Object.keys(FB.db.records || {}).some(function (k) {
          return (FB.db.records[k] || []).some(function (r) { return String(r.date || '').slice(0, 7) === PMS[i]; });
        });
        if (hit) { chk = PMS[i]; break; }
      }
      try {
        var rc = FB.reconcileCached(chk);
        var closed = FB.isClosed(chk);
        hint.className = 'pp-hint ' + (rc.ok ? 'ok' : 'bad');
        hint.innerHTML = '<span class="pp-dot"></span>' +
          (rc.ok
            ? '截至 ' + U.mLabel(chk) + '，跨模块核对 ' + rc.cross.length + ' 项全部通过' + (closed ? '，该月已关账' : '，该月尚未关账') +
              ((rc.warnAll || rc.warns).length ? '（另有 ' + (rc.warnAll || rc.warns).length + ' 条口径提示）' : '') + '。'
            : '截至 ' + U.mLabel(chk) + '，有 ' + rc.failedCross + ' 项跨模块核对未通过，导出前建议先到「数据勾稽校验」处理。');
      } catch (e) {
        hint.className = 'pp-hint'; hint.textContent = '预检不可用，仍可直接生成。';
      }
    }

    mask.querySelectorAll('[data-shm]').forEach(function (b) {
      b.addEventListener('click', function () {
        SH_MODE = b.getAttribute('data-shm');
        mask.querySelectorAll('[data-shm]').forEach(function (x) { x.classList.toggle('on', x === b); });
        refresh();
      });
    });
    refresh();

    mask.querySelector('#ppGo').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      var old = btn.textContent;
      btn.textContent = '正在生成…';
      setTimeout(function () {
        try {
          var r = SHAREHOLDER.save(m, { mode: SH_MODE });
          closeModal(mask);
          toast('已导出「' + r.name + '.pptx」，共 8 页 · ' + Math.round(r.size / 1024) + ' KB');
        } catch (err) {
          btn.disabled = false;
          btn.textContent = old;
          alert('生成失败：' + (err && err.message ? err.message : err));
        }
      }, 30);
    });
  }

