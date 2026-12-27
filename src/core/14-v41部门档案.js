  /* ---------- E-7 银行对账自动匹配 ---------- */
  function bankMatch(month) {
    var rows = liveRows('bankrec', month);
    var done = 0, todo = 0, sumDiff = 0;
    rows.forEach(function (r) {
      var d = r2(r.diff || 0);
      sumDiff = r2(sumDiff + d);
      if (Math.abs(d) < 0.005) { r.status = '已完成'; done++; }
      else { r.status = '待核对'; todo++; }
      r.matchNote = Math.abs(d) < 0.005 ? '账实一致，自动勾对' : (d > 0 ? '银行多记 ' + num(d) + '，查未达收入' : '账面多记 ' + num(-d) + '，查未达支出');
    });
    if (rows.length) { logAudit('match', 'bankrec', null, { month: month, note: '自动勾对 ' + done + ' / ' + rows.length }); save(true); }
    return { month: month, total: rows.length, done: done, todo: todo, sumDiff: sumDiff };
  }

  /* ---------- 月结向导 ----------
     把「月底该做的 8 件事」做成一条清单：每项自动判状态（绿=已达成、红=差东西、黄=需人判断），
     点一下直接跳到对应页面处理；判断不了或已人工确认的，可以手动打勾。
     打勾状态按月份存在 db.wizard 里，跟着数据落盘，换电脑恢复备份也还在。 */
  /* v126：对账单转了 12 家，账上只录了 3 单 —— 以前月结第 1 步照样显示「绿」。
     这一步的真实判据不是「有没有单」，而是「对账单上本月新增的那几家，账上是不是都录了」。
     只比对「新增」那部分：期初挂账和本期已收是银行/对账口径，不需要在账上逐笔建单。 */
  function stmtCoverage(month) {
    var out = { month: month, kinds: {}, missing: [], extra: [], anyStmt: false };
    ['receivable', 'payable'].forEach(function (kind) {
      var ent = ((db.stmt || {})[kind] || {})[month] || null;
      if (!ent) { out.kinds[kind] = null; return; }
      out.anyStmt = true;
      var parties = ent.parties || [];
      var need = parties.filter(function (p) { return (+p.added || 0) > 0.005; });
      /* 这里按「业务日期所在月」扫原始单据，不查 monthly() 索引 ——
         索引的月份桶是按结算口径归集的，一张还没结算的单不会出现在当月桶里，
         用它比会误判成「这家没录」。 */
      /* 对账单的 receivable 落成的是「收入」单，payable 落成的是「应付」单 ——
         kind 和模块不是同一个名字，直接拿 kind 当模块名会永远查不到。 */
      var modOf126 = kind === 'receivable' ? 'income' : 'payable';
      var have = {};
      (db.records[modOf126] || []).forEach(function (r) {
        if (!r || r.status === '已作废') return;
        if (String(r.date || '').slice(0, 7) !== month) return;
        var n = normParty(r.party || r.supplier || '');
        if (n) have[n] = 1;
      });
      var missing = [], extra = 0;
      need.forEach(function (p) {
        var n = normParty(p.party || '');
        if (n && !have[n]) missing.push({ party: p.party || n, added: round2(+p.added || 0) });
      });
      var needSet = {};
      need.forEach(function (p) { var n = normParty(p.party || ''); if (n) needSet[n] = 1; });
      Object.keys(have).forEach(function (n) { if (!needSet[n]) extra++; });
      out.kinds[kind] = {
        stmt: parties.length, need: need.length, book: Object.keys(have).length,
        missing: missing, extra: extra
      };
      missing.forEach(function (p) {
        out.missing.push({ kind: kind, party: p.party, added: p.added,
          mod: kind === 'receivable' ? 'income' : 'payable', type: 'new' });
      });
      if (extra) out.extra.push({ kind: kind, n: extra });
    });
    out.ok = out.missing.length === 0;
    return out;
  }

  /* v128：对账单有两栏 —— 「本月新增」和「本期已收」。
     v126/v127 只接了前一栏：客户说这个月还了 3 万，账上一笔没收，第 1 步照样绿。
     这一半只做「应收/已收」：付款不一一对应（A 付的是 B 的货款）是这家公司的常态，
     硬比对只会天天报假警；收款通常能对上具体客户。 */
  /* v137：对账单「本期已付」只显示、不判定。
     为什么不做核对：小公司付款不一一对应（A 付的可能是 B 的货款）、有对冲、有抹零，
     拿对账单去比账上付款会天天报假警，最后人学会无视这一行（v128 的教训）。
     但完全不显示也不行 —— 供应商说「我这边显示你只付了 4 万」时，账上得有个数能答。 */
  function stmtPaidInfo(month) {
    var out = { month: month, total: 0, cnt: 0, parties: [], hasStmt: false };
    var ent = ((db.stmt || {}).payable || {})[month] || null;
    if (!ent) return out;
    out.hasStmt = true;
    (ent.parties || []).forEach(function (p) {
      var cl = round2(+p.cleared || 0);
      if (cl <= 0.005) return;
      out.total = round2(out.total + cl);
      out.cnt++;
      if (out.parties.length < 3) out.parties.push({ party: p.party || '', cleared: cl });
    });
    return out;
  }
  function stmtClearedGap(month) {
    var out = { month: month, rows: [], total: 0, hasStmt: false, ok: true };
    var ent = ((db.stmt || {}).receivable || {})[month] || null;
    if (!ent) return out;
    out.hasStmt = true;
    var book = {};
    (db.records.collect || []).forEach(function (r) {
      if (!r || r.status === '已作废') return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      var n = normParty(r.party || '');
      if (!n) return;
      book[n] = round2((book[n] || 0) + (+r.amount || 0));
    });
    (ent.parties || []).forEach(function (p) {
      var cl = round2(+p.cleared || 0);
      if (cl <= 0.005) return;
      var n = normParty(p.party || '');
      if (!n) return;
      var got = round2(book[n] || 0);
      var gap = round2(cl - got);
      if (gap > 0.005) out.rows.push({ kind: 'receivable', party: p.party || n, cleared: cl, book: got, gap: gap });
    });
    out.rows.forEach(function (x) { out.total = round2(out.total + x.gap); });
    out.ok = out.rows.length === 0;
    return out;
  }

  var WIZ_DEF = [
    { id: 'docs', name: '补齐本月单据', desc: '收入、应付、报销三类业务都已录入本月', mod: 'income' },
    { id: 'bank', name: '银行对账清零', desc: '对账单与账面差额逐笔查清，没有未达账项', mod: 'bankrec' },
    { id: 'invoice', name: '发票核对', desc: '票面与税额相符，发票号齐全，进销项已分方向', mod: 'invoice' },
    { id: 'cost', name: '成本分摊', desc: '本月成本已归集并分摊到部门', mod: 'cost' },
    { id: 'payroll', name: '工资录入', desc: '本月工资已计提，人工成本进利润表', mod: 'payroll' },
    { id: 'reports', name: '三大报表平衡', desc: '资产 = 负债 + 权益，利润表算术自洽', mod: null, act: 'reports' },
    { id: 'reconcile', name: '勾稽全项通过', desc: '明细与余额、三大报表之间完全对得上', mod: null, act: 'reconcile' },
    { id: 'close', name: '关闭本月账目', desc: '标记该月已定稿，随时可以重新开启', mod: null, act: 'closing' }
  ];

  /* v73：本机存储用量 —— localStorage 上限约 5MB，以前只能等「保存失败」才发现满了 */
  function storageInfo() {
    var total = 0, n = 0, big = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('FIN_WORKBENCH') < 0) continue;
        var v = localStorage.getItem(k) || '';
        var sz = (k.length + v.length) * 2;
        total += sz; n++;
        big.push({ k: k, bytes: sz });
      }
    } catch (e) { }
    big.sort(function (a, b) { return b.bytes - a.bytes; });
    var limit = 5 * 1024 * 1024;
    return { bytes: total, limit: limit, pct: total / limit, count: n, top: big.slice(0, 5), mb: round2(total / 1048576) };
  }

  /* v73：月结「自动补全」—— 把几件确定性的收尾活一次做完。
     以前月结向导只会告诉你「这步没过」，补提折旧、分配回款、把余额清零的单据改状态
     都要自己去别的模块点一遍。这些都是纯机械动作，不该占用户的时间。 */
  function autoComplete(month) {
    month = month || latestMonth();
    var out = { month: month, acts: [], total: 0, blocked: '' };
    if (isClosed(month)) { out.blocked = 'closed'; return out; }
    var dep = null;
    try { dep = runDepreciation(month); } catch (e) { dep = null; }
    if (dep && dep.done && dep.done.length) {
      out.acts.push({ k: 'dep', label: '补提折旧', n: dep.done.length, amount: round2(sum(dep.done, function (x) { return x.amount; })) });
    }
    try { syncCollected(month); } catch (e) { }
    var fixed = 0;
    ['receivable', 'payable'].forEach(function (k) {
      liveRows(k, month).forEach(function (r) {
        var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
        if (open > 0.005) return;
        if (r.status === '已完成' || r.status === '已核销' || r.status === '已作废') return;
        if (updateRecord(k, r.id, { openAmt: 0, status: '已完成' })) fixed++;
      });
    });
    if (fixed) out.acts.push({ k: 'status', label: '余额已清零的单据改成「已完成」', n: fixed });
    try { rebuildRecvPaySeries(); } catch (e) { }
    out.total = out.acts.reduce(function (a, x) { return a + x.n; }, 0);
    if (out.total) {
      logAudit('autofix', '', null, { note: '月结自动补全：' + out.acts.map(function (a) { return a.label + ' ' + a.n + ' 条'; }).join('；') });
    }
    return out;
  }

  function wizardState(month) {
    month = month || latestMonth();
    var tick = (db.wizard && db.wizard[month]) || {};
    var steps = [];
    function push(id, status, detail, extra) {
      var def = WIZ_DEF.filter(function (x) { return x.id === id; })[0];
      // v66：这一步属于当前模式里没有的模块（基本模式没有 bankrec/cost/payroll）→ 标 skip 不参与判定。
      // 原来这些步会报 bad，导致基本模式永远 ready=false、永远关不了账，用户还不知道为什么。
      if (def.mod && !moduleEnabled(def.mod)) {
        status = 'skip';
        detail = '当前模式不含「' + moduleName(def.mod) + '」，这步不需要做';
      }
      var st4 = {
        id: id, name: def.name, desc: def.desc, mod: def.mod, act: def.act || null,
        status: status, detail: detail, ticked: !!tick[id]
      };
      if (extra) Object.keys(extra).forEach(function (kk4) { st4[kk4] = extra[kk4]; });
      steps.push(st4);
    }

    var cIn = liveRows('income', month).length;
    var cAp = liveRows('payable', month).length;
    var cEx = liveRows('expense', month).length;
    // v71：基本模式下对账单才是主入口 —— 没导对账单就不该判 ok
    var stIn = (((db.stmt || {}).receivable || {})[month] || null);
    var stAp = (((db.stmt || {}).payable || {})[month] || null);
    var stCnt = (stIn ? (stIn.parties || []).length : 0) + (stAp ? (stAp.parties || []).length : 0);
    /* v126：导了对账单就以对账单为准 —— 只看「有没有单」会漏掉「12 家里只录了 3 家」 */
    var cov = stmtCoverage(month);
    var covTip = '';
    if (cov.anyStmt) {
      var parts126 = [];
      ['receivable', 'payable'].forEach(function (k) {
        var c = cov.kinds[k];
        if (!c) return;
        parts126.push((k === 'receivable' ? '应收' : '应付') + '对账单 ' + c.stmt + ' 家');
      });
      covTip = ' · 对账单 ' + parts126.join(' / ');
      if (cov.missing.length) {
        var names126 = cov.missing.map(function (x) { return x.party; });
        var show126 = names126.slice(0, 3).join('、');
        covTip += ' · 还有 ' + names126.length + ' 家没录：' + show126 + (names126.length > 3 ? ' 等' : '');
      } else {
        covTip += ' · 本月新增的家都录上了';
      }
    } else {
      covTip = ' · 本月还没导对账单（应收 / 应付各导一次更省事）';
    }
    var docsOk = cIn && (cAp || cEx) && (!cov.anyStmt || cov.ok);
    /* v128：对账单说「这个月收了」的那部分，账上有没有对应收款单 */
    var gap128 = stmtClearedGap(month);
    if (gap128.rows.length) {
      var g160 = gap128.rows.slice(0, 2).map(function (x) { return x.party + ' ' + money(x.gap, 0); }).join('、');
      covTip += ' · 对账单说收了 ' + money(gap128.total, 0) + '，账上少了：' + g160 + (gap128.rows.length > 2 ? ' 等' : '');
    }
    /* v137：应付「本期已付」—— 只报数，不参与任何判定 */
    var paid137 = stmtPaidInfo(month);
    if (paid137.total > 0.005) {
      covTip += ' · 对账单说本月付了 ' + money(paid137.total, 0) + '（' + paid137.cnt + ' 家；'
        + '付款不一一对应，不强制核对）';
    }
    /* v224：对方确认慢是常态（几个月才回话）—— 不卡关账，只报一句「还有几家没确认」 */
    var un224 = 0;
    [stIn, stAp].forEach(function (e) {
      if (e) (e.parties || []).forEach(function (p) { if (!p.confirmAt) un224++; });
    });
    if (un224) covTip += ' · 待对方确认 ' + un224 + ' 家（不影响关账；确认了到台账里点一下）';
    var docsOk = cIn && (cAp || cEx) && (!cov.anyStmt || cov.ok) && gap128.ok;
    push('docs', docsOk ? 'ok' : ((cIn || cov.anyStmt) ? 'warn' : 'bad'),
      '收入 ' + cIn + ' 笔 · 应付 ' + cAp + ' 笔 · 报销 ' + cEx + ' 笔' + covTip,
      /* v127/v128：缺的都做成可点的 —— 缺单开单，缺收款开收款单 */
      { fix: cov.missing.map(function (x) { return { kind: x.kind, party: x.party, added: x.added, mod: x.mod, type: 'new' }; })
          .concat(gap128.rows.map(function (x) { return { kind: 'receivable', party: x.party, added: x.gap, mod: 'collect', type: 'cleared' }; })) });

    var bankRows = liveRows('bankrec', month);
    var bankTodo = bankRows.filter(function (r) { return Math.abs(+r.diff || 0) > 0.005; });
    var bankDiff = 0;
    bankTodo.forEach(function (r) { bankDiff = r2(bankDiff + (+r.diff || 0)); });
    /* v129：原来这一行只会说「N 笔未达」或「账实一致」，不说差在哪、也没有入口。
       调节表（bankReconSheet）早就算出「银行未达 / 企业未达」了，接到这一行上，并给一个「看调节表」。 */
    var sheet129 = bankReconSheet(db, { month: month });
    var uncleared129 = sheet129.items.length;
    var reconChip = null;
    if (bankTodo.length || sheet129.ok === false || (!bankRows.length && uncleared129)) {
      reconChip = { fix: [{ type: 'recon', act: 'bankRecon', label: '看调节表' }] };
    }
    var bankDetail129;
    if (!bankRows.length) {
      bankDetail129 = uncleared129
        ? '本月没有对账记录，但 ' + sheet129.account + ' 还有 ' + uncleared129 + ' 笔流水没勾对（流入 '
          + money(sheet129.inUncleared, 0) + ' / 流出 ' + money(sheet129.outUncleared, 0) + '）'
        : '本月没有对账记录，如无银行账户变动可忽略';
    } else if (bankTodo.length) {
      bankDetail129 = bankTodo.length + ' 笔未达账项，合计差额 ' + money(bankDiff, 2)
        + ' · ' + sheet129.account + ' 还有 ' + uncleared129 + ' 笔流水没勾对';
    } else if (sheet129.ok === false) {
      bankDetail129 = bankRows.length + ' 笔账实一致，但调节表对不上：调节后 ' + money(sheet129.adjusted, 0)
        + '，账面 ' + money(sheet129.book, 0) + '，差 ' + money(sheet129.diff, 0) + '（可能有流水还没录）';
    } else {
      bankDetail129 = '全部 ' + bankRows.length + ' 笔账实一致';
    }
    push('bank', !bankRows.length ? 'warn' : (bankTodo.length ? 'bad' : (sheet129.ok === false ? 'warn' : 'ok')),
      bankDetail129, reconChip);

    // v67：开票进度（已开票 / 待开票）已作废，这里改成「票面金额、税额、进销项」的台账体检。
    var invRows = liveRows('invoice', month);
    var invOut = invRows.filter(function (r) { return invoiceDir(r) === 'out'; });
    var invIn = invRows.filter(function (r) { return invoiceDir(r) === 'in'; });
    var invAmt = sum(invRows, function (r) { return r.amount; });
    // v69：不再按「13% 上限」猜，直接看每张票「票面 × 税率」与手填税额是否相符
    var taxBad = invRows.filter(function (r) { return !!invoiceTaxCheck(r); });
    var noNo = invRows.filter(function (r) { return !r.invoiceNo; });
    // v68：发票号重号。以前只查「没填」，两个客户填了同一个号照样放行 ——
    // 这种错到了税务比对那一步才炸，回来翻账最费劲。
    var noSeen = {}, dupNo = [];
    invRows.forEach(function (r) {
      var no = String(r.invoiceNo || '').trim();
      if (!no) return;
      if (noSeen[no]) { if (dupNo.indexOf(no) < 0) dupNo.push(no); }
      else noSeen[no] = 1;
    });
    /* v130：发票这一步只查「录进来的票对不对」，不查「该开还没开的票」——
       而月底最该催的恰恰是后者。uninvoicedList 早就算好了，接到这一行上。 */
    var un130 = uninvoicedList(month);
    var unTip130 = '';
    var unChip130 = null;
    if (un130.total > 0.005) {
      unTip130 = ' · 应开票还没开 ' + money(un130.total, 0) + '（' + un130.rows.length + ' 笔'
        + (un130.overdueCnt ? '，已过开票期 ' + un130.overdueCnt + ' 笔 ' + money(un130.overdueAmt, 0) : '') + '）';
      unChip130 = { type: 'uninv', act: 'uninvoiced', label: '看待开票' };
    }
    var invStat130 = !invRows.length ? 'warn' : (taxBad.length ? 'bad' : (dupNo.length ? 'bad' : (noNo.length ? 'warn' : 'ok')));
    if (invStat130 === 'ok' && un130.total > 0.005) invStat130 = 'warn';
    push('invoice',
      invStat130,
      !invRows.length ? '本月没有发票记录'
        : (taxBad.length ? taxBad.length + ' 张票的「票面 × 税率」与税额对不上，先核对'
          : (dupNo.length ? '发票号重复：' + dupNo.slice(0, 3).join('、') + (dupNo.length > 3 ? ' 等' : '') + '，同一个号用了两次'
            : (noNo.length ? '票面合计 ' + money(invAmt, 0) + '，有 ' + noNo.length + ' 张没填发票号'
              : '票面合计 ' + money(invAmt, 0) + '（销项 ' + invOut.length + ' 张 / 进项 ' + invIn.length + ' 张），税额相符、号不重')))
      + unTip130, unChip130 ? { fix: [unChip130] } : null);

    var costRows = liveRows('cost', month);
    var costAmt = sum(costRows, function (r) { return r.amount; });
    var costAlloc = sum(costRows, function (r) { return r.allocated != null ? r.allocated : r.amount; });
    /* v210：成本也可以只走费用单 —— 对账单导入时把费用归属标成「营业成本」，钱直接进利润表。
       这种账根本不用成本分摊模块，以前这一步永远红「本月没有成本归集记录」，
       可利润表里营业成本明明有数（实测：恒达五金 1 月营业成本 20 万，向导仍报红）。
       费用单归进来的营业成本也算这一步过了，并写清是从哪来的。 */
    var costIn210 = r2((expenseBreak(month) || {}).costIn || 0);
    /* v131：原来只说「余 X 待分摊」，不说该摊哪几笔、也不给入口。
       未分摊的单据本身就在 db 里（allocated < amount），列出来做成可点的。 */
    var costGap = costRows.map(function (r) {
      var amt131 = r2(+r.amount || 0);
      var al131 = r.allocated != null ? r2(+r.allocated) : amt131;
      var remain131 = r2(amt131 - al131);
      return remain131 > 0.005 ? { id: r.id, party: r.party || r.title || '（未填）', amount: amt131, remain: remain131 } : null;
    }).filter(function (x) { return !!x; });
    var costTip131 = '';
    var costChip131 = null;
    if (costGap.length) {
      costTip131 = ' · 未分摊 ' + costGap.length + ' 笔：'
        + costGap.slice(0, 2).map(function (x) { return x.party; }).join('、')
        + (costGap.length > 2 ? ' 等' : '');
      costChip131 = { fix: costGap.slice(0, 6).map(function (x) {
        return { type: 'cost', mod: 'cost', id: x.id, party: x.party, added: x.remain, full: x.amount };
      }) };
    }
    var costStat210 = costRows.length
      ? (costAmt - costAlloc > 0.005 ? 'warn' : 'ok')
      : (costIn210 > 0.005 ? 'ok' : 'bad');
    var costDetail210 = costRows.length
      ? '归集 ' + money(costAmt, 0) + '，已分摊 ' + money(costAlloc, 0) + (costAmt - costAlloc > 0.005 ? '（余 ' + money(r2(costAmt - costAlloc), 0) + ' 待分摊）' : '')
      : (costIn210 > 0.005
        ? '营业成本 ' + money(costIn210, 0) + ' 已从费用单计入利润表（对账单导入），未用成本分摊模块'
        : '本月没有成本归集记录');
    push('cost', costStat210, costDetail210 + costTip131, costChip131);

    var payRows = liveRows('payroll', month);
    /* v132：原来「没有工资记录」一律判待处理 —— 新账套、个体户、还没开始发工资的，
       这步永远红，逼得人学会无视。改成：上月有、本月没有才是真漏；从来没有过的算待确认。
       并给一个「录工资」入口（工作表里做这件事要自己找模块、自己填日期）。 */
    var payStat132 = 'ok', payTip132 = '', payChip132 = null;
    if (payRows.length) {
      payTip132 = '计提工资 ' + money(sum(payRows, function (r) { return r.amount; }), 0) + '，' + payRows.length + ' 个部门';
    } else {
      /* 上一个月用字符串直接算，不用 mShift —— mShift 会把月份夹在账套区间内，
         新账套的第一个月「上月」会被夹回本月自己，于是永远看不出「上月有、本月漏了」 */
      var y132 = +month.slice(0, 4), mm132 = +month.slice(5, 7);
      var pm132 = mm132 === 1 ? (y132 - 1) + '-12' : y132 + '-' + ('0' + (mm132 - 1)).slice(-2);
      var payPrev = liveRows('payroll', pm132);
      if (payPrev.length) {
        payStat132 = 'bad';
        payTip132 = '上月计提了 ' + money(sum(payPrev, function (r) { return r.amount; }), 0) + '（' + payPrev.length
          + ' 个部门），本月一笔没有 —— 是不是漏了';
      } else {
        payStat132 = 'warn';
        payTip132 = '本月还没有工资记录（没有雇员、或这月还没发，可忽略这一步）';
      }
      payChip132 = { fix: [{ type: 'payroll', mod: 'payroll', label: '录工资' }] };
    }
    push('payroll', payStat132, payTip132, payChip132);

    var bs = balanceSheet(month);
    var is2 = incomeStatement(month);
    var isBal = !!bs.balanced;
    var isMath = Math.abs(r2(is2.rev - is2.cost - is2.grossProfit)) < 0.02 &&
      Math.abs(r2(is2.grossProfit - is2.expense - is2.payroll - is2.taxSurcharge - is2.opProfit)) < 0.02 &&
      Math.abs(r2(is2.sell + is2.admin + is2.rd + is2.fin - is2.expense)) < 0.02 &&
      Math.abs(r2(is2.opProfit - is2.incomeTax - is2.netProfit)) < 0.02;
    /* v133：以前这步只在「资产 = 负债 + 权益」时给绿灯 —— 可这个等式是**构造出来的**：
       报表里有一行「平衡差额（未联动损益）」专门把差塞进权益，所以它几乎永远成立。
       绿灯看着安心，其实藏着真正想问的那个数：差额多大。所以现在把差额说出来。 */
    var adj133 = r2(bs.equityAdjust || 0);
    var adjTip133 = '';
    if (Math.abs(adj133) > 0.005) {
      adjTip133 = '；平衡差额 ' + money(Math.abs(adj133), 0)
        + (bs.totalAssets > 0.005 ? '（占资产 ' + (Math.abs(adj133) / bs.totalAssets * 100).toFixed(1) + '%）' : '')
        + '，报表上单列在权益里（不走损益的开支/收入都算在这）';
    }
    /* v134：差额超过资产的 5%，多半是期初与实际不符（或期初根本没填），
       所以给一个能直接去改期初的按钮 —— 光报数没用，人不知道去哪改。 */
    var openChip134 = null;
    if (bs.totalAssets > 0.005 && Math.abs(adj133) / bs.totalAssets > 0.05) {
      adjTip133 += ' —— 差这么多，多半是期初余额和实际对不上，点「看期初」改一改';
      openChip134 = { fix: [{ type: 'opening', label: '看期初' }] };
    }
    var balGap133 = r2(bs.totalAssets - bs.totalLiab - bs.totalEquity);
    push('reports', isBal && isMath ? 'ok' : 'bad',
      isBal
        ? '资产 ' + money(bs.totalAssets, 0) + ' = 负债 + 权益' + (isMath ? '，利润表自洽' : '，利润表算术不符') + adjTip133
        : '资产 ' + money(bs.totalAssets, 0) + ' ≠ 负债 ' + money(bs.totalLiab, 0) + ' + 权益 ' + money(bs.totalEquity, 0)
          + '（差 ' + money(Math.abs(balGap133), 0) + '）', openChip134);

    var rc = reconcile(month);
    /* v135：以前只列两个名字，人看完不知道去哪个模块改。给一个能点开的入口 ——
       勾稽面板里每一项都写着「差多少」，而且对不上的那几项能直接跳到对应模块。 */
    var rcBad135 = rc.items.filter(function (x) { return !x.ok; });
    push('reconcile', rc.ok ? 'ok' : 'bad',
      rc.ok ? rc.total + ' 项全部对得上'
        : rc.failed + ' 项对不上：' + rcBad135.slice(0, 2).map(function (x) { return x.no + '. ' + x.name; }).join('；')
          + (rcBad135.length > 2 ? ' 等' : ''),
      rc.ok ? null : { fix: [{ type: 'reconcile', label: '看哪几项' }] });

    push('close', isClosed(month) ? 'ok' : 'warn',
      isClosed(month) ? '已关账 ' + (db.closings[month] && db.closings[month].at ? new Date(db.closings[month].at).toLocaleDateString('zh-CN') : '') : '尚未关账，确认无误后点这里');

    var counted = steps.filter(function (s) { return s.status !== 'skip'; });
    var done = counted.filter(function (s) { return s.status === 'ok' || s.ticked; }).length;
    return {
      month: month, steps: steps, done: done, total: counted.length,
      skipped: steps.length - counted.length,
      pct: counted.length ? done / counted.length : 1,
      ready: counted.every(function (s) { return s.status === 'ok' || s.ticked; })
    };
  }

  function wizardTick(month, id, on) {
    if (!db.wizard) db.wizard = {};
    if (!db.wizard[month]) db.wizard[month] = {};
    if (on === false) delete db.wizard[month][id];
    else db.wizard[month][id] = true;
    save(true);
    return wizardState(month);
  }
  function wizardReset(month) {
    if (db.wizard) delete db.wizard[month];
    save(true);
    return wizardState(month);
  }

  /* ---------- 收付款批量导入 ----------
     一张表混着「收款 / 付款 / 报销」三类，按「类型」列各归各的模块；
     收款会自动冲应收、付款会记成已付清的应付单，可选同时写资金台账。 */
  var DOC_TYPES = { '收款': 'collect', '付款': 'payable', '报销': 'expense', '收入': 'income', '支出': 'fund' };

  function normDate(v) {
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
    var s = String(v == null ? '' : v).trim().replace(/[\/.年月]/g, '-').replace(/日/g, '');
    var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    return '';
  }
  // v43：模板里「业务日期」允许只写月份 —— 对手产品那句「月份可以写 2026-11、202611、11月，
  // 也可以不写」是对的：对账是按月对的，逼人编一个具体日子只会让人瞎填。
  // 只写月份时统一记到该月 28 日（与 importMonthlyRecon 的默认口径一致）。
  function normMonthDate(v, baseMonth) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    var d = normDate(s);
    if (d) return d;
    var t = s.replace(/[\/\.年月]/g, '-');
    var m = t.match(/^(\d{4})-(\d{1,2})-?$/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return m[1] + '-' + pad2(+m[2]) + '-28';
    m = s.match(/^(\d{1,2})\s*月?$/);
    if (m && baseMonth && +m[1] >= 1 && +m[1] <= 12) return baseMonth + '-' + pad2(+m[1]) + '-28';
    return '';
  }
  function parseAmt(v) {
    if (typeof v === 'number') return round2(Math.abs(v));
    var s = String(v == null ? '' : v).replace(/[¥￥,\s]/g, '');
    var mul = 1;
    if (/亿$/.test(s)) { mul = 100000000; s = s.replace(/亿$/, ''); }
    else if (/万$/.test(s)) { mul = 10000; s = s.replace(/万$/, ''); }
    else if (/千$/.test(s)) { mul = 1000; s = s.replace(/千$/, ''); }
    var n = +s;
    return isFinite(n) ? round2(Math.abs(n) * mul) : 0;
  }
  function docSig(date, title, party, amount) {
    return [date || '', String(title || '').trim(), String(party || '').trim(), round2(amount || 0)].join('|');
  }

  function MODNAME_OF(k) {
    for (var i = 0; i < MODULES.length; i++) if (MODULES[i].k === k) return MODULES[i].name;
    return k;
  }
  /* ---------- v58：月度对账单导入（一行一家） ----------
     用户口径（2026-12 拍板）：
       ① 利润表按「收付实现制」——实收实付才进收入/支出；
       ② 一行一家汇总成一张单，不逐笔拆；
       ③ 期初与账面不符时「拦下来确认」，不静默吃差额。
     现金口径下对账单生成的应收/应付单带 memo:true：
       余额序列（资产负债表）不算它们，但账龄/该催/该付照用 ——
       这就是「谁欠我多少门儿清，但账按钱做」。
     —— 这张表进的是「对账口径」，不是「凭证口径」，别指望它出正式年报。 */
  function basis() {
    var s = (db && db.settings) || {};
    if (s.basis === 'cash' || s.basis === 'accrual') return s.basis;
    return 'accrual';   // 兜底也是权责制：宁可多确认一笔收入，也不要让股东看到一张漏账的表
  }
  function basisLabel() { return basis() === 'cash' ? '收付实现制（现金制）' : '权责发生制'; }
  function setBasis(b) {
    b = (b === 'cash') ? 'cash' : 'accrual';
    db.settings = db.settings || {};
    var old = basis();
    db.settings.basis = b;
    rebuildRecvPaySeries();
    if (typeof save === 'function') save(true);
    if (old !== b) logAudit('settings', null, null, { note: '记账口径切到' + (b === 'cash' ? '收付实现制' : '权责发生制') });
    return b;
  }
  function stmtMonthEnd(month) {
    var y = +String(month).slice(0, 4), m = +String(month).slice(5, 7);
    var d = new Date(y, m, 0);
    return month + '-' + (d.getDate() < 10 ? '0' + d.getDate() : d.getDate());
  }
  // 截至「上月末」该往来单位的账面未结余额 —— 期初留空时就用它
  function stmtOpenBook(party, month, kind) {
    var prev = mPrevRaw(month);   // 用真上个月：mShift 在账套首月会被夹到本月，把本月单据算进期初
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var t = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var mk = String(r.date || '').slice(0, 7);
      if (!mk) return;
      if (party && arApName(kind, r) !== party) return;
      // 只看「上月末以前」的单据。账套从本月起账时 prev 早于账套起点，这里就自然是 0 ——
      // 不能把本月自己导进来的单算进期初，否则同一张对账单导第二遍期初就变了、还会重复入账。
      if (mk > prev) return;
      t += openAtMonth(r, prev, idx);
    });
    return round2(t);
  }
  /* v62：按上期把对账单「摊开」——本月该录哪几家、期初各是多少，先替用户填好。
     来源：上月对账单导过的单位 ∪ 台账里还没结清的单位。
     期初直接填计算值（= 账面），用户只填「本期新增 / 本期已收付」，期末自动算。 */
  function stmtCarryRows(kind, month) {
    kind = kind === 'payable' ? 'payable' : 'receivable';
    month = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var prev = mPrevRaw(month);
    var names = [], seen = {};
    function add(nm) {
      nm = String(nm || '').trim();
      if (!nm || seen[nm]) return;
      seen[nm] = 1; names.push(nm);
    }
    var prevStmt = db.stmt && db.stmt[kind] && db.stmt[kind][prev];
    if (prevStmt && prevStmt.parties) {
      var ps = prevStmt.parties;
      (Array.isArray(ps) ? ps : Object.keys(ps).map(function (k) { return { party: k }; }))
        .forEach(function (p) { add(typeof p === 'string' ? p : (p.party || p.name)); });
    }
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      // 「期初往来」是一张汇总挂账单，不是真的往来单位，别带出成一行
      if (r.id === 'init-recv' || r.id === 'init-pay') return;
      var mk = String(r.date || '').slice(0, 7);
      if (mk > prev) return;
      if (Math.abs(+r.openAmt || 0) > 0.005) add(arApName(kind, r));
    });
    var rows = [];
    names.forEach(function (nm) {
      var open = stmtOpenBook(nm, month, kind);
      // v68：账期一并带出（客户取 custTerms，供应商取 payTerms），下月不用重填
      var term = kind === 'payable' ? payTermOf(nm) : custTermOf(nm);
      rows.push([nm, open > 0 ? open : '', '', '', '', term == null ? '' : term]);
    });
    return { rows: rows, parties: names.length };
  }
  var stmtBatchSeq = 0;
  function importStatement(rows, opt) {
    dropIndex();
    opt = opt || {};
    var kind = opt.kind === 'payable' ? 'payable' : 'receivable';
    var isPay = kind === 'payable';
    var month = String(opt.month || (db.settings && db.settings.month) || latestMonth() || '').slice(0, 7);
    var res = {
      kind: kind, month: month, rows: [], conflicts: [], diffs: [], errors: [], ok: true, dry: !!opt.dry, batch: '', dup: 0,
      created: { openAdj: 0, added: 0, cleared: 0, docs: 0, report: 0, fund: 0, tax: 0, skipClosed: 0 }
    };
    if (!/^\d{4}-\d{2}$/.test(month)) { res.ok = false; res.errors.push({ line: 0, msg: '账期缺失：先选要导的月份' }); return res; }
    var accept = !!opt.acceptOpen;
    var fundOn = opt.fund !== false;
    var reportOn = opt.report !== false;
    var cash = basis() === 'cash';
    var endDate = stmtMonthEnd(month);
    var startDate = month + '-01';
    var mName = mLabel(month);
    var defDim = ((db.dims || {})[kind] || ['其他'])[0] || '其他';
    var incDim = ((db.dims || {}).income || ['其他业务'])[0];
    var expDim = ((db.dims || {}).expense || ['办公费'])[0];
    /* v170：批次号原来只取 Date.now() 末 5 位 —— 同一毫秒内导两次（脚本/批量补导）
       会撞成同一个号，补挂去重按批次匹配时就把第二批当成第一批。加一个自增序号兜底。 */
    stmtBatchSeq = (stmtBatchSeq + 1) % 1296;
    var batchId = 'st' + month.replace('-', '') + (isPay ? 'p' : 'r') +
      Date.now().toString(36).slice(-5) + stmtBatchSeq.toString(36);
    res.batch = batchId;
    var made = [];
    var closedHit = 0;
    // 同一个月同一家的同一组数字导过就别再导一遍（收款单会重复冲账，这是最伤的一种重复）
    var prevBy = {};
    ((((db.stmt || {})[kind] || {})[month] || {}).parties || []).forEach(function (p) { prevBy[p.party] = p; });

    /* 期初差额落账：
       差额 > 0（对账单比账上多）→ 补一张期初单（应收/应付）
       差额 < 0（对账单比账上少）→ 用冲销单把账面降下来（收款/付款，不进损益、不进资金）
       两边都不进收入/支出：期初调整不是本月的业务，塞进本期损益是最常见的「悄悄错」。 */
    function applyOpenAdj(party, diff, dueDate) {
      var adj = 0;
      if (diff > 0.005) {
        var rec = addRecord(kind, {
          date: startDate, title: mName + '期初调整', party: party, dim: defDim,
          amount: diff, openAmt: diff, status: '处理中',
          src: 'stmtOpen', memo: cash, stmtMonth: month, stmtBatch: batchId,
          dueDate: dueDate || '',
          note: '对账单期初与账面差 ' + diff + '，按对账单为准'
        }, { silent: true, noUndo: true, batch: true });
        if (rec) { made.push({ mod: kind, rec: JSON.parse(JSON.stringify(rec)) }); adj = diff; }
        else closedHit++;
      } else if (diff < -0.005) {
        var amt = round2(-diff);
        if (isPay) {
          var pp = payInMonth(amt, month, party);
          adj = -round2(pp.total);
          if (pp.total > 0.005) {
            var prec = addRecord('payable', {
              date: endDate, title: mName + '期初调整（冲减）', party: party, dim: defDim,
              amount: 0, openAmt: 0, status: '已完成',
              src: 'stmtOpen', memo: cash, stmtMonth: month, stmtBatch: batchId,
              note: '对账单期初比账面少 ' + amt + '，冲减应付'
            }, { silent: true, noUndo: true, batch: true });
            if (prec) made.push({ mod: 'payable', rec: JSON.parse(JSON.stringify(prec)) });
          }
        } else {
          var cAdj = addRecord('collect', {
            date: endDate, title: mName + '期初调整（冲减）', party: party, dim: defDim,
            amount: amt, recovered: amt, round: '对账',
            src: 'stmtOpen', stmtMonth: month, stmtBatch: batchId,
            note: '对账单期初比账面少 ' + amt + '，冲减应收'
          }, { silent: true, noUndo: true, batch: true });
          if (cAdj) {
            made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(cAdj)) });
            adj = -round2(cAdj.settled != null ? cAdj.settled : (cAdj.applied || 0));
            res.created.fund += 0;
          }
        }
      }
      res.created.openAdj = round2(res.created.openAdj + adj);
      return adj;
    }

    /* v71：同一家一个月可能有好几行（8/5 发货、8/20 再发一批）。
       行上带「业务日期」就走明细模式：每行一张单，各按自己的日期算账期；
       不填日期还是整月汇总一笔 —— 老用法一个字都不用改。
       同一家的多行先并成一组：期初差 / 对平 / 查重仍按「这家这个月」核，
       否则拆成两行就会把期初调整做两遍。 */
    var groups = [], gmap = {};
    (rows || []).forEach(function (raw0, i0) {
      var ln0 = (raw0 && raw0.__line) || (i0 + 1);
      var pRaw0 = String((raw0 && (raw0.party || raw0.name)) || '').trim();
      var pKey0 = aliasOf(pRaw0) || pRaw0;
      if (!pKey0) { groups.push({ __bad: true, __line: ln0, party: '', lines: [{ raw: raw0 || {}, line: ln0 }] }); return; }
      var g0 = gmap[pKey0];
      if (!g0) { g0 = gmap[pKey0] = { __line: ln0, party: pKey0, lines: [] }; groups.push(g0); }
      g0.lines.push({ raw: raw0 || {}, line: ln0 });
    });
    function lDate(l) {
      return normDate(l.raw.date) || normDate(l.raw.bizDate) || normDate(l.raw.day) || '';
    }
    function lNote(l) {
      var n = l.raw.note != null ? l.raw.note : (l.raw.memo != null ? l.raw.memo : (l.raw.desc != null ? l.raw.desc : ''));
      return String(n == null ? '' : n).trim();
    }
    // 「30000+15000」：客户分几次付的。原来这种写法整个单元格解析成 NaN → 已收直接变 0。
    function amtParts(v) {
      if (v == null || v === '') return null;
      if (typeof v === 'number') return isFinite(v) ? [round2(Math.abs(v))] : null;
      var s1 = String(v).trim();
      if (!s1) return null;
      if (s1.indexOf('+') < 0) { var n1 = numOf(s1); return isFinite(n1) ? [round2(Math.abs(n1))] : null; }
      var out1 = [], bad1 = false;
      s1.split('+').forEach(function (p1) { var k1 = numOf(p1); if (!isFinite(k1)) bad1 = true; else out1.push(round2(Math.abs(k1))); });
      return bad1 ? null : out1;
    }
    // 明细模式：这一家至少一行带业务日期，且没有负数行（退货/折让仍走整月汇总的冲减口径）
    var detailMode = false;
    groups.forEach(function (g1) {
      if (g1.__bad) return;
      if (!g1.lines.some(function (l) { return !!lDate(l); })) return;
      var anyNeg = g1.lines.some(function (l) {
        var pa = amtParts(l.raw.added);
        return pa && pa[0] > 0.005 && numOf(l.raw.added) < -0.005;
      });
      if (anyNeg) return;
      g1.__detail = true;
      detailMode = true;
    });
    // 并成一条「虚拟行」喂给下面的老逻辑
    var merged = groups.map(function (g2) {
      if (g2.__bad) return { __bad: true, __line: g2.__line, party: '', __lines: g2.lines };
      var m2 = { __line: g2.__line, party: g2.party, __lines: g2.lines, __detail: !!g2.__detail, noBill: false };
      var sumA = 0, sumC = 0, hasA = false, hasC = false;
      g2.lines.forEach(function (l2) {
        var a2 = amtParts(l2.raw.added);
        if (a2) { hasA = true; sumA += a2[0] * (numOf(l2.raw.added) < -0.005 ? -1 : 1); }
        var c2 = amtParts(l2.raw.cleared != null ? l2.raw.cleared : l2.raw.paid);
        if (c2) { hasC = true; sumC += c2.reduce(function (x2, y2) { return x2 + y2; }, 0); }
        if (m2.open == null && l2.raw.open != null && l2.raw.open !== '') m2.open = l2.raw.open;
        if (l2.raw.close != null && l2.raw.close !== '') m2.close = l2.raw.close;
        if (m2.term == null && l2.raw.term != null && l2.raw.term !== '') m2.term = l2.raw.term;
        if (m2.rate == null && (l2.raw.rate != null || l2.raw.taxRate != null)) m2.rate = l2.raw.rate != null ? l2.raw.rate : l2.raw.taxRate;
        // v72：合并行时要把「归属」带上 —— 不带上，同家多行合并后归属就被丢了，
        // 后面读 raw.belong 永远是空，只能回落默认值。
        if (!m2.belong && l2.raw.belong != null && l2.raw.belong !== '') m2.belong = l2.raw.belong;
        if (/^(1|是|不开票|y|yes|true)$/i.test(String(l2.raw.noBill != null ? l2.raw.noBill : (l2.raw.nobill != null ? l2.raw.nobill : '')).trim())) m2.noBill = true;
      });
      if (hasA) m2.added = round2(sumA);
      if (hasC) m2.cleared = round2(sumC);
      return m2;
    });

    (merged || []).forEach(function (raw, i) {
      var line = (raw && raw.__line) || (i + 1);
      if (raw && raw.__bad) { res.errors.push({ line: line, msg: '往来单位为空' }); return; }
      // v63：只按「别名表」归户（手动合并过的老写法），不做通用归一 —— 通用归一只用于报表分组，
      // 一旦把单据上的名字也改掉，老的精确匹配（回款冲应收）会对不上
      var partyRaw = String((raw && (raw.party || raw.name)) || '').trim();
      var party = aliasOf(partyRaw) || partyRaw;
      if (!party) { res.errors.push({ line: line, msg: '往来单位为空' }); return; }
      var asNum = function (v) {
        if (v == null || v === '') return null;
        var n = numOf(v);
        return isFinite(n) ? n : NaN;
      };
      var openIn = asNum(raw.open), addedIn = asNum(raw.added), clearedIn = asNum(raw.cleared), closeIn = asNum(raw.close);
      // v68：对账单里的「账期天数」原来前端解析了、后端整个丢掉 —— 于是导进来的应收没有到期日，
      // 逾期只能回落到开单日，当月 100% 被判成已逾期。这里落成 dueDate，并顺手记成客户账期。
      var termIn = asNum(raw.term);
      var termOk = termIn != null && !isNaN(termIn) && termIn >= 0 && termIn <= 365;
      var termDays = termOk ? Math.round(termIn) : (isPay ? payTermOf(party) : custTermOf(party));
      if (termOk) {
        if (!db.settings) db.settings = {};
        var _tk = isPay ? 'payTerms' : 'custTerms';
        db.settings[_tk] = db.settings[_tk] || {};
        db.settings[_tk][party] = Math.round(termIn);
      }
      var dueDate = (termDays != null && termDays !== '') ? _addDays(endDate, termDays) : '';
      /* v70：对账单上的金额是含税的，而发票上的「金额」是不含税的。
         以前两者直接相加相比，差额永远等于税额；入账也按含税全额进收入，税额既不减收入也不进负债。
         这里按「行税率 → 往来单位默认税率 → 全局默认税率」取一个税率，把含税额拆成 净额 + 税额。 */
      var rateIn = raw.rate != null ? raw.rate : raw.taxRate;
      var _pr = parseRate(rateIn);
      var rateUse = _pr.kind === 'none' ? (partyTaxRateExplicit(party) || 0) : _pr.rate;
      var noBillIn = String(raw.noBill != null ? raw.noBill : (raw.nobill != null ? raw.nobill : '')).trim();
      var noBillFlag = /^(1|是|不开票|y|yes|true)$/i.test(noBillIn);
      /* v72：对账单新增一列「归属」。
         应付侧填的是「费用归属」—— 采购货款进营业成本，运费进销售费用，罚款进营业外支出；
         应收侧填的是「收入类别」—— 主营、其他业务、营业外收入。
         不填：应付默认营业成本（采购对账单本来就是进货，挂管理费用会让毛利永远是 0），
         应收沿用原来的第一个收入类别。 */
      var belongIn = String(raw.belong != null ? raw.belong : (raw.belonging != null ? raw.belonging : '')).trim();
      var COST_ITEMS = ['营业成本', '销售费用', '管理费用', '研发费用', '财务费用', '营业外支出', '其他业务支出'];
      var incCats = (db.dims || {}).income || ['产品销售'];
      var belong = '';
      if (belongIn) {
        var pool = isPay ? COST_ITEMS : incCats;
        for (var bi = 0; bi < pool.length; bi++) {
          if (pool[bi] === belongIn || pool[bi].indexOf(belongIn) >= 0 || belongIn.indexOf(pool[bi]) >= 0) { belong = pool[bi]; break; }
        }
      }
      var expBelong = isPay ? (belong || '营业成本') : '';
      var incBelong = isPay ? '' : (belong || incDim);
      if (openIn != null && isNaN(openIn)) { res.errors.push({ line: line, msg: party + '：期初余额不是数字' }); return; }
      if (addedIn != null && isNaN(addedIn)) { res.errors.push({ line: line, msg: party + '：本期新增不是数字' }); return; }
      if (clearedIn != null && isNaN(clearedIn)) { res.errors.push({ line: line, msg: party + '：本期已' + (isPay ? '付' : '收') + '不是数字' }); return; }
      if (closeIn != null && isNaN(closeIn)) { res.errors.push({ line: line, msg: party + '：期末余额不是数字' }); return; }
      var bookOpen = stmtOpenBook(party, month, kind);
      var openFromBook = openIn == null;
      var openVal = openIn == null ? bookOpen : round2(openIn);
      var dOpen = round2(openVal - bookOpen);
      var added = round2(addedIn || 0), cleared = round2(clearedIn || 0);
      // v66：只填了期末、没填「已收」时，用期末反推已收。
      // 对账单本来就是「期末 = 期初 + 新增 − 已收」，用户照抄三个数是最常见的用法；
      // 原来期末只拿去做提示、不反解，导致 4 万回款凭空消失、催收模块整月空转。
      var derivedCleared = false;
      if (clearedIn == null && closeIn != null) {
        var derived = round2(openVal + added - closeIn);
        if (derived < -0.005) {
          // 期末比「期初 + 新增」还大 → 三个数自相矛盾，拦住让人核对，别猜
          res.conflicts.push({ line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, diff: derived, why: 'closeGtSum' });
          res.rows.push({
            line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, added: added,
            cleared: 0, close: round2(closeIn), calcClose: round2(openVal + added), diffOpen: dOpen,
            diffClose: round2(round2(closeIn) - round2(openVal + added)), status: 'conflict',
            msg: '期末 ' + round2(closeIn) + ' 比「期初+新增」' + round2(openVal + added) + ' 还大，三个数对不上，请核对', ids: []
          });
          return;
        }
        cleared = derived;
        derivedCleared = true;
      }
      var calcClose = round2(openVal + added - cleared);
      var closeVal = closeIn == null ? calcClose : round2(closeIn);
      var dClose = round2(closeVal - calcClose);
      var row = {
        line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, added: added,
        cleared: cleared, close: closeVal, calcClose: calcClose, diffOpen: dOpen, diffClose: dClose,
        derivedCleared: derivedCleared, openFromBook: openFromBook,
        term: termDays == null ? '' : termDays, dueDate: dueDate,
        taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
        net: splitGross(added, rateUse).net, tax: splitGross(added, rateUse).tax,
        noBill: noBillFlag,
        belong: isPay ? expBelong : incBelong, belongIn: belongIn,
        lines: (raw.__lines || []).length, detail: !!raw.__detail,
        status: 'ok', msg: '', ids: []
      };
      if (Math.abs(dOpen) > 0.005 && !accept) {
        row.status = 'conflict';
        row.msg = '期初差 ' + dOpen + '（账面 ' + bookOpen + '，对账单 ' + openVal + '）';
        res.conflicts.push({ line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, diff: dOpen });
        res.rows.push(row);
        return;
      }
      if (Math.abs(added) < 0.005 && Math.abs(cleared) < 0.005 && Math.abs(dOpen) < 0.005) {
        row.status = 'noop'; row.msg = '本月无变动，已对平';
        res.rows.push(row);
        return;
      }
      var pv = prevBy[party];
      // 期初留空时不算期初（它本来就会随账面变），只认新增与已收付 —— 同月同家同金额就当导过了
      if (pv && Math.abs(pv.added - added) < 0.005 && Math.abs(pv.cleared - cleared) < 0.005 &&
        (openIn == null || Math.abs(pv.open - openVal) < 0.005)) {
        row.status = 'dup'; row.msg = '本月已按同样数字导过，跳过（改了数字才会重导）';
        res.dup++;
        res.rows.push(row);
        return;
      }
      if (res.dry) {
        row.msg = '预览：将新增 ' + added + '、已' + (isPay ? '付' : '收') + ' ' + cleared + (Math.abs(dOpen) > 0.005 ? '、期初调整 ' + dOpen : '');
        // 预览也要把「会发生什么」汇总出来，否则界面上全是 0，等于没预览
        res.created.added = round2(res.created.added + added);
        res.created.cleared = round2(res.created.cleared + cleared);
        res.created.openAdj = round2(res.created.openAdj + (Math.abs(dOpen) > 0.005 ? dOpen : 0));
        if (Math.abs(added) > 0.005) res.created.docs++;
        if (Math.abs(cleared) > 0.005) res.created.docs++;
        if (reportOn && (cash ? Math.abs(cleared) > 0.005 : added > 0.005)) res.created.report++;
        res.rows.push(row);
        return;
      }

      // ① 期初差额
      if (Math.abs(dOpen) > 0.005) applyOpenAdj(party, dOpen, dueDate);

      // ② 本期新增 → 单据（默认整月汇总一笔；带业务日期时逐行一张）
      // 负数按「冲减」处理：退货/折让，不能生成负额单据
      function afterAdded(doc, amt, sp, dateStr, noteTxt) {
        made.push({ mod: kind, rec: JSON.parse(JSON.stringify(doc)) });
        row.ids.push(doc.id);
        res.created.added = round2(res.created.added + amt);
        res.created.docs++;
        // 权责发生制：本期新增就是「确认」——应收配收入、应付配费用。
        // 只在台账里记资产却不确认收入，权益会被倒挤灌水，这才是最常见的「账不平但不报警」。
        if (!cash && reportOn) {
          var acc = addRecord(isPay ? 'expense' : 'income', {
            date: dateStr, title: mName + '对账单 · ' + (noteTxt || '新增'), party: party,
            dim: isPay ? expDim : incBelong, amount: sp.net, status: '已完成',
            budgetItem: isPay ? expBelong : undefined,
            grossAmount: amt, taxAmt: sp.tax,
            taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
            noBill: noBillFlag ? '不开票' : '开票',
            applicant: isPay ? party : undefined,
            src: 'statement', linkedDoc: doc.id, stmtMonth: month, stmtBatch: batchId
          }, { silent: true, noUndo: true, batch: true });
          if (acc) { made.push({ mod: isPay ? 'expense' : 'income', rec: JSON.parse(JSON.stringify(acc)) }); row.ids.push(acc.id); res.created.report++; }
          // v70：拆出来的税额要落成「应交税费」—— 销项记正数（欠税），进项记负数（待抵扣）
          if (sp.tax > 0.005) {
            var tv = isPay ? -sp.tax : sp.tax;
            var taxRec = addRecord('tax', {
              date: dateStr, title: mName + '对账单 · ' + (isPay ? '进项' : '销项') + '税', party: '税务中心',
              dim: '增值税', taxType: '增值税', amount: tv, taxAmt: tv, paid: 0, status: '待缴纳',
              taxRate: rateUse, src: 'statement', stmtMonth: month,
              note: '按对账单 ' + amt + ' ÷ (1+' + (Math.round(rateUse * 10000) / 100) + '%) 拆出的' + (isPay ? '进项' : '销项') + '税'
            }, { silent: true, noUndo: true, batch: true });
            if (taxRec) { made.push({ mod: 'tax', rec: JSON.parse(JSON.stringify(taxRec)) }); row.ids.push(taxRec.id); res.created.tax = round2((res.created.tax || 0) + sp.tax); }
          }
        }
      }
      if (Math.abs(added) > 0.005) {
        if (added > 0) {
          var _split = splitGross(added, rateUse);
          var docOk = true;
          if (raw.__detail) {
            // 明细模式：一行一张单，各按行上的业务日期算账期
            raw.__lines.forEach(function (l3) {
              var pa3 = amtParts(l3.raw.added);
              if (!pa3 || pa3[0] <= 0.005) return;
              var lAmt = pa3[0];
              var lSp = splitGross(lAmt, rateUse);
              var lD = lDate(l3) || endDate;
              var lDue = (termDays != null && termDays !== '') ? _addDays(lD, termDays) : '';
              var d3 = addRecord(kind, {
                date: lD, title: mName + '对账单 · ' + (lNote(l3) || '新增'), party: party, dim: defDim,
                amount: lAmt, openAmt: lAmt, netAmount: lSp.net, taxAmt: lSp.tax,
                taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
                noBill: noBillFlag ? '不开票' : '开票', status: '处理中',
                src: 'statement', memo: cash, stmtMonth: month, stmtBatch: batchId,
                dueDate: lDue, stmtDate: lD
              }, { silent: true, noUndo: true, batch: true });
              if (d3) afterAdded(d3, lAmt, lSp, lD, lNote(l3) || '新增');
              else docOk = false;
            });
          } else {
            var doc = addRecord(kind, {
              date: endDate, title: mName + '对账单 · 新增', party: party, dim: defDim,
              // 应收/应付是结算金额，客户欠的是含税额 —— 不能拆。只有损益侧（收入/费用）拆净额。
              amount: added, openAmt: added, netAmount: _split.net, taxAmt: _split.tax,
              taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
              noBill: noBillFlag ? '不开票' : '开票', status: '处理中',
              src: 'statement', memo: cash, stmtMonth: month, stmtBatch: batchId,
              dueDate: dueDate
            }, { silent: true, noUndo: true, batch: true });
            if (doc) afterAdded(doc, added, _split, endDate, '新增');
            else docOk = false;
          }
          if (!docOk) { closedHit++; row.status = 'bad'; row.msg = month + ' 已关账，不能补录'; res.rows.push(row); return; }
        } else {
          // 负新增 = 退货/折让：走冲销，不进损益
          var negAmt = round2(-added);
          if (isPay) {
            var np = payInMonth(negAmt, month, party);
            res.created.added = round2(res.created.added + added);
            if (np.total > 0.005) res.created.docs++;
          } else {
            var nc = addRecord('collect', {
              date: endDate, title: mName + '对账单 · 退货冲减', party: party, dim: defDim,
              amount: negAmt, recovered: negAmt, round: '对账',
              src: 'statement', stmtMonth: month, stmtBatch: batchId
            }, { silent: true, noUndo: true, batch: true });
            if (nc) { made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(nc)) }); row.ids.push(nc.id); res.created.docs++; res.created.added = round2(res.created.added + added); }
            else { closedHit++; }
          }
        }
      }

      // ③ 本期已收/已付 + 现金口径下的收入/支出
      // 明细模式下按行拆成多笔（「30000+15000」也拆），每笔带自己的日期，看得出哪天到账
      if (Math.abs(cleared) > 0.005) {
        var cParts = [];
        if (raw.__detail) {
          raw.__lines.forEach(function (l4) {
            var pc4 = amtParts(l4.raw.cleared != null ? l4.raw.cleared : l4.raw.paid);
            if (!pc4) return;
            var lD4 = lDate(l4) || endDate;
            pc4.forEach(function (v4) { if (v4 > 0.005) cParts.push({ amt: v4, date: lD4 }); });
          });
        }
        if (!cParts.length) cParts = [{ amt: cleared, date: endDate }];
        cParts.forEach(function (p5) {
          if (isPay) {
            var pr = payInMonth(p5.amt, month, party);
            res.created.cleared = round2(res.created.cleared + round2(pr.total));
            if (cash && reportOn) {
              var e = addRecord('expense', {
                date: p5.date, title: mName + '实付 · ' + party, party: party, applicant: party,
                dim: expDim, amount: p5.amt, status: '已完成',
                src: 'statement', linkedDoc: batchId, stmtMonth: month, stmtBatch: batchId
              }, { silent: true, noUndo: true, batch: true });
              if (e) { made.push({ mod: 'expense', rec: JSON.parse(JSON.stringify(e)) }); row.ids.push(e.id); res.created.report++; }
            }
            if (fundOn) {
              var f1 = addRecord('fund', {
                date: p5.date, title: mName + '实付 · ' + party, party: party, dim: '流出',
                amount: p5.amt, status: '已完成', account: '基本户',
                src: 'statement', cashFlow: '经营', stmtMonth: month, stmtBatch: batchId
              }, { silent: true, noUndo: true, batch: true });
              if (f1) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(f1)) }); res.created.fund++; }
            }
          } else {
            var c = addRecord('collect', {
              date: p5.date, title: mName + '对账单 · 已收', party: party, dim: defDim,
              amount: p5.amt, recovered: p5.amt, round: '对账',
              src: 'statement', stmtMonth: month, stmtBatch: batchId
            }, { silent: true, noUndo: true, batch: true });
            if (c) {
              made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(c)) });
              row.ids.push(c.id);
              res.created.cleared = round2(res.created.cleared + round2(c.settled != null ? c.settled : p5.amt));
              if (cash && reportOn) {
                var inc = addRecord('income', {
                  date: p5.date, title: mName + '实收 · ' + party, party: party, dim: incDim,
                  amount: p5.amt, status: '已完成', src: 'statement',
                  linkedDoc: c.id, stmtMonth: month, stmtBatch: batchId
                }, { silent: true, noUndo: true, batch: true });
                if (inc) { made.push({ mod: 'income', rec: JSON.parse(JSON.stringify(inc)) }); row.ids.push(inc.id); res.created.report++; }
              }
              if (fundOn) {
                var f2 = addRecord('fund', {
                  date: p5.date, title: mName + '实收 · ' + party, party: party, dim: '流入',
                  amount: p5.amt, status: '已完成', account: '基本户',
                  src: 'statement', cashFlow: '经营', stmtMonth: month, stmtBatch: batchId
                }, { silent: true, noUndo: true, batch: true });
                if (f2) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(f2)) }); res.created.fund++; }
              }
            } else { closedHit++; }
          }
        });
      }

      if (Math.abs(dClose) > 0.005) {
        row.diffClose = dClose;
        row.msg = '期末差 ' + dClose + '（算出来 ' + calcClose + '，对账单 ' + closeVal + '）';
        res.diffs.push({ line: line, party: party, calc: calcClose, stmt: closeVal, diff: dClose });
      } else { row.msg = row.msg || '对平'; }
      res.rows.push(row);
    });

    res.created.skipClosed = closedHit;
    if (res.dry) return res;
    if (made.length) {
      pushUndo({ type: 'batchCreate', recs: made, label: '导入' + mName + (isPay ? '应付' : '应收') + '对账单 ' + made.length + ' 条' });
      // v78：本函数内 10 处 addRecord 全部走 batch，逐条重算被跳过 —— 这里一次补齐：
      // 回款重算（收入/收款单）+ 应收应付余额 + 资金余额 + 月份索引 + 落盘。
      afterBatch();
      logAudit('import', kind, null, {
        count: made.length, note: mName + (isPay ? '应付' : '应收') + '对账单导入：新增 ' + res.created.added +
          '、已' + (isPay ? '付' : '收') + ' ' + res.created.cleared + '、期初调整 ' + res.created.openAdj + '（批次 ' + batchId + '）'
      });
    }
    // 台账留痕：月结体检第 24 项靠它核「对账单 vs 账面」
    db.settings = db.settings || {};
    var st = db.stmt || (db.stmt = {});
    // v71：原始行也存下来 —— 台账要能「翻出上次导了什么」并一键重导。
    // 只存解析后的行（不存整张 Excel），够还原导入弹窗里的表格。
    var rawLines = [];
    merged.forEach(function (m6) {
      if (m6.__bad) return;
      m6.__lines.forEach(function (l6) {
        rawLines.push({
          party: m6.party, open: l6.raw.open, added: l6.raw.added, cleared: l6.raw.cleared, close: l6.raw.close,
          term: l6.raw.term, rate: m6.rate, noBill: m6.noBill ? '不开票' : '',
          date: lDate(l6) || '', note: lNote(l6)
        });
      });
    });
    var prevEntry = (st[kind] || {})[month];
    var hist = (prevEntry && prevEntry.hist) || [];
    if (prevEntry) {
      hist = hist.concat([{ batch: prevEntry.batch, at: prevEntry.at, rows: prevEntry.rows, detail: !!prevEntry.detail }]).slice(-6);
    }
    (st[kind] || (st[kind] = {}))[month] = {
      batch: batchId, at: new Date().toISOString(), rows: rows.length, detail: detailMode,
      raw: rawLines, hist: hist,
      parties: res.rows.filter(function (r) { return r.status !== 'conflict'; }).map(function (r) {
        /* v224：同一个月重新导一次，不能把「对方已经确认」这件事冲掉 —— 数字重导，确认记录留着 */
        var pv = (prevEntry && (prevEntry.parties || []).filter(function (x) { return x.party === r.party; })[0]) || null;
        return { party: r.party, open: r.stmtOpen, added: r.added, cleared: r.cleared, close: r.close, term: r.term,
          net: r.net, tax: r.tax, noBill: r.noBill, confirmAt: (pv && pv.confirmAt) || '' };
      }),
      /* v279：期初差异是否被「接受」，决定了第 24 项是提示还是拦截。
         接受之后对账单与账面就该完全一致，还差就是真错；没接受时的差额就是那个期初差本身。 */
      openAccepted: accept
    };
    save(true);
    return res;
  }

  /* v224：对账「确认」单独记 —— 客户/供应商几个月后才回话是常态。
     导入只是我们这边把数记了，不等于对方认了；confirmAt 挂在每家上（'' = 待确认）。
     确认状态不卡月结（确认本来就慢，不能因为对方拖着就关不了账），
     但台账里要看得见：谁还没确认、这个月已经拖了多少天。 */
  function dayStr224() { return new Date().toISOString().slice(0, 10); }
  function daysSince224(from, to) {
    var a = Date.parse(String(from || '').slice(0, 10) + 'T00:00:00Z');
    var b = Date.parse(String(to || dayStr224()).slice(0, 10) + 'T00:00:00Z');
    if (isNaN(a) || isNaN(b)) return 0;
    return Math.max(0, Math.round((b - a) / 864e5));
  }
  /* party 传 '*' 表示整批确认；at 传 '' 表示取消确认 */
  function stmtConfirm(kind, month, party, at) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var ent = ((db.stmt || {})[k] || {})[month];
    if (!ent) return { ok: false, msg: '这个月没有对账单' };
    var day = at === undefined || at === null ? dayStr224() : String(at).slice(0, 10);
    var hit = 0;
    (ent.parties || []).forEach(function (p) {
      if (party && party !== '*' && p.party !== party) return;
      p.confirmAt = day || '';
      hit++;
    });
    if (!hit) return { ok: false, msg: '没找到这家' };
    logAudit('confirm', k, null, { month: month, note: (party === '*' ? '整批' : party) + ' 对账确认 ' + (day || '已取消') });
    save(true);
    return { ok: true, hit: hit, at: day };
  }
  function stmtConfirmStats(kind) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var book = (db.stmt || {})[k] || {};
    var today = dayStr224();
    var out = { kind: k, pending: 0, confirmed: 0, oldestDays: 0, oldest: null, byMonth: [] };
    Object.keys(book).forEach(function (m) {
      var e = book[m]; if (!e || !e.batch) return;
      var pend = 0, conf = 0, maxDays = 0, who = '';
      (e.parties || []).forEach(function (p) {
        if (p.confirmAt) { conf++; return; }
        pend++;
        var d = daysSince224(stmtMonthEnd(m), today);
        if (d > maxDays) { maxDays = d; who = p.party || ''; }
      });
      out.pending += pend; out.confirmed += conf;
      if (maxDays > out.oldestDays) { out.oldestDays = maxDays; out.oldest = { month: m, party: who, days: maxDays }; }
      out.byMonth.push({ month: m, pending: pend, confirmed: conf });
    });
    out.byMonth.sort(function (a, b) { return a.month < b.month ? 1 : (a.month > b.month ? -1 : 0); });
    return out;
  }

  /* v71：对账单台账 —— 「导过的对账单翻不出来」这件事的解法。
     列出每个月导过什么（批次、时间、行数、新增/已收/期初调整、是否明细模式），
     点开看每家一行，并可把上次的原始行取回来重导（stmtLedgerRows）。 */
  function stmtLedger(kind) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var book = (db.stmt || {})[k] || {};
    var out = [];
    Object.keys(book).forEach(function (m) {
      var e = book[m];
      if (!e || !e.batch) return;
      var added = 0, cleared = 0, openAdj = 0;
      (e.parties || []).forEach(function (p) {
        added += +p.added || 0;
        cleared += +p.cleared || 0;
      });
      /* v139：台账每家再带上「账上余额」和「差」——
         余额是能比的（对账单说欠 4.6 万、账上 3.2 万，这就是差），
         跟「已付」不一样：已付逐笔比不了（付款不一一对应），余额比得了。 */
      var idx139 = {};
      (db.records.collect || []).forEach(function (c) { idx139[c.id] = String(c.date || '').slice(0, 7); });
      var bookOf = function (party) {
        var b = 0;
        (db.records[k] || []).forEach(function (r) {
          if (r.status === '已作废') return;
          if (arApName(k, r) !== party) return;
          var mk = String(r.date || '').slice(0, 7);
          if (!mk || mk > m) return;
          b += openAtMonth(r, m, idx139);
        });
        return round2(b);
      };
      out.push({
        month: m, batch: e.batch, at: e.at || '', rows: e.rows || (e.parties || []).length,
        parties: (e.parties || []).length, added: round2(added), cleared: round2(cleared),
        confirmed: (e.parties || []).filter(function (p) { return !!p.confirmAt; }).length,
        unconfirmed: (e.parties || []).filter(function (p) { return !p.confirmAt; }).length,
        detail: !!e.detail, hasRaw: !!(e.raw && e.raw.length), hist: e.hist || [],
        list: (e.parties || []).map(function (p) {
          var bk = bookOf(p.party);
          return { party: p.party, open: +p.open || 0, added: +p.added || 0, cleared: +p.cleared || 0,
            close: +p.close || 0, term: p.term, net: +p.net || 0, tax: +p.tax || 0, noBill: !!p.noBill,
            confirmAt: p.confirmAt || '', lagDays: daysSince224(stmtMonthEnd(m), p.confirmAt || undefined),
            book: bk, diff: round2((+p.close || 0) - bk) };
        })
      });
    });
    out.sort(function (a, b) { return a.month < b.month ? 1 : (a.month > b.month ? -1 : 0); });
    return out;
  }
  /* v150：对账单在账套之间搬 —— 老板一本、代账一本，对账单不用重录。
     只搬「对账单说了什么」（期初/新增/已收付/期末），不搬「账上余额」：
     余额是各自账本算出来的，搬过去就假了。 */
  function stmtLedgerPkg(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var book = (db.stmt || {})[k] || {};
    var out = [];
    Object.keys(book).forEach(function (m) {
      var e = book[m];
      if (!e || !e.batch) return;
      if (month && month !== m) return;
      out.push({
        month: m, batch: e.batch, at: e.at || '',
        parties: (e.parties || []).map(function (p) {
          return { party: p.party, open: +p.open || 0, added: +p.added || 0, cleared: +p.cleared || 0,
            close: +p.close || 0, term: p.term, net: +p.net || 0, tax: +p.tax || 0, noBill: !!p.noBill,
            confirmAt: p.confirmAt || '' };
        })
      });
    });
    out.sort(function (a, b) { return a.month < b.month ? -1 : (a.month > b.month ? 1 : 0); });
    return { v: 150, kind: k, from: (db.meta && (db.meta.bookName || db.meta.name)) || '', exportedAt: new Date().toISOString(), batches: out };
  }
  /* 合并：按批次号去重。同名批次默认不覆盖（replace 才覆盖）—— 覆盖会把人家的原始行冲掉。 */
  function stmtLedgerMerge(kind, pkg, opt) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var o = opt || {};
    var res = { ok: false, added: [], skipped: [], replaced: [], bad: [], kind: k };
    if (!pkg || typeof pkg !== 'object' || !Array.isArray(pkg.batches)) { res.bad.push('文件不是对账单包（缺 batches）'); return res; }
    if (pkg.kind && pkg.kind !== k) { res.bad.push('这是' + (pkg.kind === 'payable' ? '应付' : '应收') + '的对账单包，当前台账是' + (k === 'payable' ? '应付' : '应收')); return res; }
    db.stmt = db.stmt || { receivable: {}, payable: {} };
    db.stmt[k] = db.stmt[k] || {};
    var seen = {};
    Object.keys(db.stmt[k]).forEach(function (m) { var e = db.stmt[k][m]; if (e && e.batch) seen[e.batch] = m; });
    pkg.batches.forEach(function (b) {
      if (!b || !b.batch || !b.month || !Array.isArray(b.parties)) { res.bad.push('有一条缺批次号/月份/明细，跳过'); return; }
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month)) { res.bad.push('批次 ' + b.batch + ' 的月份「' + b.month + '」不规范，跳过'); return; }
      if (seen[b.batch] && !o.replace) { res.skipped.push(b.batch); return; }
      var parties = b.parties.filter(function (p) { return p && p.party; }).map(function (p) {
        var x = { party: String(p.party), open: +p.open || 0, added: +p.added || 0, cleared: +p.cleared || 0, close: +p.close || 0 };
        if (p.term != null) x.term = +p.term || 0;
        if (p.net) x.net = +p.net || 0;
        if (p.tax) x.tax = +p.tax || 0;
        if (p.noBill) x.noBill = true;
        if (p.confirmAt) x.confirmAt = String(p.confirmAt).slice(0, 10);
        return x;
      });
      if (!parties.length) { res.bad.push('批次 ' + b.batch + ' 明细是空的，跳过'); return; }
      if (seen[b.batch]) { res.replaced.push(b.batch); delete db.stmt[k][seen[b.batch]]; }
      db.stmt[k][b.month] = { batch: b.batch, at: b.at || '', parties: parties };
      res.added.push(b.batch);
    });
    res.ok = res.added.length > 0;
    if (res.ok) { dropIndex(); save(); logAudit('stmtimport', k, null, { batches: res.added.length }); }
    return res;
  }

  /* v153：刚导进来的那几批，有几家和账上对不上 —— 导完立刻说，别等人自己发现 */
  function stmtImportDiff(kind, batchIds) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var want = {};
    (batchIds || []).forEach(function (b) { want[b] = 1; });
    var bad = [], total = 0;
    stmtLedger(k).forEach(function (x) {
      if (!want[x.batch]) return;
      (x.list || []).forEach(function (p) {
        if (Math.abs(+p.diff || 0) <= 0.005) return;
        bad.push({ month: x.month, party: p.party, stmt: round2(+p.close || 0), book: round2(+p.book || 0), diff: round2(+p.diff || 0) });
      });
    });
    bad.forEach(function (b) { total = round2(total + b.diff); });
    bad.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    return { kind: k, count: bad.length, total: total, rows: bad };
  }

  /* v154：流水勾对批量确认 —— 「这几笔都对，一次认掉」
     两种动作分开做，因为性质不同：
     · 对账单自己生成的流水（src='statement'）已经冲过往来，再认领就是冲两遍 → 只记「核对过」
     · 别的流水如果这户正好只有一张未结单、金额也够 → 顺手认领；否则也只记核对
     核对标记写在 db.stmt[k][月].checked[流水id]，只是留痕，不改任何余额。 */
  function stmtFlowCheckMap(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var e = ((db.stmt || {})[k] || {})[month];
    if (!e) return {};
    e.checked = e.checked || {};
    return e.checked;
  }
  function stmtFlowConfirmPlan(kind, month, flowIds) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var ids = (flowIds || []).map(String);
    var fm = stmtFlowMatch(k, month);
    var checked = stmtFlowCheckMap(k, month);
    var items = [], skipped = [];
    fm.pairs.forEach(function (t) {
      if (ids.length && ids.indexOf(String(t.flowId)) < 0) return;
      if (checked[String(t.flowId)]) { skipped.push({ party: t.party, why: '之前已经核对过' }); return; }
      var f = recOf('fund', t.flowId);
      if (!f) { skipped.push({ party: t.party, why: '这笔流水找不到了' }); return; }
      var mode = 'check', docId = null, why = '';
      if (f.src === 'statement' || f.source === 'statement') {
        why = '对账单自己生成的流水，已经冲过往来，只记核对';
      } else if ((f.claims || []).length) {
        why = '这笔流水已经认领过，只记核对';
      } else {
        var pool = (db.records[k] || []).filter(function (r) {
          if (!live(r) || String(r.status || '') === '已作废') return false;
          if (partyOf(r) !== t.party) return false;
          var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
          return open > 0.005;
        });
        if (pool.length === 1) {
          var open1 = pool[0].openAmt == null ? (+pool[0].amount || 0) : (+pool[0].openAmt || 0);
          if (open1 + 0.01 >= t.amount) { mode = 'claim'; docId = pool[0].id; why = '这户只有一张未结单，金额够'; }
          else why = '唯一一张单的未结金额不够，只记核对';
        } else if (!pool.length) {
          why = '这户账上没有未结单，只记核对';
        } else {
          why = '这户有 ' + pool.length + ' 张未结单，分不清是哪张，只记核对';
        }
      }
      items.push({ flowId: String(t.flowId), party: t.party, amount: t.amount, flowDate: t.flowDate,
        flowTitle: t.flowTitle, flowAmount: t.flowAmount, mode: mode, docId: docId, why: why });
    });
    return { month: month, kind: k, items: items, skipped: skipped,
      checkCount: items.filter(function (x) { return x.mode === 'check'; }).length,
      claimCount: items.filter(function (x) { return x.mode === 'claim'; }).length,
      total: round2(items.reduce(function (a, x) { return a + (+x.amount || 0); }, 0)) };
  }
  function stmtFlowConfirm(kind, month, items) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var e = ((db.stmt || {})[k] || {})[month];
    if (!e) return { ok: false, msg: '这个月还没有对账单批次', checked: 0, claimed: 0 };
    var checked = stmtFlowCheckMap(k, month);
    var claims = [], done = 0, sum = 0;
    (items || []).forEach(function (x) {
      if (!x || !x.flowId) return;
      checked[String(x.flowId)] = { party: x.party || '', at: new Date().toISOString(), amount: round2(+x.amount || 0) };
      done++; sum = round2(sum + (+x.amount || 0));
      if (x.mode === 'claim' && x.docId) claims.push({ fundId: x.flowId, docKind: k, docId: x.docId, take: round2(+x.amount || 0) });
    });
    var res = { ok: done > 0, checked: done, claimed: 0, total: sum, failed: [] };
    if (claims.length) {
      var r = claimApplyMany(claims, {});
      res.claimed = r.count || 0;
      res.failed = r.failed || [];
    }
    dropIndex(); save(true);
    logAudit('stmtflow', k, null, { note: '流水勾对批量确认：核对 ' + done + ' 笔，其中认领 ' + res.claimed + ' 笔（' + month + '）' });
    return res;
  }
  /* v155：差额趋势 —— 近 6 个月「对不上家数 / 合计差」，看是在收敛还是在扩大
     只算有对账单批次的月份：没有批次的月份不是「对上了」，是「还没对」。 */
  function stmtDiffTrend(kind, nBack) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var n = Math.max(2, Math.min(12, nBack || 6));
    var months = Object.keys((db.stmt || {})[k] || {}).sort();
    var use = months.slice(-n);
    var ledger = use.length ? stmtLedger(k) : [];
    var rows = use.map(function (m) {
      var x = ledger.filter(function (y) { return y.month === m; })[0];
      var bad = 0, sum = 0, parties = 0;
      if (x) {
        parties = x.parties || (x.list || []).length;
        (x.list || []).forEach(function (p) {
          if (Math.abs(+p.diff || 0) > 0.005) { bad++; sum = round2(sum + (+p.diff || 0)); }
        });
      }
      return { month: m, label: mLabel(m), parties: parties, bad: bad, sum: sum };
    });
    var first = rows[0] || { bad: 0, sum: 0 }, last = rows[rows.length - 1] || { bad: 0, sum: 0 };
    var worse = rows.length >= 2 && (last.bad > first.bad || Math.abs(last.sum) > Math.abs(first.sum) + 0.005);
    var better = rows.length >= 2 && (last.bad < first.bad || Math.abs(last.sum) < Math.abs(first.sum) - 0.005);
    return { kind: k, rows: rows, first: first, last: last,
      dir: !rows.length ? 'none' : (worse ? 'worse' : (better ? 'better' : 'flat')) };
  }
  /* v156：「对账单已收付」和「本月流水合计」口径对照
     两个数本来就不该相等 —— 对账单按对方记账日、「已收/已付」；流水按银行到账日、「进出的钱」。
     差在哪儿要能说出来，否则会计会以为哪边算错了。 */
  function stmtFlowGap(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var inSide = k === 'receivable';
    var e = ((db.stmt || {})[k] || {})[month];
    var stmtCleared = 0, parties = 0;
    if (e && e.parties) {
      parties = e.parties.length;
      e.parties.forEach(function (p) { stmtCleared = round2(stmtCleared + (+p.cleared || 0)); });
    }
    var flowTotal = 0, fromStmt = 0, flows = 0;
    (db.records.fund || []).forEach(function (f) {
      if (!live(f) || String(f.status || '') === '已作废') return;
      if (String(f.date || '').slice(0, 7) !== month) return;
      if (flowDirOf(f) !== (inSide ? "in" : "out")) return;
      flows++;
      var a = round2(+f.amount || 0);
      flowTotal = round2(flowTotal + a);
      if (f.src === 'statement' || f.source === 'statement') fromStmt = round2(fromStmt + a);
    });
    var noFlow = 0;
    try {
      var nf = inSide ? recvNoFlow(month) : paidNoFlow(month);
      noFlow = round2(+nf.total || 0);
    } catch (err) { noFlow = 0; }
    var gap = round2(stmtCleared - flowTotal);
    return { kind: k, month: month, parties: parties, stmtCleared: stmtCleared,
      flowTotal: flowTotal, flows: flows, fromStmt: fromStmt, other: round2(flowTotal - fromStmt),
      noFlow: noFlow, gap: gap };
  }
  /* v157：跨月那一笔 —— 对账单说收了、本月流水里没有，下个月流水里对得上
     「① 跨月」这句说了等于没说，人要知道是哪两家、哪天到账。 */
  function stmtFlowCross(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var inSide = k === 'receivable';
    var fm = stmtFlowMatch(k, month);
    var next = mShift(month, 1);
    var flows = [];
    (db.records.fund || []).forEach(function (f) {
      if (!live(f) || String(f.status || '') === '已作废') return;
      if (String(f.date || '').slice(0, 7) !== next) return;
      if (flowDirOf(f) !== (inSide ? 'in' : 'out')) return;
      if ((f.claims || []).length) return;
      flows.push(f);
    });
    var items = [], total = 0;
    fm.unmatched.forEach(function (l) {
      var hit = null;
      for (var i = 0; i < flows.length; i++) {
        var a = round2(+flows[i].amount || 0);
        if (Math.abs(a - (+l.amt || 0)) <= 1) { hit = flows[i]; break; }
      }
      if (!hit) return;
      var d0 = l.date ? new Date(l.date + 'T00:00:00') : null;
      var d1 = new Date(String(hit.date).slice(0, 10) + 'T00:00:00');
      var days = d0 && !isNaN(d0.getTime()) ? Math.round((d1 - d0) / 86400000) : null;
      items.push({ party: l.party, date: l.date || '', amt: round2(+l.amt || 0),
        flowId: hit.id, flowDate: String(hit.date).slice(0, 10), flowTitle: hit.title || '',
        flowAmount: round2(+hit.amount || 0), days: days, nextMonth: next });
      total = round2(total + (+l.amt || 0));
    });
    items.sort(function (a, b) { return Math.abs(+a.amt || 0) < Math.abs(+b.amt || 0) ? 1 : -1; });
    return { kind: k, month: month, next: next, items: items, count: items.length, total: total,
      unmatchedCount: fm.unmatched.length };
  }
  /* v158：老差户 —— 不是这个月对不上，是每个月都对不上
     单月看是「这次差 4,000」，连起来看才是「这家一直都差」。 */
  function stmtChronic(kind, nBack) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var n = Math.max(2, Math.min(12, nBack || 6));
    var months = Object.keys((db.stmt || {})[k] || {}).sort().slice(-n);
    var ledger = months.length ? stmtLedger(k) : [];
    var map = {};
    months.forEach(function (m) {
      var x = ledger.filter(function (y) { return y.month === m; })[0];
      if (!x) return;
      (x.list || []).forEach(function (p) {
        if (Math.abs(+p.diff || 0) <= 0.005) return;
        var key = p.party || '(未填往来单位)';
        var o = map[key] || (map[key] = { party: key, months: 0, sum: 0, abs: 0, last: '', lastDiff: 0, list: [] });
        o.months++;
        o.sum = round2(o.sum + (+p.diff || 0));
        o.abs = round2(o.abs + Math.abs(+p.diff || 0));
        o.list.push({ month: m, diff: round2(+p.diff || 0) });
        if (!o.last || m >= o.last) { o.last = m; o.lastDiff = round2(+p.diff || 0); }
      });
    });
    var rows = Object.keys(map).map(function (key) { return map[key]; })
      .filter(function (o) { return o.months >= 2; })
      .sort(function (a, b) { return (b.months - a.months) || (b.abs - a.abs); });
    return { kind: k, months: months.length, rows: rows, count: rows.length,
      chronicMonths: rows.length ? rows[0].months : 0 };
  }
  /* v159：撤销核对 —— 「只记核对」误点了一下也得能退
     只删核对标记；已经认领的那几笔**不会**因此退回 —— 认领走的是撤销栈。 */
  function stmtFlowCheckedList(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var map = stmtFlowCheckMap(k, month);
    var rows = Object.keys(map).map(function (id) {
      var x = map[id] || {};
      var f = recOf('fund', id);
      return { flowId: id, party: x.party || (f ? (f.party || '') : ''), at: x.at || '',
        amount: round2(+x.amount || 0), title: f ? (f.title || '') : '(流水已删)',
        date: f ? String(f.date || '') : '', claimed: !!(f && (f.claims || []).length) };
    }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    return { kind: k, month: month, rows: rows, count: rows.length,
      total: round2(rows.reduce(function (a, x) { return a + (+x.amount || 0); }, 0)) };
  }
  function stmtFlowUncheck(kind, month, flowIds) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var e = ((db.stmt || {})[k] || {})[month];
    if (!e || !e.checked) return { ok: false, msg: '这个月没有核对记录', removed: 0 };
    var ids = (flowIds || []).map(String);
    var removed = 0;
    ids.forEach(function (id) {
      if (e.checked[id]) { delete e.checked[id]; removed++; }
    });
    dropIndex(); save(true);
    if (removed) logAudit('stmtuncheck', k, null, { note: '撤销流水核对 ' + removed + ' 笔（' + month + '）' });
    return { ok: removed > 0, removed: removed };
  }
  /* v152：对账单说收了钱，那笔钱在流水里是哪一笔？
     只给候选、只给按天的接近程度，**不自动认领** —— 金额接近不等于同一笔
     （两家客户同一天都打 5,000 很常见），认错了要拆开很麻烦。 */
  function stmtFlowMatch(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var m = month || (db.meta && db.meta.dataEnd) || '';
    var want = k === 'receivable' ? '流入' : '流出';
    var res = { month: m, kind: k, pairs: [], unmatched: [], freeFlows: 0, claimed: 0 };
    var e = ((db.stmt || {})[k] || {})[m];
    if (!e) return res;
    var lines = [];
    (e.raw || []).forEach(function (l) {
      if (!l || !(+l.cleared > 0.005)) return;
      lines.push({ party: String(l.party || ''), date: String(l.date || ''), amt: round2(+l.cleared || 0), note: String(l.note || '') });
    });
    if (!lines.length) {
      (e.parties || []).forEach(function (p) {
        if (!(+p.cleared > 0.005)) return;
        lines.push({ party: String(p.party || ''), date: '', amt: round2(+p.cleared || 0), note: '' });
      });
    }
    var flows = (db.records.fund || []).filter(function (f) {
      if (!live(f) || String(f.status || '') === '已作废') return false;
      if (String(f.dim || '') !== want) return false;
      return String(f.date || '').slice(0, 7) === m;
    });
    var used = {};
    res.freeFlows = flows.length;
    flows.forEach(function (f) { if (f.claims && f.claims.length) res.claimed++; });
    var dnum = function (d) { return Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000); };
    var cands = [];
    lines.forEach(function (l, i) {
      flows.forEach(function (f) {
        if (f.claims && f.claims.length) return;
        var fa = round2(+f.amount || 0);
        var da = Math.abs(round2(fa - l.amt));
        var dday = null;
        if (l.date && f.date && /^\d{4}-\d{2}-\d{2}/.test(l.date)) {
          dday = Math.abs(dnum(l.date) - dnum(String(f.date).slice(0, 10)));
          if (dday > 7) return;
        }
        if (da > 0.005 && !(da <= 1 && Math.min(fa, l.amt) >= 1)) return; // 只认「一分不差」或「抹零差 1 元以内」
        cands.push({ i: i, id: f.id, party: l.party, ldate: l.date, amt: l.amt, note: l.note,
          fid: f.id, fdate: String(f.date || '').slice(0, 10), famt: fa, ftitle: String(f.title || ''),
          days: dday, score: (da > 0.005 ? 10 : 0) + (dday == null ? 5 : dday) });
      });
    });
    cands.sort(function (a, b) { return a.score - b.score; });
    var takenLine = {};
    cands.forEach(function (c) {
      if (used[c.fid] || takenLine[c.i]) return;
      used[c.fid] = 1; takenLine[c.i] = 1;
      res.pairs.push({ party: c.party, date: c.ldate, amount: c.amt, note: c.note,
        flowId: c.fid, flowDate: c.fdate, flowAmount: c.famt, flowTitle: c.ftitle, days: c.days,
        exact: Math.abs(c.famt - c.amt) <= 0.005 });
    });
    lines.forEach(function (l, i) { if (!takenLine[i]) res.unmatched.push(l); });
    res.freeFlows = flows.filter(function (f) { return !used[f.id] && !(f.claims && f.claims.length); }).length;
    return res;
  }

  /* v151：账龄表也得有「谁和对方对不上」—— 催收的人和核账的人看的是同一批客户。
     aoa 放在 core 里，是为了能被单测直接验（app 层只负责塞进工作簿）。 */
  function stmtDiffAoa(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var isPay = k === 'payable';
    var sd = stmtDiffRows(k, month);
    var other = stmtDiffRows(isPay ? 'receivable' : 'payable', month);
    var aoa = [[isPay ? '对账单差（应付）' : '对账单差（应收）', mLabel(sd.month)],
      [isPay ? '供应商' : '客户', '对账单期末', '账上余额', '差', '说明']];
    sd.rows.forEach(function (r) {
      aoa.push([r.party, r.stmt, r.book, r.diff, r.diff > 0 ? (isPay ? '账上少了（可能漏记采购）' : '账上少了（多半漏单）') : (isPay ? '账上多了（可能多记）' : '账上多了（可能多记或重复录入）')]);
    });
    if (sd.count) aoa.push(['合计 ' + sd.count + ' 家', '', '', sd.total, '']);
    else aoa.push([isPay ? '本月应付对账单每家都对得上' : '本月应收对账单每家都对得上', '', '', 0, '']);
    if (other.count) {
      aoa.push([]);
      aoa.push(['另：' + (isPay ? '应收' : '应付') + '还有 ' + other.count + ' 家对不上（合计差 ' + other.total + '），见' + (isPay ? '应收' : '应付') + '账龄 / 对账单台账']);
    }
    aoa.push([]);
    aoa.push(['说明：差额 = 对账单期末 − 账上余额。为正说明账上少了（可能漏单），为负说明账上多了。只列对不上的，对得上的不在表里。']);
    return aoa;
  }

  /* v149：台账导成表 —— 会计要的不是一段话，是一张能贴进自己底稿的表。
     一个批次一段表头（月份写进第一行），不并表：并了以后「哪个月」这一维就丢了。 */
  function stmtLedgerAoa(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var isPay = k === 'payable';
    var who = isPay ? '供应商' : '客户';
    var all = stmtLedger(k);
    var list = month ? all.filter(function (x) { return x.month === month; }) : all;
    var aoa = [];
    if (!list.length) {
      aoa.push([isPay ? '应付对账单台账' : '应收对账单台账']);
      aoa.push(['本月没有导入过对账单']);
      return aoa;
    }
    list.forEach(function (x, i) {
      if (i) aoa.push([]);
      var book = 0, close = 0, added = 0;
      x.list.forEach(function (p) { book = round2(book + (+p.book || 0)); close = round2(close + (+p.close || 0)); added = round2(added + (+p.added || 0)); });
      aoa.push([mLabel(x.month) + ' · ' + (isPay ? '应付对账单台账' : '应收对账单台账') + '（批次 ' + x.batch + '）']);
      aoa.push([who, '对账单期初', '本月新增', '对账单已' + (isPay ? '付' : '收'), '对账单期末', '账上余额', '差', '备注']);
      x.list.forEach(function (p) {
        var note = [];
        if (p.noBill) note.push('不开票');
        if (p.term) note.push('账期 ' + p.term + ' 天');
        if (p.tax) note.push('含税');
        if (Math.abs(+p.diff || 0) > 0.005) note.push(+p.diff > 0 ? '账上少了' : '账上多了');
        aoa.push([p.party, +p.open || 0, +p.added || 0, +p.cleared || 0, +p.close || 0, +p.book || 0, +p.diff || 0, note.join('；')]);
      });
      aoa.push(['合计 ' + x.parties + ' 家', '', added, x.cleared, close, book, round2(close - book), '']);
      var bad = x.list.filter(function (p) { return Math.abs(+p.diff || 0) > 0.005; });
      aoa.push(['对不上 ' + bad.length + ' 家' + (bad.length ? '（' + bad.map(function (p) { return p.party; }).join('、') + '）' : '')]);
    });
    return aoa;
  }

  /* v148：对账单差按家排出来 —— 账龄看的是「谁欠得久」，这里看的是「谁和对方对不上」。
     两张表放在一起，才看得出「老账是不是因为压根没对上」。 */
  function stmtDiffRows(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    var rows = [];
    stmtLedger(k).forEach(function (x) {
      if (m && x.month !== m) return;
      (x.list || []).forEach(function (p) {
        if (Math.abs(+p.diff || 0) <= 0.005) return;
        rows.push({ party: p.party, stmt: round2(+p.close || 0), book: round2(+p.book || 0), diff: round2(+p.diff || 0), month: x.month });
      });
    });
    rows.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    var total = 0;
    rows.forEach(function (r) { total = round2(total + r.diff); });
    return { month: m, kind: k, rows: rows, count: rows.length, total: total };
  }
  function stmtDiffSummary(month) {
    var r = stmtDiffRows('receivable', month), p = stmtDiffRows('payable', month);
    return { receivable: r, payable: p, count: r.count + p.count, total: round2(r.total + p.total) };
  }

  /* v145：把台账结论压成一段能直接发出去的话。
     小公司对完账要跟客户确认，客户问的从来不是「合计多少」，是「差的那几千是怎么差的」。
     所以按批次一行、对不上的逐家点名，最后一句请对方核对。 */
  function stmtLedgerText(kind, opt) {
    opt = opt || {};
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var isPay = k === 'payable';
    var who = isPay ? '供应商' : '客户';
    var all = stmtLedger(k);
    var list = opt.month ? all.filter(function (x) { return x.month === opt.month; }) : all;
    /* 整数就不带 .00 —— 对账话术里「¥15,000」比「¥15,000.00」好读；有小数才保留两位 */
    var m2 = function (v) {
      var n = Math.round((+v || 0) * 100) / 100;
      var whole = Math.abs(n - Math.round(n)) < 0.005;
      return (n < 0 ? '-' : '') + num(Math.abs(whole ? Math.round(n) : n), whole ? 0 : 2);
    };
    var sg = function (v) { var n = Math.round((+v || 0) * 100) / 100; return (n > 0 ? '+' : '') + '¥' + m2(n); };
    var L = [];
    if (!list.length) {
      L.push('【' + (opt.month ? mLabel(opt.month) + ' ' : '') + '对账结果 · ' + (isPay ? '应付' : '应收') + '】');
      L.push('本月还没有导过' + who + '对账单。等' + who + '把对账单发来，粘进来核一次，账才和对方对得上。');
      return { label: opt.month ? mLabel(opt.month) : '全部', month: opt.month || '', lines: L, text: L.join('\n') };
    }
    list.forEach(function (x) {
      var book = 0, close = 0, bad = [];
      x.list.forEach(function (p) {
        book = round2(book + (+p.book || 0));
        close = round2(close + (+p.close || 0));
        if (Math.abs(+p.diff || 0) > 0.005) bad.push(p);
      });
      var gap = round2(close - book);
      L.push('【' + mLabel(x.month) + ' 对账结果 · ' + (isPay ? '应付' : '应收') + '】');
      L.push('共 ' + x.parties + ' 家：对账单期末 ¥' + m2(close) + '，我们账上 ¥' + m2(book)
        + '，差 ' + (Math.abs(gap) <= 0.005 ? '0（对得上）' : sg(gap)));
      if (bad.length) {
        L.push('对不上 ' + bad.length + ' 家：');
        bad.forEach(function (p) {
          L.push('  · ' + p.party + ' 对账单 ¥' + m2(p.close) + ' / 账上 ¥' + m2(p.book) + ' / 差 ' + sg(p.diff));
        });
      } else {
        L.push('每家都对得上。');
      }
    });
    /* v160：跨月到账 —— 对方会计最关心「我说收了，你账上怎么没有」 */
    if (opt.cross !== false && opt.month) {
      var cx = stmtFlowCross(k, opt.month);
      if (cx && cx.items.length) {
        L.push('');
        L.push('另有 ' + cx.count + ' 笔对上了、钱在路上（合计 ¥' + m2(cx.total) + '）：');
        cx.items.forEach(function (x) {
          L.push('  · ' + x.party + ' 对账单 ' + (x.date || '—') + ' ¥' + m2(x.amt) + '，' + x.flowDate + ' 才到账'
            + (x.days != null ? '（' + x.days + ' 天后）' : ''));
        });
        L.push('这几笔不用补，下月流水进来会自己接上。');
      }
    }
    /* v160：老差户 —— 看全部月份时才提「老是这几家」 */
    if (opt.chronic !== false && list.length >= 2) {
      var ch = stmtChronic(k, 12);
      var mine = (ch.rows || []).filter(function (o) { return list.some(function (x) { return x.month === o.last; }); });
      if (mine.length) {
        L.push('');
        L.push('连着几个月都对不上的 ' + mine.length + ' 家（先修这几家最省事）：');
        mine.slice(0, 5).forEach(function (o) {
          L.push('  · ' + o.party + '：' + o.months + ' 个月里对不上，累计｜差｜¥' + m2(o.abs) + '，最近一次 ' + sg(o.lastDiff));
        });
      }
    }
    L.push('');
    L.push(list.some(function (x) { return x.list.some(function (p) { return Math.abs(+p.diff || 0) > 0.005; }); })
      ? '麻烦' + who + '核一下上面几家，有出入回我，我这边再查单。'
      : '这几个月都对得上，不用回。');
    return { label: opt.month ? mLabel(opt.month) : '全部', month: opt.month || '', lines: L, text: L.join('\n') };
  }

  // 取回某月某类的原始行（重导用）；没有原始行时按 parties 反推一份能导的行
  function stmtLedgerRows(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var e = (((db.stmt || {})[k] || {})[month]) || null;
    if (!e) return [];
    if (e.raw && e.raw.length) return e.raw.map(function (x) { return JSON.parse(JSON.stringify(x)); });
    return (e.parties || []).map(function (p) {
      return { party: p.party, open: p.open, added: p.added, cleared: p.cleared, close: p.close,
        term: p.term, rate: p.tax ? '13%' : '', noBill: p.noBill ? '不开票' : '', date: '', note: '' };
    });
  }
  /* v140：点差额看明细 —— 这家到月末为止的每一张单，最后一行是账上余额合计。
     「差 4,000」到底是漏记一张、多记一张，还是把上月的算进来了，看这一张表就知道。 */
  function stmtPartyDocs(kind0, month, party) {
    var k = kind0 === 'payable' ? 'payable' : 'receivable';
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var rows = [];
    (db.records[k] || []).forEach(function (r) {
      if (!r || r.status === '已作废') return;
      if (String(arApName(k, r)) !== String(party)) return;
      var mk = String(r.date || '').slice(0, 7);
      if (!mk || mk > month) return;   /* 下个月的单不算进本月末 */
      var amt = round2(+r.amount || 0);
      var left = openAtMonth(r, month, idx);
      rows.push({
        id: r.id, date: String(r.date || ''), mk: mk,
        title: r.title || r.note || '', no: r.no || '',
        amount: amt, settled: round2(amt - left), open: round2(left),
        note: r.status === '未完成' ? '未完成' : ''
      });
    });
    rows.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    var total = 0;
    rows.forEach(function (x) { total = round2(total + x.open); });
    return { kind: k, month: month, party: party, rows: rows, total: total, cnt: rows.length };
  }
  // 对账单台账 vs 账面：月结体检用。返回差异清单 + openAccepted（v279 条件拦截用）
  function stmtCheck(month, kind) {
    var st = (db.stmt || {})[kind || 'receivable'] || {};
    var rec = st[month];
    if (!rec || !rec.parties || !rec.parties.length) return { month: month, checked: 0, diffs: [] };
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var out = [];
    rec.parties.forEach(function (p) {
      var book = 0;
      (db.records[kind || 'receivable'] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        if (arApName(kind || 'receivable', r) !== p.party) return;
        var mk = String(r.date || '').slice(0, 7);
        if (!mk || mk > month) return;
        book += openAtMonth(r, month, idx);
      });
      book = round2(book);
      var d = round2(p.close - book);
      if (Math.abs(d) > 0.005) out.push({ party: p.party, stmt: p.close, book: book, diff: d });
    });
    return { month: month, kind: kind || 'receivable', checked: rec.parties.length, diffs: out,
             openAccepted: !!(rec && rec.openAccepted) };
  }
  // ---- v59：模板包（日常流水 + 应收/应付对账单，一本 Excel 三张表）----
  var PACK_SHEETS = [
    { name: '日常流水', kind: 'docs', head: ['类型', '日期', '事项', '往来单位', '金额', '维度', '现金流项目', '备注'] },
    { name: '客户对账单', kind: 'receivable', head: ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '备注'] },
    { name: '供应商对账单', kind: 'payable', head: ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '备注'] }
  ];
  var PACK_FIELDS = {
    docs: [
      ['type', ['类型', '单据类型', 'type']],
      ['date', ['日期', '业务日期', 'date']],
      ['title', ['事项', '业务事项', '摘要', 'title']],
      ['party', ['往来单位', '客户', '供应商', '对方', 'party']],
      ['amount', ['金额', 'amount']],
      ['dim', ['维度', '业务维度', '分类', 'dim']],
      ['cashFlow', ['现金流项目', '现金流', '现金分类', 'cashFlow']],
      ['note', ['备注', 'note']]
    ],
    stmt: [
      ['party', ['客户/供应商', '往来单位', '客户', '供应商', '单位', '名称', 'party']],
      ['open', ['期初余额', '期初', 'opening']],
      ['added', ['本期新增', '新增', '本期发生', '发生额', 'added']],
      ['cleared', ['本期已收(已付)', '本期已收', '本期已付', '已收', '已付', '回款', 'cleared']],
      ['close', ['期末余额', '期末', '余额', 'close']],
      ['term', ['账期天数', '账期', 'term']],
      ['note', ['备注', 'note']]
    ]
  };
  function packKindOf(name) {
    var n = String(name == null ? '' : name).replace(/\s/g, '');
    if (/流水|日常|收付|单据|明细/.test(n)) return 'docs';
    if (/供应商|应付|付款/.test(n)) return 'payable';
    if (/客户|应收|回款/.test(n)) return 'receivable';
    return '';
  }
  // 工作表 → 行对象：自动认表头（第一行有已知列名就当表头），按列名取值，不靠列序
  function packAoaToRows(aoa, kind) {
    var fields = kind === 'docs' ? PACK_FIELDS.docs : PACK_FIELDS.stmt;
    var rows = [];
    if (!aoa || !aoa.length) return rows;
    var start = 0, idx = null;
    for (var r0 = 0; r0 < Math.min(3, aoa.length); r0++) {
      var probe = {};
      (aoa[r0] || []).forEach(function (h, i) { probe[String(h == null ? '' : h).trim()] = i; });
      var hit = 0;
      fields.forEach(function (f) { f[1].forEach(function (m) { if (probe[m] != null) hit++; }); });
      if (hit >= 2) {
        idx = probe; start = r0 + 1; break;
      }
    }
    if (!idx) { idx = {}; fields.forEach(function (f, i) { idx[f[1][0]] = i; }); }
    function pick(cells, names) {
      for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) { var v = cells[idx[names[i]]]; if (v != null) return v; }
      for (var q = 0; q < names.length; q++) {
        for (var h in idx) if (String(h).indexOf(names[q]) === 0) { var v2 = cells[idx[h]]; if (v2 != null) return v2; }
      }
      return '';
    }
    for (var r = start; r < aoa.length; r++) {
      var cells = (aoa[r] || []).map(function (c) { return c == null ? '' : String(c).trim(); });
      if (!cells.join('')) continue;
      var o = {};
      fields.forEach(function (f) { o[f[0]] = pick(cells, f[1]); });
      rows.push(o);
    }
    return rows;
  }
  // 一本书里三张表一起导：日常流水→单据，客户/供应商对账单→往来台账
  function importPack(sheets, opt) {
    opt = opt || {};
    var month = String(opt.month || latestMonth()).slice(0, 7);
    var out = { ok: true, month: month, sheets: [], totals: { docs: 0, docsDup: 0, added: 0, cleared: 0, report: 0, stmtDup: 0 } };
    (sheets || []).forEach(function (sh) {
      var kind = packKindOf(sh.name);
      var line = { name: sh.name, kind: kind, rows: 0, res: null, note: '' };
      if (!kind) { line.note = '不是这三张表，跳过'; out.sheets.push(line); return; }
      var rows = packAoaToRows(sh.aoa, kind);
      line.rows = rows.length;
      if (!rows.length) { line.note = '空表，跳过'; out.sheets.push(line); return; }
      try {
        if (kind === 'docs') {
          if (opt.dry) {
            // 预览不落库：只做字段校验，数一数能不能导
            var bad = 0;
            rows.forEach(function (r) {
              if (!DOC_TYPES[String(r.type || '').trim()] || !normDate(r.date) ||
                !String(r.title || '').trim() || !parseAmt(r.amount)) bad++;
            });
            line.res = { ok: rows.length - bad, dup: 0, skip: bad, errors: [], dry: true };
          } else {
            line.res = batchDocImport(rows, { dedupe: opt.dedupe !== false });
          }
          out.totals.docs += line.res.ok;
          out.totals.docsDup += line.res.dup;
        } else {
          line.res = importStatement(rows, {
            kind: kind, month: month, dry: !!opt.dry,
            fund: opt.fund !== false, report: opt.report !== false, acceptOpen: !!opt.acceptOpen
          });
          out.totals.added = round2(out.totals.added + (line.res.created.added || 0));
          out.totals.cleared = round2(out.totals.cleared + (line.res.created.cleared || 0));
          out.totals.report += line.res.created.report || 0;
          out.totals.stmtDup += line.res.dup || 0;
          if (!line.res.ok) out.ok = false;
        }
      } catch (e) {
        out.ok = false;
        line.note = '出错：' + (e && e.message || e);
      }
      out.sheets.push(line);
    });
    if (!opt.dry) {
      rebuildRecvPaySeries();
      save();
      logAudit('模板包导入', '导 ' + out.sheets.filter(function (x) { return x.kind; }).length + ' 张表，本月 ' + month);
    }
    return out;
  }
  // ---- v60：收支流水（实收实付）批量导入 ----
  var CASH_HEAD = ['日期', '收/支', '金额', '对方单位', '业务分类', '账户', '冲减往来', '摘要'];
  var CASH_FIELDS = [
    ['date', ['日期', '业务日期', '发生日期', 'date']],
    ['dir', ['收/支', '收支', '方向', '类型', 'dir']],
    ['amount', ['金额', '发生额', 'amount']],
    ['party', ['对方单位', '对方', '往来单位', '客户', '供应商', 'party']],
    ['dim', ['业务分类', '分类', '项目', '维度', 'dim']],
    ['account', ['账户', '银行账户', '收付账户', 'account']],
    ['settle', ['冲减往来', '冲往来', '关联往来', 'settle']],
    ['note', ['摘要', '备注', '说明', 'note']]
  ];
  function cashDirOf(v) {
    var t = String(v == null ? '' : v).trim();
    if (/^收|收入|进|流入|回款|收款/.test(t)) return 'in';
    if (/^支|支出|出|流出|付|付款|费用/.test(t)) return 'out';
    return '';
  }
  function cashRowsFromAoa(aoa) {
    var rows = [], start = 0, idx = null;
    for (var r0 = 0; r0 < Math.min(3, (aoa || []).length); r0++) {
      var probe = {};
      (aoa[r0] || []).forEach(function (h, i) { probe[String(h == null ? '' : h).trim()] = i; });
      var hit = 0;
      CASH_FIELDS.forEach(function (f) { f[1].forEach(function (m) { if (probe[m] != null) hit++; }); });
      if (hit >= 2) { idx = probe; start = r0 + 1; break; }
    }
    if (!idx) { idx = {}; CASH_FIELDS.forEach(function (f, i) { idx[f[1][0]] = i; }); }
    function pick(cells, names) {
      for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) { var v = cells[idx[names[i]]]; if (v != null) return v; }
      for (var q = 0; q < names.length; q++) {
        for (var h in idx) if (String(h).indexOf(names[q]) === 0) { var v2 = cells[idx[h]]; if (v2 != null) return v2; }
      }
      return '';
    }
    for (var r = start; r < (aoa || []).length; r++) {
      var cells = (aoa[r] || []).map(function (c) { return c == null ? '' : String(c).trim(); });
      if (!cells.join('')) continue;
      var o = {};
      CASH_FIELDS.forEach(function (f) { o[f[0]] = pick(cells, f[1]); });
      rows.push(o);
    }
    return rows;
  }
  /* 实收实付入账：一行 = 一笔钱进出
     收入 → 收入单（带 actualIn，自动生成资金流入）+ 可选冲应收
     支出 → 支出单（带 actualOut，自动生成资金流出）+ 可选冲应付
     去重按「日期 + 收/支 + 金额 + 对方 + 摘要」，同一张表导两遍不会重复入账。 */
  function importCashFlow(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: true, rows: [], errors: [], dup: 0, dry: !!opt.dry,
      created: { income: 0, expense: 0, fund: 0, settle: 0, amountIn: 0, amountOut: 0 } };
    var seen = {};
    // v69：还要跟「资金流水」比。对账单导入写的流水（src === 'statement'）备注跟银行流水不一样，
    // 只按 cashSig（带备注）比是查不出来的 —— 实测同一笔 3 万回款会变成收入 13 万、资金 6 万。
    var fundSeen = {};
    if (opt.dedupe !== false) {
      ['income', 'expense'].forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          seen[cashSig(String(r.date || '').slice(0, 10), k === 'income' ? 'in' : 'out', r.amount, r.party, r.note)] = 1;
        });
      });
      (db.records.fund || []).forEach(function (r) {
        if (!live(r)) return;
        var fd = String(r.date || '').slice(0, 10);
        var fdir = flowDirOf(r);
        var famt = round2(Math.abs(+r.amount || 0));
        var fp = String(partyOf(r) || '').trim();
        if (!fd || !fdir || !(famt > 0)) return;
        fundSeen[[fd, fdir, famt, fp].join('|')] = r;
      });
    }
    var made = [];
    (rows || []).forEach(function (raw, i) {
      var line = i + 1;
      var dir = cashDirOf(raw.dir);
      var date = normDate(raw.date);
      var amt = parseAmt(raw.amount);
      var partyRaw2 = String(raw.party == null ? '' : raw.party).trim();
      var party = aliasOf(partyRaw2) || partyRaw2;
      var note = String(raw.note == null ? '' : raw.note).trim();
      var dim = String(raw.dim == null ? '' : raw.dim).trim();
      var account = String(raw.account == null ? '' : raw.account).trim() || '基本户';
      var settle = String(raw.settle == null ? '' : raw.settle).trim();
      var row = { line: line, date: date, dir: dir, amount: amt, party: party, dim: dim,
        account: account, settle: settle, note: note, status: 'ok', msg: '', ids: [] };
      if (!dir) { row.status = 'bad'; row.msg = '「收/支」认不出（写 收 / 支，或 收入 / 支出）'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!date) { row.status = 'bad'; row.msg = '日期缺失或格式不对'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!(amt > 0)) { row.status = 'bad'; row.msg = '金额为空或不是正数'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      var sig = cashSig(date, dir, amt, party, note);
      if (opt.dedupe !== false && seen[sig]) {
        row.status = 'dup'; row.msg = '这笔记过了，跳过'; res.dup++; res.rows.push(row); return;
      }
      var fkey = [date, dir, round2(amt), String(party || '').trim()].join('|');
      if (opt.dedupe !== false && fundSeen[fkey]) {
        var fHit = fundSeen[fkey];
        row.status = 'dup';
        row.msg = (fHit.src === 'statement' || fHit.source === 'statement')
          ? '对账单导入时已经记过这笔' + (dir === 'in' ? '回款' : '付款') + '，跳过'
          : '这笔钱在资金流水里已经有了，跳过';
        res.dup++; res.rows.push(row); return;
      }
      seen[sig] = 1;
      var isIn = dir === 'in';
      var title = note || ((isIn ? '收到' : '支付') + (party ? ' · ' + party : '') + ' ' + amt);
      var isSettle = !!settle;
      row.msg = isSettle
        ? (isIn ? '收回应收 ' : '支付应付 ') + amt + '，冲减「' + settle + '」' + (isIn ? '应收' : '应付') + '，资金' + (isIn ? '流入' : '流出')
        : (isIn ? '记收入' : '记支出') + ' ' + amt + '，资金' + (isIn ? '流入' : '流出');
      // 预览也要汇总：否则界面上收入/支出全是 0，等于没预览
      if (opt.dry) {
        if (isSettle) res.created.settle++;
        else if (isIn) res.created.income++;
        else res.created.expense++;
        if (isIn) res.created.amountIn = round2(res.created.amountIn + amt);
        else res.created.amountOut = round2(res.created.amountOut + amt);
        res.created.fund++;
        res.rows.push(row);
        return;
      }
      {
        if (isSettle) {
          /* v252：填了「冲减往来」的这一行是「收回旧账 / 还旧账」，不是新收入、新费用。
             以前既记收入/费用、又记收款单/付款单、又记流水 → 收入多计一笔，
             应收/应付两头记（实测：收 5 万冲应收 → 其他应付款 −5 万；付 2 万冲应付 → 应付多 2 万）。
             现在只建「收款单 / 付款单」，再配一笔带 source 的流水；凭证层按单据链接入账（单据+流水只记一次）。 */
          var docRec = isIn ? addRecord('collect', {
            date: date, title: title + '（冲应收）', party: settle, dim: '回款',
            amount: amt, recovered: amt, round: '实收', src: 'cashImport', note: note
          }, { silent: true, noUndo: true, batch: true }) : addRecord('payable', {
            date: date, title: title + '（冲应付）', supplier: settle, party: settle, dim: '采购货款',
            amount: amt, paid: amt, openAmt: 0, src: 'cashImport', note: note
          }, { silent: true, noUndo: true, batch: true });
          if (!docRec) { row.status = 'bad'; row.msg = '记账失败（可能该月已关账）'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
          made.push({ mod: isIn ? 'collect' : 'payable', rec: JSON.parse(JSON.stringify(docRec)) });
          row.ids.push(docRec.id);
          res.created.settle++;
          var fSet = addRecord('fund', {
            date: date, title: (isIn ? '实收 · ' : '实付 · ') + title, party: party || settle,
            dim: isIn ? '流入' : '流出', amount: amt, status: '已完成', account: account,
            cashFlow: '经营', source: isIn ? 'collect' : 'payable', sourceId: docRec.id
          }, { silent: true, noUndo: true, batch: true });
          if (fSet) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(fSet)) }); row.ids.push(fSet.id); }
          if (isIn) res.created.amountIn = round2(res.created.amountIn + amt);
          else res.created.amountOut = round2(res.created.amountOut + amt);
          res.rows.push(row);
          return;
        }
        var rec = addRecord(isIn ? 'income' : 'expense', {
          date: date, title: title, party: party,
          dim: dim || undefined,
          applicant: isIn ? undefined : (party || '现金'),
          amount: amt,
          actualIn: isIn ? amt : undefined,
          actualOut: isIn ? undefined : amt,
          account: account,
          note: note,
          src: 'cashImport', status: '已完成'
        }, { silent: true, noUndo: true, batch: true });
        if (rec) {
          made.push({ mod: isIn ? 'income' : 'expense', rec: JSON.parse(JSON.stringify(rec)) });
          row.ids.push(rec.id);
          if (isIn) { res.created.income++; res.created.amountIn = round2(res.created.amountIn + amt); }
          else { res.created.expense++; res.created.amountOut = round2(res.created.amountOut + amt); }
        } else { row.status = 'bad'; row.msg = '记账失败（可能该月已关账）'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      }
      res.rows.push(row);
    });
    res.created.fund = (db.records.fund || []).filter(function (f) { return f.src === 'cashImport' || (f.source && f.sourceId && made.some(function (m) { return m.rec.id === f.sourceId; })); }).length;
    if (!opt.dry) {
      if (made.length) {
        pushUndo({ type: 'batchCreate', recs: made, label: '导入收支流水 ' + made.length + ' 条' });
        // v78：收入/支出/收款单都走 batch，逐条重算被跳过 —— 这里一次补齐回款/余额/资金/月份/落盘。
        afterBatch();
        logAudit('import', 'cashFlow', null, { count: made.length,
          note: '收支流水导入：收入 ' + res.created.income + ' 笔，支出 ' + res.created.expense + ' 笔，冲往来 ' + res.created.settle + ' 笔，资金流入 ' + res.created.amountIn + '，流出 ' + res.created.amountOut });
      }
    }
    return res;
  }
  function cashSig(date, dir, amount, party, note) {
    return [String(date || '').slice(0, 10), dir, round2(+amount || 0), String(party || '').trim(), String(note || '').trim()].join('|');
  }
  function batchDocImport(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: 0, dup: 0, skip: 0, fund: 0, byType: {}, errors: [], ids: [] };
    ['收款', '付款', '报销', '收入', '支出'].forEach(function (t) { res.byType[t] = 0; });
    var seen = {};
    if (opt.dedupe !== false) {
      Object.keys(db.records).forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          seen[docSig(String(r.date || '').slice(0, 10), r.title, r.party || r.supplier || r.customer || r.applicant, r.amount)] = 1;
        });
      });
    }
    var made = [];
    (rows || []).forEach(function (raw, i) {
      var type = String(raw.type == null ? '' : raw.type).trim();
      var k = DOC_TYPES[type];
      var line = i + 1;
      if (!k) {
        res.skip++;
        res.errors.push({ line: line, msg: '类型「' + (type || '空') + '」不认识，只支持 收款 / 付款 / 报销' });
        return;
      }
      var date = normDate(raw.date);
      var title = String(raw.title == null ? '' : raw.title).trim();
      var amount = parseAmt(raw.amount);
      if (!date) { res.skip++; res.errors.push({ line: line, msg: '日期缺失或格式不对' }); return; }
      if (!title) { res.skip++; res.errors.push({ line: line, msg: '业务事项为空' }); return; }
      if (!amount) { res.skip++; res.errors.push({ line: line, msg: '金额为空或为 0' }); return; }
      var partyRaw2 = String(raw.party == null ? '' : raw.party).trim();
      var party = aliasOf(partyRaw2) || partyRaw2;
      var cfRaw = String(raw.cashFlow == null ? '' : raw.cashFlow).trim();
      var cashFlow = /投资/.test(cfRaw) ? '投资' : (/筹资|融资|借款/.test(cfRaw) ? '筹资' : (/经营/.test(cfRaw) ? '经营' : ''));
      if (opt.dedupe !== false) {
        var sg = docSig(date, title, party, amount);
        if (seen[sg]) { res.dup++; return; }
        seen[sg] = 1;
      }
      var rec = {
        date: date, title: title, party: party,
        dim: String(raw.dim == null ? '' : raw.dim).trim(),
        amount: amount,
        status: String(raw.status == null ? '' : raw.status).trim() || '已完成'
      };
      if (k === 'collect') {
        rec.recovered = amount;
        rec.round = String(raw.round == null ? '' : raw.round).trim() || '第1轮';
      } else if (k === 'payable') {
        rec.supplier = party;
        rec.paid = amount;
        rec.openAmt = 0;
      } else if (k === 'expense') {
        rec.applicant = party;
        if (String(raw.dim || '').trim()) rec.budgetItem = String(raw.dim).trim();
      } else if (k === 'fund') {
        rec.direction = '流出';
        rec.account = String(raw.account == null ? '' : raw.account).trim() || '基本户';
      }
      if (opt.dry) {
        // 预览：只校验、只统计，一条都不写
        made.push({ mod: k, rec: Object.assign({ id: 'dry-' + line }, rec) });
        res.ok++;
        res.byType[type] = (res.byType[type] || 0) + 1;
        if (opt.fund && (k === 'collect' || k === 'payable' || k === 'expense')) res.fund++;
        return;
      }
      var saved = addRecord(k, rec, { silent: true, noUndo: true, batch: true });
      if (!saved) {
        res.skip++;
        res.errors.push({ line: line, msg: date.slice(0, 7) + ' 已关账，不能补录（可在「月结与期初」里开账后再导）' });
        return;
      }
      made.push({ mod: k, rec: JSON.parse(JSON.stringify(saved)) });
      res.ok++;
      res.byType[type] = (res.byType[type] || 0) + 1;
      if (opt.fund && (k === 'collect' || k === 'payable' || k === 'expense')) {
        /* v252：补上 source（collect / payable / expense）—— 这条流水跟哪张单是一回事，
           凭证层要按链接入账（单据 + 流水只记一次）。不写 source 时凭证只能靠标题猜：
           实测 70 笔「回款」被猜成借 1122 贷 1122、收款单又被当成无流水挂 2241，应收直接少掉一倍。 */
        var fundRec = {
          date: date, title: title, party: party,
          dim: k === 'collect' ? '流入' : '流出', amount: amount,
          status: '已完成', account: String(raw.account == null ? '' : raw.account).trim() || '基本户',
          source: k, sourceId: saved.id
        };
        if (cashFlow) fundRec.cashFlow = cashFlow;
        var savedFund = addRecord('fund', fundRec, { silent: true, noUndo: true });
        if (savedFund) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(savedFund)) }); res.fund++; }
      }
    });
    res.preview = made.map(function (x) {
      return { mod: x.mod, name: MODNAME_OF(x.mod), date: x.rec.date, title: x.rec.title, party: x.rec.party, amount: x.rec.amount };
    });
    if (opt.dry) return res;
    if (made.length) {
      pushUndo({ type: 'batchCreate', recs: made, label: '批量导入 ' + made.length + ' 条' });
      logAudit('import', null, null, { count: made.length, note: '批量导入 ' + made.length + ' 条（收款 ' + res.byType['收款'] + ' / 付款 ' + res.byType['付款'] + ' / 报销 ' + res.byType['报销'] + '）' });
      rebuildRecvPaySeries();
      if (res.fund) rebaseCashSeries();
      res.ids = made.map(function (x) { return x.rec.id; });
      save(true);
    }
    return res;
  }

  /* v79：按「指定单据」冲销 —— 不是 FIFO，而是你点哪张就冲哪张。
     这是「A 付的其实是 B 的货款」「一笔款分冲三张单」的唯一正确做法：
     钱与单的对应关系由人来指，不由日期猜。targets = [{id, amt?}]，
     amt 省略就按该单剩余未结额冲满。 */
  /* ---------- v90：代收代付 ----------
     钱不是单据上那个往来单位打的（A 付 B 的货款）。这里不新增单据类型，
     只在被冲的那张单上留一行「谁打的、替谁打的」：单据归属不变（仍挂 B），
     所以两个维度都查得到 —— 按业务方 B 看单据，按结算方 A 看明细。 */
  function noteAgent(r, amt, settleParty, byId, isRecv, mk) {
    var sp = String(settleParty || '').trim();
    if (!r || !sp) return false;
    var biz = String((isRecv ? r.party : (r.supplier || r.party)) || '').trim();
    if (!biz) return false;
    if (normParty(biz) === normParty(sp)) return false;
    r.agentAmt = round2((+r.agentAmt || 0) + (+amt || 0));
    r.agentLog = (r.agentLog || []).concat([{
      party: sp, biz: biz, amt: round2(+amt || 0),
      date: String(mk || '').slice(0, 7), by: byId || null, dir: isRecv ? 'in' : 'out'
    }]);
    return true;
  }
  /* 代收代付明细：按发生月份 + 结算方/业务方模糊筛选 */
  function agentDetails(month, filter) {
    filter = filter || {};
    var mk = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : '';
    var sp = normParty(String(filter.settleParty || '').trim());
    var bp = normParty(String(filter.bizParty || '').trim());
    var rows = [], total = 0;
    ['receivable', 'payable'].forEach(function (k) {
      var isRecv = k === 'receivable';
      (db.records[k] || []).forEach(function (r) {
        if (String(r.status || '') === '已作废') return;
        var bizRaw = String((isRecv ? r.party : (r.supplier || r.party)) || '').trim();
        var bizN = normParty(bizRaw);
        (r.agentLog || []).forEach(function (a) {
          var m2 = String(a.date || '').slice(0, 7);
          if (mk && m2 && m2 !== mk) return;
          var spRaw = String(a.party || '').trim();
          if (sp && normParty(spRaw).indexOf(sp) < 0) return;
          if (bp && bizN.indexOf(bp) < 0) return;
          var amt = round2(+a.amt || 0);
          rows.push({
            month: m2 || mk, date: String(a.date || ''), kind: isRecv ? '应收' : '应付',
            dir: isRecv ? 'in' : 'out', dirText: isRecv ? '代收' : '代付', docTitle: String(r.title || ''),
            docDate: String(r.date || '').slice(0, 10),
            bizParty: bizRaw || '—', settleParty: spRaw || '—', amount: amt
          });
          total = round2(total + amt);
        });
      });
    });
    rows.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || (b.amount - a.amount); });
    var bySettle = {};
    rows.forEach(function (x) { bySettle[x.settleParty] = round2((bySettle[x.settleParty] || 0) + x.amount); });
    return {
      month: mk, rows: rows, count: rows.length, total: total,
      settleParties: Object.keys(bySettle).map(function (k) { return { party: k, amount: bySettle[k] }; })
        .sort(function (a, b) { return b.amount - a.amount; })
    };
  }
  function settleTargets(kind, amount, targets, month, opts) {
    var dryRun = opts && opts.dryRun;
    var isRecv = kind !== 'payable';
    var pool = (db.records[kind] || []).filter(function (r) {
      return live(r) && (+r.openAmt || 0) > 0.005;
    });
    var idx = {};
    pool.forEach(function (r) { idx[r.id] = r; });
    var left = Math.max(0, round2(+amount || 0));
    var applied = [], missed = [];
    (targets || []).forEach(function (t) {
      var r = idx[t && t.id];
      if (!r) { missed.push({ id: t && t.id, why: '找不到这张单或已结清' }); return; }
      if (left <= 0.005) { missed.push({ id: r.id, why: '这笔钱已经分完了' }); return; }
      var open = round2(+r.openAmt || 0);
      var want = (t.amt != null && +t.amt > 0) ? round2(+t.amt) : open;
      var take = round2(Math.min(open, Math.min(want, left)));
      if (take <= 0) { missed.push({ id: r.id, why: '没有可冲余额' }); return; }
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: isRecv ? r.party : (r.supplier || r.party) });
      left = round2(left - take);
      if (!dryRun) {
        r.openAmt = round2(open - take);
        if (isRecv) { /* 应收 */ } else { r.paid = round2((+r.paid || 0) + take); }
        if (r.openAmt <= 0.005) { r.openAmt = 0; if (r.status !== '已作废') r.status = '已完成'; }
        r.settledBy = r.settledBy || [];
        r.settledBy.push(isRecv
          ? { collect: currentCollectId || null, at: month || String(r.date || '').slice(0, 7), amt: take }
          : { pay: currentPayId || null, at: month || String(r.date || '').slice(0, 7), amt: take });
        /* v90：这笔钱如果是从别的往来单位打过来的，记成代收/代付 */
        noteAgent(r, take, opts && opts.party, isRecv ? currentCollectId : currentPayId, isRecv, month);
      }
    });
    /* 钱没分完：默认把余款按 FIFO 接着冲（同户），冲完还有剩就是预收/预付。
       opts.tail === false 时余款一律不进 FIFO，留在预收里等人指。 */
    /* 全部指错时不能退回 FIFO 把钱随手冲掉 —— 那是把人的错误指令变成账上的错冲。
       宁可留下预收款，让人回去改。 */
    var allMissed = !!(targets && targets.length) && applied.length === 0 && missed.length > 0;
    if (left > 0.005 && opts && opts.tail !== false && !allMissed) {
      var party = opts.party;
      var tail = isRecv ? settleInMonth(left, month || '', party, dryRun, !!opts.cross)
                        : payInMonth(left, month || '', party, dryRun, !!opts.cross);
      applied = applied.concat(tail.applied || []);
      left = tail.leftover;
    }
    if (!dryRun && !(opts && opts.noRebuild)) rebuildRecvPaySeries();
    return { applied: applied, total: appliedTotalOf(amount, left), leftover: round2(left), missed: missed };
  }

  /* v79：应收应付互抵（A 欠我 10 万，我也欠 A 8 万 → 两边同时对冲 8 万，不动一分钱）。
     这是「相互之间的对冲」：实际收付里常见，但账上如果只做一边，
     就会出现「我付了钱、应收还挂着」的假象。两边同时减才是真相。 */
  function contraSettle(party, amount, month, opts) {
    opts = opts || {};
    var dryRun = !!opts.dryRun;
    var mk = String(month || '').slice(0, 7);
    var rcPool = openReceivablePool(party, false).filter(function (r) { return !mk || String(r.date || '').slice(0, 7) <= mk; });
    var pyPool = openPayablePool(party, false).filter(function (r) { return !mk || String(r.date || '').slice(0, 7) <= mk; });
    var rcTotal = 0, pyTotal = 0;
    rcPool.forEach(function (r) { rcTotal = r2(rcTotal + (+r.openAmt || 0)); });
    pyPool.forEach(function (r) { pyTotal = r2(pyTotal + (+r.openAmt || 0)); });
    var cap = r2(Math.min(rcTotal, pyTotal, +amount || 0));
    if (!(cap > 0.005)) {
      return { ok: false, why: rcTotal <= 0.005 ? '这家没有未收应收' : (pyTotal <= 0.005 ? '这家没有未付应付' : '可抵金额为 0'),
        rcTotal: rcTotal, pyTotal: pyTotal, amount: 0, appliedRc: [], appliedPy: [] };
    }
    var left = cap, appliedRc = [], appliedPy = [];
    var i = 0, j = 0;
    while (left > 0.005 && i < rcPool.length && j < pyPool.length) {
      var rr = rcPool[i], pp = pyPool[j];
      var ro = +rr.openAmt || 0, po = +pp.openAmt || 0;
      var take = round2(Math.min(ro, po, left));
      if (take <= 0.005) { if (ro <= 0.005) i++; else j++; continue; }
      appliedRc.push({ id: rr.id, amt: take, date: rr.date, title: rr.title, party: rr.party });
      appliedPy.push({ id: pp.id, amt: take, date: pp.date, title: pp.title, party: pp.supplier || pp.party });
      left = round2(left - take);
      if (!dryRun) {
        var contraId = 'contra-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        rr.openAmt = round2(ro - take);
        if (rr.openAmt <= 0.005) { rr.openAmt = 0; if (rr.status !== '已作废') rr.status = '已完成'; }
        rr.settledBy = rr.settledBy || [];
        rr.settledBy.push({ contra: contraId, at: mk || String(rr.date || '').slice(0, 7), amt: take });
        pp.openAmt = round2(po - take);
        if (pp.openAmt <= 0.005) { pp.openAmt = 0; if (pp.status !== '已作废') pp.status = '已完成'; }
        pp.settledBy = pp.settledBy || [];
        pp.settledBy.push({ contra: contraId, at: mk || String(pp.date || '').slice(0, 7), amt: take });
      }
      if ((+rr.openAmt || 0) <= 0.005) i++;
      if ((+pp.openAmt || 0) <= 0.005) j++;
    }
    if (!dryRun) {
      /* 互抵是两边同时动的账，撤销时必须一起回退，所以快照按键存两边 */
      pushUndo({
        type: 'contra', label: '互抵 ' + money(round2(cap - left), 0) + '（' + party + '）',
        rc: appliedRc.map(function (x) { return { id: x.id, amt: x.amt }; }),
        py: appliedPy.map(function (x) { return { id: x.id, amt: x.amt }; })
      });
      rebuildRecvPaySeries();
      if (opts.log !== false) {
        logAudit('contra', 'receivable', party, { note: '应收应付互抵 ' + money(cap, 0) + '（' + party + '）' });
      }
      if (opts.save !== false) save(true);
    }
    return { ok: true, amount: round2(cap - left), rcTotal: rcTotal, pyTotal: pyTotal,
      appliedRc: appliedRc, appliedPy: appliedPy, leftover: round2(left) };
  }

  /* v79：能互抵的往来户清单 —— 两边都有未结的才列出来，免得人去翻。 */
  function contraCandidates(month) {
    var mk = String(month || '').slice(0, 7);
    var rc = {}, py = {};
    (db.records.receivable || []).forEach(function (r) {
      var o = +r.openAmt || 0;
      if (o <= 0.005 || r.status === '已作废') return;
      if (mk && String(r.date || '').slice(0, 7) > mk) return;
      var k = String(r.party || '').trim(); if (!k) return;
      rc[k] = round2((rc[k] || 0) + o);
    });
    (db.records.payable || []).forEach(function (r) {
      var o = +r.openAmt || 0;
      if (o <= 0.005 || r.status === '已作废') return;
      if (mk && String(r.date || '').slice(0, 7) > mk) return;
      var k = String(r.supplier || r.party || '').trim(); if (!k) return;
      py[k] = round2((py[k] || 0) + o);
    });
    var out = [];
    Object.keys(rc).forEach(function (k) {
      if (!(py[k] > 0.005)) return;
      out.push({ party: k, rc: rc[k], py: py[k], cap: round2(Math.min(rc[k], py[k])), gap: round2(rc[k] - py[k]) });
    });
    out.sort(function (a, b) { return b.cap - a.cap; });
    return out;
  }

  /* v91：跨户对冲（客商相抵）—— C 欠我 3,000，我欠 Z 2,000，两家说好抵掉。
     和 v79 的「同户互抵」不是一回事：那个要求往来单位同名（既是客户又是供应商），
     这个允许「我欠 Z 的」和「C 欠我的」直接对抵 —— 小公司实际经常这么干，而且往往是两个不相干的户。
     硬约束（都是为了"抵完还能对回账"）：
       ① 抵的金额 ≤ min(两张单各自的未结额)，超了直接报「最多只能抵 ¥Z」；
       ② 只写一条 netting 记录 + 两边单据各减未结额：不写资金流水、不动账户余额、不进现金流量表；
       ③ 两边各推一条 settledBy（键 netting），勾稽第 15 项认得它，全库合计才不会差；
       ④ 撤销必须两边一起回退，所以快照把两边 id 一起存，并逐条留痕（台账能逐行撤）。 */
  function findById(kind, id) {
    var a = db.records[kind] || [];
    for (var i = 0; i < a.length; i++) if (String(a[i].id) === String(id)) return a[i];
    return null;
  }
  /* 能拿来对冲的单：未结 > 0、没作废、月份不晚于当前月 */
  function nettingPool(kind, month) {
    var mk = String(month || '').slice(0, 7);
    return (db.records[kind] || []).filter(function (r) {
      if (!live(r)) return false;
      if ((+r.openAmt || 0) <= 0.005) return false;
      if (mk && String(r.date || '').slice(0, 7) > mk) return false;
      return true;
    }).map(function (r) {
      return {
        id: r.id, date: String(r.date || '').slice(0, 10), title: String(r.title || ''),
        party: partyOf(r), open: round2(+r.openAmt || 0)
      };
    }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || (b.open - a.open); });
  }
  /* 预演：不动账，先把「最多能抵多少、抵完各剩多少」算出来给人看 */
  function nettingPreview(recvId, payId) {
    var rc = findById('receivable', recvId), py = payId ? findById('payable', payId) : null;
    if (!rc) return { ok: false, why: '先选一张应收单', maxAmt: 0 };
    if (!py) return { ok: false, why: '再选一张应付单', maxAmt: 0 };
    if (!live(rc) || !live(py)) return { ok: false, why: '作废的单不能对冲', maxAmt: 0 };
    var ro = round2(+rc.openAmt || 0), po = round2(+py.openAmt || 0);
    if (ro <= 0.005 || po <= 0.005) {
      return { ok: false, why: (ro <= 0.005 ? '这张应收已经收完了' : '这张应付已经付完了'), maxAmt: 0 };
    }
    var maxAmt = round2(Math.min(ro, po));
    var same = normParty(partyOf(rc)) === normParty(partyOf(py));
    return {
      ok: true, maxAmt: maxAmt, sameParty: same,
      recv: { id: rc.id, party: partyOf(rc), title: String(rc.title || ''), date: String(rc.date || '').slice(0, 10), open: ro },
      pay: { id: py.id, party: partyOf(py), title: String(py.title || ''), date: String(py.date || '').slice(0, 10), open: po },
      recvAfter: round2(ro - maxAmt), payAfter: round2(po - maxAmt),
      warn: same ? '' : '两家不是同一个往来单位（' + partyOf(rc) + ' / ' + partyOf(py) + '），'
        + '对抵等于替其中一家认了账。对账单上请写清「与谁对冲」，别只写"抵账"。'
    };
  }
  /* 真抵：一笔只动两张单的未结额，钱一分没动 */
  function netting(recvId, payId, amount, date, note) {
    var amt = round2(+amount || 0);
    if (!(amt > 0.005)) return { ok: false, why: '金额要大于 0' };
    /* 连点防抖：必须在预演之前判 —— 一笔抵完单据就变 0，预演会先报"已经付完了"，
       人看到的是"已付完"而不是"别连点"，就不知道该刷新还是该住手。
       只拦「同一对单据 + 同一个金额 + 3 秒内」：连点产生的重复本来就是同金额，
       故意分两次抵不同金额是正常业务，不能被误伤。 */
    var now = Date.now();
    var dup = (db.nettings || []).filter(function (n) {
      if (n.voidAt) return false;
      if (String(n.recvId) !== String(recvId) || String(n.payId) !== String(payId)) return false;
      if (Math.abs((+n.amount || 0) - amt) > 0.005) return false;
      var t = Date.parse(n.createdAt || '');
      return isFinite(t) && now - t < 3000;
    })[0];
    if (dup) return { ok: false, why: '刚提交过同样金额的一笔，别连点（3 秒内同一对单据同金额只认一次）' };
    var pv = nettingPreview(recvId, payId);
    if (!pv.ok) return { ok: false, why: pv.why };
    if (amt > pv.maxAmt + 0.005) return { ok: false, why: '最多只能抵 ' + money(pv.maxAmt, 0) + '（两边未结里小的那个）' };
    var key = 'n|' + recvId + '|' + payId;
    var rc = findById('receivable', recvId), py = findById('payable', payId);
    var id = 'nt-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    var mk = String(date || '').slice(0, 7) || String(rc.date || '').slice(0, 7);
    rc.openAmt = round2((+rc.openAmt || 0) - amt);
    if (rc.openAmt <= 0.005) { rc.openAmt = 0; if (rc.status !== '已作废') rc.status = '已完成'; }
    rc.settledBy = (rc.settledBy || []).concat([{ netting: id, at: mk, amt: amt }]);
    py.openAmt = round2((+py.openAmt || 0) - amt);
    if (py.openAmt <= 0.005) { py.openAmt = 0; if (py.status !== '已作废') py.status = '已完成'; }
    py.settledBy = (py.settledBy || []).concat([{ netting: id, at: mk, amt: amt }]);
    if (!db.nettings) db.nettings = [];
    db.nettings.push({
      id: id, recvId: rc.id, payId: py.id, amount: amt, date: String(date || rc.date || ''),
      month: mk, note: String(note || '').trim(),
      partyR: partyOf(rc), partyP: partyOf(py),
      sameParty: pv.sameParty, createdAt: new Date().toISOString(), voidAt: null
    });
    /* v100：对冲没有资金流，但它确实是「应收被冲掉」的一种 —— 主表里必须留一条，
       否则「应收已冲销额」永远比实际少一块（勾稽第 15 项会一直报差）。 */
    if (typeof settleAddRaw === 'function') {
      settleAddRaw(db, {
        flowId: null, kind: 'netting', docType: 'recv', docId: rc.id, counterDocId: py.id,
        amount: amt, bizParty: partyOf(rc), settleParty: partyOf(rc),
        date: String(date || rc.date || ''), note: '对冲（应付侧 ' + (partyOf(py) || py.id) + '）'
      });
    }
    pushUndo({ type: 'netting', label: '对冲 ' + money(amt, 0) + '（' + partyOf(rc) + ' ↔ ' + partyOf(py) + '）', id: id });
    rebuildRecvPaySeries();
    logAudit('netting', 'receivable', partyOf(rc), { note: '与 ' + partyOf(py) + ' 对冲 ' + money(amt, 0) });
    save(true);
    return { ok: true, id: id, amount: amt, recvAfter: round2(+rc.openAmt || 0), payAfter: round2(+py.openAmt || 0) };
  }
  /* 撤销一笔对冲：两边一起回退。台账逐行撤，也走这里。 */
  function unNetting(id) {
    var list = db.nettings || [], nt = null;
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) nt = list[i];
    if (!nt) return { ok: false, why: '没找到这笔对冲' };
    if (nt.voidAt) return { ok: false, why: '这笔已经撤过了' };
    var rc = findById('receivable', nt.recvId), py = findById('payable', nt.payId);
    [rc, py].forEach(function (r) {
      if (!r) return;
      r.openAmt = round2((+r.openAmt || 0) + (+nt.amount || 0));
      if (String(r.status) === '已完成' && r.openAmt > 0.005) r.status = '处理中';
      r.settledBy = (r.settledBy || []).filter(function (z) { return String(z.netting || '') !== String(id); });
    });
    nt.voidAt = new Date().toISOString();
    if (typeof settleAddRaw === 'function' && typeof settleAliveOf === 'function') {
      var alv = settleAliveOf().filter(function (x) {
        return x.kind === 'netting' && String(x.docId) === String(nt.recvId) && Math.abs((+x.amount || 0) - (+nt.amount || 0)) < 0.005;
      }).pop();
      if (alv) {
        settleAddRaw(db, {
          flowId: null, kind: 'netting', docType: 'recv', docId: alv.docId, counterDocId: alv.counterDocId,
          amount: -(+alv.amount || 0), bizParty: alv.bizParty, settleParty: alv.settleParty,
          date: new Date().toISOString().slice(0, 10), note: '撤销对冲 ' + alv.id, undoOf: alv.id
        });
      }
    }
    rebuildRecvPaySeries();
    logAudit('unnetting', 'receivable', nt.partyR || '', { note: '撤销对冲 ' + money(nt.amount, 0) + '（' + (nt.partyR || '') + ' ↔ ' + (nt.partyP || '') + '）' });
    save(true);
    return { ok: true, amount: round2(+nt.amount || 0) };
  }
  /* 对冲台账：默认只看当月，month 传 '' 看全部 */
  function nettingLog(month) {
    var mk = String(month || '').slice(0, 7);
    return (db.nettings || []).filter(function (n) {
      if (mk && String(n.month || '') !== mk) return false;
      return true;
    }).map(function (n) {
      return {
        id: n.id, month: String(n.month || ''), date: String(n.date || '').slice(0, 10),
        amount: round2(+n.amount || 0), note: String(n.note || ''),
        partyR: n.partyR || '—', partyP: n.partyP || '—',
        sameParty: !!n.sameParty, voided: !!n.voidAt, recvId: n.recvId, payId: n.payId
      };
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }

  /* v80：智能认款 —— 给一批「钱」，让它自己猜该冲哪几张单。
     小公司实际收付常常对不上单据：A 客户替 B 付、一笔钱付掉三张单、
     抹零几十块、含税不含税来回换。让人逐笔去翻单子太慢，这里先算出一份
     「最可能冲哪几张」的建议，人确认（或整批采纳）后再落账。
     打分规则（分数越高越可信）：
       100 同户、金额与某一张单的未结额一分不差
        92 同户、金额等于两三张单的未结额之和
        85 同户、差额在抹零容差内（差额口径里配的上限）
        60 同户、金额对不上但只有这一家在挂账（按日期最早的先冲）
        40 不同户但金额一分不差（A 付的其实是 B 的货款）
     只提建议，不动账。 */
  function smartMatch(rows, month, opts) {
    opts = opts || {};
    var mk = String(month || '').slice(0, 7);
    var ds = diffSettings();
    var tolFlat = Math.max(0.005, +ds.tol || 0.005);
    var poolOf = function (dir) {
      var kind = dir === 'out' ? 'payable' : 'receivable';
      return (db.records[kind] || []).filter(function (r) {
        if (!live(r)) return false;
        if ((+r.openAmt || 0) <= 0.005) return false;
        if (mk && String(r.date || '').slice(0, 7) > mk) return false;
        return true;
      }).map(function (r) {
        return {
          id: r.id, date: String(r.date || ''), open: round2(+r.openAmt || 0),
          title: r.title, party: String((dir === 'out' ? (r.supplier || r.party) : r.party) || '').trim()
        };
      }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    };
    var out = [];
    (rows || []).forEach(function (raw, i) {
      var dir = raw.dir === 'out' ? 'out' : 'in';
      var party = String(raw.party || '').trim();
      var amt = round2(Math.abs(+raw.amount || 0));
      var pool = poolOf(dir);
      var same = party ? pool.filter(function (r) { return r.party === party; }) : [];
      var cand = { conf: 0, ids: [], amt: 0, why: '没有能对上的单据', list: [] };
      var pick = function (conf, hit, why) {
        if (conf <= cand.conf) return;
        cand.conf = conf;
        cand.ids = hit.map(function (x) { return x.id; });
        cand.amt = round2(hit.reduce(function (s, x) { return s + x.open; }, 0));
        cand.why = why;
        cand.list = hit;
      };
      if (amt > 0.005) {
        /* 100：同户、一分不差（同额的取日期最早那张，其余进备选） */
        var exact = same.filter(function (r) { return Math.abs(r.open - amt) <= tolFlat; });
        if (exact.length) pick(100, [exact[0]], '同户金额一分不差');
        /* 92：同户、两三张合计正好是这个数 */
        if (!cand.conf) {
          var n = same.length;
          for (var a = 0; a < n && !cand.conf; a++) {
            for (var b = a + 1; b < n; b++) {
              if (Math.abs(same[a].open + same[b].open - amt) <= tolFlat) { pick(92, [same[a], same[b]], '两张单合计正好'); break; }
              for (var c2 = b + 1; c2 < n; c2++) {
                if (Math.abs(same[a].open + same[b].open + same[c2].open - amt) <= tolFlat) { pick(92, [same[a], same[b], same[c2]], '三张单合计正好'); break; }
              }
              if (cand.conf) break;
            }
          }
        }
        /* 85：同户、差额在抹零容差内 */
        if (!cand.conf) {
          var capPct = (+ds.capPct || 5) / 100;
          for (var q = 0; q < same.length; q++) {
            var gap = round2(Math.abs(same[q].open - amt));
            if (gap <= tolFlat) continue;
            if (gap <= Math.max(ABS_FLOOR_80, same[q].open * capPct)) { pick(85, [same[q]], '差额 ' + money(gap, 0) + ' 像抹零'); break; }
          }
        }
        /* 60：同户只有一家在挂账，按日期最早先冲 */
        if (!cand.conf && same.length === 1) pick(60, [same[0]], '这家只有一张单挂着');
        /* 40：不同户金额一分不差 —— A 付的其实是 B 的货款 */
        if (!cand.conf) {
          var crossHit = pool.filter(function (r) { return r.party !== party && Math.abs(r.open - amt) <= tolFlat; });
          if (crossHit.length) pick(40, [crossHit[0]], '金额对得上别家的单（' + crossHit[0].party + '）');
        }
      }
      out.push({
        line: i + 1, date: String(raw.date || mk || ''), dir: dir, party: party, amount: amt,
        conf: cand.conf, ids: cand.ids, amt: cand.amt, why: cand.why,
        targets: cand.ids.map(function (id) { return { id: id }; }),
        after: round2(amt - cand.amt)
      });
    });
    return out;
  }
  var ABS_FLOOR_80 = 500;

  /* v79：逐笔收付明细批量入账。
     一行 = 一笔真实的钱进出（可能同时冲多张单、甚至冲别家的单）。
     rows: [{date, dir:'in'|'out', party, amount, targets:[id...], cross, diff, account, note}]
     与 batchDocImport 的区别：这里是「钱」为主，单据是被冲的对象；
     那边是「单据」为主，钱只是附带生成的流水。 */
  function flowBatch(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: 0, skip: 0, dup: 0, made: 0, settledN: 0, settledAmt: 0, flat: 0,
      errors: [], rows: [], funds: 0 };
    /* v79 性能：去重键集只建一次就成了固定开销 —— 原来每调一次都全表扫两遍，
       500 行批量时有 1000 次全扫（O(N²)）。这里挪到 res 上，行循环里只做查表。 */
    var seen = res.seen = {};
    if (opt.dedupe !== false) {
      ['collect', 'payable'].forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          seen[String(r.date || '').slice(0, 10) + '|' + k + '|' + round2(+r.amount || 0) + '|' + String(r.party || r.supplier || '')] = 1;
        });
      });
    }
    var madeRecs = [];
    (rows || []).forEach(function (raw, i) {
      var line = i + 1;
      var dir = raw.dir === 'out' ? 'out' : (raw.dir === 'in' ? 'in' : '');
      var date = normDate(raw.date);
      var amt = parseAmt(raw.amount);
      var party = aliasOf(String(raw.party || '').trim()) || String(raw.party || '').trim();
      var row = { line: line, dir: dir, date: date, amount: amt, party: party, status: 'ok', msg: '', ids: [], settled: 0, flat: 0 };
      if (!dir) { row.status = 'bad'; row.msg = '收/付方向认不出'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!date) { row.status = 'bad'; row.msg = '日期缺失或格式不对'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!(amt > 0)) { row.status = 'bad'; row.msg = '金额为空或不是正数'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      var key = date.slice(0, 10) + '|' + (dir === 'in' ? 'collect' : 'payable') + '|' + round2(amt) + '|' + party;
      if (opt.dedupe !== false && seen[key]) { row.status = 'dup'; row.msg = '这一笔已经记过，跳过'; res.dup++; res.rows.push(row); return; }
      seen[key] = 1;
      if (opt.dry) {
        row.msg = (dir === 'in' ? '收款' : '付款') + ' ' + amt + (raw.targets && raw.targets.length ? '，冲 ' + raw.targets.length + ' 张单' : '，按 FIFO 冲');
        res.ok++; res.rows.push(row); return;
      }
      var kind = dir === 'in' ? 'collect' : 'payable';
      var rec = {
        date: date, title: String(raw.note || '').trim() || ((dir === 'in' ? '收到 ' : '支付 ') + (party || '') + ' ' + amt),
        party: party, dim: dir === 'in' ? '回款' : '采购货款', amount: amt,
        recovered: dir === 'in' ? amt : undefined,
        supplier: dir === 'out' ? party : undefined,
        paid: dir === 'out' ? amt : undefined,
        status: '已完成', src: 'flowBatch'
      };
      if (raw.account) rec.account = String(raw.account).trim();
      /* v89：税点另收 / 另付（粘贴表里整列填）。钱照收照付，
         冲货款只冲净额 —— 那点税是「替国家先收着」，不是货款。 */
      var tex89 = round2(parseAmt(raw.taxExtra));
      if (tex89 > 0.005 && tex89 <= amt) {
        rec.taxExtra = tex89;
        rec.taxExtraNotOffset = '不冲货款（单独记）';
      }
      var tkt89 = String(raw.ticket == null ? '' : raw.ticket).trim();
      if (tkt89) rec.ticket = tkt89;
      /* v80：开票与否。行上写了就听人的；没写就按账户档案推断 ——
         现金账户默认不开票，有票账户默认开票，「大部分有票」的银行账户
         不替人下结论（留空，等对账时再标）。 */
      var nb80 = String(raw.noBill == null ? '' : raw.noBill).trim();
      if (/^(1|yes|true|是|开票|有票)$/i.test(nb80)) rec.noBill = '开票';
      else if (/^(0|no|false|否|不开票|无票)$/i.test(nb80)) rec.noBill = '不开票';
      else {
        var ak80 = accountKindOf(rec.account || '');
        if (ak80 === 'cash') rec.noBill = '不开票';
        else if (ak80 === 'bill') rec.noBill = '开票';
      }
      /* 税率不固定：行上给了税率就按行拆，没给就按往来单位档案，再没有就不拆。
         「含税/不含税」这件事必须在钱的这一层就定，不能等到报表才猜。 */
      var rateIn79 = raw.rate != null ? raw.rate : raw.taxRate;
      var _pr79 = parseRate(rateIn79);
      var rateUse79 = _pr79.kind === 'none' ? (partyTaxRateExplicit(party) || 0) : _pr79.rate;
      if (rateUse79 > 0) {
        var sp79 = splitGross(amt, rateUse79);
        rec.taxRate = Math.round(rateUse79 * 10000) / 100;
        rec.netAmt = sp79.net;
        rec.taxAmt = sp79.tax;
        rec.priceBasis = 'gross';
      } else if (_pr79.kind === 'exempt' || _pr79.kind === 'notax') {
        rec.taxRate = 0;
        rec.taxKind = _pr79.kind;
        rec.netAmt = amt;
        rec.taxAmt = 0;
      }
      var saved = addRecord(kind, rec, { silent: true, noUndo: true, batch: true });
      if (!saved) { row.status = 'bad'; row.msg = date.slice(0, 7) + ' 已关账，不能补录'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      row.ids.push(saved.id);
      madeRecs.push({ mod: kind, rec: JSON.parse(JSON.stringify(saved)) });
      /* 显式指单：把它自己刚做的 FIFO 冲销先还回去，再按人指的冲 ——
         否则 addRecord 已经按 FIFO 冲过一遍，指单会重复冲。 */
      if (raw.targets && raw.targets.length) {
        if (dir === 'in') { revertSettlement(saved); } else { revertPay(saved.applied || []); }
        currentCollectId = dir === 'in' ? saved.id : null;
        currentPayId = dir === 'out' ? saved.id : null;
        /* v89：能拿去冲单的是净额（税点另收的部分不冲货款） */
        var base89 = settleBaseOf(saved, dir === 'in' ? 'recovered' : 'paid');
        var st = settleTargets(kind === 'collect' ? 'receivable' : 'payable', base89, raw.targets.map(function (t) {
          return typeof t === 'string' ? { id: t } : t;
        }), date.slice(0, 7), { party: party, cross: !!raw.cross, tail: raw.tail !== false, noRebuild: true });
        currentCollectId = null; currentPayId = null;
        /* v186：applied / settled 由链接派生，就地拉齐（下面还要读 saved.applied / saved.settled） */
        try { if (typeof refreshAppliedOf === 'function') refreshAppliedOf(kind === 'collect' ? 'collect' : 'payable', saved); } catch (e) { }
        if (st.leftover > 0.005) saved.leftover = st.leftover;
        /* 指单时余款在 st 里；不指单时在 saved 里 —— 两处都得算进合计，
           否则「余款留作预收」的提示永远是 0。 */
        row.settled = st.total;
        row.leftover = st.leftover || 0;
        res.leftoverTotal = round2((res.leftoverTotal || 0) + (st.leftover || 0));
        res.settledN += st.applied.length;
        res.settledAmt = round2(res.settledAmt + st.total);
      } else {
        row.settled = +saved.settled || 0;
        row.leftover = +saved.leftover || 0;
        res.leftoverTotal = round2((res.leftoverTotal || 0) + (saved.leftover || 0));
        res.settledN += (saved.applied || []).length;
        res.settledAmt = round2(res.settledAmt + (+saved.settled || 0));
      }
      /* 差额冲平：整户结清后残留的小尾巴自动落营业外收支 */
      if (raw.diff) {
        var dr = settleFlat(kind === 'collect' ? 'receivable' : 'payable', 0, date.slice(0, 7), party, { flat: true, cross: !!raw.cross });
        if (dr && dr.flat) { row.flat = dr.flat; res.flat = round2(res.flat + dr.flat); }
      }
      res.ok++; res.rows.push(row);
      if (opt.fund !== false) {
        var fdir = dir === 'in' ? '流入' : '流出';
        var fr = addRecord('fund', {
          date: date, title: rec.title, party: party, dim: fdir, amount: amt,
          status: '已完成', account: String(raw.account || '').trim() || '基本户',
          cashFlow: /投资/.test(String(raw.cashFlow || '')) ? '投资' : (/筹资/.test(String(raw.cashFlow || '')) ? '筹资' : '经营'),
          source: kind,   // v252：让凭证层知道这笔钱冲的是哪张收款单/付款单（以前只有 sourceId、没 source，只能靠标题猜）
          sourceId: saved.id
        }, { silent: true, noUndo: true, batch: true });
        if (fr) { madeRecs.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(fr)) }); res.funds++; }
      }
    });
    if (opt.dry) return res;
    if (madeRecs.length) {
      pushUndo({ type: 'batchCreate', recs: madeRecs, label: '逐笔收付 ' + res.ok + ' 笔' });
      logAudit('import', null, null, { count: res.ok, note: '逐笔收付批量入账 ' + res.ok + ' 笔' });
      afterBatch({ noSave: true });
      save(true);
    }
    return res;
  }
  function templates(k) {
    var all = Array.isArray(db.templates) ? db.templates : [];
    return (k ? all.filter(function (t) { return t.k === k; }) : all.slice());
  }
  function addTemplate(k, name, data) {
    if (!Array.isArray(db.templates)) db.templates = [];
    var f = {};
    Object.keys(data || {}).forEach(function (key) {
      // 日期每次都不一样，状态和金额留给当次填写，模板只记「这条业务长什么样」
      if (key === 'date' || key === 'status' || key === 'id' || key === 'amount') return;
      var v = data[key];
      if (v === '' || v == null) return;
      f[key] = v;
    });
    var t = {
      id: 'tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      k: k, name: String(name || '').trim() || '未命名模板',
      fields: f, createdAt: new Date().toISOString(), used: 0
    };
    db.templates.push(t);
    if (db.templates.length > 60) db.templates.splice(0, db.templates.length - 60);
    logAudit('template', k, { title: t.name }, { note: '新增常用模板' });
    save(true);
    return t;
  }
  function removeTemplate(id) {
    if (!Array.isArray(db.templates)) return false;
    var n = db.templates.length;
    db.templates = db.templates.filter(function (t) { return t.id !== id; });
    if (db.templates.length !== n) { logAudit('template', null, null, { note: '删除模板' }); save(true); return true; }
    return false;
  }
  function useTemplate(id) {
    var t = (db.templates || []).filter(function (x) { return x.id === id; })[0];
    if (!t) return null;
    t.used = (+t.used || 0) + 1;
    t.lastUsedAt = new Date().toISOString();
    save();
    return Object.assign({}, t.fields);
  }
  /* 高频组合：同一「事项 + 往来单位 + 维度」出现多次，就值得一键带出 */
  /* v22 E-4：「常用」不止带出事项/对象/维度，连下拉类字段一起记住。
     资金账户、费用归属、票据类型这几个字段每次都要重选，最费手。
     取该模块前几个 select 字段（status 除外）作为「组合指纹」，最多 2 个，免得组合切得太碎。 */
  function comboFields(k) {
    var m = MODMAP[k];
    if (!m || !m.fields) return [];
    var out = [];
    m.fields.forEach(function (x) {
      if (x.type !== 'select' || x.k === 'status') return;
      if (out.length >= 2) return;
      out.push({ k: x.k, label: x.label });
    });
    return out;
  }
  function recentCombos(k, limit) {
    var map = {};
    var extraFs = comboFields(k);
    (db.records[k] || []).slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    }).forEach(function (r) {
      if (r.status === '已作废') return;
      var title = String(r.title || '').trim();
      if (!title) return;
      var party = String(r.party || r.supplier || r.customer || r.applicant || '').trim();
      var dim = String(r.dim || '').trim();
      var extra = {}, extraTxt = [];
      extraFs.forEach(function (x) {
        if (x.k === 'dim') return;
        var v = String(r[x.k] == null ? '' : r[x.k]).trim();
        if (!v) return;
        extra[x.k] = v;
        extraTxt.push(v);
      });
      var key = [title, party, dim].concat(extraTxt).join('|');
      if (!map[key]) map[key] = { title: title, party: party, dim: dim, extra: extra, count: 0, last: String(r.date || '') };
      map[key].count++;
    });
    return Object.keys(map).map(function (x) { return map[x]; })
      .sort(function (a, b) { return b.count - a.count || String(b.last).localeCompare(String(a.last)); })
      .slice(0, limit || 4);
  }
  /* 往来单位下拉记忆：录过的客户/供应商/报销人，下次直接选 */
  function partyOptions(k, limit) {
    var seen = {}, out = [];
    (db.records[k] || []).forEach(function (r) {
      ['party', 'supplier', 'customer', 'applicant'].forEach(function (f) {
        var v = String(r[f] || '').trim();
        if (v && !seen[v]) { seen[v] = 1; out.push(v); }
      });
    });
    return out.sort().slice(0, limit || 300);
  }

  /* ---------- 现金预测推算（v7） ----------
     不再手填：把「截至本月仍未结的应收/应付」按到期日排进未来 N 天，
     再把工资（下月 10 日）与税金（下月 15 日）按上月实际数估进去。 */
  function cashForecast(month, days) {
    var m = month || latestMonth();
    var idx = mIdx(m);
    if (idx < 0) return { begin: 0, end: 0, days: days || 30, events: [], weeks: [], minCash: 0, shortfall: 0, beginDate: '', endDate: '' };
    var N = Math.max(7, Math.min(180, +days || 30));
    var start = monthEndTs(m);
    var endTs = start + N * 86400000;
    var begin = balanceOf('fund', m);
    var ev = [];
    function dueOf(r) { return toTs(r.dueDate) || toTs(r.date) || 0; }
    openBook('receivable', m).forEach(function (r) {
      var d = dueOf(r); if (!d || d <= start) d = start + 86400000;
      if (d > endTs) return;
      ev.push({ date: tsDate(d), type: 'in', label: '应收到期 · ' + (r.party || r.title || ''), amount: round2(openAtMonth(r, m, null)), k: 'receivable', id: r.id });
    });
    openBook('payable', m).forEach(function (r) {
      var d = dueOf(r); if (!d || d <= start) d = start + 86400000;
      if (d > endTs) return;
      ev.push({ date: tsDate(d), type: 'out', label: '应付到期 · ' + (r.supplier || r.party || r.title || ''), amount: -round2(openAtMonth(r, m, null)), k: 'payable', id: r.id });
    });
    // 工资与税金：按上月实际数，估在下月固定日子
    var py = idx > 0 ? MONTHS[idx - 1] : m;
    var sal = total('payroll', py), tax = 0;
    // v207：估的是「下月要交的税」= 本月计提（till v206 用 total('tax') 把上缴单也加进去 → 计提 + 上缴叠成两倍）
    monthly('tax', py).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (String(r.isRemit || '') === '上缴') return;
      tax += (+r.amount || 0);
    });
    if (tax < 0) tax = 0;
    tax = r2(tax);
    var n1 = monthStr(monthAbs(m) + 1);
    if (sal > 0) { var d1 = toTs(n1 + '-10'); if (d1 && d1 <= endTs) ev.push({ date: n1 + '-10', type: 'out', label: '工资（按上月 ' + mShort(py) + ' 估）', amount: -round2(sal), k: 'payroll', id: null }); }
    if (tax > 0) { var d2 = toTs(n1 + '-15'); if (d2 && d2 <= endTs) ev.push({ date: n1 + '-15', type: 'out', label: '税金（按上月计提估）', amount: -round2(tax), k: 'tax', id: null }); }
    ev.sort(function (a, b) { return a.date.localeCompare(b.date); });
    // 逐周滚动余额
    var run = begin, minCash = begin, minDate = tsDate(start);
    var weeks = [];
    for (var w = 1; w <= Math.ceil(N / 7); w++) {
      var wEnd = tsDate(start + w * 7 * 86400000);
      var inW = ev.filter(function (e) { return e.date <= wEnd && e.date > tsDate(start + (w - 1) * 7 * 86400000); });
      inW.forEach(function (e) { run = round2(run + e.amount); });
      if (run < minCash) { minCash = run; minDate = wEnd; }
      weeks.push({ to: wEnd, inflow: round2(inW.filter(function (e) { return e.amount > 0; }).reduce(function (a, b) { return a + b.amount; }, 0)), outflow: round2(inW.filter(function (e) { return e.amount < 0; }).reduce(function (a, b) { return a + b.amount; }, 0)), end: run });
    }
    return {
      month: m, days: N, begin: round2(begin), end: round2(run),
      inflow: round2(ev.filter(function (e) { return e.amount > 0; }).reduce(function (a, b) { return a + b.amount; }, 0)),
      outflow: round2(ev.filter(function (e) { return e.amount < 0; }).reduce(function (a, b) { return a + b.amount; }, 0)),
      events: ev, weeks: weeks, minCash: round2(minCash), minDate: minDate,
      shortfall: minCash < 0 ? round2(-minCash) : 0,
      beginDate: tsDate(start), endDate: tsDate(endTs)
    };
  }
  // 把推算结果写成现金预测模块的记录（先清掉同一窗口里旧的自动记录）
  function applyForecast(month, days) {
    var f = cashForecast(month, days);
    var m = f.month, idx = mIdx(m);
    var keep = (db.records.forecast || []).filter(function (r) {
      if (!r.autoForecast) return true;
      return !(String(r.date || '') > f.beginDate && String(r.date || '') <= f.endDate);
    });
    var made = 0;
    f.events.forEach(function (e) {
      if (!e.amount) return;
      var mk = String(e.date).slice(0, 7);
      if (MONTHS.indexOf(mk) < 0) return;
      keep.push({
        id: 'fc-' + e.date + '-' + (made + 1), date: e.date, month: mk,
        title: e.label, party: e.k === 'receivable' ? '应收' : (e.k === 'payable' ? '应付' : '内部估算'),
        dim: e.type === 'in' ? '流入' : '流出', amount: e.amount, status: '处理中',
        horizon: '未来' + f.days + '天', confidence: e.k === 'receivable' || e.k === 'payable' ? 0.9 : 0.75,
        autoForecast: true, source: e.k, sourceId: e.id || ''
      });
      made++;
    });
    db.records.forecast = keep;
    logAudit('forecast', 'forecast', null, { note: '按到期日推算 ' + made + ' 条（' + f.beginDate + ' ~ ' + f.endDate + '）' });
    save(true);
    return { made: made, forecast: f };
  }

  /* ---------- 全局搜索（v7） ----------
     一个框搜全库：普通词按「标题/往来单位/维度/状态/备注」匹配，多个词是「同时包含」；
     @收入 限定模块（可写 @收 这类简称）；>10000、<5万 过滤金额。 */
  function searchAll(q, limit) {
    var raw = String(q || '').trim();
    if (!raw) return { q: '', rows: [], total: 0, mods: [] };
    var words = [], mods = {}, minA = null, maxA = null, allMods = false;
    raw.split(/\s+/).forEach(function (w) {
      if (!w) return;
      if (w.charAt(0) === '@') {
        var nm = w.slice(1);
        // v16：@全部 临时放开「已停用模块」——关掉税务模块后仍想搜历史单据时用
        if (nm === '全部' || nm === '所有' || nm === 'all') { allMods = true; return; }
        var hit = MODULES.filter(function (m) {
          return m.k !== 'overview' && (m.k === nm || m.name.indexOf(nm) >= 0 || m.badge === nm);
        });
        if (hit.length) { hit.forEach(function (m) { mods[m.k] = 1; }); return; }
      }
      var m = w.match(/^([><])=?\s*(.+)$/);
      if (m) {
        var v = parseAmt(m[2]);
        if (isFinite(v)) {
          if (m[1] === '>') minA = v; else if (m[1] === '>=') minA = v; else if (m[1] === '<') maxA = v; else maxA = v;
          return;
        }
      }
      words.push(w.toLowerCase());
    });
    var out = [];
    var only = Object.keys(mods);
    var ks = only.length ? only : Object.keys(db.records || {});
    // v16：停用的模块默认不参与搜索 —— 以前关掉「税务管理」再搜「增值税」还能搜到，
    // 点进去侧栏却没有这一项，人会以为页面坏了。要翻历史单据就写 @全部。
    var hiddenMods = 0;
    if (!allMods) {
      ks = ks.filter(function (k) { if (moduleEnabled(k)) return true; hiddenMods++; return false; });
    }
    ks.forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (minA != null || maxA != null) {
          var a = Math.abs(+r.amount || 0);
          if (minA != null && a <= minA) return;
          if (maxA != null && a >= maxA) return;
        }
        if (words.length) {
          var hay = [r.title, r.party, r.supplier, r.customer, r.applicant, r.dim, r.status, r.remark, r.id, r.invoiceNo, r.round]
            .filter(Boolean).join(' ').toLowerCase();
          for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return;
        }
        out.push({ k: k, name: moduleName(k), rec: r });
      });
    });
    out.sort(function (a, b) { return String(b.rec.date || '').localeCompare(String(a.rec.date || '')); });
    var total = out.length;
    var lim = limit || 120;
    return { q: raw, rows: out.slice(0, lim), total: total, mods: only, allMods: allMods, hiddenMods: hiddenMods };
  }

  /* ---------- 单据追溯（v7） ----------
     一张单子前后牵扯了谁：收款冲了哪几张应收、开了多少票、报销付了多少钱、
     资金流水是哪条业务生出来的。数据本来就有，只是以前散在各模块里。 */
  function traceOf(kind, id) {
    var rec = (db.records[kind] || []).filter(function (r) { return r.id === id; })[0];
    if (!rec) return null;
    var ev = [];
    function push(at, type, label, amount, ref) {
      ev.push({ at: at || '', type: type, label: label, amount: amount == null ? null : round2(amount), ref: ref || null });
    }
    push(rec.date, 'create', '录入「' + (rec.title || rec.id) + '」', rec.amount, null);
    // 本单被收款冲销
    (rec.settledBy || []).forEach(function (x) {
      var c = (db.records.collect || []).filter(function (o) { return o.id === x.collect; })[0];
      push(c ? c.date : (x.at || rec.date), 'settle',
        c ? '收款单冲销：' + (c.title || c.id) : '收款单已删除（冲销记录残留）',
        x.amt, c ? { k: 'collect', id: c.id } : null);
    });
    // 本单（收款/开票）冲了谁
    (rec.applied || []).forEach(function (a) {
      var t = (db.records.receivable || []).filter(function (o) { return o.id === a.id; })[0]
        || (db.records.income || []).filter(function (o) { return o.id === a.id; })[0];
      push(rec.date, 'apply',
        (kind === 'invoice' ? '开票关联：' : '冲销应收：') + (a.title || a.id),
        a.amt, t ? { k: (db.records.receivable || []).some(function (o) { return o.id === a.id; }) ? 'receivable' : 'income', id: a.id } : null);
    });
    // v67：收入单被开票（billedBy）不再产生事件 —— 开票与收入已拆成两套独立台账
    // 由本单派生的收款单
    (db.records.collect || []).forEach(function (c) {
      if (c.linkId === id) push(c.date, 'link', '生成收款单：' + (c.title || c.id), c.recovered != null ? c.recovered : c.amount, { k: 'collect', id: c.id });
    });
    // 由本单派生的资金流水（报销付款）
    (db.records.fund || []).forEach(function (f) {
      if (f.sourceId === id) push(f.date, 'fund', '生成资金流水：' + (f.title || f.id), f.amount, { k: 'fund', id: f.id });
    });
    // 引用本单的发票
    (db.records.invoice || []).forEach(function (v) {
      if (v.orderId === id || v.sourceId === id) push(v.date, 'bill', '发票引用本单：' + (v.title || v.id), v.amount, { k: 'invoice', id: v.id });
    });
    ev.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
    return { rec: rec, kind: kind, events: ev };
  }

  /* ---------- 往来单位档案（v7） ----------
     同一个客户被写成「华东商贸」「华东商贸 」「华东商贸有限公司」时，
     账龄、对账、余额会各算一套。这里做三件事：
     ① 按去空格后的名字汇总成「一户」；② 找出名字互相包含的可疑重复；③ 一键改名合并。 */
  // v63：不留空格，还要把「XX有限公司 / XX(集团) / 全角」归一成一个名字；
  // 手动合并过的（别名表）直接返回正式名，导入时自动归户
  function normParty(s) {
    var raw = String(s == null ? '' : s).trim();
    if (!raw) return '';
    var a = aliasOf(raw);
    if (a) return a;
    return raw
      .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\s\u3000]+/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/(股份有限公司|有限责任公司|有限公司|集团公司|集团|公司)$/g, '')
      .replace(/[\-—_·・,，.。]+$/g, '');
  }
  var PARTY_FIELDS = ['party', 'supplier', 'customer', 'applicant'];
  // 只有这些模块的「往来单位」是真客户/供应商；资金台账的 party 是账户名、薪酬的是部门
  // 只收真正的客户/供应商：bankrec 的 party 是银行账户、asset/cost/expense 的是部门
  var PARTY_MODS = { income: 1, receivable: 1, collect: 1, payable: 1, invoice: 1, verify: 1 };
  function partyBook() {
    // v77 P0-4：缓存。概览页/下拉选项/客户画像/搜索共 5+ 处调它，每次全库扫 6 个模块。
    // 键含 dataRev（任何增删改）+ aliases 条数（合并/新增别名）——两者变化都会改变归户结果。
    var _pbK = dataRev + '|' + Object.keys(db.aliases || {}).length;
    var _pbC = partyBook._cache || (partyBook._cache = { k: '', v: null });
    if (_pbC.k === _pbK && _pbC.v) return _pbC.v;
    var map = {};
    Object.keys(db.records || {}).forEach(function (k) {
      if (!PARTY_MODS[k]) return;
      (db.records[k] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        var raw = '';
        for (var i = 0; i < PARTY_FIELDS.length; i++) if (r[PARTY_FIELDS[i]]) { raw = String(r[PARTY_FIELDS[i]]); break; }
        var name = normParty(raw);
        if (!name) return;
        var o = map[name] || (map[name] = { name: name, raw: raw, count: 0, mods: {}, ar: 0, ap: 0, last: '', amount: 0 });
        o.count++;
        o.mods[k] = (o.mods[k] || 0) + 1;
        o.amount = round2(o.amount + (+r.amount || 0));
        var mk = String(r.date || '').slice(0, 7);
        if (mk > o.last) o.last = mk;
        if (k === 'receivable') o.ar = round2(o.ar + (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)));
        if (k === 'payable') o.ap = round2(o.ap + (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)));
      });
    });
    _pbC.v = Object.keys(map).sort(function (a, b) { return map[b].amount - map[a].amount; }).map(function (n) { return map[n]; });
    _pbC.k = _pbK;
    return _pbC.v;
  }
  // 可疑重复：只认「一个名字完整包含另一个」——「华东商贸」与「华东商贸有限公司」。
  // 不用「只差一个字」这种启发式：智造集团 / 智运集团 是两个真客户，误合并的代价远大于漏提示。
  function partySuggest() {
    var list = partyBook().map(function (x) { return x.name; });
    var out = [];
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j];
        var short = a.length <= b.length ? a : b, long = a.length <= b.length ? b : a;
        // 2 个字起就提示：像「华东」和「华东商贸」这种，短名 2 个字也得能提示出来
        // （以前卡 4 个字，「华东」永远不会出现在疑似清单里，用户只能自己发现）。
        // 只做提示、不自动合并 —— 包含关系可能只是同城不同家（「北京」/「北京银行」）。
        if (short.length < 2) continue;
        if (long.length - short.length > 8) continue;
        if (long.indexOf(short) < 0) continue;
        // a 一律放「短的/要并掉的」，b 放「长的/保留的」——界面上按钮写「合并到 b」，
        // 顺序反了会把正式名并进简称，越并越乱。
        out.push({ a: short, b: long, why: '「' + short + '」被「' + long + '」包含', keep: long, drop: short });
      }
    }
    return out;
  }
  // 把 from 合并进 to：所有模块里出现的往来单位字段一起改名
  function partyMerge(from, to, dryRun) {
    var f = normParty(from), t = normParty(to);
    if (!f || !t || f === t) return { changed: 0, mods: {} };
    var changed = 0, mods = {};
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        for (var i = 0; i < PARTY_FIELDS.length; i++) {
          var v = r[PARTY_FIELDS[i]];
          if (v && normParty(v) === f) {
            if (!dryRun) r[PARTY_FIELDS[i]] = t;
            changed++;
            mods[k] = (mods[k] || 0) + 1;
            break;
          }
        }
      });
    });
    if (!dryRun && changed) {
      // 记住这个别名：以后表格里再出现老写法，导入时自动归到正式名（不用再合并第二次）
      aliases()[String(from).trim()] = t;
      aliases()[f] = t;
      // 别名表里的其它老写法也指向新正式名
      Object.keys(aliases()).forEach(function (k) { if (aliases()[k] === f) aliases()[k] = t; });
      logAudit('merge', '', null, { note: '往来单位合并：' + f + ' → ' + t + '，影响 ' + changed + ' 条（已记别名）' });
      rebuildMonths();
      rebuildRecvPaySeries();
      save(true);
    }
    return { changed: changed, mods: mods };
  }
