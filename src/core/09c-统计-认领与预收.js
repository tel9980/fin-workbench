  /* v273：识别某月有没有「工资发放流水」—— 与复式凭证层 09f 的 hasFlow 逐字对齐：
     同月的工资发放流水，若来自工资单（source:'payroll'）须 sourceId 对得上，
     否则（手录「发放…工资」流出）同月即算。返回该月所有工资发放流水对象。 */
  function wageFlowsOfMonth(month) {
    month = String(month || '').slice(0, 7);
    return (db.records.fund || []).filter(function (f) {
      if (!f || String(f.status || '') === '已作废') return false;
      if (String(f.date || '').slice(0, 7) !== month) return false;
      if (f.source === 'payroll') return true;
      if (!f.source && flowDirOf(f) === 'out' && /工资|薪酬|奖金/.test(String(f.title || ''))) return true;
      return false;
    });
  }
  /* 某月「应发工资 − 已发」的未付额 —— 与 09f 的 2211 净额同口径：
     · 计提：该月每条工资的 amount 之和；
     · 已发：该月工资发放流水金额之和（09f 对每条流水各记一次 借2211/贷1001）；
     · 若该月完全没有工资发放流水，才回落到按 paidAmt 补记（09f 的 paidField 分支）；
     · 有流水时不再另算 paidAmt —— 否则「paidAmt + 手录流水」会双计。
     结果按 0 兜底（不会出现负的应付款）。
     注意：这里按「月」整体算，不是逐条算 —— 一笔手录流水可能覆盖同月多条工资单，
     逐条各减一次会把流水重复计。 */
  function wageUnpaidOfMonth(month) {
    month = String(month || '').slice(0, 7);
    var amt = 0, paidField = 0;
    (db.records.payroll || []).forEach(function (r) {
      if (!r || String(r.status || '') === '已作废') return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      amt += (+r.amount || 0);
      paidField += (+r.paidAmt || 0);
    });
    if (amt < 0.005) return 0;
    var flows = wageFlowsOfMonth(month);
    var paidByFlow = 0;
    flows.forEach(function (f) { paidByFlow += Math.abs(+f.amount || 0); });
    var paid = flows.length ? paidByFlow : paidField;
    return round2(Math.max(0, amt - paid));
  }
  function payrollUnpaid(month) {
    return wageUnpaidOfMonth(month);
  }

  /* v220：截至某月「已计提、还没发」的工资合计 —— 资产负债表的「应付职工薪酬」。
     按月累计，与 payrollUnpaid 同口径（paidAmt 留空视为计提未发；v273 起工资发放流水也冲减）。 */
  function payrollPayable(month) {
    month = String(month || '').slice(0, 7);
    var months = {};
    records('payroll').forEach(function (r) {
      if (!r || r.status === '已作废') return;
      var m = String(r.date || '').slice(0, 7);
      if (!m || m > month) return;
      months[m] = 1;
    });
    var t = 0;
    Object.keys(months).forEach(function (m) { t += wageUnpaidOfMonth(m); });
    return round2(t);
  }

  /* ---------- v45：流水认领单据（把台账和业务单据缝起来） ----------
     以前资金台账（fund）和应收/应付单据是两条平行的线：
       · 钱进来了，不知道是哪张单收的
       · 应收余额只能靠「收款单」（collect）冲，而收款单本身又跟真实流水没关系
     结果「钱在哪」那张表的四条线索永远凑不出差额 —— 没有这层关系，本来就配不出等式。
     v45 给 fund 记录加 claims:[{kind,id,amount,at}]，认领时：
       · receivable/payable 的 openAmt 减少，口径与 settleInMonth 完全一致（<=0.005 归零 + 已完成）
       · settledBy 追加 { fund: flowId, at, amt }，注意这条没有 collect/pay 字段，
         所以 paidInMonth 的 !x.collect / !x.pay 过滤天然跳过它，不会和收款单双计
       · 撤销时反向回滚；不调用 revertSettlement（那个按 a.at 月份匹配，会误删别的条目）
     方向判定：先看 direction/dim，老数据没有这两个字段时才按 title 关键词猜。 */
  function flowDirOf(r) {
    var dir = String(r.direction || r.dim || '');
    if (/流入|收入|收款/.test(dir)) return 'in';
    if (/流出|支出|付款/.test(dir)) return 'out';
    var t = String(r.title || '');
    if (/付款|发放|缴纳|缴税|支出|购买|采购|报销|划转|还款|付/.test(t)) return 'out';
    return 'in';
  }

  function recOf(kind, id) {
    var arr = db.records[kind] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  function flowClaims(f) {
    var list = (f && Array.isArray(f.claims)) ? f.claims : [];
    var t = 0;
    list.forEach(function (c) { t += +c.amount || 0; });
    return { list: list, sum: round2(t), left: round2((+f.amount || 0) - t) };
  }

  // 当月还没认完的流水；dir 不传就是全部
  function unclaimedFlows(month, dir) {
    var out = [];
    monthly('fund', month).forEach(function (f) {
      if (String(f.status || '') === '已作废') return;
      // v66：由收入/费用单「实收/实付登记」自动生成的流水自带 source+sourceId，
      // 它天生就不该再挂一次应收应付单 —— 原来也走进来报「没挂单」，每录一笔实收
      // 就多一条假警报，待办里永远清不干净。这类流水直接排除。
      // v190：income 认领现在进 claims —— 认了一部分、还剩的钱仍可再认；只有「实收/实付登记
      // 自动生成、身上一条认领都没有」的流水才天生不该再挂单
      if (f.source && f.sourceId && !(f.claims && f.claims.length)) return;
      // v68：对账单导入生成的实收/实付流水写的是 src:'statement'（老数据没有 source/sourceId），
      // 上面那条排除条件正好落空 —— 每导一次对账单就凭空多几条「收付没挂单」，而认领会把
      // 已经冲销过的余额再冲一次。这里把两种字段名都排除掉。
      if (f.src === 'statement' || f.source === 'statement') return;
      /* v231：标了「预收/预付」的流水，钱已经挂在预收款项/预付账款上（认领剩下的那截仍是预收）——
         一人财务教程教「没有单的收款先挂预收」，照做之后待办、侧栏数字、关账体检还在一直催
         「没挂单」，等于教人无视提示。这类流水不再进待认领清单。 */
      if (prepaidTagOf(f)) return;
      var d = flowDirOf(f);
      if (dir && d !== dir) return;
      var c = flowClaims(f);
      if (c.left <= 0.005) return;
      out.push({
        id: f.id, date: f.date, title: f.title, party: String(f.party || ''),
        account: String(f.account || ''), dir: d,
        amount: round2(+f.amount || 0), claimed: c.sum, left: c.left
      });
    });
    out.sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; });
    return out;
  }

  // 给一笔流水找候选单据（不瞎猜：只有「流水里出现了对方名字」或「金额对得上」才给分）
  function claimTargets(fundId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    var dir = flowDirOf(f);
    var kind = dir === 'out' ? 'payable' : 'receivable';
    var amt = +f.amount || 0;
    var fc = flowClaims(f);
    var text = String(f.title || '') + ' ' + String(f.party || '');
    var hb = claimHabitOf(f.title);
    var list = [];
    records(kind).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
      if (open <= 0.005) return;
      var who = partyOf(r);
      var sc = 0, why = [];
      if (who && text.indexOf(who) >= 0) { sc += 500 + who.length; why.push('流水里出现了「' + who + '」'); }
      if (amt > 0.005 && Math.abs(open - amt) < 0.005) { sc += 300; why.push('未结金额和这笔流水一分不差'); }
      else if (amt > 0.005 && Math.abs(open - amt) <= amt * 0.01) { sc += 200; why.push('未结金额与流水相差不到 1%'); }
      if (String(r.date || '').slice(0, 7) === String(f.date || '').slice(0, 7)) { sc += 20; why.push('同一个月'); }
      // v48：上次把这类摘要认给了谁 —— 这是「你给过的证据」，权重高于金额巧合
      if (hb && hb.party && who && who === hb.party) { sc += 250; why.unshift('上次你把「' + hb.title + '」认给了「' + hb.party + '」'); }
      if (!sc) return;
      list.push({
        id: r.id, kind: kind, party: who, date: r.date, dueDate: String(r.dueDate || ''),
        amount: round2(+r.amount || 0), open: round2(open), score: sc, why: why,
        strong: sc >= 100
      });
    });
    list.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.date) < String(b.date) ? -1 : 1;
    });
    // 只有「名字对得上」或「金额对得上」才算强证据；剩下同月的只作参考，单独给
    var strong = [], weak = [];
    list.forEach(function (x) { if (x.strong) strong.push(x); else weak.push(x); });
    /* v102：收款流水也能认到「收入单」上 —— 零星收入常常是先有流水后有单（或者反过来），
       以前只认应收单，这类钱只能记成预收，收入永远挂不上去。 */
    var incStrong = [], incWeak = [];
    if (dir !== 'out') {
      records('income').forEach(function (r) {
        if (String(r.status || '') === '已作废') return;
        var got = round2(+r.actualIn || 0);
        var open2 = round2((+r.amount || 0) - got);
        if (open2 <= 0.005) return;
        var who2 = partyOf(r);
        var sc2 = 0, why2 = [];
        if (who2 && text.indexOf(who2) >= 0) { sc2 += 500 + who2.length; why2.push('流水里出现了「' + who2 + '」'); }
        if (amt > 0.005 && Math.abs(open2 - amt) < 0.005) { sc2 += 300; why2.push('还没收到的金额和这笔流水一分不差'); }
        else if (amt > 0.005 && Math.abs(open2 - amt) <= amt * 0.01) { sc2 += 200; why2.push('还差的钱与流水相差不到 1%'); }
        if (String(r.date || '').slice(0, 7) === String(f.date || '').slice(0, 7)) { sc2 += 20; why2.push('同一个月'); }
        if (hb && hb.party && who2 && who2 === hb.party) { sc2 += 250; why2.unshift('上次你把「' + hb.title + '」认给了「' + hb.party + '」'); }
        if (!sc2) return;
        var it2 = { id: r.id, kind: 'income', party: who2, date: r.date, amount: round2(+r.amount || 0),
          open: open2, score: sc2, why: why2, strong: sc2 >= 100 };
        (it2.strong ? incStrong : incWeak).push(it2);
      });
      var bySc = function (a, b) { if (b.score !== a.score) return b.score - a.score; return String(a.date) < String(b.date) ? -1 : 1; };
      incStrong.sort(bySc); incWeak.sort(bySc);
    }
    return {
      ok: true, flow: { id: f.id, date: f.date, title: f.title, amount: amt, dir: dir },
      kind: kind, left: fc.left, list: strong, weak: weak.slice(0, 8),
      income: { list: incStrong, weak: incWeak.slice(0, 8) }
    };
  }

  /* v48：认领习惯。
     目的：真实流水的摘要常常只有「经营回款」「服务回款」这种通用词，没有客户名 ——
     系统没有证据说这钱是谁给的。但你手工认过一次之后，这个对应关系就是证据：
     同一个写法，下次优先推荐同一家。
     注意：习惯只是「排序 + 提示」，不是「自动认定」。金额、月份仍然要对得上才放进预演。 */
  function habitKeyOf(title) {
    var t = String(title || '').replace(/[0-9０-９]/g, '').replace(/[\s　]+/g, '');
    t = t.replace(/[，、,。.:：;；\-—_/\\()（）\[\]【】]/g, '');
    return t.length >= 2 ? t : '';
  }
  function claimHabits() {
    var h = (db && db.claimHabits) || {};
    var out = [];
    Object.keys(h).forEach(function (k) {
      var v = h[k] || {};
      out.push({ key: k, title: v.title || k, party: v.party || '', kind: v.kind || '', count: +v.count || 1, at: v.at || '' });
    });
    out.sort(function (a, b) { return (b.count - a.count) || (a.title < b.title ? -1 : 1); });
    return out;
  }
  function claimHabitOf(title) {
    var k = habitKeyOf(title);
    if (!k || k.length < 2) return null;
    var h = (db && db.claimHabits) || {};
    var v = h[k];
    if (!v) return null;
    return { key: k, title: v.title || k, party: v.party || '', kind: v.kind || '', count: +v.count || 1, at: v.at || '' };
  }
  function forgetHabit(key) {
    if (!db || !db.claimHabits || !db.claimHabits[key]) return { ok: false, msg: '没有这条习惯' };
    var old = db.claimHabits[key];
    delete db.claimHabits[key];
    logAudit('habitForget', 'fund', null, { note: '删除认领习惯「' + (old.title || key) + '」→ ' + (old.party || '') });
    save(true);
    return { ok: true, key: key, title: old.title || key, party: old.party || '' };
  }
  /* v49：录入端的「把名字写进摘要」提示 —— 用已学到的习惯反哺录流水。
     只提示、不自动改：摘要里已经有这个客户名就不再提。 */
  function flowTitleSuggest(title) {
    var t0 = String(title || '');
    var h = claimHabitOf(title);
    if (!h || !h.party) {
      // 写法不完全一样，但摘要里已经写了某个认识的客户名 —— 这也算「写好了」，只是不提示补
      var hs = claimHabits();
      for (var i = 0; i < hs.length; i++) {
        var p = hs[i].party;
        if (p && p.length >= 2 && t0.indexOf(p) >= 0) {
          return { hit: true, party: p, key: hs[i].key, kind: hs[i].kind, count: hs[i].count, hasName: true, via: 'name', title: t0 };
        }
      }
      return { hit: false };
    }
    var t = String(title || '');
    return { hit: true, party: h.party, key: h.key, kind: h.kind, count: h.count, hasName: t.indexOf(h.party) >= 0, via: 'habit', title: t };
  }
  function flowTitleWithParty(title, party) {
    var t = String(title || '').replace(/\s+$/, '');
    var p = String(party || '').trim();
    if (!p) return t;
    if (t.indexOf(p) >= 0) return t;
    return (t ? t + ' ' : '') + p;
  }

  // 认领成功后记一条（不改金额、不影响历史；撤销认领也不会把这条忘掉）
  function learnHabit(f, rec) {
    if (!db) return null;
    var k = habitKeyOf(f && f.title);
    if (!k || k.length < 2) return null;
    var party = partyOf(rec) || '';
    if (!party) return null;
    if (!db.claimHabits) db.claimHabits = {};
    var kind = flowDirOf(f) === 'out' ? 'out' : 'in';
    var v = db.claimHabits[k];
    if (v && v.party === party) {
      v.count = (+v.count || 1) + 1;
      v.at = new Date().toISOString();
      v.title = String(f.title || '').slice(0, 40);
      return v;
    }
    db.claimHabits[k] = { party: party, kind: kind, count: 1, at: new Date().toISOString(), title: String(f.title || '').slice(0, 40) };
    return db.claimHabits[k];
  }

  // 认领的纯改动部分（不 pushUndo、不 save）—— 单笔和批量共用，避免两套口径
  /* v113：只把流水挂到单上，**不动单据余额**。
     为什么需要它：对账单导入 / 期初导入 / 手填已收已付的单，钱早就算进「已收/已付」了
     （openAmt、paid 都已经减过）。这时候再走 claimCore，它会再减一次 openAmt，
     等于同一笔钱算两遍 —— 补完流水「已收」反而虚高。所以补流水只补「关系」，
     余额一分不动。 */
  function attachFlow(f, kind, rec, take, st) {
    st = st || {};
    /* v185：claims 由单据链接派生（末尾 refreshClaimsOf 就地拉齐） */
    if (typeof settleAddRaw === 'function') {
      settleAddRaw(db, {
        flowId: f.id, kind: st.kind || 'normal', docType: kind === 'payable' ? 'pay' : 'recv',
        docId: rec.id, amount: take, bizParty: partyOf(rec),
        settleParty: st.settleParty || partyOf(rec), date: String(f.date || ''), note: st.note || '补流水'
      });
    }
    if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
    /* v183 Step1：openAmt 由链接派生 —— 补流水本来补的就是「手填的已收/已付」，
       在 v183 里它是一条 adj 差额链接。先把 adj 兑掉再挂流水链接，不能叠加，
       否则 openAmt 被扣两遍（v113 测试：amount 9000/openAmt 4000 → 补 5000 后还应该是 4000）。 */
    var adjSwap = 0, leftAdj = round2(take);
    for (var si = rec.settledBy.length - 1; si >= 0 && leftAdj > 0.005; si--) {
      var se = rec.settledBy[si];
      if (!se || !se.adj) continue;
      var sa = round2(+se.amt || 0);
      if (sa <= leftAdj + 0.005) { leftAdj = round2(leftAdj - sa); adjSwap = round2(adjSwap + sa); rec.settledBy.splice(si, 1); }
      else { se.amt = round2(sa - leftAdj); adjSwap = round2(adjSwap + leftAdj); leftAdj = 0; }
    }
    var sbEntry = { fund: f.id, at: String(f.date || '').slice(0, 7), amt: take, date: f.date, backfill: 1 };
    if (adjSwap > 0.005) sbEntry.adjSwap = adjSwap;
    rec.settledBy.push(sbEntry);
    if (typeof openAmtOf === 'function') rec.openAmt = openAmtOf(rec);
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    return rec.status;
  }

  function claimCore(f, kind, rec, take, st) {
    st = st || {};
    var status0 = rec.status;
    var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
    /* v185：claims 由单据链接派生，不再手写 */
    /* v100：claims 只是镜子，真正的主表是 db.settles —— 老路径（单笔认领、批量认领）也要落一条，
       否则主表会和镜子对不上，勾稽第 27 项立刻报差异。settle() 自己写的时候传 noSettle。 */
    if (!st.noSettle && typeof settleAddRaw === 'function') {
      settleAddRaw(db, {
        flowId: f.id, kind: st.kind || 'normal', docType: kind === 'payable' ? 'pay' : 'recv',
        docId: rec.id, amount: take, bizParty: partyOf(rec),
        settleParty: st.settleParty || partyOf(rec), date: String(f.date || ''), note: st.note || ''
      });
    }
    /* v189：认领/核销时不再抹掉「预收/预付」标记 —— 标记是事实，计不计入由 prepaidBook 的
       「flowClaims(f).sum === 0」派生。以前在认领时把标记清掉，撤销认领/撤销核销后标签就永远
       回不来了（预收/预付从报表上消失）。标记留着，挂单期间自动不计入，撤了又计回来。 */
    if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
    rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: take, date: f.date });
    rec.openAmt = round2(open - take);
    if (rec.openAmt <= 0.005) {
      rec.openAmt = 0;
      if (rec.status !== '已作废') rec.status = '已完成';
    }
    /* v107：paid 是「已付总额」，不能把「手填的已付」和「流水认领」相加 ——
       先手填 paid=2000、再认领 2000，会让它变 4000，清单永远报 2000 没走流水。
       改成：至少取「手填的部分」，至少取「流水认领额」，再封顶在单据金额。 */
    if (kind === 'payable') {
      var sbSum = 0;
      rec.settledBy.forEach(function (x) { if (x.fund) sbSum += (+x.amt || 0); });
      rec.paid = round2(Math.min(+rec.amount || 0, Math.max(+rec.paid || 0, sbSum)));
    }
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    return status0;
  }

  function claimFlow(fundId, docKind, docId, amount) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废，不能认领' };
    // v68：对账单导入时已经按「本期已收/已付」冲过往来，这笔流水不能再认一次，否则余额被冲两遍
    if (f.src === 'statement' || f.source === 'statement') {
      return { ok: false, msg: '这笔流水来自对账单导入，已经冲过往来，不用再认领' };
    }
    var dir = flowDirOf(f);
    var kind = dir === 'out' ? 'payable' : 'receivable';
    if (docKind && docKind !== kind) {
      return { ok: false, msg: dir === 'out' ? '付款流水只能认到应付单' : '收款流水只能认到应收单' };
    }
    var rec = recOf(kind, docId);
    if (!rec) return { ok: false, msg: '找不到这张单据' };
    if (String(rec.status || '') === '已作废') return { ok: false, msg: '这张单据已作废' };
    if (!guardClosed(kind, rec.date, '认领')) {
      return { ok: false, msg: String(rec.date || '').slice(0, 7) + ' 已关账，先解锁再认领' };
    }
    var fc = flowClaims(f);
    var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
    var take = (amount == null) ? Math.min(fc.left, open) : Math.min(+amount || 0, fc.left, open);
    take = round2(take);
    if (!(take > 0.005)) {
      return { ok: false, msg: (fc.left <= 0.005) ? '这笔流水已经认领完了' : '这张单已经结清了' };
    }
    // status0 一定要记：演示/老数据的应收单本来就写着「已完成」，撤销时不能一律改回「处理中」
    var paid0 = (kind === 'payable') ? round2(+rec.paid || 0) : null;
    var status0 = claimCore(f, kind, rec, take);

    // 认领跨两张记录（流水 + 单据），用 update 型撤销只能退回一边，必须自己记一条双向的
    pushUndo({ type: 'claim', mod: kind, docId: rec.id, fundId: f.id, take: take, status0: status0, paid0: paid0,
      label: '认领流水 ' + money(take) + ' → ' + (partyOf(rec) || rec.id) });
    learnHabit(f, rec);   // v48：记住「这类摘要 → 这家」，下次优先推荐
    logAudit('claim', kind, rec, { note: '流水 ' + f.id + '（' + (f.title || '') + '）认领 ' + money(take) });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: take, left: flowClaims(f).left, mod: kind, id: rec.id };
  }

  /* v102：把一笔收款流水认成「某张收入单的实收」。
     只做一件事：把流水挂到收入单（source=income, sourceId），并把这张单的 actualIn 加到
     等于这笔钱 —— 这样「收入单写的实收」「资金台账里的流水」「现金流量表」三处是同一笔钱，
     不会各算各的。撤销时反向退回，流水恢复成自由流水。 */
  function claimIncome(fundId, docId, amount) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废，不能认领' };
    if (f.src === 'statement' || f.source === 'statement') return { ok: false, msg: '这笔流水来自对账单导入，已经冲过往来，不用再认领' };
    if (flowDirOf(f) === 'out') return { ok: false, msg: '这笔是付款流水，不能认成收入单' };
    var rec = recOf('income', docId);
    if (!rec) return { ok: false, msg: '找不到这张收入单' };
    if (String(rec.status || '') === '已作废') return { ok: false, msg: '这张收入单已作废' };
    if (!guardClosed('income', rec.date, '认领')) return { ok: false, msg: String(rec.date || '').slice(0, 7) + ' 已关账，先解锁再认领' };
    var fc = flowClaims(f);
    var got = round2(+rec.actualIn || 0);
    var open = round2((+rec.amount || 0) - got);
    var take = (amount == null) ? Math.min(fc.left, open) : Math.min(+amount || 0, fc.left, open);
    take = round2(take);
    if (!(take > 0.005)) {
      return { ok: false, msg: (fc.left <= 0.005) ? '这笔流水已经认领完了' : '这张收入单已经收满了' };
    }
    var prevSource = f.source || '', prevSourceId = f.sourceId || null;
    f.source = 'income';
    f.sourceId = rec.id;
    // v187：实收由「挂单流水」派生 —— 流水挂上 sourceId，实收自己加（不再手写 rec.actualIn）
    rec.actualLocked = 1;
    if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
    rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: take, date: f.date });
    /* v190：income 认领也进 claims（flowClaims.left / 实收派生都读它） */
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    if (typeof refreshActualOf === 'function') refreshActualOf('income', rec);
    pushUndo({ type: 'claimIncome', mod: 'income', docId: rec.id, fundId: f.id, take: take,
      prevSource: prevSource, prevSourceId: prevSourceId,
      label: '把流水认成收入单实收 ' + money(take) + ' → ' + (partyOf(rec) || rec.id) });
    logAudit('claim', 'income', rec, { note: '流水 ' + f.id + '（' + (f.title || '') + '）认成收入单实收 ' + money(take) });
    learnHabit(f, rec);
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: take, left: flowClaims(f).left, mod: 'income', id: rec.id };
  }

  // 批量认领的「预演」：只挑有硬证据的，宁可少认也不瞎猜
  function claimPlan(month, opt) {
    opt = opt || {};
    var flows = unclaimedFlows(month, opt.dir || '');
    var items = [], skipped = [];
    flows.forEach(function (fl) {
      var t = claimTargets(fl.id);
      /* v103：应收应付单一条都没对上时，再看是不是「零星收入的实收」——以前这种流水一律被跳过 */
      var pool = (t.ok && t.list.length) ? t.list : ((t.ok && t.income && t.income.list.length) ? t.income.list : null);
      var poolKind = (t.ok && t.list.length) ? t.kind : 'income';
      if (!pool || !pool.length) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount, why: '找不到对得上的单据' });
        return;
      }
      var best = pool[0];
      var whyTxt = (best.why || []).join('；');
      var nameHit = whyTxt.indexOf('流水里出现了') >= 0;
      var habitHit = whyTxt.indexOf('上次你把') >= 0;
      var exact = whyTxt.indexOf('一分不差') >= 0;
      var near = whyTxt.indexOf('相差不到') >= 0;
      var sameMonth = whyTxt.indexOf('同一个月') >= 0;
      var conf = ((nameHit || habitHit) && (exact || near)) ? 'high'
        : (exact || (habitHit && sameMonth)) ? 'mid' : '';
      if (!conf) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount,
          why: habitHit ? '按上次的认法对上了，但金额差得多，自己核一下' : '只有同月，名字和金额都对不上' });
        return;
      }
      // 同一分数有多个候选时说明证据不够排他，交给人挑
      var same = pool.filter(function (x) { return x.score === best.score; }).length;
      if (same > 1) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount, why: '有 ' + same + ' 张单一样可疑，自己挑' });
        return;
      }
      var take = round2(Math.min(t.left, best.open));
      if (!(take > 0.005)) return;
      items.push({
        fundId: fl.id, date: fl.date, title: fl.title, amount: round2(+fl.amount || 0), left: round2(t.left),
        docKind: poolKind, docId: best.id, docParty: best.party || '', docDate: best.date, docOpen: best.open,
        take: take, why: best.why || [], conf: conf, habit: habitHit
      });
    });
    var total = 0;
    items.forEach(function (x) { total += x.take; });
    return {
      month: month, items: items, count: items.length, total: round2(total),
      high: items.filter(function (x) { return x.conf === 'high'; }).length,
      skipped: skipped, skipCount: skipped.length
    };
  }

  // 批量执行（一次撤销能把整批退回去）
  function claimApplyMany(items, opt) {
    opt = opt || {};
    if (!Array.isArray(items) || !items.length) return { ok: false, msg: '没有要认领的流水', done: [] };
    var done = [], failed = [], months = {};
    items.forEach(function (it) {
      var f = recOf('fund', it.fundId);
      if (!f) { failed.push({ fundId: it.fundId, msg: '找不到这笔流水' }); return; }
      if (String(f.status || '') === '已作废') { failed.push({ fundId: it.fundId, msg: '流水已作废' }); return; }
      var kind = (it.docKind === 'income') ? 'income' : (flowDirOf(f) === 'out' ? 'payable' : 'receivable');
      var rec = recOf(kind, it.docId);
      if (!rec) { failed.push({ fundId: it.fundId, msg: '找不到单据' }); return; }
      if (String(rec.status || '') === '已作废') { failed.push({ fundId: it.fundId, msg: '单据已作废' }); return; }
      if (!guardClosed(kind, rec.date, '认领')) { failed.push({ fundId: it.fundId, msg: String(rec.date || '').slice(0, 7) + ' 已关账' }); return; }
      var fc = flowClaims(f);
      /* v103：收入单的「还没收到」= 单金额 − 实收，不是 openAmt */
      var open = kind === 'income'
        ? round2((+rec.amount || 0) - (+rec.actualIn || 0))
        : (rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0));
      var take = round2(Math.min((+it.take || fc.left), fc.left, open));
      if (!(take > 0.005)) { failed.push({ fundId: it.fundId, msg: '已经认领完 / 单据已结清' }); return; }
      var status0 = null, prevSource = '', prevSourceId = null;
      var paid0b = (kind === 'payable') ? round2(+rec.paid || 0) : null;
      if (kind === 'income') {
        /* 与 claimIncome 同一套动作，但不单独落撤销 —— 整批由 claimBatch 一起退 */
        prevSource = f.source || ''; prevSourceId = f.sourceId || null;
        f.source = 'income'; f.sourceId = rec.id;
        /* v187：实收由挂单流水派生（见 claimIncome） */
        rec.actualLocked = 1;
        if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
        rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: take, date: f.date });
        if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
        if (typeof refreshActualOf === 'function') refreshActualOf('income', rec);
      } else {
        status0 = claimCore(f, kind, rec, take);
      }
      learnHabit(f, rec);
      months[String(rec.date || '').slice(0, 7)] = 1;
      done.push({ fundId: f.id, mod: kind, docId: rec.id, take: take, status0: status0, paid0: paid0b,
        prevSource: prevSource, prevSourceId: prevSourceId, party: partyOf(rec) || '' });
    });
    if (done.length) {
      var total = 0;
      done.forEach(function (x) { total += x.take; });
      pushUndo({ type: 'claimBatch', list: done, label: '批量认领 ' + done.length + ' 笔 ' + money(round2(total)) });
      logAudit('claimBatch', 'fund', null, { note: '批量认领 ' + done.length + ' 笔，合计 ' + money(round2(total)) });
      rebuildMonths();
      rebuildRecvPaySeries();
      Object.keys(months).forEach(function (m) { syncCollected(m); });
      save(true);
    }
    var sum = 0;
    done.forEach(function (x) { sum += x.take; });
    return { ok: done.length > 0, done: done, count: done.length, total: round2(sum), failed: failed };
  }

  /* ---------- v113：单清了钱没动 —— 一键补流水 ----------
     体检（v112）和「钱在哪」（v106/v109）都会列出「这张单在账上已经结清，可现金没动」。
     修法只有两条：补一笔流水，或者把已收/已付改回去。第一条以前要人一笔笔手录再一笔笔认领，
     20 张单就是 40 步。这里做成一次：按单的未进账额生成流水，并当场认领回去。

     默认日期 = 单据日期。对账单导入的单本来就没记收款日，填月末会把现金曲线画歪；
     单据日期至少落在业务发生那天，界面上还能改。
     整批只记一条撤销，撤一次全退（流水删掉、单据退回原状）。 */
  function backfillPreview(month) {
    var m = month || latestMonth();
    var rows = [];
    function push(list, mod, dir) {
      (list || []).forEach(function (x) {
        rows.push({ mod: mod, docId: x.id, party: x.customer || x.supplier || '', title: x.title || '',
          date: x.date || '', amount: round2(x.unbanked), dir: dir, outDate: x.date || m + '-01' });
      });
    }
    push(recvNoFlow(m).list, 'receivable', 'in');
    push(paidNoFlow(m).list, 'payable', 'out');
    rows.sort(function (a, b) { return b.amount - a.amount; });
    var total = 0;
    rows.forEach(function (x) { total = round2(total + x.amount); });
    return { month: m, label: m ? mLabel(m) : '', rows: rows, count: rows.length, total: round2(total) };
  }

  function backfillApply(items, opt) {
    opt = opt || {};
    if (!Array.isArray(items) || !items.length) return { ok: false, msg: '没有要补的单', done: [] };
    var done = [], failed = [], funds = [];
    items.forEach(function (it) {
      var mod = (it.mod === 'payable') ? 'payable' : 'receivable';
      var rec = recOf(mod, it.docId);
      if (!rec) { failed.push({ docId: it.docId, msg: '找不到这张单' }); return; }
      if (String(rec.status || '') === '已作废') { failed.push({ docId: it.docId, msg: '单据已作废' }); return; }
      var day = String(it.date || it.outDate || rec.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { failed.push({ docId: it.docId, msg: '日期没填对' }); return; }
      if (!guardClosed(mod, day, '补流水')) { failed.push({ docId: it.docId, msg: day.slice(0, 7) + ' 已关账' }); return; }
      var un = round2(+it.amount || 0);
      if (!(un > 0.005)) { failed.push({ docId: it.docId, msg: '这张单已经没有未进账的钱' }); return; }
      var f = addRecord('fund', {
        date: day,
        direction: (mod === 'receivable') ? '流入' : '流出',
        title: (mod === 'receivable' ? '补记收款：' : '补记付款：') + String(rec.title || partyOf(rec) || ''),
        party: partyOf(rec) || '',
        amount: un,
        status: '已完成',
        note: 'v113 补流水（单据 ' + rec.id + '）'
      }, { batch: true });
      if (!f) { failed.push({ docId: it.docId, msg: '流水没建成（可能月份已关账）' }); return; }
      var fc = flowClaims(f);
      var take = round2(Math.min(un, fc.left));
      if (!(take > 0.005)) { db.records.fund = db.records.fund.filter(function (x) { return x.id !== f.id; });
        failed.push({ docId: it.docId, msg: '流水建好了但没额可认' }); return; }
      /* 只挂关系、不动余额：这张单的「已收/已付」在导入时就记过了 */
      var status0 = attachFlow(f, mod, rec, take);
      funds.push(f.id);
      done.push({ fundId: f.id, mod: mod, docId: rec.id, take: take, status0: status0,
        paid0: null, attach: 1, party: partyOf(rec) || '' });
    });
    if (done.length) {
      var total = 0;
      done.forEach(function (x) { total += x.take; });
      pushUndo({ type: 'backfill', list: done, funds: funds,
        label: '补流水 ' + done.length + ' 笔 ' + money(round2(total)) });
      logAudit('backfill', 'fund', null, { note: '补流水 ' + done.length + ' 笔，合计 ' + money(round2(total)) });
      rebuildMonths();
      rebuildRecvPaySeries();
      save(true);
    }
    var sum = 0;
    done.forEach(function (x) { sum += x.take; });
    return { ok: done.length > 0, done: done, funds: funds, count: done.length, total: round2(sum), failed: failed };
  }

  function unclaimFlow(fundId, docKind, docId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    var kind = docKind || 'receivable';
    var rec = recOf(kind, docId);
    if (!rec) return { ok: false, msg: '找不到这张单据' };
    var claims = Array.isArray(f.claims) ? f.claims : [];
    var idx = -1;
    for (var i = claims.length - 1; i >= 0; i--) {
      if (claims[i].id === docId) { idx = i; break; }
    }
    if (idx < 0) return { ok: false, msg: '这笔流水没有认领过这张单' };
    var c = claims[idx];
    var status0 = rec.status;
    var amt = +c.amount || 0;
    if (kind === 'income') {
      /* v190：收入单的认领没有 openAmt/paid/status 可退 —— 只摘 settledBy 链接 + 重建 claims/实收 */
      var ilock0 = rec.actualLocked || '';
      var iprevSource = f.source || '', iprevSourceId = f.sourceId || null;
      var isb0 = Array.isArray(rec.settledBy) ? rec.settledBy : [];
      var iat0 = String(f.date || '').slice(0, 7);
      for (var iq = isb0.length - 1; iq >= 0; iq--) {
        if (String(isb0[iq].fund) === String(f.id) && Math.abs((+isb0[iq].amt || 0) - amt) < 0.005) { iat0 = isb0[iq].at || iat0; isb0.splice(iq, 1); break; }
      }
      rec.settledBy = isb0;
      if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
      /* 摘掉后若这笔流水还认着别的收入单，sourceId 指向剩下那条；都没了才清掉 */
      var irest = (Array.isArray(f.claims) ? f.claims : []).filter(function (x) { return x && x.kind === 'income'; }).pop();
      if (irest) { f.source = 'income'; f.sourceId = irest.id; }
      else if (f.source === 'income' && String(f.sourceId) === String(rec.id)) { f.source = ''; f.sourceId = null; }
      if (typeof refreshActualOf === 'function') refreshActualOf('income', rec);
      if (!(rec.actualIn > 0.005)) rec.actualLocked = '';
      pushUndo({ type: 'unclaim', mod: 'income', docId: rec.id, fundId: f.id, take: amt, at: iat0,
        prevSource: iprevSource, prevSourceId: iprevSourceId, lock0: ilock0, label: '撤销认领 ' + money(amt) });
      logAudit('unclaim', kind, rec, { note: '撤销流水 ' + f.id + ' 的认领 ' + money(amt) });
      rebuildMonths();
      rebuildRecvPaySeries();
      syncCollected(String(rec.date || '').slice(0, 7));
      save(true);
      return { ok: true, take: amt };
    }
    var sb = Array.isArray(rec.settledBy) ? rec.settledBy : [];
    /* v189：撤销时记下被摘掉那条链接的月份 —— 撤销「撤销认领」要按原月份还原，
       不能拿「现在」的月份补进去（跨月补错月，月报/账龄全跟着错） */
    var at0 = String(f.date || '').slice(0, 7);
    for (var j = sb.length - 1; j >= 0; j--) {
      if (sb[j].fund === f.id && Math.abs((+sb[j].amt || 0) - amt) < 0.005) { at0 = sb[j].at || at0; sb.splice(j, 1); break; }
    }
    rec.settledBy = sb;
    rec.openAmt = round2((rec.openAmt == null ? 0 : +rec.openAmt || 0) + amt);
    if (rec.openAmt > 0.005 && rec.status === '已完成') rec.status = '处理中';
    if (kind === 'payable') rec.paid = round2(Math.max(0, (+rec.paid || 0) - amt));
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    /* v100：撤销认领同样要在主表留痕（金额取反 + undoOf），不物理删 */
    if (typeof settleAliveOf === 'function') {
      var alive = settleAliveOf().filter(function (x) {
        return String(x.flowId) === String(f.id) && String(x.docId) === String(rec.id) && Math.abs((+x.amount || 0) - amt) < 0.005;
      }).pop();
      if (alive) {
        settleAddRaw(db, {
          flowId: alive.flowId, kind: alive.kind, docType: alive.docType, docId: alive.docId,
          amount: -amt, bizParty: alive.bizParty, settleParty: alive.settleParty,
          date: new Date().toISOString().slice(0, 10), note: '撤销认领 ' + alive.id, undoOf: alive.id
        });
      }
    }

    pushUndo({ type: 'unclaim', mod: kind, docId: rec.id, fundId: f.id, take: amt, status0: status0, at: at0,
      label: '撤销认领 ' + money(amt) });
    logAudit('unclaim', kind, rec, { note: '撤销流水 ' + f.id + ' 的认领 ' + money(amt) });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: amt };
  }

  /* v179（模拟数据随机体检三轮查漏）：把一笔流水身上挂的「影响」全部退回去。
     为什么要有这个：删掉/作废一笔资金流水以前只从资金台账里拿走（deleteRecord 里没有
     'fund' 分支），可它身上挂过的东西没人动 ——
       · claims + 单据 settledBy / openAmt / paid 还当它存在 → 核销主表、实收↔流水、
         应验收款认领额全部对不上（reconcile 15 / 27 / 28 / 29 当场报差）；
       · sourceId 指向收入/支出单时，单据的实收/实付（actualIn / actualOut）还挂着这笔钱。
     作废（status='已作废'）同理：既然资金余额、现金流量表都不认它，它挂的认领和实收
     也不能还留着（不然「钱没到账、单却显示收齐了」）。
     返回一份快照，撤销作废 / 撤销删除时可用 restoreFundRefs 原样放回去。 */
  function releaseFundRefs(f, opt) {
    opt = opt || {};
    if (!f) return null;
    var backup = {
      id: f.id, claims: [], source: f.source || '', sourceId: f.sourceId || null,
      amount: round2(+f.amount || 0), sourceDoc: null
    };
    var claims = Array.isArray(f.claims) ? f.claims.slice() : [];
    claims.forEach(function (c) {
      var kind = c.kind, did = c.id, amt = round2(+c.amount || 0);
      if (!kind || !did || !(amt > 0.005)) return;
      var rec = recOf(kind, did);
      if (rec) {
        /* v179 四轮（模拟体检 seed 8933 第 36 步）：单据已作废也不能不清它的 settledBy ——
           第 15 项是全库合计、不跳过作废单据；流水这侧 claims 清了、作废单那侧还挂着
           50,000，立刻报假差。作废单只摘镜子，不动 openAmt/paid/status。 */
        var _docVoided = String(rec.status || '') === '已作废';
        var _isIncome190 = kind === 'income';
        backup.claims.push({ kind: kind, id: did, amount: amt, at: c.at || '',
          docPrev: _docVoided ? { voided: true }
            : (_isIncome190 ? { income: true, lock0: rec.actualLocked || '' }
              : { openAmt: rec.openAmt, paid: rec.paid, status: rec.status }) });
        var sb = Array.isArray(rec.settledBy) ? rec.settledBy : [];
        for (var j = sb.length - 1; j >= 0; j--) {
          if (String(sb[j].fund) === String(f.id) && Math.abs((+sb[j].amt || 0) - amt) < 0.005) { sb.splice(j, 1); break; }
        }
        rec.settledBy = sb;
        if (!_docVoided && !_isIncome190) {
          rec.openAmt = round2((rec.openAmt == null ? 0 : +rec.openAmt || 0) + amt);
          if (kind === 'payable') rec.paid = round2(Math.max(0, (+rec.paid || 0) - amt));
          if (rec.openAmt > 0.005 && rec.status === '已完成') rec.status = '处理中';
        }
        if (_isIncome190) {
          if (typeof refreshActualOf === 'function') { try { refreshActualOf('income', rec); } catch (e2i) { } }
        }
        if (!_isIncome190 && typeof settleAliveOf === 'function' && typeof settleAddRaw === 'function') {
          var alive = settleAliveOf().filter(function (x) {
            return String(x.flowId) === String(f.id) && String(x.docId) === String(rec.id) &&
              Math.abs((+x.amount || 0) - amt) < 0.005;
          }).pop();
          if (alive) {
            settleAddRaw(db, {
              flowId: alive.flowId, kind: alive.kind, docType: alive.docType, docId: alive.docId,
              amount: -amt, bizParty: alive.bizParty, settleParty: alive.settleParty,
              date: new Date().toISOString().slice(0, 10), note: '流水删除/作废，冲回认领 ' + alive.id, undoOf: alive.id
            });
          }
        }
      } else {
        backup.claims.push({ kind: kind, id: did, amount: amt, at: c.at || '', docPrev: null });
      }
    });
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    /* 自动生成的实收/实付流水：单据的实收/实付跟着减 */
    if (f.source && f.sourceId && (f.source === 'income' || f.source === 'expense')) {
      var sd = recOf(f.source, f.sourceId);
      if (sd) {
        var fld = f.source === 'income' ? 'actualIn' : 'actualOut';
        backup.sourceDoc = { kind: f.source, id: sd.id, field: fld,
          beforeVal: round2(+sd[fld] || 0), beforeLock: sd.actualLocked, id0: sd[fld] };
        var sb2 = Array.isArray(sd.settledBy) ? sd.settledBy : [];
        for (var k2 = sb2.length - 1; k2 >= 0; k2--) {
          if (String(sb2[k2].fund) === String(f.id)) { sb2.splice(k2, 1); break; }
        }
        sd.settledBy = sb2;
        sd.actualLocked = '';
      }
      var _sk187 = f.source;
      delete f.source; delete f.sourceId;
      /* v187：流水不再挂单（source/sourceId 摘了）→ 实收/实付由派生自动回落 */
      if (sd && typeof refreshActualOf === 'function') { try { refreshActualOf(_sk187, sd); } catch (e2) { } }
    }
    /* v179：claims 一退，应收/应付余额序列必须立刻重算 —— 原先只有 syncSeriesFor('payable')
       才重建它，作废/删除一笔挂过认领的流水时 k==='fund' 只重算资金序列，账面余额还停在
       「钱已付、单已结清」的旧值上，勾稽第 2 项（应付余额 ↔ 未结清应付单）当场差 4.5 万。 */
    try { if (typeof rebuildRecvPaySeries === 'function') rebuildRecvPaySeries(); } catch (e) { }
    return backup;
  }
  /* 撤销「作废」时把 releaseFundRefs 快照按原样挂回去（删流水的撤销交给撤销栈整体回退） */
  function restoreFundRefs(f, backup) {
    if (!f || !backup) return false;
    (backup.claims || []).forEach(function (c) {
      var rec = recOf(c.kind, c.id);
      /* v181：单已经删了就别把认领塞回去 —— 认领回得来、settledBy 回不来，勾稽 15 必差 */
      if (!rec) return;
      var amt = round2(+c.amount || 0);
      var voided181 = !!(c.docPrev && c.docPrev.voided);
      if (c.docPrev && c.docPrev.income) {
        /* v190：收入单认领回挂 —— 没有 openAmt 可退，按「收入单还差多少没收」封顶 */
        var iopen = round2((+rec.amount || 0) - (+rec.actualIn || 0));
        amt = round2(Math.min(amt, Math.max(0, iopen)));
        if (!(amt > 0.005)) return;
        if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
        rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: amt, date: f.date });
        if (typeof refreshActualOf === 'function') { try { refreshActualOf('income', rec); } catch (e2r) { } }
        return;
      }
      if (!voided181) {
        /* v181：流水作废期间这张单可能已经被别的钱收完、或者改过金额 —— 恢复时不能拿旧快照
           把 openAmt 硬写回去，只能按「现在还剩多少未结」封顶挂回，没余额就不挂
           （模拟体检 seed 8474 第 107 步：settledBy 合计 11 万、单据只有 6 万，勾稽 27 报差）。 */
        var open181 = rec.openAmt == null ? round2(Math.abs(+rec.amount || 0)) : round2(+rec.openAmt || 0);
        amt = round2(Math.min(amt, Math.max(0, open181)));
        if (!(amt > 0.005)) return;
      }
      if (c.docPrev) {
        if (!voided181) {
          rec.openAmt = round2(Math.max(0, (rec.openAmt == null ? Math.abs(+rec.amount || 0) : +rec.openAmt || 0) - amt));
          if (rec.openAmt <= 0.005) { rec.openAmt = 0; rec.status = '已完成'; }
          else if (rec.status === '已完成') rec.status = '处理中';
        }
        if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
        rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: amt, date: f.date });
        if (c.kind === 'payable') {
          var sbSum181 = 0;
          rec.settledBy.forEach(function (x) { if (x.fund) sbSum181 += (+x.amt || 0); });
          rec.paid = round2(Math.min(+rec.amount || 0, Math.max(+rec.paid || 0, sbSum181)));
        }
        if (typeof settleAddRaw === 'function') {
          settleAddRaw(db, { flowId: f.id, kind: 'normal',
            docType: c.kind === 'payable' ? 'pay' : 'recv', docId: rec.id, amount: amt,
            bizParty: partyOf(rec), settleParty: partyOf(rec),
            date: String(f.date || ''), note: '撤销作废，重新认领' });
        }
      }
    });
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    if (backup.source && backup.sourceId) {
      /* v181：来源单在流水作废期间被删了就别挂回去 —— 挂回去就是「流水指向已删除的单据」，
         勾稽 22 当场报差（模拟体检 seed 39718 第 61 步：撤销作废流水，来源收入单已删）。 */
      if (recOf(backup.source, backup.sourceId)) {
        f.source = backup.source; f.sourceId = backup.sourceId;
        /* v187：链接挂回 → 实收/实付由派生自己回来（beforeVal 不再手抄） */
        if (typeof refreshActualOf === 'function') { try { refreshActualOf(backup.source, recOf(backup.source, backup.sourceId)); } catch (e3) { } }
      }
    }
    if (backup.sourceDoc) {
      var sd = recOf(backup.sourceDoc.kind, backup.sourceDoc.id);
      if (sd) {
        if (backup.sourceDoc.beforeLock) sd.actualLocked = backup.sourceDoc.beforeLock;
      }
    }
    try { if (typeof rebuildRecvPaySeries === 'function') rebuildRecvPaySeries(); } catch (e) { }
    return true;
  }
  /* v179：改小单据金额时（如应收 8 万已收齐改成 1.6 万），多出来的已冲销部分必须
     从「流水 claims + 单据 settledBy + 核销主表」三处一起退回，否则 27 项立刻报
     「流水认领额对不上」，核销差额还留在账上。keep = 改完后允许保留的已冲销总额。 */
  function trimDocClaims(kind, rec, keep) {
    if (!rec) return 0;
    var sb = Array.isArray(rec.settledBy) ? rec.settledBy : [];
    var origSb = sb.slice();
    var total = 0;
    sb.forEach(function (x) { total += (+x.amt || 0); });
    var excess = round2(total - Math.max(0, keep || 0));
    if (!(excess > 0.005)) return 0;
    var done = 0;
    for (var i = sb.length - 1; i >= 0 && excess > 0.005; i--) {
      var x = sb[i], amt = round2(+x.amt || 0);
      if (!(amt > 0.005)) continue;
      var cut = round2(Math.min(amt, excess));
      if (x.fund) {
        /* v185：claims 由链接派生，不再这里改；函数末尾统一 refreshClaimsOf 涉及的流水 */
        if (typeof settleAliveOf === 'function') {
          /* v179 四轮：冲减主表认领额时只能改「活着」的记录本身（改小 / 清零作废）。
             写一条 undoOf 的负数记录是错的：settleAlive 会把原记录判死、又把负数行排除，
             净额直接变 0 —— 第 27 项「流水认领额 ↔ 核销记录」立刻报差（seed 8952 fund-71）。 */
          var _left = cut;
          var _als = settleAliveOf().filter(function (s) {
            return String(s.flowId) === String(x.fund) && String(s.docId) === String(rec.id);
          });
          for (var _q = _als.length - 1; _q >= 0 && _left > 0.005; _q--) {
            var _s = _als[_q], _sa = round2(+_s.amount || 0);
            var _c = round2(Math.min(_sa, _left));
            if (_sa - _c <= 0.005) { _s.voidAt = new Date().toISOString(); _s.amount = 0; }
            else _s.amount = round2(_sa - _c);
            _left = round2(_left - _c);
          }
        }
      }
      /* v186：收款单 applied/settled 由链接派生 —— 这里把 settledBy 摘掉/改小，镜像在
         refreshAppliedMirrors（dropIndex）时自动一致，不再手改收款单 */
      if (Math.abs(cut - amt) < 0.005) sb.splice(i, 1);
      else x.amt = round2(amt - cut);
      if (kind === 'payable') rec.paid = round2(Math.max(0, (+rec.paid || 0) - cut));
      excess = round2(excess - cut);
      done += cut;
    }
    rec.settledBy = sb;
    if (typeof refreshClaimsOf === 'function') {
      var _fseen = {};
      origSb.forEach(function (x) {
        if (x && x.fund && !_fseen[x.fund]) { _fseen[x.fund] = 1; var _f = recOf('fund', x.fund); if (_f) refreshClaimsOf(_f); }
      });
    }
    return round2(done);
  }

  /* v274：流水金额被改小到低于已认领额时，多出来的那截认领必须退回 —— 对称于上面的
     trimDocClaims（那张是「单据改小」）。不退会让 f.claims 合计 > f.amount：
       ① 09f 预付/预收分录用 preRest = 流水额 − 认领额，认领>金额时 preRest 变负被静默丢弃，
          借方只剩 1001（改后金额）、贷方却是认领对象全额 → 凭证不平（模拟体检 seed 66181274 第 27 步）；
       ② 凭证口径现金（借 1001）始终等于改后金额，而单式 balanceOf 也扣成改后金额，
          两处对不上，期末现金 ≠ 资金台账余额。
     从「最后一条认领」往前裁，与 trimDocClaims 同一方向：动的是单据 settledBy 里的链接
     （claims 由 refreshClaimsOf 派生回去），并同步主表核销记录、单据 openAmt / paid / status。 */
  function trimFundClaims(f, keep) {
    if (!f) return 0;
    var d = (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return 0;
    /* 收集挂在本流水上的所有单据链接（receivable / payable / income 的 settledBy[].fund）*/
    var links = [];
    ['receivable', 'payable', 'income'].forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        if (!r || !Array.isArray(r.settledBy)) return;
        r.settledBy.forEach(function (x, idx) {
          if (x && String(x.fund || '') === String(f.id)) links.push({ kind: k, rec: r, idx: idx, x: x, amt: round2(+x.amt || 0) });
        });
      });
    });
    var total = 0;
    links.forEach(function (L) { total += L.amt; });
    var excess = round2(total - Math.max(0, keep || 0));
    if (!(excess > 0.005)) return 0;
    var done = 0;
    var touched = {};
    /* 从后往前裁：先摘最近挂上去的那几笔 */
    for (var i = links.length - 1; i >= 0 && excess > 0.005; i--) {
      var L = links[i], amt = L.amt;
      if (!(amt > 0.005)) continue;
      var cut = round2(Math.min(amt, excess));
      /* 主表核销记录：只改「活着」的那条本身（改小 / 清零作废），不能写负数行 */
      if (typeof settleAliveOf === 'function') {
        var _left = cut;
        var _als = settleAliveOf().filter(function (s) {
          return String(s.flowId) === String(f.id) && String(s.docId) === String(L.rec.id);
        });
        for (var _q = _als.length - 1; _q >= 0 && _left > 0.005; _q--) {
          var _s = _als[_q], _sa = round2(+_s.amount || 0);
          var _c = round2(Math.min(_sa, _left));
          if (_sa - _c <= 0.005) { _s.voidAt = new Date().toISOString(); _s.amount = 0; }
          else _s.amount = round2(_sa - _c);
          _left = round2(_left - _c);
        }
      }
      /* 单据链接：整条摘掉或改小 */
      var sb = L.rec.settledBy;
      if (Math.abs(cut - amt) < 0.005) sb.splice(L.idx, 1);
      else L.x.amt = round2(amt - cut);
      if (L.kind === 'payable') L.rec.paid = round2(Math.max(0, (+L.rec.paid || 0) - cut));
      touched[L.kind + ':' + L.rec.id] = { kind: L.kind, rec: L.rec };
      excess = round2(excess - cut);
      done += cut;
    }
    /* 单据派生量重算：openAmt 由链接派生（走 refreshOpenAmts，不手写）；openAmt 归零的
       单据状态回「已完成」，退款则回「处理中」*/
    if (typeof refreshOpenAmts === 'function') { try { refreshOpenAmts(d); } catch (e) { } }
    Object.keys(touched).forEach(function (t) {
      var T = touched[t];
      if (T.kind !== 'income') {
        if ((+T.rec.openAmt || 0) <= 0.005 && T.rec.status !== '已作废') T.rec.status = '已完成';
        else if ((+T.rec.openAmt || 0) > 0.005 && T.rec.status === '已完成') T.rec.status = '处理中';
      }
    });
    if (typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
    return round2(done);
  }

  // 当月台账与单据的挂接情况（给「钱在哪」用）
  function claimSummary(month, opt) {
    opt = opt || {};
    // v68：对账单导入生成的实收/实付已经冲过往来，不能算进「没挂单」
    var flows = monthly('fund', month).filter(function (f) {
      if (String(f.status || '') === '已作废') return false;
      if (f.src === 'statement' || f.source === 'statement') return false;
      return true;
    });
    var inAll = 0, outAll = 0, inClaimed = 0, outClaimed = 0, nIn = 0, nOut = 0;
    var list = [];
    flows.forEach(function (f) {
      var d = flowDirOf(f);
      var amt = +f.amount || 0;
      /* v123：认到「收入单」上的流水（实收登记自动生成的）不写 claims，只带 f.source/sourceId ——
         这笔钱挂好了，挂接率不能说它没挂。
         v190：收入单认领也进 claims 了 —— 有认领链接的按链接额算（部分认领只算认领的那截），
         只有「身上一条认领都没有、靠 sourceId 指向单据」的自动流水才视为已挂满。 */
      var c = flowClaims(f);
      if (!c.list.length && f.source && f.sourceId) {
        if (d === 'out') { outAll += amt; outClaimed += amt; } else { inAll += amt; inClaimed += amt; }
        return;
      }
      /* v231：预收/预付的流水 —— 认领掉的那截算已挂，剩下的那截挂在「预收款项/预付账款」上，
         同样算已挂，不再催认领。认领面板要 opt.withPrepaid 才把它们列出来（开单后还得认到单上），
         但列出来也不算「没挂」。 */
      var fpre = prepaidTagOf(f);
      if (fpre) {
        if (d === 'out') { outAll += amt; outClaimed += amt; } else { inAll += amt; inClaimed += amt; }
        if (opt.withPrepaid && c.left > 0.005) {
          list.push({ id: f.id, date: f.date, title: f.title, dir: d, amount: round2(amt), claimed: c.sum,
            left: c.left, count: c.list.length, prepaid: fpre });
        }
        return;
      }
      if (d === 'out') { outAll += amt; outClaimed += c.sum; } else { inAll += amt; inClaimed += c.sum; }
      if (c.left > 0.005) {
        if (d === 'out') nOut++; else nIn++;
        list.push({ id: f.id, date: f.date, title: f.title, dir: d, amount: round2(amt), claimed: c.sum, left: c.left, count: c.list.length });
      }
    });
    list.sort(function (a, b) { return b.left - a.left; });
    return {
      month: month, label: mLabel(month),
      inAll: round2(inAll), outAll: round2(outAll),
      inClaimed: round2(inClaimed), outClaimed: round2(outClaimed),
      inLeft: round2(inAll - inClaimed), outLeft: round2(outAll - outClaimed),
      nIn: nIn, nOut: nOut, count: list.length,
      pendingCount: list.filter(function (x) { return !x.prepaid; }).length,
      list: list,
      rate: (inAll + outAll) > 0.005 ? Math.round((inClaimed + outClaimed) / (inAll + outAll) * 1000) / 10 : null
    };
  }

  /* v106：「已付无流水」—— 单据上标了已付，但没有一笔付款流水认给它
     合法场景很多（对账单导入的已付、期初导入、老板口头说付了），所以只提示、不拦。
     老板最容易误读的是它：余额表上「应付」已经清了，账上的钱却一分没少。 */
  function paidNoFlow(month) {
    var m = month || latestMonth();
    var claimOf = {};
    (db.records.fund || []).forEach(function (f) {
      if (!live(f) || String(f.status || '') === '已作废') return;
      (f.claims || []).forEach(function (c) {
        if (c.kind !== 'payable') return;
        claimOf[c.id] = round2((claimOf[c.id] || 0) + (+c.amount || 0));
      });
    });
    var list = [], total = 0, cnt = 0;
    monthly('payable', m).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var paid = round2(+r.paid || 0);
      if (paid <= 0.005) return;
      var claimed = round2(claimOf[r.id] || 0);
      var un = round2(paid - claimed);
      if (un <= 0.005) return;
      cnt++;
      total = round2(total + un);
      list.push({ id: r.id, date: r.date, supplier: partyOf(r) || '', title: String(r.title || ''),
        amount: round2(+r.amount || 0), paid: paid, claimed: claimed, unbanked: un });
    });
    list.sort(function (a, b) { return b.unbanked - a.unbanked; });
    return { month: m, label: mLabel(m), count: cnt, total: round2(total), list: list };
  }

  /* v109：「已收、但钱还没进账」—— 应收侧和 paidNoFlow 完全对称
     来源一样：对账单导入的「本期已收」、期初导入、手填已收。单清了，现金没进来。
     老板看「这个月收回来多少」时最容易漏掉这一类。只提示、不拦。 */
  function recvNoFlow(month) {
    var m = month || latestMonth();
    var claimOf = {};
    (db.records.fund || []).forEach(function (f) {
      if (!live(f) || String(f.status || '') === '已作废') return;
      (f.claims || []).forEach(function (c) {
        if (c.kind !== 'receivable') return;
        claimOf[c.id] = round2((claimOf[c.id] || 0) + (+c.amount || 0));
      });
    });
    var list = [], total = 0, cnt = 0;
    monthly('receivable', m).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var amt = round2(+r.amount || 0);
      var open = r.openAmt == null ? amt : round2(+r.openAmt || 0);
      var got = round2(amt - open);
      if (got <= 0.005) return;
      var claimed = round2(claimOf[r.id] || 0);
      var un = round2(got - claimed);
      if (un <= 0.005) return;
      cnt++;
      total = round2(total + un);
      list.push({ id: r.id, date: r.date, customer: partyOf(r) || '', title: String(r.title || ''),
        amount: amt, got: got, claimed: claimed, unbanked: un, status: r.status || '' });
    });
    list.sort(function (a, b) { return b.unbanked - a.unbanked; });
    return { month: m, label: mLabel(m), count: cnt, total: round2(total), list: list };
  }

  /* ---------- v46：预收 / 预付（钱到了、单还没开） ----------
     以前这两个词只出现在提示文案里：认领面板会说「可能是这笔钱还没开单（预收/预付）」，
     但账上没有地方落。结果就是「现金多了、负债没多」，全落进资产负债表那行
     「平衡差额（未联动损益）」里，谁也说不清。
     现在给资金流水一个标记：prepaid = 'adv'（预收款项，负债）/ 'pfd'（预付账款，资产）。
     它的语义是「这笔钱还没挂到任何单据上，先按预收/预付挂着」——
     一旦认领到单据，标记就自动失效（不再计入预收/预付）。 */
  var PREPAID_KINDS = { adv: '预收款项', pfd: '预付账款' };

  function prepaidTagOf(f) {
    if (!f) return '';
    return (f.prepaid === 'adv' || f.prepaid === 'pfd') ? f.prepaid : '';
  }

  function markPrepaid(fundId, kind, note) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废' };
    var k = (kind === 'pfd') ? 'pfd' : 'adv';
    var dir = flowDirOf(f);
    if (k === 'adv' && dir !== 'in') return { ok: false, msg: '只有收款流水才能记成预收（先收钱、单还没开）' };
    if (k === 'pfd' && dir !== 'out') return { ok: false, msg: '只有付款流水才能记成预付（先付钱、货还没到）' };
    var fc = flowClaims(f);
    if (fc.sum > 0.005) return { ok: false, msg: '这笔流水已经认领到单据上了，先撤销认领再记预收/预付' };
    if (prepaidTagOf(f) === k) return { ok: true, kind: k, already: true };
    var before = JSON.parse(JSON.stringify(f));
    f.prepaid = k;
    f.prepaidNote = String(note || '').trim().slice(0, 40);
    f.prepaidAt = new Date().toISOString();
    pushUndo({ type: 'update', mod: 'fund', rec: before, label: PREPAID_KINDS[k] + ' ' + (+f.amount || 0) });
    logAudit('prepaid', 'fund', f, { note: PREPAID_KINDS[k] + (note ? ('：' + note) : '') });
    rebuildMonths();
    save(true);
    return { ok: true, kind: k };
  }

  function unmarkPrepaid(fundId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (!prepaidTagOf(f)) return { ok: true, already: true };
    var before = JSON.parse(JSON.stringify(f));
    f.prepaid = '';
    f.prepaidNote = '';
    f.prepaidAt = '';
    pushUndo({ type: 'update', mod: 'fund', rec: before, label: '取消预收/预付 ' + (+f.amount || 0) });
    logAudit('prepaid', 'fund', f, { note: '取消预收/预付标记' });
    rebuildMonths();
    save(true);
    return { ok: true };
  }

  // 截至某月还挂着预收/预付的流水（认领掉的那截不再计入，剩下那截仍是预收/预付）
  function prepaidBook(month) {
    var adv = 0, pfd = 0, advList = [], pfdList = [];
    (db.records.fund || []).forEach(function (f) {
      if (!live(f)) return;
      var k = prepaidTagOf(f);
      if (!k) return;
      if (String(f.date || '').slice(0, 7) > month) return;
      /* v231：以前只要有认领链接就整笔不算预收 —— 3000 预收里认了 1000，剩下 2000
         既不算预收也不算已认领，全掉进「平衡差额（未联动损益）」。现在按认领剩下的那截算。 */
      var amt = r2((+f.amount || 0) - flowClaims(f).sum);
      if (amt <= 0.005) return;
      if (k === 'adv') {
        adv += amt;
        advList.push({ id: f.id, date: f.date, title: f.title, party: f.party, amount: amt, note: f.prepaidNote || '' });
      } else {
        pfd += amt;
        pfdList.push({ id: f.id, date: f.date, title: f.title, party: f.party, amount: amt, note: f.prepaidNote || '' });
      }
    });
    /* v275：收款单/付款单「多收（多付）」的那截 leftover 也是预收/预付 —— 钱到了、单据额不够冲，
       与「标了 prepaid 的流水」是同一类余额（都是「还没挂到单据上的钱」），资产负债表得一起算。
       以前只遍历 fund 的 prepaid 标记，leftover 完全不在预收/预付里 → 凭证侧把 leftover 记成 2203/1123
       后，凭证核对报「预收款项/预付账款/资产/负债合计」一整串假差异。 */
    (db.records.collect || []).forEach(function (c) {
      if (!live(c) || c.init) return;
      if (String(c.date || '').slice(0, 7) > month) return;
      var left = r2(+c.leftover || 0);
      if (left <= 0.005) return;
      adv += left;
      advList.push({ id: c.id, date: c.date, title: c.title || '', party: c.party || '', amount: left, note: '收款多出（预收）' });
    });
    (db.records.payable || []).forEach(function (p) {
      if (!live(p) || p.init) return;
      if (String(p.date || '').slice(0, 7) > month) return;
      var left = r2(+p.leftover || 0);
      if (left <= 0.005) return;
      pfd += left;
      pfdList.push({ id: p.id, date: p.date, title: p.title || '', party: p.party || '', amount: left, note: '付款多出（预付）' });
    });
    var list = advList.concat(pfdList).sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    return {
      month: month, label: mLabel(month),
      adv: r2(adv), pfd: r2(pfd), net: r2(adv - pfd),
      advList: advList, pfdList: pfdList, list: list, count: list.length
    };
  }

  /* ---------- v46：净利润 → 现金 的桥表 ----------
     一行一行把「账面赚的」调成「卡里多的」：
       净利润
       + 折旧（不动现金的费用；摊销见「押金及待摊」）
       − 应收账款增加（开单了没收到钱）
       + 应付账款增加（收到货/服务了没付钱）
       + 预收款项增加（先收钱没开单）
       − 预付账款增加（先付钱没拿货）
       − 押金及待摊增加（付了押金 / 待摊还没摊完）
       − 员工借支增加（钱借出去了还在员工手上）
       + 应付职工薪酬增加（工资计提了还没发）
       + 应交税费增加（税计提了还没缴）
       + 投资活动现金净额（买设备 / 收回投资）
       + 筹资活动现金净额（借款 / 还款 / 增资 / 分红）
       = 应该增加多少现金
     与现金流量表的净额相减 = 还没解释的差额（residual）。
     自洽的账（闭环示例账套）这一行必须是 0；演示账套不是 0，界面会如实标出来。
     v210：以前只有应收/应付/预收/预付，税与投资/筹资的钱没有落点 ——
     一份完全自洽的账（税计提未缴、买了设备）桥表也会差出「税 + 投资」那么多，
     报表可信度跟着一直报「对不上」。现在把这三项补进桥里，合计 = 现金净变动。
     v234：押金待摊 / 员工借支 / 应付职工薪酬同样补进来（这三笔也是「钱动了、损益没动」）；
     同时「折旧与摊销」那行只加折旧，摊销统一由「押金及待摊」承担，避免一笔待摊算两遍。 */
  /* v277：购置资产（无同额流水）的凭证是「借 1601 / 贷 2241」—— 这笔 2241 是
     投资活动产生的赊购负债，不是经营性的其他应付款。以前桥表把 Δ2241 整段算进
     「其他应付款增加」，处置时的投资现金又整段叠在 inv 上，间接法凭空多出资产原值
     （实测：赊购 10 万后处置，勾稽第 21 项差 10 万）。这里把资产赊购那截从 dOpay
     剔除，并用「处置损益加回」把非经营损益归位，经营/投资两段各归各。 */
  function assetCredit2241(upTo) {
    var sum = 0;
    try {
      var led = typeof vlLedgerCached === 'function' ? vlLedgerCached() : null;
      ((led && led.vouchers) || []).forEach(function (v) {
        if (v.kind !== 'asset' || !v.month || v.month > upTo) return;
        (v.lines || []).forEach(function (l) { if (l.acct === '2241') sum += (+l.cr || 0); });
      });
    } catch (e) { }
    return r2(sum);
  }

  function cashBridge(month) {
    var pm = mIdx(month) > 0 ? MONTHS[mIdx(month) - 1] : '';
    /* v201：账套首月没有上月，往来要拿「期初余额」当基数 —— 以前这里返回 0，
       首月的应收/应付增加额就变成期末余额全额，桥表凭空多差一笔：
       实测期初应收 3 万 / 应付 1 万、本月开单 12.6 万 / 收 6 万、采购 3 万 / 付 2 万，
       cashNet 4 万，桥表只到 2 万，residual 2 万 —— 报「还差 20,000 对不上」，
       其实是期初往来没进桥。 */
    function bal(k, m) { return m ? balanceOf(k, m) : ((db.opening || {})[k] || 0); }
    var is = incomeStatement(month);
    var cf = cashFlow(month);
    var dbk = depreciationBreak(month);
    var dep = r2((+dbk.admin || 0) + (+dbk.cost || 0) + (+dbk.sell || 0) + (+dbk.rd || 0));
    var pp = prepaidBook(month);
    var ppB = pm ? prepaidBook(pm) : { adv: 0, pfd: 0 };
    var dAr = r2(bal('receivable', month) - bal('receivable', pm));
    var dAp = r2(bal('payable', month) - bal('payable', pm));
    var dAdv = r2(pp.adv - ppB.adv);
    var dPfd = r2(pp.pfd - ppB.pfd);
    /* v249：首月没有上月，基线用「期初应交税费」—— taxPayableOf 现在把期初算进余额了，
       直接减 0 会把期初那笔当成「本月新增欠税」，桥表多出一截。 */
    /* v254：按带符号余额算（留抵月为负），夹到 0 会把留抵当成「没变化」→ 桥表差一笔 */
    var dTax = r2(taxSignedOf(month) - (pm ? taxSignedOf(pm) : (+((db.opening || {}).taxPayable) || 0)));
    /* v234：押金 / 长期待摊 / 员工借支 / 应付职工薪酬 —— 这四项以前只进了资产负债表，
       没进桥表，于是一份完全正确的账（付押金、借支、待摊、计提工资没发）桥表也会差出
       这几笔的金额，报表可信度跟着一直报「对不上」。现在补进桥里。
       注意：这几个量都只从「本期单据」算（不读期初），所以首月基线就是 0 —— 别拿 opening 当基线，
       期初是资产负债表里静态加的一笔，减一次就减重了（实测纯期初场景桥表会凭空差出负的一截）。 */
    var ps = prepaidSplit(month);
    var psB = pm ? prepaidSplit(pm) : { deposit: 0, amort: 0 };
    var dPre = r2((ps.deposit + ps.amort) - (psB.deposit + psB.amort));
    var advNow = r2((typeof staffAdvance === 'function' ? staffAdvance(month).left : 0) || 0);
    var dStf = r2(advNow - (pm ? r2((staffAdvance(pm).left || 0)) : 0));
    var payNow = r2((typeof payrollPayable === 'function' ? payrollPayable(month) : 0) || 0);
    var dPay = r2(payNow - (pm ? r2((payrollPayable(pm) || 0)) : 0));
    /* v250：凭证口径下，资产负债表上的应收/应付/预收/预付/押金待摊/借支/工资/税费
       是凭证算出来的（收入单没填实收也会自动挂应收、费用单没填实付也会自动挂应付），
       桥表还按单据流水算就会跟资产负债表对不上 → 整段改用凭证余额的变动。 */
    var dInv = 0, dOpay = 0;
    if (typeof vlActive === 'function' && vlActive(month)) {
      try {
        var vb = vlBalanceSheet(month), vp = pm ? vlBalanceSheet(pm) : null;
        var op0 = db.opening || {};
        var ov = function (f, o) { return +((op0[f] != null ? op0[f] : o) || 0); };
        var vOpen = {
          /* v252：基准取「原额」（期初挂账单 + 建账日前单据的 amount），不是当前未结额 ——
             凭证期初按原额入账，单据后来回款已在当月 贷 1122 里动过；用未结额当基线会把回款那块再减一遍（残差 12,000）。 */
          recv: (typeof vlOpeningGross === 'function' ? vlOpeningGross('receivable')
            : (typeof openingValue === 'function' ? openingValue('receivable') : ov('receivable', 0))),
          ap: (typeof vlOpeningGross === 'function' ? vlOpeningGross('payable')
            : (typeof openingValue === 'function' ? openingValue('payable') : ov('payable', 0))),
          adv: ov('advance', 0), pfd: ov('prepaid', 0),
          pre: ov('deposit', 0),
          stf: ov('advLoan', 0), pay: ov('payrollPayable', 0), tax: ov('taxPayable', 0),
          inv: 0, opay: ov('otherPayable', 0)
        };
        /* v254：凭证口径的应交税费按带符号余额取（留抵为负），否则 0 会吃掉留抵那一笔 */
        var taxOf = function (b) { return (b && b.taxSigned != null) ? b.taxSigned : (b ? b.taxPayable : 0); };
        var vPrev = vp ? {
          recv: vp.recv, ap: vp.payable, adv: vp.adv, pfd: vp.prepaidPfd,
          pre: vp.deposit + vp.amort, stf: vp.advLoan,
          pay: vp.payrollPayable, tax: taxOf(vp), inv: vp.inv, opay: vp.otherPayable
        } : vOpen;
        var vCur = {
          recv: vb.recv, ap: vb.payable, adv: vb.adv, pfd: vb.prepaidPfd,
          pre: vb.deposit + vb.amort, stf: vb.advLoan,
          pay: vb.payrollPayable, tax: taxOf(vb), inv: vb.inv, opay: vb.otherPayable
        };
        dAr = r2(vCur.recv - vPrev.recv);
        dAp = r2(vCur.ap - vPrev.ap);
        dAdv = r2(vCur.adv - vPrev.adv);
        dPfd = r2(vCur.pfd - vPrev.pfd);
        dPre = r2(vCur.pre - vPrev.pre);
        dStf = r2(vCur.stf - vPrev.stf);
        dPay = r2(vCur.pay - vPrev.pay);
        dTax = r2(vCur.tax - vPrev.tax);
        dInv = r2(vCur.inv - vPrev.inv);
        dOpay = r2(vCur.opay - vPrev.opay);
        /* v277：剔除「购置资产（无同额流水）」那笔 2241 赊购 —— 它属投资，不是经营性其他应付款 */
        dOpay = r2(dOpay - (assetCredit2241(month) - (pm ? assetCredit2241(pm) : 0)));
      } catch (e) { /* 凭证层不可用时退回单据口径 */ }
    }
    var invNet = r2(cf.invNet);
    var finNet = r2(cf.finNet);
    /* v277：处置损益进净利润，却属投资活动 —— 间接法要「减：处置收益 / 加：处置损失」 */
    var dispGain277 = 0;
    (db.records.asset || []).forEach(function (r) {
      if (r.source === 'disposal' && String(r.date || '').slice(0, 7) === month) dispGain277 += (+r.disposalGain || 0);
    });
    // 项目名跟着方向走：应收减少 / 应付减少时写「加」，免得出现「加：应付账款增加 −¥62,400」这种读起来别扭的行
    function adjName(upWord, downWord, d) { return (d > 0 ? upWord : (d < 0 ? downWord : upWord)); }
    var terms = [
      { k: 'net', name: '净利润', amount: r2(is.netProfit), note: '利润表' },
      /* v234：摊销不再在这里加回 —— 待摊/押金的现金进出已经整段落进下面的「押金及待摊」项
         （用资产净变动算，天然包含了「本期付了多少、摊了多深」）。以前既在折旧摊销里加回摊销、
         又（v234 起）按资产净变动扣一次，一笔待摊会被算两遍：付 36000 摊 6 期，
         5 月桥表差 −6000。折旧照旧加回（固定资产没有对应的资产变动项兜底）。 */
      { k: 'dep', name: '加：折旧与摊销', amount: r2(dep), note: '不动现金的费用（折旧 ' + num(dep) + '；摊销见「押金及待摊」项）' },
      { k: 'ar', name: adjName('减：应收账款增加', '加：应收账款减少', dAr), amount: r2(-dAr), note: dAr >= 0 ? '开单了还没收到钱' : '这个月收回来的比开单多' },
      { k: 'ap', name: adjName('加：应付账款增加', '减：应付账款减少', dAp), amount: dAp, note: dAp >= 0 ? '收到货/服务了还没付钱' : '这个月付出去的比欠的多' },
      { k: 'adv', name: adjName('加：预收款项增加', '减：预收款项减少', dAdv), amount: dAdv, note: '先收钱、单还没开' },
      { k: 'pfd', name: adjName('减：预付账款增加', '加：预付账款减少', dPfd), amount: r2(-dPfd), note: '先付钱、货还没到' },
      { k: 'pre', name: adjName('减：押金及待摊增加', '加：押金及待摊减少', dPre), amount: r2(-dPre), note: dPre >= 0 ? '付了押金 / 待摊还没摊完（挂在资产上，不进损益）' : '押金收回或待摊摊销完了' },
      { k: 'stf', name: adjName('减：员工借支增加', '加：员工借支归还', dStf), amount: r2(-dStf), note: dStf >= 0 ? '钱借给员工了，还在他手上' : '员工报销/还钱冲掉了借支' },
      { k: 'pay', name: adjName('加：应付职工薪酬增加', '减：应付职工薪酬减少', dPay), amount: dPay, note: dPay >= 0 ? '工资计提了还没发' : '这个月发的比计提的多' },
      { k: 'invstk', name: adjName('减：存货增加', '加：存货减少', dInv), amount: r2(-dInv), note: dInv >= 0 ? '进了货还没耗用（挂在存货上，不进损益）' : '存货被耗用/结转了' },
      { k: 'opay', name: adjName('加：其他应付款增加', '减：其他应付款减少', dOpay), amount: dOpay, note: '费用/成本计提了还没挂应付单' },
      { k: 'tax', name: adjName('加：应交税费增加', '减：应交税费减少', dTax), amount: dTax, note: dTax >= 0 ? '税计提了还没缴（计提单 − 上缴单）' : '这个月缴的比计提的多' },
      { k: 'gain', name: dispGain277 >= 0 ? '减：处置收益' : '加：处置损失', amount: r2(-dispGain277), note: '处置损益属投资活动，从净利润里剔回' },
      { k: 'inv', name: '加：投资活动现金净额', amount: invNet, note: '买设备 / 收回投资（现金流量表口径）' },
      { k: 'fin', name: '加：筹资活动现金净额', amount: finNet, note: '借款 / 还款 / 增资 / 分红（现金流量表口径）' }
    ];
    var total = 0;
    terms.forEach(function (t) { total += t.amount; });
    total = r2(total);
    var cashNet = r2(cf.net);
    var residual = r2(cashNet - total);
    return {
      month: month, label: mLabel(month), prevMonth: pm,
      terms: terms, total: total, cashNet: cashNet, residual: residual,
      balanced: Math.abs(residual) < 1,
      note: Math.abs(residual) < 1
        ? '每一分钱都能对上：账面赚的经过这几项调整，正好等于卡里多的。'
        : '还差 ' + num(Math.abs(residual)) + ' 对不上：说明有损益没在这几项里落地（例如期初余额、跨期挂账、科目归错）。账越自洽，这个数越接近 0。'
    };
  }

  /* ---------- v46：闭环示例账套 ----------
     演示账套的 462 笔流水是各模块独立造的，跟单据没有对应关系，
     所以「净利润 → 现金」永远配不平（v44 实测：差额 31 万）。
     这里造一套小而自洽的账：3 个月、2 个客户、1 个供应商，
     每笔收款都认到具体的应收单上，预收/预付各一笔，
     桥表 residual 必须是 0 —— 用来看「配平长什么样」，也是自测基准。 */
  function newLoopBook(name) {
    var nm = String(name || '').trim() || '闭环示例（桥表能配平）';
    newBook(nm);
    var M = ['2026-06', '2026-07', '2026-08'];
    db.meta.bookStart = M[0];
    db.meta.dataEnd = M[2];
    db.meta.demo = false;
    db.meta.seeded = true;
    db.settings.brand = '单机版 · 闭环示例';
    db.settings.demo = false;
    db.opening = { cash: 100000, bank: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };
    db.reports = { capitalReserve: 0, surplusReserve: 0, equity: 100000, taxRate: 0 };
    var opt = { batch: true };
    function put(k, rec) { return addRecord(k, rec, opt); }
    var C = '凯达贸易', C2 = '新元科技', S = '恒盛材料';
    // 6 月
    put('receivable', { date: '2026-06-05', party: C, title: '6 月货款', amount: 60000, dueDate: '2026-06-30' });
    put('income', { date: '2026-06-05', party: C, title: '6 月货款', amount: 60000, actualIn: 50000, collected: 50000 });
    put('cost', { date: '2026-06-20', party: S, title: '原材料', pool: '直接材料', amount: 30000 });
    put('payable', { date: '2026-06-20', party: S, title: '原材料款', amount: 30000, dueDate: '2026-07-20' });
    put('expense', { date: '2026-06-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
    // 7 月
    put('receivable', { date: '2026-07-05', party: C, title: '7 月货款', amount: 80000, dueDate: '2026-07-31' });
    put('income', { date: '2026-07-05', party: C, title: '7 月货款', amount: 80000, actualIn: 80000, collected: 80000 });
    put('cost', { date: '2026-07-20', party: S, title: '原材料', pool: '直接材料', amount: 40000 });
    var p7 = put('payable', { date: '2026-07-20', party: S, title: '原材料款', amount: 40000, dueDate: '2026-08-20' });
    put('expense', { date: '2026-07-28', title: '房租', budgetItem: '管理费用', amount: 10000, actualOut: 10000 });
    var f7 = put('fund', { date: '2026-07-25', title: '付 恒盛材料 货款', party: S, amount: 10000 });
    // 8 月
    put('receivable', { date: '2026-08-05', party: C2, title: '8 月货款', amount: 90000, dueDate: '2026-08-31' });
    put('income', { date: '2026-08-05', party: C2, title: '8 月货款', amount: 90000, actualIn: 60000, collected: 60000 });
    put('cost', { date: '2026-08-20', party: S, title: '原材料', pool: '直接材料', amount: 45000 });
    var p8 = put('payable', { date: '2026-08-20', party: S, title: '原材料款', amount: 45000, dueDate: '2026-09-20' });
    put('expense', { date: '2026-08-28', title: '房租', budgetItem: '管理费用', amount: 12000, actualOut: 12000 });
    var f8 = put('fund', { date: '2026-08-22', title: '付 恒盛材料 货款', party: S, amount: 45000 });
    var adv = put('fund', { date: '2026-08-26', title: '预收 华兴包装 定金', party: '华兴包装', amount: 20000 });
    var pfd = put('fund', { date: '2026-08-27', title: '预付 恒盛材料 定金', party: S, amount: 15000 });
    // 认领：把「实收 · 6 月货款」等自动生成的收款流水挂到对应应收单上
    function claimBySource(kind, month, party) {
      var docs = (db.records[kind] || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month && r.party === party; });
      var doc = docs[0];
      if (!doc) return;
      var fund = (db.records.fund || []).filter(function (f) {
        return f.source === 'income' && String(f.date || '').slice(0, 7) === month && (!f.claims || !f.claims.length);
      })[0];
      if (!fund) return;
      claimFlow(fund.id, kind, doc.id, null, month === '2026-06');
    }
    claimBySource('receivable', '2026-06', C);
    claimBySource('receivable', '2026-07', C);
    claimBySource('receivable', '2026-08', C2);
    if (f7 && p7) claimFlow(f7.id, 'payable', p7.id, 10000, true);
    if (f8 && p8) claimFlow(f8.id, 'payable', p8.id, 45000, true);
    if (adv) markPrepaid(adv.id, 'adv', '华兴包装定金');
    if (pfd) markPrepaid(pfd.id, 'pfd', '恒盛材料定金');
    // v78：演示账套全部走 put()（batch:true），逐条重算与落盘被跳过 —— 这里一次补齐。
    afterBatch();
    undoStack = [];
    return { ok: true, book: curBook, name: nm, months: M, bridge: cashBridge(M[2]) };
  }
