  /* ---------- v41 部门档案 ---------- */
  // 部门名的「归一化比较键」：去空格 + 去掉末尾一个常见组织后缀。
  // 只去一个后缀、且剩余至少 2 个字 —— 「产品中心」→「产品」、「产品部」→「产品」，
  // 但「一部」这种不会变成「」，也不会把「财务」和「财务部」之外的东西凑到一起。
  var OWNER_SUFFIX = ['事业部', '分公司', '中心', '部门', '组', '部', '科', '室', '处', '团队'];
  function ownerKeyOfName(name) {
    var s = normParty(name).replace(/\s+/g, '');
    for (var i = 0; i < OWNER_SUFFIX.length; i++) {
      var sfx = OWNER_SUFFIX[i];
      if (s.length - sfx.length >= 2 && s.slice(-sfx.length) === sfx) {
        return s.slice(0, s.length - sfx.length);
      }
    }
    return s;
  }
  // 一个部门在「记录里」的名字：与 ownerBudget 完全同源（owner 优先，其次 party），不能另立口径
  function ownerRawOf(r) { return !r ? '' : normParty(String(r.owner || r.party || '')); }
  // 部门合并时允许改 party 字段的模块：这两处的 party 语义就是部门（structSub 写的是「按部门」），
  // fund / bankrec 的 party 是账户名，绝不能碰。
  var OWNER_PARTY_MODS = ['cost', 'payroll'];
  // 部门档案只统计「部门语义」的模块。fund / bankrec 的 party 是账户名，
  // income / receivable 的 party 是客户，混进来会把部门档案弄脏。
  var OWNER_MODS = ['budget', 'cost', 'expense', 'payroll'];

  function ownerBook() {
    var map = {}, order = [];
    var heads = ownerHeads();
    Object.keys(db.records || {}).forEach(function (k) {
      if (OWNER_MODS.indexOf(k) < 0) return;
      (db.records[k] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        var name = ownerRawOf(r);
        if (!name) return;
        var o = map[name];
        if (!o) { o = map[name] = { name: name, count: 0, mods: {}, budget: 0, cost: 0, expense: 0, amount: 0, last: '', months: {} }; order.push(name); }
        o.count++;
        o.mods[k] = (o.mods[k] || 0) + 1;
        o.amount = round2(o.amount + (+r.amount || 0));
        if (k === 'budget') o.budget = round2(o.budget + (+r.budgetAmt || 0));
        if (k === 'cost') o.cost = round2(o.cost + (+r.amount || 0));
        if (k === 'expense') o.expense = round2(o.expense + (+r.amount || 0));
        var mk = String(r.date || '').slice(0, 7);
        if (mk) o.months[mk] = 1;
        if (mk > o.last) o.last = mk;
      });
    });
    return order.map(function (n) {
      var o = map[n];
      o.head = heads[n] || '';
      o.monthCount = Object.keys(o.months).length;
      delete o.months;
      return o;
    }).sort(function (a, b) {
      var sa = a.budget + a.cost + a.expense, sb = b.budget + b.cost + b.expense;
      return sb - sa || b.count - a.count;
    });
  }
  // 疑似同一个部门：①归一化键相同（产品中心 / 产品部）②一个名字完整包含另一个（研发中心 / 研发中心一部）
  // 不做「差一个字」的模糊匹配 —— 生产中心 / 生产一部 是两个真部门时，误合并代价远大于漏提示。
  function ownerSuggest() {
    var book = ownerBook();
    var cnt = {};
    book.forEach(function (x) { cnt[x.name] = x.count; });
    var list = book.map(function (x) { return x.name; });
    var out = [], seen = {};
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j];
        var ka = ownerKeyOfName(a), kb = ownerKeyOfName(b);
        var why = '', key = '';
        if (ka === kb && a !== b) { why = '去掉部门后缀后同名：' + ka; key = 'k|' + ka; }
        else {
          var short = a.length <= b.length ? a : b, long = a.length <= b.length ? b : a;
          if (short.length >= 2 && long.length - short.length <= 6 && long.indexOf(short) >= 0) {
            why = '「' + short + '」被「' + long + '」包含';
            key = 'c|' + short + '|' + long;
          }
        }
        if (!key || seen[key]) continue;
        seen[key] = 1;
        // 保留哪一边：记录多的那边。提示「合并到只有 2 条的那个」是坏默认。
        var keep = (cnt[a] || 0) >= (cnt[b] || 0) ? a : b;
        out.push({ a: a, b: b, why: why, keep: keep, drop: keep === a ? b : a });
      }
    }
    return out;
  }
  // 把 from 合并进 to：改所有记录的 owner；只有 cost / payroll 才顺带改 party
  function ownerMerge(from, to, dryRun) {
    var f = normParty(String(from || '')), t = normParty(String(to || ''));
    if (!f || !t || f === t) return { changed: 0, mods: {}, owner: 0, party: 0 };
    var changed = 0, ownerN = 0, partyN = 0, mods = {};
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var hit = false;
        if (r.owner && normParty(String(r.owner)) === f) {
          if (!dryRun) r.owner = t;
          ownerN++; hit = true;
        }
        if (!hit && OWNER_PARTY_MODS.indexOf(k) >= 0 && r.party && normParty(String(r.party)) === f) {
          if (!dryRun) r.party = t;
          partyN++; hit = true;
        }
        if (hit) { changed++; mods[k] = (mods[k] || 0) + 1; }
      });
    });
    if (!dryRun && changed) {
      var heads = ownerHeads();
      if (heads[f] && !heads[t]) setOwnerHead(t, heads[f]);
      if (heads[f]) setOwnerHead(f, '');
      logAudit('merge', '', null, { note: '部门合并：' + f + ' → ' + t + '，影响 ' + changed + ' 条（owner ' + ownerN + ' / party ' + partyN + '）' });
      rebuildMonths();
      save(true);
    }
    return { changed: changed, mods: mods, owner: ownerN, party: partyN };
  }
  // 部门下拉的候选：档案里已有的 + 记录里出现过但没进档案的（保证老数据也能选到）
  function ownerOptions() { return ownerBook().map(function (x) { return x.name; }); }

  /* ---------- 月结 / 期初 ---------- */
  function isClosed(month) { return !!(db.closings && db.closings[month]); }
  /* v256：返回结构化结果（以前返回 undefined，调用方 `if (FB.closeMonth(m))` 永远为假）。
     12 月关账时自动做年结（本年利润 → 未分配利润），带前置体检 —— 体检不过不拦关账，
     只把 blockers 带回去让界面说明「关账了但年结没做，为什么」。 */
  function closeMonth(month, opt) {
    if (!db.closings) db.closings = {};
    if (!db.ownerSnaps) db.ownerSnaps = {};
    // v36：关账时自动留痕一份责任预算快照 —— 关账后再补单会被 guardClosed 拦住，
    // 所以关账那一刻的数就是「这个月在账上的最终数」，正是最该固化的时点。
    // 已经有快照就不覆盖（手动留痕的时点更早，保持不动，差异可以在「对比差异」里看到）
    var snapRes = null;
    if (!db.ownerSnaps[month]) snapRes = ownerSnapSave(month, { by: 'close' });
    /* v264：封存戳 —— 关账那一刻把「谁签的字、什么时候、内容 hash」一起写进去。
       以前只有 { at, count, snap }，改了数也看不出来；现在任何一行变动 verifySeal 都会报。 */
    var _sg = db.signatures && db.signatures[month];
    db.closings[month] = { at: new Date().toISOString(), count: 0, snap: !!(snapRes && snapRes.ok),
      seal: { by: operatorName(), at: new Date().toISOString(), hash: sealHash(month),
        signed: !!_sg, signedBy: _sg && _sg.by, signedAt: _sg && _sg.at, reason: _sg && _sg.reason } };
    var yc = null, mo = String(month || '').slice(0, 7);
    if (mo.slice(5, 7) === '12' && !(opt && opt.noYearClose) && !(opt && opt.soft)) {
      var y = mo.slice(0, 4);
      try {
        if (yearClosed(y)) yc = { ok: true, year: y, already: true, netProfit: db.yearClose[y].netProfit };
        else {
          var ryc = yearEndClose(y);
          yc = (ryc && ryc.ok === false)
            ? { ok: false, year: y, blockers: ryc.blockers || [], warns: ryc.warns || [] }
            : { ok: true, year: y, netProfit: ryc.netProfit, retainedAfter: ryc.retainedAfter };
        }
      } catch (e) { yc = { ok: false, year: y, blockers: ['自动年结出错：' + (e && e.message || e)], warns: [] }; }
    }
    logAudit('close', null, null, {
      month: month, snap: !!(snapRes && snapRes.ok),
      seal: { by: operatorName(), hash: db.closings[month] && db.closings[month].seal && db.closings[month].seal.hash,
        signed: !!(db.signatures && db.signatures[month]) },
      yearClose: yc ? { year: yc.year, ok: yc.ok, blockers: yc.blockers || [] } : null
    });
    save(true);
    return { ok: true, month: mo, snap: !!(snapRes && snapRes.ok), yearClose: yc,
      seal: db.closings[month] && db.closings[month].seal };
  }
  /* v256：重开 12 月时自动反年结（先把次年关账的月份列出来当 blocker）。 */
  function reopenMonth(month, opt) {
    var mo = String(month || '').slice(0, 7), yc = null;
    var reason = (opt && opt.reason || '').slice(0, 200);
    var cl = db.closings && db.closings[mo];
    var sealIntact = cl && cl.seal ? verifySeal(mo).ok : null;
    if (db.closings) delete db.closings[mo];
    /* v264：重开已封账的月份必须带理由（解锁留痕），否则审计日志里只有一条孤零零的 reopen，
       出事后说不清「为什么要动已关账的数」。 */
    if (cl && cl.seal) {
      logAudit('unseal', null, null, { month: mo, note: reason, by: operatorName(), reason: reason,
        sealBy: cl.seal.by, sealIntact: sealIntact, sealStored: cl.seal.hash, sealComputed: verifySeal(mo).computed });
    } else {
      logAudit('reopen', null, null, { month: month, yearClose: yc ? { year: yc.year, ok: yc.ok } : null });
    }
    /* v256：重开 12 月时自动反年结（先把次年关账的月份列出来当 blocker）。 */
    if (mo.slice(5, 7) === '12') {
      var y = mo.slice(0, 4);
      if (yearClosed(y)) {
        var rc = yearReopenCheck(y);
        yc = { ok: !!rc.ok, year: y, blockers: rc.blockers || [], reopened: false };
        if (rc.ok && yearEndReopen(y)) yc.reopened = true;
      }
    }
    save(true);
    return { ok: true, month: mo, yearClose: yc };
  }
  /* v264：凭证签字锁定 —— 把「关账」升级成「封账 + 签字戳」。
     以前关账只是在 db.closings 里打个标记，改数被 isClosed 拦住，但：
       1) 没有「谁签的字、什么时候签的」—— 事后说不清这笔数是谁负责的；
       2) 没有「封存内容长什么样」—— 允许修改已关账月份时，改完了也看不出来；
       3) 解锁（重开月份）没有理由，审计日志里只有一条 reopen。
     这里补三样：签字（signMonth，关账前的会计签字）、封存戳（closeMonth 写 hash）、
     校验（verifySeal，重算比对，改过就发现）。 */
  function sealHash(month) {
    /* 把该月所有凭证（业务凭证由 voucherList 实时生成 + 调整凭证）的 id/借贷压成一个串，
       任何一行的金额或科目变了，hash 就对不上 —— 这就是「不可篡改」的可检测形式。 */
    var mo = String(month || '').slice(0, 7);
    var vs = (typeof voucherList === 'function' ? voucherList(mo) : []) || [];
    var h = 0x811c9dc5;
    vs.forEach(function (v) {
      var key = String(v.id || '') + '|' + String(v.kind || '') + '|' + String(v.date || '');
      for (var i = 0; i < key.length; i++) { h = (h ^ key.charCodeAt(i)) * 0x01000193; }
      (v.lines || []).forEach(function (l) {
        var k2 = String(l.acct || '') + '|' + (+l.dr || 0) + '|' + (+l.cr || 0);
        for (var j = 0; j < k2.length; j++) { h = (h ^ k2.charCodeAt(j)) * 0x01000193; }
      });
    });
    return (h >>> 0).toString(16).slice(0, 12);
  }
  function verifySeal(month) {
    var mo = String(month || '').slice(0, 7);
    var cl = db.closings && db.closings[mo];
    if (!cl || !cl.seal) return { ok: false, reason: '本月未封账', stored: null, computed: sealHash(mo) };
    var comp = sealHash(mo);
    return { ok: comp === cl.seal.hash, stored: cl.seal.hash, computed: comp,
      by: cl.seal.by, at: cl.seal.at, reason: cl.seal.reason || '' };
  }
  /* 关账前的「签字」：会计确认本月数没问题。签字后该月进入「已签字未封账」状态，
     关账时会把签字人一起写进封存戳。签字不拦关账 —— 体检没过的月份也可以签，
     但会把未清的项记进签名记录，事后可查。 */
  function signMonth(month, reason) {
    var mo = String(month || '').slice(0, 7);
    if (!db.signatures) db.signatures = {};
    if (db.signatures[mo]) return { ok: false, reason: '本月已经签过字', by: db.signatures[mo].by };
    var pending = 0;
    if (typeof adjustList === 'function') {
      pending = adjustList(mo).filter(function (a) { return (typeof adjustStatusOf === 'function' ? adjustStatusOf(a) : 'approved') !== 'approved'; }).length;
    }
    db.signatures[mo] = { by: operatorName(), at: new Date().toISOString(),
      reason: (reason || '').slice(0, 200), pendingVouchers: pending };
    logAudit('sign', null, null, { month: mo, note: mo, by: operatorName(), reason: reason, pendingVouchers: pending });
    save(true);
    return { ok: true, month: mo, pendingVouchers: pending };
  }
  function unsignMonth(month, reason) {
    var mo = String(month || '').slice(0, 7);
    if (!db.signatures || !db.signatures[mo]) return { ok: false, reason: '本月未签字' };
    var s = db.signatures[mo];
    delete db.signatures[mo];
    logAudit('unsign', null, null, { month: mo, note: reason || '', by: operatorName(), reason: reason, was: s.by });
    save(true);
    return { ok: true, month: mo };
  }
  /* 解锁：允许修改已关账月份时必须走这一步，理由写进审计日志。
     不是 reopenMonth 的替代 —— 重开月份仍然走 reopenMonth；这里只负责「封存戳」这一层的留痕。
     v264：没带理由就不放行 —— 审计日志里不能出现一条没有来由的解锁。 */
  function unsealMonth(month, reason) {
    var mo = String(month || '').slice(0, 7);
    var cl = db.closings && db.closings[mo];
    if (!cl) return { ok: false, reason: '本月未关账，无需解锁' };
    var r = (reason || '').slice(0, 200);
    if (!r) return { ok: false, reason: '解锁必须写明理由（改什么、为什么改）' };
    var v = verifySeal(mo);
    if (!cl.seal) cl.seal = { by: operatorName(), at: new Date().toISOString(), hash: sealHash(mo) };
    delete db.closings[mo];
    logAudit('unseal', null, null, { month: mo, note: r, by: operatorName(), reason: r,
      sealBy: cl.seal.by, sealIntact: v.ok, sealStored: v.stored, sealComputed: v.computed });
    save(true);
    return { ok: true, month: mo, sealIntact: v.ok };
  }
  function isSealed(month) { return !!(db.closings && db.closings[String(month || '').slice(0, 7)]); }
  function signatureOf(month) { return db.signatures && db.signatures[String(month || '').slice(0, 7)]; }
  /* v125：关完账以后干什么。
     以前月结向导走到第 8 步就说「可以关账了」，关完站在那儿不知道下一步点哪 ——
     小会计最容易断档的地方就在这儿。这里把「关完账该确认的四件事」按真实数据显示出来。 */
  function afterCloseState(month) {
    month = month || latestMonth();
    var items = [];
    function push(k, name, status, detail) { items.push({ k: k, name: name, status: status, detail: detail || '' }); }

    var cl = db.closings && db.closings[month];
    push('locked', '本月已锁定', cl ? 'ok' : 'warn',
      cl ? '关账后改数会被拦下；要改先在「月结与期初余额」里重新开启本月'
        : '还没关账 —— 先把本月关掉，再去开下个月的账');

    /* 未结的应收应付不会因为关账消失，下个月收款会自动往上冲 —— 说清楚，别让人以为要手工搬 */
    function openSum(kind) {
      var rows = (db.records[kind] || []).filter(function (r) {
        return (+r.openAmt || 0) > 0.005 && r.status !== '已作废' && String(r.date || '').slice(0, 7) <= month;
      });
      var s = 0;
      rows.forEach(function (r) { s = r2(s + (+r.openAmt || 0)); });
      return { n: rows.length, sum: s };
    }
    var ar125 = openSum('receivable'), ap125 = openSum('payable');
    var carryParts = [];
    if (ar125.n) carryParts.push('应收未收 ' + money(ar125.sum, 0) + '（' + ar125.n + ' 张）');
    if (ap125.n) carryParts.push('应付未付 ' + money(ap125.sum, 0) + '（' + ap125.n + ' 张）');
    push('carry', '往来余额自动带过去', 'ok',
      carryParts.length ? carryParts.join(' · ') + ' —— 不用手工搬，下月收款 / 付款会自动往上冲'
        : '上月往来都结清了，没有要带过去的余额');

    /* 下个月有没有开始录单：月末最后一天关账，第二天就该有新数据进来 */
    /* 用 mNextRaw 而不是 mShift：mShift 会 clamp 到最后一个月，
       最后一月往后挪还是它自己，判断「有没有下个月」会失真。 */
    var nxRaw = mNextRaw(month);
    var atLast = MONTHS.indexOf(nxRaw) < 0;
    var nx = atLast ? '' : nxRaw;
    if (atLast) {
      push('next', '下个月开账', 'skip', '这已经是账套的最后一个月，往后没有月份了（要延长账套区间到设置里改）');
    } else {
      var nxN = 0;
      ['income', 'receivable', 'payable', 'expense', 'fund'].forEach(function (k) { nxN += liveRows(k, nx).length; });
      push('next', '下个月开账', nxN ? 'ok' : 'warn',
        nxN ? mLabel(nx) + ' 已经有 ' + nxN + ' 笔单据了' : mLabel(nx) + ' 还没有任何单据 —— 开账第一步就是把新月份的第一笔记上');
    }

    /* 这个月的话有没有留底（老板 / 代账都要发，发完得存一条） */
    var dg = [];
    try { dg = digestLog(month); } catch (e) { dg = []; }
    push('digest', '本月小结留底', dg.length ? 'ok' : 'warn',
      dg.length ? '已存 ' + dg.length + ' 条（' + dg.map(function (x) { return x.kind === 'agent' ? '代账版' : '老板版'; }).join(' / ') + '）'
        : '还没存过 —— 发给老板或代账之前，先在工作台的「发给老板的一段话」里生成并存一条');

    /* 关账时被「待确认」放过去的流水，别忘了认 */
    var cs = { count: 0, inLeft: 0, outLeft: 0 };
    try { cs = claimSummary(month); } catch (e) { }
    push('claims', '流水都认上了', cs.count ? 'warn' : 'ok',
      cs.count ? '还有 ' + cs.count + ' 笔流水没认到单上（该收 ' + money(cs.inLeft, 0) + ' / 该付 ' + money(cs.outLeft, 0) + '）—— 认完再开下个月，账才对得清'
        : '本月流水都认到单上了');

    var left = items.filter(function (x) { return x.status === 'warn'; }).length;
    return {
      month: month, next: nx, atLast: atLast,
      items: items, left: left,
      allOk: items.every(function (x) { return x.status === 'ok' || x.status === 'skip'; })
    };
  }

  /* ---------- 账套信息与初始化 ---------- */
  // 最近一个有数据的月份（空账套时回落到启用月）——「最新月」按钮用它，不再写死演示数据截止月
  /* v284b：渲染路径会反复问「最新月」（默认月份兜底），每次扫全表在记录多时会拖慢切模块。
     按 (db 引用, dataRev, 记录条数, bookStart, 月数) 缓存：任何增删改都会 dropIndex() 推进 dataRev。 */
  var _lmCache = null;
  function latestMonth() {
    var cnt = 0, ks = Object.keys(db.records || {});
    for (var i = 0; i < ks.length; i++) cnt += (db.records[ks[i]] || []).length;
    var key = dataRev + '|' + cnt + '|' + String((db.meta && db.meta.bookStart) || '') + '|' + MONTHS.length;
    if (_lmCache && _lmCache.db === db && _lmCache.key === key) return _lmCache.val;
    var last = '';
    ks.forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var m = String(r.date || '').slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(m) && m > last) last = m;
      });
    });
    var val;
    if (last) val = last;
    else {
      var bs = db.meta && db.meta.bookStart;
      val = /^\d{4}-\d{2}$/.test(String(bs || '')) ? bs : (MONTHS[MONTHS.length - 1] || DATA_END);
    }
    _lmCache = { db: db, key: key, val: val };
    return val;
  }

  function bookInfo() {
    var n = 0;
    MODULES.forEach(function (m) { if (m.kind !== 'overview') n += (db.records[m.k] || []).length; });
    return {
      name: (db.settings && db.settings.bookName) || '',
      start: (db.meta && db.meta.bookStart) || MONTHS[0] || MONTH_START,
      demo: !!(db.meta && db.meta.demo),
      records: n,
      months: MONTHS.length
    };
  }

  // 初始化账套：设定名称/启用月/期初余额，可清空演示数据从零开始
  // mode: 'blank' = 清空业务记录（保留字段、维度、模板等设置）；其它 = 保留演示数据
  function initBook(opt) {
    opt = opt || {};
    var start = String(opt.start || '').trim();
    if (!/^\d{4}-\d{2}$/.test(start)) start = MONTHS[0] || MONTH_START;
    if (!db.meta) db.meta = {};
    if (!db.settings) db.settings = {};

    if (opt.name != null) db.settings.bookName = String(opt.name).trim();
    // 清空演示数据后徽章不能再写「演示数据」
    if (opt.mode === 'blank') db.settings.brand = '单机版 · 自建账套';
    if (opt.title) db.settings.title = String(opt.title).trim();
    if (opt.subtitle != null) db.settings.subtitle = String(opt.subtitle).trim();
    db.meta.bookStart = start;

    var cleared = 0;
    if (opt.mode === 'blank') {
      MODULES.forEach(function (m) {
        if (m.kind === 'overview') return;
        cleared += (db.records[m.k] || []).length;
        db.records[m.k] = [];
      });
      db.closings = {}; db.yearClose = {}; db.wizard = {}; db.audit = [];
      db.undoStack = []; undoStack = [];
      db.series = {};
      // v48：认领习惯是「这个账套里这些客户」的知识，清空演示数据时一并忘掉
      db.claimHabits = {};
      // v66：预算与收入目标也是演示数据，不清掉就会让新账套一开张就显示
      // 「预算占用 8.3%」「收入目标达成 0.0%」这类基于 860 万假预算的离谱数字
      db.budgets = { annual: {}, expenseMonthly: 0 };
      db.targets = { income: {} };
      // 期初同理：不显式清零，Object.assign 会把演示的 27 万现金 / 76 万应收原样留下
      db.opening = { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };
      // v70：实收资本也属于演示数据。v66 只清了期初，报表里的「实收资本 320 万」还留着，
      // 于是新账套一打开资产负债表就是「实收资本 320 万 + 未分配利润 −320 万」，看着像坏了。
      db.reports = Object.assign({}, db.reports || {}, { equity: 0, capitalReserve: 0, surplusReserve: 0 });
      db.meta.seeded = false;
      db.meta.dataEnd = '';
      db.meta.demo = false;
      // v73：「开始用」四步卡片按 settings.demo 判定要不要出现。meta.demo 清了但 settings.demo
      // 还留着 true，卡片就永远不出现 —— 建账向导建出来的真账套一次都看不到引导。
      db.settings.demo = false;
      // v172：最低留存 146,200 和账面差异 1,200 也是演示数字。不清掉的话，新建账套
      // 一打开「可用头寸」就是 −146,200（低于最低留存），银行对账凭空差 1,200。
      db.meta.minCash = 0;
      db.meta.bookDiff = 0;
      // v235：核销主表 / 客商对冲 / 核销序号也是演示账套的——以前没清，新账套一建完
      // `db.settles` 里还躺着 196 条指向不存在的演示单据的「幽灵核销」，
      // 「核销台账」看着还算数、勾稽 27 数着 196 条说「三方一致」，全是别人的账。
      db.settles = []; db.settleSeq = 0; db.settlesReady = true; db.nettings = [];
      // 月末核对缓存也是演示月份的，留着会让新账套显示旧的核对时间
      db.reconcileStamp = null;
    }

    var op = Object.assign({}, db.opening || {}, opt.opening || {});
    // v175：建账入口也守同一个资金池口径（以前只填 bank 会被整笔丢掉）
    var givenOp = opt.opening || {};
    if (givenOp.cash == null && givenOp.bank != null) op.cash = op.bank;
    else op.bank = op.cash || 0;
    db.opening = op;
    if (opt.equity != null) { db.reports = db.reports || {}; db.reports.equity = round2(opt.equity); }
    if (opt.taxRate != null) { db.reports = db.reports || {}; db.reports.taxRate = Math.max(0, Math.min(1, +opt.taxRate || 0)); }

    // 期初应收/应付要落成「期初挂账」单据，否则资产负债表里根本看不到（期初只是个数字，没人读它）
    if (opt.mode === 'blank') {
      ['receivable', 'payable'].forEach(function (k) {
        db.records[k] = (db.records[k] || []).filter(function (r) { return !r.init; });
      });
      if (+op.receivable > 0) {
        db.records.receivable.push({
          id: 'init-recv', date: start + '-01', month: start, title: '期初应收挂账', party: '期初往来',
          dim: (db.dims.receivable || ['其他'])[0] || '其他', amount: round2(op.receivable),
          openAmt: round2(op.receivable), status: '待审核', init: true
        });
      }
      if (+op.payable > 0) {
        db.records.payable.push({
          id: 'init-pay', date: start + '-01', month: start, title: '期初应付挂账', party: '期初往来',
          supplier: '期初往来', dim: (db.dims.payable || ['其他'])[0] || '其他', amount: round2(op.payable),
          openAmt: round2(op.payable), status: '待审核', init: true
        });
      }
    }

    /* v163：走到这一步就算「期初确认过」——0 也是确认，卡片不该再催 */
    db.meta.openingAt = new Date().toISOString();

    // 月份范围：启用月起至少 12 个月
    MONTH_START = start;
    var needEnd = monthAbs(start) + 11;
    if (monthAbs(MONTH_END_BASE) < needEnd) MONTH_END_BASE = monthStr(needEnd);
    rebuildMonths();
    rebuildAllSeries();

    logAudit('init', null, null, {
      note: '账套初始化：' + (db.settings.bookName || '未命名') + ' · 启用 ' + start +
        (opt.mode === 'blank' ? ' · 清空 ' + cleared + ' 条演示记录' : ' · 保留演示数据')
    });
    save(true);
    return db;
  }

  function opening() { return db.opening || {}; }

  // 期初应收 / 应付不是独立数字：资产负债表读的是应收应付余额（= 单据未结清合计）。
  // 所以改期初时必须同步「期初挂账」单据，否则改了数字报表纹丝不动。
  function syncOpeningRecords() {
    var op = db.opening || {};
    var bm = String(db.meta && db.meta.bookStart || MONTH_START || '').slice(0, 7) || MONTH_START;
    [['receivable', 'init-recv', '期初应收挂账', null],
     ['payable', 'init-pay', '期初应付挂账', 'supplier']].forEach(function (cfg) {
      var k = cfg[0], id = cfg[1], title = cfg[2], extra = cfg[3];
      var want = round2(+op[k] || 0);
      db.records[k] = db.records[k] || [];
      var cur = db.records[k].filter(function (r) { return r.id === id; })[0];
      if (want <= 0.005) {
        /* v235：要清成 0 时，把这张期初单上挂过的收款认领/核销先按正常「删单」路径退掉，
           否则单据没了、流水那头还记着「冲过它」，核销主表也悬着 —— 27 项立刻报差。 */
        if (cur) { try { if (typeof unlinkSettlements === 'function') unlinkSettlements(k, cur); } catch (e) { } }
        db.records[k] = db.records[k].filter(function (r) { return r.id !== id; });
        return;
      }
      if (cur) {
        /* v235：期初挂账金额是「建账日别人欠你多少」这一个事实；建账之后发生的收款认领、
           核销、抹零已经是既成事实，改期初不能把它们抹掉。以前这里把 settledBy/writeOffLog/
           diffLog 全删掉，却没退流水 claims 和核销主表 —— 建账后收了一笔期初应收、再回来改
           期初数字，那笔钱立刻变成「没挂单」（综合差额 10000），权益可推导性、现金桥表、
           凭证拆账一起报差。现在只改 amount，openAmt 仍按链接派生（已收的照样扣掉）。 */
        cur.amount = want; cur.settleAt = bm;
        /* v236：期初改小到「已认领/已核销」以下时，多出来的链接按正常路径退回（流水重新变
           未认领），不能留着 settledBy 合计 > amount —— 那样 27 项报「这张单核销得比清掉的
           还多」（随机操作序列体检查到：期初应付 4786.23 被认掉后改成 3075.13，链接还挂着
           4324.87）。核销/抹零记录先算进去占额度，剩下的额度才让流水认领占。 */
        if (typeof trimDocClaims === 'function') {
          var keepForLinks = round2(Math.max(0, want - ((function () {
            var used = 0;
            (cur.writeOffLog || []).forEach(function (x) { used += +x.amount || 0; });
            (cur.diffLog || []).forEach(function (x) { if (x && x.dir === 'out') used += +x.amount || 0; });
            return used;
          })())));
          var linkedSb = 0;
          (cur.settledBy || []).forEach(function (x) { linkedSb += +x.amt || 0; });
          if (round2(linkedSb) > keepForLinks + 0.005) {
            try { trimDocClaims(k, cur, keepForLinks); } catch (e) { }
          }
        }
        cur.openAmt = (typeof openAmtOf === 'function') ? openAmtOf(cur) : want;
        return;
      }
      var nr = {
        id: id, date: bm + '-01', month: bm, title: title, party: '期初往来',
        dim: (db.dims[k] || ['其他'])[0] || '其他', amount: want, openAmt: want,
        status: '待审核', init: true, settleAt: bm
      };
      if (extra) nr[extra] = '期初往来';
      db.records[k].push(nr);
    });
  }

  function setOpening(patch) {
    db.opening = Object.assign({}, db.opening || {}, patch);
    /* v175：一个资金池。期初货币资金 / 期初银行存款是同一个数（见「期初余额按对账金额批量导入」
       的 OPEN_ITEMS 说明），但这里以前各存各的，而所有余额/报表只认 opening.cash ——
       用户只在「期初银行存款」里填了 8 万，报表一分不动。现在两边永远取同一个值：谁给了数就用谁。 */
    (function () {
      var op = db.opening || {};
      if (patch && patch.cash != null) op.bank = op.cash;
      else if (patch && patch.bank != null) op.cash = op.bank;
      else { op.cash = op.cash || 0; op.bank = op.cash; }
    })();
    // 期初现金是资金链的起点：改完要把整条余额曲线按新起点重算，
    // 否则「期初」只是个摆设，改了半天报表纹丝不动。
    rebaseCashSeries();
    // 期初应收/应付同步到「期初挂账」单据
    if (patch && (patch.receivable != null || patch.payable != null)) {
      syncOpeningRecords();
      rebuildRecvPaySeries();
    }
    /* v163：期初被确认过（哪怕全是 0）就记一笔时间戳 —— 「开始用」第一步靠它收掉。
       以前只认「有金额」，于是照着向导说的「不清楚先填 0」的人，卡片永远催他填期初。 */
    db.meta = db.meta || {};
    db.meta.openingAt = new Date().toISOString();
    logAudit('opening', 'opening', null, { note: '期初货币资金 ' + num(db.opening.cash) + ' / 银行存款 ' + num(db.opening.bank) });
    save(true);
    return db.opening;
  }

  /* v165：空态统一成一句半 —— 「还没有<东西>。去 <入口> 弄一份 —— <怎么做>」。
     以前三个入口三种语气（「还没有导入过对账单」「本月这个户没有未勾的流水」「本月没有该开票…」），
     新手读起来像三套系统的报错。 */
  function emptyTip(what, where, how) {
    return '还没有' + what + '。<br>去 <b>' + where + '</b> 弄一份' + (how ? ' —— ' + how : '') + '。';
  }

  /* v165：期初「重新确认一次」。确认过以后界面一直显示「已完成」，想把金额改成 0 再确认一遍没有入口。
     这里只动时间戳（金额仍走 setOpening），所以不会误改数字。 */
  function reconfirmOpening() {
    db.meta = db.meta || {};
    db.meta.openingAt = new Date().toISOString();
    logAudit('openingConfirm', 'opening', null, { note: '重新确认期初（金额未改动）' });
    save(true);
    return db.meta.openingAt;
  }

  // 按「期初 + 累计资金净流量」重算资金台账余额序列（与资产负债表现金科目保持一致）
  // 一次把三类余额序列都按明细重算：备份恢复、跨年数据导入之后必须跑一遍
  function rebuildAllSeries() {
    rebuildRecvPaySeries();
    rebaseCashSeries();
    return true;
  }
  /* v182（派生收敛 Step 0）：把「按明细算一遍余额序列」抽成纯函数，序列本身改成读时派生
     （见 06 的 derivedSeries）。rebaseCashSeries 保留给旧调用点，只负责失效 + 重算。 */
  function computeCashSeries(d) {
    d = d || db;
    var flows = {};
    ((d.records && d.records.fund) || []).forEach(function (r) {
      // v177：作废流水不进余额序列（否则作废一条流入，余额和现金流量表都不动，勾稽报差）
      if (r.status === '已作废') return;
      var mm = String(r.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mm)) return;
      var a = Math.abs(+r.amount || 0);
      // v46：同样按摘要判方向，否则手录的付款流水会被当成收入加进余额
      flows[mm] = (flows[mm] || 0) + (flowDirOf(r) === 'out' ? -a : a);
    });
    // v177（模拟体检查漏）：月份边界不能只看 MONTH_START/MONTH_END —— 往未来月份补一笔流水时，
    // addRecord 是「先同步序列、后 rebuildMonths()」，那会儿月份表还没扩到新月份，
    // 这个月的余额序列就没有这一格（实测 2027-06 加一笔流水：现金流三段 -139,687、
    // 期末余额 0，勾稽第 3 项当场报差）。边界从流水自己身上取，跟调用顺序无关。
    var lo = monthAbs(MONTH_START), hi = monthAbs(MONTH_END);
    Object.keys(flows).forEach(function (mm) {
      var a = monthAbs(mm);
      if (a < lo) lo = a;
      if (a > hi) hi = a;
    });
    /* v166：账套还不存在的月份（建账月之前、也没有任何流水的那些）一律记 0 ——
       否则「往前回看 3 个月」会把建账当天的期初现金摊到三个月前，看起来像账早就有了。
       有数据在建账月之前的账套（导过老年度）不受影响：effStart 会退到那条数据所在月。 */
    var effStart = monthAbs(bookStartMonth());
    Object.keys(flows).forEach(function (mm) { if (flows[mm]) { var a = monthAbs(mm); if (a < effStart) effStart = a; } });
    var run = 0;
    var out = {};
    for (var i = lo; i <= hi; i++) {
      var mm2 = monthStr(i);
      if (i < effStart) { out[mm2] = 0; continue; }
      if (i === effStart) run += +((d.opening || {}).cash) || 0;
      run += (flows[mm2] || 0);
      out[mm2] = Math.round(run * 100) / 100;
    }
    return out;
  }
  function rebaseCashSeries() {
    _serCache = null;
    return derivedSeries();
  }
