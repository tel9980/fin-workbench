  /* ---------------- v291：会计合规 ----------------
     四件以前没地方做的事，收在一个面板里：
     ① 该执行《小企业会计准则》还是《企业会计准则》—— 按工信部联企业〔2011〕300号划型 + 准则第二条三类排除项判定；
     ② 企业所得税纳税调整 —— 招待费 / 广宣费 / 公益性捐赠 / 罚款滞纳金 / 研发加计，按账面发生额自动算限额与调增调减；
     ③ 财务报表附注 —— 按《小企业会计准则》第八十六条（企业会计准则为第四十四条）的六项内容生成，可复制；
     ④ 会计政策变更与前期差错 —— 《小企业会计准则》第八十八条要求采用未来适用法并在附注披露，这里留台账。
     另附：附加税费按应交增值税拆城建税 / 教育费附加 / 地方教育附加，支持「六税两费」减半。 */
  function openAccounting(tab) {
    tab = tab || 'std';
    var curYear = String(ST.month || FB.latestMonth() || '').slice(0, 4) || '2026';

    function yearList() {
      var ys = {};
      (FB.MONTHS || []).forEach(function (m) { ys[String(m).slice(0, 4)] = true; });
      if (curYear) ys[curYear] = true;
      var list = Object.keys(ys).sort();
      return list.length ? list : [curYear];
    }

    var TABS = [
      { k: 'std', t: '准则适用性' },
      { k: 'tax', t: '纳税调整' },
      { k: 'notes', t: '报表附注' },
      { k: 'prior', t: '前期差错' },
      { k: 'surtax', t: '附加税费' }
    ];

    var mask = modal({
      eyebrow: '会计 · 合规与附注',
      title: '会计合规',
      sub: '准则适用性判定 · 企业所得税纳税调整 · 财务报表附注 · 会计政策变更与前期差错 · 附加税费明细',
      size: 'wide',
      body: '<div id="acTabs" class="tabs"></div><div id="acPane"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    function num(v) { return moneyFmt(+v || 0); }

    /* ---------- ① 准则适用性 ---------- */
    function stdPane() {
      var cur = FB.standardInfo();
      var inds = FB.standardIndustries();
      var opts = inds.map(function (x) {
        return '<option value="' + esc(x.name) + '">' + esc(x.name) + '</option>';
      }).join('');
      return '<div class="rpt-note-s">《小企业会计准则》第二条：只有符合《中小企业划型标准规定》的<b>小型企业</b>才能执行；' +
        '股票或债券公开交易、金融机构或具有金融性质、企业集团内的母公司或子公司，这三类一律不适用。' +
        '划型阈值按行业不同（工信部联企业〔2011〕300 号），下面按你填的数现算。</div>' +
        '<div class="rpt-note-s">当前执行：<b>' + esc(cur.name) + '</b>（' + esc(cur.code) + '）' +
        (cur.isASSE ? '　·　未计提减值、不计提递延所得税，符合小企业口径' : '　·　需要计提减值与递延所得税，本系统不代算，请另行核对') + '</div>' +
        '<div class="init-grid">' +
        '<div class="field"><label for="acInd">所属行业</label><select class="inp" id="acInd">' + opts + '</select></div>' +
        '<div class="field"><label for="acEmp">从业人员（人）</label><input class="inp num" id="acEmp" type="number" min="0" step="1"></div>' +
        '<div class="field"><label for="acRev">年营业收入（万元）</label><input class="inp num" id="acRev" type="number" min="0" step="0.01"></div>' +
        '<div class="field"><label for="acAst">资产总额（万元）</label><input class="inp num" id="acAst" type="number" min="0" step="0.01"></div>' +
        '</div>' +
        '<label class="chk"><input type="checkbox" id="acListed"> 股票或债券公开交易</label>' +
        '<label class="chk"><input type="checkbox" id="acFin"> 金融机构或具有金融性质</label>' +
        '<label class="chk"><input type="checkbox" id="acGroup"> 企业集团内的母公司或子公司</label>' +
        '<div id="acStdOut"></div>' +
        '<div class="rpt-tools"><button class="btn primary sm" id="acStdApply">按判定结果设置执行准则</button></div>';
    }

    function paintStdOut() {
      var box = mask.querySelector('#acStdOut');
      if (!box) return;
      var ind = mask.querySelector('#acInd').value;
      var r = FB.standardCheck({
        industry: ind,
        employees: +mask.querySelector('#acEmp').value || 0,
        revenueWan: +mask.querySelector('#acRev').value || 0,
        assetsWan: +mask.querySelector('#acAst').value || 0,
        listed: mask.querySelector('#acListed').checked,
        financial: mask.querySelector('#acFin').checked,
        group: mask.querySelector('#acGroup').checked
      });
      var cls = r.canASSE ? 'ok' : 'warn';
      box.innerHTML = '<div class="ac-res ' + cls + '">' +
        '<div class="ac-res-h">判定：' + (r.canASSE ? '可执行《小企业会计准则》' : '应执行《企业会计准则》') + '</div>' +
        '<div class="ac-res-b">' + esc(r.reasons.join('；')) + '</div>' +
        '<div class="ac-res-b">建议：<b>' + esc(r.adviseName) + '</b>（按规模划为「' + esc(r.size) + '」' +
        (r.exclusions.length ? '；排除项：' + esc(r.exclusions.join('、')) : '') + '）</div>' +
        '</div>';
      box._advise = r.advise;
    }

    /* ---------- ② 纳税调整 ---------- */
    function taxPane(year) {
      var a;
      try { a = FB.taxAdjust(year); } catch (e) { return '<div class="rpt-note-s">算不出来：' + esc(e && e.message || e) + '</div>'; }
      var rows = a.items.map(function (it) {
        return '<tr><td>' + esc(it.name) + '</td>' +
          '<td class="num">' + num(it.actual) + '</td>' +
          '<td class="num">' + num(it.limit) + '</td>' +
          '<td class="num">' + (it.add ? num(it.add) : '—') + '</td>' +
          '<td class="num">' + (it.sub ? num(it.sub) : '—') + '</td>' +
          '<td class="muted">' + esc(it.note) + '</td></tr>';
      }).join('');
      var manRows = (a.manual || []).map(function (x) {
        return '<tr><td>' + esc(x.name) + '</td><td>' + (x.kind === 'sub' ? '调减' : '调增') + '</td>' +
          '<td class="num">' + num(x.amount) + '</td><td class="muted">' + esc(x.note || '') + '</td>' +
          '<td><button class="btn ghost sm" data-ac-del-manual="' + esc(x.id) + '">删除</button></td></tr>';
      }).join('');
      return '<div class="rpt-note-s">按 <b>' + esc(year) + '</b> 年的费用记录与营业收入自动测算，口径为《企业所得税法》及实施条例的法定扣除限额。' +
        '这里的限额是「账面发生额 → 税前可扣」的粗算，不替代汇算清缴（例如视同销售、跨年结转、优惠备案都没算）。</div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>项目</th><th class="num">账面发生额</th>' +
        '<th class="num">税前扣除限额</th><th class="num">调增</th><th class="num">调减</th><th>依据</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>项目</th><th>方向</th><th class="num">金额</th><th>说明</th><th></th></tr></thead>' +
        '<tbody>' + (manRows || '<tr><td colspan="5" class="muted">还没有手工调整项</td></tr>') + '</tbody></table></div>' +
        '<div class="init-grid">' +
        '<div class="field"><label for="acManName">手工调整项</label><input class="inp" id="acManName" type="text" placeholder="例如：跨期费用、免税收入"></div>' +
        '<div class="field"><label for="acManKind">方向</label><select class="inp" id="acManKind">' +
        '<option value="add">调增（多交税）</option><option value="sub">调减（少交税）</option></select></div>' +
        '<div class="field"><label for="acManAmt">金额</label><input class="inp num" id="acManAmt" type="number" step="0.01" min="0"></div>' +
        '<div class="field"><label for="acManNote">说明</label><input class="inp" id="acManNote" type="text"></div>' +
        '</div>' +
        '<div class="rpt-tools"><button class="btn ghost sm" id="acManAdd">添加手工调整项</button></div>' +
        '<div class="ac-res"><div class="ac-res-h">应纳税所得额测算</div><div class="ac-res-b">' +
        '利润总额 ' + num(a.profitTotal) + '　+　纳税调增 ' + num(a.addTotal) + '　−　纳税调减 ' + num(a.subTotal) +
        '　=　<b>应纳税所得额 ' + num(a.taxable) + '</b></div>' +
        '<div class="ac-res-b">适用税率 ' + (Math.round(a.rate * 10000) / 100) + '%（' +
        (a.smallProfit ? '小型微利，实际税负 5%' : '一般税率 25%') + '）　·　<b>应纳税额 ' + num(a.tax) + '</b></div>' +
        '</div>';
    }

    /* ---------- ③ 报表附注 ---------- */
    function notesPane() {
      var n;
      try { n = FB.reportNotes(ST.month || FB.latestMonth()); } catch (e) { return '<div class="rpt-note-s">生成失败：' + esc(e && e.message || e) + '</div>'; }
      var body = n.sections.map(function (sec) {
        var inner;
        if (sec.rows) {
          inner = '<table class="rpt"><tbody>' + sec.rows.map(function (r) {
            if (r.text != null) return '<tr><td>' + esc(r.label) + '</td><td>' + esc(r.text) + '</td></tr>';
            return '<tr><td>' + esc(r.label) + '</td><td class="num">' + num(r.value) + '</td></tr>';
          }).join('') + '</tbody></table>';
        } else {
          inner = (sec.paras || []).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('');
        }
        return '<div class="ac-note"><div class="ac-note-h">' + esc(sec.title) + '</div>' + inner + '</div>';
      }).join('');
      var other = (FB.db.reports && FB.db.reports.notesOther) || '';
      return '<div class="rpt-note-s">按《' + esc(n.standard.name) + '》的附注要求生成，内容取自本系统已有数据；' +
        '没有数据的科目不会编造，缺什么会写明「本期无」。</div>' +
        '<div class="ac-note-wrap">' + body + '</div>' +
        '<div class="field"><label for="acNotesOther">其他需要说明的事项（进附注第六节）</label>' +
        '<textarea class="inp" id="acNotesOther" rows="3" placeholder="例如：本期无重大对外担保；本期无重大诉讼。">' + esc(other) + '</textarea></div>' +
        '<div class="rpt-tools"><button class="btn primary sm" id="acNotesCopy">复制纯文本附注</button>' +
        '<button class="btn ghost sm" id="acNotesSave">保存「其他事项」</button></div>';
    }

    /* ---------- ④ 前期差错 ---------- */
    function priorPane() {
      var list = FB.priorChanges();
      var rows = list.map(function (x) {
        return '<tr><td>' + esc(x.year) + '</td>' +
          '<td>' + (x.kind === 'error' ? '前期差错' : (x.kind === 'estimate' ? '会计估计变更' : '会计政策变更')) + '</td>' +
          '<td>' + esc(x.desc) + '</td><td class="num">' + num(x.amount) + '</td>' +
          '<td>' + esc(x.method || '未来适用法') + '</td>' +
          '<td><button class="btn ghost sm" data-ac-del-prior="' + esc(x.id) + '">删除</button></td></tr>';
      }).join('');
      return '<div class="rpt-note-s">《小企业会计准则》第八十八条：会计政策变更、会计估计变更、前期差错更正，一律采用<b>未来适用法</b>，' +
        '不追溯调整，并在附注中披露。这里记台账，附注会自动带出。</div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>年度</th><th>类型</th><th>内容</th>' +
        '<th class="num">影响金额</th><th>方法</th><th></th></tr></thead><tbody>' +
        (rows || '<tr><td colspan="6" class="muted">还没有记录</td></tr>') + '</tbody></table></div>' +
        '<div class="init-grid">' +
        '<div class="field"><label for="acPrYear">年度</label><input class="inp num" id="acPrYear" type="number" value="' + esc(curYear) + '"></div>' +
        '<div class="field"><label for="acPrKind">类型</label><select class="inp" id="acPrKind">' +
        '<option value="policy">会计政策变更</option><option value="estimate">会计估计变更</option>' +
        '<option value="error">前期差错更正</option></select></div>' +
        '<div class="field"><label for="acPrDesc">内容</label><input class="inp" id="acPrDesc" type="text" placeholder="例如：折旧年限由 5 年改为 8 年"></div>' +
        '<div class="field"><label for="acPrAmt">影响金额</label><input class="inp num" id="acPrAmt" type="number" step="0.01"></div>' +
        '</div>' +
        '<div class="rpt-tools"><button class="btn primary sm" id="acPrAdd">登记</button></div>';
    }

    /* ---------- ⑤ 附加税费 ---------- */
    function surtaxPane() {
      var vat = 0;
      try {
        var vr = FB.vatReturn(ST.month || FB.latestMonth());
        if (vr) vat = +(vr.due != null ? vr.due : vr.line24) || 0;
      } catch (e) { vat = 0; }
      var d = FB.surtaxDetail(vat);
      return '<div class="rpt-note-s">以「应交增值税」为计税依据拆三项附加。城建税率按注册地：市区 7%、县城/镇 5%、其他 1%；' +
        '教育费附加 3%、地方教育附加 2%。「六税两费减半」打开后三项一起减半（财政部 税务总局公告 2023 年第 12 号，执行至 2027-12-31）。</div>' +
        '<div class="init-grid">' +
        '<div class="field"><label for="acVat">应交增值税</label><input class="inp num" id="acVat" type="number" step="0.01" value="' + esc(vat) + '"></div>' +
        '</div>' +
        '<div id="acSurtaxOut"></div>';
    }

    function paintSurtaxOut() {
      var box = mask.querySelector('#acSurtaxOut');
      if (!box) return;
      var v = +mask.querySelector('#acVat').value || 0;
      var d = FB.surtaxDetail(v);
      box.innerHTML = '<div class="preview-table"><table class="rpt"><thead><tr><th>项目</th><th class="num">税率</th>' +
        '<th class="num">金额</th></tr></thead><tbody>' +
        '<tr><td>城建税</td><td class="num">' + (Math.round(d.cityRate * 10000) / 100) + '%</td><td class="num">' + num(d.city) + '</td></tr>' +
        '<tr><td>教育费附加</td><td class="num">3%</td><td class="num">' + num(d.edu) + '</td></tr>' +
        '<tr><td>地方教育附加</td><td class="num">2%</td><td class="num">' + num(d.ledu) + '</td></tr>' +
        '<tr class="rpt-total"><td>合计' + (d.half ? '（已减半）' : '') + '</td><td class="num"></td><td class="num">' + num(d.total) + '</td></tr>' +
        '</tbody></table></div>';
    }

    function paneHTML() {
      if (tab === 'tax') return taxPane(curYear);
      if (tab === 'notes') return notesPane();
      if (tab === 'prior') return priorPane();
      if (tab === 'surtax') return surtaxPane();
      return stdPane();
    }

    function paint() {
      var tabsEl = mask.querySelector('#acTabs');
      tabsEl.innerHTML = TABS.map(function (t) {
        return '<button class="tab' + (t.k === tab ? ' on' : '') + '" data-ac-tab="' + t.k + '">' + esc(t.t) + '</button>';
      }).join('');
      mask.querySelector('#acPane').innerHTML = paneHTML();
      bindPane();
      if (tab === 'std') paintStdOut();
      if (tab === 'surtax') paintSurtaxOut();
    }

    function bindPane() {
      Array.prototype.forEach.call(mask.querySelectorAll('[data-ac-tab]'), function (b) {
        b.addEventListener('click', function () { tab = b.getAttribute('data-ac-tab'); paint(); });
      });

      if (tab === 'std') {
        ['#acInd', '#acEmp', '#acRev', '#acAst', '#acListed', '#acFin', '#acGroup'].forEach(function (sel) {
          var el = mask.querySelector(sel);
          if (el) el.addEventListener('input', paintStdOut);
          if (el) el.addEventListener('change', paintStdOut);
        });
        var apply = mask.querySelector('#acStdApply');
        if (apply) apply.addEventListener('click', function () {
          var box = mask.querySelector('#acStdOut');
          var adv = (box && box._advise) || 'ASSE';
          FB.setStandard(adv);
          toast('已设为：' + FB.standardInfo().name);
          paint();
        });
      }

      if (tab === 'tax') {
        var add = mask.querySelector('#acManAdd');
        if (add) add.addEventListener('click', function () {
          var res = FB.addTaxManual({
            year: curYear,
            name: mask.querySelector('#acManName').value,
            kind: mask.querySelector('#acManKind').value,
            amount: +mask.querySelector('#acManAmt').value || 0,
            note: mask.querySelector('#acManNote').value
          });
          if (!res || res.ok === false) { toast((res && res.msg) || '没填完整', 'warn'); return; }
          toast('已添加'); paint();
        });
        Array.prototype.forEach.call(mask.querySelectorAll('[data-ac-del-manual]'), function (b) {
          b.addEventListener('click', function () {
            FB.delTaxManual(b.getAttribute('data-ac-del-manual'));
            toast('已删除'); paint();
          });
        });
      }

      if (tab === 'notes') {
        var cp = mask.querySelector('#acNotesCopy');
        if (cp) cp.addEventListener('click', function () {
          var txt = FB.reportNotesText(ST.month || FB.latestMonth());
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () { toast('附注已复制'); }, function () { toast('复制失败，请手动选中', 'warn'); });
          } else {
            toast('这个浏览器不支持一键复制，请手动选中', 'warn');
          }
        });
        var sv = mask.querySelector('#acNotesSave');
        if (sv) sv.addEventListener('click', function () {
          FB.db.reports = FB.db.reports || {};
          FB.db.reports.notesOther = mask.querySelector('#acNotesOther').value || '';
          FB.save(true);
          toast('已保存'); paint();
        });
      }

      if (tab === 'prior') {
        var pa = mask.querySelector('#acPrAdd');
        if (pa) pa.addEventListener('click', function () {
          var res = FB.addPriorChange({
            year: mask.querySelector('#acPrYear').value,
            kind: mask.querySelector('#acPrKind').value,
            desc: mask.querySelector('#acPrDesc').value,
            amount: +mask.querySelector('#acPrAmt').value || 0
          });
          if (!res || res.ok === false) { toast((res && res.msg) || '没填完整', 'warn'); return; }
          toast('已登记'); paint();
        });
        Array.prototype.forEach.call(mask.querySelectorAll('[data-ac-del-prior]'), function (b) {
          b.addEventListener('click', function () {
            FB.delPriorChange(b.getAttribute('data-ac-del-prior'));
            toast('已删除'); paint();
          });
        });
      }

      if (tab === 'surtax') {
        var vi = mask.querySelector('#acVat');
        if (vi) { vi.addEventListener('input', paintSurtaxOut); vi.addEventListener('change', paintSurtaxOut); }
      }
    }

    paint();
    return mask;
  }
