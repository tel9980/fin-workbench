/* ================= 18-基础资料健康检查（v292）=================
   一个入口看 5 类档案的健康状况：科目表 / 往来单位 / 部门 / 账户 / 维度。
   每类返回 { items: [...], summary: {total, bad, warn, ok} }，页面按严重度排序。
   纯只读：不改 FB.db，不写审计（本页就是给人看的，不产生业务动作）。 */

var FB = FB || {};
(function () {
  /* ── 通用：严重度 ── */
  var SEV = { err: 'err', warn: 'warn', info: 'info' };
  function sevLabel(s) { return s === 'err' ? '差' : (s === 'warn' ? '注意' : '提示'); }

  /* ── ① 科目表 ── */
  function coaHealth() {
    var items = [];
    var all = (FB.coaList && FB.coaList()) || [];
    var builtin = all.filter(function (c) { return !c.custom; });
    var custom = all.filter(function (c) { return c.custom; });
    var byCode = {};
    all.forEach(function (c) { (byCode[c.code] = byCode[c.code] || []).push(c); });

    // 编码重复（同编码出现两条）
    Object.keys(byCode).forEach(function (code) {
      if (byCode[code].length > 1) {
        items.push({ sev: SEV.err, code: code, name: byCode[code][0].name,
          msg: '编码重复：' + byCode[code].map(function (c) { return c.name + (c.custom ? '（自定义）' : '（内置）'); }).join(' / '),
          fix: '删掉多余的自定义科目（有余额禁删时先改名挪走）' });
      }
    });

    // 编码不合规（不是 4 位数字 + 可选 .1-6 位）
    all.forEach(function (c) {
      if (!/^\d{4}([.]?\d{1,6})?$/.test(c.code)) {
        items.push({ sev: SEV.warn, code: c.code, name: c.name,
          msg: '编码不符合 4 位数字规范（' + c.code + '），可能影响报表取数',
          fix: '改编码：管理页点编辑，改成 1001 / 1001.01 这种格式' });
      }
    });

    // 自定义科目：无发生额也无余额（闲置）
    custom.forEach(function (c) {
      var u = (FB.coaUsage && FB.coaUsage(c.code)) || { lines: 0, docs: [] };
      var bal = (FB.coaBalance && FB.coaBalance(c.code, null)) || 0;
      if (u.lines === 0 && Math.abs(bal) < 0.005) {
        items.push({ sev: SEV.info, code: c.code, name: c.name,
          msg: '建了但从未用过（无发生额、无余额）',
          fix: '用不到就删掉，保持科目表干净；要留着以后用就先记一笔备注' });
      }
    });

    // 停用的科目还有余额
    all.forEach(function (c) {
      if (c.off) {
        var bal = (FB.coaBalance && FB.coaBalance(c.code, null)) || 0;
        if (Math.abs(bal) >= 0.005) {
          items.push({ sev: SEV.err, code: c.code, name: c.name,
            msg: '已停用但余额不为 0（' + bal + '），停用不等于清零',
            fix: '先做一笔调整凭证把余额转走，再停用' });
        }
      }
    });

    // 内置科目被删（对比标准科目表）
    var builtinCodes = Object.assign({}, FB.VL_ACCT || {});
    builtin.forEach(function (c) { delete builtinCodes[c.code]; });
    Object.keys(builtinCodes).forEach(function (code) {
      items.push({ sev: SEV.err, code: code, name: builtinCodes[code].name,
        msg: '内置标准科目缺失（报表按它出数，这一行会空）',
        fix: '去科目表管理页「恢复内置科目」，或手动加回' });
    });

    return summarize(items, all.length, '科目');
  }

  /* ── ② 往来单位 ── */
  function partyHealth() {
    var items = [];
    var book = (FB.partyBook && FB.partyBook()) || [];
    var infoMap = {};
    Object.keys(FB.db.aliases || {}).forEach(function (k) {
      var v = FB.db.aliases[k];
      if (v && v.name) infoMap[v.name] = v;
    });
    var creditList = (FB.partyCreditList && FB.partyCreditList(null)) || { list: [] };

    // 从未出现在任何单据中（档案里有、单据里没有）
    book.forEach(function (p) {
      if (p.count === 0) {
        items.push({ sev: SEV.info, name: p.name,
          msg: '建了档案但从未出现在任何单据里',
          fix: '用不到就删；要留着以后用就先记一笔备注' });
      }
    });

    // 名称疑似重复（复用 partySuggest 的口径）
    var sug = (FB.partySuggest && FB.partySuggest()) || [];
    sug.forEach(function (s) {
      items.push({ sev: SEV.warn, name: s.a + ' ↔ ' + s.b,
        msg: '疑似同一户：' + s.why,
        fix: '去客户与供应商页确认后点合并' });
    });

    // 信用额度超限
    (creditList.list || []).forEach(function (c) {
      if (c.over > 0) {
        items.push({ sev: SEV.warn, name: c.name,
          msg: '应收未结 ' + fmtMoney(c.open) + ' 超过信用额度 ' + fmtMoney(c.limit) + '（超 ' + fmtMoney(c.over) + '）',
          fix: '要么催款，要么调额度（客户档案里改）' });
      }
    });

    return summarize(items, book.length, '往来单位');
  }

  /* ── ③ 部门 ── */
  function ownerHealth() {
    var items = [];
    var book = (FB.ownerBook && FB.ownerBook()) || [];

    // 从未被引用的部门
    book.forEach(function (o) {
      if (o.count === 0) {
        items.push({ sev: SEV.info, name: o.name,
          msg: '建了档案但从未被任何单据引用',
          fix: '用不到就删；要留着以后用就先记一笔备注' });
      }
    });

    // 近义部门
    var sug = (FB.ownerSuggest && FB.ownerSuggest()) || [];
    sug.forEach(function (s) {
      items.push({ sev: SEV.warn, name: s.a + ' ↔ ' + s.b,
        msg: '疑似同一个部门：' + s.why,
        fix: '去部门档案页确认后点合并' });
    });

    return summarize(items, book.length, '部门');
  }

  /* ── ④ 账户 ── */
  function accountHealth() {
    var items = [];
    var accounts = (FB.accountList && FB.accountList()) || [];
    var fundRecs = (FB.db.records && FB.db.records.fund) || [];

    // 账户在资金流水里出现次数
    var useCount = {};
    var hasOpening = {};
    fundRecs.forEach(function (r) {
      if (r.status === '已作废') return;
      var a = r.account || '基本户';
      useCount[a] = (useCount[a] || 0) + 1;
    });
    var openMap = (FB.db.settings && FB.db.settings.accountOpening) || {};
    Object.keys(openMap).forEach(function (k) { hasOpening[k] = 1; });

    accounts.forEach(function (a) {
      // 只有期初、没有流水
      if (hasOpening[a.name] && !useCount[a.name]) {
        items.push({ sev: SEV.warn, name: a.name,
          msg: '只有期初余额、从未有过流水 —— 对账单余额会一直停在期初',
          fix: '要么补流水，要么把期初清掉' });
      }
      // 既无期初也无流水
      if (!hasOpening[a.name] && !useCount[a.name]) {
        items.push({ sev: SEV.info, name: a.name,
          msg: '建了档案但既无期初也无流水',
          fix: '用不到就删掉' });
      }
    });

    // 有流水但没有期初（余额从 0 起算，可能与实际不符）
    Object.keys(useCount).forEach(function (name) {
      if (!hasOpening[name] && !accounts.filter(function (a) { return a.name === name; }).length) {
        items.push({ sev: SEV.info, name: name,
          msg: '资金流水里出现了这个账户名，但账户档案里没有',
          fix: '去账户档案里补上，否则对账单勾不上' });
      }
    });

    return summarize(items, accounts.length, '账户');
  }

  /* ── ⑤ 维度 ── */
  function dimHealth() {
    var items = [];
    var allDims = FB.db.dims || {};
    var dimKeys = Object.keys(allDims);

    // 维度本身：从没被任何模块使用（内置维度的取值落在记录的 dim 字段）
    dimKeys.forEach(function (dk) {
      var targets = FB.dimTargets ? FB.dimTargets(dk) : [];
      if (!targets.length) {
        items.push({ sev: SEV.info, name: dk,
          msg: '定义了但没有任何模块的字段挂它',
          fix: '要么挂到字段上，要么删掉' });
      }
    });

    // 维度值：从未被任何单据使用
    dimKeys.forEach(function (dk) {
      var vals = allDims[dk];
      if (!vals || !vals.length) {
        items.push({ sev: SEV.warn, name: dk,
          msg: '这个维度一个值都没有',
          fix: '加几个值，否则字段下拉是空的' });
        return;
      }
      var used = {};
      (FB.dimTargets ? FB.dimTargets(dk) : [{ mod: dk, field: 'dim' }]).forEach(function (t) {
        (FB.db.records[t.mod] || []).forEach(function (r) {
          var v = r[t.field];
          if (v) used[String(v)] = 1;
        });
      });
      vals.forEach(function (v) {
        if (!used[String(v)]) {
          items.push({ sev: SEV.info, name: dk + ' · ' + v,
            msg: '维度值「' + v + '」从未被任何单据使用',
            fix: '用不到就删掉这个值' });
        }
      });
    });

    return summarize(items, dimKeys.length, '维度');
  }

  /* ── 汇总 ── */
  function summarize(items, total, label) {
    var bad = items.filter(function (x) { return x.sev === SEV.err; }).length;
    var warn = items.filter(function (x) { return x.sev === SEV.warn; }).length;
    var ok = total - items.length;
    return {
      items: items,
      summary: { total: total, bad: bad, warn: warn, info: items.length - bad - warn, ok: Math.max(0, ok), label: label }
    };
  }

  /* ── 全部五类 ── */
  function healthCheck() {
    return {
      coa: coaHealth(),
      party: partyHealth(),
      owner: ownerHealth(),
      account: accountHealth(),
      dim: dimHealth()
    };
  }

  function fmtMoney(x) {
    var n = +x || 0;
    var s2 = Math.abs(n) < 0.005 ? '0.00' : Math.abs(n).toFixed(2);
    return (n < 0 ? '−' : '') + s2.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  FB.healthCheck = healthCheck;
  FB.sevLabel = sevLabel;
  FB.coaHealth = coaHealth;
  FB.partyHealth = partyHealth;
  FB.ownerHealth = ownerHealth;
  FB.accountHealth = accountHealth;
  FB.dimHealth = dimHealth;
})();