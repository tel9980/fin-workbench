  /* ---------------- v92：归档（按年 / 多年 / 核对 / 缺口） ---------------- */
  // 一份归档 = 文件本身 + 台账里一条记录（年、条数、指纹、文件名、去向）
  function yearsInBook() {
    var ys = [];
    (FB.MONTHS || []).forEach(function (m) { var y = String(m).slice(0, 4); if (y && ys.indexOf(y) < 0) ys.push(y); });
    (FB.archiveList() || []).forEach(function (a) { if (a && a.year && ys.indexOf(a.year) < 0) ys.push(a.year); });
    Object.keys((FB.db && FB.db.records) || {}).forEach(function (k) {
      (FB.db.records[k] || []).forEach(function (r) {
        var y = String((r && r.date) || '').slice(0, 4);
        if (y && ys.indexOf(y) < 0) ys.push(y);
      });
    });
    return ys.sort();
  }
  function archiveStamp() {
    var d = new Date();
    return d.getFullYear() + U.num(d.getMonth() + 1).padStart(2, '0') + ('0' + d.getDate()).slice(-2) + '_' +
      U.num(d.getHours()).padStart(2, '0') + U.num(d.getMinutes()).padStart(2, '0');
  }
  function bookNameNow() {
    return (FB.db && FB.db.settings && FB.db.settings.bookName) || '财务工作台';
  }
  // 归档 JSON：带指纹、月份覆盖、附件清单；同时写一条台账
  function archiveYearJson(y) {
    var sl = FB.yearSlice(y);
    if (!sl.count) { toast(y + ' 年没有数据，没什么可归档的', 'warn'); return; }
    var fn = '财务工作台_' + y + '年_归档_' + archiveStamp() + '.json';
    var blob = new Blob([JSON.stringify(sl, null, 2)], { type: 'application/json' });
    download(blob, fn);
    FB.archiveAdd({
      year: y, at: new Date().toISOString(), kind: 'json', file: fn,
      count: sl.count, fp: sl.fp, files: sl.filesTotal, months: Object.keys(sl.months || {}).length
    });
    var g = FB.archiveGaps(y);
    toast('已归档 ' + y + ' 年（' + sl.count + ' 条 · 指纹 ' + sl.fp + '）' +
      (g.gaps.length ? '；' + g.gaps.length + ' 个月没记录，点「看缺口清单」核对' : ''));
  }
  // 归档 Excel 账册：给人看的（老板/会计/税务），不能回导
  function archiveYearXlsx(y) {
    var sl = FB.yearSlice(y);
    if (!sl.count) { toast(y + ' 年没有数据', 'warn'); return; }
    var from = y + '-01', to = y + '-12';
    var is = FB.incomeStatementRange(from, to);
    var bs = FB.balanceSheetRange(from, to);
    var cf = FB.cashFlowRange(from, to);
    function rowsOf(rs) { return (rs || []).map(function (r) { return [r.label, typeof r.value === 'number' ? Math.round(r.value * 100) / 100 : (r.value || '')]; }); }
    var S = [];
    S.push({ name: '年度利润表', aoa: [['利润表 · ' + y + ' 年 1–12 月', '金额（元）'], []].concat(rowsOf(is.rows))
      .concat([[], ['营业收入', is.rev], ['净利润', is.netProfit]]), desc: y + ' 年全年收入成本费用汇总',
      cols: [{ wch: 30 }, { wch: 16 }] });
    S.push({ name: '年度资产负债表', aoa: [['资产负债表 · ' + y + ' 年 12 月 31 日', '金额（元）'], []]
      .concat([['资产', '']], rowsOf(bs.assets), [['负债及所有者权益', '']], rowsOf(bs.liabs), rowsOf(bs.equity))
      .concat([[], ['平衡校验', bs.balanced ? '资产 = 负债 + 所有者权益' : '未平衡']]), desc: y + ' 年末资产、负债、权益',
      cols: [{ wch: 30 }, { wch: 16 }] });
    S.push({ name: '年度现金流量表', aoa: [['现金流量表 · ' + y + ' 年', '金额（元）'], []].concat(rowsOf(cf.rows))
      .concat([[], ['期初现金', cf.begin], ['本期净增加', cf.net], ['期末现金', cf.end]]), desc: y + ' 年现金进出',
      cols: [{ wch: 30 }, { wch: 16 }] });
    // 月份覆盖：一眼看出哪个月是空的
    var gaps = FB.archiveGaps(y);
    var cov = [['月份', '记录数', '状态']];
    for (var m = 1; m <= 12; m++) {
      var key = y + '-' + ('0' + m).slice(-2);
      var n = (sl.months || {})[key] || 0;
      cov.push([U.mLabel(key), n, n ? '有记录' : '无记录']);
    }
    cov.push([], ['合计', sl.count, gaps.gaps.length ? gaps.gaps.length + ' 个月无记录' : '12 个月齐全']);
    S.push({ name: '月份覆盖', aoa: cov, desc: '哪个月一条记录都没有 —— 归档前先确认不是漏录', cols: [{ wch: 14 }, { wch: 12 }, { wch: 20 }] });
    // 各模块明细
    Object.keys(sl.records || {}).sort().forEach(function (k) {
      var recs = sl.records[k] || [];
      if (!recs.length) return;
      var fs2 = (FB.fields(k) || []).filter(function (x) { return x.show; });
      if (!fs2.length) return;
      var aoa = [['【' + FB.moduleName(k) + '】' + y + ' 年 ' + recs.length + ' 条'], ['日期', '事项'].concat(fs2.map(function (x) { return x.label; }))];
      recs.slice().sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); }).forEach(function (r) {
        aoa.push([String(r.date || ''), r.title || ''].concat(fs2.map(function (x) { return r[x.k] == null ? '' : r[x.k]; })));
      });
      S.push({ name: FB.moduleName(k), aoa: aoa, desc: FB.moduleName(k) + ' ' + recs.length + ' 条', cols: [{ wch: 12 }, { wch: 26 }].concat(fs2.map(function () { return { wch: 14 }; })) });
    });
    var wb = stackBook({
      book: bookNameNow(), title: '年度账册归档', period: y + ' 年 1–12 月',
      bookStart: (FB.db.meta && FB.db.meta.bookStart) || '', count: sl.count,
      note: '这是给人看的账册，不能回导。要能装回账套的那份，请用「归档 · JSON」。金额单位：元。',
      sheets: S
    });
    var fn = '财务工作台_' + y + '年_账册_' + archiveStamp() + '.xlsx';
    try {
      writeXlsx(wb, fn);
      FB.archiveAdd({ year: y, at: new Date().toISOString(), kind: 'xlsx', file: fn, count: sl.count, fp: sl.fp, files: sl.filesTotal, months: Object.keys(sl.months || {}).length });
      toast('已导出 ' + y + ' 年账册（封面 + 目录 + ' + S.length + ' 张表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function archiveMulti() {
    var ys = yearsInBook();
    if (ys.length < 2) { toast('只有一个年度，直接按年归档即可', 'warn'); return; }
    var body = '<p class="modal-text">把多个年度打成一个 JSON（可回导）。适合「这账套记了三年、一次性封存」。</p>' +
      '<div class="yr-row" style="flex-wrap:wrap;gap:10px">' +
      ys.map(function (y) {
        var n = FB.yearCount(y);
        return '<label class="chip" style="display:inline-flex;gap:6px;align-items:center">' +
          '<input type="checkbox" class="yrPick" value="' + y + '"' + (n ? '' : ' disabled') + '> ' + y +
          ' 年（' + n + ' 条）</label>';
      }).join('') + '</div>' +
      '<div class="bk-meta" style="margin-top:10px">没勾任何一年 = 全部年度。合计条数会在下面对话里再确认一次。</div>';
    var mask = modal({
      eyebrow: '归档', title: '多年合并归档', size: 'mid', body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="yrMultiGo">打包并下载</button>'
    });
    mask.querySelector('#yrMultiGo').addEventListener('click', function () {
      var pick = [].slice.call(mask.querySelectorAll('.yrPick')).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      var use = pick.length ? pick : ys;
      var sl = FB.multiYearSlice(use);
      if (!sl.count) { toast('选中的年度都没有数据', 'warn'); return; }
      var fn = '财务工作台_' + sl.years.join('-') + '_归档_' + archiveStamp() + '.json';
      download(new Blob([JSON.stringify(sl, null, 2)], { type: 'application/json' }), fn);
      sl.years.forEach(function (y) {
        var by = sl.byYear[y];
        FB.archiveAdd({ year: y, at: new Date().toISOString(), kind: 'json-multi', file: fn, count: by.count, fp: by.fp, files: by.files, months: Object.keys(by.months || {}).length, group: sl.years.join('-') });
      });
      closeModal(mask);
      toast('已合并归档 ' + sl.years.join('、') + ' 年，共 ' + sl.count + ' 条');
    });
  }
  // 核对：台账 vs 库里现状
  function archiveCheck() {
    var ys = yearsInBook();
    var rows = [['年度', '台账条数', '库里条数', '差异', '结论']];
    var bad = 0, none = 0;
    ys.forEach(function (y) {
      var v = FB.archiveVerify(y);
      var verdict;
      if (v.status === 'none') { verdict = '还没归档'; none++; }
      else if (v.status === 'ok') verdict = '一致';
      else { verdict = '归档后又有改动'; bad++; }
      rows.push([y + ' 年', v.ledger ? v.ledger.count : '—', v.now.count,
        v.ledger ? v.delta.count : '—', verdict]);
    });
    var table = rows.slice(1).map(function (r) {
      return '<tr' + (r[4] === '归档后又有改动' ? ' class="yr-diff"' : '') + '>' +
        '<td>' + esc(r[0]) + '</td><td class="pa-num">' + esc(String(r[1])) + '</td>' +
        '<td class="pa-num">' + esc(String(r[2])) + '</td><td class="pa-num">' + esc(String(r[3])) + '</td>' +
        '<td>' + esc(r[4]) + '</td></tr>';
    }).join('');
    var body = '<p class="modal-text">拿台账里最后一份归档的指纹，跟库里现在的数比。一致说明「封存之后没再动过」。</p>' +
      '<table class="data" style="min-width:0"><thead><tr><th>年度</th><th>台账</th><th>库里</th><th>差异</th><th>结论</th></tr></thead><tbody>' + table + '</tbody></table>' +
      (bad ? '<div class="bk-warn" style="margin-top:10px">有 ' + bad + ' 个年度归档后又被改过 —— 这份归档已经不是最新数了，建议重新归档一份，旧的别删（留痕）。</div>' : '') +
      (none ? '<div class="bk-meta" style="margin-top:10px">有 ' + none + ' 个年度还没归档过。</div>' : '');
    var mask = modal({ eyebrow: '归档', title: '归档核对', size: 'mid', body: body, footer: '<button class="btn ghost" data-close>关闭</button>' });
    return mask;
  }
  function archiveGapView() {
    var ys = yearsInBook();
    var body = '';
    ys.forEach(function (y) {
      var g = FB.archiveGaps(y);
      if (!g.count) return;
      body += '<div class="gap-block"><div class="bk-title">' + y + ' 年 · ' + g.count + ' 条</div>' +
        '<div class="gap-months">' + g.have.map(function (h) {
          return '<span class="gap-mok">' + (+h.month.slice(5)) + ' 月 ' + h.n + '</span>';
        }).join('') + g.gaps.map(function (m) {
          return '<span class="gap-mno">' + (+m.slice(5)) + ' 月 空</span>';
        }).join('') + '</div></div>';
    });
    if (!body) body = '<p class="modal-text">还没有可检查的年度。</p>';
    body += '<div class="bk-meta" style="margin-top:10px">「空」= 这个月一条记录都没有。可能是真没生意，也可能是漏录 —— 归档前值得看一眼。</div>';
    modal({ eyebrow: '归档', title: '月份缺口清单', size: 'mid', body: body, footer: '<button class="btn ghost" data-close>关闭</button>' });
  }
  // 台账弹窗：谁、什么时候、导了什么、多少条、对不对得上
  function archiveLedgerView() {
    var list = FB.archiveList();
    if (!list.length) {
      modal({ eyebrow: '归档', title: '归档台账', size: 'mid', body: '<p class="modal-text">还没有归档记录。按年归档一次，这里就会记账。</p>', footer: '<button class="btn ghost" data-close>关闭</button>' });
      return;
    }
    var rows = list.map(function (a) {
      var v = FB.archiveVerify(a.year);
      var st = (a.fp === (v.now && v.now.fp)) ? '<span class="gap-mok">一致</span>' : '<span class="gap-mno">已变</span>';
      var kindName = a.kind === 'xlsx' ? 'Excel 账册' : (a.kind === 'json-multi' ? '多年 JSON' : 'JSON');
      return '<tr><td>' + esc(a.year) + '</td><td>' + esc(String(a.at || '').replace('T', ' ').slice(0, 16)) + '</td>' +
        '<td>' + esc(kindName) + '</td><td>' + esc(String(a.count)) + '</td><td>' + st + '</td>' +
        '<td class="arc-file">' + esc(String(a.file || '')) + '</td></tr>';
    }).join('');
    var body = '<p class="modal-text">每导出一份归档，这里就留一条。文件在您本机下载目录，台账只记「导过什么、多少条、指纹」。' +
      '要确认某份归档是不是最新数，看「一致 / 已变」这一列。</p>' +
      '<table class="data" style="min-width:0"><thead><tr><th>年</th><th>时间</th><th>类型</th><th>条数</th><th>对不上?</th><th>文件</th></tr></thead><tbody>' + rows + '</tbody></table>';
    modal({ eyebrow: '归档', title: '归档台账', size: 'wide', body: body, footer: '<button class="btn ghost" data-close>关闭</button>' });
  }

  /* ---------------- v25：备份带附件 ---------------- */
  // 把当前账套所有附件 blob 读成 base64，随备份 JSON 一起走；
  // 附件太多/太大就降级成「只带清单」，避免生成几百 MB 的 JSON。
  var FILES_IN_BACKUP_MAX = 24 * 1024 * 1024;
  // v26：maxBytes 传 Infinity 就是「全部附件」，给 zip 全量备份用
  function collectAttachFiles(maxBytes) {
    var cap = (maxBytes == null) ? FILES_IN_BACKUP_MAX : maxBytes;
    // v97：多账套备份要连别的账套的附件一起打包（附件存 IndexedDB，与账套无关，只有 id 清单要全覆盖）
    var ids = (FB.allAttachIdsEveryBook ? FB.allAttachIdsEveryBook() : FB.allAttachIds()) || [];
    if (!ids.length) return Promise.resolve({ files: [], skipped: 0, bytes: 0, total: 0 });
    return Promise.all(ids.map(function (id) { return idbGet(id).catch(function () { return null; }); })).then(function (rows) {
      var files = [], skipped = 0, bytes = 0;
      rows.forEach(function (o) {
        if (!o || !o.blob) { skipped++; return; }
        if (bytes + (+o.size || o.blob.size || 0) > cap) { skipped++; return; }
        bytes += (+o.size || o.blob.size || 0);
        files.push({ id: o.id, name: o.name || '附件', type: o.type || '', size: +o.size || o.blob.size || 0, at: o.at || '', b64: o.blob });
      });
      return { files: files, skipped: skipped, bytes: bytes, total: ids.length };
    });
  }
  function blobToB64(blob) {
    return new Promise(function (res) {
      var rd = new FileReader();
      rd.onload = function () {
        var s = String(rd.result || '');
        var i = s.indexOf(',');
        res(i >= 0 ? s.slice(i + 1) : '');
      };
      rd.onerror = function () { res(''); };
      rd.readAsDataURL(blob);
    });
  }
  function b64ToBlob(b64, type) {
    try {
      var bin = atob(b64), n = bin.length, u8 = new Uint8Array(n);
      for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
      return new Blob([u8], { type: type || 'application/octet-stream' });
    } catch (e) { return null; }
  }
  /* v288 P2-5：本地导出的备份一直是明文 JSON —— 里面是客户名、往来单位、每一笔金额。
     存网盘、发微信、放共享盘，等于把账本摊开给人看。这里补一层口令加密，算法与云端备份
     完全一致（PBKDF2-SHA256 / 15 万轮 → AES-GCM-256，前 12 字节随机 IV，整体 Base64），
     所以口令规则、强度要求都不另立一套。留空口令 = 跟以前一样导明文，老备份照样能恢复。 */
  var ENC_FMT = 'fin-wb-enc-v1';
  function isEncEnvelope(obj) { return !!(obj && obj.fmt === ENC_FMT && obj.cipher); }
  function encEnvelope(pass, plain) {
    return FB.cloudEncrypt(pass, plain).then(function (cipher) {
      return JSON.stringify({
        fmt: ENC_FMT,
        at: new Date().toISOString(),
        cipher: cipher,
        note: '本文件已加密（PBKDF2 → AES-GCM-256）。口令丢失则此备份无法恢复。'
      }, null, 2);
    });
  }
  /* 给 e2e 与自动化留两个出口（不在界面上暴露，恢复路径仍走 isEncEnvelope 判定） */
  FB.encEnvelope = encEnvelope;
  FB.isEncEnvelope = isEncEnvelope;

  function backupJson(withFiles, pass) {
    pass = pass == null ? '' : String(pass);
    if (pass && !FB.cloudPassOk(pass)) { toast('备份口令至少 8 位（和云备份的规则一样）', 'err'); return; }
    if (!withFiles) {
      var plain0 = JSON.stringify(FB.exportData(), null, 2);
      if (!pass) {
        var blob0 = new Blob([plain0], { type: 'application/json' });
        download(blob0, '财务工作台备份_' + stamp() + '.json');
        toast('备份已生成（未含附件）');
        return;
      }
      encEnvelope(pass, plain0).then(function (txt) {
        download(new Blob([txt], { type: 'application/json' }), '财务工作台备份_加密_' + stamp() + '.json');
        toast('已加密导出 —— 口令丢了这份备份就打不开了，请另存好', 'warn');
      }).catch(function (e) { toast('加密失败：' + (e && e.message), 'err'); });
      return;
    }
    toast('正在打包附件…', 'warn');
    collectAttachFiles().then(function (r) {
      return Promise.all(r.files.map(function (f) {
        return blobToB64(f.blob).then(function (s) { f.b64 = s; return f; });
      })).then(function (withB64) {
        var payload = FB.exportData({ files: withB64 });
        var plain = JSON.stringify(payload, null, 2);
        var finish = function (text, enc) {
          download(new Blob([text], { type: 'application/json' }),
            '财务工作台备份' + (enc ? '_加密' : '') + '_' + stamp() + '.json');
          var msg = '备份已生成' + (enc ? '（已加密）' : '') + '（含 ' + withB64.length + ' 个附件，' + fmtSize(r.bytes) + '）';
          if (enc) { toast(msg, 'warn'); return; }
          if (r.skipped) {
            msg += '，' + r.skipped + ' 个附件过大未包含';
            toast(msg, 'warn', { action: '改用 zip 全量备份', onAction: backupZip });
          } else {
            toast(msg, 'ok');
          }
        };
        if (pass) {
          encEnvelope(pass, plain).then(function (txt) { finish(txt, true); })
            .catch(function (e) { toast('加密失败：' + (e && e.message), 'err'); });
        } else {
          finish(plain, false);
        }
      });
    }).catch(function (e) { toast('打包附件失败：' + e.message, 'err'); });
  }
  // 恢复：把备份里的附件写回 IndexedDB，并换成当前账套的前缀
  function restoreAttachFiles(files) {
    if (!files || !files.length) return Promise.resolve(0);
    var map = {}, jobs = [];
    files.forEach(function (f) {
      if (!f || !f.b64) return;
      var nid = FB.newAttachId();
      map[f.id] = nid;
      var b = b64ToBlob(f.b64, f.type);
      if (!b) return;
      ST._newFiles = ST._newFiles || {};
      ST._newFiles[nid] = 1;
      jobs.push(idbPut({ id: nid, name: f.name, type: f.type, size: +f.size || b.size, blob: b, at: f.at || '' }));
    });
    return Promise.all(jobs).then(function () {
      FB.remapAttachIds(map);
      return Object.keys(map).length;
    });
  }
