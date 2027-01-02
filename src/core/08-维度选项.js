  /* ---------- 字段 ---------- */
  function fields(k) { return db.fields[k] || []; }
  function visibleFields(k) { return fields(k).filter(function (f) { return f.show; }); }

  function addField(k, f) {
    var key = 'f_' + Date.now().toString(36);
    f.k = key;
    f.custom = true;
    f.show = 1;
    db.fields[k].push(f);
    save();
    return f;
  }
  function updateField(k, key, patch) {
    db.fields[k] = (db.fields[k] || []).map(function (f) {
      return f.k === key ? Object.assign({}, f, patch) : f;
    });
    save();
  }
  function removeField(k, key) {
    db.fields[k] = (db.fields[k] || []).filter(function (f) { return f.k !== key; });
    (db.records[k] || []).forEach(function (r) { delete r[key]; });
    save();
  }
  function moveField(k, key, dir) {
    var arr = db.fields[k], i = arr.findIndex(function (f) { return f.k === key; });
    if (i < 0) return;
    var j = i + dir;
    if (j < 0 || j >= arr.length) return;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    save();
  }

  /* ---------- 维度选项 ---------- */
  function dims(k) { return db.dims[k] || []; }
  function addDim(k, v) {
    v = (v || '').trim();
    if (!v) return false;
    db.dims[k] = db.dims[k] || [];
    if (db.dims[k].indexOf(v) >= 0) return false;
    db.dims[k].push(v); save(); return true;
  }
  function removeDim(k, v) {
    db.dims[k] = (db.dims[k] || []).filter(function (x) { return x !== v; });
    save();
  }
  function fieldOptions(k, key) {
    var f = (db.fields[k] || []).filter(function (x) { return x.k === key; })[0];
    if (f && f.options && f.options.length) return f.options;
    if (key === 'dim' || key === 'status' || key === 'direction') return key === 'status' ? Object.keys(STATUS) : dims(k);
    return [];
  }

  /* ---------- 设置 ---------- */
  function setSettings(patch, soft) {
    db.settings = Object.assign({}, db.settings, patch);
    // v29：soft=true 用于「记住上次看的模块/月份」这类高频、无信息量的设置项。
    // 以前统一 save(true)，导致每次切模块都要同步重写全部分片（实测占 go() 一半耗时）。
    if (soft) { save(false, { soft: true }); return; }   // 走 260ms 防抖，且不让月份索引失效
    save(true);   // 设置项（含自动保存开关）本身必须立即落盘
  }
  function setNavName(k, v) {
    db.settings.nav = db.settings.nav || {};
    db.settings.nav[k] = v;
    save();
  }
  // ---------- v15：模块开关 ----------
  // 关闭一个模块只影响「入口与展示」（侧栏、总览流程卡、快捷跳转），
  // 已有数据全部保留、报表照常按数据计算 —— 否则关掉收入模块会让利润表凭空少一块。
  function disabledModules() {
    var off = (db.settings && db.settings.modulesOff) || [];
    return off.filter(function (k) { return !!MODMAP[k] && k !== 'overview'; });
  }
  /* ---------- v57：两种模式 ----------
     基本模式 = 一个人做全盘：日常收付、工资、发票、税、固定资产、报表，十个模块 + 常用工具。
     完整模式 = 现在的样子（15 个模块 + 全部工具）。
     模式只挡「入口」，不删数据、不改报表口径：切回完整模式，原来的模块开关原样还在。
     v226：基本模式侧栏顶部多一组「日常五个入口」（对账单导入 / 费用单 / 工资 / 税单 / 资金流水），
     工资模块（payroll）进基本模式白名单 —— 一人财务发工资不再要切完整模式。 */
  var MODE_SPEC = {
    basic: {
      name: '基本模式',
      sub: '一个人做账：五个日常入口 + 票税报表，够用就好',
      mods: ['income', 'receivable', 'collect', 'payable', 'expense', 'fund', 'tax', 'invoice', 'asset', 'payroll'],
      tools: ['stmtIn', 'n:expense', 'n:payroll', 'n:tax', 'n:fund', 'todo', 'reports', 'digest', 'reconcile', 'monthReview', 'wizard', 'monthEnd', 'closing', 'adjust', 'coa', 'aux', 'vatreturn', 'cashfc', 'search', 'parties', 'partyCredit', 'roleGuides', 'batchImport', 'audit', 'books', 'accessMgr', 'masterData', 'initBook', 'modules', 'budgetSet', 'theme', 'backup', 'guide'],
      btns: ['netpos', 'shareholder']
    },
    full: {
      name: '完整模式',
      sub: '全部模块与高级工具',
      mods: null, tools: null, btns: []
    }
  };
  function mode() {
    var m = db && db.settings && db.settings.mode;
    return m === 'basic' ? 'basic' : 'full';
  }
  function modeSpec() { return MODE_SPEC[mode()]; }
  function modeInfo() {
    var sp = modeSpec();
    return {
      mode: mode(), name: sp.name, sub: sp.sub,
      mods: sp.mods ? sp.mods.slice() : mods().map(function (m) { return m.k; }),
      tools: sp.tools ? sp.tools.slice() : null,
      hiddenMods: sp.mods ? mods().map(function (m) { return m.k; }).filter(function (k) { return sp.mods.indexOf(k) < 0; }) : []
    };
  }
  function setMode(k) {
    if (!MODE_SPEC[k]) return false;
    if (!db.settings) db.settings = {};
    if (mode() === k) return true;
    db.settings.mode = k;
    logAudit('modeSwitch', k, null, { mods: MODE_SPEC[k].mods ? MODE_SPEC[k].mods.length : 'all' });
    save(true);
    return true;
  }
  function toolEnabled(k) {
    var sp = modeSpec();
    return !sp.tools || sp.tools.indexOf(k) >= 0;
  }
  function btnEnabled(k) {
    return modeSpec().btns.indexOf(k) < 0;
  }

  function moduleEnabled(k) {
    if (k === 'overview') return true;
    var sp = modeSpec();
    if (sp.mods && sp.mods.indexOf(k) < 0) return false;
    return disabledModules().indexOf(k) < 0;
  }
  /* v232：模块进不去到底为什么 —— 'mode'＝当前模式本来就没有（要完整模式才有）；
     'switch'＝当前模式本来有，但用户在「模块管理」里自己关掉了。 */
  function moduleOffReason(k) {
    if (k === 'overview' || moduleEnabled(k)) return '';
    var sp = modeSpec();
    if (sp.mods && sp.mods.indexOf(k) < 0) return 'mode';
    if (disabledModules().indexOf(k) >= 0) return 'switch';
    return 'mode';
  }
  function setModuleEnabled(k, on) {
    if (!MODMAP[k] || k === 'overview') return false;
    var off = disabledModules().slice();
    var i = off.indexOf(k);
    if (on && i >= 0) off.splice(i, 1);
    if (!on && i < 0) off.push(k);
    if (!db.settings) db.settings = {};
    db.settings.modulesOff = off;
    logAudit('moduleToggle', k, null, { on: !!on });
    save(true);
    return true;
  }
  function enabledModules() {
    return mods().filter(function (m) { return moduleEnabled(m.k); });
  }
  // v16：模块预设。小公司不想一上来面对 15 个模块，按业务形态一键配。
  var MODULE_PRESETS = [
    { k: 'small', name: '小账套', sub: '收入 + 支出 + 资金', mods: ['income', 'expense', 'fund'] },
    { k: 'trade', name: '贸易 / 商贸', sub: '应收应付、开票、回款', mods: ['income', 'receivable', 'collect', 'payable', 'invoice', 'expense', 'fund'] },
    { k: 'mfg', name: '制造 / 全流程', sub: '含成本、预算、固定资产', mods: ['income', 'receivable', 'collect', 'payable', 'expense', 'fund', 'cost', 'budget', 'asset', 'payroll', 'tax'] },
    { k: 'all', name: '全部打开', sub: '15 个模块全显示', mods: null },
    { k: 'none', name: '全部关闭', sub: '只留总览', mods: [] }
  ];
  function applyModulePreset(key) {
    var p = MODULE_PRESETS.filter(function (x) { return x.k === key; })[0];
    if (!p) return null;
    var keep = p.mods || mods().map(function (m) { return m.k; });
    var off = mods().filter(function (m) { return keep.indexOf(m.k) < 0; }).map(function (m) { return m.k; });
    if (!db.settings) db.settings = {};
    db.settings.modulesOff = off;
    logAudit('modulePreset', key, null, { on: keep.length, off: off.length });
    save(true);
    return { key: key, on: keep.length, off: off.length };
  }

  function navList() {
    return db.navOrder.filter(moduleEnabled).map(function (k) { return { k: k, name: moduleName(k), badge: MODMAP[k].badge }; });
  }

  /* ---------- v20：侧栏分组 / 折叠 / 待办计数 ---------- */
  // 模块分组：顺序即业务流顺序（先收支往来，再资金、成本、财税，最后计划）
  /* v100：侧栏按「钱发生的那一刻」重排 —— 不是删模块，是把 16 个模块收进 5 个日常入口。
     模块 key 一个都没动（它是数据存储单位，动它等于所有账套、勾稽、测试全重来），
     改的只是它们「挂在哪一句话下面」。小白看到的顺序就是：收钱 → 付钱 → 花钱 → 看钱 → 票税。 */
  var NAV_GROUPS = [
    { k: 'in', name: '收入与对账', mods: ['income', 'receivable', 'collect'] },
    { k: 'pur', name: '采购与付款', mods: ['payable'] },
    { k: 'exp', name: '费用与报销', mods: ['expense'] },
    { k: 'cash', name: '资金流水', mods: ['fund', 'forecast', 'bankrec'] },
    { k: 'tax', name: '税务与开票', mods: ['tax', 'invoice', 'verify'] },
    { k: 'more', name: '成本与计划', mods: ['cost', 'payroll', 'asset', 'budget'] }
  ];
  /* v246：基本模式侧栏去重 —— 「日常五个入口」已经覆盖了费用 / 工资 / 税 / 资金四个模块，
     侧栏下面就不再重复列这四个模块（以前 expense / payroll / tax / fund 各出现两次，
     名字还不一样：费用单 vs 费用报销）。剩下的 6 个模块并成 2 组：
     - 往来与对账：收入管理 / 应收账款 / 应收催收 / 应付账款
     - 票据与固定：发票管理 / 固定资产
     被省掉的四个模块仍在 MODMAP 和模块管理里（key 一个没动），完整模式照旧 6 组。 */
  var NAV_GROUPS_BASIC = [
    { k: 'party', name: '往来与对账', mods: ['income', 'receivable', 'collect', 'payable'] },
    { k: 'bills', name: '票据与固定', mods: ['invoice', 'asset'] }
  ];
  function navGroupDefs() { return mode() === 'basic' ? NAV_GROUPS_BASIC : NAV_GROUPS; }
  // 工具项：标签与徽标集中在这里，侧栏与命令面板共用同一份数据
  var NAV_TOOLS = [
    /* v226：一人财务的五个日常入口 —— 只在基本模式出现，放在侧栏最上面。
       k 本身就是 data-act：stmtIn 直接开对账单导入弹窗（弹窗里能切应收/应付），
       n:xxx 是「跳到某个模块」的通用写法（n:expense / n:payroll / n:tax / n:fund）。 */
    { k: 'stmtIn', label: '对账单导入', badge: '单', group: 'daily', only: 'basic' },
    { k: 'n:expense', label: '费用单', badge: '费', group: 'daily', only: 'basic' },
    { k: 'n:payroll', label: '工资', badge: '薪', group: 'daily', only: 'basic' },
    { k: 'n:tax', label: '税单', badge: '税', group: 'daily', only: 'basic' },
    { k: 'n:fund', label: '资金流水', badge: '资', group: 'daily', only: 'basic' },
    { k: 'todo', label: '今日待办', badge: '办', group: 'rpt' },
    { k: 'reports', label: '三大财务报表', badge: '表', group: 'rpt' },
    { k: 'reconcile', label: '数据勾稽校验', badge: '稽', group: 'rpt' },
    { k: 'monthReview', label: '月度复盘', badge: '复', group: 'rpt' },
    { k: 'wizard', label: '月结向导', badge: '导', group: 'rpt' },
    { k: 'monthEnd', label: '月末处理', badge: '末', group: 'rpt' },
    { k: 'closing', label: '月结与期初余额', badge: '结', group: 'rpt' },
    // v225：调整凭证原来藏在「看凭证」弹窗底部，一人财务找不到入口。
    // 单独挂一个工具项：按月筛选 + 模板一键新建 + 能改能删。
    { k: 'adjust', label: '调整凭证', badge: '调', group: 'rpt' },
    /* v265：v256/v264 的新能力补上侧栏入口 —— 科目表原来只藏在「调整凭证」弹窗底部，
       辅助核算 / 增值税申报表 根本没有界面入口（函数都在、导航里找不到）。 */
    { k: 'coa', label: '科目表', badge: '科', group: 'rpt' },
    { k: 'aux', label: '辅助核算', badge: '辅', group: 'rpt' },
    { k: 'vatreturn', label: '增值税申报表', badge: '申', group: 'rpt' },
    /* v291：准则适用性 / 纳税调整 / 报表附注 / 前期差错 / 附加税费 */
    { k: 'accounting', label: '会计合规', badge: '合', group: 'rpt' },
    /* v292：5 类档案的健康状况一个入口看完（科目表/往来单位/部门/账户/维度） */
    { k: 'healthCheck', label: '档案健康检查', badge: '健', group: 'rpt' },
    /* v292 档案优化套件：维度档案 / 关账封存 / 固定分录模板 / 多账套合并 */
    { k: 'dimArchive', label: '维度档案', badge: '值', group: 'rpt' },
    { k: 'closeCenter', label: '关账与封存中心', badge: '封', group: 'rpt' },
    { k: 'recurring', label: '固定分录模板', badge: '摊', group: 'rpt' },
    { k: 'consolidation', label: '多账套合并报表', badge: '并', group: 'rpt' },
    // v68：现金预测原来是隐藏模块，基本模式里根本点不进去 —— 而「这个月钱够不够花」
    // 恰恰是一人做账最想知道的一句话。改成工具入口，不占模块位。
    { k: 'cashfc', label: '现金预测', badge: '预', group: 'rpt' },
    // v116：「发给老板的一段话」—— 月报包是存档用的，微信里发的其实是几句话
    { k: 'digest', label: '发给老板的一段话', badge: '话', group: 'rpt' },
    { k: 'search', label: '全局搜索', badge: '搜', group: 'find' },
    { k: 'parties', label: '客户与供应商', badge: '户', group: 'find' },
    { k: 'partyCredit', label: '客户信用额度', badge: '额', group: 'find' },
    { k: 'roleGuides', label: '岗位手册', badge: '岗', group: 'find' },
    { k: 'batchImport', label: '收付款批量导入', badge: '批', group: 'find' },
    { k: 'audit', label: '操作日志与撤销', badge: '审', group: 'find' },
    /* v292 档案优化套件：闲置档案 / 审计轨迹分析 */
    { k: 'idleArchive', label: '档案闲置分析', badge: '闲', group: 'find' },
    { k: 'auditTrail', label: '审计轨迹分析', badge: '迹', group: 'find' },
    { k: 'books', label: '账套管理', badge: '套', group: 'set' },
    /* v293：权限与基础资料原本藏在「数据备份与恢复」和各个弹窗里，收成两个总控入口 */
    { k: 'accessMgr', label: '账套权限管理', badge: '权', group: 'set' },
    { k: 'masterData', label: '基础资料设置', badge: '设', group: 'set' },
    { k: 'unifiedImport', label: '基础资料批量导入', badge: '入', group: 'set' },
    { k: 'initBook', label: '初始化账套', badge: '建', group: 'set' },
    { k: 'modules', label: '模块开关', badge: '开', group: 'set' },
    { k: 'budgetSet', label: '预算与目标', badge: '标', group: 'set' },
    { k: 'theme', label: '外观配色', badge: '色', group: 'set' },
    { k: 'editBrand', label: '编辑导航与标题', badge: '文', group: 'set' },
    { k: 'backup', label: '数据备份与恢复', badge: '备', group: 'set' },
    { k: 'guide', label: '新手教程', badge: '教', group: 'set' },
    { k: 'shareholder', label: '经营总结 PPT', badge: '讲', group: 'set' }
  ];
  var TOOL_GROUPS = [
    { k: 'daily', name: '日常五个入口' },
    { k: 'rpt', name: '填报与核对' },
    { k: 'find', name: '查找与往来' },
    { k: 'set', name: '账套与设置' }
  ];
  // 默认展开：最常用的两组，其余收起——1366×768 下默认零滚动
  var NAV_DEFAULT_OPEN = { daily: 1, in: 1, cash: 1, rpt: 1, party: 1 };

  function navOpenMap() {
    if (!db || !db.settings) return {};
    if (!db.settings.navOpen) db.settings.navOpen = {};
    return db.settings.navOpen;
  }
  function isNavOpen(gk) {
    var st = navOpenMap();
    if (st[gk] === undefined) return !!NAV_DEFAULT_OPEN[gk];
    return !!st[gk];
  }
  function setNavOpen(gk, open) {
    var st = navOpenMap();
    st[gk] = !!open;
    save(true);
    return !!open;
  }
  function toggleNavGroup(gk) { return setNavOpen(gk, !isNavOpen(gk)); }
  function navOpenAll(open) {
    var st = navOpenMap();
    NAV_GROUPS.concat(NAV_GROUPS_BASIC, TOOL_GROUPS).forEach(function (g) { st[g.k] = !!open; });
    save(true);
    return !!open;
  }
  function navGroupOf(modKey) {
    var defs = navGroupDefs();
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].mods.indexOf(modKey) >= 0) return defs[i].k;
    }
    return null;
  }

  // 待办计数：侧栏徽标上的数字。带 60 秒缓存——勾稽要跑全表，不能每次渲染都算
  var navCountCache = { key: '', at: 0, val: null };
  /* v22：把侧栏那些散落的小红点收成一屏待办，每条都能点进去处理 */
  /* Q1（v23）：本月该录的客户/供应商录了吗？
     判定：还有未结清余额（含期初挂账），或上月有单据，但本月一条单据都没有。
     返回 [{kind, mod, party, why, lastDate, balance}]，按余额倒序。 */
  function monthCoverage(month) {
    month = month || latestMonth();
    var prev = mShift(month, -1);
    var out = [];
    ['receivable', 'payable'].forEach(function (kind) {
      var byParty = {};
      (db.records[kind] || []).forEach(function (r) {
        if (!live(r)) return;
        var p = partyOf(r);
        if (!p) return;
        var e = byParty[p] || (byParty[p] = { party: p, lastDate: '', inMonth: false, inPrev: false, balance: 0 });
        var m = String(r.date || '').slice(0, 7);
        if (m === month) e.inMonth = true;
        if (m === prev) e.inPrev = true;
        if (String(r.date || '') > e.lastDate) e.lastDate = String(r.date || '');
        e.balance = round2(e.balance + (+r.openAmt || 0));
      });
      Object.keys(byParty).forEach(function (p) {
        var e = byParty[p];
        if (e.inMonth) return;
        var why = '';
        if (e.balance > 0.005) why = '还有未结清余额';
        else if (e.inPrev) why = '上月有单，本月没有';
        if (!why) return;
        out.push({ kind: kind, mod: kind, party: p, why: why, lastDate: e.lastDate, balance: e.balance });
      });
    });
    out.sort(function (a, b) { return b.balance - a.balance; });
    return out;
  }

  function todoSummary(month) {
    month = month || latestMonth();
    var td = new Date().toISOString().slice(0, 10);
    var week = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    var out = [];
    function num(x) { return +x || 0; }
    // 1 逾期未收
    var over = (db.records.receivable || []).filter(function (r) {
      return r.status !== '已作废' && num(r.openAmt) > 0 && r.dueDate && String(r.dueDate).slice(0, 10) < td;
    });
    out.push({ k: 'arOverdue', mod: 'receivable', name: '逾期未收', count: over.length,
      amount: over.reduce(function (a, r) { return a + num(r.openAmt); }, 0),
      hint: '约定回款日已过、还没收到钱的客户' });
    // 2 应付即将到期
    var soon = (db.records.payable || []).filter(function (r) {
      return r.status !== '已作废' && num(r.openAmt) > 0 && r.dueDate &&
        String(r.dueDate).slice(0, 10) >= td && String(r.dueDate).slice(0, 10) <= week;
    });
    out.push({ k: 'apSoon', mod: 'payable', name: '7 天内到期应付', count: soon.length,
      amount: soon.reduce(function (a, r) { return a + num(r.openAmt); }, 0),
      hint: '要提前安排资金，别到期才想起来' });
    // 3 承诺回款已过（v52：改成跟 promiseList 同一口径 —— 只算「客户还欠着」的，且金额取未收额）
    var pr0 = promiseList(month);
    out.push({ k: 'promise', mod: 'collect', name: '承诺回款已过', count: pr0.broken,
      amount: pr0.brokenAmount,
      hint: pr0.broken ? ('最久一笔：' + pr0.list[0].party + ' 承诺 ' + pr0.list[0].promiseDate + '，过期 ' + pr0.list[0].days + ' 天') : '' });
    // 3b 该开口催了（v53）：逾期够久、却一次没催过，或老久没催
    var ch0 = chaseList(month);
    out.push({ k: 'chase', mod: 'collect', name: '该开口催的客户', count: ch0.count,
      amount: ch0.amount,
      hint: ch0.count ? ('最久一笔：' + ch0.list[0].party + '，' + ch0.list[0].why) : '' });
    // 3c 该付的供应商（v54）：欠着钱、逾期没付或快到期 —— 先付谁有先后
    var pw0 = payList(month);
    out.push({ k: 'pay', mod: 'payable', name: '该付的供应商', count: pw0.overdue + pw0.soon,
      amount: r2(pw0.overdueAmount + pw0.soonAmount),
      hint: pw0.list.length ? ('先付：' + pw0.list[0].party + '，' + pw0.list[0].why) : '' });
    // 4 待补损益
    var unl = pnlLinkStatus(month).filter(function (x) { return !x.linked; });
    out.push({ k: 'pnl', mod: 'income', name: month + ' 待补损益', count: unl.length,
      amount: unl.reduce(function (a, x) { return a + num(x.amount); }, 0),
      hint: '手工流水的收付没挂到收入/费用，权益会有差额' });
    // 5 待提折旧
    var pend = depreciationPending(month);
    out.push({ k: 'dep', mod: 'asset', name: month + ' 待提折旧', count: pend.length,
      amount: pend.reduce(function (a, p) { return a + num(p.amount); }, 0),
      hint: '有 ' + pend.reduce(function (a, p) { return a + (p.pending || 0); }, 0) + ' 个月的折旧还没提' });
    /* 6 待认证进项（v71 改写）
       原来只扫 verify 模块，而基本模式没有 verify —— v66 又按模块开关把它过滤掉，
       于是「进项票没认证」这件事在基本模式里彻底没人提：票躺在台账里不抵，钱多交。
       现在改成扫发票台账的「认证状态」+ verify 模块两条来源，挂在 invoice 模块上（基本模式可见）。 */
    var cert0 = certifyList(month);
    out.push({ k: 'certify', mod: moduleEnabled('invoice') ? 'invoice' : 'verify',
      name: '待认证进项', count: cert0.list.length, amount: cert0.pending,
      hint: cert0.list.length
        ? (cert0.expiring ? ('有 ' + cert0.expiring + ' 张快过 360 天认证期了，过期就白交税')
          : ('认证后本月最多能少交 ¥' + num(cert0.canSave)))
        : '认证了才能抵扣，过期就白交税' });
    // 7 勾稽不通过
    var rc;
    try { rc = reconcileCached(month); } catch (e) { rc = { failedCross: 0 }; }
    out.push({ k: 'recon', mod: 'reconcile', name: '勾稽不通过', count: rc.failedCross || 0, amount: 0,
      hint: '有数字对不上，点开看是哪一项' });
    // 8 本月未录往来单位（v23）
    var cov = monthCoverage(month);
    out.push({ k: 'coverage', mod: 'receivable', name: month + ' 未录的往来单位', count: cov.length,
      amount: cov.reduce(function (a, x) { return a + num(x.balance); }, 0),
      hint: cov.length ? ('本月一条单都没有：' + cov.slice(0, 2).map(function (x) { return x.party; }).join('、') + (cov.length > 2 ? ' 等' : '')) : '' });
    // 9 有收付没挂到单据（v47）—— 钱对不上单，应收应付和现金就会各说各的话
    var unc = unclaimedFlows(month, '');
    out.push({ k: 'claims', mod: 'fund', name: month + ' 有收付没挂到单据', count: unc.length,
      amount: unc.reduce(function (a, f) { return a + (+f.left || 0); }, 0),
      hint: unc.length ? ('最早一笔 ' + unc[0].date + '（' + (unc[0].title || '') + '）还没认到单上') : '' });
    // 10 已付、但账上没见着钱（v106/v108）—— 单清了、钱没动，老板最容易误读
    var pnf = paidNoFlow(month);
    out.push({ k: 'paidflow', mod: 'payable', name: month + ' 有单标了已付、钱没走流水', count: pnf.count,
      amount: pnf.total,
      hint: pnf.count ? ('最大一笔 ' + pnf.list[0].supplier + ' ' + money(pnf.list[0].unbanked) + '；对账单导入或手填已付的单会进这里') : '' });
    // 11 已收、但钱还没进账（v109）—— 与上面那条对称
    var rnf = recvNoFlow(month);
    out.push({ k: 'recvflow', mod: 'receivable', name: month + ' 有单标了已收、钱没进账', count: rnf.count,
      amount: rnf.total,
      hint: rnf.count ? ('最大一笔 ' + rnf.list[0].customer + ' ' + money(rnf.list[0].unbanked) + '；否则「本月收回来多少」会虚高') : '' });
    // v66：待办只列「当前模式里真的打得开」的项。原来「待认证进项」固定出现，
    // 但基本模式没有 verify 模块 → 点进去是空白页/回总览，用户以为坏了。
    return out.filter(function (x) {
      if (!(x.count > 0)) return false;
      if (MODMAP[x.mod]) return moduleEnabled(x.mod);     // 模块类：按模块开关判
      return toolEnabled(x.mod);                           // 工具类（如 reconcile）：按工具开关判
    });
  }

    function navCounts(month, opt) {
    opt = opt || {};
    month = month || (db && db.meta ? String(db.meta.dataEnd || '').slice(0, 7) : '') || latestMonth();
    var key = month + '|' + (db && db.updatedAt ? db.updatedAt : '') + '|' +
      ((db && db.settings && db.settings.modulesOff) ? db.settings.modulesOff.length : '');
    if (!opt.fresh && navCountCache.key === key && (Date.now() - navCountCache.at) < 60000) return navCountCache.val;
    var today = new Date().toISOString().slice(0, 10);
    var d7 = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
    var c = {};
    // 应收：逾期未收（约定回款日已过、仍有未收余额）
    c.receivable = records('receivable').filter(function (r) {
      return live(r) && (+r.openAmt || 0) > 0.005 && r.dueDate && String(r.dueDate).slice(0, 10) < today;
    }).length;
    // 应付：7 天内到期（含已逾期）
    c.payable = records('payable').filter(function (r) {
      return live(r) && (+r.openAmt || 0) > 0.005 && r.dueDate && String(r.dueDate).slice(0, 10) <= d7;
    }).length;
    // 催收：承诺回款日已过、单据未结
    c.collect = records('collect').filter(function (r) {
      return live(r) && r.status !== '已完成' && r.promiseDate && String(r.promiseDate).slice(0, 10) < today;
    }).length;
    // 承诺回款：承诺日过了、客户还欠着（v52 用同一套口径，侧栏和待办不会各说各话）
    try { c.promise = promiseList(month).broken; } catch (e) { c.promise = 0; }
    try { c.chase = chaseList(month).count; } catch (e) { c.chase = 0; }
    // 该付的供应商（v54）：逾期未付 + 快到期，按供应商聚合（与 18:00 该付名单同一口径）
    try { var pwn = payList(month); c.pay = pwn.overdue + pwn.soon; } catch (e) { c.pay = 0; }
    // 固定资产：本月待提折旧台数
    try { c.asset = depreciationPending(month).length; } catch (e) { c.asset = 0; }
    // 发票认证抵扣：有可抵扣税额但还没认证的发票
    // v22：部分认证也算「还没认完」，否则侧栏和待办的两个数字会打架
    c.verify = monthly('verify', month).filter(function (r) {
      return live(r) && (+r.deductible || 0) > 0.005 && (+r.verified || 0) < (+r.deductible || 0) - 0.005;
    }).length;
    // 资金：本月还没挂到单据上的收付笔数（v47）
    try { c.fund = unclaimedFlows(month, '').filter(function (f) { return (+f.left || 0) > 0.005; }).length; } catch (e) { c.fund = 0; }
    // 勾稽：失败项数（唯一用红色的一项）
    try { c.reconcile = reconcileCached(month).failedCross || 0; } catch (e) { c.reconcile = 0; }
    // 月末处理：未补损益笔数 + 待提折旧台数
    try {
      var gap = pnlLinkStatus(month).filter(function (x) { return !x.linked; }).length;
      c.monthEnd = gap + (c.asset || 0);
    } catch (e) { c.monthEnd = c.asset || 0; }
    navCountCache = { key: key, at: Date.now(), val: c };
    return c;
  }

  function navGroups(month) {
    var counts = navCounts(month);
    var out = [];
    navGroupDefs().forEach(function (g) {
      var items = g.mods.filter(moduleEnabled).map(function (k) {
        return { k: k, name: moduleName(k), badge: MODMAP[k].badge, count: counts[k] || 0 };
      });
      if (items.length) out.push({ k: g.k, name: g.name, items: items, open: isNavOpen(g.k), count: items.length });
    });
    return out;
  }
  function toolGroups(month) {
    var counts = navCounts(month);
    var out = [];
    TOOL_GROUPS.forEach(function (g) {
      var items = NAV_TOOLS.filter(function (t) {
        if (t.only && t.only !== mode()) return false;
        return t.group === g.k && toolEnabled(t.k);
      }).map(function (t) {
        return { k: t.k, label: t.label, badge: t.badge, count: counts[t.k] || 0 };
      });
      if (items.length) out.push({ k: g.k, name: g.name, items: items, open: isNavOpen(g.k), count: items.length });
    });
    return out;
  }
