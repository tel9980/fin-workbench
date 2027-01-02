  /* ---------- v212：复式凭证核对（影子账本进产品） ----------
     单据 → 复式凭证（每张借贷必须相等）→ 科目余额表 → 资产负债表 / 利润表，
     再和现行报表逐项对比。v214 起：该月凭证能完全复现现行报表时，报表取数切到凭证口径（见 vlActive）。
     不变量：①每张凭证 借 = 贷；②期末 资产 = 负债 + 权益（含累计利润）。
     差异指出的是「现行单式口径没表达出来的那一部分」，不是自动等于错账。 */
  var VL_ACCT = {
    '1001': { name: '货币资金', type: 'asset', normal: 'D' },
    '1122': { name: '应收账款', type: 'asset', normal: 'D' },
    '1123': { name: '预付账款', type: 'asset', normal: 'D' },
    '1405': { name: '存货', type: 'asset', normal: 'D' },
    '1221': { name: '其他应收款', type: 'asset', normal: 'D' },
    '1601': { name: '固定资产', type: 'asset', normal: 'D' },
    '1602': { name: '累计折旧', type: 'asset', normal: 'C' },
    '1801': { name: '长期待摊费用', type: 'asset', normal: 'D' },
    /* v291：《小企业会计准则》第八十条要求列示、以前科目表里没有的项目。
       （2501 在本系统一直是「短期借款」，长期借款另给 2502，避免改动历史凭证的科目含义。） */
    '1101': { name: '短期投资', type: 'asset', normal: 'D' },
    '1121': { name: '应收票据', type: 'asset', normal: 'D' },
    '1131': { name: '应收股利', type: 'asset', normal: 'D' },
    '1132': { name: '应收利息', type: 'asset', normal: 'D' },
    '1501': { name: '长期债券投资', type: 'asset', normal: 'D' },
    '1511': { name: '长期股权投资', type: 'asset', normal: 'D' },
    '1603': { name: '在建工程', type: 'asset', normal: 'D' },
    '1701': { name: '无形资产', type: 'asset', normal: 'D' },
    '1901': { name: '其他非流动资产', type: 'asset', normal: 'D' },
    '2201': { name: '应付票据', type: 'liability', normal: 'C' },
    '2231': { name: '应付利息', type: 'liability', normal: 'C' },
    '2232': { name: '应付利润', type: 'liability', normal: 'C' },
    '2401': { name: '递延收益', type: 'liability', normal: 'C' },
    '2502': { name: '长期借款', type: 'liability', normal: 'C' },
    '2701': { name: '长期应付款', type: 'liability', normal: 'C' },
    '2202': { name: '应付账款', type: 'liability', normal: 'C' },
    '2203': { name: '预收账款', type: 'liability', normal: 'C' },
    '2211': { name: '应付职工薪酬', type: 'liability', normal: 'C' },
    '2221': { name: '应交税费', type: 'liability', normal: 'C' },
    '2241': { name: '其他应付款', type: 'liability', normal: 'C' },
    '2501': { name: '短期借款', type: 'liability', normal: 'C' },
    '4001': { name: '实收资本', type: 'equity', normal: 'C' },
    '4104': { name: '未分配利润', type: 'equity', normal: 'C' },
    '6001': { name: '主营业务收入', type: 'revenue', normal: 'C' },
    '6051': { name: '其他业务收入', type: 'revenue', normal: 'C' },
    '6111': { name: '投资收益', type: 'revenue', normal: 'C' },
    '6301': { name: '营业外收入', type: 'revenue', normal: 'C' },
    '6401': { name: '主营业务成本', type: 'expense', normal: 'D' },
    '6402': { name: '其他业务成本', type: 'expense', normal: 'D' },
    '6403': { name: '税金及附加', type: 'expense', normal: 'D' },
    '6601': { name: '销售费用', type: 'expense', normal: 'D' },
    '6602': { name: '管理费用', type: 'expense', normal: 'D' },
    '6603': { name: '财务费用', type: 'expense', normal: 'D' },
    '6604': { name: '研发费用', type: 'expense', normal: 'D' },
    '6711': { name: '营业外支出', type: 'expense', normal: 'D' },
    '6801': { name: '所得税费用', type: 'expense', normal: 'D' }
  };
  /* ===== v256：完整科目表（可加子科目）+ 辅助核算 =====
     - 自定义科目存 db.coa[code] = { name, type, normal, base }：base 必填（归类到的标准科目），
       报表 / 余额 / 勾稽按 base 聚合；凭证行仍保留原科目 code 与名称。
     - 调整凭证明细行可带 aux = { party, dept, project }（辅助核算：往来 / 部门 / 项目），
       不影响金额与账平，只供按辅助项汇总（auxLedger）。 */
  function vlCoaMap() {
    if (!db.coa || typeof db.coa !== 'object' || Array.isArray(db.coa)) db.coa = {};
    return db.coa;
  }
  function vlAcctOf(code) {
    var c = String(code || '').trim();
    if (VL_ACCT[c]) return VL_ACCT[c];
    var x = vlCoaMap()[c] || vlCoaMap()[c.replace(/[．。]/g, '.')];
    return x ? { name: x.name, type: x.type, normal: x.normal, base: x.base, note: x.note || '', off: !!x.off, custom: true } : null;
  }
  /* 自定义科目 → 报表归类的标准科目；标准科目原样返回 */
  function vlBaseAcct(code) {
    code = String(code || '').trim();
    if (VL_ACCT[code]) return code;
    var x = vlCoaMap()[code] || vlCoaMap()[code.replace(/[．。]/g, '.')];
    return (x && VL_ACCT[x.base]) ? x.base : '';
  }
  function coaList() {
    var out = [];
    Object.keys(VL_ACCT).forEach(function (c) {
      out.push({ code: c, name: VL_ACCT[c].name, type: VL_ACCT[c].type, normal: VL_ACCT[c].normal, builtin: true });
    });
    var m = vlCoaMap();
    Object.keys(m).sort().forEach(function (c) {
      out.push({
        code: c, name: m[c].name, type: m[c].type, normal: m[c].normal, base: m[c].base,
        note: m[c].note || '', off: !!m[c].off, custom: true
      });
    });
    return out;
  }
  function coaAdd(rec) {
    rec = rec || {};
    var code = coaNormCode(rec.code), name = String(rec.name || '').trim(), base = String(rec.base || '').trim();
    var note = String(rec.note == null ? '' : rec.note).trim();
    if (!coaCodeOk(code)) return { ok: false, msg: '科目编码要 4 位数字，或 4 位后再接 1~6 位子码（如 6605、660501、6605.01）' };
    if (VL_ACCT[code] || vlCoaMap()[code]) return { ok: false, msg: '科目编码已存在：' + code };
    if (!name) return { ok: false, msg: '科目名称不能空' };
    /* 多级子科目：上级必须已存在（v268 起支持任意层级，不再只认 4 位父） */
    if (code.replace(/[^0-9]/g, '').length > 4) {
      var parent = coaNearestParent(code);
      if (!parent) {
        return { ok: false, msg: '上级科目不存在：先建 ' + code.replace(/[^0-9]/g, '').slice(0, 4) + ' 这个一级科目，再往下细分' };
      }
      /* 没指定归类时继承上级的归类，少一步操作 */
      if (!base) base = (vlCoaMap()[parent] && vlCoaMap()[parent].base) || parent;
    }
    if (!VL_ACCT[base]) return { ok: false, msg: '必须选一个归类到的标准科目（报表按它汇总）' };
    vlCoaMap()[code] = {
      name: name, type: VL_ACCT[base].type, normal: VL_ACCT[base].normal, base: base, note: note,
      at: new Date().toISOString(), by: (typeof operatorName === 'function' ? operatorName() : '')
    };
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('新增科目', 'coa', { id: code, name: name }, { note: '归类到 ' + base + ' ' + VL_ACCT[base].name });
    if (typeof save === 'function') save(true);
    return { ok: true, code: code };
  }
  function coaDel(code) {
    code = coaNormCode(code);
    if (VL_ACCT[code]) return { ok: false, msg: '内置标准科目不能删' };
    if (!vlCoaMap()[code]) return { ok: false, msg: '没有这个自定义科目' };
    var kids = coaKids(code);
    if (kids.length) return { ok: false, msg: '它下面还有 ' + kids.length + ' 个子科目（' + kids.join('、') + '）。要删就先删子科目；只想不再用它，改成「停用」即可' };
    var used = coaUsage(code).docs;
    if (used.length) return { ok: false, msg: '有 ' + used.length + ' 张凭证在用这个科目，删了历史会断。想让它不再出现在新凭证下拉里，请用「停用」（历史与报表都不受影响）' };
    delete vlCoaMap()[code];
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('删除科目', 'coa', { id: code }, {});
    if (typeof save === 'function') save(true);
    return { ok: true };
  }
  function coaNormCode(code) { return String(code == null ? '' : code).trim().replace(/[．。]/g, '.').replace(/\s+/g, ''); }
  function coaCodeOk(code) { return /^\d{4}([.]?\d{1,6})?$/.test(code); }
  function coaKids(code) {
    code = coaNormCode(code);
    var m = vlCoaMap();
    return Object.keys(m).filter(function (c) { return c !== code && c.indexOf(code) === 0; }).sort();
  }
  function coaUsage(code) {
    code = coaNormCode(code);
    var lines = 0, docs = [];
    (db.adjust || []).forEach(function (a) {
      var hit = false;
      (a.lines || []).forEach(function (l) { if (l && coaNormCode(l.acct) === code) { lines += 1; hit = true; } });
      if (hit) docs.push(a.id);
    });
    return { lines: lines, docs: docs };
  }
  function coaSaveTouch(code) {
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof save === 'function') save(true);
  }
  function coaEdit(code, rec) {
    code = coaNormCode(code); rec = rec || {};
    if (VL_ACCT[code]) return { ok: false, msg: '内置标准科目不能改（报表按它出数）' };
    var cur = vlCoaMap()[code];
    if (!cur) return { ok: false, msg: '没有这个自定义科目：' + code };
    var name = rec.name == null ? cur.name : String(rec.name).trim();
    var base = rec.base == null ? cur.base : String(rec.base).trim();
    var note = rec.note == null ? (cur.note || '') : String(rec.note).trim();
    if (!name) return { ok: false, msg: '科目名称不能空' };
    if (!VL_ACCT[base]) return { ok: false, msg: '必须选一个归类到的标准科目（报表按它汇总）' };
    var oldBase = cur.base;
    cur.name = name; cur.base = base; cur.note = note;
    cur.type = VL_ACCT[base].type; cur.normal = VL_ACCT[base].normal;
    cur.at = new Date().toISOString(); cur.by = (typeof operatorName === 'function' ? operatorName() : '');
    coaSaveTouch(code);
    if (typeof logAudit === 'function') {
      logAudit('编辑科目', 'coa', { id: code, name: name }, { note: oldBase !== base ? ('归类 ' + oldBase + ' → ' + base) : '改名称/备注' });
    }
    return { ok: true, code: code, baseChanged: oldBase !== base };
  }
  function coaSetOff(code, off) {
    code = coaNormCode(code);
    if (VL_ACCT[code]) return { ok: false, msg: '内置标准科目不能停用' };
    var cur = vlCoaMap()[code];
    if (!cur) return { ok: false, msg: '没有这个自定义科目：' + code };
    cur.off = !!off;
    coaSaveTouch(code);
    if (typeof logAudit === 'function') logAudit(off ? '停用科目' : '启用科目', 'coa', { id: code, name: cur.name }, {});
    return { ok: true, code: code, off: !!off };
  }
  /* ===== v268：科目自定义能力补齐（新增更省事 / 删除更安全 / 停用可预览影响、可批量） ===== */
  /* 找出编码的最近一级已存在上级（标准 4 位或自定义），用于建子科目时校验与继承归类 */
  function coaNearestParent(code) {
    code = coaNormCode(code);
    var m = vlCoaMap(), best = '';
    for (var L = 4; L < code.length; L++) {
      var p = code.slice(0, L);
      if (VL_ACCT[p] || m[p]) best = p;
    }
    return best;
  }
  /* 下一个可用子科目编码：父码 + 两位序号（6602 → 660201；660201 → 66020101） */
  function coaNextChildCode(parent) {
    parent = coaNormCode(parent);
    if (!parent) return { ok: false, msg: '先选上级科目' };
    if (!VL_ACCT[parent] && !vlCoaMap()[parent]) return { ok: false, msg: '上级科目不存在：' + parent };
    var baseDigits = parent.replace(/[^0-9]/g, '');
    var used = {}, maxN = 0, n = 0;
    coaList().forEach(function (c) {
      var d = String(c.code).replace(/[^0-9]/g, '');
      if (d.length === baseDigits.length + 2 && d.indexOf(baseDigits) === 0) {
        var suf = parseInt(d.slice(baseDigits.length), 10);
        if (!isNaN(suf)) { used[suf] = 1; maxN = Math.max(maxN, suf); n++; }
      }
    });
    var next = maxN + 1, guard = 0;
    while (used[next] && guard++ < 200) next++;
    return { ok: true, code: parent + ('0' + next).slice(-2), existing: n };
  }
  /* 停用前先看清影响：多少行凭证在用、涉及多少钱、最近哪个月用过、有没有子科目 */
  function coaOffImpact(code) {
    code = coaNormCode(code);
    var u = coaUsage(code), amount = 0, lastMonth = '';
    (db.adjust || []).forEach(function (a) {
      var hit = false;
      (a.lines || []).forEach(function (l) {
        if (l && coaNormCode(l.acct) === code) { amount += Math.abs(+l.dr || 0) + Math.abs(+l.cr || 0); hit = true; }
      });
      if (hit && a.date && String(a.date).slice(0, 7) > lastMonth) lastMonth = String(a.date).slice(0, 7);
    });
    var kids = coaKids(code);
    var m = vlCoaMap();
    var kidsOff = kids.filter(function (k) { return m[k] && m[k].off; }).length;
    return {
      code: code, lines: u.lines, docs: u.docs.length, amount: r2(amount), lastMonth: lastMonth,
      hasKids: kids.length > 0, kids: kids, kidsOff: kidsOff,
      msg: u.lines ? ('这个科目已被 ' + u.docs.length + ' 张凭证、' + u.lines + ' 行引用（合计 ' + r2(amount) + '，最近 ' + (lastMonth || '—') + '）。停用不影响历史与报表，只是新建凭证时不再出现在下拉里。')
        : '这个科目还没有凭证引用，停用后新建凭证不再出现；也可以直接删除。'
    };
  }
  /* 批量停用 / 启用 */
  function coaSetOffMany(codes, off) {
    var done = [], failed = [];
    (codes || []).forEach(function (c) {
      var r = coaSetOff(c, off);
      if (r.ok) done.push(coaNormCode(c)); else failed.push({ code: coaNormCode(c), msg: r.msg });
    });
    return { ok: failed.length === 0, done: done, failed: failed };
  }
  /* 批量删除：逐个走 coaDel 的全部校验，失败的按原因回报 */
  function coaDelMany(codes) {
    var done = [], failed = [];
    (codes || []).forEach(function (c) {
      var r = coaDel(c);
      if (r.ok) done.push(coaNormCode(c)); else failed.push({ code: coaNormCode(c), msg: r.msg });
    });
    return { ok: failed.length === 0, done: done, failed: failed };
  }
  /* 一键清理：把所有「没被凭证引用、也没有子科目」的自定义科目删掉 */
  function coaDeleteUnused() {
    var cand = coaList().filter(function (c) {
      return c.custom && coaUsage(c.code).lines === 0 && coaKids(c.code).length === 0;
    }).map(function (c) { return c.code; });
    return { ok: true, candidates: cand, result: coaDelMany(cand) };
  }

  function coaImport(text) {
    var lines = String(text == null ? '' : text).split(/\r?\n/), added = [], failed = [];
    lines.forEach(function (ln, i) {
      var raw = String(ln).trim();
      if (!raw || /^[#/]/.test(raw)) return;
      if (/^编码\s*[,，\t]/.test(raw)) return;    /* 表头行跳过 */
      var parts = raw.split(/[,，\t]/).map(function (s) { return s.trim(); });
      var r = coaAdd({ code: parts[0], name: parts[1], base: parts[2], note: parts[3] || '' });
      if (r.ok) added.push(r.code);
      else failed.push({ line: i + 1, text: raw, msg: r.msg });
    });
    return { ok: true, added: added, failed: failed };
  }
  /* ===== v267：科目「所见即所得」——科目现在挂在哪一行报表、余额多少、改归类会挪到哪一行 =====
     用户在科目表里改「归类」，最想知道的是「这一改，报表哪两行数字会动、动多少」。
     这里把这层映射摆到明面上：金额直接取凭证余额（含子科目），不另算一套口径。 */
  var COA_REPORT_LINE = {
    '1001': { st: '资产负债表', line: '货币资金' },
    '1122': { st: '资产负债表', line: '应收账款' },
    '1123': { st: '资产负债表', line: '预付账款' },
    '1405': { st: '资产负债表', line: '存货' },
    '1221': { st: '资产负债表', line: '其他应收款' },
    '1601': { st: '资产负债表', line: '固定资产原值' },
    '1602': { st: '资产负债表', line: '减：累计折旧' },
    '1801': { st: '资产负债表', line: '长期待摊费用' },
    '1101': { st: '资产负债表', line: '短期投资' },
    '1121': { st: '资产负债表', line: '应收票据' },
    '1131': { st: '资产负债表', line: '应收股利' },
    '1132': { st: '资产负债表', line: '应收利息' },
    '1501': { st: '资产负债表', line: '长期债券投资' },
    '1511': { st: '资产负债表', line: '长期股权投资' },
    '1603': { st: '资产负债表', line: '在建工程' },
    '1701': { st: '资产负债表', line: '无形资产' },
    '1901': { st: '资产负债表', line: '其他非流动资产' },
    '2201': { st: '资产负债表', line: '应付票据' },
    '2231': { st: '资产负债表', line: '应付利息' },
    '2232': { st: '资产负债表', line: '应付利润' },
    '2401': { st: '资产负债表', line: '递延收益' },
    '2502': { st: '资产负债表', line: '长期借款' },
    '2701': { st: '资产负债表', line: '长期应付款' },
    '2202': { st: '资产负债表', line: '应付账款' },
    '2203': { st: '资产负债表', line: '预收款项' },
    '2211': { st: '资产负债表', line: '应付职工薪酬' },
    '2221': { st: '资产负债表', line: '应交税费' },
    '2241': { st: '资产负债表', line: '其他应付款' },
    '2501': { st: '资产负债表', line: '短期借款' },
    '4001': { st: '资产负债表', line: '实收资本' },
    '4104': { st: '资产负债表', line: '未分配利润' },
    '6001': { st: '利润表', line: '一、营业收入' },
    '6051': { st: '利润表', line: '其中：其他业务收入' },
    '6111': { st: '利润表', line: '加：投资收益' },
    '6301': { st: '利润表', line: '加：营业外收入' },
    '6401': { st: '利润表', line: '减：营业成本' },
    '6402': { st: '利润表', line: '减：营业成本' },
    '6403': { st: '利润表', line: '减：税金及附加' },
    '6601': { st: '利润表', line: '减：销售费用' },
    '6602': { st: '利润表', line: '减：管理费用' },
    '6603': { st: '利润表', line: '减：财务费用' },
    '6604': { st: '利润表', line: '减：研发费用' },
    '6711': { st: '利润表', line: '减：营业外支出' },
    '6801': { st: '利润表', line: '减：所得税费用' }
  };
  function coaReportLine(code) {
    var b = vlBaseAcct(code) || coaNormCode(code);
    return COA_REPORT_LINE[b] || { st: '', line: '（不直接进报表）' };
  }
  /* 某科目（含子科目）截至 month 的凭证余额，按科目自然方向表示正数 */
  function coaBalance(code, month) {
    code = coaNormCode(code);
    month = monthKey(month || latestMonth());
    var led = vlLedgerCached();
    var target = vlBaseAcct(code) || code;
    var sum = 0;
    led.vouchers.forEach(function (v) {
      var isClose = v.kind === 'closing';
      if (isClose) {
        if (String(v.date || '').slice(0, 4) > month.slice(0, 4)) return;
        if (String(v.date || '').slice(0, 4) === month.slice(0, 4) && month.slice(5, 7) !== '12') return;
      } else if (!v.month || v.month > month) return;
      v.lines.forEach(function (l) {
        /* 只算落在这个科目（或其子科目）上的行，不再按 base 聚合 —— 要的是这个科目的自身余额 */
        var a = coaNormCode(l.acct);
        if (a !== code && a.indexOf(code) !== 0) return;
        sum += l.dr - l.cr;
      });
    });
    var info = vlAcctOf(target);
    var normal = info ? info.normal : 'D';
    var v2 = r2(sum);
    return (normal === 'C') ? r2(-v2) : v2;
  }
  /* 改归类/停用会影响什么：给出「当前在哪一行、改后在哪一行、余额多少」 */
  function coaImpact(code, newBase) {
    code = coaNormCode(code);
    var cur = vlCoaMap()[code];
    var fromBase = cur ? cur.base : (VL_ACCT[code] ? code : '');
    var toBase = newBase ? String(newBase).trim() : fromBase;
    var bal = coaBalance(code, null);
    var from = coaReportLine(fromBase || code);
    var to = coaReportLine(toBase || code);
    return {
      code: code, balance: bal,
      fromSt: from.st, fromLine: from.line,
      toSt: to.st, toLine: to.line,
      moved: !!(from.st && from.line !== to.line || from.st !== to.st),
      note: bal ? '' : '这个科目目前没有余额，改归类别只影响将来的凭证'
    };
  }

  /* 某科目（含子科目）某月的发生额（按自然方向、正数） */
  function coaMonthAmount(code, month) {
    code = coaNormCode(code);
    month = monthKey(month || latestMonth());
    var led = vlLedgerCached(), sum = 0;
    led.vouchers.forEach(function (v) {
      if (v.kind === 'closing' || v.month !== month) return;
      v.lines.forEach(function (l) {
        var a = coaNormCode(l.acct);
        if (a !== code && a.indexOf(code) !== 0) return;
        sum += l.dr - l.cr;
      });
    });
    var info = vlAcctOf(vlBaseAcct(code) || code);
    var normal = info ? info.normal : 'D';
    var x = r2(sum);
    return (normal === 'C') ? r2(-x) : x;
  }
  /* 科目余额表（截至 month）：每个科目一行，带当月发生额、余额、落在报表哪一行 */
  function coaTrialBalance(month) {
    month = monthKey(month || latestMonth());
    var rows = [];
    coaList().forEach(function (c) {
      var bal = coaBalance(c.code, month);
      var mv = coaMonthAmount(c.code, month);
      var rl = coaReportLine(c.code);
      if (Math.abs(bal) < 0.005 && Math.abs(mv) < 0.005 && !(c.custom && !c.off)) return;
      rows.push({
        code: c.code, name: c.name, type: c.type, normal: c.normal,
        base: c.base || c.code, custom: !!c.custom, off: !!c.off,
        depth: String(c.code).replace(/[^0-9]/g, '').length > 4 ? 1 : 0,
        balance: bal, monthAmount: mv, reportSt: rl.st, reportLine: rl.line
      });
    });
    rows.sort(function (a, b) {
      var ka = a.code.replace(/\./g, ''), kb = b.code.replace(/\./g, '');
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    return rows;
  }

  /* v269：科目余额表导出用（Excel / 打印同一份数据）。
     返 { rows:[...], byLine:[...], sumDr, sumCr, month } —— 金额都是原始数字，
     显示格式交给 Excel 的数字格式 / 打印的格式化，避免「文本里写死千分位」导不进表。 */
  function coaTrialAoa(month, onlyCustom) {
    var rows = coaTrialBalance(month).filter(function (r) { return !onlyCustom || r.custom; });
    var sumDr = 0, sumCr = 0;
    rows.forEach(function (r) { if (r.normal === 'D') sumDr += r.balance; else sumCr += r.balance; });
    var byLine = {}, order = [];
    rows.forEach(function (r) {
      if (!r.reportSt) return;
      var k = r.reportSt + '|' + r.reportLine;
      if (!byLine[k]) { byLine[k] = { st: r.reportSt, line: r.reportLine, sum: 0, n: 0, codes: [] }; order.push(k); }
      byLine[k].sum += (/^减：/.test(r.reportLine) ? -Math.abs(r.balance) : r.balance);
      byLine[k].n++; byLine[k].codes.push(r.code);
    });
    return {
      month: monthKey(month || latestMonth()),
      rows: rows.map(function (r) {
        return {
          code: r.code, name: r.name, normal: r.normal,
          monthAmount: r.monthAmount, balance: r.balance,
          custom: r.custom, off: r.off,
          reportSt: r.reportSt || '', reportLine: r.reportLine || ''
        };
      }),
      byLine: order.map(function (k) { return byLine[k]; }),
      sumDr: sumDr, sumCr: sumCr
    };
  }

  function coaCSV() {
    var rows = [['编码', '名称', '类别', '方向', '归类到标准科目', '状态', '来源', '说明']];
    coaList().forEach(function (c) {
      rows.push([c.code, c.name, c.type, (c.normal === 'D' || c.normal === 'dr') ? '借' : '贷',
        c.base || c.code, c.off ? '停用' : '启用', c.custom ? '自定义' : '内置', c.note || '']);
    });
    return rows.map(function (r) {
      return r.map(function (x) {
        var t = String(x == null ? '' : x).replace(/"/g, '""');
        return /[",\n]/.test(t) ? '"' + t + '"' : t;
      }).join(',');
    }).join('\r\n');
  }

  /* 辅助核算汇总（截至 month）：{ party: {值: {科目: {dr, cr}}}, dept: {...}, project: {...} } */
  function auxLedger(month) {
    month = monthKey(month || latestMonth());
    var led = vlLedgerCached();
    var out = { party: {}, dept: {}, project: {} };
    led.vouchers.forEach(function (v) {
      if (!v.month || v.month > month) return;
      if (v.kind === 'opening' || v.kind === 'closing') return;
      v.lines.forEach(function (l) {
        var a = l.aux;
        if (!a) return;
        ['party', 'dept', 'project'].forEach(function (k) {
          var val = String(a[k] || '').trim();
          if (!val) return;
          var by = out[k], rec = by[val] || (by[val] = {});
          var cc = vlBaseAcct(l.acct) || l.acct;
          var e = rec[cc] || (rec[cc] = { dr: 0, cr: 0 });
          e.dr = r2(e.dr + (+l.dr || 0));
          e.cr = r2(e.cr + (+l.cr || 0));
        });
      });
    });
    return out;
  }
  function vlExpAcct(item) {
    var s = String(item || '');
    if (/营业外/.test(s)) return '6711';
    if (/其他业务/.test(s)) return '6402';
    if (/营业成本|主营业务成本|制造/.test(s)) return '6401';
    if (/销售费用/.test(s)) return '6601';
    if (/管理费用/.test(s)) return '6602';
    if (/研发/.test(s)) return '6604';
    if (/财务费用/.test(s)) return '6603';
    if (/税金及附加/.test(s)) return '6403';
    if (/所得税/.test(s)) return '6801';
    return '6602';
  }
  function vlRevAcct(r) {
    var s = String((r && r.dim) || '') + ' ' + String((r && r.belong) || '') + ' ' +
      String((r && r.category) || '') + ' ' + String((r && r.title) || '');
    if (/营业外/.test(s)) return '6301';
    if (/其他业务/.test(s)) return '6051';
    if (/投资收益/.test(s)) return '6111';
    return '6001';
  }
  function vlSideOf(f) {
    if (f.dim === '流入') return 'in';
    if (f.dim === '流出') return 'out';
    if (f.direction) return String(f.direction).indexOf('入') >= 0 ? 'in' : 'out';
    /* v250：与 flowDirOf 的摘要兜底保持一致 —— 手录流水只写摘要（「付 甲供应商 货款」）
       也要判成支出，否则凭证把付款记成借 1001 / 贷 1122，现金流量表整月方向反掉 */
    var t = String(f.title || '');
    if (/付款|发放|缴纳|缴税|支出|购买|采购|报销|划转|还款|付/.test(t)) return 'out';
    return (+f.amount || 0) >= 0 ? 'in' : 'out';
  }
  function vlDayNum(s) {
    var t = Date.parse(String(s || '').slice(0, 10));
    return isNaN(t) ? null : t;
  }
  /* v252：建账日应收/应付的「原额」（期初挂账单 + 建账日之前的未结清单据，取 amount 不取 openAmt）——
     凭证期初按原额入账、后续回款再贷 1122；现金流桥表的首月基线也要用它（否则残差多出已回款那块）。 */
  function vlOpeningGross(kind) {
    var bs = String((db.meta && db.meta.bookStart) || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(bs)) {
      var mm = [];
      Object.keys(db.records || {}).forEach(function (k) {
        (db.records[k] || []).forEach(function (r) { if (r && r.date) mm.push(String(r.date).slice(0, 7)); });
      });
      mm.sort();
      bs = mm[0] || '1970-01';
    }
    var t = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      if (!r.init && String(r.date || '').slice(0, 7) >= bs) return;
      t += r2(+r.amount || 0);
    });
    return r2(t);
  }

  /* v216：凭证类型 → 中文名（界面「看凭证」用） */
  var VL_KIND_LABEL = {
    opening: '期初', fund: '资金流水', receivable: '应收', payable: '应付', collect: '收款单',
    income: '收入', expense: '费用', cost: '成本', contra: '往来互抵', writeoff: '核销',
    payroll: '工资', tax: '税费', asset: '资产购置', disposal: '资产处置', depreciation: '折旧', amort: '待摊摊销',
    closing: '年结', manual: '手工调整', adjust: '手工调整', diff: '差额核销', adjdiff: '对账差额'
  };
  function voucherKindLabel(kind) { return VL_KIND_LABEL[kind] || String(kind || '其他'); }

  /* v256：业务凭证的辅助核算自动带出 —— 往来单据带 party（客户/供应商/部门名），
     费用/工资/成本带 dept（责任部门）与 party；没有的业务凭证不带（调整凭证的 aux 由录入行自带）。 */
  /* v262：性能 —— 原来每张凭证都遍历全表找单据（O(单据数)），生成 N 张凭证就是 O(N²)。
     9000 条收入实测撞到 900ms+，翻倍到 12000 条涨到 1.2 秒。这里改成按 kind 建一次
     id→记录 的 Map（`idx` 由 vlBuildLedger 在每次重建时传入，仍然是纯函数），查找降到 O(1)。 */
  function vlAutoAux(kind, id, idx) {
    if (kind === 'opening' || kind === 'closing' || kind === 'adjust') return null;
    var base = String(id || '').split('#')[0];
    if (!base) return null;
    var r = null;
    if (idx) {
      var map = idx[kind];
      if (!map) {
        map = idx[kind] = Object.create(null);
        var all = (db.records && db.records[kind]) || [];
        for (var j = 0; j < all.length; j++) {
          var rec = all[j];
          if (!rec || rec.id == null) continue;
          var kk = String(rec.id);
          if (!(kk in map)) map[kk] = rec;   // 保留原来的「首条命中」语义
        }
      }
      r = map[base] || null;
    } else {
      var list = (db.records && db.records[kind]) || [];
      for (var i = 0; i < list.length; i++) { if (String(list[i].id) === base) { r = list[i]; break; } }
    }
    if (!r) return null;
    var party = '';
    if (kind === 'receivable' || kind === 'income' || kind === 'collect' || kind === 'fund') party = r.customer || r.party || '';
    else if (kind === 'payable') party = r.supplier || r.party || '';
    else party = r.party || '';
    var dept = '';
    if (kind === 'expense' || kind === 'payroll' || kind === 'cost' || kind === 'asset' || kind === 'depreciation') dept = r.owner || r.dept || r.belong || '';
    var o = {};
    if (party) o.party = String(party);
    if (dept) o.dept = String(dept);
    return Object.keys(o).length ? o : null;
  }

  /* 单据 → 凭证。纯函数：每次按当前 db 重算，不落库。 */
  function vlBuildLedger() {
    var vouchers = [], errors = [], notes = [];
    var stats = { kinds: {} };
    var seq = 0;
    /* v262：vlAutoAux 用的 id→记录 索引，按 kind 惰性建，只在本轮构建内有效 */
    var auxIdx = Object.create(null);

    function post(date, memo, kind, id, lines, tag) {
      var ls = lines.filter(Boolean).map(function (l) { return { acct: l[0], dr: r2(l[1] || 0), cr: r2(l[2] || 0), aux: l[3] || null }; })
        .filter(function (l) { return l.dr !== 0 || l.cr !== 0; });
      if (!ls.length) return;
      if (!ls.some(function (l) { return !!l.aux; })) {
        var autoAux = vlAutoAux(kind, id, auxIdx);
        if (autoAux) ls.forEach(function (l) { l.aux = autoAux; });
      }
      var dr = r2(ls.reduce(function (a, l) { return a + l.dr; }, 0));
      var cr = r2(ls.reduce(function (a, l) { return a + l.cr; }, 0));
      if (Math.abs(dr - cr) > 0.011) errors.push({ date: date, memo: memo, kind: kind, id: id, dr: dr, cr: cr });
      seq += 1;
      vouchers.push({ no: seq, date: String(date || '').slice(0, 10), month: String(date || '').slice(0, 7), memo: memo, kind: kind, id: id, lines: ls, tag: tag || '' });
      stats.kinds[kind] = (stats.kinds[kind] || 0) + 1;
    }
    function rDate(r) { return String((r && r.date) || (r && r.month ? r.month + '-01' : '')).slice(0, 10); }
    function liveOf(k) { return (db.records[k] || []).filter(live); }

    /* ---- 0. 建账日余额 ---- */
    var op = db.opening || {};
    var paidIn = r2((db.reports && db.reports.equity) || 0);
    var openCash = r2(op.cash || 0);
    /* v250：期初应收/应付的真身是「建账日之前的未结清单据」（init 挂账单）。
       v252：底数必须取这些单据的原额（amount）——不能再取 openingValue()（它给的是当前未结 openAmt）：
       单据后来收回多少，openingValue 就跟着掉，而收款流水又贷一次 1122，应收被扣了两遍。
       实测：期初 3 万、回款 1.7 万 → 模块应收 1.3 万，凭证曾算成 1.3 万 − 1.7 万 = −0.4 万。 */
    var openRecv = vlOpeningGross('receivable');
    var openPay = vlOpeningGross('payable');
    var openOrig = r2(op.assetOrig || 0);
    var openDep = r2(op.assetDep || 0);
    /* v220：期初其他科目 —— 建账日就欠着的税、预收、工资、借款，以及先付出去的预付、押金、借支 */
    var openTax = r2(op.taxPayable || 0);
    var openAdv = r2(op.advance || 0);
    var openPrepaid = r2(op.prepaid || 0);
    var openDeposit = r2(op.deposit || 0);
    var openLoan = r2(op.advLoan || 0);
    var openPayroll = r2(op.payrollPayable || 0);
    var openOtherPay = r2(op.otherPayable || 0);
    var openShortLoan = r2(op.shortLoan || 0);
    /* v291：资产负债表补齐的最低列示项（小企业会计准则第八十条）也要进期初凭证，
       否则「期初余额」里填了短期投资 / 无形资产 / 长期借款，凭证口径报表一分不动。 */
    var openSI = r2(op.shortInvest || 0), openNR = r2(op.notesRecv || 0);
    var openDR = r2(op.divRecv || 0), openIR = r2(op.intRecv || 0);
    var openLB = r2(op.longBond || 0), openLE = r2(op.longEquity || 0);
    var openCIP = r2(op.constInProg || 0), openIA = r2(op.intangible || 0);
    var openONCA = r2(op.otherNca || 0);
    var openNP = r2(op.notesPay || 0), openIP = r2(op.intPay || 0), openPP = r2(op.profitPay || 0);
    var openLL = r2(op.longLoan || 0), openLP = r2(op.longPayable || 0), openDI = r2(op.defIncome || 0);
    var openExtraA = r2(openSI + openNR + openDR + openIR + openLB + openLE + openCIP + openIA + openONCA);
    var openExtraL = r2(openNP + openIP + openPP + openLL + openLP + openDI);
    var openRetain = r2(openCash + openRecv + openOrig - openDep - openPay + openDeposit + openLoan +
      openPrepaid - openTax - openAdv - openPayroll - openOtherPay - openShortLoan + openExtraA - openExtraL - paidIn);
    var bookStart = String((db.meta && db.meta.bookStart) || '').slice(0, 7);
    var mons = [];
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) { if (r && r.date) mons.push(String(r.date).slice(0, 7)); });
    });
    mons.sort();
    if (!/^\d{4}-\d{2}$/.test(bookStart)) bookStart = mons[0] || '1970-01';
    /* v250：建账日余额记在「最早有单的月份」或建账月（取更早的那个）——
       期初挂账单可以早于 bookStart（v19 期初应收 70 张在 2026-08，bookStart 却是 2026-12），
       只认 bookStart 会让回看这些月份时期初余额整块消失。 */
    var openMonth = (mons[0] && mons[0] < bookStart) ? mons[0] : bookStart;
    if (openCash || openRecv || openPay || openOrig || openDep || paidIn || openTax || openAdv ||
      openPrepaid || openDeposit || openLoan || openPayroll || openOtherPay || openShortLoan ||
      openExtraA || openExtraL) {
      post(openMonth + '-01', '建账日余额（期初）', 'opening', 'opening', [
        ['1001', openCash, 0], ['1122', openRecv, 0], ['1221', openDeposit + openLoan, 0],
        ['1123', openPrepaid, 0], ['1601', openOrig, 0],
        ['1602', 0, openDep], ['2202', 0, openPay], ['2203', 0, openAdv],
        ['2211', 0, openPayroll], ['2221', 0, openTax], ['2241', 0, openOtherPay],
        ['2501', 0, openShortLoan], ['4001', 0, paidIn],
        /* v291：新增的最低列示项 */
        ['1101', openSI, 0], ['1121', openNR, 0], ['1131', openDR, 0], ['1132', openIR, 0],
        ['1501', openLB, 0], ['1511', openLE, 0], ['1603', openCIP, 0], ['1701', openIA, 0],
        ['1901', openONCA, 0], ['2201', 0, openNP], ['2231', 0, openIP], ['2232', 0, openPP],
        ['2502', 0, openLL], ['2701', 0, openLP], ['2401', 0, openDI],
        openRetain >= 0 ? ['4104', 0, openRetain] : ['4104', -openRetain, 0]
      ]);
    }

    /* ---- 索引 ---- */
    var receivableAll = liveOf('receivable');
    /* v255：应付↔成本归集「配对」是贪心的（同月优先、先到先得）。以前按数组顺序走，
       撤销删除会把还原的单据 push 到数组末尾 —— 同一批单据只是顺序变了，配上的成本却可能换人，
       报表数字就回不到删之前（随机体检 seed=60596367 第16步 undoDel）。
       这里给配对用的列表做一次稳定排序（日期 + id），与数组顺序无关。 */
    var payableAll = liveOf('payable').slice().sort(function (a, b) {
      return String(a.date || '').localeCompare(String(b.date || '')) || String(a.id || '').localeCompare(String(b.id || ''));
    });
    var collectAll = liveOf('collect');
    var incomeAll = liveOf('income');
    var expenseAll = liveOf('expense');
    var funds = liveOf('fund');
    var taxAll = liveOf('tax');
    var payrollAll = liveOf('payroll');
    var assetAll = liveOf('asset');
    var costAll = liveOf('cost').slice().sort(function (a, b) {
      return String(a.date || '').localeCompare(String(b.date || '')) || String(a.id || '').localeCompare(String(b.id || ''));
    });
    var costUsed = {};
    var invPayables = [];   /* v253：没配上成本单、先挂了 1405 存货的应付 —— 留给后面月份的成本单认领 */

    var recvIds = {};
    receivableAll.forEach(function (r) { recvIds[r.id] = 1; });
    var payIds = {};
    payableAll.forEach(function (r) { payIds[r.id] = 1; });
    var collectIds = {};
    collectAll.forEach(function (c) { collectIds[c.id] = 1; });
    /* v275：收款单 / 付款单「多收（多付）」的那截 —— rec.leftover，以及「税点另收（另付）」
       rec.taxExtra。流水落账时整笔都冲了 1122/2202，可单式口径里这批钱既没冲掉应收
       （applied 只到单据额），也不在预收（2203）/预付（1123）/应交税费（2221）里 →
       凭证侧应收账款出现红字、资产负债表 4 行假差异。
       这里建 id→单 的索引，落流水时按「实际冲掉往来 / 余款 / 税点」三段拆开落科目。 */
    var collectById = {}, payById = {};
    collectAll.forEach(function (c) { collectById[c.id] = c; });
    payableAll.forEach(function (p) { payById[p.id] = p; });
    /* v275：收款/付款单流水的科目拆分。preIn = 收款（流入）余款挂的科目（2203 预收，贷方），
       preOut = 付款（流出）余款挂的科目（1123 预付，借方）；cp = 实际冲掉往来的科目
       （收款 1122 / 付款 2202）。三截之和应等于流水金额，差额走 cp 兜底。 */
    function postFundSplit(f, pay, inFlow, cp, preIn, preOut) {
      var c0 = (f.sourceId && collectById[f.sourceId]) ? collectById[f.sourceId] : null;
      var p0 = (f.sourceId && payById[f.sourceId]) ? payById[f.sourceId] : null;
      var settled = 0, leftover = 0, taxExtra = 0;
      if (c0) {
        /* 收款单 amount = 实际冲掉应收（settled）+ 余款（leftover）+ 税点另收（taxExtra），
           三截之和恒等于 amount；按 amount 倒推最稳，不受 settled 字段历史口径影响。 */
        if (+c0.leftover > 0.005) leftover = r2(+c0.leftover);
        taxExtra = r2(+c0.taxExtra || 0);
        settled = r2((+c0.amount || 0) - leftover - taxExtra);
      } else if (p0) {
        /* 付款单的 paid 是「实付全额」（含税点、含余款），要倒推出真正冲掉应付的那截 */
        if (+p0.leftover > 0.005) leftover = r2(+p0.leftover);
        taxExtra = r2(+p0.taxExtra || 0);
        settled = r2((+p0.paid || 0) - leftover - taxExtra);
      }
      var lines = [];
      if (settled > 0.005) lines.push([cp, inFlow ? 0 : settled, inFlow ? settled : 0]);
      if (leftover > 0.005) lines.push([inFlow ? preIn : preOut, inFlow ? 0 : leftover, inFlow ? leftover : 0]);
      if (taxExtra > 0.005) lines.push(['2221', inFlow ? 0 : taxExtra, inFlow ? taxExtra : 0]);
      /* 三截之和未必等于流水金额（历史数据 / 改过金额没退认领），差额走 cp 兜底，保证凭证恒平 */
      var rest = r2(pay - (settled + leftover + taxExtra));
      if (rest > 0.005) lines.push([cp, inFlow ? 0 : rest, inFlow ? rest : 0]);
      else if (rest < -0.005) lines.push([cp, inFlow ? -rest : 0, inFlow ? 0 : -rest]);
      lines.push(inFlow ? ['1001', pay, 0] : ['1001', 0, pay]);
      post(rDate(f), (inFlow ? '资金流入 · ' : '资金流出 · ') + String(f.title || ''), 'fund', f.id, lines);
    }
    /* v252：付款单不是采购、不是欠款，只是「这笔钱付了哪几张应付」的结算记录。
       以前它跟普通应付一样过账（借 1405/2241 贷 2202），钱已经由资金流水记了
       「借 2202 贷 1001」，再记一次就等于应付付了没减、反而又多欠一遍。
       实测：从流水认领付 4,000 → 应付多出 4,000；批量导入冲应付 20,000 → 应付多 20,000。
       认定三路：①被别的应付 settledBy 用 pay 指到的；②flowBatch / cashImport 生成的付款单；
       ③带 applied 的（付款单落账时冲到的应付会写在 applied）。 */
    var payDocIds = {};
    payableAll.forEach(function (r) {
      (r.settledBy || []).forEach(function (x) { if (x && x.pay) payDocIds[x.pay] = 1; });
      if ((r.src === 'flowBatch' || r.src === 'cashImport') && (+r.paid || 0) > 0.005 && (+r.openAmt || 0) <= 0.005) payDocIds[r.id] = 1;
      if (r.applied && r.applied.length) payDocIds[r.id] = 1;
    });

    /* ---- 资产购置 ⇄ 资金流水 配对 ---- */
    var acqRecords = assetAll.filter(function (a) { return a.source !== 'depreciation' && (+a.original || +a.amount || 0) > 0; });
    var depRecords = assetAll.filter(function (a) { return a.source === 'depreciation'; });
    var assetFlow = {};      // flowId → asset
    var assetMatched = {};   // assetId → flowId
    var takenFlow = {};
    acqRecords.forEach(function (a) {
      var amt = r2(a.original || a.amount || 0);
      var at = vlDayNum(a.date);
      var cand = funds.filter(function (f) {
        return !takenFlow[f.id] && vlSideOf(f) === 'out' &&
          Math.abs((+f.amount || 0) - amt) < 0.01 &&
          /购置|购进|采购|购买|购入|设备|机床|资产|建造|工程|车辆|家具/.test(String(f.title || '')) &&
          at != null && Math.abs((vlDayNum(f.date) || 0) - at) <= 45 * 86400000;
      });
      if (cand.length) {
        var f = cand[0];
        takenFlow[f.id] = 1;
        assetFlow[f.id] = a;
        assetMatched[a.id] = f.id;
      }
    });

    /* ---- 对账单「已收」：collect 单 + 同额「实收」流水只记一次 ---- */
    var collectMatched = {};
    var fundModule = {};
    /* v252：收款单与资金流水有直接链接（sourceId），不必再靠「同月同额同单位」猜 */
    funds.forEach(function (f) {
      if (vlSideOf(f) !== 'in') return;
      var cid = (f.sourceId && collectIds[f.sourceId]) ? f.sourceId : '';
      if (!cid && f.source === 'collect' && f.sourceId) cid = f.sourceId;
      if (cid) { collectMatched[cid] = 1; fundModule[f.id] = 1; }
    });
    funds.filter(function (f) { return f.src === 'statement' && /实收/.test(String(f.title || '')) && vlSideOf(f) === 'in'; }).forEach(function (f) {
      var pay = r2(+f.amount || 0);
      var m = String(f.date || '').slice(0, 7);
      var cand = collectAll.find(function (c) {
        return !collectMatched[c.id] && c.src === 'statement' &&
          String(c.party || '') === String(f.party || '') && String(c.date || '').slice(0, 7) === m &&
          Math.abs((c.settled != null ? +c.settled : +c.amount || 0) - pay) < 0.01;
      });
      if (cand) { collectMatched[cand.id] = 1; fundModule[f.id] = 1; }
    });
    /* v252：这些流水是「模块单据」的钱（认领了应收/应付、挂在收款/付款单上），
       它们对 1122 / 2202 的改动模块余额里认；其余（未认领、按标题猜的）只算凭证口径差。 */
    funds.forEach(function (f) {
      if (fundModule[f.id]) return;
      if ((f.claims && f.claims.length) || f.source === 'collect' || f.source === 'payable') fundModule[f.id] = 1;
      else if (f.sourceId && (collectIds[f.sourceId] || payDocIds[f.sourceId])) fundModule[f.id] = 1;
    });

    /* ---- 工资发放流水（无 source、标题像工资；v230 起含工资单自动生成的 source:'payroll'） ---- */
    var wageFlows = {};
    funds.forEach(function (f) {
      if (f.source === 'payroll') { wageFlows[f.id] = 1; return; }
      if (!f.source && vlSideOf(f) === 'out' && /工资|薪酬|奖金/.test(String(f.title || '')) && !takenFlow[f.id]) wageFlows[f.id] = 1;
    });

    /* ---- 1. 资金流水 ---- */
    funds.forEach(function (f) {
      var t = String(f.title || '');
      var src = String(f.source || '');
      var pay = r2(Math.abs(+f.amount || 0));
      if (pay < 0.005) return;
      var inFlow = vlSideOf(f) === 'in';
      /* v253：处置收款流水只作资金台账登记 —— 现金已在处置凭证里借了 1001（netCash），
         这里再记一次就把现金算两遍。 */
      if (src === 'disposal') return;
      var cp = '';
      var fclaims = (f.claims && f.claims.length) ? f.claims : null;
      var fpre = String(f.prepaid || '');
      if (assetFlow[f.id]) cp = '1601';
      else if (fpre) {
        /* v231：预收/预付的流水被认领了一部分 —— 认掉的那截按认领对象走往来（应收/应付/收入），
           剩下的那截仍挂 2203/1123，与单式口径 prepaidBook「认领后剩余」一致。
           原来整笔记 2203/1123，一认领就跟单式对不上（预收 3000 认了 1000，凭证层差 2000）。 */
        var preLines = [];
        var preRest = pay;
        if (fclaims) {
          var byA = {};
          fclaims.forEach(function (c) {
            var a0 = String(c.kind || '') === 'payable' ? '2202' : '1122';
            byA[a0] = r2((byA[a0] || 0) + r2(+c.amount || 0));
          });
          Object.keys(byA).forEach(function (a) {
            var v0 = byA[a];
            if (v0 < 0.005) return;
            preRest = r2(preRest - v0);
            preLines.push([a, inFlow ? 0 : v0, inFlow ? v0 : 0]);
          });
        }
        var preAcct = fpre === 'adv' ? '2203' : '1123';
        /* v274：认领合计可能因历史/导入数据超过流水金额（改小金额后又没退认领），
           preRest 会变负 —— 原来静默丢弃导致凭证不平。这里把多认的那截写成反向分录
           （预收记借方 / 预付记贷方），保证凭证恒平，同时余额口径与认领一致。 */
        if (preRest > 0.005) preLines.push([preAcct, inFlow ? 0 : preRest, inFlow ? preRest : 0]);
        else if (preRest < -0.005) { var _overPre = r2(-preRest); preLines.push([preAcct, inFlow ? _overPre : 0, inFlow ? 0 : _overPre]); }
        preLines.push(inFlow ? ['1001', pay, 0] : ['1001', 0, pay]);
        post(rDate(f), (inFlow ? '资金流入 · ' : '资金流出 · ') + t, 'fund', f.id, preLines);
        return;
      }
      else if (fclaims && !f.source && !f.src) {
        /* v213：认领过的流水按认领对象落往来科目（原来只认标题，认到应收/应付后科目还是 1221/2241） */
        var k0 = String((fclaims[0] || {}).kind || '');
        cp = k0 === 'payable' ? '2202' : (k0 === 'income' ? '1122' : '1122');
      }
      /* v252：流水带着「冲哪张收款单 / 付款单」的来源（sourceId），直接落往来科目，
         不再等标题正则去猜 —— 批量导入的「回款」曾因没写 source 被猜成 2241，其他应付款变 −50,000。
         v275：同时按「实际冲掉往来 / 余款 / 税点」三段拆科目（多收→2203 预收、多付→1123 预付、
         税点另收另付→2221 应交税费），否则整笔冲 1122/2202 会让凭证侧应收账款变红字。 */
      else if (src === 'collect' || (f.sourceId && collectIds[f.sourceId])) {
        postFundSplit(f, pay, inFlow, '1122', '2203', '1123');
        return;
      }
      else if (src === 'payable' || (f.sourceId && payDocIds[f.sourceId])) {
        postFundSplit(f, pay, inFlow, '2202', '2203', '1123');
        return;
      }
      /* v250：流水上用户已经标了现金流分类（投资/筹资），凭证对侧就按这个落 ——
         以前只看标题猜，标了「投资」的购置设备落成 2241，现金流量表跟着变经营。 */
      else if (String(f.cashFlow || '') === '投资') cp = inFlow ? '1601' : '1601';
      else if (String(f.cashFlow || '') === '筹资') cp = inFlow ? '2501' : '2501';
      else if (src === 'expense') cp = '2241';
      else if (src === 'tax') cp = '2221';
      else if (src === 'income') cp = '1122';
      else if (f.src === 'statement' && /实收/.test(t)) cp = '1122';
      else if (f.src === 'statement' && /实付/.test(t)) cp = '2202';
      else if (wageFlows[f.id]) cp = '2211';
      else if (/还款/.test(t)) cp = '2501';
      else if (/借款|贷款/.test(t)) cp = '2501';
      else if (/利息|手续费/.test(t)) cp = '6603';
      else if (/分红|利润分配/.test(t)) cp = '4104';
      else if (/投资款|实收资本|增资|注资|股东投入/.test(t)) cp = '4001';
      else if (/押金|保证金/.test(t)) cp = '1221';
      else if (/付款|支付|货款|采购/.test(t)) cp = '2202';
      else if (/回款|收款|销售/.test(t)) cp = '1122';
      if (!cp) {
        cp = inFlow ? '2241' : '1221';
        notes.push({ type: 'unclassified', id: f.id, date: f.date, title: t, amount: pay });
      }
      if (inFlow) post(rDate(f), '资金流入 · ' + t, 'fund', f.id, [['1001', pay, 0], [cp, 0, pay]]);
      else post(rDate(f), '资金流出 · ' + t, 'fund', f.id, [[cp, pay, 0], ['1001', 0, pay]]);
    });

    /* ---- 2. 应收 / 应付单据 ---- */
    /* v250：收入单与应收单是同一笔销售的两条记录（收入单记收入+实收，应收单记欠款）。
       两边都过账会把收入和应收各记两遍（闭环示例账套 6 月收入会变成 120000）。
       没用 linkedDoc 显式挂上的，按「同月 + 同额 + 同单位」配对，只留收入单过账。 */
    var incomeUsed = {};
    var recvSkip = {};
    /* v262：性能 —— 原来每个应收单都在 incomeAll 上 find()（O(应收 × 收入)），
       9000 条规模下这一处就吃掉勾稽 300ms+。改成按「月份」建桶，桶内再比金额/单位；
       「同月 + 同额 + 同单位、先到先得」的配对语义与原线性扫描完全一致。 */
    var incomeByMonth = Object.create(null);
    var linkedDocIdx = Object.create(null);
    incomeAll.forEach(function (i) {
      var im = String(rDate(i) || '').slice(0, 7);
      if (im) (incomeByMonth[im] || (incomeByMonth[im] = [])).push(i);
      if (i.linkedDoc && !linkedDocIdx[i.linkedDoc]) linkedDocIdx[i.linkedDoc] = i;  // 保留原 find() 的「首条」语义
    });
    receivableAll.forEach(function (r) {
      if (r.init || r.src === 'stmtOpen' || r.source === 'pnlLink') return;
      var dm = String(rDate(r) || '').slice(0, 7);
      var am = r2(+r.amount || 0);
      if (!dm || Math.abs(am) < 0.005) return;
      var bucket = incomeByMonth[dm] || [];
      var hit = null;
      for (var bi = 0; bi < bucket.length; bi++) {
        var i = bucket[bi];
        if (incomeUsed[i.id] || i.linkedDoc) continue;
        if (Math.abs(r2(+i.amount || 0) - am) > 0.01) continue;
        if (r.party && i.party && String(r.party) !== String(i.party)) continue;
        hit = i; break;
      }
      if (hit) { incomeUsed[hit.id] = 1; recvSkip[r.id] = 1; }
    });
    receivableAll.forEach(function (r) {
      if (r.init) return;
      if (recvSkip[r.id]) return;
      /* v214：收入单已经按全额挂了应收，linkPnl 生成的「补齐应收」只是同一笔的尾款凭证，不能再记一次收入 */
      if (r.source === 'pnlLink') return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (Math.abs(amt) < 0.005) return;
      if (r.src === 'stmtOpen') {
        post(d, '期初调整 · ' + (r.party || ''), 'receivable', r.id,
          amt >= 0 ? [['1122', amt, 0], ['4104', 0, amt]] : [['4104', -amt, 0], ['1122', 0, -amt]]);
        return;
      }
      var tax = r2(+r.taxAmt || 0);
      var net = r.netAmount != null ? r2(+r.netAmount) : r2(amt - tax);
      /* 应收单挂的收入分类以对应收入单为准（收入单自己不会再过账，见第 4 段 linkedDoc 跳过） */
      var incOfRecv = linkedDocIdx[r.id] || null;
      post(d, '应收 · ' + (r.title || r.party || ''), 'receivable', r.id,
        [['1122', amt, 0], [vlRevAcct(incOfRecv || r), 0, net], tax ? ['2221', 0, tax] : null]);
    });

    payableAll.forEach(function (r) {
      if (r.init) return;
      if (payDocIds[r.id]) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (Math.abs(amt) < 0.005) return;
      if (r.src === 'stmtOpen') {
        post(d, '期初调整 · ' + (r.party || ''), 'payable', r.id,
          amt >= 0 ? [['4104', amt, 0], ['2202', 0, amt]] : [['2202', -amt, 0], ['4104', 0, -amt]]);
        return;
      }
      var tax = r2(+r.taxAmt || 0);
      /* v250：expenseToPayable 生成的应付（src=expense + linkedDoc=费用单）是费用单的
         「欠款登记」—— 费用单自己已经贷了 2202，这里再记一遍应付就双份。 */
      if (r.src === 'expense' && r.linkedDoc) return;
      var linkedEx = expenseAll.find(function (e) { return e.linkedDoc === r.id; });
      if (r.source === 'pnlLink' || !linkedEx) {
        /* v214：应付单是「欠款余额」的登记，不重复确认损益。
           费用单 / 成本归集已经贷了 2241，这里把 2241 转成 2202 应付账款。 */
        /* v250：没有对应费用/成本单的「独立应付」（直接记的进货款）以前也借 2241 ——
           2241 没有对应的贷方，会把「其他应付款」借成负数，负债合计凭空少一块。
           这类应付视同赊购，借 1405 存货。同月同额同单位有成本归集单的，视作已被覆盖，仍借 2241。 */
        /* v253：供应商「对账单/发票月」和「成本归集月」经常错开一两个月。
           以前只认同月同额同单位的成本单 —— 错开时应付挂 1405 存货、成本另一头挂 2241，
           账上平白多出一笔存货 + 一笔其他应付款（两边都虚增）。
           现在跨月也配：同月优先，其次更早的成本单（发票晚到），再次更晚的（成本先记）。
           配上的仍借 2241（由成本单的 2241 贷方对冲）；配不上的才挂 1405 存货。 */
        var pick = null, pickScore = 9;
        costAll.forEach(function (c) {
          if (costUsed[c.id]) return;
          if (Math.abs(r2(+c.amount || 0) - r2(amt - tax)) > 0.01) return;
          if (r.party && c.party && String(r.party) !== String(c.party)) return;
          var cm = String(c.date || '').slice(0, 7), mm = String(d).slice(0, 7);
          var score = cm === mm ? 0 : (cm < mm ? 1 : 2);
          if (score < pickScore) { pickScore = score; pick = c; }
        });
        if (pick) costUsed[pick.id] = 1;
        var debitAcct = pick ? '2241' : '1405';
        if (!pick) invPayables.push({ id: r.id, date: d, party: String(r.party || ''), amount: r2(amt - tax), used: false });
        post(d, '应付 · ' + (r.title || r.party || ''), 'payable', r.id,
          [[debitAcct, r2(amt - tax), 0], tax ? ['2221', tax, 0] : null, ['2202', 0, amt]]);
        return;
      }
      var net = r.netAmount != null ? r2(+r.netAmount) : r2(+linkedEx.amount || 0);
      var ea = vlExpAcct(linkedEx.budgetItem);
      post(d, '应付 · ' + (r.title || r.party || ''), 'payable', r.id,
        [[ea, net, 0], tax ? ['2221', tax, 0] : null, ['2202', 0, amt]]);
    });

    /* ---- 3. 收款单 ---- */
    collectAll.forEach(function (c) {
      var amt = r2(+c.amount || 0);
      if (String(c.src || '') === 'stmtOpen') {
        if (amt) post(rDate(c), '应收期初调整（冲减）', 'collect', c.id, [['4104', amt, 0], ['1122', 0, amt]]);
        return;
      }
      if (collectMatched[c.id] || amt < 0.005) return;
      notes.push({ type: 'unmatched_collect', id: c.id, date: c.date, title: c.title || '', party: c.party || '', amount: amt });
      /* v243：这张「收款单」是催收登记 —— 承诺了回款但资金台账里没有对应的实收流水（钱还没到账）。
         以前贷 1122、借 4104（未分配利润），等于「凭空从权益里减掉一笔应收」：既没收到钱，
         又直接改了权益，是真正的错账。现在改挂 2241（其他应付款，视同「客户已承诺、待核实到账」），
         不动权益；等实收流水进来后由正常匹配收尾。 */
      post(rDate(c), '收款单（无对应流水）· ' + (c.party || ''), 'collect', c.id, [['2241', amt, 0], ['1122', 0, amt]]);
    });

    /* ---- 4. 收入单 ---- */
    incomeAll.forEach(function (r) {
      if (r.linkedDoc && recvIds[r.linkedDoc]) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      var tax = r2(+r.taxAmt || 0);
      if (tax > 0.005) {
        var gross = r.grossAmount != null ? r2(+r.grossAmount) : r2(amt + tax);
        post(d, '收入 · ' + (r.title || r.party || ''), 'income', r.id, [['1122', gross, 0], [vlRevAcct(r), 0, amt], ['2221', 0, tax]]);
      } else {
        post(d, '收入 · ' + (r.title || r.party || ''), 'income', r.id, [['1122', amt, 0], [vlRevAcct(r), 0, amt]]);
      }
      var paidField = r2(+r.actualIn || 0);
      var linked = funds.filter(function (f) { return f.source === 'income' && f.sourceId === r.id; }).reduce(function (a, f) { return a + r2(+f.amount || 0); }, 0);
      var gap = r2(paidField - linked);
      if (gap > 0.005) post(d, '收入实收（无流水，按 actualIn 补记）', 'income', r.id, [['1001', gap, 0], ['1122', 0, gap]]);
    });

    /* ---- 5. 费用单 ---- */
    expenseAll.forEach(function (r) {
      if (r.linkedDoc && payIds[r.linkedDoc]) return;
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      var ea = vlExpAcct(r.budgetItem);
      var off = r2(+r.offset || 0);          // 报销冲借支
      var nAm = (r.amortMonths == null || r.amortMonths === '') ? null : (+r.amortMonths || 0);
      if (r.isAdvance) {
        /* v213：借支 = 钱在员工手上，不是费用（与 staffAdvance 同口径） */
        post(d, '借支 · ' + (r.applicant || r.title || ''), 'expense', r.id, [['1221', amt, 0], ['2241', 0, amt]], 'advance');
      } else if (nAm === 0) {
        /* v213：押金挂其他应收款，不进损益 */
        post(d, '押金 · ' + (r.title || ''), 'expense', r.id, [['1221', amt, 0], ['2241', 0, amt]], 'deposit');
      } else if (nAm != null && nAm >= 2) {
        /* v213：待摊费用先挂长期待摊费用，再按月摊进费用 */
        post(d, '待摊 · ' + (r.title || ''), 'expense', r.id, [['1801', amt, 0], ['2241', 0, amt]]);
        var per = r2(amt / nAm), m0 = String(d).slice(0, 7);
        for (var k = 0; k < nAm; k++) {
          var part = (k === nAm - 1) ? r2(amt - per * (nAm - 1)) : per;
          if (part < 0.005) continue;
          post(mShift(m0, k) + '-28', '摊销 · ' + (r.title || '') + '（' + (k + 1) + '/' + nAm + '）', 'amort', r.id,
            [[ea, part, 0], ['1801', 0, part]]);
        }
      } else if (off > 0.005) {
        /* v213：报销冲借支 → 贷其他应收款 */
        var rest = r2(amt - off);
        post(d, '费用（冲借支）· ' + (r.title || ''), 'expense', r.id, [[ea, amt, 0], ['2241', 0, rest], ['1221', 0, off]]);
      } else {
        post(d, '费用 · ' + (r.title || ''), 'expense', r.id, [[ea, amt, 0], ['2241', 0, amt]]);
      }
      var paidField = r2(+r.actualOut || 0);
      var linked = funds.filter(function (f) { return f.source === 'expense' && f.sourceId === r.id; }).reduce(function (a, f) { return a + r2(+f.amount || 0); }, 0);
      var gap = r2(paidField - linked);
      if (gap > 0.005) post(d, '费用已付（无流水，按 actualOut 补记）', 'expense', r.id, [['2241', gap, 0], ['1001', 0, gap]]);
    });

    /* ---- 5c. 成本归集（v214） ---- */
    costAll.forEach(function (r) {
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      /* v253：没被应付单配上的成本 —— 如果之前有同额同单位的应付单挂了 1405 存货（发票先到、成本后记），
         这笔成本就是把存货转进成本：借 6401 贷 1405。否则照旧贷 2241（视同成本已挂账待付）。 */
      var inv = null;
      if (!costUsed[r.id]) {
        for (var k2 = 0; k2 < invPayables.length; k2++) {
          var iv = invPayables[k2];
          if (iv.used) continue;
          if (Math.abs(iv.amount - amt) > 0.01) continue;
          if (iv.party && r.party && iv.party !== String(r.party)) continue;
          inv = iv; iv.used = true; break;
        }
      }
      if (inv) post(d, '成本归集 · ' + (r.title || r.pool || ''), 'cost', r.id, [['6401', amt, 0], ['1405', 0, amt]], 'cost');
      else post(d, '成本归集 · ' + (r.title || r.pool || ''), 'cost', r.id, [['6401', amt, 0], ['2241', 0, amt]], 'cost');
    });

    /* ---- 5b. 应收应付：互抵与核销（v213） ---- */
    receivableAll.forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        /* v243：x.contra 是互抵批号的字符串 id（'contra-xxx'），不是金额 ——
           之前 `+(x.contra)` 是 NaN、`||0` 兜成 0，导致互抵凭证一条都没生成；
           真正金额在 x.amt 里（contraSettle / netting 都是 {contra|netting: id, at, amt}）。 */
        /* 只有互抵（contra）与跨户对冲（netting）在这里出凭证；核销 / 流水认领 / 差额对齐（adj）结构不同，跳过 */
        if (!(x && (x.contra || x.netting))) return;
        var ct = r2(+((x && x.amt) || 0) || 0);
        if (ct > 0.005) {
          post(String(x.at || r.date || '').slice(0, 7) + '-28',
            (x.netting ? '跨户对冲 · ' : '应收应付互抵 · ') + (r.title || ''), 'contra', r.id,
            [['2202', ct, 0], ['1122', 0, ct]]);
        }
      });
      /* v250：核销按 writeOffLog 逐笔过账（日期取每笔核销日，不再用单据日期 ——
         以前 `r.writeOffAt` 根本不存在，整笔核销被记到单据日，核销月利润表对不上）。
         没有 log 的老数据回退到 writtenOff 累计额 + 单据日。 */
      var wlogs = r.writeOffLog || [];
      if (wlogs.length) {
        wlogs.forEach(function (w, i) {
          var wa = r2(+w.amount || 0);
          if (wa < 0.005) return;
          post(String(w.date || r.date || '').slice(0, 10), '应收核销（坏账）· ' + (r.title || ''), 'writeoff', r.id + '#' + i,
            [['6711', wa, 0], ['1122', 0, wa]]);
        });
      } else {
        var wo = r2(+r.writtenOff || 0);
        if (wo > 0.005) {
          post(String(r.writeOffAt || r.date || '').slice(0, 10), '应收核销（坏账）· ' + (r.title || ''), 'writeoff', r.id,
            [['6711', wo, 0], ['1122', 0, wo]]);
        }
      }
      /* v252：对账差额（settledBy[].adj，按对账金额导入 / 改单据未结额时落的）也落损益 ——
         应收调减视同让价/坏账：借 营业外支出 贷 应收账款。以前 adj 被整体跳过：
         按对账金额导完后模块应收少了、凭证应收不动，第 30 项对不上，报表（走凭证）也漏这笔。 */
      if (!r.init) {
        (r.settledBy || []).forEach(function (x) {
          if (!(x && x.adj)) return;
          var a = r2(+x.amt || 0);
          if (a < 0.005) return;
          post(String(x.at || r.date || '').slice(0, 7) + '-28', '应收对账差额（营业外支出）· ' + (r.title || ''), 'adjdiff', r.id,
            [['6711', a, 0], ['1122', 0, a]]);
        });
      }
      /* v257：差额核销（抹零/取整/现金折扣，diffLog）也要过账。
         此前凭证层对 diffLog 完全没分录：settleDiff 把 openAmt 减了、凭证 1122 不动 →
         抹零 300 后凭证核对报 7 项差异、报表应收比台账多 300。与单式 diffSplit 同口径：
         应收 dir=out 少收 → 营业外支出；dir=in 多收 → 营业外收入；
         policy='hold'（留挂账不动损益）直接冲未分配利润 4104，不走损益。 */
      (r.diffLog || []).forEach(function (x, i) {
        if (!x) return;
        var a = r2(+x.amount || 0);
        if (a < 0.005) return;
        var d = String(x.date || r.date || '').slice(0, 10);
        if (x.policy === 'hold') {
          post(d, '应收差额挂账（未分配利润）· ' + (r.title || ''), 'diff', r.id + '#' + i, [['4104', a, 0], ['1122', 0, a]]);
        } else if (x.dir === 'in') {
          post(d, '应收差额（营业外收入）· ' + (r.title || ''), 'diff', r.id + '#' + i, [['1122', a, 0], ['6301', 0, a]]);
        } else {
          post(d, '应收差额（营业外支出）· ' + (r.title || ''), 'diff', r.id + '#' + i, [['6711', a, 0], ['1122', 0, a]]);
        }
      });
    });
    payableAll.forEach(function (r) {
      /* v252：付款单（paid>0 且未结 0）自己带的 adj 是「自动结平」的账面记号，
         钱已经在 fund 那笔凭证里走了 2202，这里再按 adj 记一次（借 2202 贷 6301）就把应付减两遍。 */
      if (payDocIds[r.id]) return;
      /* v243：互抵 / 对冲是「同一件事的两面」（应收减、应付也减，钱不动）。
         凭证只在应收侧出一张（借 2202 / 贷 1122 已把应付、应收同时调减）；
         若应付侧再出一张（借 1122 / 贷 2202），借贷刚好互相抵消、净额为 0，却凭空多出两张凭证 ——
         之前正是「两边各出一张」导致往来科目在凭证口径下被记两遍。应付侧 settledBy 仍用于台账与勾稽，不再单独过账。 */
      var wlogs = r.writeOffLog || [];
      if (wlogs.length) {
        wlogs.forEach(function (w, i) {
          var wa = r2(+w.amount || 0);
          if (wa < 0.005) return;
          post(String(w.date || r.date || '').slice(0, 10), '应付核销（收益）· ' + (r.title || ''), 'writeoff', r.id + '#' + i,
            [['2202', wa, 0], ['6301', 0, wa]]);
        });
      } else {
        var wo = r2(+r.writtenOff || 0);
        if (wo > 0.005) {
          post(String(r.writeOffAt || r.date || '').slice(0, 10), '应付核销（收益）· ' + (r.title || ''), 'writeoff', r.id,
            [['2202', wo, 0], ['6301', 0, wo]]);
        }
      }
      /* v252：应付对账差额（adj）同理 —— 调减视同供应商让价：借 应付账款 贷 营业外收入 */
      if (!r.init) {
        (r.settledBy || []).forEach(function (x) {
          if (!(x && x.adj)) return;
          var a = r2(+x.amt || 0);
          if (a < 0.005) return;
          post(String(x.at || r.date || '').slice(0, 7) + '-28', '应付对账差额（营业外收入）· ' + (r.title || ''), 'adjdiff', r.id,
            [['2202', a, 0], ['6301', 0, a]]);
        });
      }
      /* v257：应付差额核销（抹零/供应商让步）。与单式 diffSplit 同口径：
         应付 dir=out（少付）→ 营业外收入；dir=in（多付）→ 营业外支出；hold → 冲未分配利润。 */
      (r.diffLog || []).forEach(function (x, i) {
        if (!x) return;
        var a = r2(+x.amount || 0);
        if (a < 0.005) return;
        var d = String(x.date || r.date || '').slice(0, 10);
        if (x.policy === 'hold') {
          post(d, '应付差额挂账（未分配利润）· ' + (r.title || ''), 'diff', r.id + '#' + i, [['2202', a, 0], ['4104', 0, a]]);
        } else if (x.dir === 'out') {
          post(d, '应付差额（营业外收入）· ' + (r.title || ''), 'diff', r.id + '#' + i, [['2202', a, 0], ['6301', 0, a]]);
        } else {
          post(d, '应付差额（营业外支出）· ' + (r.title || ''), 'diff', r.id + '#' + i, [['6711', a, 0], ['2202', 0, a]]);
        }
      });
    });

    /* ---- 6. 工资 ---- */
    payrollAll.forEach(function (r) {
      var d = rDate(r);
      var amt = r2(+r.amount || 0);
      if (!d || amt < 0.005) return;
      post(d, '工资 · ' + (r.title || ''), 'payroll', r.id, [['6602', amt, 0], ['2211', 0, amt]], 'payroll');
      var paidField = r2(+r.paidAmt || 0);
      var m = String(d).slice(0, 7);
      /* v230：本条工资单自己生成的发放流水也算「有流水」，否则会再补记一笔现金流出 */
      var hasFlow = funds.some(function (f) {
        if (!wageFlows[f.id]) return false;
        if (String(f.date || '').slice(0, 7) !== m) return false;
        if (f.source === 'payroll') return f.sourceId === r.id;
        return true;
      });
      if (paidField > 0.005 && !hasFlow) post(d, '工资发放（无流水，按 paidAmt 补记）', 'payroll', r.id, [['2211', paidField, 0], ['1001', 0, paidField]]);
    });

    /* ---- 7. 税单 ---- */
    var taxFlowIds = {};
    funds.filter(function (f) { return f.source === 'tax' && f.sourceId; }).forEach(function (f) { taxFlowIds[f.sourceId] = 1; });
    /* v250：哪些月份的收入/应付单据已经自带税额（2221 已记）——
       这些月份的增值税税单是 genVatTax 派生的汇总，再记一遍就双份。 */
    var taxBookedMonths = {};
    incomeAll.forEach(function (r) { if (r2(+r.taxAmt || 0) > 0.005 && r.date) taxBookedMonths[String(r.date).slice(0, 7)] = 1; });
    payableAll.forEach(function (r) { if (r2(+r.taxAmt || 0) > 0.005 && r.date) taxBookedMonths[String(r.date).slice(0, 7)] = 1; });
    taxAll.forEach(function (r) {
      var d = rDate(r);
      var amt = r2(Math.abs(+r.amount || 0) || Math.abs(+r.taxAmt || 0));
      if (!d || amt < 0.005) return;
      if (r.src === 'statement') return;
      if (String(r.isRemit || '') === '上缴') {
        if (taxFlowIds[r.id]) return;
        post(d, '缴税 · ' + (r.taxType || r.title || ''), 'tax', r.id, [['2221', amt, 0], ['1001', 0, amt]]);
        return;
      }
      var tt = String(r.taxType || r.title || '');
      if (/增值税/.test(tt) && !/附加/.test(tt)) {
        /* v250：没走收入/应付带税的那些月份，税单就是 2221 唯一的来源（以前整条跳过 →
           应交税费恒为 0、报表对不上）。对侧先挂 1122（票开给客户的税，客户欠着），并留 note 提醒补收入。 */
        if (!taxBookedMonths[String(r.date).slice(0, 7)]) {
          notes.push({ type: 'vat_without_sale', id: r.id, date: r.date, taxType: tt, amount: amt });
          post(d, '计提增值税（无对应收入带税）· ' + tt, 'tax', r.id, [['1122', amt, 0], ['2221', 0, amt]]);
        } else {
          notes.push({ type: 'manual_vat_accrual', id: r.id, date: r.date, taxType: tt, amount: amt });
        }
        return;
      }
      /* v250：代扣个税不是公司费用 —— 是从工资里扣下来交给税局的（借 应付职工薪酬 贷 应交税费），
         记成 6403 会让税金及附加凭空多一块、跟 taxSplit（个税不进损益）对不上。 */
      if (/个人所得税|个税/.test(tt)) {
        post(d, '代扣个税 · ' + tt, 'tax', r.id, [['2211', amt, 0], ['2221', 0, amt]]);
        return;
      }
      var acct = (/所得税/.test(tt) && !/个人所得税/.test(tt)) ? '6801' : '6403';
      post(d, '计提税 · ' + tt, 'tax', r.id, [[acct, amt, 0], ['2221', 0, amt]]);
    });

    /* ---- 8. 固定资产 ---- */
    acqRecords.forEach(function (a) {
      if (assetMatched[a.id]) return;
      var amt = r2(a.original || a.amount || 0);
      notes.push({ type: 'asset_without_flow', id: a.id, date: a.date, title: a.assetName || a.title || '', amount: amt });
      post(rDate(a), '购置资产（无同额流水）· ' + (a.assetName || a.title || ''), 'asset', a.id, [['1601', amt, 0], ['2241', 0, amt]]);
    });
    depRecords.forEach(function (r) {
      var amt = r2(+r.dep || 0);
      if (amt < 0.005) return;
      var orig = assetAll.find(function (a) { return a.id === r.assetId; });
      var ea = vlExpAcct(orig ? (orig.budgetItem || '管理费用') : (r.budgetItem || '管理费用'));
      post(rDate(r), '折旧 · ' + (orig ? (orig.assetName || orig.title || '') : (r.title || '')), 'depreciation', r.id, [[ea, amt, 0], ['1602', 0, amt]], 'dep');
    });
    /* v250：资产处置 —— 原值/累计折旧冲回，处置损益进营业外，净收款进 1001。
       处置记录是 source='disposal' 的 asset 单：original/dep 记负数（冲回），
       disposalIncome/Fee/Net/Gain 是处置当天的明细。分录：
         借 1001 (income − fee) + 借 1602 (acc) = 贷 1601 (orig) + 贷 6301 (gain)
       gain 已含 fee 的扣减，所以 fee 不再单列一张费用凭证，否则会和 gain 重复扣一次。 */
    assetAll.forEach(function (a) {
      if (a.source !== 'disposal') return;
      var orig = r2(-(+a.original || 0));
      var acc = r2(-(+a.dep || 0));
      var income = r2(+a.disposalIncome || 0);
      var fee = r2(+a.disposalFee || 0);
      var gain = r2(+a.disposalGain || 0);
      var netCash = r2(income - fee);
      var ls = [['1001', netCash, 0], ['1602', acc, 0], ['1601', 0, orig]];
      if (gain >= 0) ls.push(['6301', 0, gain]); else ls.push(['6711', -gain, 0]);
      post(rDate(a), '处置 · ' + (a.assetName || a.title || ''), 'disposal', a.id, ls);
    });

    /* ---- 8.5 v218 手工调整凭证：不走业务单据、人工写分录（计提/补提/调账） ----
       必须排在年结段之前，否则已结转年度看不到这些分录，年结余额会漏。 */
    (db.adjust || []).forEach(function (a) {
      var ad = rDate(a);
      if (!ad) return;
      /* v256：只有已审核的调整凭证才记账（草稿 / 待审核 / 已驳回 不过账） */
      if (!adjustIsPosted(a)) return;
      var al = (a.lines || []).map(function (l) {
        return [l.acct, r2(+l.dr || 0), r2(+l.cr || 0), l.aux || null];
      }).filter(function (l) { return Math.abs(l[1]) > 0.005 || Math.abs(l[2]) > 0.005; });
      if (al.length < 2) {
        errors.push({ date: ad, memo: a.memo || '手工调整', kind: 'adjust', id: a.id, dr: 0, cr: 0 });
        return;
      }
      post(ad, a.memo || '手工调整', 'adjust', 'adj-' + a.id, al);
    });

    /* ---- 9. 年结转账凭证（已结转年度）：损益类科目年余额 → 未分配利润 ----
       v215：以前只在单式口径做年结转，凭证层没有这张分录，所以已结转年度切不到凭证口径。
       这张凭证不进当月/当年损益（vlSumUp 跳过 kind='closing'），只动科目余额：
       损益类科目余额清零、4104 增加当年净利润 —— 与「本年利润 → 以前年度」同义。 */
    Object.keys(db.yearClose || {}).forEach(function (y) {
      var plCodes = ['6001', '6051', '6111', '6301', '6401', '6402', '6403', '6601', '6602', '6603', '6604', '6711', '6801'];
      var lines = [];
      plCodes.forEach(function (a) {
        var b = 0;
        vouchers.forEach(function (v) {
          if (String(v.date || '').slice(0, 4) !== String(y)) return;
          v.lines.forEach(function (l) { if (l.acct === a) b += (l.dr - l.cr); });
        });
        b = r2(b);
        if (Math.abs(b) < 0.005) return;
        if (b > 0) lines.push([a, 0, b]); else lines.push([a, -b, 0]);
      });
      if (!lines.length) return;
      var net = r2(lines.reduce(function (acc, l) { return acc + l[1] - l[2]; }, 0));
      if (Math.abs(net) > 0.005) {
        if (net > 0) lines.push(['4104', 0, net]); else lines.push(['4104', -net, 0]);
      }
      post(String(y) + '-12-31', '年结转 · ' + y + ' 年损益结转未分配利润', 'closing', 'close-' + y, lines);
    });

    vouchers.sort(function (a, b) { return (a.date < b.date ? -1 : a.date > b.date ? 1 : a.no - b.no); });
    /* v219：凭证号按月连续（每月 1 号起），并给出可读的「记-001」 */
    var monSeq = {};
    vouchers.forEach(function (v) {
      var m = v.month || '0000-00';
      monSeq[m] = (monSeq[m] || 0) + 1;
      v.no = monSeq[m];
      v.noText = '记-' + (monSeq[m] < 10 ? '00' : monSeq[m] < 100 ? '0' : '') + monSeq[m];
    });
    notes.forEach(function (n) { n.k = n.type + ':' + n.id; });
    /* v252：凭证里「模块没有对应单据」的部分（收入单没挂应收、无流水的收款单、未认领的流水、手工调整）
       对 1122 / 2202 的影响按月归集 —— 第 30 项对账时把这块先扣掉，剩下的才该逐分等于模块余额。 */
    var asideByMonth = {};
    vouchers.forEach(function (v) {
      var mod = true;
      if (v.kind === 'income') mod = !!incomeUsed[v.id];   /* 跟应收单配过对的收入单：模块也认（闭环账套）；补录的没挂单才算口径差 */
      else if (v.kind === 'collect') mod = /期初调整/.test(String(v.memo || ''));
      else if (v.kind === 'fund') mod = !!fundModule[v.id];
      else if (v.kind === 'manual' || v.kind === 'adjust') mod = false;
      if (mod) return;
      var am = asideByMonth[v.month] || (asideByMonth[v.month] = { ar: 0, ap: 0 });
      v.lines.forEach(function (l) {
        var ac = vlBaseAcct(l.acct) || l.acct;
        if (ac === '1122') am.ar = r2(am.ar + l.dr - l.cr);
        if (ac === '2202') am.ap = r2(am.ap + l.dr - l.cr);
      });
      /* 收款单：凭证按整张单的金额贷 1122，模块只按「已核销掉的（settled）」减应收；
         两者差 = 还没冲掉的余款，也算口径差。 */
      if (v.kind === 'collect') {
        var cc = null;
        for (var ci = 0; ci < collectAll.length; ci++) if (collectAll[ci].id === v.id) { cc = collectAll[ci]; break; }
        if (cc) am.ar = r2(am.ar + (+cc.settled || 0));
      }
    });
    return { vouchers: vouchers, errors: errors, notes: notes, stats: stats, bookStart: bookStart, aside: asideByMonth };
  }

  /* 汇总到某月：科目余额、当月/本年损益、累计利润 */
  var _vlSumC = { env: '', m: {} };
  function vlSumUp(ledger, month) {
    var upTo = String(month).slice(0, 7);
    /* v250：余额试算是报表最热的一步（9000 单 ≈ 45ms）—— 按 (env, 月) 记一份，
       同一份数据反复出报表不再重算。 */
    var _env = vlEnvKey();
    if (_vlSumC.env !== _env) { _vlSumC.env = _env; _vlSumC.m = {}; }
    if (_vlSumC.m[upTo]) return _vlSumC.m[upTo];
    return (_vlSumC.m[upTo] = vlSumUpCalc(ledger, upTo));
  }
  function vlSumUpCalc(ledger, month) {
    var upTo = String(month).slice(0, 7);
    var bal = {}, monthPl = {}, yearPl = {};
    var year = upTo.slice(0, 4);
    var totalDr = 0, totalCr = 0, cnt = 0;
    Object.keys(VL_ACCT).forEach(function (c) { bal[c] = { dr: 0, cr: 0 }; monthPl[c] = { dr: 0, cr: 0 }; yearPl[c] = { dr: 0, cr: 0 }; });
    ledger.vouchers.forEach(function (v) {
      var isClose = v.kind === 'closing';
      /* v215：年结转账凭证记在 12-31，但效果从该年 1 月起生效（与单式口径「已结转年度本年利润为 0」一致） */
      /* v250：年结效果只从该年 12 月期起生效 —— 回看 1~11 月必须按当时实际累计利润列报
         （与单式 balanceSheet 的 closedAtEnd 一致），否则 6 月本年利润被清成 0、权益多一块。 */
      if (isClose) {
        var cy = String(v.date || '').slice(0, 4);
        if (cy > year) return;
        if (cy === year && upTo.slice(5, 7) !== '12') return;
      }
      else if (!v.month || v.month > upTo) return;
      cnt += 1;
      /* v250：循环里不再逐行 r2（54k 次 Math.round 是那 45ms 的大头），
         累完在 balance()/plOf() 里一次性取整。 */
      var sameMonth = v.month === upTo && !isClose;
      var sameYear = String(v.date || '').slice(0, 4) === year && !isClose;
      v.lines.forEach(function (l) {
        /* v256：自定义科目按「归类标准科目」聚合进余额与损益（凭证行本身仍保留原科目） */
        var ac = vlBaseAcct(l.acct) || l.acct;
        var b = bal[ac] || (bal[ac] = { dr: 0, cr: 0 });
        b.dr += l.dr; b.cr += l.cr;
        totalDr += l.dr; totalCr += l.cr;
        if (sameMonth) {
          var mp = monthPl[ac] || (monthPl[ac] = { dr: 0, cr: 0 });
          mp.dr += l.dr; mp.cr += l.cr;
        }
        if (sameYear) {
          var yp = yearPl[ac] || (yearPl[ac] = { dr: 0, cr: 0 });
          yp.dr += l.dr; yp.cr += l.cr;
        }
      });
    });
    var balance = function (c) { return r2((bal[c] ? bal[c].dr : 0) - (bal[c] ? bal[c].cr : 0)); };
    var plOf = function (map, c) { var m = map[c] || { dr: 0, cr: 0 }; return r2(m.dr - m.cr); };
    var plSum = function (map, codes) { return r2(codes.reduce(function (a, c) { return a + plOf(map, c); }, 0)); };
    var revCodes = ['6001', '6051', '6111', '6301'];
    var expCodes = ['6401', '6402', '6403', '6601', '6602', '6603', '6604', '6711', '6801'];
    var yearProfit = r2(-(plSum(yearPl, revCodes) + plSum(yearPl, expCodes)));
    var monthProfit = r2(-(plSum(monthPl, revCodes) + plSum(monthPl, expCodes)));
    var profitAll = r2(-(plSum(bal, revCodes) + plSum(bal, expCodes)));
    return { upTo: upTo, bal: bal, monthPl: monthPl, yearPl: yearPl, totalDr: totalDr, totalCr: totalCr, cnt: cnt, balance: balance, plOf: plOf, plSum: plSum, yearProfit: yearProfit, monthProfit: monthProfit, profitAll: profitAll, revCodes: revCodes, expCodes: expCodes };
  }

  /* v213：现金流量表按凭证重算（与现金流水表的「按标题关键词分类」对账）。
     每张凭证只看 1001 的净额，再用对侧科目判三段：1601/1602 → 投资，2501/4001/4104 → 筹资，其余 → 经营。 */
  function vlCashFlow(ledger, month) {
    var m = String(month || '').slice(0, 7);
    var op = 0, inv = 0, fin = 0, net = 0;
    ledger.vouchers.forEach(function (v) {
      if (v.month !== m) return;
      /* v214：建账日余额是期初，不是当期现金流 */
      if (v.kind === 'opening') return;
      var cash = 0, cat = 'op';
      v.lines.forEach(function (l) {
        var ac = vlBaseAcct(l.acct) || l.acct;
        if (ac === '1001') cash += (l.dr - l.cr);
        else if (ac === '1601' || ac === '1602') cat = 'inv';
        else if (ac === '2501' || ac === '4001' || ac === '4104') cat = 'fin';
      });
      if (Math.abs(cash) < 0.005) return;
      if (cat === 'inv') inv += cash; else if (cat === 'fin') fin += cash; else op += cash;
      net += cash;
    });
    return { opNet: r2(op), invNet: r2(inv), finNet: r2(fin), net: r2(net) };
  }

  function vlLineVal(lines, label) {
    var x = (lines || []).filter(function (l) { return l.label === label; })[0];
    if (!x) return null;
    if (typeof x.value === 'number') return x.value;
    var n = Number(String(x.value == null ? '' : x.value).replace(/[^\d.-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  /* 复式凭证核对：一张表回答「凭证平不平、报表对不对得上、差在哪」。
     ok = 试算平衡 && 凭证全平 && 资产 = 负债 + 权益。 */
  /* v252：截至 month 的「非模块单据」凭证对 1122 / 2202 的影响（给第 30 项对账用） */
  function vlAside(month) {
    month = monthKey(month || latestMonth());
    var L = vlBuildLedger(), ar = 0, ap = 0;
    Object.keys(L.aside).forEach(function (m) {
      if (m && m <= month) { ar = r2(ar + L.aside[m].ar); ap = r2(ap + L.aside[m].ap); }
    });
    return { ar: ar, ap: ap };
  }

  function voucherCheck(month) {
    month = monthKey(month || latestMonth());
    var ledger = vlBuildLedger();
    var s = vlSumUp(ledger, month);
    /* v252：这张表是「凭证口径 vs 单式口径」的对照 —— 取 app 侧时必须把闸门关掉
       （vlInCheck 加一），否则 balanceSheet/incomeStatement 自己走 vl 口径，
       拿同一份数跟自己比，永远 0 差（v250 之后 vlActive 恒真，这里就变成了自证）。 */
    var appBs = {}, appIs = {};
    vlInCheck += 1;
    try {
      appBs = balanceSheet(month) || {};
      appIs = incomeStatement(month) || {};
    } finally { vlInCheck -= 1; }

    var gl = {
      cash: r2(s.balance('1001')), ar: r2(s.balance('1122')), pfd: r2(s.balance('1123')),
      oar: r2(s.balance('1221')), amort: r2(s.balance('1801')),
      inv: r2(s.balance('1405')),
      faOrig: r2(s.balance('1601')), dep: r2(-s.balance('1602')),
      ap: r2(-s.balance('2202')), adv: r2(-s.balance('2203')), wage: r2(-s.balance('2211')),
      tax: r2(-s.balance('2221')), ol: r2(-s.balance('2241')), loan: r2(-s.balance('2501')),
      capital: r2(-s.balance('4001')), retained: r2(-s.balance('4104')),
      profit: s.profitAll
    };
    /* v254：负债科目出现借方余额（进项留抵、预付供应商、退预收）→ 挪资产侧「其他流动资产」，
       与 vlBalanceSheet / 单式 balanceSheet 同口径；否则 gl.负债合计 变负、应交税费 与单式 0 比出假差异。 */
    gl.taxSigned = gl.tax;
    var _debitLiab = 0;
    ['ap', 'adv', 'wage', 'tax', 'ol', 'loan'].forEach(function (k) {
      if (gl[k] < 0) { _debitLiab = r2(_debitLiab - gl[k]); gl[k] = 0; }
    });
    gl.debitLiab = _debitLiab;
    gl.faNet = r2(gl.faOrig - gl.dep);
    gl.totalAssets = r2(gl.cash + gl.ar + gl.inv + gl.oar + gl.faNet + gl.pfd + gl.amort + gl.debitLiab);
    gl.totalLiab = r2(gl.ap + gl.adv + gl.wage + gl.tax + gl.ol + gl.loan);
    gl.totalEquity = r2(gl.capital + gl.retained + gl.profit);
    gl.eqDiff = r2(gl.totalAssets - gl.totalLiab - gl.totalEquity);

    var mApp = {
      rev: appIs.rev || 0, cost: appIs.cost || 0, sur: appIs.taxSurcharge || 0,
      sell: appIs.sell || 0, admin: appIs.admin || 0, rd: appIs.rd || 0,
      fin: appIs.fin || 0, nonOpIn: appIs.nonOpIn || 0, nonOpOut: appIs.nonOpOut || 0,
      incomeTax: appIs.incomeTax || 0, net: appIs.netProfit || 0, profitTotal: appIs.profitTotal || 0,
      payroll: appIs.payroll || 0
    };
    var mGl = {
      rev: r2(-s.plSum(s.monthPl, ['6001', '6051'])),
      cost: s.plSum(s.monthPl, ['6401', '6402']),
      sur: s.plSum(s.monthPl, ['6403']),
      sell: s.plSum(s.monthPl, ['6601']),
      admin: s.plSum(s.monthPl, ['6602']),
      rd: s.plSum(s.monthPl, ['6604']),
      fin: s.plSum(s.monthPl, ['6603']),
      nonOpIn: r2(-s.plSum(s.monthPl, ['6301'])),
      nonOpOut: s.plSum(s.monthPl, ['6711']),
      incomeTax: s.plSum(s.monthPl, ['6801'])
    };
    mGl.profitTotal = r2(mGl.rev - mGl.cost - mGl.sur - mGl.sell - mGl.admin - mGl.rd - mGl.fin + mGl.nonOpIn - mGl.nonOpOut);
    mGl.net = r2(mGl.profitTotal - mGl.incomeTax);

    var bsRows = [], isRows = [];
    function cmpB(label, glv, appv, hint) {
      var diff = r2((glv || 0) - (appv == null ? 0 : appv));
      bsRows.push({ label: label, gl: glv, app: appv, diff: diff, ok: appv != null && Math.abs(diff) < 0.02, hint: hint || '' });
    }
    var a = appBs.assets || [], l = appBs.liabs || [];
    cmpB('货币资金', gl.cash, vlLineVal(a, '货币资金'));
    cmpB('应收账款', gl.ar, vlLineVal(a, '应收账款'));
    var appAdvLoan = vlLineVal(a, '其他应收款（借支）');
    if (appAdvLoan == null) appAdvLoan = (typeof staffAdvance === 'function') ? (staffAdvance(month).left || 0) : 0;
    cmpB('其他应收款（押金+借支）', gl.oar, r2((vlLineVal(a, '其他应收款（押金）') || 0) + appAdvLoan),
      '影子：押金+借支，现行：押金 ' + (vlLineVal(a, '其他应收款（押金）') || 0) + ' + 借支未还 ' + appAdvLoan);
    cmpB('预付账款', gl.pfd, vlLineVal(a, '预付账款'));
    cmpB('其他流动资产（留抵/预付）', gl.debitLiab, vlLineVal(a, '其他流动资产（留抵/预付）'));
    cmpB('长期待摊费用', gl.amort, vlLineVal(a, '长期待摊费用'));
    cmpB('固定资产原值', gl.faOrig, vlLineVal(a, '固定资产原值'));
    var appDep = vlLineVal(a, '减：累计折旧');
    cmpB('减：累计折旧', gl.dep, appDep == null ? null : Math.abs(appDep));
    cmpB('应付账款', gl.ap, vlLineVal(l, '应付账款'));
    cmpB('预收款项', gl.adv, vlLineVal(l, '预收款项'));
    cmpB('应交税费', gl.tax, vlLineVal(l, '应交税费'));
    /* v254：单式口径没有「其他应付款（费用/成本计提未付）」这个科目 —— 凭证侧 2241 余额里
       除了期初（单式 otherPayable）之外的部分，单式全落在自己的「平衡差额」里。
       这块是两套口径的结构差、不是错账：比较负债/权益合计时按它剔除（合计不对口径差扣减，
       会永远红）。金额写在 hint 里，看得见、扣得清。 */
    var accrualOl = r2(gl.ol - (appBs.otherPayable || 0));
    cmpB('负债合计', r2(gl.totalLiab - accrualOl), appBs.totalLiab,
      '口径差：其他应付款（费用/成本计提未付）' + accrualOl.toFixed(2) + ' 单式无此科目，比较时已剔除');
    bsRows.push({ label: '口径差 · 其他应付款（费用/成本计提未付）', gl: accrualOl, app: 0, diff: accrualOl, ok: true,
      hint: '单式口径没有该科目；仅作说明，凭证侧已计入负债合计，合计比较时已剔除' });
    cmpB('资产合计', gl.totalAssets, appBs.totalAssets);
    /* v215：权益明细三行也比 —— 年结后单据再改、或上一年没结转时，两口径的
       「本年利润 / 未分配利润 / 平衡差额」会不同，这几行是把关的关键，缺了闸门会误开。 */
    var eqRows = appBs.equity || [];
    var ycRow = (typeof yearClosed === 'function') && yearClosed(String(month).slice(0, 4));
    var appCur = ycRow ? (vlLineVal(eqRows, '本年利润（已结转）') || 0) : (vlLineVal(eqRows, '本年利润') || 0);
    cmpB('本年利润', ycRow ? 0 : r2(s.yearProfit), appCur);
    /* v252：凭证侧的「以前年度未分配利润」与 vlBalanceSheet 同口径 —— 上一年没点年结时，
       它的利润还留在损益类科目里（profitAll − yearProfit），要一并算进以前年度，
       否则永远差一笔「上一年未结转利润」（vlBalanceSheet 已经这么算，这里漏了）。 */
    var _closedAtEnd = ycRow && month === (String(month).slice(0, 4) + '-12');
    var _priorUnclosed = r2(s.profitAll - (_closedAtEnd ? 0 : s.yearProfit));
    cmpB('未分配利润（以前年度）', r2(gl.retained + _priorUnclosed - (appBs.capReserve || 0) - (appBs.surplusReserve || 0)),
      vlLineVal(eqRows, '未分配利润（以前年度）'));
    cmpB('平衡差额（未联动损益）', r2(gl.totalEquity - gl.totalAssets + gl.totalLiab),
      r2((appBs.equityAdjust || 0) - accrualOl),
      '单式侧差额已剔除口径差 ' + accrualOl.toFixed(2));
    cmpB('所有者权益合计', r2(gl.totalEquity + accrualOl), appBs.totalEquity,
      '影子未分配利润 ' + gl.retained.toFixed(2) + '，累计利润 ' + gl.profit.toFixed(2) + '，实收资本 ' + gl.capital.toFixed(2));

    function cmpI(label, glv, appv, note) {
      var diff = r2(glv - (appv || 0));
      isRows.push({ label: label, gl: glv, app: appv || 0, diff: diff, ok: Math.abs(diff) < 0.02, note: note || '' });
    }
    cmpI('营业收入', mGl.rev, mApp.rev);
    cmpI('营业成本', mGl.cost, mApp.cost);
    cmpI('税金及附加', mGl.sur, mApp.sur);
    cmpI('销售费用', mGl.sell, mApp.sell);
    cmpI('研发费用', mGl.rd, mApp.rd);
    cmpI('财务费用', mGl.fin, mApp.fin);
    cmpI('管理费用（影子含工资）', mGl.admin, r2((mApp.admin || 0) + (mApp.payroll || 0)), '现行：管理费用 ' + mApp.admin + ' + 职工薪酬 ' + mApp.payroll);
    cmpI('营业外收入', mGl.nonOpIn, mApp.nonOpIn);
    cmpI('营业外支出', mGl.nonOpOut, mApp.nonOpOut);
    cmpI('利润总额', mGl.profitTotal, mApp.profitTotal);
    cmpI('所得税费用', mGl.incomeTax, mApp.incomeTax);
    cmpI('净利润', mGl.net, mApp.net);

    /* v213：现金流量表（凭证口径 vs 现行按标题关键词口径） */
    var cfRows = [];
    var glCf = vlCashFlow(ledger, month);
    var appCf = {};
    vlInCheck += 1;
    try { appCf = (typeof cashFlow === 'function' ? cashFlow(month) : {}) || {}; }
    finally { vlInCheck -= 1; }
    function cmpC(label, glv, appv) {
      var diff = r2((glv || 0) - (appv || 0));
      cfRows.push({ label: label, gl: glv, app: appv || 0, diff: diff, ok: Math.abs(diff) < 0.02 });
    }
    cmpC('经营活动现金流量净额', glCf.opNet, appCf.opNet);
    cmpC('投资活动现金流量净额', glCf.invNet, appCf.invNet);
    cmpC('筹资活动现金流量净额', glCf.finNet, appCf.finNet);
    cmpC('现金及现金等价物净增加额', glCf.net, appCf.net);

    var trialOk = Math.abs(s.totalDr - s.totalCr) < 0.02;
    var eqOk = Math.abs(gl.eqDiff) < 0.02;
    var diffCount = bsRows.filter(function (x) { return !x.ok; }).length + isRows.filter(function (x) { return !x.ok; }).length +
      cfRows.filter(function (x) { return !x.ok; }).length;
    /* v218：待定笔记可逐条「确认/忽略」，确认过的不再拦住闸门 */
    var _ack = db.voucherAck || {};
    ledger.notes.forEach(function (n) { n.acked = !!_ack[n.k || (n.type + ':' + n.id)]; });
    var noteCount = ledger.notes.filter(function (n) { return !n.acked; }).length;
    var noteAcked = ledger.notes.length - noteCount;
    return {
      month: month, label: mLabel(month),
      ok: trialOk && !ledger.errors.length && eqOk,
      trial: { totalDr: s.totalDr, totalCr: s.totalCr, balanced: trialOk, vouchers: ledger.vouchers.length, through: s.cnt, errors: ledger.errors.length },
      errors: ledger.errors, notes: ledger.notes,
      identity: { assets: gl.totalAssets, liab: gl.totalLiab, equity: gl.totalEquity, diff: gl.eqDiff, ok: eqOk },
      balance: bsRows, income: isRows, cashflow: cfRows,
      diffCount: diffCount, noteCount: noteCount, noteAcked: noteAcked,
      gl: gl, glIs: mGl
    };
  }

  /* 凭证明细（给界面「看凭证」用），截至某月 */
  function voucherList(month) {
    month = monthKey(month || latestMonth());
    var ledger = vlBuildLedger();
    return ledger.vouchers.filter(function (v) { return v.month && v.month <= month; }).map(function (v) {
      return {
        id: v.id, no: v.no, noText: v.noText || ('记-' + v.no), date: v.date, month: v.month, memo: v.memo, kind: v.kind,
        kindLabel: voucherKindLabel(v.kind), tag: v.tag || '',
        lines: v.lines.map(function (l) { return { acct: l.acct, name: (vlAcctOf(l.acct) || {}).name || l.acct, dr: l.dr, cr: l.cr, aux: l.aux || null }; })
      };
    });
  }

  /* v217：录入预览 —— 把「正在填的这张单」临时放进账套过一遍账，返回它会生成的分录。
     不另写一套规则：整本重算再挑出这张单的凭证，所以预览与保存后逐分一致。
     只读：临时单据用完立刻弹出，db 不留痕迹。 */
  function vlPreview(kind, rec) {
    rec = rec || {};
    var arr = db.records[kind];
    if (!arr) arr = (db.records[kind] = []);
    var id = rec.id || '__preview__';
    var cand = {};
    Object.keys(rec).forEach(function (k) { cand[k] = rec[k]; });
    cand.id = id;
    var at = -1;
    for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === id) { at = i; break; }
    var old = at >= 0 ? arr[at] : null;
    if (at >= 0) arr[at] = cand; else arr.push(cand);
    /* 收入/支出填了实收实付 → 保存时会同步生成一条资金流水（syncActualFlow），
       预览也补上这条临时流水，否则分录少一张、和保存后对不上。 */
    var fundArr = db.records.fund || [];
    var tempFund = null;
    var match = {};
    match[id] = 1;
    var fk = kind === 'income' ? 'actualIn' : (kind === 'expense' ? 'actualOut' : '');
    var want = fk ? r2(+rec[fk] || 0) : 0;
    var hasFlow = fundArr.some(function (f) { return f && f.source === kind && f.sourceId === id; });
    if (want > 0.005 && !hasFlow && !rec.actualLocked) {
      tempFund = {
        id: '__preview_flow__', month: String(rec.date || '').slice(0, 7), date: rec.date || '',
        title: (kind === 'income' ? '实收 · ' : '实付 · ') + (rec.title || ''), party: rec.party || '',
        dim: kind === 'income' ? '流入' : '流出', amount: want, status: '已完成', account: '基本户',
        source: kind, sourceId: id
      };
      db.records.fund = fundArr.concat([tempFund]);
      match[tempFund.id] = 1;
    }
    fundArr.forEach(function (f) { if (f && f.source === kind && f.sourceId === id) match[f.id] = 1; });
    var out = { ok: true, dr: 0, cr: 0, vouchers: [], notes: [] };
    try {
      var led = vlBuildLedger();
      led.vouchers.forEach(function (v) {
        if (!match[v.id]) return;
        out.vouchers.push({
          kind: v.kind, kindLabel: voucherKindLabel(v.kind), date: v.date, memo: v.memo,
          lines: v.lines.map(function (l) { return { acct: l.acct, name: (vlAcctOf(l.acct) || {}).name || l.acct, dr: l.dr, cr: l.cr, aux: l.aux || null }; })
        });
        v.lines.forEach(function (l) { out.dr = r2(out.dr + l.dr); out.cr = r2(out.cr + l.cr); });
      });
      out.notes = led.notes.filter(function (n) { return match[n.id]; });
      out.ok = Math.abs(out.dr - out.cr) < 0.02;
    } finally {
      if (tempFund) db.records.fund = fundArr;
      if (at >= 0) arr[at] = old; else arr.pop();
    }
    return out;
  }

  /* ---------- v214：C 阶段 —— 报表取数从凭证出 ----------
     闸门 vlActive(month)：该月凭证能完全复现现行报表（voucherCheck 无差异、无待定笔记、
     借贷全平）时才切到凭证口径；否则沿用单式口径。取数切换点：monthFigures /
     balanceSheet / cashFlow（incomeStatement 跟着 monthFigures 走）。
     voucherCheck 自己在比对时把闸门关掉（vlInCheck），它比的就是单式口径。 */
  var vlInCheck = 0;
  var _vlLedC = { env: '', led: null };
  var _vlGateC = { env: '', m: {} };
  function vlEnvKey() {
    return String(dataRev) + '|' + ((db.reports && db.reports.taxRate) || 0.25) + '|' +
      ((db.settings && db.settings.modulesOff || []).length) + '|' + (db.adjust || []).length + '|' +
      Object.keys(db.voucherAck || {}).length;
  }
  function vlLedgerCached() {
    var k = vlEnvKey();
    if (_vlLedC.env !== k || !_vlLedC.led) { _vlLedC.env = k; _vlLedC.led = vlBuildLedger(); }
    return _vlLedC.led;
  }
  function vlGate(month) {
    month = monthKey(month || latestMonth());
    var k = vlEnvKey();
    if (_vlGateC.env !== k) { _vlGateC.env = k; _vlGateC.m = {}; }
    if (_vlGateC.m[month]) return _vlGateC.m[month];
    vlInCheck += 1;
    var c = null;
    try { c = voucherCheck(month); } catch (e) { c = null; }
    vlInCheck -= 1;
    var res = {
      month: month,
      active: !!(c && c.ok && c.diffCount === 0 && c.noteCount === 0),
      diffCount: c ? c.diffCount : 0,
      noteCount: c ? c.noteCount : 0,
      ok: !!(c && c.ok)
    };
    _vlGateC.m[month] = res;
    return res;
  }
  /* v250：切报表 —— 凭证是唯一账本，报表恒走凭证口径（不再逐月看闸门）。
     voucherCheck 自己在比对时仍把开关关掉（vlInCheck），它比的是旧单式口径，
     只用于迁移期对照与单测，不再是报表取数的开关。 */
  function vlActive(month) {
    if (vlInCheck) return false;
    /* v250：演示账套与真实账套同口径 —— 都走复式凭证，不再有「演示走单式」的例外。
       演示数据本身要能过凭证（见 02-持久化 seedInto 的演示造数）。 */
    return true;
  }
  function vlMonthSum(ledger, month, tag, acct) {
    var s = 0;
    ledger.vouchers.forEach(function (v) {
      if (v.month !== month) return;
      if (tag && v.tag !== tag) return;
      v.lines.forEach(function (l) {
        if ((vlBaseAcct(l.acct) || l.acct) !== acct) return;
        s += l.dr - l.cr;
      });
    });
    return r2(s);
  }
  /* 凭证口径的单月损益（字段同 monthFigures；凭证没有科目的字段沿用原口径） */
  function vlMonthFigures(month) {
    month = monthKey(month);
    var led = vlLedgerCached();
    var s = vlSumUp(led, month);
    var pl = function (c) { return s.plSum(s.monthPl, c); };
    var lg = monthFiguresLegacy(month);
    var rev = r2(-pl(['6001', '6051']));
    var cost = r2(pl(['6401', '6402']));
    var taxSurcharge = r2(pl(['6403']));
    var sell = r2(pl(['6601']));
    var rd = r2(pl(['6604']));
    var fin = r2(pl(['6603']));
    var payroll = r2(vlMonthSum(led, month, 'payroll', '6602'));
    var admin = r2(pl(['6602']) - payroll);
    var nonOpIn = r2(-pl(['6301']));
    var nonOpOut = r2(pl(['6711']));
    var incomeTax = r2(pl(['6801']));
    var investIncome = r2(-pl(['6111']));
    var grossProfit = r2(rev - cost);
    var periodExpense = r2(sell + admin + rd + fin);
    var opProfit = r2(grossProfit - periodExpense - payroll - taxSurcharge + investIncome);
    var profitTotal = r2(opProfit + nonOpIn - nonOpOut);
    var netProfit = r2(profitTotal - incomeTax);
    return {
      rev: rev, cost: cost, expense: periodExpense, payroll: payroll,
      otherBiz: r2(-pl(['6051'])), taxSurcharge: taxSurcharge, rate: lg.rate,
      sell: sell, admin: admin, rd: rd, fin: fin,
      investIncome: investIncome, nonOpIn: nonOpIn, nonOpOut: nonOpOut,
      diffExpense: lg.diffExpense, diffIncome: lg.diffIncome, diffHold: lg.diffHold,
      vat: lg.vat, iit: lg.iit, taxOther: lg.taxOther,
      grossProfit: grossProfit, opProfit: opProfit, profitTotal: profitTotal,
      incomeTax: incomeTax, netProfit: netProfit
    };
  }
  /* 凭证口径的资产负债表（结构同现行 balanceSheet） */
  function vlBalanceSheet(month) {
    month = monthKey(month);
    var led = vlLedgerCached();
    var s = vlSumUp(led, month);
    var cash = r2(s.balance('1001'));
    var recv = r2(s.balance('1122'));
    var inv = r2(s.balance('1405'));
    /* v291：第八十条新增列示项的凭证余额 */
    var shortInvest = r2(s.balance('1101'));
    var notesRecv = r2(s.balance('1121'));
    var divRecv = r2(s.balance('1131'));
    var intRecv = r2(s.balance('1132'));
    var longBond = r2(s.balance('1501'));
    var longEquity = r2(s.balance('1511'));
    var constInProg = r2(s.balance('1603'));
    var intangible = r2(s.balance('1701'));
    var otherNca = r2(s.balance('1901'));
    var assetOrig = r2(s.balance('1601'));
    var assetDep = r2(-s.balance('1602'));
    var assetNet = r2(assetOrig - assetDep);
    var oar = r2(s.balance('1221'));
    var pfd = r2(s.balance('1123'));
    var amort = r2(s.balance('1801'));
    var prepaid = prepaidSplit(month);
    /* v220：建账日就押出去的押金也算押金，剩下的 1221 才是借支 */
    var op0 = db.opening || {};
    var deposit = r2((prepaid.deposit || 0) + (op0.deposit || 0));
    var advLoan = r2(oar - deposit);
    var payable = r2(-s.balance('2202'));
    var adv = r2(-s.balance('2203'));
    var taxPayable = r2(-s.balance('2221'));
    var taxSigned = taxPayable;   // v254：带符号（负=留抵），现金桥表要按它算变动
    var wage = r2(-s.balance('2211'));
    var ol = r2(-s.balance('2241'));
    var loan = r2(-s.balance('2501'));
    var notesPay = r2(-s.balance('2201'));
    var intPay = r2(-s.balance('2231'));
    var profitPay = r2(-s.balance('2232'));
    var longLoan = r2(-s.balance('2502'));
    var longPayable = r2(-s.balance('2701'));
    var defIncome = r2(-s.balance('2401'));
    /* v250：负债科目出现借方余额（进项留抵、预付供应商、退预收）不能挂成负数负债 ——
       挪到资产侧「其他流动资产」，负债合计才不会变负、欠款清单才对得上。 */
    var debitLiab = 0;
    var clampL = function (v) { if (v < 0) { debitLiab = r2(debitLiab - v); return 0; } return v; };
    payable = clampL(payable); adv = clampL(adv); taxPayable = clampL(taxPayable);
    wage = clampL(wage); ol = clampL(ol); loan = clampL(loan);
    notesPay = clampL(notesPay); intPay = clampL(intPay); profitPay = clampL(profitPay);
    longLoan = clampL(longLoan); longPayable = clampL(longPayable); defIncome = clampL(defIncome);
    var totalAssets = r2(cash + recv + inv + assetNet + deposit + advLoan + pfd + amort + debitLiab +
      shortInvest + notesRecv + divRecv + intRecv + longBond + longEquity + constInProg + intangible + otherNca);
    var totalLiab = r2(payable + adv + taxPayable + wage + ol + loan +
      notesPay + intPay + profitPay + longLoan + longPayable + defIncome);
    var equity = r2(totalAssets - totalLiab);
    var paidIn = r2(-s.balance('4001'));
    var capReserve = r2((db.reports && db.reports.capitalReserve) || 0);
    var surplusReserve = r2((db.reports && db.reports.surplusReserve) || 0);
    var y = String(month).slice(0, 4);
    var yc = (typeof yearClosed === 'function') && yearClosed(y);
    /* v250：只有「已结转年份的 12 月」这一期才把本年利润转成未分配利润；
       回看 1~11 月必须按当时实际累计利润列报（与单式 balanceSheet 的 closedAtEnd 一致），
       否则 6 月本年利润被清成 0，权益少一块。 */
    var closedAtEnd = yc && month === (y + '-12');
    var curProfit = closedAtEnd ? 0 : r2(s.yearProfit);
    /* v250：上一年没点年结时，它的利润还留在损益类科目里（没转进 4104）——
       以前只认 4104，跨年报表的「以前年度未分配利润」就少一块、平衡差额跟着冒出来。
       以前年度未结利润 = 全部损益余额 − 本年损益余额。 */
    /* 已结转年份的 12 月，本年损益在 bal 里已被年结凭证清零，不能再减 yearProfit */
    var priorUnclosed = r2(s.profitAll - (closedAtEnd ? 0 : s.yearProfit));
    var priorRetained = r2(-s.balance('4104') - capReserve - surplusReserve + priorUnclosed);
    var equityDerived = r2(paidIn + capReserve + surplusReserve + curProfit + priorRetained);
    var equityAdjust = r2(equity - equityDerived);
    var op = db.opening || {};
    var openingEquity = r2((op.cash || 0) + (op.receivable || 0) - (op.payable || 0) +
      ((op.assetOrig || 0) - (op.assetDep || 0)) + (op.deposit || 0) + (op.advLoan || 0) +
      (op.prepaid || 0) - (op.taxPayable || 0) - (op.advance || 0) - (op.payrollPayable || 0) -
      (op.otherPayable || 0) - (op.shortLoan || 0) +
      (op.shortInvest || 0) + (op.notesRecv || 0) + (op.divRecv || 0) + (op.intRecv || 0) +
      (op.longBond || 0) + (op.longEquity || 0) + (op.constInProg || 0) + (op.intangible || 0) +
      (op.otherNca || 0) - (op.notesPay || 0) - (op.intPay || 0) - (op.profitPay || 0) -
      (op.longLoan || 0) - (op.longPayable || 0) - (op.defIncome || 0));
    var taxUnbooked = 0;
    try { taxUnbooked = r2(vatSummary(month).unbooked || 0); } catch (e) { taxUnbooked = 0; }
    var retained = r2(equity - paidIn);
    return {
      month: month,
      assets: [
        { label: '货币资金', value: r2(cash), drill: 'cash' },
        { label: '短期投资', value: shortInvest },
        { label: '应收票据', value: notesRecv },
        { label: '应收账款', value: r2(recv), drill: 'ar' },
        { label: '应收股利', value: divRecv },
        { label: '应收利息', value: intRecv },
        { label: '存货', value: inv, drill: 'inv' },
        { label: '固定资产原值', value: assetOrig },
        { label: '减：累计折旧', value: -r2(assetDep) },
        { label: '固定资产净值', value: assetNet, strong: true },
        { label: '在建工程', value: constInProg },
        { label: '无形资产', value: intangible },
        { label: '长期债券投资', value: longBond },
        { label: '长期股权投资', value: longEquity },
        { label: '其他应收款（押金）', value: deposit },
        { label: '其他应收款（借支）', value: advLoan },
        { label: '预付账款', value: pfd },
        { label: '其他流动资产（留抵/预付）', value: debitLiab },
        { label: '长期待摊费用', value: amort },
        { label: '其他非流动资产', value: otherNca },
        { label: '资产合计', value: totalAssets, strong: true, total: true }
      ],
      liabs: [
        { label: '应付账款', value: r2(payable), drill: 'ap' },
        { label: '应付票据', value: notesPay },
        { label: '预收款项', value: adv },
        { label: '应付职工薪酬', value: wage },
        { label: '应交税费', value: taxPayable },
        { label: '应付利息', value: intPay },
        { label: '应付利润', value: profitPay },
        { label: '其他应付款', value: ol },
        { label: '短期借款', value: loan },
        { label: '长期借款', value: longLoan },
        { label: '长期应付款', value: longPayable },
        { label: '递延收益', value: defIncome },
        { label: '其中：已开票未入账', value: taxUnbooked, aux: true },
        { label: '负债合计', value: totalLiab, strong: true, total: true }
      ],
      equity: [
        { label: '实收资本', value: r2(paidIn) },
        { label: '资本公积', value: capReserve },
        { label: '盈余公积', value: surplusReserve },
        { label: '本年利润' + (closedAtEnd ? '（已结转）' : ''), value: curProfit },
        { label: '未分配利润（以前年度）', value: priorRetained },
        { label: '平衡差额（未联动损益）', value: equityAdjust, aux: true },
        { label: '所有者权益合计', value: equity, strong: true, total: true }
      ],
      paidIn: r2(paidIn), capReserve: capReserve, surplusReserve: surplusReserve,
      taxPayable: taxPayable, taxSigned: taxSigned, taxUnbooked: taxUnbooked,
      /* v230：单式口径的 balanceSheet 有 payrollPayable / otherPayable / shortLoan 三个平铺字段，
         凭证口径以前漏了 —— 一旦某月凭证核对通过、报表切到凭证口径，读 bs.payrollPayable 的地方
         （财务分析「欠员工多少」、勾稽）会突然拿到 undefined。补齐，两个口径字段对齐。 */
      payable: payable, payrollPayable: wage, otherPayable: ol, shortLoan: loan,
      prepaidAdv: adv, prepaidPfd: pfd,
      /* v250：现金桥表要按凭证余额算变动，这几个字段得露出来（以前只给了报表行） */
      cash: cash, recv: recv, inv: inv, deposit: deposit, advLoan: advLoan, amort: amort,
      adv: adv, wage: wage,
      curProfit: curProfit, priorRetained: priorRetained,
      openingEquity: openingEquity, equityDerived: equityDerived, equityAdjust: equityAdjust,
      retained: retained, yearClosed: !!yc,
      totalAssets: totalAssets, totalLiab: totalLiab, totalEquity: equity,
      balanced: Math.abs(totalAssets - (totalLiab + equity)) < 0.01
    };
  }
  /* 凭证口径的现金流量表（结构同现行 cashFlow）：只看 1001 净额，按对侧科目分三段 */
  function vlCashFlowStatement(month) {
    month = monthKey(month);
    var led = vlLedgerCached();
    var salesIn = 0, otherIn = 0, purchaseOut = 0, wageOut = 0, taxOut = 0, otherOut = 0;
    var invIn = 0, invOut = 0, finIn = 0, finOut = 0;
    led.vouchers.forEach(function (v) {
      if (v.month !== month || v.kind === 'opening') return;
      /* v253：一张凭证可能有多个对侧科目（处置：1001/1602/1601/6301）。
         原来是取「最后一个非 1001 科目」当 cp —— 处置凭证落到 6301，129,000 被当成经营流入。
         改成「看整张凭证有没有投资/筹资科目」+ 经营分项按出现过的科目判，与 vlCashFlow 同一判法。 */
      var cash = 0, hasInv = false, hasFin = false, hasAr = false, hasAp = false, hasWage = false, hasTax = false;
      v.lines.forEach(function (l) {
        var ac = vlBaseAcct(l.acct) || l.acct;
        if (ac === '1001') { cash += (l.dr - l.cr); return; }
        if (!(l.dr || l.cr)) return;
        if (ac === '1601' || ac === '1602') hasInv = true;
        if (ac === '2501' || ac === '4001' || ac === '4104') hasFin = true;
        if (ac === '1122' || ac === '2203') hasAr = true;
        if (ac === '2202') hasAp = true;
        if (ac === '2211') hasWage = true;
        if (ac === '2221') hasTax = true;
      });
      if (Math.abs(cash) < 0.005) return;
      if (hasInv) { if (cash > 0) invIn += cash; else invOut -= cash; return; }
      if (hasFin) { if (cash > 0) finIn += cash; else finOut -= cash; return; }
      if (cash > 0) { if (hasAr) salesIn += cash; else otherIn += cash; }
      else {
        var out = -cash;
        if (hasAp) purchaseOut += out;
        else if (hasWage) wageOut += out;
        else if (hasTax) taxOut += out;
        else otherOut += out;
      }
    });
    salesIn = r2(salesIn); otherIn = r2(otherIn); purchaseOut = r2(purchaseOut);
    wageOut = r2(wageOut); taxOut = r2(taxOut); otherOut = r2(otherOut);
    invIn = r2(invIn); invOut = r2(invOut); finIn = r2(finIn); finOut = r2(finOut);
    var opIn = r2(salesIn + otherIn), opOut = r2(purchaseOut + wageOut + taxOut + otherOut);
    var opNet = r2(opIn - opOut), invNet = r2(invIn - invOut), finNet = r2(finIn - finOut);
    var s = vlSumUp(led, month);
    var end = r2(s.balance('1001'));
    var net = r2(opNet + invNet + finNet);
    var begin = r2(end - net);
    return {
      month: month,
      rows: [
        { label: '一、经营活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '销售商品、提供劳务收到的现金', value: salesIn, level: 1 },
        { label: '收到其他与经营活动有关的现金', value: otherIn, level: 1 },
        { label: '经营活动现金流入小计', value: opIn, level: 1, strong: true },
        { label: '购买商品、接受劳务支付的现金', value: '-' + num(purchaseOut), level: 1 },
        { label: '支付给职工以及为职工支付的现金', value: '-' + num(wageOut), level: 1 },
        { label: '支付的各项税费', value: '-' + num(taxOut), level: 1 },
        { label: '支付其他与经营活动有关的现金', value: '-' + num(otherOut), level: 1 },
        { label: '经营活动现金流出小计', value: '-' + num(opOut), level: 1, strong: true },
        { label: '经营活动产生的现金流量净额', value: opNet, level: 0, strong: true, drill: 'opNet' },
        { label: '二、投资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '收回投资收到的现金', value: invIn, level: 1 },
        { label: '购建固定资产、无形资产和其他长期资产支付的现金', value: '-' + num(invOut), level: 1 },
        { label: '投资活动产生的现金流量净额', value: invNet, level: 0, strong: true },
        { label: '三、筹资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '吸收投资收到的现金', value: finIn, level: 1 },
        { label: '偿还债务、分配利润支付的现金', value: '-' + num(finOut), level: 1 },
        { label: '筹资活动产生的现金流量净额', value: finNet, level: 0, strong: true },
        { label: '四、现金及现金等价物净增加额', value: net, level: 0, strong: true, total: true, drill: 'net' }
      ],
      opNet: opNet, invNet: invNet, finNet: finNet, net: net, begin: begin, end: end,
      opIn: opIn, opOut: opOut, unfiled: 0,
      salesIn: salesIn, otherIn: otherIn,
      purchaseOut: purchaseOut, wageOut: wageOut, taxOut: taxOut, otherOut: otherOut,
      investIn: invIn, investOut: invOut, finIn: finIn, finOut: finOut
    };
  }

  /* ================= v218：待定笔记确认 + 手工调整凭证 ================= */

  /* 待定笔记逐条确认：确认过的不再拦住报表闸门（vlGate 的 noteCount 只数未确认的）。
     key = 笔记的 type + ':' + 记录 id，与笔记同源，单据改了笔记自然换 key。 */
  function voucherNoteAck(key, on) {
    key = String(key || '');
    if (!key) return false;
    db.voucherAck = db.voucherAck || {};
    if (on === false) delete db.voucherAck[key];
    else db.voucherAck[key] = { at: new Date().toISOString(), by: (typeof operatorName === 'function' ? operatorName() : '') };
    if (typeof dropIndex === 'function') dropIndex();
    return true;
  }
  function voucherAckList() { return db.voucherAck || {}; }
  /* 科目表（调整凭证下拉用） */
  function voucherAccounts() {
    /* v256：内置标准科目 + 自定义科目（db.coa）
       v266：停用的自定义科目不进下拉（历史凭证仍按原科目显示，不影响报表） */
    return coaList().filter(function (c) { return c.builtin || !c.off; }).map(function (c) {
      return { code: c.code, name: c.name, type: c.type, normal: c.normal, base: c.base || '', note: c.note || '', off: !!c.off, custom: !!c.custom };
    });
  }

  function adjustList() {
    return (db.adjust || []).slice().sort(function (a, b) {
      return (String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : 0);
    });
  }
  function adjustOf(id) {
    return (db.adjust || []).filter(function (a) { return a.id === id; })[0] || null;
  }
  /* 校验并规整分录；返回 { ok, msg, dr, cr, lines }
     v222：允许负数 —— 红字冲销就是「原分录整单取负」，借贷仍要相等。
     过滤/同行双边判断都按绝对值，否则 -300 的分录会被当 0 直接丢掉。 */
  function adjustCheck(rec) {
    var lines = ((rec && rec.lines) || []).map(function (l) {
      /* v256：分录行可带辅助核算 aux = { party, dept, project }（不参与借贷平衡） */
      var aux = null;
      if (l && l.aux && typeof l.aux === 'object') {
        var ax = {};
        ['party', 'dept', 'project'].forEach(function (k) {
          var val = String(l.aux[k] == null ? '' : l.aux[k]).trim();
          if (val) ax[k] = val;
        });
        if (Object.keys(ax).length) aux = ax;
      }
      return { acct: String(l.acct || ''), dr: r2(+l.dr || 0), cr: r2(+l.cr || 0), aux: aux };
    }).filter(function (l) { return Math.abs(l.dr) > 0.005 || Math.abs(l.cr) > 0.005; });
    if (lines.length < 2) return { ok: false, msg: '至少两行分录（一借一贷）' };
    var bad = lines.filter(function (l) { return !vlAcctOf(l.acct); })[0];
    if (bad) return { ok: false, msg: '科目不存在：' + bad.acct };
    if (lines.filter(function (l) { return Math.abs(l.dr) > 0.005 && Math.abs(l.cr) > 0.005; }).length) {
      return { ok: false, msg: '同一行不能既有借方又有贷方' };
    }
    if (lines.filter(function (l) { return vlBaseAcct(l.acct) === '1001'; }).length) {
      return { ok: false, msg: '货币资金请通过资金流水录入，调整凭证不动 1001' };
    }
    var dr = r2(lines.reduce(function (s, l) { return s + l.dr; }, 0));
    var cr = r2(lines.reduce(function (s, l) { return s + l.cr; }, 0));
    if (Math.abs(dr - cr) > 0.01) return { ok: false, msg: '借贷不平：借 ' + dr + ' / 贷 ' + cr };
    if (Math.abs(dr) < 0.005) return { ok: false, msg: '金额为 0' };
    return { ok: true, dr: dr, cr: cr, lines: lines, red: dr < -0.005 };
  }

  /* v222：常用调整凭证模板（一人财务高频：折旧 / 摊销 / 税费 / 往来重分类 / 工资） */
  function adjustTemplates() {
    return [
      { key: 'dep', name: '计提折旧', memo: '计提本月折旧',
        lines: [{ acct: '6602', dr: 0, cr: 0 }, { acct: '1602', dr: 0, cr: 0 }] },
      { key: 'amort', name: '摊销长期待摊费用', memo: '摊销长期待摊费用',
        lines: [{ acct: '6602', dr: 0, cr: 0 }, { acct: '1801', dr: 0, cr: 0 }] },
      { key: 'surtax', name: '计提税金及附加', memo: '计提本月税金及附加',
        lines: [{ acct: '6403', dr: 0, cr: 0 }, { acct: '2221', dr: 0, cr: 0 }] },
      { key: 'cit', name: '计提企业所得税', memo: '计提本季企业所得税',
        lines: [{ acct: '6801', dr: 0, cr: 0 }, { acct: '2221', dr: 0, cr: 0 }] },
      { key: 'wage', name: '计提工资', memo: '计提本月工资',
        lines: [{ acct: '6602', dr: 0, cr: 0 }, { acct: '2211', dr: 0, cr: 0 }] },
      { key: 'reclass-ar', name: '往来重分类：应收转预收', memo: '往来重分类：应收账款转预收账款',
        lines: [{ acct: '1122', dr: 0, cr: 0 }, { acct: '2203', dr: 0, cr: 0 }] },
      { key: 'reclass-ap', name: '往来重分类：应付转预付', memo: '往来重分类：应付账款转预付账款',
        lines: [{ acct: '1123', dr: 0, cr: 0 }, { acct: '2202', dr: 0, cr: 0 }] }
    ];
  }
  function adjustSave(rec) {
    rec = rec || {};
    var date = String(rec.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, msg: '日期格式不对（YYYY-MM-DD）' };
    if (typeof isClosed === 'function' && isClosed(date.slice(0, 7))) {
      return { ok: false, msg: date.slice(0, 7) + ' 已关账，不能再录调整凭证' };
    }
    var c = adjustCheck(rec);
    if (!c.ok) return c;
    db.adjust = db.adjust || [];
    var id = rec.id || newId('adj');
    var at = -1;
    for (var i = 0; i < db.adjust.length; i++) if (db.adjust[i].id === id) { at = i; break; }
    /* v256：已审核记账的凭证不能直接改（先反审核） */
    if (at >= 0 && adjustIsPosted(db.adjust[at])) {
      return { ok: false, msg: '已审核记账的凭证不能直接改，先反审核' };
    }
    var row = {
      id: id, date: date, memo: String(rec.memo || '').trim() || '手工调整',
      lines: c.lines, total: c.dr, status: 'draft',
      at: new Date().toISOString(), by: (typeof operatorName === 'function' ? operatorName() : '')
    };
    if (at >= 0) db.adjust[at] = row; else db.adjust.push(row);
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') {
      logAudit(at >= 0 ? '改调整凭证（存为草稿）' : '新增调整凭证（草稿）', 'adjust', row, { note: '借 ' + c.dr + ' 贷 ' + c.cr });
    }
    return { ok: true, id: id, row: row };
  }
  function adjustDel(id) {
    var cur = null;
    for (var k = 0; k < (db.adjust || []).length; k++) if (db.adjust[k].id === id) { cur = db.adjust[k]; break; }
    if (cur && adjustIsPosted(cur)) return false;   /* v256：已审核记账的凭证不能直接删（先反审核） */
    var n = (db.adjust || []).length;
    db.adjust = (db.adjust || []).filter(function (a) { return a.id !== id; });
    if ((db.adjust || []).length === n) return false;
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('删除调整凭证', 'adjust', { id: id }, {});
    return true;
  }

  /* ===== v256：调整凭证状态机（草稿 → 待审核 → 已审核记账；可驳回 / 反审核） =====
     - 只有 approved 的调整凭证进凭证层与单式报表增量；
     - 老数据没有 status 字段：v218~v255 保存即过账，视同已审核；
     - 已审核的凭证不能改 / 删，必须先反审核（已关账月份不能反审核）。 */
  var ADJ_STATUS_LABEL = { draft: '草稿', pending: '待审核', approved: '已审核', rejected: '已驳回' };
  function adjustStatusOf(a) {
    var s = String((a && a.status) || '');
    return (s === 'draft' || s === 'pending' || s === 'approved' || s === 'rejected') ? s : 'approved';
  }
  function adjustIsPosted(a) { return adjustStatusOf(a) === 'approved'; }
  function adjustFind(id) {
    for (var i = 0; i < (db.adjust || []).length; i++) if (db.adjust[i].id === id) return db.adjust[i];
    return null;
  }
  function adjustSubmit(id) {
    var a = adjustFind(id);
    if (!a) return { ok: false, msg: '找不到这张调整凭证' };
    var st = adjustStatusOf(a);
    if (st === 'approved') return { ok: false, msg: '已审核记账的凭证不用再提交' };
    if (st === 'pending') return { ok: false, msg: '已经提交，等待审核' };
    a.status = 'pending';
    a.submittedAt = new Date().toISOString();
    a.submittedBy = (typeof operatorName === 'function' ? operatorName() : '');
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('提交调整凭证审核', 'adjust', { id: id }, { note: a.memo || '' });
    return { ok: true, status: 'pending' };
  }
  function adjustApprove(id) {
    var a = adjustFind(id);
    if (!a) return { ok: false, msg: '找不到这张调整凭证' };
    var st = adjustStatusOf(a);
    if (st === 'approved') return { ok: false, msg: '已经审核过了' };
    if (st !== 'pending') return { ok: false, msg: '要先提交审核，才能审核通过' };
    if (typeof isClosed === 'function' && isClosed(String(a.date || '').slice(0, 7))) {
      return { ok: false, msg: String(a.date || '').slice(0, 7) + ' 已关账，不能审核调整凭证' };
    }
    a.status = 'approved';
    a.approvedAt = new Date().toISOString();
    a.approvedBy = (typeof operatorName === 'function' ? operatorName() : '');
    delete a.rejectReason;
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('审核调整凭证（记账）', 'adjust', { id: id }, { note: a.memo || '' });
    return { ok: true, status: 'approved' };
  }
  function adjustReject(id, reason) {
    var a = adjustFind(id);
    if (!a) return { ok: false, msg: '找不到这张调整凭证' };
    if (adjustStatusOf(a) !== 'pending') return { ok: false, msg: '只有待审核的凭证才能驳回' };
    a.status = 'rejected';
    a.rejectReason = String(reason || '').trim();
    a.rejectedAt = new Date().toISOString();
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('驳回调整凭证', 'adjust', { id: id }, { note: a.rejectReason || a.memo || '' });
    return { ok: true, status: 'rejected' };
  }
  function adjustUnapprove(id) {
    var a = adjustFind(id);
    if (!a) return { ok: false, msg: '找不到这张调整凭证' };
    if (adjustStatusOf(a) !== 'approved') return { ok: false, msg: '只有已审核记账的凭证才能反审核' };
    if (typeof isClosed === 'function' && isClosed(String(a.date || '').slice(0, 7))) {
      return { ok: false, msg: String(a.date || '').slice(0, 7) + ' 已关账，不能反审核' };
    }
    a.status = 'draft';
    delete a.approvedAt; delete a.approvedBy;
    if (typeof dropIndex === 'function') dropIndex();
    if (typeof logAudit === 'function') logAudit('反审核调整凭证', 'adjust', { id: id }, { note: a.memo || '' });
    return { ok: true, status: 'draft' };
  }

  /* 调整凭证 → 单式口径增量：month = 当月发生额，cum = 截至该月累计余额增量 */
  function vlAdjustDelta(month) {
    var mm = String(month || '').slice(0, 7);
    var mD = {}, cD = {}, n = 0;
    (db.adjust || []).forEach(function (a) {
      var am = String(a.date || '').slice(0, 7);
      if (!am || am > mm) return;
      if (!adjustIsPosted(a)) return;   /* v256：未审核的不记账 */
      n += 1;
      (a.lines || []).forEach(function (l) {
        var ac = l ? vlBaseAcct(l.acct) : '';
        if (!ac) return;
        var d = r2((+l.dr || 0) - (+l.cr || 0));
        if (!d) return;
        cD[ac] = r2((cD[ac] || 0) + d);
        if (am === mm) mD[ac] = r2((mD[ac] || 0) + d);
      });
    });
    return { month: mD, cum: cD, count: n };
  }

  /* 把当月调整增量并进单式口径的利润表（字段名与 monthFiguresLegacy 一致） */
  function vlApplyAdjustMf(f, month) {
    var d = vlAdjustDelta(month).month, k = Object.keys(d);
    if (!f || !k.length) return f;
    var g = function (c) { return r2(d[c] || 0); };
    f.rev = r2(f.rev - g('6001') - g('6051'));
    f.otherBiz = r2((f.otherBiz || 0) - g('6051'));
    f.cost = r2(f.cost + g('6401') + g('6402'));
    f.taxSurcharge = r2(f.taxSurcharge + g('6403'));
    f.sell = r2(f.sell + g('6601'));
    f.admin = r2(f.admin + g('6602'));
    f.rd = r2(f.rd + g('6604'));
    f.fin = r2(f.fin + g('6603'));
    f.investIncome = r2(f.investIncome - g('6111'));
    f.nonOpIn = r2(f.nonOpIn - g('6301'));
    f.nonOpOut = r2(f.nonOpOut + g('6711'));
    f.incomeTax = r2(f.incomeTax + g('6801'));
    f.expense = r2(f.sell + f.admin + f.rd + f.fin);
    f.grossProfit = r2(f.rev - f.cost);
    f.opProfit = r2(f.grossProfit - f.expense - f.payroll - f.taxSurcharge + f.investIncome);
    f.profitTotal = r2(f.opProfit + f.nonOpIn - f.nonOpOut);
    f.netProfit = r2(f.profitTotal - f.incomeTax);
    return f;
  }

  function vlAdjustRowNum(row) {
    if (!row) return 0;
    var v = row.value;
    if (typeof v === 'string') {
      var neg = /^\s*-/.test(v);
      var x = Number(String(v).replace(/[^\d.]/g, '')) || 0;
      return neg ? -x : x;
    }
    return r2(+v || 0);
  }

  /* 把调整增量并进单式口径的资产负债表（09b.balanceSheet 的返回对象） */
  function vlApplyAdjustBs(bs, month) {
    var d = vlAdjustDelta(month).cum, keys = Object.keys(d);
    if (!bs || !keys.length) return bs;
    var g = function (c) { return r2(d[c] || 0); };
    var A = bs.assets || [], L = bs.liabs || [], E = bs.equity || [];
    function find(arr, label) { for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].label === label) return arr[i]; return null; }
    function v(arr, label) { return vlAdjustRowNum(find(arr, label)); }
    function setv(arr, label, x) { var r = find(arr, label); if (r) r.value = r2(x); }

    var cashD = g('1001'), recvD = g('1122'), origD = g('1601'), depD = -g('1602'),
      oarD = g('1221'), pfdD = g('1123'), amortD = g('1801');
    setv(A, '货币资金', v(A, '货币资金') + cashD);
    setv(A, '应收账款', v(A, '应收账款') + recvD);
    setv(A, '其他应收款（借支）', v(A, '其他应收款（借支）') + oarD);
    setv(A, '预付账款', v(A, '预付账款') + pfdD);
    setv(A, '长期待摊费用', v(A, '长期待摊费用') + amortD);
    var origNew = v(A, '固定资产原值') + origD;
    var depNew = -v(A, '减：累计折旧') + depD;
    var rDep = find(A, '减：累计折旧');
    if (rDep) rDep.value = -r2(Math.max(0, depNew));
    setv(A, '固定资产原值', origNew);
    setv(A, '固定资产净值', origNew - depNew);

    var apD = -g('2202'), advD = -g('2203'), taxD = -g('2221'),
      wageD = -g('2211'), olD = -g('2241'), loanD = -g('2501');
    setv(L, '应付账款', v(L, '应付账款') + apD);
    setv(L, '预收款项', v(L, '预收款项') + advD);
    setv(L, '应交税费', v(L, '应交税费') + taxD);

    var assetsD = cashD + recvD + origD - depD + oarD + pfdD + amortD;
    var liabD = apD + advD + taxD + wageD + olD + loanD;
    var totalAssets = r2((bs.totalAssets || 0) + assetsD);
    var totalLiab = r2((bs.totalLiab || 0) + liabD);
    setv(A, '资产合计', totalAssets);
    setv(L, '负债合计', totalLiab);
    var equity = r2(totalAssets - totalLiab);
    setv(E, '所有者权益合计', equity);
    var paidIn = r2((bs.paidIn || 0) - g('4001'));
    var priorRetained = r2((bs.priorRetained || 0) - g('4104'));
    setv(E, '实收资本', paidIn);
    setv(E, '未分配利润（以前年度）', priorRetained);
    var curProfit = r2(bs.curProfit || 0);
    var equityDerived = r2(paidIn + (bs.capReserve || 0) + (bs.surplusReserve || 0) + curProfit + priorRetained);
    var equityAdjust = r2(equity - equityDerived);
    setv(E, '平衡差额（未联动损益）', equityAdjust);
    /* v258：平铺的负债字段（voucherCheck 的 accrualOl 靠 appBs.otherPayable 扣除
       「单式没有的 2241 计提」）也要跟着调整走，否则借费用/贷其他应付款的调整凭证
       会让凭证侧被扣一遍、单式侧不扣 → 负债合计差 1,500（无凭证差、却报不平）。 */
    bs.otherPayable = r2((bs.otherPayable || 0) + olD);
    bs.payrollPayable = r2((bs.payrollPayable || 0) + wageD);
    bs.shortLoan = r2((bs.shortLoan || 0) + loanD);
    bs.paidIn = paidIn; bs.priorRetained = priorRetained; bs.equityDerived = equityDerived;
    bs.equityAdjust = equityAdjust; bs.totalAssets = totalAssets; bs.totalLiab = totalLiab;
    bs.totalEquity = equity; bs.retained = r2(equity - paidIn);
    bs.balanced = Math.abs(totalAssets - (totalLiab + equity)) < 0.01;
    return bs;
  }

  /* v219：凭证清单 → CSV（当月，一行一条分录） */
  function voucherCSV(month) {
    month = monthKey(month || latestMonth());
    var rows = [['日期', '凭证号', '摘要', '类型', '科目编码', '科目', '借方', '贷方']];
    voucherList(month).forEach(function (v) {
      if (v.month !== month) return;
      v.lines.forEach(function (l) {
        rows.push([v.date, v.noText, v.memo, v.kindLabel, l.acct, l.name,
          l.dr ? l.dr.toFixed(2) : '', l.cr ? l.cr.toFixed(2) : '']);
      });
    });
    return rows.map(function (r) {
      return r.map(function (c) {
        var t = String(c == null ? '' : c).replace(/"/g, '""');
        return /[",\n]/.test(t) ? '"' + t + '"' : t;
      }).join(',');
    }).join('\r\n');
  }

  /* v219：凭证清单 → 可打印的 HTML（A4，一页一张月凭证） */
  function voucherPrintHTML(month) {
    month = monthKey(month || latestMonth());
    function esc(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    var list = voucherList(month).filter(function (v) { return v.month === month; });
    var h = '<div class="vch-print">';
    h += '<h1>' + esc(month) + ' 记账凭证</h1>';
    if (!list.length) h += '<p>本月没有凭证。</p>';
    list.forEach(function (v) {
      h += '<div class="vp-item"><div class="vp-head"><b>' + esc(v.noText) + '</b>　' + esc(v.date) +
        '　<span>' + esc(v.kindLabel) + '</span>　<span>' + esc(v.memo) + '</span></div>';
      h += '<table><thead><tr><th>科目</th><th>借方</th><th>贷方</th></tr></thead><tbody>';
      v.lines.forEach(function (l) {
        h += '<tr><td>' + esc(l.acct + ' ' + l.name) + '</td><td class="r">' + (l.dr ? num(l.dr, 2) : '') +
          '</td><td class="r">' + (l.cr ? num(l.cr, 2) : '') + '</td></tr>';
      });
      var dr = r2(v.lines.reduce(function (s, l) { return s + l.dr; }, 0));
      var cr = r2(v.lines.reduce(function (s, l) { return s + l.cr; }, 0));
      h += '<tr class="sum"><td>合计</td><td class="r">' + num(dr, 2) + '</td><td class="r">' + num(cr, 2) + '</td></tr>';
      h += '</tbody></table></div>';
    });
    h += '</div>';
    return h;
  }
