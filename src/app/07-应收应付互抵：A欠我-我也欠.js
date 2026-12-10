  /* ---------------- v80：智能认款 —— 先猜，再让人点头 ---------------- */
  /* 从银行流水/微信账单粘一批「钱」进来，系统按四档打分猜该冲哪几张单：
     同户一分不差 / 两三张合计正好 / 差额像抹零 / 金额对得上别家的单。
     分数低的行不自动采纳，人勾了才入账 —— 猜错比不猜更糟。 */
  function openSmartMatch() {
    var body = '<div class="fb-wrap">' +
      '<div class="fb-tools">' +
      '<button class="btn ghost sm" id="smDemo">填入示例</button>' +
      '<label class="btn ghost sm" for="smFile">选择文件…</label>' +
      '<input id="smFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
      '</div>' +
      '<p class="bc-tip">粘贴银行流水 / 微信账单的「收付、日期、金额、对方」。不用管对应哪张单 —— 先算一份建议，你看着改。</p>' +
      '<textarea id="smText" class="fb-text" spellcheck="false" placeholder="第一行是表头：\n方向\t日期\t金额\t往来单位\n收\t2026-08-15\t12000\t华东商贸\n付\t2026-08-16\t8000\t宏远五金\n收\t2026-08-18\t9258\t恒信实业"></textarea>' +
      '<div class="fb-opts">' +
      '<label class="chk"><input type="checkbox" id="smHigh" checked> 只采纳 85 分以上（一分不差 / 合计正好 / 像抹零）</label>' +
      '<label class="chk"><input type="checkbox" id="smFund" checked> 同时记资金流水</label>' +
      '<label class="chk"><input type="checkbox" id="smAccount"> 默认账户</label>' +
      '<select class="inp sm-acc" id="smAccName"></select>' +
      '</div>' +
      '<div id="smPreview" class="fb-preview"><div class="fb-empty">还没有数据。粘贴流水，或点「填入示例」看格式。</div></div>' +
      '</div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '智能认款',
      sub: '把一批钱丢进来，系统按同户优先、金额吻合度打分，猜该冲哪几张单。猜得准的自动勾上，拿不准的留给人看。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="smRun">按建议入账</button>'
    });
    var accNames = (FB.accountNames ? FB.accountNames() : []) || ['基本户'];
    var accSel = mask.querySelector('#smAccName');
    accSel.innerHTML = accNames.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('');

    function parse() {
      var txt = mask.querySelector('#smText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var head = String(lines[0]).split(sep).map(function (h) { return h.trim(); });
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      var pick = function (cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        for (var q = 0; q < names.length; q++) {
          for (var h in idx) if (String(h).indexOf(names[q]) === 0) return cells[idx[h]];
        }
        return '';
      };
      var out = [];
      for (var i = 1; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        var dTxt = pick(cells, ['方向', '收/付', '收支', '类型', 'dir']);
        var dir = /^收|收入|进|流入|回款/.test(dTxt) ? 'in' : (/^付|支|支出|出|流出/.test(dTxt) ? 'out' : 'in');
        out.push({
          dir: dir, date: pick(cells, ['日期', '交易日期', 'date']),
          amount: pick(cells, ['金额', '发生额', 'amount']),
          party: pick(cells, ['往来单位', '对方', '对方户名', '客户', '供应商', 'party']),
          note: pick(cells, ['摘要', '备注', '用途', 'note'])
        });
      }
      return out;
    }

    var lastMatched = [];
    function preview() {
      var rows = parse();
      var box = mask.querySelector('#smPreview');
      if (!rows.length) { box.innerHTML = '<div class="fb-empty">还没有数据。</div>'; lastMatched = []; return; }
      lastMatched = FB.smartMatch(rows, ST.month) || [];
      var high = mask.querySelector('#smHigh').checked;
      var head = '<tr><th><input type="checkbox" id="smAll"></th><th>#</th><th>方向</th><th>日期</th><th>往来单位</th><th class="ta-r">金额</th>' +
        '<th>置信</th><th>建议冲</th><th class="ta-r">冲后余</th><th>依据</th></tr>';
      var bodyRows = lastMatched.slice(0, 40).map(function (m, i) {
        var take = m.conf > 0 && (!high || m.conf >= 85);
        var cls = m.conf >= 85 ? 'ok' : (m.conf > 0 ? 'warn' : 'bad');
        return '<tr class="sm-row ' + cls + '" data-i="' + i + '">' +
          '<td><input type="checkbox" class="sm-ck"' + (take ? ' checked' : '') + (m.conf > 0 ? '' : ' disabled') + '></td>' +
          '<td>' + m.line + '</td><td>' + (m.dir === 'in' ? '收' : '付') + '</td>' +
          '<td>' + esc(FB.normDate(m.date) || m.date || '—') + '</td>' +
          '<td>' + esc(m.party || '—') + '</td>' +
          '<td class="ta-r">' + moneyFmt(m.amount) + '</td>' +
          '<td>' + (m.conf ? m.conf : '—') + '</td>' +
          '<td>' + (m.conf ? m.ids.length + ' 张 ' + moneyFmt(m.amt) : '找不到') + '</td>' +
          '<td class="ta-r">' + (m.conf ? moneyFmt(m.after) : '—') + '</td>' +
          '<td>' + esc(m.why) + '</td></tr>';
      }).join('');
      var picked = lastMatched.filter(function (m, i) { return m.conf > 0 && (!high || m.conf >= 85); }).length;
      box.innerHTML = '<div class="fb-count">读到 <b>' + rows.length + '</b> 行；能自动认上的 <b>' + picked + '</b> 行' +
        (lastMatched.length > 40 ? '（只显示前 40 行）' : '') + '。绿=可直接采纳，黄=要你看一眼，红=找不到对应单据</div>' +
        '<table><thead>' + head + '</thead><tbody>' + bodyRows + '</tbody></table>';
      var all = mask.querySelector('#smAll');
      if (all) all.addEventListener('change', function () {
        mask.querySelectorAll('.sm-ck').forEach(function (ck) { if (!ck.disabled) ck.checked = all.checked; });
      });
    }
    mask.querySelector('#smText').addEventListener('input', preview);
    mask.querySelector('#smHigh').addEventListener('change', preview);
    mask.querySelector('#smDemo').addEventListener('click', function () {
      mask.querySelector('#smText').value = [
        ['方向', '日期', '金额', '往来单位'].join('\t'),
        ['收', ST.month + '-05', '12000', '华东商贸'].join('\t'),
        ['收', ST.month + '-08', '9258', '恒信实业'].join('\t'),
        ['付', ST.month + '-10', '8000', '宏远五金'].join('\t')
      ].join('\n');
      preview();
    });
    mask.querySelector('#smRun').addEventListener('click', function () {
      var cks = Array.prototype.slice.call(mask.querySelectorAll('.sm-ck'));
      var rows = [];
      cks.forEach(function (ck) {
        if (!ck.checked) return;
        var tr = ck.closest('tr');
        var m = lastMatched[+tr.getAttribute('data-i')];
        if (!m || !m.conf) return;
        rows.push({
          dir: m.dir, date: FB.normDate(m.date) || (ST.month + '-01'), amount: m.amount,
          party: m.party, targets: m.ids, account: accSel.value,
          rate: '', note: '智能认款（' + m.conf + ' 分）'
        });
      });
      if (!rows.length) { toast('没有勾选任何一行', 'warn'); return; }
      var res = FB.flowBatch(rows, { fund: mask.querySelector('#smFund').checked, dedupe: true, tail: false });
      var msg = '入账 ' + (res.ok || 0) + ' 笔，冲销 ' + (res.settledN || 0) + ' 张单共 ' + moneyFmt(res.settledAmt || 0);
      if (res.leftoverTotal) msg += '；余款 ' + moneyFmt(res.leftoverTotal) + ' 留作预收预付';
      toast(msg, res.ok ? 'ok' : 'warn');
      closeModal(mask); render();
    });
    preview();
  }

  /* ---------------- 应收应付互抵：A 欠我、我也欠 A，同时对冲 ---------------- */
  /* v90：代收代付明细（12.10.md ③）
     A 付的是 B 的货款 —— 这种跨户冲销在单据上只留一个「代收/代付」标签，
     金额到底怎么来的，得有一张按结算方摊开的明细表，出问题才能对得上。 */
  function openAgentBook(month) {
    var m = month || ST.month;
    var state = { sp: '', bp: '' };
    function tbl() {
      var d = FB.agentDetails(m, { settleParty: state.sp, bizParty: state.bp });
      var h = '<div class="ab-sum">' +
        '<div><span>代收（别人替我们收）</span><b>' + moneyFmt(d.rows.filter(function (x) { return x.dir === 'in'; }).reduce(function (a, x) { return a + x.amount; }, 0)) + '</b></div>' +
        '<div><span>代付（别人替我们付）</span><b>' + moneyFmt(d.rows.filter(function (x) { return x.dir === 'out'; }).reduce(function (a, x) { return a + x.amount; }, 0)) + '</b></div>' +
        '<div><span>笔数</span><b>' + d.count + '</b></div>' +
        '</div>';
      if (!d.rows.length) {
        return h + '<div class="ab-empty">这个月没有跨户冲销（代收代付）。<br>常见场景：客户 A 付的其实是客户 B 的货款，付款时在「逐笔收付」里勾了 B 的单（跨户）。</div>';
      }
      h += '<table class="ab-tbl"><thead><tr><th>日期</th><th>类型</th><th>业务方（单子上的）</th><th>结算方（实际收付的）</th><th class="num">金额</th><th>单子摘要</th></tr></thead><tbody>';
      d.rows.forEach(function (x) {
        h += '<tr><td>' + esc(x.date || x.month) + '</td><td>' + x.kind + '</td><td>' + esc(x.bizParty || '—') + '</td>' +
          '<td class="ab-sp">' + esc(x.settleParty || '—') + '</td><td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td class="dim">' + esc(x.docTitle || '') + '</td></tr>';
      });
      h += '</tbody></table>';
      if (d.settleParties.length) {
        h += '<div class="ab-by">按结算方：' + d.settleParties.slice(0, 12).map(function (p) {
          return '<button class="ab-chip" data-sp="' + esc(p.party) + '">' + esc(p.party || '—') + ' ' + moneyFmt(p.amount) + '</button>';
        }).join(' ') + '</div>';
      }
      return h;
    }
    modal({
      eyebrow: 'CROSS-PARTY', title: '代收代付明细 · ' + m, size: 'wide',
      sub: '跨户冲销：单子记在 B 名下，钱却是 A 收/付的。这里按结算方摊开，出问题能直接对上人。',
      body: '<div class="ab-filter"><label>结算方 <input id="abSp" class="inp" placeholder="模糊匹配，如 张"></label>' +
        '<label>业务方 <input id="abBp" class="inp" placeholder="单子上的往来单位"></label>' +
        '<button class="btn ghost" id="abReset">清空筛选</button></div>' +
        '<div id="abTbl">' + tbl() + '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function refresh() {
      var box = document.getElementById('abTbl');
      if (box) box.innerHTML = tbl();
      bindChips();
    }
    function bindChips() {
      document.querySelectorAll('#abTbl .ab-chip').forEach(function (b) {
        b.addEventListener('click', function () {
          state.sp = b.dataset.sp || '';
          var sp = document.getElementById('abSp'); if (sp) sp.value = state.sp;
          refresh();
        });
      });
    }
    var sp = document.getElementById('abSp'), bp = document.getElementById('abBp');
    if (sp) sp.addEventListener('input', function () { state.sp = sp.value; refresh(); });
    if (bp) bp.addEventListener('input', function () { state.bp = bp.value; refresh(); });
    var rs = document.getElementById('abReset');
    if (rs) rs.addEventListener('click', function () {
      state.sp = ''; state.bp = '';
      if (sp) sp.value = ''; if (bp) bp.value = '';
      refresh();
    });
    bindChips();
  }

  function openContra() {
    var cands = (FB.contraCandidates ? FB.contraCandidates(ST.month) : []) || [];
    if (!cands.length) {
      toast('当前没有两边都还挂着的往来户，没得抵', 'warn');
      return;
    }
    var body = '<div class="fb-preview"><table><thead><tr><th></th><th>往来单位</th><th class="ta-r">应收未收</th><th class="ta-r">应付未付</th><th class="ta-r">可抵</th><th class="ta-r">抵后差额</th></tr></thead><tbody>' +
      cands.map(function (c, i) {
        return '<tr><td><input type="checkbox" class="pickone" value="' + esc(c.party) + '" data-cap="' + c.cap + '"></td><td>' + esc(c.party) +
          '</td><td class="ta-r">' + moneyFmt(c.rc) + '</td><td class="ta-r">' + moneyFmt(c.py) +
          '</td><td class="ta-r">' + moneyFmt(c.cap) + '</td><td class="ta-r">' + moneyFmt(c.gap) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="modal-text">勾选的户会按「两边较小的那个数」同时对冲。钱一分不动，只是两边的账一起减 —— 只做一边就会出现「我付了钱、应收还挂着」的假象。</p>';
    var mk = modal({
      eyebrow: '互抵', title: '应收应付对冲 · ' + ST.month, size: 'wide',
      sub: 'A 欠我 10 万、我也欠 A 8 万：两边同时对冲 8 万，剩我应收 2 万。',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="ctrRun">开始互抵</button>'
    });
    mk.querySelector('#ctrRun').addEventListener('click', function () {
      var picked = [];
      mk.querySelectorAll('.pickone').forEach(function (c) { if (c.checked) picked.push(c.value); });
      if (!picked.length) { toast('没有勾选', 'warn'); return; }
      var total = 0, failed = [];
      picked.forEach(function (p) {
        var r = FB.contraSettle(p, Infinity, ST.month);
        if (r.ok) total = Math.round((total + r.amount) * 100) / 100; else failed.push(p + '：' + r.why);
      });
      var msg = '互抵 ' + picked.length + ' 户，共冲 ' + moneyFmt(total);
      toast(msg + (failed.length ? '；' + failed.length + ' 户没抵成' : ''), failed.length ? 'warn' : 'ok');
      closeModal(mk); render();
    });
  }

  /* ---------------- 批量回款：一张回款清单挂多个客户 ---------------- */
  function openBatchCollect() {
    var list = FB.openCustomers('receivable');
    if (!list.length) { toast('当前没有可回款的应收余额', 'warn'); return; }
    var body = '<p class="bc-tip">按客户填本次回款金额，留空或填 0 表示这次不回。保存后每个有金额的客户各生成一条催收记录，并按「同客户优先、日期最早优先」自动冲销应收。</p>' +
      '<div class="bc-list">' + list.map(function (c, i) {
        return '<div class="bc-row" data-party="' + esc(c.party) + '">' +
          '<div class="bc-name"><b>' + esc(c.party) + '</b><span class="bc-sub">' + c.count + ' 笔应收 · 未收 <b>' + moneyFmt(c.open) + '</b></span></div>' +
          '<input type="text" class="bc-amt" inputmode="decimal" placeholder="本次回款，可写 12.5万" aria-label="' + esc(c.party) + ' 本次回款">' +
          '<button class="btn ghost sm" data-fill="' + i + '">全额</button>' +
          '</div>';
      }).join('') + '</div>' +
      '<div class="bc-foot">本次合计 <b id="bcTotal">¥0</b><span class="bc-sub" id="bcCount">尚未填写</span></div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '批量回款 · ' + U.mLabel(ST.month),
      sub: '一次记多个客户的回款，逐条自动冲销应收',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="bcSave">生成回款记录</button>'
    });
    var totalEl = mask.querySelector('#bcTotal'), cntEl = mask.querySelector('#bcCount');
    var refresh = function () {
      var sum = 0, n = 0;
      mask.querySelectorAll('.bc-amt').forEach(function (el) { var v = numInput(el.value); if (v > 0) { sum += v; n++; } });
      totalEl.textContent = moneyFmt(sum);
      cntEl.textContent = n ? n + ' 个客户待生成' : '尚未填写';
    };
    mask.addEventListener('input', refresh);
    mask.querySelectorAll('[data-fill]').forEach(function (b) {
      b.addEventListener('click', function () {
        var row = b.closest('.bc-row');
        var c = list[+b.getAttribute('data-fill')];
        row.querySelector('.bc-amt').value = String(c.open);
        refresh();
      });
    });
    mask.querySelector('#bcSave').addEventListener('click', function () {
      var made = 0, settledN = 0, settledAmt = 0;
      mask.querySelectorAll('.bc-row').forEach(function (row) {
        var amt = numInput(row.querySelector('.bc-amt').value);
        if (!(amt > 0)) return;
        var party = row.getAttribute('data-party');
        var rec = FB.addRecord('collect', {
          date: ST.month + '-01', title: party + ' 批量回款', party: party,
          dim: (FB.dims('collect')[0] || ''), amount: amt, recovered: amt, status: '已完成'
        }, { batch: true });
        made++;
        if (rec && rec.applied) { settledN += rec.applied.length; settledAmt += rec.settled || 0; }
      });
      if (!made) { toast('没有填写任何金额', 'warn'); return; }
      /* v79 性能：以前几百个客户逐条 addRecord，每条都全表重算一次回款合计，
         O(N²) —— 500 户实测 2.9 秒。批量标记后收尾统一重建一次。 */
      FB.afterBatch({ noSave: true });
      closeModal(mask);
      ST.page = 1;
      render();
      toast('已生成 ' + made + ' 条回款记录', 'ok');
      if (settledN) toast('自动冲销应收 ' + settledN + ' 笔，共 ' + moneyFmt(settledAmt), 'ok');
    });
  }

  /* v91：跨户对冲（客商相抵）——C 欠我 3,000、我欠 Z 2,000，两家说好抵掉，钱一动不动。
     以前只有「应收应付互抵」，要求同一个往来单位既是客户又是供应商；
     真实业务里经常是**两家不相干的户**之间抵（老板谈好了一起结），所以单独开一个面板。 */
  function openNetting() {
    var m = ST.month;
    var state = { rid: '', pid: '', same: true, amt: '' };
    var body =
      '<p class="bc-tip">选一张<b>没收完的应收</b>和一张<b>没付完的应付</b>，填抵扣金额（默认取两边未结里小的那个）。' +
      '对冲<b>不动任何现金</b>：不写流水、不改账户余额，只把两张单的未结额各减一笔。' +
      '撤销时两边一起回退。</p>' +
      '<div class="nt-pick">' +
        '<label class="nt-lb">应收单<select id="ntRc"></select></label>' +
        '<label class="nt-lb">应付单<select id="ntPy"></select></label>' +
      '</div>' +
      '<label class="nt-chk"><input type="checkbox" id="ntSame" checked> 只看同一家（应收的客户 = 应付的供应商）</label>' +
      '<div class="nt-pick">' +
        '<label class="nt-lb">抵扣金额<input type="text" id="ntAmt" inputmode="decimal" placeholder="可写 3,000"></label>' +
        '<label class="nt-lb">日期<input type="date" id="ntDate"></label>' +
      '</div>' +
      '<label class="nt-lb nt-wide">备注（记进台账，方便以后解释）<input type="text" id="ntNote" placeholder="如：与 Z 供应商谈好，C 的尾款直接抵掉"></label>' +
      '<div class="nt-pv" id="ntPv">选好两张单，这里会显示「最多能抵多少、抵完各剩多少」。</div>' +
      '<div class="nt-log"><h4>本月对冲台账</h4><div id="ntLog"></div></div>';
    var mask = modal({
      eyebrow: '抵账（钱不动）',
      title: '跨户对冲 · ' + U.mLabel(m),
      sub: '两张单互相抵掉，不发生实际收付',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="ntGo">确认对冲</button>'
    });

    var selRc = mask.querySelector('#ntRc'), selPy = mask.querySelector('#ntPy');
    var chkSame = mask.querySelector('#ntSame'), inpAmt = mask.querySelector('#ntAmt');
    var inpDate = mask.querySelector('#ntDate'), inpNote = mask.querySelector('#ntNote');
    var pv = mask.querySelector('#ntPv');

    function opt(g, label) {
      return '<option value="' + esc(g.id) + '">' + esc(label) + '</option>';
    }
    function fillRc() {
      var pool = FB.nettingPool('receivable', m);
      selRc.innerHTML = '<option value="">— 选一张应收 —</option>' + pool.map(function (r) {
        return opt(r, r.party + ' · ' + r.date + ' · ' + r.title + ' · 未收 ¥' + moneyFmt(r.open));
      }).join('');
      if (state.rid) selRc.value = state.rid;
    }
    function fillPy() {
      var pool = FB.nettingPool('payable', m);
      /* 「只看同一家」：选了应收就按那张单的客户筛；还没选，就只留「应收侧也有同名往来」的应付
         —— 不然默认下拉里全是永远抵不上的户，勾了这个开关等于没勾。 */
      if (chkSame.checked) {
        var rp = FB.nettingPool('receivable', m);
        var who = '';
        if (selRc.value) {
          var hit = rp.filter(function (x) { return String(x.id) === String(selRc.value); })[0];
          who = hit ? hit.party : '';
        }
        if (who) pool = pool.filter(function (p) { return norm(who) === norm(p.party); });
        else {
          var names = {};
          rp.forEach(function (x) { names[norm(x.party)] = 1; });
          pool = pool.filter(function (p) { return names[norm(p.party)]; });
        }
      }
      selPy.innerHTML = '<option value="">— 选一张应付 —</option>' + pool.map(function (r) {
        return opt(r, r.party + ' · ' + r.date + ' · ' + r.title + ' · 未付 ¥' + moneyFmt(r.open));
      }).join('');
      if (state.pid) selPy.value = state.pid;
    }
    function norm(x) { return String(x || '').replace(/[\s（）()·．.、,，]/g, '').toLowerCase(); }

    function draw() {
      var rid = selRc.value, pid = selPy.value;
      if (!rid || !pid) {
        pv.className = 'nt-pv';
        pv.innerHTML = rid ? '再选一张应付单。' : '先选一张应收单。';
        return;
      }
      var p = FB.nettingPreview(rid, pid);
      if (!p.ok) { pv.className = 'nt-pv bad'; pv.textContent = p.why || '这两张单不能对冲'; return; }
      if (!inpAmt.value) inpAmt.value = String(p.maxAmt);
      var amt = (function (v) { var n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return isFinite(n) ? n : 0; })(inpAmt.value);
      if (!(amt > 0.005)) amt = p.maxAmt;
      var ra = Math.round((p.recv.open - amt) * 100) / 100, pa = Math.round((p.pay.open - amt) * 100) / 100;
      pv.className = 'nt-pv' + (amt > p.maxAmt + 0.005 ? ' bad' : (p.sameParty ? '' : ' warn'));
      pv.innerHTML = '<div class="nt-pv-row"><b>最多能抵 ' + moneyFmt(p.maxAmt) + '</b>' +
        '<span>应收「' + esc(p.recv.party) + '」未收 ' + moneyFmt(p.recv.open) + ' → <b>' + moneyFmt(Math.max(0, ra)) + '</b></span>' +
        '<span>应付「' + esc(p.pay.party) + '」未付 ' + moneyFmt(p.pay.open) + ' → <b>' + moneyFmt(Math.max(0, pa)) + '</b></span></div>' +
        (amt > p.maxAmt + 0.005 ? '<div class="nt-hint">填的金额超过了上限，最多只能抵 ' + moneyFmt(p.maxAmt) + '。</div>' : '') +
        (p.warn ? '<div class="nt-hint">' + esc(p.warn) + '</div>' : '');
    }
    function drawLog() {
      var rows = FB.nettingLog(m), hint = '';
      /* 月份选在三月、却把抵扣日期填在今天，这笔就落到"今天"那个月了。
         本月查空时回退到最近 20 笔，并说明一句 —— 比只显示"本月没有"让人一头雾水好。 */
      if (!rows.length) {
        rows = FB.nettingLog('').slice(0, 20);
        if (rows.length) hint = '<div class="nt-hint">本月还没有对冲。下面是最近的记录（抵扣日期决定了它算哪个月）。</div>';
      }
      var box = mask.querySelector('#ntLog');
      if (!rows.length) { box.innerHTML = '<div class="ab-empty">还没有任何对冲记录。</div>'; return; }
      box.innerHTML = hint + '<table class="ab-tbl nt-tbl"><thead><tr><th>日期</th><th>应收方</th><th>应付方</th><th class="num">金额</th><th>备注</th><th></th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr class="' + (r.voided ? 'voided' : '') + '"><td>' + esc(r.date) + '</td><td>' + esc(r.partyR) + '</td><td>' + esc(r.partyP) + '</td>' +
            '<td class="num">' + moneyFmt(r.amount) + '</td><td>' + esc(r.note || '—') + '</td>' +
            '<td class="num">' + (r.voided ? '<span class="ab-chip">已撤销</span>' : '<button class="btn ghost sm" data-undo-nt="' + esc(r.id) + '">撤销这笔</button>') + '</td></tr>';
        }).join('') + '</tbody></table>';
      box.querySelectorAll('[data-undo-nt]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-undo-nt');
          var r = FB.unNetting(id);
          if (!r.ok) { toast(r.why || '撤销失败', 'warn'); return; }
          toast('已撤销这笔对冲 ¥' + moneyFmt(r.amount), 'ok');
          drawLog();
          draw();
          paintListRow('receivable'); paintListRow('payable');
        });
      });
    }
    function paintListRow() { try { go(ST.mod); } catch (e) { } }

    selRc.addEventListener('change', function () { state.rid = selRc.value; state.pid = ''; inpAmt.value = ''; fillPy(); draw(); });
    selPy.addEventListener('change', function () { state.pid = selPy.value; inpAmt.value = ''; draw(); });
    chkSame.addEventListener('change', function () { fillPy(); draw(); });
    inpAmt.addEventListener('input', draw);

    inpDate.value = (function () {
      var d = new Date();
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    })();

    mask.querySelector('#ntGo').addEventListener('click', function () {
      var r = FB.netting(selRc.value, selPy.value, inpAmt.value, inpDate.value, inpNote.value);
      if (!r.ok) { toast(r.why || '对冲失败', 'warn'); return; }
      toast('对冲 ¥' + moneyFmt(r.amount) + '：应收剩 ' + moneyFmt(r.recvAfter) + '、应付剩 ' + moneyFmt(r.payAfter), 'ok');
      state.rid = ''; state.pid = ''; inpAmt.value = ''; inpNote.value = '';
      fillRc(); fillPy(); draw(); drawLog();
      paintListRow();
    });

    fillRc(); fillPy(); draw(); drawLog();
  }

  /* 批量付款（v24）：应付侧的「批量回款」，一次填多个供应商的付款金额 */
  function openBatchPay() {
    var list = FB.openCustomers('payable');
    if (!list.length) { toast('当前没有可付款的应付余额', 'warn'); return; }
    var body = '<p class="bc-tip">按供应商填本次付款金额，留空或填 0 表示这次不付。保存后每个有金额的供应商各冲销一笔应付（同供应商优先、日期最早优先），并同时记一笔资金流出。</p>' +
      '<div class="bc-list">' + list.map(function (c, i) {
        return '<div class="bc-row" data-party="' + esc(c.party) + '">' +
          '<div class="bc-name"><b>' + esc(c.party) + '</b><span class="bc-sub">' + c.count + ' 笔应付 · 未付 <b>' + moneyFmt(c.open) + '</b></span></div>' +
          '<input type="text" class="bc-amt" inputmode="decimal" placeholder="本次付款，可写 12.5万" aria-label="' + esc(c.party) + ' 本次付款">' +
          '<button class="btn ghost sm" data-fill="' + i + '">全额</button>' +
          '</div>';
      }).join('') + '</div>' +
      '<div class="bc-foot">本次合计 <b id="bcTotal">¥0</b><span class="bc-sub" id="bcCount">尚未填写</span></div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '批量付款 · ' + U.mLabel(ST.month),
      sub: '一次记多个供应商的付款，逐条自动冲销应付',
      size: 'wide',
      body: body,
      footer: '<label class="bc-chk"><input type="checkbox" id="bcFund" checked> 同时登记资金流出</label>' +
        '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="bcSave">生成付款</button>'
    });
    var totalEl = mask.querySelector('#bcTotal'), cntEl = mask.querySelector('#bcCount');
    var refresh = function () {
      var sum = 0, n = 0;
      mask.querySelectorAll('.bc-amt').forEach(function (el) { var v = numInput(el.value); if (v > 0) { sum += v; n++; } });
      totalEl.textContent = moneyFmt(sum);
      cntEl.textContent = n ? n + ' 个供应商待生成' : '尚未填写';
    };
    mask.addEventListener('input', refresh);
    mask.querySelectorAll('[data-fill]').forEach(function (b) {
      b.addEventListener('click', function () {
        var row = b.closest('.bc-row');
        var c = list[+b.getAttribute('data-fill')];
        row.querySelector('.bc-amt').value = String(c.open);
        refresh();
      });
    });
    mask.querySelector('#bcSave').addEventListener('click', function () {
      var items = [];
      mask.querySelectorAll('.bc-row').forEach(function (row) {
        var amt = numInput(row.querySelector('.bc-amt').value);
        if (amt > 0) items.push({ party: row.getAttribute('data-party'), amount: amt });
      });
      if (!items.length) { toast('没有填写任何金额', 'warn'); return; }
      var fund = !!mask.querySelector('#bcFund').checked;
      var res = FB.doPayMany(items, ST.month, { fund: fund });
      closeModal(mask);
      ST.page = 1;
      render();
      if (!res.suppliers) { toast('没有可冲销的应付，本次未记账', 'warn'); return; }
      toast('已付款 ' + moneyFmt(res.total) + '，冲销 ' + res.applied.length + ' 笔应付（' + res.suppliers + ' 个供应商）', 'ok');
      if (res.funds) toast('已同时记 ' + res.funds + ' 笔资金流出', 'ok');
      if (res.missed.length) toast(res.missed.length + ' 个供应商没有可冲销的应付，已跳过', 'warn');
    });
  }

