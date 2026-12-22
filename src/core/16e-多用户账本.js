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
    return { url: MU_URL, token: '', uid: '', email: '', name: '', bookId: '', seq: 0, lastAt: '', lastErr: '', snap: null, auto: true };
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
      muSetCfg({ token: '', uid: '', email: '', name: '', bookId: '', seq: 0, snap: null, lastAt: '' });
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
      muSetCfg({ bookId: j.book.id, seq: 0, snap: {} });
      return j.book;
    });
  }

  function muBindBook(bookId) {
    muSetCfg({ bookId: bookId, seq: 0, snap: {} });
    return muCfg();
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
      muSetCfg({ token: '', bookId: '', seq: 0, snap: {} });
      return j;
    });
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
    Object.keys(snap).forEach(function (key) {
      if (seen[key]) return;
      var p = key.split('|');
      ops.push({ action: 'delete', mod: p[0], id: p[1], version: snap[key].v });
    });
    return ops;
  }

  /* 把服务端返回的 applied / conflicts 记回快照 */
  function muApplySnap(snap, ops, applied, conflicts) {
    snap = snap || {};
    applied.forEach(function (a) {
      var key = a.mod + '|' + a.id;
      var rec = null, arr = (db.records[a.mod] || []);
      for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === a.id) { rec = arr[i]; break; }
      snap[key] = { v: a.version, h: rec ? muHash(rec) : '' };
    });
    (conflicts || []).forEach(function (cf) {
      var key = cf.mod + '|' + cf.id;
      /* v243 修：这里原来把 h 写成空串，下一轮 muDiff 拿空指纹和本地记录一比必然「有改动」，
         于是把被服务端判为冲突的那条**又推一次**，最后反而是本地覆盖云端 ——
         和界面提示「已采用云端版本」正好相反，两个人同时改会互相盖。
         现在记下本地当前指纹（h = 本地内容哈希），表示「这条已经处理过、别再推」，
         真正的内容以随后 muPull 拉到的云端版本为准（pull 会用云端 data 覆盖本地并重记指纹）。 */
      var rec = null, arr = (db.records[cf.mod] || []);
      for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === cf.id) { rec = arr[i]; break; }
      if (cf.version != null) snap[key] = { v: cf.version, h: rec ? muHash(rec) : '' };
      else delete snap[key];
    });
    return snap;
  }

  /* 提交增量（不含拉取） */
  function muPush(opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    var snap = c.snap || {};
    var ops = muDiff(snap);
    if (!ops.length) return Promise.resolve({ ops: 0, applied: [], conflicts: [] });
    var batches = [], cur = [];
    ops.forEach(function (o) {
      cur.push(o);
      if (cur.length >= 400) { batches.push(cur); cur = []; }
    });
    if (cur.length) batches.push(cur);

    var applied = [], conflicts = [], seq = c.seq;
    var chain = Promise.resolve();
    batches.forEach(function (b) {
      chain = chain.then(function () {
        return muCall('POST', '/v1/books/' + muCfg().bookId + '/apply', { ops: b }, opt).then(function (j) {
          applied = applied.concat(j.applied || []);
          conflicts = conflicts.concat(j.conflicts || []);
          seq = j.seq != null ? j.seq : seq;
          snap = muApplySnap(snap, b, j.applied || [], j.conflicts || []);
          muSetCfg({ snap: snap, seq: seq });
        });
      });
    });
    return chain.then(function () {
      muSetCfg({ lastAt: new Date().toISOString(), lastErr: '' });
      return { ops: ops.length, applied: applied, conflicts: conflicts, seq: seq };
    }).catch(function (e) {
      muSetCfg({ lastErr: String(e.message || e) });
      throw e;
    });
  }

  /* 拉增量并合并进本地 db（改完要 rebuildMonths + 落盘） */
  function muPull(opt) {
    var c = muCfg();
    if (!c.token || !c.bookId) return Promise.reject(new Error('还没登录 / 没绑定账本'));
    var snap = c.snap || {};
    var since = c.seq || 0;
    db.records = db.records || {};
    var total = 0, lastSeq = since, guard = 0;
    /* v244：服务端可能一次只给一页（hasMore）。以前直接拿 j.seq 当最终游标，
       中间被截断的页就跳过了。现在循环续拉，直到 hasMore=false 才停。 */
    function page() {
      guard += 1;
      if (guard > 200) return Promise.resolve();   // 死循环保险
      return muCall('GET', '/v1/books/' + muCfg().bookId + '/records?since=' + lastSeq, undefined, opt).then(function (j) {
        var recs = j.records || [];
        recs.forEach(function (r) {
          db.records[r.mod] = db.records[r.mod] || [];
          var arr = db.records[r.mod], at = -1;
          for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === r.id) { at = i; break; }
          if (r.deleted) {
            if (at >= 0) arr.splice(at, 1);
            delete snap[r.mod + '|' + r.id];
            return;
          }
          if (at >= 0) arr[at] = r.data; else arr.push(r.data);
          snap[r.mod + '|' + r.id] = { v: r.version, h: muHash(r.data) };
          try { if (r.data && typeof r.data === 'object') r.data._by = r.data._by || ''; } catch (e) { }
        });
        total += recs.length;
        var advanced = j.seq != null ? j.seq : lastSeq;
        if (j.hasMore && advanced > lastSeq) { lastSeq = advanced; return page(); }
        lastSeq = advanced;
      });
    }
    return page().then(function () {
      muSetCfg({ seq: lastSeq, snap: snap, lastAt: new Date().toISOString(), lastErr: '' });
      if (total) { try { rebuildMonths(); rebuildAllSeries(); save(true); } catch (e) { } }
      return { pulled: total, seq: lastSeq };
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
        return { pushed: p.ops, applied: p.applied.length, conflicts: p.conflicts, pulled: q.pulled };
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
