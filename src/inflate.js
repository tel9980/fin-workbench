/* ============================================================
 * 极简 raw-DEFLATE 解压（约 3KB）
 * 用途：把内嵌的 SheetJS 压缩后再 base64 塞进单文件，
 *      浏览器侧同步解压 —— 不必等异步 DecompressionStream，
 *      也就不必把 15 处同步调用改成 async。
 * 算法：RFC 1951，puff 风格的双表（count/symbol）哈夫曼解码。
 * ============================================================ */
(function () {
  'use strict';

  var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
    35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
    3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
    257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
    7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function buildHuff(lengths, n) {
    var count = new Array(16).fill(0), offs = new Array(16).fill(0);
    var symbol = new Array(n);
    for (var i = 0; i < n; i++) count[lengths[i]]++;
    count[0] = 0;
    for (i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
    for (i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
    return { count: count, symbol: symbol };
  }

  function inflateRaw(data, sizeHint) {
    var pos = 0, bitbuf = 0, bitcnt = 0;
    var out = new Uint8Array(sizeHint || data.length * 4);
    var olen = 0;

    function ensure(extra) {
      if (olen + extra <= out.length) return;
      var n = out.length;
      while (n < olen + extra) n *= 2;
      var big = new Uint8Array(n);
      big.set(out.subarray(0, olen));
      out = big;
    }
    function bits(n) {
      while (bitcnt < n) {
        if (pos >= data.length) throw new Error('deflate: 数据提前结束');
        bitbuf |= data[pos++] << bitcnt;
        bitcnt += 8;
      }
      var v = bitbuf & ((1 << n) - 1);
      bitbuf >>>= n; bitcnt -= n;
      return v;
    }
    function decode(tree) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len <= 15; len++) {
        code |= bits(1);
        var count = tree.count[len];
        if (code - first < count) return tree.symbol[index + (code - first)];
        index += count; first = (first + count) << 1; code <<= 1;
      }
      throw new Error('deflate: 无效的哈夫曼编码');
    }

    var fixedLit = null, fixedDist = null;
    function fixed() {
      if (fixedLit) return;
      var l = new Array(288);
      for (var i = 0; i < 144; i++) l[i] = 8;
      for (i = 144; i < 256; i++) l[i] = 9;
      for (i = 256; i < 280; i++) l[i] = 7;
      for (i = 280; i < 288; i++) l[i] = 8;
      fixedLit = buildHuff(l, 288);
      var d = new Array(30).fill(5);
      fixedDist = buildHuff(d, 30);
    }

    var last = 0;
    while (!last) {
      last = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0;
        var len = data[pos] | (data[pos + 1] << 8);
        pos += 4; // LEN + NLEN
        ensure(len);
        out.set(data.subarray(pos, pos + len), olen);
        olen += len; pos += len;
        continue;
      }
      var ltree, dtree;
      if (type === 1) { fixed(); ltree = fixedLit; dtree = fixedDist; }
      else if (type === 2) {
        var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        var clen = new Array(19).fill(0);
        for (var k = 0; k < hclen; k++) clen[CLEN_ORDER[k]] = bits(3);
        var ctree = buildHuff(clen, 19);
        var lengths = new Array(hlit + hdist).fill(0);
        var i = 0;
        while (i < hlit + hdist) {
          var sym = decode(ctree);
          if (sym < 16) { lengths[i++] = sym; continue; }
          var rep, val = 0;
          if (sym === 16) {
            if (!i) throw new Error('deflate: 重复码无前置长度');
            val = lengths[i - 1]; rep = 3 + bits(2);
          } else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          while (rep-- && i < lengths.length) lengths[i++] = val;
        }
        ltree = buildHuff(lengths.slice(0, hlit), hlit);
        dtree = buildHuff(lengths.slice(hlit, hlit + hdist), hdist);
      } else throw new Error('deflate: 未知块类型 ' + type);

      for (;;) {
        var s = decode(ltree);
        if (s < 256) { ensure(1); out[olen++] = s; continue; }
        if (s === 256) break;
        s -= 257;
        if (s >= 29) throw new Error('deflate: 无效长度码');
        var length = LEN_BASE[s] + bits(LEN_EXTRA[s]);
        var ds = decode(dtree);
        if (ds >= 30) throw new Error('deflate: 无效距离码');
        var dist = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
        ensure(length);
        var from = olen - dist;
        if (from < 0) throw new Error('deflate: 距离越界');
        for (var j = 0; j < length; j++) out[olen++] = out[from + j];
      }
    }
    return out.subarray(0, olen);
  }

  window.__inflate = inflateRaw;
})();
