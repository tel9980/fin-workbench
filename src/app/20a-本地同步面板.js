  /* ============================================================
   * v96 · 本地同步（app 层：选文件夹 + 自动写备份 + 从文件夹恢复）
   *
   * 核心逻辑（什么时候备份、文件叫什么、留几份）都在 core 的
   * 16a-本地同步.js 里，可单测；这里只做浏览器动作：
   *   · showDirectoryPicker 让用户选一个文件夹，一次授权长期可用
   *   · 目录句柄存进 IndexedDB，下次打开还认得（localStorage 存不了）
   *   · 每次保存后按「最小间隔」偷偷写一份 JSON 进去
   *   · 那个文件夹可以放网盘同步目录 → 等于本机备份 + 云端异地副本
   * ============================================================ */
  var SYNCH_KEY_BASE = "dirHandle", _syncing = false, _lastPrune = 0;
  // v97 P0-2：句柄按账套分开存 —— 全站一个句柄时，点「断开」会把别的账套的自动备份一起断掉
  function SYNCH_KEY() { return SYNCH_KEY_BASE + ":" + ((FB && FB.bookId) ? FB.bookId() : "main"); }

  function synchSupported() { return typeof window.showDirectoryPicker === 'function'; }

  function idbSynchPut(obj) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_SYNCH, 'readwrite');
        tx.objectStore(IDB_SYNCH).put(obj);
        tx.oncomplete = function () { res(obj); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function idbSynchGet(id) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_SYNCH, 'readonly');
        var rq = tx.objectStore(IDB_SYNCH).get(id);
        rq.onsuccess = function () { res(rq.result || null); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  }
  function idbSynchDel(id) {
    return idbOpen().then(function (d) {
      return new Promise(function (res) {
        var tx = d.transaction(IDB_SYNCH, 'readwrite');
        tx.objectStore(IDB_SYNCH).delete(id);
        tx.oncomplete = function () { res(true); };
        tx.onerror = function () { res(false); };
      });
    });
  }
  function getDirHandle() { return idbSynchGet(SYNCH_KEY()).then(function (r) { return (r && r.handle) || null; }).catch(function () { return null; }); }

  function ensurePerm(handle, mode) {
    if (!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({ mode: mode }).then(function (p) {
      if (p === 'granted') return true;
      if (!handle.requestPermission) return false;
      return handle.requestPermission({ mode: mode }).then(function (q) { return q === 'granted'; });
    }).catch(function () { return false; });
  }

  function listDir(handle) {
    var out = [], it = handle.values();
    function step() {
      return it.next().then(function (r) {
        if (r.done) return out;
        out.push(r.value);
        return step();
      });
    }
    return step();
  }
  function fileExists(handle, name) {
    return handle.getFileHandle(name).then(function () { return true; }).catch(function () { return false; });
  }
  function nextFreeName(handle, book, now) {
    function trySeq(seq) {
      var nm = FB.backupFileName(book, now, seq);
      return fileExists(handle, nm).then(function (ex) {
        if (!ex) return nm;
        if (seq >= 30) throw new Error('同一分钟内备份次数过多');
        return trySeq(seq + 1);
      });
    }
    return trySeq(1);
  }

  // 真正写一份 JSON 到文件夹（不含附件 base64，保持轻量；附件要整包带走用 zip 备份）
  function writeBackup(handle) {
    var book = (FB.bookName && FB.bookName()) || '财务工作台';
    var now = new Date();
    var payload = FB.exportData();               // 会顺手记 lastBackupAt
    var text = JSON.stringify(payload);
    return nextFreeName(handle, book, now).then(function (name) {
      return handle.getFileHandle(name, { create: true }).then(function (fh) {
        return fh.createWritable().then(function (w) {
          return w.write(new Blob([text], { type: 'application/json' })).then(function () {
            return w.close();
          });
        });
      }).then(function () { return name; });
    });
  }

  function pruneDir(handle) {
    var keep = FB.syncConfig().keep;
    if (!keep) return Promise.resolve(0);
    return listDir(handle).then(function (entries) {
      var names = entries.map(function (e) { return e.name; });
      var del = FB.backupsToPrune(names, keep);
      return del.reduce(function (p, n) {
        return p.then(function () { return handle.removeEntry(n).catch(function () { }); });
      }, Promise.resolve()).then(function () { return del.length; });
    }).catch(function () { return 0; });
  }

  // force=true 手动立即备份；false 按间隔自动判断
  function doAutoBackup(force) {
    if (!synchSupported()) return Promise.resolve({ ok: false, why: '这个浏览器不支持选文件夹' });
    var c = FB.syncConfig();
    if (!c.enabled) return Promise.resolve({ ok: false, why: '未开启' });
    if (_syncing) return Promise.resolve({ ok: false, why: '正在同步' });
    var d = FB.syncDue();
    if (!d.due && !force) return Promise.resolve({ ok: false, why: d.why });
    _syncing = true;
    return getDirHandle().then(function (h) {
      if (!h) throw new Error('还没选择文件夹');
      return ensurePerm(h, 'readwrite').then(function (ok) {
        if (!ok) throw new Error('没有该文件夹的写入权限');
        return writeBackup(h).then(function (name) {
          return pruneDir(h).then(function () { return name; });
        });
      });
    }).then(function (name) {
      _syncing = false;
      FB.markSynced(name, new Date());
      return { ok: true, file: name };
    }).catch(function (e) {
      _syncing = false;
      var msg = (e && e.message) || String(e);
      FB.markSynced(null, null, msg);
      return { ok: false, why: msg };
    });
  }

  function bindFolder() {
    if (!synchSupported()) { toast('当前浏览器不支持「选文件夹」，请用 Chrome / Edge；也可以用上面的导出备份', 'warn'); return Promise.resolve(null); }
    return window.showDirectoryPicker({ mode: 'readwrite', id: 'finwb-sync' }).then(function (h) {
      return ensurePerm(h, 'readwrite').then(function (ok) {
        if (!ok) throw new Error('没有拿到写入权限');
        return idbSynchPut({ id: SYNCH_KEY(), handle: h }).then(function () {
          FB.setSyncConfig({ enabled: true, dirName: h.name, lastErr: '' });
          return h;
        });
      });
    });
  }

  function openLocalSync() {
    var sup = synchSupported();
    function card() {
      var c = FB.syncConfig();
      var stTxt = FB.syncStatusText();
      var errBar = c.lastErr ? '<div class="bk-warn">上次失败：' + esc(c.lastErr) + '</div>' : '';
      var body =
        '<div class="bk-card"><div class="bk-title">本地同步 · 自动备份到你自己的文件夹</div>' +
        '<p class="modal-text">选一个文件夹（建议放网盘同步目录，如 OneDrive / 坚果云 / iCloud），' +
        '之后每次保存都会按间隔自动写一份 JSON 备份进去。' +
        '<b>数据始终在你自己的电脑上</b>，不经过任何服务器；网盘会把副本同步到云端，等于多一份异地备份。</p>' +
        (sup ? '' : '<div class="bk-warn">这个浏览器不支持「选文件夹」（需要 Chrome / Edge 等 Chromium 内核）。可以继续用上面的导出备份。</div>') +
        '<div class="bk-meta" id="lsStatus">' + esc(stTxt) + '</div>' + errBar +
        '<div class="bk-btn-row">' +
        '<button class="btn primary" id="lsPick"' + (sup ? '' : ' disabled') + '>' + (c.dirName ? '重新选择文件夹…' : '选择文件夹…') + '</button>' +
        '<button class="btn ghost" id="lsNow"' + (c.dirName ? '' : ' disabled') + '>立即备份一次</button>' +
        '<button class="btn ghost" id="lsRestore"' + (c.dirName ? '' : ' disabled') + '>从文件夹恢复…</button>' +
        '<button class="btn ghost" id="lsOff"' + (c.dirName ? '' : ' disabled') + '>断开</button>' +
        '</div></div>' +
        '<div class="bk-card"><div class="bk-title">同步设置</div>' +
        '<div class="syn-row"><span class="syn-lbl">自动备份间隔</span>' +
        '<select class="inp sm" id="lsInterval">' +
        [0, 5, 15, 30, 60, 180].map(function (m) {
          var t = m === 0 ? '每次保存都备份' : ('每 ' + m + ' 分钟最多一次');
          return '<option value="' + m + '"' + (+c.intervalMin === m ? ' selected' : '') + '>' + t + '</option>';
        }).join('') +
        '</select></div>' +
        '<div class="syn-row"><span class="syn-lbl">保留最近</span>' +
        '<input class="inp sm" id="lsKeep" type="number" min="0" max="500" value="' + (+c.keep || 0) + '" style="width:80px"> <span class="bk-meta">份（多的自动删；0 = 不自动删）</span></div>' +
        '<div class="bk-meta">文件名形如「财务工作台_主账套_20261211-0730.json」，按时间排，一眼能看出是哪天哪套。' +
        '文件夹里不是本工具生成的文件<b>绝不会被删</b>。</div>' +
        (function () {
          // v97 P0-2：句柄与保留份数都按账套分开，这里把范围说明白，别让人以为「断开」是全站生效
          var bl = (FB.books && FB.books()) || [];
          var cur = (FB.bookName && FB.bookName()) || '当前账套';
          if (bl.length <= 1) return '';
          return '<div class="bk-meta">这个文件夹只服务『' + esc(cur) + '』这一本账 —— ' +
            '你有 ' + bl.length + ' 本账，每本的「保留份数」各算各的，断开也只断这一本。</div>';
        })() + '</div></div>' +
        '<div class="bk-card"><div class="bk-title">从文件夹恢复</div>' +
        '<p class="modal-text">列出所选文件夹里的备份，点一份即可读回（恢复会覆盖当前数据，恢复前会自动存一份快照）。</p>' +
        '<div id="lsList" class="snap-list"><div class="bk-meta">选择文件夹后显示</div></div></div>';
      return body;
    }
    var mask = modal({
      eyebrow: '数据安全', title: '本地同步 · 自动备份',
      sub: '把备份自动写进你自己的文件夹，放网盘目录即得多一份异地副本',
      size: 'wide', body: card(), footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    function refresh() {
      var st = mask.querySelector('#lsStatus');
      if (st) st.textContent = FB.syncStatusText();
    }
    function fillList() {
      var box = mask.querySelector('#lsList');
      if (!box) return;
      getDirHandle().then(function (h) {
        if (!h) { box.innerHTML = '<div class="bk-meta">还没选择文件夹</div>'; return; }
        return ensurePerm(h, 'readwrite').then(function (ok) {
          if (!ok) { box.innerHTML = '<div class="bk-meta">没有该文件夹的读取权限，请点上面「重新选择文件夹」</div>'; return; }
          return listDir(h).then(function (entries) {
            var files = entries.filter(function (e) { return /^财务工作台_.+\.json$/.test(e.name); })
              .sort(function (a, b) { return a.name < b.name ? 1 : -1; });
            if (!files.length) { box.innerHTML = '<div class="bk-meta">文件夹里还没有备份文件</div>'; return; }
            box.innerHTML = '<table class="data mini snap-tbl"><thead><tr><th>文件</th><th style="width:120px">操作</th></tr></thead><tbody>' +
              files.map(function (f) {
                return '<tr><td>' + esc(f.name) + '</td>' +
                  '<td class="col-act"><button class="btn sm ghost" data-lsrestore="' + esc(f.name) + '">恢复</button></td></tr>';
              }).join('') + '</tbody></table>';
            Array.prototype.forEach.call(box.querySelectorAll('[data-lsrestore]'), function (b) {
              b.addEventListener('click', function () { restoreOne(h, b.getAttribute('data-lsrestore')); });
            });
          });
        });
      }).catch(function (e) { box.innerHTML = '<div class="bk-meta">读取文件夹失败：' + esc((e && e.message) || e) + '</div>'; });
    }
    function restoreOne(h, name) {
      h.getFileHandle(name).then(function (fh) { return fh.getFile(); }).then(function (file) {
        return file.text();
      }).then(function (txt) {
        var obj;
        try { obj = JSON.parse(txt); } catch (e) { toast('这个文件不是有效的 JSON', 'err'); return; }
        var info = FB.inspectBackup(obj);
        if (!info.ok) { toast('不能用这份备份：' + info.err, 'err'); return; }
        var when = info.exportedAt ? new Date(info.exportedAt).toLocaleString('zh-CN') : '未知时间';
        var warnN = info.newer ? '\n⚠ 这份备份版本（v' + info.version + '）比当前程序新，恢复后可能有字段读不出。' : '';
        if (!window.confirm('用「' + name + '」覆盖当前数据？\n\n导出时间：' + when +
          '\n记录数：' + info.records + ' 条\n附件：' + (info.hasFiles ? info.files + ' 个（会一并装回）' : '不含') + warnN +
          '\n\n恢复前会自动给当前数据存一份快照，可退回。')) return;
        snapAdd('本地同步恢复前');
        FB.importData(obj);
        var imFiles = FB.takeImportFiles() || [];
        closeModal(mask); renderNav(); render();
        if (imFiles.length) {
          toast('正在恢复 ' + imFiles.length + ' 个附件…', 'warn');
          restoreAttachFiles(imFiles).then(function (n) {
            toast('已从本地备份恢复，附件 ' + n + ' 个'); render();
          }).catch(function (e) { toast('数据已恢复，附件恢复失败：' + e.message, 'err'); });
        } else {
          toast('已从本地备份恢复全部数据');
        }
      }).catch(function (e) { toast('读取失败：' + (e && e.message), 'err'); });
    }

    mask.querySelector('#lsPick').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      bindFolder().then(function (h) {
        btn.disabled = false;
        if (!h) return;
        toast('已绑定文件夹「' + h.name + '」，正在备份第一份…', 'ok');
        return doAutoBackup(true).then(function (r) {
          if (r.ok) toast('已备份：' + r.file, 'ok'); else toast('备份没成功：' + r.why, 'err');
          closeModal(mask); openLocalSync();
        });
      }).catch(function (e) {
        btn.disabled = false;
        if (e && e.name === 'AbortError') return;   // 用户取消选择
        toast('选择文件夹失败：' + ((e && e.message) || e), 'err');
      });
    });
    mask.querySelector('#lsNow').addEventListener('click', function () {
      var btn = this; btn.disabled = true; btn.textContent = '备份中…';
      doAutoBackup(true).then(function (r) {
        btn.disabled = false; btn.textContent = '立即备份一次';
        if (r.ok) { toast('已备份：' + r.file, 'ok'); refresh(); fillList(); }
        else toast('备份没成功：' + r.why, 'err');
      });
    });
    mask.querySelector('#lsRestore').addEventListener('click', function () { fillList(); });
    mask.querySelector('#lsOff').addEventListener('click', function () {
      if (!window.confirm('断开本地同步？已写进文件夹的备份文件不受影响，只是以后不再自动备份。')) return;
      idbSynchDel(SYNCH_KEY()).then(function () {
        FB.setSyncConfig({ enabled: false, dirName: '', lastErr: '' });
        toast('已断开本地同步'); closeModal(mask); openLocalSync();
      });
    });
    var iv = mask.querySelector('#lsInterval');
    if (iv) iv.addEventListener('change', function () { FB.setSyncConfig({ intervalMin: +iv.value }); refresh(); });
    var kp = mask.querySelector('#lsKeep');
    if (kp) kp.addEventListener('change', function () { FB.setSyncConfig({ keep: +kp.value }); refresh(); });

    if (FB.syncConfig().dirName) fillList();
  }

  /* 把自动备份挂到「每次保存成功」上：同步写盘期间加锁，避免
     exportData → save → onSaved → 再备份 的死循环 */
  (function hookSaved() {
    if (typeof FB.onSaved === 'function' && !FB.onSaved._syncHooked) {
      var orig = FB.onSaved;
      var wrapped = function () {
        try { orig.apply(this, arguments); } catch (e) { console.warn('[保存后钩子] 原处理器报错', e); }
        try {
          var _ab = doAutoBackup(false);
          if (_ab && _ab.then) _ab.then(function (r) {
            if (r && r.ok === false && r.why && r.why !== '未开启' && r.why !== '正在同步' && !/还没到/.test(r.why)) {
              console.warn('[自动备份] 未成功：' + r.why);
            }
          });
        } catch (e) { console.warn('[自动备份] 调用失败', e); }
      };
      wrapped._syncHooked = true;
      FB.onSaved = wrapped;
    }
    // 启动 3 秒后试一次（只在已授权、已开启时才会真的写，不会弹权限框）
    setTimeout(function () {
      try {
        if (!FB.syncConfig().enabled) return;
        getDirHandle().then(function (h) {
          if (!h || !h.queryPermission) return;
          h.queryPermission({ mode: 'readwrite' }).then(function (p) {
            if (p === 'granted') doAutoBackup(false);
          }).catch(function (e2) { console.warn('[自动备份] 启动时检查文件夹权限失败', e2); });
        }).catch(function (e3) { console.warn('[自动备份] 启动时取文件夹句柄失败', e3); });
      } catch (e) { console.warn('[自动备份] 启动钩子装配失败', e); }
    }, 3000);
  })();

  function openLocalSyncFromBackup(mask) {
    // 从备份弹窗里的卡片按钮进来（先关掉当前弹窗，避免叠两层）
    if (mask) closeModal(mask);
    setTimeout(function () { openLocalSync(); }, 180);
  }
