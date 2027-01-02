  /* ---------- 导出 JSON / 导入 ---------- */

  /* v97 P0-1：多账套备份。
     以前 exportData 只带 db（当前账套），7 个调用点全都只备一本 ——
     用户建了两本账，「一键备份」出来一个 JSON，另一本恢复时整本没了，还没有任何提示。
     做法：当前账套直接取 db，其余账套用 readBookRaw 从盘上纯读（不切账套、不动全局 db）。
     返回 [{id, name, data}]，顺序跟 books() 一致。 */
  function exportAllBooks() {
    var bags = [];
    // 先按 books() 走（它自己会扫盘把丢了注册表的分片账套找回来）；
    // 再补一类它看不见的：分片改造之前的老账套，主键就是 `::b::<id>`，没有 ::meta/::rec:: 后缀，
    // books() 的扫盘正则 `::b::<id>::` 匹配不上 —— 不单独兜一下，这种账套永远进不了备份
    var listed = books().slice();
    try {
      var pb = bookPrefix('main');
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (k.indexOf(pb + '::b::') !== 0) continue;
        var rest = k.slice((pb + '::b::').length);
        if (!rest || rest.indexOf('::') >= 0) continue;        // 只要账套主键本身，跳过 ::rec:: / ::meta
        if (rest === 'main') continue;
        var known = listed.some(function (x) { return x.id === rest; });
        if (!known) listed.push({ id: rest, name: '未登记账套 ' + rest, records: 0, _orphan: true });
      }
    } catch (e) { }
    listed.forEach(function (b) {
      if (!bookHasData(b.id)) return;                       // 注册表里有、盘上没数据的空壳，跳过
      var role = (b.id === (muCfg() || {}).bookId) ? (muCfg().role || '') : '';
      if (b.id === curBook) {
        bags.push({ id: b.id, name: (db.settings && db.settings.bookName) || b.name || b.id, data: db, role: role });
        return;
      }
      var raw = readBookRaw(b.id);
      if (!raw || !raw.records) return;
      bags.push({
        id: b.id,
        name: (raw.settings && raw.settings.bookName) || b.name || b.id,
        data: raw,
        role: role
      });
    });
    return bags;
  }

  function exportData(opt) {
    // v66：记下「上次备份时间」，供总览提醒用（一个人做账，丢了没人帮你恢复）
    try {
      db.meta = db.meta || {};
      db.meta.lastBackupAt = new Date().toISOString();
      save(true);
    } catch (e) { }
    var out = { app: '财务工作台', version: VERSION, exportedAt: new Date().toISOString(), data: db };
    if (opt && opt.files && opt.files.length) {
      // P2-1：附件（IndexedDB 里的 blob）原来不在备份里，换台电脑恢复就全丢
      out.files = opt.files;
    }
    // v97 P0-1：不止一本账时，顺手把其余账套一起塞进去。
    // 七个调用点（顶栏下载、批量前存档、本地同步写盘、附件包、zip 包、导出前存档）一行不用改，
    // 多账套用户的任何一条备份路径都自动变全量；单账套用户的输出格式一个字没变。
    if (!(opt && opt.singleBook)) {
      var bags = exportAllBooks();
      if (bags.length > 1) {
        out.multi = true;
        out.books = bags;
      }
    }
    // v250：云端那本账的「我是谁、什么角色」也记一份 —— 换台机器恢复时不用重新猜权限。
    // 只记角色名（owner/accountant/cashier/viewer/admin），不记 token（token 是登录凭据，不该进备份）。
    try {
      var mc = (typeof muCfg === 'function') ? muCfg() : null;
      if (mc && mc.bookId) out.mu = { uid: mc.uid, name: mc.name || '', email: mc.email || '', role: mc.role || '', bookId: mc.bookId };
    } catch (e) { }
    return out;
  }
  /* v66：备份提醒 —— 超过 30 天没导出就提示（按自然日算，不看时分秒） */
  function backupStatus() {
    var at = (db.meta && db.meta.lastBackupAt) || '';
    var t = at ? Date.parse(at) : NaN;
    if (!at || isNaN(t)) {
      return { at: '', days: null, stale: true, never: true };
    }
    var days = Math.floor((Date.now() - t) / 864e5);
    return { at: at, days: days, stale: days >= 30, never: false };
  }

  function importData(obj) {
    dropIndex();
    reconCacheClear();
    if (!obj) throw new Error('备份文件格式不正确');
    // v97 P0-1：多账套备份（exportData 在不止一本账时自动带 books[]）
    if (obj.multi && Array.isArray(obj.books) && obj.books.length) {
      var restored = [], failed = [];
      obj.books.forEach(function (b) {
        if (!b || !b.id || !b.data || !b.data.records) { failed.push((b && b.id) || '未知账套'); return; }
        if (b.id === curBook) {
          // 当前账套走内存替换，跟单账套导入完全一样
          db = migrate(b.data);
          rebuildMonths();
          rebuildAllSeries();
          save(true);
          restored.push(b.id);
          return;
        }
        try { writeBookData(b.id, b.data); restored.push(b.id); }
        catch (e) { failed.push(b.id + '（' + e.message + '）'); }
      });
      lastImportFiles = Array.isArray(obj.files) ? obj.files : [];
      if (failed.length) console.warn('部分账套恢复失败：' + failed.join('、'));
      return { books: restored, failed: failed };
    }
    if (!obj.data || !obj.data.records) throw new Error('备份文件格式不正确');
    db = migrate(obj.data);
    rebuildMonths();
    rebuildAllSeries();
    save(true);
    var imFiles = Array.isArray(obj.files) ? obj.files : [];
    lastImportFiles = imFiles;
    return db;
  }
  // 最近一次恢复带进来的附件（app 侧取走回写 IndexedDB 并改 id 前缀）
  var lastImportFiles = [];
  function takeImportFiles() { var f = lastImportFiles; lastImportFiles = []; return f; }
  /* ---------- v66：预算与收入目标可编辑（原来全库只有读，用户既改不掉演示预算也设不了自己的） ---------- */
  function setBudget(patch) {
    patch = patch || {};
    db.budgets = db.budgets || { annual: {}, expenseMonthly: 0 };
    db.budgets.annual = db.budgets.annual || {};
    if (patch.expenseMonthly != null) {
      db.budgets.expenseMonthly = Math.max(0, round2(+patch.expenseMonthly || 0));
    }
    if (patch.annual && typeof patch.annual === 'object') {
      Object.keys(patch.annual).forEach(function (y) {
        var v = Math.max(0, round2(+patch.annual[y] || 0));
        if (v > 0.005) db.budgets.annual[y] = v; else delete db.budgets.annual[y];
      });
    }
    logAudit('budget', null, null, { note: '更新预算', annual: db.budgets.annual, monthly: db.budgets.expenseMonthly });
    save(true);
    return db.budgets;
  }
  function setTarget(patch) {
    patch = patch || {};
    db.targets = db.targets || { income: {} };
    db.targets.income = db.targets.income || {};
    if (patch.income && typeof patch.income === 'object') {
      Object.keys(patch.income).forEach(function (y) {
        var v = Math.max(0, round2(+patch.income[y] || 0));
        if (v > 0.005) db.targets.income[y] = v; else delete db.targets.income[y];
      });
    }
    logAudit('target', null, null, { note: '更新收入目标', income: db.targets.income });
    save(true);
    return db.targets;
  }

  function resetAll() {
    dropIndex();
    try { localStorage.removeItem(STORE_KEY); } catch (e) { }
    seedFresh();
    rebuildMonths();
    save(true);
    return db;
  }
  function resetModule(k) {
    dropIndex();
    var m = MODMAP[k];
    db.records[k] = [];
    MONTHS.forEach(function (month) {
      if (mIdx(month) > mIdx(DATA_END)) return;
      if (month === DATA_END && AUG[k]) {
        db.records[k] = db.records[k].concat(AUG[k].map(function (r, i) {
          return Object.assign({ id: k + '-' + month + '-' + i }, r);
        }));
      } else {
        db.records[k] = db.records[k].concat(generateMonth(k, month));
      }
    });
    save();
  }

  /* ---------- 对外 API ---------- */
  return {
    MONTHS: MONTHS, DATA_END: DATA_END, STATUS: STATUS,
    get db() { return db; },
    init: function () { if (!db) load(); return db; },
    save: save,
    flush: function () { save(true); },
    util: { num: num, money: money, wan: wan, pct: pct, signed: signed, mLabel: mLabel, mShort: mShort, mShift: mShift, mIdx: mIdx, mYear: mYear, statusCls: statusCls, clamp: clamp, daysInMonth: daysInMonth,
      /* v176：月份口径单点归一 / 纯算术移位（不夹账期） */
      monthKey: monthKey, monthRange: monthRange, mShiftRaw: mShiftRaw },
    /* v166：建账月之前的「只看不记」 */
    bookStartMonth: bookStartMonth, canPeekBack: canPeekBack, extendMonthsBack: extendMonthsBack, peekFloor: peekFloor,
    monthRecCount: monthRecCount, monthRecs: monthRecs, isPeekMonth: isPeekMonth, setBookStart: setBookStart,
    modules: mods, modmap: MODMAP, moduleName: moduleName, navList: navList,
    navGroups: navGroups, toolGroups: toolGroups, navCounts: navCounts,
    todoSummary: todoSummary, comboFields: comboFields,
    monthCoverage: monthCoverage, findDuplicate: findDuplicate, partyOf: partyOf,
    isNavOpen: isNavOpen, setNavOpen: setNavOpen, toggleNavGroup: toggleNavGroup,
    navOpenAll: navOpenAll, navGroupOf: navGroupOf,
    records: records, monthly: monthly, total: total, sum: sum, opIncome: opIncome, opExpense: opExpense, opFigures: opFigures,
    kpi: kpi, trend: trend, structure: structure, flowNodes: flowNodes, stats: stats,
    balanceOf: balanceOf, openBook: openBook, cumulativeOpen: cumulativeOpen,
    lastClosedBlock: lastClosedBlock, clearClosedBlock: clearClosedBlock, guardClosed: guardClosed,
    partyBook: partyBook, partySuggest: partySuggest, partyMerge: partyMerge,
    ownerBook: ownerBook, ownerSuggest: ownerSuggest, ownerMerge: ownerMerge, ownerOptions: ownerOptions, ownerKeyOfName: ownerKeyOfName, normParty: normParty,
    traceOf: traceOf,
    searchAll: searchAll,
    addAttach: addAttach, delAttach: delAttach, allAttachIds: allAttachIds, allAttachIdsEveryBook: allAttachIdsEveryBook,
    attachPrefix: attachPrefix, newAttachId: newAttachId, attachIdsOf: attachIdsOf, trashedAttachIds: trashedAttachIds,
    setFileHook: setFileHook, remapAttachIds: remapAttachIds, takeImportFiles: takeImportFiles,
    storageUsage: storageUsage, storageLimit: storageLimit, setStorageQuota: setStorageQuota, yearSlice: yearSlice, yearCount: yearCount,
    dataFingerprint: dataFingerprint, yearFacts: yearFacts, archiveList: archiveList, archiveOfYear: archiveOfYear, archiveAdd: archiveAdd, archiveLog: archiveLog, archiveGaps: archiveGaps, archiveVerify: archiveVerify, multiYearSlice: multiYearSlice, attachCountOfYear: attachCountOfYear, purgeYear: purgeYear, lastPurgeInfo: lastPurgeInfo, dropIndex: dropIndex, derivedDiffs: derivedDiffs, assertDerived: assertDerived,
    books: books, bookId: bookId, bookKey: bookKey, switchBook: switchBook, newBook: newBook, renameBook: renameBook, deleteBook: deleteBook, copyBook: copyBook,
    exportAllBooks: exportAllBooks, bookHasData: bookHasData, readBookRaw: readBookRaw, writeBookData: writeBookData, withBookData: withBookData,
    saveInterrupted: function () { return saveInterrupted; },
    // 只给测试用：分片编解码器。reload() 会先 save(true) 把内存写回盘上，
    // 所以「老格式 / 坏分片 / 空分片」这三类读路径没法靠改 localStorage 再 reload 来测，
    // 只能直接喂给解码器。（v94 加，业务代码不用它）
    __shard: { enc: encShard, dec: decShard, ver: SHARD_S },
    cashForecast: cashForecast, applyForecast: applyForecast,
    ageDays: ageDays, overdueDays: overdueDays, computeRecvPaySeries: computeRecvPaySeries,
    momYoY: momYoY, prevMonth: prevMonth, sameMonthLastYear: sameMonthLastYear, change: change,
    addRecord: addRecord, updateRecord: updateRecord, deleteRecord: deleteRecord, deleteMany: deleteMany,
    fields: fields, visibleFields: visibleFields, addField: addField, updateField: updateField,
    removeField: removeField, moveField: moveField, fieldOptions: fieldOptions,
    dims: dims, addDim: addDim, removeDim: removeDim,
    settings: function () { return db.settings; }, setSettings: setSettings, setNavName: setNavName,
    moduleEnabled: moduleEnabled, setModuleEnabled: setModuleEnabled, moduleOffReason: moduleOffReason, enabledModules: enabledModules, disabledModules: disabledModules,
    depreciationSchedule: depreciationSchedule, disposeAsset: disposeAsset, undispose: undispose, disposalOf: disposalOf, assetAccum: assetAccum, disposalSplit: disposalSplit, assetLabel: assetLabel,
    mode: mode, setMode: setMode, modeInfo: modeInfo, toolEnabled: toolEnabled, btnEnabled: btnEnabled, modulePresets: function () { return MODULE_PRESETS.map(function (p) { return { k: p.k, name: p.name, sub: p.sub }; }); }, applyModulePreset: applyModulePreset,
    exportData: exportData, importData: importData, resetAll: resetAll, resetModule: resetModule,
    budgets: function () { return db.budgets; }, setBudget: setBudget, setTarget: setTarget,
    targets: function () { return db.targets; },
    // v3 新增
    reload: reload, rebuildMonths: rebuildMonths, round2: round2,
    version: VERSION, migratedFromNewer: migratedFromNewer, decodeBytes: decodeBytes,
    // 内部对账用：新老两版余额序列算法并排跑，unit 里逐月逐位比（正式功能不调用）
    _seriesCompare: function (d) {
      var fast = computeRecvPaySeries(d || db);
      var slow = computeRecvPaySeriesSlow(d || db);
      return { fast: fast, slow: slow };
    },
    auditLog: auditLog, logAudit: logAudit, MODULES: MODULES, MODMAP: MODMAP, VL_ACCT: VL_ACCT,
    takeAuditOverflow: takeAuditOverflow, auditKeepInfo: auditKeepInfo, setAuditKeep: setAuditKeep, undo: undo, canUndo: canUndo, undoLabel: undoLabel,
    undoHistory: undoHistory, clearUndo: function () { undoStack.length = 0; },
    incomeStatement: incomeStatement, balanceSheet: balanceSheet, cashFlow: cashFlow,
    incomeStatementRange: incomeStatementRange,
    taxSplit: taxSplit, vatSummary: vatSummary, vatCarry: vatCarry, vatCreditBefore: vatCreditBefore, billVsPurchase: billVsPurchase,
    /* v264：增值税申报表（一般纳税人 21 栏 / 小规模纳税人 3% + 减免），把「销项−进项」
       的简化算法落成一张能对得上申报表栏位的结构。 */
    vatReturn: typeof vatReturn === 'function' ? vatReturn : null,
    /* v280：申报期（什么时候该缴税）。不是勾稽项，只提醒不校验。 */
    vatFilingPeriod: typeof vatFilingPeriod === 'function' ? vatFilingPeriod : null,
    noBillIncomeOf: noBillIncomeOf, noBillRateOf: noBillRateOf, setNoBillRate: setNoBillRate, setNoBillRateDefault: setNoBillRateDefault,
    noBillOn: noBillOn, setNoBillOn: setNoBillOn, noBillRateMap: noBillRateMap, vatNoBillImpact: vatNoBillImpact,
    genVatTax: genVatTax, certifyList: certifyList, certifyInvoice: certifyInvoice, certDaysLeft: certDaysLeft,
    parseRate: parseRate, rateText: rateText, splitGross: splitGross, priceBasis: priceBasis,
    rateSettings: rateSettings, setRateSettings: setRateSettings, partyTaxRate: partyTaxRate,
    isNoBillDoc: isNoBillDoc, linkInvoice: linkInvoice, redInvoice: redInvoice, ticketBookDiff: ticketBookDiff, transitOf: transitOf, setTransit: setTransit, transitList: transitList, materialRate: materialRate, stmtLedger: stmtLedger, stmtConfirm: stmtConfirm, stmtConfirmStats: stmtConfirmStats, stmtLedgerRows: stmtLedgerRows, stmtLedgerText: stmtLedgerText, stmtDiffRows: stmtDiffRows, stmtDiffSummary: stmtDiffSummary, stmtDiffAoa: stmtDiffAoa, stmtFlowMatch: stmtFlowMatch, stmtFlowConfirmPlan: stmtFlowConfirmPlan, stmtDiffTrend: stmtDiffTrend, stmtFlowGap: stmtFlowGap, stmtFlowCross: stmtFlowCross, stmtChronic: stmtChronic, stmtFlowCheckedList: stmtFlowCheckedList, stmtFlowUncheck: stmtFlowUncheck, stmtFlowConfirm: stmtFlowConfirm, stmtImportDiff: stmtImportDiff, stmtLedgerAoa: stmtLedgerAoa, stmtLedgerPkg: stmtLedgerPkg, stmtLedgerMerge: stmtLedgerMerge, invoiceVerified: invoiceVerified, invoiceTaxCheck: invoiceTaxCheck, accountBalance: accountBalance, citHint: citHint, vatYtd: vatYtd, srcSplit: srcSplit, partyInfoOf: partyInfoOf, setPartyInfo: setPartyInfo, noBillAll: noBillAll, isNoBill: isNoBill, setNoBill: setNoBill, expenseToPayable: expenseToPayable, taxKind: taxKind, invoiceDir: invoiceDir, collectedBasis: collectedBasis,
    backupStatus: backupStatus, expenseBreak: expenseBreak, depreciationBreak: depreciationBreak, cashClass: cashClass, cashSection: cashSection,
    fundFlowOf: fundFlowOf, incomeSplit: incomeSplit,
    // v29 标准成本与实际对比
    costStdCompare: costStdCompare, costStdCompareRange: costStdCompareRange, costStdDetail: costStdDetail, costStdDetailRange: costStdDetailRange,
    costByMaterial: costByMaterial, costByMaterialRange: costByMaterialRange,
    costByParty: costByParty, costByPartyRange: costByPartyRange,
    materials: materialList, materialAdd: materialAdd, materialDel: materialDel, materialFind: materialFind,
    cashReality: cashReality, payrollUnpaid: payrollUnpaid,
    markPrepaid: markPrepaid, unmarkPrepaid: unmarkPrepaid, prepaidBook: prepaidBook,
    prepaidTagOf: prepaidTagOf, cashBridge: cashBridge, newLoopBook: newLoopBook,
    claimFlow: claimFlow, claimIncome: claimIncome, unclaimFlow: unclaimFlow, claimPlan: claimPlan, claimApplyMany: claimApplyMany,
    claimHabits: claimHabits, claimHabitOf: claimHabitOf, forgetHabit: forgetHabit, habitKeyOf: habitKeyOf,
    flowTitleSuggest: flowTitleSuggest, flowTitleWithParty: flowTitleWithParty, closeCheck: closeCheck, closeActions: closeActions, dupPairs: dupPairs, originOf: originOf, stmtBookCheck: stmtBookCheck, dunningList: dunningList, logDunning: logDunning, promiseList: promiseList, chaseList: chaseList, payList: payList, payPlan: payPlan, payCalendar: payCalendar, payTermOf: payTermOf, payTermsAll: payTermsAll, setPayTerm: setPayTerm, custTermOf: custTermOf, custTermsAll: custTermsAll, setCustTerm: setCustTerm, claimTargets: claimTargets,
    unclaimedFlows: unclaimedFlows, claimSummary: claimSummary, paidNoFlow: paidNoFlow, recvNoFlow: recvNoFlow, flowClaims: flowClaims,
    backfillPreview: backfillPreview, backfillApply: backfillApply,
    flowDirOf: flowDirOf,
    writeOff: writeOff, undoWriteOff: undoWriteOff, writeOffBook: writeOffBook,
    writeOffSplit: writeOffSplit, writtenOffOf: writtenOffOf,
    staffAdvance: staffAdvance, staffAdvanceOf: staffAdvanceOf, addAdvance: addAdvance,
    amortOf: amortOf, amortPlan: amortPlan, amortShareOf: amortShareOf,
    amortMonthsOf: amortOf, prepaidSplit: prepaidSplit,
    expenseMonthTotal: expenseMonthTotal,
    applyMaterialStd: applyMaterialStd, materialStdCoverage: materialStdCoverage, importMaterials: importMaterials,
    costSegmentOf: costSegmentOf, costStdFromBudget: costStdFromBudget,
    periodOf: periodOf, periodMonths: periodMonths, prevPeriodOf: prevPeriodOf,
    samePeriodLastYear: samePeriodLastYear, trendRange: trendRange,
    cashFlowRange: cashFlowRange, structureRange: structureRange,
    budgetAlertRange: budgetAlertRange, ownerBudget: ownerBudget, ownerBudgetRange: ownerBudgetRange, ownerBudgetTrend: ownerBudgetTrend,
    ownerSnapSave: ownerSnapSave, ownerSnapGet: ownerSnapGet, ownerSnapDel: ownerSnapDel, ownerSnapList: ownerSnapList,
    operatorName: operatorName, setOperator: setOperator, noteBlocked: noteBlocked,
    auditFilter: auditFilter, setAuditFilter: setAuditFilter,
    auditRangeBounds: auditRangeBounds, auditRangeOf: auditRangeOf, inRange: inRange, snapKeyOf: snapKeyOf, snapIsRange: snapIsRange,
    budgetVersions: budgetVersions, budgetVersionNote: budgetVersionNote, ownerSnapCompare: ownerSnapCompare,
    budgetLookup: budgetLookup, todayLine: todayLine,
    partyTagOf: partyTagOf, setPartyTag: setPartyTag, partyTagValues: partyTagValues,
    partyTagSummary: partyTagSummary, partyProfile: partyProfile, PARTY_TAG_DIMS: PARTY_TAG_DIMS,
    creditSummary: creditSummary, partyCreditOf: partyCreditOf, partyCreditList: partyCreditList,
    onePager: onePager, digestText: digestText, digestCompare: digestCompare, packDigestRows: packDigestRows, digestSave: digestSave, digestLog: digestLog, digestLogClear: digestLogClear, digestDel: digestDel, digestForAgent: digestForAgent, bossSheet: bossSheet, dayBook: dayBook, noBillFact: noBillFact, citAddBack: citAddBack, taxProfile: taxProfile, taxSimple: taxSimple, ownerBudgetYoY: ownerBudgetYoY, ownerBudgetYoYRange: ownerBudgetYoYRange, dimSummary: dimSummary,
    ownerHeads: ownerHeads, ownerHead: ownerHead, setOwnerHead: setOwnerHead,
    ownerBudgetView: ownerBudgetView, ownerSnapDiff: ownerSnapDiff, ownerDetail: ownerDetail, budgetAutoRuleName: budgetAutoRuleName,
    quarterRange: quarterRange, ytdRange: ytdRange,
    yearClosed: yearClosed, yearProfit: yearProfit, yearNetProfit: yearNetProfit,
    yearCloseCheck: yearCloseCheck, yearEndClose: yearEndClose, yearEndReopen: yearEndReopen,
    isClosed: isClosed, closeMonth: closeMonth, reopenMonth: reopenMonth, afterCloseState: afterCloseState,
    /* v264：凭证签字锁定 —— 签字 / 封存戳 / 校验 / 解锁，四件事一起挂上来 */
    signMonth: typeof signMonth === 'function' ? signMonth : null,
    unsignMonth: typeof unsignMonth === 'function' ? unsignMonth : null,
    isSealed: typeof isSealed === 'function' ? isSealed : null,
    signatureOf: typeof signatureOf === 'function' ? signatureOf : null,
    verifySeal: typeof verifySeal === 'function' ? verifySeal : null,
    unsealMonth: typeof unsealMonth === 'function' ? unsealMonth : null,
    reconcile: reconcile, reconcileCached: reconcileCached, reportTruth: reportTruth, unlinkedGuide: unlinkedGuide,
    monthReview: monthReview, bizLineProfit: bizLineProfit,
    voucherCheck: voucherCheck, voucherList: voucherList, vlAside: vlAside,
    vlOpeningGross: typeof vlOpeningGross === 'function' ? vlOpeningGross : null,
    voucherKindLabel: typeof voucherKindLabel === 'function' ? voucherKindLabel : null,
    voucherActive: typeof vlActive === 'function' ? vlActive : null,
    voucherPreview: typeof vlPreview === 'function' ? vlPreview : null,
    voucherNoteAck: typeof voucherNoteAck === 'function' ? voucherNoteAck : null,
    voucherAckList: typeof voucherAckList === 'function' ? voucherAckList : null,
    voucherAccounts: typeof voucherAccounts === 'function' ? voucherAccounts : null,
    adjustList: typeof adjustList === 'function' ? adjustList : null,
    adjustOf: typeof adjustOf === 'function' ? adjustOf : null,
    adjustCheck: typeof adjustCheck === 'function' ? adjustCheck : null,
    adjustSave: typeof adjustSave === 'function' ? adjustSave : null,
    adjustDel: typeof adjustDel === 'function' ? adjustDel : null,
    adjustTemplates: typeof adjustTemplates === 'function' ? adjustTemplates : null,
    adjustSubmit: typeof adjustSubmit === 'function' ? adjustSubmit : null,
    adjustApprove: typeof adjustApprove === 'function' ? adjustApprove : null,
    adjustReject: typeof adjustReject === 'function' ? adjustReject : null,
    adjustUnapprove: typeof adjustUnapprove === 'function' ? adjustUnapprove : null,
    adjustStatusOf: typeof adjustStatusOf === 'function' ? adjustStatusOf : null,
    adjustStatusLabel: function (a) {
      var s = typeof adjustStatusOf === 'function' ? adjustStatusOf(a) : 'approved';
      return (typeof ADJ_STATUS_LABEL !== 'undefined' && ADJ_STATUS_LABEL[s]) || s;
    },
    coaList: typeof coaList === 'function' ? coaList : null,
    vlAcctOf: typeof vlAcctOf === 'function' ? vlAcctOf : null,
    coaAdd: typeof coaAdd === 'function' ? coaAdd : null,
    coaDel: typeof coaDel === 'function' ? coaDel : null,
    coaEdit: typeof coaEdit === 'function' ? coaEdit : null,
    coaSetOff: typeof coaSetOff === 'function' ? coaSetOff : null,
    coaImport: typeof coaImport === 'function' ? coaImport : null,
    coaCSV: typeof coaCSV === 'function' ? coaCSV : null,
    coaUsage: typeof coaUsage === 'function' ? coaUsage : null,
    coaKids: typeof coaKids === 'function' ? coaKids : null,
    coaBalance: typeof coaBalance === 'function' ? coaBalance : null,
    coaImpact: typeof coaImpact === 'function' ? coaImpact : null,
    coaReportLine: typeof coaReportLine === 'function' ? coaReportLine : null,
    coaTrialBalance: typeof coaTrialBalance === 'function' ? coaTrialBalance : null,
    coaTrialAoa: typeof coaTrialAoa === 'function' ? coaTrialAoa : null,
    coaMonthAmount: typeof coaMonthAmount === 'function' ? coaMonthAmount : null,
    coaNearestParent: typeof coaNearestParent === 'function' ? coaNearestParent : null,
    coaNextChildCode: typeof coaNextChildCode === 'function' ? coaNextChildCode : null,
    coaOffImpact: typeof coaOffImpact === 'function' ? coaOffImpact : null,
    coaSetOffMany: typeof coaSetOffMany === 'function' ? coaSetOffMany : null,
    coaDelMany: typeof coaDelMany === 'function' ? coaDelMany : null,
    coaDeleteUnused: typeof coaDeleteUnused === 'function' ? coaDeleteUnused : null,
    auxLedger: typeof auxLedger === 'function' ? auxLedger : null,
    voucherCSV: typeof voucherCSV === 'function' ? voucherCSV : null,
    voucherPrintHTML: typeof voucherPrintHTML === 'function' ? voucherPrintHTML : null,
    reportDrill: reportDrill,
    incomeCollected: incomeCollected,
    collectedOf: collectedOf,
    syncCollected: syncCollected,
    syncCollectedAll: syncCollectedAll,
    syncCollectedEveryMonth: syncCollectedEveryMonth,
    afterBatch: afterBatch,
    autoComplete: autoComplete,
    storageInfo: storageInfo,
    allocateCollected: allocateCollected,
    opening: opening,
    emptyTip: emptyTip,
    reconfirmOpening: reconfirmOpening, setOpening: setOpening, openingValue: openingValue,
    importPartyOpening: importPartyOpening,
    latestMonth: latestMonth, bookInfo: bookInfo, initBook: initBook,
    // v11 新增：应收应付管理（统一账龄 / 到期分布 / 周转 / 坏账 / 迁徙 / 对账单 / 催收日历 / 净头寸）
    overdueInfo: overdueInfo, agingBuckets: agingBuckets, dueDistribution: dueDistribution,
    turnover: turnover, badDebtProvision: badDebtProvision, agingMigration: agingMigration,
    partyStatement: partyStatement, collectCalendar: collectCalendar, netPosition: netPosition,
    lastDataMonth: lastDataMonth, balanceSheetRange: balanceSheetRange,
    dueOpenInMonth: dueOpenInMonth, paidInMonth: paidInMonth,
    // v8 新增：期初 / 应收应付 按对账金额批量导入导出 + 实际收付联动
    openingRows: openingRows, importOpening: importOpening,
    arApRows: arApRows, stmtSections: stmtSections, importArAp: importArAp,
    partyReconRows: partyReconRows, importPartyRecon: importPartyRecon,
    partyKey: partyKey, aliasOf: aliasOf, aliases: aliases,
    aliasCountOf: function (name) { var t = normParty(name), n = 0; var al = aliases(); Object.keys(al).forEach(function (k) { if (al[k] === t) n++; }); return n; },
    basis: basis, basisLabel: basisLabel, setBasis: setBasis,
    billVsRevenue: billVsRevenue,
    importStatement: importStatement, stmtCheck: stmtCheck, stmtMonthEnd: stmtMonthEnd, stmtCarryRows: stmtCarryRows,
    shareholderSheet: shareholderSheet, shareholderExtras: shareholderExtras,
    // v100：核销关系（流水 — 核销 — 单据）+ 微信/支付宝账单
    settle: settle, settleFlowPreview: settleFlowPreview, unsettle: unsettle,
    settleByDoc: settleByDoc, settleByFlow: settleByFlow, settleSumByDoc: settleSumByDoc,
    settleList: function (month) {
      var mk = String(month || '').slice(0, 7);
      return settleAliveOf().filter(function (s) { return !mk || String(s.date || '').slice(0, 7) === mk; })
        .map(function (s) {
          return {
            id: s.id, kind: s.kind, kindLabel: SETTLE_KIND_LABEL[s.kind] || s.kind, flowId: s.flowId,
            docType: s.docType, docId: s.docId, amount: round2(+s.amount || 0), date: s.date,
            bizParty: s.bizParty, settleParty: s.settleParty, note: s.note,
            agent: s.kind === 'agent', netting: s.kind === 'netting'
          };
        });
    },
    settleEnsure: settleEnsure, settlesRebuild: settlesRebuild, settleFixAgent: settleFixAgent,
    settleRecon: settleRecon, SETTLE_KIND_LABEL: SETTLE_KIND_LABEL,
    wechatParse: wechatParse, wechatStatus: wechatStatus, wechatImport: wechatImport,
    agentDetails: agentDetails, moneyShort: moneyShort, pctShort: pctShort,
    nextThreeThings: nextThreeThings,
    bookName: function () { return (db.settings && db.settings.bookName) || (db.meta && db.meta.bookName) || ''; },
    importPack: importPack, PACK_SHEETS: PACK_SHEETS, packAoaToRows: packAoaToRows, packKindOf: packKindOf,
    importCashFlow: importCashFlow, cashRowsFromAoa: cashRowsFromAoa, cashDirOf: cashDirOf, CASH_HEAD: CASH_HEAD,
    importOpeningPack: importOpeningPack, openingPackAoaToRows: openingPackAoaToRows, openingSheetKind: openingSheetKind,
    OPENING_HEAD: OPENING_HEAD, OPENING_PACK: OPENING_PACK,
    syncActualFlow: syncActualFlow, removeActualFlow: removeActualFlow, actualFlowOf: actualFlowOf,
    // v14 新增：损益补齐 / 折旧计提
    pnlGap: pnlGap, pnlLinkStatus: pnlLinkStatus, linkPnl: linkPnl, unlinkPnl: unlinkPnl, linkPnlAll: linkPnlAll, linkPnlMany: linkPnlMany, linkDocPnl: linkDocPnl, linkDocPnlMany: linkDocPnlMany,
    depreciationPlan: depreciationPlan, depreciationDone: depreciationDone, depreciationPending: depreciationPending,
    depStartMonth: depStartMonth, depActive: depActive,
    runDepreciation: runDepreciation, undoDepreciation: undoDepreciation,
    // v3.1 新增：收款自动冲销应收
    autoSettle: autoSettleOn, setAutoSettle: setAutoSettle,
    settlePreview: settlePreview,
    openPayablePool: openPayablePool,
    payPayable: payPayable, doPayMany: doPayMany,
    payPreview: payPreview,
    payInMonth: payInMonth,
    importMonthlyRecon: importMonthlyRecon,
    monthlyReconDone: monthlyReconDone,
    copyMonth: copyMonth, copyCount: copyCount,
    settleInMonth: settleInMonth,
    doPay: doPay,
    revertPay: revertPay,
    openCustomers: openCustomers,
    duplicateRecord: duplicateRecord,
    dataQuality: dataQuality,
    invoiceNoExists: invoiceNoExists,
    payExpense: payExpense, budgetAlert: budgetAlert, bankMatch: bankMatch,
    budgetActual: budgetActual, budgetActualOf: budgetActualOf, budgetAutoActual: budgetAutoActual,
    forecastAccuracy: forecastAccuracy,
    // v4 新增：月结向导 / 收付款批量导入 / 常用单据模板
    wizardState: wizardState, stmtCoverage: stmtCoverage, stmtClearedGap: stmtClearedGap, stmtPaidInfo: stmtPaidInfo, stmtPartyDocs: stmtPartyDocs, wizardTick: wizardTick, wizardReset: wizardReset, wizardDefs: WIZ_DEF,
    batchDocImport: batchDocImport, docSig: docSig, normDate: normDate, parseAmt: parseAmt,
    templates: templates, addTemplate: addTemplate, removeTemplate: removeTemplate,
    useTemplate: useTemplate, recentCombos: recentCombos, partyOptions: partyOptions,
    settleInMonth: settleInMonth, payInMonth: payInMonth, applySettlement: applySettlement,
    settleFlat: settleFlat, settleDiff: settleDiff, diffBook: diffBook, diffSplit: diffSplit,
    taxLedger: taxLedger, newReceiptGuard: newReceiptGuard, settleBaseOf: settleBaseOf,
    diffSettings: diffSettings, setDiffSettings: setDiffSettings, undoDiff: undoDiff,
    settleTargets: settleTargets, flowBatch: flowBatch, smartMatch: smartMatch,
    statementBatches: statementBatches, undoStatementBatch: undoStatementBatch,
    rateOptions: rateOptions, rateDefaults: rateDefaults, setRateOptions: setRateOptions, contraSettle: contraSettle, contraCandidates: contraCandidates,
    netting: netting, nettingPreview: nettingPreview, nettingPool: nettingPool, nettingLog: nettingLog, unNetting: unNetting,
    accountList: accountList, accountNames: accountNames, accountKindOf: accountKindOf,
    setAccount: setAccount, delAccount: delAccount, accountBalanceByKind: accountBalanceByKind,
    uninvoicedList: uninvoicedList,
    accountOpening: accountOpening, setAccountOpening: setAccountOpening,
    bankStmtBalance: bankStmtBalance, setBankStmt: setBankStmt, bankReconSheet: bankReconSheet,
    markCleared: markCleared, bookBalanceOfAccount: bookBalanceOfAccount,
    revertSettlement: revertSettlement, rebuildRecvPaySeries: rebuildRecvPaySeries,
    rebuildAllSeries: rebuildAllSeries, rebaseCashSeries: rebaseCashSeries,
    receivablePool: openReceivablePool,
    // v96：本地同步（文件夹自动备份）
    syncConfig: syncConfig, setSyncConfig: setSyncConfig, syncDue: syncDue,
    markSynced: markSynced, backupFileName: backupFileName, backupsToPrune: backupsToPrune,
    inspectBackup: inspectBackup, syncStatusText: syncStatusText, syncWizard: syncWizard,
    // v208：云备份（Cloudflare 免费空间 · 端到端加密）
    cloudCfg: cloudCfg, cloudSetCfg: cloudSetCfg, cloudPassOk: cloudPassOk,
    cloudAuth: cloudAuth, cloudEncrypt: cloudEncrypt, cloudDecrypt: cloudDecrypt,
    cloudPush: cloudPush, cloudPull: cloudPull, cloudMeta: cloudMeta,
    cloudStatusText: cloudStatusText, cloudUrl: cloudUrl,
    // v242：多用户账本（B 档 · Worker + D1）—— 登录 / 角色 / 增量同步 / 审计 / 快照
    muCfg: muCfg, muSetCfg: muSetCfg, muLoggedIn: muLoggedIn, muUrl: muUrl,
    muSignup: muSignup, muLogin: muLogin, muLogout: muLogout, muChangePassword: muChangePassword, muStatusText: muStatusText,
    // v245：邮箱验证码 / 找回密码
    muConfig: muConfig, muSendSignupCode: muSendSignupCode, muForgotPassword: muForgotPassword, muResetPassword: muResetPassword,
    muBooks: muBooks, muCreateBook: muCreateBook, muBindBook: muBindBook,
    // v247：换到另一本云端账（清空本机、整本以云端为准）+ 账套级配置同步
    muJoinBook: muJoinBook, muBookLocal: muBookLocal, muBookSet: muBookSet, muHashVal: muHashVal,
    muMembers: muMembers, muAddMember: muAddMember, muDelMember: muDelMember,
    muSetMemberRole: muSetMemberRole, muTransferOwner: muTransferOwner, muLogoutAll: muLogoutAll, muAudit: muAudit,
    muRoles: muRoles, muSetRole: muSetRole,
    // v251：能力指纹（判断自定义角色模板是否变了，变了要清游标重拉）
    muCfgKey: muCfgKey,
    muHash: muHash, muDiff: muDiff, muApplySnap: muApplySnap, muPush: muPush, muPull: muPull, muSync: muSync,
    muSnapshots: muSnapshots, muRestoreSnapshot: muRestoreSnapshot, muSaveSnapshot: muSaveSnapshot,
    // v241：本机大容量库（IndexedDB）扩容 + 兜底（含单测用的裸函数）
    idbOK: idbOK, idbRecover: idbRecover, idbShadowSave: idbShadowSave, idbShadowNow: idbShadowNow,
    idbOnlySave: idbOnlySave, idbDelBook: idbDelBook, storageTier: storageTier,
    _idb: { open: idbOpenData, put: idbPut, get: idbGet, del: idbDel, all: idbAll, snapshot: idbSnapshotRow, onlyKey: idbOnlyKey },
    /* v291：会计严谨性 —— 准则适用性 / 纳税调整 / 报表附注 / 前期差错 / 附加税费明细 */
    standardKey: standardKey, standardInfo: standardInfo, setStandard: setStandard,
    standardIndustries: standardIndustries, stdClassify: stdClassify, standardCheck: standardCheck,
    STD_INFO: STD_INFO,
    surtaxHalfOn: surtaxHalfOn, effectiveSurtaxRate: effectiveSurtaxRate, cityTaxRate: cityTaxRate,
    surtaxDetail: surtaxDetail,
    priorChanges: priorChanges, addPriorChange: addPriorChange, delPriorChange: delPriorChange,
    taxAdjust: taxAdjust, taxManualList: taxManualList, addTaxManual: addTaxManual, delTaxManual: delTaxManual,
    TAX_ADJ_KIND: TAX_ADJ_KIND,
    reportNotes: reportNotes, reportNotesText: reportNotesText,
    invMethodName: invMethodName, residualRate: residualRate,
    _internal: { generateMonth: generateMonth, freshDB: freshDB, seedInto: seedInto }
  };
})();
