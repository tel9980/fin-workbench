/* ================= 30-基础资料健康检查（v292）=================
   一个入口看 5 类档案的健康状况。纯只读，不改数据。 */
var FB = FB || {};
(function () {
  var SEV_CLS = { err: 'sev-err', warn: 'sev-warn', info: 'sev-info' };
  var SEV_ICON = { err: '✕', warn: '!', info: 'i' };
  var CAT = [
    { k: 'coa', label: '科目表', icon: '科' },
    { k: 'party', label: '往来单位', icon: '户' },
    { k: 'owner', label: '部门', icon: '部' },
    { k: 'account', label: '账户', icon: '账' },
    { k: 'dim', label: '维度', icon: '维' }
  ];

  function openHealthCheck() {
    var data;
    try { data = FB.healthCheck(); }
    catch (e) { data = null; }

    var mk = modal({
      eyebrow: '基础资料',
      title: '档案健康检查',
      sub: '5 类档案的健康状况，一眼看出哪里有问题。只读，不改数据。',
      size: 'wide',
      body: '<div id="hcBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var el = mk.querySelector('#hcBody');
    if (!data) {
      el.innerHTML = '<div class="empty small"><p>健康检查暂时跑不出来：' + esc((e && e.message) || '未知错误') + '</p></div>';
      return mk;
    }

    var html = '';
    CAT.forEach(function (c) {
      var d = data[c.k];
      if (!d) return;
      var s = d.summary;
      var tone = s.bad ? 'err' : (s.warn ? 'warn' : 'ok');
      var items = d.items;
      html += '<div class="hc-card">' +
        '<div class="hc-head"><span class="hc-icon">' + c.icon + '</span>' +
        '<div><div class="hc-title">' + c.label + '</div>' +
        '<div class="hc-sub">' + s.total + ' 个 · ' +
        (s.bad ? '<b style="color:var(--red-600)">' + s.bad + ' 处异常</b>' : '无异常') +
        (s.warn ? ' · <b style="color:var(--amber-600)">' + s.warn + ' 处需留意</b>' : '') +
        (s.ok ? ' · ' + s.ok + ' 处闲置' : '') +
        '</div></div>' +
        '<span class="hc-badge ' + tone + '">' + (tone === 'ok' ? '健康' : (tone === 'warn' ? '需留意' : '有异常')) + '</span>' +
        '</div>';
      if (!items.length) {
        html += '<div class="hc-empty">这一类档案没有问题。</div>';
      } else {
        html += '<div class="hc-list">' + items.map(function (it) {
          return '<div class="hc-item ' + (SEV_CLS[it.sev] || '') + '">' +
            '<span class="hc-sev" title="' + (FB.sevLabel ? FB.sevLabel(it.sev) : '') + '">' + (SEV_ICON[it.sev] || '') + '</span>' +
            '<div class="hc-main"><div class="hc-name">' + esc(it.name || it.code || '—') + '</div>' +
            '<div class="hc-msg">' + esc(it.msg) + '</div>' +
            (it.fix ? '<div class="hc-fix">→ ' + esc(it.fix) + '</div>' : '') +
            '</div></div>';
        }).join('') + '</div>';
      }
      html += '</div>';
    });

    // 底部汇总
    var totalBad = CAT.reduce(function (a, c) { return a + (((data[c.k] || {}).summary || {}).bad || 0); }, 0);
    var totalWarn = CAT.reduce(function (a, c) { return a + (((data[c.k] || {}).summary || {}).warn || 0); }, 0);
    html += '<div class="hc-foot"><p>共 ' + CAT.length + ' 类档案 · ' +
      (totalBad ? '<b style="color:var(--red-600)">' + totalBad + ' 处异常</b>' : '无异常') +
      (totalWarn ? ' · <b style="color:var(--amber-600)">' + totalWarn + ' 处需留意</b>' : '') +
      ' · 点异常行末的「→」看怎么修。</p></div>';

    el.innerHTML = html;
    return mk;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  FB.openHealthCheck = openHealthCheck;
})();