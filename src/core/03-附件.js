  /* ---------- 持久化 ---------- */
  // 造种时 generateMonth 需要读取全局 db（预算/目标/meta），因此先落好空库再填充
  function seedFresh() {
    db = freshDB();
    /* v251：MONTH_START 被上一本账改成过别的起点（测试里切来切去，浏览器里新建过晚启用的账套都会），
       不还原它，rebuildMonths 会从旧起点起算，种子账套的 2025-01 就丢了，seedInto 里
       mIdx(month) - mIdx('2025-01') 也算成负数 —— 定版数字会跟着变（实测 8 月收入 1,218,700 → 979,200）。
       种子账套的区间是固定的：2025-01 起、DATA_END 止。 */
    MONTH_START = '2025-01';
    rebuildMonths();      // 必须先把 MONTHS 填满，seedInto 才能逐月造数
    return seedInto(db);
  }
  /* ---------- 附件（v25：按账套隔离，删记录连带删） ---------- */
  // 附件 blob 存在 IndexedDB（app 侧），key 必须带账套前缀，
  // 否则多账套并存时「清理孤儿附件」会把别的账套的文件当孤儿删掉。
  function attachPrefix() { return 'bk_' + curBook + '::'; }
  // 删这些记录之前，把它们的附件 id 连同当前账套一起交给调用方（app 侧）去 IndexedDB 删
  function attachIdsOf(list) {
    var out = [];
    (list || []).forEach(function (r) {
      (r && r.files || []).forEach(function (f) { if (f && f.id) out.push(String(f.id)); });
    });
    return out;
  }
  function newAttachId() {
    return attachPrefix() + 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  // 撤销栈里那些「还能被恢复」的记录，它们的附件不能被清理掉
  function trashedAttachIds() {
    var out = [];
    (undoStack || []).forEach(function (e) {
      if (!e) return;
      if (e.rec) out = out.concat(attachIdsOf([e.rec]));
      if (e.recs) out = out.concat(attachIdsOf(e.recs));
      if (e.created) (e.created).forEach(function (x) { out = out.concat(attachIdsOf([x && x.rec ? x.rec : x])); });
      // v28：按年清理的撤销条目把该年记录分模块存在 byMod 里，这些附件也得保护住，
      // 否则清理后可撤销、但附件已经被 gcAttachments() 收走了。
      if (e.byMod) Object.keys(e.byMod).forEach(function (k) { out = out.concat(attachIdsOf(e.byMod[k] || [])); });
    });
    return out;
  }
  // 恢复备份时把附件 id 换成当前账套前缀（换了账套还能正常清理/打开）
  function remapAttachIds(map) {
    var n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        (r.files || []).forEach(function (f) {
          if (map && map[f.id]) { f.id = map[f.id]; n++; }
        });
      });
    });
    if (n) save(true);
    return n;
  }
  // app 侧注册：记录被删后要顺手清掉它的附件（IndexedDB 在 app 侧）
  var fileHook = null;
  function setFileHook(fn) { fileHook = fn; }
  function fireFileHook(ids) {
    if (!fileHook || !ids || !ids.length) return;
    try { fileHook(ids); } catch (e) { }
  }
  /* ---------- 存储用量与按年归档（v7） ---------- */
  /* v95：一次遍历同时算两份账。
     「本账套」= 当前这本账占多少（用户想知道的）；
     「整站」= 本系统在这个浏览器里一共占多少（决定会不会写不进去的）。
     以前只报前者，面板还写着「各账套独立计算」—— 那是错的：浏览器的
     5MB 配额按 origin 共享，所有账套、所有键一起挤这一份。 */
  /* v96 P0-3：真实配额。原来 LIMIT 写死 5MB —— Chrome 早就是「最多 10MB 或磁盘的 60%」，
     Safari 私有模式可能只有几百 KB，Firefox 又不一样。写死一个数会让人在两个方向上被误导：
     以为还很宽裕（其实快满了），或者以为快满了（其实还能记好几年）。
     navigator.storage.estimate() 是异步的，所以这里同步返回「按 5MB 估的」，由 app 侧
     拿到真实值后再覆盖（setStorageQuota），面板随之刷新。拿不到（老浏览器/隐私模式）就保持 5MB。 */
  var realQuota = 0;   // 0 = 还没探测到，沿用 5MB
  function setStorageQuota(bytes) {
    if (isFinite(bytes) && bytes > 0) realQuota = bytes;
    return realQuota;
  }
  function storageLimit() { return realQuota || (5 * 1024 * 1024); }

  function storageUsage() {
    var base = curBook === 'main' ? STORE_KEY : STORE_KEY + '::b::' + curBook;
    var bytes = 0, keys = 0, siteBytes = 0, siteKeys = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        if (key.indexOf(STORE_KEY) !== 0) continue;      // 不是本系统的键（别的网页）不数
        var v = localStorage.getItem(key) || '';
        var sz = key.length + v.length * 2;              // localStorage 按 UTF-16 计
        siteBytes += sz; siteKeys++;
        var hit = (curBook === 'main')
          ? (key === base || key === base + '::meta' || key.indexOf(base + '::rec::') === 0)
          : (key.indexOf(base + '::') === 0);
        if (!hit) continue;
        keys++; bytes += sz;
      }
    } catch (e) { }
    var LIMIT = storageLimit();
    return {
      bytes: bytes, kb: Math.round(bytes / 1024), keys: keys, limit: LIMIT,
      limitKb: Math.round(LIMIT / 1024), real: !!realQuota,
      pct: Math.min(1, bytes / LIMIT), records: bookRecCount(),
      siteBytes: siteBytes, siteKb: Math.round(siteBytes / 1024),
      siteKeys: siteKeys, sitePct: Math.min(1, siteBytes / LIMIT),
      // 整站还剩多少（KB），给「还能记多久」这类提示用
      siteLeftKb: Math.max(0, Math.round((LIMIT - siteBytes) / 1024))
    };
  }
  /* ---------------- v92：导出与归档 ---------------- */
  // 内容指纹：把「这一年有哪些记录、每条的关键字段」压成一个短字符串。
  // 用途只有一个 —— 归档文件导出去之后再拿回来时，能一眼看出来
  // 「文件里的数」和「库里现在的数」是不是同一份，不用逐行对。
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  // 只看「会进报表」的字段：金额/日期/状态/往来单位，改动标题或备注不算换了版本
  var FP_KEYS = ['date', 'amount', 'party', 'status', 'kind', 'rate', 'taxAmt', 'paid', 'collected', 'recovered'];
  function rowFp(r) {
    var parts = [];
    for (var i = 0; i < FP_KEYS.length; i++) {
      var v = r[FP_KEYS[i]];
      if (v == null || v === '') continue;
      parts.push(FP_KEYS[i] + '=' + (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
    }
    return parts.join('|');
  }
  function dataFingerprint(recs) {
    var ks = Object.keys(recs || {}).sort(), buf = [];
    ks.forEach(function (k) {
      var rows = (recs[k] || []).slice().filter(function (r) { return r && r.status !== '已作废'; });
      rows.sort(function (a, b) { return String(a.id || '').localeCompare(String(b.id || '')); });
      rows.forEach(function (r) { buf.push(k + ':' + (r.id || '') + ':' + rowFp(r)); });
    });
    return fnv1a(buf.join('\n'));
  }
  // 某一年在库里的「事实」：条数、指纹、附件数、月份覆盖
  function yearFacts(year) {
    var y = String(year || '').slice(0, 4);
    var recs = {}, months = {}, n = 0, files = 0, byMod = {};
    Object.keys(db.records || {}).forEach(function (k) {
      var rows = (db.records[k] || []).filter(function (r) { return String(r.date || '').slice(0, 4) === y; });
      if (!rows.length) return;
      recs[k] = rows; n += rows.length; byMod[k] = rows.length;
      rows.forEach(function (r) {
        var m = String(r.date || '').slice(0, 7);
        if (m) months[m] = (months[m] || 0) + 1;
        files += (r && r.files || []).length;
      });
    });
    return {
      year: y, count: n, byMod: byMod, months: months, files: files,
      fp: dataFingerprint(recs), records: recs
    };
  }
  // 归档台账：db.archives 里每一条 = 一份已经导出去的文件
  function archiveList() { return (db.archives || []).slice().reverse(); }
  function archiveOfYear(year) {
    var y = String(year || '').slice(0, 4);
    return (db.archives || []).filter(function (a) { return a.year === y; });
  }
  function archiveAdd(entry) {
    if (!Array.isArray(db.archives)) db.archives = [];
    // 同一年同一个指纹只留最新一条，避免反复导出把台账撑满
    db.archives = db.archives.filter(function (a) {
      return !(a.year === entry.year && a.fp === entry.fp && a.kind === entry.kind);
    });
    db.archives.push(entry);
    if (db.archives.length > 200) db.archives = db.archives.slice(db.archives.length - 200);
    save();
    return entry;
  }
  function archiveLog(list) { db.archives = list || []; save(); }
  // 缺口清单：一年 12 个月，哪个月一条记录都没有 —— 归档前先照亮一下，
  // 免得把「漏录的月份」当成「这个月没生意」一起封存。
  function archiveGaps(year) {
    var y = String(year || '').slice(0, 4);
    var f = yearFacts(y), gaps = [], have = [];
    for (var m = 1; m <= 12; m++) {
      var key = y + '-' + ('0' + m).slice(-2);
      if (f.months[key]) have.push({ month: key, n: f.months[key] });
      else gaps.push(key);
    }
    return { year: y, gaps: gaps, have: have, count: f.count, fp: f.fp, files: f.files };
  }
  // 核对：台账里最新那份归档，跟库里现在的数还对得上吗
  // 返回 { status:'ok'|'changed'|'none', ledger, now, delta }
  function archiveVerify(year) {
    var y = String(year || '').slice(0, 4);
    var now = yearFacts(y);
    var list = archiveOfYear(y);
    if (!list.length) return { status: 'none', year: y, now: now, ledger: null };
    var last = list[list.length - 1];
    var same = last.fp === now.fp && +last.count === +now.count;
    return {
      status: same ? 'ok' : 'changed', year: y, now: now, ledger: last,
      delta: { count: now.count - (+last.count || 0), files: now.files - (+last.files || 0) }
    };
  }
  // 多年一起归档：一个文件装几年，省得一年一个文件、十几份散在下载目录里
  function multiYearSlice(years) {
    var ys = (years || []).map(function (y) { return String(y || '').slice(0, 4); })
      .filter(function (y) { return /^\d{4}$/.test(y); })
      .sort();
    var out = {}, n = 0, byYear = {};
    ys.forEach(function (y) {
      var f = yearFacts(y);
      if (!f.count) return;
      byYear[y] = { count: f.count, fp: f.fp, files: f.files, months: f.months };
      Object.keys(f.records).forEach(function (k) {
        (out[k] || (out[k] = [])).push.apply(out[k], f.records[k]);
        n += f.records[k].length;
      });
    });
    var bkName = (db.settings && db.settings.bookName) || '多年归档';
    return {
      kind: 'fin-workbench-years', v: VERSION, years: Object.keys(byYear).sort(),
      at: new Date().toISOString(), book: bkName, count: n, byYear: byYear,
      fp: dataFingerprint(out),
      data: {
        version: VERSION, exportedAt: new Date().toISOString(),
        meta: { bookStart: db.meta && db.meta.bookStart || '', bookName: bkName, importedFor: 'years-archive' },
        settings: Object.assign({}, db.settings || {}, { bookName: bkName }),
        opening: JSON.parse(JSON.stringify(db.opening || {})),
        records: out
      }
    };
  }
  // 年份列表（含库里有记录但没归档的年）
  // 年份列表（含库里有记录但没归档的年）
  // 按年切片：只导出某一年，给「一年一归档」用
  function yearSlice(year) {
    var y = String(year || '').slice(0, 4);
    var out = {};
    var n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      var rows = (db.records[k] || []).filter(function (r) { return String(r.date || '').slice(0, 4) === y; });
      if (rows.length) { out[k] = rows; n += rows.length; }
    });
    // v27：这个文件以前「只能看不能装」——导出的是 {records} 扁平结构，
    // 而 restore 认的是备份格式 {data:{records}}，直接拿去恢复必定报「格式不正确」。
    // 现在补一个 data 壳，导出的文件本身就能当备份恢复进另一个账套。
    var bkName = (db.settings && db.settings.bookName) || (y + ' 年归档');
    // v92：归档文件自带「指纹 + 月份覆盖 + 附件清单」。
    // 以后拿它对账时，不用逐行比，先看 fp 一致不一致就知道是不是同一份数。
    var facts = yearFacts(y);
    var files = [];
    Object.keys(out).forEach(function (k) {
      (out[k] || []).forEach(function (r) {
        (r && r.files || []).forEach(function (f) {
          files.push({ id: f.id, name: f.name, rec: r.id, mod: k, size: f.size || 0 });
        });
      });
    });
    return {
      kind: 'fin-workbench-year', v: VERSION, year: y, at: new Date().toISOString(), book: bkName,
      count: n, records: out,
      fp: facts.fp, months: facts.months, files: files, filesTotal: files.length,
      data: {
        version: VERSION,
        exportedAt: new Date().toISOString(),
        meta: { bookStart: db.meta && db.meta.bookStart || '', bookName: bkName, importedFor: 'year-archive' },
        settings: Object.assign({}, db.settings || {}, { bookName: bkName }),
        opening: JSON.parse(JSON.stringify(db.opening || {})),
        records: out
      }
    };
  }
  // v27：某一年份的记录上挂着多少个附件 —— 「清理该年」前要如实告诉用户会丢多少文件
  function attachCountOfYear(year) {
    var y = String(year || '').slice(0, 4), n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (String(r.date || '').slice(0, 4) !== y) return;
        n += (r && r.files || []).length;
      });
    });
    return n;
  }
  function yearCount(year) {
    var y = String(year || '').slice(0, 4), n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) { if (String(r.date || '').slice(0, 4) === y) n++; });
    });
    return n;
  }
  // 清理某一年（调用前务必先导出该年备份）
  // v27：清掉的记录如果带附件，附件也一并回收 —— 否则按年归档清完，
  // 文件库里那些 blob 会一直占着几个 GB，而界面上已经看不到任何入口。
  // v28：这一步现在可撤销（Ctrl+Z）。能塞进撤销栈时先不删附件 —— 附件 id 会被
  //   trashedAttachIds() 保护，撤销后原文件还能打开；等这条撤销记录被挤出栈，
  //   下次启动的 gcAttachments() 才真正回收。数据量太大塞不进栈时，退回老行为
  //   （直接回收附件）并在 lastPurgeInfo 里标 undoable=false，让界面如实告知。
  var lastPurge = null;
  function lastPurgeInfo() { return lastPurge; }
  function purgeYear(year, opt) {
    var y = String(year || '').slice(0, 4);
    if (!/^\d{4}$/.test(y)) return 0;
    var n = 0, byMod = {};
    Object.keys(db.records || {}).forEach(function (k) {
      var keep = [];
      (db.records[k] || []).forEach(function (r) {
        if (String(r.date || '').slice(0, 4) === y) { n++; (byMod[k] || (byMod[k] = [])).push(r); } else keep.push(r);
      });
      db.records[k] = keep;
    });
    lastPurge = null;
    if (!n) return 0;
    var entry = { type: 'purgeYear', byMod: byMod, label: '清理 ' + y + ' 年 ' + n + ' 条' };
    var size = 0;
    try { size = JSON.stringify(entry).length; } catch (e) { size = 0; }
    var undoable = size > 0 && size <= UNDO_MAX_BYTES;
    if (undoable) {
      pushUndo(entry);                       // 附件先留着，撤销栈保护它
    } else {
      var all = [];
      Object.keys(byMod).forEach(function (k) { all = all.concat(byMod[k]); });
      fireFileHook(attachIdsOf(all));        // 塞不进栈 → 直接回收，界面会说明不可撤销
    }
    logAudit('purge', null, null, { note: '清理 ' + y + ' 年数据 ' + n + ' 条' + (undoable ? '（可撤销）' : '（数据量大，不可撤销）') });
    dropIndex();
    rebuildMonths();
    rebuildAllSeries();
    save(true);
    lastPurge = { year: y, n: n, undoable: undoable, bytes: size };
    return n;
  }

