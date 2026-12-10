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
  var VERSION = 94;  // v94：余额序列增量算法 / 审计日志溢出归档 / 不开票隔离 / 银行余额调节表 / 待开票清单 / 批量预览三档 / 打印本月全套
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
    return MONTHS;
  }

  function mIdx(m) { return MONTHS.indexOf(m); }
  function mLabel(m) { var p = m.split('-'); return p[0] + '年' + (+p[1]) + '月'; }
  function mShort(m) { return (+m.split('-')[1]) + '月'; }
  // 纯算术的「上个月」：mShift 会被账套月份表的首尾夹住，第 1 个月拿不到真正的上月末
  function mPrevRaw(m) {
    var y = +String(m).slice(0, 4), mo = +String(m).slice(5, 7) - 1;
    if (mo < 1) { mo = 12; y -= 1; }
    return y + '-' + (mo < 10 ? '0' + mo : mo);
  }
  function mShift(m, n) {
    var i = clamp(mIdx(m) + n, 0, MONTHS.length - 1);
    return MONTHS[i];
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
      sub: '合同收入、开票与回款确认，全过程经营质量分析',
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
        { k: 'verified', label: '认证状态', type: 'select', show: 1, req: 0, options: ['已认证', '待认证'] }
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

  /* ---------- 各模块业务维度选项 ---------- */
  var DIMS = {
    // 投资收益、营业外收入不是营业收入：它们分别落在营业利润之上 / 之下，
    // 由 incomeSplit() 从收入合计里剔出来，避免把「卖设备赚的钱」算成主营收入。
    income: ['产品销售', '加工服务', '项目服务', '其他业务', '投资收益', '营业外收入'],
    receivable: ['产品销售', '加工服务', '项目服务', '设备销售'],
    collect: ['产品销售', '加工服务', '项目服务', '设备销售'],
    payable: ['采购货款', '服务费', '工程款', '其他应付'],
    // v72：原来只有四个明细科目，罚款、捐赠、银行手续费、卖废料的成本都无处可归，
    // 只能塞进「办公费」，利润表的功能分类永远只有管理费用一栏有数。
    expense: ['差旅费', '办公费', '业务招待费', '交通通讯费', '其他', '手续费', '利息', '罚款', '捐赠'],
    fund: ['流入', '流出'],
    forecast: ['销售回款', '采购付款', '薪酬税费', '其他'],
    budget: ['销售预算', '管理预算', '研发预算', '资本预算', '标准成本'],
    asset: ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'],
    tax: ['增值税', '企业所得税', '附加税费', '印花税', '个人所得税'],
    invoice: ['增值税专用发票', '增值税普通发票', '电子发票'],
    verify: ['增值税专用发票', '增值税普通发票', '电子发票'],
    cost: ['直接材料', '直接人工', '制造费用', '共享成本'],
    payroll: ['市场中心', '产品中心', '运营中心', '职能中心'],
    bankrec: ['基本户', '一般户', '税费户', '工资户']
  };

  /* ---------- 种子配置 ---------- */
  // v16：资产名称词池。以前 asset 记录的 title 存的是业务事项（设备购置/月度折旧计提），
  // 折旧记录标题就成了「折旧计提 · 月度折旧计提」，固定资产台账也没法按设备看。
  var ASSET_NAMES = {
    '房屋建筑物': ['厂房主体', '办公楼', '成品仓库'],
    '机器设备': ['数控车床', '注塑机', '冲压线', '空压机组'],
    '办公设备': ['办公家具', '会议系统', '复印机'],
    '运输工具': ['厢式货车', '商务车', '叉车'],
    '电子设备': ['服务器', '笔记本', '网络设备']
  };
  function assetLabel(a) {
    if (!a) return '资产';
    return String(a.assetName || a.title || '资产');
  }
  var SEASON = [0.90, 0.92, 0.96, 1.00, 1.02, 1.04, 1.06, 1.04, 1.00, 1.02, 1.05, 1.10];

  var SEED = {
    income: {
      base: 780000, growth: 0.011, count: [4, 7], trend: 1,
      titles: ['产品销售合同', '加工服务订单', '项目服务合同', '年度服务项目', '其他业务收入', '批量供货合同'],
      parties: ['华东商贸', '新锐科技', '城市服务', '智造集团', '恒信商贸', '中捷物流', '启明科技', '海川实业']
    },
    receivable: {
      base: 760000, growth: 0.004, count: [4, 6],
      titles: ['产品销售款', '服务项目款', '加工服务款', '设备销售款', '分期回款'],
      parties: ['华东商贸', '新锐科技', '城市服务', '智运集团', '恒信商贸', '启明科技']
    },
    collect: {
      base: 120000, growth: 0.008, count: [3, 5],
      titles: ['逾期账款催收', '分期回款跟进', '承诺回款督办', '客户回访'],
      parties: ['城市服务', '智运集团', '恒信商贸', '启明科技']
    },
    payable: {
      base: 430000, growth: 0.004, count: [4, 7],
      titles: ['采购货款结算', '物业服务费', '设备尾款', '物流服务费', '工程进度款'],
      parties: ['优采供应链', '恒达服务', '科创设备', '迅捷物流', '宏远建材']
    },
    expense: {
      base: 76000, growth: 0.006, count: [6, 11],
      titles: ['客户拜访差旅', '办公耗材采购', '客户接待费用', '月度通讯费用', '差旅补贴发放', '办公设备租赁', '团队建设'],
      parties: ['市场中心', '职能中心', '销售中心', '运营中心', '产品中心']
    },
    fund: {
      base: 800000, growth: 0.006, count: [16, 26],
      titlesIn: ['销售回款', '服务回款', '其他收入', '利息收入'],
      titlesOut: ['供应商付款', '税费划转', '工资发放', '费用报销', '设备采购'],
      accounts: ['基本户', '一般户', '税费户', '工资户']
    },
    forecast: {
      base: 210000, growth: 0.006, count: [4, 6],
      titles: ['预计销售回款', '预计采购付款', '预计薪酬税费', '预计其他支出'],
      parties: ['销售中心', '采购中心', '财务中心', '管理中心']
    },
    budget: {
      base: 700000, growth: 0.006, count: [4, 4],
      titles: ['销售预算执行', '管理预算执行', '研发预算执行', '资本预算执行'],
      parties: ['市场中心', '职能中心', '产品中心', '运营中心']
    },
    asset: {
      base: 90000, growth: 0.002, count: [2, 4],
      titles: ['设备购置', '月度折旧计提', '资产处置', '资产改造'],
      parties: ['生产中心', '运营中心', '职能中心']
    },
    tax: {
      base: 168000, growth: 0.008, count: [3, 5],
      titles: ['增值税申报', '企业所得税计提', '附加税费申报', '印花税申报'],
      parties: ['税务中心']
    },
    invoice: {
      base: 980000, growth: 0.010, count: [6, 11],
      titles: ['销项发票开具', '服务发票开具', '电子发票开具', '补开发票'],
      parties: ['华东商贸', '新锐科技', '城市服务', '智造集团', '恒信商贸']
    },
    verify: {
      base: 240000, growth: 0.005, count: [3, 6],
      titles: ['进项发票认证', '勾选抵扣', '发票查验', '待认证发票'],
      parties: ['优采供应链', '恒达服务', '科创设备', '迅捷物流']
    },
    cost: {
      base: 400000, growth: 0.007, count: [4, 6],
      titles: ['原材料成本池', '生产人工成本', '设备折旧归集', '共享服务分摊'],
      parties: ['生产中心', '运营中心', '职能中心']
    },
    payroll: {
      base: 500000, growth: 0.006, count: [4, 4],
      titles: ['市场中心薪资', '产品中心薪资', '运营中心薪资', '职能中心薪资'],
      parties: ['市场中心', '产品中心', '运营中心', '职能中心']
    },
    bankrec: {
      base: 1400000, growth: 0.002, count: [4, 6],
      titles: ['基本户月度对账', '一般户月度对账', '税费户月度对账', '工资户月度对账', '银行手续费核对'],
      parties: ['基本户', '一般户', '税费户', '工资户']
    }
  };

  /* ---------- 2026年8月定版数据（与截图口径一致） ---------- */
  var AUG = {
    income: [
      { date: '2026-08-04', title: '产品销售合同A', party: '华东商贸', dim: '产品销售', amount: 386000, status: '已完成', collected: 300000, invoiced: 386000, contract: 'HT-2026-0801' },
      { date: '2026-08-10', title: '年度服务项目', party: '新锐科技', dim: '加工服务', amount: 298000, status: '已完成', collected: 280000, invoiced: 298000, contract: 'HT-2026-0802' },
      { date: '2026-08-16', title: '加工服务订单', party: '城市服务', dim: '项目服务', amount: 245000, status: '处理中', collected: 200000, invoiced: 98000, contract: 'HT-2026-0803' },
      { date: '2026-08-24', title: '产品销售合同B', party: '智造集团', dim: '其他业务', amount: 326000, status: '待审核', collected: 206400, invoiced: 127000, contract: 'HT-2026-0804' }
    ],
    receivable: [
      { date: '2026-08-04', title: '华东商贸 / 产品销售款', party: '华东商贸', dim: '产品销售', amount: 286000, status: '已完成', openAmt: 286000, ageDays: 15, dueDate: '2026-08-19' },
      { date: '2026-08-10', title: '新锐科技 / 服务项目款', party: '新锐科技', dim: '项目服务', amount: 214000, status: '已完成', openAmt: 214000, ageDays: 22, dueDate: '2026-08-26' },
      { date: '2026-08-03', title: '恒信商贸 / 产品销售款', party: '恒信商贸', dim: '产品销售', amount: 174300, status: '已完成', openAmt: 174300, ageDays: 8, dueDate: '2026-08-20' },
      { date: '2026-08-12', title: '城市服务 / 加工服务款', party: '城市服务', dim: '加工服务', amount: 91800, status: '处理中', openAmt: 91800, ageDays: 46, dueDate: '2026-06-25' },
      { date: '2026-08-16', title: '智运集团 / 设备销售款', party: '智运集团', dim: '设备销售', amount: 76500, status: '待核验', openAmt: 76500, ageDays: 112, dueDate: '2026-05-20' }
    ],
    collect: [
      { date: '2026-08-06', title: '城市服务 / 逾期账款催收', party: '城市服务', dim: '加工服务', amount: 91800, status: '处理中', recovered: 45000, round: '第2轮', promiseDate: '2026-08-28', ageDays: 46 },
      { date: '2026-08-14', title: '智运集团 / 分期回款督办', party: '智运集团', dim: '设备销售', amount: 76500, status: '待审核', recovered: 31500, round: '第4轮', promiseDate: '2026-09-05', ageDays: 112 }
    ],
    payable: [
      { date: '2026-08-05', title: '优采供应链 / 采购货款', party: '优采供应链', dim: '采购货款', amount: 158000, status: '已完成', openAmt: 158000, paid: 158000, dueDate: '2026-08-12' },
      { date: '2026-08-11', title: '恒达服务 / 物业服务费', party: '恒达服务', dim: '服务费', amount: 86800, status: '已完成', openAmt: 86800, paid: 86800, dueDate: '2026-08-18' },
      { date: '2026-08-17', title: '科创设备 / 设备尾款', party: '科创设备', dim: '工程款', amount: 142000, status: '处理中', openAmt: 142000, paid: 35000, dueDate: '2026-08-26' },
      { date: '2026-08-25', title: '迅捷物流 / 物流服务费', party: '迅捷物流', dim: '其他应付', amount: 79000, status: '待审核', openAmt: 79000, paid: 0, dueDate: '2026-09-02' }
    ],
    expense: [
      { date: '2026-08-03', title: '华东客户拜访', party: '市场中心', dim: '差旅费', amount: 18600, status: '已完成', applicant: '李文涛', budgetItem: '销售费用', invoiceNo: 6 },
      { date: '2026-08-07', title: '差旅补贴发放', party: '市场中心', dim: '差旅费', amount: 21400, status: '已完成', applicant: '张明', budgetItem: '销售费用', invoiceNo: 4 },
      { date: '2026-08-09', title: '办公耗材采购', party: '职能中心', dim: '办公费', amount: 9850, status: '已完成', applicant: '王倩', budgetItem: '管理费用', invoiceNo: 3 },
      { date: '2026-08-18', title: '客户接待费用', party: '销售中心', dim: '业务招待费', amount: 12300, status: '处理中', applicant: '陈蓉', budgetItem: '销售费用', invoiceNo: 5 },
      { date: '2026-08-21', title: '办公设备租赁', party: '职能中心', dim: '办公费', amount: 15840, status: '已完成', applicant: '王倩', budgetItem: '管理费用', invoiceNo: 2 },
      { date: '2026-08-25', title: '月度通讯费用', party: '运营中心', dim: '交通通讯费', amount: 8460, status: '待审核', applicant: '刘洋', budgetItem: '管理费用', invoiceNo: 1 }
    ],
    fund: [
      { date: '2026-08-02', title: '经营回款', party: '基本户', dim: '流入', amount: 386000, status: '已完成' },
      { date: '2026-08-06', title: '服务回款', party: '一般户', dim: '流入', amount: 284600, status: '已完成' },
      { date: '2026-08-08', title: '供应商付款', party: '一般户', dim: '流出', amount: 158000, status: '已完成' },
      { date: '2026-08-12', title: '销售回款', party: '基本户', dim: '流入', amount: 186400, status: '已完成' },
      { date: '2026-08-15', title: '税费划转', party: '税费户', dim: '流出', amount: 76800, status: '处理中' },
      { date: '2026-08-18', title: '采购付款', party: '一般户', dim: '流出', amount: 96400, status: '已完成' },
      { date: '2026-08-22', title: '服务回款', party: '基本户', dim: '流入', amount: 142600, status: '已完成' },
      { date: '2026-08-26', title: '工资发放', party: '工资户', dim: '流出', amount: 286000, status: '待审核' },
      { date: '2026-08-27', title: '费用报销付款', party: '基本户', dim: '流出', amount: 42600, status: '已完成' },
      { date: '2026-08-28', title: '其他收入', party: '基本户', dim: '流入', amount: 126800, status: '已完成' }
    ],
    forecast: [
      { date: '2026-08-31', title: '预计销售回款', party: '销售中心', dim: '销售回款', amount: 486000, status: '待审核', horizon: '未来30天', confidence: 0.92 },
      { date: '2026-08-31', title: '预计采购付款', party: '采购中心', dim: '采购付款', amount: -248600, status: '待审核', horizon: '未来30天', confidence: 0.88 },
      { date: '2026-08-31', title: '预计薪酬税费', party: '财务中心', dim: '薪酬税费', amount: -126800, status: '待审核', horizon: '未来30天', confidence: 0.95 },
      { date: '2026-08-31', title: '预计其他支出', party: '管理中心', dim: '其他', amount: -52000, status: '待审核', horizon: '未来30天', confidence: 0.72 }
    ],
    budget: [
      { date: '2026-08-01', title: '销售预算执行', party: '市场中心', dim: '销售预算', amount: 216000, status: '已完成', budgetAmt: 300000, actualAmt: 216000, actualMode: 'manual', owner: '市场中心' },
      { date: '2026-08-01', title: '管理预算执行', party: '职能中心', dim: '管理预算', amount: 192000, status: '已完成', budgetAmt: 240000, actualAmt: 192000, actualMode: 'manual', owner: '职能中心' },
      { date: '2026-08-01', title: '研发预算执行', party: '产品中心', dim: '研发预算', amount: 96800, status: '处理中', budgetAmt: 90000, actualAmt: 96800, actualMode: 'manual', owner: '产品中心' },
      { date: '2026-08-01', title: '资本预算执行', party: '运营中心', dim: '资本预算', amount: 81600, status: '已完成', budgetAmt: 90000, actualAmt: 81600, actualMode: 'manual', owner: '运营中心' }
    ],
    asset: [
      { date: '2026-08-06', title: '生产设备购置', party: '生产中心', dim: '机器设备', amount: 86000, status: '已完成', category: '机器设备', assetName: '数控车床', original: 86000, dep: 0, life: 10 },
      // v17：这两条是「折旧计提记录」，不是资产台账行 —— 以前没标 source，于是它们
      // 既进不了折旧表（原值 0 被过滤），又会出现在资产列表里冒充一台设备。
      // 标注 source 后：折旧引擎跳过、卡片不再提供处置入口、折旧表口径不变。
      // 故意不写 depMonth —— 它们代表「导入时带进来的累计折旧」，不是某个月的计提，
      // 补上 depMonth 会让 61,400 一次性进当月费用，把演示账套的净利润打乱。
      { date: '2026-08-25', title: '月度折旧计提', party: '运营中心', dim: '办公设备', amount: 42800, status: '已完成', category: '办公设备', assetName: '办公家具', original: 0, dep: 42800, life: 5, source: 'depreciation' },
      { date: '2026-08-28', title: '运输车辆折旧', party: '运营中心', dim: '运输工具', amount: 18600, status: '处理中', category: '运输工具', assetName: '厢式货车', original: 0, dep: 18600, life: 8, source: 'depreciation' }
    ],
    tax: [
      { date: '2026-08-10', title: '增值税申报', party: '税务中心', dim: '增值税', amount: 126800, status: '已完成', taxType: '增值税', taxAmt: 126800, paid: 126800, taxRate: 0.06 },
      { date: '2026-08-12', title: '企业所得税计提', party: '税务中心', dim: '企业所得税', amount: 42600, status: '处理中', taxType: '企业所得税', taxAmt: 42600, paid: 0, taxRate: 0.25 },
      { date: '2026-08-15', title: '附加税费申报', party: '税务中心', dim: '附加税费', amount: 14200, status: '已完成', taxType: '附加税费', taxAmt: 14200, paid: 14200, taxRate: 0.12 },
      { date: '2026-08-20', title: '印花税申报', party: '税务中心', dim: '印花税', amount: 2800, status: '待审核', taxType: '印花税', taxAmt: 2800, paid: 0, taxRate: 0.0003 }
    ],
    invoice: [
      { date: '2026-08-04', title: '销项发票开具', party: '华东商贸', dim: '增值税专用发票', amount: 386000, status: '已完成', type: '增值税专用发票', invoiceNo: 'FP-202608-001', taxAmt: 44340, invoiced: 386000 },
      { date: '2026-08-10', title: '服务发票开具', party: '新锐科技', dim: '增值税普通发票', amount: 298000, status: '已完成', type: '增值税普通发票', invoiceNo: 'FP-202608-002', taxAmt: 14470, invoiced: 298000 },
      { date: '2026-08-16', title: '电子发票开具', party: '城市服务', dim: '电子发票', amount: 98000, status: '处理中', type: '电子发票', invoiceNo: 'FP-202608-003', taxAmt: 5555, invoiced: 98000 },
      { date: '2026-08-24', title: '补开发票', party: '智造集团', dim: '增值税专用发票', amount: 127000, status: '待审核', type: '增值税专用发票', invoiceNo: 'FP-202608-004', taxAmt: 14610, invoiced: 127000 },
      { date: '2026-08-26', title: '历史发票红冲', party: '恒信商贸', dim: '增值税普通发票', amount: 12000, status: '已作废', type: '增值税普通发票', invoiceNo: 'FP-202608-005', taxAmt: -582, invoiced: 0 }
    ],
    verify: [
      { date: '2026-08-08', title: '进项发票认证', party: '优采供应链', dim: '增值税专用发票', amount: 158000, status: '已完成', deductible: 18165, verified: 18165, certDate: '2026-08-08' },
      { date: '2026-08-14', title: '勾选抵扣', party: '科创设备', dim: '增值税专用发票', amount: 142000, status: '已完成', deductible: 16327, verified: 16327, certDate: '2026-08-14' },
      { date: '2026-08-19', title: '发票查验', party: '迅捷物流', dim: '电子发票', amount: 79000, status: '处理中', deductible: 4539, verified: 0, certDate: '2026-08-19' },
      { date: '2026-08-24', title: '待认证发票', party: '恒达服务', dim: '增值税普通发票', amount: 86800, status: '待审核', deductible: 2449, verified: 0, certDate: '' }
    ],
    cost: [
      { date: '2026-08-03', title: '镀锌钢板 · 采购部', party: '生产中心', dim: '直接材料', amount: 168000, status: '已完成', pool: '直接材料', allocated: 168000, qty: 4200, stdPrice: 40, stdQty: 4041.45 },
      { date: '2026-08-10', title: '生产人工成本', party: '生产中心', dim: '直接人工', amount: 126600, status: '已完成', pool: '直接人工', allocated: 126600, qty: 3100 },
      { date: '2026-08-18', title: '设备折旧归集', party: '运营中心', dim: '制造费用', amount: 78000, status: '处理中', pool: '制造费用', allocated: 72000, qty: 1600 },
      { date: '2026-08-26', title: '共享服务分摊', party: '职能中心', dim: '共享成本', amount: 54200, status: '待审核', pool: '共享成本', allocated: 32000, qty: 1100 }
    ],
    payroll: [
      { date: '2026-08-05', title: '市场中心薪资', party: '市场中心', dim: '市场中心', amount: 126000, status: '已完成', headcount: 28, paidAmt: 126000 },
      { date: '2026-08-05', title: '产品中心薪资', party: '产品中心', dim: '产品中心', amount: 184800, status: '已完成', headcount: 42, paidAmt: 184800 },
      { date: '2026-08-05', title: '运营中心薪资', party: '运营中心', dim: '运营中心', amount: 142000, status: '处理中', headcount: 36, paidAmt: 0 },
      { date: '2026-08-05', title: '职能中心薪资', party: '职能中心', dim: '职能中心', amount: 74000, status: '待审核', headcount: 20, paidAmt: 0 }
    ],
    bankrec: [
      { date: '2026-08-05', title: '基本户月度对账', party: '基本户', dim: '基本户', amount: 986400, status: '已完成', bookAmt: 986400, diff: 0, flows: 96 },
      { date: '2026-08-05', title: '一般户月度对账', party: '一般户', dim: '一般户', amount: 284600, status: '已完成', bookAmt: 284600, diff: 0, flows: 62 },
      { date: '2026-08-05', title: '税费户月度对账', party: '税费户', dim: '税费户', amount: 76800, status: '处理中', bookAmt: 76800, diff: 600, flows: 18 },
      { date: '2026-08-05', title: '工资户月度对账', party: '工资户', dim: '工资户', amount: 65000, status: '待审核', bookAmt: 65000, diff: 600, flows: 10 }
    ]
  };

  /* ---------- 数据装配 ---------- */
  function defaultFields(m) {
    var out = baseFields().map(function (f) { return Object.assign({}, f); });
    if (m.fields) m.fields.forEach(function (f) { out.push(Object.assign({}, f)); });
    return out;
  }

  function pick(rnd, arr) { return arr[Math.floor(rnd() * arr.length)]; }

  // 演示账套生成器专用的维度池：DIMS 里新加的「投资收益 / 营业外收入」只给用户录单时用，
  // 不参与随机生成，否则整个演示账套的金额会跟着变（截图、文档数字全部失效）。
  var GEN_DIMS = {
    income: ['产品销售', '加工服务', '项目服务', '其他业务'],
    // v72：费用维度池扩容后，演示账套仍只用原来这四个 —— 否则随机分布一变，
    // 演示金额、截图、文档里的数字全部漂移。
    expense: ['差旅费', '办公费', '业务招待费', '交通通讯费']
  };

  function makeRecord(mk, month, amount, seq) {
    var cfg = SEED[mk];
    var rnd = rng(hash(mk + month + seq));
    var maxDay = daysInMonth(month);
    var day = clamp(1 + Math.floor(rnd() * (maxDay - 1)), 1, maxDay);
    var rec = {
      id: mk + '-' + month + '-' + seq,
      date: month + '-' + pad2(day),
      title: pick(rnd, cfg.titles || ['业务记录']),
      party: pick(rnd, cfg.parties || ['内部']),
      dim: pick(rnd, GEN_DIMS[mk] || DIMS[mk] || ['其他']),
      amount: amount,
      status: '已完成'
    };
    return rec;
  }

  function statusFor(mk, month, rnd) {
    var mi = mIdx(month), end = mIdx(DATA_END);
    var r = rnd();
    if (mi <= end - 3) return r < 0.94 ? '已完成' : '处理中';
    if (mi <= end - 1) return r < 0.72 ? '已完成' : (r < 0.9 ? '处理中' : '待审核');
    return r < 0.55 ? '已完成' : (r < 0.8 ? '处理中' : (r < 0.94 ? '待审核' : '待核验'));
  }

  /* 生成某模块某月的记录 */
  function generateMonth(mk, month) {
    var cfg = SEED[mk];
    var idx = mIdx(month) - mIdx(MONTH_START);
    var rnd = rng(hash(mk + month + 'seed'));
    var out = [];

    if (mk === 'fund') {
      var inTotal = round100(cfg.base * Math.pow(1 + cfg.growth, idx) * SEASON[mMonth(month) - 1] * (0.92 + rnd() * 0.16));
      var outTotal = round100(inTotal * (0.93 + rnd() * 0.06));
      var nIn = 8 + Math.floor(rnd() * 6), nOut = 10 + Math.floor(rnd() * 6);
      var weights = function (n) { var w = [], s = 0; for (var i = 0; i < n; i++) { var v = 0.4 + rnd(); w.push(v); s += v; } return w.map(function (x) { return x / s; }); };
      var wi = weights(nIn), wo = weights(nOut);
      var acc = cfg.accounts;
      var makeFlow = function (dir, total, weightsArr, n, seq) {
        var rest = total, arr = [];
        for (var i = 0; i < n; i++) {
          var amt = (i === n - 1) ? rest : round100(total * weightsArr[i]);
          rest -= amt;
          var day = clamp(1 + Math.floor(rng(hash(mk + month + dir + i))() * (daysInMonth(month) - 1)), 1, daysInMonth(month));
          arr.push({
            id: mk + '-' + month + '-' + seq + i,
            date: month + '-' + pad2(day),
            title: pick(rng(hash(mk + dir + i + month)), dir === '流入' ? cfg.titlesIn : cfg.titlesOut),
            party: acc[Math.floor(rng(hash(mk + month + dir + i + 9))() * acc.length)],
            dim: dir,
            amount: Math.max(0, amt),
            status: statusFor(mk, month, rng(hash(mk + month + dir + i + 33)))
          });
        }
        return arr;
      };
      return makeFlow('流入', inTotal, wi, nIn, 0).concat(makeFlow('流出', outTotal, wo, nOut, 100));
    }

    var n = cfg.count[0] + Math.floor(rnd() * (cfg.count[1] - cfg.count[0] + 1));
    var total = round100(cfg.base * Math.pow(1 + cfg.growth, idx) * SEASON[mMonth(month) - 1] * (0.9 + rnd() * 0.2));

    if (mk === 'budget') {
      // 预算：4 条固定科目，预算额与当月预算一致，实际发生浮动
      var monthlyBudget = Math.round(db.budgets.annual[mYear(month)] / 12 / 100) * 100;
      var shares = [0.42, 0.33, 0.125, 0.125];
      var names = ['销售预算', '管理预算', '研发预算', '资本预算'];
      var owners = ['市场中心', '职能中心', '产品中心', '运营中心'];
      for (var i = 0; i < 4; i++) {
        var b = Math.round(monthlyBudget * shares[i] / 100) * 100;
        var a = Math.round(b * (0.78 + rng(hash(mk + month + i))() * 0.34) / 100) * 100;
        out.push({
          id: mk + '-' + month + '-' + i, date: month + '-01', title: names[i] + '执行',
          party: owners[i], dim: names[i], amount: a,
          status: statusFor(mk, month, rng(hash(mk + month + 'b' + i))),
          budgetAmt: b, actualAmt: a, actualMode: 'manual', owner: owners[i]
        });
      }
      return out;
    }

    if (mk === 'payroll') {
      var depts = ['市场中心', '产品中心', '运营中心', '职能中心'];
      var heads = [28, 42, 36, 20];
      var tot = Math.round(cfg.base * Math.pow(1 + cfg.growth, idx) * (0.95 + rnd() * 0.1) / 100) * 100;
      var wts = [0.24, 0.35, 0.27, 0.14];
      for (var j = 0; j < 4; j++) {
        var amt = Math.round(tot * wts[j] / 100) * 100;
        out.push({
          id: mk + '-' + month + '-' + j, date: month + '-05', title: depts[j] + '薪资',
          party: depts[j], dim: depts[j], amount: amt,
          status: statusFor(mk, month, rng(hash(mk + month + 'p' + j))),
          headcount: heads[j], paidAmt: 0
        });
      }
      // 修正总额
      var diff = tot - out.reduce(function (s, r) { return s + r.amount; }, 0);
      out[1].amount += diff;
      return out;
    }

    var ws = [], sw = 0;
    for (var q = 0; q < n; q++) { var v = 0.5 + rnd(); ws.push(v); sw += v; }
    for (var r2 = 0; r2 < n; r2++) {
      var a2 = (r2 === n - 1) ? total - out.reduce(function (s, x) { return s + x.amount; }, 0) : round100(total * ws[r2] / sw);
      var rec = makeRecord(mk, month, Math.max(100, a2), r2);
      rec.status = statusFor(mk, month, rng(hash(mk + month + 'st' + r2)));
      out.push(rec);
    }

    // 模块专属扩展字段
    var rr = function (k) { return rng(hash(mk + month + k)); };
    out.forEach(function (rec, i) {
      var R = rr('x' + i);
      switch (mk) {
        case 'income': {
          var rate = rec.status === '已完成' ? 0.86 + R() * 0.12 : 0.35 + R() * 0.3;
          rec.collected = round100(rec.amount * rate);
          rec.invoiced = R() > 0.35 ? rec.amount : round100(rec.amount * (0.4 + R() * 0.4));
          rec.contract = 'HT-' + month.replace('-', '') + '-' + pad2(i + 1);
          break;
        }
        case 'receivable': {
          rec.openAmt = rec.amount;
          rec.ageDays = [8, 15, 22, 46, 75, 112, 38][Math.floor(R() * 7)];
          rec.dueDate = mShift(month, -Math.ceil(rec.ageDays / 30)) + '-20';
          rec.customer = rec.party;
          break;
        }
        case 'collect': {
          rec.recovered = rec.status === '已完成' ? rec.amount : round100(rec.amount * (0.2 + R() * 0.5));
          rec.round = ['第1轮', '第2轮', '第3轮', '第4轮'][Math.floor(R() * 4)];
          rec.promiseDate = mShift(month, 1) + '-' + pad2(1 + Math.floor(R() * 27));
          rec.ageDays = [46, 75, 112, 38][Math.floor(R() * 4)];
          break;
        }
        case 'payable': {
          rec.openAmt = rec.amount;
          rec.paid = rec.status === '已完成' ? rec.amount : round100(rec.amount * R() * 0.6);
          var dd = 5 + Math.floor(R() * 24);
          rec.dueDate = month + '-' + pad2(dd);
          rec.supplier = rec.party;
          break;
        }
        case 'expense': {
          rec.applicant = ['李文涛', '张明', '王倩', '陈蓉', '刘洋', '赵磊', '孙静'][Math.floor(R() * 7)];
          rec.budgetItem = ['销售费用', '管理费用', '研发费用'][Math.floor(R() * 3)];
          rec.invoiceNo = 1 + Math.floor(R() * 8);
          break;
        }
        case 'forecast': {
          rec.horizon = ['未来7天', '未来15天', '未来30天', '未来60天'][Math.floor(R() * 4)];
          rec.confidence = Math.round((0.7 + R() * 0.28) * 100);
          if (rec.dim === '采购付款' || rec.dim === '薪酬税费' || rec.dim === '其他') rec.amount = -rec.amount;
          break;
        }
        case 'asset': {
          var cats = ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'];
          rec.category = cats[Math.floor(R() * cats.length)];
          rec.life = [20, 10, 5, 8, 3][catIndex(rec.category)];
          // v17：资产模块的记录一律是「台账行」（原值 + 累计折旧快照）。
          // 以前这里写的是 `rec.dim === '月度折旧计提'` —— dim 存的是资产类别，
          // 永远不等于标题，分支是死的。真正的计提记录由 runDepreciation 生成，
          // 带 source:'depreciation'，不参与台账统计。
          rec.original = rec.amount;
          rec.dep = 0;
          rec.assetState = '正常';
          var np = ASSET_NAMES[rec.category] || ['资产'];
          rec.assetName = np[Math.floor(R() * np.length)];
          break;
        }
        case 'tax': {
          rec.taxType = rec.dim;
          rec.taxAmt = rec.amount;
          rec.paid = rec.status === '已完成' ? rec.amount : 0;
          rec.taxRate = rec.dim === '增值税' ? 0.06 : rec.dim === '企业所得税' ? 0.25 : rec.dim === '印花税' ? 0.0003 : 0.12;
          break;
        }
        case 'invoice': {
          rec.type = rec.dim;
          rec.invoiceNo = 'FP-' + month.replace('-', '') + '-' + pad2(i + 1);
          rec.taxAmt = rec.dim === '增值税专用发票' ? Math.round(rec.amount * 0.13) : Math.round(rec.amount * 0.06);
          rec.invoiced = rec.status === '已完成' ? rec.amount : 0;
          if (rec.status === '已作废') { rec.invoiced = 0; rec.taxAmt = -Math.abs(rec.taxAmt); }
          // v66：发票分进项/销项。演示数据里绝大多数是自己开出去的 → 默认销项，少量进项
          rec.ivDir = (i % 5 === 3) ? '进项' : '销项';
          break;
        }
        case 'verify': {
          rec.deductible = Math.round(rec.amount * 0.13);
          rec.verified = rec.status === '已完成' ? rec.deductible : 0;
          rec.certDate = rec.status === '已完成' ? rec.date : '';
          break;
        }
        case 'cost': {
          rec.pool = rec.dim;
          rec.allocated = rec.status === '已完成' ? rec.amount : round100(rec.amount * (0.5 + R() * 0.4));
          rec.qty = 800 + Math.floor(R() * 3600);
          if (rec.pool === '直接材料') rec.qty = 3200 + Math.floor(R() * 1800);
          break;
        }
        case 'bankrec': {
          rec.bookAmt = rec.amount;
          rec.diff = R() > 0.65 ? Math.round(R() * 1200) : 0;
          rec.flows = rec.status === '已完成' ? 60 + Math.floor(R() * 70) : 6 + Math.floor(R() * 24);
          break;
        }
      }
      if (mk === 'fund') { rec.direction = rec.dim; rec.account = rec.party; }
    });
    return out;
  }

  function catIndex(c) {
    return ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'].indexOf(c);
  }

  /* ---------- 初始库 ---------- */
  function freshDB() {
    var db = {
      version: VERSION,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: {
        title: '财务工作台',
        subtitle: '收支 · 应收应付 · 资金 · 预算一体化',
        brand: '单机版 · 演示数据',
        autoSave: true,
        bookName: '',        // 账套名称（初始化时填，显示在侧栏）
        guideSeen: false,    // 是否看过新手教程（决定首页提示条是否还显示）
        nav: {}
      },
      navOrder: MODULES.filter(function (m) { return m.kind !== 'overview'; }).map(function (m) { return m.k; }),
      fields: {},
      dims: {},
      dimOptions: {},
      records: {},
      series: {},
      budgets: {
        annual: { 2025: 7200000, 2026: 8600000 },
        expenseMonthly: 120000
      },
      targets: { income: { 2025: 12000000, 2026: 14400000 } },
      meta: { dataEnd: DATA_END, seeded: true, minCash: 146200, bookDiff: 1200, bookStart: '', demo: true },
      // —— v3 新增 ——
      audit: [],                       // 审计日志（最近 500 条）
      templates: [],                   // 常用单据模板 [{id,k,name,fields}]
      materials: [],
    partyTags: {},                    // v42 客户标签 { '华东商贸': { channel:'直营', industry:'零售', region:'华东' } }                   // v31 物料标准表 [{id,name,unit,stdPrice,stdQty}]
      wizard: {},                      // 月结向导打勾状态 { '2026-08': { bank: true } }
      yearClose: {},                   // 年末结转记录 { '2025': {at, netProfit, retainedBefore, retainedAfter} }
      undoStack: [],                   // 撤销栈（最近 8 步，随数据落盘）
      ownerSnaps: {},                  // v36 责任预算留痕 { '2026-08' 或 '2026-07~2026-09': {at, by, list, totals} }
      ownerHeads: {},                  // v39 部门负责人 { '产品中心': '张伟' }
      claimHabits: {},                 // v48 认领习惯 { '经营回款': { party:'华东商贸', kind:'in', count:3, at } }
      closings: {},                    // 已关账月份 { '2025-03': {at, by} }
      archives: [],                    // v92 归档台账 [{year,kind,fp,count,files,bytes,at,by,note}]
      opening: {                       // 期初余额（年初/建账日）
        cash: 1180000, bank: 1180000, receivable: 760000, payable: 412000,
        assetOrig: 5200000, assetDep: 1450000
      },
      reports: {                       // 三大报表的辅助参数
        capitalReserve: 0,             // 资本公积（准则第五十三条四类权益之一）
        surplusReserve: 0,             // 盈余公积
        equity: 3200000,               // 期初实收资本+留存收益（用于资产负债表平衡）
        taxRate: 0.25                  // 所得税率（利润表估算）
      }
    };
    MODULES.forEach(function (m) {
      if (m.kind === 'overview') return;
      db.fields[m.k] = defaultFields(m);
      db.dims[m.k] = (DIMS[m.k] || []).slice();
      db.records[m.k] = [];
    });
    return db;
  }

  var db = null;

  // ---------- Q-1：回款口径统一（收款单为唯一数据源） ----------
  // 1) 有 linkId 的收款单直接落到对应收入单
  // 2) 没有 linkId 的（手工录的、逾期催收的）按「同客户 → 日期最早」FIFO 分摊，单张收入单不超过其金额
  function allocateCollected(d, month) {
    // v76 P0-1：按 (d, dataRev, month) memo。
    // 原实现每次 collectedOf/reconcile 都全表 filter income+collect 再逐单 sort，
    // 2 万条下单次 8.6ms、1000 次 8.6s —— 这是全表最大的 O(n²) 热点。
    // 写回 r.collected 只在首算时做；dataRev 由 dropIndex() 递增，任何增删改都会让它失效。
    var C = allocateCollected._cache || (allocateCollected._cache = { d: null, rev: -1, months: {} });
    if (C.d === d && C.rev === dataRev && Object.prototype.hasOwnProperty.call(C.months, month)) return C.months[month];
    var inc = (d.records.income || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === month && r.status !== '已作废';
    });
    var map = {};
    if (inc.length) {
      inc.forEach(function (r) { map[r.id] = 0; });
      var cols = (d.records.collect || []).filter(function (c) {
        return String(c.date || '').slice(0, 7) === month && c.status !== '已作废';
      });
      var rest = [];
      cols.forEach(function (c) {
        var amt = +((c.recovered != null ? c.recovered : c.amount) || 0);
        if (amt <= 0) return;
        if (c.linkId && map[c.linkId] != null) {
          map[c.linkId] = map[c.linkId] + amt;
          return;
        }
        rest.push({ party: c.party, amt: amt });
      });
      rest.forEach(function (c) {
        var left = c.amt;
        inc.filter(function (r) { return r.party === c.party; })
          .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })
          .forEach(function (r) {
            if (left <= 0.005) return;
            var room = (+r.amount || 0) - map[r.id];
            if (room <= 0.005) return;
            var take = Math.min(room, left);
            map[r.id] = map[r.id] + take;
            left = left - take;
          });
      });
      inc.forEach(function (r) {
        r.collected = Math.round(map[r.id] * 100) / 100;
      });
    }
    if (C.d !== d || C.rev !== dataRev) { C.d = d; C.rev = dataRev; C.months = {}; }
    C.months[month] = map;
    return map;
  }

  function syncCollected(month) {
    allocateCollected(db, month);
    return true;
  }
  /* v78：批量写入的回款重算。
     addRecord 在 opt.batch 下不再逐条 syncCollected（每条都全表 filter 当月收入+收款单，
     400 行导入 = 400 次全表扫）。改由调用方在批次收尾调一次这里。
     只对「真的有收入或收款单」的月份算，其余月份不受影响；
     allocate 是数据的纯函数，所以「逐条算到最后一条」与「收尾一次算」结果完全相同。 */
  function syncCollectedAll(months) {
    var list = months || _batchCollectedMonths;
    Object.keys(list || {}).forEach(function (m) { allocateCollected(db, m); });
    if (!months) _batchCollectedMonths = {};
    return true;
  }
  /* 显式全量重算：把全库每个「有收入或收款单」的月份都算一遍。
     注意这不是批量写入的收尾动作 —— 那会把手填回款（没有对应收款单）一起归零。
     只在排查口径、修复数据后手动调用。 */
  function syncCollectedEveryMonth() {
    var months = {};
    ['income', 'collect'].forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (mk) months[mk] = 1;
      });
    });
    return syncCollectedAll(months);
  }
  /* 批量写入期间「哪些月份的收入/收款单动过」。只在 opt.batch 下累积，afterBatch 收尾时消费。
     必须按月份精确重算，不能全库扫：手填的 collected（没有对应收款单）一旦被重算就会被归零，
     那会让本来就合规的老账忽然对不上。 */
  var _batchCollectedMonths = {};
  /* v78：批量写入的统一收尾。
     addRecord 在 opt.batch 下跳过 rebuildMonths()/save() 以及各模块的逐条重算，
     由调用方在批次末尾调一次这里 —— 保证与「逐条写入」的最终状态完全一致。
     顺序有讲究：先重算回款/余额/资金（都基于本次新数据），最后重建月份索引再落盘。 */
  function afterBatch(opt) {
    // 顺序不能反：rebuildMonths() 会按实际数据改写 MONTH_START/MONTH_END，
    // 而两个余额重建都按这两个边界起算 —— 先重建序列会把新月份落到边界之外，
    // 结果是余额序列只有原来的那几个月（实测 2026-08 导入后余额仍是 0）。
    rebuildMonths();
    syncCollectedAll();
    rebuildRecvPaySeries();
    rebaseCashSeries();
    if (!(opt && opt.noSave)) save(true);
    return true;
  }

  // 当月「回款到账」：读收款单，不读收入单上那个可被手工改坏的字段
  // v66：回款口径统一。原来这里只认「收款单」的 recovered，而同一张卡片下面的小字
  // 「实收登记 N 笔」读的是收入单的 actualIn —— 一个 ¥0、一个 ¥100,000，同框打脸。
  // 现在：有收款单就按收款单算；一张收款单都没有时退回「按收入单的实收登记」算。
  function incomeCollected(month) {
    var rows = liveRows('collect', month);
    var byCollect = round2(sum(rows, function (r) { return (r.recovered != null ? r.recovered : r.amount); }));
    if (byCollect > 0.005) return byCollect;
    var incRows = liveRows('income', month);
    return round2(sum(incRows, function (r) { return +r.actualIn || 0; }));
  }
  // 回款数字的来源，供界面标注口径（避免用户拿两个不同口径的数互相比）
  function collectedBasis(month) {
    var rows = liveRows('collect', month);
    var byCollect = round2(sum(rows, function (r) { return (r.recovered != null ? r.recovered : r.amount); }));
    var incRows = liveRows('income', month);
    var byActual = round2(sum(incRows, function (r) { return +r.actualIn || 0; }));
    var nActual = incRows.filter(function (r) { return (+r.actualIn || 0) > 0.005; }).length;
    return {
      byCollect: byCollect, byActual: byActual, nActual: nActual,
      basis: byCollect > 0.005 ? 'collect' : (byActual > 0.005 ? 'actualIn' : 'none')
    };
  }

  // 收入单上显示的「回款金额」= 分配结果（供表格/表单只读展示）
  function collectedOf(record) {
    if (!record || !record.id) return 0;
    var mk = String(record.date || '').slice(0, 7);
    var map = allocateCollected(db, mk);
    return map[record.id] != null ? map[record.id] : (+record.collected || 0);
  }

  function seedInto(d) {
    // 先生成所有月份记录
    MONTHS.forEach(function (month) {
      var hasData = mIdx(month) <= mIdx(DATA_END);
      Object.keys(SEED).forEach(function (mk) {
        if (!hasData) return;
        if (month === DATA_END && AUG[mk]) {
          d.records[mk] = d.records[mk].concat(AUG[mk].map(function (r, i) {
            return Object.assign({ id: mk + '-' + month + '-' + i }, r);
          }));
        } else {
          d.records[mk] = d.records[mk].concat(generateMonth(mk, month));
        }
      });
    });

    // —— 演示数据的成本结构对齐 ——
    // 之前每个月的人工/成本/税金都是各自独立随机生成的，与当月收入不挂钩：
    // 薪酬按固定人数算（每月 50 万上下），收入却在 64~97 万之间浮动，
    // 结果 24 个月里 23 个月亏损，只有 8 月（截图那个月）是赚的。
    // 一做「本年累计」就露馅，年度报表也是个大负数。
    // 现在改成：以当月薪酬为锚（人均产值恒定），反推当月收入，
    // 再把成本/期间费用/税金及附加按 8 月的结构比例重算 —— 8 月的数字一位不动。
    (function alignStructure() {
      var RATIO = { cost: 0.3401, expense: 0.0689, tax: 0.1485, payroll: 0.4198 };
      var COUPLED = ['allocated', 'taxAmt', 'paid', 'paidAmt', 'collected', 'invoiced', 'openAmt', 'recovered', 'verified', 'deductible'];
      function rowsOf(d, mk, month) {
        return (d.records[mk] || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
      }
      function scaleTo(rows, target) {
        var cur = 0;
        rows.forEach(function (r) { cur += +r.amount || 0; });
        if (cur <= 0 || target <= 0) return;
        var k = target / cur, acc = 0;
        rows.forEach(function (r, i) {
          var nv = (i === rows.length - 1) ? Math.max(0, target - acc) : Math.round((+r.amount || 0) * k / 100) * 100;
          acc += nv;
          COUPLED.forEach(function (f) {
            if (typeof r[f] !== 'number') return;
            r[f] = Math.round(r[f] * k / 100) * 100;
          });
          r.amount = nv;
        });
      }
      MONTHS.forEach(function (month) {
        if (mIdx(month) > mIdx(DATA_END) || month === DATA_END) return;   // 8 月是定版数据，不动
        var pay = rowsOf(d, 'payroll', month);
        var paySum = 0;
        pay.forEach(function (r) { paySum += +r.amount || 0; });
        if (paySum <= 0) return;
        var jitter = 0.98 + rng(hash('align' + month))() * 0.04;
        var revTarget = Math.round(paySum / RATIO.payroll * jitter / 100) * 100;
        var inc = rowsOf(d, 'income', month);
        if (!inc.length) return;
        var incNow = 0;
        inc.forEach(function (r) { incNow += +r.amount || 0; });
        var kRev = incNow > 0 ? revTarget / incNow : 1;
        scaleTo(inc, revTarget);
        // 收款单跟着收入同比例放大，回款率不变（否则收入涨了、回款没涨，回款率凭空掉一半）
        scaleTo(rowsOf(d, 'collect', month), Math.round(revTarget * 0.62 / 100) * 100 * (incNow > 0 ? 1 : 1));
        scaleTo(rowsOf(d, 'cost', month), Math.round(revTarget * RATIO.cost / 100) * 100);
        scaleTo(rowsOf(d, 'expense', month), Math.round(revTarget * RATIO.expense / 100) * 100);
        scaleTo(rowsOf(d, 'tax', month), Math.round(revTarget * RATIO.tax / 100) * 100);
        void kRev;
      });
    })();

    // —— 演示数据的损益比例校准 ——
    // 8 月是「定版」月份（数字来自交付截图），其余月份原先按固定人数算薪酬、
    // 按固定额度算税金，而收入随季节浮动，结果 12 个月里有 11 个月是亏损的，
    // 一打开「本年累计」就像在报错。这里按 8 月的成本结构重算其余月份的
    // 成本 / 费用 / 薪酬 / 税金及附加（各自 ±3% 抖动，保留月度差异），
    // 8 月一个数字都不动。
    (function calibrate() {
      var RATIO = { cost: 0.3401, expense: 0.0689, payroll: 0.4198, tax: 0.1485 };
      MONTHS.forEach(function (month) {
        if (month === DATA_END) return;                    // 定版月份原样保留
        var rev = 0;
        (d.records.income || []).forEach(function (r) {
          if (String(r.date || '').slice(0, 7) === month) rev += +r.amount || 0;
        });
        if (rev <= 0) return;
        Object.keys(RATIO).forEach(function (k) {
          var rows = (d.records[k] || []).filter(function (r) {
            return String(r.date || '').slice(0, 7) === month;
          });
          if (!rows.length) return;
          var cur = rows.reduce(function (a, r) { return a + (+r.amount || 0); }, 0);
          if (cur <= 0) return;
          var jit = 0.97 + rng(hash('cal' + k + month))() * 0.06;
          var target = Math.round(rev * RATIO[k] * jit);
          var factor = target / cur, acc = 0;
          rows.forEach(function (r, i) {
            var v = (i === rows.length - 1) ? Math.max(0, target - acc) : Math.round((+r.amount || 0) * factor);
            r.amount = v; acc += v;
            // 派生字段同步，否则明细表会出现「金额 5 万、已缴 8 万」这种自相矛盾
            if (k === 'tax' && r.taxAmt != null) { r.taxAmt = v; r.paid = v; }
            if (k === 'cost' && r.allocated != null) r.allocated = Math.round(v * 0.667);
          });
        });
      });
    })();

    // Q-1 口径统一：收款单（collect）是唯一回款数据源。
    // 凡是收入单上已有「回款金额」，就生成一张对应的收款单；随后再把分配结果写回收入单的 collected，
    // 这样「收入·回款到账」和「催收·已催回」永远读的是同一份数据。
    d.records.income.forEach(function (r) {
      var amt = +r.collected || 0;
      if (amt <= 0.005) return;
      if (d.records.collect.some(function (c) { return c.linkId === r.id; })) return;
      d.records.collect.push({
        id: 'collect-link-' + r.id,
        date: r.date,
        title: r.title + ' · 回款',
        party: r.party,
        dim: r.dim,
        amount: amt,
        recovered: amt,
        status: '已完成',
        round: '第1轮',
        linkId: r.id,
        fromIncome: true
      });
    });
    (function syncSeedCollected() {
      var seen = {};
      d.records.income.forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (!seen[mk]) { seen[mk] = true; }
      });
      Object.keys(seen).forEach(function (mk) { allocateCollected(d, mk); });
    })();

    // 演示账套按「账期约 30 天」把上月及更早的应收/应付结清：
    // 应收用当月收款单冲销（写 settledBy，单据追溯里能看到是哪张收款单冲的），
    // 应付直接置为按账期付清。当月的单据保持未结，所以 2026-08 的应收余额仍是 842,600、
    // 应付仍是 465,800，而更早月份的余额也不会越滚越大。
    (function seedSettleDocs() {
      var cBy = {};
      (d.records.collect || []).forEach(function (c) {
        var mk = String(c.date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(mk)) return;
        (cBy[mk] = cBy[mk] || []).push(c);
      });
      Object.keys(cBy).sort().forEach(function (mk) {
        var left = cBy[mk].reduce(function (a, c) { return a + (+(c.recovered != null ? c.recovered : c.amount) || 0); }, 0);
        if (left <= 0.005) return;
        var pool = (d.records.receivable || []).filter(function (r) {
          return r.status !== '已作废' && (+r.openAmt || 0) > 0.005 && String(r.date || '').slice(0, 7) < mk;
        }).sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
        pool.forEach(function (r) {
          if (left <= 0.005) return;
          var open = +r.openAmt || 0;
          var take = Math.min(open, left);
          if (take <= 0.005) return;
          r.openAmt = round2(open - take);
          if (r.openAmt <= 0.005) { r.openAmt = 0; r.status = '已完成'; }
          left = round2(left - take);
          var c = cBy[mk][0];
          r.settledBy = r.settledBy || [];
          r.settledBy.push({ collect: c.id, amt: round2(take) });
          c.applied = c.applied || [];
          c.applied.push({ id: r.id, amt: round2(take), date: r.date, title: r.title, party: r.party });
          c.settled = round2((+c.settled || 0) + take);
        });
      });
      (d.records.payable || []).forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (!mk || mk >= DATA_END) return;
        var open = +r.openAmt || 0;
        if (open <= 0.005) return;
        r.paid = round2((+r.paid || 0) + open);
        r.openAmt = 0;
        r.status = '已完成';
        // 记一笔「下月付清」，这样历史月份的应付余额也有 1 个月挂账，不会全是 0
        r.settledBy = [{ at: monthStr(monthAbs(mk) + 1), amt: open, seed: true }];
      });
    })();

    // 余额序列：全部由明细记录推导，保证与各模块勾稽（P1-5 / v7 累计口径）
    // 应收/应付余额 = 截至该月末所有未结清单据之和（见 computeRecvPaySeries）
    // 资金余额 = 期初货币资金 + 逐月资金净流量累计，期初取 270400 使 2026-08 精确落在 1,414,200
    var datMonths = MONTHS.slice(0, MONTHS.indexOf(DATA_END) + 1);
    var cash = {};
    var runCash = 270400;
    datMonths.forEach(function (month) {
      var fm = d.records.fund.filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
      var net = fm.reduce(function (a, r) { return a + (r.dim === '流入' ? (r.amount || 0) : -(r.amount || 0)); }, 0);
      runCash += net;
      cash[month] = round2(runCash);
    });
    var ser = computeRecvPaySeries(d);
    d.series.receivable = ser.recv;
    d.series.payable = ser.pay;
    d.series.fund = cash;
    d.series.bank = Object.assign({}, cash);
    d.opening.cash = 270400;
    d.opening.bank = 270400;
    d.reconcileStamp = { builtAt: new Date().toISOString(), months: datMonths.length };
    // 留一条初始化痕迹，让「操作日志」第一次打开就有内容可看（不是伪造用户操作）
    var recN = 0;
    Object.keys(d.records).forEach(function (k) { recN += (d.records[k] || []).length; });
    d.audit = [{
      t: new Date().toISOString(), action: 'seed', mod: '', id: '', title: '',
      note: '载入演示账套 ' + datMonths[0] + ' ～ ' + datMonths[datMonths.length - 1] + '，共 ' + recN + ' 条记录'
    }];
    // —— v29：给演示账套补上「单位标准成本」——
    // 演示数据以前只有实际成本、没有标准，所以差异分析一打开就是空的（只能看到实际）。
    // 这里按「标准 ≈ 实际 × 0.94~1.12」的确定性抖动回填 stdUnit（用自建 rng，不动 Math.random，
    // 保证其余模块的随机序列一位不变、8 月定版数字一位不差），这样开箱就能看到有利/不利差异。
    (function seedStdCost() {
      (d.records.cost || []).forEach(function (r) {
        if (+r.stdUnit > 0) return;
        if (+r.stdPrice > 0 && +r.stdQty > 0) return;   // v32：已经有标准单价/用量的不再合成 stdUnit
        var q = +r.qty || 0, amt = +r.amount || 0;
        if (!q || !amt) return;
        var f = 0.94 + rng(hash('std' + r.id))() * 0.18;   // 0.94 ~ 1.12
        r.stdUnit = Math.round(amt / q * f * 100) / 100;
      });
    })();
    // v31：演示账套预置一张物料标准表，打开「物料标准表」就能看到长什么样。
    // 只给标准单价（不给标准用量），避免给演示数据编出假的耗用量；不影响任何既有数字。
    (function seedMaterials() {
      if (Array.isArray(d.materials) && d.materials.length) return;
      d.materials = [
        { id: 'mat-demo-1', name: '镀锌钢板', unit: '吨', stdPrice: 4200, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-2', name: '铝型材', unit: '吨', stdPrice: 8600, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-3', name: '注塑粒子', unit: '吨', stdPrice: 9800, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-4', name: '包装纸箱', unit: '个', stdPrice: 3.6, stdQty: 0, taxRate: '13%' },
        { id: 'mat-demo-5', name: '外协加工', unit: '小时', stdPrice: 85, stdQty: 0, taxRate: '6%' }
      ];
    })();

    return d;
  }

  /* ---------- 持久化 ---------- */
  // 造种时 generateMonth 需要读取全局 db（预算/目标/meta），因此先落好空库再填充
  function seedFresh() {
    db = freshDB();
    rebuildMonths();      // 必须先把 MONTHS 填满，seedInto 才能逐月造数
    return seedInto(db);
  }
  /* ---------- 附件（v25：按账套隔离，删记录连带删） ---------- */
  // 附件 blob 存在 IndexedDB（app 侧），key 必须带账套前缀，
  // 否则多账套并存时「清理孤儿附件」会把别的账套的文件当孤儿删掉。
  function attachPrefix() { return 'bk_' + curBook + '::'; }
  // 删这些记录之前，把它们的附件 id 连同当前账套一起交给调用方（app 侧）去 IndexedDB 删
  function attachIdsOf(list) {
    var out = [];
    (list || []).forEach(function (r) {
      (r && r.files || []).forEach(function (f) { if (f && f.id) out.push(String(f.id)); });
    });
    return out;
  }
  function newAttachId() {
    return attachPrefix() + 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  // 撤销栈里那些「还能被恢复」的记录，它们的附件不能被清理掉
  function trashedAttachIds() {
    var out = [];
    (undoStack || []).forEach(function (e) {
      if (!e) return;
      if (e.rec) out = out.concat(attachIdsOf([e.rec]));
      if (e.recs) out = out.concat(attachIdsOf(e.recs));
      if (e.created) (e.created).forEach(function (x) { out = out.concat(attachIdsOf([x && x.rec ? x.rec : x])); });
      // v28：按年清理的撤销条目把该年记录分模块存在 byMod 里，这些附件也得保护住，
      // 否则清理后可撤销、但附件已经被 gcAttachments() 收走了。
      if (e.byMod) Object.keys(e.byMod).forEach(function (k) { out = out.concat(attachIdsOf(e.byMod[k] || [])); });
    });
    return out;
  }
  // 恢复备份时把附件 id 换成当前账套前缀（换了账套还能正常清理/打开）
  function remapAttachIds(map) {
    var n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        (r.files || []).forEach(function (f) {
          if (map && map[f.id]) { f.id = map[f.id]; n++; }
        });
      });
    });
    if (n) save(true);
    return n;
  }
  // app 侧注册：记录被删后要顺手清掉它的附件（IndexedDB 在 app 侧）
  var fileHook = null;
  function setFileHook(fn) { fileHook = fn; }
  function fireFileHook(ids) {
    if (!fileHook || !ids || !ids.length) return;
    try { fileHook(ids); } catch (e) { }
  }
  /* ---------- 存储用量与按年归档（v7） ---------- */
  function storageUsage() {
    var base = curBook === 'main' ? STORE_KEY : STORE_KEY + '::b::' + curBook;
    var bytes = 0, keys = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        var hit = (curBook === 'main')
          ? (key === base || key === base + '::meta' || key.indexOf(base + '::rec::') === 0)
          : (key.indexOf(base + '::') === 0);
        if (!hit) continue;
        keys++;
        var v = localStorage.getItem(key) || '';
        bytes += key.length + v.length * 2;   // localStorage 按 UTF-16 计
      }
    } catch (e) { }
    var LIMIT = 5 * 1024 * 1024;
    return { bytes: bytes, kb: Math.round(bytes / 1024), keys: keys, limit: LIMIT, pct: Math.min(1, bytes / LIMIT), records: bookRecCount() };
  }
  /* ---------------- v92：导出与归档 ---------------- */
  // 内容指纹：把「这一年有哪些记录、每条的关键字段」压成一个短字符串。
  // 用途只有一个 —— 归档文件导出去之后再拿回来时，能一眼看出来
  // 「文件里的数」和「库里现在的数」是不是同一份，不用逐行对。
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  // 只看「会进报表」的字段：金额/日期/状态/往来单位，改动标题或备注不算换了版本
  var FP_KEYS = ['date', 'amount', 'party', 'status', 'kind', 'rate', 'taxAmt', 'paid', 'collected', 'recovered'];
  function rowFp(r) {
    var parts = [];
    for (var i = 0; i < FP_KEYS.length; i++) {
      var v = r[FP_KEYS[i]];
      if (v == null || v === '') continue;
      parts.push(FP_KEYS[i] + '=' + (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
    }
    return parts.join('|');
  }
  function dataFingerprint(recs) {
    var ks = Object.keys(recs || {}).sort(), buf = [];
    ks.forEach(function (k) {
      var rows = (recs[k] || []).slice().filter(function (r) { return r && r.status !== '已作废'; });
      rows.sort(function (a, b) { return String(a.id || '').localeCompare(String(b.id || '')); });
      rows.forEach(function (r) { buf.push(k + ':' + (r.id || '') + ':' + rowFp(r)); });
    });
    return fnv1a(buf.join('\n'));
  }
  // 某一年在库里的「事实」：条数、指纹、附件数、月份覆盖
  function yearFacts(year) {
    var y = String(year || '').slice(0, 4);
    var recs = {}, months = {}, n = 0, files = 0, byMod = {};
    Object.keys(db.records || {}).forEach(function (k) {
      var rows = (db.records[k] || []).filter(function (r) { return String(r.date || '').slice(0, 4) === y; });
      if (!rows.length) return;
      recs[k] = rows; n += rows.length; byMod[k] = rows.length;
      rows.forEach(function (r) {
        var m = String(r.date || '').slice(0, 7);
        if (m) months[m] = (months[m] || 0) + 1;
        files += (r && r.files || []).length;
      });
    });
    return {
      year: y, count: n, byMod: byMod, months: months, files: files,
      fp: dataFingerprint(recs), records: recs
    };
  }
  // 归档台账：db.archives 里每一条 = 一份已经导出去的文件
  function archiveList() { return (db.archives || []).slice().reverse(); }
  function archiveOfYear(year) {
    var y = String(year || '').slice(0, 4);
    return (db.archives || []).filter(function (a) { return a.year === y; });
  }
  function archiveAdd(entry) {
    if (!Array.isArray(db.archives)) db.archives = [];
    // 同一年同一个指纹只留最新一条，避免反复导出把台账撑满
    db.archives = db.archives.filter(function (a) {
      return !(a.year === entry.year && a.fp === entry.fp && a.kind === entry.kind);
    });
    db.archives.push(entry);
    if (db.archives.length > 200) db.archives = db.archives.slice(db.archives.length - 200);
    save();
    return entry;
  }
  function archiveLog(list) { db.archives = list || []; save(); }
  // 缺口清单：一年 12 个月，哪个月一条记录都没有 —— 归档前先照亮一下，
  // 免得把「漏录的月份」当成「这个月没生意」一起封存。
  function archiveGaps(year) {
    var y = String(year || '').slice(0, 4);
    var f = yearFacts(y), gaps = [], have = [];
    for (var m = 1; m <= 12; m++) {
      var key = y + '-' + ('0' + m).slice(-2);
      if (f.months[key]) have.push({ month: key, n: f.months[key] });
      else gaps.push(key);
    }
    return { year: y, gaps: gaps, have: have, count: f.count, fp: f.fp, files: f.files };
  }
  // 核对：台账里最新那份归档，跟库里现在的数还对得上吗
  // 返回 { status:'ok'|'changed'|'none', ledger, now, delta }
  function archiveVerify(year) {
    var y = String(year || '').slice(0, 4);
    var now = yearFacts(y);
    var list = archiveOfYear(y);
    if (!list.length) return { status: 'none', year: y, now: now, ledger: null };
    var last = list[list.length - 1];
    var same = last.fp === now.fp && +last.count === +now.count;
    return {
      status: same ? 'ok' : 'changed', year: y, now: now, ledger: last,
      delta: { count: now.count - (+last.count || 0), files: now.files - (+last.files || 0) }
    };
  }
  // 多年一起归档：一个文件装几年，省得一年一个文件、十几份散在下载目录里
  function multiYearSlice(years) {
    var ys = (years || []).map(function (y) { return String(y || '').slice(0, 4); })
      .filter(function (y) { return /^\d{4}$/.test(y); })
      .sort();
    var out = {}, n = 0, byYear = {};
    ys.forEach(function (y) {
      var f = yearFacts(y);
      if (!f.count) return;
      byYear[y] = { count: f.count, fp: f.fp, files: f.files, months: f.months };
      Object.keys(f.records).forEach(function (k) {
        (out[k] || (out[k] = [])).push.apply(out[k], f.records[k]);
        n += f.records[k].length;
      });
    });
    var bkName = (db.settings && db.settings.bookName) || '多年归档';
    return {
      kind: 'fin-workbench-years', v: VERSION, years: Object.keys(byYear).sort(),
      at: new Date().toISOString(), book: bkName, count: n, byYear: byYear,
      fp: dataFingerprint(out),
      data: {
        version: VERSION, exportedAt: new Date().toISOString(),
        meta: { bookStart: db.meta && db.meta.bookStart || '', bookName: bkName, importedFor: 'years-archive' },
        settings: Object.assign({}, db.settings || {}, { bookName: bkName }),
        opening: JSON.parse(JSON.stringify(db.opening || {})),
        records: out
      }
    };
  }
  // 年份列表（含库里有记录但没归档的年）
  // 年份列表（含库里有记录但没归档的年）
  // 按年切片：只导出某一年，给「一年一归档」用
  function yearSlice(year) {
    var y = String(year || '').slice(0, 4);
    var out = {};
    var n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      var rows = (db.records[k] || []).filter(function (r) { return String(r.date || '').slice(0, 4) === y; });
      if (rows.length) { out[k] = rows; n += rows.length; }
    });
    // v27：这个文件以前「只能看不能装」——导出的是 {records} 扁平结构，
    // 而 restore 认的是备份格式 {data:{records}}，直接拿去恢复必定报「格式不正确」。
    // 现在补一个 data 壳，导出的文件本身就能当备份恢复进另一个账套。
    var bkName = (db.settings && db.settings.bookName) || (y + ' 年归档');
    // v92：归档文件自带「指纹 + 月份覆盖 + 附件清单」。
    // 以后拿它对账时，不用逐行比，先看 fp 一致不一致就知道是不是同一份数。
    var facts = yearFacts(y);
    var files = [];
    Object.keys(out).forEach(function (k) {
      (out[k] || []).forEach(function (r) {
        (r && r.files || []).forEach(function (f) {
          files.push({ id: f.id, name: f.name, rec: r.id, mod: k, size: f.size || 0 });
        });
      });
    });
    return {
      kind: 'fin-workbench-year', v: VERSION, year: y, at: new Date().toISOString(), book: bkName,
      count: n, records: out,
      fp: facts.fp, months: facts.months, files: files, filesTotal: files.length,
      data: {
        version: VERSION,
        exportedAt: new Date().toISOString(),
        meta: { bookStart: db.meta && db.meta.bookStart || '', bookName: bkName, importedFor: 'year-archive' },
        settings: Object.assign({}, db.settings || {}, { bookName: bkName }),
        opening: JSON.parse(JSON.stringify(db.opening || {})),
        records: out
      }
    };
  }
  // v27：某一年份的记录上挂着多少个附件 —— 「清理该年」前要如实告诉用户会丢多少文件
  function attachCountOfYear(year) {
    var y = String(year || '').slice(0, 4), n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (String(r.date || '').slice(0, 4) !== y) return;
        n += (r && r.files || []).length;
      });
    });
    return n;
  }
  function yearCount(year) {
    var y = String(year || '').slice(0, 4), n = 0;
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) { if (String(r.date || '').slice(0, 4) === y) n++; });
    });
    return n;
  }
  // 清理某一年（调用前务必先导出该年备份）
  // v27：清掉的记录如果带附件，附件也一并回收 —— 否则按年归档清完，
  // 文件库里那些 blob 会一直占着几个 GB，而界面上已经看不到任何入口。
  // v28：这一步现在可撤销（Ctrl+Z）。能塞进撤销栈时先不删附件 —— 附件 id 会被
  //   trashedAttachIds() 保护，撤销后原文件还能打开；等这条撤销记录被挤出栈，
  //   下次启动的 gcAttachments() 才真正回收。数据量太大塞不进栈时，退回老行为
  //   （直接回收附件）并在 lastPurgeInfo 里标 undoable=false，让界面如实告知。
  var lastPurge = null;
  function lastPurgeInfo() { return lastPurge; }
  function purgeYear(year, opt) {
    var y = String(year || '').slice(0, 4);
    if (!/^\d{4}$/.test(y)) return 0;
    var n = 0, byMod = {};
    Object.keys(db.records || {}).forEach(function (k) {
      var keep = [];
      (db.records[k] || []).forEach(function (r) {
        if (String(r.date || '').slice(0, 4) === y) { n++; (byMod[k] || (byMod[k] = [])).push(r); } else keep.push(r);
      });
      db.records[k] = keep;
    });
    lastPurge = null;
    if (!n) return 0;
    var entry = { type: 'purgeYear', byMod: byMod, label: '清理 ' + y + ' 年 ' + n + ' 条' };
    var size = 0;
    try { size = JSON.stringify(entry).length; } catch (e) { size = 0; }
    var undoable = size > 0 && size <= UNDO_MAX_BYTES;
    if (undoable) {
      pushUndo(entry);                       // 附件先留着，撤销栈保护它
    } else {
      var all = [];
      Object.keys(byMod).forEach(function (k) { all = all.concat(byMod[k]); });
      fireFileHook(attachIdsOf(all));        // 塞不进栈 → 直接回收，界面会说明不可撤销
    }
    logAudit('purge', null, null, { note: '清理 ' + y + ' 年数据 ' + n + ' 条' + (undoable ? '（可撤销）' : '（数据量大，不可撤销）') });
    dropIndex();
    rebuildMonths();
    rebuildAllSeries();
    save(true);
    lastPurge = { year: y, n: n, undoable: undoable, bytes: size };
    return n;
  }

  /* ---------- 附件元数据（v7：文件本身存 IndexedDB，这里只存清单） ---------- */
  function addAttach(kind, id, meta) {
    var r = (db.records[kind] || []).filter(function (x) { return x.id === id; })[0];
    if (!r || !meta || !meta.id) return null;
    r.files = r.files || [];
    r.files.push({ id: meta.id, name: String(meta.name || '附件'), size: +meta.size || 0, type: String(meta.type || '') });
    save(true);
    return r.files;
  }
  function delAttach(kind, id, fileId) {
    var r = (db.records[kind] || []).filter(function (x) { return x.id === id; })[0];
    if (!r || !r.files) return false;
    r.files = r.files.filter(function (f) { return f.id !== fileId; });
    save(true);
    return true;
  }
  function allAttachIds() {
    var out = [];
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        (r.files || []).forEach(function (f) { out.push(f.id); });
      });
    });
    return out;
  }

  /* ---------- 多账套（v7） ----------
     一个浏览器里放多套账（比如两家公司、或「正式账 + 试算账」），
     各自独立的 localStorage 前缀，互不干扰；'main' 沿用老 key，老数据零迁移。 */
  function readBooks() {
    try {
      var j = JSON.parse(localStorage.getItem(BOOKS_KEY) || 'null');
      if (j && Array.isArray(j.list)) return j;
    } catch (e) { }
    return { list: [] };
  }
  function writeBooks(r) { try { localStorage.setItem(BOOKS_KEY, JSON.stringify(r)); } catch (e) { } }
  function bookRecCount() {
    var n = 0;
    Object.keys((db && db.records) || {}).forEach(function (k) { n += (db.records[k] || []).length; });
    return n;
  }
  function touchBook() {
    var r = readBooks();
    var e = null;
    for (var i = 0; i < r.list.length; i++) if (r.list[i].id === curBook) e = r.list[i];
    if (!e) { e = { id: curBook, name: '', at: '', records: 0 }; r.list.push(e); }
    e.name = (db && db.settings && db.settings.bookName) || (curBook === 'main' ? '默认账套' : '账套 ' + curBook);
    e.at = (db && db.updatedAt) || new Date().toISOString();
    e.records = bookRecCount();
    writeBooks(r);
  }
  function books() {
    var r = readBooks();
    // 扫描实际存在的账套前缀，注册表丢了也能找回来
    var seen = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        if (key.indexOf(STORE_KEY) !== 0) continue;
        var m = key.match(/::b::([a-z0-9_-]{1,24})::/);
        if (m) seen[m[1]] = 1;
      }
    } catch (e) { }
    Object.keys(seen).forEach(function (id) {
      if (!r.list.some(function (x) { return x.id === id; })) r.list.push({ id: id, name: '账套 ' + id, at: '', records: 0 });
    });
    if (!r.list.some(function (x) { return x.id === 'main'; })) {
      r.list.unshift({ id: 'main', name: '默认账套', at: '', records: 0 });
    }
    r.list.forEach(function (x) { x.current = x.id === curBook; });
    return r.list;
  }
  function bookId() { return curBook; }
  function switchBook(id) {
    if (!/^[a-z0-9_-]{1,24}$/.test(String(id || ''))) return false;
    if (id === curBook) return false;
    save(true);
    curBook = id;
    try { localStorage.setItem(CUR_KEY, id); } catch (e) { }
    undoStack = [];
    closedBlocked = null;
    load();
    return true;
  }
  function newBook(name) {
    save(true);
    var id = 'b' + Date.now().toString(36);
    curBook = id;
    try { localStorage.setItem(CUR_KEY, id); } catch (e) { }
    db = freshDB();
    var now = new Date();
    db.meta.bookStart = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
    db.meta.seeded = true; db.meta.demo = false; db.meta.dataEnd = '';
    db.settings.bookName = String(name || '').trim() || '新账套';
    db.settings.brand = '单机版 · 自建账套';
    db.settings.demo = false;
    rebuildMonths();
    undoStack = [];
    save(true);
    return db;
  }
  function renameBook(id, name) {
    var nm = String(name || '').trim();
    if (!nm) return false;
    var r = readBooks();
    var e = null;
    for (var i = 0; i < r.list.length; i++) if (r.list[i].id === id) e = r.list[i];
    if (!e) { e = { id: id, name: nm, at: '', records: 0 }; r.list.push(e); }
    e.name = nm;
    writeBooks(r);
    if (id === curBook) { db.settings.bookName = nm; save(true); }
    return true;
  }
  function bookPrefix(id) { return id === 'main' ? STORE_KEY : STORE_KEY + '::b::' + id; }

  /* 复制一套账：读源账套的全部分片，原样写到新前缀下。
     用途：留一份「结账时的样子」、做「如果…」推演、给老板发只读副本。
     注意：源账套若正在使用，先 flush 再读，避免复制到半截状态。 */
  function copyBook(srcId, name) {
    var list = readBooks().list;
    var src = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === srcId) src = list[i];
    if (!src) return { error: '源账套不存在' };
    save(true);
    var sp = bookPrefix(srcId);
    var metaRaw = null;
    try { metaRaw = localStorage.getItem(sp + '::meta'); } catch (e) { metaRaw = null; }
    if (!metaRaw) return { error: '源账套没有数据可复制' };
    var nm = String(name || '').trim() || (src.name + ' 副本');
    var nid = 'b' + Date.now().toString(36);
    var np = bookPrefix(nid);
    try {
      var d = JSON.parse(metaRaw);
      if (!d.settings) d.settings = {};
      d.settings.bookName = nm;
      d.updatedAt = new Date().toISOString();
      localStorage.setItem(np + '::meta', JSON.stringify(d));
      var shards = [];
      for (var j = 0; j < localStorage.length; j++) {
        var key = localStorage.key(j) || '';
        if (key.indexOf(sp + '::rec::') === 0) shards.push(key);
      }
      shards.forEach(function (k) {
        localStorage.setItem(np + '::rec::' + k.slice((sp + '::rec::').length), localStorage.getItem(k) || '[]');
      });
      localStorage.setItem(np, localStorage.getItem(sp) || JSON.stringify({ v: VERSION, sharded: 1, t: d.updatedAt }));
    } catch (e) {
      // 复制失败时清掉写了一半的分片，避免留下一个「空壳账套」
      try {
        var kill = [];
        for (var z = 0; z < localStorage.length; z++) {
          var kk = localStorage.key(z) || '';
          if (kk.indexOf(np) === 0) kill.push(kk);
        }
        kill.forEach(function (k) { localStorage.removeItem(k); });
      } catch (e2) { }
      return { error: '存储空间不足，复制失败（已清理残留）' };
    }
    var r = readBooks();
    r.list.push({ id: nid, name: nm, at: new Date().toISOString(), records: src.records || 0 });
    writeBooks(r);
    return { id: nid, name: nm, records: src.records || 0 };
  }

  function deleteBook(id) {
    if (id === 'main') return false;
    var pre = bookPrefix(id);
    try {
      var kill = [];
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i) || '';
        if (key.indexOf(pre) === 0) kill.push(key);
      }
      kill.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { }
    var r = readBooks();
    r.list = r.list.filter(function (x) { return x.id !== id; });
    writeBooks(r);
    if (curBook === id) {
      curBook = 'main';
      try { localStorage.setItem(CUR_KEY, 'main'); } catch (e) { }
      load();
    }
    return true;
  }

  function load() {
    dropIndex();
    // 撤销栈随数据恢复（老数据没有就是空）
    undoStack = [];

    var raw = null;
    try { curBook = localStorage.getItem(CUR_KEY) || 'main'; } catch (e) { curBook = 'main'; }
    if (!/^[a-z0-9_-]{1,24}$/.test(curBook)) curBook = 'main';
    try { saveInterrupted = !!localStorage.getItem(dirtyKey()); } catch (e) { saveInterrupted = false; }
    try { raw = localStorage.getItem(bookKey()); } catch (e) { raw = null; }
    if (raw && raw.indexOf('"sharded"') >= 0) {
      var sharded = readSharded();
      if (sharded && sharded.records && Object.keys(sharded.records).length) {
        var sd = migrate(sharded);
        db = sd;
        rebuildMonths();
        undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
        return db;
      }
    }
    if (!raw) {
      seedFresh();
      save(true);
      return db;
    }
    try {
      var parsed = JSON.parse(raw);
      db = migrate(parsed);
    } catch (e) {
      seedFresh();
    }
    rebuildMonths();
    undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
    return db;
  }

  // 从明细记录推导余额序列（不依赖种子，导入旧备份后也能自愈）
  function rebuildSeriesFromRecords(d) {
    // 注意：migrate() 在 rebuildMonths() 之前执行，此时 MONTHS 还可能是空的，
    // 所以这里必须自己扫一遍记录生成月份列表，不能依赖 MONTHS。
    var datEnd = (d.meta && d.meta.dataEnd) || DATA_END;
    var bs0 = (d.meta && /^\d{4}-\d{2}$/.test(String(d.meta.bookStart || ''))) ? d.meta.bookStart : '';
    var lo = monthAbs(bs0 || MONTH_START), hi = monthAbs(datEnd);
    if (hi < lo) hi = lo + 11;
    Object.keys(d.records || {}).forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        var mm = String(r.date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(mm)) return;
        var a = monthAbs(mm);
        if (a < lo) lo = a;
        if (a > hi) hi = a;
      });
    });
    var datMonths = [];
    for (var i = lo; i <= hi; i++) datMonths.push(monthStr(i));
    var cash = {};
    var op = (d.opening && d.opening.cash) || 0;
    var runCash = op;
    datMonths.forEach(function (month) {
      var fm = (d.records.fund || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
      runCash += fm.reduce(function (a, r) { return a + (r.dim === '流入' ? (r.amount || 0) : -(r.amount || 0)); }, 0);
      cash[month] = round2(runCash);
    });
    // v7：应收/应付改成累计口径，统一走 computeRecvPaySeries
    var ser = computeRecvPaySeries(d);
    var recv = ser.recv, pay = ser.pay;
    d.series.receivable = recv;
    d.series.payable = pay;
    d.series.fund = cash;
    d.series.bank = Object.assign({}, cash);
    return d.series;
  }

  function migrate(p) {
    var base = freshDB();
    // P2-2：版本校验 —— 数据来自更高版本的构建时，先留档再降级读取，避免新版字段被静默丢弃
    var pv = +p.version || 1;
    if (pv > VERSION) {
      try {
        localStorage.setItem(STORE_KEY + '_RESCUE_' + pv + '_' + Date.now(), JSON.stringify(p));
      } catch (e) { }
      if (window.console && console.warn) {
        console.warn('[迁移] 检测到更高版本数据 v' + pv + '，当前程序为 v' + VERSION + '，已备份原始数据并尝试兼容读取');
      }
      migratedFromNewer = pv;
    }
    var d = Object.assign({}, base, p);
    d.settings = Object.assign({}, base.settings, p.settings || {});
    d.budgets = Object.assign({}, base.budgets, p.budgets || {});
    d.targets = Object.assign({}, base.targets, p.targets || {});
    d.meta = Object.assign({}, base.meta, p.meta || {});
    MODULES.forEach(function (m) {
      if (m.kind === 'overview') return;
      if (!d.records[m.k]) d.records[m.k] = [];
      if (!d.fields[m.k] || !d.fields[m.k].length) d.fields[m.k] = defaultFields(m);
      if (!d.dims[m.k] || !d.dims[m.k].length) d.dims[m.k] = (DIMS[m.k] || []).slice();
    });

    // —— 版本迁移（按 version 逐级抬升，缺失字段才补，已有数据不动）——
    var from = +d.version || 1;
    if (from < 3) {
      // v2→v3：新增审计日志 / 期初余额 / 关账记录容器
      if (!Array.isArray(d.audit)) d.audit = [];
      if (!d.opening || typeof d.opening !== 'object') d.opening = base.opening;
      if (!d.closings || typeof d.closings !== 'object') d.closings = {};
      if (!d.reports || typeof d.reports !== 'object') d.reports = base.reports;
      d.version = 3;
    }
    if (from < 4) {
      // v3→v4：新增常用单据模板与月结向导勾选状态
      if (!Array.isArray(d.templates)) d.templates = [];
      if (!d.wizard || typeof d.wizard !== 'object') d.wizard = {};
      d.version = 4;
    }
    if (from < 5) {
      // v4→v5：新增年末结转记录（老数据一律视为「未做过结转」，本年利润照旧显示）
      if (!d.yearClose || typeof d.yearClose !== 'object') d.yearClose = {};
      d.version = 5;
    }
    if (from < 6) {
      // v5→v6：账套信息（名称 / 启用月 / 是否演示数据）与教程标记
      if (!d.meta) d.meta = {};
      if (typeof d.meta.bookStart !== 'string') d.meta.bookStart = '';
      if (d.meta.demo == null) d.meta.demo = true;
      if (d.settings.bookName == null) d.settings.bookName = '';
      if (d.settings.guideSeen == null) d.settings.guideSeen = true;   // 老用户不弹新手提示
      d.version = 6;
    }
    if (from < 7) {
      // v6→v7：应收/应付余额由「当月单据」改为「累计未结」，老数据的序列要整体重算
      d.series = d.series || {};
      rebuildSeriesFromRecords(d);
      d.version = 7;
    }
    if (from < 8) {
      // v7→v8：收入单加「实际到账金额」、报销单加「实际付款金额」
      d.fields = d.fields || {};
      [['income', { k: 'actualIn', label: '实际到账金额', type: 'money', show: 1, req: 0 }],
       ['expense', { k: 'actualOut', label: '实际付款金额', type: 'money', show: 1, req: 0 }]
      ].forEach(function (pair) {
        var mk2 = pair[0], fdef = pair[1];
        d.fields[mk2] = d.fields[mk2] || [];
        var has = d.fields[mk2].some(function (x) { return x.k === fdef.k; });
        if (!has) d.fields[mk2].push(Object.assign({}, fdef));
      });
      d.version = 8;
    }
    if (from < 9) {
      // v8→v9：新增「导出股东月报 PPT」，数据结构无变化，仅刷新版本号
      d.version = 9;
    }
    if (from < 10) {
      // v9→v10：经营总结 PPT 支持月/季/年，新增期间聚合 API，数据结构无变化
      d.version = 10;
    }
    if (from < 11) {
      // v10→v11：应收应付管理增强 + 报表按月/季/年导出，纯计算层（无数据结构变更）
      d.version = 11;
    }
    if (from < 12) {
      // v11→v12：三大报表按《小企业会计准则》口径修正（纯计算层，仅补两个权益科目字段）
      if (d.reports && typeof d.reports === 'object') {
        if (typeof d.reports.capitalReserve !== 'number') d.reports.capitalReserve = 0;
        if (typeof d.reports.surplusReserve !== 'number') d.reports.surplusReserve = 0;
      }
      d.version = 12;
    }
    if (from < 13) {
      // v12→v13：利润表补财务费用/投资收益/营业外收支；现金流量表筹资不再轧差；
      // 勾稽拆成「真核对/提示/定义性恒等」；资金台账新增可选「现金流项目」列。
      // 以上均为纯计算层/可选字段，无数据结构变更，此处仅把版本号抬到 13 保持迁移链完整。
      d.version = 13;
    }
    if (from < 14) {
      // v13→v14：新增损益补齐（linkedPnl 标记）与折旧计提（source='depreciation'），
      // 均为纯增量可选字段，老数据没有这些字段时视作未补挂/未计提，无需补值。
      d.version = 14;
    }
    if (from < 15) {
      // v14→v15：折旧生命周期字段（资产状态 / 处置日期 / 费用归属）与模块开关 modulesOff，
      // 全部为纯增量：老资产没有这些字段时按「正常、未处置、计入管理费用」处理。
      d.version = 15;
    }
    if (from < 16) {
      // v16：新增可选字段（assetName / disposal* / depRun / modulesOff），无需改数据，只抬版本号
      d.version = 16;
    }
    if (from < 17) {
      // v17：把「只有累计折旧、没有原值」的资产行标成 source='depreciation'。
      // 这类行是历史导入时带进来的累计折旧，不是台账行：标了之后折旧引擎跳过、
      // 卡片不再给处置入口、折旧表口径不变（原值仍为 0，报表数字一个不动）。
      (d.records.asset || []).forEach(function (r) {
        if (!r.source && !(+r.original || 0) && (+r.dep || 0) > 0) r.source = 'depreciation';
      });
      d.version = 17;
    }
    if (from < 18) {
      // v18：新增可选字段（账套副本名 / dirty 标记），无需改数据，只抬版本号
      d.version = 18;
    }
    if (from < 19) {
      // v19：期初挂账按客户导入 / 批量导入带「现金流项目」；字段全可选，旧库无损
      d.version = 19;
    }
    if (from < 20) {
      // v20：侧栏分组与折叠状态（settings.navOpen）；纯 UI 状态，旧库无损
      d.version = 20;
    }
    if (from < 21) {
      // v21：外观配色主题（存本机 FIN_WORKBENCH_THEME，不进账套数据）；无字段变更，旧库无损
      d.version = 21;
    }
    if (from < 22) {
      // v22：复制上月会写 copiedFrom / copiedAt（可选字段，用于「同一条不重复搬」）；其余全是读侧功能，旧库无损
      d.version = 22;
    }
    if (from < 23) {
      // v23：全是读侧能力（漏录检查、重复检查、对账单导出）+ 一个本机设置 pageSize，数据结构没有变化
      d.version = 23;
    }
    if (from < 24) {
      // v24：批量导入跳过逐条重建、批量付款、对账单五段式——都只是算法与界面，没有新增字段
      d.version = 24;
    }
    if (from < 25) {
      // v25：附件 id 改成带账套前缀（新附件才有），删记录连带删附件；老附件 id 不动，旧库无损
      d.version = 25;
    }
    if (from < 26) {
      // v26：附件包 zip / 报表分页都只在 app 与界面层，没有新增或改动字段
      d.version = 26;
    }
    if (from < 27) {
      // v27：按年归档可恢复、归档清理连带回收附件 —— 老库无需改字段
      d.version = 27;
    }
    if (from < 28) {
      /* v28：清理某年改成可撤销（撤销栈里存该年记录，附件延后回收）。纯行为变更、没有新字段 */
      d.version = 28;
    }
    if (from < 29) {
      /* v29：成本记录新增可选字段 stdUnit（单位标准成本），预算模块加「标准成本」维度。
         老数据没有 stdUnit 时差异分析只报实际、不编标准，因此无需补值。 */
      d.version = 29;
    }
    if (from < 30) {
      /* v30：成本记录新增 stdPrice（标准单价）/ stdQty（标准用量），用于把差异拆成价格差异与用量差异。
         老数据没有这两个字段时，明细下钻只做「标准 = 单位标准 × 业务量」的整体对比，不硬拆。 */
      d.version = 30;
    }
    if (from < 31) {
      /* v31：新增「物料标准表」db.materials（物料名称 → 标准单价 / 标准用量 / 单位）。
         录成本记录时按事项里的物料名自动带出这两个字段，差异表就自动有价格/用量拆分。
         纯新增集合，老库没有就是空表，不影响任何既有数字。 */
      if (!Array.isArray(d.materials)) d.materials = [];
      d.version = 31;
    }
    if (from < 32) {
      /* v32：没有新字段。只是三段标准成本的计算口径补上「标准单价 × 标准用量」，
         以及演示账套两条成本记录改成像样的物料名并补上标准单价/标准用量。 */
      d.version = 32;
    }
    if (from < 33) {
      /* v33：没有新字段。预算的「实际发生」改成默认从账里取（销售预算→营业收入、
         管理预算→管理费用……），老记录一律标 actualMode:'manual' 保持原数字不变；
         预测准确率改成与真实资金流水对比；成本新增「按部门」视图。 */
      (d.records.budget || []).forEach(function (r) {
        if (!r.actualMode) r.actualMode = 'manual';
      });
      d.version = 33;
    }
    if (from < 34) { /* v34：责任预算按部门归集，纯计算层、没有新增字段 */ d.version = 34; }
    if (from < 35) { /* v35：责任预算趋势，纯计算层、没有新增字段 */ d.version = 35; }
    if (from < 36) {
      // v36：责任预算按月留痕容器。老库首次打开是空的（没有历史快照很正常，不会伪造）
      if (!d.ownerSnaps || typeof d.ownerSnaps !== 'object') d.ownerSnaps = {};
      d.version = 36;
    }
    if (from < 37) {
      // v37：预算调整留痕（记录上新增 budgetOrig / budgetHist，都是可选的）
      // 老记录不带这两个字段——只有真的改了预算额才会开始记，不伪造历史
      d.version = 37;
    }
    if (from < 38) {
      /* v38：区间留痕（key 形如 2026-07~2026-09，与单月共用 db.ownerSnaps）+ 预算调整记操作人。老库无损 */
      d.version = 38;
    }
    if (from < 39) {
      /* v39：部门负责人映射（db.ownerHeads）。老库补空对象；没有历史可伪造，前端显示"未指定" */
      if (!d.ownerHeads || typeof d.ownerHeads !== 'object') d.ownerHeads = {};
      d.version = 39;
    }
    if (from < 40) {
      /* v40：摘要按维度切 + 区间同比，纯计算层、没有新增字段 */
      d.version = 40;
    }
    if (from < 41) { /* v41：部门档案是纯计算层（从记录聚合），没有新增字段 */ d.version = 41; }
    if (from < 42) {
      // v42：客户标签（渠道/行业/区域）按客户名存在 db.partyTags 里，不动历史记录
      if (!d.partyTags || typeof d.partyTags !== 'object') d.partyTags = {};
      d.version = 42;
    }
    if (from < 43) {
      // v43：核销金额（writtenOff / writeOffLog）、借支（advance / offset）、待摊（amortMonths）
      // 都是记录上的可选字段，老数据没有就是没有，不用补空 —— 只推版本号
      d.version = 43;
    }
    if (from < 44) { /* v44：钱在哪 + 两个口径对照，纯计算层、没有新增字段 */ d.version = 44; }
    if (from < 45) { /* v45：流水认领 claims 是可选的，老数据不用改写；只推版本号 */ d.version = 45; }
    if (from < 46) { /* v46：预收/预付标记 prepaid 也是可选的，老数据不用改写；只推版本号 */ d.version = 46; }
    if (from < 47) { /* v47：批量认领是行为与界面，claims 结构不变；只推版本号 */ d.version = 47; }
    if (from < 48) { if (!d.claimHabits || typeof d.claimHabits !== 'object') d.claimHabits = {}; d.version = 48; }
    if (from < 49) { /* v49：录入端补名字提示，纯行为、没有新增字段 */ d.version = 49; }
    if (from < 50) { /* v50：关账前体检，纯计算层、没有新增字段 */ d.version = 50; }
    if (from < 51) { /* v51：催收记录与体检开药，纯行为 + 可选字段；老数据不用改写 */ d.version = 51; }
    if (from < 52) { /* v52：承诺回款跟踪是纯计算层，没有新增字段 */ d.version = 52; }
    if (from < 53) { /* v53：该催名单是纯计算层，没有新增字段 */ d.version = 53; }
    if (from < 54) { /* v54：该付名单是纯计算层，没有新增字段 */ d.version = 54; }
    if (from < 55) { /* v55：供应商账期放在 settings.payTerms，新库是空的，不用搬数据 */ d.version = 55; }
    if (from < 56) { /* v56：付款日历是纯计算层，没有新增字段 */ d.version = 56; }
    if (from < 57) { /* v57：模式开关。老账套保持「完整模式」，不因为升级少掉入口 */ if (!d.settings) d.settings = {}; if (!d.settings.mode) d.settings.mode = 'full'; d.version = 57; }
    if (from < 58) { /* v58：记账口径。老账套一律按权责发生制，数字一分不改；基本模式默认现金制 */
      if (!d.settings) d.settings = {};
      /* v60：默认口径一律权责发生制 —— 这套账是给老板/股东看的，
         现金制只适合自己管钱，直接当报表会漏应收、藏应付。要现金制请显式切换。 */
      if (!d.settings.basis) d.settings.basis = 'accrual';
      if (!d.stmt || typeof d.stmt !== 'object') d.stmt = {};
      d.version = 58;
    }
    if (from < 59) { /* v59：模板包导入是纯行为层，没有新增结构；只推版本号 */ d.version = 59; }
    if (from < 60) { /* v60：默认口径改成权责发生制；老账套原来若是现金制，保持原样不改数字 */
      if (!d.settings) d.settings = {};
      if (d.settings.basis !== 'cash' && d.settings.basis !== 'accrual') d.settings.basis = 'accrual';
      d.version = 60;
    }
    if (from < 61) { /* v61：期初模板包是纯行为层，只推版本号（放在 60 之后，否则版本号会被 60 覆盖回去） */ d.version = 61; }
    if (from < 62) { /* v62：对账单带出 + 模板中心，纯行为层 */ d.version = 62; }
    if (from < 63) { d.version = 63; }
    if (from < 64) { d.version = 64; }
    if (from < 65) { d.version = 65; }
    if (from < 66) {
      // v65→v66：发票加「进销项」标记。老数据全是「开出去的销项票」，一律认销项，
      // 不动金额、不改已开票进度 —— 只补一个方向字段，报表口径完全不变。
      (d.records.invoice || []).forEach(function (r) {
        if (!r.ivDir) r.ivDir = '销项';
      });
      // 发票字段定义里补一个可视的「进销项」下拉（只补，不覆盖用户自定义过的）
      d.fields = d.fields || {};
      var ivf = d.fields.invoice = d.fields.invoice || [];
      if (!ivf.some(function (f) { return f.k === 'ivDir'; })) {
        ivf.unshift({ k: 'ivDir', label: '进销项', type: 'select', show: 1, req: 1, options: ['销项', '进项'] });
      }
      d.version = 66;
    }
    if (from < 68) {
      // v67→v68：发票加「税率」（金额按不含税填，税额自动算）；应收的「账龄(天)」改成隐藏
      // （那个字段一直没人读，逾期天数按到期日现算）。都只补字段定义，不动任何金额。
      d.fields = d.fields || {};
      var ivf68 = d.fields.invoice = d.fields.invoice || [];
      if (!ivf68.some(function (f) { return f.k === 'taxRate'; })) {
        var at68 = -1;
        ivf68.forEach(function (f, i) { if (f.k === 'taxAmt' && at68 < 0) at68 = i; });
        var tr68 = { k: 'taxRate', label: '税率', type: 'select', show: 1, req: 0, options: ['13%', '9%', '6%', '3%', '1%', '0%'] };
        if (at68 >= 0) ivf68.splice(at68, 0, tr68); else ivf68.push(tr68);
      }
      var taxf68 = ivf68.filter(function (f) { return f.k === 'taxAmt'; })[0];
      if (taxf68) taxf68.show = 1;   // 税额原来隐藏，基本模式没人填，增值税汇总永远是 0
      var arf68 = (d.fields.receivable || []).filter(function (f) { return f.k === 'ageDays'; })[0];
      if (arf68) arf68.show = 0;
      d.version = 68;
    }
    if (from < 69) {
      // v68→v69：发票加「认证状态」（进项票要能标待认证）；资金加「账户」显示；
      // 新增设置项 noBillParties（不开票的往来单位）与 citRate（所得税率）。
      // 一律只补字段与默认值，不动任何金额 —— 老账套的进项票默认「已认证」，
      // 因为以前根本没这个字段，全当已抵，迁移不能把抵扣额改小。
      d.fields = d.fields || {};
      var ivf69 = d.fields.invoice = d.fields.invoice || [];
      if (!ivf69.some(function (f) { return f.k === 'verified'; })) {
        var at69 = -1;
        ivf69.forEach(function (f, i) { if (f.k === 'taxAmt' && at69 < 0) at69 = i; });
        var vf69 = { k: 'verified', label: '认证状态', type: 'select', show: 1, req: 0, options: ['已认证', '待认证'] };
        if (at69 >= 0) ivf69.splice(at69 + 1, 0, vf69); else ivf69.push(vf69);
      }
      (d.records.invoice || []).forEach(function (r) { if (r.verified == null) r.verified = '已认证'; });
      var ff69 = (d.fields.fund || []).filter(function (f) { return f.k === 'account'; })[0];
      if (ff69) ff69.show = 1;
      d.settings = d.settings || {};
      if (!d.settings.noBillParties || typeof d.settings.noBillParties !== 'object') d.settings.noBillParties = {};
      if (!(d.settings.citRate > 0)) d.settings.citRate = 0.05;
      d.version = 69;
    }
    if (from < 70) {
      // v69→v70：税率可输入、税种可输入、收入/应付加「开票情况」、价税口径设置项。
      // 只改字段定义与默认值，不动金额 —— 老账套以前是含税全额入账，
      // 这里绝不自动重算历史单据（那会把已经对好的账改成对不上）。
      d.fields = d.fields || {};
      var ivf70 = d.fields.invoice = d.fields.invoice || [];
      ivf70.forEach(function (f) {
        if (f.k === 'taxRate') {
          f.type = 'rate';
          f.options = ['13%', '9%', '6%', '5%', '3%', '1%', '0%'];
        }
      });
      (d.fields.tax || []).forEach(function (f) { if (f.k === 'taxType') f.type = 'combo'; });
      ['income', 'payable'].forEach(function (mk) {
        var arr = d.fields[mk] = d.fields[mk] || [];
        if (arr.some(function (f) { return f.k === 'noBill'; })) return;
        var nf = { k: 'noBill', label: '开票情况', type: 'select', show: 1, req: 0, options: ['开票', '不开票'] };
        var at = -1;
        arr.forEach(function (f, i) { if ((mk === 'income' ? f.k === 'actualIn' : f.k === 'paid') && at < 0) at = i; });
        if (at >= 0) arr.splice(at, 0, nf); else arr.push(nf);
      });
      d.settings = d.settings || {};
      if (d.settings.priceBasis !== 'net') d.settings.priceBasis = 'gross';
      if (!(d.settings.defaultTaxRate > 0)) d.settings.defaultTaxRate = 13;
      if (!(d.settings.surtaxRate > 0)) d.settings.surtaxRate = 0.12;
      d.version = 70;
    }
    if (from < 71) {
      // v70→v71：应收加「在途金额」（客户说已付、还没到账，先不算逾期），
      // 物料表加税率（开票明细选物料自动带税率）。都是加字段，不动任何金额。
      d.version = 71;
    }
    if (from < 72) {
      // v71→v72：费用归属（budgetItem）从隐藏改成可见，并补齐口径；费用明细维度扩容。
      // 只改字段定义，不动任何金额与历史单据的分类结果。
      d.version = 72;
    }
    if (from < 73) {
      // v72→v73：这一版全是界面与性能改动（列表分块、自动补全、批量改、搜索标亮），
      // 数据结构没动，只把版本号推上来，让老账套也知道自己已经在新版本上。
      d.version = 73;
    }
    // v72 幂等补字段：费用「费用归属」提成可见 + 维度池扩容（理由同 v70 那段，版本号可能已提前打上）
    (function () {
      d.fields = d.fields || {};
      var ef = d.fields.expense = d.fields.expense || [];
      var bi = null;
      ef.forEach(function (f) { if (f.k === 'budgetItem') bi = f; });
      var OPTS = ['营业成本', '销售费用', '管理费用', '研发费用', '财务费用', '营业外支出', '其他业务支出'];
      if (bi) {
        bi.label = '费用归属';
        bi.show = 1;
        bi.options = OPTS;
      } else {
        ef.push({ k: 'budgetItem', label: '费用归属', type: 'select', show: 1, req: 0, options: OPTS });
      }
      if (d.dims && Array.isArray(d.dims.expense)) {
        ['其他', '手续费', '利息', '罚款', '捐赠'].forEach(function (x) {
          if (d.dims.expense.indexOf(x) < 0) d.dims.expense.push(x);
        });
      }
    })();
    // v71 幂等补字段：应收「在途金额」+ 物料税率（放在版本判断之外，理由同下面 v70 那段）
    (function () {
      d.fields = d.fields || {};
      var rf = d.fields.receivable = d.fields.receivable || [];
      if (!rf.some(function (f) { return f.k === 'transitAmt'; })) {
        var nf = { k: 'transitAmt', label: '在途金额', type: 'money', show: 0, req: 0 };
        var at = -1;
        rf.forEach(function (f, i) { if (f.k === 'writtenOff' && at < 0) at = i; });
        if (at >= 0) rf.splice(at + 1, 0, nf); else rf.push(nf);
      }
      if (Array.isArray(d.materials)) {
        d.materials.forEach(function (m) { if (m && m.taxRate == null) m.taxRate = '13%'; });
      }
    })();
    // v70 幂等补字段：老账套的发票字段表里没有「价税合计」时补上。
    // 放在版本判断之外，因为有些账套在 v70 之前就被打过 70 标（中途升级过），
    // 版本号已经等于 70，from < 70 不会再进。
    (function () {
      var iv = d.fields && d.fields.invoice;
      if (!iv || iv.some(function (f) { return f.k === 'grossAmt'; })) return;
      var g = { k: 'grossAmt', label: '价税合计', type: 'money', show: 1, req: 0 };
      var at = -1;
      iv.forEach(function (f, i) { if (f.k === 'taxAmt' && at < 0) at = i; });
      if (at >= 0) iv.splice(at + 1, 0, g); else iv.push(g);
    })();
    if (!d.audit) d.audit = [];
    if (!Array.isArray(d.templates)) d.templates = [];
    if (!d.wizard || typeof d.wizard !== 'object') d.wizard = {};
    if (!d.yearClose || typeof d.yearClose !== 'object') d.yearClose = {};
    if (!Array.isArray(d.undoStack)) d.undoStack = [];
    if (!d.opening) d.opening = base.opening;
    if (!d.closings) d.closings = {};
    if (!Array.isArray(d.archives)) d.archives = [];
    if (!d.reports) d.reports = base.reports;
    if (typeof d.reports.capitalReserve !== 'number') d.reports.capitalReserve = 0;
    if (typeof d.reports.surplusReserve !== 'number') d.reports.surplusReserve = 0;

    // 余额序列缺失/残缺时，从明细记录重建（与 seedInto 同一套推导，保证勾稽成立）
    if (!d.series || !d.series.fund || !d.series.receivable || !d.series.payable) {
      d.series = d.series || {};
      rebuildSeriesFromRecords(d);
    }
    if (!d.navOrder || !d.navOrder.length) d.navOrder = base.navOrder;
    return d;
  }

  var migratedFromNewer = 0;

  var saveTimer = null;
  var shardCache = {};
  var saveInterrupted = false;          // 上次写盘是否被中途打断（配额满 / 关标签页）
  function dirtyKey() { return bookKey() + '::dirty'; }
  /* ===== v94：分片「列式」落盘 =====
     原来每条记录都是 {"id":"income-…","date":"2025-01-10","title":…}，
     字段名在每一条里重复一遍。实测一条收入记录 184 字节，其中约一半是字段名和标点。
     改成列式：字段名只在分片头出现一次，每行只存值 —— 同一条记录 98 字节（−47%）。

       {"__s":1,"f":["id","date","title",…],"r":[["income-…","2025-01-10",…],…]}

     为什么值得动：storageInfo() 的上限是 5MB，实测 20,000 条要写 8.75MB（约 418 字节/条），
     折算下来 ~12,500 条就撞墙，而撞墙之后账套是「进得去、存不进去」。
     −47% 把天花板推到 ~23,000 条。

     兼容：读的时候两种格式都认（老的纯数组、新的带 __s）。写永远写新的。
     缺失字段在行里是 null，还原时跳过 —— 全库判断都用 `== null`，null 和 undefined 等价。 */
  var SHARD_S = 1;
  function encShard(arr) {
    var list = arr || [];
    var f = [], idx = {}, i, k, r;
    for (i = 0; i < list.length; i++) {
      r = list[i];
      if (!r || typeof r !== 'object') continue;
      for (k in r) {
        if (!Object.prototype.hasOwnProperty.call(r, k)) continue;
        if (r[k] === undefined) continue;          // undefined 本来就会被 JSON 丢掉
        if (idx[k] === undefined) { idx[k] = f.length; f.push(k); }
      }
    }
    var rows = new Array(list.length);
    for (i = 0; i < list.length; i++) {
      r = list[i];
      if (!r || typeof r !== 'object') { rows[i] = null; continue; }
      var row = new Array(f.length);
      for (var j = 0; j < f.length; j++) {
        var v = r[f[j]];
        row[j] = v === undefined ? null : v;
      }
      rows[i] = row;
    }
    return JSON.stringify({ __s: SHARD_S, f: f, r: rows });
  }
  function decShard(raw) {
    var d;
    try { d = JSON.parse(raw || '[]'); } catch (e) { return []; }
    if (!d) return [];
    if (Object.prototype.toString.call(d) === '[object Array]') return d;   // v93 及更早的格式
    // 版本号要**严格相等**：将来真出 format 2，老代码宁可读成空也不能按 format 1 硬解，
    // 硬解出来的错位数据比没数据更糟（会静默写坏账）。
    if (d.__s !== SHARD_S || !d.f) return [];
    var f = d.f, rows = d.r || [], out = new Array(rows.length);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row) { out[i] = {}; continue; }
      var o = {};
      for (var j = 0; j < f.length; j++) {
        var v = row[j];
        if (v !== null && v !== undefined) o[f[j]] = v;
      }
      out[i] = o;
    }
    return out;
  }

  function readSharded() {
    var meta = null;
    try { meta = JSON.parse(localStorage.getItem(metaKey()) || 'null'); } catch (e) { meta = null; }
    if (!meta) return null;
    var recs = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && key.indexOf(recPrefix()) === 0) {
          var k = key.slice(recPrefix().length);
          var raw = localStorage.getItem(key) || '[]';
          recs[k] = decShard(raw);
          shardCache['__wbShard_' + k] = raw;
        }
      }
    } catch (e) { console.error('分片读取失败', e); }
    meta.records = recs;
    return meta;
  }

  function save(immediate, opt) {
    // v29：opt.soft = 只改设置项（如「上次看的模块/月份」），不碰记录 → 没必要让月份索引失效。
    // 以前无条件 dropIndex()，每次切模块都把索引整表重建一遍，实测占 go() 三成耗时。
    if (!(opt && opt.soft)) dropIndex();
    db.updatedAt = new Date().toISOString();
    // 关闭「自动保存」后，业务改动只标记待保存，由用户点保存徽章或调用 flush() 落盘
    if (!immediate && db.settings && db.settings.autoSave === false) {
      if (window.FB && window.FB.onDirty) window.FB.onDirty();
      return;
    }
    var write = function () {
      try {
        // v18：先立「正在写」标记，全部写完再摘掉。
        // 中途配额满时标记会留在盘上，下次打开能知道「上次没写完」，而不是默默读到混合数据。
        localStorage.setItem(dirtyKey(), String(Date.now()));
        var meta = {};
        for (var mk in db) if (mk !== 'records') meta[mk] = db[mk];
        var recs = db.records || {};
        for (var rk in recs) {
          var arr = recs[rk] || [];
          var body = encShard(arr);
          var cacheKey = '__wbShard_' + rk;
          if (shardCache[cacheKey] !== body) {
            localStorage.setItem(recPrefix() + rk, body);
            shardCache[cacheKey] = body;
          }
        }
        localStorage.setItem(metaKey(), JSON.stringify(meta));
        // 只留一个很小的指针，保证 storage 事件照常触发（跨标签页同步靠它）
        localStorage.setItem(bookKey(), JSON.stringify({ v: VERSION, sharded: 1, t: db.updatedAt }));
        touchBook();
        try { localStorage.removeItem(dirtyKey()); } catch (e0) { }
        saveInterrupted = false;
        if (window.FB && window.FB.onSaved) window.FB.onSaved();
      } catch (e) {
        console.error('保存失败', e);
        if (window.FB && window.FB.onError) window.FB.onError('localStorage 写入失败，可能空间不足');
      }
    };
    if (immediate) { write(); return; }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(write, 260);
  }

  // 从 localStorage 重新载入（另一标签页写入后用于同步），不触发种子/清库
  function reload() {
    // v23：先把防抖中的改动落盘，否则「改完立刻 reload」会读到旧快照。
    // 但如果上次的写入本来就是半截的（dirty 标记还在），不能拿内存里的数据去覆盖，只提示。
    var wasDirty = false;
    try { wasDirty = !!localStorage.getItem(dirtyKey()); } catch (e) { }
    if (!wasDirty) { try { save(true); } catch (e) { } }
    saveInterrupted = wasDirty;
    var raw = null;
    try { raw = localStorage.getItem(bookKey()); } catch (e) { return db; }
    if (!raw) return db;
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { return db; }
    try {
      var next = null;
      if (parsed && parsed.sharded) {
        var sd = readSharded();
        if (!sd || !sd.records || !Object.keys(sd.records).length) return db;
        next = migrate(sd);
      } else {
        if (!parsed || !parsed.records) return db;
        next = migrate(parsed);
      }
      db = next;
      rebuildMonths();
      undoStack = Array.isArray(db.undoStack) ? db.undoStack.slice(-UNDO_KEEP) : [];
      return db;
    } catch (e) {
      console.error('重新载入失败', e);
      return db;
    }
  }

  function mods() { return MODULES.filter(function (m) { return m.kind !== 'overview'; }); }
  function moduleName(k) {
    var m = MODMAP[k];
    if (!m) return k;
    return (db.settings.nav && db.settings.nav[k]) || m.name;
  }
  function records(k) { return (db.records[k] || []); }
  // P3-4 月份索引：按月建一次桶，monthly() 从 O(n) 变成 O(1)。
  // 任何增删改都会 dropIndex()，下次取用时重建（一次 O(n)，之后每模块每月都命中）。
  var mIdxCache = null;
  var dataRev = 0;                    // 数据修订号：任何增删改都会 dropIndex()，这里顺手 +1
  function dropIndex() { mIdxCache = null; dataRev++; }
  function idxBuild() {
    mIdxCache = {};
    Object.keys(db.records || {}).forEach(function (k) {
      var m = {};
      var arr = db.records[k] || [];
      for (var i = 0; i < arr.length; i++) {
        var mk = String(arr[i].date || '').slice(0, 7);
        (m[mk] || (m[mk] = [])).push(arr[i]);
      }
      mIdxCache[k] = m;
    });
    return mIdxCache;
  }
  function monthly(k, month) {
    if (!mIdxCache) idxBuild();
    var m = mIdxCache[k];
    return (m && m[month]) || [];
  }
  function live(r) { return !r || r.status !== '已作废'; }   // 作废单不进任何统计
  function sum(arr, f) {
    var s = 0;
    for (var i = 0; i < arr.length; i++) {
      if (!live(arr[i])) continue;
      s += (f ? f(arr[i]) : arr[i].amount) || 0;
    }
    return round2(s);
  }
  function liveRows(k, month) { return monthly(k, month).filter(live); }
  function amountOf(r) { return typeof r.amount === 'number' ? round2(r.amount) : 0; }
  function total(k, month) { return sum(monthly(k, month), amountOf); }
  function prevMonth(m) { return mShift(m, -1); }

  /* ---------- v22：把某个月的业务清单复制到另一个月 ----------
     只搬「业务事实」（事项/对象/类别/金额/费用归属…），收付状态一律清零：
     上月的「已收」不是本月的「已收」，照抄会让资金和应收凭空多一块。
     系统生成的记录（折旧/处置）不参与复制。 */
  var COPY_SKIP_SOURCE = { depreciation: 1, disposal: 1 };
  // 这些字段代表「已经发生的收付/冲销」，复制时必须清掉
  var COPY_RESET = ['actualIn', 'actualOut', 'collected', 'paid', 'linkedPnl', 'settledBy', 'applied', 'invPeriod', 'certDate', 'verified', 'deductible'];
  function copyableSource(r) {
    if (!r) return false;
    if (r.status === '已作废') return false;
    if (COPY_SKIP_SOURCE[r.source]) return false;
    return true;
  }
  function copyCount(k, fromMonth, toMonth) {
    var arr = (db.records[k] || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === fromMonth && copyableSource(r);
    });
    var dup = 0;
    (db.records[k] || []).forEach(function (r) {
      if (String(r.date || '').slice(0, 7) === toMonth && r.copiedFrom) dup++;
    });
    return { total: arr.length, already: dup };
  }
  function copyMonth(k, fromMonth, toMonth, opt) {
    opt = opt || {};
    if (!MODMAP[k] || MODMAP[k].kind === 'overview') return { error: '该模块不支持复制' };
    if (!/^\d{4}-\d{2}$/.test(fromMonth) || !/^\d{4}-\d{2}$/.test(toMonth)) return { error: '月份格式不对' };
    if (fromMonth === toMonth) return { error: '源月份和目标月份相同' };
    if (isClosed(toMonth) && !opt.force) return { error: toMonth + ' 已关账，先开账再复制' };
    var src = (db.records[k] || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === fromMonth && copyableSource(r);
    });
    if (!src.length) return { error: U_MONTH_EMPTY(fromMonth) };
    if (!db.records[k]) db.records[k] = [];
    var exist = {};
    db.records[k].forEach(function (r) {
      if (String(r.date || '').slice(0, 7) === toMonth && r.copiedFrom) exist[r.copiedFrom] = 1;
    });
    var dim = daysInMonth(toMonth);
    var created = [], skipped = 0;
    src.forEach(function (r) {
      if (exist[r.id]) { skipped++; return; }
      var rec = {};
      Object.keys(r).forEach(function (key) {
        if (key === 'id' || key === 'copiedFrom') return;
        rec[key] = r[key];
      });
      // 日期搬过去：日号超过目标月天数就收到月底
      var d = parseInt(String(r.date || '').slice(8, 10), 10) || 1;
      rec.date = toMonth + '-' + String(Math.min(d, dim)).padStart(2, '0');
      rec.month = toMonth;
      COPY_RESET.forEach(function (key) { if (rec[key] != null) rec[key] = (key === 'linkedPnl' ? '' : 0); });
      if (rec.settledBy) delete rec.settledBy;
      if (rec.applied) delete rec.applied;
      // 应收/应付：未收金额回到原始金额，等你重填本次对账
      if ((k === 'receivable' || k === 'payable') && rec.amount != null) rec.openAmt = +rec.amount || 0;
      if (rec.status === '已完成') rec.status = '处理中';
      rec.id = newId(k);
      rec.copiedFrom = r.id;
      rec.copiedAt = new Date().toISOString();
      db.records[k].push(rec);
      created.push(rec);
    });
    if (!created.length) return { created: 0, skipped: skipped, month: toMonth };
    // 撤销「复制」= 把这次新建的删掉，所以是 batchCreate（倒序删），不是 batchDelete（那是加回来）
    pushUndo({ type: 'batchCreate', recs: created.slice().reverse().map(function (r) { return { mod: k, rec: { id: r.id } }; }),
      label: '复制 ' + fromMonth + ' → ' + toMonth + '（' + created.length + ' 条）' });
    logAudit('copyMonth', k, null, { from: fromMonth, to: toMonth, count: created.length });
    rebuildMonths(); rebuildRecvPaySeries(); save();
    return { created: created.length, skipped: skipped, month: toMonth, from: fromMonth };
  }
  function U_MONTH_EMPTY(m) { return m + ' 没有可复制的记录'; }
  function sameMonthLastYear(m) { return mShift(m, -12); }

  function change(cur, prev) {
    if (!prev) return { pct: null, dir: 'flat' };
    var p = (cur - prev) / Math.abs(prev);
    return { pct: p, dir: p > 0.0005 ? 'up' : p < -0.0005 ? 'down' : 'flat' };
  }
  function momYoY(k, month) {
    var cur = total(k, month);
    var pm = total(k, prevMonth(month));
    var ym = total(k, sameMonthLastYear(month));
    return { cur: cur, mom: change(cur, pm), yoy: change(cur, ym), prev: pm, yoyVal: ym };
  }

  function balanceOf(kind, month) {
    var s = db.series[kind] || {};
    if (s[month] != null) return s[month];
    // 向前/向后找最近有值的月份
    var i = mIdx(month);
    for (var j = i; j >= 0; j--) if (s[MONTHS[j]] != null) return s[MONTHS[j]];
    for (var t = i; t < MONTHS.length; t++) if (s[MONTHS[t]] != null) return s[MONTHS[t]];
    return 0;
  }

  /* ---------- 聚合 ---------- */
  function monthsBack(month, n) {
    var out = [];
    for (var i = n - 1; i >= 0; i--) out.push(mShift(month, -i));
    return out;
  }

  function trend(k, month, n) {
    n = n || 6;
    var ms = monthsBack(month, n);
    var labels = ms.map(mShort);
    if (k === 'overview') {
      var inc = ms.map(function (m) { return total('income', m); });
      var exp = ms.map(function (m) { return opExpense(m); });
      var pro = ms.map(function (m, i) { return inc[i] - exp[i]; });
      return { labels: labels, income: inc, expense: exp, profit: pro, type: 'combo' };
    }
    var mode = (MODMAP[k] || {}).trendMode || 'sum';
    var series;
    if (mode === 'balance') series = ms.map(function (m) { return balanceOf(k === 'bankrec' ? 'bank' : k, m); });
    else series = ms.map(function (m) { return total(k, m); });
    return { labels: labels, values: series, type: 'line' };
  }

  function opExpense(month) {
    // v43：费用改用摊销口径，否则「这个月付了整年房租」会让 KPI 和利润表对不上
    return round2(expenseMonthTotal(month) + total('payroll', month) + total('tax', month));
  }
  function opIncome(month) { return total('income', month); }

  /* 结构分析 */
  function structure(k, month) {
    var rows = liveRows(k, month);
    var MOD = MODMAP[k];
    if (!MOD || !MOD.structField) return { unit: 'money', items: [] };
    var field = MOD.structField;

    if (field === 'ageBucket') {
      // v11：统一按「约定回款日 / 到期日」算逾期账龄，与 KPI、对账表、PPT 同一口径
      var ab = agingBuckets(k, month);
      return {
        unit: 'money',
        items: ab.items.map(function (b) { return { label: b.label, value: b.amount, count: b.count, pct: b.pct }; }),
        total: ab.total
      };
    }

    if (k === 'budget') {
      var items = rows.map(function (r) {
        var b = r.budgetAmt || 0, a = budgetActualOf(r, month).value || 0;
        return { label: r.dim, value: b ? a / b : 0, text: pct(b ? a / b : 0, 1), sub: wan(a) + ' / ' + wan(b) };
      });
      return { unit: 'pct', items: items };
    }

    var map = {};
    var absMode = k === 'forecast';
    rows.forEach(function (r) {
      var key = r[field] || '未分类';
      if (typeof key === 'number') key = String(key);
      map[key] = (map[key] || 0) + (absMode ? Math.abs(r.amount || 0) : (r.amount || 0));
    });
    var arr = Object.keys(map).map(function (k2) { return { label: k2, value: map[k2] }; });
    arr.sort(function (a, b) { return b.value - a.value; });
    return { unit: 'money', items: arr };
  }

  /* ---------- KPI ---------- */
  function kv(label, value, icon, tone) { return { label: label, value: value, icon: icon, tone: tone }; }
  function subLine(kind, v, dir) {
    if (v == null || !isFinite(v)) return { text: kind + ' —', tone: 'flat' };
    return { text: (dir === 'up' ? '↑ ' : dir === 'down' ? '↓ ' : '— ') + pct(Math.abs(v)) + ' ' + kind, tone: dir };
  }

  function kpi(k, month) {
    var M = MODMAP[k];
    var out = [];
    var t;

    function withMom(kk, label, icon, tone, extra) {
      var r = momYoY(kk, month);
      var o = kv(label, money(r.cur), icon, tone);
      o.subs = [subLine('环比', r.mom.pct, r.mom.dir), subLine('同比', r.yoy.pct, r.yoy.dir)];
      if (extra) o.subs = extra;
      return o;
    }

    switch (k) {
      case 'overview': {
        var inc = opIncome(month), exp = opExpense(month);
        var profit = inc - exp;
        var r1 = momYoY('income', month);
        var o1 = kv('本月经营收入', money(inc), '收', 'green');
        o1.subs = [subLine('环比', r1.mom.pct, r1.mom.dir), subLine('同比', r1.yoy.pct, r1.yoy.dir)];
        out.push(o1);

        var prevExp = opExpense(prevMonth(month)), yoyExp = opExpense(sameMonthLastYear(month));
        var ce = change(exp, prevExp), ye = change(exp, yoyExp);
        var o2 = kv('本月经营支出', money(exp), '支', 'amber');
        o2.subs = [subLine('环比', ce.pct, ce.dir), subLine('同比', ye.pct, ye.dir)];
        out.push(o2);

        var prevProfit = opIncome(prevMonth(month)) - prevExp;
        var yoyProfit = opIncome(sameMonthLastYear(month)) - yoyExp;
        var o3 = kv('本月经营利润', money(profit), '利', 'purple');
        o3.subs = [subLine('环比', change(profit, prevProfit).pct, change(profit, prevProfit).dir),
          { text: '利润率 ' + (inc ? pct(profit / inc) : '—'), tone: 'flat' }];
        out.push(o3);

        var bal = balanceOf('fund', month);
        var pb = balanceOf('fund', prevMonth(month));
        var o4 = kv('资金余额合计', money(bal), '资', 'blue');
        var accMap = {};
        records('fund').forEach(function (r) { var a = r.account || r.party; if (a) accMap[a] = 1; });
        var accN = Object.keys(accMap).length;
        o4.subs = [subLine('环比', change(bal, pb).pct, change(bal, pb).dir),
          { text: accN ? accN + ' 个资金账户' : '还没有账户流水', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'income': {
        // v72：全部改成「营业收入」口径（剔除投资收益与营业外收入）。
        // 以前这里读 total('income')，一笔政府补助就能把「收入目标达成」顶到超额，
        // 而同一页的利润表营业收入是剔过的 —— 两个口径，必须统一。
        var revM = bizRev(month);
        var revPrev = bizRev(prevMonth(month)), revYoy = bizRev(sameMonthLastYear(month));
        var cRevM = change(revM, revPrev), cRevY = change(revM, revYoy);
        var o1i = kv('本月确认收入', money(revM), '收', 'green');
        o1i.subs = [subLine('环比', cRevM.pct, cRevM.dir), subLine('同比', cRevY.pct, cRevY.dir)];
        // v69：说清这个收入是「对账单确认的」还是「手工补录的」——基本模式两条路都能进
        var spI = { stmt: 0, manual: 0 };
        monthly('income', month).forEach(function (r) {
          if (!live(r) || r.status === '已作废') return;
          var d = String(r.dim || '');
          if (d === '投资收益' || d === '营业外收入') return;
          var a = Math.abs(+r.amount || 0);
          if (r.src === 'statement' || r.src === 'stmtOpen') spI.stmt = r2(spI.stmt + a);
          else spI.manual = r2(spI.manual + a);
        });
        if (spI.stmt > 0.005 || spI.manual > 0.005) {
          o1i.subs.push({ text: '对账单确认 ' + money(spI.stmt) + ' · 手工录入 ' + money(spI.manual), tone: 'flat' });
        }
        var spN = incomeSplit(month);
        var nonOpAll = r2(spN.invest + spN.nonOp);
        if (nonOpAll > 0.005) {
          o1i.subs.push({ text: '另有投资收益及营业外收入 ' + money(nonOpAll) + '，不计入营业收入', tone: 'flat' });
        }
        out.push(o1i);
        var rows = monthly(k, month);
        var collected = incomeCollected(month);
        var cb = collectedBasis(month);
        var o2 = kv('回款到账', money(collected), '支', 'blue');
        o2.subs = [{ text: '回款率 ' + (revM ? pct(collected / revM) : '—'), tone: 'flat' },
          { text: '环比 ' + signed(change(collected, incomeCollected(prevMonth(month))).pct * 100, 1) + '%', tone: 'flat' }];
        var actIn = sum(rows, function (r) { return +r.actualIn || 0; });
        var actCnt = rows.filter(function (r) { return (+r.actualIn || 0) > 0.005; }).length;
        var shortCnt = rows.filter(function (r) { return (+r.actualIn || 0) > 0.005 && (+r.actualIn || 0) < (r.amount || 0) - 0.005; }).length;
        // v66：说明这个数字是哪来的，并让两个口径（收款单 / 实收登记）不再互相打脸
        if (cb.basis === 'collect') {
          o2.subs.push({ text: '按收款单计' + (actCnt ? '；另有 ' + actCnt + ' 笔在收入单上登记了实收 ' + money(actIn) + '（已含在内）' : ''), tone: 'flat' });
        } else if (cb.basis === 'actualIn') {
          o2.subs.push({ text: '本月没有收款单，按收入单「实收登记」' + actCnt + ' 笔 · ' + money(actIn) + (shortCnt ? '（' + shortCnt + ' 笔部分到账）' : ''), tone: 'flat' });
        } else {
          o2.subs.push({ text: '本月还没有回款记录', tone: 'flat' });
        }
        out.push(o2);
        // v67：删除「待开票金额」——开票与收入已拆成两套独立台账，收入单不再有开票进度，
        // 这个数永远等于全部收入额，只会误导。
        // v66：没有设目标就不显示达成率（原来 target=0 时 rate 记 0，界面写「0.0%」，看着像有目标却没完成）
        var targetRaw = (db.targets.income[mYear(month)] || 0) / 12;
        if (targetRaw > 0.005) {
          var o4 = kv('收入目标达成', pct(revM / targetRaw), '资', 'purple');
          o4.subs = [{ text: (revM >= targetRaw ? '超目标 ' : '距目标 ') + money(Math.abs(revM - targetRaw)), tone: revM >= targetRaw ? 'up' : 'down' }];
          out.push(o4);
        } else {
          var o4b = kv('收入目标达成', '未设目标', '资', 'flat');
          o4b.subs = [{ text: '在「账套与设置 · 预算与目标」里填年度目标', tone: 'flat' }];
          out.push(o4b);
        }
        return out;
      }

      case 'receivable': {
        var bal = balanceOf('receivable', month);
        var pb = balanceOf('receivable', prevMonth(month));
        var o1 = kv('应收余额', money(bal), '收', 'green');
        o1.subs = [subLine('环比', change(bal, pb).pct, change(bal, pb).dir)];
        out.push(o1);
        var rows2 = openBook('receivable', month);
        var overRows = rows2.filter(function (r) { return overdueDays(r, month) > 0; });
        var over = sum(overRows, function (r) { return r.openAmt == null ? r.amount : r.openAmt; });
        var o2 = kv('逾期金额', money(over), '支', 'amber');
        o2.subs = [{ text: overRows.length + ' 笔逾期 · 占比 ' + (bal ? pct(over / bal) : '—'), tone: 'flat' }];
        out.push(o2);
        var deepRows = rows2.filter(function (r) { return overdueDays(r, month) > 90; });
        var deep = sum(deepRows, function (r) { return r.openAmt == null ? r.amount : r.openAmt; });
        var o3 = kv('逾期 90 天以上', money(deep), '利', 'purple');
        o3.subs = [{ text: deepRows.length + ' 笔长账龄', tone: 'flat' }];
        out.push(o3);
        var back = incomeCollected(month);
        var o4 = kv('本月回款', money(back), '资', 'blue');
        var tgt = sum(monthly('income', month), amountOf);
        o4.subs = [{ text: '达成率 ' + (tgt ? pct(back / tgt) : '—'), tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'collect': {
        out.push(withMom('collect', '本月催收金额', '催', 'green'));
        var rows3 = monthly(k, month);
        var rec = sum(rows3, function (r) { return r.recovered; });
        var o2 = kv('已催回金额', money(rec), '收', 'blue');
        o2.subs = [{ text: '回款率 ' + (total(k, month) ? pct(rec / total(k, month)) : '—'), tone: 'flat' }];
        out.push(o2);
        var pending = total(k, month) - rec;
        var o3 = kv('待催余额', money(pending), '利', 'amber');
        o3.subs = [{ text: rows3.length + ' 户在催', tone: 'flat' }];
        out.push(o3);
        var longOver = sum(rows3.filter(function (r) { return overdueDays(r, month) > 90; }), amountOf);
        var o4 = kv('超90天未回', money(longOver), '资', 'purple');
        o4.subs = [{ text: '重点关注', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'payable': {
        var bal2 = balanceOf('payable', month);
        var pb2 = balanceOf('payable', prevMonth(month));
        var o1 = kv('应付余额', money(bal2), '付', 'green');
        o1.subs = [subLine('环比', change(bal2, pb2).pct, change(bal2, pb2).dir)];
        out.push(o1);
        // v11 口径修正：分母改为「本月到期的未付余额」，分子改为「本月真实发生的实付」
        var dueInfo = dueOpenInMonth('payable', month);
        var ovP = _overdueOf('payable', month);
        var o2 = kv('本月到期未付', money(dueInfo.amount), '支', 'amber');
        o2.subs = [{ text: dueInfo.count + ' 笔待支付' + (dueInfo.overdueCount ? ' · 其中已逾期 ' + dueInfo.overdueCount + ' 笔' : ''), tone: dueInfo.overdueCount ? 'down' : 'flat' }];
        // v69：逾期应付以前只在体检里看得到，KPI 上要能直接看见金额
        if (ovP.amt > 0.005) o2.subs.push({ text: '已逾期 ' + money(ovP.amt) + ' · ' + ovP.n + ' 笔', tone: 'down' });
        out.push(o2);
        var spP = srcSplit('payable', month);
        if (spP.stmt > 0.005 || spP.manual > 0.005) {
          o1.subs.push({ text: '对账单 ' + money(spP.stmt) + ' · 手工 ' + money(spP.manual), tone: 'flat' });
        }
        var payIn = paidInMonth('payable', month);
        var o3 = kv('本月实付', money(payIn), '利', 'blue');
        o3.subs = [{ text: '支付率 ' + (dueInfo.amount + payIn ? pct(payIn / (dueInfo.amount + payIn)) : '—') + '（本月实付 ÷ 本月到期总额）', tone: 'flat' }];
        out.push(o3);
        var gap = Math.max(0, dueInfo.amount - (balanceOf('fund', month) - (db.meta.minCash || 0)));
        var o4 = kv('资金缺口', money(gap), '资', gap > 0 ? 'purple' : 'green');
        o4.subs = [{ text: gap > 0 ? '需提前安排头寸' : '头寸充足', tone: gap > 0 ? 'down' : 'up' }];
        out.push(o4);
        return out;
      }

      case 'expense': {
        out.push(withMom('expense', '本月报销', '费', 'green'));
        var rows5 = monthly(k, month);
        var pending = sum(rows5.filter(function (r) { return r.status !== '已完成'; }), amountOf);
        var o2 = kv('待审核金额', money(pending), '支', 'amber');
        o2.subs = [{ text: rows5.filter(function (r) { return r.status !== '已完成'; }).length + ' 笔待处理', tone: 'flat' }];
        var actOut = sum(rows5, function (r) { return +r.actualOut || 0; });
        var outCnt = rows5.filter(function (r) { return (+r.actualOut || 0) > 0.005; }).length;
        if (outCnt) o2.subs.push({ text: '实付登记 ' + outCnt + ' 笔 · ' + money(actOut), tone: 'flat' });
        out.push(o2);
        var bud = +db.budgets.expenseMonthly || 0;
        if (bud > 0.005) {
          var o3 = kv('预算占用', pct(total(k, month) / bud), '利', 'purple');
          o3.subs = [{ text: '剩余 ' + money(bud - total(k, month)), tone: total(k, month) > bud ? 'down' : 'flat' }];
          out.push(o3);
        } else {
          var o3b = kv('预算占用', '未设预算', '利', 'flat');
          o3b.subs = [{ text: '在「账套与设置 · 预算与目标」里填月度费用预算', tone: 'flat' }];
          out.push(o3b);
        }
        var avg = rows5.length ? total(k, month) / rows5.length : 0;
        var o4 = kv('单笔均值', money(avg), '资', 'blue');
        o4.subs = [{ text: '共 ' + rows5.length + ' 笔', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'fund': {
        var fb = balanceOf('fund', month);
        var fpb = balanceOf('fund', prevMonth(month));
        var o1 = kv('资金余额', money(fb), '资', 'green');
        o1.subs = [subLine('环比', change(fb, fpb).pct, change(fb, fpb).dir)];
        out.push(o1);
        var rows6 = monthly(k, month);
        var inflow = sum(rows6.filter(function (r) { return r.dim === '流入'; }), amountOf);
        var outflow = sum(rows6.filter(function (r) { return r.dim === '流出'; }), amountOf);
        var o2 = kv('本月流入', money(inflow), '收', 'blue');
        o2.subs = [{ text: rows6.filter(function (r) { return r.dim === '流入'; }).length + ' 笔', tone: 'flat' }];
        out.push(o2);
        var o3 = kv('本月流出', money(outflow), '支', 'amber');
        o3.subs = [{ text: rows6.filter(function (r) { return r.dim === '流出'; }).length + ' 笔', tone: 'flat' }];
        out.push(o3);
        var usable = fb - db.meta.minCash;
        var o4 = kv('可用头寸', money(usable), '利', 'purple');
        var accB = accountBalance(month);
        o4.subs = [{ text: usable > 0 ? '安全水位以上' : '低于最低留存', tone: usable > 0 ? 'up' : 'down' },
          { text: accB.count ? '银行账户 ' + accB.count + ' 个 · 合计 ' + money(accB.total + accB.opCash) : '还没记过银行账户', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'forecast': {
        var rows7 = monthly(k, month);
        var net = sum(rows7, amountOf);
        var o1 = kv('未来30天净流入', money(net), '预', 'green');
        o1.subs = [{ text: '预测项 ' + rows7.length + ' 条', tone: 'flat' }];
        out.push(o1);
        var endCash = balanceOf('fund', month) + net;
        var o2 = kv('预测期末头寸', money(endCash), '资', 'blue');
        o2.subs = [{ text: endCash > db.meta.minCash ? '高于安全水位' : '存在缺口', tone: endCash > db.meta.minCash ? 'up' : 'down' }];
        out.push(o2);
        var stock = Math.abs(sum(rows7.filter(function (r) { return (r.amount || 0) < 0; }), amountOf));
        var o3 = kv('预计流出合计', money(stock), '支', 'amber');
        var conf = rows7.length ? sum(rows7, function (r) {
          var v = r.confidence == null ? 0 : +r.confidence;
          return v > 1 ? v / 100 : v;
        }) / rows7.length : 0;
        o3.subs = [{ text: '加权可信度 ' + (conf ? pct(conf, 0) : '—'), tone: 'flat' }];
        out.push(o3);
        var fa = forecastAccuracy(6);
        var o4 = kv('预测准确率', fa.count ? pct(fa.avgAcc, 1) : '—', '利', 'purple');
        o4.subs = [{ text: fa.count
          ? '预测净额 vs 真实资金净额，近 ' + fa.count + ' 个月平均偏差 ' + money(fa.avgAbsDiff) + '（' + pct(fa.avgDev, 1) + '）'
          : '还没有可对比的月份（当月要有预测项、也要有资金流水）', tone: fa.count ? (fa.avgAcc >= 0.8 ? 'up' : 'down') : 'flat' }];
        out.push(o4);
        return out;
      }

      case 'budget': {
        var year = mYear(month);
        var annual = db.budgets.annual[year] || 0;
        var rows8 = monthly(k, month);
        var monthBudget = sum(rows8, function (r) { return r.budgetAmt; });
        var actual = budgetActual(month);
        var o1 = kv('年度预算', money(annual), '算', 'green');
        o1.subs = [{ text: '本月预算 ' + money(monthBudget), tone: 'flat' }];
        out.push(o1);
        var o2 = kv('实际发生', money(actual), '支', 'blue');
        o2.subs = [{ text: '执行率 ' + (monthBudget ? pct(actual / monthBudget) : '—'), tone: 'flat' }];
        out.push(o2);
        var saved = monthBudget - actual;
        var o3 = kv(saved >= 0 ? '节约金额' : '超支金额', money(Math.abs(saved)), '利', saved >= 0 ? 'purple' : 'amber');
        o3.subs = [{ text: saved >= 0 ? '优于目标' : '需追加预算', tone: saved >= 0 ? 'up' : 'down' }];
        out.push(o3);
        var over = rows8.filter(function (r) { return budgetActualOf(r, month).value > (+r.budgetAmt || 0); });
        var o4 = kv('超预算项目', over.length + ' 项', '资', over.length ? 'amber' : 'green');
        o4.subs = [{ text: over.length ? over.map(function (r) { return r.dim; }).join('、') : '全部在预算内', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'asset': {
        var rows9 = records(k);
        var original = sum(rows9, function (r) { return r.original || 0; });
        var dep = sum(rows9, function (r) { return r.dep || 0; });
        var o1 = kv('固定资产原值', money(original), '固', 'green');
        o1.subs = [{ text: rows9.length + ' 项资产记录', tone: 'flat' }];
        out.push(o1);
        var o2 = kv('累计折旧', money(dep), '支', 'amber');
        o2.subs = [{ text: '折旧率 ' + (original ? pct(dep / original) : '—'), tone: 'flat' }];
        out.push(o2);
        var net = original - dep;
        var o3 = kv('资产净值', money(net), '利', 'blue');
        o3.subs = [{ text: '净值率 ' + (original ? pct(net / original) : '—'), tone: 'flat' }];
        out.push(o3);
        var added = sum(monthly(k, month).filter(function (r) { return (r.original || 0) > 0; }), function (r) { return r.original; });
        var o4 = kv('本月新增', money(added), '资', 'purple');
        o4.subs = [{ text: added ? '已入账' : '本月无新增', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'tax': {
        // v66：先看发票算出来的增值税申报口径（销项 − 进项），再谈手工税单
        var vs0 = vatSummary(month);
        if (vs0.hasInvoice) {
          // v69：进项大于销项时是「留抵」，不是 0 也不是负数 —— 要说清下个月还能抵
          var vatNeg = vs0.payable < -0.005;
          var ov = kv('本月应交增值税', money(vatNeg ? 0 : vs0.payable), '票', vatNeg ? 'green' : (vs0.payable > 0.005 ? 'amber' : 'green'));
          ov.subs = [
            { text: '销项 ' + money(vs0.outTax) + ' − 进项 ' + money(vs0.inTax) + (vs0.inPending > 0.005 ? '（另有待认证 ' + money(vs0.inPending) + ' 未抵）' : ''), tone: 'flat' },
            { text: vatNeg ? ('进项大于销项，留抵 ' + money(-vs0.payable) + '，下月继续抵')
                          : (vs0.payable <= 0.005 ? '进项够抵，本月不用交' : ('还要交 ' + money(vs0.unpaid))),
              tone: (vatNeg || vs0.payable <= 0.005) ? 'up' : 'down' }
          ];
          out.push(ov);
          // v68：附加税费（增值税 × 12%）以前完全不算，老板以为交完增值税就完了
          var osur = kv('附加税费参考', money(vs0.surtax), '附', 'amber');
          osur.subs = [
            { text: '按应交增值税 × ' + Math.round(vs0.surtaxRate * 100) + '%（城建税 7% + 教育费附加 3% + 地方教育附加 2%）', tone: 'flat' },
            { text: vs0.payable > 0.005 ? '跟着增值税一起申报，别只交增值税' : '本月无应交增值税，通常也不用交附加', tone: 'flat' }
          ];
          out.push(osur);
        }
        // v69：季度所得税参考 —— 以前 tax 模块只能手录，老板问「这个季度要交多少所得税」没人答得上
        var cit0 = citHint(month);
        if (cit0.hasProfit || cit0.paid > 0.005) {
          var ocit = kv('本季所得税参考', money(cit0.tax), '税', cit0.unpaid > 0.005 ? 'amber' : 'green');
          ocit.subs = [
            { text: cit0.quarter + ' 利润 ' + money(cit0.profit) + ' × ' + pct(cit0.rate, 0) + '（小微默认 5%）', tone: 'flat' },
            { text: cit0.paid > 0.005 ? ('已缴 ' + money(cit0.paid) + (cit0.unpaid > 0.005 ? '，还差 ' + money(cit0.unpaid) : '，已缴清')) : '还没计提所得税，可一键生成税单',
              tone: cit0.unpaid > 0.005 ? 'down' : 'up' }
          ];
          out.push(ocit);
        }
        out.push(withMom('tax', '本月应纳税额', '税', 'green'));
        var rows10 = monthly(k, month);
        var paid = sum(rows10, function (r) { return r.paid; });
        var o2 = kv('已缴纳', money(paid), '收', 'blue');
        o2.subs = [{ text: '缴清率 ' + (total(k, month) ? pct(paid / total(k, month)) : '—'), tone: 'flat' }];
        out.push(o2);
        var arrear = total(k, month) - paid;
        var o3 = kv('待缴纳', money(arrear), '支', arrear > 0 ? 'amber' : 'green');
        o3.subs = [{ text: arrear > 0 ? '申报期内完成' : '本月已缴清', tone: arrear > 0 ? 'down' : 'up' }];
        out.push(o3);
        var ytdTax = 0, ytdIncome = 0;
        MONTHS.forEach(function (m) {
          if (mYear(m) === mYear(month) && mIdx(m) <= mIdx(month)) {
            ytdTax += total('tax', m); ytdIncome += total('income', m);
          }
        });
        var burden = ytdIncome ? ytdTax / ytdIncome : 0;
        var o4 = kv('综合税负率', pct(burden), '利', 'purple');
        o4.subs = [{ text: '本年累计 ' + money(ytdTax), tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'invoice': {
        var rows11 = monthly(k, month);
        // v66：进项票不能混进「开票」口径。原来不区分方向，一张进项票会被算成本月开票、
        // 它的税额也会被算成销项税额 —— 销项/进项一抵消，税额卡就直接看错。
        var outRows = rows11.filter(function (r) { return invoiceDir(r) === 'out'; });
        var inRows = rows11.filter(function (r) { return invoiceDir(r) === 'in'; });
        // v67：发票只做票的台账，口径统一按票面 amount（不再读 invoiced），
        // 「待开票」这个概念随回写引擎一起消失。
        var invAmt = sum(outRows, function (r) { return r.amount || 0; });
        var o1 = kv('本月销项票面', money(invAmt), '票', 'green');
        o1.subs = [{ text: outRows.length + ' 张销项票' + (inRows.length ? ' · 进项 ' + inRows.length + ' 张' : ''), tone: 'flat' }];
        out.push(o1);
        var inAmt = sum(inRows, function (r) { return r.amount || 0; });
        var o2 = kv('本月进项票面', money(inAmt), '支', 'blue');
        var inPend = inRows.filter(function (r) { return invoiceVerified(r) === 'pending'; });
        o2.subs = [{ text: inRows.length ? (inRows.length + ' 张进项票' + (inPend.length ? ' · 待认证 ' + inPend.length + ' 张' : '')) : '本月未收进项票', tone: 'flat' }];
        out.push(o2);
        var taxAmt = sum(outRows, function (r) { return r.taxAmt || 0; });
        var o3 = kv('销项税额', money(taxAmt), '利', 'blue');
        var inTaxNow = sum(inRows, function (r) { return r.taxAmt || 0; });
        o3.subs = [{ text: '平均税率 ' + (invAmt ? pct(taxAmt / invAmt) : '—') + (inTaxNow ? ' · 进项 ' + money(inTaxNow) : ''), tone: 'flat' }];
        out.push(o3);
        var voided = rows11.filter(function (r) { return r.status === '已作废'; });
        // v69：红字票（负数）以前不算进「红冲」，只在作废里数，红冲了看不出
        var reds = rows11.filter(function (r) { return r.status !== '已作废' && ((+r.amount || 0) < 0 || (+r.taxAmt || 0) < 0); });
        var o4 = kv('作废 / 红冲', (voided.length + reds.length) + ' 张', '资', (voided.length + reds.length) ? 'amber' : 'green');
        o4.subs = [{ text: voided.length || reds.length ? ('作废 ' + voided.length + ' 张 · 红冲 ' + reds.length + ' 张，需复核') : '本月无异常', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'verify': {
        var rows12 = monthly(k, month);
        var cert = sum(rows12, amountOf);
        var o1 = kv('本月认证金额', money(cert), '抵', 'green');
        o1.subs = [{ text: rows12.length + ' 张进项票', tone: 'flat' }];
        out.push(o1);
        var ded = sum(rows12, function (r) { return r.deductible || 0; });
        var o2 = kv('可抵扣税额', money(ded), '收', 'blue');
        o2.subs = [{ text: '抵扣率 ' + (cert ? pct(ded / cert) : '—'), tone: 'flat' }];
        out.push(o2);
        var ver = sum(rows12, function (r) { return r.verified || 0; });
        var o3 = kv('已抵扣税额', money(ver), '利', 'purple');
        o3.subs = [{ text: '抵扣进度 ' + (ded ? pct(ver / ded) : '—'), tone: 'flat' }];
        out.push(o3);
        var wait = ded - ver;
        var o4 = kv('待认证税额', money(wait), '资', 'amber');
        o4.subs = [{ text: rows12.filter(function (r) { return !r.verified; }).length + ' 张待处理', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'cost': {
        out.push(withMom('cost', '本月归集成本', '成', 'green'));
        var rows13 = monthly(k, month);
        var alloc = sum(rows13, function (r) { return r.allocated || 0; });
        var o2 = kv('已完成分摊', money(alloc), '支', 'blue');
        o2.subs = [{ text: '完成率 ' + (total(k, month) ? pct(alloc / total(k, month)) : '—'), tone: 'flat' }];
        out.push(o2);
        var wait2 = total(k, month) - alloc;
        var o3 = kv('待分摊金额', money(wait2), '利', 'amber');
        o3.subs = [{ text: rows13.length + ' 个成本池', tone: 'flat' }];
        out.push(o3);
        var qty = sum(rows13, function (r) { return r.qty || 0; });
        var unit = qty ? total(k, month) / qty : 0;
        var o4 = kv('单位成本', money(unit, 2), '资', 'purple');
        o4.subs = [{ text: '业务量 ' + num(qty) + ' 件', tone: 'flat' }];
        out.push(o4);
        return out;
      }

      case 'payroll': {
        out.push(withMom('payroll', '工资总额', '薪', 'green'));
        var rows14 = monthly(k, month);
        var heads = sum(rows14, function (r) { return r.headcount || 0; });
        var o2 = kv('计薪人数', num(heads) + ' 人', '收', 'blue');
        o2.subs = [{ text: rows14.length + ' 个部门', tone: 'flat' }];
        out.push(o2);
        var avg = heads ? total(k, month) / heads : 0;
        var o3 = kv('人均薪酬', money(avg), '利', 'purple');
        o3.subs = [{ text: '较上月 ' + signed(change(avg, (function () {
          var pr = monthly(k, prevMonth(month));
          var ph = sum(pr, function (r) { return r.headcount || 0; });
          return ph ? sum(pr, amountOf) / ph : 0;
        })()).pct * 100, 1) + '%', tone: 'flat' }];
        out.push(o3);
        var unpaid = sum(rows14, function (r) { return Math.max(0, (r.amount || 0) - (r.paidAmt || 0)); });
        var o4 = kv('待发放金额', money(unpaid), '资', unpaid ? 'amber' : 'green');
        o4.subs = [{ text: unpaid ? '存在待发放记录' : '已完成发放', tone: unpaid ? 'down' : 'up' }];
        out.push(o4);
        return out;
      }

      case 'bankrec': {
        var bank = balanceOf('bank', month);
        var o1 = kv('银行账户余额', money(bank), '账', 'green');
        o1.subs = [{ text: '4 个账户', tone: 'flat' }];
        out.push(o1);
        var book = bank - db.meta.bookDiff;
        var o2 = kv('账面账户余额', money(book), '支', 'blue');
        o2.subs = [{ text: '差异 ' + money(db.meta.bookDiff), tone: 'flat' }];
        out.push(o2);
        var rows15 = monthly(k, month);
        var doneRows = rows15.filter(function (r) { return r.status === '已完成'; });
        var flowAll = sum(rows15, function (r) { return r.flows || 0; });
        var flowDone = sum(doneRows, function (r) { return r.flows || 0; });
        var o3 = kv('已核对流水', num(flowDone) + ' 笔', '利', 'purple');
        o3.subs = [{ text: '核对率 ' + (flowAll ? pct(flowDone / flowAll) : '—') + ' · 共 ' + num(flowAll) + ' 笔', tone: 'flat' }];
        out.push(o3);
        var open = rows15.filter(function (r) { return r.status !== '已完成'; }).length;
        var o4 = kv('未达账项', open + ' 笔', '资', open ? 'amber' : 'green');
        o4.subs = [{ text: open ? '待核对调整' : '本月已核对', tone: 'flat' }];
        out.push(o4);
        return out;
      }
    }
    return out;
  }

  /* ---------- CRUD ---------- */
  var seq = 0;
  function newId(k) { seq++; return k + '-' + Date.now().toString(36) + '-' + seq; }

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
  function pushUndo(entry) {
    if (!entry.at) entry.at = new Date().toISOString();
    entry.actor = entry.actor || operatorName();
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
  function undo() {
    var e = undoStack.pop();
    if (!e) return null;
    if (e.type === 'delete') {
      db.records[e.mod] = db.records[e.mod] || [];
      db.records[e.mod].push(e.rec);
      if (e.mod === 'income' || e.mod === 'expense') syncActualFlow(e.mod, e.rec);
    } else if (e.type === 'update') {
      updateRecordRaw(e.mod, e.rec.id, e.rec);
      if (e.mod === 'income' || e.mod === 'expense') syncActualFlow(e.mod, e.rec);
    } else if (e.type === 'create') {
      db.records[e.mod] = (db.records[e.mod] || []).filter(function (r) { return r.id !== e.rec.id; });
      if (e.mod === 'income' || e.mod === 'expense') removeActualFlow(e.mod, e.rec.id);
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
      if (e.mod === 'income' || e.mod === 'expense') (e.recs || []).forEach(function (r) { syncActualFlow(e.mod, r); });
    } else if (e.type === 'batchCreate') {
      // 批量新增要连「副作用」一起退：收款冲掉的应收、开票回写的收入都得还回去，
      // 只删记录不撤冲销，应收余额会永久少一块。
      (e.recs || []).forEach(function (it) {
        var r = (db.records[it.mod] || []).filter(function (x) { return x.id === it.rec.id; })[0];
        if (!r) return;
        if (it.mod === 'collect') revertSettlement(r);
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
      revertPay(e.items);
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
    } else if (e.type === 'depreciation') {
      // 只删当月计提记录；累计折旧由剩余 source='depreciation' 记录的 dep 之和重算，母资产不回写。
      (e.created || []).forEach(function (c) {
        db.records[c.mod] = (db.records[c.mod] || []).filter(function (x) { return x.id !== c.rec.id; });
      });
    } else if (e.type === 'claimBatch') {
      // v47：批量认领也是一条撤销记录，倒序逐笔退回（流水的 claims 与单据的 settledBy 都要退）
      (e.list || []).slice().reverse().forEach(function (c) {
        var bf = recOf('fund', c.fundId);
        if (bf && Array.isArray(bf.claims)) {
          for (var bi = bf.claims.length - 1; bi >= 0; bi--) {
            if (bf.claims[bi].id === c.docId && Math.abs((+bf.claims[bi].amount || 0) - c.take) < 0.005) { bf.claims.splice(bi, 1); break; }
          }
          bf.claimedAmt = round2(flowClaims(bf).sum);
        }
        var br = recOf(c.mod, c.docId);
        if (br) {
          var bsb = Array.isArray(br.settledBy) ? br.settledBy : [];
          for (var bj = bsb.length - 1; bj >= 0; bj--) {
            if (bsb[bj].fund === c.fundId && Math.abs((+bsb[bj].amt || 0) - c.take) < 0.005) { bsb.splice(bj, 1); break; }
          }
          br.settledBy = bsb;
          br.openAmt = round2((br.openAmt == null ? 0 : +br.openAmt || 0) + c.take);
          if (c.status0 != null) br.status = c.status0;
          else if (br.openAmt > 0.005 && br.status === '已完成') br.status = '处理中';
          if (c.mod === 'payable') br.paid = round2(Math.max(0, (+br.paid || 0) - c.take));
        }
      });
    } else if (e.type === 'claim' || e.type === 'unclaim') {
      // v45：认领是「流水 + 单据」两边一起动的，撤销要两边一起退/一起补
      var uf = recOf('fund', e.fundId);
      var uc = (uf && Array.isArray(uf.claims)) ? uf.claims : [];
      if (e.type === 'claim') {
        for (var ci = uc.length - 1; ci >= 0; ci--) {
          if (uc[ci].id === e.docId) { uc.splice(ci, 1); break; }
        }
      } else {
        uc.push({ kind: e.mod, id: e.docId, amount: e.take, at: new Date().toISOString() });
      }
      if (uf) { uf.claims = uc; uf.claimedAmt = round2(flowClaims(uf).sum); }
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
          usb.push({ fund: e.fundId, at: new Date().toISOString().slice(0, 7), amt: e.take });
          ur.openAmt = round2(Math.max(0, (ur.openAmt == null ? 0 : +ur.openAmt || 0) - e.take));
          if (ur.openAmt <= 0.005) { ur.openAmt = 0; ur.status = '已完成'; }
          else if (e.status0 != null) ur.status = e.status0;
        }
        ur.settledBy = usb;
        if (e.mod === 'payable') {
          ur.paid = e.type === 'claim'
            ? round2(Math.max(0, (+ur.paid || 0) - e.take))
            : round2((+ur.paid || 0) + e.take);
        }
      }
    } else if (e.type === 'purgeYear') {
      // v28：把清理掉的那一年按模块原样放回（附件从未删除，撤销后立即可用）
      Object.keys(e.byMod || {}).forEach(function (k) {
        db.records[k] = (db.records[k] || []).concat(e.byMod[k]);
      });
    }
    persistUndo();
    rebuildMonths();
    if (e.type === 'batchCreate') {
      (e.recs || []).forEach(function (it) { syncSeriesFor(it.mod); });
      rebuildRecvPaySeries();
      if ((e.recs || []).some(function (it) { return it.mod === 'fund'; })) rebaseCashSeries();
    }
    // v14：损益补齐会增删应收/应付或资金流水，折旧会改资产/利润；撤销后必须重算全部序列，
    // 否则 balanceOf() 仍读旧 series，界面显示的钱和记录对不上。
    if (e.type === 'pnlLink' || e.type === 'depreciation' || e.type === 'monthlyRecon' || e.type === 'purgeYear' ||
        e.type === 'claim' || e.type === 'unclaim' || e.type === 'claimBatch') rebuildAllSeries();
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
        r.openAmt = round2(open - take);
        if (r.openAmt <= 0.005) {
          r.openAmt = 0;
          if (r.status !== '已作废') r.status = '已完成';
        }
      }
    });
    return { applied: applied, total: round2((+amount || 0) - left), leftover: round2(left) };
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
        if (hit || +x.amt !== +a.amt) return true;
        if (x.collect === rec.id || (!x.collect && x.at === String(rec.date || '').slice(0, 7))) { hit = true; return false; }
        return true;
      });
      back += a.amt;
    });
    rec.applied = [];
    rec.settled = 0;
    return round2(back);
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
    var m = String(month || DATA_END).slice(0, 7);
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
    var left = Math.max(0, round2(+amount || 0));
    var applied = [];
    receivablePoolOf(month, party, cross).forEach(function (r) {
      if (left <= 0.005) return;
      var open = +r.openAmt || 0;
      var take = round2(Math.min(open, left));
      if (take <= 0) return;
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: r.party });
      left = round2(left - take);
      if (!dryRun) {
        r.openAmt = round2(open - take);
        if (r.openAmt <= 0.005) { r.openAmt = 0; if (r.status !== '已作废') r.status = '已完成'; }
        // 两边都要留痕：收款单记 applied，应收单记 settledBy，勾稽第 15 项靠它对平
        r.settledBy = r.settledBy || [];
        r.settledBy.push({ collect: currentCollectId || null, at: month || String(r.date || '').slice(0, 7), amt: take });
        noteAgent(r, take, party, currentCollectId, true, month);
      }
    });
    /* 余额序列读的是 mIdxCache 里的快照：这里改了 openAmt 不重建，
       balanceOf 就还停在旧值（实测冲完 12000 余额纹丝不动）。 */
    if (!dryRun) rebuildRecvPaySeries();
    return { applied: applied, total: round2((+amount || 0) - left), leftover: round2(left) };
  }
  function payablePoolOf(month, party, cross) {
    var pool = openPayablePool(party, cross);
    if (!month) return pool;
    var cur = pool.filter(function (r) { return String(r.date || '').slice(0, 7) === month; });
    var rest = pool.filter(function (r) { return String(r.date || '').slice(0, 7) !== month; });
    return cur.concat(rest);
  }
  function payInMonth(amount, month, party, dryRun, cross) {
    var left = Math.max(0, round2(+amount || 0));
    var applied = [];
    payablePoolOf(month, party, cross).forEach(function (r) {
      if (left <= 0.005) return;
      var open = +r.openAmt || 0;
      var take = round2(Math.min(open, left));
      if (take <= 0) return;
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: r.supplier || r.party });
      left = round2(left - take);
      if (!dryRun) {
        r.openAmt = round2(open - take);
        r.paid = round2((+r.paid || 0) + take);
        if (r.openAmt <= 0.005) { r.openAmt = 0; if (r.status !== '已作废') r.status = '已完成'; }
        r.settledBy = r.settledBy || [];
        r.settledBy.push({ pay: currentPayId || null, at: month || String(r.date || '').slice(0, 7), amt: take });
        noteAgent(r, take, party, currentPayId, false, month);
      }
    });
    if (!dryRun) rebuildRecvPaySeries();
    return { applied: applied, total: round2((+amount || 0) - left), leftover: round2(left) };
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
      var cm = s.at || idx[s.collect] || String(r.date || '').slice(0, 7);
      var a = +s.amt || 0;
      if (a <= 0) return;
      byMonth[cm] = (byMonth[cm] || 0) + a;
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

  function seriesMonthsOf(d) {
    var lo = null, hi = null;
    Object.keys(d.records || {}).forEach(function (k) {
      (d.records[k] || []).forEach(function (r) {
        var mk = String(r.date || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(mk)) return;
        if (!lo || mk < lo) lo = mk;
        if (!hi || mk > hi) hi = mk;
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
    var recs = prep(d.records.receivable), pays = prep(d.records.payable);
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
    if (settled > 0.005) {
      var rm = String(r.settleAt || r.date || '').slice(0, 7);
      ev[rm] = (ev[rm] || 0) + settled;
    }
    return { amount: amt, ev: ev };
  }
  function seriesOf(kind, d, months, skipMemo, idx) {
    var list = (d.records[kind] || []).filter(function (r) { return r.status !== '已作废' && !(skipMemo && r.memo); });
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
    return { recv: recv, pay: pay, months: months };
  }

  // 应收余额序列跟着明细走，冲销后必须重算，否则勾稽校验会报假账
  function rebuildRecvPaySeries() {
    var s = db.series || (db.series = {});
    var r = computeRecvPaySeries(db);
    s.receivable = r.recv;
    s.payable = r.pay;
    return r;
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
  function openBook(kind, month) {
    return (db.records[kind] || []).filter(function (r) {
      if (r.status === '已作废') return false;
      var mk = String(r.date || '').slice(0, 7);
      if (!mk || mk > month) return false;
      var open = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      return open > 0.005;
    });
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
        r.openAmt = round2(open - take);
        r.paid = round2((+r.paid || 0) + take);
        if (r.openAmt <= 0.005) {
          r.openAmt = 0;
          if (r.status !== '已作废') r.status = '已完成';
        }
      }
    });
    return { applied: applied, total: round2((+amount || 0) - left), leftover: round2(left) };
  }
  function payPreview(amount, party, month) { return payInMonth(amount, month || '', party, true); }
  function revertPay(items) {
    var back = 0;
    (items || []).forEach(function (it) {
      var t = (db.records.payable || []).filter(function (r) { return r.id === it.id; })[0];
      if (!t) return;
      t.openAmt = round2((+t.openAmt || 0) + it.amt);
      t.paid = Math.max(0, round2((+t.paid || 0) - it.amt));
      if (t.openAmt > 0.005 && t.status === '已完成') t.status = '处理中';
      var hit = false;
      t.settledBy = (t.settledBy || []).filter(function (x) {
        if (hit || +x.amt !== +it.amt || x.seed) return true;
        hit = true; return false;
      });
      back += it.amt;
    });
    rebuildRecvPaySeries();
    return round2(back);
  }
  function doPay(amount, party, month) {
    var res = payInMonth(amount, month || '', party, false);
    if (res.applied.length) {
      rebuildRecvPaySeries();
      pushUndo({ type: 'pay', label: '付款 ' + money(res.total, 0), items: res.applied });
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
      if (opt.fund === false) return;
      var f = addRecord('fund', {
        date: (month || latestMonth() || DATA_END) + '-28',
        title: '付款 · ' + (party || '未指定'), party: party, dim: '流出',
        amount: r.total, status: '已完成', account: opt.account || '基本户', cashFlow: '经营'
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
    c.applied = []; c.settled = 0; c.settledBy = [];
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
        var s = [mo, r.title || '', r.party || r.supplier || '', String(r.amount == null ? '' : r.amount)].join('|');
        if (sig[s]) { dupeCount++; if (dupes.length < cap) dupes.push({ k: k, id: r.id, title: r.title || '', type: 'dupe', msg: '与「' + (sig[s].title || '另一条') + '」同日期同事项同单位同金额，可能是重复录入' }); }
        else sig[s] = r;
      });
    });
    return {
      checked: checked,
      issues: issues,
      issueCount: issueCount,
      dupes: dupes,
      dupeCount: dupeCount,
      ok: !issueCount && !dupeCount
    };
  }

  /* 明细一改，余额序列就得跟着重算：应收应付走明细汇总，资金走「期初 + 累计净流量」。
     以前只重建应收应付，往资金台账里加一笔，余额和勾稽第 3 项就会停在旧值。 */
  function syncSeriesFor(k, opt) {
    // v24：批量场景（批量导入/月度对账/期初挂账/损益补挂/折旧补提）由调用方末尾统一重建，
    // 逐条重建是 O(N²)：实测 400 行对账导入 10.4 秒 → 61 毫秒。
    if (opt && opt.batch) return;
    if (k === 'fund') rebaseCashSeries();
    if (k === 'receivable' || k === 'payable') rebuildRecvPaySeries();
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

  /* ---------- v23：往来单位口径 / 重复录入检查 ---------- */
  var PARTY_KEYS = ['customer', 'supplier', 'party', 'vendor', 'counterparty'];
  function partyOf(r) {
    if (!r) return '';
    for (var i = 0; i < PARTY_KEYS.length; i++) {
      var v = r[PARTY_KEYS[i]];
      if (v != null && String(v).trim()) return String(v).trim();
    }
    return '';
  }
  /* Q3（v23）：疑似重复——同模块 + 同日期 + 同金额 + 同往来单位。
     只是提示，不拦；批量导入/复制上月这类系统动作不走这里。 */
  function findDuplicate(k, rec) {
    if (!rec || !rec.date) return [];
    var amt = +rec.amount || 0;
    if (!amt) return [];
    var day = String(rec.date).slice(0, 10);
    var p = partyOf(rec);
    return (db.records[k] || []).filter(function (r) {
      if (rec.id && r.id === rec.id) return false;
      if (!live(r)) return false;
      if (String(r.date || '').slice(0, 10) !== day) return false;
      if (Math.abs((+r.amount || 0) - amt) > 0.005) return false;
      return partyOf(r) === p;
    });
  }

  /* ---------- v70：税率与价税口径 ----------
     以前税率是固定 6 档的 select，简易计税 5%、差额 1.5%、免税都输不进去；
     金额又全按含税入账，于是「对账单 113,000」直接变成收入 113,000，税额 13,000 既不减收入也不进负债。
     这一版把「税率」和「含税/不含税」做成两个显式概念。 */
  function parseRate(v) {
    var o = { rate: 0, kind: 'none' };
    if (v == null) return o;
    var t = String(v).trim();
    if (!t) return o;
    if (t.indexOf('免税') >= 0) { o.kind = 'exempt'; return o; }
    if (t.indexOf('不征') >= 0) { o.kind = 'notax'; return o; }
    var n = parseFloat(t.replace('%', ''));
    if (!isFinite(n) || n < 0) return o;
    if (n > 1) n = n / 100;
    if (n > 1) return o;
    o.rate = Math.round(n * 10000) / 10000;
    o.kind = o.rate === 0 ? 'zero' : 'normal';
    return o;
  }
  function rateText(v) {
    var pr = parseRate(v);
    if (pr.kind === 'exempt') return '免税';
    if (pr.kind === 'notax') return '不征税';
    if (pr.kind === 'none') return '';
    return (Math.round(pr.rate * 10000) / 100) + '%';
  }
  function priceBasis() {
    return (db.settings && db.settings.priceBasis === 'net') ? 'net' : 'gross';
  }
  function defaultTaxRate() {
    var r = db.settings && +db.settings.defaultTaxRate;
    /* v80：默认税率不再是写死的 13%。没设就是 0 = 不拆税 ——
       税率不是固定的，小规模 1%、劳务 6%、不动产 9%、免税的都有，
       硬套一个 13% 会把收入直接改错。 */
    if (!isFinite(r) || r <= 0 || r > 100) return 0;
    return r / 100;
  }
  /* v80：常用税率档位自定义。默认给常见的几档，用户可以自己加 3.5%、1.5% 这种。 */
  var RATE_DEFAULTS = ['13%', '9%', '6%', '5%', '3%', '1%', '0%', '免税', '不征'];
  function rateOptions() {
    var arr = db.settings && db.settings.rateOptions;
    if (!Array.isArray(arr) || !arr.length) return RATE_DEFAULTS.slice();
    return arr.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
  }
  function setRateOptions(list) {
    db.settings = db.settings || {};
    var arr = (Array.isArray(list) ? list : String(list || '').split(/[,，;；\s]+/))
      .map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
    // 去重：13%、13.0% 视为同一档
    var seen = {}, out = [];
    arr.forEach(function (x) {
      var pr = parseRate(x);
      var key = pr.kind + ':' + pr.rate;
      if (seen[key]) return;
      seen[key] = 1;
      out.push(x);
    });
    if (out.length) db.settings.rateOptions = out;
    logAudit('rate', '税率档位', '设置', out.join(' '));
    save(true);
    return rateOptions();
  }
  /* 只有明确知道税率时才拆税（行上有税率 / 客户档案填了税率）。
     不猜：全局默认 13% 只用于「发票税额自动算」，不用于对账单拆分 ——
     猜错税率会把收入改错 11%，比不拆危险得多。 */
  function partyTaxRateExplicit(party) {
    var info = partyInfoMap()[normParty(party) || String(party || '')] || {};
    var r = +info.taxRate;
    if (isFinite(r) && r > 0 && r <= 100) return r / 100;
    return null;
  }
  function partyTaxRate(party) {
    var info = partyInfoMap()[normParty(party) || String(party || '')] || {};
    var r = +info.taxRate;
    if (isFinite(r) && r > 0 && r <= 100) return r / 100;
    return defaultTaxRate();
  }
  /* 含税总额 → {net, tax}。税率为 0 / 免税时原样返回。 */
  function splitGross(gross, rate) {
    var g = +gross || 0;
    if (!(rate > 0) || Math.abs(g) < 0.005) return { net: round2(g), tax: 0 };
    var net = round2(g / (1 + rate));
    return { net: net, tax: round2(g - net) };
  }
  function rateSettings() {
    var st = db.settings || {};
    var sur = +st.surtaxRate; if (!isFinite(sur) || sur <= 0) sur = 0.12;
    var cit = +st.citRate; if (!isFinite(cit) || cit <= 0) cit = 0.05;
    return {
      priceBasis: priceBasis(),
      defaultTaxRate: Math.round(defaultTaxRate() * 10000) / 100,
      surtaxRate: Math.round(sur * 10000) / 100,
      citRate: Math.round(cit * 10000) / 100
    };
  }
  function setRateSettings(patch) {
    patch = patch || {};
    db.settings = db.settings || {};
    if (patch.priceBasis === 'net' || patch.priceBasis === 'gross') db.settings.priceBasis = patch.priceBasis;
    ['defaultTaxRate', 'surtaxRate', 'citRate'].forEach(function (k) {
      if (patch[k] == null || patch[k] === '') return;
      var v = +patch[k];
      if (!isFinite(v) || v < 0 || v > 100) return;
      db.settings[k] = k === 'defaultTaxRate' ? v : v / 100;
    });
    logAudit('rate', '税率与口径', '设置', JSON.stringify(rateSettings()));
    save(true);
    return rateSettings();
  }

  /* ---------- v79：差额口径（抹零 / 取整 / 现金折扣 / 让步 / 挂账） ----------
     实际发生额与单据未结额几乎从不一分不差：客户欠 12,258 付 12,000（抹零 258），
     或者欠 12,258 付 12,300（多付 42 当预收）。以前只能把这 258 留在单上永远挂着，
     或者手工再开一张核销单。这里把「差额」做成一条独立台账：
       rec.diffLog = [{ date, amount, dir:'out'|'in', reason, at }]
     dir='out' = 我方少收/多付（走营业外支出-现金折扣），
     dir='in'  = 我方多收/少付（走营业外收入-供应商让步）。
     同时把单据未结额直接冲平 —— 单据不再挂小尾巴。
     策略三档（db.settings.diffPolicy）：
       'expense'（默认）落营业外支出 / 营业外收入
       'hold'          差额留挂账，不动损益
       'off'           关掉自动差额，仍按老办法留余额 */
  function diffSettings() {
    var st = db.settings || {};
    var p = st.diffPolicy;
    if (p !== 'hold' && p !== 'off') p = 'expense';
    var cap = +st.diffCap;
    if (!isFinite(cap) || cap <= 0 || cap > 100) cap = 5;
    return { policy: p, crossParty: st.crossParty === true, tol: 0.005, cap: cap / 100, capPct: cap };
  }
  function setDiffSettings(patch) {
    patch = patch || {};
    db.settings = db.settings || {};
    if (patch.diffPolicy === 'expense' || patch.diffPolicy === 'hold' || patch.diffPolicy === 'off') db.settings.diffPolicy = patch.diffPolicy;
    if (patch.crossParty != null) db.settings.crossParty = !!patch.crossParty;
    if (patch.diffCap != null && patch.diffCap !== '') {
      var v = +patch.diffCap;
      if (isFinite(v) && v > 0 && v <= 100) db.settings.diffCap = v;
    }
    logAudit('diff', '差额口径', '设置', JSON.stringify(diffSettings()));
    save(true);
    return diffSettings();
  }
  /* 差额核销：只在「钱已经冲过、单上还剩一点点」或「钱多了」时被调用。
     返回 {ok, diff, dir, left}。amt 传差额绝对值。 */
  function settleDiff(kind, id, amt, dir, reason, dateStr) {
    if (kind !== 'receivable' && kind !== 'payable') return { ok: false, msg: '只有应收、应付能记差额' };
    var arr = db.records[kind] || [], rec = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { rec = arr[i]; break; }
    if (!rec) return { ok: false, msg: '这张单找不到了' };
    var a = round2(Math.abs(+amt || 0));
    if (!(a > 0.005)) return { ok: false, msg: '差额要大于 0' };
    var pol = diffSettings().policy;
    if (pol === 'off') return { ok: false, msg: '差额自动核销已关闭', policy: pol };
    var date = normMonthDate(dateStr || '', '') || new Date().toISOString().slice(0, 10);
    var mk = String(date).slice(0, 7);
    if (isClosed(mk)) return { ok: false, msg: mk + ' 已关账，先解锁再记差额' };
    var d = dir === 'in' ? 'in' : 'out';
    var before = JSON.parse(JSON.stringify(rec));
    rec.diffLog = (rec.diffLog || []).concat([{
      date: date, amount: a, dir: d, policy: pol,
      reason: String(reason || (d === 'out' ? '现金折扣/抹零' : '供应商让步/多付')).slice(0, 60),
      at: new Date().toISOString()
    }]);
    /* 只有「钱已收付、单上留小尾巴」时才把单冲平。
       dir='in' 的多收款（客户多付）不动单据金额 —— 那是预收，另走挂账。 */
    var open = round2(rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0));
    var left = open;
    if (d === 'out' && open > 0.005) {
      var take = round2(Math.min(open, a));
      rec.openAmt = round2(open - take);
      left = rec.openAmt;
      if (rec.openAmt <= 0.005) { rec.openAmt = 0; left = 0; if (rec.status !== '已作废') rec.status = '已完成'; }
    }
    pushUndo({ type: 'update', mod: kind, rec: before, label: '差额「' + (rec.title || rec.id) + '」' + money(a) });
    logAudit('diff', kind, rec, { amount: a, dir: d, policy: pol, reason: reason });
    rebuildMonths();
    rebuildRecvPaySeries();
    save(true);
    return { ok: true, diff: a, dir: d, policy: pol, left: left };
  }
  /* 差额台账（不按月份） */
  function diffBook(kind, month) {
    var out = [];
    (db.records[kind] || []).forEach(function (r) {
      (r.diffLog || []).forEach(function (x, i) {
        if (month && String(x.date || '').slice(0, 7) !== month) return;
        out.push({
          id: r.id + '#' + i, mod: kind, recId: r.id, date: x.date, month: String(x.date || '').slice(0, 7),
          party: r.party || r.supplier || '', title: r.title || '', amount: +x.amount || 0,
          dir: x.dir || 'out', policy: x.policy || '', reason: x.reason || '', at: x.at
        });
      });
    });
    return out.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
  }
  /* 差额对损益的影响：out=营业外支出，in=营业外收入。policy='hold' 的进「挂账」不进损益。 */
  function diffSplit(month) {
    var exp = 0, inc = 0, hold = 0;
    ['receivable', 'payable'].forEach(function (k) {
      diffBook(k, month).forEach(function (x) {
        if (x.policy === 'hold') { hold += x.amount; return; }
        /* 方向按「我方吃了还是占了」定，不能只看 dir：
           应收 dir=out（客户少付）→ 我方损失 → 营业外支出
           应付 dir=out（我方少付）→ 我方利得 → 营业外收入
           dir=in 时反向。 */
        var isGain = (k === 'payable') ? (x.dir === 'out') : (x.dir === 'in');
        if (isGain) inc += x.amount; else exp += x.amount;
      });
    });
    return { expense: r2(exp), income: r2(inc), hold: r2(hold), loss: r2(exp), gain: r2(inc) };
  }
  /* 撤销一条差额（按 diffLog 下标） */
  function undoDiff(kind, id, index) {
    var arr = db.records[kind] || [], rec = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { rec = arr[i]; break; }
    if (!rec || !rec.diffLog || !rec.diffLog[index]) return false;
    var x = rec.diffLog[index];
    rec.diffLog = rec.diffLog.filter(function (_, j) { return j !== index; });
    if (x.dir === 'out') {
      rec.openAmt = round2((+rec.openAmt || 0) + (+x.amount || 0));
      if (rec.status === '已完成' && rec.openAmt > 0.005) rec.status = '处理中';
    }
    logAudit('undoDiff', kind, rec, { amount: x.amount, dir: x.dir });
    rebuildMonths();
    rebuildRecvPaySeries();
    save(true);
    return true;
  }

  /* ---------- v79：账户档案（有票 / 现金 两条线） ----------
     以前账户是个自由文本，写到什么就是什么，没法知道某个账户是不是「有票账户」。
     有票账户（G 银行这类）参与对账单与应收应付勾稽；
     现金零钱箱（N 银行 + 微信这类）只记收支，不进票账对照。
     db.settings.accounts = [{ name, kind:'bill'|'cash' }] */
  function accountList() {
    var st = db.settings || {};
    var arr = st.accounts;
    if (!arr || !arr.length) {
      arr = ['基本户', '一般户', '税费户', '工资户'].map(function (n) { return { name: n, kind: 'bill' }; });
    }
    return arr.map(function (a) {
      /* v80：三档 —— bill 有票 / mixed 大部分有票（个别笔无票）/ cash 现金零钱箱。
         银行账户大多是「大部分有票」：工资、税费、手续费这类没票，
         所以不能一刀切算成有票，也不能整个当现金。 */
      var k = a.kind === 'cash' ? 'cash' : (a.kind === 'mixed' ? 'mixed' : 'bill');
      return { name: String(a.name || '').trim(), kind: k };
    }).filter(function (a) { return a.name; });
  }
  function accountNames(kind) {
    var l = accountList();
    return (kind ? l.filter(function (a) { return a.kind === kind; }) : l).map(function (a) { return a.name; });
  }
  /* ================= v94 P1-3：银行余额调节表 =================
     以前只有「未达账项几笔」这个数（其实是 status !== '已完成' 数出来的，不是真未达）。
     现在做成真表：银行对账单余额（手填）+ 企业已收银行未收 − 企业已付银行未付 = 企业账面余额。
     未达 = 资金收付里没标「已对账」的那些 —— 起点是"全都还没勾"，勾一笔少一笔。 */
  function accountOpening(d, account) {
    var map = (d.settings && d.settings.accountOpening) || {};
    return round2(+map[account] || 0);
  }
  function setAccountOpening(d, account, amt) {
    d.settings = d.settings || {};
    d.settings.accountOpening = d.settings.accountOpening || {};
    if (amt == null || amt === '') delete d.settings.accountOpening[account];
    else d.settings.accountOpening[account] = round2(+amt || 0);
    return d.settings.accountOpening[account];
  }
  function bankStmtBalance(d, account, month) {
    var key = account + '@' + month;
    var v = d.settings && d.settings.bankStmt && d.settings.bankStmt[key];
    return v == null || v === '' ? null : round2(+v || 0);
  }
  function setBankStmt(d, account, month, amt) {
    d.settings = d.settings || {};
    d.settings.bankStmt = d.settings.bankStmt || {};
    var key = account + '@' + month;
    if (amt == null || amt === '') delete d.settings.bankStmt[key];
    else d.settings.bankStmt[key] = round2(+amt || 0);
    return d.settings.bankStmt[key];
  }
  function markCleared(d, id, on) {
    var r = (d.records.fund || []).filter(function (x) { return x.id === id; })[0];
    if (!r) return false;
    if (on) r.clearOn = normDate(new Date().toISOString().slice(0, 10));
    else delete r.clearOn;
    return true;
  }
  function bookBalanceOfAccount(d, account, month) {
    var bal = accountOpening(d, account);
    (d.records.fund || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if ((r.account || '基本户') !== account) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      var a = Math.abs(+r.amount || 0);
      bal += (r.direction === '流入' ? a : -a);
    });
    return round2(bal);
  }
  function bankReconSheet(d, opts) {
    opts = opts || {};
    var month = opts.month || thisMonth();
    var used = [];
    (d.records.fund || []).forEach(function (r) {
      var a = r.account || '基本户';
      if (used.indexOf(a) < 0) used.push(a);
    });
    var all = accountNames();
    all.forEach(function (a) { if (used.indexOf(a) < 0) used.push(a); });
    // 默认落在这个月「没勾的流水最多」那个户上 —— 打开就想看最该对的那个
    var pick = '基本户', pickN = -1;
    used.forEach(function (a) {
      var n = 0;
      (d.records.fund || []).forEach(function (r) {
        if (r.status === '已作废' || r.clearOn) return;
        if ((r.account || '基本户') !== a) return;
        if (String(r.date || '').slice(0, 7) !== month) return;
        n++;
      });
      if (n > pickN) { pickN = n; pick = a; }
    });
    var account = opts.account || pick;
    var items = [], inUnclear = 0, outUnclear = 0;
    (d.records.fund || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if ((r.account || '基本户') !== account) return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      if (r.clearOn) return;      // 已勾掉的 = 对账单上有，不是未达
      var amt = Math.abs(+r.amount || 0);
      var isIn = r.direction === '流入';
      items.push({ id: r.id, date: r.date, title: r.title || '', party: r.party || '', amount: amt, dir: isIn ? '流入' : '流出' });
      if (isIn) inUnclear += amt; else outUnclear += amt;
    });
    var stmt = bankStmtBalance(d, account, month);
    var book = bookBalanceOfAccount(d, account, month);
    var adjusted = stmt == null ? null : round2(stmt + round2(inUnclear) - round2(outUnclear));
    return {
      month: month, account: account,
      opening: accountOpening(d, account), book: book,
      stmt: stmt,
      inUncleared: round2(inUnclear), outUncleared: round2(outUnclear),
      adjusted: adjusted,
      diff: adjusted == null ? null : round2(adjusted - book),
      ok: adjusted == null ? null : Math.abs(round2(adjusted - book)) <= 0.005,
      items: items, accounts: used
    };
  }

  function accountKindOf(name) {
    var n = String(name || '').trim();
    var hit = null;
    accountList().forEach(function (a) { if (a.name === n) hit = a; });
    return hit ? hit.kind : 'bill';
  }
  function setAccount(name, kind, opts) {
    var n = String(name || '').trim();
    if (!n) return false;
    db.settings = db.settings || {};
    var arr = accountList().slice();
    var k = kind === 'cash' ? 'cash' : (kind === 'mixed' ? 'mixed' : 'bill');
    var found = false;
    arr = arr.map(function (a) { if (a.name === n) { found = true; return { name: n, kind: k }; } return a; });
    if (!found) arr.push({ name: n, kind: k });
    db.settings.accounts = arr;
    logAudit('account', '账户档案', n, k === 'cash' ? '现金' : (k === 'mixed' ? '大部分有票' : '有票'));
    if (!(opts && opts.silent)) save(true);
    return true;
  }
  function delAccount(name) {
    var n = String(name || '').trim();
    db.settings = db.settings || {};
    db.settings.accounts = accountList().filter(function (a) { return a.name !== n; });
    logAudit('account', '账户档案', n, '删除');
    save(true);
    return true;
  }
  /* 账户余额按「有票 / 现金」分组小计 —— 现金箱和银行户不再混成一个总数 */
  function accountBalanceByKind(month) {
    var ab = accountBalance(month);
    var g = { bill: { inAmt: 0, outAmt: 0, net: 0, rows: [] },
      mixed: { inAmt: 0, outAmt: 0, net: 0, rows: [] },
      cash: { inAmt: 0, outAmt: 0, net: 0, rows: [] } };
    ab.rows.forEach(function (r) {
      var k = accountKindOf(r.account);
      var t = g[k] || g.bill;
      t.inAmt = r2(t.inAmt + r.inAmt); t.outAmt = r2(t.outAmt + r.outAmt); t.net = r2(t.net + r.net);
      t.rows.push(r);
    });
    return { month: ab.month, bill: g.bill, mixed: g.mixed, cash: g.cash, total: ab.total, count: ab.count };
  }

  /* v68：发票税额自动算。金额按「不含税」填，选了税率、税额留空时自动补 taxAmt。
     以前税额是隐藏字段（show:0），基本模式里根本没人填，增值税汇总永远是 0。 */
  function autoInvoiceTax(rec) {
    if (!rec) return rec;
    // v70：有明细行（一张票多税率）时，金额与税额都以明细合计为准
    if (Array.isArray(rec.lines) && rec.lines.length) {
      var sumA = 0, sumT = 0;
      rec.lines.forEach(function (l) {
        var a = +l.amount || 0, rr = parseRate(l.rate).rate;
        sumA += a; sumT += a * rr;
      });
      rec.amount = round2(sumA);
      rec.taxAmt = round2(sumT);
      rec.grossAmt = round2(rec.amount + rec.taxAmt);
      return rec;
    }
    if (rec.taxAmt == null || rec.taxAmt === '' || Math.abs(+rec.taxAmt || 0) <= 0.005) {
      var pr = parseRate(rec.taxRate);
      var base = Math.abs(+rec.amount || 0);
      if (pr.kind !== 'none' && base > 0) rec.taxAmt = round2(base * pr.rate);
    }
    rec.grossAmt = round2((+rec.amount || 0) + (+rec.taxAmt || 0));
    return rec;
  }
  function addRecord(k, rec, opt) {
    dropIndex();
    opt = opt || {};
    if (!guardClosed(k, rec && rec.date, opt)) return null;
    if (!db.records[k]) db.records[k] = [];
    rec.id = rec.id || newId(k);
    if (typeof rec.amount === 'number') rec.amount = round2(rec.amount);
    /* v43：手录的应收/应付单补上「未收/未付余额」。
       以前只有演示种子和跨月复制会写 openAmt，用户在表单里新建的单子没有这个字段 ——
       而收款冲销的候选池（openReceivablePool）要求 `+openAmt > 0`，
       于是「手录的应收单」永远不会被收款单冲销，只有演示数据会。这是真 bug，一并修掉。 */
    if ((k === 'receivable' || k === 'payable') && rec.openAmt == null && rec.amount != null) {
      /* v80：付款单落在 records.payable 里，如果它自己那笔钱已经付讫（paid == amount），
         未结额必须是 0。否则一笔付款会既冲掉老应付、又给自己记一笔新应付，
         同一笔钱在账上算两遍（实测：宏远五金付 15600，应付反而涨到 31200）。 */
      var _pre = (k === 'payable') ? (+rec.paid || 0) : 0;
      rec.openAmt = round2(Math.max(0, (+rec.amount || 0) - _pre));
    }
    // v31：成本记录按物料标准表自动带出标准单价/标准用量（用户自己填了就不动）
    if (k === 'cost') { try { applyMaterialStd(rec); } catch (e) { } }
    if (k === 'invoice') autoInvoiceTax(rec);   // v68：金额 + 税率 → 税额
    /* v71：进项票的认证状态默认仍是「已认证」（v69 口径，不在这里改 —— 一改会把历史
       应交增值税整体抬高）。要进「待认证」提醒，在表单里把「认证状态」选成待认证；
       表单那边选「进项」时会自动预选待认证，省一步。 */
    if (k === 'collect' && autoSettleOn()) {
      // v88：税点另收的那部分钱不冲货款（默认），只进税费台账
      var cAmt = settleBaseOf(rec, 'recovered');
      if (cAmt > 0) {
        currentCollectId = rec.id;
        // v79：批量回款/明细入账可以在单据级勾「跨户对冲」或「差额冲平」，
        // 单条手录仍走老路径（同户优先、不冲平），不让默认行为变脸。
        var st = settleFlat('receivable', cAmt, String(rec.date || '').slice(0, 7), rec.party, {
          flat: rec.settleDiff === true || rec.settleDiff === 1,
          dryRun: false
        });
        currentCollectId = null;
        rec.applied = st.applied;
        rec.settled = st.total;
        if (st.flat) { rec.diffAmt = st.flat; rec.diffDocs = st.flatDocs || 0; }
        if (st.flatRefused) { rec.diffRefused = st.flatRefused; }
        /* v89：收多了的钱要留痕。以前只有「付款单」会记 leftover，
           收款单多收的部分查不到，界面上「余款记预收」永远是 0。 */
        if (st.leftover > 0.005) rec.leftover = st.leftover;
        // v24：批量导入时逐条整表重算是 O(N²)（实测 400 行 10.4s），交给调用方末尾统一重建
        if (!opt.batch) rebuildRecvPaySeries();
      }
    }
    /* v80：付款单（payable 里 openAmt=0、paid 有值那种）落账后要顺手冲掉该供应商
       的未付单。原来只有 collect 有自动冲销，付款没有 —— 钱付出去了，老应付还挂着，
       账上就多出一笔根本没欠的钱（实测宏远五金付 15600，应付仍是 15600）。 */
    if (k === 'payable' && (+rec.paid || 0) > 0.005 && (+rec.openAmt || 0) <= 0.005 && autoSettleOn()) {
      // v88：同上，另付给供应商的税点不冲应付
      var pAmt80 = settleBaseOf(rec, 'paid');
      currentPayId = rec.id;
      var pt80 = payInMonth(pAmt80, String(rec.date || '').slice(0, 7), rec.supplier || rec.party, false, !!rec.cross);
      currentPayId = null;
      rec.applied = pt80.applied;
      rec.settled = pt80.total;
      if (pt80.leftover > 0.005) rec.leftover = pt80.leftover;
      if (!opt.batch) rebuildRecvPaySeries();
    }

    // v67：开票不再回写收入。发票是独立台账（票面 / 税额 / 进销项），
    // 应收与收入的唯一来源是对账单（importStatement）。
    db.records[k].push(rec);
    syncSeriesFor(k, opt);
    // 收入/支出单填了「实际到账 / 实际付款」金额时，同步生成对应资金台账流水
    if (k === 'income' || k === 'expense') syncActualFlow(k, rec, opt);
    // v88：税单标「上缴」时生成一条资金流出（只动现金、不动利润）
    if (k === 'tax') { try { syncTaxFlow(rec, opt); } catch (e) { } }
    // 收款单是回款口径的唯一数据源：新增/删除后立刻把收入单的「回款金额」重算一遍
    // v78：批量写入时逐条重算是 O(N²)（每条都全表 filter 当月收入+收款单），
    // 交给调用方收尾调一次 syncCollectedAll()；单条写入仍走原路径。
    if (k === 'collect' || k === 'income') {
      var _mk = String(rec.date || '').slice(0, 7);
      if (opt.batch) _batchCollectedMonths[_mk] = 1;
      else syncCollected(_mk);
    }
    if (!opt.noUndo) pushUndo({ type: 'create', mod: k, rec: Object.assign({}, rec), label: '新增「' + (rec.title || rec.id) + '」' });
    if (!opt.silent) logAudit('create', k, rec);
    // v16：批量场景（如一次补提几百条折旧）逐条重建+落盘会把 500 条拖到秒级，
    // 交给调用方在最后统一 rebuild/save；单条写入仍走原路径。
    if (!opt.batch) { rebuildMonths(); save(); }
    return rec;
  }
  function updateRecord(k, id, patch) {
    dropIndex();
    var arr = db.records[k] || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === id) {
        // 原月份或新月份任一已关账，都不允许改
        if (!guardClosed(k, arr[i].date, patch)) return null;
        if (!guardClosed(k, (patch && patch.date) || arr[i].date, patch)) return null;
        var before = Object.assign({}, arr[i]);
        if (typeof patch.amount === 'number') patch.amount = round2(patch.amount);
        // v37：预算额被改动时留一条调整记录（原定 → 调整后），实际发生那条线本来就有
        if (k === 'budget' && patch && patch.budgetAmt != null) {
          var oldB37 = r2(+arr[i].budgetAmt || 0), newB37 = r2(+patch.budgetAmt || 0);
          if (oldB37 !== newB37) {
            var note37 = patch.__note;
            delete patch.__note;
            if (arr[i].budgetOrig == null) patch.budgetOrig = oldB37;
            var hist37 = (Array.isArray(arr[i].budgetHist) ? arr[i].budgetHist : []).slice();
            hist37.push({ at: new Date().toISOString(), from: oldB37, to: newB37,
              note: note37 ? String(note37).slice(0, 200) : '',
              by: (db.settings && db.settings.operator) || '' });
            patch.budgetHist = hist37;
          }
        }
        if (k === 'collect') {
          revertSettlement(arr[i]);           // 先把旧冲销退回去，再按新金额重算
          if (autoSettleOn()) {
            // v88：合并新旧值后按同一口径算「拿去冲单的钱」（税点另收不冲货款）
            var nAmt = settleBaseOf(Object.assign({}, arr[i], patch), 'recovered');
            currentCollectId = arr[i].id;
            var st2 = settleInMonth(nAmt, String((patch.date || arr[i].date) || '').slice(0, 7), patch.party != null ? patch.party : arr[i].party);
            currentCollectId = null;
            patch.applied = st2.applied;
            patch.settled = st2.total;
          }
          rebuildRecvPaySeries();
        }
        if (k === 'invoice') {
          // v67：发票改/删不再触碰收入（原 revertBill + billIncome 已删除）
          // v68：改了金额或税率、又没明确给税额时，税额跟着重算
          if ((patch.amount != null || patch.taxRate != null) && patch.taxAmt == null) {
            var _inv = Object.assign({}, arr[i], patch);
            delete _inv.taxAmt;
            autoInvoiceTax(_inv);
            if (_inv.taxAmt != null) patch.taxAmt = _inv.taxAmt;
          }
        }
        if (k === 'collect' || k === 'income') {
          var oldM = String(arr[i].date || '').slice(0, 7);
          var newM = String((patch.date || arr[i].date) || '').slice(0, 7);
          arr[i] = Object.assign({}, arr[i], patch);
          syncCollected(oldM);
          if (newM !== oldM) syncCollected(newM);
        }
        arr[i] = Object.assign({}, arr[i], patch);
        syncSeriesFor(k);
        if (k === 'income' || k === 'expense') syncActualFlow(k, arr[i]);
        // v88：税单改成「上缴」会生成/更新那条缴税流出，改回「计提」就摘掉
        if (k === 'tax') { try { syncTaxFlow(arr[i]); } catch (e) { } }
        pushUndo({ type: 'update', mod: k, rec: before, label: '编辑「' + (arr[i].title || id) + '」' });
        logAudit('update', k, arr[i], { before: before });
        rebuildMonths();
        save();
        return arr[i];
      }
    }
    return null;
  }
  function deleteRecord(k, id, opt) {
    dropIndex();
    var arr = db.records[k] || [];
    var rec = arr.filter(function (r) { return r.id === id; })[0];
    if (rec && !guardClosed(k, rec.date, opt)) return false;
    if (rec && k === 'collect') { revertSettlement(rec); rebuildRecvPaySeries(); }
    if (rec && (k === 'receivable' || k === 'payable')) unlinkSettlements(k, rec);
    if (rec && (k === 'income' || k === 'expense')) removeActualFlow(k, rec.id);
    if (rec && k === 'tax') { try { removeTaxFlow(rec.id); } catch (e) { } }
    db.records[k] = arr.filter(function (r) { return r.id !== id; });
    if (rec) fireFileHook(attachIdsOf([rec]));
    syncSeriesFor(k);
    if (rec && (k === 'collect' || k === 'income')) syncCollected(String(rec.date || '').slice(0, 7));
    if (rec) {
      pushUndo({ type: 'delete', mod: k, rec: rec, label: '删除「' + (rec.title || id) + '」' });
      logAudit('delete', k, rec);
    }
    save();
    return true;
  }
  function deleteMany(k, ids, opt) {
    dropIndex();
    var set = {};
    ids.forEach(function (i) { set[i] = 1; });
    var removed = (db.records[k] || []).filter(function (r) { return set[r.id]; });
    var blocked = removed.filter(function (r) { return !guardClosed(k, r.date, opt); });
    if (blocked.length) return false;
    if (k === 'collect') removed.forEach(function (r) { revertSettlement(r); });
    if (k === 'receivable' || k === 'payable') removed.forEach(function (r) { unlinkSettlements(k, r); });
    if (k === 'income' || k === 'expense') removed.forEach(function (r) { removeActualFlow(k, r.id); });
    if (k === 'tax') removed.forEach(function (r) { try { removeTaxFlow(r.id); } catch (e) { } });
    db.records[k] = (db.records[k] || []).filter(function (r) { return !set[r.id]; });
    fireFileHook(attachIdsOf(removed));
    syncSeriesFor(k);
    if (k === 'collect' || k === 'income') {
      var ms = {};
      removed.forEach(function (r) { ms[String(r.date || '').slice(0, 7)] = 1; });
      Object.keys(ms).forEach(function (m) { syncCollected(m); });
    }
    pushUndo({ type: 'batchDelete', mod: k, recs: removed, label: '批量删除 ' + removed.length + ' 条' });
    logAudit('batchDelete', k, null, { count: removed.length });
    save();
    return true;
  }

  /* ================= v89 导入批次：看得见，也撤得回 =================
     对账单导入早就把批次号写进每条记录了（stmtBatch），但一直没入口 ——
     导错了只能一条条删，删三十条要三十次确认。
     这两个函数把「哪些批次」列出来，再按批次一次性撤回。
     撤回走 deleteMany：冲销关系会跟着还回去（收款单回滚、单据 unlink），
     已关账的批次会被拦住而不是硬删 —— 账不能因为「导错了」就不平。 */
  function statementBatches(limit) {
    var map = {};
    Object.keys(db.records).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var b = r.stmtBatch;
        if (!b) return;
        var it = map[b] || (map[b] = {
          batchId: b, month: r.stmtMonth || String(r.date || '').slice(0, 7),
          kind: /p$/.test(b) ? 'payable' : 'receivable',
          n: 0, amount: 0, parties: {}, mods: {}, first: r.date || '', last: r.date || ''
        });
        it.n++;
        it.amount = round2(it.amount + Math.abs(+r.amount || 0));
        var p = r.party || r.supplier || '';
        if (p) it.parties[p] = 1;
        it.mods[k] = 1;
        if (r.date && (!it.first || r.date < it.first)) it.first = r.date;
        if (r.date && (!it.last || r.date > it.last)) it.last = r.date;
      });
    });
    var list = Object.keys(map).map(function (b) { return map[b]; });
    /* 新批次在前：batchId 里带 Date.now() 的后 5 位，按 id 倒序即可近似按时间倒序 */
    list.sort(function (a, b) { return a.batchId < b.batchId ? 1 : (a.batchId > b.batchId ? -1 : 0); });
    list.forEach(function (it) {
      it.partyCount = Object.keys(it.parties).length;
      it.mods = Object.keys(it.mods);
    });
    return limit ? list.slice(0, limit) : list;
  }
  function undoStatementBatch(batchId, opt) {
    dropIndex();
    var grouped = {}, blocked = [], total = 0;
    Object.keys(db.records).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (r.stmtBatch !== batchId) return;
        (grouped[k] = grouped[k] || []).push(r.id);
        total++;
      });
    });
    if (!total) return { ok: false, msg: '这一批已经撤回过了，或者找不到这批记录' };
    var done = 0;
    Object.keys(grouped).forEach(function (k) {
      if (deleteMany(k, grouped[k], opt)) done += grouped[k].length;
      else blocked = blocked.concat(grouped[k]);
    });
    if (!done) {
      return { ok: false, msg: '这批里有关账月份的记录，先到「月结与期初」开账再撤', blocked: blocked.length };
    }
    rebuildRecvPaySeries();
    rebaseCashSeries();
    syncCollectedEveryMonth();
    var left = statementBatches().filter(function (x) { return x.batchId === batchId; })[0];
    return { ok: true, removed: done, left: left ? left.n : 0, blocked: blocked.length };
  }
  /* ---------- 字段 ---------- */
  function fields(k) { return db.fields[k] || []; }
  function visibleFields(k) { return fields(k).filter(function (f) { return f.show; }); }

  function addField(k, f) {
    var key = 'f_' + Date.now().toString(36);
    f.k = key;
    f.custom = true;
    f.show = 1;
    db.fields[k].push(f);
    save();
    return f;
  }
  function updateField(k, key, patch) {
    db.fields[k] = (db.fields[k] || []).map(function (f) {
      return f.k === key ? Object.assign({}, f, patch) : f;
    });
    save();
  }
  function removeField(k, key) {
    db.fields[k] = (db.fields[k] || []).filter(function (f) { return f.k !== key; });
    (db.records[k] || []).forEach(function (r) { delete r[key]; });
    save();
  }
  function moveField(k, key, dir) {
    var arr = db.fields[k], i = arr.findIndex(function (f) { return f.k === key; });
    if (i < 0) return;
    var j = i + dir;
    if (j < 0 || j >= arr.length) return;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    save();
  }

  /* ---------- 维度选项 ---------- */
  function dims(k) { return db.dims[k] || []; }
  function addDim(k, v) {
    v = (v || '').trim();
    if (!v) return false;
    db.dims[k] = db.dims[k] || [];
    if (db.dims[k].indexOf(v) >= 0) return false;
    db.dims[k].push(v); save(); return true;
  }
  function removeDim(k, v) {
    db.dims[k] = (db.dims[k] || []).filter(function (x) { return x !== v; });
    save();
  }
  function fieldOptions(k, key) {
    var f = (db.fields[k] || []).filter(function (x) { return x.k === key; })[0];
    if (f && f.options && f.options.length) return f.options;
    if (key === 'dim' || key === 'status' || key === 'direction') return key === 'status' ? Object.keys(STATUS) : dims(k);
    return [];
  }

  /* ---------- 设置 ---------- */
  function setSettings(patch, soft) {
    db.settings = Object.assign({}, db.settings, patch);
    // v29：soft=true 用于「记住上次看的模块/月份」这类高频、无信息量的设置项。
    // 以前统一 save(true)，导致每次切模块都要同步重写全部分片（实测占 go() 一半耗时）。
    if (soft) { save(false, { soft: true }); return; }   // 走 260ms 防抖，且不让月份索引失效
    save(true);   // 设置项（含自动保存开关）本身必须立即落盘
  }
  function setNavName(k, v) {
    db.settings.nav = db.settings.nav || {};
    db.settings.nav[k] = v;
    save();
  }
  // ---------- v15：模块开关 ----------
  // 关闭一个模块只影响「入口与展示」（侧栏、总览流程卡、快捷跳转），
  // 已有数据全部保留、报表照常按数据计算 —— 否则关掉收入模块会让利润表凭空少一块。
  function disabledModules() {
    var off = (db.settings && db.settings.modulesOff) || [];
    return off.filter(function (k) { return !!MODMAP[k] && k !== 'overview'; });
  }
  /* ---------- v57：两种模式 ----------
     基本模式 = 一个人做全盘：日常收付、发票、税、固定资产、报表，九个模块 + 常用工具。
     完整模式 = 现在的样子（15 个模块 + 全部工具）。
     模式只挡「入口」，不删数据、不改报表口径：切回完整模式，原来的模块开关原样还在。 */
  var MODE_SPEC = {
    basic: {
      name: '基本模式',
      sub: '一个人做账：收、付、票、税、报表，够用就好',
      mods: ['income', 'receivable', 'collect', 'payable', 'expense', 'fund', 'tax', 'invoice', 'asset'],
      tools: ['todo', 'reports', 'reconcile', 'wizard', 'monthEnd', 'closing', 'cashfc', 'search', 'parties', 'batchImport', 'audit', 'books', 'initBook', 'modules', 'budgetSet', 'theme', 'backup', 'guide'],
      btns: ['netpos', 'shareholder']
    },
    full: {
      name: '完整模式',
      sub: '全部模块与高级工具',
      mods: null, tools: null, btns: []
    }
  };
  function mode() {
    var m = db && db.settings && db.settings.mode;
    return m === 'basic' ? 'basic' : 'full';
  }
  function modeSpec() { return MODE_SPEC[mode()]; }
  function modeInfo() {
    var sp = modeSpec();
    return {
      mode: mode(), name: sp.name, sub: sp.sub,
      mods: sp.mods ? sp.mods.slice() : mods().map(function (m) { return m.k; }),
      tools: sp.tools ? sp.tools.slice() : null,
      hiddenMods: sp.mods ? mods().map(function (m) { return m.k; }).filter(function (k) { return sp.mods.indexOf(k) < 0; }) : []
    };
  }
  function setMode(k) {
    if (!MODE_SPEC[k]) return false;
    if (!db.settings) db.settings = {};
    if (mode() === k) return true;
    db.settings.mode = k;
    logAudit('modeSwitch', k, null, { mods: MODE_SPEC[k].mods ? MODE_SPEC[k].mods.length : 'all' });
    save(true);
    return true;
  }
  function toolEnabled(k) {
    var sp = modeSpec();
    return !sp.tools || sp.tools.indexOf(k) >= 0;
  }
  function btnEnabled(k) {
    return modeSpec().btns.indexOf(k) < 0;
  }

  function moduleEnabled(k) {
    if (k === 'overview') return true;
    var sp = modeSpec();
    if (sp.mods && sp.mods.indexOf(k) < 0) return false;
    return disabledModules().indexOf(k) < 0;
  }
  function setModuleEnabled(k, on) {
    if (!MODMAP[k] || k === 'overview') return false;
    var off = disabledModules().slice();
    var i = off.indexOf(k);
    if (on && i >= 0) off.splice(i, 1);
    if (!on && i < 0) off.push(k);
    if (!db.settings) db.settings = {};
    db.settings.modulesOff = off;
    logAudit('moduleToggle', k, null, { on: !!on });
    save(true);
    return true;
  }
  function enabledModules() {
    return mods().filter(function (m) { return moduleEnabled(m.k); });
  }
  // v16：模块预设。小公司不想一上来面对 15 个模块，按业务形态一键配。
  var MODULE_PRESETS = [
    { k: 'small', name: '小账套', sub: '收入 + 支出 + 资金', mods: ['income', 'expense', 'fund'] },
    { k: 'trade', name: '贸易 / 商贸', sub: '应收应付、开票、回款', mods: ['income', 'receivable', 'collect', 'payable', 'invoice', 'expense', 'fund'] },
    { k: 'mfg', name: '制造 / 全流程', sub: '含成本、预算、固定资产', mods: ['income', 'receivable', 'collect', 'payable', 'expense', 'fund', 'cost', 'budget', 'asset', 'payroll', 'tax'] },
    { k: 'all', name: '全部打开', sub: '15 个模块全显示', mods: null },
    { k: 'none', name: '全部关闭', sub: '只留总览', mods: [] }
  ];
  function applyModulePreset(key) {
    var p = MODULE_PRESETS.filter(function (x) { return x.k === key; })[0];
    if (!p) return null;
    var keep = p.mods || mods().map(function (m) { return m.k; });
    var off = mods().filter(function (m) { return keep.indexOf(m.k) < 0; }).map(function (m) { return m.k; });
    if (!db.settings) db.settings = {};
    db.settings.modulesOff = off;
    logAudit('modulePreset', key, null, { on: keep.length, off: off.length });
    save(true);
    return { key: key, on: keep.length, off: off.length };
  }

  function navList() {
    return db.navOrder.filter(moduleEnabled).map(function (k) { return { k: k, name: moduleName(k), badge: MODMAP[k].badge }; });
  }

  /* ---------- v20：侧栏分组 / 折叠 / 待办计数 ---------- */
  // 模块分组：顺序即业务流顺序（先收支往来，再资金、成本、财税，最后计划）
  var NAV_GROUPS = [
    { k: 'biz', name: '收支与往来', mods: ['income', 'receivable', 'collect', 'payable', 'expense'] },
    { k: 'cash', name: '资金', mods: ['fund', 'forecast', 'bankrec'] },
    { k: 'cost', name: '成本与资产', mods: ['cost', 'payroll', 'asset'] },
    { k: 'tax', name: '财税', mods: ['tax', 'invoice', 'verify'] },
    { k: 'plan', name: '计划', mods: ['budget'] }
  ];
  // 工具项：标签与徽标集中在这里，侧栏与命令面板共用同一份数据
  var NAV_TOOLS = [
    { k: 'todo', label: '今日待办', badge: '办', group: 'rpt' },
    { k: 'reports', label: '三大财务报表', badge: '表', group: 'rpt' },
    { k: 'reconcile', label: '数据勾稽校验', badge: '稽', group: 'rpt' },
    { k: 'wizard', label: '月结向导', badge: '导', group: 'rpt' },
    { k: 'monthEnd', label: '月末处理', badge: '末', group: 'rpt' },
    { k: 'closing', label: '月结与期初余额', badge: '结', group: 'rpt' },
    // v68：现金预测原来是隐藏模块，基本模式里根本点不进去 —— 而「这个月钱够不够花」
    // 恰恰是一人做账最想知道的一句话。改成工具入口，不占模块位。
    { k: 'cashfc', label: '现金预测', badge: '预', group: 'rpt' },
    { k: 'search', label: '全局搜索', badge: '搜', group: 'find' },
    { k: 'parties', label: '客户与供应商', badge: '户', group: 'find' },
    { k: 'batchImport', label: '收付款批量导入', badge: '批', group: 'find' },
    { k: 'audit', label: '操作日志与撤销', badge: '审', group: 'find' },
    { k: 'books', label: '账套管理', badge: '套', group: 'set' },
    { k: 'initBook', label: '初始化账套', badge: '建', group: 'set' },
    { k: 'modules', label: '模块开关', badge: '开', group: 'set' },
    { k: 'budgetSet', label: '预算与目标', badge: '标', group: 'set' },
    { k: 'theme', label: '外观配色', badge: '色', group: 'set' },
    { k: 'editBrand', label: '编辑导航与标题', badge: '文', group: 'set' },
    { k: 'backup', label: '数据备份与恢复', badge: '备', group: 'set' },
    { k: 'guide', label: '新手教程', badge: '教', group: 'set' },
    { k: 'shareholder', label: '经营总结 PPT', badge: '讲', group: 'set' }
  ];
  var TOOL_GROUPS = [
    { k: 'rpt', name: '填报与核对' },
    { k: 'find', name: '查找与往来' },
    { k: 'set', name: '账套与设置' }
  ];
  // 默认展开：最常用的两组，其余收起——1366×768 下默认零滚动
  var NAV_DEFAULT_OPEN = { biz: 1, rpt: 1 };

  function navOpenMap() {
    if (!db || !db.settings) return {};
    if (!db.settings.navOpen) db.settings.navOpen = {};
    return db.settings.navOpen;
  }
  function isNavOpen(gk) {
    var st = navOpenMap();
    if (st[gk] === undefined) return !!NAV_DEFAULT_OPEN[gk];
    return !!st[gk];
  }
  function setNavOpen(gk, open) {
    var st = navOpenMap();
    st[gk] = !!open;
    save(true);
    return !!open;
  }
  function toggleNavGroup(gk) { return setNavOpen(gk, !isNavOpen(gk)); }
  function navOpenAll(open) {
    var st = navOpenMap();
    NAV_GROUPS.concat(TOOL_GROUPS).forEach(function (g) { st[g.k] = !!open; });
    save(true);
    return !!open;
  }
  function navGroupOf(modKey) {
    for (var i = 0; i < NAV_GROUPS.length; i++) {
      if (NAV_GROUPS[i].mods.indexOf(modKey) >= 0) return NAV_GROUPS[i].k;
    }
    return null;
  }

  // 待办计数：侧栏徽标上的数字。带 60 秒缓存——勾稽要跑全表，不能每次渲染都算
  var navCountCache = { key: '', at: 0, val: null };
  /* v22：把侧栏那些散落的小红点收成一屏待办，每条都能点进去处理 */
  /* Q1（v23）：本月该录的客户/供应商录了吗？
     判定：还有未结清余额（含期初挂账），或上月有单据，但本月一条单据都没有。
     返回 [{kind, mod, party, why, lastDate, balance}]，按余额倒序。 */
  function monthCoverage(month) {
    month = month || DATA_END;
    var prev = mShift(month, -1);
    var out = [];
    ['receivable', 'payable'].forEach(function (kind) {
      var byParty = {};
      (db.records[kind] || []).forEach(function (r) {
        if (!live(r)) return;
        var p = partyOf(r);
        if (!p) return;
        var e = byParty[p] || (byParty[p] = { party: p, lastDate: '', inMonth: false, inPrev: false, balance: 0 });
        var m = String(r.date || '').slice(0, 7);
        if (m === month) e.inMonth = true;
        if (m === prev) e.inPrev = true;
        if (String(r.date || '') > e.lastDate) e.lastDate = String(r.date || '');
        e.balance = round2(e.balance + (+r.openAmt || 0));
      });
      Object.keys(byParty).forEach(function (p) {
        var e = byParty[p];
        if (e.inMonth) return;
        var why = '';
        if (e.balance > 0.005) why = '还有未结清余额';
        else if (e.inPrev) why = '上月有单，本月没有';
        if (!why) return;
        out.push({ kind: kind, mod: kind, party: p, why: why, lastDate: e.lastDate, balance: e.balance });
      });
    });
    out.sort(function (a, b) { return b.balance - a.balance; });
    return out;
  }

  function todoSummary(month) {
    month = month || DATA_END;
    var td = new Date().toISOString().slice(0, 10);
    var week = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    var out = [];
    function num(x) { return +x || 0; }
    // 1 逾期未收
    var over = (db.records.receivable || []).filter(function (r) {
      return r.status !== '已作废' && num(r.openAmt) > 0 && r.dueDate && String(r.dueDate).slice(0, 10) < td;
    });
    out.push({ k: 'arOverdue', mod: 'receivable', name: '逾期未收', count: over.length,
      amount: over.reduce(function (a, r) { return a + num(r.openAmt); }, 0),
      hint: '约定回款日已过、还没收到钱的客户' });
    // 2 应付即将到期
    var soon = (db.records.payable || []).filter(function (r) {
      return r.status !== '已作废' && num(r.openAmt) > 0 && r.dueDate &&
        String(r.dueDate).slice(0, 10) >= td && String(r.dueDate).slice(0, 10) <= week;
    });
    out.push({ k: 'apSoon', mod: 'payable', name: '7 天内到期应付', count: soon.length,
      amount: soon.reduce(function (a, r) { return a + num(r.openAmt); }, 0),
      hint: '要提前安排资金，别到期才想起来' });
    // 3 承诺回款已过（v52：改成跟 promiseList 同一口径 —— 只算「客户还欠着」的，且金额取未收额）
    var pr0 = promiseList(month);
    out.push({ k: 'promise', mod: 'collect', name: '承诺回款已过', count: pr0.broken,
      amount: pr0.brokenAmount,
      hint: pr0.broken ? ('最久一笔：' + pr0.list[0].party + ' 承诺 ' + pr0.list[0].promiseDate + '，过期 ' + pr0.list[0].days + ' 天') : '' });
    // 3b 该开口催了（v53）：逾期够久、却一次没催过，或老久没催
    var ch0 = chaseList(month);
    out.push({ k: 'chase', mod: 'collect', name: '该开口催的客户', count: ch0.count,
      amount: ch0.amount,
      hint: ch0.count ? ('最久一笔：' + ch0.list[0].party + '，' + ch0.list[0].why) : '' });
    // 3c 该付的供应商（v54）：欠着钱、逾期没付或快到期 —— 先付谁有先后
    var pw0 = payList(month);
    out.push({ k: 'pay', mod: 'payable', name: '该付的供应商', count: pw0.overdue + pw0.soon,
      amount: r2(pw0.overdueAmount + pw0.soonAmount),
      hint: pw0.list.length ? ('先付：' + pw0.list[0].party + '，' + pw0.list[0].why) : '' });
    // 4 待补损益
    var unl = pnlLinkStatus(month).filter(function (x) { return !x.linked; });
    out.push({ k: 'pnl', mod: 'income', name: month + ' 待补损益', count: unl.length,
      amount: unl.reduce(function (a, x) { return a + num(x.amount); }, 0),
      hint: '手工流水的收付没挂到收入/费用，权益会有差额' });
    // 5 待提折旧
    var pend = depreciationPending(month);
    out.push({ k: 'dep', mod: 'asset', name: month + ' 待提折旧', count: pend.length,
      amount: pend.reduce(function (a, p) { return a + num(p.amount); }, 0),
      hint: '有 ' + pend.reduce(function (a, p) { return a + (p.pending || 0); }, 0) + ' 个月的折旧还没提' });
    /* 6 待认证进项（v71 改写）
       原来只扫 verify 模块，而基本模式没有 verify —— v66 又按模块开关把它过滤掉，
       于是「进项票没认证」这件事在基本模式里彻底没人提：票躺在台账里不抵，钱多交。
       现在改成扫发票台账的「认证状态」+ verify 模块两条来源，挂在 invoice 模块上（基本模式可见）。 */
    var cert0 = certifyList(month);
    out.push({ k: 'certify', mod: moduleEnabled('invoice') ? 'invoice' : 'verify',
      name: '待认证进项', count: cert0.list.length, amount: cert0.pending,
      hint: cert0.list.length
        ? (cert0.expiring ? ('有 ' + cert0.expiring + ' 张快过 360 天认证期了，过期就白交税')
          : ('认证后本月最多能少交 ¥' + num(cert0.canSave)))
        : '认证了才能抵扣，过期就白交税' });
    // 7 勾稽不通过
    var rc;
    try { rc = reconcileCached(month); } catch (e) { rc = { failedCross: 0 }; }
    out.push({ k: 'recon', mod: 'reconcile', name: '勾稽不通过', count: rc.failedCross || 0, amount: 0,
      hint: '有数字对不上，点开看是哪一项' });
    // 8 本月未录往来单位（v23）
    var cov = monthCoverage(month);
    out.push({ k: 'coverage', mod: 'receivable', name: month + ' 未录的往来单位', count: cov.length,
      amount: cov.reduce(function (a, x) { return a + num(x.balance); }, 0),
      hint: cov.length ? ('本月一条单都没有：' + cov.slice(0, 2).map(function (x) { return x.party; }).join('、') + (cov.length > 2 ? ' 等' : '')) : '' });
    // 9 有收付没挂到单据（v47）—— 钱对不上单，应收应付和现金就会各说各的话
    var unc = unclaimedFlows(month, '');
    out.push({ k: 'claims', mod: 'fund', name: month + ' 有收付没挂到单据', count: unc.length,
      amount: unc.reduce(function (a, f) { return a + (+f.left || 0); }, 0),
      hint: unc.length ? ('最早一笔 ' + unc[0].date + '（' + (unc[0].title || '') + '）还没认到单上') : '' });
    // v66：待办只列「当前模式里真的打得开」的项。原来「待认证进项」固定出现，
    // 但基本模式没有 verify 模块 → 点进去是空白页/回总览，用户以为坏了。
    return out.filter(function (x) {
      if (!(x.count > 0)) return false;
      if (MODMAP[x.mod]) return moduleEnabled(x.mod);     // 模块类：按模块开关判
      return toolEnabled(x.mod);                           // 工具类（如 reconcile）：按工具开关判
    });
  }

    function navCounts(month, opt) {
    opt = opt || {};
    month = month || (db && db.meta ? String(db.meta.dataEnd || '').slice(0, 7) : '') || DATA_END;
    var key = month + '|' + (db && db.updatedAt ? db.updatedAt : '') + '|' +
      ((db && db.settings && db.settings.modulesOff) ? db.settings.modulesOff.length : '');
    if (!opt.fresh && navCountCache.key === key && (Date.now() - navCountCache.at) < 60000) return navCountCache.val;
    var today = new Date().toISOString().slice(0, 10);
    var d7 = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
    var c = {};
    // 应收：逾期未收（约定回款日已过、仍有未收余额）
    c.receivable = records('receivable').filter(function (r) {
      return live(r) && (+r.openAmt || 0) > 0.005 && r.dueDate && String(r.dueDate).slice(0, 10) < today;
    }).length;
    // 应付：7 天内到期（含已逾期）
    c.payable = records('payable').filter(function (r) {
      return live(r) && (+r.openAmt || 0) > 0.005 && r.dueDate && String(r.dueDate).slice(0, 10) <= d7;
    }).length;
    // 催收：承诺回款日已过、单据未结
    c.collect = records('collect').filter(function (r) {
      return live(r) && r.status !== '已完成' && r.promiseDate && String(r.promiseDate).slice(0, 10) < today;
    }).length;
    // 承诺回款：承诺日过了、客户还欠着（v52 用同一套口径，侧栏和待办不会各说各话）
    try { c.promise = promiseList(month).broken; } catch (e) { c.promise = 0; }
    try { c.chase = chaseList(month).count; } catch (e) { c.chase = 0; }
    // 该付的供应商（v54）：逾期未付 + 快到期，按供应商聚合（与 18:00 该付名单同一口径）
    try { var pwn = payList(month); c.pay = pwn.overdue + pwn.soon; } catch (e) { c.pay = 0; }
    // 固定资产：本月待提折旧台数
    try { c.asset = depreciationPending(month).length; } catch (e) { c.asset = 0; }
    // 发票认证抵扣：有可抵扣税额但还没认证的发票
    // v22：部分认证也算「还没认完」，否则侧栏和待办的两个数字会打架
    c.verify = monthly('verify', month).filter(function (r) {
      return live(r) && (+r.deductible || 0) > 0.005 && (+r.verified || 0) < (+r.deductible || 0) - 0.005;
    }).length;
    // 资金：本月还没挂到单据上的收付笔数（v47）
    try { c.fund = unclaimedFlows(month, '').filter(function (f) { return (+f.left || 0) > 0.005; }).length; } catch (e) { c.fund = 0; }
    // 勾稽：失败项数（唯一用红色的一项）
    try { c.reconcile = reconcileCached(month).failedCross || 0; } catch (e) { c.reconcile = 0; }
    // 月末处理：未补损益笔数 + 待提折旧台数
    try {
      var gap = pnlLinkStatus(month).filter(function (x) { return !x.linked; }).length;
      c.monthEnd = gap + (c.asset || 0);
    } catch (e) { c.monthEnd = c.asset || 0; }
    navCountCache = { key: key, at: Date.now(), val: c };
    return c;
  }

  function navGroups(month) {
    var counts = navCounts(month);
    var out = [];
    NAV_GROUPS.forEach(function (g) {
      var items = g.mods.filter(moduleEnabled).map(function (k) {
        return { k: k, name: moduleName(k), badge: MODMAP[k].badge, count: counts[k] || 0 };
      });
      if (items.length) out.push({ k: g.k, name: g.name, items: items, open: isNavOpen(g.k), count: items.length });
    });
    return out;
  }
  function toolGroups(month) {
    var counts = navCounts(month);
    var out = [];
    TOOL_GROUPS.forEach(function (g) {
      var items = NAV_TOOLS.filter(function (t) { return t.group === g.k && toolEnabled(t.k); }).map(function (t) {
        return { k: t.k, label: t.label, badge: t.badge, count: counts[t.k] || 0 };
      });
      if (items.length) out.push({ k: g.k, name: g.name, items: items, open: isNavOpen(g.k), count: items.length });
    });
    return out;
  }

  /* ---------- 概览流程 ---------- */
  function flowNodes(month) {
    return enabledModules().map(function (m) {
      return { k: m.k, name: moduleName(m.k), badge: m.badge, count: monthly(m.k, month).length, sum: total(m.k, month) };
    });
  }

  /* ---------- 统计 ---------- */
  function stats(k) {
    var all = records(k);
    var monthsWith = {};
    all.forEach(function (r) { monthsWith[(r.date || '').slice(0, 7)] = 1; });
    return {
      count: all.length,
      months: Object.keys(monthsWith).length,
      sum: sum(all, amountOf)
    };
  }

  /* ---------- 三大报表 ---------- */
  function r2(n) { return round2(n || 0); }

  /* ---------- 税金口径拆分（按《小企业会计准则》第八十一条） ----------
     税务模块一张表里混着五种性质完全不同的税，以前整块塞进「税金及附加」，
     三处都错：
       1) 增值税是价外税，不进利润表（它只在资金台账里体现为「税费划转」）；
       2) 企业所得税是「所得税费用」，必须单列在营业利润之下；
       3) 个人所得税是代扣代缴，既不是企业的费用，也不是企业的收入。
     拆完之后，进利润表的只有「税金及附加」＝ 附加税费 + 印花税 + 房产税等。 */
  /* 税种归类：按关键词而不是全等。
     以前用 `t === '增值税'` 全等匹配，一旦写成「销项税额」「增值税（简易计税）」
     就落进税金及附加，增值税这个价外税直接进了利润表；而 else 分支因为
     TAX_NOT_SURCHARGE 已经把三种税都列了，永远走不到（死代码）。
     现在：认不出来的税种进 other，由勾稽第 20 项提示，不再静默改利润。 */
  function taxKind(t) {
    var s = String(t || '');
    if (/增值/.test(s)) return 'vat';
    if (/个人所得税|个税/.test(s)) return 'iit';   // 必须排在「所得税」前面
    if (/所得税/.test(s)) return 'cit';
    if (/附加|城建|教育费|地方教育|印花|房产税|土地使用|车船|水利|资源税/.test(s)) return 'sur';
    return 'other';
  }
  function taxSplit(month) {
    var sur = 0, cit = 0, vat = 0, iit = 0, other = 0, unknown = [];
    monthly('tax', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var t = String(r.taxType || r.dim || '');
      var a = Math.abs(+r.amount || 0);
      switch (taxKind(t)) {
        case 'vat': vat += a; break;
        case 'cit': cit += a; break;
        case 'iit': iit += a; break;
        case 'sur': sur += a; break;
        default: other += a; if (unknown.indexOf(t) < 0) unknown.push(t);
      }
    });
    return { sur: r2(sur), cit: r2(cit), vat: r2(vat), iit: r2(iit), other: r2(other), unknown: unknown };
  }

  /* ===== v94：不开票收入的销项 =====
     用户原话：「应收、应付有的是开票、有的是不开票的，税率不是固定的」。
     以前 vatSummary 的销项**只从发票模块累加** —— 不开票收入一分钱销项都不算，
     一般纳税人这么报，税局「开票数据 vs 申报数据」一比就跳。

     口径（与 billVsRevenue 同一套，这样发票页和收入页的数不会打架）：
       单据上标了「不开票」→ 不开票；否则客户档案里整户标了不开票 → 不开票；其余 → 开票。
       不开票收入里「已开出去的那部分」（单据的 invoiced 字段）要扣掉，否则会跟发票重复计税。

     税率**不猜**：逐户填过就用逐户的，没填就用兜底税率，都没有 → 进「税率待定」清单，
     金额照列、税额记 0，界面上提示去填。开关默认关，关着时 vatSummary 输出与 v93 逐位一致。 */
  function noBillRateMap() {
    if (!db.settings) db.settings = {};
    if (!db.settings.noBillRates || typeof db.settings.noBillRates !== 'object') db.settings.noBillRates = {};
    return db.settings.noBillRates;
  }
  function noBillOn() { return !!(db.settings && db.settings.vatOnNoBill === true); }
  function noBillRateOf(party) {
    var n = normParty(party);
    var m = noBillRateMap();
    var raw = n && m[n] != null ? m[n] : (db.settings && db.settings.noBillRateDefault);
    if (raw == null || String(raw).trim() === '') return null;
    var pr = parseRate(raw);
    if (pr.kind === 'none') return null;
    return pr;
  }
  function noBillIncomeOf(month) {
    var rows = [], byParty = {};
    liveRows('income', month).forEach(function (r) {
      if (!r) return;
      if (r.status === '已作废') return;
      var nob = isNoBillDoc(r) || isNoBill(r.party);
      if (!nob) return;
      var amt = +r.amount || 0;
      var billed = +r.invoiced || 0;
      var untaxed = r2(Math.max(0, amt - Math.abs(billed)));
      if (untaxed <= 0.005) return;                 // 已经全开票了，不重复计
      var pr = noBillRateOf(r.party);
      var tax = pr && pr.kind === 'normal' ? r2(untaxed * pr.rate) : 0;
      var kind = !pr ? 'pending' : (pr.kind === 'normal' ? 'rate' : pr.kind);
      var k = normParty(r.party) || '（未填客户）';
      var o = byParty[k] || (byParty[k] = { party: k, base: 0, tax: 0, cnt: 0, kind: kind });
      o.base = r2(o.base + untaxed);
      o.tax = r2(o.tax + tax);
      o.cnt++;
      if (kind === 'pending') o.kind = 'pending';
      rows.push({ id: r.id, date: r.date, party: k, amount: r2(amt), untaxed: untaxed, tax: tax, kind: kind });
    });
    var base = 0, tax = 0, pendingBase = 0;
    rows.forEach(function (x) {
      base = r2(base + x.untaxed);
      tax = r2(tax + x.tax);
      if (x.kind === 'pending') pendingBase = r2(pendingBase + x.untaxed);
    });
    var parties = Object.keys(byParty).map(function (k) { return byParty[k]; })
      .sort(function (a, b) { return b.base - a.base; });
    return {
      month: month, rows: rows, parties: parties,
      base: base, tax: tax, pendingBase: pendingBase,
      pending: parties.filter(function (x) { return x.kind === 'pending'; }),
      rateMissing: pendingBase > 0.005
    };
  }
  function setNoBillRateDefault(rate) {
    if (!db.settings) db.settings = {};
    var t = rate == null ? '' : String(rate).trim();
    if (!t) { delete db.settings.noBillRateDefault; }
    else {
      var pr = parseRate(t);
      if (pr.kind === 'none') return { ok: false, msg: '税率看不懂：' + t };
      db.settings.noBillRateDefault = t;
    }
    logAudit('vat', '不开票兜底税率', t || '清除');
    save(true);
    return { ok: true, rate: t };
  }
  function setNoBillOn(on) {
    if (!db.settings) db.settings = {};
    var v = !!on;
    if (db.settings.vatOnNoBill === v) return { ok: true, on: v, changed: false };
    db.settings.vatOnNoBill = v;
    logAudit('vat', '不开票收入计销项', v ? '开启' : '关闭');
    save(true);
    return { ok: true, on: v, changed: true };
  }
  function setNoBillRate(party, rate) {
    var n = normParty(party);
    if (!n) return { ok: false, msg: '没填客户' };
    var m = noBillRateMap();
    var t = rate == null ? '' : String(rate).trim();
    if (!t) { delete m[n]; }
    else {
      var pr = parseRate(t);
      if (pr.kind === 'none') return { ok: false, msg: '税率看不懂：' + t };
      m[n] = t;
    }
    logAudit('vat', '不开票收入税率', n + ' → ' + (t || '清除'));
    save(true);
    return { ok: true, party: n, rate: t };
  }
  /* 开这个开关之前，先让人看清「会多出多少税」：逐月列，不落账、不改任何数 */
  function vatNoBillImpact(from, to) {
    var lo = String(from || '').slice(0, 7) || MONTHS[0] || '';
    var hi = String(to || '').slice(0, 7) || lo;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var list = [], months = (db.months && db.months.length ? db.months.slice() : MONTHS.slice())
      .filter(function (m) { return m >= lo && m <= hi; });
    var sumBase = 0, sumTax = 0, sumPending = 0;
    months.forEach(function (m) {
      var nb = noBillIncomeOf(m);
      if (nb.base <= 0.005 && nb.pendingBase <= 0.005) return;
      var v = vatSummary(m);                       // 注意：这里开关若已开，v 已含不开票，下面另行算差额
      var onTax = noBillOn() ? v.noBillTax : 0;
      var billed = r2(v.outTax - onTax);           // 纯开票部分的销项
      var addTax = nb.tax;
      sumBase = r2(sumBase + nb.base);
      sumTax = r2(sumTax + addTax);
      sumPending = r2(sumPending + nb.pendingBase);
      list.push({
        month: m, base: nb.base, tax: addTax, pendingBase: nb.pendingBase,
        payableBefore: r2(billed - v.inTax),
        payableAfter: r2(billed + addTax - v.inTax),
        delta: addTax
      });
    });
    var rate = (db.reports && +db.reports.taxRate) || 0.25;
    var surRate = (db.settings && +db.settings.surtaxRate); if (!isFinite(surRate) || surRate <= 0) surRate = 0.12;
    return {
      from: lo, to: hi, months: list,
      base: sumBase, tax: sumTax, pendingBase: sumPending,
      surtaxDelta: r2(sumTax * surRate),
      rateMissing: sumPending > 0.005,
      on: noBillOn()
    };
  }

  /* v66：增值税进销项汇总 —— 原来「开票」和「税额」是两套互不相干的数，
     用户在发票模块录了销项票，税务模块照旧只显示手工录的税单，
     于是永远算不出「销项 − 进项」到底该交多少。这里把发票模块的税额算成一张申报口径表。 */
  // 进销项方向：兼容演示数据的 'in'/'out' 和界面上的「进项 / 销项」
  function invoiceDir(r) {
    var d = String((r && r.ivDir) || '');
    if (d === 'in' || d.indexOf('进') >= 0) return 'in';
    return 'out';
  }
  /* v69：进项票的认证状态。默认「已认证」—— 老数据没有这个字段，不能因为迁移就少抵扣 */
  function invoiceVerified(r) {
    var v = String(r && r.verified != null ? r.verified : '').trim();
    if (v === '待认证' || v === '未认证') return 'pending';
    return 'ok';
  }
  function vatSummary(month) {
    var outTax = 0, outCnt = 0, outRed = 0, inTax = 0, inCnt = 0, inRed = 0, inPending = 0;
    var outBase = 0, inBase = 0;
    // v70：免税 / 零税率 / 不征税 与「0%」不是一回事 —— 免税进项不得抵扣，零税率可退
    var exemptBase = 0, zeroBase = 0, noTaxBase = 0;
    monthly('invoice', month).forEach(function (r) {
      if (!live(r)) return;
      // 作废票不计入申报口径
      if (r.status === '已作废') return;
      var dir = invoiceDir(r);
      // v69：金额与税额按「带符号」累加。红字票本来就是负数，取绝对值等于「冲销反而多交税」
      var amt = +r.amount || 0;
      var tax = +r.taxAmt || 0;
      var red = amt < 0 || tax < 0;
      if (dir === 'in') {
        inBase = r2(inBase + amt);
        // 待认证的进项不能抵，单独累计；认证之后才算进 inTax
        if (invoiceVerified(r) === 'pending') inPending = r2(inPending + tax);
        else inTax = r2(inTax + tax);
        if (red) inRed++; else inCnt++;
      } else {
        var _pk = parseRate(r.taxRate).kind;
        if (_pk === 'exempt') exemptBase = r2(exemptBase + amt);
        else if (_pk === 'notax') noTaxBase = r2(noTaxBase + amt);
        else if (_pk === 'zero') zeroBase = r2(zeroBase + amt);
        outBase = r2(outBase + amt);
        outTax = r2(outTax + tax);
        if (red) outRed++; else outCnt++;
      }
    });
    /* v94：不开票收入也产生销项 —— 开关关着时 nbOn 为 false，下面四行全是 0，
       输出与 v93 逐位一致（单元测试盯着这一点）。税率不明的那部分只统计、不计税。 */
    var nb = noBillIncomeOf(month);
    var nbOn = noBillOn();
    var nbBase = 0, nbTax = 0, nbPendingBase = 0;
    if (nbOn) {
      nbBase = nb.base; nbTax = nb.tax; nbPendingBase = nb.pendingBase;
      if (nbTax) { outTax = r2(outTax + nbTax); outBase = r2(outBase + nbBase); }
    }
    monthly('verify', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      // 认证模块记的是「可抵扣进项」，没认证的不能抵，只算已认证部分
      var v = Math.abs(+(r.verified != null ? r.verified : r.deductible) || 0);
      if (v > 0.005) { inTax = r2(inTax + v); inCnt++; }
    });
    var pay = r2(outTax - inTax);
    // 已缴的增值税（税务模块里手工录的），用来算「还差多少要交」
    var paid = 0;
    monthly('tax', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (taxKind(String(r.taxType || r.dim || '')) !== 'vat') return;
      if (r.paid == null) return;
      paid = r2(paid + Math.abs(+r.paid || 0));
    });
    // v68：附加税费（城建税+教育费附加+地方教育附加，合计 12%）按应交增值税计提，
    // 以前完全不算 —— 老板以为交完增值税就完了。税率可在设置里改，默认 0.12。
    var surRate = (db.settings && +db.settings.surtaxRate);
    if (!isFinite(surRate) || surRate < 0 || surRate > 1) surRate = 0.12;
    var surtax = r2(Math.max(0, pay) * surRate);
    /* v71：算出来的税 vs 记进去的税
       vatSummary 回答「这个月按票算应该交多少」，资产负债表回答「账上记了欠多少」。
       两条线各算各的，于是发票页写「应交 ¥13,000」、报表里「应交税费」是 0，
       同一件事两个数 —— 而全库原本连一个「生成增值税税单」的入口都没有。
       booked = 本月已经落成税单的增值税（含对账单导入自动拆出来的），
       unbooked = 还差多少没入账，>0 时界面上要明确提示并给一键入账。 */
    var booked = 0;
    monthly('tax', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (taxKind(String(r.taxType || r.dim || '')) !== 'vat') return;
      booked = r2(booked + (+r.amount || 0));
    });
    return {
      outTax: outTax, outBase: outBase, outCnt: outCnt, outRed: outRed,
      inTax: inTax, inBase: inBase, inCnt: inCnt, inRed: inRed, inPending: inPending,
      payable: pay, paid: r2(paid), unpaid: r2(pay - paid),
      booked: booked, unbooked: r2(Math.max(0, pay - booked)),
      surtax: surtax, surtaxRate: surRate,
      exemptBase: exemptBase, zeroBase: zeroBase, noTaxBase: noTaxBase,
      hasInvoice: (outCnt + inCnt + outRed + inRed) > 0,
      // v94：不开票收入这一块（开关关着时全 0）
      noBillOn: nbOn, noBillBase: r2(nbBase), noBillTax: r2(nbTax),
      noBillPendingBase: r2(nbPendingBase),
      noBillPending: nbOn ? nb.pending : [],
      noBillParties: nbOn ? nb.parties : [],
      // 开关关着时也要让人知道「本月有这么多不开票收入没算销项」，否则永远想不起来去开
      noBillBaseRaw: r2(nb.base), noBillTaxRaw: r2(nb.tax), noBillPendingRaw: r2(nb.pendingBase)
    };
  }

  /* v71：把「已开票未入账」的增值税落成一张税单。
     以前全库只有附加税（openGenSurtax）和所得税（openGenCit）两个生成器，
     增值税算得出来却没有任何入口把它记进账 —— 口径条写「应交 ¥13,000」，
     资产负债表「应交税费」还是 0，用户只能手工去税务模块补一张。
     重复点不会重复生成：已经入账的部分（booked）会先扣掉。 */
  function genVatTax(month) {
    month = month || DATA_END;
    var vs = vatSummary(month);
    var amt = r2(vs.unbooked || 0);
    if (amt <= 0.005) {
      return { ok: false, reason: 'nothing', amount: 0, booked: r2(vs.booked || 0), payable: r2(vs.payable || 0) };
    }
    var rec = addRecord('tax', {
      date: stmtMonthEnd(month),
      title: mLabel(month) + '应交增值税',
      dim: '增值税', taxType: '增值税',
      amount: amt, taxAmt: amt, paid: 0,
      status: '待缴纳',
      note: '销项 ' + num(vs.outTax) + ' − 进项 ' + num(vs.inTax) + ' = ' + num(vs.payable) +
        '，本次入账 ' + num(amt)
    });
    return { ok: true, id: rec && rec.id, amount: amt, booked: r2(vs.booked || 0), payable: r2(vs.payable || 0) };
  }

  /* v71：待认证进项清单（基本模式没有 verify 模块，这件事原本完全没人提）。
     两处来源合起来看：发票台账里标了「待认证」的进项票 + 认证模块里没认证完的记录。
     360 天是认证抵扣的有效期（自开票日起算），快到期要红着提醒。 */
  function certifyList(month) {
    var list = [];
    var today = new Date().toISOString().slice(0, 10);
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) !== 'in') return;
      if (invoiceVerified(r) !== 'pending') return;
      var tax = Math.abs(+r.taxAmt || 0);
      if (tax <= 0.005) return;
      list.push({
        mod: 'invoice', id: r.id, date: String(r.date || '').slice(0, 10),
        party: r.party || '', title: r.title || '', no: r.invoiceNo || '',
        amount: Math.abs(+r.amount || 0), tax: tax, daysLeft: certDaysLeft(r.date), src: '发票'
      });
    });
    monthly('verify', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      var left = (+r.deductible || 0) - (+r.verified || 0);
      if (left <= 0.005) return;
      list.push({
        mod: 'verify', id: r.id, date: String(r.certDate || r.date || '').slice(0, 10),
        party: r.party || '', title: r.title || '', no: '',
        amount: Math.abs(+r.amount || 0), tax: r2(left), daysLeft: certDaysLeft(r.date), src: '认证'
      });
    });
    list.sort(function (a, b) { return (a.daysLeft == null ? 9999 : a.daysLeft) - (b.daysLeft == null ? 9999 : b.daysLeft); });
    var pending = r2(list.reduce(function (a, x) { return a + x.tax; }, 0));
    var vs = vatSummary(month);
    // 认证之后本月最多能少交多少：不能超过本月销项税减已抵进项
    var canSave = r2(Math.min(pending, Math.max(0, vs.outTax - vs.inTax)));
    var expiring = list.filter(function (x) { return x.daysLeft != null && x.daysLeft <= 60; }).length;
    return { month: month, list: list, pending: pending, canSave: canSave, expiring: expiring, today: today };
  }
  // 认证有效期：自开票日起 360 天。返回剩余天数（过期返回负数）
  function certDaysLeft(date) {
    var d = String(date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    var exp = new Date(Date.parse(d + 'T00:00:00Z') + 360 * 864e5).toISOString().slice(0, 10);
    var today = new Date().toISOString().slice(0, 10);
    return Math.round((Date.parse(exp + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
  }
  // 把一张待认证票标成已认证（发票走字段，认证模块走 verified 金额）
  function certifyInvoice(id, on) {
    var arr = records('invoice'), r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r) return null;
    r.verified = on === false ? '待认证' : '已认证';
    if (on !== false && !r.certDate) r.certDate = new Date().toISOString().slice(0, 10);
    logAudit('update', 'invoice', r.id, '认证状态改为「' + r.verified + '」');
    save(true);
    return r;
  }

  /* v67：开票与「对账单口径收入」的对照（只对照，不回写）
     用户口径：应收 / 收入一律以对账单录入为准，有的是开票的、有的是不开票的；
     开票另做一套台账。所以这里不去「冲销」任何东西，只把两边摆在一起，
     让「这个月确认了多少收入、其中开了多少票」一眼可见，差多少也不报错。 */
  function billVsRevenue(month) {
    var st = ((db.stmt || {}).receivable || {})[month] || null;
    var byParty = {};
    var stamp = function (n) {
      var k = normParty(n) || '（未填客户）';
      byParty[k] = byParty[k] || { party: k, rev: 0, revNoBill: 0, billOut: 0, billIn: 0, cntOut: 0, hasDoc: false };
      return byParty[k];
    };
    var pno = noBillMap();
    // v70：收入一律取「收入单」的净额 —— 对账单导进来的收入单已经是拆过税的净额，
    // 手工录的也按同一口径；以前拿对账单含税额去比票面不含税额，差额恒等于税额。
    liveRows('income', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var o = stamp(r.party);
      var amt = +r.amount || 0;
      o.hasDoc = true;
      if (isNoBillDoc(r)) o.revNoBill = r2(o.revNoBill + amt);
      else o.rev = r2(o.rev + amt);
    });
    // 现金制 / 老数据没有收入单时，退回对账单台账（优先用拆好的净额）
    if (st && st.parties) st.parties.forEach(function (p) {
      var o = stamp(p.party);
      if (o.hasDoc) return;
      var net = p.net != null ? +p.net : (+p.added || 0);
      if (p.noBill) o.revNoBill = r2(o.revNoBill + net);
      else o.rev = r2(o.rev + net);
    });
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (!r.party) return;
      var o = stamp(r.party);
      // v69：红字票是负数，不能再取绝对值（否则冲销反而把票面推高）
      if (invoiceDir(r) === 'in') { o.billIn = r2(o.billIn + (+r.amount || 0)); }
      else { o.billOut = r2(o.billOut + (+r.amount || 0)); o.cntOut++; }
    });
    var rows = Object.keys(byParty).map(function (k) {
      var o = byParty[k];
      // 客户档案里标了「不开票」、单子上又没逐笔标 → 整户当不开票
      if (pno[k] && o.revNoBill <= 0.005 && Math.abs(o.rev) > 0.005) {
        o.revNoBill = o.rev; o.rev = 0;
      }
      o.noBill = o.revNoBill > 0.005 || !!pno[k];
      // v70：对账单新增按「含不开票」的确认收入合计展示，差额也跟这个合计比，
      // 否则不开票的客户在表里会显示「新增 0、已对平」，等于把它的收入藏起来了
      o.revAll = r2(o.rev + o.revNoBill);
      o.diff = r2(o.billOut - o.revAll);   // 正数＝开票比确认收入多（预开票 / 上期收入本期开票）
      return o;
    }).filter(function (o) { return Math.abs(o.rev) > 0.005 || Math.abs(o.revNoBill) > 0.005 || Math.abs(o.billOut) > 0.005; })
      .sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });

    var revAll = 0, outAll = 0, outCnt = 0, inAll = 0, revNoBillAll = 0;
    rows.forEach(function (o) { revAll = r2(revAll + o.rev); revNoBillAll = r2(revNoBillAll + o.revNoBill); outAll = r2(outAll + o.billOut); outCnt += o.cntOut; });
    var un = 0, noBillCnt = 0;
    rows.forEach(function (o) {
      if (o.revNoBill > 0.005) noBillCnt++;
      un = r2(un + Math.max(0, r2(o.rev - o.billOut)));
    });
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) === 'in') inAll = r2(inAll + (+r.amount || 0));
    });
    return {
      month: month, rows: rows, hasStmt: !!(st && st.parties && st.parties.length),
      revAll: revAll, revNoBillAll: revNoBillAll, outAll: outAll, outCnt: outCnt, inAll: inAll,
      // 差额对「含不开票的确认收入合计」，与表格里的「差额」列同一口径
      diffAll: r2(outAll - revAll - revNoBillAll),
      // v69：只统计「应开票但还没开」的部分；不开票的收入单独汇总成 noBillAmt
      uninvoiced: r2(un), noBillAmt: revNoBillAll, noBillCnt: noBillCnt,
      noBillList: noBillAll()
    };
  }

  /* v94 P1-2：待开票清单 —— 把「应开票还没开」那个数字拆成「哪家、哪一笔、哪个月、过没过开票期」。
     拆法：同一个月里按单据日期先进先出，票先冲最早的单 —— 剩下的就是还该开票的。
     合计必须等于 billVsRevenue(month).uninvoiced，不相等就是拆漏了（自检会写出来）。 */
  function uninvoicedList(month) {
    month = month || thisMonth();
    var b = billVsRevenue(month);
    var dueDays = +((db.settings && db.settings.invoiceDueDays) || 30) || 30;
    var today = new Date().toISOString().slice(0, 10);
    var out = [];
    b.rows.forEach(function (o) {
      var need = r2(o.rev - o.billOut);
      if (need <= 0.005) { return; }
      var docs = liveRows('income', month).filter(function (r) {
        if (r.status === '已作废') { return false; }
        if (isNoBillDoc(r)) { return false; }
        return (normParty(r.party) || '（未填客户）') === o.party;
      }).sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
      // 已经开掉的票，先冲最早的几单（先进先出）；剩下的单才是还该开票的
      var left = r2(o.billOut);
      docs.forEach(function (r) {
        var amt = Math.abs(+r.amount || 0);
        if (amt <= 0.005) { return; }
        // 票冲完了的月份，后面的单照样全额挂清单 —— 不能因为「已经冲够」就跳过
        var used = left > 0.005 ? Math.min(amt, left) : 0;
        left = r2(left - used);
        var remain = r2(amt - used);
        if (remain <= 0.005) { return; }
        var days = Math.floor((new Date(today) - new Date(r.date || today)) / 86400000);
        out.push({
          id: r.id, party: o.party, date: r.date, title: r.title || '',
          amount: amt, remain: remain, month: String(r.date || '').slice(0, 7),
          days: days, overdue: days > dueDays
        });
      });
      // 单据加起来不够（老数据 / 只从对账单台账算出来的）→ 补一条无单据的行，别把数丢了
      var got = 0;
      out.forEach(function (x) { if (x.party === o.party) { got = r2(got + x.remain); } });
      if (r2(need - got) > 0.005) {
        out.push({ id: '', party: o.party, date: '', title: '（这家只有对账单口径的收入、没有逐笔单据）', amount: r2(need - got), remain: r2(need - got), month: month, days: null, overdue: false });
      }
    });
    out.sort(function (x, y) {
      if (x.overdue !== y.overdue) { return x.overdue ? -1 : 1; }
      return y.remain - x.remain;
    });
    var total = 0;
    out.forEach(function (r) { total = r2(total + r.remain); });
    return {
      month: month, rows: out, total: total,
      card: b.uninvoiced, gap: r2(total - b.uninvoiced),
      matched: Math.abs(r2(total - b.uninvoiced)) <= 0.01,
      dueDays: dueDays, overdueCnt: out.filter(function (r) { return r.overdue; }).length,
      overdueAmt: r2(out.reduce(function (n, r) { return n + (r.overdue ? r.remain : 0); }, 0))
    };
  }

  /* v69：采购 × 进项票对照（应付侧的 billVsRevenue）。
     口径与应收侧一致：应付以对账单为准，进项票另做台账；这里只把两边摆在一起，不回写任何东西。
     diff = 进项票面 − 对账单采购净额：正数＝票比采购多（可能含上期采购的票），负数＝还有采购没收到票。 */
  function billVsPurchase(month) {
    var st = ((db.stmt || {}).payable || {})[month] || null;
    var byParty = {};
    var stamp = function (n) {
      var k = normParty(n) || '（未填供应商）';
      byParty[k] = byParty[k] || { party: k, pay: 0, payNoBill: 0, billIn: 0, cntIn: 0, pending: 0, hasDoc: false };
      return byParty[k];
    };
    var pno = noBillMap();
    // v70：对账单采购一律用拆好的净额；供应商标了不开票（收据/白条）就单列
    if (st && st.parties) st.parties.forEach(function (p) {
      var o = stamp(p.party);
      var net = p.net != null ? +p.net : (+p.added || 0);
      o.hasDoc = true;
      if (p.noBill) o.payNoBill = r2(o.payNoBill + net);
      else o.pay = r2(o.pay + net);
    });
    liveRows('expense', month).forEach(function (r) {
      if (r.status === '已作废' || r.src !== 'statement') return;   // 只看对账单采购，房租/工资不算采购
      var o = stamp(r.party);
      if (o.hasDoc) return;                                          // 台账已经有了，别重复累加
      o.hasDoc = true;
      var amt = +r.amount || 0;
      if (isNoBillDoc(r)) o.payNoBill = r2(o.payNoBill + amt);
      else o.pay = r2(o.pay + amt);
    });
    monthly('invoice', month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) !== 'in') return;
      var o = stamp(r.party || '（未填供应商）');
      o.billIn = r2(o.billIn + (+r.amount || 0));
      if (invoiceVerified(r) === 'pending') o.pending = r2(o.pending + Math.abs(+r.taxAmt || 0));
      o.cntIn++;
    });
    var rows = Object.keys(byParty).map(function (k) {
      var o = byParty[k];
      if (pno[k] && o.payNoBill <= 0.005 && Math.abs(o.pay) > 0.005) { o.payNoBill = o.pay; o.pay = 0; }
      o.noBill = o.payNoBill > 0.005 || !!pno[k];
      o.diff = r2(o.billIn - o.pay);   // 正数＝票比采购多；负数＝还有采购没收到票
      return o;
    }).filter(function (o) { return Math.abs(o.pay) > 0.005 || Math.abs(o.payNoBill) > 0.005 || Math.abs(o.billIn) > 0.005; })
      .sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    var payAll = 0, payNoBillAll = 0, inAll = 0, inCnt = 0, pendingAll = 0;
    rows.forEach(function (o) {
      payAll = r2(payAll + o.pay); payNoBillAll = r2(payNoBillAll + o.payNoBill);
      inAll = r2(inAll + o.billIn); inCnt += o.cntIn; pendingAll = r2(pendingAll + o.pending);
    });
    var noBill = 0;
    rows.forEach(function (o) { noBill = r2(noBill + Math.max(0, r2(o.pay - o.billIn))); });
    return {
      month: month, rows: rows, hasStmt: !!(st && st.parties && st.parties.length),
      payAll: payAll, payNoBillAll: payNoBillAll, inAll: inAll, inCnt: inCnt, pendingAll: pendingAll,
      diffAll: r2(inAll - payAll), noBill: noBill
    };
  }

  /* v71：票账差异 —— 「开了票没确认收入」「确认了收入没开票」各是多少，配对了多少。
     和 v70 的「收入 × 开票对照」分工：那张表看当月并排，这里看差额构成与配对进度。
     差额不是错误，是开票与确认收入的时间差。 */
  function ticketBookDiff(month) {
    var m = month || DATA_END;
    var bv = billVsRevenue(m);
    var paired = {}, pairCnt = 0;
    (db.records.invoice || []).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (invoiceDir(r) === 'in') return;
      if (!r.docRef) return;
      if (String(r.date || '').slice(0, 7) !== m) return;
      var k = normParty(r.party || '') || '（未填客户）';
      paired[k] = round2((paired[k] || 0) + Math.abs(+r.amount || 0));
      pairCnt++;
    });
    var rows = (bv.rows || []).map(function (x) {
      var billOut = round2(x.billOut || 0);
      var rev = round2(x.revAll != null ? x.revAll : (x.rev || 0));
      var p = paired[normParty(x.party) || '（未填客户）'] || 0;
      return {
        party: x.party, rev: rev, billOut: billOut,
        over: round2(Math.max(0, billOut - rev)),      // 已开票、还没确认收入
        under: round2(Math.max(0, rev - billOut)),     // 已确认收入、还没开票
        paired: p, net: round2(billOut - rev)
      };
    }).filter(function (x) { return Math.abs(x.rev) > 0.005 || Math.abs(x.billOut) > 0.005 || x.paired > 0.005; });
    rows.sort(function (a, b) { return Math.abs(b.net) - Math.abs(a.net); });
    var overAll = 0, underAll = 0, pairedAll = 0;
    rows.forEach(function (x) {
      overAll = round2(overAll + x.over); underAll = round2(underAll + x.under); pairedAll = round2(pairedAll + x.paired);
    });
    return {
      month: m, rows: rows, overAll: overAll, underAll: underAll, pairedAll: pairedAll,
      pairCnt: pairCnt, revAll: round2(bv.revAll || 0), outAll: round2(bv.outAll || 0),
      hasInvoice: (bv.outCnt || 0) > 0
    };
  }

  /* v68：费用记了、钱还没付 —— 一键转成应付。
     这是基本模式里最常走的一条路：月末把房租/水电/服务费按权责发生制记进费用，
     但钱下个月才付。以前这笔费用没有任何「欠着」的载体，于是：
       · 勾稽第 19 项（权益可推导性）差一笔；
       · 勾稽第 21 项（间接法）经营现金净额比净利润多这一笔；
       · 「该付名单」里也看不到它，付钱时又手工补一张应付单。
     这里按「费用金额 − 已付金额 − 已挂过的应付」算差额，差额补一张应付单（src:'expense'）。 */
  function expenseToPayable(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var rows = liveRows('expense', m);
    var made = [], skipped = [], total = 0;
    rows.forEach(function (r) {
      var amt = Math.abs(+r.amount || 0);
      if (amt <= 0.005) return;
      var paid = Math.abs(+(r.actualOut != null ? r.actualOut : 0) || 0);
      // 报销冲抵借支的那部分不产生现金流出，也不算「欠供应商」——要一起减掉
      var off = Math.abs(+r.offset || 0);
      var gap = round2(amt - paid - off);
      if (gap <= 0.005) return;
      // 已经挂过就不再挂（同一个 expense 只挂一次）
      var had = (db.records.payable || []).filter(function (p) {
        return live(p) && p.src === 'expense' && p.linkedDoc === r.id;
      })[0];
      if (had) { skipped.push({ id: r.id, title: r.title, payable: had.id }); return; }
      total = round2(total + gap);
      made.push({ exp: r, gap: gap });
    });
    if (opt.dry) {
      return { month: m, count: made.length, amount: total, list: made.map(function (x) {
        return { id: x.exp.id, title: x.exp.title, party: x.exp.party || '', amount: x.gap, date: String(x.exp.date || '') };
      }), skipped: skipped.length, dry: true };
    }
    var ids = [];
    made.forEach(function (x) {
      var e = x.exp;
      var p = addRecord('payable', {
        date: String(e.date || '').slice(0, 10) || (m + '-28'),
        title: (e.title || '费用') + ' · 未付',
        party: e.party || '待定供应商', dim: e.dim || '',
        amount: x.gap, openAmt: x.gap, status: '处理中',
        src: 'expense', linkedDoc: e.id,
        dueDate: e.dueDate || '',
        note: '由费用单「' + (e.title || '') + '」未付部分转入'
      }, { silent: true });
      if (p) ids.push(p.id);
    });
    if (ids.length) { rebuildRecvPaySeries(); save(); logAudit('create', 'payable', { ids: ids, from: 'expense' }); }
    return { month: m, count: ids.length, amount: total, ids: ids, skipped: skipped.length, dry: false };
  }

  // 费用按功能分类（准则第八十一条：营业成本 / 销售费用 / 管理费用 / 研发费用 / 财务费用）
  // 财务费用与营业外支出以前都被算进管理费用：利息支出跑进管理费用会让营业利润虚高，
  // 营业外支出跑进营业利润则让「营业利润」混入非经营损益。
  // 折旧按功能归属分摊到管理费用/营业成本（管理口径默认管理费用；母资产 budgetItem 可指定「营业成本/销售/研发」）。
  // 这是 v14 折旧引擎接入利润表的关键：否则折旧只进资产负债表累计折旧，间接法核对的 depM 无利润表对应项。
  function depreciationBreak(month) {
    var admin = 0, cost = 0, sell = 0, rd = 0;
    (db.records.asset || []).forEach(function (r) {
      if (!live(r) || r.source !== 'depreciation' || r.depMonth !== month) return;
      var a = (db.records.asset || []).filter(function (x) { return x.id === r.assetId; })[0];
      var b = String((a && a.budgetItem) || '');
      var amt = +r.dep || 0;
      if (b.indexOf('营业成本') >= 0) cost += amt;
      else if (b.indexOf('销售') >= 0) sell += amt;
      else if (b.indexOf('研发') >= 0) rd += amt;
      else admin += amt;
    });
    return { admin: r2(admin), cost: r2(cost), sell: r2(sell), rd: r2(rd) };
  }
  function expenseBreak(month) {
    var sell = 0, admin = 0, rd = 0, fin = 0, nonOpOut = 0, costIn = 0;
    // v43：不再只看「日期落在本月的单」，而是问每条费用单「本月该进多少」——
    // 常年房租/保险按月摊、押金不进损益，都靠 amortShareOf 一个口子算。
    // 一次性费用的 amortShareOf 就等于「日期在本月才算金额」，所以老数据结果一位不变。
    records('expense').forEach(function (r) {
      if (r.status === '已作废') return;
      var a = amortShareOf(r, month);
      if (a <= 0.005) return;
      var b = String(r.budgetItem || '');
      if (b.indexOf('财务') >= 0) fin += a;
      else if (b.indexOf('营业外') >= 0) nonOpOut += a;
      // v72：采购货款、卖废料的成本要进营业成本，不能挂在管理费用里 ——
      // 挂错一行，毛利就从正数变 0，利润表最上面两行全失真。
      else if (b.indexOf('营业成本') >= 0 || b.indexOf('其他业务支出') >= 0) costIn += a;
      else if (b.indexOf('销售') >= 0) sell += a;
      else if (b.indexOf('研发') >= 0) rd += a;
      else admin += a;
    });
    return { sell: r2(sell), admin: r2(admin), rd: r2(rd), fin: r2(fin), nonOpOut: r2(nonOpOut), costIn: r2(costIn) };
  }
  // 本月实际进损益的费用合计（摊销口径），给 KPI 与图表用
  function expenseMonthTotal(month) {
    var t = 0;
    records('expense').forEach(function (r) {
      if (r.status === '已作废') return;
      t = r2(t + amortShareOf(r, month));
    });
    return t;
  }

  // 收入里不属于「营业收入」的部分：投资收益（营业利润之上）、营业外收入（营业利润之下）
  // v72：另外把「其他业务收入」单独拎出来 —— 它是营业收入的一部分（准则第八十一条），
  // 但基本模式里常用来记卖废料、零星出租这类钱，利润表要在营业收入下面给一行交代。
  function incomeSplit(month) {
    var invest = 0, nonOp = 0, otherBiz = 0;
    monthly('income', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var d = String(r.dim || '');
      var a = +r.amount || 0;
      if (d === '投资收益') invest += a;
      else if (d === '营业外收入') nonOp += a;
      else if (d === '其他业务') otherBiz += a;
    });
    return { invest: r2(invest), nonOp: r2(nonOp), otherBiz: r2(otherBiz) };
  }
  // v72：营业收入 = 收入合计 − 投资收益 − 营业外收入。
  // KPI 以前直接用 total('income')，于是一笔政府补助就把「收入目标达成」顶到超额，
  // 而利润表那边的营业收入是剔过的 —— 同一页两个口径，必须统一到这里。
  function bizRev(month) {
    var sp = incomeSplit(month);
    return r2(total('income', month) - sp.invest - sp.nonOp);
  }

  /* ---------- v29：标准成本与实际对比（材料 / 人工 / 制造费用 三段差异） ----------
     口径说明（重要，写在代码里免得下次又猜）：
       1) 标准成本不是凭空算的 —— 它是「这个月的目标」，来源两处：
          ① 成本记录上手工填的 stdUnit（单位标准成本）× qty（业务量）；
          ② 没填就看预算模块里 costStd 预算的实际数（target/amount）。
          两个都没有 ⇒ standard=null，只报实际，绝不编一个标准出来。
       2) 实际成本 = 成本模块当月归集额。但它里面已经含了「折旧归集」那条（制造费用池），
          而成本模块自己不会产生折旧记录，所以这里不再叠加 depreciationBreak(month).cost，
          否则制造费用会被算两遍。折旧只通过费用侧进利润表，这个函数的用途是「成本差异分析」。
       3) 标准成本合计按与标准同口径的池子求和（只加有标准的分段），
          否则「实际 100 万里只有 60 万有标准」时直接相减会得出一个假差异。
       4) 差异符号：负数 = 实际低于标准（有利差异，省钱），正数 = 超支。
          成本池按「性质」归段，不按池名硬编码，用户改了成本池名称也不会漏。 */
  var COST_SEGMENTS = [
    { k: 'material', name: '直接材料', keywords: ['材料', '原料', '辅料', '外购', '采购'] },
    { k: 'labor', name: '直接人工', keywords: ['人工', '工资', '薪酬', '劳务'] },
    { k: 'overhead', name: '制造费用', keywords: ['制造', '折旧', '能耗', '水电', '车间', '共享', '分摊', '其他'] }
  ];
  function costSegmentOf(pool) {
    var p = String(pool || '');
    for (var i = 0; i < COST_SEGMENTS.length; i++) {
      var seg = COST_SEGMENTS[i];
      for (var j = 0; j < seg.keywords.length; j++) {
        if (p.indexOf(seg.keywords[j]) >= 0) return seg.k;
      }
    }
    return 'overhead';   // 认不出来就归制造费用，至少不会凭空消失
  }
  function costStdFromBudget(month) {
    var out = null;
    monthly('budget', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var tag = String(r.dim || '') + String(r.budgetItem || '');
      if (tag.indexOf('标准成本') < 0 && tag.indexOf('标准') < 0) return;
      var v = +r.amount || 0;
      if (!v && +r.target) v = +r.target || 0;
      if (v) out = (out || 0) + v;
    });
    return out;
  }
  /* ---------- v30：差异下钻 —— 价格差异 / 用量差异 ----------
     标准成本法的双因素分解（成本记录粒度）：
       设 ac = 实际金额（amount）、aq = 实际用量（qty）、sp = 标准单价、sq = 标准用量
       若记录上填了 sp / sq：
         价格差异 = (实际单价 − 标准单价) × 实际用量，其中实际单价 = ac / aq
         用量差异 = (实际用量 − 标准用量) × 标准单价
       若只填了 stdUnit（单位标准成本 = 单价 × 单耗 的合成值）而没有 sp/sq：
         只能算一个整体差异，标 basis:'unit'，不硬拆（拆出来是假的）
     符号沿用成本差异表：正数 = 超支（不利），负数 = 省钱（有利）。 */
  function costStdDetail(month, segKey) {
    var out = [];
    monthly('cost', month).forEach(function (r) {
      if (r.status === '已作废') return;
      if (segKey && segKey !== 'all' && costSegmentOf(r.pool || r.dim) !== segKey) return;
      var ac = r2(+r.amount || 0);
      var aq = +r.qty || 0;
      var su = +r.stdUnit || 0;
      var sp = +r.stdPrice || 0;
      var sq = +r.stdQty || 0;
      var std = null, priceVar = null, qtyVar = null, basis = 'none';
      if (sp > 0 && aq > 0) {
        // 有标准单价：价格差异一定能算；用量差异需要标准用量
        priceVar = r2((ac / aq - sp) * aq);
        if (sq > 0) { qtyVar = r2((aq - sq) * sp); std = r2(sp * sq); basis = 'price-qty'; }
        else { std = r2(sp * aq); basis = 'price'; }
      } else if (su > 0 && aq > 0) {
        std = r2(su * aq); basis = 'unit';
      }
      var varAmt = (std == null) ? null : r2(ac - std);
      // v31：这个标准值是物料标准表带出来的吗？（下钻表打标，让人知道去哪改）
      var mh = null;
      try { mh = materialFind(r.title || ''); } catch (e) { mh = null; }
      var fromMat = !!(mh && ((+mh.stdPrice > 0 && sp === +mh.stdPrice) || (+mh.stdQty > 0 && sq === +mh.stdQty)));
      out.push({
        id: r.id, date: r.date, title: r.title, party: r.party || '',
        seg: costSegmentOf(r.pool || r.dim),
        amount: ac, qty: aq, stdUnit: su > 0 ? su : null,
        stdPrice: sp > 0 ? sp : null, stdQty: sq > 0 ? sq : null,
        actualPrice: aq > 0 ? r2(ac / aq) : null,
        std: std, variance: varAmt, fromMaterial: fromMat, materialName: fromMat ? mh.name : '',
        priceVar: priceVar, qtyVar: qtyVar, basis: basis
      });
    });
    out.sort(function (a, b) { return Math.abs((b.variance == null ? 0 : b.variance)) - Math.abs((a.variance == null ? 0 : a.variance)); });
    var tot = { amount: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0, noStd: 0 };
    out.forEach(function (x) {
      tot.amount += x.amount;
      if (x.std != null) { tot.std += x.std; tot.variance += (x.variance || 0); }
      else tot.noStd++;
      if (x.priceVar != null) tot.priceVar += x.priceVar;
      if (x.qtyVar != null) tot.qtyVar += x.qtyVar;
    });
    return {
      month: month, seg: segKey || 'all', rows: out,
      amount: r2(tot.amount), standard: r2(tot.std), variance: r2(tot.variance),
      priceVar: r2(tot.priceVar), qtyVar: r2(tot.qtyVar), noStd: tot.noStd,
      count: out.length
    };
  }

  // 区间下钻：逐月合并（标准缺月不影响其它月）
  function costStdDetailRange(from, to, segKey) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var rows = [], tot = { amount: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0, noStd: 0 };
    MONTHS.forEach(function (m) {
      if (m < lo || m > hi) return;
      var d = costStdDetail(m, segKey);
      rows = rows.concat(d.rows);
      tot.amount += d.amount; tot.std += d.standard; tot.variance += d.variance;
      tot.priceVar += d.priceVar; tot.qtyVar += d.qtyVar; tot.noStd += d.noStd;
    });
    rows.sort(function (a, b) { return Math.abs(b.variance == null ? 0 : b.variance) - Math.abs(a.variance == null ? 0 : a.variance); });
    return {
      from: lo, to: hi, seg: segKey || 'all', rows: rows, count: rows.length,
      amount: r2(tot.amount), standard: r2(tot.std), variance: r2(tot.variance),
      priceVar: r2(tot.priceVar), qtyVar: r2(tot.qtyVar), noStd: tot.noStd
    };
  }

  // 单月：三段标准 vs 实际，返回 {rows, actual, standard, variance, coverage, qty, sources}
  function costStdCompare(month) {
    var acc = { material: { a: 0, s: 0 }, labor: { a: 0, s: 0 }, overhead: { a: 0, s: 0 } };
    var qty = 0, stdQty = 0, hasUnitStd = false, recStdTotal = 0;
    monthly('cost', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var seg = costSegmentOf(r.pool || r.dim);
      var a = +r.amount || 0;
      var q = +r.qty || 0;
      acc[seg].a += a;
      if (q) { qty += q; stdQty += q; }
      var su = +r.stdUnit || 0;
      var spc = +r.stdPrice || 0, sqc = +r.stdQty || 0;
      if (spc > 0 && sqc > 0) {                     // v32：整条标准 = 标准单价 × 标准用量（物料标准表带出的就是这两个）
        acc[seg].s += spc * sqc; hasUnitStd = true; recStdTotal += spc * sqc;
      } else if (su > 0 && q > 0) {
        acc[seg].s += su * q; hasUnitStd = true; recStdTotal += su * q;
      }
    });
    // 记录上没填单位标准成本 → 退到预算里的标准成本总额
    var budgetStd = costStdFromBudget(month);
    var stdSum = 0;
    COST_SEGMENTS.forEach(function (sg) { stdSum += acc[sg.k].s; });
    var standardSource = 'none';
    if (stdSum > 0) standardSource = 'unit';
    else if (budgetStd != null && budgetStd > 0) { stdSum = budgetStd; standardSource = 'budget'; }
    var actualSum = 0;
    var rows = COST_SEGMENTS.map(function (sg) {
      var a = r2(acc[sg.k].a);
      var hasStd = acc[sg.k].s > 0 || (standardSource === 'budget' && a > 0);
      var std = acc[sg.k].s > 0 ? r2(acc[sg.k].s) : null;   // null = 本段没有标准（不编 0 出来）
      actualSum += a;
      return { k: sg.k, name: sg.name, actual: a, stdInline: r2(acc[sg.k].s), std: std };
    });
    // 预算口径的标准只有一个总额，按各段实际占比拆回去（并注明是拆的）
    if (standardSource === 'budget' && actualSum > 0) {
      rows.forEach(function (rw) {
        rw.std = r2(stdSum * (rw.actual / actualSum));
        rw.synth = true;
      });
    }
    var variance = r2(actualSum - stdSum);
    return {
      month: month, rows: rows, actual: r2(actualSum),
      standard: standardSource === 'none' ? null : r2(stdSum),
      variance: standardSource === 'none' ? null : variance,
      rate: (standardSource !== 'none' && stdSum) ? Math.round(variance / stdSum * 1000) / 10 : null,
      qty: qty, stdSource: standardSource, hasUnitStd: hasUnitStd,
      budgetStd: budgetStd == null ? null : r2(budgetStd), recStdTotal: r2(recStdTotal)
    };
  }
  // 区间（月/季/年）：逐月累加，标准缺月不影响其它月
  function costStdCompareRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var accBy = { material: { a: 0, s: 0 }, labor: { a: 0, s: 0 }, overhead: { a: 0, s: 0 } };
    var actual = 0, standard = 0, anyStd = false, qty = 0, months = 0;
    MONTHS.forEach(function (m) {
      if (m < lo || m > hi) return;
      var c = costStdCompare(m);
      months++;
      actual += c.actual; qty += c.qty;
      c.rows.forEach(function (rw) {
        accBy[rw.k].a += rw.actual;
        if (rw.std != null) { accBy[rw.k].s += rw.std; }
      });
      if (c.standard != null) { standard += c.standard; anyStd = true; }
    });
    var rows = COST_SEGMENTS.map(function (sg) {
      var a = r2(accBy[sg.k].a), st = r2(accBy[sg.k].s);
      return { k: sg.k, name: sg.name, actual: a, std: anyStd ? st : null, stdInline: st };
    });
    return {
      from: lo, to: hi, months: months, rows: rows, actual: r2(actual), qty: qty,
      standard: anyStd ? r2(standard) : null,
      variance: anyStd ? r2(actual - standard) : null,
      rate: (anyStd && standard) ? Math.round((actual - standard) / standard * 1000) / 10 : null
    };
  }

  /* ---------- v32：成本按物料汇总 ----------
     把成本记录按「物料」归组，一眼看出哪种料超支最多、是买贵了还是用多了。
     归组键：事项名里能匹配到「物料标准表」里的物料名就用它（长名优先，同 materialFind），
     匹配不到就并入「（未匹配物料）」一组，绝不丢数。
     单条的算法与 costStdDetail 完全一致（有标准单价/用量就拆价格与用量，只有单位标准成本就整体比）。 */
  function _cmSegRows(recs) {
    var out = [];
    (recs || []).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var ac = r2(+r.amount || 0);
      var aq = +r.qty || 0;
      var su = +r.stdUnit || 0, sp = +r.stdPrice || 0, sq = +r.stdQty || 0;
      var std = null, priceVar = null, qtyVar = null, basis = 'none';
      if (sp > 0 && aq > 0) {
        priceVar = r2((ac / aq - sp) * aq);
        if (sq > 0) { qtyVar = r2((aq - sq) * sp); std = r2(sp * sq); basis = 'price-qty'; }
        else { std = r2(sp * aq); basis = 'price'; }
      } else if (su > 0 && aq > 0) {
        std = r2(su * aq); basis = 'unit';
      }
      out.push({ rec: r, amount: ac, qty: aq, std: std, priceVar: priceVar, qtyVar: qtyVar,
        variance: (std == null ? null : r2(ac - std)), basis: basis });
    });
    return out;
  }
  function costByMaterial(month) {
    return _costByMaterialOf(function () { return monthly('cost', month); }, month);
  }
  function costByMaterialRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    return _costByMaterialOf(function () {
      var all = [];
      MONTHS.forEach(function (m) { if (m >= lo && m <= hi) all = all.concat(monthly('cost', m)); });
      return all;
    }, lo === hi ? lo : (lo + ' 至 ' + hi));
  }
  function _costByMaterialOf(getRecs, label) {
    var rows = _cmSegRows(getRecs());
    var map = {}, order = [];
    rows.forEach(function (x) {
      var hit = null;
      try { hit = materialFind(x.rec.title || x.rec.material || ''); } catch (e) { hit = null; }
      // 匹配不到物料名的，按成本池（材料/人工/制造费用…）单独成组，不把不同计量的数加在一起
      var name = hit ? String(hit.name) : ('其他 · ' + String(x.rec.pool || x.rec.dim || '成本'));
      if (!(name in map)) {
        map[name] = { name: name, unit: hit ? String(hit.unit || '') : '', matched: !!hit,
          amount: 0, qty: 0, stdQty: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0,
          hasStd: false, canSplit: false, count: 0, basis: 'none', ids: [] };
        order.push(name);
      }
      var g = map[name];
      g.amount += x.amount; g.qty += x.qty; g.count++; g.ids.push(x.rec.id);
      if (x.std != null) { g.std += x.std; g.variance += (x.variance || 0); g.hasStd = true; }
      if (+x.rec.stdQty > 0) g.stdQty += +x.rec.stdQty;
      if (x.priceVar != null) g.priceVar += x.priceVar;
      if (x.qtyVar != null) g.qtyVar += x.qtyVar;
      if (x.basis === 'price-qty') g.canSplit = true;
    });
    var groups = order.map(function (nm) {
      var g = map[nm];
      var unsplit = g.hasStd ? r2(g.variance - (g.canSplit ? g.priceVar + g.qtyVar : 0)) : null;
      return {
        name: g.name, unit: g.unit, matched: g.matched, count: g.count,
        amount: r2(g.amount), qty: Math.round(g.qty * 100) / 100,
        stdQty: Math.round(g.stdQty * 100) / 100,
        standard: g.hasStd ? r2(g.std) : null,
        variance: g.hasStd ? r2(g.variance) : null,
        priceVar: g.canSplit ? r2(g.priceVar) : null,
        qtyVar: g.canSplit ? r2(g.qtyVar) : null,
        unsplit: unsplit, ids: g.ids,
        basis: g.canSplit ? 'price-qty' : (g.hasStd ? 'unit' : 'none')
      };
    });
    groups.sort(function (a, b) { return Math.abs(b.variance == null ? 0 : b.variance) - Math.abs(a.variance == null ? 0 : a.variance); });
    var tot = { amount: 0, standard: 0, variance: 0, matched: 0, unmatched: 0 };
    groups.forEach(function (g) {
      tot.amount += g.amount;
      if (g.standard != null) { tot.standard += g.standard; tot.variance += (g.variance || 0); }
      if (g.matched) tot.matched++; else tot.unmatched++;
    });
    return {
      label: label, groups: groups, count: groups.length,
      amount: r2(tot.amount),
      standard: groups.some(function (g) { return g.standard != null; }) ? r2(tot.standard) : null,
      variance: groups.some(function (g) { return g.variance != null; }) ? r2(tot.variance) : null,
      matched: tot.matched, unmatched: tot.unmatched
    };
  }

  /* ---------- v33：成本按部门（承担主体）汇总 ----------
     模块副标题一直写着「部门承接结构分析」，但结构卡按的是成本池（材料/人工/制造费用），
     看不出「哪个部门吃掉了多少成本」。这里按 party（生产中心/运营中心/职能中心…）归集，
     并带上标准成本与差异，顺带算出各部门占比。 */
  function costByParty(month) {
    return _costByPartyOf(function () { return monthly('cost', month); }, month);
  }
  function costByPartyRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    return _costByPartyOf(function () {
      var all = [];
      MONTHS.forEach(function (m) { if (m >= lo && m <= hi) all = all.concat(monthly('cost', m)); });
      return all;
    }, lo === hi ? lo : (lo + ' 至 ' + hi));
  }
  function _costByPartyOf(getRecs, label) {
    var rows = _cmSegRows(getRecs());
    var map = {}, order = [];
    rows.forEach(function (x) {
      var name = String(x.rec.party || x.rec.dim || '未指定部门');
      if (!(name in map)) {
        map[name] = { name: name, amount: 0, qty: 0, std: 0, variance: 0, priceVar: 0, qtyVar: 0,
          hasStd: false, canSplit: false, count: 0, pools: {}, ids: [] };
        order.push(name);
      }
      var g = map[name];
      g.amount += x.amount; g.qty += x.qty; g.count++; g.ids.push(x.rec.id);
      var pool = String(x.rec.pool || x.rec.dim || '其他');
      g.pools[pool] = r2((g.pools[pool] || 0) + x.amount);
      if (x.std != null) { g.std += x.std; g.variance += (x.variance || 0); g.hasStd = true; }
      if (x.priceVar != null) g.priceVar += x.priceVar;
      if (x.qtyVar != null) g.qtyVar += x.qtyVar;
      if (x.basis === 'price-qty') g.canSplit = true;
    });
    var total = r2(sum(order, function (nm) { return map[nm].amount; }));
    var parts = order.map(function (nm) {
      var g = map[nm];
      return {
        name: g.name, count: g.count,
        amount: r2(g.amount), qty: Math.round(g.qty * 100) / 100,
        share: total > 0 ? g.amount / total : 0,
        standard: g.hasStd ? r2(g.std) : null,
        variance: g.hasStd ? r2(g.variance) : null,
        priceVar: g.canSplit ? r2(g.priceVar) : null,
        qtyVar: g.canSplit ? r2(g.qtyVar) : null,
        pools: g.pools, ids: g.ids
      };
    }).sort(function (a, b) { return b.amount - a.amount; });
    return {
      label: label, parties: parts, count: parts.length, amount: total,
      hasStd: parts.some(function (p) { return p.standard != null; }),
      variance: parts.some(function (p) { return p.variance != null; })
        ? r2(sum(parts, function (p) { return p.variance || 0; })) : null
    };
  }

  /* ---------- v31：物料标准表 ----------
     标准单价 / 标准用量本来要一条条成本记录手填，几十种物料时会很累。
     这里维护一张「物料 → 标准单价 / 标准用量 / 单位」的表，录成本时按事项里的物料名自动带出。
     匹配规则：事项名称里包含物料名（长名优先），避免「钢板」抢在「镀锌钢板」前面。 */
  function materials() {
    return Array.isArray(db.materials) ? db.materials : (db.materials = []);
  }
  function materialList() {
    return materials().map(function (m) {
      return { id: m.id, name: m.name || '', unit: m.unit || '', stdPrice: +m.stdPrice || 0, stdQty: +m.stdQty || 0,
        taxRate: m.taxRate == null ? '' : String(m.taxRate) };
    });
  }
  function materialAdd(row) {
    row = row || {};
    var name = String(row.name || '').trim();
    if (!name) return { error: '物料名称不能为空' };
    var list = materials();
    var dup = list.filter(function (m) { return String(m.name || '').trim() === name; })[0];
    var rec = {
      id: dup ? dup.id : ('m' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)),
      name: name,
      unit: String(row.unit || '').trim(),
      stdPrice: +row.stdPrice || 0,
      stdQty: +row.stdQty || 0,
      taxRate: String(row.taxRate == null ? '' : row.taxRate).trim(),
      updatedAt: new Date().toISOString()
    };
    if (dup) { Object.assign(dup, rec); }
    else list.push(rec);
    save();
    return { ok: true, item: rec, replaced: !!dup };
  }
  // v71：物料/服务税率 —— 开票明细行选物料时自动带出税率（13% 的货、6% 的服务不用每次手选）
  function materialRate(name) {
    var t = String(name || '').trim();
    if (!t) return '';
    var hit = null;
    materials().forEach(function (m) {
      if (!m || !String(m.name || '').trim()) return;
      if (String(m.name).trim() === t) hit = m;
    });
    if (!hit) {
      materials().forEach(function (m) {
        if (hit || !m || !String(m.name || '').trim()) return;
        if (t.indexOf(String(m.name).trim()) >= 0) hit = m;
      });
    }
    return hit && hit.taxRate ? String(hit.taxRate) : '';
  }
  function materialDel(id) {
    var list = materials();
    var before = list.length;
    db.materials = list.filter(function (m) { return m.id !== id; });
    if (db.materials.length === before) return { error: '没找到这条物料' };
    save();
    return { ok: true };
  }
  function materialFind(text) {
    var t = String(text || '').trim();
    if (!t) return null;
    var list = materials().filter(function (m) { return String(m.name || '').trim() && (+m.stdPrice || +m.stdQty); });
    if (!list.length) return null;
    // 长名优先，避免短物料名命中长物料名的一部分
    list.sort(function (a, b) { return String(b.name).length - String(a.name).length; });
    for (var i = 0; i < list.length; i++) {
      var nm = String(list[i].name).trim();
      if (t.indexOf(nm) >= 0) return list[i];
    }
    return null;
  }
  /* 按物料名给一条成本记录补标准字段：只在用户没自己填时才补，
     返回补了哪些键（供 UI 提示「已按物料标准表带出」）。 */
  function applyMaterialStd(rec) {
    if (!rec || typeof rec !== 'object') return [];
    var hit = materialFind(rec.title || rec.material || '');
    if (!hit) return [];
    var filled = [];
    if (+hit.stdPrice > 0 && !(+rec.stdPrice > 0)) { rec.stdPrice = +hit.stdPrice; filled.push('stdPrice'); }
    if (+hit.stdQty > 0 && !(+rec.stdQty > 0)) { rec.stdQty = +hit.stdQty; filled.push('stdQty'); }
    if (hit.unit && !rec.materialUnit) rec.materialUnit = hit.unit;
    return filled;
  }
  /* 成本记录里哪些条目的标准值来自物料表（下钻表上打标 + 汇总覆盖率） */
  function materialStdCoverage(month) {
    var total = 0, fromMat = 0, missing = [];
    monthly('cost', month).forEach(function (r) {
      if (r.status === '已作废') return;
      total++;
      var hit = materialFind(r.title || r.material || '');
      if (!hit) { if (!(+r.stdPrice > 0) && !(+r.stdQty > 0)) missing.push(r.title || r.id); return; }
      if ((+hit.stdPrice > 0 && (+r.stdPrice || 0) === +hit.stdPrice) ||
          (+hit.stdQty > 0 && (+r.stdQty || 0) === +hit.stdQty)) fromMat++;
    });
    return { total: total, fromMaterial: fromMat, missing: missing, materials: materials().length };
  }
  /* 批量导入物料标准表：一行一个物料（物料名 / 标准单价 / 标准用量 / 单位） */
  function importMaterials(rows, opt) {
    opt = opt || {};
    var res = { added: 0, replaced: 0, skipped: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    function findCol(names) {
      for (var i = 0; i < names.length; i++) for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
      for (var q = 0; q < names.length; q++) for (var h = 0; h < head.length; h++) {
        if (head[h] && (head[h].indexOf(names[q]) >= 0 || names[q].indexOf(head[h]) >= 0)) return h;
      }
      return -1;
    }
    var cName = findCol(['物料名称', '物料', '品名', '材料名称', '名称', '物料名']);
    var cPrice = findCol(['标准单价', '单价', '标准价格']);
    var cQty = findCol(['标准用量', '用量', '标准耗量', '单耗']);
    var cUnit = findCol(['单位', '计量单位']);
    if (cName < 0) return { added: 0, replaced: 0, skipped: 0, errors: ['表头里找不到「物料名称」列'] };
    for (var i = 1; i < rows.length; i++) {
      var row = rows[i] || [];
      var name = String(row[cName] == null ? '' : row[cName]).trim();
      if (!name) { res.skipped++; continue; }
      var pr = cPrice >= 0 ? parseFloat(String(row[cPrice] == null ? '' : row[cPrice]).replace(/[¥,，\s]/g, '')) : 0;
      var qt = cQty >= 0 ? parseFloat(String(row[cQty] == null ? '' : row[cQty]).replace(/[,，\s]/g, '')) : 0;
      var r = materialAdd({ name: name, unit: cUnit >= 0 ? row[cUnit] : '', stdPrice: isNaN(pr) ? 0 : pr, stdQty: isNaN(qt) ? 0 : qt });
      if (r.error) { res.errors.push('第 ' + (i + 1) + ' 行：' + r.error); continue; }
      if (r.replaced) res.replaced++; else res.added++;
    }
    logAudit('import', 'material', { label: '导入物料标准表 ' + (res.added + res.replaced) + ' 条' });
    save(true);
    return res;
  }

  // 单月各科目金额（不含排版），供单月表与区间累计共用
  function monthFigures(month) {
    // v77 P0-3：按 (month, dataRev, taxRate, modulesOff) memo。
    // 一次 monthFigures 连调 incomeSplit/total/depreciationBreak/taxSplit/expenseBreak/
    // disposalSplit/writeOffSplit 八个函数各扫一遍表；onePager 又调 3 次、区间利润表逐月累加。
    // dataRev 由 dropIndex() 递增；taxRate/app.js:7089 与 modulesOff 直接改设置不推进 dataRev，
    // 所以键里必须带上这两项（照 reconcileCached 的先例），否则改税率后利润表停在旧数。
    var _mfEnv = dataRev + '|' + ((db.reports && db.reports.taxRate) || 0.25) + '|' + ((db.settings && db.settings.modulesOff || []).length);
    var _mfC = monthFigures._cache || (monthFigures._cache = { env: '', m: {} });
    if (_mfC.env !== _mfEnv) { _mfC.env = _mfEnv; _mfC.m = {}; }
    if (_mfC.m[month]) return _mfC.m[month];
    var inc = incomeSplit(month);
    var rev = r2(total('income', month) - inc.invest - inc.nonOp);
    var dbk = depreciationBreak(month);
    var cost = r2(total('cost', month) + dbk.cost);
    var payroll = total('payroll', month);
    var tx = taxSplit(month);
    var eb = expenseBreak(month);
    // 折旧按功能并入三项费用 + 营业成本。保留 expenseBreak 原义（仅 expense 模块），
    // 利润表口径 = expenseBreak + depreciationBreak，两边分别可追溯。
    eb.sell = r2(eb.sell + dbk.sell);
    eb.admin = r2(eb.admin + dbk.admin);
    eb.rd = r2(eb.rd + dbk.rd);
    var taxSurcharge = tx.sur;          // 只含附加税费 / 印花税等，不含增值税与所得税
    var incomeTax = tx.cit;             // 直接取税务模块「企业所得税计提」，不再按 25% 估算
    // v72：费用单里标了「费用归属 = 营业成本 / 其他业务支出」的，并进营业成本
    var costAll = r2(cost + eb.costIn);
    var periodExpense = r2(eb.sell + eb.admin + eb.rd + eb.fin);   // 期间费用合计（含财务费用）
    var grossProfit = r2(rev - costAll);
    // 营业利润 = 毛利 − 期间费用 − 职工薪酬 − 税金及附加 + 投资收益
    var opProfit = r2(grossProfit - periodExpense - payroll - taxSurcharge + inc.invest);
    // 利润总额 = 营业利润 + 营业外收入 − 营业外支出
    // v16：资产处置损益并进营业外收支。注意不能塞进 incomeSplit —— 那里被 rev 用「收入合计 − 投资收益 − 营业外收入」
    // 反推营业收入，塞进去会把处置利得当成负的营业收入。
    var dsp = disposalSplit(month);
    // v43：核销的坏账进营业外支出（应付豁免进营业外收入）—— 见 writeOff 注释里的准则依据。
    // 不进这一行的话，核销会让资产负债表上的应收减少、而权益不动，平衡差额里就多一个说不清的尾巴。
    var wo = writeOffSplit(month);
    // v79：差额核销（抹零/取整/现金折扣）也在这里落损益 ——
    // 少收的进营业外支出、多收的进营业外收入；policy='hold' 的单只挂账不上损益。
    var df = diffSplit(month);
    var nonOpIn = r2(inc.nonOp + dsp.gain + wo.gain + df.income);
    var nonOpOut = r2(eb.nonOpOut + dsp.loss + wo.loss + df.expense);
    var profitTotal = r2(opProfit + nonOpIn - nonOpOut);
    var netProfit = r2(profitTotal - incomeTax);
    var rate = (db.reports && db.reports.taxRate) || 0.25;
    var _mfOut = {
      rev: rev, cost: costAll, expense: periodExpense, payroll: r2(payroll),
      otherBiz: inc.otherBiz,
      taxSurcharge: r2(taxSurcharge), rate: rate,
      sell: eb.sell, admin: eb.admin, rd: eb.rd, fin: eb.fin,
      investIncome: inc.invest, nonOpIn: nonOpIn, nonOpOut: nonOpOut,
      diffExpense: df.expense, diffIncome: df.income, diffHold: df.hold,
      vat: tx.vat, iit: tx.iit, taxOther: tx.other,
      grossProfit: grossProfit, opProfit: opProfit, profitTotal: profitTotal,
      incomeTax: r2(incomeTax), netProfit: netProfit
    };
    _mfC.m[month] = _mfOut;
    return _mfOut;
  }

  /* 利润表行（按《小企业会计准则》第八十一条的功能分类列报）
     以前只到「营业毛利 / 营业利润 / 利润总额 / 净利润」四行，缺财务费用、
     投资收益、营业外收支，且营业外收入/支出被硬编码成 0 —— 准则要求的行次
     列不全，会计拿去对外报是过不了关的。现在按第八十一条补全：
       一、营业收入 − 营业成本 − 税金及附加 − 销售/管理/研发/财务费用 + 投资收益 = 营业利润
       二、营业利润 + 营业外收入 − 营业外支出 = 利润总额
       三、利润总额 − 所得税费用 = 净利润
     「营业毛利」与「职工薪酬」保留为辅助行（aux），不参与准则行次编号：
     本项目职工薪酬单独成模块、没有分摊进成本费用，单列是为了不让人误以为重复计算。 */
  function statementRows(f) {
    var rows = [
      { label: '一、营业收入', value: f.rev, level: 0, strong: true }
    ];
    // v72：其他业务收入是营业收入的一部分，但用户常用来记卖废料、零星出租，
    // 不单列一行就看不出「这个月收入里有 30 万不是主营」。有数才显示，没数不占行。
    if ((+f.otherBiz || 0) > 0.005) {
      rows.push({ label: '其中：其他业务收入', value: f.otherBiz, level: 1, aux: true });
    }
    rows.push(
      { label: '减：营业成本', value: f.cost, level: 1 },
      { label: '营业毛利（辅助）', value: f.grossProfit, level: 0, aux: true },
      { label: '减：税金及附加', value: f.taxSurcharge, level: 1 },
      { label: '减：销售费用', value: f.sell, level: 1 },
      { label: '减：管理费用', value: f.admin, level: 1 },
      { label: '减：研发费用', value: f.rd, level: 1 },
      { label: '减：财务费用', value: f.fin, level: 1 },
      { label: '加：投资收益', value: f.investIncome, level: 1 },
      { label: '职工薪酬（辅助，已含于成本费用）', value: f.payroll, level: 1, aux: true },
      { label: '二、营业利润', value: f.opProfit, level: 0, strong: true },
      { label: '加：营业外收入', value: f.nonOpIn, level: 1 },
      { label: '减：营业外支出', value: f.nonOpOut, level: 1 },
      { label: '三、利润总额', value: f.profitTotal, level: 0, strong: true },
      { label: '减：所得税费用', value: f.incomeTax, level: 1 },
      { label: '四、净利润', value: f.netProfit, level: 0, strong: true, total: true }
    );
    return rows;
  }

  /* ---------------- v64：股东版月报一页纸 ----------------
     股东只问三件事：赚了多少、账上还有多少钱、外面还欠我多少（以及欠多久）。
     一页纸就放这四个数 + 利润表摘要 + 账龄 + 欠款前五 + 一句话结论，别的都不放。
     口径固定权责发生制：收入按开票/对账确认，不看钱收没收到。 */
  function shareholderSheet(month) {
    month = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var f = monthFigures(month);
    var prevM = mPrevRaw(month);
    var pf = monthFigures(prevM);
    var cash = round2(balanceOf('fund', month));
    var cashPrev = round2(balanceOf('fund', prevM));
    var arB = agingBuckets('receivable', month);
    var arOverdue = 0;
    arB.items.forEach(function (b, i) { if (i > 0) arOverdue = round2(arOverdue + b.amount); });
    var apRows = openBook('payable', month).map(function (r) {
      return { party: arApName('payable', r), open: round2(r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)) };
    }).filter(function (x) { return x.open > 0.005; }).sort(function (a, b) { return b.open - a.open; });
    var apTotal = 0;
    apRows.forEach(function (x) { apTotal = round2(apTotal + x.open); });
    // 本月收入前五家（只统计真营业收入，不含投资收益与营业外）
    var cust = {};
    (db.records.income || []).forEach(function (r) {
      if (r.status === '已作废') return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      if (r.invest || r.nonOp) return;
      var nm = normParty(String(r.party || r.customer || '').trim()) || '未写客户';
      cust[nm] = round2((cust[nm] || 0) + (+r.amount || 0));
    });
    var topCust = Object.keys(cust).map(function (k) { return { party: k, amount: cust[k] }; })
      .sort(function (a, b) { return b.amount - a.amount; }).slice(0, 5);
    var dRev = round2(f.rev - pf.rev);
    var dNet = round2(f.netProfit - pf.netProfit);
    var lines = [];
    lines.push({
      tone: f.netProfit >= 0 ? 'ok' : 'bad',
      text: f.netProfit >= 0
        ? '本月赚钱：收入 ' + moneyShort(f.rev) + '，净利 ' + moneyShort(f.netProfit) + '（' + pctShort(f.rev ? f.netProfit / f.rev : 0) + ' 净利率）。'
        : '本月亏钱：收入 ' + moneyShort(f.rev) + '，净亏 ' + moneyShort(-f.netProfit) + '。'
    });
    if (Math.abs(dRev) > 0.005) {
      lines.push({
        tone: dRev >= 0 ? 'ok' : 'warn',
        text: '收入比上月' + (dRev >= 0 ? '多 ' : '少 ') + moneyShort(Math.abs(dRev)) +
          (pf.rev ? '（' + (dRev >= 0 ? '+' : '−') + pctShort(Math.abs(dRev / pf.rev)) + '）' : '') + '。'
      });
    }
    lines.push({
      tone: cash - cashPrev >= 0 ? 'ok' : 'warn',
      text: '账上还有 ' + moneyShort(cash) + '现金，比上月末' + (cash - cashPrev >= 0 ? '多 ' : '少 ') + moneyShort(Math.abs(cash - cashPrev)) + '。'
    });
    if (arB.total > 0.005) {
      lines.push({
        tone: arOverdue / (arB.total || 1) > 0.3 ? 'bad' : 'warn',
        text: '外面还欠 ' + moneyShort(arB.total) + '，其中已逾期 ' + moneyShort(arOverdue) +
          '（占 ' + pctShort(arOverdue / (arB.total || 1)) + '），最长一笔已逾期 ' + arMaxOverdueDays(month) + ' 天。'
      });
    }
    if (apTotal > 0.005) {
      lines.push({ tone: 'warn', text: '我们还欠供应商 ' + moneyShort(apTotal) + '（' + apRows.length + ' 家）。' });
    }
    return {
      month: month, label: mLabel(month), basis: 'accrual',
      rev: f.rev, cost: f.cost, gross: f.grossProfit, expense: f.expense,
      payroll: f.payroll, opProfit: f.opProfit, netProfit: f.netProfit, incomeTax: f.incomeTax,
      cash: cash, cashPrev: cashPrev, cashDelta: round2(cash - cashPrev),
      arTotal: arB.total, arOverdue: arOverdue, arBuckets: arB.items,
      apTotal: apTotal, apTop: apRows.slice(0, 5), apCount: apRows.length,
      topCust: topCust || [], lines: lines,
      prevMonth: prevM
    };
  }
  function arMaxOverdueDays(month) {
    var max = 0;
    openBook('receivable', month).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var d = overdueInfo(r, month).overdue || 0;
      if (d > max) max = d;
    });
    return max;
  }
  /* ---------------- v90：股东版三条前瞻（12.10.md ①） ----------------
     股东版原来只有「已经发生的数」，没有「接下来会怎样」。补三条一眼能懂的话：
     ① 现金安全垫：账上的钱 ÷ 近 3 个月平均现金支出 = 还能撑几个月
     ② 收入集中度：前三大客户占本年累计收入的比重（>60% 就是「客户太集中」）
     ③ 逾期结构：逾期 60 天以上占逾期总额多少（36 天回款 ≈ 应收周转 21-36 天） */
  function shareholderExtras(month) {
    month = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var lines = [];
    /* ① 现金安全垫 —— 只算实际付出去的钱，内部转账不算支出 */
    var cash = round2(balanceOf('fund', month));
    var outSum = 0, outMonths = 0;
    for (var i = 0; i < 3; i++) {
      var mm = mShift(month, -i);
      if (!mm) continue;
      var s3 = round2(monthly('fund', mm).filter(function (f) {
        if (String(f.status || '') === '已作废') return false;
        if (f.src === 'transfer' || f.source === 'transfer') return false;
        return flowDirOf(f) === 'out';
      }).reduce(function (a, f) { return a + Math.abs(+f.amount || 0); }, 0));
      if (s3 > 0.005) outMonths++;
      outSum = round2(outSum + s3);
    }
    var avgOut = outMonths ? round2(outSum / 3) : 0;
    var runway = avgOut > 0.005 ? Math.round(cash / avgOut * 10) / 10 : null;
    var rLevel = runway == null ? 'muted' : (runway < 2 ? 'bad' : (runway < 3 ? 'warn' : 'ok'));
    lines.push({
      key: 'runway', level: rLevel, go: 'fund', title: '现金还能撑几个月',
      text: runway == null
        ? '近 3 个月没有现金支出，算不出还能撑几个月'
        : '账上的钱够撑 ' + runway + ' 个月（近 3 个月月均支出 ' + moneyShort(avgOut) + '）'
          + (rLevel === 'bad' ? ' —— 不到 2 个月，该收的钱要抓紧收' : '')
    });
    /* ② 收入集中度 —— 前三大客户占本年累计收入（不含投资收益/营业外） */
    var fy = month.slice(0, 4);
    var byCust = {}, revAll = 0;
    (db.records.income || []).forEach(function (r) {
      if (!live(r)) return;
      if (r.invest || r.nonOp) return;
      var d = String(r.date || '').slice(0, 7);
      if (!d || d.slice(0, 4) !== fy || d > month) return;
      var p = normParty(String(r.customer || r.party || '')) || '(未填客户)';
      var v = round2(+r.amount || 0);
      if (v <= 0.005) return;
      byCust[p] = round2((byCust[p] || 0) + v);
      revAll = round2(revAll + v);
    });
    var cList = Object.keys(byCust).map(function (k) { return { party: k, v: byCust[k] }; })
      .sort(function (a, b) { return b.v - a.v; });
    var top3 = round2(cList.slice(0, 3).reduce(function (a, x) { return a + x.v; }, 0));
    var cShare = revAll > 0.005 ? top3 / revAll : 0;
    var cLevel = revAll <= 0.005 ? 'muted' : (cShare > 0.75 ? 'bad' : (cShare > 0.6 ? 'warn' : 'ok'));
    lines.push({
      key: 'concentration', level: cLevel, go: 'receivable', title: '客户集中度',
      text: revAll <= 0.005
        ? fy + ' 年还没有收入，算不出客户集中度'
        : '前三大客户占今年收入 ' + pctShort(cShare) + '（' + cList.slice(0, 3).map(function (x) { return x.party; }).join('、') + '）'
          + (cLevel === 'bad' ? ' —— 过分依赖，跑掉一家就伤筋动骨' : '')
    });
    /* ③ 逾期结构 —— 逾期 30/60/90 天以上 */
    var arB = agingBuckets('receivable', month);
    var d30 = round2(arB.items[1] ? arB.items[1].amount : 0);
    var d60 = round2(arB.items[2] ? arB.items[2].amount : 0);
    var d90 = round2((arB.items[3] ? arB.items[3].amount : 0) + (arB.items[4] ? arB.items[4].amount : 0));
    var overdue = round2(d30 + d60 + d90);
    var p60 = overdue > 0.005 ? (d60 + d90) / overdue : 0;
    var aLevel = overdue <= 0.005 ? 'ok' : (p60 > 0.3 ? 'bad' : (p60 > 0.2 ? 'warn' : 'ok'));
    lines.push({
      key: 'aging', level: aLevel, go: 'aging', title: '逾期结构',
      text: overdue <= 0.005
        ? '应收没有逾期，账期管得不错'
        : '逾期 ' + moneyShort(overdue) + '，其中 60 天以上 ' + moneyShort(d60 + d90) + '（' + pctShort(p60) + '）'
          + (d90 > 0.005 ? '、90 天以上 ' + moneyShort(d90) : '')
          + (aLevel === 'bad' ? ' —— 60 天以上的欠款要专人跟' : '')
    });
    return {
      month: month, cash: cash, avgOut: avgOut, runway: runway,
      concentration: { rev: revAll, top3: top3, share: cShare, top: cList.slice(0, 3) },
      aging: { d30: d30, d60: d60, d90: d90, overdue: overdue, p60: p60 },
      lines: lines
    };
  }
  function moneyShort(n) {
    var v = Math.abs(+n || 0);
    if (v >= 10000) return (Math.round(v / 100) / 100).toFixed(2).replace(/\.00$/, '') + ' 万';
    return Math.round(v).toLocaleString('zh-CN') + ' 元';
  }
  function pctShort(x) { return (Math.round((+x || 0) * 1000) / 10).toFixed(1).replace(/\.0$/, '') + '%'; }

  /* ---------------- v65：本轮先做这三件事 ----------------
     首页最上面只放三张卡：先付哪笔钱、先催哪笔账、现金撑不撑得住。
     三张卡都按「最急的排前面」——逾期应付款 → 逾期应收 → 现金缺口；
     没有风险的那张变成绿色的「这项没事」，不能空着不显示（空着股东以为没做）。
     只做提醒，不代替决定：每张卡给一个按钮跳去能动手的地方。 */
  function nextThreeThings(month) {
    var m = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var pl = payList(m);
    var arB = agingBuckets('receivable', m);
    var arOverdue = 0, arOverdueCount = 0, worstDays = 0;
    arB.items.forEach(function (b, i) { if (i > 0 && b.amount > 0.005) { arOverdue = round2(arOverdue + b.amount); arOverdueCount += b.count; } });
    worstDays = arMaxOverdueDays(m);
    var cf = cashForecast(m, 30);
    var cash = round2(balanceOf('fund', m));
    var cards = [];

    // 1）先付钱：逾期应付款最急
    var payMaxDays = 0, payCnt = 0, payAmt = 0;
    (pl.list || []).forEach(function (x) {
      if (x.kind !== 'overdue') return;
      payCnt++;
      payAmt = round2(payAmt + x.openAmt);
      if (x.maxDays > payMaxDays) payMaxDays = x.maxDays;
    });
    if (payCnt) {
      cards.push({ key: 'pay', tone: 'bad', tag: '先付钱', title: '有 ' + payCnt + ' 家供应商的钱已经逾期',
        big: money(payAmt), sub: '最久一家逾期 ' + payMaxDays + ' 天 · 再拖可能断供或涨价',
        btn: '看该付名单', act: 'paywait' });
    } else if (pl.soon > 0) {
      cards.push({ key: 'pay', tone: 'warn', tag: '先付钱', title: pl.soon + ' 家供应商 7 天内到期',
        big: money(pl.soonAmt), sub: '还没逾期，但这周要安排出去', btn: '看该付名单', act: 'paywait' });
    } else {
      cards.push({ key: 'pay', tone: 'ok', tag: '先付钱', title: '应付款没有逾期、也没 7 天内到期的',
        big: money(pl.amount || 0), sub: '未付合计（含以后月份到期）', btn: '看应付明细', act: 'n:payable' });
    }

    // 2）先催账：逾期应收
    if (arOverdue > 0.005) {
      cards.push({ key: 'collect', tone: arOverdue / (arB.total || 1) > 0.3 ? 'bad' : 'warn', tag: '先催账',
        title: arOverdueCount + ' 张应收已逾期',
        big: money(arOverdue), sub: '占应收 ' + pctShort(arOverdue / (arB.total || 1)) + ' · 最久逾期 ' + worstDays + ' 天',
        btn: '去催收', act: 'aging' });
    } else {
      cards.push({ key: 'collect', tone: 'ok', tag: '先催账', title: '应收都还在账期内',
        big: money(arB.total), sub: '应收合计 ' + arB.count + ' 张', btn: '看账龄', act: 'aging' });
    }

    // 3）现金够不够：看 30 天预测的最低点
    if (cf.shortfall > 0.005) {
      cards.push({ key: 'cash', tone: 'bad', tag: '现金够不够', title: '按现在节奏，30 天内会出现缺口',
        big: money(cf.shortfall), sub: '最低时账上只有 ' + money(cf.minCash) + '（' + (cf.minDate || '') + '）',
        btn: '看现金预测', act: 'cashfc' });
    } else if (cf.minCash < cash * 0.25 && cash > 0) {
      cards.push({ key: 'cash', tone: 'warn', tag: '现金够不够', title: '30 天内现金会明显变薄',
        big: money(cf.minCash), sub: '最低点出现在 ' + (cf.minDate || '') + '，账上现在 ' + money(cash),
        btn: '看现金预测', act: 'cashfc' });
    } else {
      cards.push({ key: 'cash', tone: 'ok', tag: '现金够不够', title: '30 天内现金够用',
        big: money(cash), sub: '31 天最低点 ' + money(cf.minCash), btn: '看现金预测', act: 'cashfc' });
    }
    // v66：把三张卡压成一句人话，手机第一屏就能看完
    var _p = cards[0], _c = cards[1], _m = cards[2];
    var segs = [];
    if (_p.tone !== 'ok') segs.push('付 ' + _p.big + '（' + _p.title.replace(/^有 /, '') + '）');
    if (_c.tone !== 'ok') segs.push('催 ' + _c.big + '（' + _c.title + '）');
    if (_m.tone !== 'ok') segs.push('现金' + (_m.tone === 'bad' ? '有缺口 ' + _m.big : '偏紧'));
    // v71：进项票没认证 = 钱多交，且过了 360 天就白交 —— 这句话必须出现在第一屏
    var cert0 = null;
    try { cert0 = certifyList(m); } catch (e) { cert0 = null; }
    if (cert0 && cert0.list.length && cert0.canSave > 0.005) {
      segs.push('有 ' + cert0.list.length + ' 张进项票待认证（认证后少交 ' + money(cert0.canSave) + '）');
    }
    var line = segs.length ? ('今天：' + segs.join('；') + '。') : ('今天没什么急事：应付没逾期、应收都在账期内、30 天现金够用（' + money(cash) + '）。');
    return {
      month: m, cards: cards, cash: cash, line: line,
      certify: cert0 ? { count: cert0.list.length, pending: cert0.pending, canSave: cert0.canSave, expiring: cert0.expiring } : null,
      payList: { amount: pl.amount, overdue: pl.overdue, overdueAmt: pl.overdueAmt, soon: pl.soon, soonAmt: pl.soonAmt },
      arOverdue: arOverdue, shortfall: cf.shortfall
    };
  }

  function incomeStatement(month) {
    var f = monthFigures(month);
    return Object.assign({
      month: month, from: month, to: month, label: mLabel(month), months: 1,
      rows: statementRows(f)
    }, f);
  }

  // 区间利润表（本季 / 本年累计）：逐月金额相加，所得税也逐月相加。
  // 这样「累计」恒等于各月之和，会计逐月核对时能一条条对回去；
  // 亏损月不计提所得税的口径也因此保留（不是拿累计利润一次性乘税率）。
  function incomeStatementRange(from, to) {
    var lo = from, hi = to;
    if (hi < lo) { var t = lo; lo = hi; hi = t; }
    var acc = {
      rev: 0, cost: 0, expense: 0, payroll: 0, taxSurcharge: 0, incomeTax: 0,
      sell: 0, admin: 0, rd: 0, fin: 0, investIncome: 0, nonOpIn: 0, nonOpOut: 0,
      vat: 0, iit: 0, taxOther: 0, months: 0
    };
    MONTHS.forEach(function (m) {
      if (m < lo || m > hi) return;
      var f = monthFigures(m);
      acc.rev += f.rev; acc.cost += f.cost; acc.expense += f.expense;
      acc.payroll += f.payroll; acc.taxSurcharge += f.taxSurcharge; acc.incomeTax += f.incomeTax;
      acc.sell += f.sell; acc.admin += f.admin; acc.rd += f.rd; acc.fin += f.fin;
      acc.investIncome += f.investIncome; acc.nonOpIn += f.nonOpIn; acc.nonOpOut += f.nonOpOut;
      acc.vat += f.vat; acc.iit += f.iit; acc.taxOther += f.taxOther;
      acc.months++;
    });
    var rate = (db.reports && db.reports.taxRate) || 0.25;
    var grossProfit = r2(acc.rev - acc.cost);
    var periodExpense = r2(acc.sell + acc.admin + acc.rd + acc.fin);
    var opProfit = r2(grossProfit - periodExpense - acc.payroll - acc.taxSurcharge + acc.investIncome);
    var profitTotal = r2(opProfit + acc.nonOpIn - acc.nonOpOut);
    var netProfit = r2(profitTotal - acc.incomeTax);
    var f2 = {
      rev: r2(acc.rev), cost: r2(acc.cost), expense: periodExpense, payroll: r2(acc.payroll),
      taxSurcharge: r2(acc.taxSurcharge), rate: rate, grossProfit: grossProfit,
      sell: r2(acc.sell), admin: r2(acc.admin), rd: r2(acc.rd), fin: r2(acc.fin),
      investIncome: r2(acc.investIncome), nonOpIn: r2(acc.nonOpIn), nonOpOut: r2(acc.nonOpOut),
      vat: r2(acc.vat), iit: r2(acc.iit), taxOther: r2(acc.taxOther),
      opProfit: opProfit, profitTotal: profitTotal,
      incomeTax: r2(acc.incomeTax), netProfit: netProfit
    };
    var label = lo === hi ? mLabel(lo) : (lo.slice(0, 4) + '年' + (+lo.slice(5)) + '月—' + mLabel(hi));
    return Object.assign({
      month: to, from: lo, to: hi, label: label, months: acc.months,
      rows: statementRows(f2)
    }, f2);
  }

  function quarterRange(month) {
    var y = String(month).slice(0, 4), m = +String(month).slice(5);
    var q = Math.floor((m - 1) / 3);          // 0..3
    var from = y + '-' + pad2(q * 3 + 1);
    var to = y + '-' + pad2(q * 3 + 3);
    return { from: from, to: to, name: '第 ' + (q + 1) + ' 季度' };
  }
  function ytdRange(month) {
    return { from: String(month).slice(0, 4) + '-01', to: month, name: '本年累计' };
  }

  function balanceSheet(month) {
    var cash = balanceOf('fund', month);
    var recv = balanceOf('receivable', month);
    // 固定资产：期初原值 + 截至本月的全部资产模块记录
    // 以前只加「本年度」新增的资产 —— 固定资产原值会随年份翻篇被打回期初数，
    // 2026 年看 2025 年买的设备就凭空消失了（跨年账套必错）。现在改成承前累计。
    var addOrig = 0, addDep = 0;
    records('asset').forEach(function (r) {
      if ((r.date || '').slice(0, 7) > month) return;
      addOrig += r.original || 0;
      addDep += r.dep || 0;
    });
    var op = db.opening || {};
    var assetOrig = r2((op.assetOrig || 0) + addOrig);
    var assetDep = r2((op.assetDep || 0) + addDep);
    var assetNet = r2(assetOrig - assetDep);
    // v43：押金（其他应收款）与待摊费用也是资产。
    // 不加这两行会出怪事：付了 36000 房租，现金少 36000、损益只进 12000，
    // 于是「资产 = 负债 + 权益」凭空差 24000，全落进「平衡差额（未联动损益）」那一行。
    var prepaid = prepaidSplit(month);
    // v46：预付款项（先付钱、货还没到）也是资产。不加上去，付出去的定金就会
    // 「现金少了、资产没多」，全落进平衡差额那一行。
    var ppBook = prepaidBook(month);
    var totalAssets = r2(cash + recv + assetNet + prepaid.total + ppBook.pfd);
    var payable = balanceOf('payable', month);
    // 应交税费：截至本月「税额 − 已缴」的累计未缴额（增值税、企业所得税、个税都算在内）。
    // 《小企业会计准则》第八十条要求负债类单列「应交税费」，以前只有应付账款一项，
    // 导致「税还没交」这件事在资产负债表上完全看不见。
    var taxPayable = 0;
    records('tax').forEach(function (r) {
      if (!live(r)) return;
      if ((r.date || '').slice(0, 7) > month) return;
      // v70：按带符号累加。价税分离后，进项税记成负数（待抵扣/冲减应交），
      // 原来取绝对值会把「进项 13,000」也算成「欠 13,000」。
      taxPayable += (+r.amount || 0) - (+r.paid || 0);
    });
    taxPayable = r2(Math.max(0, taxPayable));
    // v46：预收款项（先收钱、单还没开）是负债 —— 钱收了，货/服务还欠着客户。
    var totalLiab = r2(payable + taxPayable + ppBook.adv);
    var equity = r2(totalAssets - totalLiab);
    /* v71：已开票但还没入账的增值税。
       不动合计（单边记负债会让权益凭空变负），只作为「应交税费」下面的一行小字露出来 ——
       不然发票页写着应交 13,000、报表写着 0，用户以为哪边算错了。 */
    var taxUnbooked = 0;
    try { taxUnbooked = r2(vatSummary(month).unbooked || 0); } catch (e) { taxUnbooked = 0; }
    var paidIn = (db.reports && db.reports.equity) || 0;
    var capReserve = r2((db.reports && db.reports.capitalReserve) || 0);
    var surplusReserve = r2((db.reports && db.reports.surplusReserve) || 0);
    var y = String(month).slice(0, 4);
    /* 权益拆解改成「业务推导 + 显式差额」：
       以前 equity = 资产 − 负债 直接倒挤，再拆成本年利润 + 以前年度（两个数都由倒挤反推），
       于是「资产 = 负债 + 权益」这条勾稽永远成立 —— 它根本不可能失败，是个假校验。
       现在：
         建账日权益 = 期初资产 − 期初负债（期初只有实收资本和留存收益两项）
         推导权益 = 实收资本 + 资本公积 + 盈余公积 + 本年利润 + 以前年度未分配利润
         平衡差额 = 报表权益 − 推导权益
       差额为 0 说明每笔损益都能在资金/往来上找到落点；不为 0 说明有损益没联动
       （本工作台不是复式记账，这是管理口径的正常现象，所以差额单列一行、明示金额）。 */
    var openingEquity = r2((op.cash || 0) + (op.receivable || 0) - (op.payable || 0) +
      ((op.assetOrig || 0) - (op.assetDep || 0)));
    var curProfit = yearProfit(y, month);
    var priorRetained = r2(openingEquity - paidIn - capReserve - surplusReserve + closedProfitBefore(y));
    var equityDerived = r2(paidIn + capReserve + surplusReserve + curProfit + priorRetained);
    var equityAdjust = r2(equity - equityDerived);
    var retained = r2(equity - paidIn);
    return {
      month: month,
      assets: [
        { label: '货币资金', value: r2(cash) },
        { label: '应收账款', value: r2(recv) },
        { label: '固定资产原值', value: assetOrig },
        { label: '减：累计折旧', value: '-' + num(assetDep) },
        { label: '固定资产净值', value: assetNet, strong: true },
        { label: '其他应收款（押金）', value: prepaid.deposit },
        { label: '预付账款', value: ppBook.pfd },
        { label: '长期待摊费用', value: prepaid.amort },
        { label: '资产合计', value: totalAssets, strong: true, total: true }
      ],
      liabs: [
        { label: '应付账款', value: r2(payable) },
        { label: '预收款项', value: ppBook.adv },
        { label: '应交税费', value: taxPayable },
        { label: '其中：已开票未入账', value: taxUnbooked, aux: true },
        { label: '负债合计', value: totalLiab, strong: true, total: true }
      ],
      equity: [
        { label: '实收资本', value: r2(paidIn) },
        { label: '资本公积', value: capReserve },
        { label: '盈余公积', value: surplusReserve },
        { label: '本年利润' + (yearClosed(y) ? '（已结转）' : ''), value: curProfit },
        { label: '未分配利润（以前年度）', value: priorRetained },
        { label: '平衡差额（未联动损益）', value: equityAdjust, aux: true },
        { label: '所有者权益合计', value: equity, strong: true, total: true }
      ],
      paidIn: r2(paidIn), capReserve: capReserve, surplusReserve: surplusReserve,
      taxPayable: taxPayable, taxUnbooked: taxUnbooked,
      prepaidAdv: ppBook.adv, prepaidPfd: ppBook.pfd,
      curProfit: curProfit, priorRetained: priorRetained,
      openingEquity: openingEquity, equityDerived: equityDerived, equityAdjust: equityAdjust,
      retained: retained, yearClosed: yearClosed(y),
      totalAssets: totalAssets, totalLiab: totalLiab, totalEquity: equity,
      balanced: Math.abs(totalAssets - (totalLiab + equity)) < 0.01
    };
  }

  /* ---------- 年末结转：本年利润 → 以前年度未分配利润 ----------
     不做结转也能出报表（权益是倒挤的，表永远平），但「本年利润」和
     「以前年度未分配利润」会混在一起，看年报时分不清哪年是哪年的。
     结转只写一条记录（年份、净利润、结转前后的未分配利润、时间），
     不动任何业务数据，随时可以撤销重来。 */
  function yearClosed(year) {
    return !!(db.yearClose && db.yearClose[String(year)]);
  }
  // 该年 1 月～month 的累计净利润；已结转的年份算 0（已推进以前年度）
  function yearProfit(year, month) {
    var y = String(year);
    if (yearClosed(y)) return 0;
    var upto = month || (y + '-12');
    var s = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) !== y || m > upto) return;
      s += monthFigures(m).netProfit;
    });
    return r2(s);
  }
  // 该年全年净利润（不看是否已结转）—— 结转时用它入账，勾稽也用它核对
  function yearNetProfit(year) {
    var y = String(year), s = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) === y) s += monthFigures(m).netProfit;
    });
    return r2(s);
  }
  // 早于 year 的已结转年度净利润合计 —— 进「以前年度未分配利润」
  function closedProfitBefore(year) {
    var y = String(year), s = 0, yc = db.yearClose || {};
    Object.keys(yc).forEach(function (k) {
      if (String(k) < y) s += (+(yc[k] && yc[k].netProfit) || 0);
    });
    return r2(s);
  }
  function yearEndClose(year) {
    var y = String(year);
    db.yearClose = db.yearClose || {};
    if (db.yearClose[y]) return db.yearClose[y];
    var np = yearNetProfit(y);
    var bs = balanceSheet(y + '-12');
    var rec = {
      year: y, at: new Date().toISOString(), netProfit: np,
      paidIn: bs.paidIn,
      retainedBefore: bs.priorRetained,
      retainedAfter: r2(bs.priorRetained + np),
      months: MONTHS.filter(function (m) { return m.slice(0, 4) === y; }).length
    };
    db.yearClose[y] = rec;
    logAudit('yearClose', null, null, { note: y + ' 年结转：本年利润 ' + money(np) + ' → 以前年度未分配利润' });
    save(true);
    return rec;
  }
  function yearEndReopen(year) {
    var y = String(year);
    if (!db.yearClose || !db.yearClose[y]) return false;
    var np = db.yearClose[y].netProfit;
    delete db.yearClose[y];
    logAudit('yearReopen', null, null, { note: y + ' 年撤销结转：' + money(np) + ' 退回本年利润' });
    save(true);
    return true;
  }

  // 从资金台账取本月真实收支（方向字段：direction 优先，回落到业务维度 dim）
  // 2026-12 起按《小企业会计准则》第八十二条细分现金流量项目：
  //   经营：销售产成品商品提供劳务收到的现金 / 购买原材料商品接受劳务支付的现金 /
  //         支付给职工以及为职工支付的现金 / 支付的各项税费
  //   投资：购建固定资产、无形资产和其他长期资产支付的现金
  // 分类依据是台账的 title（业务事项），因为台账没有专门的现金流项目字段。
  // 判断顺序很重要：「设备采购」必须先于「采购付款」，「费用报销」不能算进采购。
  /* 现金流三段归属（第八十二条～第八十五条）：
     优先用台账的「现金流项目」显式字段（cashFlow），没填才按 title 关键词猜。
     以前筹资净额是 `net - opNet - invNet` 轧差出来的 —— 台账里一笔借款都没有，
     筹资却每月冒出几十万，报表看不出任何异常。现在筹资是真实分类，
     没筹资流水就是 0；分类覆盖不到的钱会落在「未分类」，由勾稽提示。 */
  function cashSection(r) {
    var f = String(r.cashFlow || r.flowType || '');
    if (/投资/.test(f)) return 'invest';
    if (/筹资|融资/.test(f)) return 'fin';
    if (/经营/.test(f)) return 'op';
    var t = String(r.title || '');
    if (/借款|还款|贷款|利息|手续费|分红|股利|增资|实收资本|股东|融资|租赁费/.test(t)) return 'fin';
    if (/设备采购|购置|购建|工程款|固定资产|无形资产|长期资产/.test(t)) return 'invest';
    return 'op';
  }

  // 经营活动的细项（只在 cashSection === 'op' 时有意义）
  // 判断顺序很重要：「设备采购」已由 cashSection 归到投资，「费用报销」不能算进采购。
  function cashClass(r) {
    var t = String(r.title || '');
    // v46：手录的资金流水经常不带 direction/dim（只有摘要），以前一律当成「流入」，
    // 于是现金流量表把付款也算进收入里。flowDirOf 会按摘要里的「付/付/缴」判方向。
    var out = flowDirOf(r) === 'out';
    if (out) {
      if (/工资|薪酬|奖金|社保|公积金/.test(t)) return 'wageOut';
      if (/税费|纳税|缴税|税款/.test(t)) return 'taxOut';
      if (/供应商|采购|货款|原料|材料/.test(t)) return 'purchaseOut';
      return 'otherOut';
    }
    if (/销售|服务|回款|收款|货款/.test(t)) return 'salesIn';
    return 'otherIn';
  }

  function fundFlowOf(month) {
    var inSum = 0, outSum = 0;
    var salesIn = 0, otherIn = 0;
    var purchaseOut = 0, wageOut = 0, taxOut = 0, otherOut = 0;
    var investIn = 0, investOut = 0, finIn = 0, finOut = 0;
    records('fund').forEach(function (r) {
      if (String(r.date || '').slice(0, 7) !== month) return;
      // v46：没有 direction/dim 的手录流水，按摘要判方向（与 cashClass 一致）
      var isOut = flowDirOf(r) === 'out';
      var a = Math.abs(+r.amount || 0);
      if (isOut) outSum += a; else inSum += a;
      var sec = cashSection(r);
      if (sec === 'fin') { if (isOut) finOut += a; else finIn += a; return; }
      if (sec === 'invest') { if (isOut) investOut += a; else investIn += a; return; }
      switch (cashClass(r)) {
        case 'salesIn': salesIn += a; break;
        case 'otherIn': otherIn += a; break;
        case 'purchaseOut': purchaseOut += a; break;
        case 'wageOut': wageOut += a; break;
        case 'taxOut': taxOut += a; break;
        default: otherOut += a;
      }
    });
    return {
      inSum: r2(inSum), outSum: r2(outSum),
      salesIn: r2(salesIn), otherIn: r2(otherIn),
      purchaseOut: r2(purchaseOut), wageOut: r2(wageOut), taxOut: r2(taxOut),
      investIn: r2(investIn), investOut: r2(investOut), otherOut: r2(otherOut),
      finIn: r2(finIn), finOut: r2(finOut)
    };
  }

  function cashFlow(month) {
    // 经营收支一律以资金台账为准（台账就是现金日记账），避免与「收款记录」重复计算
    var ff = fundFlowOf(month);
    // 经营活动现金流入 = 销售商品提供劳务收到的现金 + 其他与经营活动有关的现金
    var salesIn = ff.salesIn, otherIn = ff.otherIn;
    var opIn = r2(salesIn + otherIn);
    // 经营活动现金流出 = 购买商品接受劳务支付 + 支付给职工 + 支付税费 + 其他
    var purchaseOut = ff.purchaseOut, wageOut = ff.wageOut, taxOut = ff.taxOut, otherOut = ff.otherOut;
    var opOut = r2(purchaseOut + wageOut + taxOut + otherOut);
    var opNet = r2(opIn - opOut);
    // 投资活动：直接用台账里「设备采购」这类支出，比用 asset 模块的应计原值更贴近现金口径
    var invIn = r2(ff.investIn), invOut = r2(ff.investOut);
    var invNet = r2(invIn - invOut);
    // 筹资活动：真实分类（借款/还款/增资/分红/利息），不再是轧差项
    var finIn = r2(ff.finIn), finOut = r2(ff.finOut);
    var finNet = r2(finIn - finOut);
    // 期初：上一个月的余额（balanceOf 会向前找最近有值的月，实现余额承前）；1 月用期初货币资金
    var ci = mIdx(month) - 1;
    var begin = r2(ci >= 0 ? balanceOf('fund', MONTHS[ci]) : ((db.opening || {}).cash || 0));
    var end = r2(balanceOf('fund', month));
    var net = r2(end - begin);                 // 以资金台账余额为准，保证与资产负债表勾稽
    // 三段没覆盖到的钱：正常情况下恒为 0（每条流水必然归入某一段），
    // 一旦非 0 说明分类逻辑漏了记录，单列一行比藏进筹资里强
    var unfiled = r2(net - opNet - invNet - finNet);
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
        { label: '经营活动产生的现金流量净额', value: opNet, level: 0, strong: true },
        { label: '二、投资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '收回投资收到的现金', value: invIn, level: 1 },
        { label: '购建固定资产、无形资产和其他长期资产支付的现金', value: '-' + num(invOut), level: 1 },
        { label: '投资活动产生的现金流量净额', value: invNet, level: 0, strong: true },
        { label: '三、筹资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '吸收投资收到的现金', value: finIn, level: 1 },
        { label: '偿还债务、分配利润支付的现金', value: '-' + num(finOut), level: 1 },
        { label: '筹资活动产生的现金流量净额', value: finNet, level: 0, strong: true },
        { label: '四、现金及现金等价物净增加额', value: net, level: 0, strong: true, total: true }
      ].concat(Math.abs(unfiled) > 0.005 ? [
        { label: '未分类现金流（核对项）', value: unfiled, level: 0, aux: true }
      ] : []),
      opNet: opNet, invNet: invNet, finNet: finNet, net: net, begin: begin, end: end,
      opIn: opIn, opOut: opOut, unfiled: unfiled,
      salesIn: salesIn, otherIn: otherIn,
      purchaseOut: purchaseOut, wageOut: wageOut, taxOut: taxOut, otherOut: otherOut,
      investIn: invIn, investOut: invOut, finIn: finIn, finOut: finOut
    };
  }

  /* ---------- v44：钱在哪 + 这个月赚的和卡里多的差在哪 ----------
     老板最常问的那句话是「我这个月赚了十几万，怎么卡里只多了几万？」。
     以前答不了：利润表说「赚了 15.5 万」，现金流量表说「多了 46.7 万」，
     两张表各自都对，但没人告诉你这两个数为什么不一样、钱到底在哪。

     这个函数只做三件老实事（**刻意不做「净利润 → 现金」的配平等式**）：
       ① 口袋：钱分别在哪 —— 直接取资产负债表的资产侧，所以合计恒等于资产合计，不会配不平；
       ② 两个口径：账面赚了多少 / 卡里多了多少，差多少；
       ③ 差在哪：四条可核对的原因（客户欠、我欠供应商、欠税、还没提的折旧），
          **明确标注这四条不是加总关系** —— 因为本项目的台账流水（fund）与业务单据
          （cost/payroll/income…）是两套独立录入，没有「一笔流水认领哪张单据」这层关系。
          硬凑一个等式只会得出一个假数字，比不给答案更糟。 */
  function cashReality(month) {
    var is = incomeStatement(month);
    var cf = cashFlow(month);
    var bs = balanceSheet(month);
    var pp = prepaidSplit(month);
    var tx = taxSplit(month);

    // ① 口袋：从资产侧逐行取（合计 = 资产合计），累计折旧并入「厂房设备」、
    //    固定资产原值不单列（否则同一块钱数两遍），合计行跳过
    var pockets = [];
    var faGross = 0;
    (bs.assets || []).forEach(function (a) {
      var label = String(a.label || '');
      // 资产行有的值是格式化过的字符串（如「减：累计折旧」是 "-1,450,000"），先转成真数字再算
      var v = (typeof a.value === 'number') ? a.value : (parseFloat(String(a.value == null ? '' : a.value).replace(/[,\s¥]/g, '')) || 0);
      if (label.indexOf('资产合计') >= 0) return;
      if (label.indexOf('累计折旧') >= 0) return;
      if (label.indexOf('固定资产原值') >= 0) { faGross = v; return; }
      var k = 'cash';
      if (label.indexOf('应收账款') >= 0) k = 'ar';
      else if (label.indexOf('固定资产') >= 0) k = 'fa';
      else if (label.indexOf('押金') >= 0) k = 'deposit';
      else if (label.indexOf('待摊') >= 0) k = 'prepaid';
      else if (label.indexOf('预付') >= 0) k = 'pfd';
      pockets.push({
        k: k, name: label, amount: r2(v),
        share: bs.totalAssets ? Math.round(v / bs.totalAssets * 1000) / 10 : 0,
        note: k === 'fa' ? ('原值 ' + num(faGross) + '，已提折旧 ' + num(Math.abs(faGross - v))) : ''
      });
    });

    // ② 我还欠的 + 客户还欠我的明细
    var openAr = openBook('receivable', month);
    var arOverdue = 0, arCount = 0, arMax = 0, arSoon = 0;
    openAr.forEach(function (r) {
      arCount++;
      var inf = overdueInfo(r, month);
      var open = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (inf.overdue > 0) { arOverdue += open; if (inf.overdue > arMax) arMax = inf.overdue; }
      else if (inf.notDue && inf.leftDays <= 7) arSoon += open;
    });
    // 只放「资产负债表上真的挂着」的两项：工资是当月费用、发放时才走现金，
    // 不挂负债（老数据 paidAmt 留空即视为已发），单列在 payrollPending 里说明。
    var owes = [
      { k: 'ap', name: '欠供应商（应付账款）', amount: r2(balanceOf('payable', month)), note: '这笔钱还没付出去' },
      // v71：把「已开票未入账」的增值税也算进来 —— 它同样是欠税务局的钱，
      // 只是还没落成税单。不并进来会出现「发票页说应交 13,000、这里说 0」。
      { k: 'tax', name: '欠税务局（应交税费）', amount: r2((bs.taxPayable || 0) + (bs.taxUnbooked || 0)),
        note: (bs.taxUnbooked || 0) > 0.005
          ? ('已计提 ¥' + num(bs.taxPayable) + ' + 已开票未入账 ¥' + num(bs.taxUnbooked))
          : '已计提、还没缴' }
    ];
    // v46：预收款项 = 钱收了、货/服务还没给，是实打实欠客户的
    if ((bs.prepaidAdv || 0) > 0.005) {
      owes.push({ k: 'padv', name: '欠客户货（预收款项）', amount: r2(bs.prepaidAdv), note: '钱已经收了，货/服务还没给' });
    }

    // ③ 还没提的折旧：提了利润会更小、但现金一分不变 —— 这正是「赚的和多的」差的一大来源
    var pendRows = [];
    try { pendRows = depreciationPending(month) || []; } catch (e) { pendRows = []; }
    var pendDep = 0;
    pendRows.forEach(function (x) { pendDep += Math.abs(+x.dep || +x.amount || 0); });

    var tr1 = transitList(month);

    // ④ 两个口径对照
    var accrualExp = r2(is.cost + is.expense + is.payroll + is.taxSurcharge + is.incomeTax);
    var two = [
      { k: 'rev', name: '收入', accrual: r2(is.rev), cash: r2(cf.opIn), note: '账面是「该收的」（不含增值税）；现金是「实收的」（含增值税）' },
      { k: 'cost', name: '成本费用（含所得税）', accrual: accrualExp, cash: r2(cf.opOut), note: '账面是「该花的」；现金是「真付出去的」' },
      { k: 'net', name: '净额', accrual: r2(is.netProfit), cash: r2(cf.net), note: '账面净利润 vs 卡里净增加', strong: true }
    ];

    // ⑤ 差在哪：四条线索（**不是加总关系**）
    var leads = [
      { k: 'ar', name: '客户还欠着', amount: r2(balanceOf('receivable', month)),
        note: arCount + ' 笔未结清' + (arOverdue > 0 ? '，其中逾期 ¥' + num(arOverdue) + '（最长 ' + arMax + ' 天）' : '') + ' —— 这部分已经算进「赚了」，但没进卡里' },
      { k: 'ap', name: '我还没付出去', amount: r2(balanceOf('payable', month)),
        note: '这笔已经算进「花的」，但钱还在自己卡里（所以是加项）' },
      { k: 'tax', name: '欠税还没缴', amount: r2((bs.taxPayable || 0) + (bs.taxUnbooked || 0)),
        note: (bs.taxUnbooked || 0) > 0.005 ? ('含已开票未入账 ¥' + num(bs.taxUnbooked)) : '已计提、未缴纳' },
      { k: 'dep', name: '折旧还没提', amount: r2(pendDep),
        note: pendRows.length ? (pendRows.length + ' 项待提：提完账面利润会更小，但现金一分不变') : '本月折旧已提完' }
    ];

    return {
      month: month, label: mLabel(month),
      profit: { rev: r2(is.rev), cost: r2(is.cost), expense: r2(is.expense), payroll: r2(is.payroll),
        taxSurcharge: r2(is.taxSurcharge), incomeTax: r2(is.incomeTax), netProfit: r2(is.netProfit) },
      cash: { begin: cf.begin, end: cf.end, net: cf.net, opIn: cf.opIn, opOut: cf.opOut, opNet: cf.opNet,
        invNet: cf.invNet, finNet: cf.finNet, salesIn: cf.salesIn, otherIn: cf.otherIn,
        purchaseOut: cf.purchaseOut, wageOut: cf.wageOut, taxOut: cf.taxOut, otherOut: cf.otherOut },
      gap: r2(cf.net - is.netProfit),
      pockets: pockets,
      ar: { amount: r2(balanceOf('receivable', month)), count: arCount, overdue: r2(arOverdue), maxDays: arMax, soon: r2(arSoon) },
      owes: owes,
      totalAssets: bs.totalAssets, totalLiab: bs.totalLiab, totalEquity: bs.totalEquity,
      prepaid: { deposit: pp.deposit, amort: pp.amort },
      vat: { vat: r2(tx.vat), sur: r2(tx.sur), cit: r2(tx.cit) },
      payrollPending: r2(payrollUnpaid(month)),
      unclaimed: claimSummary(month),
      pendingDep: r2(pendDep), pendingCount: pendRows.length,
      transit: { amount: tr1.amount, count: tr1.count, list: tr1.list },
      two: two, leads: leads
    };
  }

  // 本月计提但还没发的工资（payroll 的 paidAmt 留空视为全额已发，与旧数据兼容）
  function payrollUnpaid(month) {
    var t = 0;
    monthly('payroll', month).forEach(function (r) {
      if (r.status === '已作废') return;
      if (r.paidAmt == null || r.paidAmt === '') return;   // 没填 = 按已发处理（老数据口径）
      t += Math.max(0, (+r.amount || 0) - (+r.paidAmt || 0));
    });
    return round2(t);
  }

  /* ---------- v45：流水认领单据（把台账和业务单据缝起来） ----------
     以前资金台账（fund）和应收/应付单据是两条平行的线：
       · 钱进来了，不知道是哪张单收的
       · 应收余额只能靠「收款单」（collect）冲，而收款单本身又跟真实流水没关系
     结果「钱在哪」那张表的四条线索永远凑不出差额 —— 没有这层关系，本来就配不出等式。
     v45 给 fund 记录加 claims:[{kind,id,amount,at}]，认领时：
       · receivable/payable 的 openAmt 减少，口径与 settleInMonth 完全一致（<=0.005 归零 + 已完成）
       · settledBy 追加 { fund: flowId, at, amt }，注意这条没有 collect/pay 字段，
         所以 paidInMonth 的 !x.collect / !x.pay 过滤天然跳过它，不会和收款单双计
       · 撤销时反向回滚；不调用 revertSettlement（那个按 a.at 月份匹配，会误删别的条目）
     方向判定：先看 direction/dim，老数据没有这两个字段时才按 title 关键词猜。 */
  function flowDirOf(r) {
    var dir = String(r.direction || r.dim || '');
    if (/流入|收入|收款/.test(dir)) return 'in';
    if (/流出|支出|付款/.test(dir)) return 'out';
    var t = String(r.title || '');
    if (/付款|发放|缴纳|缴税|支出|购买|采购|报销|划转|还款|付/.test(t)) return 'out';
    return 'in';
  }

  function recOf(kind, id) {
    var arr = db.records[kind] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  function flowClaims(f) {
    var list = (f && Array.isArray(f.claims)) ? f.claims : [];
    var t = 0;
    list.forEach(function (c) { t += +c.amount || 0; });
    return { list: list, sum: round2(t), left: round2((+f.amount || 0) - t) };
  }

  // 当月还没认完的流水；dir 不传就是全部
  function unclaimedFlows(month, dir) {
    var out = [];
    monthly('fund', month).forEach(function (f) {
      if (String(f.status || '') === '已作废') return;
      // v66：由收入/费用单「实收/实付登记」自动生成的流水自带 source+sourceId，
      // 它天生就不该再挂一次应收应付单 —— 原来也走进来报「没挂单」，每录一笔实收
      // 就多一条假警报，待办里永远清不干净。这类流水直接排除。
      if (f.source && f.sourceId) return;
      // v68：对账单导入生成的实收/实付流水写的是 src:'statement'（老数据没有 source/sourceId），
      // 上面那条排除条件正好落空 —— 每导一次对账单就凭空多几条「收付没挂单」，而认领会把
      // 已经冲销过的余额再冲一次。这里把两种字段名都排除掉。
      if (f.src === 'statement' || f.source === 'statement') return;
      var d = flowDirOf(f);
      if (dir && d !== dir) return;
      var c = flowClaims(f);
      if (c.left <= 0.005) return;
      out.push({
        id: f.id, date: f.date, title: f.title, party: String(f.party || ''),
        account: String(f.account || ''), dir: d,
        amount: round2(+f.amount || 0), claimed: c.sum, left: c.left
      });
    });
    out.sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; });
    return out;
  }

  // 给一笔流水找候选单据（不瞎猜：只有「流水里出现了对方名字」或「金额对得上」才给分）
  function claimTargets(fundId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    var dir = flowDirOf(f);
    var kind = dir === 'out' ? 'payable' : 'receivable';
    var amt = +f.amount || 0;
    var fc = flowClaims(f);
    var text = String(f.title || '') + ' ' + String(f.party || '');
    var hb = claimHabitOf(f.title);
    var list = [];
    records(kind).forEach(function (r) {
      if (String(r.status || '') === '已作废') return;
      var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
      if (open <= 0.005) return;
      var who = partyOf(r);
      var sc = 0, why = [];
      if (who && text.indexOf(who) >= 0) { sc += 500 + who.length; why.push('流水里出现了「' + who + '」'); }
      if (amt > 0.005 && Math.abs(open - amt) < 0.005) { sc += 300; why.push('未结金额和这笔流水一分不差'); }
      else if (amt > 0.005 && Math.abs(open - amt) <= amt * 0.01) { sc += 200; why.push('未结金额与流水相差不到 1%'); }
      if (String(r.date || '').slice(0, 7) === String(f.date || '').slice(0, 7)) { sc += 20; why.push('同一个月'); }
      // v48：上次把这类摘要认给了谁 —— 这是「你给过的证据」，权重高于金额巧合
      if (hb && hb.party && who && who === hb.party) { sc += 250; why.unshift('上次你把「' + hb.title + '」认给了「' + hb.party + '」'); }
      if (!sc) return;
      list.push({
        id: r.id, kind: kind, party: who, date: r.date, dueDate: String(r.dueDate || ''),
        amount: round2(+r.amount || 0), open: round2(open), score: sc, why: why,
        strong: sc >= 100
      });
    });
    list.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return String(a.date) < String(b.date) ? -1 : 1;
    });
    // 只有「名字对得上」或「金额对得上」才算强证据；剩下同月的只作参考，单独给
    var strong = [], weak = [];
    list.forEach(function (x) { if (x.strong) strong.push(x); else weak.push(x); });
    return {
      ok: true, flow: { id: f.id, date: f.date, title: f.title, amount: amt, dir: dir },
      kind: kind, left: fc.left, list: strong, weak: weak.slice(0, 8)
    };
  }

  /* v48：认领习惯。
     目的：真实流水的摘要常常只有「经营回款」「服务回款」这种通用词，没有客户名 ——
     系统没有证据说这钱是谁给的。但你手工认过一次之后，这个对应关系就是证据：
     同一个写法，下次优先推荐同一家。
     注意：习惯只是「排序 + 提示」，不是「自动认定」。金额、月份仍然要对得上才放进预演。 */
  function habitKeyOf(title) {
    var t = String(title || '').replace(/[0-9０-９]/g, '').replace(/[\s　]+/g, '');
    t = t.replace(/[，、,。.:：;；\-—_/\\()（）\[\]【】]/g, '');
    return t.length >= 2 ? t : '';
  }
  function claimHabits() {
    var h = (db && db.claimHabits) || {};
    var out = [];
    Object.keys(h).forEach(function (k) {
      var v = h[k] || {};
      out.push({ key: k, title: v.title || k, party: v.party || '', kind: v.kind || '', count: +v.count || 1, at: v.at || '' });
    });
    out.sort(function (a, b) { return (b.count - a.count) || (a.title < b.title ? -1 : 1); });
    return out;
  }
  function claimHabitOf(title) {
    var k = habitKeyOf(title);
    if (!k || k.length < 2) return null;
    var h = (db && db.claimHabits) || {};
    var v = h[k];
    if (!v) return null;
    return { key: k, title: v.title || k, party: v.party || '', kind: v.kind || '', count: +v.count || 1, at: v.at || '' };
  }
  function forgetHabit(key) {
    if (!db || !db.claimHabits || !db.claimHabits[key]) return { ok: false, msg: '没有这条习惯' };
    var old = db.claimHabits[key];
    delete db.claimHabits[key];
    logAudit('habitForget', 'fund', null, { note: '删除认领习惯「' + (old.title || key) + '」→ ' + (old.party || '') });
    save(true);
    return { ok: true, key: key, title: old.title || key, party: old.party || '' };
  }
  /* v49：录入端的「把名字写进摘要」提示 —— 用已学到的习惯反哺录流水。
     只提示、不自动改：摘要里已经有这个客户名就不再提。 */
  function flowTitleSuggest(title) {
    var t0 = String(title || '');
    var h = claimHabitOf(title);
    if (!h || !h.party) {
      // 写法不完全一样，但摘要里已经写了某个认识的客户名 —— 这也算「写好了」，只是不提示补
      var hs = claimHabits();
      for (var i = 0; i < hs.length; i++) {
        var p = hs[i].party;
        if (p && p.length >= 2 && t0.indexOf(p) >= 0) {
          return { hit: true, party: p, key: hs[i].key, kind: hs[i].kind, count: hs[i].count, hasName: true, via: 'name', title: t0 };
        }
      }
      return { hit: false };
    }
    var t = String(title || '');
    return { hit: true, party: h.party, key: h.key, kind: h.kind, count: h.count, hasName: t.indexOf(h.party) >= 0, via: 'habit', title: t };
  }
  function flowTitleWithParty(title, party) {
    var t = String(title || '').replace(/\s+$/, '');
    var p = String(party || '').trim();
    if (!p) return t;
    if (t.indexOf(p) >= 0) return t;
    return (t ? t + ' ' : '') + p;
  }

  // 认领成功后记一条（不改金额、不影响历史；撤销认领也不会把这条忘掉）
  function learnHabit(f, rec) {
    if (!db) return null;
    var k = habitKeyOf(f && f.title);
    if (!k || k.length < 2) return null;
    var party = partyOf(rec) || '';
    if (!party) return null;
    if (!db.claimHabits) db.claimHabits = {};
    var kind = flowDirOf(f) === 'out' ? 'out' : 'in';
    var v = db.claimHabits[k];
    if (v && v.party === party) {
      v.count = (+v.count || 1) + 1;
      v.at = new Date().toISOString();
      v.title = String(f.title || '').slice(0, 40);
      return v;
    }
    db.claimHabits[k] = { party: party, kind: kind, count: 1, at: new Date().toISOString(), title: String(f.title || '').slice(0, 40) };
    return db.claimHabits[k];
  }

  // 认领的纯改动部分（不 pushUndo、不 save）—— 单笔和批量共用，避免两套口径
  function claimCore(f, kind, rec, take) {
    var status0 = rec.status;
    var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
    if (!Array.isArray(f.claims)) f.claims = [];
    f.claims.push({ kind: kind, id: rec.id, amount: take, at: new Date().toISOString() });
    f.claimedAmt = round2(flowClaims(f).sum);
    // 认领之后这笔钱就挂在单据上了，不再是「预收/预付」
    if (prepaidTagOf(f)) { f.prepaid = ''; f.prepaidNote = ''; f.prepaidAt = ''; }
    if (!Array.isArray(rec.settledBy)) rec.settledBy = [];
    rec.settledBy.push({ fund: f.id, at: String(f.date || '').slice(0, 7), amt: take, date: f.date });
    rec.openAmt = round2(open - take);
    if (rec.openAmt <= 0.005) {
      rec.openAmt = 0;
      rec.status = '已完成';
    }
    if (kind === 'payable') rec.paid = round2((+rec.paid || 0) + take);
    return status0;
  }

  function claimFlow(fundId, docKind, docId, amount) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废，不能认领' };
    // v68：对账单导入时已经按「本期已收/已付」冲过往来，这笔流水不能再认一次，否则余额被冲两遍
    if (f.src === 'statement' || f.source === 'statement') {
      return { ok: false, msg: '这笔流水来自对账单导入，已经冲过往来，不用再认领' };
    }
    var dir = flowDirOf(f);
    var kind = dir === 'out' ? 'payable' : 'receivable';
    if (docKind && docKind !== kind) {
      return { ok: false, msg: dir === 'out' ? '付款流水只能认到应付单' : '收款流水只能认到应收单' };
    }
    var rec = recOf(kind, docId);
    if (!rec) return { ok: false, msg: '找不到这张单据' };
    if (String(rec.status || '') === '已作废') return { ok: false, msg: '这张单据已作废' };
    if (!guardClosed(kind, rec.date, '认领')) {
      return { ok: false, msg: String(rec.date || '').slice(0, 7) + ' 已关账，先解锁再认领' };
    }
    var fc = flowClaims(f);
    var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
    var take = (amount == null) ? Math.min(fc.left, open) : Math.min(+amount || 0, fc.left, open);
    take = round2(take);
    if (!(take > 0.005)) {
      return { ok: false, msg: (fc.left <= 0.005) ? '这笔流水已经认领完了' : '这张单已经结清了' };
    }
    // status0 一定要记：演示/老数据的应收单本来就写着「已完成」，撤销时不能一律改回「处理中」
    var status0 = claimCore(f, kind, rec, take);

    // 认领跨两张记录（流水 + 单据），用 update 型撤销只能退回一边，必须自己记一条双向的
    pushUndo({ type: 'claim', mod: kind, docId: rec.id, fundId: f.id, take: take, status0: status0,
      label: '认领流水 ' + money(take) + ' → ' + (partyOf(rec) || rec.id) });
    learnHabit(f, rec);   // v48：记住「这类摘要 → 这家」，下次优先推荐
    logAudit('claim', kind, rec, { note: '流水 ' + f.id + '（' + (f.title || '') + '）认领 ' + money(take) });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: take, left: flowClaims(f).left, mod: kind, id: rec.id };
  }

  // 批量认领的「预演」：只挑有硬证据的，宁可少认也不瞎猜
  function claimPlan(month, opt) {
    opt = opt || {};
    var flows = unclaimedFlows(month, opt.dir || '');
    var items = [], skipped = [];
    flows.forEach(function (fl) {
      var t = claimTargets(fl.id);
      if (!t.ok || !t.list.length) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount, why: '找不到对得上的单据' });
        return;
      }
      var best = t.list[0];
      var whyTxt = (best.why || []).join('；');
      var nameHit = whyTxt.indexOf('流水里出现了') >= 0;
      var habitHit = whyTxt.indexOf('上次你把') >= 0;
      var exact = whyTxt.indexOf('一分不差') >= 0;
      var near = whyTxt.indexOf('相差不到') >= 0;
      var sameMonth = whyTxt.indexOf('同一个月') >= 0;
      var conf = ((nameHit || habitHit) && (exact || near)) ? 'high'
        : (exact || (habitHit && sameMonth)) ? 'mid' : '';
      if (!conf) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount,
          why: habitHit ? '按上次的认法对上了，但金额差得多，自己核一下' : '只有同月，名字和金额都对不上' });
        return;
      }
      // 同一分数有多个候选时说明证据不够排他，交给人挑
      var same = t.list.filter(function (x) { return x.score === best.score; }).length;
      if (same > 1) {
        skipped.push({ fundId: fl.id, date: fl.date, title: fl.title, amount: fl.amount, why: '有 ' + same + ' 张单一样可疑，自己挑' });
        return;
      }
      var take = round2(Math.min(t.left, best.open));
      if (!(take > 0.005)) return;
      items.push({
        fundId: fl.id, date: fl.date, title: fl.title, amount: round2(+fl.amount || 0), left: round2(t.left),
        docKind: t.kind, docId: best.id, docParty: best.party || '', docDate: best.date, docOpen: best.open,
        take: take, why: best.why || [], conf: conf, habit: habitHit
      });
    });
    var total = 0;
    items.forEach(function (x) { total += x.take; });
    return {
      month: month, items: items, count: items.length, total: round2(total),
      high: items.filter(function (x) { return x.conf === 'high'; }).length,
      skipped: skipped, skipCount: skipped.length
    };
  }

  // 批量执行（一次撤销能把整批退回去）
  function claimApplyMany(items, opt) {
    opt = opt || {};
    if (!Array.isArray(items) || !items.length) return { ok: false, msg: '没有要认领的流水', done: [] };
    var done = [], failed = [], months = {};
    items.forEach(function (it) {
      var f = recOf('fund', it.fundId);
      if (!f) { failed.push({ fundId: it.fundId, msg: '找不到这笔流水' }); return; }
      if (String(f.status || '') === '已作废') { failed.push({ fundId: it.fundId, msg: '流水已作废' }); return; }
      var kind = flowDirOf(f) === 'out' ? 'payable' : 'receivable';
      var rec = recOf(kind, it.docId);
      if (!rec) { failed.push({ fundId: it.fundId, msg: '找不到单据' }); return; }
      if (String(rec.status || '') === '已作废') { failed.push({ fundId: it.fundId, msg: '单据已作废' }); return; }
      if (!guardClosed(kind, rec.date, '认领')) { failed.push({ fundId: it.fundId, msg: String(rec.date || '').slice(0, 7) + ' 已关账' }); return; }
      var fc = flowClaims(f);
      var open = rec.openAmt == null ? (+rec.amount || 0) : (+rec.openAmt || 0);
      var take = round2(Math.min((+it.take || fc.left), fc.left, open));
      if (!(take > 0.005)) { failed.push({ fundId: it.fundId, msg: '已经认领完 / 单据已结清' }); return; }
      var status0 = claimCore(f, kind, rec, take);
      learnHabit(f, rec);
      months[String(rec.date || '').slice(0, 7)] = 1;
      done.push({ fundId: f.id, mod: kind, docId: rec.id, take: take, status0: status0, party: partyOf(rec) || '' });
    });
    if (done.length) {
      var total = 0;
      done.forEach(function (x) { total += x.take; });
      pushUndo({ type: 'claimBatch', list: done, label: '批量认领 ' + done.length + ' 笔 ' + money(round2(total)) });
      logAudit('claimBatch', 'fund', null, { note: '批量认领 ' + done.length + ' 笔，合计 ' + money(round2(total)) });
      rebuildMonths();
      rebuildRecvPaySeries();
      Object.keys(months).forEach(function (m) { syncCollected(m); });
      save(true);
    }
    var sum = 0;
    done.forEach(function (x) { sum += x.take; });
    return { ok: done.length > 0, done: done, count: done.length, total: round2(sum), failed: failed };
  }

  function unclaimFlow(fundId, docKind, docId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    var kind = docKind || 'receivable';
    var rec = recOf(kind, docId);
    if (!rec) return { ok: false, msg: '找不到这张单据' };
    var claims = Array.isArray(f.claims) ? f.claims : [];
    var idx = -1;
    for (var i = claims.length - 1; i >= 0; i--) {
      if (claims[i].id === docId) { idx = i; break; }
    }
    if (idx < 0) return { ok: false, msg: '这笔流水没有认领过这张单' };
    var c = claims[idx];
    var status0 = rec.status;
    claims.splice(idx, 1);
    f.claimedAmt = round2(flowClaims(f).sum);
    var amt = +c.amount || 0;
    var sb = Array.isArray(rec.settledBy) ? rec.settledBy : [];
    for (var j = sb.length - 1; j >= 0; j--) {
      if (sb[j].fund === f.id && Math.abs((+sb[j].amt || 0) - amt) < 0.005) { sb.splice(j, 1); break; }
    }
    rec.settledBy = sb;
    rec.openAmt = round2((rec.openAmt == null ? 0 : +rec.openAmt || 0) + amt);
    if (rec.openAmt > 0.005 && rec.status === '已完成') rec.status = '处理中';
    if (kind === 'payable') rec.paid = round2(Math.max(0, (+rec.paid || 0) - amt));

    pushUndo({ type: 'unclaim', mod: kind, docId: rec.id, fundId: f.id, take: amt, status0: status0,
      label: '撤销认领 ' + money(amt) });
    logAudit('unclaim', kind, rec, { note: '撤销流水 ' + f.id + ' 的认领 ' + money(amt) });
    rebuildMonths();
    rebuildRecvPaySeries();
    syncCollected(String(rec.date || '').slice(0, 7));
    save(true);
    return { ok: true, take: amt };
  }

  // 当月台账与单据的挂接情况（给「钱在哪」用）
  function claimSummary(month) {
    // v68：对账单导入生成的实收/实付已经冲过往来，不能算进「没挂单」
    var flows = monthly('fund', month).filter(function (f) {
      if (String(f.status || '') === '已作废') return false;
      if (f.src === 'statement' || f.source === 'statement') return false;
      return true;
    });
    var inAll = 0, outAll = 0, inClaimed = 0, outClaimed = 0, nIn = 0, nOut = 0;
    var list = [];
    flows.forEach(function (f) {
      var d = flowDirOf(f);
      var amt = +f.amount || 0;
      var c = flowClaims(f);
      if (d === 'out') { outAll += amt; outClaimed += c.sum; } else { inAll += amt; inClaimed += c.sum; }
      if (c.left > 0.005) {
        if (d === 'out') nOut++; else nIn++;
        list.push({ id: f.id, date: f.date, title: f.title, dir: d, amount: round2(amt), claimed: c.sum, left: c.left, count: c.list.length });
      }
    });
    list.sort(function (a, b) { return b.left - a.left; });
    return {
      month: month, label: mLabel(month),
      inAll: round2(inAll), outAll: round2(outAll),
      inClaimed: round2(inClaimed), outClaimed: round2(outClaimed),
      inLeft: round2(inAll - inClaimed), outLeft: round2(outAll - outClaimed),
      nIn: nIn, nOut: nOut, count: list.length, list: list,
      rate: (inAll + outAll) > 0.005 ? Math.round((inClaimed + outClaimed) / (inAll + outAll) * 1000) / 10 : null
    };
  }

  /* ---------- v46：预收 / 预付（钱到了、单还没开） ----------
     以前这两个词只出现在提示文案里：认领面板会说「可能是这笔钱还没开单（预收/预付）」，
     但账上没有地方落。结果就是「现金多了、负债没多」，全落进资产负债表那行
     「平衡差额（未联动损益）」里，谁也说不清。
     现在给资金流水一个标记：prepaid = 'adv'（预收款项，负债）/ 'pfd'（预付账款，资产）。
     它的语义是「这笔钱还没挂到任何单据上，先按预收/预付挂着」——
     一旦认领到单据，标记就自动失效（不再计入预收/预付）。 */
  var PREPAID_KINDS = { adv: '预收款项', pfd: '预付账款' };

  function prepaidTagOf(f) {
    if (!f) return '';
    return (f.prepaid === 'adv' || f.prepaid === 'pfd') ? f.prepaid : '';
  }

  function markPrepaid(fundId, kind, note) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (String(f.status || '') === '已作废') return { ok: false, msg: '这笔流水已作废' };
    var k = (kind === 'pfd') ? 'pfd' : 'adv';
    var dir = flowDirOf(f);
    if (k === 'adv' && dir !== 'in') return { ok: false, msg: '只有收款流水才能记成预收（先收钱、单还没开）' };
    if (k === 'pfd' && dir !== 'out') return { ok: false, msg: '只有付款流水才能记成预付（先付钱、货还没到）' };
    var fc = flowClaims(f);
    if (fc.sum > 0.005) return { ok: false, msg: '这笔流水已经认领到单据上了，先撤销认领再记预收/预付' };
    if (prepaidTagOf(f) === k) return { ok: true, kind: k, already: true };
    var before = JSON.parse(JSON.stringify(f));
    f.prepaid = k;
    f.prepaidNote = String(note || '').trim().slice(0, 40);
    f.prepaidAt = new Date().toISOString();
    pushUndo({ type: 'update', mod: 'fund', rec: before, label: PREPAID_KINDS[k] + ' ' + (+f.amount || 0) });
    logAudit('prepaid', 'fund', f, { note: PREPAID_KINDS[k] + (note ? ('：' + note) : '') });
    rebuildMonths();
    save(true);
    return { ok: true, kind: k };
  }

  function unmarkPrepaid(fundId) {
    var f = recOf('fund', fundId);
    if (!f) return { ok: false, msg: '找不到这笔流水' };
    if (!prepaidTagOf(f)) return { ok: true, already: true };
    var before = JSON.parse(JSON.stringify(f));
    f.prepaid = '';
    f.prepaidNote = '';
    f.prepaidAt = '';
    pushUndo({ type: 'update', mod: 'fund', rec: before, label: '取消预收/预付 ' + (+f.amount || 0) });
    logAudit('prepaid', 'fund', f, { note: '取消预收/预付标记' });
    rebuildMonths();
    save(true);
    return { ok: true };
  }

  // 截至某月还挂着预收/预付的流水（已认领的不再计入）
  function prepaidBook(month) {
    var adv = 0, pfd = 0, advList = [], pfdList = [];
    (db.records.fund || []).forEach(function (f) {
      if (!live(f)) return;
      var k = prepaidTagOf(f);
      if (!k) return;
      if (String(f.date || '').slice(0, 7) > month) return;
      if (flowClaims(f).sum > 0.005) return;
      var amt = +f.amount || 0;
      if (k === 'adv') {
        adv += amt;
        advList.push({ id: f.id, date: f.date, title: f.title, party: f.party, amount: amt, note: f.prepaidNote || '' });
      } else {
        pfd += amt;
        pfdList.push({ id: f.id, date: f.date, title: f.title, party: f.party, amount: amt, note: f.prepaidNote || '' });
      }
    });
    var list = advList.concat(pfdList).sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    return {
      month: month, label: mLabel(month),
      adv: r2(adv), pfd: r2(pfd), net: r2(adv - pfd),
      advList: advList, pfdList: pfdList, list: list, count: list.length
    };
  }

  /* ---------- v46：净利润 → 现金 的桥表 ----------
     一行一行把「账面赚的」调成「卡里多的」：
       净利润
       + 折旧与摊销（不动现金的费用）
       − 应收账款增加（开单了没收到钱）
       + 应付账款增加（收到货/服务了没付钱）
       + 预收款项增加（先收钱没开单）
       − 预付账款增加（先付钱没拿货）
       = 应该增加多少现金
     与现金流量表的净额相减 = 还没解释的差额（residual）。
     自洽的账（闭环示例账套）这一行必须是 0；演示账套不是 0，界面会如实标出来。 */
  function cashBridge(month) {
    var pm = mIdx(month) > 0 ? MONTHS[mIdx(month) - 1] : '';
    function bal(k, m) { return m ? balanceOf(k, m) : 0; }
    var is = incomeStatement(month);
    var cf = cashFlow(month);
    var dbk = depreciationBreak(month);
    var dep = r2((+dbk.admin || 0) + (+dbk.cost || 0) + (+dbk.sell || 0) + (+dbk.rd || 0));
    var amort = 0;
    records('expense').forEach(function (r) {
      if (!live(r)) return;
      if (String(r.date || '').slice(0, 7) > month) return;
      if (amortOf(r) < 2) return;   // 一次性费用已经全额进了损益，不用再加回
      amort += amortShareOf(r, month);
    });
    amort = r2(amort);
    var pp = prepaidBook(month);
    var ppB = pm ? prepaidBook(pm) : { adv: 0, pfd: 0 };
    var dAr = r2(bal('receivable', month) - bal('receivable', pm));
    var dAp = r2(bal('payable', month) - bal('payable', pm));
    var dAdv = r2(pp.adv - ppB.adv);
    var dPfd = r2(pp.pfd - ppB.pfd);
    // 项目名跟着方向走：应收减少 / 应付减少时写「加」，免得出现「加：应付账款增加 −¥62,400」这种读起来别扭的行
    function adjName(upWord, downWord, d) { return (d > 0 ? upWord : (d < 0 ? downWord : upWord)); }
    var terms = [
      { k: 'net', name: '净利润', amount: r2(is.netProfit), note: '利润表' },
      { k: 'dep', name: '加：折旧与摊销', amount: r2(dep + amort), note: '不动现金的费用（折旧 ' + num(dep) + ' / 摊销 ' + num(amort) + '）' },
      { k: 'ar', name: adjName('减：应收账款增加', '加：应收账款减少', dAr), amount: r2(-dAr), note: dAr >= 0 ? '开单了还没收到钱' : '这个月收回来的比开单多' },
      { k: 'ap', name: adjName('加：应付账款增加', '减：应付账款减少', dAp), amount: dAp, note: dAp >= 0 ? '收到货/服务了还没付钱' : '这个月付出去的比欠的多' },
      { k: 'adv', name: adjName('加：预收款项增加', '减：预收款项减少', dAdv), amount: dAdv, note: '先收钱、单还没开' },
      { k: 'pfd', name: adjName('减：预付账款增加', '加：预付账款减少', dPfd), amount: r2(-dPfd), note: '先付钱、货还没到' }
    ];
    var total = 0;
    terms.forEach(function (t) { total += t.amount; });
    total = r2(total);
    var cashNet = r2(cf.net);
    var residual = r2(cashNet - total);
    return {
      month: month, label: mLabel(month), prevMonth: pm,
      terms: terms, total: total, cashNet: cashNet, residual: residual,
      balanced: Math.abs(residual) < 1,
      note: Math.abs(residual) < 1
        ? '每一分钱都能对上：账面赚的经过这几项调整，正好等于卡里多的。'
        : '还差 ' + num(Math.abs(residual)) + ' 对不上：说明有损益没在这几项里落地（例如期初余额、税金、固定资产、跨期挂账）。账越自洽，这个数越接近 0。'
    };
  }

  /* ---------- v46：闭环示例账套 ----------
     演示账套的 462 笔流水是各模块独立造的，跟单据没有对应关系，
     所以「净利润 → 现金」永远配不平（v44 实测：差额 31 万）。
     这里造一套小而自洽的账：3 个月、2 个客户、1 个供应商，
     每笔收款都认到具体的应收单上，预收/预付各一笔，
     桥表 residual 必须是 0 —— 用来看「配平长什么样」，也是自测基准。 */
  function newLoopBook(name) {
    var nm = String(name || '').trim() || '闭环示例（桥表能配平）';
    newBook(nm);
    var M = ['2026-06', '2026-07', '2026-08'];
    db.meta.bookStart = M[0];
    db.meta.dataEnd = M[2];
    db.meta.demo = false;
    db.meta.seeded = true;
    db.settings.brand = '单机版 · 闭环示例';
    db.settings.demo = false;
    db.opening = { cash: 100000, bank: 100000, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };
    db.reports = { capitalReserve: 0, surplusReserve: 0, equity: 100000, taxRate: 0 };
    var opt = { batch: true };
    function put(k, rec) { return addRecord(k, rec, opt); }
    var C = '凯达贸易', C2 = '新元科技', S = '恒盛材料';
    // 6 月
    put('receivable', { date: '2026-06-05', party: C, title: '6 月货款', amount: 60000, dueDate: '2026-06-30' });
    put('income', { date: '2026-06-05', party: C, title: '6 月货款', amount: 60000, actualIn: 50000, collected: 50000 });
    put('cost', { date: '2026-06-20', party: S, title: '原材料', pool: '直接材料', amount: 30000 });
    put('payable', { date: '2026-06-20', party: S, title: '原材料款', amount: 30000, dueDate: '2026-07-20' });
    put('expense', { date: '2026-06-28', title: '房租', budgetItem: '管理费用', amount: 8000, actualOut: 8000 });
    // 7 月
    put('receivable', { date: '2026-07-05', party: C, title: '7 月货款', amount: 80000, dueDate: '2026-07-31' });
    put('income', { date: '2026-07-05', party: C, title: '7 月货款', amount: 80000, actualIn: 80000, collected: 80000 });
    put('cost', { date: '2026-07-20', party: S, title: '原材料', pool: '直接材料', amount: 40000 });
    var p7 = put('payable', { date: '2026-07-20', party: S, title: '原材料款', amount: 40000, dueDate: '2026-08-20' });
    put('expense', { date: '2026-07-28', title: '房租', budgetItem: '管理费用', amount: 10000, actualOut: 10000 });
    var f7 = put('fund', { date: '2026-07-25', title: '付 恒盛材料 货款', party: S, amount: 10000 });
    // 8 月
    put('receivable', { date: '2026-08-05', party: C2, title: '8 月货款', amount: 90000, dueDate: '2026-08-31' });
    put('income', { date: '2026-08-05', party: C2, title: '8 月货款', amount: 90000, actualIn: 60000, collected: 60000 });
    put('cost', { date: '2026-08-20', party: S, title: '原材料', pool: '直接材料', amount: 45000 });
    var p8 = put('payable', { date: '2026-08-20', party: S, title: '原材料款', amount: 45000, dueDate: '2026-09-20' });
    put('expense', { date: '2026-08-28', title: '房租', budgetItem: '管理费用', amount: 12000, actualOut: 12000 });
    var f8 = put('fund', { date: '2026-08-22', title: '付 恒盛材料 货款', party: S, amount: 45000 });
    var adv = put('fund', { date: '2026-08-26', title: '预收 华兴包装 定金', party: '华兴包装', amount: 20000 });
    var pfd = put('fund', { date: '2026-08-27', title: '预付 恒盛材料 定金', party: S, amount: 15000 });
    // 认领：把「实收 · 6 月货款」等自动生成的收款流水挂到对应应收单上
    function claimBySource(kind, month, party) {
      var docs = (db.records[kind] || []).filter(function (r) { return String(r.date || '').slice(0, 7) === month && r.party === party; });
      var doc = docs[0];
      if (!doc) return;
      var fund = (db.records.fund || []).filter(function (f) {
        return f.source === 'income' && String(f.date || '').slice(0, 7) === month && (!f.claims || !f.claims.length);
      })[0];
      if (!fund) return;
      claimFlow(fund.id, kind, doc.id, null, month === '2026-06');
    }
    claimBySource('receivable', '2026-06', C);
    claimBySource('receivable', '2026-07', C);
    claimBySource('receivable', '2026-08', C2);
    if (f7 && p7) claimFlow(f7.id, 'payable', p7.id, 10000, true);
    if (f8 && p8) claimFlow(f8.id, 'payable', p8.id, 45000, true);
    if (adv) markPrepaid(adv.id, 'adv', '华兴包装定金');
    if (pfd) markPrepaid(pfd.id, 'pfd', '恒盛材料定金');
    // v78：演示账套全部走 put()（batch:true），逐条重算与落盘被跳过 —— 这里一次补齐。
    afterBatch();
    undoStack = [];
    return { ok: true, book: curBook, name: nm, months: M, bridge: cashBridge(M[2]) };
  }


  /* ---------- v50：关账前自动体检 ----------
     把「月底该查的都查一遍」做成一个函数：每项给 通过 / 待确认(warn) / 不过(fail) + 一句话 + 去哪改 */
  function _cashOf(month) {
    var bs = balanceSheet(month) || {};
    var row = (bs.assets || []).filter(function (a) { return String(a.label || '').indexOf('货币资金') >= 0; })[0];
    if (!row) return 0;
    if (typeof row.value === 'number') return row.value;
    return parseFloat(String(row.value || '').replace(/[,\s¥]/g, '')) || 0;
  }
  function _overdueOf(kind, month) {
    var rows = openBook(kind, month) || [], amt = 0, n = 0;
    rows.forEach(function (r) {
      var od = overdueInfo(r, month);
      if (od && od.overdue) { amt += (+r.openAmt || 0); n++; }
    });
    return { amt: r2(amt), n: n };
  }
  function _monthDocs(month) {
    var n = 0;
    MODULES.forEach(function (x) {
      if (x.k === 'overview') return;
      n += (monthly(x.k, month) || []).filter(live).length;
    });
    return n;
  }

  /* ---------- v51：体检开药 ----------
     体检把问题查出来之后，「下一步做什么」也要给出来：
     能算的算出清单（逾期该催谁），能一键做的直接做（计提折旧、自动认领）。 */
  // ===== v54：该付名单 =====
  // 应收那边我们追着别人要；应付这边反过来 —— 欠着的钱拖久了会被断供、涨价、扣信用。
  // 按供应商聚合，给出「先付谁」的顺序：逾期最久 → 快到期的 → 金额大的。
  function payList(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var soonDays = +(opt.soonDays != null ? opt.soonDays : 7);
    var asOf = String(opt.asOf || _refDate(m));
    var by = {}, order = [];
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填供应商）';
      if (!by[p]) { by[p] = { party: p, openAmt: 0, cnt: 0, maxDays: 0, minLeft: null, dueDate: '', minDue: '', payId: '' }; order.push(p); }
      var x = by[p];
      x.openAmt = round2(x.openAmt + v);
      x.cnt++;
      var od = 0, left = null;
      try { var info = overdueInfo(r, m); od = +(info.overdue || 0); left = (info.notDue ? +info.leftDays : 0); } catch (e) { od = 0; left = null; }
      if (od > x.maxDays) { x.maxDays = od; x.payId = r.id; x.dueDate = String(r.dueDate || '').slice(0, 10); }
      if (left != null && (x.minLeft == null || left < x.minLeft)) { x.minLeft = left; x.minDue = String(r.dueDate || '').slice(0, 10); }
    });
    // 付款历史：settledBy 里 pay 条目的最近日期与次数
    var pays = {};
    (db.records.payable || []).forEach(function (r) {
      if (!live(r)) return;
      var p = partyOf(r) || '';
      if (!p) return;
      (r.settledBy || []).forEach(function (sb) {
        if (!sb || sb.collect) return;
        var d = String(sb.date || sb.at || '').slice(0, 10);
        var y = pays[p] || (pays[p] = { n: 0, last: '' });
        y.n++;
        if (d && d > y.last) y.last = d;
      });
    });
    var list = [];
    order.forEach(function (p) {
      var x = by[p];
      var kind = '', level = '';
      if (x.maxDays > 0) { kind = 'overdue'; level = 'bad'; }
      else if (x.minLeft != null && x.minLeft <= soonDays) { kind = 'soon'; level = 'warn'; }
      else { kind = 'later'; level = 'ok'; }
      var y = pays[p] || { n: 0, last: '' };
      list.push({
        party: p, openAmt: x.openAmt, cnt: x.cnt,
        maxDays: x.maxDays, minLeft: x.minLeft, dueDate: x.dueDate || x.minDue,
        paidTimes: y.n, lastPay: y.last, kind: kind, level: level,
        payId: x.payId,
        why: kind === 'overdue' ? ('已逾期 ' + x.maxDays + ' 天没付')
           : kind === 'soon' ? ('还有 ' + (x.minLeft == null ? 0 : x.minLeft) + ' 天到期')
           : '还不用急'
      });
    });
    list.sort(function (a, b) {
      var rank = { bad: 0, warn: 1, ok: 2 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      if (a.level === 'bad') return b.maxDays - a.maxDays;
      if (a.level === 'warn') return (a.minLeft == null ? 99 : a.minLeft) - (b.minLeft == null ? 99 : b.minLeft);
      return b.openAmt - a.openAmt;
    });
    var overdue = 0, overdueAmt = 0, soon = 0, soonAmt = 0, amount = 0;
    list.forEach(function (x) {
      amount += x.openAmt;
      if (x.kind === 'overdue') { overdue++; overdueAmt += x.openAmt; }
      if (x.kind === 'soon') { soon++; soonAmt += x.openAmt; }
    });
    return {
      month: m, label: mLabel(m), asOf: asOf, soonDays: soonDays,
      list: list, count: list.length, amount: round2(amount),
      overdue: overdue, overdueAmount: round2(overdueAmt),
      soon: soon, soonAmount: round2(soonAmt)
    };
  }

  // ===== v55：供应商账期 + 一周付款计划 =====
  // 「该付名单」回答先付谁；付款计划回答「这一周，哪天付谁、付多少」。
  // 到期日优先用应付单自己填的 dueDate；没填的，只在供应商设了账期时才推算（日期 + 账期天数），
  // 没设账期就老实说「没定到期日」—— 不替老板猜。
  function payTermsAll() {
    var t = (db.settings && db.settings.payTerms) || {};
    var out = {};
    Object.keys(t).forEach(function (k) { out[k] = +t[k]; });
    return out;
  }
  function payTermOf(party) {
    var t = (db.settings && db.settings.payTerms) || {};
    var v = t[String(party || '')];
    return (v == null || v === '') ? null : +v;
  }
  function setPayTerm(party, days) {
    var p = String(party || '').trim();
    if (!p) return false;
    var d = (days == null || days === '') ? null : Math.round(+days);
    if (d != null && (isNaN(d) || d < 0 || d > 365)) return false;
    if (!db.settings) db.settings = {};
    db.settings.payTerms = db.settings.payTerms || {};
    if (d == null) delete db.settings.payTerms[p];
    else db.settings.payTerms[p] = d;
    save();
    return true;
  }

  /* v68：客户账期（应收侧对称物）
     以前只有供应商账期，应收单的到期日在表单里还是隐藏字段 —— 于是「账期」这个概念
     在应收侧根本不存在，逾期只能回落到开单日，对账单导入的应收当月就被判成逾期。
     这里把客户账期补上：导入对账单时按「期末日 + 账期」写 dueDate，下月带出时也不用重填。 */
  function custTermsAll() {
    var t = (db.settings && db.settings.custTerms) || {};
    var out = {};
    Object.keys(t).forEach(function (k) { out[k] = +t[k]; });
    return out;
  }
  function custTermOf(party) {
    var t = (db.settings && db.settings.custTerms) || {};
    var v = t[String(party || '')];
    return (v == null || v === '') ? null : +v;
  }
  function setCustTerm(party, days) {
    var p = String(party || '').trim();
    if (!p) return false;
    var d = (days == null || days === '') ? null : Math.round(+days);
    if (d != null && (isNaN(d) || d < 0 || d > 365)) return false;
    if (!db.settings) db.settings = {};
    db.settings.custTerms = db.settings.custTerms || {};
    if (d == null) delete db.settings.custTerms[p];
    else db.settings.custTerms[p] = d;
    save();
    return true;
  }
  function _addDays(dateStr, n) {
    var ts = Date.parse(String(dateStr || '').slice(0, 10) + 'T00:00:00Z');
    if (isNaN(ts)) return '';
    return new Date(ts + (+n || 0) * 864e5).toISOString().slice(0, 10);
  }
  function _dow(dateStr) {
    var ts = Date.parse(String(dateStr || '').slice(0, 10) + 'T00:00:00Z');
    if (isNaN(ts)) return '';
    return '周' + '日一二三四五六'.charAt(new Date(ts).getUTCDay());
  }
  /* 一笔应付的「到期日」：优先单子自己填的；没填且供应商设了账期，才按 开单日 + 账期 推算。 */
  function _payDueOf(r) {
    var due = String(r.dueDate || '').slice(0, 10);
    if (due) return { due: due, derived: false, term: null };
    var p = partyOf(r) || '';
    var term = payTermOf(p);
    if (term != null && r.date) {
      var d = _addDays(r.date, term);
      if (d) return { due: d, derived: true, term: term };
    }
    return { due: '', derived: false, term: term };
  }

  /* 一周付款计划：按「到期日」把未付应付摊到具体某天。
     - 到期日已过的 → 马上付（overdue）
     - 落在 asOf..asOf+horizon-1 的 → 按天分组（days）
     - 更远的 → 以后再说（later）
     - 没填到期日、供应商也没设账期的 → 排不进计划（noDue），不瞎猜 */
  function payPlan(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var daysN = Math.max(1, Math.min(31, Math.round(+(opt.days != null ? opt.days : 7))));
    var asOf = String(opt.asOf || _refDate(m)).slice(0, 10);
    var endDate = _addDays(asOf, daysN);
    var overdue = { count: 0, amount: 0, list: [] };
    var later = { count: 0, amount: 0 };
    var noDue = { count: 0, amount: 0 };
    var buckets = {};
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填供应商）';
      var dd = _payDueOf(r);
      var due = dd.due, derived = dd.derived, term = dd.term;
      var item = {
        id: r.id, party: p, title: String(r.title || r.note || '').slice(0, 40),
        base: String(r.date || '').slice(0, 10), amount: round2(v),
        due: due, derived: derived, term: term
      };
      if (!due) {
        item.why = '没填到期日、供应商也没设账期';
        noDue.count++; noDue.amount += item.amount; return;
      }
      if (due < asOf) {
        item.why = '到期日 ' + due + ' 已经过了';
        overdue.list.push(item); overdue.count++; overdue.amount += item.amount; return;
      }
      if (due < endDate) {
        item.why = derived ? ('按账期 ' + term + ' 天，' + item.base + ' 起算') : ('约定 ' + due + ' 付款');
        var b = buckets[due] || (buckets[due] = { date: due, dow: _dow(due), list: [], amount: 0, count: 0 });
        b.list.push(item); b.count++; b.amount = round2(b.amount + item.amount); return;
      }
      item.why = '到期日 ' + due + ' 在本周之后';
      later.count++; later.amount += item.amount;
    });
    var days = Object.keys(buckets).sort().map(function (k) { return buckets[k]; });
    days.forEach(function (b) { b.list.sort(function (a, c) { return c.amount - a.amount; }); });
    overdue.list.sort(function (a, c) { return (a.due < c.due ? -1 : a.due > c.due ? 1 : c.amount - a.amount); });
    var weekCount = 0, weekAmount = 0;
    days.forEach(function (b) { weekCount += b.count; weekAmount += b.amount; });
    var total = round2(overdue.amount + later.amount + noDue.amount + weekAmount);
    return {
      month: m, label: mLabel(m), asOf: asOf, horizon: daysN, endDate: endDate,
      overdue: { count: overdue.count, amount: round2(overdue.amount), list: overdue.list },
      days: days, weekCount: weekCount, weekAmount: round2(weekAmount),
      later: { count: later.count, amount: round2(later.amount) },
      noDue: { count: noDue.count, amount: round2(noDue.amount) },
      count: overdue.count + weekCount + later.count + noDue.count,
      amount: total
    };
  }

  /* 付款日历：把本月的到期日铺成月历。
     格子里是「那天要付几笔、多少」；月初之前到期的算「已逾期」，下月才到期的算「下月」，
     没到期日也没账期的算「没定」—— 三类都不混进格子。 */
  function payCalendar(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var asOf = String(opt.asOf || _refDate(m)).slice(0, 10);
    var firstDate = m + '-01';
    var endDate = _monthEnd(m);
    var firstTs = Date.parse(firstDate + 'T00:00:00Z');
    var endTs = Date.parse(endDate + 'T00:00:00Z');
    var dow = (new Date(firstTs).getUTCDay() + 6) % 7;   // 0 = 周一
    var startTs = firstTs - dow * 864e5;
    var weekN = Math.ceil(((endTs - startTs) / 864e5 + 1) / 7);
    var byDate = {}, overdue = { count: 0, amount: 0, list: [] },
      after = { count: 0, amount: 0 }, unplanned = { count: 0, amount: 0 };
    var monthCount = 0, monthAmount = 0;
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填供应商）';
      var dd = _payDueOf(r);
      var item = {
        id: r.id, party: p, title: String(r.title || r.note || '').slice(0, 40),
        base: String(r.date || '').slice(0, 10), amount: round2(v),
        due: dd.due, derived: dd.derived, term: dd.term
      };
      if (!dd.due) { unplanned.count++; unplanned.amount += item.amount; return; }
      if (dd.due < firstDate) { overdue.list.push(item); overdue.count++; overdue.amount += item.amount; return; }
      if (dd.due > endDate) { after.count++; after.amount += item.amount; return; }
      (byDate[dd.due] = byDate[dd.due] || []).push(item);
      monthCount++; monthAmount += item.amount;
    });
    overdue.list.sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : b.amount - a.amount; });
    var refTs = Date.parse(asOf + 'T00:00:00Z');
    var cells = [], weeks = [];
    for (var i = 0; i < weekN * 7; i++) {
      var ts = startTs + i * 864e5;
      var date = new Date(ts).toISOString().slice(0, 10);
      var inMonth = date >= firstDate && date <= endDate;
      var items = (byDate[date] || []).slice().sort(function (a, b) { return b.amount - a.amount; });
      var amt = 0;
      items.forEach(function (x) { amt += x.amount; });
      var level = '';
      if (inMonth && items.length) level = ts < refTs ? 'bad' : (ts < refTs + 7 * 864e5 ? 'warn' : 'ok');
      var cell = {
        date: date, day: +date.slice(8, 10), inMonth: inMonth,
        dow: (new Date(ts).getUTCDay() + 6) % 7,
        items: items, count: items.length, amount: round2(amt), level: level,
        isToday: date === new Date().toISOString().slice(0, 10)
      };
      cells.push(cell);
      if (i % 7 === 0) { weeks.push({ cells: [], amount: 0, count: 0 }); }
      var w = weeks[weeks.length - 1];
      w.cells.push(cell); w.amount = round2(w.amount + cell.amount); w.count += cell.count;
    }
    return {
      month: m, label: mLabel(m), asOf: asOf, firstDate: firstDate, endDate: endDate,
      weeks: weeks, cells: cells, weekCount: weekN,
      monthCount: monthCount, monthAmount: round2(monthAmount),
      overdue: { count: overdue.count, amount: round2(overdue.amount), list: overdue.list },
      after: { count: after.count, amount: round2(after.amount) },
      unplanned: { count: unplanned.count, amount: round2(unplanned.amount) }
    };
  }

  // ===== v53：该催名单 =====
  // 承诺回款管的是「答应过、没兑现」；这里管另一半 ——「欠着、但我一直没开口」。
  // 两种该催：①逾期够久、一次都没催过（never）②催过，但距上次催收已经很久（stale）。
  function chaseList(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var gap = +(opt.gapDays != null ? opt.gapDays : 30);
    var asOf = String(opt.asOf || _refDate(m));
    var by = {}, order = [];
    openBook('receivable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填客户）';
      if (!by[p]) { by[p] = { party: p, openAmt: 0, cnt: 0, maxDays: 0, arId: '', arDate: '' }; order.push(p); }
      var x = by[p];
      x.openAmt = round2(x.openAmt + v);
      x.cnt++;
      var od = 0;
      try { od = +(overdueInfo(r, m).overdue || 0); } catch (e) { od = 0; }
      if (od > x.maxDays) { x.maxDays = od; x.arId = r.id; x.arDate = String(r.date || '').slice(0, 10); }
    });
    var rounds = {}, lastAt = {};
    (db.records.collect || []).forEach(function (c) {
      if (!live(c) || !isDunningRec(c)) return;   // v68：回款不算催收轮次
      var ar = (db.records.receivable || []).filter(function (x) { return x.id === c.recId; })[0];
      var p = String(c.party || c.customer || '').trim() || (ar ? (partyOf(ar) || '') : '');
      if (!p) return;
      rounds[p] = (+rounds[p] || 0) + 1;
      var d = String(c.date || '').slice(0, 10);
      if (d && (!lastAt[p] || d > lastAt[p])) lastAt[p] = d;
    });
    var list = [];
    order.forEach(function (p) {
      var x = by[p];
      var rn = rounds[p] || 0;
      var last = lastAt[p] || '';
      var since = last ? _dateDiff(last, asOf) : null;
      var kind = '', level = '';
      if (rn === 0 && x.maxDays >= gap) { kind = 'never'; level = 'bad'; }
      else if (rn > 0 && x.maxDays > 0 && since != null && since >= gap) { kind = 'stale'; level = 'warn'; }
      if (!kind) return;
      list.push({
        party: p, openAmt: x.openAmt, cnt: x.cnt, maxDays: x.maxDays,
        rounds: rn, lastCollect: last, daysSince: since, kind: kind, level: level,
        arId: x.arId, arDate: x.arDate,
        why: kind === 'never' ? ('逾期 ' + x.maxDays + ' 天，一次都还没催过')
           : ('逾期 ' + x.maxDays + ' 天，上次催收是 ' + last + '（' + since + ' 天前）')
      });
    });
    list.sort(function (a, b) {
      var rank = { bad: 0, warn: 1 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      if (a.maxDays !== b.maxDays) return b.maxDays - a.maxDays;
      return b.openAmt - a.openAmt;
    });
    var never = 0, neverAmt = 0, stale = 0, staleAmt = 0, amount = 0;
    list.forEach(function (x) {
      amount += x.openAmt;
      if (x.kind === 'never') { never++; neverAmt += x.openAmt; }
      else { stale++; staleAmt += x.openAmt; }
    });
    return {
      month: m, label: mLabel(m), gapDays: gap, asOf: asOf,
      list: list, count: list.length, amount: round2(amount),
      never: never, neverAmount: round2(neverAmt),
      stale: stale, staleAmount: round2(staleAmt)
    };
  }

  // ===== v52：承诺回款跟踪 =====
  // 「催收记录里写了承诺日」不等于「客户会还」。这里把承诺过、但对应客户还有未收余额的挑出来，
  // 按承诺日跟参照日比：过期 = 该再催 / 今天到期 = 今天就得问 / 一周内 = 先打个预防针。
  // 参照日默认真实今天（截图与使用都是「今天该干什么」），测试传 opt.asOf 固定下来。
  // 参照日：账套数据可能「只到上个月」，这时候拿真实今天去比会得到「过期 157 天」这种吓人的数，
  // 所以取 min(今天, 当月末) —— 看当月就是今天，看历史月就是那个月的月末。
  function _monthEnd(month) {
    var y = +String(month).slice(0, 4), mm = +String(month).slice(5, 7);
    if (!y || !mm) return String(month) + '-28';
    var d = new Date(Date.UTC(y, mm, 0));
    return String(month) + '-' + (d.getUTCDate() < 10 ? '0' : '') + d.getUTCDate();
  }
  function _refDate(month) {
    var today = new Date().toISOString().slice(0, 10);
    var end = _monthEnd(month);
    return today < end ? today : end;
  }
  function _dateDiff(from, to) {
    var x = Date.parse(String(from || '').slice(0, 10) + 'T00:00:00Z');
    var y = Date.parse(String(to || '').slice(0, 10) + 'T00:00:00Z');
    if (isNaN(x) || isNaN(y)) return 0;
    return Math.round((y - x) / 864e5);
  }
  function promiseList(month, opt) {
    opt = opt || {};
    var m = month || DATA_END;
    var asOf = String(opt.asOf || _refDate(m));
    var openBy = {};
    openBook('receivable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var p = partyOf(r) || '（未填客户）';
      openBy[p] = round2((+openBy[p] || 0) + v);
    });
    var rounds = {}, latest = {}, order = [];
    (db.records.collect || []).forEach(function (c) {
      if (!live(c)) return;
      var ar = (db.records.receivable || []).filter(function (x) { return x.id === c.recId; })[0];
      var p = String(c.party || c.customer || '').trim() || (ar ? (partyOf(ar) || '') : '');
      if (!p) return;
      rounds[p] = (+rounds[p] || 0) + 1;
      var pd = String(c.promiseDate || '').slice(0, 10);
      if (!pd) return;
      if (!latest[p]) { order.push(p); }
      if (!latest[p] || pd >= latest[p].promiseDate) {
        latest[p] = { promiseDate: pd, collectId: c.id, targetAmt: round2(+c.targetAmt || +c.amount || 0),
                      at: String(c.date || '').slice(0, 10), arId: c.recId || (ar ? ar.id : '') };
      }
    });
    var list = [];
    order.forEach(function (p) {
      var pf = latest[p];
      if (!pf) return;
      var open = +openBy[p] || 0;
      if (open <= 0.005) return;                 // 已经收齐了，不用再盯
      var days = _dateDiff(pf.promiseDate, asOf); // >0 已过期 N 天；0 = 今天到期；<0 还有 N 天
      var level = days > 0 ? 'bad' : (days === 0 ? 'today' : (days >= -7 ? 'soon' : 'plan'));
      list.push({
        party: p, promiseDate: pf.promiseDate, days: days, level: level,
        openAmt: round2(open), rounds: rounds[p] || 1, targetAmt: pf.targetAmt,
        collectId: pf.collectId, arId: pf.arId, lastAt: pf.at,
        why: days > 0 ? ('承诺 ' + pf.promiseDate + ' 回款，过期 ' + days + ' 天还没到账')
           : days === 0 ? ('今天就是承诺的回款日')
           : ('还有 ' + (-days) + ' 天到承诺日')
      });
    });
    list.sort(function (a, b) {
      var rank = { bad: 0, today: 1, soon: 2, plan: 3 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      if (a.level === 'bad') return b.days - a.days;
      return a.days - b.days;
    });
    var broken = 0, brokenAmt = 0, todayN = 0, soonN = 0, amount = 0;
    list.forEach(function (x) {
      amount += x.openAmt;
      if (x.level === 'bad') { broken++; brokenAmt += x.openAmt; }
      if (x.level === 'today') todayN++;
      if (x.level === 'soon') soonN++;
    });
    return {
      month: m, label: mLabel(m), asOf: asOf,
      list: list, count: list.length,
      amount: round2(amount), broken: broken, brokenAmount: round2(brokenAmt),
      today: todayN, soon: soonN
    };
  }

  /* v68：collect 表里混着两种东西 —— 真的催收动作（logDunning：金额 0、带轮次、recId 指向应收）
     和回款（对账单「本期已收」或批量回款：recovered > 0）。判断「催过没有」只能用前者。 */
  function isDunningRec(c) {
    if (!c) return false;
    if ((+c.recovered || 0) > 0.005) return false;
    if (c.src === 'statement' || c.src === 'stmtOpen') return false;
    if (String(c.round || '') === '对账') return false;
    return true;
  }
  function dunningList(month, opt) {
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    opt = opt || {};
    var minDays = opt.minDays != null ? +opt.minDays : 30;
    if (!m) return { month: '', list: [], count: 0, amount: 0, bad: 0, noAction: 0, total: 0 };
    var cols = (db.records.collect || []).filter(live);
    // v68：collect 表里混着两种东西 —— 真的催收动作（logDunning，金额 0、带轮次）
    // 和回款（对账单「本期已收」或批量回款，recovered > 0）。以前不分，
    // 结果「刚收过款」被当成「刚催过」，noAction 永远 false、该催名单直接把这家降级。
    var dunCols = cols.filter(isDunningRec);
    var paidCols = cols.filter(function (c) { return !isDunningRec(c); });
    var rows = [];
    openBook('receivable', m).forEach(function (r) {
      var od = overdueInfo(r, m);
      if (!od.valid || !od.overdue) return;
      var who = partyOf(r) || '';
      var key = normParty(who);
      var tr0 = transitOf(r);
      if (tr0 > 0.005 && round2((+r.openAmt || 0) - tr0) <= 0.005) return;   // 全额在途：先别催
      var my = dunCols.filter(function (c) { return normParty(c.party || '') === key; });
      var paid = paidCols.filter(function (c) { return normParty(c.party || '') === key; });
      var last = my.map(function (c) { return String(c.date || ''); }).filter(Boolean).sort().pop() || '';
      var promise = my.map(function (c) { return String(c.promiseDate || ''); }).filter(Boolean).sort().pop() || '';
      var paidAmt = r2(paid.reduce(function (a, c) { return a + (+c.recovered || 0); }, 0));
      var paidLast = paid.map(function (c) { return String(c.date || ''); }).filter(Boolean).sort().pop() || '';
      var days = od.overdue;
      var noAction = !last;
      var level = (days >= 90 || (noAction && days >= minDays)) ? 'bad' : (days >= minDays ? 'warn' : 'info');
      var why = days >= 90 ? ('逾期 ' + days + ' 天，通常该走催收或核销了')
        : (noAction ? ('逾期 ' + days + ' 天，还没记过一次催收') : ('最近一次催收 ' + last));
      if (paidAmt > 0.005) why += '；已回款 ' + money(paidAmt) + (paidLast ? '（' + paidLast + '）' : '');
      if (tr0 > 0.005) why += '；其中 ' + money(tr0) + ' 已在途（客户说已付、还没到账）';
      rows.push({
        id: r.id, party: who, date: String(r.date || ''), dueDate: String(r.dueDate || ''),
        amount: r2(+r.amount || 0), open: r2(+r.openAmt || 0), transit: tr0, days: days,
        lastCollect: last, promiseDate: promise, rounds: my.length, noAction: noAction,
        paidAmt: paidAmt, paidLast: paidLast,
        level: level, why: why
      });
    });
    rows.sort(function (a, b) { return (b.days - a.days) || (b.open - a.open); });
    var amount = r2(rows.reduce(function (a, x) { return a + x.open; }, 0));
    var bad = rows.filter(function (x) { return x.level === 'bad'; }).length;
    var noAction = rows.filter(function (x) { return x.noAction; }).length;
    return {
      month: m, label: m ? mLabel(m) : '', minDays: minDays,
      list: rows, count: rows.length, amount: amount, bad: bad, noAction: noAction,
      badAmount: r2(rows.filter(function (x) { return x.level === 'bad'; }).reduce(function (a, x) { return a + x.open; }, 0))
    };
  }
  // 记一次催收（不冲销任何余额：amount 记 0，只留催收痕迹 + 承诺回款日）
  function logDunning(arId, opt) {
    opt = opt || {};
    var ar = recOf('receivable', arId);
    if (!ar) return { ok: false, msg: '找不到这张应收单' };
    if (ar.status === '已作废') return { ok: false, msg: '这张单已作废' };
    var m = String(opt.month || ar.date || '').slice(0, 7) || DATA_END;
    if (isClosed(m) && !opt.force) return { ok: false, msg: mLabel(m) + ' 已关账，先解锁再记催收' };
    var dt = opt.date || (m + '-28');
    var rec = addRecord('collect', {
      date: dt, title: '催收 · ' + (partyOf(ar) || '客户'),
      party: partyOf(ar) || '', amount: 0, recovered: 0,
      round: opt.round || '第1轮', promiseDate: opt.promiseDate || '',
      targetAmt: r2(+ar.openAmt || +ar.amount || 0), recId: ar.id,
      note: opt.note || ''
    });
    if (!rec) return { ok: false, msg: '记录没写进去（可能这个月已关账）' };
    logAudit('dunning', 'collect', rec, { arId: ar.id });
    return { ok: true, rec: rec, id: rec.id };
  }
  // 体检 → 可执行动作（只给「不通过 / 待确认」的项出方子）
  function closeActions(month) {
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    var c = closeCheck(m);
    var dun = m ? dunningList(m, { minDays: 30 }) : { count: 0, bad: 0, noAction: 0, amount: 0 };
    var out = [];
    function push(key, name, kind, label, count, amount, tone, note) {
      out.push({ key: key, name: name, kind: kind, label: label, count: count || 0, amount: r2(amount || 0), tone: tone || 'warn', note: note || '' });
    }
    c.items.forEach(function (it) {
      if (it.sev === 'ok') return;
      if (it.key === 'dep' && it.sev !== 'ok') {
        var p = depreciationPending(m);
        push('dep', '固定资产折旧', 'depreciate', '一键计提本月折旧', p.length, p.reduce(function (a, x) { return a + (+x.amount || 0); }, 0), 'warn', '提完利润才是真的，也只动这一项');
      } else if (it.key === 'claims') {
        var cs = claimSummary(m);
        push('claims', '收付挂单', 'claim', '去自动认领', cs.count, (cs.inLeft || 0) + (cs.outLeft || 0), 'warn', '认之前会先给你看一遍预演');
      } else if (it.key === 'ar' && dun.count) {
        push('ar', '逾期应收', 'dunning', '生成催收清单', dun.bad || dun.count, dun.badAmount || dun.amount, 'warn',
          dun.bad + ' 笔该重点催，其中 ' + dun.noAction + ' 笔一次都没催过');
      } else if (it.key === 'dupin') {
        var dp = dupPairs(m);
        push('dupin', '重复录入', 'dupcheck', '去核对', dp.length, dp.reduce(function (a, x) { return a + (+x.amount || 0); }, 0), 'warn',
          '只提示，不会自动删；确认是哪张多录了再删');
      } else if (it.key === 'pnl') {
        push('pnl', '损益联动', 'pnl', '去月末处理', 0, Math.abs(pnlGap(m)), 'fail', '把本月损益补进资产负债表');
      } else if (it.key === 'reconcile') {
        push('reconcile', '账务勾稽', 'reconcile', '去看哪项对不上', 0, 0, 'fail', '');
      } else if (it.key === 'budget') {
        push('budget', '预算执行', 'budget', '打开超支清单', 0, 0, 'warn', '');
      } else if (it.key === 'prev') {
        push('prev', '上月结账', 'prev', '去结上月', 0, 0, 'warn', '');
      }
    });
    return { month: m, label: m ? mLabel(m) : '', list: out, count: out.length };
  }
  /* v80：一张单子「从哪来」—— 应收 / 应付 / 收入一律以对账单录入为准，
     可列表里以前完全看不出哪张是导进来的、哪张是手工补的。
     于是「我手工补的那笔会不会跟下月对账单撞」永远要打开单据才知道。 */
  function originOf(rec) {
    var s = String((rec && rec.src) || '');
    if (s === 'statement' || s === 'monthlyRecon') return { k: 'stmt', label: '对账单' };
    if (s === 'stmtOpen' || s === 'statementOpen') return { k: 'open', label: '期初' };
    if (s === 'expense') return { k: 'exp', label: '费用转' };
    return { k: 'manual', label: '手工' };
  }

  /* v80：对账单口径核对 —— 对账单说「本月期末共欠 X」，账面明细说「未收共 Y」。
     两个数不等，只可能是两种事：有笔业务没进对账单，或对账单里有行没落成单据。
     只报差额和逐户明细，不动任何数。 */
  function stmtBookCheck(kind, month) {
    kind = kind === 'payable' ? 'payable' : 'receivable';
    var m = String(month || DATA_END).slice(0, 7);
    var ent = ((db.stmt || {})[kind] || {})[m];
    var stmtClose = 0, srows = [];
    if (ent && ent.parties) {
      ent.parties.forEach(function (p) {
        var cl = round2(+p.close || 0);
        stmtClose = r2(stmtClose + cl);
        srows.push({ party: String(p.party || ''), stmt: cl });
      });
    }
    var bookMap = {}, bookOpen = 0;
    liveRows(kind, m).forEach(function (r) {
      if (r.status === '已作废') return;
      var v = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
      bookOpen = r2(bookOpen + v);
      var nm = normParty(partyOf(r)) || '（未填）';
      bookMap[nm] = r2((bookMap[nm] || 0) + v);
    });
    var out = [];
    srows.forEach(function (p) {
      var nm = normParty(p.party) || '（未填）';
      var bk = bookMap[nm] || 0;
      var d = r2(p.stmt - bk);
      if (Math.abs(d) > 0.005) out.push({ party: p.party || '（未填）', stmt: p.stmt, book: bk, diff: d });
      delete bookMap[nm];
    });
    Object.keys(bookMap).forEach(function (nm) {
      if (Math.abs(bookMap[nm]) <= 0.005) return;
      out.push({ party: nm, stmt: 0, book: bookMap[nm], diff: r2(-bookMap[nm]) });
    });
    out.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    return {
      kind: kind, month: m, hasStmt: !!(ent && ent.parties && ent.parties.length),
      stmtClose: stmtClose, bookOpen: bookOpen, diff: r2(stmtClose - bookOpen),
      rows: out, ok: Math.abs(r2(stmtClose - bookOpen)) <= 0.005
    };
  }

  /* v69：同一笔钱录两遍的护栏。
     对账单导入生成的单据（src === 'statement'）与手工录的单据，同客户 + 同月 + 金额相等
     → 认为可能重复。只提示，不自动删（手工那张也可能是另一笔真实业务）。 */
  function dupPairs(month) {
    var m = String(month || DATA_END).slice(0, 7);
    var out = [];
    ['income', 'expense', 'receivable', 'payable'].forEach(function (k) {
      var rows = monthly(k, m).filter(function (r) { return live(r) && r.status !== '已作废'; });
      var auto = rows.filter(function (r) { return r.src === 'statement'; });
      var manual = rows.filter(function (r) { return r.src !== 'statement'; });
      if (!auto.length || !manual.length) return;
      var used = {};
      auto.forEach(function (a) {
        var av = round2(Math.abs(+a.amount || 0));
        if (av <= 0.005) return;
        var ap = normParty(partyOf(a));
        manual.forEach(function (b) {
          if (used[b.id]) return;
          if (normParty(partyOf(b)) !== ap) return;
          if (Math.abs(round2(Math.abs(+b.amount || 0)) - av) > 0.01) return;
          used[b.id] = 1;
          out.push({
            kind: k, party: partyOf(b) || ap, amount: av,
            autoId: a.id, manualId: b.id,
            autoTitle: String(a.title || ''), manualTitle: String(b.title || '')
          });
        });
      });
    });
    return out;
  }
  function closeCheck(month) {
    var m = month || (db.meta && db.meta.dataEnd) || (MONTHS[MONTHS.length - 1] || '');
    var items = [];
    function add(key, name, sev, value, note, go) {
      items.push({ key: key, name: name, sev: sev, value: value == null ? '' : String(value), note: note || '', go: go || '' });
    }
    var closed = m ? isClosed(m) : false;

    var rc = m ? reconcile(m) : { failed: 0, items: [] };
    add('reconcile', '账务勾稽', rc.failed > 0 ? 'fail' : 'ok',
      rc.failed > 0 ? rc.failed + ' 项对不上' : '全部对上',
      rc.failed > 0 ? (function () {
        var bad = (rc.items || []).filter(function (i) { return i.expected != null ? Math.abs((+i.expect || 0) - (+i.actual || 0)) > 0.011 : false; });
        return (bad[0] && bad[0].name) || '';
      })() : '资产 = 负债 + 权益，各项都自洽', 'reconcile');

    var docs = m ? _monthDocs(m) : 0;
    add('docs', '本月单据', docs > 0 ? 'ok' : 'warn', docs + ' 条',
      docs > 0 ? '' : '这个月一条单据都没有，确认是真没业务，还是忘了录', 'fund');

    var cash = m ? _cashOf(m) : 0;
    add('cash', '货币资金', cash >= 0 ? 'ok' : 'fail', money(cash),
      cash >= 0 ? '' : '账上现金是负的，通常是有付款没记收款，或者流水录错了', 'fund');

    // 历史遗留的平衡差额不该拦人关账：只有「本月新增的差额」才算硬伤
    var gap = m ? pnlGap(m) : 0;
    // v66：这里原来用 prevMonth()，但 MONTHS 从建账月开始 → 首月「上月」返回自己，
    // 于是本月新增的差额被算成 gapNew=0，被当成「以前月份留下的」放过去，canClose 还判 true。
    // 用纯算术的 mPrevRaw()，且它不在账期内（首月）时历史差额就是 0。
    var _pm = m ? mPrevRaw(m) : '';
    var gapPrev = (_pm && mIdx(_pm) >= 0) ? pnlGap(_pm) : 0;
    var gapNew = r2(gap - gapPrev);
    add('pnl', '损益联动', Math.abs(gap) <= 1 ? 'ok' : (Math.abs(gapNew) <= 1 ? 'warn' : 'fail'),
      money(gap) + (Math.abs(gapNew) > 1 ? '（本月新增 ' + money(gapNew) + '）' : ''),
      Math.abs(gap) <= 1 ? ''
        : (Math.abs(gapNew) <= 1 ? '这是以前月份留下的差额，本月没再增加；本月新增的差额才是硬伤'
          : '本月又新增了差额，去「月末处理 → 损益联动」把本月损益补上（费用没付钱的，先在费用页点「未付费用转应付」）'), 'pnl');

    // v69：同一笔钱录两遍的护栏（收入/费用/应收/应付四类）。只提示，不拦关账
    var dups = m ? dupPairs(m) : [];
    add('dupin', '重复录入', dups.length ? 'warn' : 'ok',
      dups.length ? dups.length + ' 组' : '没有重复',
      dups.length ? ('可能是同一笔业务录了两遍：' + dups.slice(0, 2).map(function (x) {
        return moduleName(x.kind) + ' · ' + x.party + ' ' + money(x.amount);
      }).join('、') + '；对账单已经录过的，手工那张应该删掉') : '', 'dupcheck');

    /* v85：无票业务体检 —— 只提示，不拦关账。
       关账要问的是「账对不对」，不是「票齐不齐」；但无票多了汇算要调增，
       得在月底就让人看见，别等到第二年汇算才吓一跳。 */
    if (m) {
      var nb85 = noBillFact(m);
      var nbAll85 = r2((+nb85.revNoBill || 0) + (+nb85.costNoBill || 0));
      if (nbAll85 > 0.005) {
        var rt85 = +nb85.noRatio || 0;
        add('nobill', '无票业务', rt85 >= 50 ? 'warn' : 'ok',
          nb85.nNo + ' 笔 · ' + money(nbAll85) + '（' + rt85.toFixed(1) + '%）',
          rt85 >= 50 ? '一半以上没票：这部分成本汇算要调增，提前把钱留出来（不是让你去补票）'
            : '无票占比 ' + rt85.toFixed(1) + '%，属正常范围；报表里已按实际发生入账',
          'bsheet');
      }
    }
    var pend = m ? depreciationPending(m) : [];
    add('dep', '固定资产折旧', pend.length ? 'warn' : 'ok', pend.length ? pend.length + ' 项待提' : '已提完',
      pend.length ? '这些资产本月还没提折旧，提了利润才是真的' : '', 'asset');

    var cs = m ? claimSummary(m) : { count: 0, inLeft: 0, outLeft: 0 };
    var csParts = [];
    if (cs.count) {
      if (cs.inLeft > 0.005) csParts.push('该收 ' + moneyShort(cs.inLeft));
      if (cs.outLeft > 0.005) csParts.push('该付 ' + moneyShort(cs.outLeft));
    }
    add('claims', '收付挂单', cs.count ? 'warn' : 'ok',
      cs.count ? cs.count + ' 笔没挂到单上' + (csParts.length ? '（' + csParts.join(' / ') + '）' : '') : '都挂上了',
      cs.count ? '这些钱没对到自己的单，账上差额就解释不清。点「去处理」直接进自动核销（先预演再认）' : '', 'claims');

    var ob = m ? _overdueOf('receivable', m) : { amt: 0, n: 0 };
    add('ar', '逾期应收', ob.amt > 0.005 ? 'warn' : 'ok',
      ob.amt > 0.005 ? money(ob.amt) + ' · ' + ob.n + ' 笔' : '没有逾期',
      ob.amt > 0.005 ? '逾期不代表错，但关账前该催一轮，或核销掉确实收不回的' : '', 'receivable');

    var pb2 = m ? _overdueOf('payable', m) : { amt: 0, n: 0 };
    add('ap', '逾期应付', pb2.amt > 0.005 ? 'warn' : 'ok',
      pb2.amt > 0.005 ? money(pb2.amt) + ' · ' + pb2.n + ' 笔' : '没有逾期',
      pb2.amt > 0.005 ? '该付没付会影响供应商关系，也可能是漏记了付款' : '', 'payable');

    // v66：预算/成本两项只在该模块启用时才判 —— 基本模式没有预算和成本模块，
    // 这两项原来会报 warn / 给出「打开超支清单」按钮，点了进不去。
    if (moduleEnabled('budget')) {
      var ba = m ? budgetAlert(m) : { list: [] };
      var over = (ba.list || []).filter(function (x) { return x.over; });
      add('budget', '预算执行', over.length ? 'warn' : 'ok',
        over.length ? over.length + ' 项超支' : '没超',
        over.length ? '超支项：' + over.slice(0, 3).map(function (x) { return x.title || x.dim; }).join('、') : '', 'budget');
    }

    if (moduleEnabled('cost')) {
      var cs2 = m ? costStdCompare(m) : { rate: null };
      var cRate = cs2.rate;
      add('cost', '成本对标准', (cRate == null || Math.abs(cRate) < 5) ? 'ok' : 'warn',
        cRate == null ? '没有标准' : (cRate > 0 ? '+' : '') + cRate + '%',
        cRate == null ? '没填标准单价/用量，也没有标准成本预算，只能看总额' :
          (cRate > 0 ? '实际比标准高：去「报表 → 成本差异」点一行看是买贵了还是用多了' : '实际比标准低：确认一下别是把成本漏记了'),
        'cost');
    }

    // v66：首月不该有「上月未结」—— MONTHS 从建账月开始，prevMonth() 在首月返回自己，
    // 于是新建账套的第一个月永远挂着一条「上月还没结账」，看着像有历史包袱。
    var prev = m ? mPrevRaw(m) : '';
    var bs0 = (db.meta && db.meta.bookStart) || (MONTHS[0] || '');
    if (prev && bs0 && prev >= bs0) {
      var prevOk = isClosed(prev);
      add('prev', '上月结账', prevOk ? 'ok' : 'warn', prevOk ? '已结' : mLabel(prev) + ' 未结',
        prevOk ? '' : '上月还没结账，先结上月再结本月（否则本月数字以后还可能变）', 'wizard');
    } else {
      // 这本账的第一个月：没有「上月」，直接算通过并说明，不再挂一条假的「上月未结」
      add('prev', '上月结账', 'ok', '首月', '这本账的第一个月，不用管上月', 'wizard');
    }

    var fail = items.filter(function (x) { return x.sev === 'fail'; }).length;
    var warn = items.filter(function (x) { return x.sev === 'warn'; }).length;
    var okN = items.filter(function (x) { return x.sev === 'ok'; }).length;
    return {
      month: m, label: m ? mLabel(m) : '', closed: closed,
      items: items, count: items.length, fail: fail, warn: warn, okN: okN,
      pass: fail === 0, canClose: fail === 0 && !closed,
      verdict: fail > 0 ? ('还有 ' + fail + ' 项不过，别急着关账') : (warn > 0 ? ('没有硬伤，' + warn + ' 项要你自己确认') : '全部通过，可以关账')
    };
  }

  /* ---------- v33：预测准确率 = 预测净额 vs 真实资金净额 ----------
     以前「预测准确率」只是把每条预测项的 confidence 字段加权平均，跟真实结果毫无关系。
     现在逐月把「预测净额」（forecast 模块当月预测项合计）与「真实资金净额」
     （cashFlow(m).net，即资金台账余额变动）对比：
       偏差率 dev = |预测 − 实际| / |实际|
       准确率 acc = max(0, 1 − dev)
     只有「当月有预测项」且「当月有资金余额」的月份才计入，避免拿空数据算出一个 100%。 */
  function forecastAccuracy(months) {
    var n = months == null ? 6 : Math.max(1, Math.min(24, months|0));
    var end = mIdx(DATA_END);
    var start = Math.max(0, end - n + 1);
    var list = [];
    for (var i = start; i <= end; i++) {
      var m = MONTHS[i];
      var fr = monthly('forecast', m);
      if (!fr.length) continue;
      var cf = cashFlow(m);
      if (!cf || cf.end == null || !isFinite(cf.net)) continue;
      var pred = r2(sum(fr, amountOf));
      var actual = r2(cf.net);
      var diff = r2(pred - actual);
      var dev = Math.abs(actual) > 0.005 ? Math.abs(diff) / Math.abs(actual) : (Math.abs(diff) > 0.005 ? 1 : 0);
      list.push({ month: m, pred: pred, actual: actual, diff: diff, dev: dev, acc: Math.max(0, 1 - dev) });
    }
    var avgAcc = list.length ? r2(sum(list, function (x) { return x.acc; }) / list.length) : 0;
    var avgDev = list.length ? r2(sum(list, function (x) { return x.dev; }) / list.length) : 0;
    var avgAbsDiff = list.length ? r2(sum(list, function (x) { return Math.abs(x.diff); }) / list.length) : 0;
    return { months: list, avgAcc: avgAcc, avgDev: avgDev, avgAbsDiff: avgAbsDiff,
      count: list.length, window: n, hasEnough: list.length >= 1 };
  }

  /* ---------- 数据勾稽校验（P1-5 / v13 重构） ----------
     把「跨模块应当对得上」的关系逐条实测，返回 {ok, items[], issues[], warns[]}
     条目 kind：
       fail     = 真核对，不成立就是数据有错，必须处理
       warn     = 提示项，不成立只是「口径差异」，看一眼即可
       identity = 定义性恒等（表内算术、平衡数），恒真，不算校验，只在界面单列展示
     18 项里原本有 8 项是 identity 冒充校验（4/5/7/8/14/16/17/18），现已分开计数。 */
  /* v22：勾稽结果按「月份 + 数据版本」缓存 —— 打开弹窗/侧栏计数都读它，
     数据没动就不重算（1.6 万条库 43ms → 0ms），改过数据自动失效。 */
  var reconCache = { key: '', val: null };
  function reconcileCached(month) {
    month = month || DATA_END;
    var key = month + '|' + dataRev + '|' + ((db.settings && db.settings.modulesOff) || []).length;
    if (reconCache.key === key && reconCache.val) return reconCache.val;
    var val = reconcile(month);
    reconCache.key = key;
    reconCache.val = val;
    return val;
  }
  function reconCacheClear() { reconCache.key = ''; reconCache.val = null; dataRev++; }

    function reconcile(month) {
    month = month || DATA_END;
    var items = [], issues = [], warns = [];
    // 该月是否有任何业务发生；没有业务时余额一律「承前」，不做差额校验
    var anyRec = false;
    Object.keys(db.records || {}).forEach(function (k) {
      if (!anyRec && (db.records[k] || []).some(function (r) {
        return String(r.date || '').slice(0, 7) === month;
      })) anyRec = true;
    });
    // 承前余额：本月无业务取上月（或最近有值月）余额
    function prevBalOf(kind) {
      if (kind === 'prepaid') return prepaidBook(mIdx(month) > 0 ? MONTHS[mIdx(month) - 1] : '');
      var i = mIdx(month) - 1;
      if (i < 0) return (db.opening || {})[kind === 'fund' ? 'cash' : kind] || 0;
      return balanceOf(kind, MONTHS[i]);
    }
    // kind: 'fail' 真核对（不通过要处理）｜'warn' 提示项（不通过只提示）｜'identity' 定义性恒等（恒真，仅展示）
    function add(no, name, expect, actual, tol, hint, fix, kind) {
      var finite = isFinite(expect) && isFinite(actual);
      var diff = finite ? r2(actual - expect) : NaN;
      var ok = finite && Math.abs(diff) <= (tol == null ? 0.01 : tol);
      var kd = kind || 'fail';
      var it = {
        no: no, name: name, expect: r2(expect), actual: r2(actual),
        diff: diff, ok: ok, hint: hint || '', fix: fix || '', kind: kd
      };
      items.push(it);
      if (!ok) {
        if (kd === 'fail') issues.push(it);
        else if (kd === 'warn') warns.push(it);
      }
      return it;
    }

    var recvBal = balanceOf('receivable', month);
    var payBal = balanceOf('payable', month);
    var fundBal = balanceOf('fund', month);

    // 1. 应收余额 = 截至本月所有未结清应收单之和（v7 累计口径，跨月欠款不再丢）
    var recvDetail = cumulativeOpen('receivable', month);
    var it1 = add('1', '应收余额 ↔ 截至本月未结清应收单合计', recvBal, recvDetail, 0.01,
      '跨月没收回的应收会一直留在余额里，直到被收款单冲销');
    if (!monthly('receivable', month).length) it1.note = '本月无新应收业务，余额为历史欠款结转 ' + num(recvBal);

    // 2. 应付余额 = 截至本月所有未结清应付单之和
    var payDetail = cumulativeOpen('payable', month);
    var it2 = add('2', '应付余额 ↔ 截至本月未结清应付单合计', payBal, payDetail, 0.01,
      '跨月没付出去的应付会一直留在余额里，直到被付款冲销');
    if (!monthly('payable', month).length) it2.note = '本月无新应付业务，余额为历史欠款结转 ' + num(payBal);

    // 3. 资金余额 = 上月资金余额 + 本月资金净流量
    var prevBal = prevBalOf('fund');
    // v46：手录流水没有 dim 时以前一律按流出算，导致本项必报差
    var netFlow = sum(monthly('fund', month), function (r) {
      return flowDirOf(r) === 'out' ? -Math.abs(+r.amount || 0) : Math.abs(+r.amount || 0);
    });
    var it3 = add('3', '资金台账余额 ↔ 上月余额 + 本月资金净流量', r2(prevBal + netFlow), fundBal,
      0.01, '资金管理模块的期末余额必须等于上月余额加本月流入减流出');
    if (!monthly('fund', month).length) it3.note = '本月无资金业务，余额承前 ' + num(fundBal);

    // 4. 利润表：收入 - 成本 - 费用 - 薪酬 - 税金及附加 = 营业利润
    var is = incomeStatement(month);
    add('4', '利润表：营业毛利 = 营业收入 - 营业成本', is.rev - is.cost, is.grossProfit, 0.01,
      '表内算术恒等，不会不成立（列出来是为了让读者确认口径）', '', 'identity');
    add('5', '利润表：营业利润 = 毛利 - 期间费用 - 职工薪酬 - 税金及附加 + 投资收益',
      is.grossProfit - is.expense - is.payroll - is.taxSurcharge + (is.investIncome || 0), is.opProfit, 0.01,
      '表内算术恒等。期间费用已含财务费用；投资收益单列在营业利润之上（准则第八十一条）', '', 'identity');

    // 6. 资产负债表平衡
    var bs = balanceSheet(month);
    add('6', '资产负债表：资产合计 = 负债合计 + 所有者权益合计',
      bs.totalLiab + bs.totalEquity, bs.totalAssets, 0.01,
      '表内算术恒等：所有者权益本身是「资产 - 负债」的平衡数，所以这条永远成立，' +
      '它证明不了数据对不对。真正该看的是第 19 项「权益可推导性」', '', 'identity');

    // 7. 现金流量表：三段净额合计 = 现金净增加额
    var cf = cashFlow(month);
    add('7', '现金流量表：经营 + 投资 + 筹资净额 = 现金净增加额',
      cf.opNet + cf.invNet + cf.finNet, cf.net, 0.01,
      '表内算术恒等：每条资金流水必然归入某一段，所以三段之和就是净增加额。' +
      '如果这里不成立，说明有流水没被分类，会同时出现在「未分类现金流」行', '', 'identity');

    // 8. 现金流量表净增加额 = 资金台账本月变动
    add('8', '现金流量表净增加额 ↔ 资金台账本月变动', cf.net, r2(fundBal - prevBal), 0.01,
      '两张表对同一笔钱的表述必须一致（同一数据源，属恒等）', '', 'identity');

    // 9. 发票台账自洽：单张票的税额不应超过票面的 13%（增值税最高档）
    // v67：原来的「开票总额 ≤ 发票金额合计」随开票回写引擎一起作废（不再有「已开票金额」字段）。
    // 换成税率量级校验 —— 票面或税额填错，这里最快暴露。
    var overTax = 0, overTaxRow = null;
    monthly('invoice', month).forEach(function (r) {
      if (r.status === '已作废') return;
      var cap = Math.abs(+r.amount || 0) * 0.13 + 0.01;
      var tv = Math.abs(+r.taxAmt || 0);
      if (tv > cap && r2(tv - cap) > overTax) { overTax = r2(tv - cap); overTaxRow = r; }
    });
    var it9 = add('9', '发票台账：单张票税额 ≤ 票面 × 13%', 0, overTax, 0.01,
      '增值税最高档 13%，税额超过票面 13% 基本就是「票面金额」或「税额」其中一项填错了' +
      (overTaxRow ? '；本月最突出的一张：' + (overTaxRow.title || overTaxRow.id) : ''));
    if (it9.ok) it9.note = '本月 ' + monthly('invoice', month).length + ' 张票，税额与票面匹配';

    // 10. 可抵扣进项 ≤ 当月税额合计（口径提示：进项是增值税口径，不属于税金及附加）
    var deductible = sum(monthly('verify', month), function (r) { return r.deductible || 0; });
    var taxAll = total('tax', month);
    var it10 = add('10', '进项核验：可抵扣进项税额 ≤ 当月税额合计', Math.min(deductible, taxAll),
      deductible, 0.01, '进项税属增值税口径，不与利润表的税金及附加同口径，此处只校验量级关系');

    // 11/12. 单条未收/未付不得超过该条金额（复制行、手工改数最常见的事故点）
    var overRecv = Math.max(0, Math.max.apply(null, [0].concat(
      monthly('receivable', month).map(function (r) { return r2((r.openAmt || 0) - (r.amount || 0)); }))));
    add('11', '应收明细：单条未收余额 ≤ 该条金额', 0, overRecv, 0.01,
      '复制一行或手工改金额后，未收余额可能大于合同金额');

    var overPay = Math.max(0, Math.max.apply(null, [0].concat(
      monthly('payable', month).map(function (r) { return r2((r.openAmt || 0) - (r.amount || 0)); }))));
    add('12', '应付明细：单条未付余额 ≤ 该条金额', 0, overPay, 0.01,
      '同上，应付侧也做同样的上界校验');

    // 13. 口径对照（信息项，不判失败）：收入的「回款到账」与催收的「已催回」是两套口径
    // Q-1 之后两套口径已合并：收款单是唯一数据源，收入单上的「回款金额」只是它的分配结果
    var storedInc = sum(monthly('income', month), function (r) { return r.collected || 0; });
    var map13 = allocateCollected(db, month);
    var recomputed = 0;
    Object.keys(map13).forEach(function (id) { recomputed += map13[id]; });
    recomputed = r2(recomputed);
    var colTotal13 = incomeCollected(month);
    var unalloc13 = r2(Math.max(0, colTotal13 - recomputed));
    add('13', '回款口径：收入「回款金额」↔ 收款单分摊结果', r2(storedInc), recomputed, 0.01,
      '收款单是唯一回款数据源，收入侧的「回款金额」由它分摊得出，两者必须相等；不等说明有人手改收入单或导入了旧口径数据' +
      (unalloc13 > 0.005 ? '。本月另有 ¥' + unalloc13.toLocaleString('zh-CN') + ' 收款找不到对应收入单（客户预收/无本月合同），属正常' : ''),
      '在收入页重新保存本月任意一条记录即可触发重算，或点「收款管理」核对收款单');

    // 14. 年末结转核对：结转记录里的净利润 = 该年利润表净利润合计
    var cy = String(month).slice(0, 4);
    if (yearClosed(cy)) {
      add('14', '年末结转：' + cy + ' 年结转净利润 ↔ 该年利润表净利润合计',
        yearNetProfit(cy), db.yearClose[cy].netProfit, 0.01,
        '结转之后如果又改了该年数据，这里的差额会暴露出来 —— 撤销结转、改完再结一次即可');
    } else {
      var yp14 = yearProfit(cy, month);
      var it14 = add('14', '年末结转：' + cy + ' 年尚未结转', yp14, yp14, 0.01,
        '不结转不影响报表（权益取平衡数，表仍然平），只是「本年利润」和「以前年度未分配利润」混在一起；在「月结与期初」里可一键结转',
        '', 'identity');
      it14.note = '本年利润 ' + num(yp14) + '，尚未结转到以前年度';
    }

    // 15. 收款单的冲销记录 ↔ 应收单的已冲销记录，全库合计必须一致
    var sumApplied = 0, sumSettledBy = 0, sumFundClaim = 0;
    (db.records.collect || []).forEach(function (c) {
      (c.applied || []).forEach(function (a) { sumApplied += (+a.amt || 0); });
    });
    // v45：资金流水认领也是一种冲销（应收单 settledBy 里多出 {fund} 条目），
    // 左边必须把这块也算上，否则认领之后这一项会报假差。
    (db.records.fund || []).forEach(function (f) {
      (f.claims || []).forEach(function (c) {
        if (c.kind === 'receivable') sumFundClaim += (+c.amount || 0);
      });
    });
    (db.records.receivable || []).forEach(function (r) {
      (r.settledBy || []).forEach(function (x) {
        sumSettledBy += (+x.amt || 0);
        /* v80：互抵也是「钱没动、单子冲掉了」的一种冲销，左边不认它就永远差一笔。
           互抵在应收、应付两边各推一条 settledBy，这里只认应收侧。 */
        /* v91：跨户对冲同理 —— 也是"钱没动、单子冲掉了"，左边不认就差一笔。
           一条 netting 在两边各推一条 settledBy，这里只认应收侧，和 contra 同处理。 */
        /* v91：跨户对冲同理 —— 也是"钱没动、单子冲掉了"，左边不认就差一笔。
           一条 netting 在两边各推一条 settledBy，这里只认应收侧，和 contra 同处理。 */
        if (x.contra || x.netting) sumApplied += (+x.amt || 0);
      });
    });
    add('15', '收款单冲销 + 流水认领 ↔ 应收单已冲销额（全库合计）', round2(sumApplied + sumFundClaim), round2(sumSettledBy), 0.01,
      '两边是同一件事的两面：收款单记「这笔钱冲了哪几张应收」，应收单记「被哪几笔收款冲过」。合计不等说明有一边没回滚干净（多为直接删了应收单）');

    // 16~18：《小企业会计准则》口径自检（2026-12 新增）
    add('16', '利润表：期间费用 = 销售费用 + 管理费用 + 研发费用 + 财务费用',
      r2(is.sell + is.admin + is.rd + (is.fin || 0)), is.expense, 0.01,
      '准则第八十一条要求费用按功能分类列报；财务费用（利息、手续费）单列，不再并进管理费用', '', 'identity');
    var tx16 = taxSplit(month);
    add('17', '利润表：税金及附加 = 附加税费 + 印花税等（不含增值税/企业所得税/个人所得税）',
      tx16.sur, is.taxSurcharge, 0.01,
      '增值税是价外税不进利润表；企业所得税在营业利润之下单独列为「所得税费用」；个人所得税属代扣代缴', '', 'identity');
    add('18', '利润表：所得税费用 = 税务模块「企业所得税计提」',
      tx16.cit, is.incomeTax, 0.01,
      '不再按营业利润×税率估算，改为取实际计提数', '', 'identity');

    /* ---- 以下 4 项是 v13 新增的真核对 ---- */

    // 19. 权益可推导性：报表权益应当 = 实收资本 + 资本公积 + 盈余公积 + 本年利润 + 以前年度未分配利润
    //     不成立 = 损益记录没和往来/资金联动（非复式记账的必然结果），是提示不是错误
    add('19', '权益可推导性：报表权益 ↔ 按业务推导的权益',
      bs.equityDerived, bs.totalEquity, 0.01,
      '本工具不是复式记账：收入/费用记录不会自动生成应收应付或资金流水，权益只能取「资产 - 负债」的平衡数。' +
      '差额 = ' + num(bs.equityAdjust) + '，即资产负债表里「平衡差额（未联动损益）」那一行。' +
      '想让权益完全可推导，需要把每笔收入挂到应收单、每笔费用挂到应付单或资金流水',
      '看「资产负债表」权益区的平衡差额行；差额为 0 时该项自动通过', 'warn');

    // 20. 未识别税种：税种名称无法归入 增值税/企业所得税/个人所得税/附加税费 的，会被当成「税金及附加」或漏计
    add('20', '税务模块：所有税种均可归类（无未识别税种）',
      0, tx16.other, 0.005,
      '税务模块里有税种名称没被识别：' + (tx16.unknown.length ? tx16.unknown.join('、') : '无') +
      '。它们既不算增值税也不算所得税，只能落进税金及附加，会让利润表口径失真',
      '把税种改成标准名称（增值税 / 企业所得税 / 个人所得税 / 城建税 / 教育费附加 / 印花税 等），或在 core.js 的 taxKind() 里补关键词',
      'fail');

    // 21. 间接法核对：经营活动现金净额 ≈ 净利润 + 折旧 - 应收增加 + 应付增加 + 应交税费增加
    //     这是现金流量表「补充资料（间接法）」的标准勾稽，差额能直接看出损益与现金脱钩多少
    // v16：处置记录的 dep 是「冲回累计折旧」的负数，不是当期折旧费用，不能加回净利润
    var depM = r2(sum(monthly('asset', month), function (r) { return r.source === 'disposal' ? 0 : (r.dep || 0); }));
    var dAR = r2(recvBal - prevBalOf('receivable'));
    var dAP = r2(payBal - prevBalOf('payable'));
    var taxBal = balanceOf('tax', month);
    var dTax = r2(taxBal - prevBalOf('tax'));
    // v46：把预收/预付也并进来 —— 否则收了定金/付了定金，这一项必报差。
    // 口径与报表「钱在哪 → 净利润到现金的桥表」完全一致（同一个 cashBridge），避免两处算法打架。
    var ppM = prepaidBook(month), ppMPrev = prevBalOf('prepaid');
    var dAdv = r2(ppM.adv - ppMPrev.adv), dPfd = r2(ppM.pfd - ppMPrev.pfd);
    var indirect = r2(is.netProfit + depM - dAR + dAP + dTax + dAdv - dPfd);
    add('21', '间接法核对：经营现金净额 ↔ 净利润 + 折旧 - 应收增加 + 应付增加 + 应交税费增加 + 预收增加 - 预付增加',
      indirect, cf.opNet, 0.01,
      '现金流量表补充资料的标准勾稽（与报表「钱在哪 → 桥表」同一算法）。差额 = ' + num(r2(cf.opNet - indirect)) +
      '，说明损益和现金两套账没有完全联动（折旧 ' + num(depM) + '，应收变动 ' + num(dAR) +
      '，应付变动 ' + num(dAP) + '，应交税费变动 ' + num(dTax) +
      '，预收变动 ' + num(dAdv) + '，预付变动 ' + num(dPfd) + '）',
      '差额长期存在时，检查是否有收入未开应收单、费用未走应付单、或资金流水手工录入未挂单据',
      'warn');

    // 22. 资金流水来源完整性：由「实际收付」自动生成的流水，必须还能找到对应的收入/支出单，且金额一致
    var orphan = [], mismatch = [];
    (db.records.fund || []).forEach(function (r) {
      if (!r.source) return;                       // 手工录入的流水没有来源，属正常
      var pool = db.records[r.source] || [];
      var hit = null;
      for (var i = 0; i < pool.length; i++) { if (pool[i].id === r.sourceId) { hit = pool[i]; break; } }
      if (!hit) { orphan.push(r.id); return; }
      /* v88：税单「上缴」生成的流出，金额比对的是税单的应纳额（它没有 actualOut 字段） */
      var want = r2(r.source === 'income' ? (hit.actualIn || 0)
        : (r.source === 'tax'
          ? (+hit.taxAmt != null && hit.taxAmt !== '' ? +hit.taxAmt : (+hit.amount || 0))
          : (hit.actualOut || 0)));
      if (Math.abs(r2(r.amount) - want) > 0.01) mismatch.push(r.id);
    });
    add('22', '资金流水来源完整性：自动生成的流水 ↔ 对应收入/支出单',
      0, r2(orphan.length + mismatch.length), 0.005,
      '有 ' + orphan.length + ' 条流水指向已删除的单据，' + mismatch.length + ' 条金额与单据不一致。' +
      '典型场景：直接删了收入单但没删自动流水，或手工改了流水金额',
      '到「资金管理」按来源筛选这几条流水，删掉或重新保存对应单据即可自动重算',
      'fail');

    // 23. 资产处置自洽（v16）：净值冲回要对得上，处置损益要算得对，处置后不能再计提
    var badDisposal = [], badDepAfter = [];
    (db.records.asset || []).forEach(function (r) {
      if (r.source !== 'disposal' || !live(r)) return;
      var a = (db.records.asset || []).filter(function (x) { return x.id === r.assetId; })[0];
      var dm = String(r.date || '').slice(0, 7);
      if (!a) { badDisposal.push(r.id); return; }
      var orig = round2(+a.original || 0);
      if (Math.abs(round2(-(+r.original || 0)) - orig) > 0.01) badDisposal.push(r.id);
      var acc = assetAccum(r.assetId, dm);
      if (Math.abs(round2(+r.disposalNet || 0) - round2(orig - acc)) > 0.01) badDisposal.push(r.id);
      if (Math.abs(round2(+r.disposalGain || 0) - round2((+r.disposalIncome || 0) - (+r.disposalFee || 0) - (+r.disposalNet || 0))) > 0.01) badDisposal.push(r.id);
      (db.records.asset || []).forEach(function (d) {
        if (d.source === 'depreciation' && d.assetId === r.assetId && String(d.depMonth || '') > dm) badDepAfter.push(d.id);
      });
    });
    add('23', '资产处置：净值冲回与处置损益自洽，处置后不再计提',
      0, r2(badDisposal.length + badDepAfter.length), 0.005,
      '有 ' + badDisposal.length + ' 条处置记录的原值/净值/损益对不上，' + badDepAfter.length + ' 条计提发生在处置之后。' +
      '常见原因：先提了折旧再改处置日期，或手工改过处置记录的金额',
      '先「撤销处置」再重新处置；或删掉处置日期之后的计提记录', 'fail');

    // 24. 对账单台账 ↔ 账面余额（现金制下这是「谁欠我多少」的唯一校验点）
    var stmDiffs = [];
    ['receivable', 'payable'].forEach(function (k) {
      try {
        stmtCheck(month, k).diffs.forEach(function (d) { d.kind = k; stmDiffs.push(d); });
      } catch (e) { }
    });
    add('24', '对账单台账 ↔ 账面往来余额（导入的期初/新增/已收付是否落地）',
      0, stmDiffs.length, 0.005,
      stmDiffs.length ? ('有 ' + stmDiffs.length + ' 家对不上：' + stmDiffs.slice(0, 3).map(function (d) {
        return d.party + ' 差 ' + d.diff;
      }).join('；')) : '对账单与账面一致',
      '重新导一次该月对账单（勾「接受期初差异」），或到应收/应付里核对是否有人手工改过余额',
      'warn');

    // 25. 差额台账自洽（v79）：每张单记的差额合计不能超过单据金额，否则等于把大额差异洗掉了
    var badDiff = [];
    ['receivable', 'payable'].forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var sumD = 0;
        (r.diffLog || []).forEach(function (x) { sumD += (+x.amount || 0); });
        if (sumD > 0.005 && sumD > (+r.amount || 0) + 0.005) badDiff.push(r.id);
      });
    });
    add('25', '差额台账：每张单的抹零/折扣合计不超过单据金额',
      0, badDiff.length, 0.005,
      badDiff.length ? ('有 ' + badDiff.length + ' 张单的差额合计超过了单据金额（' + badDiff.slice(0, 3).join('、') + '）') :
        '差额台账正常',
      '到「应收/应付」打开该单的差额记录逐条撤销，再重新按正确金额冲销',
      'fail');

    // 26. 税费台账（v88）：税点另收/另付不能超过这笔收付的金额，否则等于把货款当税记了
    var badTax = [];
    [['collect', 'recovered'], ['payable', 'paid']].forEach(function (pair) {
      (db.records[pair[0]] || []).forEach(function (r) {
        if (!live(r)) return;
        var t = round2(Math.abs(+r.taxExtra || 0));
        if (t <= 0.005) return;
        var base = round2(Math.abs(+(r[pair[1]] != null && r[pair[1]] !== '' ? r[pair[1]] : r.amount) || 0));
        if (base <= 0.005 || t > base + 0.005) badTax.push(r.id);
      });
    });
    var tl26 = taxLedger(month);
    add('26', '税费台账：每笔「税点另收/另付」不超过该笔收付金额',
      0, r2(badTax.length), 0.005,
      badTax.length
        ? ('有 ' + badTax.length + ' 笔的税点超过了这笔钱本身（' + badTax.slice(0, 3).join('、') + '）')
        : ('另外收 ' + num(tl26.received) + '，另外付 ' + num(tl26.paid) + '，已上缴 ' + num(tl26.remitted) +
           '，手上压着 ' + num(tl26.holding) + (tl26.holding < -0.005 ? '（负数是自己先垫了）' : '')),
      '到「收款/应付」打开那几条记录，把「税点另收（付）」改成不超过这笔钱本身的数；' +
      '如果税点是单独付的，别填在这张单上，另开一张税单',
      'fail');

    return {
      month: month, ok: issues.length === 0, items: items, issues: issues, warns: warns,
      identity: items.filter(function (it) { return it.kind === 'identity'; }),
      cross: items.filter(function (it) { return it.kind === 'fail'; }),
      noData: !anyRec,
      checkedAt: new Date().toISOString(),
      total: items.length,
      failed: issues.length,
      failedCross: items.filter(function (it) { return it.kind === 'fail' && !it.ok; }).length,
      warnCount: warns.length
    };
  }

  /* ---------- 账龄与逾期（v7：按日期实时算，不再依赖手填） ---------- */
  function monthEndTs(month) {
    return new Date(mYear(month), mMonth(month), 0, 23, 59, 59).getTime();
  }
  function tsDate(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function toTs(v) {
    if (!v) return NaN;
    if (v instanceof Date) return v.getTime();
    var t = new Date(String(v).replace(/-/g, '/')).getTime();
    return isFinite(t) ? t : NaN;
  }
  // 账龄：从开单日到月末的天数
  function ageDays(r, month) {
    var t = toTs(r && r.date);
    if (!isFinite(t)) return 0;
    return Math.max(0, Math.round((monthEndTs(month || DATA_END) - t) / 86400000));
  }
  // 逾期天数：从约定回款日到月末，未到期为 0
  function overdueDays(r, month) {
    var t = toTs((r && r.dueDate) || (r && r.date));
    if (!isFinite(t)) return 0;
    return Math.max(0, Math.round((monthEndTs(month || DATA_END) - t) / 86400000));
  }
  // ================= v11：应收应付管理（统一账龄口径 / 到期分布 / 周转 / 坏账 / 迁徙 / 对账单） =================
  // 逾期信息：notDue = 尚未到期，overdue = 已逾期天数，leftDays = 距到期还有多少天
  /* v71：在途资金 —— 客户说「上周就付了」，钱还没到账。
     原来这种单只能继续算逾期、继续上催收名单，业务员白挨骂。
     在途金额从「逾期金额」和「催收名单」里扣掉，但不动应收余额本身（钱确实还没到）。
     到账那天点一下「到账」，标记清零、正常走收款冲销。 */
  function transitOf(r) {
    if (!r) return 0;
    var t = Math.abs(+r.transitAmt || 0);
    if (t <= 0.005) return 0;
    var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
    return round2(Math.min(t, Math.max(0, open)));
  }
  function setTransit(id, amt) {
    var r = recOf('receivable', id);
    if (!r) return { ok: false, msg: '找不到这张应收单' };
    var v = Math.abs(+amt || 0);
    var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
    if (v > open + 0.005) return { ok: false, msg: '在途金额不能超过未收余额 ' + money(open) };
    if (v <= 0.005) delete r.transitAmt; else r.transitAmt = round2(v);
    logAudit('update', '在途标记', (r.title || r.id) + ' · ' + (partyOf(r) || ''), v > 0.005 ? ('在途 ' + money(v)) : '已到账');
    save(true);
    return { ok: true, transit: v > 0.005 ? round2(v) : 0, open: round2(open) };
  }
  // 在途清单：资金页与「钱在哪」用
  function transitList(month) {
    var m = month || DATA_END;
    var rows = [];
    (db.records.receivable || []).forEach(function (r) {
      if (!live(r)) return;
      var t = transitOf(r);
      if (t <= 0.005) return;
      var mk = String(r.date || '').slice(0, 7);
      if (mk && mk > m) return;
      var od = overdueInfo(r, m);
      rows.push({
        id: r.id, party: partyOf(r) || '', title: r.title || '', date: String(r.date || ''),
        dueDate: String(r.dueDate || ''), open: round2(+r.openAmt || 0), transit: t,
        overdue: od.valid ? od.overdue : 0,
        note: String(r.transitNote || '')
      });
    });
    rows.sort(function (a, b) { return b.transit - a.transit; });
    return { month: m, list: rows, count: rows.length, amount: round2(rows.reduce(function (a, x) { return a + x.transit; }, 0)) };
  }

  function overdueInfo(r, month) {
    var hasDue = !!(r && r.dueDate);
    var dueStr = String((hasDue ? r.dueDate : (r && r.date)) || '').slice(0, 10);
    var mStr = String(month || DATA_END).slice(0, 7);
    // v68：纯日期比较（都取当天 00:00 的 UTC 时间戳）。以前拿「月末 23:59:59」减「到期日 00:00」，
    // 到期日正好是月末时会差出 0.99 天、四舍五入成逾期 1 天 —— 对账单导入的应收就是这种情况。
    var due = Date.parse(dueStr + 'T00:00:00Z');
    var end = /^\d{4}-\d{2}$/.test(mStr) ? Date.parse(mStr + '-' + (daysInMonth(mStr) < 10 ? '0' : '') + daysInMonth(mStr) + 'T00:00:00Z') : toTs(mStr);
    if (!isFinite(due) || !isFinite(end)) return { overdue: 0, notDue: false, leftDays: 0, valid: false, noDue: true };
    var diff = Math.round((end - due) / 86400000);
    // v68：diff === 0 是「正好到期当天」，算未到期。以前算成逾期 0 天，落进「逾期 1–30 天」
    // 那一档 —— 对账单导入的应收单日期就是期末日，于是当月 100% 被判成已逾期。
    return { overdue: diff > 0 ? diff : 0, notDue: diff <= 0, leftDays: diff < 0 ? -diff : 0, valid: true, noDue: !hasDue };
  }
  var AGING_LABELS = ['未到期', '逾期 1–30 天', '逾期 31–60 天', '逾期 61–90 天', '逾期 90 天以上'];
  function agingBucketIndex(info) {
    if (info.notDue) return 0;
    if (info.overdue <= 30) return 1;
    if (info.overdue <= 60) return 2;
    if (info.overdue <= 90) return 3;
    return 4;
  }
  // 本月到期的未付余额（跨月账单也算：只看 dueDate 落在本月且尚未付清的单据）
  function dueOpenInMonth(kind, month) {
    var pool = (db.records[kind] || []).filter(function (r) {
      if (r.status === '已作废') return false;
      if (String(r.dueDate || '').slice(0, 7) !== month) return false;
      var open = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      return open > 0.005;
    });
    var amount = 0, overdueCount = 0;
    pool.forEach(function (r) {
      amount += (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (overdueInfo(r, month).overdue > 0) overdueCount++;
    });
    return { amount: round2(amount), count: pool.length, overdueCount: overdueCount };
  }
  // 本月真实发生的实付/实收：优先读冲销明细 settledBy 的月份，其次退回本月单据自身的 paid
  function paidInMonth(kind, month) {
    var side = kind === 'payable' ? 'pay' : 'collect';
    var total = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var sb = r.settledBy || [];
      var hit = false;
      sb.forEach(function (x) {
        if (!x) return;
        if (side === 'pay' ? !x.pay : !x.collect) return;
        var at = String(x.at || '').slice(0, 7);
        if (at === month) { total += (+x.amt || 0); hit = true; }
      });
      if (!hit && !sb.length && String(r.date || '').slice(0, 7) === month) total += (+r.paid || 0);
    });
    return round2(total);
  }
  // 统一账龄分桶：全部按「约定回款日 / 到期日」算，结构图、KPI、对账表、PPT 共用这一个口径
  function agingBuckets(kind, month) {
    var rows = openBook(kind, month);
    var items = AGING_LABELS.map(function (l) { return { label: l, amount: 0, count: 0, pct: 0 }; });
    var total = 0, noDue = 0;
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      // v71：在途的钱还没到账，不算逾期（否则业务员刚收完还挨催）
      if (kind === 'receivable') v = round2(v - transitOf(r));
      if (v <= 0.005) return;
      var od = overdueInfo(r, month);
      if (od.noDue) noDue++;
      var i = agingBucketIndex(od);
      items[i].amount = items[i].amount + v;
      items[i].count++;
      total += v;
    });
    items.forEach(function (b) { b.amount = round2(b.amount); b.pct = total ? b.amount / total : 0; });
    // noDue：没填约定回款日的单数。这些单只能按开单日算账龄，界面上要说一句，别假装精确。
    return { items: items, total: round2(total), count: rows.length, noDue: noDue };
  }
  // 到期分布：已逾期 / 未来 1–30 / 31–60 / 61–90 / 90 天以上
  function dueDistribution(kind, month, horizon) {
    horizon = horizon || 90;
    var rows = openBook(kind, month);
    var items = [
      { label: '已逾期', value: 0, count: 0 },
      { label: '未来 1–30 天', value: 0, count: 0 },
      { label: '未来 31–60 天', value: 0, count: 0 },
      { label: '未来 61–90 天', value: 0, count: 0 },
      { label: '90 天以上', value: 0, count: 0 }
    ];
    var past = 0, d30 = 0, d60 = 0, d90 = 0, later = 0;
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var info = overdueInfo(r, month);
      var idx;
      if (!info.notDue) { past += v; idx = 0; }
      else if (info.leftDays <= 30) { d30 += v; idx = 1; }
      else if (info.leftDays <= 60) { d60 += v; idx = 2; }
      else if (info.leftDays <= 90) { d90 += v; idx = 3; }
      else { later += v; idx = 4; }
      items[idx].value = round2(items[idx].value + v);
      items[idx].count++;
    });
    return {
      month: month, kind: kind, horizon: horizon, items: items,
      past: round2(past), d30: round2(d30), d60: round2(d60), d90: round2(d90), later: round2(later),
      total: round2(past + d30 + d60 + d90 + later), count: rows.length
    };
  }
  // 周转天数：DSO（应收）/ DPO（应付）
  function turnover(kind, from, to) {
    from = from || MONTHS[0];
    to = to || (MONTHS[MONTHS.length - 1] || from);
    var ms = periodMonths(from, to);
    var span = ms.length * 30;
    var st = incomeStatementRange(from, to);
    var ar = balanceOf('receivable', to);
    var ap = balanceOf('payable', to);
    var base = kind === 'payable' ? st.cost : st.rev;
    var bal = kind === 'payable' ? ap : ar;
    var ratio = base > 0 ? (bal / base * span) : null;
    return {
      kind: kind, from: from, to: to, months: ms.length, span: span,
      base: round2(base), balance: round2(bal),
      ratio: ratio == null ? null : Math.round(ratio * 10) / 10,
      ar: round2(ar), ap: round2(ap), rev: round2(st.rev), cost: round2(st.cost)
    };
  }
  // 坏账准备（只算不写库）：>90 天 50%、61–90 天 20%、31–60 天 5%、未逾期 0
  function badDebtProvision(month, rates) {
    rates = Object.assign({ d30: 0.05, d60: 0.2, d90: 0.5 }, rates || {});
    var rows = openBook('receivable', month);
    var byBucket = AGING_LABELS.map(function (l) { return { label: l, base: 0, rate: 0, provision: 0 }; });
    var total = 0;
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var info = overdueInfo(r, month);
      var i = agingBucketIndex(info);
      var rate = 0;
      if (!info.notDue) rate = info.overdue > 90 ? rates.d90 : info.overdue > 60 ? rates.d60 : info.overdue > 30 ? rates.d30 : 0;
      byBucket[i].base = round2(byBucket[i].base + v);
      byBucket[i].provision = round2(byBucket[i].provision + v * rate);
      total += v * rate;
    });
    byBucket.forEach(function (b) {
      var info = AGING_LABELS.indexOf(b.label);
      b.rate = info === 0 ? 0 : info === 1 ? 0 : info === 2 ? rates.d30 : info === 3 ? rates.d60 : rates.d90;
    });
    var ar = balanceOf('receivable', month);
    return {
      month: month, rows: byBucket, total: round2(total), ar: round2(ar), pct: ar ? total / ar : 0, rates: rates,
      /* 《小企业会计准则》第六条：「小企业的资产不计提资产减值准备。」
         第十条：应收及预付款项的坏账损失应当于实际发生时计入营业外支出，同时冲减应收及预付款项
         —— 即「直接转销法」。所以本表只是账龄风险备查，不确认减值损失、不写入资产负债表。 */
      method: 'directWriteOff',
      standard: '《小企业会计准则》第六条 / 第十条',
      note: '小企业会计准则采直接转销法：不计提坏账准备、不确认资产减值损失。本表仅用于账龄风险备查，不入账、不影响资产负债表；实际发生坏账时直接计入营业外支出并冲减应收款项。'
    };
  }
  // 账龄迁徙：上月末各账龄段的余额，在本月末落到哪一段（含「已收回」）
  function agingMigration(fromMonth, toMonth) {
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var cols = ['已收回'].concat(AGING_LABELS);
    var grid = {};
    AGING_LABELS.forEach(function (a) { grid[a] = {}; cols.forEach(function (b) { grid[a][b] = 0; }); });
    var rowsOut = [];
    (db.records.receivable || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var amtFrom = openAtMonth(r, fromMonth, idx);
      if (amtFrom <= 0.005) return;
      var rem = openAtMonth(r, toMonth, idx);
      var bf = AGING_LABELS[agingBucketIndex(overdueInfo(r, fromMonth))];
      var bt = rem <= 0.005 ? '已收回' : AGING_LABELS[agingBucketIndex(overdueInfo(r, toMonth))];
      grid[bf][bt] = round2(grid[bf][bt] + (rem <= 0.005 ? 0 : rem));
      if (rem <= 0.005) rowsOut.push({ from: bf, to: '已收回', party: r.party, amount: amtFrom, id: r.id });
    });
    var bodyRows = AGING_LABELS.map(function (a) {
      var row = { label: a, cells: cols.map(function (b) { return grid[a][b]; }) };
      row.total = round2(cols.reduce(function (s, b) { return s + grid[a][b]; }, 0));
      return row;
    });
    var totals = cols.map(function (b) { return round2(bodyRows.reduce(function (s, r) { return s + grid[r.label][b]; }, 0)); });
    return { from: fromMonth, to: toMonth, cols: cols, rows: bodyRows, totals: totals, total: round2(totals.reduce(function (a, b) { return a + b; }, 0)) };
  }
  // 单客户对账单：期初 + 本期应收发生 - 本期收回 = 期末
  function partyStatement(name, from, to) {
    from = from || MONTHS[0];
    to = to || (MONTHS[MONTHS.length - 1] || from);
    var prevM = (function () { var i = mIdx(from) - 1; return i >= 0 ? MONTHS[i] : null; })();
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });

    // 只按「应收单据 + 它的 settledBy 冲销明细」建流水，保证 期末余额 === 该客户应收余额
    var ars = (db.records.receivable || []).filter(function (r) {
      if (r.status === '已作废') return false;
      return (r.party || r.customer || '') === name;
    });

    var opening = 0;
    if (prevM) ars.forEach(function (r) {
      // 只看「开单月 <= 上月」的单据；未来月份的单据不能算进期初
      if (String(r.date || '').slice(0, 7) > prevM) return;
      opening += openAtMonth(r, prevM, idx);
    });

    var evts = [];
    ars.forEach(function (r) {
      var mk = String(r.date || '').slice(0, 7);
      if (mk >= from && mk <= to) {
        evts.push({
          date: String(r.date || '').slice(0, 10), kind: '应收', title: r.title || '',
          amount: +r.amount || 0, dir: 1, id: r.id,
          note: r.dueDate ? '约定 ' + r.dueDate : ''
        });
      }
      (r.settledBy || []).forEach(function (x) {
        if (!x || !x.amt) return;
        var at = String(x.at || idx[x.collect] || mk).slice(0, 7);
        if (at < from || at > to) return;
        var isPay = !!x.pay;
        evts.push({
          date: at + '-' + pad2(daysInMonth(at)), kind: isPay ? '付款' : '收款', title: '冲销 · ' + (r.title || ''),
          amount: +x.amt || 0, dir: -1, id: r.id + '#' + at, note: '关联单据 ' + r.id
        });
      });
    });

    evts.sort(function (a, b) {
      return String(a.date) < String(b.date) ? -1 : String(a.date) > String(b.date) ? 1 : (a.dir > b.dir ? -1 : 1);
    });
    var run = round2(opening);
    evts.forEach(function (e) { run = round2(run + e.dir * e.amount); e.balance = run; });

    var sales = round2(evts.filter(function (e) { return e.dir > 0; }).reduce(function (s2, e) { return s2 + e.amount; }, 0));
    var collected = round2(evts.filter(function (e) { return e.dir < 0; }).reduce(function (s2, e) { return s2 + e.amount; }, 0));
    var arNow = round2(ars.reduce(function (s2, r) { return s2 + openAtMonth(r, to, idx); }, 0));

    // 预收挂账（收款单里没有对应应收单据的部分）单独提示，不进余额公式
    var unpaidCredit = 0;
    (db.records.collect || []).forEach(function (c) {
      if (c.status === '已作废') return;
      if ((c.party || '') !== name) return;
      var amt = +(c.recovered != null ? c.recovered : c.amount) || 0;
      var applied = (c.applied || []).reduce(function (s2, a) { return s2 + (+a.amt || 0); }, 0);
      if (amt - applied > 0.005) unpaidCredit += amt - applied;
    });

    return {
      party: name, from: from, to: to,
      opening: round2(opening), sales: sales, collected: collected,
      closing: round2(arNow), rows: evts, ar: arNow,
      credit: round2(unpaidCredit)
    };
  }
  // 催收日历：承诺回款日 + 近期到期 + 已逾期
  function collectCalendar(month, horizon) {
    horizon = horizon || 30;
    var rows = openBook('receivable', month);
    var promises = [], dueSoon = [], overdue = [];
    rows.forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var info = overdueInfo(r, month);
      var base = { id: r.id, party: r.party, title: r.title, amount: round2(v), dueDate: r.dueDate || '', overdueDays: info.overdue };
      if (!info.notDue) { overdue.push(base); return; }
      if (info.leftDays <= horizon) dueSoon.push(base);
    });
    (db.records.collect || []).forEach(function (c) {
      if (c.status === '已作废') return;
      var p = String(c.promiseDate || '').slice(0, 10);
      if (!p) return;
      var i = mIdx(p.slice(0, 7));
      if (i < 0) return;
      if (p.slice(0, 7) < month) return;
      var limit = monthEndTs(month) + horizon * 86400000;
      if (toTs(p) > limit) return;
      promises.push({
        id: c.id, party: c.party, title: c.title, promiseDate: p,
        amount: round2(+(c.recovered != null ? c.recovered : c.amount) || 0),
        round: c.round || '', linkId: c.linkId || ''
      });
    });
    promises.sort(function (a, b) { return a.promiseDate < b.promiseDate ? -1 : 1; });
    overdue.sort(function (a, b) { return b.amount - a.amount; });
    dueSoon.sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : 1; });
    return {
      month: month, horizon: horizon, promises: promises, dueSoon: dueSoon, overdue: overdue,
      promiseTotal: round2(promises.reduce(function (s, x) { return s + x.amount; }, 0)),
      dueTotal: round2(dueSoon.reduce(function (s, x) { return s + x.amount; }, 0)),
      overdueTotal: round2(overdue.reduce(function (s, x) { return s + x.amount; }, 0))
    };
  }
  // AR / AP 余额与净头寸走势
  function netPosition(from, to, limit) {
    from = from || MONTHS[0];
    to = to || (MONTHS[MONTHS.length - 1] || from);
    var ms = periodMonths(from, to);
    if (limit && ms.length > limit) ms = ms.slice(-limit);
    var labels = [], ar = [], ap = [], net = [];
    ms.forEach(function (m) {
      var a = balanceOf('receivable', m), p = balanceOf('payable', m);
      labels.push(mShort(m)); ar.push(a); ap.push(p); net.push(round2(a - p));
    });
    return { labels: labels, months: ms, ar: ar, ap: ap, net: net };
  }
  // 期间内最后一个有业务数据的月份（资产负债表/勾稽/预测都该看它，而不是空月份）
  function lastDataMonth(upto) {
    var found = {};
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var m = String(r.date || '').slice(0, 7);
        if (!m) return;
        if (upto && m > upto) return;
        found[m] = 1;
      });
    });
    var ms = Object.keys(found).sort();
    return ms.length ? ms[ms.length - 1] : (upto || null);
  }
  // 期间版资产负债表（时点数，取期间末最后一个有数据的月份）
  function balanceSheetRange(from, to) {
    var asOf = lastDataMonth(to) || to;
    var bs = balanceSheet(asOf);
    bs.asOf = asOf;
    bs.periodFrom = from;
    bs.periodTo = to;
    bs.isStale = (asOf !== to);
    return bs;
  }

  // 删除应收/应付单时，把收款单/付款单里指向它的冲销记录一起摘掉，避免两边对不上
  function unlinkSettlements(kind, r) {
    if (!r) return;
    var side = kind === 'receivable' ? 'collect' : 'payable';
    var linked = (r.settledBy || []).slice();
    linked.forEach(function (x) {
      var c = (db.records[side] || []).filter(function (o) { return o.id === x.collect; })[0];
      if (!c || !c.applied) return;
      c.applied = c.applied.filter(function (a) { return a.id !== r.id; });
      c.settled = round2(Math.max(0, (+c.settled || 0) - (+x.amt || 0)));
    });
    r.settledBy = [];
  }

  /* ---------- v67 拆耦说明 ----------
     原「模块联动二：开票回写收入」整段已删除（billableIncome / billIncome / revertBill）。
     应收与收入一律以对账单录入为准；开票只是另一套并行的台账（票面、税额、进销项），
     互不冲销、互不回写。老数据里残留的 invoiced / billedBy / applied 字段只是历史痕迹，不再参与任何计算。 */
  var currentCollectId = null;   // 当前正在写入的收款单 id，供 settleInMonth 回填 settledBy
  var currentPayId = null;       // 付款侧同理

  /* ---------- E-8 损益补齐（v14）：让「权益可推导性」差额收敛 ----------
     根因：本工具不是复式记账，收入/费用记录只进利润表，不会自动生成应收应付或资金流水，
     于是资产负债表权益只能取「资产−负债」的平衡数，与「实收资本+利润+留存」推导数之间
     出现差额。补齐策略（按用户口径二选一，纯增量、可撤销）：
       · 资金口径：收入→资金流入(actualIn)、费用→资金流出(actualOut)
       · 往来口径：收入→应收单(openAmt=未收)、费用→应付单(openAmt=未付)
     已挂过的记录打 `linkedPnl` 标记，不会重复补；再次调用返回 skipped。 */
  function pnlGap(month) {
    var bs = balanceSheet(month);
    return r2(bs.equityAdjust || 0);
  }
  function pnlLinkStatus(month) {
    var rows = [];
    (['income', 'expense']).forEach(function (k) {
      monthly(k, month).forEach(function (r) {
        if (!live(r)) return;
        rows.push({
          id: r.id, mod: k, title: r.title || '', amount: +r.amount || 0,
          linked: !!r.linkedPnl,
          mode: r.linkedPnl || ''
        });
      });
    });
    return rows;
  }
  function linkPnl(k, id, mode, opt) {
    if (k !== 'income' && k !== 'expense') return null;
    var arr = db.records[k] || [];
    var r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r || !live(r)) return null;
    if (r.linkedPnl) return null;
    mode = mode === 'arap' ? 'arap' : 'fund';
    opt = opt || {};
    if (!guardClosed(k, r.date, opt)) return null;
    var amt = round2(+r.amount || 0);
    var beforeM = String(r.date || '').slice(0, 7);
    var created = [];
    if (mode === 'fund') {
      var field = k === 'income' ? 'actualIn' : 'actualOut';
      // 已填过实际收付的：沿用该金额，syncActualFlow 会更新已有流水；
      // 没填的：按全额生成一条资金流水，同时回填实际收付字段保持口径统一。
      var useAmt = round2(+r[field] || amt);
      var existingFlow = actualFlowOf(k, id);
      // 已经手工登记过资金流水（含演示账套的「经营回款」）的单据，一键补齐时只打标记，
      // 不再生成第二条流水 —— 否则同一笔业务资金被计两次，平衡差额反而扩大。
      if (useAmt > 0.005 && !existingFlow.length) {
        r[field] = useAmt;
        var fl = syncActualFlow(k, r);
        if (fl) created.push({ mod: 'fund', rec: fl });
      }
    } else {
      var targetK = k === 'income' ? 'receivable' : 'payable';
      var rec2 = {
        date: r.date, title: (k === 'income' ? '补齐应收 · ' : '补齐应付 · ') + (r.title || ''),
        party: r.party || '', amount: amt, openAmt: amt, status: '待审核',
        source: 'pnlLink', sourceId: r.id, sourceMod: k
      };
      var ar = addRecord(targetK, rec2, { noUndo: true });
      if (ar) created.push({ mod: targetK, rec: ar });
    }
    r.linkedPnl = mode;
    pushUndo({ type: 'pnlLink', mod: k, rec: Object.assign({}, r), created: created, label: '损益补齐「' + (r.title || r.id) + '」' });
    logAudit('pnlLink', k, r, { mode: mode, created: created.length });
    // v15：批量补挂时 defer 掉逐笔重算，循环结束统一重算一次（O(n²) → O(n)）
    if (!opt.defer) { rebuildMonths(); rebuildAllSeries(); save(true); }
    return { mod: k, id: id, mode: mode, created: created };
  }
  // v15：按勾选清单批量补挂。ids 形如 'income:rec-xxx'
  function linkPnlMany(month, mode, ids) {
    var ok = 0, skipped = 0, results = [];
    (ids || []).forEach(function (token) {
      var i = String(token).indexOf(':');
      if (i <= 0) { skipped++; return; }
      var k = String(token).slice(0, i), id = String(token).slice(i + 1);
      var r = linkPnl(k, id, mode, { defer: true });
      if (r) { ok++; results.push(r); } else skipped++;
    });
    if (ok) { rebuildMonths(); rebuildAllSeries(); save(true); }
    return { month: month, mode: mode, done: ok, skipped: skipped, results: results };
  }
  function unlinkPnl(mod, id) {
    var arr = db.records[mod] || [];
    var r = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { r = arr[i]; break; }
    if (!r || !r.linkedPnl) return null;
    var mode = r.linkedPnl;
    var created = [];
    if (mode === 'arap') {
      created = (db.records[mod === 'income' ? 'receivable' : 'payable'] || []).filter(function (x) { return x.source === 'pnlLink' && x.sourceId === id; });
      created.forEach(function (x) { db.records[mod === 'income' ? 'receivable' : 'payable'] = (db.records[mod === 'income' ? 'receivable' : 'payable'] || []).filter(function (y) { return y.id !== x.id; }); });
    } else {
      removeActualFlow(mod, id);
      r[mod === 'income' ? 'actualIn' : 'actualOut'] = 0;
    }
    delete r.linkedPnl;
    logAudit('pnlUnlink', mod, r, { mode: mode });
    rebuildMonths(); rebuildAllSeries(); save(true);
    return { mod: mod, id: id, mode: mode, removed: created.length };
  }
  function linkPnlAll(month, mode) {
    var gapBefore = pnlGap(month);              // 必须在循环前捕获，否则 before/after 恒等
    var rows = pnlLinkStatus(month).filter(function (x) { return !x.linked; });
    var done = 0, skipped = 0;
    rows.forEach(function (x) {
      var res = linkPnl(x.mod, x.id, mode, { force: true });
      if (res) done++; else skipped++;
    });
    return {
      month: month, mode: mode, total: rows.length, done: done, skipped: skipped,
      gapBefore: gapBefore, gapAfter: pnlGap(month),
      warning: '批量补挂只适用于「新录入、尚未手工登记资金/往来」的单据。演示账套或已手工录过资金流水的账套补挂会重复计算资产，使平衡差额扩大而非收敛。'
    };
  }

  /* ---------- E-9 折旧计提引擎（v14）----------
     固定资产模块已有「原值 / 累计折旧 / 折旧年限」字段，但只会手填，不会自动按月计提。
     本引擎按 直线法（原值 ÷ 年限 ÷ 12）逐月计提，额度封顶在「原值 − 累计折旧」，
     每条资产按 assetId 去重，已提过的月份跳过。生成的计提记录进 asset 模块，
     dep=月折旧、original=0，因此自动进入资产负债表的累计折旧与间接法核对；
     折旧按功能分摊进营业成本/管理/销售/研发费用，同步进入利润表（见 depreciationBreak）。
     折旧非付现，不生成资金流水；现金流量表只在间接法补充资料中体现。 */
  // v15：折旧起算月 = 购入月的下一个月（当月增加的固定资产，下月起计提折旧）。
  // 没有录入日期的老资产不设起算月，按调用月处理，避免历史数据突然停止计提。
  function depStartMonth(a) {
    var acq = String(a.date || '').slice(0, 7);
    return acq ? mShift(acq, 1) : null;
  }
  // v15：资产在 month 是否仍应计提。
  // 处置当月照提、次月起停提；标了「停用 / 已处置」但没填处置日期的，直接停提。
  function depActive(a, month) {
    var dz = String(a.disposedAt || '').slice(0, 7);
    if (dz && month > dz) return false;
    if (!dz && (a.assetState === '停用' || a.assetState === '已处置')) return false;
    var start = depStartMonth(a);
    if (start && month < start) return false;
    return true;
  }
  function depreciationPlan(assetId, month) {
    var a = (db.records.asset || []).filter(function (r) { return r.id === assetId; })[0];
    if (!a || !live(a) || a.source === 'depreciation' || a.source === 'disposal') return null;
    if (!depActive(a, month)) return null;
    var orig = round2(+a.original || 0);
    var life = +a.life || 0;
    if (orig <= 0 || life <= 0) return null;
    var monthlyAmt = round2(orig / (life * 12));
    if (monthlyAmt <= 0) return null;
    // 已提累计 = 本引擎生成、且指向同一台母资产的全部计提记录之和。
    // 注意：不读母资产的 dep 字段 —— 本系统 asset 模块是「每条记录独立计原值/折旧」，
    // 母资产 dep 通常保持 0，把累计写回它会让资产负债表累计折旧被重复加一遍。
    var depBefore = 0;
    (db.records.asset || []).forEach(function (r) {
      if (r.source === 'depreciation' && r.assetId === assetId) depBefore += (+r.dep || 0);
    });
    depBefore = round2(depBefore);
    var remain = round2(Math.max(0, orig - depBefore));
    var amt = round2(Math.min(monthlyAmt, remain));
    if (amt <= 0) return null;
    return {
      assetId: a.id, title: assetLabel(a), month: month, original: orig,
      depBefore: depBefore, life: life, monthly: monthlyAmt,
      amount: amt, remainAfter: round2(remain - amt),
      startMonth: depStartMonth(a), budgetItem: a.budgetItem || '管理费用'
    };
  }
  function depreciationDone(assetId, month) {
    return (db.records.asset || []).some(function (r) {
      return r.source === 'depreciation' && r.assetId === assetId && r.depMonth === month;
    });
  }
  // v15：本月还差几个月没提 —— 用于在弹窗里提前告知「有 3 台资产缺 7 个月」，不再闷头只提当月。
  function depreciationPending(month) {
    var rows = [];
    (db.records.asset || []).forEach(function (a) {
      if (!live(a) || a.source === 'depreciation' || a.source === 'disposal') return;
      if (!depActive(a, month)) return;
      var start = depStartMonth(a) || month;
      if (start > month) return;
      var months = [], cur = start;
      while (cur <= month) {
        if (!depreciationDone(a.id, cur) && !isClosed(cur)) months.push(cur);
        cur = mShift(cur, 1);
      }
      if (!months.length) return;
      var p = depreciationPlan(a.id, months[0]);
      rows.push({
        assetId: a.id, title: assetLabel(a), months: months, pending: months.length,
        amount: p ? round2(p.monthly * months.length) : 0
      });
    });
    return rows;
  }
  function runDepreciation(month, opt) {
    month = month || DATA_END;
    opt = opt || {};
    // v15：关账月份直接拒绝，不再靠 addRecord 内部拦截后静默跳过（那样 UI 会误报「已提满」）
    if (isClosed(month) && !opt.force) {
      return { month: month, blocked: 'closed', done: [], skipped: [], backfilled: 0, closedSkipped: 0, total: 0, amount: 0 };
    }
    var done = [], skipped = [], created = [], closedSkipped = 0;
    (db.records.asset || []).slice().forEach(function (a) {
      if (!live(a) || a.source === 'depreciation' || a.source === 'disposal') return;
      if (!depActive(a, month)) { skipped.push(a.id); return; }
      var start = depStartMonth(a) || month;
      if (start > month) { skipped.push(a.id); return; }
      var cur = start, made = 0;
      while (cur <= month) {
        if (isClosed(cur)) { if (cur === month) closedSkipped++; cur = mShift(cur, 1); continue; }
        if (depreciationDone(a.id, cur)) { cur = mShift(cur, 1); continue; }
        var p = depreciationPlan(a.id, cur);
        if (!p) break;                       // 已提满 / 已处置，后续月份也不用再提
        var depRec = addRecord('asset', {
          // v16：只写这条记录真正需要的字段。以前带上 original:0 / life / status，
          // 单条 265 字节，500 条多占 30% 空间，列表里还多出几列空值。
          date: cur + '-28', title: '折旧 · ' + assetLabel(a), category: a.category || '',
          dep: p.amount, source: 'depreciation', assetId: a.id, depMonth: cur, depRun: month
        }, { noUndo: true, silent: true, batch: true });
        if (!depRec) break;
        // 不回写母资产的 dep：本系统 asset 模块每条记录独立计原值/折旧，
        // 累计折旧由所有 source='depreciation' 记录的 dep 求和得出（见 depreciationPlan）。
        done.push({ assetId: a.id, month: cur, amount: p.amount });
        created.push({ mod: 'asset', rec: depRec });
        made++;
        cur = mShift(cur, 1);
      }
      if (!made) skipped.push(a.id);
    });
    if (created.length) {
      pushUndo({ type: 'depreciation', month: month, created: created, label: month + ' 折旧计提 ' + created.length + ' 条' });
      logAudit('depreciation', 'asset', null, { month: month, count: created.length });
      rebuildMonths(); rebuildAllSeries(); save(true);
    }
    var backfilled = done.filter(function (d) { return d.month !== month; }).length;
    return {
      month: month, done: done, skipped: skipped, created: created.length,
      backfilled: backfilled, closedSkipped: closedSkipped,
      total: done.length, amount: round2(done.reduce(function (s, d) { return s + d.amount; }, 0))
    };
  }
  function undoDepreciation(month) {
    // v15：按「本次计提批次」撤销 —— 补提会把往月记录一起建出来，只删当月会留下半截数据。
    var created = (db.records.asset || []).filter(function (r) {
      return r.source === 'depreciation' && (r.depRun === month || (!r.depRun && r.depMonth === month));
    });
    if (!created.length) return null;
    db.records.asset = (db.records.asset || []).filter(function (r) {
      return !(r.source === 'depreciation' && (r.depRun === month || (!r.depRun && r.depMonth === month)));
    });
    logAudit('depreciationUndo', 'asset', null, { month: month, count: created.length });
    rebuildMonths(); rebuildAllSeries(); save(true);
    return { month: month, removed: created.length };
  }

  /* ---------- v16：资产处置 ----------
     以前「处置」只是一个状态标签：卖掉的设备照样计提，处置损益也没人算。
     现在一次处置做三件事：
       1) 生成处置记录（source='disposal'）：原值/累计折旧按负数冲回资产负债表；
          处置收入 − 清理费用 − 账面净值 = 处置损益；
       2) 处置当月照提（先把当月折旧补上再算净值），次月起停提；
       3) 处置损益进利润表「营业外收支」——利得进营业外收入，损失进营业外支出。
     卖设备的钱通常走银行，不在资金台账自动生成，避免和手工流水重复计。 */
  function assetAccum(assetId, uptoMonth) {
    var s2 = 0;
    (db.records.asset || []).forEach(function (r) {
      if (r.source === 'depreciation' && r.assetId === assetId && live(r) && String(r.depMonth || '') <= uptoMonth) s2 += (+r.dep || 0);
    });
    return round2(s2);
  }
  function disposalOf(assetId) {
    return (db.records.asset || []).filter(function (r) { return r.source === 'disposal' && r.assetId === assetId; })[0] || null;
  }
  function disposeAsset(assetId, opt) {
    opt = opt || {};
    var a = (db.records.asset || []).filter(function (r) { return r.id === assetId; })[0];
    if (!a) return { error: '资产不存在' };
    if (a.source === 'depreciation' || a.source === 'disposal') return { error: '请选择资产原始记录，不要选折旧或处置记录' };
    if (disposalOf(assetId)) return { error: '该资产已处置过，先撤销原处置' };
    var orig = round2(+a.original || 0);
    if (orig <= 0) return { error: '资产原值为 0，无法计算处置损益' };
    var date = String(opt.date || '').slice(0, 10) || (((db.ui && db.ui.month) ? db.ui.month : DATA_END) + '-28');
    var month = date.slice(0, 7);
    if (isClosed(month)) return { error: '处置日期所在月份已关账，请先取消关账' };
    // 处置当月照提：当月还没提的话先补上，否则净值会多算一个月折旧
    var pend = depreciationPlan(assetId, month);
    if (pend && pend.amount > 0) {
      addRecord('asset', {
        date: month + '-28', title: '折旧 · ' + assetLabel(a), category: a.category || '',
        dep: pend.amount, source: 'depreciation', assetId: assetId, depMonth: month, depRun: 'dispose'
      }, { noUndo: true, silent: true, batch: true });
    }
    var acc = assetAccum(assetId, month);
    var net = round2(Math.max(0, orig - acc));
    var income = round2(+opt.income || 0);
    var fee = round2(+opt.fee || 0);
    var gain = round2(income - fee - net);
    var rec = addRecord('asset', {
      date: date, title: '处置 · ' + assetLabel(a), amount: income,
      original: round2(-orig), dep: round2(-acc),
      source: 'disposal', assetId: assetId,
      disposalIncome: income, disposalFee: fee, disposalNet: net, disposalGain: gain,
      remark: opt.remark || ''
    }, { batch: true });
    updateRecordRaw('asset', assetId, Object.assign({}, a, { assetState: '已处置', disposedAt: date }));
    rebuildMonths(); rebuildAllSeries(); save(true);
    logAudit('dispose', 'asset', assetId, { net: net, gain: gain });
    return { rec: rec, net: net, acc: acc, income: income, fee: fee, gain: gain, date: date };
  }
  function undispose(assetId) {
    var d = disposalOf(assetId);
    if (!d) return null;
    db.records.asset = (db.records.asset || []).filter(function (r) { return r.id !== d.id; });
    var a = (db.records.asset || []).filter(function (r) { return r.id === assetId; })[0];
    if (a) updateRecordRaw('asset', assetId, Object.assign({}, a, { assetState: '正常', disposedAt: '' }));
    rebuildMonths(); rebuildAllSeries(); save(true);
    logAudit('undispose', 'asset', assetId, {});
    return { assetId: assetId, removed: d.id };
  }
  // 处置损益按月份汇总：利得进营业外收入，损失进营业外支出
  function disposalSplit(month) {
    var gain = 0, loss = 0;
    (db.records.asset || []).forEach(function (r) {
      if (!live(r) || r.source !== 'disposal') return;
      if (String(r.date || '').slice(0, 7) !== month) return;
      var g = +r.disposalGain || 0;
      if (g > 0) gain += g; else loss += -g;
    });
    return { gain: round2(gain), loss: round2(loss) };
  }

  // v16：折旧计划表 —— 每台资产在本月的月折旧、已提累计、净值、剩余月数、状态
  function depreciationSchedule(month) {
    month = month || DATA_END;
    var out = [];
    (db.records.asset || []).forEach(function (a) {
      if (!live(a) || a.source === 'depreciation' || a.source === 'disposal') return;
      var orig = round2(+a.original || 0);
      if (orig <= 0) return;
      var life = +a.life || 0;
      var acc = assetAccum(a.id, month);
      var p = depreciationPlan(a.id, month);
      var monthly = p ? p.monthly : (life > 0 ? round2(orig / (life * 12)) : 0);
      var net = round2(Math.max(0, orig - acc));
      var disp = disposalOf(a.id);
      out.push({
        assetId: a.id, name: assetLabel(a), category: a.category || '',
        original: orig, life: life, monthly: monthly, acc: acc, net: net,
        remainMonths: monthly > 0 ? Math.ceil(net / monthly) : 0,
        done: depreciationDone(a.id, month),
        plan: p ? p.amount : 0,
        state: disp ? '已处置' : (a.assetState || '正常'),
        disposedAt: a.disposedAt || (disp ? disp.date : '')
      });
    });
    return out;
  }

  /* ---------- 模块联动三：报销付款 → 资金流出 ----------
     报销单点「付款」，自动生成一条资金台账的流出记录，
     资金余额、现金流量表、勾稽三处同时跟着动。 */
  function payExpense(id) {
    var arr = db.records.expense || [];
    var r = arr.filter(function (x) { return x.id === id; })[0];
    if (!r) return null;
    var total = +r.amount || 0;
    var paid = +r.paid || 0;
    var rest = round2(total - paid);
    if (rest <= 0.005) return { done: true, rest: 0, fund: null };
    var month = String(r.date || '').slice(0, 7) || DATA_END;
    var fundRec = addRecord('fund', {
      date: r.date, title: '报销付款 · ' + (r.title || ''), party: r.applicant || r.party || '',
      dim: '流出', amount: rest, status: '已完成', account: '基本户',
      source: 'expense', sourceId: r.id
    }, { silentSettle: true });
    r.paid = round2(paid + rest);
    if (r.paid >= total - 0.005) r.status = '已完成';
    logAudit('pay', 'expense', r, { note: '生成资金流出 ' + num(rest) });
    rebuildRecvPaySeries();
    save(true);
    return { done: true, rest: rest, fund: fundRec };
  }

  /* ---------- v33：预算的「实际发生」从账里取，不再手填 ----------
     以前 actualAmt 只是记录上一个手填的数，跟账本毫无关系 —— 执行率、超支预警、
     标准成本三处全建在这个死数上。现在按预算科目的业务维度回账里取真实发生额：
       销售预算 → 营业收入（incomeStatement().rev，已剔除投资收益/营业外收入）
       管理预算 → 管理费用（expenseBreak().admin）
       研发预算 → 研发费用（expenseBreak().rd）
       资本预算 → 当月新增固定资产原值（不含折旧计提 / 处置记录）
       标准成本 → 成本模块当月归集额
     认不出维度的预算项仍然用手填的 actualAmt（老账套不受影响；记录上标
     actualMode:'manual' 的也一律用手填值，保证历史数字一个不变）。 */
  var BUDGET_AUTO_RULES = [
    { keys: ['销售', '收入', '营收'], label: '营业收入', pick: function (m) { return incomeStatement(m).rev; } },
    { keys: ['管理', '行政'], label: '管理费用', pick: function (m) { return expenseBreak(m).admin; } },
    { keys: ['研发', '技术'], label: '研发费用', pick: function (m) { return expenseBreak(m).rd; } },
    { keys: ['销售费用', '营销'], label: '销售费用', pick: function (m) { return expenseBreak(m).sell; } },
    { keys: ['资本', '投资', '设备', '资产'], label: '当月新增固定资产原值', pick: function (m) {
      return sum(monthly('asset', m).filter(function (r) {
        return r.source !== 'depreciation' && r.source !== 'disposal';
      }), function (r) { return +r.original || 0; });
    } },
    { keys: ['标准成本', '成本'], label: '当月归集成本', pick: function (m) { return total('cost', m); } }
  ];
  // v36：这条预算是按哪个口径自动取数的（给部门下钻显示用）
  function budgetAutoRuleName(title, dim) {
    var tag = String(dim || '') + '|' + String(title || '');
    for (var i = 0; i < BUDGET_AUTO_RULES.length; i++) {
      var rule = BUDGET_AUTO_RULES[i];
      for (var j = 0; j < rule.keys.length; j++) {
        if (tag.indexOf(rule.keys[j]) >= 0) return rule.label || '';
      }
    }
    return '';
  }
  function budgetAutoActual(title, dim, month) {
    var tag = String(dim || '') + '|' + String(title || '');
    for (var i = 0; i < BUDGET_AUTO_RULES.length; i++) {
      var rule = BUDGET_AUTO_RULES[i];
      for (var j = 0; j < rule.keys.length; j++) {
        if (tag.indexOf(rule.keys[j]) >= 0) {
          try { return r2(rule.pick(month)); } catch (e) { return null; }
        }
      }
    }
    return null;   // 认不出 → 退回手填值
  }
  // 单条预算记录在某月的「实际发生」：返回 { value, source: 'auto'|'manual' }
  function budgetActualOf(r, month) {
    if (r.actualMode === 'manual') {
      return { value: r.actualAmt != null ? r2(r.actualAmt) : r2(r.amount), source: 'manual' };
    }
    var auto = budgetAutoActual(r.title, r.dim, month);
    if (auto != null) return { value: auto, source: 'auto' };
    return { value: r.actualAmt != null ? r2(r.actualAmt) : r2(r.amount), source: 'manual' };
  }
  // 当月所有预算项的实际发生合计（KPI / 趋势图用）
  function budgetActual(month) {
    return r2(sum(liveRows('budget', month), function (r) { return budgetActualOf(r, month).value; }));
  }

  /* ---------- E-6 预算执行率预警 ---------- */
  function budgetAlert(month) {
    var rows = liveRows('budget', month);
    var autoCount = 0, manualCount = 0;
    var list = rows.map(function (r) {
      var b = +r.budgetAmt || 0;
      var act = budgetActualOf(r, month);
      if (act.source === 'auto') autoCount++; else manualCount++;
      var rate = b ? act.value / b : 0;
      return { id: r.id, title: r.title || r.dim || '', dim: r.dim, owner: r.owner || '',
        budget: r2(b), actual: r2(act.value), actualSource: act.source, rate: rate, over: rate > 1.0001 };
    }).sort(function (x, y) { return y.rate - x.rate; });
    var over = list.filter(function (x) { return x.over; });
    var totalBudget = sum(rows, function (r) { return r.budgetAmt; });
    var totalActual = 0;
    list.forEach(function (x) { totalActual += x.actual; });
    return { month: month, list: list, over: over, totalBudget: r2(totalBudget), totalActual: r2(totalActual),
      rate: totalBudget ? totalActual / totalBudget : 0, count: list.length, overCount: over.length,
      autoCount: autoCount, manualCount: manualCount };
  }

  /* ---------- 期间（月 / 季 / 年）聚合 ----------
     给「季度 / 年度总结 PPT」用。设计原则：所有期间数都由「逐月数据相加」得到，
     不另建一套口径 —— 这样季报的年累计、年报的分月明细，都能对回月度报表。 */
  function periodOf(month, mode) {
    mode = mode || 'month';
    var y = String(month || '').slice(0, 4), mi = +String(month || '').slice(5);
    if (!y || !mi) return { mode: 'month', from: month, to: month, name: mLabel(month), year: y };
    if (mode === 'quarter') {
      var q = Math.floor((mi - 1) / 3);
      return { mode: 'quarter', from: y + '-' + pad2(q * 3 + 1), to: y + '-' + pad2(q * 3 + 3),
        name: '第 ' + (q + 1) + ' 季度', year: y, q: q + 1 };
    }
    if (mode === 'year') return { mode: 'year', from: y + '-01', to: y + '-12', name: y + ' 年度', year: y };
    return { mode: 'month', from: month, to: month, name: mLabel(month), year: y };
  }

  // 期间内实际有账期的月份（区间可能与账期边界交叉，所以以 MONTHS 为准）
  function periodMonths(from, to) {
    var lo = from < to ? from : to, hi = from < to ? to : from;
    return MONTHS.filter(function (m) { return m >= lo && m <= hi; });
  }

  // 上一个同长度期间 / 去年同期期间
  function prevPeriodOf(month, mode) {
    var p = periodOf(month, mode);
    if (p.mode === 'quarter') return periodOf(mShift(p.from, -3), 'quarter');
    if (p.mode === 'year') return periodOf(mShift(p.from, -12), 'year');
    return periodOf(mShift(month, -1), 'month');
  }
  function samePeriodLastYear(month, mode) {
    var p = periodOf(month, mode);
    if (p.mode === 'quarter') return periodOf(mShift(p.from, -12), 'quarter');
    if (p.mode === 'year') return periodOf(mShift(p.from, -12), 'year');
    return periodOf(mShift(month, -12), 'month');
  }

  // 区间趋势（按 MONTHS 落在 [from,to] 内的月份）
  function trendRange(k, from, to) {
    var ms = periodMonths(from, to);
    var labels = ms.map(mShort);
    if (k === 'overview') {
      var inc = ms.map(function (m) { return total('income', m); });
      var exp = ms.map(function (m) { return opExpense(m); });
      var pro = ms.map(function (m, i) { return r2(inc[i] - exp[i]); });
      return { labels: labels, months: ms, income: inc, expense: exp, profit: pro, type: 'combo' };
    }
    var mode = (MODMAP[k] || {}).trendMode || 'sum';
    var series;
    if (mode === 'balance') series = ms.map(function (m) { return balanceOf(k === 'bankrec' ? 'bank' : k, m); });
    else series = ms.map(function (m) { return total(k, m); });
    return { labels: labels, months: ms, values: series, type: 'line' };
  }

  // 区间现金流量表：逐月经营/投资流水相加；净增加以「期末余额 − 期初余额」为准（与资产负债表恒等）
  function cashFlowRange(from, to) {
    var ms = periodMonths(from, to);
    var salesIn = 0, otherIn = 0, purchaseOut = 0, wageOut = 0, taxOut = 0, otherOut = 0;
    var investIn = 0, investOut = 0, finIn = 0, finOut = 0;
    ms.forEach(function (m) {
      var ff = fundFlowOf(m);
      salesIn += ff.salesIn; otherIn += ff.otherIn;
      purchaseOut += ff.purchaseOut; wageOut += ff.wageOut; taxOut += ff.taxOut; otherOut += ff.otherOut;
      investIn += ff.investIn; investOut += ff.investOut; finIn += ff.finIn; finOut += ff.finOut;
    });
    salesIn = r2(salesIn); otherIn = r2(otherIn);
    purchaseOut = r2(purchaseOut); wageOut = r2(wageOut); taxOut = r2(taxOut); otherOut = r2(otherOut);
    investIn = r2(investIn); investOut = r2(investOut); finIn = r2(finIn); finOut = r2(finOut);
    var opIn = r2(salesIn + otherIn);
    var opOut = r2(purchaseOut + wageOut + taxOut + otherOut);
    var opNet = r2(opIn - opOut);
    var invNet = r2(investIn - investOut);
    var finNet = r2(finIn - finOut);
    var head = ms.length ? ms[0] : from;
    var tail = ms.length ? ms[ms.length - 1] : to;
    var ci = mIdx(head) - 1;
    var begin = r2(ci >= 0 ? balanceOf('fund', MONTHS[ci]) : ((db.opening || {}).cash || 0));
    var end = r2(balanceOf('fund', tail));
    var net = r2(end - begin);
    var unfiled = r2(net - opNet - invNet - finNet);
    return {
      from: from, to: to, months: ms.length,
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
        { label: '经营活动产生的现金流量净额', value: opNet, level: 0, strong: true },
        { label: '二、投资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '收回投资收到的现金', value: investIn, level: 1 },
        { label: '购建固定资产、无形资产和其他长期资产支付的现金', value: '-' + num(investOut), level: 1 },
        { label: '投资活动产生的现金流量净额', value: invNet, level: 0, strong: true },
        { label: '三、筹资活动产生的现金流量', value: '', level: 0, strong: true },
        { label: '吸收投资收到的现金', value: finIn, level: 1 },
        { label: '偿还债务、分配利润支付的现金', value: '-' + num(finOut), level: 1 },
        { label: '筹资活动产生的现金流量净额', value: finNet, level: 0, strong: true },
        { label: '四、现金及现金等价物净增加额', value: net, level: 0, strong: true, total: true }
      ].concat(Math.abs(unfiled) > 0.005 ? [
        { label: '未分类现金流（核对项）', value: unfiled, level: 0, aux: true }
      ] : []),
      opNet: opNet, invNet: invNet, finNet: finNet, net: net, begin: begin, end: end,
      opIn: opIn, opOut: opOut, unfiled: unfiled,
      salesIn: salesIn, otherIn: otherIn,
      purchaseOut: purchaseOut, wageOut: wageOut, taxOut: taxOut, otherOut: otherOut,
      investIn: investIn, investOut: investOut, finIn: finIn, finOut: finOut
    };
  }

  // 区间结构（收入按维度 / 费用按科目）：逐月结构项按 label 汇总
  function structureRange(k, from, to) {
    var ms = periodMonths(from, to);
    var map = {}, order = [], unit = 'money';
    ms.forEach(function (m) {
      var st = structure(k, m);
      if (st.unit && unit === 'money') unit = st.unit;
      (st.items || []).forEach(function (it) {
        if (!map[it.label]) { map[it.label] = 0; order.push(it.label); }
        map[it.label] += (+it.value || 0);
      });
    });
    var items = order.map(function (lb) { return { label: lb, value: r2(map[lb]) }; })
      .sort(function (a, b) { return b.value - a.value; });
    return { unit: unit, items: items, months: ms.length };
  }

  // 区间预算执行
  // 预算基数不能用「有数据的月份相加」——账期只到 8 月时，年度预算会凭空少 4 个月。
  // 改成「该预算项的月度预算 × 期间自然月数」，这样年报的分母就是完整年度预算。
  function budgetAlertRange(from, to) {
    var ms = periodMonths(from, to);
    var map = {}, order = [], dataMonths = 0;
    ms.forEach(function (m) {
      var rows = liveRows('budget', m);
      if (rows.length) dataMonths++;
      rows.forEach(function (r) {
        var key = r.title || r.dim || '预算项';
        if (!map[key]) { map[key] = { title: key, dim: r.dim, owner: r.owner || '', mBudget: 0, budget: 0, actual: 0, auto: false }; order.push(key); }
        var b = +r.budgetAmt || 0, act = budgetActualOf(r, m);
        if (b > 0) map[key].mBudget = b;      // 取最近一个有值的月度预算作基数
        map[key].actual = r2(map[key].actual + act.value);
        if (act.source === 'auto') map[key].auto = true;
        if (!map[key].owner && r.owner) map[key].owner = r.owner;
      });
    });
    var nMonths = ms.length || 1;
    var list = order.map(function (k2) {
      var x = map[k2];
      x.budget = r2(x.mBudget * nMonths);
      x.rate = x.budget ? x.actual / x.budget : 0;
      x.over = x.rate > 1.0001;
      return x;
    }).sort(function (a, b) { return b.rate - a.rate; });
    var over = list.filter(function (x) { return x.over; });
    var tb = 0, ta = 0;
    list.forEach(function (x) { tb += x.budget; ta += x.actual; });
    return { from: from, to: to, months: nMonths, dataMonths: dataMonths, list: list, over: over,
      totalBudget: r2(tb), totalActual: r2(ta), rate: tb ? ta / tb : 0,
      count: list.length, overCount: over.length };
  }

  /* ---------- v34：责任预算（部门预算 vs 部门实际） ----------
     公司级预算只能回答「整体超没超」，回答不了「哪个部门在超」。
     这里按预算记录的「责任部门（owner）」归集预算与预算口径的实际发生，
     再把成本记录、费用记录按「业务对象/部门（party）」归集成明细来源。
     两列口径不同是有意的：
       · 预算 / 实际发生 —— 跟着预算项自己的取数口径（销售预算的自动实际是营业收入，不是销售费用）
       · 部门成本 / 部门费用 —— 按业务对象归集的明细，用来看「这个部门到底花了多少」
     所以本表不去强行让两列相等，而是在说明里写清楚。 */
  function ownerKeyOf(r) { return r.owner || r.party || '未指定部门'; }
  function ownerBudget(month) {
    var buds = liveRows('budget', month);
    var costs = liveRows('cost', month);
    var exps = liveRows('expense', month);
    var map = {}, order = [];
    function agg(name) {
      if (!map[name]) { map[name] = { name: name, budget: 0, actual: 0, cost: 0, expense: 0, items: [], auto: false, manual: false }; order.push(name); }
      return map[name];
    }
    buds.forEach(function (r) {
      var x = agg(ownerKeyOf(r));
      x.budget = r2(x.budget + (+r.budgetAmt || 0));
      var act = budgetActualOf(r, month);
      x.actual = r2(x.actual + act.value);
      if (act.source === 'auto') x.auto = true; else x.manual = true;
      if (r.dim || r.title) x.items.push(r.dim || r.title);
    });
    // v41：cost / expense 的部门统一走 ownerKeyOf（owner 优先，其次 party），
    // 与 budget 同口径；否则费用报销新加的「责任部门」永远归不进去。
    costs.forEach(function (r) { var x = agg(ownerKeyOf(r)); x.cost = r2(x.cost + (+r.amount || 0)); });
    exps.forEach(function (r) { var x = agg(ownerKeyOf(r)); x.expense = r2(x.expense + (+r.amount || 0)); });
    var list = order.map(function (k2) {
      var x = map[k2];
      x.rate = x.budget ? x.actual / x.budget : null;
      x.over = x.rate != null && x.rate > 1.0001;
      x.gap = x.budget ? r2(x.actual - x.budget) : null;
      x.spend = r2(x.cost + x.expense);
      return x;
    }).sort(function (a, b) {
      var av = a.rate == null ? -1 : a.rate, bv = b.rate == null ? -1 : b.rate;
      if (av !== bv) return bv - av;
      return b.spend - a.spend;
    });
    var tb = 0, ta = 0, tc = 0, te = 0;
    list.forEach(function (x) { tb += x.budget; ta += x.actual; tc += x.cost; te += x.expense; });
    return { month: month, list: list, count: list.length,
      totalBudget: r2(tb), totalActual: r2(ta), totalCost: r2(tc), totalExpense: r2(te),
      rate: tb ? ta / tb : null,
      noBudget: list.filter(function (x) { return !x.budget; }).length,
      overCount: list.filter(function (x) { return x.over; }).length };
  }

  // 区间版：预算基数按「月度预算 × 期间自然月数」（与 budgetAlertRange 同口径）
  function ownerBudgetRange(from, to) {
    var ms = periodMonths(from, to);
    var nMonths = ms.length || 1;
    var map = {}, order = [];
    function agg(name) {
      if (!map[name]) { map[name] = { name: name, mBudget: 0, budget: 0, actual: 0, cost: 0, expense: 0, items: [], auto: false, manual: false }; order.push(name); }
      return map[name];
    }
    ms.forEach(function (m) {
      liveRows('budget', m).forEach(function (r) {
        var x = agg(ownerKeyOf(r));
        var b = +r.budgetAmt || 0;
        if (b > 0) x.mBudget = b;
        var act = budgetActualOf(r, m);
        x.actual = r2(x.actual + act.value);
        if (act.source === 'auto') x.auto = true; else x.manual = true;
        if (r.dim || r.title) x.items.push(r.dim || r.title);
      });
      liveRows('cost', m).forEach(function (r) { var x = agg(ownerKeyOf(r)); x.cost = r2(x.cost + (+r.amount || 0)); });
      liveRows('expense', m).forEach(function (r) { var x = agg(ownerKeyOf(r)); x.expense = r2(x.expense + (+r.amount || 0)); });
    });
    var list = order.map(function (k2) {
      var x = map[k2];
      x.budget = r2(x.mBudget * nMonths);
      x.rate = x.budget ? x.actual / x.budget : null;
      x.over = x.rate != null && x.rate > 1.0001;
      x.gap = x.budget ? r2(x.actual - x.budget) : null;
      x.spend = r2(x.cost + x.expense);
      return x;
    }).sort(function (a, b) {
      var av = a.rate == null ? -1 : a.rate, bv = b.rate == null ? -1 : b.rate;
      if (av !== bv) return bv - av;
      return b.spend - a.spend;
    });
    var tb = 0, ta = 0, tc = 0, te = 0;
    list.forEach(function (x) { tb += x.budget; ta += x.actual; tc += x.cost; te += x.expense; });
    return { from: from, to: to, months: nMonths, list: list, count: list.length,
      totalBudget: r2(tb), totalActual: r2(ta), totalCost: r2(tc), totalExpense: r2(te),
      rate: tb ? ta / tb : null,
      noBudget: list.filter(function (x) { return !x.budget; }).length,
      overCount: list.filter(function (x) { return x.over; }).length };
  }

  // v35：责任预算趋势 —— 每个部门逐月的执行率，用来回答「这个部门是一直超，还是这个月才超」
  // 返回 { months:[{month,label,rows:[{name,budget,actual,rate,over}]}], owners:[{name,hit,over,avgRate}], monthsCount }
  function ownerBudgetTrend(endMonth, n) {
    n = n || 6;
    var ms = [];
    for (var i = n - 1; i >= 0; i--) ms.push(mShift(endMonth, -i));
    var owners = {}, order = [];
    var months = ms.map(function (m) {
      var ob = ownerBudget(m);
      var rows = ob.list.map(function (x) {
        if (!owners[x.name]) { owners[x.name] = { name: x.name, hit: 0, over: 0, budgetSum: 0, actualSum: 0, series: [] }; order.push(x.name); }
        var o = owners[x.name];
        if (x.rate != null) { o.hit++; if (x.over) o.over++; o.budgetSum += x.budget; o.actualSum += x.actual; }
        return { name: x.name, budget: x.budget, actual: x.actual, rate: x.rate, over: !!x.over };
      });
      // 每个部门在每月都留一个点位（没有预算的月份 rate 记 null），便于画线时断开
      order.forEach(function (nm) {
        var hit = rows.filter(function (r) { return r.name === nm; })[0];
        owners[nm].series.push(hit ? hit.rate : null);
      });
      return { month: m, rate: ob.rate, overCount: ob.overCount, rows: rows };
    });
    var list = order.map(function (nm) {
      var o = owners[nm];
      o.avgRate = o.budgetSum ? o.actualSum / o.budgetSum : null;
      o.trend = o.over >= 2 ? '连续超' : (o.over === 1 ? '偶发超' : (o.hit ? '未超' : '无预算'));
      return o;
    }).sort(function (a, b) {
      if (b.over !== a.over) return b.over - a.over;
      var av = a.avgRate == null ? -1 : a.avgRate, bv = b.avgRate == null ? -1 : b.avgRate;
      return bv - av;
    });
    return { endMonth: endMonth, monthsCount: ms.length, months: months, owners: list };
  }

  /* ---------- v36：责任预算按月留痕（历史快照） ----------
     之前 ownerBudget(month) 是纯实时计算：事后往 7 月补一张成本单，7 月的「执行率 82%」会立刻变成 85%，
     月报上印过的数字和现在看到的对不上。留痕 = 在某个时点把该月结果固化成快照，
     之后看历史就按当时的数看，实时重算仍可对比，差多少一眼可见。 */
  // v38：留痕的 key 既可以是单月（2026-08），也可以是区间（2026-07~2026-09）
  function snapKeyOf(from, to) { return from === to ? from : (from + '~' + to); }
  function snapIsRange(k) { return String(k || '').indexOf('~') >= 0; }
  function snapParts(k) {
    var t = String(k || '');
    if (t.indexOf('~') < 0) return { from: t, to: t, range: false };
    var q = t.split('~');
    return { from: q[0], to: q[1], range: true };
  }
  function operatorName() { return (db.settings && db.settings.operator) || ''; }
  function setOperator(name) {
    if (!db.settings) db.settings = {};
    db.settings.operator = String(name == null ? '' : name).trim().slice(0, 20);
    save(true);
    return db.settings.operator;
  }

  function ownerSnapSave(key, opt) {
    opt = opt || {};
    if (!db.ownerSnaps) db.ownerSnaps = {};
    var kk = String(key || '');
    var pr = snapParts(kk);
    if (!pr.from) return { ok: false, reason: 'empty', key: kk };
    var ob = pr.range ? ownerBudgetRange(pr.from, pr.to) : ownerBudget(pr.from);
    if (!ob.count) return { ok: false, reason: 'empty', key: kk };
    var existed = !!db.ownerSnaps[kk];
    var snap = {
      key: kk, kind: pr.range ? 'range' : 'month',
      month: pr.range ? null : pr.from,
      from: pr.range ? pr.from : null, to: pr.range ? pr.to : null,
      at: new Date().toISOString(), by: opt.by || 'manual', operator: operatorName(),
      list: ob.list.map(function (x) {
        return {
          name: x.name, budget: x.budget, actual: x.actual, cost: x.cost, expense: x.expense,
          rate: x.rate, over: !!x.over, gap: x.gap, spend: x.spend, items: (x.items || []).slice(0, 20)
        };
      }),
      totalBudget: ob.totalBudget, totalActual: ob.totalActual, totalCost: ob.totalCost,
      totalExpense: ob.totalExpense, rate: ob.rate, noBudget: ob.noBudget,
      overCount: ob.overCount, count: ob.count
    };
    db.ownerSnaps[kk] = snap;
    logAudit('ownerSnap', null, null, { key: kk, mode: existed ? 'overwrite' : 'new', count: ob.count });
    save(true);
    return { ok: true, key: kk, kind: snap.kind, count: ob.count, at: snap.at, existed: existed, snap: snap };
  }
  function ownerSnapGet(month) { return (db.ownerSnaps && db.ownerSnaps[month]) || null; }
  function ownerSnapDel(month) {
    if (!db.ownerSnaps || !db.ownerSnaps[month]) return false;
    delete db.ownerSnaps[month];
    logAudit('ownerSnapDel', null, null, { month: month });
    save(true);
    return true;
  }
  function ownerSnapList() {
    var o = db.ownerSnaps || {};
    return Object.keys(o).map(function (k) {
      var sn = o[k] || {};
      var pr = snapParts(k);
      return {
        key: k, month: pr.range ? null : k, kind: pr.range ? 'range' : 'month',
        from: pr.from, to: pr.to, range: pr.range,
        at: sn.at, by: sn.by, operator: sn.operator || '',
        count: sn.count, rate: sn.rate,
        totalBudget: sn.totalBudget, totalActual: sn.totalActual,
        overCount: sn.overCount, noBudget: sn.noBudget
      };
    }).sort(function (x, y) {
      // 最近留痕的排前面；同一时刻按 key 倒序，保证顺序稳定
      if (x.at !== y.at) return String(y.at || '') > String(x.at || '') ? 1 : -1;
      return x.key < y.key ? 1 : -1;
    });
  }
  // 看某月：有快照就按快照（历史口径），mode='live' 强制实时
  function ownerBudgetView(key, mode) {
    var mode2 = mode || 'auto';
    var kk = String(key || '');
    var pr = snapParts(kk);
    var snap = ownerSnapGet(kk);
    if (mode2 !== 'live' && snap) {
      return {
        key: kk, month: pr.range ? null : kk, pFrom: pr.from, pTo: pr.to, range: pr.range,
        list: snap.list, count: snap.count,
        totalBudget: snap.totalBudget, totalActual: snap.totalActual,
        totalCost: snap.totalCost, totalExpense: snap.totalExpense,
        rate: snap.rate, noBudget: snap.noBudget, overCount: snap.overCount,
        from: 'snap', snapAt: snap.at, snapBy: snap.by, snapOperator: snap.operator || ''
      };
    }
    var ob = pr.range ? ownerBudgetRange(pr.from, pr.to) : ownerBudget(pr.from);
    ob.key = kk;
    ob.month = pr.range ? null : kk;
    ob.pFrom = pr.from; ob.pTo = pr.to; ob.range = pr.range;
    ob.from = 'live';
    ob.snapAt = snap ? snap.at : null;
    ob.snapBy = null;
    ob.snapOperator = snap ? (snap.operator || '') : '';
    return ob;
  }
  // 快照 vs 现在重算：留痕之后又动了账，到底差在哪几个部门
  function ownerSnapDiff(key) {
    var snap = ownerSnapGet(key);
    if (!snap) return null;
    var pr = snapParts(key);
    var live = pr.range ? ownerBudgetRange(pr.from, pr.to) : ownerBudget(pr.from);
    var smap = {}, lmap = {}, order = [];
    (snap.list || []).forEach(function (x) { smap[x.name] = x; if (order.indexOf(x.name) < 0) order.push(x.name); });
    (live.list || []).forEach(function (x) { lmap[x.name] = x; if (order.indexOf(x.name) < 0) order.push(x.name); });
    var rows = order.map(function (nm) {
      var a = smap[nm], b = lmap[nm];
      var st;
      if (!b) st = '已消失';
      else if (!a) st = '新增';
      else if (Math.abs((+b.actual || 0) - (+a.actual || 0)) > 0.005 || Math.abs((+b.budget || 0) - (+a.budget || 0)) > 0.005) st = '变了';
      else st = '没变';
      return {
        name: nm, status: st,
        budgetS: a ? a.budget : null, budgetL: b ? b.budget : null,
        actualS: a ? a.actual : null, actualL: b ? b.actual : null,
        rateS: a ? a.rate : null, rateL: b ? b.rate : null,
        deltaActual: (!a || !b) ? null : r2(b.actual - a.actual),
        deltaBudget: (!a || !b) ? null : r2(b.budget - a.budget)
      };
    }).filter(function (r) { return r.status !== '没变'; });
    return {
      key: key, month: pr.range ? null : key, range: pr.range, pFrom: pr.from, pTo: pr.to,
      snapAt: snap.at, rows: rows, changed: rows.length,
      snapRate: snap.rate, liveRate: live.rate,
      snapActual: snap.totalActual, liveActual: live.totalActual,
      deltaActual: r2(live.totalActual - snap.totalActual),
      snapBudget: snap.totalBudget, liveBudget: live.totalBudget
    };
  }

  /* ---------- v36：部门下钻（这个部门的数到底由哪些单据组成） ---------- */
  function ownerDetail(name, month) {
    name = name || '';
    var ob = ownerBudget(month);
    var mine = ob.list.filter(function (x) { return x.name === name; })[0] || null;
    var buds = liveRows('budget', month).filter(function (r) { return ownerKeyOf(r) === name; });
    var costs = liveRows('cost', month).filter(function (r) { return ownerKeyOf(r) === name; });
    var exps = liveRows('expense', month).filter(function (r) { return ownerKeyOf(r) === name; });

    var budgetItems = buds.map(function (r) {
      var act = budgetActualOf(r, month);
      var bud = +r.budgetAmt || 0;
      var rule = act.source === 'auto' ? budgetAutoRuleName(r.title, r.dim) : '';
      return {
        id: r.id, date: r.date, title: r.title || '', dim: r.dim || r.title || '',
        budget: r2(bud), actual: act.value, source: act.source, rule: rule,
        rate: bud ? act.value / bud : null, over: bud ? act.value / bud > 1.0001 : false
      };
    }).sort(function (a, b) { return b.budget - a.budget; });

    function groupBy(arr, keyFn, valFn) {
      var m = {}, order = [];
      arr.forEach(function (r) {
        var kk = keyFn(r) || '未分类';
        if (!m[kk]) { m[kk] = { name: kk, amount: 0, count: 0 }; order.push(kk); }
        m[kk].amount = r2(m[kk].amount + valFn(r));
        m[kk].count++;
      });
      return order.map(function (kk) { return m[kk]; }).sort(function (a, b) { return b.amount - a.amount; });
    }
    var costByPool = groupBy(costs, function (r) { return r.pool || r.dim; }, function (r) { return +r.amount || 0; });
    var expByCat = groupBy(exps, function (r) { return r.budgetItem || r.dim; }, function (r) { return +r.amount || 0; });
    var costTotal = r2(costs.reduce(function (s2, r) { return s2 + (+r.amount || 0); }, 0));
    var expTotal = r2(exps.reduce(function (s2, r) { return s2 + (+r.amount || 0); }, 0));
    costByPool.forEach(function (g) { g.share = costTotal ? g.amount / costTotal : 0; });
    expByCat.forEach(function (g) { g.share = expTotal ? g.amount / expTotal : 0; });

    var trend = [];
    for (var i = 5; i >= 0; i--) {
      var m2 = mShift(month, -i);
      var row = ownerBudget(m2).list.filter(function (x) { return x.name === name; })[0];
      trend.push({
        month: m2,
        budget: row ? row.budget : 0, actual: row ? row.actual : 0,
        cost: row ? row.cost : 0, expense: row ? row.expense : 0,
        rate: row ? row.rate : null, over: row ? !!row.over : false
      });
    }

    return {
      month: month, name: name, found: !!mine, row: mine,
      budget: mine ? mine.budget : 0, actual: mine ? mine.actual : 0, rate: mine ? mine.rate : null,
      spend: r2(costTotal + expTotal), costTotal: costTotal, expTotal: expTotal,
      budgetItems: budgetItems,
      costs: costs.map(function (r) {
        return { id: r.id, date: r.date, title: r.title || '', pool: r.pool || r.dim || '',
          amount: r2(+r.amount || 0), qty: +r.qty || 0 };
      }).sort(function (a, b) { return b.amount - a.amount; }),
      expenses: exps.map(function (r) {
        return { id: r.id, date: r.date, title: r.title || '',
          cat: r.budgetItem || r.dim || '', amount: r2(+r.amount || 0) };
      }).sort(function (a, b) { return b.amount - a.amount; }),
      costByPool: costByPool, expByCat: expByCat, trend: trend,
      head: ownerHead(name)          // v39：部门负责人（没设就是空串）
    };
  }

  /* ---------- E-6b 预算调整留痕（原定 → 调整后 → 实际） ---------- */
  // month 传空 = 全部月份
  function budgetVersions(month) {
    var rows = month ? liveRows('budget', month) : (db.records.budget || []).filter(live);
    var list = [];
    rows.forEach(function (r) {
      var hist = Array.isArray(r.budgetHist) ? r.budgetHist : [];
      if (!hist.length) return;
      var orig = r.budgetOrig != null ? r2(r.budgetOrig) : r2(+hist[0].from || 0);
      var cur = r2(+r.budgetAmt || 0);
      var m = String(r.date || '').slice(0, 7);
      var act = budgetActualOf(r, month || m);
      var last = hist[hist.length - 1];
      list.push({
        id: r.id, date: r.date, month: m,
        title: r.title || r.dim || '', dim: r.dim || '', owner: r.owner || '',
        orig: orig, current: cur, delta: r2(cur - orig), count: hist.length,
        actual: r2(act.value), actualSource: act.source,
        rateOrig: orig ? act.value / orig : null,
        rateCur: cur ? act.value / cur : null,
        lastAt: last.at || '', note: last.note || '',
        // v38：谁改的（单机应用没有登录态，取设置里的「操作人」，没填就是空）
        by: last.by || '', byList: hist.map(function (h) { return h.by || ''; }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }),
        hist: hist
      });
    });
    list.sort(function (a, b) { return Math.abs(b.delta) - Math.abs(a.delta); });
    var up = 0, down = 0, totalOrig = 0, totalCur = 0, overOrig = 0, overCur = 0;
    list.forEach(function (x) {
      if (x.delta > 0) up += x.delta; else if (x.delta < 0) down += x.delta;
      totalOrig += x.orig; totalCur += x.current;
      if (x.rateOrig != null && x.rateOrig > 1.0001) overOrig++;
      if (x.rateCur != null && x.rateCur > 1.0001) overCur++;
    });
    return {
      month: month || '', list: list, count: list.length,
      up: r2(up), down: r2(down), net: r2(up + down),
      totalOrig: r2(totalOrig), totalCur: r2(totalCur),
      overOrig: overOrig, overCur: overCur
    };
  }
  // 给最近一条调整记录补一句原因（在「预算调整记录」弹窗里填，不打断录单）
  function budgetVersionNote(id, note) {
    var arr = db.records.budget || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id !== id) continue;
      var hist = Array.isArray(arr[i].budgetHist) ? arr[i].budgetHist : [];
      if (!hist.length) return false;
      hist[hist.length - 1].note = String(note || '').slice(0, 200);
      arr[i].budgetHist = hist;
      logAudit('update', 'budget', arr[i], { note: '调整原因' });
      save();
      return true;
    }
    return false;
  }
  // 两个月留痕并排比（快照 vs 快照）
  function ownerSnapCompare(monthA, monthB) {
    var A = (db.ownerSnaps || {})[monthA], B = (db.ownerSnaps || {})[monthB];
    if (!A || !B) return { ok: false, reason: !A ? 'noA' : 'noB', monthA: monthA, monthB: monthB };
    var map = {};
    function put(src, tag) {
      (src.list || []).forEach(function (x) {
        var k = x.name;
        if (!map[k]) map[k] = { name: k, budgetA: null, budgetB: null, actualA: null, actualB: null,
          costA: null, costB: null, expenseA: null, expenseB: null, rateA: null, rateB: null };
        map[k]['budget' + tag] = r2(+x.budget || 0);
        map[k]['actual' + tag] = r2(+x.actual || 0);
        map[k]['cost' + tag] = r2(+x.cost || 0);
        map[k]['expense' + tag] = r2(+x.expense || 0);
        map[k]['rate' + tag] = (x.rate == null ? null : x.rate);
      });
    }
    put(A, 'A'); put(B, 'B');
    var rows = Object.keys(map).map(function (k) {
      var x = map[k];
      x.status = (x.budgetA != null && x.budgetB != null) ? '共同' : (x.budgetB == null ? '仅 A' : '仅 B');
      x.deltaBudget = (x.budgetA != null && x.budgetB != null) ? r2(x.budgetB - x.budgetA) : null;
      x.deltaActual = (x.actualA != null && x.actualB != null) ? r2(x.actualB - x.actualA) : null;
      x.deltaCost = (x.costA != null && x.costB != null) ? r2(x.costB - x.costA) : null;
      x.deltaExpense = (x.expenseA != null && x.expenseB != null) ? r2(x.expenseB - x.expenseA) : null;
      x.deltaRate = (x.rateA != null && x.rateB != null) ? (x.rateB - x.rateA) : null;
      return x;
    });
    rows.sort(function (a, b) {
      var av = a.deltaActual == null ? -1e18 : Math.abs(a.deltaActual);
      var bv = b.deltaActual == null ? -1e18 : Math.abs(b.deltaActual);
      return bv - av;
    });
    return {
      ok: true, monthA: monthA, monthB: monthB,
      atA: A.at || '', atB: B.at || '', byA: A.by || '', byB: B.by || '',
      rateA: (A.rate == null ? null : A.rate), rateB: (B.rate == null ? null : B.rate),
      actualA: r2(+A.totalActual || 0), actualB: r2(+B.totalActual || 0),
      budgetA: r2(+A.totalBudget || 0), budgetB: r2(+B.totalBudget || 0),
      costA: r2(+A.totalCost || 0), costB: r2(+B.totalCost || 0),
      deltaActual: r2((+B.totalActual || 0) - (+A.totalActual || 0)),
      deltaBudget: r2((+B.totalBudget || 0) - (+A.totalBudget || 0)),
      deltaCost: r2((+B.totalCost || 0) - (+A.totalCost || 0)),
      deltaRate: (A.rate != null && B.rate != null) ? (B.rate - A.rate) : null,
      rows: rows,
      common: rows.filter(function (x) { return x.status === '共同'; }).length,
      onlyA: rows.filter(function (x) { return x.status === '仅 A'; }).length,
      onlyB: rows.filter(function (x) { return x.status === '仅 B'; }).length
    };
  }

  /* ================= v39：一页纸经营摘要 =================
     老板不会翻 9 张表。这里给 8 个关键数 + 几句话，一屏看完。
     每个数字都从既有口径算（利润表 / 现金流量表 / 未结清单据 / 责任预算 /
     成本差异 / 勾稽），不引入新口径 —— 「摘要跟报表对不上」是最难受的那种 bug。 */
  function onePager(month) {
    month = month || DATA_END;
    var f = monthFigures(month);
    var prev = monthFigures(mShift(month, -1));
    var lyM = String(+month.slice(0, 4) - 1) + month.slice(4);
    var ly = MONTHS.indexOf(lyM) >= 0 ? monthFigures(lyM) : null;
    var cf = cashFlow(month);
    var ob = ownerBudget(month);
    var cs = costStdCompare(month);
    var rc = reconcileCached(month);

    function openAgg(kind) {
      var rows = openBook(kind, month), amt = 0, od = 0, odN = 0, maxDays = 0, soon = 0, soonN = 0, noDue = 0;
      rows.forEach(function (r) {
        var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
        if (v <= 0.005) return;
        amt += v;
        if (!r.dueDate) noDue++;
        var info = overdueInfo(r, month);
        if (!info.notDue && info.overdue > 0) {
          od += v; odN++;
          if (info.overdue > maxDays) maxDays = info.overdue;
        } else if (info.leftDays > 0 && info.leftDays <= 7) { soon += v; soonN++; }
      });
      return {
        amt: r2(amt), overdue: r2(od), overdueCount: odN, maxDays: maxDays,
        soon: r2(soon), soonCount: soonN, noDue: noDue, count: rows.length
      };
    }
    var ar = openAgg('receivable'), ap = openAgg('payable');

    function chg(cur, base) {
      if (base == null || Math.abs(+base || 0) < 0.005) return null;
      return (cur - base) / Math.abs(base);
    }
    function chgTxt(r, word) {
      if (r == null) return (word || '环比') + ' 无基数';
      return (word || '环比') + (r >= 0 ? ' +' : ' ') + pct(r, 1);
    }

    var netRate = f.rev ? f.netProfit / f.rev : null;
    var arOdRate = ar.amt ? ar.overdue / ar.amt : null;
    var revChg = chg(f.rev, prev.rev), revYoy = ly ? chg(f.rev, ly.rev) : null;
    var netChg = chg(f.netProfit, prev.netProfit), netYoy = ly ? chg(f.netProfit, ly.netProfit) : null;

    var items = [];
    items.push({
      k: 'rev', label: '营业收入', value: f.rev, unit: 'money',
      sub: chgTxt(revChg) + (revYoy == null ? '' : ' · 同比 ' + (revYoy >= 0 ? '+' : '') + pct(revYoy, 1)),
      tone: revChg == null ? 'info' : (revChg < -0.1 ? 'warn' : 'ok')
    });
    items.push({
      k: 'net', label: '净利润', value: f.netProfit, unit: 'money',
      sub: (netRate == null ? '无收入' : '净利率 ' + pct(netRate, 1)) + (netYoy == null ? '' : ' · 同比 ' + (netYoy >= 0 ? '+' : '') + pct(netYoy, 1)),
      tone: f.netProfit < 0 ? 'bad' : (netRate != null && netRate < 0.05 ? 'warn' : 'ok')
    });
    items.push({
      k: 'cash', label: '现金净额', value: cf.net, unit: 'money',
      sub: '期末余额 ' + num(cf.end, 0) + ' · 经营净额 ' + signed(cf.opNet, 0),
      tone: cf.net < 0 ? 'warn' : 'ok'
    });
    items.push({
      k: 'ar', label: '应收未收', value: ar.amt, unit: 'money',
      sub: (ar.overdueCount ? ('其中逾期 ' + num(ar.overdue, 0) + '（' + pct(arOdRate, 1) + ' · ' + ar.overdueCount + ' 笔 · 最长 ' + ar.maxDays + ' 天）') : (ar.amt > 0 ? '全部在信用期内' : '没有未收款项')) +
        (ar.noDue ? ' · ' + ar.noDue + ' 笔未填约定回款日（按开票日算）' : ''),
      tone: ar.overdueCount ? (arOdRate > 0.3 ? 'bad' : 'warn') : 'ok'
    });
    items.push({
      k: 'ap', label: '应付未付', value: ap.amt, unit: 'money',
      sub: (ap.overdueCount ? ('其中已逾期 ' + num(ap.overdue, 0) + ' · ' + ap.overdueCount + ' 笔') : (ap.soonCount ? (ap.soonCount + ' 笔 ' + num(ap.soon, 0) + ' 将在 7 天内到期') : (ap.amt > 0 ? '都在 7 天以上' : '没有未付款项'))) +
        (ap.noDue ? ' · ' + ap.noDue + ' 笔未填约定付款日' : ''),
      tone: ap.overdueCount ? 'warn' : 'ok'
    });
    items.push({
      k: 'budget', label: '预算执行率', value: ob.rate == null ? null : Math.round(ob.rate * 1000) / 10, unit: 'pct',
      sub: ob.count ? (ob.count + ' 个部门 · ' + (ob.overCount ? ob.overCount + ' 个超支' : '没有超支') + (ob.noBudget ? ' · ' + ob.noBudget + ' 个有支出没预算' : '')) : '本月没下达预算',
      tone: ob.overCount ? 'bad' : (ob.rate != null && ob.rate > 0.9 ? 'warn' : 'ok')
    });
    items.push({
      k: 'cost', label: '成本对标准', value: cs.rate == null ? null : cs.rate, unit: 'pct',
      sub: cs.standard == null ? '没有标准成本可比' : ('实际 ' + num(cs.actual, 0) + ' / 标准 ' + num(cs.standard, 0) + ' · 差异 ' + signed(cs.variance, 0)),
      tone: cs.rate == null ? 'info' : (Math.abs(cs.rate) > 5 ? 'warn' : 'ok')
    });
    items.push({
      k: 'check', label: '数据勾稽', value: rc.failedCross || 0, unit: 'count',
      sub: (rc.failedCross ? (rc.failedCross + ' 项不通过，报表可信度打折') : '全部通过'),
      tone: rc.failedCross ? 'bad' : 'ok'
    });

    // —— 一句话判断：只写「需要你决定的那件事」，不写「一切正常」这种废话
    var verdicts = [];
    if (f.netProfit < 0) {
      verdicts.push({ tone: 'bad', text: '本月亏损 ' + num(Math.abs(f.netProfit), 0) + ' 元（净利率 ' + pct(netRate, 1) + '），先看是收入掉了还是成本费用顶上去了。' });
    } else if (netRate != null && netRate < 0.05) {
      verdicts.push({ tone: 'warn', text: '净利率只有 ' + pct(netRate, 1) + '，利润薄：毛利率 ' + pct(f.rev ? f.grossProfit / f.rev : 0, 1) + '，三项费用吃掉 ' + pct(f.rev ? f.expense / f.rev : 0, 1) + '。' });
    } else {
      verdicts.push({ tone: 'ok', text: '本月盈利 ' + num(f.netProfit, 0) + ' 元，净利率 ' + pct(netRate, 1) + '。' });
    }
    if (cf.net < 0) {
      verdicts.push({ tone: 'warn', text: '现金净流出 ' + num(Math.abs(cf.net), 0) + ' 元，期末还有 ' + num(cf.end, 0) + '；账上有利润但没钱，通常是回款慢了或备货压着。' });
    }
    if (ar.overdueCount) {
      verdicts.push({
        tone: arOdRate > 0.3 ? 'bad' : 'warn',
        text: ar.overdueCount + ' 笔应收逾期、合计 ' + num(ar.overdue, 0) + ' 元，占未收 ' + pct(arOdRate, 1) + '，最长逾期 ' + ar.maxDays + ' 天' + (arOdRate > 0.3 ? ' —— 超过三成，该催了。' : '。')
      });
    }
    if (ap.overdueCount) {
      verdicts.push({ tone: 'warn', text: '自己也有 ' + ap.overdueCount + ' 笔应付逾期、' + num(ap.overdue, 0) + ' 元没付，注意供应商关系。' });
    }
    if (ob.overCount) {
      verdicts.push({ tone: 'bad', text: ob.overCount + ' 个部门预算超支（整体执行率 ' + pct(ob.rate, 1) + '），报表 → 预算执行可看是哪个部门、哪个科目。' });
    } else if (ob.noBudget) {
      verdicts.push({ tone: 'warn', text: '整体执行率 ' + pct(ob.rate, 1) + '，但还有 ' + ob.noBudget + ' 个部门只有支出、没有预算 —— 这部分不在任何额度里。' });
    }
    if (cs.rate != null && Math.abs(cs.rate) > 5) {
      verdicts.push({
        tone: 'warn',
        text: '成本比标准' + (cs.rate > 0 ? '高' : '低') + ' ' + pct(Math.abs(cs.rate), 1) + '（' + signed(cs.variance, 0) + '）' +
          (cs.rate > 0 ? '，先看是不是料涨价或用料超了。' : '，省得太多也要确认成本有没有少归集。')
      });
    }
    if (rc.failedCross) {
      verdicts.push({ tone: 'bad', text: '有 ' + rc.failedCross + ' 项勾稽不通过，先修数据再看经营结论。' });
    }

    var order = { bad: 0, warn: 1, ok: 2, info: 3 };
    var worst = 'ok';
    items.concat(verdicts).forEach(function (x) {
      if (order[x.tone] < order[worst]) worst = x.tone;
    });

    // v39：顶部那句话要放最严重的，不能总是「本月盈利」——按严重度稳定排序
    var RANK_V = { bad: 0, warn: 1, ok: 2, info: 3 };
    verdicts.sort(function (a, b) {
      return (RANK_V[a.tone] == null ? 9 : RANK_V[a.tone]) - (RANK_V[b.tone] == null ? 9 : RANK_V[b.tone]);
    });

    return {
      month: month, label: mLabel(month),
      bookName: (db.settings && db.settings.bookName) || '财务工作台',
      rev: f.rev, netProfit: f.netProfit, netRate: netRate,
      items: items, verdicts: verdicts, worst: worst
    };
  }

  /* ================= v40：去年同期对比（支持本季 / 本年累计） =================
     v39 只做了单月。累计数的「去年同期」不能拿单月数糊弄：预算基数要按月数放大，
     实际也要取去年同区间的合计，否则「本季 59%」会被拿去跟「去年 8 月 80%」比。 */
  function ownerBudgetYoYRange(from, to) {
    var ms = periodMonths(from, to);
    var nMonths = ms.length;
    var lyFrom = mShift(from, -12), lyTo = mShift(to, -12);
    var lyMs = periodMonths(lyFrom, lyTo);
    var hasLy = MONTHS.indexOf(lyFrom) >= 0 && MONTHS.indexOf(lyTo) >= 0;
    var cur = ownerBudgetRange(from, to);
    var ly = hasLy ? ownerBudgetRange(lyFrom, lyTo) : null;
    var map = {}, order = [];
    function slot(name) {
      if (!map[name]) {
        map[name] = {
          name: name, budgetCur: 0, budgetLy: 0, actualCur: 0, actualLy: 0,
          costCur: 0, costLy: 0, rateCur: null, rateLy: null,
          deltaBudget: null, deltaActual: null, deltaRate: null, status: '共同'
        };
        order.push(name);
      }
      return map[name];
    }
    (cur.list || []).forEach(function (x) {
      var o = slot(x.name);
      o.budgetCur = r2(x.budget || 0); o.actualCur = r2(x.actual || 0);
      o.costCur = r2(x.cost == null ? 0 : x.cost);
      o.rateCur = x.rate == null ? null : Math.round(x.rate * 1000) / 1000;
      o._inCur = true;
    });
    if (ly) {
      (ly.list || []).forEach(function (x) {
        var o = slot(x.name);
        o.budgetLy = r2(x.budget || 0); o.actualLy = r2(x.actual || 0);
        o.costLy = r2(x.cost == null ? 0 : x.cost);
        o.rateLy = x.rate == null ? null : Math.round(x.rate * 1000) / 1000;
        o._inLy = true;
      });
    }
    var totalB = 0, totalBLy = 0, totalA = 0, totalALy = 0, overCur = 0, overLy = 0, noB = 0;
    order.forEach(function (nm) {
      var o = map[nm];
      if (o._inCur && !o._inLy) o.status = '仅今年';
      else if (!o._inCur && o._inLy) o.status = '仅去年';
      if (o.budgetCur > 0) o.deltaBudget = r2(o.budgetCur - o.budgetLy);
      if (o._inCur || o._inLy) o.deltaActual = r2(o.actualCur - o.actualLy);
      if (o.rateCur != null && o.rateLy != null) o.deltaRate = Math.round((o.rateCur - o.rateLy) * 1000) / 1000;
      delete o._inCur; delete o._inLy;
      totalB += o.budgetCur; totalBLy += o.budgetLy;
      totalA += o.actualCur; totalALy += o.actualLy;
      if (o.rateCur != null && o.rateCur > 1.0001) overCur++;
      if (o.rateLy != null && o.rateLy > 1.0001) overLy++;
      if (!o.budgetCur && o.actualCur) noB++;
    });
    order.sort(function (a, b) { return Math.abs(map[b].actualCur) - Math.abs(map[a].actualCur); });
    var rows = order.map(function (k) { return map[k]; });
    var rateCur = totalB ? Math.round((totalA / totalB) * 1000) / 1000 : null;
    var rateLy = totalBLy ? Math.round((totalALy / totalBLy) * 1000) / 1000 : null;
    return {
      month: (from === to ? to : null), range: true, from: from, to: to,
      lyFrom: lyFrom, lyTo: lyTo, lyMonth: (from === to ? lyFrom : null),
      nMonths: nMonths, lyMonths: lyMs.length, hasLy: hasLy,
      rows: rows, count: rows.length,
      rate: rateCur, rateLy: rateLy,
      deltaRate: (rateCur != null && rateLy != null) ? Math.round((rateCur - rateLy) * 1000) / 1000 : null,
      budget: r2(totalB), budgetLy: r2(totalBLy),
      actual: r2(totalA), actualLy: r2(totalALy),
      overCount: overCur, overCountLy: overLy, noBudget: noB
    };
  }

  /* ================= v40：经营摘要按维度切（部门 / 往来单位） =================
     全公司口径回答不了「哪个客户拖累了现金流」。这里给两张按主体的表：
     - owner：直接复用 ownerBudget（预算 / 预算口径实际 / 部门成本 / 部门费用）+ 负责人
     - party：按应收未结 / 逾期 / 本月回款 / 本月收入归集，按未结金额倒序
     口径与 onePager、openBook、ownerBudget 完全一致，不新造算法。 */
  function dimSummary(month, kind) {
    month = month || DATA_END;
    kind = (kind === 'owner') ? 'owner' : 'party';
    if (kind === 'owner') {
      var ob = ownerBudget(month);
      var rowsO = (ob.list || []).map(function (x) {
        return {
          name: x.name, head: ownerHead(x.name),
          budget: x.budget, actual: x.actual, rate: x.rate, over: !!x.over,
          cost: x.cost, expense: x.expense, spend: x.spend, items: x.items
        };
      });
      return {
        month: month, kind: 'owner', rows: rowsO, count: rowsO.length,
        totals: {
          budget: ob.totalBudget, actual: ob.totalActual, cost: ob.totalCost,
          expense: ob.totalExpense, rate: ob.rate, overCount: ob.overCount, noBudget: ob.noBudget
        }
      };
    }
    var agg = {}, list = [];
    function slot(name) {
      var nm = name || '未指定往来单位';
      if (!agg[nm]) {
        agg[nm] = {
          name: nm, arOpen: 0, arCount: 0, arOverdue: 0, ovCount: 0, maxDays: 0,
          cashIn: 0, rev: 0, share: null, avgLeft: null
        };
        list.push(agg[nm]);
      }
      return agg[nm];
    }
    openBook('receivable', month).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      var x = slot(partyOf(r));
      x.arOpen += v; x.arCount++;
      var info = overdueInfo(r, month);
      if (!info.notDue && info.overdue > 0) {
        x.arOverdue += v; x.ovCount++;
        if (info.overdue > x.maxDays) x.maxDays = info.overdue;
      }
    });
    liveRows('collect', month).forEach(function (r) { slot(partyOf(r)).cashIn += (+r.amount || 0); });
    liveRows('income', month).forEach(function (r) { slot(partyOf(r)).rev += (+r.amount || 0); });
    var tAr = 0, tOd = 0, tCash = 0, tRev = 0, tOvN = 0;
    list.forEach(function (x) {
      x.arOpen = r2(x.arOpen); x.arOverdue = r2(x.arOverdue);
      x.cashIn = r2(x.cashIn); x.rev = r2(x.rev);
      x.avgLeft = x.arCount ? Math.round((x.arOpen / x.arCount) * 100) / 100 : null;
      tAr += x.arOpen; tOd += x.arOverdue; tCash += x.cashIn; tRev += x.rev; tOvN += x.ovCount;
    });
    list.forEach(function (x) { x.share = tAr ? Math.round((x.arOpen / tAr) * 1000) / 1000 : null; });
    list.sort(function (a, b) { return b.arOpen - a.arOpen; });
    return {
      month: month, kind: 'party', rows: list, count: list.length,
      totals: { arOpen: r2(tAr), arOverdue: r2(tOd), cashIn: r2(tCash), rev: r2(tRev), ovCount: tOvN }
    };
  }

  /* ================= v39：去年同期对比（责任预算） =================
     单看「本月执行率 107%」没意义 —— 去年同月是 88% 还是 120%？
     这里逐部门给 本月 / 去年同月 的预算、实际、执行率与差值，只列有数的部门。 */
  function ownerBudgetYoY(month) {
    month = month || DATA_END;
    var lyM = String(+month.slice(0, 4) - 1) + month.slice(4);
    var cur = ownerBudget(month);
    var hasLy = MONTHS.indexOf(lyM) >= 0;
    var ly = hasLy ? ownerBudget(lyM) : { list: [], count: 0, rate: null, totalBudget: 0, totalActual: 0 };
    var map = {};
    function put(src, tag) {
      (src.list || []).forEach(function (x) {
        var o = map[x.name] || (map[x.name] = { name: x.name });
        o['budget' + tag] = r2(+x.budget || 0);
        o['actual' + tag] = r2(+x.actual || 0);
        o['cost' + tag] = r2(+x.cost || 0);
        o['expense' + tag] = r2(+x.expense || 0);
        o['rate' + tag] = (x.rate == null ? null : x.rate);
      });
    }
    put(ly, 'Ly');
    put(cur, 'Cur');
    var rows = Object.keys(map).map(function (k) {
      var x = map[k];
      x.status = (x.budgetCur != null && x.budgetLy != null) ? '共同' : (x.budgetCur == null ? '仅去年' : '仅今年');
      x.deltaBudget = (x.budgetCur != null && x.budgetLy != null) ? r2(x.budgetCur - x.budgetLy) : null;
      x.deltaActual = (x.actualCur != null && x.actualLy != null) ? r2(x.actualCur - x.actualLy) : null;
      x.deltaRate = (x.rateCur != null && x.rateLy != null) ? (x.rateCur - x.rateLy) : null;
      return x;
    });
    rows.sort(function (a, b) {
      var av = a.actualCur == null ? -1e18 : Math.abs(a.actualCur);
      var bv = b.actualCur == null ? -1e18 : Math.abs(b.actualCur);
      return bv - av;
    });
    return {
      month: month, lyMonth: lyM, hasLy: hasLy,
      rows: rows, count: rows.length,
      rate: cur.rate, rateLy: ly.rate,
      deltaRate: (cur.rate != null && ly.rate != null) ? (cur.rate - ly.rate) : null,
      budget: cur.totalBudget, budgetLy: ly.totalBudget,
      actual: cur.totalActual, actualLy: ly.totalActual,
      overCount: cur.overCount, overCountLy: ly.overCount || 0,
      noBudget: cur.noBudget
    };
  }

  /* ================= v39：部门负责人 =================
     部门名是自由文本，之前只有名字没有「归谁管」。多一个部门 → 负责人的映射，
     存在 db.ownerHeads（跟着账套走），责任预算表与部门下钻都能看到。 */
  function ownerHeads() {
    return Object.assign({}, (db && db.ownerHeads) || {});
  }
  function ownerHead(name) {
    var h = (db && db.ownerHeads) || {};
    return h[name] || '';
  }
  function setOwnerHead(name, head) {
    if (!name) return false;
    if (!db.ownerHeads || typeof db.ownerHeads !== 'object') db.ownerHeads = {};
    var v = String(head == null ? '' : head).trim().slice(0, 20);
    if (v) db.ownerHeads[name] = v;
    else delete db.ownerHeads[name];
    logAudit('ownerHead', null, null, { name: name, head: v });
    save(true);
    return true;
  }

  /* ---------- v42：今天该做什么 / 预算余额护栏 / 客户标签 ---------- */

  /* A1：录费用或预算时，按「预算科目 / 维度」找对应的预算行，算出还剩多少。
     匹配口径与 budgetAutoActual 一致：把 word 去掉「费用/支出/成本」后缀，再去对应
     预算行的「维度 + 科目」里找。找不到就老实地返回 hit:false，不编一个 0。 */
  function budgetLookup(word, month) {
    var w = normParty(String(word == null ? '' : word).replace(/费用|支出|成本/g, ''));
    if (!w) return { hit: false, word: String(word || '') };
    var a = budgetAlert(month || DATA_END);
    for (var i = 0; i < a.list.length; i++) {
      var x = a.list[i];
      var tag = normParty(String(x.dim || '') + '|' + String(x.title || ''));
      if (tag.indexOf(w) >= 0) {
        return {
          hit: true, word: String(word || ''), title: x.title, dim: x.dim, owner: x.owner,
          budget: x.budget, actual: x.actual, rate: x.rate, over: !!x.over,
          left: r2(x.budget - x.actual)
        };
      }
    }
    return { hit: false, word: String(word || '') };
  }

  /* B1：总览顶部「今天」条 —— 一个人打开系统最该先看到的三件事。
     口径与应收/应付模块完全一致（都用 openBook + overdueInfo），不另算一套。 */
  function todayLine(month) {
    var m = month || DATA_END;
    var arOv = 0, arN = 0, maxD = 0;
    openBook('receivable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      var info = overdueInfo(r, m);
      if (info.notDue || !(info.overdue > 0)) return;
      arOv += v; arN++;
      if (info.overdue > maxD) maxD = info.overdue;
    });
    var apSoon = 0, apN = 0;
    openBook('payable', m).forEach(function (r) {
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      var info = overdueInfo(r, m);
      if (!info.valid) return;
      if (info.overdue > 0 || (info.notDue && info.leftDays <= 7)) { apSoon += v; apN++; }
    });
    // v47：本月还没挂到单据上的收付（今天条与待办都要用）
    var uncN = 0, uncAmt = 0;
    try {
      unclaimedFlows(m, '').forEach(function (f) {
        var l = +f.left || 0;
        if (l > 0.005) { uncN++; uncAmt += l; }
      });
    } catch (e) { uncN = 0; uncAmt = 0; }
    return {
      month: m, label: mLabel(m),
      arOverdue: r2(arOv), arOverdueCount: arN, arMaxDays: maxD,
      apSoon: r2(apSoon), apSoonCount: apN,
      unclaimed: r2(uncAmt), unclaimedCount: uncN,
      promise: r2((function () { try { return promiseList(m).brokenAmount; } catch (e) { return 0; } })()),
      promiseCount: (function () { try { return promiseList(m).broken; } catch (e) { return 0; } })(),
      chase: r2((function () { try { return chaseList(m).amount; } catch (e) { return 0; } })()),
      chaseCount: (function () { try { return chaseList(m).count; } catch (e) { return 0; } })(),
      chaseNever: (function () { try { return chaseList(m).never; } catch (e) { return 0; } })(),
      payOverdue: (function () { try { return payList(m).overdue; } catch (e) { return 0; } })(),
      payOverdueAmount: r2((function () { try { return payList(m).overdueAmount; } catch (e) { return 0; } })()),
      payListCount: (function () { try { return payList(m).count; } catch (e) { return 0; } })(),
      closed: isClosed(m)
    };
  }

  /* v69：收入 / 应付按来源拆开 —— 对账单导入的（src === 'statement'）与手工录的各多少 */
  function srcSplit(k, month) {
    var stmt = 0, manual = 0, nStmt = 0, nManual = 0;
    monthly(k, month).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      var a = Math.abs(+r.amount || 0);
      if (r.src === 'statement' || r.src === 'stmtOpen') { stmt = r2(stmt + a); nStmt++; }
      else { manual = r2(manual + a); nManual++; }
    });
    return { stmt: stmt, manual: manual, nStmt: nStmt, nManual: nManual };
  }
  /* v69：每个银行账户到本月底的余额（期初现金 + 累计净流入）。
     老账套没有 account 字段的一律归「基本户」。 */
  function accountBalance(month) {
    var m = String(month || DATA_END).slice(0, 7);
    var map = {};
    (db.records.fund || []).forEach(function (r) {
      if (!live(r)) return;
      var d = String(r.date || '').slice(0, 7);
      if (!d || d > m) return;
      var acc = String(r.account || '').trim() || '基本户';
      var o = map[acc] || (map[acc] = { account: acc, inAmt: 0, outAmt: 0, net: 0, count: 0 });
      var a = Math.abs(+r.amount || 0);
      if (flowDirOf(r) === 'out') o.outAmt = r2(o.outAmt + a); else o.inAmt = r2(o.inAmt + a);
      o.count++;
    });
    var rows = Object.keys(map).map(function (k) {
      var o = map[k]; o.net = r2(o.inAmt - o.outAmt); return o;
    }).sort(function (a, b) { return b.net - a.net; });
    var total = r2(rows.reduce(function (a, x) { return a + x.net; }, 0));
    return { month: m, rows: rows, total: total, count: rows.length, opCash: +((db.opening || {}).cash) || 0 };
  }
  /* v69：票面 × 税率 与手填税额对不上就报出来。税率没填或税额没填的不算错。 */
  function invoiceTaxCheck(r) {
    var amt = +r.amount || 0;
    var pr = parseRate(r.taxRate);
    if (pr.kind === 'none') return null;
    var rate = pr.rate;
    if (r.taxAmt == null || String(r.taxAmt) === '') return null;
    if (!(Math.abs(amt) > 0.005)) return null;
    var expect = r2(amt * rate);
    var diff = r2((+r.taxAmt || 0) - expect);
    if (Math.abs(diff) <= 0.05) return null;
    return { expect: expect, diff: diff, rate: rate };
  }
  /* v69：季度所得税参考（小微企业默认 5%，可在设置里改成 25%）。
     只给参考数，不自动计提 —— 是否享受小微优惠要看全年应纳税所得额。 */
  function citHint(month) {
    var m = String(month || DATA_END).slice(0, 7);
    var q = quarterRange(m);
    var rate = (db.settings && +db.settings.citRate);
    if (!isFinite(rate) || rate <= 0 || rate > 1) rate = 0.05;
    var f = null;
    try { f = incomeStatementRange(q.from, q.to); } catch (e) { f = null; }
    var profit = f ? (+f.netProfit || 0) : 0;
    var tax = r2(Math.max(0, profit) * rate);
    var paid = 0;
    monthly('tax', m).forEach(function (r) {
      if (!live(r) || r.status === '已作废') return;
      if (taxKind(String(r.taxType || r.dim || '')) !== 'cit') return;
      paid = r2(paid + Math.abs(+r.paid || 0));
    });
    return { month: m, quarter: q.name, from: q.from, to: q.to, profit: r2(profit), rate: rate, tax: tax, paid: paid, unpaid: r2(tax - paid), hasProfit: Math.abs(profit) > 0.005 };
  }
  /* ---------- v84：简易税负（按你实际的纳税身份算，不套别人的口径） ----------
     小工厂多半是小规模纳税人：增值税按征收率（1% / 3% / 免税）算，月销售额不超 10 万免征；
     所得税要么查账（利润 × 税率），要么核定（收入 × 应税所得率 × 税率）。
     两种口径差一倍是常事，不能替用户默认 —— 所以给选择器，选了就记住。 */
  function taxProfile() {
    var st = db.settings || {};
    var levy = +st.vatLevy;
    if (!isFinite(levy) || levy < 0 || levy > 0.13) levy = 0.01;
    var deemed = +st.deemedRate;
    if (!isFinite(deemed) || deemed <= 0 || deemed > 1) deemed = 0.1;
    var cit = +st.citRate;
    if (!isFinite(cit) || cit <= 0 || cit > 1) cit = 0.05;
    var sur = +st.surtaxRate;
    if (!isFinite(sur) || sur < 0 || sur > 1) sur = 0.12;
    return {
      taxpayer: st.taxpayer === 'general' ? 'general' : 'small',
      levy: levy, mode: st.citMode === 'deemed' ? 'deemed' : 'audit',
      deemedRate: deemed, citRate: cit, surtaxRate: sur,
      vatFreeMonthly: 100000
    };
  }
  function taxSimple(month) {
    var m = String(month || DATA_END).slice(0, 7);
    var p = taxProfile();
    var rev = r2(total('income', m));
    var f = incomeStatementRange(m + '-01', m + '-31');
    var profit = r2(+f.netProfit || 0);
    var vat = 0, surtax = 0, exempt = false, salesEx = rev, vs = null;
    if (p.taxpayer === 'general') {
      vs = vatSummary(m);
      vat = r2(Math.max(0, +vs.payable || 0));
      surtax = r2(+vs.surtax || 0);
    } else {
      salesEx = p.levy > 0 ? r2(rev / (1 + p.levy)) : rev;
      exempt = p.levy > 0 && salesEx > 0 && salesEx <= p.vatFreeMonthly;
      vat = exempt ? 0 : r2(salesEx * p.levy);
      surtax = r2(vat * p.surtaxRate);
    }
    var citBase = p.mode === 'deemed' ? r2(Math.max(0, salesEx) * p.deemedRate) : profit;
    var cit = r2(Math.max(0, citBase) * p.citRate);
    return {
      month: m, profile: p, rev: rev, salesEx: r2(salesEx),
      vat: vat, surtax: surtax, cit: cit, citBase: r2(citBase),
      total: r2(vat + surtax + cit), exempt: exempt, profit: profit, vs: vs
    };
  }
  /* v69：本年累计的销项 / 进项 / 应交（发票页头部用） */
  function vatYtd(month) {
    var m = String(month || DATA_END).slice(0, 7);
    var y = m.slice(0, 4);
    var outTax = 0, inTax = 0;
    MONTHS.forEach(function (mm) {
      if (mm.slice(0, 4) !== y || mm > m) return;
      var v = vatSummary(mm);
      outTax = r2(outTax + v.outTax);
      inTax = r2(inTax + v.inTax);
    });
    return { year: y, outTax: outTax, inTax: inTax, payable: r2(outTax - inTax) };
  }

  /* v69：往来单位的开票资料（税号 / 地址 / 开户行）。存在 db.partyInfo，按归一后的名字索引，
     不动历史记录 —— 没填也能正常开票，只是开票时要另翻本子。 */
  function partyInfoMap() {
    if (!db.partyInfo || typeof db.partyInfo !== 'object') db.partyInfo = {};
    return db.partyInfo;
  }
  function partyInfoOf(name) {
    var n = normParty(name);
    var o = partyInfoMap()[n] || {};
    return {
      name: n, taxNo: o.taxNo || '', addr: o.addr || '', bank: o.bank || '',
      // v70：这家默认按几个点开票（对账单导入时用来拆价税）
      taxRate: (isFinite(+o.taxRate) && +o.taxRate > 0 && +o.taxRate <= 100) ? +o.taxRate : 0,
      has: !!(o.taxNo || o.addr || o.bank || o.taxRate)
    };
  }
  function setPartyInfo(name, patch) {
    var n = normParty(name);
    if (!n) return false;
    var m = partyInfoMap();
    var o = m[n] || (m[n] = {});
    ['taxNo', 'addr', 'bank'].forEach(function (k) {
      if (!patch || patch[k] == null) return;
      var v = String(patch[k]).trim();
      if (v) o[k] = v; else delete o[k];
    });
    if (patch && patch.taxRate != null) {
      var tr = +String(patch.taxRate).replace('%', '');
      if (isFinite(tr) && tr > 0 && tr <= 100) o.taxRate = tr; else delete o.taxRate;
    }
    if (!o.taxNo && !o.addr && !o.bank && !o.taxRate) delete m[n];
    logAudit('partyInfo', '往来单位', n, '开票资料');
    save(true);
    return true;
  }
  /* v69：哪些往来单位「不开票」。口径是有的是开票的、有的是不开票的，
     不开票的那部分不该天天挂在「还没开票」的提醒里。 */
  function noBillMap() {
    if (!db.settings) db.settings = {};
    if (!db.settings.noBillParties || typeof db.settings.noBillParties !== 'object') db.settings.noBillParties = {};
    return db.settings.noBillParties;
  }
  function noBillAll() {
    var m = noBillMap(), out = [];
    Object.keys(m).forEach(function (k) { if (m[k]) out.push(k); });
    return out.sort();
  }
  function isNoBill(party) {
    var n = normParty(party);
    return !!(n && noBillMap()[n]);
  }
  function setNoBill(party, on) {
    var n = normParty(party);
    if (!n) return false;
    var m = noBillMap();
    if (on) m[n] = 1; else delete m[n];
    logAudit('noBill', '往来单位', n, on ? '标记不开票' : '取消不开票标记');
    save(true);
    return true;
  }

  /* ================= v83：收支一本账 =================
     老板问的从来不是「应收账款余额多少」，而是「这个月钱怎么走的、还剩多少」。
     这一节把资金台账按天摊开：每天进了多少、出了多少、当天结余多少、
     每笔钱冲的是哪张单。口径就是现金日记账（收付实现），不掺权责。
     另有「本月发生了但还没收付」的应收应付，单独列在末尾，不混进这本来。 */
  function dayBook(month) {
    month = month || DATA_END;
    /* 月初余额＝期初货币资金 + 本月之前所有流水的净额。
       不能借用 balanceOf(上个月) —— 台账序列只从建账月开始生成，
       建账当月查「上个月」会往前找不到、被 balanceOf 就近取到本月末，凭空多出一个月。 */
    var start = r2(+((db.opening || {}).cash) || 0);
    var mkStart = month + '-01';
    records('fund').forEach(function (r) {
      if (r.status === '已作废') return;
      var d = String(r.date || '').slice(0, 10);
      if (d && d < mkStart) start = r2(start + (flowDirOf(r) === 'out' ? -Math.abs(+r.amount || 0) : Math.abs(+r.amount || 0)));
    });
    var map = {}, dates = [];
    records('fund').forEach(function (r) {
      var d = String(r.date || '').slice(0, 10);
      if (!d || d.slice(0, 7) !== month) return;
      if (r.status === '已作废') return;
      var isOut = flowDirOf(r) === 'out';
      var a = r2(Math.abs(+r.amount || 0));
      if (!(a > 0)) return;
      var row = map[d];
      if (!row) { row = map[d] = { date: d, inAmt: 0, outAmt: 0, items: [] }; dates.push(d); }
      if (isOut) row.outAmt = r2(row.outAmt + a); else row.inAmt = r2(row.inAmt + a);
      row.items.push({
        dir: isOut ? 'out' : 'in', amt: a,
        party: String(r.party || '').trim(),
        account: String(r.account || '').trim() || '未填账户',
        title: String(r.title || '').trim(),
        kind: cashClass(r),
        sourceId: String(r.sourceId || ''),
        claims: Array.isArray(r.claims) ? r.claims.length : 0
      });
    });
    dates.sort();
    var bal = start, rows = [], tin = 0, tout = 0;
    dates.forEach(function (d) {
      var row = map[d];
      row.net = r2(row.inAmt - row.outAmt);
      bal = r2(bal + row.net);
      row.bal = bal;
      row.count = row.items.length;
      row.items.sort(function (a, b) {
        if (a.dir !== b.dir) return a.dir === 'in' ? -1 : 1;
        return b.amt - a.amt;
      });
      tin = r2(tin + row.inAmt); tout = r2(tout + row.outAmt);
      rows.push(row);
    });
    return {
      month: month, label: mLabel(month),
      start: start, end: bal, inAmt: tin, outAmt: tout, net: r2(tin - tout),
      rows: rows, days: rows.length,
      // 现金口径之外的「发生了、还没收付」
      recvOpen: r2(balanceOf('receivable', month)),
      payOpen: r2(balanceOf('payable', month))
    };
  }

  /* ================= v82：无票经营 · 真实反映 =================
     小工厂大多数业务没有发票：采购是收据、白条，销售是微信转账、现金。
     发票是税务凭证，不是业务事实 —— 收入有没有发生，看钱和货；
     成本有没有发生，看收据和欠条。这一节只做一件事：
     把「无票那部分」单独量出来，让老板知道真实赚了多少、税上还要补多少。
     系统不会因为「没票」就把这笔业务当作没发生。 */
  function noBillFact(month) {
    month = month || DATA_END;
    var o = { month: month, revBill: 0, revNoBill: 0, costBill: 0, costNoBill: 0,
      nRev: 0, nCost: 0, nNo: 0, allAmt: 0, noRatio: 0 };
    function isNo(r) {
      var nb = String(r.noBill || '');
      if (nb === '不开票') return true;
      if (nb === '开票') return false;
      var p = r.customer || r.supplier || r.party || r.name || '';
      return isNoBill(p);
    }
    records('income').forEach(function (r) {
      if (String(r.date || '').slice(0, 7) !== month) return;
      var a = amountOf(r); if (!a) return;
      o.nRev++;
      if (isNo(r)) { o.revNoBill = r2(o.revNoBill + a); o.nNo++; }
      else o.revBill = r2(o.revBill + a);
    });
    ['payable', 'expense', 'cost'].forEach(function (k) {
      records(k).forEach(function (r) {
        if (String(r.date || '').slice(0, 7) !== month) return;
        var a = amountOf(r); if (!a) return;
        o.nCost++;
        if (isNo(r)) { o.costNoBill = r2(o.costNoBill + a); o.nNo++; }
        else o.costBill = r2(o.costBill + a);
      });
    });
    var all = r2(o.revBill + o.revNoBill + o.costBill + o.costNoBill);
    o.allAmt = all;
    o.noRatio = all > 0 ? Math.round((o.revNoBill + o.costNoBill) / all * 1000) / 10 : 0;
    return o;
  }

  /* 本年累计无票成本 → 汇算清缴要调增多少。
     所得税法上「没有合法凭证的成本不得税前扣除」，所以无票成本照样入账
     （真实反映经营），但汇算时要调增、按所得税率补一笔。
     税率取设置里的 citRate（小规模/小微企业常见 5%），没设按 5% 估算。 */
  function citAddBack(month) {
    month = month || DATA_END;
    var y = String(month).slice(0, 4);
    var add = 0, revNo = 0, nNo = 0;
    MONTHS.forEach(function (m) {
      if (m.slice(0, 4) !== y || m > month) return;
      var nb = noBillFact(m);
      add = r2(add + nb.costNoBill);
      revNo = r2(revNo + nb.revNoBill);
      nNo += nb.nNo;
    });
    var rate = 0.05;
    if (db.settings && isFinite(+db.settings.citRate) && +db.settings.citRate > 0 && +db.settings.citRate <= 1) rate = +db.settings.citRate;
    return { year: y, upto: month, costNoBill: add, revNoBill: revNo, nNo: nNo,
      citRate: rate, citImpact: r2(add * rate) };
  }

  /* 老板一页纸：真实赚了多少 / 钱在哪 / 欠人与被欠 / 税上还差多少。
     数字全部来自已有函数（monthFigures / fundFlowOf / accountBalanceByKind / balanceOf），
     不新造口径 —— 这样老板看到的和会计报的一致。 */
  function bossSheet(month) {
    month = month || DATA_END;
    var f = monthFigures(month);
    var ff = fundFlowOf(month);
    var nb = noBillFact(month);
    var ab = accountBalanceByKind(month);
    return {
      month: month, label: mLabel(month),
      rev: f.rev, cost: f.cost, profitTotal: f.profitTotal, profit: f.netProfit,
      cashIn: ff.inSum, cashOut: ff.outSum, cashNet: r2(ff.inSum - ff.outSum),
      cashBal: ab.total, billNet: ab.bill.net, mixedNet: ab.mixed.net, cashNetCash: ab.cash.net,
      recv: r2(balanceOf('receivable', month)), pay: r2(balanceOf('payable', month)),
      tax: { vat: f.vat, surcharge: f.taxSurcharge, cit: f.incomeTax,
        total: r2(f.vat + f.taxSurcharge + f.incomeTax) },
      noBill: nb, addBack: citAddBack(month),
      hasInvoiceData: (nb.revBill + nb.costBill) > 0.005
    };
  }

  /* C1：客户标签（渠道 / 行业 / 区域）。
     存在 db.partyTags 里、按客户名索引 —— 不动历史记录，删标签也不影响任何金额。 */
  var PARTY_TAG_DIMS = [
    { k: 'channel', name: '渠道' },
    { k: 'industry', name: '行业' },
    { k: 'region', name: '区域' }
  ];
  /* v70：单据级「不开票」标记 —— 客户档案是整户默认，但同一客户有的开票、有的不开票 */
  function isNoBillDoc(r) {
    if (!r) return false;
    var v = r.noBill;
    return v === true || v === 1 || String(v || '').trim() === '不开票';
  }
  /* v70：发票挂到具体单据（P2-4）。只记关联，不改金额、不冲销 */
  function linkInvoice(invId, docId) {
    var inv = null;
    records('invoice').forEach(function (r) { if (r.id === invId) inv = r; });
    if (!inv) return { ok: false, msg: '发票不存在' };
    if (!docId) { inv.docRef = ''; save(true); return { ok: true, docRef: '' }; }
    var found = null;
    ['income', 'payable', 'receivable', 'expense'].forEach(function (k) {
      records(k).forEach(function (r) { if (r.id === docId) found = { k: k, r: r }; });
    });
    if (!found) return { ok: false, msg: '单据不存在' };
    inv.docRef = docId;
    inv.docRefMod = found.k;
    logAudit('update', '发票关联单据', inv.title || inv.invoiceNo || inv.id, '→ ' + (found.r.title || found.r.id));
    save(true);
    return { ok: true, docRef: docId, docRefMod: found.k };
  }

  /* v71：一键红冲。开错票原来只能手工复制一张、金额改负、税额改负，还要记得回去作废原票 ——
     漏一步就对不上。红冲票是「负数票」：金额与税额取负、票号带 -R、记下红冲的是哪张，
     原票标 redone（不改 status，「作废」留给真作废用），红冲票本身还能撤销。
     走 addRecord 正常入账，所以 vatSummary 的带符号累加会自然把销项冲减掉。 */
  function redInvoice(id, date) {
    var arr = records('invoice'), src = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { src = arr[i]; break; }
    if (!src) return { ok: false, reason: 'notfound', msg: '发票不存在' };
    if (src.redOf) return { ok: false, reason: 'isred', msg: '这本身是一张红冲票，不能再红冲' };
    if (src.redone) return { ok: false, reason: 'done', msg: '这张票已经红冲过了' };
    if (src.status === '已作废') return { ok: false, reason: 'void', msg: '已作废的票不用红冲' };
    var d = String(date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) d = stmtMonthEnd(DATA_END);
    var amt = Math.abs(+src.amount || 0), tax = Math.abs(+src.taxAmt || 0);
    if (amt <= 0.005 && tax <= 0.005) return { ok: false, reason: 'empty', msg: '这张票金额是 0，没有可冲的' };
    var rec = addRecord('invoice', {
      date: d,
      title: '红字冲回 · ' + (src.title || src.invoiceNo || ''),
      party: src.party || '', dim: src.dim || '',
      ivDir: invoiceDir(src) === 'in' ? '进项' : '销项',
      invoiceNo: src.invoiceNo ? (src.invoiceNo + '-R') : '',
      amount: -amt, taxAmt: -tax,
      taxRate: src.taxRate || '', verified: src.verified || '',
      status: '已完成', redOf: src.id,
      note: '冲回 ' + (src.invoiceNo || src.id) + (src.title ? '（' + src.title + '）' : '')
    });
    if (!rec) return { ok: false, reason: 'closed', msg: d.slice(0, 7) + ' 已关账，不能红冲' };
    src.redone = true;
    logAudit('update', 'invoice', src.id, '红冲 → ' + rec.id);
    save(true);
    return { ok: true, id: rec.id, amount: -amt, tax: -tax, redOf: src.id };
  }

  function partyTagMap() {
    if (!db) return {};
    if (!db.partyTags || typeof db.partyTags !== 'object') db.partyTags = {};
    return db.partyTags;
  }
  function partyTagOf(name) {
    var n = normParty(name);
    var t = partyTagMap()[n] || {};
    var out = {};
    PARTY_TAG_DIMS.forEach(function (d) { out[d.k] = t[d.k] || ''; });
    out.has = !!(out.channel || out.industry || out.region);
    return out;
  }
  function setPartyTag(name, dim, value) {
    var n = normParty(name);
    if (!n) return false;
    var ok = false;
    for (var i = 0; i < PARTY_TAG_DIMS.length; i++) if (PARTY_TAG_DIMS[i].k === dim) ok = true;
    if (!ok) return false;
    var v = String(value == null ? '' : value).trim().slice(0, 20);
    var map = partyTagMap();
    var t = map[n] || (map[n] = {});
    if (v) t[dim] = v; else delete t[dim];
    if (!Object.keys(t).length) delete map[n];
    logAudit('partyTag', '', null, { note: '客户标签：' + n + ' · ' + dim + ' = ' + (v || '（清空）') });
    save(true);
    return true;
  }
  // 某个维度下已经用过的值（做下拉候选，避免同一渠道写成「直营 / 直销」）
  function partyTagValues(dim) {
    var map = partyTagMap(), out = {};
    Object.keys(map).forEach(function (n) {
      var v = map[n] && map[n][dim];
      if (v) out[v] = (out[v] || 0) + 1;
    });
    return Object.keys(out).sort(function (a, b) { return out[b] - out[a]; });
  }

  /* C2：按标签汇总「哪个渠道的账最难收」。
     底层复用 dimSummary(month,'party') —— 客户明细口径不变，这里只做一层归并。 */
  function partyTagSummary(month, dim) {
    dim = dim || 'channel';
    var d = dimSummary(month, 'party');
    var map = {}, list = [];
    d.rows.forEach(function (x) {
      var t = partyTagOf(x.name);
      var tag = t[dim] || '未打标签';
      var o = map[tag];
      if (!o) {
        o = map[tag] = {
          tag: tag, count: 0, names: [], arOpen: 0, arOverdue: 0, ovCount: 0,
          cashIn: 0, rev: 0, maxDays: 0, tagged: tag !== '未打标签'
        };
        list.push(o);
      }
      o.count++;
      o.names.push(x.name);
      o.arOpen += (+x.arOpen || 0);
      o.arOverdue += (+x.arOverdue || 0);
      o.ovCount += (+x.ovCount || 0);
      o.cashIn += (+x.cashIn || 0);
      o.rev += (+x.rev || 0);
      if ((+x.maxDays || 0) > o.maxDays) o.maxDays = +x.maxDays || 0;
    });
    var tAr = 0, tOv = 0, tCash = 0;
    list.forEach(function (o) {
      o.arOpen = r2(o.arOpen); o.arOverdue = r2(o.arOverdue);
      o.cashIn = r2(o.cashIn); o.rev = r2(o.rev);
      o.ovRate = o.arOpen > 0 ? o.arOverdue / o.arOpen : null;
      tAr += o.arOpen; tOv += o.arOverdue; tCash += o.cashIn;
    });
    list.sort(function (a, b) {
      var ra = a.arOpen > 0 ? a.arOverdue / a.arOpen : -1;
      var rb = b.arOpen > 0 ? b.arOverdue / b.arOpen : -1;
      if (rb !== ra) return rb - ra;
      return b.arOpen - a.arOpen;
    });
    return {
      month: d.month, dim: dim, list: list, count: list.length,
      totals: { arOpen: r2(tAr), arOverdue: r2(tOv), cashIn: r2(tCash), ovRate: tAr > 0 ? tOv / tAr : null }
    };
  }

  /* C3：客户档案 —— 一张表看全一个客户：标签、笔数、未收、逾期、账期、最近交易 */
  function partyProfile(name) {
    var n = normParty(name);
    var bk = partyBook().filter(function (x) { return x.name === n; })[0] || null;
    var t = partyTagOf(n);
    var arOpen = 0, arCount = 0, ovAmt = 0, ovCount = 0, maxDays = 0, leftSum = 0;
    openBook('receivable', DATA_END).forEach(function (r) {
      if (partyOf(r) !== n) return;
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      arOpen += v; arCount++;
      var info = overdueInfo(r, DATA_END);
      if (!info.notDue && info.overdue > 0) {
        ovAmt += v; ovCount++;
        if (info.overdue > maxDays) maxDays = info.overdue;
      }
      leftSum += info.notDue ? info.leftDays : 0;
    });
    var apOpen = 0, apCount = 0;
    openBook('payable', DATA_END).forEach(function (r) {
      if (partyOf(r) !== n) return;
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      if (v <= 0.005) return;
      apOpen += v; apCount++;
    });
    var recent = [];
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (partyOf(r) !== n) return;
        if (r.status === '已作废') return;
        recent.push({ k: k, mod: moduleName(k), date: r.date || '', title: r.title || '', amount: +r.amount || 0 });
      });
    });
    recent.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    return {
      name: n, tags: t, found: !!bk,
      count: bk ? bk.count : recent.length,
      amount: bk ? bk.amount : sum(recent, function (r) { return r.amount; }),
      last: bk ? bk.last : (recent[0] ? String(recent[0].date).slice(0, 7) : ''),
      mods: bk ? bk.mods : {},
      ar: r2(arOpen), arCount: arCount, arOverdue: r2(ovAmt), ovCount: ovCount,
      maxDays: maxDays, avgLeft: arCount ? Math.round(leftSum / arCount) : null,
      ap: r2(apOpen), apCount: apCount,
      recent: recent.slice(0, 30)
    };
  }

  /* ---------- E-7 银行对账自动匹配 ---------- */
  function bankMatch(month) {
    var rows = liveRows('bankrec', month);
    var done = 0, todo = 0, sumDiff = 0;
    rows.forEach(function (r) {
      var d = r2(r.diff || 0);
      sumDiff = r2(sumDiff + d);
      if (Math.abs(d) < 0.005) { r.status = '已完成'; done++; }
      else { r.status = '待核对'; todo++; }
      r.matchNote = Math.abs(d) < 0.005 ? '账实一致，自动勾对' : (d > 0 ? '银行多记 ' + num(d) + '，查未达收入' : '账面多记 ' + num(-d) + '，查未达支出');
    });
    if (rows.length) { logAudit('match', 'bankrec', null, { month: month, note: '自动勾对 ' + done + ' / ' + rows.length }); save(true); }
    return { month: month, total: rows.length, done: done, todo: todo, sumDiff: sumDiff };
  }

  /* ---------- 月结向导 ----------
     把「月底该做的 8 件事」做成一条清单：每项自动判状态（绿=已达成、红=差东西、黄=需人判断），
     点一下直接跳到对应页面处理；判断不了或已人工确认的，可以手动打勾。
     打勾状态按月份存在 db.wizard 里，跟着数据落盘，换电脑恢复备份也还在。 */
  var WIZ_DEF = [
    { id: 'docs', name: '补齐本月单据', desc: '收入、应付、报销三类业务都已录入本月', mod: 'income' },
    { id: 'bank', name: '银行对账清零', desc: '对账单与账面差额逐笔查清，没有未达账项', mod: 'bankrec' },
    { id: 'invoice', name: '发票核对', desc: '票面与税额相符，发票号齐全，进销项已分方向', mod: 'invoice' },
    { id: 'cost', name: '成本分摊', desc: '本月成本已归集并分摊到部门', mod: 'cost' },
    { id: 'payroll', name: '工资录入', desc: '本月工资已计提，人工成本进利润表', mod: 'payroll' },
    { id: 'reports', name: '三大报表平衡', desc: '资产 = 负债 + 权益，利润表算术自洽', mod: null, act: 'reports' },
    { id: 'reconcile', name: '勾稽全项通过', desc: '明细与余额、三大报表之间完全对得上', mod: null, act: 'reconcile' },
    { id: 'close', name: '关闭本月账目', desc: '标记该月已定稿，随时可以重新开启', mod: null, act: 'closing' }
  ];

  /* v73：本机存储用量 —— localStorage 上限约 5MB，以前只能等「保存失败」才发现满了 */
  function storageInfo() {
    var total = 0, n = 0, big = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('FIN_WORKBENCH') < 0) continue;
        var v = localStorage.getItem(k) || '';
        var sz = (k.length + v.length) * 2;
        total += sz; n++;
        big.push({ k: k, bytes: sz });
      }
    } catch (e) { }
    big.sort(function (a, b) { return b.bytes - a.bytes; });
    var limit = 5 * 1024 * 1024;
    return { bytes: total, limit: limit, pct: total / limit, count: n, top: big.slice(0, 5), mb: round2(total / 1048576) };
  }

  /* v73：月结「自动补全」—— 把几件确定性的收尾活一次做完。
     以前月结向导只会告诉你「这步没过」，补提折旧、分配回款、把余额清零的单据改状态
     都要自己去别的模块点一遍。这些都是纯机械动作，不该占用户的时间。 */
  function autoComplete(month) {
    month = month || DATA_END;
    var out = { month: month, acts: [], total: 0, blocked: '' };
    if (isClosed(month)) { out.blocked = 'closed'; return out; }
    var dep = null;
    try { dep = runDepreciation(month); } catch (e) { dep = null; }
    if (dep && dep.done && dep.done.length) {
      out.acts.push({ k: 'dep', label: '补提折旧', n: dep.done.length, amount: round2(sum(dep.done, function (x) { return x.amount; })) });
    }
    try { syncCollected(month); } catch (e) { }
    var fixed = 0;
    ['receivable', 'payable'].forEach(function (k) {
      liveRows(k, month).forEach(function (r) {
        var open = r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0);
        if (open > 0.005) return;
        if (r.status === '已完成' || r.status === '已核销' || r.status === '已作废') return;
        if (updateRecord(k, r.id, { openAmt: 0, status: '已完成' })) fixed++;
      });
    });
    if (fixed) out.acts.push({ k: 'status', label: '余额已清零的单据改成「已完成」', n: fixed });
    try { rebuildRecvPaySeries(); } catch (e) { }
    out.total = out.acts.reduce(function (a, x) { return a + x.n; }, 0);
    if (out.total) {
      logAudit('autofix', '', null, { note: '月结自动补全：' + out.acts.map(function (a) { return a.label + ' ' + a.n + ' 条'; }).join('；') });
    }
    return out;
  }

  function wizardState(month) {
    month = month || DATA_END;
    var tick = (db.wizard && db.wizard[month]) || {};
    var steps = [];
    function push(id, status, detail) {
      var def = WIZ_DEF.filter(function (x) { return x.id === id; })[0];
      // v66：这一步属于当前模式里没有的模块（基本模式没有 bankrec/cost/payroll）→ 标 skip 不参与判定。
      // 原来这些步会报 bad，导致基本模式永远 ready=false、永远关不了账，用户还不知道为什么。
      if (def.mod && !moduleEnabled(def.mod)) {
        status = 'skip';
        detail = '当前模式不含「' + moduleName(def.mod) + '」，这步不需要做';
      }
      steps.push({
        id: id, name: def.name, desc: def.desc, mod: def.mod, act: def.act || null,
        status: status, detail: detail, ticked: !!tick[id]
      });
    }

    var cIn = liveRows('income', month).length;
    var cAp = liveRows('payable', month).length;
    var cEx = liveRows('expense', month).length;
    // v71：基本模式下对账单才是主入口 —— 没导对账单就不该判 ok
    var stIn = (((db.stmt || {}).receivable || {})[month] || null);
    var stAp = (((db.stmt || {}).payable || {})[month] || null);
    var stCnt = (stIn ? (stIn.parties || []).length : 0) + (stAp ? (stAp.parties || []).length : 0);
    push('docs', (cIn && (cAp || cEx)) ? 'ok' : (stCnt ? 'warn' : (cIn ? 'warn' : 'bad')),
      '收入 ' + cIn + ' 笔 · 应付 ' + cAp + ' 笔 · 报销 ' + cEx + ' 笔' +
      (stCnt ? (' · 对账单 ' + stCnt + ' 家') : ' · 本月还没导对账单（应收 / 应付各导一次更省事）'));

    var bankRows = liveRows('bankrec', month);
    var bankTodo = bankRows.filter(function (r) { return Math.abs(+r.diff || 0) > 0.005; });
    var bankDiff = 0;
    bankTodo.forEach(function (r) { bankDiff = r2(bankDiff + (+r.diff || 0)); });
    push('bank', !bankRows.length ? 'warn' : (bankTodo.length ? 'bad' : 'ok'),
      !bankRows.length ? '本月没有对账记录，如无银行账户变动可忽略'
        : (bankTodo.length ? bankTodo.length + ' 笔未达账项，合计差额 ' + money(bankDiff, 2) : '全部 ' + bankRows.length + ' 笔账实一致'));

    // v67：开票进度（已开票 / 待开票）已作废，这里改成「票面金额、税额、进销项」的台账体检。
    var invRows = liveRows('invoice', month);
    var invOut = invRows.filter(function (r) { return invoiceDir(r) === 'out'; });
    var invIn = invRows.filter(function (r) { return invoiceDir(r) === 'in'; });
    var invAmt = sum(invRows, function (r) { return r.amount; });
    // v69：不再按「13% 上限」猜，直接看每张票「票面 × 税率」与手填税额是否相符
    var taxBad = invRows.filter(function (r) { return !!invoiceTaxCheck(r); });
    var noNo = invRows.filter(function (r) { return !r.invoiceNo; });
    // v68：发票号重号。以前只查「没填」，两个客户填了同一个号照样放行 ——
    // 这种错到了税务比对那一步才炸，回来翻账最费劲。
    var noSeen = {}, dupNo = [];
    invRows.forEach(function (r) {
      var no = String(r.invoiceNo || '').trim();
      if (!no) return;
      if (noSeen[no]) { if (dupNo.indexOf(no) < 0) dupNo.push(no); }
      else noSeen[no] = 1;
    });
    push('invoice',
      !invRows.length ? 'warn' : (taxBad.length ? 'bad' : (dupNo.length ? 'bad' : (noNo.length ? 'warn' : 'ok'))),
      !invRows.length ? '本月没有发票记录'
        : (taxBad.length ? taxBad.length + ' 张票的「票面 × 税率」与税额对不上，先核对'
          : (dupNo.length ? '发票号重复：' + dupNo.slice(0, 3).join('、') + (dupNo.length > 3 ? ' 等' : '') + '，同一个号用了两次'
            : (noNo.length ? '票面合计 ' + money(invAmt, 0) + '，有 ' + noNo.length + ' 张没填发票号'
              : '票面合计 ' + money(invAmt, 0) + '（销项 ' + invOut.length + ' 张 / 进项 ' + invIn.length + ' 张），税额相符、号不重'))));

    var costRows = liveRows('cost', month);
    var costAmt = sum(costRows, function (r) { return r.amount; });
    var costAlloc = sum(costRows, function (r) { return r.allocated != null ? r.allocated : r.amount; });
    push('cost', !costRows.length ? 'bad' : (costAmt - costAlloc > 0.005 ? 'warn' : 'ok'),
      !costRows.length ? '本月没有成本归集记录'
        : '归集 ' + money(costAmt, 0) + '，已分摊 ' + money(costAlloc, 0) + (costAmt - costAlloc > 0.005 ? '（余 ' + money(r2(costAmt - costAlloc), 0) + ' 待分摊）' : ''));

    var payRows = liveRows('payroll', month);
    push('payroll', payRows.length ? 'ok' : 'bad',
      payRows.length ? '计提工资 ' + money(sum(payRows, function (r) { return r.amount; }), 0) + '，' + payRows.length + ' 个部门' : '本月还没有工资记录');

    var bs = balanceSheet(month);
    var is2 = incomeStatement(month);
    var isBal = !!bs.balanced;
    var isMath = Math.abs(r2(is2.rev - is2.cost - is2.grossProfit)) < 0.02 &&
      Math.abs(r2(is2.grossProfit - is2.expense - is2.payroll - is2.taxSurcharge - is2.opProfit)) < 0.02 &&
      Math.abs(r2(is2.sell + is2.admin + is2.rd + is2.fin - is2.expense)) < 0.02 &&
      Math.abs(r2(is2.opProfit - is2.incomeTax - is2.netProfit)) < 0.02;
    push('reports', isBal && isMath ? 'ok' : 'bad',
      isBal ? '资产 ' + money(bs.totalAssets, 0) + ' = 负债 + 权益' + (isMath ? '，利润表自洽' : '，利润表算术不符')
        : '资产 ' + money(bs.totalAssets, 0) + ' ≠ 负债 ' + money(bs.totalLiab, 0) + ' + 权益 ' + money(bs.totalEquity, 0));

    var rc = reconcile(month);
    push('reconcile', rc.ok ? 'ok' : 'bad',
      rc.ok ? rc.total + ' 项全部对得上' : rc.failed + ' 项对不上：' + rc.items.filter(function (x) { return !x.ok; }).map(function (x) { return x.no + '. ' + x.name; }).slice(0, 2).join('；'));

    push('close', isClosed(month) ? 'ok' : 'warn',
      isClosed(month) ? '已关账 ' + (db.closings[month] && db.closings[month].at ? new Date(db.closings[month].at).toLocaleDateString('zh-CN') : '') : '尚未关账，确认无误后点这里');

    var counted = steps.filter(function (s) { return s.status !== 'skip'; });
    var done = counted.filter(function (s) { return s.status === 'ok' || s.ticked; }).length;
    return {
      month: month, steps: steps, done: done, total: counted.length,
      skipped: steps.length - counted.length,
      pct: counted.length ? done / counted.length : 1,
      ready: counted.every(function (s) { return s.status === 'ok' || s.ticked; })
    };
  }

  function wizardTick(month, id, on) {
    if (!db.wizard) db.wizard = {};
    if (!db.wizard[month]) db.wizard[month] = {};
    if (on === false) delete db.wizard[month][id];
    else db.wizard[month][id] = true;
    save(true);
    return wizardState(month);
  }
  function wizardReset(month) {
    if (db.wizard) delete db.wizard[month];
    save(true);
    return wizardState(month);
  }

  /* ---------- 收付款批量导入 ----------
     一张表混着「收款 / 付款 / 报销」三类，按「类型」列各归各的模块；
     收款会自动冲应收、付款会记成已付清的应付单，可选同时写资金台账。 */
  var DOC_TYPES = { '收款': 'collect', '付款': 'payable', '报销': 'expense', '收入': 'income', '支出': 'fund' };

  function normDate(v) {
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
    var s = String(v == null ? '' : v).trim().replace(/[\/.年月]/g, '-').replace(/日/g, '');
    var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    return '';
  }
  // v43：模板里「业务日期」允许只写月份 —— 对手产品那句「月份可以写 2026-11、202611、11月，
  // 也可以不写」是对的：对账是按月对的，逼人编一个具体日子只会让人瞎填。
  // 只写月份时统一记到该月 28 日（与 importMonthlyRecon 的默认口径一致）。
  function normMonthDate(v, baseMonth) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    var d = normDate(s);
    if (d) return d;
    var t = s.replace(/[\/\.年月]/g, '-');
    var m = t.match(/^(\d{4})-(\d{1,2})-?$/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return m[1] + '-' + pad2(+m[2]) + '-28';
    m = s.match(/^(\d{1,2})\s*月?$/);
    if (m && baseMonth && +m[1] >= 1 && +m[1] <= 12) return baseMonth + '-' + pad2(+m[1]) + '-28';
    return '';
  }
  function parseAmt(v) {
    if (typeof v === 'number') return round2(Math.abs(v));
    var s = String(v == null ? '' : v).replace(/[¥￥,\s]/g, '');
    var mul = 1;
    if (/亿$/.test(s)) { mul = 100000000; s = s.replace(/亿$/, ''); }
    else if (/万$/.test(s)) { mul = 10000; s = s.replace(/万$/, ''); }
    else if (/千$/.test(s)) { mul = 1000; s = s.replace(/千$/, ''); }
    var n = +s;
    return isFinite(n) ? round2(Math.abs(n) * mul) : 0;
  }
  function docSig(date, title, party, amount) {
    return [date || '', String(title || '').trim(), String(party || '').trim(), round2(amount || 0)].join('|');
  }

  function MODNAME_OF(k) {
    for (var i = 0; i < MODULES.length; i++) if (MODULES[i].k === k) return MODULES[i].name;
    return k;
  }
  /* ---------- v58：月度对账单导入（一行一家） ----------
     用户口径（2026-12 拍板）：
       ① 利润表按「收付实现制」——实收实付才进收入/支出；
       ② 一行一家汇总成一张单，不逐笔拆；
       ③ 期初与账面不符时「拦下来确认」，不静默吃差额。
     现金口径下对账单生成的应收/应付单带 memo:true：
       余额序列（资产负债表）不算它们，但账龄/该催/该付照用 ——
       这就是「谁欠我多少门儿清，但账按钱做」。
     —— 这张表进的是「对账口径」，不是「凭证口径」，别指望它出正式年报。 */
  function basis() {
    var s = (db && db.settings) || {};
    if (s.basis === 'cash' || s.basis === 'accrual') return s.basis;
    return 'accrual';   // 兜底也是权责制：宁可多确认一笔收入，也不要让股东看到一张漏账的表
  }
  function basisLabel() { return basis() === 'cash' ? '收付实现制（现金制）' : '权责发生制'; }
  function setBasis(b) {
    b = (b === 'cash') ? 'cash' : 'accrual';
    db.settings = db.settings || {};
    var old = basis();
    db.settings.basis = b;
    rebuildRecvPaySeries();
    if (typeof save === 'function') save(true);
    if (old !== b) logAudit('settings', null, null, { note: '记账口径切到' + (b === 'cash' ? '收付实现制' : '权责发生制') });
    return b;
  }
  function stmtMonthEnd(month) {
    var y = +String(month).slice(0, 4), m = +String(month).slice(5, 7);
    var d = new Date(y, m, 0);
    return month + '-' + (d.getDate() < 10 ? '0' + d.getDate() : d.getDate());
  }
  // 截至「上月末」该往来单位的账面未结余额 —— 期初留空时就用它
  function stmtOpenBook(party, month, kind) {
    var prev = mPrevRaw(month);   // 用真上个月：mShift 在账套首月会被夹到本月，把本月单据算进期初
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var t = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      var mk = String(r.date || '').slice(0, 7);
      if (!mk) return;
      if (party && arApName(kind, r) !== party) return;
      // 只看「上月末以前」的单据。账套从本月起账时 prev 早于账套起点，这里就自然是 0 ——
      // 不能把本月自己导进来的单算进期初，否则同一张对账单导第二遍期初就变了、还会重复入账。
      if (mk > prev) return;
      t += openAtMonth(r, prev, idx);
    });
    return round2(t);
  }
  /* v62：按上期把对账单「摊开」——本月该录哪几家、期初各是多少，先替用户填好。
     来源：上月对账单导过的单位 ∪ 台账里还没结清的单位。
     期初直接填计算值（= 账面），用户只填「本期新增 / 本期已收付」，期末自动算。 */
  function stmtCarryRows(kind, month) {
    kind = kind === 'payable' ? 'payable' : 'receivable';
    month = /^\d{4}-\d{2}$/.test(String(month)) ? String(month) : MONTH_START;
    var prev = mPrevRaw(month);
    var names = [], seen = {};
    function add(nm) {
      nm = String(nm || '').trim();
      if (!nm || seen[nm]) return;
      seen[nm] = 1; names.push(nm);
    }
    var prevStmt = db.stmt && db.stmt[kind] && db.stmt[kind][prev];
    if (prevStmt && prevStmt.parties) {
      var ps = prevStmt.parties;
      (Array.isArray(ps) ? ps : Object.keys(ps).map(function (k) { return { party: k }; }))
        .forEach(function (p) { add(typeof p === 'string' ? p : (p.party || p.name)); });
    }
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      // 「期初往来」是一张汇总挂账单，不是真的往来单位，别带出成一行
      if (r.id === 'init-recv' || r.id === 'init-pay') return;
      var mk = String(r.date || '').slice(0, 7);
      if (mk > prev) return;
      if (Math.abs(+r.openAmt || 0) > 0.005) add(arApName(kind, r));
    });
    var rows = [];
    names.forEach(function (nm) {
      var open = stmtOpenBook(nm, month, kind);
      // v68：账期一并带出（客户取 custTerms，供应商取 payTerms），下月不用重填
      var term = kind === 'payable' ? payTermOf(nm) : custTermOf(nm);
      rows.push([nm, open > 0 ? open : '', '', '', '', term == null ? '' : term]);
    });
    return { rows: rows, parties: names.length };
  }
  function importStatement(rows, opt) {
    dropIndex();
    opt = opt || {};
    var kind = opt.kind === 'payable' ? 'payable' : 'receivable';
    var isPay = kind === 'payable';
    var month = String(opt.month || (db.settings && db.settings.month) || latestMonth() || '').slice(0, 7);
    var res = {
      kind: kind, month: month, rows: [], conflicts: [], diffs: [], errors: [], ok: true, dry: !!opt.dry, batch: '', dup: 0,
      created: { openAdj: 0, added: 0, cleared: 0, docs: 0, report: 0, fund: 0, tax: 0, skipClosed: 0 }
    };
    if (!/^\d{4}-\d{2}$/.test(month)) { res.ok = false; res.errors.push({ line: 0, msg: '账期缺失：先选要导的月份' }); return res; }
    var accept = !!opt.acceptOpen;
    var fundOn = opt.fund !== false;
    var reportOn = opt.report !== false;
    var cash = basis() === 'cash';
    var endDate = stmtMonthEnd(month);
    var startDate = month + '-01';
    var mName = mLabel(month);
    var defDim = ((db.dims || {})[kind] || ['其他'])[0] || '其他';
    var incDim = ((db.dims || {}).income || ['其他业务'])[0];
    var expDim = ((db.dims || {}).expense || ['办公费'])[0];
    var batchId = 'st' + month.replace('-', '') + (isPay ? 'p' : 'r') + Date.now().toString(36).slice(-5);
    res.batch = batchId;
    var made = [];
    var closedHit = 0;
    // 同一个月同一家的同一组数字导过就别再导一遍（收款单会重复冲账，这是最伤的一种重复）
    var prevBy = {};
    ((((db.stmt || {})[kind] || {})[month] || {}).parties || []).forEach(function (p) { prevBy[p.party] = p; });

    /* 期初差额落账：
       差额 > 0（对账单比账上多）→ 补一张期初单（应收/应付）
       差额 < 0（对账单比账上少）→ 用冲销单把账面降下来（收款/付款，不进损益、不进资金）
       两边都不进收入/支出：期初调整不是本月的业务，塞进本期损益是最常见的「悄悄错」。 */
    function applyOpenAdj(party, diff, dueDate) {
      var adj = 0;
      if (diff > 0.005) {
        var rec = addRecord(kind, {
          date: startDate, title: mName + '期初调整', party: party, dim: defDim,
          amount: diff, openAmt: diff, status: '处理中',
          src: 'stmtOpen', memo: cash, stmtMonth: month, stmtBatch: batchId,
          dueDate: dueDate || '',
          note: '对账单期初与账面差 ' + diff + '，按对账单为准'
        }, { silent: true, noUndo: true, batch: true });
        if (rec) { made.push({ mod: kind, rec: JSON.parse(JSON.stringify(rec)) }); adj = diff; }
        else closedHit++;
      } else if (diff < -0.005) {
        var amt = round2(-diff);
        if (isPay) {
          var pp = payInMonth(amt, month, party);
          adj = -round2(pp.total);
          if (pp.total > 0.005) {
            var prec = addRecord('payable', {
              date: endDate, title: mName + '期初调整（冲减）', party: party, dim: defDim,
              amount: 0, openAmt: 0, status: '已完成',
              src: 'stmtOpen', memo: cash, stmtMonth: month, stmtBatch: batchId,
              note: '对账单期初比账面少 ' + amt + '，冲减应付'
            }, { silent: true, noUndo: true, batch: true });
            if (prec) made.push({ mod: 'payable', rec: JSON.parse(JSON.stringify(prec)) });
          }
        } else {
          var cAdj = addRecord('collect', {
            date: endDate, title: mName + '期初调整（冲减）', party: party, dim: defDim,
            amount: amt, recovered: amt, round: '对账',
            src: 'stmtOpen', stmtMonth: month, stmtBatch: batchId,
            note: '对账单期初比账面少 ' + amt + '，冲减应收'
          }, { silent: true, noUndo: true, batch: true });
          if (cAdj) {
            made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(cAdj)) });
            adj = -round2(cAdj.settled != null ? cAdj.settled : (cAdj.applied || 0));
            res.created.fund += 0;
          }
        }
      }
      res.created.openAdj = round2(res.created.openAdj + adj);
      return adj;
    }

    /* v71：同一家一个月可能有好几行（8/5 发货、8/20 再发一批）。
       行上带「业务日期」就走明细模式：每行一张单，各按自己的日期算账期；
       不填日期还是整月汇总一笔 —— 老用法一个字都不用改。
       同一家的多行先并成一组：期初差 / 对平 / 查重仍按「这家这个月」核，
       否则拆成两行就会把期初调整做两遍。 */
    var groups = [], gmap = {};
    (rows || []).forEach(function (raw0, i0) {
      var ln0 = (raw0 && raw0.__line) || (i0 + 1);
      var pRaw0 = String((raw0 && (raw0.party || raw0.name)) || '').trim();
      var pKey0 = aliasOf(pRaw0) || pRaw0;
      if (!pKey0) { groups.push({ __bad: true, __line: ln0, party: '', lines: [{ raw: raw0 || {}, line: ln0 }] }); return; }
      var g0 = gmap[pKey0];
      if (!g0) { g0 = gmap[pKey0] = { __line: ln0, party: pKey0, lines: [] }; groups.push(g0); }
      g0.lines.push({ raw: raw0 || {}, line: ln0 });
    });
    function lDate(l) {
      return normDate(l.raw.date) || normDate(l.raw.bizDate) || normDate(l.raw.day) || '';
    }
    function lNote(l) {
      var n = l.raw.note != null ? l.raw.note : (l.raw.memo != null ? l.raw.memo : (l.raw.desc != null ? l.raw.desc : ''));
      return String(n == null ? '' : n).trim();
    }
    // 「30000+15000」：客户分几次付的。原来这种写法整个单元格解析成 NaN → 已收直接变 0。
    function amtParts(v) {
      if (v == null || v === '') return null;
      if (typeof v === 'number') return isFinite(v) ? [round2(Math.abs(v))] : null;
      var s1 = String(v).trim();
      if (!s1) return null;
      if (s1.indexOf('+') < 0) { var n1 = numOf(s1); return isFinite(n1) ? [round2(Math.abs(n1))] : null; }
      var out1 = [], bad1 = false;
      s1.split('+').forEach(function (p1) { var k1 = numOf(p1); if (!isFinite(k1)) bad1 = true; else out1.push(round2(Math.abs(k1))); });
      return bad1 ? null : out1;
    }
    // 明细模式：这一家至少一行带业务日期，且没有负数行（退货/折让仍走整月汇总的冲减口径）
    var detailMode = false;
    groups.forEach(function (g1) {
      if (g1.__bad) return;
      if (!g1.lines.some(function (l) { return !!lDate(l); })) return;
      var anyNeg = g1.lines.some(function (l) {
        var pa = amtParts(l.raw.added);
        return pa && pa[0] > 0.005 && numOf(l.raw.added) < -0.005;
      });
      if (anyNeg) return;
      g1.__detail = true;
      detailMode = true;
    });
    // 并成一条「虚拟行」喂给下面的老逻辑
    var merged = groups.map(function (g2) {
      if (g2.__bad) return { __bad: true, __line: g2.__line, party: '', __lines: g2.lines };
      var m2 = { __line: g2.__line, party: g2.party, __lines: g2.lines, __detail: !!g2.__detail, noBill: false };
      var sumA = 0, sumC = 0, hasA = false, hasC = false;
      g2.lines.forEach(function (l2) {
        var a2 = amtParts(l2.raw.added);
        if (a2) { hasA = true; sumA += a2[0] * (numOf(l2.raw.added) < -0.005 ? -1 : 1); }
        var c2 = amtParts(l2.raw.cleared != null ? l2.raw.cleared : l2.raw.paid);
        if (c2) { hasC = true; sumC += c2.reduce(function (x2, y2) { return x2 + y2; }, 0); }
        if (m2.open == null && l2.raw.open != null && l2.raw.open !== '') m2.open = l2.raw.open;
        if (l2.raw.close != null && l2.raw.close !== '') m2.close = l2.raw.close;
        if (m2.term == null && l2.raw.term != null && l2.raw.term !== '') m2.term = l2.raw.term;
        if (m2.rate == null && (l2.raw.rate != null || l2.raw.taxRate != null)) m2.rate = l2.raw.rate != null ? l2.raw.rate : l2.raw.taxRate;
        // v72：合并行时要把「归属」带上 —— 不带上，同家多行合并后归属就被丢了，
        // 后面读 raw.belong 永远是空，只能回落默认值。
        if (!m2.belong && l2.raw.belong != null && l2.raw.belong !== '') m2.belong = l2.raw.belong;
        if (/^(1|是|不开票|y|yes|true)$/i.test(String(l2.raw.noBill != null ? l2.raw.noBill : (l2.raw.nobill != null ? l2.raw.nobill : '')).trim())) m2.noBill = true;
      });
      if (hasA) m2.added = round2(sumA);
      if (hasC) m2.cleared = round2(sumC);
      return m2;
    });

    (merged || []).forEach(function (raw, i) {
      var line = (raw && raw.__line) || (i + 1);
      if (raw && raw.__bad) { res.errors.push({ line: line, msg: '往来单位为空' }); return; }
      // v63：只按「别名表」归户（手动合并过的老写法），不做通用归一 —— 通用归一只用于报表分组，
      // 一旦把单据上的名字也改掉，老的精确匹配（回款冲应收）会对不上
      var partyRaw = String((raw && (raw.party || raw.name)) || '').trim();
      var party = aliasOf(partyRaw) || partyRaw;
      if (!party) { res.errors.push({ line: line, msg: '往来单位为空' }); return; }
      var asNum = function (v) {
        if (v == null || v === '') return null;
        var n = numOf(v);
        return isFinite(n) ? n : NaN;
      };
      var openIn = asNum(raw.open), addedIn = asNum(raw.added), clearedIn = asNum(raw.cleared), closeIn = asNum(raw.close);
      // v68：对账单里的「账期天数」原来前端解析了、后端整个丢掉 —— 于是导进来的应收没有到期日，
      // 逾期只能回落到开单日，当月 100% 被判成已逾期。这里落成 dueDate，并顺手记成客户账期。
      var termIn = asNum(raw.term);
      var termOk = termIn != null && !isNaN(termIn) && termIn >= 0 && termIn <= 365;
      var termDays = termOk ? Math.round(termIn) : (isPay ? payTermOf(party) : custTermOf(party));
      if (termOk) {
        if (!db.settings) db.settings = {};
        var _tk = isPay ? 'payTerms' : 'custTerms';
        db.settings[_tk] = db.settings[_tk] || {};
        db.settings[_tk][party] = Math.round(termIn);
      }
      var dueDate = (termDays != null && termDays !== '') ? _addDays(endDate, termDays) : '';
      /* v70：对账单上的金额是含税的，而发票上的「金额」是不含税的。
         以前两者直接相加相比，差额永远等于税额；入账也按含税全额进收入，税额既不减收入也不进负债。
         这里按「行税率 → 往来单位默认税率 → 全局默认税率」取一个税率，把含税额拆成 净额 + 税额。 */
      var rateIn = raw.rate != null ? raw.rate : raw.taxRate;
      var _pr = parseRate(rateIn);
      var rateUse = _pr.kind === 'none' ? (partyTaxRateExplicit(party) || 0) : _pr.rate;
      var noBillIn = String(raw.noBill != null ? raw.noBill : (raw.nobill != null ? raw.nobill : '')).trim();
      var noBillFlag = /^(1|是|不开票|y|yes|true)$/i.test(noBillIn);
      /* v72：对账单新增一列「归属」。
         应付侧填的是「费用归属」—— 采购货款进营业成本，运费进销售费用，罚款进营业外支出；
         应收侧填的是「收入类别」—— 主营、其他业务、营业外收入。
         不填：应付默认营业成本（采购对账单本来就是进货，挂管理费用会让毛利永远是 0），
         应收沿用原来的第一个收入类别。 */
      var belongIn = String(raw.belong != null ? raw.belong : (raw.belonging != null ? raw.belonging : '')).trim();
      var COST_ITEMS = ['营业成本', '销售费用', '管理费用', '研发费用', '财务费用', '营业外支出', '其他业务支出'];
      var incCats = (db.dims || {}).income || ['产品销售'];
      var belong = '';
      if (belongIn) {
        var pool = isPay ? COST_ITEMS : incCats;
        for (var bi = 0; bi < pool.length; bi++) {
          if (pool[bi] === belongIn || pool[bi].indexOf(belongIn) >= 0 || belongIn.indexOf(pool[bi]) >= 0) { belong = pool[bi]; break; }
        }
      }
      var expBelong = isPay ? (belong || '营业成本') : '';
      var incBelong = isPay ? '' : (belong || incDim);
      if (openIn != null && isNaN(openIn)) { res.errors.push({ line: line, msg: party + '：期初余额不是数字' }); return; }
      if (addedIn != null && isNaN(addedIn)) { res.errors.push({ line: line, msg: party + '：本期新增不是数字' }); return; }
      if (clearedIn != null && isNaN(clearedIn)) { res.errors.push({ line: line, msg: party + '：本期已' + (isPay ? '付' : '收') + '不是数字' }); return; }
      if (closeIn != null && isNaN(closeIn)) { res.errors.push({ line: line, msg: party + '：期末余额不是数字' }); return; }
      var bookOpen = stmtOpenBook(party, month, kind);
      var openFromBook = openIn == null;
      var openVal = openIn == null ? bookOpen : round2(openIn);
      var dOpen = round2(openVal - bookOpen);
      var added = round2(addedIn || 0), cleared = round2(clearedIn || 0);
      // v66：只填了期末、没填「已收」时，用期末反推已收。
      // 对账单本来就是「期末 = 期初 + 新增 − 已收」，用户照抄三个数是最常见的用法；
      // 原来期末只拿去做提示、不反解，导致 4 万回款凭空消失、催收模块整月空转。
      var derivedCleared = false;
      if (clearedIn == null && closeIn != null) {
        var derived = round2(openVal + added - closeIn);
        if (derived < -0.005) {
          // 期末比「期初 + 新增」还大 → 三个数自相矛盾，拦住让人核对，别猜
          res.conflicts.push({ line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, diff: derived, why: 'closeGtSum' });
          res.rows.push({
            line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, added: added,
            cleared: 0, close: round2(closeIn), calcClose: round2(openVal + added), diffOpen: dOpen,
            diffClose: round2(round2(closeIn) - round2(openVal + added)), status: 'conflict',
            msg: '期末 ' + round2(closeIn) + ' 比「期初+新增」' + round2(openVal + added) + ' 还大，三个数对不上，请核对', ids: []
          });
          return;
        }
        cleared = derived;
        derivedCleared = true;
      }
      var calcClose = round2(openVal + added - cleared);
      var closeVal = closeIn == null ? calcClose : round2(closeIn);
      var dClose = round2(closeVal - calcClose);
      var row = {
        line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, added: added,
        cleared: cleared, close: closeVal, calcClose: calcClose, diffOpen: dOpen, diffClose: dClose,
        derivedCleared: derivedCleared, openFromBook: openFromBook,
        term: termDays == null ? '' : termDays, dueDate: dueDate,
        taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
        net: splitGross(added, rateUse).net, tax: splitGross(added, rateUse).tax,
        noBill: noBillFlag,
        belong: isPay ? expBelong : incBelong, belongIn: belongIn,
        lines: (raw.__lines || []).length, detail: !!raw.__detail,
        status: 'ok', msg: '', ids: []
      };
      if (Math.abs(dOpen) > 0.005 && !accept) {
        row.status = 'conflict';
        row.msg = '期初差 ' + dOpen + '（账面 ' + bookOpen + '，对账单 ' + openVal + '）';
        res.conflicts.push({ line: line, party: party, bookOpen: bookOpen, stmtOpen: openVal, diff: dOpen });
        res.rows.push(row);
        return;
      }
      if (Math.abs(added) < 0.005 && Math.abs(cleared) < 0.005 && Math.abs(dOpen) < 0.005) {
        row.status = 'noop'; row.msg = '本月无变动，已对平';
        res.rows.push(row);
        return;
      }
      var pv = prevBy[party];
      // 期初留空时不算期初（它本来就会随账面变），只认新增与已收付 —— 同月同家同金额就当导过了
      if (pv && Math.abs(pv.added - added) < 0.005 && Math.abs(pv.cleared - cleared) < 0.005 &&
        (openIn == null || Math.abs(pv.open - openVal) < 0.005)) {
        row.status = 'dup'; row.msg = '本月已按同样数字导过，跳过（改了数字才会重导）';
        res.dup++;
        res.rows.push(row);
        return;
      }
      if (res.dry) {
        row.msg = '预览：将新增 ' + added + '、已' + (isPay ? '付' : '收') + ' ' + cleared + (Math.abs(dOpen) > 0.005 ? '、期初调整 ' + dOpen : '');
        // 预览也要把「会发生什么」汇总出来，否则界面上全是 0，等于没预览
        res.created.added = round2(res.created.added + added);
        res.created.cleared = round2(res.created.cleared + cleared);
        res.created.openAdj = round2(res.created.openAdj + (Math.abs(dOpen) > 0.005 ? dOpen : 0));
        if (Math.abs(added) > 0.005) res.created.docs++;
        if (Math.abs(cleared) > 0.005) res.created.docs++;
        if (reportOn && (cash ? Math.abs(cleared) > 0.005 : added > 0.005)) res.created.report++;
        res.rows.push(row);
        return;
      }

      // ① 期初差额
      if (Math.abs(dOpen) > 0.005) applyOpenAdj(party, dOpen, dueDate);

      // ② 本期新增 → 单据（默认整月汇总一笔；带业务日期时逐行一张）
      // 负数按「冲减」处理：退货/折让，不能生成负额单据
      function afterAdded(doc, amt, sp, dateStr, noteTxt) {
        made.push({ mod: kind, rec: JSON.parse(JSON.stringify(doc)) });
        row.ids.push(doc.id);
        res.created.added = round2(res.created.added + amt);
        res.created.docs++;
        // 权责发生制：本期新增就是「确认」——应收配收入、应付配费用。
        // 只在台账里记资产却不确认收入，权益会被倒挤灌水，这才是最常见的「账不平但不报警」。
        if (!cash && reportOn) {
          var acc = addRecord(isPay ? 'expense' : 'income', {
            date: dateStr, title: mName + '对账单 · ' + (noteTxt || '新增'), party: party,
            dim: isPay ? expDim : incBelong, amount: sp.net, status: '已完成',
            budgetItem: isPay ? expBelong : undefined,
            grossAmount: amt, taxAmt: sp.tax,
            taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
            noBill: noBillFlag ? '不开票' : '开票',
            applicant: isPay ? party : undefined,
            src: 'statement', linkedDoc: doc.id, stmtMonth: month
          }, { silent: true, noUndo: true, batch: true });
          if (acc) { made.push({ mod: isPay ? 'expense' : 'income', rec: JSON.parse(JSON.stringify(acc)) }); row.ids.push(acc.id); res.created.report++; }
          // v70：拆出来的税额要落成「应交税费」—— 销项记正数（欠税），进项记负数（待抵扣）
          if (sp.tax > 0.005) {
            var tv = isPay ? -sp.tax : sp.tax;
            var taxRec = addRecord('tax', {
              date: dateStr, title: mName + '对账单 · ' + (isPay ? '进项' : '销项') + '税', party: '税务中心',
              dim: '增值税', taxType: '增值税', amount: tv, taxAmt: tv, paid: 0, status: '待缴纳',
              taxRate: rateUse, src: 'statement', stmtMonth: month,
              note: '按对账单 ' + amt + ' ÷ (1+' + (Math.round(rateUse * 10000) / 100) + '%) 拆出的' + (isPay ? '进项' : '销项') + '税'
            }, { silent: true, noUndo: true, batch: true });
            if (taxRec) { made.push({ mod: 'tax', rec: JSON.parse(JSON.stringify(taxRec)) }); row.ids.push(taxRec.id); res.created.tax = round2((res.created.tax || 0) + sp.tax); }
          }
        }
      }
      if (Math.abs(added) > 0.005) {
        if (added > 0) {
          var _split = splitGross(added, rateUse);
          var docOk = true;
          if (raw.__detail) {
            // 明细模式：一行一张单，各按行上的业务日期算账期
            raw.__lines.forEach(function (l3) {
              var pa3 = amtParts(l3.raw.added);
              if (!pa3 || pa3[0] <= 0.005) return;
              var lAmt = pa3[0];
              var lSp = splitGross(lAmt, rateUse);
              var lD = lDate(l3) || endDate;
              var lDue = (termDays != null && termDays !== '') ? _addDays(lD, termDays) : '';
              var d3 = addRecord(kind, {
                date: lD, title: mName + '对账单 · ' + (lNote(l3) || '新增'), party: party, dim: defDim,
                amount: lAmt, openAmt: lAmt, netAmount: lSp.net, taxAmt: lSp.tax,
                taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
                noBill: noBillFlag ? '不开票' : '开票', status: '处理中',
                src: 'statement', memo: cash, stmtMonth: month, stmtBatch: batchId,
                dueDate: lDue, stmtDate: lD
              }, { silent: true, noUndo: true, batch: true });
              if (d3) afterAdded(d3, lAmt, lSp, lD, lNote(l3) || '新增');
              else docOk = false;
            });
          } else {
            var doc = addRecord(kind, {
              date: endDate, title: mName + '对账单 · 新增', party: party, dim: defDim,
              // 应收/应付是结算金额，客户欠的是含税额 —— 不能拆。只有损益侧（收入/费用）拆净额。
              amount: added, openAmt: added, netAmount: _split.net, taxAmt: _split.tax,
              taxRate: rateUse ? (Math.round(rateUse * 10000) / 100) + '%' : '',
              noBill: noBillFlag ? '不开票' : '开票', status: '处理中',
              src: 'statement', memo: cash, stmtMonth: month, stmtBatch: batchId,
              dueDate: dueDate
            }, { silent: true, noUndo: true, batch: true });
            if (doc) afterAdded(doc, added, _split, endDate, '新增');
            else docOk = false;
          }
          if (!docOk) { closedHit++; row.status = 'bad'; row.msg = month + ' 已关账，不能补录'; res.rows.push(row); return; }
        } else {
          // 负新增 = 退货/折让：走冲销，不进损益
          var negAmt = round2(-added);
          if (isPay) {
            var np = payInMonth(negAmt, month, party);
            res.created.added = round2(res.created.added + added);
            if (np.total > 0.005) res.created.docs++;
          } else {
            var nc = addRecord('collect', {
              date: endDate, title: mName + '对账单 · 退货冲减', party: party, dim: defDim,
              amount: negAmt, recovered: negAmt, round: '对账',
              src: 'statement', stmtMonth: month, stmtBatch: batchId
            }, { silent: true, noUndo: true, batch: true });
            if (nc) { made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(nc)) }); row.ids.push(nc.id); res.created.docs++; res.created.added = round2(res.created.added + added); }
            else { closedHit++; }
          }
        }
      }

      // ③ 本期已收/已付 + 现金口径下的收入/支出
      // 明细模式下按行拆成多笔（「30000+15000」也拆），每笔带自己的日期，看得出哪天到账
      if (Math.abs(cleared) > 0.005) {
        var cParts = [];
        if (raw.__detail) {
          raw.__lines.forEach(function (l4) {
            var pc4 = amtParts(l4.raw.cleared != null ? l4.raw.cleared : l4.raw.paid);
            if (!pc4) return;
            var lD4 = lDate(l4) || endDate;
            pc4.forEach(function (v4) { if (v4 > 0.005) cParts.push({ amt: v4, date: lD4 }); });
          });
        }
        if (!cParts.length) cParts = [{ amt: cleared, date: endDate }];
        cParts.forEach(function (p5) {
          if (isPay) {
            var pr = payInMonth(p5.amt, month, party);
            res.created.cleared = round2(res.created.cleared + round2(pr.total));
            if (cash && reportOn) {
              var e = addRecord('expense', {
                date: p5.date, title: mName + '实付 · ' + party, party: party, applicant: party,
                dim: expDim, amount: p5.amt, status: '已完成',
                src: 'statement', linkedDoc: batchId, stmtMonth: month
              }, { silent: true, noUndo: true, batch: true });
              if (e) { made.push({ mod: 'expense', rec: JSON.parse(JSON.stringify(e)) }); row.ids.push(e.id); res.created.report++; }
            }
            if (fundOn) {
              var f1 = addRecord('fund', {
                date: p5.date, title: mName + '实付 · ' + party, party: party, dim: '流出',
                amount: p5.amt, status: '已完成', account: '基本户',
                src: 'statement', cashFlow: '经营', stmtMonth: month
              }, { silent: true, noUndo: true, batch: true });
              if (f1) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(f1)) }); res.created.fund++; }
            }
          } else {
            var c = addRecord('collect', {
              date: p5.date, title: mName + '对账单 · 已收', party: party, dim: defDim,
              amount: p5.amt, recovered: p5.amt, round: '对账',
              src: 'statement', stmtMonth: month, stmtBatch: batchId
            }, { silent: true, noUndo: true, batch: true });
            if (c) {
              made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(c)) });
              row.ids.push(c.id);
              res.created.cleared = round2(res.created.cleared + round2(c.settled != null ? c.settled : p5.amt));
              if (cash && reportOn) {
                var inc = addRecord('income', {
                  date: p5.date, title: mName + '实收 · ' + party, party: party, dim: incDim,
                  amount: p5.amt, status: '已完成', src: 'statement',
                  linkedDoc: c.id, stmtMonth: month
                }, { silent: true, noUndo: true, batch: true });
                if (inc) { made.push({ mod: 'income', rec: JSON.parse(JSON.stringify(inc)) }); row.ids.push(inc.id); res.created.report++; }
              }
              if (fundOn) {
                var f2 = addRecord('fund', {
                  date: p5.date, title: mName + '实收 · ' + party, party: party, dim: '流入',
                  amount: p5.amt, status: '已完成', account: '基本户',
                  src: 'statement', cashFlow: '经营', stmtMonth: month
                }, { silent: true, noUndo: true, batch: true });
                if (f2) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(f2)) }); res.created.fund++; }
              }
            } else { closedHit++; }
          }
        });
      }

      if (Math.abs(dClose) > 0.005) {
        row.diffClose = dClose;
        row.msg = '期末差 ' + dClose + '（算出来 ' + calcClose + '，对账单 ' + closeVal + '）';
        res.diffs.push({ line: line, party: party, calc: calcClose, stmt: closeVal, diff: dClose });
      } else { row.msg = row.msg || '对平'; }
      res.rows.push(row);
    });

    res.created.skipClosed = closedHit;
    if (res.dry) return res;
    if (made.length) {
      pushUndo({ type: 'batchCreate', recs: made, label: '导入' + mName + (isPay ? '应付' : '应收') + '对账单 ' + made.length + ' 条' });
      // v78：本函数内 10 处 addRecord 全部走 batch，逐条重算被跳过 —— 这里一次补齐：
      // 回款重算（收入/收款单）+ 应收应付余额 + 资金余额 + 月份索引 + 落盘。
      afterBatch();
      logAudit('import', kind, null, {
        count: made.length, note: mName + (isPay ? '应付' : '应收') + '对账单导入：新增 ' + res.created.added +
          '、已' + (isPay ? '付' : '收') + ' ' + res.created.cleared + '、期初调整 ' + res.created.openAdj + '（批次 ' + batchId + '）'
      });
    }
    // 台账留痕：月结体检第 24 项靠它核「对账单 vs 账面」
    db.settings = db.settings || {};
    var st = db.stmt || (db.stmt = {});
    // v71：原始行也存下来 —— 台账要能「翻出上次导了什么」并一键重导。
    // 只存解析后的行（不存整张 Excel），够还原导入弹窗里的表格。
    var rawLines = [];
    merged.forEach(function (m6) {
      if (m6.__bad) return;
      m6.__lines.forEach(function (l6) {
        rawLines.push({
          party: m6.party, open: l6.raw.open, added: l6.raw.added, cleared: l6.raw.cleared, close: l6.raw.close,
          term: l6.raw.term, rate: m6.rate, noBill: m6.noBill ? '不开票' : '',
          date: lDate(l6) || '', note: lNote(l6)
        });
      });
    });
    var prevEntry = (st[kind] || {})[month];
    var hist = (prevEntry && prevEntry.hist) || [];
    if (prevEntry) {
      hist = hist.concat([{ batch: prevEntry.batch, at: prevEntry.at, rows: prevEntry.rows, detail: !!prevEntry.detail }]).slice(-6);
    }
    (st[kind] || (st[kind] = {}))[month] = {
      batch: batchId, at: new Date().toISOString(), rows: rows.length, detail: detailMode,
      raw: rawLines, hist: hist,
      parties: res.rows.filter(function (r) { return r.status !== 'conflict'; }).map(function (r) {
        return { party: r.party, open: r.stmtOpen, added: r.added, cleared: r.cleared, close: r.close, term: r.term,
          net: r.net, tax: r.tax, noBill: r.noBill };
      })
    };
    save(true);
    return res;
  }

  /* v71：对账单台账 —— 「导过的对账单翻不出来」这件事的解法。
     列出每个月导过什么（批次、时间、行数、新增/已收/期初调整、是否明细模式），
     点开看每家一行，并可把上次的原始行取回来重导（stmtLedgerRows）。 */
  function stmtLedger(kind) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var book = (db.stmt || {})[k] || {};
    var out = [];
    Object.keys(book).forEach(function (m) {
      var e = book[m];
      if (!e || !e.batch) return;
      var added = 0, cleared = 0, openAdj = 0;
      (e.parties || []).forEach(function (p) {
        added += +p.added || 0;
        cleared += +p.cleared || 0;
      });
      out.push({
        month: m, batch: e.batch, at: e.at || '', rows: e.rows || (e.parties || []).length,
        parties: (e.parties || []).length, added: round2(added), cleared: round2(cleared),
        detail: !!e.detail, hasRaw: !!(e.raw && e.raw.length), hist: e.hist || [],
        list: (e.parties || []).map(function (p) {
          return { party: p.party, open: +p.open || 0, added: +p.added || 0, cleared: +p.cleared || 0,
            close: +p.close || 0, term: p.term, net: +p.net || 0, tax: +p.tax || 0, noBill: !!p.noBill };
        })
      });
    });
    out.sort(function (a, b) { return a.month < b.month ? 1 : (a.month > b.month ? -1 : 0); });
    return out;
  }
  // 取回某月某类的原始行（重导用）；没有原始行时按 parties 反推一份能导的行
  function stmtLedgerRows(kind, month) {
    var k = kind === 'payable' ? 'payable' : 'receivable';
    var e = (((db.stmt || {})[k] || {})[month]) || null;
    if (!e) return [];
    if (e.raw && e.raw.length) return e.raw.map(function (x) { return JSON.parse(JSON.stringify(x)); });
    return (e.parties || []).map(function (p) {
      return { party: p.party, open: p.open, added: p.added, cleared: p.cleared, close: p.close,
        term: p.term, rate: p.tax ? '13%' : '', noBill: p.noBill ? '不开票' : '', date: '', note: '' };
    });
  }
  // 对账单台账 vs 账面：月结体检用。返回有差异的单位清单（不含已对平）
  function stmtCheck(month, kind) {
    var st = (db.stmt || {})[kind || 'receivable'] || {};
    var rec = st[month];
    if (!rec || !rec.parties || !rec.parties.length) return { month: month, checked: 0, diffs: [] };
    var idx = {};
    (db.records.collect || []).forEach(function (c) { idx[c.id] = String(c.date || '').slice(0, 7); });
    var out = [];
    rec.parties.forEach(function (p) {
      var book = 0;
      (db.records[kind || 'receivable'] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        if (arApName(kind || 'receivable', r) !== p.party) return;
        var mk = String(r.date || '').slice(0, 7);
        if (!mk || mk > month) return;
        book += openAtMonth(r, month, idx);
      });
      book = round2(book);
      var d = round2(p.close - book);
      if (Math.abs(d) > 0.005) out.push({ party: p.party, stmt: p.close, book: book, diff: d });
    });
    return { month: month, kind: kind || 'receivable', checked: rec.parties.length, diffs: out };
  }
  // ---- v59：模板包（日常流水 + 应收/应付对账单，一本 Excel 三张表）----
  var PACK_SHEETS = [
    { name: '日常流水', kind: 'docs', head: ['类型', '日期', '事项', '往来单位', '金额', '维度', '现金流项目', '备注'] },
    { name: '客户对账单', kind: 'receivable', head: ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '备注'] },
    { name: '供应商对账单', kind: 'payable', head: ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '备注'] }
  ];
  var PACK_FIELDS = {
    docs: [
      ['type', ['类型', '单据类型', 'type']],
      ['date', ['日期', '业务日期', 'date']],
      ['title', ['事项', '业务事项', '摘要', 'title']],
      ['party', ['往来单位', '客户', '供应商', '对方', 'party']],
      ['amount', ['金额', 'amount']],
      ['dim', ['维度', '业务维度', '分类', 'dim']],
      ['cashFlow', ['现金流项目', '现金流', '现金分类', 'cashFlow']],
      ['note', ['备注', 'note']]
    ],
    stmt: [
      ['party', ['客户/供应商', '往来单位', '客户', '供应商', '单位', '名称', 'party']],
      ['open', ['期初余额', '期初', 'opening']],
      ['added', ['本期新增', '新增', '本期发生', '发生额', 'added']],
      ['cleared', ['本期已收(已付)', '本期已收', '本期已付', '已收', '已付', '回款', 'cleared']],
      ['close', ['期末余额', '期末', '余额', 'close']],
      ['term', ['账期天数', '账期', 'term']],
      ['note', ['备注', 'note']]
    ]
  };
  function packKindOf(name) {
    var n = String(name == null ? '' : name).replace(/\s/g, '');
    if (/流水|日常|收付|单据|明细/.test(n)) return 'docs';
    if (/供应商|应付|付款/.test(n)) return 'payable';
    if (/客户|应收|回款/.test(n)) return 'receivable';
    return '';
  }
  // 工作表 → 行对象：自动认表头（第一行有已知列名就当表头），按列名取值，不靠列序
  function packAoaToRows(aoa, kind) {
    var fields = kind === 'docs' ? PACK_FIELDS.docs : PACK_FIELDS.stmt;
    var rows = [];
    if (!aoa || !aoa.length) return rows;
    var start = 0, idx = null;
    for (var r0 = 0; r0 < Math.min(3, aoa.length); r0++) {
      var probe = {};
      (aoa[r0] || []).forEach(function (h, i) { probe[String(h == null ? '' : h).trim()] = i; });
      var hit = 0;
      fields.forEach(function (f) { f[1].forEach(function (m) { if (probe[m] != null) hit++; }); });
      if (hit >= 2) {
        idx = probe; start = r0 + 1; break;
      }
    }
    if (!idx) { idx = {}; fields.forEach(function (f, i) { idx[f[1][0]] = i; }); }
    function pick(cells, names) {
      for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) { var v = cells[idx[names[i]]]; if (v != null) return v; }
      for (var q = 0; q < names.length; q++) {
        for (var h in idx) if (String(h).indexOf(names[q]) === 0) { var v2 = cells[idx[h]]; if (v2 != null) return v2; }
      }
      return '';
    }
    for (var r = start; r < aoa.length; r++) {
      var cells = (aoa[r] || []).map(function (c) { return c == null ? '' : String(c).trim(); });
      if (!cells.join('')) continue;
      var o = {};
      fields.forEach(function (f) { o[f[0]] = pick(cells, f[1]); });
      rows.push(o);
    }
    return rows;
  }
  // 一本书里三张表一起导：日常流水→单据，客户/供应商对账单→往来台账
  function importPack(sheets, opt) {
    opt = opt || {};
    var month = String(opt.month || latestMonth()).slice(0, 7);
    var out = { ok: true, month: month, sheets: [], totals: { docs: 0, docsDup: 0, added: 0, cleared: 0, report: 0, stmtDup: 0 } };
    (sheets || []).forEach(function (sh) {
      var kind = packKindOf(sh.name);
      var line = { name: sh.name, kind: kind, rows: 0, res: null, note: '' };
      if (!kind) { line.note = '不是这三张表，跳过'; out.sheets.push(line); return; }
      var rows = packAoaToRows(sh.aoa, kind);
      line.rows = rows.length;
      if (!rows.length) { line.note = '空表，跳过'; out.sheets.push(line); return; }
      try {
        if (kind === 'docs') {
          if (opt.dry) {
            // 预览不落库：只做字段校验，数一数能不能导
            var bad = 0;
            rows.forEach(function (r) {
              if (!DOC_TYPES[String(r.type || '').trim()] || !normDate(r.date) ||
                !String(r.title || '').trim() || !parseAmt(r.amount)) bad++;
            });
            line.res = { ok: rows.length - bad, dup: 0, skip: bad, errors: [], dry: true };
          } else {
            line.res = batchDocImport(rows, { dedupe: opt.dedupe !== false });
          }
          out.totals.docs += line.res.ok;
          out.totals.docsDup += line.res.dup;
        } else {
          line.res = importStatement(rows, {
            kind: kind, month: month, dry: !!opt.dry,
            fund: opt.fund !== false, report: opt.report !== false, acceptOpen: !!opt.acceptOpen
          });
          out.totals.added = round2(out.totals.added + (line.res.created.added || 0));
          out.totals.cleared = round2(out.totals.cleared + (line.res.created.cleared || 0));
          out.totals.report += line.res.created.report || 0;
          out.totals.stmtDup += line.res.dup || 0;
          if (!line.res.ok) out.ok = false;
        }
      } catch (e) {
        out.ok = false;
        line.note = '出错：' + (e && e.message || e);
      }
      out.sheets.push(line);
    });
    if (!opt.dry) {
      rebuildRecvPaySeries();
      save();
      logAudit('模板包导入', '导 ' + out.sheets.filter(function (x) { return x.kind; }).length + ' 张表，本月 ' + month);
    }
    return out;
  }
  // ---- v60：收支流水（实收实付）批量导入 ----
  var CASH_HEAD = ['日期', '收/支', '金额', '对方单位', '业务分类', '账户', '冲减往来', '摘要'];
  var CASH_FIELDS = [
    ['date', ['日期', '业务日期', '发生日期', 'date']],
    ['dir', ['收/支', '收支', '方向', '类型', 'dir']],
    ['amount', ['金额', '发生额', 'amount']],
    ['party', ['对方单位', '对方', '往来单位', '客户', '供应商', 'party']],
    ['dim', ['业务分类', '分类', '项目', '维度', 'dim']],
    ['account', ['账户', '银行账户', '收付账户', 'account']],
    ['settle', ['冲减往来', '冲往来', '关联往来', 'settle']],
    ['note', ['摘要', '备注', '说明', 'note']]
  ];
  function cashDirOf(v) {
    var t = String(v == null ? '' : v).trim();
    if (/^收|收入|进|流入|回款|收款/.test(t)) return 'in';
    if (/^支|支出|出|流出|付|付款|费用/.test(t)) return 'out';
    return '';
  }
  function cashRowsFromAoa(aoa) {
    var rows = [], start = 0, idx = null;
    for (var r0 = 0; r0 < Math.min(3, (aoa || []).length); r0++) {
      var probe = {};
      (aoa[r0] || []).forEach(function (h, i) { probe[String(h == null ? '' : h).trim()] = i; });
      var hit = 0;
      CASH_FIELDS.forEach(function (f) { f[1].forEach(function (m) { if (probe[m] != null) hit++; }); });
      if (hit >= 2) { idx = probe; start = r0 + 1; break; }
    }
    if (!idx) { idx = {}; CASH_FIELDS.forEach(function (f, i) { idx[f[1][0]] = i; }); }
    function pick(cells, names) {
      for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) { var v = cells[idx[names[i]]]; if (v != null) return v; }
      for (var q = 0; q < names.length; q++) {
        for (var h in idx) if (String(h).indexOf(names[q]) === 0) { var v2 = cells[idx[h]]; if (v2 != null) return v2; }
      }
      return '';
    }
    for (var r = start; r < (aoa || []).length; r++) {
      var cells = (aoa[r] || []).map(function (c) { return c == null ? '' : String(c).trim(); });
      if (!cells.join('')) continue;
      var o = {};
      CASH_FIELDS.forEach(function (f) { o[f[0]] = pick(cells, f[1]); });
      rows.push(o);
    }
    return rows;
  }
  /* 实收实付入账：一行 = 一笔钱进出
     收入 → 收入单（带 actualIn，自动生成资金流入）+ 可选冲应收
     支出 → 支出单（带 actualOut，自动生成资金流出）+ 可选冲应付
     去重按「日期 + 收/支 + 金额 + 对方 + 摘要」，同一张表导两遍不会重复入账。 */
  function importCashFlow(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: true, rows: [], errors: [], dup: 0, dry: !!opt.dry,
      created: { income: 0, expense: 0, fund: 0, settle: 0, amountIn: 0, amountOut: 0 } };
    var seen = {};
    // v69：还要跟「资金流水」比。对账单导入写的流水（src === 'statement'）备注跟银行流水不一样，
    // 只按 cashSig（带备注）比是查不出来的 —— 实测同一笔 3 万回款会变成收入 13 万、资金 6 万。
    var fundSeen = {};
    if (opt.dedupe !== false) {
      ['income', 'expense'].forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          seen[cashSig(String(r.date || '').slice(0, 10), k === 'income' ? 'in' : 'out', r.amount, r.party, r.note)] = 1;
        });
      });
      (db.records.fund || []).forEach(function (r) {
        if (!live(r)) return;
        var fd = String(r.date || '').slice(0, 10);
        var fdir = flowDirOf(r);
        var famt = round2(Math.abs(+r.amount || 0));
        var fp = String(partyOf(r) || '').trim();
        if (!fd || !fdir || !(famt > 0)) return;
        fundSeen[[fd, fdir, famt, fp].join('|')] = r;
      });
    }
    var made = [];
    (rows || []).forEach(function (raw, i) {
      var line = i + 1;
      var dir = cashDirOf(raw.dir);
      var date = normDate(raw.date);
      var amt = parseAmt(raw.amount);
      var partyRaw2 = String(raw.party == null ? '' : raw.party).trim();
      var party = aliasOf(partyRaw2) || partyRaw2;
      var note = String(raw.note == null ? '' : raw.note).trim();
      var dim = String(raw.dim == null ? '' : raw.dim).trim();
      var account = String(raw.account == null ? '' : raw.account).trim() || '基本户';
      var settle = String(raw.settle == null ? '' : raw.settle).trim();
      var row = { line: line, date: date, dir: dir, amount: amt, party: party, dim: dim,
        account: account, settle: settle, note: note, status: 'ok', msg: '', ids: [] };
      if (!dir) { row.status = 'bad'; row.msg = '「收/支」认不出（写 收 / 支，或 收入 / 支出）'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!date) { row.status = 'bad'; row.msg = '日期缺失或格式不对'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!(amt > 0)) { row.status = 'bad'; row.msg = '金额为空或不是正数'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      var sig = cashSig(date, dir, amt, party, note);
      if (opt.dedupe !== false && seen[sig]) {
        row.status = 'dup'; row.msg = '这笔记过了，跳过'; res.dup++; res.rows.push(row); return;
      }
      var fkey = [date, dir, round2(amt), String(party || '').trim()].join('|');
      if (opt.dedupe !== false && fundSeen[fkey]) {
        var fHit = fundSeen[fkey];
        row.status = 'dup';
        row.msg = (fHit.src === 'statement' || fHit.source === 'statement')
          ? '对账单导入时已经记过这笔' + (dir === 'in' ? '回款' : '付款') + '，跳过'
          : '这笔钱在资金流水里已经有了，跳过';
        res.dup++; res.rows.push(row); return;
      }
      seen[sig] = 1;
      var isIn = dir === 'in';
      var title = note || ((isIn ? '收到' : '支付') + (party ? ' · ' + party : '') + ' ' + amt);
      row.msg = (isIn ? '记收入' : '记支出') + ' ' + amt + '，资金' + (isIn ? '流入' : '流出') + (settle ? '，并冲减「' + settle + '」往来' : '');
      // 预览也要汇总：否则界面上收入/支出全是 0，等于没预览
      if (opt.dry) {
        if (isIn) { res.created.income++; res.created.amountIn = round2(res.created.amountIn + amt); }
        else { res.created.expense++; res.created.amountOut = round2(res.created.amountOut + amt); }
        res.created.fund++;
        if (settle) res.created.settle++;
        res.rows.push(row);
        return;
      }
      {
        var rec = addRecord(isIn ? 'income' : 'expense', {
          date: date, title: title, party: party,
          dim: dim || undefined,
          applicant: isIn ? undefined : (party || '现金'),
          amount: amt,
          actualIn: isIn ? amt : undefined,
          actualOut: isIn ? undefined : amt,
          account: account,
          note: note,
          src: 'cashImport', status: '已完成'
        }, { silent: true, noUndo: true, batch: true });
        if (rec) {
          made.push({ mod: isIn ? 'income' : 'expense', rec: JSON.parse(JSON.stringify(rec)) });
          row.ids.push(rec.id);
          if (isIn) { res.created.income++; res.created.amountIn = round2(res.created.amountIn + amt); }
          else { res.created.expense++; res.created.amountOut = round2(res.created.amountOut + amt); }
        } else { row.status = 'bad'; row.msg = '记账失败（可能该月已关账）'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
        if (settle) {
          if (isIn) {
            var col = addRecord('collect', {
              date: date, title: title + '（冲应收）', party: settle, dim: '回款',
              amount: amt, recovered: amt, round: '实收', src: 'cashImport', note: note
            }, { silent: true, noUndo: true, batch: true });
            if (col) { made.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(col)) }); row.ids.push(col.id); res.created.settle++; }
          } else {
            var pay = addRecord('payable', {
              date: date, title: title + '（冲应付）', supplier: settle, party: settle, dim: '采购货款',
              amount: amt, paid: amt, openAmt: 0, src: 'cashImport', note: note
            }, { silent: true, noUndo: true, batch: true });
            if (pay) { made.push({ mod: 'payable', rec: JSON.parse(JSON.stringify(pay)) }); row.ids.push(pay.id); res.created.settle++; }
          }
        }
      }
      res.rows.push(row);
    });
    res.created.fund = (db.records.fund || []).filter(function (f) { return f.src === 'cashImport' || (f.source && f.sourceId && made.some(function (m) { return m.rec.id === f.sourceId; })); }).length;
    if (!opt.dry) {
      if (made.length) {
        pushUndo({ type: 'batchCreate', recs: made, label: '导入收支流水 ' + made.length + ' 条' });
        // v78：收入/支出/收款单都走 batch，逐条重算被跳过 —— 这里一次补齐回款/余额/资金/月份/落盘。
        afterBatch();
        logAudit('import', 'cashFlow', null, { count: made.length,
          note: '收支流水导入：收入 ' + res.created.income + ' 笔 ' + res.created.amountIn + '，支出 ' + res.created.expense + ' 笔 ' + res.created.amountOut + '，冲往来 ' + res.created.settle + ' 笔' });
      }
    }
    return res;
  }
  function cashSig(date, dir, amount, party, note) {
    return [String(date || '').slice(0, 10), dir, round2(+amount || 0), String(party || '').trim(), String(note || '').trim()].join('|');
  }
  function batchDocImport(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: 0, dup: 0, skip: 0, fund: 0, byType: {}, errors: [], ids: [] };
    ['收款', '付款', '报销', '收入', '支出'].forEach(function (t) { res.byType[t] = 0; });
    var seen = {};
    if (opt.dedupe !== false) {
      Object.keys(db.records).forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          seen[docSig(String(r.date || '').slice(0, 10), r.title, r.party || r.supplier || r.customer || r.applicant, r.amount)] = 1;
        });
      });
    }
    var made = [];
    (rows || []).forEach(function (raw, i) {
      var type = String(raw.type == null ? '' : raw.type).trim();
      var k = DOC_TYPES[type];
      var line = i + 1;
      if (!k) {
        res.skip++;
        res.errors.push({ line: line, msg: '类型「' + (type || '空') + '」不认识，只支持 收款 / 付款 / 报销' });
        return;
      }
      var date = normDate(raw.date);
      var title = String(raw.title == null ? '' : raw.title).trim();
      var amount = parseAmt(raw.amount);
      if (!date) { res.skip++; res.errors.push({ line: line, msg: '日期缺失或格式不对' }); return; }
      if (!title) { res.skip++; res.errors.push({ line: line, msg: '业务事项为空' }); return; }
      if (!amount) { res.skip++; res.errors.push({ line: line, msg: '金额为空或为 0' }); return; }
      var partyRaw2 = String(raw.party == null ? '' : raw.party).trim();
      var party = aliasOf(partyRaw2) || partyRaw2;
      var cfRaw = String(raw.cashFlow == null ? '' : raw.cashFlow).trim();
      var cashFlow = /投资/.test(cfRaw) ? '投资' : (/筹资|融资|借款/.test(cfRaw) ? '筹资' : (/经营/.test(cfRaw) ? '经营' : ''));
      if (opt.dedupe !== false) {
        var sg = docSig(date, title, party, amount);
        if (seen[sg]) { res.dup++; return; }
        seen[sg] = 1;
      }
      var rec = {
        date: date, title: title, party: party,
        dim: String(raw.dim == null ? '' : raw.dim).trim(),
        amount: amount,
        status: String(raw.status == null ? '' : raw.status).trim() || '已完成'
      };
      if (k === 'collect') {
        rec.recovered = amount;
        rec.round = String(raw.round == null ? '' : raw.round).trim() || '第1轮';
      } else if (k === 'payable') {
        rec.supplier = party;
        rec.paid = amount;
        rec.openAmt = 0;
      } else if (k === 'expense') {
        rec.applicant = party;
        if (String(raw.dim || '').trim()) rec.budgetItem = String(raw.dim).trim();
      } else if (k === 'fund') {
        rec.direction = '流出';
        rec.account = String(raw.account == null ? '' : raw.account).trim() || '基本户';
      }
      if (opt.dry) {
        // 预览：只校验、只统计，一条都不写
        made.push({ mod: k, rec: Object.assign({ id: 'dry-' + line }, rec) });
        res.ok++;
        res.byType[type] = (res.byType[type] || 0) + 1;
        if (opt.fund && (k === 'collect' || k === 'payable' || k === 'expense')) res.fund++;
        return;
      }
      var saved = addRecord(k, rec, { silent: true, noUndo: true });
      if (!saved) {
        res.skip++;
        res.errors.push({ line: line, msg: date.slice(0, 7) + ' 已关账，不能补录（可在「月结与期初」里开账后再导）' });
        return;
      }
      made.push({ mod: k, rec: JSON.parse(JSON.stringify(saved)) });
      res.ok++;
      res.byType[type] = (res.byType[type] || 0) + 1;
      if (opt.fund && (k === 'collect' || k === 'payable' || k === 'expense')) {
        // 不写 source：这条流水是「按单据手工登记」的，不是自动生成，
        // 写 source 会让勾稽第 22 项把它当成「指向已删除单据的孤儿流水」。
        // 用 sourceId 留追溯线索，同时把它塞进 made，撤销批量导入时一起退掉。
        var fundRec = {
          date: date, title: title, party: party,
          dim: k === 'collect' ? '流入' : '流出', amount: amount,
          status: '已完成', account: String(raw.account == null ? '' : raw.account).trim() || '基本户',
          sourceId: saved.id
        };
        if (cashFlow) fundRec.cashFlow = cashFlow;
        var savedFund = addRecord('fund', fundRec, { silent: true, noUndo: true });
        if (savedFund) { made.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(savedFund)) }); res.fund++; }
      }
    });
    res.preview = made.map(function (x) {
      return { mod: x.mod, name: MODNAME_OF(x.mod), date: x.rec.date, title: x.rec.title, party: x.rec.party, amount: x.rec.amount };
    });
    if (opt.dry) return res;
    if (made.length) {
      pushUndo({ type: 'batchCreate', recs: made, label: '批量导入 ' + made.length + ' 条' });
      logAudit('import', null, null, { count: made.length, note: '批量导入 ' + made.length + ' 条（收款 ' + res.byType['收款'] + ' / 付款 ' + res.byType['付款'] + ' / 报销 ' + res.byType['报销'] + '）' });
      rebuildRecvPaySeries();
      if (res.fund) rebaseCashSeries();
      res.ids = made.map(function (x) { return x.rec.id; });
      save(true);
    }
    return res;
  }

  /* v79：按「指定单据」冲销 —— 不是 FIFO，而是你点哪张就冲哪张。
     这是「A 付的其实是 B 的货款」「一笔款分冲三张单」的唯一正确做法：
     钱与单的对应关系由人来指，不由日期猜。targets = [{id, amt?}]，
     amt 省略就按该单剩余未结额冲满。 */
  /* ---------- v90：代收代付 ----------
     钱不是单据上那个往来单位打的（A 付 B 的货款）。这里不新增单据类型，
     只在被冲的那张单上留一行「谁打的、替谁打的」：单据归属不变（仍挂 B），
     所以两个维度都查得到 —— 按业务方 B 看单据，按结算方 A 看明细。 */
  function noteAgent(r, amt, settleParty, byId, isRecv, mk) {
    var sp = String(settleParty || '').trim();
    if (!r || !sp) return false;
    var biz = String((isRecv ? r.party : (r.supplier || r.party)) || '').trim();
    if (!biz) return false;
    if (normParty(biz) === normParty(sp)) return false;
    r.agentAmt = round2((+r.agentAmt || 0) + (+amt || 0));
    r.agentLog = (r.agentLog || []).concat([{
      party: sp, biz: biz, amt: round2(+amt || 0),
      date: String(mk || '').slice(0, 7), by: byId || null, dir: isRecv ? 'in' : 'out'
    }]);
    return true;
  }
  /* 代收代付明细：按发生月份 + 结算方/业务方模糊筛选 */
  function agentDetails(month, filter) {
    filter = filter || {};
    var mk = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : '';
    var sp = normParty(String(filter.settleParty || '').trim());
    var bp = normParty(String(filter.bizParty || '').trim());
    var rows = [], total = 0;
    ['receivable', 'payable'].forEach(function (k) {
      var isRecv = k === 'receivable';
      (db.records[k] || []).forEach(function (r) {
        if (String(r.status || '') === '已作废') return;
        var bizRaw = String((isRecv ? r.party : (r.supplier || r.party)) || '').trim();
        var bizN = normParty(bizRaw);
        (r.agentLog || []).forEach(function (a) {
          var m2 = String(a.date || '').slice(0, 7);
          if (mk && m2 && m2 !== mk) return;
          var spRaw = String(a.party || '').trim();
          if (sp && normParty(spRaw).indexOf(sp) < 0) return;
          if (bp && bizN.indexOf(bp) < 0) return;
          var amt = round2(+a.amt || 0);
          rows.push({
            month: m2 || mk, date: String(a.date || ''), kind: isRecv ? '应收' : '应付',
            dir: isRecv ? 'in' : 'out', dirText: isRecv ? '代收' : '代付', docTitle: String(r.title || ''),
            docDate: String(r.date || '').slice(0, 10),
            bizParty: bizRaw || '—', settleParty: spRaw || '—', amount: amt
          });
          total = round2(total + amt);
        });
      });
    });
    rows.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || (b.amount - a.amount); });
    var bySettle = {};
    rows.forEach(function (x) { bySettle[x.settleParty] = round2((bySettle[x.settleParty] || 0) + x.amount); });
    return {
      month: mk, rows: rows, count: rows.length, total: total,
      settleParties: Object.keys(bySettle).map(function (k) { return { party: k, amount: bySettle[k] }; })
        .sort(function (a, b) { return b.amount - a.amount; })
    };
  }
  function settleTargets(kind, amount, targets, month, opts) {
    var dryRun = opts && opts.dryRun;
    var isRecv = kind !== 'payable';
    var pool = (db.records[kind] || []).filter(function (r) {
      return live(r) && (+r.openAmt || 0) > 0.005;
    });
    var idx = {};
    pool.forEach(function (r) { idx[r.id] = r; });
    var left = Math.max(0, round2(+amount || 0));
    var applied = [], missed = [];
    (targets || []).forEach(function (t) {
      var r = idx[t && t.id];
      if (!r) { missed.push({ id: t && t.id, why: '找不到这张单或已结清' }); return; }
      if (left <= 0.005) { missed.push({ id: r.id, why: '这笔钱已经分完了' }); return; }
      var open = round2(+r.openAmt || 0);
      var want = (t.amt != null && +t.amt > 0) ? round2(+t.amt) : open;
      var take = round2(Math.min(open, Math.min(want, left)));
      if (take <= 0) { missed.push({ id: r.id, why: '没有可冲余额' }); return; }
      applied.push({ id: r.id, amt: take, date: r.date, title: r.title, party: isRecv ? r.party : (r.supplier || r.party) });
      left = round2(left - take);
      if (!dryRun) {
        r.openAmt = round2(open - take);
        if (isRecv) { /* 应收 */ } else { r.paid = round2((+r.paid || 0) + take); }
        if (r.openAmt <= 0.005) { r.openAmt = 0; if (r.status !== '已作废') r.status = '已完成'; }
        r.settledBy = r.settledBy || [];
        r.settledBy.push(isRecv
          ? { collect: currentCollectId || null, at: month || String(r.date || '').slice(0, 7), amt: take }
          : { pay: currentPayId || null, at: month || String(r.date || '').slice(0, 7), amt: take });
        /* v90：这笔钱如果是从别的往来单位打过来的，记成代收/代付 */
        noteAgent(r, take, opts && opts.party, isRecv ? currentCollectId : currentPayId, isRecv, month);
      }
    });
    /* 钱没分完：默认把余款按 FIFO 接着冲（同户），冲完还有剩就是预收/预付。
       opts.tail === false 时余款一律不进 FIFO，留在预收里等人指。 */
    /* 全部指错时不能退回 FIFO 把钱随手冲掉 —— 那是把人的错误指令变成账上的错冲。
       宁可留下预收款，让人回去改。 */
    var allMissed = !!(targets && targets.length) && applied.length === 0 && missed.length > 0;
    if (left > 0.005 && opts && opts.tail !== false && !allMissed) {
      var party = opts.party;
      var tail = isRecv ? settleInMonth(left, month || '', party, dryRun, !!opts.cross)
                        : payInMonth(left, month || '', party, dryRun, !!opts.cross);
      applied = applied.concat(tail.applied || []);
      left = tail.leftover;
    }
    if (!dryRun && !(opts && opts.noRebuild)) rebuildRecvPaySeries();
    return { applied: applied, total: round2((+amount || 0) - left), leftover: round2(left), missed: missed };
  }

  /* v79：应收应付互抵（A 欠我 10 万，我也欠 A 8 万 → 两边同时对冲 8 万，不动一分钱）。
     这是「相互之间的对冲」：实际收付里常见，但账上如果只做一边，
     就会出现「我付了钱、应收还挂着」的假象。两边同时减才是真相。 */
  function contraSettle(party, amount, month, opts) {
    opts = opts || {};
    var dryRun = !!opts.dryRun;
    var mk = String(month || '').slice(0, 7);
    var rcPool = openReceivablePool(party, false).filter(function (r) { return !mk || String(r.date || '').slice(0, 7) <= mk; });
    var pyPool = openPayablePool(party, false).filter(function (r) { return !mk || String(r.date || '').slice(0, 7) <= mk; });
    var rcTotal = 0, pyTotal = 0;
    rcPool.forEach(function (r) { rcTotal = r2(rcTotal + (+r.openAmt || 0)); });
    pyPool.forEach(function (r) { pyTotal = r2(pyTotal + (+r.openAmt || 0)); });
    var cap = r2(Math.min(rcTotal, pyTotal, +amount || 0));
    if (!(cap > 0.005)) {
      return { ok: false, why: rcTotal <= 0.005 ? '这家没有未收应收' : (pyTotal <= 0.005 ? '这家没有未付应付' : '可抵金额为 0'),
        rcTotal: rcTotal, pyTotal: pyTotal, amount: 0, appliedRc: [], appliedPy: [] };
    }
    var left = cap, appliedRc = [], appliedPy = [];
    var i = 0, j = 0;
    while (left > 0.005 && i < rcPool.length && j < pyPool.length) {
      var rr = rcPool[i], pp = pyPool[j];
      var ro = +rr.openAmt || 0, po = +pp.openAmt || 0;
      var take = round2(Math.min(ro, po, left));
      if (take <= 0.005) { if (ro <= 0.005) i++; else j++; continue; }
      appliedRc.push({ id: rr.id, amt: take, date: rr.date, title: rr.title, party: rr.party });
      appliedPy.push({ id: pp.id, amt: take, date: pp.date, title: pp.title, party: pp.supplier || pp.party });
      left = round2(left - take);
      if (!dryRun) {
        var contraId = 'contra-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        rr.openAmt = round2(ro - take);
        if (rr.openAmt <= 0.005) { rr.openAmt = 0; if (rr.status !== '已作废') rr.status = '已完成'; }
        rr.settledBy = rr.settledBy || [];
        rr.settledBy.push({ contra: contraId, at: mk || String(rr.date || '').slice(0, 7), amt: take });
        pp.openAmt = round2(po - take);
        if (pp.openAmt <= 0.005) { pp.openAmt = 0; if (pp.status !== '已作废') pp.status = '已完成'; }
        pp.settledBy = pp.settledBy || [];
        pp.settledBy.push({ contra: contraId, at: mk || String(pp.date || '').slice(0, 7), amt: take });
      }
      if ((+rr.openAmt || 0) <= 0.005) i++;
      if ((+pp.openAmt || 0) <= 0.005) j++;
    }
    if (!dryRun) {
      /* 互抵是两边同时动的账，撤销时必须一起回退，所以快照按键存两边 */
      pushUndo({
        type: 'contra', label: '互抵 ' + money(round2(cap - left), 0) + '（' + party + '）',
        rc: appliedRc.map(function (x) { return { id: x.id, amt: x.amt }; }),
        py: appliedPy.map(function (x) { return { id: x.id, amt: x.amt }; })
      });
      rebuildRecvPaySeries();
      if (opts.log !== false) {
        logAudit('contra', 'receivable', party, { note: '应收应付互抵 ' + money(cap, 0) + '（' + party + '）' });
      }
      if (opts.save !== false) save(true);
    }
    return { ok: true, amount: round2(cap - left), rcTotal: rcTotal, pyTotal: pyTotal,
      appliedRc: appliedRc, appliedPy: appliedPy, leftover: round2(left) };
  }

  /* v79：能互抵的往来户清单 —— 两边都有未结的才列出来，免得人去翻。 */
  function contraCandidates(month) {
    var mk = String(month || '').slice(0, 7);
    var rc = {}, py = {};
    (db.records.receivable || []).forEach(function (r) {
      var o = +r.openAmt || 0;
      if (o <= 0.005 || r.status === '已作废') return;
      if (mk && String(r.date || '').slice(0, 7) > mk) return;
      var k = String(r.party || '').trim(); if (!k) return;
      rc[k] = round2((rc[k] || 0) + o);
    });
    (db.records.payable || []).forEach(function (r) {
      var o = +r.openAmt || 0;
      if (o <= 0.005 || r.status === '已作废') return;
      if (mk && String(r.date || '').slice(0, 7) > mk) return;
      var k = String(r.supplier || r.party || '').trim(); if (!k) return;
      py[k] = round2((py[k] || 0) + o);
    });
    var out = [];
    Object.keys(rc).forEach(function (k) {
      if (!(py[k] > 0.005)) return;
      out.push({ party: k, rc: rc[k], py: py[k], cap: round2(Math.min(rc[k], py[k])), gap: round2(rc[k] - py[k]) });
    });
    out.sort(function (a, b) { return b.cap - a.cap; });
    return out;
  }

  /* v91：跨户对冲（客商相抵）—— C 欠我 3,000，我欠 Z 2,000，两家说好抵掉。
     和 v79 的「同户互抵」不是一回事：那个要求往来单位同名（既是客户又是供应商），
     这个允许「我欠 Z 的」和「C 欠我的」直接对抵 —— 小公司实际经常这么干，而且往往是两个不相干的户。
     硬约束（都是为了"抵完还能对回账"）：
       ① 抵的金额 ≤ min(两张单各自的未结额)，超了直接报「最多只能抵 ¥Z」；
       ② 只写一条 netting 记录 + 两边单据各减未结额：不写资金流水、不动账户余额、不进现金流量表；
       ③ 两边各推一条 settledBy（键 netting），勾稽第 15 项认得它，全库合计才不会差；
       ④ 撤销必须两边一起回退，所以快照把两边 id 一起存，并逐条留痕（台账能逐行撤）。 */
  function findById(kind, id) {
    var a = db.records[kind] || [];
    for (var i = 0; i < a.length; i++) if (String(a[i].id) === String(id)) return a[i];
    return null;
  }
  /* 能拿来对冲的单：未结 > 0、没作废、月份不晚于当前月 */
  function nettingPool(kind, month) {
    var mk = String(month || '').slice(0, 7);
    return (db.records[kind] || []).filter(function (r) {
      if (!live(r)) return false;
      if ((+r.openAmt || 0) <= 0.005) return false;
      if (mk && String(r.date || '').slice(0, 7) > mk) return false;
      return true;
    }).map(function (r) {
      return {
        id: r.id, date: String(r.date || '').slice(0, 10), title: String(r.title || ''),
        party: partyOf(r), open: round2(+r.openAmt || 0)
      };
    }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || (b.open - a.open); });
  }
  /* 预演：不动账，先把「最多能抵多少、抵完各剩多少」算出来给人看 */
  function nettingPreview(recvId, payId) {
    var rc = findById('receivable', recvId), py = payId ? findById('payable', payId) : null;
    if (!rc) return { ok: false, why: '先选一张应收单', maxAmt: 0 };
    if (!py) return { ok: false, why: '再选一张应付单', maxAmt: 0 };
    if (!live(rc) || !live(py)) return { ok: false, why: '作废的单不能对冲', maxAmt: 0 };
    var ro = round2(+rc.openAmt || 0), po = round2(+py.openAmt || 0);
    if (ro <= 0.005 || po <= 0.005) {
      return { ok: false, why: (ro <= 0.005 ? '这张应收已经收完了' : '这张应付已经付完了'), maxAmt: 0 };
    }
    var maxAmt = round2(Math.min(ro, po));
    var same = normParty(partyOf(rc)) === normParty(partyOf(py));
    return {
      ok: true, maxAmt: maxAmt, sameParty: same,
      recv: { id: rc.id, party: partyOf(rc), title: String(rc.title || ''), date: String(rc.date || '').slice(0, 10), open: ro },
      pay: { id: py.id, party: partyOf(py), title: String(py.title || ''), date: String(py.date || '').slice(0, 10), open: po },
      recvAfter: round2(ro - maxAmt), payAfter: round2(po - maxAmt),
      warn: same ? '' : '两家不是同一个往来单位（' + partyOf(rc) + ' / ' + partyOf(py) + '），'
        + '对抵等于替其中一家认了账。对账单上请写清「与谁对冲」，别只写"抵账"。'
    };
  }
  /* 真抵：一笔只动两张单的未结额，钱一分没动 */
  function netting(recvId, payId, amount, date, note) {
    var amt = round2(+amount || 0);
    if (!(amt > 0.005)) return { ok: false, why: '金额要大于 0' };
    /* 连点防抖：必须在预演之前判 —— 一笔抵完单据就变 0，预演会先报"已经付完了"，
       人看到的是"已付完"而不是"别连点"，就不知道该刷新还是该住手。
       只拦「同一对单据 + 同一个金额 + 3 秒内」：连点产生的重复本来就是同金额，
       故意分两次抵不同金额是正常业务，不能被误伤。 */
    var now = Date.now();
    var dup = (db.nettings || []).filter(function (n) {
      if (n.voidAt) return false;
      if (String(n.recvId) !== String(recvId) || String(n.payId) !== String(payId)) return false;
      if (Math.abs((+n.amount || 0) - amt) > 0.005) return false;
      var t = Date.parse(n.createdAt || '');
      return isFinite(t) && now - t < 3000;
    })[0];
    if (dup) return { ok: false, why: '刚提交过同样金额的一笔，别连点（3 秒内同一对单据同金额只认一次）' };
    var pv = nettingPreview(recvId, payId);
    if (!pv.ok) return { ok: false, why: pv.why };
    if (amt > pv.maxAmt + 0.005) return { ok: false, why: '最多只能抵 ' + money(pv.maxAmt, 0) + '（两边未结里小的那个）' };
    var key = 'n|' + recvId + '|' + payId;
    var rc = findById('receivable', recvId), py = findById('payable', payId);
    var id = 'nt-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    var mk = String(date || '').slice(0, 7) || String(rc.date || '').slice(0, 7);
    rc.openAmt = round2((+rc.openAmt || 0) - amt);
    if (rc.openAmt <= 0.005) { rc.openAmt = 0; if (rc.status !== '已作废') rc.status = '已完成'; }
    rc.settledBy = (rc.settledBy || []).concat([{ netting: id, at: mk, amt: amt }]);
    py.openAmt = round2((+py.openAmt || 0) - amt);
    if (py.openAmt <= 0.005) { py.openAmt = 0; if (py.status !== '已作废') py.status = '已完成'; }
    py.settledBy = (py.settledBy || []).concat([{ netting: id, at: mk, amt: amt }]);
    if (!db.nettings) db.nettings = [];
    db.nettings.push({
      id: id, recvId: rc.id, payId: py.id, amount: amt, date: String(date || rc.date || ''),
      month: mk, note: String(note || '').trim(),
      partyR: partyOf(rc), partyP: partyOf(py),
      sameParty: pv.sameParty, createdAt: new Date().toISOString(), voidAt: null
    });
    pushUndo({ type: 'netting', label: '对冲 ' + money(amt, 0) + '（' + partyOf(rc) + ' ↔ ' + partyOf(py) + '）', id: id });
    rebuildRecvPaySeries();
    logAudit('netting', 'receivable', partyOf(rc), { note: '与 ' + partyOf(py) + ' 对冲 ' + money(amt, 0) });
    save(true);
    return { ok: true, id: id, amount: amt, recvAfter: round2(+rc.openAmt || 0), payAfter: round2(+py.openAmt || 0) };
  }
  /* 撤销一笔对冲：两边一起回退。台账逐行撤，也走这里。 */
  function unNetting(id) {
    var list = db.nettings || [], nt = null;
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) nt = list[i];
    if (!nt) return { ok: false, why: '没找到这笔对冲' };
    if (nt.voidAt) return { ok: false, why: '这笔已经撤过了' };
    var rc = findById('receivable', nt.recvId), py = findById('payable', nt.payId);
    [rc, py].forEach(function (r) {
      if (!r) return;
      r.openAmt = round2((+r.openAmt || 0) + (+nt.amount || 0));
      if (String(r.status) === '已完成' && r.openAmt > 0.005) r.status = '处理中';
      r.settledBy = (r.settledBy || []).filter(function (z) { return String(z.netting || '') !== String(id); });
    });
    nt.voidAt = new Date().toISOString();
    rebuildRecvPaySeries();
    logAudit('unnetting', 'receivable', nt.partyR || '', { note: '撤销对冲 ' + money(nt.amount, 0) + '（' + (nt.partyR || '') + ' ↔ ' + (nt.partyP || '') + '）' });
    save(true);
    return { ok: true, amount: round2(+nt.amount || 0) };
  }
  /* 对冲台账：默认只看当月，month 传 '' 看全部 */
  function nettingLog(month) {
    var mk = String(month || '').slice(0, 7);
    return (db.nettings || []).filter(function (n) {
      if (mk && String(n.month || '') !== mk) return false;
      return true;
    }).map(function (n) {
      return {
        id: n.id, month: String(n.month || ''), date: String(n.date || '').slice(0, 10),
        amount: round2(+n.amount || 0), note: String(n.note || ''),
        partyR: n.partyR || '—', partyP: n.partyP || '—',
        sameParty: !!n.sameParty, voided: !!n.voidAt, recvId: n.recvId, payId: n.payId
      };
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }

  /* v80：智能认款 —— 给一批「钱」，让它自己猜该冲哪几张单。
     小公司实际收付常常对不上单据：A 客户替 B 付、一笔钱付掉三张单、
     抹零几十块、含税不含税来回换。让人逐笔去翻单子太慢，这里先算出一份
     「最可能冲哪几张」的建议，人确认（或整批采纳）后再落账。
     打分规则（分数越高越可信）：
       100 同户、金额与某一张单的未结额一分不差
        92 同户、金额等于两三张单的未结额之和
        85 同户、差额在抹零容差内（差额口径里配的上限）
        60 同户、金额对不上但只有这一家在挂账（按日期最早的先冲）
        40 不同户但金额一分不差（A 付的其实是 B 的货款）
     只提建议，不动账。 */
  function smartMatch(rows, month, opts) {
    opts = opts || {};
    var mk = String(month || '').slice(0, 7);
    var ds = diffSettings();
    var tolFlat = Math.max(0.005, +ds.tol || 0.005);
    var poolOf = function (dir) {
      var kind = dir === 'out' ? 'payable' : 'receivable';
      return (db.records[kind] || []).filter(function (r) {
        if (!live(r)) return false;
        if ((+r.openAmt || 0) <= 0.005) return false;
        if (mk && String(r.date || '').slice(0, 7) > mk) return false;
        return true;
      }).map(function (r) {
        return {
          id: r.id, date: String(r.date || ''), open: round2(+r.openAmt || 0),
          title: r.title, party: String((dir === 'out' ? (r.supplier || r.party) : r.party) || '').trim()
        };
      }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    };
    var out = [];
    (rows || []).forEach(function (raw, i) {
      var dir = raw.dir === 'out' ? 'out' : 'in';
      var party = String(raw.party || '').trim();
      var amt = round2(Math.abs(+raw.amount || 0));
      var pool = poolOf(dir);
      var same = party ? pool.filter(function (r) { return r.party === party; }) : [];
      var cand = { conf: 0, ids: [], amt: 0, why: '没有能对上的单据', list: [] };
      var pick = function (conf, hit, why) {
        if (conf <= cand.conf) return;
        cand.conf = conf;
        cand.ids = hit.map(function (x) { return x.id; });
        cand.amt = round2(hit.reduce(function (s, x) { return s + x.open; }, 0));
        cand.why = why;
        cand.list = hit;
      };
      if (amt > 0.005) {
        /* 100：同户、一分不差（同额的取日期最早那张，其余进备选） */
        var exact = same.filter(function (r) { return Math.abs(r.open - amt) <= tolFlat; });
        if (exact.length) pick(100, [exact[0]], '同户金额一分不差');
        /* 92：同户、两三张合计正好是这个数 */
        if (!cand.conf) {
          var n = same.length;
          for (var a = 0; a < n && !cand.conf; a++) {
            for (var b = a + 1; b < n; b++) {
              if (Math.abs(same[a].open + same[b].open - amt) <= tolFlat) { pick(92, [same[a], same[b]], '两张单合计正好'); break; }
              for (var c2 = b + 1; c2 < n; c2++) {
                if (Math.abs(same[a].open + same[b].open + same[c2].open - amt) <= tolFlat) { pick(92, [same[a], same[b], same[c2]], '三张单合计正好'); break; }
              }
              if (cand.conf) break;
            }
          }
        }
        /* 85：同户、差额在抹零容差内 */
        if (!cand.conf) {
          var capPct = (+ds.capPct || 5) / 100;
          for (var q = 0; q < same.length; q++) {
            var gap = round2(Math.abs(same[q].open - amt));
            if (gap <= tolFlat) continue;
            if (gap <= Math.max(ABS_FLOOR_80, same[q].open * capPct)) { pick(85, [same[q]], '差额 ' + money(gap, 0) + ' 像抹零'); break; }
          }
        }
        /* 60：同户只有一家在挂账，按日期最早先冲 */
        if (!cand.conf && same.length === 1) pick(60, [same[0]], '这家只有一张单挂着');
        /* 40：不同户金额一分不差 —— A 付的其实是 B 的货款 */
        if (!cand.conf) {
          var crossHit = pool.filter(function (r) { return r.party !== party && Math.abs(r.open - amt) <= tolFlat; });
          if (crossHit.length) pick(40, [crossHit[0]], '金额对得上别家的单（' + crossHit[0].party + '）');
        }
      }
      out.push({
        line: i + 1, date: String(raw.date || mk || ''), dir: dir, party: party, amount: amt,
        conf: cand.conf, ids: cand.ids, amt: cand.amt, why: cand.why,
        targets: cand.ids.map(function (id) { return { id: id }; }),
        after: round2(amt - cand.amt)
      });
    });
    return out;
  }
  var ABS_FLOOR_80 = 500;

  /* v79：逐笔收付明细批量入账。
     一行 = 一笔真实的钱进出（可能同时冲多张单、甚至冲别家的单）。
     rows: [{date, dir:'in'|'out', party, amount, targets:[id...], cross, diff, account, note}]
     与 batchDocImport 的区别：这里是「钱」为主，单据是被冲的对象；
     那边是「单据」为主，钱只是附带生成的流水。 */
  function flowBatch(rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: 0, skip: 0, dup: 0, made: 0, settledN: 0, settledAmt: 0, flat: 0,
      errors: [], rows: [], funds: 0 };
    /* v79 性能：去重键集只建一次就成了固定开销 —— 原来每调一次都全表扫两遍，
       500 行批量时有 1000 次全扫（O(N²)）。这里挪到 res 上，行循环里只做查表。 */
    var seen = res.seen = {};
    if (opt.dedupe !== false) {
      ['collect', 'payable'].forEach(function (k) {
        (db.records[k] || []).forEach(function (r) {
          seen[String(r.date || '').slice(0, 10) + '|' + k + '|' + round2(+r.amount || 0) + '|' + String(r.party || r.supplier || '')] = 1;
        });
      });
    }
    var madeRecs = [];
    (rows || []).forEach(function (raw, i) {
      var line = i + 1;
      var dir = raw.dir === 'out' ? 'out' : (raw.dir === 'in' ? 'in' : '');
      var date = normDate(raw.date);
      var amt = parseAmt(raw.amount);
      var party = aliasOf(String(raw.party || '').trim()) || String(raw.party || '').trim();
      var row = { line: line, dir: dir, date: date, amount: amt, party: party, status: 'ok', msg: '', ids: [], settled: 0, flat: 0 };
      if (!dir) { row.status = 'bad'; row.msg = '收/付方向认不出'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!date) { row.status = 'bad'; row.msg = '日期缺失或格式不对'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      if (!(amt > 0)) { row.status = 'bad'; row.msg = '金额为空或不是正数'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      var key = date.slice(0, 10) + '|' + (dir === 'in' ? 'collect' : 'payable') + '|' + round2(amt) + '|' + party;
      if (opt.dedupe !== false && seen[key]) { row.status = 'dup'; row.msg = '这一笔已经记过，跳过'; res.dup++; res.rows.push(row); return; }
      seen[key] = 1;
      if (opt.dry) {
        row.msg = (dir === 'in' ? '收款' : '付款') + ' ' + amt + (raw.targets && raw.targets.length ? '，冲 ' + raw.targets.length + ' 张单' : '，按 FIFO 冲');
        res.ok++; res.rows.push(row); return;
      }
      var kind = dir === 'in' ? 'collect' : 'payable';
      var rec = {
        date: date, title: String(raw.note || '').trim() || ((dir === 'in' ? '收到 ' : '支付 ') + (party || '') + ' ' + amt),
        party: party, dim: dir === 'in' ? '回款' : '采购货款', amount: amt,
        recovered: dir === 'in' ? amt : undefined,
        supplier: dir === 'out' ? party : undefined,
        paid: dir === 'out' ? amt : undefined,
        status: '已完成', src: 'flowBatch'
      };
      if (raw.account) rec.account = String(raw.account).trim();
      /* v89：税点另收 / 另付（粘贴表里整列填）。钱照收照付，
         冲货款只冲净额 —— 那点税是「替国家先收着」，不是货款。 */
      var tex89 = round2(parseAmt(raw.taxExtra));
      if (tex89 > 0.005 && tex89 <= amt) {
        rec.taxExtra = tex89;
        rec.taxExtraNotOffset = '不冲货款（单独记）';
      }
      var tkt89 = String(raw.ticket == null ? '' : raw.ticket).trim();
      if (tkt89) rec.ticket = tkt89;
      /* v80：开票与否。行上写了就听人的；没写就按账户档案推断 ——
         现金账户默认不开票，有票账户默认开票，「大部分有票」的银行账户
         不替人下结论（留空，等对账时再标）。 */
      var nb80 = String(raw.noBill == null ? '' : raw.noBill).trim();
      if (/^(1|yes|true|是|开票|有票)$/i.test(nb80)) rec.noBill = '开票';
      else if (/^(0|no|false|否|不开票|无票)$/i.test(nb80)) rec.noBill = '不开票';
      else {
        var ak80 = accountKindOf(rec.account || '');
        if (ak80 === 'cash') rec.noBill = '不开票';
        else if (ak80 === 'bill') rec.noBill = '开票';
      }
      /* 税率不固定：行上给了税率就按行拆，没给就按往来单位档案，再没有就不拆。
         「含税/不含税」这件事必须在钱的这一层就定，不能等到报表才猜。 */
      var rateIn79 = raw.rate != null ? raw.rate : raw.taxRate;
      var _pr79 = parseRate(rateIn79);
      var rateUse79 = _pr79.kind === 'none' ? (partyTaxRateExplicit(party) || 0) : _pr79.rate;
      if (rateUse79 > 0) {
        var sp79 = splitGross(amt, rateUse79);
        rec.taxRate = Math.round(rateUse79 * 10000) / 100;
        rec.netAmt = sp79.net;
        rec.taxAmt = sp79.tax;
        rec.priceBasis = 'gross';
      } else if (_pr79.kind === 'exempt' || _pr79.kind === 'notax') {
        rec.taxRate = 0;
        rec.taxKind = _pr79.kind;
        rec.netAmt = amt;
        rec.taxAmt = 0;
      }
      var saved = addRecord(kind, rec, { silent: true, noUndo: true, batch: true });
      if (!saved) { row.status = 'bad'; row.msg = date.slice(0, 7) + ' 已关账，不能补录'; res.errors.push({ line: line, msg: row.msg }); res.rows.push(row); return; }
      row.ids.push(saved.id);
      madeRecs.push({ mod: kind, rec: JSON.parse(JSON.stringify(saved)) });
      /* 显式指单：把它自己刚做的 FIFO 冲销先还回去，再按人指的冲 ——
         否则 addRecord 已经按 FIFO 冲过一遍，指单会重复冲。 */
      if (raw.targets && raw.targets.length) {
        if (dir === 'in') { revertSettlement(saved); } else { revertPay(saved.applied || []); }
        currentCollectId = dir === 'in' ? saved.id : null;
        currentPayId = dir === 'out' ? saved.id : null;
        /* v89：能拿去冲单的是净额（税点另收的部分不冲货款） */
        var base89 = settleBaseOf(saved, dir === 'in' ? 'recovered' : 'paid');
        var st = settleTargets(kind === 'collect' ? 'receivable' : 'payable', base89, raw.targets.map(function (t) {
          return typeof t === 'string' ? { id: t } : t;
        }), date.slice(0, 7), { party: party, cross: !!raw.cross, tail: raw.tail !== false, noRebuild: true });
        currentCollectId = null; currentPayId = null;
        saved.applied = st.applied;
        saved.settled = st.total;
        if (st.leftover > 0.005) saved.leftover = st.leftover;
        /* 指单时余款在 st 里；不指单时在 saved 里 —— 两处都得算进合计，
           否则「余款留作预收」的提示永远是 0。 */
        row.settled = st.total;
        row.leftover = st.leftover || 0;
        res.leftoverTotal = round2((res.leftoverTotal || 0) + (st.leftover || 0));
        res.settledN += st.applied.length;
        res.settledAmt = round2(res.settledAmt + st.total);
      } else {
        row.settled = +saved.settled || 0;
        row.leftover = +saved.leftover || 0;
        res.leftoverTotal = round2((res.leftoverTotal || 0) + (saved.leftover || 0));
        res.settledN += (saved.applied || []).length;
        res.settledAmt = round2(res.settledAmt + (+saved.settled || 0));
      }
      /* 差额冲平：整户结清后残留的小尾巴自动落营业外收支 */
      if (raw.diff) {
        var dr = settleFlat(kind === 'collect' ? 'receivable' : 'payable', 0, date.slice(0, 7), party, { flat: true, cross: !!raw.cross });
        if (dr && dr.flat) { row.flat = dr.flat; res.flat = round2(res.flat + dr.flat); }
      }
      res.ok++; res.rows.push(row);
      if (opt.fund !== false) {
        var fdir = dir === 'in' ? '流入' : '流出';
        var fr = addRecord('fund', {
          date: date, title: rec.title, party: party, dim: fdir, amount: amt,
          status: '已完成', account: String(raw.account || '').trim() || '基本户',
          cashFlow: /投资/.test(String(raw.cashFlow || '')) ? '投资' : (/筹资/.test(String(raw.cashFlow || '')) ? '筹资' : '经营'),
          sourceId: saved.id
        }, { silent: true, noUndo: true, batch: true });
        if (fr) { madeRecs.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(fr)) }); res.funds++; }
      }
    });
    if (opt.dry) return res;
    if (madeRecs.length) {
      pushUndo({ type: 'batchCreate', recs: madeRecs, label: '逐笔收付 ' + res.ok + ' 笔' });
      logAudit('import', null, null, { count: res.ok, note: '逐笔收付批量入账 ' + res.ok + ' 笔' });
      afterBatch({ noSave: true });
      save(true);
    }
    return res;
  }
  function templates(k) {
    var all = Array.isArray(db.templates) ? db.templates : [];
    return (k ? all.filter(function (t) { return t.k === k; }) : all.slice());
  }
  function addTemplate(k, name, data) {
    if (!Array.isArray(db.templates)) db.templates = [];
    var f = {};
    Object.keys(data || {}).forEach(function (key) {
      // 日期每次都不一样，状态和金额留给当次填写，模板只记「这条业务长什么样」
      if (key === 'date' || key === 'status' || key === 'id' || key === 'amount') return;
      var v = data[key];
      if (v === '' || v == null) return;
      f[key] = v;
    });
    var t = {
      id: 'tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      k: k, name: String(name || '').trim() || '未命名模板',
      fields: f, createdAt: new Date().toISOString(), used: 0
    };
    db.templates.push(t);
    if (db.templates.length > 60) db.templates.splice(0, db.templates.length - 60);
    logAudit('template', k, { title: t.name }, { note: '新增常用模板' });
    save(true);
    return t;
  }
  function removeTemplate(id) {
    if (!Array.isArray(db.templates)) return false;
    var n = db.templates.length;
    db.templates = db.templates.filter(function (t) { return t.id !== id; });
    if (db.templates.length !== n) { logAudit('template', null, null, { note: '删除模板' }); save(true); return true; }
    return false;
  }
  function useTemplate(id) {
    var t = (db.templates || []).filter(function (x) { return x.id === id; })[0];
    if (!t) return null;
    t.used = (+t.used || 0) + 1;
    t.lastUsedAt = new Date().toISOString();
    save();
    return Object.assign({}, t.fields);
  }
  /* 高频组合：同一「事项 + 往来单位 + 维度」出现多次，就值得一键带出 */
  /* v22 E-4：「常用」不止带出事项/对象/维度，连下拉类字段一起记住。
     资金账户、费用归属、票据类型这几个字段每次都要重选，最费手。
     取该模块前几个 select 字段（status 除外）作为「组合指纹」，最多 2 个，免得组合切得太碎。 */
  function comboFields(k) {
    var m = MODMAP[k];
    if (!m || !m.fields) return [];
    var out = [];
    m.fields.forEach(function (x) {
      if (x.type !== 'select' || x.k === 'status') return;
      if (out.length >= 2) return;
      out.push({ k: x.k, label: x.label });
    });
    return out;
  }
  function recentCombos(k, limit) {
    var map = {};
    var extraFs = comboFields(k);
    (db.records[k] || []).slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    }).forEach(function (r) {
      if (r.status === '已作废') return;
      var title = String(r.title || '').trim();
      if (!title) return;
      var party = String(r.party || r.supplier || r.customer || r.applicant || '').trim();
      var dim = String(r.dim || '').trim();
      var extra = {}, extraTxt = [];
      extraFs.forEach(function (x) {
        if (x.k === 'dim') return;
        var v = String(r[x.k] == null ? '' : r[x.k]).trim();
        if (!v) return;
        extra[x.k] = v;
        extraTxt.push(v);
      });
      var key = [title, party, dim].concat(extraTxt).join('|');
      if (!map[key]) map[key] = { title: title, party: party, dim: dim, extra: extra, count: 0, last: String(r.date || '') };
      map[key].count++;
    });
    return Object.keys(map).map(function (x) { return map[x]; })
      .sort(function (a, b) { return b.count - a.count || String(b.last).localeCompare(String(a.last)); })
      .slice(0, limit || 4);
  }
  /* 往来单位下拉记忆：录过的客户/供应商/报销人，下次直接选 */
  function partyOptions(k, limit) {
    var seen = {}, out = [];
    (db.records[k] || []).forEach(function (r) {
      ['party', 'supplier', 'customer', 'applicant'].forEach(function (f) {
        var v = String(r[f] || '').trim();
        if (v && !seen[v]) { seen[v] = 1; out.push(v); }
      });
    });
    return out.sort().slice(0, limit || 300);
  }

  /* ---------- 现金预测推算（v7） ----------
     不再手填：把「截至本月仍未结的应收/应付」按到期日排进未来 N 天，
     再把工资（下月 10 日）与税金（下月 15 日）按上月实际数估进去。 */
  function cashForecast(month, days) {
    var m = month || latestMonth();
    var idx = mIdx(m);
    if (idx < 0) return { begin: 0, end: 0, days: days || 30, events: [], weeks: [], minCash: 0, shortfall: 0, beginDate: '', endDate: '' };
    var N = Math.max(7, Math.min(180, +days || 30));
    var start = monthEndTs(m);
    var endTs = start + N * 86400000;
    var begin = balanceOf('fund', m);
    var ev = [];
    function dueOf(r) { return toTs(r.dueDate) || toTs(r.date) || 0; }
    openBook('receivable', m).forEach(function (r) {
      var d = dueOf(r); if (!d || d <= start) d = start + 86400000;
      if (d > endTs) return;
      ev.push({ date: tsDate(d), type: 'in', label: '应收到期 · ' + (r.party || r.title || ''), amount: round2(openAtMonth(r, m, null)), k: 'receivable', id: r.id });
    });
    openBook('payable', m).forEach(function (r) {
      var d = dueOf(r); if (!d || d <= start) d = start + 86400000;
      if (d > endTs) return;
      ev.push({ date: tsDate(d), type: 'out', label: '应付到期 · ' + (r.supplier || r.party || r.title || ''), amount: -round2(openAtMonth(r, m, null)), k: 'payable', id: r.id });
    });
    // 工资与税金：按上月实际数，估在下月固定日子
    var py = idx > 0 ? MONTHS[idx - 1] : m;
    var sal = total('payroll', py), tax = total('tax', py);
    var n1 = monthStr(monthAbs(m) + 1);
    if (sal > 0) { var d1 = toTs(n1 + '-10'); if (d1 && d1 <= endTs) ev.push({ date: n1 + '-10', type: 'out', label: '工资（按上月 ' + mShort(py) + ' 估）', amount: -round2(sal), k: 'payroll', id: null }); }
    if (tax > 0) { var d2 = toTs(n1 + '-15'); if (d2 && d2 <= endTs) ev.push({ date: n1 + '-15', type: 'out', label: '税金（按上月实缴估）', amount: -round2(tax), k: 'tax', id: null }); }
    ev.sort(function (a, b) { return a.date.localeCompare(b.date); });
    // 逐周滚动余额
    var run = begin, minCash = begin, minDate = tsDate(start);
    var weeks = [];
    for (var w = 1; w <= Math.ceil(N / 7); w++) {
      var wEnd = tsDate(start + w * 7 * 86400000);
      var inW = ev.filter(function (e) { return e.date <= wEnd && e.date > tsDate(start + (w - 1) * 7 * 86400000); });
      inW.forEach(function (e) { run = round2(run + e.amount); });
      if (run < minCash) { minCash = run; minDate = wEnd; }
      weeks.push({ to: wEnd, inflow: round2(inW.filter(function (e) { return e.amount > 0; }).reduce(function (a, b) { return a + b.amount; }, 0)), outflow: round2(inW.filter(function (e) { return e.amount < 0; }).reduce(function (a, b) { return a + b.amount; }, 0)), end: run });
    }
    return {
      month: m, days: N, begin: round2(begin), end: round2(run),
      inflow: round2(ev.filter(function (e) { return e.amount > 0; }).reduce(function (a, b) { return a + b.amount; }, 0)),
      outflow: round2(ev.filter(function (e) { return e.amount < 0; }).reduce(function (a, b) { return a + b.amount; }, 0)),
      events: ev, weeks: weeks, minCash: round2(minCash), minDate: minDate,
      shortfall: minCash < 0 ? round2(-minCash) : 0,
      beginDate: tsDate(start), endDate: tsDate(endTs)
    };
  }
  // 把推算结果写成现金预测模块的记录（先清掉同一窗口里旧的自动记录）
  function applyForecast(month, days) {
    var f = cashForecast(month, days);
    var m = f.month, idx = mIdx(m);
    var keep = (db.records.forecast || []).filter(function (r) {
      if (!r.autoForecast) return true;
      return !(String(r.date || '') > f.beginDate && String(r.date || '') <= f.endDate);
    });
    var made = 0;
    f.events.forEach(function (e) {
      if (!e.amount) return;
      var mk = String(e.date).slice(0, 7);
      if (MONTHS.indexOf(mk) < 0) return;
      keep.push({
        id: 'fc-' + e.date + '-' + (made + 1), date: e.date, month: mk,
        title: e.label, party: e.k === 'receivable' ? '应收' : (e.k === 'payable' ? '应付' : '内部估算'),
        dim: e.type === 'in' ? '流入' : '流出', amount: e.amount, status: '处理中',
        horizon: '未来' + f.days + '天', confidence: e.k === 'receivable' || e.k === 'payable' ? 0.9 : 0.75,
        autoForecast: true, source: e.k, sourceId: e.id || ''
      });
      made++;
    });
    db.records.forecast = keep;
    logAudit('forecast', 'forecast', null, { note: '按到期日推算 ' + made + ' 条（' + f.beginDate + ' ~ ' + f.endDate + '）' });
    save(true);
    return { made: made, forecast: f };
  }

  /* ---------- 全局搜索（v7） ----------
     一个框搜全库：普通词按「标题/往来单位/维度/状态/备注」匹配，多个词是「同时包含」；
     @收入 限定模块（可写 @收 这类简称）；>10000、<5万 过滤金额。 */
  function searchAll(q, limit) {
    var raw = String(q || '').trim();
    if (!raw) return { q: '', rows: [], total: 0, mods: [] };
    var words = [], mods = {}, minA = null, maxA = null, allMods = false;
    raw.split(/\s+/).forEach(function (w) {
      if (!w) return;
      if (w.charAt(0) === '@') {
        var nm = w.slice(1);
        // v16：@全部 临时放开「已停用模块」——关掉税务模块后仍想搜历史单据时用
        if (nm === '全部' || nm === '所有' || nm === 'all') { allMods = true; return; }
        var hit = MODULES.filter(function (m) {
          return m.k !== 'overview' && (m.k === nm || m.name.indexOf(nm) >= 0 || m.badge === nm);
        });
        if (hit.length) { hit.forEach(function (m) { mods[m.k] = 1; }); return; }
      }
      var m = w.match(/^([><])=?\s*(.+)$/);
      if (m) {
        var v = parseAmt(m[2]);
        if (isFinite(v)) {
          if (m[1] === '>') minA = v; else if (m[1] === '>=') minA = v; else if (m[1] === '<') maxA = v; else maxA = v;
          return;
        }
      }
      words.push(w.toLowerCase());
    });
    var out = [];
    var only = Object.keys(mods);
    var ks = only.length ? only : Object.keys(db.records || {});
    // v16：停用的模块默认不参与搜索 —— 以前关掉「税务管理」再搜「增值税」还能搜到，
    // 点进去侧栏却没有这一项，人会以为页面坏了。要翻历史单据就写 @全部。
    var hiddenMods = 0;
    if (!allMods) {
      ks = ks.filter(function (k) { if (moduleEnabled(k)) return true; hiddenMods++; return false; });
    }
    ks.forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        if (minA != null || maxA != null) {
          var a = Math.abs(+r.amount || 0);
          if (minA != null && a <= minA) return;
          if (maxA != null && a >= maxA) return;
        }
        if (words.length) {
          var hay = [r.title, r.party, r.supplier, r.customer, r.applicant, r.dim, r.status, r.remark, r.id, r.invoiceNo, r.round]
            .filter(Boolean).join(' ').toLowerCase();
          for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return;
        }
        out.push({ k: k, name: moduleName(k), rec: r });
      });
    });
    out.sort(function (a, b) { return String(b.rec.date || '').localeCompare(String(a.rec.date || '')); });
    var total = out.length;
    var lim = limit || 120;
    return { q: raw, rows: out.slice(0, lim), total: total, mods: only, allMods: allMods, hiddenMods: hiddenMods };
  }

  /* ---------- 单据追溯（v7） ----------
     一张单子前后牵扯了谁：收款冲了哪几张应收、开了多少票、报销付了多少钱、
     资金流水是哪条业务生出来的。数据本来就有，只是以前散在各模块里。 */
  function traceOf(kind, id) {
    var rec = (db.records[kind] || []).filter(function (r) { return r.id === id; })[0];
    if (!rec) return null;
    var ev = [];
    function push(at, type, label, amount, ref) {
      ev.push({ at: at || '', type: type, label: label, amount: amount == null ? null : round2(amount), ref: ref || null });
    }
    push(rec.date, 'create', '录入「' + (rec.title || rec.id) + '」', rec.amount, null);
    // 本单被收款冲销
    (rec.settledBy || []).forEach(function (x) {
      var c = (db.records.collect || []).filter(function (o) { return o.id === x.collect; })[0];
      push(c ? c.date : (x.at || rec.date), 'settle',
        c ? '收款单冲销：' + (c.title || c.id) : '收款单已删除（冲销记录残留）',
        x.amt, c ? { k: 'collect', id: c.id } : null);
    });
    // 本单（收款/开票）冲了谁
    (rec.applied || []).forEach(function (a) {
      var t = (db.records.receivable || []).filter(function (o) { return o.id === a.id; })[0]
        || (db.records.income || []).filter(function (o) { return o.id === a.id; })[0];
      push(rec.date, 'apply',
        (kind === 'invoice' ? '开票关联：' : '冲销应收：') + (a.title || a.id),
        a.amt, t ? { k: (db.records.receivable || []).some(function (o) { return o.id === a.id; }) ? 'receivable' : 'income', id: a.id } : null);
    });
    // v67：收入单被开票（billedBy）不再产生事件 —— 开票与收入已拆成两套独立台账
    // 由本单派生的收款单
    (db.records.collect || []).forEach(function (c) {
      if (c.linkId === id) push(c.date, 'link', '生成收款单：' + (c.title || c.id), c.recovered != null ? c.recovered : c.amount, { k: 'collect', id: c.id });
    });
    // 由本单派生的资金流水（报销付款）
    (db.records.fund || []).forEach(function (f) {
      if (f.sourceId === id) push(f.date, 'fund', '生成资金流水：' + (f.title || f.id), f.amount, { k: 'fund', id: f.id });
    });
    // 引用本单的发票
    (db.records.invoice || []).forEach(function (v) {
      if (v.orderId === id || v.sourceId === id) push(v.date, 'bill', '发票引用本单：' + (v.title || v.id), v.amount, { k: 'invoice', id: v.id });
    });
    ev.sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
    return { rec: rec, kind: kind, events: ev };
  }

  /* ---------- 往来单位档案（v7） ----------
     同一个客户被写成「华东商贸」「华东商贸 」「华东商贸有限公司」时，
     账龄、对账、余额会各算一套。这里做三件事：
     ① 按去空格后的名字汇总成「一户」；② 找出名字互相包含的可疑重复；③ 一键改名合并。 */
  // v63：不留空格，还要把「XX有限公司 / XX(集团) / 全角」归一成一个名字；
  // 手动合并过的（别名表）直接返回正式名，导入时自动归户
  function normParty(s) {
    var raw = String(s == null ? '' : s).trim();
    if (!raw) return '';
    var a = aliasOf(raw);
    if (a) return a;
    return raw
      .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\s\u3000]+/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/(股份有限公司|有限责任公司|有限公司|集团公司|集团|公司)$/g, '')
      .replace(/[\-—_·・,，.。]+$/g, '');
  }
  var PARTY_FIELDS = ['party', 'supplier', 'customer', 'applicant'];
  // 只有这些模块的「往来单位」是真客户/供应商；资金台账的 party 是账户名、薪酬的是部门
  // 只收真正的客户/供应商：bankrec 的 party 是银行账户、asset/cost/expense 的是部门
  var PARTY_MODS = { income: 1, receivable: 1, collect: 1, payable: 1, invoice: 1, verify: 1 };
  function partyBook() {
    // v77 P0-4：缓存。概览页/下拉选项/客户画像/搜索共 5+ 处调它，每次全库扫 6 个模块。
    // 键含 dataRev（任何增删改）+ aliases 条数（合并/新增别名）——两者变化都会改变归户结果。
    var _pbK = dataRev + '|' + Object.keys(db.aliases || {}).length;
    var _pbC = partyBook._cache || (partyBook._cache = { k: '', v: null });
    if (_pbC.k === _pbK && _pbC.v) return _pbC.v;
    var map = {};
    Object.keys(db.records || {}).forEach(function (k) {
      if (!PARTY_MODS[k]) return;
      (db.records[k] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        var raw = '';
        for (var i = 0; i < PARTY_FIELDS.length; i++) if (r[PARTY_FIELDS[i]]) { raw = String(r[PARTY_FIELDS[i]]); break; }
        var name = normParty(raw);
        if (!name) return;
        var o = map[name] || (map[name] = { name: name, raw: raw, count: 0, mods: {}, ar: 0, ap: 0, last: '', amount: 0 });
        o.count++;
        o.mods[k] = (o.mods[k] || 0) + 1;
        o.amount = round2(o.amount + (+r.amount || 0));
        var mk = String(r.date || '').slice(0, 7);
        if (mk > o.last) o.last = mk;
        if (k === 'receivable') o.ar = round2(o.ar + (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)));
        if (k === 'payable') o.ap = round2(o.ap + (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0)));
      });
    });
    _pbC.v = Object.keys(map).sort(function (a, b) { return map[b].amount - map[a].amount; }).map(function (n) { return map[n]; });
    _pbC.k = _pbK;
    return _pbC.v;
  }
  // 可疑重复：只认「一个名字完整包含另一个」——「华东商贸」与「华东商贸有限公司」。
  // 不用「只差一个字」这种启发式：智造集团 / 智运集团 是两个真客户，误合并的代价远大于漏提示。
  function partySuggest() {
    var list = partyBook().map(function (x) { return x.name; });
    var out = [];
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j];
        var short = a.length <= b.length ? a : b, long = a.length <= b.length ? b : a;
        // 2 个字起就提示：像「华东」和「华东商贸」这种，短名 2 个字也得能提示出来
        // （以前卡 4 个字，「华东」永远不会出现在疑似清单里，用户只能自己发现）。
        // 只做提示、不自动合并 —— 包含关系可能只是同城不同家（「北京」/「北京银行」）。
        if (short.length < 2) continue;
        if (long.length - short.length > 8) continue;
        if (long.indexOf(short) < 0) continue;
        // a 一律放「短的/要并掉的」，b 放「长的/保留的」——界面上按钮写「合并到 b」，
        // 顺序反了会把正式名并进简称，越并越乱。
        out.push({ a: short, b: long, why: '「' + short + '」被「' + long + '」包含', keep: long, drop: short });
      }
    }
    return out;
  }
  // 把 from 合并进 to：所有模块里出现的往来单位字段一起改名
  function partyMerge(from, to, dryRun) {
    var f = normParty(from), t = normParty(to);
    if (!f || !t || f === t) return { changed: 0, mods: {} };
    var changed = 0, mods = {};
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        for (var i = 0; i < PARTY_FIELDS.length; i++) {
          var v = r[PARTY_FIELDS[i]];
          if (v && normParty(v) === f) {
            if (!dryRun) r[PARTY_FIELDS[i]] = t;
            changed++;
            mods[k] = (mods[k] || 0) + 1;
            break;
          }
        }
      });
    });
    if (!dryRun && changed) {
      // 记住这个别名：以后表格里再出现老写法，导入时自动归到正式名（不用再合并第二次）
      aliases()[String(from).trim()] = t;
      aliases()[f] = t;
      // 别名表里的其它老写法也指向新正式名
      Object.keys(aliases()).forEach(function (k) { if (aliases()[k] === f) aliases()[k] = t; });
      logAudit('merge', '', null, { note: '往来单位合并：' + f + ' → ' + t + '，影响 ' + changed + ' 条（已记别名）' });
      rebuildMonths();
      rebuildRecvPaySeries();
      save(true);
    }
    return { changed: changed, mods: mods };
  }

  /* ---------- v41 部门档案 ---------- */
  // 部门名的「归一化比较键」：去空格 + 去掉末尾一个常见组织后缀。
  // 只去一个后缀、且剩余至少 2 个字 —— 「产品中心」→「产品」、「产品部」→「产品」，
  // 但「一部」这种不会变成「」，也不会把「财务」和「财务部」之外的东西凑到一起。
  var OWNER_SUFFIX = ['事业部', '分公司', '中心', '部门', '组', '部', '科', '室', '处', '团队'];
  function ownerKeyOfName(name) {
    var s = normParty(name).replace(/\s+/g, '');
    for (var i = 0; i < OWNER_SUFFIX.length; i++) {
      var sfx = OWNER_SUFFIX[i];
      if (s.length - sfx.length >= 2 && s.slice(-sfx.length) === sfx) {
        return s.slice(0, s.length - sfx.length);
      }
    }
    return s;
  }
  // 一个部门在「记录里」的名字：与 ownerBudget 完全同源（owner 优先，其次 party），不能另立口径
  function ownerRawOf(r) { return !r ? '' : normParty(String(r.owner || r.party || '')); }
  // 部门合并时允许改 party 字段的模块：这两处的 party 语义就是部门（structSub 写的是「按部门」），
  // fund / bankrec 的 party 是账户名，绝不能碰。
  var OWNER_PARTY_MODS = ['cost', 'payroll'];
  // 部门档案只统计「部门语义」的模块。fund / bankrec 的 party 是账户名，
  // income / receivable 的 party 是客户，混进来会把部门档案弄脏。
  var OWNER_MODS = ['budget', 'cost', 'expense', 'payroll'];

  function ownerBook() {
    var map = {}, order = [];
    var heads = ownerHeads();
    Object.keys(db.records || {}).forEach(function (k) {
      if (OWNER_MODS.indexOf(k) < 0) return;
      (db.records[k] || []).forEach(function (r) {
        if (r.status === '已作废') return;
        var name = ownerRawOf(r);
        if (!name) return;
        var o = map[name];
        if (!o) { o = map[name] = { name: name, count: 0, mods: {}, budget: 0, cost: 0, expense: 0, amount: 0, last: '', months: {} }; order.push(name); }
        o.count++;
        o.mods[k] = (o.mods[k] || 0) + 1;
        o.amount = round2(o.amount + (+r.amount || 0));
        if (k === 'budget') o.budget = round2(o.budget + (+r.budgetAmt || 0));
        if (k === 'cost') o.cost = round2(o.cost + (+r.amount || 0));
        if (k === 'expense') o.expense = round2(o.expense + (+r.amount || 0));
        var mk = String(r.date || '').slice(0, 7);
        if (mk) o.months[mk] = 1;
        if (mk > o.last) o.last = mk;
      });
    });
    return order.map(function (n) {
      var o = map[n];
      o.head = heads[n] || '';
      o.monthCount = Object.keys(o.months).length;
      delete o.months;
      return o;
    }).sort(function (a, b) {
      var sa = a.budget + a.cost + a.expense, sb = b.budget + b.cost + b.expense;
      return sb - sa || b.count - a.count;
    });
  }
  // 疑似同一个部门：①归一化键相同（产品中心 / 产品部）②一个名字完整包含另一个（研发中心 / 研发中心一部）
  // 不做「差一个字」的模糊匹配 —— 生产中心 / 生产一部 是两个真部门时，误合并代价远大于漏提示。
  function ownerSuggest() {
    var book = ownerBook();
    var cnt = {};
    book.forEach(function (x) { cnt[x.name] = x.count; });
    var list = book.map(function (x) { return x.name; });
    var out = [], seen = {};
    for (var i = 0; i < list.length; i++) {
      for (var j = i + 1; j < list.length; j++) {
        var a = list[i], b = list[j];
        var ka = ownerKeyOfName(a), kb = ownerKeyOfName(b);
        var why = '', key = '';
        if (ka === kb && a !== b) { why = '去掉部门后缀后同名：' + ka; key = 'k|' + ka; }
        else {
          var short = a.length <= b.length ? a : b, long = a.length <= b.length ? b : a;
          if (short.length >= 2 && long.length - short.length <= 6 && long.indexOf(short) >= 0) {
            why = '「' + short + '」被「' + long + '」包含';
            key = 'c|' + short + '|' + long;
          }
        }
        if (!key || seen[key]) continue;
        seen[key] = 1;
        // 保留哪一边：记录多的那边。提示「合并到只有 2 条的那个」是坏默认。
        var keep = (cnt[a] || 0) >= (cnt[b] || 0) ? a : b;
        out.push({ a: a, b: b, why: why, keep: keep, drop: keep === a ? b : a });
      }
    }
    return out;
  }
  // 把 from 合并进 to：改所有记录的 owner；只有 cost / payroll 才顺带改 party
  function ownerMerge(from, to, dryRun) {
    var f = normParty(String(from || '')), t = normParty(String(to || ''));
    if (!f || !t || f === t) return { changed: 0, mods: {}, owner: 0, party: 0 };
    var changed = 0, ownerN = 0, partyN = 0, mods = {};
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var hit = false;
        if (r.owner && normParty(String(r.owner)) === f) {
          if (!dryRun) r.owner = t;
          ownerN++; hit = true;
        }
        if (!hit && OWNER_PARTY_MODS.indexOf(k) >= 0 && r.party && normParty(String(r.party)) === f) {
          if (!dryRun) r.party = t;
          partyN++; hit = true;
        }
        if (hit) { changed++; mods[k] = (mods[k] || 0) + 1; }
      });
    });
    if (!dryRun && changed) {
      var heads = ownerHeads();
      if (heads[f] && !heads[t]) setOwnerHead(t, heads[f]);
      if (heads[f]) setOwnerHead(f, '');
      logAudit('merge', '', null, { note: '部门合并：' + f + ' → ' + t + '，影响 ' + changed + ' 条（owner ' + ownerN + ' / party ' + partyN + '）' });
      rebuildMonths();
      save(true);
    }
    return { changed: changed, mods: mods, owner: ownerN, party: partyN };
  }
  // 部门下拉的候选：档案里已有的 + 记录里出现过但没进档案的（保证老数据也能选到）
  function ownerOptions() { return ownerBook().map(function (x) { return x.name; }); }

  /* ---------- 月结 / 期初 ---------- */
  function isClosed(month) { return !!(db.closings && db.closings[month]); }
  function closeMonth(month) {
    if (!db.closings) db.closings = {};
    if (!db.ownerSnaps) db.ownerSnaps = {};
    // v36：关账时自动留痕一份责任预算快照 —— 关账后再补单会被 guardClosed 拦住，
    // 所以关账那一刻的数就是「这个月在账上的最终数」，正是最该固化的时点。
    // 已经有快照就不覆盖（手动留痕的时点更早，保持不动，差异可以在「对比差异」里看到）
    var snapRes = null;
    if (!db.ownerSnaps[month]) snapRes = ownerSnapSave(month, { by: 'close' });
    db.closings[month] = { at: new Date().toISOString(), count: 0, snap: !!(snapRes && snapRes.ok) };
    logAudit('close', null, null, { month: month, snap: !!(snapRes && snapRes.ok) });
    save(true);
  }
  function reopenMonth(month) {
    if (db.closings) delete db.closings[month];
    logAudit('reopen', null, null, { month: month });
    save(true);
  }
  /* ---------- 账套信息与初始化 ---------- */
  // 最近一个有数据的月份（空账套时回落到启用月）——「最新月」按钮用它，不再写死演示数据截止月
  function latestMonth() {
    var last = '';
    Object.keys(db.records || {}).forEach(function (k) {
      (db.records[k] || []).forEach(function (r) {
        var m = String(r.date || '').slice(0, 7);
        if (/^\d{4}-\d{2}$/.test(m) && m > last) last = m;
      });
    });
    if (last) return last;
    var bs = db.meta && db.meta.bookStart;
    return /^\d{4}-\d{2}$/.test(String(bs || '')) ? bs : (MONTHS[MONTHS.length - 1] || DATA_END);
  }

  function bookInfo() {
    var n = 0;
    MODULES.forEach(function (m) { if (m.kind !== 'overview') n += (db.records[m.k] || []).length; });
    return {
      name: (db.settings && db.settings.bookName) || '',
      start: (db.meta && db.meta.bookStart) || MONTHS[0] || MONTH_START,
      demo: !!(db.meta && db.meta.demo),
      records: n,
      months: MONTHS.length
    };
  }

  // 初始化账套：设定名称/启用月/期初余额，可清空演示数据从零开始
  // mode: 'blank' = 清空业务记录（保留字段、维度、模板等设置）；其它 = 保留演示数据
  function initBook(opt) {
    opt = opt || {};
    var start = String(opt.start || '').trim();
    if (!/^\d{4}-\d{2}$/.test(start)) start = MONTHS[0] || MONTH_START;
    if (!db.meta) db.meta = {};
    if (!db.settings) db.settings = {};

    if (opt.name != null) db.settings.bookName = String(opt.name).trim();
    // 清空演示数据后徽章不能再写「演示数据」
    if (opt.mode === 'blank') db.settings.brand = '单机版 · 自建账套';
    if (opt.title) db.settings.title = String(opt.title).trim();
    if (opt.subtitle != null) db.settings.subtitle = String(opt.subtitle).trim();
    db.meta.bookStart = start;

    var cleared = 0;
    if (opt.mode === 'blank') {
      MODULES.forEach(function (m) {
        if (m.kind === 'overview') return;
        cleared += (db.records[m.k] || []).length;
        db.records[m.k] = [];
      });
      db.closings = {}; db.yearClose = {}; db.wizard = {}; db.audit = [];
      db.undoStack = []; undoStack = [];
      db.series = {};
      // v48：认领习惯是「这个账套里这些客户」的知识，清空演示数据时一并忘掉
      db.claimHabits = {};
      // v66：预算与收入目标也是演示数据，不清掉就会让新账套一开张就显示
      // 「预算占用 8.3%」「收入目标达成 0.0%」这类基于 860 万假预算的离谱数字
      db.budgets = { annual: {}, expenseMonthly: 0 };
      db.targets = { income: {} };
      // 期初同理：不显式清零，Object.assign 会把演示的 27 万现金 / 76 万应收原样留下
      db.opening = { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 };
      // v70：实收资本也属于演示数据。v66 只清了期初，报表里的「实收资本 320 万」还留着，
      // 于是新账套一打开资产负债表就是「实收资本 320 万 + 未分配利润 −320 万」，看着像坏了。
      db.reports = Object.assign({}, db.reports || {}, { equity: 0, capitalReserve: 0, surplusReserve: 0 });
      db.meta.seeded = false;
      db.meta.dataEnd = '';
      db.meta.demo = false;
      // v73：「开始用」四步卡片按 settings.demo 判定要不要出现。meta.demo 清了但 settings.demo
      // 还留着 true，卡片就永远不出现 —— 建账向导建出来的真账套一次都看不到引导。
      db.settings.demo = false;
    }

    var op = Object.assign({}, db.opening || {}, opt.opening || {});
    db.opening = op;
    if (opt.equity != null) { db.reports = db.reports || {}; db.reports.equity = round2(opt.equity); }
    if (opt.taxRate != null) { db.reports = db.reports || {}; db.reports.taxRate = Math.max(0, Math.min(1, +opt.taxRate || 0)); }

    // 期初应收/应付要落成「期初挂账」单据，否则资产负债表里根本看不到（期初只是个数字，没人读它）
    if (opt.mode === 'blank') {
      ['receivable', 'payable'].forEach(function (k) {
        db.records[k] = (db.records[k] || []).filter(function (r) { return !r.init; });
      });
      if (+op.receivable > 0) {
        db.records.receivable.push({
          id: 'init-recv', date: start + '-01', month: start, title: '期初应收挂账', party: '期初往来',
          dim: (db.dims.receivable || ['其他'])[0] || '其他', amount: round2(op.receivable),
          openAmt: round2(op.receivable), status: '待审核', init: true
        });
      }
      if (+op.payable > 0) {
        db.records.payable.push({
          id: 'init-pay', date: start + '-01', month: start, title: '期初应付挂账', party: '期初往来',
          supplier: '期初往来', dim: (db.dims.payable || ['其他'])[0] || '其他', amount: round2(op.payable),
          openAmt: round2(op.payable), status: '待审核', init: true
        });
      }
    }

    // 月份范围：启用月起至少 12 个月
    MONTH_START = start;
    var needEnd = monthAbs(start) + 11;
    if (monthAbs(MONTH_END_BASE) < needEnd) MONTH_END_BASE = monthStr(needEnd);
    rebuildMonths();
    rebuildAllSeries();

    logAudit('init', null, null, {
      note: '账套初始化：' + (db.settings.bookName || '未命名') + ' · 启用 ' + start +
        (opt.mode === 'blank' ? ' · 清空 ' + cleared + ' 条演示记录' : ' · 保留演示数据')
    });
    save(true);
    return db;
  }

  function opening() { return db.opening || {}; }

  // 期初应收 / 应付不是独立数字：资产负债表读的是应收应付余额（= 单据未结清合计）。
  // 所以改期初时必须同步「期初挂账」单据，否则改了数字报表纹丝不动。
  function syncOpeningRecords() {
    var op = db.opening || {};
    var bm = String(db.meta && db.meta.bookStart || MONTH_START || '').slice(0, 7) || MONTH_START;
    [['receivable', 'init-recv', '期初应收挂账', null],
     ['payable', 'init-pay', '期初应付挂账', 'supplier']].forEach(function (cfg) {
      var k = cfg[0], id = cfg[1], title = cfg[2], extra = cfg[3];
      var want = round2(+op[k] || 0);
      db.records[k] = db.records[k] || [];
      var cur = db.records[k].filter(function (r) { return r.id === id; })[0];
      if (want <= 0.005) {
        db.records[k] = db.records[k].filter(function (r) { return r.id !== id; });
        return;
      }
      if (cur) {
        cur.amount = want; cur.openAmt = want; cur.settleAt = bm;
        return;
      }
      var nr = {
        id: id, date: bm + '-01', month: bm, title: title, party: '期初往来',
        dim: (db.dims[k] || ['其他'])[0] || '其他', amount: want, openAmt: want,
        status: '待审核', init: true, settleAt: bm
      };
      if (extra) nr[extra] = '期初往来';
      db.records[k].push(nr);
    });
  }

  function setOpening(patch) {
    db.opening = Object.assign({}, db.opening || {}, patch);
    // 期初现金是资金链的起点：改完要把整条余额曲线按新起点重算，
    // 否则「期初」只是个摆设，改了半天报表纹丝不动。
    rebaseCashSeries();
    // 期初应收/应付同步到「期初挂账」单据
    if (patch && (patch.receivable != null || patch.payable != null)) {
      syncOpeningRecords();
      rebuildRecvPaySeries();
    }
    logAudit('opening', null, null, { note: '期初货币资金 ' + num(db.opening.cash) + ' / 银行存款 ' + num(db.opening.bank) });
    save(true);
    return db.opening;
  }

  // 按「期初 + 累计资金净流量」重算资金台账余额序列（与资产负债表现金科目保持一致）
  // 一次把三类余额序列都按明细重算：备份恢复、跨年数据导入之后必须跑一遍
  function rebuildAllSeries() {
    rebuildRecvPaySeries();
    rebaseCashSeries();
    return true;
  }
  function rebaseCashSeries() {
    var s = db.series || (db.series = {});
    var flows = {};
    records('fund').forEach(function (r) {
      var mm = String(r.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(mm)) return;
      var a = Math.abs(+r.amount || 0);
      // v46：同样按摘要判方向，否则手录的付款流水会被当成收入加进余额
      flows[mm] = (flows[mm] || 0) + (flowDirOf(r) === 'out' ? -a : a);
    });
    var lo = monthAbs(MONTH_START), hi = monthAbs(MONTH_END);
    var run = +((db.opening || {}).cash) || 0;
    var out = {};
    for (var i = lo; i <= hi; i++) {
      var mm2 = monthStr(i);
      run += (flows[mm2] || 0);
      out[mm2] = Math.round(run * 100) / 100;
    }
    s.fund = out;
    s.bank = Object.assign({}, out);
  }

  /* ---------- v8：实际收付联动资金流水 ---------- */
  function numOf(v) {
    if (typeof v === 'number') return isFinite(v) ? round2(v) : NaN;
    var s = String(v == null ? '' : v).replace(/[¥￥,%\s]/g, '');
    if (s === '') return NaN;
    var mul = 1;
    if (/亿$/.test(s)) { mul = 1e8; s = s.replace(/亿$/, ''); }
    else if (/万$/.test(s)) { mul = 1e4; s = s.replace(/万$/, ''); }
    else if (/千$/.test(s)) { mul = 1e3; s = s.replace(/千$/, ''); }
    var n = +s;
    return isFinite(n) ? round2(n * mul) : NaN;
  }

  // 收入/支出单的「实际到账 / 实际付款」金额 → 自动维护一条对应的资金台账流水。
  // 这样录入时填的是真金白银，现金流量表和资金余额立刻对上，不用再去资金台账补一遍。
  function actualFlowOf(k, id) {
    return (db.records.fund || []).filter(function (r) { return r.source === k && r.sourceId === id; });
  }
  // v78：opt.batch 时不逐条 rebaseCashSeries()（O(资金流水+月份)），改由调用方收尾统一重算。
  function syncActualFlow(k, rec, opt) {
    if (k !== 'income' && k !== 'expense') return null;
    var batch = !!(opt && opt.batch);
    var fieldK = k === 'income' ? 'actualIn' : 'actualOut';
    var want = round2(+rec[fieldK] || 0);
    var existing = actualFlowOf(k, rec.id);
    if (want <= 0.005) {
      if (existing.length) {
        db.records.fund = (db.records.fund || []).filter(function (r) { return !(r.source === k && r.sourceId === rec.id); });
        for (var i = 0; i < db.records.fund.length; i++) { /* noop */ }
        if (!batch) rebaseCashSeries();
      }
      return null;
    }
    var dim = k === 'income' ? '流入' : '流出';
    var mm = String(rec.date || '').slice(0, 7);
    var target = existing[0];
    if (target) {
      target.date = rec.date || target.date;
      target.month = mm;
      target.title = (k === 'income' ? '实收 · ' : '实付 · ') + (rec.title || '');
      target.party = rec.party || target.party || '';
      target.dim = dim;
      target.amount = want;
      target.source = k;
      target.sourceId = rec.id;
      if (!batch) rebaseCashSeries();
      return target;
    }
    var nr = {
      id: newId('fund'), month: mm, date: rec.date || '', title: (k === 'income' ? '实收 · ' : '实付 · ') + (rec.title || ''),
      party: rec.party || '', dim: dim, amount: want, status: '已完成', account: '基本户',
      source: k, sourceId: rec.id
    };
    db.records.fund = db.records.fund || [];
    db.records.fund.push(nr);
    if (!batch) rebaseCashSeries();
    return nr;
  }
  function removeActualFlow(k, id) {
    var before = (db.records.fund || []).length;
    db.records.fund = (db.records.fund || []).filter(function (r) { return !(r.source === k && r.sourceId === id); });
    if ((db.records.fund || []).length !== before) { rebaseCashSeries(); return true; }
    return false;
  }

  /* ---------- v88：上缴税金自动落一条资金流出 ----------
     指南 5.3 的原话：交税记「上缴」，别记「支出」——
     记成支出会把利润再砍一刀（税已经从利润里扣过了），记成上缴只动现金、不动利润。
     所以税单标「上缴」时，这里替用户生成一条「流出」流水（不走支出模块），
     现金跟着少，利润表不受影响。删税单时这条流水一并摘掉。 */
  function taxFlowOf(id) {
    return (db.records.fund || []).filter(function (r) { return r.source === 'tax' && r.sourceId === id; });
  }
  function syncTaxFlow(rec, opt) {
    if (!rec) return null;
    var want = String(rec.isRemit || '') === '上缴'
      ? round2(+(rec.taxAmt != null && rec.taxAmt !== '' ? rec.taxAmt : rec.amount) || 0) : 0;
    var existing = taxFlowOf(rec.id);
    if (want <= 0.005) {
      if (existing.length) {
        db.records.fund = (db.records.fund || []).filter(function (r) { return !(r.source === 'tax' && r.sourceId === rec.id); });
        if (!(opt && opt.batch)) { try { rebaseCashSeries(); } catch (e) { } }
      }
      return null;
    }
    var tgt = existing[0];
    if (tgt) {
      tgt.date = rec.date || tgt.date;
      tgt.month = String(rec.date || '').slice(0, 7);
      tgt.title = '缴税 · ' + (rec.taxType || rec.title || '');
      tgt.amount = want;
      return tgt;
    }
    var flow = {
      id: newId('fund'), date: rec.date, month: String(rec.date || '').slice(0, 7),
      title: '缴税 · ' + (rec.taxType || rec.title || ''), party: rec.party || '税务局',
      dim: '流出', direction: '流出', amount: want, status: '已完成',
      account: rec.account || 'G银行', source: 'tax', sourceId: rec.id
    };
    db.records.fund.push(flow);
    if (!(opt && opt.batch)) { try { rebaseCashSeries(); } catch (e) { } }
    return flow;
  }
  function removeTaxFlow(id) {
    var before = (db.records.fund || []).length;
    db.records.fund = (db.records.fund || []).filter(function (r) { return !(r.source === 'tax' && r.sourceId === id); });
    if ((db.records.fund || []).length !== before) { rebaseCashSeries(); return true; }
    return false;
  }

  /* ---------- v8：期初余额按对账金额批量导入 / 导出 ---------- */
  var OPEN_ITEMS = [
    ['cash', '期初货币资金', '建账日库存现金 + 银行卡合计'],
    ['bank', '期初银行存款', '与货币资金保持一致（工作台合并为一个资金池）'],
    ['receivable', '期初应收账款', '建账日尚未收回的应收合计'],
    ['payable', '期初应付账款', '建账日尚未支付的应付合计'],
    ['assetOrig', '固定资产原值', '建账日固定资产原值合计'],
    ['assetDep', '累计折旧', '建账日已提折旧合计'],
    ['equity', '实收资本', '所有者投入的实收资本（资产负债表平衡用）'],
    ['taxRate', '所得税率(%)', '利润表估算所得税用，填 25 表示 25%']
  ];
  // 期初应收 / 应付的真身是「建账日之前的未结清单据」，
  // 而不是 db.opening 里那个静态数字——两者一旦不一致，用户改了这个数报表却不动。
  function openingLegacy(kind) {
    var bm = String((db.meta && db.meta.bookStart) || MONTH_START || '').slice(0, 7);
    var t = 0;
    (db.records[kind] || []).forEach(function (r) {
      if (r.status === '已作废') return;
      // 期初挂账单本身就是「建账日之前的余额」，不受 bookStart 日期过滤；
      // 其余单据只认建账月之前的，避免把当期业务算进期初。
      if (!r.init && String(r.date || '').slice(0, 7) >= bm) return;
      t += (+r.openAmt || 0);
    });
    return round2(t);
  }
  function openingValue(key) {
    var op = db.opening || {}, rep = db.reports || {};
    if (key === 'equity') return round2(+rep.equity || 0);
    if (key === 'taxRate') return Math.round(((+rep.taxRate || 0) * 100) * 100) / 100;
    if (key === 'receivable' || key === 'payable') return openingLegacy(key);
    return round2(+op[key] || 0);
  }
  function openingRows() {
    var rows = [['项目', '对账金额', '说明']];
    OPEN_ITEMS.forEach(function (it) { rows.push([it[1], openingValue(it[0]), it[2]]); });
    return rows;
  }
  function importOpening(rows) {
    var res = { ok: 0, applied: [], errors: [] };
    var patch = {};
    (rows || []).forEach(function (row, i) {
      if (!row || !row.length) return;
      var name = String(row[0] == null ? '' : row[0]).replace(/\s/g, '');
      if (!name || name === '项目') return;
      var amt = numOf(row[1]);
      if (!isFinite(amt)) { res.errors.push('第 ' + (i + 1) + ' 行「' + row[0] + '」金额无法识别'); return; }
      var hit = null;
      for (var j = 0; j < OPEN_ITEMS.length; j++) {
        var label = OPEN_ITEMS[j][1].replace(/\s/g, '');
        if (name === label || name.indexOf(label) === 0 || label.indexOf(name) === 0) { hit = OPEN_ITEMS[j]; break; }
      }
      if (!hit) { res.errors.push('第 ' + (i + 1) + ' 行「' + row[0] + '」不是可识别的期初项目'); return; }
      if (hit[0] === 'taxRate' && amt > 1.0001) amt = amt / 100;   // 填 25 就是 25%
      patch[hit[0]] = amt;
      res.applied.push(hit[1] + ' = ' + amt);
      res.ok++;
    });
    if (!res.ok) return res;
    // 工作台只有一个资金池：货币资金与银行存款是同一个数，谁给了值就同步给另一个
    if (patch.cash != null && patch.bank == null) patch.bank = patch.cash;
    else if (patch.bank != null && patch.cash == null) patch.cash = patch.bank;
    else if (patch.cash != null && patch.bank != null) patch.cash = patch.bank = patch.cash;
    res.applied = res.applied.map(function (t) {
      return t.replace(/^期初银行存款 = .*$/, '期初银行存款 = ' + round2(patch.bank || 0));
    });
    var opPatch = {}, repPatch = {};
    Object.keys(patch).forEach(function (k) {
      if (k === 'equity') repPatch.equity = patch[k];
      else if (k === 'taxRate') repPatch.taxRate = Math.max(0, Math.min(1, patch[k]));
      else opPatch[k] = patch[k];
    });
    if (Object.keys(opPatch).length) setOpening(opPatch);
    if (Object.keys(repPatch).length) {
      db.reports = Object.assign({}, db.reports || {}, repPatch);
      logAudit('opening', null, null, { note: '期初参数按对账导入：' + res.applied.join(' / ') });
      save(true);
    }
    return res;
  }

  /* ---------- v8：应收 / 应付按对账金额批量导入 / 导出 ---------- */
  /* ---------------- v63：名称归一（「华东商贸」与「华东商贸有限公司」是同一家） ---------------- */
  // 去掉尾巴与括号，只留能认人的部分：全半角、空格、公司后缀、连接符都不算
  function partyKey(name) {
    var t = String(name == null ? '' : name);
    t = t.replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    t = t.replace(/\s+/g, '').replace(/[（(][^）)]*[）)]/g, '');
    t = t.replace(/(股份有限公司|有限责任公司|有限公司|集团公司|集团|公司)$/g, '');
    t = t.replace(/[\-—_·・,，.。]/g, '');
    return t.toLowerCase();
  }
  // 手动合并过的名字记在这里：老名字 → 正式名。导入时先查表，以后自动归到同一户
  function aliases() {
    db.aliases = db.aliases || {};
    return db.aliases;
  }
  function aliasOf(name) {
    var raw = String(name == null ? '' : name).trim();
    if (!raw) return '';
    var al = aliases();
    if (al[raw]) return al[raw];
    var k = partyKey(raw), hit = '';
    Object.keys(al).forEach(function (v) { if (!hit && partyKey(v) === k) hit = al[v]; });
    return hit;
  }
  function arApName(kind, r) {
    if (!r) return '';
    return String((kind === 'payable' ? (r.supplier || r.party) : (r.customer || r.party)) || '');
  }
  function arApRows(kind, month, party) {
    var head = kind === 'payable'
      ? ['供应商', '业务日期', '业务事项', '单据金额', '已付金额', '对账未付金额', '到期日', '单据ID']
      : ['客户', '业务日期', '业务事项', '单据金额', '已收金额', '对账未收金额', '约定回款日', '单据ID'];
    var rows = [head];
    var cut = month || '';
    var arr = (db.records[kind] || []).filter(function (r) {
      if (r.status === '已作废') return false;
      if (cut && String(r.date || '').slice(0, 7) > cut) return false;
      if (party && partyOf(r) !== party) return false;
      return true;
    }).sort(function (a, b) { return String(a.date || '') < String(b.date || '') ? -1 : 1; });
    arr.forEach(function (r) {
      var amt = round2(+r.amount || 0);
      var open = (r.openAmt == null) ? amt : round2(+r.openAmt || 0);
      var done = round2(Math.max(0, amt - open));
      rows.push([arApName(kind, r), r.date || '', r.title || '', amt, done, open, r.dueDate || '', r.id]);
    });
    return rows;
  }
  /* 单家往来对账单（v24）：期初余额 / 本期新增 / 本期已收 / 期末余额 / 账龄结构。
     口径：期初 = 起始月之前的单据金额 − 起始月之前落地的冲销；
           本期已收 = settledBy 里 at 落在区间内的金额（可能冲的是更早的单）。
     这样「期初 + 本期新增 − 本期已收 = 期末」恒成立，与应收页面的未收余额同源。 */
  function stmtSections(kind, party, fromMonth, toMonth) {
    var from = fromMonth || '';
    var to = toMonth || latestMonth() || '';
    var isPay = kind === 'payable';
    var docs = (db.records[kind] || []).filter(function (r) {
      return r.status !== '已作废' && (!party || partyOf(r) === party) && (!to || String(r.date || '').slice(0, 7) <= to);
    }).sort(function (a, b) { return String(a.date || '') < String(b.date || '') ? -1 : 1; });
    // 冲销落地月份：settledBy 里的 at 是 v16 之后才有的；老数据和演示数据只有 collect 单号，
    // 就顺着单号找那张收款/付款单的日期，再退回单据自身月份（保证五段式恒闭合）。
    var collectMon = {};
    (db.records[kind === 'payable' ? 'pay' : 'collect'] || []).forEach(function (c) {
      collectMon[c.id] = String(c.date || '').slice(0, 7);
    });
    function settleMonthOf(x, docDate) {
      var at = String(x.at || '').slice(0, 7);
      if (at) return at;
      if (x.collect && collectMon[x.collect]) return collectMon[x.collect];
      return String(docDate || '').slice(0, 7);
    }
    var opening = 0, added = 0, cash = 0, rows = [];
    docs.forEach(function (r) {
      var m = String(r.date || '').slice(0, 7);
      var amt = round2(+r.amount || 0);
      var settledIn = 0, settledBefore = 0;
      (r.settledBy || []).forEach(function (x) {
        var at = settleMonthOf(x, r.date);
        var a = round2(+x.amt || 0);
        if (from && at < from) settledBefore = round2(settledBefore + a);
        else if ((!from || at >= from) && at <= to) settledIn = round2(settledIn + a);
      });
      // 没有 settledBy 明细的老数据：用 openAmt 反推（截止到 to 的已收）
      if (!(r.settledBy || []).length) {
        var open = (r.openAmt == null) ? amt : round2(+r.openAmt || 0);
        var done = round2(Math.max(0, amt - open));
        if (from && m < from) { settledBefore = done; }
        else { settledIn = done; }
      }
      if (from && m < from) opening = round2(opening + amt - settledBefore);
      else if (m <= to) added = round2(added + amt);
      // 区间内的冲销都算「本期已收」，哪怕冲的是更早月份的单（否则期末对不上账面）
      cash = round2(cash + settledIn);
      // 截至期末的未结清额（历史期间不能用今天的 openAmt，否则账龄与期末对不上）
      var openAsOf = (r.settledBy || []).length
        ? round2(Math.max(0, amt - settledBefore - settledIn))
        : (r.openAmt == null ? amt : round2(+r.openAmt || 0));
      rows.push({
        date: r.date || '', month: m, title: r.title || '', amount: amt,
        cash: settledIn, open: (r.openAmt == null ? amt : round2(+r.openAmt || 0)),
        openAsOf: openAsOf, due: r.dueDate || '', id: r.id
      });
    });
    var closing = round2(opening + added - cash);
    // 账龄：按期末仍未结清的单据，以到期日（没填就用业务日期）分桶
    var aging = { notDue: 0, d30: 0, d60: 0, d90: 0, over90: 0 };
    rows.forEach(function (r) {
      var open = r.openAsOf;
      if (open <= 0.005) return;
      var base = r.due || r.date || '';
      var days = base ? Math.floor((new Date(to + '-28T00:00:00') - new Date(String(base).slice(0, 10) + 'T00:00:00')) / 86400000) : 0;
      if (!base || days <= 0) aging.notDue = round2(aging.notDue + open);
      else if (days <= 30) aging.d30 = round2(aging.d30 + open);
      else if (days <= 60) aging.d60 = round2(aging.d60 + open);
      else if (days <= 90) aging.d90 = round2(aging.d90 + open);
      else aging.over90 = round2(aging.over90 + open);
    });
    return {
      party: party || '', kind: kind, isPay: isPay, from: from, to: to,
      opening: opening, added: added, cash: cash, closing: closing,
      count: rows.length, rows: rows, aging: aging
    };
  }

  function importArAp(kind, rows, opt) {
    dropIndex();
    opt = opt || {};
    var res = { matched: 0, updated: 0, created: 0, skipped: 0, totalOpen: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    var arr = db.records[kind] || (db.records[kind] = []);
    var byId = {};
    arr.forEach(function (r) { byId[r.id] = r; });
    var isPay = kind === 'payable';
    // 对账差额从哪个月开始生效：默认算到「当前账期」（最近一个有数据的月份）
    var cutMonth = opt.month || latestMonth() || '';
    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      function get(names) {
        for (var j = 0; j < names.length; j++) {
          var idx = head.indexOf(names[j]);
          if (idx >= 0) return row[idx];
        }
        // 再按前缀模糊匹配一次（导入的表格列名常带括号说明）
        for (var q = 0; q < names.length; q++) {
          for (var h = 0; h < head.length; h++) {
            if (head[h] && head[h].indexOf(names[q]) === 0) return row[h];
          }
        }
        return '';
      }
      var id = String(get(['单据ID', '单据Id', 'ID']) || '').trim();
      var name = String(get(isPay ? ['供应商', '往来单位', '业务对象'] : ['客户', '往来单位', '业务对象']) || '').trim();
      var date = normDate(get(['业务日期', '日期']));
      var title = String(get(['业务事项', '摘要', '事项']) || '').trim();
      var amtIn = numOf(get(['单据金额', '金额', '原金额']));
      var openIn = numOf(get(['对账未付金额', '对账未收金额', '未付余额', '未收余额', '未结金额', '对账金额']));
      if (!isFinite(openIn)) { res.errors.push('第 ' + ln + ' 行：对账余额无法识别'); return; }
      if (openIn < 0) { res.errors.push('第 ' + ln + ' 行：对账余额不能为负'); return; }
      var rec = id ? byId[id] : null;
      if (!rec && name && isFinite(amtIn)) {
        var cands = arr.filter(function (r) {
          if (r.status === '已作废') return false;
          if (arApName(kind, r) !== name) return false;
          if (Math.abs((+r.amount || 0) - amtIn) > 0.005) return false;
          if (date && String(r.date || '') !== date) return false;
          return true;
        });
        if (!cands.length && !date) {
          cands = arr.filter(function (r) {
            if (r.status === '已作废') return false;
            return arApName(kind, r) === name && Math.abs((+r.amount || 0) - amtIn) <= 0.005;
          });
        }
        rec = cands[0];
      }
      if (rec) {
        res.matched++;
        if (isFinite(amtIn) && amtIn > 0.005 && Math.abs((+rec.amount || 0) - amtIn) > 0.005) {
          rec.amount = round2(amtIn);
        }
        var total = round2(+rec.amount || 0);
        if (openIn > total + 0.005) {
          // 对账余额比单据金额还大，说明单据金额本身记错了，按对账金额为准
          rec.amount = round2(openIn);
          total = rec.amount;
        }
        rec.openAmt = round2(openIn);
        rec.settleAt = cutMonth;
        if (isPay) rec.paid = round2(Math.max(0, total - openIn));
        if (openIn <= 0.005) { rec.openAmt = 0; if (rec.status !== '已作废') rec.status = '已完成'; }
        else if (rec.status === '已完成') rec.status = '处理中';
        res.updated++;
        res.totalOpen = round2(res.totalOpen + openIn);
      } else {
        if (opt.create === false) { res.skipped++; return; }
        if (!name) { res.errors.push('第 ' + ln + ' 行：缺往来单位，无法新建挂账单'); return; }
        var amtNew = (isFinite(amtIn) && amtIn > 0.005) ? amtIn : openIn;
        if (openIn > amtNew + 0.005) amtNew = openIn;
        var nr = {
          id: newId(kind), date: date || (opt.month ? opt.month + '-01' : (DATA_END + '-01')),
          month: (date || (opt.month ? opt.month + '-01' : DATA_END + '-01')).slice(0, 7),
          title: title || ('对账挂账 · ' + name),
          party: name, dim: (db.dims[kind] || ['其他'])[0],
          amount: round2(amtNew), openAmt: round2(openIn), status: openIn <= 0.005 ? '已完成' : '处理中',
          init: true
        };
        if (openIn < amtNew - 0.005) nr.settleAt = cutMonth;
        if (isPay) { nr.supplier = name; nr.paid = round2(Math.max(0, amtNew - openIn)); }
        else { nr.customer = name; }
        arr.push(nr);
        byId[nr.id] = nr;
        res.created++;
        res.totalOpen = round2(res.totalOpen + openIn);
      }
    });
    if (res.updated || res.created) {
      rebuildRecvPaySeries();
      rebuildMonths();
      logAudit('arap', kind, null, {
        note: '对账导入：匹配 ' + res.matched + ' 条，更新 ' + res.updated + ' 条，新建 ' + res.created + ' 条，期末未结 ' + num(res.totalOpen)
      });
      save(true);
    }
    return res;
  }


  /* 月度对账：一行一个客户/供应商，两列金额 ——
     「本期应收/应付」按对账金额建单据，「本期实收/实付」按实际收付金额建收款/付款并自动冲销，
     两者之差自然留在未结余额里（客户少付、暂未付都看得见）。 */
  /* v79：这个月是不是已经用「月度对账」导过了 —— 导入前先问一句，
     让人知道「再导一遍不会算两遍、但也不会有新数据」，而不是导完才发现全是重复。 */
  function monthlyReconDone(kind, month) {
    kind = kind === 'payable' ? 'payable' : 'receivable';
    month = month || '';
    var out = { kind: kind, month: month, count: 0, parties: [], amount: 0 };
    if (!/^\d{4}-\d{2}$/.test(month)) return out;
    (db.records[kind] || []).forEach(function (r) {
      var hit = (r.src === 'monthlyRecon' && r.stmtMonth === month) ||
        (r.title === '月度对账 · ' + month + ' · ' + r.party);
      if (!hit) return;
      out.count++;
      out.amount = round2(out.amount + (+r.amount || 0));
      if (out.parties.indexOf(r.party) < 0) out.parties.push(r.party);
    });
    return out;
  }

  function importMonthlyRecon(kind, rows, opt) {
    dropIndex();
    opt = opt || {};
    var isPay = kind === 'payable';
    var res = { lines: 0, ar: 0, cash: 0, arTotal: 0, cashTotal: 0, gap: 0, created: [], pays: [], errors: [], detail: [], skipped: 0 };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    function findCol(names) {
      for (var i = 0; i < names.length; i++) {
        for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
      }
      for (var q = 0; q < names.length; q++) {
        for (var h = 0; h < head.length; h++) if (head[h] && head[h].indexOf(names[q]) === 0) return h;
      }
      return -1;
    }
    var cName = findCol(isPay ? ['供应商', '往来单位', '单位名称', '客户'] : ['客户', '往来单位', '单位名称', '供应商']);
    var cAr = findCol(isPay ? ['本期应付', '应付金额', '本期金额', '对账金额', '金额'] : ['本期应收', '应收金额', '本期金额', '对账金额', '金额']);
    var cCash = findCol(isPay ? ['本期实付', '实付金额', '实际付款', '实际支付', '已付金额'] : ['本期实收', '实收金额', '实际收款', '实际收到', '已收金额']);
    var cDate = findCol(['业务日期', '日期']);
    var cDue = findCol(['约定回款日', '约定付款日', '到期日']);
    if (cName < 0) return { errors: ['表头里找不到「' + (isPay ? '供应商' : '客户') + '」列'], lines: 0, ar: 0, cash: 0, arTotal: 0, cashTotal: 0, gap: 0, created: [], pays: [] };
    if (cAr < 0 && cCash < 0) return { errors: ['表头里找不到「本期应收/应付」或「本期实收/实付」列'], lines: 0, ar: 0, cash: 0, arTotal: 0, cashTotal: 0, gap: 0, created: [], pays: [] };
    var month = opt.month || latestMonth() || '';
    var baseDate = opt.date || (month ? month + '-28' : (DATA_END + '-28'));

    /* v79：重复导入保护。
       同一份月度对账表再导一次，以前会再建一遍应收单、再记一遍回款和资金流水 ——
       应收直接翻倍，而且表面上完全看不出来（标题一样、日期一样、状态一样）。
       这里按「这个月 · 这一家 · 这个金额」查已有数据，逐部分比对：
         · 应收部分：已有一张同额单据 → 跳过；已有但金额不同 → 也跳过并说明，避免同一家挂两张
         · 回款部分：已有同额回款 / 资金流水 → 跳过
       opt.force = true 时不查重（用户明确要重导时用）。 */
    var prevAr = {}, prevCash = {};
    if (!opt.force) {
      (db.records[kind] || []).forEach(function (r) {
        var hit = (r.src === 'monthlyRecon' && r.stmtMonth === month) ||
          (r.title === '月度对账 · ' + month + ' · ' + r.party);
        if (!hit) return;
        (prevAr[r.party] = prevAr[r.party] || []).push(round2(+r.amount || 0));
      });
      ['collect', 'fund'].forEach(function (fk) {
        (db.records[fk] || []).forEach(function (r) {
          var hit = (r.src === 'monthlyRecon' && r.stmtMonth === month) ||
            (r.title === (isPay ? '付款' : '回款') + ' · ' + month + ' · ' + r.party);
          if (!hit) return;
          (prevCash[r.party] = prevCash[r.party] || []).push(round2(+r.amount || 0));
        });
      });
    }
    res.dup = 0; res.dupRows = [];
    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      // v43：整行都空（模板里预留的空白行）直接跳过，不报「缺名称」——
      // 模板现在会预留 5 行空白给人填新客户，报错会把真错误淹掉。
      var allBlank = row.every(function (c) { return String(c == null ? '' : c).trim() === ''; });
      if (allBlank) { res.skipped = (res.skipped || 0) + 1; return; }
      var name = String(row[cName] == null ? '' : row[cName]).trim();
      if (!name) { res.errors.push('第 ' + ln + ' 行：缺' + (isPay ? '供应商' : '客户') + '名称'); return; }
      var arAmt = cAr >= 0 ? numOf(row[cAr]) : 0;
      var cashAmt = cCash >= 0 ? numOf(row[cCash]) : 0;
      if (!isFinite(arAmt)) arAmt = 0;
      if (!isFinite(cashAmt)) cashAmt = 0;
      // v43：没填金额的行是「这家这个月没对账」，不是错误。以前会累计成一条错误，
      // 模板预填 70 家客户名之后会冒出 70 条「应收和实收都为空」的错误，把真正的错误淹掉。
      if (arAmt <= 0 && cashAmt <= 0) { res.skipped = (res.skipped || 0) + 1; return; }
      var date = (cDate >= 0 ? normMonthDate(row[cDate], month) : '') || baseDate;
      var due = cDue >= 0 ? normMonthDate(row[cDue], month) : '';
      res.lines++;
      var dLine = { name: name, ar: round2(arAmt), cash: round2(cashAmt), diff: round2(arAmt - cashAmt), date: date };
      res.detail.push(dLine);
      var pa = prevAr[name] || [];
      if (arAmt > 0 && pa.indexOf(round2(arAmt)) >= 0) {
        // 同额已在：这就是重复导入，跳过，不建第二张
        res.dup++;
        res.dupRows.push({ line: ln, name: name, why: '本月已有同额' + (isPay ? '应付' : '应收') + '单' });
      } else if (arAmt > 0 && pa.length) {
        // 金额不同：同一家本月已有月度对账单，再建一张就是两张并存
        res.dup++;
        res.dupRows.push({ line: ln, name: name, why: '本月已有' + (isPay ? '应付' : '应收') + '单 ' + num(pa[0]) + '，本次 ' + num(arAmt) + ' 不同' });
      } else if (arAmt > 0) {
        var doc = {
          date: date, title: '月度对账 · ' + month + ' · ' + name, party: name,
          src: 'monthlyRecon', stmtMonth: month,
          dim: (db.dims[kind] || ['其他'])[0], amount: round2(arAmt), openAmt: round2(arAmt), status: '处理中'
        };
        if (isPay) { doc.supplier = name; doc.paid = 0; } else { doc.customer = name; }
        if (due) doc.dueDate = due;
        var saved = addRecord(kind, doc, { batch: true, silent: true, noUndo: true });
        if (!saved) res.errors.push('第 ' + ln + ' 行：' + date.slice(0, 7) + ' 已关账，' + (isPay ? '应付' : '应收') + '未建');
        else { res.created.push({ mod: kind, rec: JSON.parse(JSON.stringify(saved)) }); res.ar++; res.arTotal = round2(res.arTotal + arAmt); }
      }
      var pc = prevCash[name] || [];
      if (cashAmt > 0 && pc.indexOf(round2(cashAmt)) >= 0) {
        // 同额回款/付款已记过：钱不能再记一遍，连环冲销也要停手
        res.dup++;
        res.dupRows.push({ line: ln, name: name, why: '本月已有同额' + (isPay ? '付款' : '回款') });
      } else if (cashAmt > 0) {
        if (isPay) {
          var pr = payPayable(cashAmt, name);
          if (pr && pr.applied && pr.applied.length) res.pays = res.pays.concat(pr.applied);
          res.cash++; res.cashTotal = round2(res.cashTotal + cashAmt);
        } else {
          var c = addRecord('collect', {
            date: date, title: '回款 · ' + month + ' · ' + name, party: name,
            amount: round2(cashAmt), recovered: round2(cashAmt), status: '已完成'
          }, { batch: true, silent: true, noUndo: true });
          if (!c) res.errors.push('第 ' + ln + ' 行：' + date.slice(0, 7) + ' 已关账，回款未记');
          else { res.created.push({ mod: 'collect', rec: JSON.parse(JSON.stringify(c)) }); res.cash++; res.cashTotal = round2(res.cashTotal + cashAmt); }
        }
        var f = addRecord('fund', {
          date: date, title: (isPay ? '付款 · ' : '回款 · ') + month + ' · ' + name, party: name,
          dim: isPay ? '流出' : '流入', amount: round2(cashAmt), status: '已完成', account: '基本户', cashFlow: '经营'
        }, { batch: true, silent: true, noUndo: true });
        if (f) res.created.push({ mod: 'fund', rec: JSON.parse(JSON.stringify(f)) });
      }
    });
    res.gap = round2(res.arTotal - res.cashTotal);
    res.detail.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
    if (res.created.length || res.pays.length) {
      pushUndo({ type: 'monthlyRecon', created: res.created, pays: res.pays, label: '月度对账导入' });
      // v78：应收/应付/收款单都走 batch，逐条重算被跳过 —— 一次补齐（含回款重算与落盘）。
      afterBatch();
      logAudit('arap', kind, null, {
        note: '月度对账导入：' + res.lines + ' 行，' + (isPay ? '应付' : '应收') + ' ' + num(res.arTotal) + '，' + (isPay ? '实付' : '实收') + ' ' + num(res.cashTotal)
      });
      save(true);
    }
    return res;
  }

  /* 期初挂账：一行一个客户/供应商（客户 / 金额 / 约定回款日），直接生成 init 挂账单。
     期初应收应付的真身就是这些 init 单据（见 openingLegacy），所以按客户导入才是正路。 */
  // ---- v61：期初余额模板包（新开账套一次导完：货币资金 + 应收 + 应付 + 固定资产）----
  var OPENING_PACK = {
    money: ['货币资金', '现金及银行存款', '现金银行', '资金'],
    receivable: ['应收', '应收期初', '客户', '期初应收'],
    payable: ['应付', '应付期初', '供应商', '期初应付'],
    fixed: ['固定资产', '设备', '期初固定资产']
  };
  var OPENING_HEAD = {
    money: ['账户', '金额', '备注'],
    receivable: ['客户', '金额', '约定回款日', '备注'],
    payable: ['供应商', '金额', '约定付款日', '备注'],
    fixed: ['资产名称', '原值', '累计折旧', '备注']
  };
  function openingSheetKind(name) {
    var n = String(name == null ? '' : name).replace(/\s/g, '');
    var hit = '';
    Object.keys(OPENING_PACK).forEach(function (k) {
      if (hit) return;
      OPENING_PACK[k].forEach(function (w) { if (!hit && n.indexOf(w) >= 0) hit = k; });
    });
    return hit;
  }
  function openingPackAoaToRows(sheets) {
    return (sheets || []).map(function (sh) {
      var kind = openingSheetKind(sh.name);
      return { name: sh.name, kind: kind, aoa: sh.aoa || [] };
    }).filter(function (x) { return !!x.kind; });
  }
  /* 一次导完期初：货币资金/固定资产 → opening 数字；应收/应付 → 按往来单位挂账。
     dry 只预览不动库。 */
  function importOpeningPack(sheets, opt) {
    dropIndex();
    opt = opt || {};
    var res = { ok: true, dry: !!opt.dry, sheets: [], applied: [], errors: [],
      money: { accounts: [], total: 0 }, fixed: { orig: 0, dep: 0, items: 0 },
      recv: { created: 0, skipped: 0, total: 0, errors: [] },
      pay: { created: 0, skipped: 0, total: 0, errors: [] } };
    var rows = openingPackAoaToRows(sheets);
    if (!rows.length) {
      res.ok = false;
      res.errors.push('没认出一张能导的表：sheet 名要含「货币资金 / 应收 / 应付 / 固定资产」之一');
      return res;
    }
    var bookStart = String((db.meta && db.meta.bookStart) || MONTH_START || '').slice(0, 7);
    rows.forEach(function (sh) {
      var aoa = sh.aoa || [];
      var head = (aoa[0] || []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
      function col(names) {
        for (var i = 0; i < names.length; i++) for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
        for (var q = 0; q < names.length; q++) for (var h = 0; h < head.length; h++) if (head[h] && head[h].indexOf(names[q]) === 0) return h;
        return -1;
      }
      var label = { money: '货币资金', receivable: '应收', payable: '应付', fixed: '固定资产' }[sh.kind];
      var stat = { name: sh.name, kind: sh.kind, label: label, rows: Math.max(0, aoa.length - 1), ok: true };
      if (sh.kind === 'money') {
        var cAcc = col(['账户', '开户行', '名称', '账号']), cAmt = col(['金额', '期初余额', '余额']);
        if (cAmt < 0) { stat.ok = false; res.errors.push('「' + sh.name + '」找不到「金额」列'); }
        else {
          for (var i = 1; i < aoa.length; i++) {
            var r = aoa[i] || [];
            var acc = String(r[cAcc >= 0 ? cAcc : 0] == null ? '' : r[cAcc >= 0 ? cAcc : 0]).trim();
            var amt = numOf(r[cAmt]);
            if (!acc && !(amt > 0)) continue;
            res.money.accounts.push({ name: acc || ('账户' + i), amount: round2(amt) });
            res.money.total = round2(res.money.total + amt);
          }
        }
      } else if (sh.kind === 'fixed') {
        var cName = col(['资产名称', '名称', '设备']), cOrig = col(['原值', '金额', '买入价']), cDep = col(['累计折旧', '已折旧', '折旧']);
        if (cOrig < 0) { stat.ok = false; res.errors.push('「' + sh.name + '」找不到「原值」列'); }
        else {
          for (var j2 = 1; j2 < aoa.length; j2++) {
            var r2 = aoa[j2] || [];
            var nm = String(r2[cName >= 0 ? cName : 0] == null ? '' : r2[cName >= 0 ? cName : 0]).trim();
            var ov = numOf(r2[cOrig]);
            var dv = cDep >= 0 ? numOf(r2[cDep]) : 0;
            if (!nm && !(ov > 0)) continue;
            res.fixed.orig = round2(res.fixed.orig + ov);
            res.fixed.dep = round2(res.fixed.dep + dv);
            res.fixed.items++;
          }
        }
      } else {
        // 应收 / 应付：交给按往来单位挂账的老逻辑，保证期初挂账单据一致
        var kind = sh.kind;
        if (opt.dry) {
          var cA = col(['金额', '对账金额', '期初金额', '余额']);
          var cN = col(kind === 'payable' ? ['供应商', '往来单位', '客户'] : ['客户', '往来单位', '供应商']);
          var cnt = 0, sum = 0;
          for (var i2 = 1; i2 < aoa.length; i2++) {
            var rr = aoa[i2] || [];
            var nm2 = String(rr[cN >= 0 ? cN : 0] == null ? '' : rr[cN >= 0 ? cN : 0]).trim();
            var av = cA >= 0 ? numOf(rr[cA]) : 0;
            if (!nm2 || !(av > 0.005)) continue;
            cnt++; sum = round2(sum + av);
          }
          if (kind === 'receivable') { res.recv.created = cnt; res.recv.total = sum; }
          else { res.pay.created = cnt; res.pay.total = sum; }
        } else {
          var got = importPartyOpening(kind, aoa, { month: bookStart });
          var tgt = kind === 'receivable' ? res.recv : res.pay;
          tgt.created = got.created || 0;
          tgt.skipped = got.skipped || 0;
          tgt.total = round2(got.total || 0);
          tgt.errors = got.errors || [];
          if (tgt.errors && tgt.errors.length) res.errors = res.errors.concat(tgt.errors);
        }
      }
      res.sheets.push(stat);
    });
    if (!opt.dry) {
      var patch = {};
      if (res.money.accounts.length) { patch.cash = res.money.total; patch.bank = res.money.total; }
      if (res.fixed.items) { patch.assetOrig = res.fixed.orig; patch.assetDep = res.fixed.dep; }
      if (Object.keys(patch).length) setOpening(patch);
      if (res.recv.created || res.pay.created) {
        // 按客户/供应商挂账之后，原来那张「期初往来」汇总挂账单必须撤掉，
        // 否则期初 = 汇总单 + 各家挂账，两边加起来翻倍（实测 76 万 + 7 万 = 83 万）。
        ['receivable', 'payable'].forEach(function (k) {
          var agg = k === 'receivable' ? 'init-recv' : 'init-pay';
          db.records[k] = (db.records[k] || []).filter(function (r) { return r.id !== agg; });
        });
        var recvSum = 0, paySum = 0;
        (db.records.receivable || []).forEach(function (r) { if (r.init && r.status !== '已作废') recvSum += +r.openAmt || 0; });
        (db.records.payable || []).forEach(function (r) { if (r.init && r.status !== '已作废') paySum += +r.openAmt || 0; });
        // 直接写 opening，不走 setOpening：那条路会再补一张汇总挂账单，又翻倍
        db.opening = db.opening || {};
        db.opening.receivable = round2(recvSum);
        db.opening.payable = round2(paySum);
      }
      rebuildRecvPaySeries();
      save(true);
      logAudit('import', 'openingPack', null, { note: '期初模板导入：货币资金 ' + res.money.total + '（' + res.money.accounts.length +
        ' 个账户）、应收 ' + res.recv.created + ' 家 ' + res.recv.total + '、应付 ' + res.pay.created + ' 家 ' + res.pay.total +
        '、固定资产原值 ' + res.fixed.orig });
    }
    res.applied.push('货币资金 ' + res.money.accounts.length + ' 个账户，合计 ' + res.money.total);
    res.applied.push('应收 ' + res.recv.created + ' 家，合计 ' + res.recv.total);
    res.applied.push('应付 ' + res.pay.created + ' 家，合计 ' + res.pay.total);
    if (res.fixed.items) res.applied.push('固定资产 ' + res.fixed.items + ' 项，原值 ' + res.fixed.orig + '，累计折旧 ' + res.fixed.dep);
    return res;
  }

  function importPartyOpening(kind, rows, opt) {
    dropIndex();
    opt = opt || {};
    var isPay = kind === 'payable';
    var res = { created: 0, skipped: 0, total: 0, errors: [] };
    var head = (rows && rows[0] ? rows[0] : []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
    function findCol(names) {
      for (var i = 0; i < names.length; i++) {
        for (var j = 0; j < head.length; j++) if (head[j] === names[i]) return j;
      }
      for (var q = 0; q < names.length; q++) {
        for (var h = 0; h < head.length; h++) if (head[h] && head[h].indexOf(names[q]) === 0) return h;
      }
      return -1;
    }
    var cName = findCol(isPay ? ['供应商', '往来单位', '单位名称', '客户'] : ['客户', '往来单位', '单位名称', '供应商']);
    var cAmt = findCol(['对账金额', '期初金额', '金额', '余额', '未收金额', '未付金额']);
    var cDue = findCol(['约定回款日', '约定日期', '到期日']);
    if (cName < 0) return { created: 0, total: 0, errors: ['第一行表头里找不到「' + (isPay ? '供应商' : '客户') + '」列'] };
    if (cAmt < 0) return { created: 0, total: 0, errors: ['第一行表头里找不到「金额」列'] };
    var arr = db.records[kind] || (db.records[kind] = []);
    // 期初挂账落在建账日（没有就用传入月份 1 号）：账龄从这天起算
    var bsd = String((db.meta && db.meta.bookStart) || '').slice(0, 10);
    var date0 = opt.date || (/^\d{4}-\d{2}-\d{2}$/.test(bsd) ? bsd : (opt.month ? opt.month + '-01' : (DATA_END + '-01')));
    var exists = {};
    arr.forEach(function (r) { if (r.init && r.status !== '已作废') exists[arApName(kind, r)] = 1; });
    (rows || []).slice(1).forEach(function (row, i) {
      if (!row || !row.length) return;
      var ln = i + 2;
      var name = String(row[cName] == null ? '' : row[cName]).trim();
      if (!name) return;
      var amt = numOf(row[cAmt]);
      if (!isFinite(amt) || amt <= 0.005) { res.skipped++; return; }
      if (exists[name]) {
        res.skipped++;
        res.errors.push('第 ' + ln + ' 行「' + name + '」已有期初挂账，跳过（改金额请用应收/应付对账表导入）');
        return;
      }
      var due = cDue >= 0 ? normDate(row[cDue]) : '';
      var rec = {
        id: newId(kind), date: date0, month: date0.slice(0, 7),
        title: '期初挂账 · ' + name, party: name, dim: (db.dims[kind] || ['其他'])[0],
        amount: round2(amt), openAmt: round2(amt), status: '处理中', init: true
      };
      if (due) rec.dueDate = due;
      if (isPay) { rec.supplier = name; rec.paid = 0; } else { rec.customer = name; }
      arr.push(rec);
      exists[name] = 1;
      res.created++;
      res.total = round2(res.total + amt);
    });
    if (res.created) {
      rebuildRecvPaySeries();
      rebuildMonths();
      logAudit('arap', kind, null, { note: '期初挂账导入 ' + res.created + ' 个' + (isPay ? '供应商' : '客户') + '，合计 ' + num(res.total) });
      save(true);
    }
    return res;
  }

  /* ---------- 导出 JSON / 导入 ---------- */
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
    if (!obj || !obj.data || !obj.data.records) throw new Error('备份文件格式不正确');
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
    util: { num: num, money: money, wan: wan, pct: pct, signed: signed, mLabel: mLabel, mShort: mShort, mShift: mShift, mIdx: mIdx, mYear: mYear, statusCls: statusCls, clamp: clamp, daysInMonth: daysInMonth },
    modules: mods, allModules: function () { return MODULES; }, modmap: MODMAP, moduleName: moduleName, navList: navList,
    navGroups: navGroups, toolGroups: toolGroups, navCounts: navCounts,
    todoSummary: todoSummary, comboFields: comboFields,
    monthCoverage: monthCoverage, findDuplicate: findDuplicate, partyOf: partyOf,
    isNavOpen: isNavOpen, setNavOpen: setNavOpen, toggleNavGroup: toggleNavGroup,
    navOpenAll: navOpenAll, navGroupOf: navGroupOf, navTools: function () { return NAV_TOOLS; },
    records: records, monthly: monthly, total: total, sum: sum, opIncome: opIncome, opExpense: opExpense,
    kpi: kpi, trend: trend, structure: structure, flowNodes: flowNodes, stats: stats,
    balanceOf: balanceOf, openBook: openBook, cumulativeOpen: cumulativeOpen,
    lastClosedBlock: lastClosedBlock, clearClosedBlock: clearClosedBlock, guardClosed: guardClosed,
    partyBook: partyBook, partySuggest: partySuggest, partyMerge: partyMerge,
    ownerBook: ownerBook, ownerSuggest: ownerSuggest, ownerMerge: ownerMerge, ownerOptions: ownerOptions, ownerKeyOfName: ownerKeyOfName, normParty: normParty,
    traceOf: traceOf,
    searchAll: searchAll,
    addAttach: addAttach, delAttach: delAttach, allAttachIds: allAttachIds,
    attachPrefix: attachPrefix, newAttachId: newAttachId, attachIdsOf: attachIdsOf, trashedAttachIds: trashedAttachIds,
    setFileHook: setFileHook, remapAttachIds: remapAttachIds, takeImportFiles: takeImportFiles,
    storageUsage: storageUsage, yearSlice: yearSlice, yearCount: yearCount,
    dataFingerprint: dataFingerprint, yearFacts: yearFacts, archiveList: archiveList, archiveOfYear: archiveOfYear, archiveAdd: archiveAdd, archiveLog: archiveLog, archiveGaps: archiveGaps, archiveVerify: archiveVerify, multiYearSlice: multiYearSlice, attachCountOfYear: attachCountOfYear, purgeYear: purgeYear, lastPurgeInfo: lastPurgeInfo, dropIndex: dropIndex,
    books: books, bookId: bookId, bookKey: bookKey, switchBook: switchBook, newBook: newBook, renameBook: renameBook, deleteBook: deleteBook, copyBook: copyBook,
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
    moduleEnabled: moduleEnabled, setModuleEnabled: setModuleEnabled, enabledModules: enabledModules, disabledModules: disabledModules,
    depreciationSchedule: depreciationSchedule, disposeAsset: disposeAsset, undispose: undispose, disposalOf: disposalOf, assetAccum: assetAccum, disposalSplit: disposalSplit, assetLabel: assetLabel,
    mode: mode, setMode: setMode, modeInfo: modeInfo, toolEnabled: toolEnabled, btnEnabled: btnEnabled, modulePresets: function () { return MODULE_PRESETS.map(function (p) { return { k: p.k, name: p.name, sub: p.sub }; }); }, applyModulePreset: applyModulePreset,
    exportData: exportData, importData: importData, resetAll: resetAll, resetModule: resetModule,
    budgets: function () { return db.budgets; }, setBudget: setBudget, setTarget: setTarget,
    targets: function () { return db.targets; },
    // v3 新增
    reload: reload, rebuildMonths: rebuildMonths, round2: round2,
    version: VERSION, migratedFromNewer: function () { return migratedFromNewer; },
    // 内部对账用：新老两版余额序列算法并排跑，unit 里逐月逐位比（正式功能不调用）
    _seriesSlow: function (d) { return computeRecvPaySeriesSlow(d || db); },
    _seriesCompare: function (d) {
      var fast = computeRecvPaySeries(d || db);
      var slow = computeRecvPaySeriesSlow(d || db);
      return { fast: fast, slow: slow };
    },
    auditLog: auditLog, takeAuditOverflow: takeAuditOverflow, auditKeepInfo: auditKeepInfo, setAuditKeep: setAuditKeep, undo: undo, canUndo: canUndo, undoLabel: undoLabel,
    undoHistory: undoHistory, clearUndo: function () { undoStack.length = 0; },
    incomeStatement: incomeStatement, balanceSheet: balanceSheet, cashFlow: cashFlow,
    incomeStatementRange: incomeStatementRange,
    taxSplit: taxSplit, vatSummary: vatSummary, billVsPurchase: billVsPurchase,
    noBillIncomeOf: noBillIncomeOf, noBillRateOf: noBillRateOf, setNoBillRate: setNoBillRate, setNoBillRateDefault: setNoBillRateDefault,
    noBillOn: noBillOn, setNoBillOn: setNoBillOn, noBillRateMap: noBillRateMap, vatNoBillImpact: vatNoBillImpact,
    genVatTax: genVatTax, certifyList: certifyList, certifyInvoice: certifyInvoice, certDaysLeft: certDaysLeft,
    parseRate: parseRate, rateText: rateText, splitGross: splitGross, priceBasis: priceBasis,
    rateSettings: rateSettings, setRateSettings: setRateSettings, partyTaxRate: partyTaxRate,
    isNoBillDoc: isNoBillDoc, linkInvoice: linkInvoice, redInvoice: redInvoice, ticketBookDiff: ticketBookDiff, transitOf: transitOf, setTransit: setTransit, transitList: transitList, materialRate: materialRate, stmtLedger: stmtLedger, stmtLedgerRows: stmtLedgerRows, invoiceVerified: invoiceVerified, invoiceTaxCheck: invoiceTaxCheck, accountBalance: accountBalance, citHint: citHint, vatYtd: vatYtd, srcSplit: srcSplit, partyInfoOf: partyInfoOf, setPartyInfo: setPartyInfo, noBillAll: noBillAll, isNoBill: isNoBill, setNoBill: setNoBill, expenseToPayable: expenseToPayable, taxKind: taxKind, invoiceDir: invoiceDir, collectedBasis: collectedBasis,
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
    claimFlow: claimFlow, unclaimFlow: unclaimFlow, claimPlan: claimPlan, claimApplyMany: claimApplyMany,
    claimHabits: claimHabits, claimHabitOf: claimHabitOf, forgetHabit: forgetHabit, habitKeyOf: habitKeyOf,
    flowTitleSuggest: flowTitleSuggest, flowTitleWithParty: flowTitleWithParty, closeCheck: closeCheck, closeActions: closeActions, dupPairs: dupPairs, originOf: originOf, stmtBookCheck: stmtBookCheck, dunningList: dunningList, logDunning: logDunning, promiseList: promiseList, chaseList: chaseList, payList: payList, payPlan: payPlan, payCalendar: payCalendar, payTermOf: payTermOf, payTermsAll: payTermsAll, setPayTerm: setPayTerm, custTermOf: custTermOf, custTermsAll: custTermsAll, setCustTerm: setCustTerm, claimTargets: claimTargets,
    unclaimedFlows: unclaimedFlows, claimSummary: claimSummary, flowClaims: flowClaims,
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
    operatorName: operatorName, setOperator: setOperator, snapKeyOf: snapKeyOf, snapIsRange: snapIsRange,
    budgetVersions: budgetVersions, budgetVersionNote: budgetVersionNote, ownerSnapCompare: ownerSnapCompare,
    budgetLookup: budgetLookup, todayLine: todayLine,
    partyTagOf: partyTagOf, setPartyTag: setPartyTag, partyTagValues: partyTagValues,
    partyTagSummary: partyTagSummary, partyProfile: partyProfile, PARTY_TAG_DIMS: PARTY_TAG_DIMS,
    onePager: onePager, bossSheet: bossSheet, dayBook: dayBook, noBillFact: noBillFact, citAddBack: citAddBack, taxProfile: taxProfile, taxSimple: taxSimple, ownerBudgetYoY: ownerBudgetYoY, ownerBudgetYoYRange: ownerBudgetYoYRange, dimSummary: dimSummary,
    ownerHeads: ownerHeads, ownerHead: ownerHead, setOwnerHead: setOwnerHead,
    ownerBudgetView: ownerBudgetView, ownerSnapDiff: ownerSnapDiff, ownerDetail: ownerDetail, budgetAutoRuleName: budgetAutoRuleName,
    quarterRange: quarterRange, ytdRange: ytdRange,
    yearClosed: yearClosed, yearProfit: yearProfit, yearNetProfit: yearNetProfit,
    yearEndClose: yearEndClose, yearEndReopen: yearEndReopen,
    isClosed: isClosed, closeMonth: closeMonth, reopenMonth: reopenMonth,
    reconcile: reconcile, reconcileCached: reconcileCached,
    incomeCollected: incomeCollected,
    collectedOf: collectedOf,
    syncCollected: syncCollected,
    syncCollectedAll: syncCollectedAll,
    syncCollectedEveryMonth: syncCollectedEveryMonth,
    afterBatch: afterBatch,
    autoComplete: autoComplete,
    storageInfo: storageInfo,
    allocateCollected: allocateCollected,
    opening: opening, setOpening: setOpening, openingValue: openingValue,
    importPartyOpening: importPartyOpening,
    latestMonth: latestMonth, bookInfo: bookInfo, initBook: initBook,
    // v11 新增：应收应付管理（统一账龄 / 到期分布 / 周转 / 坏账 / 迁徙 / 对账单 / 催收日历 / 净头寸）
    overdueInfo: overdueInfo, agingBuckets: agingBuckets, dueDistribution: dueDistribution,
    turnover: turnover, badDebtProvision: badDebtProvision, agingMigration: agingMigration,
    partyStatement: partyStatement, collectCalendar: collectCalendar, netPosition: netPosition,
    lastDataMonth: lastDataMonth, balanceSheetRange: balanceSheetRange,
    dueOpenInMonth: dueOpenInMonth, paidInMonth: paidInMonth,
    // v8 新增：期初 / 应收应付 按对账金额批量导入导出 + 实际收付联动
    openingRows: openingRows, importOpening: importOpening, openItems: function () { return OPEN_ITEMS.slice(); },
    arApRows: arApRows, stmtSections: stmtSections, importArAp: importArAp,
    partyKey: partyKey, aliasOf: aliasOf, aliases: aliases,
    aliasCountOf: function (name) { var t = normParty(name), n = 0; var al = aliases(); Object.keys(al).forEach(function (k) { if (al[k] === t) n++; }); return n; },
    basis: basis, basisLabel: basisLabel, setBasis: setBasis,
    billVsRevenue: billVsRevenue,
    importStatement: importStatement, stmtCheck: stmtCheck, stmtMonthEnd: stmtMonthEnd, stmtCarryRows: stmtCarryRows,
    shareholderSheet: shareholderSheet, shareholderExtras: shareholderExtras,
    agentDetails: agentDetails, moneyShort: moneyShort, pctShort: pctShort,
    nextThreeThings: nextThreeThings,
    bookName: function () { return (db.settings && db.settings.bookName) || (db.meta && db.meta.bookName) || ''; },
    importPack: importPack, PACK_SHEETS: PACK_SHEETS, packAoaToRows: packAoaToRows, packKindOf: packKindOf,
    importCashFlow: importCashFlow, cashRowsFromAoa: cashRowsFromAoa, cashDirOf: cashDirOf, CASH_HEAD: CASH_HEAD,
    importOpeningPack: importOpeningPack, openingPackAoaToRows: openingPackAoaToRows, openingSheetKind: openingSheetKind,
    OPENING_HEAD: OPENING_HEAD, OPENING_PACK: OPENING_PACK,
    syncActualFlow: syncActualFlow, removeActualFlow: removeActualFlow, actualFlowOf: actualFlowOf,
    // v14 新增：损益补齐 / 折旧计提
    pnlGap: pnlGap, pnlLinkStatus: pnlLinkStatus, linkPnl: linkPnl, unlinkPnl: unlinkPnl, linkPnlAll: linkPnlAll, linkPnlMany: linkPnlMany,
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
    payExpense: payExpense, budgetAlert: budgetAlert, bankMatch: bankMatch,
    budgetActual: budgetActual, budgetActualOf: budgetActualOf, budgetAutoActual: budgetAutoActual,
    forecastAccuracy: forecastAccuracy,
    // v4 新增：月结向导 / 收付款批量导入 / 常用单据模板
    wizardState: wizardState, wizardTick: wizardTick, wizardReset: wizardReset, wizardDefs: WIZ_DEF,
    batchDocImport: batchDocImport, docSig: docSig, normDate: normDate, parseAmt: parseAmt,
    templates: templates, addTemplate: addTemplate, removeTemplate: removeTemplate,
    useTemplate: useTemplate, recentCombos: recentCombos, partyOptions: partyOptions,
    settleInMonth: settleInMonth, payInMonth: payInMonth, applySettlement: applySettlement,
    settleFlat: settleFlat, settleDiff: settleDiff, diffBook: diffBook, diffSplit: diffSplit,
    taxLedger: taxLedger, newReceiptGuard: newReceiptGuard, settleBaseOf: settleBaseOf,
    diffSettings: diffSettings, setDiffSettings: setDiffSettings, undoDiff: undoDiff,
    settleTargets: settleTargets, flowBatch: flowBatch, smartMatch: smartMatch,
    statementBatches: statementBatches, undoStatementBatch: undoStatementBatch,
    rateOptions: rateOptions, setRateOptions: setRateOptions, contraSettle: contraSettle, contraCandidates: contraCandidates,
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
    _internal: { generateMonth: generateMonth, freshDB: freshDB, seedInto: seedInto }
  };
})();