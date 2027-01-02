  /* ---------- 初始库 ---------- */
  function freshDB() {
    var db = {
      version: VERSION,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: {
        title: '财务工作台',
        subtitle: '收支 · 应收应付 · 资金 · 预算一体化',
        brand: '单机版 · 演示数据',
        autoSave: true,
        bookName: '',        // 账套名称（初始化时填，显示在侧栏）
        guideSeen: false,    // 是否看过新手教程（决定首页提示条是否还显示）
        nav: {}
      },
      navOrder: MODULES.filter(function (m) { return m.kind !== 'overview'; }).map(function (m) { return m.k; }),
      fields: {},
      dims: {},
      dimOptions: {},
      records: {},
      series: {},
      budgets: {
        annual: { 2025: 7200000, 2026: 8600000 },
        expenseMonthly: 120000
      },
      targets: { income: { 2025: 12000000, 2026: 14400000 } },
      meta: { dataEnd: DATA_END, seeded: true, minCash: 146200, bookDiff: 1200, bookStart: '', demo: true },
      // —— v3 新增 ——
      adjust: [],                      // v218 手工调整凭证（不走业务单据的分录）
      voucherAck: {},                  // v218 已确认的待定笔记 { 'type:id': {at,by} }
      audit: [],                       // 审计日志（最近 500 条）
      templates: [],                   // 常用单据模板 [{id,k,name,fields}]
      materials: [],
    partyTags: {},                    // v42 客户标签 { '华东商贸': { channel:'直营', industry:'零售', region:'华东' } }                   // v31 物料标准表 [{id,name,unit,stdPrice,stdQty}]
      wizard: {},                      // 月结向导打勾状态 { '2026-08': { bank: true } }
      yearClose: {},                   // 年末结转记录 { '2025': {at, netProfit, retainedBefore, retainedAfter} }
      undoStack: [],                   // 撤销栈（最近 8 步，随数据落盘）
      ownerSnaps: {},                  // v36 责任预算留痕 { '2026-08' 或 '2026-07~2026-09': {at, by, list, totals} }
      ownerHeads: {},                  // v39 部门负责人 { '产品中心': '张伟' }
      claimHabits: {},                 // v48 认领习惯 { '经营回款': { party:'华东商贸', kind:'in', count:3, at } }
      closings: {},                    // 已关账月份 { '2025-03': {at, by} }
      archives: [],                    // v92 归档台账 [{year,kind,fp,count,files,bytes,at,by,note}]
      opening: {                       // 期初余额（年初/建账日）
        cash: 1180000, bank: 1180000, receivable: 760000, payable: 412000,
        assetOrig: 5200000, assetDep: 1450000
      },
      reports: {                       // 三大报表的辅助参数
        capitalReserve: 0,             // 资本公积（准则第五十三条四类权益之一）
        surplusReserve: 0,             // 盈余公积
        equity: 3200000,               // 期初实收资本+留存收益（用于资产负债表平衡）
        taxRate: 0.25                  // 所得税率（利润表估算）
      }
    };
    MODULES.forEach(function (m) {
      if (m.kind === 'overview') return;
      db.fields[m.k] = defaultFields(m);
      db.dims[m.k] = (DIMS[m.k] || []).slice();
      db.records[m.k] = [];
    });
    return db;
  }

  var db = null;

  // ---------- Q-1：回款口径统一（收款单为唯一数据源） ----------
  // 1) 有 linkId 的收款单直接落到对应收入单
  // 2) 没有 linkId 的（手工录的、逾期催收的）按「同客户 → 日期最早」FIFO 分摊，单张收入单不超过其金额
  function allocateCollected(d, month) {
    // v177：缓存键与内部筛选都按月份口径走 —— 完整日期不归一的话同一个月会存两份结果，
    // 且 filter 时一条收入/收款单都匹配不上，回款分摊直接算成 0。
    month = monthKey(month);
    // v76 P0-1：按 (d, dataRev, month) memo。
    // 原实现每次 collectedOf/reconcile 都全表 filter income+collect 再逐单 sort，
    // 2 万条下单次 8.6ms、1000 次 8.6s —— 这是全表最大的 O(n²) 热点。
    // 写回 r.collected 只在首算时做；dataRev 由 dropIndex() 递增，任何增删改都会让它失效。
    var C = allocateCollected._cache || (allocateCollected._cache = { d: null, rev: -1, months: {} });
    if (C.d === d && C.rev === dataRev && Object.prototype.hasOwnProperty.call(C.months, month)) return C.months[month];
    var inc = (d.records.income || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === month && r.status !== '已作废';
    });
    var map = {};
    if (inc.length) {
      inc.forEach(function (r) { map[r.id] = 0; });
      var cols = (d.records.collect || []).filter(function (c) {
        return String(c.date || '').slice(0, 7) === month && c.status !== '已作废';
      });
      var rest = [];
      cols.forEach(function (c) {
        var amt = +((c.recovered != null ? c.recovered : c.amount) || 0);
        if (amt <= 0) return;
        if (c.linkId && map[c.linkId] != null) {
          map[c.linkId] = map[c.linkId] + amt;
          return;
        }
        rest.push({ party: c.party, amt: amt });
      });
      rest.forEach(function (c) {
        var left = c.amt;
        inc.filter(function (r) { return r.party === c.party; })
          .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })
          .forEach(function (r) {
            if (left <= 0.005) return;
            var room = (+r.amount || 0) - map[r.id];
            if (room <= 0.005) return;
            var take = Math.min(room, left);
            map[r.id] = map[r.id] + take;
            left = left - take;
          });
      });
      inc.forEach(function (r) {
        r.collected = Math.round(map[r.id] * 100) / 100;
      });
    }
    if (C.d !== d || C.rev !== dataRev) { C.d = d; C.rev = dataRev; C.months = {}; }
    C.months[month] = map;
    return map;
  }

  function syncCollected(month) {
    /* v262：allocateCollected 的缓存按 dataRev 失效，而撤销/回滚改完记录后还没 save（dropIndex 没跑、
       dataRev 没变）—— 于是这里命中缓存、直接返回改之前的 map，r.collected 一行都不回写。
       实测：fuzz seed=20 第 28 步 undo（撤销 addCollectNoFlow）后 income.collected 停在 2059.12，
       勾稽第 13 项「回款口径」报差（应=2059.12 实=0）。清掉当月缓存让 allocate 重算并回写。 */
    var C = allocateCollected._cache;
    if (C && Object.prototype.hasOwnProperty.call(C.months, month)) delete C.months[month];
    allocateCollected(db, month);
    return true;
  }
  /* v78：批量写入的回款重算。
     addRecord 在 opt.batch 下不再逐条 syncCollected（每条都全表 filter 当月收入+收款单，
     400 行导入 = 400 次全表扫）。改由调用方在批次收尾调一次这里。
     只对「真的有收入或收款单」的月份算，其余月份不受影响；
     allocate 是数据的纯函数，所以「逐条算到最后一条」与「收尾一次算」结果完全相同。 */
  function syncCollectedAll(months) {
    var list = months || _batchCollectedMonths;
    Object.keys(list || {}).forEach(function (m) { allocateCollected(db, m); });
    if (!months) _batchCollectedMonths = {};
    return true;
  }
  /* 显式全量重算：把全库每个「有收入或收款单」的月份都算一遍。
     注意这不是批量写入的收尾动作 —— 那会把手填回款（没有对应收款单）一起归零。
     只在排查口径、修复数据后手动调用。 */
  function syncCollectedEveryMonth() {
    var months = {};
    ['income', 'collect'].forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (mk) months[mk] = 1;
      });
    });
    return syncCollectedAll(months);
  }
  /* 批量写入期间「哪些月份的收入/收款单动过」。只在 opt.batch 下累积，afterBatch 收尾时消费。
     必须按月份精确重算，不能全库扫：手填的 collected（没有对应收款单）一旦被重算就会被归零，
     那会让本来就合规的老账忽然对不上。 */
  var _batchCollectedMonths = {};
  /* v78：批量写入的统一收尾。
     addRecord 在 opt.batch 下跳过 rebuildMonths()/save() 以及各模块的逐条重算，
     由调用方在批次末尾调一次这里 —— 保证与「逐条写入」的最终状态完全一致。
     顺序有讲究：先重算回款/余额/资金（都基于本次新数据），最后重建月份索引再落盘。 */
  function afterBatch(opt) {
    // 顺序不能反：rebuildMonths() 会按实际数据改写 MONTH_START/MONTH_END，
    // 而两个余额重建都按这两个边界起算 —— 先重建序列会把新月份落到边界之外，
    // 结果是余额序列只有原来的那几个月（实测 2026-08 导入后余额仍是 0）。
    rebuildMonths();
    syncCollectedAll();
    rebuildRecvPaySeries();
    rebaseCashSeries();
    if (!(opt && opt.noSave)) save(true);
    return true;
  }

  // 当月「回款到账」：读收款单，不读收入单上那个可被手工改坏的字段
  // v66：回款口径统一。原来这里只认「收款单」的 recovered，而同一张卡片下面的小字
  // 「实收登记 N 笔」读的是收入单的 actualIn —— 一个 ¥0、一个 ¥100,000，同框打脸。
  // 现在：有收款单就按收款单算；一张收款单都没有时退回「按收入单的实收登记」算。
  function incomeCollected(month) {
    var rows = liveRows('collect', month);
    var byCollect = round2(sum(rows, function (r) { return (r.recovered != null ? r.recovered : r.amount); }));
    if (byCollect > 0.005) return byCollect;
    var incRows = liveRows('income', month);
    return round2(sum(incRows, function (r) { return +r.actualIn || 0; }));
  }
  // 回款数字的来源，供界面标注口径（避免用户拿两个不同口径的数互相比）
  function collectedBasis(month) {
    var rows = liveRows('collect', month);
    var byCollect = round2(sum(rows, function (r) { return (r.recovered != null ? r.recovered : r.amount); }));
    var incRows = liveRows('income', month);
    var byActual = round2(sum(incRows, function (r) { return +r.actualIn || 0; }));
    var nActual = incRows.filter(function (r) { return (+r.actualIn || 0) > 0.005; }).length;
    return {
      byCollect: byCollect, byActual: byActual, nActual: nActual,
      basis: byCollect > 0.005 ? 'collect' : (byActual > 0.005 ? 'actualIn' : 'none')
    };
  }

  // 收入单上显示的「回款金额」= 分配结果（供表格/表单只读展示）
  function collectedOf(record) {
    if (!record || !record.id) return 0;
    var mk = String(record.date || '').slice(0, 7);
    var map = allocateCollected(db, mk);
    return map[record.id] != null ? map[record.id] : (+record.collected || 0);
  }

  function seedInto(d) {
    /* ===== v251：演示账套重建为自洽的复式账 =====
       v250 起凭证层是唯一账本（09f vlActive 恒真），演示账套不再例外走单式。
       不能再照旧用 generateMonth 随机拼单式记录：那样期初 76 万应收没有一张单、
       收款与收入各记一份、税单与应交税费各自为政，凭证勾稽一项都过不了。
       现在改成：收入 ↔ 应收 ↔ 收款单 ↔ 实收流水 一套；成本 ↔ 应付 ↔ 付款流水 一套；
       费用 ↔ 实付流水；工资 ↔ 发放流水；资产购置 ↔ 付款流水；税计提 ↔ 次月上缴流水。
       期初只留「本来就有凭证的」现金/固定资产/实收资本，往来期初清零，
       应收、应付、应交税费、货币资金的月末余额全部由单据自己滚出来。 */
    var VOUCHER_MODS = { income: 1, receivable: 1, collect: 1, payable: 1, expense: 1, fund: 1, cost: 1, payroll: 1, tax: 1, asset: 1 };
    var CUST = ['华东商贸', '新锐科技', '恒信商贸', '城市服务', '智运集团', '智造集团'];
    var SDIM = ['产品销售', '加工服务', '项目服务', '其他业务'];
    var SRATE = { '产品销售': 0.13, '加工服务': 0.13, '项目服务': 0.06, '其他业务': 0.06 };
    var SEASON = [0.94, 0.90, 1.00, 1.01, 1.00, 1.02, 1.02, 1.01, 1.00, 1.02, 1.01, 1.02];
    var SPOOL = [
      { name: '直接材料', party: '优采供应链', dept: '生产中心', rate: 0.13, share: 0.58, title: '原材料采购', unit: 4200 },
      { name: '直接人工', party: '恒泰劳务', dept: '生产中心', rate: 0.06, share: 0.18, title: '外协人工', unit: 85 },
      { name: '制造费用', party: '科创建工', dept: '生产中心', rate: 0.06, share: 0.15, title: '设备维保', unit: 120 },
      { name: '共享成本', party: '恒达服务', dept: '运营中心', rate: 0.06, share: 0.09, title: '共享服务', unit: 80 }
    ];
    var ETYPE = [
      { bi: '销售费用', dim: '差旅费', dept: '市场中心', party: '速达商旅', share: 0.30, day: 6, who: '李文涛' },
      { bi: '销售费用', dim: '业务招待费', dept: '市场中心', party: '悦程会务', share: 0.16, day: 9, who: '张明' },
      { bi: '管理费用', dim: '办公费', dept: '职能中心', party: '城运物流', share: 0.20, day: 12, who: '王倩' },
      { bi: '管理费用', dim: '交通通讯费', dept: '职能中心', party: '云讯通信', share: 0.12, day: 15, who: '陈蓉' },
      { bi: '研发费用', dim: '其他', dept: '产品中心', party: '创新材料', share: 0.22, day: 18, who: '刘洋' }
    ];
    var DEPTS = [
      { name: '市场中心', share: 0.24, head: 28 },
      { name: '产品中心', share: 0.35, head: 42 },
      { name: '运营中心', share: 0.27, head: 36 },
      { name: '职能中心', share: 0.14, head: 20 }
    ];
    var ASSETS = [
      { month: '2025-03', day: 12, name: '数控车床', cat: '机器设备', orig: 240000, life: 10, bi: '制造费用', party: '科创建工' },
      { month: '2025-09', day: 18, name: '办公电脑', cat: '电子设备', orig: 60000, life: 5, bi: '管理费用', party: '新锐科技' },
      { month: '2026-02', day: 9, name: '厢式货车', cat: '运输工具', orig: 180000, life: 8, bi: '管理费用', party: '迅捷物流' }
    ];
    var MATS = [
      { name: '镀锌钢板', unit: '吨', stdPrice: 4200 },
      { name: '铝型材', unit: '吨', stdPrice: 8600 },
      { name: '注塑粒子', unit: '吨', stdPrice: 9800 },
      { name: '包装纸箱', unit: '个', stdPrice: 3.6 }
    ];
    var BASE_MI = mIdx('2025-01');

    function put(k, r) { (d.records[k] = d.records[k] || []).push(r); }

    function buildVoucherMonth(month, prevTax) {
      var mi = mIdx(month) - BASE_MI;
      var rnd = rng(hash('v251:' + month));

      /* ---------- 1) 收入：4 笔，含税记应收（linkedDoc），当月收回 80%，余下 20% 次月收回 ---------- */
      var rev = round100((980000 + mi * 13500) * SEASON[mMonth(month) - 1] * (0.96 + rnd() * 0.08));
      var w = [0.36, 0.28, 0.21, 0.15].map(function (x) { return x * (0.9 + rnd() * 0.2); });
      var wsum = w.reduce(function (a, b) { return a + b; }, 0);
      var revAcc = 0, vatOut = 0;
      for (var j = 0; j < 4; j++) {
        var share = w[j] / wsum;
        var amt = (j === 3) ? round2(rev - revAcc) : round100(rev * share);
        revAcc = round2(revAcc + amt);
        var cust = CUST[(mi * 2 + j) % CUST.length];
        var dim = SDIM[(mi + j) % SDIM.length];
        var day = 4 + j * 4;
        var incId = 'inc-' + month + '-' + j;
        var arId = 'ar-' + month + '-' + j;
        var vat = round2(amt * (SRATE[dim] || 0.13));
        var gross = round2(amt + vat);
        vatOut = round2(vatOut + vat);
        put('income', {
          id: incId, date: month + '-' + pad2(day), title: dim, party: cust, dim: dim,
          amount: amt, taxAmt: vat, status: '已完成', invoiced: amt, collected: 0,
          contract: 'HT-' + month.replace('-', '') + '-' + pad2(j + 1), linkedDoc: arId,
          owner: '市场中心'
        });
        var ar = {
          id: arId, date: month + '-' + pad2(day + 2), title: cust + ' / ' + dim + '款', party: cust, dim: dim,
          amount: gross, taxAmt: vat, netAmount: amt, openAmt: gross, status: '处理中',
          customer: cust, dueDate: month + '-' + pad2(Math.min(28, day + 14)), ageDays: 6 + j * 4,
          settledBy: []
        };
        /* 回款节奏：正常客户当月收回 80%、余款次月收清；
           城市服务 / 智运集团 是两家慢客户，当月只收一半 / 三成，余款拖到 3 / 4 个月后才回（账龄结构才不是一片 0 天） */
        var SP2 = { '城市服务': { same: 0.5, lag: 3 }, '智运集团': { same: 0.3, lag: 4 } };
        var sp2 = SP2[cust] || null;
        var r1 = sp2 ? round2(gross * sp2.same * (0.96 + rnd() * 0.06)) : round2(gross * (0.78 + rnd() * 0.06));
        if (r1 > 0.005) {
          var c1 = {
            id: 'col-' + month + '-' + j, date: month + '-' + pad2(19 + j), title: cust + ' / ' + dim + '回款',
            party: cust, dim: dim, amount: r1, recovered: r1, status: '已完成', src: 'statement',
            round: '第1轮', ageDays: 8 + j * 3, promiseDate: month + '-' + pad2(20 + j)
          };
          put('collect', c1);
          put('fund', {
            id: 'fv-' + month + '-' + j, date: c1.date, title: '实收 · ' + cust + ' ' + dim + '回款', party: cust,
            dim: '流入', direction: '流入', amount: r1, status: '已完成', account: '基本户', src: 'statement'
          });
          ar.settledBy.push({ collect: c1.id, at: month, amt: r1 });
        }
        /* 余款：正常客户次月收，慢客户 3 / 4 个月后收（超出演示期末的就不补，留在账上挂账龄） */
        var lag = sp2 ? sp2.lag : 1;
        var nm = mShift(month, lag);
        if (nm <= DATA_END) {
          var rest = round2(gross - r1);
          if (rest > 0.005) {
            var hid = sp2 ? ('col-' + nm + '-L-' + month + '-' + j) : ('col-' + nm + '-' + (20 + j));
            var fid = sp2 ? ('fv-' + nm + '-L-' + month + '-' + j) : ('fv-' + nm + '-' + (20 + j));
            var c2 = {
              id: hid, date: nm + '-' + pad2(8 + j), title: cust + ' / ' + dim + '回款（余款）',
              party: cust, dim: dim, amount: rest, recovered: rest, status: '已完成', src: 'statement',
              round: '第2轮', ageDays: 30 * lag + j * 4, promiseDate: month + '-' + pad2(26)
            };
            put('collect', c2);
            put('fund', {
              id: fid, date: c2.date, title: '实收 · ' + cust + ' ' + dim + '回款', party: cust,
              dim: '流入', direction: '流入', amount: rest, status: '已完成', account: '基本户', src: 'statement'
            });
            ar.settledBy.push({ collect: c2.id, at: nm, amt: rest });
          }
        }
        ar.openAmt = round2(gross - (ar.settledBy[0] ? ar.settledBy[0].amt : 0));
        ar.status = ar.openAmt > 0.005 ? '处理中' : '已完成';
        put('receivable', ar);
      }

      /* ---------- 2) 成本：4 个成本池，每个池同月同额配一张应付，次月付清（走流水认领） ---------- */
      var costTotal = round100(rev * 0.34 * (0.98 + rnd() * 0.04));
      var cAcc = 0, vatIn = 0;
      for (var k = 0; k < SPOOL.length; k++) {
        var sp = SPOOL[k];
        var net = (k === SPOOL.length - 1) ? round2(costTotal - cAcc) : round100(costTotal * sp.share);
        cAcc = round2(cAcc + net);
        var cd = 3 + k * 2;
        var cid = 'cst-' + month + '-' + k;
        var pid = 'pay-' + month + '-' + k;
        var pvat = round2(net * sp.rate);
        var grossP = round2(net + pvat);
        vatIn = round2(vatIn + pvat);
        /* 直接材料按月轮一种主料（物料标准表里的 4 种），标题带物料名 → 成本按物料能归到「镀锌钢板」等组 */
        var cMat = (k === 0) ? MATS[(mi + 1) % MATS.length] : null;
        var cQty = Math.max(1, Math.round(net / (cMat ? cMat.stdPrice * 1.04 : sp.unit) * 100) / 100);
        put('cost', {
          id: cid, date: month + '-' + pad2(cd), title: sp.title + ' · ' + (cMat ? cMat.name : sp.name), party: sp.party, dim: sp.name,
          owner: sp.dept, amount: net, status: '已完成', pool: sp.name, allocated: net,
          qty: cQty, stdQty: cMat ? Math.round(cQty * 0.97 * 100) / 100 : 0, stdPrice: cMat ? cMat.stdPrice : 0
        });
        var payr = {
          id: pid, date: month + '-' + pad2(cd + 1), title: sp.party + ' · ' + sp.name + '款', party: sp.party,
          dim: '采购货款', amount: grossP, taxAmt: pvat, netAmount: net, openAmt: grossP, status: '处理中',
          supplier: sp.party, dueDate: month + '-' + pad2(Math.min(28, cd + 20)), settledBy: []
        };
        /* 付款节奏：材料/人工次月付清，制造费用 2 个月、共享服务 3 个月后付（留出应付账龄） */
        var PLAG = [1, 1, 2, 3];
        var pm = mShift(month, PLAG[k] || 1);
        if (pm <= DATA_END) {
          var paidId = 'fpay-' + month + '-' + k;
          put('fund', {
            id: paidId, date: pm + '-' + pad2(8 + k * 2), title: '付款 · ' + sp.party, party: sp.party,
            dim: '流出', direction: '流出', amount: grossP, status: '已完成', account: '基本户'
          });
          payr.settledBy.push({ fund: paidId, at: pm, amt: grossP });
          payr.openAmt = 0;
          payr.status = '已完成';
        }
        put('payable', payr);
      }

      /* ---------- 3) 期间费用：5 笔，当月实付（source:'expense' 直接对应单据） ---------- */
      var expTotal = round100(rev * 0.062 * (0.97 + rnd() * 0.06));
      var eAcc = 0;
      for (var e = 0; e < ETYPE.length; e++) {
        var et = ETYPE[e];
        var amtE = (e === ETYPE.length - 1) ? round2(expTotal - eAcc) : round100(expTotal * et.share);
        eAcc = round2(eAcc + amtE);
        var eid = 'exp-' + month + '-' + e;
        put('expense', {
          id: eid, date: month + '-' + pad2(et.day), title: et.dim + ' · ' + et.dept, party: et.party, dim: et.dim,
          owner: et.dept, amount: amtE, status: '已完成', applicant: et.who, budgetItem: et.bi, actualOut: amtE, invoiceNo: e + 1
        });
        put('fund', {
          id: 'fex-' + month + '-' + e, date: month + '-' + pad2(et.day), title: '实付 · ' + et.dim + ' · ' + et.dept,
          party: et.party, dim: '流出', direction: '流出', amount: amtE, status: '已完成', account: '基本户',
          source: 'expense', sourceId: eid
        });
      }

      /* ---------- 4) 工资：4 个部门，当月计提当月发放（source:'payroll'） ---------- */
      var payTotal = round100(rev * 0.40 * (0.97 + rnd() * 0.06));
      var pAcc = 0;
      for (var q = 0; q < DEPTS.length; q++) {
        var dp = DEPTS[q];
        var amtP = (q === DEPTS.length - 1) ? round2(payTotal - pAcc) : round100(payTotal * dp.share);
        pAcc = round2(pAcc + amtP);
        var pyid = 'payr-' + month + '-' + q;
        put('payroll', {
          id: pyid, date: month + '-05', title: dp.name + '薪资', party: dp.name, dim: dp.name, amount: amtP,
          status: '已完成', headcount: dp.head, paidAmt: amtP
        });
        put('fund', {
          id: 'fpy-' + month + '-' + q, date: month + '-05', title: '工资发放 · ' + dp.name + '薪资', party: dp.name,
          dim: '流出', direction: '流出', amount: amtP, status: '已完成', account: '基本户',
          source: 'payroll', sourceId: pyid
        });
      }

      /* ---------- 5) 固定资产：购置（配同额付款流水）+ 次月起按月折旧 ---------- */
      var depTotal = 0;
      for (var a = 0; a < ASSETS.length; a++) {
        var as = ASSETS[a];
        var aid = 'ast-' + as.month + '-' + a;
        if (as.month === month) {
          put('asset', {
            id: aid, date: month + '-' + pad2(as.day), title: '购置' + as.name, party: as.party, dim: as.cat,
            amount: as.orig, status: '已完成', category: as.cat, assetName: as.name, original: as.orig, dep: 0,
            life: as.life, assetState: '正常', budgetItem: as.bi
          });
          put('fund', {
            id: 'fast-' + month + '-' + a, date: month + '-' + pad2(as.day), title: '购置 · ' + as.name, party: as.party,
            dim: '流出', direction: '流出', amount: as.orig, status: '已完成', account: '基本户'
          });
        }
        if (monthAbs(month) > monthAbs(as.month)) {
          var depAmt = round2(as.orig * (1 - residualRate()) / (as.life * 12));
          if (depAmt > 0.005) {
            depTotal = round2(depTotal + depAmt);
            put('asset', {
              id: 'dep-' + month + '-' + a, date: month + '-28', title: '折旧 · ' + as.name,
              category: as.cat, dep: depAmt, source: 'depreciation', assetId: aid, depMonth: month,
              status: '已完成', budgetItem: as.bi
            });
          }
        }
      }

      /* ---------- 6) 税费：计提（当月）+ 次月上缴（配缴税流水） ---------- */
      /* v263：演示账套的增值税也按纳税身份算（默认一般纳税人，与现有定版数字一致；
       显式设成小规模时，发票税额就是应纳税额、进项不抵）。 */
      var _tm263 = (d.settings && d.settings.taxpayer) || 'general';
      var vatDue = _tm263 === 'small' ? round2(Math.max(0, vatOut)) : round2(Math.max(0, vatOut - vatIn));
      var sur = round2(vatDue * 0.12);
      var stamp = round2(rev * 0.0003);
      var preTax = round2(rev - costTotal - expTotal - payTotal - depTotal - sur - stamp);
      var cit = round2(Math.max(0, preTax * 0.25));
      put('tax', {
        id: 'tax-' + month + '-0', date: month + '-15', title: '增值税申报', party: '税务局', dim: '增值税',
        amount: vatDue, taxAmt: vatDue, taxType: '增值税', taxRate: 0.13, status: '已完成', src: 'statement'
      });
      put('tax', {
        id: 'tax-' + month + '-1', date: month + '-15', title: '附加税费计提', party: '税务局', dim: '附加税费',
        amount: sur, taxAmt: sur, taxType: '附加税费', taxRate: 0.12, status: '已完成'
      });
      put('tax', {
        id: 'tax-' + month + '-2', date: month + '-15', title: '印花税计提', party: '税务局', dim: '印花税',
        amount: stamp, taxAmt: stamp, taxType: '印花税', taxRate: 0.0003, status: '已完成'
      });
      put('tax', {
        id: 'tax-' + month + '-3', date: month + '-28', title: '企业所得税计提', party: '税务局', dim: '企业所得税',
        amount: cit, taxAmt: cit, taxType: '企业所得税', taxRate: 0.25, status: '已完成'
      });
      if (prevTax) {
        var ups = [
          { tax: '增值税', amt: prevTax.vat, day: 12 },
          { tax: '附加税费', amt: prevTax.sur, day: 12 },
          { tax: '印花税', amt: prevTax.stamp, day: 12 },
          { tax: '企业所得税', amt: prevTax.cit, day: 20 }
        ];
        for (var u = 0; u < ups.length; u++) {
          if (!(ups[u].amt > 0.005)) continue;
          var upid = 'taxup-' + month + '-' + u;
          put('tax', {
            id: upid, date: month + '-' + pad2(ups[u].day), title: '上缴' + ups[u].tax, party: '税务局',
            dim: ups[u].tax, amount: ups[u].amt, taxAmt: ups[u].amt, taxType: ups[u].tax, isRemit: '上缴', status: '已完成'
          });
          put('fund', {
            id: 'ftax-' + month + '-' + u, date: month + '-' + pad2(ups[u].day), title: '缴税 · ' + ups[u].tax,
            party: '税务局', dim: '流出', direction: '流出', amount: ups[u].amt, status: '已完成',
            account: '基本户', source: 'tax', sourceId: upid
          });
        }
      }
      return { vat: vatDue, sur: sur, stamp: stamp, cit: cit };
    }

    /* 逐月造数：凭证模块走 buildVoucherMonth，其余（预算/预测/发票/核验/对账）仍用 generateMonth */
    var prevTax = null;
    MONTHS.forEach(function (month) {
      if (mIdx(month) > mIdx(DATA_END)) return;
      Object.keys(SEED).forEach(function (mk) {
        if (VOUCHER_MODS[mk]) return;
        if (month === DATA_END && AUG[mk]) {
          AUG[mk].forEach(function (r, i) {
            put(mk, Object.assign({ id: mk + '-' + month + '-' + i }, r));
          });
        } else {
          generateMonth(mk, month).forEach(function (r) { put(mk, r); });
        }
      });
      prevTax = buildVoucherMonth(month, prevTax);
    });

    /* 期初：往来清零（不再有「没有单据的 76 万应收 / 41.2 万应付」），只留真金白银与实收资本 */
    d.opening.receivable = 0;
    d.opening.payable = 0;
    d.opening.cash = 1180000;
    d.opening.bank = 1180000;

    /* 派生镜像：未收余额 / 收款单分摊 / 流水认领 / 实收实付 / 核销关系，全部按链接重算一遍 */
    try { refreshOpenAmts(d); } catch (e) { }
    try { refreshAppliedMirrors(d); } catch (e) { }
    try { refreshClaims(d); } catch (e) { }
    try { refreshActualMirrors(d); } catch (e) { }
    var datMonths = MONTHS.slice(0, MONTHS.indexOf(DATA_END) + 1);
    datMonths.forEach(function (month) { allocateCollected(d, month); });
    try { settlesRebuild(d); } catch (e) { }
    try { settleHeal(d); } catch (e) { }

    /* 余额序列（应收/应付来自未结清单据、资金来自期初 + 逐月净流量） */
    var ser = computeRecvPaySeries(d);
    d.series.receivable = ser.recv;
    d.series.payable = ser.pay;
    var cash = computeCashSeries(d);
    d.series.fund = cash;
    d.series.bank = Object.assign({}, cash);

    d.reconcileStamp = { builtAt: new Date().toISOString(), months: datMonths.length };
    var recN = 0;
    Object.keys(d.records).forEach(function (k) { recN += (d.records[k] || []).length; });
    d.audit = [{
      t: new Date().toISOString(), action: 'seed', mod: '', id: '', title: '',
      note: '载入演示账套 ' + datMonths[0] + ' ～ ' + datMonths[datMonths.length - 1] + '，共 ' + recN + ' 条记录'
    }];

    /* 单位标准成本：标准 ≈ 实际 × 0.94~1.12 的确定性抖动，开箱能看到有利/不利差异 */
    (function seedStdCost() {
      (d.records.cost || []).forEach(function (r) {
        if (+r.stdUnit > 0) return;
        if (+r.stdPrice > 0 && +r.stdQty > 0) return;
        var q = +r.qty || 0, amt = +r.amount || 0;
        if (!q || !amt) return;
        var f = 0.94 + rng(hash('std' + r.id))() * 0.18;
        r.stdUnit = Math.round(amt / q * f * 100) / 100;
      });
    })();
    (function seedMaterials() {
      if (Array.isArray(d.materials) && d.materials.length) return;
      d.materials = [
        { id: 'mat-demo-1', name: '镀锌钢板', unit: '吨', stdPrice: 4200, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-2', name: '铝型材', unit: '吨', stdPrice: 8600, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-3', name: '注塑粒子', unit: '吨', stdPrice: 9800, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-4', name: '包装纸箱', unit: '个', stdPrice: 3.6, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-5', name: '外协加工', unit: '小时', stdPrice: 85, stdQty: 0, taxRate: '6%' }
      ];
    })();

    return d;
  }
