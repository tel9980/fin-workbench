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
    month: __st0.lastMonth || FB.latestMonth(),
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
  // v287：被动同步（render）只更新本页内存视图，不回写盘 —— 否则两标签页一收一写无限乒乓
  var lastViewSave = 0;
  function rememberView(silent) {
    var base = FB.settings() || {};
    if (base.lastMod === ST.mod && base.lastMonth === ST.month) return;
    base.lastMod = ST.mod;
    base.lastMonth = ST.month;
    if (silent) return;                                   // render() 触发的被动同步：仅改内存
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

  /* ---------------- v290：账期弹窗的「批量填」 ----------------
   * 客户账期 / 供应商账期都是「一家一行」，客户一多就得一行行敲。
   * 这里只记住「上次批量填过的天数」，存本机（不进账套、不上云）：
   *   - 下次打开弹窗，天数框默认就是这个数，省得每次重填 30；
   *   - 批量填本身只改输入框的值，落库仍走原来的「保存账期」，手改随时覆盖。 */
  var TERM_FILL_KEY = 'FIN_WORKBENCH_TERM_FILL';
  function termFillDefault() {
    var v = ''; try { v = localStorage.getItem(TERM_FILL_KEY) || ''; } catch (e) { /* 隐私模式 */ }
    var n = +v;
    return (v !== '' && !isNaN(n) && n >= 0 && n <= 365) ? Math.round(n) : 30;
  }
  function termFillSave(n) {
    var d = Math.round(+n);
    if (isNaN(d) || d < 0 || d > 365) return;
    try { localStorage.setItem(TERM_FILL_KEY, String(d)); } catch (e) { /* 存不下不影响本次 */ }
  }
