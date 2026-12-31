  /* ===================== v241：本机大容量库（IndexedDB）扩容 + 兜底 =====================
     背景：localStorage 是同步的，但一个站点只有约 5 MB。账做上两三年、或者一次批量
     导入上万条明细，就会顶到配额 —— 那时是「进得去、存不进去」，用户看到的是
     「保存失败 / 空间不足」。IndexedDB 是同一台机器上的另一块大存储（几百 MB～几 GB），
     能解决「容量」，但**解决不了「多人」**（换台电脑仍是另一本账，那要 B/C 档才有）。

     为什么不是「IndexedDB 主存 + localStorage 回退」：app 启动时是**同步**读 db 的
     （顶层就 shell()+render()），而 IndexedDB 只有异步 API。把主路径改成异步，等于把
     一个 4000+ 项测试、1500+ 项 e2e 的成熟工程整体翻修 —— 收益是容量，代价是全线回归风险。

     所以这里走「影子 + 兜底」：
       ① 每次落盘成功后，顺手把整本账异步写一份完整快照进 IndexedDB（影子）。
          —— localStorage 没坏时它只是多一份异地副本（缓存被清、磁盘异常时可救回来）。
       ② localStorage 真的写不进去（配额满 / 隐私模式）时，把整本账写进 IndexedDB，
          并在 localStorage 立一个 `::idbOnly` 标记。下次打开先同步读 localStorage，
          紧接着异步发现「大容量库里有一份更新的」，就把它接进来重绘。
          —— 这才是真正的「扩容」：账能继续记，不会被 5 MB 卡死。
       ③ 没装 IndexedDB 的浏览器（含单测的 vm）里，这些函数全部安静地什么都不做。

     并发：快照和标记都带 `t`（数据 updatedAt）和 `by`（写入的标签页 id），
     只有「比当前读到的更新」才接管，避免拿旧快照把新数据盖回去。 */
  var IDB_DATA = 'finwb_data';
  var IDB_BOOKS = 'books';
  var idbHandle = null;          // 复用同一个连接，避免反复 open
  var idbReady = false;          // 明确「这个浏览器用不了」时置 true，后面直接跳过
  var idbShadowTimer = null;
  var IDB_SHADOW_DELAY = 900;    // 影子写的防抖（毫秒）：连续保存只写最后一次
  var idbStatsCache = null;      // 最近一次统计（给界面展示，避免每次都去翻库）

  function idbOK() {
    try { return !!(typeof indexedDB !== 'undefined' && indexedDB) || !!(window && window.indexedDB); }
    catch (e) { return false; }
  }
  function idbFactory() {
    try { if (typeof indexedDB !== 'undefined' && indexedDB) return indexedDB; } catch (e) { }
    try { return (window && window.indexedDB) || null; } catch (e2) { return null; }
  }
  /* 打开（或复用）大容量库。第一次会是 v1，建一个 books 仓（keyPath='id'）。 */
  function idbOpenData() {
    if (idbHandle) return Promise.resolve(idbHandle);
    var fac = idbFactory();
    if (!fac) return Promise.reject(new Error('这个浏览器没有 IndexedDB'));
    return new Promise(function (res, rej) {
      var rq;
      try { rq = fac.open(IDB_DATA, 1); } catch (e) { rej(e); return; }
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains(IDB_BOOKS)) d.createObjectStore(IDB_BOOKS, { keyPath: 'id' });
      };
      rq.onsuccess = function () { idbHandle = rq.result; res(idbHandle); };
      rq.onerror = function () { idbReady = false; rej(rq.error || new Error('打不开大容量库')); };
      rq.onblocked = function () { rej(new Error('大容量库被别的标签页占着，暂时打不开')); };
    });
  }
  function idbTx(mode, fn) {
    return idbOpenData().then(function (d) {
      return new Promise(function (res, rej) {
        var tx;
        try { tx = d.transaction(IDB_BOOKS, mode); } catch (e) { rej(e); return; }
        var out;
        try { out = fn(tx.objectStore(IDB_BOOKS)); } catch (e2) { rej(e2); return; }
        tx.oncomplete = function () {
          res(out && typeof out === 'object' && 'result' in out ? out.result : out);
        };
        tx.onerror = function () { rej(tx.error || new Error('大容量库事务失败')); };
        tx.onabort = function () { rej(tx.error || new Error('大容量库事务被中止')); };
      });
    });
  }
  function idbPut(row) { return idbTx('readwrite', function (st) { st.put(row); return true; }); }
  function idbGet(id) { return idbTx('readonly', function (st) { return st.get(id); }).then(function (r) { return r || null; }); }
  function idbDel(id) { return idbTx('readwrite', function (st) { st.delete(id); return true; }); }
  function idbAll() {
    return idbTx('readonly', function (st) { return st.getAll(); }).then(function (r) { return Array.isArray(r) ? r : []; });
  }

  /* 拍一张完整快照：整本账序列化成一个字符串（structured clone 大对象在个别浏览器上会慢，
     存字符串更稳，也能顺带量出体积）。 */
  function idbSnapshotRow() {
    if (!db) return null;
    var payload = '';
    try { payload = JSON.stringify(db); } catch (e) { return null; }
    return { id: bookKey(), book: curBook, name: (db.settings && db.settings.bookName) || '', t: db.updatedAt || '',
      at: Date.now(), by: TAB_ID, bytes: payload.length, data: payload };
  }
  /* 影子写：save() 成功后调用（防抖）。返回 undefined，纯副作用，绝不影响主流程。 */
  function idbShadowSave() {
    if (!idbOK()) return;
    clearTimeout(idbShadowTimer);
    idbShadowTimer = setTimeout(function () {
      try { idbShadowNow(); } catch (e) { /* 影子写失败不影响主流程 */ }
    }, IDB_SHADOW_DELAY);
  }
  /* 立即写一份影子（测试与「手动备份一次」用）。返回 Promise<row|null>。 */
  function idbShadowNow() {
    if (!idbOK()) return Promise.resolve(null);
    var row = idbSnapshotRow();
    if (!row) return Promise.resolve(null);
    return idbPut(row).then(function () {
      try { localStorage.removeItem(dirtyKey() + '::idbOnly'); } catch (e) { }
      // 影子写成功 = localStorage 与 IDB 一致，老的「只在 IDB 里」标记可以摘掉
      try { localStorage.removeItem(idbOnlyKey()); } catch (e) { }
      idbStatsCache = null;
      return row;
    }).catch(function () { return null; });
  }
  function idbOnlyKey() { return bookKey() + '::idbOnly'; }
  /* localStorage 写不进去时：整本账写进大容量库，并立标记。返回 Promise<boolean>。 */
  function idbOnlySave() {
    if (!idbOK()) return Promise.resolve(false);
    var row = idbSnapshotRow();
    if (!row) return Promise.resolve(false);
    return idbPut(row).then(function () {
      try { localStorage.setItem(idbOnlyKey(), JSON.stringify({ t: row.t, at: row.at, bytes: row.bytes, by: TAB_ID })); } catch (e) { softFail('写「仅 IDB」标记', e); }
      idbStatsCache = null;
      return true;
    }).catch(function () { return false; });
  }
  /* 启动时检查：大容量库里有没有「比 localStorage 更新」的一本账？
     有 → 接管、重绘。返回 Promise<boolean>（是否接管了）。 */
  function idbRecover() {
    if (!idbOK()) return Promise.resolve(false);
    var marker = null;
    try { marker = JSON.parse(localStorage.getItem(idbOnlyKey()) || 'null'); } catch (e) { marker = null; }
    return idbGet(bookKey()).then(function (row) {
      if (!row || !row.data) return false;
      var localT = '';
      try {
        var p = JSON.parse(localStorage.getItem(bookKey()) || 'null');
        if (p && p.t) localT = p.t;
      } catch (e) { }
      var rowT = row.t || '';
      // 只接管「更新」的那份：有 ::idbOnly 标记，或 IDB 里的时间戳比 localStorage 里的新
      var takeIt = (marker && (!localT || rowT >= (marker.t || ''))) || (rowT && (!localT || rowT > localT));
      if (!takeIt) return false;
      var parsed;
      try { parsed = JSON.parse(row.data); } catch (e) { return false; }
      db = migrate(parsed);
      rebuildMonths();
      undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
      try { if (typeof settleEnsure === 'function') settleEnsure(db); } catch (e) { softFail('核销记录补齐', e); }
      // 试着把这份写回 localStorage（可能还是满的，那就继续只存 IDB）
      try { save(true); } catch (e) { softFail('从 IDB 恢复后回写 localStorage', e); }
      try {
        if (window.FBApp && typeof window.FBApp.render === 'function') window.FBApp.render();
        if (window.FBApp && typeof window.FBApp.toast === 'function') {
          window.FBApp.toast('已从本机大容量库（IndexedDB）恢复最新一份账（localStorage 那份不是最新）', 'warn');
        }
      } catch (e) { }
      return true;
    }).catch(function () { return false; });
  }
  /* 删账套时把它的快照也删掉，否则库会越堆越大（而且可能被误恢复）。 */
  function idbDelBook(id) {
    if (!idbOK()) return Promise.resolve(0);
    var key = id === 'main' ? STORE_KEY : STORE_KEY + '::b::' + id;
    return idbDel(key).then(function () { idbStatsCache = null; return 1; }).catch(function () { return 0; });
  }
  /* 给界面用：两层的用量各是多少。Promise<{ok, books, bytes, list}>。 */
  function storageTier() {
    if (!idbOK()) return Promise.resolve({ ok: false, books: 0, bytes: 0, list: [] });
    if (idbStatsCache) return Promise.resolve(idbStatsCache);
    return idbAll().then(function (rows) {
      var bytes = 0;
      var list = rows.map(function (r) { bytes += (+r.bytes || 0); return { id: r.id, name: r.name || '', t: r.t, at: r.at, bytes: +r.bytes || 0 }; });
      list.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      idbStatsCache = { ok: true, books: list.length, bytes: bytes, list: list.slice(0, 12) };
      return idbStatsCache;
    }).catch(function () { return { ok: false, books: 0, bytes: 0, list: [] }; });
  }
