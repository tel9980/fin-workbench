  /* ---------------- v26：附件单独打包（zip，一次带走全部附件） ---------------- */
  // 背景：把附件塞进 JSON 会 base64 膨胀 33%，24MB 上限一到就只能「只带清单」。
  // 这里用项目里已有的 store 式 zip 打包器（PPTX._zip，零依赖、不压缩）+ 自写的最小 zip 读取，
  // 让超大附件也能一次性备份/恢复，且已经是压缩包，不会再膨胀。
  function zipAvail() {
    return !!(window.PPTX && typeof PPTX._zip === 'function' && typeof window.__inflate === 'function');
  }
  function blobToU8(blob) {
    return new Promise(function (res, rej) {
      var rd = new FileReader();
      rd.onload = function () { res(new Uint8Array(rd.result)); };
      rd.onerror = function () { rej(new Error('读取附件失败')); };
      rd.readAsArrayBuffer(blob);
    });
  }
  /* v95：读工作簿统一入口。
     .csv/.txt 先自己解码（GBK 也能认），再交给 SheetJS 按字符串解析；
     .xlsx/.xls 是二进制容器，照旧直接喂字节。 */
  function readWorkbook(buf, fileName, opts) {
    var u8 = new Uint8Array(buf);
    if (/\.(csv|txt)$/i.test(String(fileName || ''))) {
      var d = FB.decodeBytes ? FB.decodeBytes(u8) : { text: '', enc: 'utf-8' };
      if (d.enc === 'gb18030') toast('这份文件是 GBK 编码，已自动按 GBK 解码', 'warn');
      return XL().read(d.text, { type: 'string' });
    }
    return XL().read(u8, opts || { type: 'array' });
  }
  function safeName(s) {
    return String(s || '附件').replace(/[\\\/:*?"<>|\r\n\t]/g, '_').slice(0, 80) || '附件';
  }
  // 最小 zip 读取：只处理本项目自己打的包（store / deflate），够用即可
  function unzipStore(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    for (var i = u8.length - 22; i >= 0 && i >= u8.length - 66000; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 zip 文件');
    var count = dv.getUint16(eocd + 10, true);
    var cdOff = dv.getUint32(eocd + 16, true);
    var out = [], pos = cdOff;
    var dec = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8') : null;
    for (var n = 0; n < count; n++) {
      if (dv.getUint32(pos, true) !== 0x02014b50) throw new Error('zip 中央目录损坏');
      var method = dv.getUint16(pos + 10, true);
      var csize = dv.getUint32(pos + 20, true);
      var usize = dv.getUint32(pos + 24, true);
      var nlen = dv.getUint16(pos + 28, true);
      var elen = dv.getUint16(pos + 30, true);
      var clen = dv.getUint16(pos + 32, true);
      var loff = dv.getUint32(pos + 42, true);
      var rawName = u8.subarray(pos + 46, pos + 46 + nlen);
      var name = dec ? dec.decode(rawName) : String.fromCharCode.apply(null, rawName);
      // 本地头里的 name/extra 长度可能与中央目录不同，必须重新读
      var lnlen = dv.getUint16(loff + 26, true);
      var lelen = dv.getUint16(loff + 28, true);
      var dstart = loff + 30 + lnlen + lelen;
      var blob = u8.subarray(dstart, dstart + csize);
      if (method === 8) blob = window.__inflate(blob, usize);
      else if (method !== 0) throw new Error('不支持的压缩方式：' + method);
      out.push({ name: name, data: blob });
      pos += 46 + nlen + elen + clen;
    }
    return out;
  }
  function backupZip(pass) {
    if (!zipAvail()) { toast('当前环境不支持打包，请改用 JSON 备份', 'err'); return; }
    pass = pass == null ? '' : String(pass);
    if (pass && !FB.cloudPassOk(pass)) { toast('备份口令至少 8 位（和云备份的规则一样）', 'err'); return; }
    toast('正在打包全部附件…', 'warn');
    collectAttachFiles(Infinity).then(function (r) {
      if (!r.files.length) {
        var plainNoFile = JSON.stringify(FB.exportData(), null, 2);
        if (pass) {
          encEnvelope(pass, plainNoFile).then(function (txt) {
            download(new Blob([txt], { type: 'application/json' }), '财务工作台备份_加密_' + stamp() + '.json');
            toast('已加密导出 —— 口令丢了这份备份就打不开了', 'warn');
          }).catch(function (e) { toast('加密失败：' + (e && e.message), 'err'); });
          return;
        }
        var b0 = new Blob([plainNoFile], { type: 'application/json' });
        download(b0, '财务工作台备份_' + stamp() + '.json');
        toast('没有附件，已导出普通 JSON 备份');
        return;
      }
      return Promise.all(r.files.map(function (f) {
        // collectAttachFiles 把 blob 放在 b64 字段里（复用 JSON 备份的容器），这里两种都认
        var bl = f.b64 || f.blob;
        return blobToU8(bl).then(function (u8) { return { f: f, u8: u8 }; });
      })).then(function (items) {
        var dataJson = JSON.stringify(FB.exportData());
        /* v288 P2-5：设了口令就把 data.json 换成加密信封 —— 以前的实现收了口令却照旧写明文，
           用户以为加了密、其实网盘里躺着明文，这种「假安全」比不加密更糟。 */
        var sealed = pass ? encEnvelope(pass, dataJson) : Promise.resolve(dataJson);
        return sealed.then(function (payload) {
          var entries = [{ name: 'data.json', data: payload }];
          items.forEach(function (it) {
            // 名字里带上原 id，恢复时才能把清单里的附件对上号
            entries.push({ name: 'files/' + it.f.id + '__' + safeName(it.f.name), data: it.u8 });
          });
          var zip = PPTX._zip(entries);
          download(new Blob([zip], { type: 'application/zip' }),
            '财务工作台备份' + (pass ? '_加密' : '') + '_' + stamp() + '.zip');
          toast('备份包已生成' + (pass ? '（data.json 已加密）' : '') +
            '（含 ' + items.length + ' 个附件，' + fmtSize(r.bytes) + '）', pass ? 'warn' : 'ok');
        });
      }).catch(function (e) { toast('打包失败：' + e.message, 'err'); });
    }).catch(function (e) { toast('打包失败：' + e.message, 'err'); });
  }
  // 从 zip 恢复：data.json 覆盖数据，files/ 下的 blob 写回附件库并换成本账套前缀
  function restoreZip(file) {
    if (!zipAvail()) { toast('当前环境不支持解析 zip', 'err'); return Promise.reject(new Error('no zip')); }
    return file.arrayBuffer().then(function (buf) {
      var entries = unzipStore(new Uint8Array(buf));
      var dataEntry = null, fileEntries = [];
      entries.forEach(function (e) {
        if (e.name === 'data.json') dataEntry = e;
        else if (e.name.indexOf('files/') === 0) fileEntries.push(e);
      });
      if (!dataEntry) throw new Error('备份包里没有 data.json');
      var dec = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8') : null;
      var json = dec ? dec.decode(dataEntry.data) : String.fromCharCode.apply(null, dataEntry.data);
      // v288 P2-5：整包加密时 data.json 里放的是信封，先问口令解开再往下走
      var ready;
      try {
        var maybe = JSON.parse(json);
        if (isEncEnvelope(maybe)) {
          var pw = window.prompt('这个备份包是加密的，请输入导出时设的口令：');
          if (!pw) return Promise.reject(new Error('已取消：没有口令打不开加密备份'));
          ready = FB.cloudDecrypt(pw, maybe.cipher).then(function (txt) {
            try { return JSON.parse(txt); } catch (e) { throw new Error('解出来的不是合法 JSON'); }
          });
        } else {
          ready = Promise.resolve(maybe);
        }
      } catch (e) {
        return Promise.reject(new Error('备份包里的 data.json 解析失败'));
      }
      // v95 P3-3：恢复前先给当前账套留一份快照，恢复错了还能退回来
      return ready.then(function (obj) {
        return snapAdd('从备份包恢复前').then(function () {
          FB.importData(obj);
          return afterImport();
        });
      });
      function afterImport() {
      var map = {}, jobs = [];
      ST._newFiles = ST._newFiles || {};
      fileEntries.forEach(function (e) {
        var base = e.name.slice(6);
        var sep = base.indexOf('__');
        var oldId = sep > 0 ? base.slice(0, sep) : base;
        var nm = sep > 0 ? base.slice(sep + 2) : oldId;
        var nid = FB.newAttachId();
        map[oldId] = nid;
        ST._newFiles[nid] = 1;
        var blob = new Blob([e.data], { type: '' });
        jobs.push(idbPut({ id: nid, name: nm, type: '', size: e.data.length, blob: blob, at: new Date().toISOString() }));
      });
      return Promise.all(jobs).then(function () {
        FB.remapAttachIds(map);
        return { files: fileEntries.length, records: FB.allAttachIds().length };
      });
      }
    });
  }

  /* ---------------- Excel ---------------- */
  function stamp() {
    var d = new Date();
    return d.getFullYear() + U.num(d.getMonth() + 1).padStart(2, '0') + ('0' + d.getDate()).slice(-2);
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function sheetName(name, used) {
    var n = String(name).replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 28) || 'Sheet';
    var base = n, i = 2;
    while (used.indexOf(n) >= 0) { n = base + '(' + i + ')'; i++; }
    used.push(n);
    return n;
  }
  function rowsForSheet(k, led) {
    var fs = FB.fields(k);
    var head = fs.map(function (f) { return f.label; });
    // P3：导出当前筛选（led=true 时用 filteredRows 而非全量 FB.records）
    var data = (led ? filteredRows() : FB.records(k).slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    })).map(function (r) {
      return fs.map(function (f) {
        var v = r[f.k];
        if (v === '' || v == null) return '';
        if (f.type === 'money' || f.type === 'number' || f.type === 'percent') return Math.round((( +v || 0)) * 100) / 100;
        return v;
      });
    });
    // 第一行是字段键（#date 这种），回导时按键匹配，列顺序变了也不会错位
    var keyRow = fs.map(function (f) { return '#' + f.k; });
    return [keyRow, head].concat(data);
  }
  // v92：全量/单模块导出也走同一套排版（列宽按字段类型、金额刷格式、表头行加筛选）。
  // 第 0 行是 #字段键（回导用），筛选区从第 1 行中文表头开始，别让人筛到键名上。
  function moduleSheet(m, led) {
    var aoa = rowsForSheet(m.k, led);
    var ws = XL().utils.aoa_to_sheet(aoa);
    var fs = FB.fields(m.k);
    ws['!cols'] = fs.map(function (f) {
      var wide = f.type === 'money' ? 15 : f.type === 'date' ? 12 : Math.max(10, String(f.label).length * 2 + 4);
      return { wch: wide };
    });
    var rg = XLSXRange(ws);
    if (rg && rg.e.r > 1) {
      ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 1, c: 0 }, e: { r: rg.e.r, c: rg.e.c } }) };
    }
    autoNumFmt(ws, aoa);
    return ws;
  }
  function buildWorkbook(which, led, withCover) {
    var X = XL();
    var wb = X.utils.book_new();
    var used = [];
    var mods = which === 'all' ? FB.modules() : [MOD[ST.mod]];
    var sheets = mods.map(function (m) {
      return { m: m, ws: moduleSheet(m, led) };
    });
    if (withCover) {
      var count = 0;
      mods.forEach(function (m) { count += FB.records(m.k).length; });
      var cv = X.utils.aoa_to_sheet(coverAoa({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: which === 'all' ? '全量数据导出' : (FB.moduleName(ST.mod) + ' 明细导出'),
        period: ST.month, bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        at: new Date().toISOString(), count: count, sheets: mods.length,
        note: '每个工作表第 1 行是字段键（#开头），第 2 行是中文表头，第 3 行起是数据 —— 改完可以直接用「导入 Excel」回导。'
      }));
      cv['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
      cv['!cols'] = [{ wch: 16 }, { wch: 40 }, { wch: 14 }, { wch: 14 }];
      X.utils.book_append_sheet(wb, cv, '封面');
      var tc = X.utils.aoa_to_sheet(tocAoa(mods.map(function (m) {
        return { name: FB.moduleName(m.k), desc: '共 ' + FB.records(m.k).length + ' 条（含历史全部月份）', rows: FB.records(m.k).length };
      })));
      tc['!cols'] = [{ wch: 6 }, { wch: 22 }, { wch: 44 }, { wch: 10 }];
      X.utils.book_append_sheet(wb, tc, '目录');
    }
    sheets.forEach(function (x) {
      X.utils.book_append_sheet(wb, x.ws, sheetName(FB.moduleName(x.m.k), used));
    });
    return wb;
  }
  function exportModule() {
    try {
      var wb = buildWorkbook('one', true, true);
      var name = FB.moduleName(ST.mod);
      writeXlsx(wb, name + '_' + ST.month + '.xlsx');
      toast('已导出「' + name + '」' + U.mLabel(ST.month) + ' 数据（带封面与字段说明）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function exportDetail() {
    var k = ST.mod;
    var fs = FB.visibleFields(k);
    var rows = filteredRows();
    var aoa = [fs.map(function (f) { return f.label; })];
    rows.forEach(function (r) {
      aoa.push(fs.map(function (f) {
        var v = r[f.k];
        if (v === '' || v == null) return '';
        if (f.type === 'money' || f.type === 'number' || f.type === 'percent') return Math.round((( +v || 0)) * 100) / 100;
        return v;
      }));
    });
    var wb = XL().utils.book_new();
    var ws = XL().utils.aoa_to_sheet(aoa);
    ws['!cols'] = fs.map(function (f) { return { wch: f.type === 'money' ? 15 : Math.max(10, String(f.label).length * 2 + 4) }; });
    // v92：明细表也加筛选 + 金额格式，拿到手直接能筛「本月哪个客户最大」
    var rgD = XLSXRange(ws);
    if (rgD && rgD.e.r > 1) ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rgD.e.r, c: rgD.e.c } }) };
    autoNumFmt(ws, aoa);
    XL().utils.book_append_sheet(wb, ws, sheetName(FB.moduleName(k) + '明细', []));
    try {
      writeXlsx(wb, FB.moduleName(k) + '_明细_' + ST.month + '.xlsx');
      toast('已导出 ' + rows.length + ' 条明细');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function exportAll() {
    try {
      var wb = buildWorkbook('all', false, true);
      writeXlsx(wb, '财务工作台_全量数据_' + ST.month + '.xlsx');
      toast('已导出全部模块（封面 + 目录 + 15 张数据表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function downloadTemplate() {
    var k = ST.mod;
    var fs = FB.fields(k);
    var head = fs.map(function (f) { return f.label; });
    var keyRow = fs.map(function (f) { return '#' + f.k; });
    var sample = fs.map(function (f) {
      if (f.type === 'date') return defDate();
      if (f.type === 'money') return 10000;
      if (f.type === 'number') return 1;
      if (f.type === 'percent') return 10;
      if (f.type === 'select') return FB.fieldOptions(k, f.k)[0] || '';
      if (f.k === 'title') return '示例：一条业务记录（可删除）';
      return '';
    });
    var wb = XL().utils.book_new();
    var ws = XL().utils.aoa_to_sheet([keyRow, head, sample]);
    ws['!cols'] = fs.map(function (f) { return { wch: f.type === 'money' ? 15 : 16 }; });
    XL().utils.book_append_sheet(wb, ws, sheetName(FB.moduleName(k), []));
    try {
      XL().writeFile(wb, FB.moduleName(k) + '_导入模板.xlsx');
      toast('模板已下载，按表头填写后导入');
    } catch (e) { toast('下载失败：' + e.message, 'err'); }
  }

  /* 下载模板：第一页是数据（字段键行 + 中文表头行），第二页是填写说明。
     字段键行（#date 这种）是回导时的定位依据，别删也别改列名。 */
  // v23：一次写多张表（对账单、差异清单、漏录清单都用它）
  // v30：成本差异下钻 —— 哪几条记录把这段差异拉开的，能拆的拆成价格/用量
