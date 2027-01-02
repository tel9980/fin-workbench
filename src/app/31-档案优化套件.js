/* ================= 31-档案优化套件（v292）=================
   7 个弹窗入口：维度档案 / 档案闲置分析 / 基础资料批量导入 /
   关账与封存中心 / 固定分录模板 / 审计轨迹分析 / 多账套合并报表。
   ============================================================ */
var FB = window.FB || {};
(function () {
  var modal = FB.modal, closeModal = FB.closeModal, toast = FB.toast;
  var esc = FB.esc || function (x) { return String(x == null ? '' : x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); };
  function e(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function mn(x) { return (FB.util && FB.util.money) ? FB.util.money(x || 0) : String(x || 0); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function csvSave(name, text) {
    if (typeof download === 'function') download(new Blob([text], { type: 'text/csv;charset=utf-8' }), name);
    else toast('浏览器不支持直接下载', 'err');
  }
  function opts(list, val) {
    return list.map(function (x) {
      var k = (typeof x === 'object') ? x.k : x, t = (typeof x === 'object') ? x.t : x;
      return '<option value="' + e(k) + '"' + (String(k) === String(val) ? ' selected' : '') + '>' + e(t) + '</option>';
    }).join('');
  }
  function actBtn(act, label, cls, extra) {
    return '<button type="button" class="btn ' + (cls || '') + '" data-suite-act="' + e(act) + '"' +
      (extra ? ' ' + extra : '') + '>' + e(label) + '</button>';
  }

  /* ── ① 维度档案 ── */
  function openDimArchive() {
    var groups = FB.dimArchive();
    var cur = groups.length ? groups[0].key : '';
    var mk = modal({
      eyebrow: '基础资料', title: '维度档案', size: 'wide',
      sub: '改一个维度值，所有引用它的单据一起改；合并会把旧值并进新值。',
      body: '<div id="daBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var root = mk.querySelector('#daBody');
    function draw() {
      var gs = FB.dimArchive();
      if (!gs.some(function (g) { return g.key === cur; })) cur = gs.length ? gs[0].key : '';
      var g = gs.filter(function (x) { return x.key === cur; })[0] || { key: '', mods: [], values: [] };
      var html = '<div class="suite-bar">' +
        '<label class="suite-lb">维度</label><select class="inp sm" data-suite="dimkey">' +
        opts(gs.map(function (x) { return { k: x.key, t: x.key + '（' + x.values.length + ' 个值 · ' + x.mods.length + ' 个模块）' }; }), cur) +
        '</select><span class="suite-sp"></span>' +
        '<span class="suite-tip">用在：' + e(g.mods.join('、') || '暂无单据引用') + '</span></div>';
      html += '<div class="suite-grid2">' +
        '<div class="suite-box"><div class="suite-tt">已有维度值（' + g.values.length + '）</div>' +
        '<div class="table-scroll"><table class="rpt"><thead><tr><th>值</th><th class="num">引用单据</th><th class="num">金额</th><th>最近使用</th><th>操作</th></tr></thead><tbody>' +
        (g.values.length ? g.values.map(function (v) {
          return '<tr><td>' + e(v.name) + '</td><td class="num">' + v.count + '</td><td class="num">' + mn(v.amount) +
            '</td><td>' + e(v.last || '—') + '</td><td>' +
            actBtn('dim-rename:' + cur + '|' + v.name, '改名', 'sm') + ' ' +
            actBtn('dim-merge:' + cur + '|' + v.name, '并入', 'sm') + '</td></tr>';
        }).join('') : '<tr><td colspan="5" class="empty">这个维度还没有值</td></tr>') +
        '</tbody></table></div></div>' +
        '<div class="suite-box"><div class="suite-tt">维护</div>' +
        '<div class="suite-form"><label>新增一个值<input class="inp" data-suite-in="addval" placeholder="例如：差旅费"></label>' +
        actBtn('dim-add', '加入维度', 'primary sm') + '</div>' +
        '<div class="suite-form"><label>批量替换维度值（整列覆盖）<textarea class="inp" data-suite-in="bulk" rows="4" placeholder="一行一个值">' +
        e(g.values.join('\n')) + '</textarea></label>' + actBtn('dim-set', '保存整列', 'sm') + '</div>' +
        '<div class="field-hint">改名会同步改所有单据上的这个字段；合并后旧值从档案里移除。操作都写进审计日志。</div>' +
        '</div></div>';
      html += '<div id="daMsg" class="suite-msg"></div>';
      root.innerHTML = html;
    }
    function msg(text, bad) {
      var m = root.querySelector('#daMsg');
      if (m) m.innerHTML = '<div class="ac-res' + (bad ? ' warn' : '') + '"><div class="ac-res-b">' + e(text) + '</div></div>';
    }
    mk.addEventListener('change', function (ev) {
      if (ev.target.getAttribute('data-suite') === 'dimkey') { cur = ev.target.value; draw(); }
    });
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (!b) return;
      var a = b.getAttribute('data-suite-act'), p = a.split(':')[1] || '', parts = p.split('|');
      var v = root.querySelector('[data-suite-in="addval"]'), bulk = root.querySelector('[data-suite-in="bulk"]');
      if (a === 'dim-add') {
        var r = FB.setDimValues(cur, FB.dimArchive().filter(function (x) { return x.key === cur; })[0].values.map(function (x) { return x.name; }).concat([v.value]));
        toast('已加入「' + v.value.trim() + '」'); draw();
      } else if (a === 'dim-set') {
        var lines = String(bulk.value || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
        FB.setDimValues(cur, lines); toast('维度值已保存（' + lines.length + ' 个）'); draw();
      } else if (a.indexOf('dim-rename:') === 0) {
        var to = window.prompt('把「' + parts[1] + '」改名为：', parts[1]);
        if (to == null) return;
        var rr = FB.renameDimValue(parts[0], parts[1], to, false);
        if (!rr.ok) { msg(rr.msg, true); return; }
        toast('已改名，同步更新 ' + rr.count + ' 条单据'); draw();
      } else if (a.indexOf('dim-merge:') === 0) {
        var to2 = window.prompt('把「' + parts[1] + '」并入哪个值？（填目标值）', '');
        if (!to2) return;
        var rm = FB.mergeDimValues(parts[0], parts[1], to2);
        if (!rm.ok) { msg(rm.msg, true); return; }
        toast('已合并，更新 ' + rm.count + ' 条单据'); draw();
      }
    });
    draw();
    return mk;
  }

  /* ── ② 档案闲置分析 ── */
  function openIdleArchive() {
    var d = FB.idleArchive();
    var html = '<div class="mr-meta"><span>共 <b>' + d.totalIdle + '</b> 项闲置档案</span>' +
      '<span>只读分析，不会删任何档案</span>' +
      actBtn('idle-csv', '导出 CSV', 'sm') + '</div>';
    html += '<div class="suite-grid2">' + d.groups.map(function (g) {
      return '<div class="suite-box"><div class="suite-tt">' + e(g.label) + ' · 闲置 ' + g.items.length + ' / 共 ' + g.total + '</div>' +
        (g.items.length ? '<div class="table-scroll"><table class="rpt"><thead><tr><th>档案</th><th class="num">引用</th><th>最近使用</th></tr></thead><tbody>' +
          g.items.map(function (x) { return '<tr><td>' + e(x.name) + '</td><td class="num">0</td><td>' + e(x.last || '—') + '</td></tr>'; }).join('') +
          '</tbody></table></div>' : '<div class="hc-empty">没有闲置档案</div>') + '</div>';
    }).join('') + '</div>';
    var mk = modal({
      eyebrow: '基础资料', title: '档案闲置分析', size: 'wide',
      sub: '自定义科目 / 往来单位 / 部门 / 账户 / 维度值里，从未被单据引用且余额为 0 的项。',
      body: html, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (b && b.getAttribute('data-suite-act') === 'idle-csv') csvSave('档案闲置分析_' + today() + '.csv', FB.idleArchiveCSV());
    });
    return mk;
  }

  /* ── ③ 基础资料批量导入 ── */
  function openUnifiedImport() {
    var kinds = Object.keys(FB.IMPORT_KINDS).map(function (k) {
      return { k: k, t: FB.IMPORT_KINDS[k].label };
    });
    var cur = kinds[0].k;
    var html = '<div class="suite-bar"><label class="suite-lb">导入类型</label>' +
      '<select class="inp sm" data-suite="impkind">' + opts(kinds, cur) + '</select>' +
      '<span class="suite-sp"></span>' + actBtn('imp-tpl', '下载模板 CSV', 'sm') + '</div>' +
      '<div id="impTip" class="field-hint"></div>' +
      '<div class="suite-form"><label>粘贴 CSV / TSV 内容（首行可带表头）<textarea class="inp" data-suite-in="csv" rows="9" ' +
      'placeholder="编码,名称,归类到标准科目&#10;6605.01,推广服务费,6602"></textarea></label>' +
      '<div class="suite-ops">' + actBtn('imp-run', '开始导入', 'primary') + '</div></div>' +
      '<div id="impRes"></div>';
    var mk = modal({
      eyebrow: '基础资料', title: '基础资料批量导入', size: 'wide',
      sub: '科目表 / 部门负责人 / 账户档案 / 维度值，一次贴进来，逐行报错不中断。',
      body: html, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function tip() {
      var k = FB.IMPORT_KINDS[cur];
      var t = mk.querySelector('#impTip');
      if (t) t.innerHTML = '<b>列顺序：</b>' + e(k.cols.join(' / ')) + '　·　' + e(k.tip);
    }
    mk.addEventListener('change', function (ev) {
      if (ev.target.getAttribute('data-suite') === 'impkind') { cur = ev.target.value; tip(); }
    });
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (!b) return;
      var a = b.getAttribute('data-suite-act');
      if (a === 'imp-tpl') csvSave(FB.IMPORT_KINDS[cur].label + '_导入模板.csv', FB.importTemplate(cur));
      else if (a === 'imp-run') {
        var txt = mk.querySelector('[data-suite-in="csv"]').value;
        var res = FB.unifiedImport(cur, txt);
        var r = mk.querySelector('#impRes');
        r.innerHTML = '<div class="ac-res' + (res.errors.length ? ' warn' : '') + '"><div class="ac-res-h">' +
          (res.errors.length ? '导入完成，有 ' + res.errors.length + ' 行没过' : '导入成功') + '</div>' +
          '<div class="ac-res-b">共 ' + res.rows + ' 行 · 新增/更新 ' + res.added + ' 条 · 跳过 ' + res.skipped + ' 条 · 失败 ' + res.errors.length + ' 条' +
          (res.errors.length ? '<div class="table-scroll" style="margin-top:8px"><table class="rpt"><thead><tr><th>行</th><th>内容</th><th>原因</th></tr></thead><tbody>' +
            res.errors.slice(0, 30).map(function (x) { return '<tr><td>' + x.line + '</td><td>' + e(x.raw) + '</td><td>' + e(x.msg) + '</td></tr>'; }).join('') +
            '</tbody></table></div>' : '') + '</div></div>';
        if (!res.errors.length) toast('批量导入完成');
      }
    });
    tip();
    return mk;
  }

  /* ── ④ 关账与封存中心 ── */
  function openCloseCenter() {
    var d = FB.closeCenter();
    var html = '<div class="mr-meta"><span>已关账 <b>' + d.closedCount + ' / ' + d.rows.length + '</b> 个月</span>' +
      '<span>封存戳防篡改；反关账必须写理由，全部留痕</span></div>';
    html += '<div class="table-scroll"><table class="rpt"><thead><tr><th>月份</th><th>状态</th><th>封存校验</th><th>签字</th><th>操作人</th><th>操作</th></tr></thead><tbody>' +
      d.rows.map(function (r) {
        var seal = !r.seal ? '未封存' : (r.sealOk ? '✓ 完好' : '✕ 校验不通过');
        return '<tr><td>' + e(r.month) + '</td><td>' + (r.closed ? '<b class="ok-t">已关账</b>' : '<span class="suite-tip">未关</span>') + '</td>' +
          '<td>' + seal + '</td><td>' + e(r.sign ? r.sign.by || '已签' : '—') + '</td><td>' + e(r.by || '—') + '</td><td>' +
          (r.closed ? actBtn('cc-reopen:' + r.month, '反关账', 'sm') : actBtn('cc-close:' + r.month, '关账', 'primary sm')) +
          '</td></tr>';
      }).join('') + '</tbody></table></div>';
    if (d.events.length) {
      html += '<div class="suite-tt" style="margin-top:14px">近期关账 / 封存 / 反关账记录</div>' +
        '<div class="table-scroll"><table class="rpt"><thead><tr><th>时间</th><th>动作</th><th>说明</th></tr></thead><tbody>' +
        d.events.slice(0, 20).map(function (x) {
          return '<tr><td>' + e(String(x.t || '').slice(0, 19)) + '</td><td>' + e(x.action) + '</td><td>' + e(x.title || '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '<div id="ccMsg"></div>';
    var mk = modal({
      eyebrow: '月结', title: '关账与封存中心', size: 'wide', sub: '逐月关账状态、封存戳校验与签字；反关账必填理由。',
      body: html, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (!b) return;
      var a = b.getAttribute('data-suite-act'), mo = a.split(':')[1] || '';
      var m = mk.querySelector('#ccMsg');
      if (a.indexOf('cc-close:') === 0) {
        var reason = window.prompt('关账说明（可选，写进审计日志）：', '');
        if (reason == null) return;
        var r = FB.closeWithReason(mo, reason);
        m.innerHTML = '<div class="ac-res' + (r && r.ok ? '' : ' warn') + '"><div class="ac-res-b">' +
          e(r && r.ok ? mo + ' 已关账并封存' : (r && r.msg) || '关账失败') + '</div></div>';
        closeModal(mk);
        setTimeout(openCloseCenter, 30);
      } else if (a.indexOf('cc-reopen:') === 0) {
        var why = window.prompt('反关账必须写理由（会记入审计日志）：', '');
        if (!why) return;
        var rr = FB.reopenWithReason(mo, why);
        m.innerHTML = '<div class="ac-res' + (rr && rr.ok ? '' : ' warn') + '"><div class="ac-res-b">' +
          e(rr && rr.ok ? mo + ' 已反关账，理由已留痕' : (rr && rr.msg) || '反关账失败') + '</div></div>';
        closeModal(mk);
        setTimeout(openCloseCenter, 30);
      }
    });
    return mk;
  }

  /* ── ⑤ 固定分录模板 ── */
  function openRecurring() {
    var accts = FB.coaList ? FB.coaList() : [];
    var acctOpts = accts.map(function (a) { return { k: a.code, t: a.code + ' ' + a.name }; });
    var html = '<div class="suite-bar"><span class="suite-tip">每月按固定分录生成「草稿」调整凭证，不自动过账；同月同模板只生成一次。</span>' +
      '<span class="suite-sp"></span><label class="suite-lb">生成月份</label>' +
      '<input class="inp sm" type="month" data-suite-in="genmonth" value="' + e(FB.DATA_END) + '">' +
      actBtn('rc-gen', '生成本月草稿', 'primary sm') + '</div>';
    html += '<div id="rcMsg"></div><div class="suite-box"><div class="suite-tt">已有模板（' + FB.recurringList().length + '）</div>' +
      '<div class="table-scroll"><table class="rpt"><thead><tr><th>名称</th><th>每月</th><th>借 / 贷</th><th>金额</th><th>起止</th><th>操作</th></tr></thead><tbody>' +
      (FB.recurringList().map(function (t) {
        var dr = t.lines.reduce(function (s, l) { return s + (+l.dr || 0); }, 0);
        return '<tr><td>' + e(t.memo) + '</td><td>' + t.day + ' 日</td><td>' +
          e(t.lines.map(function (l) { return l.acct; }).join(' / ')) + '</td><td class="num">' + mn(dr) + '</td>' +
          '<td>' + e((t.start || '起') + ' ~ ' + (t.end || '止')) + '</td><td>' +
          actBtn('rc-del:' + t.id, '删除', 'sm') + '</td></tr>';
      }).join('') || '<tr><td colspan="6" class="empty">还没有固定分录模板</td></tr>') +
      '</tbody></table></div></div>';
    html += '<div class="suite-box" style="margin-top:12px"><div class="suite-tt">新建 / 修改模板</div>' +
      '<div class="suite-form suite-3"><label>模板名称<input class="inp" data-suite-in="memo" placeholder="计提本月折旧"></label>' +
      '<label>每月几日<input class="inp" type="number" min="1" max="28" data-suite-in="day" value="28"></label>' +
      '<label>起始月<input class="inp" type="month" data-suite-in="start"></label>' +
      '<label>截止月（留空长期）<input class="inp" type="month" data-suite-in="end"></label></div>' +
      '<div class="table-scroll"><table class="rpt" id="rcLines"><thead><tr><th>科目</th><th>借方</th><th>贷方</th><th></th></tr></thead><tbody>' +
      '<tr data-rc-row><td><select class="inp sm" data-rc="acct">' + opts(acctOpts) + '</select></td>' +
      '<td><input class="inp sm" type="number" step="0.01" data-rc="dr" placeholder="0.00"></td>' +
      '<td><input class="inp sm" type="number" step="0.01" data-rc="cr" placeholder="0.00"></td>' +
      '<td>' + actBtn('rc-addline', '+ 行', 'sm') + '</td></tr>' +
      '</tbody></table></div>' +
      '<div class="suite-ops" style="margin-top:8px">' + actBtn('rc-save', '保存模板', 'primary') +
      '<span class="field-hint">注意：调整凭证不动 1001 现金；借贷要平。</span></div></div>';
    var mk = modal({
      eyebrow: '月结', title: '固定分录模板', size: 'wide',
      sub: '折旧、摊销、每月计提这类重复分录，存一次，按月一键生成草稿。',
      body: html, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function msg(t, bad) {
      var m = mk.querySelector('#rcMsg');
      if (m) m.innerHTML = '<div class="ac-res' + (bad ? ' warn' : '') + '"><div class="ac-res-b">' + e(t) + '</div></div>';
    }
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (!b) return;
      var a = b.getAttribute('data-suite-act');
      if (a === 'rc-addline') {
        var tr = document.createElement('tr');
        tr.setAttribute('data-rc-row', '');
        tr.innerHTML = '<td><select class="inp sm" data-rc="acct">' + opts(acctOpts) + '</select></td>' +
          '<td><input class="inp sm" type="number" step="0.01" data-rc="dr" placeholder="0.00"></td>' +
          '<td><input class="inp sm" type="number" step="0.01" data-rc="cr" placeholder="0.00"></td>' +
          '<td><button type="button" class="btn sm" data-suite-act="rc-rmline">删</button></td>';
        mk.querySelector('#rcLines tbody').appendChild(tr);
      } else if (a === 'rc-rmline') {
        var row = ev.target.closest('tr');
        if (mk.querySelectorAll('#rcLines tbody tr').length > 1) row.remove();
      } else if (a === 'rc-save') {
        var lines = [];
        mk.querySelectorAll('#rcLines tbody tr').forEach(function (tr) {
          lines.push({
            acct: tr.querySelector('[data-rc="acct"]').value,
            dr: +tr.querySelector('[data-rc="dr"]').value || 0,
            cr: +tr.querySelector('[data-rc="cr"]').value || 0
          });
        });
        var r = FB.recurringSave({
          memo: mk.querySelector('[data-suite-in="memo"]').value,
          day: +mk.querySelector('[data-suite-in="day"]').value || 28,
          start: mk.querySelector('[data-suite-in="start"]').value,
          end: mk.querySelector('[data-suite-in="end"]').value,
          lines: lines
        });
        if (!r.ok) { msg(r.msg, true); return; }
        toast('模板已保存'); closeModal(mk); setTimeout(openRecurring, 30);
      } else if (a === 'rc-gen') {
        var mo = mk.querySelector('[data-suite-in="genmonth"]').value;
        var g = FB.recurringGenerate(mo);
        msg('生成 ' + g.made.length + ' 张草稿凭证 · 跳过 ' + g.skipped.length + ' 个 · 失败 ' + g.errors.length + ' 个' +
          (g.errors.length ? '：' + g.errors.map(function (x) { return x.memo + '(' + x.why + ')'; }).join('；') : ''), !!g.errors.length);
      } else if (a.indexOf('rc-del:') === 0) {
        var id = a.split(':')[1];
        if (window.confirm('删掉这个固定分录模板？（已生成的草稿凭证不受影响）')) {
          FB.recurringDel(id); toast('已删除'); closeModal(mk); setTimeout(openRecurring, 30);
        }
      }
    });
    return mk;
  }

  /* ── ⑥ 审计轨迹分析 ── */
  function openAuditTrail() {
    var d = FB.auditTrail();
    var html = '<div class="mr-meta"><span>日志 <b>' + d.total + '</b> 条</span>' +
      '<span>拦截 <b>' + d.blocked + '</b> 次</span><span>关账类操作 <b>' + d.closeOps + '</b> 次</span>' +
      '<span>封存校验异常 <b>' + d.sealBad.length + '</b> 个月</span>' +
      '<span>跨度 ' + e(d.first || '—') + ' ~ ' + e(d.last || '—') + '</span>' +
      actBtn('at-csv', '导出统计 CSV', 'sm') + '</div>';
    var dims = [
      ['byAct', '按动作'], ['byActor', '按操作人'], ['byMonth', '按月份'], ['byMod', '按模块']
    ];
    html += '<div class="suite-grid2">' + dims.map(function (p) {
      return '<div class="suite-box"><div class="suite-tt">' + p[1] + '</div>' +
        '<div class="table-scroll"><table class="rpt"><thead><tr><th>名称</th><th class="num">次数</th></tr></thead><tbody>' +
        (d[p[0]].length ? d[p[0]].map(function (x) {
          return '<tr><td>' + e(x.name) + '</td><td class="num">' + x.count + '</td></tr>';
        }).join('') : '<tr><td colspan="2" class="empty">暂无记录</td></tr>') +
        '</tbody></table></div></div>';
    }).join('') + '</div>';
    var mk = modal({
      eyebrow: '内控', title: '审计轨迹分析', size: 'wide',
      sub: '按动作 / 操作人 / 月份 / 模块聚合操作日志，看谁在什么时候动了什么。逐条明细见「操作日志与撤销」。',
      body: html, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (b && b.getAttribute('data-suite-act') === 'at-csv') csvSave('审计轨迹统计_' + today() + '.csv', FB.auditTrailCSV());
    });
    return mk;
  }

  /* ── ⑦ 多账套合并报表 + 抵消分录 ── */
  function openConsolidation() {
    var books = FB.books();
    var months = (FB.MONTHS || []).slice().reverse();
    var mo = FB.DATA_END;
    var sel = books.map(function (b) { return b.id; });
    var accts = (FB.coaList ? FB.coaList() : []).map(function (a) { return { k: a.code, t: a.code + ' ' + a.name }; });
    var html = '<div class="suite-bar"><label class="suite-lb">月份</label>' +
      '<select class="inp sm" data-suite="cmonth">' + opts(months, mo) + '</select>' +
      '<span class="suite-sp"></span><span class="suite-tip">纳入账套：</span>' +
      books.map(function (b) {
        return '<label class="suite-chk"><input type="checkbox" data-suite="cbook" value="' + e(b.id) + '" checked> ' + e(b.name) + '</label>';
      }).join('') + '</div><div id="coBody"></div>' +
      '<div class="suite-box" style="margin-top:12px"><div class="suite-tt">抵消分录（内部往来 / 内部交易）</div>' +
      '<div id="elimList"></div>' +
      '<div class="suite-form suite-3"><label>摘要<input class="inp" data-elim-in="memo" placeholder="内部往来抵消"></label>' +
      '<label>借科目<select class="inp" data-elim-in="dr">' + opts(accts) + '</select></label>' +
      '<label>贷科目<select class="inp" data-elim-in="cr">' + opts(accts) + '</select></label>' +
      '<label>金额<input class="inp" type="number" step="0.01" data-elim-in="amt"></label>' +
      '<div class="suite-ops">' + actBtn('co-elimadd', '加抵消分录', 'primary sm') + '</div></div></div>';
    var mk = modal({
      eyebrow: '报表', title: '多账套合并报表', size: 'wide',
      sub: '按科目汇总所选账套的期末余额，再套用抵消分录。只读别的账套，不切换当前账套。',
      body: html, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function checkedBooks() {
      var a = [];
      mk.querySelectorAll('[data-suite="cbook"]:checked').forEach(function (x) { a.push(x.value); });
      return a;
    }
    function draw() {
      var d = FB.consolidation(mo, checkedBooks());
      var body = mk.querySelector('#coBody');
      var h = '<div class="mr-meta"><span>账套 ' + d.books.length + ' 套</span><span>科目 ' + d.lines.length + ' 行</span>' +
        '<span>抵消分录 ' + d.eliminations.length + ' 条</span>' +
        '<span>资产 − 负债 − 权益 = <b>' + mn(d.balanceGap) + '</b></span></div>';
      h += '<div class="table-scroll"><table class="rpt"><thead><tr><th>编码</th><th>科目</th>' +
        d.books.map(function (b) { return '<th class="num">' + e(b.name) + '</th>'; }).join('') +
        '<th class="num">合并余额</th></tr></thead><tbody>' +
        (d.lines.map(function (r) {
          return '<tr><td>' + e(r.code) + '</td><td>' + e(r.name) + '</td>' +
            d.books.map(function (b) { return '<td class="num">' + mn((r.books || {})[b.id] || 0) + '</td>'; }).join('') +
            '<td class="num"><b>' + mn(r.balance) + '</b></td></tr>';
        }).join('') || '<tr><td colspan="' + (d.books.length + 3) + '" class="empty">没有数据</td></tr>') +
        '</tbody></table></div>';
      body.innerHTML = h;
      var el = mk.querySelector('#elimList');
      el.innerHTML = d.eliminations.length ?
        '<div class="table-scroll"><table class="rpt"><thead><tr><th>月份</th><th>摘要</th><th>借</th><th>贷</th><th class="num">金额</th><th></th></tr></thead><tbody>' +
        d.eliminations.map(function (x) {
          return '<tr><td>' + e(x.month || '每月') + '</td><td>' + e(x.memo) + '</td><td>' + e(x.drAcct) + '</td><td>' + e(x.crAcct) +
            '</td><td class="num">' + mn(x.amount) + '</td><td>' + actBtn('co-elimdel:' + x.id, '删', 'sm') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="hc-empty">还没有抵消分录</div>';
    }
    mk.addEventListener('change', function (ev) {
      var s = ev.target.getAttribute('data-suite');
      if (s === 'cmonth') { mo = ev.target.value; draw(); }
      else if (s === 'cbook') draw();
    });
    mk.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-suite-act]');
      if (!b) return;
      var a = b.getAttribute('data-suite-act');
      if (a === 'co-elimadd') {
        var r = FB.eliminationSave({
          month: mo,
          memo: mk.querySelector('[data-elim-in="memo"]').value,
          drAcct: mk.querySelector('[data-elim-in="dr"]').value,
          crAcct: mk.querySelector('[data-elim-in="cr"]').value,
          amount: +mk.querySelector('[data-elim-in="amt"]').value || 0
        });
        if (!r.ok) { toast(r.msg, 'err'); return; }
        toast('抵消分录已保存'); draw();
      } else if (a.indexOf('co-elimdel:') === 0) {
        FB.eliminationDel(a.split(':')[1]); toast('已删除抵消分录'); draw();
      }
    });
    draw();
    return mk;
  }

  FB.openDimArchive = openDimArchive;
  FB.openIdleArchive = openIdleArchive;
  FB.openUnifiedImport = openUnifiedImport;
  FB.openCloseCenter = openCloseCenter;
  FB.openRecurring = openRecurring;
  FB.openAuditTrail = openAuditTrail;
  FB.openConsolidation = openConsolidation;
})();
