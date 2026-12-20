  /* ---------------- v45：流水认领单据 ---------------- */
  // 为什么要有这个：资金台账（收到钱 / 付出钱）和应收应付单据是两条平行线，
  // 认领就是告诉系统「这笔进来的钱，是哪张单收的」。不新建记录、不动现金，
  // 只把单据的未结余额扣掉 —— 和收款单冲销是同一件事，入口从「单据」换成「真实的钱」。
  function openClaims(dir) {
    /* v231：预收/预付的流水不算「没挂」，但要列出来（开了单还得认到单上），所以传 withPrepaid */
    var s = FB.claimSummary(ST.month, { withPrepaid: true });
    var plan = null;
    try { plan = FB.claimPlan(ST.month, { dir: dir || '' }); } catch (e) { plan = null; }
    var habits = [];
    try { habits = FB.claimHabits(); } catch (e) { habits = []; }
    var list = (s.list || []).filter(function (x) { return !dir || x.dir === dir; });
    var pend = list.filter(function (x) { return !x.prepaid; });
    var preN = list.length - pend.length;
    var one = dir === 'out' ? { all: s.outAll, claimed: s.outClaimed, left: s.outLeft, n: s.nOut, word: '付款' }
      : dir === 'in' ? { all: s.inAll, claimed: s.inClaimed, left: s.inLeft, n: s.nIn, word: '收款' }
      : { all: round2s(s.inAll + s.outAll), claimed: round2s(s.inClaimed + s.outClaimed), left: round2s(s.inLeft + s.outLeft), n: s.count, word: '收付' };
    var rows = list.map(function (x) {
      return '<tr>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td>' + esc(x.title || '') +
          (x.prepaid ? ' <span class="dim">（已标' + (x.prepaid === 'adv' ? '预收' : '预付') + '）</span>' : '') + '</td>' +
        '<td class="' + (x.dir === 'out' ? 'cl-out' : 'cl-in') + '">' + (x.dir === 'out' ? '付出' : '收到') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num dim">' + (x.claimed ? moneyFmt(x.claimed) : '—') + '</td>' +
        '<td class="num strong">' + moneyFmt(x.left) + '</td>' +
        '<td><button class="btn ghost sm" data-claim="' + esc(x.id) + '">认领</button></td>' +
        '</tr>';
    }).join('');
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><span>本月' + one.word + '合计</span><b>' + moneyFmt(one.all) + '</b></div>' +
      '<div class="rc-cell"><span>已挂到单据</span><b>' + moneyFmt(one.claimed) + '</b></div>' +
      '<div class="rc-cell"><span>还没挂</span><b class="neg">' + moneyFmt(one.left) + '</b></div>' +
      '</div>' +
      '<p class="adv-notefirst">挂接率 <b>' + (s.rate == null ? '—' : U.num(s.rate, 1) + '%') + '</b>' +
      '　·　还有 <b>' + pend.length + '</b> 笔流水没认到单据上' +
      (one.left > 0 ? '，合计 ' + moneyFmt(one.left) : '') + '。' +
      (preN ? '另有 <b>' + preN + '</b> 笔已标预收/预付（钱挂在预收款项/预付账款上，开了单再认领）。' : '') + '</p>' +
      (plan && (plan.count || plan.skipCount)
        ? '<p class="cl-auto-line">' +
          (plan.count
            ? '能自动认领 <b>' + plan.count + '</b> 笔（合计 <b>' + moneyFmt(plan.total) + '</b>），因为它们「流水里出现了对方名字」或「金额一分不差」。'
            : '这次没有能自动认领的流水。') +
          (plan.skipCount ? '剩下的 <b>' + plan.skipCount + '</b> 笔证据不够，得自己挑。' : '') +
          (habits.length ? '　你已经教过它 <b>' + habits.length + '</b> 种写法（点右下「认领习惯」可查可删）。' : '') +
          '</p>'
        : '') +
      (list.length
        ? '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>日期</th><th>摘要</th><th>方向</th>' +
          '<th class="num">金额</th><th class="num">已认</th><th class="num">未认</th><th></th></tr></thead><tbody>' +
          rows + '</tbody></table></div>'
        : '<p class="me-hint">这个月的流水都挂到单据上了 —— 收的每一笔都知道是哪张单收的，付的每一笔都知道付的是哪张单。</p>') +
      '<p class="adv-note">' +
      '<b>认领不新建记录，也不动现金。</b>它只是把「这笔钱」和「这张单」对上：认下来的金额会从应收/应付的未结余额里扣掉，' +
      '和收款单冲销是同一件事，只是入口从「单据」换成了「真实的钱」。<br>' +
      '<b>为什么值得做：</b>不挂的话，应收余额永远只能靠收款单冲，而收款单跟真实流水没关系 —— ' +
      '于是「赚了多少」和「卡里多了多少」永远对不上，也说不出这钱到底是谁给的。<br>' +
      '<b>对不上就别硬认。</b>候选单据里只有「流水里出现了对方名字」或「金额对得上」的才算推荐，其余只作参考。' +
      '</p>';
    var mask = modal({
      eyebrow: '台账', title: '流水认领单据',
      sub: U.mLabel(ST.month) + ' · 把真实的收付挂到具体的单上',
      size: 'wide', body: body,
      footer: (plan && plan.count ? '<button class="btn primary" id="clAuto">自动认领 ' + plan.count + ' 笔</button>' : '') +
        (habits.length ? '<button class="btn ghost" id="clHabits">认领习惯（' + habits.length + ' 条）</button>' : '') +
        '<button class="btn ghost" data-close>关闭</button>'
    });
    var habitBtn = mask.querySelector('#clHabits');
    if (habitBtn) {
      habitBtn.addEventListener('click', function () {
        closeModal(mask);
        setTimeout(function () { openHabits(dir); }, 40);
      });
    }
    var autoBtn = mask.querySelector('#clAuto');
    if (autoBtn) {
      autoBtn.addEventListener('click', function () {
        closeModal(mask);
        setTimeout(function () { openClaimAuto(dir); }, 40);
      });
    }
    Array.prototype.forEach.call(mask.querySelectorAll('[data-claim]'), function (b) {
      b.addEventListener('click', function () {
        var fid = b.getAttribute('data-claim');
        closeModal(mask);
        setTimeout(function () { openClaimPick(fid); }, 40);
      });
    });
    return mask;
  }
  function round2s(v) { return Math.round((+v || 0) * 100) / 100; }

  /* v48：认领习惯 —— 记住「这类摘要 → 这家」，可查可删 */
  function openHabits(dir) {
    var hs = FB.claimHabits();
    var rows = hs.map(function (x) {
      return '<tr>' +
        '<td>' + esc(x.title || x.key) + '</td>' +
        '<td>' + esc(x.party) + ' <span class="dim">' + (x.kind === 'out' ? '付' : '收') + '</span></td>' +
        '<td class="num">' + x.count + ' 次</td>' +
        '<td class="dim">' + esc(String(x.at || '').slice(0, 10)) + '</td>' +
        '<td><button class="btn ghost sm" data-habdel="' + esc(x.key) + '">忘记</button></td>' +
        '</tr>';
    }).join('');
    var body = (hs.length
      ? '<p class="adv-notefirst">这些是你在认领时「教」给系统的对应关系：同一类摘要下次会自动排到第一位。<b>它只影响排序和提示，不会替你认定</b> —— 金额、月份仍然要对得上才进自动认领。</p>' +
        '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr>' +
        '<th>流水摘要写法</th><th>认给谁</th><th class="num">认过</th><th>最近一次</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p class="me-hint">还没有习惯。等你手工认领过几次，系统会自动记住「这类摘要 → 这家」，下次优先推荐。</p>') +
      '<p class="adv-note">' +
      '<b>为什么要有这个东西：</b>真实流水的摘要经常只写「经营回款」「服务回款」，没有客户名 —— 系统没有证据说这钱是谁给的。' +
      '但你认过一次之后，这个对应关系就是你给的证据。<br>' +
      '<b>忘记它会怎样：</b>只是不再优先推荐，已经认好的单据、流水一条都不会动。<br>' +
      '<b>想让它更准：</b>录流水时把客户名写进摘要（比如「收 华东商贸 货款」），系统就能直接按名字认，不依赖习惯。' +
      '</p>';
    var mask = modal({
      eyebrow: '台账', title: '认领习惯',
      sub: '同一类摘要认过一次，下次优先推荐同一家',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-habdel]'), function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-habdel');
        if (!window.confirm('忘记这条习惯？只是不再优先推荐，已经认好的单据不会动。')) return;
        var r = FB.forgetHabit(key);
        if (r.ok) { toast('已忘记：' + r.title + ' → ' + r.party, 'ok'); closeModal(mask); setTimeout(function () { openHabits(dir); }, 60); }
        else toast(r.msg || '删除失败', 'err');
      });
    });
    return mask;
  }

  /* v47：自动认领的预演页 —— 先把「能自动认的」摊开给人看，点一下才真的认 */
  function openClaimAuto(dir) {
    var plan = FB.claimPlan(ST.month, { dir: dir || '' });
    if (!plan.items.length) { toast('这次没有能自动认领的流水', 'warn'); return; }
    var rows = plan.items.map(function (x) {
      return '<tr>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td>' + (x.docKind === 'income' ? '<span class="cl-why">收入单</span> ' : '') +
          esc(x.docParty || '（没写对方）') + '<span class="dim"> · ' + esc(x.docDate || '') + '</span></td>' +
        '<td class="num">' + moneyFmt(x.docOpen) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.take) + '</td>' +
        '<td>' + (x.habit ? '<span class="cl-why habit">按上次认法</span>'
          : (x.conf === 'high' ? '<span class="cl-why">名字 + 金额</span>' : '<span class="cl-why">金额一分不差</span>')) + '</td>' +
        '</tr>';
    }).join('');
    var skip = plan.skipped.slice(0, 8).map(function (x) {
      return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.title || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td><td class="dim">' + esc(x.why) + '</td></tr>';
    }).join('');
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><span>能自动认领</span><b>' + plan.count + ' 笔</b></div>' +
      '<div class="rc-cell"><span>合计金额</span><b>' + moneyFmt(plan.total) + '</b></div>' +
      '<div class="rc-cell"><span>证据最硬的</span><b>' + plan.high + ' 笔</b></div>' +
      '</div>' +
      '<p class="adv-notefirst">下面是系统自己配出来的，<b>认之前请看一眼</b>。规则很保守：只有「流水摘要里出现对方名字」或「金额一分不差」才会放进来；' +
      '同一个分数有多张单一样可疑的，一律不猜，留给下面那张表。</p>' +
      '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr>' +
      '<th>流水日期</th><th>摘要</th><th class="num">流水金额</th><th>认到这张单</th>' +
      '<th class="num">单据未结</th><th class="num">认领金额</th><th>依据</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (plan.skipCount
        ? '<p class="ag-title mt">没自动认的（' + plan.skipCount + ' 笔，证据不够）</p>' +
          '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr>' +
          '<th>流水日期</th><th>摘要</th><th class="num">金额</th><th>为什么没认</th></tr></thead><tbody>' + skip + '</tbody></table></div>' +
          (plan.skipCount > 8 ? '<p class="rpt-note-s">只列了前 8 笔。</p>' : '')
        : '') +
      '<p class="adv-note">' +
      '<b>这一下会改动 ' + plan.count + ' 张单的未结余额和 ' + plan.count + ' 笔流水的认领关系。</b>' +
      '想反悔不用一笔笔退：认完按一次 <b>Ctrl+Z</b> 整批退回去（批量认领只占一条撤销记录）。<br>' +
      '<b>金额按小的那个算：</b>流水剩 ¥100、单据未结 ¥80，就认 ¥80，流水还能接着认别的单。' +
      '</p>';
    var mask = modal({
      eyebrow: '台账', title: '自动认领 · 认之前看一眼',
      sub: U.mLabel(ST.month) + ' · 只有名字或金额对得上才会放进来',
      size: 'wide', body: body,
      footer: '<button class="btn primary" id="clGoAll">全部认领（' + plan.count + ' 笔）</button>' +
        (plan.high > 0 && plan.high < plan.count ? '<button class="btn ghost" id="clGoHigh">只认证据最硬的 ' + plan.high + ' 笔</button>' : '') +
        '<button class="btn ghost" data-close>先不认</button>'
    });
    function apply(items) {
      var r = FB.claimApplyMany(items);
      closeModal(mask);
      if (!r.ok) { toast((r.failed && r.failed[0] && r.failed[0].msg) || '一笔都没认上', 'err'); return; }
      toast('已认领 ' + r.count + ' 笔，合计 ' + moneyFmt(r.total) +
        (r.failed && r.failed.length ? '；' + r.failed.length + ' 笔没认上' : '') +
        '（Ctrl+Z 可整批退回）', 'ok');
      ST.fileGc = ST.fileGc || 0;
      setTimeout(function () { render(); openClaims(dir); }, 120);
    }
    mask.querySelector('#clGoAll').addEventListener('click', function () { apply(plan.items); });
    var hi = mask.querySelector('#clGoHigh');
    if (hi) hi.addEventListener('click', function () {
      apply(plan.items.filter(function (x) { return x.conf === 'high'; }));
    });
    return mask;
  }

  function openClaimPick(flowId) {
    var t = FB.claimTargets(flowId);
    if (!t.ok) { toast(t.msg || '这笔流水找不到了', 'err'); return; }
    var isPay = t.kind === 'payable';
    var f = (FB.records('fund') || []).filter(function (x) { return x.id === flowId; })[0] || {};
    var fc = FB.flowClaims(f);
    var hb48 = null;
    try { hb48 = FB.claimHabitOf(f.title); } catch (e) { hb48 = null; }
    var left = t.left;
    var docWord = isPay ? '应付单' : '应收单';
    var head = '<div class="cl-flow">' +
      '<span class="cl-d">' + esc(t.flow.date || '') + '</span>' +
      '<b>' + esc(t.flow.title || '') + '</b>' +
      '<span class="cl-dir ' + (isPay ? 'out' : 'in') + '">' + (isPay ? '付出' : '收到') + '</span>' +
      '<span class="cl-amt">' + moneyFmt(t.flow.amount) + '</span>' +
      '</div>' +
      '<p class="adv-notefirst">这笔流水还剩 <b>' + moneyFmt(left) + '</b> 没认领' +
      (fc.list.length ? '（已认领 ' + fc.list.length + ' 笔，合计 ' + moneyFmt(fc.sum) + '）' : '') + '。</p>' +
      (hb48 ? '<p class="cl-habit">上次你把「' + esc(hb48.title) + '」这类摘要认给了 <b>' + esc(hb48.party) + '</b>（认过 ' + hb48.count + ' 次），所以那家排在第一位。</p>' : '');

    var claimRows = fc.list.map(function (c) {
      var d = (FB.records(c.kind) || []).filter(function (x) { return x.id === c.id; })[0] || {};
      return '<tr><td>' + esc(String(c.at || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(partyOfRec(d) || c.id) + '</td>' +
        '<td class="num">' + moneyFmt(c.amount) + '</td>' +
        '<td><button class="btn ghost sm" data-unclaim="' + esc(c.id) + '" data-kind="' + esc(c.kind) + '">撤销</button></td></tr>';
    }).join('');

    var cand = t.list.map(function (x, i) {
      var def = Math.min(left, x.open);
      return '<tr>' +
        '<td>' + esc(x.party || '—') + '</td>' +
        '<td>' + esc(x.date || '') + (x.dueDate ? '<span class="dim"> 到期 ' + esc(x.dueDate) + '</span>' : '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.open) + '</td>' +
        '<td class="dim">' + x.why.map(function (w) { return '<span class="cl-why">' + esc(w) + '</span>'; }).join('') + '</td>' +
        '<td><input class="inp cl-amt-inp" id="cla_' + i + '" type="text" value="' + def + '"></td>' +
        '<td><button class="btn sm" data-docclaim="' + esc(x.id) + '" data-inp="cla_' + i + '">认领</button></td>' +
        '</tr>';
    }).join('');

    var weak = (t.weak || []).map(function (x) {
      var def = Math.min(left, x.open);
      return '<tr>' +
        '<td>' + esc(x.party || '—') + '</td>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num">' + moneyFmt(x.open) + '<input type="hidden" id="claw_' + esc(x.id) + '" value="' + def + '"></td>' +
        '<td><button class="btn ghost sm" data-docclaim="' + esc(x.id) + '" data-inp="claw_' + esc(x.id) + '">认领</button></td>' +
        '</tr>';
    }).join('');

    // v102：这笔钱可能压根不是还款，而是「零星收入」的实收 —— 给收入单也留一个认领入口
    var incRows = ((t.income && t.income.list) || []).map(function (x, i) {
      var def2 = Math.min(left, x.open);
      return '<tr>' +
        '<td>' + esc(x.party || '—') + '</td>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.open) + '</td>' +
        '<td class="dim">' + (x.why || []).map(function (w) { return '<span class="cl-why">' + esc(w) + '</span>'; }).join('') + '</td>' +
        '<td><input class="inp cl-amt-inp" id="cli_' + i + '" type="text" value="' + def2 + '"></td>' +
        '<td><button class="btn sm" data-incclaim="' + esc(x.id) + '" data-inp="cli_' + i + '">认成实收</button></td>' +
        '</tr>';
    }).join('');
    var incBlock = incRows
      ? '<div class="rpt-head mt"><h3>或者，这是零星收入的实收</h3><span>钱到了、单也开了，直接把这条流水挂到收入单上</span></div>' +
        '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>对方</th><th>单据日期</th>' +
        '<th class="num">收入单金额</th><th class="num">还没收到</th><th>为什么推荐</th><th class="num">认领金额</th><th></th></tr></thead><tbody>' +
        incRows + '</tbody></table></div>'
      : '';

    // v46：这笔钱压根没有对应的单（预收/预付）时，给它一个正经的去处
    var ppTag = (FB.prepaidTagOf && FB.prepaidTagOf(f)) || '';
    var ppKind = isPay ? 'pfd' : 'adv';
    var ppName = isPay ? '预付' : '预收';
    var ppBlock = (left > 0.005)
      ? '<div class="pp-box">' + (ppTag
          ? '<b>这笔已记成' + (ppTag === 'adv' ? '预收款项' : '预付账款') + '</b>：钱' + (isPay ? '付' : '收') + '了、单还没开，先挂在' +
            (ppTag === 'adv' ? '负债（欠客户货）' : '资产（等着收货/服务）') + '上。等单子录进来，直接在上面认领，标记会自动去掉。' +
            '<button class="btn ghost sm" data-ppclear="1">取消' + ppName + '标记</button>'
          : '<b>这笔钱没有对应的单？</b>把它记成' + ppName + '，资产负债表上就会' +
            (isPay ? '多一行「预付账款」（资产）' : '多一行「预收款项」（负债）') +
            '，「钱在哪」也不会再显示成一笔没有出处的现金。' +
            '<button class="btn sm" data-ppmark="' + ppKind + '">记成' + ppName + '</button>') +
        '</div>'
      : '';

    var body = head + ppBlock +
      (fc.list.length
        ? '<div class="rpt-head mt"><h3>这笔流水已经认过的</h3><span>认错了点「撤销」，未结余额会还回去</span></div>' +
          '<div class="preview-table"><table class="data compact"><thead><tr><th>认领时间</th><th>单据对方</th><th class="num">金额</th><th></th></tr></thead><tbody>' +
          claimRows + '</tbody></table></div>'
        : '') +
      (t.list.length
        ? '<div class="rpt-head mt"><h3>对得上的' + docWord + '</h3><span>按名字 / 金额匹配，越靠前越可信</span></div>' +
          '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>对方</th><th>单据日期</th>' +
          '<th class="num">单据金额</th><th class="num">未结</th><th>为什么推荐</th><th class="num">认领金额</th><th></th></tr></thead><tbody>' +
          cand + '</tbody></table></div>'
        : '<p class="me-hint">没有<b>明确</b>对得上的' + docWord + '（名字或金额对得上才算）。可能是这笔钱还没开单（预收/预付），也可能是单子还没录进来。' +
          '另外，这笔流水的摘要里没有出现任何' + (isPay ? '供应商' : '客户') + '的名字 —— 记流水时把名字写进摘要有用，' +
          '比如「收 ' + (isPay ? '某供应商' : '某客户') + ' 货款」，系统就能自动认出是哪张单。</p>') +
      incBlock +
      (weak
        ? '<div class="rpt-head mt"><h3>本月还没结的其他' + docWord + '（仅供参考）</h3><span>没有明确证据，认之前自己核一下</span></div>' +
          '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>对方</th><th>单据日期</th>' +
          '<th class="num">单据金额</th><th class="num">未结</th><th></th></tr></thead><tbody>' + weak + '</tbody></table></div>'
        : '') +
      '<p class="adv-note">认领金额默认取「流水剩余」和「单据未结」里小的那个，可以改小做部分认领。' +
      '认完这笔流水还有剩余，可以接着认到别的单上。<br>' +
      '整笔撤销用 Ctrl+Z（认领是一次两边同时改的操作，撤销也会两边一起退）。</p>';

    var mask = modal({
      eyebrow: '认领', title: '这笔钱认到哪张单上',
      sub: isPay ? '付款流水 → 应付单' : '收款流水 → 应收单，或认成零星收入的实收',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        /* v100：一笔钱分给好几张单，一次提交、一条撤销 */
        (t.list.length ? '<button class="btn primary" id="clMulti" disabled>一次确认（¥0）</button>' : '')
    });
    (function initMulti() {
      var btn = mask.querySelector('#clMulti');
      if (!btn) return;
      var rows = t.list.map(function (x, i) { return { doc: x, inp: mask.querySelector('#cla_' + i) }; });
      var refresh = function () {
        var sum = 0, n = 0;
        rows.forEach(function (r) {
          if (!r.inp) return;
          var v = numInput(r.inp.value);
          if (v > 0.005) { sum += v; n++; }
        });
        sum = Math.round(sum * 100) / 100;
        btn.disabled = !(sum > 0.005) || sum > left + 0.005;
        btn.textContent = '一次确认' + (n ? '（¥' + moneyFmt(sum) + '／' + n + ' 张）' : '（¥0）');
        if (sum > left + 0.005) btn.textContent = '合计超过 ¥' + moneyFmt(left) + '，改小点';
      };
      rows.forEach(function (r) { if (r.inp) r.inp.addEventListener('input', refresh); });
      refresh();
      btn.addEventListener('click', function () {
        var allocs = [];
        rows.forEach(function (r) {
          if (!r.inp) return;
          var v = numInput(r.inp.value);
          if (v > 0.005) allocs.push({ docId: r.doc.id, take: v, settleParty: String(f.party || '') });
        });
        if (!allocs.length) { toast('先填要冲的金额', 'warn'); return; }
        var res = FB.settle(flowId, allocs);
        if (!res.ok) { toast(res.msg || '核销失败', 'err'); return; }
        toast('已核销 ' + moneyFmt(res.total) + '，冲 ' + res.count + ' 张单' +
          (res.agentSum > 0.005 ? '（其中代收代付 ' + moneyFmt(res.agentSum) + '）' : '') +
          (res.left > 0.005 ? '，还剩 ' + moneyFmt(res.left) + ' 可分配' : '，这笔钱分配完了'), 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    })();
    Array.prototype.forEach.call(mask.querySelectorAll('[data-docclaim]'), function (b) {
      b.addEventListener('click', function () {
        var docId = b.getAttribute('data-docclaim');
        var inp = document.getElementById(b.getAttribute('data-inp'));
        var amt = inp ? numInput(inp.value) : null;
        if (amt != null && !isFinite(amt)) amt = null;
        var r = FB.claimFlow(flowId, t.kind, docId, amt == null ? null : amt);
        if (!r.ok) { toast(r.msg || '认领失败', 'err'); return; }
        toast('已认领 ' + moneyFmt(r.take) + (r.left > 0.005 ? '，这笔流水还剩 ' + moneyFmt(r.left) : '，这笔流水认完了'), 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-incclaim]'), function (b) {
      b.addEventListener('click', function () {
        var docId = b.getAttribute('data-incclaim');
        var inp = document.getElementById(b.getAttribute('data-inp'));
        var amt = inp ? numInput(inp.value) : null;
        if (amt != null && !isFinite(amt)) amt = null;
        var r = FB.claimIncome(flowId, docId, amt == null ? null : amt);
        if (!r.ok) { toast(r.msg || '认领失败', 'err'); return; }
        toast('已认成收入单实收 ' + moneyFmt(r.take) + (r.left > 0.005 ? '，这笔流水还剩 ' + moneyFmt(r.left) : '，这笔流水认完了'), 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-ppmark]'), function (b) {
      b.addEventListener('click', function () {
        var r = FB.markPrepaid(flowId, b.getAttribute('data-ppmark'), t.flow.title || '');
        if (!r.ok) { toast(r.msg || '操作失败', 'err'); return; }
        toast(r.already ? '本来就记成' + ppName + '了' : '已记成' + ppName, 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-ppclear]'), function (b) {
      b.addEventListener('click', function () {
        var r = FB.unmarkPrepaid(flowId);
        if (!r.ok) { toast(r.msg || '操作失败', 'err'); return; }
        toast('已取消' + ppName + '标记', 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-unclaim]'), function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('撤销这次认领？单据的未结余额会还回去。')) return;
        var r = FB.unclaimFlow(flowId, b.getAttribute('data-kind'), b.getAttribute('data-unclaim'));
        if (!r.ok) { toast(r.msg || '撤销失败', 'err'); return; }
        toast('已撤销认领 ' + moneyFmt(r.take), 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    return mask;
  }
  function partyOfRec(r) { return FB.partyOf(r) || ''; }
