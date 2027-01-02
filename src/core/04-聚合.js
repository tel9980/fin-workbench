  /* ---------- 附件元数据（v7：文件本身存 IndexedDB，这里只存清单） ---------- */
  function addAttach(kind, id, meta) {
    var r = (db.records[kind] || []).filter(function (x) { return x.id === id; })[0];
    if (!r || !meta || !meta.id) return null;
    r.files = r.files || [];
    r.files.push({ id: meta.id, name: String(meta.name || '附件'), size: +meta.size || 0, type: String(meta.type || '') });
    save(true);
    return r.files;
  }
  function delAttach(kind, id, fileId) {
    var r = (db.records[kind] || []).filter(function (x) { return x.id === id; })[0];
    if (!r || !r.files) return false;
    r.files = r.files.filter(function (f) { return f.id !== fileId; });
    save(true);
    return true;
  }
  function allAttachIds() {
    var out = [];
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        (r.files || []).forEach(function (f) { out.push(f.id); });
      });
    });
    return out;
  }
  /* v97 P0-1：全部账套的附件 id（备份打包用）。
     附件本身存在 IndexedDB 里、按账套前缀区分，但「打包」原来只列当前账套的 id ——
     多账套备份里其他账套的记录能恢复，附件却全丢，而且是静悄悄的。
     注意：这个函数只用于「备份打包」；清理孤儿附件（gcAttachments）必须继续用 allAttachIds + 前缀判断。 */
  function allAttachIdsEveryBook() {
    var out = allAttachIds(), seen = {};
    out.forEach(function (id) { seen[id] = 1; });
    try {
      books().forEach(function (b) {
        if (b.id === curBook) return;
        var raw = readBookRaw(b.id);
        if (!raw || !raw.records) return;
        Object.keys(raw.records).forEach(function (k) {
          (raw.records[k] || []).forEach(function (r) {
            (r.files || []).forEach(function (f) {
              if (f && f.id && !seen[f.id]) { seen[f.id] = 1; out.push(f.id); }
            });
          });
        });
      });
    } catch (e) { }
    return out;
  }

  /* ---------- 多账套（v7） ----------
     一个浏览器里放多套账（比如两家公司、或「正式账 + 试算账」），
     各自独立的 localStorage 前缀，互不干扰；'main' 沿用老 key，老数据零迁移。 */
  function readBooks() {
    try {
      var j = JSON.parse(localStorage.getItem(BOOKS_KEY) || 'null');
      if (j && Array.isArray(j.list)) return j;
    } catch (e) { }
    return { list: [] };
  }
  function writeBooks(r) {
    try { localStorage.setItem(BOOKS_KEY, JSON.stringify(r)); }
    catch (e) { console.warn('账套列表写入失败（浏览器存储可能已满）', e); }
  }
  function bookRecCount() {
    var n = 0;
    Object.keys((db && db.records) || {}).forEach(function (k) { n += (db.records[k] || []).length; });
    return n;
  }
  function touchBook() {
    var r = readBooks();
    var e = null;
    for (var i = 0; i < r.list.length; i++) if (r.list[i].id === curBook) e = r.list[i];
    if (!e) { e = { id: curBook, name: '', at: '', records: 0 }; r.list.push(e); }
    e.name = (db && db.settings && db.settings.bookName) || (curBook === 'main' ? '默认账套' : '账套 ' + curBook);
    e.at = (db && db.updatedAt) || new Date().toISOString();
    e.records = bookRecCount();
    writeBooks(r);
  }
  function books() {
    var r = readBooks();
    // 扫描实际存在的账套前缀，注册表丢了也能找回来
    var seen = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        if (key.indexOf(STORE_KEY) !== 0) continue;
        var m = key.match(/::b::([a-z0-9_-]{1,24})::/);
        if (m) seen[m[1]] = 1;
      }
    } catch (e) { }
    Object.keys(seen).forEach(function (id) {
      if (!r.list.some(function (x) { return x.id === id; })) r.list.push({ id: id, name: '账套 ' + id, at: '', records: 0 });
    });
    if (!r.list.some(function (x) { return x.id === 'main'; })) {
      r.list.unshift({ id: 'main', name: '默认账套', at: '', records: 0 });
    }
    r.list.forEach(function (x) { x.current = x.id === curBook; });
    return r.list;
  }
  function bookId() { return curBook; }
 function switchBook(id) {
    if (!/^[a-z0-9_-]{1,24}$/.test(String(id || ''))) return false;
    if (id === curBook) return false;
    save(true);
    /* v241：切走之前，把当前这本账在 IndexedDB 里的影子立刻补一次（不等防抖），
       免得刚记完就切账套、影子还停在上一版。 */
    try { if (typeof idbShadowNow === 'function') { var _sp = idbShadowNow(); if (_sp && _sp.catch) _sp.catch(function () { }); } } catch (e) { }
    curBook = id;
    try { localStorage.setItem(CUR_KEY, id); } catch (e) { }
    undoStack = [];
    closedBlocked = null;
    load();
    return true;
  }
  function newBook(name) {
    save(true);
    var id = 'b' + Date.now().toString(36);
    curBook = id;
    try { localStorage.setItem(CUR_KEY, id); } catch (e) { }
    db = freshDB();
    var now = new Date();
    undoStack = [];
    /* v283：新账套必须从「全零空账」起 —— freshDB() 里带着演示用的期初
       （现金 118 万 / 应收 76 万 / 应付 41.2 万 / 固定资产 520 万 / 累计折旧 145 万 / 实收资本 320 万）
       以及演示预算 860 万、收入目标 1440 万、最低留存 14.62 万、账面差异 1,200。
       以前这里只改了个名字就返回 —— 从「账套管理 → 新建账套」建出来的账套一打开，
       资产负债表就有 493 万资产 / 493 万权益，全是演示数字（v283 模拟新建账套时检出）。
       改走 initBook(mode:'blank')：期初、权益、预算、目标、核销主表一次清干净，
       与建账向导（同样走 initBook blank）是同一条路，以后加字段也不会两边漂移。 */
    initBook({
      mode: 'blank',
      name: String(name || '').trim() || '新账套',
      start: now.getFullYear() + '-' + pad2(now.getMonth() + 1)
    });
    return db;
  }
  function renameBook(id, name) {
    var nm = String(name || '').trim();
    if (!nm) return false;
    var r = readBooks();
    var e = null;
    for (var i = 0; i < r.list.length; i++) if (r.list[i].id === id) e = r.list[i];
    if (!e) { e = { id: id, name: nm, at: '', records: 0 }; r.list.push(e); }
    e.name = nm;
    writeBooks(r);
    if (id === curBook) { db.settings.bookName = nm; save(true); }
    return true;
  }
  function bookPrefix(id) { return id === 'main' ? STORE_KEY : STORE_KEY + '::b::' + id; }

  /* 复制一套账：读源账套的全部分片，原样写到新前缀下。
     用途：留一份「结账时的样子」、做「如果…」推演、给老板发只读副本。
     注意：源账套若正在使用，先 flush 再读，避免复制到半截状态。 */
  function copyBook(srcId, name) {
    var list = readBooks().list;
    var src = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === srcId) src = list[i];
    if (!src) return { error: '源账套不存在' };
    save(true);
    var sp = bookPrefix(srcId);
    var metaRaw = null;
    try { metaRaw = localStorage.getItem(sp + '::meta'); } catch (e) { metaRaw = null; }
    if (!metaRaw) return { error: '源账套没有数据可复制' };
    var nm = String(name || '').trim() || (src.name + ' 副本');
    var nid = 'b' + Date.now().toString(36);
    var np = bookPrefix(nid);
    try {
      var d = JSON.parse(metaRaw);
      if (!d.settings) d.settings = {};
      d.settings.bookName = nm;
      d.updatedAt = new Date().toISOString();
      localStorage.setItem(np + '::meta', JSON.stringify(d));
      var shards = [];
      for (var j = 0; j < localStorage.length; j++) {
        var key = localStorage.key(j) || '';
        if (key.indexOf(sp + '::rec::') === 0) shards.push(key);
      }
      shards.forEach(function (k) {
        localStorage.setItem(np + '::rec::' + k.slice((sp + '::rec::').length), localStorage.getItem(k) || '[]');
      });
      localStorage.setItem(np, localStorage.getItem(sp) || JSON.stringify({ v: VERSION, sharded: 1, t: d.updatedAt }));
    } catch (e) {
      // 复制失败时清掉写了一半的分片，避免留下一个「空壳账套」
      try {
        var kill = [];
        for (var z = 0; z < localStorage.length; z++) {
          var kk = localStorage.key(z) || '';
          if (kk.indexOf(np) === 0) kill.push(kk);
        }
        kill.forEach(function (k) { localStorage.removeItem(k); });
      } catch (e2) { }
      return { error: '存储空间不足，复制失败（已清理残留）' };
    }
    var r = readBooks();
    r.list.push({ id: nid, name: nm, at: new Date().toISOString(), records: src.records || 0 });
    writeBooks(r);
    return { id: nid, name: nm, records: src.records || 0 };
  }

  /* v97 P0-1：把一个账套从盘上原样读出来（不切当前账套、不动全局 db、不污染分片缓存）。
     纯读：返回 {…meta, records:{模块:[记录]}}，没有就用 null。
     给「多账套备份」用 —— 只读别的账套不该让当前账套的 db 换对象（app 与测试可能还握着引用）。 */
  function bookHasData(id) {
    try { return !!localStorage.getItem(bookPrefix(id)); } catch (e) { return false; }
  }
  function readBookRaw(id) {
    var pre = bookPrefix(id);
    var raw = null;
    try { raw = localStorage.getItem(pre); } catch (e) { return null; }
    if (!raw) return null;
    if (raw.indexOf('"sharded"') < 0) {
      try { return JSON.parse(raw); } catch (e) { return null; }
    }
    var meta = null;
    try { meta = JSON.parse(localStorage.getItem(pre + '::meta') || 'null'); } catch (e) { meta = null; }
    if (!meta) return null;
    var recs = {}, cacheKeep = {};
    try {
      var rp = pre + '::rec::';
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        if (key.indexOf(rp) !== 0) continue;
        var mk = key.slice(rp.length);
        recs[mk] = decShard(localStorage.getItem(key) || '[]');
        cacheKeep['__wbShard_' + mk] = shardCache['__wbShard_' + mk];   // 读完还原，别让当前账套以为自己的分片已写
      }
    } catch (e) { }
    Object.keys(cacheKeep).forEach(function (k) {
      if (cacheKeep[k] === undefined) delete shardCache[k]; else shardCache[k] = cacheKeep[k];
    });
    meta.records = recs;
    return meta;
  }

  /* v292：只读地借另一个账套的内存上下文跑一段查询（如多账套合并报表）。
     不切当前账套、不落盘：db 暂换成目标账套的 migrate 后对象，用完立刻还原，
     同时清掉总账缓存的环境键，免得跨账套命中同一个 dataRev 的缓存。 */
  function withBookData(id, fn) {
    var saved = db;
    var d = saved;
    if (id !== curBook) {
      var raw = readBookRaw(id);
      if (!raw) return null;
      d = (typeof migrate === 'function') ? migrate(raw) : raw;
    }
    var lc = null, gc = null;
    try {
      if (typeof _vlLedC !== 'undefined') { lc = _vlLedC.env; _vlLedC.env = ''; }
      if (typeof _vlGateC !== 'undefined') { gc = _vlGateC.env; _vlGateC.env = ''; }
      db = d;
      return fn(d);
    } finally {
      db = saved;
      if (typeof _vlLedC !== 'undefined') _vlLedC.env = lc || '';
      if (typeof _vlGateC !== 'undefined') _vlGateC.env = gc || '';
    }
  }

  /* v97 P0-1：把一个账套的数据整本写到盘上（覆盖，不与旧数据合并）。
     给「恢复多账套备份」用：不切当前账套，别的账套也能被写回去。
     当前账套走 importData 自己的 db = … 分支，不走这里。 */
  function writeBookData(id, data) {
    if (!/^[a-z0-9_-]{1,24}$/.test(String(id || ''))) throw new Error('账套 ID 不合法：' + id);
    var pre = bookPrefix(id);
    var d = data || {};
    var meta = {};
    for (var mk in d) if (mk !== 'records') meta[mk] = d[mk];
    if (!meta.version) meta.version = VERSION;
    if (!meta.updatedAt) meta.updatedAt = new Date().toISOString();
    var recs = d.records || {};
    // 先清旧分片：导入是覆盖，残留的旧模块分片会让账套里凭空多出已删模块的数据
    var kill = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (k.indexOf(pre + '::rec::') === 0 || k === pre + '::meta' || k === pre + '::dirty') kill.push(k);
      }
      kill.forEach(function (x) { localStorage.removeItem(x); });
      Object.keys(recs).forEach(function (rk) {
        localStorage.setItem(pre + '::rec::' + rk, encShard(recs[rk] || []));
        delete shardCache['__wbShard_' + rk];        // 别让分片缓存以为盘上还是旧内容
      });
      localStorage.setItem(pre + '::meta', JSON.stringify(meta));
      localStorage.setItem(pre, JSON.stringify({ v: VERSION, sharded: 1, t: meta.updatedAt }));
    } catch (e) {
      throw new Error('写入账套「' + ((meta.settings && meta.settings.bookName) || id) + '」失败：' + e.message);
    }
    var r = readBooks();
    var ent = null;
    for (var j = 0; j < r.list.length; j++) if (r.list[j].id === id) ent = r.list[j];
    var nm = (meta.settings && meta.settings.bookName) || (ent && ent.name) || (id === 'main' ? '默认账套' : '账套 ' + id);
    if (!ent) { ent = { id: id, name: nm, at: '', records: 0 }; r.list.push(ent); }
    ent.name = nm;
    ent.at = meta.updatedAt;
    ent.records = Object.keys(recs).reduce(function (n, kk) { return n + (recs[kk] || []).length; }, 0);
    writeBooks(r);
    return { id: id, name: nm };
  }

  function deleteBook(id) {
    if (id === 'main') return false;
    var pre = bookPrefix(id);
    try {
      var kill = [];
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        if (key.indexOf(pre) === 0) kill.push(key);
      }
      kill.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { }
    var r = readBooks();
    r.list = r.list.filter(function (x) { return x.id !== id; });
    writeBooks(r);
    // v241：账套删了，它在 IndexedDB 里的影子快照也删掉（否则可能被误恢复、库也越堆越大）
    try { if (typeof idbDelBook === 'function') idbDelBook(id); } catch (e) { }
    if (curBook === id) {
      curBook = 'main';
      try { localStorage.setItem(CUR_KEY, 'main'); } catch (e) { }
      load();
    }
    return true;
  }

  function load() {
    dropIndex();
    // 撤销栈随数据恢复（老数据没有就是空）
    undoStack = [];

    var raw = null;
    try { curBook = localStorage.getItem(CUR_KEY) || 'main'; } catch (e) { curBook = 'main'; }
    if (!/^[a-z0-9_-]{1,24}$/.test(curBook)) curBook = 'main';
    try { saveInterrupted = !!localStorage.getItem(dirtyKey()); } catch (e) { saveInterrupted = false; }
    try { raw = localStorage.getItem(bookKey()); } catch (e) { raw = null; }
    try {
      if (raw) {
        var p0 = JSON.parse(raw);
        if (p0 && p0.by) lastWrite = { by: p0.by, t: p0.t || '' };
      }
    } catch (e) { }
    if (raw && raw.indexOf('"sharded"') >= 0) {
      var sharded = readSharded();
      if (sharded && sharded.records && Object.keys(sharded.records).length) {
        var sd = migrate(sharded);
        db = sd;
        rebuildMonths();
        undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
        try { if (typeof settleEnsure === 'function') settleEnsure(db); } catch (e) { softFail('核销记录补齐', e); }
        return db;
      }
    }
    if (!raw) {
      seedFresh();
      try { if (typeof settleEnsure === 'function') settleEnsure(db); } catch (e) { softFail('核销记录补齐', e); }
      save(true);
      return db;
    }
    try {
      var parsed = JSON.parse(raw);
      db = migrate(parsed);
    } catch (e) {
      seedFresh();
    }
    rebuildMonths();
    undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
    try { if (typeof settleEnsure === 'function') settleEnsure(db); } catch (e) { softFail('核销记录补齐', e); }
    /* v241：localStorage 里的这份读完了。大容量库（IndexedDB）里若还躺着一份「更新」的账
       （上次 localStorage 配额满、只写进了 IDB），这里异步把它接进来并重绘。
       纯附加：没有 IndexedDB / 没有更新副本时，什么都不做。 */
    try { if (typeof idbRecover === 'function') { var _rp = idbRecover(); if (_rp && _rp.catch) _rp.catch(function () { }); } } catch (e) { }
    return db;
  }

  // 从明细记录推导余额序列（不依赖种子，导入旧备份后也能自愈）
  function rebuildSeriesFromRecords(d) {
    // 注意：migrate() 在 rebuildMonths() 之前执行，此时 MONTHS 还可能是空的，
    // 所以这里必须自己扫一遍记录生成月份列表，不能依赖 MONTHS。
    var datEnd = (d.meta && d.meta.dataEnd) || DATA_END;
    var bs0 = (d.meta && /^\d{4}-\d{2}$/.test(String(d.meta.bookStart || ''))) ? d.meta.bookStart : '';
    var lo = monthAbs(bs0 || MONTH_START), hi = monthAbs(datEnd);
    if (hi < lo) hi = lo + 11;
    Object.keys(d.records || {}).forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        var mm = String(r.date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(mm)) return;
        var a = monthAbs(mm);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      });
    });
    var datMonths = [];
    for (var i = lo; i <= hi; i++) datMonths.push(monthStr(i));
    var cash = {};
    var op = (d.opening && d.opening.cash) || 0;
    var runCash = op;
    datMonths.forEach(function (month) {
      // v177：作废流水不进余额序列（与 rebaseCashSeries 同一口径）
      var fm = (d.records.fund || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month && r.status !== '已作废'; });
      /* v172：按 flowDirOf 判方向 —— 手录流水只有 direction，只认 dim 会把收入算成流出 */
      runCash += fm.reduce(function (a, r) { var x = Math.abs(+r.amount || 0); return a + (flowDirOf(r) === 'out' ? -x : x); }, 0);
      cash[month] = round2(runCash);
    });
    // v7：应收/应付改成累计口径，统一走 computeRecvPaySeries
    var ser = computeRecvPaySeries(d);
    var recv = ser.recv, pay = ser.pay;
    d.series.receivable = recv;
    d.series.payable = pay;
    d.series.fund = cash;
    d.series.bank = Object.assign({}, cash);
    return d.series;
  }

  function migrate(p) {
    var base = freshDB();
    // P2-2：版本校验 —— 数据来自更高版本的构建时，先留档再降级读取，避免新版字段被静默丢弃
    var pv = +p.version || 1;
    if (pv > VERSION) {
      var _rescued = false;
      try {
        localStorage.setItem(STORE_KEY + '_RESCUE_' + pv + '_' + Date.now(), JSON.stringify(p));
        _rescued = true;
      } catch (e) { softFail('降级读取前留档原始数据', e); }
      if (window.console && console.warn) {
        console.warn('[迁移] 检测到更高版本数据 v' + pv + '，当前程序为 v' + VERSION +
          (_rescued ? '，已备份原始数据并尝试兼容读取' : '，⚠ 原始数据留档失败（存储可能已满），请立即导出备份再继续'));
      }
      migratedFromNewer = pv;
    }
    var d = Object.assign({}, base, p);
    d.settings = Object.assign({}, base.settings, p.settings || {});
    d.budgets = Object.assign({}, base.budgets, p.budgets || {});
    d.targets = Object.assign({}, base.targets, p.targets || {});
    d.meta = Object.assign({}, base.meta, p.meta || {});
    MODULES.forEach(function (m) {
      if (m.kind === 'overview') return;
      if (!d.records[m.k]) d.records[m.k] = [];
      if (!d.fields[m.k] || !d.fields[m.k].length) d.fields[m.k] = defaultFields(m);
      if (!d.dims[m.k] || !d.dims[m.k].length) d.dims[m.k] = (DIMS[m.k] || []).slice();
    });

    // —— 版本迁移（按 version 逐级抬升，缺失字段才补，已有数据不动）——
    var from = +d.version || 1;
    if (from < 3) {
      // v2→v3：新增审计日志 / 期初余额 / 关账记录容器
      if (!Array.isArray(d.audit)) d.audit = [];
      if (!d.opening || typeof d.opening !== 'object') d.opening = base.opening;
      if (!d.closings || typeof d.closings !== 'object') d.closings = {};
      if (!d.reports || typeof d.reports !== 'object') d.reports = base.reports;
      d.version = 3;
    }
    if (from < 4) {
      // v3→v4：新增常用单据模板与月结向导勾选状态
      if (!Array.isArray(d.templates)) d.templates = [];
      if (!d.wizard || typeof d.wizard !== 'object') d.wizard = {};
      d.version = 4;
    }
    if (from < 5) {
      // v4→v5：新增年末结转记录（老数据一律视为「未做过结转」，本年利润照旧显示）
      if (!d.yearClose || typeof d.yearClose !== 'object') d.yearClose = {};
      d.version = 5;
    }
    if (from < 6) {
      // v5→v6：账套信息（名称 / 启用月 / 是否演示数据）与教程标记
      if (!d.meta) d.meta = {};
      if (typeof d.meta.bookStart !== 'string') d.meta.bookStart = '';
      if (d.meta.demo == null) d.meta.demo = true;
      if (d.settings.bookName == null) d.settings.bookName = '';
      if (d.settings.guideSeen == null) d.settings.guideSeen = true;   // 老用户不弹新手提示
      d.version = 6;
    }
    if (from < 7) {
      // v6→v7：应收/应付余额由「当月单据」改为「累计未结」，老数据的序列要整体重算
      d.series = d.series || {};
      rebuildSeriesFromRecords(d);
      d.version = 7;
    }
    if (from < 8) {
      // v7→v8：收入单加「实际到账金额」、报销单加「实际付款金额」
      d.fields = d.fields || {};
      [['income', { k: 'actualIn', label: '实际到账金额', type: 'money', show: 1, req: 0 }],
       ['expense', { k: 'actualOut', label: '实际付款金额', type: 'money', show: 1, req: 0 }]
      ].forEach(function (pair) {
        var mk2 = pair[0], fdef = pair[1];
        d.fields[mk2] = d.fields[mk2] || [];
        var has = d.fields[mk2].some(function (x) { return x.k === fdef.k; });
        if (!has) d.fields[mk2].push(Object.assign({}, fdef));
      });
      d.version = 8;
    }
    if (from < 9) {
      // v8→v9：新增「导出股东月报 PPT」，数据结构无变化，仅刷新版本号
      d.version = 9;
    }
    if (from < 10) {
      // v9→v10：经营总结 PPT 支持月/季/年，新增期间聚合 API，数据结构无变化
      d.version = 10;
    }
    if (from < 11) {
      // v10→v11：应收应付管理增强 + 报表按月/季/年导出，纯计算层（无数据结构变更）
      d.version = 11;
    }
    if (from < 12) {
      // v11→v12：三大报表按《小企业会计准则》口径修正（纯计算层，仅补两个权益科目字段）
      if (d.reports && typeof d.reports === 'object') {
        if (typeof d.reports.capitalReserve !== 'number') d.reports.capitalReserve = 0;
        if (typeof d.reports.surplusReserve !== 'number') d.reports.surplusReserve = 0;
      }
      d.version = 12;
    }
    if (from < 13) {
      // v12→v13：利润表补财务费用/投资收益/营业外收支；现金流量表筹资不再轧差；
      // 勾稽拆成「真核对/提示/定义性恒等」；资金台账新增可选「现金流项目」列。
      // 以上均为纯计算层/可选字段，无数据结构变更，此处仅把版本号抬到 13 保持迁移链完整。
      d.version = 13;
    }
    if (from < 14) {
      // v13→v14：新增损益补齐（linkedPnl 标记）与折旧计提（source='depreciation'），
      // 均为纯增量可选字段，老数据没有这些字段时视作未补挂/未计提，无需补值。
      d.version = 14;
    }
    if (from < 15) {
      // v14→v15：折旧生命周期字段（资产状态 / 处置日期 / 费用归属）与模块开关 modulesOff，
      // 全部为纯增量：老资产没有这些字段时按「正常、未处置、计入管理费用」处理。
      d.version = 15;
    }
    if (from < 16) {
      // v16：新增可选字段（assetName / disposal* / depRun / modulesOff），无需改数据，只抬版本号
      d.version = 16;
    }
    if (from < 17) {
      // v17：把「只有累计折旧、没有原值」的资产行标成 source='depreciation'。
      // 这类行是历史导入时带进来的累计折旧，不是台账行：标了之后折旧引擎跳过、
      // 卡片不再给处置入口、折旧表口径不变（原值仍为 0，报表数字一个不动）。
      (d.records.asset || []).forEach(function (r) {
        if (!r.source && !(+r.original || 0) && (+r.dep || 0) > 0) r.source = 'depreciation';
      });
      d.version = 17;
    }
    if (from < 18) {
      // v18：新增可选字段（账套副本名 / dirty 标记），无需改数据，只抬版本号
      d.version = 18;
    }
    if (from < 19) {
      // v19：期初挂账按客户导入 / 批量导入带「现金流项目」；字段全可选，旧库无损
      d.version = 19;
    }
    if (from < 20) {
      // v20：侧栏分组与折叠状态（settings.navOpen）；纯 UI 状态，旧库无损
      d.version = 20;
    }
    if (from < 21) {
      // v21：外观配色主题（存本机 FIN_WORKBENCH_THEME，不进账套数据）；无字段变更，旧库无损
      d.version = 21;
    }
    if (from < 22) {
      // v22：复制上月会写 copiedFrom / copiedAt（可选字段，用于「同一条不重复搬」）；其余全是读侧功能，旧库无损
      d.version = 22;
    }
    if (from < 23) {
      // v23：全是读侧能力（漏录检查、重复检查、对账单导出）+ 一个本机设置 pageSize，数据结构没有变化
      d.version = 23;
    }
    if (from < 24) {
      // v24：批量导入跳过逐条重建、批量付款、对账单五段式——都只是算法与界面，没有新增字段
      d.version = 24;
    }
    if (from < 25) {
      // v25：附件 id 改成带账套前缀（新附件才有），删记录连带删附件；老附件 id 不动，旧库无损
      d.version = 25;
    }
    if (from < 26) {
      // v26：附件包 zip / 报表分页都只在 app 与界面层，没有新增或改动字段
      d.version = 26;
    }
    if (from < 27) {
      // v27：按年归档可恢复、归档清理连带回收附件 —— 老库无需改字段
      d.version = 27;
    }
    if (from < 28) {
      /* v28：清理某年改成可撤销（撤销栈里存该年记录，附件延后回收）。纯行为变更、没有新字段 */
      d.version = 28;
    }
    if (from < 29) {
      /* v29：成本记录新增可选字段 stdUnit（单位标准成本），预算模块加「标准成本」维度。
         老数据没有 stdUnit 时差异分析只报实际、不编标准，因此无需补值。 */
      d.version = 29;
    }
    if (from < 30) {
      /* v30：成本记录新增 stdPrice（标准单价）/ stdQty（标准用量），用于把差异拆成价格差异与用量差异。
         老数据没有这两个字段时，明细下钻只做「标准 = 单位标准 × 业务量」的整体对比，不硬拆。 */
      d.version = 30;
    }
    if (from < 31) {
      /* v31：新增「物料标准表」db.materials（物料名称 → 标准单价 / 标准用量 / 单位）。
         录成本记录时按事项里的物料名自动带出这两个字段，差异表就自动有价格/用量拆分。
         纯新增集合，老库没有就是空表，不影响任何既有数字。 */
      if (!Array.isArray(d.materials)) d.materials = [];
      d.version = 31;
    }
    if (from < 32) {
      /* v32：没有新字段。只是三段标准成本的计算口径补上「标准单价 × 标准用量」，
         以及演示账套两条成本记录改成像样的物料名并补上标准单价/标准用量。 */
      d.version = 32;
    }
    if (from < 33) {
      /* v33：没有新字段。预算的「实际发生」改成默认从账里取（销售预算→营业收入、
         管理预算→管理费用……），老记录一律标 actualMode:'manual' 保持原数字不变；
         预测准确率改成与真实资金流水对比；成本新增「按部门」视图。 */
      (d.records.budget || []).forEach(function (r) {
        if (!r.actualMode) r.actualMode = 'manual';
      });
      d.version = 33;
    }
    if (from < 34) { /* v34：责任预算按部门归集，纯计算层、没有新增字段 */ d.version = 34; }
    if (from < 35) { /* v35：责任预算趋势，纯计算层、没有新增字段 */ d.version = 35; }
    if (from < 36) {
      // v36：责任预算按月留痕容器。老库首次打开是空的（没有历史快照很正常，不会伪造）
      if (!d.ownerSnaps || typeof d.ownerSnaps !== 'object') d.ownerSnaps = {};
      d.version = 36;
    }
    if (from < 37) {
      // v37：预算调整留痕（记录上新增 budgetOrig / budgetHist，都是可选的）
      // 老记录不带这两个字段——只有真的改了预算额才会开始记，不伪造历史
      d.version = 37;
    }
    if (from < 38) {
      /* v38：区间留痕（key 形如 2026-07~2026-09，与单月共用 db.ownerSnaps）+ 预算调整记操作人。老库无损 */
      d.version = 38;
    }
    if (from < 39) {
      /* v39：部门负责人映射（db.ownerHeads）。老库补空对象；没有历史可伪造，前端显示"未指定" */
      if (!d.ownerHeads || typeof d.ownerHeads !== 'object') d.ownerHeads = {};
      d.version = 39;
    }
    if (from < 40) {
      /* v40：摘要按维度切 + 区间同比，纯计算层、没有新增字段 */
      d.version = 40;
    }
    if (from < 41) { /* v41：部门档案是纯计算层（从记录聚合），没有新增字段 */ d.version = 41; }
    if (from < 42) {
      // v42：客户标签（渠道/行业/区域）按客户名存在 db.partyTags 里，不动历史记录
      if (!d.partyTags || typeof d.partyTags !== 'object') d.partyTags = {};
      d.version = 42;
    }
    if (from < 43) {
      // v43：核销金额（writtenOff / writeOffLog）、借支（advance / offset）、待摊（amortMonths）
      // 都是记录上的可选字段，老数据没有就是没有，不用补空 —— 只推版本号
      d.version = 43;
    }
    if (from < 44) { /* v44：钱在哪 + 两个口径对照，纯计算层、没有新增字段 */ d.version = 44; }
    if (from < 45) { /* v45：流水认领 claims 是可选的，老数据不用改写；只推版本号 */ d.version = 45; }
    if (from < 46) { /* v46：预收/预付标记 prepaid 也是可选的，老数据不用改写；只推版本号 */ d.version = 46; }
    if (from < 47) { /* v47：批量认领是行为与界面，claims 结构不变；只推版本号 */ d.version = 47; }
    if (from < 48) { if (!d.claimHabits || typeof d.claimHabits !== 'object') d.claimHabits = {}; d.version = 48; }
    if (from < 49) { /* v49：录入端补名字提示，纯行为、没有新增字段 */ d.version = 49; }
    if (from < 50) { /* v50：关账前体检，纯计算层、没有新增字段 */ d.version = 50; }
    if (from < 51) { /* v51：催收记录与体检开药，纯行为 + 可选字段；老数据不用改写 */ d.version = 51; }
    if (from < 52) { /* v52：承诺回款跟踪是纯计算层，没有新增字段 */ d.version = 52; }
    if (from < 53) { /* v53：该催名单是纯计算层，没有新增字段 */ d.version = 53; }
    if (from < 54) { /* v54：该付名单是纯计算层，没有新增字段 */ d.version = 54; }
    if (from < 55) { /* v55：供应商账期放在 settings.payTerms，新库是空的，不用搬数据 */ d.version = 55; }
    if (from < 56) { /* v56：付款日历是纯计算层，没有新增字段 */ d.version = 56; }
    if (from < 57) { /* v57：模式开关。老账套保持「完整模式」，不因为升级少掉入口 */ if (!d.settings) d.settings = {}; if (!d.settings.mode) d.settings.mode = 'full'; d.version = 57; }
    if (from < 58) { /* v58：记账口径。老账套一律按权责发生制，数字一分不改；基本模式默认现金制 */
      if (!d.settings) d.settings = {};
      /* v60：默认口径一律权责发生制 —— 这套账是给老板/股东看的，
         现金制只适合自己管钱，直接当报表会漏应收、藏应付。要现金制请显式切换。 */
      if (!d.settings.basis) d.settings.basis = 'accrual';
      if (!d.stmt || typeof d.stmt !== 'object') d.stmt = {};
      d.version = 58;
    }
    if (from < 59) { /* v59：模板包导入是纯行为层，没有新增结构；只推版本号 */ d.version = 59; }
    if (from < 60) { /* v60：默认口径改成权责发生制；老账套原来若是现金制，保持原样不改数字 */
      if (!d.settings) d.settings = {};
      if (d.settings.basis !== 'cash' && d.settings.basis !== 'accrual') d.settings.basis = 'accrual';
      d.version = 60;
    }
    if (from < 61) { /* v61：期初模板包是纯行为层，只推版本号（放在 60 之后，否则版本号会被 60 覆盖回去） */ d.version = 61; }
    if (from < 62) { /* v62：对账单带出 + 模板中心，纯行为层 */ d.version = 62; }
    if (from < 63) { d.version = 63; }
    if (from < 64) { d.version = 64; }
    if (from < 65) { d.version = 65; }
    if (from < 66) {
      // v65→v66：发票加「进销项」标记。老数据全是「开出去的销项票」，一律认销项，
      // 不动金额、不改已开票进度 —— 只补一个方向字段，报表口径完全不变。
      (d.records.invoice || []).forEach(function (r) {
        if (!r.ivDir) r.ivDir = '销项';
      });
      // 发票字段定义里补一个可视的「进销项」下拉（只补，不覆盖用户自定义过的）
      d.fields = d.fields || {};
      var ivf = d.fields.invoice = d.fields.invoice || [];
      if (!ivf.some(function (f) { return f.k === 'ivDir'; })) {
        ivf.unshift({ k: 'ivDir', label: '进销项', type: 'select', show: 1, req: 1, options: ['销项', '进项'] });
      }
      d.version = 66;
    }
    if (from < 68) {
      // v67→v68：发票加「税率」（金额按不含税填，税额自动算）；应收的「账龄(天)」改成隐藏
      // （那个字段一直没人读，逾期天数按到期日现算）。都只补字段定义，不动任何金额。
      d.fields = d.fields || {};
      var ivf68 = d.fields.invoice = d.fields.invoice || [];
      if (!ivf68.some(function (f) { return f.k === 'taxRate'; })) {
        var at68 = -1;
        ivf68.forEach(function (f, i) { if (f.k === 'taxAmt' && at68 < 0) at68 = i; });
        var tr68 = { k: 'taxRate', label: '税率', type: 'select', show: 1, req: 0, options: ['13%', '9%', '6%', '3%', '1%', '0%'] };
        if (at68 >= 0) ivf68.splice(at68, 0, tr68); else ivf68.push(tr68);
      }
      var taxf68 = ivf68.filter(function (f) { return f.k === 'taxAmt'; })[0];
      if (taxf68) taxf68.show = 1;   // 税额原来隐藏，基本模式没人填，增值税汇总永远是 0
      var arf68 = (d.fields.receivable || []).filter(function (f) { return f.k === 'ageDays'; })[0];
      if (arf68) arf68.show = 0;
      d.version = 68;
    }
    if (from < 69) {
      // v68→v69：发票加「认证状态」（进项票要能标待认证）；资金加「账户」显示；
      // 新增设置项 noBillParties（不开票的往来单位）与 citRate（所得税率）。
      // 一律只补字段与默认值，不动任何金额 —— 老账套的进项票默认「已认证」，
      // 因为以前根本没这个字段，全当已抵，迁移不能把抵扣额改小。
      d.fields = d.fields || {};
      var ivf69 = d.fields.invoice = d.fields.invoice || [];
      if (!ivf69.some(function (f) { return f.k === 'verified'; })) {
        var at69 = -1;
        ivf69.forEach(function (f, i) { if (f.k === 'taxAmt' && at69 < 0) at69 = i; });
        var vf69 = { k: 'verified', label: '认证状态', type: 'select', show: 1, req: 0, options: ['已认证', '待认证'] };
        if (at69 >= 0) ivf69.splice(at69 + 1, 0, vf69); else ivf69.push(vf69);
      }
      (d.records.invoice || []).forEach(function (r) { if (r.verified == null) r.verified = '已认证'; });
      var ff69 = (d.fields.fund || []).filter(function (f) { return f.k === 'account'; })[0];
      if (ff69) ff69.show = 1;
      d.settings = d.settings || {};
      if (!d.settings.noBillParties || typeof d.settings.noBillParties !== 'object') d.settings.noBillParties = {};
      if (!(d.settings.citRate > 0)) d.settings.citRate = 0.05;
      d.version = 69;
    }
    if (from < 70) {
      // v69→v70：税率可输入、税种可输入、收入/应付加「开票情况」、价税口径设置项。
      // 只改字段定义与默认值，不动金额 —— 老账套以前是含税全额入账，
      // 这里绝不自动重算历史单据（那会把已经对好的账改成对不上）。
      d.fields = d.fields || {};
      var ivf70 = d.fields.invoice = d.fields.invoice || [];
      ivf70.forEach(function (f) {
        if (f.k === 'taxRate') {
          f.type = 'rate';
          f.options = ['13%', '9%', '6%', '5%', '3%', '1%', '0%'];
        }
      });
      (d.fields.tax || []).forEach(function (f) { if (f.k === 'taxType') f.type = 'combo'; });
      ['income', 'payable'].forEach(function (mk) {
        var arr = d.fields[mk] = d.fields[mk] || [];
        if (arr.some(function (f) { return f.k === 'noBill'; })) return;
        var nf = { k: 'noBill', label: '开票情况', type: 'select', show: 1, req: 0, options: ['开票', '不开票'] };
        var at = -1;
        arr.forEach(function (f, i) { if ((mk === 'income' ? f.k === 'actualIn' : f.k === 'paid') && at < 0) at = i; });
        if (at >= 0) arr.splice(at, 0, nf); else arr.push(nf);
      });
      d.settings = d.settings || {};
      if (d.settings.priceBasis !== 'net') d.settings.priceBasis = 'gross';
      if (!(d.settings.defaultTaxRate > 0)) d.settings.defaultTaxRate = 13;
      if (!(d.settings.surtaxRate > 0)) d.settings.surtaxRate = 0.12;
      d.version = 70;
    }
    if (from < 71) {
      // v70→v71：应收加「在途金额」（客户说已付、还没到账，先不算逾期），
      // 物料表加税率（开票明细选物料自动带税率）。都是加字段，不动任何金额。
      d.version = 71;
    }
    if (from < 72) {
      // v71→v72：费用归属（budgetItem）从隐藏改成可见，并补齐口径；费用明细维度扩容。
      // 只改字段定义，不动任何金额与历史单据的分类结果。
      d.version = 72;
    }
    if (from < 73) {
      // v72→v73：这一版全是界面与性能改动（列表分块、自动补全、批量改、搜索标亮），
      // 数据结构没动，只把版本号推上来，让老账套也知道自己已经在新版本上。
      d.version = 73;
    }
    // v72 幂等补字段：费用「费用归属」提成可见 + 维度池扩容（理由同 v70 那段，版本号可能已提前打上）
    (function () {
      d.fields = d.fields || {};
      var ef = d.fields.expense = d.fields.expense || [];
      var bi = null;
      ef.forEach(function (f) { if (f.k === 'budgetItem') bi = f; });
      var OPTS = ['营业成本', '销售费用', '管理费用', '研发费用', '财务费用', '营业外支出', '其他业务支出'];
      if (bi) {
        bi.label = '费用归属';
        bi.show = 1;
        bi.options = OPTS;
      } else {
        ef.push({ k: 'budgetItem', label: '费用归属', type: 'select', show: 1, req: 0, options: OPTS });
      }
      if (d.dims && Array.isArray(d.dims.expense)) {
        ['其他', '手续费', '利息', '罚款', '捐赠'].forEach(function (x) {
          if (d.dims.expense.indexOf(x) < 0) d.dims.expense.push(x);
        });
      }
    })();
    // v71 幂等补字段：应收「在途金额」+ 物料税率（放在版本判断之外，理由同下面 v70 那段）
    (function () {
      d.fields = d.fields || {};
      var rf = d.fields.receivable = d.fields.receivable || [];
      if (!rf.some(function (f) { return f.k === 'transitAmt'; })) {
        var nf = { k: 'transitAmt', label: '在途金额', type: 'money', show: 0, req: 0 };
        var at = -1;
        rf.forEach(function (f, i) { if (f.k === 'writtenOff' && at < 0) at = i; });
        if (at >= 0) rf.splice(at + 1, 0, nf); else rf.push(nf);
      }
      if (Array.isArray(d.materials)) {
        d.materials.forEach(function (m) { if (m && m.taxRate == null) m.taxRate = '13%'; });
      }
    })();
    // v70 幂等补字段：老账套的发票字段表里没有「价税合计」时补上。
    // 放在版本判断之外，因为有些账套在 v70 之前就被打过 70 标（中途升级过），
    // 版本号已经等于 70，from < 70 不会再进。
    (function () {
      var iv = d.fields && d.fields.invoice;
      if (!iv || iv.some(function (f) { return f.k === 'grossAmt'; })) return;
      var g = { k: 'grossAmt', label: '价税合计', type: 'money', show: 1, req: 0 };
      var at = -1;
      iv.forEach(function (f, i) { if (f.k === 'taxAmt' && at < 0) at = i; });
      if (at >= 0) iv.splice(at + 1, 0, g); else iv.push(g);
    })();
    if (!d.audit) d.audit = [];
    if (!Array.isArray(d.templates)) d.templates = [];
    if (!d.wizard || typeof d.wizard !== 'object') d.wizard = {};
    if (!d.yearClose || typeof d.yearClose !== 'object') d.yearClose = {};
    if (!Array.isArray(d.undoStack)) d.undoStack = [];
    if (!d.opening) d.opening = base.opening;
    if (!d.closings) d.closings = {};
    if (!Array.isArray(d.archives)) d.archives = [];
    if (!d.reports) d.reports = base.reports;
    if (typeof d.reports.capitalReserve !== 'number') d.reports.capitalReserve = 0;
    if (typeof d.reports.surplusReserve !== 'number') d.reports.surplusReserve = 0;

    // 余额序列缺失/残缺时，从明细记录重建（与 seedInto 同一套推导，保证勾稽成立）
    if (!d.series || !d.series.fund || !d.series.receivable || !d.series.payable) {
      d.series = d.series || {};
      rebuildSeriesFromRecords(d);
    }
    /* v183 Step1：openAmt 只读派生 —— 老数据把「openAmt 显示已冲、链接里没记」的差额
       补成 adj 链接（幂等，写完 save 后下次就是 no-op）。 */
    try { if (typeof normalizeOpenLinks === 'function') normalizeOpenLinks(d); } catch (e) { }
    if (!d.navOrder || !d.navOrder.length) d.navOrder = base.navOrder;
    return d;
  }

  var migratedFromNewer = 0;

  var saveTimer = null;
  var shardCache = {};
  var saveInterrupted = false;          // 上次写盘是否被中途打断（配额满 / 关标签页）
  /* ===== v239：多标签并发写 ———— 每个标签一个写入者身份 =====
     原来只有「另一个标签写了 → 本页 reload()」，而 reload() 会先把自己的内存态 save(true)
     落盘 —— 等于把对方的写入又盖回去。这就是两个标签同时开时「数据互相覆盖」的根。
     现在：① 落盘时在指针里记 `by`（写入者 id）；② 来自 storage 事件的 reload 不再回写；
     ③ 保存前比对「盘上是不是别人刚写过」，是则通过 onConflict 交给界面提示。 */
  var TAB_ID = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  var lastWrite = { by: '', t: '' };    // 本页已知的盘上最新一次写入
  function readPointer() {
    try {
      var raw = localStorage.getItem(bookKey());
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) { return null; }
  }
  function dirtyKey() { return bookKey() + '::dirty'; }
  /* ===== v94：分片「列式」落盘 =====
     原来每条记录都是 {"id":"income-…","date":"2025-01-10","title":…}，
     字段名在每一条里重复一遍。实测一条收入记录 184 字节，其中约一半是字段名和标点。
     改成列式：字段名只在分片头出现一次，每行只存值 —— 同一条记录 98 字节（−47%）。

       {"__s":1,"f":["id","date","title",…],"r":[["income-…","2025-01-10",…],…]}

     为什么值得动：storageInfo() 的上限是 5MB，实测 20,000 条要写 8.75MB（约 418 字节/条），
     折算下来 ~12,500 条就撞墙，而撞墙之后账套是「进得去、存不进去」。
     −47% 把天花板推到 ~23,000 条。

     兼容：读的时候两种格式都认（老的纯数组、新的带 __s）。写永远写新的。
     缺失字段在行里是 null，还原时跳过 —— 全库判断都用 `== null`，null 和 undefined 等价。 */
  var SHARD_S = 1;
  function encShard(arr) {
    var list = arr || [];
    var f = [], idx = {}, i, k, r;
    for (i = 0; i < list.length; i++) {
      r = list[i];
      if (!r || typeof r !== 'object') continue;
      for (k in r) {
        if (!Object.prototype.hasOwnProperty.call(r, k)) continue;
        if (r[k] === undefined) continue;          // undefined 本来就会被 JSON 丢掉
        if (idx[k] === undefined) { idx[k] = f.length; f.push(k); }
      }
    }
    var rows = new Array(list.length);
    for (i = 0; i < list.length; i++) {
      r = list[i];
      if (!r || typeof r !== 'object') { rows[i] = null; continue; }
      var row = new Array(f.length);
      for (var j = 0; j < f.length; j++) {
        var v = r[f[j]];
        row[j] = v === undefined ? null : v;
      }
      rows[i] = row;
    }
    return JSON.stringify({ __s: SHARD_S, f: f, r: rows });
  }
  function decShard(raw) {
    var d;
    try { d = JSON.parse(raw || '[]'); } catch (e) { return []; }
    if (!d) return [];
    if (Object.prototype.toString.call(d) === '[object Array]') return d;   // v93 及更早的格式
    // 版本号要**严格相等**：将来真出 format 2，老代码宁可读成空也不能按 format 1 硬解，
    // 硬解出来的错位数据比没数据更糟（会静默写坏账）。
    if (d.__s !== SHARD_S || !d.f) return [];
    var f = d.f, rows = d.r || [], out = new Array(rows.length);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row) { out[i] = {}; continue; }
      var o = {};
      for (var j = 0; j < f.length; j++) {
        var v = row[j];
        if (v !== null && v !== undefined) o[f[j]] = v;
      }
      out[i] = o;
    }
    return out;
  }

  function readSharded() {
    var meta = null;
    try { meta = JSON.parse(localStorage.getItem(metaKey()) || 'null'); } catch (e) { meta = null; }
    if (!meta) return null;
    var recs = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && key.indexOf(recPrefix()) === 0) {
          var k = key.slice(recPrefix().length);
          var raw = localStorage.getItem(key) || '[]';
          recs[k] = decShard(raw);
          shardCache['__wbShard_' + k] = raw;
        }
      }
    } catch (e) { console.error('分片读取失败', e); }
    meta.records = recs;
    return meta;
  }

  function save(immediate, opt) {
    // v280：数据要落盘了 → 申报表缓存整体作废（vatReturn 的 25 栏依赖历史月份，数据一变就得重算）
    if (typeof _vatReturnInvalidate === 'function') _vatReturnInvalidate();
    // v29：opt.soft = 只改设置项（如「上次看的模块/月份」），不碰记录 → 没必要让月份索引失效。
    // 以前无条件 dropIndex()，每次切模块都把索引整表重建一遍，实测占 go() 三成耗时。
    if (!(opt && opt.soft)) dropIndex();
    /* v182：余额序列改成读时派生了，落盘前先刷新一遍，免得存进去的是上一次读到的旧序列
       （落盘后别的标签页/下次打开读的就是这份）。 */
    if (!(opt && opt.soft) && db && db.records) {
      try { derivedSeries(); } catch (e) { softFail('落盘前刷新余额序列', e); }
    }
    db.updatedAt = new Date().toISOString();
    // 关闭「自动保存」后，业务改动只标记待保存，由用户点保存徽章或调用 flush() 落盘
    if (!immediate && db.settings && db.settings.autoSave === false) {
      if (window.FB && window.FB.onDirty) window.FB.onDirty();
      return;
    }
    var write = function () {
      try {
        /* v239：写之前先看盘上是不是「别的标签页刚写过」。
           是的话本页再写就会把对方那次改动盖掉 —— 至少要让用户知道（不静默覆盖），
           并把「以本页为准」这句话说清楚。真正合并两份账在单机版里做不到，能做的是：
           不静默、能一键改用对方那份（reload）。 */
        try {
          var p = readPointer();
          if (p && p.by && p.by !== TAB_ID && p.t && p.t !== lastWrite.t) {
            if (window.FB && window.FB.onConflict) {
              window.FB.onConflict({ other: p.by, at: p.t, kept: TAB_ID });
            }
          }
        } catch (e0) { }
        // v18：先立「正在写」标记，全部写完再摘掉。
        // 中途配额满时标记会留在盘上，下次打开能知道「上次没写完」，而不是默默读到混合数据。
        localStorage.setItem(dirtyKey(), String(Date.now()));
        var meta = {};
        for (var mk in db) if (mk !== 'records') meta[mk] = db[mk];
        var recs = db.records || {};
        for (var rk in recs) {
          var arr = recs[rk] || [];
          var body = encShard(arr);
          var cacheKey = '__wbShard_' + rk;
          if (shardCache[cacheKey] !== body) {
            localStorage.setItem(recPrefix() + rk, body);
            shardCache[cacheKey] = body;
          }
        }
        localStorage.setItem(metaKey(), JSON.stringify(meta));
        // 只留一个很小的指针，保证 storage 事件照常触发（跨标签页同步靠它）
        // v239：指针里带 `by` = 本次写入者，别的标签据此判断「是谁写的、要不要提示冲突」
        localStorage.setItem(bookKey(), JSON.stringify({ v: VERSION, sharded: 1, t: db.updatedAt, by: TAB_ID }));
        lastWrite = { by: TAB_ID, t: db.updatedAt };
        touchBook();
        try { localStorage.removeItem(dirtyKey()); } catch (e0) { }
        saveInterrupted = false;
        if (window.FB && window.FB.onSaved) window.FB.onSaved();
        // v241：落盘成功，顺手在 IndexedDB 里也存一份完整影子（缓存被清/磁盘异常时可救回）
        try { if (typeof idbShadowSave === 'function') idbShadowSave(); } catch (e1) { }
      } catch (e) {
        console.error('保存失败', e);
        /* v96 P0-3：以前不管什么原因都报「可能空间不足」—— 隐私模式禁用存储、单条超大、
           浏览器策略拦截，全被说成空间不足，用户去清理数据也没用。按错误类型分开说。 */
        var name = String((e && e.name) || '');
        var isQuota = name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
                      /quota|exceeded/i.test(String((e && e.message) || ''));
        var u2 = null;
        try { u2 = storageUsage(); } catch (e2) { u2 = null; }
        var msg;
        if (isQuota) {
          msg = '存储空间不足：本浏览器给本站的额度快用完了' +
                (u2 ? '（已用 ' + (u2.siteKb || u2.kb) + ' KB / 约 ' + (u2.limitKb || 5120) + ' KB）' : '') +
                '，请先导出备份，再按年归档清理旧数据';
        } else if (/SecurityError|denied|not allowed/i.test(name + ' ' + String((e && e.message) || ''))) {
          msg = '浏览器拒绝写入存储（可能是隐私/无痕模式或存储被禁用）——请换普通窗口打开，或改用导出的备份文件';
        } else {
          msg = '保存失败：' + (name || (e && e.message) || '未知原因');
        }
        if (window.FB && window.FB.onError) window.FB.onError(msg);
        /* v241：localStorage 满了 → 改存大容量库（IndexedDB），账不会被 5 MB 卡死。
           只在「配额满 / 隐私模式拒绝写入」时兜底；其它错误（如单条超大）仍按原样报。 */
        if (isQuota || /SecurityError|denied|not allowed/i.test(name + ' ' + String((e && e.message) || ''))) {
          try {
            if (typeof idbOnlySave === 'function') {
              idbOnlySave().then(function (ok) {
                if (ok && window.FB && window.FB.onIdbFallback) window.FB.onIdbFallback();
              });
            }
          } catch (e3) { }
        }
      }
    };
    if (immediate) { write(); return; }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(write, 260);
  }

  // 从 localStorage 重新载入（另一标签页写入后用于同步），不触发种子/清库
  // v239：opt.fromOther=true 表示「是另一个标签页写了，被动同步」—— 这种情况**绝不回写**，
  //        否则本页会拿自己（可能更新的）内存态把对方的写入又盖回去。
  function reload(opt) {
    var fromOther = !!(opt && opt.fromOther);
    // v23：先把防抖中的改动落盘，否则「改完立刻 reload」会读到旧快照。
    // 但如果上次的写入本来就是半截的（dirty 标记还在），不能拿内存里的数据去覆盖，只提示。
    var wasDirty = false;
    try { wasDirty = !!localStorage.getItem(dirtyKey()); } catch (e) { }
    if (!fromOther && !wasDirty) { try { save(true); } catch (e) { console.warn('重新载入前的落盘失败', e); } }
    saveInterrupted = wasDirty;
    var raw = null;
    try { raw = localStorage.getItem(bookKey()); } catch (e) { return db; }
    if (!raw) return db;
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { return db; }
    try {
      var next = null;
      if (parsed && parsed.sharded) {
        var sd = readSharded();
        if (!sd || !sd.records || !Object.keys(sd.records).length) return db;
        next = migrate(sd);
      } else {
        if (!parsed || !parsed.records) return db;
        next = migrate(parsed);
      }
      db = next;
      if (parsed && parsed.by) lastWrite = { by: parsed.by, t: parsed.t || '' };
      rebuildMonths();
      undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
      return db;
    } catch (e) {
      console.error('重新载入失败', e);
      return db;
    }
  }

  function mods() { return MODULES.filter(function (m) { return m.kind !== 'overview'; }); }
  function moduleName(k) {
    var m = MODMAP[k];
    if (!m) return k;
    return (db.settings.nav && db.settings.nav[k]) || m.name;
  }
  function records(k) { return (db.records[k] || []); }
  // P3-4 月份索引：按月建一次桶，monthly() 从 O(n) 变成 O(1)。
  // 任何增删改都会 dropIndex()，下次取用时重建（一次 O(n)，之后每模块每月都命中）。
  var mIdxCache = null;
  var dataRev = 0;                    // 数据修订号：任何增删改都会 dropIndex()，这里顺手 +1
  function dropIndex() {
    mIdxCache = null; dataRev++;
    /* v183 Step1：openAmt 不是独立事实，是链接的派生 —— 每次索引失效（增删改/存盘/装载）
       都按链接回填一遍，写点漏写 openAmt 也没事。 */
    try { if (typeof refreshOpenAmts === 'function') refreshOpenAmts(); } catch (e) { }
    try { if (typeof refreshClaims === 'function') refreshClaims(); } catch (e) { }
    /* v186：收款单 applied / settled、付款单 applied 也是链接的派生（settledBy[].collect / .pay） */
    try { if (typeof refreshAppliedMirrors === 'function') refreshAppliedMirrors(); } catch (e) { }
    /* v187 Step3：实收/实付（actualIn / actualOut）由挂单流水派生（source===单类 && sourceId===单.id） */
    try { if (typeof refreshActualMirrors === 'function') refreshActualMirrors(); } catch (e) { }
  }
  function idxBuild() {
    mIdxCache = {};
    Object.keys(db.records || {}).forEach(function (k) {
      var m = {};
      var arr = db.records[k] || [];
      for (var i = 0; i < arr.length; i++) {
        var mk = String(arr[i].date || '').slice(0, 7);
        (m[mk] || (m[mk] = [])).push(arr[i]);
      }
      mIdxCache[k] = m;
    });
    return mIdxCache;
  }
  function monthly(k, month) {
    // v176：缓存键只认 YYYY-MM。上游传完整日期时以前直接查不到 → 当月数当成 0（整月丢失）
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    if (!mIdxCache) idxBuild();
    var m = mIdxCache[k];
    return (m && m[month]) || [];
  }
  function live(r) { return !r || r.status !== '已作废'; }   // 作废单不进任何统计
  function sum(arr, f) {
    var s = 0;
    for (var i = 0; i < arr.length; i++) {
      if (!live(arr[i])) continue;
      s += (f ? f(arr[i]) : arr[i].amount) || 0;
    }
    return round2(s);
  }
  function liveRows(k, month) { return monthly(k, month).filter(live); }
  function amountOf(r) { return typeof r.amount === 'number' ? round2(r.amount) : 0; }
  function total(k, month) { return sum(monthly(k, month), amountOf); }
  /* v175：上个月 / 去年同月不夹账期 —— 首月「上月」以前被夹回本月，环比恒 0%、
     同比拿本月比自己。夹断只对「月份窗口」（趋势图）有意义，比较基准必须是真月份，
     账期外的月份 total() 读不到记录就是 0，change() 自然显示「—」。 */
  function prevMonth(m) { return mShiftRaw(m, -1); }

  /* ---------- v22：把某个月的业务清单复制到另一个月 ----------
     只搬「业务事实」（事项/对象/类别/金额/费用归属…），收付状态一律清零：
     上月的「已收」不是本月的「已收」，照抄会让资金和应收凭空多一块。
     系统生成的记录（折旧/处置）不参与复制。 */
  var COPY_SKIP_SOURCE = { depreciation: 1, disposal: 1 };
  // 这些字段代表「已经发生的收付/冲销」，复制时必须清掉
  var COPY_RESET = ['actualIn', 'actualOut', 'collected', 'paid', 'linkedPnl', 'settledBy', 'applied', 'invPeriod', 'certDate', 'verified', 'deductible'];
  function copyableSource(r) {
    if (!r) return false;
    if (r.status === '已作废') return false;
    if (COPY_SKIP_SOURCE[r.source]) return false;
    return true;
  }
  function copyCount(k, fromMonth, toMonth) {
    var arr = (db.records[k] || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === fromMonth && copyableSource(r);
    });
    var dup = 0;
    (db.records[k] || []).forEach(function (r) {
      if (String(r.date || '').slice(0, 7) === toMonth && r.copiedFrom) dup++;
    });
    return { total: arr.length, already: dup };
  }
  function copyMonth(k, fromMonth, toMonth, opt) {
    opt = opt || {};
    if (!MODMAP[k] || MODMAP[k].kind === 'overview') return { error: '该模块不支持复制' };
    if (!/^\d{4}-\d{2}$/.test(fromMonth) || !/^\d{4}-\d{2}$/.test(toMonth)) return { error: '月份格式不对' };
    if (fromMonth === toMonth) return { error: '源月份和目标月份相同' };
    if (isClosed(toMonth) && !opt.force) return { error: toMonth + ' 已关账，先开账再复制' };
    var src = (db.records[k] || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === fromMonth && copyableSource(r);
    });
    if (!src.length) return { error: U_MONTH_EMPTY(fromMonth) };
    if (!db.records[k]) db.records[k] = [];
    var exist = {};
    db.records[k].forEach(function (r) {
      if (String(r.date || '').slice(0, 7) === toMonth && r.copiedFrom) exist[r.copiedFrom] = 1;
    });
    var dim = daysInMonth(toMonth);
    var created = [], skipped = 0;
    src.forEach(function (r) {
      if (exist[r.id]) { skipped++; return; }
      var rec = {};
      Object.keys(r).forEach(function (key) {
        if (key === 'id' || key === 'copiedFrom') return;
        rec[key] = r[key];
      });
      // 日期搬过去：日号超过目标月天数就收到月底
      var d = parseInt(String(r.date || '').slice(8, 10), 10) || 1;
      rec.date = toMonth + '-' + String(Math.min(d, dim)).padStart(2, '0');
      rec.month = toMonth;
      COPY_RESET.forEach(function (key) { if (rec[key] != null) rec[key] = (key === 'linkedPnl' ? '' : 0); });
      if (rec.settledBy) delete rec.settledBy;
      if (rec.applied) delete rec.applied;
      /* v183 Step1：复制出来的是全新一张单 —— 原单的核销/冲减链接（含差异、核销留痕）一条不带，
         否则 dropIndex 按链接派生 openAmt 时会把原单的已冲额带过来，新单永远回不到全额。 */
      if (k === 'receivable' || k === 'payable') {
        delete rec.writeOffLog; delete rec.diffLog; delete rec.writtenOff;
      }
      /* v178（模拟体检二轮查漏）：复制资金流水时，收款时挂在流水上的「认领」
         （claims）和自动来源（source/sourceId）也会原样搬过去 —— 一笔流水变两笔都记着
         同一张应收/应付/收入单，核销主表、实收↔流水、已冲销额全被算两遍
         （reconcile 第 15/27/28/29 项当场报差，且第 22 项拿旧来源单去比新流水金额）。
         复制出来的流水是一笔独立的新业务，不该继承原来的认领关系和来源单据。 */
      if (k === 'fund') { delete rec.claims; delete rec.source; delete rec.sourceId; }
      // 应收/应付：未收金额回到原始金额，等你重填本次对账
      if ((k === 'receivable' || k === 'payable') && rec.amount != null) rec.openAmt = +rec.amount || 0;
      if (rec.status === '已完成') rec.status = '处理中';
      rec.id = newId(k);
      rec.copiedFrom = r.id;
      rec.copiedAt = new Date().toISOString();
      db.records[k].push(rec);
      created.push(rec);
    });
    if (!created.length) return { created: 0, skipped: skipped, month: toMonth };
    // 撤销「复制」= 把这次新建的删掉，所以是 batchCreate（倒序删），不是 batchDelete（那是加回来）
    pushUndo({ type: 'batchCreate', recs: created.slice().reverse().map(function (r) { return { mod: k, rec: { id: r.id } }; }),
      label: '复制 ' + fromMonth + ' → ' + toMonth + '（' + created.length + ' 条）' });
    logAudit('copyMonth', k, null, { from: fromMonth, to: toMonth, count: created.length });
    // v177（模拟体检查漏）：复制资金流水后没重建资金余额序列 → 复制出来的这个月
    // 现金流三段加起来和期末余额差一大截（reconcile 第 3 项当场对不上），
    // 再随便动一条流水才恢复。资金模块的余额序列必须跟着重建（顺序同 afterBatch：
    // 先定月份边界，再重建余额序列，最后落盘）。
    rebuildMonths(); rebuildRecvPaySeries();
    if (k === 'fund') rebaseCashSeries();
    /* v181：复制收入/收款单也要重算这个月的回款分摊 —— addRecord 会调 syncCollected，
       复制走的是直接 push，漏了这一步 → 新收入单 collected 还是 0，勾稽 13 报差
       （模拟体检 seed 271828 第 108 步：复制 income 2027-01→2026-06，差 54011.93）。 */
    if (k === 'income' || k === 'collect') syncCollected(toMonth);
    save();
    return { created: created.length, skipped: skipped, month: toMonth, from: fromMonth };
  }
  function U_MONTH_EMPTY(m) { return m + ' 没有可复制的记录'; }
  function sameMonthLastYear(m) { return mShiftRaw(m, -12); }

  function change(cur, prev) {
    if (!prev) return { pct: null, dir: 'flat' };
    var p = (cur - prev) / Math.abs(prev);
    return { pct: p, dir: p > 0.0005 ? 'up' : p < -0.0005 ? 'down' : 'flat' };
  }
  function momYoY(k, month) {
    var cur = total(k, month);
    var pm = total(k, prevMonth(month));
    var ym = total(k, sameMonthLastYear(month));
    return { cur: cur, mom: change(cur, pm), yoy: change(cur, ym), prev: pm, yoyVal: ym };
  }

  function balanceOf(kind, month) {
    // v176：同上，先归到 YYYY-MM，否则 '2027-01-01' 会走到下面的「账期外 → 0」分支
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    // v182：序列读时派生（见 06 的 derivedSeries），不再依赖调用点是否记得重建
    var s = derivedSeries()[kind] || {};
    if (s[month] != null) return s[month];
    // v175：账期外的月份没有余额。以前会「就近取最近有值的月份」，账套首月查上月
    // 会拿到本月末余额 → 环比恒 0%、期初余额被当期末余额。账期外一律 0。
    if (mIdx(month) < 0) return 0;
    // 向前/向后找最近有值的月份
    var i = mIdx(month);
    for (var j = i; j >= 0; j--) if (s[MONTHS[j]] != null) return s[MONTHS[j]];
    for (var t = i; t < MONTHS.length; t++) if (s[MONTHS[t]] != null) return s[MONTHS[t]];
    return 0;
  }
