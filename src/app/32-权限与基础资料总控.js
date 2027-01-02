/* ================= 32-账套权限管理与基础资料设置（v293 / v294）=================
   两个总控入口，把「藏在备份弹窗里的权限」和「散在各页的基础资料」收到一处：
   - openAccessMgr()：账套权限管理 —— 当前身份与能力 / 权限自查 / 成员名单（改角色、转让、
     移除、加成员）/ 角色模板（可读·可写·审计·管成员 + 模块范围，就地改）/ 最近权限改动。
     所有写操作都走 FB.mu* 接口，服务端现算权限；客户端只按能力决定按钮能不能点。
   - openMasterData()：基础资料设置 —— 档案总览（8 个计数）/ 税率档位（保存 · 恢复默认）/
     10 个基础资料维护入口直达。
   ============================================================ */
var FB = window.FB || {};
(function () {
  var modal = FB.modal, closeModal = FB.closeModal, toast = FB.toast;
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
  var ROLE_EDITABLE = ['admin', 'accountant', 'cashier', 'viewer'];
  var ACT_NAME = {
    create: '新增', update: '修改', delete: '删除', restore: '恢复', snapshot: '快照',
    'book.create': '建账', 'member.add': '加成员', 'member.remove': '移成员',
    'member.role': '改角色', 'role.template': '改角色权限', 'book.transfer': '转让所有者'
  };
  var MOD_NAME = (function () {
    var o = {};
    ((FB.MODULES || []).concat([{ k: 'overview', name: '财务总览' }])).forEach(function (m) { o[m.k] = m.name || m.k; });
    try {
      ((FB.modules && FB.modules()) || []).forEach(function (m) { o[m.k] = m.name || m.k; });
    } catch (x) { }
    return o;
  })();
  function moduleKeys() {
    var ks = [];
    try { ((FB.modules && FB.modules()) || []).forEach(function (m) { if (m && m.k && ks.indexOf(m.k) < 0) ks.push(m.k); }); } catch (x) { }
    if (ks.indexOf('overview') < 0) ks.unshift('overview');
    return ks;
  }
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
    var canAdmin = (caps && caps.admin) || role === 'owner' || role === 'admin';
    var canOwner = (caps && caps.owner) || role === 'owner';
    var meUid = c.uid || '';
    var body =
      '<div class="suite-bar">' +
        '<span class="hc-badge ' + (bound ? 'ok' : 'warn') + '">' + (bound ? '云端账本已连接' : (on ? '已登录，未绑定账本' : '本机账套（未登录多人账本）')) + '</span>' +
        '<span class="suite-tip">' + (bound ? '改成员、改角色模板都在这一页直接做，服务端按人实时校验' : '本机单用户不区分角色；登录并绑定多人账本后才按角色校验') + '</span>' +
        '<span class="suite-sp"></span>' +
        '<button class="btn ghost sm" data-am="refresh">刷新</button>' +
      '</div>' +
      '<div class="suite-grid2">' +
        '<div class="suite-box"><div class="suite-tt">当前身份与能力</div>' +
          '<div id="amSelf" class="am-kv"></div></div>' +
        '<div class="suite-box"><div class="suite-tt">权限自查（这一本现在谁在管）</div>' +
          '<div id="amCheck" class="am-list"></div></div>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">五档角色说明（服务端默认）</div>' +
        '<div class="table-scroll"><table class="rpt"><thead><tr><th>角色</th><th>说明</th><th>可读 / 可写</th><th>审计</th><th>管成员</th></tr></thead><tbody>' +
        Object.keys(ROLE_NAME).map(function (k) {
          return '<tr><td><b>' + e(ROLE_NAME[k]) + '</b></td><td>' + e(ROLE_DESC[k]) + '</td>' +
            '<td>' + (k === 'owner' || k === 'admin' || k === 'accountant' ? '全部模块' :
              (k === 'cashier' ? '资金流水' : '全部模块只读')) + '</td>' +
            '<td>' + (k === 'cashier' || k === 'viewer' ? '—' : '✓') + '</td>' +
            '<td>' + (k === 'owner' || k === 'admin' ? '✓' : '—') + '</td></tr>';
        }).join('') +
        '</tbody></table></div>' +
        '<div class="field-hint">「所有者」只能转让、不能改权限；「超级管理员」能改别人角色和角色模板，但不能转让所有权。实际生效值以登录后下面的角色模板为准。</div></div>' +
      '<div class="suite-box"><div class="suite-tt">成员名单</div>' +
        '<div id="amMembers" class="am-list">' + (bound ? '读取中…' : '登录并绑定账本后可见') + '</div>' +
        '<div id="amAddBox">' + (bound ? '' : '<div class="suite-tip">登录并绑定账本后才能加成员、改角色</div>') + '</div></div>' +
      '<div class="suite-box"><div class="suite-tt">角色模板（改的是模板，影响所有担任这个角色的人）</div>' +
        '<div id="amRoles" class="am-list">' + (bound ? '读取中…' : '登录并绑定账本后可见') + '</div>' +
        '<div class="field-hint">「所有者」只能转让、不能改权限；模块一个都不选 = 全部模块；关掉「可写」= 只能看。</div></div>' +
      '<div class="suite-box"><div class="suite-tt">最近权限改动（审计）</div>' +
        '<div id="amAudit" class="am-list" style="max-height:160px;overflow:auto">' + (bound ? '读取中…' : '登录并绑定账本后可见') + '</div></div>' +
      '<div class="suite-bar">' +
        '<button class="btn primary sm" data-am="openBackup">登录 / 云端账本面板</button>' +
        '<button class="btn ghost sm" data-am="openAudit">本机操作日志</button>' +
        '<button class="btn ghost sm" data-am="openBooks">切换 / 新建账套</button>' +
        '<span class="suite-sp"></span>' +
        '<button class="btn ghost sm" data-close>关闭</button></div>' +
      '<div id="amMsg" class="suite-msg"></div>';

    var mask = modal({
      eyebrow: '账套与设置', title: '账套权限管理', size: 'wide',
      sub: '谁看得见、谁能改、谁管成员，都在这里核对和修改；权限由服务端现算，改完立刻生效。',
      body: body, footer: null
    });
    var root = mask.querySelector('.modal-body');
    function say(t, bad) {
      var m = root.querySelector('#amMsg');
      if (m) m.innerHTML = t ? '<div class="ac-res' + (bad ? ' warn' : '') + '"><div class="ac-res-b">' + e(t) + '</div></div>' : '';
    }
    function drawSelf() {
      var box = root.querySelector('#amSelf');
      if (!box) return;
      var who = c.name || c.email || c.uid || '（本机）';
      var rows = [];
      rows.push('账号：<b>' + e(bound ? who : '本机使用，未登录') + '</b>' +
        (bound && c.email && c.name ? ' <span class="suite-tip">' + e(c.email) + '</span>' : ''));
      rows.push('角色：<b>' + e(role ? (ROLE_NAME[role] || role) : '（本机不区分角色）') + '</b>');
      rows.push('能力：<b>' + e(caps ? capText(caps) : '本机单用户，整本账都可读写') + '</b>');
      rows.push('规则：权限在服务端现算，改完立刻生效；本页只按能力决定按钮能不能点。');
      box.innerHTML = rows.map(function (r) { return '<div>' + r + '</div>'; }).join('');
    }
    function drawCheck() {
      var box = root.querySelector('#amCheck');
      if (!box) return;
      var rows = [];
      rows.push(bound ? '云端账本已绑定：<b>' + e(c.bookId) + '</b>' : '当前是本机账套：数据只在这台浏览器，本机不区分角色');
      if (caps) {
        rows.push('当前角色：<b>' + e(ROLE_NAME[role] || role) + '</b>');
        rows.push('能记账写数：<b>' + (caps.write ? '能（' + e(modText(caps.mods || caps.writeMods)) + '）' : '不能，只能看') + '</b>');
        rows.push('能管成员 / 角色模板：<b>' + (caps.admin ? '能' : '不能') + '</b>');
        rows.push('能看审计：<b>' + (caps.audit ? '能' : '不能') + '</b>');
        rows.push('能改账本配置：<b>' + (caps.write && (caps.mods === '*' || (Array.isArray(caps.mods) && caps.mods.indexOf('__book') >= 0)) ? '能' : '不能') + '</b>');
        rows.push('能转让所有权：<b>' + (caps.owner ? '能' : '不能') + '</b>');
      } else {
        rows.push('还没登录多人账本 —— 想让会计、出纳、老板各看各的，点下方「登录 / 云端账本面板」');
      }
      box.innerHTML = rows.map(function (r) { return '<div>' + r + '</div>'; }).join('');
    }
    function chk(k, label, on2) {
      return '<label class="suite-chk"><input type="checkbox" data-amrw="' + k + '"' + (on2 ? ' checked' : '') + '>' + label + '</label>';
    }
    function selOpts(name, cur) {
      var ks = moduleKeys();
      return '<select multiple size="3" class="inp sm am-ms" data-amrm="' + name + '">' + ks.map(function (k) {
        var on2 = cur === '*' || (Array.isArray(cur) && cur.indexOf(k) >= 0);
        return '<option value="' + e(k) + '"' + (on2 ? ' selected' : '') + '>' + e(MOD_NAME[k] || k) + '</option>';
      }).join('') + '</select>';
    }
    function drawMembers(list) {
      var box = root.querySelector('#amMembers');
      if (!box) return;
      if (!list.length) {
        box.innerHTML = '<div class="suite-tip">（还没有成员）</div>';
      } else {
        box.innerHTML = list.map(function (m) {
          var isOwner = m.role === 'owner';
          var ctl = '';
          if (canAdmin && !isOwner) {
            ctl += '<select class="inp sm am-sel" data-amrole="' + e(m.uid) + '">' +
              ROLE_EDITABLE.map(function (r) {
                return '<option value="' + r + '"' + (m.role === r ? ' selected' : '') + '>' + e(ROLE_NAME[r]) + '</option>';
              }).join('') + '</select>';
            if (canOwner) ctl += '<button class="btn ghost sm" data-amowner="' + e(m.uid) + '">设为所有者</button>';
            if (String(m.uid) !== String(meUid)) ctl += '<button class="btn ghost sm" data-amdel="' + e(m.uid) + '">移除</button>';
          }
          return '<div class="am-row"><b>' + e(m.name || m.email || m.uid) + '</b>' +
            (m.email && m.name ? '<span class="suite-tip">' + e(m.email) + '</span>' : '') +
            '<span class="hc-badge">' + e(ROLE_NAME[m.role] || m.role) + '</span>' + ctl + '</div>';
        }).join('');
      }
      var addBox = root.querySelector('#amAddBox');
      if (addBox) {
        if (!canAdmin) {
          addBox.innerHTML = '<div class="suite-tip">只有所有者 / 超级管理员能加成员、改角色（你当前没有这个权限）</div>';
        } else {
          addBox.innerHTML = '<div class="am-add">' +
            '<input class="inp sm" id="amAddEmail" type="email" placeholder="对方登录用的邮箱">' +
            '<select class="inp sm" id="amAddRole">' +
              ROLE_EDITABLE.map(function (r) { return '<option value="' + r + '"' + (r === 'viewer' ? ' selected' : '') + '>' + e(ROLE_NAME[r]) + '</option>'; }).join('') +
            '</select>' +
            '<button class="btn primary sm" data-am="addMember">添加成员</button>' +
            '<span class="suite-tip">对方要先在本机注册过账号；加进来后立刻按所选角色校验权限</span></div>';
        }
      }
    }
    function roleRow(r) {
      var isOwner = r.role === 'owner';
      var editable = !isOwner && canAdmin;
      var head = '<div class="am-role-h"><b>' + e(ROLE_NAME[r.role] || r.role) + '</b>' +
        (r.customized ? '<span class="hc-badge warn">已自定义</span>' : '') +
        '<span class="suite-tip">' + e(ROLE_DESC[r.role] || '') + '</span></div>';
      if (isOwner) {
        return '<div class="am-role" data-role="owner">' + head +
          '<div class="suite-tip">所有权只能转让，权限不可改（' + e(capText(r)) + '）</div></div>';
      }
      if (!editable) {
        return '<div class="am-role" data-role="' + e(r.role) + '">' + head +
          '<div class="suite-tip">' + e(capText(r)) + '</div></div>';
      }
      return '<div class="am-role" data-role="' + e(r.role) + '">' + head +
        '<div class="am-rw">' +
          chk('read', '可读', r.read) + chk('write', '可写', r.write) +
          chk('audit', '看审计', r.audit) + chk('admin', '管成员', r.admin) +
        '</div>' +
        '<div class="am-mods">' +
          '<label>可写模块<small>（不选 = 全部）</small>' + selOpts('mods', r.mods || r.writeMods) + '</label>' +
          '<label>可读模块<small>（不选 = 全部）</small>' + selOpts('readMods', r.readMods) + '</label>' +
        '</div>' +
        '<div class="suite-bar"><button class="btn primary sm" data-amapply="' + e(r.role) + '">应用</button>' +
          (r.customized ? '<button class="btn ghost sm" data-amreset="' + e(r.role) + '">重置为默认</button>' : '') +
        '</div></div>';
    }
    function loadCloud() {
      if (!bound) { drawSelf(); drawCheck(); return; }
      drawSelf();
      if (FB.muMembers) {
        FB.muMembers().then(function (list) {
          if (!root.isConnected) return;
          drawMembers(list || []);
        }).catch(function (err) {
          var box = root.querySelector('#amMembers');
          if (box) box.innerHTML = '<div class="suite-tip">' + e(/权限/.test(String(err.message)) ? '没有查看成员的权限（仅所有者 / 超级管理员）' : ('读成员失败：' + err.message)) + '</div>';
        });
      }
      if (FB.muRoles) {
        FB.muRoles().then(function (list) {
          if (!root.isConnected) return;
          var box = root.querySelector('#amRoles');
          if (!box) return;
          box.innerHTML = (list || []).length ? list.map(roleRow).join('') : '<div class="suite-tip">（还没有角色信息）</div>';
        }).catch(function (err) {
          var box = root.querySelector('#amRoles');
          if (box) box.innerHTML = '<div class="suite-tip">' + e(/权限/.test(String(err.message)) ? '没有查看角色的权限（仅所有者 / 超级管理员）' : ('读角色模板失败：' + err.message)) + '</div>';
        });
      }
      if (FB.muAudit) {
        FB.muAudit({ limit: 50 }).then(function (list) {
          if (!root.isConnected) return;
          var box = root.querySelector('#amAudit');
          if (!box) return;
          var hit = (list || []).filter(function (a) {
            return /member|role|owner|book\./.test(String(a.action || ''));
          });
          box.innerHTML = hit.length ? hit.map(function (a) {
            var t = ''; try { t = new Date(a.at).toLocaleString('zh-CN'); } catch (x) { t = a.at || ''; }
            return '<div>' + e(t) + ' · ' + e(ACT_NAME[a.action] || a.action) + ' · ' + e(a.uid || '') + '</div>';
          }).join('') : '<div class="suite-tip">（最近 50 条里没有权限改动）</div>';
        }).catch(function () {
          var box = root.querySelector('#amAudit');
          if (box) box.textContent = '没有查看审计的权限';
        });
      }
    }
    drawCheck();
    loadCloud();
    mask.addEventListener('change', function (ev) {
      var sel = ev.target.closest('[data-amrole]');
      if (!sel) return;
      var uid = sel.getAttribute('data-amrole');
      var r = sel.value;
      if (!FB.muSetMemberRole) return;
      FB.muSetMemberRole(uid, r).then(function () {
        toast('角色已改为 ' + (ROLE_NAME[r] || r), 'ok');
        say('已把该成员改为「' + (ROLE_NAME[r] || r) + '」，对方下次操作即按新权限校验', false);
        loadCloud();
      }).catch(function (err) {
        say('改角色失败：' + err.message, true);
        loadCloud();
      });
    });
    mask.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-am]');
      var t2 = ev.target.closest('[data-amapply],[data-amreset],[data-amowner],[data-amdel]');
      if (t2) {
        if (t2.hasAttribute('data-amapply')) {
          var roleId = t2.getAttribute('data-amapply');
          var row = root.querySelector('.am-role[data-role="' + roleId + '"]');
          if (!row || !FB.muSetRole) return;
          var nc = {};
          row.querySelectorAll('[data-amrw]').forEach(function (cb) { nc[cb.getAttribute('data-amrw')] = cb.checked; });
          var msel = row.querySelector('[data-amrm="mods"]');
          var rsel = row.querySelector('[data-amrm="readMods"]');
          var mods = [], rmods = [];
          if (msel) Array.prototype.forEach.call(msel.options, function (o) { if (o.selected) mods.push(o.value); });
          if (rsel) Array.prototype.forEach.call(rsel.options, function (o) { if (o.selected) rmods.push(o.value); });
          nc.mods = mods.length ? mods : '*';
          nc.readMods = rmods.length ? rmods : '*';
          FB.muSetRole(roleId, nc).then(function () {
            toast('角色权限已更新', 'ok');
            say('已保存「' + (ROLE_NAME[roleId] || roleId) + '」的权限模板', false);
            loadCloud();
          }).catch(function (err) { say('改角色权限失败：' + err.message, true); });
          return;
        }
        if (t2.hasAttribute('data-amreset')) {
          var roleId2 = t2.getAttribute('data-amreset');
          if (!FB.muSetRole) return;
          FB.muSetRole(roleId2, { customized: 0 }).then(function () {
            toast('已重置为默认', 'ok');
            say('「' + (ROLE_NAME[roleId2] || roleId2) + '」已恢复默认权限', false);
            loadCloud();
          }).catch(function (err) { say('重置失败：' + err.message, true); });
          return;
        }
        if (t2.hasAttribute('data-amowner')) {
          var uid2 = t2.getAttribute('data-amowner');
          if (!FB.muTransferOwner) return;
          if (!window.confirm('把这本账的所有者转让给这个人？转让后你变成会计，不能再管成员。')) return;
          FB.muTransferOwner(uid2).then(function () {
            toast('已转让所有者（重新登录后新身份生效）', 'ok');
            say('所有权已转让；请重新登录一次让新身份生效', false);
            loadCloud();
          }).catch(function (err) { say('转让失败：' + err.message, true); });
          return;
        }
        if (t2.hasAttribute('data-amdel')) {
          var uid3 = t2.getAttribute('data-amdel');
          if (!FB.muDelMember) return;
          if (!window.confirm('把这个人移出这本账？')) return;
          FB.muDelMember(uid3).then(function () {
            toast('已移除', 'ok');
            say('已把该成员移出本账', false);
            loadCloud();
          }).catch(function (err) { say('移除失败：' + err.message, true); });
          return;
        }
      }
      if (!b) return;
      var a = b.getAttribute('data-am');
      if (a === 'addMember') {
        var inp = root.querySelector('#amAddEmail');
        var rsel2 = root.querySelector('#amAddRole');
        var em = String(inp ? inp.value : '').trim();
        if (!em) { say('先填对方登录用的邮箱', true); return; }
        if (!FB.muAddMember) { say('这个版本没有加成员接口', true); return; }
        FB.muAddMember(em, (rsel2 && rsel2.value) || 'viewer').then(function (m) {
          toast('已加入：' + ((m && (m.name || m.email)) || em), 'ok');
          say('已加入成员', false);
          if (inp) inp.value = '';
          loadCloud();
        }).catch(function (err) { say('加入失败：' + err.message, true); });
      } else if (a === 'openBackup') {
        closeModal(mask);
        if (!FB.openShortcut || !FB.openShortcut('backup')) { /* 这个版本没有备份入口 */ }
      } else if (a === 'refresh') {
        drawSelf(); drawCheck(); loadCloud(); say('已刷新', false);
      } else if (a === 'openAudit') {
        closeModal(mask);
        if (FB.openShortcut) FB.openShortcut('audit');
      } else if (a === 'openBooks') {
        closeModal(mask);
        if (FB.openShortcut) FB.openShortcut('books');
      }
    });
    return mask;
  }

  /* ── ② 基础资料设置 ── */
  function openMasterData() {
    function tryCall(fn, dft) { try { return fn ? (fn() || dft) : dft; } catch (x) { return dft; } }
    function counts() {
      var hc = null;
      try { hc = FB.healthCheck ? FB.healthCheck() : null; } catch (x) { hc = null; }
      var bad = 0, warn = 0;
      if (hc) Object.keys(hc).forEach(function (k) {
        bad += ((hc[k] || {}).summary || {}).bad || 0;
        warn += ((hc[k] || {}).summary || {}).warn || 0;
      });
      return {
        bad: bad, warn: warn,
        coa: tryCall(FB.coaList, []).length,
        accounts: tryCall(FB.accountList, []).length,
        parties: tryCall(FB.partyBook, []).length,
        owners: tryCall(FB.ownerBook, []).length,
        da: tryCall(FB.dimArchive, []).length,
        rates: tryCall(FB.rateOptions, []).length,
        closed: (tryCall(FB.closeCenter, { rows: [], closedCount: 0 }) || {}).closedCount || 0,
        rec: tryCall(FB.recurringList, []).length
      };
    }
    var n = counts();
    var rates = tryCall(FB.rateOptions, []);
    var SHORTCUTS = function (n2) {
      return [
        { act: 'coa', label: '科目表', badge: '科', desc: '内置 + 自定义科目、停用与恢复', count: n2.coa + ' 个科目' },
        { act: 'aux', label: '辅助核算', badge: '辅', desc: '按部门 / 项目 / 维度拆开看', count: '多维度' },
        { act: 'dimArchive', label: '维度档案', badge: '值', desc: '维度值改名、合并、整列维护', count: n2.da + ' 组维度' },
        { act: 'parties', label: '客户与供应商', badge: '户', desc: '往来单位、联系人与信用额度', count: n2.parties + ' 户' },
        { act: 'owners', label: '部门档案', badge: '部', desc: '部门名对齐、合并近义名、负责人', count: n2.owners + ' 个部门' },
        { act: 'unifiedImport', label: '基础资料批量导入', badge: '入', desc: '一次粘贴导入科目 / 部门 / 账户 / 维度值', count: '4 类' },
        { act: 'healthCheck', label: '档案健康检查', badge: '健', desc: '5 类档案查重、查停用余额、查闲置', count: n2.bad + ' 异常 / ' + n2.warn + ' 留意' },
        { act: 'idleArchive', label: '档案闲置分析', badge: '闲', desc: '找出建了没用的档案，导出 CSV', count: '可导出' },
        { act: 'closeCenter', label: '关账与封存中心', badge: '封', desc: '逐月关账、封存戳、签字与反关账理由', count: n2.closed + ' 个月已关' },
        { act: 'recurring', label: '固定分录模板', badge: '摊', desc: '折旧、摊销等每月重复凭证', count: n2.rec + ' 个模板' }
      ];
    };
    function tilesHTML(n2) {
      var arr = [
        [n2.coa, '会计科目'], [n2.accounts, '资金账户'], [n2.parties, '往来单位'], [n2.owners, '部门'],
        [n2.da, '维度分组'], [n2.rates, '税率档位'], [n2.closed, '已关账月份'], [n2.rec, '固定模板']
      ];
      return arr.map(function (x) {
        return '<div class="md-tile"><b>' + x[0] + '</b><span>' + x[1] + '</span></div>';
      }).join('');
    }
    var body =
      '<div class="suite-bar">' +
        '<span class="hc-badge ' + (n.bad ? 'err' : (n.warn ? 'warn' : 'ok')) + '">' +
          (n.bad ? n.bad + ' 处异常' : (n.warn ? n.warn + ' 处需留意' : '档案健康')) + '</span>' +
        '<span class="suite-tip">' + e((FB.db && (FB.db.name || FB.db.settings && FB.db.settings.title)) || '当前账套') + ' · 所有资料都随账套备份 / 同步</span>' +
        '<span class="suite-sp"></span>' +
        '<button class="btn ghost sm" data-md="healthCheck">看体检详情</button>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">档案总览</div>' +
        '<div class="md-tiles" id="mdTiles">' + tilesHTML(n) + '</div></div>' +
      '<div class="suite-box"><div class="suite-tt">常用预设（直接改，保存即生效）</div>' +
        '<div class="suite-form suite-3">' +
          '<label>常用税率档位（逗号或空格分隔）<input class="inp" id="mdRates" value="' + e(rates.join('，')) + '" placeholder="13%，9%，6%，5%，3%，1%，0%，免税"></label>' +
          '<button class="btn primary sm" data-md="saveRates">保存税率档位</button>' +
          '<button class="btn ghost sm" data-md="resetRates">恢复默认</button>' +
        '</div>' +
        '<div class="field-hint">税率档位用于单据下拉选择；内置计算税率（如 13%）不受这里影响，只是改「能选哪几档」。默认：' +
          e((tryCall(FB.rateDefaults, []) || []).join('，')) + '</div>' +
      '</div>' +
      '<div class="suite-box"><div class="suite-tt">基础资料维护入口（点一下直接进对应设置）</div>' +
        '<div class="md-grid" id="mdGrid">' + SHORTCUTS(n).map(function (s) {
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
      sub: '科目、往来、部门、维度、账户、税率、关账与固定模板，一个入口看清并直达；改完记得备份一次。',
      body: body, footer: null
    });
    var root = mask.querySelector('.modal-body');
    function say(t, bad) {
      var m = root.querySelector('#mdMsg');
      if (m) m.innerHTML = t ? '<div class="ac-res' + (bad ? ' warn' : '') + '"><div class="ac-res-b">' + e(t) + '</div></div>' : '';
    }
    function redraw() {
      n = counts();
      var tiles = root.querySelector('#mdTiles');
      if (tiles) tiles.innerHTML = tilesHTML(n);
      var grid = root.querySelector('#mdGrid');
      if (grid) grid.innerHTML = SHORTCUTS(n).map(function (s) {
        return '<button class="md-card" data-md="' + e(s.act) + '">' +
          '<span class="md-badge">' + e(s.badge) + '</span>' +
          '<span class="md-body"><b>' + e(s.label) + '</b><small>' + e(s.desc) + '</small></span>' +
          '<span class="md-count">' + e(s.count) + '</span></button>';
      }).join('');
    }
    mask.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-md]');
      if (!b) return;
      var a = b.getAttribute('data-md');
      if (a === 'saveRates') {
        var inp = root.querySelector('#mdRates');
        var r = FB.setRateOptions ? FB.setRateOptions(inp ? inp.value : '') : null;
        if (r) {
          var now = FB.rateOptions ? FB.rateOptions() : [];
          if (inp) inp.value = now.join('，');
          say('税率档位已保存：' + now.join('，'), false);
          redraw();
          if (FB.rerender) FB.rerender();
        } else {
          say('保存失败：至少留一档税率', true);
        }
        return;
      }
      if (a === 'resetRates') {
        var def = FB.rateDefaults ? FB.rateDefaults() : [];
        if (!def.length) { say('这个版本没有默认税率档位', true); return; }
        var r2 = FB.setRateOptions ? FB.setRateOptions(def) : null;
        var inp2 = root.querySelector('#mdRates');
        if (r2 && inp2) inp2.value = (FB.rateOptions ? FB.rateOptions() : def).join('，');
        say(r2 ? '已恢复默认税率档位：' + def.join('，') : '恢复失败', !r2);
        redraw();
        if (FB.rerender) FB.rerender();
        return;
      }
      if (a === 'accessMgr' && FB.openAccessMgr) { closeModal(mask); FB.openAccessMgr(); return; }
      var bare = {
        healthCheck: 'openHealthCheck', dimArchive: 'openDimArchive', idleArchive: 'openIdleArchive',
        unifiedImport: 'openUnifiedImport', closeCenter: 'openCloseCenter', recurring: 'openRecurring',
        coa: 'openCoaManage', aux: 'openAuxLedger', parties: 'openParties', owners: 'openOwners',
        initBook: 'openInit', books: 'openBooks', modules: 'openModules', editBrand: 'openEditBrand'
      }[a];
      closeModal(mask);
      if (bare && FB[bare]) FB[bare]();
      else if (FB.openShortcut && FB.openShortcut(a)) { /* 已打开对应设置 */ }
      else if (typeof window[bare] === 'function') window[bare]();
    });
    return mask;
  }

  FB.openAccessMgr = openAccessMgr;
  FB.openMasterData = openMasterData;
})();
