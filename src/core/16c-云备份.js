  /* ============================================================
   * v208 · 云备份（Cloudflare 免费空间 · 端到端加密）
   *
   * 为什么要有这一层：备份 JSON 现在只能放在自己电脑（或网盘同步目录）。
   * 换台电脑、换手机，想接着记，得先找文件拷过去。Cloudflare 的 Worker + D1
   * 免费额度（5GB 存储、10 万行写/天）够存「加密后的备份」—— 不用开服务器。
   *
   * 关键设计（别动，动了就不安全了）：
   *   · 同步码只在你手里：PBKDF2 → AES-GCM 密钥，**先在本机加密再上传**；
   *     服务端（D1）只存 Base64 密文，没有同步码谁都解不开 —— 包括 Cloudflare
   *   · 同步码还派生一个 token（Authorization: Bearer），服务端按 token 的 SHA-256 存
   *   · 同步码和上次时间存独立 localStorage key，**不进账套数据**（不会随备份再进云）
   *   · 只存一份「最新」：每次上传覆盖（个人用够了；历史版本靠本机自动快照）
   * ============================================================ */

  var CLOUD_URL = 'https://fin-workbench-cloud.tel9980.workers.dev';
  var CLOUD_CFG_KEY = 'FIN_WORKBENCH_CLOUD_V1';
  var CLOUD_SALT = 'fin-workbench-cloud-v1';
  var CLOUD_ITER = 150000;
  var CLOUD_MAX = 1900000;   // D1 单行上限 2,000,000 字节，留点余量

  function cloudDefaultCfg() {
    return { pass: '', lastAt: '', lastSize: 0, lastErr: '' };
  }

  /* 同步码 / 上次上传时间：只存在这台设备的浏览器里（清除浏览器数据会一起没） */
  function cloudCfg() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(CLOUD_CFG_KEY) || 'null'); } catch (e) { }
    var out = cloudDefaultCfg();
    if (raw && typeof raw === 'object') {
      Object.keys(out).forEach(function (k) { if (raw[k] != null) out[k] = raw[k]; });
    }
    return out;
  }

  function cloudSetCfg(patch) {
    var cur = cloudCfg();
    patch = patch || {};
    Object.keys(patch).forEach(function (k) { if (k in cur) cur[k] = patch[k]; });
    try { localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(cur)); } catch (e) { }
    return cur;
  }

  function cloudPassOk(pass) { return String(pass == null ? '' : pass).length >= 8; }

  function cloudUrl(opt) {
    return String((opt && opt.url) || CLOUD_URL).replace(/\/+$/, '');
  }

  function cloudSubtle() {
    var c = (typeof crypto !== 'undefined') ? crypto : null;
    if (!c || !c.subtle) throw new Error('这个浏览器不支持加密（需要 https 或 localhost 打开）');
    return c.subtle;
  }

  function cloudB64(u8) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < u8.length; i += chunk) s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    return btoa(s);
  }
  function cloudUnb64(str) {
    var bin = atob(String(str || '')), n = bin.length, u8 = new Uint8Array(n);
    for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function cloudHex(buf) {
    var u8 = new Uint8Array(buf), out = '';
    for (var i = 0; i < u8.length; i++) out += u8[i].toString(16).padStart(2, '0');
    return out;
  }

  /* 同步码 → 上传凭证 token（给服务端认人用；服务端再 hash 一遍当存储键） */
  function cloudAuth(pass) {
    try {
      return cloudSubtle().digest('SHA-256', new TextEncoder().encode('fw-auth|' + pass)).then(cloudHex);
    } catch (e) { return Promise.reject(e); }
  }

  /* 同步码 → AES-GCM 密钥（只在本机，不上传） */
  function cloudKey(pass) {
    var s;
    try { s = cloudSubtle(); } catch (e) { return Promise.reject(e); }
    var enc = new TextEncoder();
    return s.importKey('raw', enc.encode(String(pass)), { name: 'PBKDF2' }, false, ['deriveKey']).then(function (k) {
      return s.deriveKey(
        { name: 'PBKDF2', salt: enc.encode(CLOUD_SALT), iterations: CLOUD_ITER, hash: 'SHA-256' },
        k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }

  /* 明文 JSON → 密文 Base64（前 12 字节是随机 IV） */
  function cloudEncrypt(pass, plain) {
    if (!cloudPassOk(pass)) return Promise.reject(new Error('同步码至少 8 位'));
    var s;
    try { s = cloudSubtle(); } catch (e) { return Promise.reject(e); }
    return cloudKey(pass).then(function (key) {
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return s.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(String(plain))).then(function (ct) {
        var all = new Uint8Array(iv.length + ct.byteLength);
        all.set(iv, 0);
        all.set(new Uint8Array(ct), iv.length);
        return cloudB64(all);
      });
    });
  }

  function cloudDecrypt(pass, b64) {
    if (!cloudPassOk(pass)) return Promise.reject(new Error('同步码至少 8 位'));
    var s, bytes;
    try { s = cloudSubtle(); bytes = cloudUnb64(b64); } catch (e) { return Promise.reject(new Error('云端备份不是合法的加密数据')); }
    if (bytes.length <= 28) return Promise.reject(new Error('云端备份不是合法的加密数据'));
    return cloudKey(pass).then(function (key) {
      return s.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
    }).then(function (buf) {
      return new TextDecoder().decode(buf);
    }).catch(function () {
      throw new Error('同步码不对，或者云端备份坏了（解密失败）');
    });
  }

  function cloudHttp(opt) {
    return (opt && opt.fetch) || ((typeof fetch === 'function') ? fetch : null);
  }

  /* 上传：加密后 PUT 到 Worker（覆盖云端最新一份），返回 {size, updatedAt} */
  function cloudPush(pass, plain, opt) {
    if (!cloudPassOk(pass)) return Promise.reject(new Error('同步码至少 8 位'));
    var f = cloudHttp(opt);
    if (!f) return Promise.reject(new Error('这个浏览器不支持联网上传'));
    return cloudEncrypt(pass, plain).then(function (cipher) {
      if (cipher.length > CLOUD_MAX) {
        throw new Error('备份太大（加密后 ' + cipher.length + ' 字符，上限 ' + CLOUD_MAX + '）—— 含附件请用「导出备份包」');
      }
      return cloudAuth(pass).then(function (tok) {
        return f(cloudUrl(opt) + '/v1/backup', {
          method: 'PUT',
          headers: { 'Authorization': 'Bearer ' + tok, 'Content-Type': 'text/plain' },
          body: cipher
        });
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || ('上传失败 HTTP ' + r.status));
          var cfg = cloudSetCfg({ lastAt: j.updatedAt || new Date().toISOString(), lastSize: j.size || cipher.length, lastErr: '' });
          return { size: cfg.lastSize, updatedAt: cfg.lastAt };
        });
      });
    }).catch(function (e) {
      try { cloudSetCfg({ lastErr: String((e && e.message) || e) }); } catch (x) { }
      throw e;
    });
  }

  /* 下载并解密：返回 {text, size, updatedAt}；云端没有备份时 e.notFound = true */
  function cloudPull(pass, opt) {
    if (!cloudPassOk(pass)) return Promise.reject(new Error('同步码至少 8 位'));
    var f = cloudHttp(opt);
    if (!f) return Promise.reject(new Error('这个浏览器不支持联网下载'));
    return cloudAuth(pass).then(function (tok) {
      return f(cloudUrl(opt) + '/v1/backup', { method: 'GET', headers: { 'Authorization': 'Bearer ' + tok } });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 404) { var e = new Error('云端还没有备份（先在上面点「上传云备份」）'); e.notFound = true; throw e; }
        if (!r.ok) throw new Error((j && j.error) || ('下载失败 HTTP ' + r.status));
        return j;
      });
    }).then(function (j) {
      return cloudDecrypt(pass, j.cipher).then(function (text) {
        return { text: text, size: j.size || 0, updatedAt: j.updatedAt || '' };
      });
    });
  }

  /* 只看云端有没有、多大、什么时候传的（不解密、不下载正文） */
  function cloudMeta(pass, opt) {
    if (!cloudPassOk(pass)) return Promise.reject(new Error('同步码至少 8 位'));
    var f = cloudHttp(opt);
    if (!f) return Promise.reject(new Error('这个浏览器不支持联网查询'));
    return cloudAuth(pass).then(function (tok) {
      return f(cloudUrl(opt) + '/v1/meta', { method: 'GET', headers: { 'Authorization': 'Bearer ' + tok } });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error((j && j.error) || ('查询失败 HTTP ' + r.status));
        return { size: j.size || 0, updatedAt: j.updatedAt || '' };
      });
    });
  }

  function cloudStatusText() {
    var c = cloudCfg();
    if (!cloudPassOk(c.pass)) return '还没设同步码（设一次，各台设备都填同一个）';
    if (!c.lastAt) return c.lastErr ? ('还没上传成功：' + c.lastErr) : '同步码已设 · 还没上传过';
    var at = '';
    try { at = new Date(c.lastAt).toLocaleString('zh-CN'); } catch (e) { at = String(c.lastAt); }
    return '上次上传 ' + at + ' · ' + Math.max(1, Math.round((+c.lastSize || 0) / 1024)) + ' KB' +
      (c.lastErr ? ' · 上次失败：' + c.lastErr : '');
  }
