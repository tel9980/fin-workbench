  /* ---------------- 附件（v7：文件存 IndexedDB，localStorage 只存清单） ---------------- */
  var IDB_NAME = 'finwb_files', IDB_STORE = 'files';
  // v95 P3-3：同一个库里再开一个仓放「自动快照」，老库升级到 v2 时自动建出来
  var IDB_SNAP = 'snaps', SNAP_KEEP = 5;
  // v96：再开一个仓放「本地同步文件夹的句柄」（File System Access 的目录句柄
  // 只有存进 IndexedDB 才能下次打开还认得，localStorage 存不了）
  var IDB_SYNCH = 'synch';
  function idbOpen() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('浏览器不支持 IndexedDB')); return; }
      var rq = indexedDB.open(IDB_NAME, 3);
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains(IDB_STORE)) d.createObjectStore(IDB_STORE, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(IDB_SNAP)) d.createObjectStore(IDB_SNAP, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(IDB_SYNCH)) d.createObjectStore(IDB_SYNCH, { keyPath: 'id' });
      };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error || new Error('打不开本地文件库')); };
    });
  }
  function idbPut(obj) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(obj);
        tx.oncomplete = function () { res(obj); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function idbGet(id) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_STORE, 'readonly');
        var rq = tx.objectStore(IDB_STORE).get(id);
        rq.onsuccess = function () { res(rq.result || null); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  }
  function idbDel(id) {
    return idbOpen().then(function (d) {
      return new Promise(function (res) {
        var tx = d.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = function () { res(true); };
        tx.onerror = function () { res(false); };
      });
    });
  }
  function idbKeys() {
    return idbOpen().then(function (d) {
      return new Promise(function (res) {
        var tx = d.transaction(IDB_STORE, 'readonly');
        var rq = tx.objectStore(IDB_STORE).getAllKeys();
        rq.onsuccess = function () { res(rq.result || []); };
        rq.onerror = function () { res([]); };
      });
    });
  }
  function idbUsage() {
    return idbKeys().then(function (keys) {
      if (!keys.length) return { count: 0, bytes: 0 };
      return idbOpen().then(function (d) {
        return new Promise(function (res) {
          var tx = d.transaction(IDB_STORE, 'readonly');
          var st = tx.objectStore(IDB_STORE);
          var n = 0, bytes = 0, left = keys.length;
          keys.forEach(function (k) {
            var rq = st.get(k);
            rq.onsuccess = function () {
              var o = rq.result;
              if (o) { n++; bytes += (+o.size || (o.blob && o.blob.size) || 0); }
              if (--left === 0) res({ count: n, bytes: bytes });
            };
            rq.onerror = function () { if (--left === 0) res({ count: n, bytes: bytes }); };
          });
        });
      });
    }).catch(function () { return { count: 0, bytes: 0 }; });
  }
  /* v95 P3-3：自动快照。
     小公司最容易出事的不是「忘备份」，是「手一抖按了恢复/清理」。
     所以在这几个口子上自动留一份快照（存 IndexedDB，不占 5MB 配额），
     每个账套只留最近 5 份，够回退，又不会把浏览器塞满。 */
  function snapTx(mode, fn) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_SNAP, mode);
        var rq = fn(tx.objectStore(IDB_SNAP));
        tx.oncomplete = function () { res(rq && rq.result); };
        tx.onerror = function () { rej(tx.error || new Error('快照库读写失败')); };
      });
    });
  }
  function snapBookName() {
    var b = FB.books().filter(function (x) { return x.current; })[0];
    return (b && b.name) || '财务工作台';
  }
  function snapAdd(reason) {
    var rec;
    try {
      var json = JSON.stringify(FB.exportData());
      rec = {
        id: 'snap-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        at: Date.now(), reason: reason || '手动', book: snapBookName(),
        bytes: json.length, data: json
      };
    } catch (e) { return Promise.reject(e); }
    return snapTx('readwrite', function (st) { return st.put(rec); })
      .then(function () { return snapPrune(rec.book); })
      .then(function () { return rec; })
      .catch(function (e) {
        // 快照失败不该挡住用户本来要做的事，但要留痕
        try { console.warn('快照失败：' + (e && e.message)); } catch (e2) { }
        return null;
      });
  }
  function snapPrune(book) {
    return snapTx('readonly', function (st) { return st.getAll(); }).then(function (all) {
      var mine = (all || []).filter(function (x) { return x.book === (book || snapBookName()); })
        .sort(function (a, b) { return b.at - a.at; });
      var dead = mine.slice(SNAP_KEEP);
      if (!dead.length) return 0;
      return snapTx('readwrite', function (st) {
        dead.forEach(function (x) { st.delete(x.id); });
        return null;
      }).then(function () { return dead.length; });
    }).catch(function () { return 0; });
  }
  function snapList() {
    return snapTx('readonly', function (st) { return st.getAll(); }).then(function (all) {
      return (all || []).map(function (x) {
        return { id: x.id, at: x.at, reason: x.reason, book: x.book, bytes: x.bytes };
      }).sort(function (a, b) { return b.at - a.at; });
    }).catch(function () { return []; });
  }
  function snapGet(id) {
    return snapTx('readonly', function (st) { return st.get(id); });
  }
  function snapDel(id) {
    return snapTx('readwrite', function (st) { return st.delete(id); }).then(function () { return true; })
      .catch(function () { return false; });
  }
  function snapRestore(id) {
    return snapGet(id).then(function (rec) {
      if (!rec) throw new Error('快照不见了');
      FB.importData(JSON.parse(rec.data));
      return rec;
    });
  }

  function idbDelMany(ids) {
    if (!ids || !ids.length) return Promise.resolve(0);
    return Promise.all(ids.map(function (id) { return idbDel(id).catch(function () { return false; }); })).then(function (rs) {
      return rs.filter(Boolean).length;
    });
  }
  // P0-1：只清理「当前账套前缀」的孤儿附件。
  // 原来 keep 清单来自当前账套、删除范围却是整个 IndexedDB —— 多账套时会删掉别的账套的文件。
  // 无前缀的历史附件一律不动（保守：宁可留下也不误删）。
  function gcAttachments() {
    var keep = {};
    (FB.allAttachIds() || []).forEach(function (id) { keep[id] = 1; });
    (FB.trashedAttachIds() || []).forEach(function (id) { keep[id] = 1; });   // 还在撤销栈里的，别删
    var pre = FB.attachPrefix();
    idbKeys().then(function (keys) {
      var gone = keys.filter(function (id) {
        if (typeof id !== 'string' || id.indexOf(pre) !== 0) return false;
        if (keep[id]) return false;
        if (ST._newFiles && ST._newFiles[id]) return false;    // 刚上传还没保存进记录的
        return true;
      });
      idbDelMany(gone).catch(function (e) {
        try { console.warn('附件清理失败', e); } catch (x) { }
        ST.fileGcErr = (ST.fileGcErr || 0) + gone.length;
      });
    }).catch(function () { });
  }
  // P0-2：删记录时顺手删掉它的附件（core 侧 fireFileHook 回调过来）
  // v28：回收失败不再静默 —— 文件库可能被别的标签页占着或配额异常，
  //      静默失败会让用户以为附件已经清掉了，实际还占着空间。
  FB.setFileHook(function (ids) {
    if (!ids || !ids.length) return;
    idbDelMany(ids).then(function (n) {
      if (n) ST.fileGc = (ST.fileGc || 0) + n;
    }).catch(function (e) {
      try { console.warn('附件回收失败', e); } catch (x) { }
      toast('附件回收失败（' + ids.length + ' 个），可稍后在备份弹窗点「清理附件」重试', 'warn');
    });
  });
  function fmtSize(n) {
    n = +n || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function attachHTML(rec) {
    var fs = (rec && rec.files) || [];
    return '<div class="att-box" id="attBox">' +
      '<div class="att-head"><span class="att-title">附件</span>' +
      '<label class="btn ghost sm att-add">＋ 添加文件<input type="file" id="attInput" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" hidden></label>' +
      '<span class="att-hint">发票、回单、合同扫描件都放这儿（单份 ≤ 5MB，存在本机浏览器里，不上传）</span></div>' +
      '<div class="att-list" id="attList">' + attachListHTML(fs) + '</div></div>';
  }
  function attachListHTML(fs) {
    if (!fs || !fs.length) return '<div class="att-empty">还没有附件</div>';
    return fs.map(function (f) {
      return '<div class="att-item"><span class="att-name" title="' + esc(f.name) + '">' + esc(f.name) + '</span>' +
        '<span class="att-size">' + fmtSize(f.size) + '</span>' +
        '<button type="button" class="link-btn" data-attview="' + esc(f.id) + '">预览</button>' +
        '<button type="button" class="link-btn danger" data-attdel="' + esc(f.id) + '">删除</button></div>';
    }).join('');
  }
  /* v33 P2：附件内联预览 —— 以前只能 createObjectURL + window.open 跳新标签，60 秒后链接失效，
     图片/PDF 想对照着看很别扭。现在在同一弹窗里预览：图片直接显示、PDF 用 iframe、
     其它类型给下载按钮；同一条记录的附件可以上一张/下一张翻。 */
  function openAttachView(fs, idx) {
    fs = (fs || []).slice();
    if (!fs.length) { toast('没有可预览的附件', 'warn'); return; }
    idx = Math.max(0, Math.min(fs.length - 1, idx | 0));
    var curUrl = null;
    var mask = modal({
      eyebrow: '附件预览', title: fs[idx].name,
      sub: '本机浏览器里存的文件，不上传任何服务器',
      size: 'lg', body: '<div class="attv-wrap" id="attvWrap"><div class="attv-loading">正在读取…</div></div>',
      footer: '<button class="btn ghost" id="attvPrev">上一份</button><button class="btn ghost" id="attvNext">下一份</button>' +
        '<button class="btn ghost" id="attvDown">下载这份</button><button class="btn primary" data-close>关闭</button>'
    });
    var wrap = mask.querySelector('#attvWrap');
    function cleanup() { if (curUrl) { try { URL.revokeObjectURL(curUrl); } catch (e) { } curUrl = null; } }
    function show() {
      var f = fs[idx];
      mask.querySelector('.modal-head h3').textContent = f.name;
      mask.querySelector('#attvPrev').disabled = idx <= 0;
      mask.querySelector('#attvNext').disabled = idx >= fs.length - 1;
      var cntEl = mask.querySelector('.attv-count');
      if (!cntEl) {
        cntEl = document.createElement('div');
        cntEl.className = 'attv-count';
        wrap.parentNode.insertBefore(cntEl, wrap);
      }
      cntEl.textContent = '第 ' + (idx + 1) + ' / ' + fs.length + ' 份 · ' + fmtSize(f.size);
      cleanup();
      wrap.innerHTML = '<div class="attv-loading">正在读取…</div>';
      idbGet(f.id).then(function (o) {
        if (!o || !o.blob) { wrap.innerHTML = '<div class="att-empty">文件已丢失，可能清理过浏览器数据</div>'; return; }
        curUrl = URL.createObjectURL(o.blob);
        var ty = String(o.type || f.type || '');
        if (/^image\//i.test(ty)) {
          wrap.innerHTML = '<img class="attv-img" alt="' + esc(f.name) + '" src="' + curUrl + '">';
        } else if (/pdf/i.test(ty)) {
          wrap.innerHTML = '<iframe class="attv-pdf" title="' + esc(f.name) + '" src="' + curUrl + '"></iframe>';
        } else if (/^text\//i.test(ty)) {
          o.blob.text().then(function (t) {
            wrap.innerHTML = '<pre class="attv-txt">' + esc(t.slice(0, 200000)) + '</pre>';
          }).catch(function () { wrap.innerHTML = '<div class="att-empty">这个文件无法直接预览，请点「下载这份」</div>'; });
        } else {
          wrap.innerHTML = '<div class="att-empty">这个类型（' + esc(ty || '未知') + '）不能直接预览，请点「下载这份」用本机软件打开。</div>';
        }
      }).catch(function (e) { wrap.innerHTML = '<div class="att-empty">打不开：' + esc(e.message) + '</div>'; });
    }
    mask.querySelector('#attvPrev').addEventListener('click', function () { if (idx > 0) { idx--; show(); } });
    mask.querySelector('#attvNext').addEventListener('click', function () { if (idx < fs.length - 1) { idx++; show(); } });
    mask.querySelector('#attvDown').addEventListener('click', function () {
      var f = fs[idx];
      idbGet(f.id).then(function (o) {
        if (!o || !o.blob) { toast('文件已丢失', 'err'); return; }
        download(o.blob, f.name);
      }).catch(function (e) { toast('下载失败：' + e.message, 'err'); });
    });
    var obs = function () { cleanup(); };
    mask._onClose = obs;
    show();
  }
  function bindAttach(mask, kind, recId) {
    var input = mask.querySelector('#attInput');
    var list = mask.querySelector('#attList');
    if (!input || !list) return;
    function refresh() {
      var r = FB.records(kind).filter(function (x) { return x.id === recId; })[0];
      list.innerHTML = attachListHTML((r && r.files) || []);
      bindList();
    }
    function bindList() {
      Array.prototype.forEach.call(list.querySelectorAll('[data-attview]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-attview');
          var r = FB.records(kind).filter(function (x) { return x.id === recId; })[0];
          var fs = (r && r.files) || [];
          var ix = 0;
          for (var i = 0; i < fs.length; i++) if (fs[i].id === id) { ix = i; break; }
          openAttachView(fs, ix);
        });
      });
      Array.prototype.forEach.call(list.querySelectorAll('[data-attdel]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-attdel');
          if (!window.confirm('删除这个附件？')) return;
          FB.delAttach(kind, recId, id);
          idbDel(id);
          refresh();
        });
      });
    }
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      var chain = Promise.resolve(), skipped = 0;
      files.forEach(function (f) {
        chain = chain.then(function () {
          if (f.size > 5 * 1048576) { skipped++; return; }
          // v25：附件 id 带账套前缀，清理孤儿时才能分清是哪个账套的
          var fid = FB.newAttachId();
          ST._newFiles = ST._newFiles || {};
          ST._newFiles[fid] = 1;
          return idbPut({ id: fid, name: f.name, type: f.type, size: f.size, blob: f, at: new Date().toISOString() })
            .then(function () { FB.addAttach(kind, recId, { id: fid, name: f.name, size: f.size, type: f.type }); });
        });
      });
      chain.then(function () {
        input.value = '';
        refresh();
        toast(skipped ? '已添加附件，' + skipped + ' 个超过 5MB 被跳过' : '附件已添加', skipped ? 'warn' : 'ok');
      }).catch(function (e) { toast('附件保存失败：' + e.message, 'err'); });
    });
    bindList();
  }

  // v73：新增单据的默认日期——当前月份就填今天，看的是别的月份才填 1 号
  function defDate() {
    var t = new Date();
    var ym = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
    if (ym === ST.month) return ym + '-' + String(t.getDate()).padStart(2, '0');
    return ST.month + '-01';
  }
  /* v217：录入即凭证 —— 表单底部实时显示「这张单会生成的分录」。
     预览走 FB.voucherPreview（core 整本重算），和保存后的凭证同一套规则，不是另写的估算。 */
  var VCH_PREVIEW_KINDS = { fund: 1, income: 1, expense: 1, collect: 1, receivable: 1, payable: 1, cost: 1, payroll: 1, tax: 1, asset: 1 };
  var VCH_NOTE_LABEL = {
    unclassified: '资金流水认不出对方科目', unmatched_collect: '收款单没有对应流水',
    manual_vat_accrual: '手填增值税计提（不过账）', asset_without_flow: '资产购置没有同额流水'
  };
  function bindVoucherPreview(mask, k, fs, rec, id) {
    var box = mask.querySelector('#vchPrev');
    if (!box || !FB.voucherPreview) return;
    var timer = null;
    function snap() {
      var d = {};
      if (rec) Object.keys(rec).forEach(function (x) { d[x] = rec[x]; });
      fs.forEach(function (f) {
        var el = mask.querySelector('[data-k="' + f.k + '"]');
        if (!el) return;
        var v = el.value;
        if (f.type === 'money' || f.type === 'number') { v = v === '' ? '' : numInput(v); if (isNaN(v)) v = ''; }
        if (f.type === 'percent') { v = v === '' ? '' : +String(v).replace(/%/g, ''); if (isNaN(v)) v = ''; }
        d[f.k] = v;
      });
      if (id) d.id = id;
      return d;
    }
    function paint() {
      var pv;
      try { pv = FB.voucherPreview(k, snap()); } catch (e) { box.innerHTML = ''; return; }
      if (!pv || (!pv.vouchers.length && !pv.notes.length)) {
        box.innerHTML = '<div class="vch-prev-t">这笔单还不生成凭证</div>' +
          '<div class="vch-prev-s">填上金额与日期后，这里会显示它会生成的分录。</div>';
        return;
      }
      var h = '<div class="vch-prev-t">这张单会生成的分录' +
        (pv.ok ? '' : ' <span class="vch-prev-bad">✗ 借贷不平</span>') + '</div>';
      pv.vouchers.forEach(function (v) {
        h += '<div class="vch-prev-v"><span class="vch-prev-k">' + esc(v.kindLabel) + '</span> ' +
          '<span class="vch-prev-m">' + esc(v.memo || '') + '</span></div>' +
          '<table class="rpt vch-prev-tb"><thead><tr><th>科目</th><th class="num">借方</th><th class="num">贷方</th></tr></thead><tbody>' +
          v.lines.map(function (l) {
            return '<tr><td>' + esc(l.acct) + ' ' + esc(l.name) + '</td><td class="num">' +
              (l.dr ? moneyFmt(l.dr) : '') + '</td><td class="num">' + (l.cr ? moneyFmt(l.cr) : '') + '</td></tr>';
          }).join('') + '</tbody></table>';
      });
      h += '<div class="vch-prev-sum">借 ' + moneyFmt(pv.dr) + ' / 贷 ' + moneyFmt(pv.cr) +
        (pv.ok ? ' <span class="vch-prev-ok">✓ 平</span>' : ' <span class="vch-prev-bad">✗ 不平</span>') + '</div>';
      pv.notes.forEach(function (n) {
        h += '<div class="vch-prev-note">这笔会待定：' + esc(VCH_NOTE_LABEL[n.type] || n.type) + '</div>';
      });
      box.innerHTML = h;
    }
    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(paint, 200);
    }
    mask.addEventListener('input', schedule);
    mask.addEventListener('change', schedule);
    paint();
  }
  function openRecord(id, prefill) {
    var k = ST.mod, M = MOD[k];
    var rec = id ? FB.records(k).filter(function (r) { return r.id === id; })[0] : null;
    var fs = FB.fields(k);
    var tpls = FB.templates(k);
    var combos = FB.recentCombos(k, 4);
    var tplBar = '<div class="tpl-bar">' +
      '<div class="tpl-line"><span class="tpl-lbl">模板</span>' +
      '<select class="inp sm" id="tplSel"><option value="">选择模板…</option>' +
      tpls.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('') +
      '</select>' +
      '<button class="btn sm ghost" id="tplUse">带出</button>' +
      '<input class="inp sm tpl-name" id="tplName" placeholder="模板名" maxlength="24">' +
      '<button class="btn sm ghost" id="tplSave">存为模板</button>' +
      (tpls.length ? '<button class="btn sm ghost" id="tplDel">删除模板</button>' : '') +
      '</div>' +
      (combos.length ? '<div class="tpl-combos"><span class="tpl-lbl">常用</span>' +
        combos.map(function (c, i) {
          var ex = [];
          Object.keys(c.extra || {}).forEach(function (ek) {
            var ev = c.extra[ek];
            if (ev && ev !== c.dim) ex.push(ev);
          });
          return '<button type="button" class="tpl-chip" data-combo="' + i + '" title="点一下带出事项/往来单位/维度' + (ex.length ? '，以及 ' + esc(ex.join(' / ')) : '') + '">' +
            esc(c.title || '—') + (c.party ? ' · ' + esc(c.party) : '') + (ex.length ? ' · ' + esc(ex.join('/')) : '') +
            (c.count > 1 ? ' ×' + c.count : '') + '</button>';
        }).join('') + '</div>' : '') +
      '</div>';
    /* v80：应收 / 应付 / 收入的表单先说清口径 —— 正式账走对账单，这里录的是零星往来。 */
    var originNote = '';
    if (!rec && (k === 'income' || k === 'receivable' || k === 'payable')) {
      var oc = FB.stmtBookCheck(k === 'income' ? 'receivable' : k, ST.month);
      originNote = '<div class="adv-note origin-note"><b>正式账以「月度对账单」为准</b>' +
        '，这里录的是临时 / 零星往来。' +
        (oc.hasStmt
          ? '本月已导过对账单。同客户同月同额的单据会被识别为重复，不会两边都算。'
          : '本月还没导对账单，月底导一次就能和这里的手工单一起核对。') + '</div>';
    }
    var body = tplBar + originNote + '<div class="form-grid">';
    /* v73：不常填的字段（show:0，比如合同号、现金流项目）收进「更多字段」，
       常用表单从十几项降到七八项；展开状态记在 ST 上，同一会话里保持。 */
    var extraBody = '', extraN = 0;
    ST._fldMore = ST._fldMore || {};
    var showMore = !!ST._fldMore[k];
    fs.forEach(function (f) {
      if (f.k === 'id') return;
      // Q-1：收入单的「回款金额」是收款单的分摊结果，不允许手填
      if (k === 'income' && f.k === 'collected') return;
      // P0-2：账龄 / 逾期天数由日期自动算，不需要手填
      if (f.k === 'ageDays') return;
      // v15：「损益联动」由补齐动作自动写入，不允许手填
      if (f.k === 'linkedPnl') return;
      var v = (prefill && prefill[f.k] != null && prefill[f.k] !== '')
        ? prefill[f.k]
        : (rec ? (rec[f.k] == null ? '' : rec[f.k]) : (f.type === 'date' ? defDate() : ''));
      if (!rec && f.k === 'status') v = '已完成';
      var cell = '<div class="field' + (f.type === 'text' && f.k === 'title' ? ' span2' : '') + '">' +
        '<label for="fld_' + esc(f.k) + '">' + esc(f.label) + (f.req ? '<em>*</em>' : '') + '</label>' + fieldInput(f, v, k) + '</div>';
      if (f.show === 0 && !f.req && f.k !== 'title' && f.k !== 'date' && f.k !== 'amount') { extraBody += cell; extraN++; }
      else body += cell;
    });
    if (extraN) {
      body += '<div class="fld-more' + (showMore ? ' on' : '') + '"><button type="button" class="fld-more-btn" id="fldMoreBtn">' +
        (showMore ? '收起不常用字段' : '更多字段（' + extraN + ' 项：合同号 / 现金流项目等）') + '</button>' +
        '<div class="fld-more-body">' + extraBody + '</div></div>';
    }
    body += '</div>';
    if (VCH_PREVIEW_KINDS[k]) body += '<div class="vch-prev" id="vchPrev"></div>';
    var pl = FB.partyOptions(k, 60);
    if (pl.length) body += '<datalist id="dl_party">' + pl.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>';
    var ol = FB.ownerOptions ? FB.ownerOptions() : [];
    if (ol.length) body += '<datalist id="dl_owner">' + ol.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>';
    if (k === 'invoice') body += linesHTML(rec);
    if (k === 'collect') body += '<div class="settle-hint" id="settleHint"></div>';
    if (rec) body += attachHTML(rec);
    else body += '<div class="att-box"><div class="att-head"><span class="att-title">附件</span><span class="att-hint">保存这条记录后，可以在这里添加发票、回单、合同扫描件。</span></div></div>';
    if (k === 'income') {
      var colNow = rec ? FB.collectedOf(rec) : 0;
      body += '<div class="settle-hint" id="collectHint">' +
        '回款到账由「应收催收」里的收款单自动汇总：' + (rec ? '当前已回款 <b>¥' + colNow.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '</b>' : '保存后按收款单实时累计') +
        '。想登记客户回款，请到「应收催收」新增收款单。</div>';
    }
    if (k === 'cost') {
      body += '<div class="settle-hint" id="matStdHint"></div>';
    }
    if (k === 'fund') {
      body += '<div class="flow-hint" id="titleHabit"></div>';
    }
    if (k === 'expense' || k === 'budget') {
      body += '<div class="settle-hint" id="budgetHint"></div>';
    }
    if (k === 'income' || k === 'expense') {
      body += '<div class="settle-hint" id="diffHint"></div>';
    }
    if (k === 'income' || k === 'expense') {
      var af = rec ? FB.actualFlowOf(k, rec.id) : [];
      var afAmt = af.reduce(function (a, f) { return a + (+f.amount || 0); }, 0);
      body += '<div class="settle-hint" id="actualHint">' +
        (k === 'income'
          ? '「实际到账金额」填客户真正打进来的钱：填了会自动生成一条<b>资金流入</b>流水（实收 · 事项），资金余额与现金流量表同步变化；留空或 0 表示这笔收入本月还没收到钱。'
          : '「实际付款金额」填真正付出去的钱：填了会自动生成一条<b>资金流出</b>流水（实付 · 事项），资金余额与现金流量表同步变化；留空或 0 表示这笔支出本月还没付钱。') +
        (afAmt > 0 ? ' 当前已生成流水 <b>¥' + afAmt.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '</b>。' : '') +
        '</div>';
    }

    var mask = modal({
      eyebrow: '数据录入',
      title: (id ? '编辑' : '新增') + FB.moduleName(k) + '记录',
      sub: '带 * 为必填项，保存后自动联动所有统计与图表',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn ghost" id="saveNext" title="保存后接着录下一条（Alt+Enter）">' + (id ? '保存并下一条' : '保存并继续') + '</button>' +
        '<button class="btn primary" id="saveRec">' + (id ? '保存修改' : '保存') + '</button>'
    });

    (function bindMore() {
      var mb = mask.querySelector('#fldMoreBtn');
      if (!mb) return;
      mb.addEventListener('click', function () {
        var box = mb.parentNode;
        var on = box.classList.toggle('on');
        ST._fldMore[k] = on;
        mb.textContent = on ? '收起不常用字段' : ('更多字段（' + box.querySelectorAll('.field').length + ' 项：合同号 / 现金流项目等）');
      });
    })();

    if (id) bindAttach(mask, k, id);
    // v66：日期框旁边的「今天」按钮
    $$('.date-today', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-today');
        var inp = mask.querySelector('#fld_' + key);
        if (!inp) return;
        var d = new Date();
        inp.value = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
    if (k === 'invoice') bindLines(mask);
    // v71：把方向改成「进项」时自动预选「待认证」—— 没勾选抵扣就不能抵，
    // 否则用户填完进项票，应交增值税还是按全额算（少算）。只在用户切换方向时动，
    // 打开老单据不自动改它的认证状态。
    if (k === 'invoice') {
      var _dirSel = mask.querySelector('[data-k="ivDir"]');
      var _verSel = mask.querySelector('[data-k="verified"]');
      if (_dirSel && _verSel) {
        _dirSel.addEventListener('change', function () {
          var isIn = String(_dirSel.value || '').indexOf('进') >= 0;
          if (isIn && !_verSel.value) _verSel.value = '待认证';
        });
      }
    }
    bindCalc(mask, fs);
    bindGuard(mask, k, fs);
    if (k === 'fund') bindTitleHabit(mask, rec);
    bindVoucherPreview(mask, k, fs, rec, id);

    (function bindTpl() {
      var setF = function (key, val) {
        var el = mask.querySelector('[data-k="' + key + '"]');
        if (!el || val == null || val === '') return;
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      var useBtn = mask.querySelector('#tplUse');
      if (useBtn) useBtn.addEventListener('click', function () {
        var id2 = mask.querySelector('#tplSel').value;
        if (!id2) { toast('先选一个模板', 'warn'); return; }
        var t = FB.useTemplate(id2);
        if (!t) return;
        Object.keys(t.fields || {}).forEach(function (key) { setF(key, t.fields[key]); });
        toast('已带出模板「' + t.name + '」，改完金额直接保存', 'ok');
      });
      var saveBtn = mask.querySelector('#tplSave');
      if (saveBtn) saveBtn.addEventListener('click', function () {
        var nameEl = mask.querySelector('#tplName');
        var nm = String(nameEl.value || '').trim();
        if (!nm) { toast('给模板起个名字，比如「华东商贸·产品销售」', 'warn'); nameEl.focus(); return; }
        var data = {};
        fs.forEach(function (f) {
          var el = mask.querySelector('[data-k="' + f.k + '"]');
          if (el && el.value !== '') data[f.k] = el.value;
        });
        FB.addTemplate(k, nm, data);
        toast('模板「' + nm + '」已保存，下次新增直接带出', 'ok');
        var keep = {};
        fs.forEach(function (f) {
          var el2 = mask.querySelector('[data-k="' + f.k + '"]');
          if (el2) keep[f.k] = el2.value;
        });
        closeModal(mask); openRecord(id, keep);
      });
      var delBtn = mask.querySelector('#tplDel');
      if (delBtn) delBtn.addEventListener('click', function () {
        var id2 = mask.querySelector('#tplSel').value;
        if (!id2) { toast('先选一个模板', 'warn'); return; }
        FB.removeTemplate(id2);
        toast('模板已删除', 'warn');
        var keep2 = {};
        fs.forEach(function (f) {
          var el3 = mask.querySelector('[data-k="' + f.k + '"]');
          if (el3) keep2[f.k] = el3.value;
        });
        closeModal(mask); openRecord(id, keep2);
      });
      var chips = mask.querySelectorAll('[data-combo]');
      Array.prototype.forEach.call(chips, function (b) {
        b.addEventListener('click', function () {
          var c = combos[+b.getAttribute('data-combo')];
          if (!c) return;
          setF('title', c.title); setF('party', c.party); setF('dim', c.dim);
          var filled = 0;
          Object.keys(c.extra || {}).forEach(function (ek) {
            if (c.extra[ek] && document.getElementById('fld_' + ek)) { setF(ek, c.extra[ek]); filled++; }
          });
          toast('已带出「' + (c.title || '') + '」' + (filled ? '，连带 ' + filled + ' 个下拉项' : ''), 'ok');
        });
      });
    })();

    if (k === 'collect') {
      var refreshHint = function () {
        var amtEl = mask.querySelector('[data-k="recovered"]') || mask.querySelector('[data-k="amount"]');
        var partyEl = mask.querySelector('[data-k="party"]');
        var amt = amtEl ? (+String(amtEl.value).replace(/,/g, '') || 0) : 0;
        var party = partyEl ? String(partyEl.value).trim() : '';
        var hint = mask.querySelector('#settleHint');
        if (!hint) return;
        if (!FB.autoSettle()) {
          hint.innerHTML = '<span class="sh-warn">自动冲销已关闭：本次收款只记账，不冲减应收</span>';
          return;
        }
        if (!amt) {
          hint.innerHTML = '填写收款金额后，会按「同客户优先、日期最早优先」自动冲销应收未收余额';
          return;
        }
        // v88：税点另收的那部分不冲欠款 —— 预览要用「扣掉税点之后」的钱
        var taxEl = mask.querySelector('[data-k="taxExtra"]');
        var taxModeEl = mask.querySelector('[data-k="taxExtraNotOffset"]');
        var taxX = taxEl ? (numInput(taxEl.value) || 0) : 0;
        var taxJoin = taxModeEl && String(taxModeEl.value).indexOf('并入') === 0;
        var settleAmt = (taxX > 0.005 && !taxJoin) ? Math.max(0, amt - taxX) : amt;
        var pv = FB.settlePreview(settleAmt, party, ST.month);
        var taxNote = (taxX > 0.005 && !taxJoin)
          ? '<br>其中 <b>' + moneyFmt(taxX) + '</b> 是「税点另收」，单独记进税费台账，不冲欠款' +
            (taxJoin ? '' : '（要把它当货款冲掉，把「税点是否冲货款」改成「并入货款」）')
          : '';
        hint.innerHTML = (pv.applied.length
          ? '将冲销 <b>' + pv.applied.length + '</b> 笔应收，合计 <b>' + moneyFmt(pv.total) + '</b>' +
            (pv.leftover > 0.005 ? '；多出的 <b>' + moneyFmt(pv.leftover) + '</b> 会记成 <b>预收</b>（不是欠款变多）' : '')
          : '当前没有可冲销的应收未收余额，这笔钱会全额记成 <b>预收</b>') + taxNote;
      };
      ['recovered', 'amount', 'party', 'taxExtra', 'taxExtraNotOffset'].forEach(function (key) {
        var el = mask.querySelector('[data-k="' + key + '"]');
        if (!el) return;
        el.addEventListener('input', refreshHint);
        el.addEventListener('change', refreshHint);
      });
      refreshHint();
    }

    function collectData() {
      var data = {};
      var bad = null;
      fs.forEach(function (f) {
        var el = mask.querySelector('[data-k="' + f.k + '"]');
        if (!el) return;
        var val = el.value;
        if (f.type === 'money' || f.type === 'number') {
          val = val === '' ? '' : numInput(val);
          if (isNaN(val)) val = '';
        }
        if (f.type === 'percent') {
          val = val === '' ? '' : +String(val).replace(/%/g, '');
          if (isNaN(val)) val = '';
        }
        if (f.req && (val === '' || val == null)) bad = bad || f.label;
        data[f.k] = val;
      });
      if (bad) { toast('请填写「' + bad + '」', 'err'); return null; }
      if (k === 'invoice') {
        var ls = readLines(mask);
        if (ls.length) data.lines = ls; else data.lines = [];
      }
      return data;
    }

    // E1（v23）：保存并继续——日期、往来单位、维度这些「上下文」留着，只清事项和金额
    var added = 0;
    function resetForNext() {
      var keep = ['date', 'customer', 'supplier', 'party', 'dim', 'budgetItem', 'account', 'cashFlow', 'category', 'type'];
      fs.forEach(function (f) {
        var el = mask.querySelector('[data-k="' + f.k + '"]');
        if (!el) return;
        if (keep.indexOf(f.k) >= 0) return;
        if (f.type === 'select' && f.req) return;
        if (el.type === 'checkbox') { el.checked = false; return; }
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      var target = mask.querySelector('[data-k="amount"]') || mask.querySelector('[data-k="title"]') || mask.querySelector('[data-k="date"]');
      if (target) target.focus();
    }

    function submit(keepOpen) {
      var data = collectData();
      if (!data) return;
      // Q3（v23）：疑似重复录入——同日期 + 同金额 + 同往来单位，先问一句
      if (!id) {
        var dup = FB.findDuplicate(k, data);
        if (dup.length) {
          var d0 = dup[0];
          if (!window.confirm('可能重复录入：' + String(data.date || '').slice(0, 10) + ' 已经有一条「' +
            (d0.title || '（无事项）') + '」' + moneyFmt(+d0.amount || 0) + '。\n确定还要再录一条吗？')) return;
        }
      }
      /* v96 P0-2：发票号当场查重。同一张票跨月/隔几天再录一遍，是最常见的账错
         （同一笔销项在账上算两遍，税金也多算一遍），而原来的通用判重要求「同日期」才抓得到。
         只提醒不拦死：红冲、重开真会撞号。 */
      if (k === 'invoice' && data.invoiceNo) {
        var ivHit = null;
        try { ivHit = FB.invoiceNoExists(data.ivDir, data.invoiceNo, id); } catch (e1) { ivHit = null; }
        if (ivHit) {
          if (!window.confirm('这张发票号已经录过了：\n\n' + String(ivHit.date || '').slice(0, 10) + ' · ' +
            (ivHit.party || '（未填单位）') + ' · ' + moneyFmt(+ivHit.amount || 0) +
            '\n票号 ' + String(data.invoiceNo) + '\n\n· 同一张票不要再录一遍（会重复计税）→ 点「取消」\n' +
            '· 确实是红冲后重开、票号撞了 → 点「确定」继续')) return;
        }
      }
      /* v88 P0-2：收钱别记成新开单（指南 4.2.1）。
         小白最常犯、最难发现的错：客户还钱，他去「新增应收/收入」记一笔 ——
         欠款不减反增（7000 → 12000），月底对账才发现。
         这里保存前探一下：同客户 + 金额等于某张未结单（或差在抹零额度内）。
         只提醒不改行为；点「取消」直接把他带到收款表单，欠款就变成减少。 */
      if (!id) {
        var g = null;
        try { g = FB.newReceiptGuard(k, data); } catch (e0) { g = null; }
        if (g) {
          var g0 = g.hits[0];
          var sameAmt = Math.abs(g0.diff) <= 0.005;
          var okNew = window.confirm(
            '等一下 —— 这更像是「客户还钱」，不是「新开一张单」。\n\n' +
            g.party + ' 手上还有 ' + g.hits.length + ' 张没结的应收，其中「' + (g0.title || '（无事项）') +
            '」还欠 ' + moneyFmt(g0.open) + '。\n' +
            (sameAmt ? '你填的 ' + moneyFmt(g.amount) + ' 和这张正好一样。\n'
                     : '你填的 ' + moneyFmt(g.amount) + ' 和它只差 ' + moneyFmt(g0.diff) + '（像是抹零）。\n') +
            '\n· 是收到钱 → 点「取消」，我带你按「收款」记，欠款会减少\n' +
            '· 确实又开了一张新单 → 点「确定」，欠款会增加\n');
          if (!okNew) {
            var pre = { date: data.date || (ST.month + '-01'), party: g.party, amount: g.amount,
              recovered: g.amount, title: '收到' + g.party + '货款' };
            closeModal(mask);
            // v88：openRecord 的第一个参数是「记录 id」，要跳到别的模块得先切模块再开空表单，
            // 直接 openRecord('collect', pre) 会把 'collect' 当 id、还留在应收模块里 —— 试过，开出来是「编辑应收账款」。
            ST.mod = 'collect'; ST.page = 1; ST.q = ''; ST.sel = {};
            render();
            toast('已转到「收款」——保存后欠款减少，不是增加', 'info');
            openRecord(null, pre);
            return;
          }
        }
      }
      var recMonth = String(data.date || '').slice(0, 7);
      var saved = null;
      if (id) {
        saved = FB.updateRecord(k, id, data);
        if (!saved) { closedToast(); return; }
        toast('已更新 1 条记录');
      } else {
        saved = FB.addRecord(k, data);
        if (!saved) { closedToast(); return; }
        toast('已新增 1 条记录');
      }
      if (k === 'collect' && saved && saved.applied && saved.applied.length) {
        toast('已自动冲销应收 ' + saved.applied.length + ' 笔，共 ' + moneyFmt(saved.settled || 0), 'ok');
      }
      /* v100.7（教程实测查漏）：收款单冲不到任何应收时，以前只弹「已新增 1 条记录」，
         钱被静静记成预收，用户以为应收已经抵掉了 —— 实测：对账单只录在收入管理里、
         应收台账是空的，于是 6 万变成「预收」，资产负债表应收还是 0，三处数字互不相认。 */
      if (k === 'collect' && saved && !(saved.applied && saved.applied.length) && (+saved.leftover || 0) > 0.005) {
        toast('这笔钱没对上任何应收，已记成预收 ' + moneyFmt(saved.leftover) +
          '；若客户确实还欠，先去「应收账款 → 月度对账单导入」把应收挂上', 'warn');
      }
      /* v197：收入/费用只进了利润表、钱和往来都没落 —— 报表权益就会是「资产 − 负债」倒挤的。
         这里不拦，但当场说清这笔差多少、本月因此差多少、去哪儿补，别等股东版月报上看到差额才明白。 */
      if ((k === 'income' || k === 'expense') && saved && recMonth) {
        var actKey = (k === 'income') ? 'actualIn' : 'actualOut';
        var restNow = (+saved.amount || 0) - (+saved[actKey] || 0);
        if (restNow > 0.005 && !saved.linkedPnl) {
          var trNow = FB.reportTruth(recMonth);
          if (trNow && trNow.equity && Math.abs(trNow.equity.gapNew) > 0.005) {
            setTimeout(function () {
              toast('这笔' + (k === 'income' ? '收入' : '费用') + '还有 ' + moneyFmt(restNow) + ' 没' +
                (k === 'income' ? '填实际到账' : '填实际付款') + '、也没挂' + (k === 'income' ? '应收' : '应付') +
                ' —— 本月权益因此' + (trNow.equity.gapNew < 0 ? '少 ' : '多 ') + moneyFmt(Math.abs(trNow.equity.gapNew)) + '，报表对不上股东', 'warn');
            }, 240);
          }
        }
      }
      /* v201：手工建了应收/应付，收入/费用没确认 —— 权益照样被「资产 − 负债」倒挤（多出来），
         当场说清差多少、去哪儿补，别等股东版月报上看到「平衡差额」才明白。 */
      if ((k === 'receivable' || k === 'payable') && saved && !id) {
        var trDoc = (FB.reportTruth ? FB.reportTruth(recMonth) : null);
        if (trDoc && trDoc.docpnl && trDoc.docpnl.count > 0 &&
            trDoc.docpnl.rows.some(function (x) { return x.id === saved.id; })) {
          setTimeout(function () {
            toast('这张' + (k === 'receivable' ? '应收' : '应付') + '只挂了往来、还没记' +
              (k === 'receivable' ? '收入' : '费用') + ' —— 本月权益因此' +
              ((trDoc.equity.gapNew || 0) < 0 ? '少 ' : '多 ') + moneyFmt(Math.abs(trDoc.equity.gapNew || 0)) +
              '；去「报表可信度 → 差额向导」补一张同额' + (k === 'receivable' ? '收入' : '费用') + '单（只补损益、不造钱）', 'warn');
          }, 240);
        }
      }
      // v73：编辑时点「保存并下一条」——改完这条，直接开一张新单，沿用日期/对象/维度
      if (keepOpen && id) {
        var pfNext = {};
        ['date', 'party', 'customer', 'supplier', 'dim', 'budgetItem', 'account', 'cashFlow', 'category', 'type'].forEach(function (kk) {
          if (saved && saved[kk] != null && saved[kk] !== '') pfNext[kk] = saved[kk];
        });
        closeModal(mask);
        render();
        openRecord(null, pfNext);
        toast('已保存，接着录下一条', 'ok');
        return;
      }
      // E1（v23）：保存并继续——表单留着，接着录下一条
      if (keepOpen && !id) {
        added++;
        resetForNext();
        toast('已连续录入 ' + added + ' 条，接着录下一条（Alt+Enter 可以更快）', 'ok');
        return;
      }
      // P0-3：已关账月份的改动已被 FB 层拦下（除非设置里允许强制修改）
      if (recMonth && FB.isClosed(recMonth)) {
        setTimeout(function () { toast(U.mLabel(recMonth) + ' 已关账，本次改动会让该月报表与已关账口径不一致', 'warn'); }, 260);
      }
      closeModal(mask);
      /* v127：月结向导还开着的话，把「还缺哪几家」重画一遍 —— 刚补完的那家应该少掉 */
      wzRefresh();
      // P0-2：录入的日期不在当前查看月份时，自动跳到该月，避免「录完就找不到」
      if (recMonth && recMonth !== ST.month && /^\d{4}-\d{2}$/.test(recMonth)) {
        ST.month = recMonth; ST.page = 1; ST.sel = {};
        render();
        toast('该记录属于 ' + U.mLabel(recMonth) + '，已自动切换过去', 'warn');
        return;
      }
      render();
    }

    // v31：成本记录按「事项」里的物料名自动带出标准单价 / 标准用量（只在用户没填时）
    if (k === 'cost') {
      var mHint = mask.querySelector('#matStdHint');
      var titleEl = mask.querySelector('[data-k="title"]');
      var priceEl = mask.querySelector('[data-k="stdPrice"]');
      var qtyEl = mask.querySelector('[data-k="stdQty"]');
      function fillStd() {
        var hit = FB.materialFind(titleEl ? titleEl.value : '');
        if (!hit) { mHint.innerHTML = '没有匹配到物料标准表里的物料；填了「单位标准成本」也能做整体对比，但要拆价格/用量差异，需要标准单价和标准用量。'; return; }
        var filled = [];
        if (priceEl && +hit.stdPrice > 0 && !numInput(priceEl.value)) { priceEl.value = String(hit.stdPrice); filled.push('标准单价 ¥' + hit.stdPrice); }
        if (qtyEl && +hit.stdQty > 0 && !numInput(qtyEl.value)) { qtyEl.value = String(hit.stdQty); filled.push('标准用量 ' + hit.stdQty + (hit.unit ? ' ' + hit.unit : '')); }
        mHint.innerHTML = '已匹配物料「<b>' + esc(hit.name) + '</b>」' +
          (filled.length ? '，自动带出 ' + filled.join('、') : '，标准单价/用量你已经填了，不覆盖') +
          '。要改去成本页工具栏「物料标准表」。';
      }
      if (titleEl) titleEl.addEventListener('input', fillStd);
      if (titleEl) titleEl.addEventListener('change', fillStd);
      fillStd();
    }
    mask.querySelector('#saveRec').addEventListener('click', function () { submit(false); });
    var sn = mask.querySelector('#saveNext');
    if (sn) sn.addEventListener('click', function () { submit(true); });
  }

  function closedToast() {
    var b = FB.lastClosedBlock ? FB.lastClosedBlock() : null;
    FB.clearClosedBlock && FB.clearClosedBlock();
    var m = b && b.month ? U.mLabel(b.month) : '该月份';
    toast(m + ' 已关账，不能改数。要改先在「月结与期初」里开账，或在设置里允许修改已关账月份', 'err');
  }

  /* v70：一张票多个税率（13% 货物 + 6% 服务）—— 以前只能拆成两张票。
     明细存在时，金额与税额以明细合计为准（core 的 autoInvoiceTax 会重算）。 */
  function linesHTML(rec) {
    var ls = (rec && Array.isArray(rec.lines)) ? rec.lines : [];
    var rows = ls.length ? ls : [{}];
    var body = rows.map(function (l) { return lineRowHTML(l); }).join('');
    return '<div class="ln-box" id="lnBox"><div class="ln-head"><span class="ln-title">多税率明细<i>（可选：一张票有多个税率时填这里，金额按不含税）</i></span>' +
      '<button type="button" class="btn sm ghost" id="lnAdd">+ 加一行</button></div>' +
      '<div class="ln-rows" id="lnRows">' + body + '</div>' +
      '<div class="ln-sum" id="lnSum"></div></div>';
  }
  function lineRowHTML(l) {
    l = l || {};
    // v71：名称给一个物料/服务候选（选了自动带税率），不用每次手打再手选税率
    var mats = [];
    try { mats = FB.materialList ? FB.materialList() : []; } catch (e) { mats = []; }
    var dl = mats.filter(function (m) { return m.name && m.taxRate; }).map(function (m) {
      return '<option value="' + esc(m.name) + '" data-rate="' + esc(m.taxRate) + '">' + esc(m.taxRate) + '</option>';
    }).join('');
    return '<div class="ln-row">' +
      '<input class="inp sm ln-name" data-ln="name" list="dl_ln_name" placeholder="货物或服务名称" value="' + esc(l.name || '') + '">' +
      (dl ? '<datalist id="dl_ln_name">' + dl + '</datalist>' : '') +
      '<input class="inp sm num ln-amt" data-ln="amount" inputmode="decimal" placeholder="金额" value="' + esc(l.amount == null ? '' : l.amount) + '">' +
      '<input class="inp sm ln-rate" data-ln="rate" placeholder="税率" value="' + esc(l.rate == null ? '' : l.rate) + '" list="dl_ln_rate">' +
      '<button type="button" class="ln-del" title="删掉这行">×</button>' +
      '</div>';
  }
  // v71：选了物料就带出它的税率（没选/物料没设税率就留空，仍可手填）
  function bindLineRate(mask) {
    $$('.ln-row', mask).forEach(function (row) {
      var nameEl = row.querySelector('[data-ln="name"]');
      var rateEl = row.querySelector('[data-ln="rate"]');
      if (!nameEl || !rateEl) return;
      nameEl.addEventListener('change', function () {
        var v = String(nameEl.value || '').trim();
        if (!v) return;
        var r = '';
        try { r = FB.materialRate ? FB.materialRate(v) : ''; } catch (e) { r = ''; }
        if (r && !String(rateEl.value || '').trim()) rateEl.value = r;
      });
    });
  }
  function readLines(mask) {
    var out = [];
    $$('.ln-row', mask).forEach(function (row) {
      var name = (row.querySelector('[data-ln="name"]') || {}).value || '';
      var amt = numInput((row.querySelector('[data-ln="amount"]') || {}).value);
      var rate = (row.querySelector('[data-ln="rate"]') || {}).value || '';
      if (!isFinite(amt) || Math.abs(amt) < 0.005) return;
      out.push({ name: String(name).trim(), amount: amt, rate: String(rate).trim() });
    });
    return out;
  }

  function fieldInput(f, v, k) {
    var id = ' id="fld_' + esc(f.k) + '" data-k="' + f.k + '"';
    if (f.type === 'select') {
      var opts = FB.fieldOptions(k, f.k);
      var cur = v === '' || v == null ? '' : String(v);
      var html = '<select class="inp"' + id + '>';
      html += '<option value=""' + (cur === '' ? ' selected' : '') + '>请选择</option>';
      opts.forEach(function (o) {
        html += '<option value="' + esc(o) + '"' + (String(o) === cur ? ' selected' : '') + '>' + esc(o) + '</option>';
      });
      if (cur && opts.indexOf(cur) < 0) html += '<option value="' + esc(cur) + '" selected>' + esc(cur) + '</option>';
      return html + '</select>';
    }
    if (f.type === 'date') {
      // v66：默认值给的是月初（ST.month+'-01'），一个人做账时几乎总要改成今天 ——
      // 加一个「今天」按钮，点一下就把日期变成今天，省掉手点日历。
      return '<span class="date-wrap"><input class="inp" type="date"' + id + ' value="' + esc(String(v).slice(0, 10)) + '">' +
        '<button type="button" class="date-today" data-today="' + esc(f.k) + '" title="设为今天">今天</button></span>';
    }
    if (f.type === 'money' || f.type === 'number') {
      // 用 text + inputmode：既能写「12.5万」「1,200」，又能保证千分位不被 number 类型吃掉
      return '<input class="inp num" type="text" inputmode="' + (f.type === 'money' ? 'decimal' : 'numeric') + '"' + id +
        ' value="' + esc(v === '' || v == null ? '' : (f.type === 'money' ? String(v) : String(v))) + '"' +
        ' placeholder="' + (f.type === 'money' ? '0.00（可写 12.5万 / 1200*1.13）' : '0（可写 3千 / 12*8）') + '">' +
        '<span class="calc-out" id="calc_' + esc(f.k) + '" aria-hidden="true"></span>';
    }
    if (f.type === 'rate') {
      // v70：税率可输入。常用档做成候选，但允许手写 5 / 1.5 / 免税
      /* v80：税率档位可由用户在设置里自定义（3.5%、1.5% 都能加），读不到才用内置默认 */
      var ropts = (FB.rateOptions && FB.rateOptions().length ? FB.rateOptions() : (f.options || ['13%', '9%', '6%', '5%', '3%', '1%', '0%']));
      var rid = 'dl_rate_' + esc(f.k);
      var rh = '<input class="inp" type="text" list="' + rid + '"' + id + ' value="' + esc(v == null ? '' : v) +
        '" placeholder="13%（可写 5 / 1.5 / 免税）" autocomplete="off"><datalist id="' + rid + '">';
      ropts.forEach(function (o) { rh += '<option value="' + esc(o) + '">'; });
      rh += '<option value="免税"></datalist>';
      return rh;
    }
    if (f.type === 'combo') {
      // v70：税种可输入（房产税 / 残保金 / 环保税，固定 5 档装不下）
      var copts = (f.options || []);
      var cid = 'dl_combo_' + esc(f.k);
      var ch = '<input class="inp" type="text" list="' + cid + '"' + id + ' value="' + esc(v == null ? '' : v) +
        '" placeholder="选择或直接输入" autocomplete="off"><datalist id="' + cid + '">';
      copts.forEach(function (o) { ch += '<option value="' + esc(o) + '">'; });
      ch += '</datalist>';
      return ch;
    }
    if (f.type === 'percent') {
      return '<input class="inp num" type="number" step="0.01"' + id + ' value="' + esc(v) + '" placeholder="0.00"><span class="suffix">%</span>';
    }
    var dl = ['party', 'supplier', 'customer', 'applicant'].indexOf(f.k) >= 0
      ? ' list="dl_party" autocomplete="off"'
      : (f.k === 'owner' ? ' list="dl_owner" autocomplete="off"' : '');
    return '<input class="inp" type="text"' + id + dl + ' value="' + esc(v) + '">';
  }

  function confirmDelete(id) {
    var rec = FB.records(ST.mod).filter(function (r) { return r.id === id; })[0];
    if (!rec) return;
    var title = rec.title || rec.id;
    var mask = modal({
      title: '删除这条记录？', sub: title + ' · ' + (rec.date || ''), size: 'narrow',
      body: '<p class="modal-text">删除后该月统计、环比、同比与图表都会重新计算。此操作不可撤销，如需保留请先做数据备份。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn danger" id="okDel">确认删除</button>'
    });
    mask.querySelector('#okDel').addEventListener('click', function () {
      FB.deleteRecord(ST.mod, id);
      delete ST.sel[id];
      closeModal(mask);
      toast('已删除 1 条记录');
      render();
    });
  }
