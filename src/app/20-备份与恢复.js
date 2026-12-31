  /* ---------- v41 部门档案 ---------- */
  // 一张表把「部门到底有几个叫法」摊开：负责人就地改，近义名一键合并。
  // 合并只改「责任部门」（owner）；cost / payroll 的「业务对象/部门」（party）也改，
  // 因为这两处的 party 语义就是部门。fund / bankrec 的 party 是账户名，core 里已排除。
  function openOwners() {
    function bodyHTML() {
      var book = FB.ownerBook();
      var sug = FB.ownerSuggest();
      var withHead = book.filter(function (x) { return !!x.head; }).length;
      var totB = 0, totC = 0, totE = 0;
      book.forEach(function (x) { totB += x.budget; totC += x.cost; totE += x.expense; });
      var b =
        '<div class="dtx-top">' +
        '<span class="dtx-stat">共 <b>' + book.length + '</b> 个部门 · <b>' + withHead + '</b> 个写了负责人 · ' +
        '预算合计 <b>' + moneyFmt(totB) + '</b> · 部门成本 <b>' + moneyFmt(totC) + '</b> · 部门费用 <b>' + moneyFmt(totE) + '</b></span>' +
        '</div>' +
        (sug.length
          ? '<div class="dtx-dupbox"><div class="dtx-duptitle">疑似同一个部门（' + sug.length + ' 组）—— 合并后报表里才算一个部门</div>' +
            sug.map(function (x) {
              return '<div class="dtx-dup"><span class="dtx-duptxt"><b>' + esc(x.a) + '</b> ↔ <b>' + esc(x.b) + '</b><i>' + esc(x.why) + '</i></span>' +
                '<span class="dtx-dupact"><button class="btn ghost sm" data-omerge="' + esc(x.drop) + '|' + esc(x.keep) + '">合并到「' + esc(x.keep) + '」</button></span></div>';
            }).join('') + '</div>'
          : '<div class="dtx-ok">没有发现近义的部门名。</div>') +
        (book.length
          ? '<div class="dtx-wrap"><table class="data dtx-tbl"><caption class="sr-only">部门档案</caption>' +
            '<thead><tr><th scope="col">部门</th><th scope="col">负责人</th><th scope="col">记录数</th><th scope="col">预算</th><th scope="col">成本</th><th scope="col">费用</th><th scope="col">有数月份</th><th scope="col">最近</th></tr></thead><tbody>' +
            book.map(function (x) {
              return '<tr data-owner="' + esc(x.name) + '">' +
                '<td><b>' + esc(x.name) + '</b>' + (x.count ? '' : '<span class="dim"> · 仅在对照表里</span>') + '</td>' +
                '<td><input class="inp sm dtx-head" data-owner="' + esc(x.name) + '" value="' + esc(x.head || '') + '" placeholder="谁负责" maxlength="20"></td>' +
                '<td class="num">' + x.count + '</td>' +
                '<td class="num">' + (x.budget ? moneyFmt(x.budget) : '<span class="dim">—</span>') + '</td>' +
                '<td class="num">' + (x.cost ? moneyFmt(x.cost) : '<span class="dim">—</span>') + '</td>' +
                '<td class="num">' + (x.expense ? moneyFmt(x.expense) : '<span class="dim">—</span>') + '</td>' +
                '<td class="num">' + x.monthCount + '</td>' +
                '<td class="dim">' + (x.last || '—') + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : '<div class="dtx-ok">还没有任何带部门的数据。录预算、成本、费用时填「责任部门 / 业务对象·部门」，这里就会自动长出来。</div>') +
        '<div class="dtx-note">' +
        '<b>为什么要在意部门名写错</b>：报表里的「按部门」「责任预算」「预算执行」全是按这个字段分组的。' +
        '「产品中心」和「产品部」会被当成两个部门，各自算执行率 —— 合并之后才算一个。' +
        '合并会改历史记录里的部门字段（不可撤销，建议先「导出备份文件」）。' +
        '</div>';
      return b;
    }
    var mask = modal({
      eyebrow: '数据维护', title: '部门档案（把部门名对齐）',
      sub: '负责人就地改；近义部门名一键合并，合并后报表才算一个部门',
      size: 'wide', body: bodyHTML(),
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function rebind() {
      $$('.dtx-head', mask).forEach(function (inp) {
        inp.addEventListener('change', function () {
          var nm = inp.getAttribute('data-owner');
          var v = inp.value.trim();
          FB.setOwnerHead(nm, v);
          toast(v ? '「' + nm + '」的负责人已设为 ' + v : '已清空「' + nm + '」的负责人');
          render();
        });
      });
      $$('[data-omerge]', mask).forEach(function (b) {
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-omerge').split('|');
          var pre = FB.ownerMerge(p[0], p[1], true);
          if (!pre.changed) { toast('没有需要改的记录', 'warn'); return; }
          if (!window.confirm('把「' + p[0] + '」合并进「' + p[1] + '」？\n\n会改 ' + pre.changed + ' 条记录里的部门字段（' +
            Object.keys(pre.mods).map(function (k) { return (MOD[k] ? MOD[k].name : k) + ' ' + pre.mods[k]; }).join('、') +
            '）。合并不可撤销，建议先导出备份。')) return;
          var r = FB.ownerMerge(p[0], p[1]);
          toast('已合并 ' + r.changed + ' 条：' + p[0] + ' → ' + p[1]);
          mask.querySelector('.modal-body').innerHTML = bodyHTML();
          rebind();
          render();
        });
      });
    }
    rebind();
  }

  /* v135：哪一项对不上，大致该去哪个模块查 —— 只列有明确归属的，拿不准的不硬给按钮 */
  var REC_GO = {
    '1': 'receivable', '2': 'payable', '3': 'fund',
    '9': 'invoice', '10': 'tax', '11': 'receivable', '12': 'payable',
    '13': 'collect', '15': 'collect', '20': 'tax', '22': 'fund',
    '26': 'tax', '27': 'collect', '28': 'income', '29': 'payable'
  };
  /* v136：19/21 是「报表层面的差」，改的不是某张单，而是要去报表里看它差在哪；
     23 是资产处置、24 是对账单台账 —— 这三类给「看…」而不是「去处理」，措辞不同：
     前者是「去核对」，后者是「去看明白」。 */
  var REC_LOOK = {
    '19': { act: 'reports', label: '看报表' },
    '21': { act: 'reports', label: '看现金流量表' },
    '23': { mod: 'asset', label: '看固定资产' },
    '24': { act: 'stmtledger', label: '看对账单' }
  };
  function openReconcile() {
    var month = ST.month;
    var r = FB.reconcileCached(month);
    var rowHTML = function (it) {
      var cls = it.ok ? 'ok' : (it.kind === 'warn' ? 'warn' : 'bad');
      var icon = it.ok ? '✓' : (it.kind === 'warn' ? 'i' : '!');
      /* v271：提示项即使数值对得上也标「对得上」，但要带上「提示」两字，
         否则分组写「提示项 4 项」而每行写「对得上」，看不明白为什么列在这儿。 */
      var tag = it.ok ? (it.kind === 'identity' ? '恒成立' : (it.kind === 'warn' ? '对得上（提示）' : '对得上'))
        : (it.kind === 'warn' ? '提示' : '差 ' + moneyFmt(it.diff));
      return '<div class="rec-row ' + cls + '">' +
        '<span class="rec-icon">' + icon + '</span>' +
        '<span class="rec-no">' + it.no + '</span>' +
        '<span class="rec-name">' + esc(it.name) + '</span>' +
        '<span class="rec-num">' + moneyFmt(it.actual) + '</span>' +
        '<span class="rec-tag">' + tag + '</span>' +
        (it.note ? '<span class="rec-note">' + esc(it.note) + '</span>' : '') +
        (it.hint ? '<span class="rec-hint">' + esc(it.hint) + '</span>' : '') +
        (it.fix ? '<span class="rec-fix">处理：' + esc(it.fix) + '</span>' : '') +
        ((!it.ok && it.kind === 'fail' && REC_GO[String(it.no)])
          ? '<button class="btn xs ghost rec-go" data-go-mod="' + REC_GO[String(it.no)] + '">去处理</button>' : '') +
        ((!it.ok && (it.kind === 'fail' || it.kind === 'warn') && REC_LOOK[String(it.no)])
          ? '<button class="btn xs ghost rec-go" data-go-mod="' + (REC_LOOK[String(it.no)].mod || '') + '"'
            + (REC_LOOK[String(it.no)].act ? ' data-go-act="' + REC_LOOK[String(it.no)].act + '"' : '')
            + '>' + REC_LOOK[String(it.no)].label + '</button>' : '') +
        '</div>';
    };
    var crossRows = r.cross.map(rowHTML).join('');
    var warnRows = (r.warnAll || r.warns).map(rowHTML).join('');
    var idRows = r.identity.map(rowHTML).join('');
    var head = r.ok
      ? '<div class="rec-banner ok"><span class="rec-badge">✓</span><div><b>' + U.mLabel(month) + ' 跨模块核对 ' + r.cross.length + ' 项全部通过</b><p>' + (r.noData
        ? '本月还没有录业务，各项余额按上月结转，勾稽天然成立。'
        : '应收、应付、资金、三大报表之间完全对得上，数据可以直接对外用。') +
        ((r.warnAll || r.warns).length ? '另有 ' + (r.warnAll || r.warns).length + ' 条提示项（口径差异，不阻断出报表）。' : '') + '</p></div></div>'
      : '<div class="rec-banner bad"><span class="rec-badge">!</span><div><b>' + U.mLabel(month) + ' 有 ' + r.failedCross + ' 项对不上</b><p>下面标红的条目需要先核对再出报表。</p></div></div>';
    var body = head +
      '<div class="rec-group"><div class="rec-gtitle">跨模块核对 ' + r.cross.length + ' 项（不通过就要处理）</div>' +
      '<div class="rec-list">' + crossRows + '</div></div>' +
      ((r.warnAll || r.warns).length ? '<div class="rec-group"><div class="rec-gtitle">提示项 ' + (r.warnAll || r.warns).length + ' 项（口径差异，看明白即可，不阻断出报表）</div>' +
        '<div class="rec-list">' + warnRows + '</div></div>' : '') +
      '<div class="rec-group"><div class="rec-gtitle">定义性恒等 ' + r.identity.length + ' 项（表内算术，永远成立，列出来是为了确认口径）</div>' +
      '<div class="rec-list compact">' + idRows + '</div></div>' +
      '<p class="rec-foot">勾稽项说明：1–3 核对模块余额是否由明细推导，9–13 是单条记录的口径校验，15 核对收款冲销两头是否一致，' +
      '20 核对税种能否归类，22 核对自动生成的资金流水是否还有对应单据；4–8、16–18 是表内算术恒等，' +
      '不构成数据校验 —— 本工具不是复式记账，所有者权益取「资产 − 负债」的平衡数，' +
      '所以第 6 项永远成立，真正看数据对不对的是第 19 项「权益可推导性」与第 21 项「间接法核对」。</p>' +
      qualityHTML();
    var mask = modal({
      eyebrow: '账实相符',
      title: '数据勾稽校验',
      sub: '校验日期：' + U.mLabel(month) + '　|　共 ' + r.total + ' 项：跨模块核对 ' + r.cross.length +
        ' + 提示 ' + (r.warnAll ? r.warnAll.length : (r.warns.length || 0)) + ' + 定义性恒等 ' + r.identity.length,
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-act="rec-month" id="recPrev">上个月</button>' +
        '<button class="btn ghost" data-act="rec-month" id="recNext">下个月</button>' +
        (FB.unlinkedGuide(month).count ? '<button class="btn ghost" id="recGap">看差额是哪几笔</button>' : '') +
        '<button class="btn primary" data-close>知道了</button>'
    });
    var go = function (delta) {
      var i = U.mIdx(ST.month) + delta;
      if (i < 0 || i >= FB.MONTHS.length) return;
      ST.month = FB.MONTHS[i];
      closeModal(mask);
      openReconcile();
      render();
    };
    $$('.rec-go', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        closeModal(mask);
        var act136 = b.getAttribute('data-go-act');
        if (act136 === 'reports') { openReports(); return; }
        if (act136 === 'stmtledger') { openStmtLedger(ST.mod === 'payable' ? 'payable' : 'receivable'); return; }
        ST.mod = b.getAttribute('data-go-mod'); ST.page = 1; ST.q = ''; ST.sel = {};
        render();
      });
    });
    if (mask.querySelector('#recGap')) mask.querySelector('#recGap').addEventListener('click', function () {
      closeModal(mask);
      openGapGuide(month);
    });
    mask.querySelector('#recPrev').addEventListener('click', function () { go(-1); });
    mask.querySelector('#recNext').addEventListener('click', function () { go(1); });
  }

  /* 数据体检：结构性问题一把过筛，比逐条翻表快 */
  function qualityHTML() {
    var q = FB.dataQuality(40);
    var head = '<div class="q-head"><h4>数据体检</h4><span class="q-sub">全库 ' + q.checked + ' 条记录，检查日期格式、金额合法性、数值符号与重复录入</span></div>';
    if (q.ok) return '<div class="q-wrap"><div class="q-head"><h4>数据体检</h4><span class="q-sub">全库 ' + q.checked + ' 条记录，未发现结构性问题</span></div>' +
      '<div class="q-ok">✓ 日期、金额、符号、重复项全部干净</div></div>';
    var rows = function (arr, cls) {
      return arr.map(function (it) {
        return '<div class="q-row ' + cls + '"><span class="q-mod">' + esc(FB.moduleName(it.k)) + '</span>' +
          '<span class="q-title">' + esc(it.title || '（无标题）') + '</span>' +
          '<span class="q-msg">' + esc(it.msg) + '</span></div>';
      }).join('');
    };
    var body = '';
    if (q.issueCount) {
      body += '<div class="q-group"><div class="q-gtitle">结构性问题 ' + q.issueCount + ' 条' + (q.issueCount > q.issues.length ? '（显示前 ' + q.issues.length + ' 条）' : '') + '</div>' +
        rows(q.issues, 'bad') + '</div>';
    }
    if (q.dupeCount) {
      body += '<div class="q-group"><div class="q-gtitle">疑似重复 ' + q.dupeCount + ' 条' + (q.dupeCount > q.dupes.length ? '（显示前 ' + q.dupes.length + ' 条）' : '') + '</div>' +
        rows(q.dupes, 'warn') + '</div>';
    }
    return '<div class="q-wrap">' + head + body + '</div>';
  }

  /* ---------------- 备份与恢复 ---------------- */
  function openBackup() {
    var d = FB.db;
    var st = FB.stats('income');
    var totalRec = 0;
    FB.modules().forEach(function (m) { totalRec += FB.records(m.k).length; });
    // v97 P0-1：不止一本账时说清楚「备份现在带全部账套」
    var bkList = (FB.books && FB.books()) || [];
    var multiBar = bkList.length > 1
      ? '<div class="bk-warn">你有 <b>' + bkList.length + ' 本账套</b>（' +
        bkList.map(function (b) { return esc(b.name || b.id); }).join(' · ') +
        '）。导出的备份会<b>把全部账套一起装进去</b>，恢复时也一起装回；单本账套的旧备份照样能恢复。</div>'
      : '';
    var body =
      '<div class="backup-grid">' +
      netDiskCardHTML() +
      '<div class="bk-card"><div class="bk-title">完整备份</div>' + multiBar +
      '<p class="modal-text">把全部 15 个模块的录入数据、自定义字段、维度、标题设置导出成一个 JSON 文件，换电脑时用它恢复即可。附件（图片、PDF、Excel）另存，JSON 里带附件上限 24 MB；要连附件一起带走就用下面的 zip 备份包。</p>' +
      '<div class="bk-meta">当前共 ' + FB.MONTHS.length + ' 个月 · ' + totalRec + ' 条记录 · 更新于 ' + new Date(d.updatedAt).toLocaleString('zh-CN') + '</div>' +
      '<div class="bk-pass"><input type="password" id="bkPass" autocomplete="new-password" placeholder="可选口令：至少 8 位，留空＝不加密">' +
      '<span class="bk-pass-tip">账本里有客户名和每一笔金额。存网盘、发微信前先设个口令 —— 算法和云备份同一套，口令丢了文件就打不开了。</span></div>' +
      '<div class="bk-btn-row"><button class="btn primary" id="doExportJson">导出备份文件（JSON）</button>' +
      '<button class="btn ghost" id="doExportZip">导出备份包（含全部附件 · zip）</button></div></div>' +
      '<div class="bk-card"><div class="bk-title">从备份恢复</div>' +
      '<p class="modal-text">选择之前导出的 JSON 备份文件或 zip 备份包，将覆盖当前全部数据。zip 包里的附件会一起恢复。</p>' +
      '<input type="file" id="jsonFile" accept=".json,.zip,application/json,application/zip" hidden>' +
      '<button class="btn ghost" id="doImportJson">选择备份文件…</button>' +
      '<div class="bk-warn">恢复会覆盖现有数据，建议先导出当前备份</div></div>' +
      '<div class="bk-card"><div class="bk-title">全量 Excel</div>' +
      '<p class="modal-text">把 15 个模块所有月份的数据导出成一个多工作表 Excel。</p>' +
      '<button class="btn ghost" id="doExportAll2">导出全量 Excel</button></div>' +
      (function () {
        var u = FB.storageUsage();
        // v95：判红黄绿看「整站」—— 5MB 是浏览器按站点给的，不是按账套。
        var pct = Math.max(u.sitePct || 0, u.pct || 0);
        var cls = pct > 0.85 ? 'bad' : (pct > 0.6 ? 'warn' : 'ok');
        var years = [];
        FB.MONTHS.forEach(function (m) { var y = m.slice(0, 4); if (years.indexOf(y) < 0) years.push(y); });
        var other = Math.max(0, (u.siteKb || u.kb) - u.kb);
        var limTxt = (u.limitKb || 5120) >= 1024 ? ((u.limitKb / 1024).toFixed((u.limitKb % 1024 === 0) ? 0 : 1) + ' MB') : (u.limitKb + ' KB');
        return '<div class="bk-card"><div class="bk-title">存储用量</div>' +
          '<p class="modal-text">浏览器给本站一共约 ' + limTxt + (u.real ? '（本机实测）' : '（按常见值估）') + '，<b>所有账套、所有数据一起用这一份</b>。</p>' +
          '<div class="st-bar ' + cls + '"><i style="width:' + Math.max(2, Math.round(pct * 100)) + '%"></i></div>' +
          '<div class="bk-meta">整站已用 ' + (u.siteKb || u.kb) + ' KB / 约 ' + limTxt + '（' + Math.round(pct * 100) + '%）· 还能记约 ' + (u.siteLeftKb != null ? u.siteLeftKb : '?') + ' KB</div>' +
          '<div class="bk-meta">其中当前账套 ' + u.kb + ' KB（' + Math.round(u.pct * 100) + '%）· ' + u.records + ' 条记录 · ' + u.keys + ' 个存储分片' +
          (other > 0 ? '；其他账套合计 ' + other + ' KB' : '') + '</div>' +
          '<div class="bk-meta" id="idbUsage">附件：统计中…</div>' +
          '<div class="bk-meta" id="idbTier">大容量库：统计中…</div>' +
          (function () {
            // v95：Safari（尤其 iOS）给 localStorage 的额度比 Chrome 小得多，
            // 同一个 5MB 提示会让人以为还能记很久。命中就多提一句。
            var ua = navigator.userAgent || '';
            var isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg\//.test(ua);
            if (!isSafari) return '';
            return '<div class="bk-warn">Safari（尤其 iPhone/iPad）给的额度比 Chrome 小，建议每年归档一次。</div>';
          })() +
          (pct > 0.85 ? '<div class="bk-warn">快满了：建议按年导出归档，再清理早年数据。</div>' : '') +
          '<div class="yr-row"><span class="yr-lbl">按年归档</span>' +
          '<select class="inp sm" id="yrSel">' + years.map(function (y) { return '<option value="' + y + '">' + y + ' 年（' + FB.yearCount(y) + ' 条）</option>'; }).join('') + '</select>' +
          '<button class="btn ghost sm" id="yrExport">归档 · JSON</button>' +
          '<button class="btn ghost sm" id="yrXlsx">归档 · Excel 账册</button>' +
          '<button class="btn ghost sm" id="yrMulti">多年合并归档</button>' +
          '<button class="btn danger sm" id="yrPurge">清理该年</button></div>' +
          '<div class="bk-meta">清理前会先自动导出该年备份；清理只删业务记录，不动期初与设置；该年的附件会一并回收（省空间）。</div>' +
          '<div class="bk-meta">两份归档都<b>可恢复</b>：JSON 拿上面「从备份文件恢复」直接选它即可装回；Excel 账册是给人看的，带封面、目录和月份覆盖。</div>' +
          '<div class="yr-row"><span class="yr-lbl">归档核对</span>' +
          '<button class="btn ghost sm" id="yrCheck">核对台账</button>' +
          '<button class="btn ghost sm" id="yrGap">看缺口清单</button>' +
          '<button class="btn ghost sm" id="yrLog">归档台账</button></div></div>';
      })() +
      '<div class="bk-card"><div class="bk-title">本地同步（高级）· 手动选文件夹 / 设置 / 恢复</div>' +
      '<p class="modal-text">选一个文件夹（建议放网盘同步目录），之后每次保存都会自动写一份 JSON 备份进去 —— ' +
      '<b>数据在你自己的电脑上，不经服务器</b>，网盘再把副本同步到云端，等于多一份异地备份。</p>' +
      '<div class="bk-meta" id="lsLine">' + esc(FB.syncStatusText()) + '</div>' +
      '<div class="bk-btn-row"><button class="btn ghost" id="doLocalSync">打开本地同步…</button></div></div>' +
      cloudCardHTML() +
      muCardHTML() +
      '<div class="bk-card"><div class="bk-title">自动快照</div>' +
      '<p class="modal-text">恢复备份、清理某一年、重置数据这些「一按就变」的操作，点下去之前会自动给当前账套存一份快照。' +
      '快照存在浏览器的文件库里，<b>不占上面 5 MB 配额</b>；每个账套只留最近 ' + SNAP_KEEP + ' 份，旧的自动淘汰。</p>' +
      '<div id="snapList" class="snap-list"><div class="bk-meta">读取中…</div></div>' +
      '<div class="bk-btn-row"><button class="btn ghost sm" id="snapNow">现在就存一份</button>' +
      '<span class="bk-meta">换电脑/清浏览器数据会一起没，长期存档仍请用上面的导出</span></div></div>' +
      '<div class="bk-card danger-zone"><div class="bk-title">重置数据</div>' +
      '<p class="modal-text">重置为内置演示数据，你自己的录入将全部丢失。</p>' +
      '<div class="reset-row"><button class="btn ghost sm" id="resetModule">仅重置「' + esc(FB.moduleName(ST.mod)) + '」</button>' +
      '<button class="btn danger sm" id="resetAll">全部重置为演示数据</button></div></div>' +
      '</div>';

    var mask = modal({
      eyebrow: '数据安全',
      title: '数据备份与恢复',
      sub: '所有数据只保存在本机浏览器，清理浏览器数据会丢失，请定期备份',
      size: 'wide', body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    bindCloudCard(mask);
    bindMuCard(mask);
    bindNetDiskCard(mask);

    (function bindYear() {
      var sel = mask.querySelector('#yrSel');
      if (!sel) return;
      mask.querySelector('#yrExport').addEventListener('click', function () { archiveYearJson(sel.value); });
      var xb = mask.querySelector('#yrXlsx');
      if (xb) xb.addEventListener('click', function () { archiveYearXlsx(sel.value); });
      var mb = mask.querySelector('#yrMulti');
      if (mb) mb.addEventListener('click', function () { archiveMulti(); });
      var ck = mask.querySelector('#yrCheck');
      if (ck) ck.addEventListener('click', function () { archiveCheck(); });
      var gp = mask.querySelector('#yrGap');
      if (gp) gp.addEventListener('click', function () { archiveGapView(); });
      var lg = mask.querySelector('#yrLog');
      if (lg) lg.addEventListener('click', function () { archiveLedgerView(); });
      mask.querySelector('#yrPurge').addEventListener('click', function () {
        var y = sel.value, n = FB.yearCount(y);
        if (!n) { toast(y + ' 年没有数据', 'warn'); return; }
        var files = FB.attachCountOfYear(y);
        if (!window.confirm('清理 ' + y + ' 年的 ' + n + ' 条记录？\n会先自动导出一份该年备份到下载目录（该备份可直接恢复），确认已经拿到再继续。\n' +
          (files ? '注意：这些记录上的 ' + files + ' 个附件会一起被回收，恢复备份不会带回附件 —— 附件请先用上面的「导出备份包（含附件）」整包留一份。' : ''))) return;
        snapAdd('清理 ' + y + ' 年前');
        var blob = new Blob([JSON.stringify(FB.yearSlice(y), null, 2)], { type: 'application/json' });
        download(blob, '财务工作台_' + y + '年_清理前备份_' + stamp() + '.json');
        var del = FB.purgeYear(y);
        var info = (FB.lastPurgeInfo && FB.lastPurgeInfo()) || {};
        closeModal(mask); renderNav(); render();
        if (info.undoable) {
          toast('已清理 ' + del + ' 条，备份已下载（撤销数据 ' + fmtSize(info.bytes || 0) + '，可用 Ctrl+Z 撤销）', 'warn', {
            action: '撤销清理',
            onAction: function () {
              var e = FB.undo();
              if (e) { renderNav(); render(); toast('已撤销清理，' + del + ' 条记录已放回'); }
            }
          });
        } else {
          toast('已清理 ' + del + ' 条，备份已下载。撤销数据 ' + fmtSize(info.bytes || 0) + ' 超过撤销栈上限，这一步不可撤销；附件已一并回收', 'warn');
        }
      });
    })();

    // P2-2：附件走 IndexedDB，不占 5MB localStorage 配额，单独显示一行
    (function showIdb() {
      var el = mask.querySelector('#idbUsage');
      if (!el) return;
      idbUsage().then(function (r) {
        el.textContent = '附件：' + r.count + ' 个 · ' + fmtSize(r.bytes) + '（存在浏览器文件库，不占上面 5 MB 配额）';
      }).catch(function () { el.textContent = '附件：无法读取'; });
    })();

    /* v241：本机大容量库（IndexedDB）—— 展示「影子账本」有几份、占多少，说明 5MB 满了会自动转存到这里 */
    (function showTier() {
      var el = mask.querySelector('#idbTier');
      if (!el || !FB.storageTier) return;
      FB.storageTier().then(function (t) {
        if (!t || !t.ok) { el.textContent = '大容量库：这个浏览器不支持（5 MB 满了会自动改存到这里，但当前不可用）'; return; }
        el.innerHTML = '大容量库（IndexedDB）：已存 <b>' + t.books + '</b> 本账的影子副本，共 ' + fmtSize(t.bytes) +
          ' · <b>5 MB 满了会自动转存到这里，不会存不进去</b>（同样只在本机这个浏览器里，仍需定期导备份）';
      }).catch(function () { el.textContent = '大容量库：无法读取'; });
    })();

    // v95 P3-3：快照列表（每个账套最近 5 份）
    function renderSnaps() {
      var box = mask.querySelector('#snapList');
      if (!box) return;
      snapList().then(function (list) {
        var mine = list.filter(function (x) { return x.book === snapBookName(); });
        if (!mine.length) {
          box.innerHTML = '<div class="bk-meta">还没有快照。第一次做「恢复/清理/重置」时会自动存一份。</div>';
          return;
        }
        box.innerHTML = '<table class="data mini snap-tbl"><thead><tr><th>时间</th><th>原因</th><th class="num">大小</th><th style="width:150px">操作</th></tr></thead><tbody>' +
          mine.map(function (x) {
            var t = new Date(x.at).toLocaleString('zh-CN', { hour12: false });
            return '<tr><td>' + esc(t) + '</td><td>' + esc(x.reason || '—') + '</td>' +
              '<td class="num">' + fmtSize(x.bytes) + '</td>' +
              '<td class="col-act"><button class="btn sm ghost" data-snapback="' + esc(x.id) + '">恢复</button>' +
              '<button class="btn sm ghost" data-snapdl="' + esc(x.id) + '">下载</button>' +
              '<button class="btn sm ghost" data-snapdel="' + esc(x.id) + '">删</button></td></tr>';
          }).join('') + '</tbody></table>';
        Array.prototype.forEach.call(box.querySelectorAll('[data-snapback]'), function (b) {
          b.addEventListener('click', function () {
            var id = b.getAttribute('data-snapback');
            if (!window.confirm('用这份快照覆盖当前数据？\n当前数据会先自动存一份新的快照，所以还能退回来。')) return;
            snapAdd('恢复快照前').then(function () { return snapRestore(id); }).then(function () {
              closeModal(mask); renderNav(); render();
              toast('已按快照恢复（恢复前的数据也存了快照）', 'ok');
            }).catch(function (e) { toast('恢复快照失败：' + (e && e.message), 'err'); });
          });
        });
        Array.prototype.forEach.call(box.querySelectorAll('[data-snapdl]'), function (b) {
          b.addEventListener('click', function () {
            snapGet(b.getAttribute('data-snapdl')).then(function (rec) {
              if (!rec) { toast('快照不见了', 'err'); return; }
              download(new Blob([rec.data], { type: 'application/json' }),
                '财务工作台_快照_' + (rec.reason || '').replace(/[\\/:*?"<>|\s]+/g, '') + '_' + stamp() + '.json');
              toast('快照已下载', 'ok');
            }).catch(function (e) { toast('下载失败：' + (e && e.message), 'err'); });
          });
        });
        Array.prototype.forEach.call(box.querySelectorAll('[data-snapdel]'), function (b) {
          b.addEventListener('click', function () {
            snapDel(b.getAttribute('data-snapdel')).then(function () { renderSnaps(); });
          });
        });
      });
    }
    renderSnaps();
    var sn = mask.querySelector('#snapNow');
    if (sn) sn.addEventListener('click', function () {
      sn.disabled = true;
      snapAdd('手动').then(function (r) {
        sn.disabled = false;
        if (r) { toast('已存快照（' + fmtSize(r.bytes) + '）', 'ok'); renderSnaps(); }
        else toast('快照没存上：浏览器文件库不可用', 'warn');
      });
    });

    var bkPassEl = mask.querySelector('#bkPass');
    function bkPassVal() { return bkPassEl ? bkPassEl.value : ''; }
    mask.querySelector('#doExportJson').addEventListener('click', function () { backupJson(true, bkPassVal()); });
    var lsb = mask.querySelector('#doLocalSync');
    if (lsb) lsb.addEventListener('click', function () { openLocalSyncFromBackup(mask); });
    var zb = mask.querySelector('#doExportZip');
    if (zb) zb.addEventListener('click', function () { backupZip(bkPassVal()); });
    mask.querySelector('#doImportJson').addEventListener('click', function () {
      mask.querySelector('#jsonFile').click();
    });
    mask.querySelector('#jsonFile').addEventListener('change', function (e) {
      var file = e.target.files[0];
      if (!file) return;
      // v26：zip 备份包走另一条恢复路径（里面含附件 blob）
      if (/\.zip$/i.test(file.name)) {
        toast('正在解析备份包…', 'warn');
        restoreZip(file).then(function (r) {
          closeModal(mask);
          renderNav();
          render();
          toast('已从备份包恢复，附件 ' + r.files + ' 个');
        }).catch(function (err) { toast('恢复失败：' + (err && err.message), 'err'); });
        return;
      }
      var rd = new FileReader();
      rd.onload = function () {
        var parsed;
        try { parsed = JSON.parse(rd.result); }
        catch (err) { toast('恢复失败：文件不是合法的备份 JSON', 'err'); return; }
        // v288 P2-5：加密备份先要口令 —— 解不开就当没这个人，绝不悄悄按明文处理
        if (isEncEnvelope(parsed)) {
          var pw = window.prompt('这个备份是加密的，请输入导出时设的口令：');
          if (!pw) { toast('已取消：没有口令打不开加密备份', 'warn'); return; }
          FB.cloudDecrypt(pw, parsed.cipher).then(function (txt) {
            var obj;
            try { obj = JSON.parse(txt); } catch (e) { toast('恢复失败：解出来的不是合法 JSON', 'err'); return; }
            doImport(obj);
          }).catch(function (e) { toast(e && e.message ? e.message : '口令不对，解不开', 'err'); });
          return;
        }
        doImport(parsed);
      };
      function doImport(parsedObj) {
        try {
          snapAdd('从备份文件恢复前');
          var res = FB.importData(parsedObj);
          var imFiles = FB.takeImportFiles() || [];
          closeModal(mask);
          renderNav();
          render();
          // v97 P0-1：多账套备份恢复后，把「恢复了几本」说清楚
          if (res && res.books) {
            toast(res.failed && res.failed.length
              ? '已恢复 ' + res.books.length + ' 本账套，' + res.failed.length + ' 本失败'
              : '已恢复 ' + res.books.length + ' 本账套的全部数据', res.failed && res.failed.length ? 'warn' : 'ok');
          }
          var bkTip = (res && res.books) ? ('（' + res.books.length + ' 本账套）') : '';
          if (imFiles.length) {
            toast('正在恢复 ' + imFiles.length + ' 个附件…', 'warn');
            restoreAttachFiles(imFiles).then(function (n) {
              toast('已恢复全部数据' + bkTip + '，附件 ' + n + ' 个');
              render();
            }).catch(function (e) { toast('数据已恢复' + bkTip + '，附件恢复失败：' + e.message, 'err'); });
          } else if (!(res && res.books)) {
            toast('已从备份恢复全部数据');
          }
        } catch (err) { toast('恢复失败：' + err.message, 'err'); }
      }
      rd.readAsText(file);
    });
    mask.querySelector('#doExportAll2').addEventListener('click', function () { exportAll(); });
    mask.querySelector('#resetAll').addEventListener('click', function () {
      if (!window.confirm('确定把全部数据重置为内置演示数据吗？你自己的录入将全部丢失。')) return;
      snapAdd('全部重置前');
      FB.resetAll();
      closeModal(mask); renderNav(); render(); toast('已重置为演示数据');
    });
    mask.querySelector('#resetModule').addEventListener('click', function () {
      if (ST.mod === 'overview') { toast('请先进入某个业务模块再重置', 'err'); return; }
      if (!window.confirm('确定重置「' + FB.moduleName(ST.mod) + '」为演示数据吗？')) return;
      snapAdd('重置「' + FB.moduleName(ST.mod) + '」前');
      FB.resetModule(ST.mod);
      closeModal(mask); render(); toast('模块已重置');
    });
  }
