#!/usr/bin/env node
/* 上手指南截图：从「新建账套」三步向导开始，录入 2026 全年 12 个月模拟数据，逐屏截图。
   产物：shots/guide-NN-*.png（docs/上手指南_从新建账套到全年账.md 引用）
   用法：node tools/scene-guide.js
*/
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, '财务系统.html');
const OUT = path.join(ROOT, 'shots');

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

  const opts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) opts.executablePath = exe;
  const browser = await pw.chromium.launch(opts);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e && e.message || e)));

  const shot = (name) => page.screenshot({ path: path.join(OUT, name + '.png') });
  const clickAct = (act) => page.evaluate((a) => {
    let b = document.querySelector('[data-act="' + a + '"]');
    if (!b) { b = document.createElement('button'); b.setAttribute('data-act', a); b.style.display = 'none'; document.body.appendChild(b); }
    b.click();
  }, act);

  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await shot('guide-00-开屏首页');

  /* ---- 1. 新建账套：三步向导（走真实入口） ---- */
  await page.evaluate(() => { document.querySelector('[data-act="initBook"]').click(); });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const set = (id, v) => { const el = document.querySelector('#' + id); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
    set('ibName', '示例贸易有限公司');
    set('ibStart', '2026-01');
  });
  await page.waitForTimeout(300);
  await shot('guide-01-建账第1步-账套信息');
  await page.evaluate(() => { document.querySelector('#ibNext').click(); });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const set = (id, v) => { const el = document.querySelector('#' + id); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
    set('ibMoney', 600000); set('ibEquity', 600000);
  });
  await page.waitForTimeout(300);
  await shot('guide-02-建账第2步-期初余额');
  await page.evaluate(() => { document.querySelector('#ibNext').click(); });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const m = document.querySelector('input[name="ibMode"][value="blank"]'); if (m) m.checked = true;
    const w = document.querySelector('input[name="ibWho"][value="basic"]'); if (w) w.checked = true;
  });
  await page.waitForTimeout(300);
  await shot('guide-03-建账第3步-起步与模式');
  await page.evaluate(() => { window.confirm = () => true; document.querySelector('#ibNext').click(); });
  await page.waitForTimeout(1200);
  console.log('建账完成：', await page.evaluate(() => JSON.stringify({ name: FB.db.name, start: FB.MONTHS[0], last: FB.MONTHS[FB.MONTHS.length - 1], months: FB.MONTHS.length, mode: FB.mode() })));

  /* ---- 2. 注入模拟数据：2026-01 ~ 2026-12 全年，月结全关后把 12 月重开，留给演示「本月收尾」 ---- */
  const libSrc = fs.readFileSync(path.join(__dirname, 'lib-simbook.js'), 'utf8')
    .replace("module.exports = { generateBook };", "window.__genSim = generateBook;");
  await page.addScriptTag({ content: libSrc });
  const rep = await page.evaluate(() => {
    const r = window.__genSim(window.FB, 2026, { fresh: false, makeBook: false, close: true, end: '2026-12' });
    try { FB.reopenMonth('2026-12'); } catch (e) { }
    return { months: r.months, adj: r.adj, fails: r.fails.length, vcDiff: r.vcDiff, notes: r.notes, rcFail: r.rcFail, rcWarn: r.rcWarn, closeFail: r.closeFail };
  });
  console.log('模拟数据：', JSON.stringify(rep));

  /* 切到最新月（2026-12） */
  await page.evaluate(() => { const b = document.querySelector('[data-act="month-latest"]'); if (b) b.click(); });
  await page.waitForTimeout(1000);
  await page.evaluate(() => { const m = document.querySelector('#nav [data-mod="overview"]'); if (m) m.click(); });
  await page.waitForTimeout(1200);
  console.log('取数：', await page.evaluate((m) => JSON.stringify((() => {
    const bs = FB.balanceSheet(m);
    return { assets: bs.totalAssets, liab: bs.totalLiab, equity: bs.totalEquity, balanced: bs.balanced, cash: bs.cash,
      rc: (FB.reconcile(m).items || []).filter(x => x.kind === 'fail' && !x.ok).length, vcDiff: FB.voucherCheck(m).diffCount || 0 };
  })()), await page.evaluate(() => FB.latestMonth())));
  await shot('guide-04-首页总览-全年账');

  /* ---- 3. 日常五个入口：四个业务页 + 对账单弹窗 ---- */
  const entries = [['expense', 'guide-05-入口-费用单'], ['payroll', 'guide-06-入口-工资'], ['tax', 'guide-07-入口-税单'], ['fund', 'guide-08-入口-资金流水']];
  for (const [k, f] of entries) {
    await page.evaluate((kk) => { const b = document.querySelector('[data-act="n:' + kk + '"]') || document.querySelector('#nav [data-mod="' + kk + '"]'); if (b) b.click(); }, k);
    await page.waitForTimeout(1300);
    await shot(f);
  }
  await page.evaluate(() => { const m = document.querySelector('#nav [data-mod="receivable"]'); if (m) m.click(); });
  await page.waitForTimeout(800);
  await clickAct('stmtIn');
  await page.waitForTimeout(900);
  await shot('guide-09-入口-对账单导入');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  /* ---- 4. 月底：月结向导、关账前体检、调整凭证、关账/年结 ---- */
  await page.evaluate(() => { const m = document.querySelector('#nav [data-mod="overview"]'); if (m) m.click(); });
  await page.waitForTimeout(800);
  await clickAct('wizard');
  await page.waitForTimeout(900);
  await shot('guide-10-月结向导');
  await page.evaluate(() => { const b = document.querySelector('#wzCheck'); if (b) b.click(); });
  await page.waitForTimeout(800);
  await shot('guide-11-关账前体检');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  await clickAct('adjust');
  await page.waitForTimeout(900);
  await shot('guide-12-调整凭证中心');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  await clickAct('closing');
  await page.waitForTimeout(1000);
  await shot('guide-13-关账面板');
  /* 滚到「年末结转」那一段再拍一张 */
  await page.evaluate(() => {
    const body = document.querySelector('.modal-body') || document.querySelector('.modal');
    if (!body) return;
    const all = Array.from(body.querySelectorAll('*'));
    const t = all.find(x => x.children.length === 0 && /年末结转/.test(x.textContent || ''));
    if (t) t.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(500);
  await shot('guide-14-年末结转');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  /* ---- 5. 校验：勾稽 30 项、三大报表 ---- */
  await clickAct('reconcile');
  await page.waitForTimeout(1000);
  await shot('guide-15-勾稽校验');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  await clickAct('reports');
  await page.waitForTimeout(1200);
  await shot('guide-16-三大报表');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  /* ---- 6. 备份 ---- */
  await clickAct('backup');
  await page.waitForTimeout(1200);
  await shot('guide-17-数据备份与恢复');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  console.log('页面错误：', errs.length ? errs.slice(0, 5) : '无');
  await browser.close();
  server.close();
})();
