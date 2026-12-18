  /* ---------- v212：复式凭证核对（影子账本进产品） ----------
     单据 → 复式凭证（每张借贷必须相等）→ 科目余额表 → 资产负债表 / 利润表，
     再和现行报表逐项对比。只读旁路：不改现有报表取数、不写库、不占存储。
     不变量：①每张凭证 借 = 贷；②期末 资产 = 负债 + 权益（含累计利润）。
     差异指出的是「现行单式口径没表达出来的那一部分」，不是自动等于错账。 */
  var VL_ACCT = {
    '1001': { name: '货币资金', type: 'asset', normal: 'D' },
    '1122': { name: '应收账款', type: 'asset', normal: 'D' },
    '1123': { name: '预付账款', type: 'asset', normal: 'D' },
    '1221': { name: '其他应收款', type: 'asset', normal: 'D' },
    '1601': { name: '固定资产', type: 'asset', normal: 'D' },
    '1602': { name: '累计折旧', type: 'asset', normal: 'C' },
    '1801': { name: '长期待摊费用', type: 'asset', normal: 'D' },
    '2202': { name: '应付账款', type: 'liability', normal: 'C' },
    '2203': { name: '预收账款', type: 'liability', normal: 'C' },
    '2211': { name: '应付职工薪酬', type: 'liability', normal: 'C' },
    '2221': { name: '应交税费', type: 'liability', normal: 'C' },
    '2241': { name: '其他应付款', type: 'liability', normal: 'C' },
    '2501': { name: '短期借款', type: 'liability', normal: 'C' },
    '4001': { name: '实收资本', type: 'equity', normal: 'C' },
    '4104': { name: '未分配利润', type: 'equity', normal: 'C' },
    '6001': { name: '主营业务收入', type: 'revenue', normal: 'C' },
    '6051': { name: '其他业务收入', type: 'revenue', normal: 'C' },
    '6301': { name: '营业外收入', type: 'revenue', normal: 'C' },
    '6401': { name: '主营业务成本', type: 'expense', normal: 'D' },
    '6402': { name: '其他业务成本', type: 'expense', normal: 'D' },
    '6403': { name: '税金及附加', type: 'expense', normal: 'D' },
    '6601': { name: '销售费用', type: 'expense', normal: 'D' },
    '6602': { name: '管理费用', type: 'expense', normal: 'D' },
    '6603': { name: '财务费用', type: 'expense', normal: 'D' },
    '6604': { name: '研发费用', type: 'expense', normal: 'D' },
    '6711': { name: '营业外支出', type: 'expense', normal: 'D' },
    '6801': { name: '所得税费用', type: 'expense', normal: 'D' }
  };
  function vlExpAcct(item) {
    var s = String(item || '');
    if (/营业外/.test(s)) return '6711';
    if (/其他业务/.test(s)) return '6402';
    if (/营业成本|主营业务成本/.test(s)) return '6401';
    if (/销售费用/.test(s)) return '6601';
    if (/管理费用/.test(s)) return '6602';
    if (/研发/.test(s)) return '6604';
    if (/财务费用/.test(s)) return '6603';
    if (/税金及附加/.test(s)) return '6403';
    if (/所得税/.test(s)) return '6801';
    return '6602';
  }
  function vlRevAcct(r) {
    var s = String((r && r.dim) || '') + ' ' + String((r && r.title) || '');
    if (/营业外/.test(s)) return '6301';
    if (/其他业务/.test(s)) return '6051';
    return '6001';
  }
  function vlSideOf(f) {
    if (f.dim === '流入') return 'in';
    if (f.dim === '流出') return 'out';
    if (f.direction) return String(f.direction).indexOf('入') >= 0 ? 'in' : 'out';
    return (+f.amount || 0) >= 0 ? 'in' : 'out';
  }
  function vlDayNum(s) {
    var t = Date.parse(String(s || '').slice(0, 10));
    return isNaN(t) ? null : t;
  }

  /* 单据 → 凭证。纯函数：每次按当前 db 重算，不落库。 */
  function vlBuildLedger() {
    var vouchers = [], errors = [], notes = [];
    var stats = { kinds: {} };
    var seq = 0;

    function post(date, memo, kind, id, lines) {
      var ls = lines.filter(Boolean).map(function (l) { return { acct: l[0], dr: r2(l[1] || 0), cr: r2(l[2] || 0) }; })
        .filter(function (l) { return l.dr !== 0 || l.cr !== 0; });
      if (!ls.length) return;
      var dr = r2(ls.reduce(function (a, l) { return a + l.dr; }, 0));
      var cr = r2(ls.reduce(function (a, l) { return a + l.cr; }, 0));
      if (Math.abs(dr - cr) > 0.011) errors.push({ date: date, memo: memo, kind: kind, id: id, dr: dr, cr: cr });
      seq += 1;
      vouchers.push({ no: seq, date: String(date || '').slice(0, 10), month: String(date || '').slice(0, 7), memo: memo, kind: kind, id: id, lines: ls });
      stats.kinds[kind] = (stats.kinds[kind] || 0) + 1;
    }
    function rDate(r) { return String((r && r.date) || (r && r.month ? r.month + '-01' : '')).slice(0, 10); }
    function liveOf(k) { return (db.records[k] || []).filter(live); }

    /* ---- 0. 建账日余额 ---- */
    var op = db.opening || {};
    var paidIn = r2((db.reports && db.reports.equity) || 0);
    var openCash = r2(op.cash || 0);
    var openRecv = r2(op.receivable || 0);
    var openPay = r2(op.payable || 0);
    var openOrig = r2(op.assetOrig || 0);
    var openDep = r2(op.assetDep || 0);
    var openRetain = r2(openCash + openRecv + openOrig - openDep - openPay - paidIn);
    var bookStart = String((db.meta && db.meta.bookStart) || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(bookStart)) {
      var mons = [];
      Object.keys(db.records || {}).forEach(function (k) {
        (db.records[k] || []).forEach(function (r) { if (r && r.date) mons.push(String(r.date).slice(0, 7)); });
      });
      mons.sort();
      bookStart = mons[0] || '1970-01';
    }
    if (openCash || openRecv || openPay || openOrig || openDep || paidIn) {
      post(bookStart + '-01', '建账日余额（期初）', 'opening', 'opening', [
        ['1001', openCash, 0], ['1122', openRecv, 0], ['1601', openOrig, 0],
        ['1602', 0, openDep], ['2202', 0, openPay], ['4001', 0, paidIn],
        openRetain >= 0 ? ['4104', 0, openRetain] : ['4104', -openRetain, 0]
      ]);
    }

    /* ---- 索引 ---- */
    var receivableAll = liveOf('receivable');
    var payableAll = liveOf('payable');
    var collectAll = liveOf('collect');
    var incomeAll = liveOf('income');
    var expenseAll = liveOf('expense');
    var funds = liveOf('fund');
    var taxAll = liveOf('tax');
    var payrollAll = liveOf('payroll');
    var assetAll = liveOf('asset');

    var recvIds = {};
    receivableAll.forEach(function (r) { recvIds[r.id] = 1; });
    var payIds = {};
    payableAll.forEach(function (r) { payIds[r.id] = 1; });

    /* ---- 资产购置 ⇄ 资金流水 配对 ---- */
    var acqRecords = assetAll.filter(function (a) { return a.source !== 'depreciation' && (+a.original || +a.amount || 0) > 0; });
    var depRecords = assetAll.filter(function (a) { return a.source === 'depreciation'; });
    var assetFlow = {};      // flowId → asset
    var assetMatched = {};   // assetId → flowId
    var takenFlow = {};
    acqRecords.forEach(function (a) {
      var amt = r2(a.original || a.amount || 0);
      var at = vlDayNum(a.date);
      var cand = funds.filter(function (f) {
        return !takenFlow[f.id] && vlSideOf(f) === 'out' &&
          Math.abs((+f.amount || 0) - amt) < 0.01 &&
          /购置|购进|采购|购买|购入|设备|机床|资产|建造|工程|车辆|家具/.test(String(f.title || '')) &&
          at != null && Math.abs((vlDayNum(f.date) || 0) - at) <= 45 * 86400000;
      });
      if (cand.length) {
        var f = cand[0];
        takenFlow[f.id] = 1;
        assetFlow[f.id] = a;
        assetMatched[a.id] = f.id;
      }
    });

    /* ---- 对账单「已收」：collect 单 + 同额「实收」流水只记一次 ---- */
    var collectMatched = {};
    funds.filter(function (f) { return f.src === 'statement' && /实收/.test(String(f.title || '')) && vlSideOf(f) === 'in'; }).forEach(function (f) {
      var pay = r2(+f.amount || 0);
      var m = String(f.date || '').slice(0, 7);
      var cand = collectAll.find(function (c) {
        return !collectMatched[c.id] && c.src === 'statement' &&
          String(c.party || '') === String(f.party || '') && String(c.date || '').slice(0, 7) === m &&
          Math.abs((c.settled != null ? +c.settled : +c.amount || 0) - pay) < 0.01;
      });
      if (cand) collectMatched[cand.id] = 1;
    });

    /* ---- 工资发放流水（无 source、标题像工资） ---- */
    var wageFlows = {};
    funds.forEach(function (f) {
      if (!f.source && vlSideOf(f) === 'out' && /工资|薪酬|奖金/.test(String(f.title || '')) && !takenFlow[f.id]) wageFlows[f.id] = 1;
    });

    /* ---- 1. 资金流水 ---- */
    funds.forEach(function (f) {
      var t = String(f.title || '');
      var src = String(f.source || '');
      var pay = r2(Math.abs(+f.amount || 0));
      if (pay < 0.005) return;
      var inFlow = vlSideOf(f) === 'in';
      var cp = '';
      var fclaims = (f.claims && f.claims.length) ? f.claims : null;
      var fpre = String(f.prepaid || '');
      if (assetFlow[f.id]) cp = '1601';
      else if (fpre === 'adv') cp = '2203';
      else if (fpre === 'pfd') cp = '1123';
      else if (fclaims && !f.source && !f.src) {
        /* v213：认领过的流水按认领对象落往来科目（原来只认标题，认到应收/应付后科目还是 1221/2241） */
        var k0 = String((fclaims[0] || {}).kind || '');
        cp = k0 === 'payable' ? '2202' : (k0 === 'income' ? '1122' : '1122');
      }
      else if (src === 'expense') cp = '2241';
      else if (src === 'tax') cp = '2221';
      else if (src === 'income') cp = '1122';
      else if (f.src === 'statement' && /实收/.test(t)) cp = '1122';
      else if (f.src === 'statement' && /实付/.test(t)) cp = '2202';
      else if (wageFlows[f.id]) cp = '2211';
      else if (/还款/.test(t)) cp = '2501';
      else if (/借款|贷款/.test(t)) cp = '2501';
      else if (/利息|手续费/.test(t)) cp = '6603';
      else if (/分红|利润分配/.test(t)) cp = '4104';
      else if (/投资款|实收资本|增资|注资|股东投入/.test(t)) cp = '4001';
      else if (/押金|保证金/.test(t)) cp = '1221';
      else if (/付款|支付|货款|采购/.test(t)) cp = '2202';
      else if (/回款|收款|销售/.test(t)) cp = '1122';
      if (!cp) {
        cp = inFlow ? '2241' : '1221';
        notes.push({ type: 'unclassified', id: f.id, date: f.date, title: t, amount: pay });
      }
      if (inFlow) post(rDate(f), '资金流入 · ' + t, 'fund', f.id, [['1001', pay, 0], [cp, 0, pay]]);
      else post(rDate(f), '资金流出 · ' + t, 'fund', f.id, [[cp, pay, 0], ['1001', 0, pay]]);
    });

    /* ---- 2. 应收 / 应付单据 ---- */
    receivableAll.forEach(function (r) {
      if (r.init) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (Math.abs(amt) < 0.005) return;
      if (r.src === 'stmtOpen') {
        post(d, '期初调整 · ' + (r.party || ''), 'receivable', r.id,
          amt >= 0 ? [['1122', amt, 0], ['4104', 0, amt]] : [['4104', -amt, 0], ['1122', 0, -amt]]);
        return;
      }
      var tax = r2(+r.taxAmt || 0);
      var net = r.netAmount != null ? r2(+r.netAmount) : r2(amt - tax);
      post(d, '应收 · ' + (r.title || r.party || ''), 'receivable', r.id,
        [['1122', amt, 0], [vlRevAcct(r), 0, net], tax ? ['2221', 0, tax] : null]);
    });

    payableAll.forEach(function (r) {
      if (r.init) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (Math.abs(amt) < 0.005) return;
      if (r.src === 'stmtOpen') {
        post(d, '期初调整 · ' + (r.party || ''), 'payable', r.id,
          amt >= 0 ? [['4104', amt, 0], ['2202', 0, amt]] : [['2202', -amt, 0], ['4104', 0, -amt]]);
        return;
      }
      var tax = r2(+r.taxAmt || 0);
      var linkedEx = expenseAll.find(function (e) { return e.linkedDoc === r.id; });
      var net = r.netAmount != null ? r2(+r.netAmount) : (linkedEx ? r2(+linkedEx.amount || 0) : r2(amt - tax));
      var ea = vlExpAcct(linkedEx ? linkedEx.budgetItem : (r.budgetItem || ''));
      post(d, '应付 · ' + (r.title || r.party || ''), 'payable', r.id,
        [[ea, net, 0], tax ? ['2221', tax, 0] : null, ['2202', 0, amt]]);
    });

    /* ---- 3. 收款单 ---- */
    collectAll.forEach(function (c) {
      var amt = r2(+c.amount || 0);
      if (String(c.src || '') === 'stmtOpen') {
        if (amt) post(rDate(c), '应收期初调整（冲减）', 'collect', c.id, [['4104', amt, 0], ['1122', 0, amt]]);
        return;
      }
      if (collectMatched[c.id] || amt < 0.005) return;
      notes.push({ type: 'unmatched_collect', id: c.id, date: c.date, title: c.title || '', party: c.party || '', amount: amt });
      post(rDate(c), '收款单（无对应流水）· ' + (c.party || ''), 'collect', c.id, [['4104', amt, 0], ['1122', 0, amt]]);
    });

    /* ---- 4. 收入单 ---- */
    incomeAll.forEach(function (r) {
      if (r.linkedDoc && recvIds[r.linkedDoc]) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      var tax = r2(+r.taxAmt || 0);
      if (tax > 0.005) {
        var gross = r.grossAmount != null ? r2(+r.grossAmount) : r2(amt + tax);
        post(d, '收入 · ' + (r.title || r.party || ''), 'income', r.id, [['1122', gross, 0], [vlRevAcct(r), 0, amt], ['2221', 0, tax]]);
      } else {
        post(d, '收入 · ' + (r.title || r.party || ''), 'income', r.id, [['1122', amt, 0], [vlRevAcct(r), 0, amt]]);
      }
      var paidField = r2(+r.actualIn || 0);
      var linked = funds.filter(function (f) { return f.source === 'income' && f.sourceId === r.id; }).reduce(function (a, f) { return a + r2(+f.amount || 0); }, 0);
      var gap = r2(paidField - linked);
      if (gap > 0.005) post(d, '收入实收（无流水，按 actualIn 补记）', 'income', r.id, [['1001', gap, 0], ['1122', 0, gap]]);
    });

    /* ---- 5. 费用单 ---- */
    expenseAll.forEach(function (r) {
      if (r.linkedDoc && payIds[r.linkedDoc]) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      var ea = vlExpAcct(r.budgetItem);
      var off = r2(+r.offset || 0);          // 报销冲借支
      var nAm = (r.amortMonths == null || r.amortMonths === '') ? null : (+r.amortMonths || 0);
      if (r.isAdvance) {
        /* v213：借支 = 钱在员工手上，不是费用（与 staffAdvance 同口径） */
        post(d, '借支 · ' + (r.applicant || r.title || ''), 'expense', r.id, [['1221', amt, 0], ['2241', 0, amt]]);
      } else if (nAm === 0) {
        /* v213：押金挂其他应收款，不进损益 */
        post(d, '押金 · ' + (r.title || ''), 'expense', r.id, [['1221', amt, 0], ['2241', 0, amt]]);
      } else if (nAm != null && nAm >= 2) {
        /* v213：待摊费用先挂长期待摊费用，再按月摊进费用 */
        post(d, '待摊 · ' + (r.title || ''), 'expense', r.id, [['1801', amt, 0], ['2241', 0, amt]]);
        var per = r2(amt / nAm), m0 = String(d).slice(0, 7);
        for (var k = 0; k < nAm; k++) {
          var part = (k === nAm - 1) ? r2(amt - per * (nAm - 1)) : per;
          if (part < 0.005) continue;
          post(mShift(m0, k) + '-28', '摊销 · ' + (r.title || '') + '（' + (k + 1) + '/' + nAm + '）', 'amort', r.id,
            [[ea, part, 0], ['1801', 0, part]]);
        }
      } else if (off > 0.005) {
        /* v213：报销冲借支 → 贷其他应收款 */
        var rest = r2(amt - off);
        post(d, '费用（冲借支）· ' + (r.title || ''), 'expense', r.id, [[ea, amt, 0], ['2241', 0, rest], ['1221', 0, off]]);
      } else {
        post(d, '费用 · ' + (r.title || ''), 'expense', r.id, [[ea, amt, 0], ['2241', 0, amt]]);
      }
      var paidField = r2(+r.actualOut || 0);
      var linked = funds.filter(function (f) { return f.source === 'expense' && f.sourceId === r.id; }).reduce(function (a, f) { return a + r2(+f.amount || 0); }, 0);
      var gap = r2(paidField - linked);
      if (gap > 0.005) post(d, '费用已付（无流水，按 actualOut 补记）', 'expense', r.id, [['2241', gap, 0], ['1001', 0, gap]]);
    });

    /* ---- 5b. 应收应付：互抵与核销（v213） ---- */
    receivableAll.forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        var ct = r2(+((x && x.contra) || 0) || 0);
        if (ct > 0.005) {
          post(String(x.at || r.date || '').slice(0, 7) + '-28', '应收应付互抵 · ' + (r.title || ''), 'contra', r.id,
            [['2202', ct, 0], ['1122', 0, ct]]);
        }
      });
      var wo = r2(+r.writtenOff || 0);
      if (wo > 0.005) {
        post(String(r.writeOffAt || r.date || '').slice(0, 10), '应收核销（坏账）· ' + (r.title || ''), 'writeoff', r.id,
          [['6711', wo, 0], ['1122', 0, wo]]);
      }
    });
    payableAll.forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        var ct = r2(+((x && x.contra) || 0) || 0);
        if (ct > 0.005) {
          post(String(x.at || r.date || '').slice(0, 7) + '-28', '应付互抵（对方）· ' + (r.title || ''), 'contra', r.id,
            [['1122', ct, 0], ['2202', 0, ct]]);
        }
      });
      var wo = r2(+r.writtenOff || 0);
      if (wo > 0.005) {
        post(String(r.writeOffAt || r.date || '').slice(0, 10), '应付核销（收益）· ' + (r.title || ''), 'writeoff', r.id,
          [['2202', wo, 0], ['6301', 0, wo]]);
      }
    });

    /* ---- 6. 工资 ---- */
    payrollAll.forEach(function (r) {
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      post(d, '工资 · ' + (r.title || ''), 'payroll', r.id, [['6602', amt, 0], ['2211', 0, amt]]);
      var paidField = r2(+r.paidAmt || 0);
      var m = String(d).slice(0, 7);
      var hasFlow = funds.some(function (f) { return wageFlows[f.id] && String(f.date || '').slice(0, 7) === m; });
      if (paidField > 0.005 && !hasFlow) post(d, '工资发放（无流水，按 paidAmt 补记）', 'payroll', r.id, [['2211', paidField, 0], ['1001', 0, paidField]]);
    });

    /* ---- 7. 税单 ---- */
    var taxFlowIds = {};
    funds.filter(function (f) { return f.source === 'tax' && f.sourceId; }).forEach(function (f) { taxFlowIds[f.sourceId] = 1; });
    taxAll.forEach(function (r) {
      var d = rDate(r);
      var amt = r2(Math.abs(+r.amount || 0) || Math.abs(+r.taxAmt || 0));
      if (!d || amt < 0.005) return;
      if (r.src === 'statement') return;
      if (String(r.isRemit || '') === '上缴') {
        if (taxFlowIds[r.id]) return;
        post(d, '缴税 · ' + (r.taxType || r.title || ''), 'tax', r.id, [['2221', amt, 0], ['1001', 0, amt]]);
        return;
      }
      var tt = String(r.taxType || r.title || '');
      if (/增值税/.test(tt) && !/附加/.test(tt)) {
        notes.push({ type: 'manual_vat_accrual', id: r.id, date: r.date, taxType: tt, amount: amt });
        return;
      }
      var acct = (/所得税/.test(tt) && !/个人所得税/.test(tt)) ? '6801' : '6403';
      post(d, '计提税 · ' + tt, 'tax', r.id, [[acct, amt, 0], ['2221', 0, amt]]);
    });

    /* ---- 8. 固定资产 ---- */
    acqRecords.forEach(function (a) {
      if (assetMatched[a.id]) return;
      var amt = r2(a.original || a.amount || 0);
      notes.push({ type: 'asset_without_flow', id: a.id, date: a.date, title: a.assetName || a.title || '', amount: amt });
      post(rDate(a), '购置资产（无同额流水）· ' + (a.assetName || a.title || ''), 'asset', a.id, [['1601', amt, 0], ['2241', 0, amt]]);
    });
    depRecords.forEach(function (r) {
      var amt = r2(+r.dep || 0);
      if (amt < 0.005) return;
      var orig = assetAll.find(function (a) { return a.id === r.assetId; });
      var ea = vlExpAcct(orig ? (orig.budgetItem || '管理费用') : (r.budgetItem || '管理费用'));
      post(rDate(r), '折旧 · ' + (orig ? (orig.assetName || orig.title || '') : (r.title || '')), 'depreciation', r.id, [[ea, amt, 0], ['1602', 0, amt]]);
    });

    vouchers.sort(function (a, b) { return (a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no); });
    return { vouchers: vouchers, errors: errors, notes: notes, stats: stats, bookStart: bookStart };
  }

  /* 汇总到某月：科目余额、当月/本年损益、累计利润 */
  function vlSumUp(ledger, month) {
    var upTo = String(month).slice(0, 7);
    var bal = {}, monthPl = {}, yearPl = {};
    var year = upTo.slice(0, 4);
    var totalDr = 0, totalCr = 0, cnt = 0;
    Object.keys(VL_ACCT).forEach(function (c) { bal[c] = { dr: 0, cr: 0 }; monthPl[c] = { dr: 0, cr: 0 }; yearPl[c] = { dr: 0, cr: 0 }; });
    ledger.vouchers.forEach(function (v) {
      if (!v.month || v.month > upTo) return;
      cnt += 1;
      v.lines.forEach(function (l) {
        bal[l.acct] = bal[l.acct] || { dr: 0, cr: 0 };
        bal[l.acct].dr = r2(bal[l.acct].dr + l.dr);
        bal[l.acct].cr = r2(bal[l.acct].cr + l.cr);
        totalDr = r2(totalDr + l.dr); totalCr = r2(totalCr + l.cr);
      });
      if (v.month === upTo) {
        v.lines.forEach(function (l) {
          monthPl[l.acct] = monthPl[l.acct] || { dr: 0, cr: 0 };
          monthPl[l.acct].dr = r2(monthPl[l.acct].dr + l.dr);
          monthPl[l.acct].cr = r2(monthPl[l.acct].cr + l.cr);
        });
      }
      if (String(v.date || '').slice(0, 4) === year) {
        v.lines.forEach(function (l) {
          yearPl[l.acct] = yearPl[l.acct] || { dr: 0, cr: 0 };
          yearPl[l.acct].dr = r2(yearPl[l.acct].dr + l.dr);
          yearPl[l.acct].cr = r2(yearPl[l.acct].cr + l.cr);
        });
      }
    });
    var balance = function (c) { return r2((bal[c] ? bal[c].dr : 0) - (bal[c] ? bal[c].cr : 0)); };
    var plOf = function (map, c) { var m = map[c] || { dr: 0, cr: 0 }; return r2(m.dr - m.cr); };
    var plSum = function (map, codes) { return r2(codes.reduce(function (a, c) { return a + plOf(map, c); }, 0)); };
    var revCodes = ['6001', '6051', '6301'];
    var expCodes = ['6401', '6402', '6403', '6601', '6602', '6603', '6604', '6711', '6801'];
    var yearProfit = r2(-(plSum(yearPl, revCodes) + plSum(yearPl, expCodes)));
    var monthProfit = r2(-(plSum(monthPl, revCodes) + plSum(monthPl, expCodes)));
    var profitAll = r2(-(plSum(bal, revCodes) + plSum(bal, expCodes)));
    return { upTo: upTo, bal: bal, monthPl: monthPl, yearPl: yearPl, totalDr: totalDr, totalCr: totalCr, cnt: cnt, balance: balance, plOf: plOf, plSum: plSum, yearProfit: yearProfit, monthProfit: monthProfit, profitAll: profitAll, revCodes: revCodes, expCodes: expCodes };
  }

  /* v213：现金流量表按凭证重算（与现金流水表的「按标题关键词分类」对账）。
     每张凭证只看 1001 的净额，再用对侧科目判三段：1601/1602 → 投资，2501/4001/4104 → 筹资，其余 → 经营。 */
  function vlCashFlow(ledger, month) {
    var m = String(month || '').slice(0, 7);
    var op = 0, inv = 0, fin = 0, net = 0;
    ledger.vouchers.forEach(function (v) {
      if (v.month !== m) return;
      var cash = 0, cat = 'op';
      v.lines.forEach(function (l) {
        if (l.acct === '1001') cash += (l.dr - l.cr);
        else if (l.acct === '1601' || l.acct === '1602') cat = 'inv';
        else if (l.acct === '2501' || l.acct === '4001' || l.acct === '4104') cat = 'fin';
      });
      if (Math.abs(cash) < 0.005) return;
      if (cat === 'inv') inv += cash; else if (cat === 'fin') fin += cash; else op += cash;
      net += cash;
    });
    return { opNet: r2(op), invNet: r2(inv), finNet: r2(fin), net: r2(net) };
  }

  function vlLineVal(lines, label) {
    var x = (lines || []).filter(function (l) { return l.label === label; })[0];
    if (!x) return null;
    if (typeof x.value === 'number') return x.value;
    var n = Number(String(x.value == null ? '' : x.value).replace(/[^\d.-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  /* 复式凭证核对：一张表回答「凭证平不平、报表对不对得上、差在哪」。
     ok = 试算平衡 && 凭证全平 && 资产 = 负债 + 权益。 */
  function voucherCheck(month) {
    month = monthKey(month || DATA_END);
    var ledger = vlBuildLedger();
    var s = vlSumUp(ledger, month);
    var appBs = balanceSheet(month) || {};
    var appIs = incomeStatement(month) || {};

    var gl = {
      cash: r2(s.balance('1001')), ar: r2(s.balance('1122')), pfd: r2(s.balance('1123')),
      oar: r2(s.balance('1221')), amort: r2(s.balance('1801')),
      faOrig: r2(s.balance('1601')), dep: r2(-s.balance('1602')),
      ap: r2(-s.balance('2202')), adv: r2(-s.balance('2203')), wage: r2(-s.balance('2211')),
      tax: r2(-s.balance('2221')), ol: r2(-s.balance('2241')), loan: r2(-s.balance('2501')),
      capital: r2(-s.balance('4001')), retained: r2(-s.balance('4104')),
      profit: s.profitAll
    };
    gl.faNet = r2(gl.faOrig - gl.dep);
    gl.totalAssets = r2(gl.cash + gl.ar + gl.oar + gl.faNet + gl.pfd + gl.amort);
    gl.totalLiab = r2(gl.ap + gl.adv + gl.wage + gl.tax + gl.ol + gl.loan);
    gl.totalEquity = r2(gl.capital + gl.retained + gl.profit);
    gl.eqDiff = r2(gl.totalAssets - gl.totalLiab - gl.totalEquity);

    var mApp = {
      rev: appIs.rev || 0, cost: appIs.cost || 0, sur: appIs.taxSurcharge || 0,
      sell: appIs.sell || 0, admin: appIs.admin || 0, rd: appIs.rd || 0,
      fin: appIs.fin || 0, nonOpIn: appIs.nonOpIn || 0, nonOpOut: appIs.nonOpOut || 0,
      incomeTax: appIs.incomeTax || 0, net: appIs.netProfit || 0, profitTotal: appIs.profitTotal || 0,
      payroll: appIs.payroll || 0
    };
    var mGl = {
      rev: r2(-s.plSum(s.monthPl, ['6001', '6051'])),
      cost: s.plSum(s.monthPl, ['6401', '6402']),
      sur: s.plSum(s.monthPl, ['6403']),
      sell: s.plSum(s.monthPl, ['6601']),
      admin: s.plSum(s.monthPl, ['6602']),
      rd: s.plSum(s.monthPl, ['6604']),
      fin: s.plSum(s.monthPl, ['6603']),
      nonOpIn: r2(-s.plSum(s.monthPl, ['6301'])),
      nonOpOut: s.plSum(s.monthPl, ['6711']),
      incomeTax: s.plSum(s.monthPl, ['6801'])
    };
    mGl.profitTotal = r2(mGl.rev - mGl.cost - mGl.sur - mGl.sell - mGl.admin - mGl.rd - mGl.fin + mGl.nonOpIn - mGl.nonOpOut);
    mGl.net = r2(mGl.profitTotal - mGl.incomeTax);

    var bsRows = [], isRows = [];
    function cmpB(label, glv, appv, hint) {
      var diff = r2((glv || 0) - (appv == null ? 0 : appv));
      bsRows.push({ label: label, gl: glv, app: appv, diff: diff, ok: appv != null && Math.abs(diff) < 0.02, hint: hint || '' });
    }
    var a = appBs.assets || [], l = appBs.liabs || [];
    cmpB('货币资金', gl.cash, vlLineVal(a, '货币资金'));
    cmpB('应收账款', gl.ar, vlLineVal(a, '应收账款'));
    var appAdvLoan = vlLineVal(a, '其他应收款（借支）');
    if (appAdvLoan == null) appAdvLoan = (typeof staffAdvance === 'function') ? (staffAdvance(month).left || 0) : 0;
    cmpB('其他应收款（押金+借支）', gl.oar, r2((vlLineVal(a, '其他应收款（押金）') || 0) + appAdvLoan),
      '影子：押金+借支，现行：押金 ' + (vlLineVal(a, '其他应收款（押金）') || 0) + ' + 借支未还 ' + appAdvLoan);
    cmpB('预付账款', gl.pfd, vlLineVal(a, '预付账款'));
    cmpB('长期待摊费用', gl.amort, vlLineVal(a, '长期待摊费用'));
    cmpB('固定资产原值', gl.faOrig, vlLineVal(a, '固定资产原值'));
    var appDep = vlLineVal(a, '减：累计折旧');
    cmpB('减：累计折旧', gl.dep, appDep == null ? null : Math.abs(appDep));
    cmpB('应付账款', gl.ap, vlLineVal(l, '应付账款'));
    cmpB('预收款项', gl.adv, vlLineVal(l, '预收款项'));
    cmpB('应交税费', gl.tax, vlLineVal(l, '应交税费'));
    cmpB('负债合计', gl.totalLiab, appBs.totalLiab, '影子其他应付/工资/借款 ' + r2(gl.ol + gl.wage + gl.loan).toFixed(2));
    cmpB('资产合计', gl.totalAssets, appBs.totalAssets);
    cmpB('所有者权益合计', gl.totalEquity, appBs.totalEquity,
      '影子未分配利润 ' + gl.retained.toFixed(2) + '，累计利润 ' + gl.profit.toFixed(2) + '，实收资本 ' + gl.capital.toFixed(2));

    function cmpI(label, glv, appv, note) {
      var diff = r2(glv - (appv || 0));
      isRows.push({ label: label, gl: glv, app: appv || 0, diff: diff, ok: Math.abs(diff) < 0.02, note: note || '' });
    }
    cmpI('营业收入', mGl.rev, mApp.rev);
    cmpI('营业成本', mGl.cost, mApp.cost);
    cmpI('税金及附加', mGl.sur, mApp.sur);
    cmpI('销售费用', mGl.sell, mApp.sell);
    cmpI('研发费用', mGl.rd, mApp.rd);
    cmpI('财务费用', mGl.fin, mApp.fin);
    cmpI('管理费用（影子含工资）', mGl.admin, r2((mApp.admin || 0) + (mApp.payroll || 0)), '现行：管理费用 ' + mApp.admin + ' + 职工薪酬 ' + mApp.payroll);
    cmpI('营业外收入', mGl.nonOpIn, mApp.nonOpIn);
    cmpI('营业外支出', mGl.nonOpOut, mApp.nonOpOut);
    cmpI('利润总额', mGl.profitTotal, mApp.profitTotal);
    cmpI('所得税费用', mGl.incomeTax, mApp.incomeTax);
    cmpI('净利润', mGl.net, mApp.net);

    /* v213：现金流量表（凭证口径 vs 现行按标题关键词口径） */
    var cfRows = [];
    var glCf = vlCashFlow(ledger, month);
    var appCf = (typeof cashFlow === 'function' ? cashFlow(month) : {}) || {};
    function cmpC(label, glv, appv) {
      var diff = r2((glv || 0) - (appv || 0));
      cfRows.push({ label: label, gl: glv, app: appv || 0, diff: diff, ok: Math.abs(diff) < 0.02 });
    }
    cmpC('经营活动现金流量净额', glCf.opNet, appCf.opNet);
    cmpC('投资活动现金流量净额', glCf.invNet, appCf.invNet);
    cmpC('筹资活动现金流量净额', glCf.finNet, appCf.finNet);
    cmpC('现金及现金等价物净增加额', glCf.net, appCf.net);

    var trialOk = Math.abs(s.totalDr - s.totalCr) < 0.02;
    var eqOk = Math.abs(gl.eqDiff) < 0.02;
    var diffCount = bsRows.filter(function (x) { return !x.ok; }).length + isRows.filter(function (x) { return !x.ok; }).length +
      cfRows.filter(function (x) { return !x.ok; }).length;
    var noteCount = ledger.notes.length;
    return {
      month: month, label: mLabel(month),
      ok: trialOk && !ledger.errors.length && eqOk,
      trial: { totalDr: s.totalDr, totalCr: s.totalCr, balanced: trialOk, vouchers: ledger.vouchers.length, through: s.cnt, errors: ledger.errors.length },
      errors: ledger.errors, notes: ledger.notes,
      identity: { assets: gl.totalAssets, liab: gl.totalLiab, equity: gl.totalEquity, diff: gl.eqDiff, ok: eqOk },
      balance: bsRows, income: isRows, cashflow: cfRows,
      diffCount: diffCount, noteCount: noteCount,
      gl: gl, glIs: mGl
    };
  }

  /* 凭证明细（给界面「看凭证」用），截至某月 */
  function voucherList(month) {
    month = monthKey(month || DATA_END);
    var ledger = vlBuildLedger();
    return ledger.vouchers.filter(function (v) { return v.month && v.month <= month; }).map(function (v) {
      return {
        no: v.no, date: v.date, memo: v.memo, kind: v.kind,
        lines: v.lines.map(function (l) { return { acct: l.acct, name: (VL_ACCT[l.acct] || {}).name || l.acct, dr: l.dr, cr: l.cr }; })
      };
    });
  }
