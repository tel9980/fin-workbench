/* ============================================================
 * 财务工作台 — 界面层（app）
 * ============================================================ */
(function () {
  'use strict';

  var FB = window.FB;
  FB.init();

  /* ---------------- v21：外观配色（浅色 / 护眼米纸 / 夜间 / 跟随系统） ----------------
   * 主题只影响显示：CSS 里三处变量组（:root 浅色、html[data-theme="paper"]、html[data-theme="night"]），
   * 这里只负责把偏好落到 <html data-theme> 上。偏好存在本浏览器，不进账套数据。 */
  var THEME_KEY = 'FIN_WORKBENCH_THEME';
  var THEMES = [
    // 亮色家族：沿「底色深浅」一根轴排开，滑杆停在这 5 档（lv 即滑杆刻度）
    { k: 'day', name: '浅色', sub: '冷白绿，边界最清楚', lv: 0, sw: ['#f4f7f5', '#ffffff', '#14211c', '#2ea974', '#e8912f', '#3d8fd1'] },
    { k: 'paper-lite', name: '偏浅', sub: '比米纸淡一点，接近原来的浅色', lv: 1, sw: ['#f2f2ec', '#fdfcf9', '#222b24', '#379c70', '#d48e32', '#4c8ec3'] },
    { k: 'paper', name: '护眼米纸', sub: '暖米底、低蓝光，久看省眼（推荐）', lv: 2, sw: ['#efece3', '#faf8f2', '#2f342c', '#3f8f6b', '#8a6424', '#3f6f96'] },
    { k: 'paper-warm', name: '偏暖', sub: '米纸与羊皮纸之间', lv: 3, sw: ['#ece8db', '#f8f5ed', '#31362d', '#408c6b', '#bd8932', '#5a8daf'] },
    { k: 'parchment', name: '羊皮纸', sub: '最暖最深，连续记账几小时最舒服', lv: 4, sw: ['#e9e3d3', '#f6f2e7', '#33372e', '#40896a', '#b9862f', '#588aa8'] },
    // 三个特殊模式，不在这根轴上
    { k: 'night', name: '夜间', sub: '深色底不刺眼', sw: ['#0e1512', '#16201b', '#e6efea', '#2ea974', '#c08b35', '#5aa2d8'] },
    { k: 'auto', name: '跟随系统', sub: '系统深色则用夜间', sw: ['#efece3', '#0e1512', '#14211c', '#e6efea', '#2ea974', '#8a6424'] },
    { k: 'time', name: '按时间切换', sub: '白天米纸、入夜转夜间', sw: ['#efece3', '#faf8f2', '#0e1512', '#e6efea', '#3f8f6b', '#c08b35'] }
  ];
  var LIGHT_LEVELS = ['day', 'paper-lite', 'paper', 'paper-warm', 'parchment']; // 滑杆 0-4
  function levelOf(k) { return LIGHT_LEVELS.indexOf(k); }
  function themeOf(k) { return THEMES.filter(function (t) { return t.k === k; })[0] || null; }
  function systemDark() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
    catch (e) { return false; }
  }
  function themePref() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      if (themeOf(t)) return t;
    } catch (e) { /* 隐私模式读不到就用默认 */ }
    return 'paper';
  }
  // 按时间切换：夜间时段存本机（默认 19:00–07:00），跨零点也算区间内
  var NIGHT_KEY = 'FIN_WORKBENCH_NIGHT';
  function hm(t) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? (+m[1]) * 60 + (+m[2]) : -1; }
  function nightWindow() {
    var v = ''; try { v = localStorage.getItem(NIGHT_KEY) || ''; } catch (e) { /* 隐私模式 */ }
    var m = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(v);
    if (!m || hm(m[1]) < 0 || hm(m[2]) < 0) return { from: '19:00', to: '07:00' };
    return { from: m[1], to: m[2] };
  }
  function inNight() {
    var w = nightWindow(); var d = new Date(); var cur = d.getHours() * 60 + d.getMinutes();
    var a = hm(w.from), b = hm(w.to);
    if (a === b) return false;
    return a < b ? (cur >= a && cur < b) : (cur >= a || cur < b);   // 跨零点：19:00–07:00
  }
  function resolveTheme(p) {
    if (p === 'auto') return systemDark() ? 'night' : 'paper';
    if (p === 'time') return inNight() ? 'night' : 'paper';
    return p;
  }
  function applyTheme(p, persist) {
    var pref = p || themePref();
    var t = resolveTheme(pref);
    document.documentElement.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="color-scheme"]');
    if (m) m.setAttribute('content', t === 'night' ? 'dark' : 'light');
    if (persist) { try { localStorage.setItem(THEME_KEY, pref); } catch (e) { /* 存不下不影响本次 */ } }
    return t;
  }
  applyTheme();
  try {
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        if (themePref() === 'auto') applyTheme('auto');
      });
    }
  } catch (e) { /* 老浏览器不支持 addEventListener */ }
  // 「按时间切换」每分钟看一次：到点自动转夜间/米纸，不用刷新
  setInterval(function () { if (themePref() === 'time') applyTheme('time', false); }, 60000);

  var U = FB.util;

  /* P2-1：SheetJS 约 880KB，内嵌为纯文本，首次用到 Excel 功能时再 eval 加载 */
  var __XL = null;   // 加载过的 SheetJS 缓存在闭包里：内嵌节点用完会从 DOM 摘掉，再调 XL() 不能靠 window.XLSX
  function XL() {
    if (__XL) return __XL;
    if (window.XLSX) { __XL = window.XLSX; return __XL; }
    var el = document.getElementById('xlsx-gz') || document.getElementById('xlsx-b64');
    if (!el) throw new Error('Excel 组件缺失，请重新下载完整文件');
    var b64 = (el.textContent || el.innerHTML || '').replace(/\s+/g, '');
    if (!b64) throw new Error('Excel 组件为空，请重新下载完整文件');
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // P-1：内嵌的是 raw-deflate，先同步解压（解压后约 880KB 文本）
    var text;
    if (el.id === 'xlsx-gz') {
      if (typeof window.__inflate !== 'function') throw new Error('解压模块缺失，请重新下载完整文件');
      text = new TextDecoder('utf-8').decode(window.__inflate(bytes, 2 * 1024 * 1024));
    } else {
      text = new TextDecoder('utf-8').decode(bytes);
    }
    if (el.parentNode) el.parentNode.removeChild(el);
    (0, eval)(text);
    if (!window.XLSX) throw new Error('Excel 组件加载失败');
    __XL = window.XLSX;
    return __XL;
  }
  // E2（v23）：每页条数可选，0 = 全部显示；选择记在本机设置里
  var PAGE_SIZES = [10, 20, 50, 100, 0];
  function pageSizeInit(v) {
    if (v === '' || v == null) return 20;
    var n = +v;
    return PAGE_SIZES.indexOf(n) >= 0 ? n : 20;
  }
  /* v76：纸型选择器只改了每页行数，@page 仍是写死的 A4 —— 选 Letter / A5 打出来
     还是 A4，内容按 A5 排却被塞进 A4 纸里。这里按选择动态下发 @page 规则。
     后插入的 @page 规则会覆盖样式表里那条硬编码的 A4。 */
  function applyPrintSize() {
    var sz = { a4: 'A4', letter: 'Letter', a5: 'A5' }[ST.printSize] || 'A4';
    try {
      var el = document.getElementById('printPageRule');
      if (!el) {
        el = document.createElement('style');
        el.id = 'printPageRule';
        (document.head || document.body || document.documentElement).appendChild(el);
      }
      el.textContent = '@page{size:' + sz + ';margin:14mm}';
    } catch (e) { }
  }
  var __st0 = FB.settings() || {};
  var ST = {
    mod: __st0.lastMod || 'overview',
    month: __st0.lastMonth || FB.DATA_END,
    page: 1,
    size: pageSizeInit(__st0.pageSize),
    q: '',
    sort: { key: 'date', dir: -1 },
    sel: {},
    trendN: ([12, 24].indexOf(+__st0.trendN) >= 0) ? +__st0.trendN : 6,   // 趋势图看几个月
    printSize: __st0.printSize || 'a4',
    charts: [],
    chartMap: {}
  };
  applyPrintSize();          // v76：启动即按上次选的纸型下发 @page
  // 趋势区间切换（6 / 12 / 24 个月）——跨年比较就看 24 个月
  function trendSeg() {
    var n = ST.trendN || 6;
    return '<div class="seg" role="group" aria-label="趋势区间">' + [6, 12, 24].map(function (x) {
      return '<button class="seg-btn' + (x === n ? ' on' : '') + '" data-act="trendN" data-n="' + x +
        '" aria-pressed="' + (x === n) + '">' + x + ' 月</button>';
    }).join('') + '</div>';
  }

  // 上次停在哪个模块/月份，下次打开直接回去（存进 settings，随备份走）
  function rememberView() {
    var base = FB.settings() || {};
    if (base.lastMod === ST.mod && base.lastMonth === ST.month) return;
    FB.setSettings({ lastMod: ST.mod, lastMonth: ST.month }, true);   // v29：soft，走防抖
  }

  // 调试钩子：URL 带 #debug 时暴露内部状态，方便自动化测试直接驱动视图
  if (location.hash === '#debug') {
    window.__wb = {
      ST: ST, render: function () { render(); },
      go: function (m) { go(m); }, v: function () { return 1; },
      charts: function () {
        destroyCharts();
        if (ST.mod === 'overview') drawOverviewCharts(); else drawModuleCharts(MOD[ST.mod]);
      }
    };
  }

  var MOD = FB.modmap;
  /* v21：图表配色跟随主题 —— canvas 里拿不到 CSS 变量，所以在每次 render 前从 :root 现读一次。
     换主题、换护眼色板时图表不用另写一套。 */
  var C = {
    green: '#2ea974', greenDark: '#17694b', greenSoft: 'rgba(46,169,116,.18)',
    amber: '#e8912f', purple: '#7b6cf0', blue: '#3d8fd1', ink: '#16241f', muted: '#7d8f88', grid: '#e8efeb',
    // v21 图表 6 色（护眼版降饱和，相邻可辨）
    pal: ['#17694b', '#2ea974', '#8ed6b0', '#e8912f', '#c9b6f5', '#f0d3a8'],
    palSoft: '#b9e3cb'
  };
  function refreshChartColors() {
    try {
      var s = getComputedStyle(document.documentElement);
      var v = function (n, fb) { var x = (s.getPropertyValue(n) || '').trim(); return x || fb; };
      var rgb = v('--brand-rgb', '46,169,116');
      C.green = v('--green-400', C.green);
      C.greenDark = v('--green-600', C.greenDark);
      C.greenSoft = 'rgba(' + rgb + ',.18)';
      C.amber = v('--amber', C.amber);
      C.purple = v('--purple', C.purple);
      C.blue = v('--blue', C.blue);
      C.ink = v('--ink', C.ink);
      C.muted = v('--muted', C.muted);
      C.grid = v('--line-2', C.grid);
      C.pal = [v('--green-600', '#17694b'), v('--green-400', '#2ea974'), v('--green-300', '#8ed6b0'),
        v('--amber', '#e8912f'), v('--purple', '#c9b6f5'), '#f0d3a8'];
      C.palSoft = v('--green-100', C.palSoft);
    } catch (e) { /* 取不到就沿用上一次的值 */ }
  }

  /* ---------------- 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* v94：批量粘贴的预览。原来两处（收支批量、财务批量）都只给前 8 行，
     400 行粘贴等于后 392 行盲导。现在三档：前 50 行 / 展开全部 / 只看有问题的。
     模式记在 box 上，重新解析时保持住，不跳回「前 50 行」。 */
  function previewPager(box, cfg) {
    if (!box) return;
    var rows = cfg.rows || [];
    if (!rows.length) { box.innerHTML = cfg.empty || '<div class="fb-empty">还没有数据。</div>'; return; }
    var bad = [];
    rows.forEach(function (r, i) { if (cfg.bad(r)) bad.push(i); });
    var mode = box.__pvMode || 'head';
    if (mode === 'bad' && !bad.length) mode = 'head';
    var show;
    if (mode === 'all') show = rows.map(function (r, i) { return i; });
    else if (mode === 'bad') show = bad.slice();
    else show = rows.map(function (r, i) { return i; }).slice(0, 50);
    var keep = box.scrollTop;
    var body = show.map(function (i) {
      return '<tr class="' + (cfg.bad(rows[i]) ? 'bad' : '') + '">' + cfg.cell(rows[i], i) + '</tr>';
    }).join('');
    var shownTxt = mode === 'all' ? '全部 ' + rows.length + ' 行'
      : mode === 'bad' ? '有问题的 ' + bad.length + ' 行'
        : '前 ' + show.length + ' 行';
    box.innerHTML = '<div class="pv-bar"><span class="pv-count">读到 <b>' + rows.length + '</b> 行' +
      (bad.length ? '，其中 <b class="pv-bad">' + bad.length + '</b> 行有问题' : '') +
      ' · 显示' + shownTxt + (cfg.note ? '；' + cfg.note : '') + '</span>' +
      '<span class="pv-modes">' +
      '<button class="pv-m' + (mode === 'head' ? ' on' : '') + '" data-pvm="head">前 50 行</button>' +
      '<button class="pv-m' + (mode === 'all' ? ' on' : '') + '" data-pvm="all">展开全部</button>' +
      '<button class="pv-m' + (mode === 'bad' ? ' on' : '') + '" data-pvm="bad"' + (bad.length ? '' : ' disabled') +
      '>只看有问题的（' + bad.length + '）</button>' +
      '</span></div>' +
      '<div class="pv-scroll"><table' + (cfg.cls ? ' class="' + cfg.cls + '"' : '') + '><thead>' + cfg.head +
      '</thead><tbody>' + body + '</tbody></table></div>';
    var sc = box.querySelector('.pv-scroll');
    if (sc) sc.scrollTop = keep;
    Array.prototype.forEach.call(box.querySelectorAll('[data-pvm]'), function (b) {
      b.addEventListener('click', function () {
        box.__pvMode = b.getAttribute('data-pvm');
        previewPager(box, cfg);
      });
    });
  }

  function moneyFmt(n) {
    if (n == null || isNaN(n)) return '—';
    var neg = n < 0;
    return (neg ? '-¥' : '¥') + U.num(Math.abs(Math.round(n)));
  }
  function wanFmt(n) {
    var v = Math.abs(n || 0) / 10000;
    var s = v >= 100 ? U.num(v, 0) : U.num(v, v >= 10 ? 1 : 1);
    return (n < 0 ? '-' : '') + s + '万';
  }
  function fmtCell(f, r) {
    // 账龄 / 逾期天数：按日期实时算，不再用表里存的旧值
    if (f.k === 'ageDays' && (r.date || r.dueDate)) {
      var od = FB.overdueDays(r, ST.month);
      var ag = FB.ageDays(r, ST.month);
      var txt = (f.label.indexOf('逾期') >= 0) ? od : ag;
      return '<span class="num' + (od > 90 ? ' over-90' : od > 0 ? ' over' : '') + '">' + txt + '</span>';
    }
    var v = r[f.k];
    // 账龄 / 逾期天数不再读手填值，按日期实时算（P0-2）
    if (f.k === 'ageDays') {
      var kk = ST.mod;
      var dd = (kk === 'payable') ? FB.overdueDays(r, ST.month) : FB.ageDays(r, ST.month);
      var od = FB.overdueDays(r, ST.month);
      var cls = od > 90 ? 'over over90' : od > 0 ? 'over' : 'ok';
      return '<span class="num ' + cls + '">' + dd + (od > 0 ? '<i class="over-tag">逾期' + od + '</i>' : '') + '</span>';
    }
    if (f.k === 'linkedPnl') return pnlBadge(v);
    if (v === '' || v == null) return '<span class="dim">—</span>';
    if (f.k === 'status') return statusBadge(v);
    switch (f.type) {
      case 'money': return '<span class="num">' + moneyFmt(v) + '</span>';
      case 'number': return '<span class="num">' + U.num(v) + '</span>';
      case 'percent': return '<span class="num">' + U.num(v, 2) + '%</span>';
      case 'date': return esc(String(v).slice(0, 10));
      case 'select': return esc(v);
      default: return esc(v);
    }
  }
  function statusBadge(s) {
    return '<span class="status ' + U.statusCls(s) + '">' + esc(s) + '</span>';
  }
  // v15：损益联动状态 —— 让用户一眼看出这笔收入/费用有没有落点（资金 / 往来 / 未补）
  function pnlBadge(v) {
    if (v === 'fund') return '<span class="status ok">已补·资金</span>';
    if (v === 'arap') return '<span class="status warn">已补·往来</span>';
    if (v === 'manual') return '<span class="status">手工登记</span>';
    return '<span class="status dim">未补</span>';
  }
  function iconFor(tone) {
    var map = { green: 'green', amber: 'amber', purple: 'purple', blue: 'blue' };
    return map[tone] || 'green';
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  /* ---------------- 消息 ---------------- */
  var toastTimer;
  function toast(msg, type, opt) {
    var host = $('#toasts');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.setAttribute('role', type === 'err' ? 'alert' : 'status');
    var html = '<span class="toast-dot"></span><span>' + esc(msg) + '</span>';
    // v16：大额操作（一次补提几百条折旧）在提示条上给一个「撤销」，不用再回头找弹窗按钮
    if (opt && opt.action) html += '<button class="toast-act" type="button">' + esc(opt.action) + '</button>';
    el.innerHTML = html;
    host.appendChild(el);
    var life = (opt && opt.action) ? 8000 : 2400;
    if (opt && opt.action) {
      el.querySelector('.toast-act').addEventListener('click', function () {
        el.remove();
        try { if (opt.onAction) opt.onAction(); } catch (e) { /* 撤销失败不阻塞界面 */ }
      });
    }
    setTimeout(function () { el.classList.add('out'); }, life);
    setTimeout(function () { el.remove(); }, life + 500);
  }

  var dirty = false;
  /* v94：审计日志超出保留条数的那部分，搬进 IndexedDB 归档（别丢）。
     放在「已保存」回调里做，因为它一定在 logAudit 之后跑；失败就静默 ——
     归档是锦上添花，不能因为它没搬成就不让人存账。 */
  var AUDIT_ARCHIVE_ID = 'auditArchive', AUDIT_ARCHIVE_MAX = 50000;
  var auditArchivedCount = -1;      // -1 = 还没读过
  function archiveAuditOverflow() {
    var rows;
    try { rows = FB.takeAuditOverflow ? FB.takeAuditOverflow() : []; } catch (e) { rows = []; }
    if (!rows || !rows.length) return;
    idbGet(AUDIT_ARCHIVE_ID).then(function (cur) {
      var list = (cur && cur.rows) ? cur.rows.concat(rows) : rows.slice();
      if (list.length > AUDIT_ARCHIVE_MAX) list = list.slice(list.length - AUDIT_ARCHIVE_MAX);
      return idbPut({ id: AUDIT_ARCHIVE_ID, rows: list, updatedAt: new Date().toISOString(), count: list.length });
    }).then(function (o) {
      auditArchivedCount = o.count;
    }).catch(function () { /* 归档失败不打扰用户 */ });
  }
  function loadAuditArchive() {
    return idbGet(AUDIT_ARCHIVE_ID).then(function (cur) {
      var list = (cur && cur.rows) || [];
      auditArchivedCount = list.length;
      return list;
    }).catch(function () { auditArchivedCount = 0; return []; });
  }
  var dirty = false;
  FB.onSaved = function () {
    dirty = false;
    archiveAuditOverflow();
    var pill = $('#savePill');
    if (pill) {
      pill.className = 'save-pill';
      pill.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>数据已保存';
      pill.title = '全部更改已写入本机浏览器 · ' + new Date().toLocaleTimeString('zh-CN');
    }
  };
  FB.onDirty = function () {
    dirty = true;
    var pill = $('#savePill');
    if (pill) {
      pill.className = 'save-pill dirty';
      pill.innerHTML = '<span class="dot-warn"></span>有未保存更改';
      pill.title = '自动保存已关闭，请点此手动保存';
    }
  };
  FB.onError = function (m) {
    toast(m, 'err');
    // v79：写盘失败意味着「改的东西只在内存里」，一条几秒就消失的 toast 太轻了 ——
    // 关掉页面就没了，得挂一条持久横幅，并给一个「先导备份」的出口。
    if (/写入失败|空间不足|quota/i.test(String(m || ''))) saveFailedBar();
  };

  /* ---------------- 外壳 ---------------- */
  function shell() {
    var s = FB.settings();
    document.body.innerHTML =
      '<div class="app">' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="brand">' +
      '<div class="brand-mark">财</div>' +
      '<div class="brand-text"><div class="brand-title" id="brandTitle">' + esc(s.title) + '</div>' +
      '<div class="brand-badge" id="brandBadge">' + esc(s.brand) + '</div>' +
      '<div class="brand-sub" id="brandSub">' + esc(s.subtitle) + '</div></div>' +
      '</div>' +
      '<nav class="nav" id="nav"></nav>' +
      '<div class="side-foot"><button class="mode-pill" id="modePill" type="button" data-act="mode" title="切换基本 / 完整模式">' +
      '<span class="live-dot"></span><span id="modePillText">完整模式</span></button>' +
      '<span class="side-note">数据保存在本机浏览器</span></div>' +
      '</aside>' +
      '<div class="scrim" id="scrim"></div>' +
      '<button class="fab" type="button" data-act="quickAdd" aria-label="记一笔" title="记一笔：收入 / 费用 / 收款 / 付款（Alt+Q）">' +
      '<svg viewBox="0 0 16 16" width="22" height="22"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
      '<span class="fab-lb">记一笔</span></button>' +
      '<main class="main">' +
      '<header class="topbar">' +
      '<button class="nav-toggle" type="button" data-act="nav" aria-label="展开模块列表" aria-controls="sidebar"><span></span><span></span><span></span></button>' +
      '<div class="topbar-left">' +
      '<div class="eyebrow">FINANCIAL OPERATING SYSTEM</div>' +
      '<h1 class="page-title" id="pageTitle">财务总览</h1>' +
      '<p class="page-sub" id="pageSub"></p>' +
      '</div>' +
      '<div class="topbar-right">' +
      '<button class="save-pill" id="savePill" type="button"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>数据已保存</button>' +
      '<label class="switch" title="关闭后需手动保存"><input type="checkbox" id="autoSave"' + (s.autoSave ? ' checked' : '') + '><span class="track"></span><span class="switch-label">自动保存</span></label>' +
      '</div>' +
      '</header>' +
      '<div class="toolbar" id="toolbar"></div>' +
      '<div class="content" id="content"></div>' +
      '</main>' +
      '</div>' +
      '<div class="toasts" id="toasts" aria-live="polite" aria-atomic="false"></div>';

    renderNav();

    $('#autoSave').addEventListener('change', function (e) {
      FB.setSettings({ autoSave: e.target.checked });
      if (e.target.checked) { FB.flush(); toast('已开启自动保存'); }
      else { FB.onDirty(); toast('已关闭自动保存，改完记得手动保存'); }
    });
    $('#savePill').addEventListener('click', function () {
      FB.flush();
      toast('已保存到本机浏览器');
      FB.onSaved();
      dirty = false;
    });
    $('#scrim').addEventListener('click', closeNav);
    $('#nav').addEventListener('click', function (e) {
      var hd = e.target.closest('[data-navgroup]');
      if (hd) {
        var gk = hd.getAttribute('data-navgroup');
        // v42：窄屏下工具组是「会话级折叠」的，点一下就解除
        if ((window.innerWidth || 0) <= 920 && !ST._navToolOpen) ST._navToolOpen = true;
        FB.toggleNavGroup(gk); renderNav(); return;
      }
      var b = e.target.closest('[data-mod]');
      if (!b) return;
      go(b.getAttribute('data-mod'));
      closeNav();
    });
    $('#nav').addEventListener('click', function (e) {
      var act = e.target.closest('[data-act]');
      if (act && act.getAttribute('data-act') === 'backup') { closeNav(); openBackup(); return; }
    });
    // v76：存储计量那一条是 role=button + tabindex=0，键盘用户能聚焦却按不动 —— 补上回车/空格。
    $('#nav').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      var act = e.target.closest('[data-act="backup"]');
      if (!act) return;
      e.preventDefault();
      closeNav(); openBackup();
    });
    document.addEventListener('keydown', function (e) {
      // C-7：? 打开快捷键面板
      if (e.key === '?' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target.tagName || ''))) {
        e.preventDefault(); openShortcuts(); return;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        var sb = document.querySelector('.modal #saveRec, .modal #payOk, .modal #bcSave');
        if (sb) { e.preventDefault(); sb.click(); return; }
      }
      if (e.key === 'Escape') { closeModal(); closeNav(); }
    });
  }

  function openNav() { document.body.classList.add('nav-open'); }
  function closeNav() { document.body.classList.remove('nav-open'); }

  function navCountHtml(n, cls) {
    if (!n) return '';
    var t = n > 99 ? '99+' : String(n);
    return '<span class="nav-count' + (cls ? ' ' + cls : '') + '">' + t + '</span>';
  }
  function navItem(k, badge, name, count) {
    return '<button class="nav-item" data-mod="' + k + '"><span class="nav-badge">' + esc(badge) + '</span>' +
      '<span class="nav-label">' + esc(name) + '</span>' + navCountHtml(count) + '</button>';
  }
  // 一组 = 组标题 + 可折叠的子项。收起用 CSS display:none（不删 DOM）：
  // 全局搜索、快捷键、「#nav [data-mod] 共 15 个」这类断言都依赖 DOM 里始终齐全。
  function navGroupHtml(g, kind) {
    var sum = g.items.reduce(function (a, it) { return a + (it.count || 0); }, 0);
    var sub = g.items.map(function (it) {
      if (kind === 'mod') return navItem(it.k, it.badge, it.name, it.count);
      return '<button class="nav-item nav-tool" data-act="' + it.k + '">' +
        '<span class="nav-badge ghost">' + esc(it.badge) + '</span>' +
        '<span class="nav-label">' + esc(it.label) + '</span>' +
        navCountHtml(it.count, it.k === 'reconcile' ? 'hot' : '') + '</button>';
    }).join('');
    return '<div class="nav-group' + (g.open ? '' : ' closed') + '" data-gk="' + g.k + '">' +
      '<button class="nav-head" data-navgroup="' + g.k + '" aria-expanded="' + (g.open ? 'true' : 'false') + '">' +
      '<span class="nav-head-name">' + esc(g.name) + '</span>' +
      (g.open ? '' : navCountHtml(sum)) +
      '<span class="nav-caret" aria-hidden="true">▾</span></button>' +
      '<div class="nav-sub">' + sub + '</div></div>';
  }
  function renderNav() {
    var s = FB.settings();
    var m = ST.month || FB.DATA_END;
    var mods = FB.navGroups(m), tools = FB.toolGroups(m);
    var html = '';
    html += navItem('overview', '总', '财务总览');
    html += mods.map(function (g) { return navGroupHtml(g, 'mod'); }).join('');
    html += '<div class="nav-sep"></div>';
    // v42 D2：手机上侧栏 34 项、可视只有 11 项 —— 工具组默认收起，先看模块。
    // 用会话级标记 ST._navToolOpen 而不是存库，免得把桌面端的展开状态也改掉。
    var narrow = (window.innerWidth || 0) <= 920;
    html += tools.map(function (g) {
      var gg = g;
      if (narrow && !ST._navToolOpen && !(FB.settings().navOpen || {})[g.k]) {
        gg = { k: g.k, name: g.name, items: g.items, open: false, count: g.count };
      }
      return navGroupHtml(gg, 'tool');
    }).join('');
    // v73：侧栏底部一条「本机已用 / 5MB」，快满时变黄变红，点一下去备份
    var si = FB.storageInfo ? FB.storageInfo() : null;
    if (si) {
      var lv = si.pct >= 0.85 ? 'bad' : (si.pct >= 0.6 ? 'warn' : '');
      html += '<div class="st-mini ' + lv + '" data-act="backup" role="button" tabindex="0" title="本机存储 ' + si.mb + ' MB / 5 MB，点一下去备份">' +
        '<span>本机 ' + si.mb + 'MB</span><span class="st-mini-bar"><i style="width:' + Math.min(100, Math.round(si.pct * 100)) + '%"></i></span></div>';
    }
    $('#nav').innerHTML = html;
    $$('#nav [data-mod]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mod') === ST.mod);
    });
    var mi = FB.modeInfo();
    ST._modeRendered = mi.mode;
    var pill = $('#modePillText');
    if (pill) pill.textContent = mi.name;
    var pillBox = $('#modePill');
    if (pillBox) pillBox.setAttribute('data-mode', mi.mode);
    $('#brandTitle').textContent = s.title;
    $('#brandBadge').textContent = s.brand;
    $('#brandSub').textContent = s.subtitle;
  }

  /* ---------------- 跳转 ---------------- */
  function go(k) {
    ST.mod = k; ST.page = 1; ST.q = ''; ST.sel = {}; ST.hl = null;
    // 跳进收起分组里的模块时，先把这一组展开（否则高亮项在 display:none 里，用户会以为没跳过去）
    var gk = FB.navGroupOf(k);
    if (gk && !FB.isNavOpen(gk)) { FB.setNavOpen(gk, true); renderNav(); }
    render();
  }

  /* ---------------- 主渲染 ---------------- */
  // P3-2：全局错误兜底 —— 任何一处抛异常都不该让页面变白屏
  function crashBar(msg) {
    try {
      var bar = document.getElementById('crashBar');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'crashBar';
        bar.className = 'crash-bar';
        bar.setAttribute('role', 'alert');
        document.body.appendChild(bar);
      }
      bar.innerHTML = '<span class="crash-txt">⚠ 页面出错了：' + esc(String(msg || '未知错误').slice(0, 160)) +
        '。数据还在本机，建议先导出备份再刷新。</span>' +
        '<span class="crash-act"><button class="btn sm ghost" id="crashDl">导出备份</button>' +
        '<button class="btn sm primary" id="crashReload">刷新页面</button></span>';
      var dl = document.getElementById('crashDl');
      if (dl) dl.addEventListener('click', function () {
        try {
          var blob = new Blob([JSON.stringify(FB.exportData(), null, 2)], { type: 'application/json' });
          download(blob, '财务工作台备份_救急_' + Date.now() + '.json');
          toast('备份已导出');
        } catch (e2) { toast('导出也失败了，请截图联系维护者', 'err'); }
      });
      var rl = document.getElementById('crashReload');
      if (rl) rl.addEventListener('click', function () { location.reload(); });
    } catch (e) { /* 连错误条都画不出来就放弃 */ }
  }
  window.addEventListener('error', function (e) {
    if (e && e.message) crashBar(e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    crashBar((r && (r.message || r)) || '异步操作失败');
  });

  function render() {
    refreshChartColors();
    // v57：模式变了（弹窗切换 / 恢复备份）就重画侧栏，否则药丸和模块数还是旧的
    if (ST._modeRendered !== FB.mode()) renderNav();
    try { renderUnsafe(); }
    catch (err) {
      console.error('渲染失败', err);
      crashBar(err && err.message ? err.message : err);
    }
  }

  function renderUnsafe() {
    // v66 兜底：任何路径（待办、体检按钮、向导、代码里的 ST.mod=）把状态指到当前模式没有的模块，
    // 一律回总览。以前只有侧栏判了 moduleEnabled，弹窗/待办/向导都能把用户送进「打不开的页面」。
    if (ST.mod !== 'overview' && !FB.moduleEnabled(ST.mod)) {
      var _blockedName = FB.moduleName(ST.mod);
      ST.mod = 'overview';
      if (typeof toast === 'function') toast('「' + _blockedName + '」不在当前模式，已回到总览', 'info');
    }
    var M = MOD[ST.mod];
    var isOverview = M.kind === 'overview';
    $('#pageTitle').textContent = isOverview ? '财务总览' : FB.moduleName(M.k);
    $('#pageSub').textContent = isOverview
      ? '收入、支出、利润、资金、应收应付 —— 一站式财务全景工作台'
      : M.sub;
    document.title = FB.moduleName(M.k) + ' · ' + FB.settings().title;
    rememberView();

    $$('#nav [data-mod]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mod') === ST.mod);
    });

    renderToolbar(isOverview);
    $('#content').innerHTML = isOverview ? overviewHTML() : moduleHTML();
    bindContent();
    // v22 P-1：图表挪到下一帧再画 —— 先让表格/KPI 出现，用户不再对着空白等图；
    // 用 token 防止连续切月份时旧图回填到新页面。
    var chartTok = (ST._chartTok = (ST._chartTok || 0) + 1);
    var paint = function () {
      if (ST._chartTok !== chartTok) return;
      try { if (isOverview) drawOverviewCharts(); else drawModuleCharts(M); } catch (e) { }
    };
    if (window.requestAnimationFrame) requestAnimationFrame(paint); else setTimeout(paint, 0);
    $('#toolbar').scrollLeft = 0;
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (!FB.settings().autoSave) FB.onDirty();
  }

  /* ---------------- 工具栏 ---------------- */
  function renderToolbar(isOverview) {
    var idx = U.mIdx(ST.month);
    var isLatest = idx >= FB.MONTHS.length - 1;
    var h = '';
    h += '<div class="period">' +
      '<span class="period-label">统计月份</span>' +
      '<button class="period-arrow" data-act="month-prev"' + (idx <= 0 ? ' disabled' : '') + ' aria-label="上个月">' +
      '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<button class="period-value" data-act="month-pick" title="选择统计月份">' + U.mLabel(ST.month) + '</button>' +
      '<button class="period-arrow" data-act="month-next"' + (idx >= FB.MONTHS.length - 1 ? ' disabled' : '') + ' aria-label="下个月">' +
      '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<button class="chip" data-act="month-latest"' + (isLatest ? ' data-on' : '') + '>最新月</button>' +
      '</div>' +
      '<div class="print-size-row">' +
      '<span class="print-size-label">打印</span>' +
      '<select id="printSizeSel">' +
      '<option value="a4">A4</option>' +
      '<option value="letter">Letter</option>' +
      '<option value="a5">A5</option>' +
      '</select></div>' +
      '<div class="toolbar-note"><span class="live-dot"></span>当月' + (isOverview ? '全模块' : '') + '数据已联动更新</div>' +
      '<div class="toolbar-actions">';

    if (isOverview) {
      h += '<button class="btn ghost" data-act="exportAll"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出全量数据</button>';
      h += '<button class="btn ghost" data-act="backup"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2l5 2.4v6.8L8 13.8 3 11.4V4.6z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 6v3.2M8 11h.01" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>数据备份</button>';
      h += '<button class="btn ghost" data-act="wizard"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 8.5l3 3 6-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>月结向导</button>';
      h += '<button class="btn ghost" data-act="monthEnd"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>月末处理</button>';
      h += '<button class="btn ghost" data-act="dayBook"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M2.5 6.5h11M2.5 9.5h11M5.2 3.5v9" stroke="currentColor" stroke-width="1.2"/></svg>收支一本账</button>';
      h += '<button class="btn ghost" data-act="bossSheet"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 13.5h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4 11V7.2M7.4 11V4.4M10.8 11V8.6M13.6 11V6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>真实经营</button>';
      h += '<button class="btn ghost" data-act="printFull"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 6V2.5h7V6M3 6h10a1 1 0 011 1v4.5H12V9H4v2.5H2V7a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M6 11.5h4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>打印本月全套</button>';
      h += '<button class="btn ghost" data-act="shareholder"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v7h-11zM6 13.5h4M8 10.5v3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M5 6.5h2.2M5 8.4h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>经营总结 PPT</button>';
    } else {
      h += '<button class="btn ghost" data-act="fields"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h11M2.5 8h7M2.5 11.5h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>字段配置</button>';
      h += '<button class="btn ghost" data-act="template"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0L5 7m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>下载模板</button>';
      h += '<button class="btn ghost" data-act="import"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入 Excel</button>';
      h += '<button class="btn ghost" data-act="export"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出 Excel</button>';
      h += '<button class="btn ghost" data-act="print"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 6V2.5h7V6M3 6h10a1 1 0 011 1v4.5H12V9H4v2.5H2V7a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>打印本页</button>';
      if (ST.mod === 'bankrec') {
        h += '<button class="btn ghost" data-act="bankRecon"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M2.5 6.5h11M6 6.5v6" stroke="currentColor" stroke-width="1.2"/><path d="M9.5 9h2.5M10.8 8v2.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>余额调节表</button>';
      }
      if (ST.mod === 'forecast') {
        h += '<button class="btn ghost" data-act="forecastCalc"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 12.5h11M4 10l3-4 2.4 2.6L13 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>按到期日推算</button>';
      }
      if (ST.mod === 'collect') {
        h += '<button class="btn ghost" data-act="batchCollect"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h6M2.5 8h6M2.5 11.5h6M11 5.5v6M8 8.5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>批量回款</button>';
        // v79：一笔钱分冲多张单、A 付的其实是 B 的货款 —— 只能靠人指，不能靠日期猜
        h += '<button class="btn ghost" data-act="flowBatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 8h7M6.5 4.5L3 8l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 3.5v9M13.5 6v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>逐笔收付</button>';
        h += '<button class="btn ghost" data-act="smartMatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2l1.6 3.4 3.7.5-2.7 2.6.7 3.7L8 10.6l-3.3 1.8.7-3.7L2.7 6.1l3.7-.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>智能认款</button>';
        h += '<button class="btn ghost" data-act="promise"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="5.4" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M8 4.8V8l2.2 1.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>承诺回款</button>';
        h += '<button class="btn ghost" data-act="chase"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 12.5V8.2M6.4 12.5V4.6M9.8 12.5V7M13.2 12.5V3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>该催名单</button>';
      }
      if (ST.mod === 'receivable' || ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="parties"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="6" cy="6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11" cy="9.6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.6 13.4c0-1.8 1.5-2.9 3.4-2.9M8.6 13.4c0-1.4 1.1-2.2 2.4-2.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>名称归一</button>';
        h += '<button class="btn ghost" data-act="agentbook"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="5.4" cy="5.6" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11" cy="10.4" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 7.6v2.2c0 1 .8 1.6 1.8 1.6h1.4M9 4.2h1.6c1 0 1.6.6 1.6 1.6v2.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>代收代付</button>';
        h += '<button class="btn ghost" data-act="netting" title="两家不相干的户之间对抵"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="5" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11" cy="11" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.6 6.4l2.8 3.2M9.6 6.4L6.8 9.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>对冲</button>';
        h += '<button class="btn ghost" data-act="contra"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 5.5h7M8 3l2.5 2.5L8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M13 10.5H6M8 8l-2.5 2.5L8 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>应收应付互抵</button>';
        h += '<button class="btn ghost" data-act="stmtIn"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5 9.2h6M5 11h3.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>月度对账单</button>';
        h += '<button class="btn ghost" data-act="stmtBatches"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 6h5M5.5 8h5M5.5 10h2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>导入批次</button>';
        h += '<button class="btn ghost" data-act="stmtledger"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 6.5h10M3 9.5h10M6.4 3.5v9" stroke="currentColor" stroke-width="1.2"/></svg>对账单台账</button>';
        h += '<button class="btn ghost" data-act="arap"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11M6 6.5v6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>对账表</button>';
        h += '<button class="btn ghost" data-act="netpos"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 12.5h11M3 9.5l3-3 2.4 2.2L13 4.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>净头寸</button>';
        h += '<button class="btn ghost" data-act="wobook"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 4.5h9M3.5 8h6M3.5 11.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.5 8.5l2.5 2.5m0-2.5l-2.5 2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>' + (ST.mod === 'payable' ? '债务豁免' : '坏账核销') + '</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="agingpay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 13V8M6.4 13V5M9.8 13V9.4M13.2 13V3.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>应付账龄</button>';
        h += '<button class="btn ghost" data-act="payterms"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v8H3z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 4.5V3h5v1.5M3 7.5h10" stroke="currentColor" stroke-width="1.3"/></svg>供应商账期</button>';
        h += '<button class="btn ghost" data-act="paycmp"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h5v9h-5zM8.5 3.5h5v9h-5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9.8 6.5h2.4M9.8 8.6h2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>采购 × 进项对照</button>';
        h += '<button class="btn ghost" data-act="paywait"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5V7.8M6.4 3.5V11.4M9.8 3.5V9M13.2 3.5V13" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>该付名单</button>';
      }
      if (ST.mod === 'expense') {
        h += '<button class="btn ghost" data-act="advance"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="6" cy="5.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 13c0-2 1.6-3.2 3.5-3.2S9.5 11 9.5 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.5 6.5h3m-1.5-1.5v3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>借支与报销</button>';
        h += '<button class="btn ghost" data-act="prepaid"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3zM3 6.5h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 9.5h2.5M5.5 11.5h4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>押金与待摊</button>';
        // v68：费用记了、钱还没付 —— 一键补一张应付，别让「欠着的那笔」在账外飘着
        h += '<button class="btn ghost" data-act="exppay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h6l3 3v5H3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 4.5v3h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.2 10.2h3.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>未付费用转应付</button>';
      }
      if (ST.mod === 'receivable') {
        h += '<button class="btn ghost" data-act="aging"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h4v3h-4zM2.5 9.5h7v3h-7zM9 4.5h4.5v3H9z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>账龄分析</button>';
        h += '<button class="btn ghost" data-act="collectcal"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v9H3zM3 7h10M5.5 3v2.4M10.5 3v2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>催收日历</button>';
        // v68：客户账期 —— 有了它，对账单导入的应收才有真实到期日，逾期天数才不是猜的
        h += '<button class="btn ghost" data-act="custterm"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v3.2l2.2 1.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>客户账期</button>';
      }
      if (ST.mod === 'fund' || ST.mod === 'receivable' || ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="claims"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 5.5h5v9h-5zM8.5 2.5h5v9h-5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M7.5 8h1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>流水认领单据</button>';
      }
      if (ST.mod === 'cost') {
        h += '<button class="btn ghost" data-act="materials"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="4" cy="4.5" r="1.2" fill="currentColor"/><circle cx="12" cy="8" r="1.2" fill="currentColor"/><circle cx="7" cy="11.5" r="1.2" fill="currentColor"/></svg>物料标准表</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="batchPay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h6M2.5 8h6M2.5 11.5h6M11 5.5v6M8 8.5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>批量付款</button>';
        h += '<button class="btn ghost" data-act="flowBatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 8h7M6.5 4.5L3 8l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 3.5v9M13.5 6v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>逐笔收付</button>';
        h += '<button class="btn ghost" data-act="smartMatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2l1.6 3.4 3.7.5-2.7 2.6.7 3.7L8 10.6l-3.3 1.8.7-3.7L2.7 6.1l3.7-.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>智能认款</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="payplan"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v9H3zM3 7h10M5.5 3v2.4M10.5 3v2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>付款计划</button>';
        h += '<button class="btn ghost" data-act="paycal"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v9H3zM3 7h10M5.5 3v2.4M10.5 3v2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.6 9.6h1.2v1.2H5.6zM8.2 9.6h1.2v1.2H8.2z" fill="currentColor" stroke="none"/></svg>付款日历</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="pay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 5.5h11v6h-11zM2.5 5.5l5.5-2 5.5 2M5.5 9h2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>付款冲销</button>';
      }
      if (ST.mod === 'tax') {
        // v71：增值税以前只能算不能入账，这里补一个入口（和附加税、所得税并排）
        h += '<button class="btn ghost" data-act="genvat"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.4 6.2h5.2M5.4 8.2h5.2M5.4 10.2h2.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>生成增值税税单</button>';
        h += '<button class="btn ghost" data-act="gencit"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.5 13 5v6L8 13.5 3 11V5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6v3.2M8 10.8v.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>生成所得税税单</button>';
        h += '<button class="btn ghost" data-act="gensur"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.6 6h1.4M9 6h1.4M5.6 8.4h1.4M9 8.4h1.4M5.6 10.8h4.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>生成附加税税单</button>';
      }
      if (ST.mod === 'invoice') {
        h += '<button class="btn ghost" data-act="vatsheet"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 2.5h8v11H4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M6 5.5h4M6 8h4M6 10.5h2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>申报底稿</button>';
        h += '<button class="btn ghost" data-act="certify"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.6l5.4 2.5v3.4c0 2.6-2.1 4.4-5.4 5.5-3.3-1.1-5.4-2.9-5.4-5.5V5.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.6 8.2l1.8 1.8 3.2-3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>待认证进项</button>';
        h += '<button class="btn ghost" data-act="genvat"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.4 6.2h5.2M5.4 8.2h5.2M5.4 10.2h2.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>增值税入账</button>';
        h += '<button class="btn ghost" data-act="billcmp"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h5v9h-5zM8.5 3.5h5v9h-5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9.8 6.5h2.4M9.8 8.6h2.4M9.8 10.7h1.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>收入 × 开票对照</button>';
      }
      if (ST.mod === 'bankrec') {
        h += '<button class="btn ghost" data-act="bankMatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>自动勾对</button>';
      }
      if (ST.mod === 'budget') {
        h += '<button class="btn ghost" data-act="budgetAlert"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.8l5.6 9.7H2.4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.5v2.6M8 10.7h.01" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>超支清单</button>';
        h += '<button class="btn ghost" data-act="budgetVersions"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h7l3 3v6h-10z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5 7.5h5M5 9.8h3.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>调整记录</button>';
      }
      if (ST.mod === 'collect') {
        var on = FB.autoSettle();
        h += '<button class="chip settle-chip" data-act="toggleSettle" aria-pressed="' + (on ? 'true' : 'false') + '" title="收款落地后自动冲减对应应收的未收余额">' +
          (on ? '自动冲销 · 开' : '自动冲销 · 关') + '</button>';
      }
      h += '<button class="btn primary" data-act="add"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>新增数据</button>';
    }
    // v24：手机上按钮太多会把工具栏撑到 200px 高，次要按钮收进「更多」
    h = h.replace(/class="btn ghost/g, 'class="btn ghost tb-sec').replace(/class="chip /g, 'class="chip tb-sec ');
    h += '<button class="btn ghost tb-more" data-act="tbMore" aria-expanded="false">更多</button>';
    h += '</div>';
    $('#toolbar').innerHTML = h;
    // v57：基本模式下把高级按钮摘掉（净头寸 / 经营总结 PPT），别的模块按钮本来就跟着模块走
    if (FB.mode() === 'basic') {
      $$('#toolbar [data-act]').forEach(function (b) {
        if (!FB.btnEnabled(b.getAttribute('data-act'))) b.remove();
      });
    }
    $('#toolbar').classList.remove('open');   // v24：换模块/重渲染后「更多」自动收起
  }

  /* ---------------- 概览 ---------------- */
  /* v73：「开始用」四步卡片 —— 新账套打开是空的，以前只能靠新手教程自己找下一步。
     只在「自己的账 + 记录还很少」时出现，做完或数据多了自动消失。 */
  function startCardHTML(month) {
    var s = FB.settings();
    if (s.demo !== false) return '';
    var recs = FB.records('income').length + FB.records('expense').length + FB.records('payable').length;
    if (recs > 24) return '';
    var op = FB.opening() || {};
    var hasOpen = ['cash', 'bank', 'receivable', 'payable'].some(function (k) { return Math.abs(+op[k] || 0) > 0.005; });
    var stR = FB.stmtLedger ? FB.stmtLedger('receivable') : [];
    var stP = FB.stmtLedger ? FB.stmtLedger('payable') : [];
    var hasStmt = stR.length > 0 || stP.length > 0;
    var hasExp = FB.records('expense').length > 0;
    var bs = FB.backupStatus ? FB.backupStatus() : { never: true };
    var steps = [
      { t: '填一次期初余额', d: '现金、银行、应收、应付 —— 不清楚可以先填 0，以后再补', done: hasOpen, act: 'openingImport' },
      { t: '导入本月对账单', d: '应收、应付各导一次，账就自己长出来了', done: hasStmt, act: 'stmtIn' },
      { t: '录一笔费用或收入', d: '试试「快速记一笔」，四项必填就能存', done: hasExp, act: 'quickAdd' },
      { t: '导出一份备份', d: '数据只在这台电脑上，备份是你的保险', done: !bs.never && !bs.stale, act: 'backup' }
    ];
    var doneN = steps.filter(function (x) { return x.done; }).length;
    if (doneN >= steps.length) return '';
    return '<section class="start-card">' +
      '<h3>开始用：还剩 ' + (steps.length - doneN) + ' 步</h3>' +
      '<p class="sc-sub">这四步做完，这个月的账就有模样了。已经会的步骤可以跳过。</p>' +
      '<div class="start-steps">' + steps.map(function (x, i) {
        return '<div class="start-step' + (x.done ? ' done' : '') + '">' +
          '<span class="ss-no">' + (x.done ? '✓' : (i + 1)) + '</span>' +
          '<span class="ss-txt"><b>' + esc(x.t) + '</b> · ' + esc(x.d) + '</span>' +
          (x.done ? '<span class="ss-done">已完成</span>' : '<button class="btn sm ghost" data-act="' + x.act + '">去做</button>') +
          '</div>';
      }).join('') + '</div></section>';
  }

  function overviewHTML() {
    var month = ST.month;
    var kpis = FB.kpi('overview', month);
    var flow = FB.flowNodes(month);
    var h = '';
    if (!FB.settings().guideSeen) {
      h += '<div class="guide-banner">' +
        '<div class="gb-ico">教</div>' +
        '<div class="gb-txt"><b>第一次用？先花 3 分钟看一遍新手教程</b>' +
        '<span>不用懂会计也能用：它替你做哪三件事、日常只录哪四个模块、月底怎么收尾。看完还能顺手把演示数据换成自己的账。</span></div>' +
        '<div class="gb-act">' +
        '<button class="btn primary sm" data-act="guide">看教程</button>' +
        '<button class="btn ghost sm" data-act="initBook">直接建账</button>' +
        '<button class="icon-btn" data-act="guideOff" title="不再提示" aria-label="不再提示">×</button>' +
        '</div></div>';
    }
    h += startCardHTML(month);
    h += backupBannerHTML();
    h += threeThingsHTML(month);
    h += todayBarHTML(month);
    h += '<div class="kpis">' + kpis.map(kpiHTML).join('') + '</div>';

    h += '<section class="card flow-card">' +
      '<div class="card-head"><div><h2 class="card-title">财务全流程概览</h2><p class="card-sub">各环节当月业务笔数与金额，随统计月份联动</p></div>' +
      '<span class="tag">全流程</span></div>' +
      '<div class="flow">' + flow.map(function (n, i) {
        return '<button class="flow-node tone-' + (i % 5) + '" data-mod="' + n.k + '">' +
          '<span class="flow-badge">' + esc(n.badge) + '</span>' +
          '<span class="flow-name">' + esc(n.name) + '</span>' +
          '<span class="flow-count">' + n.count + ' 笔</span>' +
          '<span class="flow-sum">' + wanFmt(n.sum) + '</span></button>';
      }).join('') + '</div></section>';

    h += '<div class="panels">' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(MOD.overview.trendTitle) + '</h2>' +
      '<p class="card-sub">' + esc(MOD.overview.trendSub) + '</p></div><span class="tag">月度趋势</span></div>' +
      '<div class="chart-wrap tall"><div class="chart-slot" data-chart="chartTrend" role="img" aria-label="月度趋势图"></div></div></section>' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(MOD.overview.structTitle) + '</h2>' +
      '<p class="card-sub">' + esc(MOD.overview.structSub) + '</p></div><span class="tag">结构占比</span></div>' +
      '<div class="chart-wrap tall"><div class="chart-slot" data-chart="chartStruct" role="img" aria-label="结构占比图"></div></div></section>' +
      '</div>';
    return h;
  }

  /* ---------- v66：备份提醒 ---------- */
  // 一个人做账，浏览器一清缓存数据就没了，没人帮他恢复。超过 30 天没导出就提醒。
  function backupBannerHTML() {
    var b;
    try { b = FB.backupStatus(); } catch (e) { return ''; }
    if (!b.stale) return '';
    var txt = b.never
      ? '还没有导出过备份。浏览器清缓存 / 换电脑，账本就没了 —— 建议现在导一份存到网盘。'
      : '上次备份是 ' + Math.floor(b.days) + ' 天前（' + String(b.at).slice(0, 10) + '），已经超过 30 天，建议再导一份。';
    return '<div class="bk-remind">' +
      '<span class="bkr-ico">备</span>' +
      '<span class="bkr-txt">' + esc(txt) + '</span>' +
      '<button class="btn sm primary" data-act="backup">去备份</button></div>';
  }

  /* ---------- v65 本轮先做这三件事 ---------- */
  // 股东/老板打开首页只想知道：先付哪笔、先催哪笔、现金够不够。三张卡横排，
  // 每张一个按钮直接跳去能动手的地方；没风险的那张变绿并写清「这项没事」。
  function threeThingsHTML(month) {
    var d = FB.nextThreeThings(month);
    var cards = d.cards.map(function (c) {
      return '<article class="tt-card tt-' + esc(c.tone) + '" data-tt="' + esc(c.key) + '">' +
        '<div class="tt-top"><span class="tt-tag">' + esc(c.tag) + '</span>' +
        '<span class="tt-dot"></span></div>' +
        '<div class="tt-title">' + esc(c.title) + '</div>' +
        '<div class="tt-big">' + esc(c.big) + '</div>' +
        '<div class="tt-sub">' + esc(c.sub) + '</div>' +
        '<button class="btn sm tt-btn' + (c.tone === 'ok' ? ' ghost' : ' primary') + '" data-act="' + esc(c.act) + '">' + esc(c.btn) + '</button>' +
        '</article>';
    }).join('');
    // v66：一句话汇总放最上面 —— 手机上第一屏往往只看得到这一行
    var line = d.line ? '<p class="tt-line">' + esc(d.line) + '</p>' : '';
    return '<section class="tt-wrap"><div class="tt-head">' +
      '<div><h2 class="tt-h">本轮先做这三件事</h2>' +
      '<p class="tt-p">按紧急程度排：先付逾期的钱、再催逾期的账、最后看现金够不够。数据截至 ' + esc(d.month) + '。</p></div>' +
      '<span class="tag">' + esc(d.month) + '</span></div>' +
      line +
      '<div class="tt-grid">' + cards + '</div></section>';
  }

  /* B1（v42）：今天该做什么 —— 打开就看见，不点弹窗也能知道先处理哪件。
     三格：逾期应收 / 7 天内要付的 / 本月结没结。数字全部来自 todayLine(month)，
     与应收应付模块同一口径，不另算。 */
  function todayBarHTML(month) {
    var t;
    try { t = FB.todayLine(month); } catch (e) { return ''; }
    var cells = [];
    cells.push({
      k: 'ar', act: 'todayAr', tone: t.arOverdueCount ? 'bad' : 'ok',
      t: '逾期应收', v: moneyFmt(t.arOverdue || 0),
      s: (t.arOverdueCount ? t.arOverdueCount + ' 笔 · 最长 ' + t.arMaxDays + ' 天' : '没有逾期') +
         (t.chaseCount ? ' · ' + t.chaseCount + ' 家该开口' : '')
    });
    cells.push({
      k: 'ap', act: 'todayAp', tone: (t.apSoonCount || t.payOverdue) ? 'warn' : 'ok',
      t: '7 天内要付', v: moneyFmt(t.apSoon || 0),
      s: (t.apSoonCount ? t.apSoonCount + ' 笔（含已逾期）' : '最近没有到期') +
         (t.payOverdue ? ' · ' + t.payOverdue + ' 家逾期未付' : '')
    });
    if (t.unclaimedCount) {
      cells.push({
        k: 'claims', act: 'todayClaims', tone: 'warn',
        t: '收付没挂单', v: moneyFmt(t.unclaimed || 0),
        s: t.unclaimedCount + ' 笔流水还没认到单上'
      });
    }
    if (t.promiseCount) {
      cells.push({
        k: 'promise', act: 'todayPromise', tone: 'bad',
        t: '承诺没到账', v: moneyFmt(t.promise || 0),
        s: t.promiseCount + ' 家答应过但没给'
      });
    }
    cells.push({
      k: 'close', act: 'todayClose', tone: t.closed ? 'ok' : 'warn',
      t: t.label + ' 结账', v: t.closed ? '已结账' : '未结账',
      s: t.closed ? '本月已关账' : '月底记得走一遍月结向导'
    });
    return '<div class="today-bar">' +
      '<div class="tb-lead"><span class="tb-dot"></span>今天该做什么</div>' +
      cells.map(function (c) {
        return '<button class="tb-cell tb-' + c.tone + '" data-act="' + c.act + '">' +
          '<span class="tb-k">' + esc(c.t) + '</span>' +
          '<span class="tb-v">' + c.v + '</span>' +
          '<span class="tb-s">' + esc(c.s) + '</span></button>';
      }).join('') +
      '<button class="tb-more" data-act="todo">全部待办 ›</button>' +
      '</div>';
  }

  function kpiHTML(k) {
    var subs = (k.subs || []).map(function (s) {
      var cls = s.tone === 'up' ? 'up' : s.tone === 'down' ? 'down' : 'flat';
      return '<span class="kpi-sub ' + cls + '">' + esc(s.text) + '</span>';
    }).join('');
    return '<article class="kpi tone-' + iconFor(k.tone) + '">' +
      '<div class="kpi-top"><span class="kpi-icon">' + esc(k.icon) + '</span><span class="kpi-label">' + esc(k.label) + '</span></div>' +
      '<div class="kpi-value num">' + esc(k.value) + '</div>' +
      '<div class="kpi-subs">' + subs + '</div></article>';
  }

  /* ---------------- 模块页 ---------------- */
  // v11：应收 / 应付的管理指标横条（DSO·DPO / 坏账准备 / 集中度 / 到期分布）
  /* v66：发票 / 税务两页共用的一条「进销项 → 应交增值税」口径条。
     原来发票模块只管开票、税务模块只管手工税单，两边数字对不上也看不出该交多少。 */
  // v71：在途资金条 —— 资金页一眼看到「说已付、还没到账」有多少
  function transitStripHTML(k) {
    if (k !== 'fund' && k !== 'receivable') return '';
    var tl;
    try { tl = FB.transitList(ST.month); } catch (e) { return ''; }
    if (!tl || !tl.count) return '';
    return '<div class="vat-strip tr-strip"><span class="vs-h">在途资金</span>' +
      '<span class="vs-item"><b>' + moneyFmt(tl.amount) + '</b> · ' + tl.count + ' 笔</span>' +
      '<span class="vs-op">客户说已付、银行还没到账；这部分已不计逾期</span>' +
      '<button class="vs-btn" data-act="transitlist">查看 / 到账</button></div>';
  }

  /* v88：税费台账（指南 5.3）—— 另外收 − 另外付 − 上缴 = 手上压着。
     这一条线和「欠款」彻底分开：欠款只看金额，票和税只影响这一块。 */
  function taxStripHTML(k) {
    if (k !== 'tax') return '';
    var t;
    try { t = FB.taxLedger(ST.month); } catch (e) { return ''; }
    if (!t.hasData) return '';
    var holdCls = t.holding > 0.005 ? 'warn' : (t.holding < -0.005 ? 'info' : 'ok');
    var holdNote = t.holding > 0.005 ? '<i>收进来还没交上</i>'
      : (t.holding < -0.005 ? '<i>负数＝自己先垫了</i>' : '<i>收、付、交平了</i>');
    return '<div class="vat-strip tax-strip"><span class="vs-h">税费台账（税点这条线）</span>' +
      '<span class="vs-item">另外收 <b>' + moneyFmt(t.received) + '</b><i>' + t.recvList.length + ' 笔</i></span>' +
      '<span class="vs-op">−</span>' +
      '<span class="vs-item">另外付 <b>' + moneyFmt(t.paid) + '</b><i>' + t.paidList.length + ' 笔</i></span>' +
      '<span class="vs-op">−</span>' +
      '<span class="vs-item">已上缴 <b>' + moneyFmt(t.remitted) + '</b><i>' + t.remitList.length + ' 张</i></span>' +
      '<span class="vs-op">=</span>' +
      '<span class="vs-res vs-' + holdCls + '">手上压着 <b>' + moneyFmt(t.holding) + '</b>' + holdNote + '</span>' +
      '</div>';
  }

  function vatStripHTML(k) {
    if (k !== 'invoice' && k !== 'tax') return '';
    var v;
    try { v = FB.vatSummary(ST.month); } catch (e) { return ''; }
    // v94：一张票都没有、但有不开票收入的，这条也必须出来 —— 否则永远看不见「漏了销项」
    if (!v.hasInvoice && !(v.noBillBaseRaw > 0.005)) return '';
    // v69：进项大于销项时是「留抵」，不是 0
    var neg = v.payable < -0.005;
    var payCls = neg ? 'ok' : (v.payable > 0.005 ? 'warn' : 'ok');
    var redN = (v.outRed || 0) + (v.inRed || 0);
    return '<div class="vat-strip">' +
      '<span class="vs-h">增值税申报口径（按发票）</span>' +
      '<span class="vs-item">销项 <b>' + moneyFmt(v.outTax) + '</b><i>' + v.outCnt + ' 张' +
        (v.outRed ? ' · 红冲 ' + v.outRed + ' 张' : '') + '</i></span>' +
      '<span class="vs-op">−</span>' +
      '<span class="vs-item">进项 <b>' + moneyFmt(v.inTax) + '</b><i>' + v.inCnt + ' 张' +
        (v.inPending > 0.005 ? ' · 待认证 ' + moneyFmt(v.inPending) + ' 未抵' : '') + '</i>' +
        (v.inPending > 0.005 ? '<button class="vs-btn" data-act="certify" title="待认证的进项票认证后才能抵扣">去认证</button>' : '') + '</span>' +
      '<span class="vs-op">=</span>' +
      '<span class="vs-res vs-' + payCls + '">' + (neg ? '留抵' : '应交') + ' <b>' +
        moneyFmt(neg ? -v.payable : v.payable) + '</b>' +
        (neg ? '<i>进项大于销项，下月继续抵</i>' : (v.payable <= 0.005 ? '<i>进项够抵，本月不用交</i>' : '')) + '</span>' +
      // v71：算出来的税和记进账的税是两条线。没入账时这里直接给一键入账的入口 ——
      // 以前全库没有生成增值税税单的地方，用户只能去税务模块手工补一张。
      (v.unbooked > 0.005
        ? '<span class="vs-item vs-unbooked">还没入账 <b>' + moneyFmt(v.unbooked) + '</b>' +
          '<button class="vs-btn" data-act="genvat" title="生成一张待缴的增值税税单">入账</button></span>'
        : (v.payable > 0.005 && v.booked > 0.005
          ? '<span class="vs-item vs-booked">已入账 <b>' + moneyFmt(v.booked) + '</b><i>税务模块里可改可缴</i></span>'
          : '')) +
      // v94：不开票收入那一块。开关关着时也把基数亮出来 —— 不然永远想不起来去开。
      (function () {
        var raw = +v.noBillBaseRaw || 0;
        var pend = +v.noBillPendingRaw || 0;
        if (!v.noBillOn) {
          if (raw <= 0.005) return '';
          return '<span class="vs-item vs-nobill">不开票收入 <b>' + moneyFmt(raw) + '</b>' +
            '<i>没计销项，申报会漏</i>' +
            '<button class="vs-btn" data-act="nobill" title="先看会多出多少税，再决定开不开">计销项</button></span>';
        }
        return '<span class="vs-item vs-nobill">不开票 销项 <b>' + moneyFmt(v.noBillTax) + '</b>' +
          '<i>基数 ' + moneyFmt(v.noBillBase) + '</i>' +
          (pend > 0.005
            ? '<button class="vs-btn" data-act="nobillrate" title="这些户还没填税率，填了才算销项">填税率</button>'
            : '<button class="vs-btn" data-act="nobill" title="看明细 / 关闭">调整</button>') +
          '</span>';
      })() +
      (function () {
        var y = null;
        try { y = FB.vatYtd(ST.month); } catch (e) { y = null; }
        if (!y || Math.abs(y.outTax) < 0.005) return '';
        return '<span class="vs-ytd">本年累计 销项 <b>' + moneyFmt(y.outTax) + '</b> · 进项 <b>' + moneyFmt(y.inTax) +
          '</b> · 应交 <b>' + moneyFmt(y.payable) + '</b></span>';
      })() +
      (k === 'invoice'
        ? '<span class="vs-note">金额按发票上的「金额」填（不含税），选税率后税额自动算；红字票填负数会直接冲减' +
          (redN ? '（本月 ' + redN + ' 张）' : '') + '；进项票记得标「已认证 / 待认证」，待认证的不抵</span>'
        : '<span class="vs-note">附加税费按应交增值税 × ' + Math.round((v.surtaxRate || 0.12) * 100) + '% 计提，点「生成附加税税单」可一键落账' +
          ((v.exemptBase > 0.005 || v.zeroBase > 0.005)
            ? '；免税 ' + moneyFmt(v.exemptBase) + ' / 零税率 ' + moneyFmt(v.zeroBase) + ' 不计销项（免税的进项不得抵扣）'
            : '') + '</span>') +
      '</div>';
  }

  /* v69：同一笔钱录两遍的提示条。只提示，不自动删 */
  /* v80：应收 / 应付页顶那条「对账单 vs 账面」核对条。
     口径是你定的：应收应付以对账单录入为准，所以「对账单期末」和「账面未收」本该相等；
     不等只有两种原因 —— 有业务没进对账单，或对账单里有行没落成单据。当场看见比月底才见强。 */
  function stmtBandHTML(k) {
    if (k !== 'receivable' && k !== 'payable') return '';
    var who = (k === 'payable' ? '应付' : '应收');
    var c = FB.stmtBookCheck(k, ST.month);
    if (!c.hasStmt) {
      return '<div class="stmt-band none">' +
        '<span class="sb-k">对账单口径</span>' +
        '<span class="sb-v">本月还没导' + who + '对账单</span>' +
        '<span class="sb-s">账面' + (k === 'payable' ? '未付' : '未收') + ' ' + moneyFmt(c.bookOpen) + ' 来自手工单</span>' +
        '<button class="btn ghost sm" data-act="stmtIn">去导入</button></div>';
    }
    var tone = c.ok ? 'ok' : 'warn';
    var top = c.rows.slice(0, 3).map(function (x) {
      return esc(x.party) + ' ' + (x.diff > 0 ? '+' : '') + moneyFmt(x.diff);
    }).join(' · ');
    return '<div class="stmt-band ' + tone + '">' +
      '<span class="sb-k">对账单口径</span>' +
      '<span class="sb-v">对账单期末 ' + moneyFmt(c.stmtClose) + ' / 账面' + (k === 'payable' ? '未付' : '未收') + ' ' + moneyFmt(c.bookOpen) + '</span>' +
      (c.ok
        ? '<span class="sb-s">两边一致，可以放心用对账单做准</span>'
        : '<span class="sb-s">差 ' + moneyFmt(c.diff) + '：' + c.rows.length + ' 家有差额' +
          (top ? '（' + top + (c.rows.length > 3 ? ' 等' : '') + '）' : '') + '</span>') +
      '<button class="btn ghost sm" data-act="stmtledger">看逐户</button></div>';
  }

  function dupHintHTML(k) {
    if (['income', 'expense', 'receivable', 'payable'].indexOf(k) < 0) return '';
    var list;
    try { list = FB.dupPairs(ST.month); } catch (e) { return ''; }
    var mine = list.filter(function (x) { return x.kind === k; });
    if (!mine.length) return '';
    return '<div class="dup-hint"><span class="dh-ico">!</span><span>本月有 <b>' + mine.length + '</b> 笔' +
      esc(MOD[k].name.replace('管理', '')) + '可能录了两遍（对账单已经生成过一张，手工又录了一张同额同客户的）</span>' +
      '<button class="btn ghost sm" data-act="dupcheck">去核对</button></div>';
  }

  /* v69：重复录入核对弹窗 */
  function openDupCheck() {
    var m = ST.month, list = [];
    try { list = FB.dupPairs(m); } catch (e) { list = []; }
    var body;
    if (!list.length) {
      body = '<div class="adv-note">这个月没发现「对账单 + 手工」同额同客户的单据。' +
        '<br>对账单导入后，同一笔业务不用再手工录一遍；银行流水也导入过的，系统会直接判重跳过。</div>';
    } else {
      var rows = list.map(function (x) {
        return '<tr><td>' + esc(FB.moduleName(x.kind)) + '</td><td>' + esc(x.party || '—') + '</td>' +
          '<td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td>' + esc(x.autoTitle || '对账单生成') + '</td>' +
          '<td>' + esc(x.manualTitle || '手工录入') + '</td>' +
          '<td><button class="btn ghost sm" data-dupdel="' + esc(x.manualId) + '" data-dupkind="' + esc(x.kind) + '">删掉手工那张</button></td></tr>';
      }).join('');
      body = '<div class="adv-note">对账单导入时已经生成了单据，这里列的是「同客户、同月、同金额」的手工单据。' +
        '确认是多录的，点右边删掉；如果确实是另一笔业务（比如同一天收了两笔一样多的钱），留着就行。</div>' +
        '<div class="preview-table"><table><thead><tr><th>模块</th><th>客户/供应商</th><th class="num">金额</th>' +
        '<th>对账单生成</th><th>手工录入</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }
    var mk = modal({
      eyebrow: '关账体检', title: '重复录入核对 · ' + U.mLabel(m),
      sub: '同一笔业务录两遍，收入、费用、往来会一起翻倍', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    if (!mk) return;
    Array.prototype.forEach.call(mk.querySelectorAll('[data-dupdel]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-dupdel'), kind = b.getAttribute('data-dupkind');
        if (!confirm('确定删掉这张手工录入的单据？删了可以撤销。')) return;
        try {
          FB.deleteRecord(kind, id);
          toast('已删掉，可在「撤销」里恢复', 'ok');
          closeModal(mk);
          render();
        } catch (e) { toast('删除失败：' + e.message, 'err'); }
      });
    });
  }

  function miniStatsHTML(k) {
    if (k !== 'receivable' && k !== 'payable') return '';
    var m = ST.month;
    var q = FB.quarterRange(m), y = FB.ytdRange(m);
    var items = [];
    if (k === 'receivable') {
      var tM = FB.turnover('receivable', m, m), tQ = FB.turnover('receivable', q.from, q.to), tY = FB.turnover('receivable', y.from, y.to);
      items.push({ lab: 'DSO 应收周转天数', val: (tM.ratio == null ? '—' : tM.ratio + ' 天'), sub: '本季 ' + (tQ.ratio == null ? '—' : tQ.ratio + ' 天') + ' · 本年 ' + (tY.ratio == null ? '—' : tY.ratio + ' 天'), act: 'aging' });
      var bd = FB.badDebtProvision(m);
      items.push({ lab: '坏账风险（备查）', val: moneyFmt(bd.total), sub: '占 AR ' + U.pct(bd.pct, 1) + ' · 小企业准则不计提', act: 'aging' });
      var dd = FB.dueDistribution('receivable', m);
      items.push({ lab: '未来 30 天将到期', val: moneyFmt(dd.d30), sub: '已逾期 ' + moneyFmt(dd.past) + ' · 未结清 ' + dd.count + ' 笔', act: 'aging' });
      var pb = FB.partyBook().filter(function (x) { return x.ar > 0; }).sort(function (a, b) { return b.ar - a.ar; });
      var arT = pb.reduce(function (a, x) { return a + x.ar; }, 0);
      items.push({ lab: '前三大客户集中度', val: arT ? U.pct(pb.slice(0, 3).reduce(function (a, x) { return a + x.ar; }, 0) / arT, 1) : '—', sub: pb.length + ' 户有余额 · 最大 ' + (pb[0] ? pb[0].name : '—'), act: 'parties' });
    } else {
      var pM = FB.turnover('payable', m, m), pQ = FB.turnover('payable', q.from, q.to), pY = FB.turnover('payable', y.from, y.to);
      items.push({ lab: 'DPO 应付周转天数', val: (pM.ratio == null ? '—' : pM.ratio + ' 天'), sub: '本季 ' + (pQ.ratio == null ? '—' : pQ.ratio + ' 天') + ' · 本年 ' + (pY.ratio == null ? '—' : pY.ratio + ' 天'), act: 'payplan' });
      var dO = FB.dueOpenInMonth('payable', m);
      items.push({ lab: '本月到期未付', val: moneyFmt(dO.amount), sub: dO.count + ' 笔 · 逾期 ' + dO.overdueCount + ' 笔', act: 'payplan' });
      var dd2 = FB.dueDistribution('payable', m);
      items.push({ lab: '未来 30 天将到期', val: moneyFmt(dd2.d30), sub: '已逾期 ' + moneyFmt(dd2.past) + ' · 未结清 ' + dd2.count + ' 笔', act: 'payplan' });
      var apT = FB.balanceOf('payable', m);
      var cash = FB.balanceOf('fund', m);
      var cov = apT > 0 ? cash / apT : null;
      items.push({ lab: '货币资金覆盖应付', val: cov == null ? '—' : U.num(cov, 2) + ' 倍', sub: '现金 ' + moneyFmt(cash) + ' / 应付 ' + moneyFmt(apT), act: 'payplan' });
    }
    return '<div class="mini-stats">' + items.map(function (x) {
      return '<button class="mini" data-act="' + x.act + '"><span class="mini-lab">' + esc(x.lab) + '</span>' +
        '<b class="mini-val">' + x.val + '</b><span class="mini-sub">' + esc(x.sub) + '</span></button>';
    }).join('') + '</div>';
  }

  function moduleHTML() {
    var k = ST.mod, M = MOD[k];
    var kpis = FB.kpi(k, ST.month);
    var h = '<div class="kpis">' + kpis.map(kpiHTML).join('') + '</div>';
    h += stmtBandHTML(k);
    h += dupHintHTML(k);
    h += accountTableHTML(k);
    h += vatStripHTML(k);
    h += taxStripHTML(k);
    h += transitStripHTML(k);
    h += miniStatsHTML(k);
    h += '<div class="panels">' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(M.trendTitle) + '</h2>' +
      '<p class="card-sub">' + esc(M.trendSub) + '</p></div>' + trendSeg() + '</div>' +
      '<div class="chart-wrap"><div class="chart-slot" data-chart="chartTrend" role="img" aria-label="月度趋势图"></div></div></section>' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(M.structTitle) + '</h2>' +
      '<p class="card-sub">' + esc(M.structSub) + '</p></div><span class="tag">' + (M.trendMode === 'budget' ? '执行率' : '结构') + '</span></div>' +
      '<div class="chart-wrap"><div class="chart-slot" data-chart="chartStruct" role="img" aria-label="结构占比图"></div></div></section>' +
      '</div>';
    h += '<section class="card table-card" id="tableCard">' + tableHTML() + '</section>';
    return h;
  }

  // 金额输入：支持「1,200」「12.5万」「3千」「1.2亿」，省得数零
  /* 金额算式：只认数字、小数点、+ - * / ( ) 和空格。
     自己写递归下降，不用 eval —— 输入框里的东西不配执行代码。 */
  function calcExpr(t) {
    if (!t || !/^[\d.+\-*/()\s]+$/.test(t)) return null;
    if (!/[+*/]/.test(t) && !/\d\s*-\s*\d/.test(t)) return null;   // 纯数字/纯负数不当算式
    var i = 0;
    function skip() { while (t.charAt(i) === ' ') i++; }
    function num() {
      skip();
      var st = i;
      while (/[\d.]/.test(t.charAt(i))) i++;
      var x = parseFloat(t.slice(st, i));
      if (!isFinite(x)) throw 0;
      return x;
    }
    function factor() {
      skip();
      var c = t.charAt(i);
      if (c === '-') { i++; return -factor(); }
      if (c === '+') { i++; return factor(); }
      if (c === '(') {
        i++;
        var v = expr();
        skip();
        if (t.charAt(i) !== ')') throw 0;
        i++;
        return v;
      }
      return num();
    }
    function term() {
      var v = factor();
      for (;;) {
        skip();
        var c = t.charAt(i);
        if (c === '*') { i++; v *= factor(); }
        else if (c === '/') { i++; var d = factor(); if (!d) throw 0; v /= d; }
        else return v;
      }
    }
    function expr() {
      var v = term();
      for (;;) {
        skip();
        var c = t.charAt(i);
        if (c === '+') { i++; v += term(); }
        else if (c === '-') { i++; v -= term(); }
        else return v;
      }
    }
    try {
      var r = expr();
      skip();
      if (i !== t.length || !isFinite(r)) return null;
      return r;
    } catch (e) { return null; }
  }

  function numInput(v) {
    var t = String(v).replace(/[,\s￥¥]/g, '');
    var ex = calcExpr(t);
    if (ex !== null) return Math.round(ex * 100) / 100;
    var m = t.match(/^(-?\d+(?:\.\d+)?)(万|千|亿)?$/);
    if (!m) return +t;
    var n = parseFloat(m[1]);
    var unit = { '万': 10000, '千': 1000, '亿': 100000000 }[m[2]] || 1;
    return Math.round(n * unit * 100) / 100;
  }

  function filteredRows() {
    // 明细表按当前统计月份取数：切换月份即切换明细
    var arr = FB.monthly(ST.mod, ST.month);
    var q = ST.q.trim();
    if (q) {
      // 多关键词用空格分隔 = 同时满足；另外支持「>10000」「<500」这类数值条件
      var terms = q.split(/\s+/).filter(Boolean);
      var fl = FB.fields(ST.mod);
      arr = arr.filter(function (r) {
        return terms.every(function (t) {
          var m = t.match(/^([<>])(=)?\s*(-?\d+(?:\.\d+)?)$/);
          if (m) {
            var th = parseFloat(m[3]);
            return fl.some(function (f) {
              if (f.type !== 'money' && f.type !== 'number' && f.type !== 'percent') return false;
              var v = +r[f.k] || 0;
              return m[1] === '>' ? (m[2] ? v >= th : v > th) : (m[2] ? v <= th : v < th);
            });
          }
          var low = t.toLowerCase();
          return fl.some(function (f) {
            return String(r[f.k] == null ? '' : r[f.k]).toLowerCase().indexOf(low) >= 0;
          });
        });
      });
    }
    var sk = ST.sort.key, dir = ST.sort.dir;
    arr = arr.slice().sort(function (a, b) {
      var f = (FB.fields(ST.mod).filter(function (x) { return x.k === sk; })[0] || {}).type;
      if (sk === 'ageDays') return (FB.ageDays(a, ST.month) - FB.ageDays(b, ST.month)) * dir;
      var va = a[sk], vb = b[sk];
      if (f === 'money' || f === 'number' || f === 'percent') {
        va = +va || 0; vb = +vb || 0;
        return (va - vb) * dir;
      }
      va = String(va == null ? '' : va); vb = String(vb == null ? '' : vb);
      return va.localeCompare(vb, 'zh-CN') * dir;
    });
    return arr;
  }

  // v24：手机卡片只显示这几列，其余折叠（12 个字段全铺开要 320px，一屏只看得下两条）
  var ROW_KEY = { date: 1, title: 1, party: 1, customer: 1, supplier: 1, amount: 1, status: 1 };

  function round2Like(n) { return Math.round((+n || 0) * 100) / 100; }
  // v23：行 HTML 抽成独立函数——分页渲染、分段追加、手机卡片化都用它
  function rowHTML(r, fs) {
    var h = '';
        h += '<tr data-id="' + esc(r.id) + '" class="' + (ST.sel[r.id] ? 'selected' : '') + (ST.hl === r.id ? ' hl' : '') + '">' +
          '<td class="col-check"><input type="checkbox" class="row-check" data-id="' + esc(r.id) + '"' + (ST.sel[r.id] ? ' checked' : '') + '></td>';
        fs.forEach(function (f) {
          h += '<td data-k="' + f.k + '" data-label="' + esc(f.label) + '"' + (ROW_KEY[f.k] ? '' : ' class="minor"') +
            (f.type === 'select' ? '' : ' title="双击编辑"') + '>' + fmtCell(f, r) + '</td>';
        });
        if (ST.mod === 'income' || ST.mod === 'receivable' || ST.mod === 'payable') {
          var og = FB.originOf(r);
          var agAmt90 = round2Like(+r.agentAmt || 0);
          h += '<td class="col-origin" data-label="来源"><span class="origin-tag og-' + og.k + '" title="' +
            (og.k === 'manual' ? '手工录入：月底导对账单时，同客户同月同额会识别为重复，不会两边都算'
              : (og.k === 'open' ? '期初余额带入' : '对账单导入')) + '">' + og.label + '</span>' +
            (agAmt90 > 0.005
              ? '<span class="agent-tag" title="这张单上 ' + moneyFmt(agAmt90) + ' 是别的单位' +
                (ST.mod === 'payable' ? '代付' : '代收') + '的（A 付的是 B 的货款）。点上面「代收代付」看明细">' +
                (ST.mod === 'payable' ? '代付 ' : '代收 ') + (FB.moneyShort ? FB.moneyShort(agAmt90) : moneyFmt(agAmt90)) + '</span>' : '') +
            '</td>';
        }
        h += '<td class="col-act"><div class="row-actions">' +
          '<button class="icon-btn row-more" data-act="rowMore" aria-expanded="false" title="展开全部字段">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 6.5L8 10l4-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
          '<button class="icon-btn" data-act="edit" data-id="' + esc(r.id) + '" title="编辑">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M11.3 2.4l2.3 2.3-8.4 8.4-3 .7.7-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button>' +
          (ST.mod === 'asset' && r.source !== 'disposal'
            ? '<button class="icon-btn" data-act="assetCard" data-id="' + esc(r.id) + '" title="资产卡片：累计折旧、净值、剩余月数">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><rect x="2.5" y="3.5" width="11" height="9" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 6.5h11M5 9.5h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>' : '') +
          (ST.mod === 'asset' && r.source === 'disposal'
            ? '<button class="icon-btn" data-act="undispose" data-id="' + esc(r.assetId) + '" title="撤销这笔处置">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 8a4 4 0 104-4H6.5M6.5 1.5L4.5 4l2 2.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' : '') +
          (ST.mod === 'expense' ? '<button class="icon-btn" data-act="payExp" data-id="' + esc(r.id) + '" title="标记付款并生成资金流出">' +
            '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M2.5 5.5h11v6h-11zM2.5 5.5l5.5-2 5.5 2M5.5 9h2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button>' : '') +
          '<button class="icon-btn" data-act="trace" data-id="' + esc(r.id) + '" title="追溯这张单子的来龙去脉">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="4" cy="8" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="4" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="12" r="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7.2l5-2.4M5.5 8.8l5 2.4" stroke="currentColor" stroke-width="1.3"/></svg></button>' +
          ((ST.mod === 'receivable' || ST.mod === 'payable')
            ? '<button class="icon-btn" data-act="stmt" data-party="' + esc(FB.partyOf(r)) + '" title="导出这家的对账单（截至本月）">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M4 2.5h5.5L13 6v7.5H4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9 2.5V6h3.5M6 8.5h4M6 11h2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>' : '') +
          ((ST.mod === 'receivable' || ST.mod === 'payable') && (+r.openAmt || 0) > 0.005
            ? /* v89：收钱四件事 —— 收清 / 整户收款 / 结清抹零（核销在后面那个按纽） */
              '<button class="icon-btn" data-act="settleFull" data-id="' + esc(r.id) + '" title="' + (ST.mod === 'payable' ? '付清：这笔欠款一次付完（生成付款单，不动别的单）' : '收清：客户把这张单欠的全付了（生成收款单，不动别的单）') + '">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.2 8.2l1.9 1.9 3.8-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
              '<button class="icon-btn" data-act="settleParty" data-id="' + esc(r.id) + '" title="整户收款：一笔钱冲这家所有未结的单，多出来的记预收">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><rect x="2.5" y="2.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 9.5v3M6.8 11.3L8 12.5l1.2-1.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
              '<button class="icon-btn" data-act="settleFlatDoc" data-id="' + esc(r.id) + '" title="结清抹零：客户少付一点（抹零/取整/现金折扣），差额自动冲平">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 5h10M3 5l2.5-2M3 5l2.5 2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".45"/><circle cx="5" cy="10.5" r="1.3" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="10.5" cy="10.5" r="1.3" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M4 13l7-5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>' : '') +
          ((ST.mod === 'receivable' || ST.mod === 'payable') && (+r.openAmt || 0) > 0.005
            ? '<button class="icon-btn" data-act="writeoff" data-id="' + esc(r.id) + '" title="' + (ST.mod === 'payable' ? '这笔不打算付了：核销（不动现金，进营业外收入）' : '这笔收不回来了：核销（不动现金，进营业外支出）') + '">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 4.5h7M3 8h7M3 11.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.5 8l3 3m0-3l-3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>' : '') +
          (ST.mod === 'receivable' && (+r.openAmt || 0) > 0.005
            ? ((+r.transitAmt || 0) > 0.005
              ? '<button class="icon-btn on" data-act="transit" data-id="' + esc(r.id) + '" title="在途 ' + moneyFmt(r.transitAmt) + '：点一下表示已到账">' +
                '<svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5.4 8.2l1.8 1.8 3.4-3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
              : '<button class="icon-btn" data-act="transit" data-id="' + esc(r.id) + '" title="客户说已付、钱还没到：标记在途，先别算逾期">' +
                '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M2.5 5.5h11v6h-11z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 5.5l5.5-2 5.5 2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 8.5h2.5M5.5 10.5h1.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>')
            : '') +
          (ST.mod === 'invoice' && !r.redOf && !r.redone && r.status !== '已作废'
            ? '<button class="icon-btn" data-act="redinv" data-id="' + esc(r.id) + '" title="红冲这张票：生成一张负数票，原票标「已红冲」">' +
              '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3.5 8h6.5M7.5 4.5L4 8l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 4.5v7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>' : '') +
          '<button class="icon-btn" data-act="dup" data-id="' + esc(r.id) + '" title="复制一行">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 5.5v-2a1 1 0 00-1-1h-6a1 1 0 00-1 1v6a1 1 0 001 1h2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>' +
          '<button class="icon-btn danger" data-act="del" data-id="' + esc(r.id) + '" title="删除">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
          '</div></td></tr>';
    return h;
  }

  function tableHTML() {
    var k = ST.mod;
    // v80：应收 / 应付 / 收入一律以对账单为准，那就得让人一眼看出每张单从哪来
    var hasOrigin = (k === 'income' || k === 'receivable' || k === 'payable');
    var fs = FB.visibleFields(k);
    var rows = filteredRows();
    // v73：选「全部」时封顶 1000 条——万级数据一次性铺进 DOM 会把主线程拖死
    var ALL_CAP = 1000;
    var capped = ST.size === 0 && rows.length > ALL_CAP;
    var per = ST.size > 0 ? ST.size : (capped ? ALL_CAP : (rows.length || 1));
    var pages = Math.max(1, Math.ceil(rows.length / per));
    if (ST.page > pages) ST.page = pages;
    var start = (ST.page - 1) * per;
    var view = rows.slice(start, start + per);
    var allSel = view.length > 0 && view.every(function (r) { return ST.sel[r.id]; });
    var selCount = Object.keys(ST.sel).filter(function (id) { return ST.sel[id]; }).length;

    var h = '<div class="card-head table-head">' +
      '<div class="table-title-wrap"><h2 class="card-title">' + U.mLabel(ST.month) + ' 基础数据明细</h2>' +
      '<span class="live-tag"><span class="live-dot"></span>实时明细</span>' +
      '<p class="card-sub">共 ' + rows.length + ' 条' + (ST.q ? '（已筛选）' : '核心记录') +
      (rows.length > per ? ' · <button class="link-btn" data-act="selAllFiltered">全选这 ' + rows.length + ' 条</button>' : '') + '</p></div>' +
      '<div class="table-tools">' +
      '<div class="search"><svg viewBox="0 0 16 16" width="13" height="13"><circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.2 10.2L14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
      '<input type="search" id="searchInput" placeholder="搜索业务事项、对象、维度…" value="' + esc(ST.q) + '"></div>' +
      '<button class="btn ghost sm" data-act="batch"' + (selCount ? ' data-badge="' + selCount + '"' : '') + '>批量操作</button>' +
      '<button class="btn ghost sm" data-act="copyMonth" title="把上个月的业务清单搬过来，收付状态清零">复制上月</button>' +
      '<button class="btn ghost sm" data-act="exportDetail">导出明细</button>' +
      '</div></div>';

    h += '<div class="table-scroll"><table class="data">' +
      '<caption class="sr-only">' + U.mLabel(ST.month) + ' ' + FB.moduleName(k) + ' 基础数据明细，共 ' + rows.length + ' 条</caption>' +
      '<thead><tr>' +
      '<th class="col-check" scope="col"><input type="checkbox" id="checkAll"' + (allSel ? ' checked' : '') + ' aria-label="全选本页"></th>';
    fs.forEach(function (f) {
      var arrow = ST.sort.key === f.k ? (ST.sort.dir > 0 ? ' ↑' : ' ↓') : '';
      var cw = (FB.settings().colW || {})[ST.mod + '.' + f.k];
      h += '<th scope="col" data-sort="' + f.k + '"' + (cw ? ' style="width:' + cw + 'px"' : (f.width ? ' style="width:' + f.width + '"' : '')) +
        ' class="sortable">' + esc(f.label) + '<span class="arrow">' + arrow + '</span><span class="col-resizer" data-col="' + f.k + '"></span></th>';
    });
    if (hasOrigin) h += '<th class="col-origin" scope="col" title="这张单从哪来：对账单导入 / 期初余额 / 手工录入">来源</th>';
    h += '<th class="col-act" scope="col">操作</th></tr></thead><tbody>';

    if (!view.length) {
      // 区分「本月真的没录」和「搜索没搜到」两种空态
      var emptyMsg = ST.q ? ('没有找到包含「' + esc(ST.q) + '」的记录') : (U.mLabel(ST.month) + ' 还没有录入数据');
      var emptyHint = ST.q ? '换个关键词，或清空搜索看本月全部记录。' : '可以从 Excel 批量导入，也可以从任意一个月复制一份月度数据再来改。';
      h += '<tr><td colspan="' + (fs.length + 2 + (hasOrigin ? 1 : 0)) + '"><div class="empty">' +
        '<div class="empty-icon">' + (ST.q ? '⌕' : '▤') + '</div><p>' + emptyMsg + '</p>' +
        '<p class="empty-hint">' + emptyHint + '</p>' +
        (ST.q ? '<button class="btn ghost sm" data-act="clearSearch">清空搜索</button>'
              : '<button class="btn primary sm" data-act="add">新增第一条数据</button>' +
                '<button class="btn ghost sm" data-act="import">从 Excel 导入</button>' +
                '<button class="btn ghost sm" data-act="copyMonth">复制上月</button>') +
        '</div></td></tr>';
    } else {
      // v23：一次显示很多条时分段追加，先出首屏再补，避免大 innerHTML 卡一下
      var CHUNK = 120;
      var head = view.length > CHUNK ? view.slice(0, CHUNK) : view;
      head.forEach(function (r) { h += rowHTML(r, fs); });
      if (view.length > head.length) {
        ST._chunk = { rows: view.slice(head.length), fs: fs, i: 0, base: head.length, total: view.length };
        h += '<tr class="chunk-sentinel"><td colspan="' + (fs.length + 2) + '">正在显示 ' + head.length + ' / ' + view.length + ' 条…</td></tr>';
      } else {
        ST._chunk = null;
      }
    }
    h += '</tbody>';
    // P1-1：合计行（金额类字段求和）
    var moneyKeys = fs.filter(function (f) { return f.type === 'money' || f.type === 'number'; }).map(function (f) { return f.k; });
    if (view.length && moneyKeys.length) {
      var sums = {};
      moneyKeys.forEach(function (key) {
        sums[key] = rows.reduce(function (a, r) { return a + (typeof r[key] === 'number' ? r[key] : 0); }, 0);
      });
      h += '<tfoot><tr><td class="col-check"></td>';
      fs.forEach(function (f, i) {
        if (i === 0) { h += '<td class="foot-label">合计</td>'; return; }
        if (sums.hasOwnProperty(f.k)) h += '<td class="foot-num" data-label="' + esc(f.label) + '">' + moneyFmt(sums[f.k]) + '</td>';
        else h += '<td></td>';
      });
      h += '<td class="col-act"></td></tr></tfoot>';
    }
    h += '</table></div>';

    var sizeOpts = PAGE_SIZES.map(function (n) {
      return '<option value="' + n + '"' + (n === ST.size ? ' selected' : '') + '>' + (n ? n + ' 条/页' : '全部') + '</option>';
    }).join('');
    h += '<div class="pager"><div class="pager-info">第 ' + (rows.length ? start + 1 : 0) + '–' + (start + view.length) + ' 条，共 ' + rows.length + ' 条' +
      (capped ? ' · <b class="pg-cap">「全部」按每页 ' + ALL_CAP + ' 条分页</b>（数据太多一次铺完会卡），全量请用「导出明细」' : '') +
      ' · <label class="pg-size-wrap">每页<select class="pg-size" id="pageSize" aria-label="每页显示条数">' + sizeOpts + '</select></label></div>' +
      '<div class="pager-btns">' +
      '<button class="pg" data-act="page-prev"' + (ST.page <= 1 ? ' disabled' : '') + '>上一页</button>';
    var from = Math.max(1, ST.page - 2), to = Math.min(pages, from + 4);
    from = Math.max(1, to - 4);
    for (var i = from; i <= to; i++) h += '<button class="pg' + (i === ST.page ? ' on' : '') + '" data-act="page-go" data-page="' + i + '">' + i + '</button>';
    h += '<button class="pg" data-act="page-next"' + (ST.page >= pages ? ' disabled' : '') + '>下一页</button>' +
      '</div></div>';
    return h;
  }

  function refreshTable() {
    var card = $('#tableCard');
    if (!card) return;
    card.innerHTML = tableHTML();
    bindTable();
  }

  /* ---------------- 图表 ---------------- */
  // P-2：画布常驻。切月份时把同一块 <canvas> 搬到新的槽位里，
  // 图表实例不销毁，只换数据 → 少掉每次切换 10ms 左右的 delete/init 开销。
  var canvasCache = {};
  function mountCanvas(id) {
    var slot = document.querySelector('.chart-slot[data-chart="' + id + '"]');
    if (!slot) return null;
    var cv = canvasCache[id];
    if (!cv) {
      cv = document.createElement('canvas');
      cv.setAttribute('role', 'img');
      canvasCache[id] = cv;
    }
    if (cv.parentNode !== slot) {
      slot.innerHTML = '';
      slot.appendChild(cv);
    }
    return cv;
  }
  function destroyCharts() {
    // 只在整页卸载/重置时用；日常渲染走 canvas 复用
    Object.keys(canvasCache).forEach(function (id) { delete canvasCache[id]; });
    ST.charts.forEach(function (c) { try { c.destroy(); } catch (e) { } });
    ST.charts = [];
    ST.chartMap = {};
  }
  function mkChart(id, cfg) {
    var el = mountCanvas(id);
    if (!el) return null;

    // P-2：同 id 同类型时复用实例，只换数据（省掉每次切页重建图表）
    var prev = ST.chartMap[id];
    if (prev && prev.canvas && prev.canvas.isConnected && prev.canvas === el &&
        prev.config && prev.config.type === cfg.type) {
      try {
        prev.data = cfg.data;
        prev.options = cfg.options;
        prev.update('none');
        return prev;
      } catch (e) { /* 回落到重建 */ }
    }
    if (prev) { try { prev.destroy(); } catch (e) { } delete ST.chartMap[id]; }
    var c = new Chart(el, cfg);
    ST.chartMap[id] = c;
    ST.charts.push(c);
    return c;
  }
  function baseOpts() {
    return {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true, position: 'top', align: 'end',
          labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, pointStyle: 'circle', font: { size: 11 }, color: C.muted, padding: 12 }
        },
        tooltip: {
          backgroundColor: 'rgba(13,40,30,.94)', padding: 10, cornerRadius: 8, titleFont: { size: 11 }, bodyFont: { size: 12 },
          displayColors: true, boxWidth: 8, boxHeight: 8, usePointStyle: true,
          callbacks: {
            label: function (ctx) {
              var v = ctx.parsed.y != null ? ctx.parsed.y : ctx.parsed.x;
              return ' ' + ctx.dataset.label + '：' + (ctx.dataset.unit === '%' ? U.num(v, 1) + '%' : moneyFmt(v));
            }
          }
        }
      },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { color: C.muted, font: { size: 11 } } },
        y: {
          beginAtZero: true, border: { display: false },
          grid: { color: C.grid, drawTicks: false },
          maxTicksLimit: 5,
          ticks: { color: C.muted, font: { size: 10 }, padding: 6, maxTicksLimit: 5, callback: function (v) { return v === 0 ? '0' : wanFmt(v).replace('.0万', '万'); } }
        }
      }
    };
  }

  function gradient(ctx, area, color) {
    if (!area) return color;
    var g = ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, hexA(color, 0.28));
    g.addColorStop(1, hexA(color, 0.02));
    return g;
  }
  function hexA(hex, a) {
    var h = hex.replace('#', '');
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  function drawOverviewCharts() {
    var t = FB.trend('overview', ST.month, 6);
    var o = baseOpts();
    o.plugins.legend.display = true;
    mkChart('chartTrend', {
      type: 'bar',
      data: {
        labels: t.labels,
        datasets: [
          {
            label: '收入', data: t.income, backgroundColor: C.green, borderRadius: 4, barPercentage: .52, categoryPercentage: .62,
            order: 3, yAxisID: 'y'
          },
          {
            label: '经营支出', data: t.expense, backgroundColor: C.amber, borderRadius: 4, barPercentage: .52, categoryPercentage: .62,
            order: 2, yAxisID: 'y'
          },
          {
            label: '经营利润', data: t.profit, type: 'line', borderColor: C.purple, backgroundColor: C.purple,
            borderWidth: 2.4, tension: .35, pointRadius: 3.4, pointBackgroundColor: '#fff', pointBorderWidth: 2,
            order: 1, yAxisID: 'y'
          }
        ]
      },
      options: o
    });

    var s = FB.structure('income', ST.month);
    var items = s.items.length ? s.items : [{ label: '暂无数据', value: 0 }];
    var palette = C.pal;
    var totalV = items.reduce(function (a, b) { return a + b.value; }, 0);
    mkChart('chartStruct', {
      type: 'doughnut',
      data: {
        labels: items.map(function (i) { return i.label; }),
        datasets: [{
          data: items.map(function (i) { return i.value; }),
          backgroundColor: items.map(function (_, i) { return palette[i % palette.length]; }),
          borderColor: '#fff', borderWidth: 2, hoverOffset: 6
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '62%',
        plugins: {
          legend: {
            position: 'right', labels: {
              boxWidth: 8, boxHeight: 8, usePointStyle: true, pointStyle: 'circle', font: { size: 11 }, color: C.muted, padding: 10,
              generateLabels: function (chart) {
                var ds = chart.data.datasets[0];
                var sum = (ds.data || []).reduce(function (a, b) { return a + (+b || 0); }, 0);
                return chart.data.labels.map(function (l, i) {
                  var p = sum ? (ds.data[i] / sum * 100) : 0;
                  return { text: l + '  ' + U.num(p, 1) + '%', fillStyle: ds.backgroundColor[i], strokeStyle: '#fff', lineWidth: 0, index: i, pointStyle: 'circle' };
                });
              }
            }
          },
          tooltip: {
            callbacks: {
              label: function (ctx) {
                var d = (ctx.chart.data.datasets[0].data || []).reduce(function (a, b) { return a + (+b || 0); }, 0);
                var p = d ? (ctx.parsed / d * 100) : 0;
                return ' ' + ctx.label + '：' + moneyFmt(ctx.parsed) + '（' + U.num(p, 1) + '%）';
              }
            }
          }
        }
      },
      plugins: [centerText(totalV)]
    });
  }

  function centerText(total) {
    return {
      id: 'centerText',
      afterDraw: function (chart) {
        var ctx = chart.ctx, area = chart.chartArea;
        if (!area) return;
        var x = (area.left + area.right) / 2, y = (area.top + area.bottom) / 2;
        var ds = chart.data.datasets[0] && chart.data.datasets[0].data || [];
        var live = ds.reduce(function (a, b) { return a + (+b || 0); }, 0);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.fillStyle = C.greenDark;
        ctx.font = '600 17px ' + getComputedStyle(document.body).fontFamily;
        ctx.fillText(wanFmt(live), x, y - 2);
        ctx.fillStyle = C.muted;
        ctx.font = '400 11px ' + getComputedStyle(document.body).fontFamily;
        ctx.fillText('本月收入', x, y + 16);
        ctx.restore();
      }
    };
  }

  // v35：责任预算执行率走势（整体 + 各部门），画在报表→预算执行页
  function drawOwnerTrend() {
    if (!window.Chart) return;
    var tr = FB.ownerBudgetTrend(ST.month, 6);
    var labels = tr.months.map(function (m) { return U.mShort(m.month); });
    var overall = tr.months.map(function (m) { return m.rate == null ? null : Math.round(m.rate * 1000) / 10; });
    var ds = [{
      label: '整体执行率', data: overall, borderColor: '#0F6B4F', borderWidth: 2.6,
      tension: .35, pointRadius: 3, pointBackgroundColor: '#fff', pointBorderWidth: 2, pointBorderColor: '#0F6B4F',
      fill: false
    }];
    var palette = ['#C9A227', '#8B5CF6', '#2563EB', '#DC2626', '#0EA5E9', '#F97316', '#14B8A6'];
    tr.owners.forEach(function (o, i) {
      if (!o.hit) return;
      ds.push({
        label: o.name, data: o.series.map(function (v) { return v == null ? null : Math.round(v * 1000) / 10; }),
        borderColor: palette[i % palette.length], borderWidth: 1.6, borderDash: [4, 3],
        tension: .35, pointRadius: 2, fill: false, spanGaps: false
      });
    });
    var o2 = baseOpts();
    o2.plugins.legend.display = true;
    o2.plugins.legend.position = 'bottom';
    o2.plugins.legend.labels = { boxWidth: 10, font: { size: 10 } };
    o2.scales.y = { beginAtZero: true, ticks: { maxTicksLimit: 6, callback: function (v) { return v + '%'; } }, grid: { color: 'rgba(0,0,0,.06)' } };
    o2.scales.y.title = { display: false };
    mkChart('ownerTrend', { type: 'line', data: { labels: labels, datasets: ds }, options: o2 });
  }

  function drawModuleCharts(M) {
    var TN = ST.trendN || 6;
    var t = FB.trend(ST.mod, ST.month, TN);
    var o = baseOpts();
    o.plugins.legend.display = false;

    if (ST.mod === 'budget') {
      // 预算：预算 vs 实际 双线
      var ms = [];
      for (var i = TN - 1; i >= 0; i--) ms.push(U.mShift(ST.month, -i));
      var budSeries = ms.map(function (m) {
        return FB.sum(FB.monthly('budget', m), function (r) { return r.budgetAmt; });
      });
      var actSeries = ms.map(function (m) {
        // v33：实际发生改为从账里取（auto）；标 manual 的老记录仍用手填值
        return FB.budgetActual(m);
      });
      o.plugins.legend.display = true;
      mkChart('chartTrend', {
        type: 'line',
        data: {
          labels: ms.map(U.mShort),
          datasets: [
            {
              label: '预算金额', data: budSeries, borderColor: C.muted, borderDash: [5, 4], borderWidth: 1.8,
              tension: .35, pointRadius: 0, fill: false
            },
            {
              label: '实际发生', data: actSeries, borderColor: C.green, borderWidth: 2.6, tension: .35,
              pointRadius: 3.2, pointBackgroundColor: '#fff', pointBorderWidth: 2, pointBorderColor: C.green,
              fill: true, backgroundColor: function (ctx) { return gradient(ctx.chart.ctx, ctx.chart.chartArea, C.green); }
            }
          ]
        },
        options: o
      });
    } else {
      mkChart('chartTrend', {
        type: 'line',
        data: {
          labels: t.labels,
          datasets: [{
            label: '金额', data: t.values, borderColor: C.green, borderWidth: 2.6, tension: .35,
            pointRadius: 3.2, pointBackgroundColor: '#fff', pointBorderWidth: 2, pointBorderColor: C.green,
            fill: true, backgroundColor: function (ctx) { return gradient(ctx.chart.ctx, ctx.chart.chartArea, C.green); }
          }]
        },
        options: o
      });
    }

    // 右侧结构图
    var s = FB.structure(ST.mod, ST.month);
    var items = s.items.slice(0, 6);
    if (!items.length) items = [{ label: '暂无数据', value: 0 }];
    var isPct = s.unit === 'pct';
    var palette = [C.pal[0], C.pal[1], C.pal[2], C.palSoft, C.pal[3]];
    var so = {
      responsive: true, maintainAspectRatio: false, indexAxis: 'y',
      layout: { padding: { right: 6 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(13,40,30,.94)', padding: 10, cornerRadius: 8, displayColors: false,
          callbacks: {
            label: function (ctx) {
              var it = items[ctx.dataIndex];
              var v = ctx.parsed.x;
              var head = isPct ? U.num(v * 100, 1) + '%' : wanFmt(v);
              return (it && it.sub ? head + '  ·  ' + it.sub : ' ' + head);
            }
          }
        }
      },
      scales: {
        x: {
          beginAtZero: true, border: { display: false }, grid: { color: C.grid, drawTicks: false },
          ticks: {
            color: C.muted, font: { size: 10 }, maxTicksLimit: 5,
            callback: function (v) { return isPct ? Math.round(v * 100) + '%' : (v === 0 ? '0' : wanFmt(v).replace('.0万', '万')); }
          }
        },
        y: { border: { display: false }, grid: { display: false }, ticks: { color: C.ink, font: { size: 11.5 }, padding: 4 } }
      }
    };
    mkChart('chartStruct', {
      type: 'bar',
      data: {
        labels: items.map(function (i) { return i.label; }),
        datasets: [{
          data: items.map(function (i) { return i.value; }),
          backgroundColor: items.map(function (_, i2) { return palette[Math.min(i2, palette.length - 1)]; }),
          borderRadius: 5, barPercentage: .62, categoryPercentage: .78
        }]
      },
      options: so,
      plugins: [barValueLabels(items, isPct)]
    });
  }

  function barValueLabels(items, isPct) {
    return {
      id: 'barValueLabels',
      afterDatasetsDraw: function (chart) {
        var ctx = chart.ctx;
        var meta = chart.getDatasetMeta(0);
        ctx.save();
        ctx.font = '600 10.5px ' + getComputedStyle(document.body).fontFamily;
        ctx.textBaseline = 'middle';
        meta.data.forEach(function (bar, i) {
          var it = items[i] || {};
          var txt = isPct ? U.num((it.value || 0) * 100, 1) + '%' : wanFmt(it.value);
          ctx.fillStyle = C.ink;
          var x = bar.x + 6;
          var maxX = chart.chartArea.right;
          ctx.textAlign = 'left';
          if (x + ctx.measureText(txt).width > maxX) { ctx.textAlign = 'right'; x = bar.x - 6; }
          ctx.fillText(txt, x, bar.y);
        });
        ctx.restore();
      }
    };
  }

  /* ---------------- 绑定 ---------------- */
  var contentBound = false;
  function bindContent() {
    if (!contentBound) {
      $('#content').addEventListener('click', onContentClick);
      contentBound = true;
    }
    if (ST.mod !== 'overview') bindTable();
  }

  // v73：行勾选改成 tbody 上的事件委托——原来每批追加都全表重扫一遍，2 万条时是 O(n²)
  function bindRowChecks(scope) {
    var tb = scope && scope.tagName === 'TBODY' ? scope : (scope ? scope.querySelector('tbody') : null);
    if (!tb || tb._rcDeleg) return;
    tb._rcDeleg = 1;
    tb.addEventListener('change', function (e) {
      var cb = e.target && e.target.closest ? e.target.closest('.row-check') : null;
      if (!cb) return;
      ST.sel[cb.getAttribute('data-id')] = cb.checked;
      var tr = cb.closest('tr');
      if (tr) tr.classList.toggle('selected', cb.checked);
    });
  }

  // v23：表格分段追加——一次显示上百条时先出首屏，剩下的每帧补一批
  // v73：每批 120 → 300，并且不再每批重扫全表（勾选走 tbody 事件委托）
  function drainChunks() {
    var job = ST._chunk;
    if (!job) return;
    var tbody = $('#tableCard tbody');
    if (!tbody) { ST._chunk = null; return; }
    if (job.i >= job.rows.length) {
      ST._chunk = null;
      var sen0 = tbody.querySelector('.chunk-sentinel');
      if (sen0 && sen0.parentNode) sen0.parentNode.removeChild(sen0);
      return;
    }
    var batch = job.rows.slice(job.i, job.i + 300);
    var html = '';
    batch.forEach(function (r) { html += rowHTML(r, job.fs); });
    var sentinel = tbody.querySelector('.chunk-sentinel');
    if (sentinel) sentinel.insertAdjacentHTML('beforebegin', html);
    else tbody.insertAdjacentHTML('beforeend', html);
    job.i += batch.length;
    if (job.i >= job.rows.length) {
      var sen2 = tbody.querySelector('.chunk-sentinel');
      if (sen2 && sen2.parentNode) sen2.parentNode.removeChild(sen2);
      ST._chunk = null;
      return;
    }
    var sen3 = tbody.querySelector('.chunk-sentinel');
    if (sen3 && sen3.firstChild) sen3.firstChild.textContent = '正在显示 ' + (job.base + job.i) + ' / ' + job.total + ' 条…';
    requestAnimationFrame(drainChunks);
  }

  /* v73：直接按 Ctrl+P 打印时，表里可能还只铺了前几百行（分块渲染没走完），
     打出来会少数据。这里在打印前把剩下的行一次性灌进去（上限 5000 行，再多本来也不该打）。 */
  function drainChunksSync(limit) {
    var job = ST._chunk;
    if (!job) return 0;
    var tbody = $('#tableCard tbody');
    if (!tbody) { ST._chunk = null; return 0; }
    var cap = limit || 5000;
    var added = 0, html = '';
    while (job.i < job.rows.length && added < cap) {
      var r = job.rows[job.i];
      html += rowHTML(r, job.fs);
      job.i++; added++;
    }
    var sentinel = tbody.querySelector('.chunk-sentinel');
    if (html) {
      if (sentinel) sentinel.insertAdjacentHTML('beforebegin', html);
      else tbody.insertAdjacentHTML('beforeend', html);
    }
    if (job.i >= job.rows.length) {
      ST._chunk = null;
      if (sentinel && sentinel.parentNode) sentinel.parentNode.removeChild(sentinel);
    } else if (sentinel && sentinel.firstChild) {
      sentinel.firstChild.textContent = '正在显示 ' + (job.base + job.i) + ' / ' + job.total + ' 条…';
    }
    return added;
  }

  function bindTable() {
    var card = $('#tableCard');
    if (!card) return;
    var s = $('#searchInput');
    if (s) {
      var t;
      s.addEventListener('input', function () {
        clearTimeout(t);
        var v = s.value;
        t = setTimeout(function () {
          ST.q = v; ST.page = 1;
          refreshTable();
          var el = $('#searchInput');
          if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
        }, 260);
      });
    }
    var ca = $('#checkAll');
    if (ca) ca.addEventListener('change', function () {
      var per = ST.size > 0 ? ST.size : filteredRows().length;
      var view = filteredRows().slice((ST.page - 1) * per, (ST.page - 1) * per + per);
      view.forEach(function (r) { ST.sel[r.id] = ca.checked; });
      refreshTable();
    });
    bindRowChecks(card);
    var ps = $('#pageSize');
    if (ps) ps.addEventListener('change', function () {
      ST.size = pageSizeInit(ps.value);
      ST.page = 1;
      FB.setSettings({ pageSize: ST.size });
      refreshTable();
    });
    var pss = $('#printSizeSel');
    if (pss) pss.addEventListener('change', function () {
      ST.printSize = pss.value;
      FB.setSettings({ printSize: ST.printSize });
      applyPrintSize();
      refreshTable();
    });
    drainChunks();
    $$('th[data-sort]', card).forEach(function (th) {
      th.addEventListener('click', function (e) {
        if (e.target.closest('.col-resizer')) return;
        var k = th.getAttribute('data-sort');
        if (ST.sort.key === k) ST.sort.dir = -ST.sort.dir;
        else ST.sort = { key: k, dir: 1 };
        refreshTable();
      });
    });
    // C-9：拖拽列宽并记住
    $$('.col-resizer', card).forEach(function (h) {
      h.addEventListener('mousedown', function (e) {
        e.preventDefault(); e.stopPropagation();
        var th = h.closest('th');
        var startX = e.clientX, startW = th.getBoundingClientRect().width;
        function move(ev) { th.style.width = Math.max(64, startW + ev.clientX - startX) + 'px'; }
        function up() {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          var w = Math.round(th.getBoundingClientRect().width);
          var colW = Object.assign({}, FB.settings().colW || {});
          colW[ST.mod + '.' + h.getAttribute('data-col')] = w;
          FB.setSettings({ colW: colW });
        }
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    });
    // C-5：双击单元格行内编辑
    $$('td[data-k]', card).forEach(function (td) {
      td.addEventListener('dblclick', function () { startInlineEdit(td); });
    });
  }

  // 行内编辑：双击表格单元格直接改，回车保存、Esc 放弃
  function startInlineEdit(td) {
    if (td.querySelector('input,select')) return;
    var tr = td.closest('tr');
    if (!tr) return;
    var id = tr.getAttribute('data-id');
    var key = td.getAttribute('data-k');
    var f = FB.fields(ST.mod).filter(function (x) { return x.k === key; })[0];
    if (!f || f.req && false) return;
    var rec = (FB.monthly(ST.mod, ST.month).filter(function (r) { return r.id === id; })[0]) || null;
    if (!rec) return;
    var old = rec[key];
    var html;
    if (f.type === 'select') {
      var opts = FB.fieldOptions(ST.mod, key);
      html = '<select class="inline-input">' + opts.map(function (o) {
        return '<option value="' + esc(o) + '"' + (o === old ? ' selected' : '') + '>' + esc(o) + '</option>';
      }).join('') + '</select>';
    } else if (f.type === 'date') {
      html = '<input class="inline-input" type="date" value="' + esc(String(old || '').slice(0, 10)) + '">';
    } else if (f.type === 'money' || f.type === 'number' || f.type === 'percent') {
      html = '<input class="inline-input num" type="text" inputmode="decimal" value="' + esc(old == null ? '' : old) + '">';
    } else {
      html = '<input class="inline-input" type="text" value="' + esc(old == null ? '' : old) + '">';
    }
    td.innerHTML = html;
    var inp = td.querySelector('.inline-input');
    inp.focus();
    if (inp.select) inp.select();
    var done = false;
    function commit(ok) {
      if (done) return; done = true;
      var v = inp.value;
      var patch = {};
      if (f.type === 'money' || f.type === 'number' || f.type === 'percent') {
        patch[key] = numInput(v);
        if (!isFinite(patch[key])) { toast('「' + f.label + '」不是有效数字：' + v, 'err'); refreshTable(); return; }
      } else patch[key] = v;
      if (ok && String(patch[key]) !== String(old == null ? '' : old)) {
        FB.updateRecord(ST.mod, id, patch);
        toast('已更新「' + f.label + '」');
      }
      refreshTable();
      var kpiBox = $('#content .kpis');
      if (kpiBox) { kpiBox.outerHTML = '<div class="kpis">' + FB.kpi(ST.mod, ST.month).map(kpiHTML).join('') + '</div>'; }
      if (typeof drawModuleCharts === 'function' && ST.mod !== 'overview') drawModuleCharts(MOD[ST.mod]);
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
    });
    inp.addEventListener('blur', function () { commit(true); });
  }

  function onContentClick(e) {
    var btn = e.target.closest('[data-act],[data-mod]');
    if (!btn) return;
    if (btn.hasAttribute('data-mod')) { go(btn.getAttribute('data-mod')); return; }
    var act = btn.getAttribute('data-act');
    var id = btn.getAttribute('data-id');
    // v66：'n:模块' 是「跳到某个模块」的通用写法（三件事卡片的入口用的就是它）。
    // 以前没人接这个前缀，点「看应付明细」什么都不发生 —— 用户以为是按钮坏了。
    if (act && act.indexOf('n:') === 0) { go(act.slice(2)); return; }
    switch (act) {
      case 'add': openRecord(null); break;
      case 'edit': openRecord(id); break;
      case 'copyMonth': openCopyMonth(); break;
      case 'undoHistory': openUndoHistory(); break;
      case 'todo': openTodo(); break;
      case 'quickAdd': openQuickAdd(); break;
      case 'todayAr': go('receivable'); break;
      case 'todayAp': go('payable'); break;
      case 'todayClose': openWizard(); break;
      case 'todayClaims': openClaims(''); break;
      case 'todayPromise': openPromise(); break;
      case 'del': confirmDelete(id); break;
      case 'batch': openBatch(); break;
      case 'exportDetail': exportDetail(); break;
      case 'fields': openFields(); break;
      case 'template': downloadTemplate(); break;
      case 'import': openImport(); break;
      case 'export': exportModule(); break;
      case 'exportAll': exportAll(); break;
      case 'add': openRecord(null); break;
      case 'copyMonth': openCopyMonth(); break;
      case 'undoHistory': openUndoHistory(); break;
      case 'todo': openTodo(); break;
      case 'print': printCurrentPage(); break;
      case 'bankRecon': openBankRecon(); break;
      case 'printFull':
        if (typeof printReports !== 'function') { toast('报表还没准备好，稍等一下再试', 'warn'); break; }
        try { printReports('month', { detail: true }); } catch (e) { toast('打印失败了：' + (e && e.message || e), 'warn'); }
        break;
      case 'toggleSettle': toggleSettle(); break;
      case 'backup': openBackup(); break;
      case 'openingImport': openOpeningImport({}); break;
      case 'reports': openReports(); break;
      case 'closing': openClosing(); break;
      case 'audit': openAudit(); break;
      case 'search': openSearch(); break;
      case 'books': openBooks(); break;
      case 'parties': openParties(); break;
      case 'trace': openTrace(ST.mod, btn.getAttribute('data-id')); break;
      case 'reconcile': openReconcile(); break;
      case 'wizard': openWizard(); break;
      case 'monthEnd': openMonthEnd(); break;
      case 'modules': openModules(); break;
        case 'theme': openTheme(); break;
      case 'nav': document.body.classList.contains('nav-open') ? closeNav() : openNav(); break;
      case 'assetCard': openAssetCard(id); break;
      case 'dispose': openDispose(id); break;
      case 'undispose': (function () {
        var u = FB.undispose(id);
        toast(u ? '已撤销处置' : '没有找到处置记录', u ? 'ok' : 'warn');
        FB.reload(); render();
      })(); break;
      case 'guide': openGuide(0); break;
      case 'guideOff': FB.setSettings({ guideSeen: true }); render(); break;
      case 'initBook': openInit(); break;
      case 'budgetSet': openBudgetSet(); break;
      case 'batchImport': openBatchImport(); break;
      case 'stmtIn': openStmtImport(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'stmtledger': openStmtLedger(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'redinv': openRedInvoice(id); break;
      case 'transit': openTransit(id); break;
      case 'transitlist': openTransitList(); break;
      case 'basis': openBasis(); break;
      case 'editBrand': openBrand(); break;
      case 'page-prev': ST.page = Math.max(1, ST.page - 1); refreshTable(); break;
      case 'page-next': ST.page = ST.page + 1; refreshTable(); break;
      case 'page-go': ST.page = +btn.getAttribute('data-page'); refreshTable(); break;
      case 'clearSearch': ST.q = ''; ST.page = 1; render(); break;
      case 'trendN':
        ST.trendN = +btn.getAttribute('data-n') || 6;
        FB.setSettings({ trendN: ST.trendN });
        render();
        break;
      case 'dup': duplicateSaved(id); break;
      case 'billcmp': openBillCompare(); break;
      case 'vatsheet': openVatSheet(); break;
      case 'agingpay': openPayAging(); break;
      case 'payterms': openPayTerms(); break;
      case 'gencit': openGenCit(); break;
      case 'paycmp': openPayCompare(); break;
      case 'stmt': openStatement(ST.mod, btn.getAttribute('data-party')); break;
      case 'payExp': doPayExpense(id); break;
      case 'bankMatch': doBankMatch(); break;
      case 'budgetAlert': openBudgetAlert(); break;
      case 'budgetVersions': openBudgetVersions(); break;
      case 'shortcuts': openShortcuts(); break;
      case 'pay': openPay(); break;
      case 'arap': openArAp(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'aging': openAging(); break;
      case 'shsheet': openShareholderSheet(); break;
      case 'payplan': openPayPlan(); break;
      case 'paycal': openPayCal(); break;
      case 'mode': openMode(); break;
      case 'collectcal': openCollectCal(); break;
      case 'netpos': openNetPosition(); break;
      case 'wobook': openWriteOffBook(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'writeoff': openWriteOff(ST.mod, id); break;
      case 'settleFull': doSettleFull(ST.mod, id); break;
      case 'settleParty': openSettleParty(ST.mod, id); break;
      case 'settleFlatDoc': openSettleFlatDoc(ST.mod, id); break;
      case 'advance': openAdvance(); break;
      case 'prepaid': openPrepaid(); break;
      case 'claims': openClaims(ST.mod === 'payable' ? 'out' : (ST.mod === 'receivable' ? 'in' : '')); break;
      case 'custterm': openCustTerms(); break;
      case 'exppay': openExpToPay(); break;
      case 'dupcheck': openDupCheck(); break;
      case 'gensur': openGenSurtax(); break;
      case 'genvat': openGenVat(); break;
      case 'certify': openCertify(); break;
      case 'nobill': openNoBill(); break;
      case 'nobillrate': openNoBillRate(); break;
      case 'shareholder': openShareholder(); break;
      case 'batchCollect': openBatchCollect(); break;
      case 'flowBatch': openFlowBatch(); break;
      case 'stmtBatches': openStmtBatches(); break;
      case 'smartMatch': openSmartMatch(); break;
      case 'bossSheet': openBossSheet(); break;
      case 'dayBook': openDayBook(); break;
      case 'contra': openContra(); break;
      case 'agentbook': openAgentBook(); break;
      case 'netting': openNetting(); break;
      case 'promise': openPromise(); break;
      case 'chase': openChase(); break;
      case 'paywait': openPayWait(); break;
      case 'cashfc': openForecast(); break;
      case 'batchPay': openBatchPay(); break;
      case 'materials': openMaterials(); break;
      case 'owners': openOwners(); break;
      case 'forecastCalc': openForecast(); break;
      case 'selAllFiltered': selAllFiltered(); break;
    }
  }

  /* ---------------- 便捷：复制一行 / 跨页全选 ---------------- */
  function duplicateSaved(id) {
    var r = FB.duplicateRecord(ST.mod, id);
    if (!r) { toast('复制失败', 'err'); return; }
    ST.page = 1;
    render();
    toast('已复制为「' + (r.title || '') + '」，可再编辑改日期', 'ok');
  }

  function selAllFiltered() {
    var rows = filteredRows();
    rows.forEach(function (r) { ST.sel[r.id] = true; });
    refreshTable();
    toast('已选中 ' + rows.length + ' 条（含其它分页）', 'ok');
  }

  /* ---------------- v79：逐笔收付明细批量入账 ---------------- */
  /* 一行 = 一笔真实的钱进出，可以指名单张应收/应付。
     「A 付的其实是 B 的货款」就在这里指定 —— 不靠日期猜，靠人点。 */
  function openFlowBatch() {
    var accounts = (FB.accountNames ? FB.accountNames() : []) || ['基本户'];
    var body = '<div class="fb-wrap">' +
      '<div class="fb-tools">' +
      '<button class="btn ghost sm" id="fbDemo">填入示例</button>' +
      '<button class="btn ghost sm" id="fbPick">从应收/应付待结清单里选单</button>' +
      '<label class="btn ghost sm" for="fbFile">选择文件…</label>' +
      '<input id="fbFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
      '</div>' +
      '<textarea id="fbText" class="fb-text" spellcheck="false" placeholder="从 Excel 直接粘贴。第一行是表头：\n方向\t日期\t金额\t往来单位\t指定单据\t账户\t税率\t摘要\n收\t2026-08-15\t12000\t华东商贸\t\tG银行\t收到货款（抹零 258）\n付\t2026-08-16\t8000\t宏远五金\t\tG银行\t代付华东商贸的货款\n（「指定单据」留空 = 按同户 FIFO 自动冲；填单据号可指定，多个用逗号隔开）"></textarea>' +
      '<div class="fb-opts">' +
      '<label class="chk"><input type="checkbox" id="fbFund" checked> 同时记资金流水</label>' +
      '<label class="chk"><input type="checkbox" id="fbDiff" checked> 整户结清后自动冲平抹零差额</label>' +
      '<label class="chk"><input type="checkbox" id="fbCross"> 允许跨户对冲（钱冲完自己的单再冲别家）</label>' +
      '<label class="chk"><input type="checkbox" id="fbDedupe" checked> 跳过重复</label>' +
      '</div>' +
      '<div id="fbPreview" class="fb-preview"><div class="fb-empty">还没有数据。粘贴表格，或点「填入示例」看格式。</div></div>' +
      '</div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '逐笔收付明细',
      sub: '一行一笔钱。可以指名单张单据 —— A 付的其实是 B 的货款、一笔钱分冲三张单，都在这里。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="fbRun">开始入账</button>'
    });

    function parse() {
      var txt = mask.querySelector('#fbText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var head = String(lines[0]).split(sep).map(function (h) { return h.trim(); });
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      var pick = function (cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        for (var q = 0; q < names.length; q++) {
          for (var h in idx) if (String(h).indexOf(names[q]) === 0) return cells[idx[h]];
        }
        return '';
      };
      var out = [];
      for (var i = 1; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        var dTxt = pick(cells, ['方向', '收/付', '收支', '类型', 'dir']);
        var dir = /^收|收入|进|流入|回款/.test(dTxt) ? 'in' : (/^付|支|支出|出|流出/.test(dTxt) ? 'out' : '');
        var tgt = pick(cells, ['指定单据', '单据号', '关联单据', 'targets']);
        out.push({
          dir: dir, date: pick(cells, ['日期', '业务日期', 'date']),
          amount: pick(cells, ['金额', 'amount']),
          party: pick(cells, ['往来单位', '客户', '供应商', '对方', 'party']),
          targets: String(tgt || '').split(/[,，;\s]+/).filter(Boolean),
          account: pick(cells, ['账户', '银行账户', 'account']),
          rate: pick(cells, ['税率', 'rate', 'taxRate']),
          /* v89：整列接上「税点另收」——那点税不冲货款，单独进税费台账 */
          taxExtra: pick(cells, ['税点另收', '税点', '另收', 'taxExtra']),
          ticket: pick(cells, ['票据号', '票号', '票据', 'ticket']),
          note: pick(cells, ['摘要', '备注', '事项', 'note'])
        });
      }
      return out;
    }

    function preview() {
      var rows = parse();
      var box = mask.querySelector('#fbPreview');
      if (!rows.length) { box.innerHTML = '<div class="fb-empty">还没有数据。</div>'; return; }
      var head = '<tr><th>#</th><th>方向</th><th>日期</th><th>往来单位</th><th class="ta-r">金额</th><th>指定单据</th><th>账户</th><th>票据号</th><th>税率</th><th class="ta-r">税点另收</th><th>摘要</th></tr>';
      previewPager(box, {
        rows: rows, head: head, note: '标红的方向/日期/金额有问题，入账时会跳过',
        bad: function (r) { return !r.dir || !FB.normDate(r.date) || !FB.parseAmt(r.amount); },
        cell: function (r, i) {
          return '<td>' + (i + 1) + '</td><td>' + (r.dir === 'in' ? '收' : r.dir === 'out' ? '付' : '—') +
          '</td><td>' + esc(FB.normDate(r.date) || r.date || '—') + '</td><td>' + esc(r.party || '—') + '</td><td class="ta-r">' +
          (FB.parseAmt(r.amount) ? moneyFmt(FB.parseAmt(r.amount)) : '—') + '</td><td>' + esc((r.targets || []).join(' / ') || '自动') +
          '</td><td>' + esc(r.account || '—') + '</td><td>' + esc(r.ticket || '—') + '</td><td>' + esc(r.rate || '不拆') +
          '</td><td class="ta-r">' + (FB.parseAmt(r.taxExtra) ? moneyFmt(FB.parseAmt(r.taxExtra)) : '—') +
          '</td><td>' + esc(r.note || '—') + '</td>';
        }
      });
    }
    mask.querySelector('#fbText').addEventListener('input', preview);
    mask.querySelector('#fbDemo').addEventListener('click', function () {
      mask.querySelector('#fbText').value = [
        ['方向', '日期', '金额', '往来单位', '指定单据', '账户', '税率', '税点另收', '票据号', '摘要'].join('\t'),
        ['收', ST.month + '-05', '12000', '华东商贸', '', 'G银行', '13%', '1300', '票-0812', '货款 10700 + 税点另收 1300'].join('\t'),
        ['收', ST.month + '-08', '6800', '恒信实业', '', 'N银行', '免税', '', '', '微信收款转存'].join('\t'),
        ['付', ST.month + '-10', '8000', '宏远五金', '', 'G银行', '6%', '', '票-0815', '代付华东商贸的货款'].join('\t'),
        ['付', ST.month + '-12', '1500', '鸿运五金', '', '微信', '', '', '', '零星采购'].join('\t')
      ].join('\n');
      preview();
    });
    mask.querySelector('#fbPick').addEventListener('click', function () {
      var rs = (FB.records('receivable') || []).filter(function (r) { return (+r.openAmt || 0) > 0.005 && r.status !== '已作废'; });
      if (!rs.length) { toast('当前没有未结应收', 'warn'); return; }
      var body2 = '<div class="fb-preview"><table><thead><tr><th></th><th>日期</th><th>客户</th><th>事项</th><th class="ta-r">未收</th><th>单据号</th></tr></thead><tbody>' +
        rs.slice(0, 60).map(function (r, i) {
          return '<tr><td><input type="checkbox" class="pickone" value="' + esc(r.id) + '"></td><td>' + esc(r.date) + '</td><td>' + esc(r.party || '') +
            '</td><td>' + esc(r.title || '') + '</td><td class="ta-r">' + moneyFmt(r.openAmt) + '</td><td class="mono">' + esc(r.id) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      var mk2 = modal({
        eyebrow: '选单', title: '从待结清的应收里选单', size: 'wide',
        body: '<p class="modal-text">勾选后会把单据号填进「指定单据」列，可以从里面挑一张或几张。</p>' + body2,
        footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="pickOk">填入</button>'
      });
      mk2.querySelector('#pickOk').addEventListener('click', function () {
        var ids = [];
        mk2.querySelectorAll('.pickone').forEach(function (c) { if (c.checked) ids.push(c.value); });
        if (!ids.length) { toast('没有勾选', 'warn'); return; }
        var area = mask.querySelector('#fbText');
        area.value = area.value.trimEnd() + '\n' + ['收', ST.month + '-15', '', '', ids.join(','), 'G银行', '按指定单据冲销'].join('\t');
        closeModal(mk2); preview();
        toast('已加一行，补上金额和往来单位就能入账', 'ok');
      });
    });
    mask.querySelector('#fbFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(fr.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#fbText').value = aoa.filter(function (r) { return r.join('').trim(); })
            .map(function (r) { return r.join('\t'); }).join('\n');
          preview();
          toast('已读入 ' + Math.max(0, aoa.length - 1) + ' 行', 'ok');
        } catch (err) { toast('文件读不出来：' + err.message, 'err'); }
      };
      fr.readAsArrayBuffer(f);
    });
    mask.querySelector('#fbRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据', 'warn'); return; }
      var diffOn = mask.querySelector('#fbDiff').checked;
      rows.forEach(function (r) { if (diffOn) r.diff = true; });
      var res = FB.flowBatch(rows, {
        fund: mask.querySelector('#fbFund').checked,
        dedupe: mask.querySelector('#fbDedupe').checked
      });
      var msg = '入账 ' + res.ok + ' 笔';
      if (res.settledN) msg += '，冲销 ' + res.settledN + ' 张单共 ' + moneyFmt(res.settledAmt);
      if (res.flat) msg += '，冲平差额 ' + moneyFmt(res.flat);
      if (res.funds) msg += '，另记资金流水 ' + res.funds + ' 笔';
      if (res.dup) msg += '，跳过重复 ' + res.dup;
      toast(msg, res.ok ? 'ok' : 'warn');
      if (res.errors && res.errors.length) {
        mask.querySelector('#fbPreview').innerHTML = '<div class="fb-err"><b>' + res.errors.length + ' 行没入账：</b><ul>' +
          res.errors.slice(0, 12).map(function (e) { return '<li>第 ' + e.line + ' 行：' + esc(e.msg) + '</li>'; }).join('') +
          '</ul></div>';
      } else { closeModal(mask); render(); }
    });
  }

  /* ---------------- v83：收支一本账 —— 一天一行，钱怎么走的看得见 ---------------- */
  /* 不看科目、不看余额表，就看每天的进出和当天结余。
     这是现金日记账口径：钱真的动了才记；应收应付挂在末尾，不混进来。 */
  function openDayBook() {
    var d = FB.dayBook(ST.month);
    function r2n(x) { return Math.round((+x || 0) * 100) / 100; }
    var KIND = { salesIn: '销售回款', otherIn: '其他收入', purchaseOut: '采购付款',
      wageOut: '工资', taxOut: '税费', otherOut: '其他支出' };
    var card = function (label, val, sub, cls) {
      return '<div class="bs-card ' + (cls || '') + '"><div class="bs-lb">' + label + '</div>' +
        '<div class="bs-v">' + moneyFmt(val) + '</div><div class="bs-sub">' + (sub || '') + '</div></div>';
    };
    var bodyRows = d.rows.map(function (row) {
      var items = row.items.map(function (it) {
        return '<div class="db-it ' + (it.dir === 'in' ? 'in' : 'out') + '">' +
          '<span class="db-it-dir">' + (it.dir === 'in' ? '进' : '出') + '</span>' +
          '<span class="db-it-amt">' + moneyFmt(it.amt) + '</span>' +
          '<span class="db-it-party">' + esc(it.party || '—') + '</span>' +
          '<span class="db-it-kind">' + esc(KIND[it.kind] || '') + '</span>' +
          '<span class="db-it-acc">' + esc(it.account) + '</span>' +
          '<span class="db-it-note">' + esc(it.title || '') + '</span>' +
          (it.claims ? '<span class="db-it-ck">冲 ' + it.claims + ' 张单</span>' : '') +
          '</div>';
      }).join('');
      return '<tr>' +
        '<td class="db-date"><details><summary>' + esc(row.date.slice(5)) + ' <i>' + row.count + ' 笔</i></summary>' +
        '<div class="db-items">' + items + '</div></details></td>' +
        '<td class="ta-r">' + (row.inAmt ? moneyFmt(row.inAmt) : '—') + '</td>' +
        '<td class="ta-r">' + (row.outAmt ? moneyFmt(row.outAmt) : '—') + '</td>' +
        '<td class="ta-r">' + moneyFmt(row.net) + '</td>' +
        '<td class="ta-r db-bal">' + moneyFmt(row.bal) + '</td>' +
        '</tr>';
    }).join('');
    var body = '<div class="fb-wrap">' +
      '<p class="bc-tip">按天摊开的现金日记账：钱真的动了才记一行。点日期展开看那天每一笔是谁、走哪个账户、冲了哪几张单。</p>' +
      '<div class="bs-grid">' +
      card('月初余额', d.start, '上月末结转') +
      card('本月进', d.inAmt, d.days + ' 天有发生', 'ok') +
      card('本月出', d.outAmt, '', 'bad') +
      card('月末余额', d.end, '进 − 出 = ' + moneyFmt(d.net)) +
      '</div>' +
      (d.rows.length ? '<table class="bs-tb db-tb"><thead><tr><th>日期（点开看明细）</th><th class="ta-r">进</th>' +
        '<th class="ta-r">出</th><th class="ta-r">当日净</th><th class="ta-r">结余</th></tr></thead><tbody>' +
        bodyRows + '</tbody></table>'
        : '<div class="fb-empty">这个月资金台账还没有记录。到「资金台账」里记第一笔，或从银行流水粘进来。</div>') +
      '<div class="bs-note">这本账只记现金：<b>本月还有应收未收 ' + moneyFmt(d.recvOpen) +
      '、应付未付 ' + moneyFmt(d.payOpen) + '</b>，钱没动所以不在这本账里。' +
      '想看「赚了多少」用「真实经营」那张纸；想看「钱怎么走的」看这本。</div>' +
      '</div>';
    var mask = modal({
      eyebrow: '收支一本账',
      title: '这个月的钱怎么走的',
      sub: d.label + ' · 一天一行，进出和结余都在同一行上',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="dbExport">导出这本账</button>'
    });
    mask.querySelector('#dbExport').addEventListener('click', function () {
      try {
        var rows = [['日期', '进', '出', '当日净', '结余', '笔数']];
        d.rows.forEach(function (row) { rows.push([row.date, row.inAmt, row.outAmt, row.net, row.bal, row.count]); });
        rows.push(['合计', d.inAmt, d.outAmt, d.net, d.end, '']);
        var csv = rows.map(function (r) { return r.join(','); }).join('\r\n');
        download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), '收支一本账_' + ST.month + '.csv');
        toast('已导出');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* ---------------- v82：真实经营一页纸 —— 大多没票也能看清赚没赚 ---------------- */
  /* 小工厂没票是常态。这张表不评价「票够不够」，只回答老板关心的四件事：
     这个月真实赚了多少、钱在哪、还欠谁 / 谁还欠我、税上还要补多少。
     无票的收支照样算进利润 —— 记的是业务，不是发票。 */
  function openBossSheet() {
    var b = FB.bossSheet(ST.month);
    var nb = b.noBill || {}, ab = b.addBack || {};
    function pct(x) { return (Math.round(x * 10) / 10) + '%'; }
    function r2n(x) { return Math.round((+x || 0) * 100) / 100; }
    var card = function (label, val, sub, cls) {
      return '<div class="bs-card ' + (cls || '') + '"><div class="bs-lb">' + label + '</div>' +
        '<div class="bs-v">' + val + '</div><div class="bs-sub">' + (sub || '') + '</div></div>';
    };
    var body = '<div class="fb-wrap">' +
      '<p class="bc-tip">看的不是发票齐不齐，是生意本身：无票的收支一样进利润。数字与利润表、资金台账同一口径。</p>' +
      '<div class="bs-grid">' +
      card('本月真实净利', moneyFmt(b.profit), '利润总额 ' + moneyFmt(b.profitTotal) + '（已含无票成本）', b.profit >= 0 ? 'ok' : 'bad') +
      card('本月现金净流', moneyFmt(b.cashNet), '收 ' + moneyFmt(b.cashIn) + ' / 付 ' + moneyFmt(b.cashOut), b.cashNet >= 0 ? 'ok' : 'bad') +
      card('现有现金', moneyFmt(b.cashBal), '银行 ' + moneyFmt(b.billNet + b.mixedNet) + ' · 现金 ' + moneyFmt(b.cashNetCash)) +
      card('无票占比', pct(nb.noRatio || 0), '无票 ' + moneyFmt(r2n((nb.revNoBill || 0) + (nb.costNoBill || 0))) + ' / 全部 ' + moneyFmt(nb.allAmt || 0), (nb.noRatio || 0) >= 50 ? 'warn' : '') +
      '</div>' +
      '<table class="bs-tb"><thead><tr><th>往来</th><th class="ta-r">有票</th><th class="ta-r">无票（收据/白条）</th><th class="ta-r">合计</th></tr></thead><tbody>' +
      '<tr><td>收入</td><td class="ta-r">' + moneyFmt(nb.revBill || 0) + '</td><td class="ta-r">' + moneyFmt(nb.revNoBill || 0) + '</td><td class="ta-r">' + moneyFmt(r2n((nb.revBill || 0) + (nb.revNoBill || 0))) + '</td></tr>' +
      '<tr><td>采购 / 费用</td><td class="ta-r">' + moneyFmt(nb.costBill || 0) + '</td><td class="ta-r">' + moneyFmt(nb.costNoBill || 0) + '</td><td class="ta-r">' + moneyFmt(r2n((nb.costBill || 0) + (nb.costNoBill || 0))) + '</td></tr>' +
      '<tr class="sum"><td>合计</td><td class="ta-r">' + moneyFmt(r2n((nb.revBill || 0) + (nb.costBill || 0))) + '</td><td class="ta-r">' + moneyFmt(r2n((nb.revNoBill || 0) + (nb.costNoBill || 0))) + '</td><td class="ta-r">' + moneyFmt(nb.allAmt || 0) + '</td></tr>' +
      '</tbody></table>' +
      '<table class="bs-tb"><thead><tr><th>还欠谁 / 谁欠我</th><th class="ta-r">金额</th><th>说明</th></tr></thead><tbody>' +
      '<tr><td>应收未收</td><td class="ta-r">' + moneyFmt(b.recv) + '</td><td>客户欠我们的，含无票的那部分</td></tr>' +
      '<tr><td>应付未付</td><td class="ta-r">' + moneyFmt(b.pay) + '</td><td>我们欠供应商的</td></tr>' +
      '<tr class="sum"><td>净头寸</td><td class="ta-r">' + moneyFmt(r2n(b.recv - b.pay)) + '</td><td>正数 = 别人欠我们的多</td></tr>' +
      '</tbody></table>' +
      '<table class="bs-tb"><thead><tr><th>税这块</th><th class="ta-r">本月</th><th>口径</th></tr></thead><tbody>' +
      '<tr><td>增值税</td><td class="ta-r">' + moneyFmt(b.tax.vat) + '</td><td>按发票台账算，无票业务不产生</td></tr>' +
      '<tr><td>附加税费</td><td class="ta-r">' + moneyFmt(b.tax.surcharge) + '</td><td>城建税 + 教育费附加等</td></tr>' +
      '<tr><td>企业所得税</td><td class="ta-r">' + moneyFmt(b.tax.cit) + '</td><td>已计提数</td></tr>' +
      '<tr class="sum"><td>合计</td><td class="ta-r">' + moneyFmt(b.tax.total) + '</td><td></td></tr>' +
      '</tbody></table>' +
      (function () {
        var ts = FB.taxSimple(ST.month), p = ts.profile;
        var lb = (p.taxpayer === 'general' ? '一般纳税人' : '小规模纳税人') + ' · ' + (p.mode === 'deemed' ? '核定征收' : '查账征收');
        return '<table class="bs-tb" id="bsTax"><thead><tr><th>按你的征收方式算</th><th class="ta-r">本月</th><th>怎么来的</th></tr></thead><tbody>' +
          '<tr><td>销售额（不含税）</td><td class="ta-r">' + moneyFmt(ts.salesEx) + '</td><td>' + lb + '</td></tr>' +
          '<tr><td>增值税</td><td class="ta-r">' + moneyFmt(ts.vat) + '</td><td>' +
            (p.taxpayer === 'general' ? '销项 − 进项（按发票台账）' : (ts.exempt ? '月销售额不超 10 万，免征' : '征收率 ' + pct(p.levy * 100))) + '</td></tr>' +
          '<tr><td>附加税费</td><td class="ta-r">' + moneyFmt(ts.surtax) + '</td><td>增值税 × ' + pct(p.surtaxRate * 100) + '</td></tr>' +
          '<tr><td>企业所得税</td><td class="ta-r">' + moneyFmt(ts.cit) + '</td><td>' +
            (p.mode === 'deemed' ? '收入 × 应税所得率 ' + pct(p.deemedRate * 100) + ' × ' + pct(p.citRate * 100) : '利润 ' + moneyFmt(ts.profit) + ' × ' + pct(p.citRate * 100)) + '</td></tr>' +
          '<tr class="sum"><td>本月税费合计</td><td class="ta-r">' + moneyFmt(ts.total) + '</td><td>不算在成本里，单列</td></tr>' +
          '</tbody></table>' +
          '<div class="fb-opts bs-taxset">' +
          '<label class="chk">身份 <select class="inp" id="bsTaxpayer">' +
            '<option value="small"' + (p.taxpayer === 'small' ? ' selected' : '') + '>小规模纳税人</option>' +
            '<option value="general"' + (p.taxpayer === 'general' ? ' selected' : '') + '>一般纳税人</option></select></label>' +
          '<label class="chk">征收率 <select class="inp" id="bsLevy">' +
            '<option value="0.01"' + (Math.abs(p.levy - 0.01) < 1e-6 ? ' selected' : '') + '>1%</option>' +
            '<option value="0.03"' + (Math.abs(p.levy - 0.03) < 1e-6 ? ' selected' : '') + '>3%</option>' +
            '<option value="0"' + (p.levy === 0 ? ' selected' : '') + '>免税 / 不开票</option></select></label>' +
          '<label class="chk">所得税 <select class="inp" id="bsCitMode">' +
            '<option value="audit"' + (p.mode === 'audit' ? ' selected' : '') + '>查账征收</option>' +
            '<option value="deemed"' + (p.mode === 'deemed' ? ' selected' : '') + '>核定征收</option></select></label>' +
          '<button class="btn ghost sm" id="bsTaxSave">按这个口径重算</button>' +
          '</div>';
      })() +
      '<div class="bs-note">' +
      '<b>' + (ab.year || '') + ' 年无票成本累计 ' + moneyFmt(ab.costNoBill || 0) + '</b>' +
      '（' + (ab.nNo || 0) + ' 笔）。按所得税法，没有合法凭证的成本不能税前扣除 —— ' +
      '汇算清缴要调增 ' + moneyFmt(ab.costNoBill || 0) + '，按 ' + pct((ab.citRate || 0.05) * 100) +
      ' 估算影响所得税 <b>' + moneyFmt(ab.citImpact || 0) + '</b>。' +
      '<br>这不是让你补票，是让你提前知道这笔钱要留出来。' +
      '</div>' +
      '</div>';
    var mask = modal({
      eyebrow: '真实经营',
      title: '这个月到底赚了多少',
      sub: '按实际发生的业务算，不按发票算。无票的收支一样进利润，税上缺口单独列出来。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="bsExport">导出这张表</button>'
    });
    mask.querySelector('#bsTaxSave').addEventListener('click', function () {
      var tp = mask.querySelector('#bsTaxpayer').value;
      var levy = +mask.querySelector('#bsLevy').value;
      var cm = mask.querySelector('#bsCitMode').value;
      FB.setSettings({ taxpayer: tp, vatLevy: levy, citMode: cm });
      toast('已按 ' + (tp === 'general' ? '一般纳税人' : '小规模') + ' / ' + (cm === 'deemed' ? '核定' : '查账') + ' 重算');
      mask.remove();
      openBossSheet();
    });
    mask.querySelector('#bsExport').addEventListener('click', function () {
      try {
        var rows = [['项目', '金额'], ['本月真实净利', b.profit], ['本月现金净流', b.cashNet],
          ['现有现金', b.cashBal], ['应收未收', b.recv], ['应付未付', b.pay],
          ['收入-有票', nb.revBill || 0], ['收入-无票', nb.revNoBill || 0],
          ['成本-有票', nb.costBill || 0], ['成本-无票', nb.costNoBill || 0],
          ['增值税', b.tax.vat], ['附加税费', b.tax.surcharge], ['企业所得税', b.tax.cit],
          ['本年无票成本累计', ab.costNoBill || 0], ['汇算调增所得税影响', ab.citImpact || 0]];
        var csv = rows.map(function (r) { return r.join(','); }).join('\r\n');
        download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), '真实经营_' + ST.month + '.csv');
        toast('已导出');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* ---------------- v80：智能认款 —— 先猜，再让人点头 ---------------- */
  /* 从银行流水/微信账单粘一批「钱」进来，系统按四档打分猜该冲哪几张单：
     同户一分不差 / 两三张合计正好 / 差额像抹零 / 金额对得上别家的单。
     分数低的行不自动采纳，人勾了才入账 —— 猜错比不猜更糟。 */
  function openSmartMatch() {
    var body = '<div class="fb-wrap">' +
      '<div class="fb-tools">' +
      '<button class="btn ghost sm" id="smDemo">填入示例</button>' +
      '<label class="btn ghost sm" for="smFile">选择文件…</label>' +
      '<input id="smFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
      '</div>' +
      '<p class="bc-tip">粘贴银行流水 / 微信账单的「收付、日期、金额、对方」。不用管对应哪张单 —— 先算一份建议，你看着改。</p>' +
      '<textarea id="smText" class="fb-text" spellcheck="false" placeholder="第一行是表头：\n方向\t日期\t金额\t往来单位\n收\t2026-08-15\t12000\t华东商贸\n付\t2026-08-16\t8000\t宏远五金\n收\t2026-08-18\t9258\t恒信实业"></textarea>' +
      '<div class="fb-opts">' +
      '<label class="chk"><input type="checkbox" id="smHigh" checked> 只采纳 85 分以上（一分不差 / 合计正好 / 像抹零）</label>' +
      '<label class="chk"><input type="checkbox" id="smFund" checked> 同时记资金流水</label>' +
      '<label class="chk"><input type="checkbox" id="smAccount"> 默认账户</label>' +
      '<select class="inp sm-acc" id="smAccName"></select>' +
      '</div>' +
      '<div id="smPreview" class="fb-preview"><div class="fb-empty">还没有数据。粘贴流水，或点「填入示例」看格式。</div></div>' +
      '</div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '智能认款',
      sub: '把一批钱丢进来，系统按同户优先、金额吻合度打分，猜该冲哪几张单。猜得准的自动勾上，拿不准的留给人看。',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="smRun">按建议入账</button>'
    });
    var accNames = (FB.accountNames ? FB.accountNames() : []) || ['基本户'];
    var accSel = mask.querySelector('#smAccName');
    accSel.innerHTML = accNames.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('');

    function parse() {
      var txt = mask.querySelector('#smText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var head = String(lines[0]).split(sep).map(function (h) { return h.trim(); });
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      var pick = function (cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        for (var q = 0; q < names.length; q++) {
          for (var h in idx) if (String(h).indexOf(names[q]) === 0) return cells[idx[h]];
        }
        return '';
      };
      var out = [];
      for (var i = 1; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        var dTxt = pick(cells, ['方向', '收/付', '收支', '类型', 'dir']);
        var dir = /^收|收入|进|流入|回款/.test(dTxt) ? 'in' : (/^付|支|支出|出|流出/.test(dTxt) ? 'out' : 'in');
        out.push({
          dir: dir, date: pick(cells, ['日期', '交易日期', 'date']),
          amount: pick(cells, ['金额', '发生额', 'amount']),
          party: pick(cells, ['往来单位', '对方', '对方户名', '客户', '供应商', 'party']),
          note: pick(cells, ['摘要', '备注', '用途', 'note'])
        });
      }
      return out;
    }

    var lastMatched = [];
    function preview() {
      var rows = parse();
      var box = mask.querySelector('#smPreview');
      if (!rows.length) { box.innerHTML = '<div class="fb-empty">还没有数据。</div>'; lastMatched = []; return; }
      lastMatched = FB.smartMatch(rows, ST.month) || [];
      var high = mask.querySelector('#smHigh').checked;
      var head = '<tr><th><input type="checkbox" id="smAll"></th><th>#</th><th>方向</th><th>日期</th><th>往来单位</th><th class="ta-r">金额</th>' +
        '<th>置信</th><th>建议冲</th><th class="ta-r">冲后余</th><th>依据</th></tr>';
      var bodyRows = lastMatched.slice(0, 40).map(function (m, i) {
        var take = m.conf > 0 && (!high || m.conf >= 85);
        var cls = m.conf >= 85 ? 'ok' : (m.conf > 0 ? 'warn' : 'bad');
        return '<tr class="sm-row ' + cls + '" data-i="' + i + '">' +
          '<td><input type="checkbox" class="sm-ck"' + (take ? ' checked' : '') + (m.conf > 0 ? '' : ' disabled') + '></td>' +
          '<td>' + m.line + '</td><td>' + (m.dir === 'in' ? '收' : '付') + '</td>' +
          '<td>' + esc(FB.normDate(m.date) || m.date || '—') + '</td>' +
          '<td>' + esc(m.party || '—') + '</td>' +
          '<td class="ta-r">' + moneyFmt(m.amount) + '</td>' +
          '<td>' + (m.conf ? m.conf : '—') + '</td>' +
          '<td>' + (m.conf ? m.ids.length + ' 张 ' + moneyFmt(m.amt) : '找不到') + '</td>' +
          '<td class="ta-r">' + (m.conf ? moneyFmt(m.after) : '—') + '</td>' +
          '<td>' + esc(m.why) + '</td></tr>';
      }).join('');
      var picked = lastMatched.filter(function (m, i) { return m.conf > 0 && (!high || m.conf >= 85); }).length;
      box.innerHTML = '<div class="fb-count">读到 <b>' + rows.length + '</b> 行；能自动认上的 <b>' + picked + '</b> 行' +
        (lastMatched.length > 40 ? '（只显示前 40 行）' : '') + '。绿=可直接采纳，黄=要你看一眼，红=找不到对应单据</div>' +
        '<table><thead>' + head + '</thead><tbody>' + bodyRows + '</tbody></table>';
      var all = mask.querySelector('#smAll');
      if (all) all.addEventListener('change', function () {
        mask.querySelectorAll('.sm-ck').forEach(function (ck) { if (!ck.disabled) ck.checked = all.checked; });
      });
    }
    mask.querySelector('#smText').addEventListener('input', preview);
    mask.querySelector('#smHigh').addEventListener('change', preview);
    mask.querySelector('#smDemo').addEventListener('click', function () {
      mask.querySelector('#smText').value = [
        ['方向', '日期', '金额', '往来单位'].join('\t'),
        ['收', ST.month + '-05', '12000', '华东商贸'].join('\t'),
        ['收', ST.month + '-08', '9258', '恒信实业'].join('\t'),
        ['付', ST.month + '-10', '8000', '宏远五金'].join('\t')
      ].join('\n');
      preview();
    });
    mask.querySelector('#smRun').addEventListener('click', function () {
      var cks = Array.prototype.slice.call(mask.querySelectorAll('.sm-ck'));
      var rows = [];
      cks.forEach(function (ck) {
        if (!ck.checked) return;
        var tr = ck.closest('tr');
        var m = lastMatched[+tr.getAttribute('data-i')];
        if (!m || !m.conf) return;
        rows.push({
          dir: m.dir, date: FB.normDate(m.date) || (ST.month + '-01'), amount: m.amount,
          party: m.party, targets: m.ids, account: accSel.value,
          rate: '', note: '智能认款（' + m.conf + ' 分）'
        });
      });
      if (!rows.length) { toast('没有勾选任何一行', 'warn'); return; }
      var res = FB.flowBatch(rows, { fund: mask.querySelector('#smFund').checked, dedupe: true, tail: false });
      var msg = '入账 ' + (res.ok || 0) + ' 笔，冲销 ' + (res.settledN || 0) + ' 张单共 ' + moneyFmt(res.settledAmt || 0);
      if (res.leftoverTotal) msg += '；余款 ' + moneyFmt(res.leftoverTotal) + ' 留作预收预付';
      toast(msg, res.ok ? 'ok' : 'warn');
      closeModal(mask); render();
    });
    preview();
  }

  /* ---------------- 应收应付互抵：A 欠我、我也欠 A，同时对冲 ---------------- */
  /* v90：代收代付明细（12.10.md ③）
     A 付的是 B 的货款 —— 这种跨户冲销在单据上只留一个「代收/代付」标签，
     金额到底怎么来的，得有一张按结算方摊开的明细表，出问题才能对得上。 */
  function openAgentBook(month) {
    var m = month || ST.month;
    var state = { sp: '', bp: '' };
    function tbl() {
      var d = FB.agentDetails(m, { settleParty: state.sp, bizParty: state.bp });
      var h = '<div class="ab-sum">' +
        '<div><span>代收（别人替我们收）</span><b>' + moneyFmt(d.rows.filter(function (x) { return x.dir === 'in'; }).reduce(function (a, x) { return a + x.amount; }, 0)) + '</b></div>' +
        '<div><span>代付（别人替我们付）</span><b>' + moneyFmt(d.rows.filter(function (x) { return x.dir === 'out'; }).reduce(function (a, x) { return a + x.amount; }, 0)) + '</b></div>' +
        '<div><span>笔数</span><b>' + d.count + '</b></div>' +
        '</div>';
      if (!d.rows.length) {
        return h + '<div class="ab-empty">这个月没有跨户冲销（代收代付）。<br>常见场景：客户 A 付的其实是客户 B 的货款，付款时在「逐笔收付」里勾了 B 的单（跨户）。</div>';
      }
      h += '<table class="ab-tbl"><thead><tr><th>日期</th><th>类型</th><th>业务方（单子上的）</th><th>结算方（实际收付的）</th><th class="num">金额</th><th>单子摘要</th></tr></thead><tbody>';
      d.rows.forEach(function (x) {
        h += '<tr><td>' + esc(x.date || x.month) + '</td><td>' + x.kind + '</td><td>' + esc(x.bizParty || '—') + '</td>' +
          '<td class="ab-sp">' + esc(x.settleParty || '—') + '</td><td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td class="dim">' + esc(x.docTitle || '') + '</td></tr>';
      });
      h += '</tbody></table>';
      if (d.settleParties.length) {
        h += '<div class="ab-by">按结算方：' + d.settleParties.slice(0, 12).map(function (p) {
          return '<button class="ab-chip" data-sp="' + esc(p.party) + '">' + esc(p.party || '—') + ' ' + moneyFmt(p.amount) + '</button>';
        }).join(' ') + '</div>';
      }
      return h;
    }
    modal({
      eyebrow: 'CROSS-PARTY', title: '代收代付明细 · ' + m, size: 'wide',
      sub: '跨户冲销：单子记在 B 名下，钱却是 A 收/付的。这里按结算方摊开，出问题能直接对上人。',
      body: '<div class="ab-filter"><label>结算方 <input id="abSp" class="inp" placeholder="模糊匹配，如 张"></label>' +
        '<label>业务方 <input id="abBp" class="inp" placeholder="单子上的往来单位"></label>' +
        '<button class="btn ghost" id="abReset">清空筛选</button></div>' +
        '<div id="abTbl">' + tbl() + '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function refresh() {
      var box = document.getElementById('abTbl');
      if (box) box.innerHTML = tbl();
      bindChips();
    }
    function bindChips() {
      document.querySelectorAll('#abTbl .ab-chip').forEach(function (b) {
        b.addEventListener('click', function () {
          state.sp = b.dataset.sp || '';
          var sp = document.getElementById('abSp'); if (sp) sp.value = state.sp;
          refresh();
        });
      });
    }
    var sp = document.getElementById('abSp'), bp = document.getElementById('abBp');
    if (sp) sp.addEventListener('input', function () { state.sp = sp.value; refresh(); });
    if (bp) bp.addEventListener('input', function () { state.bp = bp.value; refresh(); });
    var rs = document.getElementById('abReset');
    if (rs) rs.addEventListener('click', function () {
      state.sp = ''; state.bp = '';
      if (sp) sp.value = ''; if (bp) bp.value = '';
      refresh();
    });
    bindChips();
  }

  function openContra() {
    var cands = (FB.contraCandidates ? FB.contraCandidates(ST.month) : []) || [];
    if (!cands.length) {
      toast('当前没有两边都还挂着的往来户，没得抵', 'warn');
      return;
    }
    var body = '<div class="fb-preview"><table><thead><tr><th></th><th>往来单位</th><th class="ta-r">应收未收</th><th class="ta-r">应付未付</th><th class="ta-r">可抵</th><th class="ta-r">抵后差额</th></tr></thead><tbody>' +
      cands.map(function (c, i) {
        return '<tr><td><input type="checkbox" class="pickone" value="' + esc(c.party) + '" data-cap="' + c.cap + '"></td><td>' + esc(c.party) +
          '</td><td class="ta-r">' + moneyFmt(c.rc) + '</td><td class="ta-r">' + moneyFmt(c.py) +
          '</td><td class="ta-r">' + moneyFmt(c.cap) + '</td><td class="ta-r">' + moneyFmt(c.gap) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="modal-text">勾选的户会按「两边较小的那个数」同时对冲。钱一分不动，只是两边的账一起减 —— 只做一边就会出现「我付了钱、应收还挂着」的假象。</p>';
    var mk = modal({
      eyebrow: '互抵', title: '应收应付对冲 · ' + ST.month, size: 'wide',
      sub: 'A 欠我 10 万、我也欠 A 8 万：两边同时对冲 8 万，剩我应收 2 万。',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="ctrRun">开始互抵</button>'
    });
    mk.querySelector('#ctrRun').addEventListener('click', function () {
      var picked = [];
      mk.querySelectorAll('.pickone').forEach(function (c) { if (c.checked) picked.push(c.value); });
      if (!picked.length) { toast('没有勾选', 'warn'); return; }
      var total = 0, failed = [];
      picked.forEach(function (p) {
        var r = FB.contraSettle(p, Infinity, ST.month);
        if (r.ok) total = Math.round((total + r.amount) * 100) / 100; else failed.push(p + '：' + r.why);
      });
      var msg = '互抵 ' + picked.length + ' 户，共冲 ' + moneyFmt(total);
      toast(msg + (failed.length ? '；' + failed.length + ' 户没抵成' : ''), failed.length ? 'warn' : 'ok');
      closeModal(mk); render();
    });
  }

  /* ---------------- 批量回款：一张回款清单挂多个客户 ---------------- */
  function openBatchCollect() {
    var list = FB.openCustomers('receivable');
    if (!list.length) { toast('当前没有可回款的应收余额', 'warn'); return; }
    var body = '<p class="bc-tip">按客户填本次回款金额，留空或填 0 表示这次不回。保存后每个有金额的客户各生成一条催收记录，并按「同客户优先、日期最早优先」自动冲销应收。</p>' +
      '<div class="bc-list">' + list.map(function (c, i) {
        return '<div class="bc-row" data-party="' + esc(c.party) + '">' +
          '<div class="bc-name"><b>' + esc(c.party) + '</b><span class="bc-sub">' + c.count + ' 笔应收 · 未收 <b>' + moneyFmt(c.open) + '</b></span></div>' +
          '<input type="text" class="bc-amt" inputmode="decimal" placeholder="本次回款，可写 12.5万" aria-label="' + esc(c.party) + ' 本次回款">' +
          '<button class="btn ghost sm" data-fill="' + i + '">全额</button>' +
          '</div>';
      }).join('') + '</div>' +
      '<div class="bc-foot">本次合计 <b id="bcTotal">¥0</b><span class="bc-sub" id="bcCount">尚未填写</span></div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '批量回款 · ' + U.mLabel(ST.month),
      sub: '一次记多个客户的回款，逐条自动冲销应收',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="bcSave">生成回款记录</button>'
    });
    var totalEl = mask.querySelector('#bcTotal'), cntEl = mask.querySelector('#bcCount');
    var refresh = function () {
      var sum = 0, n = 0;
      mask.querySelectorAll('.bc-amt').forEach(function (el) { var v = numInput(el.value); if (v > 0) { sum += v; n++; } });
      totalEl.textContent = moneyFmt(sum);
      cntEl.textContent = n ? n + ' 个客户待生成' : '尚未填写';
    };
    mask.addEventListener('input', refresh);
    mask.querySelectorAll('[data-fill]').forEach(function (b) {
      b.addEventListener('click', function () {
        var row = b.closest('.bc-row');
        var c = list[+b.getAttribute('data-fill')];
        row.querySelector('.bc-amt').value = String(c.open);
        refresh();
      });
    });
    mask.querySelector('#bcSave').addEventListener('click', function () {
      var made = 0, settledN = 0, settledAmt = 0;
      mask.querySelectorAll('.bc-row').forEach(function (row) {
        var amt = numInput(row.querySelector('.bc-amt').value);
        if (!(amt > 0)) return;
        var party = row.getAttribute('data-party');
        var rec = FB.addRecord('collect', {
          date: ST.month + '-01', title: party + ' 批量回款', party: party,
          dim: (FB.dims('collect')[0] || ''), amount: amt, recovered: amt, status: '已完成'
        }, { batch: true });
        made++;
        if (rec && rec.applied) { settledN += rec.applied.length; settledAmt += rec.settled || 0; }
      });
      if (!made) { toast('没有填写任何金额', 'warn'); return; }
      /* v79 性能：以前几百个客户逐条 addRecord，每条都全表重算一次回款合计，
         O(N²) —— 500 户实测 2.9 秒。批量标记后收尾统一重建一次。 */
      FB.afterBatch({ noSave: true });
      closeModal(mask);
      ST.page = 1;
      render();
      toast('已生成 ' + made + ' 条回款记录', 'ok');
      if (settledN) toast('自动冲销应收 ' + settledN + ' 笔，共 ' + moneyFmt(settledAmt), 'ok');
    });
  }

  /* v91：跨户对冲（客商相抵）——C 欠我 3,000、我欠 Z 2,000，两家说好抵掉，钱一动不动。
     以前只有「应收应付互抵」，要求同一个往来单位既是客户又是供应商；
     真实业务里经常是**两家不相干的户**之间抵（老板谈好了一起结），所以单独开一个面板。 */
  function openNetting() {
    var m = ST.month;
    var state = { rid: '', pid: '', same: true, amt: '' };
    var body =
      '<p class="bc-tip">选一张<b>没收完的应收</b>和一张<b>没付完的应付</b>，填抵扣金额（默认取两边未结里小的那个）。' +
      '对冲<b>不动任何现金</b>：不写流水、不改账户余额，只把两张单的未结额各减一笔。' +
      '撤销时两边一起回退。</p>' +
      '<div class="nt-pick">' +
        '<label class="nt-lb">应收单<select id="ntRc"></select></label>' +
        '<label class="nt-lb">应付单<select id="ntPy"></select></label>' +
      '</div>' +
      '<label class="nt-chk"><input type="checkbox" id="ntSame" checked> 只看同一家（应收的客户 = 应付的供应商）</label>' +
      '<div class="nt-pick">' +
        '<label class="nt-lb">抵扣金额<input type="text" id="ntAmt" inputmode="decimal" placeholder="可写 3,000"></label>' +
        '<label class="nt-lb">日期<input type="date" id="ntDate"></label>' +
      '</div>' +
      '<label class="nt-lb nt-wide">备注（记进台账，方便以后解释）<input type="text" id="ntNote" placeholder="如：与 Z 供应商谈好，C 的尾款直接抵掉"></label>' +
      '<div class="nt-pv" id="ntPv">选好两张单，这里会显示「最多能抵多少、抵完各剩多少」。</div>' +
      '<div class="nt-log"><h4>本月对冲台账</h4><div id="ntLog"></div></div>';
    var mask = modal({
      eyebrow: '抵账（钱不动）',
      title: '跨户对冲 · ' + U.mLabel(m),
      sub: '两张单互相抵掉，不发生实际收付',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="ntGo">确认对冲</button>'
    });

    var selRc = mask.querySelector('#ntRc'), selPy = mask.querySelector('#ntPy');
    var chkSame = mask.querySelector('#ntSame'), inpAmt = mask.querySelector('#ntAmt');
    var inpDate = mask.querySelector('#ntDate'), inpNote = mask.querySelector('#ntNote');
    var pv = mask.querySelector('#ntPv');

    function opt(g, label) {
      return '<option value="' + esc(g.id) + '">' + esc(label) + '</option>';
    }
    function fillRc() {
      var pool = FB.nettingPool('receivable', m);
      selRc.innerHTML = '<option value="">— 选一张应收 —</option>' + pool.map(function (r) {
        return opt(r, r.party + ' · ' + r.date + ' · ' + r.title + ' · 未收 ¥' + moneyFmt(r.open));
      }).join('');
      if (state.rid) selRc.value = state.rid;
    }
    function fillPy() {
      var pool = FB.nettingPool('payable', m);
      /* 「只看同一家」：选了应收就按那张单的客户筛；还没选，就只留「应收侧也有同名往来」的应付
         —— 不然默认下拉里全是永远抵不上的户，勾了这个开关等于没勾。 */
      if (chkSame.checked) {
        var rp = FB.nettingPool('receivable', m);
        var who = '';
        if (selRc.value) {
          var hit = rp.filter(function (x) { return String(x.id) === String(selRc.value); })[0];
          who = hit ? hit.party : '';
        }
        if (who) pool = pool.filter(function (p) { return norm(who) === norm(p.party); });
        else {
          var names = {};
          rp.forEach(function (x) { names[norm(x.party)] = 1; });
          pool = pool.filter(function (p) { return names[norm(p.party)]; });
        }
      }
      selPy.innerHTML = '<option value="">— 选一张应付 —</option>' + pool.map(function (r) {
        return opt(r, r.party + ' · ' + r.date + ' · ' + r.title + ' · 未付 ¥' + moneyFmt(r.open));
      }).join('');
      if (state.pid) selPy.value = state.pid;
    }
    function norm(x) { return String(x || '').replace(/[\s（）()·．.、,，]/g, '').toLowerCase(); }

    function draw() {
      var rid = selRc.value, pid = selPy.value;
      if (!rid || !pid) {
        pv.className = 'nt-pv';
        pv.innerHTML = rid ? '再选一张应付单。' : '先选一张应收单。';
        return;
      }
      var p = FB.nettingPreview(rid, pid);
      if (!p.ok) { pv.className = 'nt-pv bad'; pv.textContent = p.why || '这两张单不能对冲'; return; }
      if (!inpAmt.value) inpAmt.value = String(p.maxAmt);
      var amt = (function (v) { var n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return isFinite(n) ? n : 0; })(inpAmt.value);
      if (!(amt > 0.005)) amt = p.maxAmt;
      var ra = Math.round((p.recv.open - amt) * 100) / 100, pa = Math.round((p.pay.open - amt) * 100) / 100;
      pv.className = 'nt-pv' + (amt > p.maxAmt + 0.005 ? ' bad' : (p.sameParty ? '' : ' warn'));
      pv.innerHTML = '<div class="nt-pv-row"><b>最多能抵 ' + moneyFmt(p.maxAmt) + '</b>' +
        '<span>应收「' + esc(p.recv.party) + '」未收 ' + moneyFmt(p.recv.open) + ' → <b>' + moneyFmt(Math.max(0, ra)) + '</b></span>' +
        '<span>应付「' + esc(p.pay.party) + '」未付 ' + moneyFmt(p.pay.open) + ' → <b>' + moneyFmt(Math.max(0, pa)) + '</b></span></div>' +
        (amt > p.maxAmt + 0.005 ? '<div class="nt-hint">填的金额超过了上限，最多只能抵 ' + moneyFmt(p.maxAmt) + '。</div>' : '') +
        (p.warn ? '<div class="nt-hint">' + esc(p.warn) + '</div>' : '');
    }
    function drawLog() {
      var rows = FB.nettingLog(m), hint = '';
      /* 月份选在三月、却把抵扣日期填在今天，这笔就落到"今天"那个月了。
         本月查空时回退到最近 20 笔，并说明一句 —— 比只显示"本月没有"让人一头雾水好。 */
      if (!rows.length) {
        rows = FB.nettingLog('').slice(0, 20);
        if (rows.length) hint = '<div class="nt-hint">本月还没有对冲。下面是最近的记录（抵扣日期决定了它算哪个月）。</div>';
      }
      var box = mask.querySelector('#ntLog');
      if (!rows.length) { box.innerHTML = '<div class="ab-empty">还没有任何对冲记录。</div>'; return; }
      box.innerHTML = hint + '<table class="ab-tbl nt-tbl"><thead><tr><th>日期</th><th>应收方</th><th>应付方</th><th class="num">金额</th><th>备注</th><th></th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr class="' + (r.voided ? 'voided' : '') + '"><td>' + esc(r.date) + '</td><td>' + esc(r.partyR) + '</td><td>' + esc(r.partyP) + '</td>' +
            '<td class="num">' + moneyFmt(r.amount) + '</td><td>' + esc(r.note || '—') + '</td>' +
            '<td class="num">' + (r.voided ? '<span class="ab-chip">已撤销</span>' : '<button class="btn ghost sm" data-undo-nt="' + esc(r.id) + '">撤销这笔</button>') + '</td></tr>';
        }).join('') + '</tbody></table>';
      box.querySelectorAll('[data-undo-nt]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-undo-nt');
          var r = FB.unNetting(id);
          if (!r.ok) { toast(r.why || '撤销失败', 'warn'); return; }
          toast('已撤销这笔对冲 ¥' + moneyFmt(r.amount), 'ok');
          drawLog();
          draw();
          paintListRow('receivable'); paintListRow('payable');
        });
      });
    }
    function paintListRow() { try { go(ST.mod); } catch (e) { } }

    selRc.addEventListener('change', function () { state.rid = selRc.value; state.pid = ''; inpAmt.value = ''; fillPy(); draw(); });
    selPy.addEventListener('change', function () { state.pid = selPy.value; inpAmt.value = ''; draw(); });
    chkSame.addEventListener('change', function () { fillPy(); draw(); });
    inpAmt.addEventListener('input', draw);

    inpDate.value = (function () {
      var d = new Date();
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    })();

    mask.querySelector('#ntGo').addEventListener('click', function () {
      var r = FB.netting(selRc.value, selPy.value, inpAmt.value, inpDate.value, inpNote.value);
      if (!r.ok) { toast(r.why || '对冲失败', 'warn'); return; }
      toast('对冲 ¥' + moneyFmt(r.amount) + '：应收剩 ' + moneyFmt(r.recvAfter) + '、应付剩 ' + moneyFmt(r.payAfter), 'ok');
      state.rid = ''; state.pid = ''; inpAmt.value = ''; inpNote.value = '';
      fillRc(); fillPy(); draw(); drawLog();
      paintListRow();
    });

    fillRc(); fillPy(); draw(); drawLog();
  }

  /* 批量付款（v24）：应付侧的「批量回款」，一次填多个供应商的付款金额 */
  function openBatchPay() {
    var list = FB.openCustomers('payable');
    if (!list.length) { toast('当前没有可付款的应付余额', 'warn'); return; }
    var body = '<p class="bc-tip">按供应商填本次付款金额，留空或填 0 表示这次不付。保存后每个有金额的供应商各冲销一笔应付（同供应商优先、日期最早优先），并同时记一笔资金流出。</p>' +
      '<div class="bc-list">' + list.map(function (c, i) {
        return '<div class="bc-row" data-party="' + esc(c.party) + '">' +
          '<div class="bc-name"><b>' + esc(c.party) + '</b><span class="bc-sub">' + c.count + ' 笔应付 · 未付 <b>' + moneyFmt(c.open) + '</b></span></div>' +
          '<input type="text" class="bc-amt" inputmode="decimal" placeholder="本次付款，可写 12.5万" aria-label="' + esc(c.party) + ' 本次付款">' +
          '<button class="btn ghost sm" data-fill="' + i + '">全额</button>' +
          '</div>';
      }).join('') + '</div>' +
      '<div class="bc-foot">本次合计 <b id="bcTotal">¥0</b><span class="bc-sub" id="bcCount">尚未填写</span></div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '批量付款 · ' + U.mLabel(ST.month),
      sub: '一次记多个供应商的付款，逐条自动冲销应付',
      size: 'wide',
      body: body,
      footer: '<label class="bc-chk"><input type="checkbox" id="bcFund" checked> 同时登记资金流出</label>' +
        '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="bcSave">生成付款</button>'
    });
    var totalEl = mask.querySelector('#bcTotal'), cntEl = mask.querySelector('#bcCount');
    var refresh = function () {
      var sum = 0, n = 0;
      mask.querySelectorAll('.bc-amt').forEach(function (el) { var v = numInput(el.value); if (v > 0) { sum += v; n++; } });
      totalEl.textContent = moneyFmt(sum);
      cntEl.textContent = n ? n + ' 个供应商待生成' : '尚未填写';
    };
    mask.addEventListener('input', refresh);
    mask.querySelectorAll('[data-fill]').forEach(function (b) {
      b.addEventListener('click', function () {
        var row = b.closest('.bc-row');
        var c = list[+b.getAttribute('data-fill')];
        row.querySelector('.bc-amt').value = String(c.open);
        refresh();
      });
    });
    mask.querySelector('#bcSave').addEventListener('click', function () {
      var items = [];
      mask.querySelectorAll('.bc-row').forEach(function (row) {
        var amt = numInput(row.querySelector('.bc-amt').value);
        if (amt > 0) items.push({ party: row.getAttribute('data-party'), amount: amt });
      });
      if (!items.length) { toast('没有填写任何金额', 'warn'); return; }
      var fund = !!mask.querySelector('#bcFund').checked;
      var res = FB.doPayMany(items, ST.month, { fund: fund });
      closeModal(mask);
      ST.page = 1;
      render();
      if (!res.suppliers) { toast('没有可冲销的应付，本次未记账', 'warn'); return; }
      toast('已付款 ' + moneyFmt(res.total) + '，冲销 ' + res.applied.length + ' 笔应付（' + res.suppliers + ' 个供应商）', 'ok');
      if (res.funds) toast('已同时记 ' + res.funds + ' 笔资金流出', 'ok');
      if (res.missed.length) toast(res.missed.length + ' 个供应商没有可冲销的应付，已跳过', 'warn');
    });
  }

  /* ---------------- 付款冲销：付款 → 应付 ---------------- */
  function openPay() {
    var list = FB.openCustomers('payable');
    var totalOpen = list.reduce(function (a, c) { return a + c.open; }, 0);
    if (!list.length) { toast('当前没有可付款的应付余额', 'warn'); return; }
    var body = '<div class="form-grid">' +
      '<div class="field span2"><label for="payAmt">本次付款金额<em>*</em></label><input id="payAmt" type="text" inputmode="decimal" placeholder="例如 465800 或 46.58万"></div>' +
      '<div class="field span2"><label for="payParty">优先冲减的供应商（可留空＝按到期先后冲全部）</label>' +
      '<select id="payParty"><option value="">— 全部供应商，按日期最早优先 —</option>' +
      list.map(function (c) { return '<option value="' + esc(c.party) + '">' + esc(c.party) + '（未付 ' + moneyFmt(c.open) + '）</option>'; }).join('') +
      '</select></div>' +
      '<div class="field span2"><div class="settle-hint" id="payHint"></div></div></div>';
    var mask = modal({
      eyebrow: '应付付款',
      title: '付款冲销 · ' + U.mLabel(ST.month),
      sub: '当前应付未付合计 ' + moneyFmt(totalOpen) + '，付款后自动冲减对应应付',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="payOk">确认付款</button>'
    });
    var hint = mask.querySelector('#payHint');
    var refresh = function () {
      var amt = numInput(mask.querySelector('#payAmt').value);
      var party = mask.querySelector('#payParty').value;
      if (!(amt > 0)) { hint.innerHTML = '填写付款金额后，会显示将冲减哪几笔应付'; return; }
      var pv = FB.payPreview(amt, party, ST.month);
      hint.innerHTML = pv.applied.length
        ? '将冲销 <b>' + pv.applied.length + '</b> 笔应付，合计 <b>' + moneyFmt(pv.total) + '</b>' +
          (pv.leftover > 0.005 ? '；余 <b>' + moneyFmt(pv.leftover) + '</b> 没有对应应付可冲，会作为预付款挂账' : '')
        : '没有找到可冲销的应付余额';
    };
    mask.querySelector('#payAmt').addEventListener('input', refresh);
    mask.querySelector('#payParty').addEventListener('change', refresh);
    mask.querySelector('#payOk').addEventListener('click', function () {
      var amt = numInput(mask.querySelector('#payAmt').value);
      if (!(amt > 0)) { toast('请填写付款金额', 'err'); return; }
      var party = mask.querySelector('#payParty').value;
      var res = FB.doPay(amt, party, ST.month);
      closeModal(mask);
      render();
      if (!res.applied.length) { toast('没有可冲销的应付，本次未记账', 'warn'); return; }
      toast('已付款 ' + moneyFmt(res.total) + '，冲销 ' + res.applied.length + ' 笔应付', 'ok');
      if (res.leftover > 0.005) toast('其中 ' + moneyFmt(res.leftover) + ' 无对应应付，已挂预付款', 'warn');
    });
  }

  /* ---------- v33：预算超支清单 ----------
     以前预算页有「超支清单」按钮，但 openBudgetAlert 这个函数根本不存在 —— 点了必然报错。
     这里补上：列出当月每个预算科目的预算 / 实际 / 执行率 / 取数方式，
     超 100% 的标红置顶，并说清「自动取数」与「手填」的区别。 */
  function openBudgetAlert() {
    var r = FB.budgetAlert(ST.month);
    var fmtRate = function (v) { return (Math.round(v * 1000) / 10).toFixed(1) + '%'; };
    var rows = r.list.map(function (x) {
      var cls = x.over ? 'over' : '';
      var tag = x.actualSource === 'auto'
        ? '<span class="ba-tag auto" title="这个数是从账里取的（营业收入 / 管理费用 / 研发费用 / 新增固定资产 / 成本归集额）">自动取数</span>'
        : '<span class="ba-tag manual" title="这个数是你手填的。想把「取数方式」改成自动，编辑这条预算记录选 auto">手填</span>';
      return '<tr class="' + cls + '">' +
        '<td>' + esc(x.title || x.dim || '—') + '</td>' +
        '<td class="num">' + moneyFmt(x.budget) + '</td>' +
        '<td class="num">' + moneyFmt(x.actual) + '</td>' +
        '<td class="num ' + (x.over ? 'neg' : '') + '">' + fmtRate(x.rate) + '</td>' +
        '<td>' + tag + '</td></tr>';
    }).join('');
    var head = '<div class="ba-sum">' +
      '<div class="ba-cell"><div class="ba-k">本月预算合计</div><div class="ba-v">' + moneyFmt(r.totalBudget) + '</div></div>' +
      '<div class="ba-cell"><div class="ba-k">实际发生合计</div><div class="ba-v">' + moneyFmt(r.totalActual) + '</div></div>' +
      '<div class="ba-cell"><div class="ba-k">整体执行率</div><div class="ba-v">' + (r.totalBudget ? fmtRate(r.rate) : '—') + '</div></div>' +
      '<div class="ba-cell"><div class="ba-k">超预算科目</div><div class="ba-v ' + (r.overCount ? 'neg' : '') + '">' + r.overCount + ' / ' + r.count + '</div></div>' +
      '</div>';
    var note = '<p class="modal-text ba-note">这里有 <b>' + r.autoCount + '</b> 项是<b>自动取数</b>（直接读账里的营业收入 / 管理费用 / 研发费用 / 新增固定资产原值 / 成本归集额，不再是手填的固定数字），另外 <b>' + r.manualCount + '</b> 项还是<b>手填</b>。' +
      '要改取数方式：在预算表格里编辑那条记录，「取数方式」选 <code>auto</code>。' +
      (r.overCount ? ' <b class="neg">已超预算 ' + r.overCount + ' 项，注意控制。</b>' : '') + '</p>';
    var body = head + (r.list.length
      ? '<div class="ba-scroll"><table class="data compact"><thead><tr><th>预算科目</th><th class="num">预算</th><th class="num">实际发生</th><th class="num">执行率</th><th>取数方式</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p class="empty-cell">本月还没有预算科目。</p>') + note;
    modal({ eyebrow: '预算执行', title: '超支清单 · ' + U.mLabel(ST.month), sub: '预算科目按执行率排序，超过 100% 标红', body: body, footer: '<button class="btn ghost" data-close>关闭</button>', size: 'wide' });
  }

  /* ---------- v31：物料标准表 ----------
     目标：标准单价 / 标准用量不用一条条成本记录去填。
     维护一张「物料 → 标准单价 / 标准用量 / 单位」，录成本时按事项里出现的物料名自动带出。 */
  function openMaterials() {
    var cov = FB.materialStdCoverage(ST.month);
    var body = '<p class="modal-text">维护「物料 → 标准单价 / 标准用量 / 单位」。以后录成本记录时，<b>只要事项名称里出现物料名</b>（长名优先匹配），这两个值会自动带进表单，差异表的价格差异 / 用量差异就自动算出来了。' +
      '手动填过的不覆盖。</p>' +
      '<div class="mat-hint" id="matHint">本月成本记录 <b>' + cov.total + '</b> 条，其中 <b>' + cov.fromMaterial + '</b> 条的标准值来自物料表' +
      (cov.total && cov.fromMaterial < cov.total ? '，' + (cov.total - cov.fromMaterial) + ' 条还没有标准值' : '') + '。</div>' +
      '<div class="mat-add">' +
      '<input class="inp sm" id="matName" placeholder="物料名称，如 镀锌钢板" maxlength="40">' +
      '<input class="inp sm num" id="matUnit" placeholder="单位，如 吨" maxlength="8">' +
      '<input class="inp sm num" id="matPrice" inputmode="decimal" placeholder="标准单价">' +
      '<input class="inp sm num" id="matQty" inputmode="numeric" placeholder="标准用量">' +
      '<input class="inp sm" id="matRate" placeholder="税率 13%" list="dl_mat_rate">' +
      '<datalist id="dl_mat_rate"><option value="13%"><option value="9%"><option value="6%"><option value="5%"><option value="3%"><option value="1%"><option value="免税"></datalist>' +
      '<button class="btn primary sm" id="matAdd">添加</button>' +
      '</div>' +
      '<div class="mat-scroll"><table class="data mat-tbl"><thead><tr>' +
      '<th>物料名称</th><th class="num">标准单价</th><th class="num">标准用量</th><th>单位</th><th>税率</th><th class="col-act">操作</th>' +
      '</tr></thead><tbody id="matBody">' + matRowsHTML() + '</tbody></table></div>';

    var mask = modal({
      eyebrow: '成本 · 标准值维护',
      title: '物料标准表',
      sub: '录成本时按物料名自动带出标准单价 / 标准用量',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" id="matTpl">下载模板</button>' +
        '<button class="btn ghost" id="matImp">导入 Excel</button>' +
        '<button class="btn ghost" id="matExp">导出</button>' +
        '<input type="file" id="matFile" accept=".xlsx,.xls" hidden>' +
        '<button class="btn ghost" data-close>关闭</button>'
    });

    function matRowsHTML() {
      var list = FB.materials();
      if (!list.length) return '<tr><td colspan="6" class="empty-cell">还没有物料。上面填一行「物料名称 + 标准单价 + 标准用量」点添加，或点「导入 Excel」批量导入。</td></tr>';
      return list.map(function (m) {
        return '<tr data-mid="' + esc(m.id) + '">' +
          '<td><input class="inp sm mat-f" data-f="name" value="' + esc(m.name) + '" maxlength="40"></td>' +
          '<td class="num"><input class="inp sm num mat-f" data-f="stdPrice" inputmode="decimal" value="' + (m.stdPrice || '') + '"></td>' +
          '<td class="num"><input class="inp sm num mat-f" data-f="stdQty" inputmode="numeric" value="' + (m.stdQty || '') + '"></td>' +
          '<td><input class="inp sm mat-f" data-f="unit" value="' + esc(m.unit || '') + '" maxlength="8"></td>' +
          '<td><input class="inp sm mat-f" data-f="taxRate" value="' + esc(m.taxRate || '') + '" placeholder="13%" list="dl_mat_rate" maxlength="8"></td>' +
          '<td class="col-act"><button class="icon-btn" data-matdel="' + esc(m.id) + '" title="删除">' +
          '<svg viewBox="0 0 16 16" width="13" height="13"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button></td>' +
          '</tr>';
      }).join('');
    }
    function repaint() {
      mask.querySelector('#matBody').innerHTML = matRowsHTML();
      var c = FB.materialStdCoverage(ST.month);
      mask.querySelector('#matHint').innerHTML = '本月成本记录 <b>' + c.total + '</b> 条，其中 <b>' + c.fromMaterial + '</b> 条的标准值来自物料表' +
        (c.total && c.fromMaterial < c.total ? '，' + (c.total - c.fromMaterial) + ' 条还没有标准值' : '') + '。';
    }

    mask.querySelector('#matAdd').addEventListener('click', function () {
      var name = mask.querySelector('#matName').value.trim();
      if (!name) { toast('物料名称不能为空', 'err'); return; }
      var r = FB.materialAdd({
        name: name,
        unit: mask.querySelector('#matUnit').value,
        stdPrice: numInput(mask.querySelector('#matPrice').value),
        stdQty: numInput(mask.querySelector('#matQty').value),
        taxRate: String(mask.querySelector('#matRate').value || '').trim()
      });
      if (r.error) { toast(r.error, 'err'); return; }
      ['#matName', '#matUnit', '#matPrice', '#matQty', '#matRate'].forEach(function (sel) { mask.querySelector(sel).value = ''; });
      mask.querySelector('#matName').focus();
      repaint();
      toast(r.replaced ? '已更新「' + name + '」' : '已添加「' + name + '」', 'ok');
    });

    // 行内改完即存（失焦时保存，避免每敲一个字符就写盘）
    mask.querySelector('#matBody').addEventListener('change', function (e) {
      var el = e.target.closest('.mat-f');
      if (!el) return;
      var tr = el.closest('tr');
      var id = tr.getAttribute('data-mid');
      var item = FB.materials().filter(function (m) { return m.id === id; })[0];
      if (!item) return;
      var patch = { name: item.name, unit: item.unit, stdPrice: item.stdPrice, stdQty: item.stdQty };
      var f = el.getAttribute('data-f');
      patch[f] = (f === 'stdPrice' || f === 'stdQty') ? numInput(el.value) : el.value;
      var r = FB.materialAdd(patch);
      if (r.error) { toast(r.error, 'err'); repaint(); return; }
      repaint();
    });
    mask.querySelector('#matBody').addEventListener('click', function (e) {
      var b = e.target.closest('[data-matdel]');
      if (!b) return;
      var id = b.getAttribute('data-matdel');
      var item = FB.materials().filter(function (m) { return m.id === id; })[0];
      if (!item) return;
      if (!window.confirm('删除物料「' + item.name + '」？已录入的成本记录不受影响，只是以后不再自动带出。')) return;
      FB.materialDel(id);
      repaint();
      toast('已删除', 'ok');
    });

    mask.querySelector('#matTpl').addEventListener('click', function () {
      saveTemplate('物料标准表.xlsx', '物料标准', [
        ['物料名称', '标准单价', '标准用量', '单位'],
        ['镀锌钢板', 10, 1000, '吨'],
        ['铝型材', 8, 500, '吨']
      ], [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 10 }], [
        '物料标准表 · 填写说明',
        '',
        '1. 一行一个物料，四列固定：物料名称 / 标准单价 / 标准用量 / 单位。',
        '2. 物料名称要和成本记录的事项名称能对上：事项里**包含**物料名就算命中（长名优先）。',
        '   例如事项写「镀锌钢板 · 采购部」，物料名写「镀锌钢板」就能带出。',
        '3. 标准单价填数字，不要带「¥」和千分位逗号；标准用量是每单位业务量的耗用量。',
        '4. 同名物料重复导入会覆盖（不会产生两条）。',
        '5. 导入后在成本模块「物料标准表」里可以随时改，改完新录的记录就用新值。'
      ]);
    });
    mask.querySelector('#matExp').addEventListener('click', function () {
      var list = FB.materials();
      if (!list.length) { toast('还没有物料可导出', 'warn'); return; }
      saveSheets('物料标准表_' + ST.month + '.xlsx', [{
        name: '物料标准',
        aoa: [['物料名称', '标准单价', '标准用量', '单位']].concat(list.map(function (m) { return [m.name, m.stdPrice || '', m.stdQty || '', m.unit || '']; })),
        cols: [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 10 }]
      }]);
      toast('已导出 ' + list.length + ' 条物料', 'ok');
    });
    mask.querySelector('#matImp').addEventListener('click', function () { mask.querySelector('#matFile').click(); });
    mask.querySelector('#matFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(fr.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          var r = FB.importMaterials(aoa, {});
          repaint();
          if (r.errors && r.errors.length) toast('导入完成：新增 ' + r.added + '、更新 ' + r.replaced + '，' + r.errors.length + ' 行有问题', 'warn');
          else toast('导入完成：新增 ' + r.added + '、更新 ' + r.replaced + (r.skipped ? '、跳过空行 ' + r.skipped : ''), 'ok');
        } catch (err) { toast('文件读不出来：' + err.message, 'err'); }
      };
      fr.readAsArrayBuffer(f);
    });
  }

  /* ================= v43-2 核销（坏账 / 债务豁免） =================
     场景：客户欠了三个月，人已经联系不上；或者供应商倒闭、这笔货款不用付了。
     以前的唯一办法是「删掉这张单」—— 单据没了、审计也没了、下个月对账还对不上。
     核销要做的是：单据留着、未结余额减掉、现金一分不动、损失进营业外支出。
     这样逾期清单才会真的变短，账龄也才是真的账龄。 */
  function openWriteOff(kind, id) {
    var isPay = kind === 'payable';
    var rec = FB.records(kind).filter(function (r) { return r.id === id; })[0];
    if (!rec) { toast('这张单找不到了，刷新一下', 'err'); return; }
    var open = Math.round((+rec.openAmt || 0) * 100) / 100;
    var already = Math.round((+rec.writtenOff || 0) * 100) / 100;
    var who = FB.partyOf(rec) || rec.party || '';
    var today = new Date().toISOString().slice(0, 10);
    var reasons = isPay
      ? ['供应商倒闭，无需再付', '对方已放弃债权', '金额太小长期挂账', '争议已了结，差额不再付', '其他']
      : ['客户失联，无法收回', '对方已注销/破产', '诉讼败诉无财产可执行', '金额太小长期挂账', '争议已了结，差额不再收', '其他'];
    var mask = modal({
      eyebrow: isPay ? '应付账款 · 债务豁免' : '应收账款 · 坏账核销',
      title: (isPay ? '这笔不用付了' : '这笔收不回来了'),
      sub: (who || '未指定往来单位') + ' · ' + (rec.title || rec.id),
      body:
        '<div class="wo-top">' +
        '<span>这张单金额 <b>' + moneyFmt(+rec.amount || 0) + '</b></span>' +
        '<span>未' + (isPay ? '付' : '收') + ' <b>' + moneyFmt(open) + '</b></span>' +
        (already > 0 ? '<span>已核销 <b>' + moneyFmt(already) + '</b></span>' : '') +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">核销金额</label>' +
        '<input class="inp" id="woAmt" type="number" step="0.01" min="0" max="' + open + '" value="' + open + '">' +
        '<span class="adv-hint">默认全额。对方后来还了一部分、只坏一半，就把这里改小。</span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">原因</label>' +
        '<select class="inp" id="woWhy">' + reasons.map(function (x, i) { return '<option value="' + esc(x) + '">' + esc(x) + '</option>'; }).join('') + '</select>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">核销日期</label>' +
        '<input class="inp" id="woDate" type="date" value="' + today + '">' +
        '</div>' +
        '<p class="adv-note">核销<b>不动现金</b>、不生成' + (isPay ? '付款' : '收款') + '单，所以资金台账不会被凭空改动；' +
        '这笔金额会进利润表的「营业外' + (isPay ? '收入' : '支出') + '」，同时从逾期清单里消失。' +
        '记错了按 Ctrl+Z 撤销。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="woOk">确认核销</button>'
    });
    mask.querySelector('#woOk').addEventListener('click', function () {
      var amt = +mask.querySelector('#woAmt').value || 0;
      var why = mask.querySelector('#woWhy').value;
      var d = mask.querySelector('#woDate').value;
      var r = FB.writeOff(kind, id, amt, why, d);
      if (!r.ok) { toast(r.msg, 'err'); return; }
      closeModal(mask);
      render();
      toast('已核销 ' + moneyFmt(r.amount) + '，这张单还剩 ' + moneyFmt(r.left), 'ok');
    });
  }

  /* ================= v89 收钱四件事 =================
     小会计站在单据行上，心里想的其实就四件事：
       ① 全收了 —— 这张单欠多少就收多少
       ② 这家一共收了多少 —— 一笔钱冲这家所有未结单，多的记预收
       ③ 少给一点 —— 抹零/取整/现金折扣，差额抹平
       ④ 收不回来 —— 核销（这条本来就有按纽）
     以前 ①② 要跳「逐笔收付」再手打单据号，③ 要另开「整户结清抹零」再填一次金额 ——
     现在四件事都在行上，点了就办完。

     四件事走的是同一条路：生成一张收款/付款单 + 一条资金流水（flowBatch 的 fund 选项），
     所以资金台账、应收应付、勾稽全部自动跟上，不存在「行上点了但账里没记」的情况。
     记错了 Ctrl+Z 撤销（batchCreate 撤销项）。 */
  function _settleDoc(mod, id) {
    var kind = mod === 'payable' ? 'payable' : 'receivable';
    var rec = (FB.records(kind) || []).filter(function (r) { return r.id === id; })[0];
    if (!rec) return null;
    return {
      kind: kind, rec: rec,
      open: Math.round((+rec.openAmt || 0) * 100) / 100,
      who: FB.partyOf(rec) || rec.party || '',
      isPay: kind === 'payable'
    };
  }
  function _postSettle(d, amt, opt) {
    opt = opt || {};
    var row = {
      dir: d.isPay ? 'out' : 'in',
      date: opt.date || new Date().toISOString().slice(0, 10),
      amount: amt, party: d.who,
      note: opt.note || ''
    };
    if (opt.targets) row.targets = opt.targets;
    if (opt.diff) row.diff = true;
    if (opt.account) row.account = opt.account;
    var res = FB.flowBatch([row], { fund: true, dedupe: false });
    if (!res || !res.ok) {
      var m = res && res.errors && res.errors[0] ? res.errors[0].msg : '没记上，再试一次';
      return { ok: false, msg: m };
    }
    return { ok: true, res: res };
  }
  /* ================= v89 导入批次：整批撤回 =================
     对账单是「一批一批」导进来的，但以前撤回只能一条一条删。
     批次号其实一直存在每条记录上（stmtBatch），这里只是给它开了个门。 */
  function openStmtBatches() {
    var list = FB.statementBatches(60);
    var body;
    if (!list.length) {
      body = '<div class="fb-empty">还没有导入过对账单。<br>去过一次「对账单」导入，这里就会出现那一批。</div>';
    } else {
      body = '<div class="fb-count">最近 <b>' + list.length + '</b> 批。撤回会连同「冲销关系」一起退回——' +
        '收款单不再冲这张单、单据回到未结状态；关账的批次会被拦住。</div>' +
        '<div class="fb-preview"><table><thead><tr><th>月份</th><th>类型</th><th class="ta-r">单据数</th>' +
        '<th class="ta-r">金额合计</th><th class="ta-r">客户/供应商</th><th>批次号</th><th></th></tr></thead><tbody>' +
        list.map(function (b) {
          return '<tr><td>' + esc(b.month || '—') + '</td>' +
            '<td>' + (b.kind === 'payable' ? '应付' : '应收') + (b.mods.length > 1 ? '（含税费/流水）' : '') + '</td>' +
            '<td class="ta-r">' + b.n + '</td>' +
            '<td class="ta-r">' + moneyFmt(b.amount) + '</td>' +
            '<td class="ta-r">' + b.partyCount + '</td>' +
            '<td class="mono">' + esc(b.batchId) + '</td>' +
            '<td><button class="btn ghost btn-xs" data-undo-batch="' + esc(b.batchId) + '">撤回这批</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var mask = modal({
      eyebrow: '导入批次',
      title: '这批导错了？整批撤回',
      sub: '按批次号一次退回，不用一条一条删',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.querySelectorAll('[data-undo-batch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var bid = btn.getAttribute('data-undo-batch');
        if (!window.confirm('撤回批次 ' + bid + ' ？\n\n这一批的单据、收款单、税费记录都会退回，\n已经冲掉的应收/应付会重新变成未结。\n\n确定吗？')) return;
        var r = FB.undoStatementBatch(bid);
        if (!r.ok) { toast(r.msg, 'err'); return; }
        closeModal(mask);
        render();
        toast('已撤回 ' + r.removed + ' 条' + (r.blocked ? '，还有 ' + r.blocked + ' 条卡在关账月份' : ''), r.blocked ? 'warn' : 'ok');
      });
    });
  }

  /* ① 收清 / 付清 */
  function doSettleFull(mod, id) {
    var d = _settleDoc(mod, id);
    if (!d) { toast('这张单找不到了，刷新一下', 'err'); return; }
    if (!(d.open > 0.005)) { toast('这张单已经结清了', 'ok'); return; }
    var ok = window.confirm((d.isPay ? '确认付清 ' : '确认收清 ') + moneyFmt(d.open) + ' ？\n\n'
      + (d.who || '未指定往来单位') + ' · ' + (d.rec.title || d.rec.id)
      + '\n\n会生成一张' + (d.isPay ? '付款单' : '收款单') + '和一条资金流水，只冲这一张单。');
    if (!ok) return;
    var r = _postSettle(d, d.open, { targets: [id], note: (d.isPay ? '付清：' : '收清：') + (d.rec.title || d.rec.id) });
    if (!r.ok) { toast(r.msg, 'err'); return; }
    render();
    var left = 0;
    (r.res.rows || []).forEach(function (x) { left += (+x.leftover || 0); });
    toast((d.isPay ? '已付清 ' : '已收清 ') + moneyFmt(d.open) + (left > 0.005 ? '，多出的 ' + moneyFmt(left) + ' 记预收' : ''), 'ok');
  }
  /* ② 整户收款：一笔钱冲这家所有未结单 */
  function openSettleParty(mod, id) {
    var d = _settleDoc(mod, id);
    if (!d) { toast('这张单找不到了，刷新一下', 'err'); return; }
    var docs = (FB.records(d.kind) || []).filter(function (r) {
      return (FB.partyOf(r) || r.party) === d.who && (+r.openAmt || 0) > 0.005 && r.status !== '已作废';
    }).sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
    if (!docs.length) { toast('这家没有未结的单', 'ok'); return; }
    var total = 0;
    docs.forEach(function (r) { total = Math.round((total + (+r.openAmt || 0)) * 100) / 100; });
    var today = new Date().toISOString().slice(0, 10);
    var mask = modal({
      eyebrow: d.isPay ? '应付账款 · 整户付款' : '应收账款 · 整户收款',
      title: d.isPay ? '这家一共该付多少' : '这家一共该收多少',
      sub: d.who + ' · ' + docs.length + ' 张未结单，合计 ' + moneyFmt(total),
      body:
        '<div class="wo-top">' +
        '<span>未结单据 <b>' + docs.length + '</b> 张</span>' +
        '<span>合计 <b>' + moneyFmt(total) + '</b></span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '实际付出' : '实际收到') + '</label>' +
        '<input class="inp" id="spAmt" type="number" step="0.01" min="0" value="' + total + '">' +
        '<span class="adv-hint">默认按合计。少于合计就只按顺序冲前面几张，多的记预收/预付。</span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '付款' : '收款') + '日期</label>' +
        '<input class="inp" id="spDate" type="date" value="' + today + '">' +
        '</div>' +
        '<div class="fb-preview" style="margin-top:10px"><table><thead><tr><th>日期</th><th>事项</th><th class="ta-r">未结</th></tr></thead><tbody>' +
        docs.slice(0, 12).map(function (r) {
          return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.title || r.id) + '</td><td class="ta-r">' + moneyFmt(r.openAmt) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<p class="adv-note">按日期从早到晚冲：老账先清。多出来的钱不是白扔了 —— 它会作为预收（预付）挂在下一张单上。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="spOk">确认入账</button>'
    });
    mask.querySelector('#spOk').addEventListener('click', function () {
      var amt = +mask.querySelector('#spAmt').value || 0;
      var dt = mask.querySelector('#spDate').value;
      if (!(amt > 0.005)) { toast('金额要大于 0', 'warn'); return; }
      var r = _postSettle(d, amt, { date: dt, note: '整户' + (d.isPay ? '付款' : '收款') + '：' + d.who });
      if (!r.ok) { toast(r.msg, 'err'); return; }
      closeModal(mask);
      render();
      var row = (r.res.rows || [])[0] || {};
      toast('已冲 ' + moneyFmt(+row.settled || 0) + '（' + ((row.applied || []).length) + ' 张单）'
        + (row.leftover > 0.005 ? '，余 ' + moneyFmt(row.leftover) + ' 记预' + (d.isPay ? '付' : '收') : ''), 'ok');
    });
  }
  /* ③ 结清抹零：少给一点，差额抹平 */
  function openSettleFlatDoc(mod, id) {
    var d = _settleDoc(mod, id);
    if (!d) { toast('这张单找不到了，刷新一下', 'err'); return; }
    if (!(d.open > 0.005)) { toast('这张单已经结清了', 'ok'); return; }
    var today = new Date().toISOString().slice(0, 10);
    var mask = modal({
      eyebrow: (d.isPay ? '应付账款' : '应收账款') + ' · 结清抹零',
      title: '客户少给一点，就这样了',
      sub: d.who + ' · ' + (d.rec.title || d.rec.id) + ' · 欠 ' + moneyFmt(d.open),
      body:
        '<div class="wo-top">' +
        '<span>这张单未结 <b>' + moneyFmt(d.open) + '</b></span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '实际付出' : '实际收到') + '</label>' +
        '<input class="inp" id="sfAmt" type="number" step="0.01" min="0" value="' + d.open + '">' +
        '<span class="adv-hint">填客户真正打过来的钱。差多少，下面实时算。</span>' +
        '</div>' +
        '<div class="adv-row">' +
        '<label class="adv-lb">' + (d.isPay ? '付款' : '收款') + '日期</label>' +
        '<input class="inp" id="sfDate" type="date" value="' + today + '">' +
        '</div>' +
        '<div class="adv-note" id="sfCalc">差额会作为「抹零/取整/现金折扣」冲平。</div>' +
        '<p class="adv-note">抹零是允许的：≤ 500 元一律照抹；超过 500 且超过单据金额的 ' +
        Math.round((FB.diffSettings ? FB.diffSettings().cap : 0.02) * 100) + '% 才拦下来（防着把大额差异洗掉）。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="sfOk">确认入账并抹平</button>'
    });
    var inp = mask.querySelector('#sfAmt');
    var calc = mask.querySelector('#sfCalc');
    function refresh() {
      var amt = +inp.value || 0;
      var diff = Math.round((d.open - amt) * 100) / 100;
      if (Math.abs(diff) < 0.005) calc.innerHTML = '钱刚好给齐，不用抹。';
      else if (diff > 0) calc.innerHTML = '实收少 <b>' + moneyFmt(diff) + '</b>，这部分进「营业外支出（抹零）」。';
      else calc.innerHTML = '实收多 <b>' + moneyFmt(-diff) + '</b>，多出的记预收。';
    }
    inp.addEventListener('input', refresh);
    refresh();
    mask.querySelector('#sfOk').addEventListener('click', function () {
      var amt = +inp.value || 0;
      var dt = mask.querySelector('#sfDate').value;
      if (!(amt > 0.005)) { toast('金额要大于 0', 'warn'); return; }
      if (amt > d.open + 0.005) {
        var r2 = _postSettle(d, amt, { date: dt, note: '结清（多收）：' + (d.rec.title || d.rec.id), targets: [id] });
        if (!r2.ok) { toast(r2.msg, 'err'); return; }
      } else {
        var r = _postSettle(d, amt, { date: dt, note: '结清抹零：' + (d.rec.title || d.rec.id), targets: [id], diff: true });
        if (!r.ok) { toast(r.msg, 'err'); return; }
        var row = (r.res.rows || [])[0] || {};
        if (!row.flat && Math.round((d.open - amt) * 100) / 100 > 0.005) {
          toast('差额太大，没敢抹（超过上限）。可以去「核销」或分次收。', 'warn');
          closeModal(mask); render(); return;
        }
      }
      closeModal(mask);
      render();
      toast('已结清，差额已抹平', 'ok');
    });
  }

  function openWriteOffBook(kind) {
    var isPay = kind === 'payable';
    var all = FB.writeOffBook(kind, '');
    var cur = FB.writeOffBook(kind, ST.month);
    var tot = 0, curTot = 0;
    all.forEach(function (x) { tot += x.amount; });
    cur.forEach(function (x) { curTot += x.amount; });
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><span>累计核销</span><b>' + moneyFmt(tot) + '</b></div>' +
      '<div class="rc-cell"><span>' + U.mLabel(ST.month) + '核销</span><b>' + moneyFmt(curTot) + '</b></div>' +
      '<div class="rc-cell"><span>笔数</span><b>' + all.length + '</b></div>' +
      '</div>' +
      (all.length
        ? '<div class="preview-table wo-scroll"><table class="data compact"><thead><tr><th>核销日期</th><th>' + (isPay ? '供应商' : '客户') +
          '</th><th>单据</th><th class="num">核销金额</th><th>原因</th><th>操作</th></tr></thead><tbody>' +
          all.map(function (x) {
            return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.party) + '</td><td>' + esc(x.title || '') +
              '</td><td class="num">' + moneyFmt(x.amount) + '</td><td>' + esc(x.reason || '') + '</td>' +
              '<td><button class="btn ghost sm" data-woundo="' + esc(x.recId) + '" data-idx="' + esc(String(x.id).split('#')[1]) + '">撤销这笔</button></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">还没有核销过' + (isPay ? '应付' : '应收') + '。' +
          '在' + (isPay ? '应付' : '应收') + '列表里点行尾的「✕」图标，就能把这笔收不回来/不用付的钱划掉。</p>') +
      '<p class="adv-note">核销记录是从单据上的「核销明细」读出来的，删单据时一起消失，不会残留。' +
      '撤销单笔核销会把未结余额还回去；整单撤销用 Ctrl+Z。</p>';
    var mask = modal({
      eyebrow: '台账',
      title: (isPay ? '债务豁免台账' : '坏账核销台账'),
      sub: '收不回来的钱划掉，不动现金，进营业外' + (isPay ? '收入' : '支出'),
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-woundo]'), function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('撤销这笔核销？未结余额会还回去，营业外' + (isPay ? '收入' : '支出') + '也会跟着减少。')) return;
        var okd = FB.undoWriteOff(kind, b.getAttribute('data-woundo'), +b.getAttribute('data-idx'));
        if (!okd) { toast('撤销失败，刷新一下再试', 'err'); return; }
        closeModal(mask);
        render();
        openWriteOffBook(kind);
      });
    });
  }

  /* ================= v43-3 借支与报销 ================= */
  function openAdvance() {
    var adv = FB.staffAdvance('');
    var staff = FB.partyBook().map(function (x) { return x.name; });
    adv.list.forEach(function (x) { if (staff.indexOf(x.name) < 0) staff.push(x.name); });
    var today = new Date().toISOString().slice(0, 10);
    var body =
      '<div class="adv-form">' +
      '<div class="adv-row"><label class="adv-lb">借给谁</label><input class="inp" id="advWho" list="advStaff" placeholder="员工姓名"><datalist id="advStaff">' +
      staff.map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join('') + '</datalist></div>' +
      '<div class="adv-row"><label class="adv-lb">借出金额</label><input class="inp" id="advAmt" type="number" step="0.01" placeholder="0.00">' +
      '<span class="adv-hint">借出去只动现金，不进费用 —— 等报销时才按实际花的进损益。</span></div>' +
      '<div class="adv-row"><label class="adv-lb">借出日期</label><input class="inp" id="advDate" type="date" value="' + today + '">' +
      '<input class="inp adv-note-inp" id="advNote" placeholder="备注（可空）"></div>' +
      '<div class="adv-row"><label class="adv-lb"></label><button class="btn primary sm" id="advGo">借出这一笔</button></div>' +
      '</div>' +
      '<div class="adv-sum">' +
      '<span>未还合计 <b>' + moneyFmt(adv.left) + '</b></span>' +
      '<span>累计借出 ' + moneyFmt(adv.loan) + '</span>' +
      '<span>已报销冲抵 ' + moneyFmt(adv.used) + '</span>' +
      '</div>' +
      (adv.list.length
        ? '<div class="preview-table adv-scroll"><table class="data compact"><thead><tr><th>员工</th><th class="num">累计借出</th>' +
          '<th class="num">已冲抵</th><th class="num">未还</th><th>最近</th><th>操作</th></tr></thead><tbody>' +
          adv.list.map(function (x) {
            return '<tr><td>' + esc(x.name) + '</td><td class="num">' + moneyFmt(x.loan) + '</td><td class="num">' + moneyFmt(x.used) +
              '</td><td class="num' + (x.left > 0.005 ? ' neg' : '') + '">' + moneyFmt(x.left) + '</td><td>' + esc(x.last || '') + '</td>' +
              '<td><button class="btn ghost sm" data-settle="' + esc(x.name) + '">报销冲抵</button></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">还没有借支。员工出差借 3000、买料先垫 500，都在上面记一笔，' +
          '报销的时候点「报销冲抵」，钱就不会被算两遍。</p>') +
      '<p class="adv-note">借支单的金额 = 借出去多少，现金流出，<b>不进费用</b>；' +
      '报销时填报销金额和冲抵额，只把「报销金额 − 冲抵额」付给员工，费用按报销金额全额进损益。' +
      '这样既不会重复付钱，也不会让费用凭空少一块。</p>';

    var mask = modal({
      eyebrow: '费用报销 · 借支',
      title: '借支与报销冲抵',
      sub: '先借出去，报销时冲掉 —— 员工欠公司多少钱，一眼看到',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#advGo').addEventListener('click', function () {
      var who = mask.querySelector('#advWho').value;
      var amt = +mask.querySelector('#advAmt').value || 0;
      var d = mask.querySelector('#advDate').value;
      var note = mask.querySelector('#advNote').value;
      var r = FB.addAdvance(who, amt, d, note);
      if (!r.ok) { toast(r.msg, 'err'); return; }
      closeModal(mask); render();
      toast('已借给 ' + who + ' ' + moneyFmt(amt) + '，未还 ' + moneyFmt(r.left), 'ok');
      openAdvance();
    });

    Array.prototype.forEach.call(mask.querySelectorAll('[data-settle]'), function (b) {
      b.addEventListener('click', function () { openAdvanceSettle(b.getAttribute('data-settle')); });
    });
  }

  function openAdvanceSettle(name) {
    var x = FB.staffAdvanceOf(name, '');
    var left = Math.max(0, Math.round((+x.left || 0) * 100) / 100);
    var items = ['销售费用', '管理费用', '研发费用', '财务费用', '营业外支出'];
    var today = new Date().toISOString().slice(0, 10);
    var mask = modal({
      eyebrow: '费用报销',
      title: '报销冲抵：' + name,
      sub: '当前未还 ' + moneyFmt(left),
      body:
        '<div class="adv-row"><label class="adv-lb">报销金额</label><input class="inp" id="stAmt" type="number" step="0.01" placeholder="实际花了多少">' +
        '<span class="adv-hint">这笔全额进本月费用。</span></div>' +
        '<div class="adv-row"><label class="adv-lb">冲抵借支</label><input class="inp" id="stOff" type="number" step="0.01" value="' + Math.min(left, 0) + '">' +
        '<span class="adv-hint">最多冲 ' + moneyFmt(left) + '，不超过报销金额；剩下的实付给员工。</span></div>' +
        '<div class="adv-row"><label class="adv-lb">费用分类</label><select class="inp" id="stCat">' +
        items.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('') + '</select></div>' +
        '<div class="adv-row"><label class="adv-lb">报销日期</label><input class="inp" id="stDate" type="date" value="' + today + '">' +
        '<input class="inp adv-note-inp" id="stTitle" placeholder="事项（可空）"></div>' +
        '<p class="adv-note">实付给员工 = 报销金额 − 冲抵借支。冲抵部分不再产生现金流出，否则这笔钱会被付两次。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="stOk">记报销</button>'
    });
    var amtEl = mask.querySelector('#stAmt'), offEl = mask.querySelector('#stOff');
    amtEl.addEventListener('input', function () {
      var a = +amtEl.value || 0;
      offEl.value = Math.round(Math.min(left, a > 0 ? a : 0) * 100) / 100;
    });
    mask.querySelector('#stOk').addEventListener('click', function () {
      var amt = Math.round((+amtEl.value || 0) * 100) / 100;
      var off = Math.round((+offEl.value || 0) * 100) / 100;
      if (!(amt > 0)) { toast('报销金额要大于 0', 'err'); return; }
      if (off < 0) { toast('冲抵不能是负数', 'err'); return; }
      if (off > amt + 0.005) { toast('冲抵不能大于报销金额', 'err'); return; }
      if (off > left + 0.005) { toast('冲抵不能超过未还借支 ' + moneyFmt(left), 'err'); return; }
      var d = mask.querySelector('#stDate').value;
      var cat = mask.querySelector('#stCat').value;
      var title = mask.querySelector('#stTitle').value || ('报销 · ' + name);
      var rec = FB.addRecord('expense', {
        date: d, title: title, party: name, applicant: name, budgetItem: cat,
        amount: amt, offset: off, actualOut: Math.round((amt - off) * 100) / 100,
        status: '已完成'
      });
      if (!rec) { toast('没记上（账期可能已关）', 'err'); return; }
      closeModal(mask); render();
      toast('已记报销 ' + moneyFmt(amt) + '，冲抵借支 ' + moneyFmt(off) + '，实付 ' + moneyFmt(amt - off), 'ok');
      openAdvance();
    });
  }

  /* ================= v43-4 押金与待摊 ================= */
  function openPrepaid() {
    var pp = FB.prepaidSplit(ST.month);
    var today = new Date().toISOString().slice(0, 10);
    var items = ['管理费用', '销售费用', '研发费用', '财务费用'];
    var body =
      '<div class="adv-form">' +
      '<div class="adv-row"><label class="adv-lb">事项</label><input class="inp" id="ppTitle" placeholder="例：2026 年下半年房租 / 厂房押金"></div>' +
      '<div class="adv-row"><label class="adv-lb">金额</label><input class="inp" id="ppAmt" type="number" step="0.01" placeholder="0.00">' +
      '<input class="inp" id="ppDate" type="date" value="' + today + '"></div>' +
      '<div class="adv-row"><label class="adv-lb">摊销月数</label><input class="inp" id="ppMonths" type="number" min="0" step="1" value="0">' +
      '<span class="adv-hint"><b>0</b> = 押金（不摊，挂资产）；<b>1</b> = 当月全进费用；<b>6</b> = 摊 6 个月。</span></div>' +
      '<div class="adv-row"><label class="adv-lb">费用分类</label><select class="inp" id="ppCat">' +
      items.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + '</option>'; }).join('') + '</select>' +
      '<button class="btn primary sm" id="ppGo">记这一笔</button></div>' +
      '</div>' +
      '<div class="adv-sum">' +
      '<span>押金余额 <b>' + moneyFmt(pp.deposit) + '</b></span>' +
      '<span>还没摊完 <b>' + moneyFmt(pp.amort) + '</b></span>' +
      '<span>合计挂账 ' + moneyFmt(pp.total) + '</span>' +
      '</div>' +
      (pp.list.length
        ? '<div class="preview-table adv-scroll"><table class="data compact"><thead><tr><th>事项</th><th>类别</th><th class="num">金额</th>' +
          '<th class="num">已摊</th><th class="num">剩余</th><th>月数</th><th>起始</th><th>操作</th></tr></thead><tbody>' +
          pp.list.map(function (x) {
            return '<tr><td>' + esc(x.title || '') + '</td><td>' + (x.kind === 'deposit' ? '押金' : '待摊') +
              '</td><td class="num">' + moneyFmt(x.amount) + '</td><td class="num">' + moneyFmt(x.used) +
              '</td><td class="num">' + moneyFmt(x.left) + '</td><td>' + (x.months || '—') + '</td><td>' + esc(x.start) + '</td>' +
              '<td><button class="btn ghost sm" data-pponce="' + esc(x.id) + '">' + (x.kind === 'deposit' ? '按费用' : '改一次性') + '</button></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">还没有押金或待摊。付了整年房租、买了半年保险、交了几万押金，都在上面记一笔，' +
          '就不会把一年的钱全压在付钱那个月。</p>') +
      '<p class="adv-note">押金挂在「其他应收款」，退租时整笔收回、不进费用；待摊按月平均进费用，尾差记在最后一期、摊完为止。' +
      '两者都会出现在资产负债表上，所以「资产 = 负债 + 权益」不会因为预付而失衡。' +
      '这个月还没摊完的余额，就是上面「还没摊完」那个数。</p>';

    var mask = modal({
      eyebrow: '费用报销 · 待摊',
      title: '押金与待摊',
      sub: '整年房租、半年保险、押金 —— 别把一年的钱全压在一个月',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#ppGo').addEventListener('click', function () {
      var title = mask.querySelector('#ppTitle').value.trim();
      var amt = Math.round((+mask.querySelector('#ppAmt').value || 0) * 100) / 100;
      var d = mask.querySelector('#ppDate').value;
      var n = Math.floor(+mask.querySelector('#ppMonths').value || 0);
      var cat = mask.querySelector('#ppCat').value;
      if (!title) { toast('写个事项名，方便以后找', 'err'); return; }
      if (!(amt > 0)) { toast('金额要大于 0', 'err'); return; }
      if (n < 0) { toast('摊销月数不能是负数', 'err'); return; }
      if (n === 1) n = 1;
      var rec = FB.addRecord('expense', {
        date: d, title: title, party: '', dim: '', budgetItem: cat,
        amount: amt, actualOut: amt, amortMonths: n, status: '已完成'
      });
      if (!rec) { toast('没记上（账期可能已关）', 'err'); return; }
      closeModal(mask); render();
      toast(n === 0 ? ('已记押金 ' + moneyFmt(amt) + '（挂账，不进费用）')
        : (n === 1 ? ('已记费用 ' + moneyFmt(amt))
          : ('已记待摊 ' + moneyFmt(amt) + '，每月 ' + moneyFmt(amt / n) + '，共 ' + n + ' 个月')), 'ok');
      openPrepaid();
    });

    Array.prototype.forEach.call(mask.querySelectorAll('[data-pponce]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-pponce');
        if (!window.confirm('改成当月一次性进费用？未摊完的部分会全部落到这个月开始的那笔费用上。')) return;
        FB.updateRecord('expense', id, { amortMonths: 1 });
        closeModal(mask); render();
        toast('已改成一次性费用', 'ok');
        openPrepaid();
      });
    });
  }

  /* ---------------- v45：流水认领单据 ---------------- */
  // 为什么要有这个：资金台账（收到钱 / 付出钱）和应收应付单据是两条平行线，
  // 认领就是告诉系统「这笔进来的钱，是哪张单收的」。不新建记录、不动现金，
  // 只把单据的未结余额扣掉 —— 和收款单冲销是同一件事，入口从「单据」换成「真实的钱」。
  function openClaims(dir) {
    var s = FB.claimSummary(ST.month);
    var plan = null;
    try { plan = FB.claimPlan(ST.month, { dir: dir || '' }); } catch (e) { plan = null; }
    var habits = [];
    try { habits = FB.claimHabits(); } catch (e) { habits = []; }
    var list = (s.list || []).filter(function (x) { return !dir || x.dir === dir; });
    var one = dir === 'out' ? { all: s.outAll, claimed: s.outClaimed, left: s.outLeft, n: s.nOut, word: '付款' }
      : dir === 'in' ? { all: s.inAll, claimed: s.inClaimed, left: s.inLeft, n: s.nIn, word: '收款' }
      : { all: round2s(s.inAll + s.outAll), claimed: round2s(s.inClaimed + s.outClaimed), left: round2s(s.inLeft + s.outLeft), n: s.count, word: '收付' };
    var rows = list.map(function (x) {
      return '<tr>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td class="' + (x.dir === 'out' ? 'cl-out' : 'cl-in') + '">' + (x.dir === 'out' ? '付出' : '收到') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num dim">' + (x.claimed ? moneyFmt(x.claimed) : '—') + '</td>' +
        '<td class="num strong">' + moneyFmt(x.left) + '</td>' +
        '<td><button class="btn ghost sm" data-claim="' + esc(x.id) + '">认领</button></td>' +
        '</tr>';
    }).join('');
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><span>本月' + one.word + '合计</span><b>' + moneyFmt(one.all) + '</b></div>' +
      '<div class="rc-cell"><span>已挂到单据</span><b>' + moneyFmt(one.claimed) + '</b></div>' +
      '<div class="rc-cell"><span>还没挂</span><b class="neg">' + moneyFmt(one.left) + '</b></div>' +
      '</div>' +
      '<p class="adv-notefirst">挂接率 <b>' + (s.rate == null ? '—' : U.num(s.rate, 1) + '%') + '</b>' +
      '　·　还有 <b>' + list.length + '</b> 笔流水没认到单据上' +
      (one.left > 0 ? '，合计 ' + moneyFmt(one.left) : '') + '。</p>' +
      (plan && (plan.count || plan.skipCount)
        ? '<p class="cl-auto-line">' +
          (plan.count
            ? '能自动认领 <b>' + plan.count + '</b> 笔（合计 <b>' + moneyFmt(plan.total) + '</b>），因为它们「流水里出现了对方名字」或「金额一分不差」。'
            : '这次没有能自动认领的流水。') +
          (plan.skipCount ? '剩下的 <b>' + plan.skipCount + '</b> 笔证据不够，得自己挑。' : '') +
          (habits.length ? '　你已经教过它 <b>' + habits.length + '</b> 种写法（点右下「认领习惯」可查可删）。' : '') +
          '</p>'
        : '') +
      (list.length
        ? '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>日期</th><th>摘要</th><th>方向</th>' +
          '<th class="num">金额</th><th class="num">已认</th><th class="num">未认</th><th></th></tr></thead><tbody>' +
          rows + '</tbody></table></div>'
        : '<p class="me-hint">这个月的流水都挂到单据上了 —— 收的每一笔都知道是哪张单收的，付的每一笔都知道付的是哪张单。</p>') +
      '<p class="adv-note">' +
      '<b>认领不新建记录，也不动现金。</b>它只是把「这笔钱」和「这张单」对上：认下来的金额会从应收/应付的未结余额里扣掉，' +
      '和收款单冲销是同一件事，只是入口从「单据」换成了「真实的钱」。<br>' +
      '<b>为什么值得做：</b>不挂的话，应收余额永远只能靠收款单冲，而收款单跟真实流水没关系 —— ' +
      '于是「赚了多少」和「卡里多了多少」永远对不上，也说不出这钱到底是谁给的。<br>' +
      '<b>对不上就别硬认。</b>候选单据里只有「流水里出现了对方名字」或「金额对得上」的才算推荐，其余只作参考。' +
      '</p>';
    var mask = modal({
      eyebrow: '台账', title: '流水认领单据',
      sub: U.mLabel(ST.month) + ' · 把真实的收付挂到具体的单上',
      size: 'wide', body: body,
      footer: (plan && plan.count ? '<button class="btn primary" id="clAuto">自动认领 ' + plan.count + ' 笔</button>' : '') +
        (habits.length ? '<button class="btn ghost" id="clHabits">认领习惯（' + habits.length + ' 条）</button>' : '') +
        '<button class="btn ghost" data-close>关闭</button>'
    });
    var habitBtn = mask.querySelector('#clHabits');
    if (habitBtn) {
      habitBtn.addEventListener('click', function () {
        closeModal(mask);
        setTimeout(function () { openHabits(dir); }, 40);
      });
    }
    var autoBtn = mask.querySelector('#clAuto');
    if (autoBtn) {
      autoBtn.addEventListener('click', function () {
        closeModal(mask);
        setTimeout(function () { openClaimAuto(dir); }, 40);
      });
    }
    Array.prototype.forEach.call(mask.querySelectorAll('[data-claim]'), function (b) {
      b.addEventListener('click', function () {
        var fid = b.getAttribute('data-claim');
        closeModal(mask);
        setTimeout(function () { openClaimPick(fid); }, 40);
      });
    });
    return mask;
  }
  function round2s(v) { return Math.round((+v || 0) * 100) / 100; }

  /* v48：认领习惯 —— 记住「这类摘要 → 这家」，可查可删 */
  function openHabits(dir) {
    var hs = FB.claimHabits();
    var rows = hs.map(function (x) {
      return '<tr>' +
        '<td>' + esc(x.title || x.key) + '</td>' +
        '<td>' + esc(x.party) + ' <span class="dim">' + (x.kind === 'out' ? '付' : '收') + '</span></td>' +
        '<td class="num">' + x.count + ' 次</td>' +
        '<td class="dim">' + esc(String(x.at || '').slice(0, 10)) + '</td>' +
        '<td><button class="btn ghost sm" data-habdel="' + esc(x.key) + '">忘记</button></td>' +
        '</tr>';
    }).join('');
    var body = (hs.length
      ? '<p class="adv-notefirst">这些是你在认领时「教」给系统的对应关系：同一类摘要下次会自动排到第一位。<b>它只影响排序和提示，不会替你认定</b> —— 金额、月份仍然要对得上才进自动认领。</p>' +
        '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr>' +
        '<th>流水摘要写法</th><th>认给谁</th><th class="num">认过</th><th>最近一次</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p class="me-hint">还没有习惯。等你手工认领过几次，系统会自动记住「这类摘要 → 这家」，下次优先推荐。</p>') +
      '<p class="adv-note">' +
      '<b>为什么要有这个东西：</b>真实流水的摘要经常只写「经营回款」「服务回款」，没有客户名 —— 系统没有证据说这钱是谁给的。' +
      '但你认过一次之后，这个对应关系就是你给的证据。<br>' +
      '<b>忘记它会怎样：</b>只是不再优先推荐，已经认好的单据、流水一条都不会动。<br>' +
      '<b>想让它更准：</b>录流水时把客户名写进摘要（比如「收 华东商贸 货款」），系统就能直接按名字认，不依赖习惯。' +
      '</p>';
    var mask = modal({
      eyebrow: '台账', title: '认领习惯',
      sub: '同一类摘要认过一次，下次优先推荐同一家',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-habdel]'), function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-habdel');
        if (!window.confirm('忘记这条习惯？只是不再优先推荐，已经认好的单据不会动。')) return;
        var r = FB.forgetHabit(key);
        if (r.ok) { toast('已忘记：' + r.title + ' → ' + r.party, 'ok'); closeModal(mask); setTimeout(function () { openHabits(dir); }, 60); }
        else toast(r.msg || '删除失败', 'err');
      });
    });
    return mask;
  }

  /* v47：自动认领的预演页 —— 先把「能自动认的」摊开给人看，点一下才真的认 */
  function openClaimAuto(dir) {
    var plan = FB.claimPlan(ST.month, { dir: dir || '' });
    if (!plan.items.length) { toast('这次没有能自动认领的流水', 'warn'); return; }
    var rows = plan.items.map(function (x) {
      return '<tr>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td>' + esc(x.docParty || '（没写对方）') + '<span class="dim"> · ' + esc(x.docDate || '') + '</span></td>' +
        '<td class="num">' + moneyFmt(x.docOpen) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.take) + '</td>' +
        '<td>' + (x.habit ? '<span class="cl-why habit">按上次认法</span>'
          : (x.conf === 'high' ? '<span class="cl-why">名字 + 金额</span>' : '<span class="cl-why">金额一分不差</span>')) + '</td>' +
        '</tr>';
    }).join('');
    var skip = plan.skipped.slice(0, 8).map(function (x) {
      return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.title || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td><td class="dim">' + esc(x.why) + '</td></tr>';
    }).join('');
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><span>能自动认领</span><b>' + plan.count + ' 笔</b></div>' +
      '<div class="rc-cell"><span>合计金额</span><b>' + moneyFmt(plan.total) + '</b></div>' +
      '<div class="rc-cell"><span>证据最硬的</span><b>' + plan.high + ' 笔</b></div>' +
      '</div>' +
      '<p class="adv-notefirst">下面是系统自己配出来的，<b>认之前请看一眼</b>。规则很保守：只有「流水摘要里出现对方名字」或「金额一分不差」才会放进来；' +
      '同一个分数有多张单一样可疑的，一律不猜，留给下面那张表。</p>' +
      '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr>' +
      '<th>流水日期</th><th>摘要</th><th class="num">流水金额</th><th>认到这张单</th>' +
      '<th class="num">单据未结</th><th class="num">认领金额</th><th>依据</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (plan.skipCount
        ? '<p class="ag-title mt">没自动认的（' + plan.skipCount + ' 笔，证据不够）</p>' +
          '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr>' +
          '<th>流水日期</th><th>摘要</th><th class="num">金额</th><th>为什么没认</th></tr></thead><tbody>' + skip + '</tbody></table></div>' +
          (plan.skipCount > 8 ? '<p class="rpt-note-s">只列了前 8 笔。</p>' : '')
        : '') +
      '<p class="adv-note">' +
      '<b>这一下会改动 ' + plan.count + ' 张单的未结余额和 ' + plan.count + ' 笔流水的认领关系。</b>' +
      '想反悔不用一笔笔退：认完按一次 <b>Ctrl+Z</b> 整批退回去（批量认领只占一条撤销记录）。<br>' +
      '<b>金额按小的那个算：</b>流水剩 ¥100、单据未结 ¥80，就认 ¥80，流水还能接着认别的单。' +
      '</p>';
    var mask = modal({
      eyebrow: '台账', title: '自动认领 · 认之前看一眼',
      sub: U.mLabel(ST.month) + ' · 只有名字或金额对得上才会放进来',
      size: 'wide', body: body,
      footer: '<button class="btn primary" id="clGoAll">全部认领（' + plan.count + ' 笔）</button>' +
        (plan.high > 0 && plan.high < plan.count ? '<button class="btn ghost" id="clGoHigh">只认证据最硬的 ' + plan.high + ' 笔</button>' : '') +
        '<button class="btn ghost" data-close>先不认</button>'
    });
    function apply(items) {
      var r = FB.claimApplyMany(items);
      closeModal(mask);
      if (!r.ok) { toast((r.failed && r.failed[0] && r.failed[0].msg) || '一笔都没认上', 'err'); return; }
      toast('已认领 ' + r.count + ' 笔，合计 ' + moneyFmt(r.total) +
        (r.failed && r.failed.length ? '；' + r.failed.length + ' 笔没认上' : '') +
        '（Ctrl+Z 可整批退回）', 'ok');
      ST.fileGc = ST.fileGc || 0;
      setTimeout(function () { render(); openClaims(dir); }, 120);
    }
    mask.querySelector('#clGoAll').addEventListener('click', function () { apply(plan.items); });
    var hi = mask.querySelector('#clGoHigh');
    if (hi) hi.addEventListener('click', function () {
      apply(plan.items.filter(function (x) { return x.conf === 'high'; }));
    });
    return mask;
  }

  function openClaimPick(flowId) {
    var t = FB.claimTargets(flowId);
    if (!t.ok) { toast(t.msg || '这笔流水找不到了', 'err'); return; }
    var isPay = t.kind === 'payable';
    var f = (FB.records('fund') || []).filter(function (x) { return x.id === flowId; })[0] || {};
    var fc = FB.flowClaims(f);
    var hb48 = null;
    try { hb48 = FB.claimHabitOf(f.title); } catch (e) { hb48 = null; }
    var left = t.left;
    var docWord = isPay ? '应付单' : '应收单';
    var head = '<div class="cl-flow">' +
      '<span class="cl-d">' + esc(t.flow.date || '') + '</span>' +
      '<b>' + esc(t.flow.title || '') + '</b>' +
      '<span class="cl-dir ' + (isPay ? 'out' : 'in') + '">' + (isPay ? '付出' : '收到') + '</span>' +
      '<span class="cl-amt">' + moneyFmt(t.flow.amount) + '</span>' +
      '</div>' +
      '<p class="adv-notefirst">这笔流水还剩 <b>' + moneyFmt(left) + '</b> 没认领' +
      (fc.list.length ? '（已认领 ' + fc.list.length + ' 笔，合计 ' + moneyFmt(fc.sum) + '）' : '') + '。</p>' +
      (hb48 ? '<p class="cl-habit">上次你把「' + esc(hb48.title) + '」这类摘要认给了 <b>' + esc(hb48.party) + '</b>（认过 ' + hb48.count + ' 次），所以那家排在第一位。</p>' : '');

    var claimRows = fc.list.map(function (c) {
      var d = (FB.records(c.kind) || []).filter(function (x) { return x.id === c.id; })[0] || {};
      return '<tr><td>' + esc(String(c.at || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(partyOfRec(d) || c.id) + '</td>' +
        '<td class="num">' + moneyFmt(c.amount) + '</td>' +
        '<td><button class="btn ghost sm" data-unclaim="' + esc(c.id) + '" data-kind="' + esc(c.kind) + '">撤销</button></td></tr>';
    }).join('');

    var cand = t.list.map(function (x, i) {
      var def = Math.min(left, x.open);
      return '<tr>' +
        '<td>' + esc(x.party || '—') + '</td>' +
        '<td>' + esc(x.date || '') + (x.dueDate ? '<span class="dim"> 到期 ' + esc(x.dueDate) + '</span>' : '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.open) + '</td>' +
        '<td class="dim">' + x.why.map(function (w) { return '<span class="cl-why">' + esc(w) + '</span>'; }).join('') + '</td>' +
        '<td><input class="inp cl-amt-inp" id="cla_' + i + '" type="text" value="' + def + '"></td>' +
        '<td><button class="btn sm" data-docclaim="' + esc(x.id) + '" data-inp="cla_' + i + '">认领</button></td>' +
        '</tr>';
    }).join('');

    var weak = (t.weak || []).map(function (x) {
      var def = Math.min(left, x.open);
      return '<tr>' +
        '<td>' + esc(x.party || '—') + '</td>' +
        '<td>' + esc(x.date || '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num">' + moneyFmt(x.open) + '<input type="hidden" id="claw_' + esc(x.id) + '" value="' + def + '"></td>' +
        '<td><button class="btn ghost sm" data-docclaim="' + esc(x.id) + '" data-inp="claw_' + esc(x.id) + '">认领</button></td>' +
        '</tr>';
    }).join('');

    // v46：这笔钱压根没有对应的单（预收/预付）时，给它一个正经的去处
    var ppTag = (FB.prepaidTagOf && FB.prepaidTagOf(f)) || '';
    var ppKind = isPay ? 'pfd' : 'adv';
    var ppName = isPay ? '预付' : '预收';
    var ppBlock = (left > 0.005)
      ? '<div class="pp-box">' + (ppTag
          ? '<b>这笔已记成' + (ppTag === 'adv' ? '预收款项' : '预付账款') + '</b>：钱' + (isPay ? '付' : '收') + '了、单还没开，先挂在' +
            (ppTag === 'adv' ? '负债（欠客户货）' : '资产（等着收货/服务）') + '上。等单子录进来，直接在上面认领，标记会自动去掉。' +
            '<button class="btn ghost sm" data-ppclear="1">取消' + ppName + '标记</button>'
          : '<b>这笔钱没有对应的单？</b>把它记成' + ppName + '，资产负债表上就会' +
            (isPay ? '多一行「预付账款」（资产）' : '多一行「预收款项」（负债）') +
            '，「钱在哪」也不会再显示成一笔没有出处的现金。' +
            '<button class="btn sm" data-ppmark="' + ppKind + '">记成' + ppName + '</button>') +
        '</div>'
      : '';

    var body = head + ppBlock +
      (fc.list.length
        ? '<div class="rpt-head mt"><h3>这笔流水已经认过的</h3><span>认错了点「撤销」，未结余额会还回去</span></div>' +
          '<div class="preview-table"><table class="data compact"><thead><tr><th>认领时间</th><th>单据对方</th><th class="num">金额</th><th></th></tr></thead><tbody>' +
          claimRows + '</tbody></table></div>'
        : '') +
      (t.list.length
        ? '<div class="rpt-head mt"><h3>对得上的' + docWord + '</h3><span>按名字 / 金额匹配，越靠前越可信</span></div>' +
          '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>对方</th><th>单据日期</th>' +
          '<th class="num">单据金额</th><th class="num">未结</th><th>为什么推荐</th><th class="num">认领金额</th><th></th></tr></thead><tbody>' +
          cand + '</tbody></table></div>'
        : '<p class="me-hint">没有<b>明确</b>对得上的' + docWord + '（名字或金额对得上才算）。可能是这笔钱还没开单（预收/预付），也可能是单子还没录进来。' +
          '另外，这笔流水的摘要里没有出现任何' + (isPay ? '供应商' : '客户') + '的名字 —— 记流水时把名字写进摘要有用，' +
          '比如「收 ' + (isPay ? '某供应商' : '某客户') + ' 货款」，系统就能自动认出是哪张单。</p>') +
      (weak
        ? '<div class="rpt-head mt"><h3>本月还没结的其他' + docWord + '（仅供参考）</h3><span>没有明确证据，认之前自己核一下</span></div>' +
          '<div class="preview-table cl-scroll"><table class="data compact"><thead><tr><th>对方</th><th>单据日期</th>' +
          '<th class="num">单据金额</th><th class="num">未结</th><th></th></tr></thead><tbody>' + weak + '</tbody></table></div>'
        : '') +
      '<p class="adv-note">认领金额默认取「流水剩余」和「单据未结」里小的那个，可以改小做部分认领。' +
      '认完这笔流水还有剩余，可以接着认到别的单上。<br>' +
      '整笔撤销用 Ctrl+Z（认领是一次两边同时改的操作，撤销也会两边一起退）。</p>';

    var mask = modal({
      eyebrow: '认领', title: '这笔钱认到哪张单上',
      sub: isPay ? '付款流水 → 应付单' : '收款流水 → 应收单',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-docclaim]'), function (b) {
      b.addEventListener('click', function () {
        var docId = b.getAttribute('data-docclaim');
        var inp = document.getElementById(b.getAttribute('data-inp'));
        var amt = inp ? numInput(inp.value) : null;
        if (amt != null && !isFinite(amt)) amt = null;
        var r = FB.claimFlow(flowId, t.kind, docId, amt == null ? null : amt);
        if (!r.ok) { toast(r.msg || '认领失败', 'err'); return; }
        toast('已认领 ' + moneyFmt(r.take) + (r.left > 0.005 ? '，这笔流水还剩 ' + moneyFmt(r.left) : '，这笔流水认完了'), 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-ppmark]'), function (b) {
      b.addEventListener('click', function () {
        var r = FB.markPrepaid(flowId, b.getAttribute('data-ppmark'), t.flow.title || '');
        if (!r.ok) { toast(r.msg || '操作失败', 'err'); return; }
        toast(r.already ? '本来就记成' + ppName + '了' : '已记成' + ppName, 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-ppclear]'), function (b) {
      b.addEventListener('click', function () {
        var r = FB.unmarkPrepaid(flowId);
        if (!r.ok) { toast(r.msg || '操作失败', 'err'); return; }
        toast('已取消' + ppName + '标记', 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-unclaim]'), function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('撤销这次认领？单据的未结余额会还回去。')) return;
        var r = FB.unclaimFlow(flowId, b.getAttribute('data-kind'), b.getAttribute('data-unclaim'));
        if (!r.ok) { toast(r.msg || '撤销失败', 'err'); return; }
        toast('已撤销认领 ' + moneyFmt(r.take), 'ok');
        closeModal(mask);
        setTimeout(function () { openClaimPick(flowId); }, 40);
      });
    });
    return mask;
  }
  function partyOfRec(r) { return FB.partyOf(r) || ''; }

  /* ---------------- 模态框 ---------------- */
  var modalStack = [];
  function modal(opts) {
    var mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML =
      '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' +
      '<header class="modal-head"><div>' +
      (opts.eyebrow ? '<div class="modal-eyebrow">' + esc(opts.eyebrow) + '</div>' : '') +
      '<h3>' + esc(opts.title) + '</h3>' +
      (opts.sub ? '<p class="modal-sub">' + esc(opts.sub) + '</p>' : '') +
      '</div><button class="x-btn" data-close aria-label="关闭">' +
      '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button></header>' +
      '<div class="modal-body">' + opts.body + '</div>' +
      (opts.footer === null ? '' : '<footer class="modal-foot">' + (opts.footer || '') + '</footer>') +
      '</div>';
    document.body.appendChild(mask);
    document.body.classList.add('modal-open');
    modalStack.push(mask);
    requestAnimationFrame(function () { mask.classList.add('on'); });

    mask.addEventListener('click', function (e) {
      if (e.target === mask || e.target.closest('[data-close]')) closeModal(mask);
    });
    // P3 无障碍：焦点圈定在弹窗内 + Esc 关闭（已全局）+ 关闭后焦点归还触发元素
    mask._prevFocus = document.activeElement;
    mask.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = Array.prototype.slice.call(mask.querySelectorAll(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      )).filter(function (el) { return el.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    if (opts.onMount) opts.onMount(mask);
    var f = $('.modal-body input, .modal-body select, .modal-body textarea', mask);
    if (f && opts.autofocus !== false) setTimeout(function () { try { f.focus(); } catch (e) { } }, 60);
    return mask;
  }
  function closeModal(which) {
    var m = which || modalStack[modalStack.length - 1];
    if (!m) return;
    modalStack = modalStack.filter(function (x) { return x !== m; });
    if (typeof m._onClose === 'function') { try { m._onClose(); } catch (e) { } }
    m.classList.remove('on');
    setTimeout(function () {
      m.remove();
      if (!modalStack.length) document.body.classList.remove('modal-open');
      if (m._prevFocus && m._prevFocus.focus) { try { m._prevFocus.focus(); } catch (e) { } }
    }, 160);
  }
  function modalBody(html) { return $('.modal-body', modalStack[modalStack.length - 1]).innerHTML = html; }
  function modalFoot(html) { return $('.modal-foot', modalStack[modalStack.length - 1]).innerHTML = html; }

  /* ---------------- 新手教程（小白也能看懂） ---------------- */
  var GUIDE = [
    {
      t: '它替你做的三件事',
      b: '<p class="gd-p">很多财务软件一上来就让你选会计科目、分清借贷方向。这个不用 —— 你只要回答「这笔钱是什么事」，剩下的它算。</p>' +
        '<ul class="gd-list">' +
        '<li><b>记账</b>：每笔钱的进出留一条记录 —— 谁、哪天、多少钱、干什么用的。</li>' +
        '<li><b>算账</b>：本月赚了多少、谁欠我钱、账上还剩多少，随时算好，不用自己拿计算器加。</li>' +
        '<li><b>出表</b>：利润表、资产负债表、现金流量表，点一下就有，而且能互相核对得上。</li>' +
        '</ul>' +
        '<div class="gd-tip">数据只存在这台电脑的浏览器里，不上传任何服务器。换电脑前记得导出备份（第八章）。</div>'
    },
    {
      t: '第一次用：10 分钟建自己的账',
      b: '<p class="gd-p">现在打开看到的是<b>演示数据</b>（2025 年 1 月到 2026 年 8 月，约 1,956 条），专门用来看功能长什么样。正式用之前，先做一次初始化：</p>' +
        '<ol class="gd-steps">' +
        '<li><b>填账套名</b>：公司名或「我的账本」，只影响显示。</li>' +
        '<li><b>选启用年月</b>：从哪个月开始记账。建议选本月，之前的账不用补。</li>' +
        '<li><b>填期初余额</b>：手上现金、银行卡余额、别人欠你的、你欠别人的。不清楚就先填 0，以后在「月结与期初余额」里随时能改。</li>' +
        '<li><b>选起步方式</b>：正式用选「清空演示数据」；想先玩两天就保留。</li>' +
        '</ol>' +
        '<div class="gd-tip">清空只删业务记录，字段、部门、业务维度、常用模板这些设置都会留着。</div>' +
        '<div class="gd-foot"><span class="gd-pos">准备好了就点这里</span><button class="btn primary" data-goto="initBook">打开初始化账套</button></div>'
    },
    {
      t: '日常只做四件事',
      b: '<p class="gd-p">15 个模块听着多，日常其实只用四个。按「钱发生的那一刻」挑一个录进去就行：</p>' +
        '<table class="gd-table"><thead><tr><th>发生了什么</th><th>记在哪个模块</th></tr></thead><tbody>' +
        '<tr><td>签了合同 / 开了发票，钱还没到</td><td>收入管理</td></tr>' +
        '<tr><td>客户把钱打过来了</td><td>应收催收（收款单）</td></tr>' +
        '<tr><td>欠供应商的钱，或者要付出去</td><td>应付账款</td></tr>' +
        '<tr><td>报销、房租水电、日常开销</td><td>费用报销</td></tr>' +
        '<tr><td>银行流水、账户之间互转</td><td>资金管理</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-warn"><b>一条铁律：一笔业务只录一次。</b>收到钱只录收款单，系统会自动把对应的应收冲掉；不要再去收入管理里改「回款金额」——那个数字现在是系统算的，改不了。</div>' +
        '<p class="gd-p"><b>举个例子：</b>8 月 12 日卖给华东商贸 12.6 万，约定 30 天账期。</p>' +
        '<ul class="gd-list"><li>8/12 → 收入管理 新增一条，金额 126000，状态「处理中」。</li>' +
        '<li>9/10 收到钱 → 应收催收 新增一条收款单，金额 126000，客户填「华东商贸」。</li>' +
        '<li>保存后系统提示「已自动冲销应收 1 笔」—— 那条应收的未收余额就变成 0 了。</li></ul>'
    },
    {
      t: '客户付款对不上单子怎么办',
      b: '<p class="gd-p">小公司的钱经常<b>不是一对一</b>：A 打来的钱其实是 B 的货款，一笔钱分着冲三张单，供应商付了 8 万只认 7 万 9 千 8（抹零、取整、含税不含税）。这几件事都有专门的地方做，不用自己凑。</p>' +
        '<table class="gd-table"><thead><tr><th>实际发生了什么</th><th>用哪里</th></tr></thead><tbody>' +
        '<tr><td>一笔钱要冲好几张单，或者 A 付的是 B 的货款</td><td>应收/应付 →「逐笔收付」</td></tr>' +
        '<tr><td>A 欠我 10 万、我也欠 A 8 万，说好抵掉</td><td>应收/应付 →「应收应付互抵」</td></tr>' +
        '<tr><td>客户少付几十上百块，抹零了</td><td>逐笔收付里勾「整户结清后自动冲平」</td></tr>' +
        '<tr><td>一次录十几笔收付款</td><td>逐笔收付 —— 从 Excel 直接粘进去</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-warn"><b>指单据不是猜日期。</b>「指定单据」那一列留空，它就按同户最早的单自动冲；填了单据号，就只冲你指的那几张。指错了它会停下来告诉你，不会顺手把钱冲到别的单上。</div>' +
        '<p class="gd-p"><b>抹零不用手工调。</b>整户结清后剩下的小尾巴（比如 12556 收到 12000），勾了「自动冲平」就记成营业外收支 —— 少收记支出、少付记收入，方向是它自己判的。差额占单据比例太大（超过上限）时会拦下来问，不会悄悄抹掉。</p>' +
        '<div class="gd-tip">「有票账户」和「现金」是两条线：G 银行这类有票账户进对账与票账对照；N 银行 + 微信当现金零钱箱，只记收支。在「账套设置 → 账户档案」里分。</div>'
    },
    {
      t: '月底 20 分钟收尾',
      b: '<p class="gd-p">月底要做的事排成了 8 步，在「月结向导」里一步一步走，每步都会告诉你还差什么：</p>' +
        '<ol class="gd-steps"><li>补齐本月单据（收入 / 应付 / 报销有没有漏）</li><li>银行对账（还有几笔未达账项）</li>' +
        '<li>发票核对（开了多少票、对上收入没有）</li><li>成本分摊（归集了多少、还剩多少没摊）</li>' +
        '<li>工资录入</li><li>三大报表是否平衡</li><li>数据勾稽是否全绿</li><li>关闭本月账目</li></ol>' +
        '<div class="gd-tip">绿色＝已就绪，橙色＝要你自己判断（比如成本还剩 2 万没摊，可能是有意的），红色＝确实缺东西。关账只是打标记，随时能重开。</div>' +
        '<div class="gd-foot"><span class="gd-pos">现在就可以试试</span><button class="btn ghost" data-goto="wizard">打开月结向导</button></div>'
    },
    {
      t: '报表怎么看',
      b: '<p class="gd-p">「三大财务报表」一个弹窗看全，切月份就换数：</p>' +
        '<ul class="gd-list">' +
        '<li><b>利润表</b>：收入 − 成本 = 毛利，再减费用、工资、税金 = 营业利润，扣所得税就是净利润。上方可切 <b>本月 / 本季 / 本年累计</b> —— 报税、看年报用「本年累计」。</li>' +
        '<li><b>资产负债表</b>：左边是资产（现金、应收、设备），右边是欠别人的和真正属于股东的。底下一行会自动校验「资产 = 负债 + 权益」，不平会变红。</li>' +
        '<li><b>现金流量表</b>：钱从哪来、到哪去，分经营、投资、筹资三段。三段净额加起来一定等于账上余额的变化。</li>' +
        '</ul>' +
        '<div class="gd-tip">年末想分清「今年赚的」和「以前年度剩的」，在「月结与期初余额 → 年末结转」点一下，把本年利润转进未分配利润，随时能撤销。</div>' +
        '<div class="gd-foot"><span class="gd-pos">看你现在这套账</span><button class="btn ghost" data-goto="reports">打开三大报表</button></div>'
    },
    {
      t: '数字对不上怎么办',
      b: '<p class="gd-p">最怕的是「账不对但不知道哪不对」。「数据勾稽校验」一屏列 22 项，分三组逐项告诉你对不对：</p>' +
        '<ul class="gd-list"><li><b>跨模块核对 11 项</b>：应收余额 ↔ 明细未收合计、资金余额 ↔ 上月余额 + 本月净流量、发票票面与税额是否相符、收入回款 ↔ 收款单分摊、收款冲销两头是否一致、税种能否归类、自动生成的资金流水是否还有对应单据…</li>' +
        '<li><b>提示项 2 项</b>：权益可推导性（差额来自「损益没和往来/资金联动」，属管理口径）、间接法核对（经营现金净额 ↔ 净利润 + 折旧 − 应收增加 + 应付增加）</li>' +
        '<li><b>定义性恒等 9 项</b>：资产 = 负债 + 权益、现金三段净额 = 净增加这类表内算术，永远成立，列出来只是让你确认口径</li></ul>' +
        '<div class="gd-tip">红的点进去看那行右侧的说明，通常一句话就指出该去哪个模块改；「处理：」那行给的是具体操作。跨模块核对全绿说明这套账内部自洽。</div>' +
        '<div class="gd-foot"><span class="gd-pos">看看当前月份</span><button class="btn ghost" data-goto="reconcile">打开勾稽校验</button></div>'
    },
    {
      t: '钱不够、账收不回',
      b: '<ul class="gd-list">' +
        '<li><b>现金预测</b>：按已知的应收应付推算未来几个月的现金余额，提前看到哪个月会紧张。</li>' +
        '<li><b>应收催收</b>：按账龄分档（30 天内 / 31–60 / 61–90 / 90 天以上），谁欠得久一眼看出来；一屏可做批量回款。</li>' +
        '<li><b>预算管理</b>：执行率超 100% 的科目自动标红，弹出预警。</li>' +
        '<li><b>数据体检</b>（勾稽弹窗底部）：扫全库找重复录入、日期异常、不该为负的数字。</li>' +
        '</ul>' +
        '<div class="gd-tip">这些都不用你算，页面一打开就是算好的。</div>'
    },
    {
      t: '数据安全：别把账弄丢',
      b: '<ul class="gd-list">' +
        '<li><b>自动保存</b>：每次改完 0.3 秒自动存进浏览器，右上角会显示「数据已保存」。</li>' +
        '<li><b>手动保存</b>：Ctrl / ⌘ + S。</li>' +
        '<li><b>备份</b>：侧栏「数据备份与恢复 → 完整备份」，导出一个 JSON 文件。建议每月底存一份到网盘。</li>' +
        '<li><b>换电脑 / 换浏览器</b>：在新机器上打开同一个文件，用「从备份恢复」导入那个 JSON。</li>' +
        '<li><b>两个标签页</b>：同时开着也没事，一边改了另一边会自动同步并提示。</li>' +
        '</ul>' +
        '<div class="gd-warn">在线版（https://cw.1211.cc.cd/）和本地文件是<b>两套独立的数据</b> —— 浏览器按来源隔离存储。要搬家就用 JSON 备份倒一次。</div>' +
        '<div class="gd-foot"><span class="gd-pos">现在就备份一份</span><button class="btn ghost" data-goto="backup">打开备份</button></div>'
    }
  ];

  function openGuide(idx) {
    var cur = Math.max(0, Math.min(GUIDE.length - 1, idx || 0));
    var body = '<div class="gd">' +
      '<div class="gd-nav">' + GUIDE.map(function (g, i) {
        return '<button class="gd-tab' + (i === cur ? ' on' : '') + '" data-gd="' + i + '">' +
          '<span class="gd-no">' + (i + 1) + '</span><span class="gd-tt">' + esc(g.t) + '</span></button>';
      }).join('') + '</div>' +
      '<div class="gd-main" id="gdMain"></div></div>';

    var mask = modal({
      eyebrow: '3 分钟上手',
      title: '新手教程',
      sub: '不用懂会计也能用；按顺序看一遍，或者直接跳到你关心的那一章',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-gd="prev">上一章</button>' +
        '<button class="btn ghost" data-gd="next">下一章</button>' +
        '<button class="btn primary" id="gdDone">知道了，开始记账</button>'
    });

    function paint(i) {
      cur = Math.max(0, Math.min(GUIDE.length - 1, i));
      $$('.gd-tab', mask).forEach(function (b, j) { b.classList.toggle('on', j === cur); });
      var g = GUIDE[cur];
      var html = '<div class="gd-h"><span class="gd-badge">' + (cur + 1) + '</span><h4>' + esc(g.t) + '</h4></div>' + g.b;
      if (g.b.indexOf('gd-foot') < 0) html += '<div class="gd-foot"><span class="gd-pos">第 ' + (cur + 1) + ' / ' + GUIDE.length + ' 章</span></div>';
      var main = $('#gdMain', mask);
      main.innerHTML = html;
      main.scrollTop = 0;
    }
    paint(cur);

    mask.addEventListener('click', function (e) {
      var t = e.target.closest('[data-gd]');
      if (t) {
        var v = t.getAttribute('data-gd');
        if (v === 'prev') paint(cur - 1);
        else if (v === 'next') paint(cur + 1);
        else paint(+v);
        return;
      }
      if (e.target.closest('#gdDone')) {
        FB.setSettings({ guideSeen: true });
        closeModal(mask);
        render();
        toast('教程看完了。下一步：初始化账套，把演示数据换成你自己的账', 'ok');
        return;
      }
      var g2 = e.target.closest('[data-goto]');
      if (g2) {
        FB.setSettings({ guideSeen: true });
        var k = g2.getAttribute('data-goto');
        closeModal(mask);
        if (k === 'initBook') openInit();
        else if (k === 'backup') openBackup();
        else if (k === 'reports') openReports();
        else if (k === 'wizard') openWizard();
        else if (k === 'reconcile') openReconcile();
        else go(k);
      }
    });
    return mask;
  }

  /* ---------------- 初始化账套 ---------------- */
  function openInit() {
    var info = FB.bookInfo(), op0 = FB.opening(), s = FB.settings();
    // 演示账套默认「本月」开始（别把 2025-01 当成用户的建账月）；自建账套沿用已设定的启用月
    var _now = new Date();
    var nowM = _now.getFullYear() + '-' + ('0' + (_now.getMonth() + 1)).slice(-2);
    var startDef = info.demo ? nowM : (/^\d{4}-\d{2}$/.test(info.start) ? info.start : nowM);
    // v66：演示账套的期初是编的（27 万现金 / 76 万应收 / 520 万设备），
    // 建新账套时绝不能拿来当默认值——否则用户不填就默默背上一套假期初。
    var op = info.demo ? { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 } : op0;

    function numRow(id, label, v, hint) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label>' +
        '<input class="inp num" id="' + id + '" type="number" step="0.01" value="' + (v == null ? 0 : v) + '">' +
        (hint ? '<span class="fhint">' + esc(hint) + '</span>' : '') + '</div>';
    }

    var body =
      '<div class="init-steps">' + ['账套信息', '期初余额', '起步方式'].map(function (t, i) {
        return '<span class="is' + (i === 0 ? ' on' : '') + '" data-is="' + i + '"><i>' + (i + 1) + '</i>' + t + '</span>';
      }).join('') + '</div>' +

      '<div class="init-pane on" data-ip="0">' +
        '<p class="gd-p">给自己的账本起个名字，选从哪个月开始记。以后随时可以在「月结与期初余额」里改。</p>' +
        '<div class="init-grid">' +
          '<div class="field"><label for="ibName">账套名称</label><input class="inp" id="ibName" value="' + esc(info.name || '我的公司') + '" placeholder="例如：华东贸易有限公司"></div>' +
          '<div class="field"><label for="ibStart">启用年月</label><input class="inp" id="ibStart" type="month" value="' + esc(startDef) + '"><span class="fhint">从这个月开始记账，之前的空月份不再显示</span></div>' +
          '<div class="field"><label for="ibTitle">系统标题</label><input class="inp" id="ibTitle" value="' + esc(s.title || '财务工作台') + '"></div>' +
          '<div class="field"><label for="ibSub">标题下方说明</label><input class="inp" id="ibSub" value="' + esc(s.subtitle || '') + '"></div>' +
        '</div>' +
      '</div>' +

      '<div class="init-pane" data-ip="1">' +
        '<p class="gd-p">建账那天账上有什么？<b>不清楚就先都填 0</b>，以后在「月结与期初余额」随时能改，改完所有月份自动重算。</p>' +
        '<div class="init-grid">' +
          (info.demo ? '<div class="gd-warn">当前是演示账套，下面的期初已按 0 预填（演示数据不会带进你的新账套）。</div>' : '') +
          numRow('ibMoney', '货币资金（现金 + 银行卡）', op.cash, '建账那天账上实际有多少钱，两样加一起填') +
          numRow('ibRecv', '别人欠你的（应收）', op.receivable, '已经开了票 / 交了货，钱还没到') +
          numRow('ibPay', '你欠别人的（应付）', op.payable, '已经收到货 / 服务，钱还没付') +
          numRow('ibOrig', '设备等固定资产原值', op.assetOrig, '设备、车、装修的买入价合计') +
          numRow('ibDep', '累计已折旧', op.assetDep, '这些资产已经折旧掉多少，不清楚填 0') +
          numRow('ibEquity', '股东实际投入（实收资本）', (FB.db.reports && FB.db.reports.equity) || 0, '股东真金白银投进来的钱') +
          numRow('ibTax', '所得税率 (%)', Math.round(((FB.db.reports && FB.db.reports.taxRate) || 0.25) * 100), '小微企业常用 5 或 25') +
        '</div>' +
        '<div class="gd-tip" id="ibCheck"></div>' +
        '<div class="gd-tip">填「应收 / 应付」会自动生成两张期初挂账单据，资产负债表上看得见，以后收款也能自动冲掉。</div>' +
        '<div class="init-foot-note"><button class="btn ghost sm" id="ibOpTpl">期初用模板导入（货币资金 / 应收 / 应付 / 固定资产一次导完）</button></div>' +
      '</div>' +

      '<div class="init-pane" data-ip="2">' +
        '<p class="gd-p">现在这套账里有 <b>' + info.records + '</b> 条演示记录。要怎么处理？</p>' +
        '<label class="pick"><input type="radio" name="ibMode" value="blank" checked><span><b>清空演示数据，从零开始</b>' +
        '<i>推荐正式使用。业务记录清空，字段、部门、业务维度、常用模板保留。</i></span></label>' +
        '<label class="pick"><input type="radio" name="ibMode" value="keep"><span><b>先保留演示数据，熟悉一下</b>' +
        '<i>数据留着当样例。以后想清空，再点一次「初始化账套」就行。</i></span></label>' +
        '<div class="gd-warn">清空不可撤销。想稳妥，先点下面「先导出一份备份」再清。</div>' +
        '<div class="init-foot-note"><button class="btn ghost sm" data-goto="backup">先导出一份备份</button></div>' +
      '</div>';

    var mask = modal({
      eyebrow: '建账向导',
      title: '初始化账套',
      sub: '三步建好自己的账本，之后随时可以再改',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" id="ibPrev" disabled>上一步</button>' +
        '<button class="btn primary" id="ibNext">下一步</button>'
    });

    var step = 0;
    function show(i) {
      step = Math.max(0, Math.min(2, i));
      $$('.init-pane', mask).forEach(function (p, j) { p.classList.toggle('on', j === step); });
      $$('.init-steps .is', mask).forEach(function (p, j) { p.classList.toggle('on', j === step); });
      mask.querySelector('#ibPrev').disabled = step === 0;
      mask.querySelector('#ibNext').textContent = step === 2 ? '完成，开始记账' : '下一步';
      mask.querySelector('.modal-body').scrollTop = 0;
    }
    show(0);

    // 期初平衡提示：资产 − 负债 − 实收资本 的差额会进「以前年度未分配利润」，先让人看见
    function ibCheck() {
      var g = function (id) { return +mask.querySelector('#' + id).value || 0; };
      var assets = g('ibMoney') + g('ibRecv') + (g('ibOrig') - g('ibDep'));
      var diff = assets - g('ibPay') - g('ibEquity');
      var box = mask.querySelector('#ibCheck');
      if (!box) return;
      box.innerHTML = '期初资产 <b>' + U.money(assets) + '</b> = 负债 ' + U.money(g('ibPay')) +
        ' + 实收资本 ' + U.money(g('ibEquity')) +
        (Math.abs(diff) < 0.005
          ? ' —— <b>平的，可以直接下一步</b>'
          : ' + 差额 ' + U.money(diff) + '（会自动记成「以前年度未分配利润」，不影响使用）');
    }
    $$('.init-pane[data-ip="1"] input', mask).forEach(function (inp) { inp.addEventListener('input', ibCheck); });
    var ibOpBtn = mask.querySelector('#ibOpTpl');
    if (ibOpBtn) ibOpBtn.addEventListener('click', function () {
      // 导完把四个数字回填到向导里，让「期初平衡」提示马上跟着变
      openOpeningImport({ after: function (r) {
        var op2 = FB.opening();
        var set = function (id, v) { var el = mask.querySelector('#' + id); if (el) el.value = v; };
        set('ibMoney', op2.cash || 0); set('ibRecv', op2.receivable || 0); set('ibPay', op2.payable || 0);
        set('ibOrig', op2.assetOrig || 0); set('ibDep', op2.assetDep || 0);
        ibCheck();
        toast('期初已导入，四个数字已回填，确认无误继续下一步');
      } });
    });
    ibCheck();

    mask.querySelector('#ibPrev').addEventListener('click', function () { show(step - 1); });

    mask.querySelector('#ibNext').addEventListener('click', function () {
      if (step === 0) {
        var nm = mask.querySelector('#ibName').value.trim();
        var st = mask.querySelector('#ibStart').value;
        if (!nm) { toast('给账套起个名字吧', 'warn'); return; }
        if (!/^\d{4}-\d{2}$/.test(st)) { toast('启用年月格式不对', 'warn'); return; }
        show(1); return;
      }
      if (step === 1) { show(2); return; }

      // 完成
      var mode = (mask.querySelector('input[name="ibMode"]:checked') || {}).value || 'blank';
      if (mode === 'blank' && info.records > 0) {
        if (!window.confirm('将清空 ' + info.records + ' 条演示记录（不可撤销），确定继续？')) return;
      }
      var v = function (id) { return +mask.querySelector('#' + id).value || 0; };
      var patch = {
        name: mask.querySelector('#ibName').value.trim(),
        start: mask.querySelector('#ibStart').value,
        title: mask.querySelector('#ibTitle').value.trim(),
        subtitle: mask.querySelector('#ibSub').value.trim() || (mask.querySelector('#ibName').value.trim() + ' · 财务台账'),
        mode: mode,
        opening: {
          cash: v('ibMoney'), bank: v('ibMoney'), receivable: v('ibRecv'),
          payable: v('ibPay'), assetOrig: v('ibOrig'), assetDep: v('ibDep')
        },
        equity: v('ibEquity'),
        taxRate: v('ibTax') / 100
      };
      FB.initBook(patch);
      FB.setSettings({ guideSeen: true });
      ST.month = FB.latestMonth();
      ST.page = 1; ST.sel = {};
      closeModal(mask);
      renderNav();
      render();
      toast('账套「' + patch.name + '」已建好，从 ' + patch.start + ' 开始记账', 'ok');
    });

    mask.addEventListener('click', function (e) {
      var g = e.target.closest('[data-goto]');
      if (!g) return;
      closeModal(mask);
      openBackup();
    });
    return mask;
  }

  /* ---------------- 快捷键面板 ---------------- */
  function openShortcuts() {
    var rows = [
      ['Ctrl / ⌘ + S', '立即保存到本机'],
      ['Ctrl / ⌘ + Z', '撤销上一步（新增 / 编辑 / 删除 / 付款冲销）'],
      ['Ctrl / ⌘ + K', '命令面板：输功能名或记录关键词直接跳'],
      ['Ctrl / ⌘ + M', '选择月份'],
      ['Ctrl / ⌘ + Enter', '在弹窗里直接保存'],
      ['Alt + N', '在当前模块新增一条（连续录入从这里开始）'],
      ['Alt + Enter', '表单里「保存并继续」：上下文留着，只清事项和金额'],
      ['Alt + Q', '记一笔：收入 / 费用 / 收款 / 付款（手机上点右下角加号）'],
      ['?', '打开这个面板'],
      ['Esc', '关闭弹窗 / 侧栏'],
      ['双击表格行', '行内编辑该条记录']
    ];
    var body = '<div class="sc-list">' + rows.map(function (r) {
      return '<div class="sc-row"><kbd>' + esc(r[0]) + '</kbd><span>' + esc(r[1]) + '</span></div>';
    }).join('') + '</div>' +
      '<div class="gd-tip">手机上这些键用不了，直接点界面上的按钮就行。</div>';
    return modal({
      eyebrow: '效率', title: '键盘快捷键', sub: '记住三个就够用：保存、撤销、搜索',
      body: body, footer: '<button class="btn primary" data-close>知道了</button>'
    });
  }

  /* ---------------- 记录表单 ---------------- */
  function toggleSettle() {
    var on = !FB.autoSettle();
    FB.setAutoSettle(on);
    render();
    toast(on ? '已开启自动冲销：新增收款会自动冲减应收' : '已关闭自动冲销：收款不再自动冲减应收', on ? 'ok' : 'warn');
  }

  /* ---------------- 月结向导 ---------------- */
  /* 月份选择器：Ctrl/⌘+M 或点顶部月份也能开，一次跳很远不用连按箭头 */
  function openMonthPicker() {
    var years = {};
    FB.MONTHS.forEach(function (m) { (years[m.slice(0, 4)] = years[m.slice(0, 4)] || []).push(m); });
    var body = Object.keys(years).map(function (y) {
      return '<div class="mp-year"><div class="mp-y">' + y + ' 年</div><div class="mp-grid">' +
        years[y].map(function (m) {
          var n = +m.slice(5, 7);
          return '<button type="button" class="mp-m' + (m === ST.month ? ' on' : '') + '" data-mp="' + m + '">' + n + ' 月</button>';
        }).join('') + '</div></div>';
    }).join('');
    var mask = modal({
      eyebrow: '切换期间', title: '选择月份',
      sub: '共 ' + FB.MONTHS.length + ' 个月（' + FB.MONTHS[0] + ' 起）',
      body: '<div class="mp-wrap">' + body + '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-mp]'), function (b) {
      b.addEventListener('click', function () {
        ST.month = b.getAttribute('data-mp');
        ST.page = 1; ST.sel = {};
        closeModal(mask);
        render();
      });
    });
  }



  // v51：体检开药 —— 能一键做的直接做，要看的打开对应清单
  function ccDo(kind, m, mk) {
    if (kind === 'depreciate') {
      var p = FB.depreciationPending(m);
      if (!p.length) { toast('本月没有待提折旧了', 'ok'); closeModal(mk); openCloseCheck(m); return; }
      var amt = p.reduce(function (a, x) { return a + (+x.amount || 0); }, 0);
      if (!window.confirm('给 ' + p.length + ' 项资产计提本月折旧，合计 ¥' + U.num(amt) + '？\n（只增加折旧费用，不动现金；可 Ctrl+Z 撤销）')) return;
      var r = FB.runDepreciation(m);
      if (r && r.blocked === 'closed') { toast('这个月已关账，先解锁', 'warn'); return; }
      closeModal(mk);
      toast('已计提 ' + ((r.done || []).length) + ' 笔折旧，合计 ¥' + U.num(r.amount || amt) + '（Ctrl+Z 可撤销）', 'ok');
      render(); setTimeout(function () { openCloseCheck(m); }, 120);
      return;
    }
    if (kind === 'dunning') { closeModal(mk); openDunning(m); return; }
    if (kind === 'claim') { closeModal(mk); openClaimAuto(''); return; }
    if (kind === 'pnl') { closeModal(mk); openWizard(m); return; }
    if (kind === 'reconcile') { closeModal(mk); openReconcile(m); return; }
    if (kind === 'budget') { closeModal(mk); openBudgetAlert(m); return; }
    if (kind === 'prev') { closeModal(mk); openWizard(m); return; }
    closeModal(mk);
  }

  /* ---------------- v51：催收清单 ---------------- */
  // ===== v52：承诺回款 =====
  // 催收记录里写了「承诺 X 月 X 日还」，这里把这些承诺单独拉一张表：
  // 过了承诺日还没到账的排最前，方便今天就知道该找谁。
  // ===== v53：该催名单 =====
  // 逾期了、还一次没催过，或者催过但老久没动静 —— 这些客户不缺账龄分析，缺的是打一个电话。
  function openChase(month) {
    var m = ST.month;
    var ch, mk;
    try { ch = FB.chaseList(m); } catch (e) { toast('取该催名单失败：' + e.message, 'err'); return; }
    var rows = ch.list.map(function (x) {
      return '<tr class="dun-row ' + (x.level === 'bad' ? 'bad' : '') + '">' +
        '<td>' + esc(x.party) + '</td>' +
        '<td class="num">' + x.maxDays + ' 天</td>' +
        '<td class="num">' + moneyFmt(x.openAmt) + '</td>' +
        '<td>' + (x.rounds ? x.rounds + ' 次' : '<span class="dim">从没催过</span>') + '</td>' +
        '<td>' + (x.lastCollect ? esc(x.lastCollect) : '—') + '</td>' +
        '<td class="cc-td-note">' + esc(x.why) + '</td>' +
        '<td class="col-act">' +
          '<button class="btn sm" data-chchase="' + esc(x.arId) + '">记一次催收</button>' +
          '<button class="btn sm ghost" data-chstmt="' + esc(x.party) + '">对账单</button>' +
        '</td></tr>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">该开口催</div><div class="rc-v bad">' + ch.count + ' 家</div><div class="rc-s">' + moneyFmt(ch.amount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">一次都没催过</div><div class="rc-v">' + ch.never + ' 家</div><div class="rc-s">' + moneyFmt(ch.neverAmount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">催过但老久没动静</div><div class="rc-v">' + ch.stale + ' 家</div><div class="rc-s">' + moneyFmt(ch.staleAmount) + '</div></div>' +
    '</div>' +
    (ch.count ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>最久逾期</th><th>还欠</th><th>催过</th><th>上次催收</th><th>为什么该催</th><th style="width:190px">动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">没有该开口催的客户 —— 逾期的要么刚催过，要么还没有逾期。判定口径：逾期 ≥ ' + ch.gapDays + ' 天且一次没催过，或距上次催收已 ≥ ' + ch.gapDays + ' 天。</div>') +
    '<div class="rpt-note-s">判定口径：逾期 ≥ ' + ch.gapDays + ' 天且<b>一次都没催过</b>，或<b>距上次催收 ≥ ' + ch.gapDays + ' 天</b>。参照日 ' + esc(ch.asOf) + '。刚催过的客户不会出现在这里，避免天天被同一批人骚扰。</div>';
    mk = modal({
      eyebrow: '催收',
      title: '该催名单 · ' + U.mLabel(m),
      sub: '逾期够久、却一直没开口的客户：先打电话，再谈账龄',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-chchase]'), function (b) {
      b.addEventListener('click', function () {
        var r = FB.logDunning(b.getAttribute('data-chchase'), { month: ST.month });
        if (r && r.ok) {
          toast('已记一次催收（不动余额）', 'ok');
          closeModal(mk);
          setTimeout(function () { openChase(ST.month); }, 40);
        } else {
          toast((r && r.msg) || '记催收失败', 'err');
        }
      });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-chstmt]'), function (b) {
      b.addEventListener('click', function () { exportStatement('receivable', b.getAttribute('data-chstmt')); });
    });
  }

  // ===== v54：该付名单 =====
  // 应收那边追着别人要（该催名单）；应付这边反过来 —— 欠着的钱拖久了会被断供、涨价、扣信用。
  // 按供应商聚合，先说「先付谁」：逾期最久 → 快到期 → 金额大的。
  /* v67：收入 × 开票对照 —— 只对照，不回写。应收/收入以对账单为准，开票另做台账。 */
  function openBillCompare() {
    var m = ST.month;
    var b;
    try { b = FB.billVsRevenue(m); } catch (e) { toast('取对照失败：' + e.message, 'err'); return; }
    var rows = b.rows.map(function (o) {
      var cls = Math.abs(o.diff) < 0.005 ? 'ok' : (o.diff > 0 ? 'warn' : 'warn');
      var why = o.noBill ? '这家不开票，收入照常按对账单确认'
        : (Math.abs(o.diff) < 0.005 ? '开票与收入一致'
          : (o.diff > 0 ? '开票比确认收入多 ' + moneyFmt(o.diff) + '（预开票 / 上期收入本期开票）'
            : '还有 ' + moneyFmt(-o.diff) + ' 收入没开票'));
      return '<tr' + (o.noBill ? ' class="nb-row"' : '') + '>' +
        '<td>' + esc(o.party) + '</td>' +
        '<td class="num">' + moneyFmt(o.revAll != null ? o.revAll : o.rev) + '</td>' +
        '<td class="num">' + moneyFmt(o.billOut) + '</td>' +
        '<td class="num ' + (Math.abs(o.diff) < 0.005 || o.noBill ? '' : 'neg') + '">' + (o.diff > 0 ? '+' : '') + moneyFmt(o.diff) + '</td>' +
        '<td class="cc-td-note">' + why + '</td>' +
        '<td><label class="nb-cell"><input type="checkbox" data-nobill="' + esc(o.party) + '"' + (o.noBill ? ' checked' : '') + '> 不开票</label></td>' +
        '<td>' + (Math.abs(o.diff) > 0.005 ? '<button class="btn tiny ghost" data-pair="' + esc(o.party) + '">配票</button>' : '<span class="dim">已对平</span>') + '</td>' +
      '</tr>';
    }).join('');
    // v70：确认收入一律取不含税净额；不开票的收入单列，不和「应开票未开」混在一起
    var revAllIn = b.revAll + b.revNoBillAll;
    var ytd = { rev: 0, out: 0, noBill: 0 };
    try {
      (FB.MONTHS || []).forEach(function (mm) {
        if (mm.slice(0, 4) !== m.slice(0, 4) || mm > m) return;
        var one = FB.billVsRevenue(mm);
        ytd.rev += (one.revAll + one.revNoBillAll); ytd.out += one.outAll; ytd.noBill += one.revNoBillAll;
      });
    } catch (e) { }
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">确认收入（不含税）</div><div class="rc-v">' + moneyFmt(revAllIn) + '</div><div class="rc-s">' +
        (b.hasStmt ? '按月对账单「本期新增」' : '本月还没导对账单') +
        (b.revNoBillAll > 0.005 ? (' · 其中不开票 ' + moneyFmt(b.revNoBillAll) + ' / ' + b.noBillCnt + ' 户') : '') + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">销项票面合计</div><div class="rc-v">' + moneyFmt(b.outAll) + '</div><div class="rc-s">' + b.outCnt + ' 张销项票 · 不含税</div></div>' +
      '<div class="rc-cell"><div class="rc-k">应开票还没开</div><div class="rc-v">' + moneyFmt(b.uninvoiced) + '</div><div class="rc-s">' +
        (ytd.rev > 0.005 ? ('本年累计 收入 ' + moneyFmt(ytd.rev) + ' · 开票 ' + moneyFmt(ytd.out)) : '只算该开票的那部分') + '</div></div>' +
    '</div>' +
    '<div class="rpt-note-s">两边是<b>两套独立台账</b>：应收与收入一律按对账单录入（开不开票都算收入），开票只做票面 / 税额 / 进销项管理，两者<b>互不回写、互不冲销</b>。所以这里的差额不是错误，是「哪些收入开了票、哪些没开」的对照。</div>' +
    (b.rows.length ? ('<div class="preview-table pp-table"><table class="rpt"><thead><tr><th>客户</th><th class="num">对账单新增<br><i class="th-sub">不含税</i></th><th class="num">销项票面<br><i class="th-sub">不含税</i></th><th class="num">差额</th><th>说明</th><th>标记</th><th>配对</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">本月既没有对账单新增、也没有发票记录。先在「月度对账单」里导一行（期初 / 新增 / 已收 / 期末），或在发票页录几张票，这里就有对照了。</div>');
    var mk = modal({
      eyebrow: '发票', title: '收入 × 开票对照 · ' + U.mLabel(m),
      sub: '开票是独立台账，不回写收入；这里只把两边摆在一起看', size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" data-uninv>待开票清单</button>' +
        '<button class="btn" data-vatsheet>导出申报底稿</button>'
    });
    if (mk) {
      // v69：哪家不开票，就在这张表上勾，勾了就不算进「应开票还没开」
      Array.prototype.forEach.call(mk.querySelectorAll('[data-nobill]'), function (cb) {
        cb.addEventListener('change', function () {
          FB.setNoBill(cb.getAttribute('data-nobill'), cb.checked);
          toast(cb.checked ? '已标记「' + cb.getAttribute('data-nobill') + '」不开票' : '已取消不开票标记', 'ok');
          closeModal(mk);
          openBillCompare();
        });
      });
      Array.prototype.forEach.call(mk.querySelectorAll('[data-pair]'), function (bt) {
        bt.addEventListener('click', function () { openPairInvoice(bt.getAttribute('data-pair')); });
      });
      var ub = mk.querySelector('[data-uninv]');
      if (ub) ub.addEventListener('click', function () { closeModal(mk); openUninvoicedList(m); });
      var vb = mk.querySelector('[data-vatsheet]');
      if (vb) vb.addEventListener('click', function () { openVatSheet(); });
    }
    return mk;
  }

  /* v69：采购 × 进项票对照（应付侧的「收入 × 开票对照」）。
     应付以对账单为准，进项票另做台账；这里只把两边摆在一起，不回写任何东西。 */
  function openPayCompare() {
    var m = ST.month, b;
    try { b = FB.billVsPurchase(m); } catch (e) { toast('取对照失败：' + e.message, 'err'); return; }
    var rows = b.rows.map(function (o) {
      var why = Math.abs(o.diff) < 0.005 ? '采购与进项票一致'
        : (o.diff > 0 ? '进项票比采购多 ' + moneyFmt(o.diff) + '（可能含上期采购的票）'
          : '还有 ' + moneyFmt(-o.diff) + ' 采购没收到票');
      if (o.pending > 0.005) why += '；待认证税额 ' + moneyFmt(o.pending);
      return '<tr><td>' + esc(o.party) + '</td>' +
        '<td class="num">' + moneyFmt(o.pay) + '</td>' +
        '<td class="num">' + moneyFmt(o.billIn) + '</td>' +
        '<td class="num' + (Math.abs(o.diff) < 0.005 ? '' : ' neg') + '">' + (o.diff > 0 ? '+' : '') + moneyFmt(o.diff) + '</td>' +
        '<td class="cc-td-note">' + esc(why) + '</td>' +
        '<td><label class="nb-cell"><input type="checkbox" data-nobill="' + esc(o.party) + '"' + (o.noBill ? ' checked' : '') + '> 不开票</label></td></tr>';
    }).join('');
    var payAllIn = b.payAll + b.payNoBillAll;
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">采购（不含税）</div><div class="rc-v">' + moneyFmt(payAllIn) + '</div><div class="rc-s">' +
        (b.hasStmt ? '按月对账单「本期新增」' : '本月还没导应付对账单') +
        (b.payNoBillAll > 0.005 ? (' · 其中不开票 ' + moneyFmt(b.payNoBillAll)) : '') + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">进项票面合计</div><div class="rc-v">' + moneyFmt(b.inAll) + '</div><div class="rc-s">' + b.inCnt + ' 张进项票 · 不含税</div></div>' +
      '<div class="rc-cell"><div class="rc-k">其中待认证</div><div class="rc-v">' + moneyFmt(b.pendingAll) + '</div><div class="rc-s">' +
        (b.pendingAll > 0.005 ? '未认证的进项不能抵，认证后再改状态' : '进项票都已认证') + '</div></div>' +
    '</div>' +
    '<div class="rpt-note-s">应付与费用一律按对账单 / 单据录入，进项票只做票面与抵扣管理，两边<b>互不回写</b>。差额不是错误：正数是先收到票、后确认采购（或含上期采购的票），负数是采购了还没拿到票。</div>' +
    (b.rows.length ? ('<div class="preview-table pp-table"><table class="rpt"><thead><tr><th>供应商</th><th class="num">对账单新增<br><i class="th-sub">不含税</i></th><th class="num">进项票面<br><i class="th-sub">不含税</i></th><th class="num">差额</th><th>说明</th><th>标记</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">本月既没有应付对账单新增、也没有进项票。先在「月度对账单」里导一行，或在发票页录几张进项票，这里就有对照了。</div>');
    var mk2 = modal({
      eyebrow: '应付', title: '采购 × 进项对照 · ' + U.mLabel(m),
      sub: '进项票是独立台账，不回写应付；这里只把两边摆在一起看', size: 'wide',
      body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    if (mk2) {
      Array.prototype.forEach.call(mk2.querySelectorAll('[data-nobill]'), function (cb) {
        cb.addEventListener('change', function () {
          FB.setNoBill(cb.getAttribute('data-nobill'), cb.checked);
          toast(cb.checked ? '已标记「' + cb.getAttribute('data-nobill') + '」不开票（收据 / 白条采购）' : '已取消不开票标记', 'ok');
          closeModal(mk2);
          openPayCompare();
        });
      });
    }
  }

  /* v70：把一张发票挂到具体单据上（只记关联，不改金额、不冲销）。
     用途：跨月开票、一张票对应多笔业务时，能点开看清楚「这张票开的是哪一笔」。 */
  function openPairInvoice(party) {
    var m = ST.month;
    var invs = (FB.records('invoice') || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === m && FB.invoiceDir(r) !== 'in' && r.status !== '已作废';
    });
    var docs = (FB.records('income') || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === m && r.status !== '已作废';
    });
    if (!invs.length) { toast('本月还没有销项票，先录一张', 'info'); return; }
    var iopt = invs.map(function (r) {
      return '<option value="' + esc(r.id) + '">' + esc((r.invoiceNo || '未填票号') + ' · ' + (r.party || '未填客户') + ' · ' + moneyFmt(r.amount || 0) + (r.docRef ? ' · 已配对' : '')) + '</option>';
    }).join('');
    var dopt = '<option value="">（不挂单据）</option>' + docs.map(function (r) {
      return '<option value="' + esc(r.id) + '">' + esc((r.title || r.id) + ' · ' + (r.party || '') + ' · ' + moneyFmt(r.amount || 0)) + '</option>';
    }).join('');
    var mk = modal({
      eyebrow: '发票', title: '配票 · ' + (party || ''), sub: U.mLabel(m) + ' · 只记关联，不动金额',
      body: '<div class="fld"><label>发票</label><select class="inp" id="pairInv">' + iopt + '</select></div>' +
        '<div class="fld"><label>对应单据</label><select class="inp" id="pairDoc">' + dopt + '</select></div>' +
        '<p class="hint-s">跨月开票时，把票挂到它对应的那笔收入上，以后在发票详情里能直接看到。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="pairOk">保存</button>'
    });
    mk.querySelector('#pairOk').addEventListener('click', function () {
      var inv = mk.querySelector('#pairInv').value, doc = mk.querySelector('#pairDoc').value;
      var r = FB.linkInvoice(inv, doc);
      if (!r.ok) { toast(r.msg || '配对失败', 'err'); return; }
      closeModal(mk);
      toast(doc ? '已配对' : '已取消配对', 'ok');
    });
  }

  /* v69：增值税申报底稿（销项明细 / 进项明细 / 申报汇总）。
     会计拿去报税、代账拿去对票，都能直接用。 */
  function openVatSheet() {
    var m = ST.month, v;
    try { v = FB.vatSummary(m); } catch (e) { toast('取税务数据失败：' + e.message, 'err'); return; }
    if (!v.hasInvoice) { toast('本月还没有发票记录，先把销项 / 进项票录进来', 'info'); return; }
    var all = (FB.records('invoice') || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === m && r.status !== '已作废';
    });
    var out = all.filter(function (r) { return FB.invoiceDir(r) === 'out'; });
    var inp = all.filter(function (r) { return FB.invoiceDir(r) === 'in'; });
    var mk = modal({
      eyebrow: '税务', title: '申报底稿 · ' + U.mLabel(m),
      sub: '销项 / 进项明细 + 申报汇总，导成 Excel 直接交给代账或报税', size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div class="rc-cell"><div class="rc-k">销项税额</div><div class="rc-v">' + moneyFmt(v.outTax) + '</div><div class="rc-s">' + v.outCnt + ' 张销项票' + (v.outRed ? ' · 红冲 ' + v.outRed + ' 张' : '') + '</div></div>' +
        '<div class="rc-cell"><div class="rc-k">进项税额</div><div class="rc-v">' + moneyFmt(v.inTax) + '</div><div class="rc-s">' + v.inCnt + ' 张进项票' + (v.inPending > 0.005 ? ' · 待认证 ' + moneyFmt(v.inPending) : '') + '</div></div>' +
        '<div class="rc-cell"><div class="rc-k">应交增值税</div><div class="rc-v">' + moneyFmt(Math.max(0, v.payable)) + '</div><div class="rc-s">附加税费 ' + moneyFmt(v.surtax) + ' · 已缴 ' + moneyFmt(v.paid) + '</div></div>' +
        '</div>' +
        '<div class="rpt-note-s">底稿含四个 sheet：<b>销项明细</b>（每张销项票）、<b>进项明细</b>（含认证状态）、<b>申报汇总</b>（销项 − 进项 = 应交 + 附加）、<b>所得税参考</b>（按账面利润估算）。' +
        '金额一律按不含税票面，红字票按负数计入。数据只读，不改任何单据。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn" data-dl>下载 Excel</button>'
    });
    var btn = mk && mk.querySelector('[data-dl]');
    if (!btn) return;
    btn.addEventListener('click', function () {
      try {
        var X = XL(), wb = X.utils.book_new();
        var head1 = ['日期', '发票号', '客户', '票面金额(不含税)', '税率', '税额', '状态'];
        var a1 = [head1];
        out.forEach(function (r) {
          a1.push([String(r.date || ''), String(r.invoiceNo || ''), String(r.party || ''),
            +r.amount || 0, String(r.taxRate || ''), +r.taxAmt || 0,
            (+r.amount || 0) < 0 ? '红字' : '正常']);
        });
        a1.push(['合计', '', '', v.outBase, '', v.outTax, '']);
        var a2 = [['日期', '发票号', '供应商', '票面金额(不含税)', '税率', '税额', '认证状态']];
        inp.forEach(function (r) {
          a2.push([String(r.date || ''), String(r.invoiceNo || ''), String(r.party || ''),
            +r.amount || 0, String(r.taxRate || ''), +r.taxAmt || 0,
            FB.invoiceVerified ? (FB.invoiceVerified(r) === 'pending' ? '待认证' : '已认证') : String(r.verified || '')]);
        });
        a2.push(['合计', '', '', v.inBase, '', v.inTax, '']);
        var a3 = [['项目', '金额', '说明'],
          ['销项税额', v.outTax, v.outCnt + ' 张销项票'],
          ['进项税额（已认证可抵）', v.inTax, v.inCnt + ' 张'],
          ['待认证进项（本期不可抵）', v.inPending, v.inPending > 0.005 ? '认证后下期抵扣' : '无'],
          ['应交增值税', v.payable, v.payable < 0 ? '进项大于销项，留抵' : '销项 − 进项'],
          ['附加税费（' + Math.round((v.surtaxRate || 0.12) * 100) + '%）', v.surtax, '城建税 + 教育费附加 + 地方教育附加'],
          ['已缴增值税', v.paid, '税务模块登记的实缴'],
          ['还应缴', v.unpaid, v.unpaid > 0.005 ? '记得申报期内缴清' : '已缴清']];
        // v71：所得税参考 —— 按账面利润估算，给季度预缴一个能对得上的数
        var qs = FB.quarterOf ? FB.quarterOf(m) : null;
        var cit = 0, citPct = 25, citRev = 0, citCost = 0, citProfit = 0;
        try {
          var isx = FB.incomeStatement(m);
          citRev = isx.rev; citCost = (isx.cost + isx.expense + isx.payroll + isx.taxSurcharge);
          citProfit = isx.netProfit;
          var rs = FB.rateSettings ? FB.rateSettings() : null;
          if (rs && +rs.citRate > 0) citPct = +rs.citRate;
          cit = Math.max(0, Math.round(citProfit * (citPct / 100) * 100) / 100);
        } catch (e) { }
        var a4 = [['项目', '金额', '说明'],
          ['本月营业收入（不含税）', citRev, '对账单确认口径'],
          ['本月成本费用（不含所得税）', citCost, '成本 + 费用 + 工资 + 附加税费'],
          ['本月利润总额', citProfit, '收入 − 成本费用'],
          ['适用税率', citPct + '%', '在「账套与设置 · 预算与目标 → 税率与口径」里改'],
          ['本月应纳所得税额（估算）', cit, citProfit <= 0 ? '亏损不预缴' : '利润总额 × 税率'],
          ['', '', ''],
          ['说明', '', '按账面利润估算，年度汇算以申报表为准；小型微利企业优惠税率请按当年政策自行调整']];
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a4), '所得税参考');
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a3), '申报汇总');
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a1), '销项明细');
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(a2), '进项明细');
        writeXlsx(wb, '申报底稿_' + m + '.xlsx');
        toast('申报底稿已导出', 'ok');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* v69：应付账龄。应收那套弹窗带着坏账计提、账龄迁徙，应付侧不需要那些；
     这里只给五档账龄 + 到期分布 + 逾期清单。 */
  function openPayAging() {
    var m = ST.month, ab, dd, ov;
    try {
      ab = FB.agingBuckets('payable', m);
      dd = FB.dueDistribution('payable', m);
      ov = FB.overdueList ? FB.overdueList('payable', m) : null;
    } catch (e) { toast('取账龄失败：' + e.message, 'err'); return; }
    var maxV = ab.items.reduce(function (a, x) { return Math.max(a, x.amount); }, 1) || 1;
    var bars = ab.items.map(function (b) {
      var w = Math.round(b.amount / maxV * 100);
      return '<div class="ag-row"><span class="ag-lab">' + esc(b.label) + '</span>' +
        '<span class="ag-bar"><i style="width:' + w + '%"></i></span>' +
        '<span class="ag-num">' + moneyFmt(b.amount) + '</span>' +
        '<span class="ag-pct">' + U.pct(b.pct, 1) + ' · ' + b.count + ' 笔</span></div>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">应付未付合计</div><div class="rc-v">' + moneyFmt(ab.total) + '</div><div class="rc-s">' + ab.count + ' 笔</div></div>' +
      '<div class="rc-cell"><div class="rc-k">已逾期</div><div class="rc-v bad">' + moneyFmt(dd.past) + '</div><div class="rc-s">逾期不付会断供 / 涨价</div></div>' +
      '<div class="rc-cell"><div class="rc-k">未来 30 天到期</div><div class="rc-v">' + moneyFmt(dd.d30) + '</div><div class="rc-s">提前安排头寸</div></div>' +
      '</div>' +
      (ab.noDue ? '<div class="rpt-note-s">有 ' + ab.noDue + ' 笔没有到期日（按单据日期算），在「供应商账期」里设一下账期，或在对账单里填「账期天数」，账龄才准。</div>' : '') +
      '<div class="ag-sec"><div class="ag-title">应付账龄（五档）</div><div class="ag-wrap">' + bars + '</div></div>' +
      '<div class="rpt-note-s">口径：按未付金额（`openAmt`）分档，到期日优先取单据上的到期日，没填就按「单据日期 + 供应商账期」，都没有就按单据日期。</div>';
    modal({
      eyebrow: '应付', title: '应付账龄 · ' + U.mLabel(m),
      sub: '哪笔欠着、欠了多久，一眼看全', size: 'wide',
      body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  /* v69：资金页「各账户余额」小表。以前只有资金总额，看不到基本户 / 一般户各剩多少 */
  function accountTableHTML(k) {
    if (k !== 'fund') return '';
    var ab;
    try { ab = FB.accountBalance(ST.month); } catch (e) { return ''; }
    if (!ab.count) return '';
    var rows = ab.rows.map(function (o) {
      return '<tr><td>' + esc(o.account) + '</td>' +
        '<td class="num">' + moneyFmt(o.inAmt) + '</td>' +
        '<td class="num">' + moneyFmt(o.outAmt) + '</td>' +
        '<td class="num' + (o.net < 0 ? ' neg' : '') + '">' + moneyFmt(o.net) + '</td>' +
        '<td class="num">' + o.count + ' 笔</td></tr>';
    }).join('');
    var endAll = ab.total + ab.opCash;
    return '<div class="acc-card"><div class="acc-h">各账户余额（期初现金 ' + moneyFmt(ab.opCash) + ' + 累计净流入）' +
      '<span class="acc-h-s">账户在资金流水表单的「账户」里填，不填按「基本户」算</span></div>' +
      '<div class="preview-table"><table class="rpt acc-tbl"><thead><tr><th>账户</th><th class="num">累计流入</th>' +
      '<th class="num">累计流出</th><th class="num">净额</th><th class="num">笔数</th></tr></thead><tbody>' + rows +
      '<tr class="acc-sum"><td><b>合计</b></td><td class="num">—</td><td class="num">—</td>' +
      '<td class="num strong">' + moneyFmt(endAll) + '</td><td class="num">—</td></tr></tbody></table></div></div>';
  }

  /* v69：按季度利润一键生成企业所得税税单（默认小微 5%） */
  function openGenCit() {
    var m = ST.month, c;
    try { c = FB.citHint(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!c.hasProfit) { toast('本季还没有利润，暂时不用计提所得税', 'info'); return; }
    var body = '<div class="preview-table"><table class="rpt"><tbody>' +
      '<tr><td>季度</td><td class="num">' + esc(c.quarter) + '（' + esc(c.from) + ' ~ ' + esc(c.to) + '）</td></tr>' +
      '<tr><td>利润总额</td><td class="num">' + moneyFmt(c.profit) + '</td></tr>' +
      '<tr><td>所得税率</td><td class="num">' + Math.round(c.rate * 100) + '%（小微默认 5%，可在设置里改）</td></tr>' +
      '<tr><td><b>应计提所得税</b></td><td class="num"><b>' + moneyFmt(c.tax) + '</b></td></tr>' +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">生成的是<b>一张待缴税单</b>。是否享受小微优惠要看全年应纳税所得额，这里只按季度利润 × 税率给参考，' +
      '年末汇算清缴时再按实际调整。</div>';
    var mk = modal({
      eyebrow: '税务', title: '生成企业所得税税单',
      sub: c.quarter + ' · 按利润总额计提', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (c.tax > 0.005 ? '<button class="btn primary" id="gcGo">生成 ' + moneyFmt(c.tax) + ' 的所得税单</button>' : '')
    });
    var goBtn = mk.querySelector('#gcGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      try {
        FB.addRecord('tax', {
          date: m + '-28', title: c.quarter + '企业所得税',
          dim: '企业所得税', taxType: '企业所得税',
          amount: c.tax, taxAmt: c.tax, paid: 0,
          status: '待缴纳', taxRate: c.rate,
          note: c.quarter + ' 利润 ' + c.profit + ' × ' + Math.round(c.rate * 100) + '% 计提'
        });
        toast('已生成所得税税单 ' + moneyFmt(c.tax), 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  function openPayWait(month) {
    var m = ST.month;
    var pw, mk;
    try { pw = FB.payList(m); } catch (e) { toast('取该付名单失败：' + e.message, 'err'); return; }
    var lvTxt = { bad: '已逾期', warn: '快到期', ok: '还不用急' };
    var rows = pw.list.map(function (x) {
      var st = x.maxDays > 0 ? ('逾期 ' + x.maxDays + ' 天')
        : (x.minLeft == null ? '—' : (x.minLeft <= 0 ? '今天到期' : '还有 ' + x.minLeft + ' 天'));
      return '<tr class="dun-row ' + (x.kind === 'overdue' ? 'bad' : '') + '">' +
        '<td>' + esc(x.party) + '</td>' +
        '<td>' + esc(lvTxt[x.level] || '') + '</td>' +
        '<td class="num">' + st + '</td>' +
        '<td class="num">' + moneyFmt(x.openAmt) + '</td>' +
        '<td>' + (x.paidTimes ? x.paidTimes + ' 次' : '<span class="dim">从没付过</span>') + '</td>' +
        '<td>' + (x.lastPay ? esc(x.lastPay) : '—') + '</td>' +
        '<td class="cc-td-note">' + esc(x.why) + '</td>' +
        '<td class="col-act">' +
          '<button class="btn sm" data-pwpay="' + esc(x.party) + '">去付款</button>' +
          '<button class="btn sm ghost" data-pwstmt="' + esc(x.party) + '">对账单</button>' +
        '</td></tr>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">逾期未付</div><div class="rc-v bad">' + pw.overdue + ' 家</div><div class="rc-s">' + moneyFmt(pw.overdueAmount) + ' · 再拖会断供/涨价</div></div>' +
      '<div class="rc-cell"><div class="rc-k">' + pw.soonDays + ' 天内到期</div><div class="rc-v">' + pw.soon + ' 家</div><div class="rc-s">' + moneyFmt(pw.soonAmount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">合计欠供应商</div><div class="rc-v">' + pw.count + ' 家</div><div class="rc-s">' + moneyFmt(pw.amount) + '</div></div>' +
    '</div>' +
    (pw.count ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>供应商</th><th>状态</th><th>到期</th><th>还欠</th><th>付过</th><th>上次付款</th><th>为什么先付它</th><th style="width:190px">动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">没有欠着没付的供应商 —— 应付都平了，或者还没录应付单。录一笔应付（日期 + 供应商 + 金额 + 约定付款日），这里就会按「先付谁」排出来。</div>') +
    '<div class="rpt-note-s">口径：按<b>供应商</b>聚合未付余额（一个供应商一行）；顺序是<b>逾期最久 → ' + pw.soonDays + ' 天内到期 → 金额大的</b>。参照日 ' + esc(pw.asOf) + '。只提醒、不自动付款，点「去付款」再决定付多少。</div>';
    mk = modal({
      eyebrow: '应付',
      title: '该付名单 · ' + U.mLabel(m),
      sub: '欠着供应商的钱，先付谁有先后：逾期最久 → 快到期 → 金额大的',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-pwpay]'), function (b) {
      b.addEventListener('click', function () {
        closeModal(mk);
        setTimeout(function () { openBatchPay(); }, 40);
      });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-pwstmt]'), function (b) {
      b.addEventListener('click', function () { exportStatement('payable', b.getAttribute('data-pwstmt')); });
    });
  }

  function openPromise(month) {
    var m = ST.month;
    var pr, mk;
    try { pr = FB.promiseList(m); } catch (e) { toast('取承诺回款失败：' + e.message, 'err'); return; }
    var lvTxt = { bad: '已过期', today: '今天到期', soon: '一周内', plan: '还早' };
    var rows = pr.list.map(function (x) {
      var st = x.days > 0 ? ('过期 ' + x.days + ' 天') : (x.days === 0 ? '今天到期' : ('还有 ' + (-x.days) + ' 天'));
      return '<tr class="dun-row ' + (x.level === 'bad' ? 'bad' : '') + '" data-party="' + esc(x.party) + '">' +
        '<td>' + esc(x.party) + '</td>' +
        '<td>' + esc(x.promiseDate) + '</td>' +
        '<td>' + esc(st) + '</td>' +
        '<td class="num">' + moneyFmt(x.openAmt) + '</td>' +
        '<td>' + x.rounds + ' 次</td>' +
        '<td class="col-act">' +
          '<button class="btn sm" data-prchase="' + esc(x.party) + '">再催一次</button>' +
          '<button class="btn sm ghost" data-prstmt="' + esc(x.party) + '">对账单</button>' +
        '</td></tr>';
    }).join('');
    var body = '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">承诺过期没到账</div><div class="rc-v bad">' + pr.broken + ' 家</div><div class="rc-s">' + moneyFmt(pr.brokenAmount) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">今天到期</div><div class="rc-v">' + pr.today + ' 家</div><div class="rc-s">今天就该打电话</div></div>' +
      '<div class="rc-cell"><div class="rc-k">一周内到期</div><div class="rc-v">' + pr.soon + ' 家</div><div class="rc-s">先打个预防针</div></div>' +
    '</div>' +
    (pr.count ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>承诺回款日</th><th>状态</th><th>目前还欠</th><th>催过</th><th style="width:190px">动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
      '<div class="adv-note">这段时间没有任何「承诺回款」的记录。客户答应什么时候还，就在催收清单里点「记催收」并填上承诺日，这里就会有东西可盯。</div>') +
    '<div class="rpt-note-s">口径：只算<b>客户还欠着钱</b>的承诺（收齐了自动消失）；同一客户多次承诺只看最近一次；参照日是今天（' + esc(pr.asOf) + '）。</div>';
    mk = modal({
      eyebrow: '催收',
      title: '承诺回款 · ' + U.mLabel(m),
      sub: '客户答应过要给钱的，答应哪天、现在过期多久，一眼看到',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-prchase]'), function (b) {
      b.addEventListener('click', function () {
        closeModal(mk);
        setTimeout(function () { openDunning(ST.month); }, 40);
      });
    });
    Array.prototype.forEach.call(mk.querySelectorAll('[data-prstmt]'), function (b) {
      b.addEventListener('click', function () {
        exportStatement('receivable', b.getAttribute('data-prstmt'));
      });
    });
  }

  function openDunning(month) {
    var m = month || ST.month;
    var mk = modal({
      eyebrow: '体检开药',
      title: '催收清单 · ' + U.mLabel(m),
      sub: '逾期未收的都在这，按逾期天数排；能记一次催收、也能导出去发对账',
      size: 'wide',
      body: '<div id="dunBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn ghost" id="dunExp">导出催收清单</button>'
    });
    function draw() {
      var d = FB.dunningList(m, { minDays: 30 });
      var tag = { bad: '重点', warn: '该催', info: '刚逾期' };
      var rows = d.list.map(function (x) {
        var pd = (function () { var t = new Date(m + '-28T00:00:00'); t.setDate(t.getDate() + 7); return t.toISOString().slice(0, 10); })();
        return '<tr class="dun-row ' + x.level + '">' +
          '<td>' + esc(x.party) + '</td>' +
          '<td class="num">' + esc(x.date) + '</td>' +
          '<td class="num">' + esc(x.dueDate || '—') + '</td>' +
          '<td class="num">' + moneyFmt(x.open) + '</td>' +
          '<td class="num">' + x.days + ' 天</td>' +
          '<td>' + (x.lastCollect ? esc(x.lastCollect) : '<span class="dim">没催过</span>') + (x.promiseDate ? '<span class="dim"> · 承诺 ' + esc(x.promiseDate) + '</span>' : '') + '</td>' +
          '<td><span class="cc-tag ' + (x.level === 'bad' ? 'fail' : (x.level === 'warn' ? 'warn' : 'ok')) + '">' + tag[x.level] + '</span></td>' +
          '<td class="col-act"><input type="date" class="inp dun-pd" data-pd="' + esc(x.id) + '" value="' + pd + '" title="承诺回款日"><button class="btn sm ghost" data-dun="' + esc(x.id) + '">记催收</button></td>' +
          '</tr>';
      }).join('');
      $('#dunBody', mk).innerHTML =
        '<div class="rpt-cash rpt-cash-3">' +
          '<div class="rc-cell"><div class="rc-k">逾期未收</div><div class="rc-v">' + moneyFmt(d.amount) + '</div><div class="rc-s">' + d.count + ' 张单</div></div>' +
          '<div class="rc-cell"><div class="rc-k">该重点催</div><div class="rc-v ' + (d.bad ? 'neg' : '') + '">' + d.bad + ' 笔</div><div class="rc-s">' + moneyFmt(d.badAmount) + '</div></div>' +
          '<div class="rc-cell"><div class="rc-k">一次都没催过</div><div class="rc-v ' + (d.noAction ? 'neg' : '') + '">' + d.noAction + ' 笔</div><div class="rc-s">逾期 ' + d.minDays + ' 天以上还没动作</div></div>' +
        '</div>' +
        (d.list.length ? '<div class="preview-table cc-scroll"><table class="data compact">' +
          '<thead><tr><th>客户</th><th>单据日期</th><th>到期日</th><th>未收</th><th>逾期</th><th>催收记录</th><th>轻重</th><th style="width:246px">动作</th></tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>' : '<div class="rpt-note">这个月没有逾期未收的，干净。</div>') +
        '<div class="rpt-note-s">「记一次催收」只留痕，不冲销余额、不动现金；回款还是要用收款单，或者直接拿银行流水来认领。</div>';
      Array.prototype.forEach.call($('#dunBody', mk).querySelectorAll('[data-dun]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-dun');
          var pdEl = $('#dunBody', mk).querySelector('[data-pd="' + id + '"]');
          var r = FB.logDunning(id, { month: m, promiseDate: pdEl ? pdEl.value : '' });
          if (!r.ok) { toast(r.msg || '没记上', 'err'); return; }
          toast('已记一次催收' + (pdEl && pdEl.value ? '，承诺 ' + pdEl.value + ' 回款' : ''), 'ok');
          draw(); render();
        });
      });
    }
    mk.querySelector('#dunExp').addEventListener('click', function () {
      var d = FB.dunningList(m, { minDays: 30 });
      if (!d.list.length) { toast('这个月没有逾期未收的', 'warn'); return; }
      var aoa = [['客户', '单据日期', '到期日', '单据金额', '未收金额', '逾期天数', '最近催收', '承诺回款日', '轻重']];
      d.list.forEach(function (x) {
        aoa.push([x.party, x.date, x.dueDate, x.amount, x.open, x.days, x.lastCollect, x.promiseDate, x.level === 'bad' ? '重点' : (x.level === 'warn' ? '该催' : '刚逾期')]);
      });
      aoa.push(['合计', '', '', '', d.amount, '', '', '', d.count + ' 张']);
      saveSheets('催收清单_' + U.mLabel(m) + '.xlsx', [{ name: '催收清单', aoa: aoa }]);
      toast('已导出 ' + aoa.length + ' 行', 'ok');
    });
    draw();
  }

  /* ---------------- v50：关账前自动体检 ---------------- */
  var CC_GO = {
    reconcile: function (m) { openReconcile(m); },
    claims: function () { openClaims(''); },
    budget: function (m) { openBudgetAlert(m); },
    pnl: function (m) { openWizard(m); },
    prev: function (m) { openWizard(m); },
    wizard: function (m) { openWizard(m); },
    cost: function () { go('cost'); },
    asset: function () { go('asset'); },
    receivable: function () { go('receivable'); },
    payable: function () { go('payable'); },
    dupcheck: function () { openDupCheck(); },
    bsheet: function () { openBossSheet(); },
    fund: function () { go('fund'); }
  };
  function openCloseCheck(month) {
    var m = month || ST.month;
    var c = FB.closeCheck(m);
    var cls = c.fail > 0 ? 'bad' : (c.warn > 0 ? 'warn' : 'ok');
    var tag = { ok: '通过', warn: '待确认', fail: '不过' };
    var acts = FB.closeActions(m);
    var actBy = {};
    acts.list.forEach(function (a) { actBy[a.key] = a; });
    var rows = c.items.map(function (x) {
      var act = actBy[x.key];
      var go = (x.sev !== 'ok' && act)
        ? '<button class="btn sm primary" data-ccdo="' + esc(act.kind) + '" data-cckey="' + esc(x.key) + '">' + esc(act.label) + (act.count ? '（' + act.count + '）' : '') + '</button>'
        // v66：入口模块在当前模式里没有 → 不给按钮，改写「本模式不可用」，避免点了没反应
        : ((CC_GO[x.go] && (!x.goModule || FB.moduleEnabled(x.goModule))) ? '<button class="btn sm ghost" data-ccgo="' + esc(x.go) + '">去处理</button>'
          : (CC_GO[x.go] ? '<span class="cc-na">本模式不可用</span>' : ''));
      return '<tr class="cc-row ' + x.sev + '">' +
        '<td class="cc-td-name">' + esc(x.name) + '</td>' +
        '<td><span class="cc-tag ' + x.sev + '">' + tag[x.sev] + '</span></td>' +
        '<td class="num">' + esc(x.value) + '</td>' +
        '<td class="cc-td-note">' + esc(x.note || '—') + '</td>' +
        '<td class="col-act">' + go + '</td></tr>';
    }).join('');
    var body =
      '<div class="cc-sum ' + cls + '">' +
        '<div class="cc-verdict">' + esc(c.verdict) + '</div>' +
        '<div class="cc-counts">共 ' + c.count + ' 项 · <b class="ok">通过 ' + c.okN + '</b> · <b class="warn">待确认 ' + c.warn + '</b> · <b class="bad">不过 ' + c.fail + '</b>' +
        (c.closed ? ' · <b>本月已关账</b>' : '') + '</div>' +
        '<div class="cc-sub">' + esc(c.label) + ' · 检查只读不改数；「不过」会拦关账，「待确认」是你自己判断</div>' +
      '</div>' +
      '<div class="preview-table cc-scroll"><table class="data compact">' +
        '<thead><tr><th style="width:104px">检查项</th><th style="width:60px">结果</th><th style="width:198px">实测</th><th>说明 / 去哪改</th><th style="width:76px"></th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div>';
    var mk = modal({
      eyebrow: '月结',
      title: '关账前体检 · ' + (c.label || ''),
      sub: '一遍跑完 ' + c.count + ' 项，凡是能自动查的都不靠你记',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="ccReload">重新检查</button>' +
        '<button class="btn primary" id="ccClose"' + ((c.fail > 0 || c.closed) ? ' disabled' : '') + '>' +
        (c.closed ? '本月已关账' : (c.fail > 0 ? '还有 ' + c.fail + ' 项不过' : '体检通过，关账')) + '</button>'
    });
    $$('[data-ccdo]', mk).forEach(function (b) {
      b.addEventListener('click', function () { ccDo(b.getAttribute('data-ccdo'), m, mk); });
    });
    $$('[data-ccgo]', mk).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-ccgo');
        closeModal(mk);
        var f = CC_GO[k];
        if (f) { try { f(m); } catch (e) { toast('打不开：' + e.message, 'err'); } }
      });
    });
    mk.querySelector('#ccReload').addEventListener('click', function () { closeModal(mk); openCloseCheck(m); });
    mk.querySelector('#ccClose').addEventListener('click', function () {
      var now = FB.closeCheck(m);
      if (!now.pass) { toast('还有 ' + now.fail + ' 项不过，不能关账', 'err'); return; }
      if (!window.confirm('关账后本月数据会被锁定（可随时解锁）。确定结清 ' + now.label + '？')) return;
      if (FB.closeMonth(m)) {
        closeModal(mk);
        toast(now.label + ' 已关账' + (now.warn ? '；还有 ' + now.warn + ' 项待确认，之后可在月结里解锁再改' : ''), 'ok');
        render();
      } else { toast('关账失败', 'err'); }
    });
  }

  function openWizard(month) {
    var m = month || ST.month;
    var mask = modal({
      eyebrow: '月结',
      title: '月结向导 · ' + U.mLabel(m),
      sub: '按步走完，本月账就结清了。每步都能直接跳过去处理，做完回来打勾。',
      size: 'wide',
      body: '<div id="wzBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="wzReset">重置打勾</button>' +
        '<button class="btn ghost" id="wzAuto" title="补提折旧、分配回款、把余额清零的单据改成已完成">自动补全</button>' +
        '<button class="btn ghost" id="wzCheck">关账前体检</button>' +
        '<button class="btn primary" id="wzDone">全部完成，去关账</button>'
    });

    function draw() {
      var w = FB.wizardState(m);
      var rows = w.steps.map(function (s, i) {
        // v66：skip = 当前模式没有这个模块，这步不参与进度，也不给「去处理」按钮
        if (s.status === 'skip') {
          return '<div class="wz-row skip">' +
            '<span class="wz-tick wz-tick-off" title="当前模式不需要">—</span>' +
            '<div class="wz-main"><div class="wz-name">' + esc(s.name) + '<span class="wz-tag">本模式跳过</span></div>' +
            '<div class="wz-detail">' + esc(s.detail || '') + '</div></div>' +
            '<span class="wz-skip-note">切完整模式可用</span></div>';
        }
        var cls = s.ticked ? 'ok' : s.status;
        var tag = s.ticked ? '已手动打勾' : (s.status === 'ok' ? '已就绪' : (s.status === 'warn' ? '待确认' : '待处理'));
        return '<div class="wz-row ' + cls + '">' +
          '<button class="wz-tick" data-tick="' + s.id + '" aria-pressed="' + (s.ticked ? 'true' : 'false') + '" title="手动打勾">' +
          (s.ticked ? '✓' : (i + 1)) + '</button>' +
          '<div class="wz-main"><div class="wz-name">' + esc(s.name) + '<span class="wz-tag">' + tag + '</span></div>' +
          '<div class="wz-detail">' + esc(s.detail || '') + '</div></div>' +
          '<button class="btn sm ghost" data-go="' + s.id + '">去处理</button></div>';
      }).join('');
      $('#wzBody', mask).innerHTML =
        '<div class="wz-head"><div class="wz-bar"><i style="width:' + Math.round(w.pct * 100) + '%"></i></div>' +
        '<div class="wz-count"><b>' + w.done + '</b> / ' + w.total + ' 步完成' + (w.skipped ? '（本模式跳过 ' + w.skipped + ' 步）' : '') + (w.ready ? ' · 可以关账了' : '') + '</div></div>' +
        '<div class="wz-list">' + rows + '</div>' +
        '<div class="wz-note">打勾只记在本机，用来提醒自己走到哪一步；「已就绪」是系统按本月数据实时判的，不靠手点。</div>';
      $$('[data-tick]', mask).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-tick');
          var st = FB.wizardState(m);
          var cur = st.steps.filter(function (x) { return x.id === id; })[0];
          FB.wizardTick(m, id, !(cur && cur.ticked));
          draw();
        });
      });
      $$('[data-go]', mask).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-go');
          var s = FB.wizardState(m).steps.filter(function (x) { return x.id === id; })[0];
          if (!s) return;
          closeModal(mask);
          if (s.act === 'reconcile') { openReconcile(m); return; }
          if (s.act === 'reports') { openReports(); return; }
          if (s.act === 'closing') { openClosing(); return; }
          // v66：目标模块在当前模式被隐藏时，不要硬跳进去（以前会进到侧栏里根本没有的页面）
          if (s.mod && !FB.moduleEnabled(s.mod)) {
            toast('「' + FB.moduleName(s.mod) + '」在基本模式下不显示，切完整模式再用', 'info');
            return;
          }
          ST.mod = s.mod; ST.month = m; ST.page = 1; ST.q = ''; render();
        });
      });
    }

    mask.querySelector('#wzAuto').addEventListener('click', function () {
      var r = FB.autoComplete(m);
      if (r.blocked === 'closed') { toast('本月已关账，先解锁再自动补全', 'warn'); return; }
      if (!r.total) { toast('没有能自动处理的项，剩下的要人工看一下', 'info'); return; }
      toast('已自动处理 ' + r.total + ' 项：' + r.acts.map(function (a) { return a.label + ' ' + a.n + ' 条'; }).join('；'), 'ok');
      draw();
      if (typeof render === 'function') render();
    });
    mask.querySelector('#wzCheck').addEventListener('click', function () { openCloseCheck(m); });
    mask.querySelector('#wzReset').addEventListener('click', function () {
      FB.wizardReset(m); draw(); toast('已重置本月打勾记录', 'warn');
    });
    mask.querySelector('#wzDone').addEventListener('click', function () {
      var w = FB.wizardState(m);
      if (!w.ready) { toast('还有 ' + (w.total - w.done) + ' 步没过，处理完再来', 'warn'); return; }
      closeModal(mask); openClosing();
    });
    draw();
  }

  /* ---------------- 收付款批量导入 ---------------- */
  var BATCH_HEAD = ['类型', '日期', '事项', '往来单位', '金额', '维度', '现金流项目', '备注'];
  function batchSample() {
    return [
      ['收款', '2026-08-15', '华东商贸 8 月货款', '华东商贸', '125000', '产品销售', '经营', ''],
      ['付款', '2026-08-16', '付中捷物流运费', '中捷物流', '3200', '物流', '经营', ''],
      ['报销', '2026-08-17', '8 月差旅报销', '张伟', '1800', '管理费用', '经营', ''],
      ['收入', '2026-08-18', '新签服务合同', '新锐科技', '88000', '项目服务', '经营', ''],
      ['支出', '2026-08-19', '办公室租金', '城市服务', '12000', '管理费用', '经营', '']
    ];
  }
  // ---- v62：模板中心（四个模板一个入口）----
  function openTemplateCenter() {
    var cards = [
      { k: 'opening', t: '建账期初', d: '货币资金 / 应收 / 应付 / 固定资产，一次导完', b: '第一次建账用', f: function () { return openOpeningImport({}); } },
      { k: 'stmtR', t: '客户对账单', d: '一行一笔：期初 / 新增 / 已收 / 期末，按月导', b: '每月必录', f: function () { return openStmtImport('receivable'); } },
      { k: 'stmtP', t: '供应商对账单', d: '同上，管「我还欠谁」', b: '每月必录', f: function () { return openStmtImport('payable'); } },
      { k: 'cash', t: '收支流水', d: '八列一张表：实际收到多少、付出去多少', b: '日常', f: function () { return openCashImport(); } },
      { k: 'pack', t: '模板包', d: '一本 Excel 三张表（流水 + 两张对账单）一起导', b: '月底', f: function () { return openPackImport(); } }
    ];
    var mask = modal({
      eyebrow: '批量录入',
      title: '模板中心',
      sub: '所有「填 Excel 再导进来」的入口都在这：挑一个，下载模板 → 填好 → 选文件。',
      size: 'wide',
      body: '<div class="tpl-grid">' + cards.map(function (c) {
        return '<button class="tpl-card" data-tpl="' + c.k + '">' +
          '<span class="tpl-badge">' + esc(c.b) + '</span>' +
          '<b>' + esc(c.t) + '</b><i>' + esc(c.d) + '</i>' +
          '<span class="tpl-go">打开 →</span></button>';
      }).join('') + '</div>' +
        '<div class="gd-tip" style="margin-top:12px">不确定用哪个？<b>第一次建账</b>用「建账期初」；<b>每月做账</b>用「客户/供应商对账单」+「收支流水」；<b>想一次导完</b>用「模板包」。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-tpl]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-tpl');
        var c = cards.filter(function (x) { return x.k === k; })[0];
        closeModal(mask);
        if (c) setTimeout(function () { c.f(); }, 180);
      });
    });
    return mask;
  }

  // ---- v61：期初余额模板包（新开账套一次导完）----
  var OPENING_NOTES = [
    '期初余额模板 · 填写说明（v61）',
    '',
    '【什么时候用】刚建账套、要把「建账那天账上有多少东西」一次性填进来的时候。',
    '             四张表各管一类，填几张导几张，不用填全。',
    '',
    '【四张表】',
    '1. 货币资金：一行一个账户（基本户 / 一般户 / 现金 / 微信 / 支付宝），金额是那天账上的余额。',
    '2. 应收期初：一行一个客户，金额是「已交付但还没收到」的钱（按对账单口径，与开票无关）；约定回款日可空。',
    '3. 应付期初：一行一个供应商，金额是「已收货但还没付」的钱；约定付款日可空。',
    '4. 固定资产：一行一台设备/车/装修，原值是买入价，累计折旧是不清楚就填 0。',
    '',
    '【导入后会发生什么】',
    '· 货币资金合计 → 期初货币资金（现金 + 银行）；',
    '· 应收/应付每家 → 一张「期初挂账」单据，资产负债表上看得见，以后收款/付款能自动冲掉；',
    '· 固定资产 → 期初原值与累计折旧，折旧从启用月开始算；',
    '· 期初应收/应付会自动等于这些挂账单的合计，弹窗里那两个框变成只读。',
    '',
    '【注意】',
    '· 同一个客户/供应商重复导入会跳过（提示「已有期初挂账」），不会重复计；',
    '· 表名要含「货币资金 / 应收 / 应付 / 固定资产」字样，程序靠它认表；',
    '· 金额只写数字，不带「¥」和千分位。'
  ];
  function openingTemplateSheets() {
    var m = ST.month || '2026-08';
    return [
      { name: '货币资金', aoa: [['账户', '金额', '备注'],
        ['基本户', 120000, '招商银行 · 尾号 8821'], ['一般户', 30000, ''], ['现金', 3000, '备用金']],
        cols: [{ wch: 16 }, { wch: 14 }, { wch: 28 }] },
      { name: '应收期初', aoa: [['客户', '金额', '约定回款日', '备注'],
        ['华东商贸', 50000, m + '-30', '7 月货款'], ['北方电子', 20000, '', '8 月货款']],
        cols: [{ wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 22 }] },
      { name: '应付期初', aoa: [['供应商', '金额', '约定付款日', '备注'],
        ['华南包材', 30000, m + '-25', '7 月材料款']],
        cols: [{ wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 22 }] },
      { name: '固定资产', aoa: [['资产名称', '原值', '累计折旧', '备注'],
        ['厢式货车', 80000, 20000, '2024 年购入'], ['办公设备', 26000, 8000, '']],
        cols: [{ wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 22 }] },
      { name: '填写说明', aoa: OPENING_NOTES.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ];
  }
  function openOpeningImport(opt) {
    opt = opt || {};
    var mask = modal({
      eyebrow: '建账',
      title: '期初余额导入（模板）',
      sub: '把建账那天账上有什么，按模板填好导进来：货币资金、应收、应付、固定资产一次导完。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<button class="btn sm ghost" id="opTpl">下载模板</button>' +
        '<label class="btn sm ghost" for="opFile">选择文件…</label>' +
        '<input id="opFile" type="file" accept=".xlsx,.xls" hidden>' +
        '</div>' +
        '<div class="gd-tip">模板四张表：货币资金 / 应收期初 / 应付期初 / 固定资产。填几张导几张，不填的留空即可。</div>' +
        '<div id="opPreview" class="bc2-preview"><div class="bc2-empty">还没选文件。点「下载模板」照着填，回来选文件即可预览。</div></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="opRun" disabled>开始导入</button>'
    });
    var picked = null, previewed = null;
    // 名字别叫 render：会把全局 render() 遮住，末尾调 render() 时拿到 undefined 直接抛错
    function renderPreview(r) {
      previewed = r;
      var box = mask.querySelector('#opPreview');
      var rows = r.sheets.map(function (s) {
        return '<tr class="' + (s.ok ? '' : 'bad') + '"><td>' + esc(s.name) + '</td><td>' + esc(s.label) + '</td>' +
          '<td class="ta-r">' + s.rows + '</td><td>' + (s.ok ? '<span class="tag ok">认得</span>' : '<span class="tag bad">有问题</span>') + '</td></tr>';
      }).join('');
      var sumIn = r.money.total, recv = r.recv, pay = r.pay, fx = r.fixed;
      box.innerHTML = '<table class="bc2-table"><thead><tr><th>表名</th><th>认成</th><th class="ta-r">行数</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table>' +
        '<div class="bc2-count" style="margin-top:10px">货币资金 <b>' + moneyFmt(sumIn) + '</b>（' + r.money.accounts.length + ' 个账户）· 应收 <b>' + moneyFmt(recv.total) + '</b>（' + recv.created + ' 家）· 应付 <b>' + moneyFmt(pay.total) + '</b>（' + pay.created + ' 家）' +
        (fx.items ? ' · 固定资产原值 <b>' + moneyFmt(fx.orig) + '</b>，累计折旧 ' + moneyFmt(fx.dep) : '') + '</div>' +
        (r.errors && r.errors.length ? '<div class="bc2-err">' + r.errors.slice(0, 8).map(esc).join('<br>') + '</div>' : '');
      mask.querySelector('#opRun').disabled = !r.sheets.length;
    }
    mask.querySelector('#opTpl').addEventListener('click', function () {
      saveSheets('期初余额模板.xlsx', openingTemplateSheets());
      toast('模板已下载（四张表 + 填写说明）');
    });
    mask.querySelector('#opFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(rd.result), { type: 'array' });
          picked = wb.SheetNames.map(function (n) {
            return { name: n, aoa: X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' }) };
          });
          renderPreview(FB.importOpeningPack(picked, { dry: true }));
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#opRun').addEventListener('click', function () {
      if (!picked) { toast('先选文件'); return; }
      var r;
      try { r = FB.importOpeningPack(picked, {}); } catch (e) { toast('导入失败：' + e.message); return; }
      toast('期初已导入：货币资金 ' + moneyFmt(r.money.total) + '，应收 ' + r.recv.created + ' 家，应付 ' + r.pay.created + ' 家');
      mask.remove();
      if (opt.after) opt.after(r); else { closeModal(mask); openClosing(); render(); }
    });
    return mask;
  }

  // ---- v60：收支流水（实收实付）导入 ----
  var CASH_HEAD = FB.CASH_HEAD;   // 列定义放 core，界面只引用，避免两处写死
  var CASH_NOTES = [
    '收支流水模板 · 填写说明（v60）',
    '',
    '【用途】把「这个月实际收到多少钱、实际付出去多少钱」整理成一张表，导进来一次入账。',
    '       每一行 = 一笔真实的钱进出（银行/微信/支付宝到账或付款）。',
    '',
    '【八列怎么填】',
    '1. 日期：2026-08-15 或 2026/8/15 都认。',
    '2. 收/支：写「收」或「支」即可（也认 收入 / 支出 / 收款 / 付款）。',
    '3. 金额：只写数字，不要「元」和千分位逗号；必须是正数。',
    '4. 对方单位：收付款的对象（客户、供应商、员工、税务…），可空。',
    '5. 业务分类：这笔钱归到哪类业务（如 产品销售 / 采购货款 / 管理费用 / 差旅费），影响利润表分类。',
    '6. 账户：基本户 / 一般户 / 现金 / 微信 / 支付宝，默认「基本户」。',
    '7. 冲减往来：只有「这笔钱是收客户欠款 / 付供应商欠款」时才填对方名字；',
    '   填了会自动生成收款单/付款单去冲应收应付；留空就只记收入支出，不动往来台账。',
    '8. 摘要：一句话说明，会变成单据标题。',
    '',
    '【导入后会发生什么】',
    '· 每一行 → 一张收入单（带「实际到账」）或支出单（带「实际付款」），并自动生成对应的资金流水；',
    '· 填了「冲减往来」的，额外生成收款单/付款单冲减应收应付；',
    '· 同一张表导两遍不会重复入账（按 日期+收/支+金额+对方+摘要 判重）。',
    '',
    '【注意】这里是「实收实付」口径：钱到了才记。给股东/税务看的报表如果是权责发生制，',
    '        收入应当按对账单上的「本期新增」确认，而不是按到账确认 —— 两者差额就是应收/应付；' +
    '        开票是另一套并行台账（票面 / 税额 / 进销项），不影响收入与应收。',
    '',
    '【报表怎么看】记完这批之后，利润表里「收入/支出」就是本月实际收付；',
    '        资产负债表的应收应付仍然来自对账单导入（谁还欠我、我还欠谁）。'
  ];
  function cashSample() {
    var m = ST.month || '2026-01';
    return [
      [m + '-05', '收', '80000', '华东商贸', '产品销售', '基本户', '华东商贸', '收到 8 月货款'],
      [m + '-08', '支', '30000', '华南包材', '采购货款', '基本户', '华南包材', '付 8 月材料款'],
      [m + '-12', '收', '1200', '', '其他业务', '基本户', '', '银行结息'],
      [m + '-15', '支', '12000', '城市服务', '管理费用', '基本户', '', '办公室租金'],
      [m + '-20', '支', '860', '张伟', '差旅费', '现金', '', '出差高铁票']
    ];
  }
  function cashTemplateSheets() {
    return [
      { name: '收支流水', aoa: [CASH_HEAD].concat(cashSample()),
        cols: [{ wch: 12 }, { wch: 8 }, { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 16 }, { wch: 24 }] },
      { name: '填写说明', aoa: CASH_NOTES.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ];
  }
  function openCashImport() {
    var mask = modal({
      eyebrow: '批量录入',
      title: '收支流水导入（实收实付）',
      sub: '这个月实际收到多少、付出去多少，整理成一张表导进来：每行记一笔收入/支出，自动配资金流水。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<button class="btn sm ghost" id="cfTpl">下载模板</button>' +
        '<button class="btn sm ghost" id="cfDemo">填入示例</button>' +
        '<label class="btn sm ghost" for="cfFile">选择文件…</label>' +
        '<input id="cfFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
        '</div>' +
        '<textarea id="cfText" class="bc2-text" spellcheck="false" wrap="off" placeholder="' +
        '从 Excel 直接复制粘贴，第一行是表头：\n' + CASH_HEAD.join('\t') + '\n' +
        '2026-08-05\t收\t80000\t华东商贸\t产品销售\t基本户\t华东商贸\t收到 8 月货款\n' +
        '（「冲减往来」填了才会生成收款单/付款单去冲应收应付；留空只记收入支出）"></textarea>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="cfDedupe" checked> 跳过重复（日期+收/支+金额+对方+摘要 相同）</label>' +
        '</div>' +
        '<div id="cfPreview" class="bc2-preview"></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="cfRun">开始导入</button>'
    });
    function parse() {
      var txt = mask.querySelector('#cfText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var aoa = lines.map(function (l) { return String(l).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); }); });
      return FB.cashRowsFromAoa(aoa);
    }
    function opts(dry) { return { dry: dry, dedupe: mask.querySelector('#cfDedupe').checked }; }
    function preview() {
      var rows = parse();
      var box = mask.querySelector('#cfPreview');
      if (!rows.length) { box.innerHTML = '<div class="bc2-empty">还没有数据。粘贴表格、选文件，或点「填入示例」看格式。</div>'; return; }
      var r;
      try { r = FB.importCashFlow(rows, opts(true)); } catch (e) { box.innerHTML = '<div class="bc2-empty">预览失败：' + esc(e.message) + '</div>'; return; }
      var tagOf = function (x) {
        if (x.status === 'bad') return '<span class="tag bad">' + esc(x.msg) + '</span>';
        if (x.status === 'dup') return '<span class="tag">记过了，跳过</span>';
        return '<span class="tag ok">' + (x.dir === 'in' ? '收入' : '支出') + (x.settle ? ' + 冲往来' : '') + '</span>';
      };
      var body = r.rows.map(function (x) {
        return '<tr class="' + (x.status === 'bad' ? 'bad' : '') + '">' +
          '<td>' + x.line + '</td><td>' + esc(x.date || '—') + '</td><td>' + (x.dir === 'in' ? '收' : (x.dir === 'out' ? '支' : '?')) + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.amount || 0) + '</td><td>' + esc(x.party || '—') + '</td>' +
          '<td>' + esc(x.dim || '—') + '</td><td>' + esc(x.settle || '—') + '</td><td>' + tagOf(x) + '</td></tr>';
      }).join('');
      var sumIn = 0, sumOut = 0, bad = 0;
      r.rows.forEach(function (x) {
        if (x.status === 'bad') bad++;
        else if (x.status !== 'dup') { if (x.dir === 'in') sumIn += x.amount; else sumOut += x.amount; }
      });
      box.innerHTML = '<div class="bc2-count">读到 <b>' + rows.length + '</b> 行：收入 <b>' + moneyFmt(sumIn) + '</b>，支出 <b>' + moneyFmt(sumOut) + '</b>' +
        (r.dup ? '；' + r.dup + ' 行记过了会跳过' : '') + (bad ? '；' + bad + ' 行有问题' : '') + '</div>' +
        '<table class="bc2-table"><thead><tr><th>#</th><th>日期</th><th>收/支</th><th class="ta-r">金额</th><th>对方</th><th>分类</th><th>冲往来</th><th>状态</th></tr></thead><tbody>' + body + '</tbody></table>';
    }
    mask.querySelector('#cfText').addEventListener('input', preview);
    mask.querySelector('#cfDedupe').addEventListener('change', preview);
    mask.querySelector('#cfDemo').addEventListener('click', function () {
      mask.querySelector('#cfText').value = [CASH_HEAD.join('\t')].concat(cashSample().map(function (r) { return r.join('\t'); })).join('\n');
      preview();
    });
    mask.querySelector('#cfTpl').addEventListener('click', function () {
      saveSheets('收支流水模板.xlsx', cashTemplateSheets());
      toast('模板已下载（含填写说明）');
    });
    mask.querySelector('#cfFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(rd.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#cfText').value = aoa.map(function (r) { return r.join('\t'); }).join('\n');
          preview();
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#cfRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据'); return; }
      var r;
      try { r = FB.importCashFlow(rows, opts(false)); } catch (e) { toast('导入失败：' + e.message); return; }
      var c = r.created;
      toast('导入完成：收入 ' + c.income + ' 笔 ' + moneyFmt(c.amountIn) + '，支出 ' + c.expense + ' 笔 ' + moneyFmt(c.amountOut) +
        (c.settle ? '，冲往来 ' + c.settle + ' 笔' : '') + (r.dup ? '，跳过重复 ' + r.dup + ' 行' : ''));
      mask.remove();
      if (typeof render === 'function') render();
    });
    preview();
  }

  // ---- v59：模板包（一本 Excel 三张表，日常维护完一次导进来）----
  var PACK_NOTES = [
    '日常记账模板包 · 填写说明（v59）',
    '',
    '【怎么用】把这本书放在桌面/网盘，平时就当 Excel 记账；月底在系统里「批量录入 → 模板包」选这个文件，一次导完。',
    '',
    '【三张表】',
    '1. 日常流水 —— 每笔钱进出：类型（收款/付款/收入/支出/报销）、日期、事项、往来单位、金额。',
    '    · 收款 = 客户回款，会自动冲应收；付款 = 付供应商，记已付应付；',
    '    · 收入 / 支出 = 不进往来的杂项收支（利息、租金、零星采购），会进利润表；',
    '    · 报销 = 员工报销，记费用；往来单位那列写报销人。',
    '2. 客户对账单 —— 一行一笔（同一家可写多行）：期初余额 / 本期新增 / 本期已收 / 期末余额。',
    '3. 供应商对账单 —— 一行一笔（同一家可写多行）：期初余额 / 本期新增 / 本期已付 / 期末余额。',
    '',
    '【三条规矩】',
    '· 表头别改（第一行那几个中文列名就是识别标志）；列的先后顺序可以调，多出来的列会被忽略。',
    '· 期初余额留空最省事 —— 系统自动取上月末账面未结余额；填了但对不上会被拦下等你确认。',
    '· 日期写 2026-08-15 或 2026/8/15 都认；金额只写数字，不要写「元」和千分位逗号。',
    '',
    '【重复保护】同样的「日期 + 事项 + 对方 + 金额」不会导两次，重复的会跳过并告诉你有几条。',
    '',
    '【什么时候别用它】要给客户出正式对账单、要做成本核算、要对外报送 —— 那几张表请走「完整模式」里的正式单据，模板包只适合一个人日常记账。'
  ];
  function packSampleDocs() {
    var m = ST.month || '2026-01';
    return [
      ['收款', m + '-05', '客户回款', '华东商贸', '80000', '产品销售', '经营', '对账单已收那笔'],
      ['付款', m + '-08', '付供应商货款', '华南包材', '30000', '采购货款', '经营', ''],
      ['收入', m + '-12', '银行利息', '', '1200', '其他业务', '经营', ''],
      ['支出', m + '-15', '办公室租金', '城市服务', '12000', '管理费用', '经营', ''],
      ['报销', m + '-20', '出差高铁票', '张伟', '860', '差旅费', '经营', '附票据 2 张']
    ];
  }
  function packSampleStmt(kind) {
    var isPay = kind === 'payable';
    // v72：列序对齐 STMT_HEAD（… 账期 / 税率 / 不开票 / 归属 / 业务日期 / 摘要 / 备注）
    var bel = isPay ? '营业成本' : '产品销售';
    var bel2 = isPay ? '销售费用' : '其他业务';
    return isPay
      ? [
        ['华南包材', '', '68000', '30000', '', '30', '', '', bel, '', '', '期初留空 = 自动取上月末账面'],
        ['恒信物流', '', '25000', '25000', '', '15', '', '', bel2, '', '', ''],
        ['城南五金', '', '', '', '', '45', '', '', '', '', '', '本月没往来就不填新增']
      ]
      : [
        ['华东商贸', '', '125000', '80000', '', '30', '', '', bel, '', '', '期初留空 = 自动取上月末账面'],
        ['北方电子', '', '46000', '46000', '', '15', '', '', bel2, '', '', ''],
        ['鼎盛机械', '', '', '', '', '45', '', '', '', '', '', '本月没往来就不填新增']
      ];
  }
  function packTemplateSheets() {
    return [
      { name: '日常流水', aoa: [BATCH_HEAD].concat(packSampleDocs()),
        cols: [{ wch: 8 }, { wch: 12 }, { wch: 22 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 20 }] },
      { name: '客户对账单', aoa: [STMT_HEAD].concat(packSampleStmt('receivable')),
        cols: [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 30 }] },
      { name: '供应商对账单', aoa: [STMT_HEAD].concat(packSampleStmt('payable')),
        cols: [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 30 }] },
      { name: '填写说明', aoa: PACK_NOTES.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ];
  }
  function openPackImport() {
    var mask = modal({
      eyebrow: '批量录入',
      title: '模板包导入（三张表一起）',
      sub: '一本 Excel：日常流水 + 客户对账单 + 供应商对账单。日常在 Excel 里维护，月底选这个文件一次导完。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<input type="month" id="pkMonth" class="inp sm" value="' + esc(ST.month) + '" style="width:150px">' +
        '<button class="btn sm ghost" id="pkTpl">下载模板包</button>' +
        '<label class="btn sm ghost" for="pkFile">选择文件…</label>' +
        '<input id="pkFile" type="file" accept=".xlsx,.xls" hidden>' +
        '</div>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="pkFund" checked> 同时生成资金流水</label>' +
        '<label class="chk"><input type="checkbox" id="pkReport"' + (FB.basis() === 'cash' ? ' checked' : '') + '> 现金口径：实收记收入 / 实付记支出</label>' +
        '<label class="chk"><input type="checkbox" id="pkDedupe" checked> 跳过重复流水</label>' +
        '</div>' +
        '<div id="pkPreview" class="bc2-preview"><div class="bc2-empty">还没有文件。先点「下载模板包」，按表头填好再选进来。</div></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="pkRun">开始导入</button>'
    });
    var pack = null;
    function opts(dry) {
      return {
        month: mask.querySelector('#pkMonth').value || ST.month, dry: dry,
        fund: mask.querySelector('#pkFund').checked,
        report: mask.querySelector('#pkReport').checked,
        dedupe: mask.querySelector('#pkDedupe').checked
      };
    }
    function draw(r) {
      var tagOf = function (x) {
        if (!x.kind) return '<span class="tag">' + esc(x.note || '跳过') + '</span>';
        if (x.note) return '<span class="tag bad">' + esc(x.note) + '</span>';
        if (x.kind === 'docs') {
          var bad = x.res && x.res.skip ? ' · 跳过 ' + x.res.skip : '';
          var dup = x.res && x.res.dup ? ' · 重复 ' + x.res.dup : '';
          return '<span class="tag ok">可导 ' + ((x.res && x.res.ok) || 0) + ' 笔' + bad + dup + '</span>';
        }
        var c = (x.res && x.res.created) || {};
        var w = '';
        if (x.res && x.res.dup) w += ' · 已导过 ' + x.res.dup;
        if (x.res && x.res.conflicts && x.res.conflicts.length) w += ' · 期初待确认 ' + x.res.conflicts.length;
        return '<span class="tag ok">新增 ' + moneyFmt(c.added || 0) + ' / 已收付 ' + moneyFmt(c.cleared || 0) + w + '</span>';
      };
      mask.querySelector('#pkPreview').innerHTML =
        '<div class="bc2-count">读到 <b>' + r.sheets.length + '</b> 张表，账期 <b>' + esc(r.month) + '</b></div>' +
        '<table class="bc2-table"><thead><tr><th>工作表</th><th>识别为</th><th class="ta-r">行数</th><th>状态</th></tr></thead><tbody>' +
        r.sheets.map(function (x) {
          var kn = x.kind === 'docs' ? '日常流水' : (x.kind === 'payable' ? '供应商对账单' : (x.kind === 'receivable' ? '客户对账单' : '—'));
          return '<tr><td>' + esc(x.name) + '</td><td>' + kn + '</td><td class="ta-r">' + x.rows + '</td><td>' + tagOf(x) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    function preview() {
      if (!pack) return;
      var r;
      try { r = FB.importPack(pack, opts(true)); } catch (e) {
        mask.querySelector('#pkPreview').innerHTML = '<div class="bc2-empty">解析失败：' + esc(e.message) + '</div>'; return;
      }
      draw(r);
    }
    mask.querySelector('#pkTpl').addEventListener('click', function () {
      saveSheets('日常记账模板_' + (mask.querySelector('#pkMonth').value || ST.month) + '.xlsx', packTemplateSheets());
      toast('模板已下载（三张表 + 填写说明）');
    });
    mask.querySelector('#pkMonth').addEventListener('change', preview);
    mask.querySelector('#pkFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(rd.result), { type: 'array' });
          pack = wb.SheetNames.map(function (n) {
            var aoa = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' });
            return { name: n, aoa: aoa };
          });
          preview();
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#pkRun').addEventListener('click', function () {
      if (!pack) { toast('先选文件'); return; }
      var r;
      try { r = FB.importPack(pack, opts(false)); } catch (e) { toast('导入失败：' + e.message); return; }
      var t = r.totals;
      toast('导入完成：流水 ' + t.docs + ' 笔' + (t.docsDup ? '（重复 ' + t.docsDup + '）' : '') +
        '，对账单新增 ' + moneyFmt(t.added) + ' / 已收付 ' + moneyFmt(t.cleared));
      mask.remove();
      if (typeof render === 'function') render();
    });
    preview();
  }

  function openBatchImport() {
    var mask = modal({
      eyebrow: '批量录入',
      title: '收付款批量导入',
      sub: '一张表混着收款、付款、报销一起进：收款自动冲应收，付款记为已付应付，报销落费用。',
      size: 'wide',
      body: '<div class="bc2">' +
        '<div class="bc2-tools">' +
        '<button class="btn sm ghost" id="bcTpl">下载模板</button>' +
        '<button class="btn sm ghost" id="bcDemo">填入示例</button>' +
        '<button class="btn sm ghost" id="bcTplCenter">模板中心</button>' +
        '<button class="btn sm ghost" id="bcPack">模板包（三表一起）</button>' +
        '<button class="btn sm ghost" id="bcCash">收支流水（实收实付）</button>' +
        '<label class="btn sm ghost" for="bcFile">选择文件…</label>' +
        '<input id="bcFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
        '</div>' +
        '<textarea id="bcText" class="bc2-text" spellcheck="false" placeholder="' +
        '可以直接从 Excel 复制粘贴，第一行是表头：\n类型\t日期\t事项\t往来单位\t金额\t维度\t现金流项目\n收款\t2026-08-15\t华东商贸 8 月货款\t华东商贸\t125000\t产品销售\t经营\n（「现金流项目」可空，填 经营/投资/筹资 会直接决定现金流量表归到哪一类）"></textarea>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="bcFund" checked> 同时生成资金流水（收款记流入，付款/报销/支出记流出）</label>' +
        '<label class="chk"><input type="checkbox" id="bcDedupe" checked> 自动跳过重复记录（日期+事项+对方+金额 相同）</label>' +
        '</div>' +
        '<div id="bcPreview" class="bc2-preview"></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="bcRun">开始导入</button>'
    });

    function parse() {
      var txt = mask.querySelector('#bcText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var head = String(lines[0]).split(sep).map(function (h) { return h.trim(); });
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      var pick = function (cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        return '';
      };
      var out = [];
      for (var i = 1; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        out.push({
          type: pick(cells, ['类型', '单据类型', 'type']),
          date: pick(cells, ['日期', '业务日期', 'date']),
          title: pick(cells, ['事项', '业务事项', '摘要', 'title']),
          party: pick(cells, ['往来单位', '客户', '供应商', '对方', 'party']),
          amount: pick(cells, ['金额', 'amount']),
          dim: pick(cells, ['维度', '业务维度', '分类', 'dim']),
          cashFlow: pick(cells, ['现金流项目', '现金流', '现金分类', 'cashFlow']),
          note: pick(cells, ['备注', 'note'])
        });
      }
      return out;
    }

    function preview() {
      var rows = parse();
      var box = mask.querySelector('#bcPreview');
      if (!rows.length) { box.innerHTML = '<div class="bc2-empty">还没有数据。粘贴表格或点「填入示例」看看格式。</div>'; return; }
      var okType = { '收款': 1, '付款': 1, '报销': 1, '收入': 1, '支出': 1 };
      var head = '<tr><th>#</th><th>类型</th><th>日期</th><th>事项</th><th>往来单位</th><th class="ta-r">金额</th><th>现金流</th></tr>';
      previewPager(box, {
        rows: rows, head: head, cls: 'bc2-table', note: '标红的是类型/日期/金额有问题，导入时会跳过',
        bad: function (r) { return !okType[r.type] || !FB.normDate(r.date) || !FB.parseAmt(r.amount); },
        cell: function (r, i) {
          return '<td>' + (i + 1) + '</td><td>' + esc(r.type || '—') + '</td><td>' + esc(FB.normDate(r.date) || r.date || '—') +
          '</td><td>' + esc(r.title || '—') + '</td><td>' + esc(r.party || '—') + '</td><td class="ta-r">' +
          (FB.parseAmt(r.amount) ? moneyFmt(FB.parseAmt(r.amount)) : '—') + '</td><td>' + esc(r.cashFlow || '—') + '</td>';
        }
      });
    }

    mask.querySelector('#bcText').addEventListener('input', preview);
    mask.querySelector('#bcDemo').addEventListener('click', function () {
      mask.querySelector('#bcText').value = [BATCH_HEAD.join('\t')].concat(batchSample().map(function (r) { return r.join('\t'); })).join('\n');
      preview();
    });
    mask.querySelector('#bcTplCenter').addEventListener('click', function () { mask.remove(); openTemplateCenter(); });
    mask.querySelector('#bcPack').addEventListener('click', function () { mask.remove(); openPackImport(); });
    mask.querySelector('#bcCash').addEventListener('click', function () { mask.remove(); openCashImport(); });
    mask.querySelector('#bcTpl').addEventListener('click', function () {
      var notes = [
        '收付款批量导入模板 · 填写说明',
        '',
        '1. 第一行是表头，第二行起是数据；示例那几行可以直接改成你自己的。',
        '2. 类型只能填：收款 / 付款 / 报销 / 收入 / 支出。',
        '3. 日期写 2026-08-15 这种格式（2026/8/15 也认）。',
        '4. 往来单位写客户或供应商的**全名**，要和期初挂账、应收应付里的一致，收款才能自动冲到那张单据上。',
        '5. 金额填数字，不要带「¥」和千分位。',
        '6. 维度是分类（如 产品销售 / 管理费用），会进利润表的对应行。',
        '7. 现金流项目可空，填 经营 / 投资 / 筹资 会直接决定现金流量表归到哪一类；不填就按事项名推断。',
        '8. 收款按客户「先欠先还」冲销（FIFO）；勾了「同时生成资金流水」，收付款会一起进资金台账。'
      ];
      saveTemplate('收付款批量导入模板.xlsx', '收付款批量导入',
        [BATCH_HEAD].concat(batchSample()),
        [{ wch: 8 }, { wch: 12 }, { wch: 26 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 20 }], notes);
    });
    mask.querySelector('#bcFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(fr.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#bcText').value = aoa.filter(function (r) { return r.join('').trim(); })
            .map(function (r) { return r.join('\t'); }).join('\n');
          preview();
          toast('已读入 ' + Math.max(0, aoa.length - 1) + ' 行', 'ok');
        } catch (err) { toast('文件读不出来：' + err.message, 'err'); }
      };
      fr.readAsArrayBuffer(f);
    });
    mask.querySelector('#bcRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据', 'warn'); return; }
      var res = FB.batchDocImport(rows, {
        fund: mask.querySelector('#bcFund').checked,
        dedupe: mask.querySelector('#bcDedupe').checked
      });
      var msg = '导入 ' + res.ok + ' 条';
      if (res.dup) msg += '，跳过重复 ' + res.dup + ' 条';
      if (res.skip) msg += '，格式有问题 ' + res.skip + ' 条';
      if (res.fund) msg += '；另生成 ' + res.fund + ' 条资金流水';
      toast(msg, res.ok ? 'ok' : 'warn');
      if (res.errors && res.errors.length) {
        var box = mask.querySelector('#bcPreview');
        box.innerHTML = '<div class="bc2-err"><b>' + res.errors.length + ' 行没导进去：</b><ul>' +
          res.errors.slice(0, 12).map(function (e) { return '<li>第 ' + e.line + ' 行：' + esc(e.msg) + '</li>'; }).join('') +
          '</ul>' + (res.errors.length > 12 ? '<p>…还有 ' + (res.errors.length - 12) + ' 行</p>' : '') + '</div>';
      } else {
        closeModal(mask);
      }
      render();
    });
    preview();
  }

  /* ---------------- 附件（v7：文件存 IndexedDB，localStorage 只存清单） ---------------- */
  var IDB_NAME = 'finwb_files', IDB_STORE = 'files';
  function idbOpen() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('浏览器不支持 IndexedDB')); return; }
      var rq = indexedDB.open(IDB_NAME, 1);
      rq.onupgradeneeded = function () {
        var d = rq.result;
        if (!d.objectStoreNames.contains(IDB_STORE)) d.createObjectStore(IDB_STORE, { keyPath: 'id' });
      };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error || new Error('打不开本地文件库')); };
    });
  }
  function idbPut(obj) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(obj);
        tx.oncomplete = function () { res(obj); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }
  function idbGet(id) {
    return idbOpen().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction(IDB_STORE, 'readonly');
        var rq = tx.objectStore(IDB_STORE).get(id);
        rq.onsuccess = function () { res(rq.result || null); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  }
  function idbDel(id) {
    return idbOpen().then(function (d) {
      return new Promise(function (res) {
        var tx = d.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = function () { res(true); };
        tx.onerror = function () { res(false); };
      });
    });
  }
  function idbKeys() {
    return idbOpen().then(function (d) {
      return new Promise(function (res) {
        var tx = d.transaction(IDB_STORE, 'readonly');
        var rq = tx.objectStore(IDB_STORE).getAllKeys();
        rq.onsuccess = function () { res(rq.result || []); };
        rq.onerror = function () { res([]); };
      });
    });
  }
  function idbUsage() {
    return idbKeys().then(function (keys) {
      if (!keys.length) return { count: 0, bytes: 0 };
      return idbOpen().then(function (d) {
        return new Promise(function (res) {
          var tx = d.transaction(IDB_STORE, 'readonly');
          var st = tx.objectStore(IDB_STORE);
          var n = 0, bytes = 0, left = keys.length;
          keys.forEach(function (k) {
            var rq = st.get(k);
            rq.onsuccess = function () {
              var o = rq.result;
              if (o) { n++; bytes += (+o.size || (o.blob && o.blob.size) || 0); }
              if (--left === 0) res({ count: n, bytes: bytes });
            };
            rq.onerror = function () { if (--left === 0) res({ count: n, bytes: bytes }); };
          });
        });
      });
    }).catch(function () { return { count: 0, bytes: 0 }; });
  }
  function idbDelMany(ids) {
    if (!ids || !ids.length) return Promise.resolve(0);
    return Promise.all(ids.map(function (id) { return idbDel(id).catch(function () { return false; }); })).then(function (rs) {
      return rs.filter(Boolean).length;
    });
  }
  // P0-1：只清理「当前账套前缀」的孤儿附件。
  // 原来 keep 清单来自当前账套、删除范围却是整个 IndexedDB —— 多账套时会删掉别的账套的文件。
  // 无前缀的历史附件一律不动（保守：宁可留下也不误删）。
  function gcAttachments() {
    var keep = {};
    (FB.allAttachIds() || []).forEach(function (id) { keep[id] = 1; });
    (FB.trashedAttachIds() || []).forEach(function (id) { keep[id] = 1; });   // 还在撤销栈里的，别删
    var pre = FB.attachPrefix();
    idbKeys().then(function (keys) {
      var gone = keys.filter(function (id) {
        if (typeof id !== 'string' || id.indexOf(pre) !== 0) return false;
        if (keep[id]) return false;
        if (ST._newFiles && ST._newFiles[id]) return false;    // 刚上传还没保存进记录的
        return true;
      });
      idbDelMany(gone).catch(function (e) {
        try { console.warn('附件清理失败', e); } catch (x) { }
        ST.fileGcErr = (ST.fileGcErr || 0) + gone.length;
      });
    }).catch(function () { });
  }
  // P0-2：删记录时顺手删掉它的附件（core 侧 fireFileHook 回调过来）
  // v28：回收失败不再静默 —— 文件库可能被别的标签页占着或配额异常，
  //      静默失败会让用户以为附件已经清掉了，实际还占着空间。
  FB.setFileHook(function (ids) {
    if (!ids || !ids.length) return;
    idbDelMany(ids).then(function (n) {
      if (n) ST.fileGc = (ST.fileGc || 0) + n;
    }).catch(function (e) {
      try { console.warn('附件回收失败', e); } catch (x) { }
      toast('附件回收失败（' + ids.length + ' 个），可稍后在备份弹窗点「清理附件」重试', 'warn');
    });
  });
  function fmtSize(n) {
    n = +n || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function attachHTML(rec) {
    var fs = (rec && rec.files) || [];
    return '<div class="att-box" id="attBox">' +
      '<div class="att-head"><span class="att-title">附件</span>' +
      '<label class="btn ghost sm att-add">＋ 添加文件<input type="file" id="attInput" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" hidden></label>' +
      '<span class="att-hint">发票、回单、合同扫描件都放这儿（单份 ≤ 5MB，存在本机浏览器里，不上传）</span></div>' +
      '<div class="att-list" id="attList">' + attachListHTML(fs) + '</div></div>';
  }
  function attachListHTML(fs) {
    if (!fs || !fs.length) return '<div class="att-empty">还没有附件</div>';
    return fs.map(function (f) {
      return '<div class="att-item"><span class="att-name" title="' + esc(f.name) + '">' + esc(f.name) + '</span>' +
        '<span class="att-size">' + fmtSize(f.size) + '</span>' +
        '<button type="button" class="link-btn" data-attview="' + esc(f.id) + '">预览</button>' +
        '<button type="button" class="link-btn danger" data-attdel="' + esc(f.id) + '">删除</button></div>';
    }).join('');
  }
  /* v33 P2：附件内联预览 —— 以前只能 createObjectURL + window.open 跳新标签，60 秒后链接失效，
     图片/PDF 想对照着看很别扭。现在在同一弹窗里预览：图片直接显示、PDF 用 iframe、
     其它类型给下载按钮；同一条记录的附件可以上一张/下一张翻。 */
  function openAttachView(fs, idx) {
    fs = (fs || []).slice();
    if (!fs.length) { toast('没有可预览的附件', 'warn'); return; }
    idx = Math.max(0, Math.min(fs.length - 1, idx | 0));
    var curUrl = null;
    var mask = modal({
      eyebrow: '附件预览', title: fs[idx].name,
      sub: '本机浏览器里存的文件，不上传任何服务器',
      size: 'lg', body: '<div class="attv-wrap" id="attvWrap"><div class="attv-loading">正在读取…</div></div>',
      footer: '<button class="btn ghost" id="attvPrev">上一份</button><button class="btn ghost" id="attvNext">下一份</button>' +
        '<button class="btn ghost" id="attvDown">下载这份</button><button class="btn primary" data-close>关闭</button>'
    });
    var wrap = mask.querySelector('#attvWrap');
    function cleanup() { if (curUrl) { try { URL.revokeObjectURL(curUrl); } catch (e) { } curUrl = null; } }
    function show() {
      var f = fs[idx];
      mask.querySelector('.modal-head h3').textContent = f.name;
      mask.querySelector('#attvPrev').disabled = idx <= 0;
      mask.querySelector('#attvNext').disabled = idx >= fs.length - 1;
      var cntEl = mask.querySelector('.attv-count');
      if (!cntEl) {
        cntEl = document.createElement('div');
        cntEl.className = 'attv-count';
        wrap.parentNode.insertBefore(cntEl, wrap);
      }
      cntEl.textContent = '第 ' + (idx + 1) + ' / ' + fs.length + ' 份 · ' + fmtSize(f.size);
      cleanup();
      wrap.innerHTML = '<div class="attv-loading">正在读取…</div>';
      idbGet(f.id).then(function (o) {
        if (!o || !o.blob) { wrap.innerHTML = '<div class="att-empty">文件已丢失，可能清理过浏览器数据</div>'; return; }
        curUrl = URL.createObjectURL(o.blob);
        var ty = String(o.type || f.type || '');
        if (/^image\//i.test(ty)) {
          wrap.innerHTML = '<img class="attv-img" alt="' + esc(f.name) + '" src="' + curUrl + '">';
        } else if (/pdf/i.test(ty)) {
          wrap.innerHTML = '<iframe class="attv-pdf" title="' + esc(f.name) + '" src="' + curUrl + '"></iframe>';
        } else if (/^text\//i.test(ty)) {
          o.blob.text().then(function (t) {
            wrap.innerHTML = '<pre class="attv-txt">' + esc(t.slice(0, 200000)) + '</pre>';
          }).catch(function () { wrap.innerHTML = '<div class="att-empty">这个文件无法直接预览，请点「下载这份」</div>'; });
        } else {
          wrap.innerHTML = '<div class="att-empty">这个类型（' + esc(ty || '未知') + '）不能直接预览，请点「下载这份」用本机软件打开。</div>';
        }
      }).catch(function (e) { wrap.innerHTML = '<div class="att-empty">打不开：' + esc(e.message) + '</div>'; });
    }
    mask.querySelector('#attvPrev').addEventListener('click', function () { if (idx > 0) { idx--; show(); } });
    mask.querySelector('#attvNext').addEventListener('click', function () { if (idx < fs.length - 1) { idx++; show(); } });
    mask.querySelector('#attvDown').addEventListener('click', function () {
      var f = fs[idx];
      idbGet(f.id).then(function (o) {
        if (!o || !o.blob) { toast('文件已丢失', 'err'); return; }
        download(o.blob, f.name);
      }).catch(function (e) { toast('下载失败：' + e.message, 'err'); });
    });
    var obs = function () { cleanup(); };
    mask._onClose = obs;
    show();
  }
  function bindAttach(mask, kind, recId) {
    var input = mask.querySelector('#attInput');
    var list = mask.querySelector('#attList');
    if (!input || !list) return;
    function refresh() {
      var r = FB.records(kind).filter(function (x) { return x.id === recId; })[0];
      list.innerHTML = attachListHTML((r && r.files) || []);
      bindList();
    }
    function bindList() {
      Array.prototype.forEach.call(list.querySelectorAll('[data-attview]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-attview');
          var r = FB.records(kind).filter(function (x) { return x.id === recId; })[0];
          var fs = (r && r.files) || [];
          var ix = 0;
          for (var i = 0; i < fs.length; i++) if (fs[i].id === id) { ix = i; break; }
          openAttachView(fs, ix);
        });
      });
      Array.prototype.forEach.call(list.querySelectorAll('[data-attdel]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-attdel');
          if (!window.confirm('删除这个附件？')) return;
          FB.delAttach(kind, recId, id);
          idbDel(id);
          refresh();
        });
      });
    }
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      var chain = Promise.resolve(), skipped = 0;
      files.forEach(function (f) {
        chain = chain.then(function () {
          if (f.size > 5 * 1048576) { skipped++; return; }
          // v25：附件 id 带账套前缀，清理孤儿时才能分清是哪个账套的
          var fid = FB.newAttachId();
          ST._newFiles = ST._newFiles || {};
          ST._newFiles[fid] = 1;
          return idbPut({ id: fid, name: f.name, type: f.type, size: f.size, blob: f, at: new Date().toISOString() })
            .then(function () { FB.addAttach(kind, recId, { id: fid, name: f.name, size: f.size, type: f.type }); });
        });
      });
      chain.then(function () {
        input.value = '';
        refresh();
        toast(skipped ? '已添加附件，' + skipped + ' 个超过 5MB 被跳过' : '附件已添加', skipped ? 'warn' : 'ok');
      }).catch(function (e) { toast('附件保存失败：' + e.message, 'err'); });
    });
    bindList();
  }

  // v73：新增单据的默认日期——当前月份就填今天，看的是别的月份才填 1 号
  function defDate() {
    var t = new Date();
    var ym = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
    if (ym === ST.month) return ym + '-' + String(t.getDate()).padStart(2, '0');
    return ST.month + '-01';
  }
  function openRecord(id, prefill) {
    var k = ST.mod, M = MOD[k];
    var rec = id ? FB.records(k).filter(function (r) { return r.id === id; })[0] : null;
    var fs = FB.fields(k);
    var tpls = FB.templates(k);
    var combos = FB.recentCombos(k, 4);
    var tplBar = '<div class="tpl-bar">' +
      '<div class="tpl-line"><span class="tpl-lbl">模板</span>' +
      '<select class="inp sm" id="tplSel"><option value="">选择模板…</option>' +
      tpls.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('') +
      '</select>' +
      '<button class="btn sm ghost" id="tplUse">带出</button>' +
      '<input class="inp sm tpl-name" id="tplName" placeholder="模板名" maxlength="24">' +
      '<button class="btn sm ghost" id="tplSave">存为模板</button>' +
      (tpls.length ? '<button class="btn sm ghost" id="tplDel">删除模板</button>' : '') +
      '</div>' +
      (combos.length ? '<div class="tpl-combos"><span class="tpl-lbl">常用</span>' +
        combos.map(function (c, i) {
          var ex = [];
          Object.keys(c.extra || {}).forEach(function (ek) {
            var ev = c.extra[ek];
            if (ev && ev !== c.dim) ex.push(ev);
          });
          return '<button type="button" class="tpl-chip" data-combo="' + i + '" title="点一下带出事项/往来单位/维度' + (ex.length ? '，以及 ' + esc(ex.join(' / ')) : '') + '">' +
            esc(c.title || '—') + (c.party ? ' · ' + esc(c.party) : '') + (ex.length ? ' · ' + esc(ex.join('/')) : '') +
            (c.count > 1 ? ' ×' + c.count : '') + '</button>';
        }).join('') + '</div>' : '') +
      '</div>';
    /* v80：应收 / 应付 / 收入的表单先说清口径 —— 正式账走对账单，这里录的是零星往来。 */
    var originNote = '';
    if (!rec && (k === 'income' || k === 'receivable' || k === 'payable')) {
      var oc = FB.stmtBookCheck(k === 'income' ? 'receivable' : k, ST.month);
      originNote = '<div class="adv-note origin-note"><b>正式账以「月度对账单」为准</b>' +
        '，这里录的是临时 / 零星往来。' +
        (oc.hasStmt
          ? '本月已导过对账单。同客户同月同额的单据会被识别为重复，不会两边都算。'
          : '本月还没导对账单，月底导一次就能和这里的手工单一起核对。') + '</div>';
    }
    var body = tplBar + originNote + '<div class="form-grid">';
    /* v73：不常填的字段（show:0，比如合同号、现金流项目）收进「更多字段」，
       常用表单从十几项降到七八项；展开状态记在 ST 上，同一会话里保持。 */
    var extraBody = '', extraN = 0;
    ST._fldMore = ST._fldMore || {};
    var showMore = !!ST._fldMore[k];
    fs.forEach(function (f) {
      if (f.k === 'id') return;
      // Q-1：收入单的「回款金额」是收款单的分摊结果，不允许手填
      if (k === 'income' && f.k === 'collected') return;
      // P0-2：账龄 / 逾期天数由日期自动算，不需要手填
      if (f.k === 'ageDays') return;
      // v15：「损益联动」由补齐动作自动写入，不允许手填
      if (f.k === 'linkedPnl') return;
      var v = (prefill && prefill[f.k] != null && prefill[f.k] !== '')
        ? prefill[f.k]
        : (rec ? (rec[f.k] == null ? '' : rec[f.k]) : (f.type === 'date' ? defDate() : ''));
      if (!rec && f.k === 'status') v = '已完成';
      var cell = '<div class="field' + (f.type === 'text' && f.k === 'title' ? ' span2' : '') + '">' +
        '<label for="fld_' + esc(f.k) + '">' + esc(f.label) + (f.req ? '<em>*</em>' : '') + '</label>' + fieldInput(f, v, k) + '</div>';
      if (f.show === 0 && !f.req && f.k !== 'title' && f.k !== 'date' && f.k !== 'amount') { extraBody += cell; extraN++; }
      else body += cell;
    });
    if (extraN) {
      body += '<div class="fld-more' + (showMore ? ' on' : '') + '"><button type="button" class="fld-more-btn" id="fldMoreBtn">' +
        (showMore ? '收起不常用字段' : '更多字段（' + extraN + ' 项：合同号 / 现金流项目等）') + '</button>' +
        '<div class="fld-more-body">' + extraBody + '</div></div>';
    }
    body += '</div>';
    var pl = FB.partyOptions(k, 60);
    if (pl.length) body += '<datalist id="dl_party">' + pl.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>';
    var ol = FB.ownerOptions ? FB.ownerOptions() : [];
    if (ol.length) body += '<datalist id="dl_owner">' + ol.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>';
    if (k === 'invoice') body += linesHTML(rec);
    if (k === 'collect') body += '<div class="settle-hint" id="settleHint"></div>';
    if (rec) body += attachHTML(rec);
    else body += '<div class="att-box"><div class="att-head"><span class="att-title">附件</span><span class="att-hint">保存这条记录后，可以在这里添加发票、回单、合同扫描件。</span></div></div>';
    if (k === 'income') {
      var colNow = rec ? FB.collectedOf(rec) : 0;
      body += '<div class="settle-hint" id="collectHint">' +
        '回款到账由「应收催收」里的收款单自动汇总：' + (rec ? '当前已回款 <b>¥' + colNow.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '</b>' : '保存后按收款单实时累计') +
        '。想登记客户回款，请到「应收催收」新增收款单。</div>';
    }
    if (k === 'cost') {
      body += '<div class="settle-hint" id="matStdHint"></div>';
    }
    if (k === 'fund') {
      body += '<div class="flow-hint" id="titleHabit"></div>';
    }
    if (k === 'expense' || k === 'budget') {
      body += '<div class="settle-hint" id="budgetHint"></div>';
    }
    if (k === 'income' || k === 'expense') {
      body += '<div class="settle-hint" id="diffHint"></div>';
    }
    if (k === 'income' || k === 'expense') {
      var af = rec ? FB.actualFlowOf(k, rec.id) : [];
      var afAmt = af.reduce(function (a, f) { return a + (+f.amount || 0); }, 0);
      body += '<div class="settle-hint" id="actualHint">' +
        (k === 'income'
          ? '「实际到账金额」填客户真正打进来的钱：填了会自动生成一条<b>资金流入</b>流水（实收 · 事项），资金余额与现金流量表同步变化；留空或 0 表示这笔收入本月还没收到钱。'
          : '「实际付款金额」填真正付出去的钱：填了会自动生成一条<b>资金流出</b>流水（实付 · 事项），资金余额与现金流量表同步变化；留空或 0 表示这笔支出本月还没付钱。') +
        (afAmt > 0 ? ' 当前已生成流水 <b>¥' + afAmt.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + '</b>。' : '') +
        '</div>';
    }

    var mask = modal({
      eyebrow: '数据录入',
      title: (id ? '编辑' : '新增') + FB.moduleName(k) + '记录',
      sub: '带 * 为必填项，保存后自动联动所有统计与图表',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn ghost" id="saveNext" title="保存后接着录下一条（Alt+Enter）">' + (id ? '保存并下一条' : '保存并继续') + '</button>' +
        '<button class="btn primary" id="saveRec">' + (id ? '保存修改' : '保存') + '</button>'
    });

    (function bindMore() {
      var mb = mask.querySelector('#fldMoreBtn');
      if (!mb) return;
      mb.addEventListener('click', function () {
        var box = mb.parentNode;
        var on = box.classList.toggle('on');
        ST._fldMore[k] = on;
        mb.textContent = on ? '收起不常用字段' : ('更多字段（' + box.querySelectorAll('.field').length + ' 项：合同号 / 现金流项目等）');
      });
    })();

    if (id) bindAttach(mask, k, id);
    // v66：日期框旁边的「今天」按钮
    $$('.date-today', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-today');
        var inp = mask.querySelector('#fld_' + key);
        if (!inp) return;
        var d = new Date();
        inp.value = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
    if (k === 'invoice') bindLines(mask);
    // v71：把方向改成「进项」时自动预选「待认证」—— 没勾选抵扣就不能抵，
    // 否则用户填完进项票，应交增值税还是按全额算（少算）。只在用户切换方向时动，
    // 打开老单据不自动改它的认证状态。
    if (k === 'invoice') {
      var _dirSel = mask.querySelector('[data-k="ivDir"]');
      var _verSel = mask.querySelector('[data-k="verified"]');
      if (_dirSel && _verSel) {
        _dirSel.addEventListener('change', function () {
          var isIn = String(_dirSel.value || '').indexOf('进') >= 0;
          if (isIn && !_verSel.value) _verSel.value = '待认证';
        });
      }
    }
    bindCalc(mask, fs);
    bindGuard(mask, k, fs);
    if (k === 'fund') bindTitleHabit(mask, rec);

    (function bindTpl() {
      var setF = function (key, val) {
        var el = mask.querySelector('[data-k="' + key + '"]');
        if (!el || val == null || val === '') return;
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      var useBtn = mask.querySelector('#tplUse');
      if (useBtn) useBtn.addEventListener('click', function () {
        var id2 = mask.querySelector('#tplSel').value;
        if (!id2) { toast('先选一个模板', 'warn'); return; }
        var t = FB.useTemplate(id2);
        if (!t) return;
        Object.keys(t.fields || {}).forEach(function (key) { setF(key, t.fields[key]); });
        toast('已带出模板「' + t.name + '」，改完金额直接保存', 'ok');
      });
      var saveBtn = mask.querySelector('#tplSave');
      if (saveBtn) saveBtn.addEventListener('click', function () {
        var nameEl = mask.querySelector('#tplName');
        var nm = String(nameEl.value || '').trim();
        if (!nm) { toast('给模板起个名字，比如「华东商贸·产品销售」', 'warn'); nameEl.focus(); return; }
        var data = {};
        fs.forEach(function (f) {
          var el = mask.querySelector('[data-k="' + f.k + '"]');
          if (el && el.value !== '') data[f.k] = el.value;
        });
        FB.addTemplate(k, nm, data);
        toast('模板「' + nm + '」已保存，下次新增直接带出', 'ok');
        var keep = {};
        fs.forEach(function (f) {
          var el2 = mask.querySelector('[data-k="' + f.k + '"]');
          if (el2) keep[f.k] = el2.value;
        });
        closeModal(mask); openRecord(id, keep);
      });
      var delBtn = mask.querySelector('#tplDel');
      if (delBtn) delBtn.addEventListener('click', function () {
        var id2 = mask.querySelector('#tplSel').value;
        if (!id2) { toast('先选一个模板', 'warn'); return; }
        FB.removeTemplate(id2);
        toast('模板已删除', 'warn');
        var keep2 = {};
        fs.forEach(function (f) {
          var el3 = mask.querySelector('[data-k="' + f.k + '"]');
          if (el3) keep2[f.k] = el3.value;
        });
        closeModal(mask); openRecord(id, keep2);
      });
      var chips = mask.querySelectorAll('[data-combo]');
      Array.prototype.forEach.call(chips, function (b) {
        b.addEventListener('click', function () {
          var c = combos[+b.getAttribute('data-combo')];
          if (!c) return;
          setF('title', c.title); setF('party', c.party); setF('dim', c.dim);
          var filled = 0;
          Object.keys(c.extra || {}).forEach(function (ek) {
            if (c.extra[ek] && document.getElementById('fld_' + ek)) { setF(ek, c.extra[ek]); filled++; }
          });
          toast('已带出「' + (c.title || '') + '」' + (filled ? '，连带 ' + filled + ' 个下拉项' : ''), 'ok');
        });
      });
    })();

    if (k === 'collect') {
      var refreshHint = function () {
        var amtEl = mask.querySelector('[data-k="recovered"]') || mask.querySelector('[data-k="amount"]');
        var partyEl = mask.querySelector('[data-k="party"]');
        var amt = amtEl ? (+String(amtEl.value).replace(/,/g, '') || 0) : 0;
        var party = partyEl ? String(partyEl.value).trim() : '';
        var hint = mask.querySelector('#settleHint');
        if (!hint) return;
        if (!FB.autoSettle()) {
          hint.innerHTML = '<span class="sh-warn">自动冲销已关闭：本次收款只记账，不冲减应收</span>';
          return;
        }
        if (!amt) {
          hint.innerHTML = '填写收款金额后，会按「同客户优先、日期最早优先」自动冲销应收未收余额';
          return;
        }
        // v88：税点另收的那部分不冲欠款 —— 预览要用「扣掉税点之后」的钱
        var taxEl = mask.querySelector('[data-k="taxExtra"]');
        var taxModeEl = mask.querySelector('[data-k="taxExtraNotOffset"]');
        var taxX = taxEl ? (numInput(taxEl.value) || 0) : 0;
        var taxJoin = taxModeEl && String(taxModeEl.value).indexOf('并入') === 0;
        var settleAmt = (taxX > 0.005 && !taxJoin) ? Math.max(0, amt - taxX) : amt;
        var pv = FB.settlePreview(settleAmt, party, ST.month);
        var taxNote = (taxX > 0.005 && !taxJoin)
          ? '<br>其中 <b>' + moneyFmt(taxX) + '</b> 是「税点另收」，单独记进税费台账，不冲欠款' +
            (taxJoin ? '' : '（要把它当货款冲掉，把「税点是否冲货款」改成「并入货款」）')
          : '';
        hint.innerHTML = (pv.applied.length
          ? '将冲销 <b>' + pv.applied.length + '</b> 笔应收，合计 <b>' + moneyFmt(pv.total) + '</b>' +
            (pv.leftover > 0.005 ? '；多出的 <b>' + moneyFmt(pv.leftover) + '</b> 会记成 <b>预收</b>（不是欠款变多）' : '')
          : '当前没有可冲销的应收未收余额，这笔钱会全额记成 <b>预收</b>') + taxNote;
      };
      ['recovered', 'amount', 'party', 'taxExtra', 'taxExtraNotOffset'].forEach(function (key) {
        var el = mask.querySelector('[data-k="' + key + '"]');
        if (!el) return;
        el.addEventListener('input', refreshHint);
        el.addEventListener('change', refreshHint);
      });
      refreshHint();
    }

    function collectData() {
      var data = {};
      var bad = null;
      fs.forEach(function (f) {
        var el = mask.querySelector('[data-k="' + f.k + '"]');
        if (!el) return;
        var val = el.value;
        if (f.type === 'money' || f.type === 'number') {
          val = val === '' ? '' : numInput(val);
          if (isNaN(val)) val = '';
        }
        if (f.type === 'percent') {
          val = val === '' ? '' : +String(val).replace(/%/g, '');
          if (isNaN(val)) val = '';
        }
        if (f.req && (val === '' || val == null)) bad = bad || f.label;
        data[f.k] = val;
      });
      if (bad) { toast('请填写「' + bad + '」', 'err'); return null; }
      if (k === 'invoice') {
        var ls = readLines(mask);
        if (ls.length) data.lines = ls; else data.lines = [];
      }
      return data;
    }

    // E1（v23）：保存并继续——日期、往来单位、维度这些「上下文」留着，只清事项和金额
    var added = 0;
    function resetForNext() {
      var keep = ['date', 'customer', 'supplier', 'party', 'dim', 'budgetItem', 'account', 'cashFlow', 'category', 'type'];
      fs.forEach(function (f) {
        var el = mask.querySelector('[data-k="' + f.k + '"]');
        if (!el) return;
        if (keep.indexOf(f.k) >= 0) return;
        if (f.type === 'select' && f.req) return;
        if (el.type === 'checkbox') { el.checked = false; return; }
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      var target = mask.querySelector('[data-k="amount"]') || mask.querySelector('[data-k="title"]') || mask.querySelector('[data-k="date"]');
      if (target) target.focus();
    }

    function submit(keepOpen) {
      var data = collectData();
      if (!data) return;
      // Q3（v23）：疑似重复录入——同日期 + 同金额 + 同往来单位，先问一句
      if (!id) {
        var dup = FB.findDuplicate(k, data);
        if (dup.length) {
          var d0 = dup[0];
          if (!window.confirm('可能重复录入：' + String(data.date || '').slice(0, 10) + ' 已经有一条「' +
            (d0.title || '（无事项）') + '」' + moneyFmt(+d0.amount || 0) + '。\n确定还要再录一条吗？')) return;
        }
      }
      /* v88 P0-2：收钱别记成新开单（指南 4.2.1）。
         小白最常犯、最难发现的错：客户还钱，他去「新增应收/收入」记一笔 ——
         欠款不减反增（7000 → 12000），月底对账才发现。
         这里保存前探一下：同客户 + 金额等于某张未结单（或差在抹零额度内）。
         只提醒不改行为；点「取消」直接把他带到收款表单，欠款就变成减少。 */
      if (!id) {
        var g = null;
        try { g = FB.newReceiptGuard(k, data); } catch (e0) { g = null; }
        if (g) {
          var g0 = g.hits[0];
          var sameAmt = Math.abs(g0.diff) <= 0.005;
          var okNew = window.confirm(
            '等一下 —— 这更像是「客户还钱」，不是「新开一张单」。\n\n' +
            g.party + ' 手上还有 ' + g.hits.length + ' 张没结的应收，其中「' + (g0.title || '（无事项）') +
            '」还欠 ' + moneyFmt(g0.open) + '。\n' +
            (sameAmt ? '你填的 ' + moneyFmt(g.amount) + ' 和这张正好一样。\n'
                     : '你填的 ' + moneyFmt(g.amount) + ' 和它只差 ' + moneyFmt(g0.diff) + '（像是抹零）。\n') +
            '\n· 是收到钱 → 点「取消」，我带你按「收款」记，欠款会减少\n' +
            '· 确实又开了一张新单 → 点「确定」，欠款会增加\n');
          if (!okNew) {
            var pre = { date: data.date || (ST.month + '-01'), party: g.party, amount: g.amount,
              recovered: g.amount, title: '收到' + g.party + '货款' };
            closeModal(mask);
            // v88：openRecord 的第一个参数是「记录 id」，要跳到别的模块得先切模块再开空表单，
            // 直接 openRecord('collect', pre) 会把 'collect' 当 id、还留在应收模块里 —— 试过，开出来是「编辑应收账款」。
            ST.mod = 'collect'; ST.page = 1; ST.q = ''; ST.sel = {};
            render();
            toast('已转到「收款」——保存后欠款减少，不是增加', 'info');
            openRecord(null, pre);
            return;
          }
        }
      }
      var recMonth = String(data.date || '').slice(0, 7);
      var saved = null;
      if (id) {
        saved = FB.updateRecord(k, id, data);
        if (!saved) { closedToast(); return; }
        toast('已更新 1 条记录');
      } else {
        saved = FB.addRecord(k, data);
        if (!saved) { closedToast(); return; }
        toast('已新增 1 条记录');
      }
      if (k === 'collect' && saved && saved.applied && saved.applied.length) {
        toast('已自动冲销应收 ' + saved.applied.length + ' 笔，共 ' + moneyFmt(saved.settled || 0), 'ok');
      }
      // v73：编辑时点「保存并下一条」——改完这条，直接开一张新单，沿用日期/对象/维度
      if (keepOpen && id) {
        var pfNext = {};
        ['date', 'party', 'customer', 'supplier', 'dim', 'budgetItem', 'account', 'cashFlow', 'category', 'type'].forEach(function (kk) {
          if (saved && saved[kk] != null && saved[kk] !== '') pfNext[kk] = saved[kk];
        });
        closeModal(mask);
        render();
        openRecord(null, pfNext);
        toast('已保存，接着录下一条', 'ok');
        return;
      }
      // E1（v23）：保存并继续——表单留着，接着录下一条
      if (keepOpen && !id) {
        added++;
        resetForNext();
        toast('已连续录入 ' + added + ' 条，接着录下一条（Alt+Enter 可以更快）', 'ok');
        return;
      }
      // P0-3：已关账月份的改动已被 FB 层拦下（除非设置里允许强制修改）
      if (recMonth && FB.isClosed(recMonth)) {
        setTimeout(function () { toast(U.mLabel(recMonth) + ' 已关账，本次改动会让该月报表与已关账口径不一致', 'warn'); }, 260);
      }
      closeModal(mask);
      // P0-2：录入的日期不在当前查看月份时，自动跳到该月，避免「录完就找不到」
      if (recMonth && recMonth !== ST.month && /^\d{4}-\d{2}$/.test(recMonth)) {
        ST.month = recMonth; ST.page = 1; ST.sel = {};
        render();
        toast('该记录属于 ' + U.mLabel(recMonth) + '，已自动切换过去', 'warn');
        return;
      }
      render();
    }

    // v31：成本记录按「事项」里的物料名自动带出标准单价 / 标准用量（只在用户没填时）
    if (k === 'cost') {
      var mHint = mask.querySelector('#matStdHint');
      var titleEl = mask.querySelector('[data-k="title"]');
      var priceEl = mask.querySelector('[data-k="stdPrice"]');
      var qtyEl = mask.querySelector('[data-k="stdQty"]');
      function fillStd() {
        var hit = FB.materialFind(titleEl ? titleEl.value : '');
        if (!hit) { mHint.innerHTML = '没有匹配到物料标准表里的物料；填了「单位标准成本」也能做整体对比，但要拆价格/用量差异，需要标准单价和标准用量。'; return; }
        var filled = [];
        if (priceEl && +hit.stdPrice > 0 && !numInput(priceEl.value)) { priceEl.value = String(hit.stdPrice); filled.push('标准单价 ¥' + hit.stdPrice); }
        if (qtyEl && +hit.stdQty > 0 && !numInput(qtyEl.value)) { qtyEl.value = String(hit.stdQty); filled.push('标准用量 ' + hit.stdQty + (hit.unit ? ' ' + hit.unit : '')); }
        mHint.innerHTML = '已匹配物料「<b>' + esc(hit.name) + '</b>」' +
          (filled.length ? '，自动带出 ' + filled.join('、') : '，标准单价/用量你已经填了，不覆盖') +
          '。要改去成本页工具栏「物料标准表」。';
      }
      if (titleEl) titleEl.addEventListener('input', fillStd);
      if (titleEl) titleEl.addEventListener('change', fillStd);
      fillStd();
    }
    mask.querySelector('#saveRec').addEventListener('click', function () { submit(false); });
    var sn = mask.querySelector('#saveNext');
    if (sn) sn.addEventListener('click', function () { submit(true); });
  }

  function closedToast() {
    var b = FB.lastClosedBlock ? FB.lastClosedBlock() : null;
    FB.clearClosedBlock && FB.clearClosedBlock();
    var m = b && b.month ? U.mLabel(b.month) : '该月份';
    toast(m + ' 已关账，不能改数。要改先在「月结与期初」里开账，或在设置里允许修改已关账月份', 'err');
  }

  /* v70：一张票多个税率（13% 货物 + 6% 服务）—— 以前只能拆成两张票。
     明细存在时，金额与税额以明细合计为准（core 的 autoInvoiceTax 会重算）。 */
  function linesHTML(rec) {
    var ls = (rec && Array.isArray(rec.lines)) ? rec.lines : [];
    var rows = ls.length ? ls : [{}];
    var body = rows.map(function (l) { return lineRowHTML(l); }).join('');
    return '<div class="ln-box" id="lnBox"><div class="ln-head"><span class="ln-title">多税率明细<i>（可选：一张票有多个税率时填这里，金额按不含税）</i></span>' +
      '<button type="button" class="btn sm ghost" id="lnAdd">+ 加一行</button></div>' +
      '<div class="ln-rows" id="lnRows">' + body + '</div>' +
      '<div class="ln-sum" id="lnSum"></div></div>';
  }
  function lineRowHTML(l) {
    l = l || {};
    // v71：名称给一个物料/服务候选（选了自动带税率），不用每次手打再手选税率
    var mats = [];
    try { mats = FB.materialList ? FB.materialList() : []; } catch (e) { mats = []; }
    var dl = mats.filter(function (m) { return m.name && m.taxRate; }).map(function (m) {
      return '<option value="' + esc(m.name) + '" data-rate="' + esc(m.taxRate) + '">' + esc(m.taxRate) + '</option>';
    }).join('');
    return '<div class="ln-row">' +
      '<input class="inp sm ln-name" data-ln="name" list="dl_ln_name" placeholder="货物或服务名称" value="' + esc(l.name || '') + '">' +
      (dl ? '<datalist id="dl_ln_name">' + dl + '</datalist>' : '') +
      '<input class="inp sm num ln-amt" data-ln="amount" inputmode="decimal" placeholder="金额" value="' + esc(l.amount == null ? '' : l.amount) + '">' +
      '<input class="inp sm ln-rate" data-ln="rate" placeholder="税率" value="' + esc(l.rate == null ? '' : l.rate) + '" list="dl_ln_rate">' +
      '<button type="button" class="ln-del" title="删掉这行">×</button>' +
      '</div>';
  }
  // v71：选了物料就带出它的税率（没选/物料没设税率就留空，仍可手填）
  function bindLineRate(mask) {
    $$('.ln-row', mask).forEach(function (row) {
      var nameEl = row.querySelector('[data-ln="name"]');
      var rateEl = row.querySelector('[data-ln="rate"]');
      if (!nameEl || !rateEl) return;
      nameEl.addEventListener('change', function () {
        var v = String(nameEl.value || '').trim();
        if (!v) return;
        var r = '';
        try { r = FB.materialRate ? FB.materialRate(v) : ''; } catch (e) { r = ''; }
        if (r && !String(rateEl.value || '').trim()) rateEl.value = r;
      });
    });
  }
  function readLines(mask) {
    var out = [];
    $$('.ln-row', mask).forEach(function (row) {
      var name = (row.querySelector('[data-ln="name"]') || {}).value || '';
      var amt = numInput((row.querySelector('[data-ln="amount"]') || {}).value);
      var rate = (row.querySelector('[data-ln="rate"]') || {}).value || '';
      if (!isFinite(amt) || Math.abs(amt) < 0.005) return;
      out.push({ name: String(name).trim(), amount: amt, rate: String(rate).trim() });
    });
    return out;
  }

  function fieldInput(f, v, k) {
    var id = ' id="fld_' + esc(f.k) + '" data-k="' + f.k + '"';
    if (f.type === 'select') {
      var opts = FB.fieldOptions(k, f.k);
      var cur = v === '' || v == null ? '' : String(v);
      var html = '<select class="inp"' + id + '>';
      html += '<option value=""' + (cur === '' ? ' selected' : '') + '>请选择</option>';
      opts.forEach(function (o) {
        html += '<option value="' + esc(o) + '"' + (String(o) === cur ? ' selected' : '') + '>' + esc(o) + '</option>';
      });
      if (cur && opts.indexOf(cur) < 0) html += '<option value="' + esc(cur) + '" selected>' + esc(cur) + '</option>';
      return html + '</select>';
    }
    if (f.type === 'date') {
      // v66：默认值给的是月初（ST.month+'-01'），一个人做账时几乎总要改成今天 ——
      // 加一个「今天」按钮，点一下就把日期变成今天，省掉手点日历。
      return '<span class="date-wrap"><input class="inp" type="date"' + id + ' value="' + esc(String(v).slice(0, 10)) + '">' +
        '<button type="button" class="date-today" data-today="' + esc(f.k) + '" title="设为今天">今天</button></span>';
    }
    if (f.type === 'money' || f.type === 'number') {
      // 用 text + inputmode：既能写「12.5万」「1,200」，又能保证千分位不被 number 类型吃掉
      return '<input class="inp num" type="text" inputmode="' + (f.type === 'money' ? 'decimal' : 'numeric') + '"' + id +
        ' value="' + esc(v === '' || v == null ? '' : (f.type === 'money' ? String(v) : String(v))) + '"' +
        ' placeholder="' + (f.type === 'money' ? '0.00（可写 12.5万 / 1200*1.13）' : '0（可写 3千 / 12*8）') + '">' +
        '<span class="calc-out" id="calc_' + esc(f.k) + '" aria-hidden="true"></span>';
    }
    if (f.type === 'rate') {
      // v70：税率可输入。常用档做成候选，但允许手写 5 / 1.5 / 免税
      /* v80：税率档位可由用户在设置里自定义（3.5%、1.5% 都能加），读不到才用内置默认 */
      var ropts = (FB.rateOptions && FB.rateOptions().length ? FB.rateOptions() : (f.options || ['13%', '9%', '6%', '5%', '3%', '1%', '0%']));
      var rid = 'dl_rate_' + esc(f.k);
      var rh = '<input class="inp" type="text" list="' + rid + '"' + id + ' value="' + esc(v == null ? '' : v) +
        '" placeholder="13%（可写 5 / 1.5 / 免税）" autocomplete="off"><datalist id="' + rid + '">';
      ropts.forEach(function (o) { rh += '<option value="' + esc(o) + '">'; });
      rh += '<option value="免税"></datalist>';
      return rh;
    }
    if (f.type === 'combo') {
      // v70：税种可输入（房产税 / 残保金 / 环保税，固定 5 档装不下）
      var copts = (f.options || []);
      var cid = 'dl_combo_' + esc(f.k);
      var ch = '<input class="inp" type="text" list="' + cid + '"' + id + ' value="' + esc(v == null ? '' : v) +
        '" placeholder="选择或直接输入" autocomplete="off"><datalist id="' + cid + '">';
      copts.forEach(function (o) { ch += '<option value="' + esc(o) + '">'; });
      ch += '</datalist>';
      return ch;
    }
    if (f.type === 'percent') {
      return '<input class="inp num" type="number" step="0.01"' + id + ' value="' + esc(v) + '" placeholder="0.00"><span class="suffix">%</span>';
    }
    var dl = ['party', 'supplier', 'customer', 'applicant'].indexOf(f.k) >= 0
      ? ' list="dl_party" autocomplete="off"'
      : (f.k === 'owner' ? ' list="dl_owner" autocomplete="off"' : '');
    return '<input class="inp" type="text"' + id + dl + ' value="' + esc(v) + '">';
  }

  function confirmDelete(id) {
    var rec = FB.records(ST.mod).filter(function (r) { return r.id === id; })[0];
    if (!rec) return;
    var title = rec.title || rec.id;
    var mask = modal({
      title: '删除这条记录？', sub: title + ' · ' + (rec.date || ''), size: 'narrow',
      body: '<p class="modal-text">删除后该月统计、环比、同比与图表都会重新计算。此操作不可撤销，如需保留请先做数据备份。</p>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn danger" id="okDel">确认删除</button>'
    });
    mask.querySelector('#okDel').addEventListener('click', function () {
      FB.deleteRecord(ST.mod, id);
      delete ST.sel[id];
      closeModal(mask);
      toast('已删除 1 条记录');
      render();
    });
  }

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

  /* ---------------- 三大财务报表 ---------------- */
  function rptVal(v) {
    if (v === '' || v == null) return '';
    if (typeof v === 'string' && v.charAt(0) === '-') {
      var n = +String(v).slice(1).replace(/,/g, '');
      return isNaN(n) ? esc(v) : '-' + moneyFmt(n);
    }
    var x = +String(v).replace(/,/g, '');
    return isNaN(x) ? esc(v) : moneyFmt(x);
  }
  function reportTable(rows, cols) {
    var h = '<table class="rpt"><tbody>';
    rows.forEach(function (r) {
      var cls = [r.total ? 'rpt-total' : '', r.aux ? 'rpt-aux' : ''].filter(Boolean).join(' ');
      h += '<tr' + (cls ? ' class="' + cls + '"' : '') + '>' +
        '<td class="rpt-label" style="padding-left:' + (8 + (r.level || 0) * 16) + 'px">' + esc(r.label) + '</td>' +
        '<td class="rpt-num' + (r.strong ? ' strong' : '') + '">' + rptVal(r.value) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  // 打印专用：把内容塞进 body 下的 #printArea，配合 CSS 只印它
  function printArea(html, footOverride) {
    var d = document.getElementById('printArea');
    if (!d) { d = document.createElement('div'); d.id = 'printArea'; document.body.appendChild(d); }
    // v18：每页页脚落款 —— 散页后还知道这是哪套账、哪个月的、什么时候打的
    var bk = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var foot = '<div class="print-foot">' + esc(bk) + ' · ' + esc(U.mLabel(ST.month)) + ' · 打印于 ' +
      new Date().toLocaleString('zh-CN', { hour12: false }) + '</div>';
    d.innerHTML = html + (footOverride == null ? foot : footOverride);
    document.body.classList.add('printing');
    window.print();
    setTimeout(function () { document.body.classList.remove('printing'); }, 400);
  }

  // P1（v25）：打印「本页」—— 只印当前模块当前的筛选结果，而不是整个工作台。
  // 原来 case 'print' 直接调 window.print()，没有填 #printArea，把侧栏、工具栏、图全打出来了。
  function printCurrentPage() {
    if (ST.mod === 'overview') { toast('总览页没有表格，请到具体模块再打印', 'warn'); return; }
    var fs = FB.visibleFields(ST.mod);
    var rows = filteredRows();
    if (!rows.length) { toast('当前没有可打印的记录', 'warn'); return; }
    var M = MOD[ST.mod] || {};
    var title = (M.name || ST.mod) + '明细表';
    var subBits = [U.mLabel(ST.month)];
    if (ST.q) subBits.push('筛选：' + ST.q);
    subBits.push('共 ' + rows.length + ' 条');
    var bkName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var stampStr = new Date().toLocaleString('zh-CN', { hour12: false });
    var PER_PAGE = { a4: 26, letter: 28, a5: 18 }[ST.printSize] || 26;
    var pages = [];
    for (var i = 0; i < rows.length; i += PER_PAGE) pages.push(rows.slice(i, i + PER_PAGE));
    if (!pages.length) pages = [[]];
    var h = '';
    pages.forEach(function (pageRows, pi) {
      h += '<div class="pa-page">';
      h += '<h1>' + esc(title) + '</h1><p class="pa-sub">' + esc(subBits.join(' · ')) + '</p>';
      h += '<table class="pa-tbl"><thead><tr>' +
        fs.map(function (f) { return '<th' + (f.type === 'money' || f.type === 'number' ? ' class="pa-num"' : '') + '>' + esc(f.label) + '</th>'; }).join('') +
        '</tr></thead><tbody>';
      pageRows.forEach(function (r) {
        h += '<tr>' + fs.map(function (f) {
          var v = r[f.k];
          var txt;
          if (f.type === 'money') txt = moneyFmt(+v || 0);
          else if (f.type === 'number') txt = U.num(+v || 0);
          else if (f.type === 'percent') txt = (+v || 0) + '%';
          else txt = (v == null || v === '') ? '' : String(v);
          var isNum = f.type === 'money' || f.type === 'number' || f.type === 'percent';
          return '<td' + (isNum ? ' class="pa-num"' : '') + '>' + esc(txt) + '</td>';
        }).join('') + '</tr>';
      });
      h += '</tbody></table>';
      h += '<div class="print-foot pa-foot">' + esc(bkName) + ' · ' + esc(U.mLabel(ST.month)) +
        ' · 第 ' + (pi + 1) + ' 页 / 共 ' + pages.length + ' 页 · 打印于 ' + esc(stampStr) + '</div>';
      h += '</div>';
    });
    // 金额类合计：附在最后一页表格下方
    var moneyFs = fs.filter(function (f) { return f.type === 'money'; });
    if (moneyFs.length) {
      var tot = '<p class="pa-chk">合计（本页筛选 ' + rows.length + ' 条）：' + moneyFs.map(function (f) {
        var t = 0;
        rows.forEach(function (r) { t += +r[f.k] || 0; });
        return esc(f.label) + ' ' + moneyFmt(t);
      }).join(' · ') + '</p>';
      h = h.replace(/<\/table>(<div class="print-foot pa-foot">[\s\S]*?)<\/div><\/div>$/, '</table>' + '<DIVTOT>' + '$1</div></div>');
      h = h.replace('<DIVTOT>', tot);
    }
    printArea(h, '');
  }

  // ================= v11：报表期间（本月 / 本季 / 本年累计 / 上年同期） =================
  function rptPeriod(key) {
    var m = ST.month;
    if (key === 'quarter') {
      var q = FB.quarterRange(m);
      return { key: key, mode: 'quarter', from: q.from, to: q.to, name: q.name, label: U.mLabel(q.from) + ' — ' + U.mLabel(q.to) };
    }
    if (key === 'ytd') {
      var y = FB.ytdRange(m);
      return { key: key, mode: 'year', from: y.from, to: y.to, name: '本年累计', label: U.mLabel(y.to).slice(0, 4) + ' 年 1–' + (+m.slice(5)) + ' 月累计' };
    }
    if (key === 'last') {
      var ly = FB.sameMonthLastYear(m);
      var lyM = String(ly || '').slice(0, 7) || String((+m.slice(0, 4) - 1)) + m.slice(4);
      var p2 = FB.periodOf(m, 'month');
      var prevY = String(+m.slice(0, 4) - 1) + m.slice(4);
      return { key: key, mode: 'month', from: prevY, to: prevY, name: '上年同期', label: U.mLabel(prevY) + '（上年同期）' };
    }
    return { key: 'month', mode: 'month', from: m, to: m, name: '本月', label: U.mLabel(m) };
  }
  // 按期间取三大报表数据（资产负债表取期末，现金流量表走区间）
  function reportData(p) {
    var is;
    if (p.from === p.to) {
      is = FB.incomeStatement(p.from);
    } else {
      is = FB.incomeStatementRange(p.from, p.to);
    }
    is.label = p.label;
    var bs = FB.balanceSheetRange(p.from, p.to);
    bs.label = (bs.asOf === p.to ? U.mLabel(p.to) : U.mLabel(bs.asOf)) + ' 期末';
    var cf = (p.from === p.to) ? FB.cashFlow(p.from) : FB.cashFlowRange(p.from, p.to);
    cf.label = p.label;
    return { is: is, bs: bs, cf: cf };
  }
  function rptFileTag(p) {
    if (p.key === 'quarter') return U.mLabel(p.to).slice(0, 4) + '年第' + (+p.to.slice(5) > 9 ? Math.ceil(+p.to.slice(5) / 3) : Math.ceil(+p.to.slice(5) / 3)) + '季度';
    if (p.key === 'ytd') return U.mLabel(p.to).slice(0, 4) + '年1-' + (+p.to.slice(5)) + '月累计';
    if (p.key === 'last') return U.mLabel(p.from).slice(0, 4) + '年' + (+p.from.slice(5)) + '月(上年同期)';
    return U.mLabel(p.to).slice(0, 4) + '年' + (+p.to.slice(5)) + '月';
  }
  // P1-3：三张表一起导成 Excel（一个工作簿三个工作表），v11 支持按期间导出
  function reportAoa(periodKey) {
    var p = rptPeriod(periodKey || 'month');
    var d = reportData(p);
    var is = d.is, bs = d.bs, cf = d.cf;
    function rowsOf(rs) { return rs.map(function (r) { return [r.label, typeof r.value === 'number' ? Math.round(r.value * 100) / 100 : (r.value || '')]; }); }
    var inc = [['利润表', p.label, '单位：元'], []].concat(rowsOf(is.rows))
      .concat([[], ['营业收入', is.rev], ['净利润', is.netProfit]]);
    var bal = [['资产负债表', bs.label, '单位：元'], []].concat([['资产', '']]).concat(rowsOf(bs.assets))
      .concat([[], ['负债及所有者权益', '']]).concat(rowsOf(bs.liabs)).concat(rowsOf(bs.equity))
      .concat([[], ['平衡校验', bs.balanced ? '资产 = 负债 + 所有者权益' : '未平衡']]);
    var cas = [['现金流量表', p.label, '单位：元'], []].concat(rowsOf(cf.rows))
      .concat([[], ['期初现金', cf.begin], ['本期净增加', cf.net], ['期末现金', cf.end]]);
    // v33：成本差异（三段 + 按物料 + 按部门）也进报表包，以前成本 tab 完全导不出去
    var cst3 = (p.from === p.to) ? FB.costStdCompare(p.to) : FB.costStdCompareRange(p.from, p.to);
    var cstM = (p.from === p.to) ? FB.costByMaterial(p.to) : FB.costByMaterialRange(p.from, p.to);
    var cstP = (p.from === p.to) ? FB.costByParty(p.to) : FB.costByPartyRange(p.from, p.to);
    var cost = [['成本差异 · ' + p.label, '单位：元'], []];
    cost.push(['一、按成本性质']);
    cost.push(['成本性质', '实际成本', '标准成本', '差异', '幅度']);
    cst3.rows.forEach(function (r) {
      var v = (r.std == null) ? '' : Math.round((r.actual - r.std) * 100) / 100;
      var pc = (r.std == null || !r.std) ? '' : Math.round((r.actual - r.std) / Math.abs(r.std) * 1000) / 10 + '%';
      cost.push([r.name, Math.round(r.actual * 100) / 100, r.std == null ? '未设标准' : Math.round(r.std * 100) / 100, v, pc]);
    });
    cost.push(['合计', Math.round(cst3.actual * 100) / 100, cst3.standard == null ? '—' : Math.round(cst3.standard * 100) / 100,
      cst3.variance == null ? '—' : Math.round(cst3.variance * 100) / 100, '']);
    cost.push([], ['二、按物料（哪种料超支最多）']);
    cost.push(['物料', '实际用量', '标准用量', '实际金额', '标准金额', '差异', '价格差异', '用量差异']);
    cstM.groups.forEach(function (g) {
      cost.push([g.name, g.qty, g.stdQty || '', Math.round(g.amount * 100) / 100,
        g.standard == null ? '未设标准' : Math.round(g.standard * 100) / 100,
        g.variance == null ? '' : Math.round(g.variance * 100) / 100,
        g.priceVar == null ? '' : Math.round(g.priceVar * 100) / 100,
        g.qtyVar == null ? '' : Math.round(g.qtyVar * 100) / 100]);
    });
    cost.push(['合计', '', '', Math.round(cstM.amount * 100) / 100, cstM.standard == null ? '—' : Math.round(cstM.standard * 100) / 100,
      cstM.variance == null ? '—' : Math.round(cstM.variance * 100) / 100, '', '']);
    cost.push([], ['三、按部门（承担主体）']);
    cost.push(['部门', '成本金额', '占比', '标准成本', '差异']);
    cstP.parties.forEach(function (x) {
      cost.push([x.name, Math.round(x.amount * 100) / 100, Math.round(x.share * 1000) / 10 + '%',
        x.standard == null ? '未设标准' : Math.round(x.standard * 100) / 100,
        x.variance == null ? '' : Math.round(x.variance * 100) / 100]);
    });
    cost.push(['合计', Math.round(cstP.amount * 100) / 100, '100%', '', cstP.variance == null ? '—' : Math.round(cstP.variance * 100) / 100]);
    // v34：责任预算（部门预算 vs 部门实际）
    var obp = (p.from === p.to) ? FB.ownerBudget(p.to) : FB.ownerBudgetRange(p.from, p.to);
    var obRows = [['责任预算 · ' + p.label, '单位：元'], [],
      ['责任部门', '预算', '预算口径实际', '执行率', '差额（超支为正）', '部门成本', '部门费用', '预算科目']];
    obp.list.forEach(function (x) {
      obRows.push([x.name, Math.round(x.budget * 100) / 100, Math.round(x.actual * 100) / 100,
        x.rate == null ? '—' : Math.round(x.rate * 1000) / 10 + '%',
        x.gap == null ? '—' : Math.round(x.gap * 100) / 100,
        Math.round(x.cost * 100) / 100, Math.round(x.expense * 100) / 100,
        (x.items || []).join('、')]);
    });
    obRows.push(['合计', Math.round(obp.totalBudget * 100) / 100, Math.round(obp.totalActual * 100) / 100,
      obp.rate == null ? '—' : Math.round(obp.rate * 1000) / 10 + '%',
      Math.round((obp.totalActual - obp.totalBudget) * 100) / 100,
      Math.round(obp.totalCost * 100) / 100, Math.round(obp.totalExpense * 100) / 100, '']);
    obRows.push([], ['说明：预算口径实际跟着各预算项的取数方式（销售→营业收入 / 管理→管理费用 / 资本→新增固定资产）；部门成本与部门费用按业务对象归集，两列合计天然不相等。']);
    // v38：超支预警 —— 月报包的第一眼就该看到「哪里超了」，而不是自己翻责任预算表找
    var alr = (p.from === p.to) ? FB.budgetAlert(p.to) : FB.budgetAlertRange(p.from, p.to);
    var alertRows = [['超支预警 · ' + p.label, '单位：元'], []];
    alertRows.push(['一、整体']);
    alertRows.push(['预算项', '超支项', '整体执行率', '预算合计', '实际发生合计']);
    alertRows.push([alr.count, alr.overCount, alr.rate == null ? '—' : Math.round(alr.rate * 1000) / 10 + '%',
      Math.round((alr.totalBudget || 0) * 100) / 100, Math.round((alr.totalActual || 0) * 100) / 100]);
    var srcTxt = function (x) { return x.actualSource === 'auto' ? '自动取数' : (x.auto ? '自动取数' : '手填'); };
    alertRows.push([]);
    alertRows.push(['二、超支的预算项（按执行率倒序）']);
    alertRows.push(['责任部门', '预算科目', '预算', '实际发生', '执行率', '超出金额', '取数方式']);
    if (alr.over.length) {
      alr.over.forEach(function (x) {
        alertRows.push([x.owner || '未指定部门', x.title || x.dim || '', Math.round((x.budget || 0) * 100) / 100,
          Math.round((x.actual || 0) * 100) / 100, Math.round((x.rate || 0) * 1000) / 10 + '%',
          Math.round(((x.actual || 0) - (x.budget || 0)) * 100) / 100, srcTxt(x)]);
      });
    } else {
      alertRows.push(['（这个期间没有超支的预算项）']);
    }
    var near = alr.list.filter(function (x) { return !x.over && x.rate != null && x.rate >= 0.9; });
    alertRows.push([]);
    alertRows.push(['三、接近超支（执行率 90% 以上、还没超）']);
    alertRows.push(['责任部门', '预算科目', '预算', '实际发生', '执行率', '还剩多少', '取数方式']);
    if (near.length) {
      near.forEach(function (x) {
        alertRows.push([x.owner || '未指定部门', x.title || x.dim || '', Math.round((x.budget || 0) * 100) / 100,
          Math.round((x.actual || 0) * 100) / 100, Math.round((x.rate || 0) * 1000) / 10 + '%',
          Math.round(((x.budget || 0) - (x.actual || 0)) * 100) / 100, srcTxt(x)]);
      });
    } else {
      alertRows.push(['（没有执行率 90% 以上但还没超的预算项）']);
    }
    alertRows.push([]);
    alertRows.push(['说明：取数方式「自动取数」= 跟着业务模块自动算（销售/收入→营业收入、管理/行政→管理费用、研发/技术→研发费用、销售费用→销售费用、资本/投资/设备→当月新增固定资产原值、标准成本/成本→当月归集成本）；「手填」= 记录里手工填的实际发生额。']);
    alertRows.push(['执行率超过 100% 记为超支；季度/年度的预算基数 = 月度预算 × 期间自然月数。']);
    // v39：一页纸经营摘要作为月报包第一张表 —— 老板打开先看这一张
    var one = FB.onePager(p.to);
    var sumRows = [['经营摘要 · ' + p.label, '单位：元'], [],
      ['账套', one.bookName],
      ['期间', p.label + (p.from !== p.to ? '（摘要按期间末月 ' + U.mLabel(p.to) + ' 单月口径）' : '')],
      ['总体判断', one.worst === 'bad' ? '有需要马上处理的问题' : (one.worst === 'warn' ? '有需要关注的地方' : '本月没有明显异常')],
      [], ['指标', '数值', '说明']];
    one.items.forEach(function (it) {
      sumRows.push([it.label, it.value == null ? '—' : it.value, it.sub]);
    });
    sumRows.push([], ['需要你决定的事']);
    if (one.verdicts.length) {
      one.verdicts.forEach(function (v2, i2) { sumRows.push([(i2 + 1) + '.', v2.text]); });
    } else {
      sumRows.push(['', '本月没有需要特别说明的问题。']);
    }
    sumRows.push([]);
    sumRows.push(['说明：摘要里每个数都从既有口径算 —— 营业收入/净利润取利润表，现金取现金流量表，应收应付取未结清单据（逾期按约定回款日或开票日算，与账龄表同一口径），预算取责任预算，成本比标准取成本差异，勾稽取自动校验的 ' + reconTotal(p.to) + ' 项。']);
    // v44：钱在哪 —— 口袋 + 两个口径对照 + 差在哪（一起进月报包）
    var crr = FB.cashReality(p.to);
    var mny = [['钱在哪 · ' + crr.label, '单位：元'], [],
      ['一、两个口径对照'],
      ['项目', '账面（该收该付）', '现金（实收实付）', '差']];
    crr.two.forEach(function (t2) {
      mny.push([t2.name, Math.round(t2.accrual * 100) / 100, Math.round(t2.cash * 100) / 100,
        Math.round((t2.cash - t2.accrual) * 100) / 100]);
    });
    mny.push([], ['二、钱在几个口袋里（合计 = 资产合计）']);
    mny.push(['口袋', '金额', '占资产', '说明']);
    crr.pockets.forEach(function (x2) {
      mny.push([x2.name, Math.round(x2.amount * 100) / 100, x2.share + '%', x2.note || '']);
    });
    mny.push(['资产合计', Math.round(crr.totalAssets * 100) / 100, '100.0%', '']);
    mny.push([], ['三、这些钱不是都能动（还欠着别人）']);
    mny.push(['谁的钱', '金额', '说明']);
    crr.owes.forEach(function (x2) {
      mny.push([x2.name, Math.round(x2.amount * 100) / 100, x2.note || '']);
    });
    mny.push(['负债合计', Math.round(crr.totalLiab * 100) / 100, '净资产（所有者权益）' + (Math.round(crr.totalEquity * 100) / 100)]);
    if (crr.payrollPending > 0) mny.push(['（另外）本月计提未发工资', Math.round(crr.payrollPending * 100) / 100, '当期进费用、发下去才走现金，不在负债合计里']);
    mny.push([], ['四、为什么赚的和多的不是同一个数（四条线索，不是加总关系）']);
    crr.leads.forEach(function (x2) {
      mny.push([x2.name, Math.round(x2.amount * 100) / 100, x2.note || '']);
    });
    mny.push([], ['说明：口袋直接取资产负债表的资产侧，合计恒等于资产合计；两个口径里只有「净额」一行可以直接比较（账面是不含增值税、现金是含增值税，上面两行不能相加减出净额差）；四条线索各自解释差异，加起来不等于差额 —— 资金台账与业务单据是两套记录，没有一笔流水认领哪张单据的关系。']);
    return { summary: sumRows, money: mny, inc: inc, bal: bal, cas: cas, cost: cost, budget: obRows, alert: alertRows, alertData: alr,
      p: p, is: is, bs: bs, cf: cf, cost3: cst3, costM: cstM, costP: cstP, ob: obp, one: one, cashReal: crr };
  }
  function exportReports(periodKey) {
    try {
      var a = reportAoa(periodKey);
      // v92：三大报表也带封面和目录。会计一次性把这一个文件发出去，
      // 收件人不用问「这是几月的、单位是元还是万元」。
      var wb = stackBook({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: '三大报表', period: a.p.label,
        bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        count: null,
        note: '三张表口径：利润表按权责发生制，资产负债表取期末数，现金流量表按区间实收实付。金额单位：元。',
        sheets: [
          { name: '利润表', aoa: a.inc, desc: '本期收入、成本、费用与净利润', cols: [{ wch: 26 }, { wch: 16 }] },
          { name: '资产负债表', aoa: a.bal, desc: '期末资产、负债、所有者权益，含平衡校验', cols: [{ wch: 30 }, { wch: 16 }] },
          { name: '现金流量表', aoa: a.cas, desc: '本期经营/投资/筹资现金进出与期末余额', cols: [{ wch: 30 }, { wch: 16 }] }
        ]
      });
      writeXlsx(wb, '三大报表_' + rptFileTag(a.p) + '.xlsx');
      toast('已导出三大报表（' + a.p.label + '，封面 + 目录 + 3 张表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  /* v22 C-1：完整月报包 —— 三张表 + 本月明细 + 勾稽 + 折旧，一个工作簿 6 个 sheet，
     省得为了交给会计/老板来回导五次。 */
  function exportMonthPack(periodKey) {
    try {
      var a = reportAoa(periodKey);
      var p = a.p, m = p.to;
      // v92：先攒成数组，最后统一过 stackBook（封面 + 目录 + 数字格式 + 筛选）
      var S = [];
      // 1 经营摘要（v39：老板打开先看这一张）
      S.push({ name: '经营摘要', aoa: a.summary, desc: '本月结论、关键指标、需要你决定的事' });
      // 2 钱在哪（v44：赚的和多的差在哪）
      S.push({ name: '钱在哪', aoa: a.money, desc: '账面利润与现金增加的差异、钱分布在几个口袋' });
      S.push({ name: '利润表', aoa: a.inc, desc: '本期收入、成本、费用与净利润' });
      S.push({ name: '资产负债表', aoa: a.bal, desc: '期末资产、负债、所有者权益' });
      S.push({ name: '现金流量表', aoa: a.cas, desc: '本期现金进出与期末余额' });

      // 本月明细：每个模块一节，横向排列，只放关键列
      var det = [['本月明细 · ' + p.label], []];
      var mods = (FB.navList() || []).filter(function (x) { return x.k !== 'overview'; });
      mods.forEach(function (mod) {
        var recs = FB.monthly(mod.k, m);
        if (!recs.length) return;
        det.push(['【' + mod.name + '】' + recs.length + ' 条']);
        var fs2 = (FB.fields(mod.k) || []).filter(function (x) { return x.show; }).slice(0, 7);
        det.push(['日期', '事项'].concat(fs2.map(function (x) { return x.label; })));
        recs.forEach(function (r) {
          det.push([String(r.date || ''), r.title || ''].concat(fs2.map(function (x) {
            var v = r[x.k];
            return v == null ? '' : v;
          })));
        });
        det.push([]);
      });
      S.push({ name: '本月明细', aoa: det, desc: '各模块本月全部业务记录（关键列）' });

      // 5 勾稽
      var rc = FB.reconcileCached(m);
      var rk = [['勾稽校验 · ' + p.label], ['序号', '检查项', '结果', '应有', '实有', '差额', '说明', '处理建议']];
      (rc.items || []).forEach(function (c) {
        rk.push([c.no || '', c.name || '', c.ok ? '通过' : (c.kind === 'warn' ? '提示' : '不通过'),
          c.expect, c.actual, c.diff, String(c.hint || ''), String(c.fix || '')]);
      });
      rk.push([], ['汇总', '共 ' + (rc.total || 0) + ' 项，真核对 ' + ((rc.cross || []).length) + ' 项，不通过 ' + (rc.failedCross || 0) + ' 项，提示 ' + (rc.warnCount || 0) + ' 条']);
      S.push({ name: '勾稽校验', aoa: rk, desc: '账内自动核对 ' + (rc.total || 0) + ' 项的结果与处理建议' });

      // 6 折旧表
      var sch = FB.depreciationSchedule(m);
      var dp = [['固定资产折旧 · ' + p.label], ['资产', '类别', '原值', '年限', '月折旧', '本月计提', '累计折旧', '净值', '剩余月数', '状态', '处置日期']];
      var tot = { o: 0, m: 0, a: 0, net: 0 };
      (sch || []).forEach(function (x) {
        tot.o += +x.original || 0; tot.m += +x.plan || 0; tot.a += +x.acc || 0; tot.net += +x.net || 0;
        dp.push([x.name || '', x.category || '', x.original, x.life, x.monthly, x.plan, x.acc, x.net, x.remainMonths, x.state, x.disposedAt || '']);
      });
      if (sch && sch.length) dp.push([], ['合计', '', tot.o, '', '', tot.m, tot.a, tot.net]);
      S.push({ name: '固定资产折旧', aoa: dp, desc: '在册资产的原值、月折旧、累计折旧与净值' });

      // 7 成本差异（v33 新增：按性质 / 按物料 / 按部门）
      S.push({ name: '成本差异', aoa: a.cost, desc: '实际成本与标准成本对比：按性质 / 按物料 / 按部门' });

      // 8 责任预算（v34 新增：部门预算 vs 部门实际）
      S.push({ name: '责任预算', aoa: a.budget, desc: '各部门预算额度与实际发生对比' });

      // 9 超支预警（v38 新增：月报包第一眼看到哪里超了）
      S.push({ name: '超支预警', aoa: a.alert, desc: '超预算、逾期应收应付、库存告警等' });

      var wb = stackBook({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: '月度报表包', period: p.label,
        bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        count: null,
        note: '这套表是同一个月的账：经营摘要到超支预警口径一致，明细是原始记录。金额单位：元。',
        sheets: S
      });
      writeXlsx(wb, '月度报表包_' + rptFileTag(p) + '.xlsx');
      toast('已导出完整月报包（封面 + 目录 + 9 张数据表，共 11 个工作表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }

  function tblHTML(rs) {
    if (rs.length && rs[0]._cols) {
      // v33：多列打印（成本差异用）。row._cols 是已格式化的单元格文本数组
      var head = rs[0]._cols.map(function (c, i) { return '<th' + (i ? ' class="pa-num"' : '') + '>' + esc(c) + '</th>'; }).join('');
      var bodyR = rs.slice(1).map(function (r) {
        if (r._total) return '<tr class="pa-total">' + r._cols.map(function (c, i) { return '<td' + (i ? ' class="pa-num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>';
        return '<tr>' + r._cols.map(function (c, i) { return '<td' + (i ? ' class="pa-num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('');
      return '<table class="pa-tbl pa-multi"><thead><tr>' + head + '</tr></thead><tbody>' + bodyR + '</tbody></table>';
    }
    return '<table class="pa-tbl"><tbody>' + rs.map(function (r) {
      return '<tr><td>' + esc(r.label) + '</td><td class="pa-num">' +
        (typeof r.value === 'number' ? moneyFmt(r.value) : esc(r.value || '')) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  // v26：三大报表分页打印。原来一次塞进一页，靠 CSS 自然断页 ——
  // 页脚是 position:fixed，断页后要么压住内容，要么只在最后出现一次，也没有页码。
  /* v94：printReports(periodKey, { detail: true }) 会多打三张明细（收入 / 支出 / 资金收付），
     供「打印本月全套」一次出全套 —— 之前这个入口埋在报表弹窗里，且不带明细。 */
  function printReports(periodKey, opts) {
    var a = reportAoa(periodKey);
    var p = a.p, is = a.is, bs = a.bs, cf = a.cf;
    var CAP = 28;   // A4 竖排 14mm 边距 + 10pt 表格，一页放 28 行比较稳
    // 把每一节按 CAP 行切片；切片自带「（续）」标题，跨页时重新出现表头
    var blocks = [];
    function sliceBody(title, n, render) {
      var off = 0, first = true;
      if (!n) { blocks.push({ title: title, html: render(0, 0), units: 2 }); return; }
      while (off < n || first) {
        var take = Math.min(n - off, CAP);
        blocks.push({ title: title + (first ? '' : '（续）'), html: render(off, take), units: take + 2 });
        off += take; first = false;
        if (off >= n) break;
      }
    }
    function slice(title, rows, render) { sliceBody(title, rows.length, render); }
    // v39：打印第一页 = 经营摘要（老板只看第一页；后面才是三张表和明细）
    var one39 = a.one;
    if (one39) {
      var vt39 = function (it) {
        if (it.value == null) return '—';
        if (it.unit === 'money') return '¥' + U.num(it.value, 0);
        if (it.unit === 'pct') return it.value + '%';
        return String(it.value);
      };
      var h39 = '<div class="pa-one pa-' + one39.worst + '">' +
        '<div class="pa-one-verdict">' + esc(one39.verdicts.length ? one39.verdicts[0].text : '本月没有需要特别说明的问题。') + '</div>' +
        '<table class="pa-tbl pa-one-tbl"><tbody>';
      one39.items.forEach(function (it) {
        h39 += '<tr><th>' + esc(it.label) + '</th><td class="pa-num">' + esc(vt39(it)) + '</td><td class="pa-sub">' + esc(it.sub) + '</td></tr>';
      });
      h39 += '</tbody></table>';
      if (one39.verdicts.length > 1) {
        h39 += '<div class="pa-one-h">需要你决定的事</div><ol class="pa-one-ol">';
        one39.verdicts.forEach(function (v3) { h39 += '<li>' + esc(v3.text) + '</li>'; });
        h39 += '</ol>';
      }
      h39 += '<div class="pa-one-note">摘要口径：营业收入 / 净利润取利润表，现金取现金流量表，应收应付取未结清单据（逾期按约定回款日或开票日算），预算取责任预算，成本比标准取成本差异，勾稽取自动校验的 ' + reconTotal(p.to) + ' 项。</div></div>';
      blocks.push({ title: '经营摘要 · ' + p.label, html: h39, units: 22 });
    }
    // v44：钱在哪 —— 第二页（账面赚的 vs 卡里多的，以及钱在几个口袋里）
    var crp = a.cashReal;
    if (crp) {
      var mkRow = function (cells) { return { _cols: cells }; };
      var sgv = function (v) { return (v >= 0 ? '+' : '−') + '¥' + U.num(Math.abs(v), 0); };
      var mtw = [mkRow(['项目', '账面（该收该付）', '现金（实收实付）', '差'])];
      crp.two.forEach(function (t) {
        var dd = Math.round((t.cash - t.accrual) * 100) / 100;
        mtw.push(mkRow([t.name, '¥' + U.num(t.accrual, 0), '¥' + U.num(t.cash, 0), sgv(dd)]));
      });
      var mpk = [mkRow(['口袋', '金额', '占资产', '说明'])];
      crp.pockets.forEach(function (x) { mpk.push(mkRow([x.name, '¥' + U.num(x.amount, 0), U.num(x.share, 1) + '%', x.note || ''])); });
      mpk.push(mkRow(['资产合计', '¥' + U.num(crp.totalAssets, 0), '100.0%', '']));
      var mow = [mkRow(['还欠着谁', '金额', '说明'])];
      crp.owes.forEach(function (x) { mow.push(mkRow([x.name, '¥' + U.num(x.amount, 0), x.note || ''])); });
      mow.push(mkRow(['负债合计', '¥' + U.num(crp.totalLiab, 0), '净资产 ¥' + U.num(crp.totalEquity, 0)]));
      if (crp.payrollPending > 0) mow.push(mkRow(['（另外）本月计提未发工资', '¥' + U.num(crp.payrollPending, 0), '当期进费用、发下去才走现金，不在负债合计里']));
      var h44 = '<div class="pa-one-note" style="margin-bottom:6px"><b>这个月账面赚了 ¥' + U.num(crp.profit.netProfit, 0) +
        '，卡里 ' + (crp.cash.net >= 0 ? '多了' : '少了') + ' ¥' + U.num(Math.abs(crp.cash.net), 0) +
        '，差 ' + sgv(crp.gap) + '。</b></div>' +
        tblHTML(mtw) + '<div class="pa-one-h">钱在几个口袋里</div>' + tblHTML(mpk) +
        '<div class="pa-one-h">这些钱不是都能动</div>' + tblHTML(mow) +
        '<div class="pa-one-h">为什么赚的和多的不是同一个数</div><ol class="pa-one-ol">';
      crp.leads.forEach(function (x) { h44 += '<li><b>' + esc(x.name) + ' ¥' + U.num(x.amount, 0) + '</b> —— ' + esc(x.note) + '</li>'; });
      h44 += '</ol><div class="pa-one-note">两个口径里只有「净额」可以直接比（账面不含增值税、现金含增值税，上面两行不能相加减出净额差）；四条线索各自解释差异，加起来不等于差额 —— 资金台账与业务单据是两套记录，没有一笔流水认领哪张单据的关系。本月还有 ' + crp.pendingCount + ' 项折旧没提（合计 ¥' + U.num(crp.pendingDep, 0) + '），提了利润会变小、现金不变。</div>';
      blocks.push({ title: '钱在哪 · ' + crp.label, html: h44, units: 26 });
    }
    slice('利润表', is.rows, function (off, take) {
      return tblHTML(is.rows.slice(off, off + take));
    });
    // v38：超支预警（月报第一页就该看到哪里超了）
    var alr2 = a.alertData;
    if (alr2 && alr2.list && alr2.list.length) {
      var alRows = [{ _cols: ['责任部门', '预算科目', '预算', '实际发生', '执行率', '超出金额'] }].concat(alr2.over.map(function (x) {
        return { _cols: [x.owner || '未指定部门', x.title || x.dim || '', moneyFmt(x.budget || 0), moneyFmt(x.actual || 0),
          U.num((x.rate || 0) * 100, 1) + '%', '+' + moneyFmt((x.actual || 0) - (x.budget || 0))] };
      }));
      if (!alr2.over.length) alRows.push({ _cols: ['（这个期间没有超支的预算项）', '', '', '', '', ''] });
      var near2 = alr2.list.filter(function (x) { return !x.over && x.rate != null && x.rate >= 0.9; });
      if (near2.length) {
        alRows.push({ _cols: ['接近超支（90% 以上）', '', '', '', '', ''] });
        near2.forEach(function (x) {
          alRows.push({ _cols: [x.owner || '未指定部门', x.title || x.dim || '', moneyFmt(x.budget || 0), moneyFmt(x.actual || 0),
            U.num((x.rate || 0) * 100, 1) + '%', '还剩 ' + moneyFmt((x.budget || 0) - (x.actual || 0))] });
        });
      }
      alRows.push({ _total: 1, _cols: ['合计', alr2.count + ' 个预算项 · 超支 ' + alr2.overCount + ' 个',
        moneyFmt(alr2.totalBudget || 0), moneyFmt(alr2.totalActual || 0),
        alr2.rate == null ? '—' : U.num(alr2.rate * 100, 1) + '%', ''] });
      slice('超支预警 · 预算执行偏差', alRows, function (off, take) {
        return tblHTML(alRows.slice(off, off + take));
      });
    }
    var bsRight = bs.liabs.concat(bs.equity);
    // 左右两栏行数不一样（左 6 行、右 10 行很常见），切片必须按「较长那栏」走，
    // 否则短栏会把长栏尾巴截掉 —— 之前就漏过「未分配利润 / 平衡差额」。
    var bsDepth = Math.max(bs.assets.length, bsRight.length);
    sliceBody('资产负债表（' + bs.label + '）', bsDepth, function (off, take) {
      return '<div class="pa-two"><div>' + tblHTML(bs.assets.slice(off, off + take)) +
        '</div><div>' + tblHTML(bsRight.slice(off, off + take)) + '</div></div>';
    });
    slice('现金流量表', cf.rows, function (off, take) {
      return tblHTML(cf.rows.slice(off, off + take));
    });
    // v33：成本差异（按性质 / 按物料 / 按部门）—— 以前成本 tab 打不出来
    var c3 = a.cost3, cM = a.costM, cP = a.costP;
    if (c3.actual > 0) {
    var costNatureRows = [{ _cols: ['成本性质', '实际成本', '标准成本', '差异'] }].concat(c3.rows.map(function (r) {
      var v = (r.std == null) ? '—' : moneyFmt(r.actual - r.std);
      return { _cols: [r.name, moneyFmt(r.actual), r.std == null ? '未设标准' : moneyFmt(r.std), v] };
    })).concat([{ _total: 1, _cols: ['合计', moneyFmt(c3.actual), c3.standard == null ? '—' : moneyFmt(c3.standard), c3.variance == null ? '—' : moneyFmt(c3.variance)] }]);
    slice('成本差异 · 按成本性质', costNatureRows, function (off, take) {
      return tblHTML(costNatureRows.slice(off, off + take));
    });
    if (cM.groups.length) {
      var costMatRows = [{ _cols: ['物料', '实际金额', '标准金额', '差异', '价格差异', '用量差异'] }].concat(cM.groups.map(function (g) {
        return { _cols: [g.name, moneyFmt(g.amount), g.standard == null ? '未设标准' : moneyFmt(g.standard),
          g.variance == null ? '—' : moneyFmt(g.variance), g.priceVar == null ? '—' : moneyFmt(g.priceVar), g.qtyVar == null ? '—' : moneyFmt(g.qtyVar)] };
      })).concat([{ _total: 1, _cols: ['合计', moneyFmt(cM.amount), cM.standard == null ? '—' : moneyFmt(cM.standard), cM.variance == null ? '—' : moneyFmt(cM.variance), '', ''] }]);
      slice('成本差异 · 按物料', costMatRows, function (off, take) {
        return tblHTML(costMatRows.slice(off, off + take));
      });
    }
    if (cP.parties.length) {
      var costPartyRows = [{ _cols: ['部门（承担主体）', '成本金额', '占比', '标准成本', '差异'] }].concat(cP.parties.map(function (x) {
        return { _cols: [x.name, moneyFmt(x.amount), Math.round(x.share * 1000) / 10 + '%',
          x.standard == null ? '未设标准' : moneyFmt(x.standard), x.variance == null ? '—' : moneyFmt(x.variance)] };
      })).concat([{ _total: 1, _cols: ['合计', moneyFmt(cP.amount), '100%', '', cP.variance == null ? '—' : moneyFmt(cP.variance)] }]);
      slice('成本差异 · 按部门', costPartyRows, function (off, take) {
        return tblHTML(costPartyRows.slice(off, off + take));
      });
    }
    }
    // v34：责任预算（部门预算 vs 部门实际）
    var obp = a.ob;
    if (obp && obp.list.length) {
      var obRows2 = [{ _cols: ['责任部门', '预算', '预算口径实际', '执行率', '差额（超支为正）', '部门成本', '部门费用'] }].concat(obp.list.map(function (x) {
        return { _cols: [x.name, x.budget ? moneyFmt(x.budget) : '未下达', x.budget ? moneyFmt(x.actual) : '—',
          x.rate == null ? '—' : U.num(x.rate * 100, 1) + '%',
          x.gap == null ? '—' : (x.gap > 0 ? '+' : '') + moneyFmt(x.gap),
          x.cost ? moneyFmt(x.cost) : '—', x.expense ? moneyFmt(x.expense) : '—'] };
      })).concat([{ _total: 1, _cols: ['合计', moneyFmt(obp.totalBudget), moneyFmt(obp.totalActual),
        obp.rate == null ? '—' : U.num(obp.rate * 100, 1) + '%',
        (obp.totalActual - obp.totalBudget) > 0 ? '+' + moneyFmt(obp.totalActual - obp.totalBudget) : moneyFmt(obp.totalActual - obp.totalBudget),
        moneyFmt(obp.totalCost), moneyFmt(obp.totalExpense)] }]);
      slice('责任预算 · 部门预算 vs 部门实际', obRows2, function (off, take) {
        return tblHTML(obRows2.slice(off, off + take));
      });
    }
    // v94：明细三张（只打本月，跨月明细靠「导出全量数据」）
    if (opts && opts.detail) {
      var DETAIL = [['income', '收入明细'], ['expense', '支出明细'], ['fund', '资金收付明细']];
      DETAIL.forEach(function (pair) {
        var k = pair[0];
        var list = (FB.records(k) || []).filter(function (r) {
          return String(r.date || '').slice(0, 7) === p.to && r.status !== '已作废';
        }).sort(function (x, y) { return String(x.date).localeCompare(String(y.date)); });
        var fs2 = (FB.visibleFields(k) || []).filter(function (f) { return f.k !== 'note' && f.k !== 'id'; }).slice(0, 7);
        slice(pair[1] + ' · ' + U.mLabel(p.to) + '（' + list.length + ' 条）', list, function (off, take) {
          var rowsHtml = '';
          take = take || (list.length - off);
          list.slice(off, off + take).forEach(function (r) {
            rowsHtml += '<tr>' + fs2.map(function (f) {
              var v = r[f.k];
              var num = f.type === 'money' || f.type === 'number' || f.type === 'percent';
              var txt = f.type === 'money' ? moneyFmt(+v || 0)
                : f.type === 'number' ? U.num(+v || 0)
                  : f.type === 'percent' ? (+v || 0) + '%'
                    : (v == null || v === '' ? '' : String(v));
              return '<td' + (num ? ' class="pa-num"' : '') + '>' + esc(txt) + '</td>';
            }).join('') + '</tr>';
          });
          return '<table class="pa-tbl"><thead><tr>' + fs2.map(function (f) {
            return '<th' + (f.type === 'money' || f.type === 'number' ? ' class="pa-num"' : '') + '>' + esc(f.label) + '</th>';
          }).join('') + '</tr></thead><tbody>' + (rowsHtml || '<tr><td colspan="' + fs2.length + '">本月没有记录</td></tr>') + '</tbody></table>';
        });
      });
    }

    // 装页：能塞就塞，塞不下另起一页（第一节总在新页顶部）
    var pages = [[]], used = 0;
    blocks.forEach(function (b) {
      var cur = pages[pages.length - 1];
      if (cur.length && used + b.units > CAP + 4) { pages.push([]); used = 0; cur = pages[pages.length - 1]; }
      cur.push(b); used += b.units;
    });
    var bkName = (FB.books().filter(function (x) { return x.current; })[0] || {}).name || '财务工作台';
    var nowStr = new Date().toLocaleString('zh-CN', { hour12: false });
    var total = pages.length;
    var html = '';
    pages.forEach(function (pg, pi) {
      html += '<div class="pa-page">';
      if (pi === 0) html += '<h1>三大财务报表</h1><p class="pa-sub">' + esc(p.label) + ' · 单位：元 · 打印时间 ' + nowStr + '</p>';
      pg.forEach(function (b) { html += '<h2>' + esc(b.title) + '</h2>' + b.html; });
      if (pi === total - 1) {
        html += '<p class="pa-chk">' + (bs.balanced ? '资产 = 负债 + 所有者权益，报表平衡' : '报表未平衡') +
          (bs.isStale ? '（期间内最后有数据的月份为 ' + esc(U.mLabel(bs.asOf)) + '）' : '') + '</p>' +
          '<p class="pa-chk">现金流量表：期初 ' + moneyFmt(cf.begin) + ' ／ 本期净增加 ' + moneyFmt(cf.net) + ' ／ 期末 ' + moneyFmt(cf.end) + '</p>';
      }
      html += '<div class="print-foot pa-foot">' + esc(bkName) + ' · ' + esc(U.mLabel(ST.month)) +
        ' · 第 ' + (pi + 1) + ' 页 / 共 ' + total + ' 页 · 打印于 ' + esc(nowStr) + '</div>';
      html += '</div>';
    });
    printArea(html, '');
  }

  // v72：勾稽项数在页脚写死过「23 项」，v71 加了第 24 项后就成了错话。
  // 项数是固定清单，不随数据变，所以记一次就够。
  var _reconTotalCache = {};
  function reconTotal(month) {
    var mk = month || ST.month;
    if (_reconTotalCache[mk] == null) {
      try { _reconTotalCache[mk] = FB.reconcileCached(mk).total; } catch (e) { _reconTotalCache[mk] = 24; }
    }
    return _reconTotalCache[mk];
  }
  /* v94 P1-2：待开票清单 —— 卡片上那个数点得进来，看到是哪家、哪一笔、过没过期 */
  function openUninvoicedList(month) {
    month = month || ST.month;
    var u = FB.uninvoicedList(month);
    var h = '<div class="un-sum"><div class="un-k">应开票还没开</div>' +
      '<div class="un-v">' + moneyFmt(u.total) + '</div>' +
      '<div class="un-s">' + u.rows.length + ' 笔 · 已过开票期 ' + u.overdueCnt + ' 笔 ' + moneyFmt(u.overdueAmt) +
      '（按开票期 ' + u.dueDays + ' 天算）</div></div>' +
      '<p class="un-chk ' + (u.matched ? 'ok' : 'bad') + '">' +
      (u.matched ? '清单合计 ' + moneyFmt(u.total) + ' = 收入 × 开票对照里的「应开票还没开」' + moneyFmt(u.card) + '　✓ 对上了'
        : '清单合计 ' + moneyFmt(u.total) + ' 与卡片上的 ' + moneyFmt(u.card) + ' 差 ' + moneyFmt(Math.abs(u.gap)) + '，说明有收入的单子没落到清单里') +
      '</p>';
    if (u.rows.length) {
      h += '<table class="rpt un-tbl"><thead><tr><th>客户</th><th>单据</th><th>业务月份</th><th class="num">单笔金额</th><th class="num">还该开票</th><th>挂账天数</th><th>开票期</th></tr></thead><tbody>';
      u.rows.forEach(function (r) {
        h += '<tr><td>' + esc(r.party) + '</td><td>' + esc(r.title || '—') + '</td><td>' + (r.month ? esc(U.mLabel(r.month)) : '—') + '</td>' +
          '<td class="num">' + moneyFmt(r.amount) + '</td><td class="num">' + moneyFmt(r.remain) + '</td>' +
          '<td>' + (r.days == null ? '—' : r.days + ' 天') + '</td>' +
          '<td>' + (r.overdue ? '<span class="un-over">已过</span>' : '未过') + '</td></tr>';
      });
      h += '</tbody></table>';
      h += '<div class="un-ops"><button class="btn ghost sm" id="unCopy">复制成清单文字</button>' +
        '<span class="un-tip">复制后直接发给开票的人；票开完在发票页录一张，下个月这里就自动少了</span></div>';
    } else {
      h += '<p class="un-empty">本月没有该开票还没开的收入。不开票的收入（' +
        (FB.billVsRevenue(month).noBillCnt || 0) + ' 户）本来就不进这个清单。</p>';
    }
    var mk = modal({
      eyebrow: '发票',
      title: '待开票清单 · ' + U.mLabel(month),
      sub: '按「同一个月、先进先出」把已经开掉的票冲掉最早的单，剩下就是还该开票的',
      size: 'wide', body: h,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var cp = mk.querySelector('#unCopy');
    if (cp) cp.addEventListener('click', function () {
      var lines = ['待开票清单 · ' + U.mLabel(month), '合计 ' + moneyFmt(u.total)];
      u.rows.forEach(function (r) {
        lines.push([r.party, r.title || '—', r.month || '—', moneyFmt(r.remain), r.overdue ? '已过开票期' : ''].join(' | '));
      });
      var txt = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { toast('清单已复制', 'ok'); }, function () { toast('复制失败，请手动选中表格', 'warn'); });
      } else { toast('这个浏览器不让直接复制，请手动选中表格', 'warn'); }
    });
  }

  /* v94 P1-3：银行余额调节表 —— 四栏，差额归零才算对平 */
  function openBankRecon() {
    var month = ST.month;
    var chosen = null;
    var first = FB.bankReconSheet(FB.db, { month: month });
    chosen = first.account;
    var body = '<div class="field-row"><div class="field"><label>账户</label>' +
      '<select id="brAcct">' + first.accounts.map(function (a) {
        return '<option value="' + esc(a) + '">' + esc(a) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="field"><label>银行对账单余额</label><input id="brStmt" type="number" step="0.01" placeholder="照对账单最后一行填"></div>' +
      '<div class="field"><label>账面期初（该户建账时余额）</label><input id="brOpen" type="number" step="0.01" placeholder="不填按 0"></div>' +
      '</div><div id="brPane"></div>';
    var mask = modal({
      eyebrow: '银行对账',
      title: '银行余额调节表',
      sub: '银行对账单余额 ＋ 企业已收银行未收 － 企业已付银行未付 ＝ 企业账面余额；差额归零才算对平',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var sel = mask.querySelector('#brAcct');
    var stmtIn = mask.querySelector('#brStmt');
    var openIn = mask.querySelector('#brOpen');
    var pane = mask.querySelector('#brPane');

    function paint() {
      var r = FB.bankReconSheet(FB.db, { account: chosen, month: month });
      stmtIn.value = r.stmt == null ? '' : String(r.stmt);
      openIn.value = r.opening ? String(r.opening) : '';
      var tone = r.ok === true ? 'ok' : (r.ok === false ? 'bad' : 'flat');
      var verdict = r.ok === true ? '对平了' : (r.ok === false ? '差 ' + moneyFmt(Math.abs(r.diff)) + '，差在下面没勾的那几笔' : '还没填对账单余额');
      var h = '<div class="br-verdict br-' + tone + '">' + esc(verdict) + '</div>';
      h += '<table class="br-tbl"><tbody>';
      h += '<tr><th>银行对账单余额</th><td class="br-num">' + (r.stmt == null ? '未填' : moneyFmt(r.stmt)) + '</td><td class="br-hint">照银行给的单子最后一行</td></tr>';
      h += '<tr><th>＋ 企业已收、银行未收</th><td class="br-num">' + moneyFmt(r.inUncleared) + '</td><td class="br-hint">账上收了，银行那边还没到</td></tr>';
      h += '<tr><th>－ 企业已付、银行未付</th><td class="br-num">' + moneyFmt(r.outUncleared) + '</td><td class="br-hint">账上付了，银行那边还没出</td></tr>';
      h += '<tr class="br-sum"><th>＝ 调整后银行侧</th><td class="br-num">' + (r.adjusted == null ? '—' : moneyFmt(r.adjusted)) + '</td><td class="br-hint"></td></tr>';
      h += '<tr class="br-sum"><th>企业账面余额</th><td class="br-num">' + moneyFmt(r.book) + '</td><td class="br-hint">期初 ' + moneyFmt(r.opening) + ' ＋ 累计收付</td></tr>';
      h += '<tr class="br-diff br-' + tone + '"><th>差额</th><td class="br-num">' + (r.diff == null ? '—' : moneyFmt(r.diff)) + '</td><td class="br-hint">' + esc(verdict) + '</td></tr>';
      h += '</tbody></table>';
      h += '<div class="br-h">未达账项 · 本月 ' + esc(U.mLabel(month)) + ' ' + r.items.length + ' 笔（勾上的表示对账单上已经有，不再算未达）</div>';
      if (!r.items.length) {
        h += '<p class="br-empty">本月这个户没有未勾的流水' + (r.ok === true ? '，账对平了。' : '，但差额不为 0 —— 八成是期初填错，或者对账单余额抄错。') + '</p>';
      } else {
        h += '<table class="br-tbl br-list"><thead><tr><th style="width:36px"></th><th>日期</th><th>事项</th><th>往来</th><th class="br-num">金额</th><th>方向</th></tr></thead><tbody>';
        r.items.forEach(function (it) {
          h += '<tr><td><input type="checkbox" data-cleared="' + esc(it.id) + '"></td>' +
            '<td>' + esc(it.date || '') + '</td><td>' + esc(it.title || '') + '</td><td>' + esc(it.party || '') + '</td>' +
            '<td class="br-num">' + moneyFmt(it.amount) + '</td><td>' + esc(it.dir) + '</td></tr>';
        });
        h += '</tbody></table>';
      }
      pane.innerHTML = h;
      $$('[data-cleared]', pane).forEach(function (cb) {
        cb.addEventListener('change', function () {
          FB.markCleared(FB.db, cb.dataset.cleared, cb.checked);
          FB.save(true);
          paint();
        });
      });
    }

    sel.addEventListener('change', function () { chosen = sel.value; paint(); });
    var onNum = function () {
      FB.setBankStmt(FB.db, chosen, month, stmtIn.value);
      FB.setAccountOpening(FB.db, chosen, openIn.value);
      FB.save(true);
      paint();
    };
    stmtIn.addEventListener('change', onNum);
    openIn.addEventListener('change', onNum);
    paint();
  }

  function openReports() {
    var tab = 'summary', range = 'month';
    // v66：成本差异 / 预算执行两个 tab 依赖成本、预算模块。基本模式里没有这两个模块，
    // 但 tab 照样在、点开照样有数 —— 用户会以为自己在用，实际那两块数据没人维护。
    var tabCost = FB.moduleEnabled('cost'), tabBudget = FB.moduleEnabled('budget');
    var body = '<div class="tabs" id="rptTabs">' +
      '<button class="tab on" data-tab="summary">经营摘要</button>' +
      '<button class="tab" data-tab="money">钱在哪</button>' +
      '<button class="tab" data-tab="income">利润表</button>' +
      '<button class="tab" data-tab="balance">资产负债表</button>' +
      '<button class="tab" data-tab="cash">现金流量表</button>' +
      '<button class="tab" data-tab="dep">折旧表</button>' +
      '<button class="tab" data-tab="cmp">同比环比</button>' +
      (tabCost ? '<button class="tab" data-tab="cost">成本差异</button>' : '') +
      (tabBudget ? '<button class="tab" data-tab="budget">预算执行</button>' : '') +
      (FB.moduleEnabled('invoice') ? '<button class="tab" data-tab="ticket">票账差异</button>' : '') + '</div>' +
      '<div class="rpt-range" id="rptRange">' +
      '<button class="seg-btn on" data-r="month">本月</button>' +
      '<button class="seg-btn" data-r="quarter">本季</button>' +
      '<button class="seg-btn" data-r="ytd">本年累计</button>' +
      '<button class="seg-btn" data-r="last">上年同期</button>' +
      '</div>' +
      '<div class="rpt-tools"><button class="btn primary sm" id="rptPack">导出完整月报包（11 表）</button>' +
      '<button class="btn ghost sm" id="rptExport">只导三张表</button>' +
      '<button class="btn ghost sm" id="rptPrint">打印 / 存 PDF</button>' +
      '<button class="btn ghost sm" id="rptPrintAll" title="三张表 + 本月收入/支出/资金收付明细，一次进打印队列">打印本月全套</button>' +
      '<button class="btn ghost sm" id="rptBasis">记账口径 · ' + esc(FB.basisLabel()) + '</button>' +
      '<button class="btn ghost sm" id="rptSheet">股东版一页纸</button></div>' +
      '<div id="rptPane"></div>';
    var mask = modal({
      eyebrow: '财务报表',
      title: '三大财务报表',
      sub: '由各模块数据自动汇总生成；本月 / 本季 / 本年累计 / 上年同期可切换，具体期间见报表标题' +
        (FB.basis() === 'cash' ? '　·　当前口径：收付实现制（实收实付），报表仅内部参考，对外报送请切权责发生制' : ''),
      size: 'wide', body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    function pane() {
      var box = mask.querySelector('#rptPane');
      if (tab === 'summary') {
        var sp = rptPeriod(range);
        var one = FB.onePager(sp.to);
        var opDim = ST.opDim || 'all';
        var vTxt = function (it) {
          if (it.value == null) return '—';
          if (it.unit === 'money') return '¥' + U.num(it.value, 0);
          if (it.unit === 'pct') return it.value + '%';
          return String(it.value);
        };
        var html = '<div class="op-top op-' + one.worst + '">' +
          '<div class="op-t-label">' + esc(one.bookName) + ' · ' + esc(one.label) + ' 经营摘要</div>' +
          '<div class="op-t-verdict">' + esc(one.verdicts.length ? one.verdicts[0].text : '本月没有需要特别说明的问题。') + '</div>' +
          '</div><div class="op-grid">';
        one.items.forEach(function (it) {
          html += '<div class="op-card op-' + it.tone + '"><div class="op-k">' + esc(it.label) + '</div>' +
            '<div class="op-v">' + esc(vTxt(it)) + '</div>' +
            '<div class="op-s">' + esc(it.sub) + '</div></div>';
        });
        html += '</div>';
        if (one.verdicts.length) {
          html += '<div class="ag-sec"><div class="ag-title">需要你决定的事</div><div class="op-verdicts">';
          one.verdicts.forEach(function (v2) {
            html += '<div class="op-v-item op-' + v2.tone + '"><i class="op-dot"></i>' + esc(v2.text) + '</div>';
          });
          html += '</div></div>';
        }
        // v40：按部门 / 按往来单位切
        var dimBtns = [['all', '全公司'], ['owner', '按部门'], ['party', '按客户'], ['channel', '按渠道'], ['industry', '按行业'], ['region', '按区域']].map(function (d2) {
          return '<button class="seg-btn' + (opDim === d2[0] ? ' on' : '') + '" data-opdim="' + d2[0] + '">' + d2[1] + '</button>';
        }).join('');
        var dimHtml = '';
        if (opDim === 'owner') {
          var dsO = FB.dimSummary(sp.to, 'owner');
          var bodyD = dsO.rows.map(function (x) {
            var hd = x.head ? esc(x.head) : '<span class="dim">未指定</span>';
            return '<tr class="drill-owner' + (x.over ? ' over' : '') + '" data-owner="' + esc(x.name) + '">' +
              '<td>' + esc(x.name) + '<span class="drill-i">›</span></td>' +
              '<td>' + hd + '</td>' +
              '<td class="num">' + (x.budget ? moneyFmt(x.budget) : '<span class="dim">未下达</span>') + '</td>' +
              '<td class="num">' + (x.budget ? moneyFmt(x.actual) : '—') + '</td>' +
              '<td class="num ' + (x.over ? 'neg' : '') + '">' + (x.rate == null ? '—' : U.num(x.rate * 100, 1) + '%') + '</td>' +
              '<td class="num">' + (x.cost ? moneyFmt(x.cost) : '—') + '</td>' +
              '<td class="num">' + (x.expense ? moneyFmt(x.expense) : '—') + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="dim">这个月没有部门数据</td></tr>';
          dimHtml = '<div class="ag-sec"><div class="ag-title op-dim-h">按部门看（' + esc(U.mLabel(sp.to)) + '）' +
            '<span class="op-dims">' + dimBtns + '</span></div>' +
            '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>责任部门</th><th>负责人</th>' +
            '<th class="num">预算</th><th class="num">预算口径实际</th><th class="num">执行率</th>' +
            '<th class="num">部门成本</th><th class="num">部门费用</th></tr></thead><tbody>' + bodyD + '</tbody>' +
            '<tfoot><tr><td>合计</td><td>' + dsO.totals.overCount + ' 个超支</td>' +
            '<td class="num foot-num" data-label="预算">' + moneyFmt(dsO.totals.budget) + '</td>' +
            '<td class="num foot-num" data-label="预算口径实际">' + moneyFmt(dsO.totals.actual) + '</td>' +
            '<td class="num foot-num" data-label="执行率">' + (dsO.totals.rate == null ? '—' : U.num(dsO.totals.rate * 100, 1) + '%') + '</td>' +
            '<td class="num foot-num" data-label="部门成本">' + moneyFmt(dsO.totals.cost) + '</td>' +
            '<td class="num foot-num" data-label="部门费用">' + moneyFmt(dsO.totals.expense) + '</td></tr></tfoot></table></div>' +
            '<div class="rpt-note">和「预算执行」页签同一个口径：预算口径实际按每个预算项自己的取数规则算（销售预算 = 营业收入等），部门成本 / 部门费用是按成本与费用记录里的「业务对象/部门」归集的明细发生额，两者不是同一个东西，合计天然不相等。点任意一行可下钻看那张单据。</div></div>';
        } else if (opDim === 'party') {
          var dsP = FB.dimSummary(sp.to, 'party');
          var bodyP = dsP.rows.map(function (x) {
            return '<tr class="pf-row" data-pfp="' + esc(x.name) + '"><td>' + esc(x.name) + '<span class="drill-i">›</span></td>' +
              '<td class="num">' + moneyFmt(x.arOpen) + '</td>' +
              '<td class="num">' + (x.share == null ? '—' : U.num(x.share * 100, 1) + '%') + '</td>' +
              '<td class="num ' + (x.arOverdue > 0 ? 'neg' : '') + '">' + (x.arOverdue ? moneyFmt(x.arOverdue) : '—') + '</td>' +
              '<td class="num">' + (x.ovCount ? x.ovCount + ' 笔 · 最长 ' + x.maxDays + ' 天' : '—') + '</td>' +
              '<td class="num">' + (x.cashIn ? moneyFmt(x.cashIn) : '—') + '</td>' +
              '<td class="num">' + (x.rev ? moneyFmt(x.rev) : '—') + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="dim">这个月没有往来单位数据</td></tr>';
          dimHtml = '<div class="ag-sec"><div class="ag-title op-dim-h">按客户看（截至 ' + esc(U.mLabel(sp.to)) + '）' +
            '<span class="op-dims">' + dimBtns + '</span></div>' +
            '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>往来单位</th>' +
            '<th class="num">应收未结</th><th class="num">占比</th><th class="num">其中逾期</th>' +
            '<th class="num">逾期情况</th><th class="num">本月回款</th><th class="num">本月收入</th></tr></thead><tbody>' + bodyP + '</tbody>' +
            '<tfoot><tr><td>合计</td>' +
            '<td class="num foot-num" data-label="应收未结">' + moneyFmt(dsP.totals.arOpen) + '</td><td>100.0%</td>' +
            '<td class="num foot-num" data-label="其中逾期">' + moneyFmt(dsP.totals.arOverdue) + '</td>' +
            '<td class="num">' + dsP.totals.ovCount + ' 笔逾期</td>' +
            '<td class="num foot-num" data-label="本月回款">' + moneyFmt(dsP.totals.cashIn) + '</td>' +
            '<td class="num foot-num" data-label="本月收入">' + moneyFmt(dsP.totals.rev) + '</td></tr></tfoot></table></div>' +
            '<div class="rpt-note">应收未结 = 截至月末还没冲销掉的应收单据金额（与账龄表、未结清单据同一口径）；逾期按约定回款日算，没填回款日的按开票日算；本月回款取「应收催收」里本月记录的回款金额；本月收入取「收入管理」本月发生额。<b>回款和收入不是同一个客户同一个月就该对齐的两个数</b>——回款可能是上月的收入，收入也可能是本月还没收到的，两列并排只是让你看「谁欠着钱、谁在给钱」。<b>点任意一行打开这个客户的档案</b>（标签、未结、最近往来）。</div></div>';
        } else if (opDim === 'channel' || opDim === 'industry' || opDim === 'region') {
          var dsT = FB.partyTagSummary(sp.to, opDim);
          var tDims = FB.PARTY_TAG_DIMS || [];
          var tName = opDim;
          tDims.forEach(function (d4) { if (d4.k === opDim) tName = d4.name; });
          var bodyT = dsT.list.map(function (x) {
            return '<tr' + (x.ovRate > 0 ? ' class="over"' : '') + '>' +
              '<td>' + esc(x.tag) + '</td>' +
              '<td class="num">' + x.count + '</td>' +
              '<td class="num">' + moneyFmt(x.arOpen) + '</td>' +
              '<td class="num ' + (x.arOverdue > 0 ? 'neg' : '') + '">' + (x.arOverdue ? moneyFmt(x.arOverdue) : '—') + '</td>' +
              '<td class="num ' + (x.ovRate > 0 ? 'neg' : '') + '">' + (x.ovRate == null ? '—' : U.num(x.ovRate * 100, 1) + '%') + '</td>' +
              '<td class="num">' + (x.cashIn ? moneyFmt(x.cashIn) : '—') + '</td>' +
              '<td class="num">' + (x.maxDays ? x.maxDays + ' 天' : '—') + '</td></tr>';
          }).join('') || '<tr><td colspan="7" class="dim">还没有客户打上「' + esc(tName) + '」标签</td></tr>';
          dimHtml = '<div class="ag-sec"><div class="ag-title op-dim-h">按' + esc(tName) + '看（截至 ' + esc(U.mLabel(sp.to)) + '）' +
            '<span class="op-dims">' + dimBtns + '</span></div>' +
            '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>' + esc(tName) + '</th>' +
            '<th class="num">客户数</th><th class="num">应收未结</th><th class="num">其中逾期</th>' +
            '<th class="num">逾期率</th><th class="num">本月回款</th><th class="num">最长逾期</th></tr></thead><tbody>' + bodyT + '</tbody>' +
            '<tfoot><tr><td>合计</td><td class="num">' + dsT.count + ' 组</td>' +
            '<td class="num foot-num" data-label="应收未结">' + moneyFmt(dsT.totals.arOpen) + '</td>' +
            '<td class="num foot-num" data-label="其中逾期">' + moneyFmt(dsT.totals.arOverdue) + '</td>' +
            '<td class="num foot-num" data-label="逾期率">' + (dsT.totals.ovRate == null ? '—' : U.num(dsT.totals.ovRate * 100, 1) + '%') + '</td>' +
            '<td class="num foot-num" data-label="本月回款">' + moneyFmt(dsT.totals.cashIn) + '</td><td></td></tr></tfoot></table></div>' +
            '<div class="rpt-note">「' + esc(tName) + '」标签在「往来单位」弹窗里逐个客户打，一个客户可以只打其中几项；没打标签的会单独列成「未打标签」一行，不会混进任何一组。逾期率 = 逾期未收 ÷ 该组应收未结，<b>组越小这个比例越容易被一两笔带偏</b>，所以同时给出「客户数」和「最长逾期天」。点这里只能看趋势，要改标签去「往来单位」。</div></div>';
        } else {
          dimHtml = '<div class="ag-sec op-dim-h op-dim-only"><div class="ag-title">想看「哪个客户拖累了现金流」「哪个部门在超」？' +
            '<span class="op-dims">' + dimBtns + '</span></div></div>';
        }
        html += dimHtml;
        html += '<div class="rpt-note">摘要里每个数都从既有口径算：营业收入 / 净利润取利润表，现金取现金流量表，应收应付取未结清单据（逾期按约定回款日或开票日算，与账龄表同一口径），预算取责任预算，成本比标准取成本差异，勾稽取自动校验的 ' + reconTotal(sp.to) + ' 项。' +
          (sp.from !== sp.to ? '期间选的是「' + esc(sp.name) + '」，摘要固定按期间末月（' + esc(U.mLabel(sp.to)) + '）的单月口径。' : '') +
          '一页纸只是提请注意，具体到哪笔、哪个部门，点对应的表看。</div>';
        box.innerHTML = html;
        Array.prototype.forEach.call(box.querySelectorAll('[data-opdim]'), function (b3) {
          b3.addEventListener('click', function () {
            var v3 = b3.getAttribute('data-opdim');
            if (v3 === opDim) return;
            ST.opDim = v3;
            pane();
            if (v3 !== 'all') {
              var sec = box.querySelector('.ag-sec.op-dim-h') || box.querySelector('.ag-sec');
              if (sec) setTimeout(function () { sec.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80);
            }
          });
        });
        Array.prototype.forEach.call(box.querySelectorAll('#rptPane tr.drill-owner, .op-grid + .ag-sec tr.drill-owner'), function (tr) {
          tr.addEventListener('click', function () {
            openOwnerDrill(tr.getAttribute('data-owner'), sp.to);
          });
        });
        Array.prototype.forEach.call(box.querySelectorAll('#rptPane tr.pf-row'), function (tr) {
          tr.addEventListener('click', function () {
            openPartyProfile(tr.getAttribute('data-pfp'));
          });
        });
        return;   // 不 return 会掉进下面 if/else-if 链的兜底分支（默认渲染折旧表）
      }
      if (tab === 'income') {
        var p = rptPeriod(range);
        var is = reportData(p).is;
        box.innerHTML = '<div class="rpt-head"><h3>利润表</h3><span>' + esc(is.label) + ' · 单位：元</span></div>' + reportTable(is.rows) +
          '<div class="rpt-cash rpt-cash-3"><div><span>营业收入</span><b>' + moneyFmt(is.rev) + '</b></div>' +
          '<div><span>净利润</span><b>' + moneyFmt(is.netProfit) + '</b></div>' +
          '<div><span>净利率</span><b>' + (is.rev ? U.num(is.netProfit / is.rev * 100, 2) + '%' : '—') + '</b></div></div>' +
          '<div class="rpt-note">营业收入取「收入管理」，营业成本取「成本核算」，销售 / 管理 / 研发费用按「费用报销」的预算科目拆分，职工薪酬取「工资管理」，税金及附加与所得税费用取「税务管理」。' +
          (range === 'month' ? '' : '累计口径是逐月金额直接相加（所得税也逐月相加），所以累计净利润恒等于各月净利润之和，可以一条条核对回去。') +
          '<br>按《小企业会计准则》第八十一条：费用按功能分类列报；<b>增值税是价外税，不进利润表</b>；<b>企业所得税在营业利润之下单列为「所得税费用」</b>，直接取税务模块的「企业所得税计提」数，不再按税率估算；个人所得税属代扣代缴，也不进利润表。职工薪酬单列一行——严格准则下它含在营业成本与期间费用里，本系统为便于核对单独列示，注意营业成本中的「直接人工」与它不可重复理解。</div>';
      } else if (tab === 'balance') {
        var pp = rptPeriod(range);
        var bs = reportData(pp).bs;
        box.innerHTML = '<div class="rpt-head"><h3>资产负债表</h3><span>' + esc(bs.label) + ' · 单位：元</span></div>' +
          '<div class="rpt-two">' +
          '<div><div class="rpt-sub">资产</div>' + reportTable(bs.assets) + '</div>' +
          '<div><div class="rpt-sub">负债及所有者权益</div>' + reportTable(bs.liabs.concat([{ label: '—', value: '' }]).concat(bs.equity)) + '</div>' +
          '</div>' +
          '<div class="rpt-check ' + (bs.balanced ? 'ok' : 'bad') + '">' + (bs.balanced ? '✔ 资产 = 负债 + 所有者权益，报表平衡' : '⚠ 报表未平衡，请检查期初余额与该月数据') + '</div>' +
          (bs.isStale ? '<div class="rpt-note warn">该期间最后有数据的月份是 ' + esc(U.mLabel(bs.asOf)) + '，' + esc(U.mLabel(bs.periodTo)) + ' 还没有业务发生，余额按上月结转，所以期末数取自 ' + esc(U.mLabel(bs.asOf)) + '。</div>' : '') +
          '<div class="rpt-note">货币资金与应收账款取各模块月末余额；固定资产按期初原值/折旧 + 截至本月资产模块新增计算；「应交税费」取税务模块截至本月的未缴税额（计提 − 已缴）；所有者权益按第五十三条列示实收资本、资本公积、盈余公积、本年利润、未分配利润，合计为倒挤值（资产 − 负债），实收资本等可在「月结与期初」中维护。资产负债表是时点数，季度/年度口径取「期末月」，不累加。</div>';
      } else if (tab === 'cash') {
        var pc = rptPeriod(range);
        var cf = reportData(pc).cf;
        box.innerHTML = '<div class="rpt-head"><h3>现金流量表</h3><span>' + esc(cf.label) + ' · 单位：元</span></div>' + reportTable(cf.rows) +
          '<div class="rpt-head rpt-head-2"><h3>现金余额</h3></div>' +
          '<div class="rpt-cash"><div><span>期初现金</span><b>' + moneyFmt(cf.begin) + '</b></div><div><span>本期净增加</span><b>' + moneyFmt(cf.net) + '</b></div><div><span>期末现金</span><b>' + moneyFmt(cf.end) + '</b></div></div>' +
          '<div class="rpt-note">经营收支直接取「资金管理」台账（台账就是现金日记账），不再叠加收款、费用等模块，避免重复计算。按《小企业会计准则》第八十二条～八十五条分三类列报，经营类单列「销售商品、提供劳务收到的现金」「购买商品、接受劳务支付的现金」「支付给职工以及为职工支付的现金」「支付的各项税费」，分类依据是台账里的事项名称（如「工资发放」「税费划转」「供应商付款」「设备采购」）。净增加额以资金台账月末余额与上月末余额之差为准，筹资及其他为轧差项，所以三段净额合计恒等于净增加额。</div>';
      } else if (tab === 'cmp') {
        // v18：同比环比 —— 老板最常问的那句「比去年这时候好还是差」
        var cm0 = ST.month, cy = +cm0.slice(0, 4), cmn = +cm0.slice(5);
        var pm0 = cmn === 1 ? (cy - 1) + '-12' : cy + '-' + (cmn - 1 < 10 ? '0' : '') + (cmn - 1);
        var ly0 = (cy - 1) + cm0.slice(4);
        var st0 = FB.incomeStatement(cm0), st1 = FB.incomeStatement(pm0), st2 = FB.incomeStatement(ly0);
        function rowOf(st, label) {
          for (var i = 0; i < st.rows.length; i++) if (st.rows[i].label === label) return +st.rows[i].value || 0;
          return 0;
        }
        var labs = [];
        st0.rows.forEach(function (r) {
          if (typeof r.value === 'number' && labs.indexOf(r.label) < 0) labs.push(r.label);
        });
        function pctCell(diff, base) {
          if (!base) return '<td class="num dim">—</td>';
          var p = diff / Math.abs(base) * 100;
          var cls = Math.abs(p) < 0.05 ? 'dim' : (p > 0 ? 'up' : 'down');
          return '<td class="num ' + cls + '">' + (p > 0 ? '+' : '') + U.num(p, 1) + '%</td>';
        }
        function diffCell(diff) {
          if (!diff) return '<td class="num dim">—</td>';
          return '<td class="num ' + (diff > 0 ? 'up' : 'down') + '">' + (diff > 0 ? '+' : '') + moneyFmt(diff) + '</td>';
        }
        var bodyC = labs.map(function (lb) {
          var v0 = rowOf(st0, lb), v1 = rowOf(st1, lb), v2 = rowOf(st2, lb);
          return '<tr><td>' + esc(lb) + '</td><td class="num strong">' + moneyFmt(v0) + '</td>' +
            '<td class="num">' + moneyFmt(v1) + '</td>' + diffCell(v0 - v1) + pctCell(v0 - v1, v1) +
            '<td class="num">' + moneyFmt(v2) + '</td>' + diffCell(v0 - v2) + pctCell(v0 - v2, v2) + '</tr>';
        }).join('');
        box.innerHTML = '<div class="rpt-head"><h3>利润表 · 同比环比</h3><span>' + esc(U.mLabel(cm0)) + ' vs ' + esc(U.mLabel(pm0)) + ' vs ' + esc(U.mLabel(ly0)) + ' · 单位：元</span></div>' +
          '<div class="preview-table"><table class="rpt cmp"><thead><tr><th>项目</th>' +
          '<th class="num">' + esc(U.mLabel(cm0)) + '</th><th class="num">' + esc(U.mLabel(pm0)) + '</th>' +
          '<th class="num">环比</th><th class="num">幅度</th>' +
          '<th class="num">' + esc(U.mLabel(ly0)) + '</th><th class="num">同比</th><th class="num">幅度</th></tr></thead>' +
          '<tbody>' + (bodyC || '<tr><td colspan="8" class="dim">本月还没有利润表数据</td></tr>') + '</tbody></table></div>' +
          '<div class="rpt-note">环比 = 本月 − 上月，同比 = 本月 − 上年同期；幅度 = 差额 ÷ 对比期绝对值。<b>颜色只表示数字升降，不表示好坏</b>——收入、利润升是好事，成本、费用升要盯。<br>' +
          '上年同期取 <b>' + esc(U.mLabel(ly0)) + '</b>；该月没有数据时各列为 0，幅度显示「—」。</div>';
      } else if (tab === 'budget') {
        // v34：责任预算 —— 部门预算 vs 部门实际，回答「哪个部门在超」
        // v36：月度视图优先吃「当月留痕快照」（历史口径不会因为事后补单而变）；区间合计仍走实时
        function repaint36() {
          var tb = $$('#rptTabs .tab', mask).filter(function (x) { return x.getAttribute('data-tab') === 'budget'; })[0];
          if (tb) tb.click();
        }
        var pb = rptPeriod(range);
        var isM36 = (pb.from === pb.to);
        // v38：留痕的 key 既可以是单月（2026-08），也可以是区间（2026-07~2026-09）
        var key36 = isM36 ? pb.to : (pb.from + '~' + pb.to);
        var periodTxt36 = isM36 ? U.mLabel(pb.to) : (U.mLabel(pb.from) + ' → ' + U.mLabel(pb.to));
        var snap36 = FB.ownerSnapGet(key36);
        var snapList36 = FB.ownerSnapList();
        var ob = FB.ownerBudgetView(key36);
        var pctTxt = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
        // v36：留痕口径条 —— 现在看的是「当时的数」还是「现在的数」，必须一句话说清
        var snapBar;
        if (snap36) {
          var atTxt = String(snap36.at || '').slice(0, 16).replace('T', ' ');
          snapBar = '<div class="snap-bar on"><span class="snap-dot"></span><b>' + (isM36 ? '这个月' : '这个区间') + '看的是留痕快照</b>' +
            '<span class="snap-meta">' + esc(periodTxt36) + ' · ' + esc(atTxt) + (snap36.by === 'close' ? ' · 关账自动留痕' : ' · 手动留痕') +
            (snap36.operator ? ' · ' + esc(snap36.operator) : '') +
            ' · ' + snap36.count + ' 个部门 · 事后补单不会改这张表</span>' +
            '<span class="snap-act">' + (snapList36.length ? '<button class="btn sm ghost" data-snap="list">历史留痕</button>' : '') +
            '<button class="btn sm ghost" data-snap="diff">对比当前数据</button>' +
            '<button class="btn sm ghost" data-snap="save">用当前数据重新留痕</button>' +
            '<button class="btn sm ghost" data-snap="del">取消留痕</button></span></div>';
        } else {
          snapBar = '<div class="snap-bar"><span class="snap-dot off"></span><b>' + (isM36 ? '这个月' : '这个区间') + '按当前数据实时计算</b>' +
            '<span class="snap-meta">' + esc(periodTxt36) + ' · ' +
            (isM36 ? '事后补单、改数都会改变这个月的数字，月报印过的数会对不上'
                   : '区间内任一笔单据变化都会改掉这个累计数；月报上的累计数建议留痕固化') + '</span>' +
            '<span class="snap-act"><button class="btn sm primary" data-snap="save">留痕' + (isM36 ? '这个月' : '这个区间') + '</button>' +
            (snapList36.length ? '<button class="btn sm ghost" data-snap="list">历史留痕</button>' : '') + '</span></div>';
        }
        // v35：部门趋势（近 6 个月，固定以当前账期为终点，不随区间按钮变）
        var tr35 = FB.ownerBudgetTrend(ST.month, 6);
        var trendCls = { '连续超': 'neg', '偶发超': 'warn', '未超': 'ok', '无预算': 'dim' };
        var bodyTrend = tr35.owners.map(function (o) {
          var spark = o.series.map(function (v) {
            return '<i class="spark' + (v == null ? ' none' : (v > 1.0001 ? ' over' : '')) + '" title="' + (v == null ? '无预算' : U.num(v * 100, 1) + '%') + '"></i>';
          }).join('');
          return '<tr><td>' + esc(o.name) + '</td><td class="num">' + o.hit + '</td>' +
            '<td class="num ' + (o.over ? 'neg' : '') + '">' + o.over + '</td>' +
            '<td class="num">' + (o.avgRate == null ? '—' : U.num(o.avgRate * 100, 1) + '%') + '</td>' +
            '<td class="' + (trendCls[o.trend] || '') + '">' + esc(o.trend) + '</td>' +
            '<td><span class="spark-row">' + spark + '</span></td></tr>';
        }).join('');
        // v39 → v40：与去年同期对比（单月 / 本季 / 本年累计都支持）
        var yoyBlock = '';
        var yo = FB.ownerBudgetYoYRange(pb.from, pb.to);
        var yoTitle = (pb.from === pb.to)
          ? (U.mLabel(pb.to) + ' vs ' + U.mLabel(yo.lyFrom) + ' · 单月口径')
          : (U.mLabel(pb.from) + ' → ' + U.mLabel(pb.to) + ' vs ' + U.mLabel(yo.lyFrom) + ' → ' + U.mLabel(yo.lyTo) + ' · ' + yo.nMonths + ' 个月累计');
        if (yo.hasLy) {
          var yoBody = yo.rows.map(function (x) {
            var cls = x.deltaRate == null ? '' : (x.deltaRate > 0.0001 ? 'neg' : (x.deltaRate < -0.0001 ? 'ok' : ''));
            return '<tr><td>' + esc(x.name) + (x.status !== '共同' ? ' <span class="dim">' + esc(x.status) + '</span>' : '') + '</td>' +
              '<td class="num">' + (x.budgetCur == null ? '—' : moneyFmt(x.budgetCur)) + '</td>' +
              '<td class="num">' + (x.budgetLy == null ? '—' : moneyFmt(x.budgetLy)) + '</td>' +
              '<td class="num strong">' + (x.actualCur == null ? '—' : moneyFmt(x.actualCur)) + '</td>' +
              '<td class="num">' + (x.actualLy == null ? '—' : moneyFmt(x.actualLy)) + '</td>' +
              '<td class="num">' + (x.rateLy == null ? '—' : pctTxt(x.rateLy)) + ' → ' + (x.rateCur == null ? '—' : pctTxt(x.rateCur)) + '</td>' +
              '<td class="num ' + cls + '">' + (x.deltaRate == null ? '—' : ((x.deltaRate > 0 ? '+' : '') + U.num(x.deltaRate * 100, 1) + ' pt')) + '</td></tr>';
          }).join('');
          yoyBlock = '<div class="rpt-head rpt-head-2"><h3>与去年同期对比</h3><span>' + esc(yoTitle) + '</span></div>' +
            '<div class="preview-table"><table class="rpt"><thead><tr><th>责任部门</th><th class="num">今年预算</th><th class="num">去年预算</th>' +
            '<th class="num">今年实际</th><th class="num">去年实际</th><th class="num">执行率（去年 → 今年）</th><th class="num">变化</th></tr></thead>' +
            '<tbody>' + (yoBody || '<tr><td colspan="7" class="dim">去年同期没有部门预算数据</td></tr>') + '</tbody>' +
            '<tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + moneyFmt(yo.budget) + '</td><td class="num">' + moneyFmt(yo.budgetLy) + '</td>' +
            '<td class="num">' + moneyFmt(yo.actual) + '</td><td class="num">' + moneyFmt(yo.actualLy) + '</td>' +
            '<td class="num">' + (yo.rateLy == null ? '—' : pctTxt(yo.rateLy)) + ' → ' + (yo.rate == null ? '—' : pctTxt(yo.rate)) + '</td>' +
            '<td class="num ' + (yo.deltaRate == null ? '' : (yo.deltaRate > 0.0001 ? 'neg' : 'ok')) + '">' + (yo.deltaRate == null ? '—' : ((yo.deltaRate > 0 ? '+' : '') + U.num(yo.deltaRate * 100, 1) + ' pt')) + '</td></tr></tfoot></table></div>' +
            '<div class="rpt-note">去年同期对比只列<b>今年或去年有预算/有发生额</b>的部门，状态标「仅今年」「仅去年」的说明那个部门只在一边出现（常见于今年新设或去年撤销）。变化列为执行率的百分点差：正 = 今年更接近/更超预算。' +
            (pb.from === pb.to ? '' : '<br>区间口径的去年预算 = 去年同区间各月预算相加（今年预算同理），所以「预算自己也被放大」，两边同倍放大才可比；差的是<b>执行率</b>，不是绝对金额。') +
            '</div>';
        } else {
          yoyBlock = '<div class="rpt-head rpt-head-2"><h3>与去年同期对比</h3><span>' + esc(U.mLabel(yo.lyFrom)) + '</span></div>' +
            '<div class="rpt-note">' + esc(U.mLabel(yo.lyFrom)) + ' 不在这个账套的数据范围内，没有可比的去年同期。</div>';
        }
        // v36：每行可点，进部门下钻
        var bodyO = (ob.list || []).map(function (x) {
          return '<tr class="drill-owner' + (x.over ? ' over' : '') + '" data-owner="' + esc(x.name) + '" title="点这一行，看这个部门的预算项 / 成本 / 费用明细">' +
            '<td><span class="own-name">' + esc(x.name) + '</span><span class="drill-i">›</span>' +
            (x.items && x.items.length ? ' <span class="dim">' + esc(x.items.join('、')) + '</span>' : '') + '</td>' +
            '<td>' + (FB.ownerHead(x.name) ? esc(FB.ownerHead(x.name)) : '<span class="dim">未指定</span>') + '</td>' +
            '<td class="num">' + (x.budget ? moneyFmt(x.budget) : '<span class="dim">未下达</span>') + '</td>' +
            '<td class="num strong">' + (x.budget ? moneyFmt(x.actual) : '<span class="dim">—</span>') + '</td>' +
            '<td class="num ' + (x.over ? 'neg' : '') + '">' + pctTxt(x.rate) + '</td>' +
            '<td class="num ' + (x.gap == null ? 'dim' : (x.gap > 0 ? 'neg' : 'ok')) + '">' + (x.gap == null ? '—' : (x.gap > 0 ? '+' : '') + moneyFmt(x.gap)) + '</td>' +
            '<td class="num">' + (x.cost ? moneyFmt(x.cost) : '—') + '</td>' +
            '<td class="num">' + (x.expense ? moneyFmt(x.expense) : '—') + '</td></tr>';
        }).join('');
        box.innerHTML = '<div class="rpt-head"><h3>责任预算 · 部门预算 vs 部门实际</h3><span>' + esc(pb.label) + ' · 单位：元</span></div>' +
          '<div class="dtx-bar"><button class="btn ghost sm" data-act="owners">部门档案（把部门名对齐）</button>' +
          '<span class="dtx-bar-hint">同一个部门写成两种叫法会散成两行、各自算执行率</span></div>' +
          snapBar +
          '<div class="rpt-cash rpt-cash-3"><div><span>部门预算合计</span><b>' + moneyFmt(ob.totalBudget) + '</b></div>' +
          '<div><span>预算口径实际</span><b>' + moneyFmt(ob.totalActual) + '</b></div>' +
          '<div><span>整体执行率' + (ob.overCount ? '（' + ob.overCount + ' 个部门超）' : '') + '</span><b class="' + (ob.rate != null && ob.rate > 1 ? 'neg' : '') + '">' + pctTxt(ob.rate) + '</b></div></div>' +
          '<div class="ag-sec"><div class="ag-title">近 6 个月：整体执行率与各部门执行率走势</div>' +
          '<div class="chart-wrap" style="height:260px"><div class="chart-slot" data-chart="ownerTrend" role="img" aria-label="责任预算执行率走势图"></div></div></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>责任部门</th><th>负责人</th><th class="num">预算</th><th class="num">预算口径实际</th>' +
          '<th class="num">执行率</th><th class="num">差额（超支为正）</th><th class="num">部门成本</th><th class="num">部门费用</th></tr></thead>' +
          '<tbody>' + (bodyO || '<tr><td colspan="8" class="dim">这段时间没有预算或部门数据</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td></td><td class="num">' + moneyFmt(ob.totalBudget) + '</td><td class="num">' + moneyFmt(ob.totalActual) + '</td>' +
          '<td class="num">' + pctTxt(ob.rate) + '</td><td class="num">' + ((ob.totalActual - ob.totalBudget) > 0 ? '+' : '') + moneyFmt(ob.totalActual - ob.totalBudget) + '</td>' +
          '<td class="num">' + moneyFmt(ob.totalCost) + '</td><td class="num">' + moneyFmt(ob.totalExpense) + '</td></tr></tfoot></table></div>' +
          '<div class="rpt-head rpt-head-2"><h3>部门趋势（近 6 个月）</h3><span>一直超，还是这个月才超</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>责任部门</th><th class="num">有预算月数</th><th class="num">超支月数</th>' +
          '<th class="num">6 个月平均执行率</th><th>判断</th><th>逐月执行率</th></tr></thead><tbody>' + bodyTrend + '</tbody></table></div>' +
          yoyBlock +
          '<div class="rpt-note"><b>两个「实际」不是同一个东西，别混：</b><br>' +
          '· <b>预算口径实际</b>：跟着每个预算项自己的取数口径走（销售预算的自动实际是<b>营业收入</b>，管理预算是<b>管理费用</b>，资本预算是<b>当月新增固定资产原值</b>）。用来判断「目标完成得怎么样」。' +
          '<br>· <b>部门成本 / 部门费用</b>：按成本记录、费用记录里的「业务对象/部门」归集的明细发生额。用来判断「这个部门到底花了多少」。' +
          '<br>所以两列合计天然不相等，这不是错。' +
          (ob.noBudget ? '<br><b>还有 ' + ob.noBudget + ' 个部门只有支出没有预算</b>（如生产中心的成本归集），说明预算还没下达到这个部门——这类部门最容易失控。' : '') +
          '<br>区间口径的预算基数按「月度预算 × 期间自然月数」算，与超支清单一致。' +
          '<br><b>点任意一个部门</b>可以下钻，看这个部门的预算项（按什么口径自动取数）、成本按成本池、费用按类别到底由哪些单据组成。</div>';
        // v36：部门下钻绑定 + 留痕按钮绑定
        Array.prototype.forEach.call(box.querySelectorAll('tr.drill-owner'), function (tr) {
          tr.addEventListener('click', function () { openOwnerDrill(tr.getAttribute('data-owner'), pb.to); });
        });
        Array.prototype.forEach.call(box.querySelectorAll('.snap-bar [data-snap]'), function (b2) {
          b2.addEventListener('click', function (e2) {
            e2.stopPropagation();
            var act2 = b2.getAttribute('data-snap');
            if (act2 === 'save') {
              if (snap36 && !window.confirm(periodTxt36 + ' 已经留过痕了（' + String(snap36.at || '').slice(0, 16).replace('T', ' ') + '）。用当前数据覆盖它？覆盖后「当时的数」就找不回来了。')) return;
              var res36 = FB.ownerSnapSave(key36, { by: 'manual' });
              if (!res36.ok) { toast((isM36 ? '这个月' : '这个区间') + '还没有预算或部门数据，留痕没有意义', 'warn'); return; }
              toast((res36.existed ? '已用当前数据覆盖留痕' : '已留痕') + ' · ' + periodTxt36 + ' · ' + res36.count + ' 个部门', 'ok');
              repaint36();
            } else if (act2 === 'diff') {
              openOwnerSnapDiff(key36);
            } else if (act2 === 'del') {
              if (!window.confirm('取消 ' + periodTxt36 + ' 的留痕？取消后回到「按当前数据实时计算」，之后补单就会改掉它。')) return;
              FB.ownerSnapDel(key36);
              toast('已取消 ' + periodTxt36 + ' 的留痕', 'warn');
              repaint36();
            } else if (act2 === 'list') {
              openOwnerSnapList();
            }
          });
        });
        setTimeout(drawOwnerTrend, 60);
      } else if (tab === 'money') {
        // v44：钱在哪 —— 五个口袋 + 账面赚的和卡里多的差在哪
        var prm = rptPeriod(range);
        var cr = FB.cashReality(prm.to);
        var isM = (prm.from === prm.to);
        var sgn2 = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
        var kindCls = function (v) { return Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down'); };
        var pk = cr.pockets.map(function (x) {
          return '<tr>' +
            '<td>' + esc(x.name) + '</td>' +
            '<td class="num strong">' + moneyFmt(x.amount) + '</td>' +
            '<td class="num">' + U.num(x.share, 1) + '%</td>' +
            '<td class="dim">' + esc(x.note || '') + '</td></tr>';
        }).join('');
        var ow = cr.owes.map(function (x) {
          return '<tr><td>' + esc(x.name) + '</td>' +
            '<td class="num strong">' + moneyFmt(x.amount) + '</td>' +
            '<td class="dim">' + esc(x.note || '') + '</td></tr>';
        }).join('');
        var tw = cr.two.map(function (t) {
          var d = Math.round((t.cash - t.accrual) * 100) / 100;
          return '<tr class="' + (t.strong ? 'rpt-total' : '') + '">' +
            '<td>' + esc(t.name) + '</td>' +
            '<td class="num">' + moneyFmt(t.accrual) + '</td>' +
            '<td class="num">' + moneyFmt(t.cash) + '</td>' +
            '<td class="num ' + kindCls(d) + '">' + sgn2(d) + '</td></tr>';
        }).join('');
        var ld = cr.leads.map(function (x) {
          return '<li><b>' + esc(x.name) + '</b> ' + moneyFmt(x.amount) +
            ' <span class="dim">' + esc(x.note) + '</span></li>';
        }).join('');
        var gapTone = cr.gap >= 0 ? 'ok' : 'warn';
        box.innerHTML = '<div class="rpt-head"><h3>钱在哪</h3><span>' + esc(cr.label) + ' · 单位：元</span></div>' +
          '<div class="rpt-cash rpt-cash-3">' +
          '<div><span>这个月账面赚了</span><b>' + moneyFmt(cr.profit.netProfit) + '</b></div>' +
          '<div><span>卡里多了（少了）</span><b class="' + kindCls(cr.cash.net) + '">' + sgn2(cr.cash.net) + '</b></div>' +
          '<div><span>差 ' + (cr.gap >= 0 ? '（钱比利润多）' : '（钱比利润少）') + '</span><b class="' + kindCls(cr.gap) + '">' + sgn2(cr.gap) + '</b></div>' +
          '</div>' +
          (cr.transit && cr.transit.count
            ? '<div class="rpt-note-s">其中 <b>' + moneyFmt(cr.transit.amount) + '</b> 是<b>在途资金</b>（' + cr.transit.count +
              ' 笔，客户说已付、银行还没到账），这部分已从逾期与催收名单里扣掉。</div>' : '') +
          '<div class="rpt-head mt"><h3>钱在几个口袋里</h3><span>合计 = 资产合计 ' + moneyFmt(cr.totalAssets) + ' · 按资产负债表的资产侧逐项取，不会漏也不会重</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>口袋</th><th class="num">金额</th><th class="num">占资产</th><th>说明</th></tr></thead>' +
          '<tbody>' + (pk || '<tr><td colspan="4" class="dim">这个月还没有资产数据</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>资产合计</td><td class="num">' + moneyFmt(cr.totalAssets) + '</td><td class="num">100.0%</td><td></td></tr></tfoot></table></div>' +
          '<div class="rpt-head mt"><h3>这些钱不是都能动</h3><span>另一头还欠着别人 ' + moneyFmt(cr.totalLiab) + '</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>谁的钱</th><th class="num">金额</th><th>说明</th></tr></thead>' +
          '<tbody>' + (ow || '') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>负债合计</td><td class="num">' + moneyFmt(cr.totalLiab) + '</td><td class="dim">净资产（所有者权益）' + moneyFmt(cr.totalEquity) + '</td></tr></tfoot></table></div>' +
          (cr.payrollPending > 0 ? '<div class="rpt-note-s">另外：本月还有 <b>' + moneyFmt(cr.payrollPending) + '</b> 工资已计提未发 —— 工资当期进费用、发下去才走现金，所以它不在「负债合计」里，但确实是下个月要付的钱。</div>' : '') +
          '<div class="rpt-head mt"><h3>两个口径：账面 vs 卡里</h3><span>权责发生制（该收该付）　对照　收付实现制（实在收到实在付出）</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>项目</th><th class="num">账面（该收该付）</th><th class="num">现金（实收实付）</th><th class="num">差</th></tr></thead>' +
          '<tbody>' + tw + '</tbody></table></div>' +
          '<div class="rpt-head mt"><h3>为什么赚的和多的不是同一个数</h3><span>四条线索，每条都能单独核对</span></div>' +
          '<ul class="money-leads">' + ld + '</ul>' +
          (function () {
            // v45：把「钱」和「单」对上 —— 还没挂到单据上的收付在这里能看到并直接认领
            var uc = cr.unclaimed || { inLeft: 0, outLeft: 0, count: 0, list: [] };
            var urows = (uc.list || []).slice(0, 6).map(function (x) {
              return '<tr><td>' + esc(x.date || '') + '</td><td>' + esc(x.title || '') + '</td>' +
                '<td class="' + (x.dir === 'out' ? 'cl-out' : 'cl-in') + '">' + (x.dir === 'out' ? '付出' : '收到') + '</td>' +
                '<td class="num">' + moneyFmt(x.amount) + '</td>' +
                '<td class="num strong">' + moneyFmt(x.left) + '</td>' +
                '<td><button class="btn ghost sm" data-act="claims">去认领</button></td></tr>';
            }).join('');
            return '<div class="rpt-head mt"><h3>还没挂到单据上的收付</h3>' +
              '<span>收 ' + moneyFmt(uc.inLeft) + ' · 付 ' + moneyFmt(uc.outLeft) + ' · ' + (uc.count || 0) + ' 笔没对上单</span></div>' +
              ((uc.count || 0)
                ? '<div class="preview-table cl-scroll"><table class="rpt"><thead><tr><th>日期</th><th>摘要</th><th>方向</th>' +
                  '<th class="num">金额</th><th class="num">还没认</th><th></th></tr></thead><tbody>' + urows + '</tbody></table></div>'
                : '<p class="rpt-note-s">这个月的收付都能对上单据了。</p>') +
              '<div class="rpt-note-s">这一节是把「钱」和「单」缝起来的地方：认领一笔流水，就是告诉系统这笔钱收的是哪张单、付的是哪张单。' +
              '认完以后应收应付余额直接减、不会再挂一遍，勾稽也会跟着对上。</div>';
          })() +
          (function () {
            // v46：净利润 → 现金 的桥表（一行一行把账面利润调成卡里净增）
            var bg = FB.cashBridge(prm.to);   // 这里在 money 分支里，期间变量是 prm（sp 只在经营摘要分支）
            var trows = bg.terms.map(function (t, i) {
              return '<tr' + (i === 0 ? ' class="bg-first"' : '') + '><td>' + esc(t.name) + '</td>' +
                '<td class="num ' + (t.amount < 0 ? 'neg' : (t.amount > 0 ? 'pos' : '')) + '">' + moneyFmt(t.amount) + '</td>' +
                '<td class="dim">' + esc(t.note || '') + '</td></tr>';
            }).join('');
            return '<div class="rpt-head mt"><h3>净利润 → 现金：逐项调节</h3>' +
              '<span>' + esc(bg.label) + ' · ' + (bg.balanced ? '正好配上' : '还差 ' + moneyFmt(Math.abs(bg.residual))) + '</span></div>' +
              '<div class="preview-table"><table class="rpt bg-tbl"><thead><tr><th>项目</th><th class="num">金额</th><th>说明</th></tr></thead><tbody>' +
              trows +
              '<tr class="bg-sum"><td>调整后应该是多少现金净增</td><td class="num strong">' + moneyFmt(bg.total) + '</td><td class="dim">上面几项相加</td></tr>' +
              '<tr class="bg-sum"><td>现金流量表实际净增</td><td class="num strong">' + moneyFmt(bg.cashNet) + '</td><td class="dim">资金台账</td></tr>' +
              '<tr class="' + (bg.balanced ? 'bg-ok' : 'bg-diff') + '"><td>还没解释的差额</td><td class="num strong">' + moneyFmt(bg.residual) + '</td>' +
              '<td class="dim">为 0 说明每一分钱都对上了</td></tr>' +
              '</tbody></table></div>' +
              '<div class="rpt-note-s">' + esc(bg.note) + '</div>';
          })() +
          '<div class="rpt-note">' +
          '<b>这张表在看什么</b>：同一段时间，账面上「赚了多少」和卡里「多了多少」通常不是同一个数。' +
          '原因是记账按「该收该付」（开了单就算收入、收到票就算成本），而现金按「实在收到、实在付出」走。' +
          '<br><b>净额那一行</b>才是可以直接比的：账面净利润 ' + moneyFmt(cr.profit.netProfit) + ' vs 卡里净增 ' + moneyFmt(cr.cash.net) + '，差 ' + moneyFmt(cr.gap) + '。' +
          '上面两行（收入 / 成本费用）<b>不能相加减出净额差</b> —— 账面是不含增值税的，现金是含增值税的，还有代扣个税、所得税这些只进一边不进另一边的项。' +
          '<br><b>四条线索不是加总关系</b>：它们各自解释「为什么差」，但加起来不等于差额。' +
          '因为本项目里资金台账（收款/付款流水）和各模块单据（应收、成本、工资）是<b>分开录入</b>的，没有「哪笔流水是哪张单的」这层对应关系，硬凑等式只会凑出假数。' +
          '现在有了「流水认领单据」和上面的桥表：把收付认到具体的单上以后，这一行差额会越来越小；' +
          '想看「完全配平」长什么样，可以新建一本「闭环示例账套」（账套弹窗里一键生成），那本账的差额是 0。' +
          '<br><b>折旧这条要特别注意</b>：本月还有 ' + cr.pendingCount + ' 项折旧没提（合计 ' + moneyFmt(cr.pendingDep) + '）。' +
          '提了以后账面利润会变小，但卡里一分钱不变 —— 这就是「赚的」和「多的」天然会拉开的地方。' +
          (!isM ? '<br><b>期间</b>：上方数字固定按<b>期间末月（' + esc(cr.label) + '）单月</b>口径；要按区间看得把「本月」切回来。' : '') +
          '</div>';
      } else if (tab === 'ticket') {
        // v71：票账差异 —— 开了票没确认收入 / 确认了收入没开票，各多少、配对了多少
        var tPr = rptPeriod(range);   // 这一支不能借 prm（它只在「钱在哪」分支里赋值）
        var tb = FB.ticketBookDiff(tPr.to);
        var tsum = function (label, val, sub, tone) {
          return '<div class="tk-card"><div class="tk-l">' + esc(label) + '</div>' +
            '<div class="tk-v ' + (tone || '') + '">' + moneyFmt(val) + '</div>' +
            '<div class="tk-s">' + esc(sub) + '</div></div>';
        };
        var tbody = tb.rows.map(function (x) {
          var why = Math.abs(x.net) < 0.005 ? '两边对平'
            : (x.net > 0 ? ('开票比确认收入多 ' + moneyFmt(x.net) + '（预开票 / 上期收入本期开票）')
              : ('还有 ' + moneyFmt(-x.net) + ' 收入没开票'));
          return '<tr><td>' + esc(x.party) + '</td>' +
            '<td class="num">' + moneyFmt(x.rev) + '</td>' +
            '<td class="num">' + moneyFmt(x.billOut) + '</td>' +
            '<td class="num">' + (x.over > 0.005 ? moneyFmt(x.over) : '—') + '</td>' +
            '<td class="num">' + (x.under > 0.005 ? moneyFmt(x.under) : '—') + '</td>' +
            '<td class="num">' + (x.paired > 0.005 ? moneyFmt(x.paired) : '—') + '</td>' +
            '<td class="dim">' + esc(why) + '</td></tr>';
        }).join('');
        body = '<div class="tk-cards">' +
          tsum('已开票、还没确认收入', tb.overAll, '票开了，收入还没确认（预开票）', tb.overAll > 0.005 ? 'warn' : '') +
          tsum('已确认收入、还没开票', tb.underAll, '收入确认了，票还没开（不开票也算）', tb.underAll > 0.005 ? 'warn' : '') +
          tsum('本月已配对', tb.pairedAll, tb.pairCnt + ' 张票配上了单据', 'ok') +
          '</div>' +
          (tb.rows.length ? '<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th>' +
            '<th class="num">确认收入</th><th class="num">销项票面</th>' +
            '<th class="num">已开票未确认</th><th class="num">已确认未开票</th><th class="num">已配对</th><th>说明</th></tr></thead><tbody>' +
            tbody + '</tbody></table></div>'
            : '<div class="adv-note">' + esc(tPr.to) + ' 这个月既没有确认收入、也没有销项票。</div>') +
          '<div class="rpt-note-s">差额不是错误，是<b>开票与确认收入的时间差</b>：先开票后发货、或先发货后开票，两边就会差一笔。' +
          '想看当月并排去「收入 × 开票对照」；想减少差异，用那里的「配票」把票和单据对上，这一页的「已配对」就会动。' +
          '收入与应收只认对账单，发票怎么开都不改收入 —— 这是 v67 定下的口径。</div>';
        box.innerHTML = body;
      } else if (tab === 'cost') {
        // v29：标准成本 vs 实际 —— 材料 / 人工 / 制造费用三段差异
        var prc = rptPeriod(range);
        var cc = (prc.from === prc.to) ? FB.costStdCompare(prc.to) : FB.costStdCompareRange(prc.from, prc.to);
        var hasStd = cc.standard != null;
        var sgn = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
        var vCls = function (v) { return v == null ? 'dim' : (Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down')); };
        var body3 = cc.rows.map(function (r) {
          var v = (r.std == null) ? null : r.actual - r.std;
          var pct = (r.std == null || !r.std) ? null : (r.actual - r.std) / Math.abs(r.std) * 100;
          return '<tr class="drill" data-costseg="' + r.k + '" title="点这一行看是哪几条成本记录贡献的差异">' +
            '<td>' + esc(r.name) + ' <span class="drill-i">›</span></td>' +
            '<td class="num strong">' + moneyFmt(r.actual) + '</td>' +
            '<td class="num">' + (r.std == null ? '<span class="dim">未设标准</span>' : moneyFmt(r.std)) + '</td>' +
            '<td class="num ' + vCls(v) + '">' + (v == null ? '—' : sgn(v)) + '</td>' +
            '<td class="num ' + vCls(v) + '">' + (pct == null ? '—' : (pct > 0 ? '+' : '') + U.num(pct, 1) + '%') + '</td></tr>';
        }).join('');
        var totV = cc.variance;
        // v32：按物料汇总 —— 哪种料超支最多、是买贵了还是用多了
        var bm = (prc.from === prc.to) ? FB.costByMaterial(prc.to) : FB.costByMaterialRange(prc.from, prc.to);
        var bodyM = bm.groups.map(function (g) {
          return '<tr class="drill-mat" data-mat="' + esc(g.name) + '" title="点这一行看这个物料下的成本记录">' +
            '<td>' + esc(g.name) + (g.matched ? '' : ' <span class="dim">未匹配物料表</span>') + ' <span class="drill-i">›</span></td>' +
            '<td class="num">' + (g.qty ? g.qty + (g.unit ? ' ' + esc(g.unit) : '') : '—') +
              (g.stdQty ? '<span class="dim"> / ' + g.stdQty + '</span>' : '') + '</td>' +
            '<td class="num strong">' + moneyFmt(g.amount) + '</td>' +
            '<td class="num">' + (g.standard == null ? '<span class="dim">未设标准</span>' : moneyFmt(g.standard)) + '</td>' +
            '<td class="num ' + vCls(g.variance) + '">' + (g.variance == null ? '—' : sgn(g.variance)) + '</td>' +
            '<td class="num ' + vCls(g.priceVar) + '">' + (g.priceVar == null ? '—' : sgn(g.priceVar)) + '</td>' +
            '<td class="num ' + vCls(g.qtyVar) + '">' + (g.qtyVar == null ? '—' : sgn(g.qtyVar)) + '</td></tr>';
        }).join('');
        // v33：按部门（承担主体）汇总 —— 谁在花钱
        var bp = (prc.from === prc.to) ? FB.costByParty(prc.to) : FB.costByPartyRange(prc.from, prc.to);
        var bodyP = bp.parties.map(function (g) {
          return '<tr>' +
            '<td>' + esc(g.name) + '</td>' +
            '<td class="num">' + g.count + '</td>' +
            '<td class="num strong">' + moneyFmt(g.amount) + '</td>' +
            '<td class="num">' + U.num(g.share * 100, 1) + '%</td>' +
            '<td class="num">' + moneyFmt(g.qty) + '</td>' +
            '<td class="num">' + (g.standard == null ? '<span class="dim">未设标准</span>' : moneyFmt(g.standard)) + '</td>' +
            '<td class="num ' + vCls(g.variance) + '">' + (g.variance == null ? '—' : sgn(g.variance)) + '</td></tr>';
        }).join('');
        box.innerHTML = '<div class="rpt-head"><h3>成本差异分析</h3><span>' + esc(prc.label) + ' · 单位：元</span></div>' +
          '<div class="rpt-cash rpt-cash-3"><div><span>实际成本</span><b>' + moneyFmt(cc.actual) + '</b></div>' +
          '<div><span>标准成本</span><b>' + (hasStd ? moneyFmt(cc.standard) : '未设标准') + '</b></div>' +
          '<div><span>差异' + (hasStd && cc.rate != null ? '（' + (cc.rate > 0 ? '+' : '') + U.num(cc.rate, 1) + '%）' : '') + '</span><b class="' + vCls(totV) + '">' + (hasStd ? sgn(totV) : '—') + '</b></div></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>成本性质</th><th class="num">实际成本</th><th class="num">标准成本</th><th class="num">差异</th><th class="num">幅度</th></tr></thead>' +
          '<tbody>' + body3 + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + moneyFmt(cc.actual) + '</td><td class="num">' + (hasStd ? moneyFmt(cc.standard) : '—') + '</td>' +
          '<td class="num ' + vCls(totV) + '">' + (hasStd ? sgn(totV) : '—') + '</td>' +
          '<td class="num ' + vCls(totV) + '">' + (hasStd && cc.rate != null ? (cc.rate > 0 ? '+' : '') + U.num(cc.rate, 1) + '%' : '—') + '</td></tr></tfoot></table></div>' +
          '<div class="rpt-head mt"><h3>按物料看</h3><span>哪种料超支最多 · 按差异绝对值排序</span></div>' +
          '<div class="preview-table"><table class="rpt mat-sum"><thead><tr><th>物料</th><th class="num">实际 / 标准用量</th>' +
          '<th class="num">实际金额</th><th class="num">标准金额</th><th class="num">差异</th><th class="num">价格差异</th><th class="num">用量差异</th></tr></thead>' +
          '<tbody>' + (bodyM || '<tr><td colspan="7" class="dim">这段时间没有成本记录</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td></td><td class="num">' + moneyFmt(bm.amount) + '</td>' +
          '<td class="num">' + (bm.standard == null ? '—' : moneyFmt(bm.standard)) + '</td>' +
          '<td class="num ' + vCls(bm.variance) + '">' + (bm.variance == null ? '—' : sgn(bm.variance)) + '</td>' +
          '<td colspan="2"></td></tr></tfoot></table></div>' +
          '<div class="rpt-head mt"><h3>按部门看（承担主体）</h3><span>谁在花钱 · 按归集金额排序</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>部门 / 承担主体</th><th class="num">笔数</th>' +
          '<th class="num">归集成本</th><th class="num">占比</th><th class="num">业务量</th><th class="num">标准成本</th><th class="num">差异</th></tr></thead>' +
          '<tbody>' + (bodyP || '<tr><td colspan="7" class="dim">这段时间没有成本记录</td></tr>') + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + bp.count + '</td><td class="num">' + moneyFmt(bp.amount) + '</td>' +
          '<td class="num">100.0%</td><td></td>' +
          '<td class="num">' + (bp.hasStd ? moneyFmt(bp.parties.reduce(function (a, g) { return a + (g.standard || 0); }, 0)) : '—') + '</td>' +
          '<td class="num ' + vCls(bp.variance) + '">' + (bp.variance == null ? '—' : sgn(bp.variance)) + '</td></tr></tfoot></table></div>' +
          '<div class="rpt-note">' +
          '<b>按部门看</b>：按成本记录的「业务对象/部门」归集，回答「哪个部门承担了多少成本」。和「按物料看」是同一批数据的两种切法，合计必然一致。' +
          '<br><b>按物料看</b>：事项名里能对上「物料标准表」的物料名（长名优先）就归到这个物料下，对不上的按成本池单列（如「其他 · 直接人工」），<b>不会把不同计量的用量加在一起</b>。点任意一行可以看这个物料下的成本记录。' +
          '<br><b>怎么读</b>：差异 = 实际 − 标准。<b>正数 = 超支（不利）</b>，负数 = 低于标准（有利、省钱）。颜色只表示金额高低，不代表责任归属——产量结构变了也会让材料差异变正。' +
          '<br><b>标准从哪来</b>：①成本记录上填了「单位标准成本」→ 标准 = 单位标准 × 当月业务量（本表当前口径：' + (cc.stdSource === 'unit' ? '<b>逐条单位标准</b>' : cc.stdSource === 'budget' ? '<b>预算模块里的标准成本</b>（按各段实际占比拆分，仅供参考）' : '<b>未设标准</b>') + '）；' +
          '②没填就看「预算管理」里业务维度为「标准成本」的那笔数。' +
          '<br><b>没设标准的那一段只显示实际</b>，不参与合计差异，避免把「没设标准」当成「省了钱」。想用起来：在成本模块给每条记录填「单位标准成本」，或到预算模块加一条维度为「标准成本」的月度预算。' +
          '<br><b>口径</b>：实际成本取成本模块当月归集额（含「折旧归集」那条制造费用，<b>不再叠加折旧计提</b>，否则制造费用会算两遍）。' +
          '<br><b>点上面任意一行</b>可以下钻，看是哪几条成本记录把差异拉开的（有标准单价/标准用量的记录会拆成价格差异与用量差异）。' +
          '</div>';
        Array.prototype.forEach.call(box.querySelectorAll('tr.drill'), function (tr) {
          tr.addEventListener('click', function () { openCostDrill(prc, tr.getAttribute('data-costseg')); });
        });
        Array.prototype.forEach.call(box.querySelectorAll('tr.drill-mat'), function (tr) {
          var nm = tr.getAttribute('data-mat');
          var grp = bm.groups.filter(function (g) { return g.name === nm; })[0];
          tr.addEventListener('click', function () { openMaterialDrill(prc, nm, grp ? grp.ids : []); });
        });
      } else {
        // v16：折旧表 —— 每台资产的月折旧、已提累计、净值、剩余月数
        var pd = rptPeriod(range);
        var dm = pd.to;
        var rows2 = FB.depreciationSchedule(dm);
        var totOrig = rows2.reduce(function (a, r) { return a + r.original; }, 0);
        var totAcc = rows2.reduce(function (a, r) { return a + r.acc; }, 0);
        var totMonth = rows2.reduce(function (a, r) { return a + (r.done ? 0 : r.plan); }, 0);
        var body2 = rows2.length ? rows2.map(function (r) {
          return '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.category || '—') + '</td>' +
            '<td class="num">' + moneyFmt(r.original) + '</td><td class="num">' + r.life + '</td>' +
            '<td class="num">' + moneyFmt(r.monthly) + '</td>' +
            '<td class="num">' + (r.done ? '已提' : moneyFmt(r.plan)) + '</td>' +
            '<td class="num">' + moneyFmt(r.acc) + '</td>' +
            '<td class="num strong">' + moneyFmt(r.net) + '</td>' +
            '<td class="num">' + r.remainMonths + '</td>' +
            '<td>' + esc(r.state) + (r.disposedAt ? '<i class="pst-note">' + esc(r.disposedAt) + '</i>' : '') + '</td></tr>';
        }).join('') : '<tr><td colspan="10" class="dim">还没有录入固定资产</td></tr>';
        box.innerHTML = '<div class="rpt-head"><h3>折旧表</h3><span>' + esc(U.mLabel(dm)) + ' · 单位：元</span></div>' +
          '<div class="preview-table"><table class="rpt"><thead><tr><th>资产</th><th>类别</th><th class="num">原值</th><th class="num">年限</th>' +
          '<th class="num">月折旧</th><th class="num">本月</th><th class="num">累计折旧</th><th class="num">净值</th>' +
          '<th class="num">剩余月数</th><th>状态</th></tr></thead><tbody>' + body2 + '</tbody>' +
          '<tfoot><tr class="rpt-total"><td>合计</td><td></td><td class="num">' + moneyFmt(totOrig) + '</td><td></td><td></td>' +
          '<td class="num">' + moneyFmt(totMonth) + '</td><td class="num">' + moneyFmt(totAcc) + '</td>' +
          '<td class="num">' + moneyFmt(totOrig - totAcc) + '</td><td></td><td></td></tr></tfoot></table></div>' +
          '<div class="rpt-cash rpt-cash-3"><div><span>原值合计</span><b>' + moneyFmt(totOrig) + '</b></div>' +
          '<div><span>累计折旧</span><b>' + moneyFmt(totAcc) + '</b></div>' +
          '<div><span>净值</span><b>' + moneyFmt(totOrig - totAcc) + '</b></div></div>' +
          '<div class="rpt-note">按直线法：月折旧 = 原值 ÷ 折旧年限 ÷ 12。当月增加的资产下月起提，处置当月照提、次月停提；「本月」列显示本月计划额或「已提」。净值 = 原值 − 累计折旧，与资产负债表固定资产净值口径一致；单台明细到「固定资产」列表点卡片图标看。</div>';
      }
    }
    pane();
    mask.querySelector('#rptExport').addEventListener('click', function () { exportReports(range); });
    mask.querySelector('#rptPack').addEventListener('click', function () { exportMonthPack(range); });
    mask.querySelector('#rptPrint').addEventListener('click', function () { printReports(range); });
    var rptAllBtn = mask.querySelector('#rptPrintAll');
    if (rptAllBtn) rptAllBtn.addEventListener('click', function () { printReports(range, { detail: true }); });
    var shBtn = mask.querySelector('#rptSheet');
    if (shBtn) shBtn.addEventListener('click', function () { closeModal(mask); openShareholderSheet(); });
    var rptBasisBtn = mask.querySelector('#rptBasis');
    if (rptBasisBtn) rptBasisBtn.addEventListener('click', function () { openBasis(); });
    $$('#rptTabs .tab', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        tab = b.getAttribute('data-tab');
        $$('#rptTabs .tab', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        // v11：三个 tab 都支持切换期间（资产负债表取期末，现金流量表走区间累计）
        mask.querySelector('#rptRange').style.display = '';
        pane();
      });
    });
    $$('#rptRange .seg-btn', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        range = b.getAttribute('data-r');
        $$('#rptRange .seg-btn', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        pane();
      });
    });
  }

  /* ---------------- 月结与期初余额 ---------------- */
  function openClosing() {
    var op = FB.opening();
    var closed = FB.isClosed(ST.month);
    var body =
      '<div class="close-banner ' + (closed ? 'closed' : '') + '">' +
      '<div class="cb-main"><b>' + U.mLabel(ST.month) + '</b> ' + (closed ? '已关账' + (FB.db.closings[ST.month] && FB.db.closings[ST.month].at ? '（' + new Date(FB.db.closings[ST.month].at).toLocaleString('zh-CN') + '）' : '') : '尚未关账') + '</div>' +
      '<div class="cb-act">' + (closed
        ? '<button class="btn ghost sm" id="doReopen">重新开启本月</button>'
        : '<button class="btn primary sm" id="doClose">关闭本月账目</button>') + '</div>' +
      '</div>' +
      '<p class="modal-text">关账后该月默认<b>不允许再改数</b>（新增 / 编辑 / 删除 / 导入都会被拦下），确认无误再关；要改先「重新开启本月」，或在下面打开强制修改。</p>' +
      '<label class="chk" style="margin:2px 0 10px"><input type="checkbox" id="allowClosed"' + (FB.settings().allowClosedEdit ? ' checked' : '') + '> 允许修改已关账月份（不推荐，会让已定稿的报表变数）</label>' +
      '<div class="opening-title">年末结转</div>' + yearCloseHTML() +
      '<div class="rpt-note">结转 = 把这一年的「本年利润」推进「以前年度未分配利润」，只写一条记录、不动任何业务数据，随时可以撤销。' +
      '不做结转报表也照样平（权益是倒挤的），但看年报时分不清哪年是哪年的利润。</div>' +
      '<div class="opening-title">期初余额 / 建账参数</div>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="opExport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出期初对账表</button>' +
      '<button class="btn ghost sm" id="opImport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>按对账金额批量导入</button>' +
      '<span class="adj-hint">先导出现有对账表，按会计给的余额改数字，再导回来</span>' +
      '<input type="file" id="opFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="opPartyRecv">按客户导入期初应收</button>' +
      '<button class="btn ghost sm" id="opPartyPay">按供应商导入期初应付</button>' +
      '<button class="btn ghost sm" id="opPartyTpl">下载期初挂账模板</button>' +
      '<button class="btn ghost sm" id="opPackBtn">期初模板包（四表一起导）</button>' +
      '<span class="adj-hint">模板三列：客户 / 金额 / 约定回款日，一行一个客户，70 个客户一次导完</span>' +
      '<input type="file" id="opPartyFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="opening-grid">' +
      fieldRow('opCash', '期初货币资金', op.cash) +
      fieldRow('opBank', '期初银行存款', op.bank) +
      roRow('opRecv', '期初应收账款', FB.openingValue('receivable'), initCount('receivable') + ' 个客户挂了期初；点上面「按客户导入期初应收」批量录') +
      roRow('opPay', '期初应付账款', FB.openingValue('payable'), initCount('payable') + ' 个供应商挂了期初；点上面「按供应商导入期初应付」批量录') +
      fieldRow('opOrig', '固定资产原值', op.assetOrig) +
      fieldRow('opDep', '累计折旧', op.assetDep) +
      fieldRow('opEquity', '实收资本', (FB.db.reports && FB.db.reports.equity) || 0) +
      fieldRow('opTax', '所得税率(%)', Math.round(((FB.db.reports && FB.db.reports.taxRate) || 0.25) * 100)) +
      '</div>' +
      '<div class="rpt-note">期初货币资金 / 银行存款是资金台账的起点：保存后所有月份余额曲线整体平移，三大报表与勾稽校验立即重算。期初应收应付、实收资本与所得税率用于资产负债表与所得税测算。</div>';

    // 年末结转列表：一年一行，已结转的显示结转时间并可撤销
    function yearCloseHTML() {
      var years = {};
      (FB.MONTHS || []).forEach(function (m) { years[String(m).slice(0, 4)] = true; });
      var list = Object.keys(years).sort();
      if (!list.length) return '<div class="empty small"><p>还没有跨年的数据。</p></div>';
      return '<div class="yc-list">' + list.map(function (y) {
        var np = FB.yearNetProfit(y);
        var rec = (FB.db.yearClose || {})[y];
        var hasDec = FB.MONTHS.indexOf(y + '-12') >= 0;
        var note = rec ? '已结转 · ' + new Date(rec.at).toLocaleDateString('zh-CN')
          : (hasDec ? '未结转' : '该年 12 月还没有数据');
        return '<div class="yc-row' + (rec ? ' done' : '') + '">' +
          '<span class="yc-year">' + y + ' 年</span>' +
          '<span class="yc-np">净利润 <b>' + moneyFmt(np) + '</b></span>' +
          '<span class="yc-state">' + esc(note) + '</span>' +
          (rec ? '<button class="btn ghost sm" data-yc="' + y + '" data-mode="reopen">撤销结转</button>'
            : '<button class="btn primary sm" data-yc="' + y + '" data-mode="close">结转</button>') +
          '</div>';
      }).join('') + '</div>';
    }

    function fieldRow(id, label, v) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input class="inp num" id="' + id + '" type="number" step="0.01" value="' + (v == null ? 0 : v) + '"></div>';
    }
    // 期初应收/应付是「客户挂账单的汇总」，不是能直接改的数：只读显示 + 说明从哪改
    function initCount(kind) {
      return (FB.records(kind) || []).filter(function (x) { return x.init && x.status !== '已作废'; }).length;
    }
    function roRow(id, label, v, hint) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label>' +
        '<input class="inp num" id="' + id + '" type="text" readonly value="' + U.money(v == null ? 0 : v) + '">' +
        '<div class="field-hint">' + esc(hint) + '</div></div>';
    }

    var mask = modal({
      eyebrow: '期末处理',
      title: '月结与期初余额',
      sub: '标记已核对月份、维护建账基数',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="saveOpening">保存期初设置</button>'
    });

    if (closed) {
      mask.querySelector('#doReopen').addEventListener('click', function () {
        FB.reopenMonth(ST.month); closeModal(mask); toast(U.mLabel(ST.month) + ' 已重新开启'); render();
      });
    } else {
      mask.querySelector('#doClose').addEventListener('click', function () {
        FB.closeMonth(ST.month); closeModal(mask); toast(U.mLabel(ST.month) + ' 已关账'); render();
      });
    }
    mask.querySelector('#allowClosed').addEventListener('change', function (e) {
      FB.setSettings({ allowClosedEdit: e.target.checked });
      toast(e.target.checked ? '已允许修改已关账月份' : '已恢复：关账后禁止改数', e.target.checked ? 'warn' : 'ok');
    });
    mask.querySelector('#saveOpening').addEventListener('click', function () {
      var g = function (id) { return +mask.querySelector('#' + id).value || 0; };
      FB.setOpening({
        cash: g('opCash'), bank: g('opBank'),
        assetOrig: g('opOrig'), assetDep: g('opDep')
      });
      FB.db.reports = FB.db.reports || {};
      FB.db.reports.equity = g('opEquity');
      FB.db.reports.taxRate = (g('opTax') || 25) / 100;
      FB.save(true);
      closeModal(mask); toast('期初设置已保存'); render();
    });

    mask.querySelector('#opExport').addEventListener('click', function () {
      try {
        var rows = FB.openingRows();
        var wb = XL().utils.book_new();
        var ws = XL().utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 46 }];
        XL().utils.book_append_sheet(wb, ws, '期初对账表');
        writeXlsx(wb, '期初余额对账表_' + ST.month + '.xlsx');
        toast('已导出期初对账表，改完数字再导回来');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#opImport').addEventListener('click', function () {
      mask.querySelector('#opFile').click();
    });

    mask.querySelector('#opFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XL().read(new Uint8Array(rd.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          var r = FB.importOpening(aoa);
          if (!r.ok) { alert('没有读到任何可识别的期初项目：\n' + (r.errors || []).join('\n')); return; }
          var msg = '已更新 ' + r.applied.length + ' 项：\n' + r.applied.join('\n');
          if (r.errors && r.errors.length) msg += '\n\n以下行被跳过：\n' + r.errors.join('\n');
          alert(msg);
          closeModal(mask); openClosing(); render();
          toast('期初已按对账金额更新 ' + r.applied.length + ' 项');
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });

    var partyKind = 'receivable';
    function partyTpl() {
      try {
        var isPay = partyKind === 'payable';
        var who = isPay ? '供应商' : '客户';
        var head = isPay ? ['供应商', '金额', '约定付款日'] : ['客户', '金额', '约定回款日'];
        var notes = [
          '期初' + (isPay ? '应付' : '应收') + '挂账模板 · 填写说明',
          '',
          '1. 一行一个' + who + '，共三列：' + who + ' / 金额 / 约定' + (isPay ? '付款' : '回款') + '日。',
          '2. 金额填数字，不要带「¥」和千分位；约定日期可以不填（写 2026-09-30 这种格式）。',
          '3. ' + who + '名要和「批量导入」里填的往来单位**完全一致**，否则以后的收款/付款冲不到这张期初挂账上。',
          '4. 同一个' + who + '重复导入会被跳过（提示「已有期初挂账」），不会重复计。要改金额，到应收/应付模块的「对账表」导入。',
          '5. 导入后，期初' + (isPay ? '应付' : '应收') + '自动等于这些挂账单的合计，弹窗里那个框是只读的。'
        ];
        saveTemplate((isPay ? '期初应付' : '期初应收') + '挂账模板.xlsx', '期初挂账',
          [head, [isPay ? '示例供应商' : '示例客户', 125000, '2026-09-30']],
          [{ wch: 24 }, { wch: 14 }, { wch: 14 }], notes);
      } catch (e) { toast('下载失败：' + e.message, 'err'); }
    }
    mask.querySelector('#opPartyTpl').addEventListener('click', partyTpl);
    var opPackBtn = mask.querySelector('#opPackBtn');
    if (opPackBtn) opPackBtn.addEventListener('click', function () {
      closeModal(mask);
      openOpeningImport({ after: function () { openClosing(); render(); } });
    });
    mask.querySelector('#opPartyRecv').addEventListener('click', function () { partyKind = 'receivable'; mask.querySelector('#opPartyFile').click(); });
    mask.querySelector('#opPartyPay').addEventListener('click', function () { partyKind = 'payable'; mask.querySelector('#opPartyFile').click(); });
    mask.querySelector('#opPartyFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XL().read(new Uint8Array(rd.result), { type: 'array', cellDates: true, raw: false });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          var r = FB.importPartyOpening(partyKind, aoa, { month: ST.month });
          if (!r.created) {
            alert('没有新建任何挂账单。\n' + (r.errors || []).join('\n'));
            return;
          }
          var msg = '已生成 ' + r.created + ' 张期初挂账，合计 ' + moneyFmt(r.total) + '。';
          if (r.skipped) msg += '\n跳过 ' + r.skipped + ' 行。';
          if (r.errors && r.errors.length) msg += '\n\n' + r.errors.slice(0, 15).join('\n');
          alert(msg);
          closeModal(mask);
          openClosing();
          render();
          toast('期初挂账已导入 ' + r.created + ' 个' + (partyKind === 'payable' ? '供应商' : '客户'));
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });

    $$('[data-yc]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var y = b.getAttribute('data-yc'), mode = b.getAttribute('data-mode');
        if (mode === 'reopen') {
          FB.yearEndReopen(y);
          closeModal(mask); openClosing(); render();
          toast(y + ' 年已撤销结转，本年利润退回');
        } else {
          var np = FB.yearNetProfit(y);
          if (!confirm(y + ' 年结转：把本年利润 ' + moneyFmt(np) + ' 转入以前年度未分配利润。\n结转后该年「本年利润」显示为 0，可随时撤销。继续？')) return;
          FB.yearEndClose(y);
          closeModal(mask); openClosing(); render();
          toast(y + ' 年已结转：' + moneyFmt(np));
        }
      });
    });
  }

  /* ---------------- 审计日志与撤销 ---------------- */
  var ACT_LABOR = { seed: '初始化', init: '初始化账套', create: '新增', delete: '删除', batchDelete: '批量删除', batchUpdate: '批量修改', import: '导入', reset: '重置', close: '关账', reopen: '开账', opening: '期初', pay: '付款', arp: '核销', autofix: '自动修复', batch: '批量', claim: '认领', claimBatch: '批量认领', copyMonth: '复制月度', depreciation: '折旧', depreciationUndo: '折旧撤销', dispose: '处置', dunning: '催收', forecast: '预测', habitForget: '遗忘习惯', match: '匹配', merge: '合并', modeSwitch: '模式切换', modulePreset: '模块预设', moduleToggle: '模块开关', noBill: '无单据', ownerHead: '所有者', ownerSnap: '所有者快照', ownerSnapDel: '所有者快照删除', partyInfo: '合作方信息', partyTag: '合作方标签', prepaid: '预付款', purge: '清除', rate: '费率', settings: '设置', target: '目标', template: '模板', unWriteOff: '取消核销', unclaim: '取消认领', undispose: '取消处置', update: '更新', writeOff: '核销', yearClose: '年结', yearReopen: '重新年结', '模板包导入': '模板包导入' };
  function openAudit() {
    var fMod = '', fAct = '', fQ = '';
    function rows() {
      return FB.auditLog().filter(function (a) {
        if (fMod && a.mod !== fMod) return false;
        if (fAct && a.action !== fAct) return false;
        if (fQ) {
          var hay = [a.title, a.note, a.month, a.action].filter(Boolean).join(' ').toLowerCase();
          if (hay.indexOf(fQ.toLowerCase()) < 0) return false;
        }
        return true;
      });
    }
    function bodyHTML() {
      var log = rows();
      if (!log.length) return '<div class="empty small"><p>没有符合条件的操作记录。</p></div>';
      return '<div class="audit-list">' + log.map(function (a) {
        var t = new Date(a.t);
        var ts = ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2) + ' ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) + ':' + ('0' + t.getSeconds()).slice(-2);
        var modName = a.mod && MOD[a.mod] ? FB.moduleName(a.mod) : '系统';
        var detail = a.count ? ('共 ' + a.count + ' 条') : '';
        if (a.month) detail = a.month;
        if (a.note) detail = a.note;
        var actor = a.actor || '—';
        return '<div class="audit-row"><span class="au-time">' + ts + '</span>' +
          '<span class="au-actor">' + esc(actor) + '</span>' +
          '<span class="au-act au-' + esc(a.action) + '">' + esc(ACT_LABOR[a.action] || a.action) + '</span>' +
          '<span class="au-mod">' + esc(modName) + '</span>' +
          '<span class="au-title">' + esc(a.title || detail || '') + '</span></div>';
      }).join('') + '</div>';
    }
    function matchFilter(a) {
      if (fMod && a.mod !== fMod) return false;
      if (fAct && a.action !== fAct) return false;
      if (fQ) {
        var hay = [a.title, a.note, a.month, a.action].filter(Boolean).join(' ').toLowerCase();
        if (hay.indexOf(fQ.toLowerCase()) < 0) return false;
      }
      return true;
    }
    /* v94：导出全部 = 当前留着的 + 已归档的（归档的在 IndexedDB 里，要异步取） */
    function exportAllCSV() {
      loadAuditArchive().then(function (list) {
        var merged = rows().concat(list.filter(matchFilter));
        merged.sort(function (a, b) { return String(b.t).localeCompare(String(a.t)); });
        exportCSV(merged);
      }).catch(function () { exportCSV(rows()); });
    }
    function exportCSV(given) {
      var log = given || rows();
      if (!log.length) { toast('没有可导出的操作记录', 'warn'); return; }
      var head = ['时间', '操作人', '动作', '模块', '对象', '备注'];
      var lines = [head.join(',')].concat(log.map(function (a) {
        var cells = [new Date(a.t).toLocaleString('zh-CN'), a.actor || '', ACT_LABOR[a.action] || a.action,
          a.mod && MOD[a.mod] ? FB.moduleName(a.mod) : '系统', a.title || '', a.note || (a.count ? '共 ' + a.count + ' 条' : (a.month || ''))];
        return cells.map(function (c) {
          var t = String(c == null ? '' : c).replace(/"/g, '""');
          return /[",\n]/.test(t) ? '"' + t + '"' : t;
        }).join(',');
      }));
      var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '操作日志_' + ST.month + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      toast('已导出 ' + log.length + ' 条日志');
    }
    var body = '<div class="au-tools">' +
      '<select class="inp sm" id="auMod"><option value="">全部模块</option>' +
      FB.navList().map(function (m) { return '<option value="' + esc(m.k) + '">' + esc(m.name) + '</option>'; }).join('') +
      '</select>' +
      '<select class="inp sm" id="auAct"><option value="">全部动作</option>' +
      Object.keys(ACT_LABEL).map(function (a) { return '<option value="' + esc(a) + '">' + esc(ACT_LABEL[a]) + '</option>'; }).join('') +
      '</select>' +
      '<input class="inp sm" id="auQ" placeholder="搜对象 / 备注">' +
      '<button class="btn ghost sm" id="auCsv">导出 CSV</button>' +
      '<button class="btn ghost sm" id="auAll">导出全部（含已归档）</button>' +
      '<button class="btn ghost sm" id="auHist">能退哪几步</button>' +
      '<span class="au-count" id="auCount"></span>' +
      '<span class="au-count" id="auArch"></span></div>' +
      '<div id="auList"></div>';

    var canUndo = FB.canUndo();
    var mask = modal({
      eyebrow: '可追溯',
      title: '操作日志',
      sub: '记录最近 ' + (FB.auditKeepInfo ? FB.auditKeepInfo().keep : 2000) + ' 次数据变更，方便核对「谁在什么时候改了什么」',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="doUndo"' + (canUndo ? '' : ' disabled') + '>' + (canUndo ? '撤销：' + esc(FB.undoLabel()) : '暂无可撤销操作') + '</button>'
    });
    function refreshList() {
      mask.querySelector('#auList').innerHTML = bodyHTML();
      mask.querySelector('#auCount').textContent = '共 ' + rows().length + ' 条';
    }
    refreshList();
    /* 已归档多少条：读一次本地文件库，读到再补上（读不到就不显示，不报错） */
    var archEl = mask.querySelector('#auArch');
    loadAuditArchive().then(function (list) {
      if (!list.length) return;
      archEl.textContent = '另有 ' + list.length + ' 条已归档';
      archEl.title = '超出保留条数的操作记录已存进本地文件库（IndexedDB），没丢；点「导出全部」能一起导出来';
    });
    mask.querySelector('#auAll').addEventListener('click', exportAllCSV);
    mask.querySelector('#auHist').addEventListener('click', function () { openUndoHistory(); });
    mask.querySelector('#auMod').addEventListener('change', function (e) { fMod = e.target.value; refreshList(); });
    mask.querySelector('#auAct').addEventListener('change', function (e) { fAct = e.target.value; refreshList(); });
    mask.querySelector('#auQ').addEventListener('input', function (e) { fQ = e.target.value.trim(); refreshList(); });
    mask.querySelector('#auCsv').addEventListener('click', exportCSV);

    var ub = mask.querySelector('#doUndo');
    if (canUndo) ub.addEventListener('click', function () {
      var lbl = FB.undoLabel();
      FB.undo(); ST.sel = {};
      closeModal(mask); render(); toast('已撤销：' + lbl);
    });
  }

  /* ---------------- 数据勾稽校验（P1-5） ---------------- */
  /* ---------------- 月结向导 ---------------- */
  var WIZ_GO = { reports: 'openReports', reconcile: 'openReconcile', closing: 'openClosing' };
  /* ---------------- 账套管理（v7） ---------------- */
  function openBooks() {
    function renderB() {
      var list = FB.books();
      var box = $('#bkBody');
      if (!box) return;
      box.innerHTML =
        '<div class="bk-list">' + list.map(function (b) {
          return '<div class="bk-row' + (b.current ? ' on' : '') + '">' +
            '<div class="bk-main"><b>' + esc(b.name) + '</b>' +
            '<span class="bk-sub">' + (b.current ? '当前使用 · ' : '') + b.records + ' 条记录' +
            (b.at ? ' · 最近保存 ' + esc(String(b.at).replace('T', ' ').slice(0, 16)) : '') + '</span></div>' +
            '<div class="bk-act">' +
            (b.current ? '<span class="bk-cur">使用中</span>' : '<button class="btn ghost sm" data-bksw="' + esc(b.id) + '">切换</button>') +
            '<button class="btn ghost sm" data-bkren="' + esc(b.id) + '">重命名</button>' +
            '<button class="btn ghost sm" data-bkcopy="' + esc(b.id) + '">复制</button>' +
            (b.id === 'main' ? '' : '<button class="btn ghost sm danger" data-bkdel="' + esc(b.id) + '">删除</button>') +
            '</div></div>';
        }).join('') + '</div>' +
        '<div class="bk-new"><input class="inp" id="bkName" placeholder="新账套名称，例如：XX 公司 2026 账" maxlength="30">' +
        '<button class="btn primary sm" id="bkAdd">新建账套</button>' +
        '<button class="btn ghost sm" id="bkLoop" title="3 个月、2 个客户、1 个供应商的小账，每笔收款都认到具体的单上，用来验证「净利润 → 现金」桥表能配平">新建闭环示例账套</button></div>' +
        '<div class="rpt-note">每套账的数据完全独立（各自占用浏览器存储）。切换账套后，页面整体换成那一套；' +
        '「数据备份与恢复」导出的 JSON 只包含当前账套。想搬电脑，先切到对应账套再导出。</div>';
      $$('[data-bksw]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bksw');
          if (!window.confirm('切换到这套账？当前账套的数据已自动保存，随时可以切回来。')) return;
          FB.switchBook(id);
          closeModal();
          ST.mod = 'overview'; ST.month = FB.latestMonth(); ST.page = 1; ST.sel = {};
          renderNav(); render();
          toast('已切换到「' + (FB.books().filter(function (x) { return x.current; })[0] || {}).name + '」');
        });
      });
      $$('[data-bkren]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bkren');
          var cur = FB.books().filter(function (x) { return x.id === id; })[0];
          var nm = window.prompt('新的账套名称', cur ? cur.name : '');
          if (nm && nm.trim()) { FB.renameBook(id, nm.trim()); renderB(); renderNav(); }
        });
      });
      $$('[data-bkcopy]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bkcopy');
          var cur = FB.books().filter(function (x) { return x.id === id; })[0];
          var nm = window.prompt('复制成新账套，给它起个名字：', (cur ? cur.name : '账套') + ' 副本');
          if (!nm || !nm.trim()) return;
          var r = FB.copyBook(id, nm.trim());
          if (!r || r.error) { toast((r && r.error) || '复制失败', 'err'); return; }
          renderB();
          toast('已复制为「' + r.name + '」，' + r.records + ' 条记录（不会自动切过去）', 'ok');
        });
      });
      $$('[data-bkdel]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-bkdel');
          if (!window.confirm('删除这套账？里面的记录会一起清掉，删了找不回来。\n建议先切过去导一份 JSON 备份。')) return;
          FB.deleteBook(id);
          renderB(); renderNav(); render();
          toast('已删除账套', 'warn');
        });
      });
      var add = $('#bkAdd');
      if (add) add.addEventListener('click', function () {
        var nm = ($('#bkName').value || '').trim();
        if (!nm) { toast('给新账套起个名字', 'warn'); return; }
        if (!window.confirm('新建「' + nm + '」并立即切换过去？当前账套会先自动保存。')) return;
        FB.newBook(nm);
        closeModal();
        ST.mod = 'overview'; ST.month = FB.latestMonth(); ST.page = 1; ST.sel = {};
        renderNav(); render();
        toast('已新建并切换到「' + nm + '」');
      });
      // v46：一键生成「闭环示例账套」——桥表能配平的那种小账
      var lpb = $('#bkLoop');
      if (lpb) lpb.addEventListener('click', function () {
        if (!window.confirm('新建一本「闭环示例账套」并切过去？\n\n它只有 2026 年 6–8 月、3 个往来单位，' +
          '每笔收款/付款都认到具体的单上，还各有一笔预收和预付。\n用于验证「净利润 → 现金」的桥表能不能配平（差额应为 0）。')) return;
        var r = FB.newLoopBook();
        closeModal();
        ST.mod = 'overview'; ST.month = r.months ? r.months[r.months.length - 1] : FB.latestMonth(); ST.page = 1; ST.sel = {};
        renderNav(); render();
        toast('已切换到「' + r.name + '」：' + (r.bridge && r.bridge.balanced ? '桥表差额 0，正好配上' : '桥表还差 ' + moneyFmt(r.bridge ? r.bridge.residual : 0)), r.bridge && r.bridge.balanced ? 'ok' : 'warn');
      });
    }
    modal({
      eyebrow: 'BOOKS', title: '账套管理', size: 'wide',
      sub: '一个浏览器里放多套账：两家公司、正式账与试算账，各算各的，互不影响。',
      body: '<div id="bkBody"></div>', footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    renderB();
  }

  /* ---------------- 现金预测推算（v7） ---------------- */
  function openForecast() {
    var days = 30;
    function renderF() {
      var f = FB.cashForecast(ST.month, days);
      var box = $('#fcBody');
      if (!box) return;
      var evs = f.events;
      box.innerHTML =
        '<div class="fc-kpis">' +
        '<div><span>期初现金</span><b>' + moneyFmt(f.begin) + '</b></div>' +
        '<div><span>预计流入</span><b class="up">+' + moneyFmt(f.inflow) + '</b></div>' +
        '<div><span>预计流出</span><b class="down">' + moneyFmt(f.outflow) + '</b></div>' +
        '<div><span>' + f.days + ' 天后余额</span><b>' + moneyFmt(f.end) + '</b></div>' +
        '</div>' +
        (f.shortfall ? '<div class="fc-warn">⚠ 最低点 ' + moneyFmt(f.minCash) + '（' + f.minDate + '）会缺口 ' + moneyFmt(f.shortfall) + '，建议提前安排回款或授信。</div>'
          : '<div class="fc-ok">✔ 全程最低余额 ' + moneyFmt(f.minCash) + '（' + f.minDate + '），不会出现资金缺口。</div>') +
        '<div class="fc-sub">按周滚动</div>' +
        '<table class="data fc-table"><thead><tr><th scope="col">截至</th><th scope="col">流入</th><th scope="col">流出</th><th scope="col">周末余额</th></tr></thead><tbody>' +
        f.weeks.map(function (w) {
          return '<tr><td>' + esc(w.to) + '</td><td class="num up">' + (w.inflow ? '+' + moneyFmt(w.inflow) : '—') + '</td>' +
            '<td class="num down">' + (w.outflow ? moneyFmt(w.outflow) : '—') + '</td><td class="num"><b>' + moneyFmt(w.end) + '</b></td></tr>';
        }).join('') + '</tbody></table>' +
        '<div class="fc-sub">明细（' + evs.length + ' 笔）</div>' +
        (evs.length ? '<div class="fc-list">' + evs.map(function (e) {
          return '<div class="fc-item"><span class="fc-date">' + esc(e.date) + '</span>' +
            '<span class="fc-lbl">' + esc(e.label) + '</span>' +
            '<span class="fc-amt ' + (e.amount > 0 ? 'up' : 'down') + '">' + (e.amount > 0 ? '+' : '') + moneyFmt(e.amount) + '</span></div>';
        }).join('') + '</div>' : '<div class="empty small"><p>未来 ' + days + ' 天没有到期单据。</p></div>') +
        '<div class="rpt-note">应收取自「截至本月仍未结清的应收单」，按约定回款日排期（没填回款日的排在次日）；应付同理；' +
        '工资按上月实际数估在下月 10 日、税金估在下月 15 日。这是「按现有单据推演」，不是承诺，客户晚付一周结果就会变。</div>';
    }
    modal({
      eyebrow: 'FORECAST', title: '现金预测推算', size: 'wide',
      sub: '不用手填：把未结应收应付按到期日排进未来，看会不会出现资金缺口。',
      body: '<div class="fc-bar">' +
        '<span class="fc-lbl2">展望</span>' +
        [7, 15, 30, 60, 90].map(function (n) { return '<button class="seg-btn' + (n === days ? ' on' : '') + '" data-fc="' + n + '">' + n + ' 天</button>'; }).join('') +
        '</div><div id="fcBody"></div>',
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="fcApply">写入现金预测模块</button>'
    });
    $$('[data-fc]').forEach(function (b) {
      b.addEventListener('click', function () {
        days = +b.getAttribute('data-fc');
        $$('[data-fc]').forEach(function (x) { x.classList.toggle('on', x === b); });
        renderF();
      });
    });
    $('#fcApply').addEventListener('click', function () {
      var r = FB.applyForecast(ST.month, days);
      closeModal();
      var firstMk = r.forecast.events.length ? String(r.forecast.events[0].date).slice(0, 7) : '';
      ST.mod = 'forecast';
      if (firstMk && FB.MONTHS.indexOf(firstMk) >= 0) ST.month = firstMk;
      render();
      toast('已按到期日生成 ' + r.made + ' 条预测记录');
    });
    renderF();
  }

  /* ---------------- 全局搜索（v7） ---------------- */
  /* v73：搜索结果里把关键词标出来；空态给「最近搜过」，不用每次从头想词 */
  var RECENT_KEY = 'FIN_WB_RECENT_Q';
  function recentQ() {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 8); } catch (e) { return []; }
  }
  function pushRecentQ(q) {
    var t = String(q || '').trim();
    if (!t) return;
    var a = recentQ().filter(function (x) { return x !== t; });
    a.unshift(t);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(a.slice(0, 8))); } catch (e) { }
  }
  function hlText(txt, q) {
    var out = esc(txt == null ? '' : String(txt));
    var terms = String(q || '').replace(/[@>]/g, ' ').split(/\s+/).filter(function (x) { return x && x.length > 0; });
    terms.forEach(function (t) {
      var re = new RegExp('(' + esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
      out = out.replace(re, '<mark>$1</mark>');
    });
    return out;
  }
  function openSearch(q0) {
    var q = q0 || '';
    function renderRes() {
      var r = FB.searchAll(q, 80);
      var box = $('#gsRes');
      if (!box) return;
      if (!q.trim()) {
        var rq = recentQ();
        box.innerHTML = '<div class="gs-tip">输入关键词搜全库：事项、客户、部门、金额都能搜。' +
          '<div class="gs-eg"><code>@收入 华东</code> 只看收入模块<span class="gs-sep">·</span>' +
          '<code>&gt;10万</code> 金额大于十万<span class="gs-sep">·</span><code>未收</code> 多个词同时包含</div>' +
          (rq.length ? '<div class="gs-recent"><span class="gs-rlabel">最近搜过</span>' + rq.map(function (t) {
            return '<button class="gs-rchip" data-rq="' + esc(t) + '">' + esc(t) + '</button>';
          }).join('') + '</div>' : '') + '</div>';
        $$('[data-rq]', box).forEach(function (b) {
          b.addEventListener('click', function () {
            var v = b.getAttribute('data-rq');
            q = v;
            var qi0 = $('#gsQ'); if (qi0) qi0.value = v;
            renderRes();
          });
        });
        return;
      }
      var hiddenTip = r.hiddenMods
        ? '<div class="gs-hidden">已隐藏 ' + r.hiddenMods + ' 个停用模块的记录，用 <code>@全部 ' + esc(q.split(/\s+/)[0]) + '</code> 可以一起搜。</div>'
        : '';
      if (!r.total) { box.innerHTML = '<div class="empty small"><p>没有找到包含「' + esc(q) + '」的记录。</p>' + hiddenTip + '</div>'; return; }
      var groups = {}, order = [];
      r.rows.forEach(function (x) {
        if (!groups[x.k]) { groups[x.k] = []; order.push(x.k); }
        groups[x.k].push(x);
      });
      box.innerHTML = '<div class="gs-count">共 <b>' + r.total + '</b> 条' + (r.total > r.rows.length ? '，显示前 ' + r.rows.length + ' 条' : '') + '</div>' + hiddenTip +
        order.map(function (k) {
          return '<div class="gs-group"><div class="gs-gtitle">' + esc(FB.moduleName(k)) + ' <i>' + groups[k].length + '</i></div>' +
            groups[k].map(function (x) {
              return '<button class="gs-row" data-gs="' + esc(x.k) + '|' + esc(x.rec.id) + '">' +
                '<span class="gs-date">' + esc(String(x.rec.date || '').slice(0, 10)) + '</span>' +
                '<span class="gs-title">' + hlText(x.rec.title || '（无事项）', q) + '</span>' +
                '<span class="gs-party">' + hlText(x.rec.party || x.rec.supplier || '', q) + '</span>' +
                '<span class="gs-amt">' + moneyFmt(x.rec.amount) + '</span></button>';
            }).join('') + '</div>';
        }).join('');
      $$('[data-gs]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-gs').split('|');
          closeModal();
          ST.mod = p[0]; ST.page = 1; ST.q = '';
          var rec = (FB.db.records[p[0]] || []).filter(function (o) { return o.id === p[1]; })[0];
          var mk = rec ? String(rec.date || '').slice(0, 7) : '';
          if (rec && FB.MONTHS.indexOf(mk) >= 0) ST.month = mk;
          // C2（v23）：算出这条在第几页，落在那一页并高亮，关掉表单就能看到它
          ST.hl = p[1];
          ST.page = 1;
          (function () {
            var list = filteredRows();
            var idx = -1;
            for (var i = 0; i < list.length; i++) { if (list[i].id === p[1]) { idx = i; break; } }
            var per = ST.size > 0 ? ST.size : (list.length || 1);
            if (idx >= 0) ST.page = Math.floor(idx / per) + 1;
          })();
          render();
          setTimeout(function () {
            var tr = document.querySelector('tr[data-id="' + p[1] + '"]');
            if (tr && tr.scrollIntoView) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
            openRecord(p[1]);
          }, 120);
        });
      });
    }
    modal({
      eyebrow: 'SEARCH', title: '全局搜索', size: 'wide',
      sub: '一个框搜全部 15 个模块，不用先切模块再搜。',
      body: '<div class="gs-head"><input class="inp" id="gsQ" placeholder="搜事项 / 客户 / 部门 / 金额…（@模块、&gt;10万）" value="' + esc(q) + '"></div><div id="gsRes"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var qi = $('#gsQ');
    var timer = null;
    var rtimer = null;
    qi.addEventListener('input', function (e) {
      q = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(renderRes, 160);
      clearTimeout(rtimer);
      rtimer = setTimeout(function () { if (q.trim().length >= 2) pushRecentQ(q); }, 900);
    });
    qi.addEventListener('keydown', function (e) { if (e.key === 'Enter') pushRecentQ(q); });
    qi.focus();
    renderRes();
  }

  /* ---------------- v20：命令面板（Ctrl+K） ---------------- */
  function openPalette() {
    var items = [];
    FB.navGroups(ST.month).forEach(function (g) {
      g.items.forEach(function (it) {
        items.push({ type: 'mod', k: it.k, label: it.name, badge: it.badge, group: g.name, count: it.count });
      });
    });
    FB.toolGroups(ST.month).forEach(function (g) {
      g.items.forEach(function (it) {
        items.push({ type: 'act', k: it.k, label: it.label, badge: it.badge, group: g.name, count: it.count });
      });
    });
    items.unshift({ type: 'mod', k: 'overview', label: '财务总览', badge: '总', group: '总览', count: 0 });
    var st = { tab: 'nav', q: '', sel: 0 };
    function norm(s) { return String(s || '').toLowerCase(); }
    function matchNav(q) {
      var t = norm(q).trim();
      if (!t) return items;
      return items.filter(function (it) {
        return norm(it.label).indexOf(t) >= 0 || norm(it.group).indexOf(t) >= 0 || norm(it.badge) === t;
      });
    }
    // 注意：这里是面板自己的局部渲染，名字不能叫 render——会遮蔽全局 render()，
    // 导致 run() 里跳页面时调用到它，页面不刷新（v20 踩过）。
    function renderList() {
      var box = $('#palList');
      if (!box) return;
      if (st.tab === 'nav') {
        var list = matchNav(st.q);
        if (!list.length) { box.innerHTML = '<div class="pal-empty">没有匹配的功能。</div>'; return; }
        if (st.sel >= list.length) st.sel = 0;
        box.innerHTML = list.map(function (it, i) {
          return '<button class="pal-row' + (i === st.sel ? ' on' : '') + '" data-pal="' + it.type + '|' + it.k + '">' +
            '<span class="pal-badge">' + esc(it.badge) + '</span>' +
            '<span class="pal-label">' + esc(it.label) + '</span>' +
            '<span class="pal-group">' + esc(it.group) + '</span>' +
            (it.count ? '<span class="nav-count' + (it.k === 'reconcile' ? ' hot' : '') + '">' + (it.count > 99 ? '99+' : it.count) + '</span>' : '') +
            '</button>';
        }).join('');
      } else {
        if (!st.q.trim()) { box.innerHTML = '<div class="pal-empty">输入关键词搜全库记录（事项 / 客户 / 金额）。</div>'; return; }
        var r = FB.searchAll(st.q, 20);
        if (!r.total) { box.innerHTML = '<div class="pal-empty">没有找到记录。</div>'; return; }
        box.innerHTML = '<div class="pal-count">共 ' + r.total + ' 条' + (r.total > r.rows.length ? '，显示前 ' + r.rows.length + ' 条' : '') + '</div>' +
          r.rows.map(function (x) {
            return '<button class="pal-row" data-pal="rec|' + esc(x.k) + '|' + esc(x.rec.id) + '">' +
              '<span class="pal-date">' + esc(String(x.rec.date || '').slice(5, 10)) + '</span>' +
              '<span class="pal-label">' + esc(x.rec.title || '（无事项）') + '</span>' +
              '<span class="pal-group">' + esc(FB.moduleName(x.k)) + '</span>' +
              '<span class="pal-amt">' + moneyFmt(x.rec.amount) + '</span></button>';
          }).join('');
      }
      var cur = $$('.pal-row', box)[st.sel];
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    }
    function run(type, k, id) {
      closeModal();
      if (type === 'mod') { go(k); return; }
      if (type === 'act') {
        var btn = document.querySelector('#nav [data-act="' + k + '"]') || document.querySelector('[data-act="' + k + '"]');
        if (btn) btn.click(); else toast('这个功能当前不可用', 'warn');
        return;
      }
      if (type === 'rec') {
        var rec = (FB.db.records[k] || []).filter(function (o) { return o.id === id; })[0];
        ST.mod = k; ST.page = 1; ST.q = ''; ST.sel = {};
        var mk = rec ? String(rec.date || '').slice(0, 7) : '';
        if (rec && FB.MONTHS.indexOf(mk) >= 0) ST.month = mk;
        render();
        setTimeout(function () { openRecord(id); }, 120);
      }
    }
    function syncTabs() {
      $$('.pal-tab').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-paltab') === st.tab); });
    }
    modal({
      eyebrow: 'COMMAND', title: '命令面板', size: 'wide',
      sub: '输入功能名或记录关键词，↑↓ 选择，Enter 打开，Tab 切换「导航 / 记录」。',
      body: '<div class="pal-head"><input class="inp" id="palQ" placeholder="例如：勾稽 / 月末 / 备份 / 华东">' +
        '<div class="pal-tabs"><button class="pal-tab on" data-paltab="nav">导航</button>' +
        '<button class="pal-tab" data-paltab="rec">记录</button></div></div><div id="palList" class="pal-list"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var qi = $('#palQ');
    if (!qi) return;
    qi.addEventListener('input', function (e) { st.q = e.target.value; st.sel = 0; renderList(); });
    qi.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); st.sel++; renderList(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); st.sel = Math.max(0, st.sel - 1); renderList(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var row = $$('.pal-row', $('#palList'))[st.sel];
        if (row) { var p = row.getAttribute('data-pal').split('|'); run(p[0], p[1], p[2]); }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        st.tab = st.tab === 'nav' ? 'rec' : 'nav'; st.sel = 0; syncTabs(); renderList();
      }
    });
    $$('.pal-tab').forEach(function (b) {
      b.addEventListener('click', function () { st.tab = b.getAttribute('data-paltab'); st.sel = 0; syncTabs(); renderList(); qi.focus(); });
    });
    $('#palList').addEventListener('click', function (e) {
      var row = e.target.closest('[data-pal]');
      if (!row) return;
      var p = row.getAttribute('data-pal').split('|');
      run(p[0], p[1], p[2]);
    });
    qi.focus();
    renderList();
  }


  /* ================= v22：复制上月 ================= */
  function openCopyMonth() {
    var k = ST.mod, M = MOD[k];
    if (!M || M.kind === 'overview') { toast('先选一个业务模块再复制', 'warn'); return; }
    var to = ST.month, from = FB.prevMonth(to);
    var c = FB.copyCount(k, from, to);
    var closed = FB.isClosed(to);
    var rows = (FB.records(k) || []).filter(function (r) {
      return String(r.date || '').slice(0, 7) === from && r.status !== '已作废' &&
        r.source !== 'depreciation' && r.source !== 'disposal';
    }).slice(0, 8);
    var prev = rows.map(function (r) {
      return '<div class="cp-row"><span class="cp-date">' + esc(String(r.date || '').slice(5)) + '</span>' +
        '<span class="cp-title">' + esc(r.title || '—') + '</span>' +
        '<span class="cp-party">' + esc(r.party || '') + '</span>' +
        '<span class="cp-amt">' + moneyFmt(r.amount) + '</span></div>';
    }).join('');
    var body =
      '<p class="modal-text">把 <b>' + U.mLabel(from) + '</b> 的 <b>' + esc(FB.moduleName(k)) + '</b> 业务清单搬到 <b>' + U.mLabel(to) + '</b>，' +
      '事项、对象、类别、金额都带过来，<b>收付状态清零</b>（上月的「已收」不是本月的「已收」）。' +
      '搬完再逐条改金额和日期。</p>' +
      (closed ? '<p class="me-warn">' + U.mLabel(to) + ' 已关账，先开账才能复制。</p>' : '') +
      '<div class="cp-sum"><b>' + c.total + '</b> 条可复制' +
        (c.already ? ' · 本月已有 <b>' + c.already + '</b> 条是复制来的（同一条不会重复搬）' : '') + '</div>' +
      (prev ? '<div class="cp-list">' + prev + '</div>' +
        (c.total > 8 ? '<p class="me-hint">只列出前 8 条，实际会搬 ' + c.total + ' 条。</p>' : '') : '') +
      (c.total ? '' : '<p class="me-hint">' + U.mLabel(from) + ' 在这个模块下没有可复制的记录。可以换个月份，或先从 Excel 导入。</p>');
    var mask = modal({
      eyebrow: '批量录入', title: '复制 ' + U.mLabel(from) + ' → ' + U.mLabel(to),
      sub: esc(FB.moduleName(k)) + ' · 只搬业务事实，不搬收付状态',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        (c.total && !closed ? '<button class="btn primary" id="cpOk">复制 ' + c.total + ' 条</button>' : '')
    });
    var ok = mask.querySelector('#cpOk');
    if (ok) ok.addEventListener('click', function () {
      var r = FB.copyMonth(k, from, to);
      if (r.error) { toast(r.error, 'err'); return; }
      closeModal(mask);
      toast('已复制 ' + r.created + ' 条' + (r.skipped ? '，' + r.skipped + ' 条之前复制过已跳过' : '') + ' 到 ' + U.mLabel(to));
      render();
    });
  }

  /* ================= v22：操作历史（撤销栈摊开） ================= */
  function openUndoHistory() {
    var list = FB.undoHistory();
    var rows = list.map(function (x, i) {
      return '<div class="uh-row' + (i === 0 ? ' on' : '') + '">' +
        '<span class="uh-step">' + (i === 0 ? '最近' : '退' + i + '步') + '</span>' +
        '<span class="uh-label">' + esc(x.label) + '</span>' +
        '<span class="uh-actor">' + esc(x.actor || '') + '</span>' +
        '<span class="uh-time">' + esc(x.at || '') + '</span>' +
      '</div>';
    }).join('');
    var body = list.length
      ? '<p class="modal-text">撤销只能<b>一步一步往回退</b>，退到你想停的那一步为止（每点一次「撤销一步」就回退上面一条）。' +
        '这里最多留' + list.length + '步，刷新页面后还在。</p><div class="uh-list">' + rows + '</div>'
      : '<p class="modal-text">还没有可撤销的操作。新增、编辑、删除、批量导入、折旧计提都会记录在这里。</p>';
    var mask = modal({
      eyebrow: '操作历史', title: '最近可撤销的操作',
      sub: 'Ctrl / ⌘ + Z 也可以，只是看不到退的是哪几步',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (list.length ? '<button class="btn primary" id="uhUndo">撤销一步（' + esc(list[0].label) + '）</button>' : '')
    });
    var btn = mask.querySelector('#uhUndo');
    if (btn) btn.addEventListener('click', function () {
      var r = FB.undo();
      if (!r) { toast('没有可撤销的操作', 'warn'); return; }
      closeModal(mask);
      toast('已撤销：' + (r.label || r.type));
      render();
    });
  }

  /* ================= v42：快捷记账 / 录入护栏 ================= */
  /* D1：手机上侧栏 34 项，记一笔要切模块再点新增。这里给一个四选一。
     不进 new 模块、不复制表单逻辑 —— 选完直接 go(k) + openRecord(null)。 */
  function openQuickAdd() {
    var picks = [
      { k: 'income', t: '收', name: '收入', sub: '卖出去、按对账单确认收入' },
      { k: 'expense', t: '费', name: '费用', sub: '报销、日常开销' },
      { k: 'collect', t: '催', name: '收款', sub: '客户回款、冲应收' },
      { k: 'payable', t: '付', name: '应付', sub: '进货、外包、该付的钱' }
    ];
    var mask = modal({
      eyebrow: '快捷记账', title: '记一笔',
      sub: '选一类直接进表单，日期默认本月 1 号（可改）。',
      size: 'narrow',
      body: '<div class="qa-grid">' + picks.map(function (p) {
        return '<button class="qa-cell" type="button" data-qa="' + p.k + '">' +
          '<span class="qa-t">' + p.t + '</span>' +
          '<span class="qa-n">' + p.name + '</span>' +
          '<span class="qa-s">' + esc(p.sub) + '</span></button>';
      }).join('') + '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>'
    });
    Array.prototype.forEach.call(mask.querySelectorAll('[data-qa]'), function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-qa');
        closeModal();
        if (ST.mod !== k) go(k);
        setTimeout(function () { openRecord(null); }, 60);
      });
    });
  }

  /* A2：金额框实时算式预览。
     算式本身早就在 numInput/calcExpr 里支持了，但没人知道 —— 输入「1200*1.13」时
     旁边直接显示「= ¥1,356」。纯数字不显示，免得满屏都是等号。 */
  /* v70：多税率明细的增删与合计 */
  function bindLines(mask) {
    var box = mask.querySelector('#lnBox');
    if (!box) return;
    var rows = box.querySelector('#lnRows');
    var sum = box.querySelector('#lnSum');
    function recalc() {
      var amt = 0, tax = 0, n = 0;
      $$('.ln-row', box).forEach(function (row) {
        var a = numInput((row.querySelector('[data-ln="amount"]') || {}).value);
        if (!isFinite(a) || Math.abs(a) < 0.005) return;
        var rt = String(((row.querySelector('[data-ln="rate"]') || {}).value || '')).trim();
        var pr = FB.parseRate ? FB.parseRate(rt) : { rate: 0 };
        amt += a; tax += a * (pr.rate || 0); n++;
      });
      if (sum) {
        sum.innerHTML = n
          ? '合计 不含税 <b>' + moneyFmt(amt) + '</b> · 税额 <b>' + moneyFmt(tax) + '</b> · 价税合计 <b>' + moneyFmt(amt + tax) + '</b>（保存后按这个数记账）'
          : '不填明细就按上面的「金额 + 税率」算。';
      }
    }
    box.addEventListener('input', recalc);
    box.addEventListener('click', function (e) {
      var del = e.target.closest('.ln-del');
      if (del) {
        var row = del.closest('.ln-row');
        var all = $$('.ln-row', box);
        if (all.length > 1) row.parentNode.removeChild(row);
        else $$('input', row).forEach(function (i) { i.value = ''; });
        recalc();
        return;
      }
      if (e.target.closest('#lnAdd')) {
        var wrap = document.createElement('div');
        wrap.innerHTML = lineRowHTML({});
        rows.appendChild(wrap.firstChild);
        bindLineRate(box);
        recalc();
      }
    });
    // 选物料 → 自动带税率（只在该行税率还空着时填，不覆盖手填值）
    box.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute || t.getAttribute('data-ln') !== 'name') return;
      var row = t.closest('.ln-row');
      if (!row) return;
      var rateEl = row.querySelector('[data-ln="rate"]');
      if (!rateEl || String(rateEl.value || '').trim()) return;
      var r = '';
      try { r = FB.materialRate ? FB.materialRate(String(t.value || '').trim()) : ''; } catch (er) { r = ''; }
      if (r) { rateEl.value = r; recalc(); }
    });
    recalc();
  }

  function bindCalc(mask, fs) {
    fs.forEach(function (f) {
      if (f.type !== 'money' && f.type !== 'number') return;
      var inp = mask.querySelector('[data-k="' + f.k + '"]');
      var out = mask.querySelector('#calc_' + f.k);
      if (!inp || !out) return;
      var upd = function () {
        var t = String(inp.value || '').trim();
        if (!t || /^[\d.,\s]+$/.test(t)) { out.textContent = ''; out.className = 'calc-out'; return; }
        var v = numInput(t);
        if (!isFinite(v)) { out.textContent = ''; return; }
        out.textContent = '= ' + (f.type === 'money' ? '¥' + Number(v).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : Number(v).toLocaleString('zh-CN'));
        out.className = 'calc-out on';
      };
      inp.addEventListener('input', upd);
      inp.addEventListener('change', upd);
      upd();
    });
  }

  /* A1 + A3：录入时的两条护栏。
     A1：选完「预算科目」立刻告诉他这个科目本月还剩多少（超支变红）。
     A3：金额和实际到账/付款差得太远时问一句，避免整笔挂成未结。 */
  /* v49：录资金流水时，摘要命中「认领习惯」就提示补客户名 —— 从源头让流水自带名字，
     这样以后根本不用靠习惯去猜。只提示，点了才改。 */
  function bindTitleHabit(mask, rec) {
    var box = mask.querySelector('#titleHabit');
    var inp = mask.querySelector('[data-k="title"]');
    if (!box || !inp) return;
    var lastHit = null;
    function paint() {
      var t = String(inp.value || '').trim();
      if (t.length < 2) { box.className = 'flow-hint'; box.innerHTML = ''; lastHit = null; return; }
      var sg = null;
      try { sg = FB.flowTitleSuggest(t); } catch (e) { sg = null; }
      if (!sg || !sg.hit) { box.className = 'flow-hint'; box.innerHTML = ''; lastHit = null; return; }
      lastHit = sg;
      if (sg.hasName) {
        box.className = 'flow-hint ok';
        box.innerHTML = '摘要里已经有「' + esc(sg.party) + '」了 —— 以后这笔流水能直接按名字认到单上。';
        return;
      }
      box.className = 'flow-hint warn';
      box.innerHTML = '这笔看起来是「' + esc(sg.party) + '」的' + (sg.kind === 'out' ? '付款' : '回款') +
        '（你以前这样认过 ' + (sg.count || 1) + ' 次）。<b>把名字写进「业务事项」</b>，以后就不靠习惯猜了。' +
        '<button type="button" class="btn ghost sm" id="titleFill">补上「' + esc(sg.party) + '」</button>';
      var b = box.querySelector('#titleFill');
      if (b) b.addEventListener('click', function () {
        inp.value = FB.flowTitleWithParty(inp.value, sg.party);
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        if (typeof toast === 'function') toast('摘要已补上客户名', 'ok');
        paint();
      });
    }
    inp.addEventListener('input', paint);
    inp.addEventListener('change', paint);
    if (rec && inp.value) paint();
  }

  function bindGuard(mask, k, fs) {
    var hintB = mask.querySelector('#budgetHint');
    var hintD = mask.querySelector('#diffHint');
    if (!hintB && !hintD) return;
    var amtEl = mask.querySelector('[data-k="amount"]');
    var actKey = (k === 'income') ? 'actualIn' : (k === 'expense' ? 'actualOut' : '');
    var actEl = actKey ? mask.querySelector('[data-k="' + actKey + '"]') : null;
    var biKey = (k === 'expense') ? 'budgetItem' : (k === 'budget' ? 'dim' : '');
    var biEl = biKey ? mask.querySelector('[data-k="' + biKey + '"]') : null;

    function pctOf(a, b) { return b ? Math.abs(a - b) / b : 0; }

    function updBudget() {
      if (!hintB || !biEl) return;
      var word = String(biEl.value || '').trim();
      if (!word) { hintB.className = 'settle-hint'; hintB.innerHTML = '选一个科目，这里会显示本月这个科目的预算还剩多少。'; return; }
      var r = FB.budgetLookup(word, ST.month);
      if (!r || !r.hit) {
        hintB.className = 'settle-hint';
        hintB.innerHTML = '「' + esc(word) + '」在预算里没有对得上的科目。要么在「预算管理」里加一条，要么这条不看预算。';
        return;
      }
      var cur = numInput(amtEl ? amtEl.value : '');
      if (!isFinite(cur)) cur = 0;
      var after = r.budget - r.actual - (k === 'budget' ? 0 : cur);
      var cls = after < 0 ? 'bad' : (r.rate >= 0.9 ? 'warn' : 'ok');
      hintB.className = 'settle-hint sg-' + cls;
      hintB.innerHTML = '预算「' + esc(r.title || r.dim) + '」本月：预算 <b>' + moneyFmt(r.budget) + '</b> · 已用 <b>' +
        moneyFmt(r.actual) + '</b>（' + Math.round(r.rate * 100) + '%）' +
        (k === 'expense' && cur > 0
          ? ' · 本条 ' + moneyFmt(cur) + ' 后<b class="' + (after < 0 ? 'neg' : '') + '">剩 ' + moneyFmt(after) + '</b>' +
            (after < 0 ? '（超 ' + moneyFmt(-after) + '）' : '')
          : '') + '。';
    }

    function updDiff() {
      if (!hintD || !amtEl || !actEl) return;
      var a = numInput(amtEl.value), r = numInput(actEl.value);
      if (!isFinite(a) || a === 0) { hintD.className = 'settle-hint'; hintD.innerHTML = ''; return; }
      var hasAct = String(actEl.value || '').trim() !== '' && isFinite(r) && r > 0;
      if (!hasAct) { hintD.className = 'settle-hint'; hintD.innerHTML = ''; return; }
      var d = a - r, p = pctOf(r, a);
      if (p < 0.2) { hintD.className = 'settle-hint'; hintD.innerHTML = ''; return; }
      hintD.className = 'settle-hint sg-warn';
      hintD.innerHTML = '金额 ' + moneyFmt(a) + '，实际' + (k === 'income' ? '到账' : '付款') + ' ' + moneyFmt(r) +
        '，差 <b>' + moneyFmt(d) + '</b>（' + Math.round(p * 100) + '%）。' +
        (k === 'income'
          ? '差的部分会留在「未结余额」里，之后用收款单回。确认只收到部分款项？'
          : '差的部分会留在「未付余额」里，之后用付款冲销。确认只付了部分？');
    }

    if (biEl) { biEl.addEventListener('change', updBudget); biEl.addEventListener('input', updBudget); }
    if (amtEl) { amtEl.addEventListener('input', updDiff); amtEl.addEventListener('change', updDiff); }
    if (actEl) { actEl.addEventListener('input', updDiff); actEl.addEventListener('change', updDiff); }
    updBudget(); updDiff();
  }

  /* ================= v22：今日待办 ================= */
  function openTodo() {
    var m = ST.month;
    var list = FB.todoSummary(m);
    var total = list.reduce(function (a, x) { return a + x.count; }, 0);
    var body = total
      ? '<p class="modal-text">' + U.mLabel(m) + ' 一共有 <b>' + total + '</b> 件要处理的事，点任意一条直接跳到对应模块。</p>' +
        '<div class="td-list">' + list.map(function (x) {
          return '<button type="button" class="td-row" data-td-mod="' + esc(x.mod) + '" data-td-k="' + esc(x.k) + '">' +
            '<span class="td-count">' + x.count + '</span>' +
            '<span class="td-main"><b>' + esc(x.name) + '</b>' +
            (x.amount ? '<span class="td-amt">' + moneyFmt(x.amount) + '</span>' : '') +
            '<span class="td-hint">' + esc(x.hint) + '</span></span>' +
            '<span class="td-go">去处理 ›</span></button>';
        }).join('') + '</div>'
      : '<p class="modal-text">这个月没有待办：应收没逾期、应付没到期、折旧提完了、损益也补齐了。</p>' +
        '<p class="me-hint">换个还没收尾的月份看看 —— 用顶部「统计月份」切。</p>';
    var mask = modal({
      eyebrow: '待办', title: '今日待办 · ' + U.mLabel(m),
      sub: '逾期未收 / 到期应付 / 承诺回款 / 待补损益 / 待提折旧 / 待认证 / 勾稽 / 收付没挂单',
      body: body, footer: '<button class="btn primary" data-close>知道了</button>'
    });
    $$('[data-td-mod]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var mod = b.getAttribute('data-td-mod');
        var tk = b.getAttribute('data-td-k');
        closeModal(mask);
        if (tk === 'coverage') { openCoverage(); return; }
        if (tk === 'claims') { openClaims(''); return; }
        if (tk === 'promise') { openPromise(); return; }
        if (tk === 'chase') { openChase(); return; }
        // v71：待认证进项现在是发票台账里的事，直接开认证清单，别跳去发票列表让人自己找
        if (tk === 'certify') { openCertify(); return; }
        if (mod === 'reconcile') { document.querySelector('#nav [data-act="reconcile"]').click(); return; }
        var gk = FB.navGroupOf(mod);
        if (gk && !FB.isNavOpen(gk)) FB.setNavOpen(gk, true);
        go(mod);
      });
    });
  }

  /* C3（v23）：导出一家往来单位的对账单（截至当前统计月份） */
  // v24：对账单升级成五段式（期初 / 本期新增 / 本期已收 / 期末 / 账龄），并可选月份区间
  function stmtRange(range) {
    var to = ST.month;
    if (range === 'all') return { from: '', to: to, label: '全部月份' };
    if (range === 'year') return { from: to.slice(0, 4) + '-01', to: to, label: to.slice(0, 4) + ' 年累计' };
    if (range === 'q3') {
      var y = +to.slice(0, 4), m = +to.slice(5, 7) - 2;
      while (m < 1) { m += 12; y -= 1; }
      return { from: y + '-' + ('0' + m).slice(-2), to: to, label: '近三个月' };
    }
    return { from: to, to: to, label: U.mLabel(to) };
  }

  function openStatement(kind, party) {
    var isPay = kind === 'payable';
    if (!party) { toast('这条记录没有往来单位，没法出对账单', 'warn'); return; }
    var mask = modal({
      title: (isPay ? '应付' : '应收') + '对账单 · ' + party,
      sub: '选一个期间，先看五段式汇总，确认无误再导出 Excel 发给对方',
      body: '<div class="stmt-tabs">' +
        [['month', '本月'], ['q3', '近三个月'], ['year', '本年'], ['all', '全部']].map(function (t, i) {
          return '<button class="chip stmt-r' + (i === 0 ? ' on' : '') + '" data-r="' + t[0] + '">' + t[1] + '</button>';
        }).join('') + '</div><div id="stmtBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="stmtOk">导出对账单</button>'
    });
    var cur = 'month';
    function paint() {
      var rg = stmtRange(cur);
      var st = FB.stmtSections(kind, party, rg.from, rg.to);
      var ag = st.aging;
      var k = function (t, v, cls) { return '<div class="rc-cell"><span>' + t + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + moneyFmt(v) + '</b></div>'; };
      $('#stmtBody', mask).innerHTML =
        '<div class="rc-sum">' + k('期初余额', st.opening) + k('本期新增', st.added) + k('本期已' + (isPay ? '付' : '收'), st.cash) + k('期末余额', st.closing, st.closing > 0 ? 'down' : '') + '</div>' +
        '<p class="me-hint">' + rg.label + ' · 期初 + 本期新增 − 本期已' + (isPay ? '付' : '收') + ' = 期末；与「' + (isPay ? '应付' : '应收') + '账款」页面的未' + (isPay ? '付' : '收') + '余额同源。</p>' +
        '<div class="rc-scroll"><table class="rpt"><thead><tr><th>账龄段（期末未结清）</th><th class="num">金额</th></tr></thead><tbody>' +
        [['未到期', ag.notDue], ['逾期 1–30 天', ag.d30], ['逾期 31–60 天', ag.d60], ['逾期 61–90 天', ag.d90], ['逾期 90 天以上', ag.over90]].map(function (r) {
          return '<tr><td>' + r[0] + '</td><td class="num">' + moneyFmt(r[1]) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      $('#stmtOk', mask).onclick = function () { exportStatement(kind, party, cur); };
    }
    $$('.stmt-r', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        cur = b.getAttribute('data-r');
        $$('.stmt-r', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        paint();
      });
    });
    paint();
  }

  function exportStatement(kind, party, range) {
    var isPay = kind === 'payable';
    if (!party) { toast('这条记录没有往来单位，没法出对账单', 'warn'); return; }
    var rg = stmtRange(range || 'month');
    var st = FB.stmtSections(kind, party, rg.from, rg.to);
    var isRec = isPay ? '付' : '收';
    var sum = [
      [(isPay ? '应付' : '应收') + '对账单 · ' + party, '', ''],
      ['期间', rg.label + (rg.from && rg.from !== rg.to ? '（' + rg.from + ' ~ ' + rg.to + '）' : ''), ''],
      [],
      ['项目', '金额', '说明'],
      ['期初余额', st.opening, rg.from ? '截至 ' + rg.from + ' 之前还' + (isPay ? '欠' : '未收') + '的' : '无期初'],
      ['本期新增', st.added, '本期新开的单据合计'],
      ['本期已' + isRec, st.cash, '本期实际' + (isPay ? '付出' : '收到') + '并冲销的'],
      ['期末余额', st.closing, '期初 + 本期新增 − 本期已' + isRec],
      [],
      ['账龄段（期末未结清）', '金额', '说明'],
      ['未到期', st.aging.notDue, '还没到约定日期'],
      ['逾期 1–30 天', st.aging.d30, ''],
      ['逾期 31–60 天', st.aging.d60, ''],
      ['逾期 61–90 天', st.aging.d90, ''],
      ['逾期 90 天以上', st.aging.over90, '重点跟进']
    ];
    var head = isPay
      ? ['业务日期', '业务事项', '单据金额', '已付金额', '未付金额', '到期日']
      : ['业务日期', '业务事项', '单据金额', '已收金额', '未收金额', '约定回款日'];
    var det = [head];
    var ta = 0, tc = 0, to = 0;
    st.rows.forEach(function (r) {
      var op = (r.openAsOf == null) ? r.open : r.openAsOf;   // 用「截至期末」的未结清额，历史期间才对
      ta += r.amount; tc += r.cash; to += op;
      det.push([r.date, r.title, r.amount, r.cash, op, r.due || '']);
    });
    det.push(['合计（' + st.rows.length + ' 笔）', '', Math.round(ta * 100) / 100, Math.round(tc * 100) / 100, Math.round(to * 100) / 100, '']);
    var notes = [
      (isPay ? '应付' : '应收') + '对账单 · ' + party + ' · ' + rg.label,
      '',
      '1. 统计范围：' + (rg.from ? rg.from + ' 至 ' + rg.to : '建账至今至 ' + rg.to) + '，含期初挂账。',
      '2. 「期初余额」= 期间开始前还' + (isPay ? '欠' : '未收') + '的；「本期新增」= 期间内新开单据；「本期已' + isRec + '」= 期间内实际' + (isPay ? '付出' : '收到') + '并冲销的。',
      '3. 期初 + 本期新增 − 本期已' + isRec + ' = 期末，与系统「' + (isPay ? '应付' : '应收') + '账款」页面口径一致。',
      '4. 账龄按每张单据的' + (isPay ? '到期日' : '约定回款日') + '算（没填就用业务日期），基准日为 ' + rg.to + '。',
      '5. 如果对方算出来的数不一样，让对方把差异写在备注列回传，再用「导入对账表」贴回来。'
    ];
    saveSheets((isPay ? '应付' : '应收') + '对账单_' + party + '_' + rg.to + '.xlsx', [
      { name: '对账单', aoa: sum, cols: [{ wch: 26 }, { wch: 16 }, { wch: 34 }] },
      { name: '明细', aoa: det, cols: [{ wch: 12 }, { wch: 30 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 13 }] },
      { name: '说明', aoa: notes.map(function (t) { return [t]; }), cols: [{ wch: 96 }] }
    ]);
    toast('对账单已导出：' + party + '（' + st.rows.length + ' 笔，期末 ' + moneyFmt(st.closing) + '）', 'ok');
  }

  /* Q1（v23）：本月该录的往来单位（漏录检查） */
  function openCoverage() {
    var m = ST.month;
    var list = FB.monthCoverage(m);
    var ar = list.filter(function (x) { return x.kind === 'receivable'; });
    var ap = list.filter(function (x) { return x.kind === 'payable'; });
    function table(arr, isPay) {
      if (!arr.length) return '<p class="me-hint">' + (isPay ? '供应商' : '客户') + '这个月都录了，没有漏的。</p>';
      return '<div class="cov-scroll"><table class="data mini"><thead><tr><th>' + (isPay ? '供应商' : '客户') +
        '</th><th class="num">未结余额</th><th>最近单据</th><th>为什么算漏</th></tr></thead><tbody>' +
        arr.map(function (x) {
          return '<tr><td>' + esc(x.party) + '</td><td class="num">' + moneyFmt(x.balance) + '</td><td>' +
            esc(x.lastDate || '—') + '</td><td>' + esc(x.why) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var body = (list.length
      ? '<p class="modal-text">' + U.mLabel(m) + ' 有 <b>' + list.length + '</b> 个往来单位还有账、但这个月一条单都没有。漏录不会报错，只会让报表少一块。</p>'
      : '<p class="modal-text">' + U.mLabel(m) + ' 该录的往来单位都录了，没发现漏的。</p>') +
      '<div class="cov-sec"><div class="cov-h">应收 · 客户 ' + ar.length + ' 家</div>' + table(ar, false) + '</div>' +
      '<div class="cov-sec"><div class="cov-h">应付 · 供应商 ' + ap.length + ' 家</div>' + table(ap, true) + '</div>' +
      '<p class="me-hint">口径：还有未结清余额（含期初挂账），或上月有单据，但本月没有任何单据。只是提醒，不改任何数据。</p>';
    var mask = modal({
      eyebrow: '查漏', title: '本月该录的往来单位', sub: U.mLabel(m) + ' · 漏录检查',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" id="covExport">导出清单</button><button class="btn primary" data-close>知道了</button>'
    });
    var ex = mask.querySelector('#covExport');
    if (ex) ex.addEventListener('click', function () {
      if (!list.length) { toast('没有要导出的漏录项', 'warn'); return; }
      var aoa = [['类型', '往来单位', '未结余额', '最近单据', '为什么算漏']];
      list.forEach(function (x) {
        aoa.push([x.kind === 'payable' ? '应付' : '应收', x.party, x.balance, x.lastDate || '', x.why]);
      });
      saveSheets('本月未录往来单位_' + m + '.xlsx', [
        { name: '漏录清单', aoa: aoa, cols: [{ wch: 10 }, { wch: 22 }, { wch: 14 }, { wch: 13 }, { wch: 22 }] }
      ]);
      toast('清单已导出', 'ok');
    });
  }

  /* Q2（v23）：月度对账导入结果——逐客户差异 + 导出 */
  function openReconResult(kind, r) {
    var isPay = kind === 'payable';
    var det = r.detail || [];
    var body =
      '<div class="rc-sum">' +
      '<div class="rc-cell"><span>本期' + (isPay ? '应付' : '应收') + '</span><b>' + moneyFmt(r.arTotal) + '</b></div>' +
      '<div class="rc-cell"><span>本期' + (isPay ? '实付' : '实收') + '</span><b>' + moneyFmt(r.cashTotal) + '</b></div>' +
      '<div class="rc-cell"><span>未' + (isPay ? '付' : '收') + '差额</span><b>' + moneyFmt(r.gap) + '</b></div>' +
      '<div class="rc-cell"><span>单据 / 回款</span><b>' + r.ar + ' / ' + r.cash + '</b></div>' +
      (r.skipped ? '<div class="rc-cell"><span>没填金额（已跳过）</span><b>' + r.skipped + ' 行</b></div>' : '') +
      (r.dup ? '<div class="rc-cell"><span>本月已导过（已跳过）</span><b>' + r.dup + ' 项</b></div>' : '') +
      '</div>' +
      (det.length
        ? '<div class="rc-scroll"><table class="data mini"><thead><tr><th>#</th><th>' + (isPay ? '供应商' : '客户') +
          '</th><th class="num">本期' + (isPay ? '应付' : '应收') + '</th><th class="num">本期' + (isPay ? '实付' : '实收') +
          '</th><th class="num">差额</th><th>判断</th></tr></thead><tbody>' +
          det.map(function (x, i) {
            var tag = x.diff > 0.005 ? '<span class="rc-tag open">还欠着</span>'
              : (x.diff < -0.005 ? '<span class="rc-tag over">多收了</span>' : '<span class="rc-tag ok">已结清</span>');
            return '<tr><td>' + (i + 1) + '</td><td>' + esc(x.name) + '</td><td class="num">' + moneyFmt(x.ar) +
              '</td><td class="num">' + moneyFmt(x.cash) + '</td><td class="num">' + moneyFmt(x.diff) + '</td><td>' + tag + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="me-hint">这次没有逐行明细。</p>') +
      (r.dupRows && r.dupRows.length
        ? '<div class="rc-err rc-dup"><b>跳过 ' + r.dupRows.length + ' 项（本月已经导过，没有再记一遍）</b><ul>' +
          r.dupRows.slice(0, 20).map(function (d) {
            return '<li>第 ' + d.line + ' 行 · ' + esc(d.name) + '：' + esc(d.why) + '</li>';
          }).join('') + '</ul>' +
          (r.dupRows.length > 20 ? '<p class="me-hint">只列前 20 条。</p>' : '') +
          '<p class="me-hint">真要重来一遍，回导入面板勾「本月已导过也重导」。</p></div>'
        : '') +
      (r.errors && r.errors.length
        ? '<div class="rc-err"><b>以下行没进来（' + r.errors.length + ' 行）</b><ul>' +
          r.errors.slice(0, 20).map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') +
          '</ul>' + (r.errors.length > 20 ? '<p class="me-hint">只列前 20 条。</p>' : '') + '</div>'
        : '');
    var mask = modal({
      eyebrow: '对账', title: '月度对账导入结果', sub: U.mLabel(ST.month) + ' · 逐客户差异',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" id="rcExport">导出差异清单</button><button class="btn primary" data-close>知道了</button>'
    });
    var ex = mask.querySelector('#rcExport');
    if (ex) ex.addEventListener('click', function () {
      var aoa = [[isPay ? '供应商' : '客户', '本期' + (isPay ? '应付' : '应收'), '本期' + (isPay ? '实付' : '实收'), '差额', '判断']];
      det.forEach(function (x) {
        aoa.push([x.name, x.ar, x.cash, x.diff, x.diff > 0.005 ? '还欠着' : (x.diff < -0.005 ? '多收了' : '已结清')]);
      });
      aoa.push([]);
      aoa.push(['合计', r.arTotal, r.cashTotal, r.gap, '']);
      saveSheets((isPay ? '应付' : '应收') + '对账差异_' + ST.month + '.xlsx', [
        { name: '差异清单', aoa: aoa, cols: [{ wch: 22 }, { wch: 15 }, { wch: 15 }, { wch: 14 }, { wch: 10 }] }
      ]);
      toast('差异清单已导出', 'ok');
    });
  }

  /* ---------------- 单据追溯（v7） ---------------- */
  var TR_LABEL = { create: '录入', settle: '收款冲销', apply: '冲销他人', bill: '开票', link: '派生收款单', fund: '资金流水' };
  function openTrace(kind, id) {
    var t = FB.traceOf(kind, id);
    if (!t) { toast('这条记录已经不存在了', 'warn'); return; }
    var rec = t.rec;
    var head =
      '<div class="tr-head">' +
      '<div class="tr-title"><b>' + esc(rec.title || rec.id) + '</b>' +
      '<span class="tr-meta">' + esc(FB.moduleName(kind)) + ' · ' + esc(String(rec.date || '').slice(0, 10)) +
      (rec.party ? ' · ' + esc(rec.party) : '') + '</span></div>' +
      '<div class="tr-amt">' + moneyFmt(rec.amount) +
      (rec.openAmt != null ? '<span class="tr-open">未结 ' + moneyFmt(rec.openAmt) + '</span>' : '') + '</div>' +
      '</div>';
    var list = t.events.length
      ? '<div class="tr-list">' + t.events.map(function (e) {
        return '<div class="tr-item tr-' + esc(e.type) + '">' +
          '<span class="tr-dot"></span>' +
          '<span class="tr-date">' + esc(String(e.at || '').slice(0, 10) || '—') + '</span>' +
          '<span class="tr-tag">' + esc(TR_LABEL[e.type] || e.type) + '</span>' +
          '<span class="tr-label">' + esc(e.label) + '</span>' +
          '<span class="tr-num">' + (e.amount == null ? '' : moneyFmt(e.amount)) + '</span>' +
          (e.ref ? '<button class="link-btn" data-tr="' + esc(e.ref.k) + '|' + esc(e.ref.id) + '">查看</button>' : '') +
          '</div>';
      }).join('') + '</div>'
      : '<div class="empty small"><p>这张单子还没有关联记录。</p></div>';
    modal({
      eyebrow: 'TRACE', title: '单据追溯', size: 'wide',
      sub: '一张单子前后牵扯了谁：谁冲的、冲了谁、开了几张票、生成了哪条流水。',
      body: head + list +
        '<div class="rpt-note">「收款冲销」= 别的收款单冲掉了这张应收；「冲销他人」= 这张单子冲掉了别人的应收/收入；' +
        '「派生收款单」= 收入单回款自动生成的收款单；「资金流水」= 报销付款自动记的资金台账。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-tr]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-tr').split('|');
        closeModal();
        if (p[0] !== kind) { ST.mod = p[0]; render(); }
        setTimeout(function () { openTrace(p[0], p[1]); }, 180);
      });
    });
  }

  /* ---------------- 客户与供应商（v7：往来单位档案） ---------------- */
  function openPartyProfile(name) {
    var dims = FB.PARTY_TAG_DIMS || [];
    var mk = modal({
      eyebrow: 'PARTY', title: name, sub: '把一个客户的账、标签、最近往来放在一页',
      size: 'wide',
      body: '<div id="pfBody"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    function render() {
      var pf = FB.partyProfile(name);
      var pi = FB.partyInfoOf(name);
      pi.noBill = FB.isNoBill(name);
      var tagRows = dims.map(function (d) {
        var cur = pf.tags[d.k] || '';
        var vals = FB.partyTagValues(d.k);
        return '<label class="pf-f"><span class="pf-fk">' + esc(d.name) + '</span>' +
          '<input class="inp pf-in" data-ptag="' + esc(d.k) + '" list="dl_ptag_' + esc(d.k) + '" maxlength="20" ' +
          'placeholder="如 ' + esc(vals[0] || '未填') + '" value="' + esc(cur) + '">' +
          '<datalist id="dl_ptag_' + esc(d.k) + '">' +
          vals.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') +
          '</datalist></label>';
      }).join('');
      var recent = pf.recent.map(function (r) {
        return '<tr><td>' + esc(r.date) + '</td><td>' + esc(FB.moduleName(r.k)) + '</td>' +
          '<td>' + esc(r.title || '—') + '</td><td class="num">' + moneyFmt(r.amount) + '</td></tr>';
      }).join('') || '<tr><td colspan="4" class="dim">这个单位还没有任何单据</td></tr>';
      var body = '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>累计单据</span><b>' + pf.count + ' 笔 · ' + moneyFmt(pf.amount) + '</b></div>' +
        '<div><span>应收未结' + (pf.arOverdue ? '（其中逾期）' : '') + '</span><b>' + moneyFmt(pf.ar) +
        (pf.arOverdue ? ' <i class="neg">其中逾期 ' + moneyFmt(pf.arOverdue) + '</i>' : '') + '</b></div>' +
        '<div><span>应付未付</span><b>' + moneyFmt(pf.ap) + '</b></div>' +
        '</div>' +
        '<div class="pf-tags"><div class="pf-tags-h">分类标签<span class="pf-tags-s">用来在摘要里按渠道 / 行业 / 区域看，留空就是「未打标签」</span></div>' + tagRows + '</div>' +
        '<div class="pf-tags"><div class="pf-tags-h">开票资料<span class="pf-tags-s">开票时直接抄；不开票的客户勾上，就不会天天提醒你「还有收入没开票」</span></div>' +
          '<label class="pf-f"><span class="pf-fk">税号</span><input class="inp pf-in" data-pinfo="taxNo" maxlength="30" placeholder="选填，如 91310000MA1FL…" value="' + esc(pi.taxNo) + '"></label>' +
          '<label class="pf-f"><span class="pf-fk">地址电话</span><input class="inp pf-in" data-pinfo="addr" maxlength="60" placeholder="选填" value="' + esc(pi.addr) + '"></label>' +
          '<label class="pf-f"><span class="pf-fk">开户行账号</span><input class="inp pf-in" data-pinfo="bank" maxlength="60" placeholder="选填" value="' + esc(pi.bank) + '"></label>' +
          // v70：这家默认几个点的票。填了以后，对账单导入时按它把含税额拆成收入 + 应交增值税
          '<label class="pf-f"><span class="pf-fk">默认税率</span><input class="inp pf-in num" data-pinfo="taxRate" maxlength="6" placeholder="如 13（%，不填就不拆税）" value="' + esc(pi.taxRate || '') + '"></label>' +
          '<label class="pf-nb"><input type="checkbox" id="pfNoBill"' + (pi.noBill ? ' checked' : '') + '> 这家不开票（收入照常按对账单确认）</label>' +
        '</div>' +
        (pf.ovCount ? '<div class="rpt-note">这个单位有 ' + pf.ovCount + ' 笔逾期，最长 ' + pf.maxDays + ' 天，平均已挂 ' + Math.round(pf.avgLeft) + ' 天。</div>' : '') +
        '<div class="ag-sec"><div class="ag-title">最近 ' + Math.min(pf.recent.length, 30) + ' 笔</div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>模块</th><th>事项</th><th class="num">金额</th></tr></thead><tbody>' + recent + '</tbody></table></div></div>';
      mk.querySelector('#pfBody').innerHTML = body;
      Array.prototype.forEach.call(mk.querySelectorAll('[data-pinfo]'), function (inp3) {
        inp3.addEventListener('change', function () {
          var fk = inp3.getAttribute('data-pinfo');
          var patch = {};
          patch[fk] = inp3.value;
          FB.setPartyInfo(name, patch);
          var fn = { taxNo: '税号', addr: '地址电话', bank: '开户行账号', taxRate: '默认税率' }[fk] || fk;
          toast(inp3.value ? '已保存「' + name + '」的' + fn : '已清空「' + name + '」的' + fn, 'ok');
          render();
        });
      });
      var nbEl = mk.querySelector('#pfNoBill');
      if (nbEl) nbEl.addEventListener('change', function () {
        FB.setNoBill(name, nbEl.checked);
        toast(nbEl.checked ? '已标记「' + name + '」不开票' : '已取消「' + name + '」的不开票标记', 'ok');
        render();
      });
      Array.prototype.forEach.call(mk.querySelectorAll('[data-ptag]'), function (inp2) {
        inp2.addEventListener('change', function () {
          var dk = inp2.getAttribute('data-ptag');
          FB.setPartyTag(name, dk, inp2.value);
          var dn = dk;
          dims.forEach(function (d) { if (d.k === dk) dn = d.name; });
          toast(inp2.value ? '已保存「' + name + '」的' + dn + '：' + inp2.value : '已清空「' + name + '」的' + dn, 'ok');
          render();
          if (ST.mod) render();
        });
      });
    }
    render();
  }

  function openParties() {
    var q = '';
    function render() {
    refreshChartColors();
      var book = FB.partyBook();
      var sug = FB.partySuggest();
      var kw = q.trim().toLowerCase();
      var list = kw ? book.filter(function (x) { return x.name.toLowerCase().indexOf(kw) >= 0; }) : book;
      var arT = 0, apT = 0;
      book.forEach(function (x) { arT += x.ar; apT += x.ap; });
      var body =
        '<div class="pt-head">' +
        '<input class="inp" id="ptQ" placeholder="搜客户 / 供应商名称" value="' + esc(q) + '" style="max-width:240px">' +
        '<span class="pt-stat">共 <b>' + book.length + '</b> 户 · 应收余额 <b>' + moneyFmt(arT) + '</b> · 应付余额 <b>' + moneyFmt(apT) + '</b></span>' +
        '</div>' +
        (sug.length ? '<div class="pt-dupbox"><div class="pt-duptitle">疑似同一户（' + sug.length + ' 组）</div>' +
          sug.map(function (x, i) {
            return '<div class="pt-dup"><span class="pt-duptxt"><b>' + esc(x.a) + '</b> ↔ <b>' + esc(x.b) + '</b><i>' + esc(x.why) + '</i></span>' +
              '<span class="pt-dupact"><button class="btn ghost sm" data-merge="' + esc(x.a) + '|' + esc(x.b) + '">合并到「' + esc(x.b) + '」</button></span></div>';
          }).join('') + '</div>' : '<div class="pt-ok">没有发现重复的往来单位名称。</div>') +
        '<div class="pt-table-wrap"><table class="data pt-table"><caption class="sr-only">客户与供应商档案</caption>' +
        '<thead><tr><th scope="col">名称</th><th scope="col">标签</th><th scope="col">记录数</th><th scope="col">应收余额</th><th scope="col">应付余额</th><th scope="col">累计金额</th><th scope="col">最近</th><th scope="col">操作</th></tr></thead><tbody>' +
        (list.length ? list.map(function (x) {
          var tg = FB.partyTagOf(x.name);
          var tgHtml = [tg.channel, tg.industry, tg.region].filter(function (v) { return v; })
            .map(function (v) { return '<span class="pf-tag">' + esc(v) + '</span>'; }).join('') || '<span class="dim">—</span>';
          var al = FB.aliasCountOf ? FB.aliasCountOf(x.name) : 0;
          return '<tr><td><button class="link-btn pt-name" data-pf="' + esc(x.name) + '">' + esc(x.name) + '</button>' +
            (al ? '<span class="pf-tag" title="这些老写法已并入本户">+ ' + al + ' 个别名</span>' : '') + '</td><td>' + tgHtml + '</td><td class="num">' + x.count + '</td>' +
            '<td class="num">' + (x.ar ? moneyFmt(x.ar) : '<span class="dim">—</span>') + '</td>' +
            '<td class="num">' + (x.ap ? moneyFmt(x.ap) : '<span class="dim">—</span>') + '</td>' +
            '<td class="num">' + moneyFmt(x.amount) + '</td>' +
            '<td class="dim">' + (x.last || '—') + '</td>' +
            '<td><button class="link-btn" data-stmt="' + esc(x.name) + '">对账单</button></td></tr>';
        }).join('') : '<tr><td colspan="8"><div class="empty small"><p>没有匹配的往来单位。</p></div></td></tr>') +
        '</tbody></table></div>' +
        '<div class="pt-merge">' +
        '<span class="pt-merge-lbl">手动合并：把</span>' +
        '<select class="inp" id="ptFrom">' + book.map(function (x) { return '<option>' + esc(x.name) + '</option>'; }).join('') + '</select>' +
        '<span class="pt-merge-lbl">合并到</span>' +
        '<select class="inp" id="ptTo">' + book.map(function (x) { return '<option>' + esc(x.name) + '</option>'; }).join('') + '</select>' +
        '<button class="btn primary sm" id="ptMerge">合并</button></div>';
      modalBody(body);
      var qi = $('#ptQ');
      if (qi) {
        qi.addEventListener('input', function (e) { q = e.target.value; var pos = e.target.selectionStart; render(); var n = $('#ptQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } });
      }
      $$('[data-merge]').forEach(function (b) {
        b.addEventListener('click', function () {
          var p = b.getAttribute('data-merge').split('|');
          doMerge(p[0], p[1]);
        });
      });
      $$('[data-stmt]').forEach(function (b) {
        b.addEventListener('click', function () {
          openPartyStatement(b.getAttribute('data-stmt'));
        });
      });
      $$('[data-pf]').forEach(function (b) {
        b.addEventListener('click', function () {
          openPartyProfile(b.getAttribute('data-pf'));
        });
      });
      var pm = $('#ptMerge');
      if (pm) pm.addEventListener('click', function () {
        var f = $('#ptFrom').value, t = $('#ptTo').value;
        if (f === t) { toast('源和目标是同一户', 'warn'); return; }
        doMerge(f, t);
      });
    }
    function doMerge(from, to) {
      var dry = FB.partyMerge(from, to, true);
      if (!dry.changed) { toast('没有找到需要合并的记录', 'warn'); return; }
      if (!window.confirm('把「' + from + '」的 ' + dry.changed + ' 条记录全部改成「' + to + '」？\n影响模块：' + Object.keys(dry.mods).map(function (k) { return FB.moduleName(k); }).join('、'))) return;
      var r = FB.partyMerge(from, to);
      toast('已合并 ' + r.changed + ' 条记录', 'ok');
      render(); renderNav();
      if (ST.mod) render();
    }
    modal({
      eyebrow: 'ARCHIVE', title: '客户与供应商', size: 'wide',
      sub: '「华东商贸」和「华东商贸有限公司」现在自动算一户（公司后缀、括号、空格、全角都不算差别）；' +
        '写法差别太大但确属同一家（如「华东」和「华东商贸」），在这里合并 —— 合并会记下别名，以后导入自动归户。',
      body: '', footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    render();
  }

  /* ---------- v64 股东版月报一页纸 ---------- */
  // 一页纸的样式：屏幕和打印共用一份，打印时只留这张纸（弹窗其余部分不进纸）
  var SHEET_CSS = [
    '.sx-paper{background:#fff;color:#1c1c1e;padding:26px 30px;border-radius:6px;font-size:12.5px;line-height:1.6}',
    '.sx-top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1c1c1e;padding-bottom:10px}',
    '.sx-eyebrow{font-size:10px;letter-spacing:.18em;color:#8a8a8e}',
    '.sx-title{font-size:19px;font-weight:700;margin-top:2px}',
    '.sx-sub{font-size:11px;color:#6b6b70;margin-top:3px}',
    '.sx-brand{font-size:11px;color:#8a8a8e;white-space:nowrap;padding-top:4px}',
    '.sx-kpi{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0 4px}',
    '.sx-kpi-c{border:1px solid #e3e3e6;border-radius:6px;padding:9px 11px}',
    '.sx-kpi-c span{display:block;font-size:11px;color:#6b6b70}',
    '.sx-kpi-c b{display:block;font-size:18px;font-variant-numeric:tabular-nums;margin:3px 0 1px}',
    '.sx-kpi-c b.pos{color:#1f7a45}.sx-kpi-c b.neg{color:#b4342b}',
    '.sx-kpi-c i{font-style:normal;font-size:10.5px;color:#8a8a8e}',
    '.sx-cols{display:grid;grid-template-columns:1.05fr .95fr;gap:18px;margin-top:12px}',
    '.sx-cols h4,.sx-concl h4{font-size:12px;font-weight:700;margin:12px 0 6px;padding-left:7px;border-left:3px solid #1c1c1e}',
    '.sx-tbl{width:100%;border-collapse:collapse;font-size:11.5px}',
    '.sx-tbl th{text-align:left;font-weight:600;color:#6b6b70;border-bottom:1px solid #d8d8dc;padding:3px 4px}',
    '.sx-tbl td{padding:3.5px 4px;border-bottom:1px dotted #e8e8ea}',
    '.sx-tbl td.num,.sx-tbl th.num{text-align:right;font-variant-numeric:tabular-nums}',
    '.sx-tbl tr.sx-strong td{font-weight:700;border-top:1px solid #d8d8dc}',
    '.sx-bars{display:flex;flex-direction:column;gap:5px;margin-bottom:4px}',
    '.sx-bar{display:grid;grid-template-columns:68px 1fr 78px 34px;gap:7px;align-items:center;font-size:11px}',
    '.sx-bar-lab{color:#4a4a4f}',
    '.sx-bar-track{height:9px;background:#efeff1;border-radius:4px;overflow:hidden}',
    '.sx-bar-track i{display:block;height:100%;background:#3a3a3f}',
    '.sx-bar:nth-child(1) .sx-bar-track i{background:#b4342b}',
    '.sx-bar-num{text-align:right;font-variant-numeric:tabular-nums}',
    '.sx-bar-pct{text-align:right;color:#8a8a8e}',
    '.sx-apnote{font-size:10.5px;color:#8a8a8e;margin-top:4px}',
    '.sx-concl{margin-top:14px;border-top:1px solid #e3e3e6;padding-top:8px}',
    '.sx-concl ul{margin:4px 0 0;padding-left:16px}',
    '.sx-line{margin:2px 0;font-size:12px}',
    '.sx-good{color:#1f7a45}.sx-warn{color:#8a5a00}.sx-bad{color:#b4342b}',
    '.sx-sign{display:flex;gap:28px;margin-top:16px;padding-top:8px;border-top:1px dashed #c8c8cc;font-size:11px;color:#6b6b70}',
    '@media print{body{margin:0;padding:0;background:#fff}.sx-paper{padding:0;border-radius:0;box-shadow:none}@page{size:A4;margin:14mm}}'
  ].join('');
  /* ---------- v64 股东版月报一页纸 ---------- */
  // 股东只问三件事：赚了多少、账上还有多少钱、外面还欠我多少。所以这一页只放这四个数 +
  // 利润摘要 + 账龄 + 欠款前五 + 一句话结论，别的都不放。能直接打印签字。
  function openShareholderSheet() {
    var m = ST.month;
    var sh = FB.shareholderSheet(m);
    var toneCls = { ok: 'sx-good', warn: 'sx-warn', bad: 'sx-bad' };
    var concl = sh.lines.map(function (l) {
      return '<li class="sx-line ' + (toneCls[l.tone] || '') + '">' + esc(l.text) + '</li>';
    }).join('');
    var maxAr = sh.arBuckets.reduce(function (a, x) { return Math.max(a, x.amount); }, 1) || 1;
    var arRows = sh.arBuckets.map(function (b) {
      var w = Math.round((b.amount / maxAr) * 100);
      return '<div class="sx-bar"><span class="sx-bar-lab">' + esc(b.label) + '</span>' +
        '<span class="sx-bar-track"><i style="width:' + w + '%"></i></span>' +
        '<span class="sx-bar-num">' + moneyFmt(b.amount) + '</span>' +
        '<span class="sx-bar-pct">' + U.pct(b.pct, 0) + '</span></div>';
    }).join('');
    var apRows = sh.apTop.length ? sh.apTop.map(function (x) {
      return '<tr><td>' + esc(x.party) + '</td><td class="num">' + moneyFmt(x.open) + '</td></tr>';
    }).join('') : '<tr><td colspan="2" class="dim">没有未结清的供应商</td></tr>';
    var custRows = sh.topCust.length ? sh.topCust.map(function (x, i) {
      return '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(x.party) + '</td><td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num">' + U.pct(sh.rev ? x.amount / sh.rev : 0, 0) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">本月还没有收入单据</td></tr>';

    if (!document.getElementById('sxStyle')) {
      var st = document.createElement('style');
      st.id = 'sxStyle';
      st.textContent = SHEET_CSS;
      // 打印时单独再塞一份，弹窗内的样式在打印窗口里拿不到
      var st2 = document.createElement('style');
      st2.id = 'sheetPrintCss';
      st2.textContent = SHEET_CSS;
      st2.setAttribute('media', 'print');
      document.head.appendChild(st);
      document.head.appendChild(st2);
    }
    var sheet =
      '<div class="sx-paper" id="sxPaper">' +
        '<div class="sx-top"><div><div class="sx-eyebrow">SHAREHOLDER MONTHLY · 一页纸</div>' +
        '<div class="sx-title">' + (FB.bookName() ? esc(FB.bookName()) + ' · ' : '') + esc(sh.label) + '经营月报</div>' +
        '<div class="sx-sub">口径：权责发生制（收入按确认，不看钱到没到）· 金额单位：元 · 生成于 ' + esc(new Date().toLocaleDateString('zh-CN')) + '</div></div>' +
        '<div class="sx-brand">财务工作台</div></div>' +
        '<div class="sx-kpi">' +
          '<div class="sx-kpi-c"><span>营业收入</span><b>' + moneyFmt(sh.rev) + '</b><i>上月 ' + moneyFmt(FB.shareholderSheet(FB.prevMonth(m)).rev) + '</i></div>' +
          '<div class="sx-kpi-c"><span>净利润</span><b class="' + (sh.netProfit >= 0 ? 'pos' : 'neg') + '">' + moneyFmt(sh.netProfit) + '</b><i>净利率 ' + U.pct(sh.rev ? sh.netProfit / sh.rev : 0, 1) + '</i></div>' +
          '<div class="sx-kpi-c"><span>现金余额</span><b>' + moneyFmt(sh.cash) + '</b><i>' + (sh.cashDelta >= 0 ? '比上月末多 ' : '比上月末少 ') + moneyFmt(Math.abs(sh.cashDelta)) + '</i></div>' +
          '<div class="sx-kpi-c"><span>应收未收</span><b>' + moneyFmt(sh.arTotal) + '</b><i>其中逾期 ' + moneyFmt(sh.arOverdue) + '</i></div>' +
        '</div>' +
        (function () {
          var ex = FB.shareholderExtras ? FB.shareholderExtras(m) : { lines: [] };
          if (!ex.lines || !ex.lines.length) return '';
          return '<div class="sx-extra">' + ex.lines.map(function (ln) {
            return '<div class="sx-x sx-x-' + ln.level + '"><b>' + esc(ln.title) + '</b><span>' + esc(ln.text) + '</span></div>';
          }).join('') + '</div>';
        })() +
        '<div class="sx-cols">' +
          '<div class="sx-col">' +
            '<h4>钱是怎么赚的</h4>' +
            '<table class="sx-tbl"><tbody>' +
              '<tr><td>营业收入</td><td class="num">' + moneyFmt(sh.rev) + '</td></tr>' +
              '<tr><td>− 营业成本</td><td class="num">' + moneyFmt(sh.cost) + '</td></tr>' +
              '<tr class="sx-strong"><td>营业毛利</td><td class="num">' + moneyFmt(sh.gross) + '</td></tr>' +
              '<tr><td>− 期间费用</td><td class="num">' + moneyFmt(sh.expense) + '</td></tr>' +
              '<tr><td>　其中职工薪酬</td><td class="num dim">' + moneyFmt(sh.payroll) + '</td></tr>' +
              '<tr class="sx-strong"><td>净利润</td><td class="num">' + moneyFmt(sh.netProfit) + '</td></tr>' +
            '</tbody></table>' +
            '<h4>本月收入前五家</h4>' +
            '<table class="sx-tbl"><thead><tr><th>#</th><th>客户</th><th class="num">金额</th><th class="num">占比</th></tr></thead><tbody>' + custRows + '</tbody></table>' +
          '</div>' +
          '<div class="sx-col">' +
            '<h4>外面欠我多久（应收账龄）</h4>' +
            '<div class="sx-bars">' + arRows + '</div>' +
            '<h4>我欠供应商</h4>' +
            '<table class="sx-tbl"><thead><tr><th>供应商</th><th class="num">未付余额</th></tr></thead><tbody>' + apRows + '</tbody></table>' +
            '<div class="sx-apnote">共 ' + sh.apCount + ' 家 · 合计 ' + moneyFmt(sh.apTotal) + '（欠得越久越要先付，见「该付名单」）</div>' +
          '</div>' +
        '</div>' +
        '<div class="sx-concl"><h4>一句话结论</h4><ul>' + concl + '</ul></div>' +
        '<div class="sx-sign"><span>制表：__________</span><span>复核：__________</span><span>日期：' + esc(new Date().toLocaleDateString('zh-CN')) + '</span></div>' +
      '</div>';

    modal({
      eyebrow: 'REPORT', title: '股东版月报 · ' + sh.label, size: 'wide',
      sub: '给不参与经营的人看的一页纸：赚了多少、账上多少钱、外面还欠多少。可直接打印或存 PDF。',
      body: sheet,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="sxPrint">打印 / 存 PDF</button>'
    });
    var pb = document.getElementById('sxPrint');
    if (pb) pb.addEventListener('click', function () {
      var html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>' + esc(FB.bookName()) + ' ' + esc(sh.label) + '月报</title><style>' +
        document.getElementById('sheetPrintCss').textContent + '</style></head><body>' +
        document.getElementById('sxPaper').outerHTML + '</body></html>';
      var w = window.open('', '_blank');
      if (!w) { toast('浏览器拦了弹窗，允许后重试', 'warn'); return; }
      w.document.open(); w.document.write(html); w.document.close();
      setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 300);
    });
  }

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

  function openReconcile() {
    var month = ST.month;
    var r = FB.reconcileCached(month);
    var rowHTML = function (it) {
      var cls = it.ok ? 'ok' : (it.kind === 'warn' ? 'warn' : 'bad');
      var icon = it.ok ? '✓' : (it.kind === 'warn' ? 'i' : '!');
      var tag = it.ok ? (it.kind === 'identity' ? '恒成立' : '对得上')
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
        '</div>';
    };
    var crossRows = r.cross.map(rowHTML).join('');
    var warnRows = r.warns.map(rowHTML).join('');
    var idRows = r.identity.map(rowHTML).join('');
    var head = r.ok
      ? '<div class="rec-banner ok"><span class="rec-badge">✓</span><div><b>' + U.mLabel(month) + ' 跨模块核对 ' + r.cross.length + ' 项全部通过</b><p>' + (r.noData
        ? '本月还没有录业务，各项余额按上月结转，勾稽天然成立。'
        : '应收、应付、资金、三大报表之间完全对得上，数据可以直接对外用。') +
        (r.warns.length ? '另有 ' + r.warns.length + ' 条提示项（口径差异，不阻断出报表）。' : '') + '</p></div></div>'
      : '<div class="rec-banner bad"><span class="rec-badge">!</span><div><b>' + U.mLabel(month) + ' 有 ' + r.failedCross + ' 项对不上</b><p>下面标红的条目需要先核对再出报表。</p></div></div>';
    var body = head +
      '<div class="rec-group"><div class="rec-gtitle">跨模块核对 ' + r.cross.length + ' 项（不通过就要处理）</div>' +
      '<div class="rec-list">' + crossRows + '</div></div>' +
      (r.warns.length ? '<div class="rec-group"><div class="rec-gtitle">提示项 ' + r.warns.length + ' 项（口径差异，看明白即可）</div>' +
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
        ' + 提示 ' + (r.warns.length || 0) + ' + 定义性恒等 ' + r.identity.length,
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-act="rec-month" id="recPrev">上个月</button>' +
        '<button class="btn ghost" data-act="rec-month" id="recNext">下个月</button>' +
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
    var body =
      '<div class="backup-grid">' +
      '<div class="bk-card"><div class="bk-title">完整备份</div>' +
      '<p class="modal-text">把全部 15 个模块的录入数据、自定义字段、维度、标题设置导出成一个 JSON 文件，换电脑时用它恢复即可。附件（图片、PDF、Excel）另存，JSON 里带附件上限 24 MB；要连附件一起带走就用下面的 zip 备份包。</p>' +
      '<div class="bk-meta">当前共 ' + FB.MONTHS.length + ' 个月 · ' + totalRec + ' 条记录 · 更新于 ' + new Date(d.updatedAt).toLocaleString('zh-CN') + '</div>' +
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
        var cls = u.pct > 0.85 ? 'bad' : (u.pct > 0.6 ? 'warn' : 'ok');
        var years = [];
        FB.MONTHS.forEach(function (m) { var y = m.slice(0, 4); if (years.indexOf(y) < 0) years.push(y); });
        return '<div class="bk-card"><div class="bk-title">存储用量</div>' +
          '<p class="modal-text">当前账套占用浏览器存储（上限约 5 MB，各账套独立计算）。</p>' +
          '<div class="st-bar ' + cls + '"><i style="width:' + Math.max(2, Math.round(u.pct * 100)) + '%"></i></div>' +
          '<div class="bk-meta">账套数据 ' + u.kb + ' KB / 约 5 MB（' + Math.round(u.pct * 100) + '%）· ' + u.records + ' 条记录 · ' + u.keys + ' 个存储分片</div>' +
          '<div class="bk-meta" id="idbUsage">附件：统计中…</div>' +
          (u.pct > 0.85 ? '<div class="bk-warn">快满了：建议按年导出归档，再清理早年数据。</div>' : '') +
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

    mask.querySelector('#doExportJson').addEventListener('click', function () { backupJson(true); });
    var zb = mask.querySelector('#doExportZip');
    if (zb) zb.addEventListener('click', function () { backupZip(); });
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
        try {
          FB.importData(JSON.parse(rd.result));
          var imFiles = FB.takeImportFiles() || [];
          closeModal(mask);
          renderNav();
          render();
          if (imFiles.length) {
            toast('正在恢复 ' + imFiles.length + ' 个附件…', 'warn');
            restoreAttachFiles(imFiles).then(function (n) {
              toast('已恢复全部数据，附件 ' + n + ' 个');
              render();
            }).catch(function (e) { toast('数据已恢复，附件恢复失败：' + e.message, 'err'); });
          } else {
            toast('已从备份恢复全部数据');
          }
        } catch (err) { toast('恢复失败：' + err.message, 'err'); }
      };
      rd.readAsText(file);
    });
    mask.querySelector('#doExportAll2').addEventListener('click', function () { exportAll(); });
    mask.querySelector('#resetAll').addEventListener('click', function () {
      if (!window.confirm('确定把全部数据重置为内置演示数据吗？你自己的录入将全部丢失。')) return;
      FB.resetAll();
      closeModal(mask); renderNav(); render(); toast('已重置为演示数据');
    });
    mask.querySelector('#resetModule').addEventListener('click', function () {
      if (ST.mod === 'overview') { toast('请先进入某个业务模块再重置', 'err'); return; }
      if (!window.confirm('确定重置「' + FB.moduleName(ST.mod) + '」为演示数据吗？')) return;
      FB.resetModule(ST.mod);
      closeModal(mask); render(); toast('模块已重置');
    });
  }

  /* ---------------- v92：归档（按年 / 多年 / 核对 / 缺口） ---------------- */
  // 一份归档 = 文件本身 + 台账里一条记录（年、条数、指纹、文件名、去向）
  function yearsInBook() {
    var ys = [];
    (FB.MONTHS || []).forEach(function (m) { var y = String(m).slice(0, 4); if (y && ys.indexOf(y) < 0) ys.push(y); });
    (FB.archiveList() || []).forEach(function (a) { if (a && a.year && ys.indexOf(a.year) < 0) ys.push(a.year); });
    Object.keys((FB.db && FB.db.records) || {}).forEach(function (k) {
      (FB.db.records[k] || []).forEach(function (r) {
        var y = String((r && r.date) || '').slice(0, 4);
        if (y && ys.indexOf(y) < 0) ys.push(y);
      });
    });
    return ys.sort();
  }
  function archiveStamp() {
    var d = new Date();
    return d.getFullYear() + U.num(d.getMonth() + 1).padStart(2, '0') + ('0' + d.getDate()).slice(-2) + '_' +
      U.num(d.getHours()).padStart(2, '0') + U.num(d.getMinutes()).padStart(2, '0');
  }
  function bookNameNow() {
    return (FB.db && FB.db.settings && FB.db.settings.bookName) || '财务工作台';
  }
  // 归档 JSON：带指纹、月份覆盖、附件清单；同时写一条台账
  function archiveYearJson(y) {
    var sl = FB.yearSlice(y);
    if (!sl.count) { toast(y + ' 年没有数据，没什么可归档的', 'warn'); return; }
    var fn = '财务工作台_' + y + '年_归档_' + archiveStamp() + '.json';
    var blob = new Blob([JSON.stringify(sl, null, 2)], { type: 'application/json' });
    download(blob, fn);
    FB.archiveAdd({
      year: y, at: new Date().toISOString(), kind: 'json', file: fn,
      count: sl.count, fp: sl.fp, files: sl.filesTotal, months: Object.keys(sl.months || {}).length
    });
    var g = FB.archiveGaps(y);
    toast('已归档 ' + y + ' 年（' + sl.count + ' 条 · 指纹 ' + sl.fp + '）' +
      (g.gaps.length ? '；' + g.gaps.length + ' 个月没记录，点「看缺口清单」核对' : ''));
  }
  // 归档 Excel 账册：给人看的（老板/会计/税务），不能回导
  function archiveYearXlsx(y) {
    var sl = FB.yearSlice(y);
    if (!sl.count) { toast(y + ' 年没有数据', 'warn'); return; }
    var from = y + '-01', to = y + '-12';
    var is = FB.incomeStatementRange(from, to);
    var bs = FB.balanceSheetRange(from, to);
    var cf = FB.cashFlowRange(from, to);
    function rowsOf(rs) { return (rs || []).map(function (r) { return [r.label, typeof r.value === 'number' ? Math.round(r.value * 100) / 100 : (r.value || '')]; }); }
    var S = [];
    S.push({ name: '年度利润表', aoa: [['利润表 · ' + y + ' 年 1–12 月', '金额（元）'], []].concat(rowsOf(is.rows))
      .concat([[], ['营业收入', is.rev], ['净利润', is.netProfit]]), desc: y + ' 年全年收入成本费用汇总',
      cols: [{ wch: 30 }, { wch: 16 }] });
    S.push({ name: '年度资产负债表', aoa: [['资产负债表 · ' + y + ' 年 12 月 31 日', '金额（元）'], []]
      .concat([['资产', '']], rowsOf(bs.assets), [['负债及所有者权益', '']], rowsOf(bs.liabs), rowsOf(bs.equity))
      .concat([[], ['平衡校验', bs.balanced ? '资产 = 负债 + 所有者权益' : '未平衡']]), desc: y + ' 年末资产、负债、权益',
      cols: [{ wch: 30 }, { wch: 16 }] });
    S.push({ name: '年度现金流量表', aoa: [['现金流量表 · ' + y + ' 年', '金额（元）'], []].concat(rowsOf(cf.rows))
      .concat([[], ['期初现金', cf.begin], ['本期净增加', cf.net], ['期末现金', cf.end]]), desc: y + ' 年现金进出',
      cols: [{ wch: 30 }, { wch: 16 }] });
    // 月份覆盖：一眼看出哪个月是空的
    var gaps = FB.archiveGaps(y);
    var cov = [['月份', '记录数', '状态']];
    for (var m = 1; m <= 12; m++) {
      var key = y + '-' + ('0' + m).slice(-2);
      var n = (sl.months || {})[key] || 0;
      cov.push([U.mLabel(key), n, n ? '有记录' : '无记录']);
    }
    cov.push([], ['合计', sl.count, gaps.gaps.length ? gaps.gaps.length + ' 个月无记录' : '12 个月齐全']);
    S.push({ name: '月份覆盖', aoa: cov, desc: '哪个月一条记录都没有 —— 归档前先确认不是漏录', cols: [{ wch: 14 }, { wch: 12 }, { wch: 20 }] });
    // 各模块明细
    Object.keys(sl.records || {}).sort().forEach(function (k) {
      var recs = sl.records[k] || [];
      if (!recs.length) return;
      var fs2 = (FB.fields(k) || []).filter(function (x) { return x.show; });
      if (!fs2.length) return;
      var aoa = [['【' + FB.moduleName(k) + '】' + y + ' 年 ' + recs.length + ' 条'], ['日期', '事项'].concat(fs2.map(function (x) { return x.label; }))];
      recs.slice().sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); }).forEach(function (r) {
        aoa.push([String(r.date || ''), r.title || ''].concat(fs2.map(function (x) { return r[x.k] == null ? '' : r[x.k]; })));
      });
      S.push({ name: FB.moduleName(k), aoa: aoa, desc: FB.moduleName(k) + ' ' + recs.length + ' 条', cols: [{ wch: 12 }, { wch: 26 }].concat(fs2.map(function () { return { wch: 14 }; })) });
    });
    var wb = stackBook({
      book: bookNameNow(), title: '年度账册归档', period: y + ' 年 1–12 月',
      bookStart: (FB.db.meta && FB.db.meta.bookStart) || '', count: sl.count,
      note: '这是给人看的账册，不能回导。要能装回账套的那份，请用「归档 · JSON」。金额单位：元。',
      sheets: S
    });
    var fn = '财务工作台_' + y + '年_账册_' + archiveStamp() + '.xlsx';
    try {
      writeXlsx(wb, fn);
      FB.archiveAdd({ year: y, at: new Date().toISOString(), kind: 'xlsx', file: fn, count: sl.count, fp: sl.fp, files: sl.filesTotal, months: Object.keys(sl.months || {}).length });
      toast('已导出 ' + y + ' 年账册（封面 + 目录 + ' + S.length + ' 张表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function archiveMulti() {
    var ys = yearsInBook();
    if (ys.length < 2) { toast('只有一个年度，直接按年归档即可', 'warn'); return; }
    var body = '<p class="modal-text">把多个年度打成一个 JSON（可回导）。适合「这账套记了三年、一次性封存」。</p>' +
      '<div class="yr-row" style="flex-wrap:wrap;gap:10px">' +
      ys.map(function (y) {
        var n = FB.yearCount(y);
        return '<label class="chip" style="display:inline-flex;gap:6px;align-items:center">' +
          '<input type="checkbox" class="yrPick" value="' + y + '"' + (n ? '' : ' disabled') + '> ' + y +
          ' 年（' + n + ' 条）</label>';
      }).join('') + '</div>' +
      '<div class="bk-meta" style="margin-top:10px">没勾任何一年 = 全部年度。合计条数会在下面对话里再确认一次。</div>';
    var mask = modal({
      eyebrow: '归档', title: '多年合并归档', size: 'mid', body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="yrMultiGo">打包并下载</button>'
    });
    mask.querySelector('#yrMultiGo').addEventListener('click', function () {
      var pick = [].slice.call(mask.querySelectorAll('.yrPick')).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      var use = pick.length ? pick : ys;
      var sl = FB.multiYearSlice(use);
      if (!sl.count) { toast('选中的年度都没有数据', 'warn'); return; }
      var fn = '财务工作台_' + sl.years.join('-') + '_归档_' + archiveStamp() + '.json';
      download(new Blob([JSON.stringify(sl, null, 2)], { type: 'application/json' }), fn);
      sl.years.forEach(function (y) {
        var by = sl.byYear[y];
        FB.archiveAdd({ year: y, at: new Date().toISOString(), kind: 'json-multi', file: fn, count: by.count, fp: by.fp, files: by.files, months: Object.keys(by.months || {}).length, group: sl.years.join('-') });
      });
      closeModal(mask);
      toast('已合并归档 ' + sl.years.join('、') + ' 年，共 ' + sl.count + ' 条');
    });
  }
  // 核对：台账 vs 库里现状
  function archiveCheck() {
    var ys = yearsInBook();
    var rows = [['年度', '台账条数', '库里条数', '差异', '结论']];
    var bad = 0, none = 0;
    ys.forEach(function (y) {
      var v = FB.archiveVerify(y);
      var verdict;
      if (v.status === 'none') { verdict = '还没归档'; none++; }
      else if (v.status === 'ok') verdict = '一致';
      else { verdict = '归档后又有改动'; bad++; }
      rows.push([y + ' 年', v.ledger ? v.ledger.count : '—', v.now.count,
        v.ledger ? v.delta.count : '—', verdict]);
    });
    var table = rows.slice(1).map(function (r) {
      return '<tr' + (r[4] === '归档后又有改动' ? ' class="yr-diff"' : '') + '>' +
        '<td>' + esc(r[0]) + '</td><td class="pa-num">' + esc(String(r[1])) + '</td>' +
        '<td class="pa-num">' + esc(String(r[2])) + '</td><td class="pa-num">' + esc(String(r[3])) + '</td>' +
        '<td>' + esc(r[4]) + '</td></tr>';
    }).join('');
    var body = '<p class="modal-text">拿台账里最后一份归档的指纹，跟库里现在的数比。一致说明「封存之后没再动过」。</p>' +
      '<table class="data" style="min-width:0"><thead><tr><th>年度</th><th>台账</th><th>库里</th><th>差异</th><th>结论</th></tr></thead><tbody>' + table + '</tbody></table>' +
      (bad ? '<div class="bk-warn" style="margin-top:10px">有 ' + bad + ' 个年度归档后又被改过 —— 这份归档已经不是最新数了，建议重新归档一份，旧的别删（留痕）。</div>' : '') +
      (none ? '<div class="bk-meta" style="margin-top:10px">有 ' + none + ' 个年度还没归档过。</div>' : '');
    var mask = modal({ eyebrow: '归档', title: '归档核对', size: 'mid', body: body, footer: '<button class="btn ghost" data-close>关闭</button>' });
    return mask;
  }
  function archiveGapView() {
    var ys = yearsInBook();
    var body = '';
    ys.forEach(function (y) {
      var g = FB.archiveGaps(y);
      if (!g.count) return;
      body += '<div class="gap-block"><div class="bk-title">' + y + ' 年 · ' + g.count + ' 条</div>' +
        '<div class="gap-months">' + g.have.map(function (h) {
          return '<span class="gap-mok">' + (+h.month.slice(5)) + ' 月 ' + h.n + '</span>';
        }).join('') + g.gaps.map(function (m) {
          return '<span class="gap-mno">' + (+m.slice(5)) + ' 月 空</span>';
        }).join('') + '</div></div>';
    });
    if (!body) body = '<p class="modal-text">还没有可检查的年度。</p>';
    body += '<div class="bk-meta" style="margin-top:10px">「空」= 这个月一条记录都没有。可能是真没生意，也可能是漏录 —— 归档前值得看一眼。</div>';
    modal({ eyebrow: '归档', title: '月份缺口清单', size: 'mid', body: body, footer: '<button class="btn ghost" data-close>关闭</button>' });
  }
  // 台账弹窗：谁、什么时候、导了什么、多少条、对不对得上
  function archiveLedgerView() {
    var list = FB.archiveList();
    if (!list.length) {
      modal({ eyebrow: '归档', title: '归档台账', size: 'mid', body: '<p class="modal-text">还没有归档记录。按年归档一次，这里就会记账。</p>', footer: '<button class="btn ghost" data-close>关闭</button>' });
      return;
    }
    var rows = list.map(function (a) {
      var v = FB.archiveVerify(a.year);
      var st = (a.fp === (v.now && v.now.fp)) ? '<span class="gap-mok">一致</span>' : '<span class="gap-mno">已变</span>';
      var kindName = a.kind === 'xlsx' ? 'Excel 账册' : (a.kind === 'json-multi' ? '多年 JSON' : 'JSON');
      return '<tr><td>' + esc(a.year) + '</td><td>' + esc(String(a.at || '').replace('T', ' ').slice(0, 16)) + '</td>' +
        '<td>' + esc(kindName) + '</td><td>' + esc(String(a.count)) + '</td><td>' + st + '</td>' +
        '<td class="arc-file">' + esc(String(a.file || '')) + '</td></tr>';
    }).join('');
    var body = '<p class="modal-text">每导出一份归档，这里就留一条。文件在您本机下载目录，台账只记「导过什么、多少条、指纹」。' +
      '要确认某份归档是不是最新数，看「一致 / 已变」这一列。</p>' +
      '<table class="data" style="min-width:0"><thead><tr><th>年</th><th>时间</th><th>类型</th><th>条数</th><th>对不上?</th><th>文件</th></tr></thead><tbody>' + rows + '</tbody></table>';
    modal({ eyebrow: '归档', title: '归档台账', size: 'wide', body: body, footer: '<button class="btn ghost" data-close>关闭</button>' });
  }

  /* ---------------- v25：备份带附件 ---------------- */
  // 把当前账套所有附件 blob 读成 base64，随备份 JSON 一起走；
  // 附件太多/太大就降级成「只带清单」，避免生成几百 MB 的 JSON。
  var FILES_IN_BACKUP_MAX = 24 * 1024 * 1024;
  // v26：maxBytes 传 Infinity 就是「全部附件」，给 zip 全量备份用
  function collectAttachFiles(maxBytes) {
    var cap = (maxBytes == null) ? FILES_IN_BACKUP_MAX : maxBytes;
    var ids = FB.allAttachIds() || [];
    if (!ids.length) return Promise.resolve({ files: [], skipped: 0, bytes: 0, total: 0 });
    return Promise.all(ids.map(function (id) { return idbGet(id).catch(function () { return null; }); })).then(function (rows) {
      var files = [], skipped = 0, bytes = 0;
      rows.forEach(function (o) {
        if (!o || !o.blob) { skipped++; return; }
        if (bytes + (+o.size || o.blob.size || 0) > cap) { skipped++; return; }
        bytes += (+o.size || o.blob.size || 0);
        files.push({ id: o.id, name: o.name || '附件', type: o.type || '', size: +o.size || o.blob.size || 0, at: o.at || '', b64: o.blob });
      });
      return { files: files, skipped: skipped, bytes: bytes, total: ids.length };
    });
  }
  function blobToB64(blob) {
    return new Promise(function (res) {
      var rd = new FileReader();
      rd.onload = function () {
        var s = String(rd.result || '');
        var i = s.indexOf(',');
        res(i >= 0 ? s.slice(i + 1) : '');
      };
      rd.onerror = function () { res(''); };
      rd.readAsDataURL(blob);
    });
  }
  function b64ToBlob(b64, type) {
    try {
      var bin = atob(b64), n = bin.length, u8 = new Uint8Array(n);
      for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
      return new Blob([u8], { type: type || 'application/octet-stream' });
    } catch (e) { return null; }
  }
  function backupJson(withFiles) {
    if (!withFiles) {
      var blob0 = new Blob([JSON.stringify(FB.exportData(), null, 2)], { type: 'application/json' });
      download(blob0, '财务工作台备份_' + stamp() + '.json');
      toast('备份已生成（未含附件）');
      return;
    }
    toast('正在打包附件…', 'warn');
    collectAttachFiles().then(function (r) {
      return Promise.all(r.files.map(function (f) {
        return blobToB64(f.blob).then(function (s) { f.b64 = s; return f; });
      })).then(function (withB64) {
        var payload = FB.exportData({ files: withB64 });
        var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        download(blob, '财务工作台备份_' + stamp() + '.json');
        var msg = '备份已生成（含 ' + withB64.length + ' 个附件，' + fmtSize(r.bytes) + '）';
        if (r.skipped) {
          msg += '，' + r.skipped + ' 个附件过大未包含';
          toast(msg, 'warn', { action: '改用 zip 全量备份', onAction: backupZip });
        } else {
          toast(msg, 'ok');
        }
      });
    }).catch(function (e) { toast('打包附件失败：' + e.message, 'err'); });
  }
  // 恢复：把备份里的附件写回 IndexedDB，并换成当前账套的前缀
  function restoreAttachFiles(files) {
    if (!files || !files.length) return Promise.resolve(0);
    var map = {}, jobs = [];
    files.forEach(function (f) {
      if (!f || !f.b64) return;
      var nid = FB.newAttachId();
      map[f.id] = nid;
      var b = b64ToBlob(f.b64, f.type);
      if (!b) return;
      ST._newFiles = ST._newFiles || {};
      ST._newFiles[nid] = 1;
      jobs.push(idbPut({ id: nid, name: f.name, type: f.type, size: +f.size || b.size, blob: b, at: f.at || '' }));
    });
    return Promise.all(jobs).then(function () {
      FB.remapAttachIds(map);
      return Object.keys(map).length;
    });
  }

  /* ---------------- v26：附件单独打包（zip，一次带走全部附件） ---------------- */
  // 背景：把附件塞进 JSON 会 base64 膨胀 33%，24MB 上限一到就只能「只带清单」。
  // 这里用项目里已有的 store 式 zip 打包器（PPTX._zip，零依赖、不压缩）+ 自写的最小 zip 读取，
  // 让超大附件也能一次性备份/恢复，且已经是压缩包，不会再膨胀。
  function zipAvail() {
    return !!(window.PPTX && typeof PPTX._zip === 'function' && typeof window.__inflate === 'function');
  }
  function blobToU8(blob) {
    return new Promise(function (res, rej) {
      var rd = new FileReader();
      rd.onload = function () { res(new Uint8Array(rd.result)); };
      rd.onerror = function () { rej(new Error('读取附件失败')); };
      rd.readAsArrayBuffer(blob);
    });
  }
  function safeName(s) {
    return String(s || '附件').replace(/[\\\/:*?"<>|\r\n\t]/g, '_').slice(0, 80) || '附件';
  }
  // 最小 zip 读取：只处理本项目自己打的包（store / deflate），够用即可
  function unzipStore(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    for (var i = u8.length - 22; i >= 0 && i >= u8.length - 66000; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 zip 文件');
    var count = dv.getUint16(eocd + 10, true);
    var cdOff = dv.getUint32(eocd + 16, true);
    var out = [], pos = cdOff;
    var dec = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8') : null;
    for (var n = 0; n < count; n++) {
      if (dv.getUint32(pos, true) !== 0x02014b50) throw new Error('zip 中央目录损坏');
      var method = dv.getUint16(pos + 10, true);
      var csize = dv.getUint32(pos + 20, true);
      var usize = dv.getUint32(pos + 24, true);
      var nlen = dv.getUint16(pos + 28, true);
      var elen = dv.getUint16(pos + 30, true);
      var clen = dv.getUint16(pos + 32, true);
      var loff = dv.getUint32(pos + 42, true);
      var rawName = u8.subarray(pos + 46, pos + 46 + nlen);
      var name = dec ? dec.decode(rawName) : String.fromCharCode.apply(null, rawName);
      // 本地头里的 name/extra 长度可能与中央目录不同，必须重新读
      var lnlen = dv.getUint16(loff + 26, true);
      var lelen = dv.getUint16(loff + 28, true);
      var dstart = loff + 30 + lnlen + lelen;
      var blob = u8.subarray(dstart, dstart + csize);
      if (method === 8) blob = window.__inflate(blob, usize);
      else if (method !== 0) throw new Error('不支持的压缩方式：' + method);
      out.push({ name: name, data: blob });
      pos += 46 + nlen + elen + clen;
    }
    return out;
  }
  function backupZip() {
    if (!zipAvail()) { toast('当前环境不支持打包，请改用 JSON 备份', 'err'); return; }
    toast('正在打包全部附件…', 'warn');
    collectAttachFiles(Infinity).then(function (r) {
      if (!r.files.length) {
        var b0 = new Blob([JSON.stringify(FB.exportData(), null, 2)], { type: 'application/json' });
        download(b0, '财务工作台备份_' + stamp() + '.json');
        toast('没有附件，已导出普通 JSON 备份');
        return;
      }
      return Promise.all(r.files.map(function (f) {
        // collectAttachFiles 把 blob 放在 b64 字段里（复用 JSON 备份的容器），这里两种都认
        var bl = f.b64 || f.blob;
        return blobToU8(bl).then(function (u8) { return { f: f, u8: u8 }; });
      })).then(function (items) {
        var entries = [{ name: 'data.json', data: JSON.stringify(FB.exportData()) }];
        items.forEach(function (it) {
          // 名字里带上原 id，恢复时才能把清单里的附件对上号
          entries.push({ name: 'files/' + it.f.id + '__' + safeName(it.f.name), data: it.u8 });
        });
        var zip = PPTX._zip(entries);
        download(new Blob([zip], { type: 'application/zip' }), '财务工作台备份_' + stamp() + '.zip');
        toast('备份包已生成（含 ' + items.length + ' 个附件，' + fmtSize(r.bytes) + '）');
      });
    }).catch(function (e) { toast('打包失败：' + e.message, 'err'); });
  }
  // 从 zip 恢复：data.json 覆盖数据，files/ 下的 blob 写回附件库并换成本账套前缀
  function restoreZip(file) {
    if (!zipAvail()) { toast('当前环境不支持解析 zip', 'err'); return Promise.reject(new Error('no zip')); }
    return file.arrayBuffer().then(function (buf) {
      var entries = unzipStore(new Uint8Array(buf));
      var dataEntry = null, fileEntries = [];
      entries.forEach(function (e) {
        if (e.name === 'data.json') dataEntry = e;
        else if (e.name.indexOf('files/') === 0) fileEntries.push(e);
      });
      if (!dataEntry) throw new Error('备份包里没有 data.json');
      var dec = (typeof TextDecoder !== 'undefined') ? new TextDecoder('utf-8') : null;
      var json = dec ? dec.decode(dataEntry.data) : String.fromCharCode.apply(null, dataEntry.data);
      FB.importData(JSON.parse(json));
      var map = {}, jobs = [];
      ST._newFiles = ST._newFiles || {};
      fileEntries.forEach(function (e) {
        var base = e.name.slice(6);
        var sep = base.indexOf('__');
        var oldId = sep > 0 ? base.slice(0, sep) : base;
        var nm = sep > 0 ? base.slice(sep + 2) : oldId;
        var nid = FB.newAttachId();
        map[oldId] = nid;
        ST._newFiles[nid] = 1;
        var blob = new Blob([e.data], { type: '' });
        jobs.push(idbPut({ id: nid, name: nm, type: '', size: e.data.length, blob: blob, at: new Date().toISOString() }));
      });
      return Promise.all(jobs).then(function () {
        FB.remapAttachIds(map);
        return { files: fileEntries.length, records: FB.allAttachIds().length };
      });
    });
  }

  /* ---------------- Excel ---------------- */
  function stamp() {
    var d = new Date();
    return d.getFullYear() + U.num(d.getMonth() + 1).padStart(2, '0') + ('0' + d.getDate()).slice(-2);
  }
  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function sheetName(name, used) {
    var n = String(name).replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 28) || 'Sheet';
    var base = n, i = 2;
    while (used.indexOf(n) >= 0) { n = base + '(' + i + ')'; i++; }
    used.push(n);
    return n;
  }
  function rowsForSheet(k, led) {
    var fs = FB.fields(k);
    var head = fs.map(function (f) { return f.label; });
    // P3：导出当前筛选（led=true 时用 filteredRows 而非全量 FB.records）
    var data = (led ? filteredRows() : FB.records(k).slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    })).map(function (r) {
      return fs.map(function (f) {
        var v = r[f.k];
        if (v === '' || v == null) return '';
        if (f.type === 'money' || f.type === 'number' || f.type === 'percent') return Math.round((( +v || 0)) * 100) / 100;
        return v;
      });
    });
    // 第一行是字段键（#date 这种），回导时按键匹配，列顺序变了也不会错位
    var keyRow = fs.map(function (f) { return '#' + f.k; });
    return [keyRow, head].concat(data);
  }
  // v92：全量/单模块导出也走同一套排版（列宽按字段类型、金额刷格式、表头行加筛选）。
  // 第 0 行是 #字段键（回导用），筛选区从第 1 行中文表头开始，别让人筛到键名上。
  function moduleSheet(m, led) {
    var aoa = rowsForSheet(m.k, led);
    var ws = XL().utils.aoa_to_sheet(aoa);
    var fs = FB.fields(m.k);
    ws['!cols'] = fs.map(function (f) {
      var wide = f.type === 'money' ? 15 : f.type === 'date' ? 12 : Math.max(10, String(f.label).length * 2 + 4);
      return { wch: wide };
    });
    var rg = XLSXRange(ws);
    if (rg && rg.e.r > 1) {
      ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 1, c: 0 }, e: { r: rg.e.r, c: rg.e.c } }) };
    }
    autoNumFmt(ws, aoa);
    return ws;
  }
  function buildWorkbook(which, led, withCover) {
    var X = XL();
    var wb = X.utils.book_new();
    var used = [];
    var mods = which === 'all' ? FB.modules() : [MOD[ST.mod]];
    var sheets = mods.map(function (m) {
      return { m: m, ws: moduleSheet(m, led) };
    });
    if (withCover) {
      var count = 0;
      mods.forEach(function (m) { count += FB.records(m.k).length; });
      var cv = X.utils.aoa_to_sheet(coverAoa({
        book: (FB.db.settings && FB.db.settings.bookName) || '财务工作台',
        title: which === 'all' ? '全量数据导出' : (FB.moduleName(ST.mod) + ' 明细导出'),
        period: ST.month, bookStart: (FB.db.meta && FB.db.meta.bookStart) || '',
        at: new Date().toISOString(), count: count, sheets: mods.length,
        note: '每个工作表第 1 行是字段键（#开头），第 2 行是中文表头，第 3 行起是数据 —— 改完可以直接用「导入 Excel」回导。'
      }));
      cv['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
      cv['!cols'] = [{ wch: 16 }, { wch: 40 }, { wch: 14 }, { wch: 14 }];
      X.utils.book_append_sheet(wb, cv, '封面');
      var tc = X.utils.aoa_to_sheet(tocAoa(mods.map(function (m) {
        return { name: FB.moduleName(m.k), desc: '共 ' + FB.records(m.k).length + ' 条（含历史全部月份）', rows: FB.records(m.k).length };
      })));
      tc['!cols'] = [{ wch: 6 }, { wch: 22 }, { wch: 44 }, { wch: 10 }];
      X.utils.book_append_sheet(wb, tc, '目录');
    }
    sheets.forEach(function (x) {
      X.utils.book_append_sheet(wb, x.ws, sheetName(FB.moduleName(x.m.k), used));
    });
    return wb;
  }
  function exportModule() {
    try {
      var wb = buildWorkbook('one', true, true);
      var name = FB.moduleName(ST.mod);
      writeXlsx(wb, name + '_' + ST.month + '.xlsx');
      toast('已导出「' + name + '」' + U.mLabel(ST.month) + ' 数据（带封面与字段说明）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function exportDetail() {
    var k = ST.mod;
    var fs = FB.visibleFields(k);
    var rows = filteredRows();
    var aoa = [fs.map(function (f) { return f.label; })];
    rows.forEach(function (r) {
      aoa.push(fs.map(function (f) {
        var v = r[f.k];
        if (v === '' || v == null) return '';
        if (f.type === 'money' || f.type === 'number' || f.type === 'percent') return Math.round((( +v || 0)) * 100) / 100;
        return v;
      }));
    });
    var wb = XL().utils.book_new();
    var ws = XL().utils.aoa_to_sheet(aoa);
    ws['!cols'] = fs.map(function (f) { return { wch: f.type === 'money' ? 15 : Math.max(10, String(f.label).length * 2 + 4) }; });
    // v92：明细表也加筛选 + 金额格式，拿到手直接能筛「本月哪个客户最大」
    var rgD = XLSXRange(ws);
    if (rgD && rgD.e.r > 1) ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rgD.e.r, c: rgD.e.c } }) };
    autoNumFmt(ws, aoa);
    XL().utils.book_append_sheet(wb, ws, sheetName(FB.moduleName(k) + '明细', []));
    try {
      writeXlsx(wb, FB.moduleName(k) + '_明细_' + ST.month + '.xlsx');
      toast('已导出 ' + rows.length + ' 条明细');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function exportAll() {
    try {
      var wb = buildWorkbook('all', false, true);
      writeXlsx(wb, '财务工作台_全量数据_' + ST.month + '.xlsx');
      toast('已导出全部模块（封面 + 目录 + 15 张数据表）');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  }
  function downloadTemplate() {
    var k = ST.mod;
    var fs = FB.fields(k);
    var head = fs.map(function (f) { return f.label; });
    var keyRow = fs.map(function (f) { return '#' + f.k; });
    var sample = fs.map(function (f) {
      if (f.type === 'date') return defDate();
      if (f.type === 'money') return 10000;
      if (f.type === 'number') return 1;
      if (f.type === 'percent') return 10;
      if (f.type === 'select') return FB.fieldOptions(k, f.k)[0] || '';
      if (f.k === 'title') return '示例：一条业务记录（可删除）';
      return '';
    });
    var wb = XL().utils.book_new();
    var ws = XL().utils.aoa_to_sheet([keyRow, head, sample]);
    ws['!cols'] = fs.map(function (f) { return { wch: f.type === 'money' ? 15 : 16 }; });
    XL().utils.book_append_sheet(wb, ws, sheetName(FB.moduleName(k), []));
    try {
      XL().writeFile(wb, FB.moduleName(k) + '_导入模板.xlsx');
      toast('模板已下载，按表头填写后导入');
    } catch (e) { toast('下载失败：' + e.message, 'err'); }
  }

  /* 下载模板：第一页是数据（字段键行 + 中文表头行），第二页是填写说明。
     字段键行（#date 这种）是回导时的定位依据，别删也别改列名。 */
  // v23：一次写多张表（对账单、差异清单、漏录清单都用它）
  // v30：成本差异下钻 —— 哪几条记录把这段差异拉开的，能拆的拆成价格/用量
  /* ---------- v36：部门下钻 / 留痕对比 / 留痕清单 ---------- */
  // 一个部门的数到底由哪些单据组成：预算项（按什么口径取数）+ 成本（按成本池）+ 费用（按类别）
  function openOwnerDrill(name, month) {
    var cur = month || ST.month;
    var d = FB.ownerDetail(name, cur);
    var pct = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
    var row = d.row;
    var budBody = d.budgetItems.length ? d.budgetItems.map(function (x) {
      var src = x.source === 'auto'
        ? '<span class="drill-b">自动 · ' + esc(x.rule || '可识别口径') + '</span>'
        : '<span class="drill-b dim">手填</span>';
      return '<tr><td>' + esc(x.dim || x.title) + '</td>' +
        '<td class="num">' + moneyFmt(x.budget) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.actual) + '</td>' +
        '<td class="num ' + (x.over ? 'neg' : '') + '">' + pct(x.rate) + '</td>' +
        '<td>' + src + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="dim">这个部门这个月没有下达预算 —— 只有支出没有预算，最容易失控</td></tr>';

    var costBody = d.costs.length ? d.costs.map(function (x) {
      return '<tr><td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td><span class="drill-b dim">' + esc(x.pool || '未分类') + '</span></td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num">' + (x.qty || '—') + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="dim">这个部门这个月没有成本记录</td></tr>';
    var poolBody = d.costByPool.length ? d.costByPool.map(function (g) {
      return '<tr><td>' + esc(g.name) + '</td><td class="num">' + g.count + '</td>' +
        '<td class="num">' + moneyFmt(g.amount) + '</td><td class="num">' + pct(g.share) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">—</td></tr>';

    var expBody = d.expenses.length ? d.expenses.map(function (x) {
      return '<tr><td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(x.title || '') + '</td>' +
        '<td><span class="drill-b dim">' + esc(x.cat || '未分类') + '</span></td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">这个部门这个月没有费用记录</td></tr>';
    var catBody = d.expByCat.length ? d.expByCat.map(function (g) {
      return '<tr><td>' + esc(g.name) + '</td><td class="num">' + g.count + '</td>' +
        '<td class="num">' + moneyFmt(g.amount) + '</td><td class="num">' + pct(g.share) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="dim">—</td></tr>';

    var trendBody = d.trend.map(function (t) {
      var on = (t.month === cur);
      return '<tr class="' + (on ? 'on' : '') + '" data-omonth="' + esc(t.month) + '" title="点这一行看这个月的明细">' +
        '<td>' + esc(U.mLabel(t.month)) + '</td>' +
        '<td class="num">' + (t.budget ? moneyFmt(t.budget) : '<span class="dim">未下达</span>') + '</td>' +
        '<td class="num">' + (t.budget ? moneyFmt(t.actual) : '<span class="dim">—</span>') + '</td>' +
        '<td class="num ' + (t.over ? 'neg' : '') + '">' + pct(t.rate) + '</td>' +
        '<td class="num">' + (t.cost ? moneyFmt(t.cost) : '—') + '</td>' +
        '<td class="num">' + (t.expense ? moneyFmt(t.expense) : '—') + '</td></tr>';
    }).join('');

    var mask2 = modal({
      eyebrow: '部门下钻',
      title: name + ' · ' + U.mLabel(cur),
      sub: '这个部门这个月的预算、成本、费用分别由哪些单据组成 · 单位：元',
      size: 'wide',
      body: '<div class="head-bar"><span class="head-k">负责人</span>' +
        '<input class="inp head-inp" id="odHead" maxlength="20" placeholder="填这个部门归谁管（可留空）" value="' + esc(d.head || '') + '">' +
        '<span class="head-hint">填了就记到账套上，责任预算表和这里都会显示；单人应用没有登录体系，靠这个知道找谁</span></div>' +
        '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>部门预算</span><b>' + (d.budget ? moneyFmt(d.budget) : '<span class="dim">未下达</span>') + '</b></div>' +
        '<div><span>预算口径实际</span><b class="' + (row && row.over ? 'neg' : '') + '">' + (d.budget ? moneyFmt(d.actual) + ' · ' + pct(d.rate) : '—') + '</b></div>' +
        '<div><span>部门支出合计</span><b>' + moneyFmt(d.spend) + '</b></div></div>' +
        '<div class="rpt-cash rpt-cash-3 drill-split">' +
        '<div><span>其中：部门成本</span><b>' + moneyFmt(d.costTotal) + '</b></div>' +
        '<div><span>其中：部门费用</span><b>' + moneyFmt(d.expTotal) + '</b></div>' +
        '<div><span>成本 − 预算口径实际</span><b class="dim">' + (d.budget ? moneyFmt(d.costTotal - d.actual) : '—') + '</b></div></div>' +

        '<div class="rpt-head rpt-head-2"><h3>预算项（按什么口径算的实际）</h3><span>' + d.budgetItems.length + ' 项</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>预算科目</th><th class="num">预算</th>' +
        '<th class="num">实际发生</th><th class="num">执行率</th><th>取数方式</th></tr></thead><tbody>' + budBody + '</tbody></table></div>' +

        '<div class="rpt-head rpt-head-2"><h3>成本明细 · 按成本池</h3><span>' + d.costs.length + ' 笔 / ' + moneyFmt(d.costTotal) + '</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>成本池</th><th class="num">笔数</th>' +
        '<th class="num">金额</th><th class="num">占比</th></tr></thead><tbody>' + poolBody + '</tbody></table></div>' +
        '<div class="preview-table drill-tbl"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>事项</th>' +
        '<th>成本池</th><th class="num">金额</th><th class="num">业务量</th></tr></thead><tbody>' + costBody + '</tbody></table></div>' +

        '<div class="rpt-head rpt-head-2"><h3>费用明细 · 按类别</h3><span>' + d.expenses.length + ' 笔 / ' + moneyFmt(d.expTotal) + '</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>费用类别</th><th class="num">笔数</th>' +
        '<th class="num">金额</th><th class="num">占比</th></tr></thead><tbody>' + catBody + '</tbody></table></div>' +
        '<div class="preview-table drill-tbl"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>事项</th>' +
        '<th>费用类别</th><th class="num">金额</th></tr></thead><tbody>' + expBody + '</tbody></table></div>' +

        '<div class="rpt-head rpt-head-2"><h3>这个部门近 6 个月</h3><span>点某一行，切到那个月看明细</span></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl drill-month"><thead><tr><th>月份</th><th class="num">预算</th>' +
        '<th class="num">预算口径实际</th><th class="num">执行率</th><th class="num">部门成本</th><th class="num">部门费用</th>' +
        '</tr></thead><tbody>' + trendBody + '</tbody></table></div>' +
        '<div class="rpt-note">' +
        '<b>预算口径实际 与 部门成本 差额那一格不算「浪费」</b>：前者是按预算项的取数口径算出来的（销售预算 = 营业收入，管理预算 = 管理费用），后者是这个部门实际归集的成本与费用，两者本来就不是同一个东西。' +
        '<br>「部门成本 − 预算口径实际」只是把两个口径摆在一起，看差多少，不做任何好坏判断。' +
        '<br>要看部门到底花了多少、花在哪：看<b>部门成本 / 部门费用</b>这两列和下面的明细。' +
        '</div>',
      footer: '<button class="btn ghost" id="odExport">导出这个部门</button><button class="btn ghost" data-close>关闭</button>'
    });
    var headInp = mask2.querySelector('#odHead');
    if (headInp) {
      var saveHead = function () {
        var v = headInp.value;
        if (v === (d.head || '')) return;
        FB.setOwnerHead(name, v);
        d.head = String(v || '').trim();
        toast(d.head ? ('已把「' + name + '」的负责人设为 ' + d.head) : ('已清空「' + name + '」的负责人'), d.head ? 'ok' : 'warn');
      };
      headInp.addEventListener('change', saveHead);
      headInp.addEventListener('blur', saveHead);
    }
    Array.prototype.forEach.call(mask2.querySelectorAll('tr[data-omonth]'), function (tr) {
      tr.addEventListener('click', function () {
        var m2 = tr.getAttribute('data-omonth');
        if (!m2 || m2 === cur) return;
        closeModal(mask2);
        openOwnerDrill(name, m2);
      });
    });
    var ex = mask2.querySelector('#odExport');
    ex.addEventListener('click', function () {
      var budAoa = [['预算科目', '预算', '实际发生', '执行率', '取数方式', '取数口径']];
      d.budgetItems.forEach(function (x) {
        budAoa.push([x.dim || x.title, x.budget, x.actual, x.rate == null ? '' : Math.round(x.rate * 1000) / 10,
          x.source === 'auto' ? '自动取数' : '手填', x.rule || '']);
      });
      var costAoa = [['日期', '事项', '成本池', '金额', '业务量']];
      d.costs.forEach(function (x) { costAoa.push([String(x.date || '').slice(0, 10), x.title, x.pool, x.amount, x.qty || '']); });
      var expAoa = [['日期', '事项', '费用类别', '金额']];
      d.expenses.forEach(function (x) { expAoa.push([String(x.date || '').slice(0, 10), x.title, x.cat, x.amount]); });
      var trAoa = [['月份', '预算', '预算口径实际', '执行率', '部门成本', '部门费用']];
      d.trend.forEach(function (t) {
        trAoa.push([t.month, t.budget, t.actual, t.rate == null ? '' : Math.round(t.rate * 1000) / 10, t.cost, t.expense]);
      });
      var sumAoa = [['部门', name], ['月份', cur], ['部门预算', d.budget], ['预算口径实际', d.actual],
        ['执行率%', d.rate == null ? '' : Math.round(d.rate * 1000) / 10],
        ['部门成本', d.costTotal], ['部门费用', d.expTotal], ['部门支出合计', d.spend]];
      saveSheets('部门下钻_' + name + '_' + cur + '.xlsx', [
        { name: '汇总', aoa: sumAoa, cols: [{ wch: 16 }, { wch: 18 }] },
        { name: '预算项', aoa: budAoa, cols: [{ wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 18 }] },
        { name: '成本明细', aoa: costAoa, cols: [{ wch: 12 }, { wch: 28 }, { wch: 14 }, { wch: 14 }, { wch: 10 }] },
        { name: '费用明细', aoa: expAoa, cols: [{ wch: 12 }, { wch: 28 }, { wch: 14 }, { wch: 14 }] },
        { name: '近6个月', aoa: trAoa, cols: [{ wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 14 }] }
      ]);
    });
  }

  // 留痕快照 vs 现在重算：留痕之后又动了账，差在哪几个部门
  // v37：预算调整记录（原定 → 调整后 → 实际）
  function openBudgetVersions(month) {
    var v = FB.budgetVersions(month || '');
    var pct = function (x) { return x == null ? '—' : U.num(x * 100, 1) + '%'; };
    var sgn = function (x) { return x == null ? '—' : (x > 0 ? '+' : '') + moneyFmt(x); };
    var body = v.list.length ? v.list.map(function (x) {
      var arrow = (x.rateOrig == null || x.rateCur == null) ? '' : (x.rateCur > x.rateOrig ? ' ↑' : (x.rateCur < x.rateOrig ? ' ↓' : ''));
      return '<tr data-bv="' + esc(x.id) + '" class="drill-owner">' +
        '<td><span class="own-name">' + esc(x.owner || '未指定部门') + ' · ' + esc(x.title) + '</span><span class="drill-i">›</span></td>' +
        '<td>' + esc(U.mLabel(x.month)) + '</td>' +
        '<td class="num">' + moneyFmt(x.orig) + '</td>' +
        '<td class="num strong">' + moneyFmt(x.current) + '</td>' +
        '<td class="num ' + (x.delta > 0 ? 'neg' : (x.delta < 0 ? 'ok' : 'dim')) + '">' + sgn(x.delta) + '</td>' +
        '<td class="num">' + x.count + ' 次</td>' +
        '<td class="num">' + moneyFmt(x.actual) + '</td>' +
        '<td class="num">' + pct(x.rateOrig) + '</td>' +
        '<td class="num ' + (x.rateCur != null && x.rateCur > 1.0001 ? 'neg' : '') + '">' + pct(x.rateCur) + arrow + '</td>' +
        '<td class="dim">' + esc(x.by || '—') + '</td>' +
        '<td class="dim">' + esc(String(x.lastAt || '').slice(0, 10)) + (x.note ? ' · ' + esc(x.note) : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="11" class="dim">还没有预算被调整过。改预算金额（编辑预算记录 → 预算金额）就会自动记一条，不用手工登记。</td></tr>';
    var mask2 = modal({
      eyebrow: '预算调整留痕',
      title: '预算被改过几次，改成了多少',
      sub: (month ? U.mLabel(month) : '全部账期') + ' · 原定 → 调整后 → 实际 · 单位：元',
      size: 'xwide',
      body: '<div class="snap-pick"><span class="snap-pick-t">操作人（改了预算会记下是谁改的，多人共用一台机器时有用）</span>' +
        '<input class="inp" id="bvOp" value="' + esc(FB.operatorName()) + '" placeholder="比如 张三 / 财务部" maxlength="20" style="flex:0 0 200px">' +
        '<button class="btn sm ghost" id="bvOpSave">保存操作人</button></div>' +
        '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>调整过的预算项</span><b>' + v.count + ' 个</b></div>' +
        '<div><span>累计调整（上调 ' + sgn(v.up) + ' / 下调 ' + sgn(v.down) + '）</span><b class="' + (v.net > 0 ? 'neg' : (v.net < 0 ? 'ok' : 'dim')) + '">' + sgn(v.net) + '</b></div>' +
        '<div><span>按原定超支 / 按调整后超支</span><b>' + v.overOrig + ' 个 / ' + v.overCur + ' 个</b></div></div>' +
        '<div class="preview-table bv-wrap"><table class="rpt drill-tbl bv-tbl"><thead><tr><th>责任部门 · 科目</th><th>账期</th>' +
        '<th class="num">原定预算</th><th class="num">现在预算</th><th class="num">调整</th><th class="num">次数</th>' +
        '<th class="num">实际发生</th><th class="num">相对原定</th><th class="num">相对调整后</th><th>操作人</th><th>最近一次</th></tr></thead>' +
        '<tbody>' + body + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td>合计</td><td>' + v.count + ' 项</td>' +
        '<td class="num">' + moneyFmt(v.totalOrig) + '</td><td class="num">' + moneyFmt(v.totalCur) + '</td>' +
        '<td class="num">' + sgn(v.net) + '</td><td class="num">—</td><td class="num">—</td>' +
        '<td class="num">—</td><td class="num">—</td><td></td><td></td></tr></tfoot></table></div>' +
        '<div class="rpt-note">' +
        '这张表回答的是：<b>是我们超支了，还是预算被砍过</b>。' +
        '<br>「相对原定」是拿最初下达的预算算执行率，「相对调整后」是拿现在的预算算——<b>两个数差很多的时候，别急着说超支</b>，先看中间那条调整。' +
        '<br>调整记录是<b>自动</b>的：改预算记录的「预算金额」时系统自己记一条，撤销（Ctrl+Z）会把这条记录一起退回去。原因可以事后补——点某一行，在明细里填。' +
        '<br><b>操作人</b>是单机应用的折中：没有登录体系，就在上面填一个名字，之后每次改预算都记到这条记录上（老记录留空是正常的）。' +
        '</div>',
      footer: '<button class="btn ghost" id="bvExport">导出调整记录</button><button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('tr[data-bv]'), function (tr) {
      tr.addEventListener('click', function () { openBudgetHist(tr.getAttribute('data-bv')); });
    });
    var opInp = mask2.querySelector('#bvOp'), opBtn = mask2.querySelector('#bvOpSave');
    if (opBtn) opBtn.addEventListener('click', function () {
      var nv = FB.setOperator(opInp ? opInp.value : '');
      toast(nv ? '操作人已设为「' + nv + '」，之后改预算会记到这条记录上' : '已清空操作人（之后改预算不记名字）', 'ok');
    });
    var bx = mask2.querySelector('#bvExport');
    if (bx) bx.addEventListener('click', function () {
      var aoa = [['责任部门', '预算科目', '账期', '原定预算', '现在预算', '调整额', '调整次数', '实际发生', '相对原定%', '相对调整后%', '操作人', '最近调整', '原因']];
      v.list.forEach(function (x) {
        aoa.push([x.owner || '未指定部门', x.title, x.month, x.orig, x.current, x.delta, x.count, x.actual,
          x.rateOrig == null ? '' : Math.round(x.rateOrig * 1000) / 10,
          x.rateCur == null ? '' : Math.round(x.rateCur * 1000) / 10,
          x.by || '', String(x.lastAt || '').slice(0, 16).replace('T', ' '), x.note || '']);
      });
      aoa.push([]);
      aoa.push(['合计', '', '', v.totalOrig, v.totalCur, v.net, '', '', '', '', '', '', '']);
      saveSheets('预算调整记录_' + (month || '全部') + '.xlsx', [{ name: '调整记录', aoa: aoa, cols: [{ wch: 18 }, { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 18 }, { wch: 24 }] }]);
    });
  }
  // 某条预算的调整明细（可补原因）
  function openBudgetHist(id) {
    var all = FB.budgetVersions('');
    var x = all.list.filter(function (y) { return y.id === id; })[0];
    if (!x) { toast('这条预算没有调整记录', 'warn'); return; }
    var body = x.hist.map(function (h, i) {
      var d37 = (+h.to || 0) - (+h.from || 0);
      var lastOne = (i === x.hist.length - 1);
      return '<tr><td>' + esc(String(h.at || '').slice(0, 16).replace('T', ' ')) + '</td>' +
        '<td>' + esc(h.by || '—') + '</td>' +
        '<td class="num">' + moneyFmt(+h.from || 0) + '</td>' +
        '<td class="num strong">' + moneyFmt(+h.to || 0) + '</td>' +
        '<td class="num ' + (d37 > 0 ? 'neg' : (d37 < 0 ? 'ok' : 'dim')) + '">' + ((d37 > 0 ? '+' : '') + moneyFmt(d37)) + '</td>' +
        '<td>' + (lastOne
          ? '<input class="inp bv-note" data-bvnote="' + esc(id) + '" value="' + esc(h.note || '') + '" placeholder="填一句原因（可空）" maxlength="200">'
          : esc(h.note || '—')) + '</td></tr>';
    }).join('');
    var mask2 = modal({
      eyebrow: '预算调整明细',
      title: (x.owner || '未指定部门') + ' · ' + x.title,
      sub: U.mLabel(x.month) + ' · 原定 ' + moneyFmt(x.orig) + ' → 现在 ' + moneyFmt(x.current) + ' · 实际发生 ' + moneyFmt(x.actual),
      size: 'wide',
      body: '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>调整时间</th><th>操作人</th>' +
        '<th class="num">原预算</th><th class="num">改成</th><th class="num">变动</th><th>原因</th></tr></thead>' +
        '<tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note">只有最近一次的原因可以在这里补填（改完失焦即保存）。更早的记录留空是正常的——系统只保证数字有痕迹。' +
        '<br>撤销（Ctrl+Z）会连调整记录一起退回去，不会出现「数字回去了、记录还在」。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('[data-bvnote]'), function (inp) {
      inp.addEventListener('change', function () {
        var ok37 = FB.budgetVersionNote(inp.getAttribute('data-bvnote'), inp.value);
        toast(ok37 ? '原因已保存' : '保存失败', ok37 ? 'ok' : 'err');
      });
    });
  }

  function openOwnerSnapDiff(month) {
    var d = FB.ownerSnapDiff(month);
    if (!d) { toast('这个期间还没有留痕，没法对比', 'warn'); return; }
    var pct = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
    var sgn = function (v) { return v == null ? '—' : (v > 0 ? '+' : '') + moneyFmt(v); };
    var stCls = { '变了': 'warn', '新增': 'ok', '已消失': 'neg', '没变': 'dim' };
    var body = d.rows.length ? d.rows.map(function (x) {
      return '<tr><td>' + esc(x.name) + '</td>' +
        '<td><span class="drill-b ' + (stCls[x.status] === 'dim' ? 'dim' : '') + '">' + esc(x.status) + '</span></td>' +
        '<td class="num">' + (x.budgetS == null ? '—' : moneyFmt(x.budgetS)) + '</td>' +
        '<td class="num">' + (x.budgetL == null ? '—' : moneyFmt(x.budgetL)) + '</td>' +
        '<td class="num">' + (x.actualS == null ? '—' : moneyFmt(x.actualS)) + '</td>' +
        '<td class="num strong">' + (x.actualL == null ? '—' : moneyFmt(x.actualL)) + '</td>' +
        '<td class="num ' + (x.deltaActual == null ? 'dim' : (x.deltaActual > 0 ? 'neg' : (x.deltaActual < 0 ? 'ok' : 'dim'))) + '">' +
        (x.deltaActual == null ? '—' : sgn(x.deltaActual)) + '</td></tr>';
    }).join('') : '<tr><td colspan="7" class="dim">留痕之后没有动过账，两份数完全一致</td></tr>';
    var mask2 = modal({
      eyebrow: '留痕对比',
      title: '留痕时的数 · 现在的数',
      sub: snapLabel(month) + ' · 留痕于 ' + String(d.snapAt || '').slice(0, 16).replace('T', ' ') + ' · 单位：元',
      size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>留痕时执行率</span><b>' + pct(d.snapRate) + '</b></div>' +
        '<div><span>现在重算执行率</span><b class="' + (d.liveRate != null && d.snapRate != null && d.liveRate > d.snapRate ? 'neg' : '') + '">' + pct(d.liveRate) + '</b></div>' +
        '<div><span>实际发生差额</span><b class="' + (d.deltaActual > 0 ? 'neg' : (d.deltaActual < 0 ? 'ok' : 'dim')) + '">' + sgn(d.deltaActual) + '</b></div></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>责任部门</th><th>状态</th>' +
        '<th class="num">留痕时预算</th><th class="num">现在预算</th><th class="num">留痕时实际</th><th class="num">现在实际</th>' +
        '<th class="num">实际差额</th></tr></thead><tbody>' + body + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td>合计</td><td>' + (d.changed ? d.changed + ' 个部门有变化' : '无变化') + '</td>' +
        '<td class="num">' + moneyFmt(d.snapBudget) + '</td><td class="num">' + moneyFmt(d.liveBudget) + '</td>' +
        '<td class="num">' + moneyFmt(d.snapActual) + '</td><td class="num">' + moneyFmt(d.liveActual) + '</td>' +
        '<td class="num">' + sgn(d.deltaActual) + '</td></tr></tfoot></table></div>' +
        '<div class="rpt-note">' +
        '这张表回答的是：<b>留痕之后，这个月的账又被改了哪些</b>。' +
        '<br>「变了」= 预算或实际跟留痕时不一样了；「新增」= 留痕时没有这个部门（比如新下达了预算）；「已消失」= 留痕时的部门现在一条记录都没有了。' +
        '<br><b>月报上印出去的数字以「留痕时」为准</b>，现在的数只是告诉你后来改了什么。要按新数印，就点「用当前数据重新留痕」，那一版的旧数会被覆盖。' +
        '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  // v38：留痕的 key 可能是单月（2026-08）也可能是区间（2026-07~2026-09）
  function snapLabel(key) {
    var t = String(key || '');
    if (t.indexOf('~') < 0) return U.mLabel(t);
    var q = t.split('~');
    return U.mLabel(q[0]) + ' → ' + U.mLabel(q[1]);
  }
  function snapShort(key) {
    var t = String(key || '');
    if (t.indexOf('~') < 0) return U.mLabel(t).replace(/^\d{4}年/, '');
    var q = t.split('~');
    return U.mLabel(q[0]).replace(/^\d{4}年/, '') + '→' + U.mLabel(q[1]).replace(/^\d{4}年/, '');
  }

  // v37：两个月留痕并排比（快照 vs 快照）
  function openOwnerSnapCompare(a, b) {
    var d = FB.ownerSnapCompare(a, b);
    if (!d.ok) { toast('两个月都得先留痕才能对比', 'warn'); return; }
    var pct = function (x) { return x == null ? '—' : U.num(x * 100, 1) + '%'; };
    var sgn = function (x) { return x == null ? '—' : (x > 0 ? '+' : '') + moneyFmt(x); };
    var stCls = { '共同': 'dim', '仅 A': 'warn', '仅 B': 'ok' };
    var mA = snapShort(d.monthA), mB = snapShort(d.monthB);
    var body = d.rows.map(function (x) {
      return '<tr><td>' + esc(x.name) + '</td>' +
        '<td><span class="drill-b ' + (stCls[x.status] === 'dim' ? 'dim' : '') + '">' + esc(x.status) + '</span></td>' +
        '<td class="num">' + (x.budgetA == null ? '—' : moneyFmt(x.budgetA)) + '</td>' +
        '<td class="num">' + (x.budgetB == null ? '—' : moneyFmt(x.budgetB)) + '</td>' +
        '<td class="num">' + (x.deltaBudget == null ? '—' : sgn(x.deltaBudget)) + '</td>' +
        '<td class="num">' + (x.actualA == null ? '—' : moneyFmt(x.actualA)) + '</td>' +
        '<td class="num strong">' + (x.actualB == null ? '—' : moneyFmt(x.actualB)) + '</td>' +
        '<td class="num ' + (x.deltaActual == null ? 'dim' : (x.deltaActual > 0 ? 'neg' : (x.deltaActual < 0 ? 'ok' : 'dim'))) + '">' +
        (x.deltaActual == null ? '—' : sgn(x.deltaActual)) + '</td>' +
        '<td class="num">' + pct(x.rateA) + ' <span class="dim">→</span> <span class="' + (x.rateB != null && x.rateB > 1.0001 ? 'neg' : '') + '">' + pct(x.rateB) + '</span>' +
        (x.deltaRate == null ? '' : ' <span class="' + (x.deltaRate > 0 ? 'neg' : (x.deltaRate < 0 ? 'ok' : 'dim')) + '">(' + (x.deltaRate > 0 ? '+' : '') + U.num(x.deltaRate * 100, 1) + 'pt)</span>') + '</td></tr>';
    }).join('');
    var mask2 = modal({
      eyebrow: '两份留痕并排比',
      title: snapLabel(d.monthA) + ' → ' + snapLabel(d.monthB),
      sub: '两份快照都是留痕那一刻的数，不会被后来的补单改掉 · 单位：元',
      size: 'xwide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>整体执行率</span><b>' + pct(d.rateA) + ' → ' + pct(d.rateB) +
        (d.deltaRate == null ? '' : '（' + (d.deltaRate > 0 ? '+' : '') + U.num(d.deltaRate * 100, 1) + 'pt）') + '</b></div>' +
        '<div><span>实际发生</span><b>' + moneyFmt(d.actualA) + ' → ' + moneyFmt(d.actualB) + '</b></div>' +
        '<div><span>部门预算</span><b>' + moneyFmt(d.budgetA) + ' → ' + moneyFmt(d.budgetB) + '</b></div></div>' +
        '<div class="preview-table cmp37"><table class="rpt drill-tbl"><thead><tr><th>责任部门</th><th>状态</th>' +
        '<th class="num">' + mA + ' 预算</th><th class="num">' + mB + ' 预算</th><th class="num">预算差</th>' +
        '<th class="num">' + mA + ' 实际</th><th class="num">' + mB + ' 实际</th><th class="num">实际差</th>' +
        '<th class="num">执行率（' + mA + ' → ' + mB + '）</th></tr></thead>' +
        '<tbody>' + body + '</tbody>' +
        '<tfoot><tr class="rpt-total"><td>合计</td><td>' + d.common + ' 个共同 · ' + d.onlyA + ' 个仅 A · ' + d.onlyB + ' 个仅 B</td>' +
        '<td class="num">' + moneyFmt(d.budgetA) + '</td><td class="num">' + moneyFmt(d.budgetB) + '</td>' +
        '<td class="num">' + sgn(d.deltaBudget) + '</td>' +
        '<td class="num">' + moneyFmt(d.actualA) + '</td><td class="num">' + moneyFmt(d.actualB) + '</td>' +
        '<td class="num">' + sgn(d.deltaActual) + '</td>' +
        '<td class="num">' + pct(d.rateA) + ' → ' + pct(d.rateB) +
        (d.deltaRate == null ? '' : ' (' + (d.deltaRate > 0 ? '+' : '') + U.num(d.deltaRate * 100, 1) + 'pt)') + '</td></tr></tfoot></table></div>' +
        '<div class="rpt-note">' +
        '「仅 A」= 这个部门只在前一个月有预算；「仅 B」= 后一个月才下达的。' +
        '<br>两个月的执行率本来就会因为季节、订单节奏不一样，<b>单看一涨一跌不说明问题</b>——要看是不是同一个部门连着两三个月往同一个方向走（那个用「部门趋势（近 6 个月）」看更准）。' +
        '<br>这里比的都是<b>留痕时</b>的数：A 留痕于 ' + esc(String(d.atA || '').slice(0, 16).replace('T', ' ')) + '，B 留痕于 ' + esc(String(d.atB || '').slice(0, 16).replace('T', ' ')) + '。' +
        '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  // 所有月份的留痕清单
  function openOwnerSnapList() {
    var list = FB.ownerSnapList();
    var pct = function (v) { return v == null ? '—' : U.num(v * 100, 1) + '%'; };
    var body = list.length ? list.map(function (x) {
      return '<tr><td class="col-check"><input type="checkbox" data-snapck="' + esc(x.key) + '" title="选中两份可以并排比"></td>' +
        '<td>' + esc(snapLabel(x.key)) +
        (x.range ? ' <span class="drill-b">区间</span>' : '') + '</td>' +
        '<td>' + esc(String(x.at || '').slice(0, 16).replace('T', ' ')) +
        (x.operator ? ' <span class="dim">· ' + esc(x.operator) + '</span>' : '') + '</td>' +
        '<td>' + (x.by === 'close' ? '<span class="drill-b">关账自动</span>' : '<span class="drill-b dim">手动</span>') + '</td>' +
        '<td class="num">' + x.count + '</td>' +
        '<td class="num">' + moneyFmt(x.totalBudget) + '</td>' +
        '<td class="num">' + moneyFmt(x.totalActual) + '</td>' +
        '<td class="num ' + (x.rate != null && x.rate > 1 ? 'neg' : '') + '">' + pct(x.rate) + '</td>' +
        '<td class="num">' + (x.overCount || 0) + '</td>' +
        '<td><button class="btn sm ghost" data-snapdiff="' + esc(x.key) + '">对比当前</button>' +
        '<button class="btn sm ghost" data-snapdel="' + esc(x.key) + '">删除</button></td></tr>';
    }).join('') : '<tr><td colspan="10" class="dim">还没有任何留痕。去「报表 → 预算执行」，把期间切到某个月（或某个季度/年度），点「留痕这个月 / 这个区间」。</td></tr>';
    var mask2 = modal({
      eyebrow: '责任预算留痕',
      title: '已留痕的期间',
      sub: '单月、季度、年度都可以各存一份快照，之后补单改数不会动它 · 单位：元',
      size: 'xwide',
      body: '<div class="snap-pick"><span class="snap-pick-t">勾两份可以并排比（7 月留痕 vs 8 月留痕、本季 vs 上季都行）</span>' +
        '<button class="btn sm ghost" id="snapCmp" disabled>对比选中的两份</button></div>' +
        '<div class="preview-table cmp37"><table class="rpt drill-tbl"><thead><tr><th class="col-check">选</th><th>账期</th><th>留痕时间</th><th>方式</th>' +
        '<th class="num">部门数</th><th class="num">预算合计</th><th class="num">实际合计</th><th class="num">执行率</th>' +
        '<th class="num">超支部门</th><th>操作</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note">关账（月结向导最后一步）会<b>自动</b>给这个月留一份痕——因为关账之后补单会被拦住，那一刻的数就是账上的最终数。' +
        '<br>已经有留痕的月份，关账不会覆盖它（手动留的时点可能更早，留着才有对比意义）。' +
        '<br>「对比当前」看留痕之后改了什么；<b>勾两份点上面的按钮</b>，看两个期间的部门环比；「删除」之后那个期间回到按当前数据实时计算。' +
        '<br>季度 / 年度累计也能留痕：把报表期间切到「本季 / 本年」，点「留痕这个区间」，累计数就固化了（区间留痕的预算基数 = 月度预算 × 期间自然月数）。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    var ck37 = Array.prototype.slice.call(mask2.querySelectorAll('[data-snapck]'));
    var cmpBtn37 = mask2.querySelector('#snapCmp');
    function refreshCmp37() {
      var picked = ck37.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-snapck'); });
      if (picked.length > 2) {
        // 最多两个月：点第三个时把最早选的那个退掉
        var drop = picked.shift();
        ck37.forEach(function (c) { if (c.getAttribute('data-snapck') === drop) c.checked = false; });
        picked = ck37.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-snapck'); });
      }
      if (cmpBtn37) {
        cmpBtn37.disabled = picked.length !== 2;
        var ps = picked.slice().sort();
        cmpBtn37.textContent = picked.length === 2
          ? '对比 ' + snapShort(ps[0]) + ' → ' + snapShort(ps[1])
          : '对比选中的两份（已选 ' + picked.length + '）';
      }
    }
    ck37.forEach(function (c) { c.addEventListener('change', refreshCmp37); });
    refreshCmp37();
    if (cmpBtn37) cmpBtn37.addEventListener('click', function () {
      var picked = ck37.filter(function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-snapck'); });
      if (picked.length !== 2) return;
      picked.sort();
      openOwnerSnapCompare(picked[0], picked[1]);
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('[data-snapdiff]'), function (b2) {
      b2.addEventListener('click', function () { openOwnerSnapDiff(b2.getAttribute('data-snapdiff')); });
    });
    Array.prototype.forEach.call(mask2.querySelectorAll('[data-snapdel]'), function (b2) {
      b2.addEventListener('click', function () {
        var m2 = b2.getAttribute('data-snapdel');
        if (!window.confirm('删除 ' + U.mLabel(m2) + ' 的留痕？这个月会回到按当前数据实时计算。')) return;
        FB.ownerSnapDel(m2);
        toast('已删除 ' + U.mLabel(m2) + ' 的留痕', 'warn');
        closeModal(mask2);
        openOwnerSnapList();
      });
    });
  }

  function openCostDrill(prc, segKey) {
    var d = (prc.from === prc.to) ? FB.costStdDetail(prc.to, segKey) : FB.costStdDetailRange(prc.from, prc.to, segKey);
    var segName = { material: '直接材料', labor: '直接人工', overhead: '制造费用', all: '全部成本' }[segKey] || '全部成本';
    var sgn = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
    var cls = function (v) { return v == null ? 'dim' : (Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down')); };
    var body = '';
    if (!d.rows.length) {
      body = '<div class="empty-cell">' + esc(prc.label) + ' 没有「' + esc(segName) + '」的成本记录。</div>';
    } else {
      body = d.rows.map(function (x) {
        var bTxt = x.basis === 'price-qty' ? '<span class="drill-b">价格+用量</span>'
          : x.basis === 'price' ? '<span class="drill-b">仅价格</span>'
            : x.basis === 'unit' ? '<span class="drill-b dim">合成标准</span>'
              : '<span class="drill-b dim">无标准</span>';
        return '<tr>' +
          '<td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
          '<td>' + esc(x.title || '') + (x.party ? '<span class="dim"> · ' + esc(x.party) + '</span>' : '') + '</td>' +
          '<td class="num">' + moneyFmt(x.amount) + '</td>' +
          '<td class="num">' + (x.qty || '—') + '</td>' +
          '<td class="num">' + (x.std == null ? '<span class="dim">—</span>' : moneyFmt(x.std)) + '</td>' +
          '<td class="num ' + cls(x.variance) + '">' + (x.variance == null ? '—' : sgn(x.variance)) + '</td>' +
          '<td class="num ' + cls(x.priceVar) + '">' + (x.priceVar == null ? '—' : sgn(x.priceVar)) + '</td>' +
          '<td class="num ' + cls(x.qtyVar) + '">' + (x.qtyVar == null ? '—' : sgn(x.qtyVar)) + '</td>' +
          '<td>' + bTxt + (x.fromMaterial ? '<span class="drill-b mat" title="标准值由「物料标准表」按物料名带出">物料表</span>' : '') + '</td></tr>';
      }).join('');
    }
    var canSplit = (d.priceVar || d.qtyVar);
    var matRows = d.rows.filter(function (x) { return x.fromMaterial; }).length;
    var mask2 = modal({
      eyebrow: '成本差异下钻',
      title: segName + ' · ' + prc.label,
      sub: '按记录列出差异来源；有标准单价与标准用量的记录会拆成价格差异与用量差异',
      size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>实际成本</span><b>' + moneyFmt(d.amount) + '</b></div>' +
        '<div><span>标准成本</span><b>' + (d.standard ? moneyFmt(d.standard) : '未设标准') + '</b></div>' +
        '<div><span>差异合计</span><b class="' + cls(d.variance) + '">' + (d.standard ? sgn(d.variance) : '—') + '</b></div></div>' +
        '<div class="rpt-cash rpt-cash-3 drill-split">' +
        '<div><span>其中：价格差异</span><b class="' + cls(d.priceVar) + '">' + (canSplit ? sgn(d.priceVar) : '—') + '</b></div>' +
        '<div><span>其中：用量差异</span><b class="' + cls(d.qtyVar) + '">' + (canSplit ? sgn(d.qtyVar) : '—') + '</b></div>' +
        '<div><span>还差多少没拆</span><b>' + moneyFmt((d.variance || 0) - (d.priceVar || 0) - (d.qtyVar || 0)) + '</b></div></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr>' +
        '<th>日期</th><th>事项</th><th class="num">实际金额</th><th class="num">实际用量</th><th class="num">标准金额</th>' +
        '<th class="num">差异</th><th class="num">价格差异</th><th class="num">用量差异</th><th>拆分口径</th>' +
        '</tr></thead><tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note">' +
        '<b>价格差异</b> =（实际单价 − 标准单价）× 实际用量，看采购价买贵了还是买便宜了。' +
        '<br><b>用量差异</b> =（实际用量 − 标准用量）× 标准单价，看料工费花多了还是少了。' +
        (canSplit ? '' : '<br><b>这批记录都只填了「单位标准成本」，没有标准单价/标准用量，所以拆不出价格与用量</b>——去「字段配置」把这两个字段打开并填写，就能拆细。') +
        '<br>两项相加不等于整条差异时，剩下的那部分来自「只填了单位标准成本、没填标准单价/标准用量」的记录——这种记录只能整体比，硬拆会得出假数，所以标成「合成标准」不拆。' +
        (d.noStd ? '<br><b>另有 ' + d.noStd + ' 条记录没设任何标准</b>，只显示实际，不参与差异。' : '') +
        (matRows ? '<br>其中 <b>' + matRows + '</b> 条的标准单价/用量由「物料标准表」按物料名自动带出（标着「物料表」），改标准值去成本页工具栏「物料标准表」。' : '') +
        '</div>',
      footer: '<button class="btn ghost" id="cdExport">导出这张表</button><button class="btn ghost" data-close>关闭</button>'
    });
    var ex = mask2.querySelector('#cdExport');
    ex.addEventListener('click', function () {
      var aoa = [['日期', '事项', '往来/部门', '实际金额', '实际用量', '标准金额', '差异', '价格差异', '用量差异', '拆分口径']];
      d.rows.forEach(function (x) {
        aoa.push([String(x.date || '').slice(0, 10), x.title || '', x.party || '', x.amount, x.qty || '',
          x.std == null ? '' : x.std, x.variance == null ? '' : x.variance,
          x.priceVar == null ? '' : x.priceVar, x.qtyVar == null ? '' : x.qtyVar,
          x.basis === 'price-qty' ? '价格+用量' : x.basis === 'price' ? '仅价格' : x.basis === 'unit' ? '合成标准' : '无标准']);
      });
      aoa.push([]);
      aoa.push(['合计', '', '', d.amount, '', d.standard, d.variance, d.priceVar, d.qtyVar, '']);
      saveSheets('成本差异下钻_' + segName + '_' + (prc.from === prc.to ? prc.from : prc.from + '至' + prc.to) + '.xlsx',
        [{ name: '差异下钻', aoa: aoa, cols: [{ wch: 11 }, { wch: 30 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }] }]);
      toast('已导出差异下钻表');
    });
  }

  // v32：按物料下钻 —— 这个物料底下的成本记录
  function openMaterialDrill(prc, name, ids) {
    var idSet = {};
    (ids || []).forEach(function (i) { idSet[i] = 1; });
    var d = (prc.from === prc.to) ? FB.costStdDetail(prc.to) : FB.costStdDetailRange(prc.from, prc.to);
    var rows = d.rows.filter(function (x) { return idSet[x.id]; });
    var sgn = function (v) { return (v > 0 ? '+' : '') + moneyFmt(v); };
    var cls = function (v) { return v == null ? 'dim' : (Math.abs(v) < 0.5 ? 'dim' : (v > 0 ? 'up' : 'down')); };
    var body = rows.length ? rows.map(function (x) {
      var bTxt = x.basis === 'price-qty' ? '<span class="drill-b">价格+用量</span>'
        : x.basis === 'price' ? '<span class="drill-b">仅价格</span>'
          : x.basis === 'unit' ? '<span class="drill-b dim">合成标准</span>'
            : '<span class="drill-b dim">无标准</span>';
      return '<tr><td>' + esc(String(x.date || '').slice(0, 10)) + '</td>' +
        '<td>' + esc(x.title || '') + (x.party ? '<span class="dim"> · ' + esc(x.party) + '</span>' : '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td><td class="num">' + (x.qty || '—') + '</td>' +
        '<td class="num">' + moneyFmt(x.actualPrice) + '</td>' +
        '<td class="num">' + (x.stdPrice || '—') + '</td><td class="num">' + (x.stdQty || '—') + '</td>' +
        '<td class="num">' + (x.std == null ? '<span class="dim">—</span>' : moneyFmt(x.std)) + '</td>' +
        '<td class="num ' + cls(x.variance) + '">' + (x.variance == null ? '—' : sgn(x.variance)) + '</td>' +
        '<td class="num ' + cls(x.priceVar) + '">' + (x.priceVar == null ? '—' : sgn(x.priceVar)) + '</td>' +
        '<td class="num ' + cls(x.qtyVar) + '">' + (x.qtyVar == null ? '—' : sgn(x.qtyVar)) + '</td>' +
        '<td>' + bTxt + '</td></tr>';
    }).join('') : '<tr><td colspan="12" class="empty-cell">这个物料下没有可显示的成本记录。</td></tr>';
    var sumAmt = rows.reduce(function (a, x) { return a + (x.amount || 0); }, 0);
    var sumStd = rows.reduce(function (a, x) { return a + (x.std == null ? 0 : x.std); }, 0);
    var sumVar = rows.reduce(function (a, x) { return a + (x.variance == null ? 0 : x.variance); }, 0);
    var sumPv = rows.reduce(function (a, x) { return a + (x.priceVar == null ? 0 : x.priceVar); }, 0);
    var sumQv = rows.reduce(function (a, x) { return a + (x.qtyVar == null ? 0 : x.qtyVar); }, 0);
    var hasStd = rows.some(function (x) { return x.std != null; });
    var canSplit = rows.some(function (x) { return x.priceVar != null; });
    var m = modal({
      eyebrow: '按物料 · 差异下钻',
      title: name + ' · ' + prc.label,
      sub: '这个物料下的成本记录；拆得出价格差异与用量差异的会分开列',
      size: 'wide',
      body: '<div class="rpt-cash rpt-cash-3">' +
        '<div><span>实际金额</span><b>' + moneyFmt(sumAmt) + '</b></div>' +
        '<div><span>标准金额</span><b>' + (hasStd ? moneyFmt(sumStd) : '未设标准') + '</b></div>' +
        '<div><span>差异合计</span><b class="' + cls(hasStd ? sumVar : null) + '">' + (hasStd ? sgn(sumVar) : '—') + '</b></div></div>' +
        '<div class="rpt-cash rpt-cash-2 drill-split">' +
        '<div><span>其中：价格差异</span><b class="' + cls(canSplit ? sumPv : null) + '">' + (canSplit ? sgn(sumPv) : '—') + '</b></div>' +
        '<div><span>其中：用量差异</span><b class="' + cls(canSplit ? sumQv : null) + '">' + (canSplit ? sgn(sumQv) : '—') + '</b></div></div>' +
        '<div class="preview-table"><table class="rpt drill-tbl"><thead><tr><th>日期</th><th>事项</th><th class="num">实际金额</th><th class="num">实际用量</th>' +
        '<th class="num">实际单价</th><th class="num">标准单价</th><th class="num">标准用量</th><th class="num">标准金额</th>' +
        '<th class="num">差异</th><th class="num">价格差异</th><th class="num">用量差异</th><th>拆分口径</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
        '<div class="rpt-note"><b>价格差异</b> =（实际单价 − 标准单价）× 实际用量；<b>用量差异</b> =（实际用量 − 标准用量）× 标准单价。' +
        (canSplit ? '' : '<br><b>这些记录只填了「单位标准成本」，没有标准单价/标准用量，所以拆不出价格与用量</b>。') +
        '<br>标准值可以在成本页工具栏「物料标准表」里一次维护、长期复用。</div>',
      footer: '<button class="btn ghost" id="mdExport">导出这张表</button><button class="btn ghost" data-close>关闭</button>'
    });
    var ex = m.querySelector('#mdExport');
    ex.addEventListener('click', function () {
      var aoa = [['日期', '事项', '实际金额', '实际用量', '实际单价', '标准单价', '标准用量', '标准金额', '差异', '价格差异', '用量差异', '拆分口径']];
      rows.forEach(function (x) {
        aoa.push([String(x.date || '').slice(0, 10), x.title || '', x.amount, x.qty || '', x.actualPrice || '',
          x.stdPrice || '', x.stdQty || '', x.std == null ? '' : x.std, x.variance == null ? '' : x.variance,
          x.priceVar == null ? '' : x.priceVar, x.qtyVar == null ? '' : x.qtyVar,
          x.basis === 'price-qty' ? '价格+用量' : x.basis === 'price' ? '仅价格' : x.basis === 'unit' ? '合成标准' : '无标准']);
      });
      aoa.push([]);
      aoa.push(['合计', '', sumAmt, '', '', '', '', hasStd ? sumStd : '', hasStd ? sumVar : '', canSplit ? sumPv : '', canSplit ? sumQv : '', '']);
      saveSheets('成本按物料下钻_' + String(name).replace(/[\\/:*?"<>|]/g, '_') + '_' + (prc.from === prc.to ? prc.from : prc.from + '至' + prc.to) + '.xlsx',
        [{ name: '按物料下钻', aoa: aoa, cols: [{ wch: 11 }, { wch: 30 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }] }]);
      toast('已导出物料差异表');
    });
  }

  // v92：数字列自动套格式。以前导出的金额是一串 12345.6789，会计拿到还得自己刷格式。
  // 规则很土但够用：某列数字单元格占多数 → 金额级（>=1000）用两位小数千分位，否则用自适应。
  function autoNumFmt(ws, aoa) {
    var rows = aoa || [];
    if (rows.length < 2) return;
    var maxC = 0;
    rows.forEach(function (r) { if (r && r.length > maxC) maxC = r.length; });
    var range = XLSXRange(ws);
    if (!range) return;
    for (var c = 0; c < maxC; c++) {
      var num = 0, tot = 0, big = false;
      for (var i = 1; i < rows.length; i++) {
        var v = rows[i] && rows[i][c];
        if (v === '' || v == null) continue;
        tot++;
        if (typeof v === 'number') { num++; if (Math.abs(v) >= 1000) big = true; }
      }
      // 至少一半是数字、且这个数字列不是「日期/编号」那种小整数列，才刷格式
      if (tot < 3 || num < tot * 0.6 || num < 2) continue;
      var fmt = big ? '#,##0.00' : '#,##0.##';
      for (var r = 1; r <= range.e.r; r++) {
        var addr = XLSXEncodeCol(c) + (r + 1);
        var cell = ws[addr];
        if (cell && typeof cell.v === 'number') cell.z = fmt;
      }
    }
  }
  function XLSXRange(ws) {
    var ref = ws['!ref'];
    if (!ref) return null;
    try { return XL().utils.decode_range(ref); } catch (e) { return null; }
  }
  function XLSXEncodeCol(c) {
    var s2 = '';
    c = c + 1;
    while (c > 0) { var m = (c - 1) % 26; s2 = String.fromCharCode(65 + m) + s2; c = Math.floor((c - 1) / 26); }
    return s2;
  }

  /* ===== v93：SheetJS 写不进去的三样，自己后处理 XML 补上 =====
     SheetJS 的写路径只认 !cols / !rows / !merges / !margins / !autofilter，
     下面这三样在社区版里「读了能认出、写了当没看见」：
       !freeze      冻结窗格 —— 实测写出的 sheet1.xml 里根本没有 <pane>
       !pageSetup   横向 / 纸张 / 缩放成一页宽 —— 完全没写
       !printHeader 每页重复的表头行 —— 完全没写
     做法：先让 SheetJS 生成完整 xlsx（全部条目都是 store 不压缩），
     再用我们自己的 unzipStore() 摊平、逐个改 sheet XML / workbook.xml、最后用 PPTX._zip 重打包。
     代价：SheetJS 升级后要重验一次；收益：几千行的明细表往下滚时表头不跑，打印直接是横向一页宽。

     每个工作表的「冻结几行 / 表头哪几行」由 buildFreezePlan() 按表结构推出来：
     - 封面 / 目录 / 一页纸：不冻结（本身短，冻结反而怪）
     - 明细表（第 1 行是 #字段键、第 2 行是中文表头）：冻结到 A3，打印重复第 1–2 行
     - 三张报表 / 月报包里的表（第 1 行是标题、第 2 行是表头）：冻结到 A3，打印重复第 1–2 行
     - 只有一行表头的简单清单：冻结到 A2，打印重复第 1 行 */
  function freezeRowsOf(aoa) {
    var rows = aoa || [];
    if (!rows.length) return 0;
    // 第 1 行是「表名 + 期间 + 单位」这种标题行（只有 1–3 个非空格、且含"表"字或"·"或"单位"）
    var r0 = (rows[0] || []).filter(function (v) { return v !== '' && v != null; });
    var looksTitle = r0.length <= 3 && r0.some(function (v) {
      return typeof v === 'string' && (v.indexOf('单位') >= 0 || v.indexOf('·') >= 0 || /表$/.test(v));
    });
    if (looksTitle) {
      // 标题 + 表头 → 冻到第 3 行（往下数 2 行）
      // 但标题下面若还有一行空行，也要一起算进去
      if (rows.length > 1 && (rows[1] || []).every(function (v) { return v === '' || v == null; })) return 2;
      return 2;
    }
    // 第 1 行是 #字段键行（明细导出）
    if (typeof (rows[0] || [])[0] === 'string' && String(rows[0][0]).charAt(0) === '#') return 2;
    return 1;
  }
  // 给每个 sheet 算「冻结几行、打印标题哪几行」；返回与 sheets 等长的数组
  function buildFreezePlan(sheets) {
    return (sheets || []).map(function (sh) {
      var name = String(sh.name || '');
      if (/^封面$|^目录$|一页纸|股东版|说明|模板/.test(name)) return { freeze: 0, titles: 0 };
      var n = freezeRowsOf(sh.aoa);
      return { freeze: n, titles: n };
    });
  }
  /* 重打包一个 SheetJS 工作簿：补 <pane> 冻结、<pageSetup> 横向一页宽、Print_Titles 重复表头。
     plan = [{freeze:N, titles:N}]，与 wb.SheetNames 顺序一一对应（缺省则按表名自动推）。 */
  function packXlsx(wb, plan) {
    var X = XL();
    var u8 = new Uint8Array(X.write(wb, { bookType: 'xlsx', type: 'array' }));
    if (!window.PPTX || typeof PPTX._zip !== 'function') return u8;   // 环境缺 zip 能力，退回原样
    var entries;
    try { entries = unzipStore(u8); } catch (e) { return u8; }
    // workbook.xml 里 <sheet> 的顺序 = 工作表顺序，用来算 localSheetId
    var names = wb.SheetNames || [];
    var byName = {};
    for (var i = 0; i < names.length; i++) byName[names[i]] = i;
    // 工作表名 → sheetN.xml（按 rels 顺序；SheetJS 永远是 sheet1..sheetN 按顺序）
    var sheetXmlNo = {};
    names.forEach(function (nm, idx) { sheetXmlNo[nm] = idx + 1; });
    // 各 sheet 的冻结/标题计划
    var plans = plan || buildFreezePlan(names.map(function (nm) {
      return { name: nm, aoa: worksheetAoaOf(wb.Sheets[nm]) };
    }));
    var printTitles = [];
    entries.forEach(function (ent) {
      var m = /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(ent.name);
      if (!m) return;
      var idx = (+m[1]) - 1;
      var pl = plans[idx] || { freeze: 0, titles: 0 };
      var xml = (typeof ent.data === 'string') ? ent.data : utf8dec(ent.data);
      if (pl.freeze > 0) {
        var top = 'A' + (pl.freeze + 1);
        var pane = '<pane ySplit="' + pl.freeze + '" topLeftCell="' + top + '" activePane="bottomLeft" state="frozen"/>' +
          '<selection pane="bottomLeft" activeCell="' + top + '" sqref="' + top + '"/>';
        if (/<sheetView[^>]*\/>/.test(xml)) {
          xml = xml.replace(/<sheetView([^>]*)\/>/, '<sheetView$1>' + pane + '</sheetView>');
        } else {
          xml = xml.replace(/<sheetView([^>]*)>/, '<sheetView$1>' + pane);
        }
      }
      // 横向 + A4 + 缩放成一页宽（fitToWidth），行不限制
      var needFit = pl.freeze > 0;
      if (needFit) {
        if (!/<sheetPr[\s\S]*?<\/sheetPr>/.test(xml)) {
          xml = xml.replace(/(<worksheet[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
        }
        xml = xml.replace(/<\/worksheet>/, '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>');
      }
      ent.data = utf8enc(xml);
      if (pl.titles > 0) printTitles.push({ idx: idx, rows: pl.titles, name: names[idx] });
    });
    // Print_Titles 进 workbook.xml
    if (printTitles.length) {
      var wbEnt = null;
      entries.forEach(function (e) { if (e.name === 'xl/workbook.xml') wbEnt = e; });
      if (wbEnt) {
        var wx = (typeof wbEnt.data === 'string') ? wbEnt.data : utf8dec(wbEnt.data);
        var dn = printTitles.map(function (t) {
          var esc = String(t.name).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          var rng = t.rows === 1 ? '$1:$1' : ('$1:$' + t.rows);
          return '<definedName name="_xlnm.Print_Titles" localSheetId="' + t.idx + '">\'' + esc + '\'!' + rng + '</definedName>';
        }).join('');
        var block = '<definedNames>' + dn + '</definedNames>';
        if (/<definedNames>[\s\S]*?<\/definedNames>/.test(wx)) {
          wx = wx.replace(/<definedNames>[\s\S]*?<\/definedNames>/, block);
        } else if (wx.indexOf('</sheets>') >= 0) {
          wx = wx.replace('</sheets>', '</sheets>' + block);
        }
        wbEnt.data = utf8enc(wx);
      }
    }
    try { return new Uint8Array(PPTX._zip(entries)); } catch (e) { return u8; }
  }
  // 从 SheetJS 的 ws 反推二维数组（只为判断「第 1 行是不是标题行」，宽松即可）
  function worksheetAoaOf(ws) {
    if (!ws || !ws['!ref']) return [];
    var rg;
    try { rg = XLSXRange(ws); } catch (e) { return []; }
    if (!rg) return [];
    var out = [];
    var cap = Math.min(rg.e.r, 2);   // 只看前两行就够判断
    for (var r = 0; r <= cap; r++) {
      var row = [];
      for (var c = 0; c <= rg.e.c; c++) {
        var cell = ws[XLSXEncodeCol(c) + (r + 1)];
        row.push(cell ? cell.v : '');
      }
      out.push(row);
    }
    return out;
  }
  function utf8dec(u8) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(u8);
    return String.fromCharCode.apply(null, u8);
  }
  function utf8enc(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }
  // 统一出口：先 packXlsx 补冻结/打印，再走 SheetJS 的 writeFile 语义（自己拼 blob 下载）
  function writeXlsx(wb, fileName, plan) {
    var u8 = packXlsx(wb, plan);
    var blob = new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    download(blob, fileName);
  }

  /* v92：报表导出统一三件套 —— 封面 / 目录 / 数据表。
     老板拿到一个几十页的工作簿，第一眼得看见「这是谁的账、哪个月、什么时候导的」。 */
  function coverAoa(o) {
    var rows = [
      [String(o.book || '财务工作台')],
      [],
      ['报表名称', String(o.title || '')],
      ['统计期间', String(o.period || '')],
      ['账套起始', String(o.bookStart || '') || '（未设置）'],
      ['导出时间', String(o.at || '').replace('T', ' ').slice(0, 19)],
      ['记录条数', o.count == null ? '' : o.count],
      ['工作表数', o.sheets == null ? '' : o.sheets],
      ['文件版本', 'v' + FB.version],
      [],
      ['口径说明'],
      [String(o.note || '金额单位：元；数据取自本机账套，未经云端。')]
    ];
    return rows;
  }
  function tocAoa(list) {
    var rows = [['序号', '工作表', '内容', '行数']];
    (list || []).forEach(function (x, i) {
      rows.push([i + 1, x.name, String(x.desc || ''), x.rows == null ? '' : x.rows]);
    });
    rows.push([]);
    rows.push(['', '提示', '不同工作表之间不要整行复制粘贴，口径不同、行结构也不同；要合到一起请用「导出全量数据」。', '']);
    return rows;
  }
  // 把「封面 + 目录 + 若干数据表」装进一个工作簿。data 里每项 {name, aoa, desc, cols, pad}
  function stackBook(o) {
    var X = XL();
    var wb = X.utils.book_new();
    var list = o.sheets || [];
    var cv = X.utils.aoa_to_sheet(coverAoa({
      book: o.book, title: o.title, period: o.period, bookStart: o.bookStart,
      at: new Date().toISOString(), count: o.count, sheets: list.length, note: o.note
    }));
    cv['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
    cv['!rows'] = [{ hpx: 40 }, { hpx: 8 }, { hpx: 22 }, { hpx: 22 }, { hpx: 22 }, { hpx: 22 },
      { hpx: 22 }, { hpx: 22 }, { hpx: 22 }, { hpx: 10 }, { hpx: 24 }, { hpx: 34 }];
    cv['!cols'] = [{ wch: 16 }, { wch: 40 }, { wch: 14 }, { wch: 14 }];
    cv['!margins'] = { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 };
    X.utils.book_append_sheet(wb, cv, '封面');
    var tc = X.utils.aoa_to_sheet(tocAoa(list.map(function (s) { return { name: s.name, desc: s.desc, rows: (s.aoa || []).length }; })));
    tc['!cols'] = [{ wch: 6 }, { wch: 22 }, { wch: 62 }, { wch: 8 }];
    tc['!margins'] = cv['!margins'];
    X.utils.book_append_sheet(wb, tc, '目录');
    list.forEach(function (sh) {
      var ws = X.utils.aoa_to_sheet(sh.aoa);
      if (sh.cols) ws['!cols'] = sh.cols;
      if (sh.margins) ws['!margins'] = sh.margins;
      if (sh.autofilter !== false) {
        var rg = XLSXRange(ws);
        if (rg && rg.e.r > 1) ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rg.e.r, c: rg.e.c } }) };
      }
      autoNumFmt(ws, sh.aoa);
      X.utils.book_append_sheet(wb, ws, sheetName(sh.name, []));
    });
    return wb;
  }
  function saveSheets(fileName, sheets) {
    var X = XL();
    var wb = X.utils.book_new();
    sheets.forEach(function (sh) {
      var ws = X.utils.aoa_to_sheet(sh.aoa);
      if (sh.cols) ws['!cols'] = sh.cols;
      if (sh.merges) ws['!merges'] = sh.merges;
      if (sh.rows) ws['!rows'] = sh.rows;
      if (sh.margins) ws['!margins'] = sh.margins;
      if (sh.autofilter) {
        var rg2 = XLSXRange(ws);
        if (rg2 && rg2.e.r > 1) ws['!autofilter'] = { ref: XL().utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rg2.e.r, c: rg2.e.c } }) };
      }
      if (sh.numFmt) autoNumFmt(ws, sh.aoa);
      X.utils.book_append_sheet(wb, ws, sh.name);
    });
    writeXlsx(wb, fileName);
  }

  function saveTemplate(fileName, sheetName, aoa, cols, notes) {
    var X = XL();
    var wb = X.utils.book_new();
    var ws = X.utils.aoa_to_sheet(aoa);
    if (cols) ws['!cols'] = cols;
    X.utils.book_append_sheet(wb, ws, sheetName);
    if (notes && notes.length) {
      var ws2 = X.utils.aoa_to_sheet(notes.map(function (t) { return [t]; }));
      ws2['!cols'] = [{ wch: 92 }];
      X.utils.book_append_sheet(wb, ws2, '填写说明');
    }
    writeXlsx(wb, fileName);
    toast('模板已下载：' + fileName, 'ok');
  }
  var COMPUTED_FIELDS = { linkedPnl: 1, ageDays: 1 };
  function moduleTemplate(k) {
    var fs = FB.fields(k).filter(function (f) { return !COMPUTED_FIELDS[f.k]; });
    var keyRow = fs.map(function (f) { return '#' + f.k; });
    var head = fs.map(function (f) { return f.label; });
    var cols = fs.map(function (f) {
      return { wch: f.type === 'money' ? 15 : f.type === 'date' ? 12 : Math.max(12, String(f.label).length * 2 + 4) };
    });
    var notes = [
      FB.moduleName(k) + ' · 导入模板填写说明',
      '',
      '1. 第一行是字段键（#date 这种），第二行是中文表头，第三行起填数据。字段键那一行不要删、不要改，列顺序可以随便调。',
      '2. 日期写 2026-08-01 这种格式（2026/8/1 也认）；金额填数字，不要带「¥」和千分位逗号。',
      '3. 必填列：' + (fs.filter(function (f) { return f.req; }).map(function (f) { return f.label; }).join('、') || '无') + '。',
      ''
    ];
    fs.forEach(function (f) {
      var opt = (f.options && f.options.length) ? '（只能填：' + f.options.join(' / ') + '）' : '';
      notes.push('· ' + f.label + '（#' + f.k + '）' + (f.req ? ' 必填' : '') + opt);
    });
    notes.push('', '4. 不认识的列可以选择「自动建成自定义字段」，导入后能在字段配置里改名字。');
    notes.push('5. 同一个文件重复导入不会重复记账：日期+事项+往来单位+金额 相同会被跳过。');
    saveTemplate(FB.moduleName(k) + '导入模板.xlsx', '数据', [keyRow, head], cols, notes);
  }
  /* v22：表头模糊匹配 —— 用户从 Excel 粘过来的表头往往是自己起的名字
     （「金额」对应字段「金额/指标」、「客户」对应「业务对象/部门」），
     先精确、再字段键、再前缀/包含，最后才放弃。 */
  function matchField(fs, h) {
    var raw = String(h == null ? '' : h).trim();
    if (!raw) return null;
    var t = raw.replace(/^[#＊*\s]+/, '').replace(/[（(].*?[)）]/g, '').replace(/[:：\s]+$/, '').toLowerCase();
    var exact = fs.filter(function (x) { return x.label === raw || x.k === t; })[0];
    if (exact) return exact;
    // 「金额/指标」拆成「金额」「指标」两个别名
    var alias = function (x) {
      return [x.label, x.k].concat(String(x.label || '').split(/[\/／、·]/)).map(function (v) {
        return String(v == null ? '' : v).trim().toLowerCase();
      }).filter(Boolean);
    };
    var hit = fs.filter(function (x) { return alias(x).indexOf(t) >= 0; })[0];
    if (hit) return hit;
    // 前缀 / 包含（取最长匹配，避免「日期」撞上「业务日期」和「约定日期」两个）
    var cands = [];
    fs.forEach(function (x) {
      alias(x).forEach(function (av) {
        if (!av) return;
        if (av.indexOf(t) === 0 || t.indexOf(av) === 0 || av.indexOf(t) >= 0 || t.indexOf(av) >= 0) {
          cands.push({ f: x, score: Math.min(av.length, t.length) });
        }
      });
    });
    if (!cands.length) return null;
    cands.sort(function (a, b) { return b.score - a.score; });
    return cands[0].f;
  }

    /* v24：把剪贴板文本转成 AOA（Tab 优先，退逗号），月度对账粘贴导入用 */
  function textToAoa(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return null;
    var aoa = lines.map(function (l) { return l.split('\t').map(function (c) { return c.trim(); }); });
    if (aoa.length && aoa[0].length < 2) {
      aoa = lines.map(function (l) { return l.split(',').map(function (c) { return c.trim(); }); });
    }
    return aoa;
  }

  /* ---------------- v58：月度对账单导入 ---------------- */
  // v70：加「税率」「不开票」两列 —— 税率填了就按含税拆价税，不开票的不进「应开票未开」
  // v72：多一列「归属」—— 应付侧是费用归属（营业成本/销售费用/管理费用/…），应收侧是收入类别（主营/其他业务/营业外收入）
  var STMT_HEAD = ['客户/供应商', '期初余额', '本期新增', '本期已收(已付)', '期末余额', '账期天数', '税率', '不开票', '归属', '业务日期', '摘要', '备注'];
  function stmtSample(kind) {
    var p = kind === 'payable' ? '华南包材' : '华东商贸';
    var p2 = kind === 'payable' ? '恒信物流' : '北方电子';
    var mm = ST.month || '2026-08';
    var bel = kind === 'payable' ? '营业成本' : '产品销售';
    return [
      ['', '', '', '', '', '', '', '', '', '', '', ''],
      [p, '', '60000', '50000', '', '30', '13%', '', bel, mm + '-05', '8/5 发货', '填了业务日期就按行出单，各算各的账期'],
      [p, '', '65000', '30000+15000', '', '30', '13%', '', bel, mm + '-20', '8/20 补货', '已收写 30000+15000 会拆成两笔，看得出哪天到账'],
      [p2, '', '46000', '46000', '', '15', '6%', '不开票', kind === 'payable' ? '销售费用' : '其他业务', '', '', '不开票也照样确认收入'],
      ['鼎盛机械', '38000', '', '', '', '45', '', '', '', '', '', '不填日期 = 整月汇总一笔（老用法）']
    ];
  }
  /* v73：导入影响清单（对账单 / 批量流水共用） */
  function showImportImpact(r, isPay) {
    var c = r.created || {};
    var rows = [
      { n: (isPay ? '应付单' : '应收单'), v: (c.docs || 0) + ' 张', d: '新增 ' + moneyFmt(c.added || 0) },
      { n: (isPay ? '付款冲销' : '收款冲销'), v: (c.cleared || 0) ? moneyFmt(c.cleared) : '—', d: (c.cleared ? '按「本期已' + (isPay ? '付' : '收') + '」落账' : '本期没填已' + (isPay ? '付' : '收')) },
      { n: '期初调整', v: (c.openAdj || 0) ? moneyFmt(c.openAdj) : '—', d: (c.openAdj ? '与账面期初的差额' : '期初对得上') },
      { n: (isPay ? '费用单' : '收入单'), v: (c.report || 0) + ' 笔', d: (c.report ? '权责制下按净额确认' : '本口径不另记') },
      { n: '增值税', v: (c.tax || 0) ? moneyFmt(c.tax) : '—', d: (c.tax ? '按行上的税率拆出，进税务台账' : '行上没填税率') },
      { n: '资金流水', v: (c.fund || 0) + ' 条', d: (c.fund ? '已同步到「资金账户」' : '没勾「同时生成资金流水」') }
    ];
    var skip = (c.skipClosed || 0) + (r.dup || 0) + (r.conflicts ? r.conflicts.length : 0);
    modal({
      eyebrow: '导入结果',
      title: '这次导进去了什么',
      sub: U.mLabel(r.month) + ' · ' + (isPay ? '应付（供应商）' : '应收（客户）') + (skip ? ' · ' + skip + ' 行没导' : ''),
      size: 'narrow',
      body: '<div class="imp-list">' + rows.map(function (x) {
        return '<div class="imp-row' + (x.v === '—' || /^0 (张|条|笔)$/.test(x.v) ? ' zero' : '') + '">' +
          '<span class="imp-n">' + esc(x.n) + ' <i>' + esc(x.d) + '</i></span>' +
          '<span class="imp-v">' + esc(x.v) + '</span></div>';
      }).join('') + '</div>' +
        '<p class="adv-note">导入可以撤销：按 Ctrl/⌘+Z，或到「审计日志」看这一批的明细。' +
        (c.skipClosed ? ' 有 ' + c.skipClosed + ' 行因本月已关账被拦。' : '') + '</p>',
      footer: '<button class="btn ghost" data-close>知道了</button>'
    });
  }

  function openStmtImport(kind0, pre) {
    var kind = kind0 === 'payable' ? 'payable' : 'receivable';
    pre = pre || {};
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var cash = FB.basis() === 'cash';
    var mask = modal({
      eyebrow: isPay ? '应付' : '应收',
      title: '月度对账单导入',
      sub: '一行一笔：期初 / 本期新增 / 本期已' + (isPay ? '付' : '收') + ' / 期末。同一家一个月可以写多行，填上「业务日期」就逐笔出单、各算各的账期；不填日期仍是一张月末汇总单。期初留空自动取上月末账面。',
      size: 'xwide',
      body: '<div class="bc2">' +
        /* v73：一张弹窗里两侧都能导 —— 以前应收、应付要切模块开两次，一个月至少两趟 */
        '<div class="seg seg-stmt" role="group" aria-label="导入哪一侧">' +
        '<button class="seg-btn' + (isPay ? '' : ' on') + '" data-kd="receivable">应收（客户）</button>' +
        '<button class="seg-btn' + (isPay ? ' on' : '') + '" data-kd="payable">应付（供应商）</button>' +
        '</div>' +
        '<div class="bc2-tools">' +
        '<input type="month" id="stMonth" class="inp sm" value="' + esc(pre.month || ST.month) + '" style="width:150px">' +
        '<button class="btn sm ghost" id="stTpl">下载模板</button>' +
        '<button class="btn sm ghost" id="stCarry">带上期余额</button>' +
        '<button class="btn sm ghost" id="stDemo">填入示例</button>' +
        '<label class="btn sm ghost" for="stFile">选择文件…</label>' +
        '<input id="stFile" type="file" accept=".xlsx,.xls,.csv" hidden>' +
        '</div>' +
        '<textarea id="stText" class="bc2-text" spellcheck="false" placeholder="' +
        '从 Excel 直接复制粘贴，第一行可以是表头，也可以直接贴数据：\n' +
        '客户/供应商\t期初\t新增\t已收(已付)\t期末\t账期\t税率\t不开票\t归属\t业务日期\t摘要\n' +
        '华东商贸\t\t60000\t50000\t\t30\t13%\t\t产品销售\t2026-08-05\t8/5 发货\n' +
        '华东商贸\t\t65000\t30000+15000\t\t30\t13%\t\t其他业务\t2026-08-20\t8/20 补货\n' +
        '城市服务\t\t45000\t\t\t30\t\t不开票\t\t\t\n' +
        '（期初/期末留空最省事；已收写 30000+15000 会拆成两笔；归属不填按默认）"></textarea>' +
        '<div class="bc2-opts">' +
        '<label class="chk"><input type="checkbox" id="stFund"' + ((pre.fund != null ? pre.fund : cash) ? ' checked' : '') + '> 同时生成资金流水（' + (isPay ? '流出' : '流入') + '）</label>' +
        '<label class="chk"><input type="checkbox" id="stReport"' + ((pre.report != null ? pre.report : cash) ? ' checked' : '') + '> ' +
        (cash ? '现金口径：' + (isPay ? '实付记支出' : '实收记收入') + '（口径 A）' : '权责发生：不另记收入支出（口径 B）') + '</label>' +
        '<label class="chk"><input type="checkbox" id="stAccept"> 接受期初差异（默认拦下来确认，勾了才自动按期初调整）</label>' +
        '</div>' +
        '<div id="stPreview" class="bc2-preview"></div>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="stRun">开始导入</button>'
    });

    function parse() {
      var txt = mask.querySelector('#stText').value.trim();
      if (!txt) return [];
      var lines = txt.split(/\r?\n/).filter(function (l) { return l.trim(); });
      var sep = lines[0].indexOf('\t') >= 0 ? '\t' : (lines[0].indexOf(',') >= 0 ? ',' : /\s{2,}/);
      var first = String(lines[0]).split(sep).map(function (h) { return String(h).trim().replace(/^"|"$/g, ''); });
      var hasHead = !/^[\d.,\-\s]*$/.test(first.slice(1).join(''));
      var head = hasHead ? first : STMT_HEAD;
      var start = hasHead ? 1 : 0;
      var idx = {};
      head.forEach(function (h, i) { idx[h] = i; });
      function pick(cells, names) {
        for (var i = 0; i < names.length; i++) if (idx[names[i]] != null) return cells[idx[names[i]]];
        for (var q = 0; q < names.length; q++) {
          for (var h in idx) if (String(h).indexOf(names[q]) === 0) return cells[idx[h]];
        }
        return '';
      }
      var out = [];
      for (var i = start; i < lines.length; i++) {
        var cells = String(lines[i]).split(sep).map(function (c) { return String(c).trim().replace(/^"|"$/g, ''); });
        if (!cells.join('')) continue;
        out.push({
          party: pick(cells, ['客户/供应商', '往来单位', '客户', '供应商', '单位', '名称', 'party']),
          open: pick(cells, ['期初余额', '期初', 'opening']),
          added: pick(cells, ['本期新增', '新增', '本期发生', '发生额', 'added']),
          cleared: pick(cells, ['本期已收(已付)', '本期已收', '本期已付', '已收', '已付', '回款', 'cleared']),
          close: pick(cells, ['期末余额', '期末', '余额', 'close']),
          term: pick(cells, ['账期天数', '账期', 'term']),
          rate: pick(cells, ['税率', 'rate', 'taxRate']),
          noBill: pick(cells, ['不开票', '开票情况', 'noBill']),
          belong: pick(cells, ['归属', '费用归属', '收入类别', '类别', 'belong']),
          date: pick(cells, ['业务日期', '日期', '发货日期', 'date']),
          note2: pick(cells, ['摘要', '事项', 'memo2']),
          note: pick(cells, ['备注', 'note'])
        });
      }
      return out;
    }
    function opts(dry) {
      return {
        kind: kind, month: mask.querySelector('#stMonth').value, dry: dry,
        fund: mask.querySelector('#stFund').checked,
        report: mask.querySelector('#stReport').checked,
        acceptOpen: mask.querySelector('#stAccept').checked
      };
    }
    function preview() {
      var rows = parse();
      var box = mask.querySelector('#stPreview');
      if (!rows.length) { box.innerHTML = '<div class="bc2-empty">还没有数据。粘贴表格，或点「填入示例」看看格式。</div>'; return; }
      var r;
      try { r = FB.importStatement(rows, opts(true)); } catch (e) { box.innerHTML = '<div class="bc2-empty">预览失败：' + esc(e.message) + '</div>'; return; }
      var tagOf = function (x) {
        if (x.status === 'conflict') return '<span class="tag warn">' + esc(x.why === 'closeGtSum' ? '三个数对不上，待核对' : '期初不符，待确认') + '</span>';
        if (x.status === 'bad') return '<span class="tag bad">关账拦截</span>';
        if (x.status === 'noop') return '<span class="tag">无变动</span>';
        if (x.status === 'dup') return '<span class="tag">本月已导过</span>';
        if (Math.abs(x.diffClose) > 0.005) return '<span class="tag warn">期末差 ' + moneyFmt(x.diffClose) + '</span>';
        return '<span class="tag ok">对平</span>';
      };
      var body = r.rows.map(function (x) {
        return '<tr class="' + (x.status === 'conflict' || x.status === 'bad' ? 'bad' : '') + '">' +
          '<td>' + x.line + '</td><td>' + esc(x.party) +
          (x.lines > 1 ? '<i class="pst-note">' + x.lines + ' 笔</i>' : '') +
          (x.detail ? '<i class="pst-note">逐笔</i>' : '') + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.bookOpen) + (x.openFromBook ? '<i class="pst-note">已取用</i>' : '') + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.stmtOpen) + '</td><td class="ta-r">' + moneyFmt(x.added) + '</td>' +
          '<td class="ta-r">' + moneyFmt(x.cleared) + (x.derivedCleared ? '<i class="pst-note">按期末反推</i>' : '') + '</td><td class="ta-r">' + moneyFmt(x.close) + '</td>' +
          '<td class="ta-r">' + (x.taxRate || '—') +
          (x.tax > 0.005 ? '<i class="pst-note">税 ' + moneyFmt(x.tax) + '</i>' : '') +
          (x.noBill ? '<i class="pst-note">不开票</i>' : '') + '</td>' +
          '<td>' + esc(x.belong || '—') + (x.belongIn ? '' : '<i class="pst-note">默认</i>') + '</td>' +
          '<td>' + tagOf(x) + '</td></tr>';
      }).join('');
      // v72：列太多（11 列）会顶出弹窗，把「税率」并进税额那一列，
      // 只留 10 列；归属列必须看得见，不然用户填了也不知道有没有生效。
      var head = '<tr><th>#</th><th>' + who + '</th><th class="ta-r">账面期初</th><th class="ta-r">对账单期初</th>' +
        '<th class="ta-r">新增</th><th class="ta-r">已' + (isPay ? '付' : '收') + '</th><th class="ta-r">期末</th>' +
        '<th class="ta-r">税率 / 税额</th><th>' + (isPay ? '费用归属' : '收入类别') + '</th><th>状态</th></tr>';
      var warn = [];
      if (r.dup) warn.push(r.dup + ' 家本月已按同额导过（跳过）');
      if (r.conflicts.length) warn.push(r.conflicts.length + ' 家期初和账面不符（拦下不导，勾「接受期初差异」才调整）');
      if (r.diffs.length) warn.push(r.diffs.length + ' 家期末对不上（会照导，但月结体检会标出来）');
      if (r.errors.length) warn.push(r.errors.length + ' 行数据有问题');
      box.innerHTML = '<div class="bc2-count">读到 <b>' + rows.length + '</b> 行' +
        (warn.length ? '；' + warn.join('；') : '；都可以导') + '</div>' +
        '<table class="bc2-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    }
    mask.querySelector('#stText').addEventListener('input', preview);
    mask.querySelector('#stMonth').addEventListener('change', preview);
    mask.querySelector('#stAccept').addEventListener('change', preview);
    mask.querySelector('#stCarry').addEventListener('click', function () {
      var mv = mask.querySelector('#stMonth').value || ST.month;
      var got = FB.stmtCarryRows(kind, mv);
      if (!got.rows.length) {
        toast('这个月没有需要带的往来单位（上月没导过对账单、台账里也没有未结余额）', 'warn');
        return;
      }
      mask.querySelector('#stText').value = [STMT_HEAD.join('\t')]
        .concat(got.rows.map(function (r) { return r.join('\t'); })).join('\n');
      preview();
      toast('已带出 ' + got.parties + ' 家，期初已按账面填好；只填「本期新增 / 本期已收付」即可');
    });
    mask.querySelector('#stDemo').addEventListener('click', function () {
      mask.querySelector('#stText').value = [STMT_HEAD.join('\t')].concat(stmtSample(kind).map(function (r) { return r.join('\t'); })).join('\n');
      preview();
    });
    mask.querySelector('#stTpl').addEventListener('click', function () {
      var notes = [
        (isPay ? '应付' : '应收') + '月度对账单模板 · 填写说明',
        '',
        '1. 一行一笔（同一家可写多行）：期初余额 / 本期新增 / 本期已' + (isPay ? '付' : '收') + ' / 期末余额，其余列可空。',
        '2. 期初余额**留空**最省事 —— 系统自动取上月末账面该' + who + '的未结余额。',
        '3. 填了期初但对不上账面时，这一行会被**拦下**不导，由你确认后再决定是否按期初调整（不静默吃差额）。',
        '4. 本期新增为负数 = 退货 / 折让，按冲减处理，不会生成负金额单据。',
        '5. 同一家一个月可以写多行：填了「业务日期」就逐行出单、各按自己的日期算账期；不填日期仍汇总成一张月末单。',
        '6. 本期已' + (isPay ? '付' : '收') + ' 会生成' + (isPay ? '付款并冲应付' : '收款单并冲应收') + '；' +
          (cash ? '现金口径下同时记' + (isPay ? '支出' : '收入') + '（实收实付制）。' : '权责发生口径下只冲往来，不另记收入支出。'),
        '7. 期末余额填了但和「期初+新增-已收付」不一致，会照导但月结体检第 24 项会标出来。',
        '8. ' + who + '名称要和系统里完全一致（「华东商贸有限公司」≠「华东商贸」）。'
      ];
      saveTemplate((isPay ? '应付' : '应收') + '月度对账单模板.xlsx', (isPay ? '应付' : '应收') + '对账单',
        [STMT_HEAD].concat(stmtSample(kind)),
        [{ wch: 22 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 30 }], notes);
      toast('模板已下载');
    });
    mask.querySelector('#stFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var X = XL();
          var wb = X.read(new Uint8Array(rd.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
          mask.querySelector('#stText').value = aoa.map(function (r) { return r.join('\t'); }).join('\n');
          preview();
        } catch (err) { toast('文件读取失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
      e.target.value = '';
    });
    mask.querySelector('#stRun').addEventListener('click', function () {
      var rows = parse();
      if (!rows.length) { toast('还没有数据'); return; }
      var r;
      try { r = FB.importStatement(rows, opts(false)); } catch (e) { toast('导入失败：' + e.message); return; }
      if (!r.ok) { toast(r.errors[0] && r.errors[0].msg || '导入失败'); return; }
      // v71：关账拦截是硬拦，不能藏在成功消息尾巴里用绿条糊过去
      var allBlocked = !!r.created.skipClosed && !r.created.added && !r.created.cleared;
      var msg = allBlocked
        ? (String(mask.querySelector('#stMonth').value) + ' 已关账，' + r.created.skipClosed +
           ' 行全部被拦。先到「账套与设置 · 月结与期初余额」解锁本月，再导一次。')
        : ('导入完成：新增 ' + moneyFmt(r.created.added) + '，已' + (isPay ? '付' : '收') + ' ' + moneyFmt(r.created.cleared));
      if (!allBlocked) {
        if (r.created.openAdj) msg += '，期初调整 ' + moneyFmt(r.created.openAdj);
        if (r.created.report) msg += '，另记' + (isPay ? '支出' : '收入') + ' ' + r.created.report + ' 笔';
        if (r.dup) msg += '；' + r.dup + ' 家本月已导过，跳过';
        if (r.conflicts.length) msg += '；' + r.conflicts.length + ' 家期初不符未导（勾「接受期初差异」再导一次）';
        if (r.created.skipClosed) msg = '⚠ ' + r.created.skipClosed + ' 行因关账被拦（本月已关账，先解锁再导）；' + msg;
      }
      toast(msg, allBlocked ? 'warn' : (r.created.skipClosed ? 'warn' : 'ok'));
      mask.remove();
      if (typeof render === 'function') render();
      // v73：导入完给一张「这次动了哪些数」的清单 —— 以前只弹一句 toast，用户不知道
      // 到底生成了几张单、有没有顺带记收入/支出/税，事后要一个个模块去翻。
      if (!allBlocked) showImportImpact(r, isPay);
    });
    /* v73：切换应收/应付时把已粘贴的内容原样带过去，不清空 */
    $$('.seg-stmt .seg-btn', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var kd = b.getAttribute('data-kd');
        if (kd === kind) return;
        var txt = mask.querySelector('#stText').value;
        var mo = mask.querySelector('#stMonth').value;
        var fu = mask.querySelector('#stFund').checked;
        var rp = mask.querySelector('#stReport').checked;
        closeModal(mask);
        openStmtImport(kd, { month: mo, text: txt, fund: fu, report: rp });
      });
    });
    if (pre.text) mask.querySelector('#stText').value = pre.text;
    // 从台账「取回重导」进来：把上次的原始行原样铺回输入框
    if (pre.rows && pre.rows.length) {
      mask.querySelector('#stText').value = [STMT_HEAD.join('\t')].concat(pre.rows.map(function (r) {
        return [r.party || '', r.open == null ? '' : r.open, r.added == null ? '' : r.added,
          r.cleared == null ? '' : r.cleared, r.close == null ? '' : r.close,
          r.term == null ? '' : r.term, r.rate || '', r.noBill || '', r.belong || '',
          r.date || '', r.note || '', ''].join('\t');
      })).join('\n');
      toast('已取回 ' + pre.rows.length + ' 行，改完直接重导；同额行会被当成重复跳过');
    }
    preview();
  }
  /* v71：对账单台账 —— 「上个月那张对账单导了什么、能不能翻出来重导」。
     导入是一次性的动作，原来导完就只剩单据；现在把每次导入的批次、行数、合计与原始行都留在这里。 */
  function openStmtLedger(kind0) {
    var kind = kind0 === 'payable' ? 'payable' : 'receivable';
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var mask = modal({
      eyebrow: isPay ? '应付' : '应收',
      title: '对账单台账',
      sub: '每次导入都留一条：哪个月、什么时候导的、几家、新增与已' + (isPay ? '付' : '收') + '多少。展开看每家，也可以把上次的行取回来重导。',
      size: 'wide',
      body: '<div id="slBox" class="sl-box"></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn" id="slNew">导入新的</button>'
    });
    function draw() {
      var list = FB.stmtLedger(kind);
      var box = mask.querySelector('#slBox');
      if (!list.length) {
        box.innerHTML = '<div class="bc2-empty">还没有导入过对账单。点右下「导入新的」，或从' + who + '那里要一张月度对账单粘进来。</div>';
        return;
      }
      var totA = 0, totC = 0;
      list.forEach(function (x) { totA += x.added; totC += x.cleared; });
      box.innerHTML = '<div class="sl-sum">共 <b>' + list.length + '</b> 个批次（按月，每月保留最近一次）｜' +
        '新增合计 <b>' + moneyFmt(totA) + '</b>｜已' + (isPay ? '付' : '收') + '合计 <b>' + moneyFmt(totC) + '</b></div>' +
        list.map(function (x) {
          var when = x.at ? String(x.at).slice(0, 10) : '';
          return '<div class="sl-item" data-month="' + esc(x.month) + '">' +
            '<div class="sl-head">' +
            '<button class="sl-toggle" data-sl="' + esc(x.month) + '">' +
            '<span class="sl-month">' + esc(x.month) + '</span>' +
            '<span class="sl-meta">' + x.parties + ' 家 · 新增 ' + moneyFmt(x.added) + ' · 已' + (isPay ? '付' : '收') + ' ' + moneyFmt(x.cleared) + '</span>' +
            (x.detail ? '<span class="tag">逐笔</span>' : '') +
            (x.hist.length ? '<span class="tag">重导过 ' + x.hist.length + ' 次</span>' : '') +
            '</button>' +
            '<span class="sl-when">' + esc(when) + '</span>' +
            (x.hasRaw ? '<button class="btn sm ghost" data-reimport="' + esc(x.month) + '">取回重导</button>' : '') +
            '</div>' +
            '<div class="sl-body" id="slb-' + esc(x.month) + '" hidden>' +
            '<table class="data sl-tbl"><thead><tr><th>' + who + '</th><th class="ta-r">期初</th><th class="ta-r">新增</th>' +
            '<th class="ta-r">已' + (isPay ? '付' : '收') + '</th><th class="ta-r">期末</th><th class="ta-r">账期</th>' +
            '<th class="ta-r">不含税</th><th class="ta-r">税额</th><th>不开票</th></tr></thead><tbody>' +
            x.list.map(function (p) {
              return '<tr><td>' + esc(p.party) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.open) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.added) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.cleared) + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.close) + '</td>' +
                '<td class="ta-r">' + (p.term == null || p.term === '' ? '—' : p.term + ' 天') + '</td>' +
                '<td class="ta-r">' + moneyFmt(p.net) + '</td>' +
                '<td class="ta-r">' + (p.tax > 0.005 ? moneyFmt(p.tax) : '—') + '</td>' +
                '<td>' + (p.noBill ? '不开票' : '') + '</td></tr>';
            }).join('') + '</tbody></table>' +
            (x.hist.length ? '<div class="sl-hist">历史批次：' + x.hist.map(function (h) {
              return (h.at ? String(h.at).slice(0, 10) : '') + '（' + (h.rows || 0) + ' 行）';
            }).join('、') + '</div>' : '') +
            '</div></div>';
        }).join('');
    }
    draw();
    mask.addEventListener('click', function (e) {
      var tg = e.target.closest ? e.target.closest('[data-sl],[data-reimport]') : null;
      if (!tg) return;
      if (tg.hasAttribute('data-reimport')) {
        var mv = tg.getAttribute('data-reimport');
        var rows = FB.stmtLedgerRows(kind, mv);
        if (!rows.length) { toast('这个月没有可重导的原始行', 'info'); return; }
        closeModal(mask);
        openStmtImport(kind, { month: mv, rows: rows });
        return;
      }
      var m = tg.getAttribute('data-sl');
      var body = mask.querySelector('#slb-' + m);
      if (body) body.hidden = !body.hidden;
    });
    var nb = mask.querySelector('#slNew');
    if (nb) nb.addEventListener('click', function () { closeModal(mask); openStmtImport(kind); });
  }

  function openTransitList() {
    var tl = FB.transitList(ST.month);
    var mask = modal({
      eyebrow: '资金',
      title: '在途资金',
      sub: U.mLabel(ST.month) + ' · 客户说已付、银行还没到账的 ' + tl.count + ' 笔，合计 ' + moneyFmt(tl.amount),
      size: 'wide',
      body: tl.count
        ? '<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>单据</th><th>开单日</th>' +
          '<th class="num">未收</th><th class="num">在途</th><th class="num">逾期</th><th>操作</th></tr></thead><tbody>' +
          tl.list.map(function (x) {
            return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.title || '') + '</td>' +
              '<td>' + esc(x.date) + '</td>' +
              '<td class="num">' + moneyFmt(x.open) + '</td>' +
              '<td class="num strong">' + moneyFmt(x.transit) + '</td>' +
              '<td class="num">' + (x.overdue > 0 ? x.overdue + ' 天' : '未逾期') + '</td>' +
              '<td><button class="btn sm" data-tr="' + esc(x.id) + '">已到账</button></td></tr>';
          }).join('') + '</tbody></table></div>' +
          '<div class="rpt-note-s">「已到账」只是清掉在途标记 —— 钱真正进账还要在资金台账里录一笔收款，或在对账单里把「本期已收」填上。</div>'
        : '<div class="adv-note">这个月没有在途资金。客户说已经付了、钱还没到时，去应收列表点那一行的「标记在途」。</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-tr]') : null;
      if (!b) return;
      var id = b.getAttribute('data-tr');
      var r = FB.setTransit(id, 0);
      toast(r.ok ? '已标记到账，恢复正常催收口径' : (r.msg || '操作失败'), r.ok ? 'ok' : 'bad');
      closeModal(mask);
      render();
    });
  }

  /* v71：在途资金 —— 客户说「上周就付了」，钱还没到。
     标在途以后：这张单不再算逾期、不进催收名单，但应收余额一分不减（钱确实还没到）。
     到账那天点「到账」，标记清零，再正常走收款冲单。 */
  function openTransit(id) {
    var r = null;
    (FB.records('receivable') || []).forEach(function (x) { if (x.id === id) r = x; });
    if (!r) { toast('找不到这张应收单', 'bad'); return; }
    var open = +r.openAmt || 0;
    var cur = +r.transitAmt || 0;
    var mask = modal({
      eyebrow: '应收',
      title: '在途资金',
      sub: (r.party || '') + ' · ' + (r.title || '') + ' · 未收 ' + moneyFmt(open),
      body: '<div class="ri-field"><label class="ri-l">在途金额</label>' +
        '<div class="ri-v"><input class="inp" id="trAmt" type="number" step="0.01" min="0" max="' + open + '" value="' + (cur > 0 ? cur : open) + '">' +
        '<div class="ri-hint">客户说已经付了、银行还没到账的金额。标了以后这笔钱不再算逾期，也不上催收名单。</div></div></div>' +
        (cur > 0 ? '<div class="ri-card"><div class="ri-row"><span>当前在途</span><b>' + moneyFmt(cur) + '</b></div>' +
          '<div class="ri-row"><span>不计逾期的余额</span><b>' + moneyFmt(Math.max(0, open - cur)) + '</b></div></div>' : ''),
      footer: '<button class="btn ghost" data-close>取消</button>' +
        (cur > 0 ? '<button class="btn" id="trClear">已到账（清掉标记）</button>' : '') +
        '<button class="btn primary" id="trGo">标为在途</button>'
    });
    mask.querySelector('#trGo').addEventListener('click', function () {
      var v = +mask.querySelector('#trAmt').value || 0;
      var rr = FB.setTransit(id, v);
      if (!rr.ok) { toast(rr.msg || '设置失败', 'bad'); return; }
      closeModal(mask);
      toast(rr.transit > 0.005 ? ('已标记在途 ' + moneyFmt(rr.transit) + '，暂不计逾期') : '已清掉在途标记', 'ok');
      render();
    });
    var cb = mask.querySelector('#trClear');
    if (cb) cb.addEventListener('click', function () {
      var rr = FB.setTransit(id, 0);
      closeModal(mask);
      toast(rr.ok ? '已到账，恢复正常催收口径' : (rr.msg || '操作失败'), rr.ok ? 'ok' : 'bad');
      render();
    });
  }

  /* v71：一键红冲。开错票不用再手工复制一张再改负数 —— 选票、确认，红冲票自动生成，原票标「已红冲」。 */
  function openRedInvoice(id) {
    var invs = (FB.records ? FB.records('invoice') : []) || [];
    var mask = modal({
      eyebrow: '发票',
      title: '红冲发票',
      sub: '红冲会生成一张金额、税额都为负的票（票号带 -R），原票标记「已红冲」，账上的销项/进项与税负同时冲回。红冲票本身可以撤销。',
      body: '<div class="ri-field"><label class="ri-l">选发票</label>' +
        '<div class="ri-v"><select class="inp" id="riSel">' +
        '<option value="">— 选一张要红冲的票 —</option>' +
        invs.filter(function (r) { return !r.redOf && !r.redone && r.status !== '已作废'; }).map(function (r) {
          return '<option value="' + esc(r.id) + '"' + (id && r.id === id ? ' selected' : '') + '>' +
            esc((r.date || '') + ' · ' + (r.party || '') + ' · ' + (r.invoiceNo || '无号') + ' · ' + moneyFmt(r.amount || 0)) + '</option>';
        }).join('') + '</select></div></div>' +
        '<div class="ri-field"><label class="ri-l">红冲日期</label><div class="ri-v">' +
        '<span class="date-wrap"><input class="inp" type="date" id="riDate" value="' + esc(FB.stmtMonthEnd ? FB.stmtMonthEnd(ST.month) : (ST.month + '-01')) + '"></span></div></div>' +
        '<div id="riPrev" class="ri-prev"></div>',
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn danger" id="riGo">生成红冲票</button>'
    });
    function prev() {
      var sid = mask.querySelector('#riSel').value;
      var box = mask.querySelector('#riPrev');
      if (!sid) { box.innerHTML = ''; return; }
      var r = null;
      invs.forEach(function (x) { if (x.id === sid) r = x; });
      if (!r) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="ri-card">' +
        '<div class="ri-row"><span>原票</span><b>' + esc(r.invoiceNo || '无号') + '</b></div>' +
        '<div class="ri-row"><span>方向</span><b>' + (FB.invoiceDir(r) === 'in' ? '进项' : '销项') + '</b></div>' +
        '<div class="ri-row"><span>票面（不含税）</span><b>' + moneyFmt(r.amount || 0) + '</b></div>' +
        '<div class="ri-row"><span>税额</span><b>' + moneyFmt(r.taxAmt || 0) + '</b></div>' +
        '<div class="ri-row ri-sum"><span>红冲后</span><b>' + moneyFmt(-Math.abs(+r.amount || 0)) + ' / 税 ' + moneyFmt(-Math.abs(+r.taxAmt || 0)) + '</b></div>' +
        '</div>';
    }
    prev();
    mask.querySelector('#riSel').addEventListener('change', prev);
    mask.querySelector('#riGo').addEventListener('click', function () {
      var sid = mask.querySelector('#riSel').value;
      if (!sid) { toast('先选一张要红冲的票', 'info'); return; }
      var d = mask.querySelector('#riDate').value;
      var r = FB.redInvoice(sid, d);
      if (!r.ok) { toast(r.msg || '红冲失败', 'bad'); return; }
      closeModal(mask);
      toast('已生成红冲票 ' + moneyFmt(r.amount) + '（税 ' + moneyFmt(r.tax) + '）', 'ok');
      render();
    });
  }

  function openBasis() {
    var cur = FB.basis();
    var mask = modal({
      eyebrow: '账套设置',
      title: '记账口径',
      sub: '决定利润表按「钱到没到」还是「业务发生没发生」来算。改这个不影响已录数据，只影响应收应付进不进资产负债表。',
      body: '<div>' +
        '<button class="pick' + (cur === 'cash' ? ' on' : '') + '" data-b="cash">' +
        '<b>收付实现制（现金制）</b><i>实收实付才进收入/支出；应收应付当「谁欠我多少」的台账用，不上资产负债表。最快，但不能直接对外报送。</i></button>' +
        '<button class="pick' + (cur === 'accrual' ? ' on' : '') + '" data-b="accrual">' +
        '<b>权责发生制</b><i>对账单本期新增即确认收入；应收应付是正式资产/负债。合规、能对外报送，但每月要多一步「确认」。</i></button>' +
        '</div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    mask.querySelectorAll('.pick').forEach(function (b) {
      b.addEventListener('click', function () {
        FB.setBasis(b.getAttribute('data-b'));
        toast('记账口径已切到' + FB.basisLabel());
        mask.remove();
        if (typeof render === 'function') render();
      });
    });
  }
  function openImport() {
    var k = ST.mod;
    var body =
      '<div class="import-box">' +
      '<p class="modal-text">选择 Excel 文件（.xlsx / .xls），系统按表头名称匹配字段；若文件第一行是「#字段键」，则按键匹配，列顺序怎么变都不会错位。<b>日期与业务事项为必需列</b>，不认识的列可选择自动建成自定义字段。</p>' +
      '<div class="imp-tpl"><button class="btn sm ghost" id="imTpl">下载本模块模板</button><span class="field-hint">带字段键行和填写说明，照着填不会错列</span></div>' +
      '<label class="switch-line"><input type="checkbox" id="autoField" checked><span>为未知列自动创建自定义字段</span></label>' +
      '<label class="switch-line"><input type="checkbox" id="dedupe" checked><span>自动跳过重复记录（日期+事项+往来单位+金额 相同）</span></label>' +
      '<input type="file" id="xlsFile" accept=".xlsx,.xls" hidden>' +
      '<div class="drop-zone" id="dropZone"><div class="dz-icon">⇪</div><div>点击选择文件，或把 Excel 拖到这里</div><div class="dz-hint">支持多行数据，导入后立即写入本机浏览器</div></div>' +
      '<div class="paste-box">' +
      '<div class="paste-head"><b>或者直接粘贴</b><span class="field-hint">从 Excel / WPS 选中一片区域 Ctrl+C，贴到下面 —— 第一行是表头</span></div>' +
      '<textarea class="inp paste-ta" id="pasteTa" rows="5" placeholder="业务日期\t业务事项\t业务对象/部门\t金额\n2026-08-15\t华东商贸 8 月货款\t华东商贸\t125000"></textarea>' +
      '<div class="paste-foot"><button class="btn ghost sm" id="pasteGo">解析粘贴内容</button>' +
      '<span class="field-hint" id="pasteMsg">按 Tab 分列、按换行分行</span></div></div>' +
      '<div id="importPreview"></div></div>';
    var mask = modal({
      eyebrow: '批量录入',
      title: '导入 Excel · ' + FB.moduleName(k),
      sub: '第一行为表头，建议先用「下载模板」',
      size: 'wide', body: body, footer: '<button class="btn ghost" data-close>取消</button>'
    });
    mask.querySelector('#imTpl').addEventListener('click', function () {
      try { moduleTemplate(k); } catch (e) { toast('下载失败：' + e.message, 'err'); }
    });
    var fileInput = mask.querySelector('#xlsFile');
    var dz = mask.querySelector('#dropZone');
    dz.addEventListener('click', function () { fileInput.click(); });
    dz.addEventListener('dragover', function (e) { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('over'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault(); dz.classList.remove('over');
      if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', function (e) {
      if (e.target.files[0]) handleFile(e.target.files[0]);
    });

    // v22 E-3：粘贴导入 —— 和文件导入走同一条解析/预览/写入路径
    function parsePasted(text) {
      var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() !== ''; });
      if (lines.length < 2) { toast('至少要有一行表头 + 一行数据', 'warn'); return; }
      var aoa = lines.map(function (l) { return l.split('\t').map(function (c) { return c.trim(); }); });
      if (aoa[0].length < 2) {
        // 只粘了一列？再试逗号
        aoa = lines.map(function (l) { return l.split(',').map(function (c) { return c.trim(); }); });
      }
      var r0 = aoa[0];
      var keys = null, head = r0, startIdx = 1;
      if (r0.some(function (x) { return String(x).charAt(0) === '#'; })) {
        keys = r0.map(function (x) { return String(x).replace(/^#/, ''); });
        head = aoa.length > 1 ? aoa[1] : keys.slice();
        startIdx = 2;
      }
      var body2 = aoa.slice(startIdx).filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
      mask.querySelector('#pasteMsg').textContent = '解析到 ' + body2.length + ' 行';
      preview(head, body2, keys);
    }
    mask.querySelector('#pasteGo').addEventListener('click', function () {
      parsePasted(mask.querySelector('#pasteTa').value);
    });
    mask.querySelector('#pasteTa').addEventListener('paste', function () {
      var ta = this;
      // 粘贴后下一帧自动解析，省一次点击
      setTimeout(function () { if (ta.value.trim()) parsePasted(ta.value); }, 30);
    });

    function handleFile(file) {
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XL().read(rd.result, { type: 'array', cellDates: true, raw: false });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { toast('文件是空的', 'err'); return; }
          var r0 = aoa[0].map(function (x) { return String(x).trim(); });
          var keys = null, head = r0, startIdx = 1;
          // 第一行是「#字段键」→ 按 key 匹配（我们自己导出的文件都带这行）
          if (r0.some(function (x) { return x.charAt(0) === '#'; })) {
            keys = r0.map(function (x) { return x.replace(/^#/, ''); });
            head = aoa.length > 1 ? aoa[1].map(function (x) { return String(x).trim(); }) : keys.slice();
            startIdx = 2;
          }
          var body2 = aoa.slice(startIdx).filter(function (r) {
            return r.some(function (c) { return String(c).trim() !== ''; });
          });
          preview(head, body2, keys);
        } catch (err) { toast('读取失败：' + err.message, 'err'); }
      };
      rd.readAsArrayBuffer(file);
    }

    function preview(head, rows, keys) {
      var fs = FB.fields(k);
      var map = head.map(function (h, i) {
        if (keys && keys[i]) {
          var byKey = fs.filter(function (x) { return x.k === keys[i]; })[0];
          if (byKey) return byKey.k;
        }
        var f = matchField(fs, h);
        return f ? f.k : null;
      });
      var known = map.filter(Boolean).length;
      var unknown = head.filter(function (_, i) { return !map[i]; });
      var h = '<div class="preview-head">识别到 <b>' + rows.length + '</b> 行数据，' + known + ' 列已匹配' +
        (unknown.length ? '，' + unknown.length + ' 列未匹配：' + unknown.map(esc).join('、') : '') + '</div>';
      h += '<div class="preview-table"><table><thead><tr>';
      head.forEach(function (hn, i) {
        h += '<th' + (map[i] ? '' : ' class="unmatched"') + '>' + esc(hn) + '</th>';
      });
      h += '</tr></thead><tbody>';
      rows.slice(0, 5).forEach(function (r) {
        h += '<tr>';
        head.forEach(function (_, i) { h += '<td>' + esc(r[i] == null ? '' : (r[i] instanceof Date ? fmtDate(r[i]) : r[i])) + '</td>'; });
        h += '</tr>';
      });
      h += '</tbody></table>' + (rows.length > 5 ? '<div class="preview-more">仅预览前 5 行</div>' : '') + '</div>';
      h += '<div class="preview-actions"><button class="btn primary" id="doImport">确认导入 ' + rows.length + ' 行</button></div>';
      mask.querySelector('#importPreview').innerHTML = h;

      mask.querySelector('#doImport').addEventListener('click', function () {
        var auto = mask.querySelector('#autoField') && mask.querySelector('#autoField').checked;
        var madeFields = [];
        var fsNow = FB.fields(k);
        head.forEach(function (hn, i) {
          if (map[i]) return;
          if (!auto || !hn) return;
          var isMoney = rows.slice(0, 3).every(function (r) { return typeof r[i] === 'number'; });
          var f = FB.addField(k, { label: hn, type: isMoney ? 'money' : 'text', req: 0, options: [], show: 1 });
          map[i] = f.k;
          madeFields.push(hn);
        });
        var okCount = 0, dupCount = 0, skipCount = 0;
        var doDedupe = !mask.querySelector('#dedupe') || mask.querySelector('#dedupe').checked;
        var sig = function (r) {
          return [r.date || '', String(r.title || '').trim(), String(r.party || '').trim(), Math.round((+r.amount || 0) * 100) / 100].join('|');
        };
        var seen = {};
        if (doDedupe) FB.records(k).forEach(function (r) { seen[sig(r)] = 1; });
        rows.forEach(function (r) {
          var rec = {};
          head.forEach(function (hn, i) {
            var key = map[i];
            if (!key) return;
            var f = FB.fields(k).filter(function (x) { return x.k === key; })[0] || {};
            var v = r[i];
            if (f.type === 'date') {
              if (v instanceof Date) v = fmtDate(v);
              else v = String(v).replace(/[\/.]/g, '-').slice(0, 10);
            } else if (f.type === 'money' || f.type === 'number' || f.type === 'percent') {
              v = +String(v).replace(/[¥￥,%\s]/g, '') || 0;
            } else {
              v = v == null ? '' : String(v).trim();
            }
            rec[key] = v;
          });
          if (!rec.date || !rec.title) { skipCount++; return; }
          if (!rec.status) rec.status = '已完成';
          if (doDedupe) {
            var s = sig(rec);
            if (seen[s]) { dupCount++; return; }
            seen[s] = 1;
          }
          FB.addRecord(k, rec);
          okCount++;
        });
        closeModal(mask);
        render();
        var msg = '已导入 ' + okCount + ' 条记录';
        if (dupCount) msg += '，跳过 ' + dupCount + ' 条重复';
        if (skipCount) msg += '，' + skipCount + ' 条缺日期/事项未导入';
        if (madeFields.length) msg += '，新增字段：' + madeFields.join('、');
        toast(msg);
      });
    }
    function fmtDate(d) {
      return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    }
  }

  /* ---------------- 月结向导 ---------------- */
  // E-5：报销单付款 → 自动生成资金流出
  function doPayExpense(id) {
    var rec = (FB.monthly('expense', ST.month).filter(function (r) { return r.id === id; })[0]);
    if (!rec) return;
    var rest = (+rec.amount || 0) - (+rec.paid || 0);
    if (rest <= 0.005) { toast('这笔报销已经全部付过了', 'warn'); return; }
    var res = FB.payExpense(id);
    toast('已付款 ' + moneyFmt(rest) + '，并生成一条资金流出记录', 'ok');
    render();
  }

  // E-7：银行对账自动勾对
  function doBankMatch() {
    var r = FB.bankMatch(ST.month);
    if (!r.total) { toast('本月没有对账记录', 'warn'); return; }
    toast('已勾对 ' + r.done + ' / ' + r.total + ' 笔' + (r.todo ? '，' + r.todo + ' 笔仍待核对' : '，全部账实一致'), r.todo ? 'warn' : 'ok');
    render();
  }

  // v15：模块开关 —— 关掉暂时不用的模块，侧栏与总览流程卡不再显示；数据与报表不受影响
  /* v57：模式切换 */
  function openMode() {
    var mi = FB.modeInfo();
    var cards = ['basic', 'full'].map(function (k) {
      var sp = k === 'basic'
        ? { name: '基本模式', sub: '一个人做账：收、付、票、税、报表', desc: '9 个日常模块 + 常用工具。侧栏更短、工具栏更干净，一人做全盘不迷路。' }
        : { name: '完整模式', sub: '全部模块与高级工具', desc: '15 个模块全开：成本、预算、工资、资金预测、银行对账、发票查验，加净头寸、经营总结 PPT。' };
      var on = mi.mode === k;
      return '<button class="mode-card' + (on ? ' on' : '') + '" data-mode-pick="' + k + '">' +
        '<div class="mode-card-head"><b>' + sp.name + '</b>' + (on ? '<span class="mode-on">当前</span>' : '') + '</div>' +
        '<div class="mode-card-sub">' + sp.sub + '</div>' +
        '<div class="mode-card-desc">' + sp.desc + '</div></button>';
    }).join('');
    var hidden = mi.mode === 'basic' ? mi.hiddenMods : [];
    var body =
      '<div class="mode-cards">' + cards + '</div>' +
      '<div class="rpt-note-s">切模式只改「看到哪些入口」：<b>数据一条不删、报表口径不变</b>，切回完整模式你原来的模块开关原样还在。' +
      (hidden.length ? ('当前基本模式隐藏了：' + hidden.map(function (k) { return FB.moduleName(k); }).join('、') + '。') : '') +
      '</div>';
    var mk = modal({
      eyebrow: '模式', title: '用哪种模式',
      sub: '一人做账选基本模式；要成本、预算、工资、预测再切完整模式', size: 'wide',
      body: body, footer: '<button class="btn ghost" data-close>关闭</button>'
    });
    $$('[data-mode-pick]', mk).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-mode-pick');
        if (k === FB.mode()) { closeModal(mk); return; }
        if (!FB.setMode(k)) { toast('切换失败', 'err'); return; }
        closeModal(mk);
        renderNav();
        toast(k === 'basic' ? '已切到基本模式：只留日常九模块' : '已切到完整模式：模块全开', 'ok');
        if (!FB.moduleEnabled(ST.mod)) go('overview'); else render();
      });
    });
  }

  function openModules() {
    var all = FB.modules();
    var mi0 = FB.modeInfo();
    var hiddenByMode = mi0.hiddenMods || [];
    var rows = all.map(function (m) {
      var n = (FB.db.records[m.k] || []).length;
      var on = FB.moduleEnabled(m.k);
      // v66：模块被当前模式挡掉时，勾选框置灰并说清原因 ——
      // 原来勾了没有任何反应，用户以为按钮坏了。
      var blocked = hiddenByMode.indexOf(m.k) >= 0;
      return '<label class="me-row' + (blocked ? ' me-blocked' : '') + '"><input type="checkbox" class="mod-chk" data-k="' + esc(m.k) + '"' +
        (on ? ' checked' : '') + (blocked ? ' disabled' : '') + '>' +
        '<span class="me-mod">' + esc(m.badge) + '</span>' +
        '<span class="me-title">' + esc(FB.moduleName(m.k)) + '</span>' +
        '<span class="me-gap">' + (blocked ? '基本模式不显示' : n + ' 条') + '</span></label>';
    }).join('');
    // v16：按业务形态一键配 —— 小公司不该一上来面对 15 个模块
    var presetBtns = FB.modulePresets().map(function (p) {
      return '<button class="btn ghost sm mod-preset" data-preset="' + esc(p.k) + '" title="' + esc(p.sub) + '">' + esc(p.name) + '</button>';
    }).join('');
    var mi = FB.modeInfo();
    var modeRow = '<div class="mode-row"><span>当前模式</span><b>' + mi.name + '</b>' +
      '<i>' + (mi.mode === 'basic' ? '一人做账，只显示日常九模块' : '全部模块都可用') + '</i>' +
      '<button class="btn ghost sm" data-act="mode">切换模式</button></div>';
    var body = modeRow +
      '<p class="modal-text">关掉暂时不用的模块，侧栏和总览流程卡就不再显示它。<b>数据不会删除</b>，报表照常按已有数据计算；要用的时候勾回来即可。</p>' +
      '<div class="mod-presets"><span class="mod-presets-label">一键预设</span>' + presetBtns + '</div>' +
      '<div class="me-list mod-list">' + rows + '</div>' +
      '<p class="me-hint">「财务总览」固定保留。关掉模块只影响入口与展示，不影响利润表、资产负债表、勾稽校验的口径；搜索默认也只搜启用的模块（想翻历史单据搜「@全部 关键词」）。' +
      (hiddenByMode.length ? '灰掉的 ' + hiddenByMode.length + ' 个模块是基本模式下不显示的，切「完整模式」才能勾。' : '') + '</p>';
    var mask = modal({
      eyebrow: '模块开关', title: '模块开关',
      sub: 'v15 新增：15 个模块可单独启用 / 停用',
      body: body, footer: '<button class="btn primary" data-close>完成</button>'
    });
    $$('.mod-preset', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var res = FB.applyModulePreset(b.getAttribute('data-preset'));
        if (!res) return;
        toast('已应用预设：启用 ' + res.on + ' 个模块');
        renderNav();
        if (ST.mod !== 'overview' && !FB.moduleEnabled(ST.mod)) go('overview');
        else render();
        // 重新渲染勾选状态
        $$('.mod-chk', mask).forEach(function (c) {
          c.checked = FB.moduleEnabled(c.getAttribute('data-k'));
        });
      });
    });
    $$('.mod-chk', mask).forEach(function (c) {
      c.addEventListener('change', function () {
        var k = c.getAttribute('data-k');
        FB.setModuleEnabled(k, c.checked);
        renderNav();
        if (ST.mod !== 'overview' && !FB.moduleEnabled(ST.mod)) go('overview');
        else render();
        toast(c.checked ? '已启用「' + FB.moduleName(k) + '」' : '已停用「' + FB.moduleName(k) + '」，数据保留');
      });
    });
  }

  /* v66：预算与目标可编辑。原来这两组数全库只有读（kpi 的「预算占用」「收入目标达成」、
     报表的「预算执行」都读它们），却没有任何入口能改，新账套还继承了演示的 860 万 / 1440 万。 */
  /* v70：税率与价税口径。以前附加税费率 12%、所得税率 5% 只写在代码里，界面上完全改不了。 */
  function rateSecHTML() {
    var r = FB.rateSettings ? FB.rateSettings() : { priceBasis: 'gross', defaultTaxRate: 13, surtaxRate: 12, citRate: 5 };
    var opt = function (v, t, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + t + '</option>'; };
    return '<div class="bs-sec"><div class="bs-h">税率与口径</div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_basis">对账单金额口径</label>' +
      '<select class="inp" id="bs_basis">' + opt('gross', '含税（对账单上的金额包含税）', r.priceBasis) + opt('net', '不含税（对账单上的金额已经是净额）', r.priceBasis) + '</select>' +
      '<span class="fhint">含税时，导入对账单会按税率拆成「收入 + 应交增值税」，应收仍按含税全额记</span></div>' +
      '<div class="field"><label for="bs_defrate">默认税率</label>' +
      '<input class="inp num" id="bs_defrate" type="number" step="0.01" value="' + (r.defaultTaxRate > 0 ? esc(r.defaultTaxRate) : '') + '" placeholder="留空 = 不拆"><span class="fhint">留空 = 不替人猜税率（推荐）。只有想「没填就按这个拆」时才填，比如 1 / 3 / 6</span></div>' +
      '</div>' +
      '<div class="field"><label for="bs_rates">常用税率档位</label>' +
      '<input class="inp" id="bs_rates" type="text" value="' + esc((FB.rateOptions ? FB.rateOptions() : []).join(' ')) + '" placeholder="13% 9% 6% 3% 1% 免税">' +
      '<span class="fhint">用空格或逗号分隔，可自己加 3.5%、1.5% 这种非标准档；这一行就是录入时税率下拉里的选项</span></div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_surtax">附加税费率</label>' +
      '<input class="inp num" id="bs_surtax" type="number" step="0.01" value="' + esc(r.surtaxRate) + '"><span class="fhint">城建税 + 教育费附加 + 地方附加，合计一般是应交增值税的 12%（%），小微可减半</span></div>' +
      '<div class="field"><label for="bs_cit">企业所得税率</label>' +
      '<input class="inp num" id="bs_cit" type="number" step="0.01" value="' + esc(r.citRate) + '"><span class="fhint">小微 5%（%），一般 25%；只影响「本季所得税参考」</span></div>' +
      '</div></div>';
  }

  /* v79：差额口径 + 账户档案。抹零/取整/现金折扣、有票账户与现金零钱箱都在这一节。 */
  function diffSecHTML() {
    var d = FB.diffSettings ? FB.diffSettings() : { policy: 'expense', crossParty: false, capPct: 5 };
    var accs = FB.accountList ? FB.accountList() : [];
    var opt = function (v, t, cur) { return '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + t + '</option>'; };
    var accRows = accs.map(function (a) {
      return '<div class="acc-row" data-name="' + esc(a.name) + '">' +
        '<span class="acc-name">' + esc(a.name) + '</span>' +
        '<select class="inp acc-kind">' + opt('bill', '有票（票据齐全）', a.kind) + opt('mixed', '大部分有票（银行，个别笔无票）', a.kind) + opt('cash', '现金（零钱箱）', a.kind) + '</select>' +
        '<button class="btn ghost sm acc-del" type="button">删除</button></div>';
    }).join('');
    return '<div class="bs-sec"><div class="bs-h">差额口径（抹零 / 取整 / 现金折扣）</div>' +
      '<p class="field-hint">客户欠 12,258 付 12,000 是常态。以前差额只能一直挂在单上；这里定它去哪儿。' +
      '差额只在「整户结清、且差额占比不超过下面的上限」时自动冲平，超过就如实留着让人看。</p>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_diffpol">差额去向</label>' +
      '<select class="inp" id="bs_diffpol">' +
      opt('expense', '落营业外支出 / 营业外收入（推荐）', d.policy) +
      opt('hold', '只挂账，不动损益', d.policy) +
      opt('off', '关掉自动差额，余额继续挂在单上', d.policy) + '</select>' +
      '<span class="fhint">少收的记营业外支出-现金折扣，少付/多收的记营业外收入-供应商让步；挂账只是台账留痕</span></div>' +
      '<div class="field"><label for="bs_diffcap">自动冲平上限</label>' +
      '<input class="inp num" id="bs_diffcap" type="number" step="0.1" value="' + esc(d.capPct) + '"><span class="fhint">差额占整户未结余额超过这个百分比就不自动冲（%）。默认 5%，防大额差异被当抹零洗掉</span></div>' +
      '</div>' +
      '<label class="chk"><input type="checkbox" id="bs_cross"' + (d.crossParty ? ' checked' : '') + '> 允许跨户对冲：钱不够冲自己的单时，接着冲别家的单（同户优先，A 付的其实是 B 的货款）</label>' +
      '</div>' +
      '<div class="bs-sec"><div class="bs-h">账户档案（有票 / 现金 两条线）</div>' +
      '<p class="field-hint">有票账户（银行）走对账单与票账对照；现金零钱箱（微信、备用金）只记收支，不进票账勾稽。' +
      '余额表会按这两条线分别小计。</p>' +
      '<div class="acc-list" id="bs_acclist">' + (accRows || '<div class="bc2-empty">还没有账户</div>') + '</div>' +
      '<div class="acc-add"><input class="inp" id="bs_newacc" placeholder="新账户名，如 微信 / N 银行"><select class="inp" id="bs_newkind"><option value="bill">有票（银行）</option><option value="cash">现金（零钱箱）</option></select>' +
      '<button class="btn ghost sm" type="button" id="bs_addacc">添加</button></div>' +
      '</div>';
  }

  function openBudgetSet() {
    var b = FB.budgets() || {}, t = FB.targets() || {};
    var years = [];
    var yNow = new Date().getFullYear();
    for (var i = -1; i <= 2; i++) years.push(String(yNow + i));
    Object.keys(b.annual || {}).concat(Object.keys((t.income) || {})).forEach(function (y) {
      if (years.indexOf(y) < 0) years.push(y);
    });
    years.sort();

    function yRow(label, hint, obj, y, unit) {
      var v = obj && obj[y] != null ? obj[y] : '';
      return '<div class="field"><label for="bs_' + unit + '_' + y + '">' + esc(label) + ' · ' + y + '</label>' +
        '<input class="inp num" id="bs_' + unit + '_' + y + '" data-y="' + y + '" data-k="' + unit + '" type="number" step="0.01" value="' + esc(v) + '" placeholder="不填 = 不设">' +
        (hint ? '<span class="fhint">' + esc(hint) + '</span>' : '') + '</div>';
    }

    var body =
      '<p class="modal-text">这两个数只影响「收入目标达成」「预算占用」「预算执行」三处显示。<b>不填就不显示达成率</b>，不会凭空给你造一个目标。' +
      '换了公司、换了年份，随时回来改。</p>' +
      '<div class="bs-sec"><div class="bs-h">收入目标（按年）</div>' +
      '<div class="init-grid">' + years.map(function (y) { return yRow('年度收入目标', '整年想做到多少收入', t.income, y, 'inc'); }).join('') + '</div></div>' +
      '<div class="bs-sec"><div class="bs-h">费用预算</div>' +
      '<div class="init-grid">' +
      '<div class="field"><label for="bs_month">每月费用预算</label>' +
      '<input class="inp num" id="bs_month" type="number" step="0.01" value="' + esc(b.expenseMonthly || '') + '" placeholder="不填 = 不设">' +
      '<span class="fhint">算「预算占用」的分母；填 0 或留空就不显示这个指标</span></div>' +
      '</div>' +
      '<div class="init-grid">' + years.map(function (y) { return yRow('年度费用预算', '可选，用于年度视角', b.annual, y, 'bud'); }).join('') + '</div></div>' +
      rateSecHTML() +
      diffSecHTML() +
      '<div class="gd-tip">当前生效：收入目标 ' + (years.map(function (y) { return t.income && t.income[y] ? y + ' 年 ' + moneyFmt(t.income[y]) : ''; }).filter(Boolean).join('、') || '未设') +
      '；月度费用预算 ' + (b.expenseMonthly ? moneyFmt(b.expenseMonthly) : '未设') + '。</div>';

    var mask = modal({
      eyebrow: '账套与设置', title: '预算与目标',
      sub: '不填就不显示达成率；填了以后 KPI 与报表立刻按这个算',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="bsSave">保存</button>'
    });

    // v79：账户增删（改完立刻重绘这一节，不必关modal再进）
    var accBox = mask.querySelector('#bs_acclist');
    var redrawAcc = function () {
      var list = FB.accountList();
      accBox.innerHTML = list.length ? list.map(function (a) {
        return '<div class="acc-row" data-name="' + esc(a.name) + '">' +
          '<span class="acc-name">' + esc(a.name) + '</span>' +
          '<select class="inp acc-kind"><option value="bill"' + (a.kind === 'bill' ? ' selected' : '') + '>有票（银行）</option>' +
          '<option value="cash"' + (a.kind === 'cash' ? ' selected' : '') + '>现金（零钱箱）</option></select>' +
          '<button class="btn ghost sm acc-del" type="button">删除</button></div>';
      }).join('') : '<div class="bc2-empty">还没有账户</div>';
    };
    var addBtn = mask.querySelector('#bs_addacc');
    if (addBtn) addBtn.addEventListener('click', function () {
      var nEl = mask.querySelector('#bs_newacc'), kEl = mask.querySelector('#bs_newkind');
      var n = String(nEl.value || '').trim();
      if (!n) { toast('先写个账户名', 'warn'); return; }
      FB.setAccount(n, kEl.value);
      nEl.value = '';
      redrawAcc();
      toast('已添加账户「' + n + '」', 'ok');
    });
    if (accBox) {
      accBox.addEventListener('click', function (ev) {
        var del = ev.target.closest && ev.target.closest('.acc-del');
        if (!del) return;
        var row = del.closest('.acc-row');
        var nm = row.getAttribute('data-name');
        FB.delAccount(nm);
        redrawAcc();
        toast('已删除账户「' + nm + '」', 'ok');
      });
      accBox.addEventListener('change', function (ev) {
        var sel = ev.target.closest && ev.target.closest('.acc-kind');
        if (!sel) return;
        var row = sel.closest('.acc-row');
        FB.setAccount(row.getAttribute('data-name'), sel.value);
      });
    }

    mask.querySelector('#bsSave').addEventListener('click', function () {
      var inc = {}, bud = {};
      $$('input[data-k]', mask).forEach(function (el) {
        var k = el.getAttribute('data-k'), y = el.getAttribute('data-y');
        var v = el.value === '' ? 0 : +el.value;
        if (!isFinite(v) || v < 0) v = 0;
        if (k === 'inc') inc[y] = v; else bud[y] = v;
      });
      var mEl = mask.querySelector('#bs_month');
      var mv = mEl.value === '' ? 0 : +mEl.value;
      if (!isFinite(mv) || mv < 0) mv = 0;
      FB.setBudget({ annual: bud, expenseMonthly: mv });
      FB.setTarget({ income: inc });
      // v70：税率与口径一起存（含税 / 不含税决定对账单导入时拆不拆税）
      var pb = mask.querySelector('#bs_basis'), dt = mask.querySelector('#bs_defrate');
      var st = mask.querySelector('#bs_surtax'), ct = mask.querySelector('#bs_cit');
      var patch = {};
      if (pb) patch.priceBasis = pb.value;
      [['defaultTaxRate', dt], ['surtaxRate', st], ['citRate', ct]].forEach(function (pair) {
        if (!pair[1]) return;
        var v = pair[1].value === '' ? null : +pair[1].value;
        if (v != null && isFinite(v) && v >= 0 && v <= 100) patch[pair[0]] = v;
      });
      /* v87：patch 之前只是拼出来、忘了真正写进去 —— 勾稽/报表一直用默认 12%/5%，
         改了保存也不生效（e2e「v70 附加税费率改成功」两项红了好几版才发现）。 */
      if (Object.keys(patch).length) FB.setRateSettings(patch);
      /* v80：留空 = 不设默认税率（不拆税）。setRateSettings 里空值会被跳过，
         所以这里显式写 0 表示「关掉猜税率」。放 patch 之后，空值才算数。 */
      var dtEl = mask.querySelector('#bs_defrate');
      if (dtEl && String(dtEl.value).trim() === '') {
        FB.setRateSettings({ defaultTaxRate: 0 });
      }
      var rtEl = mask.querySelector('#bs_rates');
      if (rtEl && FB.setRateOptions) FB.setRateOptions(rtEl.value);
      // v79：差额口径与账户档案一起存
      var dpol = mask.querySelector('#bs_diffpol'), dcap = mask.querySelector('#bs_diffcap');
      var crossEl = mask.querySelector('#bs_cross');
      FB.setDiffSettings({
        diffPolicy: dpol ? dpol.value : undefined,
        diffCap: dcap ? dcap.value : undefined,
        crossParty: crossEl ? crossEl.checked : undefined
      });
      var accs = [];
      $$('.acc-row', mask).forEach(function (row) {
        accs.push({ name: row.getAttribute('data-name'), kind: row.querySelector('.acc-kind').value });
      });
      accs.forEach(function (a) { FB.setAccount(a.name, a.kind, { silent: true }); });
      FB.save && FB.save(true);
      closeModal(mask);
      toast('预算与目标已保存');
      render();
    });
  }

  // v21：外观配色（三档主题 + 跟随系统）。只改显示，不动任何数据。
  function openTheme() {
    var cur = themePref();
    var lv = levelOf(cur);
    var curT = themeOf(cur);
    var special = THEMES.filter(function (t) { return t.lv === undefined; });
    var cards = special.map(function (t) {
      var sw = t.sw.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('');
      return '<button type="button" class="theme-card' + (t.k === cur ? ' on' : '') + '" data-theme-k="' + esc(t.k) + '">' +
        '<span class="theme-swatch">' + sw + '</span>' +
        '<span class="theme-name">' + esc(t.name) + '</span>' +
        '<span class="theme-sub">' + esc(t.sub) + '</span></button>';
    }).join('');
    var lvIdx = lv < 0 ? 2 : lv;
    var ticks = LIGHT_LEVELS.map(function (k, i) {
      return '<button type="button" class="lv-tick' + (i === lv ? ' on' : '') + '" data-lvk="' + i + '">' + esc(themeOf(k).name) + '</button>';
    }).join('');
    var nowTxt = curT ? (lv < 0 ? '当前：' + curT.name : curT.name + ' · ' + (curT.sub || '')) : '';
    var w = nightWindow();
    var body =
      '<p class="modal-text">配色只改显示，不影响任何数据、报表口径与导出结果。选择记在这台浏览器上，换账套、重开都保留。</p>' +
      '<div class="theme-level">' +
        '<div class="lv-head"><span class="lv-title">底色深浅</span><span class="lv-now" id="lvNow">' + esc(nowTxt) + '</span></div>' +
        '<input type="range" class="lv-range" id="lvRange" min="0" max="4" step="1" value="' + lvIdx + '" aria-label="底色深浅">' +
        '<div class="lv-ticks" id="lvTicks">' + ticks + '</div>' +
        '<p class="field-hint">五档都过了对比度体检（正文档次 11.7–16.6:1）：往左更白更清楚，往右更暖更省眼。拖动即时生效。</p>' +
      '</div>' +
      '<p class="lv-title lv-sep">特殊模式</p>' +
      '<div class="theme-grid">' + cards + '</div>' +
      '<div class="theme-night-row"><span class="tnr-label">「按时间切换」的夜间时段</span>' +
        '<input type="time" class="inp tnr-inp" id="ntFrom" value="' + esc(w.from) + '">' +
        '<span class="tnr-sep">至</span>' +
        '<input type="time" class="inp tnr-inp" id="ntTo" value="' + esc(w.to) + '">' +
        '<span class="tnr-hint">跨零点也可以（如 19:00 至 07:00）</span></div>' +
      '<p class="me-hint">「护眼米纸」把纯白卡片换成暖米色、正文对比从 16.6:1 压到 12:1；「羊皮纸」再暖一档，连续记账几小时最舒服；「夜间」适合弱光；「按时间切换」到点自动转夜间，不用手动改。</p>';
    var mask = modal({
      eyebrow: '外观配色', title: '外观配色',
      sub: 'v21.3：底色深浅可拖 · 夜间 / 跟随系统 / 按时间',
      body: body, footer: '<button class="btn primary" data-close>关闭</button>'
    });
    function pickLevel(i) {
      i = Math.max(0, Math.min(LIGHT_LEVELS.length - 1, i | 0));
      var k = LIGHT_LEVELS[i];
      applyTheme(k, true);
      var t = themeOf(k) || { name: k, sub: '' };
      $('#lvNow', mask).textContent = t.name + ' · ' + t.sub;
      $('#lvRange', mask).value = String(i);
      $('#lvRange', mask).setAttribute('aria-valuetext', t.name + ' · ' + t.sub);
      $$('.lv-tick', mask).forEach(function (x) { x.classList.toggle('on', +x.getAttribute('data-lvk') === i); });
      $$('[data-theme-k]', mask).forEach(function (x) { x.classList.remove('on'); });
    }
    var rangeEl = $('#lvRange', mask);
    rangeEl.setAttribute('aria-valuetext', lvIdx >= 0 ? (themeOf(LIGHT_LEVELS[lvIdx]) || {}).name || '' : '自定义');
    rangeEl.addEventListener('input', function () { pickLevel(+this.value); });
    // 键盘：← → 原生微调；1-5 直选；弹窗打开时把焦点放在滑杆上（鼠标点开时不会出现焦点环）
    rangeEl.addEventListener('keydown', function (e) {
      if (/^[1-5]$/.test(e.key)) { e.preventDefault(); pickLevel(+e.key - 1); }
      else if (e.key === 'Home') { e.preventDefault(); pickLevel(0); }
      else if (e.key === 'End') { e.preventDefault(); pickLevel(LIGHT_LEVELS.length - 1); }
    });
    setTimeout(function () { try { rangeEl.focus({ preventScroll: true }); } catch (e) { rangeEl.focus(); } }, 30);
    $$('.lv-tick', mask).forEach(function (x) {
      x.addEventListener('click', function () { pickLevel(+x.getAttribute('data-lvk')); });
    });
    $$('[data-theme-k]', mask).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-theme-k');
        var applied = applyTheme(k, true);
        var nm = (themeOf(k) || {}).name || k;
        toast('已切换为「' + nm + '」' + (k === 'auto' && applied === 'night' ? '（系统当前是深色，实际用夜间）' : ''));
        $$('[data-theme-k]', mask).forEach(function (x) { x.classList.toggle('on', x === b); });
        $$('.lv-tick', mask).forEach(function (x) { x.classList.remove('on'); });
        $('#lvNow', mask).textContent = '当前：' + nm;
      });
    });
    function saveNight() {
      var a = $('#ntFrom', mask).value, z = $('#ntTo', mask).value;
      if (hm(a) < 0 || hm(z) < 0) { toast('时间格式不对', 'err'); return; }
      try { localStorage.setItem(NIGHT_KEY, a + '-' + z); } catch (e) { /* 存不下 */ }
      if (themePref() === 'time') applyTheme('time', false);
      toast('夜间时段已设为 ' + a + ' 至 ' + z);
    }
    $('#ntFrom', mask).addEventListener('change', saveNight);
    $('#ntTo', mask).addEventListener('change', saveNight);
  }

  // E-8/E-9：月末处理入口（损益补齐 + 折旧计提）
  // v15：补齐清单改成可勾选、折旧按资产列出缺口月份、关账月提前拦截并说清原因
  function openMonthEnd() {
    var m = ST.month;
    var gap = FB.pnlGap(m);
    var links = FB.pnlLinkStatus(m);
    var unlinked = links.filter(function (x) { return !x.linked; });
    var closed = FB.isClosed(m);
    var pend = FB.depreciationPending(m);
    var pendMonths = pend.reduce(function (s, p) { return s + p.pending; }, 0);
    var pendAmt = pend.reduce(function (s, p) { return s + p.amount; }, 0);
    var doneThisMonth = (FB.db.records.asset || []).filter(function (r) {
      return r.source === 'depreciation' && r.depMonth === m && r.status !== '已作废';
    });
    var doneAmt = doneThisMonth.reduce(function (s, r) { return s + (+r.dep || 0); }, 0);

    var closedHint = closed
      ? '<div class="me-warn">本月已关账：计提与补挂都会被拦截。要改请先到「月结与期初余额」取消关账。</div>'
      : '';

    var rows = unlinked.slice(0, 80).map(function (x) {
      return '<label class="me-row"><input type="checkbox" class="me-chk" value="' + esc(x.mod + ':' + x.id) + '" checked>' +
        '<span class="me-mod ' + (x.mod === 'income' ? 'in' : 'out') + '">' + (x.mod === 'income' ? '收' : '费') + '</span>' +
        '<span class="me-title">' + esc(x.title || '（无摘要）') + '</span>' +
        '<span class="me-amt num">' + moneyFmt(x.amount) + '</span></label>';
    }).join('');
    var listHTML = unlinked.length
      ? '<div class="me-list">' + rows + (unlinked.length > 80 ? '<p class="me-hint">只列出前 80 笔，其余用「全部补齐」。</p>' : '') + '</div>'
      : '<p class="me-hint">本月收入费用都有落点了，没有待补齐的单据。</p>';

    var depRows = pend.map(function (p) {
      return '<div class="me-row"><span class="me-mod dep">提</span><span class="me-title">' + esc(p.title || '（未命名资产）') + '</span>' +
        '<span class="me-gap">缺 ' + p.pending + ' 个月' +
        (p.pending > 1 ? '（' + esc(p.months[0]) + ' ~ ' + esc(p.months[p.months.length - 1]) + '）' : '') + '</span>' +
        '<span class="me-amt num">' + moneyFmt(p.amount) + '</span></div>';
    }).join('');

    var body =
      '<p class="modal-text">两件事：把本月<b>没联动资金/往来</b>的收入费用补上落点（E-8），按直线法<b>计提折旧</b>（E-9）。都是可选操作，随时能撤销。</p>' +
      closedHint +
      '<div class="me-block">' +
      '<div class="me-head"><b>一、损益补齐</b><span class="me-badge' + (Math.abs(gap) > 0.005 ? ' warn' : ' ok') + '">当前平衡差额 ' + moneyFmt(gap) + '</span></div>' +
      '<p class="me-hint">未补齐 ' + unlinked.length + ' / ' + links.length + ' 笔。勾选后补齐：按实际收付生成资金流水，或挂应收/应付往来。</p>' +
      listHTML +
      (unlinked.length ? '<div class="me-actions">' +
        '<button class="btn ghost sm" id="meSelFund">补齐选中 · 资金</button>' +
        '<button class="btn ghost sm" id="meSelArap">补齐选中 · 往来</button>' +
        '<button class="btn ghost sm" id="meAllFund">全部补齐 · 资金</button>' +
        '<button class="btn ghost sm" id="meAllArap">全部补齐 · 往来</button>' +
        '<button class="btn link sm" id="meSelAll" type="button">全选/取消</button>' +
        '</div>' : '') +
      '<p class="me-warn">提示：演示账套或已手工录过资金流水的单据，补挂会重复计算资产、让差额扩大而非收敛。补齐前请先确认。</p></div>' +

      '<div class="me-block">' +
      '<div class="me-head"><b>二、折旧计提</b><span class="me-badge' + (pend.length ? '' : ' ok') + '">' +
        (pend.length ? '待提 ' + pend.length + ' 台 · 缺 ' + pendMonths + ' 个月 · 约 ' + moneyFmt(pendAmt) : '本月已提清') + '</span></div>' +
      '<p class="me-hint">直线法：原值 ÷ 折旧年限 ÷ 12。当月增加的资产下月起提，处置当月照提、次月停提；已提满自动停。计提记录进固定资产模块，按「费用归属」进利润表，同步进资产负债表累计折旧；折旧非付现，不生成资金流水。</p>' +
      (depRows ? '<div class="me-list">' + depRows + '</div>' : '') +
      '<p class="me-hint">本月已提 ' + doneThisMonth.length + ' 条 · ' + moneyFmt(doneAmt) + '。点「计提」会把历史漏提的月份一并补齐。</p>' +
      '<div class="me-actions"><button class="btn ghost sm" id="meDep"' + (pend.length ? '' : ' disabled') + '>计提 ' + U.mLabel(m) + ' 折旧</button>' +
      '<button class="btn ghost sm" id="meDepUndo"' + (doneThisMonth.length ? '' : ' disabled') + '>撤销本次计提</button></div></div>' +

      '<div class="me-block"><div class="me-head"><b>最近操作</b></div><div id="meUndo" class="me-undo">' +
      (FB.canUndo() ? esc(FB.undoLabel()) : '暂无可撤销操作') + '</div>' +
      '<button class="btn ghost sm" id="meUndoBtn"' + (FB.canUndo() ? '' : ' disabled') + '>撤销上一步</button></div>';

    var mask = modal({
      eyebrow: '月末处理', title: '月末处理 · ' + U.mLabel(m),
      sub: 'v15：补齐可勾选、折旧补提漏月、关账月提前拦截。两步都是可选、可撤销。',
      body: body, footer: '<button class="btn primary" data-close>完成</button>'
    });

    function refresh() {
      closeModal(mask);
      FB.reload();
      openMonthEnd();
    }
    function checkedIds() {
      return $$('.me-chk', mask).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    }
    function selLink(mode) {
      var ids = checkedIds();
      if (!ids.length) { toast('先勾选要补齐的单据', 'warn'); return; }
      if (closed) { toast('本月已关账，先取消关账再补齐', 'warn'); return; }
      var res = FB.linkPnlMany(m, mode, ids);
      toast('补齐 ' + res.done + ' 笔' + (res.skipped ? '，跳过 ' + res.skipped + ' 笔' : '') +
        ' · 差额 ' + moneyFmt(FB.pnlGap(m)), res.done ? 'ok' : 'warn');
      refresh();
    }
    function allLink(mode) {
      if (!unlinked.length) { toast('本月没有待补齐的收入费用', 'warn'); return; }
      if (closed) { toast('本月已关账，先取消关账再补齐', 'warn'); return; }
      var res = FB.linkPnlAll(m, mode);
      toast('补齐 ' + res.done + ' 笔' + (res.skipped ? '，跳过 ' + res.skipped + ' 笔' : '') +
        ' · 差额 ' + moneyFmt(res.gapBefore) + ' → ' + moneyFmt(res.gapAfter), 'ok');
      refresh();
    }
    if ($('#meSelFund', mask)) $('#meSelFund', mask).addEventListener('click', function () { selLink('fund'); });
    if ($('#meSelArap', mask)) $('#meSelArap', mask).addEventListener('click', function () { selLink('arap'); });
    if ($('#meAllFund', mask)) $('#meAllFund', mask).addEventListener('click', function () { allLink('fund'); });
    if ($('#meAllArap', mask)) $('#meAllArap', mask).addEventListener('click', function () { allLink('arap'); });
    if ($('#meSelAll', mask)) $('#meSelAll', mask).addEventListener('click', function () {
      var all = $$('.me-chk', mask);
      var on = all.some(function (c) { return !c.checked; });
      all.forEach(function (c) { c.checked = on; });
    });
    function runDep() {
      var res = FB.runDepreciation(m);
      if (res.blocked === 'closed') { toast('本月已关账，先取消关账再计提', 'warn'); return; }
      if (!res.total) { toast('没有可计提的折旧（已提满、未到起提月或资产已停用/处置）', 'warn'); return; }
      toast('已计提 ' + res.total + ' 条，合计 ' + moneyFmt(res.amount) +
        (res.backfilled ? '（含补提往月 ' + res.backfilled + ' 个月）' : '') +
        (res.closedSkipped ? '，' + res.closedSkipped + ' 个月已关账被跳过' : ''), 'ok', {
        action: '撤销',
        onAction: function () {
          var u = FB.undoDepreciation(m);
          toast(u ? '已撤销 ' + u.removed + ' 条计提记录' : '本月没有可撤销的计提', u ? 'ok' : 'warn');
          if (u) refresh();
        }
      });
      refresh();
    }
    // v16：补提量大的时候先确认 —— 演示账套一点就是 500+ 条记录，容易误触
    function askDep() {
      if (closed) { toast('本月已关账，先取消关账再计提', 'warn'); return; }
      if (pendMonths <= 50) { runDep(); return; }
      var m2 = modal({
        eyebrow: '折旧计提确认', title: '一次补提 ' + pendMonths + ' 个月',
        sub: '按直线法逐月补记，记录进固定资产模块',
        body: '<p class="modal-text">涉及 <b>' + pend.length + '</b> 台资产、<b>' + pendMonths + '</b> 个月，预计计提 <b>' + moneyFmt(pendAmt) + '</b>，将生成 <b>' + pendMonths + '</b> 条折旧记录。</p>' +
          '<p class="me-hint">计提完会留一条带「撤销」的提示，误点也能整批撤回。</p>',
        footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="depOk">确认计提</button>'
      });
      $('#depOk', m2).addEventListener('click', function () { closeModal(m2); runDep(); });
    }
    $('#meDep', mask).addEventListener('click', askDep);
    $('#meDepUndo', mask).addEventListener('click', function () {
      var res = FB.undoDepreciation(m);
      toast(res ? '已撤销 ' + res.removed + ' 条计提记录' : '本月没有可撤销的计提', res ? 'ok' : 'warn');
      refresh();
    });
    $('#meUndoBtn', mask).addEventListener('click', function () {
      var e = FB.undo();
      toast(e ? '已撤销：' + (e.label || e.type) : '没有可撤销的操作', e ? 'ok' : 'warn');
      if (e) refresh();
    });
  }

  /* ---------------- 资产卡片 / 处置（v16） ----------------
     以前资产只能看表格里几列数字，看不到「这台设备已经提了多少、还剩几个月、净值多少」，
     卖掉也只能手改状态。资产卡片把这几个数算给你看，处置直接生成损益。 */
  function openAssetCard(id) {
    var a = (FB.records('asset') || []).filter(function (r) { return r.id === id; })[0];
    if (!a) { toast('找不到这台资产', 'warn'); return; }
    var isDepRec = a.source === 'depreciation';
    var orig = +a.original || 0;
    var acc = isDepRec ? (+a.dep || 0) : FB.assetAccum(id, ST.month);
    var plan = FB.depreciationPlan(id, ST.month);
    var life = +a.life || 0;
    var monthly = plan ? plan.monthly : (life && orig ? orig / life / 12 : 0);
    var start = FB.depStartMonth(a);
    var em = start && start <= ST.month
      ? (parseInt(ST.month.slice(0, 4), 10) * 12 + parseInt(ST.month.slice(5, 7), 10)) -
        (parseInt(start.slice(0, 4), 10) * 12 + parseInt(start.slice(5, 7), 10)) + 1
      : 0;
    var remain = life ? Math.max(0, Math.round(life * 12) - em) : 0;
    var state = a.assetState || '正常';
    var hist = (FB.records('asset') || []).filter(function (r) {
      return r.source === 'depreciation' && r.assetId === id;
    }).sort(function (x, y) { return String(x.depMonth || '').localeCompare(String(y.depMonth || '')); }).slice(-12);
    var histRows = hist.length ? hist.map(function (r) {
      return '<tr><td>' + esc(U.mLabel(r.depMonth)) + '</td><td class="num">' + moneyFmt(r.dep) + '</td></tr>';
    }).join('') : '<tr><td colspan="2" class="empty-cell">还没有计提记录</td></tr>';
    var body =
      (isDepRec
        ? '<p class="me-warn">这条是<b>折旧计提记录</b>，不是资产台账行：它只有累计折旧、没有原值，所以算不出净值，也不能处置。要管这台设备，请在「固定资产」里找到它的台账行（带原值的那条）。</p>'
        : (orig > 0 ? '' : '<p class="me-warn">这台资产没有填「原值」，所以算不出折旧与净值。点下面「补录原值」把它补上。</p>')) +
      '<div class="rpt-cash rpt-cash-3">' +
      '<div><span>原值</span><b>' + moneyFmt(orig) + '</b></div>' +
      '<div><span>累计折旧</span><b>' + moneyFmt(acc) + '</b></div>' +
      '<div><span>净值</span><b>' + (isDepRec ? '—' : moneyFmt(orig - acc)) + '</b></div></div>' +
      '<div class="rpt-cash rpt-cash-3">' +
      '<div><span>月折旧</span><b>' + (isDepRec ? '—' : moneyFmt(monthly)) + '</b></div>' +
      '<div><span>剩余月数</span><b>' + (isDepRec || !life ? '—' : remain + ' 个月') + '</b></div>' +
      '<div><span>状态</span><b>' + esc(state) + (a.disposedAt ? ' · ' + esc(a.disposedAt) : '') + '</b></div></div>' +
      '<p class="me-hint">' + esc(a.assetName || a.title || '资产') + ' · ' + esc(a.category || '未分类') +
      (life ? ' · 折旧年限 ' + life + ' 年' : '') +
      (start && !isDepRec ? ' · 起提 ' + esc(U.mLabel(start)) : '') +
      (isDepRec ? '；计提记录本身不参与台账统计，只累计折旧。' : '；处置当月照提、次月起停提。') + '</p>' +
      '<div class="me-head"><b>最近计提</b><span class="me-badge">最多 12 条</span></div>' +
      '<div class="me-list"><table class="mini"><tbody>' + histRows + '</tbody></table></div>';
    var canDispose = state !== '已处置' && orig > 0 && !isDepRec;
    var mask = modal({
      eyebrow: '资产卡片', title: a.assetName || a.title || '资产',
      sub: isDepRec ? '折旧计提记录 · 只累计折旧，不占资产原值' : '原值 / 累计折旧 / 净值 / 剩余月数一次看清',
      body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (!isDepRec && orig <= 0 ? '<button class="btn primary" id="acFill">补录原值</button>' : '') +
        (state === '已处置' && !isDepRec ? '<button class="btn ghost" id="acUndo">撤销处置</button>'
          : (canDispose ? '<button class="btn primary" id="acDispose">处置这台资产</button>' : ''))
    });
    if (!isDepRec && orig <= 0) {
      $('#acFill', mask).addEventListener('click', function () { closeModal(mask); openRecord(id); });
    } else if (canDispose) {
      $('#acDispose', mask).addEventListener('click', function () { closeModal(mask); openDispose(id); });
    } else if (state === '已处置') {
      $('#acUndo', mask).addEventListener('click', function () {
        var res = FB.undispose(id);
        closeModal(mask);
        toast(res ? '已撤销处置，资产恢复计提' : '没有找到处置记录', res ? 'ok' : 'warn');
        FB.reload(); render();
      });
    }
  }

  function openDispose(id) {
    var a = (FB.records('asset') || []).filter(function (r) { return r.id === id; })[0];
    if (!a) { toast('找不到这台资产', 'warn'); return; }
    var orig = +a.original || 0;
    var defDate = ST.month + '-28';
    var acc0 = FB.assetAccum(id, ST.month);
    var net0 = Math.max(0, FB.round2(orig - acc0));
    var body =
      '<p class="modal-text">处置会做三件事：把原值和累计折旧按负数冲回资产负债表、按「处置收入 − 清理费用 − 账面净值」算出处置损益、把资产标为已处置并停提。</p>' +
      '<div class="form-grid">' +
      '<div class="field"><label for="dpDate">处置日期</label><input class="inp" id="dpDate" type="date" value="' + esc(defDate) + '"><span class="fhint">当月照提折旧，次月起停提</span></div>' +
      '<div class="field"><label for="dpIncome">处置收入</label><input class="inp num" id="dpIncome" value="0" inputmode="decimal"><span class="fhint">卖掉收到的钱（含税或不含税按你的口径填一致）</span></div>' +
      '<div class="field"><label for="dpFee">清理费用</label><input class="inp num" id="dpFee" value="0" inputmode="decimal"><span class="fhint">拆运费、手续费等</span></div>' +
      '<div class="field"><label for="dpRemark">备注</label><input class="inp" id="dpRemark" placeholder="例如：卖给某某、报废"><span class="fhint">可留空</span></div>' +
      '</div>' +
      '<p class="me-hint">按 ' + esc(U.mLabel(ST.month)) + ' 估算：账面净值 <b>' + moneyFmt(net0) + '</b>，处置损益 = 处置收入 − 清理费用 − ' + moneyFmt(net0) + '。实际按处置日所在月重算。</p>';
    var mask = modal({
      eyebrow: '资产处置', title: '处置 · ' + FB.assetLabel(a),
      sub: '生成处置损益并停提折旧，可在资产卡片里撤销',
      body: body,
      footer: '<button class="btn ghost" data-close>取消</button><button class="btn primary" id="dpOk">确认处置</button>'
    });
    $('#dpOk', mask).addEventListener('click', function () {
      var res = FB.disposeAsset(id, {
        date: $('#dpDate', mask).value,
        income: parseFloat($('#dpIncome', mask).value) || 0,
        fee: parseFloat($('#dpFee', mask).value) || 0,
        remark: $('#dpRemark', mask).value
      });
      if (res.error) { toast(res.error, 'warn'); return; }
      closeModal(mask);
      toast('已处置：净值 ' + moneyFmt(res.net) + '，' +
        (res.gain >= 0 ? '处置利得 ' : '处置损失 ') + moneyFmt(Math.abs(res.gain)) +
        '（进营业外' + (res.gain >= 0 ? '收入' : '支出') + '）', 'ok');
      FB.reload(); render();
    });
  }

  /* ---------------- 应收 / 应付 对账表（按对账金额批量导入导出） ---------------- */
  function openArAp(kind) {
    var isPay = kind === 'payable';
    var who = isPay ? '供应商' : '客户';
    var rows = FB.arApRows(kind, ST.month);
    var totalOpen = rows.slice(1).reduce(function (a, r) { return a + (+r[5] || 0); }, 0);
    var bal = FB.balanceOf(kind, ST.month);
    var body =
      '<p class="modal-text">导出的「对账未' + (isPay ? '付' : '收') + '金额」就是会计对账单上的余额。<b>直接改这一列</b>再导回来，系统按「单据ID → 单位+金额+日期」匹配到原单据并写入余额，不动业务分录；匹配不到的行会新建一张「期初挂账」单据。</p>' +
      '<div class="adj-bar">' +
      '<button class="btn ghost sm" id="arapExport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出对账表</button>' +
      '<button class="btn ghost sm" id="arapImport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入对账金额</button>' +
      '<span class="adj-hint">对账差额从当前账期（' + U.mLabel(ST.month) + '）起生效</span>' +
      '<input type="file" id="arapFile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar adj-bar2">' +
      '<button class="btn ghost sm" id="arapMtpl"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>下载月度对账模板</button>' +
      '<button class="btn ghost sm" id="arapMimport"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入月度对账</button>' +
      '<span class="adj-hint">一行一个' + who + '：本期' + (isPay ? '应付' : '应收') + '按对账金额建单，本期' + (isPay ? '实付' : '实收') + '按实际' + (isPay ? '付款' : '到账') + '冲销，差额自动留作未' + (isPay ? '付' : '收') + '</span>' +
      '<input type="file" id="arapMfile" accept=".xlsx,.xls" hidden>' +
      '</div>' +
      '<div class="adj-bar adj-bar2">' +
      '<button class="btn ghost sm" id="arapMpaste"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M6 3.5h4M4.5 3.5h-1v10h9v-10h-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 8h5M5.5 10.5h3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>从 Excel 粘贴</button>' +
      '<span class="adj-hint">复制「' + who + ' / 本期' + (isPay ? '应付' : '应收') + ' / 本期' + (isPay ? '实付' : '实收') + '」三列（含表头）直接贴进来，不用先存文件</span>' +
      '</div>' +
      // v79：默认查重。本月已经导过的行会整行跳过（不会把应收算两遍）；
      // 只有明确要重来一遍时才勾这个 —— 勾了就是你自己要求「再记一遍」。
      '<label class="switch-line mforce-line"><input type="checkbox" id="arapMforce"><span>本月已导过也重导（不查重，会产生第二套单）</span></label>' +
      '<div class="paste-box" id="arapMbox" hidden>' +
      '<div class="paste-head">粘贴区<span>从 Excel 选中三列复制，Ctrl+V 贴到这里</span></div>' +
      '<textarea id="arapMta" class="paste-ta" placeholder="' + who + '\t本期' + (isPay ? '应付' : '应收') + '\t本期' + (isPay ? '实付' : '实收') + '"></textarea>' +
      '<div class="paste-foot"><button class="btn primary sm" id="arapMgo">解析并导入</button><span class="paste-msg" id="arapMmsg"></span></div>' +
      '</div>' +
      '<div class="arap-sum"><div><span>' + who + '数</span><b>' + (rows.length - 1) + '</b></div>' +
      '<div><span>表内未' + (isPay ? '付' : '收') + '合计</span><b>' + moneyFmt(totalOpen) + '</b></div>' +
      '<div><span>账面余额</span><b' + (Math.abs(totalOpen - bal) > 0.51 ? ' class="bad"' : '') + '>' + moneyFmt(bal) + '</b></div>' +
      '<div><span>差额</span><b' + (Math.abs(totalOpen - bal) > 0.51 ? ' class="bad"' : '') + '>' + moneyFmt(totalOpen - bal) + '</b></div></div>' +
      '<div class="preview-table arap-table"><table><thead><tr>' +
      ['客户/供应商', '业务日期', '业务事项', '单据金额', '已' + (isPay ? '付' : '收') + '金额', '对账未' + (isPay ? '付' : '收'), '约定日期'].map(function (x) { return '<th>' + x + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      rows.slice(1).filter(function (r) { return (+r[5] || 0) > 0.005; }).concat(
        rows.slice(1).filter(function (r) { return (+r[5] || 0) <= 0.005; })
      ).slice(0, 20).map(function (r) {
        return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td>' +
          '<td class="num">' + moneyFmt(r[3]) + '</td><td class="num">' + moneyFmt(r[4]) + '</td>' +
          '<td class="num' + (+r[5] > 0 ? ' hot' : '') + '">' + moneyFmt(r[5]) + '</td><td>' + esc(r[6] || '—') + '</td></tr>';
      }).join('') +
      '</tbody></table><div class="preview-more">共 ' + (rows.length - 1) + ' 行（其中未' + (isPay ? '付' : '收') + ' ' +
      rows.slice(1).filter(function (r) { return (+r[5] || 0) > 0.005; }).length + ' 行），此处按「未结清优先」预览前 20 行；完整数据请导出 Excel</div></div>';

    var mask = modal({
      eyebrow: '对账', title: (isPay ? '应付' : '应收') + '对账表',
      sub: '按对账金额批量导入 / 导出', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    mask.querySelector('#arapExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        var ws = XL().utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 18 }, { wch: 12 }, { wch: 24 }, { wch: 13 }, { wch: 13 }, { wch: 15 }, { wch: 12 }, { wch: 22 }];
        XL().utils.book_append_sheet(wb, ws, isPay ? '应付对账' : '应收对账');
        writeXlsx(wb, (isPay ? '应付' : '应收') + '对账表_' + ST.month + '.xlsx');
        toast('已导出 ' + (rows.length - 1) + ' 行对账表');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#arapImport').addEventListener('click', function () {
      mask.querySelector('#arapFile').click();
    });

    // v43：模板改成「名字预填好、你只填金额」。
    // 以前模板里放的是两行带数字的示例（示例客户A 10000/8000）—— 那不是提示，是真实数据：
    // 谁忘了删这两行，导进去就凭空多出「示例客户A 应收 ¥10,000」。现在示例说明挪到「填写说明」页，
    // 数据页只预填账套里已有的往来单位名（按累计金额倒序），金额全留空，空行导入时直接跳过。
    mask.querySelector('#arapMtpl').addEventListener('click', function () {
      var parties = [];
      try { parties = FB.partyBook().map(function (x) { return x.name; }); } catch (e) { parties = []; }
      var aoa = [[who, '本期' + (isPay ? '应付' : '应收'), '本期' + (isPay ? '实付' : '实收'), '业务日期', '约定' + (isPay ? '付款' : '回款') + '日', '备注']];
      parties.forEach(function (n) { aoa.push([n, '', '', '', '', '']); });
      for (var i = 0; i < 5; i++) aoa.push(['', '', '', '', '', '']);
      saveTemplate((isPay ? '应付' : '应收') + '月度对账模板.xlsx', '月度对账', aoa, [26, 14, 14, 14, 14, 30], [
        '月度对账模板 · 填写说明',
        '',
        '1. 数据页的「' + who + '」已经按你账套里的往来单位预填好了（按累计金额从大到小），你只填金额。',
        '2. 没填金额的行会自己跳过，不报错、不产生单据 —— 所以整张表只填你这次对过账的那几家就行。',
        '3. 下面还留了 5 行空白，碰到账套里没有的新' + who + '，直接在空白行写名字。',
        '4. 「' + who + '」名称要和系统里完全一致（这是匹配键）—— 写错会当成一家新' + who + '，对不上原来的欠款。',
        '5. 「本期' + (isPay ? '应付' : '应收') + '」填对方对账单上的本期金额，会生成一张' + (isPay ? '应付' : '应收') + '单据；',
        '6. 「本期' + (isPay ? '实付' : '实收') + '」填银行实际' + (isPay ? '付出' : '到账') + '的钱，会自动冲销这家最早的未' + (isPay ? '付' : '收') + '单据；',
        '7. 两个数不一样很正常：差额就是还没' + (isPay ? '付' : '收') + '的钱，留在余额里，账龄照样算。',
        '8. 「业务日期」可以写 2026-08-05、2026/8/5、20260805，也可以只写 2026-08（记到 8 月 28 日），留空默认本月 28 日。',
        '9. 「约定' + (isPay ? '付款' : '回款') + '日」留空则按单据日期算账龄。',
        '',
        '⚠ 同一家、同一个月，别既逐笔开单又填这张对账 —— 应收会算两遍。已经逐笔开过单的月份，这一行留空。'
      ]);
      toast('月度对账模板已下载（' + parties.length + ' 个' + who + '名字已预填）');
    });

    mask.querySelector('#arapMimport').addEventListener('click', function () {
      // v79：先告诉一句「这个月已经导过 N 家」，再开文件框
      try {
        var done = FB.monthlyReconDone(kind, ST.month);
        if (done.count) {
          toast('本月已导过 ' + done.count + ' 家的月度对账（合计 ' + moneyFmt(done.amount) + '）：同额的行会自动跳过，勾「已导过也重导」才会再记一遍', 'warn');
        }
      } catch (e) { }
      mask.querySelector('#arapMfile').click();
    });

    function applyMonthly(aoa) {
      if (!aoa || !aoa.length) { toast('没有可导入的内容', 'warn'); return; }
      var forceEl = mask.querySelector('#arapMforce');
      var force = !!(forceEl && forceEl.checked);
      var r = FB.importMonthlyRecon(kind, aoa, { month: ST.month, force: force });
      if (!r.lines) {
        toast('没有解析到有效行：' + ((r.errors && r.errors[0]) || '检查表头是否为「' + who + ' / 本期' + (isPay ? '应付' : '应收') + '」'), 'err');
        return;
      }
      closeModal(mask); render();
      toast('月度对账已导入：' + r.lines + ' 行，实' + (isPay ? '付' : '收') + ' ' + moneyFmt(r.cashTotal) +
        (r.dup ? '；' + r.dup + ' 行本月已导过，已跳过（没有算两遍）' : '') +
        (r.skipped ? '；' + r.skipped + ' 行没填金额，已跳过' : ''),
        r.dup && !r.ar && !r.cash ? 'warn' : '');
      openReconResult(kind, r);
    }
    mask.querySelector('#arapMpaste').addEventListener('click', function () {
      var box = mask.querySelector('#arapMbox');
      box.hidden = !box.hidden;
      if (!box.hidden) mask.querySelector('#arapMta').focus();
    });
    mask.querySelector('#arapMta').addEventListener('input', function () {
      var aoa = textToAoa(this.value);
      mask.querySelector('#arapMmsg').textContent = aoa ? '解析到 ' + Math.max(0, aoa.length - 1) + ' 行' : '';
    });
    mask.querySelector('#arapMgo').addEventListener('click', function () {
      applyMonthly(textToAoa(mask.querySelector('#arapMta').value));
    });
    mask.querySelector('#arapMfile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XL().read(new Uint8Array(rd.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { alert('文件是空的'); return; }
          applyMonthly(aoa);
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });

    mask.querySelector('#arapFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var wb = XL().read(new Uint8Array(rd.result), { type: 'array' });
          var ws = wb.Sheets[wb.SheetNames[0]];
          var aoa = XL().utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
          if (!aoa.length) { alert('文件是空的'); return; }
          var r = FB.importArAp(kind, aoa, { month: ST.month });
          var msg = '匹配到已有单据 ' + r.matched + ' 行（更新 ' + r.updated + ' 行）' +
            (r.created ? '，新建挂账 ' + r.created + ' 行' : '') +
            '\n表内未' + (isPay ? '付' : '收') + '合计：' + moneyFmt(r.totalOpen);
          if (r.errors && r.errors.length) msg += '\n\n以下行有问题：\n' + r.errors.slice(0, 20).join('\n');
          alert(msg);
          closeModal(mask); render();
          toast('对账已导入：更新 ' + r.updated + ' 行' + (r.created ? '，新建 ' + r.created + ' 行' : ''));
        } catch (err) { alert('导入失败：' + err.message); }
      };
      rd.readAsArrayBuffer(f);
    });
  }

  /* ---------------- 股东 / 老板 经营总结 PPT ---------------- */
  var SH_MODE = 'month';
  var SH_OUTLINE = {
    month: ['封面：公司 · 期间 · 三个核心数字',
      '本期经营概览：六张指标卡 + 本月要点 + 勾稽结论',
      '收入与利润：近 6 个月双色柱 + 利润表（本月 / 本年累计）',
      '收入与成本费用结构：构成占比表 + 条形',
      '资产负债与现金流：两表简表 + 平衡校验',
      '应收与应付：账龄分桶 + 前 5 大客户',
      '预算执行：四项预算明细 + 超支关注',
      '下阶段展望：30 天现金预测 + 经营建议'],
    quarter: ['封面：公司 · 季度 · 三个核心数字',
      '季度经营概览：六张指标卡 + 本季要点 + 勾稽结论',
      '收入与利润：本季各月双色柱 + 利润表（本季合计 / 上年同期）',
      '收入与成本费用结构：季度累计构成占比',
      '资产负债与现金流：季末两表简表 + 平衡校验',
      '应收与应付：季末账龄分桶 + 前 5 大客户',
      '预算执行：季度累计执行率（按 N 个月折预算基数）',
      '下阶段展望：30 天现金预测 + 经营建议'],
    year: ['封面：公司 · 年度 · 三个核心数字',
      '年度经营概览：六张指标卡 + 本年要点 + 勾稽结论',
      '收入与利润：全年各月双色柱 + 利润表（本年合计 / 上年同期）',
      '收入与成本费用结构：全年累计构成占比',
      '资产负债与现金流：年末两表简表 + 平衡校验',
      '应收与应付：年末账龄分桶 + 前 5 大客户',
      '预算执行：年度累计执行率（12 个月预算基数）',
      '下阶段展望：30 天现金预测 + 经营建议']
  };

  function openShareholder() {
    var bi = FB.bookInfo();
    var m = ST.month;
    var body =
      '<div class="sh-seg" role="tablist">' +
      [['month', '月度总结'], ['quarter', '季度总结'], ['year', '年度总结']].map(function (p) {
        return '<button class="sh-seg-btn' + (SH_MODE === p[0] ? ' on' : '') + '" data-shm="' + p[0] + '">' + p[1] + '</button>';
      }).join('') +
      '</div>' +
      '<p class="modal-text" id="shDesc"></p>' +
      '<div class="pp-outline" id="shOutline"></div>' +
      '<div class="pp-meta">' +
      '<span>账套：<b>' + esc(bi.name || '当前账套') + '</b></span>' +
      '<span>数据：<b>' + bi.records + '</b> 条 · <b>' + bi.months + '</b> 个月</span>' +
      '<span>口径：<b>' + (bi.demo ? '演示数据' : '真实账套') + '</b></span>' +
      '</div>' +
      '<div class="pp-hint" id="ppHint"><span class="pp-dot"></span>正在准备数据…</div>';

    var mask = modal({
      eyebrow: '对外报送', title: '导出经营总结 PPT',
      sub: '给股东 / 老板看的演示文稿（16:9，8 页，.pptx 可直接用 PowerPoint / WPS / Keynote 打开）',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>取消</button>' +
        '<button class="btn primary" id="ppGo">生成并下载</button>'
    });

    function refresh() {
      var P = FB.periodOf(m, SH_MODE);
      var desc = mask.querySelector('#shDesc');
      var range = P.from === P.to ? U.mLabel(P.from) : (P.from + ' ~ ' + P.to);
      var tail = '所有数字都由逐月数据相加得到，因此季报 = 3 个月之和、年报 = 12 个月之和，能和月度报表一条条对回去。';
      desc.innerHTML = (P.from === P.to
        ? '将导出 <b>' + esc(P.name) + '</b> 的经营数据（单月）。' + tail
        : '将导出 <b>' + esc(P.name) + '</b>（' + range + '）的经营数据，共 <b>' +
          FB.periodMonths(P.from, P.to).length + '</b> 个自然月。' + tail);
      mask.querySelector('#shOutline').innerHTML = SH_OUTLINE[SH_MODE].map(function (t, i) {
        return '<div class="pp-row"><span class="pp-no">' + (i + 1) + '</span><span>' + t + '</span></div>';
      }).join('');

      var hint = mask.querySelector('#ppHint');
      // 预检取「期间内最后一个有数据的月份」——未走完的年度不能拿 12 月的空报表下结论
      var PMS = FB.periodMonths(P.from, P.to), chk = PMS.length ? PMS[PMS.length - 1] : P.to;
      for (var i = PMS.length - 1; i >= 0; i--) {
        var hit = Object.keys(FB.db.records || {}).some(function (k) {
          return (FB.db.records[k] || []).some(function (r) { return String(r.date || '').slice(0, 7) === PMS[i]; });
        });
        if (hit) { chk = PMS[i]; break; }
      }
      try {
        var rc = FB.reconcileCached(chk);
        var closed = FB.isClosed(chk);
        hint.className = 'pp-hint ' + (rc.ok ? 'ok' : 'bad');
        hint.innerHTML = '<span class="pp-dot"></span>' +
          (rc.ok
            ? '截至 ' + U.mLabel(chk) + '，跨模块核对 ' + rc.cross.length + ' 项全部通过' + (closed ? '，该月已关账' : '，该月尚未关账') +
              (rc.warns.length ? '（另有 ' + rc.warns.length + ' 条口径提示）' : '') + '。'
            : '截至 ' + U.mLabel(chk) + '，有 ' + rc.failedCross + ' 项跨模块核对未通过，导出前建议先到「数据勾稽校验」处理。');
      } catch (e) {
        hint.className = 'pp-hint'; hint.textContent = '预检不可用，仍可直接生成。';
      }
    }

    mask.querySelectorAll('[data-shm]').forEach(function (b) {
      b.addEventListener('click', function () {
        SH_MODE = b.getAttribute('data-shm');
        mask.querySelectorAll('[data-shm]').forEach(function (x) { x.classList.toggle('on', x === b); });
        refresh();
      });
    });
    refresh();

    mask.querySelector('#ppGo').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      var old = btn.textContent;
      btn.textContent = '正在生成…';
      setTimeout(function () {
        try {
          var r = SHAREHOLDER.save(m, { mode: SH_MODE });
          closeModal(mask);
          toast('已导出「' + r.name + '.pptx」，共 8 页 · ' + Math.round(r.size / 1024) + ' KB');
        } catch (err) {
          btn.disabled = false;
          btn.textContent = old;
          alert('生成失败：' + (err && err.message ? err.message : err));
        }
      }, 30);
    });
  }

  /* ---------------- v11：催收日历 ---------------- */
  function openCollectCal() {
    var m = ST.month;
    var cal = FB.collectCalendar(m, 30);
    var maxP = cal.promises.reduce(function (a, x) { return Math.max(a, x.amount); }, 1);

    var promiseRows = cal.promises.map(function (x) {
      var w = Math.round(x.amount / maxP * 100);
      return '<div class="cal-row"><span class="cal-date">' + esc(x.promiseDate.slice(5)) + '</span>' +
        '<span class="cal-party">' + esc(x.party) + '<i>' + esc(x.round || '') + '</i></span>' +
        '<span class="cal-bar"><i style="width:' + w + '%"></i></span>' +
        '<span class="cal-amt">' + moneyFmt(x.amount) + '</span></div>';
    }).join('') || '<div class="cal-empty">未来 30 天没有已承诺的回款日。在「应收催收」里填上「承诺回款日」就会出现在这里。</div>';

    var overdueRows = cal.overdue.slice(0, 10).map(function (x) {
      return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.title) + '</td><td>' + esc(x.dueDate) + '</td>' +
        '<td class="num bad">' + x.overdueDays + ' 天</td><td class="num">' + moneyFmt(x.amount) + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="dim">没有逾期未收</td></tr>';

    var dueRows = cal.dueSoon.slice(0, 10).map(function (x) {
      return '<tr><td>' + esc(x.party) + '</td><td>' + esc(x.title) + '</td><td>' + esc(x.dueDate) + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td></tr>';
    }).join('') || '<tr><td colspan="4" class="dim">未来 30 天没有新的到期</td></tr>';

    var overdueSum = cal.overdueTotal;
    var body =
      '<div class="cal-sum"><div><span>已承诺回款</span><b class="ok">' + moneyFmt(cal.promiseTotal) + '</b><i>' + cal.promises.length + ' 笔</i></div>' +
      '<div><span>未来 30 天到期</span><b>' + moneyFmt(cal.dueTotal) + '</b><i>' + cal.dueSoon.length + ' 笔</i></div>' +
      '<div><span>已逾期未收</span><b class="bad">' + moneyFmt(cal.overdueTotal) + '</b><i>' + cal.overdue.length + ' 笔</i></div></div>' +

      '<div class="ag-sec"><div class="ag-title">未来 30 天承诺回款（按承诺日排）</div>' +
      '<div class="cal-list">' + promiseRows + '</div></div>' +

      '<div class="ag-sec"><div class="ag-title">已逾期未收 · 按金额排序（合计 ' + moneyFmt(overdueSum) + '，与应收余额同口径）</div>' +
      '<div class="preview-table"><table><thead><tr><th>客户</th><th>事项</th><th>约定日</th><th class="num">逾期</th><th class="num">未收</th></tr></thead><tbody>' + overdueRows + '</tbody></table></div></div>' +

      '<div class="ag-sec"><div class="ag-title">未来 30 天新到期</div>' +
      '<div class="preview-table"><table><thead><tr><th>客户</th><th>事项</th><th>到期日</th><th class="num">金额</th></tr></thead><tbody>' + dueRows + '</tbody></table></div></div>';

    modal({
      eyebrow: '应收催收', title: '催收日历 · ' + U.mLabel(m),
      sub: '承诺回款日 / 近期到期 / 已逾期，一张表安排这周的催收电话', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" data-act="aging">看账龄分析</button>'
    });
  }

  /* ---------------- v11：付款计划 ---------------- */
  /* 付款日历：本月每一天要付几笔、多少；逾期与没定到期日单列，不混进格子。 */
  function openPayCal() {
    var cal = FB.payCalendar(ST.month);
    var DOW = ['一', '二', '三', '四', '五', '六', '日'];
    var head = DOW.map(function (d) { return '<div class="pc-dow">周' + d + '</div>'; }).join('');
    var body = cal.weeks.map(function (w) {
      var cells = w.cells.map(function (c) {
        var cls = 'pc-cell' + (c.inMonth ? '' : ' out') + (c.count ? ' has' : '') +
          (c.level ? ' lv-' + c.level : '') + (c.isToday ? ' today' : '');
        var inner = '<div class="pc-day">' + c.day + (c.isToday ? '<i class="pc-today">今天</i>' : '') + '</div>';
        if (c.count) {
          inner += '<div class="pc-cnt">' + c.count + ' 笔</div><div class="pc-amt">' + moneyFmt(c.amount) + '</div>';
        }
        return '<div class="' + cls + '"' + (c.count ? (' data-caldate="' + esc(c.date) + '" role="button" tabindex="0"') : '') + '>' + inner + '</div>';
      }).join('');
      var wt = (w.count ? ('<div class="pc-wsum">' + w.count + ' 笔 · ' + moneyFmt(w.amount) + '</div>') : '<div class="pc-wsum dim">—</div>');
      return '<div class="pc-week">' + cells + wt + '</div>';
    }).join('');

    var overdueBlock = cal.overdue.count
      ? ('<div class="ag-sec"><div class="ag-title">月初之前就到期的（不在格子里，已经在拖）</div>' +
        '<div class="preview-table"><table><thead><tr><th>供应商</th><th>事项</th><th>到期日</th><th class="num">未付</th><th>动作</th></tr></thead><tbody>' +
        cal.overdue.list.slice(0, 8).map(function (it) {
          return '<tr><td>' + esc(it.party) + '</td><td>' + esc(it.title) + '</td><td>' + esc(it.due) + '</td>' +
            '<td class="num bad">' + moneyFmt(it.amount) + '</td><td class="col-act"><button class="btn sm" data-pppay="' + esc(it.party) + '">去付款</button></td></tr>';
        }).join('') + '</tbody></table></div></div>')
      : '';

    var other = '';
    if (cal.after.count || cal.unplanned.count) {
      other = '<div class="pc-other">' +
        (cal.after.count ? ('<div><span>下月才到期</span><b>' + cal.after.count + ' 笔 · ' + moneyFmt(cal.after.amount) + '</b></div>') : '') +
        (cal.unplanned.count ? ('<div><span>没定到期日</span><b>' + cal.unplanned.count + ' 笔 · ' + moneyFmt(cal.unplanned.amount) + '</b><i>补日期或给供应商设账期</i></div>') : '') +
        '</div>';
    }

    var html = '<div class="cal-sum"><div><span>本月到期</span><b>' + moneyFmt(cal.monthAmount) + '</b><i>' + cal.monthCount + ' 笔</i></div>' +
      '<div><span>已逾期（月初前）</span><b class="bad">' + moneyFmt(cal.overdue.amount) + '</b><i>' + cal.overdue.count + ' 笔</i></div>' +
      '<div><span>本月最多的一天</span><b>' + (maxDay(cal) || '—') + '</b><i>' + (maxDayAmt(cal) ? moneyFmt(maxDayAmt(cal)) : '') + '</i></div></div>' +
      '<div class="ag-sec"><div class="ag-title">' + esc(cal.label) + ' · 每天要付多少（点有数的格子看当天明细）</div>' +
      '<div class="paycal"><div class="pc-head">' + head + '<div class="pc-dow pc-dow-sum">本周</div></div>' + body + '</div>' +
      '<div class="rpt-note-s">格子颜色：<b class="bad">红</b> = 已经过了这一天还没付 · <b class="warn">金</b> = 7 天内到期 · 绿 = 之后。只提醒、不自动付款。</div></div>' +
      overdueBlock + other;

    modal({
      eyebrow: '应付', title: '付款日历 · ' + cal.label,
      sub: '把本月的到期日摊到每一天：哪天三笔挤在一起、哪周可以缓，一眼看出来', size: 'wide', body: html,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn ghost" data-act="payplan">看付款计划</button>' +
        '<button class="btn primary" data-act="paywait">看该付名单</button>'
    });
    function maxDay(c) {
      var best = null;
      c.cells.forEach(function (x) { if (x.count && (!best || x.amount > best.amount)) best = x; });
      return best ? best.date.slice(5) : '';
    }
    function maxDayAmt(c) {
      var best = 0;
      c.cells.forEach(function (x) { if (x.amount > best) best = x.amount; });
      return best;
    }
  }

  document.addEventListener('click', function (e) {
    var cell = e.target && e.target.closest ? e.target.closest('[data-caldate]') : null;
    if (!cell) return;
    openPayDay(cell.getAttribute('data-caldate'));
  });

  /* 点日历里的一天 → 当天明细 */
  function openPayDay(date) {
    var cal = FB.payCalendar(ST.month);
    var cell = null;
    cal.cells.forEach(function (c) { if (c.date === date) cell = c; });
    if (!cell || !cell.count) return;
    var rows = cell.items.map(function (it) {
      return '<tr><td>' + esc(it.party) + '</td><td>' + esc(it.title) + '</td>' +
        '<td class="num">' + moneyFmt(it.amount) + '</td>' +
        '<td class="cc-td-note">' + (it.derived ? ('按账期 ' + it.term + ' 天推算') : '应付单上的到期日') + '</td>' +
        '<td class="col-act"><button class="btn sm" data-pppay="' + esc(it.party) + '">去付款</button></td></tr>';
    }).join('');
    modal({
      eyebrow: '应付', title: date + ' 要付的 ' + cell.count + ' 笔',
      sub: '合计 ' + moneyFmt(cell.amount) + '，点「去付款」进批量付款', size: 'wide',
      body: '<div class="preview-table"><table><thead><tr><th>供应商</th><th>事项</th><th class="num">未付</th><th>到期日来源</th><th>动作</th></tr></thead><tbody>' + rows + '</tbody></table></div>',
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });
  }

  function openPayPlan() {
    var m = ST.month;
    var dd = FB.dueDistribution('payable', m);
    var cash = FB.balanceOf('fund', m);
    var ap = FB.balanceOf('payable', m);
    var fc = FB.cashForecast(m, 90);
    var rows = FB.openBook('payable', m).slice().sort(function (a, b) {
      return String(a.dueDate || '') < String(b.dueDate || '') ? -1 : 1;
    }).map(function (r) {
      var info = FB.overdueInfo(r, m);
      var v = (r.openAmt == null ? (+r.amount || 0) : (+r.openAmt || 0));
      var tag = info.notDue ? '<span class="pp-tag ok">' + info.leftDays + ' 天后到期</span>' : '<span class="pp-tag bad">逾期 ' + info.overdue + ' 天</span>';
      return '<tr><td>' + esc(r.supplier || r.party) + '</td><td>' + esc(r.title) + '</td><td>' + esc(r.dueDate || '—') + '</td>' +
        '<td class="num">' + moneyFmt(v) + '</td><td>' + tag + '</td></tr>';
    }).join('') || '<tr><td colspan="5" class="dim">没有未付清的应付</td></tr>';

    var pp = null;
    try { pp = FB.payPlan(m, { days: 7 }); } catch (e) { pp = null; }
    var wkHtml = '';
    if (pp) {
      var pr = function (it) {
        return '<tr><td>' + esc(it.party) + '</td>' +
          '<td>' + (it.title ? esc(it.title) : '<span class="dim">—</span>') + '</td>' +
          '<td class="num">' + moneyFmt(it.amount) + '</td>' +
          '<td class="num">' + esc(it.due || '—') + '</td>' +
          '<td class="cc-td-note">' + esc(it.why) + '</td>' +
          '<td class="col-act"><button class="btn sm" data-pppay="' + esc(it.party) + '">去付款</button></td></tr>';
      };
      var wkRows = '';
      if (pp.overdue.count) {
        wkRows += '<tr class="pp-grp"><td colspan="6">马上付 · 已逾期 ' + pp.overdue.count + ' 笔，合计 <b>' + moneyFmt(pp.overdue.amount) + '</b></td></tr>' +
          pp.overdue.list.map(pr).join('');
      }
      pp.days.forEach(function (b) {
        wkRows += '<tr class="pp-grp"><td colspan="6">' + esc(b.date) + ' ' + esc(b.dow) + ' · ' + b.count + ' 笔，合计 <b>' + moneyFmt(b.amount) + '</b></td></tr>' +
          b.list.map(pr).join('');
      });
      if (!wkRows) wkRows = '<tr><td colspan="6" class="dim">这一周（' + esc(pp.asOf) + ' 起 7 天）没有要付的应付。</td></tr>';
      var wkNote = '逾期 ' + pp.overdue.count + ' 笔 ' + moneyFmt(pp.overdue.amount) +
        ' · 本周 ' + pp.weekCount + ' 笔 ' + moneyFmt(pp.weekAmount) +
        (pp.later.count ? ' · 之后 ' + pp.later.count + ' 笔 ' + moneyFmt(pp.later.amount) : '') +
        (pp.noDue.count ? ' · 没定到期日 ' + pp.noDue.count + ' 笔 ' + moneyFmt(pp.noDue.amount) : '');
      wkHtml = '<div class="ag-sec"><div class="ag-title">这一周怎么付 · 按天排（' + esc(pp.asOf) + ' 起 ' + pp.horizon + ' 天）</div>' +
        '<div class="preview-table pp-table"><table class="rpt"><thead><tr><th>供应商</th><th>事项</th><th class="num">未付</th><th class="num">到期日</th><th>为什么排这天</th><th style="width:110px">动作</th></tr></thead><tbody>' + wkRows + '</tbody></table></div>' +
        '<div class="rpt-note-s">' + wkNote + '。' +
        (pp.noDue.count ? '没定到期日的排不进计划 —— 点下面「供应商账期」给供应商设个账期（按开单日 + 天数推），或去补应付单的到期日。' : '') +
        '只提醒、不自动付款，点「去付款」再决定付多少。</div></div>';
    }
    var need30 = dd.past + dd.d30;
    var gap30 = Math.max(0, need30 - Math.max(0, cash - ((FB.db.meta && FB.db.meta.minCash) || 0)));
    var body =
      '<div class="cal-sum"><div><span>未来 30 天需付</span><b class="bad">' + moneyFmt(need30) + '</b><i>含已逾期 ' + moneyFmt(dd.past) + '</i></div>' +
      '<div><span>当前货币资金</span><b>' + moneyFmt(cash) + '</b><i>应付余额 ' + moneyFmt(ap) + '</i></div>' +
      '<div><span>30 天资金缺口</span><b class="' + (gap30 > 0 ? 'bad' : 'ok') + '">' + moneyFmt(gap30) + '</b><i>' + (gap30 > 0 ? '需提前安排头寸' : '头寸充足') + '</i></div></div>' +
      (gap30 > 0 ? '<p class="modal-text warnbox">未来 30 天要付 ' + moneyFmt(need30) + '，可动用现金只有 ' + moneyFmt(Math.max(0, cash - ((FB.db.meta && FB.db.meta.minCash) || 0))) + '，缺口 ' + moneyFmt(gap30) + '。建议先催收 90 天以上老账（' + moneyFmt(FB.dueDistribution('receivable', m).past) + ' 已逾期），或与供应商谈展期。</p>' : '') +
      wkHtml +
      '<div class="ag-sec"><div class="ag-title">未来 90 天现金预测</div>' +
      '<div class="ag-due"><div><span>期初</span><b>' + moneyFmt(fc.begin) + '</b></div>' +
      '<div><span>流入</span><b>' + moneyFmt(fc.inflow) + '</b></div>' +
      '<div><span>流出</span><b>' + moneyFmt(fc.outflow) + '</b></div>' +
      '<div><span>期末</span><b>' + moneyFmt(fc.end) + '</b></div>' +
      '<div><span>最低点</span><b>' + moneyFmt(fc.minCash) + '</b></div></div>' +
      '<div class="ag-hint">最低点出现在 ' + esc(fc.minDate || '—') + (fc.shortfall > 0 ? '，届时缺口 ' + moneyFmt(fc.shortfall) + '，需要提前安排。' : '，全程为正，头寸安全。') + '</div></div>' +
      '<div class="ag-sec"><div class="ag-title">全部未付应付（按到期日排）</div>' +
      '<div class="preview-table"><table><thead><tr><th>供应商</th><th>事项</th><th>到期日</th><th class="num">未付</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';

    var pMk = modal({
      eyebrow: '应付管理', title: '付款计划 · ' + U.mLabel(m),
      sub: '这一周哪天付谁、付多少；未来 30 天钱够不够、不够该怎么办', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn ghost" id="ppTerms">供应商账期</button><button class="btn primary" data-act="pay">付款冲销</button>'
    });
    var tBtn = pMk && pMk.querySelector('#ppTerms');
    if (tBtn) tBtn.addEventListener('click', function () {
      closeModal(pMk);
      setTimeout(function () { openPayTerms(); }, 40);
    });
    Array.prototype.forEach.call(pMk.querySelectorAll('[data-pppay]'), function (b) {
      b.addEventListener('click', function () {
        closeModal(pMk);
        setTimeout(function () { openBatchPay(); }, 40);
      });
    });
  }

  /* ---------------- v55：供应商账期 ---------------- */
  function openPayTerms() {
    var m = ST.month;
    var pw, terms;
    try { pw = FB.payList(m); terms = FB.payTermsAll(); } catch (e) { toast('取账期失败：' + e.message, 'err'); return; }
    var seen = {}, names = [];
    (pw.list || []).forEach(function (x) { if (!seen[x.party]) { seen[x.party] = 1; names.push(x.party); } });
    Object.keys(terms).forEach(function (p) { if (!seen[p]) { seen[p] = 1; names.push(p); } });
    names.sort();
    var rows = names.map(function (p) {
      var t = terms[p];
      return '<tr><td>' + esc(p) + '</td>' +
        '<td><input class="inp pp-term" data-party="' + esc(p) + '" type="number" min="0" max="365" step="1" value="' + (t == null ? '' : t) + '" placeholder="不设" style="width:110px"></td>' +
        '<td class="dim pp-hint">' + (t == null ? '只按应付单上的到期日排' : ('没填到期日的，按 开单日 + ' + t + ' 天 推')) + '</td></tr>';
    }).join('');
    var body = (names.length ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>供应商</th><th>账期（天）</th><th>怎么用</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
        '<div class="adv-note">现在没有未付的应付单，也没有设过账期。等有应付了再回来设。</div>') +
      '<div class="rpt-note-s">账期只用来<b>推算到期日</b>（应付单没填到期日时：开单日 + 账期天数），不会改动应付单本身。留空 = 不设账期，这笔就排在「没定到期日」里。</div>';
    var mk = modal({
      eyebrow: '应付', title: '供应商账期',
      sub: '给供应商设账期，没写到期日的应付也能排进付款计划',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="ppTermSave">保存账期</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('.pp-term'), function (inp) {
      inp.addEventListener('input', function () {
        var td = inp.parentNode ? inp.parentNode.nextElementSibling : null;
        if (!td) return;
        var v = String(inp.value || '').trim();
        td.textContent = v === '' ? '只按应付单上的到期日排' : ('没填到期日的，按 开单日 + ' + v + ' 天 推');
      });
    });
    var saveBtn = mk.querySelector('#ppTermSave');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var n = 0, bad = 0;
      Array.prototype.forEach.call(mk.querySelectorAll('.pp-term'), function (inp) {
        var p = inp.getAttribute('data-party');
        var raw = String(inp.value || '').trim();
        var nv = raw === '' ? null : +raw;
        if (raw !== '' && (isNaN(nv) || nv < 0 || nv > 365)) { bad++; return; }
        var old = terms[p] == null ? null : terms[p];
        if (nv !== old && FB.setPayTerm(p, nv)) n++;
      });
      if (bad) toast(bad + ' 个账期填得不对（0–365 天的整数），这几个没保存', 'err');
      else toast(n ? ('已保存 ' + n + ' 个账期') : '账期没有变化', n ? 'ok' : '');
      closeModal(mk);
      setTimeout(function () { openPayPlan(); }, 60);
    });
  }

  /* ---------------- v68：客户账期 ---------------- */
  function openCustTerms() {
    var m = ST.month;
    var ob, terms;
    try { ob = FB.openBook('receivable', m) || []; terms = FB.custTermsAll(); } catch (e) { toast('取账期失败：' + e.message, 'err'); return; }
    var seen = {}, names = [];
    ob.forEach(function (r) { var p = String(r.party || '').trim(); if (!p) return; if (!seen[p]) { seen[p] = 1; names.push(p); } });
    Object.keys(terms).forEach(function (p) { if (!seen[p]) { seen[p] = 1; names.push(p); } });
    names.sort();
    var rows = names.map(function (p) {
      var t = terms[p];
      return '<tr><td>' + esc(p) + '</td>' +
        '<td><input class="inp ct-term" data-party="' + esc(p) + '" type="number" min="0" max="365" step="1" value="' + (t == null ? '' : t) + '" placeholder="不设" style="width:110px"></td>' +
        '<td class="dim ct-hint">' + (t == null ? '只按应收单上的到期日排' : ('到期日 = 对账期末 + ' + t + ' 天')) + '</td></tr>';
    }).join('');
    var body = (names.length ? ('<div class="preview-table"><table class="rpt"><thead><tr><th>客户</th><th>账期（天）</th><th>怎么用</th></tr></thead><tbody>' + rows + '</tbody></table></div>') :
        '<div class="adv-note">现在没有未收的应收单，也没设过客户账期。等有应收了再回来设。</div>') +
      '<div class="rpt-note-s">账期只用来<b>算到期日</b>：导入月度对账单时，应收的到期日 = 对账期末日 + 账期天数（对账单里填了「账期天数」就以它为准，并记到这里）。留空 = 不设账期，这笔按开单日算账龄，逾期天数是估的。</div>';
    var mk = modal({
      eyebrow: '应收', title: '客户账期',
      sub: '给客户设账期，逾期天数才算得准',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="ctSave">保存账期</button>'
    });
    Array.prototype.forEach.call(mk.querySelectorAll('.ct-term'), function (inp) {
      inp.addEventListener('input', function () {
        var td = inp.parentNode ? inp.parentNode.nextElementSibling : null;
        if (!td) return;
        var v = String(inp.value || '').trim();
        td.textContent = v === '' ? '只按应收单上的到期日排' : ('到期日 = 对账期末 + ' + v + ' 天');
      });
    });
    var saveBtn = mk.querySelector('#ctSave');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      var n = 0, bad = 0;
      Array.prototype.forEach.call(mk.querySelectorAll('.ct-term'), function (inp) {
        var p = inp.getAttribute('data-party');
        var raw = String(inp.value || '').trim();
        var nv = raw === '' ? null : +raw;
        if (raw !== '' && (isNaN(nv) || nv < 0 || nv > 365)) { bad++; return; }
        var old = terms[p] == null ? null : terms[p];
        if (nv !== old && FB.setCustTerm(p, nv)) n++;
      });
      if (bad) toast(bad + ' 个账期填得不对（0–365 天的整数），这几个没保存', 'err');
      else toast(n ? ('已保存 ' + n + ' 个客户账期') : '账期没有变化', n ? 'ok' : '');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v68：未付费用转应付 ---------------- */
  function openExpToPay() {
    var m = ST.month, pv;
    try { pv = FB.expenseToPayable(m, { dry: true }); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var body = '';
    if (!pv.count) {
      body = '<div class="adv-note">本月没有「记了费用、钱还没付」的单子。<br>' +
        '费用单里填了「实际付款」的，说明钱已经付了；没填或填得比金额少的，才会出现在这里。</div>';
    } else {
      body = '<div class="rpt-note-s">下面这些费用已经记进本月损益，但钱还没付（或只付了一部分）。' +
        '生成应付单以后，「该付名单」能看到它们，资产负债表和间接法现金流量表也才对得上。</div>' +
        '<div class="preview-table"><table class="rpt"><thead><tr><th>日期</th><th>费用</th><th>对方</th><th class="num">未付金额</th></tr></thead><tbody>' +
        pv.list.map(function (x) {
          return '<tr><td>' + esc(x.date) + '</td><td>' + esc(x.title || '') + '</td><td>' + esc(x.party || '—') + '</td><td class="num">' + moneyFmt(x.amount) + '</td></tr>';
        }).join('') +
        '</tbody><tfoot><tr><td colspan="3">合计 ' + pv.count + ' 笔</td><td class="num">' + moneyFmt(pv.amount) + '</td></tr></tfoot></table></div>';
    }
    var mk = modal({
      eyebrow: '费用', title: '未付费用转应付',
      sub: m + ' · 把「记了没付」的费用补成应付单',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (pv.count ? '<button class="btn primary" id="eptGo">生成 ' + pv.count + ' 张应付（' + moneyFmt(pv.amount) + '）</button>' : '')
    });
    var goBtn = mk.querySelector('#eptGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var r;
      try { r = FB.expenseToPayable(m); } catch (e) { toast('生成失败：' + e.message, 'err'); return; }
      if (!r.count) { toast('没有可生成的费用', 'info'); }
      else toast('已生成 ' + r.count + ' 张应付，共 ' + moneyFmt(r.amount), 'ok');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v68：附加税税单一键生成 ---------------- */
  function openGenSurtax() {
    var m = ST.month, vs;
    try { vs = FB.vatSummary(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!vs.hasInvoice) { toast('本月还没有发票记录，算不出附加税', 'info'); return; }
    var body = '<div class="preview-table"><table class="rpt"><tbody>' +
      '<tr><td>本月应交增值税</td><td class="num">' + moneyFmt(Math.max(0, vs.payable)) + '</td></tr>' +
      '<tr><td>附加税费率</td><td class="num">' + Math.round(vs.surtaxRate * 100) + '%（城建税 7% + 教育费附加 3% + 地方教育附加 2%）</td></tr>' +
      '<tr><td><b>应计提附加税费</b></td><td class="num"><b>' + moneyFmt(vs.surtax) + '</b></td></tr>' +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">生成的是<b>一张待缴税单</b>（税务模块里），金额按应交增值税计提。' +
      '实际申报时如果增值税变了，改了增值税那张税单，这里再生成一张补差就行 —— 重复生成不会自动去重，看清楚再点。</div>';
    var mk = modal({
      eyebrow: '税务', title: '生成附加税税单',
      sub: m + ' · 按应交增值税计提',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (vs.surtax > 0.005 ? '<button class="btn primary" id="gsGo">生成 ' + moneyFmt(vs.surtax) + ' 的附加税单</button>' : '')
    });
    var goBtn = mk.querySelector('#gsGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      try {
        FB.addRecord('tax', {
          date: m + '-28', title: U.mLabel(m) + '附加税费',
          dim: '附加税费', taxType: '附加税费',
          amount: vs.surtax, taxAmt: vs.surtax, paid: 0,
          status: '待缴纳', taxRate: vs.surtaxRate,
          note: '按应交增值税 ' + vs.payable + ' × ' + Math.round(vs.surtaxRate * 100) + '% 计提'
        });
        toast('已生成附加税税单 ' + moneyFmt(vs.surtax), 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v94：不开票收入的销项 ---------------- */
  /* 开之前先看清「会多出多少税」：逐月列出基数、新增销项、应交从多少变成多少。
     税率不明的那部分单列一行金额、税额记 0 —— 不猜、也不偷偷按 13% 算。 */
  function openNoBill() {
    var m = ST.month, imp;
    try { imp = FB.vatNoBillImpact(m.slice(0, 4) + '-01', m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var on = !!imp.on;
    var rows = imp.months.length
      ? imp.months.map(function (x) {
        return '<tr><td>' + U.mLabel(x.month) + '</td><td class="num">' + moneyFmt(x.base) + '</td>' +
          '<td class="num' + (x.pendingBase > 0.005 ? ' warn-cell' : '') + '">' + (x.pendingBase > 0.005 ? moneyFmt(x.pendingBase) : '—') + '</td>' +
          '<td class="num"><b>' + moneyFmt(x.tax) + '</b></td>' +
          '<td class="num dim">' + moneyFmt(x.payableBefore) + ' → ' + moneyFmt(x.payableAfter) + '</td></tr>';
      }).join('')
      : '<tr><td colspan="5" class="dim" style="text-align:center;padding:14px">这段时间没有不开票收入，不用管</td></tr>';
    var body =
      '<div class="rpt-cash rpt-cash-3">' +
      '<div class="rc-cell"><div class="rc-k">不开票收入</div><div class="rc-v">' + moneyFmt(imp.base) + '</div><div class="rc-s">' + U.mLabel(imp.from) + ' 起</div></div>' +
      '<div class="rc-cell"><div class="rc-k">会多出销项</div><div class="rc-v">' + moneyFmt(imp.tax) + '</div><div class="rc-s">附加税再加 ' + moneyFmt(imp.surtaxDelta) + '</div></div>' +
      '<div class="rc-cell"><div class="rc-k">税率待定</div><div class="rc-v">' + moneyFmt(imp.pendingBase) + '</div><div class="rc-s">' + (imp.rateMissing ? '这些还没算，先去填税率' : '都填好了') + '</div></div>' +
      '</div>' +
      '<div class="preview-table" style="margin-top:12px"><table class="rpt">' +
      '<thead><tr><th>月份</th><th class="num">不开票收入</th><th class="num">其中税率待定</th><th class="num">新增销项</th><th class="num">应交（前 → 后）</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<div class="rpt-note-s"><b>什么时候该开：</b>一般纳税人有不开票收入（现金收款、个人客户不要票）就要开 —— 按税法，不开票不等于不交税。' +
      '小规模纳税人季度销售额没超免征额、或者本来就是核定征收的，<b>不要开</b>。<br>' +
      '<b>开了会变什么：</b>只影响「增值税申报口径」里的销项和应交，不改进项、不动发票模块、不动任何单据；' +
      '附加税费跟着应交增值税一起变。<b>随时可以关</b>，关掉数字立刻回到没开的样子。<br>' +
      '<b>怎么算的：</b>单据标了「不开票」、或客户档案里整户标了不开票的收入，' +
      '扣掉已经开出去的那部分（单据上的「已开票」），剩多少按该户税率算销项。税率不猜 —— 没填的只统计、不计税。</div>';
    var mk = modal({
      eyebrow: '税务', title: on ? '不开票收入 · 调整' : '不开票收入要不要计销项',
      sub: on ? '当前：已计入销项' : '当前：没计，申报口径里少一块',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" data-rate>填客户税率</button>' +
        (imp.rateMissing && !on
          ? '<button class="btn" data-go disabled title="先把税率填了">税率没填完，先填</button>'
          : '<button class="btn ' + (on ? '' : 'primary') + '" data-go>' + (on ? '关掉（不计销项）' : '开启（计入销项）') + '</button>')
    });
    if (!mk) return;
    var rb = mk.querySelector('[data-rate]');
    if (rb) rb.addEventListener('click', function () { closeModal(mk); openNoBillRate(); });
    var go = mk.querySelector('[data-go]');
    if (go) go.addEventListener('click', function () {
      try {
        FB.setNoBillOn(!on);
        toast(on ? '已关闭：不开票收入不再计销项' : '已开启：不开票收入按客户税率计销项', 'ok');
      } catch (e) { toast('操作失败：' + e.message, 'err'); return; }
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* 逐户填税率。名单来自「这个月有不开票收入、但没税率」的客户，填一个算一个。 */
  function openNoBillRate() {
    var m = ST.month, nb;
    try { nb = FB.noBillIncomeOf(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    var map = FB.noBillRateMap ? FB.noBillRateMap() : {};
    var defRaw = (FB.db.settings && FB.db.settings.noBillRateDefault) || '';
    var parties = nb.parties || [];
    var body = '<div class="rpt-note-s">填的是<b>这一户不开票收入的税率</b>（不含税金额 × 税率 = 销项）。' +
      '可以不填 —— 不填就不计税，界面上会一直提示「税率待定」。填「免税」「不征税」也行。</div>' +
      '<div class="preview-table" style="margin-top:10px"><table class="rpt">' +
      '<thead><tr><th>客户</th><th class="num">本月不开票收入</th><th>税率</th><th class="num">算出来销项</th></tr></thead><tbody>' +
      (parties.length ? parties.map(function (p, i) {
        var cur = map[p.party] != null ? map[p.party] : '';
        return '<tr><td>' + esc(p.party) + '</td><td class="num">' + moneyFmt(p.base) + '</td>' +
          '<td><input class="inp rate-inp" data-i="' + i + '" data-party="' + esc(p.party) + '" value="' + esc(cur) + '" placeholder="如 6% / 3% / 免税" style="width:120px"></td>' +
          '<td class="num" data-out="' + i + '">' + (p.kind === 'pending' ? '<span class="dim">待定</span>' : moneyFmt(p.tax)) + '</td></tr>';
      }).join('') : '<tr><td colspan="4" class="dim" style="text-align:center;padding:14px">本月没有不开票收入</td></tr>') +
      '</tbody></table></div>' +
      '<div class="field" style="margin-top:12px"><label>兜底税率（哪户都没填时用，留空＝不猜）</label>' +
      '<input class="inp" id="nbrDef" value="' + esc(defRaw) + '" placeholder="如 3%"></div>';
    var mk = modal({
      eyebrow: '税务', title: '不开票收入 · 客户税率',
      sub: U.mLabel(m) + ' · 按客户记，填一次以后都认',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" data-save>保存</button>'
    });
    if (!mk) return;
    var sv = mk.querySelector('[data-save]');
    if (sv) sv.addEventListener('click', function () {
      var n = 0, bad = [];
      mk.querySelectorAll('.rate-inp').forEach(function (inp) {
        var r = FB.setNoBillRate(inp.getAttribute('data-party'), inp.value);
        if (r.ok) n++; else bad.push(r.msg || '保存失败');
      });
      var df = mk.querySelector('#nbrDef');
      if (df) {
        var t = String(df.value || '').trim();
        if (t !== defRaw) {
          var rd = FB.setNoBillRateDefault(t);
          if (!rd.ok) bad.push(rd.msg || '兜底税率保存失败');
        }
      }
      toast(bad.length ? bad[0] : ('已保存 ' + n + ' 户税率'), bad.length ? 'err' : 'ok');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* v71：生成增值税税单。以前只算不入账，发票页写「应交」、报表里是 0。 */
  function openGenVat() {
    var m = ST.month, vs;
    try { vs = FB.vatSummary(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!vs.hasInvoice) { toast('本月还没有发票记录，算不出应交增值税', 'info'); return; }
    var body = '<div class="preview-table"><table class="rpt"><tbody>' +
      '<tr><td>销项税额（销项票合计）</td><td class="num">' + moneyFmt(vs.outTax) + '</td></tr>' +
      '<tr><td>可抵扣进项（已认证）</td><td class="num">' + moneyFmt(vs.inTax) + '</td></tr>' +
      (vs.inPending > 0.005 ? '<tr><td class="dim">其中待认证、还没抵</td><td class="num dim">' + moneyFmt(vs.inPending) + '</td></tr>' : '') +
      '<tr><td><b>本月应交增值税</b></td><td class="num"><b>' + moneyFmt(Math.max(0, vs.payable)) + '</b></td></tr>' +
      '<tr><td>已经入账的</td><td class="num">' + moneyFmt(vs.booked) + '</td></tr>' +
      '<tr><td><b>这次要入账</b></td><td class="num"><b>' + moneyFmt(vs.unbooked) + '</b></td></tr>' +
      '</tbody></table></div>' +
      '<div class="rpt-note-s">生成的是一张<b>待缴税单</b>（税务模块里，状态「待缴纳」），只记「欠税务局多少」，' +
      '不动应收应付、也不进利润表（增值税是价外税）。已经入账的部分会自动扣掉，重复点不会重复生成；' +
      '实际缴纳时去税务模块把「已缴纳」填上，这张税单就从「欠税」里消失了。</div>';
    var mk = modal({
      eyebrow: '税务', title: '生成增值税税单',
      sub: U.mLabel(m) + ' · 销项 − 可抵进项',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        (vs.unbooked > 0.005 ? '<button class="btn primary" id="gvGo">入账 ' + moneyFmt(vs.unbooked) + '</button>' : '')
    });
    var goBtn = mk.querySelector('#gvGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var r;
      try { r = FB.genVatTax(m); } catch (e) { toast('生成失败：' + e.message, 'err'); return; }
      if (!r.ok) { toast('没有需要入账的增值税（可能已经入过账了）', 'info'); closeModal(mk); return; }
      toast('已生成增值税税单 ' + moneyFmt(r.amount) + '，去「税务管理」可改可缴', 'ok');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* v71：待认证进项清单。基本模式没有「发票认证」模块，这件事原本完全没人提，
     可它直接决定这个月交多少税，过了 360 天还作废。 */
  function openCertify() {
    var m = ST.month, cl;
    try { cl = FB.certifyList(m); } catch (e) { toast('取数失败：' + e.message, 'err'); return; }
    if (!cl.list.length) {
      toast('本月没有待认证的进项票', 'ok');
      return;
    }
    var rows = cl.list.map(function (x, i) {
      var dl = x.daysLeft;
      var dlTxt = dl == null ? '—' : (dl < 0 ? '已过期 ' + (-dl) + ' 天' : '还剩 ' + dl + ' 天');
      var dlCls = dl == null ? 'dim' : (dl < 0 ? 'bad' : (dl <= 60 ? 'warn' : 'dim'));
      return '<tr>' +
        '<td><label class="cz-pick"><input type="checkbox" class="cz-ck" data-id="' + esc(x.id) + '" data-mod="' + esc(x.mod) + '"' + (dl != null && dl <= 60 ? ' checked' : '') + '></label></td>' +
        '<td>' + esc(x.date) + '</td>' +
        '<td>' + esc(x.party) + (x.no ? '<i class="cz-no">' + esc(x.no) + '</i>' : '') + '</td>' +
        '<td class="num">' + moneyFmt(x.amount) + '</td>' +
        '<td class="num"><b>' + moneyFmt(x.tax) + '</b></td>' +
        '<td class="' + dlCls + '">' + dlTxt + '</td>' +
        '<td>' + esc(x.src) + '</td></tr>';
    }).join('');
    var body = '<div class="cz-sum"><div><span>待认证进项</span><b>' + cl.list.length + ' 张</b></div>' +
      '<div><span>税额合计</span><b>' + moneyFmt(cl.pending) + '</b></div>' +
      '<div><span>认证后本月最多少交</span><b class="ok">' + moneyFmt(cl.canSave) + '</b></div></div>' +
      '<div class="preview-table"><table class="data"><thead><tr>' +
      '<th></th><th>开票日</th><th>供应商</th><th class="num">票面</th><th class="num">税额</th><th>认证期限</th><th>来源</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="rpt-note-s">进项票要在<b>开票日起 360 天内</b>做认证勾选才能抵扣，过期这张票的税就白交了。' +
      '已经在电子税务局勾选过的，在这里点「标记已认证」就行 —— 标完这张票的税额才进「可抵扣进项」，本月应交增值税会跟着减少。' +
      (cl.expiring ? '<br><b class="warn">有 ' + cl.expiring + ' 张 60 天内到期，先处理这些。</b>' : '') + '</div>';
    var mk = modal({
      eyebrow: '税务', title: '待认证进项',
      sub: U.mLabel(m) + ' · 勾选已认证的票，税额立刻能抵',
      size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn primary" id="czGo">标记已认证</button>'
    });
    var goBtn = mk.querySelector('#czGo');
    if (goBtn) goBtn.addEventListener('click', function () {
      var ids = [];
      mk.querySelectorAll('.cz-ck').forEach(function (el) { if (el.checked) ids.push(el.getAttribute('data-id')); });
      if (!ids.length) { toast('先勾选要标记的票', 'info'); return; }
      var n = 0;
      ids.forEach(function (id) {
        try { if (FB.certifyInvoice(id, true)) n++; } catch (e) { /* 单张失败不影响其它 */ }
      });
      toast('已标记 ' + n + ' 张为已认证，本月应交增值税已更新', n ? 'ok' : 'warn');
      closeModal(mk);
      setTimeout(function () { render(); }, 60);
    });
  }

  /* ---------------- v11：AR/AP 净头寸 ---------------- */
  function openNetPosition() {
    var np = FB.netPosition(null, ST.month, 12);
    var last = np.months.length - 1;
    var curAr = np.ar[last] || 0, curAp = np.ap[last] || 0, curNet = np.net[last] || 0;
    var rows = np.months.map(function (m2, i) {
      return '<tr><td>' + esc(m2) + '</td><td class="num">' + moneyFmt(np.ar[i]) + '</td><td class="num">' + moneyFmt(np.ap[i]) + '</td>' +
        '<td class="num ' + (np.net[i] >= 0 ? 'ok' : 'bad') + '">' + moneyFmt(np.net[i]) + '</td></tr>';
    }).join('');
    var body =
      '<div class="cal-sum"><div><span>期末应收</span><b>' + moneyFmt(curAr) + '</b><i>钱该进来</i></div>' +
      '<div><span>期末应付</span><b>' + moneyFmt(curAp) + '</b><i>钱该出去</i></div>' +
      '<div><span>净头寸（AR−AP）</span><b class="' + (curNet >= 0 ? 'ok' : 'bad') + '">' + moneyFmt(curNet) + '</b><i>' + (curNet >= 0 ? '先收后付，位置有利' : '先付后收，需垫资') + '</i></div></div>' +
      '<div class="ag-sec"><div class="ag-title">近 12 个月 AR / AP / 净头寸</div>' +
      '<div class="chart-wrap" style="height:300px"><div class="chart-slot" id="npChart" role="img" aria-label="应收应付净头寸走势图"></div></div></div>' +
      '<div class="preview-table"><table><thead><tr><th>月份</th><th class="num">应收</th><th class="num">应付</th><th class="num">净头寸</th></tr></thead><tbody>' + rows + '</tbody></table></div>';

    var mask = modal({
      eyebrow: '资金视角', title: '应收应付净头寸',
      sub: '净头寸为正说明先收钱后付钱，为负说明要先垫资', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>'
    });

    setTimeout(function () {
      var slot = mask.querySelector('#npChart');
      if (!slot || !window.Chart) return;
      var cv = document.createElement('canvas');
      cv.setAttribute('role', 'img');
      cv.setAttribute('aria-label', '应收应付净头寸走势图');
      slot.innerHTML = '';
      slot.appendChild(cv);
      new Chart(cv, {
        type: 'bar',
        data: {
          labels: np.labels,
          datasets: [
            { label: '应收', data: np.ar, backgroundColor: 'rgba(23,112,72,.75)', borderRadius: 3 },
            { label: '应付', data: np.ap, backgroundColor: 'rgba(201,162,39,.8)', borderRadius: 3 },
            { label: '净头寸', data: np.net, type: 'line', borderColor: '#0F6B4F', backgroundColor: 'transparent', tension: .3, borderWidth: 2, pointRadius: 2 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
          scales: { y: { ticks: { maxTicksLimit: 5, callback: function (v) { return U.wan ? U.wan(v) : v; } } }, x: { grid: { display: false } } }
        }
      });
    }, 60);
  }

  /* ---------------- v11：账龄分析弹窗 ---------------- */
  function openAging() {
    var m = ST.month;
    var ab = FB.agingBuckets('receivable', m);
    var bd = FB.badDebtProvision(m);
    var dd = FB.dueDistribution('receivable', m);
    var prevM = FB.prevMonth(m);
    var mig = FB.agingMigration(prevM, m);
    var maxV = ab.items.reduce(function (a, x) { return Math.max(a, x.amount); }, 1);

    var bars = ab.items.map(function (b) {
      var w = Math.round(b.amount / maxV * 100);
      return '<div class="ag-row"><span class="ag-lab">' + esc(b.label) + '</span>' +
        '<span class="ag-bar"><i style="width:' + w + '%" data-deep="' + (b.amount && b.label.indexOf('90 天以上') >= 0 ? 1 : 0) + '"></i></span>' +
        '<span class="ag-num">' + moneyFmt(b.amount) + '</span>' +
        '<span class="ag-pct">' + U.pct(b.pct, 1) + ' · ' + b.count + ' 笔</span></div>';
    }).join('');

    var provRows = bd.rows.filter(function (r) { return r.base > 0.005; }).map(function (r) {
      return '<tr><td>' + esc(r.label) + '</td><td class="num">' + moneyFmt(r.base) + '</td><td class="num">' + U.pct(r.rate, 0) + '</td><td class="num">' + moneyFmt(r.provision) + '</td></tr>';
    }).join('') || '<tr><td colspan="4" class="dim">没有需要计提的余额</td></tr>';

    var migHead = '<th>' + esc(prevM) + ' ↓ / ' + esc(m) + ' →</th>' + mig.cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '<th>合计</th>';
    var migBody = mig.rows.map(function (r) {
      return '<tr><td><b>' + esc(r.label) + '</b></td>' + r.cells.map(function (v) { return '<td class="num' + (v > 0.005 ? '' : ' dim') + '">' + (v > 0.005 ? moneyFmt(v) : '—') + '</td>'; }).join('') +
        '<td class="num strong">' + moneyFmt(r.total) + '</td></tr>';
    }).join('');
    var migFoot = '<tr class="rpt-total"><td>合计</td>' + mig.totals.map(function (v) { return '<td class="num">' + moneyFmt(v) + '</td>'; }).join('') + '<td class="num">' + moneyFmt(mig.total) + '</td></tr>';

    var body =
      '<div class="ag-sec"><div class="ag-title">账龄结构（按约定回款日算逾期，与 KPI / 对账表 / PPT 同一口径）</div>' +
      '<div class="ag-list">' + bars + '</div>' +
      '<div class="ag-foot">未结清合计 <b>' + moneyFmt(ab.total) + '</b> · 共 ' + ab.count + ' 笔' +
      '<span class="ag-bad">已逾期 ' + moneyFmt(dd.past) + '，占 ' + U.pct(ab.total ? dd.past / ab.total : 0, 1) + '</span></div>' +
      // v68：没填约定回款日的单，账龄只能按开单日估 —— 说清楚，别让老板拿估出来的数字去催
      (ab.noDue ? '<div class="rpt-note-s">其中 ' + ab.noDue + ' 笔没填「约定回款日」，账龄是按开单日估的。到应收页点「客户账期」设好账期，导入对账单时会自动算出到期日。</div>' : '') +
      '</div></div>' +

      '<div class="ag-sec"><div class="ag-title">到期分布（未来 30 / 60 / 90 天）</div>' +
      '<div class="ag-due"><div><span>已逾期</span><b class="bad">' + moneyFmt(dd.past) + '</b></div>' +
      '<div><span>未来 1–30 天</span><b>' + moneyFmt(dd.d30) + '</b></div>' +
      '<div><span>未来 31–60 天</span><b>' + moneyFmt(dd.d60) + '</b></div>' +
      '<div><span>未来 61–90 天</span><b>' + moneyFmt(dd.d90) + '</b></div>' +
      '<div><span>90 天以上</span><b>' + moneyFmt(dd.later) + '</b></div></div></div>' +

      '<div class="ag-sec"><div class="ag-title">坏账风险测算（备查，不计提、不写入资产负债表）</div>' +
      '<table class="rpt ag-prov"><thead><tr><th>账龄段</th><th class="num">余额</th><th class="num">计提比例</th><th class="num">应计提</th></tr></thead>' +
      '<tbody>' + provRows + '</tbody><tfoot><tr class="rpt-total"><td>合计</td><td class="num">' + moneyFmt(bd.ar) + '</td><td class="num">' + U.pct(bd.pct, 1) + '</td><td class="num">' + moneyFmt(bd.total) + '</td></tr></tfoot></table>' +
      '<div class="ag-hint"><b>《小企业会计准则》第六条：小企业的资产不计提资产减值准备</b>；第十条：坏账损失于实际发生时计入营业外支出、同时冲减应收款项（直接转销法）。因此本表不做计提、不入账、不影响资产负债表，只按逾期天数估算「账龄风险」供催收参考。参考比例：未到期与逾期 1–30 天 0%、31–60 天 5%、61–90 天 20%、90 天以上 50%。</div></div>' +

      '<div class="ag-sec"><div class="ag-title">账龄迁徙（' + esc(prevM) + ' → ' + esc(m) + '，看催收有没有把老账推动）</div>' +
      '<div class="preview-table"><table><thead><tr>' + migHead + '</tr></thead><tbody>' + migBody + '</tbody><tfoot>' + migFoot + '</tfoot></table></div>' +
      '<div class="ag-hint">「已收回」列是本期真正收回的钱；从深账龄段往浅段走说明催收有效，从浅段往深段走说明在恶化。</div></div>';

    var mask = modal({
      eyebrow: '应收管理', title: '账龄分析 · ' + U.mLabel(m),
      sub: '结构 / 到期 / 坏账 / 迁徙，四个视角看同一批应收', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button><button class="btn primary" id="agExport">导出账龄分析</button>'
    });

    mask.querySelector('#agExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['账龄结构', U.mLabel(m)], ['账龄段', '金额', '笔数', '占比']].concat(
            ab.items.map(function (b) { return [b.label, b.amount, b.count, Math.round(b.pct * 10000) / 100 + '%']; })
          ).concat([[], ['未结清合计', ab.total, ab.count, '']])
        ), '账龄结构');
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['到期分布', U.mLabel(m)], ['区间', '金额']].concat(
            dd.items.map(function (x) { return [x.label, x.value]; })
          ).concat([[], ['合计', dd.total]])
        ), '到期分布');
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['坏账风险测算（备查，小企业准则采直接转销法不计提）', U.mLabel(m)], ['账龄段', '余额', '参考比例', '测算金额']].concat(
            bd.rows.map(function (r) { return [r.label, r.base, Math.round(r.rate * 10000) / 100 + '%', r.provision]; })
          ).concat([[], ['合计', bd.ar, Math.round(bd.pct * 10000) / 100 + '%', bd.total]])
        ), '坏账风险');
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(
          [['账龄迁徙', prevM + ' → ' + m], ['上月账龄 \\ 本月去向'].concat(mig.cols).concat(['合计'])].concat(
            mig.rows.map(function (r) { return [r.label].concat(r.cells).concat([r.total]); })
          ).concat([['合计'].concat(mig.totals).concat([mig.total])])
        ), '账龄迁徙');
        writeXlsx(wb, '账龄分析_' + m + '.xlsx');
        toast('已导出账龄分析（4 个工作表）');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* ---------------- v11：单客户对账单 ---------------- */
  function openPartyStatement(name) {
    if (!name) { toast('请先选择一个客户', 'warn'); return; }
    var from = FB.ytdRange(ST.month).from;
    var to = ST.month;
    var st = FB.partyStatement(name, from, to);
    var rows = st.rows.map(function (r) {
      return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.kind) + '</td><td>' + esc(r.title) + (r.note ? '<i class="pst-note">' + esc(r.note) + '</i>' : '') + '</td>' +
        '<td class="num">' + (r.dir > 0 ? moneyFmt(r.amount) : '') + '</td>' +
        '<td class="num">' + (r.dir < 0 ? moneyFmt(r.amount) : '') + '</td>' +
        '<td class="num strong">' + moneyFmt(r.balance) + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="dim">该期间没有往来发生</td></tr>';

    var body =
      '<div class="pst-sum"><div><span>期初余额</span><b>' + moneyFmt(st.opening) + '</b></div>' +
      '<div><span>本期应收</span><b>' + moneyFmt(st.sales) + '</b></div>' +
      '<div><span>本期收回</span><b class="ok">' + moneyFmt(st.collected) + '</b></div>' +
      '<div><span>期末余额</span><b class="' + (st.closing > 0.005 ? 'bad' : '') + '">' + moneyFmt(st.closing) + '</b></div></div>' +
      '<p class="modal-text">期间 <b>' + U.mLabel(from) + ' — ' + U.mLabel(to) + '</b>，期末余额应等于该客户在「客户与供应商」台账里的应收余额 <b>' + moneyFmt(st.ar) + '</b>' +
      (Math.abs(st.closing - st.ar) < 0.51 ? ' <span class="pst-ok">✔ 一致</span>' : ' <span class="pst-bad">⚠ 差 ' + moneyFmt(st.closing - st.ar) + '</span>') + '。</p>' +
      '<div class="preview-table pst-table"><table><thead><tr><th>日期</th><th>类型</th><th>摘要</th><th class="num">应收</th><th class="num">收回</th><th class="num">余额</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>';

    var mask = modal({
      eyebrow: '客户对账单', title: name, sub: '可直接发给客户核对的往来明细', size: 'wide', body: body,
      footer: '<button class="btn ghost" data-close>关闭</button>' +
        '<button class="btn ghost" id="pstPrint">打印 / 存 PDF</button>' +
        '<button class="btn primary" id="pstExport">导出 Excel</button>'
    });

    mask.querySelector('#pstExport').addEventListener('click', function () {
      try {
        var wb = XL().utils.book_new();
        var aoa = [['客户对账单', name], ['期间', U.mLabel(from) + ' — ' + U.mLabel(to)], [],
          ['期初余额', st.opening], [], ['日期', '类型', '摘要', '应收', '收回', '余额']]
          .concat(st.rows.map(function (r) { return [r.date, r.kind, r.title + (r.note ? '（' + r.note + '）' : ''), r.dir > 0 ? r.amount : '', r.dir < 0 ? r.amount : '', r.balance]; }))
          .concat([[], ['本期应收合计', st.sales], ['本期收回合计', st.collected], ['期末余额', st.closing]]);
        XL().utils.book_append_sheet(wb, XL().utils.aoa_to_sheet(aoa), '对账单');
        writeXlsx(wb, '对账单_' + name + '_' + to + '.xlsx');
        toast('已导出对账单');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    mask.querySelector('#pstPrint').addEventListener('click', function () {
      var html = '<h1>客户对账单 · ' + esc(name) + '</h1>' +
        '<p class="pa-sub">期间 ' + esc(U.mLabel(from)) + ' — ' + esc(U.mLabel(to)) + ' · 单位：元</p>' +
        '<p class="pa-chk">期初 ' + moneyFmt(st.opening) + ' ／ 本期应收 ' + moneyFmt(st.sales) + ' ／ 本期收回 ' + moneyFmt(st.collected) + ' ／ 期末 ' + moneyFmt(st.closing) + '</p>' +
        '<table class="pa-tbl"><thead><tr><th>日期</th><th>类型</th><th>摘要</th><th>应收</th><th>收回</th><th>余额</th></tr></thead><tbody>' +
        st.rows.map(function (r) {
          return '<tr><td>' + esc(r.date) + '</td><td>' + esc(r.kind) + '</td><td>' + esc(r.title) + '</td>' +
            '<td class="pa-num">' + (r.dir > 0 ? moneyFmt(r.amount) : '') + '</td>' +
            '<td class="pa-num">' + (r.dir < 0 ? moneyFmt(r.amount) : '') + '</td>' +
            '<td class="pa-num">' + moneyFmt(r.balance) + '</td></tr>';
        }).join('') + '</tbody></table>';
      printArea(html);
    });
  }

  /* ---------------- 全局事件 ---------------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    if ($('#content') && $('#content').contains(t)) return; // 内容区已单独处理
    var act = t.getAttribute('data-act');
    var id = t.getAttribute('data-id');
    if (act && act.indexOf('n:') === 0) { go(act.slice(2)); return; }
    switch (act) {
      case 'month-prev': {
        var i = U.mIdx(ST.month);
        if (i > 0) { ST.month = FB.MONTHS[i - 1]; ST.page = 1; ST.sel = {}; render(); }
        break;
      }
      case 'month-next': {
        var j = U.mIdx(ST.month);
        if (j < FB.MONTHS.length - 1) { ST.month = FB.MONTHS[j + 1]; ST.page = 1; ST.sel = {}; render(); }
        break;
      }
      case 'month-latest': ST.month = FB.DATA_END; ST.page = 1; ST.sel = {}; render(); break;
      case 'month-pick': openMonthPicker(); break;
      case 'todo': openTodo(); break;
      case 'quickAdd': openQuickAdd(); break;
      case 'todayAr': go('receivable'); break;
      case 'todayAp': go('payable'); break;
      case 'todayClose': openWizard(); break;
      case 'todayClaims': openClaims(''); break;
      case 'todayPromise': openPromise(); break;
      case 'copyMonth': openCopyMonth(); break;
      case 'undoHistory': openUndoHistory(); break;
      case 'editBrand': openBrand(); break;
      case 'openingImport': openOpeningImport({}); break;
      case 'backup': openBackup(); break;
      case 'reports': openReports(); break;
      case 'closing': openClosing(); break;
      case 'audit': openAudit(); break;
      case 'search': openSearch(); break;
      case 'books': openBooks(); break;
      case 'parties': openParties(); break;
      case 'reconcile': openReconcile(); break;
      case 'wizard': openWizard(); break;
      case 'monthEnd': openMonthEnd(); break;
      case 'modules': openModules(); break;
        case 'theme': openTheme(); break;
      case 'nav': document.body.classList.contains('nav-open') ? closeNav() : openNav(); break;
      case 'assetCard': openAssetCard(id); break;
      case 'dispose': openDispose(id); break;
      case 'undispose': (function () {
        var u = FB.undispose(id);
        toast(u ? '已撤销处置' : '没有找到处置记录', u ? 'ok' : 'warn');
        FB.reload(); render();
      })(); break;
      case 'guide': openGuide(0); break;
      case 'guideOff': FB.setSettings({ guideSeen: true }); render(); break;
      case 'initBook': openInit(); break;
      case 'budgetSet': openBudgetSet(); break;
      case 'batchImport': openBatchImport(); break;
      case 'stmtIn': openStmtImport(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'stmtledger': openStmtLedger(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'redinv': openRedInvoice(id); break;
      case 'transit': openTransit(id); break;
      case 'transitlist': openTransitList(); break;
      case 'basis': openBasis(); break;
      case 'fields': openFields(); break;
      case 'template': downloadTemplate(); break;
      case 'import': openImport(); break;
      case 'export': exportModule(); break;
      case 'exportAll': exportAll(); break;
      case 'add': openRecord(null); break;
      case 'clearSearch': ST.q = ''; ST.page = 1; render(); break;
      case 'toggleSettle': toggleSettle(); break;
      case 'print': printCurrentPage(); break;
      case 'bankRecon': openBankRecon(); break;
      case 'printFull':
        try { printReports('month', { detail: true }); } catch (e) { toast('打印失败了：' + (e && e.message || e), 'warn'); }
        break;
      case 'batchCollect': openBatchCollect(); break;
      case 'flowBatch': openFlowBatch(); break;
      case 'stmtBatches': openStmtBatches(); break;
      case 'smartMatch': openSmartMatch(); break;
      case 'bossSheet': openBossSheet(); break;
      case 'dayBook': openDayBook(); break;
      case 'contra': openContra(); break;
      case 'agentbook': openAgentBook(); break;
      case 'netting': openNetting(); break;
      case 'promise': openPromise(); break;
      case 'chase': openChase(); break;
      case 'billcmp': openBillCompare(); break;
      case 'vatsheet': openVatSheet(); break;
      case 'agingpay': openPayAging(); break;
      case 'payterms': openPayTerms(); break;
      case 'gencit': openGenCit(); break;
      case 'paycmp': openPayCompare(); break;
      case 'paywait': openPayWait(); break;
      case 'cashfc': openForecast(); break;
      case 'batchPay': openBatchPay(); break;
      case 'materials': openMaterials(); break;
      case 'owners': openOwners(); break;
      case 'forecastCalc': openForecast(); break;
      case 'pay': openPay(); break;
      case 'arap': openArAp(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'aging': openAging(); break;
      case 'shsheet': openShareholderSheet(); break;
      case 'payplan': openPayPlan(); break;
      case 'paycal': openPayCal(); break;
      case 'mode': openMode(); break;
      case 'collectcal': openCollectCal(); break;
      case 'netpos': openNetPosition(); break;
      case 'wobook': openWriteOffBook(ST.mod === 'payable' ? 'payable' : 'receivable'); break;
      case 'writeoff': openWriteOff(ST.mod, t.getAttribute('data-id')); break;
      case 'settleFull': doSettleFull(ST.mod, t.getAttribute('data-id')); break;
      case 'settleParty': openSettleParty(ST.mod, t.getAttribute('data-id')); break;
      case 'settleFlatDoc': openSettleFlatDoc(ST.mod, t.getAttribute('data-id')); break;
      case 'advance': openAdvance(); break;
      case 'prepaid': openPrepaid(); break;
      case 'claims': openClaims(ST.mod === 'payable' ? 'out' : (ST.mod === 'receivable' ? 'in' : '')); break;
      case 'custterm': openCustTerms(); break;
      case 'exppay': openExpToPay(); break;
      case 'dupcheck': openDupCheck(); break;
      case 'gensur': openGenSurtax(); break;
      case 'genvat': openGenVat(); break;
      case 'certify': openCertify(); break;
      case 'nobill': openNoBill(); break;
      case 'nobillrate': openNoBillRate(); break;
      case 'shareholder': openShareholder(); break;
      case 'selAllFiltered': selAllFiltered(); break;
      case 'dup': duplicateSaved(t.getAttribute('data-id')); break;
      case 'stmt': openStatement(ST.mod, t.getAttribute('data-party')); break;
      case 'payExp': doPayExpense(t.getAttribute('data-id')); break;
      case 'bankMatch': doBankMatch(); break;
      case 'budgetAlert': openBudgetAlert(); break;
      case 'budgetVersions': openBudgetVersions(); break;
      case 'shortcuts': openShortcuts(); break;
      case 'healthClose': (function () {
        var bar = document.querySelector('.health-bar');
        if (bar) bar.remove();
      })(); break;
    }
  });

  // v73：Ctrl+P 直接打印时把没渲染完的行补齐，免得纸上少数据
  window.addEventListener('beforeprint', function () {
    try { if (ST._chunk) drainChunksSync(5000); } catch (e) { }
  });

  /* ---------------- 启动 ---------------- */
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  Chart.defaults.color = C.muted;
  Chart.defaults.animation.duration = 520;

  shell();
  render();

  /* v18：上次写盘没写完（配额满 / 直接关标签页）—— 先提醒，别让人拿半截数据做决策 */
  /* v79：保存失败横幅。只挂一条（重复失败不叠加），带明确出口 ——
     先导备份、再清理旧月份或换台机器，而不是让用户对着「空间不足」四个字发愣。 */
  function saveFailedBar() {
    try {
      if (document.querySelector('.health-bar.save-fail')) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var mbTxt = '';
      try {
        var si = FB.storageInfo();
        mbTxt = '（本机已用 ' + si.mb + ' MB / 5 MB）';
      } catch (e) { }
      var bar = document.createElement('div');
      bar.className = 'health-bar err save-fail';
      bar.innerHTML = '⚠ 保存没写进去：本机存储空间可能已满' + esc(mbTxt) +
        '。这次改的内容只在这一页里，关掉就没了 —— 先导一份备份，再清理旧月份或换个浏览器。' +
        '<button class="btn ghost sm" data-act="backup">先导一份备份</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
    } catch (e) { }
  }

  (function bootInterrupted() {
    try {
      if (!FB.saveInterrupted || !FB.saveInterrupted()) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var bar = document.createElement('div');
      bar.className = 'health-bar err';
      bar.innerHTML = '⚠ 上次保存没有写完（可能是存储空间不足，或页面被直接关掉），当前数据可能不完整。' +
        '<button class="btn ghost sm" data-act="backup">先导一份备份</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
    } catch (e) { }
  })();

  /* v18：启动时静默跑一次勾稽。真核对不通过就在顶部挂一条黄条 ——
     数据被导入/手改弄坏时，用户不该等到自己想起来去点「数据校验」才发现。 */
  (function bootHealth() {
    try {
      var r = FB.reconcileCached(ST.month);
      if (!r || r.noData || !r.failedCross) return;
      var host = document.querySelector('.main');
      var content = host && host.querySelector('.content');
      if (!host || !content) return;
      var bar = document.createElement('div');
      bar.className = 'health-bar';
      bar.innerHTML = '⚠ 数据勾稽发现 <b>' + r.failedCross + '</b> 项不平' +
        '<span class="hb-sub">（' + esc(r.month || ST.month) + ' · 共 ' + r.total + ' 项检查）</span>' +
        '<button class="btn ghost sm" data-act="reconcile">查看明细</button>' +
        '<button class="hb-close" data-act="healthClose" aria-label="关闭提示">×</button>';
      host.insertBefore(bar, content);
    } catch (e) { }
  })();

  /* P0-1：多标签页同步 —— 另一标签页写盘后，本页重新加载数据并提示，避免静默互相覆盖 */
  window.addEventListener('storage', function (e) {
    if (!e.key || e.key.indexOf('FIN_WORKBENCH_V2') !== 0) return;
    // 另一个标签页切了账套：整页刷新最省事，避免两套数据混在一个页面里
    if (e.key === 'FIN_WORKBENCH_V2::cur') { location.reload(); return; }
    if (e.key === 'FIN_WORKBENCH_V2::books') return;
    // 只同步「当前账套」自己的 key，别的账套在后台保存不该打扰这边
    if (e.key.indexOf(FB.bookKey()) !== 0) return;
    if (!e.newValue && !e.oldValue) return;
    try {
      FB.reload();
      FB.clearUndo();
      if (ST.month && FB.MONTHS.indexOf(ST.month) < 0) ST.month = FB.DATA_END;
      render();
      toast('检测到另一个标签页修改了数据，已自动同步', 'warn');
    } catch (err) {
      toast('另一标签页更新了数据，请手动刷新页面', 'err');
    }
  });

  /* v24：手机上「展开本行全部字段」与工具栏「更多」——纯视图切换，不碰数据 */
  document.addEventListener('click', function (e) {
    var more = e.target.closest && e.target.closest('[data-act="rowMore"]');
    if (more) {
      var tr = more.closest('tr');
      var on = tr.classList.toggle('expanded');
      more.setAttribute('aria-expanded', on ? 'true' : 'false');
      more.setAttribute('title', on ? '收起' : '展开全部字段');
      return;
    }
    var tb = e.target.closest && e.target.closest('[data-act="tbMore"]');
    if (tb) {
      var bar = $('#toolbar');
      var open = bar.classList.toggle('open');
      tb.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  });

  /* P1-4 / P3：全局快捷键 —— Ctrl/⌘+Z 撤销、Ctrl/⌘+S 立即保存、Ctrl/⌘+K 搜索、Ctrl/⌘+M 选月 */
  // E3（v23）：Alt+N 在当前模块新增一条，Alt+Enter 在表单里「保存并继续」
  // 说明：Ctrl+N 被浏览器占着（新开窗口），拦不住，所以用 Alt+N。
  document.addEventListener('keydown', function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    var kk = (e.key || '').toLowerCase();
    if (kk === 'n') {
      if (document.querySelector('.mask.on')) return;
      if (ST.mod === 'overview' || !FB.fields(ST.mod).length) return;
      e.preventDefault();
      openRecord(null);
      return;
    }
    if (kk === 'q') {
      if (document.querySelector('.mask.on')) return;
      e.preventDefault();
      openQuickAdd();
      return;
    }
    if (e.key === 'Enter') {
      var nb = document.querySelector('.modal #saveNext');
      if (nb) { e.preventDefault(); nb.click(); }
    }
  });

  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    var tag = (e.target && e.target.tagName) || '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    var key = (e.key || '').toLowerCase();
    if (key === 's') {
      e.preventDefault();
      // v24：表单开着时 Ctrl+S 应该是「存这张单」，不是「刷一下存储」
      var fm = document.querySelector('.mask.on .modal');
      if (fm) {
        var sb = fm.querySelector('#saveNext') || fm.querySelector('.modal-foot .btn.primary');
        if (sb) { sb.click(); return; }
      }
      FB.flush(); toast('已保存到本机'); return;
    }
    if (key === 'z' && !typing) {
      if (!FB.canUndo()) { toast('没有可撤销的操作', 'warn'); return; }
      e.preventDefault();
      var lbl = FB.undoLabel();
      var r = FB.undo();
      if (r) { ST.sel = {}; render(); toast('已撤销：' + lbl); }
      return;
    }
    if (key === 'k') {
      // v20：Ctrl/⌘+K 打开命令面板——既能跳功能，也能搜记录（原来的全局搜索在这里）
      e.preventDefault();
      openPalette();
      return;
    }
    if (key === 'm') { e.preventDefault(); openMonthPicker(); return; }
  });

  // v24：`/` 直接跳到搜索框（不在输入框里、没有弹窗时）
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    if (document.querySelector('.mask.on')) return;
    var si = $('#searchInput');
    if (!si) return;
    e.preventDefault();
    si.focus();
    si.select();
  });

  try { setTimeout(gcAttachments, 2500); } catch (e) { }

  // P2-1：PWA —— 只有 https（线上）才注册 Service Worker，本地 file:// 双击打开不受影响
  try {
    var secureOrigin = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if ('serviceWorker' in navigator && secureOrigin) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* 离线能力不可用不影响主功能 */ });
      });
    }
  } catch (e) { }

  window.FBApp = {
  openPromise, openChase, openPayWait, openPayCal, openMode, renderNav, go: go, state: ST, render: render, toast: toast, openMonthPicker: openMonthPicker, openWizard: openWizard, openCloseCheck: openCloseCheck, openDunning: openDunning,
  closeAllModals: function () { while (modalStack.length) closeModal(modalStack[modalStack.length - 1]); },
  openPackImport: openPackImport, packTemplateSheets: packTemplateSheets, packNotes: PACK_NOTES, XL: XL,
  openCashImport: openCashImport, cashTemplateSheets: cashTemplateSheets, cashNotes: CASH_NOTES,
  openOpeningImport: openOpeningImport, openingTemplateSheets: openingTemplateSheets, openingNotes: OPENING_NOTES,
  openTemplateCenter: openTemplateCenter, openSearch: openSearch, openBillCompare: openBillCompare, openPayCompare: openPayCompare };
})();
