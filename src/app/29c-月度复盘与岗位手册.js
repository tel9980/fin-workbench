  /* ================================================================
     v286：月度复盘 与 岗位手册
     - 月度复盘：一个月过完，先看这一页 —— 数好不好、哪里有异常、下一步点哪。
       数全部来自 core 的 monthReview(month)，页面不自己算，避免和勾稽/月结两套口径。
     - 岗位手册：三本按岗位分的文档（财务专用 / 应收 / 财务分析），只放链接，正文在 docs/ 里。
     ================================================================ */

  /* ---------- 月度复盘 ---------- */
  function openMonthReview() {
    var m = ST.month;
    var r;
    try { r = FB.monthReview(m); } catch (e) {
      toast('月度复盘算不出来：' + (e && e.message || e), 'warn');
      return;
    }
    var f = r.figures || {};
    var verdict = r.clean
      ? '这个月没有要处理的问题，数也对得上。'
      : (r.bad
          ? '有 ' + r.bad + ' 件事要先处理' + (r.warn ? '，另有 ' + r.warn + ' 件提示' : '') + '。'
          : '没有硬伤，有 ' + r.warn + ' 件提示，看了心里有数就行。');
    var alerts = (r.alerts || []).map(function (a) {
      return '<li class="mr-ali mr-' + esc(a.tone) + '">' +
        '<span class="mr-ali-src">' + esc(a.src) + '</span>' +
        '<span class="mr-ali-tx"><b>' + esc(a.title) + '</b>' + (a.text ? '<i>' + esc(a.text) + '</i>' : '') + '</span>' +
        '<button class="btn sm ' + (a.tone === 'bad' ? 'primary' : 'ghost') + '" data-act="' + esc(a.act || 'wizard') + '">去处理</button>' +
        '</li>';
    }).join('') || '<li class="mr-ali mr-none">这个月没有需要处理的事。</li>';
    var wiz = r.wiz || {};
    var chk = r.check || {};
    var rec = r.rec || {};
    var body =
      '<div class="mr-banner mr-' + (r.clean ? 'ok' : (r.bad ? 'bad' : 'warn')) + '">' +
        '<div class="mr-b-t">' + esc(r.label) + ' · ' + (r.closed ? '已结账' : '未结账') + '</div>' +
        '<div class="mr-b-v">' + esc(verdict) + '</div>' +
      '</div>' +
      '<div class="rpt-cash rpt-cash-4">' +
        '<div><span>营业收入</span><b>' + moneyFmt(f.rev || 0) + '</b></div>' +
        '<div><span>净利润</span><b class="' + ((f.netProfit || 0) < 0 ? 'neg' : '') + '">' + moneyFmt(f.netProfit || 0) + '</b></div>' +
        '<div><span>现金余额</span><b>' + moneyFmt(f.cash || 0) + '</b></div>' +
        '<div><span>月结进度</span><b>' + (wiz.done || 0) + ' / ' + (wiz.total || 0) + ' 步</b></div>' +
      '</div>' +
      '<div class="mr-meta">' +
        '<span>勾稽：' + (rec.ok ? '<b class="pos">通过</b>' : '<b class="neg">' + (rec.failed || 0) + ' 项没对</b>') + '（' + (rec.total || 0) + ' 项）</span>' +
        '<span>月结体检：' + (chk.verdict ? esc(chk.verdict) : '—') + '（' + (chk.count || 0) + ' 项：' + (chk.fail || 0) + ' 必须处理 / ' + (chk.warn || 0) + ' 提示）</span>' +
        '<span>信用额度：' + (r.credit && r.credit.count ? (r.credit.overCount ? '<b class="neg">超限 ' + r.credit.overCount + ' 户</b>' : '没有超限') : '没设过额度') + '</span>' +
      '</div>' +
      '<div class="mr-sec-t">异常清单' + ((r.alerts || []).length ? '（' + r.alerts.length + ' 条）' : '') + '</div>' +
      '<ul class="mr-alerts">' + alerts + '</ul>' +
      '<div class="rpt-note">只有两类会进这张清单：<b>勾稽/体检判红</b>（数对不上，必须先处理）和<b>提示</b>（逾期、没挂单、承诺没兑现、超信用额度）。' +
      '这里的数每一笔都能点进去看明细；不点也行，月结向导里的 8 步已经按同一份数据排好顺序。</div>';
    var mk = modal({
      eyebrow: 'MONTHLY REVIEW',
      title: '月度复盘',
      sub: '一个月过完先看这一页：数怎么样、哪里有异常、下一步点哪。数据截至 ' + (r.label || m),
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" data-act="wizard">去月结向导</button>'
    });
    /* 点了「去处理」就把复盘关掉，省得两层弹窗叠在一起 */
    mk.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (b && b.getAttribute('data-act') !== 'monthReview') closeModal(mk);
    });
  }

  /* ---------- 岗位手册（三本，纯文档） ---------- */
  var ROLE_GUIDES = [
    { k: 'cw', n: '财务专用', who: '记账会计 / 出纳', f: './docs/岗位手册_财务专用.md',
      d: '怎么记账、对账单怎么导、月底 8 步怎么走、账对不上从哪查' },
    { k: 'ar', n: '应收', who: '销售 / 应收专员', f: './docs/岗位手册_应收.md',
      d: '客户档案与信用额度、对账单核对、该催名单、承诺回款怎么跟' },
    { k: 'fa', n: '财务分析', who: '老板 / 分析岗', f: './docs/岗位手册_财务分析.md',
      d: '看哪几张表、业务线利润率怎么读、现金与预算、异常清单怎么用' }
  ];
  function openRoleGuides() {
    var body = '<div class="rg-grid">' + ROLE_GUIDES.map(function (g) {
      return '<a class="rg-card" href="' + esc(g.f) + '" target="_blank" rel="noopener">' +
        '<span class="rg-n">' + esc(g.n) + '</span>' +
        '<span class="rg-who">' + esc(g.who) + '</span>' +
        '<span class="rg-d">' + esc(g.d) + '</span>' +
        '<span class="rg-go">打开手册 ›</span></a>';
    }).join('') + '</div>' +
      '<div class="rpt-note">先看自己岗位那一本；三本讲的是同一套账，只是从不同岗位的日常出发。' +
      '看不懂会计名词就翻「新手教程」（侧栏 → 新手教程），那里是 11 章纯白话。</div>';
    modal({
      eyebrow: 'ROLE HANDBOOK', title: '岗位手册', size: 'wide',
      sub: '按岗位分三本：财务专用 / 应收 / 财务分析 —— 每本只讲你这个岗每天要碰的事',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" data-act="guide">看新手教程</button>'
    });
  }
