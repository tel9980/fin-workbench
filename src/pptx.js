/* ==========================================================================
   极简 PPTX 生成器（零依赖、纯同步）
   --------------------------------------------------------------------------
   为什么不引 pptxgenjs：本项目是「单文件、离线、双击即用」，多一个 1MB 级别的
   第三方库就多一份首屏体积和授权风险。.pptx 本质是一个 ZIP 里装若干 OOXML，
   我们只需要「文本框 / 矩形 / 表格 / 折线」这四样，自己写 300 行足够，
   而且能精确控制到 0.01 英寸。

   用法：
     var d = PPTX.deck();            // 默认 13.333 x 7.5 英寸（16:9）
     var s = d.addSlide();
     s.rect(x, y, w, h, { fill:'#0F3D2E' });
     s.text(x, y, w, h, [{ t:'标题', sz:40, b:1, c:'#FFFFFF' }], { anchor:'ctr' });
     s.table(x, y, w, rows, { cols:[0.4,0.3,0.3] });
     s.bars(x, y, w, h, { labels:[], series:[{name,color,values:[]}] });
     d.save('xx.pptx');              // 触发浏览器下载
   单位统一是「英寸」，内部换算成 EMU。
   ========================================================================== */
window.PPTX = (function () {
  'use strict';

  var EMU = 914400;

  function emu(v) { return Math.round((+v || 0) * EMU); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function hex(c) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(String(c || ''));
    return m ? m[1].toUpperCase() : '333333';
  }

  /* ---------------- CRC32 ---------------- */
  var CRC = (function () {
    var t = new Array(256), c, n, k;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(buf) {
    var c = 0xFFFFFFFF, i;
    for (i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ---------------- UTF-8 ---------------- */
  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [], i, c, c2, cp;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c >= 0xD800 && c < 0xDC00) {
        c2 = s.charCodeAt(++i);
        cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  /* ---------------- ZIP（store，不压缩） ---------------- */
  function zipStore(files) {
    var parts = [], central = [], offset = 0, i;
    for (i = 0; i < files.length; i++) {
      var f = files[i];
      var nameBytes = utf8(f.name);
      var data = (f.data instanceof Uint8Array) ? f.data : utf8(String(f.data));
      var crc = crc32(data);

      var lh = new Uint8Array(30 + nameBytes.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);        // version needed
      dv.setUint16(6, 0x0800, true);    // UTF-8 文件名
      dv.setUint16(8, 0, true);         // store
      dv.setUint16(10, 0, true);        // time
      dv.setUint16(12, 0x21, true);     // date（1980-01-01）
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      parts.push(lh, data);

      var ch = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      central.push(ch);

      offset += lh.length + data.length;
    }
    var cSize = 0;
    for (i = 0; i < central.length; i++) cSize += central[i].length;
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cSize, true);
    ev.setUint32(16, offset, true);

    var all = parts.concat(central);
    all.push(end);
    var total = 0;
    for (i = 0; i < all.length; i++) total += all[i].length;
    var out = new Uint8Array(total), pos = 0;
    for (i = 0; i < all.length; i++) { out.set(all[i], pos); pos += all[i].length; }
    return out;
  }

  /* ---------------- 形状 XML 片段 ---------------- */
  var NS_A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  var NS_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  var NS_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

  var FONT = 'Microsoft YaHei';

  function runXML(r) {
    var sz = Math.round((r.sz || 14) * 100);
    var b = r.b ? ' b="1"' : ' b="0"';
    var i = r.i ? ' i="1"' : '';
    var color = hex(r.c || '#1B2B25');
    var sp = r.sp ? ' spc="' + Math.round(r.sp * 100) + '"' : '';
    return '<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="' + sz + '"' + b + i + sp + ' dirty="0">' +
      '<a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill>' +
      '<a:latin typeface="' + FONT + '"/><a:ea typeface="' + FONT + '"/><a:cs typeface="' + FONT + '"/>' +
      '</a:rPr><a:t>' + esc(r.t) + '</a:t></a:r>';
  }
  function paraXML(p) {
    p = (typeof p === 'string') ? { t: p } : (p || {});
    var algn = p.algn || 'l';
    var pr = '<a:pPr algn="' + algn + '"' + (p.marquee ? '' : '') + '>';
    if (p.before) pr += '<a:spcBef><a:spcPts val="' + Math.round(p.before * 100) + '"/></a:spcBef>';
    if (p.after) pr += '<a:spcAft><a:spcPts val="' + Math.round(p.after * 100) + '"/></a:spcAft>';
    // p.line 是「倍数」（1.35 = 135%），必须用 spcPct；用 spcPts 会变成 1.35 磅，行全挤成一条
    if (p.line) {
      pr += (p.line <= 3)
        ? '<a:lnSpc><a:spcPct val="' + Math.round(p.line * 100000) + '"/></a:lnSpc>'
        : '<a:lnSpc><a:spcPts val="' + Math.round(p.line * 100) + '"/></a:lnSpc>';
    }
    pr += '</a:pPr>';
    var runs = p.runs || [p];
    var body = '';
    for (var i = 0; i < runs.length; i++) body += runXML(runs[i]);
    var endPr = '<a:endParaRPr lang="zh-CN" sz="' + Math.round((p.sz || 14) * 100) + '" dirty="0"/>';
    return '<a:p>' + pr + body + endPr + '</a:p>';
  }

  /* ---------------- Deck ---------------- */
  function Deck(opt) {
    opt = opt || {};
    this.W = opt.w || 13.333;
    this.H = opt.h || 7.5;
    this.slides = [];
    this.title = opt.title || '月度经营报告';
    this.author = opt.author || '财务工作台';
  }

  Deck.prototype.addSlide = function (opt) {
    var s = new Slide(this, opt || {});
    this.slides.push(s);
    return s;
  };

  Deck.prototype._files = function () {
    var W = emu(this.W), H = emu(this.H);
    var files = [], i, self = this;

    /* ---- [Content_Types].xml ---- */
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
      '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
      '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
      '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>' +
      '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>';
    for (i = 0; i < this.slides.length; i++) {
      ct += '<Override PartName="/ppt/slides/slide' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>';
    }
    ct += '</Types>';
    files.push({ name: '[Content_Types].xml', data: ct });

    /* ---- _rels/.rels ---- */
    files.push({ name: '_rels/.rels', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>' });

    /* ---- docProps ---- */
    var now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.push({ name: 'docProps/core.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      '<dc:title>' + esc(this.title) + '</dc:title>' +
      '<dc:creator>' + esc(this.author) + '</dc:creator>' +
      '<cp:lastModifiedBy>' + esc(this.author) + '</cp:lastModifiedBy>' +
      '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created>' +
      '<dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified>' +
      '</cp:coreProperties>' });

    files.push({ name: 'docProps/app.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
      '<Application>财务工作台</Application><Slides>' + this.slides.length + '</Slides>' +
      '<Company></Company></Properties>' });

    /* ---- ppt/presentation.xml ---- */
    var ids = '', rels = '', sldId = 256;
    rels += '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>';
    for (i = 0; i < this.slides.length; i++) {
      var rid = 'rId' + (i + 10);
      rels += '<Relationship Id="' + rid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + (i + 1) + '.xml"/>';
      ids += '<p:sldId id="' + (sldId + i) + '" r:id="' + rid + '"/>';
    }
    rels += '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>';
    rels += '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>';
    rels += '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/>';
    rels += '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>';

    files.push({ name: 'ppt/presentation.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:presentation ' + NS_A + ' ' + NS_R + ' ' + NS_P + '>' +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      '<p:sldIdLst>' + ids + '</p:sldIdLst>' +
      '<p:sldSz cx="' + W + '" cy="' + H + '"/>' +
      '<p:notesSz cx="6858000" cy="9144000"/>' +
      '</p:presentation>' });

    files.push({ name: 'ppt/_rels/presentation.xml.rels', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels + '</Relationships>' });

    /* ---- master ---- */
    files.push({ name: 'ppt/slideMasters/slideMaster1.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sldMaster ' + NS_A + ' ' + NS_R + ' ' + NS_P + '>' +
      '<p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>' +
      '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
      '</p:spTree></p:cSld>' +
      '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" ' +
      'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
      '</p:sldMaster>' });

    files.push({ name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>' +
      '</Relationships>' });

    /* ---- layout（空白） ---- */
    files.push({ name: 'ppt/slideLayouts/slideLayout1.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sldLayout ' + NS_A + ' ' + NS_R + ' ' + NS_P + ' type="blank" preserve="1">' +
      '<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
      '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>' });

    files.push({ name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>' +
      '</Relationships>' });

    /* ---- theme ---- */
    files.push({ name: 'ppt/theme/theme1.xml', data: themeXML() });

    /* ---- presProps / viewProps / tableStyles ---- */
    files.push({ name: 'ppt/presProps.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:presentationPr ' + NS_A + ' ' + NS_R + ' ' + NS_P + '/>' });
    files.push({ name: 'ppt/viewProps.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:viewPr ' + NS_A + ' ' + NS_R + ' ' + NS_P + '>' +
      '<p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr>' +
      '<p:gridSpacing cx="72008" cy="72008"/></p:viewPr>' });
    files.push({ name: 'ppt/tableStyles.xml', data:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>' });

    /* ---- slides ---- */
    for (i = 0; i < this.slides.length; i++) {
      files.push({ name: 'ppt/slides/slide' + (i + 1) + '.xml', data: this.slides[i]._xml() });
      files.push({ name: 'ppt/slides/_rels/slide' + (i + 1) + '.xml.rels', data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
        '</Relationships>' });
    }

    return files;
  };

  Deck.prototype.bytes = function () { return zipStore(this._files()); };
  Deck.prototype.blob = function () {
    var bytes = zipStore(this._files());
    return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
  };
  Deck.prototype.save = function (name) {
    var blob = this.blob();
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = (name || 'report') + (/(\.pptx)$/i.test(name || '') ? '' : '.pptx');
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    return blob.size;
  };

  /* ---------------- Slide ---------------- */
  function Slide(deck, opt) {
    this.deck = deck;
    this.shapes = [];
    this.bg = opt.bg || null;
    this._id = 2;
  }
  Slide.prototype.nextId = function () { return this._id++; };

  Slide.prototype.rect = function (x, y, w, h, o) {
    o = o || {};
    var prst = o.round ? 'roundRect' : 'rect';
    var fill = o.fill ? '<a:solidFill><a:srgbClr val="' + hex(o.fill) + '"' + (o.alpha != null ? '><a:alpha val="' + Math.round(o.alpha * 100000) + '"/></a:srgbClr>' : '/>') + '</a:solidFill>' : '<a:noFill/>';
    if (o.fill && o.alpha != null) {
      fill = '<a:solidFill><a:srgbClr val="' + hex(o.fill) + '"><a:alpha val="' + Math.round(o.alpha * 100000) + '"/></a:srgbClr></a:solidFill>';
    }
    var ln = o.line ? '<a:ln w="' + Math.round((o.lineW || 1) * 12700) + '"><a:solidFill><a:srgbClr val="' + hex(o.line) + '"/></a:solidFill></a:ln>' : '<a:ln><a:noFill/></a:ln>';
    var id = this.nextId();
    this.shapes.push(
      '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="Rect ' + id + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm>' +
      '<a:prstGeom prst="' + prst + '"><a:avLst>' + (o.round ? '<a:gd name="adj" fmla="val ' + (o.round * 1000) + '"/>' : '') + '</a:avLst></a:prstGeom>' +
      fill + ln + '</p:spPr>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="zh-CN"/></a:p></p:txBody></p:sp>');
  };

  Slide.prototype.line = function (x1, y1, x2, y2, o) {
    o = o || {};
    var id = this.nextId();
    // 用细长矩形代替直线，避免 cxnSp 的 xfrm 翻转坑
    var w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
    if (w < 0.004) w = 0.004;
    if (h < 0.004) h = 0.004;
    var x = Math.min(x1, x2), y = Math.min(y1, y2);
    var prst = (h >= w) ? 'rect' : 'rect';
    this.shapes.push(
      '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="Line ' + id + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm>' +
      '<a:prstGeom prst="' + prst + '"><a:avLst/></a:prstGeom>' +
      '<a:solidFill><a:srgbClr val="' + hex(o.c || '#D9E3DE') + '"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="zh-CN"/></a:p></p:txBody></p:sp>');
  };

  Slide.prototype.text = function (x, y, w, h, paras, o) {
    o = o || {};
    if (typeof paras === 'string') paras = [{ t: paras }];
    if (!paras.length) paras = [{ t: '' }];
    var anchor = o.anchor || 't';
    var body = '';
    for (var i = 0; i < paras.length; i++) body += paraXML(paras[i]);
    var id = this.nextId();
    this.shapes.push(
      '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="Text ' + id + '"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>' +
      '<p:txBody><a:bodyPr wrap="' + (o.wrap === false ? 'none' : 'square') + '" lIns="0" tIns="0" rIns="0" bIns="0" anchor="' + anchor + '">' +
      '<a:normAutofit/></a:bodyPr><a:lstStyle/>' + body + '</p:txBody></p:sp>');
  };

  Slide.prototype.table = function (x, y, w, rows, o) {
    o = o || {};
    var cols = o.cols || [];
    var n = cols.length || (rows[0] && rows[0].cells ? rows[0].cells.length : 1);
    if (!cols.length) { for (var q = 0; q < n; q++) cols.push(1 / n); }
    var sum = 0;
    for (var i2 = 0; i2 < cols.length; i2++) sum += cols[i2];
    var widths = [];
    for (var i3 = 0; i3 < cols.length; i3++) widths.push(emu(w * cols[i3] / sum));

    var grid = '<a:tblGrid>';
    for (var i4 = 0; i4 < widths.length; i4++) grid += '<a:gridCol w="' + widths[i4] + '"/>';
    grid += '</a:tblGrid>';

    var trs = '', totalH = 0;
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var rh = row.h || o.rowH || 0.34;
      totalH += rh;
      var tcs = '';
      var cells = row.cells || [];
      for (var c = 0; c < n; c++) {
        var cell = cells[c] || {};
        var fillC = cell.fill || (row.head ? (o.headFill || 'EDF3F0') : (r % 2 === 0 ? (o.evenFill || 'FFFFFF') : (o.oddFill || 'F7FAF8')));
        var sz = cell.sz != null ? cell.sz : (o.sz || 11);
        var bold = cell.b != null ? cell.b : (row.head ? 1 : 0);
        var color = cell.c || (row.head ? (o.headColor || '#0F3D2E') : (o.c || '#243A32'));
        var algn = cell.algn || (c === 0 ? 'l' : (o.align || 'r'));
        var margin = o.margin != null ? o.margin : 0.08;
        tcs += '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="' + algn + '"/>' +
          '<a:r><a:rPr lang="zh-CN" sz="' + Math.round(sz * 100) + '" b="' + bold + '" dirty="0">' +
          '<a:solidFill><a:srgbClr val="' + hex(color) + '"/></a:solidFill>' +
          '<a:latin typeface="' + FONT + '"/><a:ea typeface="' + FONT + '"/></a:rPr>' +
          '<a:t>' + esc(cell.t == null ? '' : cell.t) + '</a:t></a:r></a:p></a:txBody>' +
          '<a:tcPr marL="' + Math.round(margin * EMU) + '" marR="' + Math.round(margin * EMU) + '" marT="22860" marB="22860" anchor="ctr">' +
          '<a:solidFill><a:srgbClr val="' + hex(fillC) + '"/></a:solidFill>' +
          '<a:lnB w="6350"><a:solidFill><a:srgbClr val="' + hex(o.lineColor || 'DCE6E1') + '"/></a:solidFill></a:lnB>' +
          '</a:tcPr></a:tc>';
      }
      trs += '<a:tr h="' + emu(rh) + '">' + tcs + '</a:tr>';
    }

    var id = this.nextId();
    this.shapes.push(
      '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + id + '" name="Table ' + id + '"/>' +
      '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
      '<p:xfrm><a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(totalH) + '"/></p:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
      '<a:tbl><a:tblPr firstRow="1" bandRow="0"/><a:tblGrid>' + grid.replace('<a:tblGrid>', '').replace('</a:tblGrid>', '') + '</a:tblGrid>' +
      trs + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>');
  };

  /* 柱状图：用矩形堆出来（比 OOXML 原生图表简单、渲染稳定、任何版本 PPT 都能打开） */
  Slide.prototype.bars = function (x, y, w, h, o) {
    o = o || {};
    var labels = o.labels || [];
    var series = o.series || [];
    if (!labels.length || !series.length) return;
    var n = labels.length, ns = series.length;

    // 求最大值（含 0 轴以下）
    var maxV = 0, minV = 0;
    for (var i = 0; i < ns; i++) {
      for (var j = 0; j < series[i].values.length; j++) {
        var v = +series[i].values[j] || 0;
        if (v > maxV) maxV = v;
        if (v < minV) minV = v;
      }
    }
    if (maxV === 0 && minV === 0) maxV = 1;
    var span = maxV - minV || 1;
    var labelH = o.labelH != null ? o.labelH : 0.3;
    var legendH = (o.legend !== false && series.length) ? 0.3 : 0;
    var plotH = h - labelH - legendH;
    var plotY = y + legendH;
    var zeroY = plotY + plotH * (maxV / span);
    var groupW = w / n;
    var barW = Math.min((groupW * 0.62) / ns, 0.5);
    var gap = 0.04;

    // 基线
    this.line(x, zeroY, x + w, zeroY, { c: o.axisColor || '#C9D8D2' });

    for (var s2 = 0; s2 < ns; s2++) {
      var col = series[s2].color || ['#0F6B4F', '#C9A227', '#3E7CB1', '#B05A50'][s2 % 4];
      for (var k = 0; k < n; k++) {
        var val = +series[s2].values[k] || 0;
        var bh = Math.abs(val) / span * plotH;
        if (bh < 0.012 && val !== 0) bh = 0.012;
        var gx = x + groupW * k + (groupW - barW * ns - gap * (ns - 1)) / 2;
        var bx = gx + s2 * (barW + gap);
        var by = val >= 0 ? (zeroY - bh) : zeroY;
        this.rect(bx, by, barW, bh, { fill: col, round: 0.06 });
      }
    }

    // x 轴标签
    for (var k2 = 0; k2 < n; k2++) {
      this.text(x + groupW * k2, y + h - labelH + 0.04, groupW, labelH,
        [{ t: String(labels[k2]), sz: o.labelSz || 8, c: o.labelColor || '#6B7F78', algn: 'ctr' }]);
    }

    // 图例（放在图上方，避免和 x 轴月份标签抢位置）
    if (o.legend !== false && ns) {
      var lx = x, ly = y;
      for (var s3 = 0; s3 < ns; s3++) {
        var c3 = series[s3].color || ['#0F6B4F', '#C9A227', '#3E7CB1', '#B05A50'][s3 % 4];
        var nm = String(series[s3].name || '');
        this.rect(lx, ly + 0.085, 0.12, 0.12, { fill: c3 });
        this.text(lx + 0.17, ly + 0.04, 1.6, 0.22, [{ t: nm, sz: 9, c: '#4A6159' }]);
        lx += 0.17 + Math.max(0.5, 0.135 * nm.length) + 0.18;
      }
    }
  };

  Slide.prototype._xml = function () {
    var W = emu(this.deck.W), H = emu(this.deck.H);
    var bg = this.bg
      ? '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + hex(this.bg) + '"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
      : '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld ' + NS_A + ' ' + NS_R + ' ' + NS_P + '>' +
      '<p:cSld>' + bg +
      '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
      this.shapes.join('') +
      '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
  };

  /* ---------------- 主题 ---------------- */
  function themeXML() {
    var accent = ['0F6B4F', 'C9A227', '3E7CB1', 'B05A50', '6E8B7B', '8E7CC3'];
    var scheme = '<a:clrScheme name="FinWB">' +
      '<a:dk1><a:srgbClr val="1B2B25"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
      '<a:dk2><a:srgbClr val="0F3D2E"/></a:dk2><a:lt2><a:srgbClr val="F2F6F4"/></a:lt2>' +
      accent.map(function (c, i) {
        return '<a:accent' + (i + 1) + '><a:srgbClr val="' + c + '"/></a:accent' + (i + 1) + '>';
      }).join('') +
      '<a:hlink><a:srgbClr val="3E7CB1"/></a:hlink><a:folHlink><a:srgbClr val="8E7CC3"/></a:folHlink>' +
      '</a:clrScheme>';
    var font = '<a:fontScheme name="FinWB">' +
      '<a:majorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont>' +
      '<a:minorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont>' +
      '</a:fontScheme>';
    function ph(clr, alpha) {
      return '<a:solidFill><a:srgbClr val="' + clr + '">' +
        (alpha != null ? '<a:alpha val="' + alpha + '"/>' : '') + '</a:srgbClr></a:solidFill>';
    }
    var fmt = '<a:fmtScheme name="FinWB">' +
      '<a:fillStyleLst>' + ph('0F6B4F') + ph('C9A227') + ph('3E7CB1') + '</a:fillStyleLst>' +
      '<a:lnStyleLst>' +
      '<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr">' + ph('0F6B4F') + '<a:prstDash val="solid"/></a:ln>' +
      '<a:ln w="12700" cap="flat" cmpd="sng" algn="ctr">' + ph('C9A227') + '<a:prstDash val="solid"/></a:ln>' +
      '<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr">' + ph('3E7CB1') + '<a:prstDash val="solid"/></a:ln>' +
      '</a:lnStyleLst>' +
      '<a:effectStyleLst>' +
      '<a:effectStyle><a:effectLst/></a:effectStyle>' +
      '<a:effectStyle><a:effectLst/></a:effectStyle>' +
      '<a:effectStyle><a:effectLst/></a:effectStyle>' +
      '</a:effectStyleLst>' +
      '<a:bgFillStyleLst>' + ph('FFFFFF') + ph('F2F6F4') + ph('FFFFFF') + '</a:bgFillStyleLst>' +
      '</a:fmtScheme>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="FinWB">' +
      '<a:themeElements>' + scheme + font + fmt + '</a:themeElements>' +
      '<a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';
  }

  return {
    deck: function (o) { return new Deck(o); },
    _zip: zipStore, _crc: crc32, _utf8: utf8
  };
})();
