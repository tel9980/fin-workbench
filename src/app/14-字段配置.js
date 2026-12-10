  /* ---------------- 批量 ---------------- */
  function openBatch() {
    var ids = Object.keys(ST.sel).filter(function (i) { return ST.sel[i]; });
    if (!ids.length) { toast('请先勾选要操作的行', 'err'); return; }
    var k = ST.mod;
    var fldSet = {};
    (FB.fields(k) || []).forEach(function (f) { fldSet[f.k] = 1; });
    function hasFld(x) { return !!fldSet[x]; }
    var body = '<p class="modal-text">已选中 <b>' + ids.length + '</b> 条记录，选择要执行的操作：</p>' +
      '<div class="batch-list">' +
      '<label class="batch-row"><input type="radio" name="batchAct" value="status" checked><span>批量修改状态</span>' +
      '<select class="inp sm" id="batchStatus">' + Object.keys(FB.STATUS).map(function (s) {
        return '<option value="' + esc(s) + '">' + esc(s) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="batch-row"><input type="radio" name="batchAct" value="dim"><span>批量修改业务维度</span>' +
      '<select class="inp sm" id="batchDim">' + FB.dims(k).map(function (d) {
        return '<option value="' + esc(d) + '">' + esc(d) + '</option>';
      }).join('') + '</select></label>' +
      (k === 'receivable' || k === 'payable' ? '<label class="batch-row"><input type="radio" name="batchAct" value="due"><span>批量修改' + (k === 'payable' ? '到期日' : '约定回款日') + '</span>' +
        '<input class="inp sm" id="batchDue" type="date" value="' + esc(ST.month) + '-28"></label>' : '') +
      (k === 'receivable' || k === 'payable' ? '<label class="batch-row"><input type="radio" name="batchAct" value="settle"><span>按比例冲销（' + (k === 'payable' ? '付款' : '收款') + '冲减未' + (k === 'payable' ? '付' : '收') + '余额）</span>' +
        '<input class="inp sm num" id="batchPct" type="text" inputmode="decimal" placeholder="如 30%" style="max-width:96px"></label>' : '') +
      /* v73：批量改日期 / 改费用归属 —— 补单时日期错了、费用归错科目，以前只能一条条点开改 */
      (hasFld('date') ? '<label class="batch-row"><input type="radio" name="batchAct" value="date"><span>批量修改业务日期</span>' +
        '<input class="inp sm" id="batchDate" type="date" value="' + esc(ST.month) + '-01"></label>' : '') +
      (hasFld('budgetItem') ? '<label class="batch-row"><input type="radio" name="batchAct" value="budgetItem"><span>批量修改费用归属</span>' +
        '<select class="inp sm" id="batchItem">' + FB.dims(k).concat(['销售费用', '管理费用', '研发费用']).filter(function (x, i, a) { return a.indexOf(x) === i; }).map(function (d) {
          return '<option value="' + esc(d) + '">' + esc(d) + '</option>';
        }).join('') + '</select></label>' : '') +
      '<label class="batch-row"><input type="radio" name="batchAct" value="del"><span class="danger-text">批量删除所选记录（不可撤销）</span></label>' +
      '</div>';
    var mask = modal({
      title: '批量操作', sub: FB.moduleName(k) + ' · ' + U.mLabel(ST.month), body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="okBatch">执行</button>'
    });
    mask.querySelector('#okBatch').addEventListener('click', function () {
      var act = (mask.querySelector('input[name="batchAct"]:checked') || {}).value;
      if (act === 'del') {
        // P1：批量删除二次确认（原实现点一下就直接删）
        var c = modal({
          title: '确认批量删除？', size: 'narrow',
          sub: FB.moduleName(k) + ' · ' + ids.length + ' 条记录',
          body: '<p class="modal-text">将删除选中的 <b>' + ids.length + '</b> 条记录。删除后可用快捷键 <b>Ctrl/⌘+Z</b> 撤销一次，也可从「审计日志」查看明细。</p>',
          footer: '<button class="btn ghost" data-close>取消</button><button class="btn danger" id="okBatchDel">确认删除 ' + ids.length + ' 条</button>'
        });
        c.querySelector('#okBatchDel').addEventListener('click', function () {
          FB.deleteMany(k, ids);
          ids.forEach(function (i) { delete ST.sel[i]; });
          closeModal(c);
          closeModal(mask);
          toast('已删除 ' + ids.length + ' 条记录，可 Ctrl/⌘+Z 撤销');
          render();
        });
        return;
      } else if (act === 'due') {
        var dv = mask.querySelector('#batchDue').value;
        if (!dv) { toast('请先选一个日期', 'err'); return; }
        var okN = 0;
        ids.forEach(function (i) {
          var r = FB.updateRecord(k, i, k === 'payable' ? { dueDate: dv } : { dueDate: dv });
          if (r) okN++;
        });
        toast('已把 ' + okN + ' 条记录的' + (k === 'payable' ? '到期日' : '约定回款日') + '改为 ' + dv);
      } else if (act === 'date') {
        var dd = mask.querySelector('#batchDate').value;
        if (!dd) { toast('请先选一个日期', 'err'); return; }
        var dn = 0;
        ids.forEach(function (i) { if (FB.updateRecord(k, i, { date: dd })) dn++; });
        toast('已把 ' + dn + ' 条记录的业务日期改为 ' + dd);
        closeModal(mask); render(); return;
      } else if (act === 'budgetItem') {
        var bi = mask.querySelector('#batchItem').value;
        if (!bi) { toast('请先选一个归属', 'err'); return; }
        var bn = 0;
        ids.forEach(function (i) { if (FB.updateRecord(k, i, { budgetItem: bi })) bn++; });
        toast('已把 ' + bn + ' 条记录的费用归属改为「' + bi + '」');
        closeModal(mask); render(); return;
      } else if (act === 'settle') {
        var pv = numInput(mask.querySelector('#batchPct').value);
        var pctNum = /%/.test(mask.querySelector('#batchPct').value) ? pv : pv;
        if (!(pctNum > 0)) { toast('请填写冲销比例，如 30%', 'err'); return; }
        var rate = pctNum > 1 ? pctNum / 100 : pctNum;
        var done = 0, amtSum = 0;
        ids.forEach(function (i) {
          var rec = (FB.records(k) || []).filter(function (x) { return x.id === i; })[0];
          if (!rec) return;
          var open = (rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0));
          var take = Math.round(open * rate * 100) / 100;
          if (take <= 0.005) return;
          var patch = { openAmt: Math.round((open - take) * 100) / 100 };
          if (k === 'payable') patch.paid = Math.round(((+rec.paid || 0) + take) * 100) / 100;
          if (patch.openAmt <= 0.005) patch.status = '已完成';
          var sb = (rec.settledBy || []).slice();
          sb.push(k === 'payable' ? { at: ST.month, amt: take } : { at: ST.month, amt: take });
          patch.settledBy = sb;
          if (FB.updateRecord(k, i, patch)) { done++; amtSum += take; }
        });
        toast('已按 ' + Math.round(rate * 100) + '% 冲销 ' + done + ' 条，共 ' + moneyFmt(amtSum));
      } else if (act === 'status') {
        var v = mask.querySelector('#batchStatus').value;
        ids.forEach(function (i) { FB.updateRecord(k, i, { status: v }); });
        toast('已更新 ' + ids.length + ' 条记录状态');
      } else {
        var d = mask.querySelector('#batchDim').value;
        ids.forEach(function (i) { FB.updateRecord(k, i, { dim: d }); });
        toast('已更新 ' + ids.length + ' 条记录维度');
      }
      closeModal(mask);
      render();
    });
  }

  /* ---------------- 字段配置 ---------------- */
  function openFields() {
    var k = ST.mod;
    var tab = 'field';

    var mask = modal({
      eyebrow: '数据结构',
      title: '字段配置 · ' + FB.moduleName(k),
      sub: '自定义字段、显示顺序、业务维度与选项内容',
      size: 'wide',
      body: '<div id="fieldPane"></div>',
      footer: '<button class="btn ghost" data-close>完成</button>'
    });

    function renderPane() {
      var pane = mask.querySelector('#fieldPane');
      var h = '<div class="tabs">' +
        '<button class="tab' + (tab === 'field' ? ' on' : '') + '" data-tab="field">字段与列</button>' +
        '<button class="tab' + (tab === 'dim' ? ' on' : '') + '" data-tab="dim">业务维度与选项</button></div>';
      if (tab === 'field') {
        h += '<div class="field-list">';
        FB.fields(k).forEach(function (f, i) {
          h += '<div class="field-row" data-fk="' + f.k + '">' +
            '<div class="fr-main"><span class="fr-label">' + esc(f.label) + '</span>' +
            '<span class="fr-type">' + typeName(f.type) + '</span>' +
            (f.req ? '<span class="pill-mini">必填</span>' : '') +
            (f.custom ? '<span class="pill-mini custom">自定义</span>' : '') + '</div>' +
            '<div class="fr-ops">' +
            '<button class="icon-btn" data-fmove="-1" ' + (i === 0 ? 'disabled' : '') + ' title="上移">↑</button>' +
            '<button class="icon-btn" data-fmove="1" ' + (i === FB.fields(k).length - 1 ? 'disabled' : '') + ' title="下移">↓</button>' +
            '<label class="mini-switch"><input type="checkbox" data-fshow' + (f.show ? ' checked' : '') + '><span></span>显示</label>' +
            '<button class="icon-btn" data-frename title="重命名">✎</button>' +
            (f.custom ? '<button class="icon-btn danger" data-fdel title="删除字段">✕</button>' : '') +
            '</div></div>';
        });
        h += '</div>';
        h += '<div class="add-field"><div class="af-grid">' +
          '<input class="inp" id="nfLabel" placeholder="字段名称，如：合同编号">' +
          '<select class="inp" id="nfType">' +
          '<option value="text">文本</option><option value="number">数字</option>' +
          '<option value="money">金额</option><option value="date">日期</option>' +
          '<option value="percent">百分比</option><option value="select">选项</option></select>' +
          '<input class="inp" id="nfOptions" placeholder="选项内容，用逗号分隔（仅选项类型）">' +
          '<button class="btn primary sm" id="addFieldBtn">新增自定义字段</button>' +
          '</div></div>';
      } else {
        h += '<p class="modal-text">下面是「业务维度」可选内容，会出现在录入下拉框、筛选与结构分析里。改动后历史数据不受影响。</p>';
        h += '<div class="opt-wrap">' + FB.dims(k).map(function (d) {
          return '<span class="opt-chip" data-dim="' + esc(d) + '">' + esc(d) + '<button data-dimdel title="删除">✕</button></span>';
        }).join('') + '</div>';
        h += '<div class="add-field"><div class="af-grid two">' +
          '<input class="inp" id="ndValue" placeholder="新增维度名称，如：设备销售">' +
          '<button class="btn primary sm" id="addDimBtn">添加</button></div></div>';
        h += '<p class="modal-sub" style="margin-top:18px">系统标题与导航文字请到左侧「编辑导航与标题」修改。</p>';
      }
      pane.innerHTML = h;

      $$('[data-tab]', pane).forEach(function (b) {
        b.addEventListener('click', function () { tab = b.getAttribute('data-tab'); renderPane(); });
      });

      if (tab === 'field') {
        $$('.field-row', pane).forEach(function (row) {
          var fk = row.getAttribute('data-fk');
          row.querySelector('[data-fshow]').addEventListener('change', function (e) {
            FB.updateField(k, fk, { show: e.target.checked ? 1 : 0 });
            toast('列显示已更新');
          });
          var up = row.querySelector('[data-fmove="-1"]');
          var down = row.querySelector('[data-fmove="1"]');
          if (up) up.addEventListener('click', function () { FB.moveField(k, fk, -1); renderPane(); render(); });
          if (down) down.addEventListener('click', function () { FB.moveField(k, fk, 1); renderPane(); render(); });
          row.querySelector('[data-frename]').addEventListener('click', function () {
            var f = FB.fields(k).filter(function (x) { return x.k === fk; })[0];
            var v = window.prompt('修改字段显示名称', f.label);
            if (v && v.trim()) { FB.updateField(k, fk, { label: v.trim() }); renderPane(); render(); }
          });
          var del = row.querySelector('[data-fdel]');
          if (del) del.addEventListener('click', function () {
            if (!window.confirm('删除该自定义字段后，所有记录里这一列的数据也会被清除，确定吗？')) return;
            FB.removeField(k, fk); toast('字段已删除'); renderPane(); render();
          });
        });
        pane.querySelector('#addFieldBtn').addEventListener('click', function () {
          var label = pane.querySelector('#nfLabel').value.trim();
          var type = pane.querySelector('#nfType').value;
          var opts = pane.querySelector('#nfOptions').value.split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean);
          if (!label) { toast('请填写字段名称', 'err'); return; }
          if (FB.fields(k).some(function (f) { return f.label === label; })) { toast('已存在同名字段', 'err'); return; }
          FB.addField(k, { label: label, type: type, req: 0, options: type === 'select' ? opts : [] });
          toast('已新增字段「' + label + '」');
          renderPane(); render();
        });
      } else {
        $$('[data-dimdel]', pane).forEach(function (b) {
          b.addEventListener('click', function (e) {
            e.stopPropagation();
            var chip = b.closest('[data-dim]');
            FB.removeDim(k, chip.getAttribute('data-dim'));
            renderPane();
          });
        });
        pane.querySelector('#addDimBtn').addEventListener('click', function () {
          var v = pane.querySelector('#ndValue').value.trim();
          if (!v) return;
          if (!FB.addDim(k, v)) { toast('该维度已存在', 'err'); return; }
          toast('已添加维度「' + v + '」');
          renderPane();
        });
      }
    }
    renderPane();
  }

  function typeName(t) {
    return { text: '文本', number: '数字', money: '金额', date: '日期', percent: '百分比', select: '选项' }[t] || t;
  }

  /* ---------------- 标题与导航 ---------------- */
  function openBrand() {
    var s = FB.settings();
    var body =
      '<div class="brand-form">' +
      '<div class="field"><label>系统标题</label><input class="inp" id="bfTitle" value="' + esc(s.title) + '"></div>' +
      '<div class="field"><label>标题下方说明</label><input class="inp" id="bfSub" value="' + esc(s.subtitle) + '"></div>' +
      '<div class="field"><label>版本徽章</label><input class="inp" id="bfBadge" value="' + esc(s.brand) + '"></div>' +
      '</div>' +
      '<div class="nav-edit"><div class="nav-edit-title">导航名称</div>' +
      '<div class="nav-edit-list">' +
      '<div class="nav-edit-row"><span class="nav-badge">总</span><input class="inp" value="财务总览" disabled title="总览固定不可改名"></div>' +
      FB.navList().map(function (it) {
        return '<div class="nav-edit-row"><span class="nav-badge">' + esc(it.badge) + '</span>' +
          '<input class="inp" data-nav="' + it.k + '" value="' + esc(it.name) + '"></div>';
      }).join('') +
      '</div></div>';

    var mask = modal({
      eyebrow: '界面文字可编辑',
      title: '编辑导航与系统标题',
      sub: '修改后立即生效，只影响界面上看到的文字，不影响已有数据',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="saveBrand">保存文字</button>'
    });

    mask.querySelector('#saveBrand').addEventListener('click', function () {
      var t = mask.querySelector('#bfTitle').value.trim() || '财务工作台';
      var sb = mask.querySelector('#bfSub').value.trim();
      var bd = mask.querySelector('#bfBadge').value.trim();
      FB.setSettings({ title: t, subtitle: sb, brand: bd });
      $$('[data-nav]', mask).forEach(function (inp) {
        var k = inp.getAttribute('data-nav');
        var v = inp.value.trim();
        FB.setNavName(k, v || MOD[k].name);
      });
      closeModal(mask);
      renderNav();
      render();
      toast('界面文字已保存');
    });
  }

