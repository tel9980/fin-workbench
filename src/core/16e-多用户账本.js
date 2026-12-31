  /* ============================================================
   * v242 · 多用户账本（B 档 · Cloudflare Worker + D1）
   *
   * 和上面的「云备份」不是一回事：
   *   · 云备份（v208）= 整本加密后覆盖上传，一台设备一份，换设备得手动下载；
   *   · 多用户账本（这一层）= 登录后按单据增量提交，两个人各改各的单子互不覆盖，
   *     改到同一张会明确告诉你「这张被别人改了」，服务端还留一条审计。
   *
   * 关键设计（改了就不成立）：
   *   · 仍然不做「整本 PUT」。每次只提交变动的单据（create / update / delete + version）。
   *   · 本地记一份「同步快照」：每个单据上次同步时的服务端 version + 内容指纹。
   *     每次同步拿当前数据跟快照比，算出增量 —— 不需要在每个写点上打补丁。
   *   · 冲突（别人先改了同一张）不静默：采用云端最新版 + toast 告诉你哪几条。
   *   · 快照 / 登录态存独立 localStorage key，不进账套数据（不会随备份进云）。
   * ============================================================ */

  var MU_URL = 'https://fin-workbench-cloud.tel9980.workers.dev';
  var MU_CFG_KEY = 'FIN_WORKBENCH_MU_V1';

  function muDefaultCfg() {
    return { url: MU_URL, token: '', uid: '', email: '', name: '', bookId: '', role: '', caps: null, seq: 0, lastAt: '', lastErr: '', snap: null, auto: true };
  }

  function muCfg() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(MU_CFG_KEY) || 'null'); } catch (e) { }
    var out = muDefaultCfg();
    if (raw && typeof raw === 'object') {
      Object.keys(out).forEach(function (k) { if (raw[k] != null) out[k] = raw[k]; });
    }
    return out;
  }

  function muSetCfg(patch) {
    var cur = muCfg();
    patch = patch || {};
    Object.keys(patch).forEach(function (k) { if (k in cur) cur[k] = patch[k]; });
    try { localStorage.setItem(MU_CFG_KEY, JSON.stringify(cur)); } catch (e) { }
    return cur;
  }

  function muLoggedIn() { var c = muCfg(); return !!(c.token && c.bookId); }
  function muUrl(opt) { return String((opt && opt.url) || muCfg().url || MU_URL).replace(/\/+$/, ''); }

  function muHttp(opt) {
    var f = (opt && opt.fetch) || ((typeof fetch === 'function') ? fetch : null);
    return f;
  }

  /* 统一请求：自动带 token、解析 JSON、错误带上服务端文案 */
  function muCall(method, path, body, opt) {
    var f = muHttp(opt);
    if (!f) return Promise.reject(new Error('这个浏览器不支持联网（需要 https 或 localhost 打开）'));
    var c = muCfg();
    var headers = { 'Content-Type': 'application/json' };
    if (c.token) headers.Authorization = 'Bearer ' + c.token;
    return f(muUrl(opt) + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var e = new Error((j && j.error) || ('请求失败 HTTP ' + r.status));
          e.status = r.status; e.data = j;
          throw e;
        }
        return j;
      });
    });
  }

  function muSignup(email, pwd, name, opt) {
    var body = { email: email, password: pwd, name: name || '' };
    /* v245：只有传了验证码才带上（老后端不认识 code 会忽略，新后端没开验证也不看） */
    if (opt && opt.code) body.code = opt.code;
    return muCall('POST', '/v1/signup', body, opt).then(function (j) {
      muSetCfg({ token: j.token, uid: j.user.uid, email: j.user.email, name: j.user.name, lastErr: '' });
      return j.user;
    }).catch(function (e) { muSetCfg({ lastErr: String(e.message || e) }); throw e; });
  }

  function muLogin(email, pwd, opt) {
    return muCall('POST', '/v1/login', { email: email, password: pwd }, opt).then(function (j) {
      muSetCfg({ token: j.token, uid: j.user.uid, email: j.user.email, name: j.user.name, lastErr: '' });
      return j.user;
    }).catch(function (e) { muSetCfg({ lastErr: String(e.message || e) }); throw e; });
  }

  /* ── v245：邮箱验证码 / 找回密码 ──────────────────────────────────────── */
  function muConfig(opt) {
    return muCall('GET', '/v1/config', undefined, opt).then(function (j) {
      return { verifyEmail: !!(j && j.verifyEmail), mailConfigured: !!(j && j.mailConfigured) };
    });
  }
  /* 要注册验证码（不需要登录）。skipped=true 表示服务端根本没开验证，可直接注册 */
  function muSendSignupCode(email, opt) {
    return muCall('POST', '/v1/signup/code', { email: email }, opt).then(function (j) { return j || {}; });
  }
  /* 忘记密码：发码（无论邮箱是否存在都成功） */
  function muForgotPassword(email, opt) {
    return muCall('POST', '/v1/password/forgot', { email: email }, opt).then(function (j) { return j || {}; });
  }
  /* 用验证码重设密码；成功后所有设备下线（本地 token 也清掉） */
  function muResetPassword(email, code, newPwd, opt) {
    return muCall('POST', '/v1/password/reset', { email: email, code: code, password: newPwd }, opt)
      .then(function (j) {
        muSetCfg({ token: '', lastErr: '' });
        return j || {};
      });
  }

  function muLogout(opt) {
    var c = muCfg();
    var done = c.token ? muCall('POST', '/v1/logout', {}, opt).catch(function () { }) : Promise.resolve();
    return done.then(function () {
      muSetCfg({ token: '', uid: '', email: '', name: '', bookId: '', role: '', caps: null, seq: 0, snap: null, lastAt: '' });
      return true;
    });
  }

  function muChangePassword(oldPwd, newPwd, opt) {
    if (String(newPwd || '').length < 8) return Promise.reject(new Error('新密码至少 8 位'));
    return muCall('POST', '/v1/password', { oldPassword: oldPwd, newPassword: newPwd }, opt).then(function (j) { return j.ok; });
  }

  function muBooks(opt) {
    return muCall('GET', '/v1/books', undefined, opt).then(function (j) { return j.books || []; });
  }

  function muCreateBook(name, opt) {
    return muCall('POST', '/v1/books', { name: name }, opt).then(function (j) {
      muSetCfg({ bookId: j.book.id, role: j.book.role || 'owner', caps: null, seq: 0, snap: {} });
      return j.book;
    });
  }

  function muBindBook(bookId) {
    muSetCfg({ bookId: bookId, role: '', caps: null, seq: 0, snap: {} });
    return muCfg();
  }

  /* v247：加入 / 切换到另一本云端账本 —— 本机现有账套会被清空，整本以云端为准。
     v246 的「用这本」只换了 bookId 就让人点同步：本机原来那本（比如另一家公司的演示账）还躺在 db 里，
     同步时 seq=0 全量拉云端，同时 muDiff 拿空快照把本地这些单据全当「新增」推上去 ——
     两本账的单据混进同一本云账，而且客户端 create 撞上服务端已存在的 id 就报冲突、不覆盖，后落地者乱套。
     现在：本机换一本空白账套 → 给各配置段先记一份「当前指纹」占位（空本不会把配置推上去）→
     以 seq=0 全量拉云端。不同账本之间是「换一本」，不是「合并」。 */
  function muJoinBook(bookId, opt) {
    if (!bookId) return Promise.reject(new Error('没选账本'));
    var c = muCfg();
    if (c.bookId === bookId && (c.seq || 0) > 0) return Promise.resolve({ same: true, pulled: 0, cfg: 0, seq: c.seq });
    try { muSetCfg({ auto: false }); save(true); } catch (e) { }   // 先存旧账，别在本机切换途中触发自动同步
    var nid = 'b' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    curBook = nid;
    try { localStorage.setItem(CUR_KEY, nid); } catch (e) { }
    db = freshDB();
    db.meta.seeded = true;
    db.meta.demo = false;
    db.meta.dataEnd = '';
    db.meta.minCash = 0;
    try { db.meta.bookStart = new Date().toISOString().slice(0, 7); } catch (e) { }
    db.settings.brand = '单机版 · 自建账套';
    db.settings.bookName = '';
    undoStack = [];
    closedBlocked = null;
    var snap = {};
    MU_BOOK_ALL.forEach(function (id) { snap[MU_BOOK + '|' + id] = { v: 0, h: muHashVal(muBookLocal(id)) }; });
    muSetCfg({ bookId: bookId, role: '', caps: null, seq: 0, snap: snap, auto: c.auto !== false });
    return muPull(opt).then(function (q) {
      return { same: false, pulled: q.pulled, cfg: q.cfg || 0, seq: q.seq };
    });
  }

  function muMembers(opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('GET', '/v1/books/' + c.bookId + '/members', undefined, opt).then(function (j) { return j.members || []; });
  }

  function muAddMember(email, role, opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('POST', '/v1/books/' + c.bookId + '/members', { email: email, role: role }, opt).then(function (j) { return j.member; });
  }

  function muDelMember(uid, opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('DELETE', '/v1/books/' + c.bookId + '/members/' + uid, undefined, opt).then(function (j) { return j; });
  }

  /* v244：改成员角色 / 转让所有者 / 登出所有设备 */
  function muSetMemberRole(uid, role, opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('PATCH', '/v1/books/' + c.bookId + '/members/' + uid, { role: role }, opt).then(function (j) { return j; });
  }

  function muTransferOwner(uid, opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('POST', '/v1/books/' + c.bookId + '/members/' + uid + '/transfer', undefined, opt).then(function (j) { return j; });
  }

  function muLogoutAll(opt) {
    return muCall('POST', '/v1/logout-all', undefined, opt).then(function (j) {
      muSetCfg({ token: '', bookId: '', role: '', caps: null, seq: 0, snap: {} });
      return j;
    });
  }

  /* v250：列本账 5 个角色的能力模板（谁都能看 —— 连出纳也该知道自己能看哪些模块） */
  function muRoles(opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('GET', '/v1/books/' + c.bookId + '/roles', undefined, opt).then(function (j) {
      return j.roles || [];
    });
  }
  /* v250：改某个角色的能力模板（只所有者 / 超级管理员能改；改的是模板，影响所有担任这个角色的人） */
  function muSetRole(roleId, caps, opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    return muCall('PATCH', '/v1/books/' + c.bookId + '/roles', { role: roleId, ...caps }, opt)
      .then(function (j) { return j; });
  }

  function muAudit(opt2, opt) {
    var c = muCfg();
    if (!c.bookId) return Promise.reject(new Error('还没绑定账本'));
    var qs = [];
    if (opt2 && opt2.from) qs.push('from=' + encodeURIComponent(opt2.from));
    if (opt2 && opt2.to) qs.push('to=' + encodeURIComponent(opt2.to));
    if (opt2 && opt2.uid) qs.push('uid=' + encodeURIComponent(opt2.uid));
    qs.push('limit=' + ((opt2 && opt2.limit) || 200));
    return muCall('GET', '/v1/books/' + c.bookId + '/audit?' + qs.join('&'), undefined, opt).then(function (j) { return j.audit || []; });
  }

  /* 内容指纹：用来判断「这条本地改过没有」。字段顺序无所谓，排序后取 JSON。 */
  function muHash(rec) {
    try {
      var keys = Object.keys(rec || {}).sort(), o = {};
      keys.forEach(function (k) { o[k] = rec[k]; });
      var s = JSON.stringify(o), h = 5381;
      for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
      return h.toString(36) + ':' + s.length;
    } catch (e) { return 'err'; }
  }

  /* ── v247：账套级配置（期初 / 税率 / 预算 / 关账 / 年结 / 字段维度）纳入同步 ──────────
     以前多用户只同步 db.records 里的单据：db.opening、db.reports、db.budgets、db.targets、
     db.closings、db.yearClose、db.fields/dims/dimOptions 全在本机 localStorage —— 同一本账
     老板电脑按 118 万期初和 25% 税率算、会计电脑按 0 和默认税率算，两份报表对不上；本机关了账
     别人那台照样能改已关账月份。
     现在这些段以 mod='__book'、id=段名 的整段记录进 records（跟单据同一套 version + 审计），
     服务端 apply 也按 closings 拦已关账月。个人偏好（navOrder、guideSeen、wizard、claimHabits、
     archives、series、audit）不同步 —— 它们本来就不属于「这本账」的公共口径。 */
  var MU_BOOK = '__book';
  var MU_BOOK_SECTIONS = ['opening', 'reports', 'budgets', 'targets', 'closings', 'yearClose', 'fields', 'dims',
    'dimOptions', 'templates', 'materials', 'partyTags', 'ownerSnaps', 'ownerHeads', 'adjust', 'voucherAck',
    'nettings', 'aliases'];
  var MU_BOOK_META = ['bookStart', 'dataEnd', 'demo', 'minCash'];
  var MU_BOOK_SETTINGS = ['title', 'subtitle', 'brand', 'bookName', 'allowClosedEdit'];
  var MU_BOOK_ALL = MU_BOOK_SECTIONS.concat(['meta', 'settings']);

  /* 本机这一段的值（meta / settings 只挑公共字段，不带本机个人偏好） */
  function muBookLocal(id) {
    if (id === 'meta') {
      var m = {};
      MU_BOOK_META.forEach(function (k) { if (db.meta && db.meta[k] !== undefined) m[k] = db.meta[k]; });
      return m;
    }
    if (id === 'settings') {
      var s = {};
      MU_BOOK_SETTINGS.forEach(function (k) { if (db.settings && db.settings[k] !== undefined) s[k] = db.settings[k]; });
      return s;
    }
    var v = db[id];
    return v === undefined ? null : v;
  }

  /* 服务端 / 别人的这一段写回本机（只回写公共字段，本机私有的不动） */
  function muBookSet(id, val) {
    if (id == null || val == null) return;
    if (id === 'meta') {
      db.meta = db.meta || {};
      MU_BOOK_META.forEach(function (k) { if (typeof val === 'object' && k in val) db.meta[k] = val[k]; });
      return;
    }
    if (id === 'settings') {
      db.settings = db.settings || {};
      MU_BOOK_SETTINGS.forEach(function (k) { if (typeof val === 'object' && k in val) db.settings[k] = val[k]; });
      return;
    }
    if (MU_BOOK_SECTIONS.indexOf(id) < 0) return;
    try { db[id] = JSON.parse(JSON.stringify(val)); } catch (e) { db[id] = val; }
  }

  /* 稳定序列化（key 递归排序）：同一个配置在不同设备上字段顺序可能不同，直接 stringify 指纹会不一样 */
  function muStable(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(muStable).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
      .map(function (k) { return JSON.stringify(k) + ':' + muStable(v[k]); }).join(',') + '}';
  }
  function muHashVal(v) {
    var s = muStable(v), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + ':' + s.length;
  }
  /* v251：以服务端下发的实际能力（caps）为准 —— 本账自定义过角色模板时，
     「会计能改配置」未必成立；caps 还没拿到（老后端 / 首拉前）才退回按角色名判断。 */
  function muCfgKey(caps) {
    if (!caps) return '';
    var mods = caps.mods === '*' ? '*' : (Array.isArray(caps.mods) ? caps.mods.slice().sort().join(',') : '');
    var rm = caps.readMods === '*' ? '*' : (Array.isArray(caps.readMods) ? caps.readMods.slice().sort().join(',') : '');
    return [caps.read ? 1 : 0, caps.write ? 1 : 0, caps.audit ? 1 : 0, caps.admin ? 1 : 0, caps.owner ? 1 : 0, mods, rm].join('|');
  }
  function muCfgWritable() {
    var c = muCfg();
    if (c.caps) {
      if (!c.caps.write) return false;
      return c.caps.mods === '*' || (Array.isArray(c.caps.mods) && c.caps.mods.indexOf(MU_BOOK) >= 0);
    }
    var r = c.role;
    return !r || r === 'owner' || r === 'accountant' || r === 'admin';
  }

  /* 拿当前 db.records 跟快照比，算出要提交的增量 */
  function muDiff(snap) {
    snap = snap || {};
    var ops = [], seen = {};
    var recs = (db && db.records) || {};
    Object.keys(recs).forEach(function (mod) {
      var arr = recs[mod] || [];
      for (var i = 0; i < arr.length; i++) {
        var r = arr[i];
        if (!r || !r.id) continue;
        var key = mod + '|' + r.id;
        seen[key] = 1;
        var h = muHash(r);
        var old = snap[key];
        if (!old) { ops.push({ action: 'create', mod: mod, id: r.id, data: r }); }
        else if (old.h !== h) { ops.push({ action: 'update', mod: mod, id: r.id, version: old.v, data: r }); }
      }
    });
    /* v247：账套级配置也跟单据一样比指纹、走 create / update（mod='__book'，id=段名，整段一条） */
    if (muCfgWritable()) {
      MU_BOOK_ALL.forEach(function (id) {
        var val = muBookLocal(id);
        if (val === undefined || val === null) return;
        var key = MU_BOOK + '|' + id;
        seen[key] = 1;
        var h = muHashVal(val);
        var old = snap[key];
        if (!old) { ops.push({ action: 'create', mod: MU_BOOK, id: id, data: val }); }
        else if (old.h !== h) { ops.push({ action: 'update', mod: MU_BOOK, id: id, version: old.v, data: val }); }
      });
    } else {
      MU_BOOK_ALL.forEach(function (id) { seen[MU_BOOK + '|' + id] = 1; });
    }
    Object.keys(snap).forEach(function (key) {
      if (seen[key]) return;
      if (key.indexOf(MU_BOOK + '|') === 0) return;   // 配置段只增改不删
      var p = key.split('|');
      ops.push({ action: 'delete', mod: p[0], id: p[1], version: snap[key].v });
    });
    return ops;
  }

  var muNeedRebuild = false;   // 同步过程中本机 db 被改过（回滚了被关账拦下的改动 / 采纳了别人的配置）

  /* 把服务端返回的 applied / conflicts 记回快照 */
  function muApplySnap(snap, ops, applied, conflicts) {
    snap = snap || {};
    applied.forEach(function (a) {
      var key = a.mod + '|' + a.id;
      if (a.mod === MU_BOOK) { snap[key] = { v: a.version, h: muHashVal(muBookLocal(a.id)) }; return; }
      var rec = null, arr = (db.records[a.mod] || []);
      for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === a.id) { rec = arr[i]; break; }
      snap[key] = { v: a.version, h: rec ? muHash(rec) : '' };
    });
    (conflicts || []).forEach(function (cf) {
      var key = cf.mod + '|' + cf.id;
      /* v247 账套级配置冲突：别人先设过 / 先改了 → 以云端为准写回本机；没权限写配置的（出纳）记一笔别再推 */
      if (cf.mod === MU_BOOK) {
        if (cf.data != null) {
          muBookSet(cf.id, cf.data);
          snap[key] = { v: cf.version != null ? cf.version : 0, h: muHashVal(cf.data) };
          muNeedRebuild = true;
        } else if (cf.reason === 'no-permission' || cf.reason === 'bad-config') {
          snap[key] = { v: 0, h: muHashVal(muBookLocal(cf.id)) };
        } else {
          snap[key] = { v: cf.version != null ? cf.version : 1, h: '' };
        }
        return;
      }
      /* v247 关账月锁：服务端拒收（那台设备已经关了账）。以云端为准回滚本地改动；
         cf.data 为空说明这是一条新增单 —— 直接把它从本地删掉。 */
      if (cf.reason === 'closed') {
        var arr0 = (db.records[cf.mod] || []), at0 = -1;
        for (var j0 = 0; j0 < arr0.length; j0++) if (arr0[j0] && arr0[j0].id === cf.id) { at0 = j0; break; }
        if (cf.data != null) {
          if (at0 >= 0) arr0[at0] = cf.data; else arr0.push(cf.data);
          snap[key] = { v: cf.version != null ? cf.version : 0, h: muHash(cf.data) };
        } else {
          if (at0 >= 0) arr0.splice(at0, 1);
          delete snap[key];
        }
        muNeedRebuild = true;
        return;
      }
      /* v243 修：这里原来把 h 写成空串，下一轮 muDiff 拿空指纹和本地记录一比必然「有改动」，
         于是把被服务端判为冲突的那条**又推一次**，最后反而是本地覆盖云端 ——
         和界面提示「已采用云端版本」正好相反，两个人同时改会互相盖。
         现在记下本地当前指纹（h = 本地内容哈希），表示「这条已经处理过、别再推」，
         真正的内容以随后 muPull 拉到的云端版本为准（pull 会用云端 data 覆盖本地并重记指纹）。 */
      /* v249 修：stale / exists 冲突时服务端会把云端那份 data 一起带回来。
         以前这里只把快照记成「云端版本 + 本地哈希」—— 版本和内容描述的不是同一份东西，
         只要随后那轮 pull 没拉到这条（v249 之前游标会跳号），下次改任何字段就会拿
         云端版本号把本地内容推上去，静默盖掉别人的改动。
         现在：带 data 就以云端为准覆盖本地并重记指纹；不带 data（missing）说明云端已删，
         把本地那条也删掉 —— 以前只删指纹、留着本地记录，下一轮 muDiff 会当成新单
         重新 create，服务端把 deleted=1 又改回 0，别人删的单就「复活」了。 */
      var rec = null, arr = (db.records[cf.mod] || []);
      for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === cf.id) { rec = arr[i]; break; }
      if (cf.data != null) {
        if (rec) arr[i] = cf.data; else arr.push(cf.data);
        try { if (cf.data && typeof cf.data === 'object') cf.data._by = cf.data._by || ''; } catch (e) { }
        snap[key] = { v: cf.version != null ? cf.version : 0, h: muHash(cf.data) };
        muNeedRebuild = true;
      } else if (cf.reason === 'missing') {
        if (rec) arr.splice(i, 1);
        delete snap[key];
        muNeedRebuild = true;
      } else if (cf.version != null) {
        snap[key] = { v: cf.version, h: rec ? muHash(rec) : '' };
      } else {
        delete snap[key];
      }
    });
    return snap;
  }

  /* 把一批已经算好的增量分成 ≤400 条一捆提交上去（muPush 与 v248「恢复快照」共用）。
     bid 为一整轮锁死的账本；每批回来把 applied/conflicts 记回快照、推进 seq。 */
  function muSubmitOps(ops, bid, opt) {
    var c = muCfg();
    var snap = c.snap || {}, seq = c.seq || 0;
    var batches = [], cur = [];
    ops.forEach(function (o) {
      cur.push(o);
      if (cur.length >= 400) { batches.push(cur); cur = []; }
    });
    if (cur.length) batches.push(cur);

    var applied = [], conflicts = [];
    var chain = Promise.resolve();
    batches.forEach(function (b) {
      chain = chain.then(function () {
        return muCall('POST', '/v1/books/' + bid + '/apply', { ops: b }, opt).then(function (j) {
          applied = applied.concat(j.applied || []);
          conflicts = conflicts.concat(j.conflicts || []);
          /* v249：这里**不能**拿 apply 返回的 seq 当拉取游标。
             apply 回的是「本批最后用到的号」，不是「全局已经发到哪」；
             而 muSync 是先推后拉 —— 一旦把游标置成自己的号，别人在它之前写的
             那些号（还没拉过）就永远漏掉了。游标只由 muPull 推进。 */
          snap = muApplySnap(snap, b, j.applied || [], j.conflicts || []);
          muSetCfg({ snap: snap, seq: seq });
        });
      });
    });
    return chain.then(function () {
      if (muNeedRebuild) {
        muNeedRebuild = false;
        try { rebuildMonths(); rebuildAllSeries(); save(true); } catch (e) { softFail('同步推送后重建月份与序列', e); }
      }
      muSetCfg({ lastAt: new Date().toISOString(), lastErr: '' });
      return { ops: ops.length, applied: applied, conflicts: conflicts, seq: seq };
    }).catch(function (e) {
      muSetCfg({ lastErr: String(e.message || e) });
      throw e;
    });
  }

  /* 提交增量（不含拉取） */
  function muPush(opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    var bid = c.bookId;   // v247：整轮推送锁死这一本，别在半路切了账套把旧账推到新账里
    var ops = muDiff(c.snap || {});
    if (!ops.length) return Promise.resolve({ ops: 0, applied: [], conflicts: [] });
    return muSubmitOps(ops, bid, opt);
  }

  /* v248：云端快照列表（给「找回旧数据」用；服务端每日自动存一份 + 手动快照） */
  function muSnapshots(opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    return muCall('GET', '/v1/books/' + c.bookId + '/snapshots', undefined, opt).then(function (j) {
      return j.snapshots || [];
    });
  }

  /* v248：手动存一份云端快照（恢复前的「退路」；服务端只留最近 40 份） */
  function muSaveSnapshot(opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    if (!muCfgWritable()) return Promise.reject(new Error('只有账本所有者 / 会计能存快照'));
    return muCall('POST', '/v1/books/' + c.bookId + '/snapshot', {}, opt).then(function (j) { return j || {}; });
  }

  /* v248：把云端某份快照恢复成本机当前内容，并作为一批「普通单据增量」推回云端。
     以前只能由服务端定时/接口留快照，界面上没法用它 —— 出事了找不回来。
     快照里记的是 records（单据 + mod='__book' 的账套配置）。恢复 = 和本地逐条比：
       快照有、本地没有 → 新增；两边都有且内容不同 → 用快照内容 update（版本用同步记录里的）；
       本地有、快照没有 → 删除（退回到快照那一刻还没有的状态）；__book 配置只增改不删。
     恢复前先推一次本地改动、拉一次别人的，保证版本号与快照对得上；恢复本身走正常 apply，
     权限与「关账月不许改」照样生效（该月已关账的新增/改删会被服务端拒，回来后以云端为准）。
     返回 { ops, applied, conflicts, pulled, seq }，conflicts 的 reason 同 muSync。 */
  function muRestoreSnapshot(sid, opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    if (!muCfgWritable()) return Promise.reject(new Error('只有账本所有者 / 会计能恢复快照'));
    var bid = c.bookId;
    return muPush(opt).then(function () { return muPull(opt); }).then(function () {
      return muCall('GET', '/v1/books/' + bid + '/snapshots/' + encodeURIComponent(sid), undefined, opt);
    }).then(function (j) {
      var d = j && j.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }
      var recs = (d && d.records) || [];
      var snap = muCfg().snap || {};
      var ops = [], seen = {}, nCfg = 0, nRec = 0;
      recs.forEach(function (r) {
        if (!r || !r.mod || !r.id) return;
        var data = r.data;
        if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
        if (data == null) return;
        var key = r.mod + '|' + r.id;
        seen[key] = 1;
        var old = snap[key];
        if (r.mod === MU_BOOK) {
          if (MU_BOOK_ALL.indexOf(r.id) < 0) return;
          if (muHashVal(muBookLocal(r.id)) === muHashVal(data)) return;
          muBookSet(r.id, data);
          ops.push(old ? { action: 'update', mod: MU_BOOK, id: r.id, version: old.v, data: data }
            : { action: 'create', mod: MU_BOOK, id: r.id, data: data });
          nCfg += 1;
          return;
        }
        db.records = db.records || {};
        var arr = db.records[r.mod] = db.records[r.mod] || [], at = -1;
        for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === r.id) { at = i; break; }
        if (at < 0) {
          arr.push(data);
          ops.push({ action: 'create', mod: r.mod, id: r.id, data: data });
          nRec += 1;
        } else if (muHash(arr[at]) !== muHash(data)) {
          ops.push({ action: 'update', mod: r.mod, id: r.id, version: old ? old.v : 0, data: data });
          arr[at] = data;
          nRec += 1;
        }
      });
      Object.keys(db.records || {}).forEach(function (mod) {
        var arr = db.records[mod] || [];
        for (var i = arr.length - 1; i >= 0; i--) {
          var r = arr[i]; if (!r || !r.id) continue;
          var key = mod + '|' + r.id;
          if (seen[key]) continue;
          var old = snap[key];
          if (!old) continue;   // 没同步过的新单留给正常推送，不当成「要删」
          ops.push({ action: 'delete', mod: mod, id: r.id, version: old.v });
          arr.splice(i, 1);
          nRec += 1;
        }
      });
      muSetCfg({ lastErr: '' });
      if (ops.length) muNeedRebuild = true;
      var done = function (r) {
        return muPull(opt).then(function (q) {
          return { ops: r.ops, applied: r.applied, conflicts: r.conflicts, pulled: q.pulled, seq: muCfg().seq || 0,
            snapshot: { id: sid, at: j.at || (d && d.at) || '', rec: nRec, cfg: nCfg } };
        });
      };
      if (!ops.length) return done({ ops: 0, applied: [], conflicts: [] });
      return muSubmitOps(ops, bid, opt).then(done);
    });
  }

  /* 拉增量并合并进本地 db（改完要 rebuildMonths + 落盘） */
  function muPull(opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    var bid = c.bookId;   // v247：整轮拉取锁死同一本
    var snap = c.snap || {};
    var since = c.seq || 0;
    db.records = db.records || {};
    var total = 0, cfgN = 0, lastSeq = since, guard = 0, roleFixed = false;
    /* v244：服务端可能一次只给一页（hasMore）。以前直接拿 j.seq 当最终游标，
       中间被截断的页就跳过了。现在循环续拉，直到 hasMore=false 才停。 */
    function page() {
      guard += 1;
      if (guard > 200) return Promise.resolve();   // 死循环保险
      return muCall('GET', '/v1/books/' + bid + '/records?since=' + lastSeq, undefined, opt).then(function (j) {
        /* v249 / v251：角色或能力变了（本账自定义过角色模板）就从头重拉一遍 ——
           游标是「这个角色看到哪了」，换了视角，旧游标就不作数了。 */
        var capsNow = j.caps || null;
        var capsChanged = !!capsNow && !!c.caps && muCfgKey(capsNow) !== muCfgKey(c.caps);
        var roleChanged = !!(j.role && c.role && j.role !== c.role);
        if (!c.caps && capsNow) {          // 老本地配置升级：先收下能力，不必重拉
          c.caps = capsNow;
          muSetCfg({ caps: capsNow });
        } else if (!roleFixed && (roleChanged || capsChanged)) {
          roleFixed = true;
          if (j.role) c.role = j.role;
          if (capsNow) c.caps = capsNow;
          muSetCfg({ role: c.role, caps: c.caps, seq: 0 });
          lastSeq = 0;
          return page();
        }
        var recs = j.records || [];
        recs.forEach(function (r) {
          /* v247 账套级配置也是 records 里的一行（mod='__book'），但不进 db.records，写回对应配置段 */
          if (r.mod === MU_BOOK) {
            if (r.deleted) { delete snap[MU_BOOK + '|' + r.id]; muNeedRebuild = true; return; }
            muBookSet(r.id, r.data);
            snap[MU_BOOK + '|' + r.id] = { v: r.version, h: muHashVal(r.data) };
            cfgN += 1;
            return;
          }
          db.records[r.mod] = db.records[r.mod] || [];
          var arr = db.records[r.mod], at = -1;
          for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === r.id) { at = i; break; }
          if (r.deleted) {
            if (at >= 0) arr.splice(at, 1);
            delete snap[r.mod + '|' + r.id];
            return;
          }
          if (at >= 0) arr[at] = r.data; else arr.push(r.data);
          try { if (r.data && typeof r.data === 'object') r.data._by = r.data._by || ''; } catch (e) { }
          snap[r.mod + '|' + r.id] = { v: r.version, h: muHash(r.data) };
        });
        total += recs.filter(function (r) { return r.mod !== MU_BOOK; }).length;
        var advanced = j.seq != null ? j.seq : lastSeq;
        if (j.hasMore && advanced > lastSeq) { lastSeq = advanced; return page(); }
        lastSeq = advanced;
      });
    }
    return page().then(function () {
      var dirty = !!(total || cfgN || muNeedRebuild);
      muNeedRebuild = false;
      muSetCfg({ seq: lastSeq, snap: snap, lastAt: new Date().toISOString(), lastErr: '' });
      if (dirty) { try { rebuildMonths(); rebuildAllSeries(); save(true); } catch (e) { softFail('同步拉取后重建月份与序列', e); } }
      return { pulled: total, cfg: cfgN, seq: lastSeq };
    }).catch(function (e) {
      muSetCfg({ lastErr: String(e.message || e) });
      throw e;
    });
  }

  /* 一次同步 = 先推本地改动，再拉别人的改动 */
  var muBusy = false;
  function muSync(opt) {
    if (muBusy) return Promise.resolve({ skipped: true });
    muBusy = true;
    return muPush(opt).then(function (p) {
      return muPull(opt).then(function (q) {
        muBusy = false;
        return { pushed: p.ops, applied: p.applied.length, conflicts: p.conflicts, pulled: q.pulled, cfg: q.cfg || 0 };
      });
    }).catch(function (e) { muBusy = false; throw e; });
  }

  function muStatusText() {
    var c = muCfg();
    if (!c.token) return '还没登录（登录后各台设备记的是同一本账）';
    var who = (c.name || c.email || '已登录');
    if (!c.bookId) return who + ' · 还没绑定账本';
    if (!c.lastAt) return who + ' · 已绑定账本「' + (c.bookId) + '」 · 还没同步过';
    var at = '';
    try { at = new Date(c.lastAt).toLocaleString('zh-CN'); } catch (e) { at = String(c.lastAt); }
    return who + ' · 上次同步 ' + at + ' · 序 ' + c.seq + (c.lastErr ? ' · 上次失败：' + c.lastErr : '');
  }
