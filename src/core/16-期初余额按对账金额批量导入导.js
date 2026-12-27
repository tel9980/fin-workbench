  /* ---------- v8：实际收付联动资金流水 ---------- */
  function numOf(v) {
    if (typeof v === 'number') return isFinite(v) ? round2(v) : NaN;
    var s = String(v == null ? '' : v).replace(/[¥￥,%\s]/g, '');
    if (s === '') return NaN;
    var mul = 1;
    if (/亿$/.test(s)) { mul = 1e8; s = s.replace(/亿$/, ''); }
    else if (/万$/.test(s)) { mul = 1e4; s = s.replace(/万$/, ''); }
    else if (/千$/.test(s)) { mul = 1e3; s = s.replace(/千$/, ''); }
    var n = +s;
    return isFinite(n) ? round2(n * mul) : NaN;
  }

  // 收入/支出单的「实际到账 / 实际付款」金额 → 自动维护一条对应的资金台账流水。
  // 这样录入时填的是真金白银，现金流量表和资金余额立刻对上，不用再去资金台账补一遍。
  function actualFlowOf(k, id) {
    return (db.records.fund || []).filter(function (r) { return r.source === k && r.sourceId === id; });
  }
  // v78：opt.batch 时不逐条 rebaseCashSeries()（O(资金流水+月份)），改由调用方收尾统一重算。
  function syncActualFlow(k, rec, opt) {
    if (k !== 'income' && k !== 'expense') return null;
    var batch = !!(opt && opt.batch);
    var fieldK = k === 'income' ? 'actualIn' : 'actualOut';
    var want = round2(+rec[fieldK] || 0);
    var existing = actualFlowOf(k, rec.id);
    /* v102：这张单的实收是「认领」认出来的（流水 → 收入单），金额由流水自己说了算。
       再按 actualIn 反写流水，就会把认来的那笔钱改大，现金凭空多一份。 */
    if (rec.actualLocked && want > 0.005) { if (!batch) rebaseCashSeries(); return existing[0] || null; }
    if (want <= 0.005) {
      /* v190：认领到这张收入单的流水也带着 source=income/sourceId（claimIncome 写的），
         它不是「实收登记自动生成」的那条 —— 实收改 0 时不能把它删掉（删了认领链接跟着没，
         钱凭空少一笔）。只删身上没有认领的自动流水，认领来的留给 refreshActualOf 去重算。 */
      var _claimed190 = existing.filter(function (r) { return Array.isArray(r.claims) && r.claims.length; });
      if (_claimed190.length) { if (!batch) rebaseCashSeries(); return null; }
      if (existing.length) {
        db.records.fund = (db.records.fund || []).filter(function (r) { return !(r.source === k && r.sourceId === rec.id); });
        for (var i = 0; i < db.records.fund.length; i++) { /* noop */ }
        if (!batch) rebaseCashSeries();
      }
      return null;
    }
    var dim = k === 'income' ? '流入' : '流出';
    var mm = String(rec.date || '').slice(0, 7);
    var target = existing[0];
    if (target) {
      /* v181：只改金额、没改日期时，别把自动流水的日期拽回单据日期 —— 用户可能单独把
         这笔流水跨月挪过（date 与来源单不同月），金额一改就搬回来，余额序列整段错位
         （模拟体检 seed 20277053 第 85 步：改收入金额 → 流水从 2027-01 挪回 2026-08，
         撤销只退金额不退日期，2026-08 现金凭空多 6 万）。日期真的变了才跟。 */
      var _keepDate181 = opt && opt.prevDate !== undefined && String(opt.prevDate) === String(rec.date || '');
      if (!_keepDate181) target.date = rec.date || target.date;
      target.month = String(target.date || '').slice(0, 7);
      target.title = (k === 'income' ? '实收 · ' : '实付 · ') + (rec.title || '');
      target.party = rec.party || target.party || '';
      target.dim = dim;
      target.amount = want;
      target.source = k;
      target.sourceId = rec.id;
      if (!batch) rebaseCashSeries();
      return target;
    }
    var nr = {
      id: newId('fund'), month: mm, date: rec.date || '', title: (k === 'income' ? '实收 · ' : '实付 · ') + (rec.title || ''),
      party: rec.party || '', dim: dim, amount: want, status: '已完成', account: '基本户',
      source: k, sourceId: rec.id
    };
    db.records.fund = db.records.fund || [];
    db.records.fund.push(nr);
    if (!batch) rebaseCashSeries();
    return nr;
  }
  function removeActualFlow(k, id) {
    var before = (db.records.fund || []).length;
    /* v179：自动生成的流水身上可能还挂着认领（claims / 单据 settledBy / 核销主表）——
       删收入/支出单时这笔流水被摘掉，认领必须一起退回，否则钱那头没了、单那头还记着
       （模拟体检：删一张收入单，勾稽第 15 项立刻差 8 万）。 */
    /* 先挑出要删的流水再退回认领：releaseFundRefs 会把 source/sourceId 清掉，
       若退回后再按 source 过滤就匹配不上、流水删不掉（v179 单测「撤销后资金回落」抓到的）。 */
    var hits179 = (db.records.fund || []).filter(function (r) { return r.source === k && r.sourceId === id; });
    /* v236：身上挂着认领的流水（claimIncome / claimFlow 认过单的）不是「实收登记自动生成」的，
       不能跟着收入/支出单一起删 —— 那是银行里真实的一笔钱，删单只该把认领退回（流水重新变
       未认领），连钱一起删掉就是凭空少钱（随机操作序列体检 seed 74：删收入单后 1887.11 的
       流水消失，再撤销删除把单据放回来，settledBy 指向不存在的流水）。 */
    var claimed179 = hits179.filter(function (r) { return Array.isArray(r.claims) && r.claims.length; });
    var auto179 = hits179.filter(function (r) { return !(Array.isArray(r.claims) && r.claims.length); });
    claimed179.forEach(function (r) {
      /* 只摘掉「这张单自动生成」的标记；claims/claimedAmt 是派生镜像，交给 save/dropIndex 里的
         refreshClaims 按剩下的 settledBy 重算（单删掉后自然归 0，不再手写镜像）。 */
      r.source = ''; delete r.sourceId;
    });
    auto179.forEach(function (r) {
      if (typeof releaseFundRefs === 'function') {
        try { releaseFundRefs(r); } catch (e) { softFail('删除自动流水时退回认领', e); }
      }
    });
    if (auto179.length) {
      var cut179 = {};
      auto179.forEach(function (r) { cut179[r.id] = 1; });
      db.records.fund = (db.records.fund || []).filter(function (r) { return !cut179[r.id]; });
    }
    if ((db.records.fund || []).length !== before) { rebaseCashSeries(); return true; }
    return false;
  }

  /* ---------- v88：上缴税金自动落一条资金流出 ----------
     指南 5.3 的原话：交税记「上缴」，别记「支出」——
     记成支出会把利润再砍一刀（税已经从利润里扣过了），记成上缴只动现金、不动利润。
     所以税单标「上缴」时，这里替用户生成一条「流出」流水（不走支出模块），
     现金跟着少，利润表不受影响。删税单时这条流水一并摘掉。 */
  function taxFlowOf(id) {
    return (db.records.fund || []).filter(function (r) { return r.source === 'tax' && r.sourceId === id; });
  }
  function syncTaxFlow(rec, opt) {
    if (!rec) return null;
    var want = String(rec.isRemit || '') === '上缴'
      ? round2(+(rec.taxAmt != null && rec.taxAmt !== '' ? rec.taxAmt : rec.amount) || 0) : 0;
    var existing = taxFlowOf(rec.id);
    if (want <= 0.005) {
      if (existing.length) {
        existing.forEach(function (r) {
          if (typeof releaseFundRefs === 'function') {
            try { releaseFundRefs(r); } catch (e) { softFail('摘除缴税流水时退回认领', e); }
          }
        });
        var cutTax179 = {};
        existing.forEach(function (r) { cutTax179[r.id] = 1; });
        db.records.fund = (db.records.fund || []).filter(function (r) { return !cutTax179[r.id]; });
        if (!(opt && opt.batch)) { try { rebaseCashSeries(); } catch (e) { } }
      }
      return null;
    }
    var tgt = existing[0];
    if (tgt) {
      tgt.date = rec.date || tgt.date;
      tgt.month = String(rec.date || '').slice(0, 7);
      tgt.title = '缴税 · ' + (rec.taxType || rec.title || '');
      tgt.amount = want;
      return tgt;
    }
    var flow = {
      id: newId('fund'), date: rec.date, month: String(rec.date || '').slice(0, 7),
      title: '缴税 · ' + (rec.taxType || rec.title || ''), party: rec.party || '税务局',
      dim: '流出', direction: '流出', amount: want, status: '已完成',
      // v173：默认账户以前写死 'G银行'（演示数据里的名字）。新账套缴一笔税，
      // 资金页就凭空多出一个「G银行」账户，跟其它自动流水（实收/实付都落「基本户」）也不一致。
      account: rec.account || '基本户', source: 'tax', sourceId: rec.id
    };
    db.records.fund.push(flow);
    if (!(opt && opt.batch)) { try { rebaseCashSeries(); } catch (e) { } }
    return flow;
  }
  function removeTaxFlow(id) {
    var before = (db.records.fund || []).length;
    var hitsTax179 = (db.records.fund || []).filter(function (r) { return r.source === 'tax' && r.sourceId === id; });
    hitsTax179.forEach(function (r) {
      if (typeof releaseFundRefs === 'function') {
        try { releaseFundRefs(r); } catch (e) { softFail('删除缴税流水时退回认领', e); }
      }
    });
    if (hitsTax179.length) {
      var cutTax179b = {};
      hitsTax179.forEach(function (r) { cutTax179b[r.id] = 1; });
      db.records.fund = (db.records.fund || []).filter(function (r) { return !cutTax179b[r.id]; });
    }
    if ((db.records.fund || []).length !== before) { rebaseCashSeries(); return true; }
    return false;
  }

  /* ---------- v230：工资单「已发放」联动资金流水 ----------
     为什么要有它：一人财务只做一笔「发工资」，工资单上填「已发放 8000」就以为钱付了。
     但以前这个字段只写进工资单，不生成资金流水 —— 现金不减、「平衡差额」凭空多出这一笔
     （走查里 12 月工资 8000：货币资金停在 155000、权益调整多 8000）。
     税单（上缴）走 syncTaxFlow，这里照抄同一套：工资单填了「已发放」金额，就替用户记一笔
     工资发放的流出；金额改小/清零/作废则摘掉。

     为什么不给「留空」也生成：v272 起 paidAmt 留空＝计提未发（payrollUnpaid / payrollPayable
     都按 amount − paidAmt 计未付额），凭证层对每条工资无条件 借6602/贷2211 计提。
     也就是说「留空」在账上就是「欠着没发」，此时不需要资金流水；用户真的发了钱，
     应当去「资金流水」记一笔，或在本单填「已发放」。边界因此很明确：
     **只有显式填了「已发放」金额才自动生成发放流水；留空＝未发，一律不动。**

     防双计：如果当月已经有一条「手录」的工资类流出（无 source、标题像工资/薪酬/奖金），
     说明用户自己记过这笔钱，就不再自动生成（与复式凭证层 09f 的 hasFlow 口径一致）。
     月级守卫只看手录流水，多部门同月多条工资单各自生成自己的流水，不会互相压制。 */
  function payrollFlowOf(id) {
    return (db.records.fund || []).filter(function (r) { return r.source === 'payroll' && r.sourceId === id; });
  }
  function manualWageFlowInMonth(month) {
    return (db.records.fund || []).some(function (r) {
      if (!r || r.source) return false;
      if (String(r.status || '') === '已作废') return false;
      if (String(r.date || '').slice(0, 7) !== month) return false;
      var dir = r.direction || r.dim || '';
      if (dir !== '流出' && dir !== 'out') return false;
      return /工资|薪酬|奖金/.test(String(r.title || ''));
    });
  }
  /* ---------- v277：收款单落地即生成资金流水 ----------
     以前收款单只走 refreshAppliedOf + syncCollected（冲应收、回写 income.collected），
     不建 fund —— 结果应收口径对了、现金不动（实测：收入单 1000 + 收款单 1000，
     收款后现金仍为期初 100000、资金台账 0 条），钱悄悄消失，而勾稽只报 warn 不 fail。
     这里对齐 syncActualFlow：收款单一落地就建一条 source='collect' 的流入流水，
     金额 = 收款单金额（含税点另收、含多收挂预收），凭证侧 postFundSplit 已按
     「冲掉往来 / 余款 / 税点」三段拆科目（1122 / 2203 / 2221），不用这里再拆。 */
  function collectFlowOf(id) {
    return (db.records.fund || []).filter(function (r) { return r.source === 'collect' && r.sourceId === id; });
  }
  function syncCollectFlow(rec, opt) {
    if (!rec) return null;
    /* v277：批量路径（flowBatch / batchDocImport）自己会在 addRecord 之后补建 fund，
       这里再建就重复了（实测：flowBatch 建出的收款单资金流水 2 条/笔、勾稽全挂）。
       非批量的直接 addRecord('collect') 走这里 —— 那正是以前漏掉、钱悄悄消失的路径。 */
    if (opt && opt.batch) return null;
    /* v277：催收单（recovered 明确填 0、钱没到账）不是收款，不能生成资金流水 ——
       否则「催收甲 5000」会凭空多一笔现金，v243 那条「催收单借 2241」的凭证也被冲掉。
       只有真的收了钱（recovered 未填按金额算、或填了正数）才建流水。 */
    if (!(settleBaseOf(rec, 'recovered') > 0.005)) return null;
    var batch = !!(opt && opt.batch);
    var want = round2(+rec.amount || 0);
    var existing = collectFlowOf(rec.id);
    if (want <= 0.005) {
      if (existing.length) {
        existing.forEach(function (r) {
          if (typeof releaseFundRefs === 'function') {
            try { releaseFundRefs(r); } catch (e) { softFail('摘除收款流水时退回认领', e); }
          }
        });
        var cutCol = {};
        existing.forEach(function (r) { cutCol[r.id] = 1; });
        db.records.fund = (db.records.fund || []).filter(function (r) { return !cutCol[r.id]; });
        if (!batch) { try { rebaseCashSeries(); } catch (e) { } }
      }
      return null;
    }
    var mm = String(rec.date || '').slice(0, 7);
    var target = existing[0];
    if (target) {
      /* v277：对齐 syncActualFlow 的 v181 —— 只改金额、没改日期时别把流水拽回单据日期 */
      var _keepDate = opt && opt.prevDate !== undefined && String(opt.prevDate) === String(rec.date || '');
      if (!_keepDate) target.date = rec.date || target.date;
      target.month = String(target.date || '').slice(0, 7);
      target.title = '收款 · ' + (rec.title || '');
      target.party = rec.party || target.party || '';
      target.dim = '流入';
      target.amount = want;
      target.source = 'collect';
      target.sourceId = rec.id;
      if (!batch) { try { rebaseCashSeries(); } catch (e) { } }
      return target;
    }
    var nr = {
      id: newId('fund'), month: mm, date: rec.date || '', title: '收款 · ' + (rec.title || ''),
      party: rec.party || '', dim: '流入', amount: want, status: '已完成',
      account: rec.account || '基本户', source: 'collect', sourceId: rec.id
    };
    db.records.fund = db.records.fund || [];
    db.records.fund.push(nr);
    if (!batch) { try { rebaseCashSeries(); } catch (e) { } }
    return nr;
  }
  /* v277：返回 [{rec, backup}] 以便删单撤销时逐字节还原自动流水及其认领 */
  function removeCollectFlow(id) {
    var hits = collectFlowOf(id);
    var out = [];
    hits.forEach(function (r) {
      var snap277 = JSON.parse(JSON.stringify(r));
      var bk277 = null;
      if (typeof releaseFundRefs === 'function') {
        try { bk277 = releaseFundRefs(r); } catch (e) { softFail('删除收款单时退回流水认领', e); }
      }
      out.push({ rec: snap277, backup: bk277 });
    });
    if (hits.length) {
      var cut = {};
      hits.forEach(function (r) { cut[r.id] = 1; });
      db.records.fund = (db.records.fund || []).filter(function (r) { return !cut[r.id]; });
      try { rebaseCashSeries(); } catch (e) { }
    }
    return out;
  }

  function syncPayrollFlow(rec, opt) {
    if (!rec) return null;
    var batch = !!(opt && opt.batch);
    var month = String(rec.date || '').slice(0, 7);
    var paidRaw = rec.paidAmt;
    var filled = paidRaw != null && paidRaw !== '';
    var want = filled ? round2(+paidRaw || 0) : 0;
    if (String(rec.status || '') === '已作废') want = 0;
    var existing = payrollFlowOf(rec.id);
    if (want <= 0.005) {
      /* 已发放改 0 / 清空 / 作废 → 摘掉自动流水 */
      if (existing.length) {
        existing.forEach(function (r) {
          if (typeof releaseFundRefs === 'function') {
            try { releaseFundRefs(r); } catch (e) { softFail('摘除工资流水时退回认领', e); }
          }
        });
        var cutWage230 = {};
        existing.forEach(function (r) { cutWage230[r.id] = 1; });
        db.records.fund = (db.records.fund || []).filter(function (r) { return !cutWage230[r.id]; });
        if (!batch) { try { rebaseCashSeries(); } catch (e) { } }
      }
      return null;
    }
    var tgt = existing[0];
    if (!tgt && manualWageFlowInMonth(month)) {
      /* 当月已经有手录的「工资发放」流水 → 用户自己记了这笔钱，不重复生成 */
      return null;
    }
    if (tgt) {
      tgt.date = rec.date || tgt.date;
      tgt.month = String(tgt.date || '').slice(0, 7);
      tgt.title = '工资发放 · ' + (rec.title || '');
      tgt.party = rec.party || tgt.party || '';
      tgt.amount = want;
      if (!batch) { try { rebaseCashSeries(); } catch (e) { } }
      return tgt;
    }
    var flow = {
      id: newId('fund'), date: rec.date || '', month: month,
      title: '工资发放 · ' + (rec.title || ''), party: rec.party || '',
      dim: '流出', direction: '流出', amount: want, status: '已完成',
      account: rec.account || '基本户', source: 'payroll', sourceId: rec.id
    };
    db.records.fund = db.records.fund || [];
    db.records.fund.push(flow);
    if (!batch) { try { rebaseCashSeries(); } catch (e) { } }
    return flow;
  }
  function removePayrollFlow(id) {
    var before = (db.records.fund || []).length;
    var hitsWage230 = payrollFlowOf(id);
    hitsWage230.forEach(function (r) {
      if (typeof releaseFundRefs === 'function') {
        try { releaseFundRefs(r); } catch (e) { softFail('删除工资流水时退回认领', e); }
      }
    });
    if (hitsWage230.length) {
      var cutWage230b = {};
      hitsWage230.forEach(function (r) { cutWage230b[r.id] = 1; });
      db.records.fund = (db.records.fund || []).filter(function (r) { return !cutWage230b[r.id]; });
    }
    if ((db.records.fund || []).length !== before) { rebaseCashSeries(); return true; }
    return false;
  }

  /* ---------- v8：期初余额按对账金额批量导入 / 导出 ---------- */
  var OPEN_ITEMS = [
    ['cash', '期初货币资金', '建账日库存现金 + 银行卡合计'],
    ['bank', '期初银行存款', '与货币资金保持一致（工作台合并为一个资金池）'],
    ['receivable', '期初应收账款', '建账日尚未收回的应收合计'],
    ['payable', '期初应付账款', '建账日尚未支付的应付合计'],
    ['assetOrig', '固定资产原值', '建账日固定资产原值合计'],
    ['assetDep', '累计折旧', '建账日已提折旧合计'],
    /* v220：会计给的期初表里这些科目都有，以前没地方填，只能并进未分配利润 —— 报表不真实 */
    ['taxPayable', '期初应交税费', '建账日欠着的增值税 / 所得税 / 个税等'],
    ['advance', '期初预收账款', '建账日已收钱、还没开单的预收'],
    ['prepaid', '期初预付账款', '建账日已付钱、货还没到的预付'],
    ['deposit', '期初其他应收款（押金）', '建账日押出去的押金 / 保证金'],
    ['advLoan', '期初其他应收款（借支）', '建账日员工借支还没还的部分'],
    ['payrollPayable', '期初应付职工薪酬', '建账日已计提、还没发的工资'],
    ['otherPayable', '期初其他应付款', '建账日其他应付（股东垫付等）'],
    ['shortLoan', '期初短期借款', '建账日还没还的银行 / 股东借款'],
    ['equity', '实收资本', '所有者投入的实收资本（资产负债表平衡用）'],
    ['taxRate', '所得税率(%)', '利润表估算所得税用，填 25 表示 25%']
  ];
  // 期初应收 / 应付的真身是「建账日之前的未结清单据」，
  // 而不是 db.opening 里那个静态数字——两者一旦不一致，用户改了这个数报表却不动。
  function openingLegacy(kind) {
    var bm = String((db.meta && db.meta.bookStart) || MONTH_START || '').slice(0, 7);
    var t = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      // 期初挂账单本身就是「建账日之前的余额」，不受 bookStart 日期过滤；
      // 其余单据只认建账月之前的，避免把当期业务算进期初。
      if (!r.init && String(r.date || '').slice(0, 7) >= bm) return;
      t += (+r.openAmt || 0);
    });
    return round2(t);
  }
  function openingValue(key) {
    var op = db.opening || {}, rep = db.reports || {};
    if (key === 'equity') return round2(+rep.equity || 0);
    if (key === 'taxRate') return Math.round(((+rep.taxRate || 0) * 100) * 100) / 100;
    if (key === 'receivable' || key === 'payable') return openingLegacy(key);
    return round2(+op[key] || 0);
  }
  function openingRows() {
    var rows = [['项目', '对账金额', '说明']];
    OPEN_ITEMS.forEach(function (it) { rows.push([it[1], openingValue(it[0]), it[2]]); });
    return rows;
  }
  function importOpening(rows) {
    var res = { ok: 0, applied: [], errors: [] };
    var patch = {};
    (rows || []).forEach(function (row, i) {
      if (!row || !row.length) return;
      var name = String(row[0] == null ? '' : row[0]).replace(/\s/g, '');
      if (!name || name === '项目') return;
      var amt = numOf(row[1]);
      if (!isFinite(amt)) { res.errors.push('第 ' + (i + 1) + ' 行「' + row[0] + '」金额无法识别'); return; }
      var hit = null;
      for (var j = 0; j < OPEN_ITEMS.length; j++) {
        var label = OPEN_ITEMS[j][1].replace(/\s/g, '');
        if (name === label || name.indexOf(label) === 0 || label.indexOf(name) === 0) { hit = OPEN_ITEMS[j]; break; }
      }
      if (!hit) { res.errors.push('第 ' + (i + 1) + ' 行「' + row[0] + '」不是可识别的期初项目'); return; }
      if (hit[0] === 'taxRate' && amt > 1.0001) amt = amt / 100;   // 填 25 就是 25%
      patch[hit[0]] = amt;
      res.applied.push(hit[1] + ' = ' + amt);
      res.ok++;
    });
    if (!res.ok) return res;
    // 工作台只有一个资金池：货币资金与银行存款是同一个数，谁给了值就同步给另一个
    if (patch.cash != null && patch.bank == null) patch.bank = patch.cash;
    else if (patch.bank != null && patch.cash == null) patch.cash = patch.bank;
    else if (patch.cash != null && patch.bank != null) patch.cash = patch.bank = patch.cash;
    res.applied = res.applied.map(function (t) {
      return t.replace(/^期初银行存款 = .*$/, '期初银行存款 = ' + round2(patch.bank || 0));
    });
    var opPatch = {}, repPatch = {};
    Object.keys(patch).forEach(function (k) {
      if (k === 'equity') repPatch.equity = patch[k];
      else if (k === 'taxRate') repPatch.taxRate = Math.max(0, Math.min(1, patch[k]));
      else opPatch[k] = patch[k];
    });
    if (Object.keys(opPatch).length) setOpening(opPatch);
    if (Object.keys(repPatch).length) {
      db.reports = Object.assign({}, db.reports || {}, repPatch);
      logAudit('opening', 'opening', null, { note: '期初参数按对账导入：' + res.applied.join(' / ') });
      save(true);
    }
    return res;
  }

  /* ---------- v8：应收 / 应付按对账金额批量导入 / 导出 ---------- */
  /* ---------------- v63：名称归一（「华东商贸」与「华东商贸有限公司」是同一家） ---------------- */
  // 去掉尾巴与括号，只留能认人的部分：全半角、空格、公司后缀、连接符都不算
  function partyKey(name) {
    var t = String(name == null ? '' : name);
    t = t.replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    t = t.replace(/\s+/g, '').replace(/[（(][^）)]*[）)]/g, '');
    t = t.replace(/(股份有限公司|有限责任公司|有限公司|集团公司|集团|公司)$/g, '');
    t = t.replace(/[\-—_·・,，.。]/g, '');
    return t.toLowerCase();
  }
  // 手动合并过的名字记在这里：老名字 → 正式名。导入时先查表，以后自动归到同一户
  function aliases() {
    db.aliases = db.aliases || {};
    return db.aliases;
  }
  function aliasOf(name) {
    var raw = String(name == null ? '' : name).trim();
    if (!raw) return '';
    var al = aliases();
    if (al[raw]) return al[raw];
    var k = partyKey(raw), hit = '';
    Object.keys(al).forEach(function (v) { if (!hit && partyKey(v) === k) hit = al[v]; });
    return hit;
  }
  function arApName(kind, r) {
    if (!r) return '';
    return String((kind === 'payable' ? (r.supplier || r.party) : (r.customer || r.party)) || '');
  }
  function arApRows(kind, month, party) {
    var head = kind === 'payable'
      ? ['供应商', '业务日期', '业务事项', '单据金额', '已付金额', '对账未付金额', '到期日', '单据ID']
      : ['客户', '业务日期', '业务事项', '单据金额', '已收金额', '对账未收金额', '约定回款日', '单据ID'];
    var rows = [head];
    var cut = month || '';
    var arr = (db.records[kind] || []).filter(function (r) {
      if (r.status === '已作废') return false;
      if (cut && String(r.date || '').slice(0, 7) > cut) return false;
      if (party && partyOf(r) !== party) return false;
      return true;
    }).sort(function (a, b) { return String(a.date || '') < String(b.date || '') ? -1 : 1; });
    arr.forEach(function (r) {
      var amt = round2(+r.amount || 0);
      var open = (r.openAmt == null) ? amt : round2(+r.openAmt || 0);
      var done = round2(Math.max(0, amt - open));
      rows.push([arApName(kind, r), r.date || '', r.title || '', amt, done, open, r.dueDate || '', r.id]);
    });
    return rows;
  }
  /* 单家往来对账单（v24）：期初余额 / 本期新增 / 本期已收 / 期末余额 / 账龄结构。
     口径：期初 = 起始月之前的单据金额 − 起始月之前落地的冲销；
           本期已收 = settledBy 里 at 落在区间内的金额（可能冲的是更早的单）。
     这样「期初 + 本期新增 − 本期已收 = 期末」恒成立，与应收页面的未收余额同源。 */
  function stmtSections(kind, party, fromMonth, toMonth) {
    var from = fromMonth || '';
    var to = toMonth || latestMonth() || '';
    var isPay = kind === 'payable';
    var docs = (db.records[kind] || []).filter(function (r) {
      return r.status !== '已作废' && (!party || partyOf(r) === party) && (!to || String(r.date || '').slice(0, 7) <= to);
    }).sort(function (a, b) { return String(a.date || '') < String(b.date || '') ? -1 : 1; });
    // 冲销落地月份：settledBy 里的 at 是 v16 之后才有的；老数据和演示数据只有 collect 单号，
    // 就顺着单号找那张收款/付款单的日期，再退回单据自身月份（保证五段式恒闭合）。
    var collectMon = {};
    (db.records[kind === 'payable' ? 'pay' : 'collect'] || []).forEach(function (c) {
      collectMon[c.id] = String(c.date || '').slice(0, 7);
    });
    function settleMonthOf(x, docDate) {
      var at = String(x.at || '').slice(0, 7);
      if (at) return at;
      if (x.collect && collectMon[x.collect]) return collectMon[x.collect];
      return String(docDate || '').slice(0, 7);
    }
    var opening = 0, added = 0, cash = 0, rows = [];
    docs.forEach(function (r) {
      var m = String(r.date || '').slice(0, 7);
      var amt = round2(+r.amount || 0);
      var settledIn = 0, settledBefore = 0;
      (r.settledBy || []).forEach(function (x) {
        var at = settleMonthOf(x, r.date);
        var a = round2(+x.amt || 0);
        if (from && at < from) settledBefore = round2(settledBefore + a);
        else if ((!from || at >= from) && at <= to) settledIn = round2(settledIn + a);
      });
      // 没有 settledBy 明细的老数据：用 openAmt 反推（截止到 to 的已收）
      if (!(r.settledBy || []).length) {
        var open = (r.openAmt == null) ? amt : round2(+r.openAmt || 0);
        var done = round2(Math.max(0, amt - open));
        if (from && m < from) { settledBefore = done; }
        else { settledIn = done; }
      }
      if (from && m < from) opening = round2(opening + amt - settledBefore);
      else if (m <= to) added = round2(added + amt);
      // 区间内的冲销都算「本期已收」，哪怕冲的是更早月份的单（否则期末对不上账面）
      cash = round2(cash + settledIn);
      // 截至期末的未结清额（历史期间不能用今天的 openAmt，否则账龄与期末对不上）
      var openAsOf = (r.settledBy || []).length
        ? round2(Math.max(0, amt - settledBefore - settledIn))
        : (r.openAmt == null ? amt : round2(+r.openAmt || 0));
      rows.push({
        date: r.date || '', month: m, title: r.title || '', amount: amt,
        cash: settledIn, open: (r.openAmt == null ? amt : round2(+r.openAmt || 0)),
        openAsOf: openAsOf, due: r.dueDate || '', id: r.id
      });
    });
    var closing = round2(opening + added - cash);
    // 账龄：按期末仍未结清的单据，以到期日（没填就用业务日期）分桶
    var aging = { notDue: 0, d30: 0, d60: 0, d90: 0, over90: 0 };
    rows.forEach(function (r) {
      var open = r.openAsOf;
      if (open <= 0.005) return;
      var base = r.due || r.date || '';
      var days = base ? Math.floor((new Date(to + '-28T00:00:00') - new Date(String(base).slice(0, 10) + 'T00:00:00')) / 86400000) : 0;
      if (!base || days <= 0) aging.notDue = round2(aging.notDue + open);
      else if (days <= 30) aging.d30 = round2(aging.d30 + open);
      else if (days <= 60) aging.d60 = round2(aging.d60 + open);
      else if (days <= 90) aging.d90 = round2(aging.d90 + open);
      else aging.over90 = round2(aging.over90 + open);
    });
    return {
      party: party || '', kind: kind, isPay: isPay, from: from, to: to,
      opening: opening, added: added, cash: cash, closing: closing,
      count: rows.length, rows: rows, aging: aging
    };
  }

  function importArAp(kind, rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { matched: 0, updated: 0, created: 0, skipped: 0, totalOpen: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    var arr = db.records[kind] || (db.records[kind] = []);
    var byId = {};
    arr.forEach(function (r) { byId[r.id] = r; });
    var isPay = kind === 'payable';
    // 对账差额从哪个月开始生效：默认算到「当前账期」（最近一个有数据的月份）
    var cutMonth = opt.month || latestMonth() || '';
    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      function get(names) {
        for (var j = 0; j < names.length; j++) {
          var idx = head.indexOf(names[j]);
          if (idx >= 0) return row[idx];
        }
        // 再按前缀模糊匹配一次（导入的表格列名常带括号说明）
        for (var q = 0; q < names.length; q++) {
          for (var h = 0; h < head.length; h++) {
            if (head[h] && head[h].indexOf(names[q]) === 0) return row[h];
          }
        }
        return '';
      }
      var id = String(get(['单据ID', '单据Id', 'ID']) || '').trim();
      var name = String(get(isPay ? ['供应商', '往来单位', '业务对象'] : ['客户', '往来单位', '业务对象']) || '').trim();
      var date = normDate(get(['业务日期', '日期']));
      var title = String(get(['业务事项', '摘要', '事项']) || '').trim();
      var amtIn = numOf(get(['单据金额', '金额', '原金额']));
      var openIn = numOf(get(['对账未付金额', '对账未收金额', '未付余额', '未收余额', '未结金额', '对账金额']));
      if (!isFinite(openIn)) { res.errors.push('第 ' + ln + ' 行：对账余额无法识别'); return; }
      if (openIn < 0) { res.errors.push('第 ' + ln + ' 行：对账余额不能为负'); return; }
      var rec = id ? byId[id] : null;
      if (!rec && name && isFinite(amtIn)) {
        var cands = arr.filter(function (r) {
          if (r.status === '已作废') return false;
          if (arApName(kind, r) !== name) return false;
          if (Math.abs((+r.amount || 0) - amtIn) > 0.005) return false;
          if (date && String(r.date || '') !== date) return false;
          return true;
        });
        if (!cands.length && !date) {
          cands = arr.filter(function (r) {
            if (r.status === '已作废') return false;
            return arApName(kind, r) === name && Math.abs((+r.amount || 0) - amtIn) <= 0.005;
          });
        }
        rec = cands[0];
      }
      if (rec) {
        res.matched++;
        if (isFinite(amtIn) && amtIn > 0.005 && Math.abs((+rec.amount || 0) - amtIn) > 0.005) {
          rec.amount = round2(amtIn);
        }
        var total = round2(+rec.amount || 0);
        if (openIn > total + 0.005) {
          // 对账余额比单据金额还大，说明单据金额本身记错了，按对账金额为准
          rec.amount = round2(openIn);
          total = rec.amount;
        }
        /* v183 Step1：openAmt 由链接派生 —— 把「对账给定未结额」翻译成一条 adj 链接
           （生效月 = cutMonth，与老口径 settleAt 一致），再写 paid，顺序别反：
           链接记超时 trimDocClaims 会先退回（并扣 paid），之后按对账值重定 paid。 */
        forceOpenByLinks(rec, openIn, cutMonth, kind);
        rec.settleAt = cutMonth;
        if (isPay) rec.paid = round2(Math.max(0, total - openIn));
        if (openIn <= 0.005) { rec.openAmt = 0; if (rec.status !== '已作废') rec.status = '已完成'; }
        else if (rec.status === '已完成') rec.status = '处理中';
        res.updated++;
        res.totalOpen = round2(res.totalOpen + openIn);
      } else {
        if (opt.create === false) { res.skipped++; return; }
        if (!name) { res.errors.push('第 ' + ln + ' 行：缺往来单位，无法新建挂账单'); return; }
        var amtNew = (isFinite(amtIn) && amtIn > 0.005) ? amtIn : openIn;
        if (openIn > amtNew + 0.005) amtNew = openIn;
        var nr = {
          id: newId(kind), date: date || (opt.month ? opt.month + '-01' : (latestMonth() + '-01')),
          month: (date || (opt.month ? opt.month + '-01' : latestMonth() + '-01')).slice(0, 7),
          title: title || ('对账挂账 · ' + name),
          party: name, dim: (db.dims[kind] || ['其他'])[0],
          amount: round2(amtNew), openAmt: round2(openIn), status: openIn <= 0.005 ? '已完成' : '处理中',
          init: true
        };
        if (openIn < amtNew - 0.005) nr.settleAt = cutMonth;
        if (isPay) { nr.supplier = name; nr.paid = round2(Math.max(0, amtNew - openIn)); }
        else { nr.customer = name; }
        if (openIn < amtNew - 0.005) forceOpenByLinks(nr, openIn, cutMonth, kind);
        arr.push(nr);
        byId[nr.id] = nr;
        res.created++;
        res.totalOpen = round2(res.totalOpen + openIn);
      }
    });
    if (res.updated || res.created) {
      rebuildRecvPaySeries();
      rebuildMonths();
      logAudit('arap', kind, null, {
        note: '对账导入：匹配 ' + res.matched + ' 条，更新 ' + res.updated + ' 条，新建 ' + res.created + ' 条，期末未结 ' + num(res.totalOpen)
      });
      save(true);
    }
    return res;
  }


  /* ---------- v205：往来单位对账表（一行一家：导出 → 填对账金额 → 导回） ----------
     跟「应收/应付对账表」（一行一张单）是两条入口、同一个口径：
     这里一行就是一个客户/供应商，「对账应收 / 对账应付」填的是
     「对方对账单上写这家还欠多少 / 我们还欠这家多少」的**余额**。
     导回只调这家的未结余额（差额从 opt.month 起生效）：
       对账数 < 账面 → 从最老的未结单起逐张冲（跟收款自动冲销同一个顺序）
       对账数 > 账面 → 差额新建一张「对账挂账」单（init，跟对账表匹配不到时新建挂账一个口径）
     不动单据金额、不进收入成本；「客户与供应商」页上的应收/应付余额就是调完的结果。 */
  function partyReconRows() {
    var rows = [['往来单位', '应收余额', '应付余额', '对账应收', '对账应付', '备注']];
    partyBook().forEach(function (x) {
      rows.push([x.name, round2(+x.ar || 0), round2(+x.ap || 0), '', '', '']);
    });
    return rows;
  }

  function importPartyRecon(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { matched: 0, adjusted: 0, unchanged: 0, created: 0, skipped: 0, arDelta: 0, apDelta: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    var cutMonth = /^\d{4}-\d{2}$/.test(String(opt.month || '')) ? String(opt.month) : (latestMonth() || latestMonth());
    var book = {};
    partyBook().forEach(function (x) { book[x.name] = 1; });
    var stat = { receivable: { adjusted: 0, created: 0, delta: 0 }, payable: { adjusted: 0, created: 0, delta: 0 } };

    function colOf(names) {
      for (var j = 0; j < names.length; j++) {
        var idx = head.indexOf(names[j]);
        if (idx >= 0) return idx;
      }
      // 再按前缀模糊匹配一次（导入的表格列名常带括号说明）
      for (var q = 0; q < names.length; q++) {
        for (var h = 0; h < head.length; h++) {
          if (head[h] && head[h].indexOf(names[q]) === 0) return h;
        }
      }
      return -1;
    }
    var iName = colOf(['往来单位', '客户/供应商', '单位名称', '名称', '客户', '供应商']);
    var iAr = colOf(['对账应收', '对账应收余额', '应收对账']);
    var iAp = colOf(['对账应付', '对账应付余额', '应付对账']);
    if (iName < 0 || (iAr < 0 && iAp < 0)) {
      res.errors.push('表头没认出来：要有「往来单位」列，以及「对账应收 / 对账应付」至少一列（导出的表直接改那两列就行）');
      return res;
    }

    function openOf(r) { return round2(r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)); }
    function partyOpen(kind, name) {
      var t = 0;
      (db.records[kind] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        if (normParty(partyOf(r)) !== name) return;
        t = round2(t + openOf(r));
      });
      return round2(t);
    }
    function applyTarget(kind, name, target) {
      var arr = db.records[kind] || (db.records[kind] = []);
      var isPay = kind === 'payable';
      var cur = partyOpen(kind, name);
      var diff = round2(target - cur);
      if (Math.abs(diff) <= 0.005) return false;
      if (diff < 0) {
        // 对账数比账面小：从最老的未结单起逐张往下冲，先冲完先老的单
        var need = round2(-diff);
        var docs = arr.filter(function (r) {
          return r.status !== '已作废' && normParty(partyOf(r)) === name;
        }).sort(function (a, b) {
          var da = String(a.date || ''), dbb = String(b.date || '');
          if (da !== dbb) return da < dbb ? -1 : 1;
          return String(a.id || '') < String(b.id || '') ? -1 : 1;
        });
        docs.forEach(function (r) {
          if (need <= 0.005) return;
          var o = openOf(r);
          if (o <= 0.005) return;
          var cut = round2(Math.min(o, need));
          var newOpen = round2(o - cut);
          forceOpenByLinks(r, newOpen, cutMonth, kind);
          r.settleAt = cutMonth;
          if (isPay) r.paid = round2(Math.max(0, (+r.amount || 0) - newOpen));
          if (newOpen <= 0.005) { if (r.status !== '已作废') r.status = '已完成'; }
          else if (r.status === '已完成') r.status = '处理中';
          need = round2(need - cut);
        });
      } else {
        // 对账数比账面大：差额新建一张「对账挂账」单（只挂余额，不算收入/成本）
        var nr = {
          id: newId(kind), date: cutMonth + '-01', month: cutMonth.slice(0, 7),
          title: '对账挂账 · ' + name, party: name, dim: (db.dims[kind] || ['其他'])[0],
          amount: diff, openAmt: diff, status: '处理中', init: true
        };
        if (isPay) { nr.supplier = name; nr.paid = 0; } else { nr.customer = name; }
        arr.push(nr);
        res.created++;
        stat[kind].created++;
      }
      stat[kind].adjusted++;
      stat[kind].delta = round2(stat[kind].delta + diff);
      return true;
    }

    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      var nmRaw = String(row[iName] == null ? '' : row[iName]).trim();
      var arRaw = iAr >= 0 ? String(row[iAr] == null ? '' : row[iAr]).trim() : '';
      var apRaw = iAp >= 0 ? String(row[iAp] == null ? '' : row[iAp]).trim() : '';
      if (!nmRaw) {
        if (arRaw || apRaw) res.errors.push('第 ' + ln + ' 行：缺往来单位，不知道改哪一家');
        return;
      }
      if (!arRaw && !apRaw) { res.skipped++; return; }
      var name = normParty(nmRaw);
      if (!book[name]) {
        res.errors.push('第 ' + ln + ' 行：往来单位「' + nmRaw + '」不在「客户与供应商」里 —— 名字要和那页一致');
        return;
      }
      res.matched++;
      var changed = false;
      if (arRaw) {
        var ta = numOf(arRaw);
        if (!isFinite(ta)) res.errors.push('第 ' + ln + ' 行：对账应收「' + arRaw + '」不是数字');
        else if (ta < 0) res.errors.push('第 ' + ln + ' 行：对账应收不能是负数');
        else if (applyTarget('receivable', name, round2(ta))) changed = true;
      }
      if (apRaw) {
        var tp = numOf(apRaw);
        if (!isFinite(tp)) res.errors.push('第 ' + ln + ' 行：对账应付「' + apRaw + '」不是数字');
        else if (tp < 0) res.errors.push('第 ' + ln + ' 行：对账应付不能是负数');
        else if (applyTarget('payable', name, round2(tp))) changed = true;
      }
      if (changed) res.adjusted++; else res.unchanged++;
    });
    res.arDelta = stat.receivable.delta;
    res.apDelta = stat.payable.delta;
    if (res.adjusted || res.created) {
      dropIndex();   // 改完再推一次修订号：让 partyBook / 余额序列这些按 dataRev 缓存的读数看到新数
      rebuildRecvPaySeries();
      rebuildMonths();
      ['receivable', 'payable'].forEach(function (k) {
        if (!stat[k].adjusted && !stat[k].created) return;
        logAudit('arap', k, null, {
          note: '往来单位对账表导入：' + (k === 'payable' ? '应付' : '应收') + '调整 ' + stat[k].adjusted + ' 家（新建挂账 ' + stat[k].created + ' 条，净变动 ' + num(stat[k].delta) + '）'
        });
      });
      save(true);
    }
    return res;
  }


  /* 月度对账：一行一个客户/供应商，两列金额 ——
     「本期应收/应付」按对账金额建单据，「本期实收/实付」按实际收付金额建收款/付款并自动冲销，
     两者之差自然留在未结余额里（客户少付、暂未付都看得见）。 */
  /* v79：这个月是不是已经用「月度对账」导过了 —— 导入前先问一句，
     让人知道「再导一遍不会算两遍、但也不会有新数据」，而不是导完才发现全是重复。 */
  function monthlyReconDone(kind, month) {
    kind = kind === 'payable' ? 'payable' : 'receivable';
    month = month || '';
    var out = { kind: kind, month: month, count: 0, parties: [], amount: 0 };
    if (!/^\d{4}-\d{2}$/.test(month)) return out;
    (db.records[kind] || []).forEach(function (r) {
      var hit = (r.src === 'monthlyRecon' && r.stmtMonth === month) ||
        (r.title === '月度对账 · ' + month + ' · ' + r.party);
      if (!hit) return;
      out.count++;
      out.amount = round2(out.amount + (+r.amount || 0));
      if (out.parties.indexOf(r.party) < 0) out.parties.push(r.party);
    });
    return out;
  }

  function importMonthlyRecon(kind, rows, opt) {
    dropIndex();
    opt = opt || {};
    var isPay = kind === 'payable';
    var res = { lines: 0, ar: 0, cash: 0, arTotal: 0, cashTotal: 0, gap: 0, created: [], pays: [], errors: [], detail: [], skipped: 0 };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    function findCol(names) {
      for (var i = 0; i < names.length; i++) {
        for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
      }
      for (var q = 0; q < names.length; q++) {
        for (var h = 0; h < head.length; h++) if (head[h] && head[h].indexOf(names[q]) === 0) return h;
      }
      return -1;
    }
    var cName = findCol(isPay ? ['供应商', '往来单位', '单位名称', '客户'] : ['客户', '往来单位', '单位名称', '供应商']);
    var cAr = findCol(isPay ? ['本期应付', '应付金额', '本期金额', '对账金额', '金额'] : ['本期应收', '应收金额', '本期金额', '对账金额', '金额']);
    var cCash = findCol(isPay ? ['本期实付', '实付金额', '实际付款', '实际支付', '已付金额'] : ['本期实收', '实收金额', '实际收款', '实际收到', '已收金额']);
    var cDate = findCol(['业务日期', '日期']);
    var cDue = findCol(['约定回款日', '约定付款日', '到期日']);
    if (cName < 0) return { errors: ['表头里找不到「' + (isPay ? '供应商' : '客户') + '」列'], lines: 0, ar: 0, cash: 0, arTotal: 0, cashTotal: 0, gap: 0, created: [], pays: [] };
    if (cAr < 0 && cCash < 0) return { errors: ['表头里找不到「本期应收/应付」或「本期实收/实付」列'], lines: 0, ar: 0, cash: 0, arTotal: 0, cashTotal: 0, gap: 0, created: [], pays: [] };
    var month = opt.month || latestMonth() || '';
    var baseDate = opt.date || (month ? month + '-28' : (latestMonth() + '-28'));

    /* v79：重复导入保护。
       同一份月度对账表再导一次，以前会再建一遍应收单、再记一遍回款和资金流水 ——
       应收直接翻倍，而且表面上完全看不出来（标题一样、日期一样、状态一样）。
       这里按「这个月 · 这一家 · 这个金额」查已有数据，逐部分比对：
         · 应收部分：已有一张同额单据 → 跳过；已有但金额不同 → 也跳过并说明，避免同一家挂两张
         · 回款部分：已有同额回款 / 资金流水 → 跳过
       opt.force = true 时不查重（用户明确要重导时用）。 */
    var prevAr = {}, prevCash = {};
    if (!opt.force) {
      (db.records[kind] || []).forEach(function (r) {
        var hit = (r.src === 'monthlyRecon' && r.stmtMonth === month) ||
          (r.title === '月度对账 · ' + month + ' · ' + r.party);
        if (!hit) return;
        (prevAr[r.party] = prevAr[r.party] || []).push(round2(+r.amount || 0));
      });
      ['collect', 'fund'].forEach(function (fk) {
        (db.records[fk] || []).forEach(function (r) {
          var hit = (r.src === 'monthlyRecon' && r.stmtMonth === month) ||
            (r.title === (isPay ? '付款' : '回款') + ' · ' + month + ' · ' + r.party);
          if (!hit) return;
          (prevCash[r.party] = prevCash[r.party] || []).push(round2(+r.amount || 0));
        });
      });
    }
    res.dup = 0; res.dupRows = [];
    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      // v43：整行都空（模板里预留的空白行）直接跳过，不报「缺名称」——
      // 模板现在会预留 5 行空白给人填新客户，报错会把真错误淹掉。
      var allBlank = row.every(function (c) { return String(c == null ? '' : c).trim() === ''; });
      if (allBlank) { res.skipped = (res.skipped || 0) + 1; return; }
      var name = String(row[cName] == null ? '' : row[cName]).trim();
      if (!name) { res.errors.push('第 ' + ln + ' 行：缺' + (isPay ? '供应商' : '客户') + '名称'); return; }
      var arAmt = cAr >= 0 ? numOf(row[cAr]) : 0;
      var cashAmt = cCash >= 0 ? numOf(row[cCash]) : 0;
      if (!isFinite(arAmt)) arAmt = 0;
      if (!isFinite(cashAmt)) cashAmt = 0;
      // v43：没填金额的行是「这家这个月没对账」，不是错误。以前会累计成一条错误，
      // 模板预填 70 家客户名之后会冒出 70 条「应收和实收都为空」的错误，把真正的错误淹掉。
      if (arAmt <= 0 && cashAmt <= 0) { res.skipped = (res.skipped || 0) + 1; return; }
      var date = (cDate >= 0 ? normMonthDate(row[cDate], month) : '') || baseDate;
      var due = cDue >= 0 ? normMonthDate(row[cDue], month) : '';
      res.lines++;
      var dLine = { name: name, ar: round2(arAmt), cash: round2(cashAmt), diff: round2(arAmt - cashAmt), date: date };
      res.detail.push(dLine);
      var pa = prevAr[name] || [];
      if (arAmt > 0 && pa.indexOf(round2(arAmt)) >= 0) {
        // 同额已在：这就是重复导入，跳过，不建第二张
        res.dup++;
        res.dupRows.push({ line: ln, name: name, why: '本月已有同额' + (isPay ? '应付' : '应收') + '单' });
      } else if (arAmt > 0 && pa.length) {
        // 金额不同：同一家本月已有月度对账单，再建一张就是两张并存
        res.dup++;
        res.dupRows.push({ line: ln, name: name, why: '本月已有' + (isPay ? '应付' : '应收') + '单 ' + num(pa[0]) + '，本次 ' + num(arAmt) + ' 不同' });
      } else if (arAmt > 0) {
        var doc = {
          date: date, title: '月度对账 · ' + month + ' · ' + name, party: name,
          src: 'monthlyRecon', stmtMonth: month,
          dim: (db.dims[kind] || ['其他'])[0], amount: round2(arAmt), openAmt: round2(arAmt), status: '处理中'
        };
        if (isPay) { doc.supplier = name; doc.paid = 0; } else { doc.customer = name; }
        if (due) doc.dueDate = due;
        var saved = addRecord(kind, doc, { batch: true, silent: true, noUndo: true });
        if (!saved) res.errors.push('第 ' + ln + ' 行：' + date.slice(0, 7) + ' 已关账，' + (isPay ? '应付' : '应收') + '未建');
        else { res.created.push({ mod: kind, rec: JSON.parse(JSON.stringify(saved)) }); res.ar++; res.arTotal = round2(res.arTotal + arAmt); }
      }
      var pc = prevCash[name] || [];
      if (cashAmt > 0 && pc.indexOf(round2(cashAmt)) >= 0) {
        // 同额回款/付款已记过：钱不能再记一遍，连环冲销也要停手
        res.dup++;
        res.dupRows.push({ line: ln, name: name, why: '本月已有同额' + (isPay ? '付款' : '回款') });
      } else if (cashAmt > 0) {
        var cashRec = null;
        if (isPay) {
          res.cash++; res.cashTotal = round2(res.cashTotal + cashAmt);
        } else {
          var c = addRecord('collect', {
            date: date, title: '回款 · ' + month + ' · ' + name, party: name,
            amount: round2(cashAmt), recovered: round2(cashAmt), status: '已完成'
          }, { batch: true, silent: true, noUndo: true });
          if (!c) res.errors.push('第 ' + ln + ' 行：' + date.slice(0, 7) + ' 已关账，回款未记');
          else { cashRec = c; res.created.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(c)) }); res.cash++; res.cashTotal = round2(res.cashTotal + cashAmt); }
        }
        /* v252：这笔流水跟上面那张收款单是同一件事，带上链接（source + sourceId）。
           不带链接时：收款单被当成「无对应流水」挂 其他应付款（借2241 贷1122），
           流动又按标题「回款」贷一次 1122 —— 应收被扣两遍（实测 6 万对账、2.8 万回款 → 应收 6.4 万，应为 3.2 万）。
           应付侧：payPayable 的链接是 adj，没有付款单，流水只标 source=payable 让凭证按 2202 认。 */
        var f = addRecord('fund', {
          date: date, title: (isPay ? '付款 · ' : '回款 · ') + month + ' · ' + name, party: name,
          dim: isPay ? '流出' : '流入', amount: round2(cashAmt), status: '已完成', account: '基本户', cashFlow: '经营',
          source: isPay ? 'payable' : 'collect', sourceId: isPay ? undefined : (cashRec ? cashRec.id : undefined)
        }, { batch: true, silent: true, noUndo: true });
        if (f) {
          res.created.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(f)) });
          /* v252：付款不再写 adj 链接，而是「流水认领」到应付单（settledBy 记 fund 链接）。
             模块与凭证都只按这一笔流水算一次；adj 只留给真正的对账差额（对账导入/抹零）。
             以前 adj+流水同时存在，凭证把同一笔付款记了两遍 2202。 */
          if (isPay && cashAmt > 0.005) {
            var left = round2(cashAmt);
            var pool = (db.records.payable || []).filter(function (r) {
              return r.status !== '已作废' && (+r.openAmt || 0) > 0.005 && (r.supplier || r.party) === name;
            }).sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
            for (var pi = 0; pi < pool.length && left > 0.005; pi++) {
              var take = round2(Math.min(+pool[pi].openAmt || 0, left));
              if (take <= 0.005) continue;
              var cl = claimFlow(f.id, 'payable', pool[pi].id, take);
              if (cl && cl.ok !== false) { res.pays = res.pays.concat([{ id: pool[pi].id, amt: take, date: pool[pi].date, title: pool[pi].title, party: name }]); left = round2(left - take); }
            }
          }
        }
      }
    });
    res.gap = round2(res.arTotal - res.cashTotal);
    res.detail.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    if (res.created.length || res.pays.length) {
      pushUndo({ type: 'monthlyRecon', created: res.created, pays: res.pays, label: '月度对账导入' });
      // v78：应收/应付/收款单都走 batch，逐条重算被跳过 —— 一次补齐（含回款重算与落盘）。
      afterBatch();
      logAudit('arap', kind, null, {
        note: '月度对账导入：' + res.lines + ' 行，' + (isPay ? '应付' : '应收') + ' ' + num(res.arTotal) + '，' + (isPay ? '实付' : '实收') + ' ' + num(res.cashTotal)
      });
      save(true);
    }
    return res;
  }

  /* 期初挂账：一行一个客户/供应商（客户 / 金额 / 约定回款日），直接生成 init 挂账单。
     期初应收应付的真身就是这些 init 单据（见 openingLegacy），所以按客户导入才是正路。 */
  // ---- v61：期初余额模板包（新开账套一次导完：货币资金 + 应收 + 应付 + 固定资产）----
  var OPENING_PACK = {
    money: ['货币资金', '现金及银行存款', '现金银行', '资金'],
    receivable: ['应收', '应收期初', '客户', '期初应收'],
    payable: ['应付', '应付期初', '供应商', '期初应付'],
    fixed: ['固定资产', '设备', '期初固定资产']
  };
  var OPENING_HEAD = {
    money: ['账户', '金额', '备注'],
    receivable: ['客户', '金额', '约定回款日', '备注'],
    payable: ['供应商', '金额', '约定付款日', '备注'],
    fixed: ['资产名称', '原值', '累计折旧', '备注']
  };
  function openingSheetKind(name) {
    var n = String(name == null ? '' : name).replace(/\s/g, '');
    var hit = '';
    Object.keys(OPENING_PACK).forEach(function (k) {
      if (hit) return;
      OPENING_PACK[k].forEach(function (w) { if (!hit && n.indexOf(w) >= 0) hit = k; });
    });
    return hit;
  }
  function openingPackAoaToRows(sheets) {
    return (sheets || []).map(function (sh) {
      var kind = openingSheetKind(sh.name);
      return { name: sh.name, kind: kind, aoa: sh.aoa || [] };
    }).filter(function (x) { return !!x.kind; });
  }
  /* 一次导完期初：货币资金/固定资产 → opening 数字；应收/应付 → 按往来单位挂账。
     dry 只预览不动库。 */
  function importOpeningPack(sheets, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: true, dry: !!opt.dry, sheets: [], applied: [], errors: [],
      money: { accounts: [], total: 0 }, fixed: { orig: 0, dep: 0, items: 0 },
      recv: { created: 0, skipped: 0, total: 0, errors: [] },
      pay: { created: 0, skipped: 0, total: 0, errors: [] } };
    var rows = openingPackAoaToRows(sheets);
    if (!rows.length) {
      res.ok = false;
      res.errors.push('没认出一张能导的表：sheet 名要含「货币资金 / 应收 / 应付 / 固定资产」之一');
      return res;
    }
    var bookStart = String((db.meta && db.meta.bookStart) || MONTH_START || '').slice(0, 7);
    rows.forEach(function (sh) {
      var aoa = sh.aoa || [];
      var head = (aoa[0] || []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
      function col(names) {
        for (var i = 0; i < names.length; i++) for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
        for (var q = 0; q < names.length; q++) for (var h = 0; h < head.length; h++) if (head[h] && head[h].indexOf(names[q]) === 0) return h;
        return -1;
      }
      var label = { money: '货币资金', receivable: '应收', payable: '应付', fixed: '固定资产' }[sh.kind];
      var stat = { name: sh.name, kind: sh.kind, label: label, rows: Math.max(0, aoa.length - 1), ok: true };
      if (sh.kind === 'money') {
        var cAcc = col(['账户', '开户行', '名称', '账号']), cAmt = col(['金额', '期初余额', '余额']);
        if (cAmt < 0) { stat.ok = false; res.errors.push('「' + sh.name + '」找不到「金额」列'); }
        else {
          for (var i = 1; i < aoa.length; i++) {
            var r = aoa[i] || [];
            var acc = String(r[cAcc >= 0 ? cAcc : 0] == null ? '' : r[cAcc >= 0 ? cAcc : 0]).trim();
            var amt = numOf(r[cAmt]);
            if (!acc && !(amt > 0)) continue;
            res.money.accounts.push({ name: acc || ('账户' + i), amount: round2(amt) });
            res.money.total = round2(res.money.total + amt);
          }
        }
      } else if (sh.kind === 'fixed') {
        var cName = col(['资产名称', '名称', '设备']), cOrig = col(['原值', '金额', '买入价']), cDep = col(['累计折旧', '已折旧', '折旧']);
        if (cOrig < 0) { stat.ok = false; res.errors.push('「' + sh.name + '」找不到「原值」列'); }
        else {
          for (var j2 = 1; j2 < aoa.length; j2++) {
            var r2 = aoa[j2] || [];
            var nm = String(r2[cName >= 0 ? cName : 0] == null ? '' : r2[cName >= 0 ? cName : 0]).trim();
            var ov = numOf(r2[cOrig]);
            var dv = cDep >= 0 ? numOf(r2[cDep]) : 0;
            if (!nm && !(ov > 0)) continue;
            res.fixed.orig = round2(res.fixed.orig + ov);
            res.fixed.dep = round2(res.fixed.dep + dv);
            res.fixed.items++;
          }
        }
      } else {
        // 应收 / 应付：交给按往来单位挂账的老逻辑，保证期初挂账单据一致
        var kind = sh.kind;
        if (opt.dry) {
          var cA = col(['金额', '对账金额', '期初金额', '余额']);
          var cN = col(kind === 'payable' ? ['供应商', '往来单位', '客户'] : ['客户', '往来单位', '供应商']);
          var cnt = 0, sum = 0;
          for (var i2 = 1; i2 < aoa.length; i2++) {
            var rr = aoa[i2] || [];
            var nm2 = String(rr[cN >= 0 ? cN : 0] == null ? '' : rr[cN >= 0 ? cN : 0]).trim();
            var av = cA >= 0 ? numOf(rr[cA]) : 0;
            if (!nm2 || !(av > 0.005)) continue;
            cnt++; sum = round2(sum + av);
          }
          if (kind === 'receivable') { res.recv.created = cnt; res.recv.total = sum; }
          else { res.pay.created = cnt; res.pay.total = sum; }
        } else {
          var got = importPartyOpening(kind, aoa, { month: bookStart });
          var tgt = kind === 'receivable' ? res.recv : res.pay;
          tgt.created = got.created || 0;
          tgt.skipped = got.skipped || 0;
          tgt.total = round2(got.total || 0);
          tgt.errors = got.errors || [];
          if (tgt.errors && tgt.errors.length) res.errors = res.errors.concat(tgt.errors);
        }
      }
      res.sheets.push(stat);
    });
    if (!opt.dry) {
      var patch = {};
      if (res.money.accounts.length) { patch.cash = res.money.total; patch.bank = res.money.total; }
      if (res.fixed.items) { patch.assetOrig = res.fixed.orig; patch.assetDep = res.fixed.dep; }
      if (Object.keys(patch).length) setOpening(patch);
      if (res.recv.created || res.pay.created) {
        // 按客户/供应商挂账之后，原来那张「期初往来」汇总挂账单必须撤掉，
        // 否则期初 = 汇总单 + 各家挂账，两边加起来翻倍（实测 76 万 + 7 万 = 83 万）。
        ['receivable', 'payable'].forEach(function (k) {
          var agg = k === 'receivable' ? 'init-recv' : 'init-pay';
          db.records[k] = (db.records[k] || []).filter(function (r) { return r.id !== agg; });
        });
        var recvSum = 0, paySum = 0;
        (db.records.receivable || []).forEach(function (r) { if (r.init && r.status !== '已作废') recvSum += +r.openAmt || 0; });
        (db.records.payable || []).forEach(function (r) { if (r.init && r.status !== '已作废') paySum += +r.openAmt || 0; });
        // 直接写 opening，不走 setOpening：那条路会再补一张汇总挂账单，又翻倍
        db.opening = db.opening || {};
        db.opening.receivable = round2(recvSum);
        db.opening.payable = round2(paySum);
      }
      rebuildRecvPaySeries();
      save(true);
      logAudit('import', 'openingPack', null, { note: '期初模板导入：货币资金 ' + res.money.total + '（' + res.money.accounts.length +
        ' 个账户）、应收 ' + res.recv.created + ' 家 ' + res.recv.total + '、应付 ' + res.pay.created + ' 家 ' + res.pay.total +
        '、固定资产原值 ' + res.fixed.orig });
    }
    res.applied.push('货币资金 ' + res.money.accounts.length + ' 个账户，合计 ' + res.money.total);
    res.applied.push('应收 ' + res.recv.created + ' 家，合计 ' + res.recv.total);
    res.applied.push('应付 ' + res.pay.created + ' 家，合计 ' + res.pay.total);
    if (res.fixed.items) res.applied.push('固定资产 ' + res.fixed.items + ' 项，原值 ' + res.fixed.orig + '，累计折旧 ' + res.fixed.dep);
    return res;
  }

  function importPartyOpening(kind, rows, opt) {
    dropIndex();
    opt = opt || {};
    var isPay = kind === 'payable';
    var res = { created: 0, skipped: 0, total: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    function findCol(names) {
      for (var i = 0; i < names.length; i++) {
        for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
      }
      for (var q = 0; q < names.length; q++) {
        for (var h = 0; h < head.length; h++) if (head[h] && head[h].indexOf(names[q]) === 0) return h;
      }
      return -1;
    }
    var cName = findCol(isPay ? ['供应商', '往来单位', '单位名称', '客户'] : ['客户', '往来单位', '单位名称', '供应商']);
    var cAmt = findCol(['对账金额', '期初金额', '金额', '余额', '未收金额', '未付金额']);
    var cDue = findCol(['约定回款日', '约定日期', '到期日']);
    if (cName < 0) return { created: 0, total: 0, errors: ['第一行表头里找不到「' + (isPay ? '供应商' : '客户') + '」列'] };
    if (cAmt < 0) return { created: 0, total: 0, errors: ['第一行表头里找不到「金额」列'] };
    var arr = db.records[kind] || (db.records[kind] = []);
    // 期初挂账落在建账日（没有就用传入月份 1 号）：账龄从这天起算
    var bsd = String((db.meta && db.meta.bookStart) || '').slice(0, 10);
    var date0 = opt.date || (/^\d{4}-\d{2}-\d{2}$/.test(bsd) ? bsd : (opt.month ? opt.month + '-01' : (latestMonth() + '-01')));
    var exists = {};
    arr.forEach(function (r) { if (r.init && r.status !== '已作废') exists[arApName(kind, r)] = 1; });
    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      var name = String(row[cName] == null ? '' : row[cName]).trim();
      if (!name) return;
      var amt = numOf(row[cAmt]);
      if (!isFinite(amt) || amt <= 0.005) { res.skipped++; return; }
      if (exists[name]) {
        res.skipped++;
        res.errors.push('第 ' + ln + ' 行「' + name + '」已有期初挂账，跳过（改金额请用应收/应付对账表导入）');
        return;
      }
      var due = cDue >= 0 ? normDate(row[cDue]) : '';
      var rec = {
        id: newId(kind), date: date0, month: date0.slice(0, 7),
        title: '期初挂账 · ' + name, party: name, dim: (db.dims[kind] || ['其他'])[0],
        amount: round2(amt), openAmt: round2(amt), status: '处理中', init: true
      };
      if (due) rec.dueDate = due;
      if (isPay) { rec.supplier = name; rec.paid = 0; } else { rec.customer = name; }
      arr.push(rec);
      exists[name] = 1;
      res.created++;
      res.total = round2(res.total + amt);
    });
    if (res.created) {
      rebuildRecvPaySeries();
      rebuildMonths();
      logAudit('arap', kind, null, { note: '期初挂账导入 ' + res.created + ' 个' + (isPay ? '供应商' : '客户') + '，合计 ' + num(res.total) });
      save(true);
    }
    return res;
  }
