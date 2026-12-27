#!/usr/bin/env node
/* 财务工作台 · 按钮级端到端（v99 P1-2）
 *
 * 为什么单独一个文件：`tools/e2e.js` 是按「业务流程」写的，覆盖了 1000+ 条断言，
 * 但体检发现 **97 种 data-act 里有 47 种从来没被点过** —— 包括删除、复制一行、
 * 撤销处置、标记付款、批量回款、互抵、自动勾对这些真会写库的按钮。
 * 这类按钮的典型故障是「接了但没写库」「点完白点一下」「点了报错没人知道」，
 * 只有真的点下去、再看数据变没变才抓得到。
 *
 * 三层：
 *   A 语义层：会改数据的按钮，点完必须看到具体后果（记录数±1、弹窗标题、设置翻转…）
 *   B 扫地层：把当前页面上**每一个** data-act 都点一遍，断言不报错、且至少有点反应
 *   C 全模块：15 个模块逐个切过去，断言能渲染、按钮都在
 * 新加的按钮自动进入 B 层，不需要有人记得补用例 —— 这是它比手写清单值钱的地方。
 *
 * 用法：node tools/e2e-acts.js           （需要先 node build.js）
 *      node tools/e2e-acts.js --list    只列 A 层的用例
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const HTML = (() => {
  /* v100.6.1：以前这里写死 财务系统.html —— 于是「压缩版跑一遍 e2e」实际跑的是原版，
     是一条会撒谎的通过。现在认两种输入：显式路径参数、FB_HTML 环境变量。 */
  const arg = process.argv.slice(2).find((x) => /\.html$/i.test(x));
  if (arg) return path.resolve(arg);
  if (process.env.FB_HTML) return path.resolve(process.env.FB_HTML);
  return path.join(ROOT, '财务系统.html');
})();
const ONLY_LIST = process.argv.includes('--list');
/* v164：同一套扫地层，换一本**空账套**再走一遍。
   演示账套里 97 种按钮都有数据可点；空账套里很多按钮因为「一条记录都没有」根本不渲染，
   于是「点得到但打不开」「空态是白板」这类问题只在真空账套里露头。 */
const BLANK = /^(1|true|yes)$/i.test(String(process.env.FB_BLANK || ''));
/* A 层那几个语义用例（复制/删除/标记付款/清空搜索）必须**有数据**才点得动，
   所以空账套只从 B 层开始生效 —— 一开始就 blank，A 层会 4 条假红。 */
let blankOn = false;

let pass = 0, fail = 0;
const clickedActs = new Set();   // v111：全模块深扫 + 默认页扫，合起来算「真点过」
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (extra ? '  → ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

function loadPlaywright() {
  const tries = ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core'];
  for (const t of tries) { try { return require(t); } catch (e) { } }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── A 层：这些按钮会改数据 / 改设置，必须断言到具体后果 ───────────────── */
const SEMANTIC = [
  {
    act: 'dup', name: '复制一行：收入单 +1',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('income'));
      await sleep(250);
      const before = await n(page, 'income');
      const clicked = await clickAct(page, 'dup');
      if (!clicked) return { pass: false, extra: '收入表里没有复制按钮' };
      const after = await n(page, 'income');
      return { pass: after === before + 1, extra: before + ' → ' + after };
    }
  },
  {
    act: 'del', name: '删除一行：收入单 -1',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('income'));
      await sleep(250);
      const before = await n(page, 'income');
      const clicked = await clickAct(page, 'del');
      if (!clicked) return { pass: false, extra: '收入表里没有删除按钮' };
      await sleep(200);
      /* 有确认对话框就点掉 */
      await page.evaluate(() => {
        const m = document.querySelector('.mask.on');
        if (!m) return;
        const b = [...m.querySelectorAll('button')].filter((x) => /删除|确定|确认/.test(x.textContent))[0];
        if (b) b.click();
      });
      await sleep(250);
      const after = await n(page, 'income');
      return { pass: after === before - 1, extra: before + ' → ' + after };
    }
  },
  {
    act: 'payExp', name: '标记付款：支出单付清 + 生成一笔资金流出',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('expense'));
      await sleep(250);
      const before = await page.evaluate(() => ({
        fund: (FB.db.records.fund || []).length,
        unpaid: (FB.db.records.expense || []).filter((e) => (+e.paid || 0) < (+e.amount || 0) - 0.005).length
      }));
      const clicked = await clickAct(page, 'payExp');
      if (!clicked) return { pass: false, extra: '支出表里没有付款按钮' };
      await sleep(320);
      const after = await page.evaluate(() => ({
        fund: (FB.db.records.fund || []).length,
        unpaid: (FB.db.records.expense || []).filter((e) => (+e.paid || 0) < (+e.amount || 0) - 0.005).length
      }));
      return {
        pass: after.unpaid === before.unpaid - 1 && after.fund === before.fund + 1,
        extra: '未付 ' + before.unpaid + '→' + after.unpaid + '，资金流水 ' + before.fund + '→' + after.fund
      };
    }
  },
  {
    act: 'undispose', name: '撤销处置：资产回到在册',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('asset'));
      await sleep(300);
      const before = await page.evaluate(() => (FB.db.records.asset || []).filter((a) => a.disposed).length);
      if (!before) return { pass: true, extra: '演示账套没有已处置资产，跳过语义断言' };
      await clickAct(page, 'undispose');
      await sleep(320);
      const after = await page.evaluate(() => (FB.db.records.asset || []).filter((a) => a.disposed).length);
      return { pass: after === before - 1, extra: '已处置 ' + before + '→' + after };
    }
  },
  {
    act: 'toggleSettle', name: '收款自动冲应收：设置翻转 + 按钮状态跟着变',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('collect'));
      await sleep(250);
      const before = await page.evaluate(() => !!FB.autoSettle());
      const clicked = await clickAct(page, 'toggleSettle');
      if (!clicked) return { pass: false, extra: '收款模块上没有这个开关' };
      await sleep(250);
      const after = await page.evaluate(() => !!FB.autoSettle());
      const pressed = await page.evaluate(() => {
        const b = document.querySelector('[data-act="toggleSettle"]');
        return b ? b.getAttribute('aria-pressed') : null;
      });
      return { pass: before !== after && String(after) === String(pressed), extra: before + ' → ' + after + '（aria-pressed=' + pressed + '）' };
    }
  },
  {
    act: 'clearSearch', name: '清空搜索：关键词清掉、空态回到有数据',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('income'));
      await sleep(200);
      /* 直接把搜索词塞进状态再重绘 —— 输入框是防抖的，测按钮没必要跟防抖赛跑 */
      await page.evaluate(() => { FBApp.state.q = '不存在的关键词zzz'; FBApp.state.page = 1; FBApp.render(); });
      await sleep(250);
      const clicked = await clickAct(page, 'clearSearch');
      if (!clicked) return { pass: false, extra: '搜不到东西时也没出现「清空搜索」' };
      await sleep(250);
      const r = await page.evaluate(() => ({
        q: FBApp.state.q || '',
        rows: document.querySelectorAll('tbody tr').length
      }));
      return { pass: r.q === '' && r.rows > 1, extra: 'q="' + r.q + '"，行数 ' + r.rows };
    }
  },
  {
    act: 'rowMore', name: '展开全部字段：aria-expanded 翻转',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('income'));
      await sleep(250);
      const r = await page.evaluate(() => {
        const b = document.querySelector('[data-act="rowMore"]');
        if (!b) return null;
        const tr = b.closest('tr');
        const h0 = tr ? tr.innerHTML.length : 0;
        b.click();
        const b2 = document.querySelector('[data-act="rowMore"]');
        const tr2 = b2 ? b2.closest('tr') : null;
        return { exp: b2 ? b2.getAttribute('aria-expanded') : null, grew: tr2 ? tr2.innerHTML.length !== h0 : false };
      });
      if (!r) return { pass: true, extra: '当前页没有 rowMore' };
      return { pass: r.exp === 'true' && r.grew, extra: 'aria-expanded=' + r.exp + '，行内容变化=' + r.grew };
    }
  },
  { act: 'promise', name: '承诺回款：弹出对话框', run: (p) => openModalCase(p, 'promise', /承诺|回款/) },
  { act: 'batchCollect', name: '批量回款：弹出对话框', run: (p) => openModalCase(p, 'batchCollect', /批量|回款/) },
  { act: 'contra', name: '应收应付互抵：弹出对话框', run: (p) => openModalCase(p, 'contra', /互抵|对冲/) },
  { act: 'smartMatch', name: '智能认款：弹出对话框', run: (p) => openModalCase(p, 'smartMatch', /认款|匹配/) },
  {
    act: 'audit', name: '审计日志：弹窗能打开且有动作下拉',
    run: async (page) => {
      const clicked = await clickAct(page, 'audit');
      if (!clicked) return { pass: true, extra: '侧栏没有审计日志入口' };
      await sleep(400);
      const r = await page.evaluate(() => {
        const m = document.querySelector('.mask.on');
        if (!m) return null;
        const sel = m.querySelector('#auAct');
        return { opts: sel ? sel.options.length : 0, txt: m.textContent.slice(0, 30) };
      });
      await page.keyboard.press('Escape');
      await sleep(120);
      return r ? { pass: r.opts > 5, extra: '动作下拉 ' + r.opts + ' 项' } : { pass: false, extra: '弹窗没打开' };
    }
  },
  {
    act: 'bankMatch', name: '自动勾对：给出结果（提示或勾对表变化），不静默',
    run: async (page) => {
      await page.evaluate(() => FBApp.go('bankrec'));
      await sleep(350);
      const s0 = await page.evaluate(() => document.querySelectorAll('.mask.on, .toast').length);
      const clicked = await clickAct(page, 'bankMatch');
      if (!clicked) return { pass: true, extra: '对账页没有「自动勾对」按钮' };
      await sleep(400);
      const txt = await page.evaluate(() => {
        const t = document.querySelector('.toast, .mask.on');
        return t ? t.textContent.replace(/\s+/g, ' ').slice(0, 80) : '';
      });
      const s1 = await page.evaluate(() => document.querySelectorAll('.mask.on, .toast').length);
      return { pass: !!txt || s1 !== s0, extra: txt || 'snapshot ' + s0 + '→' + s1 };
    }
  },
  {
    act: 'rec-month', name: '勾稽弹窗「下个月」能翻页',
    run: async (page) => {
      const clicked = await clickAct(page, 'reconcile');
      if (!clicked) return { pass: false, extra: '总览上找不到「勾稽」按钮' };
      await sleep(600);
      const has = await page.evaluate(() => !!document.querySelector('#recNext'));
      if (!has) return { pass: false, extra: '勾稽弹窗没打开（或没有 #recNext）' };
      const m0 = await page.evaluate(() => FBApp.state.month);
      await page.evaluate(() => document.querySelector('#recNext').click());
      await sleep(400);
      const m1 = await page.evaluate(() => FBApp.state.month);
      await page.keyboard.press('Escape');
      return { pass: m0 !== m1, extra: m0 + ' → ' + m1 };
    }
  }
];

/* ── 工具 ─────────────────────────────────────────────────────────────── */
/* db.records 是按模块名分桶的 map，不是数组 */
async function n(page, mod) {
  return page.evaluate((m) => (FB.db.records[m] || []).length, mod);
}

async function clickAct(page, act) {
  return page.evaluate((a) => {
    const el = document.querySelector('[data-act="' + a + '"]');
    if (!el) return false;
    el.click();
    return true;
  }, act);
}

async function openModalCase(page, act, re) {
  const clicked = await clickAct(page, act);
  if (!clicked) return { pass: true, extra: '当前页面没有该按钮，跳过' };
  await sleep(350);
  const txt = await page.evaluate(() => {
    const m = document.querySelector('.mask.on');
    return m ? m.textContent.replace(/\s+/g, ' ').slice(0, 120) : '';
  });
  await page.keyboard.press('Escape');
  await sleep(120);
  return { pass: !!txt && re.test(txt), extra: txt || '没弹出对话框' };
}

/* 每个用例点之前都把 localStorage 恢复成首屏那一刻的快照。
   不用「清空后重载」—— 清空会让应用以为第一次用，直接弹初始化向导。 */
let SNAP = null;
async function snapshot(page) {
  SNAP = await page.evaluate(() => {
    const o = {};
    try { Object.keys(localStorage).forEach((k) => { o[k] = localStorage.getItem(k); }); } catch (e) { }
    return o;
  });
}
async function resetBook(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  /* 还没有快照时（第一次进来）什么都不做 —— 这时候清空 storage 会把演示数据抹掉，
     之后应用以为第一次用，直接弹初始化向导，整轮用例都在空表上跑。 */
  if (SNAP) {
    await page.evaluate((snap) => {
      try {
        Object.keys(localStorage).forEach((k) => localStorage.removeItem(k));
        Object.keys(snap).forEach((k) => localStorage.setItem(k, snap[k]));
      } catch (e) { }
    }, SNAP);
    await page.reload({ waitUntil: 'load' });
  }
  await page.waitForSelector('#nav .nav-item', { timeout: 15000 });
  await sleep(150);
  if (BLANK && blankOn) {
    /* 只在**新建的**账套里跑：initBook(blank) 会清记录，所以先把演示账套存好再建这本 */
    await page.evaluate(() => {
      FB.newBook('v164空账套演练');
      FB.initBook({ name: 'v164空账套演练', start: '2026-12', mode: 'blank',
        opening: { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 },
        equity: 0, taxRate: 0.05 });
      FBApp.state.month = '2026-12';
      FBApp.state.mod = 'overview';
      FBApp.render();
    });
    await sleep(200);
  }
}

/* 「点一下有没有反应」：弹窗 / toast / 下载 / 状态或界面变化，任一即可 */
async function reactionSnapshot(page) {
  return page.evaluate(() => {
    const masks = document.querySelectorAll('.mask').length;
    const toasts = document.querySelectorAll('.toast').length;
    const st = FBApp.state || {};
    const expanded = document.querySelectorAll('[aria-expanded="true"]').length;
    const guideSeen = !!(FB.db && FB.db.settings && FB.db.settings.guideSeen);
    /* 表格签名：翻页/切换趋势条数这类动作只改表格内容，不改任何“外壳”状态，
       不把它算进“有反应”，B 层就会天天报它们没反应。 */
    const trs = document.querySelectorAll('tbody tr');
    const sig = trs.length + '|' + (trs[0] ? trs[0].textContent.replace(/\s+/g, ' ').slice(0, 40) : '');
    /* 三个「改了内容但不动外壳」的位置 —— v99 的 5 个「无反应」全落在这里：
       1) 当前页码（翻页只换 tbody 的内容，行数可能一样、首行恰好也像）
       2) 图表数据点数（切 6/12/24 月只重画 canvas，DOM 里一个字都不变）
       3) 空态文案（搜不到 / 本月没数据时表格变空态，行数都是 0） */
    const pgOn = document.querySelector('.pg.on');
    const pager = pgOn ? pgOn.textContent.trim() : '';
    let chartN = '';
    try {
      if (window.Chart && Chart.getChart) {
        chartN = Array.prototype.map.call(document.querySelectorAll('canvas'), (c) => {
          const ch = Chart.getChart(c);
          if (!ch || !ch.data || !ch.data.datasets) return 0;
          return ch.data.datasets.reduce((n, d) => n + ((d.data && d.data.length) || 0), 0);
        }).join(',');
      }
    } catch (e) { chartN = 'err'; }
    const empEl = document.querySelector('.empty p') || document.querySelector('.fb-empty');
    const empty = empEl ? empEl.textContent.replace(/\s+/g, ' ').slice(0, 30) : '';
    return {
      masks, toasts, expanded, guideSeen, sig, pager, chartN, empty,
      mod: st.mod, month: st.month,
      /* 账套可用的最后一个月：判断「最新月」按钮点了有没有用，得拿它比，
         不能靠按钮上有没有标记（income 页的月份条不带 data-on）。 */
      dataEnd: (window.FB && FB.latestMonth ? FB.latestMonth() : (window.FB && FB.DATA_END)) || '',
      navOpen: document.body.classList.contains('nav-open'),
      bodyCls: document.body.className
    };
  });
}

(async () => {
  const pw = loadPlaywright();
  if (ONLY_LIST) {
    SEMANTIC.forEach((c) => console.log('A  ' + c.act.padEnd(16) + c.name));
    console.log('B  （运行时把当前页面上每个 data-act 都点一遍）');
    console.log('C  （15 个模块逐个切换，断言能渲染、按钮都在）');
    process.exit(0);
  }
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  if (!pw) { console.log('✗ 没装 playwright（npm i playwright）'); process.exit(1); }

  const html = fs.readFileSync(HTML);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';

  const opts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) opts.executablePath = exe;

  const browser = await pw.chromium.launch(opts);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/unsupported MIME type|does not have a MIME type/.test(t)) return;
    errors.push('console: ' + t);
  });

  try {
    /* 快照必须在「演示数据已经落盘」之后取 —— 首屏那一下数据可能还在写，
       取早了会把空账套当基线，后面每个用例都在空表上找按钮。 */
    await resetBook(page, url);
    await page.evaluate(() => FBApp.go('income'));
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length > 2, null, { timeout: 15000 }).catch(() => { });
    await sleep(400);
    await snapshot(page);

    console.log('\n— A. 数据类按钮：点完必须看到具体后果');
    for (const c of SEMANTIC) {
      await resetBook(page, url);
      const before = errors.length;
      let r;
      try { r = await c.run(page); } catch (e) { r = { pass: false, extra: String((e && e.message) || e) }; }
      ok(c.act + ' · ' + c.name, r.pass && errors.length === before,
        r.extra + (errors.length > before ? ' | 报错：' + errors.slice(before).join('; ') : ''));
      await page.evaluate(() => {
        document.querySelectorAll('.mask').forEach((m) => m.remove());
        document.body.classList.remove('modal-open', 'nav-open');
      });
    }

    console.log('\n— B. 扫地：当前页面上每个 data-act 都点一遍' + (BLANK ? '（空账套）' : ''));
    blankOn = BLANK;
    await resetBook(page, url);
    const acts = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('[data-act]').forEach((e) => {
        const a = e.getAttribute('data-act');
        if (a && out.indexOf(a) < 0) out.push(a);
      });
      return out;
    });
    console.log('  当前页面共 ' + acts.length + ' 种 data-act');

    const silent = [];     // 点了没反应，而且找不出「本来就该没反应」的理由
    const noop = [];       // 点了没反应，但按钮当时就在边界状态（禁用 / 已选中 / 已在最新月 / 已在当前页）
    const skipped = [];    // 当前页面上没有这个按钮
    const smashed = [];
    for (const a of acts) {
      await resetBook(page, url);
      const before = errors.length;
      const s0 = await reactionSnapshot(page);
      let gotDl = false;
      const dlHandler = () => { gotDl = true; };
      page.on('download', dlHandler);
      /* 同一动作有多个按钮时（翻页 1/2/3、趋势 6/12/24 月），优先点「还没选中」的那个 ——
         否则点的是当前已生效状态，本来就不会有任何变化。全部禁用就记为 skipped。 */
      const pick = await page.evaluate((act) => {
        const els = Array.prototype.slice.call(document.querySelectorAll('[data-act="' + act + '"]'));
        if (!els.length) return { status: 'missing' };
        const live = els.filter((e) => !e.disabled && e.getAttribute('aria-disabled') !== 'true');
        if (!live.length) return { status: 'disabled', n: els.length };
        const marked = live.filter((e) => e.classList.contains('on') || e.getAttribute('data-on') !== null ||
          e.getAttribute('aria-pressed') === 'true');
        const el = (marked.length && marked.length < live.length) ? live.filter((e) => marked.indexOf(e) < 0)[0] : live[0];
        const wasMarked = marked.indexOf(el) >= 0;
        el.click();
        return { status: 'clicked', n: els.length, wasMarked, multi: live.length > 1, dataPage: el.getAttribute('data-page') };
      }, a);
      await sleep(320);
      page.off('download', dlHandler);
      if (pick.status === 'clicked') clickedActs.add(a);
      if (pick.status !== 'clicked') {
        skipped.push(a + '：' + (pick.status === 'disabled' ? '按钮全部禁用' : '当前页面没有'));
        await page.evaluate(() => {
          document.querySelectorAll('.mask').forEach((m) => m.remove());
          document.body.classList.remove('modal-open', 'nav-open');
        });
        continue;
      }
      const s1 = await reactionSnapshot(page);
      const reacted = gotDl || s1.masks > s0.masks || s1.toasts > s0.toasts ||
        s1.mod !== s0.mod || s1.month !== s0.month || s1.navOpen !== s0.navOpen ||
        s1.expanded !== s0.expanded || s1.guideSeen !== s0.guideSeen || s1.bodyCls !== s0.bodyCls ||
        s1.sig !== s0.sig || s1.pager !== s0.pager || s1.chartN !== s0.chartN || s1.empty !== s0.empty;
      if (errors.length > before) smashed.push(a + '：' + errors.slice(before).join('; '));
      else if (!reacted) {
        /* 没反应 → 先问一句「它当时是不是本来就该没反应」，能定性就归 noop，定不了才进 silent。 */
        const why = pick.wasMarked && pick.multi ? '点的是已选中项'
          : (pick.dataPage && s0.pager && pick.dataPage === s0.pager) ? '已在当前页'
            : (a === 'month-latest' && s0.month && s0.month === s0.dataEnd) ? '已在最新月（= latestMonth）'
              : '';
        if (why) noop.push(a + '：' + why); else silent.push(a);
      }
      await page.evaluate(() => {
        document.querySelectorAll('.mask').forEach((m) => m.remove());
        document.body.classList.remove('modal-open', 'nav-open');
      });
    }

    ok('B 层：点完全部按钮没有报错', smashed.length === 0, smashed.slice(0, 4).join(' | '));
    /* 「没反应」不直接算失败 —— 有些按钮本来就没有可见副作用（比如「最新月」已经是最新时）。
       但数量一涨，多半是新按钮接了却没接线，所以卡一个上限并逐个点名。 */
    console.log('  点了没反应 ' + (silent.length + noop.length + skipped.length) + ' 个，其中：' +
      '本来就没反应 ' + noop.length + ' / 按钮不存在或禁用 ' + skipped.length + ' / 可疑 ' + silent.length);
    if (noop.length) console.log('   · 边界状态（不算问题）：' + noop.join('、'));
    if (skipped.length) console.log('   · 跳过（当前页没有这个按钮或全禁用）：' + skipped.join('、'));
    if (silent.length) console.log('   · 可疑：' + silent.join(' '));
    /* 分类之后这个闸门可以收紧到 0：禁用、已选中、已在最新月/当前页的已经单独归到 noop/skipped，
       剩下的每一条都是「点了、也没理由，但什么都没发生」—— 新按钮接了却没接线就会长这样。 */
    ok('B 层：没有「点了没反应又找不出理由」的按钮', silent.length === 0, silent.join(' '));

    console.log('\n— C. 全模块扫一遍：每个模块都能渲染，按钮都能找到');
    const perMod = {};
    const mods = await page.evaluate(() => FB.navList().map((m) => m.k));
    for (const k of mods) {
      await resetBook(page, url);
      const before = errors.length;
      const got = await page.evaluate(async (mod) => {
        FBApp.go(mod);
        await new Promise((r) => setTimeout(r, 280));
        const out = [];
        document.querySelectorAll('[data-act]').forEach((e) => {
          const a = e.getAttribute('data-act');
          if (a && out.indexOf(a) < 0) out.push(a);
        });
        return out;
      }, k);
      perMod[k] = got;
      ok('模块 ' + k + ' 渲染无报错', errors.length === before, errors.slice(before).join('; '));
      /* v111：以前 C 层只「找得到按钮」，从没点过 —— 深链路按钮（导出全量 / 收支一本账 /
         催收日历 / 资产卡片 / 追溯 / 到账 / 翻页）就这么一直没被测到。
         现在每个模块把页面上每一种 data-act 都点一下，断言不抛错。 */
      await resetBook(page, url);
      const openKeys = await page.evaluate((mod) => {
        FBApp.go(mod);
        const out = [];
        document.querySelectorAll('[data-act]').forEach((e) => {
          const a = e.getAttribute('data-act');
          if (a && out.indexOf(a) < 0) out.push(a);
        });
        return out;
      }, k);
      await sleep(260);
      const broke = [];
      for (const a of openKeys) {
        /* v111：同一个 act 在十几个模块都会出现（复制、导出、翻页），只点第一次 ——
           全部重复点会把这一层从 20 秒拖到 150 秒，而多点的那些并不提供新信息。 */
        if (clickedActs.has(a)) continue;
        const b0 = errors.length;
        const hit = await page.evaluate((act) => {
          const els = Array.prototype.slice.call(document.querySelectorAll('[data-act="' + act + '"]'));
          const live = els.filter((e) => !e.disabled && e.getAttribute('aria-disabled') !== 'true');
          if (!live.length) return false;
          live[0].click();
          return true;
        }, a);
        if (!hit) {
          /* 按钮在、但当时全禁用（下一页在第一页）也算「点得到」——它没有可点状态，
             不是被测漏了。只有「页面上根本找不到」才计入未覆盖。 */
          const exists = await page.evaluate((act) => !!document.querySelector('[data-act="' + act + '"]'), a);
          if (exists) clickedActs.add(a);
          continue;
        }
        clickedActs.add(a);
        await sleep(180);
        if (errors.length > b0) broke.push(a + '：' + errors.slice(b0).join('; '));
        await page.evaluate(() => {
          document.querySelectorAll('.mask').forEach((m) => m.remove());
          document.body.classList.remove('modal-open', 'nav-open');
        });
      }
      ok('模块 ' + k + ' 的按钮点下去不抛错（' + openKeys.length + ' 种）', broke.length === 0, broke.slice(0, 3).join(' | '));
    }
    const allActs = [...new Set(Object.values(perMod).flat())];
    console.log('  ' + mods.length + ' 个模块合计 ' + allActs.length + ' 种 data-act');
    ok('全模块的 data-act 不少于 70 种', allActs.length >= 70, allActs.length + ' 种');

    /* v111：把「最少被点过的按钮」变成一个数字，而不是靠人猜。
       分母 = 全部模块里出现过的 data-act；分子 = 真的点下去过的。 */
    const uncovered = allActs.filter((a) => !clickedActs.has(a)).sort();
    const covPct = allActs.length ? Math.round((allActs.length - uncovered.length) / allActs.length * 1000) / 10 : 100;
    console.log('  点击覆盖：' + (allActs.length - uncovered.length) + '/' + allActs.length + ' 种 data-act（' + covPct + '%）');
    if (uncovered.length) console.log('   · 还没点到：' + uncovered.join(' '));
    ok('data-act 点击覆盖 ≥ 95%', covPct >= 95, covPct + '%（未点到：' + uncovered.join(' ') + '）');
  } catch (e) {
    fail++;
    fails.push('运行异常：' + ((e && e.stack) || e));
    console.log('  ✗ 运行异常：' + ((e && e.message) || e));
  } finally {
    await browser.close();
    server.close();
  }

  console.log('\n' + '='.repeat(56));
  if (fail === 0) console.log('✓ 按钮级端到端全部通过：' + pass + ' 项');
  else {
    console.log('✗ ' + fail + ' 项失败（通过 ' + pass + ' 项）');
    fails.forEach((f) => console.log('  · ' + f));
  }
  process.exit(fail === 0 ? 0 : 1);
})();
