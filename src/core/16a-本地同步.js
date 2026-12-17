  /* ============================================================
   * v96 · 本地打通 + 同步备份（纯逻辑层，不碰浏览器 API）
   *
   * 为什么要有这一层：账套默认只活在浏览器的 localStorage 里 ——
   * 换个浏览器、清一次缓存、换台电脑，数据就没了。小公司没有 IT，
   * 最靠谱的「保险」是：把每次保存顺手写一份 JSON 到你自己的文件夹里，
   * 这个文件夹你还能用网盘同步（OneDrive / 坚果云 / iCloud），
   * 于是「本机自动备份 + 云端异地副本」一次搞定，不依赖任何服务器。
   *
   * 浏览器侧真正落盘要用 File System Access API（showDirectoryPicker），
   * 那是 app 层的活；这里只负责「什么时候该备份、文件叫什么、留几份、删哪些」
   * —— 全是纯函数，unit 里能逐条测，不用开浏览器。
   * ============================================================ */

  var SYNC_DEF = {
    enabled: false,      // 用户是否开启自动同步
    dirName: '',         // 选中的文件夹名（只用来显示；真正的句柄在 app 层 IndexedDB）
    intervalMin: 5,      // 两次自动备份的最小间隔（分钟）；0 = 每次保存都写
    keep: 30,            // 文件夹里保留最近多少份，多的自动删（0 = 不自动删）
    lastAt: '',          // 上次成功写入的时间
    lastFile: '',        // 上次写入的文件名
    lastErr: '',         // 上次失败原因（空 = 没失败过）
    total: 0,            // 累计写入次数（了解即可）
    verifiedAt: ''       // v209：用户已去网盘确认能看到备份的时间
  };

  function syncConfig() {
    db.settings = db.settings || {};
    var s = db.settings.localSync || {};
    var out = {};
    Object.keys(SYNC_DEF).forEach(function (k) {
      out[k] = (s[k] == null) ? SYNC_DEF[k] : s[k];
    });
    return out;
  }

  function setSyncConfig(patch) {
    patch = patch || {};
    db.settings = db.settings || {};
    var cur = syncConfig();
    Object.keys(patch).forEach(function (k) {
      if (!(k in SYNC_DEF)) return;
      cur[k] = patch[k];
    });
    // 夹到合法区间，别让 UI 传进来个 -3 或 100 万
    cur.intervalMin = Math.max(0, Math.min(1440, +cur.intervalMin || 0));
    cur.keep = Math.max(0, Math.min(500, Math.floor(+cur.keep || 0)));
    db.settings.localSync = cur;
    save(true);
    return cur;
  }

  /* 文件名的规矩（很重要，用户一眼要能看出是哪个账套、哪一天）：
     财务工作台_主账套_20261211-0730.json
     · 同一分钟内重复备份加 -2/-3，别覆盖
     · 账套名里的 \ / : * ? " < > | 全换掉，Windows 不认 */
  function backupFileName(bookName, dt, seq) {
    var d = dt instanceof Date ? dt : new Date(dt || Date.now());
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    var stampStr = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
    var safe = String(bookName || '主账套').replace(/[\\\/:*?"<>|\s]+/g, '_').slice(0, 40) || '主账套';
    var tail = (seq && seq > 1) ? '-' + seq : '';
    return '财务工作台_' + safe + '_' + stampStr + tail + '.json';
  }

  /* 该不该现在自动备份。
     · 没开 → 不备份
     · 从没备份过 → 立刻备份
     · intervalMin = 0 → 每次保存都备份
     · 否则距上次成功超过 intervalMin 才备份
     返回 { due, why } —— why 是给界面显示的原因，不是报错。 */
  function syncDue(now) {
    var c = syncConfig();
    if (!c.enabled) return { due: false, why: '未开启' };
    var t = now == null ? Date.now() : (now instanceof Date ? now.getTime() : +now);
    if (!c.lastAt) return { due: true, why: '首次备份' };
    var last = Date.parse(c.lastAt);
    if (isNaN(last)) return { due: true, why: '上次时间异常' };
    if (c.intervalMin <= 0) return { due: true, why: '每次保存都备份' };
    var gapMin = (t - last) / 60000;
    if (gapMin >= c.intervalMin) return { due: true, why: '距上次 ' + Math.round(gapMin) + ' 分钟' };
    return { due: false, why: '距上次才 ' + Math.round(gapMin) + ' 分钟，未到间隔' };
  }

  /* 备份写入成功后记账。fail 传错误信息则只记失败、不改 lastAt
     （下次保存会立刻重试，不会因为一次失败就等一个间隔）。 */
  function markSynced(fileName, now, fail) {
    var c = syncConfig();
    if (fail) {
      c.lastErr = String(fail).slice(0, 200);
      db.settings.localSync = c;
      save(true);
      return c;
    }
    var t = now == null ? new Date() : (now instanceof Date ? now : new Date(now));
    c.lastAt = t.toISOString();
    c.lastFile = fileName || '';
    c.lastErr = '';
    c.total = (+c.total || 0) + 1;
    db.settings.localSync = c;
    save(true);
    return c;
  }

  /* 只保留最近 keep 份：给一串文件名（或 [{name, at}]），返回「该删哪些」。
     排序统一按名字里的时间戳倒序 —— 名字本身就是时间，比文件系统的 mtime 可靠
     （网盘同步回来的文件 mtime 经常是乱的）。
     非本工具生成的文件（名字对不上）一律不动，别删用户别的东西。 */
  /* v97 P0-2：按账套分组保留。
     以前对所有文件一起排序取前 keep 份 —— 主账套 3 份 + 分公司账 3 份、keep=4 时，
     两本账最老的各被挤掉一份；keep=3 更糟，一本账能把另一本挤没。
     账套名就写在文件名里（财务工作台_<账套名>_<日期>-<时分>[-序号].json），按它分桶，各留各的。 */
  function backupsToPrune(names, keep) {
    keep = (keep == null) ? syncConfig().keep : +keep;
    if (!keep || keep <= 0) return [];
    var buckets = {};
    (names || []).forEach(function (x) {
      var n = (typeof x === 'string') ? x : (x && x.name);
      if (!n) return;
      var m = /^财务工作台_(.+)_(\d{8}-\d{4})(?:-(\d+))?\.json$/.exec(n);
      if (!m) return;                       // 不是我们的文件，不碰
      var book = m[1];
      (buckets[book] = buckets[book] || []).push({
        name: n,
        key: m[2] + '-' + ('0000' + (m[3] || '1')).slice(-4)
      });
    });
    var out = [];
    Object.keys(buckets).forEach(function (bk) {
      var arr = buckets[bk].sort(function (a, b) { return a.key < b.key ? 1 : (a.key > b.key ? -1 : 0); });
      arr.slice(keep).forEach(function (x) { out.push(x.name); });
    });
    return out;
  }

  /* 校验一份「从本地文件夹拿回来的」备份，能不能用。
     不直接 importData（那会立刻改库），先只看结构、版本、记录数，
     让用户确认「这份确实是你要恢复的那份」再动手。 */
  function inspectBackup(obj) {
    if (!obj || typeof obj !== 'object') return { ok: false, err: '不是有效的 JSON 对象' };
    if (obj.app && obj.app !== '财务工作台') return { ok: false, err: '这不是财务工作台的备份（app=' + obj.app + '）' };
    // v97 P0-1：多账套备份 —— 顶层没有 data，账套都在 books[] 里
    if (obj.multi && Array.isArray(obj.books) && obj.books.length) {
      var cnt = 0, books = [];
      obj.books.forEach(function (b) {
        var n = 0;
        if (b && b.data && b.data.records) {
          Object.keys(b.data.records).forEach(function (k) { n += (b.data.records[k] || []).length; });
        }
        cnt += n;
        books.push({ id: (b && b.id) || '', name: (b && b.name) || '', records: n });
      });
      var ver0 = +obj.version || 0;
      return {
        ok: true, multi: true, books: books,
        version: ver0, newer: ver0 > (+VERSION || 0),
        exportedAt: obj.exportedAt || '',
        records: cnt,
        modules: {},
        hasFiles: Array.isArray(obj.files) && obj.files.length > 0,
        files: Array.isArray(obj.files) ? obj.files.length : 0,
        bookName: books.length + ' 本账套'
      };
    }
    var d = obj.data;
    if (!d || !d.records) return { ok: false, err: '备份里没有 data.records' };
    var cnt = 0, mods = {};
    Object.keys(d.records).forEach(function (k) {
      var n = (d.records[k] || []).length;
      if (n) { mods[k] = n; cnt += n; }
    });
    var ver = +obj.version || 0;
    var cur = +VERSION || 0;
    return {
      ok: true,
      version: ver,
      newer: ver > cur,                    // 比当前版本还新 → 恢复可能丢字段，要提醒
      exportedAt: obj.exportedAt || (d.updatedAt || ''),
      records: cnt,
      modules: mods,
      hasFiles: Array.isArray(obj.files) && obj.files.length > 0,
      files: Array.isArray(obj.files) ? obj.files.length : 0,
      bookName: (d.meta && d.meta.bookName) || ''
    };
  }

  /* v209 · 网盘同步「小白三步」的状态机（纯逻辑，unit 可测）
     第 1 步：选一个网盘同步文件夹（客户端负责把文件传上去，这里只选文件夹）
     第 2 步：现在写一份（lastAt 有了）
     第 3 步：去网盘里确认能看到（verifiedAt 有了，用户自己点确认）
     返回 { step, done, steps:[{n,title,done}], dirName, lastFile, lastAt } */
  function syncWizard() {
    var c = syncConfig();
    var picked = !!(c.enabled && c.dirName);
    var wrote = !!c.lastAt;
    var checked = !!c.verifiedAt;
    var steps = [
      { n: 1, title: '选一个网盘同步文件夹', done: picked },
      { n: 2, title: '现在写一份备份', done: wrote },
      { n: 3, title: '去网盘里确认能看到', done: checked }
    ];
    var step = 4;
    if (!picked) step = 1; else if (!wrote) step = 2; else if (!checked) step = 3;
    return {
      step: step, done: step === 4, steps: steps,
      dirName: c.dirName || '', lastFile: c.lastFile || '', lastAt: c.lastAt || ''
    };
  }

  /* 一句人话的「同步状态」，给按钮 tooltip / 面板用 */
  function syncStatusText() {
    var c = syncConfig();
    if (!c.enabled) return '本地同步未开启';
    var where = c.dirName ? '「' + c.dirName + '」' : '所选文件夹';
    if (c.lastErr) return '上次备份失败：' + c.lastErr;
    if (!c.lastAt) return '已绑定' + where + '，还没备份过';
    var t = new Date(c.lastAt);
    var mm = Math.floor((Date.now() - t.getTime()) / 60000);
    var ago = mm < 1 ? '刚刚' : (mm < 60 ? mm + ' 分钟前' : (Math.floor(mm / 60) + ' 小时前'));
    return '已同步到' + where + ' · ' + ago + ' · 累计 ' + (c.total || 0) + ' 份';
  }
