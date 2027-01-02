/* ================= 32-账套权限管理与基础资料设置（v293）=================
   两个总控入口，把「藏在备份弹窗里的权限」和「散在各页的基础资料」收到一处：
   - openAccessMgr()：账套权限管理 —— 本机模式说明 / 云端成员 / 五档角色能力矩阵 /
     权限自查 / 一键直达成员与审计（真正写权限仍走服务端 role / member 接口）
   - openMasterData()：基础资料设置 —— 档案概览 / 税率档位 / 常用预设 /
     8 个基础资料维护入口直达。
   ============================================================ */
var FB = window.FB || {};
(function () {
  var modal = FB.modal, closeModal = FB.closeModal, toast = FB.toast;
  var esc = FB.esc || function (x) { return String(x == null ? '' : x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); };
  function e(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  var ROLE_NAME = { owner: '所有者', admin: '超级管理员', accountant: '会计', cashier: '出纳', viewer: '只读' };
  var ROLE_DESC = {
    owner: '账本主人，唯一能转让所有权、管全部成员与配置',
    admin: '管成员与角色模板、看审计，但不能转让所有权',
    accountant: '全模块记账与核对，默认可看审计',
    cashier: '默认只动资金流水，看不到利润、工资',
    viewer: '只读全账，不能改任何数据'
  };
  var MOD_NAME = (function () {
    var o = {};
    ((FB.MODULES || []).concat([{ k: 'overview', name: '财务总览' }])).forEach(function (m) { o[m.k] = m.name || m.k; });
    return o;
  })();
  function modText(arr) {
    if (arr === '*') return '全部模块';
    if (!Array.isArray(arr) || !arr.length) return '无';
    return arr.map(function (k) { return MOD_NAME[k] || k; }).join('、');
  }
  function capText(r) {
    var bits = [];
    bits.push(r.read ? '可读' : '不可读');
    bits.push(r.write ? '可写（' + modText(r.mods || r.writeMods) + '）' : '只读不可写');
    if (r.readMods) bits.push('可读模块（' + modText(r.readMods) + '）');
    if (r.audit) bits.push('可看审计');
    if (r.admin) bits.push('可管成员');
    if (r.owner) bits.push('所有者');
    return bits.join(' · ');
  }

  /* ── ① 账套权限管理 ── */
  function openAccessMgr() {
    var c = {};
    var on = false;
    try { c = FB.muCfg ? FB.muCfg() : {}; } catch (x) { c = {}; }
    try { on = FB.muLoggedIn ? FB.muLoggedIn() : false; } catch (x) { on = false; }
    var bound = on && !!c.bookId;
    var caps = c.caps || null;
    var role = c.role || '';
    var body =
      '<div class="suite-bar">' +
        '<span class="hc-badge ' + (bound ? 'ok' : 'warn') + '">' + (bound ? '云端账本已连接' : (on ? '已登录，未绑定账本' : '本机账套（未登录多人账本）')) + '</span>' +
        '<span class="suite-sp"></span>' +
        '<span class="suite-tip">账套权限在云端服务端按人实时校验</span>' +
      '</div>' +
      '<div class="suite-grid2">' +
        '<div class="suite-box"><div class="suite-tt">当前身份与能力</div>' +
          '<div id="amSelf" class="am-kv">' +
            '<div>角色：<b>' + e(role ? (ROLE_NAME[role] || role) : '（本机使用，不区分角色）') + '</b></div>' +
            '<div>能力：<b>' + e(caps ? capText(caps) : '本机单用户，整本账都可读写') + '</b></div>' +
            '<div>规则：所有权限都在服务端现算，改完立刻生效；客户端只按能力隐藏/禁用按钮。</div>' +
          '</div></div>' +
        '<div class="suite-box"><div class="suite-tt">权限自查（这一本现在谁在管）</div>' +
          '<div id="amCheck" class="am-list"></div></div>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">五档角色权限模板（服务端默认，所有者 / 超级管理员可改后四档）</div>' +
        '<div class="table-scroll"><table class="rpt"><thead><tr><th>角色</th><th>说明</th><th>可读 / 可写</th><th>审计</th><th>管成员</th></tr></thead><tbody>' +
        Object.keys(ROLE_NAME).map(function (k) {
          return '<tr><td><b>' + e(ROLE_NAME[k]) + '</b></td><td>' + e(ROLE_DESC[k]) + '</td>' +
            '<td>' + (k === 'owner' || k === 'admin' || k === 'accountant' ? '全部模块' :
              (k === 'cashier' ? '资金流水' : '全部模块只读')) + '</td>' +
            '<td>' + (k === 'cashier' || k === 'viewer' ? '—' : '✓') + '</td>' +
            '<td>' + (k === 'owner' || k === 'admin' ? '✓' : '—') + '</td></tr>';
        }).join('') +
        '</tbody></table></div>' +
        '<div class="field-hint">「所有者」只能转让、不能改权限；「超级管理员」能改别人角色和角色模板，但不能转让所有权。</div></div>' +
      '<div class="bk-sub">云端成员与角色模板（登录后加载）</div>' +
      '<div class="suite-grid2">' +
        '<div class="suite-box"><div class="suite-tt">成员名单</div><div id="amMembers" class="am-list">' +
          (bound ? '读取中…' : '在下方登录后可见') + '</div></div>' +
        '<div class="suite-box"><div class="suite-tt">角色模板（当前生效值）</div><div id="amRoles" class="am-list">' +
          (bound ? '读取中…' : '在下方登录后可见') + '</div></div>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">最近权限改动（审计）</div><div id="amAudit" class="am-list" style="max-height:160px;overflow:auto">' +
        (bound ? '读取中…' : '在下方登录后可见') + '</div></div>' +
      '<div class="suite-bar">' +
        '<button class="btn primary sm" data-am="openBackup">登录 / 管理云端成员与转让</button>' +
        '<button class="btn ghost sm" data-am="refresh">刷新权限与审计</button>' +
        '<button class="btn ghost sm" data-am="openAudit">本机操作日志</button>' +
        '<button class="btn ghost sm" data-am="openBooks">切换 / 新建账套</button>' +
        '<span class="suite-sp"></span>' +
        '<button class="btn ghost sm" data-close>关闭</button></div>' +
      '<div id="amMsg" class="suite-msg"></div>';

    var mask = modal({
      eyebrow: '账套与设置', title: '账套权限管理', size: 'wide',
      sub: '谁看得见、谁能改、谁管成员，都在这里核对；改成员或改角色模板请从云端面板进入（服务端校验）。',
      body: body, footer: null
    });
    var root = mask.querySelector('.modal-body');
    function say(t, bad) {
      var m = root.querySelector('#amMsg');
      if (m) m.innerHTML = t ? '<div class="ac-res' + (bad ? ' warn' : '') + '"><div class="ac-res-b">' + e(t) + '</div></div>' : '';
    }
    function drawCheck() {
      var box = root.querySelector('#amCheck');
      if (!box) return;
      var rows = [];
      rows.push(bound ? '云端账本已绑定：<b>' + e(c.bookId) + '</b>' : '当前是本机账套：数据只在这台浏览器，本机不区分角色');
      if (caps) {
        rows.push('当前角色：<b>' + e(ROLE_NAME[role] || role) + '</b>');
        rows.push('可改账套配置：<b>' + (caps.write && (caps.mods === '*' || (Array.isArray(caps.mods) && caps.mods.indexOf('__book') >= 0)) ? '是' : '否') + '</b>');
        rows.push('可写模块：<b>' + e(modText(caps.mods || caps.writeMods)) + '</b>');
        rows.push('可管成员 / 角色模板：<b>' + (caps.admin ? '是' : '否') + '</b>');
        rows.push('可看审计：<b>' + (caps.audit ? '是' : '否') + '</b>');
      } else {
        rows.push('还没登录多人账本 —— 想让会计、出纳、老板各看各的，点下方「登录 / 管理云端成员与转让」');
      }
      box.innerHTML = rows.map(function (r) { return '<div>' + r + '</div>'; }).join('');
    }
    function loadCloud() {
      if (!bound) return;
      if (FB.muMembers) {
        FB.muMembers().then(function (list) {
          var box = root.querySelector('#amMembers');
          if (!box) return;
          box.innerHTML = list.length ? list.map(function (m) {
            return '<div class="am-row"><b>' + e(m.email || m.uid) + '</b><span class="hc-badge">' +
              e(ROLE_NAME[m.role] || m.role) + '</span></div>';
          }).join('') : '<div class="suite-tip">（还没有成员）</div>';
        }).catch(function (err) { say('读成员失败：' + err.message, true); });
      }
      if (FB.muRoles) {
        FB.muRoles().then(function (list) {
          var box = root.querySelector('#amRoles');
          if (!box) return;
          box.innerHTML = list.map(function (r) {
            return '<div class="am-row"><b>' + e(ROLE_NAME[r.role] || r.role) + '</b>' +
              (r.customized ? ' <span class="hc-badge warn">已自定义</span>' : '') +
              '<div class="suite-tip">' + e(capText(r)) + '</div></div>';
          }).join('');
        }).catch(function (err) { say('读角色模板失败：' + err.message, true); });
      }
      if (FB.muAudit) {
        FB.muAudit({ limit: 50 }).then(function (list) {
          var box = root.querySelector('#amAudit');
          if (!box) return;
          var hit = (list || []).filter(function (a) {
            return /member|role|owner|book\./.test(String(a.action || ''));
          });
          box.innerHTML = hit.length ? hit.map(function (a) {
            var t = ''; try { t = new Date(a.at).toLocaleString('zh-CN'); } catch (x) { t = a.at || ''; }
            return '<div>' + e(t) + ' · ' + e(a.action) + ' · ' + e(a.uid || '') + '</div>';
          }).join('') : '<div class="suite-tip">（最近 50 条里没有权限改动）</div>';
        }).catch(function () {
          var box = root.querySelector('#amAudit');
          if (box) box.textContent = '没有查看审计的权限';
        });
      }
    }
    drawCheck();
    loadCloud();
    mask.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-am]');
      if (!b) return;
      var a = b.getAttribute('data-am');
      if (a === 'openBackup') {
        closeModal(mask);
        if (FB.openBackup) FB.openBackup(); else if (typeof openBackup === 'function') openBackup();
      } else if (a === 'refresh') {
        drawCheck(); loadCloud(); say('已刷新', false);
      } else if (a === 'openAudit') {
        closeModal(mask);
        if (typeof openAudit === 'function') openAudit();
      } else if (a === 'openBooks') {
        closeModal(mask);
        if (FB.openBooks) FB.openBooks(); else if (typeof openBooks === 'function') openBooks();
      } else if (a === 'openLogin') {
        closeModal(mask);
        if (FB.openBackup) FB.openBackup(); else if (typeof openBackup === 'function') openBackup();
      }
    });
    return mask;
  }

  /* ── ② 基础资料设置 ── */
  function openMasterData() {
    var hc = null;
    try { hc = FB.healthCheck ? FB.healthCheck() : null; } catch (e) { hc = null; }
    function tryCall(fn, dft) { try { return fn ? (fn() || dft) : dft; } catch (x) { return dft; } }
    var da = tryCall(FB.dimArchive, []);
    var rates = tryCall(FB.rateOptions, []);
    var coa = tryCall(FB.coaList, []);
    var accounts = tryCall(FB.accountList, []);
    var parties = tryCall(FB.parties, []);
    var close = tryCall(FB.closeCenter, { rows: [], closedCount: 0 });
    var rec = tryCall(FB.recurringList, []);
    var bad = hc ? Object.keys(hc).reduce(function (n, k) {
      return n + (((hc[k] || {}).summary || {}).bad || 0);
    }, 0) : 0;
    var warn = hc ? Object.keys(hc).reduce(function (n, k) {
      return n + (((hc[k] || {}).summary || {}).warn || 0);
    }, 0) : 0;

    var SHORTCUTS = [
      { act: 'coa', label: '科目表', badge: '科', desc: '内置 + 自定义科目、停用与恢复', count: coa.length + ' 个科目' },
      { act: 'aux', label: '辅助核算', badge: '辅', desc: '按部门 / 项目 / 维度拆开看', count: '多维度' },
      { act: 'dimArchive', label: '维度档案', badge: '值', desc: '维度值改名、合并、整列维护', count: da.length + ' 组维度' },
      { act: 'parties', label: '客户与供应商', badge: '户', desc: '往来单位、联系人与信用额度', count: (Array.isArray(parties) ? parties.length : ((parties && parties.all || []).length)) + ' 户' },
      { act: 'unifiedImport', label: '基础资料批量导入', badge: '入', desc: '一次粘贴导入科目 / 部门 / 账户 / 维度值', count: '4 类' },
      { act: 'healthCheck', label: '档案健康检查', badge: '健', desc: '5 类档案查重、查停用余额、查闲置', count: bad + ' 异常 / ' + warn + ' 留意' },
      { act: 'idleArchive', label: '档案闲置分析', badge: '闲', desc: '找出建了没用的档案，导出 CSV', count: '可导出' },
      { act: 'closeCenter', label: '关账与封存中心', badge: '封', desc: '逐月关账、封存戳、签字与反关账理由', count: (close.closedCount || 0) + ' 个月已关' },
      { act: 'recurring', label: '固定分录模板', badge: '摊', desc: '折旧、摊销等每月重复凭证', count: rec.length + ' 个模板' }
    ];

    var body =
      '<div class="suite-bar">' +
        '<span class="hc-badge ' + (bad ? 'err' : (warn ? 'warn' : 'ok')) + '">' +
          (bad ? bad + ' 处异常' : (warn ? warn + ' 处需留意' : '档案健康')) + '</span>' +
        '<span class="suite-tip">' + e((FB.db && (FB.db.name || FB.db.settings && FB.db.settings.title)) || '当前账套') + ' · 所有资料都随账套备份 / 同步</span>' +
        '<span class="suite-sp"></span>' +
        '<button class="btn ghost sm" data-md="healthCheck">看体检详情</button>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">档案总览</div>' +
        '<div class="md-tiles">' +
          '<div class="md-tile"><b>' + coa.length + '</b><span>会计科目</span></div>' +
          '<div class="md-tile"><b>' + accounts.length + '</b><span>资金账户</span></div>' +
          '<div class="md-tile"><b>' + da.length + '</b><span>维度分组</span></div>' +
          '<div class="md-tile"><b>' + rates.length + '</b><span>税率档位</span></div>' +
          '<div class="md-tile"><b>' + (close.closedCount || 0) + '</b><span>已关账月份</span></div>' +
        '</div></div>' +
      '<div class="suite-box"><div class="suite-tt">常用预设（直接改，保存即生效）</div>' +
        '<div class="suite-form suite-3">' +
          '<label>常用税率档位（逗号或空格分隔）<input class="inp" id="mdRates" value="' + e(rates.join('，')) + '" placeholder="13%，9%，6%，5%，3%，1%，0%，免税"></label>' +
          '<button class="btn primary sm" data-md="saveRates">保存税率档位</button>' +
        '</div>' +
        '<div class="field-hint">税率档位用于单据下拉选择；内置计算税率（如 13%）不受这里影响，只是改「能选哪几档」。</div>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">基础资料维护入口（点一下直接进对应设置）</div>' +
        '<div class="md-grid">' + SHORTCUTS.map(function (s) {
          return '<button class="md-card" data-md="' + e(s.act) + '">' +
            '<span class="md-badge">' + e(s.badge) + '</span>' +
            '<span class="md-body"><b>' + e(s.label) + '</b><small>' + e(s.desc) + '</small></span>' +
            '<span class="md-count">' + e(s.count) + '</span></button>';
        }).join('') + '</div></div>' +
      '<div class="suite-box"><div class="suite-tt">账套与导航设置</div>' +
        '<div class="suite-bar">' +
          '<button class="btn ghost sm" data-md="initBook">初始化账套</button>' +
          '<button class="btn ghost sm" data-md="books">账套管理</button>' +
          '<button class="btn ghost sm" data-md="modules">模块开关</button>' +
          '<button class="btn ghost sm" data-md="editBrand">编辑导航与标题</button>' +
          '<button class="btn ghost sm" data-md="accessMgr">账套权限管理</button>' +
        '</div></div>' +
      '<div class="suite-bar"><span class="suite-sp"></span><button class="btn ghost sm" data-close>关闭</button></div>' +
      '<div id="mdMsg" class="suite-msg"></div>';

    var mask = modal({
      eyebrow: '账套与设置', title: '基础资料设置', size: 'wide',
      sub: '科目、往来、维度、账户、税率、关账与固定模板，一个入口看清并直达；改完记得备份一次。',
      body: body, footer: null
    });
    var root = mask.querySelector('.modal-body');
    function say(t, bad) {
      var m = root.querySelector('#mdMsg');
      if (m) m.innerHTML = t ? '<div class="ac-res' + (bad ? ' warn' : '') + '"><div class="ac-res-b">' + e(t) + '</div></div>' : '';
    }
    mask.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-md]');
      if (!b) return;
      var a = b.getAttribute('data-md');
      if (a === 'saveRates') {
        var inp = root.querySelector('#mdRates');
        var r = FB.setRateOptions ? FB.setRateOptions(inp ? inp.value : '') : null;
        say(r ? '税率档位已保存：' + (FB.rateOptions ? FB.rateOptions().join('，') : '') : '保存失败', !r);
        if (r && typeof render === 'function') { try { render(); } catch (x) { } }
        return;
      }
      var fn = (a === 'accessMgr' && FB.openAccessMgr) ? FB.openAccessMgr : null;
      var bare = {
        healthCheck: 'openHealthCheck', dimArchive: 'openDimArchive', idleArchive: 'openIdleArchive',
        unifiedImport: 'openUnifiedImport', closeCenter: 'openCloseCenter', recurring: 'openRecurring',
        coa: 'openCoaManage', aux: 'openAuxLedger', parties: 'openParties',
        initBook: 'openInit', books: 'openBooks', modules: 'openModules', editBrand: 'openEditBrand'
      }[a];
      if (a === 'editBrand' && typeof openBrand === 'function') { openBrand(); return; }
      closeModal(mask);
      if (fn) fn();
      else if (bare && FB[bare]) FB[bare]();
      else if (bare && typeof window[bare] === 'function') window[bare]();
      else if (typeof go === 'function') go(a);
    });
    return mask;
  }

  FB.openAccessMgr = openAccessMgr;
  FB.openMasterData = openMasterData;
})();
