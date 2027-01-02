  /* ---------- v96 P1-4：改账链路上的「静默吞错」留痕 ----------
     这几处 catch 是刻意的：税额同步/物料标准表出点岔子，不能把整笔业务卡死。
     但原来 catch(e){} 连日志都不打 —— 真出问题（比如税额没同步上），账上数字不对，
     用户和排查的人两头都看不到线索。改成：控制台留完整堆栈 + 记进 db.softErrors
     环形缓冲（最多 30 条），「数据体检」面板能列出来。不弹窗、不打断批量录入。 */
  function softFail(where, e) {
    try {
      console.error('[软失败] ' + where, e);
      db.softErrors = db.softErrors || [];
      db.softErrors.push({
        at: new Date().toISOString(), where: where,
        msg: String((e && e.message) || e || '未知错误'),
        stack: String((e && e.stack) || '').split('\n').slice(0, 3).join(' | ')
      });
      if (db.softErrors.length > 30) db.softErrors = db.softErrors.slice(-30);
    } catch (e2) { /* 记录本身失败就算了，绝不能再抛 */ }
  }

  /* ---------- v23：往来单位口径 / 重复录入检查 ---------- */
  var PARTY_KEYS = ['customer', 'supplier', 'party', 'vendor', 'counterparty'];
  function partyOf(r) {
    if (!r) return '';
    for (var i = 0; i < PARTY_KEYS.length; i++) {
      var v = r[PARTY_KEYS[i]];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    return '';
  }
  /* Q3（v23）：疑似重复——同模块 + 同日期 + 同金额 + 同往来单位。
     只是提示，不拦；批量导入/复制上月这类系统动作不走这里。 */
  function findDuplicate(k, rec) {
    if (!rec || !rec.date) return [];
    var amt = +rec.amount || 0;
    if (!amt) return [];
    var day = String(rec.date).slice(0, 10);
    var p = partyOf(rec);
    return (db.records[k] || []).filter(function (r) {
      if (rec.id && r.id === rec.id) return false;
      if (!live(r)) return false;
      if (String(r.date || '').slice(0, 10) !== day) return false;
      if (Math.abs((+r.amount || 0) - amt) > 0.005) return false;
      return partyOf(r) === p;
    });
  }

  /* ---------- v70：税率与价税口径 ----------
     以前税率是固定 6 档的 select，简易计税 5%、差额 1.5%、免税都输不进去；
     金额又全按含税入账，于是「对账单 113,000」直接变成收入 113,000，税额 13,000 既不减收入也不进负债。
     这一版把「税率」和「含税/不含税」做成两个显式概念。 */
  function parseRate(v) {
    var o = { rate: 0, kind: 'none' };
    if (v == null) return o;
    var t = String(v).trim();
    if (!t) return o;
    if (t.indexOf('免税') >= 0) { o.kind = 'exempt'; return o; }
    if (t.indexOf('不征') >= 0) { o.kind = 'notax'; return o; }
    var n = parseFloat(t.replace('%', ''));
    if (!isFinite(n) || n < 0) return o;
    if (n > 1) n = n / 100;
    if (n > 1) return o;
    o.rate = Math.round(n * 10000) / 10000;
    o.kind = o.rate === 0 ? 'zero' : 'normal';
    return o;
  }
  function rateText(v) {
    var pr = parseRate(v);
    if (pr.kind === 'exempt') return '免税';
    if (pr.kind === 'notax') return '不征税';
    if (pr.kind === 'none') return '';
    return (Math.round(pr.rate * 10000) / 100) + '%';
  }
  function priceBasis() {
    return (db.settings && db.settings.priceBasis === 'net') ? 'net' : 'gross';
  }
  function defaultTaxRate() {
    var r = db.settings && +db.settings.defaultTaxRate;
    /* v80：默认税率不再是写死的 13%。没设就是 0 = 不拆税 ——
       税率不是固定的，小规模 1%、劳务 6%、不动产 9%、免税的都有，
       硬套一个 13% 会把收入直接改错。 */
    if (!isFinite(r) || r <= 0 || r > 100) return 0;
    return r / 100;
  }
  /* v80：常用税率档位自定义。默认给常见的几档，用户可以自己加 3.5%、1.5% 这种。 */
  var RATE_DEFAULTS = ['13%', '9%', '6%', '5%', '3%', '1%', '0%', '免税', '不征'];
  /* v294：把内置档位给界面层用（「恢复默认」要能拿到原始清单） */
  function rateDefaults() { return RATE_DEFAULTS.slice(); }
  function rateOptions() {
    var arr = db.settings && db.settings.rateOptions;
    if (!Array.isArray(arr) || !arr.length) return RATE_DEFAULTS.slice();
    return arr.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
  }
  function setRateOptions(list) {
    db.settings = db.settings || {};
    var arr = (Array.isArray(list) ? list : String(list || '').split(/[,，;；\s]+/))
      .map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
    // 去重：13%、13.0% 视为同一档
    var seen = {}, out = [];
    arr.forEach(function (x) {
      var pr = parseRate(x);
      var key = pr.kind + ':' + pr.rate;
      if (seen[key]) return;
      seen[key] = 1;
      out.push(x);
    });
    if (out.length) db.settings.rateOptions = out;
    logAudit('rate', '税率档位', '设置', out.join(' '));
    save(true);
    return rateOptions();
  }
  /* 只有明确知道税率时才拆税（行上有税率 / 客户档案填了税率）。
     不猜：全局默认 13% 只用于「发票税额自动算」，不用于对账单拆分 ——
     猜错税率会把收入改错 11%，比不拆危险得多。 */
  function partyTaxRateExplicit(party) {
    var info = partyInfoMap()[normParty(party) || String(party || '')] || {};
    var r = +info.taxRate;
    if (isFinite(r) && r > 0 && r <= 100) return r / 100;
    return null;
  }
  function partyTaxRate(party) {
    var info = partyInfoMap()[normParty(party) || String(party || '')] || {};
    var r = +info.taxRate;
    if (isFinite(r) && r > 0 && r <= 100) return r / 100;
    return defaultTaxRate();
  }
  /* 含税总额 → {net, tax}。税率为 0 / 免税时原样返回。 */
  function splitGross(gross, rate) {
    var g = +gross || 0;
    if (!(rate > 0) || Math.abs(g) < 0.005) return { net: round2(g), tax: 0 };
    var net = round2(g / (1 + rate));
    return { net: net, tax: round2(g - net) };
  }
  function rateSettings() {
    var st = db.settings || {};
    var sur = +st.surtaxRate; if (!isFinite(sur) || sur <= 0) sur = 0.12;
    var cit = +st.citRate; if (!isFinite(cit) || cit <= 0) cit = 0.05;
    return {
      priceBasis: priceBasis(),
      defaultTaxRate: Math.round(defaultTaxRate() * 10000) / 100,
      surtaxRate: Math.round(sur * 10000) / 100,
      citRate: Math.round(cit * 10000) / 100
    };
  }
  function setRateSettings(patch) {
    patch = patch || {};
    db.settings = db.settings || {};
    if (patch.priceBasis === 'net' || patch.priceBasis === 'gross') db.settings.priceBasis = patch.priceBasis;
    ['defaultTaxRate', 'surtaxRate', 'citRate'].forEach(function (k) {
      if (patch[k] == null || patch[k] === '') return;
      var v = +patch[k];
      if (!isFinite(v) || v < 0 || v > 100) return;
      db.settings[k] = k === 'defaultTaxRate' ? v : v / 100;
    });
    logAudit('rate', '税率与口径', '设置', JSON.stringify(rateSettings()));
    save(true);
    return rateSettings();
  }

  /* ---------- v79：差额口径（抹零 / 取整 / 现金折扣 / 让步 / 挂账） ----------
     实际发生额与单据未结额几乎从不一分不差：客户欠 12,258 付 12,000（抹零 258），
     或者欠 12,258 付 12,300（多付 42 当预收）。以前只能把这 258 留在单上永远挂着，
     或者手工再开一张核销单。这里把「差额」做成一条独立台账：
       rec.diffLog = [{ date, amount, dir:'out'|'in', reason, at }]
     dir='out' = 我方少收/多付（走营业外支出-现金折扣），
     dir='in'  = 我方多收/少付（走营业外收入-供应商让步）。
     同时把单据未结额直接冲平 —— 单据不再挂小尾巴。
     策略三档（db.settings.diffPolicy）：
       'expense'（默认）落营业外支出 / 营业外收入
       'hold'          差额留挂账，不动损益
       'off'           关掉自动差额，仍按老办法留余额 */
  function diffSettings() {
    var st = db.settings || {};
    var p = st.diffPolicy;
    if (p !== 'hold' && p !== 'off') p = 'expense';
    var cap = +st.diffCap;
    if (!isFinite(cap) || cap <= 0 || cap > 100) cap = 5;
    return { policy: p, crossParty: st.crossParty === true, tol: 0.005, cap: cap / 100, capPct: cap };
  }
  function setDiffSettings(patch) {
    patch = patch || {};
    db.settings = db.settings || {};
    if (patch.diffPolicy === 'expense' || patch.diffPolicy === 'hold' || patch.diffPolicy === 'off') db.settings.diffPolicy = patch.diffPolicy;
    if (patch.crossParty != null) db.settings.crossParty = !!patch.crossParty;
    if (patch.diffCap != null && patch.diffCap !== '') {
      var v = +patch.diffCap;
      if (isFinite(v) && v > 0 && v <= 100) db.settings.diffCap = v;
    }
    logAudit('diff', '差额口径', '设置', JSON.stringify(diffSettings()));
    save(true);
    return diffSettings();
  }
  /* 差额核销：只在「钱已经冲过、单上还剩一点点」或「钱多了」时被调用。
     返回 {ok, diff, dir, left}。amt 传差额绝对值。 */
  function settleDiff(kind, id, amt, dir, reason, dateStr) {
    if (kind !== 'receivable' && kind !== 'payable') return { ok: false, msg: '只有应收、应付能记差额' };
    var arr = db.records[kind] || [], rec = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { rec = arr[i]; break; }
    if (!rec) return { ok: false, msg: '这张单找不到了' };
    var a = round2(Math.abs(+amt || 0));
    if (!(a > 0.005)) return { ok: false, msg: '差额要大于 0' };
    var pol = diffSettings().policy;
    if (pol === 'off') return { ok: false, msg: '差额自动核销已关闭', policy: pol };
    var date = normMonthDate(dateStr || '', '') || new Date().toISOString().slice(0, 10);
    var mk = String(date).slice(0, 7);
    if (isClosed(mk)) return { ok: false, msg: mk + ' 已关账，先解锁再记差额' };
    var d = dir === 'in' ? 'in' : 'out';
    var before = JSON.parse(JSON.stringify(rec));
    rec.diffLog = (rec.diffLog || []).concat([{
      date: date, amount: a, dir: d, policy: pol,
      reason: String(reason || (d === 'out' ? '现金折扣/抹零' : '供应商让步/多付')).slice(0, 60),
      at: new Date().toISOString()
    }]);
    /* 只有「钱已收付、单上留小尾巴」时才把单冲平。
       dir='in' 的多收款（客户多付）不动单据金额 —— 那是预收，另走挂账。 */
    var open = round2(rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0));
    var left = open;
    if (d === 'out' && open > 0.005) {
      var take = round2(Math.min(open, a));
      rec.openAmt = round2(open - take);
      left = rec.openAmt;
      if (rec.openAmt <= 0.005) { rec.openAmt = 0; left = 0; if (rec.status !== '已作废') rec.status = '已完成'; }
    }
    pushUndo({ type: 'update', mod: kind, rec: before, label: '差额「' + (rec.title || rec.id) + '」' + money(a) });
    logAudit('diff', kind, rec, { amount: a, dir: d, policy: pol, reason: reason });
    rebuildMonths();
    rebuildRecvPaySeries();
    save(true);
    return { ok: true, diff: a, dir: d, policy: pol, left: left };
  }
  /* 差额台账（不按月份） */
  function diffBook(kind, month) {
    var out = [];
    (db.records[kind] || []).forEach(function (r) {
      (r.diffLog || []).forEach(function (x, i) {
        if (month && String(x.date || '').slice(0, 7) !== month) return;
        out.push({
          id: r.id + '#' + i, mod: kind, recId: r.id, date: x.date, month: String(x.date || '').slice(0, 7),
          party: r.party || r.supplier || '', title: r.title || '', amount: +x.amount || 0,
          dir: x.dir || 'out', policy: x.policy || '', reason: x.reason || '', at: x.at
        });
      });
    });
    return out.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
  }
  /* 差额对损益的影响：out=营业外支出，in=营业外收入。policy='hold' 的进「挂账」不进损益。 */
  function diffSplit(month) {
    var exp = 0, inc = 0, hold = 0;
    ['receivable', 'payable'].forEach(function (k) {
      diffBook(k, month).forEach(function (x) {
        if (x.policy === 'hold') { hold += x.amount; return; }
        /* 方向按「我方吃了还是占了」定，不能只看 dir：
           应收 dir=out（客户少付）→ 我方损失 → 营业外支出
           应付 dir=out（我方少付）→ 我方利得 → 营业外收入
           dir=in 时反向。 */
        var isGain = (k === 'payable') ? (x.dir === 'out') : (x.dir === 'in');
        if (isGain) inc += x.amount; else exp += x.amount;
      });
    });
    return { expense: r2(exp), income: r2(inc), hold: r2(hold), loss: r2(exp), gain: r2(inc) };
  }
  /* 撤销一条差额（按 diffLog 下标） */
  function undoDiff(kind, id, index) {
    var arr = db.records[kind] || [], rec = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { rec = arr[i]; break; }
    if (!rec || !rec.diffLog || !rec.diffLog[index]) return false;
    var x = rec.diffLog[index];
    rec.diffLog = rec.diffLog.filter(function (_, j) { return j !== index; });
    if (x.dir === 'out') {
      rec.openAmt = round2((+rec.openAmt || 0) + (+x.amount || 0));
      if (rec.status === '已完成' && rec.openAmt > 0.005) rec.status = '处理中';
    }
    logAudit('undoDiff', kind, rec, { amount: x.amount, dir: x.dir });
    rebuildMonths();
    rebuildRecvPaySeries();
    save(true);
    return true;
  }

  /* ---------- v79：账户档案（有票 / 现金 两条线） ----------
     以前账户是个自由文本，写到什么就是什么，没法知道某个账户是不是「有票账户」。
     有票账户（G 银行这类）参与对账单与应收应付勾稽；
     现金零钱箱（N 银行 + 微信这类）只记收支，不进票账对照。
     db.settings.accounts = [{ name, kind:'bill'|'cash' }] */
  function accountList() {
    var st = db.settings || {};
    var arr = st.accounts;
    if (!arr || !arr.length) {
      arr = ['基本户', '一般户', '税费户', '工资户'].map(function (n) { return { name: n, kind: 'bill' }; });
    }
    return arr.map(function (a) {
      /* v80：三档 —— bill 有票 / mixed 大部分有票（个别笔无票）/ cash 现金零钱箱。
         银行账户大多是「大部分有票」：工资、税费、手续费这类没票，
         所以不能一刀切算成有票，也不能整个当现金。 */
      var k = a.kind === 'cash' ? 'cash' : (a.kind === 'mixed' ? 'mixed' : 'bill');
      return { name: String(a.name || '').trim(), kind: k };
    }).filter(function (a) { return a.name; });
  }
  function accountNames(kind) {
    var l = accountList();
    return (kind ? l.filter(function (a) { return a.kind === kind; }) : l).map(function (a) { return a.name; });
  }
  /* ================= v94 P1-3：银行余额调节表 =================
     以前只有「未达账项几笔」这个数（其实是 status !== '已完成' 数出来的，不是真未达）。
     现在做成真表：银行对账单余额（手填）+ 企业已收银行未收 − 企业已付银行未付 = 企业账面余额。
     未达 = 资金收付里没标「已对账」的那些 —— 起点是"全都还没勾"，勾一笔少一笔。 */
  function accountOpening(d, account) {
    var map = (d.settings && d.settings.accountOpening) || {};
    return round2(+map[account] || 0);
  }
  function setAccountOpening(d, account, amt) {
    d.settings = d.settings || {};
    d.settings.accountOpening = d.settings.accountOpening || {};
    if (amt == null || amt === '') delete d.settings.accountOpening[account];
    else d.settings.accountOpening[account] = round2(+amt || 0);
    return d.settings.accountOpening[account];
  }
  function bankStmtBalance(d, account, month) {
    var key = account + '@' + month;
    var v = d.settings && d.settings.bankStmt && d.settings.bankStmt[key];
    return v == null || v === '' ? null : round2(+v || 0);
  }
  function setBankStmt(d, account, month, amt) {
    d.settings = d.settings || {};
    d.settings.bankStmt = d.settings.bankStmt || {};
    var key = account + '@' + month;
    if (amt == null || amt === '') delete d.settings.bankStmt[key];
    else d.settings.bankStmt[key] = round2(+amt || 0);
    return d.settings.bankStmt[key];
  }
  function markCleared(d, id, on) {
    var r = (d.records.fund || []).filter(function (x) { return x.id === id; })[0];
    if (!r) return false;
    if (on) r.clearOn = normDate(new Date().toISOString().slice(0, 10));
    else delete r.clearOn;
    return true;
  }
  function bookBalanceOfAccount(d, account, month) {
    var bal = accountOpening(d, account);
    (d.records.fund || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if ((r.account || '基本户') !== account) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      var a = Math.abs(+r.amount || 0);
      bal += (flowDirOf(r) === 'out' ? -a : a);
    });
    return round2(bal);
  }
  function bankReconSheet(d, opts) {
    opts = opts || {};
    var month = opts.month || thisMonth();
    var used = [];
    (d.records.fund || []).forEach(function (r) {
      var a = r.account || '基本户';
      if (used.indexOf(a) < 0) used.push(a);
    });
    var all = accountNames();
    all.forEach(function (a) { if (used.indexOf(a) < 0) used.push(a); });
    // 默认落在这个月「没勾的流水最多」那个户上 —— 打开就想看最该对的那个
    var pick = '基本户', pickN = -1;
    used.forEach(function (a) {
      var n = 0;
      (d.records.fund || []).forEach(function (r) {
        if (r.status === '已作废' || r.clearOn) return;
        if ((r.account || '基本户') !== a) return;
        if (String(r.date || '').slice(0, 7) !== month) return;
        n++;
      });
      if (n > pickN) { pickN = n; pick = a; }
    });
    var account = opts.account || pick;
    var items = [], inUnclear = 0, outUnclear = 0;
    (d.records.fund || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if ((r.account || '基本户') !== account) return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      if (r.clearOn) return;      // 已勾掉的 = 对账单上有，不是未达
      var amt = Math.abs(+r.amount || 0);
      var isIn = flowDirOf(r) !== 'out';
      items.push({ id: r.id, date: r.date, title: r.title || '', party: r.party || '', amount: amt, dir: isIn ? '流入' : '流出' });
      if (isIn) inUnclear += amt; else outUnclear += amt;
    });
    var stmt = bankStmtBalance(d, account, month);
    var book = bookBalanceOfAccount(d, account, month);
    var adjusted = stmt == null ? null : round2(stmt + round2(inUnclear) - round2(outUnclear));
    return {
      month: month, account: account,
      opening: accountOpening(d, account), book: book,
      stmt: stmt,
      inUncleared: round2(inUnclear), outUncleared: round2(outUnclear),
      adjusted: adjusted,
      diff: adjusted == null ? null : round2(adjusted - book),
      ok: adjusted == null ? null : Math.abs(round2(adjusted - book)) <= 0.005,
      items: items, accounts: used
    };
  }

  function accountKindOf(name) {
    var n = String(name || '').trim();
    var hit = null;
    accountList().forEach(function (a) { if (a.name === n) hit = a; });
    return hit ? hit.kind : 'bill';
  }
  function setAccount(name, kind, opts) {
    var n = String(name || '').trim();
    if (!n) return false;
    db.settings = db.settings || {};
    var arr = accountList().slice();
    var k = kind === 'cash' ? 'cash' : (kind === 'mixed' ? 'mixed' : 'bill');
    var found = false;
    arr = arr.map(function (a) { if (a.name === n) { found = true; return { name: n, kind: k }; } return a; });
    if (!found) arr.push({ name: n, kind: k });
    db.settings.accounts = arr;
    logAudit('account', '账户档案', n, k === 'cash' ? '现金' : (k === 'mixed' ? '大部分有票' : '有票'));
    if (!(opts && opts.silent)) save(true);
    return true;
  }
  function delAccount(name) {
    var n = String(name || '').trim();
    db.settings = db.settings || {};
    db.settings.accounts = accountList().filter(function (a) { return a.name !== n; });
    logAudit('account', '账户档案', n, '删除');
    save(true);
    return true;
  }
  /* 账户余额按「有票 / 现金」分组小计 —— 现金箱和银行户不再混成一个总数 */
  function accountBalanceByKind(month) {
    var ab = accountBalance(month);
    var g = { bill: { inAmt: 0, outAmt: 0, net: 0, rows: [] },
      mixed: { inAmt: 0, outAmt: 0, net: 0, rows: [] },
      cash: { inAmt: 0, outAmt: 0, net: 0, rows: [] } };
    ab.rows.forEach(function (r) {
      var k = accountKindOf(r.account);
      var t = g[k] || g.bill;
      t.inAmt = r2(t.inAmt + r.inAmt); t.outAmt = r2(t.outAmt + r.outAmt); t.net = r2(t.net + r.net);
      t.rows.push(r);
    });
    return { month: ab.month, bill: g.bill, mixed: g.mixed, cash: g.cash, total: ab.total, count: ab.count };
  }

  /* v68：发票税额自动算。金额按「不含税」填，选了税率、税额留空时自动补 taxAmt。
     以前税额是隐藏字段（show:0），基本模式里根本没人填，增值税汇总永远是 0。 */
  function autoInvoiceTax(rec) {
    if (!rec) return rec;
    // v70：有明细行（一张票多税率）时，金额与税额都以明细合计为准
    if (Array.isArray(rec.lines) && rec.lines.length) {
      var sumA = 0, sumT = 0;
      rec.lines.forEach(function (l) {
        var a = +l.amount || 0, rr = parseRate(l.rate).rate;
        sumA += a; sumT += a * rr;
      });
      rec.amount = round2(sumA);
      rec.taxAmt = round2(sumT);
      rec.grossAmt = round2(rec.amount + rec.taxAmt);
      return rec;
    }
    if (rec.taxAmt == null || rec.taxAmt === '' || Math.abs(+rec.taxAmt || 0) <= 0.005) {
      var pr = parseRate(rec.taxRate);
      var base = Math.abs(+rec.amount || 0);
      if (pr.kind !== 'none' && base > 0) rec.taxAmt = round2(base * pr.rate);
    }
    rec.grossAmt = round2((+rec.amount || 0) + (+rec.taxAmt || 0));
    return rec;
  }
  function addRecord(k, rec, opt) {
    dropIndex();
    opt = opt || {};
    if (!guardClosed(k, rec && rec.date, opt)) {
      noteBlocked('新录一张单', '那个月已经关账，先开账再录', { mod: k, month: String((rec && rec.date) || '').slice(0, 7) });
      return null;
    }
    /* v166：建账月之前的月份是「回看用」的只读区（工具栏最多往前翻 3 个月）。
       真要记那几个月，去「初始化账套」把启用月改到那时候 —— 那才是唯一正确的入口。 */
    var _mk0 = String((rec && rec.date) || '').slice(0, 7);
    /* v252：批量导入把更早月份的单据带进来时，启用月跟着提前。
       不提前的话这些单据落在「建账日之前」：凭证层按 opening 口径把它们算进期初、
       却又单独过了一次账 —— 应收/应付被记两遍（实测月度对账导入 2026-08、启用月 2026-12：
       应收 32,000 在凭证里变成 92,000）。导入多少，账就建到多少。 */
    if (opt.batch && /^\d{4}-\d{2}$/.test(_mk0) && _mk0 < bookStartMonth()) {
      if (!db.meta) db.meta = {};
      db.meta.bookStart = _mk0;
      rebuildMonths();
    }
    if (/^\d{4}-\d{2}$/.test(_mk0) && isPeekMonth(_mk0) && !opt.beforeBook) {
      /* 不用 softFail：那会打 console.error，把「页面无报错」的闸门染红 —— 这是预期内的拒绝，不是故障 */
      if (typeof toast === 'function') toast('这个月在账套启用月（' + bookStartMonth() + '）之前，只能看不能记；要记请先把启用月调前', 'warn');
      noteBlocked('新录一张单', '在启用月（' + bookStartMonth() + '）之前，只能看不能记', { mod: k, month: _mk0 });
      return null;
    }
    if (!db.records[k]) db.records[k] = [];
    rec.id = rec.id || newId(k);
    if (typeof rec.amount === 'number') rec.amount = round2(rec.amount);
    /* v43：手录的应收/应付单补上「未收/未付余额」。
       以前只有演示种子和跨月复制会写 openAmt，用户在表单里新建的单子没有这个字段 ——
       而收款冲销的候选池（openReceivablePool）要求 `+openAmt > 0`，
       于是「手录的应收单」永远不会被收款单冲销，只有演示数据会。这是真 bug，一并修掉。 */
    var _hadOpen182 = rec.openAmt != null;
    if ((k === 'receivable' || k === 'payable') && rec.openAmt == null && rec.amount != null) {
      /* v80：付款单落在 records.payable 里，如果它自己那笔钱已经付讫（paid == amount），
         未结额必须是 0。否则一笔付款会既冲掉老应付、又给自己记一笔新应付，
         同一笔钱在账上算两遍（实测：宏远五金付 15600，应付反而涨到 31200）。 */
      var _pre = (k === 'payable') ? (+rec.paid || 0) : 0;
      rec.openAmt = round2(Math.max(0, (+rec.amount || 0) - _pre));
    }
    /* v183 Step1：openAmt 只读派生 —— 上面给的（或默认算出的）openAmt 落成一条 adj 链接，
       以后它由链接算，不再允许「链接没记、openAmt 自己变」。自带 settledBy 又没给 openAmt 的按链接算。 */
    if ((k === 'receivable' || k === 'payable') && rec.amount != null) {
      var _want182 = (_hadOpen182 || !(rec.settledBy && rec.settledBy.length))
        ? rec.openAmt
        : round2(Math.max(0, (+rec.amount || 0) - settledLinksOf(rec)));
      forceOpenByLinks(rec, _want182, String(rec.settleAt || rec.date || '').slice(0, 7), k);
    }
    // v31：成本记录按物料标准表自动带出标准单价/标准用量（用户自己填了就不动）
    if (k === 'cost') { try { applyMaterialStd(rec); } catch (e) { softFail('成本单带出标准单价', e); } }
    if (k === 'invoice') autoInvoiceTax(rec);   // v68：金额 + 税率 → 税额
    /* v71：进项票的认证状态默认仍是「已认证」（v69 口径，不在这里改 —— 一改会把历史
       应交增值税整体抬高）。要进「待认证」提醒，在表单里把「认证状态」选成待认证；
       表单那边选「进项」时会自动预选待认证，省一步。 */
    if (k === 'collect' && autoSettleOn()) {
      // v88：税点另收的那部分钱不冲货款（默认），只进税费台账
      var cAmt = settleBaseOf(rec, 'recovered');
      if (cAmt > 0) {
        currentCollectId = rec.id;
        // v79：批量回款/明细入账可以在单据级勾「跨户对冲」或「差额冲平」，
        // 单条手录仍走老路径（同户优先、不冲平），不让默认行为变脸。
        var st = settleFlat('receivable', cAmt, String(rec.date || '').slice(0, 7), rec.party, {
          flat: rec.settleDiff === true || rec.settleDiff === 1,
          dryRun: false
        });
        currentCollectId = null;
        /* v186：applied / settled 由链接派生，push 进库后 refreshAppliedOf 回填 */
        if (st.flat) { rec.diffAmt = st.flat; rec.diffDocs = st.flatDocs || 0; }
        if (st.flatRefused) { rec.diffRefused = st.flatRefused; }
        /* v89：收多了的钱要留痕。以前只有「付款单」会记 leftover，
           收款单多收的部分查不到，界面上「余款记预收」永远是 0。 */
        if (st.leftover > 0.005) rec.leftover = st.leftover;
        // v24：批量导入时逐条整表重算是 O(N²)（实测 400 行 10.4s），交给调用方末尾统一重建
        if (!opt.batch) rebuildRecvPaySeries();
      }
    }
    /* v80：付款单（payable 里 openAmt=0、paid 有值那种）落账后要顺手冲掉该供应商
       的未付单。原来只有 collect 有自动冲销，付款没有 —— 钱付出去了，老应付还挂着，
       账上就多出一笔根本没欠的钱（实测宏远五金付 15600，应付仍是 15600）。 */
    if (k === 'payable' && (+rec.paid || 0) > 0.005 && (+rec.openAmt || 0) <= 0.005 && autoSettleOn()) {
      // v88：同上，另付给供应商的税点不冲应付
      var pAmt80 = settleBaseOf(rec, 'paid');
      currentPayId = rec.id;
      var pt80 = payInMonth(pAmt80, String(rec.date || '').slice(0, 7), rec.supplier || rec.party, false, !!rec.cross);
      currentPayId = null;
      if (pt80.leftover > 0.005) rec.leftover = pt80.leftover;
      if (!opt.batch) rebuildRecvPaySeries();
    }

    // v67：开票不再回写收入。发票是独立台账（票面 / 税额 / 进销项），
    // 应收与收入的唯一来源是对账单（importStatement）。
    db.records[k].push(rec);
    /* v186：收款单 / 付款单的 applied、settled 由 settledBy 链接派生（须在 push 之后算） */
    if (k === 'collect' || k === 'payable') { try { refreshAppliedOf(k, rec); } catch (e) { } }
    syncSeriesFor(k, opt);
    // 收入/支出单填了「实际到账 / 实际付款」金额时，同步生成对应资金台账流水
    if (k === 'income' || k === 'expense') {
      syncActualFlow(k, rec, opt);
      /* v187：实收/实付由挂单流水派生 —— 表单填的 actualIn 已落成流水，这里把字段拉回派生值 */
      if (typeof refreshActualOf === 'function') refreshActualOf(k, rec);
    }
    // v88：税单标「上缴」时生成一条资金流出（只动现金、不动利润）
    if (k === 'tax') { try { syncTaxFlow(rec, opt); } catch (e) { softFail('税单同步资金流出', e); } }
    // v230：工资单填了「已发放」金额时生成一条工资发放流水（只动现金、不动利润）
    if (k === 'payroll') { try { syncPayrollFlow(rec, opt); } catch (e) { softFail('工资单同步资金流出', e); } }
    // v277：收款单一落地就生成资金流水（对齐 syncActualFlow）—— 以前不建，应收冲了、现金不动
    if (k === 'collect') { try { syncCollectFlow(rec, opt); } catch (e) { softFail('收款单同步资金流水', e); } }
    // 收款单是回款口径的唯一数据源：新增/删除后立刻把收入单的「回款金额」重算一遍
    // v78：批量写入时逐条重算是 O(N²)（每条都全表 filter 当月收入+收款单），
    // 交给调用方收尾调一次 syncCollectedAll()；单条写入仍走原路径。
    if (k === 'collect' || k === 'income') {
      var _mk = String(rec.date || '').slice(0, 7);
      if (opt.batch) _batchCollectedMonths[_mk] = 1;
      else syncCollected(_mk);
    }
    if (!opt.noUndo) {
      /* v188：撤销栈只存事实 —— 冲销事实（applied）单独记，记录本身由 pushUndo 剥镜像 */
      var _ce188 = { type: 'create', mod: k, rec: Object.assign({}, rec), label: '新增「' + (rec.title || rec.id) + '」' };
      if ((k === 'collect' || k === 'payable') && rec.applied && rec.applied.length) {
        try { _ce188.appliedFact = JSON.parse(JSON.stringify(rec.applied)); } catch (e) { softFail('撤销栈记录冲销事实（新建）', e); }
      }
      pushUndo(_ce188);
    }
    if (!opt.silent) logAudit('create', k, rec);
    // v16：批量场景（如一次补提几百条折旧）逐条重建+落盘会把 500 条拖到秒级，
    // 交给调用方在最后统一 rebuild/save；单条写入仍走原路径。
    if (!opt.batch) { rebuildMonths(); save(); }
    return rec;
  }
  function updateRecord(k, id, patch) {
    dropIndex();
    var arr = db.records[k] || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === id) {
        // 原月份或新月份任一已关账，都不允许改
        if (!guardClosed(k, arr[i].date, patch)) return null;
        if (!guardClosed(k, (patch && patch.date) || arr[i].date, patch)) return null;
        var before = Object.assign({}, arr[i]);
        /* v188：撤销栈只存事实 —— 改前的冲销事实（applied）与自动流水输入值（actualIn/Out）单独记 */
        var _ap188u = ((k === 'collect' || k === 'payable') && arr[i].applied && arr[i].applied.length)
          ? JSON.parse(JSON.stringify(arr[i].applied)) : null;
        var _actPrev188 = k === 'income' ? arr[i].actualIn : (k === 'expense' ? arr[i].actualOut : undefined);
        /* v278：记下改前这张收款单有没有自动资金流水。
           收款单如果本来是「催收单」（recovered=0，无流水）或金额被清空过，改金额时
           syncCollectFlow 会新建一条 source='collect' 的流水；撤销时只 syncCollectFlow
           不会把它摘掉 → 现金与应付款凭空多一笔（模拟体检 seed 36942316 第 26 步：
           改金额撤销后 cash 多 51841.73、现金流量表 opIn 多 51841.73）。 */
        var _hadFlowBefore278 = null;
        if (k === 'collect' && typeof collectFlowOf === 'function') {
          try { _hadFlowBefore278 = collectFlowOf(arr[i].id).length > 0; } catch (e) { _hadFlowBefore278 = null; }
        }
        /* v179：资金流水被作废 / 从作废恢复 —— 它身上挂的认领与单据实收必须一起动 */
        var _fundVoidTo = (k === 'fund' && patch && patch.status != null &&
          String(patch.status || '') === '已作废' && String(arr[i].status || '') !== '已作废');
        var _fundVoidFrom = (k === 'fund' && patch && patch.status != null &&
          String(patch.status || '') !== '已作废' && String(arr[i].status || '') === '已作废');
        if (typeof patch.amount === 'number') patch.amount = round2(patch.amount);
        // v37：预算额被改动时留一条调整记录（原定 → 调整后），实际发生那条线本来就有
        if (k === 'budget' && patch && patch.budgetAmt != null) {
          var oldB37 = r2(+arr[i].budgetAmt || 0), newB37 = r2(+patch.budgetAmt || 0);
          if (oldB37 !== newB37) {
            var note37 = patch.__note;
            delete patch.__note;
            if (arr[i].budgetOrig == null) patch.budgetOrig = oldB37;
            var hist37 = (Array.isArray(arr[i].budgetHist) ? arr[i].budgetHist : []).slice();
            hist37.push({ at: new Date().toISOString(), from: oldB37, to: newB37,
              note: note37 ? String(note37).slice(0, 200) : '',
              by: (db.settings && db.settings.operator) || '' });
            patch.budgetHist = hist37;
          }
        }
        if (k === 'collect') {
          revertSettlement(arr[i]);           // 先把旧冲销退回去，再按新金额重算
          if (autoSettleOn()) {
            // v88：合并新旧值后按同一口径算「拿去冲单的钱」（税点另收不冲货款）
            var nAmt = settleBaseOf(Object.assign({}, arr[i], patch), 'recovered');
            currentCollectId = arr[i].id;
            var st2 = settleInMonth(nAmt, String((patch.date || arr[i].date) || '').slice(0, 7), patch.party != null ? patch.party : arr[i].party);
            currentCollectId = null;
            /* v186：applied / settled 派生于链接，下面 assign 后 refreshAppliedOf 回填 */
          }
          rebuildRecvPaySeries();
        }
        if (k === 'invoice') {
          // v67：发票改/删不再触碰收入（原 revertBill + billIncome 已删除）
          // v68：改了金额或税率、又没明确给税额时，税额跟着重算
          if ((patch.amount != null || patch.taxRate != null) && patch.taxAmt == null) {
            var _inv = Object.assign({}, arr[i], patch);
            delete _inv.taxAmt;
            autoInvoiceTax(_inv);
            if (_inv.taxAmt != null) patch.taxAmt = _inv.taxAmt;
          }
        }
        if (k === 'collect' || k === 'income') {
          var oldM = String(arr[i].date || '').slice(0, 7);
          var newM = String((patch.date || arr[i].date) || '').slice(0, 7);
          arr[i] = Object.assign({}, arr[i], patch);
          syncCollected(oldM);
          if (newM !== oldM) syncCollected(newM);
        }
        /* v183 Step1：v177 的「改金额时 openAmt 跟着平移」不再手写 —— 链接（已冲销）是既成事实，
           openAmt = 金额 − 链接 自然跟着金额走；改小时链接超过新金额的部分由下面的 trim 退回。
           如果调用点显式给了 openAmt，把它翻译成一条 adj 链接（不保留裸 openAmt 字段）。 */
        var _oWant182 = null, _oAt182 = '';
        if ((k === 'receivable' || k === 'payable') && patch && patch.openAmt != null) {
          _oWant182 = patch.openAmt;
          _oAt182 = String(arr[i].settleAt || patch.date || arr[i].date || '').slice(0, 7);
          patch = Object.assign({}, patch);
          delete patch.openAmt;
        }
        arr[i] = Object.assign({}, arr[i], patch);
        if (k === 'collect' || k === 'payable') { try { refreshAppliedOf(k, arr[i]); } catch (e) { } }
        if (k === 'collect') { try { syncCollectFlow(arr[i], { prevDate: before.date }); } catch (e) { softFail('收款单更新同步资金流水', e); } }
        if (k === 'receivable' || k === 'payable') {
          if (_oWant182 != null) forceOpenByLinks(arr[i], _oWant182, _oAt182, k);
          else arr[i].openAmt = openAmtOf(arr[i]);
        }
        syncSeriesFor(k);
        if (k === 'income' || k === 'expense') { syncActualFlow(k, arr[i], { prevDate: before.date }); if (typeof refreshActualOf === 'function') refreshActualOf(k, arr[i]); }
        /* v179（模拟数据随机体检三轮查漏）：流水作废 / 恢复时要退/还认领（claims、settledBy、
           openAmt、paid、核销主表、单据实收），否则「钱已经不算了，单却还显示收齐」——
           reconcile 15 / 27 / 28 / 29 全对不上。 */
        var _srcPrev179 = null, _voidBk179 = null, _trimFundBk274 = null;
        if (k === 'fund') {
          try {
            if (_fundVoidTo) { _voidBk179 = releaseFundRefs(arr[i]); arr[i].__voidRefs = _voidBk179; }
            else if (_fundVoidFrom && arr[i].__voidRefs) {
              var _bk179 = arr[i].__voidRefs;
              delete arr[i].__voidRefs;
              restoreFundRefs(arr[i], _bk179);
            }
            /* v274：流水金额改小到低于已认领额时，多出来的认领要退回（claims / settledBy /
               核销主表 / 单据 openAmt·paid·status 一起），否则 09f 预付分支 preRest 变负被丢、
               凭证不平、期末现金 ≠ 资金台账余额（模拟体检 seed 66181274 第 27 步）。
               改之前先拍整份快照，撤销时原样放回（对称于单据侧的 _trimBk181）。 */
            if (patch && patch.amount != null && !_fundVoidTo && typeof trimFundClaims === 'function') {
              try {
                var _fcSum274 = 0;
                (Array.isArray(arr[i].claims) ? arr[i].claims : []).forEach(function (c) { _fcSum274 += (+c.amount || 0); });
                if (_fcSum274 > (+arr[i].amount || 0) + 0.005) {
                  if (typeof snapFundClaimState === 'function') _trimFundBk274 = snapFundClaimState(arr[i]);
                  trimFundClaims(arr[i], Math.max(0, +arr[i].amount || 0));
                  if (typeof rebuildRecvPaySeries === 'function') { try { rebuildRecvPaySeries(); } catch (e) { } }
                }
              } catch (e) { softFail('改小流水金额，退回多余的认领', e); }
            }
            /* v179：自动生成的流水（实收/实付/缴税）直接改金额时，来源单上的实收/实付/税额
               必须跟着改 —— 否则「流水 8 万、单据实付还写 8 千」，勾稽 22/28 永远差，
               而且这条连接是单向的：单据改会同步流水，流水改却不回头。 */
            if (patch && patch.amount != null && arr[i].source && arr[i].sourceId && !_fundVoidTo) {
              var _sd179 = recOf(arr[i].source, arr[i].sourceId);
              if (_sd179) {
                /* v181：把单据侧改动前的值记进撤销条目 —— 撤销「改流水金额」时单据得原样退回，
                   只退流水不退实收，勾稽 28 报「实收 220,710／流水 60,000」（模拟体检 seed 20300810）。 */
                /* v187：actualIn/actualOut 由流水派生 —— 流水金额改了，单据实收/实付自动跟着改，
                   不用再手写、也不用再存 srcPrev 里的旧实收值（税额仍要走快照，税款字段不是派生） */
                _srcPrev179 = { kind: arr[i].source, id: _sd179.id, taxAmt: _sd179.taxAmt, actualLocked: _sd179.actualLocked, paidAmt: _sd179.paidAmt };
                if (arr[i].source === 'income' || arr[i].source === 'expense') _sd179.actualLocked = 1;
                else if (arr[i].source === 'tax') _sd179.taxAmt = round2(+arr[i].amount || 0);
                /* v230：工资自动流水改金额 → 回写工资单的「已发放」，上限到应发工资，
                   否则「流水 9000、工资单应发 8000」会来回打架。 */
                else if (arr[i].source === 'payroll') _sd179.paidAmt = round2(Math.min(+_sd179.amount || 0, +arr[i].amount || 0));
                if (typeof refreshActualOf === 'function') refreshActualOf(arr[i].source, _sd179);
              }
            }
          } catch (e) { softFail('流水作废/恢复时退回认领', e); }
        }
        /* v179：应收/应付金额改小到低于已冲销额时，多出来的那截核销要退回（流水 claims +
           单据 settledBy + 核销主表三处一起），否则 27 项「镜子对不上主表」立刻报差。 */
        var _trimBk181 = null;
        if ((k === 'receivable' || k === 'payable') && patch && patch.amount != null && typeof trimDocClaims === 'function') {
          try {
            var _cleared179 = round2((+arr[i].amount || 0) - (+arr[i].openAmt || 0));
            var _sbSum179 = 0;
            (arr[i].settledBy || []).forEach(function (x) { _sbSum179 += (+x.amt || 0); });
            if (_sbSum179 > _cleared179 + 0.005) {
              if (typeof snapDocSettleState === 'function') _trimBk181 = snapDocSettleState(k, arr[i]);
              trimDocClaims(k, arr[i], Math.max(0, _cleared179));
              arr[i].openAmt = openAmtOf(arr[i]);
              /* v181：退回核销会改 settledBy 的月份分布（哪一笔、哪个月被退回），余额序列
                 得按退回后的状态重建 —— 否则「少算的那截」要等下一次重建才补回来
                 （模拟体检 seed 730827 第 71 步：2027-03 那笔 2224.83 整条退回，
                 2027-04 余额序列 33607.44、明细 35832.27，导出导入往返当场对不上）。 */
              syncSeriesFor(k);
            }
          } catch (e) { softFail('改小单据金额，冲回多余的核销', e); }
        }
        /* v190：差额台账也不能超过单据金额 —— 金额改小到低于已记的抹零/折扣合计时，
           把多出来的差额从最后一条开始退掉（差额是相对原金额记的，单子变小了就不该还挂着）
           （seed 71277 第 144 步 edit:amount：单 4316.59 改到 3330.48，diffLog 还留着 4316.59）。
           diffLog 要先深拷贝一份：before 是浅拷贝，直接改数组会把撤销用的旧值也一起改掉。 */
        if ((k === 'receivable' || k === 'payable') && patch && patch.amount != null &&
            Array.isArray(arr[i].diffLog) && arr[i].diffLog.length) {
          try {
            var _amt190 = round2(+arr[i].amount || 0);
            var _dl190 = arr[i].diffLog.map(function (x) { return Object.assign({}, x); });
            var _ds190 = 0;
            _dl190.forEach(function (x) { _ds190 += (+x.amount || 0); });
            if (_ds190 > _amt190 + 0.005) {
              var _ex190 = round2(_ds190 - _amt190);
              for (var _j190 = _dl190.length - 1; _j190 >= 0 && _ex190 > 0.005; _j190--) {
                var _ea190 = round2(+_dl190[_j190].amount || 0);
                if (!(_ea190 > 0.005)) continue;
                var _cut190 = round2(Math.min(_ea190, _ex190));
                if (Math.abs(_cut190 - _ea190) < 0.005) _dl190.splice(_j190, 1);
                else _dl190[_j190].amount = round2(_ea190 - _cut190);
                _ex190 = round2(_ex190 - _cut190);
              }
              arr[i].diffLog = _dl190;
            }
          } catch (e) { softFail('改小单据金额，退回多余的差额', e); }
        }
        // v88：税单改成「上缴」会生成/更新那条缴税流出，改回「计提」就摘掉
        if (k === 'tax') { try { syncTaxFlow(arr[i]); } catch (e) { softFail('改税单后同步资金流出', e); } }
        // v230：工资单改「已发放」生成/更新/摘掉那条工资发放流水
        if (k === 'payroll') { try { syncPayrollFlow(arr[i]); } catch (e) { softFail('改工资单后同步资金流出', e); } }
        var _updEntry179 = { type: 'update', mod: k, rec: before, label: '编辑「' + (arr[i].title || id) + '」' };
        if (_ap188u) _updEntry179.appliedFact = _ap188u;
        if (_actPrev188 !== undefined) _updEntry179.actualPrev = _actPrev188;
        if (_voidBk179) _updEntry179.voidBackup = _voidBk179;
        if (_srcPrev179) _updEntry179.srcPrev = _srcPrev179;
        if (_trimBk181) _updEntry179.trimBackup = _trimBk181;
        if (_trimFundBk274) _updEntry179.trimFundBackup = _trimFundBk274;
        if (_hadFlowBefore278 !== null) _updEntry179.hadCollectFlowBefore = _hadFlowBefore278;
        pushUndo(_updEntry179);
        logAudit('update', k, arr[i], { before: before });
        rebuildMonths();
        save();
        return arr[i];
      }
    }
    return null;
  }
  function deleteRecord(k, id, opt) {
    dropIndex();
    var arr = db.records[k] || [];
    var rec = arr.filter(function (r) { return r.id === id; })[0];
    if (rec && !guardClosed(k, rec.date, opt)) return false;
    /* v188：撤销栈只存事实 —— 在改之前拍快照：剥镜像的记录 + 冲销事实（appliedFact） */
    var _fact188 = rec ? factOf(k, rec) : null;
    var _apFact188 = (rec && (k === 'collect' || k === 'payable') && rec.applied && rec.applied.length)
      ? JSON.parse(JSON.stringify(rec.applied)) : null;
    var _actPrev188d = rec && k === 'income' ? rec.actualIn : (rec && k === 'expense' ? rec.actualOut : undefined);
    if (rec && k === 'collect') { revertSettlement(rec); rebuildRecvPaySeries(); }
    if (rec && (k === 'receivable' || k === 'payable')) unlinkSettlements(k, rec);
    if (rec && k === 'payable' && _apFact188) { try { revertAppliedPay(rec.id, _apFact188); } catch (e) { softFail('删付款单时退回冲销', e); } }
    if (rec && (k === 'income' || k === 'expense')) removeActualFlow(k, rec.id);
    if (rec && k === 'tax') { try { removeTaxFlow(rec.id); } catch (e) { softFail('删税单后摘除资金流出', e); } }
    if (rec && k === 'payroll') { try { removePayrollFlow(rec.id); } catch (e) { softFail('删工资单后摘除资金流出', e); } }
    var _collectFlowBackup277 = null;
    if (rec && k === 'collect') { try { _collectFlowBackup277 = removeCollectFlow(rec.id); } catch (e) { softFail('删收款单后摘除资金流水', e); } }
    /* v179：删掉一笔资金流水，它挂的认领（claims / settledBy / 核销主表 / 单据实收）一并退回。
       不退回的话，单子还记着「这笔钱冲过我」而钱没了 —— 勾稽 15/27/28/29 一起报差。 */
    var _delBackup179 = null;
    if (rec && k === 'fund') {
      try { _delBackup179 = releaseFundRefs(rec); } catch (e) { softFail('删流水时退回认领', e); }
    }
    db.records[k] = arr.filter(function (r) { return r.id !== id; });
    if (rec) fireFileHook(attachIdsOf([rec]));
    syncSeriesFor(k);
    if (rec && (k === 'collect' || k === 'income')) syncCollected(String(rec.date || '').slice(0, 7));
    if (rec) {
      var _undoEntry179 = { type: 'delete', mod: k, rec: _fact188, label: '删除「' + (rec.title || id) + '」' };
      if (_delBackup179) _undoEntry179.backup = _delBackup179;
      if (_apFact188) _undoEntry179.appliedFact = _apFact188;
      if (_actPrev188d !== undefined) _undoEntry179.actualPrev = _actPrev188d;
      if (_collectFlowBackup277 && _collectFlowBackup277.length) _undoEntry179.collectedFlowBackup = _collectFlowBackup277;
      pushUndo(_undoEntry179);
      logAudit('delete', k, rec);
    }
    /* v179 四轮（模拟体检 seed 1058 第 30 步）：删掉「把月份撑出去」的最后一笔，
       MONTHS 不重算就会多留一个空月 —— 内存里 13 个月、落盘后 reload 只剩 12 个月，
       保存往返签名当场对不上。 */
    rebuildMonths();
    save();
    return true;
  }
  function deleteMany(k, ids, opt) {
    dropIndex();
    var set = {};
    ids.forEach(function (i) { set[i] = 1; });
    var removed = (db.records[k] || []).filter(function (r) { return set[r.id]; });
    var blocked = removed.filter(function (r) { return !guardClosed(k, r.date, opt); });
    if (blocked.length) {
      noteBlocked('批量删 ' + blocked.length + ' 条', '里面有已关账月份的记录，先开账再删', { mod: k, month: String((blocked[0] && blocked[0].date) || '').slice(0, 7), count: blocked.length });
      return false;
    }
    /* v188：撤销栈只存事实 —— 改之前拍快照（剥镜像）与冲销事实 */
    var _delFacts188 = removed.map(function (r) { return factOf(k, r); });
    var _delAp188 = {}, _delAct188 = {};
    removed.forEach(function (r) {
      if ((k === 'collect' || k === 'payable') && r.applied && r.applied.length) {
        try { _delAp188[r.id] = JSON.parse(JSON.stringify(r.applied)); } catch (e) { softFail('撤销栈记录冲销事实（删除）', e); }
      }
      if (k === 'income') _delAct188[r.id] = r.actualIn;
      if (k === 'expense') _delAct188[r.id] = r.actualOut;
    });
    if (k === 'collect') removed.forEach(function (r) { revertSettlement(r); });
    if (k === 'receivable' || k === 'payable') removed.forEach(function (r) { unlinkSettlements(k, r); });
    if (k === 'payable') removed.forEach(function (r) {
      if (r.applied && r.applied.length) { try { revertAppliedPay(r.id, r.applied); } catch (e) { softFail('批量删付款单时退回冲销', e); } }
    });
    if (k === 'income' || k === 'expense') removed.forEach(function (r) { removeActualFlow(k, r.id); });
    if (k === 'tax') removed.forEach(function (r) { try { removeTaxFlow(r.id); } catch (e) { softFail('批量删税单后摘除资金流出', e); } });
    if (k === 'payroll') removed.forEach(function (r) { try { removePayrollFlow(r.id); } catch (e) { softFail('批量删工资单后摘除资金流出', e); } });
    if (k === 'collect') removed.forEach(function (r) { try { removeCollectFlow(r.id); } catch (e) { softFail('批量删收款单后摘除资金流水', e); } });
    var _batchBackups179 = {};
    if (k === 'fund') removed.forEach(function (r) {
      try { _batchBackups179[r.id] = releaseFundRefs(r); } catch (e) { softFail('批量删流水时退回认领', e); }
    });
    db.records[k] = (db.records[k] || []).filter(function (r) { return !set[r.id]; });
    fireFileHook(attachIdsOf(removed));
    syncSeriesFor(k);
    if (k === 'collect' || k === 'income') {
      var ms = {};
      removed.forEach(function (r) { ms[String(r.date || '').slice(0, 7)] = 1; });
      Object.keys(ms).forEach(function (m) { syncCollected(m); });
    }
    var _bu179 = { type: 'batchDelete', mod: k, recs: _delFacts188, label: '批量删除 ' + removed.length + ' 条' };
    if (k === 'fund') _bu179.backups = _batchBackups179;
    if (Object.keys(_delAp188).length) _bu179.appliedFacts = _delAp188;
    if (k === 'income' || k === 'expense') _bu179.actualPrevs = _delAct188;
    pushUndo(_bu179);
    logAudit('batchDelete', k, null, { count: removed.length });
    rebuildMonths();
    save();
    return true;
  }

  /* ================= v89 导入批次：看得见，也撤得回 =================
     对账单导入早就把批次号写进每条记录了（stmtBatch），但一直没入口 ——
     导错了只能一条条删，删三十条要三十次确认。
     这两个函数把「哪些批次」列出来，再按批次一次性撤回。
     撤回走 deleteMany：冲销关系会跟着还回去（收款单回滚、单据 unlink），
     已关账的批次会被拦住而不是硬删 —— 账不能因为「导错了」就不平。 */
  function statementBatches(limit) {
    var map = {};
    Object.keys(db.records).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var b = r.stmtBatch;
        if (!b) return;
        var it = map[b] || (map[b] = {
          batchId: b, month: r.stmtMonth || String(r.date || '').slice(0, 7),
          kind: /p$/.test(b) ? 'payable' : 'receivable',
          n: 0, amount: 0, parties: {}, mods: {}, first: r.date || '', last: r.date || ''
        });
        it.n++;
        it.amount = round2(it.amount + Math.abs(+r.amount || 0));
        var p = r.party || r.supplier || '';
        if (p) it.parties[p] = 1;
        it.mods[k] = 1;
        if (r.date && (!it.first || r.date < it.first)) it.first = r.date;
        if (r.date && (!it.last || r.date > it.last)) it.last = r.date;
      });
    });
    var list = Object.keys(map).map(function (b) { return map[b]; });
    /* 新批次在前：batchId 里带 Date.now() 的后 5 位，按 id 倒序即可近似按时间倒序 */
    list.sort(function (a, b) { return a.batchId < b.batchId ? 1 : (a.batchId > b.batchId ? -1 : 0); });
    list.forEach(function (it) {
      it.partyCount = Object.keys(it.parties).length;
      it.mods = Object.keys(it.mods);
    });
    return limit ? list.slice(0, limit) : list;
  }
  function undoStatementBatch(batchId, opt) {
    dropIndex();
    var grouped = {}, blocked = [], total = 0;
    Object.keys(db.records).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (r.stmtBatch !== batchId) return;
        (grouped[k] = grouped[k] || []).push(r.id);
        total++;
      });
    });
    if (!total) return { ok: false, msg: '这一批已经撤回过了，或者找不到这批记录' };
    var done = 0;
    Object.keys(grouped).forEach(function (k) {
      if (deleteMany(k, grouped[k], opt)) done += grouped[k].length;
      else blocked = blocked.concat(grouped[k]);
    });
    if (!done) {
      return { ok: false, msg: '这批里有关账月份的记录，先到「月结与期初」开账再撤', blocked: blocked.length };
    }
    rebuildRecvPaySeries();
    rebaseCashSeries();
    syncCollectedEveryMonth();
    var left = statementBatches().filter(function (x) { return x.batchId === batchId; })[0];
    return { ok: true, removed: done, left: left ? left.n : 0, blocked: blocked.length };
  }
