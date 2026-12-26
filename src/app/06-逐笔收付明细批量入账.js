  /* ---------------- 便捷：复制一行 / 跨页全选 ---------------- */
  function duplicateSaved(id) {
    var r = FB.duplicateRecord(ST.mod, id);
    if (!r) { toast('复制失败', 'err'); return; }
    ST.page = 1;
    render();
    toast('已复制为「' + (r.title || '') + '」，可再编辑改日期', 'ok');
  }

  function selAllFiltered() {
    var rows = filteredRows();
    rows.forEach(function (r) { ST.sel[r.id] = true; });
    refreshTable();
    toast('已选中 ' + rows.length + ' 条（含其它分页）', 'ok');
  }

  /* ---------------- v79：逐笔收付明细批量入账 ---------------- */
  /* 一行 = 一笔真实的钱进出，可以指名单张应收/应付。
     「A 付的其实是 B 的货款」就在这里指定 —— 不靠日期猜，靠人点。 */
  function openFlowBatch() {
    var accounts = (FB.accountNames ? FB.accountNames() : []) || ['基本户'];
    var body = '<div class="fb-wrap">' +
      '<div class="fb-tools">' +
      '<button class="btn ghost sm" id="fbDemo">填入示例</button>' +
      '<button class="btn ghost sm" id="fbPick">从应收/应付待结清单里选单</button>' +
      '<label class="btn ghost sm" for="fbFile">选择文件…</label>' +
      '<input id="fbFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
      '</div>' +
      '<textarea id="fbText" class="fb-text" spellcheck="false" placeholder="从 Excel 直接粘贴。第一行是表头：\n方向\t日期\t金额\t往来单位\t指定单据\t账户\t税率\t摘要\n收\t2026-08-15\t12000\t华东商贸\t\tG银行\t收到货款（抹零 258）\n付\t2026-08-16\t8000\t宏远五金\t\tG银行\t代付华东商贸的货款\n（「指定单据」留空 = 按同户 FIFO 自动冲；填单据号可指定，多个用逗号隔开）"></textarea>' +
      '<div class="fb-opts">' +
      /* v272：去掉「不记资金流水」的选项 —— 收付了钱就必须有流水，否则单式冲了账、凭证还挂着原余额，
         报表两边对不上，勾稽只能报差不能判红。付款/收款一律落钱，差额冲平分录另计。 */
      '<label class="chk"><input type="checkbox" id="fbDiff" checked> 差额冲平（整户结清后自动冲平抹零 / 取整的差额）</label>' +
      '<label class="chk"><input type="checkbox" id="fbCross"> 允许跨户对冲（钱冲完自己的单再冲别家）</label>' +
      '<label class="chk"><input type="checkbox" id="fbDedupe" checked> 跳过重复</label>' +
      '</div>' +
      '<div class="fb-cols">可用列：<b>方向</b> · 日期 · 金额 · 往来单位 · 指定单据（逗号分隔，留空按同户先欠先冲） · 账户 · <b>税率</b> · <b>税点另收</b> · 摘要 —— 多写列不会报错，缺列按默认值</div>' +
      '<div id="fbPreview" class="fb-preview"><div class="fb-empty">还没有数据。粘贴表格，或点「填入示例」看格式。</div></div>' +
      '</div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '逐笔收付明细',
      sub: '一行一笔钱。可以指名单张单据 —— A 付的其实是 B 的货款、一笔钱分冲三张单，都在这里。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="fbRun">开始入账</button>'
    });

    function parse() {
      var txt = mask.querySelector('#fbText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var head = String(lines[0]).split(sep).map(function (h) { return h.trim(); });
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      var pick = function (cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        for (var q = 0; q < names.length; q++) {
          for (var h in idx) if (String(h).indexOf(names[q]) === 0) return cells[idx[h]];
        }
        return '';
      };
      var out = [];
      for (var i = 1; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        var dTxt = pick(cells, ['方向', '收/付', '收支', '类型', 'dir']);
        var dir = /^收|收入|进|流入|回款/.test(dTxt) ? 'in' : (/^付|支|支出|出|流出/.test(dTxt) ? 'out' : '');
        var tgt = pick(cells, ['指定单据', '单据号', '关联单据', 'targets']);
        out.push({
          dir: dir, date: pick(cells, ['日期', '业务日期', 'date']),
          amount: pick(cells, ['金额', 'amount']),
          party: pick(cells, ['往来单位', '客户', '供应商', '对方', 'party']),
          targets: String(tgt || '').split(/[,，;\s]+/).filter(Boolean),
          account: pick(cells, ['账户', '银行账户', 'account']),
          rate: pick(cells, ['税率', 'rate', 'taxRate']),
          /* v89：整列接上「税点另收」——那点税不冲货款，单独进税费台账 */
          taxExtra: pick(cells, ['税点另收', '税点', '另收', 'taxExtra']),
          ticket: pick(cells, ['票据号', '票号', '票据', 'ticket']),
          note: pick(cells, ['摘要', '备注', '事项', 'note'])
        });
      }
      return out;
    }

    function preview() {
      var rows = parse();
      var box = mask.querySelector('#fbPreview');
      if (!rows.length) { box.innerHTML = '<div class="fb-empty">还没有数据。</div>'; return; }
      var head = '<tr><th>#</th><th>方向</th><th>日期</th><th>往来单位</th><th class="ta-r">金额</th><th>指定单据</th><th>账户</th><th>票据号</th><th>税率</th><th class="ta-r">税点另收</th><th>摘要</th></tr>';
      previewPager(box, {
        rows: rows, head: head, note: '标红的方向/日期/金额有问题，入账时会跳过',
        bad: function (r) { return !r.dir || !FB.normDate(r.date) || !FB.parseAmt(r.amount); },
        cell: function (r, i) {
          return '<td>' + (i + 1) + '</td><td>' + (r.dir === 'in' ? '收' : r.dir === 'out' ? '付' : '—') +
          '</td><td>' + esc(FB.normDate(r.date) || r.date || '—') + '</td><td>' + esc(r.party || '—') + '</td><td class="ta-r">' +
          (FB.parseAmt(r.amount) ? moneyFmt(FB.parseAmt(r.amount)) : '—') + '</td><td>' + esc((r.targets || []).join(' / ') || '自动') +
          '</td><td>' + esc(r.account || '—') + '</td><td>' + esc(r.ticket || '—') + '</td><td>' + esc(r.rate || '不拆') +
          '</td><td class="ta-r">' + (FB.parseAmt(r.taxExtra) ? moneyFmt(FB.parseAmt(r.taxExtra)) : '—') +
          '</td><td>' + esc(r.note || '—') + '</td>';
        }
      });
    }
    mask.querySelector('#fbText').addEventListener('input', preview);
    mask.querySelector('#fbDemo').addEventListener('click', function () {
      mask.querySelector('#fbText').value = [
        ['方向', '日期', '金额', '往来单位', '指定单据', '账户', '税率', '税点另收', '票据号', '摘要'].join('\t'),
        ['收', ST.month + '-05', '12000', '华东商贸', '', 'G银行', '13%', '1300', '票-0812', '货款 10700 + 税点另收 1300'].join('\t'),
        ['收', ST.month + '-08', '6800', '恒信实业', '', 'N银行', '免税', '', '', '微信收款转存'].join('\t'),
        ['付', ST.month + '-10', '8000', '宏远五金', '', 'G银行', '6%', '', '票-0815', '代付华东商贸的货款'].join('\t'),
        ['付', ST.month + '-12', '1500', '鸿运五金', '', '微信', '', '', '', '零星采购'].join('\t')
      ].join('\n');
      preview();
    });
    mask.querySelector('#fbPick').addEventListener('click', function () {
      var rs = (FB.records('receivable') || []).filter(function (r) { return (+r.openAmt || 0) > 0.005 && r.status !== '已作废'; });
      if (!rs.length) { toast('当前没有未结应收', 'warn'); return; }
      var body2 = '<div class="fb-preview"><table><thead><tr><th></th><th>日期</th><th>客户</th><th>事项</th><th class="ta-r">未收</th><th>单据号</th></tr></thead><tbody>' +
        rs.slice(0, 60).map(function (r, i) {
          return '<tr><td><input type="checkbox" class="pickone" value="' + esc(r.id) + '"></td><td>' + esc(r.date) + '</td><td>' + esc(r.party || '') +
            '</td><td>' + esc(r.title || '') + '</td><td class="ta-r">' + moneyFmt(r.openAmt) + '</td><td class="mono">' + esc(r.id) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      var mk2 = modal({
        eyebrow: '选单', title: '从待结清的应收里选单', size: 'wide',
        body: '<p class="modal-text">勾选后会把单据号填进「指定单据」列，可以从里面挑一张或几张。</p>' + body2,
        footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="pickOk">填入</button>'
      });
      mk2.querySelector('#pickOk').addEventListener('click', function () {
        var ids = [];
        mk2.querySelectorAll('.pickone').forEach(function (c) { if (c.checked) ids.push(c.value); });
        if (!ids.length) { toast('没有勾选', 'warn'); return; }
        var area = mask.querySelector('#fbText');
        area.value = area.value.trimEnd() + '\n' + ['收', ST.month + '-15', '', '', ids.join(','), 'G银行', '按指定单据冲销'].join('\t');
        closeModal(mk2); preview();
        toast('已加一行，补上金额和往来单位就能入账', 'ok');
      });
    });
    mask.querySelector('#fbFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(fr.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#fbText').value = aoa.filter(function (r) { return r.join('').trim(); })
            .map(function (r) { return r.join('\t'); }).join('\n');
          preview();
          toast('已读入 ' + Math.max(0, aoa.length - 1) + ' 行', 'ok');
        } catch (err) { toast('文件读不出来：' + err.message, 'err'); }
      };
      fr.readAsArrayBuffer(f);
    });
    mask.querySelector('#fbRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据', 'warn'); return; }
      var diffOn = mask.querySelector('#fbDiff').checked;
      rows.forEach(function (r) { if (diffOn) r.diff = true; });
      var res = FB.flowBatch(rows, {
        fund: true,
        dedupe: mask.querySelector('#fbDedupe').checked
      });
      var msg = '入账 ' + res.ok + ' 笔';
      if (res.settledN) msg += '，冲销 ' + res.settledN + ' 张单共 ' + moneyFmt(res.settledAmt);
      if (res.flat) msg += '，冲平差额 ' + moneyFmt(res.flat);
      if (res.funds) msg += '，另记资金流水 ' + res.funds + ' 笔';
      if (res.dup) msg += '，跳过重复 ' + res.dup;
      toast(msg, res.ok ? 'ok' : 'warn');
      if (res.errors && res.errors.length) {
        mask.querySelector('#fbPreview').innerHTML = '<div class="fb-err"><b>' + res.errors.length + ' 行没入账：</b><ul>' +
          res.errors.slice(0, 12).map(function (e) { return '<li>第 ' + e.line + ' 行：' + esc(e.msg) + '</li>'; }).join('') +
          '</ul></div>';
      } else { closeModal(mask); render(); }
    });
  }

  /* ---------------- v83：收支一本账 —— 一天一行，钱怎么走的看得见 ---------------- */
  /* 不看科目、不看余额表，就看每天的进出和当天结余。
     这是现金日记账口径：钱真的动了才记；应收应付挂在末尾，不混进来。 */
  function openDayBook() {
    var d = FB.dayBook(ST.month);
    function r2n(x) { return Math.round((+x || 0) * 100) / 100; }
    var KIND = { salesIn: '销售回款', otherIn: '其他收入', purchaseOut: '采购付款',
      wageOut: '工资', taxOut: '税费', otherOut: '其他支出' };
    var card = function (label, val, sub, cls) {
      return '<div class="bs-card ' + (cls || '') + '"><div class="bs-lb">' + label + '</div>' +
        '<div class="bs-v">' + moneyFmt(val) + '</div><div class="bs-sub">' + (sub || '') + '</div></div>';
    };
    var bodyRows = d.rows.map(function (row) {
      var items = row.items.map(function (it) {
        return '<div class="db-it ' + (it.dir === 'in' ? 'in' : 'out') + '">' +
          '<span class="db-it-dir">' + (it.dir === 'in' ? '进' : '出') + '</span>' +
          '<span class="db-it-amt">' + moneyFmt(it.amt) + '</span>' +
          '<span class="db-it-party">' + esc(it.party || '—') + '</span>' +
          '<span class="db-it-kind">' + esc(KIND[it.kind] || '') + '</span>' +
          '<span class="db-it-acc">' + esc(it.account) + '</span>' +
          '<span class="db-it-note">' + esc(it.title || '') + '</span>' +
          (it.claims ? '<span class="db-it-ck">冲 ' + it.claims + ' 张单</span>' : '') +
          '</div>';
      }).join('');
      return '<tr>' +
        '<td class="db-date"><details><summary>' + esc(row.date.slice(5)) + ' <i>' + row.count + ' 笔</i></summary>' +
        '<div class="db-items">' + items + '</div></details></td>' +
        '<td class="ta-r">' + (row.inAmt ? moneyFmt(row.inAmt) : '—') + '</td>' +
        '<td class="ta-r">' + (row.outAmt ? moneyFmt(row.outAmt) : '—') + '</td>' +
        '<td class="ta-r">' + moneyFmt(row.net) + '</td>' +
        '<td class="ta-r db-bal">' + moneyFmt(row.bal) + '</td>' +
        '</tr>';
    }).join('');
    var body = '<div class="fb-wrap">' +
      '<p class="bc-tip">按天摊开的现金日记账：钱真的动了才记一行。点日期展开看那天每一笔是谁、走哪个账户、冲了哪几张单。</p>' +
      '<div class="bs-grid">' +
      card('月初余额', d.start, '上月末结转') +
      card('本月进', d.inAmt, d.days + ' 天有发生', 'ok') +
      card('本月出', d.outAmt, '', 'bad') +
      card('月末余额', d.end, '进 − 出 = ' + moneyFmt(d.net)) +
      '</div>' +
      (d.rows.length ? '<table class="bs-tb db-tb"><thead><tr><th>日期（点开看明细）</th><th class="ta-r">进</th>' +
        '<th class="ta-r">出</th><th class="ta-r">当日净</th><th class="ta-r">结余</th></tr></thead><tbody>' +
        bodyRows + '</tbody></table>'
        : '<div class="fb-empty">这个月资金台账还没有记录。到「资金台账」里记第一笔，或从银行流水粘进来。</div>') +
      '<div class="bs-note">这本账只记现金：<b>本月还有应收未收 ' + moneyFmt(d.recvOpen) +
      '、应付未付 ' + moneyFmt(d.payOpen) + '</b>，钱没动所以不在这本账里。' +
      '想看「赚了多少」用「真实经营」那张纸；想看「钱怎么走的」看这本。</div>' +
      '</div>';
    var mask = modal({
      eyebrow: '收支一本账',
      title: '这个月的钱怎么走的',
      sub: d.label + ' · 一天一行，进出和结余都在同一行上',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="dbExport">导出这本账</button>'
    });
    mask.querySelector('#dbExport').addEventListener('click', function () {
      try {
        var rows = [['日期', '进', '出', '当日净', '结余', '笔数']];
        d.rows.forEach(function (row) { rows.push([row.date, row.inAmt, row.outAmt, row.net, row.bal, row.count]); });
        rows.push(['合计', d.inAmt, d.outAmt, d.net, d.end, '']);
        var csv = rows.map(function (r) { return r.join(','); }).join('\r\n');
        download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), '收支一本账_' + ST.month + '.csv');
        toast('已导出');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* ---------------- v82：真实经营一页纸 —— 大多没票也能看清赚没赚 ---------------- */
  /* 小工厂没票是常态。这张表不评价「票够不够」，只回答老板关心的四件事：
     这个月真实赚了多少、钱在哪、还欠谁 / 谁还欠我、税上还要补多少。
     无票的收支照样算进利润 —— 记的是业务，不是发票。 */
  function openBossSheet() {
    var b = FB.bossSheet(ST.month);
    var nb = b.noBill || {}, ab = b.addBack || {};
    function pct(x) { return (Math.round(x * 100) / 100) + '%'; }
    function pNum(v) { return String(Math.round(v * 100) / 100); }
    function r2n(x) { return Math.round((+x || 0) * 100) / 100; }
    var card = function (label, val, sub, cls) {
      return '<div class="bs-card ' + (cls || '') + '"><div class="bs-lb">' + label + '</div>' +
        '<div class="bs-v">' + val + '</div><div class="bs-sub">' + (sub || '') + '</div></div>';
    };
    var body = '<div class="fb-wrap">' +
      '<p class="bc-tip">看的不是发票齐不齐，是生意本身：无票的收支一样进利润。数字与利润表、资金台账同一口径。</p>' +
      '<div class="bs-grid">' +
      card('本月真实净利', moneyFmt(b.profit), '利润总额 ' + moneyFmt(b.profitTotal) + '（已含无票成本）', b.profit >= 0 ? 'ok' : 'bad') +
      card('本月现金净流', moneyFmt(b.cashNet), '收 ' + moneyFmt(b.cashIn) + ' / 付 ' + moneyFmt(b.cashOut), b.cashNet >= 0 ? 'ok' : 'bad') +
      card('现有现金', moneyFmt(b.cashBal), '银行 ' + moneyFmt(b.billNet + b.mixedNet) + ' · 现金 ' + moneyFmt(b.cashNetCash)) +
      card('无票占比', pct(nb.noRatio || 0), '无票 ' + moneyFmt(r2n((nb.revNoBill || 0) + (nb.costNoBill || 0))) + ' / 全部 ' + moneyFmt(nb.allAmt || 0), (nb.noRatio || 0) >= 50 ? 'warn' : '') +
      '</div>' +
      '<table class="bs-tb"><thead><tr><th>往来</th><th class="ta-r">有票</th><th class="ta-r">无票（收据/白条）</th><th class="ta-r">合计</th></tr></thead><tbody>' +
      '<tr><td>收入</td><td class="ta-r">' + moneyFmt(nb.revBill || 0) + '</td><td class="ta-r">' + moneyFmt(nb.revNoBill || 0) + '</td><td class="ta-r">' + moneyFmt(r2n((nb.revBill || 0) + (nb.revNoBill || 0))) + '</td></tr>' +
      '<tr><td>采购 / 费用</td><td class="ta-r">' + moneyFmt(nb.costBill || 0) + '</td><td class="ta-r">' + moneyFmt(nb.costNoBill || 0) + '</td><td class="ta-r">' + moneyFmt(r2n((nb.costBill || 0) + (nb.costNoBill || 0))) + '</td></tr>' +
      '<tr class="sum"><td>合计</td><td class="ta-r">' + moneyFmt(r2n((nb.revBill || 0) + (nb.costBill || 0))) + '</td><td class="ta-r">' + moneyFmt(r2n((nb.revNoBill || 0) + (nb.costNoBill || 0))) + '</td><td class="ta-r">' + moneyFmt(nb.allAmt || 0) + '</td></tr>' +
      '</tbody></table>' +
      '<table class="bs-tb"><thead><tr><th>还欠谁 / 谁欠我</th><th class="ta-r">金额</th><th>说明</th></tr></thead><tbody>' +
      '<tr><td>应收未收</td><td class="ta-r">' + moneyFmt(b.recv) + '</td><td>客户欠我们的，含无票的那部分</td></tr>' +
      '<tr><td>应付未付</td><td class="ta-r">' + moneyFmt(b.pay) + '</td><td>我们欠供应商的</td></tr>' +
      '<tr class="sum"><td>净头寸</td><td class="ta-r">' + moneyFmt(r2n(b.recv - b.pay)) + '</td><td>正数 = 别人欠我们的多</td></tr>' +
      '</tbody></table>' +
      '<table class="bs-tb"><thead><tr><th>税这块</th><th class="ta-r">本月</th><th>口径</th></tr></thead><tbody>' +
      '<tr><td>增值税</td><td class="ta-r">' + moneyFmt(b.tax.vat) + '</td><td>按发票台账算，无票业务不产生</td></tr>' +
      '<tr><td>附加税费</td><td class="ta-r">' + moneyFmt(b.tax.surcharge) + '</td><td>城建税 + 教育费附加等</td></tr>' +
      '<tr><td>企业所得税</td><td class="ta-r">' + moneyFmt(b.tax.cit) + '</td><td>已计提数</td></tr>' +
      '<tr class="sum"><td>合计</td><td class="ta-r">' + moneyFmt(b.tax.total) + '</td><td></td></tr>' +
      '</tbody></table>' +
      (function () {
        var ts = FB.taxSimple(ST.month), p = ts.profile;
        var lb = (p.taxpayer === 'general' ? '一般纳税人' : '小规模纳税人') + ' · ' + (p.mode === 'deemed' ? '核定征收' : '查账征收');
        return '<table class="bs-tb" id="bsTax"><thead><tr><th>按你的征收方式算</th><th class="ta-r">本月</th><th>怎么来的</th></tr></thead><tbody>' +
          '<tr><td>销售额（不含税）</td><td class="ta-r">' + moneyFmt(ts.salesEx) + '</td><td>' + lb + '</td></tr>' +
          '<tr><td>增值税</td><td class="ta-r">' + moneyFmt(ts.vat) + '</td><td>' +
            (p.taxpayer === 'general' ? '销项 − 进项（按发票台账）' : (ts.exempt ? (p.filingFreq === 'monthly' ? '月销售额不超 ' + (p.vatFreeMonthly / 10000) + ' 万，免征' : '季度销售额不超 ' + (p.vatFreeQuarterly / 10000) + ' 万，免征') : '征收率 ' + pct(p.levy * 100))) + '</td></tr>' +
          '<tr><td>附加税费</td><td class="ta-r">' + moneyFmt(ts.surtax) + '</td><td>增值税 × ' + pct(p.surtaxRate * 100) + '</td></tr>' +
          '<tr><td>企业所得税</td><td class="ta-r">' + moneyFmt(ts.cit) + '</td><td>' +
            (p.mode === 'deemed' ? '收入 × 应税所得率 ' + pct(p.deemedRate * 100) + ' × ' + pct(p.citRate * 100) : '利润总额 ' + moneyFmt(ts.profit) + ' × ' + pct(p.citRate * 100)) + '</td></tr>' +
          '<tr class="sum"><td>本月税费合计</td><td class="ta-r">' + moneyFmt(ts.total) + '</td><td>不算在成本里，单列</td></tr>' +
          '</tbody></table>' +
          (function () {
            var preset = [0, 0.01, 0.03].some(function (x) { return Math.abs(p.levy - x) < 1e-6; });
            return '<div class="fb-opts bs-taxset">' +
          '<label class="chk">身份 <select class="inp" id="bsTaxpayer">' +
            '<option value="small"' + (p.taxpayer === 'small' ? ' selected' : '') + '>小规模纳税人</option>' +
            '<option value="general"' + (p.taxpayer === 'general' ? ' selected' : '') + '>一般纳税人</option></select></label>' +
          '<label class="chk">征收率 <select class="inp" id="bsLevy">' +
            '<option value="0.01"' + (Math.abs(p.levy - 0.01) < 1e-6 ? ' selected' : '') + '>1%</option>' +
            '<option value="0.03"' + (Math.abs(p.levy - 0.03) < 1e-6 ? ' selected' : '') + '>3%</option>' +
            '<option value="0"' + (p.levy === 0 ? ' selected' : '') + '>免税 / 不开票</option>' +
            '<option value="custom"' + (preset ? '' : ' selected') + '>自定义…</option></select></label>' +
          '<label class="chk" id="bsLevyCustomWrap"' + (preset ? ' style="display:none"' : '') + '>自定义征收率 ' +
            '<input class="inp num" id="bsLevyCustom" type="number" step="0.01" min="0" max="13" value="' + (preset ? '' : pNum(p.levy * 100)) + '">%</label>' +
          '<label class="chk">所得税 <select class="inp" id="bsCitMode">' +
            '<option value="audit"' + (p.mode === 'audit' ? ' selected' : '') + '>查账征收</option>' +
            '<option value="deemed"' + (p.mode === 'deemed' ? ' selected' : '') + '>核定征收</option></select></label>' +
          '<label class="chk">附加税率 <input class="inp num" id="bsSurRate" type="number" step="0.01" min="0" max="100" value="' + pNum(p.surtaxRate * 100) + '">%</label>' +
          '<label class="chk">所得税率 <input class="inp num" id="bsCitRate" type="number" step="0.01" min="0" max="100" value="' + pNum(p.citRate * 100) + '">%</label>' +
          '<label class="chk" id="bsDeemedWrap"' + (p.mode === 'deemed' ? '' : ' style="display:none"') + '>应税所得率 ' +
            '<input class="inp num" id="bsDeemed" type="number" step="0.01" min="0" max="100" value="' + pNum(p.deemedRate * 100) + '">%</label>' +
          '<button class="btn ghost sm" id="bsTaxSave">按这个口径重算</button>' +
          '</div>';
          })();
      })() +
      '<div class="bs-note">' +
      '<b>' + (ab.year || '') + ' 年无票成本累计 ' + moneyFmt(ab.costNoBill || 0) + '</b>' +
      '（' + (ab.nNo || 0) + ' 笔）。按所得税法，没有合法凭证的成本不能税前扣除 —— ' +
      '汇算清缴要调增 ' + moneyFmt(ab.costNoBill || 0) + '，按 ' + pct((ab.citRate || 0.05) * 100) +
      ' 估算影响所得税 <b>' + moneyFmt(ab.citImpact || 0) + '</b>。' +
      '<br>这不是让你补票，是让你提前知道这笔钱要留出来。' +
      '</div>' +
      '</div>';
    var mask = modal({
      eyebrow: '真实经营',
      title: '这个月到底赚了多少',
      sub: '按实际发生的业务算，不按发票算。无票的收支一样进利润，税上缺口单独列出来。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="bsExport">导出这张表</button>'
    });
    mask.querySelector('#bsLevy').addEventListener('change', function () {
      var w = mask.querySelector('#bsLevyCustomWrap');
      if (w) w.style.display = this.value === 'custom' ? '' : 'none';
    });
    mask.querySelector('#bsCitMode').addEventListener('change', function () {
      var w = mask.querySelector('#bsDeemedWrap');
      if (w) w.style.display = this.value === 'deemed' ? '' : 'none';
    });
    mask.querySelector('#bsTaxSave').addEventListener('click', function () {
      var tp = mask.querySelector('#bsTaxpayer').value;
      var lvRaw = mask.querySelector('#bsLevy').value;
      var levy;
      if (lvRaw === 'custom') {
        var lvIn = mask.querySelector('#bsLevyCustom');
        var lvTxt = lvIn ? String(lvIn.value).trim() : '';
        levy = lvTxt === '' ? NaN : +lvTxt / 100;
        if (!isFinite(levy) || levy < 0 || levy > 0.13) {
          toast('自定义征收率请填 0 ~ 13 之间的数（单位 %）', 'err');
          if (lvIn) lvIn.focus();
          return;
        }
      } else {
        levy = +lvRaw;
      }
      var cm = mask.querySelector('#bsCitMode').value;
      var rateIn = function (id) {
        var el = mask.querySelector('#' + id);
        if (!el) return NaN;
        var s = String(el.value).trim();
        if (s === '') return NaN;
        var v = +s;
        return (isFinite(v) && v >= 0 && v <= 100) ? Math.round(v * 100) / 10000 : NaN;
      };
      var sur = rateIn('bsSurRate'), cit = rateIn('bsCitRate');
      var deemed = cm === 'deemed' ? rateIn('bsDeemed') : NaN;
      if (!isFinite(sur) || !isFinite(cit) || (cm === 'deemed' && !isFinite(deemed))) {
        toast('税率请填 0 ~ 100 之间的数（单位 %）', 'err');
        return;
      }
      var patch = { taxpayer: tp, vatLevy: levy, citMode: cm };
      patch.surtaxRate = sur; patch.citRate = cit;
      if (isFinite(deemed)) patch.deemedRate = deemed;
      FB.setSettings(patch);
      toast('已按 ' + (tp === 'general' ? '一般纳税人' : '小规模') + ' / 征收率 ' + pct(levy * 100) +
        ' / ' + (cm === 'deemed' ? '核定' : '查账') + ' 重算');
      mask.remove();
      openBossSheet();
    });
    mask.querySelector('#bsExport').addEventListener('click', function () {
      try {
        var rows = [['项目', '金额'], ['本月真实净利', b.profit], ['本月现金净流', b.cashNet],
          ['现有现金', b.cashBal], ['应收未收', b.recv], ['应付未付', b.pay],
          ['收入-有票', nb.revBill || 0], ['收入-无票', nb.revNoBill || 0],
          ['成本-有票', nb.costBill || 0], ['成本-无票', nb.costNoBill || 0],
          ['增值税', b.tax.vat], ['附加税费', b.tax.surcharge], ['企业所得税', b.tax.cit],
          ['本年无票成本累计', ab.costNoBill || 0], ['汇算调增所得税影响', ab.citImpact || 0]];
        var csv = rows.map(function (r) { return r.join(','); }).join('\r\n');
        download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), '真实经营_' + ST.month + '.csv');
        toast('已导出');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }
