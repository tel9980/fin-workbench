/* ==========================================================================
   股东月报 PPT —— 内容编排（依赖 window.PPTX 与 window.FB）
   --------------------------------------------------------------------------
   为什么单独一个文件：PPT 生成器（pptx.js）只管「怎么把形状写成 OOXML」，
   这里只管「给股东看什么」。两者分开，改版式不动引擎，改内容不动版式。

   8 页固定结构（股东视角，不是会计视角）：
     1 封面        2 本期概览      3 收入与利润      4 成本费用结构
     5 资产负债现金流  6 应收应付质量  7 预算执行      8 风险与展望
   ========================================================================== */
window.SHAREHOLDER = (function () {
  'use strict';

  var C = {
    dark: '#0F3D2E', green: '#0F6B4F', gold: '#C9A227',
    ink: '#1B2B25', ink2: '#40584E', ink3: '#6B7F78',
    line: '#DCE6E1', soft: '#F3F8F5', soft2: '#EAF2EE',
    red: '#B0442F', redBg: '#FBEDEA', ok: '#177048', warn: '#A75A10'
  };

  function money(n) {
    if (n == null || n === '' || isNaN(+n)) return '—';
    var v = +n, neg = v < 0;
    v = Math.abs(Math.round(v));
    return (neg ? '-¥' : '¥') + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function wan(n) {
    if (n == null || isNaN(+n)) return '—';
    var v = +n;
    return (v < 0 ? '-' : '') + (Math.abs(v) / 10000).toFixed(1) + '万';
  }
  function pct(v, d) {
    if (v == null || isNaN(+v)) return '—';
    return (+v * 100).toFixed(d == null ? 1 : d) + '%';
  }
  function num(v) { return v == null || v === '' || isNaN(+v) ? 0 : +v; }
  // 有些字段（如资产负债表「减：累计折旧」）已经是格式化字符串，这里统一吃回来
  function parseV(v) {
    if (typeof v === 'number') return v;
    if (v == null) return 0;
    var s = String(v).replace(/[¥￥,\s]/g, '');
    var n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  }

  /* ---------------- 版式基元 ---------------- */
  var W = 13.333, H = 7.5, M = 0.62;

  function header(s, left, right) {
    s.rect(0, 0, W, 0.92, { fill: C.dark });
    s.rect(0, 0.92, W, 0.045, { fill: C.gold });
    s.text(M, 0.2, W - M * 2 - 3.2, 0.52, [{ t: left, sz: 21, b: 1, c: '#FFFFFF' }], { anchor: 'ctr' });
    if (right) s.text(W - M - 3.2, 0.2, 3.2, 0.52, [{ t: right, sz: 12, c: '#BFD8CC', algn: 'r' }], { anchor: 'ctr' });
  }
  function footer(s, page, total) {
    s.line(M, 7.02, W - M, 7.02, { c: '#E4EDE8' });
    s.text(M, 7.08, 8.4, 0.26, [{ t: '财务工作台 · 机密 · 仅供股东内部使用', sz: 8.5, c: C.ink3 }]);
    s.text(W - M - 1.6, 7.08, 1.6, 0.26, [{ t: page + ' / ' + total, sz: 8.5, c: C.ink3, algn: 'r' }]);
  }
  function card(s, x, y, w, h, label, value, subs, tone) {
    s.rect(x, y, w, h, { fill: C.soft, line: '#E6EFEA', lineW: 1, round: 0.05 });
    s.rect(x, y, 0.055, h, { fill: tone || C.green });
    s.text(x + 0.24, y + 0.18, w - 0.4, 0.24, [{ t: label, sz: 10.5, c: C.ink3 }]);
    s.text(x + 0.24, y + 0.44, w - 0.4, 0.44, [{ t: value, sz: 21, b: 1, c: C.ink }]);
    var ps = [];
    for (var i = 0; i < (subs || []).length; i++) {
      ps.push({ t: subs[i].t, sz: 9.5, c: subs[i].bad ? C.red : (subs[i].good ? C.ok : C.ink3), before: 2 });
    }
    s.text(x + 0.24, y + h - 0.44, w - 0.4, 0.4, ps.length ? ps : [{ t: '', sz: 9 }]);
  }
  function h2(s, x, y, w, t, sub) {
    s.text(x, y, w, 0.3, [{ t: t, sz: 13.5, b: 1, c: C.dark }]);
    if (sub) s.text(x, y + 0.3, w, 0.24, [{ t: sub, sz: 9.5, c: C.ink3 }]);
  }

  /* ---------------- 各页 ---------------- */
  function sCover(d, ctx) {
    var s = d.addSlide({ bg: C.dark });
    s.rect(0, 0, W, H, { fill: C.dark });
    s.rect(0, 0, 0.14, H, { fill: C.gold });
    s.rect(0.9, 4.06, 2.3, 0.035, { fill: C.gold });

    s.text(0.9, 1.5, 11, 0.4, [{ t: ctx.company, sz: 15, c: '#BFD8CC', sp: 2 }]);
    s.text(0.9, 2.05, 12, 1.1, [{ t: ctx.coverTitle, sz: ctx.coverSz || 46, b: 1, c: '#FFFFFF' }]);
    s.text(0.9, 3.3, 11, 0.5, [{ t: '收入 · 利润 · 现金 · 应收应付 · 预算执行', sz: 15, c: '#9FC4B4' }]);

    var boxes = [
      [ctx.revLabel || '营业收入', money(ctx.rev), ctx.revSub || '本月'],
      ['净利润', money(ctx.netProfit), '净利率 ' + pct(ctx.netProfit / (ctx.rev || 1))],
      ['期末货币资金', money(ctx.cash), ctx.cashPrev == null ? '—'
        : (Math.abs(ctx.cash - ctx.cashPrev) < 0.5
          ? (ctx.mode === 'month' ? '较上月持平' : '较期初持平')
          : (ctx.mode === 'month' ? '较上月 ' : '较期初 ') + (ctx.cash >= ctx.cashPrev ? '+' : '') + wan(ctx.cash - ctx.cashPrev))]
    ];
    for (var i = 0; i < boxes.length; i++) {
      var x = 0.9 + i * 4.05;
      s.text(x, 4.45, 3.6, 0.26, [{ t: boxes[i][0], sz: 11, c: '#8FB5A5' }]);
      s.text(x, 4.75, 3.8, 0.6, [{ t: boxes[i][1], sz: 27, b: 1, c: '#FFFFFF' }]);
      s.text(x, 5.4, 3.6, 0.26, [{ t: boxes[i][2], sz: 9.5, c: '#7FA594' }]);
    }
    s.text(0.9, 6.6, 11.5, 0.3, [{ t: '生成时间 ' + ctx.generatedAt + '　·　数据来源：财务工作台（' + ctx.records + ' 条业务记录 / ' + ctx.months + ' 个月账期）', sz: 9, c: '#6E8F80' }]);
  }

  function sOverview(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '本期经营概览', ctx.periodCn);
    var y0 = 1.24, cw = 3.92, ch = 1.62, gapX = 0.3, gapY = 0.26;
    var items = [
      [ctx.revLabel || '营业收入', money(ctx.rev), ctx.revSubs || [], C.green],
      ['净利润', money(ctx.netProfit), [
        { t: '净利率 ' + (ctx.rev ? pct(ctx.netProfit / ctx.rev, 2) : '—') },
        { t: (ctx.cmpName || '本年累计') + ' ' + money(ctx.ytdNetProfit) }], C.gold],
      ['经营活动现金流', money(ctx.opNet), [
        { t: ctx.opNet >= 0 ? '净流入' : '净流出', bad: ctx.opNet < 0, good: ctx.opNet >= 0 },
        { t: '现金净增加 ' + money(ctx.cfNet) }], ctx.opNet >= 0 ? C.green : C.red],
      ['期末货币资金', money(ctx.cash), [
        { t: Math.abs(ctx.cashDelta) < 0.5 ? (ctx.mode === 'month' ? '较上月持平' : '较期初持平') : (ctx.mode === 'month' ? '较上月 ' : '较期初 ') + (ctx.cashDelta >= 0 ? '+' : '') + wan(ctx.cashDelta), bad: ctx.cashDelta < -0.5, good: ctx.cashDelta > 0.5 },
        { t: '30 天预测低点 ' + wan(ctx.fcMin) }], C.green],
      ['应收账款', money(ctx.ar), [
        { t: '收入回款率 ' + (ctx.rev ? pct(ctx.collectRate) : '—') },
        { t: '90 天以上 ' + money(ctx.arOver90), bad: ctx.arOver90 > 0 }], ctx.arOver90 > 0 ? C.warn : C.green],
      ['资产负债率', pct(ctx.totalLiab / (ctx.totalAssets || 1)), [
        { t: '负债 ' + money(ctx.totalLiab) },
        { t: '权益 ' + money(ctx.totalEquity) }], C.ink2]
    ];
    for (var i = 0; i < items.length; i++) {
      var r = Math.floor(i / 3), c = i % 3;
      card(s, M + c * (cw + gapX), y0 + r * (ch + gapY), cw, ch, items[i][0], items[i][1], items[i][2], items[i][3]);
    }
    var ty = y0 + 2 * (ch + gapY) + 0.14;
    // 本月要点：股东最先想知道的四句话
    h2(s, M, ty, W - M * 2, ctx.ptLabel || '本月要点', ctx.ptSub || '按本期数据自动提炼');
    var pts = ctx.highlights;
    var pw = (W - M * 2 - 0.3 * (pts.length - 1)) / pts.length;
    for (var q = 0; q < pts.length; q++) {
      var px = M + q * (pw + 0.3);
      s.rect(px, ty + 0.58, pw, 0.86, { fill: '#FFFFFF', line: '#E6EFEA', lineW: 1, round: 0.04 });
      s.text(px + 0.18, ty + 0.7, 0.3, 0.3, [{ t: String(q + 1), sz: 12, b: 1, c: C.gold }]);
      s.text(px + 0.44, ty + 0.7, pw - 0.62, 0.66, [{ t: pts[q], sz: 9.6, c: C.ink2, line: 1.32 }]);
    }
    var by2 = ty + 1.62;
    s.rect(M, by2, W - M * 2, 0.5, { fill: ctx.reconOk ? C.soft2 : C.redBg, round: 0.05 });
    s.text(M + 0.26, by2 + 0.1, W - M * 2 - 0.5, 0.3, [{
      t: ctx.reconOk
        ? '✓ ' + (ctx.ptShort || '本月') + ' ' + ctx.reconTotal + ' 项数据勾稽校验全部通过：报表、余额、流水三者互相印证，账实相符。'
        : '⚠ ' + (ctx.ptShort || '本月') + ' 有 ' + ctx.reconFailed + ' 项数据勾稽未通过，请财务核对后再对外提供。',
      sz: 10.5, b: 1, c: ctx.reconOk ? C.ok : C.red
    }]);
    footer(s, page, total);
  }

  function sTrend(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '收入与利润', ctx.trendHead);
    h2(s, M, 1.2, 7.4, ctx.trendTitle, '左柱为营业收入，右柱为成本费用（营业成本+期间费用+薪酬+税金）；利润明细见右侧利润表');
    s.bars(M, 1.86, 7.3, 4.3, {
      labels: ctx.trend.labels,
      series: [
        { name: '营业收入', color: C.green, values: ctx.trend.income },
        { name: '成本费用', color: C.gold, values: ctx.trend.expense }
      ],
      labelSz: 10
    });
    s.text(M, 6.28, 7.3, 0.5, [{
      t: ctx.noBiz
        ? '本期还没有录业务，柱子按各月实际数据绘制；右侧利润表为期间合计。'
        : (ctx.periodWord || '本月') + '收入 ' + wan(ctx.rev) +
          (ctx.momTxt === '—' ? '' : '，' + (ctx.momLabel || '环比') + (ctx.mom < 0 ? '下降 ' : '增长 ') + pct(Math.abs(ctx.mom))) +
          (ctx.mode !== 'month' && ctx.yoyTxt !== '—' ? '、同比' + (ctx.yoy < 0 ? '下降 ' : '增长 ') + pct(Math.abs(ctx.yoy)) : '') +
          '；成本费用 ' + wan(ctx.costAll) + '，占收入 ' + pct(ctx.costAll / (ctx.rev || 1)) + '。' + (ctx.trendNote || ''),
      sz: 9.5, c: C.ink2
    }]);

    var x2 = M + 7.7, w2 = W - M - x2;
    h2(s, x2, 1.2, w2, '利润表', ctx.plSub || '左为本月，右为本年累计');
    var rows = [{ head: true, cells: [{ t: '项目' }, { t: ctx.col1 || '本月', algn: 'r' }, { t: ctx.cmpName || '本年累计', algn: 'r' }] }];
    for (var i = 0; i < ctx.isRows.length; i++) {
      var it = ctx.isRows[i];
      rows.push({
        cells: [
          { t: it.label, b: it.strong ? 1 : 0, sz: it.strong ? 10.5 : 10, c: it.strong ? C.dark : C.ink },
          { t: money(it.value), b: it.strong ? 1 : 0, sz: it.strong ? 10.5 : 10, c: it.value < 0 ? C.red : (it.strong ? C.dark : C.ink) },
          { t: money(ctx.ytdMap[it.label] != null ? ctx.ytdMap[it.label] : 0), b: it.strong ? 1 : 0, sz: it.strong ? 10.5 : 10, c: C.ink2 }
        ],
        h: 0.335, fill: it.total ? C.soft2 : (it.strong ? C.soft : null)
      });
    }
    s.table(x2, 1.86, w2, rows, { cols: [0.46, 0.27, 0.27], sz: 10, rowH: 0.335 });
    footer(s, page, total);
  }

  function sStructure(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '收入与成本费用结构', ctx.periodCn);
    var colW = (W - M * 2 - 0.4) / 2;

    function structTable(x, title, sub, items, totalV, tone, note, dense) {
      var rh = dense ? 0.315 : 0.36, step = dense ? 0.24 : 0.29;
      h2(s, x, 1.2, colW, title, sub);
      var rows = [{ head: true, cells: [{ t: '项目' }, { t: '金额', algn: 'r' }, { t: '占比', algn: 'r' }] }];
      for (var i = 0; i < items.length; i++) {
        rows.push({
          cells: [
            { t: items[i].label, sz: 10 },
            // 明细另起一列太挤，这里只把说明塞进金额单元格下方

            { t: money(items[i].value), sz: 10 },
            { t: pct(items[i].value / (totalV || 1)), sz: 10 }
          ], h: rh
        });
      }
      rows.push({
        head: false, h: 0.38, fill: C.soft2,
        cells: [{ t: '合计', b: 1, sz: 10.5, c: C.dark }, { t: money(totalV), b: 1, sz: 10.5, c: C.dark }, { t: '100.0%', b: 1, sz: 10.5, c: C.dark }]
      });
      s.table(x, 1.86, colW, rows, { cols: [0.46, 0.3, 0.24], sz: 10, rowH: rh });

      // 占比条（让股东一眼看出集中度）
      var by = 1.86 + rows.length * (rh + 0.005) + 0.2;
      var lblW = 0.72;
      var barW = colW - lblW - 0.04, maxV = 0;
      for (var j = 0; j < items.length; j++) maxV = Math.max(maxV, items[j].value);
      for (var k = 0; k < items.length; k++) {
        var y = by + k * step;
        s.rect(x, y, barW, 0.15, { fill: '#F1F6F3' });
        s.rect(x, y, Math.max(0.02, barW * items[k].value / (maxV || 1)), 0.15, { fill: tone });
        s.text(x + barW + 0.07, y - 0.035, lblW, 0.22, [{ t: pct(items[k].value / (totalV || 1)), sz: 8.5, c: C.ink3 }]);
      }
      if (note) s.text(x, by + items.length * step + 0.06, colW, 0.3, [{ t: note, sz: 8.8, c: C.ink3 }]);
    }

    structTable(M, '营业收入构成', '按业务维度', ctx.incomeStruct, ctx.rev, C.green);
    // 按《小企业会计准则》第八十一条的功能分类拆开，各段相加必须等于合计，否则股东一眼看出对不上
    var costItems = [
      { label: '营业成本', value: ctx.cost },
      { label: '销售费用', value: ctx.sell },
      { label: '管理费用', value: ctx.admin },
      { label: '研发费用', value: ctx.rd },
      { label: '财务费用', value: ctx.fin },
      { label: '职工薪酬', value: ctx.payroll },
      { label: '税金及附加', value: ctx.taxSurcharge }
    ];
    structTable(M + colW + 0.4, '成本费用构成', '按功能分类：成本 + 销售 / 管理 / 研发 / 财务 + 薪酬 + 税金', costItems, ctx.costAll, C.gold,
      '职工薪酬单列（生产人工已含在营业成本中）', true);

    s.text(M, 6.55, W - M * 2, 0.36, [{
      t: '毛利率 ' + pct(ctx.grossProfit / (ctx.rev || 1)) + '，净利率 ' + pct(ctx.netProfit / (ctx.rev || 1), 2) +
        '。成本费用合计 ' + money(ctx.costAll) + '，占收入 ' + pct(ctx.costAll / (ctx.rev || 1)) + '。',
      sz: 9.8, c: C.ink2
    }]);
    footer(s, page, total);
  }

  function sBalance(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '资产负债与现金流', ctx.balanceHead);
    var colW = (W - M * 2 - 0.4) / 2;
    h2(s, M, 1.2, colW, '资产负债表（简表）', '资产 = 负债 + 所有者权益');
    var rows = [{ head: true, cells: [{ t: '项目' }, { t: '金额', algn: 'r' }] }];
    function push(label, v, opt) {
      opt = opt || {};
      rows.push({
        cells: [{ t: label, b: opt.strong ? 1 : 0, sz: opt.strong ? 10.5 : 10, c: opt.strong ? C.dark : C.ink },
        { t: money(v), b: opt.strong ? 1 : 0, sz: opt.strong ? 10.5 : 10, c: parseV(v) < 0 ? C.red : (opt.strong ? C.dark : C.ink) }],
        h: 0.335, fill: opt.total ? C.soft2 : (opt.strong ? C.soft : null)
      });
    }
    push('货币资金', ctx.cash);
    push('应收账款', ctx.ar);
    push('固定资产净值', ctx.fixedNet);
    push('资产合计', ctx.totalAssets, { strong: 1, total: 1 });
    push('应付账款', ctx.ap);
    if (ctx.taxPayable) push('应交税费', ctx.taxPayable);
    push('负债合计', ctx.totalLiab, { strong: 1, total: 1 });
    push('实收资本', ctx.paidIn);
    if (ctx.capReserve) push('资本公积', ctx.capReserve);
    if (ctx.surplusReserve) push('盈余公积', ctx.surplusReserve);
    push('本年利润', ctx.curProfit);
    push('未分配利润（以前年度）', ctx.priorRetained);
    push('所有者权益合计', ctx.totalEquity, { strong: 1, total: 1 });
    s.table(M, 1.86, colW, rows, { cols: [0.64, 0.36], sz: 10, rowH: 0.335 });
    s.text(M, 1.86 + rows.length * 0.338 + 0.1, colW, 0.3, [{
      t: ctx.balanced ? '✓ 报表平衡：' + money(ctx.totalAssets) + ' = ' + money(ctx.totalLiab) + ' + ' + money(ctx.totalEquity)
        : '⚠ 报表不平衡，请核对',
      sz: 9.5, b: 1, c: ctx.balanced ? C.ok : C.red
    }]);

    var x2 = M + colW + 0.4;
    h2(s, x2, 1.2, colW, '现金流量表（简表）', '经营 / 投资 / 筹资三段');
    var cr = [{ head: true, cells: [{ t: '项目' }, { t: '金额', algn: 'r' }] }];
    // 现金流量表在 PPT 里做摘要：去掉小标题行与「小计」行，只留四项主体支出 + 三段净额，
    // 否则 18 行 × 0.36 会超出页面高度。
    for (var i = 0; i < ctx.cfRows.length; i++) {
      var r = ctx.cfRows[i];
      if (r.value === '' || r.value == null) continue;
      if (/小计/.test(r.label)) continue;
      if (/轧差/.test(r.label)) continue;   // 轧差行与「筹资活动净额」重复，PPT 只保留后者
      var strong = /净额|净增加/.test(r.label);
      var lbl = r.label.replace(/^[一二三四五]、/, '');
      cr.push({
        cells: [{ t: lbl, b: strong ? 1 : 0, sz: strong ? 10 : 9.2, c: strong ? C.dark : C.ink },
        { t: money(parseV(r.value)), b: strong ? 1 : 0, sz: strong ? 10 : 9.2, c: parseV(r.value) < 0 ? C.red : (strong ? C.dark : C.ink) }],
        h: 0.315, fill: /净增加/.test(r.label) ? C.soft2 : (strong ? C.soft : null)
      });
    }
    s.table(x2, 1.86, colW, cr, { cols: [0.68, 0.32], sz: 9.4, rowH: 0.315 });
    var ty = 1.86 + cr.length * 0.318 + 0.16;
    s.text(x2, ty, colW, 0.62, [{
      t: '期初 ' + money(ctx.cfBegin) + ' → 期末 ' + money(ctx.cfEnd) + '，' + (ctx.periodWord || '本月') + '净增加 ' + money(ctx.cfNet) + '。',
      sz: 9.8, c: C.ink2
    }]);
    footer(s, page, total);
  }

  function sArAp(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '应收应付与回款质量', ctx.arapHead);
    var cw = 2.88, ch = 1.3, gap = 0.26;
    var items = [
      ['应收账款余额', money(ctx.ar), [{ t: pct(ctx.ar / (ctx.totalAssets || 1)) + ' 占总资产' }], C.green],
      [(ctx.periodWord || '本月') + '收入回款', money(ctx.collected), [{ t: '回款率 ' + pct(ctx.collectRate), good: ctx.collectRate >= 0.8, bad: ctx.collectRate < 0.6 }], C.gold],
      ['逾期 90 天以上', money(ctx.arOver90), [{ t: ctx.arOver90 > 0 ? '需重点催收' : '无长账龄', bad: ctx.arOver90 > 0, good: !ctx.arOver90 },
        { t: '已到期未收 ' + wan(ctx.arOverdue) }], ctx.arOver90 > 0 ? C.red : C.green],
      ['应付账款余额', money(ctx.ap), [{ t: pct(ctx.ap / (ctx.totalAssets || 1)) + ' 占总资产' }], C.ink2]
    ];
    for (var i = 0; i < items.length; i++) {
      card(s, M + i * (cw + gap), 1.2, cw, ch, items[i][0], items[i][1], items[i][2], items[i][3]);
    }

    var y = 2.78, colW = (W - M * 2 - 0.4) / 2;
    h2(s, M, y, colW, '前 5 大应收', '按未收余额排序，含逾期天数');
    var rows = [{ head: true, cells: [{ t: '客户' }, { t: '未收余额', algn: 'r' }, { t: '到期日' }, { t: '逾期', algn: 'r' }] }];
    for (var j = 0; j < ctx.topAr.length; j++) {
      var r2 = ctx.topAr[j];
      rows.push({
        cells: [
          { t: r2.party || '—', sz: 9.8 },
          { t: money(r2.openAmt), sz: 9.8 },
          { t: r2.dueDate || '—', sz: 9.8, c: C.ink3 },
          { t: r2.od > 0 ? r2.od + ' 天' : '未逾期', sz: 9.8, c: r2.od > 0 ? C.red : C.ok }
        ], h: 0.34
      });
    }
    if (!ctx.topAr.length) rows.push({ cells: [{ t: '本月无未结清应收', sz: 9.8, c: C.ink3 }, { t: '' }, { t: '' }, { t: '' }], h: 0.34 });
    s.table(M, y + 0.62, colW, rows, { cols: [0.42, 0.26, 0.18, 0.14], sz: 9.8, rowH: 0.34 });

    var x2 = M + colW + 0.4;
    h2(s, x2, y, colW, '应收逾期账龄', '按未结清账单的逾期天数分桶，与上表「逾期」列同口径');
    var ageRows = [{ head: true, cells: [{ t: '账龄' }, { t: '金额', algn: 'r' }, { t: '占比', algn: 'r' }] }];
    for (var k = 0; k < ctx.ageBuckets.length; k++) {
      var b = ctx.ageBuckets[k];
      ageRows.push({
        cells: [{ t: b.label, sz: 9.8 }, { t: money(b.value), sz: 9.8 }, { t: pct(b.value / (ctx.ar || 1)), sz: 9.8 }],
        h: 0.34
      });
    }
    s.table(x2, y + 0.62, colW, ageRows, { cols: [0.42, 0.32, 0.26], sz: 9.8, rowH: 0.34 });

    var ty = y + 0.62 + ageRows.length * 0.343 + 0.18;
    s.text(x2, ty, colW, 0.6, [{
      t: '回款口径：收款单是唯一数据源，收入「回款金额」由收款单汇总并自动冲减应收，不会两套账。',
      sz: 9.2, c: C.ink3
    }]);
    footer(s, page, total);
  }

  function sBudget(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '预算执行', ctx.budgetHead);
    var cw = 2.88, ch = 1.3, gap = 0.26;
    var items = [
      ['预算总额', money(ctx.bgTotalBudget), [{ t: ctx.bgCount + ' 个预算项' }], C.ink2],
      ['实际发生', money(ctx.bgTotalActual), [{ t: '执行率 ' + pct(ctx.bgRate), good: ctx.bgRate <= 1, bad: ctx.bgRate > 1 }], C.green],
      ['超支项', String(ctx.bgOverCount) + ' 项', [{ t: ctx.bgOverCount ? '需说明原因' : '全部在预算内', bad: ctx.bgOverCount > 0, good: !ctx.bgOverCount }], ctx.bgOverCount ? C.red : C.green],
      ['预算结余', money(ctx.bgTotalBudget - ctx.bgTotalActual), [{ t: '可动用额度' }], C.gold]
    ];
    for (var i = 0; i < items.length; i++) {
      card(s, M + i * (cw + gap), 1.2, cw, ch, items[i][0], items[i][1], items[i][2], items[i][3]);
    }
    h2(s, M, 2.78, W - M * 2, '各预算项执行明细', ctx.budgetSub || '执行率超过 100% 标红');
    var rows = [{ head: true, cells: [{ t: '预算项' }, { t: '责任部门' }, { t: '预算金额', algn: 'r' }, { t: '实际发生', algn: 'r' }, { t: '执行率', algn: 'r' }, { t: '状态' }] }];
    for (var j = 0; j < ctx.bgList.length; j++) {
      var b = ctx.bgList[j];
      rows.push({
        cells: [
          { t: b.title, sz: 10 },
          { t: b.owner || '—', sz: 10, c: C.ink3 },
          { t: money(b.budget), sz: 10 },
          { t: money(b.actual), sz: 10 },
          { t: pct(b.rate), sz: 10, b: b.over ? 1 : 0, c: b.over ? C.red : C.ok },
          { t: b.over ? '超支' : '正常', sz: 10, b: b.over ? 1 : 0, c: b.over ? C.red : C.ok }
        ], h: 0.38, fill: b.over ? C.redBg : null
      });
    }
    s.table(M, 3.4, W - M * 2, rows, { cols: [0.28, 0.16, 0.16, 0.16, 0.13, 0.11], sz: 10, rowH: 0.38 });

    var ty = 3.4 + rows.length * 0.383 + 0.24;
    var over = ctx.bgList.filter(function (x) { return x.over; });
    s.text(M, ty, W - M * 2, 0.9, [{
      t: over.length
        ? '关注：' + over.map(function (x) { return x.title + '（' + (x.owner || '') + '）执行率 ' + pct(x.rate) + '，超出 ' + money(x.actual - x.budget); }).join('；') + '。'
        : '本期所有预算项均在额度内执行，整体执行率 ' + pct(ctx.bgRate) + '。',
      sz: 10, c: over.length ? C.red : C.ink2, line: 1.4
    }]);
    footer(s, page, total);
  }

  function sOutlook(d, ctx, page, total) {
    var s = d.addSlide();
    header(s, '风险提示与经营建议', ctx.periodCn);
    var colW = (W - M * 2 - 0.4) / 2;

    h2(s, M, 1.2, colW, '未来 30 天现金预测', '按应收应付到期日与上月工资税金估算');
    var rows = [{ head: true, cells: [{ t: '周' }, { t: '流入', algn: 'r' }, { t: '流出', algn: 'r' }, { t: '期末余额', algn: 'r' }] }];
    for (var i = 0; i < ctx.fcWeeks.length; i++) {
      var w = ctx.fcWeeks[i];
      rows.push({
        cells: [
          { t: '至 ' + w.to, sz: 9.6 },
          { t: wan(w.inflow), sz: 9.6, c: w.inflow > 0 ? C.ok : C.ink3 },
          { t: wan(w.outflow), sz: 9.6, c: w.outflow < 0 ? C.red : C.ink3 },
          { t: wan(w.end), sz: 9.6, b: 1 }
        ], h: 0.33, fill: w.end === ctx.fcMin ? C.soft2 : null
      });
    }
    s.table(M, 1.86, colW, rows, { cols: [0.3, 0.24, 0.24, 0.22], sz: 9.6, rowH: 0.33 });
    var ty = 1.86 + rows.length * 0.333 + 0.14;
    s.text(M, ty, colW, 0.72, [{
      t: '30 天最低现金 ' + money(ctx.fcMin) + '（' + ctx.fcMinDate + '）' + (ctx.fcShort > 0 ? '，存在缺口 ' + money(ctx.fcShort) : '，无资金缺口') + '。',
      sz: 9.8, b: 1, c: ctx.fcShort > 0 ? C.red : C.ok
    }]);

    var x2 = M + colW + 0.4;
    h2(s, x2, 1.2, colW, '经营建议', '按' + (ctx.mode === 'month' ? '本月' : '本期') + '数据自动生成，供股东会参考');
    var ps = [];
    for (var k = 0; k < ctx.advice.length; k++) {
      ps.push({ t: (k + 1) + '. ' + ctx.advice[k], sz: 10.2, c: C.ink, before: 6, line: 1.35 });
    }
    s.rect(x2, 1.86, colW, 3.5, { fill: C.soft, line: '#E6EFEA', lineW: 1, round: 0.04 });
    s.text(x2 + 0.26, 2.04, colW - 0.52, 3.2, ps);

    var by = 5.62;
    s.rect(M, by, W - M * 2, 0.72, { fill: ctx.reconOk ? C.soft2 : C.redBg, round: 0.05 });
    s.text(M + 0.26, by + 0.12, W - M * 2 - 0.5, 0.5, [{
      t: '数据可信度：' + ctx.reconTotal + ' 项勾稽校验' + (ctx.reconOk ? '全部通过' : '有 ' + ctx.reconFailed + ' 项未通过') +
        '；' + (ctx.mode === 'month' ? '本月' : '账期') + ' ' + ctx.records + ' 条业务记录，' + ctx.periodCn + '，报表已' + (ctx.balanced ? '平衡' : '不平衡') + '。',
      sz: 10, b: 1, c: ctx.reconOk ? C.ok : C.red, line: 1.3
    }]);
    footer(s, page, total);
  }

  /* ---------------- 汇总上下文 ----------------
     mode: 'month' | 'quarter' | 'year'。所有期间数都由「逐月相加」得到，
     所以季报 = 3 个月之和、年报 = 12 个月之和，与月度报表能一条条对回去。 */
  function context(month, mode) {
    mode = mode || 'month';
    var P = FB.periodOf(month, mode);
    var PMS = FB.periodMonths(P.from, P.to);
    var lastM = PMS.length ? PMS[PMS.length - 1] : P.to;
    // 期末余额口径取「期间内最后一个真有数据的月份」：
    // 年报选在 8 月导出时，11/12 月还没走完，标「12 月期末」会让人以为年末数已定稿。
    var dataLast = null;
    for (var zi = PMS.length - 1; zi >= 0; zi--) {
      var hit = Object.keys(FB.db.records || {}).some(function (k) {
        return (FB.db.records[k] || []).some(function (r) { return String(r.date || '').slice(0, 7) === PMS[zi]; });
      });
      if (hit) { dataLast = PMS[zi]; break; }
    }
    if (!dataLast) dataLast = lastM;
    var bsM = dataLast;

    var st = FB.incomeStatementRange(P.from, P.to);
    var PR = FB.prevPeriodOf(month, mode);
    var LY = FB.samePeriodLastYear(month, mode);
    var prevSt = FB.incomeStatementRange(PR.from, PR.to);
    var lySt = FB.incomeStatementRange(LY.from, LY.to);

    // 第二列：月度看「本年累计」，季度/年度看「上年同期」——两者都对股东有意义
    var cmpName, cmpSt;
    if (mode === 'month') { var yr = FB.ytdRange(lastM); cmpName = '本年累计'; cmpSt = FB.incomeStatementRange(yr.from, yr.to); }
    else { cmpName = '上年同期'; cmpSt = lySt; }

    var bs = FB.balanceSheet(bsM);
    var cf = FB.cashFlowRange(P.from, P.to);
    var tr = mode === 'month' ? FB.trend('overview', lastM, 6) : FB.trendRange('overview', P.from, P.to);
    var rc = FB.reconcile(bsM);
    var bga = FB.budgetAlertRange(P.from, P.to);
    var fc = FB.cashForecast(bsM, 30);
    var ar = FB.cumulativeOpen('receivable', bsM);
    var ap = FB.cumulativeOpen('payable', bsM);
    // 回款按「本期收入的回款」口径：只统计本期收入单被分摊到的回款额，
    // 不用 incomeCollected（它把以前月份应收的催收款也算进来，年度会超过 100%）
    var collected = 0;
    PMS.forEach(function (m) {
      var irs = FB.monthly('income', m) || [];
      for (var q = 0; q < irs.length; q++) {
        if (irs[q].status === '已作废') continue;
        var cc = FB.collectedOf ? FB.collectedOf(irs[q]) : (irs[q].collected || 0);
        collected += (+cc || 0);
      }
    });
    collected = Math.round(collected * 100) / 100;
    var book = FB.bookInfo();
    var sett = FB.settings();

    // 期间内是否有任何业务
    var anyRec = false;
    PMS.forEach(function (m) {
      if (anyRec) return;
      Object.keys(FB.db.records || {}).forEach(function (k) {
        if (!anyRec && (FB.db.records[k] || []).some(function (r) { return String(r.date || '').slice(0, 7) === m; })) anyRec = true;
      });
    });

    var cmpMap = {};
    for (var i = 0; i < cmpSt.rows.length; i++) cmpMap[cmpSt.rows[i].label] = cmpSt.rows[i].value;

    // 应收前 5 + 逾期（按期间末余额）
    var openAr = FB.openBook('receivable', bsM).slice().sort(function (a, b) { return num(b.openAmt) - num(a.openAmt); });
    var arOverdue = 0, arOver90 = 0, topAr = [];
    for (var j = 0; j < openAr.length; j++) {
      var od = FB.overdueDays ? FB.overdueDays(openAr[j], bsM) : 0;
      if (od > 0) arOverdue += num(openAr[j].openAmt);
      if (od > 90) arOver90 += num(openAr[j].openAmt);
      if (j < 5) topAr.push({ party: openAr[j].party, openAmt: num(openAr[j].openAmt), dueDate: openAr[j].dueDate || '', od: od });
    }

    var bucketDef = [
      { label: '未逾期', test: function (d) { return !(d > 0); } },
      { label: '逾期 1–30 天', test: function (d) { return d > 0 && d <= 30; } },
      { label: '逾期 31–60 天', test: function (d) { return d > 30 && d <= 60; } },
      { label: '逾期 61–90 天', test: function (d) { return d > 60 && d <= 90; } },
      { label: '逾期 90 天以上', test: function (d) { return d > 90; } }
    ];
    var ageBuckets = bucketDef.map(function (b) { return { label: b.label, value: 0 }; });
    for (var ab = 0; ab < openAr.length; ab++) {
      var odb = FB.overdueDays ? FB.overdueDays(openAr[ab], bsM) : 0;
      for (var bt = 0; bt < bucketDef.length; bt++) {
        if (bucketDef[bt].test(odb)) { ageBuckets[bt].value += num(openAr[ab].openAmt); break; }
      }
    }

    var incStruct = FB.structureRange('income', P.from, P.to).items;
    var expStruct = FB.structureRange('expense', P.from, P.to).items;

    var costAll = num(st.cost) + num(st.expense) + num(st.payroll) + num(st.taxSurcharge);
    var assetMap = {};
    for (var a = 0; a < bs.assets.length; a++) assetMap[bs.assets[a].label] = bs.assets[a].value;

    var cash = num(assetMap['货币资金']);
    var cashPrev = 0, hasPrev = false;
    var pIdx = FB.MONTHS.indexOf(PMS.length ? PMS[0] : P.from);
    if (pIdx > 0) { cashPrev = FB.balanceOf('fund', FB.MONTHS[pIdx - 1]); hasPrev = true; }

    var momPct = prevSt.rev ? (st.rev - prevSt.rev) / Math.abs(prevSt.rev) : null;
    var yoyPct = lySt.rev ? (st.rev - lySt.rev) / Math.abs(lySt.rev) : null;
    var hasMom = !!(mode === 'month' || PMS.length) && prevSt.months > 0 && st.months > 0 && prevSt.rev !== 0;
    var hasYoy = lySt.months > 0 && st.months > 0 && lySt.rev !== 0;

    var periodWord = mode === 'month' ? '本月' : (mode === 'quarter' ? '本季' : '本年');
    var spanTxt = P.from + ' ~ ' + P.to;
    var ptShort = periodWord;

    var ctx = {
      mode: mode, P: P,
      company: book.name || sett.bookName || sett.title || '财务工作台',
      periodCn: P.name,
      coverTitle: P.name + (mode === 'month' ? ' 经营月报' : (mode === 'quarter' ? ' 季度经营总结' : ' 年度经营总结')),
      coverSz: mode === 'month' ? 46 : 40,
      revLabel: mode === 'month' ? '营业收入' : '期间营业收入',
      revSub: mode === 'month' ? '本月' : (P.from + ' ~ ' + P.to),
      generatedAt: nowCn(),
      records: book.records, months: book.months,
      rev: st.rev, cost: st.cost, expense: st.expense, payroll: st.payroll, taxSurcharge: st.taxSurcharge,
      sell: num(st.sell), admin: num(st.admin), rd: num(st.rd), fin: num(st.fin),
      grossProfit: st.grossProfit, opProfit: st.opProfit, netProfit: st.netProfit,
      costAll: costAll,
      ytdNetProfit: cmpSt.netProfit, ytdRev: cmpSt.rev, cmpName: cmpName,
      bsM: bsM, cmpRev: cmpSt.rev, cmpNet: cmpSt.netProfit,
      prevRev: prevSt.rev, prevNet: prevSt.netProfit, lyRev: lySt.rev, lyNet: lySt.netProfit,
      isRows: st.rows, ytdMap: cmpMap,
      mom: momPct == null ? 0 : momPct, yoy: yoyPct == null ? 0 : yoyPct,
      momLabel: mode === 'month' ? '环比' : (mode === 'quarter' ? '较上季' : '较上年'),
      yoyLabel: mode === 'month' ? '同比' : '同比',
      momTxt: hasMom && momPct != null ? (momPct >= 0 ? '+' : '') + pct(momPct) : '—',
      yoyTxt: hasYoy && yoyPct != null ? (yoyPct >= 0 ? '+' : '') + pct(yoyPct) : '—',
      noBiz: !anyRec,
      periodWord: periodWord, ptShort: ptShort,
      ptLabel: mode === 'month' ? '本月要点' : (mode === 'quarter' ? '本季要点' : '本年要点'),
      ptSub: mode === 'month' ? '按本月数据自动提炼' : '按期间数据自动提炼',
      opNet: cf.opNet, cfNet: cf.net, cfBegin: cf.begin, cfEnd: cf.end, cfRows: cf.rows,
      cash: cash, cashPrev: hasPrev ? cashPrev : null, cashDelta: 0,
      ar: ar, ap: ap, collected: collected,
      collectRate: st.rev ? collected / st.rev : 0,
      arOverdue: arOverdue, arOver90: arOver90, topAr: topAr, ageBuckets: ageBuckets,
      totalAssets: bs.totalAssets, totalLiab: bs.totalLiab, totalEquity: bs.totalEquity,
      balanced: bs.balanced, paidIn: bs.paidIn, curProfit: bs.curProfit, priorRetained: bs.priorRetained,
      taxPayable: num(bs.taxPayable), capReserve: num(bs.capReserve), surplusReserve: num(bs.surplusReserve),
      fixedNet: num(assetMap['固定资产净值']),
      trend: { labels: tr.labels, income: tr.income, expense: tr.expense },
      trendHead: mode === 'month' ? ctx_periodCn(P) + ' · 近 6 个月' : ctx_periodCn(P),
      trendTitle: mode === 'month' ? '近 6 个月营业收入 / 成本费用' : '本期各月营业收入 / 成本费用',
      trendNote: mode === 'month' ? '' : '（柱为期间内各月，非累计）',
      plSub: mode === 'month' ? '左为本月，右为本年累计' : ('左为' + periodWord + '合计，右为' + cmpName),
      col1: mode === 'month' ? '本月' : (mode === 'quarter' ? '本季' : '本年'),
      balanceHead: (mode === 'month' ? P.name + ' 期末' : bsM + ' 期末（期间内最后一个有数据的月份）'),
      arapHead: (mode === 'month' ? P.name : bsM + ' 期末'),
      budgetHead: (mode === 'month' ? P.name : P.name + ' 累计'),
      budgetSub: mode === 'month' ? '执行率超过 100% 标红' : ('按期间自然月数折预算基数（' + PMS.length + ' 个月），执行率超过 100% 标红'),
      incomeStruct: incStruct, costStruct: expStruct,
      expenseDetail: (expStruct || []).map(function (x) { return x.label + ' ' + wan(x.value); }).slice(0, 4).join(' / '),
      reconOk: rc.ok, reconTotal: rc.total, reconFailed: rc.failed,
      bgList: bga.list, bgTotalBudget: bga.totalBudget, bgTotalActual: bga.totalActual,
      bgRate: bga.rate, bgCount: bga.count, bgOverCount: bga.overCount,
      fcWeeks: fc.weeks, fcMin: fc.minCash, fcMinDate: fc.minDate, fcShort: fc.shortfall,
      advice: [], highlights: []
    };
    // 收入卡的两行副文案：月度给「环比 + 同比」，季度给「较上季 + 同比」，年度只给「较上年」
    var rs = [];
    if (mode === 'year') {
      rs.push({ t: '较上年 ' + ctx.yoyTxt, bad: !ctx.noBiz && ctx.yoy < 0, good: !ctx.noBiz && ctx.yoy >= 0 });
    } else {
      rs.push({ t: (ctx.momLabel || '环比') + ' ' + ctx.momTxt, bad: !ctx.noBiz && ctx.momTxt !== '—' && ctx.mom < 0, good: !ctx.noBiz && ctx.momTxt !== '—' && ctx.mom >= 0 });
      rs.push({ t: (ctx.yoyLabel || '同比') + ' ' + ctx.yoyTxt, bad: !ctx.noBiz && ctx.yoyTxt !== '—' && ctx.yoy < 0, good: !ctx.noBiz && ctx.yoyTxt !== '—' && ctx.yoy >= 0 });
    }
    ctx.revSubs = rs;
    ctx.cashDelta = ctx.cash - (hasPrev ? cashPrev : ctx.cash);

    var npm = ctx.rev ? ctx.netProfit / ctx.rev : 0;
    var ad = [], hl = [];

    if (ctx.noBiz) {
      ad.push(periodWord + '暂无业务发生，报表为 0 属正常；如已实际发生请先在对应模块录入再重新导出。');
      ad.push('期末货币资金 ' + money(ctx.cash) + '，应收 ' + money(ctx.ar) + '、应付 ' + money(ctx.ap) + ' 均按上期结转，资金链未受影响。');
      ad.push(ctx.arOver90 > 0 ? '仍有 90 天以上应收 ' + money(ctx.arOver90) + ' 未收回，建议持续跟进。' : '应收结构健康，无 90 天以上长账龄。');
      ad.push('下期开账后请及时补录业务，避免集中补账影响期间对比。');
      ctx.advice = ad.slice(0, 4);
      hl.push(periodWord + '还没有录业务，各报表为 0，余额按上期结转。');
      hl.push('期末货币资金 ' + wan(ctx.cash) + '，应收 ' + wan(ctx.ar) + '，应付 ' + wan(ctx.ap) + '。');
      hl.push(cmpName + '净利 ' + wan(ctx.ytdNetProfit) + '，累计收入 ' + wan(ctx.ytdRev) + '。');
      hl.push('如本期已实际发生业务，请先在对应模块录入，再重新导出。');
      ctx.highlights = hl;
      ctx.plSub = mode === 'month' ? '左为本月，右为本年累计' : ('左为' + periodWord + '合计，右为' + cmpName);
      return ctx;
    }

    if (npm < 0.03) ad.push(periodWord + '净利率 ' + pct(npm, 2) + '，低于 3% 的健康线。建议逐项复核成本与期间费用，优先压降占比最高的费用科目。');
    else ad.push(periodWord + '净利率 ' + pct(npm, 2) + '，盈利质量尚可。建议在保持毛利率的前提下扩大收入规模。');

    if (ctx.bgOverCount > 0) {
      var ov = ctx.bgList.filter(function (x) { return x.over; }).map(function (x) { return x.title + '（' + (x.owner || '') + '，' + pct(x.rate) + '）'; });
      ad.push('预算执行：' + ov.join('、') + '已超支，请责任部门说明原因并提交调整方案。');
    } else ad.push('预算执行良好，' + ctx.bgCount + ' 个预算项均在额度内，整体执行率 ' + pct(ctx.bgRate) + '。');

    if (ctx.ar > 0) {
      ad.push('应收账款 ' + money(ctx.ar) + '，' + periodWord + '回款 ' + money(ctx.collected) + '（为' + periodWord + '收入的 ' + pct(ctx.collectRate) + '）' +
        (ctx.arOver90 > 0 ? '，其中逾期 90 天以上 ' + money(ctx.arOver90) + '，建议立即启动分级催收；按《小企业会计准则》采直接转销法，坏账于实际发生时计入营业外支出。'
          : '，暂无 90 天以上长账龄，结构健康。'));
    }
    if (ctx.fcShort > 0) ad.push('未来 30 天存在现金缺口 ' + money(ctx.fcShort) + '，建议提前安排回款或授信。');
    else ad.push('未来 30 天现金最低点 ' + money(ctx.fcMin) + '（' + ctx.fcMinDate + '），无缺口，资金链安全。');
    ctx.advice = ad.slice(0, 4);

    var revCmp;
    if (mode === 'year') revCmp = ctx.yoyTxt === '—' ? '，较上年无可比数据' : '，较上年' + (ctx.yoy >= 0 ? '增 ' : '降 ') + pct(Math.abs(ctx.yoy));
    else revCmp = (ctx.momTxt === '—' ? '，' + ctx.momLabel + '无可比数据' : '，' + ctx.momLabel + (ctx.mom >= 0 ? '增 ' : '降 ') + pct(Math.abs(ctx.mom))) +
      (ctx.yoyTxt === '—' ? '' : '，同比' + (ctx.yoy >= 0 ? '增 ' : '降 ') + pct(Math.abs(ctx.yoy)));
    hl.push(periodWord + '收入 ' + wan(ctx.rev) + revCmp + '。');
    hl.push('净利 ' + wan(ctx.netProfit) + '，净利率 ' + pct(npm, 2) + '；' + cmpName + '净利 ' + wan(ctx.ytdNetProfit) + '。');
    hl.push('经营现金流 ' + wan(ctx.opNet) + (ctx.opNet >= 0 ? '（净流入）' : '（净流出）') + '，期末现金 ' + wan(ctx.cash) + '。');
    hl.push(ctx.bgOverCount > 0
      ? ctx.bgOverCount + ' 项预算超支，最高执行率 ' + pct(Math.max.apply(null, ctx.bgList.map(function (x) { return x.rate; }))) + '。'
      : '预算执行正常，整体执行率 ' + pct(ctx.bgRate) + '。');
    ctx.highlights = hl;

    return ctx;
  }
  function ctx_periodCn(P) { return P.name; }

  function cnMonth(month) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
    if (!m) return String(month || '');
    return m[1] + ' 年 ' + (+m[2]) + ' 月';
  }
  function nowCn() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ---------------- 入口 ---------------- */
  function build(month, opt) {
    opt = opt || {};
    var mode = opt.mode || 'month';
    var ctx = context(month, mode);
    var total = opt.pages || 8;
    var d = PPTX.deck({
      title: ctx.periodCn + (mode === 'month' ? ' 经营月报' : (mode === 'quarter' ? ' 季度经营总结' : ' 年度经营总结')),
      author: ctx.company
    });
    sCover(d, ctx);
    sOverview(d, ctx, 2, total);
    sTrend(d, ctx, 3, total);
    sStructure(d, ctx, 4, total);
    sBalance(d, ctx, 5, total);
    sArAp(d, ctx, 6, total);
    sBudget(d, ctx, 7, total);
    sOutlook(d, ctx, 8, total);
    return { deck: d, ctx: ctx, mode: mode };
  }

  function deckName(month, mode) {
    var mm = String(month || '').split('-');
    var y = mm[0], mi = +mm[1] || 1;
    if (mode === 'quarter') return '季度总结_' + y + '年第' + (Math.floor((mi - 1) / 3) + 1) + '季度';
    if (mode === 'year') return '年度总结_' + y + '年';
    return '经营月报_' + y + '年' + mi + '月';
  }

  function save(month, opt) {
    opt = opt || {};
    var r = build(month, opt);
    var name = deckName(month, opt.mode);
    var size = r.deck.save(name);
    return { size: size, name: name, ctx: r.ctx, mode: r.mode };
  }

  return { build: build, save: save, context: context, deckName: deckName };
})();
