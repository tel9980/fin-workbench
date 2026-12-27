  /* ---------------- 单据追溯（v7） ---------------- */
  var TR_LABEL = { create: '录入', settle: '收款冲销', apply: '冲销他人', bill: '开票', link: '派生收款单', fund: '资金流水' };
  function openTrace(kind, id) {
    var t = FB.traceOf(kind, id);
    if (!t) { toast('这条记录已经不存在了', 'warn'); return; }
    var rec = t.rec;
    var head =
      '<div class="tr-head">' +
      '<div class="tr-title"><b>' + esc(rec.title || rec.id) + '</b>' +
      '<span class="tr-meta">' + esc(FB.moduleName(kind)) + ' · ' + esc(String(rec.date || '').slice(0, 10)) +
      (rec.party ? ' · ' + esc(rec.party) : '') + '</span></div>' +
      '<div class="tr-amt">' + moneyFmt(rec.amount) +
      (rec.openAmt != null ? '<span class="tr-open">未结 ' + moneyFmt(rec.openAmt) + '</span>' : '') + '</div>' +
      '</div>';
    var list = t.events.length
      ? '<div class="tr-list">' + t.events.map(function (e) {
        return '<div class="tr-item tr-' + esc(e.type) + '">' +
          '<span class="tr-dot"></span>' +
          '<span class="tr-date">' + esc(String(e.at || '').slice(0, 10) || '—') + '</span>' +
          '<span class="tr-tag">' + esc(TR_LABEL[e.type] || e.type) + '</span>' +
          '<span class="tr-label">' + esc(e.label) + '</span>' +
          '<span class="tr-num">' + (e.amount == null ? '' : moneyFmt(e.amount)) + '</span>' +
          (e.ref ? '<button class="link-btn" data-tr="' + esc(e.ref.k) + '|' + esc(e.ref.id) + '">查看</button>' : '') +
          '</div>';
      }).join('') + '</div>'
      : '<div class="empty small"><p>这张单子还没有关联记录。</p></div>';
    modal({
      eyebrow: 'TRACE', title: '单据追溯', size: 'wide',
      sub: '一张单子前后牵扯了谁：谁冲的、冲了谁、开了几张票、生成了哪条流水。',
      body: head + list +
        '<div class="rpt-note">「收款冲销」= 别的收款单冲掉了这张应收；「冲销他人」= 这张单子冲掉了别人的应收/收入；' +
        '「派生收款单」= 收入单回款自动生成的收款单；「资金流水」= 报销付款自动记的资金台账。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-tr]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-tr').split('|');
        closeModal();
        if (p[0] !== kind) { ST.mod = p[0]; render(); }
        setTimeout(function () { openTrace(p[0], p[1]); }, 180);
      });
    });
  }

  /* ---------------- 客户与供应商（v7：往来单位档案） ---------------- */
  function openPartyProfile(name) {
    var dims = FB.PARTY_TAG_DIMS || [];
    var mk = modal({
      eyebrow: 'PARTY', title: name, sub: '把一个客户的账、标签、最近往来放在一页',
      size: 'wide',
      body: '<div id="pfBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function render() {
      var pf = FB.partyProfile(name);
      var pi = FB.partyInfoOf(name);
      pi.noBill = FB.isNoBill(name);
      var tagRows = dims.map(function (d) {
        var cur = pf.tags[d.k] || '';
        var vals = FB.partyTagValues(d.k);
        return '<label class="pf-f"><span class="pf-fk">' + esc(d.name) + '</span>' +
          '<input class="inp pf-in" data-ptag="' + esc(d.k) + '" list="dl_ptag_' + esc(d.k) + '" maxlength="20" ' +
          'placeholder="如 ' + esc(vals[0] || '未填') + '" value="' + esc(cur) + '">' +
          '<datalist id="dl_ptag_' + esc(d.k) + '">' +
          vals.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') +
          '</datalist></label>';
      }).join('');
      var recent = pf.recent.map(function (r) {
        return '<tr><td>' + esc(r.date) + '</td><td>' + esc(FB.moduleName(r.k)) + '</td>' +
          '<td>' + esc(r.title || '—') + '</td><td class="num">' + moneyFmt(r.amount) + '</td></tr>';
      }).join('') || '<tr><td colspan="4" class="dim">这个单位还没有任何单据</td></tr>';
      /* v286：客户信用额度 —— 填了额度，这里直接看到当前未结应收占了额度多少、超了没有 */
      var pc = null;
      try { pc = FB.partyCreditOf ? FB.partyCreditOf(name, ST.month) : null; } catch (e0) { pc = null; }
      var crHtml = '<div class="pf-tags"><div class="pf-tags-h">信用额度<span class="pf-tags-s">填了之后：首页、客户列表、月度复盘都会提醒「应收超额度」；不填 = 不设限</span></div>' +
        '<label class="pf-f"><span class="pf-fk">信用额度</span><input class="inp pf-in num" data-pinfo="creditLimit" maxlength="14" placeholder="元，如 50000（不填就是不管）" value="' + esc(pi.creditLimit || '') + '"></label>' +
        (pi.creditLimit && pc
          ? '<div class="pf-credit' + (pc.overLimit ? ' over' : '') + '">当前未结应收 <b>' + moneyFmt(pc.used) + '</b>（' + pc.openCount + ' 笔）' +
            ' · 额度 <b>' + moneyFmt(pc.limit) + '</b>' +
            (pc.overLimit ? ' · <i class="neg">超限 ' + moneyFmt(pc.over) + '</i>' : ' · 还剩 ' + moneyFmt(Math.max(0, pc.limit - pc.used))) +
            (pc.overdue ? ' · 其中逾期 ' + moneyFmt(pc.overdue) : '') + '</div>'
          : '') +
        '</div>';
      var body = '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>累计单据</span><b>' + pf.count + ' 笔 · ' + moneyFmt(pf.amount) + '</b></div>' +
        '<div><span>应收未结' + (pf.arOverdue ? '（其中逾期）' : '') + '</span><b>' + moneyFmt(pf.ar) +
        (pf.arOverdue ? ' <i class="neg">其中逾期 ' + moneyFmt(pf.arOverdue) + '</i>' : '') + '</b></div>' +
        '<div><span>应付未付</span><b>' + moneyFmt(pf.ap) + '</b></div>' +
        '</div>' +
        '<div class="pf-tags"><div class="pf-tags-h">分类标签<span class="pf-tags-s">用来在摘要里按渠道 / 行业 / 区域看，留空就是「未打标签」</span></div>' + tagRows + '</div>' +
        crHtml +
        '<div class="pf-tags"><div class="pf-tags-h">开票资料<span class="pf-tags-s">开票时直接抄；不开票的客户勾上，就不会天天提醒你「还有收入没开票」</span></div>' +
          '<label class="pf-f"><span class="pf-fk">税号</span><input class="inp pf-in" data-pinfo="taxNo" maxlength="30" placeholder="选填，如 91310000MA1FL…" value="' + esc(pi.taxNo) + '"></label>' +
          '<label class="pf-f"><span class="pf-fk">地址电话</span><input class="inp pf-in" data-pinfo="addr" maxlength="60" placeholder="选填" value="' + esc(pi.addr) + '"></label>' +
          '<label class="pf-f"><span class="pf-fk">开户行账号</span><input class="inp pf-in" data-pinfo="bank" maxlength="60" placeholder="选填" value="' + esc(pi.bank) + '"></label>' +
          // v70：这家默认几个点的票。填了以后，对账单导入时按它把含税额拆成收入 + 应交增值税
          '<label class="pf-f"><span class="pf-fk">默认税率</span><input class="inp pf-in num" data-pinfo="taxRate" maxlength="6" placeholder="如 13（%，不填就不拆税）" value="' + esc(pi.taxRate || '') + '"></label>' +
          '<label class="pf-nb"><input type="checkbox" id="pfNoBill"' + (pi.noBill ? ' checked' : '') + '> 这家不开票（收入照常按对账单确认）</label>' +
        '</div>' +
        (pf.ovCount ? '<div class="rpt-note">这个单位有 ' + pf.ovCount + ' 笔逾期，最长 ' + pf.maxDays + ' 天，平均已挂 ' + Math.round(pf.avgLeft) + ' 天。</div>' : '') +
        '<div class="ag-sec"><div class="ag-title">最近 ' + Math.min(pf.recent.length, 30) + ' 笔</div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>模块</th><th>事项</th><th class="num">金额</th></tr></thead><tbody>' + recent + '</tbody></table></div></div>';
      mk.querySelector('#pfBody').innerHTML = body;
      Array.prototype.forEach.call(mk.querySelectorAll('[data-pinfo]'), function (inp3) {
        inp3.addEventListener('change', function () {
          var fk = inp3.getAttribute('data-pinfo');
          var patch = {};
          patch[fk] = inp3.value;
          FB.setPartyInfo(name, patch);
          var fn = { taxNo: '税号', addr: '地址电话', bank: '开户行账号', taxRate: '默认税率', creditLimit: '信用额度' }[fk] || fk;
          toast(inp3.value ? '已保存「' + name + '」的' + fn : '已清空「' + name + '」的' + fn, 'ok');
          render();
        });
      });
      var nbEl = mk.querySelector('#pfNoBill');
      if (nbEl) nbEl.addEventListener('change', function () {
        FB.setNoBill(name, nbEl.checked);
        toast(nbEl.checked ? '已标记「' + name + '」不开票' : '已取消「' + name + '」的不开票标记', 'ok');
        render();
      });
      Array.prototype.forEach.call(mk.querySelectorAll('[data-ptag]'), function (inp2) {
        inp2.addEventListener('change', function () {
          var dk = inp2.getAttribute('data-ptag');
          FB.setPartyTag(name, dk, inp2.value);
          var dn = dk;
          dims.forEach(function (d) { if (d.k === dk) dn = d.name; });
          toast(inp2.value ? '已保存「' + name + '」的' + dn + '：' + inp2.value : '已清空「' + name + '」的' + dn, 'ok');
          render();
          if (ST.mod) render();
        });
      });
    }
    render();
  }

  function openParties() {
    var q = '';
    function render() {
    refreshChartColors();
      var book = FB.partyBook();
      var sug = FB.partySuggest();
      var kw = q.trim().toLowerCase();
      var list = kw ? book.filter(function (x) { return x.name.toLowerCase().indexOf(kw) >= 0; }) : book;
      var arT = 0, apT = 0;
      book.forEach(function (x) { arT += x.ar; apT += x.ap; });
      /* v286：信用额度 —— 每户的额度、占用、超限，一次算好放表里 */
      var crSum = FB.creditSummary ? FB.creditSummary(ST.month) : { count: 0, overCount: 0, overAmt: 0 };
      var crMap = {};
      if (FB.partyCreditList) {
        FB.partyCreditList(ST.month).list.forEach(function (c) { crMap[c.name] = c; });
      }
      var body =
        '<div class="pt-head">' +
        '<input class="inp" id="ptQ" placeholder="搜客户 / 供应商名称" value="' + esc(q) + '" style="max-width:240px">' +
        '<span class="pt-stat">共 <b>' + book.length + '</b> 户 · 应收余额 <b>' + moneyFmt(arT) + '</b> · 应付余额 <b>' + moneyFmt(apT) + '</b></span>' +
        '<button class="btn ghost sm" id="ptRecon">对账表</button>' +
        '<button class="btn ghost sm" id="ptCredit">信用额度' + (crSum.overCount ? '（超 ' + crSum.overCount + '）' : '') + '</button>' +
        '</div>' +
        (sug.length ? '<div class="pt-dupbox"><div class="pt-duptitle">疑似同一户（' + sug.length + ' 组）</div>' +
          sug.map(function (x, i) {
            return '<div class="pt-dup"><span class="pt-duptxt"><b>' + esc(x.a) + '</b> ↔ <b>' + esc(x.b) + '</b><i>' + esc(x.why) + '</i></span>' +
              '<span class="pt-dupact"><button class="btn ghost sm" data-merge="' + esc(x.a) + '|' + esc(x.b) + '">合并到「' + esc(x.b) + '」</button></span></div>';
          }).join('') + '</div>' : '<div class="pt-ok">没有发现重复的往来单位名称。</div>') +
        '<div class="pt-table-wrap"><table class="data pt-table"><caption class="sr-only">客户与供应商档案</caption>' +
        '<thead><tr><th scope="col">名称</th><th scope="col">标签</th><th scope="col">记录数</th><th scope="col">应收余额</th><th scope="col">信用额度</th><th scope="col">应付余额</th><th scope="col">累计金额</th><th scope="col">最近</th><th scope="col">操作</th></tr></thead><tbody>' +
        (list.length ? list.map(function (x) {
          var tg = FB.partyTagOf(x.name);
          var tgHtml = [tg.channel, tg.industry, tg.region].filter(function (v) { return v; })
            .map(function (v) { return '<span class="pf-tag">' + esc(v) + '</span>'; }).join('') || '<span class="dim">—</span>';
          var al = FB.aliasCountOf ? FB.aliasCountOf(x.name) : 0;
          var cr = crMap[x.name];
          var crCell = (cr && cr.limit)
            ? (cr.overLimit ? '<span class="neg">超 ' + moneyFmt(cr.over) + '</span>' : '') + '<span class="cr-lim">' + moneyFmt(cr.limit) + '</span>'
            : '<span class="dim">—</span>';
          return '<tr><td><button class="link-btn pt-name" data-pf="' + esc(x.name) + '">' + esc(x.name) + '</button>' +
            (al ? '<span class="pf-tag" title="这些老写法已并入本户">+ ' + al + ' 个别名</span>' : '') + '</td><td>' + tgHtml + '</td><td class="num">' + x.count + '</td>' +
            '<td class="num">' + (x.ar ? moneyFmt(x.ar) : '<span class="dim">—</span>') + '</td>' +
            '<td class="num">' + crCell + '</td>' +
            '<td class="num">' + (x.ap ? moneyFmt(x.ap) : '<span class="dim">—</span>') + '</td>' +
            '<td class="num">' + moneyFmt(x.amount) + '</td>' +
            '<td class="dim">' + (x.last || '—') + '</td>' +
            '<td><button class="link-btn" data-stmt="' + esc(x.name) + '">对账单</button></td></tr>';
        }).join('') : '<tr><td colspan="9"><div class="empty small"><p>没有匹配的往来单位。</p></div></td></tr>') +
        '</tbody></table></div>' +
        '<div class="pt-merge">' +
        '<span class="pt-merge-lbl">手动合并：把</span>' +
        '<select class="inp" id="ptFrom">' + book.map(function (x) { return '<option>' + esc(x.name) + '</option>'; }).join('') + '</select>' +
        '<span class="pt-merge-lbl">合并到</span>' +
        '<select class="inp" id="ptTo">' + book.map(function (x) { return '<option>' + esc(x.name) + '</option>'; }).join('') + '</select>' +
        '<button class="btn primary sm" id="ptMerge">合并</button></div>';
      modalBody(body);
      var qi = $('#ptQ');
      if (qi) {
        qi.addEventListener('input', function (e) { q = e.target.value; var pos = e.target.selectionStart; render(); var n = $('#ptQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
      }
      $$('[data-merge]').forEach(function (b) {
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-merge').split('|');
          doMerge(p[0], p[1]);
        });
      });
      $$('[data-stmt]').forEach(function (b) {
        b.addEventListener('click', function () {
          openPartyStatement(b.getAttribute('data-stmt'));
        });
      });
      $$('[data-pf]').forEach(function (b) {
        b.addEventListener('click', function () {
          openPartyProfile(b.getAttribute('data-pf'));
        });
      });
      var pm = $('#ptMerge');
      if (pm) pm.addEventListener('click', function () {
        var f = $('#ptFrom').value, t = $('#ptTo').value;
        if (f === t) { toast('源和目标是同一户', 'warn'); return; }
        doMerge(f, t);
      });
      var pr = $('#ptRecon');
      if (pr) pr.addEventListener('click', function () { openPartyRecon(render); });
      var pcrBtn = $('#ptCredit');
      if (pcrBtn) pcrBtn.addEventListener('click', function () { openCreditList(); });
    }
    function doMerge(from, to) {
      var dry = FB.partyMerge(from, to, true);
      if (!dry.changed) { toast('没有找到需要合并的记录', 'warn'); return; }
      if (!window.confirm('把「' + from + '」的 ' + dry.changed + ' 条记录全部改成「' + to + '」？\n影响模块：' + Object.keys(dry.mods).map(function (k) { return FB.moduleName(k); }).join('、'))) return;
      var r = FB.partyMerge(from, to);
      toast('已合并 ' + r.changed + ' 条记录', 'ok');
      render(); renderNav();
      if (ST.mod) render();
    }
    modal({
      eyebrow: 'ARCHIVE', title: '客户与供应商', size: 'wide',
      sub: '「华东商贸」和「华东商贸有限公司」现在自动算一户（公司后缀、括号、空格、全角都不算差别）；' +
        '写法差别太大但确属同一家（如「华东」和「华东商贸」），在这里合并 —— 合并会记下别名，以后导入自动归户。',
      body: '', footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    render();
  }

  /* ---------- v286：客户信用额度一览 ---------- */
  // 只看「还有多少应收没收回来」和「你给的额度」。超限 = 应收未结 > 额度；
  // 没填额度的客户不参与，免得把「还没设」变成「额度 0、全超」。
  function openCreditList() {
    var data = FB.partyCreditList ? FB.partyCreditList(ST.month) : { list: [], count: 0, overCount: 0, overAmt: 0 };
    var rows = data.list.map(function (c) {
      return '<tr><td><button class="link-btn" data-crpf="' + esc(c.name) + '">' + esc(c.name) + '</button></td>' +
        '<td class="num">' + moneyFmt(c.limit) + '</td>' +
        '<td class="num">' + moneyFmt(c.used) + '</td>' +
        '<td class="num">' + moneyFmt(Math.max(0, c.limit - c.used)) + '</td>' +
        '<td class="num">' + (c.overLimit ? '<b class="neg">超 ' + moneyFmt(c.over) + '</b>' : '—') + '</td>' +
        '<td class="num">' + (c.rate == null ? '—' : Math.round(c.rate * 1000) / 10 + '%') + '</td></tr>';
    }).join('') || '<tr><td colspan="6"><div class="empty small"><p>还没有客户填信用额度。点客户名称进档案，在「信用额度」填一个数就有了。</p></div></td></tr>';
    modal({
      eyebrow: 'CREDIT', title: '客户信用额度', size: 'wide',
      sub: '看「还欠多少没收回来」和「你给的额度」。超限 = 当月未结应收超过额度；没填额度的客户不参与——不填就是不设限。',
      body: '<div class="pt-stat" style="margin-bottom:8px">已设额度 <b>' + data.count + '</b> 户 · 超限 <b>' + data.overCount + '</b> 户' +
        (data.overCount ? '（超 ' + moneyFmt(data.overAmt) + '）' : '') + ' · 只算 ' + esc(U.mLabel(ST.month)) + ' 的未结应收</div>' +
        '<div class="pt-table-wrap"><table class="data pt-table"><caption class="sr-only">客户信用额度</caption>' +
        '<thead><tr><th scope="col">客户</th><th scope="col">信用额度</th><th scope="col">应收未结</th><th scope="col">剩余额度</th><th scope="col">超限</th><th scope="col">占用比例</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div>' +
        '<div class="rpt-note">额度在「客户档案」里填：客户与供应商 → 点客户名称 → 信用额度。应收未结取当月还没收回的应收单；逾期天数按单据到期日算。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-crpf]').forEach(function (b) {
      b.addEventListener('click', function () { openPartyProfile(b.getAttribute('data-crpf')); });
    });
  }

  /* ---------- v205：客户与供应商对账表（导出 → 填对账金额 → 导回） ---------- */
  function openPartyRecon(onDone) {
    var rows = FB.partyReconRows();
    var arT = 0, apT = 0;
    rows.slice(1).forEach(function (r) { arT += +r[1] || 0; apT += +r[2] || 0; });
    var body =
      '<p class="modal-text">一行一家往来单位。<b>「对账应收 / 对账应付」填的是对方对账单上的余额</b>：' +
      '这家还欠我们多少 / 我们还欠这家多少。只填跟对方对过账的那几家，没对的留空 —— 留空 = 这家不动；余额是 0 就填 0。' +
      '导回只调这家的未结余额（差额从当前账期 ' + U.mLabel(ST.month) + ' 起生效）：比账面小，从最老的未结单起逐张往下冲；' +
      '比账面大，新建一张「对账挂账」单据。不动单据金额、不进收入成本。</p>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="prExport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出对账表</button>' +
      '<button class="btn ghost sm" id="prImport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入对账金额</button>' +
      '<span class="adj-hint">先把表导出来，在 Excel 里填好「对账应收 / 对账应付」再导回来</span>' +
      '<input type="file" id="prFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar adj-bar2">' +
      '<button class="btn ghost sm" id="prPaste"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M6 3.5h4M4.5 3.5h-1v10h9v-10h-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 8h5M5.5 10.5h3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>从 Excel 粘贴</button>' +
      '<span class="adj-hint">复制「往来单位 / 对账应收 / 对账应付」三列（含表头）直接贴进来，不用先存文件</span>' +
      '</div>' +
      '<div class="paste-box" id="prBox" hidden>' +
      '<div class="paste-head">粘贴区<span>从 Excel 选中三列复制，Ctrl+V 贴到这里</span></div>' +
      '<textarea id="prTa" class="paste-ta" placeholder="往来单位\t对账应收\t对账应付"></textarea>' +
      '<div class="paste-foot"><button class="btn primary sm" id="prGo">解析并导入</button><span class="paste-msg" id="prMsg"></span></div>' +
      '</div>' +
      '<div class="arap-sum">' +
      '<div><span>往来单位</span><b>' + (rows.length - 1) + '</b></div>' +
      '<div><span>账面应收合计</span><b>' + moneyFmt(arT) + '</b></div>' +
      '<div><span>账面应付合计</span><b>' + moneyFmt(apT) + '</b></div></div>' +
      '<div class="preview-table arap-table"><table><thead><tr>' +
      ['往来单位', '应收余额', '应付余额', '对账应收', '对账应付'].map(function (x) { return '<th>' + x + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      rows.slice(1).slice(0, 20).map(function (r) {
        return '<tr><td>' + esc(r[0]) + '</td><td class="num">' + moneyFmt(r[1]) + '</td><td class="num">' + moneyFmt(r[2]) + '</td>' +
          '<td class="num dim">—</td><td class="num dim">—</td></tr>';
      }).join('') +
      '</tbody></table><div class="preview-more">共 ' + (rows.length - 1) + ' 家往来单位，此处预览前 20 家；完整数据请导出 Excel</div></div>';

    var mask = modal({
      eyebrow: '对账', title: '客户与供应商对账表',
      sub: '按对账单上的余额批量导入 / 导出（一行一家）', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#prExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        var ws = XL().utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 22 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 20 }];
        XL().utils.book_append_sheet(wb, ws, '往来对账');
        writeXlsx(wb, '客户与供应商对账表_' + ST.month + '.xlsx');
        toast('已导出 ' + (rows.length - 1) + ' 家往来单位的对账表');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#prImport').addEventListener('click', function () {
      mask.querySelector('#prFile').click();
    });

    function applyRecon(aoa) {
      if (!aoa || !aoa.length) { toast('没有可导入的内容', 'warn'); return; }
      var r = FB.importPartyRecon(aoa, { month: ST.month });
      var msg = '核对 ' + r.matched + ' 家，调整 ' + r.adjusted + ' 家' +
        (r.created ? '（新建对账挂账 ' + r.created + ' 条）' : '') +
        (r.unchanged ? '；' + r.unchanged + ' 家对账数和账面一样，没动' : '') +
        (r.skipped ? '；' + r.skipped + ' 行没填对账金额，已跳过' : '') +
        '\n应收净变动 ' + moneyFmt(r.arDelta) + '，应付净变动 ' + moneyFmt(r.apDelta);
      if (r.errors && r.errors.length) msg += '\n\n以下行有问题：\n' + r.errors.slice(0, 20).join('\n');
      if (r.errors && r.errors.length) alert(msg);
      if (r.adjusted || r.created) {
        closeModal(mask);
        if (onDone) onDone();
        render();
        toast('对账已导入：调整 ' + r.adjusted + ' 家' + (r.created ? '，新建挂账 ' + r.created + ' 条' : ''), 'ok');
      } else {
        toast(r.errors && r.errors.length ? '没有导入：' + r.errors[0] : '没有需要调整的家', 'warn');
      }
    }

    mask.querySelector('#prPaste').addEventListener('click', function () {
      var box = mask.querySelector('#prBox');
      box.hidden = !box.hidden;
      if (!box.hidden) mask.querySelector('#prTa').focus();
    });
    mask.querySelector('#prTa').addEventListener('input', function () {
      var aoa = textToAoa(this.value);
      mask.querySelector('#prMsg').textContent = aoa ? '解析到 ' + Math.max(0, aoa.length - 1) + ' 行' : '';
    });
    mask.querySelector('#prGo').addEventListener('click', function () {
      applyRecon(textToAoa(mask.querySelector('#prTa').value));
    });
    mask.querySelector('#prFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = readWorkbook(rd.result, f && f.name);
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { alert('文件是空的'); return; }
          applyRecon(aoa);
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });
  }

  /* ---------- v64 股东版月报一页纸 ---------- */
  // 一页纸的样式：屏幕和打印共用一份，打印时只留这张纸（弹窗其余部分不进纸）
  var SHEET_CSS = [
    '.sx-paper{background:#fff;color:#1c1c1e;padding:26px 30px;border-radius:6px;font-size:12.5px;line-height:1.6}',
    '.sx-top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1c1c1e;padding-bottom:10px}',
    '.sx-eyebrow{font-size:10px;letter-spacing:.18em;color:#8a8a8e}',
    '.sx-title{font-size:19px;font-weight:700;margin-top:2px}',
    '.sx-sub{font-size:11px;color:#6b6b70;margin-top:3px}',
    '.sx-brand{font-size:11px;color:#8a8a8e;white-space:nowrap;padding-top:4px}',
    '.sx-kpi{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0 4px}',
    '.sx-kpi-c{border:1px solid #e3e3e6;border-radius:6px;padding:9px 11px}',
    '.sx-kpi-c span{display:block;font-size:11px;color:#6b6b70}',
    '.sx-kpi-c b{display:block;font-size:18px;font-variant-numeric:tabular-nums;margin:3px 0 1px}',
    '.sx-kpi-c b.pos{color:#1f7a45}.sx-kpi-c b.neg{color:#b4342b}',
    '.sx-kpi-c i{font-style:normal;font-size:10.5px;color:#8a8a8e}',
    '.sx-cols{display:grid;grid-template-columns:1.05fr .95fr;gap:18px;margin-top:12px}',
    '.sx-cols h4,.sx-concl h4{font-size:12px;font-weight:700;margin:12px 0 6px;padding-left:7px;border-left:3px solid #1c1c1e}',
    '.sx-tbl{width:100%;border-collapse:collapse;font-size:11.5px}',
    '.sx-tbl th{text-align:left;font-weight:600;color:#6b6b70;border-bottom:1px solid #d8d8dc;padding:3px 4px}',
    '.sx-tbl td{padding:3.5px 4px;border-bottom:1px dotted #e8e8ea}',
    '.sx-tbl td.num,.sx-tbl th.num{text-align:right;font-variant-numeric:tabular-nums}',
    '.sx-tbl tr.sx-strong td{font-weight:700;border-top:1px solid #d8d8dc}',
    /* v200：股东版里也能点 —— 老板问「这 125 万收入是哪几笔」，就在这一页点开 */
    '.sx-tbl tr[data-drill]{cursor:pointer}',
    '.sx-tbl tr[data-drill]:hover td{background:#f1f7fd}',
    '.sx-go{color:#9aa4b2;margin-left:4px;font-size:10px}',
    '.sx-kpi-c[data-drill]{cursor:pointer}',
    '.sx-kpi-c[data-drill]:hover{border-color:#b9d3ee;background:#f7fbff}',
    '.sx-bars{display:flex;flex-direction:column;gap:5px;margin-bottom:4px}',
    '.sx-bar{display:grid;grid-template-columns:68px 1fr 78px 34px;gap:7px;align-items:center;font-size:11px}',
    '.sx-bar-lab{color:#4a4a4f}',
    '.sx-bar-track{height:9px;background:#efeff1;border-radius:4px;overflow:hidden}',
    '.sx-bar-track i{display:block;height:100%;background:#3a3a3f}',
    '.sx-bar:nth-child(1) .sx-bar-track i{background:#b4342b}',
    '.sx-bar-num{text-align:right;font-variant-numeric:tabular-nums}',
    '.sx-bar-pct{text-align:right;color:#8a8a8e}',
    '.sx-apnote{font-size:10.5px;color:#8a8a8e;margin-top:4px}',
    '.sx-concl{margin-top:14px;border-top:1px solid #e3e3e6;padding-top:8px}',
    '.sx-concl ul{margin:4px 0 0;padding-left:16px}',
    '.sx-line{margin:2px 0;font-size:12px}',
    '.sx-good{color:#1f7a45}.sx-warn{color:#8a5a00}.sx-bad{color:#b4342b}',
    '.sx-sign{display:flex;gap:28px;margin-top:16px;padding-top:8px;border-top:1px dashed #c8c8cc;font-size:11px;color:#6b6b70}',
    /* v196：报表可信度 —— 给股东看之前先看这一段，账对不上就别装作对得上 */
    '.sx-trust{margin:12px 0 2px;border:1px solid #e3e3e6;border-left:4px solid #8a8a8e;border-radius:5px;padding:9px 12px}',
    '.sx-trust.sx-trust-ok{border-left-color:#1f7a45}',
    '.sx-trust.sx-trust-warn{border-left-color:#c99a2e}',
    '.sx-trust.sx-trust-bad{border-left-color:#b4342b}',
    '.sx-trust-h{font-size:12px;font-weight:700;margin-bottom:5px}',
    '.sx-truth-tbl{font-size:11px}',
    '.sx-truth-tbl td.dim{color:#6b6b70;font-size:10.5px;line-height:1.45}',
    '.sx-truth-tbl td:first-child{width:132px;white-space:nowrap}',
    '.sx-truth-tbl td.num{width:118px;white-space:nowrap}',
    '.sx-ytd{font-size:10.5px;color:#6b6b70;margin-top:6px}',
    '@media print{body{margin:0;padding:0;background:#fff}.sx-paper{padding:0;border-radius:0;box-shadow:none}@page{size:A4;margin:14mm}}',
    /* v196：加了可信度、家底、现金桥三块之后，打印时压一压行高与字号，尽量还是落在一页里 */
    '@media print{.sx-paper{font-size:11px}.sx-kpi{margin:8px 0 2px}.sx-cols{margin-top:8px}' +
      '.sx-tbl td{padding:2.4px 4px}.sx-trust{margin:7px 0 2px;padding:7px 10px}' +
      '.sx-truth-tbl{font-size:10.5px}.sx-sign{margin-top:10px}.sx-go{display:none}}'
  ].join('');
  /* ---------- v64 股东版月报一页纸 ---------- */
  // 股东只问三件事：赚了多少、账上还有多少钱、外面还欠我多少。所以这一页只放这四个数 +
  // 利润摘要 + 账龄 + 欠款前五 + 一句话结论，别的都不放。能直接打印签字。
  function openShareholderSheet() {
    var m = ST.month;
    var sh = FB.shareholderSheet(m);
    var toneCls = { ok: 'sx-good', warn: 'sx-warn', bad: 'sx-bad' };
    var concl = sh.lines.map(function (l) {
      return '<li class="sx-line ' + (toneCls[l.tone] || '') + '">' + esc(l.text) + '</li>';
    }).join('');
    var maxAr = sh.arBuckets.reduce(function (a, x) { return Math.max(a, x.amount); }, 1) || 1;
    var arRows = sh.arBuckets.map(function (b) {
      var w = Math.round((b.amount / maxAr) * 100);
      return '<div class="sx-bar"><span class="sx-bar-lab">' + esc(b.label) + '</span>' +
        '<span class="sx-bar-track"><i style="width:' + w + '%"></i></span>' +
        '<span class="sx-bar-num">' + moneyFmt(b.amount) + '</span>' +
        '<span class="sx-bar-pct">' + U.pct(b.pct, 0) + '</span></div>';
    }).join('');
    var apRows = sh.apTop.length ? sh.apTop.map(function (x) {
      return '<tr><td>' + esc(x.party) + '</td><td class="num">' + moneyFmt(x.open) + '</td></tr>';
    }).join('') : '<tr><td colspan="2" class="dim">没有未结清的供应商</td></tr>';
    var custRows = sh.topCust.length ? sh.topCust.map(function (x, i) {
      return '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(x.party) + '</td><td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num">' + U.pct(sh.rev ? x.amount / sh.rev : 0, 0) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">本月还没有收入单据</td></tr>';

    /* v196：报表可信度（三表勾稽 / 权益可推导 / 利润→现金 / 未联动损益）—— 一页纸最前面那一格。
       老板问「这数靠得住吗」，以前这一页答不上来，现在答在纸面上。 */
    var tr = (FB.reportTruth ? FB.reportTruth(m) : null);
    var bsM = FB.balanceSheet(m);
    var cbM = FB.cashBridge(m);
    var ytd = FB.ytdRange ? FB.ytdRange(m) : null;
    var ytdIs = ytd ? FB.incomeStatementRange(ytd.from, ytd.to) : null;
    var truthHtml = '';
    if (tr) {
      truthHtml = '<div class="sx-trust sx-trust-' + tr.level + '">' +
        '<div class="sx-trust-h">报表可信度 · ' + esc(tr.headline) + '</div>' +
        '<table class="sx-tbl sx-truth-tbl"><tbody>' +
        tr.rows.map(function (r) {
          return '<tr><td>' + esc(r.label) + '</td><td class="num ' + (r.tone === 'ok' ? 'sx-good' : (r.tone === 'bad' ? 'sx-bad' : 'sx-warn')) + '">' +
            esc(r.value) + '</td><td class="dim">' + esc(r.note) + '</td></tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    var bsRows = [
      ['资产合计', bsM.totalAssets], ['负债合计', bsM.totalLiab],
      ['所有者权益', bsM.totalEquity],
      ['　其中：实收资本', bsM.paidIn], ['　其中：留存收益', bsM.retained],
      ['平衡差额（未联动损益）', bsM.equityAdjust]
    ].map(function (x, i) {
      return '<tr' + (i === 2 ? ' class="sx-strong"' : '') + '><td>' + esc(x[0]) + '</td><td class="num">' + moneyFmt(x[1]) + '</td></tr>';
    }).join('');
    var cbRows = cbM.terms.map(function (t) {
      return '<tr><td>' + esc(t.name) + '</td><td class="num">' + moneyFmt(t.amount) + '</td></tr>';
    }).join('') +
      '<tr class="sx-strong"><td>桥表合计</td><td class="num">' + moneyFmt(cbM.total) + '</td></tr>' +
      '<tr><td>现金实际净变动</td><td class="num">' + moneyFmt(cbM.cashNet) + '</td></tr>' +
      (cbM.balanced ? '' : '<tr><td>还差</td><td class="num sx-warn">' + moneyFmt(cbM.residual) + '</td></tr>');

    if (!document.getElementById('sxStyle')) {
      var st = document.createElement('style');
      st.id = 'sxStyle';
      st.textContent = SHEET_CSS;
      // 打印时单独再塞一份，弹窗内的样式在打印窗口里拿不到
      var st2 = document.createElement('style');
      st2.id = 'sheetPrintCss';
      st2.textContent = SHEET_CSS;
      st2.setAttribute('media', 'print');
      document.head.appendChild(st);
      document.head.appendChild(st2);
    }
    var sheet =
      '<div class="sx-paper" id="sxPaper">' +
        '<div class="sx-top"><div><div class="sx-eyebrow">SHAREHOLDER MONTHLY · 一页纸</div>' +
        '<div class="sx-title">' + (FB.bookName() ? esc(FB.bookName()) + ' · ' : '') + esc(sh.label) + '经营月报</div>' +
        '<div class="sx-sub">口径：' + esc(FB.basisLabel()) +
          (FB.basis() === 'cash' ? '（实收实付；对外报送请切权责发生制）' : '（收入按确认，不看钱到没到）') +
          ' · 金额单位：元 · 生成于 ' + esc(new Date().toLocaleDateString('zh-CN')) + '</div></div>' +
        '<div class="sx-brand">财务工作台</div></div>' +
        '<div class="sx-kpi">' +
          '<div class="sx-kpi-c" data-drill="rev"><span>营业收入<span class="sx-go">›</span></span><b>' + moneyFmt(sh.rev) + '</b><i>上月 ' + moneyFmt(FB.shareholderSheet(FB.prevMonth(m)).rev) + '</i></div>' +
          '<div class="sx-kpi-c"><span>净利润</span><b class="' + (sh.netProfit >= 0 ? 'pos' : 'neg') + '">' + moneyFmt(sh.netProfit) + '</b><i>净利率 ' + U.pct(sh.rev ? sh.netProfit / sh.rev : 0, 1) + '</i></div>' +
          '<div class="sx-kpi-c"><span>现金余额</span><b>' + moneyFmt(sh.cash) + '</b><i>' + (sh.cashDelta >= 0 ? '比上月末多 ' : '比上月末少 ') + moneyFmt(Math.abs(sh.cashDelta)) + '</i></div>' +
          '<div class="sx-kpi-c"><span>应收未收</span><b>' + moneyFmt(sh.arTotal) + '</b><i>其中逾期 ' + moneyFmt(sh.arOverdue) + '</i></div>' +
        '</div>' +
        (ytdIs ? '<div class="sx-ytd">' + esc(ytd.name || '本年累计') + '：营业收入 ' + moneyFmt(ytdIs.rev) +
          ' · 净利润 ' + moneyFmt(ytdIs.netProfit) + ' · 已含 ' + ytdIs.months + ' 个月</div>' : '') +
        truthHtml +
        (function () {
          var ex = FB.shareholderExtras ? FB.shareholderExtras(m) : { lines: [] };
          if (!ex.lines || !ex.lines.length) return '';
          return '<div class="sx-extra">' + ex.lines.map(function (ln) {
            return '<div class="sx-x sx-x-' + ln.level + '"><b>' + esc(ln.title) + '</b><span>' + esc(ln.text) + '</span></div>';
          }).join('') + '</div>';
        })() +
        '<div class="sx-cols">' +
          '<div class="sx-col">' +
            '<h4>钱是怎么赚的</h4>' +
            '<table class="sx-tbl"><tbody>' +
              '<tr data-drill="rev"><td>营业收入<span class="sx-go">›</span></td><td class="num">' + moneyFmt(sh.rev) + '</td></tr>' +
              '<tr data-drill="cost"><td>− 营业成本<span class="sx-go">›</span></td><td class="num">' + moneyFmt(sh.cost) + '</td></tr>' +
              '<tr class="sx-strong"><td>营业毛利</td><td class="num">' + moneyFmt(sh.gross) + '</td></tr>' +
              '<tr data-drill="period"><td>− 期间费用<span class="sx-go">›</span></td><td class="num">' + moneyFmt(sh.expense) + '</td></tr>' +
              '<tr data-drill="payroll"><td>　其中职工薪酬<span class="sx-go">›</span></td><td class="num dim">' + moneyFmt(sh.payroll) + '</td></tr>' +
              '<tr class="sx-strong"><td>净利润</td><td class="num">' + moneyFmt(sh.netProfit) + '</td></tr>' +
            '</tbody></table>' +
            '<h4>本月收入前五家</h4>' +
            '<table class="sx-tbl"><thead><tr><th>#</th><th>客户</th><th class="num">金额</th><th class="num">占比</th></tr></thead><tbody>' + custRows + '</tbody></table>' +
          '</div>' +
          '<div class="sx-col">' +
            '<h4>外面欠我多久（应收账龄）</h4>' +
            '<div class="sx-bars">' + arRows + '</div>' +
            '<h4>我欠供应商</h4>' +
            '<table class="sx-tbl"><thead><tr><th>供应商</th><th class="num">未付余额</th></tr></thead><tbody>' + apRows + '</tbody></table>' +
            '<div class="sx-apnote">共 ' + sh.apCount + ' 家 · 合计 ' + moneyFmt(sh.apTotal) + '（欠得越久越要先付，见「该付名单」）</div>' +
          '</div>' +
        '</div>' +
        '<div class="sx-cols">' +
          '<div class="sx-col"><h4>家底（截至 ' + esc(sh.label) + '）</h4>' +
            '<table class="sx-tbl"><tbody>' + bsRows + '</tbody></table>' +
            '<div class="sx-apnote">资产 − 负债 = 所有者权益；差额不为 0 说明有损益没挂到钱或往来上（见上方「报表可信度」）</div></div>' +
          '<div class="sx-col"><h4>利润怎么变成现金</h4>' +
            '<table class="sx-tbl"><tbody>' + cbRows + '</tbody></table>' +
            '<div class="sx-apnote">' + esc(cbM.note) + '</div></div>' +
        '</div>' +
        '<div class="sx-concl"><h4>一句话结论</h4><ul>' + concl + '</ul></div>' +
        '<div class="sx-sign"><span>制表：__________</span><span>复核：__________</span><span>日期：' + esc(new Date().toLocaleDateString('zh-CN')) + '</span></div>' +
      '</div>';

    modal({
      eyebrow: 'REPORT', title: '股东版月报 · ' + sh.label, size: 'wide',
      sub: '给不参与经营的人看的一页纸：赚了多少、账上多少钱、外面还欠多少。可直接打印或存 PDF；点带 › 的数字看它是哪几笔。',
      body: sheet,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="sxPrint">打印 / 存 PDF</button>',
      /* v200：这一页是给老板看的，他问「这 125 万收入是哪几笔」时应该当场点开，而不是再回报表页 */
      onMount: function (mask) {
        mask.addEventListener('click', function (e) {
          var dr = e.target.closest('[data-drill]');
          if (!dr) return;
          openReportDrill(m, m, dr.getAttribute('data-drill'));
        });
      }
    });
    var pb = document.getElementById('sxPrint');
    if (pb) pb.addEventListener('click', function () {
      var html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>' + esc(FB.bookName()) + ' ' + esc(sh.label) + '月报</title><style>' +
        document.getElementById('sheetPrintCss').textContent + '</style></head><body>' +
        document.getElementById('sxPaper').outerHTML + '</body></html>';
      var w = window.open('', '_blank');
      if (!w) { toast('浏览器拦了弹窗，允许后重试', 'warn'); return; }
      w.document.open(); w.document.write(html); w.document.close();
      setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 300);
    });
  }
