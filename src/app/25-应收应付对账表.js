  /* ---------------- 月结向导 ---------------- */
  // E-5：报销单付款 → 自动生成资金流出
  function doPayExpense(id) {
    var rec = (FB.monthly('expense', ST.month).filter(function (r) { return r.id === id; })[0]);
    if (!rec) return;
    var rest = (+rec.amount || 0) - (+rec.paid || 0);
    if (rest <= 0.005) { toast('这笔报销已经全部付过了', 'warn'); return; }
    var res = FB.payExpense(id);
    toast('已付款 ' + moneyFmt(rest) + '，并生成一条资金流出记录', 'ok');
    render();
  }

  // E-7：银行对账自动勾对
  function doBankMatch() {
    var r = FB.bankMatch(ST.month);
    if (!r.total) { toast('本月没有对账记录', 'warn'); return; }
    toast('已勾对 ' + r.done + ' / ' + r.total + ' 笔' + (r.todo ? '，' + r.todo + ' 笔仍待核对' : '，全部账实一致'), r.todo ? 'warn' : 'ok');
    render();
  }

  // v15：模块开关 —— 关掉暂时不用的模块，侧栏与总览流程卡不再显示；数据与报表不受影响
  /* v57：模式切换 */
  function openMode() {
    var mi = FB.modeInfo();
    var cards = ['basic', 'full'].map(function (k) {
      var sp = k === 'basic'
        ? { name: '基本模式', sub: '一个人做账：五个日常入口 + 票税报表', desc: '侧栏最上面是五个日常入口（对账单导入 / 费用单 / 工资 / 税单 / 资金流水），10 个日常模块 + 常用工具。侧栏更短、工具栏更干净，一人做全盘不迷路。' }
        : { name: '完整模式', sub: '全部模块与高级工具', desc: '15 个模块全开：成本、预算、资金预测、银行对账、发票查验，加净头寸、经营总结 PPT。' };
      var on = mi.mode === k;
      return '<button class="mode-card' + (on ? ' on' : '') + '" data-mode-pick="' + k + '">' +
        '<div class="mode-card-head"><b>' + sp.name + '</b>' + (on ? '<span class="mode-on">当前</span>' : '') + '</div>' +
        '<div class="mode-card-sub">' + sp.sub + '</div>' +
        '<div class="mode-card-desc">' + sp.desc + '</div></button>';
    }).join('');
    var hidden = mi.mode === 'basic' ? mi.hiddenMods : [];
    var body =
      '<div class="mode-cards">' + cards + '</div>' +
      '<div class="rpt-note-s">切模式只改「看到哪些入口」：<b>数据一条不删、报表口径不变</b>，切回完整模式你原来的模块开关原样还在。' +
      (hidden.length ? ('当前基本模式隐藏了：' + hidden.map(function (k) { return FB.moduleName(k); }).join('、') + '。') : '') +
      '</div>';
    var mk = modal({
      eyebrow: '模式', title: '用哪种模式',
      sub: '一人做账选基本模式；要成本、预算、资金预测、银行对账再切完整模式', size: 'wide',
      body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-mode-pick]', mk).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-mode-pick');
        if (k === FB.mode()) { closeModal(mk); return; }
        if (!FB.setMode(k)) { toast('切换失败', 'err'); return; }
        closeModal(mk);
        renderNav();
        toast(k === 'basic' ? '已切到基本模式：只留日常十模块' : '已切到完整模式：模块全开', 'ok');
        if (!FB.moduleEnabled(ST.mod)) go('overview'); else render();
      });
    });
  }

  function openModules() {
    var all = FB.modules();
    var mi0 = FB.modeInfo();
    var hiddenByMode = mi0.hiddenMods || [];
    var rows = all.map(function (m) {
      var n = (FB.db.records[m.k] || []).length;
      var on = FB.moduleEnabled(m.k);
      // v66：模块被当前模式挡掉时，勾选框置灰并说清原因 ——
      // 原来勾了没有任何反应，用户以为按钮坏了。
      var blocked = hiddenByMode.indexOf(m.k) >= 0;
      return '<label class="me-row' + (blocked ? ' me-blocked' : '') + '"><input type="checkbox" class="mod-chk" data-k="' + esc(m.k) + '"' +
        (on ? ' checked' : '') + (blocked ? ' disabled' : '') + '>' +
        '<span class="me-mod">' + esc(m.badge) + '</span>' +
        '<span class="me-title">' + esc(FB.moduleName(m.k)) + '</span>' +
        '<span class="me-gap">' + (blocked ? '基本模式不显示' : n + ' 条') + '</span></label>';
    }).join('');
    // v16：按业务形态一键配 —— 小公司不该一上来面对 15 个模块
    var presetBtns = FB.modulePresets().map(function (p) {
      return '<button class="btn ghost sm mod-preset" data-preset="' + esc(p.k) + '" title="' + esc(p.sub) + '">' + esc(p.name) + '</button>';
    }).join('');
    var mi = FB.modeInfo();
    var modeRow = '<div class="mode-row"><span>当前模式</span><b>' + mi.name + '</b>' +
      '<i>' + (mi.mode === 'basic' ? '一人做账，只显示日常十模块' : '全部模块都可用') + '</i>' +
      '<button class="btn ghost sm" data-act="mode">切换模式</button></div>';
    var body = modeRow +
      '<p class="modal-text">关掉暂时不用的模块，侧栏和总览流程卡就不再显示它。<b>数据不会删除</b>，报表照常按已有数据计算；要用的时候勾回来即可。</p>' +
      '<div class="mod-presets"><span class="mod-presets-label">一键预设</span>' + presetBtns + '</div>' +
      '<div class="me-list mod-list">' + rows + '</div>' +
      '<p class="me-hint">「财务总览」固定保留。关掉模块只影响入口与展示，不影响利润表、资产负债表、勾稽校验的口径；搜索默认也只搜启用的模块（想翻历史单据搜「@全部 关键词」）。' +
      (hiddenByMode.length ? '灰掉的 ' + hiddenByMode.length + ' 个模块是基本模式下不显示的，切「完整模式」才能勾。' : '') + '</p>';
    var mask = modal({
      eyebrow: '模块开关', title: '模块开关',
      sub: 'v15 新增：15 个模块可单独启用 / 停用',
      body: body, footer: '<button class="btn primary" data-close>完成</button>'
    });
    $$('.mod-preset', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var res = FB.applyModulePreset(b.getAttribute('data-preset'));
        if (!res) return;
        toast('已应用预设：启用 ' + res.on + ' 个模块');
        renderNav();
        if (ST.mod !== 'overview' && !FB.moduleEnabled(ST.mod)) go('overview');
        else render();
        // 重新渲染勾选状态
        $$('.mod-chk', mask).forEach(function (c) {
          c.checked = FB.moduleEnabled(c.getAttribute('data-k'));
        });
      });
    });
    $$('.mod-chk', mask).forEach(function (c) {
      c.addEventListener('change', function () {
        var k = c.getAttribute('data-k');
        FB.setModuleEnabled(k, c.checked);
        renderNav();
        if (ST.mod !== 'overview' && !FB.moduleEnabled(ST.mod)) go('overview');
        else render();
        toast(c.checked ? '已启用「' + FB.moduleName(k) + '」' : '已停用「' + FB.moduleName(k) + '」，数据保留');
      });
    });
  }

  /* v66：预算与目标可编辑。原来这两组数全库只有读（kpi 的「预算占用」「收入目标达成」、
     报表的「预算执行」都读它们），却没有任何入口能改，新账套还继承了演示的 860 万 / 1440 万。 */
  /* v70：税率与价税口径。以前附加税费率 12%、所得税率 5% 只写在代码里，界面上完全改不了。 */
  function rateSecHTML() {
    var r = FB.rateSettings ? FB.rateSettings() : { priceBasis: 'gross', defaultTaxRate: 13, surtaxRate: 12, citRate: 5 };
    var opt = function (v, t, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + t + '</option>'; };
    /* v291：会计准则与折旧/附加税细则 */
    var stg = (FB.db && FB.db.settings) || {};
    var st = {
      standard: FB.standardKey ? FB.standardKey() : 'ASSE',
      invMethod: stg.invMethod || 'weighted',
      residualPct: Math.round(((+stg.residualRate) || 0) * 10000) / 100,
      cityPct: Math.round(((stg.cityTaxRate == null ? 0.07 : +stg.cityTaxRate)) * 10000) / 100,
      half: !!stg.sixTaxHalf
    };
    return '<div class="bs-sec"><div class="bs-h">税率与口径</div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_basis">对账单金额口径</label>' +
      '<select class="inp" id="bs_basis">' + opt('gross', '含税（对账单上的金额包含税）', r.priceBasis) + opt('net', '不含税（对账单上的金额已经是净额）', r.priceBasis) + '</select>' +
      '<span class="fhint">含税时，导入对账单会按税率拆成「收入 + 应交增值税」，应收仍按含税全额记</span></div>' +
      '<div class="field"><label for="bs_defrate">默认税率</label>' +
      '<input class="inp num" id="bs_defrate" type="number" step="0.01" value="' + (r.defaultTaxRate > 0 ? esc(r.defaultTaxRate) : '') + '" placeholder="留空 = 不拆"><span class="fhint">留空 = 不替人猜税率（推荐）。只有想「没填就按这个拆」时才填，比如 1 / 3 / 6</span></div>' +
      '</div>' +
      '<div class="field"><label for="bs_rates">常用税率档位</label>' +
      '<input class="inp" id="bs_rates" type="text" value="' + esc((FB.rateOptions ? FB.rateOptions() : []).join(' ')) + '" placeholder="13% 9% 6% 3% 1% 免税">' +
      '<span class="fhint">用空格或逗号分隔，可自己加 3.5%、1.5% 这种非标准档；这一行就是录入时税率下拉里的选项</span></div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_surtax">附加税费率</label>' +
      '<input class="inp num" id="bs_surtax" type="number" step="0.01" value="' + esc(r.surtaxRate) + '"><span class="fhint">城建税 + 教育费附加 + 地方附加，合计一般是应交增值税的 12%（%），小微可减半</span></div>' +
      '<div class="field"><label for="bs_cit">企业所得税率</label>' +
      '<input class="inp num" id="bs_cit" type="number" step="0.01" value="' + esc(r.citRate) + '"><span class="fhint">小微 5%（%），一般 25%；只影响「本季所得税参考」</span></div>' +
      '</div>' +
      /* v291：会计准则与折旧/附加税细则 —— 这些直接影响报表口径，以前全写死在代码里 */
      '<div class="bs-h" style="margin-top:12px">会计准则与口径</div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_std">执行准则</label>' +
      '<select class="inp" id="bs_std">' + opt('ASSE', '小企业会计准则（财会〔2011〕17号）', st.standard) + opt('CAS', '企业会计准则', st.standard) + '</select>' +
      '<span class="fhint">决定报表附注怎么写、以及是否提示计提减值 / 递延所得税</span></div>' +
      '<div class="field"><label for="bs_inv">存货计价方法</label>' +
      '<select class="inp" id="bs_inv">' + opt('weighted', '加权平均法', st.invMethod) + opt('fifo', '先进先出法', st.invMethod) + opt('specific', '个别计价法', st.invMethod) + '</select>' +
      '<span class="fhint">写进报表附注的会计政策；本系统不跟踪存货数量台账</span></div>' +
      '</div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_resid">预计净残值率(%)</label>' +
      '<input class="inp num" id="bs_resid" type="number" step="0.1" value="' + esc(st.residualPct) + '">' +
      '<span class="fhint">月折旧 = 原值 × (1 − 残值率) ÷ 使用年限 ÷ 12；默认 0（与历史口径一致）</span></div>' +
      '<div class="field"><label for="bs_city">城建税率(%)</label>' +
      '<input class="inp num" id="bs_city" type="number" step="0.1" value="' + esc(st.cityPct) + '">' +
      '<span class="fhint">市区 7、县城/镇 5、其他 1；教育费附加 3%、地方教育附加 2% 固定</span></div>' +
      '</div>' +
      '<label class="chk"><input type="checkbox" id="bs_half"' + (st.half ? ' checked' : '') + '> 六税两费减半征收</label>' +
      '<span class="fhint">城建税、教育费附加、地方教育附加减半（财政部 税务总局公告 2023 年第 12 号，至 2027-12-31）。打开后附加税费率自动折半</span>' +
      '</div>';
  }

  /* v79：差额口径 + 账户档案。抹零/取整/现金折扣、有票账户与现金零钱箱都在这一节。 */
  function diffSecHTML() {
    var d = FB.diffSettings ? FB.diffSettings() : { policy: 'expense', crossParty: false, capPct: 5 };
    var accs = FB.accountList ? FB.accountList() : [];
    var opt = function (v, t, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + t + '</option>'; };
    var accRows = accs.map(function (a) {
      return '<div class="acc-row" data-name="' + esc(a.name) + '">' +
        '<span class="acc-name">' + esc(a.name) + '</span>' +
        '<select class="inp acc-kind">' + opt('bill', '有票（票据齐全）', a.kind) + opt('mixed', '大部分有票（银行，个别笔无票）', a.kind) + opt('cash', '现金（零钱箱）', a.kind) + '</select>' +
        '<button class="btn ghost sm acc-del" type="button">删除</button></div>';
    }).join('');
    return '<div class="bs-sec"><div class="bs-h">差额口径（抹零 / 取整 / 现金折扣）</div>' +
      '<p class="field-hint">客户欠 12,258 付 12,000 是常态。以前差额只能一直挂在单上；这里定它去哪儿。' +
      '差额只在「整户结清、且差额占比不超过下面的上限」时自动冲平，超过就如实留着让人看。</p>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_diffpol">差额去向</label>' +
      '<select class="inp" id="bs_diffpol">' +
      opt('expense', '落营业外支出 / 营业外收入（推荐）', d.policy) +
      opt('hold', '只挂账，不动损益', d.policy) +
      opt('off', '关掉自动差额，余额继续挂在单上', d.policy) + '</select>' +
      '<span class="fhint">少收的记营业外支出-现金折扣，少付/多收的记营业外收入-供应商让步；挂账只是台账留痕</span></div>' +
      '<div class="field"><label for="bs_diffcap">自动冲平上限</label>' +
      '<input class="inp num" id="bs_diffcap" type="number" step="0.1" value="' + esc(d.capPct) + '"><span class="fhint">差额占整户未结余额超过这个百分比就不自动冲（%）。默认 5%，防大额差异被当抹零洗掉</span></div>' +
      '</div>' +
      '<label class="chk"><input type="checkbox" id="bs_cross"' + (d.crossParty ? ' checked' : '') + '> 允许跨户对冲：钱不够冲自己的单时，接着冲别家的单（同户优先，A 付的其实是 B 的货款）</label>' +
      '</div>' +
      '<div class="bs-sec"><div class="bs-h">账户档案（有票 / 现金 两条线）</div>' +
      '<p class="field-hint">有票账户（银行）走对账单与票账对照；现金零钱箱（微信、备用金）只记收支，不进票账勾稽。' +
      '余额表会按这两条线分别小计。</p>' +
      '<div class="acc-list" id="bs_acclist">' + (accRows || '<div class="bc2-empty">还没有账户</div>') + '</div>' +
      '<div class="acc-add"><input class="inp" id="bs_newacc" placeholder="新账户名，如 微信 / N 银行"><select class="inp" id="bs_newkind"><option value="bill">有票（银行）</option><option value="cash">现金（零钱箱）</option></select>' +
      '<button class="btn ghost sm" type="button" id="bs_addacc">添加</button></div>' +
      '</div>';
  }

  function openBudgetSet() {
    var b = FB.budgets() || {}, t = FB.targets() || {};
    var years = [];
    var yNow = new Date().getFullYear();
    for (var i = -1; i <= 2; i++) years.push(String(yNow + i));
    Object.keys(b.annual || {}).concat(Object.keys((t.income) || {})).forEach(function (y) {
      if (years.indexOf(y) < 0) years.push(y);
    });
    years.sort();

    function yRow(label, hint, obj, y, unit) {
      var v = obj && obj[y] != null ? obj[y] : '';
      return '<div class="field"><label for="bs_' + unit + '_' + y + '">' + esc(label) + ' · ' + y + '</label>' +
        '<input class="inp num" id="bs_' + unit + '_' + y + '" data-y="' + y + '" data-k="' + unit + '" type="number" step="0.01" value="' + esc(v) + '" placeholder="不填 = 不设">' +
        (hint ? '<span class="fhint">' + esc(hint) + '</span>' : '') + '</div>';
    }

    var body =
      '<p class="modal-text">这两个数只影响「收入目标达成」「预算占用」「预算执行」三处显示。<b>不填就不显示达成率</b>，不会凭空给你造一个目标。' +
      '换了公司、换了年份，随时回来改。</p>' +
      '<div class="bs-sec"><div class="bs-h">收入目标（按年）</div>' +
      '<div class="init-grid">' + years.map(function (y) { return yRow('年度收入目标', '整年想做到多少收入', t.income, y, 'inc'); }).join('') + '</div></div>' +
      '<div class="bs-sec"><div class="bs-h">费用预算</div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_month">每月费用预算</label>' +
      '<input class="inp num" id="bs_month" type="number" step="0.01" value="' + esc(b.expenseMonthly || '') + '" placeholder="不填 = 不设">' +
      '<span class="fhint">算「预算占用」的分母；填 0 或留空就不显示这个指标</span></div>' +
      '</div>' +
      '<div class="init-grid">' + years.map(function (y) { return yRow('年度费用预算', '可选，用于年度视角', b.annual, y, 'bud'); }).join('') + '</div></div>' +
      rateSecHTML() +
      diffSecHTML() +
      '<div class="gd-tip">当前生效：收入目标 ' + (years.map(function (y) { return t.income && t.income[y] ? y + ' 年 ' + moneyFmt(t.income[y]) : ''; }).filter(Boolean).join('、') || '未设') +
      '；月度费用预算 ' + (b.expenseMonthly ? moneyFmt(b.expenseMonthly) : '未设') + '。</div>';

    var mask = modal({
      eyebrow: '账套与设置', title: '预算与目标',
      sub: '不填就不显示达成率；填了以后 KPI 与报表立刻按这个算',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="bsSave">保存</button>'
    });

    // v79：账户增删（改完立刻重绘这一节，不必关modal再进）
    var accBox = mask.querySelector('#bs_acclist');
    var redrawAcc = function () {
      var list = FB.accountList();
      accBox.innerHTML = list.length ? list.map(function (a) {
        return '<div class="acc-row" data-name="' + esc(a.name) + '">' +
          '<span class="acc-name">' + esc(a.name) + '</span>' +
          '<select class="inp acc-kind"><option value="bill"' + (a.kind === 'bill' ? ' selected' : '') + '>有票（银行）</option>' +
          '<option value="cash"' + (a.kind === 'cash' ? ' selected' : '') + '>现金（零钱箱）</option></select>' +
          '<button class="btn ghost sm acc-del" type="button">删除</button></div>';
      }).join('') : '<div class="bc2-empty">还没有账户</div>';
    };
    var addBtn = mask.querySelector('#bs_addacc');
    if (addBtn) addBtn.addEventListener('click', function () {
      var nEl = mask.querySelector('#bs_newacc'), kEl = mask.querySelector('#bs_newkind');
      var n = String(nEl.value || '').trim();
      if (!n) { toast('先写个账户名', 'warn'); return; }
      FB.setAccount(n, kEl.value);
      nEl.value = '';
      redrawAcc();
      toast('已添加账户「' + n + '」', 'ok');
    });
    if (accBox) {
      accBox.addEventListener('click', function (ev) {
        var del = ev.target.closest && ev.target.closest('.acc-del');
        if (!del) return;
        var row = del.closest('.acc-row');
        var nm = row.getAttribute('data-name');
        FB.delAccount(nm);
        redrawAcc();
        toast('已删除账户「' + nm + '」', 'ok');
      });
      accBox.addEventListener('change', function (ev) {
        var sel = ev.target.closest && ev.target.closest('.acc-kind');
        if (!sel) return;
        var row = sel.closest('.acc-row');
        FB.setAccount(row.getAttribute('data-name'), sel.value);
      });
    }

    mask.querySelector('#bsSave').addEventListener('click', function () {
      var inc = {}, bud = {};
      $$('input[data-k]', mask).forEach(function (el) {
        var k = el.getAttribute('data-k'), y = el.getAttribute('data-y');
        var v = el.value === '' ? 0 : +el.value;
        if (!isFinite(v) || v < 0) v = 0;
        if (k === 'inc') inc[y] = v; else bud[y] = v;
      });
      var mEl = mask.querySelector('#bs_month');
      var mv = mEl.value === '' ? 0 : +mEl.value;
      if (!isFinite(mv) || mv < 0) mv = 0;
      FB.setBudget({ annual: bud, expenseMonthly: mv });
      FB.setTarget({ income: inc });
      // v70：税率与口径一起存（含税 / 不含税决定对账单导入时拆不拆税）
      var pb = mask.querySelector('#bs_basis'), dt = mask.querySelector('#bs_defrate');
      var st = mask.querySelector('#bs_surtax'), ct = mask.querySelector('#bs_cit');
      var patch = {};
      if (pb) patch.priceBasis = pb.value;
      [['defaultTaxRate', dt], ['surtaxRate', st], ['citRate', ct]].forEach(function (pair) {
        if (!pair[1]) return;
        var v = pair[1].value === '' ? null : +pair[1].value;
        if (v != null && isFinite(v) && v >= 0 && v <= 100) patch[pair[0]] = v;
      });
      /* v87：patch 之前只是拼出来、忘了真正写进去 —— 勾稽/报表一直用默认 12%/5%，
         改了保存也不生效（e2e「v70 附加税费率改成功」两项红了好几版才发现）。 */
      if (Object.keys(patch).length) FB.setRateSettings(patch);
      /* v80：留空 = 不设默认税率（不拆税）。setRateSettings 里空值会被跳过，
         所以这里显式写 0 表示「关掉猜税率」。放 patch 之后，空值才算数。 */
      var dtEl = mask.querySelector('#bs_defrate');
      if (dtEl && String(dtEl.value).trim() === '') {
        FB.setRateSettings({ defaultTaxRate: 0 });
      }
      var rtEl = mask.querySelector('#bs_rates');
      if (rtEl && FB.setRateOptions) FB.setRateOptions(rtEl.value);
      /* v291：会计准则 / 存货计价 / 残值率 / 六税两费减半 / 城建税率 */
      (function () {
        var sp = {};
        var stdEl = mask.querySelector('#bs_std');
        if (stdEl && (stdEl.value === 'ASSE' || stdEl.value === 'CAS')) sp.standard = stdEl.value;
        var invEl = mask.querySelector('#bs_inv');
        if (invEl && /^(weighted|fifo|specific)$/.test(invEl.value)) sp.invMethod = invEl.value;
        var residEl = mask.querySelector('#bs_resid');
        if (residEl && String(residEl.value).trim() !== '' && isFinite(+residEl.value)) {
          sp.residualRate = Math.max(0, Math.min(50, +residEl.value)) / 100;
        }
        var halfEl = mask.querySelector('#bs_half');
        if (halfEl) sp.sixTaxHalf = !!halfEl.checked;
        var cityEl = mask.querySelector('#bs_city');
        if (cityEl && String(cityEl.value).trim() !== '' && isFinite(+cityEl.value)) {
          sp.cityTaxRate = Math.max(0, Math.min(15, +cityEl.value)) / 100;
        }
        if (Object.keys(sp).length && FB.setSettings) FB.setSettings(sp);
      })();
      // v79：差额口径与账户档案一起存
      var dpol = mask.querySelector('#bs_diffpol'), dcap = mask.querySelector('#bs_diffcap');
      var crossEl = mask.querySelector('#bs_cross');
      FB.setDiffSettings({
        diffPolicy: dpol ? dpol.value : undefined,
        diffCap: dcap ? dcap.value : undefined,
        crossParty: crossEl ? crossEl.checked : undefined
      });
      var accs = [];
      $$('.acc-row', mask).forEach(function (row) {
        accs.push({ name: row.getAttribute('data-name'), kind: row.querySelector('.acc-kind').value });
      });
      accs.forEach(function (a) { FB.setAccount(a.name, a.kind, { silent: true }); });
      FB.save && FB.save(true);
      closeModal(mask);
      toast('预算与目标已保存');
      render();
    });
  }

  // v21：外观配色（三档主题 + 跟随系统）。只改显示，不动任何数据。
  function openTheme() {
    var cur = themePref();
    var lv = levelOf(cur);
    var curT = themeOf(cur);
    var special = THEMES.filter(function (t) { return t.lv === undefined; });
    var cards = special.map(function (t) {
      var sw = t.sw.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('');
      return '<button type="button" class="theme-card' + (t.k === cur ? ' on' : '') + '" data-theme-k="' + esc(t.k) + '">' +
        '<span class="theme-swatch">' + sw + '</span>' +
        '<span class="theme-name">' + esc(t.name) + '</span>' +
        '<span class="theme-sub">' + esc(t.sub) + '</span></button>';
    }).join('');
    var lvIdx = lv < 0 ? 2 : lv;
    var ticks = LIGHT_LEVELS.map(function (k, i) {
      return '<button type="button" class="lv-tick' + (i === lv ? ' on' : '') + '" data-lvk="' + i + '">' + esc(themeOf(k).name) + '</button>';
    }).join('');
    var nowTxt = curT ? (lv < 0 ? '当前：' + curT.name : curT.name + ' · ' + (curT.sub || '')) : '';
    var w = nightWindow();
    var body =
      '<p class="modal-text">配色只改显示，不影响任何数据、报表口径与导出结果。选择记在这台浏览器上，换账套、重开都保留。</p>' +
      '<div class="theme-level">' +
        '<div class="lv-head"><span class="lv-title">底色深浅</span><span class="lv-now" id="lvNow">' + esc(nowTxt) + '</span></div>' +
        '<input type="range" class="lv-range" id="lvRange" min="0" max="4" step="1" value="' + lvIdx + '" aria-label="底色深浅">' +
        '<div class="lv-ticks" id="lvTicks">' + ticks + '</div>' +
        '<p class="field-hint">五档都过了对比度体检（正文档次 11.7–16.6:1）：往左更白更清楚，往右更暖更省眼。拖动即时生效。</p>' +
      '</div>' +
      '<p class="lv-title lv-sep">特殊模式</p>' +
      '<div class="theme-grid">' + cards + '</div>' +
      '<div class="theme-night-row"><span class="tnr-label">「按时间切换」的夜间时段</span>' +
        '<input type="time" class="inp tnr-inp" id="ntFrom" value="' + esc(w.from) + '">' +
        '<span class="tnr-sep">至</span>' +
        '<input type="time" class="inp tnr-inp" id="ntTo" value="' + esc(w.to) + '">' +
        '<span class="tnr-hint">跨零点也可以（如 19:00 至 07:00）</span></div>' +
      '<p class="me-hint">「护眼米纸」把纯白卡片换成暖米色、正文对比从 16.6:1 压到 12:1；「羊皮纸」再暖一档，连续记账几小时最舒服；「夜间」适合弱光；「按时间切换」到点自动转夜间，不用手动改。</p>';
    var mask = modal({
      eyebrow: '外观配色', title: '外观配色',
      sub: 'v21.3：底色深浅可拖 · 夜间 / 跟随系统 / 按时间',
      body: body, footer: '<button class="btn primary" data-close>关闭</button>'
    });
    function pickLevel(i) {
      i = Math.max(0, Math.min(LIGHT_LEVELS.length - 1, i | 0));
      var k = LIGHT_LEVELS[i];
      applyTheme(k, true);
      var t = themeOf(k) || { name: k, sub: '' };
      $('#lvNow', mask).textContent = t.name + ' · ' + t.sub;
      $('#lvRange', mask).value = String(i);
      $('#lvRange', mask).setAttribute('aria-valuetext', t.name + ' · ' + t.sub);
      $$('.lv-tick', mask).forEach(function (x) { x.classList.toggle('on', +x.getAttribute('data-lvk') === i); });
      $$('[data-theme-k]', mask).forEach(function (x) { x.classList.remove('on'); });
    }
    var rangeEl = $('#lvRange', mask);
    rangeEl.setAttribute('aria-valuetext', lvIdx >= 0 ? (themeOf(LIGHT_LEVELS[lvIdx]) || {}).name || '' : '自定义');
    rangeEl.addEventListener('input', function () { pickLevel(+this.value); });
    // 键盘：← → 原生微调；1-5 直选；弹窗打开时把焦点放在滑杆上（鼠标点开时不会出现焦点环）
    rangeEl.addEventListener('keydown', function (e) {
      if (/^[1-5]$/.test(e.key)) { e.preventDefault(); pickLevel(+e.key - 1); }
      else if (e.key === 'Home') { e.preventDefault(); pickLevel(0); }
      else if (e.key === 'End') { e.preventDefault(); pickLevel(LIGHT_LEVELS.length - 1); }
    });
    setTimeout(function () { try { rangeEl.focus({ preventScroll: true }); } catch (e) { rangeEl.focus(); } }, 30);
    $$('.lv-tick', mask).forEach(function (x) {
      x.addEventListener('click', function () { pickLevel(+x.getAttribute('data-lvk')); });
    });
    $$('[data-theme-k]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-theme-k');
        var applied = applyTheme(k, true);
        var nm = (themeOf(k) || {}).name || k;
        toast('已切换为「' + nm + '」' + (k === 'auto' && applied === 'night' ? '（系统当前是深色，实际用夜间）' : ''));
        $$('[data-theme-k]', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        $$('.lv-tick', mask).forEach(function (x) { x.classList.remove('on'); });
        $('#lvNow', mask).textContent = '当前：' + nm;
      });
    });
    function saveNight() {
      var a = $('#ntFrom', mask).value, z = $('#ntTo', mask).value;
      if (hm(a) < 0 || hm(z) < 0) { toast('时间格式不对', 'err'); return; }
      try { localStorage.setItem(NIGHT_KEY, a + '-' + z); } catch (e) { /* 存不下 */ }
      if (themePref() === 'time') applyTheme('time', false);
      toast('夜间时段已设为 ' + a + ' 至 ' + z);
    }
    $('#ntFrom', mask).addEventListener('change', saveNight);
    $('#ntTo', mask).addEventListener('change', saveNight);
  }

  // E-8/E-9：月末处理入口（损益补齐 + 折旧计提）
  // v15：补齐清单改成可勾选、折旧按资产列出缺口月份、关账月提前拦截并说清原因
  function openMonthEnd() {
    var m = ST.month;
    var gap = FB.pnlGap(m);
    var links = FB.pnlLinkStatus(m);
    var unlinked = links.filter(function (x) { return !x.linked; });
    var closed = FB.isClosed(m);
    var pend = FB.depreciationPending(m);
    var pendMonths = pend.reduce(function (s, p) { return s + p.pending; }, 0);
    var pendAmt = pend.reduce(function (s, p) { return s + p.amount; }, 0);
    var doneThisMonth = (FB.db.records.asset || []).filter(function (r) {
      return r.source === 'depreciation' && r.depMonth === m && r.status !== '已作废';
    });
    var doneAmt = doneThisMonth.reduce(function (s, r) { return s + (+r.dep || 0); }, 0);

    var closedHint = closed
      ? '<div class="me-warn">本月已关账：计提与补挂都会被拦截。要改请先到「月结与期初余额」取消关账。</div>'
      : '';

    var rows = unlinked.slice(0, 80).map(function (x) {
      return '<label class="me-row"><input type="checkbox" class="me-chk" value="' + esc(x.mod + ':' + x.id) + '" checked>' +
        '<span class="me-mod ' + (x.mod === 'income' ? 'in' : 'out') + '">' + (x.mod === 'income' ? '收' : '费') + '</span>' +
        '<span class="me-title">' + esc(x.title || '（无摘要）') + '</span>' +
        '<span class="me-amt num">' + moneyFmt(x.amount) + '</span></label>';
    }).join('');
    var listHTML = unlinked.length
      ? '<div class="me-list">' + rows + (unlinked.length > 80 ? '<p class="me-hint">只列出前 80 笔，其余用「全部补齐」。</p>' : '') + '</div>'
      : '<p class="me-hint">本月收入费用都有落点了，没有待补齐的单据。</p>';

    var depRows = pend.map(function (p) {
      return '<div class="me-row"><span class="me-mod dep">提</span><span class="me-title">' + esc(p.title || '（未命名资产）') + '</span>' +
        '<span class="me-gap">缺 ' + p.pending + ' 个月' +
        (p.pending > 1 ? '（' + esc(p.months[0]) + ' ~ ' + esc(p.months[p.months.length - 1]) + '）' : '') + '</span>' +
        '<span class="me-amt num">' + moneyFmt(p.amount) + '</span></div>';
    }).join('');

    var body =
      '<p class="modal-text">两件事：把本月<b>没联动资金/往来</b>的收入费用补上落点（E-8），按直线法<b>计提折旧</b>（E-9）。都是可选操作，随时能撤销。</p>' +
      closedHint +
      '<div class="me-block">' +
      '<div class="me-head"><b>一、损益补齐</b><span class="me-badge' + (Math.abs(gap) > 0.005 ? ' warn' : ' ok') + '">当前平衡差额 ' + moneyFmt(gap) + '</span></div>' +
      '<p class="me-hint">未补齐 ' + unlinked.length + ' / ' + links.length + ' 笔。勾选后补齐：按实际收付生成资金流水，或挂应收/应付往来。</p>' +
      listHTML +
      (unlinked.length ? '<div class="me-actions">' +
        '<button class="btn ghost sm" id="meSelFund">补齐选中 · 资金</button>' +
        '<button class="btn ghost sm" id="meSelArap">补齐选中 · 往来</button>' +
        '<button class="btn ghost sm" id="meAllFund">全部补齐 · 资金</button>' +
        '<button class="btn ghost sm" id="meAllArap">全部补齐 · 往来</button>' +
        '<button class="btn link sm" id="meSelAll" type="button">全选/取消</button>' +
        '</div>' : '') +
      '<p class="me-warn">提示：演示账套或已手工录过资金流水的单据，按「往来」补齐会再挂一笔应收/应付、让差额扩大而非收敛；' +
      '这类单据按「资金」补齐只打联动标记。拿不准就点下面这个按钮，逐笔看建议（v198）。</p>' +
      '<div class="me-actions"><button class="btn ghost sm" id="meGuide">看差额是哪几笔</button></div></div>' +

      '<div class="me-block">' +
      '<div class="me-head"><b>二、折旧计提</b><span class="me-badge' + (pend.length ? '' : ' ok') + '">' +
        (pend.length ? '待提 ' + pend.length + ' 台 · 缺 ' + pendMonths + ' 个月 · 约 ' + moneyFmt(pendAmt) : '本月已提清') + '</span></div>' +
      '<p class="me-hint">直线法：原值 ÷ 折旧年限 ÷ 12。当月增加的资产下月起提，处置当月照提、次月停提；已提满自动停。计提记录进固定资产模块，按「费用归属」进利润表，同步进资产负债表累计折旧；折旧非付现，不生成资金流水。</p>' +
      (depRows ? '<div class="me-list">' + depRows + '</div>' : '') +
      '<p class="me-hint">本月已提 ' + doneThisMonth.length + ' 条 · ' + moneyFmt(doneAmt) + '。点「计提」会把历史漏提的月份一并补齐。</p>' +
      '<div class="me-actions"><button class="btn ghost sm" id="meDep"' + (pend.length ? '' : ' disabled') + '>计提 ' + U.mLabel(m) + ' 折旧</button>' +
      '<button class="btn ghost sm" id="meDepUndo"' + (doneThisMonth.length ? '' : ' disabled') + '>撤销本次计提</button></div></div>' +

      '<div class="me-block"><div class="me-head"><b>最近操作</b></div><div id="meUndo" class="me-undo">' +
      (FB.canUndo() ? esc(FB.undoLabel()) : '暂无可撤销操作') + '</div>' +
      '<button class="btn ghost sm" id="meUndoBtn"' + (FB.canUndo() ? '' : ' disabled') + '>撤销上一步</button></div>';

    var mask = modal({
      eyebrow: '月末处理', title: '月末处理 · ' + U.mLabel(m),
      sub: 'v15：补齐可勾选、折旧补提漏月、关账月提前拦截。两步都是可选、可撤销。',
      body: body, footer: '<button class="btn primary" data-close>完成</button>'
    });

    function refresh() {
      closeModal(mask);
      FB.reload();
      openMonthEnd();
    }
    function checkedIds() {
      return $$('.me-chk', mask).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    }
    function selLink(mode) {
      var ids = checkedIds();
      if (!ids.length) { toast('先勾选要补齐的单据', 'warn'); return; }
      if (closed) { toast('本月已关账，先取消关账再补齐', 'warn'); return; }
      var res = FB.linkPnlMany(m, mode, ids);
      toast('补齐 ' + res.done + ' 笔' + (res.skipped ? '，跳过 ' + res.skipped + ' 笔' : '') +
        ' · 差额 ' + moneyFmt(FB.pnlGap(m)), res.done ? 'ok' : 'warn');
      refresh();
    }
    function allLink(mode) {
      if (!unlinked.length) { toast('本月没有待补齐的收入费用', 'warn'); return; }
      if (closed) { toast('本月已关账，先取消关账再补齐', 'warn'); return; }
      var res = FB.linkPnlAll(m, mode);
      toast('补齐 ' + res.done + ' 笔' + (res.skipped ? '，跳过 ' + res.skipped + ' 笔' : '') +
        ' · 差额 ' + moneyFmt(res.gapBefore) + ' → ' + moneyFmt(res.gapAfter), 'ok');
      refresh();
    }
    if ($('#meGuide', mask)) $('#meGuide', mask).addEventListener('click', function () {
      closeModal(mask);
      openGapGuide(m);
    });
    if ($('#meSelFund', mask)) $('#meSelFund', mask).addEventListener('click', function () { selLink('fund'); });
    if ($('#meSelArap', mask)) $('#meSelArap', mask).addEventListener('click', function () { selLink('arap'); });
    if ($('#meAllFund', mask)) $('#meAllFund', mask).addEventListener('click', function () { allLink('fund'); });
    if ($('#meAllArap', mask)) $('#meAllArap', mask).addEventListener('click', function () { allLink('arap'); });
    if ($('#meSelAll', mask)) $('#meSelAll', mask).addEventListener('click', function () {
      var all = $$('.me-chk', mask);
      var on = all.some(function (c) { return !c.checked; });
      all.forEach(function (c) { c.checked = on; });
    });
    function runDep() {
      var res = FB.runDepreciation(m);
      if (res.blocked === 'closed') { toast('本月已关账，先取消关账再计提', 'warn'); return; }
      if (!res.total) { toast('没有可计提的折旧（已提满、未到起提月或资产已停用/处置）', 'warn'); return; }
      toast('已计提 ' + res.total + ' 条，合计 ' + moneyFmt(res.amount) +
        (res.backfilled ? '（含补提往月 ' + res.backfilled + ' 个月）' : '') +
        (res.closedSkipped ? '，' + res.closedSkipped + ' 个月已关账被跳过' : ''), 'ok', {
        action: '撤销',
        onAction: function () {
          var u = FB.undoDepreciation(m);
          toast(u ? '已撤销 ' + u.removed + ' 条计提记录' : '本月没有可撤销的计提', u ? 'ok' : 'warn');
          if (u) refresh();
        }
      });
      refresh();
    }
    // v16：补提量大的时候先确认 —— 演示账套一点就是 500+ 条记录，容易误触
    function askDep() {
      if (closed) { toast('本月已关账，先取消关账再计提', 'warn'); return; }
      if (pendMonths <= 50) { runDep(); return; }
      var m2 = modal({
        eyebrow: '折旧计提确认', title: '一次补提 ' + pendMonths + ' 个月',
        sub: '按直线法逐月补记，记录进固定资产模块',
        body: '<p class="modal-text">涉及 <b>' + pend.length + '</b> 台资产、<b>' + pendMonths + '</b> 个月，预计计提 <b>' + moneyFmt(pendAmt) + '</b>，将生成 <b>' + pendMonths + '</b> 条折旧记录。</p>' +
          '<p class="me-hint">计提完会留一条带「撤销」的提示，误点也能整批撤回。</p>',
        footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="depOk">确认计提</button>'
      });
      $('#depOk', m2).addEventListener('click', function () { closeModal(m2); runDep(); });
    }
    $('#meDep', mask).addEventListener('click', askDep);
    $('#meDepUndo', mask).addEventListener('click', function () {
      var res = FB.undoDepreciation(m);
      toast(res ? '已撤销 ' + res.removed + ' 条计提记录' : '本月没有可撤销的计提', res ? 'ok' : 'warn');
      refresh();
    });
    $('#meUndoBtn', mask).addEventListener('click', function () {
      var e = FB.undo();
      toast(e ? (e.skipped ? e.label : '已撤销：' + (e.label || e.type)) : '没有可撤销的操作', e && !e.skipped ? 'ok' : 'warn');
      if (e) refresh();
    });
  }

  /* ---------------- 资产卡片 / 处置（v16） ----------------
     以前资产只能看表格里几列数字，看不到「这台设备已经提了多少、还剩几个月、净值多少」，
     卖掉也只能手改状态。资产卡片把这几个数算给你看，处置直接生成损益。 */
  function openAssetCard(id) {
    var a = (FB.records('asset') || []).filter(function (r) { return r.id === id; })[0];
    if (!a) { toast('找不到这台资产', 'warn'); return; }
    var isDepRec = a.source === 'depreciation';
    var orig = +a.original || 0;
    var acc = isDepRec ? (+a.dep || 0) : FB.assetAccum(id, ST.month);
    var plan = FB.depreciationPlan(id, ST.month);
    var life = +a.life || 0;
    var monthly = plan ? plan.monthly : (life && orig ? orig / life / 12 : 0);
    var start = FB.depStartMonth(a);
    var em = start && start <= ST.month
      ? (parseInt(ST.month.slice(0, 4), 10) * 12 + parseInt(ST.month.slice(5, 7), 10)) -
        (parseInt(start.slice(0, 4), 10) * 12 + parseInt(start.slice(5, 7), 10)) + 1
      : 0;
    var remain = life ? Math.max(0, Math.round(life * 12) - em) : 0;
    var state = a.assetState || '正常';
    var hist = (FB.records('asset') || []).filter(function (r) {
      return r.source === 'depreciation' && r.assetId === id;
    }).sort(function (x, y) { return String(x.depMonth || '').localeCompare(String(y.depMonth || '')); }).slice(-12);
    var histRows = hist.length ? hist.map(function (r) {
      return '<tr><td>' + esc(U.mLabel(r.depMonth)) + '</td><td class="num">' + moneyFmt(r.dep) + '</td></tr>';
    }).join('') : '<tr><td colspan="2" class="empty-cell">还没有计提记录</td></tr>';
    var body =
      (isDepRec
        ? '<p class="me-warn">这条是<b>折旧计提记录</b>，不是资产台账行：它只有累计折旧、没有原值，所以算不出净值，也不能处置。要管这台设备，请在「固定资产」里找到它的台账行（带原值的那条）。</p>'
        : (orig > 0 ? '' : '<p class="me-warn">这台资产没有填「原值」，所以算不出折旧与净值。点下面「补录原值」把它补上。</p>')) +
      '<div class="rpt-cash rpt-cash-3">' +
      '<div><span>原值</span><b>' + moneyFmt(orig) + '</b></div>' +
      '<div><span>累计折旧</span><b>' + moneyFmt(acc) + '</b></div>' +
      '<div><span>净值</span><b>' + (isDepRec ? '—' : moneyFmt(orig - acc)) + '</b></div></div>' +
      '<div class="rpt-cash rpt-cash-3">' +
      '<div><span>月折旧</span><b>' + (isDepRec ? '—' : moneyFmt(monthly)) + '</b></div>' +
      '<div><span>剩余月数</span><b>' + (isDepRec || !life ? '—' : remain + ' 个月') + '</b></div>' +
      '<div><span>状态</span><b>' + esc(state) + (a.disposedAt ? ' · ' + esc(a.disposedAt) : '') + '</b></div></div>' +
      '<p class="me-hint">' + esc(a.assetName || a.title || '资产') + ' · ' + esc(a.category || '未分类') +
      (life ? ' · 折旧年限 ' + life + ' 年' : '') +
      (start && !isDepRec ? ' · 起提 ' + esc(U.mLabel(start)) : '') +
      (isDepRec ? '；计提记录本身不参与台账统计，只累计折旧。' : '；处置当月照提、次月起停提。') + '</p>' +
      '<div class="me-head"><b>最近计提</b><span class="me-badge">最多 12 条</span></div>' +
      '<div class="me-list"><table class="mini"><tbody>' + histRows + '</tbody></table></div>';
    var canDispose = state !== '已处置' && orig > 0 && !isDepRec;
    var mask = modal({
      eyebrow: '资产卡片', title: a.assetName || a.title || '资产',
      sub: isDepRec ? '折旧计提记录 · 只累计折旧，不占资产原值' : '原值 / 累计折旧 / 净值 / 剩余月数一次看清',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (!isDepRec && orig <= 0 ? '<button class="btn primary" id="acFill">补录原值</button>' : '') +
        (state === '已处置' && !isDepRec ? '<button class="btn ghost" id="acUndo">撤销处置</button>'
          : (canDispose ? '<button class="btn primary" id="acDispose">处置这台资产</button>' : ''))
    });
    if (!isDepRec && orig <= 0) {
      $('#acFill', mask).addEventListener('click', function () { closeModal(mask); openRecord(id); });
    } else if (canDispose) {
      $('#acDispose', mask).addEventListener('click', function () { closeModal(mask); openDispose(id); });
    } else if (state === '已处置') {
      $('#acUndo', mask).addEventListener('click', function () {
        var res = FB.undispose(id);
        closeModal(mask);
        toast(res ? '已撤销处置，资产恢复计提' : '没有找到处置记录', res ? 'ok' : 'warn');
        FB.reload(); render();
      });
    }
  }

  function openDispose(id) {
    var a = (FB.records('asset') || []).filter(function (r) { return r.id === id; })[0];
    if (!a) { toast('找不到这台资产', 'warn'); return; }
    var orig = +a.original || 0;
    var defDate = ST.month + '-28';
    var acc0 = FB.assetAccum(id, ST.month);
    var net0 = Math.max(0, FB.round2(orig - acc0));
    var body =
      '<p class="modal-text">处置会做三件事：把原值和累计折旧按负数冲回资产负债表、按「处置收入 − 清理费用 − 账面净值」算出处置损益、把资产标为已处置并停提。</p>' +
      '<div class="form-grid">' +
      '<div class="field"><label for="dpDate">处置日期</label><input class="inp" id="dpDate" type="date" value="' + esc(defDate) + '"><span class="fhint">当月照提折旧，次月起停提</span></div>' +
      '<div class="field"><label for="dpIncome">处置收入</label><input class="inp num" id="dpIncome" value="0" inputmode="decimal"><span class="fhint">卖掉收到的钱（含税或不含税按你的口径填一致）</span></div>' +
      '<div class="field"><label for="dpFee">清理费用</label><input class="inp num" id="dpFee" value="0" inputmode="decimal"><span class="fhint">拆运费、手续费等</span></div>' +
      '<div class="field"><label for="dpRemark">备注</label><input class="inp" id="dpRemark" placeholder="例如：卖给某某、报废"><span class="fhint">可留空</span></div>' +
      '</div>' +
      '<p class="me-hint">按 ' + esc(U.mLabel(ST.month)) + ' 估算：账面净值 <b>' + moneyFmt(net0) + '</b>，处置损益 = 处置收入 − 清理费用 − ' + moneyFmt(net0) + '。实际按处置日所在月重算。</p>';
    var mask = modal({
      eyebrow: '资产处置', title: '处置 · ' + FB.assetLabel(a),
      sub: '生成处置损益并停提折旧，可在资产卡片里撤销',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="dpOk">确认处置</button>'
    });
    $('#dpOk', mask).addEventListener('click', function () {
      var res = FB.disposeAsset(id, {
        date: $('#dpDate', mask).value,
        income: parseFloat($('#dpIncome', mask).value) || 0,
        fee: parseFloat($('#dpFee', mask).value) || 0,
        remark: $('#dpRemark', mask).value
      });
      if (res.error) { toast(res.error, 'warn'); return; }
      closeModal(mask);
      toast('已处置：净值 ' + moneyFmt(res.net) + '，' +
        (res.gain >= 0 ? '处置利得 ' : '处置损失 ') + moneyFmt(Math.abs(res.gain)) +
        '（进营业外' + (res.gain >= 0 ? '收入' : '支出') + '）', 'ok');
      FB.reload(); render();
    });
  }
