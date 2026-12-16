  /* ============================================================
   * v100：核销关系（流水 — 核销 — 单据）
   * ------------------------------------------------------------
   * v99 及以前，同一件事实散在四个地方：
   *   ① 流水 f.claims[]        —— 这笔钱冲了哪几张单
   *   ② 单据 r.settledBy[]     —— 这张单被哪几笔钱冲过
   *   ③ 单据 r.agentLog[] + r.agentAmt —— 代收代付留痕
   *   ④ db.nettings[]          —— 客商对冲
   * 四份各自维护，一旦对不上，没有任何一处能回答「到底差在哪一笔」。
   *
   * v100 把它们收进一张表 db.settles：冲一笔就是一条记录，钱、单、谁付的、冲多少、
   * 什么时候、能不能撤，一眼可查。四个旧字段保留为「镜子」—— 读它的代码一行不改，
   * 新增勾稽第 27 项检查镜子和主表一一对应，谁先坏立刻看得见。
   *
   * settles 既是权威也是派生：随时可以从镜子 rebuild()，像 rebuildAllSeries 一样。
   * ============================================================ */
  var SETTLE_KIND_LABEL = { normal: '普通', agent: '代收代付', netting: '对冲' };

  function settlesOf(d) {
    d = d || db;
    if (!Array.isArray(d.settles)) d.settles = [];
    return d.settles;
  }
  function settleNewId(d) {
    d = d || db;
    d.settleSeq = (+d.settleSeq || 0) + 1;
    return 'ST' + ('000000' + d.settleSeq).slice(-6);
  }
  /* 撤销不物理删：新写一条金额取反的记录，undoOf 指回原记录。
     求和只算「没被任何记录 undoOf 掉」的那些 —— 净额自然归零，线索一条不少。 */
  function settleAlive(list) {
    var dead = {};
    (list || []).forEach(function (s) { if (s.undoOf) dead[String(s.undoOf)] = 1; });
    /* 冲回记录本身不进合计：它存在的意义是「留下线索」，金额效果已经由
       「原记录被判死」表达了。两边都算就成了扣两次 —— v100 首版就是这个错，
       勾稽当场差 1000。 */
    return (list || []).filter(function (s) { return !s.voidAt && !s.undoOf && !dead[String(s.id)]; });
  }
  function settleAliveOf(d) { return settleAlive(settlesOf(d)); }

  function settleAddRaw(d, o) {
    d = d || db;
    var rec = {
      id: settleNewId(d),
      flowId: o.flowId == null ? null : String(o.flowId),
      kind: o.kind || 'normal',
      docType: o.docType,
      docId: String(o.docId),
      counterDocId: o.counterDocId ? String(o.counterDocId) : null,
      amount: round2(+o.amount || 0),
      bizParty: String(o.bizParty || ''),
      settleParty: String(o.settleParty || o.bizParty || ''),
      date: String(o.date || ''),
      note: String(o.note || ''),
      createdAt: new Date().toISOString(),
      undoOf: o.undoOf || null,
      delDocId: o.delDocId == null ? null : String(o.delDocId)
    };
    settlesOf(d).push(rec);
    return rec;
  }

  /* ---------- 从四个镜子把 settles 重建出来（幂等；迁移与排错共用） ---------- */
  function settlesRebuild(d) {
    d = d || db;
    var list = [];
    var push = function (o) { list.push(o); };
    /* 镜子有两个来源，都要吃进来，否则老账套重建出来是空的：
       ① 单据上的 settledBy（演示种子、老版本冲销只写这里）
       ② 流水上的 claims（v79 以后逐笔认领写这里，同一笔会同时出现在 ① 里）
       先按「单 + 金额 + 流水」去重，能配上的用 claims 那条（它带 kind），配不上的单独补。 */
    var pool = [];
    Object.keys(d.records || {}).forEach(function (mk) {
      if (mk !== 'fund') return;
      (d.records[mk] || []).forEach(function (f) {
        (f.claims || []).forEach(function (c) {
          /* v190：income 认领不是核销（主表只记应收/应付），重建时跳过 */
          if (c && c.kind === 'income') return;
          pool.push({ flowId: f.id, kind: c.kind === 'payable' ? 'payable' : 'receivable', docId: c.id, amount: +c.amount || 0, date: String(f.date || '') });
        });
      });
    });
    var used = {};
    [['receivable', 'recv'], ['payable', 'pay']].forEach(function (pr) {
      (d.records[pr[0]] || []).forEach(function (doc) {
        var biz = String((pr[0] === 'receivable' ? doc.customer || doc.party : doc.supplier || doc.party) || '');
        (Array.isArray(doc.settledBy) ? doc.settledBy : []).forEach(function (sb) {
          var amt = +sb.amt || 0;
          if (Math.abs(amt) < 0.005) return;
          var hit = -1;
          for (var i = 0; i < pool.length; i++) {
            if (used[i]) continue;
            if (String(pool[i].docId) !== String(doc.id)) continue;
            if (Math.abs(pool[i].amount - amt) > 0.005) continue;
            if (String(sb.fund || '') && String(pool[i].flowId) !== String(sb.fund)) continue;
            hit = i; break;
          }
          if (hit >= 0) {
            used[hit] = 1;
            push({ flowId: pool[hit].flowId, kind: 'normal', docType: pr[1], docId: doc.id, counterDocId: null,
              amount: amt, bizParty: biz, settleParty: biz, date: pool[hit].date || String(doc.date || ''), note: '来自流水认领' });
          } else {
            push({ flowId: sb.fund ? String(sb.fund) : null, kind: 'normal', docType: pr[1], docId: doc.id, counterDocId: null,
              amount: amt, bizParty: biz, settleParty: biz, date: String(sb.date || doc.date || ''), note: '来自单据冲销记录' });
          }
        });
      });
    });
    pool.forEach(function (c, i) {
      if (used[i]) return;
      var docKind = c.kind;
      var doc = (d.records[docKind] || []).filter(function (x) { return x.id === c.docId; })[0];
      var biz = doc ? String((docKind === 'receivable' ? doc.customer || doc.party : doc.supplier || doc.party) || '') : '';
      push({ flowId: c.flowId, kind: 'normal', docType: docKind === 'payable' ? 'pay' : 'recv',
        docId: c.docId, counterDocId: null, amount: c.amount, bizParty: biz, settleParty: biz, date: c.date, note: '来自流水认领' });
    });
    // 代收代付：agentLog 里记的是「谁替谁付的」，金额已经含在 claims 里，这里只补 settleParty
    (d.nettings || []).forEach(function (n) {
      if (n.voidAt) return;
      push({
        flowId: null, kind: 'netting', docType: 'recv', docId: n.recvId, counterDocId: n.payId,
        amount: +n.amount || 0, bizParty: String(n.partyR || ''), settleParty: String(n.partyR || ''),
        date: String(n.date || ''), note: '客商对冲 ' + (n.partyR || '') + ' ↔ ' + (n.partyP || '')
      });
    });
    d.settles = [];
    d.settleSeq = 0;
    list.forEach(function (o) { settleAddRaw(d, o); });
    d.settlesReady = true;
    return { count: list.length };
  }

  /* 代收代付的 settleParty 补写：rebuild 时 claims 只知道单据往来单位，
     真实现场在 r.agentLog 里 —— 按金额把 agent 记录配到对应 settle 上。 */
  function settleFixAgent(d) {
    d = d || db;
    var used = {};
    (d.settles || []).forEach(function (s) {
      if (s.kind === 'netting') return;
      var docKind = s.docType === 'pay' ? 'payable' : 'receivable';
      var doc = (d.records[docKind] || []).filter(function (x) { return x.id === s.docId; })[0];
      if (!doc || !Array.isArray(doc.agentLog)) return;
      for (var i = 0; i < doc.agentLog.length; i++) {
        var a = doc.agentLog[i];
        var key = doc.id + '|' + a.amt + '|' + (a.party || '');
        if (used[key]) continue;
        if (Math.abs((+a.amt || 0) - s.amount) > 0.005) continue;
        used[key] = 1;
        s.kind = 'agent';
        s.settleParty = String(a.party || '');
        s.note = (s.note ? s.note + ' · ' : '') + '实际由 ' + (a.party || '') + (docKind === 'receivable' ? ' 付' : ' 收');
        return;
      }
    });
    return d.settles;
  }

  function settleEnsure(d) {
    d = d || db;
    /* 老账套 / 演示账套的镜像（claims、nettings）早就有，主表却是空数组 ——
       只判「不存在」不够，必须判「空但有镜像」，否则 v100 之前的账一打开就满屏漂移。 */
    var hasMirror = false;
    (d.records && d.records.fund || []).forEach(function (f) { if (!hasMirror && (f.claims || []).length) hasMirror = true; });
    if (!hasMirror) hasMirror = ((d.nettings || []).filter(function (n) { return !n.voidAt; }).length > 0);
    if (!Array.isArray(d.settles) || (!d.settles.length && hasMirror)) {
      settlesRebuild(d);
      settleFixAgent(d);
      settleHeal(d);
      return { rebuilt: true, count: (d.settles || []).length };
    }
    settleHeal(d);
    return { rebuilt: false, count: (d.settles || []).length };
  }

  /* 老路径补挂：v100 之前有十几条冲销路径（settleFlat / applySettlement / 抹零 / 预收抵扣…）
     直接往单据 settledBy、流水 claims 上写，压根不知道有主表。
     与其挨个改（改一处漏一处），不如在装载和勾稽时做一次「按镜子补齐」：
     只补缺的、不删不改，幂等，跑一百次结果一样。 */
  function settleHeal(d) {
    d = d || db;
    if (!Array.isArray(d.settles)) d.settles = [];
    var live = settleAlive(d.settles);
    /* 计数器，不是一个布尔标记：同一张单分两次各付 1000 是合法的，
       用布尔去重会把第二笔吞掉，勾稽立刻少 1000。 */
    var cnt = {};
    live.forEach(function (s) {
      var kk = s.docType + '|' + s.docId + '|' + round2(+s.amount || 0);
      cnt[kk] = (cnt[kk] || 0) + 1;
    });
    /* 对冲的主表只记在应收侧（counterDocId 指到应付那张），但两张单的 settledBy 都会各记一笔。
       应付那侧的 settledBy 是「镜子照着镜子的镜子」—— 补进来就变成付了两遍，所以按对子跳过。 */
    var netted = {};
    (d.nettings || []).forEach(function (n) {
      if (n.voidAt) return;
      netted['pay|' + n.payId] = round2(+n.amount || 0);
    });
    var added = 0;
    /* 同一笔冲销会同时出现在「单据 settledBy」和「流水 claims」里，两边都吃就翻倍。
       settledBy 覆盖面更全（老路径都写它），以它为准；claims 只补 settledBy 里没有的。 */
    var seen = {};
    [['receivable', 'recv'], ['payable', 'pay']].forEach(function (pr) {
      (d.records[pr[0]] || []).forEach(function (doc) {
        if (doc.status === '已作废') return;
        (Array.isArray(doc.settledBy) ? doc.settledBy : []).forEach(function (sb) {
          var amt = round2(+sb.amt || 0);
          if (Math.abs(amt) < 0.005) return;
          if (pr[1] === 'pay' && sb.netting && netted['pay|' + doc.id] != null && Math.abs(Math.abs(netted['pay|' + doc.id]) - Math.abs(amt)) < 0.005) return;
          var k = pr[1] + '|' + doc.id + '|' + amt;
          seen[doc.id + '|' + amt] = 1;
          if (cnt[k] > 0) { cnt[k]--; return; }
          var biz = String((pr[0] === 'receivable' ? doc.customer || doc.party : doc.supplier || doc.party) || '');
          settleAddRaw(d, { flowId: sb.fund ? String(sb.fund) : null, kind: 'normal', docType: pr[1],
            docId: doc.id, amount: amt, bizParty: biz, settleParty: biz,
            date: String(sb.date || doc.date || ''), note: '补挂（老路径冲销）' });
          cnt[k] = (cnt[k] || 0) + 1; added++;
        });
      });
    });
    (d.records.fund || []).forEach(function (f) {
      (f.claims || []).forEach(function (c) {
        if (c && c.kind === 'income') return;
        var dt = c.kind === 'payable' ? 'pay' : 'recv';
        var amt = round2(+c.amount || 0);
        if (Math.abs(amt) < 0.005) return;
        if (seen[c.id + '|' + amt]) return;
        var k = dt + '|' + c.id + '|' + amt;
        if (cnt[k] > 0) { cnt[k]--; return; }
        var doc = ((c.kind === 'payable' ? d.records.payable : d.records.receivable) || []).filter(function (x) { return x.id === c.id; })[0];
        var biz = doc ? String((c.kind === 'payable' ? doc.supplier || doc.party : doc.customer || doc.party) || '') : '';
        settleAddRaw(d, { flowId: f.id, kind: 'normal', docType: dt, docId: c.id, amount: amt,
          bizParty: biz, settleParty: biz, date: String(f.date || ''), note: '补挂（流水认领）' });
        cnt[k] = (cnt[k] || 0) + 1; added++;
      });
    });
    /* 反向也要修：主表里「没有链接撑着」的行是孤儿（撤销/删单/改价时链接摘了、主表
       行没跟着冲），直接作废。v189 前这里是「按日期倒序硬砍到（amount − openAmt）」——
       v182 起已清额由链接派生，硬砍只会错杀后来的合法行：seed 42 第 132 步时，
       2026-07-20 的陈旧付款链接行把 2026-07-25 的 10000 认领行挤掉了，勾稽 27 报差。
       现在按「金额多重集」对链接：每条链接撑一行，撑不住的才作废。 */
    var trimmed = 0;
    [['receivable', 'recv'], ['payable', 'pay']].forEach(function (pr) {
      (d.records[pr[0]] || []).forEach(function (doc) {
        if (doc.status === '已作废') return;
        var need = {};
        (Array.isArray(doc.settledBy) ? doc.settledBy : []).forEach(function (sb) {
          var v = round2(+sb.amt || 0);
          if (Math.abs(v) < 0.005) return;
          if (pr[1] === 'pay' && sb.netting && netted['pay|' + doc.id] != null && Math.abs(Math.abs(netted['pay|' + doc.id]) - Math.abs(v)) < 0.005) return;
          need[v] = (need[v] || 0) + 1;
        });
        var mine = settleAlive(d.settles).filter(function (x) {
          return x.docType === pr[1] && String(x.docId) === String(doc.id);
        }).sort(function (a, b) { return String(a.date || '') < String(b.date || '') ? 1 : -1; });
        mine.forEach(function (m) {
          var v = round2(+m.amount || 0);
          if ((need[v] || 0) > 0) { need[v]--; return; }
          var rec = (d.settles || []).filter(function (x) { return String(x.id) === String(m.id); })[0];
          if (!rec) return;
          rec.voidAt = new Date().toISOString();
          rec.voidReason = '无链接支撑（核销关系对账清理）';
          trimmed++;
        });
      });
    });
    return { added: added, trimmed: trimmed };
  }

  /* ---------- 查询 ---------- */
  function settleByDoc(docType, docId, opt) {
    opt = opt || {};
    var want = docType === 'pay' ? 'pay' : 'recv';
    return settleAliveOf()
      .filter(function (s) { return s.docType === want && String(s.docId) === String(docId); })
      .map(function (s, i) {
        return {
          id: s.id, kind: s.kind, kindLabel: SETTLE_KIND_LABEL[s.kind] || s.kind,
          flowId: s.flowId, amount: round2(+s.amount || 0), date: s.date,
          bizParty: s.bizParty, settleParty: s.settleParty, note: s.note,
          agent: s.kind === 'agent'
        };
      });
  }
  function settleByFlow(flowId) {
    return settleAliveOf()
      .filter(function (s) { return String(s.flowId) === String(flowId); })
      .map(function (s) {
        return { id: s.id, kind: s.kind, docType: s.docType, docId: s.docId, amount: round2(+s.amount || 0) };
      });
  }
  function settleSumByDoc(docType, docId) {
    var t = 0;
    settleAliveOf().forEach(function (s) {
      var w = docType === 'pay' ? 'pay' : 'recv';
      if (s.docType === w && String(s.docId) === String(docId)) t += +s.amount || 0;
    });
    return round2(t);
  }

  /* ---------- 多对多：预演 ---------- */
  function settleFlowPreview(flowId) {
    var t = claimTargets(flowId);
    if (!t.ok) return t;
    var rows = (t.list || []).concat(t.weak || []).map(function (x) {
      return {
        docId: x.id, kind: x.kind, party: x.party, date: x.date, dueDate: x.dueDate,
        amount: x.amount, open: x.open, score: x.score, why: x.why, strong: x.strong,
        settleParty: x.party,                 // 默认「钱是这家给的」，代收代付时手改
        take: Math.min(x.open, t.left)        // 默认填「能冲多少冲多少」，人可改
      };
    });
    return {
      ok: true, flow: t.flow, kind: t.kind, left: t.left,
      head: { id: t.flow.id, date: t.flow.date, title: t.flow.title, amount: t.flow.amount, dir: t.flow.dir },
      rows: rows,
      tip: '一笔钱可以分给好几张单：把每行的「这次冲」填上，合计不能超过 ' + money(t.left)
    };
  }

  /* ---------- 多对多：执行（一次提交多行） ---------- */
  function settle(flowId, allocs, opt) {
    opt = opt || {};
    var f = recOf('fund', flowId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废，不能核销' };
    if (f.src === 'statement' || f.source === 'statement') {
      return { ok: false, msg: '这笔流水来自对账单导入，已经冲过往来，不用再核销' };
    }
    var dir = flowDirOf(f);
    if (!guardClosed(String(f.date || '').slice(0, 7), '核销')) {
      return { ok: false, msg: String(f.date || '').slice(0, 7) + ' 已关账，先解锁再核销' };
    }
    var kind = dir === 'out' ? 'payable' : 'receivable';
    var fc = flowClaims(f);
    var rows = (allocs || []).map(function (a) {
      return { docId: String(a.docId || ''), take: round2(+a.take || 0), settleParty: String(a.settleParty || '').trim(), note: String(a.note || '') };
    }).filter(function (a) { return a.docId; });

    if (!rows.length) return { ok: false, msg: '没有填要冲的单' };
    // ① 合计不能超过这笔钱还没分配完的部分
    var sum = 0;
    rows.forEach(function (a) { sum += a.take; });
    sum = round2(sum);
    if (sum > fc.left + 0.005) {
      return { ok: false, msg: '合计 ' + money(sum) + ' 超过这笔钱还能分配的 ' + money(fc.left) };
    }
    // ② 每一行 ≤ 这张单的未结；③ 金额 > 0；④ 已结清拦截
    for (var i = 0; i < rows.length; i++) {
      var a = rows[i];
      if (!(a.take > 0.005)) return { ok: false, msg: '第 ' + (i + 1) + ' 行金额要大于 0' };
      var rec = recOf(kind, a.docId);
      if (!rec) return { ok: false, msg: '第 ' + (i + 1) + ' 行找不到单据' };
      if (String(rec.status || '') === '已作废') return { ok: false, msg: '第 ' + (i + 1) + ' 行单据已作废' };
      var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
      if (open <= 0.005) return { ok: false, msg: '「' + (partyOf(rec) || rec.id) + '」这张单已经结清了' };
      if (a.take > open + 0.005) {
        return { ok: false, msg: '第 ' + (i + 1) + ' 行超过这张单的未结 ' + money(open) };
      }
    }

    var docType = kind === 'payable' ? 'pay' : 'recv';
    var items = [], made = [], agentSum = 0;
    rows.forEach(function (a) {
      var rec = recOf(kind, a.docId);
      var biz = partyOf(rec);
      var sp = a.settleParty || biz;
      var status0 = claimCore(f, kind, rec, a.take, { noSettle: true });  // 写 claims / settledBy / openAmt / paid（settles 由下面这条写）
      var s = settleAddRaw(db, {
        flowId: f.id, kind: sp && sp !== biz ? 'agent' : 'normal',
        docType: docType, docId: rec.id, amount: a.take,
        bizParty: biz, settleParty: sp, date: String(f.date || ''), note: a.note
      });
      if (s.kind === 'agent') {
        agentSum = round2(agentSum + a.take);
        noteAgent(rec, a.take, sp, f.id, kind === 'receivable', String(rec.date || '').slice(0, 7));
      }
      items.push({ docId: rec.id, take: a.take, status0: status0, settleId: s.id });
      made.push({ docId: rec.id, party: biz, take: a.take, settleParty: sp, kind: s.kind });
    });

    pushUndo({
      type: 'settle', mod: kind, flowId: f.id, items: items,
      label: '核销 ' + money(sum) + ' → ' + made.length + ' 张单' + (agentSum > 0.005 ? '（含代收代付 ' + money(agentSum) + '）' : '')
    });
    logAudit('settle', kind, f.id, {
      note: '核销 ' + money(sum) + '，' + made.map(function (m) { return m.party + ' ' + money(m.take); }).join('、')
    });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(f.date || '').slice(0, 7));
    save(true);
    return { ok: true, total: sum, count: made.length, agentSum: agentSum, left: flowClaims(f).left, items: made };
  }

  /* ---------- 撤销一笔核销（写 undoOf，不物理删） ---------- */
  function unsettle(settleId, reason) {
    var all = settlesOf();
    var s = all.filter(function (x) { return String(x.id) === String(settleId); })[0];
    if (!s) return { ok: false, msg: '没找到这条核销记录' };
    if (s.amount < 0) return { ok: false, msg: '这已经是一条冲回记录了' };
    if (settleAlive(all).indexOf(s) < 0) return { ok: false, msg: '这条核销已经撤过了' };
    var docKind = s.docType === 'pay' ? 'payable' : 'receivable';
    var rec = recOf(docKind, s.docId);
    var f = s.flowId ? recOf('fund', s.flowId) : null;
    var amt = round2(+s.amount || 0);
    if (rec) {
      if (String(rec.status || '') === '已作废') return { ok: false, msg: '单据已作废' };
      if (!guardClosed(String(rec.date || '').slice(0, 7), '撤销核销')) {
        return { ok: false, msg: String(rec.date || '').slice(0, 7) + ' 已关账，先解锁再撤销' };
      }
      var sb = Array.isArray(rec.settledBy) ? rec.settledBy : [];
      for (var i = sb.length - 1; i >= 0; i--) {
        if (String(sb[i].fund || '') === String(s.flowId || '') && Math.abs((+sb[i].amt || 0) - amt) < 0.005) { sb.splice(i, 1); break; }
      }
      rec.settledBy = sb;
      rec.openAmt = round2((rec.openAmt == null ? 0 : +rec.openAmt || 0) + amt);
      if (rec.openAmt > 0.005 && rec.status === '已完成') rec.status = '处理中';
      if (docKind === 'payable') rec.paid = round2(Math.max(0, (+rec.paid || 0) - amt));
      if (s.kind === 'agent') {
        rec.agentAmt = round2(Math.max(0, (+rec.agentAmt || 0) - amt));
        rec.agentLog = (rec.agentLog || []).slice(0, -1);
      }
    }
    /* v185：claims 派生自链接（save→dropIndex 重建） */
    var back = settleAddRaw(db, {
      flowId: s.flowId, kind: s.kind, docType: s.docType, docId: s.docId, counterDocId: s.counterDocId,
      amount: -amt, bizParty: s.bizParty, settleParty: s.settleParty,
      date: new Date().toISOString().slice(0, 10), note: '冲回 ' + s.id + (reason ? '：' + reason : ''), undoOf: s.id
    });
    pushUndo({ type: 'unsettle', id: s.id, backId: back.id, label: '撤销核销 ' + money(amt) });
    logAudit('unsettle', docKind, s.docId, { note: '撤销核销 ' + money(amt) + '（' + s.id + '）' + (reason ? '：' + reason : '') });
    rebuildMonths();
    rebuildRecvPaySeries();
    save(true);
    return { ok: true, amount: amt, backId: back.id };
  }

  /* ---------- 勾稽用：主表与四个镜子是否一致 ---------- */
  function settleRecon() {
    settleEnsure(db);
    var alive = settleAliveOf();
    var sum = function (pred) {
      var t = 0;
      alive.forEach(function (s) { if (pred(s)) t += +s.amount || 0; });
      return round2(t);
    };
    var claimsN = 0, claimsSum = 0;
    Object.keys(db.records || {}).forEach(function (mk) {
      if (mk !== 'fund') return;
      (db.records[mk] || []).forEach(function (f) {
        (f.claims || []).forEach(function (c) {
          if (c && c.kind === 'income') return;
          claimsN++; claimsSum += +c.amount || 0;
        });
      });
    });
    var recvSettled = sum(function (s) { return s.docType === 'recv'; });
    var paySettled = sum(function (s) { return s.docType === 'pay'; });
    var nettingSum = sum(function (s) { return s.kind === 'netting'; });
    var agentSum = sum(function (s) { return s.kind === 'agent'; });
    return {
      count: alive.length, recvSettled: recvSettled, paySettled: paySettled,
      nettingSum: nettingSum, agentSum: agentSum,
      claimsN: claimsN, claimsSum: round2(claimsSum),
      diff: round2(recvSettled + paySettled - claimsSum - nettingSum),
      ok: Math.abs(recvSettled + paySettled - claimsSum - nettingSum) < 0.01
    };
  }

  /* ---------- P2：微信 / 支付宝账单（按交易单号幂等） ---------- */
  function wechatParse(text) {
    var lines = String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var out = [], head = null;
    var looksHead = function (cells) {
      return cells.some(function (c) { return /交易时间|交易对方|金额|收\/?支|商品/.test(c); }) &&
        !cells.some(function (c) { return /^\d{4}-\d{2}-\d{2}/.test(c); });
    };
    lines.forEach(function (ln) {
      var cells = ln.split(/[,\t]/).map(function (s) { return s.replace(/^"|"$/g, '').trim(); });
      if (!head && looksHead(cells)) { head = cells; return; }
      if (cells.length < 3) return;
      var at = function (re, fallbackIdx) {
        if (head) {
          for (var i = 0; i < head.length; i++) { if (re.test(head[i] || '')) return cells[i] || ''; }
        }
        return fallbackIdx != null ? (cells[fallbackIdx] || '') : '';
      };
      var dateRaw = at(/交易时间|创建时间|付款时间|时间/, 0) ||
        (cells.filter(function (c) { return /^\d{4}-\d{2}-\d{2}/.test(c); })[0] || '');
      var amtRaw = at(/金额/, 5) || (cells.filter(function (c) { return /^-?\d+(\.\d+)?$/.test(c) && !/^\d{10,}$/.test(c); })[0] || '');
      var dirRaw = at(/收\/?支|收支/, 4);
      var party = at(/交易对方|对方|商户/, 2);
      var note = at(/商品|备注|说明/, 3);
      if (!dateRaw || !amtRaw) return;
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(dateRaw))) return;
      var amt = Math.abs(round2(+String(amtRaw).replace(/[¥￥,\s]/g, '') || 0));
      if (!(amt > 0.005)) return;
      var no = at(/交易单号|交易号|订单号/, null) || (cells.filter(function (c) { return /^\d{16,32}$/.test(c); })[0] || '');
      out.push({
        no: String(no), date: String(dateRaw).slice(0, 10),
        dir: /支|付|出/.test(dirRaw) ? 'out' : 'in',
        amt: amt, party: String(party || ''), note: String(note || ''),
        key: String(no) || (String(dateRaw).slice(0, 10) + '|' + amt + '|' + party + '|' + note)
      });
    });
    return out;
  }

  /* status 的字段名跟着界面走：ok=能导的条数、dup=重复、inSum/outSum=收付合计。
     （v100 首版这里和界面各叫一套，界面显示「导入 true 条」—— 字段契约写死在注释里） */
  function wechatStatus(rows) {
    var out = { rows: (rows || []).length, ok: 0, dup: 0, bad: 0, inSum: 0, outSum: 0, list: [] };
    (rows || []).forEach(function (r) {
      var key = String(r.key || r.no || '');
      var hit = (db.records.fund || []).filter(function (f) {
        return key && String(f.txnNo || '') === key;
      })[0];
      var near = hit ? null : (db.records.fund || []).filter(function (f) {
        if (String(f.date || '').slice(0, 10) !== r.date) return false;
        if (Math.abs(Math.abs(+f.amount || 0) - r.amt) > 0.005) return false;
        return String(f.direction || '') === (r.dir === 'in' ? '流入' : '流出');
      })[0];
      var st = hit ? 'exists' : (near ? 'maybe' : 'fresh');
      if (st === 'fresh') {
        out.ok++;
        if (r.dir === 'in') out.inSum = round2(out.inSum + r.amt); else out.outSum = round2(out.outSum + r.amt);
      } else out.dup++;
      out.list.push({ key: key, no: r.no, date: r.date, dir: r.dir, amt: r.amt, party: r.party, note: r.note,
        state: st, nearId: near ? near.id : '' });
    });
    return out;
  }

  function wechatImport(rows, opt) {
    opt = opt || {};
    var st = wechatStatus(rows);
    var made = [], skipped = [];
    var inSum = 0, outSum = 0;
    st.list.forEach(function (r) {
      if (r.state === 'exists') { skipped.push({ no: r.no, why: '账上已有这笔' }); return; }
      if (r.state === 'maybe' && !opt.acceptMaybe) { skipped.push({ no: r.no, why: '可能重复（同日同额已有一笔 ' + r.nearId + '）' }); return; }
      var rec = {
        id: 'fund-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
        date: r.date, title: r.dir === 'in' ? '微信/支付宝收款' : '微信/支付宝付款',
        party: r.party || '（未填对方）', dim: '其他', amount: r.amt,
        direction: r.dir === 'in' ? '流入' : '流出', account: opt.account || '微信',
        cashFlow: '', status: '已完成', src: 'wechat', txnNo: r.key || r.no || '', memo: r.note || ''
      };
      db.records.fund = (db.records.fund || []).concat([rec]);
      made.push(rec.id);
      if (r.dir === 'in') inSum = round2(inSum + r.amt); else outSum = round2(outSum + r.amt);
    });
    if (made.length) {
      pushUndo({ type: 'batchCreate', recs: made.map(function (id) { return { mod: 'fund', id: id }; }), label: '导入微信/支付宝账单 ' + made.length + ' 笔' });
      logAudit('import', 'fund', made.length + ' 笔', { note: '微信/支付宝账单导入' });
      rebuildMonths();
      rebaseCashSeries();
      save(true);
    }
    return { ok: made.length, made: made.length, dup: skipped.length, bad: 0,
      inSum: inSum, outSum: outSum, skipped: skipped.length, detail: skipped };
  }
