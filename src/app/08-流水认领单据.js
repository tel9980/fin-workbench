  /* ---------------- 付款冲销：付款 → 应付 ---------------- */
  function openPay() {
    var list = FB.openCustomers('payable');
    var totalOpen = list.reduce(function (a, c) { return a + c.open; }, 0);
    if (!list.length) { toast('当前没有可付款的应付余额', 'warn'); return; }
    var body = '<div class="form-grid">' +
      '<div class="field span2"><label for="payAmt">本次付款金额<em>*</em></label><input id="payAmt" type="text" inputmode="decimal" placeholder="例如 465800 或 46.58万"></div>' +
      '<div class="field span2"><label for="payParty">优先冲减的供应商（可留空＝按到期先后冲全部）</label>' +
      '<select id="payParty"><option value="">— 全部供应商，按日期最早优先 —</option>' +
      list.map(function (c) { return '<option value="' + esc(c.party) + '">' + esc(c.party) + '（未付 ' + moneyFmt(c.open) + '）</option>'; }).join('') +
      '</select></div>' +
      '<div class="field span2"><div class="settle-hint" id="payHint"></div></div></div>';
    var mask = modal({
      eyebrow: '应付付款',
      title: '付款冲销 · ' + U.mLabel(ST.month),
      sub: '当前应付未付合计 ' + moneyFmt(totalOpen) + '，付款后自动冲减对应应付',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="payOk">确认付款</button>'
    });
    var hint = mask.querySelector('#payHint');
    var refresh = function () {
      var amt = numInput(mask.querySelector('#payAmt').value);
      var party = mask.querySelector('#payParty').value;
      if (!(amt > 0)) { hint.innerHTML = '填写付款金额后，会显示将冲减哪几笔应付'; return; }
      var pv = FB.payPreview(amt, party, ST.month);
      hint.innerHTML = pv.applied.length
        ? '将冲销 <b>' + pv.applied.length + '</b> 笔应付，合计 <b>' + moneyFmt(pv.total) + '</b>' +
          (pv.leftover > 0.005 ? '；余 <b>' + moneyFmt(pv.leftover) + '</b> 没有对应应付可冲，会作为预付款挂账' : '')
        : '没有找到可冲销的应付余额';
    };
    mask.querySelector('#payAmt').addEventListener('input', refresh);
    mask.querySelector('#payParty').addEventListener('change', refresh);
    mask.querySelector('#payOk').addEventListener('click', function () {
      var amt = numInput(mask.querySelector('#payAmt').value);
      if (!(amt > 0)) { toast('请填写付款金额', 'err'); return; }
      var party = mask.querySelector('#payParty').value;
      var res = FB.doPay(amt, party, ST.month);
      closeModal(mask);
      render();
      if (!res.applied.length) { toast('没有可冲销的应付，本次未记账', 'warn'); return; }
      toast('已付款 ' + moneyFmt(res.total) + '，冲销 ' + res.applied.length + ' 笔应付', 'ok');
      if (res.leftover > 0.005) toast('其中 ' + moneyFmt(res.leftover) + ' 无对应应付，已挂预付款', 'warn');
    });
  }

  /* ---------- v33：预算超支清单 ----------
     以前预算页有「超支清单」按钮，但 openBudgetAlert 这个函数根本不存在 —— 点了必然报错。
     这里补上：列出当月每个预算科目的预算 / 实际 / 执行率 / 取数方式，
     超 100% 的标红置顶，并说清「自动取数」与「手填」的区别。 */
  function openBudgetAlert() {
    var r = FB.budgetAlert(ST.month);
    var fmtRate = function (v) { return (Math.round(v * 1000) / 10).toFixed(1) + '%'; };
    var rows = r.list.map(function (x) {
      var cls = x.over ? 'over' : '';
      var tag = x.actualSource === 'auto'
        ? '<span class="ba-tag auto" title="这个数是从账里取的（营业收入 / 管理费用 / 研发费用 / 新增固定资产 / 成本归集额）">自动取数</span>'
        : '<span class="ba-tag manual" title="这个数是你手填的。想把「取数方式」改成自动，编辑这条预算记录选 auto">手填</span>';
      return '<tr class="' + cls + '">' +
        '<td>' + esc(x.title || x.dim || '—') + '</td>' +
        '<td class="num">' + moneyFmt(x.budget) + '</td>' +
        '<td class="num">' + moneyFmt(x.actual) + '</td>' +
        '<td class="num ' + (x.over ? 'neg' : '') + '">' + fmtRate(x.rate) + '</td>' +
        '<td>' + tag + '</td></tr>';
    }).join('');
    var head = '<div class="ba-sum">' +
      '<div class="ba-cell"><div class="ba-k">本月预算合计</div><div class="ba-v">' + moneyFmt(r.totalBudget) + '</div></div>' +
      '<div class="ba-cell"><div class="ba-k">实际发生合计</div><div class="ba-v">' + moneyFmt(r.totalActual) + '</div></div>' +
      '<div class="ba-cell"><div class="ba-k">整体执行率</div><div class="ba-v">' + (r.totalBudget ? fmtRate(r.rate) : '—') + '</div></div>' +
      '<div class="ba-cell"><div class="ba-k">超预算科目</div><div class="ba-v ' + (r.overCount ? 'neg' : '') + '">' + r.overCount + ' / ' + r.count + '</div></div>' +
      '</div>';
    var note = '<p class="modal-text ba-note">这里有 <b>' + r.autoCount + '</b> 项是<b>自动取数</b>（直接读账里的营业收入 / 管理费用 / 研发费用 / 新增固定资产原值 / 成本归集额，不再是手填的固定数字），另外 <b>' + r.manualCount + '</b> 项还是<b>手填</b>。' +
      '要改取数方式：在预算表格里编辑那条记录，「取数方式」选 <code>auto</code>。' +
      (r.overCount ? ' <b class="neg">已超预算 ' + r.overCount + ' 项，注意控制。</b>' : '') + '</p>';
    var body = head + (r.list.length
      ? '<div class="ba-scroll"><table class="data compact"><thead><tr><th>预算科目</th><th class="num">预算</th><th class="num">实际发生</th><th class="num">执行率</th><th>取数方式</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p class="empty-cell">本月还没有预算科目。</p>') + note;
    modal({ eyebrow: '预算执行', title: '超支清单 · ' + U.mLabel(ST.month), sub: '预算科目按执行率排序，超过 100% 标红', body: body, footer: '<button class="btn ghost" data-close>关闭</button>', size: 'wide' });
  }

  /* ---------- v31：物料标准表 ----------
     目标：标准单价 / 标准用量不用一条条成本记录去填。
     维护一张「物料 → 标准单价 / 标准用量 / 单位」，录成本时按事项里出现的物料名自动带出。 */
  function openMaterials() {
    var cov = FB.materialStdCoverage(ST.month);
    var body = '<p class="modal-text">维护「物料 → 标准单价 / 标准用量 / 单位」。以后录成本记录时，<b>只要事项名称里出现物料名</b>（长名优先匹配），这两个值会自动带进表单，差异表的价格差异 / 用量差异就自动算出来了。' +
      '手动填过的不覆盖。</p>' +
      '<div class="mat-hint" id="matHint">本月成本记录 <b>' + cov.total + '</b> 条，其中 <b>' + cov.fromMaterial + '</b> 条的标准值来自物料表' +
      (cov.total && cov.fromMaterial < cov.total ? '，' + (cov.total - cov.fromMaterial) + ' 条还没有标准值' : '') + '。</div>' +
      '<div class="mat-add">' +
      '<input class="inp sm" id="matName" placeholder="物料名称，如 镀锌钢板" maxlength="40">' +
      '<input class="inp sm num" id="matUnit" placeholder="单位，如 吨" maxlength="8">' +
      '<input class="inp sm num" id="matPrice" inputmode="decimal" placeholder="标准单价">' +
      '<input class="inp sm num" id="matQty" inputmode="numeric" placeholder="标准用量">' +
      '<input class="inp sm" id="matRate" placeholder="税率 13%" list="dl_mat_rate">' +
      '<datalist id="dl_mat_rate"><option value="13%"><option value="9%"><option value="6%"><option value="5%"><option value="3%"><option value="1%"><option value="免税"></datalist>' +
      '<button class="btn primary sm" id="matAdd">添加</button>' +
      '</div>' +
      '<div class="mat-scroll"><table class="data mat-tbl"><thead><tr>' +
      '<th>物料名称</th><th class="num">标准单价</th><th class="num">标准用量</th><th>单位</th><th>税率</th><th class="col-act">操作</th>' +
      '</tr></thead><tbody id="matBody">' + matRowsHTML() + '</tbody></table></div>';

    var mask = modal({
      eyebrow: '成本 · 标准值维护',
      title: '物料标准表',
      sub: '录成本时按物料名自动带出标准单价 / 标准用量',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" id="matTpl">下载模板</button>' +
        '<button class="btn ghost" id="matImp">导入 Excel</button>' +
        '<button class="btn ghost" id="matExp">导出</button>' +
        '<input type="file" id="matFile" accept=".xlsx,.xls" hidden>' +
        '<button class="btn ghost" data-close>关闭</button>'
    });

    function matRowsHTML() {
      var list = FB.materials();
      if (!list.length) return '<tr><td colspan="6" class="empty-cell">还没有物料。上面填一行「物料名称 + 标准单价 + 标准用量」点添加，或点「导入 Excel」批量导入。</td></tr>';
      return list.map(function (m) {
        return '<tr data-mid="' + esc(m.id) + '">' +
          '<td><input class="inp sm mat-f" data-f="name" value="' + esc(m.name) + '" maxlength="40"></td>' +
          '<td class="num"><input class="inp sm num mat-f" data-f="stdPrice" inputmode="decimal" value="' + (m.stdPrice || '') + '"></td>' +
          '<td class="num"><input class="inp sm num mat-f" data-f="stdQty" inputmode="numeric" value="' + (m.stdQty || '') + '"></td>' +
          '<td><input class="inp sm mat-f" data-f="unit" value="' + esc(m.unit || '') + '" maxlength="8"></td>' +
          '<td><input class="inp sm mat-f" data-f="taxRate" value="' + esc(m.taxRate || '') + '" placeholder="13%" list="dl_mat_rate" maxlength="8"></td>' +
          '<td class="col-act"><button class="icon-btn" data-matdel="' + esc(m.id) + '" title="删除">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button></td>' +
          '</tr>';
      }).join('');
    }
    function repaint() {
      mask.querySelector('#matBody').innerHTML = matRowsHTML();
      var c = FB.materialStdCoverage(ST.month);
      mask.querySelector('#matHint').innerHTML = '本月成本记录 <b>' + c.total + '</b> 条，其中 <b>' + c.fromMaterial + '</b> 条的标准值来自物料表' +
        (c.total && c.fromMaterial < c.total ? '，' + (c.total - c.fromMaterial) + ' 条还没有标准值' : '') + '。';
    }

    mask.querySelector('#matAdd').addEventListener('click', function () {
      var name = mask.querySelector('#matName').value.trim();
      if (!name) { toast('物料名称不能为空', 'err'); return; }
      var r = FB.materialAdd({
        name: name,
        unit: mask.querySelector('#matUnit').value,
        stdPrice: numInput(mask.querySelector('#matPrice').value),
        stdQty: numInput(mask.querySelector('#matQty').value),
        taxRate: String(mask.querySelector('#matRate').value || '').trim()
      });
      if (r.error) { toast(r.error, 'err'); return; }
      ['#matName', '#matUnit', '#matPrice', '#matQty', '#matRate'].forEach(function (sel) { mask.querySelector(sel).value = ''; });
      mask.querySelector('#matName').focus();
      repaint();
      toast(r.replaced ? '已更新「' + name + '」' : '已添加「' + name + '」', 'ok');
    });

    // 行内改完即存（失焦时保存，避免每敲一个字符就写盘）
    mask.querySelector('#matBody').addEventListener('change', function (e) {
      var el = e.target.closest('.mat-f');
      if (!el) return;
      var tr = el.closest('tr');
      var id = tr.getAttribute('data-mid');
      var item = FB.materials().filter(function (m) { return m.id === id; })[0];
      if (!item) return;
      var patch = { name: item.name, unit: item.unit, stdPrice: item.stdPrice, stdQty: item.stdQty };
      var f = el.getAttribute('data-f');
      patch[f] = (f === 'stdPrice' || f === 'stdQty') ? numInput(el.value) : el.value;
      var r = FB.materialAdd(patch);
      if (r.error) { toast(r.error, 'err'); repaint(); return; }
      repaint();
    });
    mask.querySelector('#matBody').addEventListener('click', function (e) {
      var b = e.target.closest('[data-matdel]');
      if (!b) return;
      var id = b.getAttribute('data-matdel');
      var item = FB.materials().filter(function (m) { return m.id === id; })[0];
      if (!item) return;
      if (!window.confirm('删除物料「' + item.name + '」？已录入的成本记录不受影响，只是以后不再自动带出。')) return;
      FB.materialDel(id);
      repaint();
      toast('已删除', 'ok');
    });

    mask.querySelector('#matTpl').addEventListener('click', function () {
      saveTemplate('物料标准表.xlsx', '物料标准', [
        ['物料名称', '标准单价', '标准用量', '单位'],
        ['镀锌钢板', 10, 1000, '吨'],
        ['铝型材', 8, 500, '吨']
      ], [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 10 }], [
        '物料标准表 · 填写说明',
        '',
        '1. 一行一个物料，四列固定：物料名称 / 标准单价 / 标准用量 / 单位。',
        '2. 物料名称要和成本记录的事项名称能对上：事项里**包含**物料名就算命中（长名优先）。',
        '   例如事项写「镀锌钢板 · 采购部」，物料名写「镀锌钢板」就能带出。',
        '3. 标准单价填数字，不要带「¥」和千分位逗号；标准用量是每单位业务量的耗用量。',
        '4. 同名物料重复导入会覆盖（不会产生两条）。',
        '5. 导入后在成本模块「物料标准表」里可以随时改，改完新录的记录就用新值。'
      ]);
    });
    mask.querySelector('#matExp').addEventListener('click', function () {
      var list = FB.materials();
      if (!list.length) { toast('还没有物料可导出', 'warn'); return; }
      saveSheets('物料标准表_' + ST.month + '.xlsx', [{
        name: '物料标准',
        aoa: [['物料名称', '标准单价', '标准用量', '单位']].concat(list.map(function (m) { return [m.name, m.stdPrice || '', m.stdQty || '', m.unit || '']; })),
        cols: [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 10 }]
      }]);
      toast('已导出 ' + list.length + ' 条物料', 'ok');
    });
    mask.querySelector('#matImp').addEventListener('click', function () { mask.querySelector('#matFile').click(); });
    mask.querySelector('#matFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var X = XL();
          var wb = readWorkbook(fr.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          var r = FB.importMaterials(aoa, {});
          repaint();
          if (r.errors && r.errors.length) toast('导入完成：新增 ' + r.added + '、更新 ' + r.replaced + '，' + r.errors.length + ' 行有问题', 'warn');
          else toast('导入完成：新增 ' + r.added + '、更新 ' + r.replaced + (r.skipped ? '、跳过空行 ' + r.skipped : ''), 'ok');
        } catch (err) { toast('文件读不出来：' + err.message, 'err'); }
      };
      fr.readAsArrayBuffer(f);
    });
  }

  /* ================= v43-2 核销（坏账 / 债务豁免） =================
     场景：客户欠了三个月，人已经联系不上；或者供应商倒闭、这笔货款不用付了。
     以前的唯一办法是「删掉这张单」—— 单据没了、审计也没了、下个月对账还对不上。
     核销要做的是：单据留着、未结余额减掉、现金一分不动、损失进营业外支出。
     这样逾期清单才会真的变短，账龄也才是真的账龄。 */
  function openWriteOff(kind, id) {
    var isPay = kind === 'payable';
    var rec = FB.records(kind).filter(function (r) { return r.id === id; })[0];
    if (!rec) { toast('这张单找不到了，刷新一下', 'err'); return; }
    var open = Math.round((+rec.openAmt || 0) * 100) / 100;
    var already = Math.round((+rec.writtenOff || 0) * 100) / 100;
    var who = FB.partyOf(rec) || rec.party || '';
    var today = new Date().toISOString().slice(0, 10);
    var reasons = isPay
      ? ['供应商倒闭，无需再付', '对方已放弃债权', '金额太小长期挂账', '争议已了结，差额不再付', '其他']
      : ['客户失联，无法收回', '对方已注销/破产', '诉讼败诉无财产可执行', '金额太小长期挂账', '争议已了结，差额不再收', '其他'];
    var mask = modal({
      eyebrow: isPay ? '应付账款 · 债务豁免' : '应收账款 · 坏账核销',
      title: (isPay ? '这笔不用付了' : '这笔收不回来了'),
      sub: (who || '未指定往来单位') + ' · ' + (rec.title || rec.id),
      body:
        '<div class="wo-top">' +
        '<span>这张单金额 <b>' + moneyFmt(+rec.amount || 0) + '</b></span>' +
        '<span>未' + (isPay ? '付' : '收') + ' <b>' + moneyFmt(open) + '</b></span>' +
        (already > 0 ? '<span>已核销 <b>' + moneyFmt(already) + '</b></span>' : '') +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">核销金额</label>' +
        '<input class="inp" id="woAmt" type="number" step="0.01" min="0" max="' + open + '" value="' + open + '">' +
        '<span class="adv-hint">默认全额。对方后来还了一部分、只坏一半，就把这里改小。</span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">原因</label>' +
        '<select class="inp" id="woWhy">' + reasons.map(function (x, i) { return '<option value="' + esc(x) + '">' + esc(x) + '</option>'; }).join('') + '</select>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">核销日期</label>' +
        '<input class="inp" id="woDate" type="date" value="' + today + '">' +
        '</div>' +
        '<p class="adv-note">核销<b>不动现金</b>、不生成' + (isPay ? '付款' : '收款') + '单，所以资金台账不会被凭空改动；' +
        '这笔金额会进利润表的「营业外' + (isPay ? '收入' : '支出') + '」，同时从逾期清单里消失。' +
        '记错了按 Ctrl+Z 撤销。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="woOk">确认核销</button>'
    });
    mask.querySelector('#woOk').addEventListener('click', function () {
      var amt = +mask.querySelector('#woAmt').value || 0;
      var why = mask.querySelector('#woWhy').value;
      var d = mask.querySelector('#woDate').value;
      var r = FB.writeOff(kind, id, amt, why, d);
      if (!r.ok) { toast(r.msg, 'err'); return; }
      closeModal(mask);
      render();
      toast('已核销 ' + moneyFmt(r.amount) + '，这张单还剩 ' + moneyFmt(r.left), 'ok');
    });
  }

  /* ================= v89 收钱四件事 =================
     小会计站在单据行上，心里想的其实就四件事：
       ① 全收了 —— 这张单欠多少就收多少
       ② 这家一共收了多少 —— 一笔钱冲这家所有未结单，多的记预收
       ③ 少给一点 —— 抹零/取整/现金折扣，差额抹平
       ④ 收不回来 —— 核销（这条本来就有按纽）
     以前 ①② 要跳「逐笔收付」再手打单据号，③ 要另开「整户结清抹零」再填一次金额 ——
     现在四件事都在行上，点了就办完。

     四件事走的是同一条路：生成一张收款/付款单 + 一条资金流水（flowBatch 的 fund 选项），
     所以资金台账、应收应付、勾稽全部自动跟上，不存在「行上点了但账里没记」的情况。
     记错了 Ctrl+Z 撤销（batchCreate 撤销项）。 */
  function _settleDoc(mod, id) {
    var kind = mod === 'payable' ? 'payable' : 'receivable';
    var rec = (FB.records(kind) || []).filter(function (r) { return r.id === id; })[0];
    if (!rec) return null;
    return {
      kind: kind, rec: rec,
      open: Math.round((+rec.openAmt || 0) * 100) / 100,
      who: FB.partyOf(rec) || rec.party || '',
      isPay: kind === 'payable'
    };
  }
  function _postSettle(d, amt, opt) {
    opt = opt || {};
    var row = {
      dir: d.isPay ? 'out' : 'in',
      date: opt.date || new Date().toISOString().slice(0, 10),
      amount: amt, party: d.who,
      note: opt.note || ''
    };
    if (opt.targets) row.targets = opt.targets;
    if (opt.diff) row.diff = true;
    if (opt.account) row.account = opt.account;
    var res = FB.flowBatch([row], { fund: true, dedupe: false });
    if (!res || !res.ok) {
      var m = res && res.errors && res.errors[0] ? res.errors[0].msg : '没记上，再试一次';
      return { ok: false, msg: m };
    }
    return { ok: true, res: res };
  }
  /* ================= v89 导入批次：整批撤回 =================
     对账单是「一批一批」导进来的，但以前撤回只能一条一条删。
     批次号其实一直存在每条记录上（stmtBatch），这里只是给它开了个门。 */
  function openStmtBatches() {
    var list = FB.statementBatches(60);
    var body;
    if (!list.length) {
      /* v166：空态以前只有一句话，没有任何可点的地方 —— 照着「去 XX 弄一份」还得自己找路 */
      body = '<div class="fb-empty">' + FB.emptyTip('导入过的对账单', '应收催收/应付账款 的「导入批次」', '把客户或供应商给的月度对账单粘进去，这里就会出现那一批') +
        '<div class="empty-go"><button class="btn sm primary" id="fbGoStmt">去导入一批</button></div></div>';
    } else {
      body = '<div class="fb-count">最近 <b>' + list.length + '</b> 批。撤回会连同「冲销关系」一起退回——' +
        '收款单不再冲这张单、单据回到未结状态；关账的批次会被拦住。</div>' +
        '<div class="fb-preview"><table><thead><tr><th>月份</th><th>类型</th><th class="ta-r">单据数</th>' +
        '<th class="ta-r">金额合计</th><th class="ta-r">客户/供应商</th><th>批次号</th><th></th></tr></thead><tbody>' +
        list.map(function (b) {
          return '<tr><td>' + esc(b.month || '—') + '</td>' +
            '<td>' + (b.kind === 'payable' ? '应付' : '应收') + (b.mods.length > 1 ? '（含税费/流水）' : '') + '</td>' +
            '<td class="ta-r">' + b.n + '</td>' +
            '<td class="ta-r">' + moneyFmt(b.amount) + '</td>' +
            '<td class="ta-r">' + b.partyCount + '</td>' +
            '<td class="mono">' + esc(b.batchId) + '</td>' +
            '<td><button class="btn ghost btn-xs" data-undo-batch="' + esc(b.batchId) + '">撤回这批</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var mask = modal({
      eyebrow: '导入批次',
      title: '这批导错了？整批撤回',
      sub: '按批次号一次退回，不用一条一条删',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var goStmt = mask.querySelector('#fbGoStmt');
    if (goStmt) goStmt.addEventListener('click', function () {
      closeModal(mask);
      openStmtImport('receivable');
    });
    mask.querySelectorAll('[data-undo-batch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var bid = btn.getAttribute('data-undo-batch');
        if (!window.confirm('撤回批次 ' + bid + ' ？\n\n这一批的单据、收款单、税费记录都会退回，\n已经冲掉的应收/应付会重新变成未结。\n\n确定吗？')) return;
        var r = FB.undoStatementBatch(bid);
        if (!r.ok) { toast(r.msg, 'err'); return; }
        closeModal(mask);
        render();
        toast('已撤回 ' + r.removed + ' 条' + (r.blocked ? '，还有 ' + r.blocked + ' 条卡在关账月份' : ''), r.blocked ? 'warn' : 'ok');
      });
    });
  }

  /* ① 收清 / 付清 */
  function doSettleFull(mod, id) {
    var d = _settleDoc(mod, id);
    if (!d) { toast('这张单找不到了，刷新一下', 'err'); return; }
    if (!(d.open > 0.005)) { toast('这张单已经结清了', 'ok'); return; }
    var ok = window.confirm((d.isPay ? '确认付清 ' : '确认收清 ') + moneyFmt(d.open) + ' ？\n\n'
      + (d.who || '未指定往来单位') + ' · ' + (d.rec.title || d.rec.id)
      + '\n\n会生成一张' + (d.isPay ? '付款单' : '收款单') + '和一条资金流水，只冲这一张单。');
    if (!ok) return;
    var r = _postSettle(d, d.open, { targets: [id], note: (d.isPay ? '付清：' : '收清：') + (d.rec.title || d.rec.id) });
    if (!r.ok) { toast(r.msg, 'err'); return; }
    render();
    var left = 0;
    (r.res.rows || []).forEach(function (x) { left += (+x.leftover || 0); });
    toast((d.isPay ? '已付清 ' : '已收清 ') + moneyFmt(d.open) + (left > 0.005 ? '，多出的 ' + moneyFmt(left) + ' 记预收' : ''), 'ok');
  }
  /* ② 整户收款：一笔钱冲这家所有未结单 */
  function openSettleParty(mod, id) {
    var d = _settleDoc(mod, id);
    if (!d) { toast('这张单找不到了，刷新一下', 'err'); return; }
    var docs = (FB.records(d.kind) || []).filter(function (r) {
      return (FB.partyOf(r) || r.party) === d.who && (+r.openAmt || 0) > 0.005 && r.status !== '已作废';
    }).sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
    if (!docs.length) { toast('这家没有未结的单', 'ok'); return; }
    var total = 0;
    docs.forEach(function (r) { total = Math.round((total + (+r.openAmt || 0)) * 100) / 100; });
    var today = new Date().toISOString().slice(0, 10);
    var mask = modal({
      eyebrow: d.isPay ? '应付账款 · 整户付款' : '应收账款 · 整户收款',
      title: d.isPay ? '这家一共该付多少' : '这家一共该收多少',
      sub: d.who + ' · ' + docs.length + ' 张未结单，合计 ' + moneyFmt(total),
      body:
        '<div class="wo-top">' +
        '<span>未结单据 <b>' + docs.length + '</b> 张</span>' +
        '<span>合计 <b>' + moneyFmt(total) + '</b></span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '实际付出' : '实际收到') + '</label>' +
        '<input class="inp" id="spAmt" type="number" step="0.01" min="0" value="' + total + '">' +
        '<span class="adv-hint">默认按合计。少于合计就只按顺序冲前面几张，多的记预收/预付。</span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '付款' : '收款') + '日期</label>' +
        '<input class="inp" id="spDate" type="date" value="' + today + '">' +
        '</div>' +
        '<div class="fb-preview" style="margin-top:10px"><table><thead><tr><th>日期</th><th>事项</th><th class="ta-r">未结</th></tr></thead><tbody>' +
        docs.slice(0, 12).map(function (r) {
          return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.title || r.id) + '</td><td class="ta-r">' + moneyFmt(r.openAmt) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<p class="adv-note">按日期从早到晚冲：老账先清。多出来的钱不是白扔了 —— 它会作为预收（预付）挂在下一张单上。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="spOk">确认入账</button>'
    });
    mask.querySelector('#spOk').addEventListener('click', function () {
      var amt = +mask.querySelector('#spAmt').value || 0;
      var dt = mask.querySelector('#spDate').value;
      if (!(amt > 0.005)) { toast('金额要大于 0', 'warn'); return; }
      var r = _postSettle(d, amt, { date: dt, note: '整户' + (d.isPay ? '付款' : '收款') + '：' + d.who });
      if (!r.ok) { toast(r.msg, 'err'); return; }
      closeModal(mask);
      render();
      var row = (r.res.rows || [])[0] || {};
      toast('已冲 ' + moneyFmt(+row.settled || 0) + '（' + ((row.applied || []).length) + ' 张单）'
        + (row.leftover > 0.005 ? '，余 ' + moneyFmt(row.leftover) + ' 记预' + (d.isPay ? '付' : '收') : ''), 'ok');
    });
  }
  /* ③ 结清抹零：少给一点，差额抹平 */
  function openSettleFlatDoc(mod, id) {
    var d = _settleDoc(mod, id);
    if (!d) { toast('这张单找不到了，刷新一下', 'err'); return; }
    if (!(d.open > 0.005)) { toast('这张单已经结清了', 'ok'); return; }
    var today = new Date().toISOString().slice(0, 10);
    var mask = modal({
      eyebrow: (d.isPay ? '应付账款' : '应收账款') + ' · 结清抹零',
      title: '客户少给一点，就这样了',
      sub: d.who + ' · ' + (d.rec.title || d.rec.id) + ' · 欠 ' + moneyFmt(d.open),
      body:
        '<div class="wo-top">' +
        '<span>这张单未结 <b>' + moneyFmt(d.open) + '</b></span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '实际付出' : '实际收到') + '</label>' +
        '<input class="inp" id="sfAmt" type="number" step="0.01" min="0" value="' + d.open + '">' +
        '<span class="adv-hint">填客户真正打过来的钱。差多少，下面实时算。</span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '付款' : '收款') + '日期</label>' +
        '<input class="inp" id="sfDate" type="date" value="' + today + '">' +
        '</div>' +
        '<div class="adv-note" id="sfCalc">差额会作为「抹零/取整/现金折扣」冲平。</div>' +
        '<p class="adv-note">抹零是允许的：≤ 500 元一律照抹；超过 500 且超过单据金额的 ' +
        Math.round((FB.diffSettings ? FB.diffSettings().cap : 0.02) * 100) + '% 才拦下来（防着把大额差异洗掉）。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="sfOk">确认入账并抹平</button>'
    });
    var inp = mask.querySelector('#sfAmt');
    var calc = mask.querySelector('#sfCalc');
    function refresh() {
      var amt = +inp.value || 0;
      var diff = Math.round((d.open - amt) * 100) / 100;
      if (Math.abs(diff) < 0.005) calc.innerHTML = '钱刚好给齐，不用抹。';
      else if (diff > 0) calc.innerHTML = '实收少 <b>' + moneyFmt(diff) + '</b>，这部分进「营业外支出（抹零）」。';
      else calc.innerHTML = '实收多 <b>' + moneyFmt(-diff) + '</b>，多出的记预收。';
    }
    inp.addEventListener('input', refresh);
    refresh();
    mask.querySelector('#sfOk').addEventListener('click', function () {
      var amt = +inp.value || 0;
      var dt = mask.querySelector('#sfDate').value;
      if (!(amt > 0.005)) { toast('金额要大于 0', 'warn'); return; }
      if (amt > d.open + 0.005) {
        var r2 = _postSettle(d, amt, { date: dt, note: '结清（多收）：' + (d.rec.title || d.rec.id), targets: [id] });
        if (!r2.ok) { toast(r2.msg, 'err'); return; }
      } else {
        var r = _postSettle(d, amt, { date: dt, note: '结清抹零：' + (d.rec.title || d.rec.id), targets: [id], diff: true });
        if (!r.ok) { toast(r.msg, 'err'); return; }
        var row = (r.res.rows || [])[0] || {};
        if (!row.flat && Math.round((d.open - amt) * 100) / 100 > 0.005) {
          toast('差额太大，没敢抹（超过上限）。可以去「核销」或分次收。', 'warn');
          closeModal(mask); render(); return;
        }
      }
      closeModal(mask);
      render();
      toast('已结清，差额已抹平', 'ok');
    });
  }

  function openWriteOffBook(kind) {
    var isPay = kind === 'payable';
    var all = FB.writeOffBook(kind, '');
    var cur = FB.writeOffBook(kind, ST.month);
    var tot = 0, curTot = 0;
    all.forEach(function (x) { tot += x.amount; });
    cur.forEach(function (x) { curTot += x.amount; });
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><span>累计核销</span><b>' + moneyFmt(tot) + '</b></div>' +
      '<div class="rc-cell"><span>' + U.mLabel(ST.month) + '核销</span><b>' + moneyFmt(curTot) + '</b></div>' +
      '<div class="rc-cell"><span>笔数</span><b>' + all.length + '</b></div>' +
      '</div>' +
      (all.length
        ? '<div class="preview-table wo-scroll"><table class="data compact"><thead><tr><th>核销日期</th><th>' + (isPay ? '供应商' : '客户') +
          '</th><th>单据</th><th class="num">核销金额</th><th>原因</th><th>操作</th></tr></thead><tbody>' +
          all.map(function (x) {
            return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.party) + '</td><td>' + esc(x.title || '') +
              '</td><td class="num">' + moneyFmt(x.amount) + '</td><td>' + esc(x.reason || '') + '</td>' +
              '<td><button class="btn ghost sm" data-woundo="' + esc(x.recId) + '" data-idx="' + esc(String(x.id).split('#')[1]) + '">撤销这笔</button></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">还没有核销过' + (isPay ? '应付' : '应收') + '。' +
          '在' + (isPay ? '应付' : '应收') + '列表里点行尾的「✕」图标，就能把这笔收不回来/不用付的钱划掉。</p>') +
      '<p class="adv-note">核销记录是从单据上的「核销明细」读出来的，删单据时一起消失，不会残留。' +
      '撤销单笔核销会把未结余额还回去；整单撤销用 Ctrl+Z。</p>';
    var mask = modal({
      eyebrow: '台账',
      title: (isPay ? '债务豁免台账' : '坏账核销台账'),
      sub: '收不回来的钱划掉，不动现金，进营业外' + (isPay ? '收入' : '支出'),
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-woundo]'), function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('撤销这笔核销？未结余额会还回去，营业外' + (isPay ? '收入' : '支出') + '也会跟着减少。')) return;
        var okd = FB.undoWriteOff(kind, b.getAttribute('data-woundo'), +b.getAttribute('data-idx'));
        if (!okd) { toast('撤销失败，刷新一下再试', 'err'); return; }
        closeModal(mask);
        render();
        openWriteOffBook(kind);
      });
    });
  }

  /* ================= v43-3 借支与报销 ================= */
  function openAdvance() {
    var adv = FB.staffAdvance('');
    var staff = FB.partyBook().map(function (x) { return x.name; });
    adv.list.forEach(function (x) { if (staff.indexOf(x.name) < 0) staff.push(x.name); });
    var today = new Date().toISOString().slice(0, 10);
    var body =
      '<div class="adv-form">' +
      '<div class="adv-row"><label class="adv-lb">借给谁</label><input class="inp" id="advWho" list="advStaff" placeholder="员工姓名"><datalist id="advStaff">' +
      staff.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist></div>' +
      '<div class="adv-row"><label class="adv-lb">借出金额</label><input class="inp" id="advAmt" type="number" step="0.01" placeholder="0.00">' +
      '<span class="adv-hint">借出去只动现金，不进费用 —— 等报销时才按实际花的进损益。</span></div>' +
      '<div class="adv-row"><label class="adv-lb">借出日期</label><input class="inp" id="advDate" type="date" value="' + today + '">' +
      '<input class="inp adv-note-inp" id="advNote" placeholder="备注（可空）"></div>' +
      '<div class="adv-row"><label class="adv-lb"></label><button class="btn primary sm" id="advGo">借出这一笔</button></div>' +
      '</div>' +
      '<div class="adv-sum">' +
      '<span>未还合计 <b>' + moneyFmt(adv.left) + '</b></span>' +
      '<span>累计借出 ' + moneyFmt(adv.loan) + '</span>' +
      '<span>已报销冲抵 ' + moneyFmt(adv.used) + '</span>' +
      '</div>' +
      (adv.list.length
        ? '<div class="preview-table adv-scroll"><table class="data compact"><thead><tr><th>员工</th><th class="num">累计借出</th>' +
          '<th class="num">已冲抵</th><th class="num">未还</th><th>最近</th><th>操作</th></tr></thead><tbody>' +
          adv.list.map(function (x) {
            return '<tr><td>' + esc(x.name) + '</td><td class="num">' + moneyFmt(x.loan) + '</td><td class="num">' + moneyFmt(x.used) +
              '</td><td class="num' + (x.left > 0.005 ? ' neg' : '') + '">' + moneyFmt(x.left) + '</td><td>' + esc(x.last || '') + '</td>' +
              '<td><button class="btn ghost sm" data-settle="' + esc(x.name) + '">报销冲抵</button></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">还没有借支。员工出差借 3000、买料先垫 500，都在上面记一笔，' +
          '报销的时候点「报销冲抵」，钱就不会被算两遍。</p>') +
      '<p class="adv-note">借支单的金额 = 借出去多少，现金流出，<b>不进费用</b>；' +
      '报销时填报销金额和冲抵额，只把「报销金额 − 冲抵额」付给员工，费用按报销金额全额进损益。' +
      '这样既不会重复付钱，也不会让费用凭空少一块。</p>';

    var mask = modal({
      eyebrow: '费用报销 · 借支',
      title: '借支与报销冲抵',
      sub: '先借出去，报销时冲掉 —— 员工欠公司多少钱，一眼看到',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#advGo').addEventListener('click', function () {
      var who = mask.querySelector('#advWho').value;
      var amt = +mask.querySelector('#advAmt').value || 0;
      var d = mask.querySelector('#advDate').value;
      var note = mask.querySelector('#advNote').value;
      var r = FB.addAdvance(who, amt, d, note);
      if (!r.ok) { toast(r.msg, 'err'); return; }
      closeModal(mask); render();
      toast('已借给 ' + who + ' ' + moneyFmt(amt) + '，未还 ' + moneyFmt(r.left), 'ok');
      openAdvance();
    });

    Array.prototype.forEach.call(mask.querySelectorAll('[data-settle]'), function (b) {
      b.addEventListener('click', function () { openAdvanceSettle(b.getAttribute('data-settle')); });
    });
  }

  function openAdvanceSettle(name) {
    var x = FB.staffAdvanceOf(name, '');
    var left = Math.max(0, Math.round((+x.left || 0) * 100) / 100);
    var items = ['销售费用', '管理费用', '研发费用', '财务费用', '营业外支出'];
    var today = new Date().toISOString().slice(0, 10);
    var mask = modal({
      eyebrow: '费用报销',
      title: '报销冲抵：' + name,
      sub: '当前未还 ' + moneyFmt(left),
      body:
        '<div class="adv-row"><label class="adv-lb">报销金额</label><input class="inp" id="stAmt" type="number" step="0.01" placeholder="实际花了多少">' +
        '<span class="adv-hint">这笔全额进本月费用。</span></div>' +
        '<div class="adv-row"><label class="adv-lb">冲抵借支</label><input class="inp" id="stOff" type="number" step="0.01" value="' + Math.min(left, 0) + '">' +
        '<span class="adv-hint">最多冲 ' + moneyFmt(left) + '，不超过报销金额；剩下的实付给员工。</span></div>' +
        '<div class="adv-row"><label class="adv-lb">费用分类</label><select class="inp" id="stCat">' +
        items.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('') + '</select></div>' +
        '<div class="adv-row"><label class="adv-lb">报销日期</label><input class="inp" id="stDate" type="date" value="' + today + '">' +
        '<input class="inp adv-note-inp" id="stTitle" placeholder="事项（可空）"></div>' +
        '<p class="adv-note">实付给员工 = 报销金额 − 冲抵借支。冲抵部分不再产生现金流出，否则这笔钱会被付两次。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="stOk">记报销</button>'
    });
    var amtEl = mask.querySelector('#stAmt'), offEl = mask.querySelector('#stOff');
    amtEl.addEventListener('input', function () {
      var a = +amtEl.value || 0;
      offEl.value = Math.round(Math.min(left, a > 0 ? a : 0) * 100) / 100;
    });
    mask.querySelector('#stOk').addEventListener('click', function () {
      var amt = Math.round((+amtEl.value || 0) * 100) / 100;
      var off = Math.round((+offEl.value || 0) * 100) / 100;
      if (!(amt > 0)) { toast('报销金额要大于 0', 'err'); return; }
      if (off < 0) { toast('冲抵不能是负数', 'err'); return; }
      if (off > amt + 0.005) { toast('冲抵不能大于报销金额', 'err'); return; }
      if (off > left + 0.005) { toast('冲抵不能超过未还借支 ' + moneyFmt(left), 'err'); return; }
      var d = mask.querySelector('#stDate').value;
      var cat = mask.querySelector('#stCat').value;
      var title = mask.querySelector('#stTitle').value || ('报销 · ' + name);
      var rec = FB.addRecord('expense', {
        date: d, title: title, party: name, applicant: name, budgetItem: cat,
        amount: amt, offset: off, actualOut: Math.round((amt - off) * 100) / 100,
        status: '已完成'
      });
      if (!rec) { toast('没记上（账期可能已关）', 'err'); return; }
      closeModal(mask); render();
      toast('已记报销 ' + moneyFmt(amt) + '，冲抵借支 ' + moneyFmt(off) + '，实付 ' + moneyFmt(amt - off), 'ok');
      openAdvance();
    });
  }

  /* ================= v43-4 押金与待摊 ================= */
  function openPrepaid() {
    var pp = FB.prepaidSplit(ST.month);
    var today = new Date().toISOString().slice(0, 10);
    var items = ['管理费用', '销售费用', '研发费用', '财务费用'];
    var body =
      '<div class="adv-form">' +
      '<div class="adv-row"><label class="adv-lb">事项</label><input class="inp" id="ppTitle" placeholder="例：2026 年下半年房租 / 厂房押金"></div>' +
      '<div class="adv-row"><label class="adv-lb">金额</label><input class="inp" id="ppAmt" type="number" step="0.01" placeholder="0.00">' +
      '<input class="inp" id="ppDate" type="date" value="' + today + '"></div>' +
      '<div class="adv-row"><label class="adv-lb">摊销月数</label><input class="inp" id="ppMonths" type="number" min="0" step="1" value="0">' +
      '<span class="adv-hint"><b>0</b> = 押金（不摊，挂资产）；<b>1</b> = 当月全进费用；<b>6</b> = 摊 6 个月。</span></div>' +
      '<div class="adv-row"><label class="adv-lb">费用分类</label><select class="inp" id="ppCat">' +
      items.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('') + '</select>' +
      '<button class="btn primary sm" id="ppGo">记这一笔</button></div>' +
      '</div>' +
      '<div class="adv-sum">' +
      '<span>押金余额 <b>' + moneyFmt(pp.deposit) + '</b></span>' +
      '<span>还没摊完 <b>' + moneyFmt(pp.amort) + '</b></span>' +
      '<span>合计挂账 ' + moneyFmt(pp.total) + '</span>' +
      '</div>' +
      (pp.list.length
        ? '<div class="preview-table adv-scroll"><table class="data compact"><thead><tr><th>事项</th><th>类别</th><th class="num">金额</th>' +
          '<th class="num">已摊</th><th class="num">剩余</th><th>月数</th><th>起始</th><th>操作</th></tr></thead><tbody>' +
          pp.list.map(function (x) {
            return '<tr><td>' + esc(x.title || '') + '</td><td>' + (x.kind === 'deposit' ? '押金' : '待摊') +
              '</td><td class="num">' + moneyFmt(x.amount) + '</td><td class="num">' + moneyFmt(x.used) +
              '</td><td class="num">' + moneyFmt(x.left) + '</td><td>' + (x.months || '—') + '</td><td>' + esc(x.start) + '</td>' +
              '<td><button class="btn ghost sm" data-pponce="' + esc(x.id) + '">' + (x.kind === 'deposit' ? '按费用' : '改一次性') + '</button></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">还没有押金或待摊。付了整年房租、买了半年保险、交了几万押金，都在上面记一笔，' +
          '就不会把一年的钱全压在付钱那个月。</p>') +
      '<p class="adv-note">押金挂在「其他应收款」，退租时整笔收回、不进费用；待摊按月平均进费用，尾差记在最后一期、摊完为止。' +
      '两者都会出现在资产负债表上，所以「资产 = 负债 + 权益」不会因为预付而失衡。' +
      '这个月还没摊完的余额，就是上面「还没摊完」那个数。</p>';

    var mask = modal({
      eyebrow: '费用报销 · 待摊',
      title: '押金与待摊',
      sub: '整年房租、半年保险、押金 —— 别把一年的钱全压在一个月',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#ppGo').addEventListener('click', function () {
      var title = mask.querySelector('#ppTitle').value.trim();
      var amt = Math.round((+mask.querySelector('#ppAmt').value || 0) * 100) / 100;
      var d = mask.querySelector('#ppDate').value;
      var n = Math.floor(+mask.querySelector('#ppMonths').value || 0);
      var cat = mask.querySelector('#ppCat').value;
      if (!title) { toast('写个事项名，方便以后找', 'err'); return; }
      if (!(amt > 0)) { toast('金额要大于 0', 'err'); return; }
      if (n < 0) { toast('摊销月数不能是负数', 'err'); return; }
      if (n === 1) n = 1;
      var rec = FB.addRecord('expense', {
        date: d, title: title, party: '', dim: '', budgetItem: cat,
        amount: amt, actualOut: amt, amortMonths: n, status: '已完成'
      });
      if (!rec) { toast('没记上（账期可能已关）', 'err'); return; }
      closeModal(mask); render();
      toast(n === 0 ? ('已记押金 ' + moneyFmt(amt) + '（挂账，不进费用）')
        : (n === 1 ? ('已记费用 ' + moneyFmt(amt))
          : ('已记待摊 ' + moneyFmt(amt) + '，每月 ' + moneyFmt(amt / n) + '，共 ' + n + ' 个月')), 'ok');
      openPrepaid();
    });

    Array.prototype.forEach.call(mask.querySelectorAll('[data-pponce]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-pponce');
        if (!window.confirm('改成当月一次性进费用？未摊完的部分会全部落到这个月开始的那笔费用上。')) return;
        FB.updateRecord('expense', id, { amortMonths: 1 });
        closeModal(mask); render();
        toast('已改成一次性费用', 'ok');
        openPrepaid();
      });
    });
  }

