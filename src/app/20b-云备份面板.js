  /* ============================================================
   * v208 · 云备份面板（Cloudflare 免费空间 · 端到端加密）
   * 卡片挂进「数据备份与恢复」弹窗；纯逻辑在 core 16c-云备份.js（可单测）
   * ============================================================ */
  function cloudCardHTML() {
    var c = FB.cloudCfg();
    return '<div class="bk-card" id="cloudCard"><div class="bk-title">云备份 · Cloudflare 免费空间（端到端加密）</div>' +
      '<p class="modal-text">把备份<b>在本机加密后</b>存到 Cloudflare（免费额度内）。服务端只存密文 —— 谁（包括 Cloudflare）都看不到账；' +
      '同步码丢了就再也解不开，请自己记牢。</p>' +
      '<div class="bk-meta" id="cloudLine">' + esc(FB.cloudStatusText()) + '</div>' +
      '<div class="bk-btn-row"><input class="inp sm" id="cloudPass" type="password" autocomplete="off" ' +
      'placeholder="同步码（至少 8 位）" value="' + esc(c.pass || '') + '" style="min-width:220px">' +
      '<button class="btn ghost sm" id="cloudSave">记住同步码</button></div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="cloudUp">上传云备份</button>' +
      '<button class="btn ghost sm" id="cloudDown">从云端恢复</button>' +
      '<button class="btn ghost sm" id="cloudMeta">查云端状态</button></div>' +
      '<div class="bk-warn">备份只含账本数据、不含附件；云端只留「最新一份」，上去会覆盖之前的；恢复会覆盖当前全部数据（恢复前会自动存一份快照）。</div></div>';
  }

  function bindCloudCard(mask) {
    var card = mask.querySelector('#cloudCard');
    if (!card) return;
    var inp = card.querySelector('#cloudPass');
    var line = card.querySelector('#cloudLine');
    var btns = ['#cloudUp', '#cloudDown', '#cloudMeta'].map(function (s) { return card.querySelector(s); });
    function pass() { return String(inp.value || '').trim(); }
    function refresh() { if (line) line.textContent = FB.cloudStatusText(); }
    function lock(on) { btns.forEach(function (b) { if (b) b.disabled = !!on; }); }
    function savePass(p) { FB.cloudSetCfg({ pass: p, lastErr: '' }); refresh(); }

    card.querySelector('#cloudSave').addEventListener('click', function () {
      var p = pass();
      if (p && !FB.cloudPassOk(p)) { toast('同步码至少 8 位', 'warn'); return; }
      savePass(p);
      toast(p ? '同步码已记住（只存在这台设备的浏览器里）' : '已清空同步码');
    });

    card.querySelector('#cloudUp').addEventListener('click', function () {
      var p = pass();
      if (!FB.cloudPassOk(p)) { toast('先填同步码（至少 8 位）', 'warn'); return; }
      savePass(p);
      lock(true);
      toast('正在加密并上传…', 'warn');
      var text = JSON.stringify(FB.exportData());
      FB.cloudPush(p, text).then(function (r) {
        lock(false); refresh();
        toast('已上传云备份（' + fmtSize(r.size || 0) + '）', 'ok');
      }).catch(function (e) {
        lock(false); refresh();
        toast('上传失败：' + (e && e.message || e), 'err');
      });
    });

    card.querySelector('#cloudDown').addEventListener('click', function () {
      var p = pass();
      if (!FB.cloudPassOk(p)) { toast('先填同步码（至少 8 位）', 'warn'); return; }
      savePass(p);
      if (!window.confirm('从云端下载备份并覆盖当前全部数据？\n\n当前数据会先自动存一份快照，可以退回来。')) return;
      lock(true);
      toast('正在从云端取回并解密…', 'warn');
      FB.cloudPull(p).then(function (r) {
        var obj;
        try { obj = JSON.parse(r.text); } catch (e) { throw new Error('云端备份解出来不是合法 JSON'); }
        snapAdd('云备份恢复前');
        FB.importData(obj);
        lock(false); refresh();
        closeModal(mask); renderNav(); render();
        toast('已从云端恢复' + (r.updatedAt ? '（' + new Date(r.updatedAt).toLocaleString('zh-CN') + ' 上传的）' : ''), 'ok');
      }).catch(function (e) {
        lock(false); refresh();
        toast('恢复失败：' + (e && e.message || e), 'err');
      });
    });

    card.querySelector('#cloudMeta').addEventListener('click', function () {
      var p = pass();
      if (!FB.cloudPassOk(p)) { toast('先填同步码（至少 8 位）', 'warn'); return; }
      lock(true);
      FB.cloudMeta(p).then(function (m) {
        lock(false); refresh();
        if (!m) { toast('云端还没有这份备份', 'warn'); return; }
        toast('云端备份：' + fmtSize(m.size || 0) + ' · ' + new Date(m.updatedAt).toLocaleString('zh-CN') + ' 上传', 'ok');
      }).catch(function (e) {
        lock(false); refresh();
        toast('查询失败：' + (e && e.message || e), 'err');
      });
    });
  }
