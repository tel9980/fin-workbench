  /* ---------- CRUD ---------- */
  var seq = 0;
  function newId(k) { seq++; return k + '-' + Date.now().toString(36) + '-' + seq; }
  /* v192（L2-b）：核销链接的唯一身份。settledBy[] 里每条链接一个 lid ——
     以前删链接只能按「金额 + 位置/月份」猜，两笔同额同月就摘错（seed 7931）；
     有了 lid，创建方把 lid 记进 applied / 撤销条目，回退时按身份摘，不会误伤别的链接。 */
  var _lidSeq = 0;
  function newLid() { _lidSeq++; return 'L' + Date.now().toString(36) + '-' + _lidSeq; }

  /* 审计日志：只记「谁/何时/对哪条/改了什么」，随 db 一起持久化。
     v94：原来超过 500 条**静默丢弃**最早的 —— 查「上个月谁把这笔金额改了」查不到，
     税务/审计要留痕时给不出。现在：
       · 保留条数提到 2000（`settings.auditKeep` 可调，5~20000）
       · 超出的不丢，进内存队列等外面（app.js）搬到 IndexedDB 归档，
         由 takeAuditOverflow() 取走；没搬走的也不影响业务，只是在盘上多占一点 */
  var AUDIT_KEEP = 2000, AUDIT_MAX_KEEP = 20000;
  var auditOverflow = [];
  function auditKeep() {
    var v = db.settings && +db.settings.auditKeep;
    if (!isFinite(v) || v < 5) v = AUDIT_KEEP;
    if (v > AUDIT_MAX_KEEP) v = AUDIT_MAX_KEEP;
    return Math.round(v);
  }
  function logAudit(action, k, rec, extra) {
    if (!db.audit) db.audit = [];
    db.audit.push(Object.assign({
      t: new Date().toISOString(),
      at: new Date().toISOString(),
      action: action,      // create | update | delete | batchDelete | batchUpdate | import | reset
      mod: k,
      actor: operatorName(),
      id: rec && rec.id,
      title: rec && (rec.title || rec.id),
      date: rec && rec.date
    }, extra || {}));
    var keep = auditKeep();
    if (db.audit.length > keep) {
      var cut = db.audit.length - keep;
      var gone = db.audit.slice(0, cut);
      // 只留最近 5000 条待归档，避免「IndexedDB 一直没搬」时内存无限涨
      auditOverflow = auditOverflow.concat(gone);
      if (auditOverflow.length > 5000) auditOverflow = auditOverflow.slice(auditOverflow.length - 5000);
      db.audit = db.audit.slice(cut);
      db.auditArchivedAt = new Date().toISOString();
    }
  }
  /* v169：被拦下来的动作也记一笔 —— 排错时「`谁想改什么、被哪条规矩挡住`」比时间线有用。
     记的是「想做什么」，不是数据变更：所以 result='blocked'，界面单独标出来。 */
  function noteBlocked(what, why, extra) {
    logAudit('blocked', (extra && extra.mod) || '', null, Object.assign({
      title: what, note: why, result: 'blocked'
    }, extra || {}));
    try { save(true); } catch (e) { }
    return why;
  }
  /* v169：审计筛选记在账套里 —— 查「上周三」的人下次打开还是那一段 */
  function auditFilter() {
    var f = (db.settings && db.settings.auditFilter) || {};
    return {
      mod: String(f.mod || ''), act: String(f.act || ''), who: String(f.who || ''),
      q: String(f.q || ''), range: String(f.range || ''),
      from: String(f.from || '').slice(0, 10), to: String(f.to || '').slice(0, 10),
      res: String(f.res || '')
    };
  }
  function setAuditFilter(f) {
    if (!db.settings) db.settings = {};
    db.settings.auditFilter = auditFilter();
    var t = db.settings.auditFilter;
    ['mod', 'act', 'who', 'q', 'range', 'from', 'to', 'res'].forEach(function (k) {
      if (f && f[k] != null) t[k] = String(f[k]).slice(0, k === 'q' ? 60 : 40);
    });
    try { save(true); } catch (e) { }
    return t;
  }

  function auditLog(limit) {
    var a = (db.audit || []).slice().reverse();
    return limit ? a.slice(0, limit) : a;
  }
  function takeAuditOverflow() {
    var out = auditOverflow;
    auditOverflow = [];
    return out;
  }
  function auditKeepInfo() {
    return { keep: auditKeep(), have: (db.audit || []).length, maxKeep: AUDIT_MAX_KEEP, defaultKeep: AUDIT_KEEP };
  }
  function setAuditKeep(n) {
    if (!db.settings) db.settings = {};
    var v = Math.round(+n);
    if (!isFinite(v) || v < 5) return { ok: false, msg: '至少留 5 条' };
    if (v > AUDIT_MAX_KEEP) return { ok: false, msg: '最多留 ' + AUDIT_MAX_KEEP + ' 条' };
    db.settings.auditKeep = v;
    logAudit('settings', '审计日志保留条数', null, { note: '改为 ' + v });
    save(true);
    return { ok: true, keep: v };
  }

  // 撤销栈：内存 + 落盘（刷新/关页后仍可撤销最近 8 步）
  var undoStack = [];
  var UNDO_KEEP = 8, UNDO_MAX_BYTES = 200 * 1024;
  function persistUndo() {
    if (undoStack.length > UNDO_KEEP) undoStack = undoStack.slice(undoStack.length - UNDO_KEEP);
    // 体积保护：批量删除几百条时不要把 localStorage 撑爆
    while (undoStack.length > 1) {
      var size = 0;
      try { size = JSON.stringify(undoStack).length; } catch (e) { size = 0; }
      if (!size || size <= UNDO_MAX_BYTES) break;
      undoStack.shift();
    }
    db.undoStack = undoStack;
  }
  /* ---------- v188（Step 4）：撤销栈只存事实 ----------
     派生镜像（applied / settled / openAmt / claims / actualIn / actualOut）是从事实算出来的。
     把它们存进撤销栈，撤销时就得「把旧镜像抄回去」—— 一改一撤对不上就成假差。
     所以进栈的单据一律过 factOf 剥掉镜像，清单一律从事实重放：
       · 收款单冲过谁 → appliedFact（改前/删前 applied 的深拷贝，这是关系事实）
       · 付款单（payable 里的付款凭证）冲过谁 → 同样 appliedFact，按 pay 链接重挂/摘
       · 应收/应付被删时 unlinkSettlements 打的负核销行带 delDocId，撤销时摘掉、原核销行复活
       · 收尾统一 rederiveOne：openAmt / applied / settled / claims / actual 按事实重算
     income/expense 的 actualIn/actualOut 例外：它是「自动流水金额的输入值」，
     撤销时还得靠它把流水改回原额，所以单独记在 entry.actualPrev / entry.actualPrevs。 */
  var UNDO_DERIVED = {
    fund: ['claims', 'claimedAmt'],
    collect: ['applied', 'settled'],
    receivable: ['openAmt'],
    payable: ['openAmt'],
    income: ['actualIn'],
    expense: ['actualOut']
  };
  function factOf(kind, rec) {
    if (!rec || typeof rec !== 'object') return rec;
    var out = JSON.parse(JSON.stringify(rec));
    (UNDO_DERIVED[kind] || []).forEach(function (f) { delete out[f]; });
    return out;
  }
  function rederiveOne(kind, rec) {
    if (!kind || !rec || typeof rec !== 'object') return rec;
    try {
      if (kind === 'receivable' || kind === 'payable') {
        rec.openAmt = round2(Math.max(0, (+rec.amount || 0) - settledLinksOf(rec)));
      }
      if (kind === 'collect' || kind === 'payable') {
        if (typeof refreshAppliedOf === 'function') refreshAppliedOf(kind, rec);
      }
      if (kind === 'income' || kind === 'expense') {
        if (typeof refreshActualOf === 'function') refreshActualOf(kind, rec);
      }
      if (kind === 'fund') {
        if (typeof refreshClaimsOf === 'function') refreshClaimsOf(rec);
      }
    } catch (x) { softFail('撤销后按事实重算镜像', x); }
    return rec;
  }
  function stripUndoDerived(entry) {
    if (!entry || typeof entry !== 'object') return entry;
    var fieldOf = function (m) { return m === 'income' ? 'actualIn' : (m === 'expense' ? 'actualOut' : ''); };
    if (entry.rec && typeof entry.rec === 'object' && entry.mod) {
      var _f = fieldOf(entry.mod);
      if (_f && entry.rec[_f] !== undefined && entry.actualPrev === undefined) entry.actualPrev = entry.rec[_f];
      entry.rec = factOf(entry.mod, entry.rec);
    }
    if (Array.isArray(entry.recs)) {
      entry.recs = entry.recs.map(function (x) {
        var m = (x && x.rec ? (x.mod || entry.mod) : entry.mod);
        var r = (x && x.rec ? x.rec : x);
        if (!r || typeof r !== 'object') return x;
        var f = fieldOf(m);
        if (f && r[f] !== undefined && r.id != null) {
          if (!entry.actualPrevs) entry.actualPrevs = {};
          if (entry.actualPrevs[r.id] === undefined) entry.actualPrevs[r.id] = r[f];
        }
        var c = factOf(m, r);
        if (x && x.rec) { x.rec = c; return x; }
        return c;
      });
    }
    if (Array.isArray(entry.created)) {
      entry.created = entry.created.map(function (x) {
        if (x && x.rec && typeof x.rec === 'object') x.rec = factOf(x.mod || entry.mod, x.rec);
        return x;
      });
    }
    return entry;
  }
  function pushUndo(entry) {
    if (!entry.at) entry.at = new Date().toISOString();
    entry.actor = entry.actor || operatorName();
    try { stripUndoDerived(entry); } catch (x) { softFail('撤销条目剥镜像', x); }
    undoStack.push(entry);
    persistUndo();
  }
  function canUndo() { return undoStack.length > 0; }
  // v22：把撤销栈摊开给界面看（只能一步一步退，但至少知道退的是哪几步）
  function undoHistory(limit) {
    var arr = undoStack.slice().reverse().map(function (e, i) {
      return { i: i + 1, type: e.type, mod: e.mod || '', label: e.label || (e.type + ' 操作'), at: e.at || '', actor: e.actor || '' };
    });
    return limit ? arr.slice(0, limit) : arr;
  }
  function undoLabel() { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; }
  /* v113：批量认领 / 补流水 共用的一套「逐笔退回」。
     流水的 claims 与单据的 settledBy 都要退，应付还要按 paid0 重新取大者。 */
  function revertClaimList(list) {
      (list || []).slice().reverse().forEach(function (c) {
        var bf = recOf('fund', c.fundId);
        /* v185：claims 是派生缓存，不再逐条摘 —— 撤销完由 save→dropIndex 重建 */
        var br = recOf(c.mod, c.docId);
        if (br && c.mod === 'income') {
          /* v103：批量里混着「认成收入单实收」的，退回方式与单笔 claimIncome 一样
             v187：actualIn 由挂单流水派生 —— 把流水的 sourceId 退回去，实收自己就回落
             v190：income 认领也在 claims 里 —— 先摘链接、重建 claims，再算实收 */
          var bsb2 = Array.isArray(br.settledBy) ? br.settledBy : [];
          for (var bk = bsb2.length - 1; bk >= 0; bk--) {
            if (String(bsb2[bk].fund) === String(c.fundId) && Math.abs((+bsb2[bk].amt || 0) - (+c.take || 0)) < 0.005) { bsb2.splice(bk, 1); break; }
          }
          br.settledBy = bsb2;
          if (bf) { bf.source = c.prevSource || ''; bf.sourceId = c.prevSourceId || null; }
          if (bf && typeof refreshClaimsOf === 'function') refreshClaimsOf(bf);
          if (typeof refreshActualOf === 'function') { try { refreshActualOf('income', br); } catch (e) { } }
          if (!(br.actualIn > 0.005)) br.actualLocked = '';
          return;
        }
        if (br) {
          var bsb = Array.isArray(br.settledBy) ? br.settledBy : [];
          for (var bj = bsb.length - 1; bj >= 0; bj--) {
            if (bsb[bj].fund === c.fundId && Math.abs((+bsb[bj].amt || 0) - c.take) < 0.005) { bsb.splice(bj, 1); break; }
          }
          br.settledBy = bsb;
          br.openAmt = round2((br.openAmt == null ? 0 : +br.openAmt || 0) + c.take);
          if (c.status0 != null) br.status = c.status0;
          else if (br.openAmt > 0.005 && br.status === '已完成') br.status = '处理中';
          if (c.mod === 'payable') {
            if (c.paid0 != null) {
              var ss1 = 0;
              (br.settledBy || []).forEach(function (x) { if (x.fund) ss1 += (+x.amt || 0); });
              br.paid = round2(Math.min(+br.amount || 0, Math.max(+c.paid0 || 0, ss1)));
            } else {
              br.paid = round2(Math.max(0, (+br.paid || 0) - c.take));
            }
          }
        }
      });
  }

  function undo() {
    var e = undoStack.pop();
    if (!e) return null;
    /* v190：撤销前先记下「收入单/收款单当前所在月份」—— 改月份后撤销要连新月份一起重算回款分摊 */
    var _preUndoMk190 = '';
    if ((e.mod === 'income' || e.mod === 'collect') && e.rec && e.rec.id) {
      var _pr190 = recOf(e.mod, e.rec.id);
      if (_pr190) _preUndoMk190 = String(_pr190.date || '').slice(0, 7);
    }
    if (e.type === 'delete') {
      db.records[e.mod] = db.records[e.mod] || [];
      /* v238：这张单删掉后又被同一个 id 重新生成了（最典型：删掉期初挂账 init-recv/init-pay，
         再改期初数字，setOpening 会把同一张单重建出来）。这时再撤销删除 = 塞回一张同 id 的旧单，
         两张同 id 的应收单并排躺着，改/认领只命中前一张，派生镜像当场对不上
         （随机操作序列体检 seed=399：undo 后 derivedDiffs 报 init-recv.openAmt 6360.13≠6383.81）。
         以现存这张为准，跳过恢复并在返回值里说明原因，UI 的 toast 才能说人话。 */
      if (e.rec && e.rec.id != null && db.records[e.mod].some(function (r) {
        return r && String(r.id) === String(e.rec.id);
      })) {
        return { type: 'delete', mod: e.mod, label: e.label + '（这单已被重新创建，跳过恢复）', skipped: true };
      }
      db.records[e.mod].push(e.rec);
      /* v188：删单时被撤掉的冲销/认领按事实重放回单据侧；负核销行（delDocId）摘掉、原核销行复活 */
      if (e.mod === 'collect') {
        var _ap188d = e.appliedFact || (e.rec && e.rec.applied) || [];
        if (_ap188d.length) { try { replaySettlement(e.rec, _ap188d); } catch (x) { softFail('撤销删除收款单时恢复冲销', x); } }
      }
      if (e.mod === 'payable' && e.appliedFact && e.appliedFact.length) {
        try { restoreAppliedPay(e.rec, e.appliedFact); } catch (x) { softFail('撤销删除付款单时恢复冲销', x); }
      }
      if ((e.mod === 'receivable' || e.mod === 'payable') && Array.isArray(db.settles)) {
        db.settles = db.settles.filter(function (s) { return String(s.delDocId || '') !== String(e.rec.id); });
      }
      if (e.mod === 'income' || e.mod === 'expense') {
        var _iFld188d = e.mod === 'income' ? 'actualIn' : 'actualOut';
        var _iTmp188d = Object.assign({}, e.rec);
        if (e.actualPrev !== undefined) { _iTmp188d[_iFld188d] = e.actualPrev; }
        syncActualFlow(e.mod, _iTmp188d);
        if (typeof refreshActualOf === 'function') refreshActualOf(e.mod, e.rec);
      }
      /* v277：撤销删除收款单时，把删前那条自动资金流水连同它的认领逐字节还原，
         不能重新 syncCollectFlow 造一条空流水（会丢掉挂在 2203 预收上的认领）。 */
      if (e.mod === 'collect' && e.collectedFlowBackup && e.collectedFlowBackup.length) {
        (e.collectedFlowBackup || []).forEach(function (cf) {
          db.records.fund = db.records.fund || [];
          if (!db.records.fund.some(function (r) { return r.id === cf.rec.id; })) db.records.fund.push(cf.rec);
          if (cf.backup && typeof restoreFundRefs === 'function') {
            try { restoreFundRefs(cf.rec, cf.backup); } catch (x) { softFail('撤销删除收款单时恢复流水认领', x); }
          }
        });
        try { rebaseCashSeries(); } catch (x) { }
      }
      rederiveOne(e.mod, e.rec);
      /* v181：删流水时 releaseFundRefs 把认领/单据实收退掉了，撤销删除只把记录塞回去 ——
         认领没还、单据实收没还，勾稽 15/27/28 报差。备份就在 undo 条目里，一并还原。 */
      if (e.mod === 'fund' && e.backup) { try { restoreFundRefs(e.rec, e.backup); } catch (x) { softFail('撤销删除流水时恢复认领', x); } }
    } else if (e.type === 'update') {
      /* v181：撤销「改收款单金额/日期」—— 冲销先按当前记录退掉，还原记录后再把改前的
         冲销按事实（v188：e.appliedFact，e.rec 只存事实不含 applied）打回去。 */
      if (e.mod === 'collect') {
        var _cu181 = recOf('collect', e.rec.id);
        if (_cu181) revertSettlement(_cu181);
      }
      var _curDate181 = null;
      var _curRec181 = recOf(e.mod, e.rec.id);
      if (_curRec181) _curDate181 = _curRec181.date;
      updateRecordRaw(e.mod, e.rec.id, e.rec);
      /* v277：撤销「改收款单金额/日期」时走的是 updateRecordRaw，绕过 updateRecord 的
         syncCollectFlow 钩子，自动资金流水会停留在改后金额；这里按还原后的单据同步回去。
         v278：如果改前这张收款单根本没有自动流水（催收单 / 金额曾被清空），改金额时
         新建的那条流水要在这里摘掉，并且**不能再走 syncCollectFlow** —— sync 只看
         「金额 > 0」就重建，会把它又造回来。 */
      if (e.mod === 'collect') {
        var _cRestored277 = recOf('collect', e.rec.id);
        if (e.hadCollectFlowBefore === false) {
          if (typeof collectFlowOf === 'function' && typeof removeCollectFlow === 'function') {
            try { if (collectFlowOf(e.rec.id).length) removeCollectFlow(e.rec.id); }
            catch (x) { softFail('撤销修改收款单时摘除新建的资金流水', x); }
          }
        } else if (typeof syncCollectFlow === 'function' && _cRestored277) {
          try { syncCollectFlow(_cRestored277, { prevDate: _curDate181 }); }
          catch (x) { softFail('撤销修改收款单时同步资金流水', x); }
        }
      }
      /* v188：还原出来的记录没有镜像字段，先按事实补齐（openAmt / applied） */
      if (e.mod === 'receivable' || e.mod === 'payable' || e.mod === 'collect') rederiveOne(e.mod, recOf(e.mod, e.rec.id));
      if (e.mod === 'collect') {
        var _ap188u = e.appliedFact || (e.rec && e.rec.applied) || [];
        if (_ap188u.length) replaySettlement(e.rec, _ap188u);
      }
      /* v181：撤销「改小单据金额」—— trimDocClaims 退掉的认领/冲销得整份放回 */
      if (e.trimBackup) { try { restoreDocSettleState(e.trimBackup); } catch (x) { softFail('撤销改小单据金额时恢复核销', x); } }
      if (e.mod === 'income' || e.mod === 'expense') {
        /* v188：actualIn/Out 不在 e.rec 里（派生镜像），用 entry.actualPrev 还原自动流水金额 */
        var _iRec188 = recOf(e.mod, e.rec.id) || e.rec;
        var _iFld188 = e.mod === 'income' ? 'actualIn' : 'actualOut';
        var _iTmp188 = Object.assign({}, _iRec188);
        if (e.actualPrev !== undefined) { _iTmp188[_iFld188] = e.actualPrev; }
        else if (e.rec[_iFld188] !== undefined) { _iTmp188[_iFld188] = e.rec[_iFld188]; }
        syncActualFlow(e.mod, _iTmp188, { prevDate: _curDate181 });
        if (typeof refreshActualOf === 'function') refreshActualOf(e.mod, _iRec188);
      }
      if (e.mod === 'fund') {
        /* v181：撤销「改流水金额」—— v179 改金额时顺手改了来源单的实收/实付/税额（还锁了），
           只把流水退回去、单据不退，勾稽 22/28 当场差（模拟体检 seed 20300810 第 24 步）。 */
        if (e.srcPrev) {
          var _sd181 = recOf(e.srcPrev.kind, e.srcPrev.id);
          if (_sd181) {
            /* v187：actualIn/actualOut 由流水派生，流水退了金额，实收自己就跟回去，不用再抄快照 */
            if (e.srcPrev.taxAmt !== undefined) _sd181.taxAmt = e.srcPrev.taxAmt;
            /* v230：工资自动流水改金额时回写了工资单「已发放」，撤销要把旧值退回 */
            if (e.srcPrev.paidAmt !== undefined) _sd181.paidAmt = e.srcPrev.paidAmt;
            if (e.srcPrev.actualLocked !== undefined) _sd181.actualLocked = e.srcPrev.actualLocked;
            else delete _sd181.actualLocked;
          }
        }
        /* v181：撤销「作废流水」—— 单据侧的 settledBy/openAmt/paid 已被退掉，按备份重挂；
           v185 后 claims 由链接派生（restoreFundRefs 末尾 refreshClaimsOf），不用先清空。 */
        if (e.voidBackup) {
          var _fr181 = recOf('fund', e.rec.id);
          if (_fr181) {
            delete _fr181.__voidRefs;
            try { restoreFundRefs(_fr181, e.voidBackup); } catch (x) { softFail('撤销作废流水时恢复认领', x); }
          }
        }
        /* v274：撤销「改小流水金额」—— trimFundClaims 退掉的认领（多张单据的 settledBy /
           openAmt·paid·status + 核销主表）得整份放回。放在 srcPrev 之后：现金回退已由
           updateRecordRaw(e.rec) 把流水金额写回旧值，这里只补回被裁掉的认领。 */
        if (e.trimFundBackup) { try { restoreFundClaimState(e.trimFundBackup); } catch (x) { softFail('撤销改小流水金额时恢复认领', x); } }
      }
    } else if (e.type === 'create') {
      /* v188：撤销新建要连冲销一起退 —— 收款单按 appliedFact 退回应收单；
         付款单（payable 里的付款凭证）把提到应付单上的 pay 链接摘掉 */
      if (e.mod === 'collect' && e.appliedFact && e.appliedFact.length) {
        try { revertSettlement(Object.assign({}, e.rec, { applied: e.appliedFact })); } catch (x) { softFail('撤销新建收款单时退回冲销', x); }
      }
      if (e.mod === 'payable' && e.appliedFact && e.appliedFact.length) {
        try { revertAppliedPay(e.rec.id, e.appliedFact); } catch (x) { softFail('撤销新建付款单时退回冲销', x); }
      }
      db.records[e.mod] = (db.records[e.mod] || []).filter(function (r) { return r.id !== e.rec.id; });
      if (e.mod === 'income' || e.mod === 'expense') removeActualFlow(e.mod, e.rec.id);
      /* v277：撤销新建收款单时，把自动生成的资金流水一并摘掉，避免留下指向已删单据的孤儿流水 */
      if (e.mod === 'collect' && typeof removeCollectFlow === 'function') {
        try { removeCollectFlow(e.rec.id); } catch (x) { softFail('撤销新建收款单时摘除资金流水', x); }
      }
    } else if (e.type === 'netting') {
      /* v91：跨户对冲的撤销 —— 两边一起回退（unNetting 里做），这里只负责入口 */
      unNetting(e.id);
    } else if (e.type === 'contra') {
      /* 互抵回退：openAmt 加回去，settledBy 里那条互抵痕迹一并抹掉 ——
         只做一半会让 openAtMonth 再减一遍，余额看不出来。 */
      (e.rc || []).forEach(function (x) {
        (db.records.receivable || []).forEach(function (r) {
          if (r.id !== x.id) return;
          r.openAmt = round2((+r.openAmt || 0) + x.amt);
          r.settledBy = (r.settledBy || []).filter(function (z) { return String(z.contra || '').indexOf('contra-') !== 0; });
          if (r.status === '已完成') r.status = '处理中';
        });
      });
      (e.py || []).forEach(function (x) {
        (db.records.payable || []).forEach(function (r) {
          if (r.id !== x.id) return;
          r.openAmt = round2((+r.openAmt || 0) + x.amt);
          r.settledBy = (r.settledBy || []).filter(function (z) { return String(z.contra || '').indexOf('contra-') !== 0; });
          if (r.status === '已完成') r.status = '处理中';
        });
      });
      rebuildMonths(); rebuildRecvPaySeries(); save(true);
    } else if (e.type === 'batchDelete') {
      db.records[e.mod] = (db.records[e.mod] || []).concat(e.recs);
      /* v188：批量删的冲销按 appliedFacts 重放；负核销行（delDocId ∈ 本批）摘掉 */
      (e.recs || []).forEach(function (r) {
        var ap = (e.appliedFacts && e.appliedFacts[r.id]) || (r.applied || []);
        if (e.mod === 'collect') {
          if (ap.length) { try { replaySettlement(r, ap); } catch (x) { softFail('撤销批量删收款单时恢复冲销', x); } }
        } else if (e.mod === 'payable') {
          if (ap.length) { try { restoreAppliedPay(r, ap); } catch (x) { softFail('撤销批量删付款单时恢复冲销', x); } }
        }
        rederiveOne(e.mod, r);
      });
      if ((e.mod === 'receivable' || e.mod === 'payable') && Array.isArray(db.settles)) {
        var _delIds188 = {};
        (e.recs || []).forEach(function (r) { _delIds188[String(r.id)] = 1; });
        db.settles = db.settles.filter(function (s) { return !s.delDocId || !_delIds188[String(s.delDocId)]; });
      }
      if (e.mod === 'income' || e.mod === 'expense') {
        var _bFld188 = e.mod === 'income' ? 'actualIn' : 'actualOut';
        (e.recs || []).forEach(function (r) {
          var _bTmp188 = Object.assign({}, r);
          if (e.actualPrevs && e.actualPrevs[r.id] !== undefined) { _bTmp188[_bFld188] = e.actualPrevs[r.id]; }
          syncActualFlow(e.mod, _bTmp188);
          if (typeof refreshActualOf === 'function') refreshActualOf(e.mod, r);
        });
      }
      if (e.mod === 'fund' && e.backups) (e.recs || []).forEach(function (r) {
        if (e.backups[r.id]) { try { restoreFundRefs(r, e.backups[r.id]); } catch (x) { softFail('撤销批量删流水时恢复认领', x); } }
      });
    } else if (e.type === 'batchCreate') {
      // 批量新增要连「副作用」一起退：收款冲掉的应收、开票回写的收入都得还回去，
      // 只删记录不撤冲销，应收余额会永久少一块。
      (e.recs || []).forEach(function (it) {
        var r = (db.records[it.mod] || []).filter(function (x) { return x.id === it.rec.id; })[0];
        if (!r) return;
        if (it.mod === 'collect') revertSettlement(r);
        if (it.mod === 'payable' && r.applied && r.applied.length) { try { revertAppliedPay(r.id, r.applied); } catch (x) { softFail('撤销批量新增付款单时退回冲销', x); } }
      });
      (e.recs || []).forEach(function (it) {
        if (it.mod === 'income' || it.mod === 'expense') removeActualFlow(it.mod, it.rec.id);
        db.records[it.mod] = (db.records[it.mod] || []).filter(function (r) { return r.id !== it.rec.id; });
      });
    } else if (e.type === 'monthlyRecon') {
      // 月度对账导入要连副作用一起退：回款冲掉的应收、付款冲掉的应付都得还回去
      if (e.pays && e.pays.length) revertPay(e.pays);
      (e.created || []).forEach(function (it) {
        var r = (db.records[it.mod] || []).filter(function (x) { return x.id === it.rec.id; })[0];
        if (r && it.mod === 'collect') revertSettlement(r);
      });
      (e.created || []).forEach(function (it) {
        db.records[it.mod] = (db.records[it.mod] || []).filter(function (x) { return x.id !== it.rec.id; });
      });
    } else if (e.type === 'pay') {
      revertPay(e.items, e.month);
      // v24：批量付款会同时记资金流出，撤销时一并删掉（只删本批次的 id）
      (e.funds || []).forEach(function (fid) {
        db.records.fund = (db.records.fund || []).filter(function (x) { return x.id !== fid; });
      });
    } else if (e.type === 'pnlLink') {
      var r0 = (db.records[e.mod] || []).filter(function (x) { return x.id === e.rec.id; })[0];
      if (r0) delete r0.linkedPnl;
      (e.created || []).forEach(function (c) {
        if (c.mod === 'fund') removeActualFlow(e.mod, e.rec.id);
        else db.records[c.mod] = (db.records[c.mod] || []).filter(function (x) { return x.id !== c.rec.id; });
      });
      updateRecordRaw(e.mod, e.rec.id, e.rec);
    } else if (e.type === 'docPnl') {
      /* v201：往来补损益 —— 只删补出来的那张收入/费用单，原应收/应付单一分不动 */
      db.records[e.mod] = (db.records[e.mod] || []).filter(function (x) { return x.id !== e.rec.id; });
    } else if (e.type === 'depreciation') {
      // 只删当月计提记录；累计折旧由剩余 source='depreciation' 记录的 dep 之和重算，母资产不回写。
      (e.created || []).forEach(function (c) {
        db.records[c.mod] = (db.records[c.mod] || []).filter(function (x) { return x.id !== c.rec.id; });
      });
    } else if (e.type === 'claimBatch') {
      revertClaimList(e.list);
    } else if (e.type === 'backfill') {
      /* v113：补流水整批撤回 —— 流水是这一批新建的，撤的时候要删掉；
         单据那侧只退「关系」（claims / settledBy / settles），余额一分不动
         （余额本来就没错，钱在导入时就记成已收/已付了）。 */
      (e.list || []).slice().reverse().forEach(function (c) {
        var br = recOf(c.mod, c.docId);
        if (br) {
          var bsb = Array.isArray(br.settledBy) ? br.settledBy : [];
          for (var bj = bsb.length - 1; bj >= 0; bj--) {
            if (bsb[bj].fund === c.fundId && Math.abs((+bsb[bj].amt || 0) - (+c.take || 0)) < 0.005) {
              var _hitBf = bsb[bj];
              bsb.splice(bj, 1);
              /* v183 Step1：补流水时兑掉的 adj 差额链接要还回去（否则撤销后未结额变成全额） */
              if (_hitBf && +_hitBf.adjSwap > 0.005) bsb.push({ adj: true, at: _hitBf.at, amt: round2(+_hitBf.adjSwap), note: '撤销补流水还原' });
              break;
            }
          }
          br.settledBy = bsb;
        }
        /* 核销主表留痕：金额取反 + undoOf，不物理删（与撤销认领同口径） */
        if (typeof settleAliveOf === 'function' && typeof settleAddRaw === 'function') {
          var alive = settleAliveOf().filter(function (x) {
            return String(x.flowId) === String(c.fundId) && String(x.docId) === String(c.docId) &&
              Math.abs((+x.amount || 0) - (+c.take || 0)) < 0.005;
          }).pop();
          if (alive) {
            settleAddRaw(db, {
              flowId: alive.flowId, kind: alive.kind, docType: alive.docType, docId: alive.docId,
              amount: -(+alive.amount || 0), bizParty: alive.bizParty, settleParty: alive.settleParty,
              date: new Date().toISOString().slice(0, 10), note: '撤销补流水 ' + alive.id, undoOf: alive.id
            });
          }
        }
      });
      (e.funds || []).forEach(function (fid) {
        db.records.fund = (db.records.fund || []).filter(function (x) { return x.id !== fid; });
      });
    } else if (e.type === 'claimIncome') {
      /* v102：认成了收入单 —— 流水退回成自由流水，收入单的实收减回去 */
      var icf = recOf('fund', e.fundId);
      var icr = recOf('income', e.docId);
      if (icr) {
        var isb = Array.isArray(icr.settledBy) ? icr.settledBy : [];
        for (var ik = isb.length - 1; ik >= 0; ik--) {
          if (String(isb[ik].fund) === String(e.fundId) && Math.abs((+isb[ik].amt || 0) - (+e.take || 0)) < 0.005) { isb.splice(ik, 1); break; }
        }
        icr.settledBy = isb;
      }
      if (icf) {
        icf.source = e.prevSource || ''; icf.sourceId = e.prevSourceId || null;
        /* v190：income 认领在 claims 里 —— 摘链接后先重建 claims，实收派生才会回落 */
        if (typeof refreshClaimsOf === 'function') refreshClaimsOf(icf);
      }
      if (icr) {
        /* v187：流水的 source/sourceId 已退回 → 实收由派生自己回落 */
        if (typeof refreshActualOf === 'function') { try { refreshActualOf('income', icr); } catch (x) { } }
        if (!(icr.actualIn > 0.005)) icr.actualLocked = '';
      }
    } else if (e.type === 'unclaim' && e.mod === 'income') {
      /* v190：收入单的撤销认领 —— 收入单没有 openAmt/paid/status 可退，只挂回链接 */
      var uicr = recOf('income', e.docId);
      var uicf = recOf('fund', e.fundId);
      if (uicr) {
        if (!Array.isArray(uicr.settledBy)) uicr.settledBy = [];
        uicr.settledBy.push({ fund: e.fundId, at: e.at || new Date().toISOString().slice(0, 7), amt: e.take, date: (uicf && uicf.date) || '' });
        uicr.actualLocked = e.lock0 != null ? e.lock0 : uicr.actualLocked;
      }
      if (uicf) {
        uicf.source = e.prevSource || 'income';
        uicf.sourceId = e.prevSourceId !== undefined ? e.prevSourceId : e.docId;
        if (typeof refreshClaimsOf === 'function') refreshClaimsOf(uicf);
      }
      if (uicr && typeof refreshActualOf === 'function') { try { refreshActualOf('income', uicr); } catch (x2) { } }
    } else if (e.type === 'claim' || e.type === 'unclaim') {
      // v45：认领是「流水 + 单据」两边一起动的，撤销要两边一起退/一起补
      /* v185：claims 由链接派生（save→dropIndex 重建）；撤销只退单据侧链接 */
      var ur = recOf(e.mod, e.docId);
      if (ur) {
        var usb = Array.isArray(ur.settledBy) ? ur.settledBy : [];
        if (e.type === 'claim') {
          for (var ui = usb.length - 1; ui >= 0; ui--) {
            if (usb[ui].fund === e.fundId && Math.abs((+usb[ui].amt || 0) - e.take) < 0.005) { usb.splice(ui, 1); break; }
          }
          ur.openAmt = round2((ur.openAmt == null ? 0 : +ur.openAmt || 0) + e.take);
          if (e.status0 != null) ur.status = e.status0;
          else if (ur.openAmt > 0.005 && ur.status === '已完成') ur.status = '处理中';
        } else {
          /* v189：按原链接月份还原（e.at 是 unclaim 时记下的事实）；老数据无 e.at 才退回当月 */
          usb.push({ fund: e.fundId, at: e.at || new Date().toISOString().slice(0, 7), amt: e.take });
          ur.openAmt = round2(Math.max(0, (ur.openAmt == null ? 0 : +ur.openAmt || 0) - e.take));
          /* v193：先还 status0（撤销认领时记下的原状态）—— 已作废的单据 openAmt 也是 0，
             以前「openAmt<=0 → 已完成」会把它复活成在册单（seed 357470284 第 135 步：+30000 负债） */
          if (e.status0 != null) ur.status = e.status0;
          else if (ur.openAmt <= 0.005) { ur.openAmt = 0; if (ur.status !== '已作废') ur.status = '已完成'; }
        }
        ur.settledBy = usb;
        if (e.mod === 'payable') {
          /* v107：paid 不再是「加减 take」的简单算术 —— 手填的已付与流水认领要分开取大者。
             撤销时优先回到认领前记下的 paid0，再按「手填 vs 在册流水」取大者、封顶单据金额。 */
          if (e.paid0 != null) {
            var ss0 = 0;
            (ur.settledBy || []).forEach(function (x) { if (x.fund) ss0 += (+x.amt || 0); });
            ur.paid = round2(Math.min(+ur.amount || 0, Math.max(+e.paid0 || 0, ss0)));
          } else {
            ur.paid = e.type === 'claim'
              ? round2(Math.max(0, (+ur.paid || 0) - e.take))
              : round2((+ur.paid || 0) + e.take);
          }
        }
      }
      /* v189：核销主表 db.settles 要跟着镜子（链接）同向走 ——
         「这一对流水-单据」主表在册（alive）金额 = 认领链接应抹去的金额。
         撤销认领（摘链接）→ 要冲掉在册行；撤销「撤销认领」（补回链接）→ 要补回一条在册行。
         不补的话勾稽第 27 项「主表 ↔ 流水认领额」立刻报差（模拟体检 seed 42 抓到的就是这一条）。
         注意 settleAlive 的规则：带 undoOf 的行本身不计入，且会把被它 undoOf 的原行判死，
         所以「冲掉」= 新增 undoOf 行；「补回」= 新增普通在册行（不能挂 undoOf）。 */
      if (typeof settleAliveOf === 'function' && typeof settleAddRaw === 'function') {
        var aliveNow = settleAliveOf().filter(function (x) {
          return String(x.flowId) === String(e.fundId) && String(x.docId) === String(e.docId);
        });
        var alSum = round2(aliveNow.reduce(function (a, x) { return a + (+x.amount || 0); }, 0));
        var wantLinkS = e.type === 'claim' ? 0 : round2(+e.take || 0);
        var dltS = round2(wantLinkS - alSum);
        if (Math.abs(dltS) > 0.005) {
          var hitS = null;
          aliveNow.forEach(function (x) { if (Math.abs((+x.amount || 0) - (-dltS)) < 0.005) hitS = x; });
          if (hitS) {
            settleAddRaw(db, {
              flowId: hitS.flowId, kind: hitS.kind, docType: hitS.docType, docId: hitS.docId,
              amount: -(+hitS.amount || 0), bizParty: hitS.bizParty, settleParty: hitS.settleParty,
              date: new Date().toISOString().slice(0, 10),
              note: (e.type === 'claim' ? '撤销认领 ' : '撤销「撤销认领」 ') + hitS.id,
              undoOf: hitS.id
            });
          } else {
            var refS = aliveNow[0] || (typeof settlesOf === 'function' ? (settlesOf(db) || []).filter(function (x) {
              return String(x.flowId) === String(e.fundId) && String(x.docId) === String(e.docId);
            })[0] : null);
            settleAddRaw(db, {
              flowId: e.fundId, kind: 'normal', docType: e.mod === 'payable' ? 'pay' : 'recv', docId: e.docId,
              amount: dltS, bizParty: (refS && refS.bizParty) || '', settleParty: (refS && refS.settleParty) || '',
              date: new Date().toISOString().slice(0, 10),
              note: (e.type === 'claim' ? '撤销认领（补差） ' : '撤销「撤销认领」（补差） ') + e.fundId
            });
          }
        }
      }
    } else if (e.type === 'settle') {
      /* v100：一次核销可能冲了好几张单，撤销要整批一起退（一次点击就回到核销前） */
      var sf = recOf('fund', e.flowId);
      (e.items || []).forEach(function (it) {
        var sr = recOf(e.mod, it.docId);
        if (sr) {
          var ssb = Array.isArray(sr.settledBy) ? sr.settledBy : [];
          for (var sj = ssb.length - 1; sj >= 0; sj--) {
            if (String(ssb[sj].fund || '') === String(e.flowId) && Math.abs((+ssb[sj].amt || 0) - it.take) < 0.005) { ssb.splice(sj, 1); break; }
          }
          sr.settledBy = ssb;
          sr.openAmt = round2((sr.openAmt == null ? 0 : +sr.openAmt || 0) + it.take);
          if (it.status0 != null) sr.status = it.status0;
          else if (sr.openAmt > 0.005 && sr.status === '已完成') sr.status = '处理中';
          if (e.mod === 'payable') sr.paid = round2(Math.max(0, (+sr.paid || 0) - it.take));
        }
        if (typeof settleAddRaw === 'function') {
          var aliveS = settleAliveOf().filter(function (x) { return String(x.id) === String(it.settleId || ''); })[0];
          if (aliveS) {
            settleAddRaw(db, {
              flowId: aliveS.flowId, kind: aliveS.kind, docType: aliveS.docType, docId: aliveS.docId,
              amount: -(+aliveS.amount || 0), bizParty: aliveS.bizParty, settleParty: aliveS.settleParty,
              date: new Date().toISOString().slice(0, 10), note: '撤销核销 ' + aliveS.id, undoOf: aliveS.id
            });
          }
        }
      });
    } else if (e.type === 'unsettle') {
      /* 撤销「撤销」：把冲回记录再冲一次，等于恢复 */
      var back = (db.settles || []).filter(function (x) { return String(x.id) === String(e.backId); })[0];
      if (back) {
        settleAddRaw(db, {
          flowId: back.flowId, kind: back.kind, docType: back.docType, docId: back.docId,
          amount: -(+back.amount || 0), bizParty: back.bizParty, settleParty: back.settleParty,
          date: new Date().toISOString().slice(0, 10), note: '撤销冲回 ' + back.id, undoOf: back.id
        });
      }
    } else if (e.type === 'purgeYear') {
      // v28：把清理掉的那一年按模块原样放回（附件从未删除，撤销后立即可用）
      Object.keys(e.byMod || {}).forEach(function (k) {
        db.records[k] = (db.records[k] || []).concat(e.byMod[k]);
      });
    }
    persistUndo();
    rebuildMonths();
    /* v190：撤销「删/改/建收入单或收款单」后要重算该月回款分摊 —— 删单时 syncCollected 重算过，
       撤销只把记录塞回去（collected 还停在删前的值），勾稽 13 报差（seed 79195 第 149 步 undoDel）。 */
    var _cmU190 = {};
    if (e.mod === 'income' || e.mod === 'collect') {
      var _mkU190 = String((e.rec && e.rec.date) || '').slice(0, 7);
      if (_mkU190) _cmU190[_mkU190] = 1;
      if (_preUndoMk190) _cmU190[_preUndoMk190] = 1;
    }
    (e.recs || []).forEach(function (it) {
      if (it && (it.mod === 'income' || it.mod === 'collect')) {
        var _mk2190 = String((it.rec && it.rec.date) || '').slice(0, 7);
        if (_mk2190) _cmU190[_mk2190] = 1;
      }
    });
    Object.keys(_cmU190).forEach(function (m) { syncCollected(m); });
    /* v181（模拟体检四轮 seed 20316648 第 26 步）：撤销「改资金流水金额」只把记录改回去，
       没重建资金余额序列 —— balanceOf 还读着改过的数，现金流量表三段和当场对不上
       （净增加额 -10,000、三段和 -178,427.49、未分类 -168,427.49）。同理应收/应付/收款单
       的撤销也要重建往来余额序列。 */
    if (e.type === 'delete' || e.type === 'update' || e.type === 'create' || e.type === 'batchDelete') {
      if (e.mod === 'fund') rebaseCashSeries();
      if (e.mod === 'receivable' || e.mod === 'payable' || e.mod === 'collect') rebuildRecvPaySeries();
    }
    if (e.type === 'batchCreate') {
      (e.recs || []).forEach(function (it) { syncSeriesFor(it.mod); });
      rebuildRecvPaySeries();
      if ((e.recs || []).some(function (it) { return it.mod === 'fund'; })) rebaseCashSeries();
    }
    // v14：损益补齐会增删应收/应付或资金流水，折旧会改资产/利润；撤销后必须重算全部序列，
    // 否则 balanceOf() 仍读旧 series，界面显示的钱和记录对不上。
    if (e.type === 'pnlLink' || e.type === 'depreciation' || e.type === 'monthlyRecon' || e.type === 'purgeYear' ||
        e.type === 'claim' || e.type === 'unclaim' || e.type === 'claimBatch' || e.type === 'claimIncome') rebuildAllSeries();
    /* v192（防漂移）：撤销收尾统一重建一次纯派生量（余额序列）。分支里漏调也不会账错 ——
       这一轮四个 bug 有两个是「撤销分支没补重建」。这里只重建纯派生（序列/镜像，镜像在 save 的
       dropIndex 里），不动 collected（全量重算会把老账手填的回款归零，那个仍按涉及月份算）。 */
    try { rebuildAllSeries(); } catch (e1) { }
    save(true);
    return e;
  }
  function updateRecordRaw(k, id, rec) {
    var arr = db.records[k] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { arr[i] = rec; return; }
  }

  /* ---------- 自动冲销（收款 → 应收） ----------
     收款记录一落地，就按「同客户优先、日期最早优先」把金额逐笔冲减应收明细的未收余额，
     把原来靠人脑记的「这笔钱冲的是哪笔应收」变成可追溯的冲销明细。 */
  function autoSettleOn() {
    return !db.settings || db.settings.autoSettle !== false;
  }
  function setAutoSettle(on) {
    if (!db.settings) db.settings = {};
    db.settings.autoSettle = !!on;
    save(true);
    return db.settings.autoSettle;
  }
  /* v79：跨户对冲的「同户优先」排序 —— cross 打开时不再把别家的单排除，
     但仍然把本往来单位的单排在前面先冲，冲完才轮到别家（A 付的其实是 B 的货款）。 */
  function poolSamePartyFirst(pool, party) {
    if (!party) return pool;
    var byDate = function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); };
    var mine = [], other = [];
    pool.forEach(function (r) { ((r.party === party || (r.supplier || '') === party) ? mine : other).push(r); });
    // 组内仍按日期升序 —— 否则后面的统一 sort 会把「同户优先」这层打散
    return mine.sort(byDate).concat(other.sort(byDate));
  }
  function openReceivablePool(party, cross) {
    var pool = (db.records.receivable || []).filter(function (r) {
      return (+r.openAmt || 0) > 0.005 && r.status !== '已作废';
    });
    // 默认只冲同一往来单位的未收余额：A 客户的钱不能拿去冲 B 客户的应收，
    // 多出来的部分按「预收/挂账」留着（settlePreview 的 leftover 会如实报出来）。
    // v79：cross=true 时才放宽 —— 同户优先，冲完仍有余款再按日期冲别家的单，
    // 用于「A 付的其实是 B 的货款」这类实际发生。
    if (party && !cross) pool = pool.filter(function (r) { return r.party === party; });
    if (cross) return poolSamePartyFirst(pool, party);
    return pool.sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
  }
  /* 已冲金额的统一算法。amount 理论上不会是负数（界面只传正数），但它是公开 API，
     传进来一个负数时 total 不能跟着变成负的 —— 否则界面会显示「已冲 -50 元」。
     v95：以前 5 处各自写 `(+amount||0) - left`，一起收敛到这里。 */
  function appliedTotalOf(amount, left) { return round2(Math.max(0, +amount || 0) - left); }
  // dryRun=true 只算出「能冲多少」，不动数据（给表单做实时预览）
  function applySettlement(amount, party, dryRun) {
    var left = Math.max(0, round2(+amount || 0));
    var applied = [];
    openReceivablePool(party).forEach(function (r) {
      if (left <= 0.005) return;
      var open = +r.openAmt || 0;
      var take = round2(Math.min(open, left));
      if (take <= 0) return;
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: r.party });
      left = round2(left - take);
      if (!dryRun) {
        /* v183 Step1：冲销链接照记（没有它 openAmt 不被派生认） */
        r.settledBy = (r.settledBy || []).concat([{ adj: true, at: String(r.settleAt || r.date || '').slice(0, 7), amt: take }]);
        r.openAmt = round2(open - take);
        if (r.openAmt <= 0.005) {
          r.openAmt = 0;
          if (r.status !== '已作废') r.status = '已完成';
        }
      }
    });
    return { applied: applied, total: appliedTotalOf(amount, left), leftover: round2(left) };
  }
  // 反冲：把某条收款记录之前冲掉的金额加回对应应收
  function revertSettlement(rec) {
    if (!rec || !rec.applied || !rec.applied.length) return 0;
    var back = 0;
    rec.applied.forEach(function (a) {
      var t = (db.records.receivable || []).filter(function (r) { return r.id === a.id; })[0];
      if (!t) return;
      t.openAmt = round2((+t.openAmt || 0) + a.amt);
      if (t.openAmt > 0.005 && t.status === '已完成') t.status = '处理中';
      // 把这条收款在应收单上留下的冲销痕迹一起摘掉，否则勾稽第 15 项会对不上
      var hit = false;
      t.settledBy = (t.settledBy || []).filter(function (x) {
        if (hit || x.adj || +x.amt !== +a.amt) return true;
        /* v192：有 lid 按身份摘；老数据没 lid 退回原来的「collect 单号 / 月份」匹配 */
        if (a.lid && x.lid === a.lid) { hit = true; return false; }
        if (!a.lid && (x.collect === rec.id || (!x.collect && x.at === String(rec.date || '').slice(0, 7)))) { hit = true; return false; }
        return true;
      });
      back += a.amt;
    });
    refreshAppliedOf('collect', rec);
    return round2(back);
  }
  /* v181：把收款单记在应收上的冲销按备份原样打回去 —— 撤销「改收款单金额/日期」用。
     revertSettlement 只负责「退」，退回后应收停在改后状态；撤销要的是改前，所以按
     before.applied 逐笔把 openAmt 再减回去、settledBy 再补上（模拟体检 seed 54321 第 76 步）。 */
  /* v181：改小单据金额时 trimDocClaims 会把多出来的核销退回（流水 claims / 单据 settledBy /
     核销主表 / 收款单 applied 四处一起改）。撤销「改金额」只还原单据本身，这四处回不去 ——
     所以改之前先拍一份相关状态的快照，撤销时整份放回。 */
  function snapDocSettleState(kind, rec) {
    /* v186：collect.applied 也是派生的 —— 恢复了 settledBy 链接，收款单的 applied 自己就回来了，
       不用再拍 collects 快照（v185 已删 claims 快照） */
    var bk = { kind: kind, id: rec.id, settledBy: JSON.parse(JSON.stringify(rec.settledBy || [])), settles: [] };
    if (typeof settlesOf === 'function') {
      bk.settles = JSON.parse(JSON.stringify(settlesOf().filter(function (s) { return String(s.docId) === String(rec.id); })));
    }
    return bk;
  }
  function restoreDocSettleState(bk) {
    if (!bk) return;
    var d = recOf(bk.kind, bk.id);
    if (d) d.settledBy = JSON.parse(JSON.stringify(bk.settledBy || []));
    if (bk.settles && typeof settlesOf === 'function') {
      var all = settlesOf();
      var keep = all.filter(function (s) { return String(s.docId) !== String(bk.id); });
      all.length = 0;
      Array.prototype.push.apply(all, keep);
      Array.prototype.push.apply(all, JSON.parse(JSON.stringify(bk.settles)));
    }
  }
  /* v274：改小流水金额时 trimFundClaims 会动到「挂在这笔流水上的多张单据」（settledBy 链接、
     openAmt/paid/status、核销主表）。撤销「改流水金额」只还原流水本身，这些回不去 ——
     改之前先拍一份相关状态的整份快照，撤销时原样放回（对称于 snapDocSettleState）。 */
  function snapFundClaimState(f) {
    if (!f) return null;
    var d = (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return null;
    var bk = { flowId: f.id, docs: [], settles: [] };
    ['receivable', 'payable', 'income'].forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        if (!r || !Array.isArray(r.settledBy)) return;
        var hit = r.settledBy.some(function (x) { return x && String(x.fund || '') === String(f.id); });
        if (!hit) return;
        bk.docs.push({ kind: k, id: r.id, settledBy: JSON.parse(JSON.stringify(r.settledBy)),
          paid: r.paid, status: r.status });
      });
    });
    if (typeof settlesOf === 'function') {
      bk.settles = JSON.parse(JSON.stringify(settlesOf().filter(function (s) { return String(s.flowId) === String(f.id); })));
    }
    return bk;
  }
  function restoreFundClaimState(bk) {
    if (!bk) return;
    (bk.docs || []).forEach(function (s) {
      var r = recOf(s.kind, s.id);
      if (!r) return;
      r.settledBy = JSON.parse(JSON.stringify(s.settledBy || []));
      if (s.paid !== undefined) r.paid = s.paid;
      if (s.status !== undefined) r.status = s.status;
    });
    if (bk.settles && typeof settlesOf === 'function') {
      var all = settlesOf();
      var keep = all.filter(function (s) { return String(s.flowId) !== String(bk.flowId); });
      all.length = 0;
      Array.prototype.push.apply(all, keep);
      Array.prototype.push.apply(all, JSON.parse(JSON.stringify(bk.settles)));
    }
    /* 镜像（openAmt / claims）由链接派生，不手写 */
    if (typeof refreshOpenAmts === 'function') { try { refreshOpenAmts(); } catch (e) { } }
    var f = recOf('fund', bk.flowId);
    if (f && typeof refreshClaimsOf === 'function') refreshClaimsOf(f);
  }
  function replaySettlement(rec, applied) {
    if (!rec || !applied || !applied.length) return 0;
    var took = 0;
    applied.forEach(function (a) {
      var t = (db.records.receivable || []).filter(function (r) { return r.id === a.id; })[0];
      if (!t) return;
      t.openAmt = round2(Math.max(0, (+t.openAmt || 0) - a.amt));
      if (t.openAmt <= 0.005) { t.openAmt = 0; if (t.status !== '已作废') t.status = '已完成'; }
      t.settledBy = t.settledBy || [];
      t.settledBy.push({ lid: a.lid || newLid(), collect: rec.id, at: a.at || String(rec.date || '').slice(0, 7), amt: a.amt });
      took += a.amt;
    });
    refreshAppliedOf('collect', rec);
    return round2(took);
  }
  /* ---------- v188：付款单（payable 里的付款凭证）的冲销按事实摘/挂 ----------
     付款单冲应付时在应付单 settledBy 里留 {pay: 付款单id, at, amt}，paid 追加 take。
     撤销新建/删除付款单要把这些链接按单摘掉（结算暂时不重排），撤销删除再挂回来。 */
  function revertAppliedPay(recId, applied) {
    (applied || []).forEach(function (a) {
      var t = recOf('payable', a.id);
      if (!t) return;
      var hit = false;
      t.settledBy = (t.settledBy || []).filter(function (x) {
        if (hit || x.adj || x.fund || x.seed || x.contra || x.netting) return true;
        if (+x.amt !== +a.amt) return true;
        if (x.pay != null && String(x.pay) === String(recId)) { hit = true; return false; }
        return true;
      });
      if (!hit) return;
      t.paid = round2(Math.max(0, (+t.paid || 0) - (+a.amt || 0)));
      t.openAmt = round2(Math.max(0, (+t.amount || 0) - settledLinksOf(t)));
      if (t.openAmt > 0.005 && t.status === '已完成') t.status = '处理中';
    });
  }
  function restoreAppliedPay(rec, applied) {
    var rid = rec && rec.id;
    var at0 = String((rec && rec.date) || '').slice(0, 7);
    (applied || []).forEach(function (a) {
      var t = recOf('payable', a.id);
      if (!t) return;
      t.settledBy = t.settledBy || [];
      /* v194：按链接原结算月 at 挂回（付款单日期后来被改过时，at ≠ 付款单日期月） */
      t.settledBy.push({ lid: a.lid || newLid(), pay: rid, at: a.at || at0, amt: +a.amt || 0 });
      t.paid = round2((+t.paid || 0) + (+a.amt || 0));
      t.openAmt = round2(Math.max(0, (+t.amount || 0) - settledLinksOf(t)));
      if (t.openAmt <= 0.005) { t.openAmt = 0; if (t.status !== '已作废') t.status = '已完成'; }
    });
  }
  /* ---------- v88：税点另收 / 另付（指南 5.3） ----------
     场景：货款 11300（含税），客户把税钱也一起打过来，实际到账 12600。
     这 1300 不是还货款，是「另外收的税」—— 冲进应收会把欠款冲多，
     冲不完的还会变成预收，账上就多出一笔莫名其妙的预收。
     所以算「拿去冲单的钱」时先把税点摘出来，除非明确勾了「并入货款」。 */
  function settleBaseOf(rec, amtKey) {
    if (!rec) return 0;
    var amt = +(rec[amtKey] != null && rec[amtKey] !== '' ? rec[amtKey] : rec.amount) || 0;
    var tax = round2(Math.abs(+rec.taxExtra || 0));
    if (tax <= 0.005) return round2(amt);
    // 只有明确选了「并入货款」才不摘；空值按指南默认「不冲货款」处理
    if (rec.taxExtraNotOffset && String(rec.taxExtraNotOffset).indexOf('并入') === 0) return round2(amt);
    return round2(Math.max(0, amt - tax));
  }

  /* 税费台账 —— 指南 5.3 那个表：另外收 − 另外付 − 上缴 = 手上压着。
     正数 = 收进来还没交上；负数 = 自己先垫了。 */
  function taxLedger(month) {
    var m = String(month || latestMonth()).slice(0, 7);
    var recv = 0, paid = 0, remit = 0;
    var recvList = [], paidList = [], remitList = [];
    function inRange(d) {
      var mk = String(d || '').slice(0, 7);
      return !!mk && mk <= m;
    }
    (db.records.collect || []).forEach(function (r) {
      if (!live(r) || !inRange(r.date)) return;
      var t = round2(Math.abs(+r.taxExtra || 0));
      if (t <= 0.005) return;
      recv += t;
      recvList.push({ id: r.id, date: String(r.date || '').slice(0, 10), party: partyOf(r) || '', amount: t, title: r.title || '' });
    });
    (db.records.payable || []).forEach(function (r) {
      if (!live(r) || !inRange(r.date)) return;
      var t = round2(Math.abs(+r.taxExtra || 0));
      if (t <= 0.005) return;
      paid += t;
      paidList.push({ id: r.id, date: String(r.date || '').slice(0, 10), party: partyOf(r) || '', amount: t, title: r.title || '' });
    });
    (db.records.tax || []).forEach(function (r) {
      if (!live(r) || String(r.isRemit || '') !== '上缴' || !inRange(r.date)) return;
      var t = round2(Math.abs(+r.taxAmt != null ? +r.taxAmt : +r.amount || 0));
      if (t <= 0.005) return;
      remit += t;
      remitList.push({ id: r.id, date: String(r.date || '').slice(0, 10), party: partyOf(r) || '', amount: t, title: r.title || '' });
    });
    recv = round2(recv); paid = round2(paid); remit = round2(remit);
    var holding = round2(recv - paid - remit);
    return {
      month: m, received: recv, paid: paid, remitted: remit, holding: holding,
      recvList: recvList, paidList: paidList, remitList: remitList,
      hasData: recvList.length + paidList.length + remitList.length > 0
    };
  }

  /* ---------- v88 P0-2：收钱别记成新开单（指南 4.2.1） ----------
     小白最常见的错：客户还钱，他去「新增应收」里记一笔。
     结果欠款不减反增（7000 → 12000），而且当时看不出来，月底对账才发现。
     这里在保存「新增应收/收入」前探一下：同客户 + 金额等于某张未结单（或差在抹零额度内）。
     只是提醒，不是拦截 —— 判断权还在人手上。 */
  function newReceiptGuard(k, data) {
    if (k !== 'receivable' && k !== 'income') return null;
    var party = String((data && (data.customer || data.party)) || '').trim();
    if (!party) return null;
    var amt = Math.abs(+(data && data.amount) || 0);
    if (amt <= 0.005) return null;
    var hit = [], openSum = 0;
    (db.records.receivable || []).forEach(function (r) {
      if (!live(r)) return;
      if (String(partyOf(r) || '').trim() !== party) return;
      var open = round2(r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (open <= 0.005) return;
      openSum += open;
      // 同额，或差在抹零额度内（500 元）—— 这两种八成就是回款
      if (Math.abs(amt - open) <= 500.005) {
        hit.push({ id: r.id, title: r.title || '', date: String(r.date || '').slice(0, 10), open: open, diff: round2(amt - open) });
      }
    });
    if (!hit.length) return null;
    // 最近的那张排前面
    hit.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    return { party: party, amount: round2(amt), hits: hit, openSum: round2(openSum) };
  }

  function settlePreview(amount, party, month) { return settleInMonth(amount, month || '', party, true); }
  // 本月优先：本月有未收余额时先冲本月，避免「在 8 月付钱却去冲 2025 年的老账」
  function receivablePoolOf(month, party, cross) {
    var pool = openReceivablePool(party, cross);
    if (!month) return pool;
    var cur = pool.filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
    var rest = pool.filter(function (r) { return String(r.date || '').slice(0, 7) !== month; });
    return cur.concat(rest);
  }
  function settleInMonth(amount, month, party, dryRun, cross) {
    /* v276：month 也可能是「2026-03-10」这种完整日期（doPay/doPayMany 的付款日）。
       settledBy[].at 直接存它、后面 seriesOf/openAtMonth 又用「cm <= YYYY-MM 月键」做字符串比较，
       '2026-03-10' > '2026-03' → 冲销永远扣不进当月余额：付完 5000、单式应付还显示 5000，
       凭证核对 4 项假差异。这里统一归到 YYYY-MM，与 balanceOf / noteAgent 口径一致。 */
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    var left = Math.max(0, round2(+amount || 0));
    var applied = [];
    receivablePoolOf(month, party, cross).forEach(function (r) {
      if (left <= 0.005) return;
      var open = +r.openAmt || 0;
      var take = round2(Math.min(open, left));
      if (take <= 0) return;
      var lidC = newLid();
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: r.party, lid: lidC });
      left = round2(left - take);
      if (!dryRun) {
        r.openAmt = round2(open - take);
        if (r.openAmt <= 0.005) { r.openAmt = 0; if (r.status !== '已作废') r.status = '已完成'; }
        // 两边都要留痕：收款单记 applied，应收单记 settledBy，勾稽第 15 项靠它对平
        r.settledBy = r.settledBy || [];
        r.settledBy.push({ lid: lidC, collect: currentCollectId || null, at: month || String(r.date || '').slice(0, 7), amt: take });
        noteAgent(r, take, party, currentCollectId, true, month);
      }
    });
    /* 余额序列读的是 mIdxCache 里的快照：这里改了 openAmt 不重建，
       balanceOf 就还停在旧值（实测冲完 12000 余额纹丝不动）。 */
    if (!dryRun) rebuildRecvPaySeries();
    return { applied: applied, total: appliedTotalOf(amount, left), leftover: round2(left) };
  }
  function payablePoolOf(month, party, cross) {
    var pool = openPayablePool(party, cross);
    if (!month) return pool;
    var cur = pool.filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
    var rest = pool.filter(function (r) { return String(r.date || '').slice(0, 7) !== month; });
    return cur.concat(rest);
  }
  function payInMonth(amount, month, party, dryRun, cross) {
    /* v276：同 settleInMonth —— month 若是完整日期，settledBy[].at 存成 '2026-03-10'，
       余额序列的「cm <= 月键」字符串比较把它判到当月之后，冲销不进余额。 */
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    var left = Math.max(0, round2(+amount || 0));
    var applied = [];
    payablePoolOf(month, party, cross).forEach(function (r) {
      if (left <= 0.005) return;
      var open = +r.openAmt || 0;
      var take = round2(Math.min(open, left));
      if (take <= 0) return;
      var lidP = newLid();
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: r.supplier || r.party, lid: lidP });
      left = round2(left - take);
      if (!dryRun) {
        r.openAmt = round2(open - take);
        r.paid = round2((+r.paid || 0) + take);
        if (r.openAmt <= 0.005) { r.openAmt = 0; if (r.status !== '已作废') r.status = '已完成'; }
        r.settledBy = r.settledBy || [];
        r.settledBy.push({ lid: lidP, pay: currentPayId || null, at: month || String(r.date || '').slice(0, 7), amt: take });
        noteAgent(r, take, party, currentPayId, false, month);
      }
    });
    if (!dryRun) rebuildRecvPaySeries();
    return { applied: applied, total: appliedTotalOf(amount, left), leftover: round2(left) };
  }
  /* v79：把「差额」一次冲平。整户余额被一笔款结清时，抹零/取整/现金折扣留下的
     小尾巴不该永远挂在单上。flat 只在差额占比不超过 diffCap（默认 5%）时才动手，
     超了就如实拒掉并把余款留着 —— 不能拿「冲平」当借口把大额差异洗掉。 */
  function settleFlat(kind, amount, month, party, opts) {
    var dryRun = opts && opts.dryRun;
    var isRecv = kind !== 'payable';
    var cross = !!(opts && opts.cross) || diffSettings().crossParty;
    var res = isRecv ? settleInMonth(amount, month, party, dryRun, cross) : payInMonth(amount, month, party, dryRun, cross);
    if (!(opts && opts.flat)) return res;
    if (diffSettings().policy === 'off') return res;
    var settled = res.total;
    var rest = 0, restDocs = [], restOrig = 0;
    var pool = isRecv ? openReceivablePool(party, cross) : openPayablePool(party, cross);
    var mk = String(month || '').slice(0, 7);
    pool.forEach(function (r) {
      var p = isRecv ? r.party : (r.supplier || r.party);
      if (party && p !== party) return;
      if (mk && String(r.date || '').slice(0, 7) > mk) return;
      var o = +r.openAmt || 0;
      if (o > 0.005) {
        rest = r2(rest + o);
        restOrig = r2(restOrig + (+r.amount || 0));
        restDocs.push({ id: r.id, open: o });
      }
    });
    if (!(rest > 0.005)) return res;
    var cap = diffSettings().cap;
    /* 上限的基准是「这些还没结清的单子原本开票多少」——
       用（本轮已冲 + 残留）当基准在分次冲销时会失真：
       先冲 12000 再调一次差额时本轮已冲是 0，残留就变成 100%，永远被拒。
       用单据原始金额做基准，第几次调都一样。 */
    var base = restOrig > 0 ? restOrig : r2(settled + rest);
    /* 绝对小额（≤ 500 元）一律当抹零：小生意的抹零就是几十上百块，
       而「差额占单据 6%」这种比例在几百块上完全没有意义。
       大额差异才需要按比例拦 —— 那才是会被洗掉的钱。 */
    var ABS_FLOOR = 500;
    if (base > 0 && rest / base > cap && rest > ABS_FLOOR) {
      res.flatRefused = { rest: rest, cap: cap, base: base, floor: ABS_FLOOR };
      return res;
    }
    if (dryRun) { res.flat = rest; res.flatDocs = restDocs.length; return res; }
    var booked = 0;
    restDocs.forEach(function (d) {
      var r = settleDiff(kind, d.id, d.open, 'out', '抹零/取整/现金折扣（整户结清）', month ? month + '-01' : '');
      if (r && r.ok) booked = r2(booked + r.diff);
    });
    res.flat = booked;
    res.flatDocs = restDocs.length;
    if (booked > 0 && !(opts && opts.noRebuild)) rebuildRecvPaySeries();
    return res;
  }

  /* ---------- 应收/应付余额：累计口径（v7） ----------
     余额 = 截至该月末「所有仍未结清的单据」之和，而不是「当月单据」之和。
     单条单据在某月的未结额 = 金额 − 截至该月末已收到的冲销额
     （冲销日期取 settledBy 里收款单的日期）。
     没有 settledBy 但 openAmt 已经变小（手工改过 / 外部导入）时，
     差额视为在单据所属月份即已结清，避免把历史差异堆到当前月。 */
  function openAtMonth(r, mk, idx) {
    var amt = +r.amount || 0;
    var open = (r.openAmt == null) ? amt : (+r.openAmt || 0);
    var settled = Math.max(0, amt - open);
    var byMonth = {};
    (r.settledBy || []).forEach(function (s) {
      var cm = s.at || (idx && s.collect ? idx[s.collect] : '') || String(r.date || '').slice(0, 7);
      var a = +s.amt || 0;
      if (a <= 0) return;
      byMonth[cm] = (byMonth[cm] || 0) + a;
      settled -= a;
    });
    // v249：核销按核销日所在月扣（与 writeOffSplit 记营业外支出的月份一致），
    //       以前落到 settleAt||date（开票月）→ 余额在开票月就少了、损益却记在核销月 → 勾稽不平。
    (r.writeOffLog || []).forEach(function (w) {
      var wm = String(w.date || '').slice(0, 7);
      var a = +w.amount || 0;
      if (!/^\d{4}-\d{2}$/.test(wm) || a <= 0) return;
      byMonth[wm] = (byMonth[wm] || 0) + a;
      settled -= a;
    });
    if (settled > 0.005) {
      // 对账导入（importArAp）会把「账实差额」的生效月份记在 settleAt 上，
      // 否则差额会被算回单据所属月，本月末余额纹丝不动，对账就白做了。
      var rm = String(r.settleAt || r.date || '').slice(0, 7);
      byMonth[rm] = (byMonth[rm] || 0) + settled;
    }
    var cut = 0;
    Object.keys(byMonth).forEach(function (cm) { if (cm && cm <= mk) cut += byMonth[cm]; });
    return Math.max(0, round2(amt - cut));
  }

    /* ---------- v183（派生收敛 Step 1）：openAmt = amount − 已冲销链接，只读派生 ----------
       链接 = settledBy[].amt（收款/付款/认领/互抵/对冲/adj 对齐）
            + writeOffLog[].amount + diffLog[dir==='out'].amount（dir==='in' 不动单据）。
       openAmt 只是这份派生的缓存：写点照旧写链接，dropIndex() 里 refreshOpenAmts() 统一回填。
       老账套在 migrate 时 normalizeOpenLinks() 把「openAmt 显示已冲、链接里没记」的差额
       补成一条 adj:true 链接（对账导入 / 期初挂账这类以外部数为准的通道）。 */
  function settledLinksOf(r) {
    if (!r) return 0;
    var s = 0, i;
    var sb = r.settledBy || [];
    for (i = 0; i < sb.length; i++) s += +((sb[i] && sb[i].amt) || 0);
    var wo = r.writeOffLog || [];
    for (i = 0; i < wo.length; i++) s += +((wo[i] && wo[i].amount) || 0);
    var df = r.diffLog || [];
    for (i = 0; i < df.length; i++) if (df[i] && df[i].dir === 'out') s += +((df[i].amount) || 0);
    return round2(s);
  }
  function openAmtOf(r) {
    if (!r || r.amount == null) return (r && r.openAmt) != null ? round2(+r.openAmt || 0) : 0;
    return round2(Math.max(0, (+r.amount || 0) - settledLinksOf(r)));
  }
  function refreshOpenAmts(d) {
    d = d || (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return 0;
    var n = 0;
    ['receivable', 'payable'].forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        if (!r || r.amount == null) return;
        var v = openAmtOf(r);
        if ((r.openAmt == null ? null : +r.openAmt) !== v) { r.openAmt = v; n++; }
      });
    });
    return n;
  }
  /* v184 Step 2（镜像收敛）：flow.claims 不是独立事实 —— 它由单据 settledBy[].fund 派生。
     每次索引失效（增删改/存盘）按链接重建。v190：income 认领也进 claims —— 收入单的
     settledBy 同样是「这笔钱认到哪张单」的链接，不进 claims 就漏算 flowClaims.left
     （同一笔流水能被认两次、部分认领后实收按整笔流水多计）。认领时间用链接上的 at/日期兜底。 */
  function refreshClaims(d) {
    d = d || (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records || !d.records.fund) return 0;
    var by = {};
    (d.records.fund || []).forEach(function (f) { if (f) by[f.id] = []; });
    ['receivable', 'payable', 'income'].forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        if (!r) return;
        (r.settledBy || []).forEach(function (x) {
          if (!x || !x.fund) return;
          var arr = by[x.fund];
          if (!arr) return;
          arr.push({ kind: k, id: r.id, amount: round2(+x.amt || 0), at: String(x.at || x.date || r.date || '').slice(0, 10) });
        });
      });
    });
    var n = 0;
    (d.records.fund || []).forEach(function (f) {
      if (!f) return;
      var arr = by[f.id] || [];
      if (!arr.length && f.claims === undefined) return;  // 老库流水保持原样，不塞空数组
      if (JSON.stringify(f.claims || []) !== JSON.stringify(arr)) n++;
      f.claims = arr;
      f.claimedAmt = round2(arr.reduce(function (a, c) { return a + (+c.amount || 0); }, 0));
    });
    return n;
  }
  /* v185：单笔流水就地重建 claims（同一操作里「先挂链接再读 claims」用；
     落盘 save → dropIndex 会全量重建，这里只是让中途读到的数不滞后）。 */
  function refreshClaimsOf(f) {
    if (!f) return 0;
    var d = (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return 0;
    var arr = [];
    ['receivable', 'payable', 'income'].forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        if (!r) return;
        (r.settledBy || []).forEach(function (x) {
          if (x && String(x.fund || '') === String(f.id)) arr.push({ kind: k, id: r.id, amount: round2(+x.amt || 0), at: String(x.at || x.date || r.date || '').slice(0, 10) });
        });
      });
    });
    if (!arr.length && f.claims === undefined) { f.claimedAmt = 0; return 0; }
    var changed = JSON.stringify(f.claims || []) !== JSON.stringify(arr);
    f.claims = arr;
    f.claimedAmt = round2(arr.reduce(function (a, c) { return a + (+c.amount || 0); }, 0));
    return changed ? 1 : 0;
  }
  /* v186 Step 2（镜像收敛）：collect.applied / settled 与付款单 payable.applied 也是镜像 ——
     收款单冲了哪几张单 = 应收单据 settledBy 里 collect===本单 id 的链接；
     付款单冲了哪几张应付 = 应付单据 settledBy 里 pay===本单 id 的链接。
     写入只剩 dropIndex 的全量重建（refreshAppliedMirrors）与单笔就地拉齐（refreshAppliedOf）。 */
  function appliedOf(kind, rec) {
    var out = { applied: [], total: 0 };
    if (!rec || rec.id == null) return out;
    var d = (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return out;
    var isCollect = kind !== 'payable';
    var key = isCollect ? 'collect' : 'pay';
    var docs = d.records[isCollect ? 'receivable' : 'payable'] || [];
    docs.forEach(function (r) {
      if (!r) return;
      (r.settledBy || []).forEach(function (x) {
        if (!x || x[key] == null || String(x[key]) !== String(rec.id)) return;
        out.applied.push({ id: r.id, amt: round2(+x.amt || 0), date: r.date, title: r.title,
          party: isCollect ? r.party : (r.supplier || r.party),
          /* v194：链接上的结算月 at 与 lid 是事实 —— 删单撤销时要用它把链接按原样挂回去，
             只拿 rec.date 的月份会让余额在「付款月 → 原结算月」之间差一截（seed 471881903） */
          at: x.at || String(r.date || '').slice(0, 7), lid: x.lid || null });
        out.total += +x.amt || 0;
      });
    });
    out.total = round2(out.total);
    return out;
  }
  function refreshAppliedOf(kind, rec) {
    if (!rec) return 0;
    var a = appliedOf(kind, rec);
    if (rec.applied === undefined && rec.settled === undefined && !a.applied.length) return 0;
    var changed = JSON.stringify(rec.applied || []) !== JSON.stringify(a.applied) || +rec.settled !== a.total;
    rec.applied = a.applied;
    rec.settled = a.total;
    return changed ? 1 : 0;
  }
  function refreshAppliedMirrors(d) {
    d = d || (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return 0;
    var n = 0;
    (d.records.collect || []).forEach(function (c) { try { n += refreshAppliedOf('collect', c); } catch (e) { } });
    (d.records.payable || []).forEach(function (p) { try { n += refreshAppliedOf('payable', p); } catch (e) { } });
    return n;
  }
  /* v187 Step 3（自动流水虚拟化）：实收 / 实付（actualIn / actualOut）由资金流水派生 ——
     事实是资金台账里那笔钱；收入/支出单上的「实际到账 / 实际付款」不再各记一份写死，
     而是按「挂在单上的流水」求和（与勾稽第 28 项同一口径）：
       收入单 actualIn  = Σ 活着且 source==='income' && sourceId===单.id 的流水.amount
       支出单 actualOut = Σ 活着且 source==='expense' && sourceId===单.id 的流水.amount
     改流水金额、删流水、作废、认领 / 撤销认领、单据改金额 —— 都不必再回头手改这个数
     （v179 的 srcPrev、v181 的「改流水金额不同步来源单」整类问题结构消失）。
     工具其余地方读 actualIn / actualOut 照旧（字段还在，只是由 dropIndex 全量回填）。 */
  /* 一次遍历把「挂在单上的流水」按单 id 汇总成两张表（income/expense），
     全量对拍 O(单+流水)；单笔刷新时再按需现算（或传已有表）。 */
  function actualSumMap(d) {
    d = d || (typeof db !== 'undefined' ? db : null);
    var out = { income: {}, expense: {} };
    if (!d || !d.records) return out;
    (d.records.fund || []).forEach(function (f) {
      if (!f || String(f.status || '') === '已作废') return;
      /* v190：income 单按 claims(kind=income) 的认领额计 —— 部分认领只算认领的那一截；
         身上一条 income 认领都没有、但 source=income 的流水是「实收登记自动生成的」，按整笔计 */
      var hasIncClaim = false;
      (Array.isArray(f.claims) ? f.claims : []).forEach(function (c) {
        if (!c || c.kind !== 'income') return;
        var cid = String(c.id || '');
        if (!cid) return;
        hasIncClaim = true;
        out.income[cid] = round2((out.income[cid] || 0) + Math.abs(+c.amount || 0));
      });
      if (hasIncClaim) return;
      if (f.source !== 'income' && f.source !== 'expense') return;
      var sid = String(f.sourceId || '');
      if (!sid) return;
      out[f.source][sid] = round2((out[f.source][sid] || 0) + Math.abs(+f.amount || 0));
    });
    return out;
  }
  function actualOf(kind, rec, map) {
    if (!rec) return 0;
    if (kind !== 'income' && kind !== 'expense') return 0;
    var d = (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return round2(+rec[kind === 'income' ? 'actualIn' : 'actualOut'] || 0);
    var m = map || actualSumMap(d);
    return round2(m[kind][String(rec.id || '')] || 0);
  }
  function refreshActualOf(kind, rec, map) {
    if (!rec || (kind !== 'income' && kind !== 'expense')) return 0;
    var fld = kind === 'income' ? 'actualIn' : 'actualOut';
    var v = actualOf(kind, rec, map);
    var had = rec[fld] != null;
    if (!had && !(v > 0.005)) return 0;
    var changed = +rec[fld] !== v;
    rec[fld] = v;
    return changed ? 1 : 0;
  }
  function refreshActualMirrors(d) {
    d = d || (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return 0;
    var map = actualSumMap(d);
    var n = 0;
    (d.records.income || []).forEach(function (r) { try { n += refreshActualOf('income', r, map); } catch (e) { } });
    (d.records.expense || []).forEach(function (r) { try { n += refreshActualOf('expense', r, map); } catch (e) { } });
    return n;
  }
  /* v192（防漂移）：派生一致性自检 —— 测试 / 体检用，不改真库。
     镜像字段（openAmt / claims / applied / settled / actualIn / actualOut / collected）
     必须等于「按链接重算」的结果。做法：克隆一份 db，在克隆上跑一遍与生产同一套派生函数，
     再逐字段与真库比对。返回差异数组（空 = 一致）。
     为什么要它：这一轮四个 bug 全是「撤销/改数后镜像没跟上」，以前只能等随机体检撞上才暴露；
     有了这个自检，任何写操作之后都能当场验「镜像 == 派生」，不用等对账。 */
  function derivedDiffs(opt) {
    opt = opt || {};
    var out = [];
    if (!db || !db.records) return out;
    var live = db;
    var clone = JSON.parse(JSON.stringify(db));
    try { refreshOpenAmts(clone); } catch (e) { softFail('派生差异比对：refreshOpenAmts', e); }
    try { refreshClaims(clone); } catch (e) { softFail('派生差异比对：refreshClaims', e); }
    try { refreshAppliedMirrors(clone); } catch (e) { softFail('派生差异比对：refreshAppliedMirrors', e); }
    try { refreshActualMirrors(clone); } catch (e) { softFail('派生差异比对：refreshActualMirrors', e); }
    if (opt.collected !== false) {
      var ms = {};
      ['income', 'collect'].forEach(function (k) {
        (clone.records[k] || []).forEach(function (r) { var mk = String(r.date || '').slice(0, 7); if (mk) ms[mk] = 1; });
      });
      Object.keys(ms).forEach(function (m) { try { allocateCollected(clone, m); } catch (e) { } });
    }
    var F = {
      receivable: ['openAmt'],
      payable: ['openAmt', 'applied', 'settled'],
      collect: ['applied', 'settled'],
      income: ['actualIn', 'collected'],
      expense: ['actualOut'],
      fund: ['claims']
    };
    Object.keys(F).forEach(function (k) {
      var a = live.records[k] || [], b = clone.records[k] || [];
      var bm = {};
      b.forEach(function (r) { bm[String(r.id)] = r; });
      a.forEach(function (x) {
        var y = bm[String(x.id)];
        if (!y) return;
        F[k].forEach(function (f) {
          var va = x[f], vb = y[f];
          if (f === 'openAmt' || f === 'actualIn' || f === 'actualOut' || f === 'collected' || f === 'settled') {
            if (Math.abs((+va || 0) - (+vb || 0)) > 0.005) out.push({ mod: k, id: x.id, field: f, got: va, want: vb });
          } else if (JSON.stringify(va == null ? [] : va) !== JSON.stringify(vb == null ? [] : vb)) {
            out.push({ mod: k, id: x.id, field: f, got: va, want: vb });
          }
        });
      });
    });
    return out;
  }
  function assertDerived(opt) {
    var d = derivedDiffs(opt);
    if (d.length) {
      var e = new Error('派生字段与链接不一致：' + d.length + ' 处，例如 ' + JSON.stringify(d[0]));
      e.diffs = d;
      throw e;
    }
    return true;
  }
  /* 把「目标未结额」落成链接：want 比链接算出来的更小 → 补一条 adj 链接；
     更大（链接记超）→ 调 trimDocClaims 退回多余部分。 */
  function forceOpenByLinks(r, wantOpen, atMonth, kind) {
    if (!r || r.amount == null) return 0;
    var amt = round2(+r.amount || 0);
    var want = round2(Math.max(0, Math.min(amt, +wantOpen || 0)));
    var cur = round2(amt - settledLinksOf(r));
    var gap = round2(cur - want);
    if (gap > 0.005) {
      r.settledBy = (r.settledBy || []).concat([{ adj: true, at: String(atMonth || r.settleAt || r.date || '').slice(0, 7), amt: gap }]);
    } else if (gap < -0.005) {
      if (typeof trimDocClaims === 'function') {
        try { trimDocClaims(kind || 'receivable', r, round2(Math.max(0, amt - want))); } catch (e) { }
      }
    }
    r.openAmt = openAmtOf(r);
    return r.openAmt;
  }
  /* 装载对齐：openAmt 是旧代码写的「已冲金额」结果，链接里没记差额的补 adj（幂等） */
  function normalizeOpenLinks(d) {
    d = d || (typeof db !== 'undefined' ? db : null);
    if (!d || !d.records) return 0;
    var added = 0;
    ['receivable', 'payable'].forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        if (!r || r.amount == null || r.openAmt == null) return;
        var stored = round2(+r.openAmt || 0);
        var derived = openAmtOf(r);
        var miss = round2(derived - stored);
        if (miss > 0.005) {
          r.settledBy = (r.settledBy || []).concat([{ adj: true, at: String(r.settleAt || r.date || '').slice(0, 7), amt: miss }]);
          added++;
        }
        r.openAmt = openAmtOf(r);
      });
    });
    return added;
  }

  function seriesMonthsOf(d) {
    var lo = null, hi = null;
    var cidx = {};
    (d.records.collect || []).forEach(function (c) { cidx[c.id] = String(c.date || '').slice(0, 7); });
    function see(m) {
      if (!/^\d{4}-\d{2}$/.test(String(m || ''))) return;
      if (!lo || m < lo) lo = m;
      if (!hi || m > hi) hi = m;
    }
    Object.keys(d.records || {}).forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        see(String(r.date || '').slice(0, 7));
        /* v193：收付/核销的「事件月」可能晚于任何一张单据的日期（比如数据只到 8 月，
           11 月才付款）。不把这些事件月算进来，序列就停在 8 月，balanceOf(12月) 会走
           「就近取最近有值月份」把 8 月的 60000 当成 12 月余额 —— 账龄按记录算却是 0。 */
        see(String(r.settleAt || '').slice(0, 7));
        (r.settledBy || []).forEach(function (x) {
          if (!x) return;
          see(x.at ? String(x.at).slice(0, 7) : (x.collect ? cidx[x.collect] : ''));
        });
        (r.writeOffLog || []).forEach(function (w) { see(String((w && w.date) || '').slice(0, 7)); });
      });
    });
    var bs = (d.meta && /^\d{4}-\d{2}$/.test(String(d.meta.bookStart || ''))) ? d.meta.bookStart : '';
    if (bs && (!lo || bs < lo)) lo = bs;
    var de = (d.meta && /^\d{4}-\d{2}$/.test(String(d.meta.dataEnd || ''))) ? d.meta.dataEnd : '';
    if (de && (!hi || de > hi)) hi = de;
    if (!lo) lo = MONTH_START || '2025-01';
    if (!hi || hi < lo) hi = lo;
    var a = monthAbs(lo), b = monthAbs(hi), out = [];
    if (!(b >= a)) return [lo];
    for (var i = a; i <= b && i - a < 600; i++) out.push(monthStr(i));
    return out;
  }

  // 现金制判断（不依赖全局 db，迁移/重算时也能用）
  function cashBasisOf(d) {
    var s = (d && d.settings) || {};
    if (s.basis === 'cash' || s.basis === 'accrual') return s.basis === 'cash';
    return s.mode === 'basic';
  }
  /* v94：把「每月 × 每张单」的二维扫描换成一次增量扫描。
     原来对每个月都要把所有应收/应付单重算一遍余额（20,000 条 × 24 个月 ≈ 48 万次 openAtMonth，
     实测 57ms）；单条录入还会连带整表重算，于是「连录 20 笔」卡到 400ms。

     新写法：每张单只在它自己出现的那一月「入场」，之后只有收付/核销发生时才动一次余额，
     逐月推进时维护一个滚动合计 —— 复杂度从 O(月×单) 降到 O(单 + 事件 + 月)。
     口径与 openAtMonth 逐条对齐（含 settleAt 残差、按 0 兜底、两位小数），
     unit 里用老实现做对照，逐月逐位比。 */
  function computeRecvPaySeriesSlow(d) {
    var months = seriesMonthsOf(d);
    var skipMemo = cashBasisOf(d);
    var idx = {};
    (d.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    function prep(arr) {
      return (arr || []).filter(function (r) { return r.status !== '已作废' && !(skipMemo && r.memo); })
        .map(function (r) { return { r: r, mk: String(r.date || '').slice(0, 7) }; })
        .filter(function (x) { return /^\d{4}-\d{2}$/.test(x.mk); })
        .sort(function (x, y) { return x.mk < y.mk ? -1 : x.mk > y.mk ? 1 : 0; });
    }
    var recs = prep(d.records.receivable), pays = prep(d.records.payable).filter(function (r) { return r.src !== 'cashImport'; });
    var recv = {}, pay = {};
    months.forEach(function (m) {
      var a = 0, b = 0;
      for (var i = 0; i < recs.length; i++) if (recs[i].mk <= m) a += openAtMonth(recs[i].r, m, idx);
      for (var j = 0; j < pays.length; j++) if (pays[j].mk <= m) b += openAtMonth(pays[j].r, m, idx);
      recv[m] = round2(a);
      pay[m] = round2(b);
    });
    return { recv: recv, pay: pay, months: months };
  }
  /* 把一张单压成「入场月 + 之后的扣减事件」，与 openAtMonth 的算法一一对应 */
  function openCurveOf(r, idx) {
    var amt = +r.amount || 0;
    var open = (r.openAmt == null) ? amt : (+r.openAmt || 0);
    var settled = Math.max(0, amt - open);
    var ev = {};
    (r.settledBy || []).forEach(function (s) {
      var cm = s.at || idx[s.collect] || String(r.date || '').slice(0, 7);
      var a = +s.amt || 0;
      if (a <= 0) return;
      ev[cm] = (ev[cm] || 0) + a;
      settled -= a;
    });
    /* v249：核销（writeOffLog）有自己发生的那一天，不能把「3 月核销」算回 1 月开票那张单的月份 ——
       以前核销额没进 ev，全部落进下面的残差、按 settleAt||date（开票月）扣，1 月应收被提前抹掉。 */
    (r.writeOffLog || []).forEach(function (w) {
      var wm = String(w.date || '').slice(0, 7);
      var a = +w.amount || 0;
      if (!/^\d{4}-\d{2}$/.test(wm) || a <= 0) return;
      ev[wm] = (ev[wm] || 0) + a;
      settled -= a;
    });
    if (settled > 0.005) {
      var rm = String(r.settleAt || r.date || '').slice(0, 7);
      ev[rm] = (ev[rm] || 0) + settled;
    }
    return { amount: amt, ev: ev };
  }
  function seriesOf(kind, d, months, skipMemo, idx) {
    /* v259：批量导入「冲减往来」生成的付款单（src=cashImport、paid>0、openAmt=0）是结算单，
       不是新欠款 —— 它的钱由配对的资金流水记、原应付由 pay 链接冲掉。它若留在余额序列里，
       自己那条 adj 又会再扣一次（实测：原应付 11300 被 pay 链接减到 0，付款单的 adj 再减 11300，
       应付余额变成 −11300，凭证核对 5 项假差异）。结算单不进往来余额序列。 */
    var list = (d.records[kind] || []).filter(function (r) { return r.status !== '已作废' && !(skipMemo && r.memo) && r.src !== 'cashImport'; });
    var enterAt = {}, evAt = {}, open = 0, out = {};
    function addAt(c, upto) {
      var st = { c: c, v: 0 };
      var sub = 0;
      Object.keys(c.ev).forEach(function (cm) {
        if (!cm) return;
        if (cm <= upto) { sub += c.ev[cm]; return; }
        (evAt[cm] || (evAt[cm] = [])).push({ st: st, amt: c.ev[cm] });
      });
      var v = round2(c.amount - sub);
      st.v = v < 0 ? 0 : v;
      open = round2(open + st.v);
    }
    list.forEach(function (r) {
      var mk = String(r.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mk)) return;
      var c = openCurveOf(r, idx);
      c.mk = mk;
      (enterAt[mk] || (enterAt[mk] = [])).push(c);
    });
    // 早于序列起点的单，先进场（它们的扣减事件一律按「已发生」计入）
    Object.keys(enterAt).forEach(function (mk) {
      if (mk < months[0]) enterAt[mk].forEach(function (c) { addAt(c, months[0]); });
    });
    months.forEach(function (m) {
      var ins = enterAt[m];
      if (ins) ins.forEach(function (c) { addAt(c, m); });
      var evs = evAt[m];
      if (evs) {
        // 先按记录归并，再一次扣完，避免同一张单当月有收付+核销时多减
        evs.forEach(function (e) {
          var d0 = Math.min(e.amt, e.st.v);
          if (d0 < 0) d0 = 0;
          e.st.v = round2(e.st.v - d0);
          open = round2(open - d0);
        });
      }
      out[m] = round2(open);
    });
    return out;
  }
  function computeRecvPaySeries(d) {
    var months = seriesMonthsOf(d);
    var skipMemo = cashBasisOf(d);   // 现金制：对账单台账(memo)不进资产负债表，否则资产虚增、权益被倒挤灌水
    var idx = {};
    (d.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var recv = seriesOf('receivable', d, months, skipMemo, idx);
    var pay = seriesOf('payable', d, months, skipMemo, idx);
    /* v166：只给「序列起点之前」的月份（往前回看那几个月）补 0 ——
       界面上要显示 0，不能是 undefined/NaN。
       注意不能给「数据结束之后」的月份补 0：balanceOf 遇到 s[月] != null 就直接返回，
       补了 0 会让空月余额从「承前」变成 0，勾稽立刻报假账（实测 4 个月份全红）。 */
    var _first = months && months[0] ? String(months[0]) : '';
    (typeof MONTHS !== 'undefined' ? MONTHS : []).forEach(function (m) {
      if (_first && m >= _first) return;
      if (recv[m] == null) recv[m] = 0;
      if (pay[m] == null) pay[m] = 0;
    });
    return { recv: recv, pay: pay, months: months };
  }

  /* v182（派生收敛 Step 0）：余额序列改成「读时派生 + 按 dataRev 缓存」。
     以前要靠 91 个调用点记得重建（漏一处就勾稽报差）；现在谁改完数据、dataRev 一变，
     下一次读 balanceOf 自动重算，调用点漏了也不会读到旧序列。
     rebuildRecvPaySeries / rebaseCashSeries 保留（兼容旧调用点），语义 = 失效 + 重算。 */
  var _serCache = null, _serRev = -1, _serDb = null;
  function derivedSeries() {
    // db.series 被整块替换过（迁移、清空白账套）时也认不出旧缓存，宁可重算
    if (_serCache && _serRev === dataRev && _serDb === db && _serCache === db.series) return _serCache;
    var s = db.series || (db.series = {});
    var r = computeRecvPaySeries(db);
    var cash = computeCashSeries(db);
    s.receivable = r.recv;
    s.payable = r.pay;
    s.fund = cash;
    s.bank = Object.assign({}, cash);
    _serCache = s; _serRev = dataRev; _serDb = db;
    return s;
  }
  // 应收余额序列跟着明细走，冲销后必须重算，否则勾稽校验会报假账
  function rebuildRecvPaySeries() {
    _serCache = null;
    return derivedSeries();
  }

  /* ---------- v43-2 核销：确认收不回来的钱 ----------
     以前没有这个动作，一笔真的收不回来的应收只能永远挂在「逾期」里：
     逾期金额虚高、账龄越来越难看、一页纸摘要里「逾期 ¥842,600」永远消不掉。
     核销做三件事，而且只做这三件：
       ① 把这张单的未收余额划掉（openAmt 减小）—— 逾期、账龄、余额立刻跟着降；
       ② **不动现金**（没收到钱，不算资金流水），所以不生成 fund 记录；
       ③ 按《小企业会计准则》第十条「应收及预付款项的坏账损失应当于实际发生时计入营业外支出」，
          核销当期记一笔营业外支出 —— 这样资产负债表上「应收减少 = 权益减少」自动勾平，
          不会在「平衡差额（未联动损益）」里留一个说不清的尾巴。
     应付侧对称：确认不用再付的钱（对方豁免）记营业外收入。 */
  function writeOffBook(kind, month) {
    var isPay = kind === 'payable';
    var out = [];
    records(kind).forEach(function (r) {
      (r.writeOffLog || []).forEach(function (w, i) {
        var mk = String(w.date || '').slice(0, 7);
        if (month && mk !== month) return;
        out.push({
          id: r.id + '#' + i, mod: kind, recId: r.id, date: w.date || '', month: mk,
          party: partyOf(r) || r.party || '', title: r.title || '',
          amount: round2(+w.amount || 0), reason: w.reason || '', at: w.at || ''
        });
      });
    });
    return out.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }

  // 核销对损益的影响：应收核销 → 营业外支出；应付核销 → 营业外收入
  function writeOffSplit(month) {
    var ar = 0, ap = 0;
    writeOffBook('receivable', month).forEach(function (x) { ar += x.amount; });
    writeOffBook('payable', month).forEach(function (x) { ap += x.amount; });
    return { ar: r2(ar), ap: r2(ap), loss: r2(ar), gain: r2(ap) };
  }

  function writeOff(kind, id, amount, reason, dateStr) {
    dropIndex();
    if (kind !== 'receivable' && kind !== 'payable') return { ok: false, msg: '只有应收、应付可以核销' };
    var arr = db.records[kind] || [];
    var rec = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { rec = arr[i]; break; }
    if (!rec) return { ok: false, msg: '这张单找不到了，刷新看一下' };
    if (rec.status === '已作废') return { ok: false, msg: '这张单已作废，不用核销' };
    var open = round2(rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0));
    if (open <= 0.005) return { ok: false, msg: '这张单已经收齐了，没有可核销的余额' };
    var amt = round2(+amount || 0);
    if (!(amt > 0)) return { ok: false, msg: '核销金额要大于 0' };
    if (amt > open + 0.005) return { ok: false, msg: '核销金额不能超过未结余额 ' + money(open) };
    var date = normMonthDate(dateStr || '', '') || new Date().toISOString().slice(0, 10);
    var mk = String(date).slice(0, 7);
    if (isClosed(mk)) return { ok: false, msg: mk + ' 已关账，先解锁再核销' };

    var before = JSON.parse(JSON.stringify(rec));
    rec.openAmt = round2(open - amt);
    rec.writtenOff = round2((+rec.writtenOff || 0) + amt);
    rec.writeOffLog = (rec.writeOffLog || []).concat([{ date: date, amount: amt, reason: String(reason || '').slice(0, 80), at: new Date().toISOString() }]);
    if (rec.openAmt <= 0.005) { rec.openAmt = 0; rec.status = '已核销'; }
    pushUndo({ type: 'update', mod: kind, rec: before, label: '核销「' + (rec.title || rec.id) + '」' + money(amt) });
    logAudit('writeOff', kind, rec, { amount: amt, reason: String(reason || ''), before: before });
    rebuildMonths();
    // 核销改了 openAmt，应收/应付余额序列必须跟着重算 ——
    // 否则勾稽第 1 项（应收余额 ↔ 未结清单据合计）会报「差 12,000」这种假账
    rebuildRecvPaySeries();
    save();
    return { ok: true, amount: amt, left: rec.openAmt, month: mk };
  }

  // 单笔撤销核销（不必连整条记录一起退）
  function undoWriteOff(kind, id, index) {
    var arr = db.records[kind] || [];
    var rec = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { rec = arr[i]; break; }
    if (!rec || !rec.writeOffLog || !rec.writeOffLog[index]) return false;
    var w = rec.writeOffLog[index];
    rec.writeOffLog = rec.writeOffLog.filter(function (x, j) { return j !== index; });
    rec.openAmt = round2((+rec.openAmt || 0) + (+w.amount || 0));
    rec.writtenOff = round2(Math.max(0, (+rec.writtenOff || 0) - (+w.amount || 0)));
    if (rec.status === '已核销' && rec.openAmt > 0.005) rec.status = '处理中';
    logAudit('unWriteOff', kind, rec, { amount: w.amount });
    rebuildMonths();
    rebuildRecvPaySeries();
    save();
    return true;
  }

  // 累计核销（不按月份）：给「这张单已经抹掉多少」用
  function writtenOffOf(kind, id) {
    var arr = db.records[kind] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return round2(+arr[i].writtenOff || 0);
    return 0;
  }

  /* ---------- v43-3 员工借支 ----------
     借支和费用是两件事，以前挤不出来：员工借 5000 出差，那 5000 在账上不是「公司花了」，
     而是「公司的钱在员工手上」。所以：
       借支单  amount=0、advance=5000、actualOut=5000  → 现金少 5000，损益不动，员工欠公司 5000
       报销单  amount=3200、offset=3200、actualOut=0 → 费用 3200 进损益，现金不重复流出，员工欠款清零
     两边都不动应收应付，所以回款/账龄口径完全不受影响。 */
  function staffAdvance(month) {
    var map = {};
    records('expense').forEach(function (r) {
      if (r.status === '已作废') return;
      var who = normParty(String(r.applicant || r.owner || '').trim());
      if (!who) return;
      var a = round2(+r.advance || 0), o = round2(+r.offset || 0);
      if (a <= 0.005 && o <= 0.005) return;
      var mk = String(r.date || '').slice(0, 7);
      if (month && mk > month) return;
      var x = map[who] || (map[who] = { name: who, loan: 0, used: 0, count: 0, last: '', items: [] });
      x.loan = round2(x.loan + a);
      x.used = round2(x.used + o);
      x.count++;
      if (mk > x.last) x.last = mk;
      x.items.push({ id: r.id, date: r.date || '', month: mk, title: r.title || '', advance: a, offset: o });
    });
    var list = Object.keys(map).map(function (n) {
      var x = map[n];
      x.left = round2(x.loan - x.used);
      x.items.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
      return x;
    }).filter(function (x) { return Math.abs(x.loan) > 0.005 || Math.abs(x.used) > 0.005; })
      .sort(function (a, b) { return b.left - a.left; });
    var loan = 0, used = 0;
    list.forEach(function (x) { loan = round2(loan + x.loan); used = round2(used + x.used); });
    return { month: month || '', list: list, count: list.length, loan: loan, used: used, left: r2(loan - used) };
  }
  function staffAdvanceOf(name, month) {
    var key = normParty(String(name || '').trim());
    var all = staffAdvance(month).list;
    for (var i = 0; i < all.length; i++) if (all[i].name === key) return all[i];
    return { name: key, loan: 0, used: 0, left: 0, count: 0, last: '', items: [] };
  }

  // 借出一笔（建一条 isAdvance 的费用记录：金额=借出额、现金流出、不进损益）
  function addAdvance(who, amount, date, note) {
    var w = normParty(String(who || '').trim());
    var amt = r2(+amount || 0);
    if (!w) return { ok: false, msg: '要写清借给谁' };
    if (!(amt > 0)) return { ok: false, msg: '借支金额要大于 0' };
    var d = normMonthDate(date || '', '') || new Date().toISOString().slice(0, 10);
    if (isClosed(String(d).slice(0, 7))) return { ok: false, msg: String(d).slice(0, 7) + ' 已关账，先解锁' };
    var rec = {
      id: '', date: d, title: '借支 · ' + w, party: w, applicant: w, dim: '',
      budgetItem: '管理费用', amount: amt, advance: amt, actualOut: amt,
      status: '已完成', isAdvance: true, note: String(note || '').slice(0, 80)
    };
    var out = addRecord('expense', rec);
    if (!out) return { ok: false, msg: '借支没记上（账期可能已关）' };
    out.title = '借支 · ' + w;
    return { ok: true, rec: out, left: staffAdvanceOf(w, '').left };
  }

  /* ---------- v43-4 押金与待摊 ----------
     月末是 36000 的房租，一次全进当月费用会让这个月的利润凭空崩掉，也不符合权责发生制。
     所以给 expense 加一个「摊销月数」：
       空 / 1 → 当月一次性进费用（以前的行为，老数据一位不变）
       ≥ 2    → 按 (金额 ÷ 月数) 平均摊，尾差记到最后一期，摊完为止
       0      → 押金：不摊、不进损益，挂在资产上（退租时整笔收回）
     裁定依据：《小企业会计准则》第二条/第十条 —— 小企业按权责发生制核算，预付性质且受益期
     超过一个会计年度的支出应予摊销；押金属于其他应收款，不属于费用。
     月序号用「年×12+月」自己算，不用 MONTHS 索引 —— MONTHS 有范围边界，账套外的月份会算错。 */
  function mAbsIdx(m) {
    var p = String(m || '').split('-');
    var y = +p[0], mm = +p[1];
    if (!y || !mm) return null;
    return y * 12 + (mm - 1);
  }
  function amortOf(r) {
    var raw = r && r.amortMonths;
    if (raw == null || raw === '') return 1;
    var n = Math.floor(+raw);
    if (!isFinite(n) || n < 0) return 1;
    return n;
  }
  function amortPlan(amount, n) {
    var a = r2(+amount || 0), out = [], acc = 0;
    if (n <= 0) return out;
    var per = r2(a / n);
    for (var i = 0; i < n; i++) {
      var v = (i === n - 1) ? r2(a - acc) : per;
      out.push(v);
      acc = r2(acc + v);
    }
    return out;
  }
  // 某条费用在 month 这个月应该进损益多少
  function amortShareOf(r, month) {
    if (r && r.isAdvance) return 0;          // 借支不是费用，见 staffAdvance 注释
    var n = amortOf(r);
    if (n === 0) return 0;
    var amt = r2(+r.amount || 0);
    if (amt <= 0) return 0;
    var start = String(r.date || '').slice(0, 7);
    if (!start) return 0;
    if (n === 1) return String(month).slice(0, 7) === start ? amt : 0;
    var i0 = mAbsIdx(start), i1 = mAbsIdx(month);
    if (i0 == null || i1 == null) return 0;
    var k = i1 - i0;
    if (k < 0 || k >= n) return 0;
    return amortPlan(amt, n)[k];
  }
  // 截至 month：押金余额 + 还没摊完的待摊余额（资产负债表的两行）
  function prepaidSplit(month) {
    var deposit = 0, amort = 0, list = [];
    var m1 = mAbsIdx(month);
    records('expense').forEach(function (r) {
      if (r.status === '已作废') return;
      if (r.isAdvance) return;
      var n = amortOf(r);
      if (n !== 0 && n < 2) return;
      var amt = r2(+r.amount || 0);
      if (amt <= 0.005) return;
      var start = String(r.date || '').slice(0, 7);
      if (!start) return;
      var i0 = mAbsIdx(start);
      if (i0 == null || m1 == null || i0 > m1) return;
      if (n === 0) {
        deposit = r2(deposit + amt);
        list.push({ id: r.id, kind: 'deposit', title: r.title || '', party: r.party || '', start: start, months: 0, amount: amt, left: amt, used: 0 });
        return;
      }
      var plan = amortPlan(amt, n);
      var k = m1 - i0, used = 0;
      for (var j = 0; j <= Math.min(k, n - 1); j++) used = r2(used + plan[j]);
      var rem = r2(amt - used);
      if (rem <= 0.005) return;
      amort = r2(amort + rem);
      list.push({ id: r.id, kind: 'amort', title: r.title || '', party: r.party || '', start: start, months: n, amount: amt, left: rem, used: used });
    });
    list.sort(function (a, b) { return b.left - a.left; });
    return { deposit: r2(deposit), amort: r2(amort), total: r2(deposit + amort), list: list };
  }

  // 截至某月仍未结清的应收/应付单（用于账龄、逾期、余额明细）
  /* v181：openBook 原来拿的是「当前 openAmt」—— 查历史月份时，后来才收的钱也算进去了，
     账龄表 / 到期分布 / 逾期金额全跟着少算（模拟体检 seed 20277053：12 月收的一笔 1 万
     把 10 月账龄表从 4 万削成 3 万，balanceOf 却是 4 万）。改成按 openAtMonth 取月末口径，
     返回浅拷贝把 openAmt 换成月末未收/未付，调用方照旧读 r.openAmt 即可。 */
  function openBook(kind, month) {
    if (typeof month === 'string' && month.length > 7) month = month.slice(0, 7);
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var skipMemo = cashBasisOf(db);
    var out = [];
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if (skipMemo && r.memo) return;
      var mk = String(r.date || '').slice(0, 7);
      if (!mk || mk > month) return;
      var open = openAtMonth(r, month, idx);
      if (!(open > 0.005)) return;
      out.push(Object.assign({}, r, { openAmt: open }));
    });
    return out;
  }

  // 勾稽用：截至某月所有未结清单据之和（与 series 独立算一遍，便于交叉验证）
  function cumulativeOpen(kind, month) {
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var t = 0;
    var skipMemo = cashBasisOf(db);   // 与余额序列同一口径，否则勾稽第 1 项天天报假差
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if (skipMemo && r.memo) return;
      var mk = String(r.date || '').slice(0, 7);
      if (!mk || mk > month) return;
      t += openAtMonth(r, month, idx);
    });
    return round2(t);
  }

  /* ---------- 应付付款冲销（付款 → 应付） ----------
     与收款侧的冲销对称：一笔付款按「同供应商优先、日期最早优先」冲减应付未付余额。 */
  function openPayablePool(party, cross) {
    var pool = (db.records.payable || []).filter(function (r) {
      return (+r.openAmt || 0) > 0.005 && r.status !== '已作废';
    });
    // 同应收侧：只冲同一供应商，多出来的按预付挂账
    var nameOf = function (r) { return r.supplier || r.party || ''; };
    if (party && !cross) pool = pool.filter(function (r) { return nameOf(r) === party; });
    if (cross) return poolSamePartyFirst(pool, party);
    return pool.sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
  }
  function payPayable(amount, party, dryRun) {
    var left = Math.max(0, round2(+amount || 0));
    var applied = [];
    openPayablePool(party).forEach(function (r) {
      if (left <= 0.005) return;
      var open = +r.openAmt || 0;
      var take = round2(Math.min(open, left));
      if (take <= 0) return;
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: r.supplier || r.party });
      left = round2(left - take);
      if (!dryRun) {
        /* v183 Step1：付款冲减也要有链接（payPayable 是老的收口路径，没记 settledBy） */
        r.settledBy = (r.settledBy || []).concat([{ adj: true, at: String(r.settleAt || r.date || '').slice(0, 7), amt: take }]);
        r.openAmt = round2(open - take);
        r.paid = round2((+r.paid || 0) + take);
        if (r.openAmt <= 0.005) {
          r.openAmt = 0;
          if (r.status !== '已作废') r.status = '已完成';
        }
      }
    });
    return { applied: applied, total: appliedTotalOf(amount, left), leftover: round2(left) };
  }
  function payPreview(amount, party, month) { return payInMonth(amount, month || '', party, true); }
  function revertPay(items, month) {
    var back = 0;
    (items || []).forEach(function (it) {
      var t = (db.records.payable || []).filter(function (r) { return r.id === it.id; })[0];
      if (!t) return;
      t.openAmt = round2((+t.openAmt || 0) + it.amt);
      t.paid = Math.max(0, round2((+t.paid || 0) - it.amt));
      if (t.openAmt > 0.005 && t.status === '已完成') t.status = '处理中';
      /* v191：同一张单可能有好几条同额付款链接（不同月份各付一笔 15000），只按金额删「第一条」
         会把别的月份那笔删掉 —— 余额合计对、但月份分布错（seed 7931 第 56 步）。
         有 month 时按 x.at 精确认，认不到再退回「最后一条同额付款链接」（新推的总在末尾）。 */
      var sb0 = t.settledBy || [];
      var pickIdx = -1, fallbackIdx = -1;
      sb0.forEach(function (x, i) {
        if (x.adj || +x.amt !== +it.amt || x.seed) return;
        /* v190：只摘「付款链接」（没有 fund/collect/contra/netting 的那种），不能拿同额的认领链接顶替 ——
           settledBy 里可能同时有 {fund:...} 认领链接和 {pay:...} 付款链接且金额相同，
           以前按金额删第一条会把认领链接摘掉 → 那笔流水变成「没认领」，预收/预付里凭空多出这笔钱
           （seed 7 第 32 步）。 */
        if (x.fund || x.collect || x.contra || x.netting) return;
        fallbackIdx = i;
        /* v192：带 lid 按身份摘；没带 lid（老条目）才按月份认 */
        if (it.lid) { if (x.lid === it.lid) pickIdx = i; }
        else if (month && String(x.at || '') === String(month)) pickIdx = i;
      });
      if (pickIdx < 0) pickIdx = fallbackIdx;
      var hit = pickIdx >= 0;
      if (hit) t.settledBy = sb0.filter(function (_, i) { return i !== pickIdx; });
      /* v189：付款链接摘掉后，核销主表里那条「补挂」行也要同向冲回（settleHeal 在收尾/勾稽时
         按 settledBy 补挂过它）—— 否则下次体检算到「主表在册额 > 单据已清额」，
         反向修会把别的行倒着作废，变成「撤销付款、单子却看起来全额未付」的鬼账。
         只认 flowId 为空、kind normal 的应付侧行（付款链接不是资金流水，主表行没挂流水）。 */
      if (hit && typeof settleAliveOf === 'function' && typeof settleAddRaw === 'function') {
        var payRow = settleAliveOf().filter(function (x) {
          return x.kind === 'normal' && x.docType === 'pay' && String(x.docId) === String(t.id) &&
            !x.flowId && Math.abs((+x.amount || 0) - (+it.amt || 0)) < 0.005;
        }).pop();
        if (payRow) {
          settleAddRaw(db, {
            flowId: payRow.flowId || null, kind: payRow.kind, docType: payRow.docType, docId: payRow.docId,
            amount: -(+payRow.amount || 0), bizParty: payRow.bizParty, settleParty: payRow.settleParty,
            date: new Date().toISOString().slice(0, 10), note: '撤销付款冲回 ' + payRow.id, undoOf: payRow.id
          });
        }
      }
      back += it.amt;
    });
    rebuildRecvPaySeries();
    return round2(back);
  }
  function doPay(amount, party, month, opt) {
    opt = opt || {};
    var res = payInMonth(amount, month || '', party, false);
    if (res.applied.length) {
      rebuildRecvPaySeries();
      /* v252：付款冲销也是真把钱付出去了，要有资金流水 ——
         以前只减应付、不动钱（凭证层只认资金流水），资产负债表上的应付跟着不降。
         实测：应付模块 604,042，报表仍 604,042；点完「付款 10,000」模块 594,042、报表不动。 */
      var funds = [];
      var f = addRecord('fund', {
        date: (month || latestMonth() || latestMonth()) + '-28',
        title: '付款 · ' + (party || '未指定'), party: party || '', dim: '流出',
        amount: res.total, status: '已完成', account: opt.account || '基本户', cashFlow: '经营',
        source: 'payable'
      }, { batch: true, silent: true, noUndo: true });
      if (f) { funds.push(f.id); rebaseCashSeries(); rebuildMonths(); }
      pushUndo({ type: 'pay', label: '付款 ' + money(res.total, 0), items: res.applied, month: month || '', funds: funds });
      logAudit('pay', 'payable', { id: '', title: '付款冲销', date: new Date().toISOString().slice(0, 10) },
        { note: '冲销 ' + res.applied.length + ' 笔应付，共 ' + money(res.total, 0) + (party ? '（' + party + ' 优先）' : '') });
      save(true);
    }
    return res;
  }

  /* 批量付款（v24）：一次给多个供应商付款，逐个按「同供应商优先、日期最早优先」冲应付，
     并同时记一笔资金流出（与「月度对账导入」的实付口径一致）。整批只重建一次、只存一次盘。 */
  function doPayMany(items, month, opt) {
    opt = opt || {};
    var applied = [], funds = [], total = 0, paid = 0, missed = [];
    (items || []).forEach(function (it) {
      var amt = round2(+(it && it.amount) || 0);
      var party = String((it && it.party) || '');
      if (amt <= 0) return;
      var r = payInMonth(amt, month || '', party, false);
      if (!r.applied.length) { missed.push(party || '（未指定）'); return; }
      applied = applied.concat(r.applied);
      total = round2(total + r.total);
      paid++;
      /* v272：不再允许「只冲应付、不记钱」。凭证层只认资金流水，fund:false 会导致
         单式已冲减应付、凭证仍挂原余额（实测差 30000）。付款就是真付了钱，必须记流水。 */
      var f = addRecord('fund', {
        date: (month || latestMonth() || latestMonth()) + '-28',
        title: '付款 · ' + (party || '未指定'), party: party, dim: '流出',
        amount: r.total, status: '已完成', account: opt.account || '基本户', cashFlow: '经营',
        source: 'payable'
      }, { batch: true, silent: true, noUndo: true });
      if (f) funds.push(f.id);
    });
    if (!applied.length) return { applied: [], total: 0, funds: 0, suppliers: 0, missed: missed };
    pushUndo({ type: 'pay', label: '批量付款 ' + money(total, 0), items: applied, funds: funds });
    rebuildRecvPaySeries();
    if (funds.length) rebaseCashSeries();
    rebuildMonths();
    logAudit('pay', 'payable', { id: '', title: '批量付款', date: new Date().toISOString().slice(0, 10) },
      { note: '批量付款：' + paid + ' 个供应商，冲销 ' + applied.length + ' 笔应付，共 ' + money(total, 0) });
    save(true);
    return { applied: applied, total: total, funds: funds.length, suppliers: paid, missed: missed };
  }

  /* 按往来单位汇总未收/未付余额（批量回款、付款选择用） */
  function openCustomers(kind) {
    var map = {};
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var open = +r.openAmt;
      if (!isFinite(open) || open <= 0.005) return;
      var name = (kind === 'payable' ? (r.supplier || r.party) : r.party) || '未指定';
      if (!map[name]) map[name] = { party: name, open: 0, count: 0 };
      map[name].open = round2(map[name].open + open);
      map[name].count++;
    });
    return Object.keys(map).map(function (n) { return map[n]; })
      .sort(function (a, b) { return b.open - a.open; });
  }

  /* 复制一行：同样的内容再来一条（改月份做「复制上月」很方便） */
  function duplicateRecord(k, id) {
    var src = (db.records[k] || []).filter(function (r) { return r.id === id; })[0];
    if (!src) return null;
    var c = JSON.parse(JSON.stringify(src));
    delete c.id;
    c.title = (src.title || '') + '（副本）';
    /* v186：applied / settled 是派生的，副本只要清掉新单自己的链接（settledBy），镜像自然空 */
    delete c.applied; delete c.settled; c.settledBy = [];
    /* v183 Step1：副本的核销/冲减链接也不带（openAmt 由链接派生，留着 writeOffLog/diffLog 会扣出余额） */
    if (k === 'receivable' || k === 'payable') {
      delete c.writeOffLog; delete c.diffLog; delete c.writtenOff;
    }
    // 复制的是「这一笔业务」，不是「这笔业务的执行结果」：
    // 未收/未付余额回到全额，已收/已付/已开票/已核销全部清零，否则应收应付会凭空翻倍。
    if (c.openAmt != null) c.openAmt = c.amount || 0;
    ['paid', 'paidAmt', 'recovered', 'invoiced', 'allocated', 'verified', 'deductible', 'flows'].forEach(function (f) {
      if (c[f] != null && typeof c[f] === 'number') c[f] = 0;
    });
    if (k === 'receivable' || k === 'payable' || k === 'collect') c.status = '待审核';
    return addRecord(k, c);
  }

  /* 数据体检：结构性问题一次性列清楚，比逐条翻表快得多 */
  function dataQuality(limit) {
    // v77 P1-2：边扫边只留前 cap 条。以前 issues/dupes 全量构造（1 万条负数就造 1 万个对象）
    // 再 slice(0,40) 丢掉 —— 数据体检面板只显示 40 条，却为全部脏数据付构造+内存开销。
    // 计数照常累加，口径不变（issueCount/dupeCount/ok 与优化前完全一致）。
    var cap = limit || 60;
    var issues = [], dupes = [], checked = 0, issueCount = 0, dupeCount = 0;
    /* v96 P0-2：发票号查重。原来判重签名里根本没有 invoiceNo —— 实测「同票号跨月」「同票号不同日期」
       「同票号金额敲错」三种最常见的重号全都漏掉（只有「同日期+同金额」才凑巧被抓到）。
       发票是一票一号的东西，按 (进销项, 票号) 判比按金额+标题猜可靠得多。
       放在通用签名之前跑，命中的 id 记进 ivDupIds，通用签名不再重复计数。 */
    var ivDupIds = {};
    (function () {
      var seenIv = {};
      (db.records.invoice || []).forEach(function (r) {
        if (r.status === '已作废') { return; }
        var no = String(r.invoiceNo || '').replace(/\s+/g, '').toUpperCase();
        if (!no) { return; }
        var key = (r.ivDir || '') + '|' + no;
        if (seenIv[key]) {
          ivDupIds[r.id] = 1;
          dupeCount++;
          if (dupes.length < cap) dupes.push({
            k: 'invoice', id: r.id, title: r.title || '', type: 'dupeNo',
            msg: '发票号 ' + no + ' 与「' + (seenIv[key].title || '另一条') + '」重复（' + (seenIv[key].date || '?') + ' 已录）'
          });
        } else { seenIv[key] = r; }
      });
    })();
    Object.keys(db.records || {}).forEach(function (k) {
      var sig = {};
      (db.records[k] || []).forEach(function (r) {
        checked++;
        var mo = String(r.date || '').slice(0, 7);
        var push = function (type, msg) {
          issueCount++;
          if (issues.length < cap) issues.push({ k: k, id: r.id, title: r.title || '', type: type, msg: msg });
        };
        if (!/^\d{4}-\d{2}$/.test(mo)) push('badDate', '日期缺失或格式异常：' + (r.date || '（空）'));
        else if (MONTHS.indexOf(mo) < 0) push('outOfRange', '日期 ' + mo + ' 不在当前月份范围内');
        var SIGNED = { forecast: 1, fund: 1 };   // 这两个模块的 amount 用正负号表示流入/流出，负数合法
        ['amount', 'openAmt', 'paid', 'recovered', 'invoiced', 'deductible', 'allocated', 'qty'].forEach(function (f) {
          var v = r[f];
          if (v == null || v === '') return;
          if (typeof v !== 'number' || !isFinite(v)) { push('badNum', f + ' 不是有效数字：' + v); return; }
          if (v < 0 && !SIGNED[k]) push('negative', f + ' 为负数：' + v);
        });
        if (ivDupIds[r.id]) { return; }   // v96 P0-2：发票号重复已单独记过一条，别再用通用签名重复计一次
        var s = [mo, r.title || '', r.party || r.supplier || '', String(r.amount == null ? '' : r.amount)].join('|');
        if (sig[s]) { dupeCount++; if (dupes.length < cap) dupes.push({ k: k, id: r.id, title: r.title || '', type: 'dupe', msg: '与「' + (sig[s].title || '另一条') + '」同日期同事项同单位同金额，可能是重复录入' }); }
        else sig[s] = r;
      });
    });
    // v96 P1-4：把改账链路里被「软失败」吞掉的异常也一并列出来，别让它们无声无息
    var soft = (db.softErrors || []).slice(-20).map(function (x) {
      return { at: x.at, where: x.where, msg: x.msg };
    });
    return {
      checked: checked,
      issues: issues,
      issueCount: issueCount,
      dupes: dupes,
      dupeCount: dupeCount,
      softErrors: soft,
      softCount: (db.softErrors || []).length,
      ok: !issueCount && !dupeCount
    };
  }

  /* v96 P0-2：录入发票时当场查号 —— 返回命中的那条（没有则 null）。
     只做提示不做拦截：红冲/重开真会撞号，替用户挡死反而误事。 */
  function invoiceNoExists(ivDir, invoiceNo, exceptId) {
    var no = String(invoiceNo || '').replace(/\s+/g, '').toUpperCase();
    if (!no) { return null; }
    var hit = null;
    (db.records.invoice || []).forEach(function (r) {
      if (hit || r.status === '已作废' || r.id === exceptId) { return; }
      if ((r.ivDir || '') !== (ivDir || '')) { return; }
      if (String(r.invoiceNo || '').replace(/\s+/g, '').toUpperCase() === no) { hit = r; }
    });
    return hit;
  }

  /* 明细一改，余额序列就得跟着重算：应收应付走明细汇总，资金走「期初 + 累计净流量」。
     以前只重建应收应付，往资金台账里加一笔，余额和勾稽第 3 项就会停在旧值。 */
  function syncSeriesFor(k, opt) {
    // v24：批量场景（批量导入/月度对账/期初挂账/损益补挂/折旧补提）由调用方末尾统一重建，
    // 逐条重建是 O(N²)：实测 400 行对账导入 10.4 秒 → 61 毫秒。
    if (opt && opt.batch) return;
    if (k === 'fund') rebaseCashSeries();
    if (k === 'receivable' || k === 'payable') rebuildRecvPaySeries();
    /* v179 四轮（模拟体检 seed 8961 第 32 步）：收款单也改应收余额序列（settledBy / applied），
       而它常常是「把月份撑出去」的那一笔 —— 只在 addRecord 里 push 之前重建，新月份还没进
       seriesMonthsOf；push 之后 syncSeriesFor('collect') 又不重建 → 余额序列缺新月份，
       balanceOf 落回上月旧值（实测 2027-05 余额 409,072 vs 明细 350,572，差 58,499）。 */
    if (k === 'collect') rebuildRecvPaySeries();
  }
  /* 关账拦截（v7）：已关账月份默认不允许改数，避免「关完账还能动」。
     设置里打开 allowClosedEdit 或调用时传 opt.force 才放行。 */
  var closedBlocked = null;
  function guardClosed(kind, date, opt) {
    var mk = String(date || '').slice(0, 7);
    if (!mk || !isClosed(mk)) return true;
    if (opt && opt.force) return true;
    if (db.settings && db.settings.allowClosedEdit) return true;
    closedBlocked = { month: mk, kind: kind };
    return false;
  }
  function lastClosedBlock() { return closedBlocked; }
  function clearClosedBlock() { closedBlocked = null; }
