  /* ============================================================
   * v209 · 网盘自动备份引导（天翼云盘 / 115 网盘 / OneDrive / 坚果云）
   *
   * 为什么不直接接网盘 API：那要 Cookie / OAuth，会过期、要填账号密码，
   * 小白弄不明白，而且账号密码不该进这个页面。
   * 走的还是 v96 那条最稳的路：网盘客户端把某个文件夹同步到云端，
   * 工作台选这个文件夹，每次保存自动写 JSON，网盘再把文件传上去。
   * 这里只做「小白三步」的引导卡片；写盘逻辑复用 20a 的 bindFolder / doAutoBackup。
   * ============================================================ */

  var NETDISK_HOW = [
    ['天翼云盘', '打开天翼云盘客户端 → 设置 → 同步盘，记下同步文件夹在本机的路径'],
    ['115 网盘', '打开 115 客户端 → 设置 → 同步，选一个文件夹开启同步'],
    ['OneDrive / 坚果云', '客户端里设好同步文件夹即可，用法一样']
  ];

  function netDiskBodyHTML() {
    var w = FB.syncWizard();
    function flag(n) {
      var d = w.steps[n - 1].done;
      return '<span class="nd-flag' + (d ? ' ok' : '') + '">' + (d ? '已完成' : (w.step === n ? '当前这一步' : '未开始')) + '</span>';
    }
    function cls(n) {
      return 'nd-step' + (w.steps[n - 1].done ? ' done' : '') + (w.step === n ? ' cur' : '');
    }
    var html = '<div class="bk-meta">不用在这里填网盘账号密码：让网盘客户端把一个文件夹同步到云端，工作台每次保存自动往这个文件夹写一份备份，网盘再把它传上去 —— 等于多一份异地备份。</div>';
    html += '<ol class="nd-steps">';
    html += '<li class="' + cls(1) + '"><div class="nd-h"><b>① 选一个网盘同步文件夹</b>' + flag(1) + '</div>' +
      '<div class="nd-d">' + (w.dirName ? ('已选：<b>' + esc(w.dirName) + '</b>') :
        '先在电脑上装好网盘客户端并设好同步文件夹，然后点下面按钮选中它。') + '</div>' +
      '<div class="nd-acts"><button class="btn ' + (w.step === 1 ? 'primary' : 'ghost') + ' sm" data-nd="pick">' +
      (w.dirName ? '换一个文件夹…' : '选择同步文件夹…') + '</button>' +
      '<span class="bk-meta">需要 Chrome / Edge</span></div></li>';
    html += '<li class="' + cls(2) + '"><div class="nd-h"><b>② 现在写一份备份</b>' + flag(2) + '</div>' +
      '<div class="nd-d">' + (w.lastFile ? ('已写入：<b>' + esc(w.lastFile) + '</b>') :
        '点一下就会往文件夹里写一份 JSON，之后每次保存也会自动写。') + '</div>' +
      '<div class="nd-acts"><button class="btn ' + (w.step === 2 ? 'primary' : 'ghost') + ' sm" data-nd="now"' +
      (w.dirName ? '' : ' disabled') + '>现在写一份</button></div></li>';
    html += '<li class="' + cls(3) + '"><div class="nd-h"><b>③ 去网盘里确认能看到</b>' + flag(3) + '</div>' +
      '<div class="nd-d">' + (w.steps[2].done ? '已确认：网盘同步正常，以后每次保存都会自动备份。' :
        '打开网盘 App 或网页版，进同步文件夹，看到刚写的「财务工作台_…json」就点下面确认。') + '</div>' +
      '<div class="nd-acts">' + (w.steps[2].done ? '' :
        '<button class="btn ' + (w.step === 3 ? 'primary' : 'ghost') + ' sm" data-nd="verify"' +
        (w.lastFile ? '' : ' disabled') + '>我已去网盘确认过</button>') +
      '<button class="btn ghost sm" data-nd="more">更多设置 / 从网盘恢复…</button></div></li>';
    html += '</ol>';
    html += '<div class="bk-meta" id="ndStatus">' + esc(FB.syncStatusText()) + '</div>';
    return html;
  }

  function netDiskCardHTML() {
    return '<div class="bk-card bk-span2" id="netDiskCard"><div class="bk-title">网盘自动备份 · 三步搞定（天翼云盘 / 115 都行）</div>' +
      '<div id="ndBody">' + netDiskBodyHTML() + '</div>' +
      '<div class="nd-how">' + NETDISK_HOW.map(function (x) { return '<div class="nd-how-row"><b>' + x[0] + '</b>：' + x[1] + '</div>'; }).join('') + '</div>' +
      '</div>';
  }

  function bindNetDiskCard(mask) {
    var card = mask.querySelector('#netDiskCard');
    if (!card) return;
    function rerender() {
      var body = card.querySelector('#ndBody');
      if (body) body.innerHTML = netDiskBodyHTML();
    }
    card.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-nd]') : null;
      if (!t) return;
      var act = t.getAttribute('data-nd');
      if (act === 'more') {
        closeModal(mask);
        setTimeout(function () { openLocalSync(); }, 150);
        return;
      }
      if (act === 'verify') {
        FB.setSyncConfig({ verifiedAt: new Date().toISOString() });
        toast('已确认：网盘里能看到备份了', 'ok');
        rerender();
        return;
      }
      if (act === 'pick') {
        t.disabled = true;
        bindFolder().then(function (h) {
          if (!h) { rerender(); return; }
          toast('已绑定「' + h.name + '」，正在写第一份…', 'warn');
          return doAutoBackup(true).then(function (r) {
            if (r.ok) toast('已写入：' + r.file + '。去网盘里看看有没有它', 'ok');
            else toast('写入没成功：' + r.why, 'err');
            rerender();
          });
        }).catch(function (e) {
          if (e && e.name === 'AbortError') { rerender(); return; }
          toast('选择文件夹失败：' + ((e && e.message) || e), 'err');
          rerender();
        });
        return;
      }
      if (act === 'now') {
        t.disabled = true;
        doAutoBackup(true).then(function (r) {
          if (r.ok) toast('已写入：' + r.file, 'ok');
          else toast('写入没成功：' + r.why, 'err');
          rerender();
        });
      }
    });
  }
