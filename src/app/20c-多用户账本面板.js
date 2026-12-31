  /* ============================================================
   * v242 · 多用户账本面板（B 档 · Cloudflare Worker + D1）
   * 卡片挂进「数据备份与恢复」弹窗；纯逻辑在 core 16e-多用户账本.js（可单测）
   *
   * 和上面的「云备份」区别一句话：
   *   云备份 = 整本加密覆盖上传，一台设备一份；
   *   这里 = 登录后按单据增量提交，多人各改各的不打架，服务端还留审计。
   * ============================================================ */
  var MU_ROLE_NAME = { owner: '所有者', admin: '超级管理员', accountant: '会计', cashier: '出纳', viewer: '只读' };

  function muCardHTML() {
    var c = FB.muCfg();
    var on = FB.muLoggedIn();
    return '<div class="bk-card" id="muCard"><div class="bk-title">多人共用一本账 · 多用户账本（B 档）</div>' +
      '<p class="modal-text">登录后，你和同事各在一台电脑上记<b>同一本账</b>。每张单据单独提交，' +
      '两个人改不同的单互不覆盖；改到同一张会明确告诉你「这张被别人改过了」，服务端还留一条审计（谁、什么时候、改前改后）。</p>' +
      '<div class="bk-meta" id="muLine">' + esc(FB.muStatusText()) + '</div>' +
      '<div class="bk-btn-row"><input class="inp sm" id="muEmail" type="email" autocomplete="username" placeholder="邮箱" value="' + esc(c.email || '') + '" style="min-width:180px">' +
      '<input class="inp sm" id="muPwd" type="password" autocomplete="current-password" placeholder="密码（至少 8 位）" style="min-width:170px"></div>' +
      '<div class="bk-btn-row" id="muCodeRow" style="display:none">' +
      '<input class="inp sm" id="muCode" inputmode="numeric" maxlength="6" placeholder="6 位邮箱验证码" style="min-width:130px">' +
      '<button class="btn ghost sm" id="muSendCode">获取验证码</button>' +
      '<span class="bk-meta" id="muCodeTip">注册 / 重设密码时填这里收到的码</span></div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="muLogin">登录</button>' +
      '<button class="btn ghost sm" id="muSignup">注册新账号</button>' +
      '<button class="btn ghost sm" id="muForgot" title="忘了密码？用邮箱验证码重设一个">忘记密码</button>' +
      '<button class="btn ghost sm" id="muOut"' + (on ? '' : ' disabled') + '>退出登录</button>' +
      '<button class="btn ghost sm" id="muOutAll"' + (on ? '' : ' disabled') + ' title="所有设备（含这台）都下线，别人捡到你电脑也用不了">登出所有设备</button>' +
      '<button class="btn ghost sm" id="muPwd2" title="邮箱 + 新密码 + 点这里">改密码（重设）</button></div>' +
      '<div class="bk-sub">账本</div>' +
      '<div class="bk-btn-row"><select class="inp sm" id="muBook" style="min-width:200px"' + (on ? '' : ' disabled') + '><option value="">（还没绑定账本）</option></select>' +
      '<button class="btn ghost sm" id="muUse"' + (on ? '' : ' disabled') + '>用这本</button>' +
      '<input class="inp sm" id="muBookName" placeholder="新账本名字" style="min-width:150px"' + (on ? '' : ' disabled') + '>' +
      '<button class="btn ghost sm" id="muNew"' + (on ? '' : ' disabled') + '>建新账</button></div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="muSync"' + (on ? '' : ' disabled') + '>立即同步（推 + 拉）</button>' +
      '<button class="btn ghost sm" id="muPull"' + (on ? '' : ' disabled') + '>只拉别人的改动</button>' +
      '<label class="bk-meta" style="display:inline-flex;align-items:center;gap:4px"><input type="checkbox" id="muAuto"' + (c.auto ? ' checked' : '') + '>保存后自动同步</label></div>' +
      '<div class="bk-meta" id="muMsg"></div>' +
      '<div class="bk-sub">成员与权限</div>' +
      '<div id="muMemList" class="bk-meta">' + (on ? '读取中…' : '登录后可见') + '</div>' +
      '<div class="bk-btn-row"><input class="inp sm" id="muMemEmail" type="email" placeholder="对方邮箱（须已注册）" style="min-width:200px">' +
      '<select class="inp sm" id="muMemRole"><option value="accountant">会计（全模块）</option><option value="admin">超级管理员（管成员，所有权另走「转让」）</option><option value="cashier">出纳（只能动资金流水）</option><option value="viewer">只读</option></select>' +
      '<button class="btn ghost sm" id="muMemAdd"' + (on ? '' : ' disabled') + '>加入</button></div>' +
      /* v250：角色能力模板可自定义 —— 谁能看哪些模块、谁能改账套配置，都写在这里。
         改的是「角色模板」，影响所有担任这个角色的人；只有所有者 / 超级管理员能改。 */
      '<div class="bk-sub">角色权限（模板）</div>' +
      '<div id="muRoleList" class="bk-meta">' + (on ? '读取中…' : '登录后可见') + '</div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="muRoleEdit"' + (on ? '' : ' disabled') + '>刷新角色权限</button></div>' +
      '<div class="bk-sub">最近改动（审计）</div>' +
      '<div id="muAuditList" class="bk-meta" style="max-height:150px;overflow:auto">' + (on ? '读取中…' : '登录后可见') + '</div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="muAudit"' + (on ? '' : ' disabled') + '>刷新审计</button></div>' +
      '<div class="bk-sub">云端快照（整本账退回到那一刻）</div>' +
      '<div id="muSnapList" class="bk-meta" style="max-height:150px;overflow:auto">' + (on ? '读取中…' : '登录后可见') + '</div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="muSnaps"' + (on ? '' : ' disabled') + '>刷新快照</button>' +
      '<button class="btn ghost sm" id="muSnapSave"' + (on ? '' : ' disabled') + ' title="改大东西之前先存一份，随时能退回来">现在存一份快照</button></div>' +
      '<div class="bk-meta">服务端每天 02:10 自动留一份（保留最近 40 份）；点「恢复」把单据 + 期初 / 税率 / 关账等设置整套退回那一刻</div>' +
      '<div class="bk-warn">服务器：' + esc(c.url || '') + '。登录态和同步进度只存在这台设备的浏览器里（换电脑要重新登录，账在云端）。' +
      '真要正式多人用，建议先看 docs/方案_多用户生产部署.md 的验收清单。</div></div>';
  }

  function bindMuCard(mask) {
    var card = mask.querySelector('#muCard');
    if (!card) return;
    var line = card.querySelector('#muLine');
    var msg = card.querySelector('#muMsg');
    function q(s) { return card.querySelector(s); }
    /* v251：面板按服务端下发的「实际能力」caps 门控（本账自定义过角色模板也认）；
       老后端没有 caps 时退回按角色名判断。 */
    function canDo(action) {
      var c = FB.muCfg();
      var caps = c.caps;
      if (caps) {
        if (action === 'admin') return !!caps.admin;
        if (action === 'owner') return !!caps.owner;
        if (action === 'audit') return !!caps.audit;
        if (action === 'snapshot') return !!caps.write && caps.readMods === '*';
        if (action === 'cfg') {
          if (!caps.write) return false;
          return caps.mods === '*' || (Array.isArray(caps.mods) && caps.mods.indexOf('__book') >= 0);
        }
        return !!caps.read;
      }
      var r = c.role;
      if (!r) return true;
      if (action === 'admin') return r === 'owner' || r === 'admin';
      if (action === 'owner') return r === 'owner';
      if (action === 'audit') return r === 'owner' || r === 'admin' || r === 'accountant';
      if (action === 'snapshot' || action === 'cfg') return r === 'owner' || r === 'admin' || r === 'accountant';
      return true;
    }
    function capsSummary() {
      var c = FB.muCfg();
      if (!c.caps) return '';
      var caps = c.caps, bits = [];
      if (caps.write) bits.push('可写' + (caps.mods === '*' ? '全部模块' : '：' + ((caps.mods || []).join('/') || '无')));
      else bits.push('只读');
      if (caps.audit) bits.push('可看审计');
      if (caps.admin) bits.push('可管成员');
      if (caps.owner) bits.push('所有者');
      return bits.join(' · ');
    }
    function refreshLine() {
      if (!line) return;
      var c = FB.muCfg();
      var extra = (FB.muLoggedIn() && c.bookId && c.role)
        ? ' · ' + (MU_ROLE_NAME[c.role] || c.role) + (capsSummary() ? '（' + capsSummary() + '）' : '')
        : '';
      line.textContent = FB.muStatusText() + extra;
    }
    function refresh() {
      refreshLine();
      var c = FB.muCfg();
      var on = FB.muLoggedIn();
      var bound = on && !!c.bookId;
      ['#muOut', '#muOutAll', '#muBook', '#muUse', '#muBookName', '#muNew'].forEach(function (s) {
        var e = q(s); if (e) e.disabled = !on;
      });
      ['#muSync', '#muPull', '#muRoleEdit', '#muSnaps'].forEach(function (s) {
        var e = q(s); if (e) e.disabled = !bound;
      });
      var memAdd = q('#muMemAdd'); if (memAdd) memAdd.disabled = !(bound && canDo('admin'));
      var aud = q('#muAudit'); if (aud) aud.disabled = !(bound && canDo('audit'));
      var snapSave = q('#muSnapSave'); if (snapSave) snapSave.disabled = !(bound && canDo('snapshot'));
    }
    function say(t, cls) {
      if (!msg) return;
      msg.textContent = t || '';
      msg.style.color = cls === 'err' ? 'var(--danger, #c33)' : (cls === 'ok' ? 'var(--ok, #2a7)' : (cls === 'warn' ? 'var(--warn, #b7791f)' : ''));
    }
    function email() { return String((q('#muEmail') || {}).value || '').trim(); }
    function pwd() { return String((q('#muPwd') || {}).value || ''); }
    function code() { return String((q('#muCode') || {}).value || '').replace(/\D/g, '').slice(0, 6); }

    /* v245：想知道这台后端要不要验证码 —— 要的话才把「验证码」那一行显示出来。
       老后端没有 /v1/config（404），按「不需要验证」处理，行为跟升级前一模一样。 */
    var muNeedCode = false;
    function probeConfig() {
      if (!FB.muConfig) return;
      FB.muConfig().then(function (c) {
        muNeedCode = !!(c && c.verifyEmail);
        var row = q('#muCodeRow'); if (row) row.style.display = muNeedCode ? '' : 'none';
        var tip = q('#muCodeTip');
        if (tip && muNeedCode && c.mailConfigured === false) {
          tip.textContent = '⚠ 服务器未配邮件服务，验证码发不出来';
          tip.style.color = 'var(--danger, #c33)';
        } else if (tip && !muNeedCode && c.mailConfigured === false) {
          /* v247：没开邮箱验证 = 谁填个邮箱+密码就能注册。不拦着用，但得让人知道这台服务器的状态 */
          tip.textContent = '⚠ 服务器没开邮箱验证：注册只凭邮箱+密码';
          tip.style.color = 'var(--warn, #b7791f)';
          say('提示：这台服务器没开邮箱验证，注册只凭邮箱 + 密码（2～5 人内部用没问题，但对公网开放时建议先配 RESEND_API_KEY 并开验证）', 'warn');
        }
      }).catch(function () { muNeedCode = false; });
    }
    probeConfig();

    /* 发验证码：注册和忘记密码共用这一行输入框，purpose 决定走哪个接口 */
    var muSendBusy = false;
    function sendCode(purpose) {
      if (muSendBusy) return;
      if (!email()) { say('先把上面的邮箱填上', 'err'); return; }
      if (pwd() && pwd().length < 8) { say('密码至少 8 位', 'err'); return; }
      muSendBusy = true;
      say('发送验证码…');
      var p = purpose === 'reset' ? FB.muForgotPassword(email()) : FB.muSendSignupCode(email());
      p.then(function (r) {
        muSendBusy = false;
        if (r && r.skipped) { say('这台服务器没开邮箱验证，直接点「注册新账号」就行', 'ok'); return; }
        say('验证码已发到 ' + email() + '，10 分钟内有效（没收到看下垃圾箱）', 'ok');
        var row = q('#muCodeRow'); if (row) row.style.display = '';
      }).catch(function (e) { muSendBusy = false; say('验证码发送失败：' + e.message, 'err'); });
    }

    function loadBooks() {
      if (!FB.muLoggedIn()) return;
      return FB.muBooks().then(function (list) {
        var sel = q('#muBook'); if (!sel) return;
        var c = FB.muCfg();
        sel.innerHTML = '<option value="">（还没绑定账本）</option>' + list.map(function (b) {
          return '<option value="' + esc(b.id) + '">' + esc(b.name) + ' · ' + esc(MU_ROLE_NAME[b.role] || b.role) + '</option>';
        }).join('');
        sel.value = c.bookId || '';
        var curB = null;
        list.forEach(function (b) { if (b.id === c.bookId) curB = b; });
        /* v251：换账号 / 被移出这本账后，本机还指着这本 → 解绑，免得一直往没权限的账上拉 */
        if (c.bookId && !curB) {
          FB.muSetCfg({ bookId: '', role: '', caps: null, seq: 0, snap: null });
          curB = null;
        }
        if (curB) {
          var upd = {};
          if (curB.role && curB.role !== c.role) upd.role = curB.role;
          if (curB.caps) {
            if (!c.caps) upd.caps = curB.caps;                       // 老配置升级：先收下能力
            else if (FB.muCfgKey(curB.caps) !== FB.muCfgKey(c.caps)) { upd.caps = curB.caps; upd.seq = 0; }  // 能力变了 → 游标清零重拉
          }
          if (Object.keys(upd).length) FB.muSetCfg(upd);
        }
        refresh();
      }).catch(function (e) { say('读账本失败：' + e.message, 'err'); });
    }
    function loadMembers() {
      if (!FB.muLoggedIn()) return;
      FB.muMembers().then(function (list) {
        var box = q('#muMemList'); if (!box) return;
        var me = FB.muCfg();
        var canAdmin = canDo('admin'), canOwner = canDo('owner');
        box.innerHTML = list.map(function (m) {
          var ctl = '';
          if (m.role !== 'owner' && canAdmin) {
            ctl += '<select data-murole="' + esc(m.uid) + '" class="mu-role-sel">' +
                ['accountant', 'admin', 'cashier', 'viewer'].map(function (r) {
                  return '<option value="' + r + '"' + (m.role === r ? ' selected' : '') + '>' + esc(MU_ROLE_NAME[r]) + '</option>';
                }).join('') +
              '</select>';
            if (canOwner) ctl += '<button class="btn ghost sm" data-mutr="' + esc(m.uid) + '">设为所有者</button>';
            if (String(m.uid) !== String(me.uid)) ctl += '<button class="btn ghost sm" data-mudel="' + esc(m.uid) + '">移除</button>';
          }
          return '<div style="display:flex;gap:8px;align-items:center">' +
            '<span>' + esc(m.name || m.email) + ' · ' + esc(MU_ROLE_NAME[m.role] || m.role) + '</span>' +
            ctl + '</div>';
        }).join('') || '（只有你自己）';
        if (!canAdmin) {
          var tip = document.createElement('div');
          tip.className = 'bk-meta';
          tip.textContent = '只有所有者 / 超级管理员能管成员（你当前没有这个权限）';
          box.appendChild(tip);
        }
        box.querySelectorAll('[data-murole]').forEach(function (sel) {
          sel.addEventListener('change', function () {
            var uid = sel.getAttribute('data-murole'), role = sel.value;
            FB.muSetMemberRole(uid, role).then(function () { toast('角色已改为' + (MU_ROLE_NAME[role] || role), 'ok'); loadMembers(); })
              .catch(function (e) { toast('改角色失败：' + e.message, 'err'); loadMembers(); });
          });
        });
        box.querySelectorAll('[data-mutr]').forEach(function (b) {
          b.addEventListener('click', function () {
            var uid = b.getAttribute('data-mutr');
            if (!confirm('把这本账的所有者转让给这个人？转让后你变成会计，不能再管成员。')) return;
            FB.muTransferOwner(uid).then(function () { toast('已转让所有者', 'ok'); refresh(); loadMembers(); loadBooks(); })
              .catch(function (e) { toast('转让失败：' + e.message, 'err'); });
          });
        });
        box.querySelectorAll('[data-mudel]').forEach(function (b) {
          b.addEventListener('click', function () {
            var uid = b.getAttribute('data-mudel');
            if (!confirm('把这个人移出这本账？')) return;
            FB.muDelMember(uid).then(function () { toast('已移除', 'ok'); loadMembers(); })
              .catch(function (e) { toast('移除失败：' + e.message, 'err'); });
          });
        });
      }).catch(function (e) {
        var box = q('#muMemList');
        if (box) box.textContent = /权限/.test(String(e.message)) ? '没有查看成员的权限（出纳只看得到资金流水）' : '读成员失败：' + e.message;
      });
    }
    /* v250：角色能力模板 —— 谁能看哪些模块、谁能改账套配置，都写在这里。
        改的是「角色模板」，影响所有担任这个角色的人；服务端只放所有者 / 超级管理员改。
        所有者那一档服务端直接拒改（所有权只有转让一条路），这里也不给编辑控件。 */
    function loadRoles() {
      if (!FB.muLoggedIn()) return;
      var box = q('#muRoleList'); if (!box) return;
      FB.muRoles().then(function (list) {
        if (!list.length) { box.textContent = '（还没有角色信息）'; return; }
        var mods = (FB.modules() || []).map(function (m) { return m.k; });
        function selOpts(arr, all) {
          var allow = arr === '*' ? all : (arr || []);
          return all.map(function (m) {
            return '<option value="' + esc(m) + '"' + (arr === '*' || allow.indexOf(m) >= 0 ? ' selected' : '') + '>' + esc(m) + '</option>';
          }).join('');
        }
        var canEditRole = canDo('admin');
        box.innerHTML = list.map(function (r) {
          var canEdit = (r.role !== 'owner') && canEditRole;
          var head = '<div><b>' + esc(MU_ROLE_NAME[r.role] || r.role) + '</b>' +
            (r.role === 'owner' ? ' <span class="bk-meta">（所有权，只有转让一条路，权限不能改）</span>' : '') +
            (r.customized ? ' <span class="bk-meta">· 已自定义</span>' : '') + '</div>';
          if (r.role === 'owner') return '<div class="mu-role-row" data-role="' + esc(r.role) + '">' + head + '</div>';
          return '<div class="mu-role-row" data-role="' + esc(r.role) + '">' + head +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:4px">' +
            '<label><input type="checkbox" data-rw="read" ' + (r.read ? 'checked' : '') + '> 可读</label>' +
            '<label><input type="checkbox" data-rw="write" ' + (r.write ? 'checked' : '') + '> 可写</label>' +
            '<label><input type="checkbox" data-rw="audit" ' + (r.audit ? 'checked' : '') + '> 审计</label>' +
            '<label><input type="checkbox" data-rw="admin" ' + (r.admin ? 'checked' : '') + '> 管成员</label>' +
            '</div>' +
            '<div style="margin-top:4px">' +
            '<span class="bk-meta">可写模块：</span><select multiple size="3" data-rm="mods" style="min-width:200px">' + selOpts(r.mods, mods) + '</select>' +
            '<span class="bk-meta">可读模块：</span><select multiple size="3" data-rm="readMods" style="min-width:200px">' + selOpts(r.readMods, mods) + '</select>' +
            '<div class="bk-meta">（模块一个都不选 = 全部模块；可写关掉 = 只能看）</div>' +
            '</div>' +
            '<div style="margin-top:4px">' +
            (canEdit ? '<button class="btn ghost sm" data-rapply="' + esc(r.role) + '">应用</button>' :
              '<span class="bk-meta">只有所有者 / 超级管理员能改这个角色</span>') +
            (r.customized && canEdit ? '<button class="btn ghost sm" data-rreset="' + esc(r.role) + '">重置为默认</button>' : '') +
            '</div></div>';
        }).join('');
        box.querySelectorAll('[data-rapply]').forEach(function (b) {
          b.addEventListener('click', function () {
            var role = b.getAttribute('data-rapply');
            var row = box.querySelector('[data-role="' + role + '"]') || b.closest('.mu-role-row');
            var caps = {};
            (row ? row.querySelectorAll('[data-rw]') : []).forEach(function (cb) { caps[cb.getAttribute('data-rw')] = cb.checked; });
            var msel = row ? row.querySelector('[data-rm="mods"]') : null;
            var rsel = row ? row.querySelector('[data-rm="readMods"]') : null;
            var mods = [], rmods = [];
            if (msel) msel.options.forEach(function (o) { if (o.selected) mods.push(o.value); });
            if (rsel) rsel.options.forEach(function (o) { if (o.selected) rmods.push(o.value); });
            caps.mods = mods.length ? mods : '*';
            caps.readMods = rmods.length ? rmods : '*';
            FB.muSetRole(role, caps).then(function () { toast('角色权限已更新', 'ok'); loadRoles(); })
              .catch(function (e) { toast('改角色权限失败：' + e.message, 'err'); });
          });
        });
        box.querySelectorAll('[data-rreset]').forEach(function (b) {
          b.addEventListener('click', function () {
            var role = b.getAttribute('data-rreset');
            FB.muSetRole(role, { customized: 0 }).then(function () { toast('已重置为默认', 'ok'); loadRoles(); })
              .catch(function (e) { toast('重置失败：' + e.message, 'err'); });
          });
        });
      }).catch(function (e) {
        var box2 = q('#muRoleList');
        if (box2) box2.textContent = /权限/.test(String(e.message)) ? '没有查看角色的权限（仅所有者 / 超级管理员）' : '读角色失败：' + e.message;
      });
    }
    /* v248：云端快照列表 + 一键恢复（恢复走 FB.muRestoreSnapshot，见 core 16e） */
    function snapSize(n) {
      n = Number(n) || 0;
      return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : (n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B');
    }
    function loadSnaps() {
      if (!FB.muLoggedIn()) return;
      var box = q('#muSnapList'); if (!box) return;
      if (!FB.muSnapshots) { box.textContent = '这台服务器没有快照功能'; return; }
      var c0 = FB.muCfg();
      var canW = !!c0.bookId && canDo('snapshot');
      FB.muSnapshots().then(function (list) {
        if (!list.length) { box.textContent = '（云端还没有快照；服务端每天 02:10 自动留一份）'; return; }
        box.innerHTML = list.map(function (s) {
          var t = '';
          try { t = new Date(s.at).toLocaleString('zh-CN'); } catch (e) { t = s.at; }
          return '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between">' +
            '<span>' + esc(t) + ' · ' + esc(snapSize(s.bytes)) + '</span>' +
            '<button class="btn ghost sm" data-snap="' + esc(s.id) + '"' + (canW ? '' : ' disabled title="只有可写且能看全部模块的人（所有者 / 超级管理员 / 会计）能恢复"') + '>恢复</button></div>';
        }).join('');
        var btns = box.querySelectorAll('[data-snap]');
        for (var i = 0; i < btns.length; i++) btns[i].addEventListener('click', function (ev) {
          var sid = ev.currentTarget.getAttribute('data-snap');
          var row = list.filter(function (x) { return String(x.id) === String(sid); })[0] || {};
          var when = ''; try { when = new Date(row.at).toLocaleString('zh-CN'); } catch (e) { }
          if (!window.confirm('把这本账恢复成 ' + when + ' 的快照？\n\n单据和期初 / 税率 / 关账等设置都会退回那一刻，之后的改动会被覆盖（别人之后新改的会在恢复时再拉一次混进来）。\n恢复前建议先在本地「导出全量数据」备份一份。')) return;
          say('恢复中…（先同步本地改动，再套用快照）');
          FB.muRestoreSnapshot(sid).then(function (r) {
            var s2 = '已恢复：' + (r.ops || 0) + ' 条改动写回' + (r.pulled ? '，又拉到别人的 ' + r.pulled + ' 条' : '');
            if (r.conflicts && r.conflicts.length) {
              var closedN = r.conflicts.filter(function (x) { return x.reason === 'closed'; }).length;
              var otherN = r.conflicts.length - closedN;
              var bits = [];
              if (closedN) bits.push(closedN + ' 条落在已关账月份');
              if (otherN) bits.push(otherN + ' 条别的设备先改了');
              s2 += '；' + r.conflicts.length + ' 条被拒（' + bits.join('、') + '，以云端为准）';
              toast('恢复时有 ' + r.conflicts.length + ' 条没写上：' + bits.join('、'), 'warn');
            }
            say(s2, r.conflicts && r.conflicts.length ? 'err' : 'ok');
            refresh(); loadSnaps(); loadAudit();
            try { if (window.FBApp && FBApp.rerender) FBApp.rerender(); } catch (e) { }
          }).catch(function (e) { say('恢复失败：' + e.message, 'err'); });
        });
      }).catch(function (e) {
        var m = String(e.message || e);
        box.textContent = /权限/.test(m) ? '没有查看快照的权限（仅所有者 / 会计）' : '读快照失败：' + m;
      });
    }

    function loadAudit() {
      if (!FB.muLoggedIn()) return;
      var box0 = q('#muAuditList');
      if (box0 && !canDo('audit')) { box0.textContent = '当前角色没有查看审计的权限（仅所有者 / 超级管理员 / 会计）'; return; }
      FB.muAudit({ limit: 200 }).then(function (list) {
        var box = q('#muAuditList'); if (!box) return;
        if (!list.length) { box.textContent = '（还没有改动记录）'; return; }
        box.innerHTML = list.map(function (a) {
          var t = '';
          try { t = new Date(a.at).toLocaleString('zh-CN'); } catch (e) { t = a.at; }
          var act = { create: '新增', update: '修改', delete: '删除', restore: '恢复', snapshot: '快照',
            'book.create': '建账', 'member.add': '加成员', 'member.remove': '移成员',
            'member.role': '改角色', 'role.template': '改角色权限', 'book.transfer': '转让所有者' }[a.action] || a.action;
          var what = (a.mod || '') + (a.id ? ' ' + a.id : '');
          var diff = '';
          if (a.action === 'update' && a.before && a.after) {
            var keys = [];
            Object.keys(a.after).forEach(function (k) {
              if (k === '_by') return;
              if (JSON.stringify(a.before[k]) !== JSON.stringify(a.after[k])) keys.push(k);
            });
            if (keys.length) diff = '（' + keys.slice(0, 3).join('、') + ' 变了）';
          }
          return '<div>' + esc(t) + ' · ' + esc(act) + ' ' + esc(what) + esc(diff) + ' · ' + esc(a.uid) + '</div>';
        }).join('');
      }).catch(function (e) {
        var box = q('#muAuditList');
        if (box) box.textContent = /权限/.test(String(e.message)) ? '没有查看审计的权限（仅所有者 / 会计）' : '读审计失败：' + e.message;
      });
    }

    function afterLogin(verb) {
      refresh();
      say(verb + '成功', 'ok');
      toast(verb + '成功', 'ok');
      /* v251：先拿账本列表（含本账角色 / 能力），再按新能力加载各区块 —— 否则一开始用的还是上回的能力 */
      Promise.resolve(loadBooks()).then(function () { loadMembers(); loadRoles(); loadAudit(); loadSnaps(); });
    }

    (q('#muLogin') || {}).addEventListener && q('#muLogin').addEventListener('click', function () {
      if (!email() || pwd().length < 8) { say('邮箱必填，密码至少 8 位', 'err'); return; }
      say('登录中…');
      FB.muLogin(email(), pwd()).then(function () { afterLogin('登录'); })
        .catch(function (e) { say('登录失败：' + e.message, 'err'); });
    });

    (q('#muSignup') || {}).addEventListener && q('#muSignup').addEventListener('click', function () {
      if (!email() || pwd().length < 8) { say('邮箱必填，密码至少 8 位', 'err'); return; }
      if (muNeedCode && !/^\d{6}$/.test(code())) { say('这台服务器要邮箱验证 —— 先点「获取验证码」，再填收到的 6 位数字', 'err'); return; }
      say('注册中…');
      FB.muSignup(email(), pwd(), '', { code: code() }).then(function () { afterLogin('注册'); })
        .catch(function (e) { say('注册失败：' + e.message, 'err'); });
    });

    (q('#muSendCode') || {}).addEventListener && q('#muSendCode').addEventListener('click', function () { sendCode('signup'); });

    /* v245：忘记密码 —— 用邮箱验证码重设，不需要记得旧密码 */
    (q('#muForgot') || {}).addEventListener && q('#muForgot').addEventListener('click', function () {
      if (!email()) { say('先填邮箱', 'err'); return; }
      var np = prompt('给 ' + email() + ' 设一个新密码（至少 8 位）。\n先点「获取验证码」，收到后在这里填新密码，再把验证码填到上面那格。');
      if (np == null) return;
      if (String(np).length < 8) { say('新密码至少 8 位', 'err'); return; }
      if (!/^\d{6}$/.test(code())) { say('还要填 6 位验证码（点「获取验证码」拿）', 'err'); return; }
      say('重设密码中…');
      FB.muResetPassword(email(), code(), String(np)).then(function () {
        say('密码已重设，所有设备已下线；用新密码登录吧', 'ok');
        toast('密码已重设', 'ok');
        var pw = q('#muPwd'); if (pw) pw.value = '';
        var cd = q('#muCode'); if (cd) cd.value = '';
      }).catch(function (e) { say('重设失败：' + e.message, 'err'); });
    });

    (q('#muPwd2') || {}).addEventListener && q('#muPwd2').addEventListener('click', function () {
      if (!FB.muLoggedIn()) { say('先登录，再改密码', 'err'); return; }
      if (pwd().length < 8) { say('上面那格填「旧密码」（至少 8 位），再点这里', 'err'); return; }
      var np = prompt('输入新密码（至少 8 位）：');
      if (np == null) return;
      if (String(np).length < 8) { say('新密码至少 8 位', 'err'); return; }
      say('改密码中…');
      FB.muChangePassword(pwd(), np).then(function () {
        say('密码已改，其它设备已下线（这台还登着）', 'ok');
        toast('密码已改', 'ok');
      }).catch(function (e) { say('改密码失败：' + e.message, 'err'); });
    });

    (q('#muOutAll') || {}).addEventListener && q('#muOutAll').addEventListener('click', function () {
      if (!confirm('这台和所有其它设备都会退出登录（要重新登录才能用）。确定？')) return;
      FB.muLogoutAll().then(function () {
        refresh(); say('已登出所有设备', 'ok');
        var ml = q('#muMemList'); if (ml) ml.textContent = '登录后可见';
        var al = q('#muAuditList'); if (al) al.textContent = '登录后可见';
        var sl = q('#muSnapList'); if (sl) sl.textContent = '登录后可见';
        var sb = q('#muBook'); if (sb) sb.innerHTML = '<option value="">（还没绑定账本）</option>';
      }).catch(function (e) { say('登出失败：' + e.message, 'err'); });
    });

    (q('#muOut') || {}).addEventListener && q('#muOut').addEventListener('click', function () {
      FB.muLogout().then(function () {
        refresh(); say('已退出登录', 'ok');
        var ml = q('#muMemList'); if (ml) ml.textContent = '登录后可见';
        var al = q('#muAuditList'); if (al) al.textContent = '登录后可见';
        var sl = q('#muSnapList'); if (sl) sl.textContent = '登录后可见';
        var sb = q('#muBook'); if (sb) sb.innerHTML = '<option value="">（还没绑定账本）</option>';
      });
    });

    (q('#muUse') || {}).addEventListener && q('#muUse').addEventListener('click', function () {
      var sel = q('#muBook'); if (!sel || !sel.value) { say('先选一本账', 'err'); return; }
      /* v247：「用这本」原来只换 bookId —— 本机手头那本账的单据还在，点同步就被当成新增全推上去，
         两本账混在一起。现在换成「清掉本机这笔、整本以云端为准」的换账。 */
      var bid = sel.value, c0 = FB.muCfg();
      if (c0.bookId === bid) { say('已经在用这本了；点「立即同步」就好', 'ok'); return; }
      var bname = (sel.options[sel.selectedIndex] || {}).text || bid;
      if (!confirm('把本机当前这个账套清空，整本换成云端的「' + bname + '」？\n\n本机上还没同步上去的改动会被丢掉；云端这本账不受影响。')) return;
      say('换账中：清掉本机这笔，从云端拉整本…');
      FB.muJoinBook(bid).then(function (r) {
        loadBooks(); refresh(); loadSnaps();
        say('已换成这本账：拉下来 ' + r.pulled + ' 条单据' + (r.cfg ? '、' + r.cfg + ' 项账套设置' : ''), 'ok');
        try { if (window.FBApp && FBApp.rerender) FBApp.rerender(); } catch (e) { }
      }).catch(function (e) { say('换账失败：' + e.message, 'err'); });
    });

    (q('#muNew') || {}).addEventListener && q('#muNew').addEventListener('click', function () {
      var nm = String((q('#muBookName') || {}).value || '').trim() || '我的账本';
      FB.muCreateBook(nm).then(function (b) {
        loadBooks(); refresh(); loadSnaps(); say('建好了：' + b.name + '（本地数据会在第一次同步时推上去）', 'ok');
      }).catch(function (e) { say('建账失败：' + e.message, 'err'); });
    });

    function doSync() {
      say('同步中…');
      FB.muSync().then(function (r) {
        if (r.skipped) { say('上一次同步还没结束', 'err'); return; }
        var s = '同步完成：推上去 ' + r.pushed + ' 条，别人改了 ' + r.pulled + ' 条';
        if (r.conflicts && r.conflicts.length) {
          /* v243：冲突条目不推本地、以云端版本为准；v247 区分「关账月被拒」和「被别人先改」 */
          var closedN = r.conflicts.filter(function (x) { return x.reason === 'closed'; }).length;
          var otherN = r.conflicts.length - closedN;
          var bits = [];
          if (closedN) bits.push(closedN + ' 条落在已关账月份，改动已作废（以云端版本为准）');
          if (otherN) bits.push(otherN + ' 条别人先改了，本次不覆盖（已用云端版本）');
          s += '；' + bits.join('；');
          toast('有 ' + r.conflicts.length + ' 条改动没提交：' + bits.join('；'), 'warn');
        }
        say(s, r.conflicts && r.conflicts.length ? 'err' : 'ok');
        refresh(); loadAudit();
        if (r.pulled) { try { if (window.FBApp && FBApp.rerender) FBApp.rerender(); } catch (e) { } }
      }).catch(function (e) { say('同步失败：' + e.message, 'err'); });
    }
    (q('#muSync') || {}).addEventListener && q('#muSync').addEventListener('click', doSync);

    (q('#muPull') || {}).addEventListener && q('#muPull').addEventListener('click', function () {
      say('拉取中…');
      FB.muPull().then(function (r) {
        say('拉到 ' + r.pulled + ' 条别人的改动' + (r.cfg ? '、' + r.cfg + ' 项账套设置' : ''), 'ok');
        refresh(); loadAudit();
      }).catch(function (e) { say('拉取失败：' + e.message, 'err'); });
    });

    (q('#muAuto') || {}).addEventListener && q('#muAuto').addEventListener('change', function () {
      FB.muSetCfg({ auto: !!q('#muAuto').checked });
      say(q('#muAuto').checked ? '已开：每次保存后自动同步' : '已关：手动点「立即同步」', 'ok');
    });

    (q('#muMemAdd') || {}).addEventListener && q('#muMemAdd').addEventListener('click', function () {
      var e2 = String((q('#muMemEmail') || {}).value || '').trim();
      var r2 = (q('#muMemRole') || {}).value || 'viewer';
      if (!e2) { say('填对方邮箱', 'err'); return; }
      FB.muAddMember(e2, r2).then(function (m) {
        say('已加入：' + (m.name || m.email) + '（' + (MU_ROLE_NAME[m.role] || m.role) + '）', 'ok');
        loadMembers();
      }).catch(function (e) { say('加入失败：' + e.message, 'err'); });
    });

    (q('#muAudit') || {}).addEventListener && q('#muAudit').addEventListener('click', loadAudit);

    (q('#muSnaps') || {}).addEventListener && q('#muSnaps').addEventListener('click', loadSnaps);

    (q('#muSnapSave') || {}).addEventListener && q('#muSnapSave').addEventListener('click', function () {
      if (!FB.muSaveSnapshot) { say('这台服务器没有快照功能', 'err'); return; }
      say('正在存快照…');
      FB.muSaveSnapshot().then(function (r) {
        say('已存一份快照' + (r.count != null ? '（' + r.count + ' 条单据' : '') + (r.bytes ? '，' + snapSize(r.bytes) + '）' : (r.count != null ? '）' : '')), 'ok');
        loadSnaps();
      }).catch(function (e) { say('存快照失败：' + e.message, 'err'); });
    });

    (q('#muRoleEdit') || {}).addEventListener && q('#muRoleEdit').addEventListener('click', function () { loadRoles(); });

    /* v251：先拿账本（带 caps），再按新能力加载各区块 */
    if (FB.muLoggedIn()) Promise.resolve(loadBooks()).then(function () { loadMembers(); loadRoles(); loadAudit(); loadSnaps(); });
    refresh();
  }

  /* 保存后自动同步：钩在 onSaved 上（与本地同步的钩子链式共存，谁都不会覆盖谁） */
  (function hookMuAutoSync() {
    if (typeof FB.onSaved !== 'function' || FB.onSaved._muHooked) return;
    var orig = FB.onSaved;
    var wrapped = function () {
      try { orig.apply(this, arguments); } catch (e) { console.warn('[保存后钩子] 原处理器报错', e); }
      try {
        var c = FB.muCfg();
        if (c.auto && c.token && c.bookId) {
          FB.muSync().catch(function (e2) { console.warn('[多用户同步] 保存后自动同步失败：' + ((e2 && e2.message) || e2)); });
        }
      } catch (e) { console.warn('[多用户同步] 保存后钩子装配失败', e); }
    };
    wrapped._muHooked = true;
    FB.onSaved = wrapped;
  })();
