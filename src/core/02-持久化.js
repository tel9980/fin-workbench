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
    // 先生成所有月份记录
    MONTHS.forEach(function (month) {
      var hasData = mIdx(month) <= mIdx(DATA_END);
      Object.keys(SEED).forEach(function (mk) {
        if (!hasData) return;
        if (month === DATA_END && AUG[mk]) {
          d.records[mk] = d.records[mk].concat(AUG[mk].map(function (r, i) {
            return Object.assign({ id: mk + '-' + month + '-' + i }, r);
          }));
        } else {
          d.records[mk] = d.records[mk].concat(generateMonth(mk, month));
        }
      });
    });

    // —— 演示数据的成本结构对齐 ——
    // 之前每个月的人工/成本/税金都是各自独立随机生成的，与当月收入不挂钩：
    // 薪酬按固定人数算（每月 50 万上下），收入却在 64~97 万之间浮动，
    // 结果 24 个月里 23 个月亏损，只有 8 月（截图那个月）是赚的。
    // 一做「本年累计」就露馅，年度报表也是个大负数。
    // 现在改成：以当月薪酬为锚（人均产值恒定），反推当月收入，
    // 再把成本/期间费用/税金及附加按 8 月的结构比例重算 —— 8 月的数字一位不动。
    (function alignStructure() {
      var RATIO = { cost: 0.3401, expense: 0.0689, tax: 0.1485, payroll: 0.4198 };
      var COUPLED = ['allocated', 'taxAmt', 'paid', 'paidAmt', 'collected', 'invoiced', 'openAmt', 'recovered', 'verified', 'deductible'];
      function rowsOf(d, mk, month) {
        return (d.records[mk] || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
      }
      function scaleTo(rows, target) {
        var cur = 0;
        rows.forEach(function (r) { cur += +r.amount || 0; });
        if (cur <= 0 || target <= 0) return;
        var k = target / cur, acc = 0;
        rows.forEach(function (r, i) {
          var nv = (i === rows.length - 1) ? Math.max(0, target - acc) : Math.round((+r.amount || 0) * k / 100) * 100;
          acc += nv;
          COUPLED.forEach(function (f) {
            if (typeof r[f] !== 'number') return;
            r[f] = Math.round(r[f] * k / 100) * 100;
          });
          r.amount = nv;
        });
      }
      MONTHS.forEach(function (month) {
        if (mIdx(month) > mIdx(DATA_END) || month === DATA_END) return;   // 8 月是定版数据，不动
        var pay = rowsOf(d, 'payroll', month);
        var paySum = 0;
        pay.forEach(function (r) { paySum += +r.amount || 0; });
        if (paySum <= 0) return;
        var jitter = 0.98 + rng(hash('align' + month))() * 0.04;
        var revTarget = Math.round(paySum / RATIO.payroll * jitter / 100) * 100;
        var inc = rowsOf(d, 'income', month);
        if (!inc.length) return;
        var incNow = 0;
        inc.forEach(function (r) { incNow += +r.amount || 0; });
        var kRev = incNow > 0 ? revTarget / incNow : 1;
        scaleTo(inc, revTarget);
        // 收款单跟着收入同比例放大，回款率不变（否则收入涨了、回款没涨，回款率凭空掉一半）
        scaleTo(rowsOf(d, 'collect', month), Math.round(revTarget * 0.62 / 100) * 100 * (incNow > 0 ? 1 : 1));
        scaleTo(rowsOf(d, 'cost', month), Math.round(revTarget * RATIO.cost / 100) * 100);
        scaleTo(rowsOf(d, 'expense', month), Math.round(revTarget * RATIO.expense / 100) * 100);
        scaleTo(rowsOf(d, 'tax', month), Math.round(revTarget * RATIO.tax / 100) * 100);
        void kRev;
      });
    })();

    // —— 演示数据的损益比例校准 ——
    // 8 月是「定版」月份（数字来自交付截图），其余月份原先按固定人数算薪酬、
    // 按固定额度算税金，而收入随季节浮动，结果 12 个月里有 11 个月是亏损的，
    // 一打开「本年累计」就像在报错。这里按 8 月的成本结构重算其余月份的
    // 成本 / 费用 / 薪酬 / 税金及附加（各自 ±3% 抖动，保留月度差异），
    // 8 月一个数字都不动。
    (function calibrate() {
      var RATIO = { cost: 0.3401, expense: 0.0689, payroll: 0.4198, tax: 0.1485 };
      MONTHS.forEach(function (month) {
        if (month === DATA_END) return;                    // 定版月份原样保留
        var rev = 0;
        (d.records.income || []).forEach(function (r) {
          if (String(r.date || '').slice(0, 7) === month) rev += +r.amount || 0;
        });
        if (rev <= 0) return;
        Object.keys(RATIO).forEach(function (k) {
          var rows = (d.records[k] || []).filter(function (r) {
            return String(r.date || '').slice(0, 7) === month;
          });
          if (!rows.length) return;
          var cur = rows.reduce(function (a, r) { return a + (+r.amount || 0); }, 0);
          if (cur <= 0) return;
          var jit = 0.97 + rng(hash('cal' + k + month))() * 0.06;
          var target = Math.round(rev * RATIO[k] * jit);
          var factor = target / cur, acc = 0;
          rows.forEach(function (r, i) {
            var v = (i === rows.length - 1) ? Math.max(0, target - acc) : Math.round((+r.amount || 0) * factor);
            r.amount = v; acc += v;
            // 派生字段同步，否则明细表会出现「金额 5 万、已缴 8 万」这种自相矛盾
            if (k === 'tax' && r.taxAmt != null) { r.taxAmt = v; r.paid = v; }
            if (k === 'cost' && r.allocated != null) r.allocated = Math.round(v * 0.667);
          });
        });
      });
    })();

    // Q-1 口径统一：收款单（collect）是唯一回款数据源。
    // 凡是收入单上已有「回款金额」，就生成一张对应的收款单；随后再把分配结果写回收入单的 collected，
    // 这样「收入·回款到账」和「催收·已催回」永远读的是同一份数据。
    d.records.income.forEach(function (r) {
      var amt = +r.collected || 0;
      if (amt <= 0.005) return;
      if (d.records.collect.some(function (c) { return c.linkId === r.id; })) return;
      d.records.collect.push({
        id: 'collect-link-' + r.id,
        date: r.date,
        title: r.title + ' · 回款',
        party: r.party,
        dim: r.dim,
        amount: amt,
        recovered: amt,
        status: '已完成',
        round: '第1轮',
        linkId: r.id,
        fromIncome: true
      });
    });
    (function syncSeedCollected() {
      var seen = {};
      d.records.income.forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (!seen[mk]) { seen[mk] = true; }
      });
      Object.keys(seen).forEach(function (mk) { allocateCollected(d, mk); });
    })();

    // 演示账套按「账期约 30 天」把上月及更早的应收/应付结清：
    // 应收用当月收款单冲销（写 settledBy，单据追溯里能看到是哪张收款单冲的），
    // 应付直接置为按账期付清。当月的单据保持未结，所以 2026-08 的应收余额仍是 842,600、
    // 应付仍是 465,800，而更早月份的余额也不会越滚越大。
    (function seedSettleDocs() {
      var cBy = {};
      (d.records.collect || []).forEach(function (c) {
        var mk = String(c.date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(mk)) return;
        (cBy[mk] = cBy[mk] || []).push(c);
      });
      Object.keys(cBy).sort().forEach(function (mk) {
        var left = cBy[mk].reduce(function (a, c) { return a + (+(c.recovered != null ? c.recovered : c.amount) || 0); }, 0);
        if (left <= 0.005) return;
        var pool = (d.records.receivable || []).filter(function (r) {
          return r.status !== '已作废' && (+r.openAmt || 0) > 0.005 && String(r.date || '').slice(0, 7) < mk;
        }).sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
        pool.forEach(function (r) {
          if (left <= 0.005) return;
          var open = +r.openAmt || 0;
          var take = Math.min(open, left);
          if (take <= 0.005) return;
          r.openAmt = round2(open - take);
          if (r.openAmt <= 0.005) { r.openAmt = 0; r.status = '已完成'; }
          left = round2(left - take);
          var c = cBy[mk][0];
          r.settledBy = r.settledBy || [];
          r.settledBy.push({ collect: c.id, amt: round2(take) });
          c.applied = c.applied || [];
          c.applied.push({ id: r.id, amt: round2(take), date: r.date, title: r.title, party: r.party });
          c.settled = round2((+c.settled || 0) + take);
        });
      });
      (d.records.payable || []).forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (!mk || mk >= DATA_END) return;
        var open = +r.openAmt || 0;
        if (open <= 0.005) return;
        r.paid = round2((+r.paid || 0) + open);
        r.openAmt = 0;
        r.status = '已完成';
        // 记一笔「下月付清」，这样历史月份的应付余额也有 1 个月挂账，不会全是 0
        r.settledBy = [{ at: monthStr(monthAbs(mk) + 1), amt: open, seed: true }];
      });
    })();

    // 余额序列：全部由明细记录推导，保证与各模块勾稽（P1-5 / v7 累计口径）
    // 应收/应付余额 = 截至该月末所有未结清单据之和（见 computeRecvPaySeries）
    // 资金余额 = 期初货币资金 + 逐月资金净流量累计，期初取 270400 使 2026-08 精确落在 1,414,200
    var datMonths = MONTHS.slice(0, MONTHS.indexOf(DATA_END) + 1);
    var cash = {};
    var runCash = 270400;
    datMonths.forEach(function (month) {
      var fm = d.records.fund.filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
      var net = fm.reduce(function (a, r) { var x = Math.abs(+r.amount || 0); return a + (flowDirOf(r) === 'out' ? -x : x); }, 0);
      runCash += net;
      cash[month] = round2(runCash);
    });
    var ser = computeRecvPaySeries(d);
    d.series.receivable = ser.recv;
    d.series.payable = ser.pay;
    d.series.fund = cash;
    d.series.bank = Object.assign({}, cash);
    d.opening.cash = 270400;
    d.opening.bank = 270400;
    d.reconcileStamp = { builtAt: new Date().toISOString(), months: datMonths.length };
    // 留一条初始化痕迹，让「操作日志」第一次打开就有内容可看（不是伪造用户操作）
    var recN = 0;
    Object.keys(d.records).forEach(function (k) { recN += (d.records[k] || []).length; });
    d.audit = [{
      t: new Date().toISOString(), action: 'seed', mod: '', id: '', title: '',
      note: '载入演示账套 ' + datMonths[0] + ' ～ ' + datMonths[datMonths.length - 1] + '，共 ' + recN + ' 条记录'
    }];
    // —— v29：给演示账套补上「单位标准成本」——
    // 演示数据以前只有实际成本、没有标准，所以差异分析一打开就是空的（只能看到实际）。
    // 这里按「标准 ≈ 实际 × 0.94~1.12」的确定性抖动回填 stdUnit（用自建 rng，不动 Math.random，
    // 保证其余模块的随机序列一位不变、8 月定版数字一位不差），这样开箱就能看到有利/不利差异。
    (function seedStdCost() {
      (d.records.cost || []).forEach(function (r) {
        if (+r.stdUnit > 0) return;
        if (+r.stdPrice > 0 && +r.stdQty > 0) return;   // v32：已经有标准单价/用量的不再合成 stdUnit
        var q = +r.qty || 0, amt = +r.amount || 0;
        if (!q || !amt) return;
        var f = 0.94 + rng(hash('std' + r.id))() * 0.18;   // 0.94 ~ 1.12
        r.stdUnit = Math.round(amt / q * f * 100) / 100;
      });
    })();
    // v31：演示账套预置一张物料标准表，打开「物料标准表」就能看到长什么样。
    // 只给标准单价（不给标准用量），避免给演示数据编出假的耗用量；不影响任何既有数字。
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
