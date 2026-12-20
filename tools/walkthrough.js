#!/usr/bin/env node
/* 教程走查（v229）：从「新建账套」开始，按新手教程的五入口录一套模拟数据，
   每一步把手算数写死在断言里，看系统报出来的数是否一分不差。

   用法：node tools/walkthrough.js
   只读浏览器里的 localStorage（每个上下文都是新的），不动你的真账本。 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const HTML = process.env.FB_HTML ? path.resolve(process.env.FB_HTML) : path.join(ROOT, '财务系统.html');
const M = '2026-12';

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (extra !== undefined ? '  → ' + extra : '')); console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + extra : '')); }
}
function near(a, b, tol) { return Math.abs((+a || 0) - (+b || 0)) <= (tol || 0.005); }

function loadPlaywright() {
  for (const t of ['playwright', 'playwright-core', '/workspace/cf-md-notes/node_modules/playwright-core']) {
    try { return require(t); } catch (e) { }
  }
  return null;
}

(async () => {
  if (!fs.existsSync(HTML)) { console.log('✗ 产物不存在，先跑 node build.js'); process.exit(1); }
  const pw = loadPlaywright();
  if (!pw) { console.log('✗ 没装 playwright'); process.exit(1); }

  const html = fs.readFileSync(HTML);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';

  const launchOpts = { args: ['--no-sandbox', '--disable-dev-shm-usage'] };
  const exe = process.env.PW_CHROMIUM ||
    (fs.existsSync('/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome')
      ? '/root/.cache/ms-playwright/chromium-1148/chrome-linux/chrome' : '');
  if (exe) launchOpts.executablePath = exe;

  const browser = await pw.chromium.launch(launchOpts);
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/unsupported MIME|MIME type/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  const setVal = (sel, v) => page.evaluate(([s, val]) => {
    const el = document.querySelector(s);
    if (!el) throw new Error('找不到 ' + s);
    el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [sel, v]);

  const wait = (ms) => page.waitForTimeout(ms || 300);

  const closeAll = async () => { await page.evaluate(() => window.FBApp && FBApp.closeAllModals()); await wait(150); };

  const snap = () => page.evaluate((m) => {
    const bs = FB.balanceSheet(m), cf = FB.cashFlow(m), is = FB.incomeStatement(m);
    const line = (arr, re) => { const r = (arr || []).find((x) => re.test(String(x.label || ''))); return r ? (+r.value || 0) : 0; };
    return {
      is: { rev: +is.rev || 0, cost: +is.cost || 0, admin: +is.admin || 0, payroll: +is.payroll || 0, taxSurcharge: +is.taxSurcharge || 0, netProfit: +is.netProfit || 0 },
      bs: { totalAssets: +bs.totalAssets || 0, totalLiab: +bs.totalLiab || 0, totalEquity: +bs.totalEquity || 0, equityAdjust: +bs.equityAdjust || 0, balanced: !!bs.balanced,
        cash: line(bs.assets, /^货币资金/), ar: line(bs.assets, /^应收账款/),
        ap: line(bs.liabs, /^应付账款/), adv: line(bs.liabs, /^预收款项/), taxPayable: +bs.taxPayable || 0, payrollPayable: +bs.payrollPayable || 0 },
      cf: { net: +cf.net || 0, end: +cf.end || 0, begin: +cf.begin || 0, unfiled: +cf.unfiled || 0 },
      counts: Object.keys(FB.db.records).reduce((a, k) => { a[k] = (FB.db.records[k] || []).length; return a; }, {})
    };
  }, M);

  const addRec = async (kind, fields) => {
    await page.evaluate((k) => window.FBApp.go(k), kind);
    await wait(200);
    await page.click('#toolbar [data-act="add"]');
    await page.waitForSelector('#fld_date', { timeout: 5000 });
    for (const [k, v] of Object.entries(fields)) {
      await setVal('#fld_' + k, String(v));
    }
    await page.click('#saveRec');
    await wait(350);
    await closeAll();
  };

  try {
    await page.goto(url, { waitUntil: 'load' });
    await wait(600);

    /* ---------- 一、按教程新建账套 ---------- */
    console.log('\n== 一、按教程新建账套（清空演示，基本模式） ==');
    await page.locator('[data-act="initBook"]:visible').first().click();
    await page.waitForSelector('#ibName');
    await setVal('#ibName', '教程演示公司');
    await setVal('#ibStart', M);
    await page.click('#ibNext');
    await wait(150);
    await setVal('#ibMoney', 120000);
    await setVal('#ibRecv', 30000);
    await setVal('#ibPay', 10000);
    await setVal('#ibOrig', 0);
    await setVal('#ibDep', 0);
    await setVal('#ibEquity', 140000);
    await setVal('#ibTax', 5);
    await page.click('#ibNext');
    await wait(150);
    await page.click('#ibNext');   // 清空演示 + 基本模式（默认勾选）
    await wait(900);
    await closeAll();

    let s = await snap();
    ok('账套名 = 教程演示公司', await page.evaluate(() => FB.bookInfo().name === '教程演示公司'));
    ok('基本模式已生效', await page.evaluate(() => FB.mode() === 'basic'), await page.evaluate(() => FB.mode()));
    ok('期初货币资金 = 120000', near(s.bs.cash, 120000), s.bs.cash);
    ok('期初应收 = 30000', near(s.bs.ar, 30000), s.bs.ar);
    ok('期初应付 = 10000', near(s.bs.ap, 10000), s.bs.ap);
    ok('期初权益 = 140000', near(s.bs.totalEquity, 140000), s.bs.totalEquity);
    ok('期初三表平衡', s.bs.balanced, s.bs);

    /* ---------- 二、对账单导入（应收） ---------- */
    console.log('\n== 二、对账单导入（应收） ==');
    await page.click('.d5-btn[data-act="stmtIn"]');
    await page.waitForSelector('#stText');
    await setVal('#stText', '客户\t期初余额\t本期新增\t本期已收(已付)\n华东商贸\t\t126000\t60000');
    await wait(200);
    await page.click('#stRun');
    await wait(900);
    await closeAll();
    s = await snap();
    ok('收入 = 126000', near(s.is.rev, 126000), s.is.rev);
    ok('应收 = 96000（30000 + 126000 − 60000）', near(s.bs.ar, 96000), s.bs.ar);
    ok('货币资金 = 180000（120000 + 60000）', near(s.bs.cash, 180000), s.bs.cash);
    ok('利润 = 126000', near(s.is.netProfit, 126000), s.is.netProfit);
    ok('平衡差额 = 0', near(s.bs.equityAdjust, 0), s.bs.equityAdjust);

    /* ---------- 三、对账单导入（应付） ---------- */
    console.log('\n== 三、对账单导入（应付） ==');
    await page.click('.d5-btn[data-act="stmtIn"]');
    await page.waitForSelector('#stText');
    await page.click('.seg-stmt .seg-btn[data-kd="payable"]');
    await wait(400);
    await page.waitForSelector('#stText');
    await setVal('#stText', '供应商\t期初余额\t本期新增\t本期已付\t归属\n华南包材\t\t30000\t20000\t管理费用');
    await wait(200);
    await page.click('#stRun');
    await wait(900);
    await closeAll();
    s = await snap();
    ok('管理费用 = 30000', near(s.is.admin, 30000), s.is.admin);
    ok('应付 = 20000（10000 + 30000 − 20000）', near(s.bs.ap, 20000), s.bs.ap);
    ok('货币资金 = 160000（180000 − 20000）', near(s.bs.cash, 160000), s.bs.cash);
    ok('利润 = 96000（126000 − 30000）', near(s.is.netProfit, 96000), s.is.netProfit);
    ok('平衡差额 = 0', near(s.bs.equityAdjust, 0), s.bs.equityAdjust);

    /* ---------- 四、费用单 ---------- */
    console.log('\n== 四、费用单（房租 5000，已付） ==');
    await addRec('expense', { date: M + '-10', title: '办公室房租', party: '房东', amount: 5000, budgetItem: '管理费用', actualOut: 5000 });
    s = await snap();
    ok('管理费用 = 35000（30000 + 5000）', near(s.is.admin, 35000), s.is.admin);
    ok('货币资金 = 155000（160000 − 5000）', near(s.bs.cash, 155000), s.bs.cash);
    ok('利润 = 91000（96000 − 5000）', near(s.is.netProfit, 91000), s.is.netProfit);
    ok('平衡差额 = 0', near(s.bs.equityAdjust, 0), s.bs.equityAdjust);

    /* ---------- 五、工资单 ---------- */
    console.log('\n== 五、工资单（8000，已发） ==');
    /* v230：不再手录「发放工资」流水 —— 工资单填了「已发放 8000」应当自动生成这条流出。
       这正是 v230 修的那个缺陷：以前不填流水，现金不停在 155000、平衡差额多 8000。 */
    await addRec('payroll', { date: M + '-15', title: '12月工资', amount: 8000, headcount: 2, paidAmt: 8000 });
    s = await snap();
    ok('工资 = 8000', near(s.is.payroll, 8000), s.is.payroll);
    ok('应付职工薪酬 = 0（已发）', near(s.bs.payrollPayable, 0), s.bs.payrollPayable);
    ok('货币资金 = 147000（155000 − 8000，自动流水）', near(s.bs.cash, 147000), s.bs.cash);
    ok('利润 = 83000（91000 − 8000）', near(s.is.netProfit, 83000), s.is.netProfit);
    ok('平衡差额 = 0（工资单自动生成发放流水，现金跟着减）', near(s.bs.equityAdjust, 0), s.bs.equityAdjust);
    const wageAuto = await page.evaluate(() => (FB.db.records.fund || []).filter((f) => f.source === 'payroll' && /工资发放/.test(String(f.title || ''))).map((f) => +f.amount || 0));
    ok('工资发放流水自动生成 1 条、金额 8000（source=payroll）',
      wageAuto.length === 1 && near(wageAuto[0], 8000), JSON.stringify(wageAuto));

    /* ---------- 六、税单（计提 + 上缴） ---------- */
    console.log('\n== 六、税单（附加税费 2000 计提，再上缴） ==');
    await addRec('tax', { date: M + '-20', title: '12月附加税费', amount: 2000, taxType: '附加税费', isRemit: '计提', taxAmt: 2000 });
    s = await snap();
    ok('税金及附加 = 2000', near(s.is.taxSurcharge, 2000), s.is.taxSurcharge);
    ok('应交税费 = 2000（已计提未缴）', near(s.bs.taxPayable, 2000), s.bs.taxPayable);
    ok('利润 = 81000（83000 − 2000）', near(s.is.netProfit, 81000), s.is.netProfit);
    ok('货币资金 = 147000（计提不动钱）', near(s.bs.cash, 147000), s.bs.cash);

    await addRec('tax', { date: M + '-22', title: '12月附加税费上缴', amount: 2000, taxType: '附加税费', isRemit: '上缴', taxAmt: 2000 });
    s = await snap();
    ok('应交税费 = 0（已上缴）', near(s.bs.taxPayable, 0), s.bs.taxPayable);
    ok('货币资金 = 145000（147000 − 2000）', near(s.bs.cash, 145000), s.bs.cash);
    ok('利润仍是 81000（上缴不再砍利润）', near(s.is.netProfit, 81000), s.is.netProfit);

    /* ---------- 七、资金流水 + 预收 ---------- */
    console.log('\n== 七、资金流水（收定金 3000，标预收） ==');
    await addRec('fund', { date: M + '-25', title: '客户丙定金', party: '客户丙', amount: 3000, direction: '流入', account: '基本户', cashFlow: '经营' });
    s = await snap();
    ok('货币资金 = 148000（145000 + 3000）', near(s.bs.cash, 148000), s.bs.cash);
    ok('预收款项 = 0（还没标预收，不算负债）', near(s.bs.adv, 0), s.bs.adv);
    ok('现金流分类无残差', near(s.cf.unfiled, 0), s.cf.unfiled);
    const fid = await page.evaluate(() => {
      const fs_ = FB.db.records.fund || [];
      const f = fs_.find((x) => /客户丙定金/.test(String(x.title || '')));
      return f ? f.id : '';
    });
    ok('找到定金流水', !!fid);
    await page.evaluate((id) => window.FB.markPrepaid(id, 'adv', '客户定金'), fid);
    await wait(300);
    s = await snap();
    ok('预收款项 = 3000', near(s.bs.adv, 3000), s.bs.adv);
    ok('现金流分类无残差（标预收后）', near(s.cf.unfiled, 0), s.cf.unfiled);
    ok('利润仍是 81000（预收不是收入）', near(s.is.netProfit, 81000), s.is.netProfit);

    /* v231：挂了预收的流水不再被催认领（待办 / 认领面板），但认领弹窗仍列出来 */
    const cs = await page.evaluate((m) => {
      const c1 = FB.claimSummary(m), c2 = FB.claimSummary(m, { withPrepaid: true });
      let td = [];
      try { td = FB.todoSummary(m); } catch (e) { }
      const it = (td || []).find((x) => x.k === 'claims');
      let navFund = -1;
      try { navFund = FB.navCounts ? FB.navCounts(m).fund : -1; } catch (e) { }
      return { count1: c1.count, count2: c2.count, pending: c2.pendingCount,
        hasPrep: (c2.list || []).some((x) => x.prepaid === 'adv' && Math.abs((+x.amount || 0) - 3000) <= 0.005),
        hasClaimsItem: !!it, navFund: navFund };
    }, M);
    ok('挂上预收后不算「没挂单」（待认领 0 笔、待办不进 claims 项）',
      cs.count1 === 0 && cs.hasClaimsItem === false && cs.navFund === 0, JSON.stringify(cs));
    ok('认领弹窗仍列出已标预收的流水（withPrepaid 列 1 笔、pendingCount 0）',
      cs.count2 === 1 && cs.pending === 0 && cs.hasPrep, JSON.stringify(cs));

    /* ---------- 八、收口：三表 + 勾稽 ---------- */
    console.log('\n== 八、收口核对 ==');
    s = await snap();
    ok('资产 = 244000（现金 148000 + 应收 96000）', near(s.bs.totalAssets, 244000), s.bs.totalAssets);
    ok('负债 = 23000（应付 20000 + 预收 3000）', near(s.bs.totalLiab, 23000), s.bs.totalLiab);
    ok('权益 = 221000（140000 + 81000）', near(s.bs.totalEquity, 221000), s.bs.totalEquity);
    ok('资产 = 负债 + 权益', near(s.bs.totalAssets, s.bs.totalLiab + s.bs.totalEquity), s.bs.totalAssets + ' vs ' + (s.bs.totalLiab + s.bs.totalEquity));
    ok('平衡差额 = 0', near(s.bs.equityAdjust, 0), s.bs.equityAdjust);
    ok('现金净增加 = 28000（60000 − 20000 − 5000 − 8000 − 2000 + 3000）', near(s.cf.net, 28000), s.cf.net);
    ok('期末现金 = 148000', near(s.cf.end, 148000), s.cf.end);

    const rc = await page.evaluate((m) => {
      const r = FB.reconcile ? FB.reconcile(m) : null;
      if (!r) return null;
      return { total: r.total, failed: r.failed, warns: r.warnCount, names: (r.issues || []).map((x) => x.name || x.title || ('#' + x.no)), wnames: (r.warns || []).map((x) => x.no + ':' + (x.name || '') + ' 差 ' + x.diff) };
    }, M);
    ok('勾稽 29 项 0 失败', !!rc && rc.failed === 0, rc ? (rc.total + ' 项，失败：' + rc.names.join('、')) : '拿不到 reconcile');
    ok('勾稽 0 条提示（权益可推导 / 间接法都对上）', !!rc && rc.warns === 0, rc ? rc.wnames.join('；') : '');

    console.log('\n运行期 JS 报错：' + (errors.length ? errors.join(' | ') : '无'));
    ok('零页面错误', errors.length === 0, errors.slice(0, 3).join(' | '));

    console.log('\n==============================================');
    if (fail) { console.log('✗ 失败 ' + fail + ' 项 / 通过 ' + pass + ' 项'); fails.forEach((f) => console.log('  ✗ ' + f)); }
    else console.log('✓ 全部通过（' + pass + ' 项）');
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.log('\n✗ 走查中断：' + (e && e.stack || e));
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => { });
    server.close();
  }
})();
