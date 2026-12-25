/* ============================================================
 * 财务工作台 — 数据层（core）
 * 纯浏览器、无依赖；所有数据存 localStorage
 * ============================================================ */
window.FB = (function () {
  'use strict';

  /* ---------- 常量 ---------- */
  var MONTH_START = '2025-01';   // 会被 rebuildMonths() 按实际数据改写
  var MONTH_END_BASE = '2026-12';    // 默认展示到该月，实际范围随录入数据自动扩展
  var MONTH_END = MONTH_END_BASE;
  var DATA_END = '2026-08';          // 内置演示数据截止月
  var STORE_KEY = 'FIN_WORKBENCH_V2';
  // P-3：记录按模块分片存，改一个模块只重写它自己那一片（原来的做法是整库 300KB+ 全量重写）
  // P2-2 多账套：每套账用独立的 key 前缀；'main' 沿用老 key，老用户数据零迁移
  var BOOKS_KEY = STORE_KEY + '::books';
  var CUR_KEY = STORE_KEY + '::cur';
  var curBook = 'main';
  function bookKey() { return curBook === 'main' ? STORE_KEY : STORE_KEY + '::b::' + curBook; }
  function metaKey() { return bookKey() + '::meta'; }
  function recPrefix() { return bookKey() + '::rec::'; }
    var VERSION = 269;  //v269：科目余额表可导出 Excel（封面+目录+明细+按报表行汇总两个 sheet）与 A4 打印（只印这张表、带借贷合计与页码落款）；顺带修掉负数金额显示成「−−34,062.00」； v268：科目自定义三件事更好用——新增可选上级并自动取下一个子编码、编码实时校验（重名/格式/上级是否存在/会进报表哪一行）、支持任意层级子科目与归类继承；停用前先预览影响（几张凭证/多少钱/最近哪月/有无子科目）并可批量停用启用；删除拒绝时直接教你去停用，另有批量删除与「一键清理未使用」； v267：科目表「所见即所得」——科目余额表（含当月发生/累计余额/进报表哪一行/看明细）、按报表行汇总、改归类实时预览、调整凭证记账前预览报表变动； v266：科目表自定义能力增强（编辑改名/改归类/备注、停用启用、多级子科目、批量导入、导出CSV、用量统计）； v261：回看单据把月份表往回扩时 prevBalOf 的「上月余额」改取期初（fuzz 撞出的假差）；v262：撤销后 syncCollected 清当月缓存，回款分摊不回写；v263：vatSummary 按 settings.taxpayer 分小规模/一般纳税人（默认一般）；v264：凭证签字锁定（签字/封存戳/校验/解锁）+ 增值税申报表 vatReturn 挂上窗口 + fuzz 补关账/重开/调整凭证审核流；v265：侧栏补上科目表 / 辅助核算 / 增值税申报表 三个入口（v256/v264 的能力原来只在数据层，界面上找不到）
  // v56：付款日历（本月每一天要付几笔、多少；逾期与没定到期日单列）
  // v55：供应商账期 + 一周付款计划（哪天付谁、付多少；没填到期日的按账期推）
  // v54：该付名单（按供应商聚合，先付谁有先后：逾期最久 → 快到期 → 金额大的）
  // v53：该催名单（逾期够久、还一次没催过 / 老久没催 —— 该开口了）
  // v52：承诺回款跟踪（承诺日到了没回款，自动进今天条和待办）
  // v51：体检能开药（催收清单/一键计提/一键认领）+ 催收记录


  /* ---------- 工具 ---------- */
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function round100(n) { return Math.round(n / 100) * 100; }
  // 金额统一按「分」精度收敛，避免 0.1 累加出 0.30000000000000004 这类浮点噪声
  function round2(n) {
    if (n == null || isNaN(n)) return 0;
    return Math.round((+n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100;
  }

  function monthAbs(m) { return (+m.slice(0, 4)) * 12 + (+m.slice(5, 7)) - 1; }
  function monthStr(i) { var y = Math.floor(i / 12), mm = i % 12 + 1; return y + '-' + pad2(mm); }
  /* v176：月份入参的单点归一。上游可能传 'YYYY-MM'、'YYYY-MM-DD'、'YYYY-MM-DD HH:mm'，
     以前每个函数各写一段 slice(0,7)，谁漏了谁就出 v175 那种「首月整月被跳过」。 */
  function monthKey(v) { return String(v == null ? '' : v).slice(0, 7); }
  /* 区间入参：归一 + 保证 from <= to；只给了一端，另一端按账期两端补（沿用 incomeStatementRange 的老口径）。
     两端都空 → 返回空区间（调用方按自己的空态处理，不擅自当成全年）。 */
  function monthRange(from, to) {
    var lo = monthKey(from), hi = monthKey(to);
    if (!lo && !hi) return { from: '', to: '' };
    if (!lo) lo = MONTHS[0] || '';
    if (!hi) hi = MONTHS[MONTHS.length - 1] || hi;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    return { from: lo, to: hi };
  }

  // 月份范围：默认 MONTH_START..MONTH_END_BASE，但只要录入过范围外的数据就自动向两侧扩展
  var MONTHS = [];
  function rebuildMonths() {
    // 账套启用月（初始化时设定）：新账套不该显示建账之前的空月份。
    // 老数据没有这个字段，按原逻辑走。
    var bs = (db && db.meta && /^\d{4}-\d{2}$/.test(String(db.meta.bookStart || ''))) ? db.meta.bookStart : '';
    var lo = bs ? monthAbs(bs) : monthAbs(MONTH_START);
    var hi = monthAbs(MONTH_END_BASE);
    if (db && db.records) {
      Object.keys(db.records).forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          var d = String(r.date || '');
          if (d.length < 7) return;
          var mm = d.slice(0, 7);
          if (!/^\d{4}-\d{2}$/.test(mm)) return;
          var a = monthAbs(mm);
          if (a < lo) lo = a;
          if (a > hi) hi = a;
        });
      });
    }
    if (hi < lo) hi = lo + 11;          // 启用月晚于默认展示末尾时，至少给 12 个月
    MONTHS.length = 0;
    for (var i = lo; i <= hi; i++) MONTHS.push(monthStr(i));
    // 起点也要跟着数据走：资金余额序列、近 N 月趋势都按 MONTH_START 起算，
    // 只扩尾巴不扩头的话，录入 2023 年的账会「余额算不出来、勾稽第 3 项永远红」。
    MONTH_START = MONTHS[0];
    MONTH_END = MONTHS[MONTHS.length - 1];
    _bookStartBase = monthStr(lo);
    /* v167：重建月份 = 换了账套或改了启用月，回看区跟着重来 ——
       不清的话，切到另一本账后「上个月」会被误判成只读，写不进去。 */
    _peeked = {};
    return MONTHS;
  }

  /* v176：完整日期也认 —— 以前 '2026-12-01' 查不到索引，连带 mShift / balanceOf 全当「没有这个月」。 */
  function mIdx(m) { return MONTHS.indexOf(typeof m === 'string' && m.length > 7 ? m.slice(0, 7) : m); }

  /* ---------- v166：建账月之前「只看不记」 ----------
     以前到了启用月，上一月按钮直接灰掉，没有一个字说明为什么 —— 跨年建账的人想回看
     建账前那几个月（对账、抄上年余额）根本没有入口。
     现在允许往前最多 3 个月：月份表前面临时补上，只读（addRecord 会拦），
     余额序列在建账月之前一律记 0（那时账套还不存在，把期初当成「早就有的余额」是错的）。 */
  /* 注意：不能退回到 MONTHS[0] —— 回看会把 MONTHS[0] 往前推，用它当基准就会越推越远（无限回看）。
     rebuildMonths 里把当时算出来的起点记在 _bookStartBase，回看不动它。 */
  var _bookStartBase = '';
  function bookStartMonth() {
    var bs = (db && db.meta && /^\d{4}-\d{2}$/.test(String(db.meta.bookStart || ''))) ? String(db.meta.bookStart) : '';
    return bs || _bookStartBase || MONTHS[0] || MONTH_START;
  }
  /* v169：把启用月往前挪 —— 回看区里那些月份的单据本来就是导入的历史数据，
     挪过来只是让它们「可补新单」，不复制、不重算，余额口径不变。 */
  function setBookStart(mm) {
    mm = String(mm || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mm)) return { ok: false, msg: '月份格式不对' };
    var cur = bookStartMonth();
    if (mm >= cur) return { ok: false, msg: '只能往前挪（现在是 ' + cur + '）' };
    if (!db.meta) db.meta = {};
    db.meta.bookStart = mm;
    rebuildMonths();
    try { logAudit('bookStart', '账套启用月', null, { month: mm, note: '从 ' + cur + ' 提到 ' + mm }); } catch (e) { }
    try { save(true); } catch (e) { }
    return { ok: true, from: cur, to: mm };
  }

  function peekFloor() { return monthAbs(bookStartMonth()) - 3; }
  function canPeekBack() { return MONTHS.length > 0 && monthAbs(MONTHS[0]) > peekFloor(); }
  /* v167：回看区里这个月到底有没有单 —— 导入过历史数据的账套，回看月不是空的，
     不说明白会让人以为「这个月账没了」。 */
  var REC_LABEL = { income: '收入', expense: '费用', fund: '资金', receivable: '应收', payable: '应付',
    collect: '收款', asset: '资产', tax: '税费', invoice: '发票', payroll: '工资', budget: '预算', forecast: '预测' };
  /* v168：回看区「已有 N 张单据」点开看是哪几张（只读，点行能开原单） */
  function monthRecs(month) {
    var mm = String(month || '').slice(0, 7), out = [];
    /* 不写死分类：db.records 里有什么就数什么（新加模块不用回来改这里） */
    Object.keys((db && db.records) || {}).forEach(function (k) {
      ((db.records && db.records[k]) || []).forEach(function (r) {
        if (!r || String(r.date || '').slice(0, 7) !== mm) return;
        out.push({
          id: r.id, kind: k, name: REC_LABEL[k] || k,
          date: r.date, party: r.party || r.name || '', title: r.title || '',
          amount: Math.round((+r.amount || 0) * 100) / 100,
          status: r.status || '已完成', void: r.status === '已作废'
        });
      });
    });
    out.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)); });
    return out;
  }

  function monthRecCount(month) {
    var n = 0, kinds = [];
    Object.keys((db && db.records) || {}).forEach(function (k) {
      var c = (db.records[k] || []).filter(function (r) {
        return String(r.date || '').slice(0, 7) === month && r.status !== '已作废';
      }).length;
      if (c > 0) { n += c; kinds.push({ k: k, name: REC_LABEL[k] || k, n: c }); }
    });
    kinds.sort(function (a, b) { return b.n - a.n; });
    return { n: n, kinds: kinds, text: kinds.slice(0, 3).map(function (x) { return x.name + ' ' + x.n; }).join('、') };
  }

  /* 真正「回看补出来的」月份（只读区）。只有这些月拦写入 ——
     建账前一个月手工补单是常见做法（月初建账、月底把上月单据补进来），那种不该拦。 */
  var _peeked = {};
  function isPeekMonth(mm) { return !!_peeked[mm]; }
  function extendMonthsBack(n) {
    n = n || 1;
    var lo = monthAbs(MONTHS[0]), floor = peekFloor();
    var can = Math.min(n, Math.max(0, lo - floor));
    if (!can) return 0;
    for (var i = 0; i < can; i++) { lo -= 1; MONTHS.unshift(monthStr(lo)); _peeked[monthStr(lo)] = true; }
    MONTH_START = MONTHS[0];
    return can;
  }

  /* v95：core 里有几处「不传月份就按当月算」，原先调的是 thisMonth() —— 而它从来没被定义过。
     也就是说 bankReconSheet(d) / uninvoicedList() 这类不传参的默认调用一进去就 ReferenceError，
     平时因为界面总是显式传月份，谁也没发现。这里补上真身：按本地时区算当月。 */
  function thisMonth() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
  }
  function mLabel(m) { var p = m.split('-'); return p[0] + '年' + (+p[1]) + '月'; }

  /* v95：银行/开票软件导出的 CSV 十有八九是 GBK（Excel 另存也常是）。
     以前一律按 UTF-8 解，中文全变乱码，用户只会觉得「这软件读不懂我的文件」。
     这里做三级兜底：严格 UTF-8 → GB18030 → 宽松 UTF-8（保证不抛）。
     返回 enc 供界面提示「已按 GBK 解码」，别让用户以为是我们猜错了。 */
  function decodeBytes(u8) {
    var bytes = (u8 instanceof Uint8Array) ? u8 : new Uint8Array(u8 || []);
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), enc: 'utf-8' };
    } catch (e) { }
    try {
      var t = new TextDecoder('gb18030').decode(bytes);
      return { text: t, enc: 'gb18030' };
    } catch (e2) { }
    return { text: new TextDecoder('utf-8').decode(bytes), enc: 'utf-8?' };
  }
  function mShort(m) { return (+m.split('-')[1]) + '月'; }
  // 纯算术的「上个月」：mShift 会被账套月份表的首尾夹住，第 1 个月拿不到真正的上月末
  function mPrevRaw(m) { return mShiftRaw(m, -1); }      // v176：算术只留 mShiftRaw 一份
  /* v125：真正往后挪一个月，不受账套区间夹断（mShift 会 clamp 到最后一个月）。
     关完账要看「下个月」，账套最后一月再往后就没有了，用它判断。 */
  function mNextRaw(m) { return mShiftRaw(m, 1); }
  function mShift(m, n) {
    var i = clamp(mIdx(m) + n, 0, MONTHS.length - 1);
    return MONTHS[i];
  }
  /* v175：不夹到账期的月份移位。同比/环比专用。
     mShift 会把月份夹到 MONTHS 两端 —— 账套首月查「上月」/「去年同月」拿回的是本月自己，
     环比变 0%、同比变 0%，看着像「持平」，其实是根本没有可比月份。
     纯算术移位得到账期外的月份，total()/monthFigures() 读不到记录自然是 0，change() 就显示「—」。 */
  function mShiftRaw(m, n) {
    return monthStr(monthAbs(m) + n);
  }
  function mYear(m) { return +m.slice(0, 4); }
  function mMonth(m) { return +m.slice(5, 7); }
  function daysInMonth(m) {
    var y = mYear(m), mm = mMonth(m);
    return new Date(y, mm, 0).getDate();
  }

  /* ---------- 格式化 ---------- */
  function num(n, d) {
    if (n == null || isNaN(n)) return '0';
    d = d || 0;
    return (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toLocaleString('zh-CN', {
      minimumFractionDigits: d, maximumFractionDigits: d
    });
  }
  function money(n, d) {
    if (d == null) return '¥' + num(Math.round(n || 0));
    return '¥' + num(n || 0, d);
  }
  function wan(n, d) {
    var v = (n || 0) / 10000;
    if (Math.abs(v) >= 100) return num(v, 0) + '万';
    return num(v, d == null ? 1 : d) + '万';
  }
  function pct(n, d) { return num((n || 0) * 100, d == null ? 1 : d) + '%'; }
  function signed(n, d) { return (n >= 0 ? '+' : '') + num(n, d); }

  /* ---------- 状态 ---------- */
  var STATUS = {
    '已完成': { cls: 'done', tone: 'done' },
    '处理中': { cls: 'doing', tone: 'doing' },
    '待审核': { cls: 'todo', tone: 'todo' },
    '待核验': { cls: 'todo', tone: 'todo' },
    '未开始': { cls: 'void', tone: 'void' },
    '已作废': { cls: 'void', tone: 'void' },
    '已核销': { cls: 'void', tone: 'void' }
  };
  function statusCls(s) { return (STATUS[s] || { cls: 'void' }).cls; }

  /* ---------- 模块定义 ---------- */
  /* 通用字段（顺序即默认列顺序） */
  function baseFields() {
    return [
      { k: 'date', label: '业务日期', type: 'date', show: 1, req: 1, width: '106px' },
      { k: 'title', label: '业务事项', type: 'text', show: 1, req: 1, width: '' },
      { k: 'party', label: '业务对象/部门', type: 'text', show: 1, req: 0, width: '' },
      { k: 'dim', label: '业务维度', type: 'select', show: 1, req: 0, width: '104px' },
      { k: 'amount', label: '金额/指标', type: 'money', show: 1, req: 1, width: '112px' },
      { k: 'status', label: '状态', type: 'select', show: 1, req: 0, width: '92px' }
    ];
  }

  var MODULES = [
    {
      k: 'overview', name: '财务总览', badge: '总', kind: 'overview',
      sub: '收支、支出、利润、资金、应收应付一站式经营分析',
      trendTitle: '收支利润趋势', trendSub: '收入、经营支出与利润联动分析',
      structTitle: '收入结构分布', structSub: '按收入类别汇总当月贡献', structField: 'dim'
    },
    {
      k: 'income', name: '收入管理', badge: '收',
      sub: '零星/手工确认的收入；客户对账单走「应收账款 → 月度对账单导入」',
      trendTitle: '收入管理月度趋势', trendSub: '近 6 个月金额变化',
      structTitle: '当月结构分析', structSub: '按主营业务维度汇总', structField: 'dim',
      trendMode: 'sum',
      fields: [
        { k: 'collected', label: '回款金额', type: 'money', show: 0, req: 0 },
        // v70：有的收入开票、有的不开票 —— 原来只能按客户整户标，同一客户两笔业务没法分开
        { k: 'noBill', label: '开票情况', type: 'select', show: 1, req: 0, options: ['开票', '不开票'] },
        { k: 'actualIn', label: '实际到账金额', type: 'money', show: 1, req: 0 },
        { k: 'linkedPnl', label: '损益联动', type: 'text', show: 1, req: 0 },
        { k: 'contract', label: '合同编号', type: 'text', show: 0, req: 0 },
        { k: 'target', label: '月度目标', type: 'money', show: 0, req: 0 }
      ]
    },
    {
      k: 'receivable', name: '应收账款', badge: '应',
      sub: '应收余额、账龄结构、逾期客户与回款风险分析',
      trendTitle: '应收账款月度趋势', trendSub: '近 6 个月余额变化',
      structTitle: '当月结构分析', structSub: '按逾期天数（约定日算起）', structField: 'ageBucket',
      trendMode: 'balance',
      fields: [
        { k: 'openAmt', label: '未收余额', type: 'money', show: 0, req: 0 },
        { k: 'writtenOff', label: '已核销', type: 'money', show: 0, req: 0 },
        // v71：客户说已经付了、钱还没到账 —— 这部分不再算逾期、不上催收名单
        { k: 'transitAmt', label: '在途金额', type: 'money', show: 0, req: 0 },
        // v68：这个字段原来可填，但逾期天数一直按「到期日 − 月末」现算，存进去的值没人读 ——
        // 填了不改数，是最伤信任的一种假输入。改成隐藏（老数据保留，仅作历史字段）。
        { k: 'ageDays', label: '账龄(天)', type: 'number', show: 0, req: 0 },
        { k: 'dueDate', label: '约定回款日', type: 'date', show: 0, req: 0 },
        { k: 'customer', label: '客户名称', type: 'text', show: 0, req: 0 }
      ]
    },
    {
      k: 'collect', name: '应收催收', badge: '催',
      sub: '逾期提醒、催收动作与回款承诺跟踪',
      trendTitle: '应收催收月度趋势', trendSub: '近 6 个月回款变化',
      structTitle: '当月结构分析', structSub: '按催收轮次汇总', structField: 'round',
      trendMode: 'sum',
      fields: [
        { k: 'recovered', label: '已催回金额', type: 'money', show: 0, req: 0 },
        /* v88：指南「收付款时说一句：这笔有没有票」，原来只有收入/应付单能标开票，
           收到的这笔钱本身没法标，票和钱两条线就对不上。这里逐笔标。 */
        { k: 'ticket', label: '开票情况', type: 'select', show: 1, req: 0, options: ['有票', '没票', '部分开票'] },
        /* v88 指南 5.3：开票时客户随手把税钱一起打过来（货款 11300 + 税点 1300 = 打 12600）。
           这笔税不冲货款，单独记进税费台账；勾「并入货款」才当货款冲。 */
        { k: 'taxExtra', label: '税点另收', type: 'money', show: 1, req: 0 },
        { k: 'taxExtraNotOffset', label: '税点是否冲货款', type: 'select', show: 1, req: 0, options: ['不冲货款（单独记）', '并入货款'] },
        { k: 'round', label: '催收轮次', type: 'select', show: 1, req: 0, options: ['第1轮', '第2轮', '第3轮', '第4轮'] },
        { k: 'promiseDate', label: '承诺回款日', type: 'date', show: 0, req: 0 },
        { k: 'ageDays', label: '逾期天数', type: 'number', show: 0, req: 0 },
        { k: 'linkId', label: '关联收入', type: 'text', show: 0, req: 0 }
      ]
    },
    {
      k: 'payable', name: '应付账款', badge: '付',
      sub: '供应商应付、到期计划与付款节奏统筹',
      trendTitle: '应付账款月度趋势', trendSub: '近 6 个月余额变化',
      structTitle: '当月结构分析', structSub: '按主要业务维度汇总', structField: 'dim',
      trendMode: 'balance',
      fields: [
        { k: 'openAmt', label: '未付余额', type: 'money', show: 0, req: 0 },
        { k: 'writtenOff', label: '已核销', type: 'money', show: 0, req: 0 },
        // v70：供应商也有开票 / 不开票两种（收据、白条采购）
        { k: 'noBill', label: '开票情况', type: 'select', show: 1, req: 0, options: ['开票', '不开票'] },
        { k: 'paid', label: '已支付金额', type: 'money', show: 0, req: 0 },
        /* v88 指南 5.3：供应商要税点才开票时，我们另给的那笔税钱（10000 货款 + 1300 税点 = 付 11300）
           也不冲货款，单独进税费台账「另外付出」那一侧。 */
        { k: 'taxExtra', label: '税点另付', type: 'money', show: 1, req: 0 },
        { k: 'taxExtraNotOffset', label: '税点是否冲货款', type: 'select', show: 1, req: 0, options: ['不冲货款（单独记）', '并入货款'] },
        { k: 'dueDate', label: '到期日', type: 'date', show: 1, req: 0 },
        { k: 'supplier', label: '供应商', type: 'text', show: 0, req: 0 }
      ]
    },
    {
      k: 'expense', name: '费用报销', badge: '费',
      sub: '费用申请、审核、报销与部门费用结构分析',
      trendTitle: '费用报销月度趋势', trendSub: '近 6 个月金额变化',
      structTitle: '当月结构分析', structSub: '按主要业务维度汇总', structField: 'dim',
      trendMode: 'sum',
      fields: [
        { k: 'applicant', label: '报销人', type: 'text', show: 0, req: 0 },
        // v41：部门费用要能归到部门，这个字段以前没有 —— 费用报销的「部门」只能靠 seed 硬塞，
        // 手录的费用永远落在「未指定部门」，责任预算里的「部门费用」那一列就永远是 0。
        { k: 'owner', label: '责任部门', type: 'text', show: 0, req: 0 },
        // v72：这个字段一直是 show:0 —— 利润表按它分营业成本/销售/管理/研发/财务/营业外，
        // 但用户在表单里根本填不到，于是所有费用（含对账单导入的采购货款）全落进管理费用，
        // 毛利永远是 0。改成可见，并补齐「营业成本 / 其他业务支出」两个口径。
        { k: 'budgetItem', label: '费用归属', type: 'select', show: 1, req: 0,
          options: ['营业成本', '销售费用', '管理费用', '研发费用', '财务费用', '营业外支出', '其他业务支出'] },
        { k: 'invoiceNo', label: '发票张数', type: 'number', show: 0, req: 0 },
        // v43-3：借支 / 报销冲抵。借支笔 amount=0、advance=借出的钱（只动现金不进退费）；
        // 报销笔 amount=实际费用、offset=冲抵借支（这部分不再产生现金流出）。
        { k: 'advance', label: '借支金额', type: 'money', show: 0, req: 0 },
        { k: 'offset', label: '冲抵借支', type: 'money', show: 0, req: 0 },
        // v43-4：待摊月数。空/1 = 当月一次性进费用；≥2 = 按月平均摊；0 = 押金，不摊、挂资产。
        { k: 'amortMonths', label: '摊销月数', type: 'number', show: 0, req: 0 },
        { k: 'actualOut', label: '实际付款金额', type: 'money', show: 1, req: 0 },
        { k: 'linkedPnl', label: '损益联动', type: 'text', show: 1, req: 0 }
      ]
    },
    {
      k: 'fund', name: '资金管理', badge: '资',
      sub: '账户余额、资金流入流出与头寸集中管理',
      trendTitle: '资金管理月度趋势', trendSub: '近 6 个月余额变化',
      structTitle: '当月结构分析', structSub: '按主要业务账户汇总', structField: 'party',
      trendMode: 'balance',
      fields: [
        { k: 'direction', label: '收支方向', type: 'select', show: 0, req: 1, options: ['流入', '流出'] },
        // 显式现金流分类：填了就以它为准，不填才回落到按 title 关键词猜（见 cashClass）
        { k: 'cashFlow', label: '现金流项目', type: 'select', show: 0, req: 0, options: ['经营', '投资', '筹资'] },
        { k: 'account', label: '账户', type: 'text', show: 1, req: 0, hint: '不填按「基本户」算' }
      ]
    },
    {
      k: 'forecast', name: '现金预测', badge: '预',
      sub: '未来 30 天现金流入流出预测与头寸缺口预警',
      trendTitle: '现金预测月度趋势', trendSub: '近 6 个月预测净流入',
      structTitle: '当月预测结构', structSub: '按预测项目绝对金额汇总', structField: 'dim',
      trendMode: 'sum',
      fields: [
        { k: 'horizon', label: '预测口径', type: 'select', show: 1, req: 0, options: ['未来7天', '未来15天', '未来30天', '未来60天'] },
        { k: 'confidence', label: '可信度', type: 'percent', show: 0, req: 0 }
      ]
    },
    {
      k: 'budget', name: '预算管理', badge: '算',
      sub: '预算下达、执行、偏差与责任部门闭环',
      trendTitle: '预算执行月度趋势', trendSub: '近 6 个月预算与实际发生',
      structTitle: '当月结构分析', structSub: '按预算科目执行率', structField: 'dim',
      trendMode: 'budget',
      fields: [
        { k: 'budgetAmt', label: '预算金额', type: 'money', show: 1, req: 0 },
        { k: 'actualAmt', label: '实际发生（手填）', type: 'money', show: 0, req: 0 },
        { k: 'actualMode', label: '取数方式', type: 'select', show: 0, req: 0, options: ['auto', 'manual'] },
        { k: 'owner', label: '责任部门', type: 'text', show: 0, req: 0 }
      ]
    },
    {
      k: 'asset', name: '固定资产', badge: '固',
      sub: '资产台账、折旧计提与净值结构分析',
      trendTitle: '固定资产月度趋势', trendSub: '近 6 个月净值变化',
      structTitle: '当月结构分析', structSub: '按资产类别汇总净值', structField: 'category',
      trendMode: 'sum',
      fields: [
        { k: 'assetName', label: '资产名称', type: 'text', show: 1, req: 0 },
        { k: 'category', label: '资产类别', type: 'select', show: 0, req: 0, options: ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'] },
        { k: 'original', label: '资产原值', type: 'money', show: 0, req: 0 },
        { k: 'dep', label: '累计折旧', type: 'money', show: 0, req: 0 },
        { k: 'life', label: '折旧年限', type: 'number', show: 0, req: 0 },
        { k: 'budgetItem', label: '费用归属', type: 'select', show: 1, req: 0, options: ['管理费用', '营业成本', '销售费用', '研发费用'] },
        { k: 'assetState', label: '资产状态', type: 'select', show: 1, req: 0, options: ['正常', '停用', '已处置'] },
        { k: 'disposedAt', label: '处置日期', type: 'date', show: 1, req: 0 }
      ]
    },
    {
      k: 'tax', name: '税务管理', badge: '税',
      sub: '税额计提、申报缴纳与税负结构分析',
      trendTitle: '税务管理月度趋势', trendSub: '近 6 个月应纳税额',
      structTitle: '当月结构分析', structSub: '按税种汇总', structField: 'taxType',
      trendMode: 'sum',
      fields: [
        // v70：税种改可输入（房产税、残保金、环保税这些原来只能塞「其他」，税负结构就失真了）
        { k: 'taxType', label: '税种', type: 'combo', show: 1, req: 0, options: ['增值税', '企业所得税', '附加税费', '印花税', '个人所得税', '房产税', '土地使用税', '残疾人就业保障金'] },
        { k: 'taxAmt', label: '应纳税额', type: 'money', show: 0, req: 0 },
        { k: 'paid', label: '已缴纳', type: 'money', show: 0, req: 0 },
        /* v88 指南 5.3：交税要记「上缴」这一条，不能记成「支出」——
           记成支出会把利润再砍一刀（税已经从利润里扣过了）。
           这里给每张税单标「计提 / 上缴」，税费台账只拿「上缴」的去减「手上压着」。 */
        { k: 'isRemit', label: '税单性质', type: 'select', show: 1, req: 0, options: ['计提', '上缴'] },
        { k: 'taxRate', label: '税率', type: 'percent', show: 0, req: 0 }
      ]
    },
    {
      k: 'invoice', name: '发票管理', badge: '票',
      sub: '销项 / 进项发票台账与税额核对，与应收收入各自独立',
      trendTitle: '发票管理月度趋势', trendSub: '近 6 个月开票金额',
      // v66：原来按「发票类型」汇总，可基本模式里没人填类型，图上永远只有一根「未分类」。
      // 改按进销项拆，起码能一眼看出这个月开了多少、收了多少票。
      structTitle: '当月结构分析', structSub: '按进销项汇总', structField: 'ivDir',
      trendMode: 'sum',
      fields: [
        { k: 'ivDir', label: '进销项', type: 'select', show: 1, req: 1, options: ['销项', '进项'] },
        { k: 'type', label: '发票类型', type: 'select', show: 0, req: 0, options: ['增值税专用发票', '增值税普通发票', '电子发票'] },
        { k: 'invoiceNo', label: '发票号', type: 'text', show: 0, req: 0 },
        // v70：税率改成可输入（13/9/6/5/3/1/0 是常用档，也能填 1.5 这种，还能标「免税」）。
        // 以前是固定 6 档的 select，简易计税 5%、差额 1.5%、免税都输不进去。
        { k: 'taxRate', label: '税率', type: 'rate', show: 1, req: 0, options: ['13%', '9%', '6%', '5%', '3%', '1%', '0%'] },
        { k: 'taxAmt', label: '税额', type: 'money', show: 1, req: 0 },
        // v70：价税合计由金额 + 税额自动算，只读展示（保存时由 autoInvoiceTax 写入）
        { k: 'grossAmt', label: '价税合计', type: 'money', show: 1, req: 0 },
        // v69：进项票要能标「待认证」。基本模式里认证模块是隐藏的，以前只能默认全抵
        { k: 'verified', label: '认证状态', type: 'select', show: 1, req: 0, options: ['已认证', '待认证'] },
        /* v256：进项税额转出 —— 已抵扣的进项后来用于不得抵扣项目（福利 / 免税 / 非正常损失），
           把要转出的税额填这里（正数），从进项抵扣里减掉，本月应交增值税随之增加。 */
        { k: 'transferOut', label: '进项转出税额', type: 'money', show: 1, req: 0 }
      ]
    },
    {
      k: 'verify', name: '发票认证抵扣', badge: '抵',
      sub: '进项发票认证、勾选抵扣与留抵跟踪',
      trendTitle: '发票认证月度趋势', trendSub: '近 6 个月认证金额',
      structTitle: '当月结构分析', structSub: '按认证状态汇总', structField: 'status',
      trendMode: 'sum',
      fields: [
        { k: 'deductible', label: '可抵扣税额', type: 'money', show: 0, req: 0 },
        { k: 'verified', label: '已抵扣税额', type: 'money', show: 0, req: 0 },
        { k: 'certDate', label: '认证日期', type: 'date', show: 0, req: 0 }
      ]
    },
    {
      k: 'cost', name: '成本分摊', badge: '成',
      sub: '成本归集、分摊驱动与部门承接结构分析',
      trendTitle: '成本分摊月度趋势', trendSub: '近 6 个月归集成本',
      structTitle: '当月结构分析', structSub: '按部门（承担主体）汇总，明细见报表→成本差异',
      structField: 'party',
      trendMode: 'sum',
      fields: [
        // pool 与 dim 取值相同（生成器里 pool = dim），列上只显示「业务维度」，避免同一列出现两次
        { k: 'pool', label: '成本池', type: 'select', show: 0, req: 0, options: ['直接材料', '直接人工', '制造费用', '共享成本'] },
        { k: 'qty', label: '业务量', type: 'number', show: 1, req: 0 },
        { k: 'stdUnit', label: '单位标准成本', type: 'money', show: 1, req: 0 },
        { k: 'stdPrice', label: '标准单价', type: 'money', show: 0, req: 0 },
        { k: 'stdQty', label: '标准用量', type: 'number', show: 0, req: 0 },
        { k: 'allocated', label: '已分摊', type: 'money', show: 0, req: 0 }
      ]
    },
    {
      k: 'payroll', name: '工资管理', badge: '薪',
      sub: '工资计算、发放、人均薪酬与部门人工成本分析',
      trendTitle: '工资管理月度趋势', trendSub: '近 6 个月工资总额',
      structTitle: '当月结构分析', structSub: '按部门维度汇总', structField: 'party',
      trendMode: 'sum',
      fields: [
        { k: 'headcount', label: '人数', type: 'number', show: 1, req: 0 },
        { k: 'paidAmt', label: '已发放', type: 'money', show: 0, req: 0 }
      ]
    },
    {
      k: 'bankrec', name: '银行对账', badge: '账',
      sub: '银行流水、账户余额与差异事项快速核对',
      trendTitle: '银行对账月度趋势', trendSub: '近 6 个月余额变化',
      structTitle: '当月结构分析', structSub: '按账户维度汇总', structField: 'party',
      trendMode: 'balance',
      fields: [
        { k: 'bookAmt', label: '账面余额', type: 'money', show: 0, req: 0 },
        { k: 'diff', label: '差异金额', type: 'money', show: 0, req: 0 },
        { k: 'flows', label: '流水笔数', type: 'number', show: 0, req: 0 }
      ]
    }
  ];

  var MODMAP = {};
  MODULES.forEach(function (m) { MODMAP[m.k] = m; });
