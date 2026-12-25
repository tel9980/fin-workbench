#!/usr/bin/env node
/* 场景：从「新建账套」开始，用模拟数据跑满 24 个月，然后逐页截图取数（v270）
   用法：node tools/scene-simbook.js [--seed 2026] [--month 2026-08]
*/
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, '财务系统.html');
const OUT = path.join(ROOT, 'shots');
const argv = process.argv.slice(2);
const getArg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const SEED = +getArg('seed', 2026);
const MONTH = getArg('month', '2026-08');

function loadPW() {
  for (const t of ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core']) {
    try { return require(t); } catch (e) { }
  }
  return null;
}

(async () => {
  const pw = loadPW();
  if (!pw) { console.log('✗ 没装 playwright'); process.exit(1); }
  if (!fs.existsSync(HTML)) { console.log('✗ 先跑 node build.js'); process.exit(1); }
  const html = fs.readFileSync(HTML);
  const server = http.createServer((q, s) => { s.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); s.end(html); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const opts = { args: ['--no-sandbox', '--disable-dev-shm-usage'], viewport: { width: 1440, height: 900 } };
  const exe = process.env.PW_CHROMIUM || (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome') ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) opts.executablePath = exe;
  const browser = await pw.chromium.launch(opts);
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e && e.message || e)));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  /* 1) 走真入口：打开「初始化账套」向导 */
  await page.evaluate(() => { document.querySelector('[data-act="initBook"]')?.click(); });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'v270-01-新建账套向导.png') });

  /* 2) 填期初、选清空 */
  await page.evaluate(() => {
    const set = (id, v) => { const el = document.querySelector('#' + id); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
    set('ibName', '模拟新账 · 演示');
    set('ibStart', '2025-01');
    set('ibMoney', 600000); set('ibRecv', 0); set('ibPay', 0); set('ibOrig', 0); set('ibDep', 0); set('ibEquity', 600000);
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'v270-02-期初平衡提示.png') });
  /* 走到第 3 步并完成 */
  await page.evaluate(() => { document.querySelector('#ibNext').click(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { document.querySelector('#ibNext').click(); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'v270-03-清空与模式.png') });
  const beforeConfirm = await page.evaluate(() => { window.confirm = () => true; return true; });
  await page.evaluate(() => { document.querySelector('#ibNext').click(); });
  await page.waitForTimeout(900);

  /* 3) 注入可复用的造数库，跑 24 个月 */
  const libSrc = fs.readFileSync(path.join(__dirname, 'lib-simbook.js'), 'utf8')
    .replace("module.exports = { generateBook };", "window.__genSim = generateBook;");
  await page.addScriptTag({ content: libSrc });
  const rep = await page.evaluate(([seed]) => {
    const r = window.__genSim(window.FB, seed, { fresh: false, makeBook: false, close: false });
    return { months: r.months, adj: r.adj, fails: r.fails.length, vcDiff: r.vcDiff, notes: r.notes, rcFail: r.rcFail, rcWarn: r.rcWarn, closeFail: r.closeFail };
  }, [SEED]);
  console.log('造数结果：', JSON.stringify(rep));

  /* 3b) 把工作台月份切到模拟数据的最后一个月 */
  await page.evaluate(() => {
    const btn = document.querySelector('[data-act="month-latest"]');
    if (btn) btn.click();
  });
  await page.waitForTimeout(1200);

  /* 4) 逐页截图 + 取数 */
  const pages = [['mod', 'overview', 'v270-04-总览'], ['mod', 'income', 'v270-05-收入'], ['mod', 'payable', 'v270-06-应付'], ['act', 'reports', 'v270-07-三大报表'], ['act', 'reconcile', 'v270-08-勾稽校验'], ['act', 'coa', 'v270-09-科目余额表']];
  const nums = await page.evaluate(([m]) => {
    const out = {};
    const bs = window.FB.balanceSheet(m);
    out.assets = bs.totalAssets; out.liab = bs.totalLiab; out.equity = bs.totalEquity; out.balanced = bs.balanced; out.cash = bs.cash;
    const is = window.FB.incomeStatement ? window.FB.incomeStatement(m) : null;
    if (is) { out.rev = is.revenue; out.net = is.netProfit; }
    const rc = window.FB.reconcile(m);
    out.rcFail = (rc.items || []).filter(x => x.kind === 'fail' && !x.ok).length;
    out.rcWarn = (rc.items || []).filter(x => x.kind === 'warn' && x.ok === false).length;
    const vc = window.FB.voucherCheck(m);
    out.vcErrors = (vc.errors || []).length; out.vcDiff = vc.diffCount || 0; out.vcNotes = vc.noteCount || 0;
    const tb = window.FB.coaTrialBalance(m); out.accounts = tb.length;
    out.records = Object.keys(window.FB.db.records).reduce((a, k) => a + (window.FB.db.records[k] || []).length, 0);
    return out;
  }, [MONTH]);
  console.log('取数（' + MONTH + '）：', JSON.stringify(nums));

  for (const [kind, key, file] of pages) {
    await page.evaluate(([kind, key]) => {
      const sel = kind === 'mod' ? '#nav [data-mod="' + key + '"]' : '[data-act="' + key + '"]';
      const btn = document.querySelector(sel);
      if (btn) btn.click();
    }, [kind, key]);
    await page.waitForTimeout(1400);
    if (file === 'v270-09-科目余额表') {
      await page.evaluate(() => { const t = Array.from(document.querySelectorAll('[role="tab"],.tab,.seg button')).find(x => /余额表/.test(x.textContent)); if (t) t.click(); });
      await page.waitForTimeout(1000);
    }
    await page.screenshot({ path: path.join(OUT, file + '.png'), fullPage: false });
  }

  console.log('页面错误：', errs.length ? errs.slice(0, 5) : '无');
  await browser.close();
  server.close();
})();
