/* ================= 19-档案优化套件（v292）=================
   基础资料与内控的 7 项能力，纯数据层，UI 在 src/app/31-档案优化套件.js：
   ① 维度档案（dimArchive / renameDimValue / mergeDimValues / setDimValues）
   ② 档案闲置分析（idleArchive / idleArchiveCSV）
   ③ 基础资料批量导入（unifiedImport）：科目表 / 部门负责人 / 账户 / 维度值
   ④ 关账与封存中心（closeCenter）：逐月状态 / 封存戳 / 签字 / 反关账理由
   ⑤ 固定分录模板（recurring）：折旧、摊销等每月重复凭证
   ⑥ 审计轨迹分析（auditTrail）：按人/动作/月份聚合 + CSV
   ⑦ 多账套合并报表（consolidation）：跨账套科目余额 + 抵消分录
   ============================================================ */
var FB = FB || {};
(function () {
  function r2(x) { var n = Number(x); return isFinite(n) ? Math.round(n * 100) / 100 : 0; }
  function s(x) { return String(x == null ? '' : x).trim(); }
  function clone(o) { return JSON.parse(JSON.stringify(o || {})); }
  function newId(p) { return p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }
  function moduleName(k) {
    try { return (FB.MODMAP && FB.MODMAP[k] && FB.MODMAP[k].name) || k; } catch (e) { return k; }
  }
  function log(action, mod, title, note) {
    if (FB.logAudit) FB.logAudit(action, mod, null, note || {});
  }
  function persist() { if (FB.save) FB.save(true); }

  /* ── ① 维度档案 ── */
  function dimKeys() {
    var keys = Object.keys(FB.db.dims || {});
    Object.keys(FB.db.fields || {}).forEach(function (k) {
      (FB.db.fields[k] || []).forEach(function (f) {
        if (f.dim && keys.indexOf(f.dim) < 0) keys.push(f.dim);
      });
    });
    return keys.sort();
  }
  /* 维度 key → 单据上的真实字段：内置维度（模块名）一律落在记录的 dim 字段，
     自定义维度字段（fields[mod] 里的 f.dim）落在 f.k 字段。 */
  function dimTargets(key) {
    var out = [], seen = {};
    var isMod = (FB.MODULES || []).some(function (m) { return m.k === key; });
    if (isMod && FB.db.records && FB.db.records[key]) out.push({ mod: key, field: 'dim' });
    Object.keys(FB.db.fields || {}).forEach(function (mod) {
      (FB.db.fields[mod] || []).forEach(function (f) {
        if (f.dim === key && FB.db.records && FB.db.records[mod]) {
          var tag = mod + ':' + f.k;
          if (!seen[tag]) { seen[tag] = 1; out.push({ mod: mod, field: f.k }); }
        }
      });
    });
    return out;
  }
  function eachDimRecord(key, fn) {
    dimTargets(key).forEach(function (t) {
      (FB.db.records[t.mod] || []).forEach(function (r) { fn(r, t.field, t.mod); });
    });
  }
  function dimUsage(key, val) {
    var n = 0, last = '', amount = 0;
    eachDimRecord(key, function (r, field) {
      if (r.status === '已作废') return;
      if (val == null) { if (s(r[field])) n++; return; }
      if (s(r[field]) === s(val)) {
        n++;
        amount = r2(amount + (+r.amount || 0));
        var d = String(r.date || r.month || '').slice(0, 7);
        if (d > last) last = d;
      }
    });
    return { count: n, last: last, amount: amount };
  }
  function dimArchive() {
    var usedBy = {};
    dimKeys().forEach(function (k) {
      usedBy[k] = dimTargets(k).map(function (t) { return t.mod; });
    });
    return dimKeys().map(function (k) {
      var vals = (FB.db.dims && FB.db.dims[k]) || [];
      return {
        key: k,
        mods: usedBy[k] || [],
        values: vals.map(function (v) {
          var u = dimUsage(k, v);
          return { name: v, count: u.count, last: u.last, amount: u.amount };
        }).sort(function (a, b) { return b.count - a.count || (a.name < b.name ? -1 : 1); })
      };
    });
  }
  /* 改一个维度值：同时改档案与所有单据上的该字段（可先试算 dryRun） */
  function renameDimValue(key, from, to, dryRun) {
    var f = s(from), t = s(to);
    if (!f || !t || f === t) return { ok: false, msg: '新名字不能为空或与原名相同' };
    var arr = (FB.db.dims && FB.db.dims[key]) || [];
    if (arr.indexOf(t) >= 0) return { ok: false, msg: '维度「' + key + '」里已经有「' + t + '」了（要合并请用 mergeDimValues）' };
    var n = 0;
    eachDimRecord(key, function (r, field) {
      if (s(r[field]) === f) { n++; if (!dryRun) r[field] = t; }
    });
    if (!dryRun) {
      FB.db.dims = FB.db.dims || {};
      FB.db.dims[key] = arr.map(function (x) { return x === f ? t : x; });
      log('维度重命名', 'dim', key + ' · ' + f + ' → ' + t, { note: '影响 ' + n + ' 条单据' });
      persist();
    }
    return { ok: true, count: n, from: f, to: t };
  }
  function mergeDimValues(key, from, to) {
    var f = s(from), t = s(to);
    if (!f || !t || f === t) return { ok: false, msg: '请选两个不同的维度值' };
    var arr = (FB.db.dims && FB.db.dims[key]) || [];
    if (arr.indexOf(f) < 0 || arr.indexOf(t) < 0) return { ok: false, msg: '两个值都要在维度档案里' };
    var n = 0;
    eachDimRecord(key, function (r, field) {
      if (s(r[field]) === f) { n++; r[field] = t; }
    });
    FB.db.dims[key] = arr.filter(function (x) { return x !== f; });
    log('维度合并', 'dim', key + ' · ' + f + ' → ' + t, { note: '影响 ' + n + ' 条单据' });
    persist();
    return { ok: true, count: n };
  }
  function setDimValues(key, values) {
    var out = [], seen = {};
    (values || []).forEach(function (v) {
      var t = s(v);
      if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    });
    FB.db.dims = FB.db.dims || {};
    FB.db.dims[key] = out;
    log('维度档案更新', 'dim', key, { note: '共 ' + out.length + ' 个值' });
    persist();
    return { ok: true, count: out.length };
  }

  /* ── ② 档案闲置分析 ── */
  function idleArchive() {
    var groups = [];
    // 科目：自定义且无发生额无余额
    (function () {
      var all = (FB.coaList && FB.coaList()) || [];
      var items = all.filter(function (c) { return c.custom; }).map(function (c) {
        var u = (FB.coaUsage && FB.coaUsage(c.code)) || { lines: 0, docs: [] };
        var bal = (FB.coaBalance && FB.coaBalance(c.code, null)) || 0;
        return { name: c.code + ' ' + c.name, refs: u.lines, amount: r2(bal), last: (u.docs && u.docs[0] && u.docs[0].date) || '' };
      }).filter(function (x) { return x.refs === 0 && Math.abs(x.amount) < 0.005; });
      groups.push({ key: 'coa', label: '科目表', total: all.length, items: items });
    })();
    // 往来单位
    (function () {
      var book = (FB.partyBook && FB.partyBook()) || [];
      groups.push({ key: 'party', label: '往来单位', total: book.length,
        items: book.filter(function (x) { return !x.count; }).map(function (x) {
          return { name: x.name, refs: 0, amount: 0, last: x.last || '' };
        }) });
    })();
    // 部门
    (function () {
      var book = (FB.ownerBook && FB.ownerBook()) || [];
      groups.push({ key: 'owner', label: '部门', total: book.length,
        items: book.filter(function (x) { return !x.count; }).map(function (x) {
          return { name: x.name, refs: 0, amount: 0, last: x.last || '' };
        }) });
    })();
    // 账户
    (function () {
      var accs = (FB.accountList && FB.accountList()) || [];
      var used = {}, opening = (FB.db.settings && FB.db.settings.accountOpening) || {};
      ((FB.db.records && FB.db.records.fund) || []).forEach(function (r) {
        if (r.status === '已作废') return;
        var a = s(r.account) || '基本户';
        used[a] = (used[a] || 0) + 1;
      });
      groups.push({ key: 'account', label: '账户', total: accs.length,
        items: accs.filter(function (a) { return !used[a.name] && !opening[a.name]; }).map(function (a) {
          return { name: a.name, refs: 0, amount: 0, last: '' };
        }) });
    })();
    // 维度值
    (function () {
      var items = [];
      dimArchive().forEach(function (d) {
        d.values.forEach(function (v) {
          if (!v.count) items.push({ name: d.key + ' · ' + v.name, refs: 0, amount: 0, last: '' });
        });
      });
      var total = dimArchive().reduce(function (a, d) { return a + d.values.length; }, 0);
      groups.push({ key: 'dim', label: '维度值', total: total, items: items });
    })();
    return { groups: groups, totalIdle: groups.reduce(function (a, g) { return a + g.items.length; }, 0) };
  }
  function idleArchiveCSV() {
    var d = idleArchive(), lines = [['类别', '档案名称', '引用次数', '金额', '最近使用']];
    d.groups.forEach(function (g) {
      g.items.forEach(function (x) { lines.push([g.label, x.name, x.refs, x.amount, x.last]); });
    });
    return '\ufeff' + lines.map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
  }

  /* ── ③ 基础资料批量导入 ── */
  var IMPORT_KINDS = {
    coa: { label: '科目表', cols: ['编码', '名称', '归类到标准科目'], tip: '编码如 6605.01；归类填标准科目编码（如 6602 管理费用），留空时自动按上级归类' },
    ownerHead: { label: '部门负责人', cols: ['部门', '负责人'], tip: '部门名按单据里的写法；负责人留空表示清除' },
    account: { label: '账户档案', cols: ['账户名', '类型'], tip: '类型填 现金 / 有票 / 混合，默认「有票」' },
    dim: { label: '维度值', cols: ['模块', '维度名', '值'], tip: '模块如 expense / income / cost；一个模块一个维度可写多行' }
  };
  function importTemplate(kind) {
    var k = IMPORT_KINDS[kind];
    if (!k) return '';
    return '\ufeff' + k.cols.join(',') + '\r\n' + ({
      coa: '6605.01,推广服务费,6602\r\n6605.02,展会费,6602',
      ownerHead: '销售部,张三\r\n生产部,李四',
      account: '微信零钱,现金\r\n建行基本户,有票',
      dim: 'expense,费用类型,差旅费\r\nexpense,费用类型,招待费'
    }[kind] || '');
  }
  function parseCSV(text) {
    var raw = String(text || '').replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var rows = [], cur = [], cell = '', q = false;
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i];
      if (q) {
        if (ch === '"' && raw[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') q = false;
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === '\t' || ch === ',') { cur.push(cell); cell = ''; }
      else if (ch === '\n') { cur.push(cell); rows.push(cur); cur = []; cell = ''; }
      else cell += ch;
    }
    cur.push(cell); rows.push(cur);
    return rows.filter(function (r) { return r.some(function (c) { return s(c); }); })
      .map(function (r) { return r.map(function (c) { return s(c); }); });
  }
  function unifiedImport(kind, text, opt) {
    var spec = IMPORT_KINDS[kind];
    if (!spec) return { ok: false, msg: '不支持的导入类型：' + kind };
    var rows = parseCSV(text);
    if (!rows.length) return { ok: false, msg: '没有读到任何内容' };
    // 首行若像表头就跳过（按每种导入的第一列列名判断，避免把数据行当表头吃掉）
    var headCells = rows[0].map(function (c) { return s(c).toLowerCase(); });
    var head0 = headCells[0] || '';
    var isHead = kind === 'coa' ? /^(编码|code|科目编码)$/.test(head0)
      : kind === 'ownerHead' ? /^(部门|department)$/.test(head0)
      : kind === 'account' ? /^(账户名|账户|account)$/.test(head0)
      : /^(模块|module)$/.test(head0);
    if (isHead) rows = rows.slice(1);
    var added = 0, skipped = 0, errors = [], done = [];
    rows.forEach(function (r, i) {
      var lineNo = i + 2, res;
      try {
        if (kind === 'coa') {
          res = (FB.coaAdd && FB.coaAdd({ code: r[0], name: r[1], base: r[2] })) || { ok: false, msg: 'coaAdd 不可用' };
        } else if (kind === 'ownerHead') {
          if (!r[0]) { res = { ok: false, msg: '部门名不能空' }; }
          else { (FB.setOwnerHead && FB.setOwnerHead(r[0], r[1] || '')); res = { ok: true, msg: (r[1] ? '负责人设为 ' + r[1] : '清除负责人') }; }
        } else if (kind === 'account') {
          if (!r[0]) { res = { ok: false, msg: '账户名不能空' }; }
          else {
            var k = /现金/.test(r[1] || '') ? 'cash' : (/混合/.test(r[1] || '') ? 'mixed' : 'bill');
            var exist = (FB.accountList && FB.accountList() || []).some(function (a) { return a.name === r[0]; });
            if (exist) skipped++; else added++;
            (FB.setAccount && FB.setAccount(r[0], k, { silent: true }));
            res = { ok: true, msg: exist ? '已存在，更新类型' : '新增' };
          }
        } else if (kind === 'dim') {
          if (!r[0] || !r[1] || !r[2]) { res = { ok: false, msg: '模块 / 维度名 / 值 三列都要填' }; }
          else {
            var key = r[0];
            FB.db.dims = FB.db.dims || {};
            FB.db.dims[key] = FB.db.dims[key] || [];
            var has = FB.db.dims[key].indexOf(r[2]) >= 0;
            if (has) { skipped++; res = { ok: true, msg: '已存在' }; }
            else { FB.db.dims[key].push(r[2]); res = { ok: true, msg: '新增' }; }
          }
        }
      } catch (e) { res = { ok: false, msg: e && e.message || String(e) }; }
      if (!res) res = { ok: false, msg: '导入失败' };
      if (res.ok === false) {
        errors.push({ line: lineNo, raw: r.join(' / '), msg: res.msg });
        if (kind === 'account' && /已存在/.test(res.msg)) skipped++;
      } else {
        if (kind !== 'account' && !(kind === 'dim' && res.msg === '已存在')) added++;
        done.push({ line: lineNo, msg: res.msg });
      }
    });
    if (kind === 'account' || kind === 'dim' || kind === 'ownerHead') {
      log('批量导入基础资料', kind, spec.label, { note: '成功 ' + added + ' 条，跳过 ' + skipped + ' 条，失败 ' + errors.length + ' 条' });
      persist();
    }
    return { ok: errors.length === 0, kind: kind, rows: rows.length, added: added, skipped: skipped, errors: errors };
  }

  /* ── ④ 关账与封存中心 ── */
  function closeCenter() {
    var months = (FB.MONTHS || []).slice().reverse();
    var rows = months.map(function (m) {
      var cl = (FB.db.closings && FB.db.closings[m]) || null;
      var seal = cl && cl.seal || null;
      var v = seal ? (FB.verifySeal && FB.verifySeal(m)) : null;
      var sign = (FB.db.signatures && FB.db.signatures[m]) || null;
      return {
        month: m, closed: !!cl, seal: seal, sign: sign,
        sealOk: v ? !!v.ok : null,
        sealHash: seal && seal.hash || '',
        by: seal && seal.by || (sign && sign.by) || '',
        at: cl && cl.at || '',
        yearClose: (m.slice(5, 7) === '12' && FB.db.yearClose && FB.db.yearClose[m.slice(0, 4)]) || null
      };
    });
    var events = (FB.db.audit || []).filter(function (a) {
      return /^(close|reopen|unseal)$/.test(a.action) || /封存|签字|关账|反关账/.test(String(a.title || ''));
    }).slice().reverse().slice(0, 50);
    return { rows: rows, events: events, closedCount: rows.filter(function (r) { return r.closed; }).length };
  }
  function closeWithReason(month, reason) {
    var r = (FB.closeMonth && FB.closeMonth(month, {})) || null;
    if (r && r.ok && reason) {
      log('关账说明', 'closing', month, { note: s(reason).slice(0, 200) });
      persist();
    }
    return r;
  }
  function reopenWithReason(month, reason) {
    var r = s(reason).slice(0, 200);
    if (!r) return { ok: false, msg: '反关账必须写理由，审计日志要留痕' };
    var res = (FB.reopenMonth && FB.reopenMonth(month, { reason: r })) || null;
    return res;
  }

  /* ── ⑤ 固定分录模板（折旧 / 摊销） ── */
  function recurringList() { return (FB.db.recurring || []).slice(); }
  function recurringSave(rec) {
    rec = rec || {};
    var memo = s(rec.memo), lines = (rec.lines || []).map(function (l) {
      return { acct: s(l.acct), dr: r2(l.dr), cr: r2(l.cr) };
    });
    var check = (FB.adjustCheck && FB.adjustCheck({ lines: lines })) || { ok: false, msg: '分录校验不可用' };
    if (!check.ok) return check;
    if (!memo) return { ok: false, msg: '请填模板名称' };
    var day = Math.min(28, Math.max(1, Math.round(+rec.day || 28)));
    FB.db.recurring = FB.db.recurring || [];
    var row = {
      id: s(rec.id) || newId('rc'),
      memo: memo, day: day, lines: check.lines,
      start: s(rec.start) || (FB.MONTHS && FB.MONTHS[0]) || '',
      end: s(rec.end) || '',
      at: new Date().toISOString(), by: (FB.operatorName ? FB.operatorName() : '')
    };
    var at = -1;
    FB.db.recurring.forEach(function (x, i) { if (x.id === row.id) at = i; });
    if (at >= 0) FB.db.recurring[at] = row; else FB.db.recurring.push(row);
    log(at >= 0 ? '改固定分录模板' : '新增固定分录模板', 'recurring', memo, { note: '每月 ' + day + ' 日，金额 ' + check.dr });
    persist();
    return { ok: true, row: row };
  }
  function recurringDel(id) {
    var n = (FB.db.recurring || []).length;
    FB.db.recurring = (FB.db.recurring || []).filter(function (x) { return x.id !== id; });
    if ((FB.db.recurring || []).length === n) return false;
    log('删除固定分录模板', 'recurring', id, {});
    persist();
    return true;
  }
  /* 按月生成草稿调整凭证（不自动过账；已存在的同月同模板不重复生成） */
  function recurringGenerate(month) {
    var mo = s(month).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mo)) return { ok: false, msg: '月份格式不对' };
    if (FB.isClosed && FB.isClosed(mo)) return { ok: false, msg: mo + ' 已关账，不能生成凭证' };
    var made = [], skipped = [], errors = [];
    (FB.db.recurring || []).forEach(function (t) {
      if (t.start && mo < t.start) { skipped.push({ memo: t.memo, why: '早于起始月' }); return; }
      if (t.end && mo > t.end) { skipped.push({ memo: t.memo, why: '晚于截止月' }); return; }
      var date = mo + '-' + String(Math.min(28, Math.max(1, +t.day || 28))).replace(/^(\d)$/, '0$1');
      var memo = t.memo + ' · ' + mo;
      var exists = (FB.db.adjust || []).some(function (a) {
        return a.memo === memo && String(a.date || '').slice(0, 7) === mo && a._tplId === t.id;
      });
      if (exists) { skipped.push({ memo: t.memo, why: '本月已生成' }); return; }
      var r = (FB.adjustSave && FB.adjustSave({ date: date, memo: memo, lines: t.lines })) || { ok: false, msg: 'adjustSave 不可用' };
      if (r.ok) {
        var row = (FB.db.adjust || []).filter(function (a) { return a.id === r.id; })[0];
        if (row) row._tplId = t.id;
        made.push({ memo: memo, id: r.id });
      } else errors.push({ memo: t.memo, why: r.msg });
    });
    if (made.length) persist();
    return { ok: true, month: mo, made: made, skipped: skipped, errors: errors };
  }

  /* ── ⑥ 审计轨迹分析 ── */
  function auditTrail() {
    var log = (FB.db.audit || []).slice();
    var byAct = {}, byActor = {}, byMonth = {}, byMod = {};
    var blocked = 0, closeOps = 0;
    log.forEach(function (a) {
      var act = s(a.action) || '未分类', who = s(a.actor) || '(未署名)',
        mo = String(a.t || a.at || '').slice(0, 7) || '未知', mod = s(a.mod) || '通用';
      byAct[act] = (byAct[act] || 0) + 1;
      byActor[who] = (byActor[who] || 0) + 1;
      byMonth[mo] = (byMonth[mo] || 0) + 1;
      byMod[mod] = (byMod[mod] || 0) + 1;
      if (a.result === 'blocked' || act === 'blocked') blocked++;
      if (/^(close|reopen|unseal)$/.test(act)) closeOps++;
    });
    function top(map, n) {
      return Object.keys(map).map(function (k) { return { name: k, count: map[k] }; })
        .sort(function (a, b) { return b.count - a.count; }).slice(0, n || 10);
    }
    var seals = (FB.db.closings || {});
    var sealBad = Object.keys(seals).filter(function (m) {
      return seals[m] && seals[m].seal && FB.verifySeal && !FB.verifySeal(m).ok;
    });
    return {
      total: log.length, blocked: blocked, closeOps: closeOps, sealBad: sealBad,
      first: log.length ? String(log[0].t || log[0].at || '').slice(0, 19) : '',
      last: log.length ? String(log[log.length - 1].t || log[log.length - 1].at || '').slice(0, 19) : '',
      byAct: top(byAct, 12), byActor: top(byActor, 12), byMonth: top(byMonth, 12), byMod: top(byMod, 12)
    };
  }
  function auditTrailCSV() {
    var d = auditTrail(), lines = [['维度', '名称', '次数']];
    ['byAct', 'byActor', 'byMonth', 'byMod'].forEach(function (k) {
      d[k].forEach(function (x) { lines.push([k, x.name, x.count]); });
    });
    return '\ufeff' + lines.map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
  }

  /* ── ⑦ 多账套合并报表 + 抵消分录 ── */
  function eliminations() { return (FB.db.consolElim || []).slice(); }
  function eliminationSave(rec) {
    rec = rec || {};
    var dr = s(rec.drAcct), cr = s(rec.crAcct), amt = r2(rec.amount);
    if (!dr || !cr || dr === cr) return { ok: false, msg: '借贷科目不能空且不能相同' };
    if (!FB.vlAcctOf || !FB.vlAcctOf(dr) || !FB.vlAcctOf(cr)) return { ok: false, msg: '科目不存在，请从下拉里选' };
    if (Math.abs(amt) < 0.005) return { ok: false, msg: '金额不能为 0' };
    FB.db.consolElim = FB.db.consolElim || [];
    var row = {
      id: s(rec.id) || newId('elim'), month: s(rec.month) || (FB.DATA_END || ''),
      memo: s(rec.memo) || '内部往来抵消', drAcct: dr, crAcct: cr, amount: amt,
      at: new Date().toISOString(), by: (FB.operatorName ? FB.operatorName() : '')
    };
    var at = -1;
    FB.db.consolElim.forEach(function (x, i) { if (x.id === row.id) at = i; });
    if (at >= 0) FB.db.consolElim[at] = row; else FB.db.consolElim.push(row);
    log(at >= 0 ? '改合并抵消分录' : '新增合并抵消分录', 'consol', row.memo,
      { note: '借 ' + dr + ' / 贷 ' + cr + ' ' + amt });
    persist();
    return { ok: true, row: row };
  }
  function eliminationDel(id) {
    var n = (FB.db.consolElim || []).length;
    FB.db.consolElim = (FB.db.consolElim || []).filter(function (x) { return x.id !== id; });
    if ((FB.db.consolElim || []).length === n) return false;
    log('删除合并抵消分录', 'consol', id, {});
    persist();
    return true;
  }
  /* 合并：按账套逐本取科目余额表，再按科目汇总 + 抵消分录 */
  function consolidation(month, bookIds) {
    var mo = s(month).slice(0, 7) || FB.DATA_END;
    var all = (FB.books && FB.books()) || [{ id: 'main', name: '默认账套' }];
    var ids = (bookIds && bookIds.length ? bookIds : all.map(function (b) { return b.id; }))
      .filter(function (id, i, a) { return a.indexOf(id) === i; });
    var byBook = [], total = {};
    ids.forEach(function (id) {
      var name = (all.filter(function (b) { return b.id === id; })[0] || {}).name || id;
      var rows = [];
      try {
        rows = (FB.withBookData && FB.withBookData(id, function () {
          return FB.coaTrialBalance ? FB.coaTrialBalance(mo) : [];
        })) || [];
      } catch (e) { rows = []; }
      var bal = 0;
      rows.forEach(function (r) {
        var k = r.code, cur = total[k] || (total[k] = {
          code: k, name: r.name, type: r.type, normal: r.normal, reportSt: r.reportSt, reportLine: r.reportLine,
          balance: 0, monthAmount: 0, books: {}
        });
        cur.balance = r2(cur.balance + r.balance);
        cur.monthAmount = r2(cur.monthAmount + r.monthAmount);
        cur.books[id] = r2(r.balance);
        bal = r2(bal + r.balance);
      });
      byBook.push({ id: id, name: name, rows: rows.length, balance: bal, error: null });
    });
    // 抵消分录：借增贷减（按科目的借贷方向折算成余额变动）
    var elims = eliminations().filter(function (e) { return !e.month || e.month === mo; });
    elims.forEach(function (e) {
      [ [e.drAcct, +e.amount || 0], [e.crAcct, -(+e.amount || 0)] ].forEach(function (pair) {
        var cur = total[pair[0]];
        if (!cur) return;
        var sign = (cur.normal === 'C' || cur.normal === 'cr' || cur.normal === '贷') ? -1 : 1;
        cur.balance = r2(cur.balance + sign * pair[1]);
      });
    });
    var lines = Object.keys(total).sort().map(function (k) { return total[k]; })
      .filter(function (r) { return Math.abs(r.balance) >= 0.005 || Math.abs(r.monthAmount) >= 0.005; });
    // 按资产负债表 / 利润表行粗分（沿用科目自带的 reportSt / reportLine）
    var byStmt = { bs: { asset: 0, liab: 0, equity: 0 }, pnl: { income: 0, expense: 0 } };
    lines.forEach(function (r) {
      var t = String(r.type || ''), v = r.balance;
      if (/资产/.test(t)) byStmt.bs.asset = r2(byStmt.bs.asset + v);
      else if (/负债/.test(t)) byStmt.bs.liab = r2(byStmt.bs.liab + v);
      else if (/权益/.test(t)) byStmt.bs.equity = r2(byStmt.bs.equity + v);
      else if (/收入/.test(t)) byStmt.pnl.income = r2(byStmt.pnl.income + v);
      else if (/成本|费用/.test(t)) byStmt.pnl.expense = r2(byStmt.pnl.expense + v);
    });
    return {
      month: mo, books: byBook, lines: lines, eliminations: elims,
      byStmt: byStmt, balanceGap: r2(byStmt.bs.asset - byStmt.bs.liab - byStmt.bs.equity)
    };
  }

  FB.dimKeys = dimKeys;
  FB.dimTargets = dimTargets;
  FB.dimArchive = dimArchive;
  FB.dimUsage = dimUsage;
  FB.renameDimValue = renameDimValue;
  FB.mergeDimValues = mergeDimValues;
  FB.setDimValues = setDimValues;
  FB.idleArchive = idleArchive;
  FB.idleArchiveCSV = idleArchiveCSV;
  FB.IMPORT_KINDS = IMPORT_KINDS;
  FB.importTemplate = importTemplate;
  FB.parseCSV = parseCSV;
  FB.unifiedImport = unifiedImport;
  FB.closeCenter = closeCenter;
  FB.closeWithReason = closeWithReason;
  FB.reopenWithReason = reopenWithReason;
  FB.recurringList = recurringList;
  FB.recurringSave = recurringSave;
  FB.recurringDel = recurringDel;
  FB.recurringGenerate = recurringGenerate;
  FB.auditTrail = auditTrail;
  FB.auditTrailCSV = auditTrailCSV;
  FB.eliminations = eliminations;
  FB.eliminationSave = eliminationSave;
  FB.eliminationDel = eliminationDel;
  FB.consolidation = consolidation;
})();
